/**
 * ============================================================================
 * ANKE CLOUD OS — FULL-WIDTH PROFIT & LOSS A/C (TRADING ACCOUNT, GROSS & NET
 *                 PROFIT, AUTOMATED STOCK VALUATION & COLUMNAR COMPARISON)
 * ============================================================================
 * Domain 8 (Part 2 — Module 2): Statutory Profit & Loss & Performance Analytics
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + 100% Full-Width Canvas +
 *                   Left-Overlay Comparison & Filter Drawer (`left: 0; z-index: 40`)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold active row)
 *  - Rule 3 & 9   : Universal 4-way keyboard engine (↑/↓ row nav, Enter 4-level
 *                   drill-down Group -> Ledger Monthly Summary -> Ledger Vouchers
 *                   -> Voucher Alteration, Alt+F1 Condensed/Detailed, Ctrl+H
 *                   Horizontal T-Form / Vertical Statement, F12 % of Net Sales &
 *                   manual stock override, Alt+C Columnar & Budget Variance,
 *                   F2 date range, Alt+F2 FY switch, Alt+E CSV, Ctrl+P print, Esc)
 *  - Rule 18 & 19 : Virtual-scrolled drill-down tables + instant fuzzy drawer
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (`showToast`)
 *  - Rule 31      : Automated Opening & Closing Stock Valuation via F11
 *                   `stockValuationMethod` (`"FIFO"` or `"WEIGHTED_AVERAGE"`)
 *                   plus optional F12 manual Closing Stock override
 *  - Rule 33      : Excludes PENDING_APPROVAL, Optional, Memorandum, Cancelled,
 *                   Deleted, unregularized PDC, and non-accounting vouchers
 *  - Rule 39      : Exact 1-paisa (₹0.01) integer-paise arithmetic everywhere
 *  - Rule 49 & 59 : `Alt+C` Multi-Period Columnar Comparison (Q1 vs Q2, Current
 *                   vs Prior FY) & Actual vs Budget Variance (`₹` & `%`)
 *  - Rule 67 & 92 : AES-256 encrypted `.anke` vault partitions + O(1) Map lookups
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
  formatInrAmount,
} from './chart-of-accounts';
import { AnkeLedgerMasterRecord, loadAllLedgers } from './ledger-master';
import {
  AnkeStockValuationMethod,
  getStockValuationMethod,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import {
  AnkeBudgetRecord,
  loadBudgets,
  resolveIndianFyFromIsoDate,
} from './voucher-numbering-costcenters-budgets';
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

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkePlLayoutMode = 'HORIZONTAL_T_FORM' | 'VERTICAL_STATEMENT';

export type AnkePlDetailMode = 'CONDENSED' | 'DETAILED';

export type AnkePlComparisonMode =
  | 'NONE'
  | 'Q1_VS_Q2'
  | 'Q2_VS_Q3'
  | 'Q3_VS_Q4'
  | 'H1_VS_H2'
  | 'CURRENT_VS_PRIOR_FY'
  | 'ACTUAL_VS_BUDGET';

export type AnkePlSectionBucket =
  | 'PURCHASES'
  | 'DIRECT_EXPENSES'
  | 'SALES'
  | 'DIRECT_INCOMES'
  | 'INDIRECT_EXPENSES'
  | 'INDIRECT_INCOMES';

export interface AnkeStockValuationItemBreakdown {
  itemId: string;
  itemName: string;
  openingQty: number;
  openingValue: number;
  closingQty: number;
  closingValue: number;
  closingUnitRate: number;
  methodUsed: AnkeStockValuationMethod;
}

export interface AnkeAutomatedStockValuationResult {
  method: AnkeStockValuationMethod;
  openingStockValue: number;
  closingStockValue: number;
  computedClosingStockValue: number;
  isManualOverride: boolean;
  manualOverrideValue: number | null;
  items: AnkeStockValuationItemBreakdown[];
}

export interface AnkePlLedgerLine {
  ledgerId: string;
  ledgerName: string;
  groupId: string;
  groupName: string;
  nature: AnkeAccountGroupNature;
  bucket: AnkePlSectionBucket;
  grossAmount: number;
  returnAdjustment: number;
  netAmount: number; // positive = natural balance of the bucket
  netPaise: number;
  percentOfNetSales: number;
  voucherCount: number;
}

export interface AnkePlGroupBlock {
  groupId: string;
  groupName: string;
  bucket: AnkePlSectionBucket;
  nature: AnkeAccountGroupNature;
  netAmount: number;
  netPaise: number;
  percentOfNetSales: number;
  ledgers: AnkePlLedgerLine[];
}

export interface AnkeProfitAndLossReport {
  fyKey: string;
  fyStart: string;
  fyEnd: string;
  fromDate: string;
  toDate: string;
  stockValuation: AnkeAutomatedStockValuationResult;

  // Trading Account (Top Tier)
  openingStock: number;
  closingStock: number;
  grossPurchases: number;
  purchaseReturnsDebitNotes: number;
  netPurchases: number;
  directExpensesTotal: number;
  grossSales: number;
  salesReturnsCreditNotes: number;
  netSales: number;
  directIncomesTotal: number;
  costOfGoodsSold: number;

  grossProfitCd: number; // > 0 when Trading Credit > Trading Debit
  grossLossCd: number; // > 0 when Trading Debit > Trading Credit
  grossProfitSigned: number; // positive profit, negative loss
  grossProfitPercent: number;
  tradingAccountTotal: number;

  // Profit & Loss Account (Bottom Tier)
  indirectExpensesTotal: number;
  indirectIncomesTotal: number;
  netProfit: number; // > 0 when Net Profit
  netLoss: number; // > 0 when Net Loss
  netProfitSigned: number;
  netProfitPercent: number;
  profitAndLossTotal: number;

  // Structured Group Breakdown
  purchaseGroups: AnkePlGroupBlock[];
  directExpenseGroups: AnkePlGroupBlock[];
  salesGroups: AnkePlGroupBlock[];
  directIncomeGroups: AnkePlGroupBlock[];
  indirectExpenseGroups: AnkePlGroupBlock[];
  indirectIncomeGroups: AnkePlGroupBlock[];
  groupsById: Map<string, AnkePlGroupBlock>;
  ledgersById: Map<string, AnkePlLedgerLine>;

  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export interface AnkePlComputeInput {
  ledgers: Array<AnkeLedgerMasterRecord | AnkeLedgerRecord>;
  groups: AnkeAccountGroup[];
  vouchers: AnkeVoucherRecord[];
  stockItems?: Array<AnkeStockItemRecord | Record<string, unknown>>;
  stockValuationMethod?: AnkeStockValuationMethod;
  manualClosingStockOverride?: number | null;
  fromDate?: string;
  toDate?: string;
  fyKey?: string;
}

export interface AnkePlComparisonRow {
  rowKey: string;
  label: string;
  kind: 'SECTION' | 'LINE' | 'SUMMARY';
  isExpenseOrCost: boolean;
  groupId?: string;
  ledgerId?: string;
  baseAmount: number;
  compareAmount: number;
  varianceAmount: number;
  variancePercent: number | null;
  isFavorable: boolean | null;
}

export interface AnkePlColumnarComparisonResult {
  mode: AnkePlComparisonMode;
  title: string;
  baseLabel: string;
  compareLabel: string;
  varianceLabel: string;
  rows: AnkePlComparisonRow[];
}

export interface AnkePlBudgetVarianceRow {
  rowKey: string;
  label: string;
  targetType: 'GROUP' | 'LEDGER' | 'SUMMARY';
  targetId: string;
  bucket: AnkePlSectionBucket | 'SUMMARY';
  budgetAmount: number;
  actualAmount: number;
  varianceAmount: number;
  variancePercent: number | null;
  status: 'FAVOURABLE' | 'UNFAVOURABLE' | 'ON_TRACK';
}

export interface AnkePlBudgetVarianceResult {
  title: string;
  periodLabel: string;
  rows: AnkePlBudgetVarianceRow[];
  totalBudgetIncome: number;
  totalActualIncome: number;
  totalBudgetExpense: number;
  totalActualExpense: number;
  budgetNetProfit: number;
  actualNetProfit: number;
  netProfitVariance: number;
}

export interface AnkeProfitAndLossScreenOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
  initialLayoutMode?: AnkePlLayoutMode;
  initialDetailMode?: AnkePlDetailMode;
  initialShowPercentOfSales?: boolean;
  initialManualClosingStockOverride?: number | null;
  vault?: AnkeVaultEngine;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onEscape?: () => void;
}

export interface AnkeProfitAndLossScreenHandle {
  refresh: () => Promise<void>;
  setLayoutMode: (mode: AnkePlLayoutMode) => void;
  setDetailMode: (mode: AnkePlDetailMode) => void;
  setComparisonMode: (mode: AnkePlComparisonMode) => Promise<void>;
  setManualClosingStockOverride: (value: number | null) => void;
  exportCsv: () => string;
  getReport: () => AnkeProfitAndLossReport | null;
  destroy: () => void;
}

// ============================================================================
// Exact 0.01 Paise & Date Utilities (Rule 39)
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

function calcPercentOfNetSales(amountPaise: number, netSalesPaise: number): number {
  if (netSalesPaise <= 0) return 0;
  return roundToPaise((amountPaise / netSalesPaise) * 100);
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)}%`;
}

function formatAmountText(amount: number): string {
  return formatInrAmount(roundToPaise(Math.abs(amount)));
}

function formatSignedAmount(amount: number): string {
  const r = roundToPaise(amount);
  if (Math.abs(r) < 0.005) return '0.00';
  return r < 0 ? `(${formatInrAmount(Math.abs(r))})` : formatInrAmount(r);
}

// ============================================================================
// Rule 31: Automated Stock Valuation Engine (FIFO & Weighted Average)
// ============================================================================

interface StockMovementEvent {
  date: string;
  orderRank: number; // 0 = IN before 1 = OUT on same date
  direction: 'IN' | 'OUT';
  itemId: string;
  itemNameLower: string;
  qty: number;
  unitRate: number;
}

function extractStockMovementsFromVouchers(
  vouchers: AnkeVoucherRecord[],
  fyStart: string,
  toDate: string,
): StockMovementEvent[] {
  const events: StockMovementEvent[] = [];

  for (const v of vouchers) {
    if (!isVoucherEligibleForTrialBalance(v)) {
      // Physical Stock & Stock Journal can affect stock valuation even without financial Dr/Cr entries
      const raw = v as Record<string, unknown>;
      const tUpper = normalizeUpper(v.voucherType ?? v.type);
      const isStockOnlyType =
        tUpper === 'STOCK JOURNAL' || tUpper === 'PHYSICAL STOCK';
      const isCancelledOrPending =
        raw.cancelled === true ||
        raw.isCancelled === true ||
        raw.deleted === true ||
        raw.isOptional === true ||
        normalizeUpper(raw.approvalStatus) === 'PENDING_APPROVAL' ||
        normalizeUpper(raw.status) === 'CANCELLED';
      if (!isStockOnlyType || isCancelledOrPending) continue;
    }

    const vDate = normalizeIsoDate(v.date);
    if (!vDate || vDate < fyStart || vDate > toDate) continue;

    const items = Array.isArray(v.items) ? v.items : [];
    if (items.length === 0) continue;

    const typeUpper = normalizeUpper(v.voucherType ?? v.type);

    for (const rawLine of items) {
      const line = rawLine as Record<string, unknown>;
      const itemId = normalizeText(line.itemId ?? line.stockItemId ?? line.id);
      const itemNameLower = normalizeText(line.itemName ?? line.name).toLowerCase();
      if (!itemId && !itemNameLower) continue;

      const qtyRaw = Number(line.actualQty ?? line.qty ?? line.quantity ?? 0);
      const qty = Math.abs(qtyRaw);
      if (!Number.isFinite(qty) || qty <= 0) continue;

      const explicitRate = Number(
        line.costRate ?? line.landedRate ?? line.rate ?? line.unitRate ?? 0,
      );
      const lineAmount = Number(
        line.taxableAmount ?? line.amount ?? line.value ?? line.total ?? 0,
      );
      const unitRate =
        Number.isFinite(explicitRate) && explicitRate > 0
          ? explicitRate
          : qty > 0 && Number.isFinite(lineAmount) && lineAmount > 0
            ? lineAmount / qty
            : 0;

      let direction: 'IN' | 'OUT' | null = null;
      const explicitDir = normalizeUpper(line.direction ?? line.movementType ?? line.side);

      if (explicitDir === 'IN' || explicitDir === 'INWARD' || explicitDir === 'DESTINATION') {
        direction = 'IN';
      } else if (explicitDir === 'OUT' || explicitDir === 'OUTWARD' || explicitDir === 'SOURCE') {
        direction = 'OUT';
      } else if (
        typeUpper.includes('PURCHASE') ||
        typeUpper === 'CREDIT NOTE' ||
        typeUpper === 'SALES RETURN'
      ) {
        direction = 'IN';
      } else if (
        typeUpper.includes('SALES') ||
        typeUpper === 'DEBIT NOTE' ||
        typeUpper === 'PURCHASE RETURN'
      ) {
        direction = 'OUT';
      } else if (typeUpper === 'PHYSICAL STOCK') {
        direction = qtyRaw >= 0 ? 'IN' : 'OUT';
      }

      if (!direction) continue;

      events.push({
        date: vDate,
        orderRank: direction === 'IN' ? 0 : 1,
        direction,
        itemId,
        itemNameLower,
        qty,
        unitRate,
      });
    }
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.orderRank - b.orderRank;
  });

  return events;
}

/**
 * Computes Opening Stock (at `fromDate`) and Closing Stock (at `toDate`) using
 * strict `"FIFO"` or `"WEIGHTED_AVERAGE"` valuation (Rule 31) with optional
 * F12 manual Closing Stock override for accounts-only entities.
 */
export function computeAutomatedStockValuation(params: {
  stockItems: Array<AnkeStockItemRecord | Record<string, unknown>>;
  vouchers: AnkeVoucherRecord[];
  method: AnkeStockValuationMethod;
  fyStart: string;
  fromDate: string;
  toDate: string;
  manualClosingStockOverride?: number | null;
  fallbackOpeningLedgerStock?: number;
}): AnkeAutomatedStockValuationResult {
  const {
    stockItems,
    vouchers,
    method,
    fyStart,
    fromDate,
    toDate,
    manualClosingStockOverride = null,
    fallbackOpeningLedgerStock = 0,
  } = params;

  const hasManualOverride =
    manualClosingStockOverride !== null &&
    manualClosingStockOverride !== undefined &&
    Number.isFinite(Number(manualClosingStockOverride)) &&
    Number(manualClosingStockOverride) >= 0;

  if (!stockItems || stockItems.length === 0) {
    const fallbackOpen = roundToPaise(Math.max(0, fallbackOpeningLedgerStock));
    const computedClose = fallbackOpen;
    const finalClose = hasManualOverride
      ? roundToPaise(Number(manualClosingStockOverride))
      : computedClose;
    return {
      method,
      openingStockValue: fallbackOpen,
      closingStockValue: finalClose,
      computedClosingStockValue: computedClose,
      isManualOverride: hasManualOverride,
      manualOverrideValue: hasManualOverride
        ? roundToPaise(Number(manualClosingStockOverride))
        : null,
      items: [],
    };
  }

  const allEvents = extractStockMovementsFromVouchers(vouchers, fyStart, toDate);
  const eventsByItemId = new Map<string, StockMovementEvent[]>();
  const eventsByItemName = new Map<string, StockMovementEvent[]>();

  for (const ev of allEvents) {
    if (ev.itemId) {
      const list = eventsByItemId.get(ev.itemId) ?? [];
      list.push(ev);
      eventsByItemId.set(ev.itemId, list);
    } else if (ev.itemNameLower) {
      const list = eventsByItemName.get(ev.itemNameLower) ?? [];
      list.push(ev);
      eventsByItemName.set(ev.itemNameLower, list);
    }
  }

  let totalOpeningPaise = 0;
  let totalClosingPaise = 0;
  const breakdown: AnkeStockValuationItemBreakdown[] = [];

  for (const rawItem of stockItems) {
    const item = rawItem as Record<string, unknown>;
    const itemId = normalizeText(item.id);
    const itemName = normalizeText(item.name) || itemId || 'Stock Item';
    const itemNameLower = itemName.toLowerCase();

    const initQty = Math.max(0, Number(item.openingQty ?? 0) || 0);
    const fallbackRate = Math.max(
      0,
      Number(
        item.openingRate ??
          item.standardCostRate ??
          item.purchaseRate ??
          item.rate ??
          0,
      ) || 0,
    );
    const explicitOpenValue = Number(item.openingValue ?? 0);
    const initRate =
      initQty > 0 && Number.isFinite(explicitOpenValue) && explicitOpenValue > 0
        ? explicitOpenValue / initQty
        : fallbackRate;

    const itemEvents = [
      ...(eventsByItemId.get(itemId) ?? []),
      ...(eventsByItemName.get(itemNameLower) ?? []),
    ].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.orderRank - b.orderRank;
    });

    let periodOpeningQty = initQty;
    let periodOpeningValuePaise =
      Number.isFinite(explicitOpenValue) && explicitOpenValue > 0
        ? toPaise(explicitOpenValue)
        : toPaise(initQty * initRate);
    let capturedPeriodOpening = fromDate <= fyStart;

    let closingQty = 0;
    let closingValuePaise = 0;

    if (method === 'FIFO') {
      const lots: Array<{ qty: number; rate: number }> = [];
      if (initQty > 0) {
        lots.push({ qty: initQty, rate: initRate });
      }
      let lastKnownRate = initRate;

      const snapshotFifo = (): { qty: number; valuePaise: number } => {
        let q = 0;
        let val = 0;
        for (const lot of lots) {
          q += lot.qty;
          val += lot.qty * lot.rate;
        }
        return { qty: roundToPaise(q), valuePaise: toPaise(val) };
      };

      for (const ev of itemEvents) {
        if (!capturedPeriodOpening && ev.date >= fromDate) {
          const snap = snapshotFifo();
          periodOpeningQty = snap.qty;
          periodOpeningValuePaise = snap.valuePaise;
          capturedPeriodOpening = true;
        }

        if (ev.direction === 'IN') {
          const rateToUse = ev.unitRate > 0 ? ev.unitRate : lastKnownRate;
          if (rateToUse > 0) lastKnownRate = rateToUse;
          lots.push({ qty: ev.qty, rate: rateToUse });
        } else {
          let remainingToDeduct = ev.qty;
          while (remainingToDeduct > 1e-9 && lots.length > 0) {
            const head = lots[0];
            if (head.qty <= remainingToDeduct + 1e-9) {
              remainingToDeduct -= head.qty;
              lots.shift();
            } else {
              head.qty -= remainingToDeduct;
              remainingToDeduct = 0;
            }
          }
        }
      }

      const endSnap = snapshotFifo();
      if (!capturedPeriodOpening) {
        periodOpeningQty = endSnap.qty;
        periodOpeningValuePaise = endSnap.valuePaise;
      }
      closingQty = endSnap.qty;
      closingValuePaise = endSnap.valuePaise;
    } else {
      // WEIGHTED_AVERAGE
      let runningQty = initQty;
      let runningValue =
        Number.isFinite(explicitOpenValue) && explicitOpenValue > 0
          ? explicitOpenValue
          : initQty * initRate;
      let lastKnownRate = initRate;

      for (const ev of itemEvents) {
        if (!capturedPeriodOpening && ev.date >= fromDate) {
          periodOpeningQty = roundToPaise(runningQty);
          periodOpeningValuePaise = toPaise(runningValue);
          capturedPeriodOpening = true;
        }

        if (ev.direction === 'IN') {
          const rateToUse = ev.unitRate > 0 ? ev.unitRate : lastKnownRate;
          if (rateToUse > 0) lastKnownRate = rateToUse;
          runningQty += ev.qty;
          runningValue += ev.qty * rateToUse;
        } else {
          if (runningQty > 1e-9) {
            const avgRate = runningValue / runningQty;
            const deductedQty = Math.min(ev.qty, runningQty);
            runningQty = Math.max(0, runningQty - deductedQty);
            runningValue = Math.max(0, runningValue - deductedQty * avgRate);
          }
        }
      }

      if (!capturedPeriodOpening) {
        periodOpeningQty = roundToPaise(runningQty);
        periodOpeningValuePaise = toPaise(runningValue);
      }
      closingQty = roundToPaise(runningQty);
      closingValuePaise = toPaise(runningValue);
    }

    totalOpeningPaise += periodOpeningValuePaise;
    totalClosingPaise += closingValuePaise;

    breakdown.push({
      itemId,
      itemName,
      openingQty: periodOpeningQty,
      openingValue: fromPaise(periodOpeningValuePaise),
      closingQty,
      closingValue: fromPaise(closingValuePaise),
      closingUnitRate:
        closingQty > 0 ? roundToPaise(fromPaise(closingValuePaise) / closingQty) : 0,
      methodUsed: method,
    });
  }

  const openingStockValue = fromPaise(totalOpeningPaise);
  const computedClosingStockValue = fromPaise(totalClosingPaise);
  const finalClosingStockValue = hasManualOverride
    ? roundToPaise(Number(manualClosingStockOverride))
    : computedClosingStockValue;

  return {
    method,
    openingStockValue,
    closingStockValue: finalClosingStockValue,
    computedClosingStockValue,
    isManualOverride: hasManualOverride,
    manualOverrideValue: hasManualOverride
      ? roundToPaise(Number(manualClosingStockOverride))
      : null,
    items: breakdown,
  };
}

// ============================================================================
// Pure Two-Tier Profit & Loss Computation Engine (Rule 39)
// ============================================================================

function classifyGroupToPlBucket(
  group: AnkeAccountGroup,
  groupsById: Map<string, AnkeAccountGroup>,
): AnkePlSectionBucket | null {
  // Walk ancestry chain to inspect exact standard group names/ids
  const chain: AnkeAccountGroup[] = [];
  let current: AnkeAccountGroup | undefined = group;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.push(current);
    const pid = getGroupParentId(current);
    current = pid ? groupsById.get(pid) : undefined;
  }

  for (const g of chain) {
    const idLower = g.id.toLowerCase();
    const nameLower = g.name.trim().toLowerCase();
    if (idLower.includes('purchase') || nameLower.includes('purchase')) {
      return 'PURCHASES';
    }
    if (idLower.includes('sales') || nameLower.includes('sales')) {
      return 'SALES';
    }
    if (
      idLower.includes('indirect_expense') ||
      nameLower === 'indirect expenses' ||
      nameLower === 'expenses (indirect)' ||
      nameLower.includes('indirect expense')
    ) {
      return 'INDIRECT_EXPENSES';
    }
    if (
      idLower.includes('indirect_income') ||
      nameLower === 'indirect incomes' ||
      nameLower === 'income (indirect)' ||
      nameLower.includes('indirect income')
    ) {
      return 'INDIRECT_INCOMES';
    }
    if (
      idLower.includes('direct_expense') ||
      nameLower === 'direct expenses' ||
      nameLower === 'expenses (direct)' ||
      nameLower.includes('direct expense')
    ) {
      return 'DIRECT_EXPENSES';
    }
    if (
      idLower.includes('direct_income') ||
      nameLower === 'direct incomes' ||
      nameLower === 'income (direct)' ||
      nameLower.includes('direct income')
    ) {
      return 'DIRECT_INCOMES';
    }
  }

  // Fallback based on canonical nature & affectsGrossProfit flag
  if (group.nature === 'EXPENSES') {
    return group.affectsGrossProfit ? 'DIRECT_EXPENSES' : 'INDIRECT_EXPENSES';
  }
  if (group.nature === 'INCOME') {
    return group.affectsGrossProfit ? 'DIRECT_INCOMES' : 'INDIRECT_INCOMES';
  }

  return null;
}

function resolveLedgerGroupForPl(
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

function isStockInHandGroup(
  group: AnkeAccountGroup | null,
  groupsById: Map<string, AnkeAccountGroup>,
): boolean {
  let cur: AnkeAccountGroup | undefined | null = group;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    const n = cur.name.trim().toLowerCase();
    const id = cur.id.toLowerCase();
    if (n.includes('stock-in-hand') || n === 'stock in hand' || id.includes('stock_in_hand')) {
      return true;
    }
    const pid = getGroupParentId(cur);
    cur = pid ? groupsById.get(pid) : null;
  }
  return false;
}

/**
 * Computes the complete Two-Tier Profit & Loss A/c (Trading Account -> Gross Profit/Loss,
 * Profit & Loss Account -> Net Profit/Loss) with Automated Stock Valuation (FIFO / Weighted Average)
 * and exact 0.01 paise reconciliation (Rules 31, 33, 39).
 */
export function computeProfitAndLossReport(
  input: AnkePlComputeInput,
): AnkeProfitAndLossReport {
  const fy = resolveFyBounds(input.fyKey, input.toDate || input.fromDate);
  const fromDate = normalizeIsoDate(input.fromDate) || fy.fyStart;
  const toDate = normalizeIsoDate(input.toDate) || fy.fyEnd;
  const valuationMethod: AnkeStockValuationMethod =
    input.stockValuationMethod ?? 'WEIGHTED_AVERAGE';

  const groupsByIdRaw = new Map<string, AnkeAccountGroup>();
  const groupsByNameLower = new Map<string, AnkeAccountGroup>();
  for (const g of input.groups) {
    groupsByIdRaw.set(g.id, g);
    groupsByNameLower.set(g.name.trim().toLowerCase(), g);
  }

  // Detect any fallback Opening Stock from Stock-in-Hand ledgers for accounts-only entities
  let fallbackOpeningStockPaise = 0;

  interface LedgerAccum {
    ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord;
    group: AnkeAccountGroup;
    bucket: AnkePlSectionBucket;
    debitPaise: number;
    creditPaise: number;
    voucherCount: number;
  }

  const plLedgerMap = new Map<string, LedgerAccum>();
  const plLedgerByNameLower = new Map<string, LedgerAccum>();

  for (const ledger of input.ledgers) {
    const grp = resolveLedgerGroupForPl(ledger, groupsByIdRaw, groupsByNameLower);
    if (!grp) continue;

    if (isStockInHandGroup(grp, groupsByIdRaw)) {
      const ob = Number(ledger.openingBalance ?? 0);
      const side = normalizeUpper(ledger.openingType);
      const obPaise = Math.abs(toPaise(ob));
      fallbackOpeningStockPaise += side === 'CR' ? -obPaise : obPaise;
      continue;
    }

    const bucket = classifyGroupToPlBucket(grp, groupsByIdRaw);
    if (!bucket) continue;

    const accum: LedgerAccum = {
      ledger,
      group: grp,
      bucket,
      debitPaise: 0,
      creditPaise: 0,
      voucherCount: 0,
    };
    plLedgerMap.set(ledger.id, accum);
    plLedgerByNameLower.set(ledger.name.trim().toLowerCase(), accum);
  }

  // Accumulate finalized vouchers strictly within [fromDate, toDate]
  let eligibleVoucherCount = 0;
  let excludedVoucherCount = 0;

  for (const voucher of input.vouchers) {
    if (!isVoucherEligibleForTrialBalance(voucher)) {
      excludedVoucherCount += 1;
      continue;
    }

    const vDate = normalizeIsoDate(voucher.date);
    if (!vDate || vDate < fromDate || vDate > toDate) continue;

    eligibleVoucherCount += 1;
    const entries: AnkePostingEntry[] = Array.isArray(voucher.entries)
      ? voucher.entries
      : [];
    const touched = new Set<string>();

    for (const entry of entries) {
      const paise = Math.abs(toPaise(entry.amount));
      if (paise === 0) continue;

      let accum = entry.ledgerId ? plLedgerMap.get(entry.ledgerId) : undefined;
      if (!accum && entry.ledgerName) {
        accum = plLedgerByNameLower.get(entry.ledgerName.trim().toLowerCase());
      }
      if (!accum) continue;

      if (normalizeUpper(entry.side) === 'DR') accum.debitPaise += paise;
      else accum.creditPaise += paise;

      touched.add(accum.ledger.id);
    }

    for (const lid of touched) {
      const a = plLedgerMap.get(lid);
      if (a) a.voucherCount += 1;
    }
  }

  // Compute automated stock valuation (Rule 31)
  const stockValuation = computeAutomatedStockValuation({
    stockItems: input.stockItems ?? [],
    vouchers: input.vouchers,
    method: valuationMethod,
    fyStart: fy.fyStart,
    fromDate,
    toDate,
    manualClosingStockOverride: input.manualClosingStockOverride,
    fallbackOpeningLedgerStock: fromPaise(Math.max(0, fallbackOpeningStockPaise)),
  });

  // Aggregate Gross & Net totals per bucket in exact paise
  let grossPurchasesPaise = 0;
  let purchaseReturnsPaise = 0;
  let netPurchasesPaise = 0;
  let directExpensesPaise = 0;

  let grossSalesPaise = 0;
  let salesReturnsPaise = 0;
  let netSalesPaise = 0;
  let directIncomesPaise = 0;

  let indirectExpensesPaise = 0;
  let indirectIncomesPaise = 0;

  const isDebitBucket = (b: AnkePlSectionBucket): boolean =>
    b === 'PURCHASES' || b === 'DIRECT_EXPENSES' || b === 'INDIRECT_EXPENSES';

  for (const acc of plLedgerMap.values()) {
    const netPaise = isDebitBucket(acc.bucket)
      ? acc.debitPaise - acc.creditPaise
      : acc.creditPaise - acc.debitPaise;

    if (acc.bucket === 'PURCHASES') {
      grossPurchasesPaise += acc.debitPaise;
      purchaseReturnsPaise += acc.creditPaise;
      netPurchasesPaise += netPaise;
    } else if (acc.bucket === 'DIRECT_EXPENSES') {
      directExpensesPaise += netPaise;
    } else if (acc.bucket === 'SALES') {
      grossSalesPaise += acc.creditPaise;
      salesReturnsPaise += acc.debitPaise;
      netSalesPaise += netPaise;
    } else if (acc.bucket === 'DIRECT_INCOMES') {
      directIncomesPaise += netPaise;
    } else if (acc.bucket === 'INDIRECT_EXPENSES') {
      indirectExpensesPaise += netPaise;
    } else if (acc.bucket === 'INDIRECT_INCOMES') {
      indirectIncomesPaise += netPaise;
    }
  }

  const openingStockPaise = toPaise(stockValuation.openingStockValue);
  const closingStockPaise = toPaise(stockValuation.closingStockValue);

  // Top Tier: Trading Account
  const tradingDebitBeforeGpPaise =
    openingStockPaise + netPurchasesPaise + directExpensesPaise;
  const tradingCreditBeforeGpPaise =
    netSalesPaise + directIncomesPaise + closingStockPaise;
  const grossProfitSignedPaise =
    tradingCreditBeforeGpPaise - tradingDebitBeforeGpPaise;
  const grossProfitCdPaise = grossProfitSignedPaise > 0 ? grossProfitSignedPaise : 0;
  const grossLossCdPaise = grossProfitSignedPaise < 0 ? -grossProfitSignedPaise : 0;
  const tradingTotalPaise = Math.max(
    tradingDebitBeforeGpPaise,
    tradingCreditBeforeGpPaise,
  );
  const cogsPaise =
    openingStockPaise + netPurchasesPaise + directExpensesPaise - closingStockPaise;

  // Bottom Tier: Profit & Loss Account
  const plDebitBeforeNpPaise = grossLossCdPaise + indirectExpensesPaise;
  const plCreditBeforeNpPaise = grossProfitCdPaise + indirectIncomesPaise;
  const netProfitSignedPaise = plCreditBeforeNpPaise - plDebitBeforeNpPaise;
  const netProfitPaise = netProfitSignedPaise > 0 ? netProfitSignedPaise : 0;
  const netLossPaise = netProfitSignedPaise < 0 ? -netProfitSignedPaise : 0;
  const plTotalPaise = Math.max(plDebitBeforeNpPaise, plCreditBeforeNpPaise);

  // Build structured Group -> Ledger hierarchies per bucket
  const groupBlocksMap = new Map<string, AnkePlGroupBlock>();
  const ledgersByIdOut = new Map<string, AnkePlLedgerLine>();

  for (const acc of plLedgerMap.values()) {
    const isDr = isDebitBucket(acc.bucket);
    const netPaise = isDr
      ? acc.debitPaise - acc.creditPaise
      : acc.creditPaise - acc.debitPaise;
    const grossPaise = isDr ? acc.debitPaise : acc.creditPaise;
    const returnPaise = isDr ? acc.creditPaise : acc.debitPaise;

    if (netPaise === 0 && grossPaise === 0 && returnPaise === 0) continue;

    const ledgerLine: AnkePlLedgerLine = {
      ledgerId: acc.ledger.id,
      ledgerName: acc.ledger.name,
      groupId: acc.group.id,
      groupName: acc.group.name,
      nature: acc.group.nature,
      bucket: acc.bucket,
      grossAmount: fromPaise(grossPaise),
      returnAdjustment: fromPaise(returnPaise),
      netAmount: fromPaise(netPaise),
      netPaise,
      percentOfNetSales: calcPercentOfNetSales(netPaise, netSalesPaise),
      voucherCount: acc.voucherCount,
    };

    ledgersByIdOut.set(ledgerLine.ledgerId, ledgerLine);

    let gBlock = groupBlocksMap.get(acc.group.id);
    if (!gBlock) {
      gBlock = {
        groupId: acc.group.id,
        groupName: acc.group.name,
        bucket: acc.bucket,
        nature: acc.group.nature,
        netAmount: 0,
        netPaise: 0,
        percentOfNetSales: 0,
        ledgers: [],
      };
      groupBlocksMap.set(acc.group.id, gBlock);
    }
    gBlock.netPaise += netPaise;
    gBlock.ledgers.push(ledgerLine);
  }

  for (const gb of groupBlocksMap.values()) {
    gb.netAmount = fromPaise(gb.netPaise);
    gb.percentOfNetSales = calcPercentOfNetSales(gb.netPaise, netSalesPaise);
    gb.ledgers.sort((a, b) => a.ledgerName.localeCompare(b.ledgerName));
  }

  const pickBucketGroups = (bucket: AnkePlSectionBucket): AnkePlGroupBlock[] =>
    Array.from(groupBlocksMap.values())
      .filter((g) => g.bucket === bucket)
      .sort((a, b) => a.groupName.localeCompare(b.groupName));

  return {
    fyKey: fy.fyKey,
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    fromDate,
    toDate,
    stockValuation,

    openingStock: fromPaise(openingStockPaise),
    closingStock: fromPaise(closingStockPaise),
    grossPurchases: fromPaise(grossPurchasesPaise),
    purchaseReturnsDebitNotes: fromPaise(purchaseReturnsPaise),
    netPurchases: fromPaise(netPurchasesPaise),
    directExpensesTotal: fromPaise(directExpensesPaise),
    grossSales: fromPaise(grossSalesPaise),
    salesReturnsCreditNotes: fromPaise(salesReturnsPaise),
    netSales: fromPaise(netSalesPaise),
    directIncomesTotal: fromPaise(directIncomesPaise),
    costOfGoodsSold: fromPaise(cogsPaise),

    grossProfitCd: fromPaise(grossProfitCdPaise),
    grossLossCd: fromPaise(grossLossCdPaise),
    grossProfitSigned: fromPaise(grossProfitSignedPaise),
    grossProfitPercent: calcPercentOfNetSales(grossProfitSignedPaise, netSalesPaise),
    tradingAccountTotal: fromPaise(tradingTotalPaise),

    indirectExpensesTotal: fromPaise(indirectExpensesPaise),
    indirectIncomesTotal: fromPaise(indirectIncomesPaise),
    netProfit: fromPaise(netProfitPaise),
    netLoss: fromPaise(netLossPaise),
    netProfitSigned: fromPaise(netProfitSignedPaise),
    netProfitPercent: calcPercentOfNetSales(netProfitSignedPaise, netSalesPaise),
    profitAndLossTotal: fromPaise(plTotalPaise),

    purchaseGroups: pickBucketGroups('PURCHASES'),
    directExpenseGroups: pickBucketGroups('DIRECT_EXPENSES'),
    salesGroups: pickBucketGroups('SALES'),
    directIncomeGroups: pickBucketGroups('DIRECT_INCOMES'),
    indirectExpenseGroups: pickBucketGroups('INDIRECT_EXPENSES'),
    indirectIncomeGroups: pickBucketGroups('INDIRECT_INCOMES'),
    groupsById: groupBlocksMap,
    ledgersById: ledgersByIdOut,

    eligibleVoucherCount,
    excludedVoucherCount,
  };
}

// ============================================================================
// Alt+C Columnar Period Comparison & Rule 49 Budget Variance Engine
// ============================================================================

export function computeColumnarPeriodComparison(params: {
  mode: AnkePlComparisonMode;
  title: string;
  baseLabel: string;
  compareLabel: string;
  baseReport: AnkeProfitAndLossReport;
  compareReport: AnkeProfitAndLossReport;
}): AnkePlColumnarComparisonResult {
  const { mode, title, baseLabel, compareLabel, baseReport, compareReport } = params;

  const makeRow = (
    rowKey: string,
    label: string,
    kind: 'SECTION' | 'LINE' | 'SUMMARY',
    baseAmount: number,
    compareAmount: number,
    isExpenseOrCost: boolean,
  ): AnkePlComparisonRow => {
    const varianceAmount = roundToPaise(baseAmount - compareAmount);
    const variancePercent =
      Math.abs(compareAmount) >= 0.005
        ? roundToPaise((varianceAmount / Math.abs(compareAmount)) * 100)
        : null;
    const isFavorable =
      kind === 'SECTION' || Math.abs(varianceAmount) < 0.005
        ? null
        : isExpenseOrCost
          ? varianceAmount < 0
          : varianceAmount > 0;
    return {
      rowKey,
      label,
      kind,
      isExpenseOrCost,
      baseAmount: roundToPaise(baseAmount),
      compareAmount: roundToPaise(compareAmount),
      varianceAmount,
      variancePercent,
      isFavorable,
    };
  };

  const rows: AnkePlComparisonRow[] = [
    makeRow('sec_trading', 'Trading Account (Top Tier)', 'SECTION', 0, 0, false),
    makeRow('sales', 'Net Sales (Less Credit Notes)', 'LINE', baseReport.netSales, compareReport.netSales, false),
    makeRow('direct_inc', 'Direct Incomes', 'LINE', baseReport.directIncomesTotal, compareReport.directIncomesTotal, false),
    makeRow('open_stock', 'Opening Stock', 'LINE', baseReport.openingStock, compareReport.openingStock, true),
    makeRow('purchases', 'Net Purchases (Less Debit Notes)', 'LINE', baseReport.netPurchases, compareReport.netPurchases, true),
    makeRow('direct_exp', 'Direct Expenses', 'LINE', baseReport.directExpensesTotal, compareReport.directExpensesTotal, true),
    makeRow('close_stock', 'Closing Stock', 'LINE', baseReport.closingStock, compareReport.closingStock, false),
    makeRow('cogs', 'Cost of Goods Sold (COGS)', 'SUMMARY', baseReport.costOfGoodsSold, compareReport.costOfGoodsSold, true),
    makeRow(
      'gross_profit',
      'Gross Profit / (Loss)',
      'SUMMARY',
      baseReport.grossProfitSigned,
      compareReport.grossProfitSigned,
      false,
    ),
    makeRow('sec_pl', 'Profit & Loss Account (Bottom Tier)', 'SECTION', 0, 0, false),
    makeRow(
      'indirect_inc',
      'Indirect Incomes',
      'LINE',
      baseReport.indirectIncomesTotal,
      compareReport.indirectIncomesTotal,
      false,
    ),
    makeRow(
      'indirect_exp',
      'Indirect Expenses',
      'LINE',
      baseReport.indirectExpensesTotal,
      compareReport.indirectExpensesTotal,
      true,
    ),
    makeRow(
      'net_profit',
      'Net Profit / (Loss)',
      'SUMMARY',
      baseReport.netProfitSigned,
      compareReport.netProfitSigned,
      false,
    ),
  ];

  return {
    mode,
    title,
    baseLabel,
    compareLabel,
    varianceLabel: 'Variance (₹ / %)',
    rows,
  };
}

function estimateMonthsInRange(fromDate: string, toDate: string): number {
  const from = new Date(`${fromDate}T00:00:00Z`);
  const to = new Date(`${toDate}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) {
    return 12;
  }
  const months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
    (to.getUTCMonth() - from.getUTCMonth()) +
    1;
  return Math.max(1, Math.min(12, months));
}

function resolveProratedBudgetLimit(
  budget: AnkeBudgetRecord,
  fromDate: string,
  toDate: string,
): number {
  const monthsCovered = estimateMonthsInRange(fromDate, toDate);
  if (budget.periodType === 'MONTHLY') {
    return roundToPaise(budget.limitAmount * monthsCovered);
  }
  if (budget.periodType === 'QUARTERLY') {
    return roundToPaise((budget.limitAmount / 3) * monthsCovered);
  }
  // ANNUAL
  return roundToPaise((budget.limitAmount / 12) * monthsCovered);
}

/**
 * Computes Actual vs Budget Variance across all active P&L budgets (`Rule 49`).
 */
export function computeBudgetVarianceComparison(params: {
  report: AnkeProfitAndLossReport;
  budgets: AnkeBudgetRecord[];
  groups: AnkeAccountGroup[];
}): AnkePlBudgetVarianceResult {
  const { report, budgets, groups } = params;
  const groupsById = new Map(groups.map((g) => [g.id, g]));

  const activeFyBudgets = budgets.filter(
    (b) => b.active !== false && normalizeFyKey(b.fyKey) === report.fyKey,
  );

  const rows: AnkePlBudgetVarianceRow[] = [];
  let totalBudgetIncomePaise = 0;
  let totalActualIncomePaise = 0;
  let totalBudgetExpensePaise = 0;
  let totalActualExpensePaise = 0;

  const isDescendantOf = (groupId: string, ancestorId: string): boolean => {
    let cur = groupsById.get(groupId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (cur.id === ancestorId) return true;
      seen.add(cur.id);
      const pid = getGroupParentId(cur);
      cur = pid ? groupsById.get(pid) : undefined;
    }
    return false;
  };

  for (const b of activeFyBudgets) {
    const budgetAmount = resolveProratedBudgetLimit(b, report.fromDate, report.toDate);
    let actualPaise = 0;
    let bucket: AnkePlSectionBucket | null = null;

    if (b.targetType === 'LEDGER') {
      const lm = report.ledgersById.get(b.targetId);
      if (lm) {
        actualPaise = lm.netPaise;
        bucket = lm.bucket;
      }
    } else {
      const targetGroup = groupsById.get(b.targetId);
      if (targetGroup) {
        bucket = classifyGroupToPlBucket(targetGroup, groupsById);
      }
      if (b.includeSubGroups) {
        for (const lm of report.ledgersById.values()) {
          if (isDescendantOf(lm.groupId, b.targetId)) {
            actualPaise += lm.netPaise;
            if (!bucket) bucket = lm.bucket;
          }
        }
      } else {
        const gb = report.groupsById.get(b.targetId);
        if (gb) {
          actualPaise = gb.netPaise;
          bucket = gb.bucket;
        }
      }
    }

    if (!bucket) continue;

    const isIncome =
      bucket === 'SALES' ||
      bucket === 'DIRECT_INCOMES' ||
      bucket === 'INDIRECT_INCOMES';
    const actualAmount = fromPaise(actualPaise);
    const budgetPaise = toPaise(budgetAmount);

    if (isIncome) {
      totalBudgetIncomePaise += budgetPaise;
      totalActualIncomePaise += actualPaise;
    } else {
      totalBudgetExpensePaise += budgetPaise;
      totalActualExpensePaise += actualPaise;
    }

    // Favourable variance is positive: Income (Actual - Budget), Expense (Budget - Actual)
    const variancePaise = isIncome
      ? actualPaise - budgetPaise
      : budgetPaise - actualPaise;
    const varianceAmount = fromPaise(variancePaise);
    const variancePercent =
      budgetPaise > 0 ? roundToPaise((variancePaise / budgetPaise) * 100) : null;

    const status: 'FAVOURABLE' | 'UNFAVOURABLE' | 'ON_TRACK' =
      Math.abs(variancePaise) === 0
        ? 'ON_TRACK'
        : variancePaise > 0
          ? 'FAVOURABLE'
          : 'UNFAVOURABLE';

    rows.push({
      rowKey: `budget:${b.id}`,
      label: b.name || b.targetName,
      targetType: b.targetType,
      targetId: b.targetId,
      bucket,
      budgetAmount,
      actualAmount,
      varianceAmount,
      variancePercent,
      status,
    });
  }

  const budgetNetProfitPaise = totalBudgetIncomePaise - totalBudgetExpensePaise;
  const actualNetProfitPaise = totalActualIncomePaise - totalActualExpensePaise;

  return {
    title: 'Actual vs Budget Variance',
    periodLabel: `${formatIsoToDisplayDate(report.fromDate)} to ${formatIsoToDisplayDate(report.toDate)}`,
    rows,
    totalBudgetIncome: fromPaise(totalBudgetIncomePaise),
    totalActualIncome: fromPaise(totalActualIncomePaise),
    totalBudgetExpense: fromPaise(totalBudgetExpensePaise),
    totalActualExpense: fromPaise(totalActualExpensePaise),
    budgetNetProfit: fromPaise(budgetNetProfitPaise),
    actualNetProfit: fromPaise(actualNetProfitPaise),
    netProfitVariance: fromPaise(actualNetProfitPaise - budgetNetProfitPaise),
  };
}

// ============================================================================
// Rule 91 Sanitized CSV & A4 Print Sheet Builders
// ============================================================================

export function exportProfitAndLossToCsv(params: {
  report: AnkeProfitAndLossReport;
  detailMode: AnkePlDetailMode;
  showPercentOfSales: boolean;
  companyName?: string;
  comparison?: AnkePlColumnarComparisonResult | null;
  budgetComparison?: AnkePlBudgetVarianceResult | null;
}): string {
  const {
    report,
    detailMode,
    showPercentOfSales,
    companyName = 'Anke Cloud OS Enterprise',
    comparison = null,
    budgetComparison = null,
  } = params;

  const lines: string[] = [];

  if (budgetComparison) {
    lines.push(
      [
        sanitizeCsvCell(companyName),
        sanitizeCsvCell(budgetComparison.title),
        sanitizeCsvCell(budgetComparison.periodLabel),
      ].join(','),
    );
    lines.push(
      ['Budget Head', 'Type', 'Budget (INR)', 'Actual (INR)', 'Variance (INR)', 'Variance (%)', 'Status']
        .map((h) => sanitizeCsvCell(h))
        .join(','),
    );
    for (const r of budgetComparison.rows) {
      lines.push(
        [
          r.label,
          r.targetType,
          r.budgetAmount.toFixed(2),
          r.actualAmount.toFixed(2),
          r.varianceAmount.toFixed(2),
          r.variancePercent === null ? '' : `${r.variancePercent.toFixed(2)}%`,
          r.status,
        ]
          .map((c) => sanitizeCsvCell(c))
          .join(','),
      );
    }
    return lines.join('\r\n');
  }

  if (comparison) {
    lines.push(
      [
        sanitizeCsvCell(companyName),
        sanitizeCsvCell(`Profit & Loss Comparison — ${comparison.title}`),
      ].join(','),
    );
    lines.push(
      [
        'Particulars',
        `${comparison.baseLabel} (INR)`,
        `${comparison.compareLabel} (INR)`,
        'Variance (INR)',
        'Variance (%)',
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
          r.varianceAmount.toFixed(2),
          r.variancePercent === null ? '' : `${r.variancePercent.toFixed(2)}%`,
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
      sanitizeCsvCell('Profit & Loss Account'),
      sanitizeCsvCell(`FY ${report.fyKey.replace('_', '-')}`),
      sanitizeCsvCell(
        `${formatIsoToDisplayDate(report.fromDate)} to ${formatIsoToDisplayDate(report.toDate)}`,
      ),
      sanitizeCsvCell(
        `Stock Valuation: ${report.stockValuation.isManualOverride ? 'Manual Override' : report.stockValuation.method}`,
      ),
    ].join(','),
  );

  const headers = ['Tier', 'Side', 'Particulars', 'Amount (INR)'];
  if (showPercentOfSales) headers.push('% of Net Sales');
  lines.push(headers.map((h) => sanitizeCsvCell(h)).join(','));

  const pushRow = (
    tier: string,
    side: string,
    label: string,
    amount: number,
    pct?: number,
  ): void => {
    const cols: unknown[] = [tier, side, label, amount.toFixed(2)];
    if (showPercentOfSales) {
      cols.push(
        pct !== undefined
          ? `${pct.toFixed(2)}%`
          : `${calcPercentOfNetSales(toPaise(amount), toPaise(report.netSales)).toFixed(2)}%`,
      );
    }
    lines.push(cols.map((c) => sanitizeCsvCell(c)).join(','));
  };

  const pushGroupBlocks = (
    tier: string,
    side: string,
    blocks: AnkePlGroupBlock[],
  ): void => {
    for (const g of blocks) {
      pushRow(tier, side, g.groupName, g.netAmount, g.percentOfNetSales);
      if (detailMode === 'DETAILED') {
        for (const l of g.ledgers) {
          pushRow(tier, side, `  ${l.ledgerName}`, l.netAmount, l.percentOfNetSales);
        }
      }
    }
  };

  // Top Tier: Trading Account
  pushRow('Trading Account', 'Debit', 'Opening Stock', report.openingStock);
  pushGroupBlocks('Trading Account', 'Debit', report.purchaseGroups);
  pushGroupBlocks('Trading Account', 'Debit', report.directExpenseGroups);
  if (report.grossProfitCd > 0) {
    pushRow('Trading Account', 'Debit', 'Gross Profit c/d', report.grossProfitCd, report.grossProfitPercent);
  }
  pushGroupBlocks('Trading Account', 'Credit', report.salesGroups);
  pushGroupBlocks('Trading Account', 'Credit', report.directIncomeGroups);
  pushRow('Trading Account', 'Credit', 'Closing Stock', report.closingStock);
  if (report.grossLossCd > 0) {
    pushRow('Trading Account', 'Credit', 'Gross Loss c/d', report.grossLossCd, report.grossProfitPercent);
  }
  pushRow('Trading Account', 'Total', 'Trading Account Total', report.tradingAccountTotal);

  // Bottom Tier: Profit & Loss Account
  if (report.grossLossCd > 0) {
    pushRow('Profit & Loss', 'Debit', 'Gross Loss b/d', report.grossLossCd, report.grossProfitPercent);
  }
  pushGroupBlocks('Profit & Loss', 'Debit', report.indirectExpenseGroups);
  if (report.netProfit > 0) {
    pushRow('Profit & Loss', 'Debit', 'Net Profit', report.netProfit, report.netProfitPercent);
  }
  if (report.grossProfitCd > 0) {
    pushRow('Profit & Loss', 'Credit', 'Gross Profit b/d', report.grossProfitCd, report.grossProfitPercent);
  }
  pushGroupBlocks('Profit & Loss', 'Credit', report.indirectIncomeGroups);
  if (report.netLoss > 0) {
    pushRow('Profit & Loss', 'Credit', 'Net Loss', report.netLoss, report.netProfitPercent);
  }
  pushRow('Profit & Loss', 'Total', 'Profit & Loss Total', report.profitAndLossTotal);

  return lines.join('\r\n');
}

export function renderProfitAndLossPrintSheetHtml(params: {
  companyName: string;
  report: AnkeProfitAndLossReport;
  detailMode: AnkePlDetailMode;
  showPercentOfSales: boolean;
  comparison?: AnkePlColumnarComparisonResult | null;
  budgetComparison?: AnkePlBudgetVarianceResult | null;
}): string {
  const {
    companyName,
    report,
    detailMode,
    showPercentOfSales,
    comparison = null,
    budgetComparison = null,
  } = params;

  const periodStr = `FY ${report.fyKey.replace('_', '-')} · ${formatIsoToDisplayDate(report.fromDate)} to ${formatIsoToDisplayDate(report.toDate)}`;

  if (budgetComparison) {
    return `
      <div class="anke-pl-print-sheet" aria-hidden="true">
        <div style="text-align:center;margin-bottom:10px;">
          <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
          <div style="font-size:11pt;font-weight:600;">${escapeAnkeHtml(budgetComparison.title)}</div>
          <div style="font-size:9pt;">${escapeAnkeHtml(budgetComparison.periodLabel)}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Budget Head</th>
              <th class="is-num">Budget (₹)</th>
              <th class="is-num">Actual (₹)</th>
              <th class="is-num">Variance (₹)</th>
              <th class="is-num">Variance (%)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${budgetComparison.rows
              .map(
                (r) => `<tr>
                  <td>${escapeAnkeHtml(r.label)}</td>
                  <td class="is-num">${escapeAnkeHtml(formatAmountText(r.budgetAmount))}</td>
                  <td class="is-num">${escapeAnkeHtml(formatAmountText(r.actualAmount))}</td>
                  <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.varianceAmount))}</td>
                  <td class="is-num">${escapeAnkeHtml(formatPct(r.variancePercent))}</td>
                  <td>${escapeAnkeHtml(r.status)}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (comparison) {
    return `
      <div class="anke-pl-print-sheet" aria-hidden="true">
        <div style="text-align:center;margin-bottom:10px;">
          <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
          <div style="font-size:11pt;font-weight:600;">Profit &amp; Loss Comparison — ${escapeAnkeHtml(comparison.title)}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Particulars</th>
              <th class="is-num">${escapeAnkeHtml(comparison.baseLabel)} (₹)</th>
              <th class="is-num">${escapeAnkeHtml(comparison.compareLabel)} (₹)</th>
              <th class="is-num">Variance (₹)</th>
              <th class="is-num">Variance (%)</th>
            </tr>
          </thead>
          <tbody>
            ${comparison.rows
              .map((r) =>
                r.kind === 'SECTION'
                  ? `<tr><td colspan="5"><strong>${escapeAnkeHtml(r.label)}</strong></td></tr>`
                  : `<tr>
                      <td>${r.kind === 'SUMMARY' ? `<strong>${escapeAnkeHtml(r.label)}</strong>` : escapeAnkeHtml(r.label)}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.baseAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.compareAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.varianceAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatPct(r.variancePercent))}</td>
                    </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const rowsHtml: string[] = [];
  const addLine = (label: string, amount: number, isBold = false, indent = 0): void => {
    const pct = calcPercentOfNetSales(toPaise(amount), toPaise(report.netSales));
    rowsHtml.push(`
      <tr>
        <td style="padding-left:${6 + indent * 14}px;${isBold ? 'font-weight:700;' : ''}">${escapeAnkeHtml(label)}</td>
        <td class="is-num" style="${isBold ? 'font-weight:700;' : ''}">${escapeAnkeHtml(formatSignedAmount(amount))}</td>
        ${showPercentOfSales ? `<td class="is-num">${escapeAnkeHtml(formatPct(pct))}</td>` : ''}
      </tr>
    `);
  };

  const addGroups = (blocks: AnkePlGroupBlock[]): void => {
    for (const g of blocks) {
      addLine(g.groupName, g.netAmount, true, 0);
      if (detailMode === 'DETAILED') {
        for (const l of g.ledgers) addLine(l.ledgerName, l.netAmount, false, 1);
      }
    }
  };

  rowsHtml.push(`<tr><td colspan="${showPercentOfSales ? 3 : 2}"><strong>I. Trading Account</strong></td></tr>`);
  addGroups(report.salesGroups);
  addGroups(report.directIncomeGroups);
  addLine('Opening Stock', report.openingStock, false, 0);
  addGroups(report.purchaseGroups);
  addGroups(report.directExpenseGroups);
  addLine('Less: Closing Stock', -report.closingStock, false, 0);
  addLine('Cost of Goods Sold (COGS)', report.costOfGoodsSold, true, 0);
  addLine(
    report.grossProfitSigned >= 0 ? 'Gross Profit c/d' : 'Gross Loss c/d',
    report.grossProfitSigned,
    true,
    0,
  );
  rowsHtml.push(`<tr><td colspan="${showPercentOfSales ? 3 : 2}"><strong>II. Profit &amp; Loss Account</strong></td></tr>`);
  addGroups(report.indirectIncomeGroups);
  addGroups(report.indirectExpenseGroups);
  addLine(
    report.netProfitSigned >= 0 ? 'Net Profit' : 'Net Loss',
    report.netProfitSigned,
    true,
    0,
  );

  return `
    <div class="anke-pl-print-sheet" aria-hidden="true">
      <div style="text-align:center;margin-bottom:10px;">
        <div style="font-size:14pt;font-weight:700;">${escapeAnkeHtml(companyName)}</div>
        <div style="font-size:11pt;font-weight:600;">Trading and Profit &amp; Loss Account</div>
        <div style="font-size:9pt;">${escapeAnkeHtml(periodStr)} · Stock Valuation: ${escapeAnkeHtml(report.stockValuation.isManualOverride ? 'Manual Override' : report.stockValuation.method)}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Particulars</th>
            <th class="is-num">Amount (₹)</th>
            ${showPercentOfSales ? '<th class="is-num">% of Net Sales</th>' : ''}
          </tr>
        </thead>
        <tbody>${rowsHtml.join('')}</tbody>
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
// Interactive Full-Width Profit & Loss Screen (Rules 1, 2, 3, 18, 19, 31, 49, 100)
// ============================================================================

type PlDrillLevel =
  | 'PL_SUMMARY'
  | 'GROUP_BREAKUP'
  | 'LEDGER_MONTHLY'
  | 'LEDGER_VOUCHERS';

interface PlNavigableRow {
  rowKey: string;
  side: 'DEBIT' | 'CREDIT' | 'VERTICAL';
  tier: 'TRADING' | 'PL';
  kind: 'GROUP' | 'LEDGER' | 'STOCK' | 'DERIVED';
  label: string;
  amount: number;
  pctOfSales: number;
  groupId?: string;
  ledgerId?: string;
  isLoss?: boolean;
  indent?: number;
}

interface ComparisonDrawerItem {
  id: AnkePlComparisonMode;
  label: string;
  subtitle: string;
  badge: string;
}

export async function openProfitAndLossScreen(
  container: HTMLElement,
  options: AnkeProfitAndLossScreenOptions = {},
): Promise<AnkeProfitAndLossScreenHandle> {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId ?? activeCtx?.companyId ?? 'CMP_00001',
  );
  const companyName = options.companyName ?? activeCtx?.name ?? 'Anke Cloud OS Enterprise';

  const initialFy = resolveFyBounds(options.fyKey, options.toDate || options.fromDate);
  let activeFyKey = initialFy.fyKey;
  let activeFromDate = normalizeIsoDate(options.fromDate) || initialFy.fyStart;
  let activeToDate = normalizeIsoDate(options.toDate) || initialFy.fyEnd;

  let layoutMode: AnkePlLayoutMode = options.initialLayoutMode ?? 'HORIZONTAL_T_FORM';
  let detailMode: AnkePlDetailMode = options.initialDetailMode ?? 'CONDENSED';
  let showPercentOfSales = options.initialShowPercentOfSales ?? false;
  let manualClosingStockOverride: number | null =
    options.initialManualClosingStockOverride ?? null;
  let comparisonMode: AnkePlComparisonMode = 'NONE';

  let showF12Bar = false;
  let showDateBar = false;
  let isComparisonDrawerOpen = false;
  let activeNavIndex = 0;

  // 4-Level Drill-Down State
  let drillLevel: PlDrillLevel = 'PL_SUMMARY';
  let activeGroupId: string | null = null;
  let activeLedgerId: string | null = null;
  let activeMonthKey: string | null = null;

  // Loaded Data
  let loadedGroups: AnkeAccountGroup[] = [];
  let loadedLedgers: AnkeLedgerMasterRecord[] = [];
  let ledgersById = new Map<string, AnkeLedgerMasterRecord>();
  let loadedVouchers: AnkeVoucherRecord[] = [];
  let loadedStockItems: Record<string, unknown>[] = [];
  let loadedBudgets: AnkeBudgetRecord[] = [];
  let activeValuationMethod: AnkeStockValuationMethod = 'WEIGHTED_AVERAGE';

  let report: AnkeProfitAndLossReport | null = null;
  let activeComparison: AnkePlColumnarComparisonResult | null = null;
  let activeBudgetComparison: AnkePlBudgetVarianceResult | null = null;
  let currentNavRows: PlNavigableRow[] = [];
  let currentMonthlySummary: AnkeTrialBalanceMonthlySummary | null = null;
  let currentLedgerVouchers: AnkeTrialBalanceLedgerVouchersResult | null = null;

  // UI Handles
  let shellHandles: AnkeShellHandles | null = null;
  let activeTableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let comparisonDrawerHandle: AnkeFuzzySelectionHandle<ComparisonDrawerItem> | null = null;
  let keyboardController: AnkeKeyboardController | null = null;
  let destroyed = false;

  const computeCurrentReport = (): void => {
    report = computeProfitAndLossReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      manualClosingStockOverride,
      fromDate: activeFromDate,
      toDate: activeToDate,
      fyKey: activeFyKey,
    });
  };

  const loadVaultData = async (): Promise<void> => {
    const [ledgerBundle, vouchersFile, inventoryFile, f11Config, budgets] =
      await Promise.all([
        loadAllLedgers(companyId, { vault }),
        vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
          fy: activeFyKey,
        }),
        vault.loadVaultPartition<AnkeInventoryFile>(companyId, 'inventory'),
        loadCompanyFeatureConfig(companyId, { vault }),
        loadBudgets(companyId, { vault }).catch(() => [] as AnkeBudgetRecord[]),
      ]);

    loadedGroups = ledgerBundle.groups;
    loadedLedgers = ledgerBundle.ledgers;
    ledgersById = new Map(loadedLedgers.map((l) => [l.id, l]));
    loadedVouchers =
      ((vouchersFile?.vouchers || []) as unknown as AnkeVoucherRecord[]) ?? [];
    loadedStockItems = Array.isArray(inventoryFile?.stockItems)
      ? inventoryFile.stockItems
      : [];
    loadedBudgets = budgets;
    activeValuationMethod =
      f11Config?.stockValuationMethod ?? getStockValuationMethod(companyId);

    computeCurrentReport();
  };

  const applyComparisonMode = async (mode: AnkePlComparisonMode): Promise<void> => {
    comparisonMode = mode;
    activeComparison = null;
    activeBudgetComparison = null;

    if (!report || mode === 'NONE') {
      renderWorkspace();
      return;
    }

    const fy = resolveFyBounds(activeFyKey);
    const y0 = fy.startYear;
    const y1 = fy.startYear + 1;

    if (mode === 'ACTUAL_VS_BUDGET') {
      activeBudgetComparison = computeBudgetVarianceComparison({
        report,
        budgets: loadedBudgets,
        groups: loadedGroups,
      });
      drillLevel = 'PL_SUMMARY';
      showToast('Loaded Actual vs Budget Variance (Alt+C)', 'info', 2000);
      renderWorkspace();
      return;
    }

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
      const priorReport = computeProfitAndLossReport({
        ledgers: loadedLedgers,
        groups: loadedGroups,
        vouchers: priorVouchers,
        stockItems: loadedStockItems,
        stockValuationMethod: activeValuationMethod,
        fromDate: `${priorStart}-04-01`,
        toDate: `${y0}-03-31`,
        fyKey: priorFyKey,
      });

      activeComparison = computeColumnarPeriodComparison({
        mode,
        title: `FY ${activeFyKey.replace('_', '-')} vs FY ${priorFyKey.replace('_', '-')}`,
        baseLabel: `FY ${activeFyKey.replace('_', '-')}`,
        compareLabel: `FY ${priorFyKey.replace('_', '-')}`,
        baseReport: report,
        compareReport: priorReport,
      });
      drillLevel = 'PL_SUMMARY';
      showToast(`Comparing FY ${activeFyKey.replace('_', '-')} vs FY ${priorFyKey.replace('_', '-')}`, 'info', 2000);
      renderWorkspace();
      return;
    }

    const periodPairs: Record<
      Exclude<AnkePlComparisonMode, 'NONE' | 'CURRENT_VS_PRIOR_FY' | 'ACTUAL_VS_BUDGET'>,
      {
        title: string;
        baseLabel: string;
        baseFrom: string;
        baseTo: string;
        compareLabel: string;
        compareFrom: string;
        compareTo: string;
      }
    > = {
      Q1_VS_Q2: {
        title: `Q2 vs Q1 (FY ${activeFyKey.replace('_', '-')})`,
        baseLabel: `Q2 (Jul–Sep ${y0})`,
        baseFrom: `${y0}-07-01`,
        baseTo: `${y0}-09-30`,
        compareLabel: `Q1 (Apr–Jun ${y0})`,
        compareFrom: `${y0}-04-01`,
        compareTo: `${y0}-06-30`,
      },
      Q2_VS_Q3: {
        title: `Q3 vs Q2 (FY ${activeFyKey.replace('_', '-')})`,
        baseLabel: `Q3 (Oct–Dec ${y0})`,
        baseFrom: `${y0}-10-01`,
        baseTo: `${y0}-12-31`,
        compareLabel: `Q2 (Jul–Sep ${y0})`,
        compareFrom: `${y0}-07-01`,
        compareTo: `${y0}-09-30`,
      },
      Q3_VS_Q4: {
        title: `Q4 vs Q3 (FY ${activeFyKey.replace('_', '-')})`,
        baseLabel: `Q4 (Jan–Mar ${y1})`,
        baseFrom: `${y1}-01-01`,
        baseTo: `${y1}-03-31`,
        compareLabel: `Q3 (Oct–Dec ${y0})`,
        compareFrom: `${y0}-10-01`,
        compareTo: `${y0}-12-31`,
      },
      H1_VS_H2: {
        title: `H2 vs H1 (FY ${activeFyKey.replace('_', '-')})`,
        baseLabel: `H2 (Oct ${y0}–Mar ${y1})`,
        baseFrom: `${y0}-10-01`,
        baseTo: `${y1}-03-31`,
        compareLabel: `H1 (Apr–Sep ${y0})`,
        compareFrom: `${y0}-04-01`,
        compareTo: `${y0}-09-30`,
      },
    };

    const spec = periodPairs[mode];
    const baseSub = computeProfitAndLossReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      fromDate: spec.baseFrom,
      toDate: spec.baseTo,
      fyKey: activeFyKey,
    });
    const compareSub = computeProfitAndLossReport({
      ledgers: loadedLedgers,
      groups: loadedGroups,
      vouchers: loadedVouchers,
      stockItems: loadedStockItems,
      stockValuationMethod: activeValuationMethod,
      fromDate: spec.compareFrom,
      toDate: spec.compareTo,
      fyKey: activeFyKey,
    });

    activeComparison = computeColumnarPeriodComparison({
      mode,
      title: spec.title,
      baseLabel: spec.baseLabel,
      compareLabel: spec.compareLabel,
      baseReport: baseSub,
      compareReport: compareSub,
    });
    drillLevel = 'PL_SUMMARY';
    showToast(`Columnar Comparison active: ${spec.title}`, 'info', 2000);
    renderWorkspace();
  };

  let comparisonDrawerUnmount: (() => void) | null = null;

  const closeComparisonDrawer = (): void => {
    if (!isComparisonDrawerOpen) return;
    isComparisonDrawerOpen = false;
    comparisonDrawerHandle?.destroy();
    comparisonDrawerHandle = null;
    comparisonDrawerUnmount?.();
    comparisonDrawerUnmount = null;
    const el = container.querySelector('.anke-pl-cmp-drawer') as HTMLElement | null;
    if (el) el.remove();
  };

  const openComparisonDrawer = (): void => {
    closeComparisonDrawer();
    isComparisonDrawerOpen = true;

    const drawer = document.createElement('div');
    drawer.className = 'anke-left-drawer anke-pl-cmp-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Alt+C Columnar & Budget Variance Comparison');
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
    comparisonDrawerUnmount = mountAnkeMagicRailDrawer(drawer, container);

    const items: ComparisonDrawerItem[] = [
      {
        id: 'NONE',
        label: 'Single Period (Standard P&L)',
        subtitle: 'Exit comparison and return to standard Trading & P&L',
        badge: comparisonMode === 'NONE' ? 'ACTIVE' : 'STANDARD',
      },
      {
        id: 'Q1_VS_Q2',
        label: 'Q1 vs Q2 Comparison',
        subtitle: 'Compare Apr–Jun against Jul–Sep with Variance (₹ / %)',
        badge: 'QUARTERLY',
      },
      {
        id: 'Q2_VS_Q3',
        label: 'Q2 vs Q3 Comparison',
        subtitle: 'Compare Jul–Sep against Oct–Dec with Variance (₹ / %)',
        badge: 'QUARTERLY',
      },
      {
        id: 'Q3_VS_Q4',
        label: 'Q3 vs Q4 Comparison',
        subtitle: 'Compare Oct–Dec against Jan–Mar with Variance (₹ / %)',
        badge: 'QUARTERLY',
      },
      {
        id: 'H1_VS_H2',
        label: 'H1 vs H2 Half-Yearly Comparison',
        subtitle: 'Compare First Half (Apr–Sep) vs Second Half (Oct–Mar)',
        badge: 'HALF-YEAR',
      },
      {
        id: 'CURRENT_VS_PRIOR_FY',
        label: 'Current FY vs Prior FY',
        subtitle: 'Year-over-Year full statement variance analysis',
        badge: 'YoY',
      },
      {
        id: 'ACTUAL_VS_BUDGET',
        label: 'Actual vs Budget Variance',
        subtitle: `${loadedBudgets.length} configured budget(s) for FY ${activeFyKey.replace('_', '-')}`,
        badge: 'BUDGET',
      },
    ];

    comparisonDrawerHandle = renderFuzzySelectionList<ComparisonDrawerItem>(listHost, items, {
      title: 'Alt+C · Columnar & Budget Comparison',
      overlayMode: 'inline',
      getLabel: (item) => item.label,
      getSubtitle: (item) => item.subtitle,
      searchFields: (item) => [item.label, item.subtitle, item.badge],
      getContextHint: (item): AnkeFuzzyContextHint => ({
        title: item.label,
        liveBalance: item.badge,
        lines: [{ label: 'Details', value: item.subtitle }],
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
    let filename = `Anke_Profit_And_Loss_${activeFyKey}.csv`;

    if (drillLevel === 'LEDGER_MONTHLY' && currentMonthlySummary) {
      csv = exportLedgerMonthlySummaryToCsv(currentMonthlySummary, companyName);
      filename = `Anke_PL_Monthly_${currentMonthlySummary.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeFyKey}.csv`;
    } else if (drillLevel === 'LEDGER_VOUCHERS' && currentLedgerVouchers) {
      csv = exportLedgerVouchersToCsv(currentLedgerVouchers, companyName);
      filename = `Anke_PL_Vouchers_${currentLedgerVouchers.ledgerName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${activeMonthKey ?? activeFyKey}.csv`;
    } else {
      csv = exportProfitAndLossToCsv({
        report,
        detailMode,
        showPercentOfSales,
        companyName,
        comparison: activeComparison,
        budgetComparison: activeBudgetComparison,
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
    activeFromDate = `${nextStart}-04-01`;
    activeToDate = `${nextStart + 1}-03-31`;
    comparisonMode = 'NONE';
    activeComparison = null;
    activeBudgetComparison = null;
    drillLevel = 'PL_SUMMARY';
    activeGroupId = null;
    activeLedgerId = null;
    activeMonthKey = null;
    await loadVaultData();
    showToast(`Switched period to FY ${nextStart}-${nextEndShort}`, 'info', 2000);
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
      drillLevel = activeGroupId ? 'GROUP_BREAKUP' : 'PL_SUMMARY';
      activeLedgerId = null;
      renderWorkspace();
      return;
    }
    if (drillLevel === 'GROUP_BREAKUP') {
      drillLevel = 'PL_SUMMARY';
      activeGroupId = null;
      renderWorkspace();
      return;
    }
    if (comparisonMode !== 'NONE') {
      comparisonMode = 'NONE';
      activeComparison = null;
      activeBudgetComparison = null;
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  };

  const buildSummaryRowsForNavigation = (
    rep: AnkeProfitAndLossReport,
  ): {
    tradingDebit: PlNavigableRow[];
    tradingCredit: PlNavigableRow[];
    plDebit: PlNavigableRow[];
    plCredit: PlNavigableRow[];
    allNav: PlNavigableRow[];
  } => {
    const netSalesPaise = toPaise(rep.netSales);
    const pctOf = (amt: number): number =>
      calcPercentOfNetSales(toPaise(amt), netSalesPaise);

    const tradingDebit: PlNavigableRow[] = [
      {
        rowKey: 'stock:opening',
        side: 'DEBIT',
        tier: 'TRADING',
        kind: 'STOCK',
        label: `Opening Stock (${rep.stockValuation.method === 'FIFO' ? 'FIFO' : 'Weighted Avg'})`,
        amount: rep.openingStock,
        pctOfSales: pctOf(rep.openingStock),
      },
    ];

    const pushBlocks = (
      target: PlNavigableRow[],
      side: 'DEBIT' | 'CREDIT',
      tier: 'TRADING' | 'PL',
      blocks: AnkePlGroupBlock[],
    ): void => {
      for (const g of blocks) {
        target.push({
          rowKey: `grp:${g.groupId}`,
          side,
          tier,
          kind: 'GROUP',
          label: g.groupName,
          amount: g.netAmount,
          pctOfSales: g.percentOfNetSales,
          groupId: g.groupId,
        });
        if (detailMode === 'DETAILED') {
          for (const l of g.ledgers) {
            target.push({
              rowKey: `led:${l.ledgerId}`,
              side,
              tier,
              kind: 'LEDGER',
              label: l.ledgerName,
              amount: l.netAmount,
              pctOfSales: l.percentOfNetSales,
              groupId: g.groupId,
              ledgerId: l.ledgerId,
              indent: 1,
            });
          }
        }
      }
    };

    pushBlocks(tradingDebit, 'DEBIT', 'TRADING', rep.purchaseGroups);
    pushBlocks(tradingDebit, 'DEBIT', 'TRADING', rep.directExpenseGroups);
    if (rep.grossProfitCd > 0) {
      tradingDebit.push({
        rowKey: 'derived:gp_cd',
        side: 'DEBIT',
        tier: 'TRADING',
        kind: 'DERIVED',
        label: `Gross Profit c/d (${rep.grossProfitPercent.toFixed(2)}%)`,
        amount: rep.grossProfitCd,
        pctOfSales: rep.grossProfitPercent,
      });
    }

    const tradingCredit: PlNavigableRow[] = [];
    pushBlocks(tradingCredit, 'CREDIT', 'TRADING', rep.salesGroups);
    pushBlocks(tradingCredit, 'CREDIT', 'TRADING', rep.directIncomeGroups);
    tradingCredit.push({
      rowKey: 'stock:closing',
      side: 'CREDIT',
      tier: 'TRADING',
      kind: 'STOCK',
      label: rep.stockValuation.isManualOverride
        ? 'Closing Stock (F12 Manual Override)'
        : `Closing Stock (${rep.stockValuation.method === 'FIFO' ? 'FIFO' : 'Weighted Avg'})`,
      amount: rep.closingStock,
      pctOfSales: pctOf(rep.closingStock),
    });
    if (rep.grossLossCd > 0) {
      tradingCredit.push({
        rowKey: 'derived:gl_cd',
        side: 'CREDIT',
        tier: 'TRADING',
        kind: 'DERIVED',
        label: `Gross Loss c/d (${Math.abs(rep.grossProfitPercent).toFixed(2)}%)`,
        amount: rep.grossLossCd,
        pctOfSales: rep.grossProfitPercent,
        isLoss: true,
      });
    }

    const plDebit: PlNavigableRow[] = [];
    if (rep.grossLossCd > 0) {
      plDebit.push({
        rowKey: 'derived:gl_bd',
        side: 'DEBIT',
        tier: 'PL',
        kind: 'DERIVED',
        label: 'Gross Loss b/d',
        amount: rep.grossLossCd,
        pctOfSales: rep.grossProfitPercent,
        isLoss: true,
      });
    }
    pushBlocks(plDebit, 'DEBIT', 'PL', rep.indirectExpenseGroups);
    if (rep.netProfit > 0) {
      plDebit.push({
        rowKey: 'derived:np',
        side: 'DEBIT',
        tier: 'PL',
        kind: 'DERIVED',
        label: `Net Profit (${rep.netProfitPercent.toFixed(2)}%)`,
        amount: rep.netProfit,
        pctOfSales: rep.netProfitPercent,
      });
    }

    const plCredit: PlNavigableRow[] = [];
    if (rep.grossProfitCd > 0) {
      plCredit.push({
        rowKey: 'derived:gp_bd',
        side: 'CREDIT',
        tier: 'PL',
        kind: 'DERIVED',
        label: 'Gross Profit b/d',
        amount: rep.grossProfitCd,
        pctOfSales: rep.grossProfitPercent,
      });
    }
    pushBlocks(plCredit, 'CREDIT', 'PL', rep.indirectIncomeGroups);
    if (rep.netLoss > 0) {
      plCredit.push({
        rowKey: 'derived:nl',
        side: 'CREDIT',
        tier: 'PL',
        kind: 'DERIVED',
        label: `Net Loss (${Math.abs(rep.netProfitPercent).toFixed(2)}%)`,
        amount: rep.netLoss,
        pctOfSales: rep.netProfitPercent,
        isLoss: true,
      });
    }

    const allNav = [...tradingDebit, ...tradingCredit, ...plDebit, ...plCredit];
    return { tradingDebit, tradingCredit, plDebit, plCredit, allNav };
  };

  const activateNavRow = (row: PlNavigableRow): void => {
    if (row.kind === 'GROUP' && row.groupId) {
      activeGroupId = row.groupId;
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
    if (row.kind === 'STOCK') {
      showF12Bar = true;
      showToast('Use F12 bar to inspect valuation or enter manual Closing Stock override', 'info', 2000);
      renderWorkspace();
    }
  };

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Layout & Detail',
      items: [
        {
          id: 'pl-ctrlh',
          shortcut: 'Ctrl+H',
          label:
            layoutMode === 'HORIZONTAL_T_FORM'
              ? 'Vertical Statement'
              : 'Horizontal T-Form',
          active: layoutMode === 'VERTICAL_STATEMENT',
          onClick: () => {
            layoutMode =
              layoutMode === 'HORIZONTAL_T_FORM'
                ? 'VERTICAL_STATEMENT'
                : 'HORIZONTAL_T_FORM';
            renderWorkspace();
          },
        },
        {
          id: 'pl-altf1',
          shortcut: 'Alt+F1',
          label: detailMode === 'CONDENSED' ? 'Detailed View' : 'Condensed View',
          active: detailMode === 'DETAILED',
          onClick: () => {
            detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
            renderWorkspace();
          },
        },
        {
          id: 'pl-f12',
          shortcut: 'F12',
          label: 'Configure & Stock',
          active: showF12Bar,
          onClick: () => {
            showF12Bar = !showF12Bar;
            renderWorkspace();
          },
        },
      ],
    },
    {
      title: 'Comparison & Period',
      items: [
        {
          id: 'pl-altc',
          shortcut: 'Alt+C',
          label: 'Columnar / Budget',
          active: comparisonMode !== 'NONE',
          onClick: () => openComparisonDrawer(),
        },
        {
          id: 'pl-f2',
          shortcut: 'F2',
          label: 'Date Range',
          active: showDateBar,
          onClick: () => {
            showDateBar = !showDateBar;
            renderWorkspace();
          },
        },
        {
          id: 'pl-altf2-prev',
          shortcut: 'Alt+F2',
          label: 'Previous FY',
          onClick: () => {
            void switchFinancialYear(-1);
          },
        },
        {
          id: 'pl-altf2-next',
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
          id: 'pl-alte',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'pl-ctrlp',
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
    const periodLabel = `${formatIsoToDisplayDate(activeFromDate)} to ${formatIsoToDisplayDate(activeToDate)}`;
    const stockBadge = report.stockValuation.isManualOverride
      ? 'Manual Stock Override'
      : `Stock: ${report.stockValuation.method === 'FIFO' ? 'FIFO' : 'Weighted Avg'}`;

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'PROFIT & LOSS A/C',
      screenTitle: `${companyName} — Profit & Loss A/c`,
      topbarMetaHtml: `
        <span>${escapeAnkeHtml(fyLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(periodLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeAnkeHtml(stockBadge)}</span>
      `,
      topbarShortcuts: [
        {
          id: 'pl-top-ctrlh',
          shortcut: 'Ctrl+H',
          label: layoutMode === 'HORIZONTAL_T_FORM' ? 'Vertical' : 'T-Form',
          variant: 'topbar',
        },
        {
          id: 'pl-top-altf1',
          shortcut: 'Alt+F1',
          label: detailMode === 'CONDENSED' ? 'Detailed' : 'Condensed',
          variant: 'topbar',
        },
        { id: 'pl-top-altc', shortcut: 'Alt+C', label: 'Compare', variant: 'topbar' },
        { id: 'pl-top-f12', shortcut: 'F12', label: 'Config', variant: 'topbar' },
        { id: 'pl-top-alte', shortcut: 'Alt+E', label: 'CSV', variant: 'topbar' },
        { id: 'pl-top-ctrlp', shortcut: 'Ctrl+P', label: 'Print', variant: 'topbar' },
      ],
      sidebarSections: [],
      footerActions: [
        {
          id: 'pl-foot-altf1',
          shortcut: 'Alt+F1',
          label: detailMode === 'CONDENSED' ? 'Detailed' : 'Condensed',
          onClick: () => {
            detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
            renderWorkspace();
          },
        },
        {
          id: 'pl-foot-altc',
          shortcut: 'Alt+C',
          label: 'Compare / Budget',
          onClick: () => openComparisonDrawer(),
        },
        {
          id: 'pl-foot-csv',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          onClick: () => {
            doCsvExport();
          },
        },
        {
          id: 'pl-foot-esc',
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
    setAnkeMagicRailReportActions('Profit & Loss A/c', railActions);

    const host = shellHandles.mainEl ?? container;
    const wrap = document.createElement('div');
    wrap.className = 'anke-pl-wrap';

    const f12Html = showF12Bar
      ? `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F12 Profit & Loss Configuration">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F12 Options:</strong>
          <label class="anke-tb-f12-check">
            <input type="checkbox" data-pl-f12="pct" ${showPercentOfSales ? 'checked' : ''} />
            <span>Show % of Net Sales</span>
          </label>
          <label class="anke-tb-f12-check">
            <span>Manual Closing Stock (₹):</span>
            <input type="number" step="0.01" min="0" class="anke-input" data-pl-f12="manual-stock"
              placeholder="Auto (${report.stockValuation.computedClosingStockValue.toFixed(2)})"
              value="${manualClosingStockOverride !== null ? manualClosingStockOverride.toFixed(2) : ''}"
              style="width:155px;padding:4px 8px;font-size:12px;" />
          </label>
          <button type="button" class="anke-tb-mode-btn is-active" data-pl-action="apply-stock">Apply Stock</button>
          ${
            manualClosingStockOverride !== null
              ? '<button type="button" class="anke-tb-mode-btn" data-pl-action="clear-stock">Revert to Auto</button>'
              : ''
          }
        </div>
        <button type="button" class="anke-tb-mode-btn" data-pl-action="close-f12">Done (Esc)</button>
      </div>
    `
      : '';

    const dateHtml = showDateBar
      ? `
      <div class="anke-tb-f12-bar anke-no-print" role="region" aria-label="F2 Date Range">
        <div class="anke-tb-f12-toggles">
          <strong style="color:var(--accent-maroon);">F2 Period (${escapeAnkeHtml(fyLabel)}):</strong>
          <label class="anke-tb-f12-check">
            <span>From</span>
            <input type="date" class="anke-input" data-pl-date="from" value="${escapeAnkeHtml(activeFromDate)}" style="padding:4px 8px;font-size:12px;" />
          </label>
          <label class="anke-tb-f12-check">
            <span>To</span>
            <input type="date" class="anke-input" data-pl-date="to" value="${escapeAnkeHtml(activeToDate)}" style="padding:4px 8px;font-size:12px;" />
          </label>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn is-active" data-pl-action="apply-date">Apply Period</button>
          <button type="button" class="anke-tb-mode-btn" data-pl-action="close-date">Cancel</button>
        </div>
      </div>
    `
      : '';

    const kpiStripHtml = `
      <div class="anke-pl-kpi-strip anke-no-print">
        <div class="anke-pl-kpi-cell">
          <span class="anke-pl-kpi-label">Net Sales</span>
          <span class="anke-pl-kpi-value">₹${escapeAnkeHtml(formatAmountText(report.netSales))}</span>
          <span class="anke-pl-kpi-sub">Gross ₹${escapeAnkeHtml(formatAmountText(report.grossSales))} · Returns ₹${escapeAnkeHtml(formatAmountText(report.salesReturnsCreditNotes))}</span>
        </div>
        <div class="anke-pl-kpi-cell">
          <span class="anke-pl-kpi-label">${report.grossProfitSigned >= 0 ? 'Gross Profit' : 'Gross Loss'}</span>
          <span class="anke-pl-kpi-value ${report.grossProfitSigned < 0 ? 'is-maroon' : ''}">₹${escapeAnkeHtml(formatAmountText(report.grossProfitSigned))}</span>
          <span class="anke-pl-kpi-sub">Margin: ${escapeAnkeHtml(formatPct(report.grossProfitPercent))} · COGS ₹${escapeAnkeHtml(formatAmountText(report.costOfGoodsSold))}</span>
        </div>
        <div class="anke-pl-kpi-cell">
          <span class="anke-pl-kpi-label">${report.netProfitSigned >= 0 ? 'Net Profit' : 'Net Loss'}</span>
          <span class="anke-pl-kpi-value ${report.netProfitSigned < 0 ? 'is-maroon' : ''}">₹${escapeAnkeHtml(formatAmountText(report.netProfitSigned))}</span>
          <span class="anke-pl-kpi-sub">Net Margin: ${escapeAnkeHtml(formatPct(report.netProfitPercent))}</span>
        </div>
        <div class="anke-pl-kpi-cell">
          <span class="anke-pl-kpi-label">Closing Stock Valuation</span>
          <span class="anke-pl-kpi-value">₹${escapeAnkeHtml(formatAmountText(report.closingStock))}</span>
          <span class="anke-pl-kpi-sub">${escapeAnkeHtml(stockBadge)} · Open ₹${escapeAnkeHtml(formatAmountText(report.openingStock))}</span>
        </div>
      </div>
    `;

    // Breadcrumb
    const crumbs: string[] = [];
    if (drillLevel === 'PL_SUMMARY') {
      crumbs.push(
        `<span class="anke-tb-crumb-current">Profit &amp; Loss A/c (${
          activeBudgetComparison
            ? 'Actual vs Budget'
            : activeComparison
              ? activeComparison.title
              : layoutMode === 'HORIZONTAL_T_FORM'
                ? 'Horizontal T-Form'
                : 'Vertical Statement'
        })</span>`,
      );
    } else {
      crumbs.push(
        `<button type="button" class="anke-tb-crumb-btn" data-pl-crumb="root">Profit &amp; Loss A/c</button>`,
      );
      if (activeGroupId) {
        const gName = report.groupsById.get(activeGroupId)?.groupName ?? 'Group';
        crumbs.push('<span aria-hidden="true">›</span>');
        if (drillLevel === 'GROUP_BREAKUP') {
          crumbs.push(`<span class="anke-tb-crumb-current">${escapeAnkeHtml(gName)}</span>`);
        } else {
          crumbs.push(
            `<button type="button" class="anke-tb-crumb-btn" data-pl-crumb="group">${escapeAnkeHtml(gName)}</button>`,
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
            `<button type="button" class="anke-tb-crumb-btn" data-pl-crumb="monthly">${escapeAnkeHtml(lName)}</button>`,
          );
          crumbs.push('<span aria-hidden="true">›</span>');
          crumbs.push(
            `<span class="anke-tb-crumb-current">${escapeAnkeHtml(currentLedgerVouchers?.monthLabel ?? activeMonthKey ?? 'Month')}</span>`,
          );
        }
      }
    }

    wrap.innerHTML = `
      <div class="anke-tb-toolbar anke-no-print">
        <div class="anke-tb-title-block">
          <h2 class="anke-tb-title">Trading and Profit &amp; Loss Account</h2>
          <div class="anke-tb-meta">
            <span>${escapeAnkeHtml(fyLabel)}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(periodLabel)}</span>
            <span>·</span>
            <span>${report.eligibleVoucherCount} Finalized Vouchers</span>
          </div>
        </div>
        <div class="anke-tb-controls">
          <button type="button" class="anke-tb-mode-btn ${layoutMode === 'HORIZONTAL_T_FORM' && comparisonMode === 'NONE' ? 'is-active' : ''}" data-pl-action="layout-tform">T-Form (Ctrl+H)</button>
          <button type="button" class="anke-tb-mode-btn ${layoutMode === 'VERTICAL_STATEMENT' && comparisonMode === 'NONE' ? 'is-active' : ''}" data-pl-action="layout-vertical">Vertical (Ctrl+H)</button>
          <button type="button" class="anke-tb-mode-btn ${detailMode === 'DETAILED' ? 'is-active' : ''}" data-pl-action="toggle-detail">${detailMode === 'DETAILED' ? 'Detailed' : 'Condensed'} (Alt+F1)</button>
          <button type="button" class="anke-tb-mode-btn ${comparisonMode !== 'NONE' ? 'is-active' : ''}" data-pl-action="open-compare">Compare / Budget (Alt+C)</button>
          <button type="button" class="anke-tb-mode-btn ${showF12Bar ? 'is-active' : ''}" data-pl-action="toggle-f12">F12 Options</button>
        </div>
      </div>
      ${kpiStripHtml}
      ${f12Html}
      ${dateHtml}
      <div class="anke-tb-breadcrumb anke-no-print">
        <div class="anke-tb-crumb-trail">${crumbs.join('')}</div>
        <span style="color:var(--text-charcoal-muted);font-size:11.5px;">↑/↓ Navigate · Enter Drill Down · Ctrl+H Layout · Alt+F1 Detail · Alt+C Compare · Esc Back</span>
      </div>
      <div class="anke-pl-screen-body" data-pl-body></div>
      <div data-pl-print-host></div>
    `;

    host.innerHTML = '';
    host.appendChild(wrap);

    // Wire toolbar & F12/F2 actions
    wrap.querySelector('[data-pl-action="layout-tform"]')?.addEventListener('click', () => {
      comparisonMode = 'NONE';
      activeComparison = null;
      activeBudgetComparison = null;
      layoutMode = 'HORIZONTAL_T_FORM';
      drillLevel = 'PL_SUMMARY';
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="layout-vertical"]')?.addEventListener('click', () => {
      comparisonMode = 'NONE';
      activeComparison = null;
      activeBudgetComparison = null;
      layoutMode = 'VERTICAL_STATEMENT';
      drillLevel = 'PL_SUMMARY';
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="toggle-detail"]')?.addEventListener('click', () => {
      detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="open-compare"]')?.addEventListener('click', () => {
      openComparisonDrawer();
    });
    wrap.querySelector('[data-pl-action="toggle-f12"]')?.addEventListener('click', () => {
      showF12Bar = !showF12Bar;
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="close-f12"]')?.addEventListener('click', () => {
      showF12Bar = false;
      renderWorkspace();
    });

    wrap.querySelector('[data-pl-f12="pct"]')?.addEventListener('change', (ev) => {
      showPercentOfSales = (ev.target as HTMLInputElement).checked;
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="apply-stock"]')?.addEventListener('click', () => {
      const inp = wrap.querySelector('[data-pl-f12="manual-stock"]') as HTMLInputElement | null;
      const rawVal = inp?.value.trim() ?? '';
      if (rawVal === '') {
        manualClosingStockOverride = null;
      } else {
        const parsed = Number(rawVal);
        if (!Number.isFinite(parsed) || parsed < 0) {
          showToast('Enter a valid non-negative Closing Stock amount', 'error', 2000);
          return;
        }
        manualClosingStockOverride = roundToPaise(parsed);
      }
      computeCurrentReport();
      showToast(
        manualClosingStockOverride !== null
          ? `Applied manual Closing Stock override: ₹${formatAmountText(manualClosingStockOverride)}`
          : 'Reverted to automated stock valuation',
        'success',
        2000,
      );
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="clear-stock"]')?.addEventListener('click', () => {
      manualClosingStockOverride = null;
      computeCurrentReport();
      showToast('Reverted to automated stock valuation', 'info', 2000);
      renderWorkspace();
    });

    wrap.querySelector('[data-pl-action="apply-date"]')?.addEventListener('click', async () => {
      const fromInp = wrap.querySelector('[data-pl-date="from"]') as HTMLInputElement | null;
      const toInp = wrap.querySelector('[data-pl-date="to"]') as HTMLInputElement | null;
      const nf = normalizeIsoDate(fromInp?.value);
      const nt = normalizeIsoDate(toInp?.value);
      if (!nf || !nt || nf > nt) {
        showToast('Select a valid From and To date range', 'error', 2000);
        return;
      }
      activeFromDate = nf;
      activeToDate = nt;
      showDateBar = false;
      computeCurrentReport();
      showToast(
        `Period updated: ${formatIsoToDisplayDate(activeFromDate)} to ${formatIsoToDisplayDate(activeToDate)}`,
        'success',
        2000,
      );
      renderWorkspace();
    });
    wrap.querySelector('[data-pl-action="close-date"]')?.addEventListener('click', () => {
      showDateBar = false;
      renderWorkspace();
    });

    wrap.querySelectorAll<HTMLButtonElement>('[data-pl-crumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.getAttribute('data-pl-crumb');
        if (t === 'root') {
          drillLevel = 'PL_SUMMARY';
          activeGroupId = null;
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

    const bodyHost = wrap.querySelector('[data-pl-body]') as HTMLElement;
    const printHost = wrap.querySelector('[data-pl-print-host]') as HTMLElement;

    // Drill Level 2: Group Sub-Ledgers Breakup
    if (drillLevel === 'GROUP_BREAKUP' && activeGroupId) {
      const groupBlock = report.groupsById.get(activeGroupId);
      if (!groupBlock) {
        drillLevel = 'PL_SUMMARY';
        renderWorkspace();
        return;
      }

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-pl-table-host></div>
          <div class="anke-tb-pinned-footer">
            <div><strong>Group Total — ${escapeAnkeHtml(groupBlock.groupName)}</strong></div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Net Amount</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatSignedAmount(groupBlock.netAmount))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">% of Net Sales</span>
                <span class="anke-tb-footer-metric-val">${escapeAnkeHtml(formatPct(groupBlock.percentOfNetSales))}</span>
              </div>
            </div>
          </div>
        </div>
      `;

      const tableHost = bodyHost.querySelector('[data-pl-table-host]') as HTMLElement;
      const cols: AnkeVirtualColumn<AnkePlLedgerLine>[] = [
        {
          key: 'ledgerName',
          label: 'Ledger Particulars',
          align: 'left',
          renderCell: (row) =>
            `<span class="anke-tb-ledger-label">${escapeAnkeHtml(row.ledgerName)}</span><span class="anke-tb-subtext">(${row.voucherCount} vch)</span>`,
        },
        {
          key: 'grossAmount',
          label: 'Gross (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatAmountText(row.grossAmount)),
        },
        {
          key: 'returnAdjustment',
          label: 'Returns / Adj (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            row.returnAdjustment > 0
              ? escapeAnkeHtml(formatAmountText(row.returnAdjustment))
              : '—',
        },
        {
          key: 'netAmount',
          label: 'Net Amount (₹)',
          align: 'right',
          numeric: true,
          renderCell: (row) =>
            `<strong>${escapeAnkeHtml(formatSignedAmount(row.netAmount))}</strong>`,
        },
        {
          key: 'pct',
          label: '% of Net Sales',
          align: 'right',
          numeric: true,
          renderCell: (row) => escapeAnkeHtml(formatPct(row.percentOfNetSales)),
        },
      ];

      activeTableHandle = createVirtualScrollTable<AnkePlLedgerLine>(tableHost, {
        items: groupBlock.ledgers,
        columns: cols,
        rowHeight: 38,
        viewportHeight: 420,
        ariaLabel: `${groupBlock.groupName} Ledgers`,
        emptyTitle: 'No ledger activity in this group',
        emptySubtitle: 'Press Esc to return to Profit & Loss A/c.',
        onSelectRow: (row) => {
          activeLedgerId = row.ledgerId;
          activeMonthKey = null;
          drillLevel = 'LEDGER_MONTHLY';
          renderWorkspace();
        },
        onEscape: () => handleStepBack(),
      }) as AnkeVirtualTableHandle<unknown>;

      printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfSales,
      });
      return;
    }

    // Drill Level 3: Ledger 12-Month Summary (Apr–Mar)
    if (drillLevel === 'LEDGER_MONTHLY' && activeLedgerId) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const plLine = report.ledgersById.get(activeLedgerId);
      if (!ledgerRec) {
        drillLevel = 'PL_SUMMARY';
        renderWorkspace();
        return;
      }

      currentMonthlySummary = computeLedgerMonthlySummary({
        ledger: ledgerRec,
        groupName: plLine?.groupName ?? 'Account',
        nature: plLine?.nature ?? 'EXPENSES',
        vouchers: loadedVouchers,
        fyKey: activeFyKey,
      });

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-pl-table-host></div>
          <div class="anke-tb-pinned-footer">
            <div><strong>12-Month Summary — ${escapeAnkeHtml(currentMonthlySummary.ledgerName)}</strong></div>
            <div class="anke-tb-footer-totals">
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

      const tableHost = bodyHost.querySelector('[data-pl-table-host]') as HTMLElement;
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

      printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfSales,
      });
      return;
    }

    // Drill Level 4: Month Ledger Vouchers -> Voucher Alteration
    if (drillLevel === 'LEDGER_VOUCHERS' && activeLedgerId && activeMonthKey) {
      const ledgerRec = ledgersById.get(activeLedgerId);
      const plLine = report.ledgersById.get(activeLedgerId);
      const monthInfo = currentMonthlySummary?.months.find((m) => m.monthKey === activeMonthKey);
      if (!ledgerRec || !monthInfo) {
        drillLevel = 'LEDGER_MONTHLY';
        renderWorkspace();
        return;
      }

      currentLedgerVouchers = computeLedgerMonthVouchers({
        ledger: ledgerRec,
        groupName: plLine?.groupName ?? 'Account',
        nature: plLine?.nature ?? 'EXPENSES',
        ledgersById,
        vouchers: loadedVouchers,
        fromDate: monthInfo.fromDate,
        toDate: monthInfo.toDate,
        monthLabel: monthInfo.monthLabel,
        fyStart: report.fyStart,
      });

      bodyHost.innerHTML = `
        <div class="anke-tb-table-card">
          <div class="anke-tb-virtual-host" data-pl-table-host></div>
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

      const tableHost = bodyHost.querySelector('[data-pl-table-host]') as HTMLElement;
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

      printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfSales,
      });
      return;
    }

    // Level 1: Budget Variance Comparison View (Alt+C -> Rule 49)
    if (activeBudgetComparison) {
      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-tier-banner">
            <span>${escapeAnkeHtml(activeBudgetComparison.title)}</span>
            <button type="button" class="anke-tb-mode-btn" data-pl-action="exit-compare">Exit Comparison (Esc)</button>
          </div>
          <div class="anke-pl-table-scroll">
            <table class="anke-pl-vertical-table">
              <thead>
                <tr>
                  <th>Budget Head</th>
                  <th>Scope</th>
                  <th class="is-num">Budget (₹)</th>
                  <th class="is-num">Actual (₹)</th>
                  <th class="is-num">Variance (₹)</th>
                  <th class="is-num">Variance (%)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${
                  activeBudgetComparison.rows.length === 0
                    ? `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-charcoal-muted);">No P&amp;L budgets configured for ${escapeAnkeHtml(fyLabel)}. Configure budgets under Masters &rarr; Budgets to track variances.</td></tr>`
                    : activeBudgetComparison.rows
                        .map((r) => {
                          const vCls =
                            r.status === 'FAVOURABLE'
                              ? 'anke-pl-var-favorable'
                              : r.status === 'UNFAVOURABLE'
                                ? 'anke-pl-var-adverse'
                                : '';
                          return `<tr>
                            <td><strong>${escapeAnkeHtml(r.label)}</strong></td>
                            <td>${escapeAnkeHtml(r.targetType)}</td>
                            <td class="is-num">${escapeAnkeHtml(formatAmountText(r.budgetAmount))}</td>
                            <td class="is-num">${escapeAnkeHtml(formatAmountText(r.actualAmount))}</td>
                            <td class="is-num ${vCls}">${escapeAnkeHtml(formatSignedAmount(r.varianceAmount))}</td>
                            <td class="is-num ${vCls}">${escapeAnkeHtml(formatPct(r.variancePercent))}</td>
                            <td class="${vCls}">${escapeAnkeHtml(r.status)}</td>
                          </tr>`;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
          <div class="anke-tb-pinned-footer">
            <div><strong>Budgeted vs Actual Net Impact</strong></div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Budget Net</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatSignedAmount(activeBudgetComparison.budgetNetProfit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Actual Net</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatSignedAmount(activeBudgetComparison.actualNetProfit))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Net Variance</span>
                <span class="anke-tb-footer-metric-val">₹${escapeAnkeHtml(formatSignedAmount(activeBudgetComparison.netProfitVariance))}</span>
              </div>
            </div>
          </div>
        </div>
      `;

      bodyHost.querySelector('[data-pl-action="exit-compare"]')?.addEventListener('click', () => {
        void applyComparisonMode('NONE');
      });

      printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfSales,
        budgetComparison: activeBudgetComparison,
      });
      return;
    }

    // Level 1: Multi-Period Columnar Comparison View (Alt+C -> Q1 vs Q2, Current vs Prior FY)
    if (activeComparison) {
      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-tier-banner">
            <span>Columnar Comparison — ${escapeAnkeHtml(activeComparison.title)}</span>
            <button type="button" class="anke-tb-mode-btn" data-pl-action="exit-compare">Exit Comparison (Esc)</button>
          </div>
          <div class="anke-pl-table-scroll">
            <table class="anke-pl-vertical-table">
              <thead>
                <tr>
                  <th>Particulars</th>
                  <th class="is-num">${escapeAnkeHtml(activeComparison.baseLabel)} (₹)</th>
                  <th class="is-num">${escapeAnkeHtml(activeComparison.compareLabel)} (₹)</th>
                  <th class="is-num">Variance (₹)</th>
                  <th class="is-num">Variance (%)</th>
                </tr>
              </thead>
              <tbody>
                ${activeComparison.rows
                  .map((r) => {
                    if (r.kind === 'SECTION') {
                      return `<tr class="is-section-row"><td colspan="5">${escapeAnkeHtml(r.label)}</td></tr>`;
                    }
                    const cls = r.kind === 'SUMMARY' ? 'is-summary-row' : '';
                    const vCls =
                      r.isFavorable === true
                        ? 'anke-pl-var-favorable'
                        : r.isFavorable === false
                          ? 'anke-pl-var-adverse'
                          : '';
                    const dirPrefix =
                      r.varianceAmount > 0 ? '+' : r.varianceAmount < 0 ? '-' : '';
                    const varText =
                      Math.abs(r.varianceAmount) < 0.005
                        ? '0.00'
                        : `${dirPrefix}${formatAmountText(r.varianceAmount)}`;
                    return `<tr class="${cls}">
                      <td>${escapeAnkeHtml(r.label)}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.baseAmount))}</td>
                      <td class="is-num">${escapeAnkeHtml(formatSignedAmount(r.compareAmount))}</td>
                      <td class="is-num ${vCls}">${escapeAnkeHtml(varText)}</td>
                      <td class="is-num ${vCls}">${escapeAnkeHtml(formatPct(r.variancePercent))}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      bodyHost.querySelector('[data-pl-action="exit-compare"]')?.addEventListener('click', () => {
        void applyComparisonMode('NONE');
      });

      printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
        companyName,
        report,
        detailMode,
        showPercentOfSales,
        comparison: activeComparison,
      });
      return;
    }

    // Level 1: Standard Profit & Loss (Horizontal T-Form OR Vertical Statement)
    const built = buildSummaryRowsForNavigation(report);
    currentNavRows = built.allNav;
    if (activeNavIndex >= currentNavRows.length) {
      activeNavIndex = Math.max(0, currentNavRows.length - 1);
    }

    const navIndexByKey = new Map(currentNavRows.map((r, i) => [r.rowKey, i]));

    if (layoutMode === 'VERTICAL_STATEMENT') {
      const renderVertRow = (r: PlNavigableRow): string => {
        const idx = navIndexByKey.get(r.rowKey) ?? -1;
        const isActive = idx === activeNavIndex;
        const padLeft = 12 + (r.indent ?? 0) * 18;
        const rowCls = [
          r.kind === 'GROUP' || r.kind === 'LEDGER' || r.kind === 'STOCK' ? 'is-clickable' : '',
          r.kind === 'DERIVED' ? 'is-summary-row' : '',
          isActive ? 'is-active' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `
          <tr class="${rowCls}" data-pl-nav-idx="${idx}">
            <td style="padding-left:${padLeft}px;${r.kind === 'GROUP' || r.kind === 'DERIVED' ? 'font-weight:700;' : ''}${r.isLoss ? 'color:var(--accent-maroon);' : ''}">${escapeAnkeHtml(r.label)}</td>
            <td class="is-num" style="${r.kind === 'GROUP' || r.kind === 'DERIVED' ? 'font-weight:700;' : ''}">${escapeAnkeHtml(formatSignedAmount(r.amount))}</td>
            ${showPercentOfSales ? `<td class="is-num">${escapeAnkeHtml(formatPct(r.pctOfSales))}</td>` : ''}
          </tr>
        `;
      };

      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-table-scroll">
            <table class="anke-pl-vertical-table">
              <thead>
                <tr>
                  <th>Particulars (Vertical Statement)</th>
                  <th class="is-num">Amount (₹)</th>
                  ${showPercentOfSales ? '<th class="is-num">% of Net Sales</th>' : ''}
                </tr>
              </thead>
              <tbody>
                <tr class="is-section-row"><td colspan="${showPercentOfSales ? 3 : 2}">I. Trading Account — Revenue &amp; Direct Income</td></tr>
                ${built.tradingCredit.map(renderVertRow).join('')}
                <tr class="is-section-row"><td colspan="${showPercentOfSales ? 3 : 2}">II. Trading Account — Cost of Goods Sold &amp; Direct Expenses</td></tr>
                ${built.tradingDebit.map(renderVertRow).join('')}
                <tr class="is-section-row"><td colspan="${showPercentOfSales ? 3 : 2}">III. Profit &amp; Loss Account — Indirect Incomes</td></tr>
                ${built.plCredit.map(renderVertRow).join('')}
                <tr class="is-section-row"><td colspan="${showPercentOfSales ? 3 : 2}">IV. Profit &amp; Loss Account — Indirect Expenses &amp; Net Result</td></tr>
                ${built.plDebit.map(renderVertRow).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      // Horizontal T-Form (Default Indian Statutory Two-Tier T-Account)
      const pctCls = showPercentOfSales ? 'has-pct' : '';

      const renderPaneRows = (rows: PlNavigableRow[], minCount: number): string => {
        const html = rows.map((r) => {
          const idx = navIndexByKey.get(r.rowKey) ?? -1;
          const isActive = idx === activeNavIndex;
          const padLeft = (r.indent ?? 0) * 16;
          const classes = [
            'anke-pl-row',
            pctCls,
            r.kind === 'GROUP' ? 'is-group' : '',
            r.kind === 'LEDGER' ? 'is-ledger' : '',
            r.kind === 'DERIVED' ? 'is-derived' : '',
            r.isLoss ? 'is-loss' : '',
            isActive ? 'is-active' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <div class="${classes}" data-pl-nav-idx="${idx}" role="row">
              <span style="padding-left:${padLeft}px;">${escapeAnkeHtml(r.label)}</span>
              <span class="anke-pl-num">${escapeAnkeHtml(formatSignedAmount(r.amount))}</span>
              ${showPercentOfSales ? `<span class="anke-pl-pct">${escapeAnkeHtml(formatPct(r.pctOfSales))}</span>` : ''}
            </div>
          `;
        });
        for (let i = rows.length; i < minCount; i += 1) {
          html.push(`<div class="anke-pl-row is-spacer ${pctCls}" aria-hidden="true"><span>&nbsp;</span><span></span>${showPercentOfSales ? '<span></span>' : ''}</div>`);
        }
        return html.join('');
      };

      const tradingMax = Math.max(built.tradingDebit.length, built.tradingCredit.length, 3);
      const plMax = Math.max(built.plDebit.length, built.plCredit.length, 2);

      bodyHost.innerHTML = `
        <div class="anke-pl-tform-card">
          <div class="anke-pl-tier-banner">
            <span>Top Tier · Trading Account</span>
            <span>${report.grossProfitSigned >= 0 ? `Gross Profit: ₹${formatAmountText(report.grossProfitCd)} (${report.grossProfitPercent.toFixed(2)}%)` : `Gross Loss: ₹${formatAmountText(report.grossLossCd)} (${Math.abs(report.grossProfitPercent).toFixed(2)}%)`}</span>
          </div>
          <div class="anke-pl-tform-grid">
            <div class="anke-pl-tform-pane is-debit">
              <div class="anke-pl-pane-head ${pctCls}">
                <span>Particulars (Dr.)</span>
                <span class="anke-pl-num">Amount (₹)</span>
                ${showPercentOfSales ? '<span class="anke-pl-num">% Sales</span>' : ''}
              </div>
              ${renderPaneRows(built.tradingDebit, tradingMax)}
            </div>
            <div class="anke-pl-tform-pane">
              <div class="anke-pl-pane-head ${pctCls}">
                <span>Particulars (Cr.)</span>
                <span class="anke-pl-num">Amount (₹)</span>
                ${showPercentOfSales ? '<span class="anke-pl-num">% Sales</span>' : ''}
              </div>
              ${renderPaneRows(built.tradingCredit, tradingMax)}
            </div>
          </div>
          <div class="anke-pl-tier-total-row">
            <div class="anke-pl-tier-total-cell">
              <span>Trading Total (Dr.)</span>
              <span class="anke-pl-num">₹${escapeAnkeHtml(formatAmountText(report.tradingAccountTotal))}</span>
            </div>
            <div class="anke-pl-tier-total-cell">
              <span>Trading Total (Cr.)</span>
              <span class="anke-pl-num">₹${escapeAnkeHtml(formatAmountText(report.tradingAccountTotal))}</span>
            </div>
          </div>

          <div class="anke-pl-tier-banner is-secondary">
            <span>Bottom Tier · Profit &amp; Loss Account</span>
            <span style="${report.netProfitSigned < 0 ? 'color:var(--accent-maroon);' : ''}">${report.netProfitSigned >= 0 ? `Net Profit: ₹${formatAmountText(report.netProfit)} (${report.netProfitPercent.toFixed(2)}%)` : `Net Loss: ₹${formatAmountText(report.netLoss)} (${Math.abs(report.netProfitPercent).toFixed(2)}%)`}</span>
          </div>
          <div class="anke-pl-tform-grid">
            <div class="anke-pl-tform-pane is-debit">
              ${renderPaneRows(built.plDebit, plMax)}
            </div>
            <div class="anke-pl-tform-pane">
              ${renderPaneRows(built.plCredit, plMax)}
            </div>
          </div>
          <div class="anke-tb-pinned-footer">
            <div>
              <strong>Profit &amp; Loss Total</strong>
              <span style="margin-left:10px;opacity:0.8;font-size:11.5px;">Balanced (Dr = Cr)</span>
            </div>
            <div class="anke-tb-footer-totals">
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Debit Total</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatAmountText(report.profitAndLossTotal))}</span>
              </div>
              <div class="anke-tb-footer-metric">
                <span class="anke-tb-footer-metric-label">Credit Total</span>
                <span class="anke-tb-footer-metric-val is-gold">₹${escapeAnkeHtml(formatAmountText(report.profitAndLossTotal))}</span>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    // Wire row click & double-click handlers
    bodyHost.querySelectorAll<HTMLElement>('[data-pl-nav-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.getAttribute('data-pl-nav-idx'));
        if (Number.isFinite(idx) && idx >= 0 && idx < currentNavRows.length) {
          activeNavIndex = idx;
          activateNavRow(currentNavRows[idx]);
        }
      });
    });

    printHost.innerHTML = renderProfitAndLossPrintSheetHtml({
      companyName,
      report,
      detailMode,
      showPercentOfSales,
    });
  };

  // Global P&L Keyboard Bindings
  const onDocumentKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed) return;
    const key = ev.key;

    if (isComparisonDrawerOpen) return;

    if (ev.altKey && key === 'F1') {
      ev.preventDefault();
      detailMode = detailMode === 'CONDENSED' ? 'DETAILED' : 'CONDENSED';
      showToast(
        detailMode === 'DETAILED'
          ? 'Switched to Detailed P&L view (Alt+F1)'
          : 'Switched to Condensed P&L view (Alt+F1)',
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
      activeBudgetComparison = null;
      layoutMode =
        layoutMode === 'HORIZONTAL_T_FORM'
          ? 'VERTICAL_STATEMENT'
          : 'HORIZONTAL_T_FORM';
      showToast(
        layoutMode === 'VERTICAL_STATEMENT'
          ? 'Switched to Vertical Statement layout (Ctrl+H)'
          : 'Switched to Horizontal T-Form layout (Ctrl+H)',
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

    // Arrow & Enter navigation inside Summary T-Form / Vertical Statement
    if (
      drillLevel === 'PL_SUMMARY' &&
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
    screenName: 'Profit & Loss A/c',
    companyId,
    isLeftDrawerOpen: () => isComparisonDrawerOpen,
    moveDrawerHighlight: (delta) =>
      Boolean(comparisonDrawerHandle?.moveHighlight(delta)),
    selectDrawerHighlight: () =>
      Boolean(comparisonDrawerHandle?.selectActive()),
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
    setManualClosingStockOverride: (value) => {
      manualClosingStockOverride = value === null ? null : roundToPaise(value);
      computeCurrentReport();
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
