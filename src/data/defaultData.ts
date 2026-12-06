import { KiranaAppState } from '../types.ts';
import { computeLedgerAccounting } from '../utils/ledgerAccounting.ts';

export const STORAGE_KEY = 'khatapos_live_v2';
export const LEGACY_STORAGE_KEY = 'kirana_pos_prototype_v1';

const DEMO_PRODUCT_IDS = new Set([
  'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10',
]);
const DEMO_CUSTOMER_IDS = new Set(['c1', 'c2', 'c3']);
const DEMO_BILL_IDS = new Set(['B-1001', 'B-1002']);

export function createEmptyStoreState(): KiranaAppState {
  return {
    shopName: '',
    sharingPreference: 'whatsapp',
    customShareTemplate: '',
    cloudServerUrl: '',
    language: 'en',
    appearanceDensity: 'comfortable',
    security: {
      pinHash: null,
      biometricEnabled: false,
      webCredentialId: null,
      appLockEnabled: false,
      recoveryCodeHash: null,
      failedAttempts: 0,
      lockoutUntil: 0,
    },
    products: [],
    customers: [],
    bills: [],
    pendingSync: 0,
    lastSync: new Date().toISOString(),
  };
}

export function normalizeKiranaState(
  raw: KiranaAppState,
  stripLegacyDemo = false
): KiranaAppState {
  const rawProducts = Array.isArray(raw.products) ? raw.products : [];
  const rawCustomers = Array.isArray(raw.customers) ? raw.customers : [];
  const rawBills = Array.isArray(raw.bills) ? raw.bills : [];

  const filteredProducts = stripLegacyDemo
    ? rawProducts.filter((p) => !DEMO_PRODUCT_IDS.has(p.id))
    : rawProducts;

  const filteredCustomers = stripLegacyDemo
    ? rawCustomers.filter((c) => !DEMO_CUSTOMER_IDS.has(c.id))
    : rawCustomers;

  const filteredBills = stripLegacyDemo
    ? rawBills.filter((b) => !DEMO_BILL_IDS.has(b.id))
    : rawBills;

  const products = filteredProducts.map((p) => ({
    ...p,
    costPrice:
      typeof p.costPrice === 'number' && p.costPrice >= 0
        ? p.costPrice
        : Math.round(p.price * 0.88),
  }));

  const customers = filteredCustomers.map((c) => {
    const ledger = Array.isArray(c.ledger) ? c.ledger : [];
    const acc = computeLedgerAccounting(ledger);
    return {
      ...c,
      phone: typeof c.phone === 'string' ? c.phone : '',
      ledger,
      balance: acc.netBalance,
    };
  });

  const productByName = new Map(products.map((p) => [p.name, p]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const seenBillIds = new Set<string>();
  let maxBillNumber = 1000;
  for (const b of filteredBills) {
    const match = /^B-(\d+)$/.exec(String(b.id || ''));
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxBillNumber) maxBillNumber = n;
    }
  }

  const bills = filteredBills.map((b) => {
    let uniqueId = String(b.id || '').trim();
    if (!uniqueId || seenBillIds.has(uniqueId)) {
      do {
        maxBillNumber += 1;
        uniqueId = `B-${maxBillNumber}`;
      } while (seenBillIds.has(uniqueId));
    }
    seenBillIds.add(uniqueId);

    const items = (b.items || []).map((item) => {
      const matched =
        (item.productId ? productById.get(item.productId) : undefined) ||
        productByName.get(item.name);
      const qty =
        typeof item.qty === 'number' && item.qty > 0
          ? item.qty
          : item.rate > 0
            ? Number((item.total / item.rate).toFixed(3))
            : 1;
      const costPrice =
        typeof item.costPrice === 'number' && item.costPrice >= 0
          ? item.costPrice
          : matched
            ? matched.costPrice
            : Math.round(item.rate * 0.88);
      const profit =
        typeof item.profit === 'number'
          ? item.profit
          : Math.round(item.total - costPrice * qty);
      return {
        ...item,
        productId: item.productId || matched?.id,
        type: item.type || matched?.type,
        qty,
        costPrice,
        profit,
      };
    });

    const totalProfit =
      typeof b.totalProfit === 'number'
        ? b.totalProfit
        : items.reduce((sum, it) => sum + (it.profit || 0), 0);

    return { ...b, id: uniqueId, items, totalProfit };
  });

  const rawSec = raw.security && typeof raw.security === 'object' ? raw.security : {};

  return {
    storeId: typeof raw.storeId === 'string' ? raw.storeId : undefined,
    syncSecret: typeof raw.syncSecret === 'string' ? raw.syncSecret : undefined,
    shopName: typeof raw.shopName === 'string' ? raw.shopName : '',
    sharingPreference: raw.sharingPreference === 'sms' ? 'sms' : 'whatsapp',
    customShareTemplate:
      typeof raw.customShareTemplate === 'string' ? raw.customShareTemplate : '',
    cloudServerUrl:
      typeof raw.cloudServerUrl === 'string' ? raw.cloudServerUrl : '',
    language: raw.language === 'ur' ? 'ur' : 'en',
    appearanceDensity: raw.appearanceDensity === 'compact' ? 'compact' : 'comfortable',
    security: {
      pinHash: typeof rawSec.pinHash === 'string' ? rawSec.pinHash : null,
      biometricEnabled: Boolean(rawSec.biometricEnabled),
      webCredentialId:
        typeof rawSec.webCredentialId === 'string' ? rawSec.webCredentialId : null,
      appLockEnabled: Boolean(rawSec.appLockEnabled),
      recoveryCodeHash:
        typeof rawSec.recoveryCodeHash === 'string' ? rawSec.recoveryCodeHash : null,
      failedAttempts: typeof rawSec.failedAttempts === 'number' ? rawSec.failedAttempts : 0,
      lockoutUntil: typeof rawSec.lockoutUntil === 'number' ? rawSec.lockoutUntil : 0,
    },
    products,
    customers,
    bills,
    pendingSync: typeof raw.pendingSync === 'number' ? raw.pendingSync : 0,
    lastSync: raw.lastSync || new Date().toISOString(),
  };
}

export function formatWeight(kg: number): string {
  if (kg < 1) return `${Math.round(kg * 1000)} g`;
  return `${Number(kg.toFixed(3))} kg`;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })}, ${formatTime(iso)}`;
}

export function formatWaPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('03')) return `92${digits.slice(1)}`;
  return digits;
}

export function isValidPhone(phone: string): boolean {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}
