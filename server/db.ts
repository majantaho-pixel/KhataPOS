import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Customer, LedgerEntry, SharingPreference } from '../src/types.ts';
import { computeLedgerAccounting } from '../src/utils/ledgerAccounting.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'khatapos.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS stores (
    store_id TEXT PRIMARY KEY,
    sync_secret_hash TEXT NOT NULL,
    shop_name TEXT NOT NULL DEFAULT '',
    sharing_preference TEXT NOT NULL DEFAULT 'whatsapp',
    custom_share_template TEXT NOT NULL DEFAULT '',
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    store_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    portal_code TEXT NOT NULL,
    ledger_json TEXT NOT NULL DEFAULT '[]',
    net_balance INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (store_id, customer_id),
    FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS customer_share_tokens (
    token TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    FOREIGN KEY (store_id, customer_id) REFERENCES customers(store_id, customer_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tokens_store_cust_status
    ON customer_share_tokens(store_id, customer_id, status);
`);

export function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function verifyStoreSecret(storeId: string, providedSecret: string): boolean {
  if (!storeId || !providedSecret) return false;
  const row = db
    .prepare('SELECT sync_secret_hash FROM stores WHERE store_id = ?')
    .get(storeId) as { sync_secret_hash: string } | undefined;
  if (!row) return false;

  const expectedHex = row.sync_secret_hash;
  const actualHex = hashSecret(providedSecret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export interface SyncStorePayload {
  shopName?: string;
  sharingPreference?: SharingPreference;
  customShareTemplate?: string;
  products?: unknown[];
  bills?: unknown[];
  customers: Customer[];
}

export interface SyncStoreResult {
  storeId: string;
  syncSecret?: string;
  lastSync: string;
  activeTokens: Record<string, string>;
}

export function createNewStoreAndSync(payload: SyncStorePayload): SyncStoreResult {
  const storeId = `st_${crypto.randomBytes(12).toString('hex')}`;
  const syncSecret = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO stores (store_id, sync_secret_hash, shop_name, sharing_preference, custom_share_template, state_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      storeId,
      hashSecret(syncSecret),
      String(payload.shopName || ''),
      payload.sharingPreference === 'sms' ? 'sms' : 'whatsapp',
      String(payload.customShareTemplate || ''),
      JSON.stringify({
        products: Array.isArray(payload.products) ? payload.products : [],
        bills: Array.isArray(payload.bills) ? payload.bills : [],
      }),
      now
    );

    upsertCustomersForStore(storeId, payload.customers, now);
    db.exec('COMMIT');

    return {
      storeId,
      syncSecret,
      lastSync: now,
      activeTokens: getActiveTokensMap(storeId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function syncExistingStore(storeId: string, payload: SyncStorePayload): SyncStoreResult {
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE stores
       SET shop_name = ?, sharing_preference = ?, custom_share_template = ?, state_json = ?, updated_at = ?
       WHERE store_id = ?`
    ).run(
      String(payload.shopName || ''),
      payload.sharingPreference === 'sms' ? 'sms' : 'whatsapp',
      String(payload.customShareTemplate || ''),
      JSON.stringify({
        products: Array.isArray(payload.products) ? payload.products : [],
        bills: Array.isArray(payload.bills) ? payload.bills : [],
      }),
      now,
      storeId
    );

    upsertCustomersForStore(storeId, payload.customers, now);
    db.exec('COMMIT');

    return {
      storeId,
      lastSync: now,
      activeTokens: getActiveTokensMap(storeId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function upsertCustomersForStore(storeId: string, customers: Customer[], now: string): void {
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const incomingIds = new Set<string>();

  const upsertStmt = db.prepare(
    `INSERT INTO customers (store_id, customer_id, name, phone, portal_code, ledger_json, net_balance, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(store_id, customer_id) DO UPDATE SET
       name = excluded.name,
       phone = excluded.phone,
       portal_code = excluded.portal_code,
       ledger_json = excluded.ledger_json,
       net_balance = excluded.net_balance,
       updated_at = excluded.updated_at`
  );

  for (const c of safeCustomers) {
    if (!c || typeof c.id !== 'string' || !c.id.trim()) continue;
    incomingIds.add(c.id);
    const ledger = Array.isArray(c.ledger) ? c.ledger : [];
    const acc = computeLedgerAccounting(ledger);
    upsertStmt.run(
      storeId,
      c.id,
      String(c.name || ''),
      String(c.phone || ''),
      String(c.portalCode || ''),
      JSON.stringify(ledger),
      acc.netBalance,
      now
    );
  }

  // Delete any customers removed by the owner (cascades to customer_share_tokens)
  const existingRows = db
    .prepare('SELECT customer_id FROM customers WHERE store_id = ?')
    .all(storeId) as { customer_id: string }[];
  const deleteStmt = db.prepare('DELETE FROM customers WHERE store_id = ? AND customer_id = ?');
  for (const row of existingRows) {
    if (!incomingIds.has(row.customer_id)) {
      deleteStmt.run(storeId, row.customer_id);
    }
  }
}

export function getActiveTokensMap(storeId: string): Record<string, string> {
  const rows = db
    .prepare(
      `SELECT customer_id, token FROM customer_share_tokens
       WHERE store_id = ? AND status = 'active'
       ORDER BY created_at DESC`
    )
    .all(storeId) as { customer_id: string; token: string }[];

  const map: Record<string, string> = {};
  for (const row of rows) {
    if (!map[row.customer_id]) {
      map[row.customer_id] = row.token;
    }
  }
  return map;
}

export function getOrCreateCustomerShareToken(
  storeId: string,
  customerId: string,
  regenerate = false
): { token: string; createdAt: string } | null {
  const customer = db
    .prepare('SELECT customer_id FROM customers WHERE store_id = ? AND customer_id = ?')
    .get(storeId, customerId) as { customer_id: string } | undefined;
  if (!customer) return null;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (!regenerate) {
      const existing = db
        .prepare(
          `SELECT token, created_at FROM customer_share_tokens
           WHERE store_id = ? AND customer_id = ? AND status = 'active'
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(storeId, customerId) as { token: string; created_at: string } | undefined;
      if (existing) {
        db.exec('COMMIT');
        return { token: existing.token, createdAt: existing.created_at };
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE customer_share_tokens
       SET status = 'revoked', revoked_at = ?
       WHERE store_id = ? AND customer_id = ? AND status = 'active'`
    ).run(now, storeId, customerId);

    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare(
      `INSERT INTO customer_share_tokens (token, store_id, customer_id, status, created_at)
       VALUES (?, ?, ?, 'active', ?)`
    ).run(token, storeId, customerId, now);

    db.exec('COMMIT');
    return { token, createdAt: now };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function revokeCustomerShareTokens(storeId: string, customerId: string): number {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE customer_share_tokens
       SET status = 'revoked', revoked_at = ?
       WHERE store_id = ? AND customer_id = ? AND status = 'active'`
    )
    .run(now, storeId, customerId);
  return Number(res.changes || 0);
}

export function clearCustomerKhataTx(storeId: string, customerId: string): boolean {
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare(
        `UPDATE customers
         SET ledger_json = '[]', net_balance = 0, updated_at = ?
         WHERE store_id = ? AND customer_id = ?`
      )
      .run(now, storeId, customerId);
    db.exec('COMMIT');
    return Number(res.changes || 0) > 0;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteCustomerTx(storeId: string, customerId: string): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare('DELETE FROM customers WHERE store_id = ? AND customer_id = ?')
      .run(storeId, customerId);
    db.exec('COMMIT');
    return Number(res.changes || 0) > 0;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export interface PublicSharedLedgerRecord {
  businessName: string;
  customerName: string;
  customerPhone: string;
  portalCode: string;
  lastSynced: string;
  ledger: LedgerEntry[];
}

export function getPublicLedgerByToken(token: string): PublicSharedLedgerRecord | null {
  if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return null;
  }

  const row = db
    .prepare(
      `SELECT
         s.shop_name,
         s.updated_at AS store_updated_at,
         c.name,
         c.phone,
         c.portal_code,
         c.ledger_json,
         c.updated_at AS customer_updated_at
       FROM customer_share_tokens t
       INNER JOIN customers c
         ON t.store_id = c.store_id AND t.customer_id = c.customer_id
       INNER JOIN stores s
         ON t.store_id = s.store_id
       WHERE t.token = ? AND t.status = 'active'
       LIMIT 1`
    )
    .get(token) as
    | {
        shop_name: string;
        store_updated_at: string;
        name: string;
        phone: string;
        portal_code: string;
        ledger_json: string;
        customer_updated_at: string;
      }
    | undefined;

  if (!row) return null;

  let parsedLedger: LedgerEntry[] = [];
  try {
    const raw = JSON.parse(row.ledger_json);
    if (Array.isArray(raw)) parsedLedger = raw;
  } catch {
    parsedLedger = [];
  }

  return {
    businessName: row.shop_name?.trim() || 'KhataPOS',
    customerName: row.name,
    customerPhone: row.phone,
    portalCode: row.portal_code,
    lastSynced: row.customer_updated_at || row.store_updated_at,
    ledger: parsedLedger,
  };
}
