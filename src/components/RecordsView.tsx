import React, { useState } from 'react';
import { RefreshCw, Download, RotateCcw, Receipt } from 'lucide-react';
import { Bill, Customer } from '../types';
import { formatDate } from '../data/defaultData';

interface RecordsViewProps {
  bills: Bill[];
  customers: Customer[];
  pendingSync: number;
  lastSync: string;
  offline: boolean;
  isSyncing: boolean;
  onSyncNow: () => void;
  onDownloadBackup: () => void;
  onResetDemo: () => void;
  onOpenReceipt: (bill: Bill) => void;
  onOpenSettings: () => void;
}

export const RecordsView: React.FC<RecordsViewProps> = ({
  bills,
  customers,
  pendingSync,
  lastSync,
  offline,
  isSyncing,
  onSyncNow,
  onDownloadBackup,
  onResetDemo,
  onOpenReceipt,
  onOpenSettings,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);

  const totalSale = bills.reduce((sum, b) => sum + b.total, 0);
  const cashSale = bills
    .filter((b) => b.paymentMode !== 'Udhar')
    .reduce((sum, b) => sum + b.total, 0);
  const udharSale = bills
    .filter((b) => b.paymentMode === 'Udhar')
    .reduce((sum, b) => sum + b.total, 0);
  const totalDue = customers.reduce((sum, c) => sum + c.balance, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500 font-medium">Total Digital Sales</span>
          <div className="text-xl font-extrabold text-emerald-700 tabular-nums mt-1">
            Rs. {totalSale.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500 font-medium">Cash / Online Collected</span>
          <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
            Rs. {cashSale.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500 font-medium">Udhar Bills Total</span>
          <div className="text-xl font-extrabold text-rose-600 tabular-nums mt-1">
            Rs. {udharSale.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500 font-medium">Total Market Due</span>
          <div className="text-xl font-extrabold text-rose-600 tabular-nums mt-1">
            Rs. {totalDue.toLocaleString()}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">Offline & Cloud Backup</h3>
            <p className="text-xs text-slate-500 tabular-nums mt-0.5">
              Status: <span className={offline ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                {offline ? 'Offline (Local Storage)' : 'Online'}
              </span>{' '}
              <span aria-hidden="true">·</span> Pending Sync: <strong>{pendingSync}</strong>{' '}
              <span aria-hidden="true">·</span> Last Sync: {formatDate(lastSync)}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-4"
          >
            Open Profit Analysis & Settings &rarr;
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-4">
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing}
            className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing Backup...' : 'Sync Backup Now'}</span>
          </button>
          <button
            type="button"
            onClick={onDownloadBackup}
            className="min-h-[44px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Download JSON Backup</span>
          </button>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between gap-3 mb-3">
          <h3 className="text-base font-bold text-slate-900">Recent Bills ({bills.length})</h3>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Demo</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetDemo();
                  setConfirmReset(false);
                }}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {bills.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            No bills recorded yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {bills.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onOpenReceipt(b)}
                className="w-full text-left bg-white border border-slate-200 hover:border-slate-300 rounded-2xl p-4 flex items-center justify-between gap-3 transition-all active:scale-[0.99]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                    <Receipt className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {b.id} <span aria-hidden="true">·</span> {b.customerName}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {formatDate(b.date)} <span aria-hidden="true">·</span> {b.items.length} items
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-extrabold text-slate-900 tabular-nums">
                    Rs. {b.total.toLocaleString()}
                  </div>
                  <div
                    className={`text-xs font-semibold ${
                      b.paymentMode === 'Udhar' ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {b.paymentMode}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
