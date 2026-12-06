import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  Package,
  Plus,
  Trash2,
  Pencil,
  X,
  RefreshCw,
  Download,
  Store,
  Sparkles,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Bill, Product, ProductType } from '../types';
import { formatWeight } from '../data/defaultData';
import { PWAInstallButton } from './PWAInstallButton';
import { DeleteWarningModal } from './DeleteWarningModal';

interface SettingsViewProps {
  shopName: string;
  products: Product[];
  bills: Bill[];
  pendingSync: number;
  offline: boolean;
  isSyncing: boolean;
  onUpdateShopName: (name: string) => void;
  onReplaySplash: () => void;
  onSaveProduct: (product: Omit<Product, 'id'>, existingId?: string) => void;
  onDeleteProduct: (productId: string) => void;
  onSyncNow: () => void;
  onDownloadBackup: () => void;
  onClearAllData: () => void;
  onNotify: (msg: string) => void;
}

type SettingsSection = 'profit' | 'catalog' | 'store';
type ProfitPeriod = 'daily' | 'monthly' | 'all';

interface AggregatedItemStat {
  key: string;
  name: string;
  unitLabel: string;
  qtySold: number;
  isLoose: boolean;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number;
  billCount: number;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  shopName,
  products,
  bills,
  pendingSync,
  offline,
  isSyncing,
  onUpdateShopName,
  onReplaySplash,
  onSaveProduct,
  onDeleteProduct,
  onSyncNow,
  onDownloadBackup,
  onClearAllData,
  onNotify,
}) => {
  const [section, setSection] = useState<SettingsSection>('profit');
  const [period, setPeriod] = useState<ProfitPeriod>('monthly');
  const [shopInput, setShopInput] = useState(shopName);

  // Hidden/collapsed danger zone disclosures (never exposed upfront)
  const [showModalDelete, setShowModalDelete] = useState(false);
  const [showStoreDanger, setShowStoreDanger] = useState(false);
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<Product | null>(null);
  const [pendingClearStore, setPendingClearStore] = useState(false);

  // Add/Edit Product Modal inside Settings Catalog
  const [modalProduct, setModalProduct] = useState<Product | 'new' | null>(null);
  const [formName, setFormName] = useState('');
  const [formType, setFormType] = useState<ProductType>('loose');
  const [formPrice, setFormPrice] = useState('');
  const [formCostPrice, setFormCostPrice] = useState('');
  const [formStock, setFormStock] = useState('');
  const [formLowLimit, setFormLowLimit] = useState('5');

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );
  const productByName = useMemo(
    () => new Map(products.map((p) => [p.name, p])),
    [products]
  );

  const now = new Date();
  const isSameDay = (iso: string) => {
    const d = new Date(iso);
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };
  const isSameMonth = (iso: string) => {
    const d = new Date(iso);
    return (
      d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
    );
  };

  const computePeriodStats = (filteredBills: Bill[]) => {
    let revenue = 0;
    let cost = 0;
    let profit = 0;

    filteredBills.forEach((b) => {
      b.items.forEach((item) => {
        const matched =
          (item.productId ? productById.get(item.productId) : undefined) ||
          productByName.get(item.name);
        const qty =
          typeof item.qty === 'number' && item.qty > 0
            ? item.qty
            : item.rate > 0
              ? item.total / item.rate
              : 1;
        const unitCost =
          typeof item.costPrice === 'number'
            ? item.costPrice
            : matched
              ? matched.costPrice
              : Math.round(item.rate * 0.88);
        const itemCost = unitCost * qty;
        const itemProfit =
          typeof item.profit === 'number'
            ? item.profit
            : Math.round(item.total - itemCost);

        revenue += item.total;
        cost += itemCost;
        profit += itemProfit;
      });
    });

    const marginPct = revenue > 0 ? (profit / revenue) * 100 : 0;
    return {
      billCount: filteredBills.length,
      revenue: Math.round(revenue),
      cost: Math.round(cost),
      profit: Math.round(profit),
      marginPct,
    };
  };

  const dailyBills = useMemo(() => bills.filter((b) => isSameDay(b.date)), [bills]);
  const monthlyBills = useMemo(() => bills.filter((b) => isSameMonth(b.date)), [bills]);

  const dailyStats = useMemo(
    () => computePeriodStats(dailyBills),
    [dailyBills, productById, productByName]
  );
  const monthlyStats = useMemo(
    () => computePeriodStats(monthlyBills),
    [monthlyBills, productById, productByName]
  );

  const topMarginItems: AggregatedItemStat[] = useMemo(() => {
    const sourceBills =
      period === 'daily' ? dailyBills : period === 'monthly' ? monthlyBills : bills;
    const map = new Map<string, AggregatedItemStat>();

    sourceBills.forEach((b) => {
      b.items.forEach((item) => {
        const matched =
          (item.productId ? productById.get(item.productId) : undefined) ||
          productByName.get(item.name);
        const isLoose = (item.type || matched?.type) === 'loose';
        const qty =
          typeof item.qty === 'number' && item.qty > 0
            ? item.qty
            : item.rate > 0
              ? item.total / item.rate
              : 1;
        const unitCost =
          typeof item.costPrice === 'number'
            ? item.costPrice
            : matched
              ? matched.costPrice
              : Math.round(item.rate * 0.88);
        const itemCost = unitCost * qty;
        const itemProfit =
          typeof item.profit === 'number'
            ? item.profit
            : Math.round(item.total - itemCost);

        const key = item.productId || item.name;
        const existing = map.get(key);
        if (existing) {
          existing.qtySold += qty;
          existing.revenue += item.total;
          existing.cost += itemCost;
          existing.profit += itemProfit;
          existing.billCount += 1;
        } else {
          map.set(key, {
            key,
            name: item.name,
            unitLabel: isLoose ? 'Per KG' : 'Per Item',
            qtySold: qty,
            isLoose,
            revenue: item.total,
            cost: itemCost,
            profit: itemProfit,
            marginPct: 0,
            billCount: 1,
          });
        }
      });
    });

    return Array.from(map.values())
      .map((entry) => ({
        ...entry,
        revenue: Math.round(entry.revenue),
        cost: Math.round(entry.cost),
        profit: Math.round(entry.profit),
        marginPct: entry.revenue > 0 ? (entry.profit / entry.revenue) * 100 : 0,
      }))
      .sort((a, b) => b.marginPct - a.marginPct || b.profit - a.profit);
  }, [period, dailyBills, monthlyBills, bills, productById, productByName]);

  const openProductModal = (p: Product | 'new') => {
    setModalProduct(p);
    setShowModalDelete(false);
    if (p === 'new') {
      setFormName('');
      setFormType('loose');
      setFormPrice('');
      setFormCostPrice('');
      setFormStock('');
      setFormLowLimit('5');
    } else {
      setFormName(p.name);
      setFormType(p.type);
      setFormPrice(String(p.price));
      setFormCostPrice(String(p.costPrice));
      setFormStock(String(p.stock));
      setFormLowLimit(String(p.lowLimit));
    }
  };

  const handleSaveCatalogProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseFloat(formPrice) || 0;
    const costPrice = formCostPrice.trim() === '' ? 0 : parseFloat(formCostPrice);
    const stock = parseFloat(formStock) || 0;
    const lowLimit = parseFloat(formLowLimit) || 5;

    if (!formName.trim() || price <= 0) {
      onNotify('Enter product name and valid selling price');
      return;
    }
    if (Number.isNaN(costPrice) || costPrice < 0) {
      onNotify('Enter valid cost price');
      return;
    }

    onSaveProduct(
      {
        name: formName.trim(),
        type: formType,
        price,
        costPrice,
        stock: Math.max(0, stock),
        lowLimit: Math.max(0, lowLimit),
      },
      modalProduct && modalProduct !== 'new' ? modalProduct.id : undefined
    );
    setModalProduct(null);
  };

  const parsedSell = parseFloat(formPrice) || 0;
  const parsedCost = parseFloat(formCostPrice) || 0;
  const previewUnitProfit = parsedSell - parsedCost;
  const previewMargin = parsedSell > 0 ? (previewUnitProfit / parsedSell) * 100 : 0;
  const unitText = formType === 'loose' ? 'KG' : 'Item';

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">
            Settings & Profit Analysis
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Dedicated owner view · Separated from daily POS billing
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl self-start overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setSection('profit')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
              section === 'profit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Profit Analysis</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('catalog')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
              section === 'catalog'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Products ({products.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('store')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
              section === 'store'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>Store & App</span>
          </button>
        </div>
      </div>

      {section === 'profit' && (
        <div className="space-y-5">
          {/* Daily & Monthly Profit Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Daily Profit (Today)
                </span>
                <span className="text-xs font-semibold text-slate-500 tabular-nums">
                  {dailyStats.billCount} {dailyStats.billCount === 1 ? 'bill' : 'bills'}
                </span>
              </div>
              <div className="text-3xl font-extrabold text-emerald-700 tabular-nums mt-2">
                Rs. {dailyStats.profit.toLocaleString()}
              </div>
              <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="block text-slate-400">Sales</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    Rs. {dailyStats.revenue.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Cost</span>
                  <span className="font-bold text-slate-700 tabular-nums">
                    Rs. {dailyStats.cost.toLocaleString()}
                  </span>
                </div>
                <div className="text-right">
                  <span className="block text-slate-400">Margin</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {dailyStats.marginPct.toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Monthly Profit (This Month)
                </span>
                <span className="text-xs font-semibold text-slate-500 tabular-nums">
                  {monthlyStats.billCount} {monthlyStats.billCount === 1 ? 'bill' : 'bills'}
                </span>
              </div>
              <div className="text-3xl font-extrabold text-emerald-700 tabular-nums mt-2">
                Rs. {monthlyStats.profit.toLocaleString()}
              </div>
              <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="block text-slate-400">Sales</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    Rs. {monthlyStats.revenue.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Cost</span>
                  <span className="font-bold text-slate-700 tabular-nums">
                    Rs. {monthlyStats.cost.toLocaleString()}
                  </span>
                </div>
                <div className="text-right">
                  <span className="block text-slate-400">Margin</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {monthlyStats.marginPct.toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Top-Selling Items by Profit Margin */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Top-Selling Items by Profit Margin
                </h3>
                <p className="text-xs text-slate-500">
                  Ranked by profit margin percentage across completed sales
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
                {(
                  [
                    { id: 'daily', label: 'Daily' },
                    { id: 'monthly', label: 'Monthly' },
                    { id: 'all', label: 'All Time' },
                  ] as { id: ProfitPeriod; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPeriod(tab.id)}
                    className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      period === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {topMarginItems.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No sales recorded in this period yet. Profit analysis updates automatically after your first bill.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {topMarginItems.map((item, idx) => {
                  const isTop = idx < 3;
                  return (
                    <div
                      key={item.key}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold tabular-nums shrink-0 ${
                            isTop
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                            {item.unitLabel} <span aria-hidden="true">·</span> Sold:{' '}
                            {item.isLoose
                              ? formatWeight(item.qtySold)
                              : `${Number(item.qtySold.toFixed(1))} pcs`}{' '}
                            <span aria-hidden="true">·</span> Sales Rs. {item.revenue.toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-5 pl-10 sm:pl-0 shrink-0 tabular-nums">
                        <div className="text-left sm:text-right">
                          <span className="block text-[11px] text-slate-400">Profit Earned</span>
                          <span className="text-sm font-extrabold text-emerald-700">
                            Rs. {item.profit.toLocaleString()}
                          </span>
                        </div>
                        <div className="text-right min-w-[68px]">
                          <span className="block text-[11px] text-slate-400">Margin</span>
                          <span
                            className={`text-sm font-extrabold ${
                              isTop ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {item.marginPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'catalog' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Manage Products (Per KG / Per Item)
                </h3>
                <p className="text-xs text-slate-500">
                  Add items or edit cost & selling rates. Removal is safely tucked inside Edit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openProductModal('new')}
                className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Product</span>
              </button>
            </div>

            {products.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No products in catalog yet. Tap "Add Product" to create your first item.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {products.map((p) => {
                  const isLoose = p.type === 'loose';
                  const unitProfit = p.price - p.costPrice;
                  const marginPct = p.price > 0 ? (unitProfit / p.price) * 100 : 0;

                  return (
                    <div
                      key={p.id}
                      className="py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">
                          {p.name}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                          {isLoose ? 'Per KG' : 'Per Item'} <span aria-hidden="true">·</span> Cost: Rs.{' '}
                          {p.costPrice} <span aria-hidden="true">·</span> Sale: Rs. {p.price}{' '}
                          <span aria-hidden="true">·</span>{' '}
                          <span className="text-emerald-700 font-semibold">
                            Margin: Rs. {unitProfit} ({marginPct.toFixed(1)}%)
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => openProductModal(p)}
                        className="min-h-[40px] px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'store' && (
        <div className="space-y-5">
          {/* Store Identity (Optional) & App Install */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="KhataPOS Logo"
                  className="w-11 h-11 rounded-xl border border-slate-200 shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Store Name & App Install
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Shop name is optional — leave blank to display KhataPOS on receipts & header
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={onReplaySplash}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Preview Launch Logo</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                onUpdateShopName(shopInput.trim());
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <div className="relative flex-1">
                <Store className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={shopInput}
                  onChange={(e) => setShopInput(e.target.value)}
                  placeholder="Optional: e.g. Al-Madina Kirana, Bismillah Store..."
                  aria-label="Shop name optional"
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
                >
                  Save Shop Name
                </button>
                {shopName.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setShopInput('');
                      onUpdateShopName('');
                    }}
                    className="min-h-[44px] px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* System Backup & Hidden Danger Zone */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Store Data & Backup</h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {offline ? 'Offline Mode' : 'Online'} <span aria-hidden="true">·</span> Pending Sync:{' '}
                {pendingSync}
              </p>
              <div className="flex flex-wrap gap-2.5 mt-4">
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={isSyncing}
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl flex items-center gap-2 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isSyncing ? 'Syncing...' : 'Sync Backup'}</span>
                </button>
                <button
                  type="button"
                  onClick={onDownloadBackup}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-xl flex items-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download JSON</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowStoreDanger((prev) => !prev)}
                className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-between rounded-xl hover:bg-slate-50 transition-colors"
              >
                <span>Advanced / Erase Store Data</span>
                {showStoreDanger ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showStoreDanger && (
                <div className="mt-2 p-3.5 bg-rose-50/70 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-rose-900">
                    Permanently erase all products, customers, Khata records, and bills from this device.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPendingClearStore(true)}
                    className="min-h-[40px] px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Erase All Data...</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal for Adding/Editing Product inside Settings */}
      {modalProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setModalProduct(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[92dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {modalProduct === 'new' ? 'Add New Product' : 'Edit Product'}
              </h3>
              <button
                type="button"
                onClick={() => setModalProduct(null)}
                aria-label="Close"
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCatalogProduct} className="space-y-3.5">
              <div>
                <label htmlFor="cat-prod-name" className="block text-xs font-semibold text-slate-600 mb-1">
                  Product Name
                </label>
                <input
                  id="cat-prod-name"
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Besan (Gram Flour)"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-600 mb-1">
                  Pricing Unit
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setFormType('loose')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-all ${
                      formType === 'loose'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Per KG (Loose)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormType('packed')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-all ${
                      formType === 'packed'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Per Item (Packed)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cat-prod-price" className="block text-xs font-semibold text-slate-600 mb-1">
                    Selling Rate (Rs. / {unitText})
                  </label>
                  <input
                    id="cat-prod-price"
                    type="number"
                    step="any"
                    value={formPrice}
                    onChange={(e) => setFormPrice(e.target.value)}
                    placeholder="220"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm tabular-nums border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label htmlFor="cat-prod-cost" className="block text-xs font-semibold text-slate-600 mb-1">
                    Cost Price (Rs. / {unitText})
                  </label>
                  <input
                    id="cat-prod-cost"
                    type="number"
                    step="any"
                    value={formCostPrice}
                    onChange={(e) => setFormCostPrice(e.target.value)}
                    placeholder="190"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm tabular-nums border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              {parsedSell > 0 && (
                <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <span className="text-slate-600 font-medium">
                    Profit per {unitText}
                  </span>
                  <span
                    className={`font-bold tabular-nums ${
                      previewUnitProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    Rs. {previewUnitProfit.toFixed(0)} ({previewMargin.toFixed(1)}%)
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cat-prod-stock" className="block text-xs font-semibold text-slate-600 mb-1">
                    Stock ({formType === 'loose' ? 'KG' : 'Pcs'})
                  </label>
                  <input
                    id="cat-prod-stock"
                    type="number"
                    step="any"
                    value={formStock}
                    onChange={(e) => setFormStock(e.target.value)}
                    placeholder="20"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm tabular-nums border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label htmlFor="cat-prod-low" className="block text-xs font-semibold text-slate-600 mb-1">
                    Low Alert ({formType === 'loose' ? 'KG' : 'Pcs'})
                  </label>
                  <input
                    id="cat-prod-low"
                    type="number"
                    step="any"
                    value={formLowLimit}
                    onChange={(e) => setFormLowLimit(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm tabular-nums border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition-colors"
              >
                {modalProduct === 'new' ? 'Save New Product' : 'Save Changes'}
              </button>

              {modalProduct !== 'new' && (
                <div className="pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowModalDelete((prev) => !prev)}
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-between rounded-xl hover:bg-slate-50 transition-colors"
                  >
                    <span>Advanced / Remove Product</span>
                    {showModalDelete ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {showModalDelete && (
                    <div className="mt-2 p-3 bg-rose-50/70 border border-rose-200 rounded-xl">
                      <p className="text-[11px] text-rose-800 mb-2">
                        Removing a product takes it out of your active POS billing and catalog.
                      </p>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteProduct(modalProduct)}
                        className="w-full min-h-[40px] bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Product...</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {pendingDeleteProduct && (
        <DeleteWarningModal
          title={`Delete "${pendingDeleteProduct.name}"?`}
          warningMessage={`You are about to permanently remove "${pendingDeleteProduct.name}" from your store catalog and POS billing. Past sales history will remain intact.`}
          confirmLabel="Delete Product"
          onCancel={() => setPendingDeleteProduct(null)}
          onConfirm={() => {
            onDeleteProduct(pendingDeleteProduct.id);
            setPendingDeleteProduct(null);
            setModalProduct(null);
          }}
        />
      )}

      {pendingClearStore && (
        <DeleteWarningModal
          title="Erase All Store Data?"
          warningMessage={`Warning: This will permanently delete all ${products.length} products, all customers & Khata balances, and all ${bills.length} saved bills from this device. Download a JSON backup first if you want to keep a copy.`}
          confirmLabel="Erase Everything"
          onCancel={() => setPendingClearStore(false)}
          onConfirm={() => {
            onClearAllData();
            setPendingClearStore(false);
            setShowStoreDanger(false);
          }}
        />
      )}
    </div>
  );
};
