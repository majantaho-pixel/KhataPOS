import type { BalanceStatus, Customer, LedgerEntry } from '../types.ts';

export interface ComputedLedgerEntry extends LedgerEntry {
  runningNetBalance: number;
  runningStatus: BalanceStatus;
  runningAbsAmount: number;
  runningFormatted: string;
}

export interface CustomerAccounting {
  totalPayments: number;
  totalSupplied: number;
  /** Net Balance = Total Payments Received - Total Goods/Services Supplied */
  netBalance: number;
  status: BalanceStatus;
  absAmount: number;
  formattedSummary: string;
  computedLedger: ComputedLedgerEntry[];
}

export function getBalanceStatus(netBalance: number): BalanceStatus {
  if (netBalance > 0) return 'CREDIT';
  if (netBalance < 0) return 'DEBIT';
  return 'ZERO';
}

export function formatBalanceSummary(netBalance: number): string {
  const abs = Math.abs(Math.round(netBalance));
  if (netBalance > 0) return `Rs. ${abs.toLocaleString('en-US')} CREDIT`;
  if (netBalance < 0) return `Rs. ${abs.toLocaleString('en-US')} DEBIT`;
  return 'ZERO';
}

export function formatPlainRupees(netBalance: number): string {
  const abs = Math.abs(Math.round(netBalance));
  return `Rs. ${abs.toLocaleString('en-US')}`;
}

export function computeLedgerAccounting(ledger: LedgerEntry[]): CustomerAccounting {
  const safeLedger = Array.isArray(ledger) ? ledger : [];

  let totalPayments = 0;
  let totalSupplied = 0;

  for (const entry of safeLedger) {
    const amt = Math.round(Number(entry.amount) || 0);
    if (entry.type === 'payment') {
      totalPayments += amt;
    } else {
      totalSupplied += amt;
    }
  }

  // Sort chronologically (oldest first). Ledger arrays store newest entries at index 0,
  // so for identical timestamps, higher array index was created earlier.
  const indexed = safeLedger.map((entry, index) => {
    const parsed = Date.parse(entry.date);
    return {
      entry,
      index,
      ts: Number.isNaN(parsed) ? 0 : parsed,
    };
  });

  indexed.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts;
    return b.index - a.index;
  });

  let runningNet = 0;
  const computedByIndex = new Map<number, ComputedLedgerEntry>();

  for (const item of indexed) {
    const amt = Math.round(Number(item.entry.amount) || 0);
    runningNet += item.entry.type === 'payment' ? amt : -amt;
    const runningStatus = getBalanceStatus(runningNet);
    computedByIndex.set(item.index, {
      ...item.entry,
      amount: amt,
      runningNetBalance: runningNet,
      runningStatus,
      runningAbsAmount: Math.abs(runningNet),
      runningFormatted: formatBalanceSummary(runningNet),
    });
  }

  // Preserve display order (newest-first)
  const computedLedger = safeLedger.map((_, idx) => computedByIndex.get(idx)!);
  const netBalance = totalPayments - totalSupplied;
  const status = getBalanceStatus(netBalance);

  return {
    totalPayments,
    totalSupplied,
    netBalance,
    status,
    absAmount: Math.abs(netBalance),
    formattedSummary: formatBalanceSummary(netBalance),
    computedLedger,
  };
}

export function computeCustomerAccounting(customer: Pick<Customer, 'ledger'>): CustomerAccounting {
  return computeLedgerAccounting(customer.ledger || []);
}

export function getTotalMarketUdhar(customers: Customer[]): number {
  return customers.reduce((sum, customer) => {
    const acc = computeCustomerAccounting(customer);
    return acc.status === 'DEBIT' ? sum + acc.absAmount : sum;
  }, 0);
}

export function getTotalCustomerAdvanceCredit(customers: Customer[]): number {
  return customers.reduce((sum, customer) => {
    const acc = computeCustomerAccounting(customer);
    return acc.status === 'CREDIT' ? sum + acc.absAmount : sum;
  }, 0);
}

export function formatShareBalanceText(netBalance: number): string {
  const abs = Math.abs(Math.round(netBalance));
  if (netBalance > 0) return `Rs. ${abs.toLocaleString('en-US')} (Advance)`;
  if (netBalance < 0) return `Rs. ${abs.toLocaleString('en-US')} (Payable)`;
  return 'Rs. 0';
}

export const DEFAULT_SHARE_TEMPLATE = [
  '*{businessName}* · Customer View',
  'Customer: {customerName}',
  'Current Balance: {balance}',
  '',
  'Assalam o Alaikum {customerName},',
  'You can view your complete transaction history, payments, and live ledger details below:',
  '',
  '{ledgerLink}',
  '',
  'Thank you!',
].join('\n');

export function buildCustomerShareMessage(params: {
  businessName: string;
  customer: Customer;
  ledgerUrl?: string | null;
  template?: string;
}): string {
  const { businessName, customer, ledgerUrl, template } = params;
  const displayBiz = businessName.trim() || 'KhataPOS';
  const acc = computeCustomerAccounting(customer);
  const balanceText = formatShareBalanceText(acc.netBalance);
  const safeLink = ledgerUrl?.trim() || '';

  const baseTemplate = template && template.trim() ? template : DEFAULT_SHARE_TEMPLATE;

  let msg = baseTemplate
    .replace(/\{customerName\}|\[Customer Name\]/gi, customer.name)
    .replace(/\{businessName\}|\[Business Name\]/gi, displayBiz)
    .replace(/\{balance\}|Rs\.\s*\[Amount\]|\[Amount\]/gi, balanceText)
    .replace(/\{ledgerLink\}|\[PERSONAL LEDGER LINK\]/gi, safeLink);

  // If the owner typed a custom freeform note without placeholders, ensure name, balance, and link are included cleanly.
  if (template && template.trim()) {
    const hasName = msg.toLowerCase().includes(customer.name.toLowerCase());
    const hasBal =
      msg.includes(balanceText) ||
      (acc.absAmount > 0 && msg.includes(acc.absAmount.toLocaleString('en-US')));
    const hasLink = !safeLink || msg.includes(safeLink);

    const extras: string[] = [];
    if (!hasName) extras.push(`Customer: ${customer.name}`);
    if (!hasBal) extras.push(`Current Balance: ${balanceText}`);
    if (!hasLink && safeLink) extras.push(`View Ledger: ${safeLink}`);

    if (extras.length > 0) {
      msg = `${msg.trim()}\n\n${extras.join('\n')}`;
    }
  }

  return msg
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
