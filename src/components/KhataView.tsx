import React, { useState } from 'react';
import {
  Search,
  UserPlus,
  X,
  ArrowLeft,
  MessageCircle,
  Eye,
  Plus,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Trash2,
  RotateCcw,
  Users,
} from 'lucide-react';
import { Customer, LedgerEntry } from '../types';
import { formatDate, formatWaPhone } from '../data/defaultData';
import { DeleteWarningModal } from './DeleteWarningModal';

interface KhataViewProps {
  shopName: string;
  customers: Customer[];
  onOpenNewCustomer: () => void;
  onReceivePayment: (customerId: string, amount: number, note: string) => void;
  onDeleteCustomer: (customerId: string) => void;
  onClearKhata: (customerId: string) => void;
  onDeleteLedgerEntry: (customerId: string, entryId: string) => void;
  onNotify: (msg: string) => void;
}

type DetailSubview = 'ledger' | 'payment' | 'portal';

type PendingWarningAction =
  | { type: 'delete-customer'; customer: Customer }
  | { type: 'clear-khata'; customer: Customer }
  | { type: 'delete-entry'; customer: Customer; entry: LedgerEntry }
  | null;

export const KhataView: React.FC<KhataViewProps> = ({
  shopName,
  customers,
  onOpenNewCustomer,
  onReceivePayment,
  onDeleteCustomer,
  onClearKhata,
  onDeleteLedgerEntry,
  onNotify,
}) => {
  const displayShop = shopName.trim() || 'KhataPOS';
  const [search, setSearch] = useState('');
  const [activeCustomerId, setActiveCustomerId] = useState<string | null>(null);
  const [subview, setSubview] = useState<DetailSubview>('ledger');
  const [payAmt, setPayAmt] = useState('');
  const [payNote, setPayNote] = useState('Cash received');
  const [showManageOptions, setShowManageOptions] = useState(false);
  const [enableEntryDelete, setEnableEntryDelete] = useState(false);
  const [pendingWarning, setPendingWarning] = useState<PendingWarningAction>(null);

  const totalUdhar = customers.reduce((sum, c) => sum + c.balance, 0);
  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.phone.includes(search)
  );

  const activeCustomer = customers.find((c) => c.id === activeCustomerId) || null;

  const openDetail = (c: Customer) => {
    setActiveCustomerId(c.id);
    setSubview('ledger');
    setPayAmt(c.balance > 0 ? String(c.balance) : '');
    setPayNote('Cash received');
    setShowManageOptions(false);
    setEnableEntryDelete(false);
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer) return;
    const amt = Math.round(parseFloat(payAmt) || 0);
    if (amt <= 0) {
      onNotify('Enter a valid payment amount');
      return;
    }
    onReceivePayment(activeCustomer.id, amt, payNote.trim() || 'Payment received');
    setSubview('ledger');
  };

  const getWhatsAppUrl = (c: Customer) => {
    const portalUrl = `https://khatapos.app/khata/${c.portalCode}`;
    const message = [
      `Assalam-o-Alaikum ${c.name},`,
      `${displayShop} par aapka maujooda Khata Balance: *Rs. ${c.balance}* hai.`,
      `Apne poore ration aur hisab ki tafseel dekhne ke liye is link par click karein:`,
      portalUrl,
    ].join('\n');
    return `https://wa.me/${formatWaPhone(c.phone)}?text=${encodeURIComponent(message)}`;
  };

  return (
    <div className="space-y-4">
      <div className="bg-rose-600 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <p className="text-xs font-medium text-rose-100">Total Market Udhar (Lena Hai)</p>
          <p className="text-2xl sm:text-3xl font-extrabold tabular-nums mt-1">
            Rs. {totalUdhar.toLocaleString()}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenNewCustomer}
          className="min-h-[44px] px-4 py-2 bg-white/15 hover:bg-white/25 text-white text-sm font-semibold rounded-xl flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add Customer</span>
        </button>
      </div>

      {customers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
            <Users className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900">No Customers Added Yet</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
            Add your regular customers to track Udhar bills, cash payments, and WhatsApp Khata reminders.
          </p>
          <button
            type="button"
            onClick={onOpenNewCustomer}
            className="mt-4 min-h-[44px] px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add First Customer</span>
          </button>
        </div>
      ) : (
        <>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer name or phone..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              No customers matched "{search}".
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filtered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openDetail(c)}
                  className="w-full text-left bg-white border border-slate-200 hover:border-slate-300 rounded-2xl p-4 flex items-center justify-between gap-3 transition-all active:scale-[0.99]"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{c.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {c.phone} <span aria-hidden="true">·</span> {c.ledger.length} entries
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div
                        className={`text-base font-extrabold tabular-nums ${
                          c.balance > 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        Rs. {c.balance.toLocaleString()}
                      </div>
                      <div className="text-[11px] font-medium text-slate-500">
                        {c.balance > 0 ? 'Due' : 'Settled'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {activeCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setActiveCustomerId(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />

            {subview === 'ledger' && (
              <>
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">{activeCustomer.name}</h3>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {activeCustomer.phone} <span aria-hidden="true">·</span> ID {activeCustomer.portalCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveCustomerId(null)}
                    aria-label="Close customer details"
                    className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center mb-4">
                  <span className="text-xs font-medium text-slate-500">Total Remaining Balance</span>
                  <div
                    className={`text-3xl font-extrabold tabular-nums mt-1 ${
                      activeCustomer.balance > 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    Rs. {activeCustomer.balance.toLocaleString()}
                  </div>

                  <div className="grid grid-cols-2 gap-2 mt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setPayAmt(activeCustomer.balance > 0 ? String(activeCustomer.balance) : '');
                        setSubview('payment');
                      }}
                      className="min-h-[44px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Receive Cash</span>
                    </button>
                    <a
                      href={getWhatsAppUrl(activeCustomer)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-3 py-2 bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs sm:text-sm font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>WhatsApp Link</span>
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSubview('portal')}
                    className="w-full min-h-[44px] mt-2 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Preview Customer View (جو کسٹمر کو دکھے گا)</span>
                  </button>
                </div>

                <h4 className="text-xs font-semibold text-slate-500 mb-2.5">
                  Itemized Ration & Payment History
                </h4>

                {activeCustomer.ledger.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4 text-center">No transactions yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {activeCustomer.ledger.map((entry) => (
                      <div
                        key={entry.id}
                        className="border border-slate-200 rounded-xl p-3.5 bg-white"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold ${
                              entry.type === 'bill' ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {entry.type === 'bill' ? 'Ration Taken (Udhar)' : 'Payment Received'}
                          </span>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-extrabold tabular-nums ${
                                entry.type === 'bill' ? 'text-rose-600' : 'text-emerald-700'
                              }`}
                            >
                              {entry.type === 'bill' ? '+' : '-'} Rs. {entry.amount.toLocaleString()}
                            </span>
                            {enableEntryDelete && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingWarning({
                                    type: 'delete-entry',
                                    customer: activeCustomer,
                                    entry,
                                  })
                                }
                                aria-label="Remove entry"
                                className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {formatDate(entry.date)}
                        </div>
                        {entry.items && entry.items.length > 0 ? (
                          <div className="mt-2 pt-2 border-t border-dashed border-slate-200 space-y-1 text-xs text-slate-700">
                            {entry.items.map((item, idx) => (
                              <div key={idx} className="flex justify-between gap-2 tabular-nums">
                                <span>
                                  {item.name} ({item.qtyLabel})
                                </span>
                                <span className="font-semibold">Rs. {item.total}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          entry.note && (
                            <p className="text-xs text-slate-600 mt-1.5">{entry.note}</p>
                          )
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Hidden/Collapsed Manage & Delete Options (never exposed upfront) */}
                <div className="mt-5 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setShowManageOptions((prev) => {
                        const next = !prev;
                        if (!next) setEnableEntryDelete(false);
                        return next;
                      });
                    }}
                    className="w-full min-h-[42px] px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-between rounded-xl hover:bg-slate-50 transition-colors"
                  >
                    <span>Advanced / Delete Options</span>
                    {showManageOptions ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {showManageOptions && (
                    <div className="mt-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                      {activeCustomer.ledger.length > 0 && (
                        <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                          <span>Allow deleting individual Khata entries</span>
                          <input
                            type="checkbox"
                            checked={enableEntryDelete}
                            onChange={(e) => setEnableEntryDelete(e.target.checked)}
                            className="w-4 h-4 accent-rose-600 rounded"
                          />
                        </label>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {(activeCustomer.ledger.length > 0 || activeCustomer.balance > 0) && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingWarning({
                                type: 'clear-khata',
                                customer: activeCustomer,
                              })
                            }
                            className="min-h-[42px] px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Clear Khata (Rs. 0)...</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingWarning({
                              type: 'delete-customer',
                              customer: activeCustomer,
                            })
                          }
                          className={`min-h-[42px] px-3 py-2 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
                            activeCustomer.ledger.length === 0 && activeCustomer.balance === 0
                              ? 'sm:col-span-2'
                              : ''
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Customer...</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {subview === 'payment' && (
              <form onSubmit={handleSavePayment} className="space-y-4">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setSubview('ledger')}
                    className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                  <h3 className="text-base font-bold text-slate-900">Receive Payment</h3>
                  <div className="w-12" />
                </div>

                <div className="p-3 bg-slate-50 rounded-xl text-sm text-slate-700">
                  Customer: <strong>{activeCustomer.name}</strong>{' '}
                  <span className="text-slate-500 tabular-nums">
                    (Due: Rs. {activeCustomer.balance.toLocaleString()})
                  </span>
                </div>

                <div>
                  <label htmlFor="receive-pay-amt" className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Amount Received (Rs.)
                  </label>
                  <input
                    id="receive-pay-amt"
                    type="number"
                    inputMode="numeric"
                    value={payAmt}
                    onChange={(e) => setPayAmt(e.target.value)}
                    placeholder="Enter amount"
                    className="w-full min-h-[48px] px-3.5 py-2.5 text-lg font-bold tabular-nums border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label htmlFor="receive-pay-note" className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Note (Optional)
                  </label>
                  <input
                    id="receive-pay-note"
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition-colors"
                >
                  Save Payment
                </button>
              </form>
            )}

            {subview === 'portal' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-blue-700">Customer Read-Only View</span>
                    <h3 className="text-lg font-bold text-slate-900">{displayShop} · Khata</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubview('ledger')}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
                    aria-label="Back to shopkeeper view"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-blue-700 text-white rounded-2xl p-4">
                  <div className="text-xs text-blue-100">Customer: {activeCustomer.name}</div>
                  <div className="text-3xl font-extrabold tabular-nums mt-1">
                    Rs. {activeCustomer.balance.toLocaleString()}
                  </div>
                  <div className="text-xs text-blue-100 mt-0.5">Live Updated Statement</div>
                </div>

                <p className="text-xs text-slate-500">
                  Jab aap WhatsApp par link bhejeinge, customer apne mobile browser mein bilkul yehi saaf hisab dekh sakega:
                </p>

                <div className="space-y-2.5">
                  {activeCustomer.ledger.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-4">No entries recorded.</p>
                  ) : (
                    activeCustomer.ledger.map((entry) => (
                      <div key={entry.id} className="border border-slate-200 rounded-xl p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900">
                            {entry.type === 'bill' ? 'Grocery Bill' : 'Cash Paid'}
                          </span>
                          <span
                            className={`text-sm font-extrabold tabular-nums ${
                              entry.type === 'bill' ? 'text-rose-600' : 'text-emerald-700'
                            }`}
                          >
                            Rs. {entry.amount.toLocaleString()}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {formatDate(entry.date)}
                        </div>
                        {entry.items && entry.items.length > 0 && (
                          <ul className="mt-2 space-y-0.5 text-xs text-slate-700">
                            {entry.items.map((item, idx) => (
                              <li key={idx}>
                                • {item.name} ({item.qtyLabel}) — Rs. {item.total}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSubview('ledger')}
                  className="w-full min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm rounded-xl transition-colors"
                >
                  Back to Shopkeeper View
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {pendingWarning?.type === 'delete-customer' && (
        <DeleteWarningModal
          title={`Delete Customer "${pendingWarning.customer.name}"?`}
          warningMessage={
            pendingWarning.customer.balance > 0
              ? `Warning: "${pendingWarning.customer.name}" still has an unpaid Khata balance of Rs. ${pendingWarning.customer.balance.toLocaleString()}! Deleting this customer will permanently erase their account and all ${pendingWarning.customer.ledger.length} Khata records.`
              : `This will permanently delete "${pendingWarning.customer.name}" and all ${pendingWarning.customer.ledger.length} Khata entries from your store.`
          }
          confirmLabel="Delete Customer"
          onCancel={() => setPendingWarning(null)}
          onConfirm={() => {
            onDeleteCustomer(pendingWarning.customer.id);
            setPendingWarning(null);
            setActiveCustomerId(null);
          }}
        />
      )}

      {pendingWarning?.type === 'clear-khata' && (
        <DeleteWarningModal
          title={`Clear Khata for "${pendingWarning.customer.name}"?`}
          warningMessage={`Warning: This will erase all ${pendingWarning.customer.ledger.length} ration & payment entries and reset "${pendingWarning.customer.name}"'s due balance (currently Rs. ${pendingWarning.customer.balance.toLocaleString()}) to Rs. 0. The customer profile will remain.`}
          confirmLabel="Clear Khata"
          onCancel={() => setPendingWarning(null)}
          onConfirm={() => {
            onClearKhata(pendingWarning.customer.id);
            setPendingWarning(null);
            setShowManageOptions(false);
            setEnableEntryDelete(false);
          }}
        />
      )}

      {pendingWarning?.type === 'delete-entry' && (
        <DeleteWarningModal
          title="Delete Khata Entry?"
          warningMessage={`You are removing a ${
            pendingWarning.entry.type === 'bill' ? 'Ration (Udhar)' : 'Payment Received'
          } entry of Rs. ${pendingWarning.entry.amount.toLocaleString()} dated ${formatDate(
            pendingWarning.entry.date
          )}. ${pendingWarning.customer.name}'s Khata balance will be recalculated automatically.`}
          confirmLabel="Delete Entry"
          onCancel={() => setPendingWarning(null)}
          onConfirm={() => {
            onDeleteLedgerEntry(pendingWarning.customer.id, pendingWarning.entry.id);
            setPendingWarning(null);
          }}
        />
      )}
    </div>
  );
};
