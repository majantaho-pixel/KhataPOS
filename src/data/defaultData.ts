import { KiranaAppState } from '../types';

export const STORAGE_KEY = 'kirana_pos_prototype_v1';

export function createDefaultData(): KiranaAppState {
  const now = Date.now();
  return {
    shopName: '',
    products: [
      { id: 'p1', name: 'Chini (Sugar)', type: 'loose', price: 160, costPrice: 142, stock: 42.5, lowLimit: 10 },
      { id: 'p2', name: 'Chakki Atta (Flour)', type: 'loose', price: 135, costPrice: 120, stock: 85.0, lowLimit: 20 },
      { id: 'p3', name: 'Basmati Chawal (Rice)', type: 'loose', price: 320, costPrice: 275, stock: 30.0, lowLimit: 8 },
      { id: 'p4', name: 'Daal Chana', type: 'loose', price: 280, costPrice: 245, stock: 14.5, lowLimit: 5 },
      { id: 'p5', name: 'Cooking Oil 1L Pouch', type: 'packed', price: 540, costPrice: 495, stock: 24, lowLimit: 6 },
      { id: 'p6', name: 'Tapal Danedar 190g', type: 'packed', price: 380, costPrice: 340, stock: 18, lowLimit: 5 },
      { id: 'p7', name: 'Milk Pak 1 Litre', type: 'packed', price: 310, costPrice: 282, stock: 15, lowLimit: 6 },
      { id: 'p8', name: 'Lifebuoy Soap', type: 'packed', price: 110, costPrice: 92, stock: 30, lowLimit: 8 },
      { id: 'p9', name: 'Lays Classic Rs.50', type: 'packed', price: 50, costPrice: 42, stock: 4, lowLimit: 5 },
      { id: 'p10', name: 'Lal Mirch Powder', type: 'loose', price: 900, costPrice: 760, stock: 6.0, lowLimit: 2 },
    ],
    customers: [
      {
        id: 'c1',
        name: 'Tariq Mahmood',
        phone: '03001234567',
        balance: 1480,
        portalCode: 'TRQ-4821',
        ledger: [
          {
            id: 'l1',
            type: 'bill',
            date: new Date(now - 86400000 * 2).toISOString(),
            amount: 980,
            items: [
              { name: 'Chini (Sugar)', qtyLabel: '2 kg', total: 320 },
              { name: 'Chakki Atta (Flour)', qtyLabel: '2 kg', total: 270 },
              { name: 'Tapal Danedar 190g', qtyLabel: '1 pc', total: 390 },
            ],
          },
          {
            id: 'l2',
            type: 'bill',
            date: new Date(now - 86400000).toISOString(),
            amount: 1000,
            items: [
              { name: 'Cooking Oil 1L Pouch', qtyLabel: '1 pc', total: 540 },
              { name: 'Basmati Chawal (Rice)', qtyLabel: '1.44 kg', total: 460 },
            ],
          },
          {
            id: 'l3',
            type: 'payment',
            date: new Date(now - 3600000 * 12).toISOString(),
            amount: 500,
            note: 'Cash received',
          },
        ],
      },
      {
        id: 'c2',
        name: 'Bilal Ahmed',
        phone: '03217654321',
        balance: 620,
        portalCode: 'BIL-9104',
        ledger: [
          {
            id: 'l4',
            type: 'bill',
            date: new Date(now - 3600000 * 5).toISOString(),
            amount: 620,
            items: [{ name: 'Milk Pak 1 Litre', qtyLabel: '2 pc', total: 620 }],
          },
        ],
      },
      {
        id: 'c3',
        name: 'Haji Farooq',
        phone: '03339876543',
        balance: 0,
        portalCode: 'FRQ-3310',
        ledger: [],
      },
    ],
    bills: [
      {
        id: 'B-1001',
        date: new Date(now - 3600000 * 5).toISOString(),
        paymentMode: 'Udhar',
        customerName: 'Bilal Ahmed',
        customerId: 'c2',
        total: 620,
        totalProfit: 56,
        items: [
          {
            productId: 'p7',
            name: 'Milk Pak 1 Litre',
            type: 'packed',
            qty: 2,
            qtyLabel: '2 pc',
            rate: 310,
            costPrice: 282,
            total: 620,
            profit: 56,
          },
        ],
      },
      {
        id: 'B-1002',
        date: new Date(now - 3600000 * 2).toISOString(),
        paymentMode: 'Cash',
        customerName: 'Walk-in Customer',
        customerId: null,
        total: 390,
        totalProfit: 50,
        items: [
          {
            productId: 'p1',
            name: 'Chini (Sugar)',
            type: 'loose',
            qty: 1.25,
            qtyLabel: '1.25 kg',
            rate: 160,
            costPrice: 142,
            total: 200,
            profit: 23,
          },
          {
            productId: 'p8',
            name: 'Lifebuoy Soap',
            type: 'packed',
            qty: 1,
            qtyLabel: '1 pc',
            rate: 110,
            costPrice: 92,
            total: 110,
            profit: 18,
          },
          {
            productId: 'p2',
            name: 'Chakki Atta (Flour)',
            type: 'loose',
            qty: 0.593,
            qtyLabel: '593 g',
            rate: 135,
            costPrice: 120,
            total: 80,
            profit: 9,
          },
        ],
      },
    ],
    pendingSync: 0,
    lastSync: new Date(now).toISOString(),
  };
}

export function normalizeKiranaState(raw: KiranaAppState): KiranaAppState {
  const defaults = createDefaultData();
  const defaultMap = new Map(defaults.products.map((p) => [p.id, p]));

  const products = (raw.products || []).map((p) => {
    const fallback = defaultMap.get(p.id);
    const costPrice =
      typeof p.costPrice === 'number' && p.costPrice >= 0
        ? p.costPrice
        : fallback
          ? fallback.costPrice
          : Math.round(p.price * 0.88);
    return { ...p, costPrice };
  });

  const productByName = new Map(products.map((p) => [p.name, p]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const bills = (raw.bills || []).map((b) => {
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
    ...raw,
    shopName: typeof raw.shopName === 'string' ? raw.shopName : '',
    products,
    bills,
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
