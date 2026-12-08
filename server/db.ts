import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Bill,
  Customer,
  LedgerAttachment,
  LedgerEntry,
  OwnerAccountProfile,
  OwnerDeviceInfo,
  Product,
  SharingPreference,
} from '../src/types.ts';
import { computeLedgerAccounting } from '../src/utils/ledgerAccounting.ts';

export const DATA_DIR = process.env.KHATAPOS_DATA_DIR
  ? path.resolve(process.env.KHATAPOS_DATA_DIR)
  : path.resolve(process.cwd(), '.data');
export const DB_PATH = path.join(DATA_DIR, 'khatapos.db');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_WINDOW_MS = 10 * 60 * 1000;
const OTP_RATE_MAX_PER_WINDOW = 5;
const MAX_SNAPSHOT_RETENTION = 7;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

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

  CREATE TABLE IF NOT EXISTS owner_accounts (
    account_id TEXT PRIMARY KEY,
    phone_e164 TEXT UNIQUE NOT NULL,
    store_id TEXT UNIQUE NOT NULL,
    owner_name TEXT NOT NULL DEFAULT '',
    recovery_key_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS owner_devices (
    device_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    store_id TEXT NOT NULL,
    device_name TEXT NOT NULL DEFAULT 'Owner Device',
    secret_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    revoked_at TEXT,
    FOREIGN KEY (account_id) REFERENCES owner_accounts(account_id) ON DELETE CASCADE,
    FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS otp_challenges (
    challenge_id TEXT PRIMARY KEY,
    phone_e164 TEXT NOT NULL,
    purpose TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_otp_phone_created
    ON otp_challenges(phone_e164, created_at);

  CREATE INDEX IF NOT EXISTS idx_devices_store_active
    ON owner_devices(store_id, revoked_at);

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

  CREATE TABLE IF NOT EXISTS deleted_products (
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (store_id, product_id),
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

// Upgrade all active unrevoked customer links to permanent (no automatic expiry)
db.exec(
  "UPDATE customer_share_tokens SET expires_at = NULL WHERE status = 'active' AND expires_at IS NOT NULL"
);

export function checkDatabaseHealth(): { ok: boolean; error?: string } {
  try {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return { ok: row?.ok === 1 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Database health check failed',
    };
  }
}

export function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function hashScryptValue(raw: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, saltHex, 32);
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export function verifyScryptValue(raw: string, stored: string): boolean {
  if (!raw || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  const expectedBuf = Buffer.from(hashHex, 'hex');
  const actualBuf = crypto.scryptSync(raw, saltHex, 32);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export interface DeviceAuthContext {
  ok: boolean;
  storeId?: string;
  accountId?: string;
  deviceId?: string;
}

export function verifyDeviceAuth(storeId: string, providedSecret: string): DeviceAuthContext {
  if (!storeId || !providedSecret) return { ok: false };
  const actualHex = hashSecret(providedSecret);

  // 1. Check multi-device credentials first
  const devices = db
    .prepare(
      `SELECT device_id, account_id, secret_hash
       FROM owner_devices
       WHERE store_id = ? AND revoked_at IS NULL`
    )
    .all(storeId) as Array<{ device_id: string; account_id: string; secret_hash: string }>;

  for (const dev of devices) {
    if (timingSafeHexEqual(dev.secret_hash, actualHex)) {
      db.prepare('UPDATE owner_devices SET last_seen_at = ? WHERE device_id = ?').run(
        new Date().toISOString(),
        dev.device_id
      );
      return {
        ok: true,
        storeId,
        accountId: dev.account_id,
        deviceId: dev.device_id,
      };
    }
  }

  // 2. Fallback to legacy single-device store sync secret
  const storeRow = db
    .prepare('SELECT sync_secret_hash FROM stores WHERE store_id = ?')
    .get(storeId) as { sync_secret_hash: string } | undefined;

  if (storeRow && timingSafeHexEqual(storeRow.sync_secret_hash, actualHex)) {
    const accountRow = db
      .prepare('SELECT account_id FROM owner_accounts WHERE store_id = ? LIMIT 1')
      .get(storeId) as { account_id: string } | undefined;
    return {
      ok: true,
      storeId,
      accountId: accountRow?.account_id,
    };
  }

  return { ok: false };
}

export function verifyStoreSecret(storeId: string, providedSecret: string): boolean {
  return verifyDeviceAuth(storeId, providedSecret).ok;
}

export function normalizePhoneE164(raw: string): string | null {
  const cleaned = String(raw || '').trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return null;

  let candidate = cleaned;
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  } else if (/^03\d{9}$/.test(candidate)) {
    candidate = `+92${candidate.slice(1)}`;
  } else if (/^923\d{9}$/.test(candidate)) {
    candidate = `+${candidate}`;
  } else if (!candidate.startsWith('+') && /^[1-9]\d{9,14}$/.test(candidate)) {
    candidate = `+${candidate}`;
  }

  if (!/^\+[1-9]\d{7,14}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

function generateRecoveryKeyPlain(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const group = (len: number) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    return out;
  };
  return `KP-${group(4)}-${group(4)}-${group(4)}`;
}

function normalizeRecoveryKeyInput(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export interface SyncStorePayload {
  shopName?: string;
  sharingPreference?: SharingPreference;
  customShareTemplate?: string;
  products?: Product[];
  deletedProductIds?: string[];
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
  return deduplicateLedgerEntries([...clientLedger, ...serverLedger]);
}

function mergeProducts(
  serverProducts: Product[],
  clientProducts: Product[],
  deletedProductSet: Set<string>
): Product[] {
  const map = new Map<string, Product>();
  for (const p of serverProducts) {
    if (p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim()) {
      if (!deletedProductSet.has(p.id)) {
        map.set(p.id, p);
      }
    }
  }
  for (const p of clientProducts) {
    if (p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim()) {
      if (!deletedProductSet.has(p.id)) {
        map.set(p.id, p);
      }
    }
  }
  return Array.from(map.values());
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
      .prepare('SELECT shop_name, sharing_preference, custom_share_template, state_json FROM stores WHERE store_id = ?')
      .get(storeId) as
      | {
          shop_name: string;
          sharing_preference: string;
          custom_share_template: string;
          state_json: string;
        }
      | undefined;

    let serverProducts: Product[] = [];
    let serverBills: Bill[] = [];
    if (existingStore?.state_json) {
      try {
        const parsedState = JSON.parse(existingStore.state_json);
        if (Array.isArray(parsedState?.products)) serverProducts = parsedState.products;
        if (Array.isArray(parsedState?.bills)) serverBills = parsedState.bills;
      } catch {
        serverProducts = [];
        serverBills = [];
      }
    }

    // Record any newly deleted product tombstones sent by client
    const incomingDeletedIds = Array.isArray(payload.deletedProductIds)
      ? payload.deletedProductIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim().slice(0, 128))
      : [];
    if (incomingDeletedIds.length > 0) {
      const insertTombstone = db.prepare(
        `INSERT OR IGNORE INTO deleted_products (store_id, product_id, deleted_at)
         VALUES (?, ?, ?)`
      );
      for (const pid of incomingDeletedIds) {
        insertTombstone.run(storeId, pid, now);
      }
    }

    const deletedProdRows = db
      .prepare('SELECT product_id FROM deleted_products WHERE store_id = ?')
      .all(storeId) as { product_id: string }[];
    const deletedProdSet = new Set(deletedProdRows.map((r) => r.product_id));

    const incomingProducts = Array.isArray(payload.products) ? payload.products : [];
    const incomingBills = Array.isArray(payload.bills) ? payload.bills : [];

    // Non-destructive merge: empty fresh device never wipes server products or bills
    const mergedProducts = mergeProducts(serverProducts, incomingProducts, deletedProdSet);
    const mergedBills = mergeBills(serverBills, incomingBills);

    const nextShopName =
      typeof payload.shopName === 'string' && payload.shopName.trim().length > 0
        ? payload.shopName
        : existingStore?.shop_name || '';

    const nextTemplate =
      typeof payload.customShareTemplate === 'string' && payload.customShareTemplate.length > 0
        ? payload.customShareTemplate
        : existingStore?.custom_share_template || '';

    const nextSharingPref =
      payload.sharingPreference === 'sms'
        ? 'sms'
        : payload.sharingPreference === 'whatsapp'
          ? 'whatsapp'
          : existingStore?.sharing_preference === 'sms'
            ? 'sms'
            : 'whatsapp';

    db.prepare(
      `UPDATE stores
       SET shop_name = ?, sharing_preference = ?, custom_share_template = ?, state_json = ?, updated_at = ?
       WHERE store_id = ?`
    ).run(
      nextShopName,
      nextSharingPref,
      nextTemplate,
      JSON.stringify({
        products: mergedProducts,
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

export function deleteProductTx(storeId: string, productId: string): boolean {
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT OR REPLACE INTO deleted_products (store_id, product_id, deleted_at)
       VALUES (?, ?, ?)`
    ).run(storeId, productId, now);

    const existing = db
      .prepare('SELECT state_json FROM stores WHERE store_id = ?')
      .get(storeId) as { state_json: string } | undefined;
    if (existing?.state_json) {
      try {
        const parsed = JSON.parse(existing.state_json);
        if (Array.isArray(parsed?.products)) {
          const nextProducts = parsed.products.filter(
            (p: { id?: string }) => p && p.id !== productId
          );
          db.prepare('UPDATE stores SET state_json = ?, updated_at = ? WHERE store_id = ?').run(
            JSON.stringify({ ...parsed, products: nextProducts }),
            now,
            storeId
          );
        }
      } catch {
        // ignore invalid state_json
      }
    }
    db.exec('COMMIT');
    return true;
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
): { token: string; createdAt: string; expiresAt: null; permanent: true } | null {
  const customer = db
    .prepare('SELECT customer_id FROM customers WHERE store_id = ? AND customer_id = ?')
    .get(storeId, customerId) as { customer_id: string } | undefined;
  if (!customer) return null;

  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (!regenerate) {
      const existing = db
        .prepare(
          `SELECT token, created_at FROM customer_share_tokens
           WHERE store_id = ? AND customer_id = ? AND status = 'active'
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(storeId, customerId) as
        | { token: string; created_at: string }
        | undefined;
      if (existing) {
        // Ensure legacy tokens remain permanent unless owner explicitly revokes/regenerates
        db.prepare(
          'UPDATE customer_share_tokens SET expires_at = NULL WHERE token = ?'
        ).run(existing.token);
        db.exec('COMMIT');
        return {
          token: existing.token,
          createdAt: existing.created_at,
          expiresAt: null,
          permanent: true,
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
       VALUES (?, ?, ?, 'active', ?, NULL)`
    ).run(token, storeId, customerId, now);

    db.exec('COMMIT');
    return { token, createdAt: now, expiresAt: null, permanent: true };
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
  availableAttachmentIds: string[];
}

export function getPublicLedgerByToken(token: string): PublicSharedLedgerRecord | null {
  if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return null;
  }

  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT
         t.store_id,
         t.customer_id,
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
        store_id: string;
        customer_id: string;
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

  const attRows = db
    .prepare(
      `SELECT attachment_id FROM ledger_attachments
       WHERE store_id = ? AND customer_id = ?`
    )
    .all(row.store_id, row.customer_id) as Array<{ attachment_id: string }>;

  return {
    businessName: row.shop_name?.trim() || 'KhataPOS',
    customerName: row.name,
    customerPhone: row.phone,
    portalCode: row.portal_code,
    lastSynced: row.customer_updated_at || row.store_updated_at,
    ledger: parsedLedger,
    availableAttachmentIds: attRows.map((a) => a.attachment_id),
  };
}

export function getPublicAttachmentByToken(
  token: string,
  attachmentId: string
): LedgerAttachment | null {
  if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  if (!attachmentId || attachmentId.length > 128) return null;

  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT
         a.attachment_id,
         a.customer_id,
         a.transaction_id,
         a.bill_id,
         a.attachment_type,
         a.mime_type,
         a.data_url,
         a.width,
         a.height,
         a.created_at
       FROM customer_share_tokens t
       INNER JOIN ledger_attachments a
         ON t.store_id = a.store_id AND t.customer_id = a.customer_id
       WHERE t.token = ?
         AND t.status = 'active'
         AND (t.expires_at IS NULL OR t.expires_at > ?)
         AND a.attachment_id = ?
       LIMIT 1`
    )
    .get(token, now, attachmentId) as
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

export function listAllStoreAttachments(storeId: string): LedgerAttachment[] {
  const rows = db
    .prepare(
      `SELECT attachment_id, customer_id, transaction_id, bill_id, attachment_type,
              mime_type, data_url, width, height, created_at
       FROM ledger_attachments
       WHERE store_id = ?
       ORDER BY created_at DESC`
    )
    .all(storeId) as Array<{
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

export interface FullStoreRestorePayload {
  storeId: string;
  shopName: string;
  sharingPreference: SharingPreference;
  customShareTemplate: string;
  lastSync: string;
  products: Product[];
  deletedProductIds: string[];
  bills: Bill[];
  customers: Customer[];
  activeTokens: Record<string, string>;
  attachments: LedgerAttachment[];
  account: Omit<OwnerAccountProfile, 'deviceId' | 'deviceName'> | null;
}

export function getFullStoreRestore(
  storeId: string,
  baseUrl?: string
): FullStoreRestorePayload | null {
  const storeRow = db
    .prepare(
      `SELECT store_id, shop_name, sharing_preference, custom_share_template, state_json, updated_at
       FROM stores WHERE store_id = ? LIMIT 1`
    )
    .get(storeId) as
    | {
        store_id: string;
        shop_name: string;
        sharing_preference: string;
        custom_share_template: string;
        state_json: string;
        updated_at: string;
      }
    | undefined;

  if (!storeRow) return null;

  let products: Product[] = [];
  let bills: Bill[] = [];
  try {
    const parsed = JSON.parse(storeRow.state_json);
    if (Array.isArray(parsed?.products)) products = parsed.products;
    if (Array.isArray(parsed?.bills)) bills = parsed.bills;
  } catch {
    products = [];
    bills = [];
  }

  const deletedProdRows = db
    .prepare('SELECT product_id FROM deleted_products WHERE store_id = ?')
    .all(storeId) as Array<{ product_id: string }>;
  const deletedProdSet = new Set(deletedProdRows.map((r) => r.product_id));
  products = products.filter((p) => p && typeof p.id === 'string' && !deletedProdSet.has(p.id));

  const activeTokens = getActiveTokensMap(storeId);
  const custRows = db
    .prepare(
      `SELECT customer_id, name, phone, portal_code, ledger_json
       FROM customers WHERE store_id = ? ORDER BY updated_at DESC`
    )
    .all(storeId) as Array<{
    customer_id: string;
    name: string;
    phone: string;
    portal_code: string;
    ledger_json: string;
  }>;

  const customers: Customer[] = custRows.map((row) => {
    let ledger: LedgerEntry[] = [];
    try {
      const parsed = JSON.parse(row.ledger_json);
      if (Array.isArray(parsed)) ledger = deduplicateLedgerEntries(parsed);
    } catch {
      ledger = [];
    }
    const acc = computeLedgerAccounting(ledger);
    const token = activeTokens[row.customer_id] || null;
    const shareUrl =
      token && baseUrl ? `${baseUrl}/shared-ledger?token=${encodeURIComponent(token)}` : null;

    return {
      id: row.customer_id,
      name: row.name,
      phone: row.phone,
      portalCode: row.portal_code,
      balance: acc.netBalance,
      ledger,
      shareToken: token,
      shareUrl,
    };
  });

  const accRow = db
    .prepare(
      `SELECT account_id, phone_e164, owner_name, created_at
       FROM owner_accounts WHERE store_id = ? LIMIT 1`
    )
    .get(storeId) as
    | {
        account_id: string;
        phone_e164: string;
        owner_name: string;
        created_at: string;
      }
    | undefined;

  return {
    storeId: storeRow.store_id,
    shopName: storeRow.shop_name || '',
    sharingPreference: storeRow.sharing_preference === 'sms' ? 'sms' : 'whatsapp',
    customShareTemplate: storeRow.custom_share_template || '',
    lastSync: storeRow.updated_at,
    products,
    deletedProductIds: Array.from(deletedProdSet),
    bills,
    customers,
    activeTokens,
    attachments: listAllStoreAttachments(storeId),
    account: accRow
      ? {
          accountId: accRow.account_id,
          phone: accRow.phone_e164,
          ownerName: accRow.owner_name || '',
          linkedAt: accRow.created_at,
        }
      : null,
  };
}

export type OtpPurpose = 'register' | 'login' | 'recover';

export class AuthFlowError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createOtpChallenge(
  phoneRaw: string,
  purpose: OtpPurpose
): {
  challengeId: string;
  phoneE164: string;
  purpose: OtpPurpose;
  otp: string;
  expiresAt: string;
} {
  const phoneE164 = normalizePhoneE164(phoneRaw);
  if (!phoneE164) {
    throw new AuthFlowError(
      400,
      'Enter a valid mobile phone number with country code (e.g. 03001234567 or +923001234567)'
    );
  }
  if (purpose !== 'register' && purpose !== 'login' && purpose !== 'recover') {
    throw new AuthFlowError(400, 'Invalid OTP purpose');
  }

  const existingAcc = db
    .prepare('SELECT account_id FROM owner_accounts WHERE phone_e164 = ? LIMIT 1')
    .get(phoneE164) as { account_id: string } | undefined;

  if (purpose === 'register' && existingAcc) {
    throw new AuthFlowError(
      409,
      'This phone number is already registered. Choose "Sign In / Restore" to connect this device.'
    );
  }
  if ((purpose === 'login' || purpose === 'recover') && !existingAcc) {
    throw new AuthFlowError(404, 'No KhataPOS cloud account found for this phone number.');
  }

  const windowStart = new Date(Date.now() - OTP_RATE_WINDOW_MS).toISOString();
  const countRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM otp_challenges
       WHERE phone_e164 = ? AND created_at > ?`
    )
    .get(phoneE164, windowStart) as { cnt: number } | undefined;

  if ((countRow?.cnt || 0) >= OTP_RATE_MAX_PER_WINDOW) {
    throw new AuthFlowError(429, 'Too many OTP requests for this phone number. Wait a few minutes.');
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const challengeId = `otp_${crypto.randomBytes(12).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();

  db.prepare(
    `INSERT INTO otp_challenges (challenge_id, phone_e164, purpose, otp_hash, attempts, expires_at, consumed_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, NULL, ?)`
  ).run(challengeId, phoneE164, purpose, hashScryptValue(otp), expiresAt, now.toISOString());

  return {
    challengeId,
    phoneE164,
    purpose,
    otp,
    expiresAt,
  };
}

export interface AuthCompleteResult {
  storeId: string;
  syncSecret: string;
  deviceId: string;
  deviceName: string;
  account: OwnerAccountProfile;
  recoveryKey?: string;
  restore: FullStoreRestorePayload;
}

export function verifyOtpChallengeAndAuthenticate(params: {
  phoneRaw: string;
  challengeId: string;
  otp: string;
  purpose: OtpPurpose;
  deviceName?: string;
  ownerName?: string;
  existingStoreId?: string;
  existingSyncSecret?: string;
  baseUrl?: string;
}): AuthCompleteResult {
  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    throw new AuthFlowError(400, 'Invalid phone number');
  }

  const cleanOtp = String(params.otp || '').trim();
  const cleanChallengeId = String(params.challengeId || '').trim();
  if (!cleanChallengeId || !/^\d{6}$/.test(cleanOtp)) {
    throw new AuthFlowError(400, 'Enter the 6-digit verification OTP');
  }

  const challenge = db
    .prepare(
      `SELECT challenge_id, phone_e164, purpose, otp_hash, attempts, expires_at, consumed_at
       FROM otp_challenges
       WHERE challenge_id = ? LIMIT 1`
    )
    .get(cleanChallengeId) as
    | {
        challenge_id: string;
        phone_e164: string;
        purpose: string;
        otp_hash: string;
        attempts: number;
        expires_at: string;
        consumed_at: string | null;
      }
    | undefined;

  if (!challenge || challenge.phone_e164 !== phoneE164 || challenge.purpose !== params.purpose) {
    throw new AuthFlowError(400, 'Invalid OTP verification challenge');
  }
  if (challenge.consumed_at) {
    throw new AuthFlowError(400, 'This OTP code has already been used. Request a new code.');
  }
  if (Date.parse(challenge.expires_at) <= Date.now()) {
    throw new AuthFlowError(400, 'Verification OTP expired. Request a new code.');
  }
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    throw new AuthFlowError(429, 'Too many wrong OTP attempts. Request a new verification code.');
  }

  if (!verifyScryptValue(cleanOtp, challenge.otp_hash)) {
    const nextAttempts = challenge.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE challenge_id = ?').run(
      nextAttempts,
      cleanChallengeId
    );
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    throw new AuthFlowError(
      401,
      remaining > 0
        ? `Incorrect OTP code (${remaining} attempts remaining)`
        : 'Maximum OTP attempts exceeded. Request a new OTP code.'
    );
  }

  const now = new Date().toISOString();
  const cleanDeviceName =
    String(params.deviceName || '').trim().slice(0, 80) || 'KhataPOS Device';
  const cleanOwnerName = String(params.ownerName || '').trim().slice(0, 80);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE challenge_id = ?').run(
      now,
      cleanChallengeId
    );

    const existingAcc = db
      .prepare('SELECT account_id, phone_e164, store_id, owner_name, created_at FROM owner_accounts WHERE phone_e164 = ? LIMIT 1')
      .get(phoneE164) as
      | {
          account_id: string;
          phone_e164: string;
          store_id: string;
          owner_name: string;
          created_at: string;
        }
      | undefined;

    let storeId: string;
    let accountId: string;
    let ownerName: string;
    let linkedAt: string;
    let recoveryKey: string | undefined;

    if (params.purpose === 'register') {
      if (existingAcc) {
        throw new AuthFlowError(409, 'Phone number is already registered.');
      }

      // Bind existing local storeId if authenticated and unlinked to any other phone account
      let reuseStoreId: string | null = null;
      if (params.existingStoreId && params.existingSyncSecret) {
        const authOk = verifyStoreSecret(params.existingStoreId, params.existingSyncSecret);
        if (authOk) {
          const storeAlreadyLinked = db
            .prepare('SELECT 1 AS ok FROM owner_accounts WHERE store_id = ? LIMIT 1')
            .get(params.existingStoreId) as { ok: number } | undefined;
          if (!storeAlreadyLinked) {
            reuseStoreId = params.existingStoreId;
          }
        }
      }

      if (reuseStoreId) {
        storeId = reuseStoreId;
      } else {
        storeId = `st_${crypto.randomBytes(12).toString('hex')}`;
        const rootSecret = crypto.randomBytes(32).toString('hex');
        db.prepare(
          `INSERT INTO stores (store_id, sync_secret_hash, shop_name, sharing_preference, custom_share_template, state_json, updated_at)
           VALUES (?, ?, '', 'whatsapp', '', '{"products":[],"bills":[]}', ?)`
        ).run(storeId, hashSecret(rootSecret), now);
      }

      accountId = `acc_${crypto.randomBytes(10).toString('hex')}`;
      ownerName = cleanOwnerName;
      linkedAt = now;
      recoveryKey = generateRecoveryKeyPlain();

      db.prepare(
        `INSERT INTO owner_accounts (account_id, phone_e164, store_id, owner_name, recovery_key_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        accountId,
        phoneE164,
        storeId,
        ownerName,
        hashScryptValue(normalizeRecoveryKeyInput(recoveryKey)),
        now,
        now
      );
    } else {
      if (!existingAcc) {
        throw new AuthFlowError(404, 'No KhataPOS cloud account found for this phone number.');
      }
      storeId = existingAcc.store_id;
      accountId = existingAcc.account_id;
      ownerName = cleanOwnerName || existingAcc.owner_name || '';
      linkedAt = existingAcc.created_at;

      if (cleanOwnerName && cleanOwnerName !== existingAcc.owner_name) {
        db.prepare('UPDATE owner_accounts SET owner_name = ?, updated_at = ? WHERE account_id = ?').run(
          cleanOwnerName,
          now,
          accountId
        );
      }
    }

    const deviceId = `dev_${crypto.randomBytes(10).toString('hex')}`;
    const deviceSecret = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO owner_devices (device_id, account_id, store_id, device_name, secret_hash, created_at, last_seen_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      deviceId,
      accountId,
      storeId,
      cleanDeviceName,
      hashSecret(deviceSecret),
      now,
      now
    );

    db.exec('COMMIT');

    const restore = getFullStoreRestore(storeId, params.baseUrl);
    if (!restore) {
      throw new AuthFlowError(500, 'Unable to load store records after authentication');
    }

    return {
      storeId,
      syncSecret: deviceSecret,
      deviceId,
      deviceName: cleanDeviceName,
      account: {
        accountId,
        phone: phoneE164,
        ownerName,
        deviceId,
        deviceName: cleanDeviceName,
        linkedAt,
      },
      recoveryKey,
      restore,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function recoverAccountWithRecoveryKey(params: {
  phoneRaw: string;
  recoveryKey: string;
  deviceName?: string;
  baseUrl?: string;
}): AuthCompleteResult {
  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    throw new AuthFlowError(400, 'Enter a valid registered phone number');
  }
  const cleanKey = normalizeRecoveryKeyInput(params.recoveryKey);
  if (!cleanKey || cleanKey.length < 8) {
    throw new AuthFlowError(400, 'Enter your valid Account Recovery Key (KP-XXXX-XXXX-XXXX)');
  }

  const acc = db
    .prepare(
      `SELECT account_id, phone_e164, store_id, owner_name, recovery_key_hash, created_at
       FROM owner_accounts WHERE phone_e164 = ? LIMIT 1`
    )
    .get(phoneE164) as
    | {
        account_id: string;
        phone_e164: string;
        store_id: string;
        owner_name: string;
        recovery_key_hash: string;
        created_at: string;
      }
    | undefined;

  if (!acc || !verifyScryptValue(cleanKey, acc.recovery_key_hash)) {
    throw new AuthFlowError(401, 'Phone number or Account Recovery Key is incorrect');
  }

  const now = new Date().toISOString();
  const cleanDeviceName =
    String(params.deviceName || '').trim().slice(0, 80) || 'Recovered Device';
  const deviceId = `dev_${crypto.randomBytes(10).toString('hex')}`;
  const deviceSecret = crypto.randomBytes(32).toString('hex');

  db.prepare(
    `INSERT INTO owner_devices (device_id, account_id, store_id, device_name, secret_hash, created_at, last_seen_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    deviceId,
    acc.account_id,
    acc.store_id,
    cleanDeviceName,
    hashSecret(deviceSecret),
    now,
    now
  );

  const restore = getFullStoreRestore(acc.store_id, params.baseUrl);
  if (!restore) {
    throw new AuthFlowError(500, 'Store data missing during recovery');
  }

  return {
    storeId: acc.store_id,
    syncSecret: deviceSecret,
    deviceId,
    deviceName: cleanDeviceName,
    account: {
      accountId: acc.account_id,
      phone: acc.phone_e164,
      ownerName: acc.owner_name || '',
      deviceId,
      deviceName: cleanDeviceName,
      linkedAt: acc.created_at,
    },
    restore,
  };
}

export function rotateAccountRecoveryKey(storeId: string): string | null {
  const acc = db
    .prepare('SELECT account_id FROM owner_accounts WHERE store_id = ? LIMIT 1')
    .get(storeId) as { account_id: string } | undefined;
  if (!acc) return null;

  const newKey = generateRecoveryKeyPlain();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE owner_accounts SET recovery_key_hash = ?, updated_at = ? WHERE account_id = ?'
  ).run(hashScryptValue(normalizeRecoveryKeyInput(newKey)), now, acc.account_id);
  return newKey;
}

export function listStoreDevices(storeId: string, currentDeviceId?: string): OwnerDeviceInfo[] {
  const rows = db
    .prepare(
      `SELECT device_id, device_name, created_at, last_seen_at, revoked_at
       FROM owner_devices
       WHERE store_id = ?
       ORDER BY last_seen_at DESC`
    )
    .all(storeId) as Array<{
    device_id: string;
    device_name: string;
    created_at: string;
    last_seen_at: string;
    revoked_at: string | null;
  }>;

  return rows.map((r) => ({
    deviceId: r.device_id,
    deviceName: r.device_name,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    revokedAt: r.revoked_at,
    current: Boolean(currentDeviceId && r.device_id === currentDeviceId),
  }));
}

export function revokeStoreDevice(storeId: string, deviceId: string): boolean {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE owner_devices
       SET revoked_at = ?
       WHERE store_id = ? AND device_id = ? AND revoked_at IS NULL`
    )
    .run(now, storeId, deviceId);
  return Number(res.changes || 0) > 0;
}

export function createDatabaseSnapshot(reason = 'auto'): {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
} {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeReason = reason.replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'auto';
  const fileName = `khatapos-${safeReason}-${stamp}.db`;
  const filePath = path.join(BACKUP_DIR, fileName);
  const escapedSqlPath = filePath.replace(/'/g, "''");

  db.exec(`VACUUM INTO '${escapedSqlPath}'`);

  // Rotate older backups, retaining latest MAX_SNAPSHOT_RETENTION files
  try {
    const entries = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.db'))
      .map((name) => {
        const full = path.join(BACKUP_DIR, name);
        const st = fs.statSync(full);
        return { name, full, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of entries.slice(MAX_SNAPSHOT_RETENTION)) {
      fs.unlinkSync(stale.full);
    }
  } catch {
    // Non-fatal rotation cleanup failure
  }

  const stat = fs.statSync(filePath);
  return {
    fileName,
    filePath,
    sizeBytes: stat.size,
    createdAt: new Date().toISOString(),
  };
}

export function listDatabaseSnapshots(): Array<{ fileName: string; sizeBytes: number; createdAt: string }> {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.db'))
      .map((name) => {
        const st = fs.statSync(path.join(BACKUP_DIR, name));
        return {
          fileName: name,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
        };
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch {
    return [];
  }
}

export function deleteOwnerAccountAndStoreTx(storeId: string): boolean {
  if (!storeId) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM owner_devices WHERE store_id = ?').run(storeId);
    db.prepare('DELETE FROM owner_accounts WHERE store_id = ?').run(storeId);
    const res = db.prepare('DELETE FROM stores WHERE store_id = ?').run(storeId);
    db.exec('COMMIT');

    // Clean up physical attachment directory if present
    try {
      const storeAttDir = path.join(DATA_DIR, 'attachments', storeId.replace(/[^a-zA-Z0-9_-]/g, '_'));
      if (fs.existsSync(storeAttDir)) {
        fs.rmSync(storeAttDir, { recursive: true, force: true });
      }
    } catch {
      // non-fatal cleanup
    }

    return Number(res.changes || 0) > 0;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

