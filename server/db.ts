import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Bill,
  Customer,
  LedgerAttachment,
  LedgerEntry,
  Product,
  SharingPreference,
} from '../src/types.ts';
import { computeLedgerAccounting } from '../src/utils/ledgerAccounting.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'khatapos.db');
const DEFAULT_TOKEN_TTL_DAYS = 90;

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
    expires_at TEXT,
    FOREIGN KEY (store_id, customer_id) REFERENCES customers(store_id, customer_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS deleted_customers (
    store_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (store_id, customer_id),
    FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sync_operations (
    store_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (store_id, idempotency_key),
    FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tokens_store_cust_status
    ON customer_share_tokens(store_id, customer_id, status);

  CREATE TABLE IF NOT EXISTS ledger_attachments (
    store_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    bill_id TEXT,
    attachment_type TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    data_url TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (store_id, attachment_id),
    FOREIGN KEY (store_id, customer_id) REFERENCES customers(store_id, customer_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_attachments_store_cust_tx
    ON ledger_attachments(store_id, customer_id, transaction_id);
`);

// Schema migration for pre-existing databases lacking expires_at
const tokenCols = db
  .prepare('PRAGMA table_info(customer_share_tokens)')
  .all() as { name: string }[];
if (!tokenCols.some((c) => c.name === 'expires_at')) {
  db.exec('ALTER TABLE customer_share_tokens ADD COLUMN expires_at TEXT');
}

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
  products?: Product[];
  bills?: Bill[];
  customers: Customer[];
  idempotencyKey?: string;
}

export interface SyncStoreResult {
  storeId: string;
  syncSecret?: string;
  lastSync: string;
  activeTokens: Record<string, string>;
  deduplicated?: boolean;
}

function deduplicateLedgerEntries(entries: LedgerEntry[]): LedgerEntry[] {
  const map = new Map<string, LedgerEntry>();
  for (const e of entries) {
    if (!e || typeof e !== 'object') continue;
    const id = String(e.id || '').trim();
    if (!id) continue;
    if (!map.has(id)) {
      const rawAmt = Number(e.amount);
      map.set(id, {
        ...e,
        id,
        amount: Number.isFinite(rawAmt) ? Math.max(0, Math.round(rawAmt)) : 0,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = Date.parse(a.date) || 0;
    const tb = Date.parse(b.date) || 0;
    return tb - ta;
  });
}

function mergeLedgerEntries(serverLedger: LedgerEntry[], clientLedger: LedgerEntry[]): LedgerEntry[] {
  // Union transactions by unique entry ID so concurrent multi-device offline edits never silently overwrite records
  return deduplicateLedgerEntries([...clientLedger, ...serverLedger]);
}

function mergeBills(serverBills: Bill[], clientBills: Bill[]): Bill[] {
  const map = new Map<string, Bill>();
  for (const b of serverBills) {
    if (b && typeof b === 'object' && typeof b.id === 'string' && b.id.trim()) {
      map.set(b.id, b);
    }
  }
  for (const b of clientBills) {
    if (b && typeof b === 'object' && typeof b.id === 'string' && b.id.trim()) {
      map.set(b.id, b);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = Date.parse(a.date) || 0;
    const tb = Date.parse(b.date) || 0;
    return tb - ta;
  });
}

export function createNewStoreAndSync(payload: SyncStorePayload): SyncStoreResult {
  const storeId = `st_${crypto.randomBytes(12).toString('hex')}`;
  const syncSecret = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  const safeProducts = Array.isArray(payload.products) ? payload.products : [];
  const safeBills = mergeBills([], Array.isArray(payload.bills) ? payload.bills : []);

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
        products: safeProducts,
        bills: safeBills,
      }),
      now
    );

    upsertCustomersForStore(storeId, payload.customers, now, false);

    const result: SyncStoreResult = {
      storeId,
      syncSecret,
      lastSync: now,
      activeTokens: getActiveTokensMap(storeId),
    };

    if (payload.idempotencyKey) {
      db.prepare(
        `INSERT OR IGNORE INTO sync_operations (store_id, idempotency_key, response_json, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(storeId, payload.idempotencyKey, JSON.stringify({ storeId, lastSync: now }), now);
    }

    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function syncExistingStore(storeId: string, payload: SyncStorePayload): SyncStoreResult {
  const now = new Date().toISOString();
  const idemKey = String(payload.idempotencyKey || '').trim();

  if (idemKey) {
    const prior = db
      .prepare(
        `SELECT response_json, created_at FROM sync_operations
         WHERE store_id = ? AND idempotency_key = ? LIMIT 1`
      )
      .get(storeId, idemKey) as { response_json: string; created_at: string } | undefined;
    if (prior) {
      return {
        storeId,
        lastSync: prior.created_at,
        activeTokens: getActiveTokensMap(storeId),
        deduplicated: true,
      };
    }
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const existingStore = db
      .prepare('SELECT state_json FROM stores WHERE store_id = ?')
      .get(storeId) as { state_json: string } | undefined;

    let serverBills: Bill[] = [];
    if (existingStore?.state_json) {
      try {
        const parsedState = JSON.parse(existingStore.state_json);
        if (Array.isArray(parsedState?.bills)) serverBills = parsedState.bills;
      } catch {
        serverBills = [];
      }
    }

    const incomingProducts = Array.isArray(payload.products) ? payload.products : [];
    const incomingBills = Array.isArray(payload.bills) ? payload.bills : [];
    const mergedBills = mergeBills(serverBills, incomingBills);

    db.prepare(
      `UPDATE stores
       SET shop_name = ?, sharing_preference = ?, custom_share_template = ?, state_json = ?, updated_at = ?
       WHERE store_id = ?`
    ).run(
      String(payload.shopName || ''),
      payload.sharingPreference === 'sms' ? 'sms' : 'whatsapp',
      String(payload.customShareTemplate || ''),
      JSON.stringify({
        products: incomingProducts,
        bills: mergedBills,
      }),
      now,
      storeId
    );

    upsertCustomersForStore(storeId, payload.customers, now, true);

    if (idemKey) {
      db.prepare(
        `INSERT OR REPLACE INTO sync_operations (store_id, idempotency_key, response_json, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(storeId, idemKey, JSON.stringify({ storeId, lastSync: now }), now);
    }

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

function upsertCustomersForStore(
  storeId: string,
  customers: Customer[],
  now: string,
  mergeExisting: boolean
): void {
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const deletedRows = db
    .prepare('SELECT customer_id FROM deleted_customers WHERE store_id = ?')
    .all(storeId) as { customer_id: string }[];
  const deletedSet = new Set(deletedRows.map((r) => r.customer_id));

  const existingLedgerByCust = new Map<string, LedgerEntry[]>();
  if (mergeExisting) {
    const existingRows = db
      .prepare('SELECT customer_id, ledger_json FROM customers WHERE store_id = ?')
      .all(storeId) as { customer_id: string; ledger_json: string }[];
    for (const row of existingRows) {
      try {
        const parsed = JSON.parse(row.ledger_json);
        if (Array.isArray(parsed)) {
          existingLedgerByCust.set(row.customer_id, parsed);
        }
      } catch {
        // ignore invalid stored json
      }
    }
  }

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
    // Skip tombstoned explicitly-deleted customers unless newly created later
    if (deletedSet.has(c.id)) continue;

    const incomingLedger = Array.isArray(c.ledger) ? c.ledger : [];
    const priorLedger = existingLedgerByCust.get(c.id) || [];
    const mergedLedger = mergeExisting
      ? mergeLedgerEntries(priorLedger, incomingLedger)
      : deduplicateLedgerEntries(incomingLedger);

    const acc = computeLedgerAccounting(mergedLedger);
    upsertStmt.run(
      storeId,
      c.id,
      String(c.name || ''),
      String(c.phone || ''),
      String(c.portalCode || ''),
      JSON.stringify(mergedLedger),
      acc.netBalance,
      now
    );
  }
}

export function getActiveTokensMap(storeId: string): Record<string, string> {
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT customer_id, token FROM customer_share_tokens
       WHERE store_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY created_at DESC`
    )
    .all(storeId, now) as { customer_id: string; token: string }[];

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
  regenerate = false,
  ttlDays = DEFAULT_TOKEN_TTL_DAYS
): { token: string; createdAt: string; expiresAt: string } | null {
  const customer = db
    .prepare('SELECT customer_id FROM customers WHERE store_id = ? AND customer_id = ?')
    .get(storeId, customerId) as { customer_id: string } | undefined;
  if (!customer) return null;

  const now = new Date().toISOString();
  const clampedDays = Math.min(365, Math.max(1, Math.round(ttlDays || DEFAULT_TOKEN_TTL_DAYS)));
  const expiresAt = new Date(Date.now() + clampedDays * 24 * 60 * 60 * 1000).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (!regenerate) {
      const existing = db
        .prepare(
          `SELECT token, created_at, expires_at FROM customer_share_tokens
           WHERE store_id = ? AND customer_id = ? AND status = 'active'
             AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(storeId, customerId, now) as
        | { token: string; created_at: string; expires_at: string | null }
        | undefined;
      if (existing) {
        db.exec('COMMIT');
        return {
          token: existing.token,
          createdAt: existing.created_at,
          expiresAt: existing.expires_at || expiresAt,
        };
      }
    }

    db.prepare(
      `UPDATE customer_share_tokens
       SET status = 'revoked', revoked_at = ?
       WHERE store_id = ? AND customer_id = ? AND status = 'active'`
    ).run(now, storeId, customerId);

    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare(
      `INSERT INTO customer_share_tokens (token, store_id, customer_id, status, created_at, expires_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    ).run(token, storeId, customerId, now, expiresAt);

    db.exec('COMMIT');
    return { token, createdAt: now, expiresAt };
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
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare('DELETE FROM customers WHERE store_id = ? AND customer_id = ?')
      .run(storeId, customerId);
    if (Number(res.changes || 0) > 0) {
      db.prepare(
        `INSERT OR REPLACE INTO deleted_customers (store_id, customer_id, deleted_at)
         VALUES (?, ?, ?)`
      ).run(storeId, customerId, now);
    }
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

  const now = new Date().toISOString();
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
       WHERE t.token = ?
         AND t.status = 'active'
         AND (t.expires_at IS NULL OR t.expires_at > ?)
       LIMIT 1`
    )
    .get(token, now) as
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
    if (Array.isArray(raw)) parsedLedger = deduplicateLedgerEntries(raw);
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

export function upsertAttachmentsForStoreTx(
  storeId: string,
  attachments: LedgerAttachment[]
): { syncedIds: string[]; skippedIds: string[] } {
  const syncedIds: string[] = [];
  const skippedIds: string[] = [];
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return { syncedIds, skippedIds };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const checkCustomerStmt = db.prepare(
      'SELECT 1 AS ok FROM customers WHERE store_id = ? AND customer_id = ? LIMIT 1'
    );
    const checkExistingTxStmt = db.prepare(
      `SELECT attachment_id FROM ledger_attachments
       WHERE store_id = ? AND customer_id = ? AND transaction_id = ? LIMIT 1`
    );
    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO ledger_attachments (
         store_id, attachment_id, customer_id, transaction_id, bill_id,
         attachment_type, mime_type, data_url, width, height, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const att of attachments) {
      if (!att || !att.id || !att.customerId || !att.transactionId) continue;

      const custExists = checkCustomerStmt.get(storeId, att.customerId) as { ok: number } | undefined;
      if (!custExists) {
        skippedIds.push(att.id);
        continue;
      }

      // Enforce immutable non-overwriting semantics per (store, customer, transaction)
      const existingForTx = checkExistingTxStmt.get(
        storeId,
        att.customerId,
        att.transactionId
      ) as { attachment_id: string } | undefined;
      if (existingForTx && existingForTx.attachment_id !== att.id) {
        syncedIds.push(att.id);
        continue;
      }

      insertStmt.run(
        storeId,
        att.id,
        att.customerId,
        att.transactionId,
        att.billId || null,
        att.type,
        att.mimeType,
        att.dataUrl,
        Math.max(0, Math.round(att.width || 0)),
        Math.max(0, Math.round(att.height || 0)),
        att.createdAt || new Date().toISOString()
      );
      syncedIds.push(att.id);
    }

    db.exec('COMMIT');
    return { syncedIds, skippedIds };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getStoreAttachmentById(
  storeId: string,
  attachmentId: string
): LedgerAttachment | null {
  const row = db
    .prepare(
      `SELECT attachment_id, customer_id, transaction_id, bill_id, attachment_type,
              mime_type, data_url, width, height, created_at
       FROM ledger_attachments
       WHERE store_id = ? AND attachment_id = ?
       LIMIT 1`
    )
    .get(storeId, attachmentId) as
    | {
        attachment_id: string;
        customer_id: string;
        transaction_id: string;
        bill_id: string | null;
        attachment_type: 'AUTO_RECEIPT' | 'MANUAL_UDHAR_BILL';
        mime_type: string;
        data_url: string;
        width: number;
        height: number;
        created_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.attachment_id,
    customerId: row.customer_id,
    transactionId: row.transaction_id,
    billId: row.bill_id || undefined,
    type: row.attachment_type,
    mimeType: row.mime_type,
    dataUrl: row.data_url,
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
    syncStatus: 'synced',
  };
}

export function listStoreAttachmentsForCustomer(
  storeId: string,
  customerId: string
): LedgerAttachment[] {
  const rows = db
    .prepare(
      `SELECT attachment_id, customer_id, transaction_id, bill_id, attachment_type,
              mime_type, data_url, width, height, created_at
       FROM ledger_attachments
       WHERE store_id = ? AND customer_id = ?
       ORDER BY created_at DESC`
    )
    .all(storeId, customerId) as Array<{
    attachment_id: string;
    customer_id: string;
    transaction_id: string;
    bill_id: string | null;
    attachment_type: 'AUTO_RECEIPT' | 'MANUAL_UDHAR_BILL';
    mime_type: string;
    data_url: string;
    width: number;
    height: number;
    created_at: string;
  }>;

  return rows.map((row) => ({
    id: row.attachment_id,
    customerId: row.customer_id,
    transactionId: row.transaction_id,
    billId: row.bill_id || undefined,
    type: row.attachment_type,
    mimeType: row.mime_type,
    dataUrl: row.data_url,
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
    syncStatus: 'synced',
  }));
}

