import React from 'react';
import { X, Printer, MessageCircle, Check } from 'lucide-react';
import { Bill, Customer } from '../types';
import { formatDate, formatWaPhone } from '../data/defaultData';
import {
  computeCustomerAccounting,
  formatPlainRupees,
  formatShareBalanceText,
} from '../utils/ledgerAccounting';

interface ReceiptModalProps {
  shopName: string;
  bill: Bill;
  customer: Customer | null;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  shopName,
  bill,
  customer,
  onClose,
}) => {
  const displayShop = shopName.trim() || 'KhataPOS';
  const customerAcc = customer ? computeCustomerAccounting(customer) : null;

  const waLines = [
    `*${displayShop}*`,
    `Bill #${bill.id} (${bill.paymentMode})`,
    `Date: ${formatDate(bill.date)}`,
    `Customer: ${bill.customerName}`,
    `----------------`,
    ...bill.items.map((i) => `${i.name} (${i.qtyLabel}) - Rs. ${i.total}`),
    `----------------`,
    `*Total Bill: Rs. ${bill.total}*`,
    customerAcc ? `Updated Khata Balance: ${formatShareBalanceText(customerAcc.netBalance)}` : '',
    `Thank you for shopping!`,
  ]
    .filter(Boolean)
    .join('\n');

  const waPhone = customer ? formatWaPhone(customer.phone) : '';
  const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(waLines)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[92dvh] overflow-y-auto print-only-receipt"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden no-print" />

        <div className="flex items-center justify-between mb-4 no-print">
          <h3 id="receipt-modal-title" className="text-lg font-bold text-slate-900">
            Digital Receipt
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-slate-50 border border-dashed border-slate-400 rounded-xl p-4 font-receipt text-xs text-slate-800 mb-4">
          <div className="text-center font-bold text-sm tracking-tight text-slate-950 uppercase">
            {displayShop}
          </div>
          <div className="text-center text-[11px] text-slate-500 mb-2">
            Digital Receipt · KhataPOS
          </div>
          <div className="border-t border-dashed border-slate-300 my-2" />
          <div className="flex justify-between gap-2 py-0.5 tabular-nums">
            <span>Bill: {bill.id}</span>
            <span>{formatDate(bill.date)}</span>
          </div>
          <div className="flex justify-between gap-2 py-0.5">
            <span className="truncate">Customer: {bill.customerName}</span>
            <span className="shrink-0 font-semibold">Mode: {bill.paymentMode}</span>
          </div>
          <div className="border-t border-dashed border-slate-300 my-2" />

          <div className="space-y-1.5">
            {bill.items.map((item, idx) => (
              <div key={`${item.name}-${idx}`} className="flex justify-between gap-2 tabular-nums">
                <span className="flex-1">
                  {item.name} ({item.qtyLabel})
                </span>
                <span className="shrink-0 font-semibold">Rs.{item.total}</span>
              </div>
            ))}
          </div>

          <div className="border-t border-dashed border-slate-300 my-2.5" />
          <div className="flex justify-between items-center font-bold text-sm text-slate-950 tabular-nums">
            <span>TOTAL</span>
            <span>Rs. {bill.total.toLocaleString()}</span>
          </div>
          {customerAcc && (
            <div className="flex justify-between items-center text-[11px] text-slate-600 mt-1.5 tabular-nums">
              <span>Khata Balance:</span>
              <span
                className={`font-bold ${
                  customerAcc.status === 'CREDIT'
                    ? 'text-emerald-700'
                    : customerAcc.status === 'DEBIT'
                      ? 'text-rose-700'
                      : 'text-slate-600'
                }`}
              >
                {formatPlainRupees(customerAcc.netBalance)}
              </span>
            </div>
          )}
        </div>

        <div className="space-y-2.5 no-print">
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[48px] bg-[#25D366] hover:bg-[#1ebe5d] text-white font-bold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors shadow-xs"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Send Bill on WhatsApp</span>
          </a>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>Print Receipt</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>Done</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
