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
  revokeCustomerShareTokens,
  syncExistingStore,
  verifyStoreSecret,
} from './server/db.ts';
import { renderRevokedPortalHtml, renderSharedLedgerHtml } from './server/portalHtml.ts';
import { computeLedgerAccounting } from './src/utils/ledgerAccounting.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function resolvePublicBaseUrl(req: express.Request): string {
  const forwardedHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const forwardedProto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const isLocalHost =
    forwardedHost.startsWith('localhost') ||
    forwardedHost.startsWith('127.0.0.1');

  if (forwardedHost && !isLocalHost) {
    return `${forwardedProto === 'http' ? 'https' : forwardedProto}://${forwardedHost}`.replace(/\/+$/, '');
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Scoped CORS for Capacitor WebView & Same-Origin API calls (never wildcard * on authenticated routes)
  app.use('/api', (req, res, next) => {
    const origin = String(req.get('origin') || '');
    if (origin && isAllowedCorsOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Store-Id');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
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

  // Sync store state to SQLite cloud backup
  app.post('/api/sync', (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || !Array.isArray(body.customers)) {
        res.status(400).json({ error: 'Invalid sync payload' });
        return;
      }

      const { storeId, syncSecret } = extractStoreAuth(req);
      const baseUrl = resolvePublicBaseUrl(req);

      let result;
      if (storeId && syncSecret) {
        if (!verifyStoreSecret(storeId, syncSecret)) {
          res.status(401).json({ error: 'Invalid store credentials' });
          return;
        }
        result = syncExistingStore(storeId, body);
      } else {
        result = createNewStoreAndSync(body);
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
      });
    } catch (err) {
      console.error('Sync error:', err);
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
    if (!customerId) {
      res.status(400).json({ error: 'Missing customer ID' });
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
    if (!customerId) {
      res.status(400).json({ error: 'Missing customer ID' });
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
    const ok = clearCustomerKhataTx(storeId, customerId);
    if (!ok) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Atomic customer delete (cascades share tokens)
  app.delete('/api/customers/:customerId', (req, res) => {
    const { storeId, syncSecret } = extractStoreAuth(req);
    if (!verifyStoreSecret(storeId, syncSecret)) {
      res.status(401).json({ error: 'Unauthorized store request' });
      return;
    }

    const customerId = String(req.params.customerId || '').trim();
    const ok = deleteCustomerTx(storeId, customerId);
    if (!ok) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json({ ok: true });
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
    });
  });

  // Server-Rendered Customer Portal Page with full Open Graph WhatsApp link preview tags
  app.get('/shared-ledger', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const baseUrl = resolvePublicBaseUrl(req);
    const record = getPublicLedgerByToken(token);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (!record) {
      res.status(404).send(renderRevokedPortalHtml(baseUrl));
      return;
    }

    res.status(200).send(renderSharedLedgerHtml({ record, token, baseUrl }));
  });

  // Serve static public assets explicitly (ensuring OG preview PNG always serves cleanly)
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

startServer().catch((err) => {
  console.error('Failed to start KhataPOS server:', err);
  process.exit(1);
});
