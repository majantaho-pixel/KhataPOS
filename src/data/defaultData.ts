import { KiranaAppState } from '../types';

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

  const productByName = new Map(products.map((p) => [p.name, p]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const bills = filteredBills.map((b) => {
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

    return { ...b, items, totalProfit };
  });

  return {
    shopName: typeof raw.shopName === 'string' ? raw.shopName : '',
    products,
    customers: filteredCustomers,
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
