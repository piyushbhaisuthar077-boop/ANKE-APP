/**
 * Anke Cloud OS — Full-Width Bills Receivable & Bills Payable Outstanding & Multi-Bucket Aging Engine
 *
 * Domain 9 Module:
 *  - Derives all open/unsettled `New Ref` bills directly from `src/modules/bill-by-bill-engine.ts`
 *    over `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke`, strictly excluding `PENDING_APPROVAL`,
 *    `REJECTED`, `Optional`, `Memorandum`, and `Cancelled` vouchers.
 *  - Exact `0.01` paise integer arithmetic across Opening, Pending, Overdue, Multi-Bucket Aging,
 *    Party-Wise Summary, and optional Accrued Interest calculations.
 *  - Clean 60-30-10 Matte Ivory full-width workspace (`#FDFBF7` Ivory, `#333333` Charcoal,
 *    `#800000` Rich Maroon overdue highlights, `#D4AF37` Soft Gold active row focus) with zero
 *    embedded report side-panels — all filters route into the unified 260px Anke Magic Right Rail
 *    (State D Frosted Blur Drawer via `mountAnkeMagicRailDrawer` & `setAnkeMagicRailReportActions`).
 *  - Virtual-scrolled rows (`createVirtualScrollTable`) with full keyboard navigation (`↑`/`↓`,
 *    `Enter` Bill Settlement Trail drill-down, `F5`, `Alt+F1`, `F2`, `F12`, `Ctrl+F`, `Alt+E`,
 *    `Ctrl+P`, `Esc`).
 *  - Sanitized CSV export neutralizing formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
 */

import {
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
  type AnkeVaultEngine,
  type AnkeVouchersFile,
} from '../core/anke-vault-engine';
import type {
  AnkeEntrySide,
  AnkeVoucherRecord,
} from '../core/anke-accounting-engine';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import {
  calculateDueDateFromCreditDays,
  computePartyPendingBillsFromData,
  diffCalendarDays,
  type AnkePendingBillRecord,
} from './bill-by-bill-engine';
import { formatInrAmount } from './chart-of-accounts';
import {
  loadAllLedgers,
  type AnkeLedgerMasterRecord,
} from './ledger-master';
import {
  attachUniversalAnkeKeyboard,
  clearAnkeMagicRailReportActions,
  escapeAnkeHtml,
  mountAnkeMagicRailDrawer,
  renderAnkeShell,
  setAnkeMagicRailReportActions,
  showToast,
  syncAnkeMagicRailDrawerState,
  type AnkeKeyboardController,
  type AnkeMagicRailAction,
  type AnkeShellHandles,
} from '../ui/anke-ui-kit';
import {
  createVirtualScrollTable,
  type AnkeVirtualColumn,
  type AnkeVirtualTableHandle,
} from '../ui/anke-list-engine';

// ============================================================================
// 1. Public Types & Aging Bucket Presets
// ============================================================================

export type AnkeOutstandingMode = 'RECEIVABLE' | 'PAYABLE';
export type AnkeOutstandingViewMode = 'BILL_WISE' | 'PARTY_WISE';
export type AnkeAgingBasis = 'BILL_DATE' | 'DUE_DATE';

export interface AnkeAgingBucketSpec {
  id: string;
  label: string;
  shortLabel: string;
  minDays: number;
  maxDays: number | null;
}

export const DEFAULT_AGING_BUCKETS: readonly AnkeAgingBucketSpec[] = [
  { id: 'b-0-30', label: '0–30 Days', shortLabel: '0–30d', minDays: 0, maxDays: 30 },
  { id: 'b-31-60', label: '31–60 Days', shortLabel: '31–60d', minDays: 31, maxDays: 60 },
  { id: 'b-61-90', label: '61–90 Days', shortLabel: '61–90d', minDays: 61, maxDays: 90 },
  { id: 'b-90-plus', label: '90+ Days', shortLabel: '90+d', minDays: 91, maxDays: null },
];

export const SHORT_CYCLE_AGING_BUCKETS: readonly AnkeAgingBucketSpec[] = [
  { id: 'b-0-15', label: '0–15 Days', shortLabel: '0–15d', minDays: 0, maxDays: 15 },
  { id: 'b-16-30', label: '16–30 Days', shortLabel: '16–30d', minDays: 16, maxDays: 30 },
  { id: 'b-31-45', label: '31–45 Days', shortLabel: '31–45d', minDays: 31, maxDays: 45 },
  { id: 'b-45-plus', label: '45+ Days', shortLabel: '45+d', minDays: 46, maxDays: null },
];

export interface AnkeBillSettlementEvent {
  eventId: string;
  date: string;
  voucherId?: string;
  voucherNo: string;
  voucherType: string;
  refType: 'Opening' | 'New Ref' | 'Agst Ref';
  side: AnkeEntrySide;
  amount: number;
  amountPaise: number;
  effect: 'INCREASE' | 'SETTLEMENT';
  runningPending: number;
  runningPendingPaise: number;
  narration?: string;
}

export interface AnkeOutstandingBillRow {
  billKey: string;
  refName: string;
  ledgerId: string;
  ledgerName: string;
  billDate: string;
  dueDate: string;
  side: AnkeEntrySide;
  openingAmount: number;
  openingPaise: number;
  settledAmount: number;
  settledPaise: number;
  pendingAmount: number;
  pendingPaise: number;
  ageDays: number;
  overdueDays: number;
  isOverdue: boolean;
  creditDays: number;
  interestRatePercent: number;
  accruedInterest: number;
  accruedInterestPaise: number;
  agingDaysForBucket: number;
  bucketId: string;
  bucketLabel: string;
  isMsme43BhAtRisk: boolean;
  msmeStatutoryLimitDays: number | null;
  msmeDaysRemaining: number | null;
  sourceVoucherId?: string;
  sourceVoucherNo: string;
  sourceVoucherType: string;
  carriedForward: boolean;
  settlementTrail: AnkeBillSettlementEvent[];
}

export interface AnkePartyOutstandingSummaryRow {
  ledgerId: string;
  ledgerName: string;
  billCount: number;
  overdueBillCount: number;
  openingAmount: number;
  openingPaise: number;
  pendingAmount: number;
  pendingPaise: number;
  overdueAmount: number;
  overduePaise: number;
  accruedInterest: number;
  accruedInterestPaise: number;
  maxOverdueDays: number;
  creditDays: number;
  interestRatePercent: number;
  bucketAmounts: Record<string, number>;
  bucketPaise: Record<string, number>;
  bills: AnkeOutstandingBillRow[];
}

export interface AnkeAgingBucketSummary {
  bucket: AnkeAgingBucketSpec;
  billCount: number;
  amount: number;
  amountPaise: number;
  percentOfTotal: number;
}

export interface AnkeBillAgingBucketResult {
  agingBasis: AnkeAgingBasis;
  buckets: AnkeAgingBucketSpec[];
  summaries: AnkeAgingBucketSummary[];
  grandTotalAmount: number;
  grandTotalPaise: number;
  totalBillCount: number;
  billBucketMap: Map<string, AnkeAgingBucketSpec>;
}

export interface AnkeBillsOutstandingReport {
  mode: AnkeOutstandingMode;
  asOfDate: string;
  fyKey: string;
  agingBasis: AnkeAgingBasis;
  buckets: AnkeAgingBucketSpec[];
  bills: AnkeOutstandingBillRow[];
  partySummaries: AnkePartyOutstandingSummaryRow[];
  bucketSummaries: AnkeAgingBucketSummary[];
  grandOpeningTotal: number;
  grandOpeningPaise: number;
  grandPendingTotal: number;
  grandPendingPaise: number;
  grandOverdueTotal: number;
  grandOverduePaise: number;
  grandAccruedInterest: number;
  grandAccruedInterestPaise: number;
  totalBillCount: number;
  overdueBillCount: number;
  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export interface ComputeBillsOutstandingParams {
  mode: AnkeOutstandingMode;
  ledgers: readonly AnkeLedgerMasterRecord[];
  vouchers: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  asOfDate: string;
  fyKey?: string;
  agingBasis?: AnkeAgingBasis;
  buckets?: readonly AnkeAgingBucketSpec[];
  overdueOnly?: boolean;
  partyQuery?: string;
  partyLedgerId?: string | null;
  daysInYear?: number;
}

export interface LoadBillsOutstandingOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  fyKey?: string;
  asOfDate?: string;
  mode?: AnkeOutstandingMode;
  agingBasis?: AnkeAgingBasis;
  buckets?: readonly AnkeAgingBucketSpec[];
  overdueOnly?: boolean;
  partyQuery?: string;
}

export interface OpenBillsOutstandingScreenOptions {
  companyId: string;
  companyName?: string;
  fyKey?: string;
  asOfDate?: string;
  initialMode?: AnkeOutstandingMode;
  initialViewMode?: AnkeOutstandingViewMode;
  initialAgingBasis?: AnkeAgingBasis;
  initialBuckets?: readonly AnkeAgingBucketSpec[];
  initialShowInterest?: boolean;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  preloadedLedgers?: readonly AnkeLedgerMasterRecord[];
  preloadedVouchers?: readonly AnkeVoucherRecord[];
  preloadedOpeningBillReferences?: readonly Record<string, unknown>[];
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onEscape?: () => void;
}

export interface AnkeBillsOutstandingScreenHandle {
  destroy: () => void;
  refresh: () => Promise<void>;
  getReport: () => AnkeBillsOutstandingReport | null;
  setMode: (mode: AnkeOutstandingMode) => void;
  setViewMode: (viewMode: AnkeOutstandingViewMode) => void;
  toggleInterestColumn: () => void;
  openFilterDrawer: () => void;
  closeFilterDrawer: () => void;
}

// ============================================================================
// 2. Integer-Paise Math & Date/Sanitization Helpers
// ============================================================================

function toPaise(amount: unknown): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise) || paise === 0) return 0;
  return Math.round(paise) / 100;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeIsoDate(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const isoPrefix = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];
  return fallback;
}

function formatDisplayDate(iso: string): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso || '—';
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${m[3]}-${months[monthIdx]}-${m[1]}`;
}

function normalizeKey(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function normalizeBillRefType(raw: unknown): 'New Ref' | 'Agst Ref' | 'Advance' | 'On Account' | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (v === 'new ref' || v === 'new_ref' || v === 'newref' || v === 'new') return 'New Ref';
  if (
    v === 'agst ref' ||
    v === 'against ref' ||
    v === 'agst_ref' ||
    v === 'against_ref' ||
    v === 'agstref' ||
    v === 'against'
  ) {
    return 'Agst Ref';
  }
  if (v === 'advance' || v === 'adv') return 'Advance';
  if (v === 'on account' || v === 'on_account' || v === 'onaccount') return 'On Account';
  return null;
}

/**
 * Excludes `PENDING_APPROVAL`, `REJECTED`, `Optional`, `Memorandum`, and `Cancelled`
 * vouchers cleanly — aligned 1:1 with `bill-by-bill-engine.ts`.
 */
export function isVoucherEligibleForOutstanding(voucher: AnkeVoucherRecord | null | undefined): boolean {
  if (!voucher) return false;
  const raw = voucher as Record<string, unknown>;
  const approval = String(raw.approvalStatus || '').trim().toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;

  const status = String(raw.status || '').trim().toUpperCase();
  if (
    status === 'CANCELLED' ||
    status === 'CANCELED' ||
    status === 'DELETED' ||
    status === 'OPTIONAL' ||
    status === 'MEMORANDUM' ||
    status === 'PENDING_APPROVAL' ||
    status === 'REJECTED'
  ) {
    return false;
  }

  if (raw.isCancelled === true || raw.cancelled === true) return false;
  if (raw.isOptional === true || raw.optional === true) return false;
  if (raw.isMemorandum === true || raw.memorandum === true) return false;

  const vType = String(voucher.voucherType || voucher.type || '').trim().toUpperCase();
  if (vType === 'MEMORANDUM' || vType === 'OPTIONAL' || vType === 'MEMO') return false;

  return true;
}

/**
 * Extracts credit days from `AnkeLedgerMasterRecord` (`creditPeriodDays` or legacy `creditDays`).
 */
export function extractLedgerCreditDays(ledger: AnkeLedgerMasterRecord | null | undefined): number {
  if (!ledger) return 0;
  const raw = ledger as Record<string, unknown>;
  const candidates = [ledger.creditPeriodDays, raw.creditDays, raw.defaultCreditDays];
  for (const val of candidates) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return 0;
}

/**
 * Extracts annual interest rate (%) from `masters.anke` ledger fields
 * (`interestRatePercent`, `interestRate`, or custom UDF `interestRatePercent`).
 */
export function extractLedgerInterestRate(ledger: AnkeLedgerMasterRecord | null | undefined): number {
  if (!ledger) return 0;
  const raw = ledger as Record<string, unknown>;
  const udf = (ledger.customUdfValues && typeof ledger.customUdfValues === 'object'
    ? ledger.customUdfValues
    : {}) as Record<string, unknown>;
  const candidates = [
    raw.interestRatePercent,
    raw.interestRate,
    raw.overdueInterestRate,
    udf.interestRatePercent,
    udf.interestRate,
  ];
  for (const val of candidates) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100;
  }
  return 0;
}

/**
 * Computes exact `0.01`-precision simple accrued interest on an overdue bill.
 * Returns `0` if `overdueDays <= 0`, `pendingAmount <= 0`, or `annualRatePercent <= 0`.
 */
export function computeAccruedInterest(
  pendingAmount: number,
  overdueDays: number,
  annualRatePercent: number,
  daysInYear = 365
): number {
  const pendingPaise = toPaise(pendingAmount);
  if (pendingPaise <= 0 || overdueDays <= 0 || annualRatePercent <= 0 || daysInYear <= 0) {
    return 0;
  }
  const exactPaise = Math.round(
    (pendingPaise * annualRatePercent * overdueDays) / (100 * daysInYear)
  );
  return fromPaise(exactPaise);
}

/**
 * Neutralizes CSV formula-injection payloads (`=`, `+`, `-`, `@`, `\t`, `\r`) and quotes cleanly.
 */
export function sanitizeBillsCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// ============================================================================
// 3. Configurable Multi-Bucket Aging Engine (`computeBillAgingBuckets`)
// ============================================================================

/**
 * Parses sorted positive upper-bound day breaks into contiguous non-overlapping aging buckets.
 * Example: `[30, 60, 90]` -> `0–30 Days`, `31–60 Days`, `61–90 Days`, `90+ Days`.
 * Example: `[15, 30, 45]` -> `0–15 Days`, `16–30 Days`, `31–45 Days`, `45+ Days`.
 */
export function parseCustomAgingBuckets(
  breaks: readonly number[] | string
): AnkeAgingBucketSpec[] {
  const rawNums: number[] =
    typeof breaks === 'string'
      ? breaks
          .split(/[\s,;|/-]+/)
          .map((token) => Number(token.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
      : breaks.filter((n) => Number.isFinite(n) && n > 0);

  const uniqueSorted = Array.from(new Set(rawNums.map((n) => Math.floor(n)))).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    return DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));
  }

  const result: AnkeAgingBucketSpec[] = [];
  let prevMax = -1;

  for (const upper of uniqueSorted) {
    const minDays = prevMax < 0 ? 0 : prevMax + 1;
    if (upper < minDays) continue;
    result.push({
      id: `b-${minDays}-${upper}`,
      label: `${minDays}–${upper} Days`,
      shortLabel: `${minDays}–${upper}d`,
      minDays,
      maxDays: upper,
    });
    prevMax = upper;
  }

  const lastUpper = uniqueSorted[uniqueSorted.length - 1];
  result.push({
    id: `b-${lastUpper}-plus`,
    label: `${lastUpper}+ Days`,
    shortLabel: `${lastUpper}+d`,
    minDays: lastUpper + 1,
    maxDays: null,
  });

  return result;
}

/**
 * Finds the matching aging bucket for a given non-negative day count.
 */
export function resolveAgingBucketForDays(
  days: number,
  buckets: readonly AnkeAgingBucketSpec[]
): AnkeAgingBucketSpec {
  const safeDays = Math.max(0, Math.floor(Number.isFinite(days) ? days : 0));
  const list = buckets.length > 0 ? buckets : DEFAULT_AGING_BUCKETS;
  for (const bucket of list) {
    if (safeDays >= bucket.minDays && (bucket.maxDays === null || safeDays <= bucket.maxDays)) {
      return bucket;
    }
  }
  return list[list.length - 1];
}

export interface AgingBucketBillInput {
  billKey?: string;
  refName: string;
  ledgerId?: string;
  billDate: string;
  dueDate: string;
  pendingAmount: number;
  ageDays?: number;
  overdueDays?: number;
}

/**
 * Computes exact `0.01`-precision aging bucket totals across configurable day intervals,
 * supporting either `BILL_DATE` (days elapsed since Bill Date) or `DUE_DATE` (days elapsed
 * since Due Date, clamped to `0` for not-yet-due bills).
 */
export function computeBillAgingBuckets(
  bills: readonly AgingBucketBillInput[],
  options: {
    asOfDate?: string;
    agingBasis?: AnkeAgingBasis;
    buckets?: readonly AnkeAgingBucketSpec[];
  } = {}
): AnkeBillAgingBucketResult {
  const asOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  const agingBasis: AnkeAgingBasis = options.agingBasis === 'DUE_DATE' ? 'DUE_DATE' : 'BILL_DATE';
  const buckets: AnkeAgingBucketSpec[] =
    options.buckets && options.buckets.length > 0
      ? options.buckets.map((b) => ({ ...b }))
      : DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));

  const paiseByBucket = new Map<string, number>();
  const countByBucket = new Map<string, number>();
  for (const b of buckets) {
    paiseByBucket.set(b.id, 0);
    countByBucket.set(b.id, 0);
  }

  const billBucketMap = new Map<string, AnkeAgingBucketSpec>();
  let grandTotalPaise = 0;

  for (let i = 0; i < bills.length; i++) {
    const bill = bills[i];
    const pendingPaise = toPaise(Math.max(0, Number(bill.pendingAmount) || 0));
    if (pendingPaise <= 0) continue;

    const basisDays =
      agingBasis === 'DUE_DATE'
        ? typeof bill.overdueDays === 'number'
          ? Math.max(0, Math.floor(bill.overdueDays))
          : Math.max(0, diffCalendarDays(bill.dueDate, asOfDate))
        : typeof bill.ageDays === 'number'
          ? Math.max(0, Math.floor(bill.ageDays))
          : Math.max(0, diffCalendarDays(bill.billDate, asOfDate));

    const matched = resolveAgingBucketForDays(basisDays, buckets);
    const key = bill.billKey || `${bill.ledgerId || ''}::${normalizeKey(bill.refName)}::${i}`;
    billBucketMap.set(key, matched);

    paiseByBucket.set(matched.id, (paiseByBucket.get(matched.id) ?? 0) + pendingPaise);
    countByBucket.set(matched.id, (countByBucket.get(matched.id) ?? 0) + 1);
    grandTotalPaise += pendingPaise;
  }

  const summaries: AnkeAgingBucketSummary[] = buckets.map((bucket) => {
    const amountPaise = paiseByBucket.get(bucket.id) ?? 0;
    const billCount = countByBucket.get(bucket.id) ?? 0;
    const percentOfTotal =
      grandTotalPaise > 0 ? Math.round((amountPaise * 10000) / grandTotalPaise) / 100 : 0;
    return {
      bucket,
      billCount,
      amount: fromPaise(amountPaise),
      amountPaise,
      percentOfTotal,
    };
  });

  return {
    agingBasis,
    buckets,
    summaries,
    grandTotalAmount: fromPaise(grandTotalPaise),
    grandTotalPaise,
    totalBillCount: bills.filter((b) => toPaise(b.pendingAmount) > 0).length,
    billBucketMap,
  };
}

// ============================================================================
// 4. Bill Settlement Trail Builder (`New Ref` + All `Agst Ref` Vouchers)
// ============================================================================

function buildSettlementTrailsForParty(params: {
  ledgerId: string;
  ledgerName: string;
  openingBillReferences: readonly Record<string, unknown>[];
  eligibleVouchers: readonly AnkeVoucherRecord[];
  asOfDate: string;
}): Map<string, AnkeBillSettlementEvent[]> {
  const trails = new Map<string, AnkeBillSettlementEvent[]>();
  const targetId = String(params.ledgerId || '').trim();
  const targetNameKey = normalizeKey(params.ledgerName);

  const matchesParty = (entryLedgerId?: string, entryLedgerName?: string): boolean => {
    if (targetId && entryLedgerId && entryLedgerId === targetId) return true;
    if (targetNameKey && entryLedgerName && normalizeKey(entryLedgerName) === targetNameKey) {
      return true;
    }
    return false;
  };

  interface RawTrailEvent {
    refKey: string;
    date: string;
    orderSeq: number;
    voucherId?: string;
    voucherNo: string;
    voucherType: string;
    refType: 'Opening' | 'New Ref' | 'Agst Ref';
    side: AnkeEntrySide;
    amountPaise: number;
    narration?: string;
  }

  const rawByRef = new Map<string, RawTrailEvent[]>();
  let seq = 0;

  // 1. Opening / Carried-Forward Bill References
  for (const rawRef of params.openingBillReferences) {
    if (!rawRef || typeof rawRef !== 'object') continue;
    if (!matchesParty(String(rawRef.ledgerId || ''), String(rawRef.ledgerName || ''))) continue;

    const rawType = normalizeBillRefType(rawRef.refType) ?? 'New Ref';
    if (rawType !== 'New Ref') continue;

    const refName = String(rawRef.refName || rawRef.name || '').trim();
    if (!refName) continue;
    const paise = toPaise(Math.abs(Number(rawRef.pendingAmount ?? rawRef.amount ?? 0)));
    if (paise <= 0) continue;

    const billDate = normalizeIsoDate(rawRef.billDate ?? rawRef.date, params.asOfDate);
    if (billDate > params.asOfDate) continue;

    const side: AnkeEntrySide = rawRef.side === 'Cr' ? 'Cr' : 'Dr';
    const refKey = normalizeKey(refName);
    const list = rawByRef.get(refKey) ?? [];
    list.push({
      refKey,
      date: billDate,
      orderSeq: seq++,
      voucherNo: refName,
      voucherType: 'Opening Balance',
      refType: 'Opening',
      side,
      amountPaise: paise,
      narration: 'Carried-forward opening bill reference',
    });
    rawByRef.set(refKey, list);
  }

  // 2. Chronological Finalized Vouchers up to As-Of Date
  const sortedVouchers = [...params.eligibleVouchers].sort((a, b) => {
    const da = normalizeIsoDate(a.date, params.asOfDate);
    const db = normalizeIsoDate(b.date, params.asOfDate);
    if (da !== db) return da.localeCompare(db);
    return String(a.voucherNo || a.invoiceNo || a.id || '').localeCompare(
      String(b.voucherNo || b.invoiceNo || b.id || '')
    );
  });

  for (const vch of sortedVouchers) {
    if (!Array.isArray(vch.entries)) continue;
    const vchDate = normalizeIsoDate(vch.date, params.asOfDate);
    if (vchDate > params.asOfDate) continue;

    const vchNo = String(vch.voucherNo || vch.invoiceNo || vch.number || vch.id || '').trim() || vch.id;
    const vchType = String(vch.voucherType || vch.type || 'Journal').trim() || 'Journal';
    const narration = String((vch as Record<string, unknown>).narration || '').trim() || undefined;

    for (const entry of vch.entries) {
      if (!entry) continue;
      if (!matchesParty(entry.ledgerId, entry.ledgerName)) continue;

      const entrySide: AnkeEntrySide = entry.side === 'Cr' ? 'Cr' : 'Dr';
      const rawAllocs = Array.isArray((entry as Record<string, unknown>).billAllocations)
        ? ((entry as Record<string, unknown>).billAllocations as Record<string, unknown>[])
        : [];

      if (rawAllocs.length > 0) {
        for (const alloc of rawAllocs) {
          if (!alloc || typeof alloc !== 'object') continue;
          const refType = normalizeBillRefType(alloc.refType);
          if (refType !== 'New Ref' && refType !== 'Agst Ref') continue;

          const allocPaise = toPaise(Math.abs(Number(alloc.amount) || 0));
          if (allocPaise <= 0) continue;

          const refName = String(alloc.refName ?? vchNo).trim();
          if (!refName) continue;

          const allocSide: AnkeEntrySide =
            alloc.side === 'Cr' ? 'Cr' : alloc.side === 'Dr' ? 'Dr' : entrySide;
          const eventDate =
            refType === 'New Ref'
              ? normalizeIsoDate(alloc.billDate ?? vchDate, vchDate)
              : vchDate;

          const refKey = normalizeKey(refName);
          const list = rawByRef.get(refKey) ?? [];
          list.push({
            refKey,
            date: eventDate,
            orderSeq: seq++,
            voucherId: vch.id,
            voucherNo: vchNo,
            voucherType: vchType,
            refType,
            side: allocSide,
            amountPaise: allocPaise,
            narration,
          });
          rawByRef.set(refKey, list);
        }
      } else if (entry.billRef && String(entry.billRef).trim()) {
        const refName = String(entry.billRef).trim();
        const paise = toPaise(Math.abs(Number(entry.amount) || 0));
        if (paise <= 0) continue;

        const refKey = normalizeKey(refName);
        const list = rawByRef.get(refKey) ?? [];
        const isFirst = list.length === 0;
        list.push({
          refKey,
          date: vchDate,
          orderSeq: seq++,
          voucherId: vch.id,
          voucherNo: vchNo,
          voucherType: vchType,
          refType: isFirst ? 'New Ref' : 'Agst Ref',
          side: entrySide,
          amountPaise: paise,
          narration,
        });
        rawByRef.set(refKey, list);
      }
    }
  }

  // 3. Compute Running Pending Balance for Each Ref Trail
  for (const [refKey, rawEvents] of rawByRef.entries()) {
    rawEvents.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const rank = (t: RawTrailEvent['refType']) => (t === 'Opening' ? 0 : t === 'New Ref' ? 1 : 2);
      const rDiff = rank(a.refType) - rank(b.refType);
      if (rDiff !== 0) return rDiff;
      return a.orderSeq - b.orderSeq;
    });

    const primarySide: AnkeEntrySide = rawEvents[0]?.side ?? 'Dr';
    let runningPaise = 0;
    const finalizedEvents: AnkeBillSettlementEvent[] = [];

    for (let i = 0; i < rawEvents.length; i++) {
      const ev = rawEvents[i];
      const effect: 'INCREASE' | 'SETTLEMENT' =
        ev.side === primarySide ? 'INCREASE' : 'SETTLEMENT';
      if (effect === 'INCREASE') {
        runningPaise += ev.amountPaise;
      } else {
        runningPaise = Math.max(0, runningPaise - ev.amountPaise);
      }

      finalizedEvents.push({
        eventId: `${refKey}::${i}::${ev.voucherId || 'open'}`,
        date: ev.date,
        voucherId: ev.voucherId,
        voucherNo: ev.voucherNo,
        voucherType: ev.voucherType,
        refType: ev.refType,
        side: ev.side,
        amount: fromPaise(ev.amountPaise),
        amountPaise: ev.amountPaise,
        effect,
        runningPending: fromPaise(runningPaise),
        runningPendingPaise: runningPaise,
        narration: ev.narration,
      });
    }

    trails.set(refKey, finalizedEvents);
  }

  return trails;
}

// ============================================================================
// 5. Core Outstanding & Aging Report Computation (`computeBillsOutstandingReport`)
// ============================================================================

/**
 * Pure, deterministic outstanding bills & multi-bucket aging calculator.
 * Uses `computePartyPendingBillsFromData` directly from `src/modules/bill-by-bill-engine.ts`
 * so Bills Receivable (`Dr`) and Bills Payable (`Cr`) stay 100% reconciled with voucher entry.
 */
export function computeBillsOutstandingReport(
  params: ComputeBillsOutstandingParams
): AnkeBillsOutstandingReport {
  const mode: AnkeOutstandingMode = params.mode === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
  const expectedSide: AnkeEntrySide = mode === 'PAYABLE' ? 'Cr' : 'Dr';
  const asOfDate = normalizeIsoDate(params.asOfDate, getLocalTodayIso());
  const fyKey = params.fyKey
    ? normalizeFyKey(params.fyKey)
    : resolveIndianFyFromIsoDate(asOfDate).fyKey;
  const agingBasis: AnkeAgingBasis = params.agingBasis === 'DUE_DATE' ? 'DUE_DATE' : 'BILL_DATE';
  const buckets: AnkeAgingBucketSpec[] =
    params.buckets && params.buckets.length > 0
      ? params.buckets.map((b) => ({ ...b }))
      : DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));
  const daysInYear =
    typeof params.daysInYear === 'number' && params.daysInYear > 0 ? params.daysInYear : 365;

  // 1. Filter Finalized Vouchers up to As-Of Date
  const eligibleVouchers: AnkeVoucherRecord[] = [];
  let excludedVoucherCount = 0;

  for (const v of params.vouchers) {
    if (!v) continue;
    if (!isVoucherEligibleForOutstanding(v)) {
      excludedVoucherCount++;
      continue;
    }
    const vDate = normalizeIsoDate(v.date, asOfDate);
    if (vDate > asOfDate) {
      excludedVoucherCount++;
      continue;
    }
    eligibleVouchers.push(v);
  }

  // 2. Collect All Opening Bill References (vouchersFile.billReferences + ledger.openingBillReferences)
  const globalOpeningRefs: Record<string, unknown>[] = [];
  if (Array.isArray(params.openingBillReferences)) {
    for (const ref of params.openingBillReferences) {
      if (!ref || typeof ref !== 'object') continue;
      const bDate = normalizeIsoDate(ref.billDate ?? ref.date, asOfDate);
      if (bDate <= asOfDate) {
        globalOpeningRefs.push(ref);
      }
    }
  }

  // 3. Discover All Candidate Parties (Masters + Any Voucher/Opening Reference Ledger)
  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  const ledgerByNameKey = new Map<string, AnkeLedgerMasterRecord>();
  const candidateParties = new Map<
    string,
    { ledgerId: string; ledgerName: string; ledger: AnkeLedgerMasterRecord | null }
  >();

  for (const ledger of params.ledgers) {
    if (!ledger || !ledger.id) continue;
    ledgerById.set(ledger.id, ledger);
    if (ledger.name) ledgerByNameKey.set(normalizeKey(ledger.name), ledger);
    candidateParties.set(ledger.id, {
      ledgerId: ledger.id,
      ledgerName: ledger.name || ledger.id,
      ledger,
    });
  }

  const registerAdHocParty = (ledgerId?: string, ledgerName?: string): void => {
    const id = String(ledgerId || '').trim();
    const name = String(ledgerName || '').trim();
    if (id && ledgerById.has(id)) return;
    if (name && ledgerByNameKey.has(normalizeKey(name))) return;
    const syntheticId = id || (name ? `adhoc::${normalizeKey(name)}` : '');
    if (!syntheticId || candidateParties.has(syntheticId)) return;
    candidateParties.set(syntheticId, {
      ledgerId: id || syntheticId,
      ledgerName: name || id,
      ledger: null,
    });
  };

  for (const ref of globalOpeningRefs) {
    registerAdHocParty(String(ref.ledgerId || ''), String(ref.ledgerName || ''));
  }
  for (const v of eligibleVouchers) {
    if (!Array.isArray(v.entries)) continue;
    for (const entry of v.entries) {
      if (!entry) continue;
      const hasAllocs =
        Array.isArray((entry as Record<string, unknown>).billAllocations) &&
        ((entry as Record<string, unknown>).billAllocations as unknown[]).length > 0;
      if (hasAllocs || entry.billRef) {
        registerAdHocParty(entry.ledgerId, entry.ledgerName);
      }
    }
  }

  // 4. Derive Pending Bills Directly via `computePartyPendingBillsFromData`
  const partyQueryNorm = normalizeKey(params.partyQuery);
  const partyFilterId = params.partyLedgerId ? String(params.partyLedgerId).trim() : '';

  const allBills: AnkeOutstandingBillRow[] = [];

  for (const candidate of candidateParties.values()) {
    if (partyFilterId && candidate.ledgerId !== partyFilterId) continue;
    if (partyQueryNorm) {
      const hay = `${candidate.ledgerName} ${candidate.ledger?.alias || ''} ${candidate.ledger?.gstin || ''}`.toLowerCase();
      if (!hay.includes(partyQueryNorm)) continue;
    }

    const partyOpeningRefs: Record<string, unknown>[] = [...globalOpeningRefs];
    const ledgerOpening = (candidate.ledger as Record<string, unknown> | null)
      ?.openingBillReferences;
    if (Array.isArray(ledgerOpening)) {
      for (const b of ledgerOpening) {
        if (!b || typeof b !== 'object') continue;
        const bDate = normalizeIsoDate((b as Record<string, unknown>).billDate ?? (b as Record<string, unknown>).date, asOfDate);
        if (bDate > asOfDate) continue;
        partyOpeningRefs.push({
          ledgerId: candidate.ledgerId,
          ledgerName: candidate.ledgerName,
          ...(b as Record<string, unknown>),
        });
      }
    }

    const pendingRecords: AnkePendingBillRecord[] = computePartyPendingBillsFromData({
      ledgerId: candidate.ledgerId,
      ledger: candidate.ledger,
      openingBillReferences: partyOpeningRefs,
      vouchers: eligibleVouchers,
      asOfIsoDate: asOfDate,
    });

    const filteredNewRefs = pendingRecords.filter(
      (b) => b.refType === 'New Ref' && b.side === expectedSide && toPaise(b.pendingAmount) > 0
    );
    if (filteredNewRefs.length === 0) continue;

    const creditDays = extractLedgerCreditDays(candidate.ledger);
    const interestRatePercent = extractLedgerInterestRate(candidate.ledger);
    const partyTrails = buildSettlementTrailsForParty({
      ledgerId: candidate.ledgerId,
      ledgerName: candidate.ledgerName,
      openingBillReferences: partyOpeningRefs,
      eligibleVouchers,
      asOfDate,
    });

    for (const pb of filteredNewRefs) {
      const billDate = normalizeIsoDate(pb.billDate, asOfDate);
      const dueDate = normalizeIsoDate(
        pb.dueDate,
        calculateDueDateFromCreditDays(billDate, creditDays)
      );
      const ageDays = Math.max(0, diffCalendarDays(billDate, asOfDate));
      const overdueDays = Math.max(0, diffCalendarDays(dueDate, asOfDate));
      const isOverdue = overdueDays > 0;

      if (params.overdueOnly && !isOverdue) continue;

      const openingPaise = toPaise(pb.originalAmount);
      const settledPaise = toPaise(pb.settledAmount);
      const pendingPaise = toPaise(pb.pendingAmount);

      const accruedInterest = computeAccruedInterest(
        fromPaise(pendingPaise),
        overdueDays,
        interestRatePercent,
        daysInYear
      );
      const accruedInterestPaise = toPaise(accruedInterest);

      const agingDaysForBucket = agingBasis === 'DUE_DATE' ? overdueDays : ageDays;
      const bucket = resolveAgingBucketForDays(agingDaysForBucket, buckets);

      const trail = partyTrails.get(normalizeKey(pb.refName)) ?? [];
      const originatingEvent = trail.find((e) => e.refType === 'New Ref' || e.refType === 'Opening');
      const billKey = `${candidate.ledgerId}::${normalizeKey(pb.refName)}`;

      allBills.push({
        billKey,
        refName: pb.refName,
        ledgerId: candidate.ledgerId,
        ledgerName: candidate.ledgerName,
        billDate,
        dueDate,
        side: pb.side,
        openingAmount: fromPaise(openingPaise),
        openingPaise,
        settledAmount: fromPaise(settledPaise),
        settledPaise,
        pendingAmount: fromPaise(pendingPaise),
        pendingPaise,
        ageDays,
        overdueDays,
        isOverdue,
        creditDays,
        interestRatePercent,
        accruedInterest,
        accruedInterestPaise,
        agingDaysForBucket,
        bucketId: bucket.id,
        bucketLabel: bucket.label,
        isMsme43BhAtRisk: pb.isMsme43BhAtRisk,
        msmeStatutoryLimitDays: pb.msmeStatutoryLimitDays,
        msmeDaysRemaining: pb.msmeDaysRemaining,
        sourceVoucherId: pb.sourceVoucherId || originatingEvent?.voucherId,
        sourceVoucherNo: originatingEvent?.voucherNo || pb.refName,
        sourceVoucherType:
          originatingEvent?.voucherType ||
          (pb.carriedForward ? 'Opening Balance' : mode === 'RECEIVABLE' ? 'Sales' : 'Purchase'),
        carriedForward: Boolean(pb.carriedForward),
        settlementTrail: trail,
      });
    }
  }

  // Sort bills oldest-first by Bill Date, then Overdue Days desc, then Ref. No.
  allBills.sort((a, b) => {
    const byDate = a.billDate.localeCompare(b.billDate);
    if (byDate !== 0) return byDate;
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    return a.refName.localeCompare(b.refName);
  });

  // 5. Compute Aging Bucket Totals via `computeBillAgingBuckets`
  const bucketResult = computeBillAgingBuckets(allBills, {
    asOfDate,
    agingBasis,
    buckets,
  });

  // 6. Aggregate Party-Wise Summary Rows & Grand Totals (Integer Paise)
  const partyMap = new Map<string, AnkePartyOutstandingSummaryRow>();
  let grandOpeningPaise = 0;
  let grandPendingPaise = 0;
  let grandOverduePaise = 0;
  let grandAccruedInterestPaise = 0;
  let overdueBillCount = 0;

  for (const bill of allBills) {
    grandOpeningPaise += bill.openingPaise;
    grandPendingPaise += bill.pendingPaise;
    if (bill.isOverdue) {
      grandOverduePaise += bill.pendingPaise;
      overdueBillCount++;
    }
    grandAccruedInterestPaise += bill.accruedInterestPaise;

    let partyRow = partyMap.get(bill.ledgerId);
    if (!partyRow) {
      const bucketPaiseInit: Record<string, number> = {};
      const bucketAmountsInit: Record<string, number> = {};
      for (const b of buckets) {
        bucketPaiseInit[b.id] = 0;
        bucketAmountsInit[b.id] = 0;
      }
      partyRow = {
        ledgerId: bill.ledgerId,
        ledgerName: bill.ledgerName,
        billCount: 0,
        overdueBillCount: 0,
        openingAmount: 0,
        openingPaise: 0,
        pendingAmount: 0,
        pendingPaise: 0,
        overdueAmount: 0,
        overduePaise: 0,
        accruedInterest: 0,
        accruedInterestPaise: 0,
        maxOverdueDays: 0,
        creditDays: bill.creditDays,
        interestRatePercent: bill.interestRatePercent,
        bucketAmounts: bucketAmountsInit,
        bucketPaise: bucketPaiseInit,
        bills: [],
      };
      partyMap.set(bill.ledgerId, partyRow);
    }

    partyRow.billCount += 1;
    if (bill.isOverdue) {
      partyRow.overdueBillCount += 1;
      partyRow.overduePaise += bill.pendingPaise;
    }
    partyRow.openingPaise += bill.openingPaise;
    partyRow.pendingPaise += bill.pendingPaise;
    partyRow.accruedInterestPaise += bill.accruedInterestPaise;
    if (bill.overdueDays > partyRow.maxOverdueDays) {
      partyRow.maxOverdueDays = bill.overdueDays;
    }
    partyRow.bucketPaise[bill.bucketId] =
      (partyRow.bucketPaise[bill.bucketId] ?? 0) + bill.pendingPaise;
    partyRow.bills.push(bill);
  }

  const partySummaries: AnkePartyOutstandingSummaryRow[] = Array.from(partyMap.values())
    .map((p) => {
      const bucketAmounts: Record<string, number> = {};
      for (const b of buckets) {
        bucketAmounts[b.id] = fromPaise(p.bucketPaise[b.id] ?? 0);
      }
      return {
        ...p,
        openingAmount: fromPaise(p.openingPaise),
        pendingAmount: fromPaise(p.pendingPaise),
        overdueAmount: fromPaise(p.overduePaise),
        accruedInterest: fromPaise(p.accruedInterestPaise),
        bucketAmounts,
      };
    })
    .sort((a, b) => {
      if (b.pendingPaise !== a.pendingPaise) return b.pendingPaise - a.pendingPaise;
      return a.ledgerName.localeCompare(b.ledgerName);
    });

  return {
    mode,
    asOfDate,
    fyKey,
    agingBasis,
    buckets,
    bills: allBills,
    partySummaries,
    bucketSummaries: bucketResult.summaries,
    grandOpeningTotal: fromPaise(grandOpeningPaise),
    grandOpeningPaise,
    grandPendingTotal: fromPaise(grandPendingPaise),
    grandPendingPaise,
    grandOverdueTotal: fromPaise(grandOverduePaise),
    grandOverduePaise,
    grandAccruedInterest: fromPaise(grandAccruedInterestPaise),
    grandAccruedInterestPaise,
    totalBillCount: allBills.length,
    overdueBillCount,
    eligibleVoucherCount: eligibleVouchers.length,
    excludedVoucherCount,
  };
}

// ============================================================================
// 6. Vault Loader (`loadBillsOutstandingData`)
// ============================================================================

export async function loadBillsOutstandingData(
  companyId: string,
  options: LoadBillsOutstandingOptions = {}
): Promise<{
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
  openingBillReferences: Record<string, unknown>[];
  fyKey: string;
  asOfDate: string;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const asOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(asOfDate).fyKey;

  const [{ ledgers }, vouchersFile] = await Promise.all([
    loadAllLedgers(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
  ]);

  const vouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as AnkeVoucherRecord[])
    : [];
  const openingBillReferences: Record<string, unknown>[] = Array.isArray(
    vouchersFile?.billReferences
  )
    ? (vouchersFile.billReferences as Record<string, unknown>[])
    : [];

  return {
    ledgers,
    vouchers,
    openingBillReferences,
    fyKey,
    asOfDate,
  };
}

// ============================================================================
// 7. Sanitized CSV Export Builder (Formula Injection Protected)
// ============================================================================

export function buildBillsOutstandingCsv(
  report: AnkeBillsOutstandingReport,
  options: {
    viewMode?: AnkeOutstandingViewMode;
    showInterest?: boolean;
    companyName?: string;
  } = {}
): string {
  const viewMode: AnkeOutstandingViewMode =
    options.viewMode === 'PARTY_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
  const showInterest = options.showInterest === true;
  const companyName = options.companyName || 'Anke Cloud OS Company';
  const title =
    report.mode === 'PAYABLE' ? 'Bills Payable Outstanding' : 'Bills Receivable Outstanding';
  const basisLabel = report.agingBasis === 'DUE_DATE' ? 'Aging by Due Date' : 'Aging by Bill Date';

  const lines: string[] = [];
  lines.push(
    [
      companyName,
      `${title} (${viewMode === 'PARTY_WISE' ? 'Party-Wise Summary' : 'Bill-Wise Register'})`,
      `As On ${formatDisplayDate(report.asOfDate)}`,
      basisLabel,
    ]
      .map(sanitizeBillsCsvCell)
      .join(',')
  );

  if (viewMode === 'PARTY_WISE') {
    const headers: string[] = [
      'Party Name',
      'Open Bills',
      'Overdue Bills',
      'Opening Amount (INR)',
      'Pending Amount (INR)',
      ...report.buckets.map((b) => `${b.label} (INR)`),
      'Overdue Amount (INR)',
    ];
    if (showInterest) headers.push('Accrued Interest (INR)');
    lines.push(headers.map(sanitizeBillsCsvCell).join(','));

    for (const p of report.partySummaries) {
      const cols: unknown[] = [
        p.ledgerName,
        String(p.billCount),
        String(p.overdueBillCount),
        p.openingAmount.toFixed(2),
        p.pendingAmount.toFixed(2),
        ...report.buckets.map((b) => (p.bucketAmounts[b.id] ?? 0).toFixed(2)),
        p.overdueAmount.toFixed(2),
      ];
      if (showInterest) cols.push(p.accruedInterest.toFixed(2));
      lines.push(cols.map(sanitizeBillsCsvCell).join(','));
    }

    const totalCols: unknown[] = [
      'Grand Total',
      String(report.totalBillCount),
      String(report.overdueBillCount),
      report.grandOpeningTotal.toFixed(2),
      report.grandPendingTotal.toFixed(2),
      ...report.bucketSummaries.map((s) => s.amount.toFixed(2)),
      report.grandOverdueTotal.toFixed(2),
    ];
    if (showInterest) totalCols.push(report.grandAccruedInterest.toFixed(2));
    lines.push(totalCols.map(sanitizeBillsCsvCell).join(','));
  } else {
    const headers: string[] = [
      'Bill Date',
      'Ref. No.',
      'Party Name',
      'Opening Amount (INR)',
      'Pending Amount (INR)',
      'Due On',
      'Age (Days)',
      'Overdue by Days',
      'Aging Bucket',
    ];
    if (showInterest) headers.push('Accrued Interest (INR)');
    lines.push(headers.map(sanitizeBillsCsvCell).join(','));

    for (const b of report.bills) {
      const cols: unknown[] = [
        formatDisplayDate(b.billDate),
        b.refName,
        b.ledgerName,
        b.openingAmount.toFixed(2),
        b.pendingAmount.toFixed(2),
        formatDisplayDate(b.dueDate),
        String(b.ageDays),
        String(b.overdueDays),
        b.bucketLabel,
      ];
      if (showInterest) cols.push(b.accruedInterest.toFixed(2));
      lines.push(cols.map(sanitizeBillsCsvCell).join(','));
    }

    const totalCols: unknown[] = [
      'Grand Total',
      `${report.totalBillCount} Bills`,
      '',
      report.grandOpeningTotal.toFixed(2),
      report.grandPendingTotal.toFixed(2),
      '',
      '',
      `${report.overdueBillCount} Overdue`,
      '',
    ];
    if (showInterest) totalCols.push(report.grandAccruedInterest.toFixed(2));
    lines.push(totalCols.map(sanitizeBillsCsvCell).join(','));
  }

  return lines.join('\r\n');
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 8. Full-Width Interactive UI (`openBillsOutstandingScreen`)
// ============================================================================

export async function openBillsOutstandingScreen(
  container: HTMLElement,
  options: OpenBillsOutstandingScreenOptions
): Promise<AnkeBillsOutstandingScreenHandle> {
  const companyId = normalizeCompanyId(options.companyId);
  const companyName = options.companyName || 'Anke Cloud OS Company';

  // Mutable screen state
  let activeMode: AnkeOutstandingMode =
    options.initialMode === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
  let activeViewMode: AnkeOutstandingViewMode =
    options.initialViewMode === 'PARTY_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
  let activeAgingBasis: AnkeAgingBasis =
    options.initialAgingBasis === 'DUE_DATE' ? 'DUE_DATE' : 'BILL_DATE';
  let activeBuckets: AnkeAgingBucketSpec[] =
    options.initialBuckets && options.initialBuckets.length > 0
      ? options.initialBuckets.map((b) => ({ ...b }))
      : DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));
  let customBucketText = activeBuckets
    .filter((b) => b.maxDays !== null)
    .map((b) => String(b.maxDays))
    .join(', ');

  let activeAsOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  let activeFyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(activeAsOfDate).fyKey;

  let overdueOnly = false;
  let partyQuery = '';
  let drilledPartyId: string | null = null;
  let drilledPartyName: string | null = null;
  let showInterestColumn = options.initialShowInterest === true;
  let showDateBar = false;
  let isFilterDrawerOpen = false;
  let activeTrailBill: AnkeOutstandingBillRow | null = null;
  let activeTrailFocusIdx = 0;

  let cachedLedgers: AnkeLedgerMasterRecord[] = [];
  let cachedVouchers: AnkeVoucherRecord[] = [];
  let cachedOpeningRefs: Record<string, unknown>[] = [];
  let currentReport: AnkeBillsOutstandingReport | null = null;

  let shellHandles: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let keyboardHandle: AnkeKeyboardController | null = null;
  let drawerEl: HTMLElement | null = null;
  let unmountDrawerCleanup: (() => void) | null = null;
  let destroyed = false;

  const formatAmt = (n: number): string => formatInrAmount(n);

  async function fetchVaultData(): Promise<void> {
    if (options.preloadedLedgers && options.preloadedVouchers) {
      cachedLedgers = [...options.preloadedLedgers];
      cachedVouchers = [...options.preloadedVouchers];
      cachedOpeningRefs = options.preloadedOpeningBillReferences
        ? [...options.preloadedOpeningBillReferences]
        : [];
      return;
    }

    const loaded = await loadBillsOutstandingData(companyId, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      fyKey: activeFyKey,
      asOfDate: activeAsOfDate,
    });
    cachedLedgers = loaded.ledgers;
    cachedVouchers = loaded.vouchers;
    cachedOpeningRefs = loaded.openingBillReferences;
    activeFyKey = loaded.fyKey;
  }

  function recomputeReport(): AnkeBillsOutstandingReport {
    const effectivePartyId = activeViewMode === 'BILL_WISE' ? drilledPartyId : null;
    currentReport = computeBillsOutstandingReport({
      mode: activeMode,
      ledgers: cachedLedgers,
      vouchers: cachedVouchers,
      openingBillReferences: cachedOpeningRefs,
      asOfDate: activeAsOfDate,
      fyKey: activeFyKey,
      agingBasis: activeAgingBasis,
      buckets: activeBuckets,
      overdueOnly,
      partyQuery,
      partyLedgerId: effectivePartyId,
    });
    return currentReport;
  }

  function closeFilterDrawer(): void {
    isFilterDrawerOpen = false;
    if (drawerEl) {
      drawerEl.classList.add('is-hidden');
      drawerEl.setAttribute('aria-hidden', 'true');
      syncAnkeMagicRailDrawerState();
    }
    syncMagicRailActions();
  }

  function openFilterDrawer(): void {
    isFilterDrawerOpen = true;
    ensureFilterDrawerMounted();
    if (drawerEl) {
      renderFilterDrawerContent();
      drawerEl.classList.remove('is-hidden');
      drawerEl.setAttribute('aria-hidden', 'false');
      syncAnkeMagicRailDrawerState();
      const firstInput = drawerEl.querySelector<HTMLElement>('input, select, button');
      firstInput?.focus();
    }
    syncMagicRailActions();
  }

  function toggleFilterDrawer(): void {
    if (isFilterDrawerOpen) closeFilterDrawer();
    else openFilterDrawer();
  }

  function ensureFilterDrawerMounted(): void {
    if (drawerEl) return;
    const panel = document.createElement('aside');
    panel.className = 'anke-rpa-drawer is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Bills Outstanding Filters & Aging Configuration');
    panel.setAttribute('aria-hidden', 'true');
    drawerEl = panel;
    unmountDrawerCleanup = mountAnkeMagicRailDrawer(panel, container);
  }

  function renderFilterDrawerContent(): void {
    if (!drawerEl) return;
    const isDefaultPreset =
      activeBuckets.length === 4 &&
      activeBuckets[0].maxDays === 30 &&
      activeBuckets[1].maxDays === 60 &&
      activeBuckets[2].maxDays === 90;
    const isShortPreset =
      activeBuckets.length === 4 &&
      activeBuckets[0].maxDays === 15 &&
      activeBuckets[1].maxDays === 30 &&
      activeBuckets[2].maxDays === 45;

    drawerEl.innerHTML = `
      <div class="anke-rpa-drawer-head">
        <div>
          <div class="anke-rpa-drawer-kicker">FILTER &amp; AGING</div>
          <h3 class="anke-rpa-drawer-title">Outstanding Controls</h3>
        </div>
        <button type="button" class="anke-rpa-drawer-close" data-rpa-drawer="close" title="Close (Esc)">✕</button>
      </div>

      <div class="anke-rpa-drawer-body">
        <div class="anke-rpa-field">
          <span class="anke-rpa-label">Statement Type (F5)</span>
          <div class="anke-rpa-seg">
            <button type="button" class="anke-rpa-seg-btn ${activeMode === 'RECEIVABLE' ? 'is-active' : ''}" data-rpa-drawer="mode-receivable">Receivable</button>
            <button type="button" class="anke-rpa-seg-btn ${activeMode === 'PAYABLE' ? 'is-active' : ''}" data-rpa-drawer="mode-payable">Payable</button>
          </div>
        </div>

        <div class="anke-rpa-field">
          <span class="anke-rpa-label">Display Layout (Alt+F1)</span>
          <div class="anke-rpa-seg">
            <button type="button" class="anke-rpa-seg-btn ${activeViewMode === 'BILL_WISE' ? 'is-active' : ''}" data-rpa-drawer="view-bill">Bill-Wise</button>
            <button type="button" class="anke-rpa-seg-btn ${activeViewMode === 'PARTY_WISE' ? 'is-active' : ''}" data-rpa-drawer="view-party">Party Summary</button>
          </div>
        </div>

        <div class="anke-rpa-field">
          <label class="anke-rpa-label" for="anke-rpa-party-search">Party Fuzzy Filter</label>
          <input
            id="anke-rpa-party-search"
            type="text"
            class="anke-rpa-input"
            placeholder="Filter party name or GSTIN..."
            value="${escapeAnkeHtml(partyQuery)}"
            data-rpa-drawer="party-query"
          />
        </div>

        <label class="anke-rpa-checkbox-row">
          <input type="checkbox" ${overdueOnly ? 'checked' : ''} data-rpa-drawer="overdue-only" />
          <span>Overdue Bills Only</span>
        </label>

        <label class="anke-rpa-checkbox-row">
          <input type="checkbox" ${showInterestColumn ? 'checked' : ''} data-rpa-drawer="show-interest" />
          <span>Show Accrued Interest (F12)</span>
        </label>

        <div class="anke-rpa-field">
          <span class="anke-rpa-label">Aging Basis</span>
          <div class="anke-rpa-seg">
            <button type="button" class="anke-rpa-seg-btn ${activeAgingBasis === 'BILL_DATE' ? 'is-active' : ''}" data-rpa-drawer="basis-bill">By Bill Date</button>
            <button type="button" class="anke-rpa-seg-btn ${activeAgingBasis === 'DUE_DATE' ? 'is-active' : ''}" data-rpa-drawer="basis-due">By Due Date</button>
          </div>
        </div>

        <div class="anke-rpa-field">
          <span class="anke-rpa-label">Aging Bucket Intervals (Days)</span>
          <div class="anke-rpa-preset-row">
            <button type="button" class="anke-rpa-preset-btn ${isDefaultPreset ? 'is-active' : ''}" data-rpa-drawer="preset-30">0-30-60-90</button>
            <button type="button" class="anke-rpa-preset-btn ${isShortPreset ? 'is-active' : ''}" data-rpa-drawer="preset-15">0-15-30-45</button>
          </div>
          <div class="anke-rpa-custom-bucket-row">
            <input
              type="text"
              class="anke-rpa-input"
              placeholder="e.g. 30, 60, 90"
              value="${escapeAnkeHtml(customBucketText)}"
              data-rpa-drawer="custom-buckets-input"
              aria-label="Custom aging bucket day breaks"
            />
            <button type="button" class="anke-rpa-apply-btn" data-rpa-drawer="apply-buckets">Apply</button>
          </div>
        </div>

        <div class="anke-rpa-field">
          <label class="anke-rpa-label" for="anke-rpa-drawer-asof">As-Of Date (F2)</label>
          <input
            id="anke-rpa-drawer-asof"
            type="date"
            class="anke-rpa-input"
            value="${escapeAnkeHtml(activeAsOfDate)}"
            data-rpa-drawer="as-of-date"
          />
        </div>
      </div>

      <div class="anke-rpa-drawer-foot">
        <button type="button" class="anke-rpa-reset-btn" data-rpa-drawer="reset">Reset Filters</button>
        <button type="button" class="anke-rpa-done-btn" data-rpa-drawer="close">Done</button>
      </div>
    `;

    // Wire drawer interactions cleanly
    drawerEl.querySelectorAll<HTMLElement>('[data-rpa-drawer="close"]').forEach((btn) => {
      btn.addEventListener('click', () => closeFilterDrawer());
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="mode-receivable"]')?.addEventListener('click', () => {
      activeMode = 'RECEIVABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="mode-payable"]')?.addEventListener('click', () => {
      activeMode = 'PAYABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="view-bill"]')?.addEventListener('click', () => {
      activeViewMode = 'BILL_WISE';
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="view-party"]')?.addEventListener('click', () => {
      activeViewMode = 'PARTY_WISE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
      renderFilterDrawerContent();
    });

    const partyInput = drawerEl.querySelector<HTMLInputElement>('[data-rpa-drawer="party-query"]');
    partyInput?.addEventListener('input', () => {
      partyQuery = partyInput.value;
      renderWorkspace();
    });

    const overdueChk = drawerEl.querySelector<HTMLInputElement>('[data-rpa-drawer="overdue-only"]');
    overdueChk?.addEventListener('change', () => {
      overdueOnly = overdueChk.checked;
      renderWorkspace();
    });

    const interestChk = drawerEl.querySelector<HTMLInputElement>('[data-rpa-drawer="show-interest"]');
    interestChk?.addEventListener('change', () => {
      showInterestColumn = interestChk.checked;
      renderWorkspace();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="basis-bill"]')?.addEventListener('click', () => {
      activeAgingBasis = 'BILL_DATE';
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="basis-due"]')?.addEventListener('click', () => {
      activeAgingBasis = 'DUE_DATE';
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="preset-30"]')?.addEventListener('click', () => {
      activeBuckets = DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));
      customBucketText = '30, 60, 90';
      renderWorkspace();
      renderFilterDrawerContent();
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="preset-15"]')?.addEventListener('click', () => {
      activeBuckets = SHORT_CYCLE_AGING_BUCKETS.map((b) => ({ ...b }));
      customBucketText = '15, 30, 45';
      renderWorkspace();
      renderFilterDrawerContent();
    });

    const bucketInput = drawerEl.querySelector<HTMLInputElement>(
      '[data-rpa-drawer="custom-buckets-input"]'
    );
    const applyCustomBuckets = (): void => {
      if (!bucketInput) return;
      customBucketText = bucketInput.value;
      activeBuckets = parseCustomAgingBuckets(customBucketText);
      customBucketText = activeBuckets
        .filter((b) => b.maxDays !== null)
        .map((b) => String(b.maxDays))
        .join(', ');
      renderWorkspace();
      renderFilterDrawerContent();
      showToast('Aging intervals updated.', 'info', 2000);
    };

    drawerEl
      .querySelector<HTMLElement>('[data-rpa-drawer="apply-buckets"]')
      ?.addEventListener('click', applyCustomBuckets);
    bucketInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        applyCustomBuckets();
      }
    });

    const asOfInput = drawerEl.querySelector<HTMLInputElement>('[data-rpa-drawer="as-of-date"]');
    asOfInput?.addEventListener('change', () => {
      if (asOfInput.value) {
        activeAsOfDate = normalizeIsoDate(asOfInput.value, activeAsOfDate);
        renderWorkspace();
      }
    });

    drawerEl.querySelector<HTMLElement>('[data-rpa-drawer="reset"]')?.addEventListener('click', () => {
      overdueOnly = false;
      partyQuery = '';
      drilledPartyId = null;
      drilledPartyName = null;
      activeAgingBasis = 'BILL_DATE';
      activeBuckets = DEFAULT_AGING_BUCKETS.map((b) => ({ ...b }));
      customBucketText = '30, 60, 90';
      showInterestColumn = false;
      renderWorkspace();
      renderFilterDrawerContent();
      showToast('Outstanding filters reset.', 'info', 2000);
    });
  }

  function doExportCsv(): void {
    const report = currentReport ?? recomputeReport();
    const csv = buildBillsOutstandingCsv(report, {
      viewMode: activeViewMode,
      showInterest: showInterestColumn,
      companyName,
    });
    const slug = activeMode === 'PAYABLE' ? 'bills-payable' : 'bills-receivable';
    const viewSlug = activeViewMode === 'PARTY_WISE' ? 'party-summary' : 'bill-wise';
    triggerCsvDownload(`${slug}-${viewSlug}-${report.asOfDate}.csv`, csv);
    showToast(
      `Exported ${report.mode === 'PAYABLE' ? 'Bills Payable' : 'Bills Receivable'} CSV (${report.totalBillCount} open bills).`,
      'success',
      2000
    );
  }

  function doPrintA4(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('Prepared A4 print view for Bills Outstanding.', 'info', 2000);
  }

  function handleStepBack(): void {
    if (isFilterDrawerOpen) {
      closeFilterDrawer();
      return;
    }
    if (showDateBar) {
      showDateBar = false;
      renderWorkspace();
      return;
    }
    if (activeTrailBill) {
      activeTrailBill = null;
      renderWorkspace();
      return;
    }
    if (drilledPartyId) {
      drilledPartyId = null;
      drilledPartyName = null;
      activeViewMode = 'PARTY_WISE';
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  }

  function syncMagicRailActions(): void {
    const title = activeMode === 'PAYABLE' ? 'Bills Payable' : 'Bills Receivable';
    const actions: AnkeMagicRailAction[] = [
      {
        id: 'rpa-rail-f5',
        shortcut: 'F5',
        label: activeMode === 'RECEIVABLE' ? 'Bills Payable' : 'Bills Receivable',
        active: false,
        onClick: () => {
          activeMode = activeMode === 'RECEIVABLE' ? 'PAYABLE' : 'RECEIVABLE';
          drilledPartyId = null;
          drilledPartyName = null;
          activeTrailBill = null;
          renderWorkspace();
        },
      },
      {
        id: 'rpa-rail-altf1',
        shortcut: 'Alt+F1',
        label: activeViewMode === 'BILL_WISE' ? 'Party Summary' : 'Bill-Wise View',
        active: activeViewMode === 'PARTY_WISE',
        onClick: () => {
          activeViewMode = activeViewMode === 'BILL_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
          drilledPartyId = null;
          drilledPartyName = null;
          activeTrailBill = null;
          renderWorkspace();
        },
      },
      {
        id: 'rpa-rail-f2',
        shortcut: 'F2',
        label: 'As-Of Date',
        active: showDateBar,
        onClick: () => {
          showDateBar = !showDateBar;
          renderWorkspace();
        },
      },
      {
        id: 'rpa-rail-f12',
        shortcut: 'F12',
        label: showInterestColumn ? 'Hide Interest' : 'Accrued Interest',
        active: showInterestColumn,
        onClick: () => {
          showInterestColumn = !showInterestColumn;
          renderWorkspace();
        },
      },
      {
        id: 'rpa-rail-ctrlf',
        shortcut: 'Ctrl+F',
        label: 'Filter & Aging',
        active: isFilterDrawerOpen,
        onClick: () => toggleFilterDrawer(),
      },
      {
        id: 'rpa-rail-alte',
        shortcut: 'Alt+E',
        label: 'Export CSV',
        onClick: () => doExportCsv(),
      },
      {
        id: 'rpa-rail-ctrlp',
        shortcut: 'Ctrl+P',
        label: 'Print A4',
        onClick: () => doPrintA4(),
      },
      {
        id: 'rpa-rail-esc',
        shortcut: 'Esc',
        label: 'Back / Close',
        onClick: () => handleStepBack(),
      },
    ];

    setAnkeMagicRailReportActions(title, actions);
  }

  function renderTrailPanel(host: HTMLElement, bill: AnkeOutstandingBillRow): void {
    const trailCard = document.createElement('section');
    trailCard.className = 'anke-rpa-trail-card';
    trailCard.setAttribute('aria-label', `Bill Settlement Trail for ${bill.refName}`);

    const events = bill.settlementTrail;
    const rowsHtml =
      events.length === 0
        ? `<tr><td colspan="7" class="anke-rpa-empty">No linked settlement events recorded for this reference.</td></tr>`
        : events
            .map((ev, idx) => {
              const isFocused = idx === activeTrailFocusIdx;
              const isSettlement = ev.effect === 'SETTLEMENT';
              return `
                <tr class="anke-rpa-trail-row ${isFocused ? 'is-focused' : ''}" data-rpa-trail-idx="${idx}" tabindex="0">
                  <td class="anke-num">${escapeAnkeHtml(formatDisplayDate(ev.date))}</td>
                  <td><span class="anke-rpa-ref-tag ${isSettlement ? 'is-agst' : 'is-new'}">${escapeAnkeHtml(ev.refType)}</span></td>
                  <td>${escapeAnkeHtml(ev.voucherType)}</td>
                  <td class="anke-num">${escapeAnkeHtml(ev.voucherNo)}</td>
                  <td class="anke-num">${isSettlement ? `− ${escapeAnkeHtml(formatAmt(ev.amount))}` : escapeAnkeHtml(formatAmt(ev.amount))}</td>
                  <td class="anke-num anke-rpa-strong">${escapeAnkeHtml(formatAmt(ev.runningPending))} ${escapeAnkeHtml(bill.side)}</td>
                  <td>${
                    ev.voucherId && options.onOpenVoucher
                      ? `<button type="button" class="anke-rpa-open-vch-btn" data-rpa-open-vch="${escapeAnkeHtml(ev.voucherId)}" data-rpa-open-type="${escapeAnkeHtml(ev.voucherType)}">Open Voucher</button>`
                      : `<span class="anke-rpa-muted">${escapeAnkeHtml(ev.narration || 'Opening')}</span>`
                  }</td>
                </tr>
              `;
            })
            .join('');

    trailCard.innerHTML = `
      <div class="anke-rpa-trail-head">
        <div>
          <div class="anke-rpa-trail-kicker">BILL SETTLEMENT TRAIL · ${escapeAnkeHtml(bill.ledgerName)}</div>
          <h3 class="anke-rpa-trail-title">Ref. ${escapeAnkeHtml(bill.refName)} · Pending ₹${escapeAnkeHtml(formatAmt(bill.pendingAmount))} ${escapeAnkeHtml(bill.side)}</h3>
          <div class="anke-rpa-trail-meta">
            <span>Bill Date: ${escapeAnkeHtml(formatDisplayDate(bill.billDate))}</span>
            <span>·</span>
            <span>Due On: ${escapeAnkeHtml(formatDisplayDate(bill.dueDate))}</span>
            <span>·</span>
            <span>Age: ${bill.ageDays}d</span>
            <span>·</span>
            <span class="${bill.isOverdue ? 'anke-rpa-overdue-text' : ''}">Overdue: ${bill.overdueDays}d</span>
            ${
              bill.accruedInterest > 0
                ? `<span>·</span><span class="anke-rpa-overdue-text">Accrued Interest: ₹${escapeAnkeHtml(formatAmt(bill.accruedInterest))} (${bill.interestRatePercent}% p.a.)</span>`
                : ''
            }
          </div>
        </div>
        <button type="button" class="anke-rpa-btn" data-rpa-action="close-trail">Back to Register (Esc)</button>
      </div>
      <div class="anke-rpa-trail-table-wrap">
        <table class="anke-rpa-trail-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Allocation</th>
              <th>Voucher Type</th>
              <th>Voucher No.</th>
              <th class="anke-num">Amount (₹)</th>
              <th class="anke-num">Running Pending (₹)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
    `;

    trailCard.querySelector<HTMLElement>('[data-rpa-action="close-trail"]')?.addEventListener('click', () => {
      activeTrailBill = null;
      renderWorkspace();
    });

    trailCard.querySelectorAll<HTMLElement>('[data-rpa-open-vch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vId = btn.dataset.rpaOpenVch || '';
        const vType = btn.dataset.rpaOpenType || 'Journal';
        if (vId && options.onOpenVoucher) {
          options.onOpenVoucher(vId, vType);
        }
      });
    });

    trailCard.querySelectorAll<HTMLTableRowElement>('[data-rpa-trail-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const idx = Number(row.dataset.rpaTrailIdx || 0);
        activeTrailFocusIdx = idx;
        trailCard.querySelectorAll('.anke-rpa-trail-row').forEach((r, i) => {
          r.classList.toggle('is-focused', i === idx);
        });
      });
      row.addEventListener('dblclick', () => {
        const idx = Number(row.dataset.rpaTrailIdx || 0);
        const ev = events[idx];
        if (ev?.voucherId && options.onOpenVoucher) {
          options.onOpenVoucher(ev.voucherId, ev.voucherType);
        }
      });
    });

    host.appendChild(trailCard);
  }

  function renderWorkspace(): void {
    if (destroyed) return;

    const report = recomputeReport();

    tableHandle?.destroy();
    tableHandle = null;
    shellHandles?.destroy();
    shellHandles = null;

    const modeTitle = activeMode === 'PAYABLE' ? 'Bills Payable' : 'Bills Receivable';
    const modeBadge = activeMode === 'PAYABLE' ? 'BILLS PAYABLE' : 'BILLS RECEIVABLE';
    const basisText = activeAgingBasis === 'DUE_DATE' ? 'Aging by Due Date' : 'Aging by Bill Date';
    const scopeSuffix = drilledPartyName ? ` — ${drilledPartyName}` : '';

    shellHandles = renderAnkeShell({
      container,
      screenBadge: modeBadge,
      screenTitle: `${companyName} — ${modeTitle} Outstanding${scopeSuffix}`,
      topbarMetaHtml: `
        <span>As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(basisText)}</span>
        <span aria-hidden="true">·</span>
        <span>${report.totalBillCount} Open Bills (${report.overdueBillCount} Overdue)</span>
      `,
      topbarShortcuts: [
        {
          id: 'rpa-top-f5',
          shortcut: 'F5',
          label: activeMode === 'RECEIVABLE' ? 'Payable' : 'Receivable',
          variant: 'topbar',
        },
        {
          id: 'rpa-top-altf1',
          shortcut: 'Alt+F1',
          label: activeViewMode === 'BILL_WISE' ? 'Party Summary' : 'Bill-Wise',
          variant: 'topbar',
        },
        { id: 'rpa-top-f12', shortcut: 'F12', label: 'Interest', variant: 'topbar' },
        { id: 'rpa-top-ctrlf', shortcut: 'Ctrl+F', label: 'Filter', variant: 'topbar' },
        { id: 'rpa-top-alte', shortcut: 'Alt+E', label: 'CSV', variant: 'topbar' },
        { id: 'rpa-top-ctrlp', shortcut: 'Ctrl+P', label: 'Print', variant: 'topbar' },
      ],
      sidebarSections: [],
      footerActions: [
        {
          id: 'rpa-foot-f5',
          shortcut: 'F5',
          label: activeMode === 'RECEIVABLE' ? 'Switch to Payable' : 'Switch to Receivable',
          onClick: () => {
            activeMode = activeMode === 'RECEIVABLE' ? 'PAYABLE' : 'RECEIVABLE';
            drilledPartyId = null;
            drilledPartyName = null;
            activeTrailBill = null;
            renderWorkspace();
          },
        },
        {
          id: 'rpa-foot-altf1',
          shortcut: 'Alt+F1',
          label: activeViewMode === 'BILL_WISE' ? 'Party Summary' : 'Bill-Wise',
          onClick: () => {
            activeViewMode = activeViewMode === 'BILL_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
            drilledPartyId = null;
            drilledPartyName = null;
            activeTrailBill = null;
            renderWorkspace();
          },
        },
        {
          id: 'rpa-foot-ctrlf',
          shortcut: 'Ctrl+F',
          label: 'Filter & Aging',
          onClick: () => toggleFilterDrawer(),
        },
        {
          id: 'rpa-foot-alte',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => doExportCsv(),
        },
        {
          id: 'rpa-foot-esc',
          shortcut: 'Esc',
          label: 'Back',
          onClick: () => handleStepBack(),
        },
      ],
    });

    syncMagicRailActions();

    const host = shellHandles.mainEl ?? container;
    const wrap = document.createElement('div');
    wrap.className = 'anke-rpa-wrap';

    // Active Filter Summary Indicators (plain text — zero pill spam)
    const activeFilterNotes: string[] = [];
    if (overdueOnly) activeFilterNotes.push('Overdue Only');
    if (partyQuery.trim()) activeFilterNotes.push(`Party: "${partyQuery.trim()}"`);
    if (drilledPartyName) activeFilterNotes.push(`Drilled Party: ${drilledPartyName}`);
    if (showInterestColumn) activeFilterNotes.push('Accrued Interest Enabled');

    const bucketCardsHtml = report.bucketSummaries
      .map((s, idx) => {
        const isLastBucket = idx === report.bucketSummaries.length - 1;
        const isAlert = isLastBucket && s.amountPaise > 0;
        return `
          <div class="anke-rpa-bucket-cell ${isAlert ? 'is-alert' : ''}">
            <div class="anke-rpa-bucket-label">${escapeAnkeHtml(s.bucket.label)}</div>
            <div class="anke-rpa-bucket-val anke-num">₹${escapeAnkeHtml(formatAmt(s.amount))}</div>
            <div class="anke-rpa-bucket-meta">${s.billCount} bill${s.billCount === 1 ? '' : 's'} · ${s.percentOfTotal.toFixed(1)}%</div>
          </div>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <div class="anke-rpa-toolbar anke-no-print">
        <div class="anke-rpa-title-block">
          <h2 class="anke-rpa-title">
            ${escapeAnkeHtml(modeTitle)} ${activeViewMode === 'PARTY_WISE' ? '— Party-Wise Summary' : '— Bill-Wise Register'}${escapeAnkeHtml(scopeSuffix)}
          </h2>
          <div class="anke-rpa-subtitle">
            <span>As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(basisText)}</span>
            ${
              activeFilterNotes.length > 0
                ? `<span>·</span><span class="anke-rpa-filter-note">${escapeAnkeHtml(activeFilterNotes.join(' | '))}</span>`
                : ''
            }
          </div>
        </div>
        <div class="anke-rpa-controls">
          <button type="button" class="anke-rpa-mode-btn ${activeMode === 'RECEIVABLE' ? 'is-active' : ''}" data-rpa-action="mode-receivable">Receivable (F5)</button>
          <button type="button" class="anke-rpa-mode-btn ${activeMode === 'PAYABLE' ? 'is-active' : ''}" data-rpa-action="mode-payable">Payable (F5)</button>
          <button type="button" class="anke-rpa-mode-btn ${activeViewMode === 'PARTY_WISE' ? 'is-active' : ''}" data-rpa-action="toggle-view">${activeViewMode === 'BILL_WISE' ? 'Party Summary (Alt+F1)' : 'Bill-Wise (Alt+F1)'}</button>
          <button type="button" class="anke-rpa-mode-btn ${showInterestColumn ? 'is-active' : ''}" data-rpa-action="toggle-interest">Interest (F12)</button>
          <button type="button" class="anke-rpa-mode-btn ${isFilterDrawerOpen ? 'is-active' : ''}" data-rpa-action="open-filter">Filter &amp; Aging (Ctrl+F)</button>
        </div>
      </div>

      ${
        showDateBar
          ? `
        <div class="anke-rpa-date-bar anke-no-print">
          <label class="anke-rpa-date-label" for="anke-rpa-asof-input">As-Of Date (F2):</label>
          <input id="anke-rpa-asof-input" type="date" class="anke-rpa-date-input" value="${escapeAnkeHtml(activeAsOfDate)}" />
          <button type="button" class="anke-rpa-btn is-primary" data-rpa-action="apply-date">Apply</button>
          <button type="button" class="anke-rpa-btn" data-rpa-action="close-date">Cancel (Esc)</button>
        </div>
      `
          : ''
      }

      <div class="anke-rpa-print-header">
        <div class="anke-rpa-print-co">${escapeAnkeHtml(companyName)}</div>
        <div class="anke-rpa-print-title">${escapeAnkeHtml(modeTitle)} Outstanding &amp; Aging Schedule</div>
        <div class="anke-rpa-print-meta">As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))} · ${escapeAnkeHtml(basisText)} · FY ${escapeAnkeHtml(report.fyKey.replace('_', '-'))}</div>
      </div>

      <section class="anke-rpa-kpi-strip" aria-label="Outstanding Summary">
        <div class="anke-rpa-kpi-card">
          <div class="anke-rpa-kpi-label">Total Pending (${activeMode === 'PAYABLE' ? 'Cr' : 'Dr'})</div>
          <div class="anke-rpa-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.grandPendingTotal))}</div>
          <div class="anke-rpa-kpi-sub">${report.totalBillCount} open bill${report.totalBillCount === 1 ? '' : 's'} · Opening ₹${escapeAnkeHtml(formatAmt(report.grandOpeningTotal))}</div>
        </div>
        <div class="anke-rpa-kpi-card ${report.grandOverduePaise > 0 ? 'is-overdue' : ''}">
          <div class="anke-rpa-kpi-label">Overdue Exposure</div>
          <div class="anke-rpa-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.grandOverdueTotal))}</div>
          <div class="anke-rpa-kpi-sub">${report.overdueBillCount} overdue bill${report.overdueBillCount === 1 ? '' : 's'} past due date</div>
        </div>
        ${
          showInterestColumn
            ? `
          <div class="anke-rpa-kpi-card ${report.grandAccruedInterestPaise > 0 ? 'is-overdue' : ''}">
            <div class="anke-rpa-kpi-label">Accrued Overdue Interest</div>
            <div class="anke-rpa-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.grandAccruedInterest))}</div>
            <div class="anke-rpa-kpi-sub">Computed from ledger credit days &amp; interest %</div>
          </div>
        `
            : ''
        }
      </section>

      <section class="anke-rpa-aging-bar" aria-label="Multi-Bucket Aging Analysis">
        <div class="anke-rpa-aging-bar-head">
          <span class="anke-rpa-aging-heading">AGING SCHEDULE (${escapeAnkeHtml(basisText.toUpperCase())})</span>
          <span class="anke-rpa-aging-grand anke-num">Total: ₹${escapeAnkeHtml(formatAmt(report.grandPendingTotal))}</span>
        </div>
        <div class="anke-rpa-bucket-grid">
          ${bucketCardsHtml}
        </div>
      </section>

      <div class="anke-rpa-table-stage" data-rpa-stage></div>

      <footer class="anke-rpa-grand-footer" aria-label="Pinned Grand Total">
        <div class="anke-rpa-grand-label">
          Grand Total (${report.totalBillCount} Open Bills · ${report.partySummaries.length} Parties)
        </div>
        <div class="anke-rpa-grand-metrics anke-num">
          <span>Opening: <strong>₹${escapeAnkeHtml(formatAmt(report.grandOpeningTotal))}</strong></span>
          <span>Pending: <strong>₹${escapeAnkeHtml(formatAmt(report.grandPendingTotal))} ${activeMode === 'PAYABLE' ? 'Cr' : 'Dr'}</strong></span>
          <span class="${report.grandOverduePaise > 0 ? 'anke-rpa-overdue-text' : ''}">Overdue: <strong>₹${escapeAnkeHtml(formatAmt(report.grandOverdueTotal))}</strong></span>
          ${
            showInterestColumn
              ? `<span class="${report.grandAccruedInterestPaise > 0 ? 'anke-rpa-overdue-text' : ''}">Interest: <strong>₹${escapeAnkeHtml(formatAmt(report.grandAccruedInterest))}</strong></span>`
              : ''
          }
        </div>
      </footer>
    `;

    host.appendChild(wrap);

    // Bind toolbar actions
    wrap.querySelector<HTMLElement>('[data-rpa-action="mode-receivable"]')?.addEventListener('click', () => {
      activeMode = 'RECEIVABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
    });
    wrap.querySelector<HTMLElement>('[data-rpa-action="mode-payable"]')?.addEventListener('click', () => {
      activeMode = 'PAYABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
    });
    wrap.querySelector<HTMLElement>('[data-rpa-action="toggle-view"]')?.addEventListener('click', () => {
      activeViewMode = activeViewMode === 'BILL_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
    });
    wrap.querySelector<HTMLElement>('[data-rpa-action="toggle-interest"]')?.addEventListener('click', () => {
      showInterestColumn = !showInterestColumn;
      renderWorkspace();
    });
    wrap.querySelector<HTMLElement>('[data-rpa-action="open-filter"]')?.addEventListener('click', () => {
      toggleFilterDrawer();
    });

    if (showDateBar) {
      const dateInput = wrap.querySelector<HTMLInputElement>('#anke-rpa-asof-input');
      wrap.querySelector<HTMLElement>('[data-rpa-action="apply-date"]')?.addEventListener('click', () => {
        if (dateInput?.value) {
          activeAsOfDate = normalizeIsoDate(dateInput.value, activeAsOfDate);
          showDateBar = false;
          renderWorkspace();
        }
      });
      wrap.querySelector<HTMLElement>('[data-rpa-action="close-date"]')?.addEventListener('click', () => {
        showDateBar = false;
        renderWorkspace();
      });
      dateInput?.focus();
    }

    const stage = wrap.querySelector<HTMLElement>('[data-rpa-stage]');
    if (!stage) return;

    // Render either Bill Settlement Trail or Virtual-Scrolled Table
    if (activeTrailBill) {
      renderTrailPanel(stage, activeTrailBill);
      return;
    }

    if (activeViewMode === 'PARTY_WISE') {
      const partyCols: AnkeVirtualColumn<AnkePartyOutstandingSummaryRow>[] = [
        {
          key: 'party',
          label: 'Party Name',
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            `<span class="anke-rpa-party-name">${escapeAnkeHtml(row.ledgerName)}</span>`,
        },
        {
          key: 'bills',
          label: 'Bills',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            `<span>${row.billCount}${row.overdueBillCount > 0 ? ` <em class="anke-rpa-overdue-text">(${row.overdueBillCount})</em>` : ''}</span>`,
        },
        {
          key: 'opening',
          label: 'Opening (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            escapeAnkeHtml(formatAmt(row.openingAmount)),
        },
        {
          key: 'pending',
          label: 'Pending (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            `<span class="anke-rpa-strong">${escapeAnkeHtml(formatAmt(row.pendingAmount))}</span>`,
        },
        ...report.buckets.map<AnkeVirtualColumn<AnkePartyOutstandingSummaryRow>>((bucket) => ({
          key: `bucket-${bucket.id}`,
          label: bucket.shortLabel,
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) => {
            const val = row.bucketAmounts[bucket.id] ?? 0;
            return val > 0 ? escapeAnkeHtml(formatAmt(val)) : '<span class="anke-rpa-zero">—</span>';
          },
        })),
        {
          key: 'overdue',
          label: 'Overdue (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            row.overduePaise > 0
              ? `<span class="anke-rpa-overdue-text">${escapeAnkeHtml(formatAmt(row.overdueAmount))}</span>`
              : '<span class="anke-rpa-zero">—</span>',
        },
      ];

      if (showInterestColumn) {
        partyCols.push({
          key: 'interest',
          label: 'Interest (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkePartyOutstandingSummaryRow) =>
            row.accruedInterestPaise > 0
              ? `<span class="anke-rpa-overdue-text">${escapeAnkeHtml(formatAmt(row.accruedInterest))}</span>`
              : '<span class="anke-rpa-zero">—</span>',
        });
      }

      tableHandle = createVirtualScrollTable<AnkePartyOutstandingSummaryRow>(stage, {
        columns: partyCols,
        items: report.partySummaries,
        rowHeight: 36,
        viewportHeight: 420,
        ariaLabel: `${modeTitle} Party-Wise Summary`,
        emptyTitle: `No open ${modeTitle.toLowerCase()}`,
        emptySubtitle: 'Adjust filters or As-Of Date to view outstanding parties.',
        onSelectRow: (partyRow: AnkePartyOutstandingSummaryRow) => {
          drilledPartyId = partyRow.ledgerId;
          drilledPartyName = partyRow.ledgerName;
          activeViewMode = 'BILL_WISE';
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;
    } else {
      const billCols: AnkeVirtualColumn<AnkeOutstandingBillRow>[] = [
        {
          key: 'billDate',
          label: 'Bill Date',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            escapeAnkeHtml(formatDisplayDate(row.billDate)),
        },
        {
          key: 'refName',
          label: 'Ref. No.',
          renderCell: (row: AnkeOutstandingBillRow) =>
            `<span class="anke-rpa-ref-name">${escapeAnkeHtml(row.refName)}</span>`,
        },
        {
          key: 'partyName',
          label: 'Party Name',
          renderCell: (row: AnkeOutstandingBillRow) =>
            `<span class="anke-rpa-party-name">${escapeAnkeHtml(row.ledgerName)}</span>${
              row.isMsme43BhAtRisk
                ? ` <span class="anke-rpa-msme-flag" title="MSME 43B(h) statutory limit">43B(h)</span>`
                : ''
            }`,
        },
        {
          key: 'opening',
          label: 'Opening Amount (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            escapeAnkeHtml(formatAmt(row.openingAmount)),
        },
        {
          key: 'pending',
          label: 'Pending Amount (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            `<span class="anke-rpa-strong ${row.isOverdue ? 'anke-rpa-overdue-text' : ''}">${escapeAnkeHtml(formatAmt(row.pendingAmount))}</span>`,
        },
        {
          key: 'dueDate',
          label: 'Due On',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            `<span class="${row.isOverdue ? 'anke-rpa-overdue-text' : ''}">${escapeAnkeHtml(formatDisplayDate(row.dueDate))}</span>`,
        },
        {
          key: 'ageDays',
          label: 'Age (Days)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) => `${row.ageDays}`,
        },
        {
          key: 'overdueDays',
          label: 'Overdue by Days',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            row.overdueDays > 0
              ? `<span class="anke-rpa-overdue-badge">${row.overdueDays} d</span>`
              : '<span class="anke-rpa-zero">0</span>',
        },
      ];

      if (showInterestColumn) {
        billCols.push({
          key: 'accruedInterest',
          label: 'Accrued Interest (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row: AnkeOutstandingBillRow) =>
            row.accruedInterestPaise > 0
              ? `<span class="anke-rpa-overdue-text">${escapeAnkeHtml(formatAmt(row.accruedInterest))}</span>`
              : '<span class="anke-rpa-zero">—</span>',
        });
      }

      tableHandle = createVirtualScrollTable<AnkeOutstandingBillRow>(stage, {
        columns: billCols,
        items: report.bills,
        rowHeight: 36,
        viewportHeight: 420,
        ariaLabel: `${modeTitle} Bill-Wise Register`,
        emptyTitle: `No open ${modeTitle.toLowerCase()} bills`,
        emptySubtitle: `All bills settled as on ${formatDisplayDate(report.asOfDate)}.`,
        onSelectRow: (billRow: AnkeOutstandingBillRow) => {
          activeTrailBill = billRow;
          activeTrailFocusIdx = 0;
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;
    }
  }

  // Attach Universal Anke Keyboard Shortcuts
  keyboardHandle = attachUniversalAnkeKeyboard(container, {
    onEscape: () => handleStepBack(),
    onPrint: () => doPrintA4(),
  });

  // Report Function & Modifier Shortcuts + Settlement Trail Navigation
  const onDocumentKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed || !ev || typeof ev.key !== 'string') return;
    const key = ev.key;
    const isMod = ev.ctrlKey || ev.metaKey;

    if (key === 'F5' && !isMod && !ev.altKey) {
      ev.preventDefault();
      activeMode = activeMode === 'RECEIVABLE' ? 'PAYABLE' : 'RECEIVABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
      return;
    }

    if (ev.altKey && key === 'F1') {
      ev.preventDefault();
      activeViewMode = activeViewMode === 'BILL_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
      return;
    }

    if (key === 'F2' && !isMod && !ev.altKey) {
      ev.preventDefault();
      showDateBar = !showDateBar;
      renderWorkspace();
      return;
    }

    if (key === 'F12' && !isMod && !ev.altKey) {
      ev.preventDefault();
      showInterestColumn = !showInterestColumn;
      renderWorkspace();
      return;
    }

    if (isMod && (key === 'f' || key === 'F')) {
      ev.preventDefault();
      toggleFilterDrawer();
      return;
    }

    if (ev.altKey && (key === 'e' || key === 'E')) {
      ev.preventDefault();
      doExportCsv();
      return;
    }

    if (isMod && (key === 'p' || key === 'P')) {
      ev.preventDefault();
      doPrintA4();
      return;
    }

    if (activeTrailBill && !isFilterDrawerOpen) {
      const events = activeTrailBill.settlementTrail;
      if (events.length === 0) return;

      if (key === 'ArrowDown') {
        ev.preventDefault();
        activeTrailFocusIdx = Math.min(events.length - 1, activeTrailFocusIdx + 1);
        renderWorkspace();
      } else if (key === 'ArrowUp') {
        ev.preventDefault();
        activeTrailFocusIdx = Math.max(0, activeTrailFocusIdx - 1);
        renderWorkspace();
      } else if (key === 'Enter') {
        const chosen = events[activeTrailFocusIdx];
        if (chosen?.voucherId && options.onOpenVoucher) {
          ev.preventDefault();
          options.onOpenVoucher(chosen.voucherId, chosen.voucherType);
        }
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  await fetchVaultData();
  renderWorkspace();

  return {
    destroy: () => {
      destroyed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
      keyboardHandle?.destroy();
      keyboardHandle = null;
      tableHandle?.destroy();
      tableHandle = null;
      unmountDrawerCleanup?.();
      unmountDrawerCleanup = null;
      drawerEl = null;
      clearAnkeMagicRailReportActions();
      shellHandles?.destroy();
      shellHandles = null;
    },
    refresh: async () => {
      await fetchVaultData();
      renderWorkspace();
    },
    getReport: () => currentReport,
    setMode: (mode: AnkeOutstandingMode) => {
      activeMode = mode === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
    },
    setViewMode: (viewMode: AnkeOutstandingViewMode) => {
      activeViewMode = viewMode === 'PARTY_WISE' ? 'PARTY_WISE' : 'BILL_WISE';
      drilledPartyId = null;
      drilledPartyName = null;
      activeTrailBill = null;
      renderWorkspace();
    },
    toggleInterestColumn: () => {
      showInterestColumn = !showInterestColumn;
      renderWorkspace();
    },
    openFilterDrawer,
    closeFilterDrawer,
  };
}
