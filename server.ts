import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  AuthFlowError,
  checkDatabaseHealth,
  clearCustomerKhataTx,
  createDatabaseSnapshot,
  createNewStoreAndSync,
  createOtpChallenge,
  DATA_DIR,
  deleteCustomerTx,
  deleteOwnerAccountAndStoreTx,
  deleteProductTx,
  getFullStoreRestore,
  getOrCreateCustomerShareToken,
  getPublicAttachmentByToken,
  getPublicLedgerByToken,
  getStoreAttachmentById,
  listDatabaseSnapshots,
  listStoreAttachmentsForCustomer,
  listStoreDevices,
  recoverAccountWithRecoveryKey,
  revokeCustomerShareTokens,
  revokeStoreDevice,
  rotateAccountRecoveryKey,
  syncExistingStore,
  upsertAttachmentsForStoreTx,
  verifyDeviceAuth,
  verifyOtpChallengeAndAuthenticate,
  verifyStoreSecret,
  type OtpPurpose,
} from './server/db.ts';
import type { LedgerAttachment } from './src/types.ts';
import { renderRevokedPortalHtml, renderSharedLedgerHtml } from './server/portalHtml.ts';
import { computeLedgerAccounting } from './src/utils/ledgerAccounting.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Lightweight sliding-window rate limiter to protect API & token endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(req: express.Request, scope: string, maxPerMin = 120): boolean {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= maxPerMin) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function isPlaceholderValue(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    /^MY_[A-Z0-9_]+$/i.test(trimmed) ||
    trimmed.toLowerCase().includes('your-') ||
    trimmed.toLowerCase() === 'changeme'
  );
}

function getTwilioConfig(): { sid: string; token: string; from: string } | null {
  const sid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const from = String(process.env.TWILIO_FROM_NUMBER || '').trim();
  if (isPlaceholderValue(sid) || isPlaceholderValue(token) || isPlaceholderValue(from)) {
    return null;
  }
  if (!/^AC[a-f0-9]{32}$/i.test(sid) || !/^\+\d{7,15}$/.test(from)) {
    return null;
  }
  return { sid, token, from };
}

function getWebhookSmsConfig(): { url: string; token: string } | null {
  const rawUrl = String(process.env.SMS_WEBHOOK_URL || '').trim();
  const rawToken = String(process.env.SMS_WEBHOOK_TOKEN || '').trim();
  if (isPlaceholderValue(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    const isLoopback =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopback)) {
      return {
        url: rawUrl,
        token: isPlaceholderValue(rawToken) ? '' : rawToken,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function hasSmsProviderConfigured(): boolean {
  return Boolean(getTwilioConfig() || getWebhookSmsConfig());
}

async function dispatchSmsOtp(
  phoneE164: string,
  otp: string,
  purpose: OtpPurpose
): Promise<{ delivery: 'twilio' | 'webhook' | 'preview'; devOtpPreview?: string }> {
  const twilioCfg = getTwilioConfig();
  if (twilioCfg) {
    const auth = Buffer.from(`${twilioCfg.sid}:${twilioCfg.token}`).toString('base64');
    const params = new URLSearchParams({
      To: phoneE164,
      From: twilioCfg.from,
      Body: `Your KhataPOS verification code is ${otp}. Valid for 5 minutes. Do not share this code.`,
    });
    const twRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioCfg.sid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      }
    );
    if (!twRes.ok) {
      throw new Error(`SMS gateway error (${twRes.status})`);
    }
    return { delivery: 'twilio' };
  }

  const webhookCfg = getWebhookSmsConfig();
  if (webhookCfg) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (webhookCfg.token) {
      headers.Authorization = `Bearer ${webhookCfg.token}`;
    }
    const whRes = await fetch(webhookCfg.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        to: phoneE164,
        otp,
        purpose,
        message: `Your KhataPOS verification code is ${otp}. Valid for 5 minutes.`,
      }),
    });
    if (!whRes.ok) {
      throw new Error(`SMS webhook delivery failed (${whRes.status})`);
    }
    return { delivery: 'webhook' };
  }

  // Only allow synthetic OTP preview inside isolated automated tests, never in dev or prod runtime
  if (
    process.env.KHATAPOS_TEST_MODE === '1' &&
    process.env.KHATAPOS_ALLOW_OTP_PREVIEW === '1'
  ) {
    return { delivery: 'preview', devOtpPreview: otp };
  }

  throw new AuthFlowError(
    503,
    'Phone OTP is unavailable because no real SMS provider (Twilio or SMS_WEBHOOK_URL) is configured on this server.'
  );
}

function resolvePublicBaseUrl(req: express.Request): string {
  const forwardedHost = String(req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim();
  const forwardedProto = String(req.get('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const isLocalHost =
    forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1');

  if (forwardedHost && !isLocalHost) {
    return `https://${forwardedHost}`.replace(/\/+$/, '');
  }
  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function extractStoreAuth(req: express.Request): { storeId: string; syncSecret: string } {
  const storeId = String(req.get('x-store-id') || '').trim();
  const authHeader = String(req.get('authorization') || '').trim();
  const syncSecret = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  return { storeId, syncSecret };
}

function isAllowedCorsOrigin(origin: string, req: express.Request): boolean {
  if (!origin) return false;
  if (
    origin === 'https://localhost' ||
    origin === 'capacitor://localhost' ||
    origin === 'http://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return true;
  }
  const baseUrl = resolvePublicBaseUrl(req);
  if (origin === baseUrl) return true;
  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && origin === envUrl) return true;
  return false;
}

function isValidSyncBody(body: unknown): body is {
  shopName?: string;
  sharingPreference?: 'whatsapp' | 'sms';
  customShareTemplate?: string;
  products?: unknown[];
  deletedProductIds?: unknown[];
  bills?: unknown[];
  customers: unknown[];
  idempotencyKey?: string;
} {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.customers) || b.customers.length > 5000) return false;
  if (b.products !== undefined && (!Array.isArray(b.products) || b.products.length > 5000)) {
    return false;
  }
  if (
    b.deletedProductIds !== undefined &&
    (!Array.isArray(b.deletedProductIds) || b.deletedProductIds.length > 5000)
  ) {
    return false;
  }
  if (b.bills !== undefined && (!Array.isArray(b.bills) || b.bills.length > 25000)) {
    return false;
  }
  return true;
}

function scheduleAutomaticSnapshots(): void {
  try {
    const existing = listDatabaseSnapshots();
    const latestTs = existing[0] ? Date.parse(existing[0].createdAt) : 0;
    if (!latestTs || Date.now() - latestTs > 12 * 60 * 60 * 1000) {
      createDatabaseSnapshot('auto');
    }
  } catch {
    // Non-fatal initial snapshot check
  }

  const timer = setInterval(() => {
    try {
      createDatabaseSnapshot('auto');
    } catch {
      // ignore background backup failure and retry next cycle
    }
  }, 12 * 60 * 60 * 1000);
  timer.unref();
}

export async function createServerApp(): Promise<express.Express> {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/attachments/sync', express.json({ limit: '25mb' }));
  app.use('/api/attachments/upload', express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }));
  app.use(express.json({ limit: '10mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (IS_PROD) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api') || req.path.startsWith('/shared-ledger')) {
      res.setHeader('Referrer-Policy', 'no-referrer');
    }
    next();
  });

  // Scoped CORS for Capacitor WebView & Same-Origin API calls
  app.use('/api', (req, res, next) => {
    const origin = String(req.get('origin') || '');
    if (origin && isAllowedCorsOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Store-Id, X-Idempotency-Key, X-Attachment-Id, X-Customer-Id, X-Transaction-Id, X-Attachment-Type, X-Bill-Id'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (!checkRateLimit(req, 'api', 240)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and retry.' });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const dbHealth = checkDatabaseHealth();
    const snapshots = listDatabaseSnapshots();
    res.status(dbHealth.ok ? 200 : 503).json({
      ok: dbHealth.ok,
      service: 'khatapos-server',
      db: dbHealth.ok ? 'connected' : 'error',
      smsConfigured: hasSmsProviderConfigured(),
      persistentDir: DATA_DIR,
      snapshotCount: snapshots.length,
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      publicAppUrl: resolvePublicBaseUrl(req),
      smsConfigured: hasSmsProviderConfigured(),
    });
  });

  // Phone-number Registration, Multi-Device Login, and Account Recovery via OTP
  app.post('/api/auth/request-otp', async (req, res) => {
    if (!checkRateLimit(req, 'auth-otp', 20)) {
      res.status(429).json({ error: 'Too many verification attempts. Please wait a few minutes.' });
      return;
    }
    try {
      const phone = String(req.body?.phone || '').trim();
      const purpose = String(req.body?.purpose || 'register').trim() as OtpPurpose;
      const challenge = createOtpChallenge(phone, purpose);
      const dispatch = await dispatchSmsOtp(challenge.phoneE164, challenge.otp, purpose);

      res.json({
        ok: true,
        challengeId: challenge.challengeId,
        phoneE164: challenge.phoneE164,
        expiresAt: challenge.expiresAt,
        delivery: dispatch.delivery,
        ...(dispatch.devOtpPreview ? { devOtpPreview: dispatch.devOtpPreview } : {}),
      });
    } catch (err) {
      if (err instanceof AuthFlowError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to send OTP verification code right now' });
    }
  });

  app.post('/api/auth/verify-otp', (req, res) => {
    if (!checkRateLimit(req, 'auth-verify', 30)) {
      res.status(429).json({ error: 'Too many verification attempts. Please wait a minute.' });
      return;
    }
    try {
      const { storeId: headerStoreId, syncSecret: headerSecret } = extractStoreAuth(req);
      const baseUrl = resolvePublicBaseUrl(req);
      const result = verifyOtpChallengeAndAuthenticate({
        phoneRaw: String(req.body?.phone || ''),
        challengeId: String(req.body?.challengeId || ''),
        otp: String(req.body?.otp || ''),
        purpose: String(req.body?.purpose || 'register') as OtpPurpose,
        deviceName: String(req.body?.deviceName || ''),
        ownerName: String(req.body?.ownerName || ''),
        existingStoreId: headerStoreId || String(req.body?.existingStoreId || ''),
        existingSyncSecret: headerSecret || String(req.body?.existingSyncSecret || ''),
        baseUrl,
      });

      res.json({
        ok: true,
        storeId: result.storeId,
        syncSecret: result.syncSecret,
        deviceId: result.deviceId,
        deviceName: result.deviceName,
        account: result.account,
        ...(result.recoveryKey ? { recoveryKey: result.recoveryKey } : {}),
        restore: result.restore,
      });
    } catch (err) {
      if (err instanceof AuthFlowError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to verify OTP code' });
    }
  });

  app.post('/api/auth/recover-key', (req, res) => {
    if (!checkRateLimit(req, 'auth-recover', 15)) {
      res.status(429).json({ error: 'Too many recovery attempts. Wait a few minutes.' });
      return;
    }
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const result = recoverAccountWithRecoveryKey({
        phoneRaw: String(req.body?.phone || ''),
        recoveryKey: String(req.body?.recoveryKey || ''),
        deviceName: String(req.body?.deviceName || ''),
        baseUrl,
      });

      res.json({
        ok: true,
        storeId: result.storeId,
        syncSecret: result.syncSecret,
        deviceId: result.deviceId,
        deviceName: result.deviceName,
        account: result.account,
        restore: result.restore,
      });
    } catch (err) {
      if (err instanceof AuthFlowError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to recover account' });
    }
  });

  app.get('/api/auth/devices', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    const auth = verifyDeviceAuth(storeId, syncSecret);
    if (!auth.ok) {
      res.status(401).json({ error: 'Unauthorized request' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      devices: listStoreDevices(storeId, auth.deviceId),
    });
  });

  app.post('/api/auth/devices/:deviceId/revoke', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    const auth = verifyDeviceAuth(storeId, syncSecret);
    if (!auth.ok) {
      res.status(401).json({ error: 'Unauthorized request' });
      return;
    }
    const targetDeviceId = String(req.params.deviceId || '').trim();
    if (!targetDeviceId || targetDeviceId.length > 128) {
      res.status(400).json({ error: 'Invalid device ID' });
      return;
    }
    const revoked = revokeStoreDevice(storeId, targetDeviceId);
    if (!revoked) {
      res.status(404).json({ error: 'Active device session not found' });
      return;
    }
    res.json({
      ok: true,
      devices: listStoreDevices(storeId, auth.deviceId),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    const auth = verifyDeviceAuth(storeId, syncSecret);
    if (!auth.ok) {
      res.status(401).json({ error: 'Unauthorized request' });
      return;
    }
    if (auth.deviceId) {
      revokeStoreDevice(storeId, auth.deviceId);
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/rotate-recovery-key', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized request' });
      return;
    }
    const newKey = rotateAccountRecoveryKey(storeId);
    if (!newKey) {
      res.status(404).json({ error: 'Link a phone account first before generating a recovery key' });
      return;
    }
    res.json({ ok: true, recoveryKey: newKey });
  });

  app.delete('/api/account', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized request' });
      return;
    }
    const deleted = deleteOwnerAccountAndStoreTx(storeId);
    if (!deleted) {
      res.status(404).json({ error: 'Store account not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Full store restoration endpoint for reinstalls & multi-device pull
  app.get('/api/store/restore', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }
    const baseUrl = resolvePublicBaseUrl(req);
    const restore = getFullStoreRestore(storeId, baseUrl);
    if (!restore) {
      res.status(404).json({ error: 'Store records not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ restore });
  });

  // Server-side DB snapshot backup trigger (authenticated)
  app.post('/api/backup/snapshot', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }
    try {
      const snapshot = createDatabaseSnapshot('manual');
      res.json({
        ok: true,
        snapshot: {
          fileName: snapshot.fileName,
          sizeBytes: snapshot.sizeBytes,
          createdAt: snapshot.createdAt,
        },
        snapshots: listDatabaseSnapshots(),
      });
    } catch {
      res.status(500).json({ error: 'Failed to create database snapshot' });
    }
  });

  // Sync store state to SQLite cloud backup (idempotent & non-destructive multi-device merge)
  app.post('/api/sync', (req, res) => {
    try {
      const body = req.body;
      if (!isValidSyncBody(body)) {
        res.status(400).json({ error: 'Invalid sync payload' });
        return;
      }

      const idempotencyKey = String(
        req.get('x-idempotency-key') || body.idempotencyKey || ''
      ).trim().slice(0, 128);

      const { storeId, syncSecret } = extractStoreAuth(req);
      const baseUrl = resolvePublicBaseUrl(req);

      const syncPayload = {
        shopName: body.shopName,
        sharingPreference: body.sharingPreference,
        customShareTemplate: body.customShareTemplate,
        products: body.products as never,
        deletedProductIds: body.deletedProductIds as never,
        bills: body.bills as never,
        customers: body.customers as never,
        idempotencyKey: idempotencyKey || undefined,
      };

      let result;
      if (storeId && syncSecret) {
        if (!verifyStoreSecret(storeId, syncSecret)) {
          res.status(401).json({ error: 'Invalid store credentials' });
          return;
        }
        result = syncExistingStore(storeId, syncPayload);
      } else {
        result = createNewStoreAndSync(syncPayload);
      }

      const shareUrls: Record<string, string> = {};
      for (const [custId, token] of Object.entries(result.activeTokens)) {
        shareUrls[custId] = `${baseUrl}/shared-ledger?token=${encodeURIComponent(token)}`;
      }

      res.json({
        storeId: result.storeId,
        syncSecret: result.syncSecret,
        lastSync: result.lastSync,
        activeTokens: result.activeTokens,
        shareUrls,
        publicAppUrl: baseUrl,
        deduplicated: Boolean(result.deduplicated),
      });
    } catch {
      console.error('Store sync failed');
      res.status(500).json({ error: 'Failed to synchronize store backup' });
    }
  });

  app.post('/api/products/:productId/delete', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }
    const productId = String(req.params.productId || '').trim();
    if (!productId || productId.length > 128) {
      res.status(400).json({ error: 'Invalid product ID' });
      return;
    }
    deleteProductTx(storeId, productId);
    res.json({ ok: true });
  });

  // Generate or retrieve permanent personal customer share link
  app.post('/api/customers/:customerId/share-link', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    if (!customerId || customerId.length > 128) {
      res.status(400).json({ error: 'Missing or invalid customer ID' });
      return;
    }

    const regenerate = Boolean(req.body?.regenerate);
    const created = getOrCreateCustomerShareToken(storeId, customerId, regenerate);
    if (!created) {
      res.status(404).json({ error: 'Customer not found in synced records. Sync store first.' });
      return;
    }

    const baseUrl = resolvePublicBaseUrl(req);
    const shareUrl = `${baseUrl}/shared-ledger?token=${encodeURIComponent(created.token)}`;
    res.json({
      token: created.token,
      shareUrl,
      createdAt: created.createdAt,
      expiresAt: created.expiresAt,
      permanent: created.permanent,
    });
  });

  // Revoke active customer share links immediately
  app.post('/api/customers/:customerId/share-link/revoke', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    if (!customerId || customerId.length > 128) {
      res.status(400).json({ error: 'Missing or invalid customer ID' });
      return;
    }

    const revokedCount = revokeCustomerShareTokens(storeId, customerId);
    res.json({ ok: true, revokedCount });
  });

  // Atomic customer Khata clear
  app.post('/api/customers/:customerId/clear-khata', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    if (!customerId || customerId.length > 128) {
      res.status(400).json({ error: 'Missing or invalid customer ID' });
      return;
    }
    const ok = clearCustomerKhataTx(storeId, customerId);
    if (!ok) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Atomic customer delete (cascades share tokens & records tombstone)
  app.delete('/api/customers/:customerId', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    if (!customerId || customerId.length > 128) {
      res.status(400).json({ error: 'Missing or invalid customer ID' });
      return;
    }
    const ok = deleteCustomerTx(storeId, customerId);
    if (!ok) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Binary attachment upload endpoint (avoids JSON serialization overhead for large photos)
  app.post('/api/attachments/upload', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 12 * 1024 * 1024) {
      res.status(400).json({ error: 'Invalid or oversized binary image payload' });
      return;
    }

    const id = String(req.get('x-attachment-id') || '').trim();
    const customerId = String(req.get('x-customer-id') || '').trim();
    const transactionId = String(req.get('x-transaction-id') || '').trim();
    const type = String(req.get('x-attachment-type') || '').trim();
    const billId = String(req.get('x-bill-id') || '').trim() || undefined;
    const rawMime = String(req.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();

    if (
      !id ||
      id.length > 128 ||
      !customerId ||
      customerId.length > 128 ||
      !transactionId ||
      transactionId.length > 128 ||
      (type !== 'AUTO_RECEIPT' && type !== 'MANUAL_UDHAR_BILL') ||
      !/^image\/(jpeg|jpg|png|webp)$/.test(rawMime)
    ) {
      res.status(400).json({ error: 'Invalid attachment metadata headers' });
      return;
    }

    const dataUrl = `data:${rawMime};base64,${req.body.toString('base64')}`;
    const result = upsertAttachmentsForStoreTx(storeId, [
      {
        id,
        customerId,
        transactionId,
        billId,
        type,
        mimeType: rawMime,
        dataUrl,
        width: 0,
        height: 0,
        createdAt: new Date().toISOString(),
        syncStatus: 'synced',
      },
    ]);

    res.json({ ok: true, syncedIds: result.syncedIds, skippedIds: result.skippedIds });
  });

  // Private authenticated sync for digital receipts & manual handwritten Udhar bill photos
  app.post('/api/attachments/sync', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const rawList = req.body?.attachments;
    if (!Array.isArray(rawList) || rawList.length > 50) {
      res.status(400).json({ error: 'Invalid attachments sync batch' });
      return;
    }

    const validDataUrlRe = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
    const cleaned: LedgerAttachment[] = [];

    for (const item of rawList) {
      if (!item || typeof item !== 'object') {
        res.status(400).json({ error: 'Malformed attachment record' });
        return;
      }
      const id = String(item.id || '').trim();
      const customerId = String(item.customerId || '').trim();
      const transactionId = String(item.transactionId || '').trim();
      const type = item.type;
      const mimeType = String(item.mimeType || 'image/jpeg').trim();
      const dataUrl = String(item.dataUrl || '').trim();

      if (
        !id ||
        id.length > 128 ||
        !customerId ||
        customerId.length > 128 ||
        !transactionId ||
        transactionId.length > 128 ||
        (type !== 'AUTO_RECEIPT' && type !== 'MANUAL_UDHAR_BILL') ||
        !validDataUrlRe.test(dataUrl) ||
        dataUrl.length > 12_000_000
      ) {
        res.status(400).json({ error: 'Invalid or oversized attachment payload' });
        return;
      }

      cleaned.push({
        id,
        customerId,
        transactionId,
        billId: typeof item.billId === 'string' ? item.billId.trim().slice(0, 64) : undefined,
        type,
        mimeType,
        dataUrl,
        width: Number.isFinite(Number(item.width)) ? Math.round(Number(item.width)) : 0,
        height: Number.isFinite(Number(item.height)) ? Math.round(Number(item.height)) : 0,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        syncStatus: 'synced',
      });
    }

    try {
      const result = upsertAttachmentsForStoreTx(storeId, cleaned);
      res.json({ ok: true, syncedIds: result.syncedIds, skippedIds: result.skippedIds });
    } catch {
      res.status(500).json({ error: 'Failed to store attachments' });
    }
  });

  // Private authenticated single-attachment download (never exposed publicly)
  app.get('/api/attachments/:attachmentId', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const attachmentId = String(req.params.attachmentId || '').trim();
    if (!attachmentId || attachmentId.length > 128) {
      res.status(400).json({ error: 'Invalid attachment ID' });
      return;
    }

    const attachment = getStoreAttachmentById(storeId, attachmentId);
    if (!attachment) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ attachment });
  });

  // Private authenticated list of attachments for a specific store customer
  app.get('/api/customers/:customerId/attachments', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    if (!customerId || customerId.length > 128) {
      res.status(400).json({ error: 'Invalid customer ID' });
      return;
    }

    const attachments = listStoreAttachmentsForCustomer(storeId, customerId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ attachments });
  });

  // Public JSON API for shared customer ledger (strictly single-customer read-only)
  app.get('/api/shared-ledger', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const record = getPublicLedgerByToken(token);
    if (!record) {
      res.status(404).json({ error: 'Ledger link is invalid or has been revoked.' });
      return;
    }

    const accounting = computeLedgerAccounting(record.ledger);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      businessName: record.businessName,
      customerName: record.customerName,
      customerPhone: record.customerPhone,
      portalCode: record.portalCode,
      lastSynced: record.lastSynced,
      accounting,
      availableAttachmentIds: record.availableAttachmentIds,
    });
  });

  // Strictly scoped attachment fetch for active customer portal token ONLY
  app.get('/api/shared-ledger/attachment', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const attachmentId =
      typeof req.query.attachmentId === 'string' ? req.query.attachmentId.trim() : '';

    const attachment = getPublicAttachmentByToken(token, attachmentId);
    if (!attachment) {
      res.status(404).json({ error: 'Attachment unavailable or link revoked.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    if (req.query.raw === '1') {
      const commaIdx = attachment.dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? attachment.dataUrl.slice(commaIdx + 1) : '';
      const buf = Buffer.from(b64, 'base64');
      res.setHeader('Content-Type', attachment.mimeType || 'image/jpeg');
      res.send(buf);
      return;
    }

    res.json({
      attachment: {
        id: attachment.id,
        transactionId: attachment.transactionId,
        type: attachment.type,
        mimeType: attachment.mimeType,
        dataUrl: attachment.dataUrl,
        width: attachment.width,
        height: attachment.height,
        createdAt: attachment.createdAt,
      },
    });
  });

  // Server-Rendered Customer Portal Page with full Open Graph WhatsApp link preview tags
  app.get('/shared-ledger', (req, res) => {
    if (!checkRateLimit(req, 'portal', 180)) {
      res.status(429).send('Too many requests. Please try again shortly.');
      return;
    }

    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const baseUrl = resolvePublicBaseUrl(req);
    const record = getPublicLedgerByToken(token);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!record) {
      res.status(404).send(renderRevokedPortalHtml(baseUrl));
      return;
    }

    res.status(200).send(renderSharedLedgerHtml({ record, token, baseUrl }));
  });

  // Serve static public assets explicitly
  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

async function startServer() {
  scheduleAutomaticSnapshots();
  const app = await createServerApp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KhataPOS server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.KHATAPOS_NO_LISTEN !== '1') {
  startServer().catch(() => {
    console.error('Failed to start KhataPOS server');
    process.exit(1);
  });
}
