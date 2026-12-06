export type ProductType = 'loose' | 'packed';

export interface Product {
  id: string;
  name: string;
  type: ProductType;
  price: number;
  costPrice: number;
  stock: number;
  lowLimit: number;
}

export interface LedgerItem {
  name: string;
  qtyLabel: string;
  total: number;
}

export interface LedgerEntry {
  id: string;
  type: 'bill' | 'payment';
  date: string;
  amount: number;
  items?: LedgerItem[];
  note?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  balance: number;
  portalCode: string;
  ledger: LedgerEntry[];
}

export type PaymentMode = 'Cash' | 'Online' | 'Udhar';

export interface BillItem {
  productId?: string;
  name: string;
  type?: ProductType;
  qty?: number;
  qtyLabel: string;
  rate: number;
  costPrice?: number;
  total: number;
  profit?: number;
}

export interface Bill {
  id: string;
  date: string;
  paymentMode: PaymentMode;
  customerName: string;
  customerId?: string | null;
  total: number;
  totalProfit?: number;
  items: BillItem[];
}

export interface CartItem {
  cartId: string;
  productId: string;
  name: string;
  type: ProductType;
  rate: number;
  costPrice: number;
  qty: number;
  qtyLabel: string;
  total: number;
}

export interface KiranaAppState {
  shopName?: string;
  products: Product[];
  customers: Customer[];
  bills: Bill[];
  pendingSync: number;
  lastSync: string;
}

export type TabId = 'pos' | 'khata' | 'stock' | 'dashboard' | 'settings';
