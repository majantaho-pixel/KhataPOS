import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ShoppingBag,
  Users,
  Package,
  BarChart3,
  Search,
  Wifi,
  WifiOff,
  RefreshCw,
  X,
  ArrowRight,
  Settings,
} from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import {
  Bill,
  CartItem,
  Customer,
  KiranaAppState,
  PaymentMode,
  Product,
  TabId,
} from './types';
import {
  STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  createEmptyStoreState,
  normalizeKiranaState,
  formatWeight,
} from './data/defaultData';
import { LooseCalculatorModal } from './components/LooseCalculatorModal';
import { CartPanel } from './components/CartPanel';
import { ReceiptModal } from './components/ReceiptModal';
import { KhataView } from './components/KhataView';
import { StockView } from './components/StockView';
import { RecordsView } from './components/RecordsView';
import { SettingsView } from './components/SettingsView';
import { AddCustomerModal } from './components/AddCustomerModal';
import { BrandMark, SplashLogo } from './components/SplashLogo';

function loadInitialState(): KiranaAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.products) && Array.isArray(parsed.customers)) {
        return normalizeKiranaState(parsed, false);
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw);
      if (legacyParsed && Array.isArray(legacyParsed.products)) {
        const migrated = normalizeKiranaState(legacyParsed, true);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {
    // ignore storage read errors and fall back to clean store
  }
  return createEmptyStoreState();
}

export default function App() {
  const [state, setState] = useState<KiranaAppState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<TabId>('pos');
  const [posFilter, setPosFilter] = useState<'all' | 'loose' | 'packed'>('all');
  const [posSearch, setPosSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('Cash');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    const initial = loadInitialState();
    return initial.customers[0]?.id || '';
  });

  const [browserOffline, setBrowserOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const [looseProduct, setLooseProduct] = useState<Product | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState<boolean>(false);
  const [activeReceipt, setActiveReceipt] = useState<Bill | null>(null);
  const [newCustomerContext, setNewCustomerContext] = useState<'none' | 'cart' | 'khata'>('none');
  const [showSplash, setShowSplash] = useState<boolean>(true);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const offline = simulatedOffline || browserOffline;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2400);
  }, []);

  const persistState = useCallback(
    (nextState: KiranaAppState, recordPending = true) => {
      const updated: KiranaAppState = {
        ...nextState,
        pendingSync: recordPending
          ? offline
            ? (nextState.pendingSync || 0) + 1
            : 0
          : nextState.pendingSync,
        lastSync:
          recordPending && !offline ? new Date().toISOString() : nextState.lastSync,
      };
      setState(updated);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage quota errors
      }
    },
    [offline]
  );

  const runCloudSync = useCallback(() => {
    if (simulatedOffline || browserOffline) {
      showToast('Connect to internet to sync backup');
      return;
    }
    setIsSyncing(true);
    window.setTimeout(() => {
      setIsSyncing(false);
      setState((prev) => {
        const synced: KiranaAppState = {
          ...prev,
          pendingSync: 0,
          lastSync: new Date().toISOString(),
        };
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(synced));
        } catch {
          // ignore
        }
        return synced;
      });
      showToast('Cloud backup uploaded!');
    }, 1000);
  }, [simulatedOffline, browserOffline, showToast]);

  useEffect(() => {
    const handleOnline = () => {
      setBrowserOffline(false);
      if (!simulatedOffline && state.pendingSync > 0) {
        runCloudSync();
      }
    };
    const handleOffline = () => {
      setBrowserOffline(true);
      showToast('Internet lost — Working Offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [simulatedOffline, state.pendingSync, runCloudSync, showToast]);

  const toggleNetworkSimulation = () => {
    const nextSimOffline = !simulatedOffline;
    setSimulatedOffline(nextSimOffline);
    if (!nextSimOffline && !browserOffline && state.pendingSync > 0) {
      setIsSyncing(true);
      window.setTimeout(() => {
        setIsSyncing(false);
        setState((prev) => {
          const synced: KiranaAppState = {
            ...prev,
            pendingSync: 0,
            lastSync: new Date().toISOString(),
          };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(synced));
          return synced;
        });
        showToast('Online! Offline changes synced');
      }, 1000);
    } else {
      showToast(
        nextSimOffline || browserOffline
          ? 'Offline Mode: Saving locally'
          : 'Online Mode Active'
      );
    }
  };

  /* ---------------- POS HANDLERS ---------------- */
  const handleProductTap = (product: Product) => {
    if (product.stock <= 0) {
      showToast('Out of stock! Update in Stock tab');
      return;
    }
    if (product.type === 'packed') {
      const existing = cart.find((c) => c.productId === product.id);
      if (existing) {
        if (existing.qty + 1 > product.stock) {
          showToast('Not enough stock available');
          return;
        }
        setCart((prev) =>
          prev.map((c) =>
            c.productId === product.id
              ? {
                  ...c,
                  qty: c.qty + 1,
                  qtyLabel: `${c.qty + 1} pc`,
                  total: (c.qty + 1) * product.price,
                }
              : c
          )
        );
      } else {
        setCart((prev) => [
          ...prev,
          {
            cartId: `ci_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            productId: product.id,
            name: product.name,
            type: 'packed',
            rate: product.price,
            costPrice: product.costPrice,
            qty: 1,
            qtyLabel: '1 pc',
            total: product.price,
          },
        ]);
      }
      showToast(`Added ${product.name}`);
    } else {
      setLooseProduct(product);
    }
  };

  const handleAddLooseItem = (qtyKg: number, totalRs: number) => {
    if (!looseProduct) return;
    setCart((prev) => [
      ...prev,
      {
        cartId: `ci_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        productId: looseProduct.id,
        name: looseProduct.name,
        type: 'loose',
        rate: looseProduct.price,
        costPrice: looseProduct.costPrice,
        qty: qtyKg,
        qtyLabel: formatWeight(qtyKg),
        total: totalRs,
      },
    ]);
    showToast(`Added ${formatWeight(qtyKg)} ${looseProduct.name}`);
    setLooseProduct(null);
  };

  const handleAdjustPackedQty = (cartId: string, delta: number) => {
    const item = cart.find((c) => c.cartId === cartId);
    if (!item) return;
    const product = state.products.find((p) => p.id === item.productId);
    const nextQty = item.qty + delta;
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((c) => c.cartId !== cartId));
      return;
    }
    if (product && nextQty > product.stock) {
      showToast(`Only ${product.stock} pcs in stock`);
      return;
    }
    setCart((prev) =>
      prev.map((c) =>
        c.cartId === cartId
          ? {
              ...c,
              qty: nextQty,
              qtyLabel: `${nextQty} pc`,
              total: nextQty * c.rate,
            }
          : c
      )
    );
  };

  const handleRemoveCartItem = (cartId: string) => {
    setCart((prev) => {
      const next = prev.filter((c) => c.cartId !== cartId);
      if (next.length === 0) setMobileCartOpen(false);
      return next;
    });
  };

  const handleFinalizeBill = () => {
    if (cart.length === 0) return;
    const activeCustId = selectedCustomerId || state.customers[0]?.id || '';
    if (paymentMode === 'Udhar' && !activeCustId) {
      showToast('Please add or select a customer for Udhar');
      return;
    }

    const total = cart.reduce((sum, item) => sum + item.total, 0);
    const nowIso = new Date().toISOString();
    const billId = `B-${1001 + state.bills.length}`;

    const nextProducts = state.products.map((p) => {
      const deducted = cart
        .filter((c) => c.productId === p.id)
        .reduce((s, c) => s + c.qty, 0);
      if (deducted === 0) return p;
      return {
        ...p,
        stock: Math.max(0, Number((p.stock - deducted).toFixed(3))),
      };
    });

    let customerName = 'Walk-in Customer';
    let billCustId: string | null = null;
    let nextCustomers = state.customers;

    if (paymentMode === 'Udhar') {
      const cust = state.customers.find((c) => c.id === activeCustId);
      if (cust) {
        customerName = cust.name;
        billCustId = cust.id;
        nextCustomers = state.customers.map((c) =>
          c.id === cust.id
            ? {
                ...c,
                balance: c.balance + total,
                ledger: [
                  {
                    id: `l_${Date.now()}`,
                    type: 'bill',
                    date: nowIso,
                    amount: total,
                    items: cart.map((ci) => ({
                      name: ci.name,
                      qtyLabel: ci.qtyLabel,
                      total: ci.total,
                    })),
                  },
                  ...c.ledger,
                ],
              }
            : c
        );
      }
    }

    const billItems = cart.map((c) => {
      const itemProfit = Math.round(c.total - c.costPrice * c.qty);
      return {
        productId: c.productId,
        name: c.name,
        type: c.type,
        qty: c.qty,
        qtyLabel: c.qtyLabel,
        rate: c.rate,
        costPrice: c.costPrice,
        total: c.total,
        profit: itemProfit,
      };
    });

    const newBill: Bill = {
      id: billId,
      date: nowIso,
      paymentMode,
      customerName,
      customerId: billCustId,
      total,
      totalProfit: billItems.reduce((sum, it) => sum + (it.profit || 0), 0),
      items: billItems,
    };

    const nextState: KiranaAppState = {
      ...state,
      products: nextProducts,
      customers: nextCustomers,
      bills: [newBill, ...state.bills],
    };

    persistState(nextState, true);
    setCart([]);
    setMobileCartOpen(false);
    setActiveReceipt(newBill);
    showToast(offline ? 'Bill saved locally (Offline)' : 'Bill saved & synced!');
  };

  /* ---------------- KHATA & STOCK HANDLERS ---------------- */
  const handleSaveNewCustomer = (name: string, phone: string) => {
    const newCustomer: Customer = {
      id: `c_${Date.now()}`,
      name,
      phone,
      balance: 0,
      portalCode: `${name.slice(0, 3).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`,
      ledger: [],
    };
    const nextState: KiranaAppState = {
      ...state,
      customers: [newCustomer, ...state.customers],
    };
    persistState(nextState, true);
    setSelectedCustomerId(newCustomer.id);
    setNewCustomerContext('none');
    showToast('Customer added');
  };

  const handleReceivePayment = (customerId: string, amount: number, note: string) => {
    const nextCustomers = state.customers.map((c) =>
      c.id === customerId
        ? {
            ...c,
            balance: Math.max(0, c.balance - amount),
            ledger: [
              {
                id: `p_${Date.now()}`,
                type: 'payment' as const,
                date: new Date().toISOString(),
                amount,
                note,
              },
              ...c.ledger,
            ],
          }
        : c
    );
    persistState({ ...state, customers: nextCustomers }, true);
    showToast(`Rs. ${amount.toLocaleString()} deducted from Khata`);
  };

  const handleDeleteCustomer = (customerId: string) => {
    const nextCustomers = state.customers.filter((c) => c.id !== customerId);
    if (selectedCustomerId === customerId) {
      setSelectedCustomerId(nextCustomers[0]?.id || '');
    }
    persistState({ ...state, customers: nextCustomers }, true);
    showToast('Customer deleted');
  };

  const handleClearCustomerKhata = (customerId: string) => {
    const nextCustomers = state.customers.map((c) =>
      c.id === customerId
        ? {
            ...c,
            balance: 0,
            ledger: [],
          }
        : c
    );
    persistState({ ...state, customers: nextCustomers }, true);
    showToast('Customer Khata cleared');
  };

  const handleDeleteLedgerEntry = (customerId: string, entryId: string) => {
    const nextCustomers = state.customers.map((c) => {
      if (c.id !== customerId) return c;
      const target = c.ledger.find((e) => e.id === entryId);
      if (!target) return c;
      const nextBalance =
        target.type === 'bill'
          ? Math.max(0, c.balance - target.amount)
          : c.balance + target.amount;
      return {
        ...c,
        balance: nextBalance,
        ledger: c.ledger.filter((e) => e.id !== entryId),
      };
    });
    persistState({ ...state, customers: nextCustomers }, true);
    showToast('Khata entry deleted');
  };

  const handleSaveProduct = (productData: Omit<Product, 'id'>, existingId?: string) => {
    let nextProducts: Product[];
    if (existingId) {
      nextProducts = state.products.map((p) =>
        p.id === existingId ? { ...p, ...productData } : p
      );
    } else {
      nextProducts = [
        {
          id: `p_${Date.now()}`,
          ...productData,
        },
        ...state.products,
      ];
    }
    persistState({ ...state, products: nextProducts }, true);
    showToast('Inventory updated');
  };

  const handleDeleteProduct = (productId: string) => {
    const nextProducts = state.products.filter((p) => p.id !== productId);
    setCart((prev) => prev.filter((c) => c.productId !== productId));
    persistState({ ...state, products: nextProducts }, true);
    showToast('Product deleted');
  };

  const handleUpdateShopName = (name: string) => {
    persistState({ ...state, shopName: name }, true);
    showToast(name ? `Shop name set to "${name}"` : 'Using default KhataPOS name');
  };

  const handleDownloadBackup = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kirana-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON downloaded');
  };

  const handleClearAllData = () => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    const fresh = createEmptyStoreState();
    setState(fresh);
    setCart([]);
    setSelectedCustomerId('');
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    showToast('All store data erased');
  };

  /* ---------------- FILTERED POS PRODUCTS ---------------- */
  const filteredProducts = state.products.filter((p) => {
    const matchFilter = posFilter === 'all' || p.type === posFilter;
    const matchSearch = p.name.toLowerCase().includes(posSearch.toLowerCase());
    return matchFilter && matchSearch;
  });

  const cartTotal = cart.reduce((sum, item) => sum + item.total, 0);
  const receiptCustomer = activeReceipt?.customerId
    ? state.customers.find((c) => c.id === activeReceipt.customerId) || null
    : null;

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'pos', label: 'Billing', icon: <ShoppingBag className="w-5 h-5" /> },
    { id: 'khata', label: 'Khata', icon: <Users className="w-5 h-5" /> },
    { id: 'stock', label: 'Stock', icon: <Package className="w-5 h-5" /> },
    { id: 'dashboard', label: 'Records', icon: <BarChart3 className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const shopName = state.shopName || '';
  const displayBrand = shopName.trim() || 'KhataPOS';

  return (
    <div className="min-h-dvh bg-[#f4f5f7] text-slate-900 flex flex-col">
      <AnimatePresence>
        {showSplash && (
          <SplashLogo shopName={shopName} onFinish={() => setShowSplash(false)} />
        )}
      </AnimatePresence>

      {/* Sticky Top Bar (3-zone on desktop, compact 2-zone on mobile) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 no-print">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('pos')}
            className="flex items-center gap-2.5 text-base sm:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 text-left"
          >
            <BrandMark className="w-8 h-8 shrink-0" />
            <span className="truncate max-w-[170px] sm:max-w-[240px]">{displayBrand}</span>
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-emerald-700' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[11px] h-0.5 bg-emerald-600 rounded-full" />
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={toggleNetworkSimulation}
            title="Tap to simulate Offline / Online mode"
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              isSyncing
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : offline
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {isSyncing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : offline ? (
              <WifiOff className="w-3.5 h-3.5" />
            ) : (
              <Wifi className="w-3.5 h-3.5" />
            )}
            <span className="tabular-nums">
              {isSyncing
                ? 'Syncing...'
                : offline
                  ? state.pendingSync > 0
                    ? `Offline · ${state.pendingSync} Pending`
                    : 'Offline · Local'
                  : state.pendingSync > 0
                    ? `Online · ${state.pendingSync} Pending`
                    : 'Online · Synced'}
            </span>
          </button>
        </div>
      </header>

      {/* Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg whitespace-nowrap no-print"
        >
          {toastMsg}
        </div>
      )}

      {/* Main Content */}
      <main
        className={`flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-4 sm:py-6 no-print ${
          activeTab === 'pos' && cart.length > 0 ? 'pb-36 md:pb-8' : 'pb-24 md:pb-8'
        }`}
      >
        {activeTab === 'pos' && (
          <div className="lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
            {/* Product Catalog Column */}
            <div className="lg:col-span-8 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={posSearch}
                    onChange={(e) => setPosSearch(e.target.value)}
                    placeholder="Search items (Chini, Atta, Oil...)"
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl shrink-0">
                  {(
                    [
                      { id: 'all', label: `All (${state.products.length})` },
                      { id: 'loose', label: 'Loose / Khula' },
                      { id: 'packed', label: 'Packed' },
                    ] as { id: 'all' | 'loose' | 'packed'; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPosFilter(tab.id)}
                      className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap ${
                        posFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {state.products.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-3">
                    <Package className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">Your Store is Ready</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                    Add your own products in Stock (Per KG or Per Item) to start billing customers immediately.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('stock')}
                    className="mt-4 min-h-[44px] px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
                  >
                    <span>Add Products in Stock</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                  No items found matching "{posSearch}".
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredProducts.map((p) => {
                    const isLoose = p.type === 'loose';
                    const isLow = p.stock <= p.lowLimit;
                    const inCartCount = cart
                      .filter((c) => c.productId === p.id)
                      .reduce((s, c) => s + (isLoose ? 1 : c.qty), 0);

                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleProductTap(p)}
                        className="text-left bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-all active:scale-[0.98]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold mb-1">
                            <span className={isLoose ? 'text-amber-700' : 'text-indigo-700'}>
                              {isLoose ? 'Loose / KG' : 'Packed'}
                            </span>
                            {inCartCount > 0 && (
                              <span className="text-emerald-700 tabular-nums">
                                {isLoose ? `${inCartCount}× in bill` : `${inCartCount} in bill`}
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-slate-900 leading-snug">
                            {p.name}
                          </div>
                        </div>

                        <div>
                          <div className="text-base font-extrabold text-emerald-700 tabular-nums">
                            Rs. {p.price}
                            {isLoose ? '/kg' : ''}
                          </div>
                          <div
                            className={`text-[11px] mt-0.5 tabular-nums ${
                              isLow ? 'text-rose-600 font-semibold' : 'text-slate-500'
                            }`}
                          >
                            Stock: {isLoose ? formatWeight(p.stock) : `${p.stock} pcs`}
                            {isLow ? ' · Low' : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Desktop Docked Live Bill Panel */}
            <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20">
              <CartPanel
                cart={cart}
                customers={state.customers}
                paymentMode={paymentMode}
                selectedCustomerId={selectedCustomerId}
                onPaymentModeChange={setPaymentMode}
                onCustomerChange={setSelectedCustomerId}
                onRemoveItem={handleRemoveCartItem}
                onAdjustPackedQty={handleAdjustPackedQty}
                onClearCart={() => setCart([])}
                onOpenNewCustomer={() => setNewCustomerContext('cart')}
                onFinalizeBill={handleFinalizeBill}
              />
            </aside>
          </div>
        )}

        {activeTab === 'khata' && (
          <KhataView
            shopName={shopName}
            customers={state.customers}
            onOpenNewCustomer={() => setNewCustomerContext('khata')}
            onReceivePayment={handleReceivePayment}
            onDeleteCustomer={handleDeleteCustomer}
            onClearKhata={handleClearCustomerKhata}
            onDeleteLedgerEntry={handleDeleteLedgerEntry}
            onNotify={showToast}
          />
        )}

        {activeTab === 'stock' && (
          <StockView
            products={state.products}
            onSaveProduct={handleSaveProduct}
            onDeleteProduct={handleDeleteProduct}
            onNotify={showToast}
          />
        )}

        {activeTab === 'dashboard' && (
          <RecordsView
            bills={state.bills}
            customers={state.customers}
            pendingSync={state.pendingSync}
            lastSync={state.lastSync}
            offline={offline}
            isSyncing={isSyncing}
            onSyncNow={runCloudSync}
            onDownloadBackup={handleDownloadBackup}
            onOpenReceipt={(bill) => setActiveReceipt(bill)}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            shopName={shopName}
            products={state.products}
            bills={state.bills}
            pendingSync={state.pendingSync}
            offline={offline}
            isSyncing={isSyncing}
            onUpdateShopName={handleUpdateShopName}
            onReplaySplash={() => setShowSplash(true)}
            onSaveProduct={handleSaveProduct}
            onDeleteProduct={handleDeleteProduct}
            onSyncNow={runCloudSync}
            onDownloadBackup={handleDownloadBackup}
            onClearAllData={handleClearAllData}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Mobile Sticky Cart Trigger (POS only, hidden on lg desktop) */}
      {activeTab === 'pos' && cart.length > 0 && (
        <div className="lg:hidden fixed bottom-[72px] inset-x-3 z-30 no-print">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="w-full min-h-[52px] px-4 py-2.5 bg-slate-900 text-white rounded-2xl shadow-lg flex items-center justify-between gap-3 active:scale-[0.99] transition-transform"
          >
            <div className="text-left">
              <div className="text-[11px] text-slate-300 tabular-nums">
                {cart.length} {cart.length === 1 ? 'Item' : 'Items'} in Bill
              </div>
              <div className="text-base font-extrabold tabular-nums">
                Rs. {cartTotal.toLocaleString()}
              </div>
            </div>
            <span className="px-3.5 py-2 bg-emerald-600 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap">
              <span>View Bill</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      )}

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 items-center no-print"
        aria-label="Mobile navigation"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                active ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Checkout Sheet Modal */}
      {mobileCartOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-slate-950/50 backdrop-blur-xs no-print"
          onClick={() => setMobileCartOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full bg-white rounded-t-3xl p-4 pb-6 max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto" />
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                aria-label="Close bill drawer"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <CartPanel
              cart={cart}
              customers={state.customers}
              paymentMode={paymentMode}
              selectedCustomerId={selectedCustomerId}
              onPaymentModeChange={setPaymentMode}
              onCustomerChange={setSelectedCustomerId}
              onRemoveItem={handleRemoveCartItem}
              onAdjustPackedQty={handleAdjustPackedQty}
              onClearCart={() => {
                setCart([]);
                setMobileCartOpen(false);
              }}
              onOpenNewCustomer={() => setNewCustomerContext('cart')}
              onFinalizeBill={handleFinalizeBill}
            />
          </div>
        </div>
      )}

      {/* Loose Item Calculator Modal */}
      {looseProduct && (
        <LooseCalculatorModal
          product={looseProduct}
          onClose={() => setLooseProduct(null)}
          onAdd={handleAddLooseItem}
          onNotify={showToast}
        />
      )}

      {/* Add Customer Modal */}
      {newCustomerContext !== 'none' && (
        <AddCustomerModal
          onClose={() => setNewCustomerContext('none')}
          onSave={handleSaveNewCustomer}
          onNotify={showToast}
        />
      )}

      {/* Digital Receipt Modal */}
      {activeReceipt && (
        <ReceiptModal
          shopName={shopName}
          bill={activeReceipt}
          customer={receiptCustomer}
          onClose={() => setActiveReceipt(null)}
        />
      )}
    </div>
  );
}
