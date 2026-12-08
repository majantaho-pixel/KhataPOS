import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  clearCustomerKhataTx,
  createNewStoreAndSync,
  deleteCustomerTx,
  getOrCreateCustomerShareToken,
  getPublicLedgerByToken,
  getStoreAttachmentById,
  listStoreAttachmentsForCustomer,
  revokeCustomerShareTokens,
  syncExistingStore,
  upsertAttachmentsForStoreTx,
  verifyStoreSecret,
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
    // Always enforce HTTPS URLs for non-local external hosts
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
  if (b.bills !== undefined && (!Array.isArray(b.bills) || b.bills.length > 25000)) {
    return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/attachments/sync', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '5mb' }));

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
        'Content-Type, Authorization, X-Store-Id, X-Idempotency-Key'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (!checkRateLimit(req, 'api', 150)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and retry.' });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'khatapos-server' });
  });

  app.get('/api/config', (req, res) => {
    res.json({ publicAppUrl: resolvePublicBaseUrl(req) });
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

  // Generate or retrieve personal customer share link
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
    const expiresInDays =
      typeof req.body?.expiresInDays === 'number' && Number.isFinite(req.body.expiresInDays)
        ? req.body.expiresInDays
        : 90;
    const created = getOrCreateCustomerShareToken(storeId, customerId, regenerate, expiresInDays);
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
        dataUrl.length > 4_000_000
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
      res.status(404).json({ error: 'Ledger link is invalid, expired, or has been revoked.' });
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
    });
  });

  // Server-Rendered Customer Portal Page with full Open Graph WhatsApp link preview tags
  app.get('/shared-ledger', (req, res) => {
    if (!checkRateLimit(req, 'portal', 120)) {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KhataPOS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(() => {
  console.error('Failed to start KhataPOS server');
  process.exit(1);
});
