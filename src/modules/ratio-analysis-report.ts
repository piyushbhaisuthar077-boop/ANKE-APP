/**
 * ============================================================================
 * ANKE CLOUD OS — FULL-WIDTH RATIO ANALYSIS & BUSINESS FINANCIAL HEALTH ENGINE
 * ============================================================================
 * Domain 8 (Part 2 — Final Module): Automated Financial Ratios, Working Capital
 * Cycle, Cash Conversion Cycle, Formula Component Drill-Down & Export Engine
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + 100% Full-Width Canvas +
 *                   Left-Overlay Category Filter Drawer (`left: 0; z-index: 40`)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold active row)
 *  - Rule 3 & 9   : Universal 4-way keyboard engine (↑/↓ row nav, Enter formula
 *                   breakdown & BS/P&L drill-down, Ctrl+F Left-Overlay Category
 *                   Filter Drawer, F2 date range, Alt+F2 FY switch, Alt+E CSV,
 *                   Ctrl+P A4 Print, Esc clean step-back)
 *  - Rule 18 & 19 : Virtual-scrolled ratio table + instant fuzzy filter drawer
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (`showToast`)
 *  - Rule 33      : Excludes PENDING_APPROVAL, Optional, Memorandum, Cancelled,
 *                   Deleted, unregularized PDC, and non-accounting vouchers via
 *                   live Balance Sheet & Profit & Loss linkage
 *  - Rule 39      : Exact 0.01 precision + strict division-by-zero `"N/A"`
 *                   guards (zero `NaN` or `Infinity` anywhere)
 *  - Rule 58      : Working Capital & Financial Health ratios with explicit
 *                   text labels (`Healthy`, `Watch`, `Critical`, `N/A`)
 *  - Rule 67 & 92 : AES-256 encrypted `.anke` vault partitions + O(1) lookups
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
  AnkeLedgerRecord,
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
import { AnkeAccountGroup, formatInrAmount } from './chart-of-accounts';
import { AnkeLedgerMasterRecord, loadAllLedgers } from './ledger-master';
import {
  AnkeStockValuationMethod,
  getStockValuationMethod,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeProfitAndLossReport,
  computeProfitAndLossReport,
} from './profit-and-loss-report';
import {
  AnkeBalanceSheetReport,
  computeBalanceSheetReport,
} from './balance-sheet-report';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkeRatioCategory =
  | 'LIQUIDITY'
  | 'PROFITABILITY'
  | 'SOLVENCY'
  | 'WORKING_CAPITAL';

export type AnkeRatioFilterCategory =
  | 'ALL'
  | AnkeRatioCategory
  | 'HEALTH_WARNINGS';

export type AnkeRatioHealthStatus = 'HEALTHY' | 'WATCH' | 'CRITICAL' | 'NA';

export type AnkeRatioUnit = 'RATIO' | 'PERCENT' | 'CURRENCY' | 'DAYS' | 'TIMES';

export type AnkeRatioComponentRole =
  | 'NUMERATOR'
  | 'DENOMINATOR'
  | 'ADDEND'
  | 'SUBTRAHEND';

export interface AnkeRatioComponentLink {
  role: AnkeRatioComponentRole;
  label: string;
  amount: number;
  displayValue: string;
  targetReport: 'BALANCE_SHEET' | 'PROFIT_AND_LOSS';
  groupId?: string;
  headKey?: string;
}

export interface AnkeFinancialRatioItem {
  id: string;
  category: AnkeRatioCategory;
  categoryLabel: string;
  name: string;
  formulaLabel: string;
  unit: AnkeRatioUnit;
  value: number | null;
  displayValue: string;
  benchmarkLabel: string;
  status: AnkeRatioHealthStatus;
  statusLabel: 'Healthy' | 'Watch' | 'Critical' | 'N/A';
  interpretation: string;
  components: AnkeRatioComponentLink[];
}

export interface AnkeRatioCoreFigures {
  currentAssets: number;
  currentLiabilities: number;
  closingStock: number;
  openingStock: number;
  averageInventory: number;
  quickAssets: number;
  netWorkingCapital: number;
  netSales: number;
  netPurchases: number;
  costOfGoodsSold: number;
  grossProfit: number;
  indirectExpenses: number;
  netProfit: number;
  capitalAccount: number;
  reservesAndSurplus: number;
  capitalAndReserves: number;
  ownersEquity: number;
  loansLiability: number;
  totalOutsideLiabilities: number;
  totalAssets: number;
  sundryDebtors: number;
  sundryCreditors: number;
  periodDays: number;
}

export interface AnkeCompanyFinancialRatiosReport {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  fromDate: string;
  toDate: string;
  periodDays: number;
  balanceSheetReport: AnkeBalanceSheetReport;
  profitAndLossReport: AnkeProfitAndLossReport;
  figures: AnkeRatioCoreFigures;
  ratios: AnkeFinancialRatioItem[];
  ratiosById: Map<string, AnkeFinancialRatioItem>;
  healthyCount: number;
  watchCount: number;
  criticalCount: number;
  naCount: number;
  cashConversionCycleDays: number | null;
  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export interface AnkeComputeFinancialRatiosInput {
  balanceSheetReport?: AnkeBalanceSheetReport;
  profitAndLossReport?: AnkeProfitAndLossReport;
  ledgers?: Array<AnkeLedgerMasterRecord | AnkeLedgerRecord>;
  groups?: AnkeAccountGroup[];
  vouchers?: AnkeVoucherRecord[];
  stockItems?: Array<AnkeStockItemRecord | Record<string, unknown>>;
  stockValuationMethod?: AnkeStockValuationMethod;
  manualClosingStockOverride?: number | null;
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
}

export interface AnkeRatioDrillDownPayload {
  ratioId: string;
  ratioName: string;
  component: AnkeRatioComponentLink;
  fyKey: string;
  fromDate: string;
  toDate: string;
}

export interface AnkeRatioAnalysisScreenOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
  initialCategory?: AnkeRatioFilterCategory;
  manualClosingStockOverride?: number | null;
  vault?: AnkeVaultEngine;
  onDrillDownToReport?: (payload: AnkeRatioDrillDownPayload) => void;
  onOpenBalanceSheet?: (context?: { groupId?: string; headKey?: string }) => void;
  onOpenProfitAndLoss?: (context?: { groupId?: string; headKey?: string }) => void;
  onEscape?: () => void;
}

export interface AnkeRatioAnalysisScreenHandle {
  refresh: () => Promise<void>;
  setCategoryFilter: (category: AnkeRatioFilterCategory) => void;
  openCategoryDrawer: () => void;
  setDateRange: (fromDate: string, toDate: string) => Promise<void>;
  switchFinancialYear: (fyKey: string) => Promise<void>;
  exportCsv: () => string;
  getReport: () => AnkeCompanyFinancialRatiosReport | null;
  destroy: () => void;
}

interface AnkeRatioFilterDrawerItem {
  id: AnkeRatioFilterCategory;
  name: string;
  subtitle: string;
  count: number;
}

// ============================================================================
// Pure Safe Math, Date & Formatting Helpers (Rule 39)
// ============================================================================

const CATEGORY_LABELS: Record<AnkeRatioCategory, string> = {
  LIQUIDITY: 'Liquidity',
  PROFITABILITY: 'Profitability',
  SOLVENCY: 'Solvency & Leverage',
  WORKING_CAPITAL: 'Working Capital & Turnover',
};

const FILTER_LABELS: Record<AnkeRatioFilterCategory, string> = {
  ALL: 'All Ratios',
  LIQUIDITY: 'Liquidity',
  PROFITABILITY: 'Profitability',
  SOLVENCY: 'Solvency',
  WORKING_CAPITAL: 'Working Capital & Turnover',
  HEALTH_WARNINGS: 'Health Warnings',
};

function sanitizeNumber(value: number | undefined | null): number {
  const n = Number(value);
  return Number.isFinite(n) ? roundToPaise(n) : 0;
}

/**
 * Safe division returning rounded 2-decimal number, or `null` when
 * denominator is `<= 0` or either operand is non-finite (never `NaN` or `Infinity`).
 */
export function safeDivideRatio(
  numerator: number,
  denominator: number,
  options?: { allowNegativeDenominator?: boolean; multiplier?: number }
): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    return null;
  }
  const allowNegative = Boolean(options?.allowNegativeDenominator);
  if (denominator === 0 || (!allowNegative && denominator < 0)) {
    return null;
  }
  const mult = options?.multiplier ?? 1;
  const raw = (numerator / denominator) * mult;
  if (!Number.isFinite(raw)) {
    return null;
  }
  return roundToPaise(raw);
}

/**
 * Computes inclusive calendar days between two ISO YYYY-MM-DD dates (min 1).
 */
export function computePeriodDays(fromDate: string, toDate: string): number {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((fromDate || '').trim());
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((toDate || '').trim());
  if (!startMatch || !endMatch) {
    return 365;
  }
  const startUtc = Date.UTC(
    Number(startMatch[1]),
    Number(startMatch[2]) - 1,
    Number(startMatch[3])
  );
  const endUtc = Date.UTC(
    Number(endMatch[1]),
    Number(endMatch[2]) - 1,
    Number(endMatch[3])
  );
  if (!Number.isFinite(startUtc) || !Number.isFinite(endUtc) || endUtc < startUtc) {
    return 365;
  }
  const diffDays = Math.floor((endUtc - startUtc) / 86_400_000) + 1;
  return Math.max(1, diffDays);
}

function formatRatioValue(value: number | null, unit: AnkeRatioUnit): string {
  if (value === null || !Number.isFinite(value)) {
    return 'N/A';
  }
  const rounded = roundToPaise(value);
  switch (unit) {
    case 'RATIO':
      return `${rounded.toFixed(2)} : 1`;
    case 'PERCENT':
      return `${rounded.toFixed(2)}%`;
    case 'CURRENCY': {
      const sign = rounded < 0 ? '-' : '';
      return `${sign}₹${formatInrAmount(Math.abs(rounded))}`;
    }
    case 'DAYS':
      return `${rounded.toFixed(2)} Days`;
    case 'TIMES':
      return `${rounded.toFixed(2)}x`;
    default:
      return rounded.toFixed(2);
  }
}

function formatInrSigned(amount: number): string {
  const clean = sanitizeNumber(amount);
  const sign = clean < 0 ? '-' : '';
  return `${sign}₹${formatInrAmount(Math.abs(clean))}`;
}

function getStatusLabel(status: AnkeRatioHealthStatus): 'Healthy' | 'Watch' | 'Critical' | 'N/A' {
  switch (status) {
    case 'HEALTHY':
      return 'Healthy';
    case 'WATCH':
      return 'Watch';
    case 'CRITICAL':
      return 'Critical';
    default:
      return 'N/A';
  }
}

function getStatusCssClass(status: AnkeRatioHealthStatus): string {
  switch (status) {
    case 'HEALTHY':
      return 'is-healthy';
    case 'WATCH':
      return 'is-watch';
    case 'CRITICAL':
      return 'is-critical';
    default:
      return 'is-na';
  }
}

function getComponentRoleLabel(role: AnkeRatioComponentRole): string {
  switch (role) {
    case 'NUMERATOR':
      return 'Numerator';
    case 'DENOMINATOR':
      return 'Denominator';
    case 'ADDEND':
      return 'Component (+)';
    case 'SUBTRAHEND':
      return 'Deduction (−)';
    default:
      return 'Component';
  }
}

/**
 * Extracts Sundry Debtors or Sundry Creditors total from Balance Sheet subgroups
 * with fallback to ledger-level matching if custom sub-group naming is used.
 */
function extractPartySubGroupTotal(
  bs: AnkeBalanceSheetReport,
  kind: 'DEBTOR' | 'CREDITOR'
): { amount: number; groupId: string; groupName: string } {
  const needle = kind === 'DEBTOR' ? 'debtor' : 'creditor';
  const expectedSide: 'ASSET' | 'LIABILITY' = kind === 'DEBTOR' ? 'ASSET' : 'LIABILITY';
  let totalPaise = 0;
  let matchedGroupId = kind === 'DEBTOR' ? 'sundry_debtors' : 'sundry_creditors';
  let matchedGroupName = kind === 'DEBTOR' ? 'Sundry Debtors' : 'Sundry Creditors';
  let foundSubGroup = false;

  for (const sg of bs.subGroupsById.values()) {
    const idLower = (sg.groupId || '').toLowerCase();
    const nameLower = (sg.groupName || '').toLowerCase();
    const isMatch =
      idLower.includes(needle) ||
      nameLower.includes(needle) ||
      (kind === 'DEBTOR' && (nameLower.includes('trade receivable') || nameLower.includes('accounts receivable'))) ||
      (kind === 'CREDITOR' && (nameLower.includes('trade payable') || nameLower.includes('accounts payable')));

    if (isMatch && sg.side === expectedSide) {
      totalPaise += sg.amountPaise;
      if (!foundSubGroup) {
        matchedGroupId = sg.groupId;
        matchedGroupName = sg.groupName;
        foundSubGroup = true;
      }
    }
  }

  return {
    amount: roundToPaise(totalPaise / 100),
    groupId: matchedGroupId,
    groupName: matchedGroupName,
  };
}

function getFyBounds(fyKey: string): { fyStart: string; fyEnd: string } {
  const normalized = normalizeFyKey(fyKey);
  const match = /^(\d{4})_(\d{2})$/.exec(normalized);
  if (match) {
    const startYear = Number(match[1]);
    return {
      fyStart: `${startYear}-04-01`,
      fyEnd: `${startYear + 1}-03-31`,
    };
  }
  const today = new Date().toISOString().slice(0, 10);
  const fy = resolveIndianFyFromIsoDate(today);
  return { fyStart: fy.fyStart, fyEnd: fy.fyEnd };
}

function getAdjacentFyKey(fyKey: string, deltaYears: number): string {
  const normalized = normalizeFyKey(fyKey);
  const match = /^(\d{4})_(\d{2})$/.exec(normalized);
  const baseYear = match ? Number(match[1]) : new Date().getFullYear();
  const nextStart = baseYear + deltaYears;
  const nextEndShort = String((nextStart + 1) % 100).padStart(2, '0');
  return `${nextStart}_${nextEndShort}`;
}

// ============================================================================
// Core Financial Ratios & Working Capital Cycle Engine (Rule 39, 58)
// ============================================================================

export function computeCompanyFinancialRatios(
  input: AnkeComputeFinancialRatiosInput
): AnkeCompanyFinancialRatiosReport {
  let bs = input.balanceSheetReport;
  let pl = input.profitAndLossReport;

  if (!bs) {
    const ledgers = input.ledgers ?? [];
    const groups = input.groups ?? [];
    const vouchers = input.vouchers ?? [];
    bs = computeBalanceSheetReport({
      ledgers,
      groups,
      vouchers,
      stockItems: input.stockItems,
      stockValuationMethod: input.stockValuationMethod,
      manualClosingStockOverride: input.manualClosingStockOverride,
      asOfDate: input.toDate,
      fyKey: input.fyKey,
    });
  }

  if (!pl) {
    if (input.fromDate || input.toDate) {
      const ledgers = input.ledgers ?? [];
      const groups = input.groups ?? [];
      const vouchers = input.vouchers ?? [];
      if (ledgers.length > 0 || vouchers.length > 0) {
        pl = computeProfitAndLossReport({
          ledgers,
          groups,
          vouchers,
          stockItems: input.stockItems,
          stockValuationMethod: input.stockValuationMethod,
          manualClosingStockOverride: input.manualClosingStockOverride,
          fyKey: input.fyKey ?? bs.fyKey,
          fromDate: input.fromDate ?? bs.fyStart,
          toDate: input.toDate ?? bs.asOfDate,
        });
      } else {
        pl = bs.linkedPlReport;
      }
    } else {
      pl = bs.linkedPlReport;
    }
  }

  const fromDate = input.fromDate ?? pl.fromDate ?? bs.fyStart;
  const toDate = input.toDate ?? pl.toDate ?? bs.asOfDate;
  const periodDays = computePeriodDays(fromDate, toDate);

  // Extract normalized exact-0.01 core figures from Balance Sheet & P&L
  const currentAssets = sanitizeNumber(bs.currentAssetsTotal);
  const currentLiabilities = sanitizeNumber(bs.currentLiabilitiesTotal);
  const closingStock = sanitizeNumber(bs.closingStockValue ?? pl.closingStock);
  const openingStock = sanitizeNumber(pl.openingStock);
  const averageInventory =
    openingStock > 0 && closingStock > 0
      ? roundToPaise((openingStock + closingStock) / 2)
      : openingStock > 0
        ? roundToPaise(openingStock / 2)
        : closingStock;
  const quickAssets = roundToPaise(currentAssets - closingStock);
  const netWorkingCapital = roundToPaise(currentAssets - currentLiabilities);

  const netSales = sanitizeNumber(pl.netSales);
  const netPurchases = sanitizeNumber(pl.netPurchases);
  const costOfGoodsSold = sanitizeNumber(pl.costOfGoodsSold);
  const grossProfit = sanitizeNumber(pl.grossProfitSigned);
  const indirectExpenses = sanitizeNumber(pl.indirectExpensesTotal);
  const netProfit = sanitizeNumber(pl.netProfitSigned);

  const capitalAccount = sanitizeNumber(bs.capitalAccountTotal);
  const reservesAndSurplus = sanitizeNumber(bs.reservesAndSurplusTotal);
  const capitalAndReserves = roundToPaise(capitalAccount + reservesAndSurplus);
  const ownersEquity = roundToPaise(
    capitalAccount + reservesAndSurplus + sanitizeNumber(bs.profitAndLossLink.totalPlBalance)
  );
  const loansLiability = sanitizeNumber(bs.loansLiabilityTotal);
  const totalOutsideLiabilities = roundToPaise(loansLiability + currentLiabilities);
  const totalAssets = sanitizeNumber(bs.totalAssets);

  const debtorsExtract = extractPartySubGroupTotal(bs, 'DEBTOR');
  const creditorsExtract = extractPartySubGroupTotal(bs, 'CREDITOR');
  const sundryDebtors = debtorsExtract.amount;
  const sundryCreditors = creditorsExtract.amount;

  const figures: AnkeRatioCoreFigures = {
    currentAssets,
    currentLiabilities,
    closingStock,
    openingStock,
    averageInventory,
    quickAssets,
    netWorkingCapital,
    netSales,
    netPurchases,
    costOfGoodsSold,
    grossProfit,
    indirectExpenses,
    netProfit,
    capitalAccount,
    reservesAndSurplus,
    capitalAndReserves,
    ownersEquity,
    loansLiability,
    totalOutsideLiabilities,
    totalAssets,
    sundryDebtors,
    sundryCreditors,
    periodDays,
  };

  // ==========================================================================
  // 1. LIQUIDITY RATIOS
  // ==========================================================================

  const currentRatioVal = safeDivideRatio(currentAssets, currentLiabilities);
  const currentRatioStatus: AnkeRatioHealthStatus =
    currentRatioVal === null
      ? 'NA'
      : currentRatioVal >= 1.5
        ? 'HEALTHY'
        : currentRatioVal >= 1.0
          ? 'WATCH'
          : 'CRITICAL';

  const quickRatioVal = safeDivideRatio(quickAssets, currentLiabilities);
  const quickRatioStatus: AnkeRatioHealthStatus =
    quickRatioVal === null
      ? 'NA'
      : quickRatioVal >= 1.0
        ? 'HEALTHY'
        : quickRatioVal >= 0.7
          ? 'WATCH'
          : 'CRITICAL';

  const nwcStatus: AnkeRatioHealthStatus =
    currentAssets === 0 && currentLiabilities === 0
      ? 'NA'
      : netWorkingCapital > 0
        ? 'HEALTHY'
        : netWorkingCapital === 0
          ? 'WATCH'
          : 'CRITICAL';

  // ==========================================================================
  // 2. PROFITABILITY RATIOS
  // ==========================================================================

  const grossProfitMarginVal = safeDivideRatio(grossProfit, netSales, { multiplier: 100 });
  const grossProfitMarginStatus: AnkeRatioHealthStatus =
    grossProfitMarginVal === null
      ? 'NA'
      : grossProfitMarginVal >= 20
        ? 'HEALTHY'
        : grossProfitMarginVal >= 10
          ? 'WATCH'
          : 'CRITICAL';

  const netProfitMarginVal = safeDivideRatio(netProfit, netSales, { multiplier: 100 });
  const netProfitMarginStatus: AnkeRatioHealthStatus =
    netProfitMarginVal === null
      ? 'NA'
      : netProfitMarginVal >= 10
        ? 'HEALTHY'
        : netProfitMarginVal > 0
          ? 'WATCH'
          : 'CRITICAL';

  const operatingExpenseRatioVal = safeDivideRatio(indirectExpenses, netSales, {
    multiplier: 100,
  });
  const operatingExpenseRatioStatus: AnkeRatioHealthStatus =
    operatingExpenseRatioVal === null
      ? 'NA'
      : operatingExpenseRatioVal <= 20
        ? 'HEALTHY'
        : operatingExpenseRatioVal <= 35
          ? 'WATCH'
          : 'CRITICAL';

  const roeDenominator = capitalAndReserves > 0 ? capitalAndReserves : ownersEquity;
  const roeVal = safeDivideRatio(netProfit, roeDenominator, { multiplier: 100 });
  const roeStatus: AnkeRatioHealthStatus =
    roeVal === null
      ? 'NA'
      : roeVal >= 15
        ? 'HEALTHY'
        : roeVal > 0
          ? 'WATCH'
          : 'CRITICAL';

  // ==========================================================================
  // 3. SOLVENCY & LEVERAGE RATIOS
  // ==========================================================================

  const debtToEquityVal = safeDivideRatio(totalOutsideLiabilities, ownersEquity);
  const debtToEquityStatus: AnkeRatioHealthStatus =
    debtToEquityVal === null
      ? 'NA'
      : debtToEquityVal <= 1.0
        ? 'HEALTHY'
        : debtToEquityVal <= 2.0
          ? 'WATCH'
          : 'CRITICAL';

  const proprietaryRatioVal = safeDivideRatio(ownersEquity, totalAssets, { multiplier: 100 });
  const proprietaryRatioStatus: AnkeRatioHealthStatus =
    proprietaryRatioVal === null
      ? 'NA'
      : proprietaryRatioVal >= 40
        ? 'HEALTHY'
        : proprietaryRatioVal >= 25
          ? 'WATCH'
          : 'CRITICAL';

  // ==========================================================================
  // 4. WORKING CAPITAL & EFFICIENCY TURNOVER
  // ==========================================================================

  const inventoryTurnoverVal = safeDivideRatio(costOfGoodsSold, averageInventory);
  const inventoryTurnoverStatus: AnkeRatioHealthStatus =
    inventoryTurnoverVal === null
      ? 'NA'
      : inventoryTurnoverVal >= 4
        ? 'HEALTHY'
        : inventoryTurnoverVal >= 2
          ? 'WATCH'
          : 'CRITICAL';

  const inventoryHoldingDaysVal =
    inventoryTurnoverVal !== null && inventoryTurnoverVal > 0
      ? safeDivideRatio(periodDays, inventoryTurnoverVal)
      : null;
  const inventoryHoldingDaysStatus: AnkeRatioHealthStatus =
    inventoryHoldingDaysVal === null
      ? 'NA'
      : inventoryHoldingDaysVal <= 60
        ? 'HEALTHY'
        : inventoryHoldingDaysVal <= 120
          ? 'WATCH'
          : 'CRITICAL';

  const debtorTurnoverVal = safeDivideRatio(netSales, sundryDebtors);
  const debtorTurnoverStatus: AnkeRatioHealthStatus =
    debtorTurnoverVal === null
      ? 'NA'
      : debtorTurnoverVal >= 6
        ? 'HEALTHY'
        : debtorTurnoverVal >= 3
          ? 'WATCH'
          : 'CRITICAL';

  const avgCollectionPeriodVal =
    debtorTurnoverVal !== null && debtorTurnoverVal > 0
      ? safeDivideRatio(periodDays, debtorTurnoverVal)
      : null;
  const avgCollectionPeriodStatus: AnkeRatioHealthStatus =
    avgCollectionPeriodVal === null
      ? 'NA'
      : avgCollectionPeriodVal <= 45
        ? 'HEALTHY'
        : avgCollectionPeriodVal <= 90
          ? 'WATCH'
          : 'CRITICAL';

  const creditorTurnoverVal = safeDivideRatio(netPurchases, sundryCreditors);
  const creditorTurnoverStatus: AnkeRatioHealthStatus =
    creditorTurnoverVal === null
      ? 'NA'
      : creditorTurnoverVal >= 4 && creditorTurnoverVal <= 12
        ? 'HEALTHY'
        : creditorTurnoverVal > 0
          ? 'WATCH'
          : 'CRITICAL';

  const avgPaymentPeriodVal =
    creditorTurnoverVal !== null && creditorTurnoverVal > 0
      ? safeDivideRatio(periodDays, creditorTurnoverVal)
      : null;
  const avgPaymentPeriodStatus: AnkeRatioHealthStatus =
    avgPaymentPeriodVal === null
      ? 'NA'
      : avgPaymentPeriodVal >= 30 && avgPaymentPeriodVal <= 90
        ? 'HEALTHY'
        : avgPaymentPeriodVal <= 120
          ? 'WATCH'
          : 'CRITICAL';

  // Cash Conversion Cycle = Inventory Holding Days + Avg Collection Period - Avg Payment Period
  const hasAnyCycleComponent =
    inventoryHoldingDaysVal !== null ||
    avgCollectionPeriodVal !== null ||
    avgPaymentPeriodVal !== null;
  const cashConversionCycleVal = hasAnyCycleComponent
    ? roundToPaise(
        (inventoryHoldingDaysVal ?? 0) +
          (avgCollectionPeriodVal ?? 0) -
          (avgPaymentPeriodVal ?? 0)
      )
    : null;
  const cashConversionCycleStatus: AnkeRatioHealthStatus =
    cashConversionCycleVal === null
      ? 'NA'
      : cashConversionCycleVal <= 60
        ? 'HEALTHY'
        : cashConversionCycleVal <= 120
          ? 'WATCH'
          : 'CRITICAL';

  // Assemble structured ratio rows with drill-down component links
  const ratios: AnkeFinancialRatioItem[] = [
    // --- LIQUIDITY ---
    {
      id: 'current_ratio',
      category: 'LIQUIDITY',
      categoryLabel: CATEGORY_LABELS.LIQUIDITY,
      name: 'Current Ratio',
      formulaLabel: 'Current Assets ÷ Current Liabilities',
      unit: 'RATIO',
      value: currentRatioVal,
      displayValue: formatRatioValue(currentRatioVal, 'RATIO'),
      benchmarkLabel: '>= 1.50 : 1',
      status: currentRatioStatus,
      statusLabel: getStatusLabel(currentRatioStatus),
      interpretation:
        currentRatioVal === null
          ? 'Insufficient Current Liabilities data to compute liquidity coverage.'
          : currentRatioStatus === 'HEALTHY'
            ? 'Strong short-term solvency; current assets comfortably cover near-term dues.'
            : currentRatioStatus === 'WATCH'
              ? 'Adequate coverage, though liquidity cushion is below the 1.50 : 1 benchmark.'
              : 'Short-term obligations exceed current assets; immediate working capital review advised.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Current Assets',
          amount: currentAssets,
          displayValue: formatInrSigned(currentAssets),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'DENOMINATOR',
          label: 'Current Liabilities',
          amount: currentLiabilities,
          displayValue: formatInrSigned(currentLiabilities),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },
    {
      id: 'quick_ratio',
      category: 'LIQUIDITY',
      categoryLabel: CATEGORY_LABELS.LIQUIDITY,
      name: 'Quick / Acid-Test Ratio',
      formulaLabel: '(Current Assets − Closing Stock) ÷ Current Liabilities',
      unit: 'RATIO',
      value: quickRatioVal,
      displayValue: formatRatioValue(quickRatioVal, 'RATIO'),
      benchmarkLabel: '>= 1.00 : 1',
      status: quickRatioStatus,
      statusLabel: getStatusLabel(quickRatioStatus),
      interpretation:
        quickRatioVal === null
          ? 'No Current Liabilities recorded for immediate liquidity testing.'
          : quickRatioStatus === 'HEALTHY'
            ? 'Liquid assets excluding inventory fully cover immediate liabilities.'
            : quickRatioStatus === 'WATCH'
              ? 'Moderate quick liquidity; partially reliant on stock liquidation to settle dues.'
              : 'Immediate cash and receivables fall short of short-term obligations.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Quick Assets (Current Assets − Closing Stock)',
          amount: quickAssets,
          displayValue: formatInrSigned(quickAssets),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'SUBTRAHEND',
          label: 'Closing Stock (Excluded Inventory)',
          amount: closingStock,
          displayValue: formatInrSigned(closingStock),
          targetReport: 'BALANCE_SHEET',
          groupId: 'closing_stock',
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'DENOMINATOR',
          label: 'Current Liabilities',
          amount: currentLiabilities,
          displayValue: formatInrSigned(currentLiabilities),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },
    {
      id: 'net_working_capital',
      category: 'LIQUIDITY',
      categoryLabel: CATEGORY_LABELS.LIQUIDITY,
      name: 'Net Working Capital',
      formulaLabel: 'Current Assets − Current Liabilities',
      unit: 'CURRENCY',
      value: currentAssets === 0 && currentLiabilities === 0 ? null : netWorkingCapital,
      displayValue:
        currentAssets === 0 && currentLiabilities === 0
          ? 'N/A'
          : formatRatioValue(netWorkingCapital, 'CURRENCY'),
      benchmarkLabel: '> ₹0.00 Positive',
      status: nwcStatus,
      statusLabel: getStatusLabel(nwcStatus),
      interpretation:
        nwcStatus === 'NA'
          ? 'No current assets or liabilities posted for the selected period.'
          : netWorkingCapital > 0
            ? 'Positive operating buffer available to fund day-to-day business operations.'
            : 'Negative working capital indicates short-term funding pressure.',
      components: [
        {
          role: 'ADDEND',
          label: 'Current Assets',
          amount: currentAssets,
          displayValue: formatInrSigned(currentAssets),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'SUBTRAHEND',
          label: 'Current Liabilities',
          amount: currentLiabilities,
          displayValue: formatInrSigned(currentLiabilities),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },

    // --- PROFITABILITY ---
    {
      id: 'gross_profit_margin',
      category: 'PROFITABILITY',
      categoryLabel: CATEGORY_LABELS.PROFITABILITY,
      name: 'Gross Profit Margin (%)',
      formulaLabel: '(Gross Profit ÷ Net Sales) × 100',
      unit: 'PERCENT',
      value: grossProfitMarginVal,
      displayValue: formatRatioValue(grossProfitMarginVal, 'PERCENT'),
      benchmarkLabel: '>= 20.00%',
      status: grossProfitMarginStatus,
      statusLabel: getStatusLabel(grossProfitMarginStatus),
      interpretation:
        grossProfitMarginVal === null
          ? 'No Net Sales recorded in this period to measure gross trading margin.'
          : grossProfitMarginStatus === 'HEALTHY'
            ? 'Healthy core trading margin after accounting for direct procurement and production costs.'
            : grossProfitMarginStatus === 'WATCH'
              ? 'Moderate trading spread; review pricing discipline and landed purchase costs.'
              : 'Low or negative gross margin; direct costs are eroding top-line realizations.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Gross Profit (Trading A/c)',
          amount: grossProfit,
          displayValue: formatInrSigned(grossProfit),
          targetReport: 'PROFIT_AND_LOSS',
          headKey: 'TRADING_ACCOUNT',
        },
        {
          role: 'DENOMINATOR',
          label: 'Net Sales (Sales less Credit Notes)',
          amount: netSales,
          displayValue: formatInrSigned(netSales),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'sales_accounts',
          headKey: 'SALES',
        },
      ],
    },
    {
      id: 'net_profit_margin',
      category: 'PROFITABILITY',
      categoryLabel: CATEGORY_LABELS.PROFITABILITY,
      name: 'Net Profit Margin (%)',
      formulaLabel: '(Net Profit ÷ Net Sales) × 100',
      unit: 'PERCENT',
      value: netProfitMarginVal,
      displayValue: formatRatioValue(netProfitMarginVal, 'PERCENT'),
      benchmarkLabel: '>= 10.00%',
      status: netProfitMarginStatus,
      statusLabel: getStatusLabel(netProfitMarginStatus),
      interpretation:
        netProfitMarginVal === null
          ? 'No Net Sales recorded in this period to measure bottom-line retention.'
          : netProfitMarginStatus === 'HEALTHY'
            ? 'Strong bottom-line profitability retained after all operating overheads.'
            : netProfitMarginStatus === 'WATCH'
              ? 'Profitable operations, though overhead efficiency can lift net margins.'
              : 'Net loss recorded for the period; review both pricing and fixed expenses.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Net Profit / (Loss)',
          amount: netProfit,
          displayValue: formatInrSigned(netProfit),
          targetReport: 'PROFIT_AND_LOSS',
          headKey: 'NET_PROFIT',
        },
        {
          role: 'DENOMINATOR',
          label: 'Net Sales',
          amount: netSales,
          displayValue: formatInrSigned(netSales),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'sales_accounts',
          headKey: 'SALES',
        },
      ],
    },
    {
      id: 'operating_expense_ratio',
      category: 'PROFITABILITY',
      categoryLabel: CATEGORY_LABELS.PROFITABILITY,
      name: 'Operating Expense Ratio (%)',
      formulaLabel: '(Indirect Expenses ÷ Net Sales) × 100',
      unit: 'PERCENT',
      value: operatingExpenseRatioVal,
      displayValue: formatRatioValue(operatingExpenseRatioVal, 'PERCENT'),
      benchmarkLabel: '<= 20.00%',
      status: operatingExpenseRatioStatus,
      statusLabel: getStatusLabel(operatingExpenseRatioStatus),
      interpretation:
        operatingExpenseRatioVal === null
          ? 'No Net Sales recorded to benchmark indirect operating overhead share.'
          : operatingExpenseRatioStatus === 'HEALTHY'
            ? 'Disciplined overhead control relative to net revenue.'
            : operatingExpenseRatioStatus === 'WATCH'
              ? 'Elevated indirect expenses; monitor administrative and selling costs.'
              : 'High overhead burden consuming a large portion of sales revenue.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Indirect Expenses',
          amount: indirectExpenses,
          displayValue: formatInrSigned(indirectExpenses),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'indirect_expenses',
          headKey: 'INDIRECT_EXPENSES',
        },
        {
          role: 'DENOMINATOR',
          label: 'Net Sales',
          amount: netSales,
          displayValue: formatInrSigned(netSales),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'sales_accounts',
          headKey: 'SALES',
        },
      ],
    },
    {
      id: 'return_on_equity',
      category: 'PROFITABILITY',
      categoryLabel: CATEGORY_LABELS.PROFITABILITY,
      name: "Return on Owner's Equity (ROE %)",
      formulaLabel: '(Net Profit ÷ (Capital Account + Reserves & Surplus)) × 100',
      unit: 'PERCENT',
      value: roeVal,
      displayValue: formatRatioValue(roeVal, 'PERCENT'),
      benchmarkLabel: '>= 15.00%',
      status: roeStatus,
      statusLabel: getStatusLabel(roeStatus),
      interpretation:
        roeVal === null
          ? 'Positive Capital & Reserves base is required to evaluate Return on Equity.'
          : roeStatus === 'HEALTHY'
            ? 'Strong return generated on proprietor and shareholder funds.'
            : roeStatus === 'WATCH'
              ? 'Positive return on equity; room to improve asset and margin productivity.'
              : 'Negative return on invested equity during the selected period.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Net Profit / (Loss)',
          amount: netProfit,
          displayValue: formatInrSigned(netProfit),
          targetReport: 'PROFIT_AND_LOSS',
          headKey: 'NET_PROFIT',
        },
        {
          role: 'DENOMINATOR',
          label:
            capitalAndReserves > 0
              ? 'Capital Account + Reserves & Surplus'
              : "Owner's Equity (Net Worth)",
          amount: roeDenominator,
          displayValue: formatInrSigned(roeDenominator),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CAPITAL_ACCOUNT',
        },
      ],
    },

    // --- SOLVENCY & LEVERAGE ---
    {
      id: 'debt_to_equity',
      category: 'SOLVENCY',
      categoryLabel: CATEGORY_LABELS.SOLVENCY,
      name: 'Debt-to-Equity Ratio',
      formulaLabel: "Total Outside Liabilities ÷ Owner's Equity",
      unit: 'RATIO',
      value: debtToEquityVal,
      displayValue: formatRatioValue(debtToEquityVal, 'RATIO'),
      benchmarkLabel: '<= 1.00 : 1',
      status: debtToEquityStatus,
      statusLabel: getStatusLabel(debtToEquityStatus),
      interpretation:
        debtToEquityVal === null
          ? "Positive Owner's Equity is required to calculate financial leverage."
          : debtToEquityStatus === 'HEALTHY'
            ? 'Conservative capital structure with low dependence on external debt.'
            : debtToEquityStatus === 'WATCH'
              ? 'Moderate leverage; ensure debt servicing aligns with operating cash flow.'
              : 'High external liabilities relative to equity; solvency risk warrants attention.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Total Outside Liabilities (Loans + Current Liabilities)',
          amount: totalOutsideLiabilities,
          displayValue: formatInrSigned(totalOutsideLiabilities),
          targetReport: 'BALANCE_SHEET',
          headKey: 'LOANS_LIABILITY',
        },
        {
          role: 'DENOMINATOR',
          label: "Owner's Equity (Capital + Reserves + Retained P&L)",
          amount: ownersEquity,
          displayValue: formatInrSigned(ownersEquity),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CAPITAL_ACCOUNT',
        },
      ],
    },
    {
      id: 'proprietary_ratio',
      category: 'SOLVENCY',
      categoryLabel: CATEGORY_LABELS.SOLVENCY,
      name: 'Proprietary / Equity Ratio (%)',
      formulaLabel: "(Owner's Equity ÷ Total Assets) × 100",
      unit: 'PERCENT',
      value: proprietaryRatioVal,
      displayValue: formatRatioValue(proprietaryRatioVal, 'PERCENT'),
      benchmarkLabel: '>= 40.00%',
      status: proprietaryRatioStatus,
      statusLabel: getStatusLabel(proprietaryRatioStatus),
      interpretation:
        proprietaryRatioVal === null
          ? 'No Total Assets recorded on the Balance Sheet for solvency measurement.'
          : proprietaryRatioStatus === 'HEALTHY'
            ? 'Solid equity cushion financing a healthy share of total business assets.'
            : proprietaryRatioStatus === 'WATCH'
              ? 'Balanced asset funding; monitor incremental borrowing levels.'
              : 'Assets are predominantly financed by external creditors and borrowings.',
      components: [
        {
          role: 'NUMERATOR',
          label: "Owner's Equity",
          amount: ownersEquity,
          displayValue: formatInrSigned(ownersEquity),
          targetReport: 'BALANCE_SHEET',
          headKey: 'CAPITAL_ACCOUNT',
        },
        {
          role: 'DENOMINATOR',
          label: 'Total Assets',
          amount: totalAssets,
          displayValue: formatInrSigned(totalAssets),
          targetReport: 'BALANCE_SHEET',
          headKey: 'FIXED_ASSETS',
        },
      ],
    },

    // --- WORKING CAPITAL & EFFICIENCY TURNOVER ---
    {
      id: 'inventory_turnover',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Inventory Turnover Ratio',
      formulaLabel: 'Cost of Goods Sold ÷ Average Inventory',
      unit: 'TIMES',
      value: inventoryTurnoverVal,
      displayValue: formatRatioValue(inventoryTurnoverVal, 'TIMES'),
      benchmarkLabel: '>= 4.00x',
      status: inventoryTurnoverStatus,
      statusLabel: getStatusLabel(inventoryTurnoverStatus),
      interpretation:
        inventoryTurnoverVal === null
          ? 'No inventory balance present to evaluate stock velocity.'
          : inventoryTurnoverStatus === 'HEALTHY'
            ? 'Fast-moving stock cycle converting inventory into sales efficiently.'
            : inventoryTurnoverStatus === 'WATCH'
              ? 'Moderate inventory movement; inspect slow-moving SKUs and reorder points.'
              : 'Sluggish stock turnover; capital may be locked in excess or aged inventory.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Cost of Goods Sold (COGS)',
          amount: costOfGoodsSold,
          displayValue: formatInrSigned(costOfGoodsSold),
          targetReport: 'PROFIT_AND_LOSS',
          headKey: 'TRADING_ACCOUNT',
        },
        {
          role: 'DENOMINATOR',
          label: 'Average Inventory ((Opening + Closing) ÷ 2)',
          amount: averageInventory,
          displayValue: formatInrSigned(averageInventory),
          targetReport: 'BALANCE_SHEET',
          groupId: 'closing_stock',
          headKey: 'CURRENT_ASSETS',
        },
      ],
    },
    {
      id: 'inventory_holding_days',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Inventory Holding Days (DIO)',
      formulaLabel: `${periodDays} Days ÷ Inventory Turnover Ratio`,
      unit: 'DAYS',
      value: inventoryHoldingDaysVal,
      displayValue: formatRatioValue(inventoryHoldingDaysVal, 'DAYS'),
      benchmarkLabel: '<= 60.00 Days',
      status: inventoryHoldingDaysStatus,
      statusLabel: getStatusLabel(inventoryHoldingDaysStatus),
      interpretation:
        inventoryHoldingDaysVal === null
          ? 'Requires positive Inventory Turnover to compute average days in stock.'
          : inventoryHoldingDaysStatus === 'HEALTHY'
            ? 'Lean inventory holding duration minimizing storage and obsolescence risk.'
            : inventoryHoldingDaysStatus === 'WATCH'
              ? 'Extended stock holding window; review replenishment frequency.'
              : 'Inventory sits unsold for over 120 days; liquidate slow stock to free cash.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Reporting Period Length (Days)',
          amount: periodDays,
          displayValue: `${periodDays} Days`,
          targetReport: 'PROFIT_AND_LOSS',
          headKey: 'TRADING_ACCOUNT',
        },
        {
          role: 'DENOMINATOR',
          label: 'Inventory Turnover Ratio',
          amount: inventoryTurnoverVal ?? 0,
          displayValue: formatRatioValue(inventoryTurnoverVal, 'TIMES'),
          targetReport: 'BALANCE_SHEET',
          groupId: 'closing_stock',
          headKey: 'CURRENT_ASSETS',
        },
      ],
    },
    {
      id: 'debtor_turnover',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Debtor Turnover Ratio',
      formulaLabel: 'Net Sales ÷ Sundry Debtors',
      unit: 'TIMES',
      value: debtorTurnoverVal,
      displayValue: formatRatioValue(debtorTurnoverVal, 'TIMES'),
      benchmarkLabel: '>= 6.00x',
      status: debtorTurnoverStatus,
      statusLabel: getStatusLabel(debtorTurnoverStatus),
      interpretation:
        debtorTurnoverVal === null
          ? 'No closing Sundry Debtors balance recorded to compute receivable velocity.'
          : debtorTurnoverStatus === 'HEALTHY'
            ? 'Prompt customer collections keeping receivables turning efficiently.'
            : debtorTurnoverStatus === 'WATCH'
              ? 'Moderate collection speed; monitor overdue customer bill ageing.'
              : 'Slow debtor realization; tighten credit limits and follow up on receivables.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Net Sales',
          amount: netSales,
          displayValue: formatInrSigned(netSales),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'sales_accounts',
          headKey: 'SALES',
        },
        {
          role: 'DENOMINATOR',
          label: debtorsExtract.groupName,
          amount: sundryDebtors,
          displayValue: formatInrSigned(sundryDebtors),
          targetReport: 'BALANCE_SHEET',
          groupId: debtorsExtract.groupId,
          headKey: 'CURRENT_ASSETS',
        },
      ],
    },
    {
      id: 'average_collection_period',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Average Collection Period (DSO)',
      formulaLabel: `${periodDays} Days ÷ Debtor Turnover Ratio`,
      unit: 'DAYS',
      value: avgCollectionPeriodVal,
      displayValue: formatRatioValue(avgCollectionPeriodVal, 'DAYS'),
      benchmarkLabel: '<= 45.00 Days',
      status: avgCollectionPeriodStatus,
      statusLabel: getStatusLabel(avgCollectionPeriodStatus),
      interpretation:
        avgCollectionPeriodVal === null
          ? 'Requires positive Debtor Turnover to compute average customer collection days.'
          : avgCollectionPeriodStatus === 'HEALTHY'
            ? 'Receivables convert to cash quickly within standard credit terms.'
            : avgCollectionPeriodStatus === 'WATCH'
              ? 'Customer credit period stretches past 45 days; track ageing buckets.'
              : 'Long collection cycle exceeding 90 days increases bad-debt and liquidity risk.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Reporting Period Length (Days)',
          amount: periodDays,
          displayValue: `${periodDays} Days`,
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'sales_accounts',
          headKey: 'SALES',
        },
        {
          role: 'DENOMINATOR',
          label: 'Debtor Turnover Ratio',
          amount: debtorTurnoverVal ?? 0,
          displayValue: formatRatioValue(debtorTurnoverVal, 'TIMES'),
          targetReport: 'BALANCE_SHEET',
          groupId: debtorsExtract.groupId,
          headKey: 'CURRENT_ASSETS',
        },
      ],
    },
    {
      id: 'creditor_turnover',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Creditor Turnover Ratio',
      formulaLabel: 'Net Purchases ÷ Sundry Creditors',
      unit: 'TIMES',
      value: creditorTurnoverVal,
      displayValue: formatRatioValue(creditorTurnoverVal, 'TIMES'),
      benchmarkLabel: '4.00x – 12.00x',
      status: creditorTurnoverStatus,
      statusLabel: getStatusLabel(creditorTurnoverStatus),
      interpretation:
        creditorTurnoverVal === null
          ? 'No closing Sundry Creditors balance recorded to measure vendor settlement velocity.'
          : creditorTurnoverStatus === 'HEALTHY'
            ? 'Well-paced vendor settlements balancing supplier goodwill and cash retention.'
            : 'Review supplier credit utilization and payment timing for cash optimization.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Net Purchases (Purchases less Debit Notes)',
          amount: netPurchases,
          displayValue: formatInrSigned(netPurchases),
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'purchase_accounts',
          headKey: 'PURCHASES',
        },
        {
          role: 'DENOMINATOR',
          label: creditorsExtract.groupName,
          amount: sundryCreditors,
          displayValue: formatInrSigned(sundryCreditors),
          targetReport: 'BALANCE_SHEET',
          groupId: creditorsExtract.groupId,
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },
    {
      id: 'average_payment_period',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Average Payment Period (DPO)',
      formulaLabel: `${periodDays} Days ÷ Creditor Turnover Ratio`,
      unit: 'DAYS',
      value: avgPaymentPeriodVal,
      displayValue: formatRatioValue(avgPaymentPeriodVal, 'DAYS'),
      benchmarkLabel: '30.00 – 90.00 Days',
      status: avgPaymentPeriodStatus,
      statusLabel: getStatusLabel(avgPaymentPeriodStatus),
      interpretation:
        avgPaymentPeriodVal === null
          ? 'Requires positive Creditor Turnover to compute average vendor payment days.'
          : avgPaymentPeriodStatus === 'HEALTHY'
            ? 'Optimal trade credit usage supporting working capital without overdue delays.'
            : avgPaymentPeriodStatus === 'WATCH'
              ? 'Either settling faster than 30 days or extending past 90 days; check MSME 45-day terms.'
              : 'Payables stretched beyond 120 days; verify MSME statutory interest exposure.',
      components: [
        {
          role: 'NUMERATOR',
          label: 'Reporting Period Length (Days)',
          amount: periodDays,
          displayValue: `${periodDays} Days`,
          targetReport: 'PROFIT_AND_LOSS',
          groupId: 'purchase_accounts',
          headKey: 'PURCHASES',
        },
        {
          role: 'DENOMINATOR',
          label: 'Creditor Turnover Ratio',
          amount: creditorTurnoverVal ?? 0,
          displayValue: formatRatioValue(creditorTurnoverVal, 'TIMES'),
          targetReport: 'BALANCE_SHEET',
          groupId: creditorsExtract.groupId,
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },
    {
      id: 'cash_conversion_cycle',
      category: 'WORKING_CAPITAL',
      categoryLabel: CATEGORY_LABELS.WORKING_CAPITAL,
      name: 'Cash Conversion Cycle (CCC)',
      formulaLabel: 'Inventory Holding Days + Avg Collection Period − Avg Payment Period',
      unit: 'DAYS',
      value: cashConversionCycleVal,
      displayValue: formatRatioValue(cashConversionCycleVal, 'DAYS'),
      benchmarkLabel: '<= 60.00 Days',
      status: cashConversionCycleStatus,
      statusLabel: getStatusLabel(cashConversionCycleStatus),
      interpretation:
        cashConversionCycleVal === null
          ? 'Turnover components not yet available to measure the operating cash cycle.'
          : cashConversionCycleStatus === 'HEALTHY'
            ? 'Efficient working capital cycle turning inventory and sales rapidly back into cash.'
            : cashConversionCycleStatus === 'WATCH'
              ? 'Moderate cash lock-up window; optimize stock holding or receivable collection.'
              : 'Long cash conversion cycle (> 120 days) places heavy demand on working capital finance.',
      components: [
        {
          role: 'ADDEND',
          label: 'Inventory Holding Days (DIO)',
          amount: inventoryHoldingDaysVal ?? 0,
          displayValue: formatRatioValue(inventoryHoldingDaysVal, 'DAYS'),
          targetReport: 'BALANCE_SHEET',
          groupId: 'closing_stock',
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'ADDEND',
          label: 'Average Collection Period (DSO)',
          amount: avgCollectionPeriodVal ?? 0,
          displayValue: formatRatioValue(avgCollectionPeriodVal, 'DAYS'),
          targetReport: 'BALANCE_SHEET',
          groupId: debtorsExtract.groupId,
          headKey: 'CURRENT_ASSETS',
        },
        {
          role: 'SUBTRAHEND',
          label: 'Average Payment Period (DPO)',
          amount: avgPaymentPeriodVal ?? 0,
          displayValue: formatRatioValue(avgPaymentPeriodVal, 'DAYS'),
          targetReport: 'BALANCE_SHEET',
          groupId: creditorsExtract.groupId,
          headKey: 'CURRENT_LIABILITIES',
        },
      ],
    },
  ];

  const ratiosById = new Map<string, AnkeFinancialRatioItem>();
  let healthyCount = 0;
  let watchCount = 0;
  let criticalCount = 0;
  let naCount = 0;

  for (const r of ratios) {
    ratiosById.set(r.id, r);
    if (r.status === 'HEALTHY') healthyCount += 1;
    else if (r.status === 'WATCH') watchCount += 1;
    else if (r.status === 'CRITICAL') criticalCount += 1;
    else naCount += 1;
  }

  return {
    fyKey: bs.fyKey,
    fyStart: bs.fyStart,
    fyEnd: bs.fyEnd,
    fromDate,
    toDate,
    periodDays,
    balanceSheetReport: bs,
    profitAndLossReport: pl,
    figures,
    ratios,
    ratiosById,
    healthyCount,
    watchCount,
    criticalCount,
    naCount,
    cashConversionCycleDays: cashConversionCycleVal,
    eligibleVoucherCount: bs.eligibleVoucherCount,
    excludedVoucherCount: bs.excludedVoucherCount,
  };
}

export function filterRatiosByCategory(
  ratios: AnkeFinancialRatioItem[],
  category: AnkeRatioFilterCategory
): AnkeFinancialRatioItem[] {
  if (category === 'ALL') {
    return ratios.slice();
  }
  if (category === 'HEALTH_WARNINGS') {
    return ratios.filter((r) => r.status === 'WATCH' || r.status === 'CRITICAL');
  }
  return ratios.filter((r) => r.category === category);
}

// ============================================================================
// CSV Export (Rule 91 Sanitized) & A4 Print Sheet Renderer
// ============================================================================

export function exportRatioAnalysisToCsv(params: {
  companyName: string;
  report: AnkeCompanyFinancialRatiosReport;
  ratios?: AnkeFinancialRatioItem[];
  activeCategory?: AnkeRatioFilterCategory;
}): string {
  const { companyName, report } = params;
  const activeCategory = params.activeCategory ?? 'ALL';
  const rowsToExport = params.ratios ?? filterRatiosByCategory(report.ratios, activeCategory);

  const lines: string[] = [];
  const pushRow = (cells: Array<string | number | null | undefined>) => {
    lines.push(cells.map((c) => sanitizeCsvCell(c)).join(','));
  };

  pushRow(['Anke Cloud OS — Ratio Analysis & Business Financial Health Report']);
  pushRow(['Company', companyName]);
  pushRow(['Financial Year', `FY ${report.fyKey.replace('_', '-')}`]);
  pushRow(['Period', `${report.fromDate} to ${report.toDate} (${report.periodDays} Days)`]);
  pushRow(['Filter Category', FILTER_LABELS[activeCategory]]);
  pushRow([
    'Health Summary',
    `Healthy: ${report.healthyCount} | Watch: ${report.watchCount} | Critical: ${report.criticalCount} | N/A: ${report.naCount}`,
  ]);
  pushRow([]);
  pushRow([
    'Category',
    'Financial Ratio',
    'Formula',
    'Computed Value',
    'Benchmark',
    'Health Status',
    'Component Breakdown',
    'Interpretation',
  ]);

  for (const r of rowsToExport) {
    const compText = r.components
      .map((c) => `${c.label}: ${c.displayValue}`)
      .join(' | ');
    pushRow([
      r.categoryLabel,
      r.name,
      r.formulaLabel,
      r.displayValue,
      r.benchmarkLabel,
      r.statusLabel,
      compText,
      r.interpretation,
    ]);
  }

  return lines.join('\r\n');
}

export function renderRatioAnalysisPrintSheetHtml(params: {
  companyName: string;
  report: AnkeCompanyFinancialRatiosReport;
  ratios?: AnkeFinancialRatioItem[];
  activeCategory?: AnkeRatioFilterCategory;
}): string {
  const { companyName, report } = params;
  const activeCategory = params.activeCategory ?? 'ALL';
  const rows = params.ratios ?? filterRatiosByCategory(report.ratios, activeCategory);

  const trs = rows
    .map(
      (r) => `
      <tr>
        <td>${escapeAnkeHtml(r.categoryLabel)}</td>
        <td><strong>${escapeAnkeHtml(r.name)}</strong><br /><span style="font-size:8pt;color:#555555;">${escapeAnkeHtml(r.formulaLabel)}</span></td>
        <td class="is-num"><strong>${escapeAnkeHtml(r.displayValue)}</strong></td>
        <td class="is-num">${escapeAnkeHtml(r.benchmarkLabel)}</td>
        <td><strong>${escapeAnkeHtml(r.statusLabel)}</strong></td>
      </tr>`
    )
    .join('');

  return `
    <div class="anke-ra-print-sheet" aria-label="Ratio Analysis A4 Print Layout">
      <div style="border-bottom: 1.5pt solid #800000; padding-bottom: 6px; margin-bottom: 10px;">
        <div style="font-size: 13pt; font-weight: 700; color: #800000;">${escapeAnkeHtml(companyName)}</div>
        <div style="font-size: 10.5pt; font-weight: 700; margin-top: 2px;">Ratio Analysis &amp; Business Financial Health Statement</div>
        <div style="font-size: 8.5pt; color: #444444; margin-top: 2px;">
          Period: ${escapeAnkeHtml(report.fromDate)} to ${escapeAnkeHtml(report.toDate)} (${report.periodDays} Days)
          &nbsp;|&nbsp; FY ${escapeAnkeHtml(report.fyKey.replace('_', '-'))}
          &nbsp;|&nbsp; View: ${escapeAnkeHtml(FILTER_LABELS[activeCategory])}
        </div>
        <div style="font-size: 8.5pt; margin-top: 4px;">
          Healthy: <strong>${report.healthyCount}</strong> &nbsp;|&nbsp;
          Watch: <strong>${report.watchCount}</strong> &nbsp;|&nbsp;
          Critical: <strong>${report.criticalCount}</strong> &nbsp;|&nbsp;
          Cash Conversion Cycle: <strong>${escapeAnkeHtml(formatRatioValue(report.cashConversionCycleDays, 'DAYS'))}</strong>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 18%;">Category</th>
            <th style="width: 38%;">Ratio &amp; Formula</th>
            <th class="is-num" style="width: 16%;">Value</th>
            <th class="is-num" style="width: 16%;">Benchmark</th>
            <th style="width: 12%;">Status</th>
          </tr>
        </thead>
        <tbody>
          ${trs}
        </tbody>
      </table>
    </div>
  `;
}

// ============================================================================
// Interactive Full-Width Ratio Analysis Screen (Rules 1, 2, 3, 18, 19, 100)
// ============================================================================

export function openRatioAnalysisScreen(
  container: HTMLElement,
  options: AnkeRatioAnalysisScreenOptions = {}
): AnkeRatioAnalysisScreenHandle {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId ?? activeCtx?.companyId ?? 'CMP_00001'
  );
  const companyName = options.companyName ?? activeCtx?.name ?? 'Anke Cloud OS Company';

  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultFy = resolveIndianFyFromIsoDate(todayIso);
  let currentFyKey = normalizeFyKey(options.fyKey ?? defaultFy.fyKey);
  const initialBounds = getFyBounds(currentFyKey);
  let fromDate = options.fromDate ?? initialBounds.fyStart;
  let toDate = options.toDate ?? initialBounds.fyEnd;
  let activeCategory: AnkeRatioFilterCategory = options.initialCategory ?? 'ALL';
  const manualClosingStockOverride = options.manualClosingStockOverride ?? null;

  let currentReport: AnkeCompanyFinancialRatiosReport | null = null;
  let filteredRatios: AnkeFinancialRatioItem[] = [];
  let activeRowIndex = 0;
  let inspectedRatioId: string | null = null;
  let showDateEditor = false;
  let isDrawerOpen = false;
  let destroyed = false;

  let shell: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<AnkeFinancialRatioItem> | null = null;
  let drawerHandle: AnkeFuzzySelectionHandle<AnkeRatioFilterDrawerItem> | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let drawerOverlayEl: HTMLElement | null = null;

  // Build Left-Overlay Drawer options dynamically from current report
  const buildDrawerItems = (): AnkeRatioFilterDrawerItem[] => {
    const all = currentReport?.ratios ?? [];
    const countCat = (cat: AnkeRatioFilterCategory) => filterRatiosByCategory(all, cat).length;
    return [
      {
        id: 'ALL',
        name: 'All Ratios',
        subtitle: 'Complete liquidity, profitability, solvency & turnover suite',
        count: countCat('ALL'),
      },
      {
        id: 'LIQUIDITY',
        name: 'Liquidity',
        subtitle: 'Current Ratio, Quick Ratio & Net Working Capital',
        count: countCat('LIQUIDITY'),
      },
      {
        id: 'PROFITABILITY',
        name: 'Profitability',
        subtitle: 'Gross Margin, Net Margin, Operating Expense & ROE',
        count: countCat('PROFITABILITY'),
      },
      {
        id: 'SOLVENCY',
        name: 'Solvency',
        subtitle: 'Debt-to-Equity & Proprietary / Equity Ratio',
        count: countCat('SOLVENCY'),
      },
      {
        id: 'WORKING_CAPITAL',
        name: 'Working Capital & Turnover',
        subtitle: 'Inventory, Debtor, Creditor Turnovers & Cash Conversion Cycle',
        count: countCat('WORKING_CAPITAL'),
      },
      {
        id: 'HEALTH_WARNINGS',
        name: 'Health Warnings',
        subtitle: 'All Watch & Critical ratios requiring management action',
        count: countCat('HEALTH_WARNINGS'),
      },
    ];
  };

  const closeCategoryDrawer = () => {
    if (drawerHandle) {
      drawerHandle.destroy();
      drawerHandle = null;
    }
    if (drawerOverlayEl) {
      drawerOverlayEl.remove();
      drawerOverlayEl = null;
    }
    drawerUnmount?.();
    drawerUnmount = null;
    isDrawerOpen = false;
  };

  let drawerUnmount: (() => void) | null = null;

  const openCategoryDrawer = () => {
    if (destroyed) return;
    closeCategoryDrawer();
    isDrawerOpen = true;

    const host = document.createElement('div');
    host.className = 'anke-left-overlay-drawer';
    host.style.position = 'fixed';
    host.style.left = '0';
    host.style.top = '0';
    host.style.bottom = '0';
    host.style.width = '380px';
    host.style.maxWidth = '92vw';
    host.style.zIndex = '40';
    host.style.background = '#FDFBF7';
    host.style.borderRight = '2px solid #D4AF37';
    host.style.boxShadow = '8px 0 28px rgba(51, 51, 51, 0.16)';
    host.style.padding = '16px';
    host.style.display = 'flex';
    host.style.flexDirection = 'column';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-label', 'Ratio Category Filter Drawer');
    drawerUnmount = mountAnkeMagicRailDrawer(host, document.body);
    drawerOverlayEl = host;

    const items = buildDrawerItems();
    drawerHandle = renderFuzzySelectionList<AnkeRatioFilterDrawerItem>(host, items, {
      title: 'Filter Ratio Categories (Ctrl+F)',
      overlayMode: 'inline',
      placeholder: 'Search Liquidity, Profitability, Solvency, Warnings...',
      getLabel: (item) => item.name,
      getSubtitle: (item) => item.subtitle,
      searchFields: (item) => [item.name, item.subtitle, `${item.count}`],
      getContextHint: (item): AnkeFuzzyContextHint => ({
        title: item.name,
        liveBalance: `${item.count} ${item.count === 1 ? 'Ratio' : 'Ratios'}`,
        lines: [
          { label: 'Coverage', value: item.subtitle },
          {
            label: 'Status',
            value: activeCategory === item.id ? 'Currently Active View' : 'Press Enter to apply filter',
          },
        ],
      }),
      onSelect: (item) => {
        activeCategory = item.id;
        activeRowIndex = 0;
        inspectedRatioId = null;
        closeCategoryDrawer();
        renderView();
        showToast(`Filter applied: ${item.name}`, 'info', 2000);
      },
      onClose: () => {
        closeCategoryDrawer();
      },
    });
  };

  const triggerDrillDown = (ratio: AnkeFinancialRatioItem, component: AnkeRatioComponentLink) => {
    const payload: AnkeRatioDrillDownPayload = {
      ratioId: ratio.id,
      ratioName: ratio.name,
      component,
      fyKey: currentFyKey,
      fromDate,
      toDate,
    };

    if (options.onDrillDownToReport) {
      options.onDrillDownToReport(payload);
      return;
    }
    if (component.targetReport === 'BALANCE_SHEET' && options.onOpenBalanceSheet) {
      options.onOpenBalanceSheet({ groupId: component.groupId, headKey: component.headKey });
      return;
    }
    if (component.targetReport === 'PROFIT_AND_LOSS' && options.onOpenProfitAndLoss) {
      options.onOpenProfitAndLoss({ groupId: component.groupId, headKey: component.headKey });
      return;
    }

    const reportLabel =
      component.targetReport === 'BALANCE_SHEET' ? 'Balance Sheet' : 'Profit & Loss A/c';
    showToast(
      `Drilling into ${reportLabel}: ${component.label} (${component.displayValue})`,
      'info',
      2000
    );
  };

  const triggerExportCsv = (): string => {
    if (!currentReport) return '';
    const csv = exportRatioAnalysisToCsv({
      companyName,
      report: currentReport,
      ratios: filteredRatios,
      activeCategory,
    });

    if (typeof window !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `anke_ratio_analysis_${companyId}_${currentFyKey}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 500);
      } catch {
        // Non-browser / sandbox environments still receive returned CSV string
      }
    }

    showToast('Ratio Analysis exported to CSV', 'success', 2000);
    return csv;
  };

  const triggerPrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('A4 Ratio Analysis print layout ready', 'info', 2000);
  };

  const renderBreakdownCard = (host: HTMLElement) => {
    host.innerHTML = '';
    if (!currentReport || !inspectedRatioId) return;
    const ratio = currentReport.ratiosById.get(inspectedRatioId);
    if (!ratio) return;

    const card = document.createElement('section');
    card.className = 'anke-ra-breakdown-card';
    card.setAttribute('aria-label', `Formula breakdown for ${ratio.name}`);

    const compHtml = ratio.components
      .map((comp, idx) => {
        const targetLabel =
          comp.targetReport === 'BALANCE_SHEET'
            ? 'Open Balance Sheet Group →'
            : 'Open Profit & Loss Group →';
        return `
          <div class="anke-ra-comp-item">
            <span class="anke-ra-comp-role">${escapeAnkeHtml(getComponentRoleLabel(comp.role))}</span>
            <span class="anke-ra-comp-name">${escapeAnkeHtml(comp.label)}</span>
            <span class="anke-ra-comp-val">${escapeAnkeHtml(comp.displayValue)}</span>
            <button type="button" class="anke-ra-drill-btn" data-comp-idx="${idx}">
              ${escapeAnkeHtml(targetLabel)}
            </button>
          </div>
        `;
      })
      .join('');

    card.innerHTML = `
      <div class="anke-ra-breakdown-head">
        <div>
          <h3 class="anke-ra-breakdown-title">${escapeAnkeHtml(ratio.name)} — Exact Formula Breakdown</h3>
          <div class="anke-ra-breakdown-formula">Formula: ${escapeAnkeHtml(ratio.formulaLabel)} &nbsp;|&nbsp; Benchmark: ${escapeAnkeHtml(ratio.benchmarkLabel)}</div>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 16px; font-weight: 700; font-family: var(--anke-font-mono); font-variant-numeric: tabular-nums;">
            ${escapeAnkeHtml(ratio.displayValue)}
          </div>
          <span class="anke-ra-status ${getStatusCssClass(ratio.status)}">${escapeAnkeHtml(ratio.statusLabel)}</span>
        </div>
      </div>
      <div style="font-size: 12.5px; color: var(--text-charcoal);">${escapeAnkeHtml(ratio.interpretation)}</div>
      <div class="anke-ra-comp-grid">${compHtml}</div>
      <div style="display: flex; justify-content: flex-end; gap: 8px;">
        <button type="button" class="anke-btn anke-btn-secondary" data-action="close-breakdown">Close Breakdown (Esc)</button>
      </div>
    `;

    card.querySelectorAll<HTMLButtonElement>('[data-comp-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-comp-idx'));
        const comp = ratio.components[idx];
        if (comp) {
          triggerDrillDown(ratio, comp);
        }
      });
    });

    card.querySelector('[data-action="close-breakdown"]')?.addEventListener('click', () => {
      inspectedRatioId = null;
      renderBreakdownCard(host);
    });

    host.appendChild(card);
  };

  const renderView = () => {
    if (destroyed || !currentReport) return;

    if (tableHandle) {
      tableHandle.destroy();
      tableHandle = null;
    }

    filteredRatios = filterRatiosByCategory(currentReport.ratios, activeCategory);
    if (activeRowIndex >= filteredRatios.length) {
      activeRowIndex = Math.max(0, filteredRatios.length - 1);
    }

    const sidebarSections: AnkeSidebarSection[] = [
      {
        title: 'Financial Statements',
        items: [
          {
            id: 'nav-bs',
            label: 'Balance Sheet',
            shortcut: 'B',
            onClick: () => options.onOpenBalanceSheet?.(),
          },
          {
            id: 'nav-pl',
            label: 'Profit & Loss A/c',
            shortcut: 'P',
            onClick: () => options.onOpenProfitAndLoss?.(),
          },
          {
            id: 'nav-ra',
            label: 'Ratio Analysis',
            shortcut: 'R',
            active: true,
          },
        ],
      },
      {
        title: 'Ratio Categories',
        items: (
          [
            'ALL',
            'LIQUIDITY',
            'PROFITABILITY',
            'SOLVENCY',
            'WORKING_CAPITAL',
            'HEALTH_WARNINGS',
          ] as AnkeRatioFilterCategory[]
        ).map((cat) => ({
          id: `cat-${cat}`,
          label: FILTER_LABELS[cat],
          active: activeCategory === cat,
          onClick: () => {
            activeCategory = cat;
            activeRowIndex = 0;
            inspectedRatioId = null;
            renderView();
          },
        })),
      },
    ];

    const railActions: AnkeMagicRailAction[] = [
      {
        id: 'ra-rail-filter',
        shortcut: 'Ctrl+F',
        label: 'Filter Category',
        onClick: () => openCategoryDrawer(),
      },
      {
        id: 'ra-rail-period',
        shortcut: 'F2',
        label: 'Period',
        onClick: () => {
          showDateEditor = !showDateEditor;
          renderView();
        },
      },
      {
        id: 'ra-rail-csv',
        shortcut: 'Alt+E',
        label: 'Export CSV',
        onClick: () => {
          triggerExportCsv();
        },
      },
      {
        id: 'ra-rail-print',
        shortcut: 'Ctrl+P',
        label: 'Print Report',
        onClick: () => {
          if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
        },
      },
      ...sidebarSections.flatMap((sec) =>
        sec.items
          .filter((item) => item.id !== 'nav-ra')
          .map((item) => ({
            id: item.id,
            shortcut: item.shortcut || '•',
            label: item.label,
            active: item.active,
            onClick: item.onClick,
          }))
      ),
    ];
    setAnkeMagicRailReportActions('Ratio Analysis', railActions);

    shell = renderAnkeShell({
      container,
      screenBadge: 'RATIO ANALYSIS',
      screenTitle: `${companyName} — Ratio Analysis (${FILTER_LABELS[activeCategory]})`,
      topbarMetaHtml: `
        <span>FY ${escapeAnkeHtml(currentFyKey.replace('_', '-'))}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(fromDate)} to ${escapeAnkeHtml(toDate)} (${currentReport.periodDays} Days)</span>
        <span aria-hidden="true">·</span>
        <span>Live Balance Sheet &amp; P&amp;L Linkage</span>
      `,
      sidebarSections: [],
      topbarShortcuts: [
        {
          id: 'ra-filter',
          shortcut: 'Ctrl+F',
          label: 'Filter Category',
          onClick: () => openCategoryDrawer(),
        },
        {
          id: 'ra-date',
          shortcut: 'F2',
          label: 'Period',
          onClick: () => {
            showDateEditor = !showDateEditor;
            renderView();
          },
        },
        {
          id: 'ra-fy',
          shortcut: 'Alt+F2',
          label: 'Switch FY',
          onClick: () => {
            const prevFy = getAdjacentFyKey(currentFyKey, -1);
            void switchFinancialYear(prevFy);
          },
        },
        {
          id: 'ra-csv',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            triggerExportCsv();
          },
        },
        {
          id: 'ra-print',
          shortcut: 'Ctrl+P',
          label: 'Print A4',
          variant: 'primary',
          onClick: () => triggerPrint(),
        },
      ],
      footerActions: [
        {
          id: 'foot-enter',
          shortcut: 'Enter',
          label: 'Inspect Formula & Drill-Down',
          variant: 'primary',
          onClick: () => {
            const row = filteredRatios[activeRowIndex];
            if (row) {
              inspectedRatioId = inspectedRatioId === row.id ? null : row.id;
              const breakdownHost = shell?.mainEl?.querySelector<HTMLElement>(
                '[data-ra-breakdown-host]'
              );
              if (breakdownHost) renderBreakdownCard(breakdownHost);
            }
          },
        },
        {
          id: 'foot-filter',
          shortcut: 'Ctrl+F',
          label: 'Category Drawer',
          onClick: () => openCategoryDrawer(),
        },
        {
          id: 'foot-esc',
          shortcut: 'Esc',
          label: 'Step Back',
          onClick: () => handleEscape(),
        },
      ],
    });

    const cccDisplay = formatRatioValue(currentReport.cashConversionCycleDays, 'DAYS');
    const cccRatio = currentReport.ratiosById.get('cash_conversion_cycle');
    const cccClass = getStatusCssClass(cccRatio?.status ?? 'NA');

    const dateEditorHtml = showDateEditor
      ? `
        <div class="anke-card" style="padding: 12px 14px; display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap;">
          <div>
            <label for="anke-ra-from" style="display:block;font-size:11.5px;font-weight:600;margin-bottom:4px;">From Date</label>
            <input id="anke-ra-from" type="date" class="anke-input" value="${escapeAnkeHtml(fromDate)}" />
          </div>
          <div>
            <label for="anke-ra-to" style="display:block;font-size:11.5px;font-weight:600;margin-bottom:4px;">To Date</label>
            <input id="anke-ra-to" type="date" class="anke-input" value="${escapeAnkeHtml(toDate)}" />
          </div>
          <button type="button" class="anke-btn anke-btn-primary" data-ra-apply-date>Apply Period</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-ra-cancel-date>Cancel</button>
        </div>
      `
      : '';

    const wrap = document.createElement('div');
    wrap.className = 'anke-ra-wrap';
    wrap.innerHTML = `
      <div class="anke-ra-health-strip" role="region" aria-label="Financial Health Overview">
        <div class="anke-ra-health-cell">
          <span class="anke-ra-health-label">Healthy Ratios</span>
          <span class="anke-ra-health-val is-healthy">${currentReport.healthyCount} / ${currentReport.ratios.length}</span>
          <span class="anke-ra-health-sub">Meeting or exceeding benchmark</span>
        </div>
        <div class="anke-ra-health-cell">
          <span class="anke-ra-health-label">Watch Signals</span>
          <span class="anke-ra-health-val is-watch">${currentReport.watchCount}</span>
          <span class="anke-ra-health-sub">Monitor working capital &amp; margins</span>
        </div>
        <div class="anke-ra-health-cell">
          <span class="anke-ra-health-label">Critical Warnings</span>
          <span class="anke-ra-health-val is-critical">${currentReport.criticalCount}</span>
          <span class="anke-ra-health-sub">Requires immediate review</span>
        </div>
        <div class="anke-ra-health-cell">
          <span class="anke-ra-health-label">Cash Conversion Cycle</span>
          <span class="anke-ra-health-val ${cccClass}">${escapeAnkeHtml(cccDisplay)}</span>
          <span class="anke-ra-health-sub">DIO + DSO − DPO (${currentReport.periodDays}d basis)</span>
        </div>
      </div>
      ${dateEditorHtml}
      <div class="anke-ra-screen-body" data-ra-table-host></div>
      <div data-ra-breakdown-host></div>
      ${renderRatioAnalysisPrintSheetHtml({
        companyName,
        report: currentReport,
        ratios: filteredRatios,
        activeCategory,
      })}
    `;

    if (!shell.mainEl) return;
    shell.mainEl.innerHTML = '';
    shell.mainEl.appendChild(wrap);

    if (showDateEditor) {
      wrap.querySelector('[data-ra-apply-date]')?.addEventListener('click', () => {
        const fromEl = wrap.querySelector<HTMLInputElement>('#anke-ra-from');
        const toEl = wrap.querySelector<HTMLInputElement>('#anke-ra-to');
        const nextFrom = fromEl?.value || fromDate;
        const nextTo = toEl?.value || toDate;
        showDateEditor = false;
        void setDateRange(nextFrom, nextTo);
      });
      wrap.querySelector('[data-ra-cancel-date]')?.addEventListener('click', () => {
        showDateEditor = false;
        renderView();
      });
    }

    const tableHost = wrap.querySelector<HTMLElement>('[data-ra-table-host]');
    const breakdownHost = wrap.querySelector<HTMLElement>('[data-ra-breakdown-host]');

    if (tableHost) {
      const columns: AnkeVirtualColumn<AnkeFinancialRatioItem>[] = [
        {
          key: 'category',
          label: 'Category',
          align: 'left',
          renderCell: (row) => escapeAnkeHtml(row.categoryLabel),
        },
        {
          key: 'name',
          label: 'Financial Ratio & Formula',
          align: 'left',
          renderCell: (row) =>
            `<div><strong>${escapeAnkeHtml(row.name)}</strong></div><div style="font-size:11px;color:var(--text-charcoal-muted);font-family:var(--anke-font-mono);">${escapeAnkeHtml(row.formulaLabel)}</div>`,
        },
        {
          key: 'value',
          label: 'Computed Value',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<span style="font-weight:700;font-family:var(--anke-font-mono);font-variant-numeric:tabular-nums;">${escapeAnkeHtml(row.displayValue)}</span>`,
        },
        {
          key: 'benchmark',
          label: 'Benchmark',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<span style="font-family:var(--anke-font-mono);font-variant-numeric:tabular-nums;color:var(--text-charcoal-muted);">${escapeAnkeHtml(row.benchmarkLabel)}</span>`,
        },
        {
          key: 'status',
          label: 'Health Status',
          align: 'right',
          renderCell: (row) =>
            `<span class="anke-ra-status ${getStatusCssClass(row.status)}">${escapeAnkeHtml(row.statusLabel)}</span>`,
        },
      ];

      tableHandle = createVirtualScrollTable<AnkeFinancialRatioItem>(tableHost, {
        items: filteredRatios,
        columns,
        rowHeight: 48,
        viewportHeight: 430,
        ariaLabel: 'Anke Cloud OS Financial Ratio Analysis Table',
        emptyTitle:
          activeCategory === 'HEALTH_WARNINGS'
            ? 'No Health Warnings Detected'
            : 'No Financial Ratios Available',
        emptySubtitle:
          activeCategory === 'HEALTH_WARNINGS'
            ? 'All computable financial ratios are within healthy thresholds.'
            : 'Post vouchers or switch Financial Year (Alt+F2) to compute ratios.',
        onActiveIndexChange: (idx) => {
          activeRowIndex = idx;
        },
        onSelectRow: (row) => {
          inspectedRatioId = inspectedRatioId === row.id ? null : row.id;
          if (breakdownHost) {
            renderBreakdownCard(breakdownHost);
          }
        },
        onEscape: () => handleEscape(),
      });
    }

    if (breakdownHost && inspectedRatioId) {
      renderBreakdownCard(breakdownHost);
    }
  };

  const handleEscape = () => {
    if (isDrawerOpen) {
      closeCategoryDrawer();
      return;
    }
    if (showDateEditor) {
      showDateEditor = false;
      renderView();
      return;
    }
    if (inspectedRatioId) {
      inspectedRatioId = null;
      const breakdownHost = shell?.mainEl?.querySelector<HTMLElement>('[data-ra-breakdown-host]');
      if (breakdownHost) renderBreakdownCard(breakdownHost);
      return;
    }
    if (activeCategory !== 'ALL') {
      activeCategory = 'ALL';
      activeRowIndex = 0;
      renderView();
      return;
    }
    options.onEscape?.();
  };

  const refresh = async (): Promise<void> => {
    if (destroyed) return;
    const [{ groups, ledgers }, vouchersFile, inventoryFile, featureConfig] = await Promise.all([
      loadAllLedgers(companyId, { vault }),
      vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
        fy: currentFyKey,
      }),
      vault.loadVaultPartition<AnkeInventoryFile>(companyId, 'inventory'),
      loadCompanyFeatureConfig(companyId, { vault }),
    ]);

    const vouchers =
      ((vouchersFile?.vouchers || []) as unknown as AnkeVoucherRecord[]) ?? [];
    const stockItems = Array.isArray(inventoryFile?.stockItems) ? inventoryFile.stockItems : [];
    const stockValuationMethod =
      featureConfig?.stockValuationMethod ?? getStockValuationMethod(companyId);

    currentReport = computeCompanyFinancialRatios({
      ledgers,
      groups,
      vouchers,
      stockItems,
      stockValuationMethod,
      manualClosingStockOverride,
      fyKey: currentFyKey,
      fromDate,
      toDate,
    });

    renderView();
  };

  const setDateRange = async (nextFrom: string, nextTo: string): Promise<void> => {
    fromDate = nextFrom;
    toDate = nextTo;
    await refresh();
    showToast(`Period updated: ${fromDate} to ${toDate}`, 'info', 2000);
  };

  const switchFinancialYear = async (fyKey: string): Promise<void> => {
    currentFyKey = normalizeFyKey(fyKey);
    const bounds = getFyBounds(currentFyKey);
    fromDate = bounds.fyStart;
    toDate = bounds.fyEnd;
    inspectedRatioId = null;
    await refresh();
    showToast(`Switched to FY ${currentFyKey.replace('_', '-')}`, 'info', 2000);
  };

  // Universal 4-way keyboard engine (Rule 3 & 9)
  kbController = attachUniversalAnkeKeyboard(container, {
    isLeftDrawerOpen: () => isDrawerOpen,
    moveDrawerHighlight: (delta) => Boolean(drawerHandle?.moveHighlight(delta)),
    selectDrawerHighlight: () => Boolean(drawerHandle?.selectActive()),
    onEscape: () => handleEscape(),
    onPrint: () => triggerPrint(),
  });

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (destroyed) return;
    const key = event.key.toLowerCase();

    // Ctrl+F -> Left-Overlay Category Filter Drawer (Rule 100)
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'f') {
      event.preventDefault();
      if (isDrawerOpen) closeCategoryDrawer();
      else openCategoryDrawer();
      return;
    }

    // F2 -> Toggle Date Range Period Editor
    if (!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey && event.key === 'F2') {
      event.preventDefault();
      showDateEditor = !showDateEditor;
      renderView();
      return;
    }

    // Alt+F2 or Shift+F2 -> Financial Year Switch
    if ((event.altKey || event.shiftKey) && event.key === 'F2') {
      event.preventDefault();
      const prevFy = getAdjacentFyKey(currentFyKey, -1);
      void switchFinancialYear(prevFy);
      return;
    }

    // Alt+E -> Export CSV
    if (event.altKey && !event.ctrlKey && key === 'e') {
      event.preventDefault();
      triggerExportCsv();
      return;
    }

    // Ctrl+P -> A4 Print
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'p') {
      event.preventDefault();
      triggerPrint();
      return;
    }

    // Enter when breakdown is open and focus is not inside an input -> drill into primary numerator
    if (
      event.key === 'Enter' &&
      !isDrawerOpen &&
      inspectedRatioId &&
      currentReport &&
      document.activeElement?.tagName !== 'INPUT' &&
      document.activeElement?.tagName !== 'BUTTON'
    ) {
      const ratio = currentReport.ratiosById.get(inspectedRatioId);
      const primaryComp = ratio?.components[0];
      if (ratio && primaryComp) {
        event.preventDefault();
        triggerDrillDown(ratio, primaryComp);
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  void refresh();

  return {
    refresh,
    setCategoryFilter: (category: AnkeRatioFilterCategory) => {
      activeCategory = category;
      activeRowIndex = 0;
      inspectedRatioId = null;
      renderView();
    },
    openCategoryDrawer,
    setDateRange,
    switchFinancialYear,
    exportCsv: triggerExportCsv,
    getReport: () => currentReport,
    destroy: () => {
      destroyed = true;
      closeCategoryDrawer();
      clearAnkeMagicRailReportActions();
      tableHandle?.destroy();
      tableHandle = null;
      kbController?.destroy();
      kbController = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
    },
  };
}
