import React from 'react';
import { Bill, Customer } from '../types';
import { getTotalMarketUdhar } from '../utils/ledgerAccounting';
import { BusinessHistoryView } from './BusinessHistoryView';

interface RecordsViewProps {
  bills: Bill[];
  customers: Customer[];
  onOpenReceipt: (bill: Bill) => void;
  compact?: boolean;
}

export const RecordsView: React.FC<RecordsViewProps> = ({
  bills,
  customers,
  onOpenReceipt,
  compact = false,
}) => {
  const totalSale = bills.reduce((sum, b) => sum + b.total, 0);
  const cashSale = bills
    .filter((b) => b.paymentMode !== 'Udhar')
    .reduce((sum, b) => sum + b.total, 0);
  const udharSale = bills
    .filter((b) => b.paymentMode === 'Udhar')
    .reduce((sum, b) => sum + b.total, 0);
  const totalDue = getTotalMarketUdhar(customers);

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

      <BusinessHistoryView
        bills={bills}
        customers={customers}
        onOpenReceipt={onOpenReceipt}
        compact={compact}
      />
    </div>
  );
};
