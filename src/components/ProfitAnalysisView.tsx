import React, { useMemo, useState } from 'react';
import { Bill, Product } from '../types';
import { formatWeight } from '../data/defaultData';

interface ProfitAnalysisViewProps {
  products: Product[];
  bills: Bill[];
}

type ProfitPeriod = 'daily' | 'weekly' | 'monthly' | 'all';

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

export const ProfitAnalysisView: React.FC<ProfitAnalysisViewProps> = ({
  products,
  bills,
}) => {
  const [period, setPeriod] = useState<ProfitPeriod>('monthly');

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );
  const productByName = useMemo(
    () => new Map(products.map((p) => [p.name, p])),
    [products]
  );

  const filteredBills = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const oneDayMs = 24 * 60 * 60 * 1000;

    return bills.filter((b) => {
      if (period === 'all') return true;
      const d = new Date(b.date);
      const ts = d.getTime();
      if (Number.isNaN(ts)) return false;

      if (period === 'daily') {
        return ts >= startOfToday;
      }
      if (period === 'weekly') {
        return ts >= startOfToday - 6 * oneDayMs;
      }
      if (period === 'monthly') {
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      }
      return true;
    });
  }, [bills, period]);

  const summaryStats = useMemo(() => {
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
  }, [filteredBills, productById, productByName]);

  const topMarginItems: AggregatedItemStat[] = useMemo(() => {
    const map = new Map<string, AggregatedItemStat>();

    filteredBills.forEach((b) => {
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
  }, [filteredBills, productById, productByName]);

  const periodLabel =
    period === 'daily'
      ? 'Today'
      : period === 'weekly'
        ? 'Last 7 Days'
        : period === 'monthly'
          ? 'This Month'
          : 'All Time';

  return (
    <div className="space-y-5">
      {/* Segmented Filter */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-full sm:w-auto sm:inline-flex overflow-x-auto">
        {(
          [
            { id: 'daily', label: 'Daily' },
            { id: 'weekly', label: 'Weekly' },
            { id: 'monthly', label: 'Monthly' },
            { id: 'all', label: 'All Time' },
          ] as { id: ProfitPeriod; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setPeriod(tab.id)}
            className={`flex-1 sm:flex-initial min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap ${
              period === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Profit Summary Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-500">
            Net Profit ({periodLabel})
          </span>
          <span className="text-xs font-semibold text-slate-500 tabular-nums">
            {summaryStats.billCount} completed {summaryStats.billCount === 1 ? 'bill' : 'bills'}
          </span>
        </div>

        <div
          className={`text-3xl font-extrabold tabular-nums mt-2 ${
            summaryStats.profit >= 0 ? 'text-emerald-700' : 'text-rose-600'
          }`}
        >
          Rs. {summaryStats.profit.toLocaleString()}
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="block text-slate-400">Total Sales</span>
            <span className="text-sm font-bold text-slate-900 tabular-nums">
              Rs. {summaryStats.revenue.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="block text-slate-400">Total Product Cost</span>
            <span className="text-sm font-bold text-slate-700 tabular-nums">
              Rs. {summaryStats.cost.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="block text-slate-400">Profit Margin</span>
            <span className="text-sm font-bold text-emerald-700 tabular-nums">
              {summaryStats.marginPct.toFixed(1)}%
            </span>
          </div>
          <div>
            <span className="block text-slate-400">Completed Bills</span>
            <span className="text-sm font-bold text-slate-900 tabular-nums">
              {summaryStats.billCount}
            </span>
          </div>
        </div>
      </div>

      {/* Top-Selling Items by Profit Margin */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
        <div className="mb-4">
          <h3 className="text-base font-bold text-slate-900">
            Top-Selling Items by Profit Margin
          </h3>
          <p className="text-xs text-slate-500">
            Ranked by profit margin percentage for {periodLabel.toLowerCase()}
          </p>
        </div>

        {topMarginItems.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No sales recorded in this period yet. Profit analysis updates automatically after your bills.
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
                        isTop ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 truncate">
                        {item.name}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        {item.unitLabel} <span aria-hidden="true">·</span> Qty Sold:{' '}
                        {item.isLoose
                          ? formatWeight(item.qtySold)
                          : `${Number(item.qtySold.toFixed(1))} pcs`}{' '}
                        <span aria-hidden="true">·</span> Sales: Rs. {item.revenue.toLocaleString()}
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
  );
};
