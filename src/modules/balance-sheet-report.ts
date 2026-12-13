/**
 * ============================================================================
 * ANKE CLOUD OS — FULL-WIDTH BALANCE SHEET REPORT (HORIZONTAL T-FORM,
 *                 VERTICAL SCHEDULE III, AUTOMATED P&L/STOCK LINKAGE &
 *                 COMPARATIVE MULTI-PERIOD DRILL-DOWN ENGINE)
 * ============================================================================
 * Domain 8 (Part 2 — Module 3): Statutory Balance Sheet & Financial Position
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + 100% Full-Width Canvas +
 *                   Left-Overlay Comparative Drawer (`left: 0; z-index: 40`)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold active row)
 *  - Rule 3 & 9   : Universal 4-way keyboard engine (↑/↓ row nav, Enter 4-level
 *                   drill-down Group -> Ledger Monthly Summary -> Ledger Vouchers
 *                   -> Voucher Alteration, Alt+F1 Condensed/Detailed, Ctrl+H
 *                   Horizontal T-Form / Vertical Schedule III, F12 Net Working
 *                   Capital banner & % of Total column, Alt+C Comparative Drawer,
 *                   F2 As-Of Date, Alt+F2 FY switch, Alt+E CSV, Ctrl+P Print, Esc)
 *  - Rule 18 & 19 : Virtual-scrolled drill-down tables + instant fuzzy drawer
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (`showToast`)
 *  - Rule 31      : Automated Closing Stock valuation (`FIFO` / `WEIGHTED_AVERAGE`)
 *                   linked seamlessly with `profit-and-loss-report.ts`
 *  - Rule 33      : Excludes PENDING_APPROVAL, Optional, Memorandum, Cancelled,
 *                   Deleted, unregularized PDC, and non-accounting vouchers
 *  - Rule 39      : Exact 1-paisa (₹0.01) integer-paise reconciliation
 *  - Rule 55 & 58 : Dedicated Staff Salary Advance visibility + Working Capital
 *                   & Current Ratio indicators
 *  - Rule 67 & 92 : AES-256 encrypted `.anke` vault partitions + O(1) Map lookups
 *  - Rule 69      : Explicit Opening Balance Difference Guard in Rich Maroon
 *                   (`computeOpeningBalanceSummary` & `renderOpeningBalanceDifferenceBannerHtml`)
 *  - Rule 91      : Strict XSS escaping & CSV formula-injection neutralization
 *
 * 100% Original Anke Cloud OS Naming. Zero external brand references.
 * ============================================================================
 */

import {
  AnkeInventoryFile,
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
  AnkeStockItemRecord,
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
import {
  AnkeStockValuationMethod,
  getStockValuationMethod,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeTrialBalanceLedgerVoucherRow,
  AnkeTrialBalanceLedgerVouchersResult,
  AnkeTrialBalanceMonthRow,
  AnkeTrialBalanceMonthlySummary,
  computeLedgerMonthVouchers,
  computeLedgerMonthlySummary,
  exportLedgerMonthlySummaryToCsv,
  exportLedgerVouchersToCsv,
  isVoucherEligibleForTrialBalance,
} from './trial-balance-report';
import {
  AnkeProfitAndLossReport,
  computeProfitAndLossReport,
} from './profit-and-loss-report';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkeBsLayoutMode = 'HORIZONTAL_T_FORM' | 'VERTICAL_SCHEDULE_III';

export type AnkeBsDetailMode = 'CONDENSED' | 'DETAILED';

export type AnkeBsComparisonMode =
  | 'NONE'
  | 'CURRENT_VS_PRIOR_FY'
  | 'Q2_VS_Q1_END'
  | 'Q3_VS_Q2_END'
  | 'Q4_VS_Q3_END'
  | 'AS_OF_VS_OPENING';

export type AnkeBsLiabilityBucket =
  | 'CAPITAL_ACCOUNT'
  | 'RESERVES_SURPLUS'
  | 'LOANS_LIABILITY'
  | 'CURRENT_LIABILITIES'
  | 'OTHER_LIABILITIES';

export type AnkeBsAssetBucket =
  | 'FIXED_ASSETS'
  | 'INVESTMENTS'
  | 'CURRENT_ASSETS'
  | 'MISC_EXPENSES_ASSET'
  | 'OTHER_ASSETS';

export interface AnkeBsLedgerLine {
  ledgerId: string;
  ledgerName: string;
  groupId: string;
  groupName: string;
  nature: AnkeAccountGroupNature;
  closingNetDrPaise: number;
  amount: number; // positive amount on its presented side
  amountPaise: number;
  side: 'LIABILITY' | 'ASSET';
  percentOfTotal: number;
  isStaffSalaryAdvance?: boolean;
  isDutiesAndTaxes?: boolean;
  voucherCount: number;
}

export interface AnkeBsSubGroupLine {
  groupId: string;
  groupName: string;
  side: 'LIABILITY' | 'ASSET';
  amount: number;
  amountPaise: number;
  percentOfTotal: number;
  isSyntheticStock?: boolean;
  isDutiesAndTaxes?: boolean;
  isStaffSalaryAdvance?: boolean;
  ledgers: AnkeBsLedgerLine[];
}

export interface AnkeBsHeadBlock {
  headKey: string;
  headLabel: string;
  side: 'LIABILITY' | 'ASSET';
  amount: number;
  amountPaise: number;
  percentOfTotal: number;
  subGroups: AnkeBsSubGroupLine[];
}

export interface AnkeBsDutiesAndTaxesSplit {
  grossPayable: number;
  grossReceivable: number;
  netAmount: number;
  netSide: 'PAYABLE' | 'RECEIVABLE' | 'BALANCED';
  ledgers: AnkeBsLedgerLine[];
}

export interface AnkeBsProfitAndLossLink {
  openingPlBalance: number; // positive = Cr (surplus), negative = Dr (deficit)
  currentPeriodNetProfit: number; // positive = Net Profit, negative = Net Loss
  totalPlBalance: number; // opening + current
  side: 'LIABILITY' | 'ASSET';
  displayAmount: number;
  percentOfTotal: number;
}

export interface AnkeBsOpeningDiffLine {
  label: string;
  amount: number;
  amountPaise: number;
  side: 'LIABILITY' | 'ASSET';
  percentOfTotal: number;
}

export interface AnkeBalanceSheetReport {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  asOfDate: string;

  // Linked Profit & Loss & Automated Stock Valuation
  linkedPlReport: AnkeProfitAndLossReport;
  profitAndLossLink: AnkeBsProfitAndLossLink;
  closingStockValue: number;
  stockValuationMethod: AnkeStockValuationMethod;
  isManualStockOverride: boolean;

  // Duties & Taxes Payable / ITC Receivable Split
  dutiesAndTaxesSplit: AnkeBsDutiesAndTaxesSplit;

  // Staff Salary Advance (Rule 55)
  staffSalaryAdvanceTotal: number;

  // Structured Heads
  liabilityHeads: AnkeBsHeadBlock[];
  assetHeads: AnkeBsHeadBlock[];

  // Named Totals for Schedule III & Ratio Intelligence
  capitalAccountTotal: number;
  reservesAndSurplusTotal: number;
  loansLiabilityTotal: number;
  currentLiabilitiesTotal: number;
  fixedAssetsTotal: number;
  investmentsTotal: number;
  currentAssetsTotal: number;
  miscExpensesAssetTotal: number;

  // Working Capital & Current Ratio (F12 / Rule 58)
  netWorkingCapital: number;
  currentRatio: number | null;

  // Rule 69 Opening Balance Difference Guard
  openingBalanceSummary: AnkeOpeningBalanceSummary;
  openingDiffLine: AnkeBsOpeningDiffLine | null;
  stockOpeningVariance: number;

  // Reconciled Grand Totals
  totalLiabilities: number;
  totalAssets: number;
  differencePaise: number;
  isBalanced: boolean;

  // O(1) Lookup Indexes for Drill-Down (Rule 92)
  subGroupsById: Map<string, AnkeBsSubGroupLine>;
  ledgersById: Map<string, AnkeBsLedgerLine>;

  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export interface AnkeBsComputeInput {
  ledgers: Array<AnkeLedgerMasterRecord | AnkeLedgerRecord>;
  groups: AnkeAccountGroup[];
  vouchers: AnkeVoucherRecord[];
  stockItems?: Array<AnkeStockItemRecord | Record<string, unknown>>;
  stockValuationMethod?: AnkeStockValuationMethod;
  manualClosingStockOverride?: number | null;
  asOfDate?: string;
  fyKey?: string;
}

export interface AnkeBsComparisonRow {
  rowKey: string;
  label: string;
  kind: 'SECTION' | 'LINE' | 'TOTAL';
  baseAmount: number;
  compareAmount: number;
  changeAmount: number;
  changePercent: number | null;
}

export interface AnkeBsComparativeResult {
  mode: AnkeBsComparisonMode;
  title: string;
  baseLabel: string;
  compareLabel: string;
  rows: AnkeBsComparisonRow[];
}

export interface AnkeBalanceSheetScreenOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  asOfDate?: string;
  initialLayoutMode?: AnkeBsLayoutMode;
  initialDetailMode?: AnkeBsDetailMode;
  initialShowWorkingCapital?: boolean;
  initialShowPercentOfTotal?: boolean;
  initialManualClosingStockOverride?: number | null;
  vault?: AnkeVaultEngine;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onOpenProfitAndLoss?: () => void;
  onOpenOpeningBalanceFix?: () => void;
  onEscape?: () => void;
}

export interface AnkeBalanceSheetScreenHandle {
  refresh: () => Promise<void>;
  setLayoutMode: (mode: AnkeBsLayoutMode) => void;
  setDetailMode: (mode: AnkeBsDetailMode) => void;
  setComparisonMode: (mode: AnkeBsComparisonMode) => Promise<void>;
  setF12Options: (opts: {
    showWorkingCapital?: boolean;
    showPercentOfTotal?: boolean;
    manualClosingStockOverride?: number | null;
  }) => void;
  exportCsv: () => string;
  getReport: () => AnkeBalanceSheetReport | null;
  destroy: () => void;
}

// ============================================================================
// Pure Exact-Paise & Classification Helpers (Rule 39)
// ============================================================================

function toPaise(amount: number | undefined | null): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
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
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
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

function resolveFyBounds(fyKey?: string, referenceDate?: string): {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  startYear: number;
} {
  if (fyKey && /^(\d{4})[_-](\d{2})$/.test(fyKey.trim())) {
    const match = fyKey.trim().match(/^(\d{4})[_-](\d{2})$/);
    if (match) {
      const startYear = Number(match[1]);
      const endYear = startYear + 1;
      return {
        fyKey: `${startYear}_${String(endYear).slice(-2)}`,
        fyStart: `${startYear}-04-01`,
        fyEnd: `${endYear}-03-31`,
        startYear,
      };
    }
  }
  const ref = normalizeIsoDate(referenceDate) || new Date().toISOString().slice(0, 10);
  const resolved = resolveIndianFyFromIsoDate(ref);
  const normalized = normalizeFyKey(resolved.fyKey);
  const startYear = Number(normalized.slice(0, 4)) || new Date().getFullYear();
  return {
    fyKey: normalized,
    fyStart: resolved.fyStart,
    fyEnd: resolved.fyEnd,
    startYear,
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

function getGroupAncestry(
  group: AnkeAccountGroup,
  groupsById: Map<string, AnkeAccountGroup>,
): AnkeAccountGroup[] {
  const chain: AnkeAccountGroup[] = [];
  let cur: AnkeAccountGroup | undefined = group;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.push(cur);
    const pid = getGroupParentId(cur);
    cur = pid ? groupsById.get(pid) : undefined;
  }
  return chain;
}

function defaultSideForNature(nature: AnkeAccountGroupNature): AnkeEntrySide {
  return nature === 'ASSETS' || nature === 'EXPENSES' ? 'Dr' : 'Cr';
}

function isStockInHandGroup(chain: AnkeAccountGroup[]): boolean {
  return chain.some((g) => {
    const id = g.id.toLowerCase();
    const n = g.name.trim().toLowerCase();
    return id.includes('stock_in_hand') || n.includes('stock-in-hand') || n === 'stock in hand';
  });
}

function isDutiesAndTaxesGroup(chain: AnkeAccountGroup[]): boolean {
  return chain.some((g) => {
    const id = g.id.toLowerCase();
    const n = g.name.trim().toLowerCase();
    return id.includes('duties_taxes') || n.includes('duties & taxes') || n.includes('duties and taxes');
  });
}

function isProfitAndLossLedger(ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord): boolean {
  const n = ledger.name.trim().toLowerCase();
  const id = ledger.id.toLowerCase();
  return (
    id === 'led_profit_and_loss' ||
    id === 'profit_and_loss_ac' ||
    n === 'profit & loss a/c' ||
    n === 'profit and loss a/c' ||
    n === 'profit & loss account' ||
    n === 'retained earnings'
  );
}

function isStaffSalaryAdvanceLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord,
  groupName: string,
): boolean {
  const combined = `${ledger.name} ${groupName}`.toLowerCase();
  return (
    combined.includes('staff advance') ||
    combined.includes('salary advance') ||
    combined.includes('employee advance') ||
    combined.includes('ઉપાડ')
  );
}

function resolveLedgerGroup(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord,
  groupsById: Map<string, AnkeAccountGroup>,
  groupsByNameLower: Map<string, AnkeAccountGroup>,
): AnkeAccountGroup | null {
  const raw = ledger as Record<string, unknown>;
  const candidates = [
    normalizeText(raw.groupId),
    normalizeText(raw.parentId),
    normalizeText(raw.group),
    normalizeText(raw.parent),
  ].filter(Boolean);

  for (const c of candidates) {
    const byId = groupsById.get(c);
    if (byId) return byId;
    const byName = groupsByNameLower.get(c.toLowerCase());
    if (byName) return byName;
  }
  return null;
}

function classifyLiabilityHead(chain: AnkeAccountGroup[]): AnkeBsLiabilityBucket {
  for (const g of chain) {
    const id = g.id.toLowerCase();
    const n = g.name.trim().toLowerCase();
    if (id.includes('reserves') || n.includes('reserves')) return 'RESERVES_SURPLUS';
    if (id.includes('capital') || n.includes('capital')) return 'CAPITAL_ACCOUNT';
    if (id.includes('loans_liability') || id.includes('secured_loans') || id.includes('unsecured_loans') || n.includes('loans (liability)') || n.includes('secured loan') || n.includes('unsecured loan')) {
      return 'LOANS_LIABILITY';
    }
    if (id.includes('current_liabilities') || id.includes('sundry_creditors') || id.includes('duties_taxes') || id.includes('provisions') || n.includes('current liabilit') || n.includes('sundry creditor') || n.includes('provisions')) {
      return 'CURRENT_LIABILITIES';
    }
    if (id.includes('bank_od') || n.includes('bank od') || n.includes('overdraft')) {
      return 'LOANS_LIABILITY';
    }
  }
  return 'OTHER_LIABILITIES';
}

function classifyAssetHead(chain: AnkeAccountGroup[]): AnkeBsAssetBucket {
  for (const g of chain) {
    const id = g.id.toLowerCase();
    const n = g.name.trim().toLowerCase();
    if (id.includes('fixed_assets') || n.includes('fixed asset')) return 'FIXED_ASSETS';
    if (id.includes('investments') || n.includes('investment')) return 'INVESTMENTS';
    if (id.includes('misc_expenses') || n.includes('misc. expenses') || n.includes('miscellaneous expenses')) {
      return 'MISC_EXPENSES_ASSET';
    }
    if (
      id.includes('current_assets') ||
      id.includes('sundry_debtors') ||
      id.includes('cash_in_hand') ||
      id.includes('bank_accounts') ||
      id.includes('bank_od') ||
      id.includes('deposits_asset') ||
      id.includes('loans_advances') ||
      id.includes('stock_in_hand') ||
      n.includes('current asset') ||
      n.includes('sundry debtor') ||
      n.includes('cash-in-hand') ||
      n.includes('bank account') ||
      n.includes('loans & advances') ||
      n.includes('deposits')
    ) {
      return 'CURRENT_ASSETS';
    }
  }
  return 'OTHER_ASSETS';
}

function calcPct(partPaise: number, totalPaise: number): number {
  if (totalPaise <= 0) return 0;
  return roundToPaise((partPaise / totalPaise) * 100);
}

function formatAmountText(amount: number): string {
  return formatInrAmount(roundToPaise(Math.abs(amount)));
}

function formatSignedAmount(amount: number): string {
  const r = roundToPaise(amount);
  if (Math.abs(r) < 0.005) return '0.00';
  return r < 0 ? `(${formatInrAmount(Math.abs(r))})` : formatInrAmount(r);
}

function formatPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(2)}%`;
}

// ============================================================================
// Pure Balance Sheet Reconciliation Engine (Rules 31, 33, 39, 55, 58, 69)
// ============================================================================

export function computeBalanceSheetReport(
  input: AnkeBsComputeInput,
): AnkeBalanceSheetReport {
  const fy = resolveFyBounds(input.fyKey, input.asOfDate);
  const asOfDate = normalizeIsoDate(input.asOfDate) || fy.fyEnd;
  const stockValuationMethod: AnkeStockValuationMethod =
    input.stockValuationMethod ?? 'WEIGHTED_AVERAGE';

  // 1. Link directly to Profit & Loss Engine for Current Period Net Profit & Automated Closing Stock
  const linkedPlReport = computeProfitAndLossReport({
    ledgers: input.ledgers,
    groups: input.groups,
    vouchers: input.vouchers,
    stockItems: input.stockItems,
    stockValuationMethod,
    manualClosingStockOverride: input.manualClosingStockOverride,
    fromDate: fy.fyStart,
    toDate: asOfDate,
    fyKey: fy.fyKey,
  });

  const groupsById = new Map<string, AnkeAccountGroup>();
  const groupsByNameLower = new Map<string, AnkeAccountGroup>();
  for (const g of input.groups) {
    groupsById.set(g.id, g);
    groupsByNameLower.set(g.name.trim().toLowerCase(), g);
  }

  // 2. Compute exact closing balances for all Balance Sheet ledgers (ASSETS & LIABILITIES)
  interface BsLedgerAccum {
    ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord;
    group: AnkeAccountGroup;
    chain: AnkeAccountGroup[];
    isStockLedger: boolean;
    isPlLedger: boolean;
    isDutiesLedger: boolean;
    isStaffAdvance: boolean;
    openingNetDrPaise: number;
    closingNetDrPaise: number;
    voucherCount: number;
  }

  const bsLedgerMap = new Map<string, BsLedgerAccum>();
  const bsLedgerByNameLower = new Map<string, BsLedgerAccum>();

  let stockInHandLedgerOpeningPaise = 0;
  let plOpeningNetCrPaise = 0;
  let plVoucherAdjustNetCrPaise = 0;

  for (const ledger of input.ledgers) {
    const grp = resolveLedgerGroup(ledger, groupsById, groupsByNameLower);
    const plFlag = isProfitAndLossLedger(ledger);
    if (!grp && !plFlag) continue;

    // Income & Expense nominal accounts are reflected via linkedPlReport.netProfitSigned
    if (grp && (grp.nature === 'INCOME' || grp.nature === 'EXPENSES') && !plFlag) {
      continue;
    }

    const effectiveGroup: AnkeAccountGroup = grp ?? {
      id: 'GRP_RESERVES_SURPLUS',
      name: 'Reserves & Surplus',
      parentGroupId: 'GRP_CAPITAL_ACCOUNT',
      nature: 'LIABILITIES',
      affectsGrossProfit: false,
      isSystemDefault: true,
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2025-04-01T00:00:00.000Z',
    };

    const chain = getGroupAncestry(effectiveGroup, groupsById);
    const stockFlag = isStockInHandGroup(chain);
    const dutiesFlag = isDutiesAndTaxesGroup(chain);
    const staffAdvFlag = isStaffSalaryAdvanceLedger(ledger, effectiveGroup.name);

    const rawOb = Number(ledger.openingBalance ?? 0);
    const obPaiseAbs = Math.abs(toPaise(rawOb));
    const explicitSide = normalizeUpper(ledger.openingType);
    const obSide: AnkeEntrySide =
      explicitSide === 'DR' || explicitSide === 'DEBIT'
        ? 'Dr'
        : explicitSide === 'CR' || explicitSide === 'CREDIT'
          ? 'Cr'
          : rawOb < 0
            ? defaultSideForNature(effectiveGroup.nature) === 'Dr'
              ? 'Cr'
              : 'Dr'
            : defaultSideForNature(effectiveGroup.nature);
    const openingNetDrPaise = obSide === 'Dr' ? obPaiseAbs : -obPaiseAbs;

    if (stockFlag) {
      stockInHandLedgerOpeningPaise += openingNetDrPaise;
    }
    if (plFlag) {
      plOpeningNetCrPaise += -openingNetDrPaise;
    }

    const acc: BsLedgerAccum = {
      ledger,
      group: effectiveGroup,
      chain,
      isStockLedger: stockFlag,
      isPlLedger: plFlag,
      isDutiesLedger: dutiesFlag,
      isStaffAdvance: staffAdvFlag,
      openingNetDrPaise,
      closingNetDrPaise: openingNetDrPaise,
      voucherCount: 0,
    };

    bsLedgerMap.set(ledger.id, acc);
    bsLedgerByNameLower.set(ledger.name.trim().toLowerCase(), acc);
  }

  // 3. Apply finalized vouchers in [fyStart, asOfDate]
  let eligibleVoucherCount = 0;
  let excludedVoucherCount = 0;

  for (const voucher of input.vouchers) {
    if (!isVoucherEligibleForTrialBalance(voucher)) {
      excludedVoucherCount += 1;
      continue;
    }
    const vDate = normalizeIsoDate(voucher.date);
    if (!vDate || vDate < fy.fyStart || vDate > asOfDate) continue;

    eligibleVoucherCount += 1;
    const entries: AnkePostingEntry[] = Array.isArray(voucher.entries)
      ? voucher.entries
      : [];
    const touched = new Set<string>();

    for (const entry of entries) {
      const paise = Math.abs(toPaise(entry.amount));
      if (paise === 0) continue;

      let acc = entry.ledgerId ? bsLedgerMap.get(entry.ledgerId) : undefined;
      if (!acc && entry.ledgerName) {
        acc = bsLedgerByNameLower.get(entry.ledgerName.trim().toLowerCase());
      }
      if (!acc) continue;

      const isDr = normalizeUpper(entry.side) === 'DR';
      const deltaDr = isDr ? paise : -paise;
      acc.closingNetDrPaise += deltaDr;
      if (acc.isPlLedger) {
        plVoucherAdjustNetCrPaise += -deltaDr;
      }
      touched.add(acc.ledger.id);
    }

    for (const lid of touched) {
      const a = bsLedgerMap.get(lid);
      if (a) a.voucherCount += 1;
    }
  }

  // 4. Rule 69 Opening Balance Difference Summary
  const openingBalanceSummary = computeOpeningBalanceSummary(
    input.ledgers,
    input.groups,
  );

  // Stock opening reconciliation delta (0 whenever Stock-in-Hand ledger opening === valued opening stock)
  const openingStockValuedPaise = toPaise(linkedPlReport.openingStock);
  const stockOpeningVariancePaise =
    stockInHandLedgerOpeningPaise - openingStockValuedPaise;

  // 5. Duties & Taxes Split (Gross Payable vs Gross ITC Receivable -> Net Payable in CL or Net Receivable in CA)
  let dutiesGrossPayablePaise = 0;
  let dutiesGrossReceivablePaise = 0;
  const dutiesLedgerLines: AnkeBsLedgerLine[] = [];

  for (const acc of bsLedgerMap.values()) {
    if (!acc.isDutiesLedger) continue;
    if (acc.closingNetDrPaise === 0 && acc.voucherCount === 0) continue;
    const isReceivable = acc.closingNetDrPaise > 0;
    const absPaise = Math.abs(acc.closingNetDrPaise);
    if (isReceivable) dutiesGrossReceivablePaise += absPaise;
    else dutiesGrossPayablePaise += absPaise;

    dutiesLedgerLines.push({
      ledgerId: acc.ledger.id,
      ledgerName: acc.ledger.name,
      groupId: acc.group.id,
      groupName: acc.group.name,
      nature: acc.group.nature,
      closingNetDrPaise: acc.closingNetDrPaise,
      amount: fromPaise(absPaise),
      amountPaise: absPaise,
      side: isReceivable ? 'ASSET' : 'LIABILITY',
      percentOfTotal: 0,
      isDutiesAndTaxes: true,
      voucherCount: acc.voucherCount,
    });
  }

  const dutiesNetCrPaise = dutiesGrossPayablePaise - dutiesGrossReceivablePaise;
  const dutiesAndTaxesSplit: AnkeBsDutiesAndTaxesSplit = {
    grossPayable: fromPaise(dutiesGrossPayablePaise),
    grossReceivable: fromPaise(dutiesGrossReceivablePaise),
    netAmount: fromPaise(Math.abs(dutiesNetCrPaise)),
    netSide:
      dutiesNetCrPaise > 0
        ? 'PAYABLE'
        : dutiesNetCrPaise < 0
          ? 'RECEIVABLE'
          : 'BALANCED',
    ledgers: dutiesLedgerLines.sort((a, b) => a.ledgerName.localeCompare(b.ledgerName)),
  };

  // 6. Group non-stock, non-P&L, non-duties Balance Sheet ledgers into Heads & Sub-Groups
  const liabilitySubGroupsByHead = new Map<
    AnkeBsLiabilityBucket,
    Map<string, AnkeBsSubGroupLine>
  >();
  const assetSubGroupsByHead = new Map<
    AnkeBsAssetBucket,
    Map<string, AnkeBsSubGroupLine>
  >();

  const ensureLiabSubGroup = (
    head: AnkeBsLiabilityBucket,
    groupId: string,
    groupName: string,
    flags?: Partial<AnkeBsSubGroupLine>,
  ): AnkeBsSubGroupLine => {
    let headMap = liabilitySubGroupsByHead.get(head);
    if (!headMap) {
      headMap = new Map();
      liabilitySubGroupsByHead.set(head, headMap);
    }
    let sg = headMap.get(groupId);
    if (!sg) {
      sg = {
        groupId,
        groupName,
        side: 'LIABILITY',
        amount: 0,
        amountPaise: 0,
        percentOfTotal: 0,
        ledgers: [],
        ...flags,
      };
      headMap.set(groupId, sg);
    }
    return sg;
  };

  const ensureAssetSubGroup = (
    head: AnkeBsAssetBucket,
    groupId: string,
    groupName: string,
    flags?: Partial<AnkeBsSubGroupLine>,
  ): AnkeBsSubGroupLine => {
    let headMap = assetSubGroupsByHead.get(head);
    if (!headMap) {
      headMap = new Map();
      assetSubGroupsByHead.set(head, headMap);
    }
    let sg = headMap.get(groupId);
    if (!sg) {
      sg = {
        groupId,
        groupName,
        side: 'ASSET',
        amount: 0,
        amountPaise: 0,
        percentOfTotal: 0,
        ledgers: [],
        ...flags,
      };
      headMap.set(groupId, sg);
    }
    return sg;
  };

  let staffSalaryAdvancePaise = 0;
  const allLedgersById = new Map<string, AnkeBsLedgerLine>();

  // Aggregate by ledger's direct group first so sub-group net sign determines side cleanly for OD/Branch/Suspense
  const groupNetAccum = new Map<
    string,
    { group: AnkeAccountGroup; chain: AnkeAccountGroup[]; netDrPaise: number; accums: BsLedgerAccum[] }
  >();

  for (const acc of bsLedgerMap.values()) {
    if (acc.isStockLedger || acc.isPlLedger || acc.isDutiesLedger) continue;
    if (acc.closingNetDrPaise === 0 && acc.voucherCount === 0) continue;

    // Separate Staff Salary Advance ledgers explicitly under Current Assets (Rule 55)
    if (acc.isStaffAdvance && acc.closingNetDrPaise >= 0) {
      staffSalaryAdvancePaise += acc.closingNetDrPaise;
      const sg = ensureAssetSubGroup(
        'CURRENT_ASSETS',
        'SYN_STAFF_SALARY_ADVANCE',
        'Staff Salary Advance',
        { isStaffSalaryAdvance: true },
      );
      const line: AnkeBsLedgerLine = {
        ledgerId: acc.ledger.id,
        ledgerName: acc.ledger.name,
        groupId: acc.group.id,
        groupName: acc.group.name,
        nature: acc.group.nature,
        closingNetDrPaise: acc.closingNetDrPaise,
        amount: fromPaise(acc.closingNetDrPaise),
        amountPaise: acc.closingNetDrPaise,
        side: 'ASSET',
        percentOfTotal: 0,
        isStaffSalaryAdvance: true,
        voucherCount: acc.voucherCount,
      };
      sg.amountPaise += acc.closingNetDrPaise;
      sg.ledgers.push(line);
      allLedgersById.set(line.ledgerId, line);
      continue;
    }

    let entry = groupNetAccum.get(acc.group.id);
    if (!entry) {
      entry = {
        group: acc.group,
        chain: acc.chain,
        netDrPaise: 0,
        accums: [],
      };
      groupNetAccum.set(acc.group.id, entry);
    }
    entry.netDrPaise += acc.closingNetDrPaise;
    entry.accums.push(acc);
  }

  for (const gAcc of groupNetAccum.values()) {
    const netDr = gAcc.netDrPaise;
    if (netDr === 0 && gAcc.accums.every((a) => a.closingNetDrPaise === 0)) continue;

    const idLower = gAcc.group.id.toLowerCase();
    const isDynamicSideGroup =
      idLower.includes('branch') ||
      idLower.includes('suspense') ||
      idLower.includes('bank_od');

    const goesToAsset = isDynamicSideGroup
      ? netDr > 0
      : gAcc.group.nature === 'ASSETS';

    if (goesToAsset) {
      const bucket = classifyAssetHead(gAcc.chain);
      const sg = ensureAssetSubGroup(bucket, gAcc.group.id, gAcc.group.name);
      sg.amountPaise += netDr;
      for (const a of gAcc.accums) {
        const line: AnkeBsLedgerLine = {
          ledgerId: a.ledger.id,
          ledgerName: a.ledger.name,
          groupId: a.group.id,
          groupName: a.group.name,
          nature: a.group.nature,
          closingNetDrPaise: a.closingNetDrPaise,
          amount: fromPaise(a.closingNetDrPaise),
          amountPaise: a.closingNetDrPaise,
          side: 'ASSET',
          percentOfTotal: 0,
          voucherCount: a.voucherCount,
        };
        sg.ledgers.push(line);
        allLedgersById.set(line.ledgerId, line);
      }
    } else {
      const bucket = classifyLiabilityHead(gAcc.chain);
      const sg = ensureLiabSubGroup(bucket, gAcc.group.id, gAcc.group.name);
      const netCr = -netDr;
      sg.amountPaise += netCr;
      for (const a of gAcc.accums) {
        const netCrLedger = -a.closingNetDrPaise;
        const line: AnkeBsLedgerLine = {
          ledgerId: a.ledger.id,
          ledgerName: a.ledger.name,
          groupId: a.group.id,
          groupName: a.group.name,
          nature: a.group.nature,
          closingNetDrPaise: a.closingNetDrPaise,
          amount: fromPaise(netCrLedger),
          amountPaise: netCrLedger,
          side: 'LIABILITY',
          percentOfTotal: 0,
          voucherCount: a.voucherCount,
        };
        sg.ledgers.push(line);
        allLedgersById.set(line.ledgerId, line);
      }
    }
  }

  // Add Duties & Taxes net split to Current Liabilities (if Payable/Cr) or Current Assets (if ITC Receivable/Dr)
  if (dutiesNetCrPaise > 0) {
    const sg = ensureLiabSubGroup(
      'CURRENT_LIABILITIES',
      'GRP_DUTIES_TAXES',
      'Duties & Taxes (Net Payable)',
      { isDutiesAndTaxes: true },
    );
    sg.amountPaise += dutiesNetCrPaise;
    sg.ledgers.push(...dutiesAndTaxesSplit.ledgers);
    for (const l of dutiesAndTaxesSplit.ledgers) allLedgersById.set(l.ledgerId, l);
  } else if (dutiesNetCrPaise < 0) {
    const sg = ensureAssetSubGroup(
      'CURRENT_ASSETS',
      'GRP_DUTIES_TAXES_ITC',
      'Duties & Taxes (Net ITC Receivable)',
      { isDutiesAndTaxes: true },
    );
    sg.amountPaise += -dutiesNetCrPaise;
    sg.ledgers.push(...dutiesAndTaxesSplit.ledgers);
    for (const l of dutiesAndTaxesSplit.ledgers) allLedgersById.set(l.ledgerId, l);
  }

  // Dynamically embed automated Closing Stock (Rule 31) inside Current Assets
  const closingStockPaise = toPaise(linkedPlReport.closingStock);
  if (closingStockPaise !== 0 || linkedPlReport.stockValuation.items.length > 0) {
    const stockSg = ensureAssetSubGroup(
      'CURRENT_ASSETS',
      'GRP_STOCK_IN_HAND',
      linkedPlReport.stockValuation.isManualOverride
        ? 'Closing Stock (F12 Manual Override)'
        : `Closing Stock (${stockValuationMethod === 'FIFO' ? 'FIFO' : 'Weighted Avg'})`,
      { isSyntheticStock: true },
    );
    stockSg.amountPaise += closingStockPaise;
  }

  // 7. Linked Profit & Loss A/c (Opening P&L Balance + Current Period Net Profit/Loss)
  const openingPlEffectiveNetCrPaise = plOpeningNetCrPaise + plVoucherAdjustNetCrPaise;
  const currentNetProfitPaise = toPaise(linkedPlReport.netProfitSigned);
  const totalPlNetCrPaise = openingPlEffectiveNetCrPaise + currentNetProfitPaise;

  const profitAndLossLink: AnkeBsProfitAndLossLink = {
    openingPlBalance: fromPaise(openingPlEffectiveNetCrPaise),
    currentPeriodNetProfit: fromPaise(currentNetProfitPaise),
    totalPlBalance: fromPaise(totalPlNetCrPaise),
    side: totalPlNetCrPaise >= 0 ? 'LIABILITY' : 'ASSET',
    displayAmount: fromPaise(Math.abs(totalPlNetCrPaise)),
    percentOfTotal: 0,
  };

  // 8. Opening Balance Difference Guard (Rule 69)
  // Effective balancing side accounts for Opening Balance Summary + any unaligned stock opening variance
  // openingBalanceSummary: totalOpeningDebit vs totalOpeningCredit
  // Net Opening Dr excess = (OpenDr - OpenCr) - stockOpeningVariancePaise
  const rawOpenExcessDrPaise =
    toPaise(openingBalanceSummary.totalOpeningDebit) -
    toPaise(openingBalanceSummary.totalOpeningCredit);
  const effectiveOpenDiffDrPaise = rawOpenExcessDrPaise - stockOpeningVariancePaise;

  let openingDiffLine: AnkeBsOpeningDiffLine | null = null;
  if (effectiveOpenDiffDrPaise !== 0) {
    // If Opening Dr > Opening Cr -> balancing difference sits on Liabilities side (Cr)
    // If Opening Cr > Opening Dr -> balancing difference sits on Assets side (Dr)
    const side: 'LIABILITY' | 'ASSET' =
      effectiveOpenDiffDrPaise > 0 ? 'LIABILITY' : 'ASSET';
    const absPaise = Math.abs(effectiveOpenDiffDrPaise);
    openingDiffLine = {
      label: 'Diff. in Opening Balances',
      amount: fromPaise(absPaise),
      amountPaise: absPaise,
      side,
      percentOfTotal: 0,
    };
  }

  // 9. Assemble ordered Liability & Asset Heads
  const liabilityHeadDefs: Array<{ key: AnkeBsLiabilityBucket; label: string }> = [
    { key: 'CAPITAL_ACCOUNT', label: 'Capital Account' },
    { key: 'RESERVES_SURPLUS', label: 'Reserves & Surplus' },
    { key: 'LOANS_LIABILITY', label: 'Loans (Liability)' },
    { key: 'CURRENT_LIABILITIES', label: 'Current Liabilities' },
    { key: 'OTHER_LIABILITIES', label: 'Branch / Suspense (Cr)' },
  ];

  const assetHeadDefs: Array<{ key: AnkeBsAssetBucket; label: string }> = [
    { key: 'FIXED_ASSETS', label: 'Fixed Assets' },
    { key: 'INVESTMENTS', label: 'Investments' },
    { key: 'CURRENT_ASSETS', label: 'Current Assets' },
    { key: 'MISC_EXPENSES_ASSET', label: 'Miscellaneous Expenses (Asset)' },
    { key: 'OTHER_ASSETS', label: 'Branch / Suspense (Dr)' },
  ];

  const subGroupsById = new Map<string, AnkeBsSubGroupLine>();

  const buildHeads = <K extends string>(
    defs: Array<{ key: K; label: string }>,
    map: Map<K, Map<string, AnkeBsSubGroupLine>>,
    side: 'LIABILITY' | 'ASSET',
  ): AnkeBsHeadBlock[] => {
    const blocks: AnkeBsHeadBlock[] = [];
    for (const def of defs) {
      const sgMap = map.get(def.key);
      const subGroups = sgMap
        ? Array.from(sgMap.values())
            .map((sg) => {
              sg.amount = fromPaise(sg.amountPaise);
              sg.ledgers.sort((a, b) => a.ledgerName.localeCompare(b.ledgerName));
              subGroupsById.set(sg.groupId, sg);
              return sg;
            })
            .sort((a, b) => a.groupName.localeCompare(b.groupName))
        : [];
      const headPaise = subGroups.reduce((s, g) => s + g.amountPaise, 0);
      if (subGroups.length === 0 && headPaise === 0) {
        // Keep primary statutory heads visible only if non-empty, or let Schedule III show 0 cleanly
        continue;
      }
      blocks.push({
        headKey: def.key,
        headLabel: def.label,
        side,
        amount: fromPaise(headPaise),
        amountPaise: headPaise,
        percentOfTotal: 0,
        subGroups,
      });
    }
    return blocks;
  };

  const liabilityHeads = buildHeads(
    liabilityHeadDefs,
    liabilitySubGroupsByHead,
    'LIABILITY',
  );
  const assetHeads = buildHeads(assetHeadDefs, assetSubGroupsByHead, 'ASSET');

  let totalLiabilitiesPaise = liabilityHeads.reduce((s, h) => s + h.amountPaise, 0);
  let totalAssetsPaise = assetHeads.reduce((s, h) => s + h.amountPaise, 0);

  if (profitAndLossLink.side === 'LIABILITY') {
    totalLiabilitiesPaise += Math.abs(totalPlNetCrPaise);
  } else {
    totalAssetsPaise += Math.abs(totalPlNetCrPaise);
  }

  if (openingDiffLine) {
    if (openingDiffLine.side === 'LIABILITY') {
      totalLiabilitiesPaise += openingDiffLine.amountPaise;
    } else {
      totalAssetsPaise += openingDiffLine.amountPaise;
    }
  }

  const grandDenominatorPaise = Math.max(totalLiabilitiesPaise, totalAssetsPaise);

  // Stamp % of Total across all heads, sub-groups, ledgers, P&L link & Opening Diff
  const applyPercentages = (heads: AnkeBsHeadBlock[]): void => {
    for (const h of heads) {
      h.percentOfTotal = calcPct(h.amountPaise, grandDenominatorPaise);
      for (const sg of h.subGroups) {
        sg.percentOfTotal = calcPct(sg.amountPaise, grandDenominatorPaise);
        for (const l of sg.ledgers) {
          l.percentOfTotal = calcPct(l.amountPaise, grandDenominatorPaise);
        }
      }
    }
  };
  applyPercentages(liabilityHeads);
  applyPercentages(assetHeads);

  profitAndLossLink.percentOfTotal = calcPct(
    Math.abs(totalPlNetCrPaise),
    grandDenominatorPaise,
  );
  if (openingDiffLine) {
    openingDiffLine.percentOfTotal = calcPct(
      openingDiffLine.amountPaise,
      grandDenominatorPaise,
    );
  }

  const headPaise = (heads: AnkeBsHeadBlock[], key: string): number =>
    heads.find((h) => h.headKey === key)?.amountPaise ?? 0;

  const currentAssetsPaise = headPaise(assetHeads, 'CURRENT_ASSETS');
  const currentLiabilitiesPaise = headPaise(liabilityHeads, 'CURRENT_LIABILITIES');
  const netWorkingCapitalPaise = currentAssetsPaise - currentLiabilitiesPaise;
  const currentRatio =
    currentLiabilitiesPaise > 0
      ? roundToPaise(currentAssetsPaise / currentLiabilitiesPaise)
      : null;

  const differencePaise = Math.abs(totalLiabilitiesPaise - totalAssetsPaise);

  return {
    fyKey: fy.fyKey,
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    asOfDate,

    linkedPlReport,
    profitAndLossLink,
    closingStockValue: linkedPlReport.closingStock,
    stockValuationMethod,
    isManualStockOverride: linkedPlReport.stockValuation.isManualOverride,

    dutiesAndTaxesSplit,
    staffSalaryAdvanceTotal: fromPaise(staffSalaryAdvancePaise),

    liabilityHeads,
    assetHeads,

    capitalAccountTotal: fromPaise(headPaise(liabilityHeads, 'CAPITAL_ACCOUNT')),
    reservesAndSurplusTotal: fromPaise(headPaise(liabilityHeads, 'RESERVES_SURPLUS')),
    loansLiabilityTotal: fromPaise(headPaise(liabilityHeads, 'LOANS_LIABILITY')),
    currentLiabilitiesTotal: fromPaise(currentLiabilitiesPaise),
    fixedAssetsTotal: fromPaise(headPaise(assetHeads, 'FIXED_ASSETS')),
    investmentsTotal: fromPaise(headPaise(assetHeads, 'INVESTMENTS')),
    currentAssetsTotal: fromPaise(currentAssetsPaise),
    miscExpensesAssetTotal: fromPaise(headPaise(assetHeads, 'MISC_EXPENSES_ASSET')),

    netWorkingCapital: fromPaise(netWorkingCapitalPaise),
    currentRatio,

    openingBalanceSummary,
    openingDiffLine,
    stockOpeningVariance: fromPaise(stockOpeningVariancePaise),

    totalLiabilities: fromPaise(totalLiabilitiesPaise),
    totalAssets: fromPaise(totalAssetsPaise),
    differencePaise,
    isBalanced: differencePaise === 0,

    subGroupsById,
    ledgersById: allLedgersById,

    eligibleVoucherCount,
    excludedVoucherCount,
  };
}

// ============================================================================
// Alt+C Comparative Balance Sheet Engine (Change ₹ & Change %)
// ============================================================================

export function computeComparativeBalanceSheet(params: {
  mode: AnkeBsComparisonMode;
  title: string;
  baseLabel: string;
  compareLabel: string;
  baseReport: AnkeBalanceSheetReport;
  compareReport: AnkeBalanceSheetReport;
}): AnkeBsComparativeResult {
  const { mode, title, baseLabel, compareLabel, baseReport, compareReport } = params;

  const row = (
    rowKey: string,
    label: string,
    kind: 'SECTION' | 'LINE' | 'TOTAL',
    baseAmount: number,
    compareAmount: number,
  ): AnkeBsComparisonRow => {
    const changeAmount = roundToPaise(baseAmount - compareAmount);
    const changePercent =
      Math.abs(compareAmount) >= 0.005
        ? roundToPaise((changeAmount / Math.abs(compareAmount)) * 100)
        : null;
    return {
      rowKey,
      label,
      kind,
      baseAmount: roundToPaise(baseAmount),
      compareAmount: roundToPaise(compareAmount),
      changeAmount,
      changePercent,
    };
  };

  const rows: AnkeBsComparisonRow[] = [
    row('sec_liab', 'I. Equity & Liabilities (Sources of Funds)', 'SECTION', 0, 0),
    row('capital', 'Capital Account', 'LINE', baseReport.capitalAccountTotal, compareReport.capitalAccountTotal),
    row('reserves', 'Reserves & Surplus', 'LINE', baseReport.reservesAndSurplusTotal, compareReport.reservesAndSurplusTotal),
    row(
      'pl_link',
      'Profit & Loss A/c (Opening + Current Period)',
      'LINE',
      baseReport.profitAndLossLink.totalPlBalance,
      compareReport.profitAndLossLink.totalPlBalance,
    ),
    row('loans', 'Loans (Liability)', 'LINE', baseReport.loansLiabilityTotal, compareReport.loansLiabilityTotal),
    row('curr_liab', 'Current Liabilities', 'LINE', baseReport.currentLiabilitiesTotal, compareReport.currentLiabilitiesTotal),
    row('total_liab', 'Total Sources of Funds / Liabilities', 'TOTAL', baseReport.totalLiabilities, compareReport.totalLiabilities),

    row('sec_asset', 'II. Assets (Application of Funds)', 'SECTION', 0, 0),
    row('fixed_assets', 'Fixed Assets', 'LINE', baseReport.fixedAssetsTotal, compareReport.fixedAssetsTotal),
    row('investments', 'Investments', 'LINE', baseReport.investmentsTotal, compareReport.investmentsTotal),
    row('closing_stock', '  Inventories (Closing Stock)', 'LINE', baseReport.closingStockValue, compareReport.closingStockValue),
    row('staff_adv', '  Staff Salary Advance', 'LINE', baseReport.staffSalaryAdvanceTotal, compareReport.staffSalaryAdvanceTotal),
    row('curr_assets', 'Current Assets (Total incl. Stock)', 'LINE', baseReport.currentAssetsTotal, compareReport.currentAssetsTotal),
    row('misc_exp', 'Miscellaneous Expenses (Asset)', 'LINE', baseReport.miscExpensesAssetTotal, compareReport.miscExpensesAssetTotal),
    row('total_assets', 'Total Application of Funds / Assets', 'TOTAL', baseReport.totalAssets, compareReport.totalAssets),

    row('sec_wc', 'III. Liquidity & Working Capital', 'SECTION', 0, 0),
    row('nwc', 'Net Working Capital (Current Assets - Current Liabilities)', 'TOTAL', baseReport.netWorkingCapital, compareReport.netWorkingCapital),
  ];

  return {
    mode,
    title,
    baseLabel,
    compareLabel,
    rows,
  };
}

// ============================================================================
// Rule 91 Sanitized CSV & A4 Print Sheet Builders
// ============================================================================

export function exportBalanceSheetToCsv(params: {
  report: AnkeBalanceSheetReport;
  detailMode: AnkeBsDetailMode;
  showPercentOfTotal: boolean;
  companyName?: string;
  comparison?: AnkeBsComparativeResult | null;
}): string {
  const {
    report,
    detailMode,
    showPercentOfTotal,
    companyName = 'Anke Cloud OS Enterprise',
    comparison = null,
  } = params;

  const lines: string[] = [];

  if (comparison) {
    lines.push(
      [
        sanitizeCsvCell(companyName),
        sanitizeCsvCell(`Comparative Balance Sheet — ${comparison.title}`),
      ].join(','),
    );
    lines.push(
      [
        'Particulars',
        `${comparison.baseLabel} (INR)`,
        `${comparison.compareLabel} (INR)`,
        'Change (INR)',
        'Change (%)',
      ]
        .map((h) => sanitizeCsvCell(h))
        .join(','),
    );
    for (const r of comparison.rows) {
      if (r.kind === 'SECTION') {
        lines.push([sanitizeCsvCell(r.label), '', '', '', ''].join(','));
        continue;
      }
      lines.push(
        [
          r.label,
          r.baseAmount.toFixed(2),
          r.compareAmount.toFixed(2),
          r.changeAmount.toFixed(2),
          r.changePercent === null ? '' : `${r.changePercent.toFixed(2)}%`,
        ]
          .map((c) => sanitizeCsvCell(c))
          .join(','),
      );
    }
    return lines.join('\r\n');
  }

  lines.push(
    [
      sanitizeCsvCell(companyName),
      sanitizeCsvCell('Balance Sheet'),
      sanitizeCsvCell(`As on ${formatIsoToDisplayDate(report.asOfDate)}`),
      sanitizeCsvCell(`FY ${report.fyKey.replace('_', '-')}`),
    ].join(','),
  );

  const headers = ['Side', 'Head / Sub-Group', 'Particulars', 'Amount (INR)'];
  if (showPercentOfTotal) headers.push('% of Total');
  lines.push(headers.map((h) => sanitizeCsvCell(h)).join(','));

  const pushRow = (
    side: string,
    head: string,
    particulars: string,
    amount: number,
    pct: number,
  ): void => {
    const cols: unknown[] = [side, head, particulars, amount.toFixed(2)];
    if (showPercentOfTotal) cols.push(`${pct.toFixed(2)}%`);
    lines.push(cols.map((c) => sanitizeCsvCell(c)).join(','));
  };

  const pushSideHeads = (sideLabel: string, heads: AnkeBsHeadBlock[]): void => {
    for (const h of heads) {
      pushRow(sideLabel, h.headLabel, h.headLabel, h.amount, h.percentOfTotal);
      for (const sg of h.subGroups) {
        pushRow(sideLabel, h.headLabel, `  ${sg.groupName}`, sg.amount, sg.percentOfTotal);
        if (detailMode === 'DETAILED') {
          for (const l of sg.ledgers) {
            pushRow(sideLabel, sg.groupName, `    ${l.ledgerName}`, l.amount, l.percentOfTotal);
          }
        }
      }
    }
  };

  pushSideHeads('Liabilities', report.liabilityHeads);
  if (report.profitAndLossLink.side === 'LIABILITY') {
    pushRow(
      'Liabilities',
      'Profit & Loss A/c',
      'Profit & Loss A/c (Opening + Current Period)',
      report.profitAndLossLink.displayAmount,
      report.profitAndLossLink.percentOfTotal,
    );
  }
  if (report.openingDiffLine && report.openingDiffLine.side === 'LIABILITY') {
    pushRow(
      'Liabilities',
      'Reconciliation',
      report.openingDiffLine.label,
      report.openingDiffLine.amount,
      report.openingDiffLine.percentOfTotal,
    );
  }
  pushRow('Liabilities', 'Grand Total', 'Total Liabilities', report.totalLiabilities, 100);

  pushSideHeads('Assets', report.assetHeads);
  if (report.profitAndLossLink.side === 'ASSET') {
    pushRow(
      'Assets',
      'Profit & Loss A/c',
      'Profit & Loss A/c (Accumulated Loss)',
      report.profitAndLossLink.displayAmount,
      report.profitAndLossLink.percentOfTotal,
    );
  }
  if (report.openingDiffLine && report.openingDiffLine.side === 'ASSET') {
    pushRow(
      'Assets',
      'Reconciliation',
      report.openingDiffLine.label,
      report.openingDiffLine.amount,
      report.openingDiffLine.percentOfTotal,
    );
  }
  pushRow('Assets', 'Grand Total', 'Total Assets', report.totalAssets, 100);

  return lines.join('\r\n');
}

export function renderBalanceSheetPrintSheetHtml(params: {
  companyName: string;
  report: AnkeBalanceSheetReport;
  detailMode: AnkeBsDetailMode;
  showPercentOfTotal: boolean;
  comparison?: AnkeBsComparativeResult | null;
}): string {
  const {
    companyName,
    report,
    detailMode,
    showPercentOfTotal,
    comparison = null,
  } = params;

  if (comparison) {
    return `
      <div class="anke-bs-print-sheet" aria-hidden="true">
        <div style="text-align:center;margin-bottom:10px;">
          <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
          <div style="font-size:11pt;font-weight:600;">Comparative Balance Sheet — ${escapeAnkeHtml(comparison.title)}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Particulars</th>
              <th class="is-num">${escapeAnkeHtml(comparison.baseLabel)} (₹)</th>
              <th class="is-num">${escapeAnkeHtml(comparison.compareLabel)} (₹)</th>
              <th class="is-num">Change (₹)</th>
              <th class="is-num">Change (%)</th>
            </tr>
          </thead>
          <tbody>
            ${comparison.rows
              .map((r) =>
                r.kind === 'SECTION'
                  ? `<tr><td colspan="5"><strong>${escapeAnkeHtml(r.label)}</strong></td></tr>`
                  : `<tr>
                      <td>${r.kind === 'TOTAL' ? `<strong>${escapeAnkeHtml(r.label)}</strong>` : escapeAnkeHtml(r.label)}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.baseAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.compareAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.changeAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatPct(r.changePercent))}</td>
                    </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const rows: string[] = [];
  const colSpan = showPercentOfTotal ? 3 : 2;
  const push = (label: string, amount: number, pct: number, bold = false, indent = 0): void => {
    rows.push(`
      <tr>
        <td style="padding-left:${6 + indent * 14}px;${bold ? 'font-weight:700;' : ''}">${escapeAnkeHtml(label)}</td>
        <td class="is-num" style="${bold ? 'font-weight:700;' : ''}">${escapeAnkeHtml(formatSignedAmount(amount))}</td>
        ${showPercentOfTotal ? `<td class="is-num">${escapeAnkeHtml(formatPct(pct))}</td>` : ''}
      </tr>
    `);
  };

  const renderHeads = (heads: AnkeBsHeadBlock[]): void => {
    for (const h of heads) {
      push(h.headLabel, h.amount, h.percentOfTotal, true, 0);
      for (const sg of h.subGroups) {
        push(sg.groupName, sg.amount, sg.percentOfTotal, false, 1);
        if (detailMode === 'DETAILED') {
          for (const l of sg.ledgers) push(l.ledgerName, l.amount, l.percentOfTotal, false, 2);
        }
      }
    }
  };

  rows.push(`<tr><td colspan="${colSpan}"><strong>I. EQUITY AND LIABILITIES (Sources of Funds)</strong></td></tr>`);
  renderHeads(report.liabilityHeads);
  if (report.profitAndLossLink.side === 'LIABILITY') {
    push(
      `Profit & Loss A/c (Open ₹${formatSignedAmount(report.profitAndLossLink.openingPlBalance)} + Current ₹${formatSignedAmount(report.profitAndLossLink.currentPeriodNetProfit)})`,
      report.profitAndLossLink.displayAmount,
      report.profitAndLossLink.percentOfTotal,
      true,
      0,
    );
  }
  if (report.openingDiffLine && report.openingDiffLine.side === 'LIABILITY') {
    push(report.openingDiffLine.label, report.openingDiffLine.amount, report.openingDiffLine.percentOfTotal, true, 0);
  }
  push('TOTAL EQUITY AND LIABILITIES', report.totalLiabilities, 100, true, 0);

  rows.push(`<tr><td colspan="${colSpan}"><strong>II. ASSETS (Application of Funds)</strong></td></tr>`);
  renderHeads(report.assetHeads);
  if (report.profitAndLossLink.side === 'ASSET') {
    push(
      'Profit & Loss A/c (Accumulated Loss)',
      report.profitAndLossLink.displayAmount,
      report.profitAndLossLink.percentOfTotal,
      true,
      0,
    );
  }
  if (report.openingDiffLine && report.openingDiffLine.side === 'ASSET') {
    push(report.openingDiffLine.label, report.openingDiffLine.amount, report.openingDiffLine.percentOfTotal, true, 0);
  }
  push('TOTAL ASSETS', report.totalAssets, 100, true, 0);

  return `
    <div class="anke-bs-print-sheet" aria-hidden="true">
      <div style="text-align:center;margin-bottom:10px;">
        <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
        <div style="font-size:11pt;font-weight:600;">Balance Sheet (Schedule III / Statement of Financial Position)</div>
        <div style="font-size:9pt;">As on ${escapeAnkeHtml(formatIsoToDisplayDate(report.asOfDate))} · FY ${escapeAnkeHtml(report.fyKey.replace('_', '-'))}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Particulars</th>
            <th class="is-num">Amount (₹)</th>
            ${showPercentOfTotal ? '<th class="is-num">% of Total</th>' : ''}
          </tr>
        </thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </div>
  `;
}

// ============================================================================
// Safe CSV Download Helper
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
    // Non-DOM fallback
  }
}

// ============================================================================
// Interactive Full-Width Balance Sheet Screen (Rules 1, 2, 3, 18, 19, 31, 69, 100)
// ============================================================================

type BsDrillLevel =
  | 'BS_SUMMARY'
  | 'GROUP_BREAKUP'
  | 'LEDGER_MONTHLY'
  | 'LEDGER_VOUCHERS';

interface BsNavigableRow {
  rowKey: string;
  side: 'LIABILITY' | 'ASSET';
  kind: 'HEAD' | 'SUBGROUP' | 'LEDGER' | 'PL_LINK' | 'OPENING_DIFF';
  label: string;
  note?: string;
  amount: number;
  pct: number;
  groupId?: string;
  ledgerId?: string;
  indent: number;
  isAlert?: boolean;
}

interface BsCompareDrawerItem {
  id: AnkeBsComparisonMode;
  label: string;
  subtitle: string;
  badge: string;
}

export async function openBalanceSheetScreen(
  container: HTMLElement,
  options: AnkeBalanceSheetScreenOptions = {},
): Promise<AnkeBalanceSheetScreenHandle> {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId ?? activeCtx?.companyId ?? 'CMP_00001',
  );
  const companyName = options.companyName ?? activeCtx?.name ?? 'Anke Cloud OS Enterprise';

  const initialFy = resolveFyBounds(options.fyKey, options.asOfDate);
  let activeFyKey = initialFy.fyKey;
  let activeAsOfDate = normalizeIsoDate(options.asOfDate) || initialFy.fyEnd;

  let layoutMode: AnkeBsLayoutMode = options.initialLayoutMode ?? 'HORIZONTAL_T_FORM';
  let detailMode: AnkeBsDetailMode = options.initialDetailMode ?? 'CONDENSED';
  let showWorkingCapital = options.initialShowWorkingCapital ?? true;
  let showPercentOfTotal = options.initialShowPercentOfTotal ?? false;
  let manualClosingStockOverride: number | null =
    options.initialManualClosingStockOverride ?? null;
  let comparisonMode: AnkeBsComparisonMode = 'NONE';

  let showF12Bar = false;
  let showDateBar = false;
  let isComparisonDrawerOpen = false;
  let activeNavIndex = 0;

  // 4-Level Drill-Down State
  let drillLevel: BsDrillLevel = 'BS_SUMMARY';
  let activeSubGroupId: string | null = null;
  let activeLedgerId: string | null = null;
  let activeMonthKey: string | null = null;

  // Loaded Vault Data
  let loadedGroups: AnkeAccountGroup[] = [];
  let loadedLedgers: AnkeLedgerMasterRecord[] = [];
  let ledgersById = new Map<string, AnkeLedgerMasterRecord>();
  let loadedVouchers: AnkeVoucherRecord[] = [];
  let loadedStockItems: Record<string, unknown>[] = [];
  let activeValuationMethod: AnkeStockValuationMethod = 'WEIGHTED_AVERAGE';

  let report: AnkeBalanceSheetReport | null = null;
  let activeComparison: AnkeBsComparativeResult | null = null;
  let currentNavRows: BsNavigableRow[] = [];
  let currentMonthlySummary: AnkeTrialBalanceMonthlySummary | null = null;
  let currentLedgerVouchers: AnkeTrialBalanceLedgerVouchersResult | null = null;

  // Handles
  let shellHandles: AnkeShellHandles | null = null;
  let activeTableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let compareDrawerHandle: AnkeFuzzySelectionHandle<BsCompareDrawerItem> | null = null;
  let keyboardController: AnkeKeyboardController | null = null;
  let destroyed = false;

  const computeCurrentReport = (): void => {
    report = computeBalanceSheetReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      manualClosingStockOverride,
      asOfDate: activeAsOfDate,
      fyKey: activeFyKey,
    });
  };

  const loadVaultData = async (): Promise<void> => {
    const [ledgerBundle, vouchersFile, inventoryFile, f11Config] = await Promise.all([
      loadAllLedgers(companyId, { vault }),
      vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
        fy: activeFyKey,
      }),
      vault.loadVaultPartition<AnkeInventoryFile>(companyId, 'inventory'),
      loadCompanyFeatureConfig(companyId, { vault }),
    ]);

    loadedGroups = ledgerBundle.groups;
    loadedLedgers = ledgerBundle.ledgers;
    ledgersById = new Map(loadedLedgers.map((l) => [l.id, l]));
    loadedVouchers =
      ((vouchersFile?.vouchers || []) as unknown as AnkeVoucherRecord[]) ?? [];
    loadedStockItems = Array.isArray(inventoryFile?.stockItems)
      ? inventoryFile.stockItems
      : [];
    activeValuationMethod =
      f11Config?.stockValuationMethod ?? getStockValuationMethod(companyId);

    computeCurrentReport();
  };

  const applyComparisonMode = async (mode: AnkeBsComparisonMode): Promise<void> => {
    comparisonMode = mode;
    activeComparison = null;

    if (!report || mode === 'NONE') {
      renderWorkspace();
      return;
    }

    const fy = resolveFyBounds(activeFyKey);
    const y0 = fy.startYear;
    const y1 = fy.startYear + 1;

    if (mode === 'CURRENT_VS_PRIOR_FY') {
      const priorStart = y0 - 1;
      const priorFyKey = `${priorStart}_${String(y0).slice(-2)}`;
      const priorVchFile = await vault.loadVaultPartition<AnkeVouchersFile>(
        companyId,
        'vouchers',
        { fy: priorFyKey },
      );
      const priorVouchers =
        ((priorVchFile?.vouchers || []) as unknown as AnkeVoucherRecord[]) ?? [];
      const priorReport = computeBalanceSheetReport({
        ledgers: loadedLedgers,
        groups: loadedGroups,
        vouchers: priorVouchers,
        stockItems: loadedStockItems,
        stockValuationMethod: activeValuationMethod,
        asOfDate: `${y0}-03-31`,
        fyKey: priorFyKey,
      });

      activeComparison = computeComparativeBalanceSheet({
        mode,
        title: `As on ${formatIsoToDisplayDate(activeAsOfDate)} vs FY ${priorFyKey.replace('_', '-')} End`,
        baseLabel: `FY ${activeFyKey.replace('_', '-')}`,
        compareLabel: `FY ${priorFyKey.replace('_', '-')}`,
        baseReport: report,
        compareReport: priorReport,
      });
      drillLevel = 'BS_SUMMARY';
      showToast('Loaded Year-over-Year Comparative Balance Sheet', 'info', 2000);
      renderWorkspace();
      return;
    }

    const datePairs: Record<
      Exclude<AnkeBsComparisonMode, 'NONE' | 'CURRENT_VS_PRIOR_FY'>,
      { title: string; baseLabel: string; baseDate: string; compareLabel: string; compareDate: string }
    > = {
      Q2_VS_Q1_END: {
        title: `30 Sep ${y0} vs 30 Jun ${y0}`,
        baseLabel: `As on 30-Sep-${y0}`,
        baseDate: `${y0}-09-30`,
        compareLabel: `As on 30-Jun-${y0}`,
        compareDate: `${y0}-06-30`,
      },
      Q3_VS_Q2_END: {
        title: `31 Dec ${y0} vs 30 Sep ${y0}`,
        baseLabel: `As on 31-Dec-${y0}`,
        baseDate: `${y0}-12-31`,
        compareLabel: `As on 30-Sep-${y0}`,
        compareDate: `${y0}-09-30`,
      },
      Q4_VS_Q3_END: {
        title: `31 Mar ${y1} vs 31 Dec ${y0}`,
        baseLabel: `As on 31-Mar-${y1}`,
        baseDate: `${y1}-03-31`,
        compareLabel: `As on 31-Dec-${y0}`,
        compareDate: `${y0}-12-31`,
      },
      AS_OF_VS_OPENING: {
        title: `${formatIsoToDisplayDate(activeAsOfDate)} vs Opening (01-Apr-${y0})`,
        baseLabel: `As on ${formatIsoToDisplayDate(activeAsOfDate)}`,
        baseDate: activeAsOfDate,
        compareLabel: `Opening (01-Apr-${y0})`,
        compareDate: `${y0}-04-01`,
      },
    };

    const spec = datePairs[mode];
    const baseSub = computeBalanceSheetReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      asOfDate: spec.baseDate,
      fyKey: activeFyKey,
    });
    const compareSub = computeBalanceSheetReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      asOfDate: spec.compareDate,
      fyKey: activeFyKey,
    });

    activeComparison = computeComparativeBalanceSheet({
      mode,
      title: spec.title,
      baseLabel: spec.baseLabel,
      compareLabel: spec.compareLabel,
      baseReport: baseSub,
      compareReport: compareSub,
    });
    drillLevel = 'BS_SUMMARY';
    showToast(`Comparative Balance Sheet active: ${spec.title}`, 'info', 2000);
    renderWorkspace();
  };

  const closeComparisonDrawer = (): void => {
    if (!isComparisonDrawerOpen) return;
    isComparisonDrawerOpen = false;
    compareDrawerHandle?.destroy();
    compareDrawerHandle = null;
    compareDrawerUnmount?.();
    compareDrawerUnmount = null;
    const el = container.querySelector('.anke-bs-cmp-drawer') as HTMLElement | null;
    if (el) el.remove();
  };

  let compareDrawerUnmount: (() => void) | null = null;

  const openComparisonDrawer = (): void => {
    closeComparisonDrawer();
    isComparisonDrawerOpen = true;

    const drawer = document.createElement('div');
    drawer.className = 'anke-left-drawer anke-bs-cmp-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Alt+C Comparative Balance Sheet');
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

    const listHost = document.createElement('div');
    listHost.style.flex = '1';
    listHost.style.minHeight = '0';
    drawer.appendChild(listHost);
    compareDrawerUnmount = mountAnkeMagicRailDrawer(drawer, container);

    const items: BsCompareDrawerItem[] = [
      {
        id: 'NONE',
        label: 'Single As-Of Date (Standard)',
        subtitle: 'Return to standard Horizontal / Schedule III Balance Sheet',
        badge: comparisonMode === 'NONE' ? 'ACTIVE' : 'STANDARD',
      },
      {
        id: 'CURRENT_VS_PRIOR_FY',
        label: 'Current FY vs Prior FY',
        subtitle: 'Year-over-Year Balance Sheet Change (₹) & Change (%)',
        badge: 'YoY',
      },
      {
        id: 'Q2_VS_Q1_END',
        label: 'Q2 End (30 Sep) vs Q1 End (30 Jun)',
        subtitle: 'Compare Half-Year closing position vs Q1 closing position',
        badge: 'QUARTERLY',
      },
      {
        id: 'Q3_VS_Q2_END',
        label: 'Q3 End (31 Dec) vs Q2 End (30 Sep)',
        subtitle: 'Compare Q3 closing position vs Q2 closing position',
        badge: 'QUARTERLY',
      },
      {
        id: 'Q4_VS_Q3_END',
        label: 'Q4 End (31 Mar) vs Q3 End (31 Dec)',
        subtitle: 'Compare Year-End closing position vs Q3 closing position',
        badge: 'YEAR-END',
      },
      {
        id: 'AS_OF_VS_OPENING',
        label: 'As-Of Date vs Opening Position (1 Apr)',
        subtitle: 'Track net Balance Sheet movement since start of Financial Year',
        badge: 'YTD',
      },
    ];

    compareDrawerHandle = renderFuzzySelectionList<BsCompareDrawerItem>(listHost, items, {
      title: 'Alt+C · Comparative Balance Sheet',
      overlayMode: 'inline',
      getLabel: (item) => item.label,
      getSubtitle: (item) => item.subtitle,
      searchFields: (item) => [item.label, item.subtitle, item.badge],
      getContextHint: (item): AnkeFuzzyContextHint => ({
        title: item.label,
        liveBalance: item.badge,
        lines: [{ label: 'Comparison', value: item.subtitle }],
      }),
      onSelect: (item) => {
        closeComparisonDrawer();
        void applyComparisonMode(item.id);
      },
      onClose: () => {
        closeComparisonDrawer();
      },
    });
  };

  const doCsvExport = (): string => {
    if (!report) return '';
    let csv = '';
    let filename = `Anke_Balance_Sheet_${activeAsOfDate}.csv`;

    if (drillLevel === 'LEDGER_MONTHLY' && currentMonthlySummary) {
      csv = exportLedgerMonthlySummaryToCsv(currentMonthlySummary, companyName);
      filename = `Anke_BS_Monthly_${currentMonthlySummary.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeFyKey}.csv`;
    } else if (drillLevel === 'LEDGER_VOUCHERS' && currentLedgerVouchers) {
      csv = exportLedgerVouchersToCsv(currentLedgerVouchers, companyName);
      filename = `Anke_BS_Vouchers_${currentLedgerVouchers.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeMonthKey ?? activeFyKey}.csv`;
    } else {
      csv = exportBalanceSheetToCsv({
        report,
        detailMode,
        showPercentOfTotal,
        companyName,
        comparison: activeComparison,
      });
    }

    triggerCsvDownload(filename, csv);
    showToast(`Exported sanitized CSV: ${filename}`, 'success', 2000);
    return csv;
  };

  const doPrint = (): void => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const switchFinancialYear = async (delta: -1 | 1): Promise<void> => {
    const startYear = Number(activeFyKey.slice(0, 4)) || new Date().getFullYear();
    const nextStart = startYear + delta;
    const nextEndShort = String(nextStart + 1).slice(-2);
    activeFyKey = `${nextStart}_${nextEndShort}`;
    activeAsOfDate = `${nextStart + 1}-03-31`;
    comparisonMode = 'NONE';
    activeComparison = null;
    drillLevel = 'BS_SUMMARY';
    activeSubGroupId = null;
    activeLedgerId = null;
    activeMonthKey = null;
    await loadVaultData();
    showToast(`Switched Balance Sheet to FY ${nextStart}-${nextEndShort}`, 'info', 2000);
    renderWorkspace();
  };

  const handleStepBack = (): void => {
    if (isComparisonDrawerOpen) {
      closeComparisonDrawer();
      return;
    }
    if (showDateBar) {
      showDateBar = false;
      renderWorkspace();
      return;
    }
    if (showF12Bar) {
      showF12Bar = false;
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
      drillLevel = activeSubGroupId ? 'GROUP_BREAKUP' : 'BS_SUMMARY';
      activeLedgerId = null;
      renderWorkspace();
      return;
    }
    if (drillLevel === 'GROUP_BREAKUP') {
      drillLevel = 'BS_SUMMARY';
      activeSubGroupId = null;
      renderWorkspace();
      return;
    }
    if (comparisonMode !== 'NONE') {
      comparisonMode = 'NONE';
      activeComparison = null;
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  };

  const buildSummaryNavRows = (
    rep: AnkeBalanceSheetReport,
  ): {
    liabRows: BsNavigableRow[];
    assetRows: BsNavigableRow[];
    allNav: BsNavigableRow[];
  } => {
    const liabRows: BsNavigableRow[] = [];
    const assetRows: BsNavigableRow[] = [];

    const pushHeads = (target: BsNavigableRow[], heads: AnkeBsHeadBlock[]): void => {
      for (const h of heads) {
        target.push({
          rowKey: `head:${h.side}:${h.headKey}`,
          side: h.side,
          kind: 'HEAD',
          label: h.headLabel,
          amount: h.amount,
          pct: h.percentOfTotal,
          indent: 0,
        });
        for (const sg of h.subGroups) {
          const dutiesNote =
            sg.isDutiesAndTaxes && rep.dutiesAndTaxesSplit.netSide !== 'BALANCED'
              ? `Payable ₹${formatAmountText(rep.dutiesAndTaxesSplit.grossPayable)} / ITC ₹${formatAmountText(rep.dutiesAndTaxesSplit.grossReceivable)}`
              : undefined;
          target.push({
            rowKey: `sg:${sg.groupId}`,
            side: h.side,
            kind: 'SUBGROUP',
            label: sg.groupName,
            note: dutiesNote,
            amount: sg.amount,
            pct: sg.percentOfTotal,
            groupId: sg.groupId,
            indent: 1,
          });
          if (detailMode === 'DETAILED') {
            for (const l of sg.ledgers) {
              target.push({
                rowKey: `led:${l.ledgerId}`,
                side: h.side,
                kind: 'LEDGER',
                label: l.ledgerName,
                amount: l.amount,
                pct: l.percentOfTotal,
                groupId: sg.groupId,
                ledgerId: l.ledgerId,
                indent: 2,
              });
            }
          }
        }
      }
    };

    pushHeads(liabRows, rep.liabilityHeads);
    pushHeads(assetRows, rep.assetHeads);

    // Linked Profit & Loss A/c row
    const plRow: BsNavigableRow = {
      rowKey: 'link:pl_ac',
      side: rep.profitAndLossLink.side,
      kind: 'PL_LINK',
      label:
        rep.profitAndLossLink.side === 'LIABILITY'
          ? 'Profit & Loss A/c'
          : 'Profit & Loss A/c (Accumulated Loss)',
      note: `Open ₹${formatSignedAmount(rep.profitAndLossLink.openingPlBalance)} + Current ₹${formatSignedAmount(rep.profitAndLossLink.currentPeriodNetProfit)}`,
      amount: rep.profitAndLossLink.displayAmount,
      pct: rep.profitAndLossLink.percentOfTotal,
      indent: 0,
      isAlert: rep.profitAndLossLink.side === 'ASSET',
    };
    if (rep.profitAndLossLink.side === 'LIABILITY') liabRows.push(plRow);
    else assetRows.push(plRow);

    // Rule 69 Opening Balance Difference row in Rich Maroon
    if (rep.openingDiffLine) {
      const diffRow: BsNavigableRow = {
        rowKey: 'guard:opening_diff',
        side: rep.openingDiffLine.side,
        kind: 'OPENING_DIFF',
        label: rep.openingDiffLine.label,
        amount: rep.openingDiffLine.amount,
        pct: rep.openingDiffLine.percentOfTotal,
        indent: 0,
        isAlert: true,
      };
      if (rep.openingDiffLine.side === 'LIABILITY') liabRows.push(diffRow);
      else assetRows.push(diffRow);
    }

    return {
      liabRows,
      assetRows,
      allNav: [...liabRows, ...assetRows],
    };
  };

  const activateNavRow = (row: BsNavigableRow): void => {
    if (row.kind === 'SUBGROUP' && row.groupId) {
      const sg = report?.subGroupsById.get(row.groupId);
      if (sg?.isSyntheticStock) {
        showF12Bar = true;
        showToast('Use F12 bar to adjust Manual Closing Stock override or review stock method', 'info', 2000);
        renderWorkspace();
        return;
      }
      activeSubGroupId = row.groupId;
      drillLevel = 'GROUP_BREAKUP';
      renderWorkspace();
      return;
    }
    if (row.kind === 'LEDGER' && row.ledgerId) {
      activeLedgerId = row.ledgerId;
      activeMonthKey = null;
      drillLevel = 'LEDGER_MONTHLY';
      renderWorkspace();
      return;
    }
    if (row.kind === 'PL_LINK') {
      if (options.onOpenProfitAndLoss) {
        options.onOpenProfitAndLoss();
      } else {
        showToast('Linked directly from Profit & Loss A/c engine', 'info', 2000);
      }
      return;
    }
    if (row.kind === 'OPENING_DIFF' && options.onOpenOpeningBalanceFix) {
      options.onOpenOpeningBalanceFix();
    }
  };

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Format & Detail',
      items: [
        {
          id: 'bs-ctrlh',
          shortcut: 'Ctrl+H',
          label:
            layoutMode === 'HORIZONTAL_T_FORM'
              ? 'Schedule III Vertical'
              : 'Horizontal T-Form',
          active: layoutMode === 'VERTICAL_SCHEDULE_III',
          onClick: () => {
            comparisonMode = 'NONE';
            activeComparison = null;
            layoutMode =
              layoutMode === 'HORIZONTAL_T_FORM'
                ? 'VERTICAL_SCHEDULE_III'
                : 'HORIZONTAL_T_FORM';
            renderWorkspace();
          },
        },
        {
          id: 'bs-altf1',
          shortcut: 'Alt+F1',
          label: detailMode === 'CONDENSED' ? 'Detailed View' : 'Condensed View',
          active: detailMode === 'DETAILED',
          onClick: () => {
            detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
            renderWorkspace();
          },
        },
        {
          id: 'bs-f12',
          shortcut: 'F12',
          label: 'Configure & WC',
          active: showF12Bar,
          onClick: () => {
            showF12Bar = !showF12Bar;
            renderWorkspace();
          },
        },
      ],
    },
    {
      title: 'Compare & Period',
      items: [
        {
          id: 'bs-altc',
          shortcut: 'Alt+C',
          label: 'Comparative Sheet',
          active: comparisonMode !== 'NONE',
          onClick: () => openComparisonDrawer(),
        },
        {
          id: 'bs-f2',
          shortcut: 'F2',
          label: 'As-Of Date',
          active: showDateBar,
          onClick: () => {
            showDateBar = !showDateBar;
            renderWorkspace();
          },
        },
        {
          id: 'bs-altf2-prev',
          shortcut: 'Alt+F2',
          label: 'Previous FY',
          onClick: () => {
            void switchFinancialYear(-1);
          },
        },
        {
          id: 'bs-altf2-next',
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
          id: 'bs-alte',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'bs-ctrlp',
          shortcut: 'Ctrl+P',
          label: 'Print A4 Sheet',
          onClick: () => doPrint(),
        },
      ],
    },
  ];

  const renderWorkspace = (): void => {
    if (destroyed || !report) return;

    activeTableHandle?.destroy();
    activeTableHandle = null;

    const fyLabel = `FY ${activeFyKey.replace('_', '-')}`;
    const asOfLabel = `As on ${formatIsoToDisplayDate(activeAsOfDate)}`;

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'BALANCE SHEET',
      screenTitle: `${companyName} — Balance Sheet`,
      topbarMetaHtml: `
        <span>${escapeAnkeHtml(fyLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(asOfLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${report.isBalanced ? 'Balanced (Liabilities = Assets)' : 'Review Difference'}</span>
      `,
      topbarShortcuts: [
        {
          id: 'bs-top-ctrlh',
          shortcut: 'Ctrl+H',
          label: layoutMode === 'HORIZONTAL_T_FORM' ? 'Schedule III' : 'T-Form',
          variant: 'topbar',
        },
        {
          id: 'bs-top-altf1',
          shortcut: 'Alt+F1',
          label: detailMode === 'CONDENSED' ? 'Detailed' : 'Condensed',
          variant: 'topbar',
        },
        { id: 'bs-top-altc', shortcut: 'Alt+C', label: 'Compare', variant: 'topbar' },
        { id: 'bs-top-f12', shortcut: 'F12', label: 'Config', variant: 'topbar' },
        { id: 'bs-top-alte', shortcut: 'Alt+E', label: 'CSV', variant: 'topbar' },
        { id: 'bs-top-ctrlp', shortcut: 'Ctrl+P', label: 'Print', variant: 'topbar' },
      ],
      sidebarSections: [],
      footerActions: [
        {
          id: 'bs-foot-ctrlh',
          shortcut: 'Ctrl+H',
          label: layoutMode === 'HORIZONTAL_T_FORM' ? 'Schedule III' : 'T-Form',
          onClick: () => {
            layoutMode =
              layoutMode === 'HORIZONTAL_T_FORM'
                ? 'VERTICAL_SCHEDULE_III'
                : 'HORIZONTAL_T_FORM';
            renderWorkspace();
          },
        },
        {
          id: 'bs-foot-altc',
          shortcut: 'Alt+C',
          label: 'Compare',
          onClick: () => openComparisonDrawer(),
        },
        {
          id: 'bs-foot-csv',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'bs-foot-esc',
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
    setAnkeMagicRailReportActions('Balance Sheet', railActions);

    const host = shellHandles.mainEl ?? container;
    const wrap = document.createElement('div');
    wrap.className = 'anke-bs-wrap';

    // Rule 69 Opening Balance Difference Banner in Rich Maroon
    const openingDiffBannerHtml = report.openingBalanceSummary.hasDifference
      ? renderOpeningBalanceDifferenceBannerHtml(
          report.openingBalanceSummary,
          options.onOpenOpeningBalanceFix ? 'Fix Opening Balances' : undefined,
        )
      : '';

    const wcBannerHtml = showWorkingCapital
      ? `
      <div class="anke-bs-wc-banner anke-no-print" role="region" aria-label="Net Working Capital Summary">
        <div>
          <strong>Net Working Capital</strong>
          <span style="margin-left:8px;color:var(--text-charcoal-muted);font-size:11.5px;">Current Assets minus Current Liabilities</span>
        </div>
        <div class="anke-bs-wc-metrics">
          <div class="anke-bs-wc-item">
            <span class="anke-bs-wc-label">Current Assets</span>
            <span class="anke-bs-wc-val">₹${escapeAnkeHtml(formatAmountText(report.currentAssetsTotal))}</span>
          </div>
          <div class="anke-bs-wc-item">
            <span class="anke-bs-wc-label">Current Liabilities</span>
            <span class="anke-bs-wc-val">₹${escapeAnkeHtml(formatAmountText(report.currentLiabilitiesTotal))}</span>
          </div>
          <div class="anke-bs-wc-item">
            <span class="anke-bs-wc-label">Net Working Capital</span>
            <span class="anke-bs-wc-val ${report.netWorkingCapital < 0 ? 'is-negative' : ''}">₹${escapeAnkeHtml(formatSignedAmount(report.netWorkingCapital))}</span>
          </div>
          <div class="anke-bs-wc-item">
            <span class="anke-bs-wc-label">Current Ratio</span>
            <span class="anke-bs-wc-val">${report.currentRatio !== null ? `${report.currentRatio.toFixed(2)} : 1` : '—'}</span>
          </div>
        </div>
      </div>
    `
      : '';

    const f12Html = showF12Bar
      ? `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F12 Balance Sheet Options">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F12 Configure:</strong>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-bs-f12="wc" ${showWorkingCapital ? 'checked' : ''} />
            <span>Net Working Capital Banner</span>
          </label>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-bs-f12="pct" ${showPercentOfTotal ? 'checked' : ''} />
            <span>Show % of Total Column</span>
          </label>
          <label class="anke-tb-f12-check">
            <span>Manual Closing Stock (₹):</span>
            <input type="number" step="0.01" min="0" class="anke-input" data-bs-f12="manual-stock"
              placeholder="Auto (${report.linkedPlReport.stockValuation.computedClosingStockValue.toFixed(2)})"
              value="${manualClosingStockOverride !== null ? manualClosingStockOverride.toFixed(2) : ''}"
              style="width:155px;padding:4px 8px;font-size:12px;" />
          </label>
          <button type="button" class="anke-tb-mode-btn is-active" data-bs-action="apply-stock">Apply</button>
          ${
            manualClosingStockOverride !== null
              ? '<button type="button" class="anke-tb-mode-btn" data-bs-action="clear-stock">Revert Auto</button>'
              : ''
          }
        </div>
        <button type="button" class="anke-tb-mode-btn" data-bs-action="close-f12">Done (Esc)</button>
      </div>
    `
      : '';

    const dateHtml = showDateBar
      ? `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F2 As-Of Date Selector">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F2 Balance Sheet As On (${escapeAnkeHtml(fyLabel)}):</strong>
          <label class="anke-tb-f12-check">
            <span>As-Of Date</span>
            <input type="date" class="anke-input" data-bs-date="asof" value="${escapeAnkeHtml(activeAsOfDate)}" style="padding:4px 8px;font-size:12px;" />
          </label>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn is-active" data-bs-action="apply-date">Apply Date</button>
          <button type="button" class="anke-tb-mode-btn" data-bs-action="close-date">Cancel</button>
        </div>
      </div>
    `
      : '';

    // Breadcrumb
    const crumbs: string[] = [];
    if (drillLevel === 'BS_SUMMARY') {
      crumbs.push(
        `<span class="anke-tb-crumb-current">Balance Sheet (${
          activeComparison
            ? activeComparison.title
            : layoutMode === 'HORIZONTAL_T_FORM'
              ? 'Horizontal T-Form'
              : 'Vertical Schedule III'
        })</span>`,
      );
    } else {
      crumbs.push(
        `<button type="button" class="anke-tb-crumb-btn" data-bs-crumb="root">Balance Sheet</button>`,
      );
      if (activeSubGroupId) {
        const gName = report.subGroupsById.get(activeSubGroupId)?.groupName ?? 'Group';
        crumbs.push('<span aria-hidden="true">›</span>');
        if (drillLevel === 'GROUP_BREAKUP') {
          crumbs.push(`<span class="anke-tb-crumb-current">${escapeAnkeHtml(gName)}</span>`);
        } else {
          crumbs.push(
            `<button type="button" class="anke-tb-crumb-btn" data-bs-crumb="group">${escapeAnkeHtml(gName)}</button>`,
          );
        }
      }
      if (activeLedgerId && (drillLevel === 'LEDGER_MONTHLY' || drillLevel === 'LEDGER_VOUCHERS')) {
        const lName = ledgersById.get(activeLedgerId)?.name ?? 'Ledger';
        crumbs.push('<span aria-hidden="true">›</span>');
        if (drillLevel === 'LEDGER_MONTHLY') {
          crumbs.push(`<span class="anke-tb-crumb-current">${escapeAnkeHtml(lName)} (12-Month Summary)</span>`);
        } else {
          crumbs.push(
            `<button type="button" class="anke-tb-crumb-btn" data-bs-crumb="monthly">${escapeAnkeHtml(lName)}</button>`,
          );
          crumbs.push('<span aria-hidden="true">›</span>');
          crumbs.push(
            `<span class="anke-tb-crumb-current">${escapeAnkeHtml(currentLedgerVouchers?.monthLabel ?? activeMonthKey ?? 'Month')}</span>`,
          );
        }
      }
    }

    wrap.innerHTML = `
      ${openingDiffBannerHtml}
      <div class="anke-tb-toolbar anke-no-print">
        <div class="anke-tb-title-block">
          <h2 class="anke-tb-title">Balance Sheet — Statement of Financial Position</h2>
          <div class="anke-tb-meta">
            <span>${escapeAnkeHtml(fyLabel)}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(asOfLabel)}</span>
            <span>·</span>
            <span>Stock Valuation: ${escapeAnkeHtml(report.isManualStockOverride ? 'Manual Override' : report.stockValuationMethod === 'FIFO' ? 'FIFO' : 'Weighted Average')}</span>
          </div>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn ${layoutMode === 'HORIZONTAL_T_FORM' && comparisonMode === 'NONE' ? 'is-active' : ''}" data-bs-action="mode-tform">T-Form (Ctrl+H)</button>
          <button type="button" class="anke-tb-mode-btn ${layoutMode === 'VERTICAL_SCHEDULE_III' && comparisonMode === 'NONE' ? 'is-active' : ''}" data-bs-action="mode-sched3">Schedule III (Ctrl+H)</button>
          <button type="button" class="anke-tb-mode-btn ${detailMode === 'DETAILED' ? 'is-active' : ''}" data-bs-action="toggle-detail">${detailMode === 'DETAILED' ? 'Detailed' : 'Condensed'} (Alt+F1)</button>
          <button type="button" class="anke-tb-mode-btn ${comparisonMode !== 'NONE' ? 'is-active' : ''}" data-bs-action="open-compare">Compare (Alt+C)</button>
          <button type="button" class="anke-tb-mode-btn ${showF12Bar ? 'is-active' : ''}" data-bs-action="toggle-f12">F12 Options</button>
        </div>
      </div>
      ${wcBannerHtml}
      ${f12Html}
      ${dateHtml}
      <div class="anke-tb-breadcrumb anke-no-print">
        <div class="anke-tb-crumb-trail">${crumbs.join('')}</div>
        <span style="color:var(--text-charcoal-muted);font-size:11.5px;">↑/↓ Navigate · Enter Drill Down · Ctrl+H Schedule III · Alt+F1 Detail · Alt+C Compare · Esc Back</span>
      </div>
      <div class="anke-bs-screen-body" data-bs-body></div>
      <div data-bs-print-host></div>
    `;

    host.innerHTML = '';
    host.appendChild(wrap);

    // Wire banner, toolbar, F12, F2, breadcrumbs
    const bannerBtn = wrap.querySelector('[data-action="fix-opening-balance"]') as HTMLElement | null;
    if (bannerBtn && options.onOpenOpeningBalanceFix) {
      bannerBtn.addEventListener('click', () => options.onOpenOpeningBalanceFix?.());
    }

    wrap.querySelector('[data-bs-action="mode-tform"]')?.addEventListener('click', () => {
      comparisonMode = 'NONE';
      activeComparison = null;
      layoutMode = 'HORIZONTAL_T_FORM';
      drillLevel = 'BS_SUMMARY';
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="mode-sched3"]')?.addEventListener('click', () => {
      comparisonMode = 'NONE';
      activeComparison = null;
      layoutMode = 'VERTICAL_SCHEDULE_III';
      drillLevel = 'BS_SUMMARY';
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="toggle-detail"]')?.addEventListener('click', () => {
      detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="open-compare"]')?.addEventListener('click', () => {
      openComparisonDrawer();
    });
    wrap.querySelector('[data-bs-action="toggle-f12"]')?.addEventListener('click', () => {
      showF12Bar = !showF12Bar;
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="close-f12"]')?.addEventListener('click', () => {
      showF12Bar = false;
      renderWorkspace();
    });

    wrap.querySelector('[data-bs-f12="wc"]')?.addEventListener('change', (ev) => {
      showWorkingCapital = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-f12="pct"]')?.addEventListener('change', (ev) => {
      showPercentOfTotal = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="apply-stock"]')?.addEventListener('click', () => {
      const inp = wrap.querySelector('[data-bs-f12="manual-stock"]') as HTMLInputElement | null;
      const val = inp?.value.trim() ?? '';
      if (val === '') {
        manualClosingStockOverride = null;
      } else {
        const parsed = Number(val);
        if (!Number.isFinite(parsed) || parsed < 0) {
          showToast('Enter a valid non-negative Closing Stock amount', 'error', 2000);
          return;
        }
        manualClosingStockOverride = roundToPaise(parsed);
      }
      computeCurrentReport();
      showToast('Updated Closing Stock and recalculated Balance Sheet', 'success', 2000);
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="clear-stock"]')?.addEventListener('click', () => {
      manualClosingStockOverride = null;
      computeCurrentReport();
      showToast('Reverted to automated stock valuation', 'info', 2000);
      renderWorkspace();
    });

    wrap.querySelector('[data-bs-action="apply-date"]')?.addEventListener('click', () => {
      const inp = wrap.querySelector('[data-bs-date="asof"]') as HTMLInputElement | null;
      const nextDate = normalizeIsoDate(inp?.value);
      if (!nextDate) {
        showToast('Please select a valid As-Of Date', 'error', 2000);
        return;
      }
      activeAsOfDate = nextDate;
      showDateBar = false;
      computeCurrentReport();
      showToast(`Balance Sheet updated as on ${formatIsoToDisplayDate(activeAsOfDate)}`, 'success', 2000);
      renderWorkspace();
    });
    wrap.querySelector('[data-bs-action="close-date"]')?.addEventListener('click', () => {
      showDateBar = false;
      renderWorkspace();
    });

    wrap.querySelectorAll<HTMLButtonElement>('[data-bs-crumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.getAttribute('data-bs-crumb');
        if (t === 'root') {
          drillLevel = 'BS_SUMMARY';
          activeSubGroupId = null;
          activeLedgerId = null;
          activeMonthKey = null;
        } else if (t === 'group') {
          drillLevel = 'GROUP_BREAKUP';
          activeLedgerId = null;
          activeMonthKey = null;
        } else if (t === 'monthly') {
          drillLevel = 'LEDGER_MONTHLY';
          activeMonthKey = null;
        }
        renderWorkspace();
      });
    });

    const bodyHost = wrap.querySelector('[data-bs-body]') as HTMLElement;
    const printHost = wrap.querySelector('[data-bs-print-host]') as HTMLElement;

    // Drill Level 2: Group Ledgers Breakup
    if (drillLevel === 'GROUP_BREAKUP' && activeSubGroupId) {
      const sg = report.subGroupsById.get(activeSubGroupId);
      if (!sg) {
        drillLevel = 'BS_SUMMARY';
        renderWorkspace();
        return;
      }

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-bs-table-host></div>
          <div class="anke-tb-pinned-footer">
            <div><strong>${escapeAnkeHtml(sg.groupName)}</strong></div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Group Total</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatSignedAmount(sg.amount))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">% of Balance Sheet</span>
                <span class="anke-tb-footer-metric-val">${escapeAnkeHtml(formatPct(sg.percentOfTotal))}</span>
              </div>
            </div>
          </div>
        </div>
      `;

      const tableHost = bodyHost.querySelector('[data-bs-table-host]') as HTMLElement;
      const cols: AnkeVirtualColumn<AnkeBsLedgerLine>[] = [
        {
          key: 'ledgerName',
          label: 'Ledger Particulars',
          align: 'left',
          renderCell: (row) =>
            `<span class="anke-tb-ledger-label">${escapeAnkeHtml(row.ledgerName)}</span><span class="anke-tb-subtext">(${row.voucherCount} vch)</span>`,
        },
        {
          key: 'side',
          label: 'Balance Nature',
          align: 'left',
          renderCell: (row) =>
            escapeAnkeHtml(row.closingNetDrPaise >= 0 ? 'Debit (Asset)' : 'Credit (Liability)'),
        },
        {
          key: 'amount',
          label: 'Closing Balance (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<strong>${escapeAnkeHtml(formatSignedAmount(row.amount))}</strong>`,
        },
        {
          key: 'pct',
          label: '% of Total',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatPct(row.percentOfTotal)),
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkeBsLedgerLine>(tableHost, {
        items: sg.ledgers,
        columns: cols,
        rowHeight: 38,
        viewportHeight: 420,
        ariaLabel: `${sg.groupName} Ledgers`,
        emptyTitle: 'No ledgers inside this group',
        emptySubtitle: 'Press Esc to return to Balance Sheet.',
        onSelectRow: (row) => {
          activeLedgerId = row.ledgerId;
          activeMonthKey = null;
          drillLevel = 'LEDGER_MONTHLY';
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      printHost.innerHTML = renderBalanceSheetPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfTotal,
      });
      return;
    }

    // Drill Level 3: Ledger 12-Month Summary (Apr – Mar)
    if (drillLevel === 'LEDGER_MONTHLY' && activeLedgerId) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const bsLine = report.ledgersById.get(activeLedgerId);
      if (!ledgerRec) {
        drillLevel = 'BS_SUMMARY';
        renderWorkspace();
        return;
      }

      currentMonthlySummary = computeLedgerMonthlySummary({
        ledger: ledgerRec,
        groupName: bsLine?.groupName ?? 'Account',
        nature: bsLine?.nature ?? 'ASSETS',
        vouchers: loadedVouchers,
        fyKey: activeFyKey,
      });

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-bs-table-host></div>
          <div class="anke-tb-pinned-footer">
            <div><strong>12-Month Summary — ${escapeAnkeHtml(currentMonthlySummary.ledgerName)}</strong></div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Opening</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatAmountText(currentMonthlySummary.openingBalance))} ${currentMonthlySummary.openingSide}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Total Dr</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatAmountText(currentMonthlySummary.totalDebit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Total Cr</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatAmountText(currentMonthlySummary.totalCredit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Closing</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatAmountText(currentMonthlySummary.closingBalance))} ${currentMonthlySummary.closingSide}</span>
              </div>
            </div>
          </div>
        </div>
      `;

      const tableHost = bodyHost.querySelector('[data-bs-table-host]') as HTMLElement;
      const cols: AnkeVirtualColumn<AnkeTrialBalanceMonthRow>[] = [
        {
          key: 'monthLabel',
          label: 'Month (Apr – Mar)',
          align: 'left',
          renderCell: (row) =>
            `<span class="anke-tb-group-label">${escapeAnkeHtml(row.monthLabel)}</span><span class="anke-tb-subtext">(${row.voucherCount} vch)</span>`,
        },
        {
          key: 'debit',
          label: 'Debit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => (row.debit > 0 ? escapeAnkeHtml(formatAmountText(row.debit)) : ''),
        },
        {
          key: 'credit',
          label: 'Credit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => (row.credit > 0 ? escapeAnkeHtml(formatAmountText(row.credit)) : ''),
        },
        {
          key: 'closing',
          label: 'Closing Balance',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<strong>${escapeAnkeHtml(formatAmountText(row.closingBalance))} ${row.closingSide}</strong>`,
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkeTrialBalanceMonthRow>(tableHost, {
        items: currentMonthlySummary.months,
        columns: cols,
        rowHeight: 38,
        viewportHeight: 440,
        ariaLabel: `12-Month Summary for ${currentMonthlySummary.ledgerName}`,
        emptyTitle: 'No monthly transactions found',
        emptySubtitle: 'Press Esc to step back.',
        onSelectRow: (row) => {
          activeMonthKey = row.monthKey;
          drillLevel = 'LEDGER_VOUCHERS';
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      printHost.innerHTML = renderBalanceSheetPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfTotal,
      });
      return;
    }

    // Drill Level 4: Month Ledger Vouchers -> Voucher Alteration
    if (drillLevel === 'LEDGER_VOUCHERS' && activeLedgerId && activeMonthKey) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const bsLine = report.ledgersById.get(activeLedgerId);
      const monthInfo = currentMonthlySummary?.months.find((m) => m.monthKey === activeMonthKey);
      if (!ledgerRec || !monthInfo) {
        drillLevel = 'LEDGER_MONTHLY';
        renderWorkspace();
        return;
      }

      currentLedgerVouchers = computeLedgerMonthVouchers({
        ledger: ledgerRec,
        groupName: bsLine?.groupName ?? 'Account',
        nature: bsLine?.nature ?? 'ASSETS',
        ledgersById,
        vouchers: loadedVouchers,
        fromDate: monthInfo.fromDate,
        toDate: monthInfo.toDate,
        monthLabel: monthInfo.monthLabel,
        fyStart: report.fyStart,
      });

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-bs-table-host></div>
          <div class="anke-tb-pinned-footer">
            <div><strong>${escapeAnkeHtml(currentLedgerVouchers.ledgerName)} · ${escapeAnkeHtml(currentLedgerVouchers.monthLabel)}</strong></div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Debit</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatAmountText(currentLedgerVouchers.totalDebit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Credit</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatAmountText(currentLedgerVouchers.totalCredit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Closing</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatAmountText(currentLedgerVouchers.closingBalance))} ${currentLedgerVouchers.closingSide}</span>
              </div>
            </div>
          </div>
        </div>
      `;

      const tableHost = bodyHost.querySelector('[data-bs-table-host]') as HTMLElement;
      const cols: AnkeVirtualColumn<AnkeTrialBalanceLedgerVoucherRow>[] = [
        {
          key: 'date',
          label: 'Date',
          align: 'left',
          renderCell: (r) => escapeAnkeHtml(formatIsoToDisplayDate(r.date)),
        },
        {
          key: 'particulars',
          label: 'Particulars',
          align: 'left',
          renderCell: (r) => escapeAnkeHtml(r.particulars),
        },
        {
          key: 'voucherType',
          label: 'Vch Type',
          align: 'left',
          renderCell: (r) => escapeAnkeHtml(r.voucherType),
        },
        {
          key: 'voucherNo',
          label: 'Vch No.',
          align: 'left',
          renderCell: (r) => escapeAnkeHtml(r.voucherNo),
        },
        {
          key: 'debit',
          label: 'Debit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (r) => (r.debit > 0 ? escapeAnkeHtml(formatAmountText(r.debit)) : ''),
        },
        {
          key: 'credit',
          label: 'Credit (₹)',
          align: 'right',
          numeric: true,
          renderCell: (r) => (r.credit > 0 ? escapeAnkeHtml(formatAmountText(r.credit)) : ''),
        },
        {
          key: 'running',
          label: 'Running Balance',
          align: 'right',
          numeric: true,
          renderCell: (r) =>
            `<strong>${escapeAnkeHtml(formatAmountText(r.runningBalance))} ${r.runningSide}</strong>`,
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkeTrialBalanceLedgerVoucherRow>(tableHost, {
        items: currentLedgerVouchers.rows,
        columns: cols,
        rowHeight: 38,
        viewportHeight: 440,
        ariaLabel: `Vouchers for ${currentLedgerVouchers.ledgerName}`,
        emptyTitle: `No finalized vouchers in ${currentLedgerVouchers.monthLabel}`,
        emptySubtitle: 'Press Esc to return to 12-Month Summary.',
        onSelectRow: (row) => {
          if (options.onOpenVoucher) {
            options.onOpenVoucher(row.voucherId, row.voucherType);
          } else {
            showToast(`Selected ${row.voucherType} #${row.voucherNo}`, 'info', 2000);
          }
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      printHost.innerHTML = renderBalanceSheetPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfTotal,
      });
      return;
    }

    // Level 1: Comparative Balance Sheet View (Alt+C)
    if (activeComparison) {
      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-tier-banner">
            <span>Comparative Balance Sheet — ${escapeAnkeHtml(activeComparison.title)}</span>
            <button type="button" class="anke-tb-mode-btn" data-bs-action="exit-compare">Exit Comparison (Esc)</button>
          </div>
          <div class="anke-pl-table-scroll">
            <table class="anke-pl-vertical-table">
              <thead>
                <tr>
                  <th>Particulars</th>
                  <th class="is-num">${escapeAnkeHtml(activeComparison.baseLabel)} (₹)</th>
                  <th class="is-num">${escapeAnkeHtml(activeComparison.compareLabel)} (₹)</th>
                  <th class="is-num">Change (₹)</th>
                  <th class="is-num">Change (%)</th>
                </tr>
              </thead>
              <tbody>
                ${activeComparison.rows
                  .map((r) => {
                    if (r.kind === 'SECTION') {
                      return `<tr class="is-section-row"><td colspan="5">${escapeAnkeHtml(r.label)}</td></tr>`;
                    }
                    const cls = r.kind === 'TOTAL' ? 'is-summary-row' : '';
                    const dir = r.changeAmount > 0 ? '+' : r.changeAmount < 0 ? '-' : '';
                    const chgText =
                      Math.abs(r.changeAmount) < 0.005
                        ? '0.00'
                        : `${dir}${formatAmountText(r.changeAmount)}`;
                    return `<tr class="${cls}">
                      <td>${escapeAnkeHtml(r.label)}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.baseAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.compareAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(chgText)}</td>
                      <td class="is-num">${escapeAnkeHtml(formatPct(r.changePercent))}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      bodyHost.querySelector('[data-bs-action="exit-compare"]')?.addEventListener('click', () => {
        void applyComparisonMode('NONE');
      });

      printHost.innerHTML = renderBalanceSheetPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfTotal,
        comparison: activeComparison,
      });
      return;
    }

    // Level 1: Standard Balance Sheet (Horizontal T-Form or Vertical Schedule III)
    const built = buildSummaryNavRows(report);
    currentNavRows = built.allNav;
    if (activeNavIndex >= currentNavRows.length) {
      activeNavIndex = Math.max(0, currentNavRows.length - 1);
    }
    const navIdxMap = new Map(currentNavRows.map((r, i) => [r.rowKey, i]));

    if (layoutMode === 'VERTICAL_SCHEDULE_III') {
      const renderSchedRow = (r: BsNavigableRow): string => {
        const idx = navIdxMap.get(r.rowKey) ?? -1;
        const isActive = idx === activeNavIndex;
        const padLeft = 12 + r.indent * 18;
        const isBold = r.kind === 'HEAD' || r.kind === 'PL_LINK' || r.kind === 'OPENING_DIFF';
        const rowCls = [
          r.kind !== 'HEAD' ? 'is-clickable' : '',
          isActive ? 'is-active' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `
          <tr class="${rowCls}" data-bs-nav-idx="${idx}">
            <td style="padding-left:${padLeft}px;${isBold ? 'font-weight:700;' : ''}${r.isAlert ? 'color:var(--accent-maroon);' : ''}">
              ${escapeAnkeHtml(r.label)}
              ${r.note ? `<span class="anke-bs-duties-note">${escapeAnkeHtml(r.note)}</span>` : ''}
            </td>
            <td class="is-num" style="${isBold ? 'font-weight:700;' : ''}${r.isAlert ? 'color:var(--accent-maroon);' : ''}">${escapeAnkeHtml(formatSignedAmount(r.amount))}</td>
            ${showPercentOfTotal ? `<td class="is-num">${escapeAnkeHtml(formatPct(r.pct))}</td>` : ''}
          </tr>
        `;
      };

      const colSpan = showPercentOfTotal ? 3 : 2;
      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-table-scroll">
            <table class="anke-pl-vertical-table">
              <thead>
                <tr>
                  <th>Particulars (Schedule III Vertical Format)</th>
                  <th class="is-num">Amount (₹)</th>
                  ${showPercentOfTotal ? '<th class="is-num">% of Total</th>' : ''}
                </tr>
              </thead>
              <tbody>
                <tr class="is-section-row"><td colspan="${colSpan}">I. EQUITY AND LIABILITIES (Sources of Funds)</td></tr>
                ${built.liabRows.map(renderSchedRow).join('')}
                <tr class="is-summary-row">
                  <td><strong>TOTAL EQUITY AND LIABILITIES</strong></td>
                  <td class="is-num"><strong>₹${escapeAnkeHtml(formatAmountText(report.totalLiabilities))}</strong></td>
                  ${showPercentOfTotal ? '<td class="is-num"><strong>100.00%</strong></td>' : ''}
                </tr>
                <tr class="is-section-row"><td colspan="${colSpan}">II. ASSETS (Application of Funds)</td></tr>
                ${built.assetRows.map(renderSchedRow).join('')}
                <tr class="is-summary-row">
                  <td><strong>TOTAL ASSETS</strong></td>
                  <td class="is-num"><strong>₹${escapeAnkeHtml(formatAmountText(report.totalAssets))}</strong></td>
                  ${showPercentOfTotal ? '<td class="is-num"><strong>100.00%</strong></td>' : ''}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      // Horizontal T-Form (Sources of Funds Left | Application of Funds Right)
      const pctCls = showPercentOfTotal ? 'has-pct' : '';

      const renderPaneRows = (rows: BsNavigableRow[], minCount: number): string => {
        const html = rows.map((r) => {
          const idx = navIdxMap.get(r.rowKey) ?? -1;
          const isActive = idx === activeNavIndex;
          const padLeft = r.indent * 16;
          const classes = [
            'anke-pl-row',
            pctCls,
            r.kind === 'HEAD' ? 'is-group' : '',
            r.kind === 'LEDGER' ? 'is-ledger' : '',
            r.kind === 'PL_LINK' ? 'is-derived' : '',
            r.isAlert ? 'is-loss' : '',
            isActive ? 'is-active' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <div class="${classes}" data-bs-nav-idx="${idx}" role="row">
              <span style="padding-left:${padLeft}px;">
                ${escapeAnkeHtml(r.label)}
                ${r.note ? `<span class="anke-bs-duties-note">${escapeAnkeHtml(r.note)}</span>` : ''}
              </span>
              <span class="anke-pl-num">${escapeAnkeHtml(formatSignedAmount(r.amount))}</span>
              ${showPercentOfTotal ? `<span class="anke-pl-pct">${escapeAnkeHtml(formatPct(r.pct))}</span>` : ''}
            </div>
          `;
        });
        for (let i = rows.length; i < minCount; i += 1) {
          html.push(`<div class="anke-pl-row is-spacer ${pctCls}" aria-hidden="true"><span>&nbsp;</span><span></span>${showPercentOfTotal ? '<span></span>' : ''}</div>`);
        }
        return html.join('');
      };

      const maxRows = Math.max(built.liabRows.length, built.assetRows.length, 4);

      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-tform-grid">
            <div class="anke-pl-tform-pane is-debit">
              <div class="anke-pl-pane-head ${pctCls}">
                <span>Sources of Funds · Liabilities</span>
                <span class="anke-pl-num">Amount (₹)</span>
                ${showPercentOfTotal ? '<span class="anke-pl-num">% Total</span>' : ''}
              </div>
              ${renderPaneRows(built.liabRows, maxRows)}
            </div>
            <div class="anke-pl-tform-pane">
              <div class="anke-pl-pane-head ${pctCls}">
                <span>Application of Funds · Assets</span>
                <span class="anke-pl-num">Amount (₹)</span>
                ${showPercentOfTotal ? '<span class="anke-pl-num">% Total</span>' : ''}
              </div>
              ${renderPaneRows(built.assetRows, maxRows)}
            </div>
          </div>
          <div class="anke-tb-pinned-footer">
            <div>
              <strong>Balance Sheet Grand Total</strong>
              <span style="margin-left:10px;opacity:0.82;font-size:11.5px;">${report.isBalanced ? 'Balanced (Liabilities = Assets)' : `Difference: ₹${formatAmountText(fromPaise(report.differencePaise))}`}</span>
            </div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Total Liabilities</span>
                <span class="anke-tb-footer-metric-val ${report.isBalanced ? 'is-gold' : 'is-alert'}">₹${escapeAnkeHtml(formatAmountText(report.totalLiabilities))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Total Assets</span>
                <span class="anke-tb-footer-metric-val ${report.isBalanced ? 'is-gold' : 'is-alert'}">₹${escapeAnkeHtml(formatAmountText(report.totalAssets))}</span>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    bodyHost.querySelectorAll<HTMLElement>('[data-bs-nav-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.getAttribute('data-bs-nav-idx'));
        if (Number.isFinite(idx) && idx >= 0 && idx < currentNavRows.length) {
          activeNavIndex = idx;
          activateNavRow(currentNavRows[idx]);
        }
      });
    });

    printHost.innerHTML = renderBalanceSheetPrintSheetHtml({
      companyName,
      report,
      detailMode,
      showPercentOfTotal,
    });
  };

  // Global Balance Sheet Keyboard Bindings
  const onDocumentKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed || isComparisonDrawerOpen) return;
    const key = ev.key;

    if (ev.altKey && key === 'F1') {
      ev.preventDefault();
      detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
      showToast(
        detailMode === 'DETAILED'
          ? 'Switched to Detailed Balance Sheet (Alt+F1)'
          : 'Switched to Condensed Balance Sheet (Alt+F1)',
        'info',
        2000,
      );
      renderWorkspace();
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && key.toLowerCase() === 'h') {
      ev.preventDefault();
      comparisonMode = 'NONE';
      activeComparison = null;
      layoutMode =
        layoutMode === 'HORIZONTAL_T_FORM'
          ? 'VERTICAL_SCHEDULE_III'
          : 'HORIZONTAL_T_FORM';
      showToast(
        layoutMode === 'VERTICAL_SCHEDULE_III'
          ? 'Switched to Vertical Schedule III view (Ctrl+H)'
          : 'Switched to Horizontal T-Form view (Ctrl+H)',
        'info',
        2000,
      );
      renderWorkspace();
      return;
    }

    if (ev.altKey && key.toLowerCase() === 'c') {
      ev.preventDefault();
      openComparisonDrawer();
      return;
    }

    if (key === 'F12' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      showF12Bar = !showF12Bar;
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
      showDateBar = !showDateBar;
      renderWorkspace();
      return;
    }

    if (ev.altKey && key.toLowerCase() === 'e') {
      ev.preventDefault();
      doCsvExport();
      return;
    }

    if (
      drillLevel === 'BS_SUMMARY' &&
      comparisonMode === 'NONE' &&
      !showF12Bar &&
      !showDateBar &&
      currentNavRows.length > 0
    ) {
      if (key === 'ArrowDown') {
        ev.preventDefault();
        activeNavIndex = (activeNavIndex + 1) % currentNavRows.length;
        renderWorkspace();
        return;
      }
      if (key === 'ArrowUp') {
        ev.preventDefault();
        activeNavIndex =
          (activeNavIndex - 1 + currentNavRows.length) % currentNavRows.length;
        renderWorkspace();
        return;
      }
      if (key === 'Enter') {
        const activeRow = currentNavRows[activeNavIndex];
        if (activeRow) {
          ev.preventDefault();
          activateNavRow(activeRow);
        }
      }
    }
  };

  await loadVaultData();
  renderWorkspace();

  keyboardController = attachUniversalAnkeKeyboard(container, {
    screenName: 'Balance Sheet',
    companyId,
    isLeftDrawerOpen: () => isComparisonDrawerOpen,
    moveDrawerHighlight: (delta) =>
      Boolean(compareDrawerHandle?.moveHighlight(delta)),
    selectDrawerHighlight: () =>
      Boolean(compareDrawerHandle?.selectActive()),
    onEscape: () => handleStepBack(),
    onPrint: () => doPrint(),
    getCurrentIsoDate: () => activeAsOfDate,
    getFyStart: () => report?.fyStart ?? initialFy.fyStart,
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  return {
    refresh: async () => {
      await loadVaultData();
      renderWorkspace();
    },
    setLayoutMode: (mode) => {
      layoutMode = mode;
      renderWorkspace();
    },
    setDetailMode: (mode) => {
      detailMode = mode;
      renderWorkspace();
    },
    setComparisonMode: async (mode) => {
      await applyComparisonMode(mode);
    },
    setF12Options: (opts) => {
      if (typeof opts.showWorkingCapital === 'boolean') {
        showWorkingCapital = opts.showWorkingCapital;
      }
      if (typeof opts.showPercentOfTotal === 'boolean') {
        showPercentOfTotal = opts.showPercentOfTotal;
      }
      if (opts.manualClosingStockOverride !== undefined) {
        manualClosingStockOverride =
          opts.manualClosingStockOverride === null
            ? null
            : roundToPaise(opts.manualClosingStockOverride);
        computeCurrentReport();
      }
      renderWorkspace();
    },
    exportCsv: () => doCsvExport(),
    getReport: () => report,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      closeComparisonDrawer();
      clearAnkeMagicRailReportActions();
      activeTableHandle?.destroy();
      keyboardController?.destroy();
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
    },
  };
}
