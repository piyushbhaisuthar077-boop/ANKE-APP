/**
 * ============================================================================
 * ANKE CLOUD OS — CASH & BANK BOOK, DAILY CASH/BANK SUMMARY &
 *                 CASH FLOW STATEMENT / 30-60-90 DAY PROJECTION ENGINE
 * ============================================================================
 * Domain 7 (Part 2 — Final Module): Isolated Liquidity & Cash Flow Intelligence
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + 100% Full-Width Canvas +
 *                   Left-Overlay Ledger & Date Filter Drawer (`left: 0; z-index: 40`)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold focus ring)
 *  - Rule 3 & 9   : Universal 4-way keyboard engine (↑/↓, ←/→, Enter drill-down
 *                   Account Summary -> Monthly Summary -> Daily Breakup ->
 *                   Day Vouchers / Voucher Alteration, F2 date range,
 *                   Alt+F2 FY period switch, Alt+E CSV export, Ctrl+P print,
 *                   Esc step-back)
 *  - Rule 10      : Open Bill-by-Bill receivables/payables projection via
 *                   `computePartyPendingBillsFromData` (`bill-by-bill-engine`)
 *  - Rule 14 & 15 : Negative Cash balance highlighting in Rich Maroon (#800000)
 *                   with explicit text indicator + Print/CSV Export
 *  - Rule 18 & 19 : Virtual-scrolled Daily Summary (`createVirtualScrollTable`)
 *                   + instant fuzzy search (`renderFuzzySelectionList`)
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (`showToast`)
 *  - Rule 33      : Excludes unregularized `PDC`, `Optional`, `Memorandum`,
 *                   `Cancelled`, and `PENDING_APPROVAL` vouchers from official
 *                   books while projecting unmatured `PDC` liquidity separately
 *  - Rule 39      : Exact 1-paisa (`₹0.01`) integer-paise arithmetic everywhere
 *  - Rule 57      : Income Tax Cash Limit alerts (`Section 40A(3) > ₹10,000`
 *                   single-day party cash payments & `Section 269ST >= ₹2,00,000`
 *                   single-day party cash receipts)
 *  - Rule 67 & 92 : AES-256 encrypted `.anke` vault partitions + O(1) Map lookups
 *  - Rule 91      : Strict XSS escaping & CSV formula-injection neutralization
 *
 * 100% Original Anke Cloud OS Naming. Zero external brand references.
 * ============================================================================
 */

import {
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeEntrySide,
  AnkePostingEntry,
  AnkeVoucherRecord,
  roundToPaise,
  sanitizeCsvCell,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeSidebarSection,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeFuzzyContextHint,
  AnkeFuzzySelectionHandle,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  createVirtualScrollTable,
  renderFuzzySelectionList,
} from '../ui/anke-list-engine';
import { AnkeAccountGroup, formatInrAmount } from './chart-of-accounts';
import { getActiveCompanyContext } from './company-manager';
import { AnkeLedgerMasterRecord, loadAllLedgers } from './ledger-master';
import {
  AnkePendingBillRecord,
  computePartyPendingBillsFromData,
  diffCalendarDays,
} from './bill-by-bill-engine';
import { isRecordFinalizedForReports } from './governance-maker-checker-and-editlog';
import { getLocalTodayIso, normalizeIsoDateStrict } from './security-roles-and-lock';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';

// ============================================================================
// 1. Types & Constants
// ============================================================================

export type AnkeCashBankCategory = 'CASH_IN_HAND' | 'BANK_ACCOUNTS' | 'BANK_OD_AC';

export const ANKE_CASH_BANK_CATEGORY_LABELS: Record<AnkeCashBankCategory, string> = Object.freeze({
  CASH_IN_HAND: 'Cash-in-Hand',
  BANK_ACCOUNTS: 'Bank Accounts',
  BANK_OD_AC: 'Bank OD A/c',
});

export const SECTION_40A3_DAILY_CASH_PAYMENT_LIMIT = 10000;
export const SECTION_269ST_DAILY_CASH_RECEIPT_LIMIT = 200000;

export type AnkeCashBankWorkspaceTab = 'BOOK' | 'DAILY' | 'CASHFLOW';
export type AnkeCashBankDrillLevel = 'SUMMARY' | 'MONTHLY' | 'DAILY' | 'VOUCHERS';
export type AnkeCashFlowBucketId = 'OVERDUE' | 'NEXT_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'BEYOND_90';

export interface AnkeSignedBalance {
  /** Signed rupees: positive = Dr, negative = Cr (exact 0.01 precision). */
  signedAmount: number;
  amount: number;
  side: AnkeEntrySide;
  formatted: string;
}

export interface AnkeCashBankLedgerRow {
  ledgerId: string;
  ledgerName: string;
  category: AnkeCashBankCategory;
  categoryLabel: string;
  groupName: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  openingBalance: AnkeSignedBalance;
  totalInflowDr: number;
  totalOutflowCr: number;
  closingBalance: AnkeSignedBalance;
  voucherCount: number;
  /** True when a Cash-in-Hand ledger ends in Credit (negative cash) OR dipped negative on any day. */
  isNegativeCash: boolean;
  isClosingNegativeCash: boolean;
  negativeCashDays: number;
  worstNegativeCashDate: string | null;
  worstNegativeCashBalance: number;
}

export interface AnkeCashBankGroupSummary {
  category: AnkeCashBankCategory;
  label: string;
  ledgers: AnkeCashBankLedgerRow[];
  openingBalance: AnkeSignedBalance;
  totalInflowDr: number;
  totalOutflowCr: number;
  closingBalance: AnkeSignedBalance;
  negativeCashDays: number;
}

export interface AnkeCashAndBankBookSummary {
  fromDate: string;
  toDate: string;
  fyKey: string;
  groups: AnkeCashBankGroupSummary[];
  allLedgers: AnkeCashBankLedgerRow[];
  totalCashClosing: AnkeSignedBalance;
  totalBankClosing: AnkeSignedBalance;
  totalBankOdClosing: AnkeSignedBalance;
  netLiquidityOpening: AnkeSignedBalance;
  totalInflowDr: number;
  totalOutflowCr: number;
  netLiquidityClosing: AnkeSignedBalance;
  totalNegativeCashDays: number;
  negativeCashLedgerCount: number;
}

export interface AnkeCashBankMonthlyRow {
  monthKey: string; // YYYY-MM
  monthLabel: string; // Apr 2026
  fromDate: string;
  toDate: string;
  openingBalance: AnkeSignedBalance;
  totalInflowDr: number;
  totalOutflowCr: number;
  netChange: number;
  closingBalance: AnkeSignedBalance;
  voucherCount: number;
  isNegativeCash: boolean;
  negativeCashDays: number;
}

export interface AnkeCashThresholdAlert {
  section: '40A(3)' | '269ST';
  partyLedgerId: string;
  partyName: string;
  amount: number;
  limit: number;
  voucherCount: number;
  label: string;
}

export interface AnkeDailyCashSummaryRow {
  date: string;
  displayDate: string;
  ledgerId: string;
  ledgerName: string;
  category: AnkeCashBankCategory;
  openingBalance: AnkeSignedBalance;
  receiptsInflow: number;
  paymentsOutflow: number;
  closingBalance: AnkeSignedBalance;
  voucherCount: number;
  voucherIds: string[];
  isNegativeCash: boolean;
  section40A3Alerts: AnkeCashThresholdAlert[];
  section269StAlerts: AnkeCashThresholdAlert[];
  thresholdSummaryText: string;
}

export interface AnkeDailyCashSummaryResult {
  ledger: AnkeLedgerMasterRecord;
  category: AnkeCashBankCategory;
  fromDate: string;
  toDate: string;
  openingBalance: AnkeSignedBalance;
  totalReceiptsInflow: number;
  totalPaymentsOutflow: number;
  closingBalance: AnkeSignedBalance;
  rows: AnkeDailyCashSummaryRow[];
  negativeCashDayCount: number;
  section40A3BreachDayCount: number;
  section269StBreachDayCount: number;
}

export interface AnkeCashBankDayVoucherRow {
  voucherId: string;
  voucherNo: string;
  voucherType: string;
  date: string;
  displayDate: string;
  particulars: string;
  narration: string;
  inflowDr: number;
  outflowCr: number;
  runningClosing: AnkeSignedBalance;
  isNegativeCash: boolean;
}

export interface AnkeMonthlyCashFlowRow {
  monthKey: string;
  monthLabel: string;
  fromDate: string;
  toDate: string;
  openingLiquidity: number;
  cashInflow: number;
  cashOutflow: number;
  netCashFlow: number;
  closingLiquidity: number;
  voucherCount: number;
}

export interface AnkeMonthlyCashFlowStatement {
  fyKey: string;
  fromDate: string;
  toDate: string;
  openingLiquidity: number;
  totalCashInflow: number;
  totalCashOutflow: number;
  netCashFlow: number;
  closingLiquidity: number;
  months: AnkeMonthlyCashFlowRow[];
}

export interface AnkeProjectedCashFlowItem {
  id: string;
  source: 'BILL_RECEIVABLE' | 'BILL_PAYABLE' | 'PDC_INFLOW' | 'PDC_OUTFLOW';
  direction: 'INFLOW' | 'OUTFLOW';
  bucket: AnkeCashFlowBucketId;
  dueDate: string;
  daysFromAsOf: number;
  partyLedgerId: string;
  partyName: string;
  referenceNo: string;
  amount: number;
  bankLedgerName?: string;
}

export interface AnkeCashFlowProjectionBucket {
  id: AnkeCashFlowBucketId;
  label: string;
  shortLabel: string;
  billReceivables: number;
  pdcInflows: number;
  totalInflow: number;
  billPayables: number;
  pdcOutflows: number;
  totalOutflow: number;
  netFlow: number;
  cumulativeProjectedLiquidity: number;
  itemCount: number;
  isProjectedDeficit: boolean;
}

export interface AnkeCashFlowProjectionResult {
  asOfDate: string;
  fyKey: string;
  currentLiquidBalance: number;
  currentCashBalance: number;
  currentBankBalance: number;
  currentBankOdBalance: number;
  buckets: AnkeCashFlowProjectionBucket[];
  /** Core 4 projection buckets (Overdue, Next 30 Days, 31-60 Days, 61-90 Days). */
  coreBuckets: AnkeCashFlowProjectionBucket[];
  items: AnkeProjectedCashFlowItem[];
  totalProjectedInflow90d: number;
  totalProjectedOutflow90d: number;
  projectedLiquidityAfter90d: number;
  totalUnmaturedPdcInflow: number;
  totalUnmaturedPdcOutflow: number;
  totalOpenReceivables: number;
  totalOpenPayables: number;
}

export interface AnkeCashBankVaultOptions {
  vault?: AnkeVaultEngine;
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
  asOfDate?: string;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  referenceTodayIso?: string;
  silentToast?: boolean;
}

export interface OpenCashBankScreenOptions extends AnkeCashBankVaultOptions {
  companyId?: string;
  companyName?: string;
  initialTab?: AnkeCashBankWorkspaceTab;
  initialLedgerId?: string;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onEscape?: () => void;
}

export interface AnkeCashBankScreenHandle {
  refresh: () => Promise<void>;
  setTab: (tab: AnkeCashBankWorkspaceTab) => void;
  setPeriod: (fromDate: string, toDate: string, fyKey?: string) => Promise<void>;
  selectLedgerForDaily: (ledgerId: string) => void;
  exportCurrentCsv: () => AnkeCashBankCsvExportResult | null;
  destroy: () => void;
}

export interface AnkeCashBankCsvExportResult {
  csv: string;
  rowCount: number;
  filename: string;
}

// ============================================================================
// 2. Exact Paise Arithmetic, Date & Formatting Helpers
// ============================================================================

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function toPaise(amount: number): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise) || paise === 0) return 0;
  return roundToPaise(paise / 100);
}

function normalizeNameKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function makeSignedBalanceFromPaise(signedPaise: number): AnkeSignedBalance {
  const cleanPaise = Math.round(Number.isFinite(signedPaise) ? signedPaise : 0);
  const side: AnkeEntrySide = cleanPaise < 0 ? 'Cr' : 'Dr';
  const absAmount = fromPaise(Math.abs(cleanPaise));
  const signedAmount = fromPaise(cleanPaise);
  const formatted =
    absAmount === 0
      ? '₹0.00'
      : `₹${formatInrAmount(absAmount)} ${side}`;
  return {
    signedAmount,
    amount: absAmount,
    side,
    formatted,
  };
}

function formatInrPlain(amount: number): string {
  const val = roundToPaise(amount);
  const sign = val < 0 ? '-' : '';
  return `${sign}₹${formatInrAmount(Math.abs(val))}`;
}

function formatDisplayDate(isoDate: string): string {
  const clean = normalizeIsoDateStrict(isoDate);
  if (!clean) return isoDate || '—';
  const [y, m, d] = clean.split('-');
  return `${d}-${m}-${y}`;
}

function getMonthKeyFromIso(isoDate: string): string {
  const clean = normalizeIsoDateStrict(isoDate);
  return clean ? clean.slice(0, 7) : '';
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const m = Number(mStr);
  if (!yStr || !Number.isInteger(m) || m < 1 || m > 12) return monthKey;
  return `${MONTH_NAMES[m - 1]} ${yStr}`;
}

function lastDayOfMonthIso(year: number, month1To12: number): string {
  const dt = new Date(Date.UTC(year, month1To12, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildMonthsInDateRange(fromDate: string, toDate: string): Array<{
  monthKey: string;
  monthLabel: string;
  fromDate: string;
  toDate: string;
}> {
  const startIso = normalizeIsoDateStrict(fromDate) || getLocalTodayIso();
  const endIso = normalizeIsoDateStrict(toDate) || startIso;
  if (endIso < startIso) return [];

  const [sy, sm] = startIso.split('-').map(Number);
  const [ey, em] = endIso.split('-').map(Number);
  const result: Array<{
    monthKey: string;
    monthLabel: string;
    fromDate: string;
    toDate: string;
  }> = [];

  let y = sy;
  let m = sm;
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 120) {
    guard += 1;
    const mPad = String(m).padStart(2, '0');
    const monthKey = `${y}-${mPad}`;
    const firstOfMonth = `${y}-${mPad}-01`;
    const lastOfMonth = lastDayOfMonthIso(y, m);
    result.push({
      monthKey,
      monthLabel: formatMonthLabel(monthKey),
      fromDate: firstOfMonth < startIso ? startIso : firstOfMonth,
      toDate: lastOfMonth > endIso ? endIso : lastOfMonth,
    });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return result;
}

function resolvePeriodBounds(options: AnkeCashBankVaultOptions): {
  fyKey: string;
  fromDate: string;
  toDate: string;
  todayIso: string;
} {
  const todayIso = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const activeFy = resolveIndianFyFromIsoDate(todayIso);
  let fyKey = normalizeFyKey(options.fyKey || activeFy.fyKey);
  let fyStart = activeFy.fyStart;
  let fyEnd = activeFy.fyEnd;

  const fyMatch = /^(\d{4})_(\d{2})$/.exec(fyKey);
  if (fyMatch) {
    const startYear = Number(fyMatch[1]);
    fyStart = `${startYear}-04-01`;
    fyEnd = `${startYear + 1}-03-31`;
  } else {
    fyKey = activeFy.fyKey;
  }

  const fromDate = normalizeIsoDateStrict(options.fromDate) || fyStart;
  const toDate = normalizeIsoDateStrict(options.toDate) || fyEnd;

  return {
    fyKey,
    fromDate: fromDate <= toDate ? fromDate : toDate,
    toDate: toDate >= fromDate ? toDate : fromDate,
    todayIso,
  };
}

function buildGroupMap(groups: readonly AnkeAccountGroup[]): Map<string, AnkeAccountGroup> {
  const map = new Map<string, AnkeAccountGroup>();
  for (const g of groups) {
    if (g?.id) map.set(g.id, g);
  }
  return map;
}

function resolveGroupAncestry(
  ledger: AnkeLedgerMasterRecord,
  groups: readonly AnkeAccountGroup[],
  groupMap: Map<string, AnkeAccountGroup>
): AnkeAccountGroup[] {
  let current: AnkeAccountGroup | undefined = ledger.groupId
    ? groupMap.get(ledger.groupId)
    : undefined;
  if (!current) {
    const targetName = normalizeNameKey(ledger.group || ledger.parent);
    if (targetName) {
      current = groups.find((g) => normalizeNameKey(g.name) === targetName);
    }
  }
  const chain: AnkeAccountGroup[] = [];
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.push(current);
    const parentId = current.parentId;
    current = typeof parentId === 'string' && parentId ? groupMap.get(parentId) : undefined;
  }
  return chain;
}

// ============================================================================
// 3. Cash & Bank Classification + Official Voucher Filtering
// ============================================================================

/**
 * Classifies an active ledger into `CASH_IN_HAND`, `BANK_ACCOUNTS`, or `BANK_OD_AC`
 * by walking its full group ancestry (including nested user-created sub-groups).
 */
export function classifyCashBankLedgerGroup(
  ledger: AnkeLedgerMasterRecord,
  groups: readonly AnkeAccountGroup[],
  groupMap?: Map<string, AnkeAccountGroup>
): AnkeCashBankCategory | null {
  if (!ledger || ledger.isActive === false) return null;
  const gMap = groupMap ?? buildGroupMap(groups);
  const chain = resolveGroupAncestry(ledger, groups, gMap);

  for (const g of chain) {
    const id = g.id;
    const nameKey = normalizeNameKey(g.name);
    if (id === 'GRP_CASH_IN_HAND' || nameKey === 'cash-in-hand' || nameKey === 'cash in hand') {
      return 'CASH_IN_HAND';
    }
    if (
      id === 'GRP_BANK_OD_AC' ||
      nameKey === 'bank od a/c' ||
      nameKey === 'bank od' ||
      nameKey === 'bank occ a/c'
    ) {
      return 'BANK_OD_AC';
    }
    if (id === 'GRP_BANK_ACCOUNTS' || nameKey === 'bank accounts') {
      return 'BANK_ACCOUNTS';
    }
  }

  // Fallback directly on ledger.groupId / group name
  if (ledger.groupId === 'GRP_CASH_IN_HAND') return 'CASH_IN_HAND';
  if (ledger.groupId === 'GRP_BANK_OD_AC') return 'BANK_OD_AC';
  if (ledger.groupId === 'GRP_BANK_ACCOUNTS') return 'BANK_ACCOUNTS';
  const directName = normalizeNameKey(ledger.group || ledger.parent);
  if (directName === 'cash-in-hand' || directName === 'cash in hand') return 'CASH_IN_HAND';
  if (directName === 'bank od a/c' || directName === 'bank occ a/c') return 'BANK_OD_AC';
  if (directName === 'bank accounts') return 'BANK_ACCOUNTS';
  return null;
}

export function getCashAndBankLedgers(
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): Array<{ ledger: AnkeLedgerMasterRecord; category: AnkeCashBankCategory }> {
  const groupMap = buildGroupMap(groups);
  const result: Array<{ ledger: AnkeLedgerMasterRecord; category: AnkeCashBankCategory }> = [];
  for (const ledger of ledgers) {
    const category = classifyCashBankLedgerGroup(ledger, groups, groupMap);
    if (category) {
      result.push({ ledger, category });
    }
  }
  const order: Record<AnkeCashBankCategory, number> = {
    CASH_IN_HAND: 1,
    BANK_ACCOUNTS: 2,
    BANK_OD_AC: 3,
  };
  result.sort((a, b) => {
    const diff = order[a.category] - order[b.category];
    if (diff !== 0) return diff;
    return a.ledger.name.localeCompare(b.ledger.name);
  });
  return result;
}

function isLedgerUnderSundryParties(
  ledger: AnkeLedgerMasterRecord,
  groups: readonly AnkeAccountGroup[],
  groupMap: Map<string, AnkeAccountGroup>
): boolean {
  if (!ledger || ledger.isActive === false) return false;
  if (ledger.maintainBillByBill === true) return true;
  const chain = resolveGroupAncestry(ledger, groups, groupMap);
  return chain.some((g) => {
    const nk = normalizeNameKey(g.name);
    return (
      g.id === 'GRP_SUNDRY_DEBTORS' ||
      g.id === 'GRP_SUNDRY_CREDITORS' ||
      nk === 'sundry debtors' ||
      nk === 'sundry creditors'
    );
  });
}

/**
 * Returns true iff a voucher is an official finalized accounting voucher eligible
 * for Cash & Bank Book balances and Historical Cash Flow:
 * strictly excludes `PENDING_APPROVAL`, `Optional`, `Memorandum`, `Cancelled`,
 * `Deleted`, non-accounting orders/challans, and unregularized `PDC` vouchers.
 */
export function isVoucherEligibleForCashBankBook(voucher: AnkeVoucherRecord): boolean {
  if (!voucher) return false;
  const raw = voucher as Record<string, unknown>;
  if (!isRecordFinalizedForReports(raw)) return false;

  const status = String(raw.status || 'active').toLowerCase();
  if (
    status === 'cancelled' ||
    status === 'deleted' ||
    status === 'optional' ||
    status === 'memorandum' ||
    status === 'pending_approval' ||
    status === 'rejected'
  ) {
    return false;
  }

  const tag = String(raw.voucherStatusTag || 'REGULAR').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  if (raw.isPostDated === true) return false;

  const impactMode = String(raw.impactMode || '').toUpperCase();
  if (
    impactMode === 'NON_ACCOUNTING' ||
    impactMode === 'ORDER_RESERVATION_ONLY' ||
    impactMode === 'CHALLAN_STOCK_ONLY'
  ) {
    return false;
  }

  if (raw.affectsAccounts === false) return false;
  return Array.isArray(voucher.entries) && voucher.entries.length > 0;
}

function getLedgerOpeningPaise(ledger: AnkeLedgerMasterRecord): number {
  const absPaise = toPaise(Math.abs(Number(ledger.openingBalance) || 0));
  const side = String(ledger.openingType || 'Dr').toLowerCase() === 'cr' ? 'Cr' : 'Dr';
  return side === 'Cr' ? -absPaise : absPaise;
}

function getVoucherEntriesForLedger(
  voucher: AnkeVoucherRecord,
  ledgerId: string,
  ledgerNameKey: string
): AnkePostingEntry[] {
  const entries = Array.isArray(voucher.entries) ? voucher.entries : [];
  return entries.filter((e) => {
    if (!e) return false;
    if (e.ledgerId && e.ledgerId === ledgerId) return true;
    return !e.ledgerId && normalizeNameKey(e.ledgerName) === ledgerNameKey;
  });
}

function getCounterEntriesForVoucher(
  voucher: AnkeVoucherRecord,
  targetLedgerId: string,
  targetLedgerNameKey: string,
  oppositeSide: AnkeEntrySide
): AnkePostingEntry[] {
  const entries = Array.isArray(voucher.entries) ? voucher.entries : [];
  return entries.filter((e) => {
    if (!e || e.side !== oppositeSide) return false;
    if (e.ledgerId && e.ledgerId === targetLedgerId) return false;
    if (!e.ledgerId && normalizeNameKey(e.ledgerName) === targetLedgerNameKey) return false;
    return true;
  });
}

function isInternalContraTransferVoucher(
  voucher: AnkeVoucherRecord,
  cashBankLedgerIds: Set<string>,
  cashBankNameKeys: Set<string>
): boolean {
  const entries = Array.isArray(voucher.entries) ? voucher.entries : [];
  if (entries.length === 0) return false;
  const vType = String((voucher as Record<string, unknown>).voucherType || voucher.type || '').toUpperCase();
  const allEntriesAreCashOrBank = entries.every((e) => {
    if (!e) return false;
    if (e.ledgerId && cashBankLedgerIds.has(e.ledgerId)) return true;
    return cashBankNameKeys.has(normalizeNameKey(e.ledgerName));
  });
  return allEntriesAreCashOrBank || (vType.includes('CONTRA') && allEntriesAreCashOrBank);
}

// ============================================================================
// 4. Deliverable 1: Cash & Bank Book Summary + Monthly / Daily / Voucher Drill-Down
// ============================================================================

/**
 * Pure computation of the full Cash & Bank Book grouped by `Cash-in-Hand`,
 * `Bank Accounts`, and `Bank OD A/c` for `[fromDate, toDate]`, computing exact
 * `0.01` opening, inflow (Dr), outflow (Cr), closing balances, and scanning every
 * day for negative cash balances (Rule 15).
 */
export function computeCashAndBankBookSummary(params: {
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  vouchers: readonly AnkeVoucherRecord[];
  fromDate: string;
  toDate: string;
  fyKey: string;
}): AnkeCashAndBankBookSummary {
  const { ledgers, groups, vouchers, fromDate, toDate, fyKey } = params;
  const classified = getCashAndBankLedgers(ledgers, groups);
  const eligibleVouchers = vouchers.filter(isVoucherEligibleForCashBankBook);

  // Build O(1) lookup by ledgerId & nameKey
  const ledgerRowsByCategory: Record<AnkeCashBankCategory, AnkeCashBankLedgerRow[]> = {
    CASH_IN_HAND: [],
    BANK_ACCOUNTS: [],
    BANK_OD_AC: [],
  };
  const allLedgerRows: AnkeCashBankLedgerRow[] = [];

  for (const { ledger, category } of classified) {
    const ledgerNameKey = normalizeNameKey(ledger.name);
    let openingPaise = getLedgerOpeningPaise(ledger);
    let periodInflowPaise = 0;
    let periodOutflowPaise = 0;
    let voucherCount = 0;

    // Collect day-wise net paise deltas inside [fromDate, toDate] to detect every negative cash day
    const dayDeltaPaise = new Map<string, number>();

    for (const v of eligibleVouchers) {
      const vDate = normalizeIsoDateStrict(v.date);
      if (!vDate) continue;
      const matching = getVoucherEntriesForLedger(v, ledger.id, ledgerNameKey);
      if (matching.length === 0) continue;

      let vDrPaise = 0;
      let vCrPaise = 0;
      for (const e of matching) {
        const p = toPaise(Math.abs(Number(e.amount) || 0));
        if (e.side === 'Dr') vDrPaise += p;
        else vCrPaise += p;
      }

      if (vDate < fromDate) {
        openingPaise += vDrPaise - vCrPaise;
      } else if (vDate >= fromDate && vDate <= toDate) {
        periodInflowPaise += vDrPaise;
        periodOutflowPaise += vCrPaise;
        voucherCount += 1;
        dayDeltaPaise.set(vDate, (dayDeltaPaise.get(vDate) || 0) + (vDrPaise - vCrPaise));
      }
    }

    const closingPaise = openingPaise + periodInflowPaise - periodOutflowPaise;

    // Detect negative cash days for CASH_IN_HAND ledgers (Rule 15)
    let negativeCashDays = 0;
    let worstNegativeCashDate: string | null = null;
    let worstNegativeCashPaise = 0;

    if (category === 'CASH_IN_HAND') {
      let runningPaise = openingPaise;
      const sortedDates = Array.from(dayDeltaPaise.keys()).sort();
      if (sortedDates.length === 0 && openingPaise < 0) {
        negativeCashDays = 1;
        worstNegativeCashDate = fromDate;
        worstNegativeCashPaise = openingPaise;
      } else {
        for (const d of sortedDates) {
          runningPaise += dayDeltaPaise.get(d) || 0;
          if (runningPaise < 0) {
            negativeCashDays += 1;
            if (runningPaise < worstNegativeCashPaise) {
              worstNegativeCashPaise = runningPaise;
              worstNegativeCashDate = d;
            }
          }
        }
      }
    }

    const isClosingNegativeCash = category === 'CASH_IN_HAND' && closingPaise < 0;
    const isNegativeCash = category === 'CASH_IN_HAND' && (isClosingNegativeCash || negativeCashDays > 0);

    const row: AnkeCashBankLedgerRow = {
      ledgerId: ledger.id,
      ledgerName: ledger.name,
      category,
      categoryLabel: ANKE_CASH_BANK_CATEGORY_LABELS[category],
      groupName: ledger.group || ledger.parent || ANKE_CASH_BANK_CATEGORY_LABELS[category],
      bankAccountNo: ledger.bankAccountNo,
      bankIfsc: ledger.bankIfsc,
      openingBalance: makeSignedBalanceFromPaise(openingPaise),
      totalInflowDr: fromPaise(periodInflowPaise),
      totalOutflowCr: fromPaise(periodOutflowPaise),
      closingBalance: makeSignedBalanceFromPaise(closingPaise),
      voucherCount,
      isNegativeCash,
      isClosingNegativeCash,
      negativeCashDays,
      worstNegativeCashDate,
      worstNegativeCashBalance: fromPaise(worstNegativeCashPaise),
    };

    ledgerRowsByCategory[category].push(row);
    allLedgerRows.push(row);
  }

  const categories: AnkeCashBankCategory[] = ['CASH_IN_HAND', 'BANK_ACCOUNTS', 'BANK_OD_AC'];
  const groupSummaries: AnkeCashBankGroupSummary[] = [];

  let grandOpenPaise = 0;
  let grandInflowPaise = 0;
  let grandOutflowPaise = 0;
  let grandClosePaise = 0;
  let totalNegativeCashDays = 0;
  let negativeCashLedgerCount = 0;

  let cashClosePaise = 0;
  let bankClosePaise = 0;
  let bankOdClosePaise = 0;

  for (const cat of categories) {
    const rows = ledgerRowsByCategory[cat];
    let gOpen = 0;
    let gIn = 0;
    let gOut = 0;
    let gClose = 0;
    let gNegDays = 0;

    for (const r of rows) {
      gOpen += toPaise(r.openingBalance.signedAmount);
      gIn += toPaise(r.totalInflowDr);
      gOut += toPaise(r.totalOutflowCr);
      gClose += toPaise(r.closingBalance.signedAmount);
      gNegDays += r.negativeCashDays;
      if (r.isNegativeCash) negativeCashLedgerCount += 1;
    }

    grandOpenPaise += gOpen;
    grandInflowPaise += gIn;
    grandOutflowPaise += gOut;
    grandClosePaise += gClose;
    totalNegativeCashDays += gNegDays;

    if (cat === 'CASH_IN_HAND') cashClosePaise = gClose;
    else if (cat === 'BANK_ACCOUNTS') bankClosePaise = gClose;
    else if (cat === 'BANK_OD_AC') bankOdClosePaise = gClose;

    groupSummaries.push({
      category: cat,
      label: ANKE_CASH_BANK_CATEGORY_LABELS[cat],
      ledgers: rows,
      openingBalance: makeSignedBalanceFromPaise(gOpen),
      totalInflowDr: fromPaise(gIn),
      totalOutflowCr: fromPaise(gOut),
      closingBalance: makeSignedBalanceFromPaise(gClose),
      negativeCashDays: gNegDays,
    });
  }

  return {
    fromDate,
    toDate,
    fyKey,
    groups: groupSummaries,
    allLedgers: allLedgerRows,
    totalCashClosing: makeSignedBalanceFromPaise(cashClosePaise),
    totalBankClosing: makeSignedBalanceFromPaise(bankClosePaise),
    totalBankOdClosing: makeSignedBalanceFromPaise(bankOdClosePaise),
    netLiquidityOpening: makeSignedBalanceFromPaise(grandOpenPaise),
    totalInflowDr: fromPaise(grandInflowPaise),
    totalOutflowCr: fromPaise(grandOutflowPaise),
    netLiquidityClosing: makeSignedBalanceFromPaise(grandClosePaise),
    totalNegativeCashDays,
    negativeCashLedgerCount,
  };
}

/**
 * Layer 2 Drill-Down: Monthly Summary (`Apr`–`Mar` or custom range) for a single
 * selected Cash or Bank ledger, showing running opening/inflow/outflow/closing
 * and negative cash days per month.
 */
export function computeCashBankMonthlyBreakdown(params: {
  ledger: AnkeLedgerMasterRecord;
  category: AnkeCashBankCategory;
  vouchers: readonly AnkeVoucherRecord[];
  fromDate: string;
  toDate: string;
}): AnkeCashBankMonthlyRow[] {
  const { ledger, category, vouchers, fromDate, toDate } = params;
  const months = buildMonthsInDateRange(fromDate, toDate);
  if (months.length === 0) return [];

  const eligible = vouchers.filter(isVoucherEligibleForCashBankBook);
  const nameKey = normalizeNameKey(ledger.name);

  let openingBeforeRangePaise = getLedgerOpeningPaise(ledger);
  const byMonth = new Map<
    string,
    {
      inflowPaise: number;
      outflowPaise: number;
      voucherCount: number;
      dayDelta: Map<string, number>;
    }
  >();

  for (const m of months) {
    byMonth.set(m.monthKey, {
      inflowPaise: 0,
      outflowPaise: 0,
      voucherCount: 0,
      dayDelta: new Map(),
    });
  }

  for (const v of eligible) {
    const vDate = normalizeIsoDateStrict(v.date);
    if (!vDate) continue;
    const matching = getVoucherEntriesForLedger(v, ledger.id, nameKey);
    if (matching.length === 0) continue;

    let drP = 0;
    let crP = 0;
    for (const e of matching) {
      const p = toPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') drP += p;
      else crP += p;
    }

    if (vDate < fromDate) {
      openingBeforeRangePaise += drP - crP;
    } else if (vDate <= toDate) {
      const mk = getMonthKeyFromIso(vDate);
      const bucket = byMonth.get(mk);
      if (bucket) {
        bucket.inflowPaise += drP;
        bucket.outflowPaise += crP;
        bucket.voucherCount += 1;
        bucket.dayDelta.set(vDate, (bucket.dayDelta.get(vDate) || 0) + (drP - crP));
      }
    }
  }

  let runningPaise = openingBeforeRangePaise;
  const rows: AnkeCashBankMonthlyRow[] = [];

  for (const m of months) {
    const bucket = byMonth.get(m.monthKey)!;
    const monthOpenPaise = runningPaise;
    let negativeCashDays = 0;

    if (category === 'CASH_IN_HAND') {
      let dayRun = monthOpenPaise;
      const sortedDays = Array.from(bucket.dayDelta.keys()).sort();
      for (const d of sortedDays) {
        dayRun += bucket.dayDelta.get(d) || 0;
        if (dayRun < 0) negativeCashDays += 1;
      }
    }

    const netPaise = bucket.inflowPaise - bucket.outflowPaise;
    const monthClosePaise = monthOpenPaise + netPaise;
    runningPaise = monthClosePaise;

    rows.push({
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      fromDate: m.fromDate,
      toDate: m.toDate,
      openingBalance: makeSignedBalanceFromPaise(monthOpenPaise),
      totalInflowDr: fromPaise(bucket.inflowPaise),
      totalOutflowCr: fromPaise(bucket.outflowPaise),
      netChange: fromPaise(netPaise),
      closingBalance: makeSignedBalanceFromPaise(monthClosePaise),
      voucherCount: bucket.voucherCount,
      isNegativeCash: category === 'CASH_IN_HAND' && (monthClosePaise < 0 || negativeCashDays > 0),
      negativeCashDays,
    });
  }

  return rows;
}

// ============================================================================
// 5. Deliverable 2: Daily Cash & Bank Summary + Section 40A(3) / 269ST Monitor
// ============================================================================

/**
 * Computes day-by-day balances (`Opening`, `Receipts (Inflow)`, `Payments (Outflow)`,
 * `Closing`) for a single Cash or Bank ledger across `[fromDate, toDate]` with:
 *  - Negative cash day detection (`isNegativeCash`, highlighted in `#800000`)
 *  - Income Tax `Section 40A(3)` (`> ₹10,000` single-day cash payment to one party)
 *  - Income Tax `Section 269ST` (`>= ₹2,00,000` single-day cash receipt from one party)
 */
export function computeDailyCashBankSummary(params: {
  ledger: AnkeLedgerMasterRecord;
  category: AnkeCashBankCategory;
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  vouchers: readonly AnkeVoucherRecord[];
  fromDate: string;
  toDate: string;
  includeZeroActivityDays?: boolean;
}): AnkeDailyCashSummaryResult {
  const {
    ledger,
    category,
    ledgers,
    groups,
    vouchers,
    fromDate,
    toDate,
    includeZeroActivityDays = false,
  } = params;

  const eligible = vouchers.filter(isVoucherEligibleForCashBankBook);
  const nameKey = normalizeNameKey(ledger.name);

  const cashBankEntries = getCashAndBankLedgers(ledgers, groups);
  const cashBankLedgerIds = new Set(cashBankEntries.map((x) => x.ledger.id));
  const cashBankNameKeys = new Set(cashBankEntries.map((x) => normalizeNameKey(x.ledger.name)));
  const ledgerMap = new Map(ledgers.map((l) => [l.id, l]));

  let openingBeforeRangePaise = getLedgerOpeningPaise(ledger);

  interface DayAccumulator {
    inflowPaise: number;
    outflowPaise: number;
    voucherIds: string[];
    // Party-level single-day cash payment aggregation for Section 40A(3)
    cashPaymentsByParty: Map<string, { partyLedgerId: string; partyName: string; paise: number; count: number }>;
    // Party-level single-day cash receipt aggregation for Section 269ST
    cashReceiptsByParty: Map<string, { partyLedgerId: string; partyName: string; paise: number; count: number }>;
  }

  const dayMap = new Map<string, DayAccumulator>();
  const getOrCreateDay = (iso: string): DayAccumulator => {
    let acc = dayMap.get(iso);
    if (!acc) {
      acc = {
        inflowPaise: 0,
        outflowPaise: 0,
        voucherIds: [],
        cashPaymentsByParty: new Map(),
        cashReceiptsByParty: new Map(),
      };
      dayMap.set(iso, acc);
    }
    return acc;
  };

  for (const v of eligible) {
    const vDate = normalizeIsoDateStrict(v.date);
    if (!vDate) continue;
    const matching = getVoucherEntriesForLedger(v, ledger.id, nameKey);
    if (matching.length === 0) continue;

    let drP = 0;
    let crP = 0;
    for (const e of matching) {
      const p = toPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') drP += p;
      else crP += p;
    }

    if (vDate < fromDate) {
      openingBeforeRangePaise += drP - crP;
      continue;
    }
    if (vDate > toDate) continue;

    const acc = getOrCreateDay(vDate);
    acc.inflowPaise += drP;
    acc.outflowPaise += crP;
    if (v.id && !acc.voucherIds.includes(v.id)) {
      acc.voucherIds.push(v.id);
    }

    // Rule 57 Income Tax Cash Threshold monitoring applies strictly to Cash-in-Hand ledgers
    // (excluding internal Cash <-> Bank Contra transfers)
    if (category === 'CASH_IN_HAND' && !isInternalContraTransferVoucher(v, cashBankLedgerIds, cashBankNameKeys)) {
      if (crP > 0) {
        // Cash Outflow (Payment): sum Debit counter-entries (party/expense)
        const counterDr = getCounterEntriesForVoucher(v, ledger.id, nameKey, 'Dr');
        const totalCounterDrPaise = counterDr.reduce(
          (sum, ce) => sum + toPaise(Math.abs(Number(ce.amount) || 0)),
          0
        );
        for (const ce of counterDr) {
          const ceId = ce.ledgerId || '';
          const ceName = ce.ledgerName || ledgerMap.get(ceId)?.name || 'Unknown Party';
          if (cashBankLedgerIds.has(ceId) || cashBankNameKeys.has(normalizeNameKey(ceName))) continue;
          const ceRawPaise = toPaise(Math.abs(Number(ce.amount) || 0));
          // Attribute proportionally if split voucher, capped by cash outflow
          const attributedPaise =
            totalCounterDrPaise > 0
              ? Math.round((ceRawPaise / totalCounterDrPaise) * crP)
              : crP;
          const pKey = ceId || normalizeNameKey(ceName);
          const prev = acc.cashPaymentsByParty.get(pKey) || {
            partyLedgerId: ceId,
            partyName: ceName,
            paise: 0,
            count: 0,
          };
          prev.paise += attributedPaise;
          prev.count += 1;
          acc.cashPaymentsByParty.set(pKey, prev);
        }
      }

      if (drP > 0) {
        // Cash Inflow (Receipt): sum Credit counter-entries (customer/party)
        const counterCr = getCounterEntriesForVoucher(v, ledger.id, nameKey, 'Cr');
        const totalCounterCrPaise = counterCr.reduce(
          (sum, ce) => sum + toPaise(Math.abs(Number(ce.amount) || 0)),
          0
        );
        for (const ce of counterCr) {
          const ceId = ce.ledgerId || '';
          const ceName = ce.ledgerName || ledgerMap.get(ceId)?.name || 'Unknown Party';
          if (cashBankLedgerIds.has(ceId) || cashBankNameKeys.has(normalizeNameKey(ceName))) continue;
          const ceRawPaise = toPaise(Math.abs(Number(ce.amount) || 0));
          const attributedPaise =
            totalCounterCrPaise > 0
              ? Math.round((ceRawPaise / totalCounterCrPaise) * drP)
              : drP;
          const pKey = ceId || normalizeNameKey(ceName);
          const prev = acc.cashReceiptsByParty.get(pKey) || {
            partyLedgerId: ceId,
            partyName: ceName,
            paise: 0,
            count: 0,
          };
          prev.paise += attributedPaise;
          prev.count += 1;
          acc.cashReceiptsByParty.set(pKey, prev);
        }
      }
    }
  }

  let dateList: string[];
  if (includeZeroActivityDays) {
    dateList = [];
    const totalDays = Math.min(400, Math.max(0, diffCalendarDays(fromDate, toDate)));
    const [y, m, d] = fromDate.split('-').map(Number);
    for (let i = 0; i <= totalDays; i += 1) {
      const dt = new Date(Date.UTC(y, m - 1, d + i));
      const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
        dt.getUTCDate()
      ).padStart(2, '0')}`;
      dateList.push(iso);
    }
  } else {
    dateList = Array.from(dayMap.keys()).sort();
  }

  const limit40A3Paise = toPaise(SECTION_40A3_DAILY_CASH_PAYMENT_LIMIT);
  const limit269StPaise = toPaise(SECTION_269ST_DAILY_CASH_RECEIPT_LIMIT);

  let runningPaise = openingBeforeRangePaise;
  let totalReceiptsPaise = 0;
  let totalPaymentsPaise = 0;
  let negativeCashDayCount = 0;
  let section40A3BreachDayCount = 0;
  let section269StBreachDayCount = 0;

  const rows: AnkeDailyCashSummaryRow[] = [];

  for (const iso of dateList) {
    const acc = dayMap.get(iso);
    const dayOpenPaise = runningPaise;
    const inflowPaise = acc?.inflowPaise || 0;
    const outflowPaise = acc?.outflowPaise || 0;
    const dayClosePaise = dayOpenPaise + inflowPaise - outflowPaise;
    runningPaise = dayClosePaise;

    totalReceiptsPaise += inflowPaise;
    totalPaymentsPaise += outflowPaise;

    const isNegativeCash = category === 'CASH_IN_HAND' && dayClosePaise < 0;
    if (isNegativeCash) negativeCashDayCount += 1;

    const section40A3Alerts: AnkeCashThresholdAlert[] = [];
    const section269StAlerts: AnkeCashThresholdAlert[] = [];

    if (acc && category === 'CASH_IN_HAND') {
      for (const item of acc.cashPaymentsByParty.values()) {
        if (item.paise > limit40A3Paise) {
          const amt = fromPaise(item.paise);
          section40A3Alerts.push({
            section: '40A(3)',
            partyLedgerId: item.partyLedgerId,
            partyName: item.partyName,
            amount: amt,
            limit: SECTION_40A3_DAILY_CASH_PAYMENT_LIMIT,
            voucherCount: item.count,
            label: `Sec 40A(3) > ₹10,000 (${item.partyName}: ${formatInrPlain(amt)})`,
          });
        }
      }
      for (const item of acc.cashReceiptsByParty.values()) {
        if (item.paise >= limit269StPaise) {
          const amt = fromPaise(item.paise);
          section269StAlerts.push({
            section: '269ST',
            partyLedgerId: item.partyLedgerId,
            partyName: item.partyName,
            amount: amt,
            limit: SECTION_269ST_DAILY_CASH_RECEIPT_LIMIT,
            voucherCount: item.count,
            label: `Sec 269ST ≥ ₹2,00,000 (${item.partyName}: ${formatInrPlain(amt)})`,
          });
        }
      }
    }

    if (section40A3Alerts.length > 0) section40A3BreachDayCount += 1;
    if (section269StAlerts.length > 0) section269StBreachDayCount += 1;

    const notes: string[] = [];
    if (isNegativeCash) notes.push('Negative Cash');
    if (section40A3Alerts.length > 0) {
      notes.push(section40A3Alerts.map((a) => a.label).join(' · '));
    }
    if (section269StAlerts.length > 0) {
      notes.push(section269StAlerts.map((a) => a.label).join(' · '));
    }

    rows.push({
      date: iso,
      displayDate: formatDisplayDate(iso),
      ledgerId: ledger.id,
      ledgerName: ledger.name,
      category,
      openingBalance: makeSignedBalanceFromPaise(dayOpenPaise),
      receiptsInflow: fromPaise(inflowPaise),
      paymentsOutflow: fromPaise(outflowPaise),
      closingBalance: makeSignedBalanceFromPaise(dayClosePaise),
      voucherCount: acc?.voucherIds.length || 0,
      voucherIds: acc ? [...acc.voucherIds] : [],
      isNegativeCash,
      section40A3Alerts,
      section269StAlerts,
      thresholdSummaryText: notes.join(' · '),
    });
  }

  return {
    ledger,
    category,
    fromDate,
    toDate,
    openingBalance: makeSignedBalanceFromPaise(openingBeforeRangePaise),
    totalReceiptsInflow: fromPaise(totalReceiptsPaise),
    totalPaymentsOutflow: fromPaise(totalPaymentsPaise),
    closingBalance: makeSignedBalanceFromPaise(runningPaise),
    rows,
    negativeCashDayCount,
    section40A3BreachDayCount,
    section269StBreachDayCount,
  };
}

/**
 * Layer 4 Drill-Down: Returns individual vouchers for a selected Cash/Bank ledger
 * on a specific date with exact running balance (`Enter` opens Voucher Alteration).
 */
export function computeCashBankDayVouchers(params: {
  ledger: AnkeLedgerMasterRecord;
  category: AnkeCashBankCategory;
  ledgers: readonly AnkeLedgerMasterRecord[];
  vouchers: readonly AnkeVoucherRecord[];
  targetDate: string;
}): {
  openingBalance: AnkeSignedBalance;
  rows: AnkeCashBankDayVoucherRow[];
  closingBalance: AnkeSignedBalance;
} {
  const { ledger, category, ledgers, vouchers, targetDate } = params;
  const eligible = vouchers.filter(isVoucherEligibleForCashBankBook);
  const nameKey = normalizeNameKey(ledger.name);
  const ledgerMap = new Map(ledgers.map((l) => [l.id, l]));

  let openingPaise = getLedgerOpeningPaise(ledger);
  const dayVouchers: AnkeVoucherRecord[] = [];

  for (const v of eligible) {
    const vDate = normalizeIsoDateStrict(v.date);
    if (!vDate) continue;
    const matching = getVoucherEntriesForLedger(v, ledger.id, nameKey);
    if (matching.length === 0) continue;

    if (vDate < targetDate) {
      for (const e of matching) {
        const p = toPaise(Math.abs(Number(e.amount) || 0));
        openingPaise += e.side === 'Dr' ? p : -p;
      }
    } else if (vDate === targetDate) {
      dayVouchers.push(v);
    }
  }

  dayVouchers.sort((a, b) => String(a.voucherNo || a.id).localeCompare(String(b.voucherNo || b.id)));

  let runningPaise = openingPaise;
  const rows: AnkeCashBankDayVoucherRow[] = [];

  for (const v of dayVouchers) {
    const matching = getVoucherEntriesForLedger(v, ledger.id, nameKey);
    let drP = 0;
    let crP = 0;
    for (const e of matching) {
      const p = toPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') drP += p;
      else crP += p;
    }

    runningPaise += drP - crP;
    const oppositeSide: AnkeEntrySide = drP >= crP ? 'Cr' : 'Dr';
    const counter = getCounterEntriesForVoucher(v, ledger.id, nameKey, oppositeSide);
    const particulars =
      counter
        .map(
          (ce) =>
            ce.ledgerName ||
            (ce.ledgerId ? ledgerMap.get(ce.ledgerId)?.name : undefined) ||
            'Counter Account'
        )
        .filter(Boolean)
        .join(', ') || 'Journal / Adjustment';

    const raw = v as Record<string, unknown>;
    rows.push({
      voucherId: v.id,
      voucherNo: String(v.voucherNo || v.id),
      voucherType: String(raw.voucherType || v.type || 'VOUCHER'),
      date: targetDate,
      displayDate: formatDisplayDate(targetDate),
      particulars,
      narration: String(v.narration || ''),
      inflowDr: fromPaise(drP),
      outflowCr: fromPaise(crP),
      runningClosing: makeSignedBalanceFromPaise(runningPaise),
      isNegativeCash: category === 'CASH_IN_HAND' && runningPaise < 0,
    });
  }

  return {
    openingBalance: makeSignedBalanceFromPaise(openingPaise),
    rows,
    closingBalance: makeSignedBalanceFromPaise(runningPaise),
  };
}

// ============================================================================
// 6. Deliverable 3: Cash Flow Statement & 30/60/90-Day Liquidity Projection
// ============================================================================

/**
 * Computes the month-wise historical `Cash Flow Statement` (`Cash Inflow`,
 * `Cash Outflow`, `Net Cash Flow`, `Opening` and `Closing Liquidity` to `0.01`
 * precision) across all Cash-in-Hand, Bank Accounts, and Bank OD A/c ledgers,
 * excluding internal Cash <-> Bank Contra transfers so net inflows/outflows
 * reflect true external cash movement.
 */
export function computeMonthlyCashFlowStatement(params: {
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  vouchers: readonly AnkeVoucherRecord[];
  fromDate: string;
  toDate: string;
  fyKey: string;
}): AnkeMonthlyCashFlowStatement {
  const { ledgers, groups, vouchers, fromDate, toDate, fyKey } = params;
  const months = buildMonthsInDateRange(fromDate, toDate);
  const classified = getCashAndBankLedgers(ledgers, groups);
  const cashBankIds = new Set(classified.map((c) => c.ledger.id));
  const cashBankNames = new Set(classified.map((c) => normalizeNameKey(c.ledger.name)));
  const eligible = vouchers.filter(isVoucherEligibleForCashBankBook);

  // Starting liquidity from master opening balances across all Cash & Bank ledgers
  let openingBeforeRangePaise = classified.reduce(
    (sum, item) => sum + getLedgerOpeningPaise(item.ledger),
    0
  );

  const monthBuckets = new Map<
    string,
    { inflowPaise: number; outflowPaise: number; voucherCount: number }
  >();
  for (const m of months) {
    monthBuckets.set(m.monthKey, { inflowPaise: 0, outflowPaise: 0, voucherCount: 0 });
  }

  for (const v of eligible) {
    const vDate = normalizeIsoDateStrict(v.date);
    if (!vDate) continue;

    // Exclude pure internal Cash <-> Bank Contra transfers from external cash flow totals
    // (their net effect across combined Cash+Bank liquidity is zero anyway).
    if (isInternalContraTransferVoucher(v, cashBankIds, cashBankNames)) continue;

    const entries = Array.isArray(v.entries) ? v.entries : [];
    let drP = 0;
    let crP = 0;
    for (const e of entries) {
      if (!e) continue;
      const isCashBank =
        (e.ledgerId && cashBankIds.has(e.ledgerId)) ||
        cashBankNames.has(normalizeNameKey(e.ledgerName));
      if (!isCashBank) continue;
      const p = toPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') drP += p;
      else crP += p;
    }

    if (drP === 0 && crP === 0) continue;

    if (vDate < fromDate) {
      openingBeforeRangePaise += drP - crP;
    } else if (vDate <= toDate) {
      const mk = getMonthKeyFromIso(vDate);
      const bucket = monthBuckets.get(mk);
      if (bucket) {
        bucket.inflowPaise += drP;
        bucket.outflowPaise += crP;
        bucket.voucherCount += 1;
      }
    }
  }

  let runningPaise = openingBeforeRangePaise;
  let totalInPaise = 0;
  let totalOutPaise = 0;

  const monthRows: AnkeMonthlyCashFlowRow[] = months.map((m) => {
    const b = monthBuckets.get(m.monthKey)!;
    const mOpen = runningPaise;
    const net = b.inflowPaise - b.outflowPaise;
    const mClose = mOpen + net;
    runningPaise = mClose;
    totalInPaise += b.inflowPaise;
    totalOutPaise += b.outflowPaise;

    return {
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      fromDate: m.fromDate,
      toDate: m.toDate,
      openingLiquidity: fromPaise(mOpen),
      cashInflow: fromPaise(b.inflowPaise),
      cashOutflow: fromPaise(b.outflowPaise),
      netCashFlow: fromPaise(net),
      closingLiquidity: fromPaise(mClose),
      voucherCount: b.voucherCount,
    };
  });

  return {
    fyKey,
    fromDate,
    toDate,
    openingLiquidity: fromPaise(openingBeforeRangePaise),
    totalCashInflow: fromPaise(totalInPaise),
    totalCashOutflow: fromPaise(totalOutPaise),
    netCashFlow: fromPaise(totalInPaise - totalOutPaise),
    closingLiquidity: fromPaise(runningPaise),
    months: monthRows,
  };
}

function resolveProjectionBucket(daysFromAsOf: number): AnkeCashFlowBucketId {
  if (daysFromAsOf < 0) return 'OVERDUE';
  if (daysFromAsOf <= 30) return 'NEXT_30';
  if (daysFromAsOf <= 60) return 'DAYS_31_60';
  if (daysFromAsOf <= 90) return 'DAYS_61_90';
  return 'BEYOND_90';
}

interface ExtractedPdcLiquidityItem {
  voucherId: string;
  voucherNo: string;
  dueDate: string;
  direction: 'INFLOW' | 'OUTFLOW';
  amountPaise: number;
  bankLedgerName: string;
  partyLedgerId: string;
  partyName: string;
  referenceNo: string;
  /** Bill reference names explicitly settled via Agst Ref on this PDC, to avoid double counting. */
  allocatedBillRefs: Array<{ partyLedgerId: string; refNameKey: string; paise: number }>;
}

/**
 * Extracts active unmatured Post-Dated Cheques (`PDC`) across all Cash & Bank
 * ledgers so they can be included in 30/60/90-day liquidity projection.
 */
export function extractUnmaturedPdcItems(params: {
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  vouchers: readonly AnkeVoucherRecord[];
}): ExtractedPdcLiquidityItem[] {
  const { ledgers, groups, vouchers } = params;
  const classified = getCashAndBankLedgers(ledgers, groups);
  const cashBankIds = new Set(classified.map((c) => c.ledger.id));
  const cashBankNames = new Set(classified.map((c) => normalizeNameKey(c.ledger.name)));
  const ledgerMap = new Map(ledgers.map((l) => [l.id, l]));

  const items: ExtractedPdcLiquidityItem[] = [];

  for (const v of vouchers) {
    if (!v) continue;
    const raw = v as Record<string, unknown>;
    if (raw.isPostDated !== true) continue;
    if (!isRecordFinalizedForReports(raw)) continue;

    const status = String(raw.status || 'active').toLowerCase();
    if (status === 'cancelled' || status === 'deleted' || status === 'optional') continue;
    const tag = String(raw.voucherStatusTag || 'REGULAR').toUpperCase();
    if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') continue;

    // Exclude internal Cash <-> Bank Contra PDC transfers
    if (isInternalContraTransferVoucher(v, cashBankIds, cashBankNames)) continue;

    const dueDate =
      normalizeIsoDateStrict(raw.pdcDate) ||
      normalizeIsoDateStrict(raw.instrumentDate) ||
      normalizeIsoDateStrict(v.date);
    if (!dueDate) continue;

    const entries = Array.isArray(v.entries) ? v.entries : [];
    let drP = 0;
    let crP = 0;
    let bankLedgerName = '';

    for (const e of entries) {
      if (!e) continue;
      const isCb =
        (e.ledgerId && cashBankIds.has(e.ledgerId)) ||
        cashBankNames.has(normalizeNameKey(e.ledgerName));
      if (!isCb) continue;
      if (!bankLedgerName) {
        bankLedgerName =
          e.ledgerName ||
          (e.ledgerId ? ledgerMap.get(e.ledgerId)?.name : undefined) ||
          'Bank Account';
      }
      const p = toPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') drP += p;
      else crP += p;
    }

    const netP = drP - crP;
    if (netP === 0) continue;
    const direction: 'INFLOW' | 'OUTFLOW' = netP > 0 ? 'INFLOW' : 'OUTFLOW';
    const amountPaise = Math.abs(netP);

    const counterSide: AnkeEntrySide = direction === 'INFLOW' ? 'Cr' : 'Dr';
    const counter = entries.find(
      (e) =>
        e &&
        e.side === counterSide &&
        !(e.ledgerId && cashBankIds.has(e.ledgerId)) &&
        !cashBankNames.has(normalizeNameKey(e.ledgerName))
    );
    const partyLedgerId = counter?.ledgerId || '';
    const partyName = counter?.ledgerName || ledgerMap.get(partyLedgerId)?.name || 'Counter Party';

    // Capture any explicit Agst Ref bill allocations attached to PDC lines so we don't double-count
    const allocatedBillRefs: Array<{ partyLedgerId: string; refNameKey: string; paise: number }> = [];
    const lines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];
    for (const ln of lines) {
      const lnLedgerId = String(ln.ledgerId || partyLedgerId || '');
      const allocs = Array.isArray(ln.billAllocations)
        ? (ln.billAllocations as Array<Record<string, unknown>>)
        : [];
      for (const al of allocs) {
        if (String(al.refType || '').trim() === 'Agst Ref' && al.refName) {
          const ap = toPaise(Math.abs(Number(al.amount) || 0));
          if (ap > 0) {
            allocatedBillRefs.push({
              partyLedgerId: lnLedgerId,
              refNameKey: normalizeNameKey(al.refName),
              paise: ap,
            });
          }
        }
      }
    }

    const chqNo = String(raw.instrumentNo || (lines[0]?.instrumentNo as string) || '').trim();
    items.push({
      voucherId: v.id,
      voucherNo: String(v.voucherNo || v.id),
      dueDate,
      direction,
      amountPaise,
      bankLedgerName,
      partyLedgerId,
      partyName,
      referenceNo: chqNo ? `PDC #${chqNo}` : `PDC ${String(v.voucherNo || v.id)}`,
      allocatedBillRefs,
    });
  }

  return items;
}

/**
 * Projects net liquidity across **Overdue**, **Next 30 Days**, **31–60 Days**,
 * and **61–90 Days** buckets by combining:
 *  1. Live liquid Cash & Bank closing balances as of `asOfDate`
 *  2. All open Bill-by-Bill receivables (`Dr`) and payables (`Cr`) via
 *     `computePartyPendingBillsFromData` (`src/modules/bill-by-bill-engine.ts`)
 *  3. All active unmatured Post-Dated Cheques (`PDC`), adjusting bill amounts
 *     when a PDC already allocates `Agst Ref` to prevent double counting.
 */
export function computeCashFlowProjection(params: {
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  vouchers: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  asOfDate: string;
  fyKey: string;
}): AnkeCashFlowProjectionResult {
  const {
    ledgers,
    groups,
    vouchers,
    openingBillReferences = [],
    asOfDate,
    fyKey,
  } = params;

  const cleanAsOf = normalizeIsoDateStrict(asOfDate) || getLocalTodayIso();
  const groupMap = buildGroupMap(groups);

  // 1. Live Liquid Balance across Cash-in-Hand, Bank Accounts & Bank OD A/c up to asOfDate
  const fyInfo = resolveIndianFyFromIsoDate(cleanAsOf);
  const bookAsOf = computeCashAndBankBookSummary({
    ledgers,
    groups,
    vouchers,
    fromDate: fyInfo.fyStart <= cleanAsOf ? fyInfo.fyStart : cleanAsOf,
    toDate: cleanAsOf,
    fyKey,
  });

  const currentCashPaise = toPaise(bookAsOf.totalCashClosing.signedAmount);
  const currentBankPaise = toPaise(bookAsOf.totalBankClosing.signedAmount);
  const currentBankOdPaise = toPaise(bookAsOf.totalBankOdClosing.signedAmount);
  const currentLiquidPaise = currentCashPaise + currentBankPaise + currentBankOdPaise;

  // 2. Extract unmatured PDCs first and track any Agst Ref bill offsets
  const pdcItems = extractUnmaturedPdcItems({ ledgers, groups, vouchers });
  const pdcBillOffsetPaise = new Map<string, number>();
  for (const pdc of pdcItems) {
    for (const ref of pdc.allocatedBillRefs) {
      const k = `${ref.partyLedgerId}::${ref.refNameKey}`;
      pdcBillOffsetPaise.set(k, (pdcBillOffsetPaise.get(k) || 0) + ref.paise);
    }
  }

  const projectedItems: AnkeProjectedCashFlowItem[] = [];

  // 3. Collect all open Bill-by-Bill receivables & payables across Sundry Debtors/Creditors
  //    Strictly pass official finalized vouchers (excluding unmatured PDCs) so PDC Agst Ref
  //    offsets are applied exactly once without double-deduction.
  const officialVouchersForBills = vouchers.filter(isVoucherEligibleForCashBankBook);
  const partyLedgers = ledgers.filter((l) => isLedgerUnderSundryParties(l, groups, groupMap));
  const seenPartyIds = new Set<string>();
  let totalOpenReceivablesPaise = 0;
  let totalOpenPayablesPaise = 0;

  for (const party of partyLedgers) {
    if (seenPartyIds.has(party.id)) continue;
    seenPartyIds.add(party.id);

    const pendingBills: AnkePendingBillRecord[] = computePartyPendingBillsFromData({
      ledgerId: party.id,
      ledger: party,
      openingBillReferences,
      vouchers: officialVouchersForBills,
      asOfIsoDate: cleanAsOf,
    });

    for (const bill of pendingBills) {
      let remainingPaise = toPaise(Math.abs(bill.pendingAmount));
      if (remainingPaise <= 0) continue;

      // Deduct any explicit PDC Agst Ref allocation so the same cash flow isn't counted twice
      const refKey = `${party.id}::${normalizeNameKey(bill.refName)}`;
      const pdcOffset = pdcBillOffsetPaise.get(refKey) || 0;
      if (pdcOffset > 0) {
        const deduct = Math.min(remainingPaise, pdcOffset);
        remainingPaise -= deduct;
        pdcBillOffsetPaise.set(refKey, pdcOffset - deduct);
      }
      if (remainingPaise <= 0) continue;

      const dueDate = normalizeIsoDateStrict(bill.dueDate) || normalizeIsoDateStrict(bill.billDate) || cleanAsOf;
      const daysFromAsOf = diffCalendarDays(cleanAsOf, dueDate);
      const bucket = resolveProjectionBucket(daysFromAsOf);
      const isReceivable = bill.side === 'Dr';

      if (isReceivable) totalOpenReceivablesPaise += remainingPaise;
      else totalOpenPayablesPaise += remainingPaise;

      projectedItems.push({
        id: `BILL_${party.id}_${bill.refName}`,
        source: isReceivable ? 'BILL_RECEIVABLE' : 'BILL_PAYABLE',
        direction: isReceivable ? 'INFLOW' : 'OUTFLOW',
        bucket,
        dueDate,
        daysFromAsOf,
        partyLedgerId: party.id,
        partyName: party.name,
        referenceNo: bill.refName,
        amount: fromPaise(remainingPaise),
      });
    }
  }

  // 4. Add unmatured PDC items into their maturity buckets
  let totalPdcInPaise = 0;
  let totalPdcOutPaise = 0;

  for (const pdc of pdcItems) {
    const daysFromAsOf = diffCalendarDays(cleanAsOf, pdc.dueDate);
    const bucket = resolveProjectionBucket(daysFromAsOf);
    if (pdc.direction === 'INFLOW') totalPdcInPaise += pdc.amountPaise;
    else totalPdcOutPaise += pdc.amountPaise;

    projectedItems.push({
      id: `PDC_${pdc.voucherId}`,
      source: pdc.direction === 'INFLOW' ? 'PDC_INFLOW' : 'PDC_OUTFLOW',
      direction: pdc.direction,
      bucket,
      dueDate: pdc.dueDate,
      daysFromAsOf,
      partyLedgerId: pdc.partyLedgerId,
      partyName: pdc.partyName,
      referenceNo: pdc.referenceNo,
      amount: fromPaise(pdc.amountPaise),
      bankLedgerName: pdc.bankLedgerName,
    });
  }

  projectedItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amount - a.amount);

  // 5. Roll up into Overdue, Next 30 Days, 31–60 Days, 61–90 Days, and Beyond 90 Days
  const bucketDefs: Array<{ id: AnkeCashFlowBucketId; label: string; shortLabel: string }> = [
    { id: 'OVERDUE', label: 'Overdue (< Today)', shortLabel: 'Overdue' },
    { id: 'NEXT_30', label: 'Next 30 Days (0–30d)', shortLabel: 'Next 30 Days' },
    { id: 'DAYS_31_60', label: '31–60 Days', shortLabel: '31–60 Days' },
    { id: 'DAYS_61_90', label: '61–90 Days', shortLabel: '61–90 Days' },
    { id: 'BEYOND_90', label: 'Beyond 90 Days (> 90d)', shortLabel: 'Beyond 90d' },
  ];

  let rollingLiquidityPaise = currentLiquidPaise;
  const buckets: AnkeCashFlowProjectionBucket[] = [];

  let inflow90Paise = 0;
  let outflow90Paise = 0;
  let liquidityAfter90Paise = currentLiquidPaise;

  for (const def of bucketDefs) {
    const bItems = projectedItems.filter((it) => it.bucket === def.id);
    let billRecP = 0;
    let pdcInP = 0;
    let billPayP = 0;
    let pdcOutP = 0;

    for (const it of bItems) {
      const p = toPaise(it.amount);
      if (it.source === 'BILL_RECEIVABLE') billRecP += p;
      else if (it.source === 'PDC_INFLOW') pdcInP += p;
      else if (it.source === 'BILL_PAYABLE') billPayP += p;
      else if (it.source === 'PDC_OUTFLOW') pdcOutP += p;
    }

    const totalInP = billRecP + pdcInP;
    const totalOutP = billPayP + pdcOutP;
    const netP = totalInP - totalOutP;
    rollingLiquidityPaise += netP;

    if (def.id !== 'BEYOND_90') {
      inflow90Paise += totalInP;
      outflow90Paise += totalOutP;
      liquidityAfter90Paise = rollingLiquidityPaise;
    }

    buckets.push({
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      billReceivables: fromPaise(billRecP),
      pdcInflows: fromPaise(pdcInP),
      totalInflow: fromPaise(totalInP),
      billPayables: fromPaise(billPayP),
      pdcOutflows: fromPaise(pdcOutP),
      totalOutflow: fromPaise(totalOutP),
      netFlow: fromPaise(netP),
      cumulativeProjectedLiquidity: fromPaise(rollingLiquidityPaise),
      itemCount: bItems.length,
      isProjectedDeficit: rollingLiquidityPaise < 0,
    });
  }

  return {
    asOfDate: cleanAsOf,
    fyKey,
    currentLiquidBalance: fromPaise(currentLiquidPaise),
    currentCashBalance: fromPaise(currentCashPaise),
    currentBankBalance: fromPaise(currentBankPaise),
    currentBankOdBalance: fromPaise(currentBankOdPaise),
    buckets,
    coreBuckets: buckets.filter((b) => b.id !== 'BEYOND_90'),
    items: projectedItems,
    totalProjectedInflow90d: fromPaise(inflow90Paise),
    totalProjectedOutflow90d: fromPaise(outflow90Paise),
    projectedLiquidityAfter90d: fromPaise(liquidityAfter90Paise),
    totalUnmaturedPdcInflow: fromPaise(totalPdcInPaise),
    totalUnmaturedPdcOutflow: fromPaise(totalPdcOutPaise),
    totalOpenReceivables: fromPaise(totalOpenReceivablesPaise),
    totalOpenPayables: fromPaise(totalOpenPayablesPaise),
  };
}

// ============================================================================
// 7. Sanitized CSV Export (Rule 15, Rule 26, Rule 91)
// ============================================================================

export function exportCashBankAndFlowCsv(params: {
  mode: 'BOOK' | 'DAILY' | 'CASHFLOW' | 'PROJECTION';
  bookSummary?: AnkeCashAndBankBookSummary;
  dailySummary?: AnkeDailyCashSummaryResult;
  cashFlowStatement?: AnkeMonthlyCashFlowStatement;
  projection?: AnkeCashFlowProjectionResult;
  companyName?: string;
}): AnkeCashBankCsvExportResult {
  const { mode, bookSummary, dailySummary, cashFlowStatement, projection, companyName } = params;
  const slug =
    String(companyName || 'Anke_Company')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'Anke_Company';

  const lines: string[] = [];
  let rowCount = 0;
  let filename = `Anke_${slug}_Cash_Bank_Report.csv`;

  if (mode === 'BOOK' && bookSummary) {
    filename = `Anke_Cash_Bank_Book_${slug}_${bookSummary.fyKey}.csv`;
    lines.push(
      [
        'Group',
        'Ledger Name',
        'Opening Balance',
        'Opening Side',
        'Total Inflow (Dr)',
        'Total Outflow (Cr)',
        'Closing Balance',
        'Closing Side',
        'Negative Cash Days',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const row of bookSummary.allLedgers) {
      rowCount += 1;
      lines.push(
        [
          row.categoryLabel,
          row.ledgerName,
          row.openingBalance.amount.toFixed(2),
          row.openingBalance.side,
          row.totalInflowDr.toFixed(2),
          row.totalOutflowCr.toFixed(2),
          row.closingBalance.amount.toFixed(2),
          row.closingBalance.side,
          String(row.negativeCashDays),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  } else if (mode === 'DAILY' && dailySummary) {
    const ledgerSlug =
      dailySummary.ledger.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Ledger';
    filename = `Anke_Daily_Cash_Bank_Summary_${ledgerSlug}.csv`;
    lines.push(
      [
        'Date',
        'Ledger Name',
        'Opening Balance',
        'Opening Side',
        'Receipts (Inflow)',
        'Payments (Outflow)',
        'Closing Balance',
        'Closing Side',
        'Vouchers',
        'Statutory Threshold & Alerts',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const row of dailySummary.rows) {
      rowCount += 1;
      lines.push(
        [
          row.displayDate,
          row.ledgerName,
          row.openingBalance.amount.toFixed(2),
          row.openingBalance.side,
          row.receiptsInflow.toFixed(2),
          row.paymentsOutflow.toFixed(2),
          row.closingBalance.amount.toFixed(2),
          row.closingBalance.side,
          String(row.voucherCount),
          row.thresholdSummaryText || 'Within Limit',
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  } else if (mode === 'CASHFLOW' && cashFlowStatement) {
    filename = `Anke_Cash_Flow_Statement_${slug}_${cashFlowStatement.fyKey}.csv`;
    lines.push(
      [
        'Month',
        'Opening Liquidity',
        'Cash Inflow',
        'Cash Outflow',
        'Net Cash Flow',
        'Closing Liquidity',
        'Vouchers',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const m of cashFlowStatement.months) {
      rowCount += 1;
      lines.push(
        [
          m.monthLabel,
          m.openingLiquidity.toFixed(2),
          m.cashInflow.toFixed(2),
          m.cashOutflow.toFixed(2),
          m.netCashFlow.toFixed(2),
          m.closingLiquidity.toFixed(2),
          String(m.voucherCount),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  } else if (mode === 'PROJECTION' && projection) {
    filename = `Anke_Cash_Flow_Projection_30_60_90_${slug}.csv`;
    lines.push(
      [
        'Projection Bucket',
        'Source',
        'Due Date',
        'Party Name',
        'Reference No.',
        'Direction',
        'Projected Amount (INR)',
        'Cumulative Bucket Liquidity (INR)',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );

    const bucketMap = new Map(projection.buckets.map((b) => [b.id, b]));
    for (const item of projection.items) {
      rowCount += 1;
      const b = bucketMap.get(item.bucket);
      lines.push(
        [
          b?.shortLabel || item.bucket,
          item.source,
          formatDisplayDate(item.dueDate),
          item.partyName,
          item.referenceNo,
          item.direction,
          item.amount.toFixed(2),
          (b?.cumulativeProjectedLiquidity ?? projection.currentLiquidBalance).toFixed(2),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  }

  return {
    csv: lines.join('\n'),
    rowCount,
    filename,
  };
}

function triggerCsvBrowserDownload(csv: string, filename: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // Headless environment fallback
  }
}

// ============================================================================
// 8. Encrypted Vault Dataset Loader
// ============================================================================

export interface AnkeCashBankLoadedDataset {
  companyId: string;
  fyKey: string;
  fromDate: string;
  toDate: string;
  todayIso: string;
  groups: AnkeAccountGroup[];
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
  openingBillReferences: Record<string, unknown>[];
}

export async function loadCashBankVaultDataset(
  companyId: string,
  options: AnkeCashBankVaultOptions = {}
): Promise<AnkeCashBankLoadedDataset> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const period = resolvePeriodBounds(options);

  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: period.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const vouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as unknown as AnkeVoucherRecord[])
    : [];
  const openingBillReferences: Record<string, unknown>[] = Array.isArray(
    vouchersFile?.billReferences
  )
    ? (vouchersFile.billReferences as Record<string, unknown>[])
    : [];

  return {
    companyId: safeId,
    fyKey: period.fyKey,
    fromDate: period.fromDate,
    toDate: period.toDate,
    todayIso: period.todayIso,
    groups,
    ledgers,
    vouchers,
    openingBillReferences,
  };
}

// ============================================================================
// 9. Pure XSS-Safe HTML Renderers (60-30-10 Matte Ivory, Zero-Pill Discipline)
// ============================================================================

export function renderCashAndBankBookHtml(params: {
  summary: AnkeCashAndBankBookSummary;
  activeLedgerId: string | null;
}): string {
  const { summary, activeLedgerId } = params;

  if (summary.allLedgers.length === 0) {
    return `
      <div class="anke-cbf-table-card">
        <div class="anke-cbf-empty">
          <h3>No Cash or Bank Ledgers Found</h3>
          <p>Create a ledger under Cash-in-Hand, Bank Accounts, or Bank OD A/c to view live Cash &amp; Bank Book balances and daily liquidity.</p>
        </div>
      </div>
    `;
  }

  const bodyRows: string[] = [];

  for (const grp of summary.groups) {
    bodyRows.push(`
      <tr class="anke-cbf-group-row">
        <td>${escapeAnkeHtml(grp.label)} (${grp.ledgers.length})</td>
        <td class="is-num">${escapeAnkeHtml(grp.openingBalance.formatted)}</td>
        <td class="is-num">${escapeAnkeHtml(formatInrPlain(grp.totalInflowDr))}</td>
        <td class="is-num">${escapeAnkeHtml(formatInrPlain(grp.totalOutflowCr))}</td>
        <td class="is-num ${
          grp.category === 'CASH_IN_HAND' && grp.closingBalance.signedAmount < 0
            ? 'anke-cbf-neg-text'
            : ''
        }">${escapeAnkeHtml(grp.closingBalance.formatted)}</td>
        <td>${
          grp.negativeCashDays > 0
            ? `<span class="anke-cbf-warn-text">Negative Cash on ${grp.negativeCashDays} day${
                grp.negativeCashDays === 1 ? '' : 's'
              }</span>`
            : `<span class="anke-cbf-quiet-text">Nominal</span>`
        }</td>
      </tr>
    `);

    if (grp.ledgers.length === 0) {
      bodyRows.push(`
        <tr>
          <td colspan="6" class="anke-cbf-ledger-indent anke-cbf-quiet-text">No ledgers configured under ${escapeAnkeHtml(
            grp.label
          )}.</td>
        </tr>
      `);
      continue;
    }

    for (const row of grp.ledgers) {
      const isSelected = activeLedgerId === row.ledgerId;
      const trClasses = [
        'anke-cbf-data-row',
        isSelected ? 'is-active' : '',
        row.isNegativeCash ? 'is-negative-cash' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const bankSub =
        row.bankAccountNo || row.bankIfsc
          ? `<div class="anke-cbf-quiet-text">${escapeAnkeHtml(
              [row.bankAccountNo ? `A/c ${row.bankAccountNo}` : '', row.bankIfsc || '']
                .filter(Boolean)
                .join(' · ')
            )}</div>`
          : '';

      const alertCell = row.isNegativeCash
        ? `<span class="anke-cbf-warn-text">Negative Cash (${row.negativeCashDays}d${
            row.worstNegativeCashDate
              ? ` · Low ${escapeAnkeHtml(formatDisplayDate(row.worstNegativeCashDate))}`
              : ''
          })</span>`
        : `<span class="anke-cbf-quiet-text">${row.voucherCount} voucher${
            row.voucherCount === 1 ? '' : 's'
          }</span>`;

      bodyRows.push(`
        <tr class="${trClasses}" data-cbf-ledger-id="${escapeAnkeHtml(row.ledgerId)}" tabindex="0">
          <td class="anke-cbf-ledger-indent">
            <div><strong>${escapeAnkeHtml(row.ledgerName)}</strong></div>
            ${bankSub}
          </td>
          <td class="is-num">${escapeAnkeHtml(row.openingBalance.formatted)}</td>
          <td class="is-num">${escapeAnkeHtml(formatInrPlain(row.totalInflowDr))}</td>
          <td class="is-num">${escapeAnkeHtml(formatInrPlain(row.totalOutflowCr))}</td>
          <td class="is-num ${row.isClosingNegativeCash ? 'anke-cbf-neg-text' : ''}">
            ${escapeAnkeHtml(row.closingBalance.formatted)}
          </td>
          <td>${alertCell}</td>
        </tr>
      `);
    }
  }

  return `
    <div class="anke-cbf-kpi-strip">
      <div class="anke-cbf-kpi-card ${summary.totalNegativeCashDays > 0 ? 'is-alert' : ''}">
        <span class="anke-cbf-kpi-label">Cash-in-Hand Closing</span>
        <span class="anke-cbf-kpi-value ${
          summary.totalCashClosing.signedAmount < 0 ? 'is-maroon' : ''
        }">${escapeAnkeHtml(summary.totalCashClosing.formatted)}</span>
        <span class="anke-cbf-kpi-sub">${
          summary.totalNegativeCashDays > 0
            ? `Negative Cash detected on ${summary.totalNegativeCashDays} day(s)`
            : 'No negative cash days in period'
        }</span>
      </div>
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">Bank Accounts Closing</span>
        <span class="anke-cbf-kpi-value">${escapeAnkeHtml(summary.totalBankClosing.formatted)}</span>
        <span class="anke-cbf-kpi-sub">Excluding PDC, Optional &amp; Pending Approval</span>
      </div>
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">Bank OD A/c Balance</span>
        <span class="anke-cbf-kpi-value">${escapeAnkeHtml(summary.totalBankOdClosing.formatted)}</span>
        <span class="anke-cbf-kpi-sub">Overdraft / Cash Credit utilization</span>
      </div>
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">Net Liquid Cash &amp; Bank</span>
        <span class="anke-cbf-kpi-value ${
          summary.netLiquidityClosing.signedAmount < 0 ? 'is-maroon' : ''
        }">${escapeAnkeHtml(summary.netLiquidityClosing.formatted)}</span>
        <span class="anke-cbf-kpi-sub">Inflow ${escapeAnkeHtml(
          formatInrPlain(summary.totalInflowDr)
        )} · Outflow ${escapeAnkeHtml(formatInrPlain(summary.totalOutflowCr))}</span>
      </div>
    </div>

    <div class="anke-cbf-table-card">
      <div class="anke-cbf-table-head">
        <span>Cash &amp; Bank Book (${escapeAnkeHtml(formatDisplayDate(summary.fromDate))} to ${escapeAnkeHtml(
          formatDisplayDate(summary.toDate)
        )})</span>
        <span class="anke-cbf-quiet-text">Press Enter on any ledger for Monthly Summary · F2 Period · Alt+E Export CSV</span>
      </div>
      <div class="anke-cbf-table-wrap">
        <table class="anke-cbf-table">
          <thead>
            <tr>
              <th>Account / Group</th>
              <th class="is-num">Opening Balance</th>
              <th class="is-num">Total Inflow (Dr)</th>
              <th class="is-num">Total Outflow (Cr)</th>
              <th class="is-num">Closing Balance</th>
              <th>Status / Activity</th>
            </tr>
          </thead>
          <tbody>
            ${bodyRows.join('')}
          </tbody>
          <tfoot>
            <tr>
              <td>Grand Total (Net Cash &amp; Bank Liquidity)</td>
              <td class="is-num">${escapeAnkeHtml(summary.netLiquidityOpening.formatted)}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(summary.totalInflowDr))}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(summary.totalOutflowCr))}</td>
              <td class="is-num ${
                summary.netLiquidityClosing.signedAmount < 0 ? 'anke-cbf-neg-text' : ''
              }">${escapeAnkeHtml(summary.netLiquidityClosing.formatted)}</td>
              <td>${
                summary.totalNegativeCashDays > 0
                  ? `<span class="anke-cbf-warn-text">${summary.negativeCashLedgerCount} Negative Cash Ledger(s)</span>`
                  : `<span class="anke-cbf-quiet-text">Reconciled to ₹0.01</span>`
              }</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  `;
}

export function renderCashFlowAndProjectionHtml(params: {
  statement: AnkeMonthlyCashFlowStatement;
  projection: AnkeCashFlowProjectionResult;
  activeMonthKey: string | null;
}): string {
  const { statement, projection, activeMonthKey } = params;

  const bucketCards = projection.coreBuckets
    .map((b) => {
      return `
        <div class="anke-cbf-proj-bucket ${b.isProjectedDeficit ? 'is-deficit' : ''}">
          <div class="anke-cbf-proj-bucket-title">
            <span>${escapeAnkeHtml(b.label)}</span>
            <span class="anke-cbf-quiet-text">${b.itemCount} item${b.itemCount === 1 ? '' : 's'}</span>
          </div>
          <div class="anke-cbf-proj-row">
            <span>Receivables + PDC In</span>
            <strong>${escapeAnkeHtml(formatInrPlain(b.totalInflow))}</strong>
          </div>
          <div class="anke-cbf-proj-row">
            <span>Payables + PDC Out</span>
            <strong>${escapeAnkeHtml(formatInrPlain(b.totalOutflow))}</strong>
          </div>
          <div class="anke-cbf-proj-row">
            <span>Net Bucket Flow</span>
            <strong class="${b.netFlow < 0 ? 'anke-cbf-neg-text' : 'anke-cbf-pos-text'}">
              ${escapeAnkeHtml(formatInrPlain(b.netFlow))}
            </strong>
          </div>
          <div class="anke-cbf-proj-net">
            <span>Projected Liquidity</span>
            <span class="${b.isProjectedDeficit ? 'anke-cbf-neg-text' : ''}">
              ${escapeAnkeHtml(formatInrPlain(b.cumulativeProjectedLiquidity))}
            </span>
          </div>
        </div>
      `;
    })
    .join('');

  const monthRowsHtml = statement.months
    .map((m) => {
      const isSelected = activeMonthKey === m.monthKey;
      return `
        <tr class="anke-cbf-data-row ${isSelected ? 'is-active' : ''}" data-cbf-cf-month="${escapeAnkeHtml(
          m.monthKey
        )}" tabindex="0">
          <td><strong>${escapeAnkeHtml(m.monthLabel)}</strong></td>
          <td class="is-num">${escapeAnkeHtml(formatInrPlain(m.openingLiquidity))}</td>
          <td class="is-num">${escapeAnkeHtml(formatInrPlain(m.cashInflow))}</td>
          <td class="is-num">${escapeAnkeHtml(formatInrPlain(m.cashOutflow))}</td>
          <td class="is-num ${m.netCashFlow < 0 ? 'anke-cbf-neg-text' : 'anke-cbf-pos-text'}">
            ${escapeAnkeHtml(formatInrPlain(m.netCashFlow))}
          </td>
          <td class="is-num ${m.closingLiquidity < 0 ? 'anke-cbf-neg-text' : ''}">
            ${escapeAnkeHtml(formatInrPlain(m.closingLiquidity))}
          </td>
          <td class="is-num">${m.voucherCount}</td>
        </tr>
      `;
    })
    .join('');

  const scheduleRowsHtml =
    projection.items.length === 0
      ? `<tr><td colspan="6" class="anke-cbf-quiet-text" style="text-align:center;padding:18px;">No open Bill-by-Bill receivables/payables or unmatured PDCs found for projection.</td></tr>`
      : projection.items
          .slice(0, 120)
          .map((it) => {
            const sourceLabel =
              it.source === 'BILL_RECEIVABLE'
                ? 'Open Receivable Bill'
                : it.source === 'BILL_PAYABLE'
                ? 'Open Payable Bill'
                : it.source === 'PDC_INFLOW'
                ? 'Unmatured PDC Receipt'
                : 'Unmatured PDC Payment';
            const dueText =
              it.daysFromAsOf < 0
                ? `${Math.abs(it.daysFromAsOf)}d Overdue`
                : it.daysFromAsOf === 0
                ? 'Due Today'
                : `In ${it.daysFromAsOf}d`;

            return `
              <tr>
                <td>${escapeAnkeHtml(formatDisplayDate(it.dueDate))} <span class="anke-cbf-quiet-text">· ${escapeAnkeHtml(
                  dueText
                )}</span></td>
                <td>${escapeAnkeHtml(sourceLabel)}</td>
                <td><strong>${escapeAnkeHtml(it.partyName)}</strong></td>
                <td>${escapeAnkeHtml(it.referenceNo)}</td>
                <td class="is-num">${
                  it.direction === 'INFLOW' ? escapeAnkeHtml(formatInrPlain(it.amount)) : '—'
                }</td>
                <td class="is-num ${it.direction === 'OUTFLOW' ? 'anke-cbf-neg-text' : ''}">${
                  it.direction === 'OUTFLOW' ? escapeAnkeHtml(formatInrPlain(it.amount)) : '—'
                }</td>
              </tr>
            `;
          })
          .join('');

  return `
    <div class="anke-cbf-kpi-strip">
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">Current Liquid Cash &amp; Bank</span>
        <span class="anke-cbf-kpi-value ${
          projection.currentLiquidBalance < 0 ? 'is-maroon' : ''
        }">${escapeAnkeHtml(formatInrPlain(projection.currentLiquidBalance))}</span>
        <span class="anke-cbf-kpi-sub">As of ${escapeAnkeHtml(formatDisplayDate(projection.asOfDate))}</span>
      </div>
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">90-Day Projected Inflows</span>
        <span class="anke-cbf-kpi-value">${escapeAnkeHtml(
          formatInrPlain(projection.totalProjectedInflow90d)
        )}</span>
        <span class="anke-cbf-kpi-sub">Open Receivables ${escapeAnkeHtml(
          formatInrPlain(projection.totalOpenReceivables)
        )} · PDC ${escapeAnkeHtml(formatInrPlain(projection.totalUnmaturedPdcInflow))}</span>
      </div>
      <div class="anke-cbf-kpi-card">
        <span class="anke-cbf-kpi-label">90-Day Projected Outflows</span>
        <span class="anke-cbf-kpi-value">${escapeAnkeHtml(
          formatInrPlain(projection.totalProjectedOutflow90d)
        )}</span>
        <span class="anke-cbf-kpi-sub">Open Payables ${escapeAnkeHtml(
          formatInrPlain(projection.totalOpenPayables)
        )} · PDC ${escapeAnkeHtml(formatInrPlain(projection.totalUnmaturedPdcOutflow))}</span>
      </div>
      <div class="anke-cbf-kpi-card ${projection.projectedLiquidityAfter90d < 0 ? 'is-alert' : ''}">
        <span class="anke-cbf-kpi-label">Projected Liquidity (+90 Days)</span>
        <span class="anke-cbf-kpi-value ${
          projection.projectedLiquidityAfter90d < 0 ? 'is-maroon' : ''
        }">${escapeAnkeHtml(formatInrPlain(projection.projectedLiquidityAfter90d))}</span>
        <span class="anke-cbf-kpi-sub">${
          projection.projectedLiquidityAfter90d < 0
            ? 'Projected Cash Shortfall — Review Payables'
            : 'Positive Projected Working Liquidity'
        }</span>
      </div>
    </div>

    <div class="anke-cbf-proj-grid" aria-label="30 60 90 Day Cash Flow Projection Buckets">
      ${bucketCards}
    </div>

    <div class="anke-cbf-table-card">
      <div class="anke-cbf-table-head">
        <span>Month-Wise Historical Cash Flow Statement (FY ${escapeAnkeHtml(statement.fyKey.replace('_', '-'))})</span>
        <span class="anke-cbf-quiet-text">Excludes internal Cash-Bank Contra transfers · Alt+E Export CSV</span>
      </div>
      <div class="anke-cbf-table-wrap">
        <table class="anke-cbf-table">
          <thead>
            <tr>
              <th>Month</th>
              <th class="is-num">Opening Liquidity</th>
              <th class="is-num">Cash Inflow (Dr)</th>
              <th class="is-num">Cash Outflow (Cr)</th>
              <th class="is-num">Net Cash Flow</th>
              <th class="is-num">Closing Liquidity</th>
              <th class="is-num">Vouchers</th>
            </tr>
          </thead>
          <tbody>
            ${monthRowsHtml}
          </tbody>
          <tfoot>
            <tr>
              <td>Financial Year Total</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(statement.openingLiquidity))}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(statement.totalCashInflow))}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(statement.totalCashOutflow))}</td>
              <td class="is-num ${statement.netCashFlow < 0 ? 'anke-cbf-neg-text' : 'anke-cbf-pos-text'}">
                ${escapeAnkeHtml(formatInrPlain(statement.netCashFlow))}
              </td>
              <td class="is-num ${statement.closingLiquidity < 0 ? 'anke-cbf-neg-text' : ''}">
                ${escapeAnkeHtml(formatInrPlain(statement.closingLiquidity))}
              </td>
              <td class="is-num">${statement.months.reduce((s, m) => s + m.voucherCount, 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>

    <div class="anke-cbf-table-card">
      <div class="anke-cbf-table-head">
        <span>Upcoming Receivables, Payables &amp; Unmatured PDC Schedule</span>
        <span class="anke-cbf-quiet-text">${projection.items.length} scheduled item${
          projection.items.length === 1 ? '' : 's'
        }</span>
      </div>
      <div class="anke-cbf-table-wrap">
        <table class="anke-cbf-table">
          <thead>
            <tr>
              <th>Due Date</th>
              <th>Source</th>
              <th>Party</th>
              <th>Reference</th>
              <th class="is-num">Projected Inflow</th>
              <th class="is-num">Projected Outflow</th>
            </tr>
          </thead>
          <tbody>
            ${scheduleRowsHtml}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ============================================================================
// 10. Interactive Full-Width Workspace Screens (Deliverables 1, 2 & 3)
// ============================================================================

async function mountCashBankWorkspace(
  container: HTMLElement,
  options: OpenCashBankScreenOptions
): Promise<AnkeCashBankScreenHandle> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_00001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  let activeTab: AnkeCashBankWorkspaceTab = options.initialTab ?? 'BOOK';
  let drillLevel: AnkeCashBankDrillLevel = 'SUMMARY';
  let selectedLedgerId: string | null = options.initialLedgerId || null;
  let selectedMonthKey: string | null = null;
  let selectedDayIso: string | null = null;

  let activeRowIdx = 0;
  let onlyNegativeCashDays = false;
  let onlyThresholdAlertDays = false;
  let filterDrawerOpen = false;
  let destroyed = false;

  let currentVaultOpts: AnkeCashBankVaultOptions = { ...options };
  let dataset: AnkeCashBankLoadedDataset = await loadCashBankVaultDataset(
    companyId,
    currentVaultOpts
  );

  let bookSummary: AnkeCashAndBankBookSummary = computeCashAndBankBookSummary({
    ledgers: dataset.ledgers,
    groups: dataset.groups,
    vouchers: dataset.vouchers,
    fromDate: dataset.fromDate,
    toDate: dataset.toDate,
    fyKey: dataset.fyKey,
  });

  if (!selectedLedgerId && bookSummary.allLedgers.length > 0) {
    selectedLedgerId = bookSummary.allLedgers[0].ledgerId;
  }

  let cashFlowStatement = computeMonthlyCashFlowStatement({
    ledgers: dataset.ledgers,
    groups: dataset.groups,
    vouchers: dataset.vouchers,
    fromDate: dataset.fromDate,
    toDate: dataset.toDate,
    fyKey: dataset.fyKey,
  });

  let cashFlowProjection = computeCashFlowProjection({
    ledgers: dataset.ledgers,
    groups: dataset.groups,
    vouchers: dataset.vouchers,
    openingBillReferences: dataset.openingBillReferences,
    asOfDate: options.asOfDate || dataset.todayIso,
    fyKey: dataset.fyKey,
  });

  let currentDailySummary: AnkeDailyCashSummaryResult | null = null;
  let currentMonthlyRows: AnkeCashBankMonthlyRow[] = [];
  let currentDayVouchers: AnkeCashBankDayVoucherRow[] = [];

  let virtualTableHandle: AnkeVirtualTableHandle<AnkeDailyCashSummaryRow> | null = null;
  let fuzzyLedgerHandle: AnkeFuzzySelectionHandle<AnkeCashBankLedgerRow> | null = null;
  let keyboardController: AnkeKeyboardController | null = null;
  let shellHandles: AnkeShellHandles | null = null;

  const sidebarSections: AnkeSidebarSection[] = [
    {
      title: 'Banking & Liquidity',
      items: [
        {
          id: 'cbf-book',
          label: 'Cash & Bank Book',
          shortcut: '1',
          active: activeTab === 'BOOK',
          onClick: () => {
            activeTab = 'BOOK';
            drillLevel = 'SUMMARY';
            activeRowIdx = 0;
            renderWorkspace();
          },
        },
        {
          id: 'cbf-daily',
          label: 'Daily Summary',
          shortcut: '2',
          active: activeTab === 'DAILY',
          onClick: () => {
            activeTab = 'DAILY';
            activeRowIdx = 0;
            renderWorkspace();
          },
        },
        {
          id: 'cbf-cashflow',
          label: 'Cash Flow & Projection',
          shortcut: '3',
          active: activeTab === 'CASHFLOW',
          onClick: () => {
            activeTab = 'CASHFLOW';
            activeRowIdx = 0;
            renderWorkspace();
          },
        },
      ],
    },
    {
      title: 'Actions',
      items: [
        {
          id: 'cbf-filter',
          label: 'Ledger & Date Filter',
          shortcut: 'Ctrl+F',
          onClick: () => toggleFilterDrawer(true),
        },
        {
          id: 'cbf-period',
          label: 'Change Date Range',
          shortcut: 'F2',
          onClick: () => toggleFilterDrawer(true, 'fromDate'),
        },
        {
          id: 'cbf-fy',
          label: 'Switch FY Period',
          shortcut: 'Alt+F2',
          onClick: () => toggleFilterDrawer(true, 'fySelect'),
        },
        {
          id: 'cbf-export',
          label: 'Export CSV',
          shortcut: 'Alt+E',
          onClick: () => exportActiveViewCsv(),
        },
        {
          id: 'cbf-print',
          label: 'Print Report',
          shortcut: 'Ctrl+P',
          onClick: () => {
            if (typeof window !== 'undefined' && typeof window.print === 'function') {
              window.print();
            }
          },
        },
      ],
    },
  ];

  shellHandles = renderAnkeShell({
    container,
    screenBadge: 'CASH & BANK BOOK · CASH FLOW',
    screenTitle: companyName,
    topbarMetaHtml: `<span>FY ${escapeAnkeHtml(dataset.fyKey.replace('_', '-'))}</span><span aria-hidden="true">·</span><span>${escapeAnkeHtml(
      formatDisplayDate(dataset.fromDate)
    )} to ${escapeAnkeHtml(formatDisplayDate(dataset.toDate))}</span>`,
    topbarShortcuts: [
      {
        id: 'cbf-top-f2',
        label: 'Date Range',
        shortcut: 'F2',
        variant: 'topbar',
        onClick: () => toggleFilterDrawer(true, 'fromDate'),
      },
      {
        id: 'cbf-top-altf2',
        label: 'Period',
        shortcut: 'Alt+F2',
        variant: 'topbar',
        onClick: () => toggleFilterDrawer(true, 'fySelect'),
      },
      {
        id: 'cbf-top-filter',
        label: 'Filter Drawer',
        shortcut: 'Ctrl+F',
        variant: 'topbar',
        onClick: () => toggleFilterDrawer(true),
      },
      {
        id: 'cbf-top-csv',
        label: 'Export CSV',
        shortcut: 'Alt+E',
        variant: 'topbar',
        onClick: () => exportActiveViewCsv(),
      },
    ],
    sidebarSections,
    footerActions: [
      {
        id: 'cbf-footer-back',
        label: 'Back (Esc)',
        variant: 'secondary',
        onClick: () => stepBack(),
      },
    ],
  });

  const mainHost: HTMLElement = shellHandles.mainEl ?? container;

  function recomputeAllDerived(): void {
    bookSummary = computeCashAndBankBookSummary({
      ledgers: dataset.ledgers,
      groups: dataset.groups,
      vouchers: dataset.vouchers,
      fromDate: dataset.fromDate,
      toDate: dataset.toDate,
      fyKey: dataset.fyKey,
    });

    if (
      (!selectedLedgerId || !bookSummary.allLedgers.some((r) => r.ledgerId === selectedLedgerId)) &&
      bookSummary.allLedgers.length > 0
    ) {
      selectedLedgerId = bookSummary.allLedgers[0].ledgerId;
    }

    cashFlowStatement = computeMonthlyCashFlowStatement({
      ledgers: dataset.ledgers,
      groups: dataset.groups,
      vouchers: dataset.vouchers,
      fromDate: dataset.fromDate,
      toDate: dataset.toDate,
      fyKey: dataset.fyKey,
    });

    cashFlowProjection = computeCashFlowProjection({
      ledgers: dataset.ledgers,
      groups: dataset.groups,
      vouchers: dataset.vouchers,
      openingBillReferences: dataset.openingBillReferences,
      asOfDate: currentVaultOpts.asOfDate || dataset.todayIso,
      fyKey: dataset.fyKey,
    });
  }

  function getSelectedLedgerAndCategory(): {
    ledger: AnkeLedgerMasterRecord;
    category: AnkeCashBankCategory;
  } | null {
    const classified = getCashAndBankLedgers(dataset.ledgers, dataset.groups);
    if (classified.length === 0) return null;
    const found = classified.find((c) => c.ledger.id === selectedLedgerId);
    return found || classified[0];
  }

  function exportActiveViewCsv(): AnkeCashBankCsvExportResult | null {
    let res: AnkeCashBankCsvExportResult;
    if (activeTab === 'DAILY' && currentDailySummary) {
      res = exportCashBankAndFlowCsv({
        mode: 'DAILY',
        dailySummary: currentDailySummary,
        companyName,
      });
    } else if (activeTab === 'CASHFLOW') {
      res = exportCashBankAndFlowCsv({
        mode: 'PROJECTION',
        projection: cashFlowProjection,
        companyName,
      });
    } else {
      res = exportCashBankAndFlowCsv({
        mode: 'BOOK',
        bookSummary,
        companyName,
      });
    }
    triggerCsvBrowserDownload(res.csv, res.filename);
    if (!currentVaultOpts.silentToast && typeof document !== 'undefined') {
      showToast(
        `Exported ${res.rowCount} row${res.rowCount === 1 ? '' : 's'} to ${res.filename}.`,
        'success',
        2000
      );
    }
    return res;
  }

  function destroyVirtualTable(): void {
    if (virtualTableHandle) {
      virtualTableHandle.destroy();
      virtualTableHandle = null;
    }
  }

  function destroyFuzzyLedger(): void {
    if (fuzzyLedgerHandle) {
      fuzzyLedgerHandle.destroy();
      fuzzyLedgerHandle = null;
    }
  }

  function toggleFilterDrawer(open: boolean, focusTarget?: 'fromDate' | 'fySelect'): void {
    filterDrawerOpen = open;
    const drawer = mainHost.querySelector<HTMLElement>('[data-cbf-filter-drawer]');
    if (!drawer) return;
    drawer.hidden = !open;
    if (open) {
      renderFuzzyLedgerSelector(drawer);
      if (focusTarget === 'fromDate') {
        drawer.querySelector<HTMLInputElement>('[data-cbf-input="fromDate"]')?.focus();
      } else if (focusTarget === 'fySelect') {
        drawer.querySelector<HTMLSelectElement>('[data-cbf-input="fyKey"]')?.focus();
      } else {
        drawer.querySelector<HTMLInputElement>('input')?.focus();
      }
    } else {
      destroyFuzzyLedger();
    }
  }

  function renderFuzzyLedgerSelector(drawer: HTMLElement): void {
    destroyFuzzyLedger();
    const listHost = drawer.querySelector<HTMLElement>('[data-cbf-fuzzy-ledgers]');
    if (!listHost) return;

    fuzzyLedgerHandle = renderFuzzySelectionList<AnkeCashBankLedgerRow>(
      listHost,
      bookSummary.allLedgers,
      {
        title: 'Select Cash / Bank Ledger',
        overlayMode: 'inline',
        getLabel: (r) => r.ledgerName,
        getSubtitle: (r) => `${r.categoryLabel} · ${r.closingBalance.formatted}`,
        searchFields: (r) => [r.ledgerName, r.categoryLabel, r.bankAccountNo || '', r.bankIfsc || ''],
        getContextHint: (r): AnkeFuzzyContextHint => ({
          title: r.ledgerName,
          lines: [
            { label: 'Group', value: r.categoryLabel },
            { label: 'Closing Balance', value: r.closingBalance.formatted },
            {
              label: 'Negative Cash Days',
              value: r.negativeCashDays > 0 ? `${r.negativeCashDays} day(s)` : 'None',
            },
          ],
        }),
        onSelect: (picked) => {
          selectedLedgerId = picked.ledgerId;
          if (activeTab === 'BOOK' && drillLevel === 'SUMMARY') {
            drillLevel = 'MONTHLY';
          }
          activeRowIdx = 0;
          toggleFilterDrawer(false);
          renderWorkspace();
        },
        onClose: () => {
          toggleFilterDrawer(false);
        },
      }
    );
  }

  function buildDrillContentHtml(): string {
    const selectedPair = getSelectedLedgerAndCategory();
    if (!selectedPair) {
      return renderCashAndBankBookHtml({ summary: bookSummary, activeLedgerId: null });
    }

    if (drillLevel === 'SUMMARY') {
      const activeId =
        bookSummary.allLedgers[activeRowIdx]?.ledgerId || selectedLedgerId || null;
      return renderCashAndBankBookHtml({ summary: bookSummary, activeLedgerId: activeId });
    }

    if (drillLevel === 'MONTHLY') {
      currentMonthlyRows = computeCashBankMonthlyBreakdown({
        ledger: selectedPair.ledger,
        category: selectedPair.category,
        vouchers: dataset.vouchers,
        fromDate: dataset.fromDate,
        toDate: dataset.toDate,
      });

      const rowsHtml = currentMonthlyRows
        .map((m, idx) => {
          const cls = [
            'anke-cbf-data-row',
            idx === activeRowIdx ? 'is-active' : '',
            m.isNegativeCash ? 'is-negative-cash' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <tr class="${cls}" data-cbf-month-idx="${idx}" data-cbf-month-key="${escapeAnkeHtml(
              m.monthKey
            )}" tabindex="0">
              <td><strong>${escapeAnkeHtml(m.monthLabel)}</strong></td>
              <td class="is-num">${escapeAnkeHtml(m.openingBalance.formatted)}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(m.totalInflowDr))}</td>
              <td class="is-num">${escapeAnkeHtml(formatInrPlain(m.totalOutflowCr))}</td>
              <td class="is-num ${m.isNegativeCash ? 'anke-cbf-neg-text' : ''}">
                ${escapeAnkeHtml(m.closingBalance.formatted)}
              </td>
              <td>${
                m.negativeCashDays > 0
                  ? `<span class="anke-cbf-warn-text">Negative Cash (${m.negativeCashDays}d)</span>`
                  : `<span class="anke-cbf-quiet-text">${m.voucherCount} voucher${
                      m.voucherCount === 1 ? '' : 's'
                    }</span>`
              }</td>
            </tr>
          `;
        })
        .join('');

      return `
        <div class="anke-cbf-breadcrumb">
          <div class="anke-cbf-crumb-trail">
            <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="SUMMARY">Cash &amp; Bank Book</button>
            <span aria-hidden="true">/</span>
            <span class="anke-cbf-crumb-current">${escapeAnkeHtml(
              selectedPair.ledger.name
            )} — Monthly Summary</span>
          </div>
          <span class="anke-cbf-quiet-text">Enter → Daily Breakup · Esc → Back to Summary</span>
        </div>
        <div class="anke-cbf-table-card">
          <div class="anke-cbf-table-wrap">
            <table class="anke-cbf-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th class="is-num">Opening Balance</th>
                  <th class="is-num">Inflow (Dr)</th>
                  <th class="is-num">Outflow (Cr)</th>
                  <th class="is-num">Closing Balance</th>
                  <th>Activity / Alerts</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (drillLevel === 'DAILY') {
      const mRow = currentMonthlyRows.find((m) => m.monthKey === selectedMonthKey);
      const fromD = mRow?.fromDate || dataset.fromDate;
      const toD = mRow?.toDate || dataset.toDate;
      currentDailySummary = computeDailyCashBankSummary({
        ledger: selectedPair.ledger,
        category: selectedPair.category,
        ledgers: dataset.ledgers,
        groups: dataset.groups,
        vouchers: dataset.vouchers,
        fromDate: fromD,
        toDate: toD,
      });

      const rowsHtml =
        currentDailySummary.rows.length === 0
          ? `<tr><td colspan="6" class="anke-cbf-quiet-text" style="text-align:center;padding:20px;">No transactions recorded in ${escapeAnkeHtml(
              mRow?.monthLabel || 'selected period'
            )}.</td></tr>`
          : currentDailySummary.rows
              .map((d, idx) => {
                const cls = [
                  'anke-cbf-data-row',
                  idx === activeRowIdx ? 'is-active' : '',
                  d.isNegativeCash ? 'is-negative-cash' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return `
                  <tr class="${cls}" data-cbf-day-idx="${idx}" data-cbf-day-iso="${escapeAnkeHtml(
                    d.date
                  )}" tabindex="0">
                    <td><strong>${escapeAnkeHtml(d.displayDate)}</strong></td>
                    <td class="is-num">${escapeAnkeHtml(d.openingBalance.formatted)}</td>
                    <td class="is-num">${escapeAnkeHtml(formatInrPlain(d.receiptsInflow))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatInrPlain(d.paymentsOutflow))}</td>
                    <td class="is-num ${d.isNegativeCash ? 'anke-cbf-neg-text' : ''}">
                      ${escapeAnkeHtml(d.closingBalance.formatted)}
                    </td>
                    <td>${
                      d.thresholdSummaryText
                        ? `<span class="anke-cbf-warn-text">${escapeAnkeHtml(
                            d.thresholdSummaryText
                          )}</span>`
                        : `<span class="anke-cbf-quiet-text">${d.voucherCount} voucher${
                            d.voucherCount === 1 ? '' : 's'
                          }</span>`
                    }</td>
                  </tr>
                `;
              })
              .join('');

      return `
        <div class="anke-cbf-breadcrumb">
          <div class="anke-cbf-crumb-trail">
            <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="SUMMARY">Cash &amp; Bank Book</button>
            <span aria-hidden="true">/</span>
            <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="MONTHLY">${escapeAnkeHtml(
              selectedPair.ledger.name
            )}</button>
            <span aria-hidden="true">/</span>
            <span class="anke-cbf-crumb-current">${escapeAnkeHtml(
              mRow?.monthLabel || selectedMonthKey || 'Daily Breakup'
            )}</span>
          </div>
          <span class="anke-cbf-quiet-text">Enter → Day Vouchers · Esc → Monthly Summary</span>
        </div>
        <div class="anke-cbf-table-card">
          <div class="anke-cbf-table-wrap">
            <table class="anke-cbf-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th class="is-num">Opening Balance</th>
                  <th class="is-num">Receipts (Inflow)</th>
                  <th class="is-num">Payments (Outflow)</th>
                  <th class="is-num">Closing Balance</th>
                  <th>Cash Limits &amp; Alerts</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    // Layer 4: VOUCHERS for selected day
    const dayRes = computeCashBankDayVouchers({
      ledger: selectedPair.ledger,
      category: selectedPair.category,
      ledgers: dataset.ledgers,
      vouchers: dataset.vouchers,
      targetDate: selectedDayIso || dataset.toDate,
    });
    currentDayVouchers = dayRes.rows;

    const vRowsHtml =
      dayRes.rows.length === 0
        ? `<tr><td colspan="6" class="anke-cbf-quiet-text" style="text-align:center;padding:20px;">No vouchers posted on ${escapeAnkeHtml(
            formatDisplayDate(selectedDayIso || '')
          )}.</td></tr>`
        : dayRes.rows
            .map((vr, idx) => {
              const cls = [
                'anke-cbf-data-row',
                idx === activeRowIdx ? 'is-active' : '',
                vr.isNegativeCash ? 'is-negative-cash' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return `
                <tr class="${cls}" data-cbf-voucher-idx="${idx}" data-cbf-voucher-id="${escapeAnkeHtml(
                  vr.voucherId
                )}" data-cbf-voucher-type="${escapeAnkeHtml(vr.voucherType)}" tabindex="0">
                  <td><strong>${escapeAnkeHtml(vr.voucherNo)}</strong></td>
                  <td>${escapeAnkeHtml(vr.voucherType)}</td>
                  <td>
                    <div>${escapeAnkeHtml(vr.particulars)}</div>
                    ${
                      vr.narration
                        ? `<div class="anke-cbf-quiet-text">${escapeAnkeHtml(vr.narration)}</div>`
                        : ''
                    }
                  </td>
                  <td class="is-num">${
                    vr.inflowDr > 0 ? escapeAnkeHtml(formatInrPlain(vr.inflowDr)) : '—'
                  }</td>
                  <td class="is-num">${
                    vr.outflowCr > 0 ? escapeAnkeHtml(formatInrPlain(vr.outflowCr)) : '—'
                  }</td>
                  <td class="is-num ${vr.isNegativeCash ? 'anke-cbf-neg-text' : ''}">
                    ${escapeAnkeHtml(vr.runningClosing.formatted)}
                  </td>
                </tr>
              `;
            })
            .join('');

    return `
      <div class="anke-cbf-breadcrumb">
        <div class="anke-cbf-crumb-trail">
          <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="SUMMARY">Cash &amp; Bank Book</button>
          <span aria-hidden="true">/</span>
          <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="MONTHLY">${escapeAnkeHtml(
            selectedPair.ledger.name
          )}</button>
          <span aria-hidden="true">/</span>
          <button type="button" class="anke-cbf-crumb-btn" data-cbf-crumb="DAILY">Daily Breakup</button>
          <span aria-hidden="true">/</span>
          <span class="anke-cbf-crumb-current">${escapeAnkeHtml(
            formatDisplayDate(selectedDayIso || '')
          )} Vouchers</span>
        </div>
        <span class="anke-cbf-quiet-text">Enter → Alter Voucher · Esc → Daily Breakup</span>
      </div>
      <div class="anke-cbf-table-card">
        <div class="anke-cbf-table-head">
          <span>Vouchers on ${escapeAnkeHtml(formatDisplayDate(selectedDayIso || ''))} · Opening ${escapeAnkeHtml(
            dayRes.openingBalance.formatted
          )}</span>
          <span>Closing ${escapeAnkeHtml(dayRes.closingBalance.formatted)}</span>
        </div>
        <div class="anke-cbf-table-wrap">
          <table class="anke-cbf-table">
            <thead>
              <tr>
                <th>Voucher No.</th>
                <th>Type</th>
                <th>Particulars / Narration</th>
                <th class="is-num">Inflow (Dr)</th>
                <th class="is-num">Outflow (Cr)</th>
                <th class="is-num">Running Balance</th>
              </tr>
            </thead>
            <tbody>${vRowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderDailySummaryViewShell(): string {
    const selectedPair = getSelectedLedgerAndCategory();
    if (!selectedPair) {
      return `
        <div class="anke-cbf-table-card">
          <div class="anke-cbf-empty">
            <h3>No Cash or Bank Ledger Available</h3>
            <p>Create a Cash-in-Hand or Bank Account ledger to monitor daily cash summary and statutory cash limits.</p>
          </div>
        </div>
      `;
    }

    currentDailySummary = computeDailyCashBankSummary({
      ledger: selectedPair.ledger,
      category: selectedPair.category,
      ledgers: dataset.ledgers,
      groups: dataset.groups,
      vouchers: dataset.vouchers,
      fromDate: dataset.fromDate,
      toDate: dataset.toDate,
    });

    return `
      <div class="anke-cbf-kpi-strip">
        <div class="anke-cbf-kpi-card">
          <span class="anke-cbf-kpi-label">Selected Ledger</span>
          <span class="anke-cbf-kpi-value" style="font-size:15px;">${escapeAnkeHtml(
            selectedPair.ledger.name
          )}</span>
          <span class="anke-cbf-kpi-sub">${escapeAnkeHtml(
            ANKE_CASH_BANK_CATEGORY_LABELS[selectedPair.category]
          )} · Opening ${escapeAnkeHtml(currentDailySummary.openingBalance.formatted)}</span>
        </div>
        <div class="anke-cbf-kpi-card">
          <span class="anke-cbf-kpi-label">Period Receipts / Payments</span>
          <span class="anke-cbf-kpi-value" style="font-size:15px;">${escapeAnkeHtml(
            formatInrPlain(currentDailySummary.totalReceiptsInflow)
          )}</span>
          <span class="anke-cbf-kpi-sub">Outflow ${escapeAnkeHtml(
            formatInrPlain(currentDailySummary.totalPaymentsOutflow)
          )} · Closing ${escapeAnkeHtml(currentDailySummary.closingBalance.formatted)}</span>
        </div>
        <div class="anke-cbf-kpi-card ${
          currentDailySummary.section40A3BreachDayCount > 0 ? 'is-alert' : ''
        }">
          <span class="anke-cbf-kpi-label">Section 40A(3) Alerts (&gt; ₹10,000)</span>
          <span class="anke-cbf-kpi-value ${
            currentDailySummary.section40A3BreachDayCount > 0 ? 'is-maroon' : ''
          }">${currentDailySummary.section40A3BreachDayCount} day${
            currentDailySummary.section40A3BreachDayCount === 1 ? '' : 's'
          }</span>
          <span class="anke-cbf-kpi-sub">Single-day party cash payments above ₹10,000</span>
        </div>
        <div class="anke-cbf-kpi-card ${
          currentDailySummary.section269StBreachDayCount > 0 ||
          currentDailySummary.negativeCashDayCount > 0
            ? 'is-alert'
            : ''
        }">
          <span class="anke-cbf-kpi-label">Sec 269ST / Negative Cash Days</span>
          <span class="anke-cbf-kpi-value ${
            currentDailySummary.section269StBreachDayCount > 0 ||
            currentDailySummary.negativeCashDayCount > 0
              ? 'is-maroon'
              : ''
          }">${currentDailySummary.section269StBreachDayCount} / ${
            currentDailySummary.negativeCashDayCount
          }</span>
          <span class="anke-cbf-kpi-sub">Receipts ≥ ₹2,00,000 · Credit Cash Days</span>
        </div>
      </div>

      <div class="anke-cbf-table-card">
        <div class="anke-cbf-table-head">
          <span>Daily Cash &amp; Bank Summary — ${escapeAnkeHtml(selectedPair.ledger.name)}</span>
          <span class="anke-cbf-quiet-text">Virtual-Scrolled · Ctrl+F Switch Ledger / Filter · Enter Open Day Vouchers</span>
        </div>
        <div class="anke-cbf-virtual-host" data-cbf-daily-virtual></div>
      </div>
    `;
  }

  function mountDailyVirtualTable(): void {
    destroyVirtualTable();
    if (activeTab !== 'DAILY' || !currentDailySummary) return;
    const host = mainHost.querySelector<HTMLElement>('[data-cbf-daily-virtual]');
    if (!host) return;

    const filteredRows = currentDailySummary.rows.filter((r) => {
      if (onlyNegativeCashDays && !r.isNegativeCash) return false;
      if (
        onlyThresholdAlertDays &&
        r.section40A3Alerts.length === 0 &&
        r.section269StAlerts.length === 0
      ) {
        return false;
      }
      return true;
    });

    const columns: AnkeVirtualColumn<AnkeDailyCashSummaryRow>[] = [
      {
        key: 'date',
        label: 'Date',
        renderCell: (row) => `<strong>${escapeAnkeHtml(row.displayDate)}</strong>`,
      },
      {
        key: 'opening',
        label: 'Opening Balance',
        align: 'right',
        numeric: true,
        renderCell: (row) => escapeAnkeHtml(row.openingBalance.formatted),
      },
      {
        key: 'inflow',
        label: 'Receipts (Inflow)',
        align: 'right',
        numeric: true,
        renderCell: (row) => escapeAnkeHtml(formatInrPlain(row.receiptsInflow)),
      },
      {
        key: 'outflow',
        label: 'Payments (Outflow)',
        align: 'right',
        numeric: true,
        renderCell: (row) => escapeAnkeHtml(formatInrPlain(row.paymentsOutflow)),
      },
      {
        key: 'closing',
        label: 'Closing Balance',
        align: 'right',
        numeric: true,
        renderCell: (row) =>
          `<span class="${row.isNegativeCash ? 'anke-cbf-neg-text' : ''}">${escapeAnkeHtml(
            row.closingBalance.formatted
          )}</span>`,
      },
      {
        key: 'thresholds',
        label: 'Statutory Cash Limits & Alerts',
        renderCell: (row) =>
          row.thresholdSummaryText
            ? `<span class="anke-cbf-warn-text">${escapeAnkeHtml(row.thresholdSummaryText)}</span>`
            : `<span class="anke-cbf-quiet-text">Within Limit · ${row.voucherCount} voucher${
                row.voucherCount === 1 ? '' : 's'
              }</span>`,
      },
    ];

    virtualTableHandle = createVirtualScrollTable<AnkeDailyCashSummaryRow>(host, {
      items: filteredRows,
      columns,
      rowHeight: 40,
      viewportHeight: 420,
      ariaLabel: 'Anke Cloud OS Daily Cash and Bank Summary',
      emptyTitle: 'No Matching Daily Entries',
      emptySubtitle:
        onlyNegativeCashDays || onlyThresholdAlertDays
          ? 'No days match the active negative cash or statutory threshold filters.'
          : 'No Cash or Bank transactions found in the selected date range.',
      onSelectRow: (row) => {
        selectedDayIso = row.date;
        selectedMonthKey = getMonthKeyFromIso(row.date);
        activeTab = 'BOOK';
        drillLevel = 'VOUCHERS';
        activeRowIdx = 0;
        renderWorkspace();
      },
      onEscape: () => stepBack(),
    });
  }

  function renderWorkspace(): void {
    if (destroyed) return;
    destroyVirtualTable();
    destroyFuzzyLedger();

    const fyOptions = [
      dataset.fyKey,
      '2026_27',
      '2025_26',
      '2024_25',
      '2023_24',
    ].filter((v, i, arr) => arr.indexOf(v) === i);

    let mainBodyHtml = '';
    if (activeTab === 'BOOK') {
      mainBodyHtml = buildDrillContentHtml();
    } else if (activeTab === 'DAILY') {
      mainBodyHtml = renderDailySummaryViewShell();
    } else {
      const activeMonth = cashFlowStatement.months[activeRowIdx]?.monthKey || null;
      mainBodyHtml = renderCashFlowAndProjectionHtml({
        statement: cashFlowStatement,
        projection: cashFlowProjection,
        activeMonthKey: activeMonth,
      });
    }

    mainHost.innerHTML = `
      <div class="anke-cbf-wrap">
        <div class="anke-cbf-toolbar">
          <div class="anke-cbf-title-block">
            <h2 class="anke-cbf-title">Cash &amp; Bank Book, Daily Summary &amp; Cash Flow Projection</h2>
            <div class="anke-cbf-meta">
              <span>FY ${escapeAnkeHtml(dataset.fyKey.replace('_', '-'))}</span>
              <span aria-hidden="true">·</span>
              <span>${escapeAnkeHtml(formatDisplayDate(dataset.fromDate))} to ${escapeAnkeHtml(
                formatDisplayDate(dataset.toDate)
              )}</span>
              <span aria-hidden="true">·</span>
              <span>${bookSummary.allLedgers.length} Liquid Account${
                bookSummary.allLedgers.length === 1 ? '' : 's'
              }</span>
            </div>
          </div>

          <div class="anke-cbf-tabs" role="tablist" aria-label="Cash and Bank Views">
            <button type="button" role="tab" class="anke-cbf-tab ${
              activeTab === 'BOOK' ? 'is-active' : ''
            }" data-cbf-tab="BOOK">Cash &amp; Bank Book</button>
            <button type="button" role="tab" class="anke-cbf-tab ${
              activeTab === 'DAILY' ? 'is-active' : ''
            }" data-cbf-tab="DAILY">Daily Summary</button>
            <button type="button" role="tab" class="anke-cbf-tab ${
              activeTab === 'CASHFLOW' ? 'is-active' : ''
            }" data-cbf-tab="CASHFLOW">Cash Flow &amp; Projection</button>
          </div>

          <div class="anke-cbf-actions">
            <button type="button" class="anke-btn anke-btn-secondary" data-cbf-action="open-filter">Filter / Ledger (Ctrl+F)</button>
            <button type="button" class="anke-btn anke-btn-primary" data-cbf-action="export-csv">Export CSV (Alt+E)</button>
          </div>
        </div>

        ${mainBodyHtml}

        <aside class="anke-cbf-filter-drawer" data-cbf-filter-drawer ${
          filterDrawerOpen ? '' : 'hidden'
        } aria-label="Ledger and Date Filter Drawer">
          <div class="anke-cbf-filter-head">
            <span>Ledger &amp; Period Filter</span>
            <button type="button" class="anke-btn anke-btn-secondary" style="padding:3px 8px;font-size:11px;" data-cbf-action="close-filter">Esc</button>
          </div>
          <div class="anke-cbf-filter-body">
            <div class="anke-cbf-field">
              <label for="anke-cbf-fy-select">Financial Year (Alt+F2)</label>
              <select id="anke-cbf-fy-select" data-cbf-input="fyKey">
                ${fyOptions
                  .map(
                    (fy) =>
                      `<option value="${escapeAnkeHtml(fy)}" ${
                        fy === dataset.fyKey ? 'selected' : ''
                      }>FY ${escapeAnkeHtml(fy.replace('_', '-'))}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="anke-cbf-date-grid">
              <div class="anke-cbf-field">
                <label for="anke-cbf-from">From Date (F2)</label>
                <input id="anke-cbf-from" type="date" data-cbf-input="fromDate" value="${escapeAnkeHtml(
                  dataset.fromDate
                )}" />
              </div>
              <div class="anke-cbf-field">
                <label for="anke-cbf-to">To Date</label>
                <input id="anke-cbf-to" type="date" data-cbf-input="toDate" value="${escapeAnkeHtml(
                  dataset.toDate
                )}" />
              </div>
            </div>
            <label class="anke-cbf-check-row">
              <input type="checkbox" data-cbf-check="negCash" ${
                onlyNegativeCashDays ? 'checked' : ''
              } />
              <span>Only Negative Cash Days (Rule 15)</span>
            </label>
            <label class="anke-cbf-check-row">
              <input type="checkbox" data-cbf-check="thresholds" ${
                onlyThresholdAlertDays ? 'checked' : ''
              } />
              <span>Only Sec 40A(3) / 269ST Alert Days</span>
            </label>
            <button type="button" class="anke-btn anke-btn-primary" data-cbf-action="apply-period">Apply Date &amp; Period</button>
            <div data-cbf-fuzzy-ledgers style="min-height:240px;"></div>
          </div>
        </aside>
      </div>
    `;

    bindWorkspaceEvents();
    mountDailyVirtualTable();
    if (filterDrawerOpen) {
      const drawer = mainHost.querySelector<HTMLElement>('[data-cbf-filter-drawer]');
      if (drawer) renderFuzzyLedgerSelector(drawer);
    }
  }

  function stepBack(): void {
    if (filterDrawerOpen) {
      toggleFilterDrawer(false);
      return;
    }
    if (activeTab === 'BOOK') {
      if (drillLevel === 'VOUCHERS') {
        drillLevel = 'DAILY';
        activeRowIdx = 0;
        renderWorkspace();
        return;
      }
      if (drillLevel === 'DAILY') {
        drillLevel = 'MONTHLY';
        activeRowIdx = 0;
        renderWorkspace();
        return;
      }
      if (drillLevel === 'MONTHLY') {
        drillLevel = 'SUMMARY';
        activeRowIdx = 0;
        renderWorkspace();
        return;
      }
    }
    options.onEscape?.();
  }

  function drillIntoActiveRow(): void {
    if (activeTab !== 'BOOK') return;

    if (drillLevel === 'SUMMARY') {
      const target = bookSummary.allLedgers[activeRowIdx];
      if (!target) return;
      selectedLedgerId = target.ledgerId;
      drillLevel = 'MONTHLY';
      activeRowIdx = 0;
      renderWorkspace();
      return;
    }

    if (drillLevel === 'MONTHLY') {
      const target = currentMonthlyRows[activeRowIdx];
      if (!target) return;
      selectedMonthKey = target.monthKey;
      drillLevel = 'DAILY';
      activeRowIdx = 0;
      renderWorkspace();
      return;
    }

    if (drillLevel === 'DAILY') {
      const target = currentDailySummary?.rows[activeRowIdx];
      if (!target) return;
      selectedDayIso = target.date;
      drillLevel = 'VOUCHERS';
      activeRowIdx = 0;
      renderWorkspace();
      return;
    }

    if (drillLevel === 'VOUCHERS') {
      const target = currentDayVouchers[activeRowIdx];
      if (!target) return;
      options.onOpenVoucher?.(target.voucherId, target.voucherType);
    }
  }

  function getActiveRowCount(): number {
    if (activeTab === 'BOOK') {
      if (drillLevel === 'SUMMARY') return bookSummary.allLedgers.length;
      if (drillLevel === 'MONTHLY') return currentMonthlyRows.length;
      if (drillLevel === 'DAILY') return currentDailySummary?.rows.length || 0;
      if (drillLevel === 'VOUCHERS') return currentDayVouchers.length;
    }
    if (activeTab === 'CASHFLOW') {
      return cashFlowStatement.months.length;
    }
    return 0;
  }

  function bindWorkspaceEvents(): void {
    mainHost.querySelectorAll<HTMLButtonElement>('[data-cbf-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.cbfTab as AnkeCashBankWorkspaceTab;
        if (nextTab) {
          activeTab = nextTab;
          if (nextTab === 'BOOK') drillLevel = 'SUMMARY';
          activeRowIdx = 0;
          renderWorkspace();
        }
      });
    });

    mainHost.querySelectorAll<HTMLButtonElement>('[data-cbf-crumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = btn.dataset.cbfCrumb as AnkeCashBankDrillLevel;
        if (lvl) {
          drillLevel = lvl;
          activeRowIdx = 0;
          renderWorkspace();
        }
      });
    });

    mainHost
      .querySelector<HTMLButtonElement>('[data-cbf-action="open-filter"]')
      ?.addEventListener('click', () => toggleFilterDrawer(true));
    mainHost
      .querySelector<HTMLButtonElement>('[data-cbf-action="close-filter"]')
      ?.addEventListener('click', () => toggleFilterDrawer(false));
    mainHost
      .querySelector<HTMLButtonElement>('[data-cbf-action="export-csv"]')
      ?.addEventListener('click', () => exportActiveViewCsv());

    mainHost
      .querySelector<HTMLInputElement>('[data-cbf-check="negCash"]')
      ?.addEventListener('change', (ev) => {
        onlyNegativeCashDays = (ev.target as HTMLInputElement).checked;
        if (activeTab === 'DAILY') mountDailyVirtualTable();
      });

    mainHost
      .querySelector<HTMLInputElement>('[data-cbf-check="thresholds"]')
      ?.addEventListener('change', (ev) => {
        onlyThresholdAlertDays = (ev.target as HTMLInputElement).checked;
        if (activeTab === 'DAILY') mountDailyVirtualTable();
      });

    mainHost
      .querySelector<HTMLButtonElement>('[data-cbf-action="apply-period"]')
      ?.addEventListener('click', async () => {
        const fyEl = mainHost.querySelector<HTMLSelectElement>('[data-cbf-input="fyKey"]');
        const fromEl = mainHost.querySelector<HTMLInputElement>('[data-cbf-input="fromDate"]');
        const toEl = mainHost.querySelector<HTMLInputElement>('[data-cbf-input="toDate"]');
        const nextFy = fyEl?.value || dataset.fyKey;
        const fyChanged = nextFy !== dataset.fyKey;
        const fyStart = `${nextFy.slice(0, 4)}-04-01`;
        const fyEnd = `${Number(nextFy.slice(0, 4)) + 1}-03-31`;
        await reloadPeriod(
          fyChanged ? fyStart : fromEl?.value || dataset.fromDate,
          fyChanged ? fyEnd : toEl?.value || dataset.toDate,
          nextFy
        );
        toggleFilterDrawer(false);
      });

    // Row click / double-click drill-down bindings
    mainHost.querySelectorAll<HTMLTableRowElement>('[data-cbf-ledger-id]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const lid = tr.dataset.cbfLedgerId || '';
        const idx = bookSummary.allLedgers.findIndex((r) => r.ledgerId === lid);
        if (idx >= 0) {
          activeRowIdx = idx;
          selectedLedgerId = lid;
          drillLevel = 'MONTHLY';
          activeRowIdx = 0;
          renderWorkspace();
        }
      });
    });

    mainHost.querySelectorAll<HTMLTableRowElement>('[data-cbf-month-key]').forEach((tr) => {
      tr.addEventListener('click', () => {
        selectedMonthKey = tr.dataset.cbfMonthKey || null;
        drillLevel = 'DAILY';
        activeRowIdx = 0;
        renderWorkspace();
      });
    });

    mainHost.querySelectorAll<HTMLTableRowElement>('[data-cbf-day-iso]').forEach((tr) => {
      tr.addEventListener('click', () => {
        selectedDayIso = tr.dataset.cbfDayIso || null;
        drillLevel = 'VOUCHERS';
        activeRowIdx = 0;
        renderWorkspace();
      });
    });

    mainHost.querySelectorAll<HTMLTableRowElement>('[data-cbf-voucher-id]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const vid = tr.dataset.cbfVoucherId || '';
        const vtype = tr.dataset.cbfVoucherType || '';
        if (vid) options.onOpenVoucher?.(vid, vtype);
      });
    });
  }

  async function reloadPeriod(fromDate: string, toDate: string, fyKey?: string): Promise<void> {
    currentVaultOpts = {
      ...currentVaultOpts,
      fromDate,
      toDate,
      fyKey: fyKey || currentVaultOpts.fyKey,
    };
    dataset = await loadCashBankVaultDataset(companyId, currentVaultOpts);
    recomputeAllDerived();
    activeRowIdx = 0;
    renderWorkspace();
  }

  const handleGlobalKeydown = (ev: KeyboardEvent): void => {
    if (destroyed) return;
    if (ev.key === 'F2' && ev.altKey) {
      ev.preventDefault();
      toggleFilterDrawer(true, 'fySelect');
      return;
    }
    if (ev.key === 'F2' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      toggleFilterDrawer(true, 'fromDate');
      return;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'f') {
      ev.preventDefault();
      toggleFilterDrawer(!filterDrawerOpen);
      return;
    }
    if (ev.altKey && ev.key.toLowerCase() === 'e') {
      ev.preventDefault();
      exportActiveViewCsv();
      return;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
      return;
    }

    if (filterDrawerOpen) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        toggleFilterDrawer(false);
      }
      return;
    }

    const rowCount = getActiveRowCount();
    if (ev.key === 'ArrowDown' && rowCount > 0) {
      ev.preventDefault();
      activeRowIdx = Math.min(rowCount - 1, activeRowIdx + 1);
      renderWorkspace();
      return;
    }
    if (ev.key === 'ArrowUp' && rowCount > 0) {
      ev.preventDefault();
      activeRowIdx = Math.max(0, activeRowIdx - 1);
      renderWorkspace();
      return;
    }
    if (ev.key === 'Enter' && activeTab === 'BOOK') {
      ev.preventDefault();
      drillIntoActiveRow();
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      stepBack();
    }
  };

  if (typeof document !== 'undefined') {
    keyboardController = attachUniversalAnkeKeyboard(container, {
      screenName: 'Cash & Bank Book & Cash Flow Projection',
      companyId,
      isLeftDrawerOpen: () => filterDrawerOpen && Boolean(fuzzyLedgerHandle),
      moveDrawerHighlight: (delta) => {
        if (!fuzzyLedgerHandle) return false;
        fuzzyLedgerHandle.moveHighlight(delta);
        return true;
      },
      selectDrawerHighlight: () => {
        if (!fuzzyLedgerHandle) return false;
        fuzzyLedgerHandle.selectActive();
        return true;
      },
      onEscape: () => stepBack(),
      onPrint: () => {
        if (typeof window !== 'undefined' && typeof window.print === 'function') {
          window.print();
        }
      },
      getCurrentIsoDate: () => dataset.toDate,
      getFyStart: () => dataset.fyKey,
    });
    document.addEventListener('keydown', handleGlobalKeydown);
  }

  renderWorkspace();

  return {
    refresh: async () => {
      dataset = await loadCashBankVaultDataset(companyId, currentVaultOpts);
      recomputeAllDerived();
      renderWorkspace();
    },
    setTab: (tab) => {
      activeTab = tab;
      if (tab === 'BOOK') drillLevel = 'SUMMARY';
      activeRowIdx = 0;
      renderWorkspace();
    },
    setPeriod: async (fromDate, toDate, fyKey) => {
      await reloadPeriod(fromDate, toDate, fyKey);
    },
    selectLedgerForDaily: (ledgerId) => {
      selectedLedgerId = ledgerId;
      activeTab = 'DAILY';
      activeRowIdx = 0;
      renderWorkspace();
    },
    exportCurrentCsv: () => exportActiveViewCsv(),
    destroy: () => {
      destroyed = true;
      destroyVirtualTable();
      destroyFuzzyLedger();
      keyboardController?.destroy();
      keyboardController = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', handleGlobalKeydown);
      }
      shellHandles = null;
    },
  };
}

/**
 * Opens the full-width **Cash & Bank Book** with 4-level keyboard drill-down
 * (`Account Summary -> Monthly Summary -> Daily Breakup -> Voucher Alteration`).
 */
export async function openCashAndBankBookScreen(
  container: HTMLElement,
  options: OpenCashBankScreenOptions = {}
): Promise<AnkeCashBankScreenHandle> {
  return mountCashBankWorkspace(container, { ...options, initialTab: 'BOOK' });
}

/**
 * Opens the virtual-scrolled **Daily Cash & Bank Summary** view with
 * `Section 40A(3)` / `Section 269ST` threshold alerts and Left-Overlay Filter Drawer.
 */
export async function openDailyCashSummaryView(
  container: HTMLElement,
  options: OpenCashBankScreenOptions = {}
): Promise<AnkeCashBankScreenHandle> {
  return mountCashBankWorkspace(container, { ...options, initialTab: 'DAILY' });
}

/**
 * Opens the **Cash Flow Statement & 30/60/90-Day Cash Flow Projection** screen
 * combining live Cash/Bank liquidity, open Bill-by-Bill receivables/payables, and
 * unmatured Post-Dated Cheques (`PDC`).
 */
export async function openCashFlowStatementAndProjection(
  container: HTMLElement,
  options: OpenCashBankScreenOptions = {}
): Promise<AnkeCashBankScreenHandle> {
  return mountCashBankWorkspace(container, { ...options, initialTab: 'CASHFLOW' });
}
