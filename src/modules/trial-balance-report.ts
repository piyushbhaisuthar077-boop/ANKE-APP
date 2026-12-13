/**
 * ============================================================================
 * ANKE CLOUD OS — FULL-WIDTH TRIAL BALANCE REPORT & 4-LEVEL DRILL-DOWN ENGINE
 * ============================================================================
 * Domain 8 (Part 2 — Module 1): Statutory Trial Balance & Audit Drill-Down
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + 100% Full-Width Canvas +
 *                   Left-Overlay Fuzzy Search & Filter Drawer (`left: 0; z-index: 40`)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold active row)
 *  - Rule 3 & 9   : Universal 4-way keyboard engine (↑/↓ row nav, Enter 4-level
 *                   drill-down, F5 Group-wise vs Flat Ledger-wise, Alt+F1
 *                   expand/collapse all groups, F12 Opening & Transactions
 *                   columns, F2 date range, Alt+F2 FY switch, Ctrl+F drawer,
 *                   Alt+E CSV export, Ctrl+P A4 print, Esc step-back)
 *  - Rule 18 & 19 : Virtual-scrolled ledger & group rows (`createVirtualScrollTable`)
 *                   + instant fuzzy search (`renderFuzzySelectionList`) + 4-level
 *                   drill-down (Group -> Ledger Monthly Summary -> Ledger Vouchers
 *                   -> Voucher Alteration)
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (`showToast`)
 *  - Rule 33      : Excludes PENDING_APPROVAL, Optional, Memorandum, Cancelled,
 *                   Deleted, unregularized PDC, and non-accounting orders/challans
 *  - Rule 39      : Exact 1-paisa (₹0.01) integer-paise arithmetic everywhere
 *  - Rule 67 & 92 : AES-256 encrypted `.anke` vault partitions + O(1) Map lookups
 *  - Rule 69      : Rich Maroon (#800000) Opening Balance Difference alert via
 *                   `computeOpeningBalanceSummary` & `renderOpeningBalanceDifferenceBannerHtml`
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
  AnkeLedgerRecord,
  AnkePostingEntry,
  AnkeVoucherRecord,
  roundToPaise,
  sanitizeCsvCell,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeMagicRailAction,
  AnkeShellHandles,
  AnkeSidebarSection,
  attachUniversalAnkeKeyboard,
  clearAnkeMagicRailReportActions,
  escapeAnkeHtml,
  mountAnkeMagicRailDrawer,
  renderAnkeShell,
  setAnkeMagicRailReportActions,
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
import {
  AnkeAccountGroup,
  AnkeAccountGroupNature,
  AnkeOpeningBalanceSummary,
  computeOpeningBalanceSummary,
  formatInrAmount,
  renderOpeningBalanceDifferenceBannerHtml,
} from './chart-of-accounts';
import { AnkeLedgerMasterRecord, loadAllLedgers } from './ledger-master';
import { isRecordFinalizedForReports } from './governance-maker-checker-and-editlog';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import { getActiveCompanyContext } from './company-manager';

// ============================================================================
// Constants & Types
// ============================================================================

export type AnkeTrialBalanceViewMode = 'GROUP' | 'LEDGER';

export type AnkeTrialBalanceDrillLevel =
  | 'TRIAL_BALANCE'
  | 'LEDGER_MONTHLY'
  | 'LEDGER_VOUCHERS';

export interface AnkeTrialBalanceLedgerMetrics {
  ledgerId: string;
  ledgerName: string;
  groupId: string;
  groupName: string;
  primaryGroupId: string;
  primaryGroupName: string;
  nature: AnkeAccountGroupNature;
  openingNetDrPaise: number;
  openingDebit: number;
  openingCredit: number;
  periodDebitPaise: number;
  periodCreditPaise: number;
  periodDebit: number;
  periodCredit: number;
  closingNetDrPaise: number;
  closingDebit: number;
  closingCredit: number;
  voucherCount: number;
  hasActivityOrBalance: boolean;
}

export interface AnkeTrialBalanceGroupMetrics {
  groupId: string;
  groupName: string;
  parentId: string | null;
  nature: AnkeAccountGroupNature;
  isPrimary: boolean;
  depth: number;
  childGroupIds: string[];
  directLedgerIds: string[];
  openingNetDrPaise: number;
  openingDebit: number;
  openingCredit: number;
  periodDebitPaise: number;
  periodCreditPaise: number;
  periodDebit: number;
  periodCredit: number;
  closingNetDrPaise: number;
  closingDebit: number;
  closingCredit: number;
  ledgerCount: number;
  hasActivityOrBalance: boolean;
}

export interface AnkeTrialBalanceOpeningDiffRow {
  label: string;
  amount: number;
  amountPaise: number;
  side: AnkeEntrySide;
  openingDebit: number;
  openingCredit: number;
  closingDebit: number;
  closingCredit: number;
}

export interface AnkeTrialBalanceTotals {
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
  rawClosingDebit: number;
  rawClosingCredit: number;
  closingDifferencePaise: number;
  isBalanced: boolean;
  isNaturallyBalanced: boolean;
}

export interface AnkeTrialBalanceReport {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  fromDate: string;
  toDate: string;
  rootGroupIds: string[];
  groupsById: Map<string, AnkeTrialBalanceGroupMetrics>;
  ledgersById: Map<string, AnkeTrialBalanceLedgerMetrics>;
  allLedgersSorted: AnkeTrialBalanceLedgerMetrics[];
  openingBalanceSummary: AnkeOpeningBalanceSummary;
  openingDiffRow: AnkeTrialBalanceOpeningDiffRow | null;
  groupModeTotals: AnkeTrialBalanceTotals;
  ledgerModeTotals: AnkeTrialBalanceTotals;
  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export type AnkeTrialBalanceRowKind = 'GROUP' | 'LEDGER' | 'OPENING_DIFF';

export interface AnkeTrialBalanceDisplayRow {
  rowKey: string;
  kind: AnkeTrialBalanceRowKind;
  id: string;
  name: string;
  parentGroupName: string;
  nature?: AnkeAccountGroupNature;
  depth: number;
  isExpanded?: boolean;
  canExpand?: boolean;
  childCount?: number;
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
}

export interface AnkeTrialBalanceMonthRow {
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g., Apr 2025
  fromDate: string;
  toDate: string;
  openingNetDrPaise: number;
  openingBalance: number;
  openingSide: AnkeEntrySide;
  debitPaise: number;
  creditPaise: number;
  debit: number;
  credit: number;
  closingNetDrPaise: number;
  closingBalance: number;
  closingSide: AnkeEntrySide;
  voucherCount: number;
}

export interface AnkeTrialBalanceMonthlySummary {
  ledgerId: string;
  ledgerName: string;
  groupName: string;
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  openingNetDrPaise: number;
  openingBalance: number;
  openingSide: AnkeEntrySide;
  months: AnkeTrialBalanceMonthRow[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingSide: AnkeEntrySide;
  totalVouchers: number;
}

export interface AnkeTrialBalanceLedgerVoucherRow {
  voucherId: string;
  date: string;
  voucherType: string;
  voucherNo: string;
  particulars: string;
  narration: string;
  debitPaise: number;
  creditPaise: number;
  debit: number;
  credit: number;
  runningNetDrPaise: number;
  runningBalance: number;
  runningSide: AnkeEntrySide;
}

export interface AnkeTrialBalanceLedgerVouchersResult {
  ledgerId: string;
  ledgerName: string;
  groupName: string;
  monthLabel: string;
  fromDate: string;
  toDate: string;
  openingNetDrPaise: number;
  openingBalance: number;
  openingSide: AnkeEntrySide;
  rows: AnkeTrialBalanceLedgerVoucherRow[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingSide: AnkeEntrySide;
}

export interface AnkeTrialBalanceComputeInput {
  ledgers: Array<AnkeLedgerMasterRecord | AnkeLedgerRecord>;
  groups: AnkeAccountGroup[];
  vouchers: AnkeVoucherRecord[];
  fromDate?: string;
  toDate?: string;
  fyKey?: string;
}

export interface AnkeTrialBalanceDisplayOptions {
  report: AnkeTrialBalanceReport;
  viewMode: AnkeTrialBalanceViewMode;
  scopeGroupId?: string | null;
  expandedGroupIds?: ReadonlySet<string>;
  includeZeroBalanceLedgers?: boolean;
  searchQuery?: string;
}

export interface AnkeTrialBalanceCsvOptions {
  report: AnkeTrialBalanceReport;
  rows: AnkeTrialBalanceDisplayRow[];
  viewMode: AnkeTrialBalanceViewMode;
  showOpeningBalance: boolean;
  showTransactions: boolean;
  companyName?: string;
  scopeTitle?: string;
}

export interface AnkeTrialBalanceScreenOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
  initialViewMode?: AnkeTrialBalanceViewMode;
  initialShowOpeningBalance?: boolean;
  initialShowTransactions?: boolean;
  initialIncludeZeroBalanceLedgers?: boolean;
  vault?: AnkeVaultEngine;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onOpenOpeningBalanceFix?: () => void;
  onEscape?: () => void;
}

export interface AnkeTrialBalanceScreenHandle {
  refresh: () => Promise<void>;
  setViewMode: (mode: AnkeTrialBalanceViewMode) => void;
  toggleExpandAll: () => void;
  setColumnConfig: (cfg: {
    showOpeningBalance?: boolean;
    showTransactions?: boolean;
    includeZeroBalanceLedgers?: boolean;
  }) => void;
  exportCsv: () => string;
  getReport: () => AnkeTrialBalanceReport | null;
  destroy: () => void;
}

// ============================================================================
// Pure Utility & Arithmetic Helpers (Exact 0.01 Paise Precision — Rule 39)
// ============================================================================

const INDIAN_FY_MONTH_NAMES = [
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
  'Jan',
  'Feb',
  'Mar',
] as const;

const NON_ACCOUNTING_VOUCHER_TYPES = new Set([
  'MEMORANDUM',
  'MEMO',
  'OPTIONAL',
  'QUOTATION',
  'SALES QUOTATION',
  'PURCHASE QUOTATION',
  'PROFORMA',
  'PROFORMA INVOICE',
  'ESTIMATE',
  'SALES ORDER',
  'PURCHASE ORDER',
  'DELIVERY NOTE',
  'RECEIPT NOTE',
  'REJECTION IN',
  'REJECTION OUT',
  'STOCK JOURNAL',
  'PHYSICAL STOCK',
  'MATERIAL IN',
  'MATERIAL OUT',
]);

const NON_FINAL_STATUS_SET = new Set([
  'CANCELLED',
  'CANCELED',
  'DELETED',
  'OPTIONAL',
  'MEMORANDUM',
  'MEMO',
  'DRAFT',
  'PENDING_APPROVAL',
  'REJECTED',
  'VOID',
  'PDC',
  'POST_DATED',
  'POST-DATED',
  'UNREGULARIZED_PDC',
]);

function toPaise(amount: number | undefined | null): number {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise: number): number {
  return roundToPaise(paise / 100);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeUpper(value: unknown): string {
  return normalizeText(value).toUpperCase();
}

function normalizeIsoDate(value: unknown): string {
  const s = normalizeText(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

function formatIsoToDisplayDate(isoDate: string): string {
  const clean = normalizeIsoDate(isoDate);
  if (!clean) return '—';
  const [y, m, d] = clean.split('-');
  const months = [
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
  const mIdx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${d}-${months[mIdx]}-${y}`;
}

function formatAmountOrBlank(amount: number): string {
  const rounded = roundToPaise(amount);
  if (Math.abs(rounded) < 0.005) return '';
  return formatInrAmount(Math.abs(rounded));
}

function formatSignedBalance(amount: number, side: AnkeEntrySide): string {
  const rounded = roundToPaise(Math.abs(amount));
  if (rounded < 0.005) return '0.00';
  return `${formatInrAmount(rounded)} ${side}`;
}

function defaultSideForNature(nature: AnkeAccountGroupNature): AnkeEntrySide {
  return nature === 'ASSETS' || nature === 'EXPENSES' ? 'Dr' : 'Cr';
}

function resolveFyBounds(fyKey?: string, referenceDate?: string): {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
} {
  if (fyKey && /^(\d{4})[_-](\d{2})$/.test(fyKey.trim())) {
    const match = fyKey.trim().match(/^(\d{4})[_-](\d{2})$/);
    if (match) {
      const startYear = Number(match[1]);
      const endYear = startYear + 1;
      const normalizedKey = `${startYear}_${String(endYear).slice(-2)}`;
      return {
        fyKey: normalizedKey,
        fyStart: `${startYear}-04-01`,
        fyEnd: `${endYear}-03-31`,
      };
    }
  }
  const ref = normalizeIsoDate(referenceDate) || new Date().toISOString().slice(0, 10);
  const resolved = resolveIndianFyFromIsoDate(ref);
  return {
    fyKey: normalizeFyKey(resolved.fyKey),
    fyStart: resolved.fyStart,
    fyEnd: resolved.fyEnd,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getLastDayOfMonth(year: number, month1Based: number): string {
  const dt = new Date(Date.UTC(year, month1Based, 0));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function buildIndianFyMonths(fyStart: string): Array<{
  monthKey: string;
  monthLabel: string;
  fromDate: string;
  toDate: string;
}> {
  const startYear = Number(fyStart.slice(0, 4)) || new Date().getFullYear();
  const months: Array<{
    monthKey: string;
    monthLabel: string;
    fromDate: string;
    toDate: string;
  }> = [];

  for (let i = 0; i < 12; i += 1) {
    const month1Based = ((3 + i) % 12) + 1; // 4..12, 1..3
    const year = month1Based >= 4 ? startYear : startYear + 1;
    const monthKey = `${year}-${pad2(month1Based)}`;
    const fromDate = `${year}-${pad2(month1Based)}-01`;
    const toDate = getLastDayOfMonth(year, month1Based);
    const monthLabel = `${INDIAN_FY_MONTH_NAMES[i]} ${year}`;
    months.push({ monthKey, monthLabel, fromDate, toDate });
  }
  return months;
}

// ============================================================================
// Finalized Voucher Eligibility Filter (Rules 33, 39, 67)
// ============================================================================

/**
 * Determines whether a stored voucher record contributes to official Trial Balance
 * books. Strictly excludes PENDING_APPROVAL, Rejected, Optional, Memorandum,
 * Cancelled, Deleted, unregularized PDC, and non-accounting orders/challans.
 */
export function isVoucherEligibleForTrialBalance(
  voucher: AnkeVoucherRecord | null | undefined,
): boolean {
  if (!voucher || typeof voucher !== 'object') return false;
  const raw = voucher as Record<string, unknown>;

  if (!isRecordFinalizedForReports(raw)) return false;

  if (
    raw.cancelled === true ||
    raw.isCancelled === true ||
    raw.deleted === true ||
    raw.isDeleted === true ||
    raw.isOptional === true ||
    raw.optional === true ||
    raw.isMemorandum === true ||
    raw.memorandum === true ||
    raw.isNonAccounting === true ||
    raw.nonAccounting === true
  ) {
    return false;
  }

  // Unregularized Post-Dated Cheque (PDC) vouchers stay off official books
  const isPdc =
    raw.isPostDated === true ||
    raw.isPdc === true ||
    raw.pdc === true ||
    normalizeUpper(raw.voucherMode) === 'PDC' ||
    normalizeUpper(raw.postingMode) === 'PDC';
  const isRegularized =
    raw.pdcRegularized === true ||
    raw.isRegularized === true ||
    Boolean(normalizeIsoDate(raw.regularizedDate));
  if (isPdc && !isRegularized) return false;

  const statusUpper = normalizeUpper(raw.status);
  if (statusUpper && NON_FINAL_STATUS_SET.has(statusUpper)) return false;

  const modeUpper = normalizeUpper(raw.voucherMode ?? raw.entryMode ?? raw.postingMode);
  if (modeUpper && NON_FINAL_STATUS_SET.has(modeUpper)) return false;

  const typeUpper = normalizeUpper(raw.voucherType ?? raw.type);
  if (typeUpper && NON_ACCOUNTING_VOUCHER_TYPES.has(typeUpper)) return false;

  const entries = Array.isArray(voucher.entries) ? voucher.entries : [];
  if (entries.length === 0) return false;

  const vchDate = normalizeIsoDate(voucher.date);
  if (!vchDate) return false;

  return true;
}

// ============================================================================
// Pure Trial Balance Computation Engine (Exact 0.01 Paise Precision — Rule 39)
// ============================================================================

function resolveLedgerGroup(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord,
  groupsById: Map<string, AnkeAccountGroup>,
  groupsByNameLower: Map<string, AnkeAccountGroup>,
): AnkeAccountGroup {
  const raw = ledger as Record<string, unknown>;
  const candidateIds = [
    normalizeText(raw.groupId),
    normalizeText(raw.parentId),
    normalizeText(raw.group),
    normalizeText(raw.parent),
  ].filter(Boolean);

  for (const cid of candidateIds) {
    const byId = groupsById.get(cid);
    if (byId) return byId;
    const byName = groupsByNameLower.get(cid.toLowerCase());
    if (byName) return byName;
  }

  // Fallback synthetic Suspense group if a ledger references an unknown group
  return {
    id: 'grp_suspense_ac',
    name: 'Suspense A/c',
    parentGroupId: null,
    nature: 'LIABILITIES',
    isSystemDefault: true,
    affectsGrossProfit: false,
    createdAt: '2025-04-01T00:00:00.000Z',
    updatedAt: '2025-04-01T00:00:00.000Z',
  };
}

function getGroupParentId(group: AnkeAccountGroup): string | null {
  if (typeof group.parentGroupId === 'string' && group.parentGroupId.trim()) {
    return group.parentGroupId.trim();
  }
  const legacy = (group as Record<string, unknown>).parentId;
  if (typeof legacy === 'string' && legacy.trim()) {
    return legacy.trim();
  }
  return null;
}

function resolvePrimaryAncestor(
  group: AnkeAccountGroup,
  groupsById: Map<string, AnkeAccountGroup>,
): AnkeAccountGroup {
  let current: AnkeAccountGroup = group;
  const visited = new Set<string>([current.id]);
  let pid = getGroupParentId(current);
  while (pid) {
    const parent = groupsById.get(pid);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    current = parent;
    pid = getGroupParentId(current);
  }
  return current;
}

function computeTotalsFromItems(
  items: Array<{
    openingNetDrPaise: number;
    periodDebitPaise: number;
    periodCreditPaise: number;
    closingNetDrPaise: number;
  }>,
  openingDiffRow: AnkeTrialBalanceOpeningDiffRow | null,
): AnkeTrialBalanceTotals {
  let openingDebitPaise = 0;
  let openingCreditPaise = 0;
  let periodDebitPaise = 0;
  let periodCreditPaise = 0;
  let rawClosingDebitPaise = 0;
  let rawClosingCreditPaise = 0;

  for (const item of items) {
    if (item.openingNetDrPaise > 0) openingDebitPaise += item.openingNetDrPaise;
    else if (item.openingNetDrPaise < 0) openingCreditPaise += -item.openingNetDrPaise;

    periodDebitPaise += item.periodDebitPaise;
    periodCreditPaise += item.periodCreditPaise;

    if (item.closingNetDrPaise > 0) rawClosingDebitPaise += item.closingNetDrPaise;
    else if (item.closingNetDrPaise < 0) rawClosingCreditPaise += -item.closingNetDrPaise;
  }

  let closingDebitPaise = rawClosingDebitPaise;
  let closingCreditPaise = rawClosingCreditPaise;

  if (openingDiffRow && openingDiffRow.amountPaise > 0) {
    if (openingDiffRow.side === 'Dr') {
      openingDebitPaise += openingDiffRow.amountPaise;
      closingDebitPaise += openingDiffRow.amountPaise;
    } else {
      openingCreditPaise += openingDiffRow.amountPaise;
      closingCreditPaise += openingDiffRow.amountPaise;
    }
  }

  const closingDifferencePaise = Math.abs(closingDebitPaise - closingCreditPaise);
  const rawDifferencePaise = Math.abs(rawClosingDebitPaise - rawClosingCreditPaise);

  return {
    openingDebit: fromPaise(openingDebitPaise),
    openingCredit: fromPaise(openingCreditPaise),
    periodDebit: fromPaise(periodDebitPaise),
    periodCredit: fromPaise(periodCreditPaise),
    closingDebit: fromPaise(closingDebitPaise),
    closingCredit: fromPaise(closingCreditPaise),
    rawClosingDebit: fromPaise(rawClosingDebitPaise),
    rawClosingCredit: fromPaise(rawClosingCreditPaise),
    closingDifferencePaise,
    isBalanced: closingDifferencePaise === 0,
    isNaturallyBalanced: rawDifferencePaise === 0,
  };
}

/**
 * Computes the complete hierarchical Trial Balance report across all ledgers,
 * 28+ standard/custom account groups, and finalized vouchers in exact `0.01`
 * integer-paise precision (Rule 39 & Rule 69).
 */
export function computeTrialBalanceReport(
  input: AnkeTrialBalanceComputeInput,
): AnkeTrialBalanceReport {
  const fy = resolveFyBounds(input.fyKey, input.toDate || input.fromDate);
  const fromDate = normalizeIsoDate(input.fromDate) || fy.fyStart;
  const toDate = normalizeIsoDate(input.toDate) || fy.fyEnd;

  const groupsByIdRaw = new Map<string, AnkeAccountGroup>();
  const groupsByNameLower = new Map<string, AnkeAccountGroup>();
  for (const g of input.groups) {
    groupsByIdRaw.set(g.id, g);
    groupsByNameLower.set(g.name.trim().toLowerCase(), g);
  }

  // O(1) Ledger lookup maps (Rule 92)
  const ledgerMetricsMap = new Map<string, AnkeTrialBalanceLedgerMetrics>();
  const ledgerByNameLower = new Map<string, AnkeTrialBalanceLedgerMetrics>();

  for (const ledger of input.ledgers) {
    const grp = resolveLedgerGroup(ledger, groupsByIdRaw, groupsByNameLower);
    if (!groupsByIdRaw.has(grp.id)) {
      groupsByIdRaw.set(grp.id, grp);
      groupsByNameLower.set(grp.name.trim().toLowerCase(), grp);
    }
    const primary = resolvePrimaryAncestor(grp, groupsByIdRaw);

    const rawOb = Number(ledger.openingBalance ?? 0);
    const obPaiseAbs = Math.abs(toPaise(rawOb));
    const explicitSide = normalizeUpper(ledger.openingType);
    let openingSide: AnkeEntrySide;
    if (explicitSide === 'DR' || explicitSide === 'DEBIT') {
      openingSide = 'Dr';
    } else if (explicitSide === 'CR' || explicitSide === 'CREDIT') {
      openingSide = 'Cr';
    } else if (rawOb < 0) {
      openingSide = defaultSideForNature(grp.nature) === 'Dr' ? 'Cr' : 'Dr';
    } else {
      openingSide = defaultSideForNature(grp.nature);
    }

    const openingNetDrPaise = openingSide === 'Dr' ? obPaiseAbs : -obPaiseAbs;

    const metrics: AnkeTrialBalanceLedgerMetrics = {
      ledgerId: ledger.id,
      ledgerName: ledger.name,
      groupId: grp.id,
      groupName: grp.name,
      primaryGroupId: primary.id,
      primaryGroupName: primary.name,
      nature: grp.nature,
      openingNetDrPaise,
      openingDebit: openingNetDrPaise > 0 ? fromPaise(openingNetDrPaise) : 0,
      openingCredit: openingNetDrPaise < 0 ? fromPaise(-openingNetDrPaise) : 0,
      periodDebitPaise: 0,
      periodCreditPaise: 0,
      periodDebit: 0,
      periodCredit: 0,
      closingNetDrPaise: openingNetDrPaise,
      closingDebit: openingNetDrPaise > 0 ? fromPaise(openingNetDrPaise) : 0,
      closingCredit: openingNetDrPaise < 0 ? fromPaise(-openingNetDrPaise) : 0,
      voucherCount: 0,
      hasActivityOrBalance: openingNetDrPaise !== 0,
    };

    ledgerMetricsMap.set(ledger.id, metrics);
    ledgerByNameLower.set(ledger.name.trim().toLowerCase(), metrics);
  }

  // Accumulate finalized vouchers in exact integer paise
  let eligibleVoucherCount = 0;
  let excludedVoucherCount = 0;

  for (const voucher of input.vouchers) {
    if (!isVoucherEligibleForTrialBalance(voucher)) {
      excludedVoucherCount += 1;
      continue;
    }

    const vchDate = normalizeIsoDate(voucher.date);
    if (!vchDate || vchDate > toDate) continue;

    // Exclude vouchers outside the requested FY start if older than fyStart
    if (vchDate < fy.fyStart) continue;

    eligibleVoucherCount += 1;
    const isBeforeRange = vchDate < fromDate;
    const entries: AnkePostingEntry[] = Array.isArray(voucher.entries) ? voucher.entries : [];
    const touchedLedgers = new Set<string>();

    for (const entry of entries) {
      const paise = Math.abs(toPaise(entry.amount));
      if (paise === 0) continue;

      let target = entry.ledgerId ? ledgerMetricsMap.get(entry.ledgerId) : undefined;
      if (!target && entry.ledgerName) {
        target = ledgerByNameLower.get(entry.ledgerName.trim().toLowerCase());
      }
      if (!target) continue;

      const isDr = normalizeUpper(entry.side) === 'DR';
      if (isBeforeRange) {
        target.openingNetDrPaise += isDr ? paise : -paise;
      } else {
        if (isDr) target.periodDebitPaise += paise;
        else target.periodCreditPaise += paise;
        touchedLedgers.add(target.ledgerId);
      }
    }

    for (const lid of touchedLedgers) {
      const m = ledgerMetricsMap.get(lid);
      if (m) m.voucherCount += 1;
    }
  }

  // Finalize per-ledger amounts
  for (const m of ledgerMetricsMap.values()) {
    m.openingDebit = m.openingNetDrPaise > 0 ? fromPaise(m.openingNetDrPaise) : 0;
    m.openingCredit = m.openingNetDrPaise < 0 ? fromPaise(-m.openingNetDrPaise) : 0;
    m.periodDebit = fromPaise(m.periodDebitPaise);
    m.periodCredit = fromPaise(m.periodCreditPaise);
    m.closingNetDrPaise = m.openingNetDrPaise + m.periodDebitPaise - m.periodCreditPaise;
    m.closingDebit = m.closingNetDrPaise > 0 ? fromPaise(m.closingNetDrPaise) : 0;
    m.closingCredit = m.closingNetDrPaise < 0 ? fromPaise(-m.closingNetDrPaise) : 0;
    m.hasActivityOrBalance =
      m.openingNetDrPaise !== 0 ||
      m.periodDebitPaise !== 0 ||
      m.periodCreditPaise !== 0 ||
      m.closingNetDrPaise !== 0;
  }

  // Build hierarchical group metrics tree
  const groupsMetricsMap = new Map<string, AnkeTrialBalanceGroupMetrics>();
  const childGroupsByParent = new Map<string, string[]>();
  const directLedgersByGroup = new Map<string, string[]>();

  for (const g of groupsByIdRaw.values()) {
    const rawPid = getGroupParentId(g);
    const parentId = rawPid && groupsByIdRaw.has(rawPid) ? rawPid : null;
    if (parentId) {
      const list = childGroupsByParent.get(parentId) ?? [];
      list.push(g.id);
      childGroupsByParent.set(parentId, list);
    }
  }

  for (const lm of ledgerMetricsMap.values()) {
    const list = directLedgersByGroup.get(lm.groupId) ?? [];
    list.push(lm.ledgerId);
    directLedgersByGroup.set(lm.groupId, list);
  }

  const computeDepth = (groupId: string): number => {
    let depth = 0;
    let cur = groupsByIdRaw.get(groupId);
    const seen = new Set<string>([groupId]);
    let curPid = cur ? getGroupParentId(cur) : null;
    while (cur && curPid && groupsByIdRaw.has(curPid)) {
      if (seen.has(curPid)) break;
      seen.add(curPid);
      depth += 1;
      cur = groupsByIdRaw.get(curPid);
      curPid = cur ? getGroupParentId(cur) : null;
    }
    return depth;
  };

  for (const g of groupsByIdRaw.values()) {
    const rawPid = getGroupParentId(g);
    const parentId = rawPid && groupsByIdRaw.has(rawPid) ? rawPid : null;
    const childIds = (childGroupsByParent.get(g.id) ?? []).slice().sort((a, b) => {
      const ga = groupsByIdRaw.get(a)?.name ?? a;
      const gb = groupsByIdRaw.get(b)?.name ?? b;
      return ga.localeCompare(gb);
    });
    const directLedgerIds = (directLedgersByGroup.get(g.id) ?? []).slice().sort((a, b) => {
      const la = ledgerMetricsMap.get(a)?.ledgerName ?? a;
      const lb = ledgerMetricsMap.get(b)?.ledgerName ?? b;
      return la.localeCompare(lb);
    });

    groupsMetricsMap.set(g.id, {
      groupId: g.id,
      groupName: g.name,
      parentId,
      nature: g.nature,
      isPrimary: parentId === null,
      depth: computeDepth(g.id),
      childGroupIds: childIds,
      directLedgerIds,
      openingNetDrPaise: 0,
      openingDebit: 0,
      openingCredit: 0,
      periodDebitPaise: 0,
      periodCreditPaise: 0,
      periodDebit: 0,
      periodCredit: 0,
      closingNetDrPaise: 0,
      closingDebit: 0,
      closingCredit: 0,
      ledgerCount: 0,
      hasActivityOrBalance: false,
    });
  }

  // Bottom-up DFS rollup (guards cycles cleanly)
  const rolledUp = new Set<string>();
  const rollupGroup = (groupId: string, stack = new Set<string>()): AnkeTrialBalanceGroupMetrics => {
    const gm = groupsMetricsMap.get(groupId)!;
    if (rolledUp.has(groupId) || stack.has(groupId)) return gm;
    stack.add(groupId);

    let openingNetDrPaise = 0;
    let periodDebitPaise = 0;
    let periodCreditPaise = 0;
    let closingNetDrPaise = 0;
    let ledgerCount = 0;
    let hasActivityOrBalance = false;

    for (const lid of gm.directLedgerIds) {
      const lm = ledgerMetricsMap.get(lid);
      if (!lm) continue;
      openingNetDrPaise += lm.openingNetDrPaise;
      periodDebitPaise += lm.periodDebitPaise;
      periodCreditPaise += lm.periodCreditPaise;
      closingNetDrPaise += lm.closingNetDrPaise;
      ledgerCount += 1;
      if (lm.hasActivityOrBalance) hasActivityOrBalance = true;
    }

    for (const childId of gm.childGroupIds) {
      const child = rollupGroup(childId, stack);
      openingNetDrPaise += child.openingNetDrPaise;
      periodDebitPaise += child.periodDebitPaise;
      periodCreditPaise += child.periodCreditPaise;
      closingNetDrPaise += child.closingNetDrPaise;
      ledgerCount += child.ledgerCount;
      if (child.hasActivityOrBalance) hasActivityOrBalance = true;
    }

    gm.openingNetDrPaise = openingNetDrPaise;
    gm.openingDebit = openingNetDrPaise > 0 ? fromPaise(openingNetDrPaise) : 0;
    gm.openingCredit = openingNetDrPaise < 0 ? fromPaise(-openingNetDrPaise) : 0;
    gm.periodDebitPaise = periodDebitPaise;
    gm.periodCreditPaise = periodCreditPaise;
    gm.periodDebit = fromPaise(periodDebitPaise);
    gm.periodCredit = fromPaise(periodCreditPaise);
    gm.closingNetDrPaise = closingNetDrPaise;
    gm.closingDebit = closingNetDrPaise > 0 ? fromPaise(closingNetDrPaise) : 0;
    gm.closingCredit = closingNetDrPaise < 0 ? fromPaise(-closingNetDrPaise) : 0;
    gm.ledgerCount = ledgerCount;
    gm.hasActivityOrBalance = hasActivityOrBalance;

    rolledUp.add(groupId);
    stack.delete(groupId);
    return gm;
  };

  for (const gId of groupsMetricsMap.keys()) {
    rollupGroup(gId);
  }

  const natureOrder: Record<AnkeAccountGroupNature, number> = {
    LIABILITIES: 0,
    ASSETS: 1,
    INCOME: 2,
    EXPENSES: 3,
  };

  const rootGroupIds = Array.from(groupsMetricsMap.values())
    .filter((g) => g.isPrimary)
    .sort((a, b) => {
      const nDiff = (natureOrder[a.nature] ?? 9) - (natureOrder[b.nature] ?? 9);
      if (nDiff !== 0) return nDiff;
      return a.groupName.localeCompare(b.groupName);
    })
    .map((g) => g.groupId);

  const allLedgersSorted = Array.from(ledgerMetricsMap.values()).sort((a, b) =>
    a.ledgerName.localeCompare(b.ledgerName),
  );

  // Rule 69 Opening Balance Difference Summary
  const openingBalanceSummary = computeOpeningBalanceSummary(
    input.ledgers,
    Array.from(groupsByIdRaw.values()),
  );

  const balancingSide: AnkeEntrySide | null =
    openingBalanceSummary.balancingSide === 'Dr' ||
    openingBalanceSummary.balancingSide === 'Cr'
      ? openingBalanceSummary.balancingSide
      : null;

  const openingDiffRow: AnkeTrialBalanceOpeningDiffRow | null =
    openingBalanceSummary.hasDifference && balancingSide
      ? {
          label: 'Diff. in Opening Balances',
          amount: openingBalanceSummary.differenceAmount,
          amountPaise: openingBalanceSummary.differencePaise,
          side: balancingSide,
          openingDebit:
            balancingSide === 'Dr' ? openingBalanceSummary.differenceAmount : 0,
          openingCredit:
            balancingSide === 'Cr' ? openingBalanceSummary.differenceAmount : 0,
          closingDebit:
            balancingSide === 'Dr' ? openingBalanceSummary.differenceAmount : 0,
          closingCredit:
            balancingSide === 'Cr' ? openingBalanceSummary.differenceAmount : 0,
        }
      : null;

  const rootGroupItems = rootGroupIds
    .map((id) => groupsMetricsMap.get(id))
    .filter((g): g is AnkeTrialBalanceGroupMetrics => Boolean(g));

  const groupModeTotals = computeTotalsFromItems(rootGroupItems, openingDiffRow);
  const ledgerModeTotals = computeTotalsFromItems(allLedgersSorted, openingDiffRow);

  return {
    fyKey: fy.fyKey,
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    fromDate,
    toDate,
    rootGroupIds,
    groupsById: groupsMetricsMap,
    ledgersById: ledgerMetricsMap,
    allLedgersSorted,
    openingBalanceSummary,
    openingDiffRow,
    groupModeTotals,
    ledgerModeTotals,
    eligibleVoucherCount,
    excludedVoucherCount,
  };
}

// ============================================================================
// Display Row Builder (F5 Group-wise vs Flat Ledger-wise & Alt+F1 Expand All)
// ============================================================================

export function buildTrialBalanceDisplayRows(
  options: AnkeTrialBalanceDisplayOptions,
): AnkeTrialBalanceDisplayRow[] {
  const {
    report,
    viewMode,
    scopeGroupId = null,
    expandedGroupIds = new Set<string>(),
    includeZeroBalanceLedgers = false,
    searchQuery = '',
  } = options;

  const q = normalizeText(searchQuery).toLowerCase();
  const rows: AnkeTrialBalanceDisplayRow[] = [];

  if (viewMode === 'LEDGER' && !scopeGroupId) {
    for (const lm of report.allLedgersSorted) {
      if (!includeZeroBalanceLedgers && !lm.hasActivityOrBalance) continue;
      if (
        q &&
        !lm.ledgerName.toLowerCase().includes(q) &&
        !lm.groupName.toLowerCase().includes(q)
      ) {
        continue;
      }
      rows.push({
        rowKey: `ledger:${lm.ledgerId}`,
        kind: 'LEDGER',
        id: lm.ledgerId,
        name: lm.ledgerName,
        parentGroupName: lm.groupName,
        nature: lm.nature,
        depth: 0,
        openingDebit: lm.openingDebit,
        openingCredit: lm.openingCredit,
        periodDebit: lm.periodDebit,
        periodCredit: lm.periodCredit,
        closingDebit: lm.closingDebit,
        closingCredit: lm.closingCredit,
      });
    }

    if (!q && report.openingDiffRow) {
      rows.push({
        rowKey: 'opening_diff',
        kind: 'OPENING_DIFF',
        id: '__opening_diff__',
        name: report.openingDiffRow.label,
        parentGroupName: 'Opening Balance Reconciliation',
        depth: 0,
        openingDebit: report.openingDiffRow.openingDebit,
        openingCredit: report.openingDiffRow.openingCredit,
        periodDebit: 0,
        periodCredit: 0,
        closingDebit: report.openingDiffRow.closingDebit,
        closingCredit: report.openingDiffRow.closingCredit,
      });
    }
    return rows;
  }

  // Group-wise mode (at root or drilled into a specific scopeGroupId)
  const appendGroupTree = (groupId: string, depth: number): void => {
    const gm = report.groupsById.get(groupId);
    if (!gm) return;
    if (!includeZeroBalanceLedgers && !gm.hasActivityOrBalance) return;

    const hasChildren = gm.childGroupIds.length > 0 || gm.directLedgerIds.length > 0;
    const isExpanded = expandedGroupIds.has(gm.groupId);

    const matchesQuery = !q || gm.groupName.toLowerCase().includes(q);
    if (matchesQuery || isExpanded) {
      rows.push({
        rowKey: `group:${gm.groupId}`,
        kind: 'GROUP',
        id: gm.groupId,
        name: gm.groupName,
        parentGroupName: gm.parentId
          ? report.groupsById.get(gm.parentId)?.groupName ?? 'Primary'
          : 'Primary',
        nature: gm.nature,
        depth,
        isExpanded,
        canExpand: hasChildren,
        childCount: gm.ledgerCount,
        openingDebit: gm.openingDebit,
        openingCredit: gm.openingCredit,
        periodDebit: gm.periodDebit,
        periodCredit: gm.periodCredit,
        closingDebit: gm.closingDebit,
        closingCredit: gm.closingCredit,
      });
    }

    if (isExpanded) {
      for (const childGroupId of gm.childGroupIds) {
        appendGroupTree(childGroupId, depth + 1);
      }
      for (const ledgerId of gm.directLedgerIds) {
        const lm = report.ledgersById.get(ledgerId);
        if (!lm) continue;
        if (!includeZeroBalanceLedgers && !lm.hasActivityOrBalance) continue;
        if (q && !lm.ledgerName.toLowerCase().includes(q) && !gm.groupName.toLowerCase().includes(q)) {
          continue;
        }
        rows.push({
          rowKey: `ledger:${lm.ledgerId}`,
          kind: 'LEDGER',
          id: lm.ledgerId,
          name: lm.ledgerName,
          parentGroupName: lm.groupName,
          nature: lm.nature,
          depth: depth + 1,
          openingDebit: lm.openingDebit,
          openingCredit: lm.openingCredit,
          periodDebit: lm.periodDebit,
          periodCredit: lm.periodCredit,
          closingDebit: lm.closingDebit,
          closingCredit: lm.closingCredit,
        });
      }
    }
  };

  if (scopeGroupId) {
    const scopeGroup = report.groupsById.get(scopeGroupId);
    if (!scopeGroup) return rows;

    for (const childGroupId of scopeGroup.childGroupIds) {
      appendGroupTree(childGroupId, 0);
    }

    for (const ledgerId of scopeGroup.directLedgerIds) {
      const lm = report.ledgersById.get(ledgerId);
      if (!lm) continue;
      if (!includeZeroBalanceLedgers && !lm.hasActivityOrBalance) continue;
      if (q && !lm.ledgerName.toLowerCase().includes(q)) continue;
      rows.push({
        rowKey: `ledger:${lm.ledgerId}`,
        kind: 'LEDGER',
        id: lm.ledgerId,
        name: lm.ledgerName,
        parentGroupName: lm.groupName,
        nature: lm.nature,
        depth: 0,
        openingDebit: lm.openingDebit,
        openingCredit: lm.openingCredit,
        periodDebit: lm.periodDebit,
        periodCredit: lm.periodCredit,
        closingDebit: lm.closingDebit,
        closingCredit: lm.closingCredit,
      });
    }

    return rows;
  }

  for (const rootId of report.rootGroupIds) {
    appendGroupTree(rootId, 0);
  }

  if (!q && report.openingDiffRow) {
    rows.push({
      rowKey: 'opening_diff',
      kind: 'OPENING_DIFF',
      id: '__opening_diff__',
      name: report.openingDiffRow.label,
      parentGroupName: 'Opening Balance Reconciliation',
      depth: 0,
      openingDebit: report.openingDiffRow.openingDebit,
      openingCredit: report.openingDiffRow.openingCredit,
      periodDebit: 0,
      periodCredit: 0,
      closingDebit: report.openingDiffRow.closingDebit,
      closingCredit: report.openingDiffRow.closingCredit,
    });
  }

  return rows;
}

export function computeScopeTotals(
  report: AnkeTrialBalanceReport,
  viewMode: AnkeTrialBalanceViewMode,
  scopeGroupId: string | null,
): AnkeTrialBalanceTotals {
  if (!scopeGroupId) {
    return viewMode === 'LEDGER' ? report.ledgerModeTotals : report.groupModeTotals;
  }
  const scopeGroup = report.groupsById.get(scopeGroupId);
  if (!scopeGroup) return report.groupModeTotals;

  const directItems: Array<{
    openingNetDrPaise: number;
    periodDebitPaise: number;
    periodCreditPaise: number;
    closingNetDrPaise: number;
  }> = [];

  for (const cgId of scopeGroup.childGroupIds) {
    const cg = report.groupsById.get(cgId);
    if (cg) directItems.push(cg);
  }
  for (const lid of scopeGroup.directLedgerIds) {
    const lm = report.ledgersById.get(lid);
    if (lm) directItems.push(lm);
  }

  return computeTotalsFromItems(directItems, null);
}

// ============================================================================
// Level 2 Drill-Down: 12-Month (April – March) Ledger Monthly Summary
// ============================================================================

export function computeLedgerMonthlySummary(params: {
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord;
  groupName: string;
  nature: AnkeAccountGroupNature;
  vouchers: AnkeVoucherRecord[];
  fyKey?: string;
}): AnkeTrialBalanceMonthlySummary {
  const fy = resolveFyBounds(params.fyKey);
  const fyMonths = buildIndianFyMonths(fy.fyStart);

  const rawOb = Number(params.ledger.openingBalance ?? 0);
  const obPaiseAbs = Math.abs(toPaise(rawOb));
  const explicitSide = normalizeUpper(params.ledger.openingType);
  const openingSide: AnkeEntrySide =
    explicitSide === 'DR' || explicitSide === 'DEBIT'
      ? 'Dr'
      : explicitSide === 'CR' || explicitSide === 'CREDIT'
        ? 'Cr'
        : rawOb < 0
          ? defaultSideForNature(params.nature) === 'Dr'
            ? 'Cr'
            : 'Dr'
          : defaultSideForNature(params.nature);

  const fyOpeningNetDrPaise = openingSide === 'Dr' ? obPaiseAbs : -obPaiseAbs;

  const ledgerNameLower = params.ledger.name.trim().toLowerCase();
  const buckets = new Map<
    string,
    { debitPaise: number; creditPaise: number; voucherIds: Set<string> }
  >();
  for (const m of fyMonths) {
    buckets.set(m.monthKey, { debitPaise: 0, creditPaise: 0, voucherIds: new Set() });
  }

  for (const v of params.vouchers) {
    if (!isVoucherEligibleForTrialBalance(v)) continue;
    const vDate = normalizeIsoDate(v.date);
    if (!vDate || vDate < fy.fyStart || vDate > fy.fyEnd) continue;
    const monthKey = vDate.slice(0, 7);
    const bucket = buckets.get(monthKey);
    if (!bucket) continue;

    const entries = Array.isArray(v.entries) ? v.entries : [];
    let matched = false;
    for (const e of entries) {
      const isMatch =
        (e.ledgerId && e.ledgerId === params.ledger.id) ||
        (!e.ledgerId &&
          e.ledgerName &&
          e.ledgerName.trim().toLowerCase() === ledgerNameLower);
      if (!isMatch) continue;
      const paise = Math.abs(toPaise(e.amount));
      if (paise === 0) continue;
      matched = true;
      if (normalizeUpper(e.side) === 'DR') bucket.debitPaise += paise;
      else bucket.creditPaise += paise;
    }
    if (matched) bucket.voucherIds.add(v.id);
  }

  let runningNetDrPaise = fyOpeningNetDrPaise;
  let totalDebitPaise = 0;
  let totalCreditPaise = 0;
  let totalVouchers = 0;

  const months: AnkeTrialBalanceMonthRow[] = fyMonths.map((m) => {
    const b = buckets.get(m.monthKey)!;
    const monthOpeningNetDrPaise = runningNetDrPaise;
    runningNetDrPaise = monthOpeningNetDrPaise + b.debitPaise - b.creditPaise;
    totalDebitPaise += b.debitPaise;
    totalCreditPaise += b.creditPaise;
    totalVouchers += b.voucherIds.size;

    return {
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      fromDate: m.fromDate,
      toDate: m.toDate,
      openingNetDrPaise: monthOpeningNetDrPaise,
      openingBalance: fromPaise(Math.abs(monthOpeningNetDrPaise)),
      openingSide: monthOpeningNetDrPaise >= 0 ? 'Dr' : 'Cr',
      debitPaise: b.debitPaise,
      creditPaise: b.creditPaise,
      debit: fromPaise(b.debitPaise),
      credit: fromPaise(b.creditPaise),
      closingNetDrPaise: runningNetDrPaise,
      closingBalance: fromPaise(Math.abs(runningNetDrPaise)),
      closingSide: runningNetDrPaise >= 0 ? 'Dr' : 'Cr',
      voucherCount: b.voucherIds.size,
    };
  });

  return {
    ledgerId: params.ledger.id,
    ledgerName: params.ledger.name,
    groupName: params.groupName,
    fyKey: fy.fyKey,
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    openingNetDrPaise: fyOpeningNetDrPaise,
    openingBalance: fromPaise(Math.abs(fyOpeningNetDrPaise)),
    openingSide: fyOpeningNetDrPaise >= 0 ? 'Dr' : 'Cr',
    months,
    totalDebit: fromPaise(totalDebitPaise),
    totalCredit: fromPaise(totalCreditPaise),
    closingBalance: fromPaise(Math.abs(runningNetDrPaise)),
    closingSide: runningNetDrPaise >= 0 ? 'Dr' : 'Cr',
    totalVouchers,
  };
}

// ============================================================================
// Level 3 Drill-Down: Month Ledger Vouchers Register
// ============================================================================

export function computeLedgerMonthVouchers(params: {
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord;
  groupName: string;
  nature: AnkeAccountGroupNature;
  ledgersById: Map<string, AnkeLedgerMasterRecord | AnkeLedgerRecord>;
  vouchers: AnkeVoucherRecord[];
  fromDate: string;
  toDate: string;
  monthLabel: string;
  fyStart: string;
}): AnkeTrialBalanceLedgerVouchersResult {
  const rawOb = Number(params.ledger.openingBalance ?? 0);
  const obPaiseAbs = Math.abs(toPaise(rawOb));
  const explicitSide = normalizeUpper(params.ledger.openingType);
  const openingSide: AnkeEntrySide =
    explicitSide === 'DR' || explicitSide === 'DEBIT'
      ? 'Dr'
      : explicitSide === 'CR' || explicitSide === 'CREDIT'
        ? 'Cr'
        : rawOb < 0
          ? defaultSideForNature(params.nature) === 'Dr'
            ? 'Cr'
            : 'Dr'
          : defaultSideForNature(params.nature);

  let openingNetDrPaise = openingSide === 'Dr' ? obPaiseAbs : -obPaiseAbs;
  const ledgerNameLower = params.ledger.name.trim().toLowerCase();

  const eligibleInRange: AnkeVoucherRecord[] = [];

  for (const v of params.vouchers) {
    if (!isVoucherEligibleForTrialBalance(v)) continue;
    const vDate = normalizeIsoDate(v.date);
    if (!vDate || vDate < params.fyStart || vDate > params.toDate) continue;

    const entries = Array.isArray(v.entries) ? v.entries : [];
    let debitPaise = 0;
    let creditPaise = 0;
    let matched = false;

    for (const e of entries) {
      const isMatch =
        (e.ledgerId && e.ledgerId === params.ledger.id) ||
        (!e.ledgerId &&
          e.ledgerName &&
          e.ledgerName.trim().toLowerCase() === ledgerNameLower);
      if (!isMatch) continue;
      const paise = Math.abs(toPaise(e.amount));
      if (paise === 0) continue;
      matched = true;
      if (normalizeUpper(e.side) === 'DR') debitPaise += paise;
      else creditPaise += paise;
    }

    if (!matched) continue;

    if (vDate < params.fromDate) {
      openingNetDrPaise += debitPaise - creditPaise;
    } else {
      eligibleInRange.push(v);
    }
  }

  eligibleInRange.sort((a, b) => {
    const da = normalizeIsoDate(a.date);
    const db = normalizeIsoDate(b.date);
    if (da !== db) return da.localeCompare(db);
    const na = normalizeText(a.voucherNo ?? a.invoiceNo ?? a.number ?? a.id);
    const nb = normalizeText(b.voucherNo ?? b.invoiceNo ?? b.number ?? b.id);
    return na.localeCompare(nb);
  });

  let runningNetDrPaise = openingNetDrPaise;
  let totalDebitPaise = 0;
  let totalCreditPaise = 0;

  const rows: AnkeTrialBalanceLedgerVoucherRow[] = [];

  for (const v of eligibleInRange) {
    const entries = Array.isArray(v.entries) ? v.entries : [];
    let debitPaise = 0;
    let creditPaise = 0;
    const counterNames: string[] = [];

    for (const e of entries) {
      const isMatch =
        (e.ledgerId && e.ledgerId === params.ledger.id) ||
        (!e.ledgerId &&
          e.ledgerName &&
          e.ledgerName.trim().toLowerCase() === ledgerNameLower);
      const paise = Math.abs(toPaise(e.amount));
      if (isMatch) {
        if (normalizeUpper(e.side) === 'DR') debitPaise += paise;
        else creditPaise += paise;
      } else if (paise > 0) {
        const counterLedger = e.ledgerId ? params.ledgersById.get(e.ledgerId) : undefined;
        const label = counterLedger?.name || normalizeText(e.ledgerName) || 'Sundry Account';
        if (!counterNames.includes(label)) counterNames.push(label);
      }
    }

    runningNetDrPaise += debitPaise - creditPaise;
    totalDebitPaise += debitPaise;
    totalCreditPaise += creditPaise;

    const particulars =
      counterNames.length === 0
        ? params.ledger.name
        : counterNames.length === 1
          ? counterNames[0]
          : `${counterNames[0]} (+${counterNames.length - 1} more)`;

    const rawV = v as Record<string, unknown>;
    rows.push({
      voucherId: v.id,
      date: normalizeIsoDate(v.date),
      voucherType: normalizeText(v.voucherType ?? v.type) || 'Journal',
      voucherNo: normalizeText(v.voucherNo ?? v.invoiceNo ?? v.number) || v.id,
      particulars,
      narration: normalizeText(rawV.narration),
      debitPaise,
      creditPaise,
      debit: fromPaise(debitPaise),
      credit: fromPaise(creditPaise),
      runningNetDrPaise,
      runningBalance: fromPaise(Math.abs(runningNetDrPaise)),
      runningSide: runningNetDrPaise >= 0 ? 'Dr' : 'Cr',
    });
  }

  return {
    ledgerId: params.ledger.id,
    ledgerName: params.ledger.name,
    groupName: params.groupName,
    monthLabel: params.monthLabel,
    fromDate: params.fromDate,
    toDate: params.toDate,
    openingNetDrPaise,
    openingBalance: fromPaise(Math.abs(openingNetDrPaise)),
    openingSide: openingNetDrPaise >= 0 ? 'Dr' : 'Cr',
    rows,
    totalDebit: fromPaise(totalDebitPaise),
    totalCredit: fromPaise(totalCreditPaise),
    closingBalance: fromPaise(Math.abs(runningNetDrPaise)),
    closingSide: runningNetDrPaise >= 0 ? 'Dr' : 'Cr',
  };
}

// ============================================================================
// Rule 91 Sanitized CSV Export (Escapes =, +, -, @ Formula Prefixes)
// ============================================================================

export function exportTrialBalanceToCsv(options: AnkeTrialBalanceCsvOptions): string {
  const {
    report,
    rows,
    viewMode,
    showOpeningBalance,
    showTransactions,
    companyName = 'Anke Cloud OS Company',
    scopeTitle = 'Trial Balance',
  } = options;

  const totals =
    viewMode === 'LEDGER' ? report.ledgerModeTotals : report.groupModeTotals;

  const lines: string[] = [];
  lines.push(
    [
      sanitizeCsvCell(companyName),
      sanitizeCsvCell(scopeTitle),
      sanitizeCsvCell(`FY ${report.fyKey.replace('_', '-')}`),
      sanitizeCsvCell(
        `${formatIsoToDisplayDate(report.fromDate)} to ${formatIsoToDisplayDate(report.toDate)}`,
      ),
    ].join(','),
  );

  const headers: string[] = ['Particulars', 'Type', 'Under Group'];
  if (showOpeningBalance) {
    headers.push('Opening Debit (INR)', 'Opening Credit (INR)');
  }
  if (showTransactions) {
    headers.push('Transactions Debit (INR)', 'Transactions Credit (INR)');
  }
  headers.push('Closing Debit (INR)', 'Closing Credit (INR)');
  lines.push(headers.map((h) => sanitizeCsvCell(h)).join(','));

  for (const row of rows) {
    const indent = row.depth > 0 ? '  '.repeat(row.depth) : '';
    const cols: unknown[] = [
      `${indent}${row.name}`,
      row.kind === 'GROUP' ? 'Group' : row.kind === 'OPENING_DIFF' ? 'Adjustment' : 'Ledger',
      row.parentGroupName,
    ];
    if (showOpeningBalance) {
      cols.push(
        row.openingDebit > 0 ? row.openingDebit.toFixed(2) : '',
        row.openingCredit > 0 ? row.openingCredit.toFixed(2) : '',
      );
    }
    if (showTransactions) {
      cols.push(
        row.periodDebit > 0 ? row.periodDebit.toFixed(2) : '',
        row.periodCredit > 0 ? row.periodCredit.toFixed(2) : '',
      );
    }
    cols.push(
      row.closingDebit > 0 ? row.closingDebit.toFixed(2) : '',
      row.closingCredit > 0 ? row.closingCredit.toFixed(2) : '',
    );
    lines.push(cols.map((c) => sanitizeCsvCell(c)).join(','));
  }

  const totalCols: unknown[] = ['Grand Total', '', ''];
  if (showOpeningBalance) {
    totalCols.push(totals.openingDebit.toFixed(2), totals.openingCredit.toFixed(2));
  }
  if (showTransactions) {
    totalCols.push(totals.periodDebit.toFixed(2), totals.periodCredit.toFixed(2));
  }
  totalCols.push(totals.closingDebit.toFixed(2), totals.closingCredit.toFixed(2));
  lines.push(totalCols.map((c) => sanitizeCsvCell(c)).join(','));

  return lines.join('\r\n');
}

export function exportLedgerMonthlySummaryToCsv(
  summary: AnkeTrialBalanceMonthlySummary,
  companyName = 'Anke Cloud OS Company',
): string {
  const lines: string[] = [];
  lines.push(
    [
      sanitizeCsvCell(companyName),
      sanitizeCsvCell(`Ledger Monthly Summary — ${summary.ledgerName}`),
      sanitizeCsvCell(`FY ${summary.fyKey.replace('_', '-')}`),
    ].join(','),
  );
  lines.push(
    [
      'Month',
      'Opening Balance',
      'Debit (INR)',
      'Credit (INR)',
      'Closing Balance',
      'Vouchers',
    ]
      .map((h) => sanitizeCsvCell(h))
      .join(','),
  );
  for (const m of summary.months) {
    lines.push(
      [
        m.monthLabel,
        formatSignedBalance(m.openingBalance, m.openingSide),
        m.debit > 0 ? m.debit.toFixed(2) : '',
        m.credit > 0 ? m.credit.toFixed(2) : '',
        formatSignedBalance(m.closingBalance, m.closingSide),
        String(m.voucherCount),
      ]
        .map((c) => sanitizeCsvCell(c))
        .join(','),
    );
  }
  lines.push(
    [
      'Grand Total',
      formatSignedBalance(summary.openingBalance, summary.openingSide),
      summary.totalDebit.toFixed(2),
      summary.totalCredit.toFixed(2),
      formatSignedBalance(summary.closingBalance, summary.closingSide),
      String(summary.totalVouchers),
    ]
      .map((c) => sanitizeCsvCell(c))
      .join(','),
  );
  return lines.join('\r\n');
}

export function exportLedgerVouchersToCsv(
  result: AnkeTrialBalanceLedgerVouchersResult,
  companyName = 'Anke Cloud OS Company',
): string {
  const lines: string[] = [];
  lines.push(
    [
      sanitizeCsvCell(companyName),
      sanitizeCsvCell(`Ledger Vouchers — ${result.ledgerName}`),
      sanitizeCsvCell(result.monthLabel),
    ].join(','),
  );
  lines.push(
    [
      'Date',
      'Particulars',
      'Voucher Type',
      'Voucher No',
      'Debit (INR)',
      'Credit (INR)',
      'Running Balance',
      'Narration',
    ]
      .map((h) => sanitizeCsvCell(h))
      .join(','),
  );
  for (const r of result.rows) {
    lines.push(
      [
        formatIsoToDisplayDate(r.date),
        r.particulars,
        r.voucherType,
        r.voucherNo,
        r.debit > 0 ? r.debit.toFixed(2) : '',
        r.credit > 0 ? r.credit.toFixed(2) : '',
        formatSignedBalance(r.runningBalance, r.runningSide),
        r.narration,
      ]
        .map((c) => sanitizeCsvCell(c))
        .join(','),
    );
  }
  lines.push(
    [
      '',
      'Closing Balance',
      '',
      '',
      result.totalDebit.toFixed(2),
      result.totalCredit.toFixed(2),
      formatSignedBalance(result.closingBalance, result.closingSide),
      '',
    ]
      .map((c) => sanitizeCsvCell(c))
      .join(','),
  );
  return lines.join('\r\n');
}

// ============================================================================
// Pure XSS-Safe HTML Formatters (Pinned Footer & A4 Print Sheet — Rule 91)
// ============================================================================

export function renderTrialBalancePinnedFooterHtml(params: {
  label: string;
  totals: AnkeTrialBalanceTotals;
  showOpeningBalance: boolean;
  showTransactions: boolean;
}): string {
  const { label, totals, showOpeningBalance, showTransactions } = params;
  const metrics: string[] = [];

  if (showOpeningBalance) {
    metrics.push(`
      <div class="anke-tb-footer-metric">
        <span class="anke-tb-footer-metric-label">Opening Dr</span>
        <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(totals.openingDebit))}</span>
      </div>
      <div class="anke-tb-footer-metric">
        <span class="anke-tb-footer-metric-label">Opening Cr</span>
        <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(totals.openingCredit))}</span>
      </div>
    `);
  }

  if (showTransactions) {
    metrics.push(`
      <div class="anke-tb-footer-metric">
        <span class="anke-tb-footer-metric-label">Txns Dr</span>
        <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(totals.periodDebit))}</span>
      </div>
      <div class="anke-tb-footer-metric">
        <span class="anke-tb-footer-metric-label">Txns Cr</span>
        <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(totals.periodCredit))}</span>
      </div>
    `);
  }

  const valClass = totals.isBalanced ? 'is-gold' : 'is-alert';
  metrics.push(`
    <div class="anke-tb-footer-metric">
      <span class="anke-tb-footer-metric-label">Closing Debit</span>
      <span class="anke-tb-footer-metric-val ${valClass}">₹${escapeAnkeHtml(formatInrAmount(totals.closingDebit))}</span>
    </div>
    <div class="anke-tb-footer-metric">
      <span class="anke-tb-footer-metric-label">Closing Credit</span>
      <span class="anke-tb-footer-metric-val ${valClass}">₹${escapeAnkeHtml(formatInrAmount(totals.closingCredit))}</span>
    </div>
  `);

  const balanceStatus = totals.isBalanced
    ? 'Balanced (Dr = Cr)'
    : `Difference: ₹${formatInrAmount(fromPaise(totals.closingDifferencePaise))}`;

  return `
    <div class="anke-tb-pinned-footer" role="region" aria-label="Trial Balance Grand Total">
      <div>
        <strong>${escapeAnkeHtml(label)}</strong>
        <span style="margin-left:10px;opacity:0.78;font-size:11.5px;">${escapeAnkeHtml(balanceStatus)}</span>
      </div>
      <div class="anke-tb-footer-totals">
        ${metrics.join('')}
      </div>
    </div>
  `;
}

export function renderTrialBalancePrintSheetHtml(params: {
  companyName: string;
  title: string;
  subtitle: string;
  report: AnkeTrialBalanceReport;
  rows: AnkeTrialBalanceDisplayRow[];
  totals: AnkeTrialBalanceTotals;
  showOpeningBalance: boolean;
  showTransactions: boolean;
}): string {
  const {
    companyName,
    title,
    subtitle,
    rows,
    totals,
    showOpeningBalance,
    showTransactions,
  } = params;

  const theadCols: string[] = ['<th>Particulars</th>'];
  if (showOpeningBalance) {
    theadCols.push('<th class="is-num">Opening Dr</th>', '<th class="is-num">Opening Cr</th>');
  }
  if (showTransactions) {
    theadCols.push('<th class="is-num">Txns Dr</th>', '<th class="is-num">Txns Cr</th>');
  }
  theadCols.push('<th class="is-num">Closing Dr</th>', '<th class="is-num">Closing Cr</th>');

  const bodyRows = rows
    .map((r) => {
      const padLeft = r.depth * 14;
      const weight = r.kind === 'GROUP' || r.kind === 'OPENING_DIFF' ? 'font-weight:700;' : '';
      const cells: string[] = [
        `<td style="padding-left:${6 + padLeft}px;${weight}">${escapeAnkeHtml(r.name)}</td>`,
      ];
      if (showOpeningBalance) {
        cells.push(
          `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.openingDebit))}</td>`,
          `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.openingCredit))}</td>`,
        );
      }
      if (showTransactions) {
        cells.push(
          `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.periodDebit))}</td>`,
          `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.periodCredit))}</td>`,
        );
      }
      cells.push(
        `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.closingDebit))}</td>`,
        `<td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.closingCredit))}</td>`,
      );
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');

  const footCols: string[] = ['<td><strong>Grand Total</strong></td>'];
  if (showOpeningBalance) {
    footCols.push(
      `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.openingDebit))}</strong></td>`,
      `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.openingCredit))}</strong></td>`,
    );
  }
  if (showTransactions) {
    footCols.push(
      `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.periodDebit))}</strong></td>`,
      `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.periodCredit))}</strong></td>`,
    );
  }
  footCols.push(
    `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.closingDebit))}</strong></td>`,
    `<td class="is-num"><strong>${escapeAnkeHtml(formatInrAmount(totals.closingCredit))}</strong></td>`,
  );

  return `
    <div class="anke-tb-print-sheet" aria-hidden="true">
      <div style="text-align:center;margin-bottom:10px;">
        <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
        <div style="font-size:11pt;font-weight:600;margin-top:2px;">${escapeAnkeHtml(title)}</div>
        <div style="font-size:9pt;color:#444444;margin-top:2px;">${escapeAnkeHtml(subtitle)}</div>
      </div>
      <table>
        <thead><tr>${theadCols.join('')}</tr></thead>
        <tbody>${bodyRows}</tbody>
        <tfoot><tr>${footCols.join('')}</tr></tfoot>
      </table>
    </div>
  `;
}

// ============================================================================
// File Download Helper (Safe Browser CSV Export)
// ============================================================================

function triggerCsvDownload(filename: string, csvContent: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  try {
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
  } catch {
    // Non-DOM or restricted environment fallback: CSV string is still returned
  }
}

// ============================================================================
// Interactive Full-Width Trial Balance Screen (Rules 1, 2, 3, 18, 19, 69, 100)
// ============================================================================

interface QuickJumpItem {
  id: string;
  kind: 'GROUP' | 'LEDGER' | 'TOGGLE_ZERO';
  label: string;
  subtitle: string;
  closingText: string;
  nature?: string;
}

export async function openTrialBalanceScreen(
  container: HTMLElement,
  options: AnkeTrialBalanceScreenOptions = {},
): Promise<AnkeTrialBalanceScreenHandle> {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId ?? activeCtx?.companyId ?? 'CMP_00001');
  const companyName = options.companyName ?? activeCtx?.name ?? 'Anke Cloud OS Enterprise';

  const initialFy = resolveFyBounds(options.fyKey, options.toDate || options.fromDate);
  let activeFyKey = initialFy.fyKey;
  let activeFromDate = normalizeIsoDate(options.fromDate) || initialFy.fyStart;
  let activeToDate = normalizeIsoDate(options.toDate) || initialFy.fyEnd;

  let viewMode: AnkeTrialBalanceViewMode = options.initialViewMode ?? 'GROUP';
  let showOpeningBalance = options.initialShowOpeningBalance ?? false;
  let showTransactions = options.initialShowTransactions ?? false;
  let includeZeroBalanceLedgers = options.initialIncludeZeroBalanceLedgers ?? false;
  let showF12ConfigBar = false;
  let showDateModal = false;
  let isDrawerOpen = false;
  let allExpanded = false;
  const expandedGroupIds = new Set<string>();

  // 4-level drill-down navigation state
  let drillLevel: AnkeTrialBalanceDrillLevel = 'TRIAL_BALANCE';
  const groupStack: Array<{ groupId: string; groupName: string }> = [];
  let activeLedgerId: string | null = null;
  let activeMonthKey: string | null = null;

  // Loaded vault data
  let loadedGroups: AnkeAccountGroup[] = [];
  let loadedLedgers: AnkeLedgerMasterRecord[] = [];
  let ledgersById = new Map<string, AnkeLedgerMasterRecord>();
  let loadedVouchers: AnkeVoucherRecord[] = [];
  let report: AnkeTrialBalanceReport | null = null;
  let currentDisplayRows: AnkeTrialBalanceDisplayRow[] = [];
  let currentMonthlySummary: AnkeTrialBalanceMonthlySummary | null = null;
  let currentLedgerVouchers: AnkeTrialBalanceLedgerVouchersResult | null = null;

  // Handles
  let shellHandles: AnkeShellHandles | null = null;
  let activeTableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let fuzzyHandle: AnkeFuzzySelectionHandle<QuickJumpItem> | null = null;
  let keyboardController: AnkeKeyboardController | null = null;
  let destroyed = false;

  const getScopeGroupId = (): string | null =>
    groupStack.length > 0 ? groupStack[groupStack.length - 1].groupId : null;

  const loadVaultData = async (): Promise<void> => {
    const [{ groups, ledgers }, vouchersFile] = await Promise.all([
      loadAllLedgers(companyId, { vault }),
      vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
        fy: activeFyKey,
      }),
    ]);

    loadedGroups = groups;
    loadedLedgers = ledgers;
    ledgersById = new Map(ledgers.map((l) => [l.id, l]));
    loadedVouchers = ((vouchersFile?.vouchers || []) as unknown as AnkeVoucherRecord[]) ?? [];

    report = computeTrialBalanceReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      fromDate: activeFromDate,
      toDate: activeToDate,
      fyKey: activeFyKey,
    });
  };

  let drawerUnmountCleanup: (() => void) | null = null;

  const closeDrawer = (): void => {
    if (!isDrawerOpen) return;
    isDrawerOpen = false;
    fuzzyHandle?.destroy();
    fuzzyHandle = null;
    drawerUnmountCleanup?.();
    drawerUnmountCleanup = null;
    const host = container.querySelector('.anke-tb-drawer-overlay') as HTMLElement | null;
    if (host) host.remove();
  };

  const openLeftFuzzyDrawer = (): void => {
    if (!report) return;
    closeDrawer();
    isDrawerOpen = true;

    const drawer = document.createElement('div');
    drawer.className = 'anke-left-drawer anke-tb-drawer-overlay';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Trial Balance Quick Jump & Filter');
    drawer.style.position = 'fixed';
    drawer.style.left = '0';
    drawer.style.top = '0';
    drawer.style.bottom = '0';
    drawer.style.width = '360px';
    drawer.style.maxWidth = '92vw';
    drawer.style.zIndex = '40';
    drawer.style.background = '#FDFBF7';
    drawer.style.borderRight = '2px solid #D4AF37';
    drawer.style.boxShadow = '8px 0 28px rgba(51, 51, 51, 0.18)';
    drawer.style.display = 'flex';
    drawer.style.flexDirection = 'column';
    drawer.style.padding = '14px';
    drawer.style.overflow = 'hidden';

    const listHost = document.createElement('div');
    listHost.style.flex = '1';
    listHost.style.minHeight = '0';
    drawer.appendChild(listHost);
    drawerUnmountCleanup = mountAnkeMagicRailDrawer(drawer, container);

    const jumpItems: QuickJumpItem[] = [
      {
        id: '__toggle_zero__',
        kind: 'TOGGLE_ZERO',
        label: includeZeroBalanceLedgers
          ? 'Hide Zero-Balance Ledgers'
          : 'Include Zero-Balance Ledgers',
        subtitle: includeZeroBalanceLedgers
          ? 'Currently showing all ledgers including ₹0.00'
          : 'Currently showing active/non-zero ledgers only',
        closingText: includeZeroBalanceLedgers ? 'ON' : 'OFF',
        nature: 'Filter',
      },
    ];

    for (const gm of report.groupsById.values()) {
      if (!includeZeroBalanceLedgers && !gm.hasActivityOrBalance) continue;
      const side: AnkeEntrySide = gm.closingNetDrPaise >= 0 ? 'Dr' : 'Cr';
      jumpItems.push({
        id: gm.groupId,
        kind: 'GROUP',
        label: gm.groupName,
        subtitle: `Group · ${gm.nature} · ${gm.ledgerCount} ledger(s)`,
        closingText: formatSignedBalance(
          Math.max(gm.closingDebit, gm.closingCredit),
          side,
        ),
        nature: gm.nature,
      });
    }

    for (const lm of report.allLedgersSorted) {
      if (!includeZeroBalanceLedgers && !lm.hasActivityOrBalance) continue;
      const side: AnkeEntrySide = lm.closingNetDrPaise >= 0 ? 'Dr' : 'Cr';
      jumpItems.push({
        id: lm.ledgerId,
        kind: 'LEDGER',
        label: lm.ledgerName,
        subtitle: `Ledger · Under ${lm.groupName}`,
        closingText: formatSignedBalance(
          Math.max(lm.closingDebit, lm.closingCredit),
          side,
        ),
        nature: lm.nature,
      });
    }

    fuzzyHandle = renderFuzzySelectionList<QuickJumpItem>(listHost, jumpItems, {
      title: 'Jump to Group / Ledger or Filter',
      overlayMode: 'inline',
      getLabel: (item) => item.label,
      getSubtitle: (item) => item.subtitle,
      searchFields: (item) => [item.label, item.subtitle, item.nature ?? ''],
      getContextHint: (item): AnkeFuzzyContextHint => ({
        title: item.label,
        liveBalance: item.closingText,
        lines: [
          { label: 'Scope', value: item.subtitle },
          {
            label: 'Action',
            value:
              item.kind === 'TOGGLE_ZERO'
                ? 'Press Enter to toggle zero-balance ledgers'
                : item.kind === 'GROUP'
                  ? 'Press Enter to drill into Group'
                  : 'Press Enter to open 12-Month Summary',
          },
        ],
      }),
      onSelect: (item) => {
        closeDrawer();
        if (item.kind === 'TOGGLE_ZERO') {
          includeZeroBalanceLedgers = !includeZeroBalanceLedgers;
          showToast(
            includeZeroBalanceLedgers
              ? 'Showing zero-balance ledgers'
              : 'Hiding zero-balance ledgers',
            'info',
            2000,
          );
          renderWorkspace();
          return;
        }
        if (item.kind === 'GROUP') {
          const gm = report?.groupsById.get(item.id);
          if (gm) {
            drillLevel = 'TRIAL_BALANCE';
            activeLedgerId = null;
            activeMonthKey = null;
            groupStack.length = 0;
            groupStack.push({ groupId: gm.groupId, groupName: gm.groupName });
            renderWorkspace();
          }
          return;
        }
        if (item.kind === 'LEDGER') {
          drillLevel = 'LEDGER_MONTHLY';
          activeLedgerId = item.id;
          activeMonthKey = null;
          renderWorkspace();
        }
      },
      onClose: () => {
        closeDrawer();
      },
    });
  };

  const toggleExpandAll = (): void => {
    if (!report) return;
    if (viewMode === 'LEDGER') {
      viewMode = 'GROUP';
    }
    allExpanded = !allExpanded;
    expandedGroupIds.clear();
    if (allExpanded) {
      for (const gm of report.groupsById.values()) {
        expandedGroupIds.add(gm.groupId);
      }
    }
    showToast(
      allExpanded ? 'Expanded all account groups (Alt+F1)' : 'Collapsed to Primary Groups (Alt+F1)',
      'info',
      2000,
    );
    renderWorkspace();
  };

  const doCsvExport = (): string => {
    if (!report) return '';
    let csv = '';
    let fileName = `Anke_Trial_Balance_${activeFyKey}.csv`;

    if (drillLevel === 'LEDGER_MONTHLY' && currentMonthlySummary) {
      csv = exportLedgerMonthlySummaryToCsv(currentMonthlySummary, companyName);
      fileName = `Anke_Monthly_${currentMonthlySummary.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeFyKey}.csv`;
    } else if (drillLevel === 'LEDGER_VOUCHERS' && currentLedgerVouchers) {
      csv = exportLedgerVouchersToCsv(currentLedgerVouchers, companyName);
      fileName = `Anke_Vouchers_${currentLedgerVouchers.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeMonthKey ?? activeFyKey}.csv`;
    } else {
      const scopeTitle =
        groupStack.length > 0
          ? `Trial Balance — ${groupStack[groupStack.length - 1].groupName}`
          : viewMode === 'LEDGER'
            ? 'Trial Balance (Ledger-wise)'
            : 'Trial Balance (Group-wise)';
      csv = exportTrialBalanceToCsv({
        report,
        rows: currentDisplayRows,
        viewMode,
        showOpeningBalance,
        showTransactions,
        companyName,
        scopeTitle,
      });
    }

    triggerCsvDownload(fileName, csv);
    showToast(`Exported sanitized CSV: ${fileName}`, 'success', 2000);
    return csv;
  };

  const doPrint = (): void => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const switchFinancialYear = async (direction: -1 | 1): Promise<void> => {
    const startYear = Number(activeFyKey.slice(0, 4)) || new Date().getFullYear();
    const nextStartYear = startYear + direction;
    const nextEndShort = String(nextStartYear + 1).slice(-2);
    activeFyKey = `${nextStartYear}_${nextEndShort}`;
    activeFromDate = `${nextStartYear}-04-01`;
    activeToDate = `${nextStartYear + 1}-03-31`;
    drillLevel = 'TRIAL_BALANCE';
    groupStack.length = 0;
    activeLedgerId = null;
    activeMonthKey = null;
    await loadVaultData();
    showToast(`Switched period to FY ${nextStartYear}-${nextEndShort}`, 'info', 2000);
    renderWorkspace();
  };

  const handleStepBack = (): void => {
    if (isDrawerOpen) {
      closeDrawer();
      return;
    }
    if (showDateModal) {
      showDateModal = false;
      renderWorkspace();
      return;
    }
    if (showF12ConfigBar) {
      showF12ConfigBar = false;
      renderWorkspace();
      return;
    }
    if (drillLevel === 'LEDGER_VOUCHERS') {
      drillLevel = 'LEDGER_MONTHLY';
      activeMonthKey = null;
      renderWorkspace();
      return;
    }
    if (drillLevel === 'LEDGER_MONTHLY') {
      drillLevel = 'TRIAL_BALANCE';
      activeLedgerId = null;
      renderWorkspace();
      return;
    }
    if (groupStack.length > 0) {
      groupStack.pop();
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  };

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'View & Structure',
      items: [
        {
          id: 'tb-f5',
          shortcut: 'F5',
          label: viewMode === 'GROUP' ? 'Ledger-wise View' : 'Group-wise View',
          active: viewMode === 'LEDGER',
          onClick: () => {
            viewMode = viewMode === 'GROUP' ? 'LEDGER' : 'GROUP';
            if (viewMode === 'LEDGER') groupStack.length = 0;
            drillLevel = 'TRIAL_BALANCE';
            renderWorkspace();
          },
        },
        {
          id: 'tb-altf1',
          shortcut: 'Alt+F1',
          label: allExpanded ? 'Collapse All' : 'Expand All Groups',
          active: allExpanded,
          onClick: () => toggleExpandAll(),
        },
        {
          id: 'tb-f12',
          shortcut: 'F12',
          label: 'Configure Columns',
          active: showF12ConfigBar,
          onClick: () => {
            showF12ConfigBar = !showF12ConfigBar;
            renderWorkspace();
          },
        },
      ],
    },
    {
      title: 'Search & Period',
      items: [
        {
          id: 'tb-ctrlf',
          shortcut: 'Ctrl+F',
          label: 'Jump / Filter Drawer',
          active: isDrawerOpen,
          onClick: () => openLeftFuzzyDrawer(),
        },
        {
          id: 'tb-f2',
          shortcut: 'F2',
          label: 'Date Range',
          active: showDateModal,
          onClick: () => {
            showDateModal = !showDateModal;
            renderWorkspace();
          },
        },
        {
          id: 'tb-altf2-prev',
          shortcut: 'Alt+F2',
          label: 'Previous FY',
          onClick: () => {
            void switchFinancialYear(-1);
          },
        },
        {
          id: 'tb-altf2-next',
          shortcut: 'Shift+F2',
          label: 'Next FY',
          onClick: () => {
            void switchFinancialYear(1);
          },
        },
      ],
    },
    {
      title: 'Export & Print',
      items: [
        {
          id: 'tb-alte',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'tb-ctrlp',
          shortcut: 'Ctrl+P',
          label: 'Print A4 Sheet',
          onClick: () => doPrint(),
        },
      ],
    },
  ];

  const renderBreadcrumbHtml = (): string => {
    const parts: string[] = [];

    if (drillLevel === 'TRIAL_BALANCE' && groupStack.length === 0) {
      parts.push(`<span class="anke-tb-crumb-current">Trial Balance (${viewMode === 'GROUP' ? 'Group-wise' : 'Ledger-wise'})</span>`);
    } else {
      parts.push(
        `<button type="button" class="anke-tb-crumb-btn" data-tb-crumb="root">Trial Balance</button>`,
      );
    }

    groupStack.forEach((g, idx) => {
      const isLast = drillLevel === 'TRIAL_BALANCE' && idx === groupStack.length - 1;
      parts.push('<span aria-hidden="true">›</span>');
      if (isLast) {
        parts.push(`<span class="anke-tb-crumb-current">${escapeAnkeHtml(g.groupName)}</span>`);
      } else {
        parts.push(
          `<button type="button" class="anke-tb-crumb-btn" data-tb-crumb="group:${idx}">${escapeAnkeHtml(g.groupName)}</button>`,
        );
      }
    });

    if (activeLedgerId && (drillLevel === 'LEDGER_MONTHLY' || drillLevel === 'LEDGER_VOUCHERS')) {
      const ledgerName = ledgersById.get(activeLedgerId)?.name ?? 'Ledger';
      parts.push('<span aria-hidden="true">›</span>');
      if (drillLevel === 'LEDGER_MONTHLY') {
        parts.push(
          `<span class="anke-tb-crumb-current">${escapeAnkeHtml(ledgerName)} (12-Month Summary)</span>`,
        );
      } else {
        parts.push(
          `<button type="button" class="anke-tb-crumb-btn" data-tb-crumb="monthly">${escapeAnkeHtml(ledgerName)}</button>`,
        );
        parts.push('<span aria-hidden="true">›</span>');
        const mLabel = currentLedgerVouchers?.monthLabel ?? activeMonthKey ?? 'Month Vouchers';
        parts.push(`<span class="anke-tb-crumb-current">${escapeAnkeHtml(mLabel)}</span>`);
      }
    }

    const hint =
      drillLevel === 'TRIAL_BALANCE'
        ? 'Enter: Drill Down · F5: Ledger/Group · Alt+F1: Expand All · F12: Columns · Esc: Back'
        : drillLevel === 'LEDGER_MONTHLY'
          ? 'Enter: Open Month Vouchers · Alt+E: Export CSV · Esc: Back to Trial Balance'
          : 'Enter: Alter Voucher · Alt+E: Export CSV · Esc: Back to Monthly Summary';

    return `
      <div class="anke-tb-breadcrumb anke-no-print">
        <div class="anke-tb-crumb-trail">${parts.join('')}</div>
        <span style="color:var(--text-charcoal-muted);font-size:11.5px;">${escapeAnkeHtml(hint)}</span>
      </div>
    `;
  };

  const renderF12ConfigBarHtml = (): string => {
    if (!showF12ConfigBar) return '';
    return `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F12 Column Configuration">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F12 Display Columns:</strong>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-tb-f12="opening" ${showOpeningBalance ? 'checked' : ''} />
            <span>Opening Balance (Dr / Cr)</span>
          </label>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-tb-f12="transactions" ${showTransactions ? 'checked' : ''} />
            <span>Transactions (Dr / Cr)</span>
          </label>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-tb-f12="zero" ${includeZeroBalanceLedgers ? 'checked' : ''} />
            <span>Include Zero-Balance Ledgers</span>
          </label>
        </div>
        <button type="button" class="anke-tb-mode-btn" data-tb-action="close-f12">Done (Esc)</button>
      </div>
    `;
  };

  const renderDateRangeBarHtml = (): string => {
    if (!showDateModal) return '';
    return `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F2 Date Range Selector">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F2 Period Filter (FY ${escapeAnkeHtml(activeFyKey.replace('_', '-'))}):</strong>
          <label class="anke-tb-f12-check">
            <span>From</span>
            <input type="date" class="anke-input" data-tb-date="from" value="${escapeAnkeHtml(activeFromDate)}" style="padding:4px 8px;font-size:12px;" />
          </label>
          <label class="anke-tb-f12-check">
            <span>To</span>
            <input type="date" class="anke-input" data-tb-date="to" value="${escapeAnkeHtml(activeToDate)}" style="padding:4px 8px;font-size:12px;" />
          </label>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn is-active" data-tb-action="apply-date">Apply Period</button>
          <button type="button" class="anke-tb-mode-btn" data-tb-action="close-date">Cancel</button>
        </div>
      </div>
    `;
  };

  const renderWorkspace = (): void => {
    if (destroyed || !report) return;

    activeTableHandle?.destroy();
    activeTableHandle = null;

    const fyLabel = `FY ${activeFyKey.replace('_', '-')}`;
    const periodLabel = `${formatIsoToDisplayDate(activeFromDate)} to ${formatIsoToDisplayDate(activeToDate)}`;

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'TRIAL BALANCE',
      screenTitle: `${companyName} — Trial Balance`,
      topbarMetaHtml: `
        <span>${escapeAnkeHtml(fyLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(periodLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${report.eligibleVoucherCount} Finalized Vouchers</span>
      `,
      topbarShortcuts: [
        { id: 'tb-top-f5', shortcut: 'F5', label: viewMode === 'GROUP' ? 'Ledger-wise' : 'Group-wise', variant: 'topbar' },
        { id: 'tb-top-altf1', shortcut: 'Alt+F1', label: allExpanded ? 'Collapse' : 'Expand All', variant: 'topbar' },
        { id: 'tb-top-f12', shortcut: 'F12', label: 'Columns', variant: 'topbar' },
        { id: 'tb-top-ctrlf', shortcut: 'Ctrl+F', label: 'Search', variant: 'topbar' },
        { id: 'tb-top-alte', shortcut: 'Alt+E', label: 'CSV', variant: 'topbar' },
        { id: 'tb-top-ctrlp', shortcut: 'Ctrl+P', label: 'Print', variant: 'topbar' },
      ],
      sidebarSections: [],
      footerActions: [
        {
          id: 'tb-footer-f5',
          shortcut: 'F5',
          label: viewMode === 'GROUP' ? 'Ledger-wise' : 'Group-wise',
          onClick: () => {
            viewMode = viewMode === 'GROUP' ? 'LEDGER' : 'GROUP';
            if (viewMode === 'LEDGER') groupStack.length = 0;
            drillLevel = 'TRIAL_BALANCE';
            renderWorkspace();
          },
        },
        {
          id: 'tb-footer-f12',
          shortcut: 'F12',
          label: 'Columns',
          onClick: () => {
            showF12ConfigBar = !showF12ConfigBar;
            renderWorkspace();
          },
        },
        {
          id: 'tb-footer-csv',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'tb-footer-esc',
          shortcut: 'Esc',
          label: 'Back',
          onClick: () => handleStepBack(),
        },
      ],
    });

    const railActions: AnkeMagicRailAction[] = buildSidebarSections().flatMap((sec) =>
      sec.items.map((item) => ({
        id: item.id,
        shortcut: item.shortcut || '',
        label: item.label,
        active: item.active,
        onClick: item.onClick,
      }))
    );
    setAnkeMagicRailReportActions('Trial Balance', railActions);

    const host = shellHandles.mainEl ?? container;

    // Rule 69 Opening Balance Difference Banner (Rich Maroon #800000)
    const openingDiffBannerHtml = report.openingBalanceSummary.hasDifference
      ? renderOpeningBalanceDifferenceBannerHtml(
          report.openingBalanceSummary,
          options.onOpenOpeningBalanceFix ? 'Review Opening Balances' : undefined,
        )
      : '';

    const wrap = document.createElement('div');
    wrap.className = 'anke-tb-wrap';

    const scopeGroupId = getScopeGroupId();
    const activeScopeTitle =
      drillLevel === 'LEDGER_VOUCHERS' && currentLedgerVouchers
        ? `${currentLedgerVouchers.ledgerName} — ${currentLedgerVouchers.monthLabel}`
        : drillLevel === 'LEDGER_MONTHLY' && activeLedgerId
          ? `${ledgersById.get(activeLedgerId)?.name ?? 'Ledger'} — Monthly Summary`
          : scopeGroupId
            ? `${report.groupsById.get(scopeGroupId)?.groupName ?? 'Group'} — Sub-Group Summary`
            : `Trial Balance (${viewMode === 'GROUP' ? 'Group-wise Summary' : 'Flat Ledger-wise'})`;

    wrap.innerHTML = `
      ${openingDiffBannerHtml}
      <div class="anke-tb-toolbar anke-no-print">
        <div class="anke-tb-title-block">
          <h2 class="anke-tb-title">${escapeAnkeHtml(activeScopeTitle)}</h2>
          <div class="anke-tb-meta">
            <span>${escapeAnkeHtml(fyLabel)}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(periodLabel)}</span>
            ${
              report.excludedVoucherCount > 0
                ? `<span>·</span><span>${report.excludedVoucherCount} unfinalized/non-accounting voucher(s) excluded</span>`
                : ''
            }
          </div>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn ${viewMode === 'GROUP' && drillLevel === 'TRIAL_BALANCE' ? 'is-active' : ''}" data-tb-action="mode-group">Group-wise (F5)</button>
          <button type="button" class="anke-tb-mode-btn ${viewMode === 'LEDGER' && drillLevel === 'TRIAL_BALANCE' ? 'is-active' : ''}" data-tb-action="mode-ledger">Ledger-wise (F5)</button>
          <button type="button" class="anke-tb-mode-btn ${allExpanded ? 'is-active' : ''}" data-tb-action="expand-all">${allExpanded ? 'Collapse All' : 'Expand All'} (Alt+F1)</button>
          <button type="button" class="anke-tb-mode-btn ${showF12ConfigBar ? 'is-active' : ''}" data-tb-action="toggle-f12">Columns (F12)</button>
          <button type="button" class="anke-tb-mode-btn" data-tb-action="open-drawer">Search / Filter (Ctrl+F)</button>
        </div>
      </div>
      ${renderF12ConfigBarHtml()}
      ${renderDateRangeBarHtml()}
      ${renderBreadcrumbHtml()}
      <div class="anke-tb-table-card">
        <div class="anke-tb-virtual-host" data-tb-table-host></div>
        <div data-tb-footer-host></div>
      </div>
      <div data-tb-print-host></div>
    `;

    host.innerHTML = '';
    host.appendChild(wrap);

    // Wire banner button (Rule 69)
    const bannerBtn = wrap.querySelector('[data-action="fix-opening-balance"]') as HTMLElement | null;
    if (bannerBtn && options.onOpenOpeningBalanceFix) {
      bannerBtn.addEventListener('click', () => options.onOpenOpeningBalanceFix?.());
    }

    // Wire toolbar & config controls
    wrap.querySelector('[data-tb-action="mode-group"]')?.addEventListener('click', () => {
      viewMode = 'GROUP';
      drillLevel = 'TRIAL_BALANCE';
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-action="mode-ledger"]')?.addEventListener('click', () => {
      viewMode = 'LEDGER';
      groupStack.length = 0;
      drillLevel = 'TRIAL_BALANCE';
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-action="expand-all"]')?.addEventListener('click', () => {
      toggleExpandAll();
    });
    wrap.querySelector('[data-tb-action="toggle-f12"]')?.addEventListener('click', () => {
      showF12ConfigBar = !showF12ConfigBar;
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-action="close-f12"]')?.addEventListener('click', () => {
      showF12ConfigBar = false;
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-action="open-drawer"]')?.addEventListener('click', () => {
      openLeftFuzzyDrawer();
    });

    wrap.querySelector('[data-tb-f12="opening"]')?.addEventListener('change', (ev) => {
      showOpeningBalance = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-f12="transactions"]')?.addEventListener('change', (ev) => {
      showTransactions = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-f12="zero"]')?.addEventListener('change', (ev) => {
      includeZeroBalanceLedgers = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });

    wrap.querySelector('[data-tb-action="apply-date"]')?.addEventListener('click', async () => {
      const fromInput = wrap.querySelector('[data-tb-date="from"]') as HTMLInputElement | null;
      const toInput = wrap.querySelector('[data-tb-date="to"]') as HTMLInputElement | null;
      const nextFrom = normalizeIsoDate(fromInput?.value);
      const nextTo = normalizeIsoDate(toInput?.value);
      if (!nextFrom || !nextTo || nextFrom > nextTo) {
        showToast('Please select a valid From and To date range', 'error', 2000);
        return;
      }
      activeFromDate = nextFrom;
      activeToDate = nextTo;
      showDateModal = false;
      await loadVaultData();
      showToast(
        `Period updated: ${formatIsoToDisplayDate(activeFromDate)} to ${formatIsoToDisplayDate(activeToDate)}`,
        'success',
        2000,
      );
      renderWorkspace();
    });
    wrap.querySelector('[data-tb-action="close-date"]')?.addEventListener('click', () => {
      showDateModal = false;
      renderWorkspace();
    });

    // Wire breadcrumb buttons
    wrap.querySelectorAll<HTMLButtonElement>('[data-tb-crumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tb-crumb') ?? '';
        if (target === 'root') {
          drillLevel = 'TRIAL_BALANCE';
          groupStack.length = 0;
          activeLedgerId = null;
          activeMonthKey = null;
          renderWorkspace();
        } else if (target === 'monthly') {
          drillLevel = 'LEDGER_MONTHLY';
          activeMonthKey = null;
          renderWorkspace();
        } else if (target.startsWith('group:')) {
          const idx = Number(target.slice(6));
          if (Number.isFinite(idx) && idx >= 0) {
            groupStack.splice(idx + 1);
            drillLevel = 'TRIAL_BALANCE';
            activeLedgerId = null;
            activeMonthKey = null;
            renderWorkspace();
          }
        }
      });
    });

    const tableHost = wrap.querySelector('[data-tb-table-host]') as HTMLElement;
    const footerHost = wrap.querySelector('[data-tb-footer-host]') as HTMLElement;
    const printHost = wrap.querySelector('[data-tb-print-host]') as HTMLElement;

    // Render active drill level table + footer + A4 print sheet
    if (drillLevel === 'LEDGER_MONTHLY' && activeLedgerId) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const ledgerMetric = report.ledgersById.get(activeLedgerId);
      if (!ledgerRec || !ledgerMetric) {
        drillLevel = 'TRIAL_BALANCE';
        renderWorkspace();
        return;
      }

      currentMonthlySummary = computeLedgerMonthlySummary({
        ledger: ledgerRec,
        groupName: ledgerMetric.groupName,
        nature: ledgerMetric.nature,
        vouchers: loadedVouchers,
        fyKey: activeFyKey,
      });

      const columns: AnkeVirtualColumn<AnkeTrialBalanceMonthRow>[] = [
        {
          key: 'monthLabel',
          label: 'Month (Apr – Mar)',
          align: 'left',
          renderCell: (row) =>
            `<span class="anke-tb-group-label">${escapeAnkeHtml(row.monthLabel)}</span><span class="anke-tb-subtext">(${row.voucherCount} vch)</span>`,
        },
        {
          key: 'opening',
          label: 'Opening Balance',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            escapeAnkeHtml(formatSignedBalance(row.openingBalance, row.openingSide)),
        },
        {
          key: 'debit',
          label: 'Debit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.debit)),
        },
        {
          key: 'credit',
          label: 'Credit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.credit)),
        },
        {
          key: 'closing',
          label: 'Closing Balance',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<strong>${escapeAnkeHtml(formatSignedBalance(row.closingBalance, row.closingSide))}</strong>`,
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkeTrialBalanceMonthRow>(tableHost, {
        items: currentMonthlySummary.months,
        columns,
        rowHeight: 38,
        viewportHeight: 460,
        ariaLabel: `12-Month Summary for ${currentMonthlySummary.ledgerName}`,
        emptyTitle: 'No monthly rows available',
        emptySubtitle: 'Switch Financial Year to view ledger history.',
        onSelectRow: (row) => {
          activeMonthKey = row.monthKey;
          drillLevel = 'LEDGER_VOUCHERS';
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      footerHost.innerHTML = `
        <div class="anke-tb-pinned-footer">
          <div>
            <strong>12-Month Total — ${escapeAnkeHtml(currentMonthlySummary.ledgerName)}</strong>
            <span style="margin-left:10px;opacity:0.78;font-size:11.5px;">${currentMonthlySummary.totalVouchers} voucher(s)</span>
          </div>
          <div class="anke-tb-footer-totals">
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Opening</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatSignedBalance(currentMonthlySummary.openingBalance, currentMonthlySummary.openingSide))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Total Dr</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(currentMonthlySummary.totalDebit))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Total Cr</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(currentMonthlySummary.totalCredit))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Closing</span>
              <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatSignedBalance(currentMonthlySummary.closingBalance, currentMonthlySummary.closingSide))}</span>
            </div>
          </div>
        </div>
      `;

      printHost.innerHTML = `
        <div class="anke-tb-print-sheet" aria-hidden="true">
          <div style="text-align:center;margin-bottom:10px;">
            <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
            <div style="font-size:11pt;font-weight:600;">Ledger Monthly Summary — ${escapeAnkeHtml(currentMonthlySummary.ledgerName)}</div>
            <div style="font-size:9pt;">${escapeAnkeHtml(fyLabel)}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th class="is-num">Opening Balance</th>
                <th class="is-num">Debit (₹)</th>
                <th class="is-num">Credit (₹)</th>
                <th class="is-num">Closing Balance</th>
              </tr>
            </thead>
            <tbody>
              ${currentMonthlySummary.months
                .map(
                  (m) => `<tr>
                    <td>${escapeAnkeHtml(m.monthLabel)}</td>
                    <td class="is-num">${escapeAnkeHtml(formatSignedBalance(m.openingBalance, m.openingSide))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(m.debit))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(m.credit))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatSignedBalance(m.closingBalance, m.closingSide))}</td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    if (drillLevel === 'LEDGER_VOUCHERS' && activeLedgerId && activeMonthKey) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const ledgerMetric = report.ledgersById.get(activeLedgerId);
      const monthInfo = currentMonthlySummary?.months.find((m) => m.monthKey === activeMonthKey);
      if (!ledgerRec || !ledgerMetric || !monthInfo) {
        drillLevel = 'LEDGER_MONTHLY';
        renderWorkspace();
        return;
      }

      currentLedgerVouchers = computeLedgerMonthVouchers({
        ledger: ledgerRec,
        groupName: ledgerMetric.groupName,
        nature: ledgerMetric.nature,
        ledgersById,
        vouchers: loadedVouchers,
        fromDate: monthInfo.fromDate,
        toDate: monthInfo.toDate,
        monthLabel: monthInfo.monthLabel,
        fyStart: report.fyStart,
      });

      const columns: AnkeVirtualColumn<AnkeTrialBalanceLedgerVoucherRow>[] = [
        {
          key: 'date',
          label: 'Date',
          align: 'left',
          renderCell: (row) => escapeAnkeHtml(formatIsoToDisplayDate(row.date)),
        },
        {
          key: 'particulars',
          label: 'Particulars',
          align: 'left',
          renderCell: (row) =>
            `<span class="anke-tb-ledger-label">${escapeAnkeHtml(row.particulars)}</span>${
              row.narration
                ? `<span class="anke-tb-subtext">${escapeAnkeHtml(row.narration.slice(0, 48))}</span>`
                : ''
            }`,
        },
        {
          key: 'voucherType',
          label: 'Vch Type',
          align: 'left',
          renderCell: (row) => escapeAnkeHtml(row.voucherType),
        },
        {
          key: 'voucherNo',
          label: 'Vch No.',
          align: 'left',
          renderCell: (row) => escapeAnkeHtml(row.voucherNo),
        },
        {
          key: 'debit',
          label: 'Debit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.debit)),
        },
        {
          key: 'credit',
          label: 'Credit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.credit)),
        },
        {
          key: 'running',
          label: 'Running Balance',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<strong>${escapeAnkeHtml(formatSignedBalance(row.runningBalance, row.runningSide))}</strong>`,
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkeTrialBalanceLedgerVoucherRow>(tableHost, {
        items: currentLedgerVouchers.rows,
        columns,
        rowHeight: 38,
        viewportHeight: 460,
        ariaLabel: `Ledger Vouchers for ${currentLedgerVouchers.ledgerName} in ${currentLedgerVouchers.monthLabel}`,
        emptyTitle: `No finalized vouchers in ${currentLedgerVouchers.monthLabel}`,
        emptySubtitle: 'Press Esc to return to the 12-Month Summary.',
        onSelectRow: (row) => {
          if (options.onOpenVoucher) {
            options.onOpenVoucher(row.voucherId, row.voucherType);
          } else {
            showToast(`Selected ${row.voucherType} #${row.voucherNo}`, 'info', 2000);
          }
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      footerHost.innerHTML = `
        <div class="anke-tb-pinned-footer">
          <div>
            <strong>${escapeAnkeHtml(currentLedgerVouchers.ledgerName)} · ${escapeAnkeHtml(currentLedgerVouchers.monthLabel)}</strong>
            <span style="margin-left:10px;opacity:0.78;font-size:11.5px;">${currentLedgerVouchers.rows.length} voucher(s)</span>
          </div>
          <div class="anke-tb-footer-totals">
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Opening</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatSignedBalance(currentLedgerVouchers.openingBalance, currentLedgerVouchers.openingSide))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Debit</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(currentLedgerVouchers.totalDebit))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Credit</span>
              <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatInrAmount(currentLedgerVouchers.totalCredit))}</span>
            </div>
            <div class="anke-tb-footer-metric">
              <span class="anke-tb-footer-metric-label">Closing</span>
              <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatSignedBalance(currentLedgerVouchers.closingBalance, currentLedgerVouchers.closingSide))}</span>
            </div>
          </div>
        </div>
      `;

      printHost.innerHTML = `
        <div class="anke-tb-print-sheet" aria-hidden="true">
          <div style="text-align:center;margin-bottom:10px;">
            <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
            <div style="font-size:11pt;font-weight:600;">Ledger Vouchers — ${escapeAnkeHtml(currentLedgerVouchers.ledgerName)}</div>
            <div style="font-size:9pt;">${escapeAnkeHtml(currentLedgerVouchers.monthLabel)}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Particulars</th>
                <th>Vch Type</th>
                <th>Vch No.</th>
                <th class="is-num">Debit (₹)</th>
                <th class="is-num">Credit (₹)</th>
                <th class="is-num">Balance</th>
              </tr>
            </thead>
            <tbody>
              ${currentLedgerVouchers.rows
                .map(
                  (r) => `<tr>
                    <td>${escapeAnkeHtml(formatIsoToDisplayDate(r.date))}</td>
                    <td>${escapeAnkeHtml(r.particulars)}</td>
                    <td>${escapeAnkeHtml(r.voucherType)}</td>
                    <td>${escapeAnkeHtml(r.voucherNo)}</td>
                    <td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.debit))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatAmountOrBlank(r.credit))}</td>
                    <td class="is-num">${escapeAnkeHtml(formatSignedBalance(r.runningBalance, r.runningSide))}</td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    // Level 1: Trial Balance (Root or Scoped Group)
    currentDisplayRows = buildTrialBalanceDisplayRows({
      report,
      viewMode,
      scopeGroupId,
      expandedGroupIds,
      includeZeroBalanceLedgers,
    });

    const scopeTotals = computeScopeTotals(report, viewMode, scopeGroupId);

    const columns: AnkeVirtualColumn<AnkeTrialBalanceDisplayRow>[] = [
      {
        key: 'name',
        label: 'Particulars',
        align: 'left',
        renderCell: (row) => {
          const padPx = row.depth * 18;
          if (row.kind === 'OPENING_DIFF') {
            return `<span class="anke-tb-diff-label" style="padding-left:${padPx}px;">${escapeAnkeHtml(row.name)}</span>`;
          }
          if (row.kind === 'GROUP') {
            const marker = row.canExpand ? (row.isExpanded ? '▾ ' : '▸ ') : '  ';
            return `<span class="anke-tb-group-label" style="padding-left:${padPx}px;">${marker}${escapeAnkeHtml(row.name)}</span><span class="anke-tb-subtext">(${row.childCount ?? 0})</span>`;
          }
          return `<span class="anke-tb-ledger-label" style="padding-left:${padPx}px;">${escapeAnkeHtml(row.name)}</span>${
            viewMode === 'LEDGER'
              ? `<span class="anke-tb-subtext">${escapeAnkeHtml(row.parentGroupName)}</span>`
              : ''
          }`;
        },
      },
    ];

    if (showOpeningBalance) {
      columns.push(
        {
          key: 'openingDebit',
          label: 'Opening Dr (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.openingDebit)),
        },
        {
          key: 'openingCredit',
          label: 'Opening Cr (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.openingCredit)),
        },
      );
    }

    if (showTransactions) {
      columns.push(
        {
          key: 'periodDebit',
          label: 'Txns Dr (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.periodDebit)),
        },
        {
          key: 'periodCredit',
          label: 'Txns Cr (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountOrBlank(row.periodCredit)),
        },
      );
    }

    columns.push(
      {
        key: 'closingDebit',
        label: 'Closing Debit (₹)',
        align: 'right',
        numeric: true,
        renderCell: (row) => {
          const val = formatAmountOrBlank(row.closingDebit);
          return row.kind === 'GROUP' || row.kind === 'OPENING_DIFF'
            ? `<strong>${escapeAnkeHtml(val)}</strong>`
            : escapeAnkeHtml(val);
        },
      },
      {
        key: 'closingCredit',
        label: 'Closing Credit (₹)',
        align: 'right',
        numeric: true,
        renderCell: (row) => {
          const val = formatAmountOrBlank(row.closingCredit);
          return row.kind === 'GROUP' || row.kind === 'OPENING_DIFF'
            ? `<strong>${escapeAnkeHtml(val)}</strong>`
            : escapeAnkeHtml(val);
        },
      },
    );

    activeTableHandle = createVirtualScrollTable<AnkeTrialBalanceDisplayRow>(tableHost, {
      items: currentDisplayRows,
      columns,
      rowHeight: 38,
      viewportHeight: 460,
      ariaLabel: 'Anke Cloud OS Trial Balance',
      emptyTitle: 'No balances found for selected period',
      emptySubtitle: 'Press Ctrl+F to include zero-balance ledgers or F2 to adjust dates.',
      emptyActionLabel: 'Include Zero-Balance Ledgers',
      onEmptyAction: () => {
        includeZeroBalanceLedgers = true;
        renderWorkspace();
      },
      onSelectRow: (row) => {
        if (row.kind === 'GROUP') {
          groupStack.push({ groupId: row.id, groupName: row.name });
          renderWorkspace();
        } else if (row.kind === 'LEDGER') {
          activeLedgerId = row.id;
          activeMonthKey = null;
          drillLevel = 'LEDGER_MONTHLY';
          renderWorkspace();
        } else if (row.kind === 'OPENING_DIFF' && options.onOpenOpeningBalanceFix) {
          options.onOpenOpeningBalanceFix();
        }
      },
      onEscape: () => handleStepBack(),
    }) as AnkeVirtualTableHandle<unknown>;

    footerHost.innerHTML = renderTrialBalancePinnedFooterHtml({
      label: scopeGroupId
        ? `Total — ${report.groupsById.get(scopeGroupId)?.groupName ?? 'Group'}`
        : 'Grand Total',
      totals: scopeTotals,
      showOpeningBalance,
      showTransactions,
    });

    printHost.innerHTML = renderTrialBalancePrintSheetHtml({
      companyName,
      title: activeScopeTitle,
      subtitle: `${fyLabel} · ${periodLabel}`,
      report,
      rows: currentDisplayRows,
      totals: scopeTotals,
      showOpeningBalance,
      showTransactions,
    });
  };

  // Global Trial Balance shortcuts (F5, Alt+F1, F12, F2, Alt+F2, Ctrl+F, Alt+E)
  const onDocumentKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed) return;
    const key = ev.key;

    if (key === 'F5' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      viewMode = viewMode === 'GROUP' ? 'LEDGER' : 'GROUP';
      if (viewMode === 'LEDGER') groupStack.length = 0;
      drillLevel = 'TRIAL_BALANCE';
      showToast(
        viewMode === 'LEDGER'
          ? 'Switched to Flat Ledger-wise view (F5)'
          : 'Switched to Group-wise Summary (F5)',
        'info',
        2000,
      );
      renderWorkspace();
      return;
    }

    if (ev.altKey && key === 'F1') {
      ev.preventDefault();
      toggleExpandAll();
      return;
    }

    if (key === 'F12' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      showF12ConfigBar = !showF12ConfigBar;
      renderWorkspace();
      return;
    }

    if (key === 'F2' && ev.altKey) {
      ev.preventDefault();
      void switchFinancialYear(ev.shiftKey ? 1 : -1);
      return;
    }

    if (key === 'F2' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      showDateModal = !showDateModal;
      renderWorkspace();
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && key.toLowerCase() === 'f') {
      ev.preventDefault();
      if (isDrawerOpen) closeDrawer();
      else openLeftFuzzyDrawer();
      return;
    }

    if (ev.altKey && key.toLowerCase() === 'e') {
      ev.preventDefault();
      doCsvExport();
      return;
    }
  };

  await loadVaultData();
  renderWorkspace();

  keyboardController = attachUniversalAnkeKeyboard(container, {
    screenName: 'Trial Balance',
    companyId,
    isLeftDrawerOpen: () => isDrawerOpen,
    moveDrawerHighlight: (delta) => Boolean(fuzzyHandle?.moveHighlight(delta)),
    selectDrawerHighlight: () => Boolean(fuzzyHandle?.selectActive()),
    onEscape: () => handleStepBack(),
    onPrint: () => doPrint(),
    getCurrentIsoDate: () => activeToDate,
    getFyStart: () => report?.fyStart ?? activeFromDate,
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  return {
    refresh: async () => {
      await loadVaultData();
      renderWorkspace();
    },
    setViewMode: (mode) => {
      viewMode = mode;
      if (mode === 'LEDGER') groupStack.length = 0;
      drillLevel = 'TRIAL_BALANCE';
      renderWorkspace();
    },
    toggleExpandAll,
    setColumnConfig: (cfg) => {
      if (typeof cfg.showOpeningBalance === 'boolean') {
        showOpeningBalance = cfg.showOpeningBalance;
      }
      if (typeof cfg.showTransactions === 'boolean') {
        showTransactions = cfg.showTransactions;
      }
      if (typeof cfg.includeZeroBalanceLedgers === 'boolean') {
        includeZeroBalanceLedgers = cfg.includeZeroBalanceLedgers;
      }
      renderWorkspace();
    },
    exportCsv: () => doCsvExport(),
    getReport: () => report,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      closeDrawer();
      clearAnkeMagicRailReportActions();
      activeTableHandle?.destroy();
      keyboardController?.destroy();
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
    },
  };
}
