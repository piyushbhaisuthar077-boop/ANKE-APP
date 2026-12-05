/**
 * ANKE CLOUD OS — FINANCIAL YEAR ROLLOVER & ALT+F2 PERIOD SWITCHER
 * Strictly enforces Rules 1, 2, 3, 4, 10, 11, 12, 16, 23, 26, 28, 31, 39, 65, 66, 67, 68, 91, and 100.
 *
 * Capabilities:
 * 1. Automated Financial Year Rollover & Carry-Forward (`executeFinancialYearRollover`,
 *    `computeFinancialYearRolloverPreview`, `openFinancialYearRolloverScreen`):
 *    - Initializes the next Indian Financial Year (`01-04-YYYY` to `31-03-YYYY+1`) inside
 *      `Anke_Cloud_OS_Vault/CMP_XXXXX/` without modifying the prior year's `vouchers_YYYY_YY.anke`.
 *    - Carries forward closing balances of all Balance Sheet ledgers (Capital, Liabilities,
 *      Assets, Sundry Debtors/Creditors) and all open Bill-by-Bill pending references.
 *    - Computes closing stock quantities & values using the active F11 Stock Valuation Method
 *      (`FIFO` or `WEIGHTED_AVERAGE`) and carries them forward into `inventory.anke`.
 *    - Transfers net Profit & Loss to the Profit & Loss / Capital reserve ledger so the new FY
 *      Opening Trial Balance reconciles to ₹0.01.
 *    - Resets `Yearly` automatic voucher numbering counters to `1` while retaining `Never` series.
 * 2. Universal `Alt+F2` Financial Year & Working Period Switcher (`openAltF2PeriodSwitcher`,
 *    `attachGlobalAltF2PeriodShortcut`):
 *    - Crisp Left-Overlay Drawer over the left F-series sidebar allowing instant switching
 *      between available `vouchers_YYYY_YY.anke` partitions or setting a custom working/report
 *      period (`From Date` – `To Date`) with smart date shorthand (`5`, `5-12`, `+`, `-`) and
 *      a 2-second non-blocking Toast confirmation.
 */

import {
  AnkeEntrySide,
  AnkeFinancialYearBounds,
  AnkeLedgerRecord,
  AnkeStockItemRecord,
  AnkeVoucherRecord,
  getActiveFinancialYearBounds,
  roundToPaise,
  sanitizeTextInput,
  toPaise,
} from '../core/anke-accounting-engine';
import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeEditLogEntry,
  AnkeEditLogFile,
  AnkeInventoryFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVoucherNumberingConfig,
  AnkeVouchersFile,
  DEFAULT_COMPANY_FEATURES,
  ankeVaultEngine,
  createDefaultVoucherNumbering,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeStockValuationMethod,
  getStockValuationMethod,
} from './company-features-f11';
import {
  getActiveCompanyContext,
  setActiveCompanyContext,
} from './company-manager';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkeLedgerStatementKind = 'BALANCE_SHEET' | 'PROFIT_AND_LOSS';

export type AnkeLedgerGroupNature =
  | 'ASSET'
  | 'LIABILITY'
  | 'CAPITAL'
  | 'INCOME'
  | 'EXPENSE';

export interface AnkeCarryForwardLedgerItem {
  ledgerId: string;
  ledgerName: string;
  group: string;
  statementKind: AnkeLedgerStatementKind;
  nature: AnkeLedgerGroupNature;
  openingNetDr: number;
  periodDebit: number;
  periodCredit: number;
  closingAmount: number;
  closingSide: AnkeEntrySide;
  closingNetDr: number;
  carriedForwardAmount: number;
  carriedForwardSide: AnkeEntrySide;
}

export interface AnkeOpenBillReference {
  id: string;
  ledgerId: string;
  ledgerName: string;
  billNo: string;
  billDate: string;
  dueDate: string;
  refType: 'New Ref' | 'Advance' | 'On Account';
  originalAmount: number;
  pendingAmount: number;
  side: AnkeEntrySide;
  carriedFromFy: string;
}

export interface AnkeClosingStockValuationItem {
  itemId: string;
  itemName: string;
  unit: string;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  closingQty: number;
  valuationMethod: AnkeStockValuationMethod;
  closingRate: number;
  closingValue: number;
}

export interface AnkeStockValuationSummary {
  method: AnkeStockValuationMethod;
  items: AnkeClosingStockValuationItem[];
  totalOpeningStockValue: number;
  totalClosingStockValue: number;
}

export interface AnkeRolloverNumberingReset {
  voucherType: string;
  restartFrequency: string;
  action: 'RESET_TO_START' | 'RETAINED';
  nextNumber: number;
  prefix: string;
}

export interface AnkeFinancialYearRolloverPreview {
  companyId: string;
  companyName: string;
  sourceFy: AnkeFinancialYearBounds;
  targetFy: AnkeFinancialYearBounds;
  valuationMethod: AnkeStockValuationMethod;
  totalVouchersInSourceFy: number;
  balanceSheetLedgers: AnkeCarryForwardLedgerItem[];
  profitAndLossLedgers: AnkeCarryForwardLedgerItem[];
  openBillReferences: AnkeOpenBillReference[];
  stockValuation: AnkeStockValuationSummary;
  totalIncome: number;
  totalExpense: number;
  stockAdjustment: number;
  /** Positive = Net Profit (Credit to Reserve/Capital); Negative = Net Loss (Debit). */
  netProfitOrLoss: number;
  profitTransferLedgerId: string;
  profitTransferLedgerName: string;
  numberingResets: AnkeRolloverNumberingReset[];
  openingTrialBalanceDebit: number;
  openingTrialBalanceCredit: number;
  openingDifference: number;
}

export interface AnkeFinancialYearRolloverResult {
  success: boolean;
  companyId: string;
  sourceFy: AnkeFinancialYearBounds;
  targetFy: AnkeFinancialYearBounds;
  targetVoucherFileName: string;
  sourceVoucherFileName: string;
  carriedBalanceSheetLedgers: number;
  resetProfitAndLossLedgers: number;
  carriedOpenBills: number;
  carriedStockItems: number;
  closingStockValue: number;
  valuationMethod: AnkeStockValuationMethod;
  netProfitOrLoss: number;
  profitTransferLedgerId: string;
  profitTransferLedgerName: string;
  resetVoucherTypes: string[];
  openingDifference: number;
  rolledOverAt: string;
}

export interface FinancialYearVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
}

export interface ExecuteRolloverOptions extends FinancialYearVaultOptions {
  sourceFyKey?: string;
  targetFyKey?: string;
  valuationMethod?: AnkeStockValuationMethod;
  profitTransferLedgerId?: string;
  profitTransferLedgerName?: string;
  syncStockInHandLedger?: boolean;
  userId?: string;
}

export interface OpenRolloverScreenOptions extends FinancialYearVaultOptions {
  companyId?: string;
  companyName?: string;
  sourceFyKey?: string;
  onCompleted?: (result: AnkeFinancialYearRolloverResult) => void;
  onCancel?: () => void;
}

export interface AnkeRolloverScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getPreview: () => AnkeFinancialYearRolloverPreview | null;
  destroy: () => void;
}

export interface AnkeAvailableFyPartition {
  fyKey: string;
  fyLabel: string;
  fyStart: string;
  fyEnd: string;
  fileName: string;
  voucherCount: number;
  isCurrent: boolean;
  hasVaultPartition: boolean;
}

export interface AnkeActivePeriodContext {
  companyId: string;
  fyKey: string;
  fyLabel: string;
  fyStart: string;
  fyEnd: string;
  fromDate: string;
  toDate: string;
}

export type AnkePeriodChangeListener = (period: AnkeActivePeriodContext) => void;

export interface OpenAltF2PeriodSwitcherOptions extends FinancialYearVaultOptions {
  companyId?: string;
  companyName?: string;
  onPeriodChanged?: (period: AnkeActivePeriodContext) => void;
  onOpenRollover?: () => void;
  onClose?: () => void;
}

export interface AnkeAltF2DrawerHandle {
  close: () => void;
  isOpen: () => boolean;
}

// ============================================================================
// Financial Year Date & Formatting Utilities (Rule 12)
// ============================================================================

export function getFinancialYearBoundsFromKey(fyKey: string): AnkeFinancialYearBounds {
  const normalized = normalizeFyKey(fyKey);
  const match = /^(\d{4})_(\d{2})$/.exec(normalized);
  const startYear = match ? Number(match[1]) : new Date().getFullYear();
  const endYear = startYear + 1;
  const endShort = String(endYear % 100).padStart(2, '0');
  return {
    fyKey: `${startYear}_${endShort}`,
    fyLabel: `FY ${startYear}-${endShort}`,
    fyStart: `${startYear}-04-01`,
    fyEnd: `${endYear}-03-31`,
  };
}

export function getNextFinancialYearBounds(sourceFyKey: string): AnkeFinancialYearBounds {
  const src = getFinancialYearBoundsFromKey(sourceFyKey);
  const startYear = Number(src.fyStart.slice(0, 4)) + 1;
  const endYear = startYear + 1;
  const endShort = String(endYear % 100).padStart(2, '0');
  return {
    fyKey: `${startYear}_${endShort}`,
    fyLabel: `FY ${startYear}-${endShort}`,
    fyStart: `${startYear}-04-01`,
    fyEnd: `${endYear}-03-31`,
  };
}

export function formatIsoToIndianDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return String(isoDate || '');
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function formatIndianCurrency(amount: number): string {
  const clean = roundToPaise(amount);
  const abs = Math.abs(clean);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return clean < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

export function formatSideAmount(amount: number, side: AnkeEntrySide): string {
  return `${formatIndianCurrency(Math.abs(roundToPaise(amount)))} ${side}`;
}

// ============================================================================
// Pure Accounting Classification & Carry-Forward Computations (Rules 4, 10, 31, 39)
// ============================================================================

export function classifyLedgerGroup(groupName?: string): {
  statementKind: AnkeLedgerStatementKind;
  nature: AnkeLedgerGroupNature;
} {
  const g = String(groupName || '').trim().toLowerCase();

  if (
    g.includes('sales') ||
    g.includes('direct income') ||
    g.includes('indirect income') ||
    g.includes('revenue') ||
    g === 'income' ||
    g === 'incomes'
  ) {
    return { statementKind: 'PROFIT_AND_LOSS', nature: 'INCOME' };
  }

  if (
    g.includes('purchase') ||
    g.includes('direct expense') ||
    g.includes('indirect expense') ||
    g.includes('cost of goods') ||
    g === 'expense' ||
    g === 'expenses'
  ) {
    return { statementKind: 'PROFIT_AND_LOSS', nature: 'EXPENSE' };
  }

  if (
    g.includes('capital') ||
    g.includes('reserve') ||
    g.includes('surplus') ||
    g.includes('profit & loss') ||
    g.includes('profit and loss') ||
    g.includes('retained earning')
  ) {
    return { statementKind: 'BALANCE_SHEET', nature: 'CAPITAL' };
  }

  if (
    g.includes('creditor') ||
    g.includes('liabilit') ||
    g.includes('duties') ||
    g.includes('tax') ||
    g.includes('provision') ||
    g.includes('bank od') ||
    g.includes('bank occ') ||
    g.includes('secured loan') ||
    g.includes('unsecured loan') ||
    (g.includes('loan') && !g.includes('asset') && !g.includes('advance'))
  ) {
    return { statementKind: 'BALANCE_SHEET', nature: 'LIABILITY' };
  }

  return { statementKind: 'BALANCE_SHEET', nature: 'ASSET' };
}

function isLedgerOpeningCredit(ledger: AnkeLedgerRecord, nature: AnkeLedgerGroupNature): boolean {
  const rawSide = String(ledger.openingType || '').trim().toLowerCase();
  if (rawSide === 'cr' || rawSide === 'credit') return true;
  if (rawSide === 'dr' || rawSide === 'debit') return false;
  return nature === 'LIABILITY' || nature === 'CAPITAL' || nature === 'INCOME';
}

function isVoucherActiveForAccounting(v: AnkeVoucherRecord): boolean {
  if (!v || typeof v !== 'object') return false;
  if (v.cancelled === true) return false;
  const status = String(v.status || '').trim().toLowerCase();
  if (
    status === 'cancelled' ||
    status === 'canceled' ||
    status === 'optional' ||
    status === 'memorandum' ||
    status === 'pdc' ||
    status === 'post-dated' ||
    status === 'draft'
  ) {
    return false;
  }
  return true;
}

function isStockInHandLedger(ledger: AnkeLedgerRecord): boolean {
  const name = String(ledger.name || '').trim().toLowerCase();
  const grp = String(ledger.group || ledger.parent || '').trim().toLowerCase();
  return (
    name === 'stock-in-hand' ||
    name === 'stock in hand' ||
    name === 'closing stock' ||
    grp === 'stock-in-hand' ||
    grp === 'stock in hand'
  );
}

function isPartyLedger(ledger: AnkeLedgerRecord): boolean {
  const grp = String(ledger.group || ledger.parent || '').trim().toLowerCase();
  return (
    grp.includes('debtor') ||
    grp.includes('creditor') ||
    Boolean(ledger.maintainBillByBill) ||
    Boolean(ledger.enableBillWise)
  );
}

interface StockCostLayer {
  qty: number;
  rate: number;
}

function classifyInventoryMovementDirection(
  voucher: AnkeVoucherRecord,
  line: Record<string, unknown>
): 'IN' | 'OUT' | null {
  const explicitDir = String(line.direction || line.movementType || '').trim().toUpperCase();
  if (explicitDir === 'IN' || explicitDir === 'INWARD') return 'IN';
  if (explicitDir === 'OUT' || explicitDir === 'OUTWARD') return 'OUT';

  const vType = String(voucher.type || voucher.voucherType || '').trim().toLowerCase();
  if (
    vType.includes('purchase') ||
    vType.includes('receipt note') ||
    vType.includes('credit note') ||
    vType.includes('sales return') ||
    vType.includes('rejection in') ||
    vType.includes('stock in')
  ) {
    return 'IN';
  }
  if (
    vType.includes('sale') ||
    vType.includes('invoice') ||
    vType.includes('delivery') ||
    vType.includes('debit note') ||
    vType.includes('purchase return') ||
    vType.includes('rejection out') ||
    vType.includes('stock out')
  ) {
    return 'OUT';
  }
  return null;
}

/**
 * Computes exact closing stock quantities & values for every tracked stock item using
 * either `FIFO` (First In, First Out) or `WEIGHTED_AVERAGE` (Rule 31 & F11 setting).
 */
export function computeClosingStockValuation(
  stockItems: readonly AnkeStockItemRecord[],
  vouchers: readonly AnkeVoucherRecord[],
  method: AnkeStockValuationMethod = 'FIFO',
  sourceFyKey?: string
): AnkeStockValuationSummary {
  const itemById = new Map<string, AnkeStockItemRecord>();
  const itemByName = new Map<string, AnkeStockItemRecord>();

  for (const item of stockItems) {
    if (!item || !item.id) continue;
    itemById.set(item.id, item);
    if (item.name) {
      itemByName.set(String(item.name).trim().toLowerCase(), item);
    }
  }

  // Chronologically sort active vouchers
  const activeVouchers = vouchers
    .filter(isVoucherActiveForAccounting)
    .slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  interface ItemRuntimeState {
    item: AnkeStockItemRecord;
    openingQty: number;
    openingRate: number;
    openingValue: number;
    inwardQty: number;
    outwardQty: number;
    fifoLayers: StockCostLayer[];
    avgQty: number;
    avgTotalValue: number;
  }

  const states = new Map<string, ItemRuntimeState>();

  for (const item of stockItems) {
    if (!item || !item.id || item.enableQuantity === false) continue;

    // Resolve FY-specific opening if preserved from a prior rollover, else top-level opening
    const fyOpenings = (item.fyOpenings as Record<string, Record<string, unknown>> | undefined) || {};
    const fyRec = sourceFyKey ? fyOpenings[normalizeFyKey(sourceFyKey)] : undefined;

    const openingQty = Number(
      fyRec?.openingQty ?? item.openingQty ?? item.stockQty ?? item.qty ?? 0
    ) || 0;
    const rawOpeningVal = Number(fyRec?.openingValue ?? item.openingValue ?? NaN);
    const rawOpeningRate = Number(
      fyRec?.openingRate ?? item.openingRate ?? item.costRate ?? item.purchaseRate ?? item.rate ?? 0
    ) || 0;

    const openingRate =
      Number.isFinite(rawOpeningVal) && openingQty > 0
        ? roundToPaise(rawOpeningVal / openingQty)
        : roundToPaise(rawOpeningRate);
    const openingValue = Number.isFinite(rawOpeningVal)
      ? roundToPaise(rawOpeningVal)
      : roundToPaise(openingQty * openingRate);

    states.set(item.id, {
      item,
      openingQty,
      openingRate,
      openingValue,
      inwardQty: 0,
      outwardQty: 0,
      fifoLayers: openingQty > 0 ? [{ qty: openingQty, rate: openingRate }] : [],
      avgQty: openingQty,
      avgTotalValue: openingValue,
    });
  }

  for (const v of activeVouchers) {
    const lines = Array.isArray(v.items) ? v.items : [];
    for (const line of lines) {
      if (!line || typeof line !== 'object') continue;
      const itemId = String(line.itemId || line.stockItemId || '').trim();
      const itemName = String(line.itemName || line.name || '').trim().toLowerCase();
      const matched =
        (itemId ? itemById.get(itemId) : undefined) ||
        (itemName ? itemByName.get(itemName) : undefined);
      if (!matched) continue;
      const st = states.get(matched.id);
      if (!st) continue;

      const qty = Math.abs(Number(line.actualQty ?? line.qty ?? line.quantity ?? 0) || 0);
      if (qty <= 0) continue;

      const dir = classifyInventoryMovementDirection(v, line);
      if (!dir) continue;

      const rawAmount = Number(line.taxableAmount ?? line.amount ?? NaN);
      const rawRate = Number(line.costRate ?? line.rate ?? line.unitRate ?? NaN);
      const unitRate =
        Number.isFinite(rawRate) && rawRate >= 0
          ? rawRate
          : Number.isFinite(rawAmount) && qty > 0
            ? rawAmount / qty
            : st.openingRate;

      if (dir === 'IN') {
        st.inwardQty = roundToPaise(st.inwardQty + qty);
        // FIFO layer push
        st.fifoLayers.push({ qty, rate: unitRate });
        // Weighted average update
        st.avgQty = roundToPaise(st.avgQty + qty);
        st.avgTotalValue = roundToPaise(st.avgTotalValue + qty * unitRate);
      } else {
        st.outwardQty = roundToPaise(st.outwardQty + qty);
        // FIFO consume oldest layers first
        let remainingToConsume = qty;
        while (remainingToConsume > 0 && st.fifoLayers.length > 0) {
          const head = st.fifoLayers[0];
          if (head.qty <= remainingToConsume + 1e-9) {
            remainingToConsume = roundToPaise(remainingToConsume - head.qty);
            st.fifoLayers.shift();
          } else {
            head.qty = roundToPaise(head.qty - remainingToConsume);
            remainingToConsume = 0;
          }
        }
        // Weighted average deduction at current running average rate
        const currentAvgRate = st.avgQty > 0 ? st.avgTotalValue / st.avgQty : st.openingRate;
        st.avgQty = roundToPaise(st.avgQty - qty);
        st.avgTotalValue = st.avgQty > 0 ? roundToPaise(st.avgQty * currentAvgRate) : 0;
      }
    }
  }

  const results: AnkeClosingStockValuationItem[] = [];
  let totalOpeningStockValue = 0;
  let totalClosingStockValue = 0;

  for (const st of states.values()) {
    totalOpeningStockValue = roundToPaise(totalOpeningStockValue + st.openingValue);
    const closingQty = roundToPaise(st.openingQty + st.inwardQty - st.outwardQty);

    let closingValue = 0;
    let closingRate = 0;

    if (closingQty > 0) {
      if (method === 'FIFO') {
        const rawVal = st.fifoLayers.reduce((acc, layer) => acc + layer.qty * layer.rate, 0);
        closingValue = roundToPaise(rawVal);
        closingRate = roundToPaise(closingValue / closingQty);
      } else {
        closingValue = roundToPaise(Math.max(0, st.avgTotalValue));
        closingRate = roundToPaise(closingValue / closingQty);
      }
    }

    totalClosingStockValue = roundToPaise(totalClosingStockValue + closingValue);

    results.push({
      itemId: st.item.id,
      itemName: st.item.name,
      unit: String(st.item.unit || st.item.uom || 'NOS'),
      openingQty: st.openingQty,
      inwardQty: st.inwardQty,
      outwardQty: st.outwardQty,
      closingQty,
      valuationMethod: method,
      closingRate,
      closingValue,
    });
  }

  return {
    method,
    items: results,
    totalOpeningStockValue,
    totalClosingStockValue,
  };
}

/**
 * Extracts and reconciles open Bill-by-Bill pending references for Sundry Debtors/Creditors
 * across prior carried-over `billReferences` and current-FY voucher allocations (Rule 10).
 */
export function extractOpenBillReferences(
  ledgers: readonly AnkeLedgerRecord[],
  vouchers: readonly AnkeVoucherRecord[],
  existingBillRefs: readonly Record<string, unknown>[],
  sourceFyKey: string
): AnkeOpenBillReference[] {
  const ledgerById = new Map<string, AnkeLedgerRecord>();
  const ledgerByName = new Map<string, AnkeLedgerRecord>();
  for (const l of ledgers) {
    if (!l || !l.id) continue;
    ledgerById.set(l.id, l);
    if (l.name) ledgerByName.set(String(l.name).trim().toLowerCase(), l);
  }

  interface MutableBillState {
    id: string;
    ledgerId: string;
    ledgerName: string;
    billNo: string;
    billDate: string;
    dueDate: string;
    refType: 'New Ref' | 'Advance' | 'On Account';
    originalAmount: number;
    /** Signed Dr - Cr balance in rupees; >0 is Dr (Receivable), <0 is Cr (Payable). */
    netDr: number;
  }

  const billMap = new Map<string, MutableBillState>();

  const makeKey = (ledgerId: string, billNo: string): string =>
    `${ledgerId}::${billNo.trim().toUpperCase()}`;

  // 1. Seed existing open bill references from source FY file
  for (let i = 0; i < existingBillRefs.length; i += 1) {
    const rec = existingBillRefs[i];
    if (!rec || typeof rec !== 'object') continue;
    const ledgerId = String(rec.ledgerId || '').trim();
    const billNo = String(rec.billNo || rec.refName || rec.billRef || '').trim();
    if (!ledgerId || !billNo) continue;

    const pending = roundToPaise(Number(rec.pendingAmount ?? rec.amount ?? 0) || 0);
    if (Math.abs(pending) < 0.01) continue;

    const side: AnkeEntrySide =
      String(rec.side || '').trim().toLowerCase() === 'cr' ? 'Cr' : 'Dr';
    const signed = side === 'Dr' ? Math.abs(pending) : -Math.abs(pending);
    const ledger = ledgerById.get(ledgerId);
    const key = makeKey(ledgerId, billNo);

    const prev = billMap.get(key);
    if (prev) {
      prev.netDr = roundToPaise(prev.netDr + signed);
    } else {
      const refRaw = String(rec.refType || 'New Ref');
      const refType: 'New Ref' | 'Advance' | 'On Account' =
        refRaw === 'Advance' || refRaw === 'On Account' ? refRaw : 'New Ref';
      billMap.set(key, {
        id: String(rec.id || `BILL_${ledgerId}_${i + 1}`),
        ledgerId,
        ledgerName: String(rec.ledgerName || ledger?.name || ledgerId),
        billNo,
        billDate: String(rec.billDate || ''),
        dueDate: String(rec.dueDate || rec.billDate || ''),
        refType,
        originalAmount: roundToPaise(Number(rec.originalAmount ?? Math.abs(pending)) || Math.abs(pending)),
        netDr: signed,
      });
    }
  }

  // 2. Apply voucher bill allocations chronologically
  const activeVouchers = vouchers
    .filter(isVoucherActiveForAccounting)
    .slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  for (const v of activeVouchers) {
    const entries = Array.isArray(v.entries) ? v.entries : [];
    const vDate = String(v.date || '');

    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const ledger =
        (entry.ledgerId ? ledgerById.get(entry.ledgerId) : undefined) ||
        (entry.ledgerName ? ledgerByName.get(String(entry.ledgerName).trim().toLowerCase()) : undefined);
      if (!ledger || !isPartyLedger(ledger)) continue;

      const entrySide: AnkeEntrySide = entry.side === 'Cr' ? 'Cr' : 'Dr';
      const allocations = Array.isArray(entry.billAllocations)
        ? (entry.billAllocations as Array<Record<string, unknown>>)
        : entry.billRef
          ? [
              {
                refType: entry.billRefType || 'New Ref',
                billNo: entry.billRef,
                amount: entry.amount,
                side: entrySide,
                dueDate: entry.dueDate || vDate,
              },
            ]
          : [];

      for (const alloc of allocations) {
        const refTypeRaw = String(alloc.refType || 'New Ref').trim();
        const billNo = String(
          alloc.billNo || alloc.refName || alloc.billRef || v.voucherNo || v.invoiceNo || ''
        ).trim();
        const amt = roundToPaise(Math.abs(Number(alloc.amount ?? entry.amount ?? 0) || 0));
        if (!billNo || amt < 0.01) continue;

        const allocSide: AnkeEntrySide =
          String(alloc.side || entrySide).trim().toLowerCase() === 'cr' ? 'Cr' : 'Dr';
        const signed = allocSide === 'Dr' ? amt : -amt;
        const key = makeKey(ledger.id, billNo);
        const existing = billMap.get(key);

        if (existing) {
          existing.netDr = roundToPaise(existing.netDr + signed);
        } else {
          const normalizedRefType: 'New Ref' | 'Advance' | 'On Account' =
            refTypeRaw === 'Advance' || refTypeRaw === 'On Account' ? refTypeRaw : 'New Ref';
          billMap.set(key, {
            id: `BILL_${ledger.id}_${billNo.replace(/[^A-Za-z0-9_-]/g, '_')}`,
            ledgerId: ledger.id,
            ledgerName: ledger.name,
            billNo,
            billDate: String(alloc.billDate || vDate),
            dueDate: String(alloc.dueDate || vDate),
            refType: normalizedRefType,
            originalAmount: amt,
            netDr: signed,
          });
        }
      }
    }
  }

  const openBills: AnkeOpenBillReference[] = [];
  for (const state of billMap.values()) {
    if (Math.abs(toPaise(state.netDr)) < 1) continue;
    openBills.push({
      id: state.id,
      ledgerId: state.ledgerId,
      ledgerName: state.ledgerName,
      billNo: state.billNo,
      billDate: state.billDate,
      dueDate: state.dueDate,
      refType: state.refType,
      originalAmount: state.originalAmount,
      pendingAmount: roundToPaise(Math.abs(state.netDr)),
      side: state.netDr >= 0 ? 'Dr' : 'Cr',
      carriedFromFy: normalizeFyKey(sourceFyKey),
    });
  }

  return openBills.sort((a, b) =>
    a.ledgerName.localeCompare(b.ledgerName) || a.billDate.localeCompare(b.billDate)
  );
}

function buildFallbackCompanyFile(companyId: string, fyBounds: AnkeFinancialYearBounds): AnkeCompanyFile {
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId,
    name: companyId,
    fyStart: fyBounds.fyStart,
    fyEnd: fyBounds.fyEnd,
    lockDate: null,
    features: { ...DEFAULT_COMPANY_FEATURES },
    voucherNumbering: createDefaultVoucherNumbering(),
    updatedAt: new Date().toISOString(),
  };
}

function resolveProfitTransferLedger(
  ledgers: readonly AnkeLedgerRecord[],
  preferredId?: string,
  preferredName?: string
): { id: string; name: string; exists: boolean } {
  if (preferredId) {
    const found = ledgers.find((l) => l.id === preferredId);
    if (found) return { id: found.id, name: found.name, exists: true };
  }

  const byPl = ledgers.find((l) => {
    const n = String(l.name || '').trim().toLowerCase();
    return n === 'profit & loss a/c' || n === 'profit and loss a/c' || n === 'profit & loss';
  });
  if (byPl) return { id: byPl.id, name: byPl.name, exists: true };

  const byReserve = ledgers.find((l) => {
    const g = String(l.group || l.parent || '').trim().toLowerCase();
    return g.includes('reserve') || g.includes('capital');
  });
  if (byReserve) return { id: byReserve.id, name: byReserve.name, exists: true };

  return {
    id: preferredId || 'LED_PROFIT_AND_LOSS',
    name: sanitizeTextInput(preferredName || 'Profit & Loss A/c', 120) || 'Profit & Loss A/c',
    exists: false,
  };
}

/**
 * Computes a complete, non-mutating Financial Year Rollover preview from the company's
 * encrypted `.anke` partitions so operators can review carried-forward ledgers, open bills,
 * closing stock valuation, net P&L transfer, and numbering resets before executing.
 */
export async function computeFinancialYearRolloverPreview(
  companyId: string,
  options: ExecuteRolloverOptions = {}
): Promise<AnkeFinancialYearRolloverPreview> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const activeBounds = companyFile
    ? getActiveFinancialYearBounds(companyFile)
    : getActiveFinancialYearBounds();

  const sourceFy = getFinancialYearBoundsFromKey(options.sourceFyKey || activeBounds.fyKey);
  const targetFy = options.targetFyKey
    ? getFinancialYearBoundsFromKey(options.targetFyKey)
    : getNextFinancialYearBounds(sourceFy.fyKey);

  if (targetFy.fyKey === sourceFy.fyKey) {
    throw new Error('Target Financial Year must be different from Source Financial Year.');
  }

  const [mastersFile, vouchersFile, inventoryFile] = await Promise.all([
    vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: sourceFy.fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
  ]);

  const ledgers = (mastersFile?.ledgers || []) as unknown as AnkeLedgerRecord[];
  const vouchers = (vouchersFile?.vouchers || []) as unknown as AnkeVoucherRecord[];
  const existingBillRefs = (vouchersFile?.billReferences || []) as Record<string, unknown>[];
  const stockItems = (inventoryFile?.stockItems || []) as unknown as AnkeStockItemRecord[];

  const savedValuation = (
    (companyFile?.companyFeatures as Record<string, unknown> | undefined)?.stockValuationMethod ||
    (companyFile?.statutoryFeatures as Record<string, unknown> | undefined)?.stockValuationMethod
  ) as AnkeStockValuationMethod | undefined;

  const valuationMethod: AnkeStockValuationMethod =
    options.valuationMethod ||
    (savedValuation === 'WEIGHTED_AVERAGE' ? 'WEIGHTED_AVERAGE' : undefined) ||
    getStockValuationMethod(safeId) ||
    'FIFO';

  // 1. Compute closing balance of every ledger for sourceFy
  const ledgerById = new Map<string, AnkeLedgerRecord>();
  const ledgerByName = new Map<string, AnkeLedgerRecord>();
  const periodDrById = new Map<string, number>();
  const periodCrById = new Map<string, number>();

  for (const l of ledgers) {
    if (!l || !l.id) continue;
    ledgerById.set(l.id, l);
    if (l.name) ledgerByName.set(String(l.name).trim().toLowerCase(), l);
  }

  const activeVouchers = vouchers.filter(isVoucherActiveForAccounting);
  for (const v of activeVouchers) {
    const entries = Array.isArray(v.entries) ? v.entries : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const amt = roundToPaise(Number(entry.amount) || 0);
      if (amt <= 0) continue;
      const matched =
        (entry.ledgerId ? ledgerById.get(entry.ledgerId) : undefined) ||
        (entry.ledgerName ? ledgerByName.get(String(entry.ledgerName).trim().toLowerCase()) : undefined);
      if (!matched) continue;
      if (entry.side === 'Dr') {
        periodDrById.set(matched.id, roundToPaise((periodDrById.get(matched.id) || 0) + amt));
      } else if (entry.side === 'Cr') {
        periodCrById.set(matched.id, roundToPaise((periodCrById.get(matched.id) || 0) + amt));
      }
    }
  }

  const balanceSheetLedgers: AnkeCarryForwardLedgerItem[] = [];
  const profitAndLossLedgers: AnkeCarryForwardLedgerItem[] = [];

  let totalIncome = 0;
  let totalExpense = 0;
  let plNetDrSum = 0;
  let existingStockLedgerNetDr = 0;
  let hasStockLedger = false;

  for (const l of ledgers) {
    if (!l || !l.id) continue;
    const group = String(l.group || l.parent || 'Current Assets');
    const { statementKind, nature } = classifyLedgerGroup(group);

    // Check if an FY-specific opening balance snapshot exists for sourceFy
    const fyOpenMap = l.openingBalancesByFy as
      | Record<string, { amount: number; side: AnkeEntrySide }>
      | undefined;
    const fySnap = fyOpenMap?.[sourceFy.fyKey];

    const rawOpening = fySnap
      ? Math.abs(roundToPaise(Number(fySnap.amount) || 0))
      : Math.abs(roundToPaise(Number(l.openingBalance) || 0));
    const openIsCr = fySnap ? fySnap.side === 'Cr' : isLedgerOpeningCredit(l, nature);
    const openingNetDr = openIsCr ? -rawOpening : rawOpening;

    const periodDebit = periodDrById.get(l.id) || 0;
    const periodCredit = periodCrById.get(l.id) || 0;
    const closingNetDr = roundToPaise(openingNetDr + periodDebit - periodCredit);
    const closingSide: AnkeEntrySide = closingNetDr >= 0 ? 'Dr' : 'Cr';
    const closingAmount = roundToPaise(Math.abs(closingNetDr));

    const carriedForwardAmount = statementKind === 'BALANCE_SHEET' ? closingAmount : 0;
    const carriedForwardSide: AnkeEntrySide =
      statementKind === 'BALANCE_SHEET' ? closingSide : nature === 'INCOME' ? 'Cr' : 'Dr';

    const row: AnkeCarryForwardLedgerItem = {
      ledgerId: l.id,
      ledgerName: l.name,
      group,
      statementKind,
      nature,
      openingNetDr,
      periodDebit,
      periodCredit,
      closingAmount,
      closingSide,
      closingNetDr,
      carriedForwardAmount,
      carriedForwardSide,
    };

    if (statementKind === 'BALANCE_SHEET') {
      balanceSheetLedgers.push(row);
      if (isStockInHandLedger(l)) {
        hasStockLedger = true;
        existingStockLedgerNetDr = roundToPaise(existingStockLedgerNetDr + closingNetDr);
      }
    } else {
      profitAndLossLedgers.push(row);
      plNetDrSum = roundToPaise(plNetDrSum + closingNetDr);
      if (closingNetDr < 0) {
        totalIncome = roundToPaise(totalIncome + Math.abs(closingNetDr));
      } else if (closingNetDr > 0) {
        totalExpense = roundToPaise(totalExpense + closingNetDr);
      }
    }
  }

  // 2. Compute Closing Stock Valuation using active F11 method (FIFO / WEIGHTED_AVERAGE)
  const stockValuation = computeClosingStockValuation(
    stockItems,
    activeVouchers,
    valuationMethod,
    sourceFy.fyKey
  );

  // Stock adjustment: when inventory items exist and Stock-in-Hand is synced, adjust P&L by
  // (closingStockValue - existingStockLedgerNetDr) so the new FY Opening Trial Balance stays exact
  const syncStock = options.syncStockInHandLedger !== false;
  const shouldAdjustStock =
    syncStock && (stockValuation.items.length > 0 || hasStockLedger) &&
    (stockValuation.totalClosingStockValue > 0 || existingStockLedgerNetDr !== 0);
  const stockAdjustment = shouldAdjustStock
    ? roundToPaise(stockValuation.totalClosingStockValue - existingStockLedgerNetDr)
    : 0;

  // Net Profit (>0 Cr) / Net Loss (<0 Dr)
  const netProfitOrLoss = roundToPaise(-plNetDrSum + stockAdjustment);

  const targetPlLedger = resolveProfitTransferLedger(
    ledgers,
    options.profitTransferLedgerId,
    options.profitTransferLedgerName
  );

  // 3. Extract open Bill-by-Bill pending references
  const openBillReferences = extractOpenBillReferences(
    ledgers,
    activeVouchers,
    existingBillRefs,
    sourceFy.fyKey
  );

  // 4. Compute voucher numbering resets (Rule 28)
  const numberingConfig =
    companyFile?.voucherNumbering && Object.keys(companyFile.voucherNumbering).length > 0
      ? companyFile.voucherNumbering
      : createDefaultVoucherNumbering();

  const existingCounters =
    (companyFile?.voucherCounters as Record<string, Record<string, number>> | undefined) || {};
  const sourceCounters = existingCounters[sourceFy.fyKey] || {};

  const numberingResets: AnkeRolloverNumberingReset[] = Object.entries(numberingConfig).map(
    ([voucherType, cfg]) => {
      const conf = cfg as AnkeVoucherNumberingConfig;
      const freq = conf?.restartFrequency || 'Yearly';
      const startNo = Number(conf?.startingNumber) > 0 ? Math.round(Number(conf.startingNumber)) : 1;
      if (freq === 'Yearly') {
        return {
          voucherType,
          restartFrequency: freq,
          action: 'RESET_TO_START',
          nextNumber: startNo,
          prefix: String(conf?.prefix || ''),
        };
      }
      const prevNext = Number(sourceCounters[voucherType]) || startNo;
      return {
        voucherType,
        restartFrequency: freq,
        action: 'RETAINED',
        nextNumber: prevNext,
        prefix: String(conf?.prefix || ''),
      };
    }
  );

  // 5. Simulate New FY Opening Trial Balance totals (exact 1-paisa reconciliation check)
  let openDr = 0;
  let openCr = 0;
  let stockApplied = false;
  let plApplied = false;

  for (const bs of balanceSheetLedgers) {
    let nextNetDr = bs.closingNetDr;

    if (shouldAdjustStock && !stockApplied && isStockInHandLedger(ledgerById.get(bs.ledgerId)!)) {
      nextNetDr = stockValuation.totalClosingStockValue;
      stockApplied = true;
    }

    if (bs.ledgerId === targetPlLedger.id) {
      nextNetDr = roundToPaise(nextNetDr - netProfitOrLoss);
      plApplied = true;
    }

    if (nextNetDr >= 0) {
      openDr = roundToPaise(openDr + nextNetDr);
    } else {
      openCr = roundToPaise(openCr + Math.abs(nextNetDr));
    }
  }

  if (shouldAdjustStock && !stockApplied && stockValuation.totalClosingStockValue > 0) {
    openDr = roundToPaise(openDr + stockValuation.totalClosingStockValue);
  }

  if (!plApplied && Math.abs(netProfitOrLoss) >= 0.01) {
    if (netProfitOrLoss > 0) {
      openCr = roundToPaise(openCr + netProfitOrLoss);
    } else {
      openDr = roundToPaise(openDr + Math.abs(netProfitOrLoss));
    }
  }

  return {
    companyId: safeId,
    companyName: companyFile?.name || safeId,
    sourceFy,
    targetFy,
    valuationMethod,
    totalVouchersInSourceFy: activeVouchers.length,
    balanceSheetLedgers,
    profitAndLossLedgers,
    openBillReferences,
    stockValuation,
    totalIncome,
    totalExpense,
    stockAdjustment,
    netProfitOrLoss,
    profitTransferLedgerId: targetPlLedger.id,
    profitTransferLedgerName: targetPlLedger.name,
    numberingResets,
    openingTrialBalanceDebit: openDr,
    openingTrialBalanceCredit: openCr,
    openingDifference: roundToPaise(openDr - openCr),
  };
}

// ============================================================================
// 1. Automated Financial Year Rollover Execution (Rules 12, 28, 31, 67)
// ============================================================================

/**
 * Executes a full, atomic Financial Year Rollover inside `Anke_Cloud_OS_Vault/CMP_XXXXX/`:
 * - Keeps prior year's `vouchers_<sourceFy>.anke` 100% intact.
 * - Carries forward Balance Sheet ledger closing balances & resets P&L ledgers in `masters.anke`.
 * - Transfers Net Profit & Loss to the Profit & Loss / Capital reserve ledger.
 * - Carries forward open Bill-by-Bill pending references into the new `vouchers_<targetFy>.anke`.
 * - Carries forward closing stock quantities & values (`FIFO` / `WEIGHTED_AVERAGE`) in `inventory.anke`.
 * - Resets `Yearly` automatic voucher numbering counters to `1` in `company.anke`.
 * - Appends an immutable rollover audit entry into `edit_log.anke`.
 */
export async function executeFinancialYearRollover(
  companyId: string,
  options: ExecuteRolloverOptions = {}
): Promise<AnkeFinancialYearRolloverResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const preview = await computeFinancialYearRolloverPreview(safeId, options);
  const nowIso = new Date().toISOString();

  const [existingCompany, existingMasters, existingInventory, existingEditLog] = await Promise.all([
    vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeEditLogFile>(safeId, 'edit_log', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
  ]);

  // 1. Update masters.anke with carried Balance Sheet openings, zeroed P&L openings,
  //    Stock-in-Hand closing value, and Net Profit/Loss transfer to Reserve/Capital
  const currentLedgers = (existingMasters?.ledgers || []) as unknown as AnkeLedgerRecord[];
  const bsMap = new Map(preview.balanceSheetLedgers.map((b) => [b.ledgerId, b]));
  const plMap = new Map(preview.profitAndLossLedgers.map((p) => [p.ledgerId, p]));

  const syncStock = options.syncStockInHandLedger !== false;
  const shouldSyncStockLedger =
    syncStock &&
    (preview.stockValuation.items.length > 0 ||
      currentLedgers.some((l) => isStockInHandLedger(l))) &&
    (preview.stockValuation.totalClosingStockValue > 0 || preview.stockAdjustment !== 0);

  let stockLedgerUpdated = false;
  let plReserveUpdated = false;

  const updatedLedgers: Record<string, unknown>[] = currentLedgers.map((rawLedger) => {
    const ledger = { ...rawLedger };
    const existingFyMap = {
      ...((ledger.openingBalancesByFy as Record<string, { amount: number; side: AnkeEntrySide }>) ||
        {}),
    };

    const bsItem = bsMap.get(ledger.id);
    const plItem = plMap.get(ledger.id);

    // Preserve source FY opening snapshot before overwriting active opening
    if (!existingFyMap[preview.sourceFy.fyKey]) {
      const srcOpenNet = bsItem?.openingNetDr ?? plItem?.openingNetDr ?? 0;
      existingFyMap[preview.sourceFy.fyKey] = {
        amount: roundToPaise(Math.abs(srcOpenNet)),
        side: srcOpenNet >= 0 ? 'Dr' : 'Cr',
      };
    }

    if (bsItem) {
      let nextNetDr = bsItem.closingNetDr;

      if (shouldSyncStockLedger && !stockLedgerUpdated && isStockInHandLedger(ledger)) {
        nextNetDr = preview.stockValuation.totalClosingStockValue;
        stockLedgerUpdated = true;
      }

      if (ledger.id === preview.profitTransferLedgerId) {
        nextNetDr = roundToPaise(nextNetDr - preview.netProfitOrLoss);
        plReserveUpdated = true;
      }

      const nextAmount = roundToPaise(Math.abs(nextNetDr));
      const nextSide: AnkeEntrySide = nextNetDr >= 0 ? 'Dr' : 'Cr';
      ledger.openingBalance = nextAmount;
      ledger.openingType = nextSide;
      existingFyMap[preview.targetFy.fyKey] = { amount: nextAmount, side: nextSide };
    } else if (plItem) {
      const nextSide: AnkeEntrySide = plItem.nature === 'INCOME' ? 'Cr' : 'Dr';
      ledger.openingBalance = 0;
      ledger.openingType = nextSide;
      existingFyMap[preview.targetFy.fyKey] = { amount: 0, side: nextSide };
    }

    ledger.openingBalancesByFy = existingFyMap;
    return ledger;
  });

  // Create Stock-in-Hand ledger if closing stock > 0 and no Stock-in-Hand ledger existed yet
  if (shouldSyncStockLedger && !stockLedgerUpdated && preview.stockValuation.totalClosingStockValue > 0) {
    updatedLedgers.push({
      id: 'LED_STOCK_IN_HAND',
      name: 'Stock-in-Hand',
      group: 'Stock-in-Hand',
      parent: 'Current Assets',
      openingBalance: preview.stockValuation.totalClosingStockValue,
      openingType: 'Dr',
      openingBalancesByFy: {
        [preview.sourceFy.fyKey]: {
          amount: preview.stockValuation.totalOpeningStockValue,
          side: 'Dr',
        },
        [preview.targetFy.fyKey]: {
          amount: preview.stockValuation.totalClosingStockValue,
          side: 'Dr',
        },
      },
    });
  }

  // Create Profit & Loss A/c reserve ledger if net P&L is non-zero and no reserve ledger existed
  if (!plReserveUpdated && Math.abs(preview.netProfitOrLoss) >= 0.01) {
    const plAmount = roundToPaise(Math.abs(preview.netProfitOrLoss));
    const plSide: AnkeEntrySide = preview.netProfitOrLoss >= 0 ? 'Cr' : 'Dr';
    updatedLedgers.push({
      id: preview.profitTransferLedgerId,
      name: preview.profitTransferLedgerName,
      group: 'Reserves & Surplus',
      parent: 'Capital Account',
      openingBalance: plAmount,
      openingType: plSide,
      openingBalancesByFy: {
        [preview.sourceFy.fyKey]: { amount: 0, side: 'Cr' },
        [preview.targetFy.fyKey]: { amount: plAmount, side: plSide },
      },
    });
  }

  const nextMastersFile: AnkeMastersFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    groups: existingMasters?.groups ?? [],
    ledgers: updatedLedgers,
    costCenters: existingMasters?.costCenters ?? [],
    taxSlabs: existingMasters?.taxSlabs ?? [],
    priceLists: existingMasters?.priceLists ?? [],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'masters', nextMastersFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 2. Carry forward closing stock quantities & values into inventory.anke
  const stockValMap = new Map(preview.stockValuation.items.map((it) => [it.itemId, it]));
  const currentStockItems = (existingInventory?.stockItems || []) as unknown as AnkeStockItemRecord[];
  const updatedStockItems: Record<string, unknown>[] = currentStockItems.map((rawItem) => {
    const item = { ...rawItem };
    const val = stockValMap.get(item.id);
    if (!val) return item;

    const existingFyOpenings = {
      ...((item.fyOpenings as Record<string, Record<string, unknown>>) || {}),
    };
    if (!existingFyOpenings[preview.sourceFy.fyKey]) {
      existingFyOpenings[preview.sourceFy.fyKey] = {
        openingQty: val.openingQty,
        openingRate: Number(item.openingRate ?? item.rate ?? 0) || 0,
        openingValue: roundToPaise(
          val.openingQty * (Number(item.openingRate ?? item.rate ?? 0) || 0)
        ),
      };
    }
    existingFyOpenings[preview.targetFy.fyKey] = {
      openingQty: val.closingQty,
      openingRate: val.closingRate,
      openingValue: val.closingValue,
      valuationMethod: val.valuationMethod,
    };

    item.openingQty = val.closingQty;
    item.stockQty = val.closingQty;
    item.qty = val.closingQty;
    item.openingRate = val.closingRate;
    item.openingValue = val.closingValue;
    item.valuationMethod = val.valuationMethod;
    item.fyOpenings = existingFyOpenings;
    return item;
  });

  const nextInventoryFile: AnkeInventoryFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    stockItems: updatedStockItems,
    godowns: existingInventory?.godowns ?? [],
    batches: existingInventory?.batches ?? [],
    boms: existingInventory?.boms ?? [],
    units: existingInventory?.units ?? [],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'inventory', nextInventoryFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 3. Initialize new FY vouchers_YYYY_YY.anke with open Bill-by-Bill references (keeping prior FY intact!)
  const nextVouchersFile: AnkeVouchersFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    fyKey: preview.targetFy.fyKey,
    vouchers: [],
    billReferences: preview.openBillReferences as unknown as Record<string, unknown>[],
    rolloverMeta: {
      rolledOverFromFy: preview.sourceFy.fyKey,
      rolledOverAt: nowIso,
      valuationMethod: preview.valuationMethod,
      closingStockValue: preview.stockValuation.totalClosingStockValue,
      netProfitOrLoss: preview.netProfitOrLoss,
      profitTransferLedgerId: preview.profitTransferLedgerId,
      profitTransferLedgerName: preview.profitTransferLedgerName,
      carriedBalanceSheetLedgers: preview.balanceSheetLedgers.length,
      carriedOpenBills: preview.openBillReferences.length,
    },
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'vouchers', nextVouchersFile, {
    fy: preview.targetFy.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 4. Update company.anke with new FY bounds, availableFyKeys, reset Yearly voucher counters & rollover history
  const baseCompany = existingCompany ?? buildFallbackCompanyFile(safeId, preview.sourceFy);
  const existingAvailableFys = Array.isArray(baseCompany.availableFyKeys)
    ? (baseCompany.availableFyKeys as string[])
    : [];
  const availableFySet = new Set<string>([
    ...existingAvailableFys.map((k) => normalizeFyKey(k)),
    preview.sourceFy.fyKey,
    preview.targetFy.fyKey,
  ]);

  const existingCounters = {
    ...((baseCompany.voucherCounters as Record<string, Record<string, number>>) || {}),
  };
  const targetCounters: Record<string, number> = {};
  const resetVoucherTypes: string[] = [];

  for (const r of preview.numberingResets) {
    targetCounters[r.voucherType] = r.nextNumber;
    if (r.action === 'RESET_TO_START') {
      resetVoucherTypes.push(r.voucherType);
    }
  }
  existingCounters[preview.targetFy.fyKey] = targetCounters;

  const existingHistory = Array.isArray(baseCompany.rolloverHistory)
    ? (baseCompany.rolloverHistory as Record<string, unknown>[])
    : [];

  const nextCompanyFile: AnkeCompanyFile = {
    ...baseCompany,
    companyId: safeId,
    fyStart: preview.targetFy.fyStart,
    fyEnd: preview.targetFy.fyEnd,
    availableFyKeys: Array.from(availableFySet).sort(),
    voucherCounters: existingCounters,
    rolloverHistory: [
      ...existingHistory,
      {
        fromFy: preview.sourceFy.fyKey,
        toFy: preview.targetFy.fyKey,
        rolledOverAt: nowIso,
        valuationMethod: preview.valuationMethod,
        netProfitOrLoss: preview.netProfitOrLoss,
        closingStockValue: preview.stockValuation.totalClosingStockValue,
        resetVoucherTypes,
      },
    ],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 5. Append immutable rollover audit entry to edit_log.anke (Rule 11 & Rule 67)
  const auditEntry: AnkeEditLogEntry = {
    id: `LOG_FY_${Date.now()}`,
    timestamp: nowIso,
    userId: sanitizeTextInput(options.userId || 'ADMIN', 64) || 'ADMIN',
    action: 'CREATE',
    entityType: 'FINANCIAL_YEAR_ROLLOVER',
    entityId: `${preview.sourceFy.fyKey}->${preview.targetFy.fyKey}`,
    summary: `Rolled over ${preview.sourceFy.fyLabel} to ${preview.targetFy.fyLabel} (${preview.balanceSheetLedgers.length} BS ledgers, ${preview.openBillReferences.length} open bills, stock ₹${preview.stockValuation.totalClosingStockValue.toFixed(2)} via ${preview.valuationMethod}, net P&L ₹${preview.netProfitOrLoss.toFixed(2)}).`,
  };

  const nextEditLog: AnkeEditLogFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    entries: [...(existingEditLog?.entries ?? []), auditEntry],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'edit_log', nextEditLog, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 6. Sync active period & company context
  setActivePeriodContext({
    companyId: safeId,
    fyKey: preview.targetFy.fyKey,
    fyLabel: preview.targetFy.fyLabel,
    fyStart: preview.targetFy.fyStart,
    fyEnd: preview.targetFy.fyEnd,
    fromDate: preview.targetFy.fyStart,
    toDate: preview.targetFy.fyEnd,
  });

  const activeCtx = getActiveCompanyContext();
  if (activeCtx && normalizeCompanyId(activeCtx.companyId) === safeId) {
    setActiveCompanyContext({
      ...activeCtx,
      fyStart: preview.targetFy.fyStart,
      fyEnd: preview.targetFy.fyEnd,
    });
  }

  const result: AnkeFinancialYearRolloverResult = {
    success: true,
    companyId: safeId,
    sourceFy: preview.sourceFy,
    targetFy: preview.targetFy,
    targetVoucherFileName: `vouchers_${preview.targetFy.fyKey}.anke`,
    sourceVoucherFileName: `vouchers_${preview.sourceFy.fyKey}.anke`,
    carriedBalanceSheetLedgers: preview.balanceSheetLedgers.length,
    resetProfitAndLossLedgers: preview.profitAndLossLedgers.length,
    carriedOpenBills: preview.openBillReferences.length,
    carriedStockItems: preview.stockValuation.items.length,
    closingStockValue: preview.stockValuation.totalClosingStockValue,
    valuationMethod: preview.valuationMethod,
    netProfitOrLoss: preview.netProfitOrLoss,
    profitTransferLedgerId: preview.profitTransferLedgerId,
    profitTransferLedgerName: preview.profitTransferLedgerName,
    resetVoucherTypes,
    openingDifference: preview.openingDifference,
    rolledOverAt: nowIso,
  };

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('anke:fy-rolled-over', {
        detail: result,
      })
    );
  }

  return result;
}

// ============================================================================
// Guided Full-Width Financial Year Rollover Screen (Rules 1, 2, 3, 12, 100)
// ============================================================================

export function renderFinancialYearRolloverHtml(
  preview: AnkeFinancialYearRolloverPreview,
  reserveCandidates: ReadonlyArray<{ id: string; name: string }> = []
): string {
  const safeCompany = escapeAnkeHtml(preview.companyName);
  const safeId = escapeAnkeHtml(preview.companyId);

  const reserveList =
    reserveCandidates.length > 0
      ? reserveCandidates
      : [{ id: preview.profitTransferLedgerId, name: preview.profitTransferLedgerName }];

  const reserveOpts = reserveList
    .map(
      (l) =>
        `<option value="${escapeAnkeHtml(l.id)}"${l.id === preview.profitTransferLedgerId ? ' selected' : ''}>${escapeAnkeHtml(l.name)}</option>`
    )
    .join('');

  const netLabel = preview.netProfitOrLoss >= 0 ? 'Net Profit (Cr)' : 'Net Loss (Dr)';
  const netDisplay = formatIndianCurrency(Math.abs(preview.netProfitOrLoss));

  const billRowsHtml =
    preview.openBillReferences.length > 0
      ? preview.openBillReferences
          .slice(0, 12)
          .map(
            (b) => `
          <tr>
            <td>${escapeAnkeHtml(b.ledgerName)}</td>
            <td class="anke-num">${escapeAnkeHtml(b.billNo)}</td>
            <td>${escapeAnkeHtml(formatIsoToIndianDate(b.billDate))}</td>
            <td>${escapeAnkeHtml(formatIsoToIndianDate(b.dueDate))}</td>
            <td>${escapeAnkeHtml(b.refType)}</td>
            <td class="anke-num">${escapeAnkeHtml(formatSideAmount(b.pendingAmount, b.side))}</td>
          </tr>
        `
          )
          .join('')
      : `<tr><td colspan="6" class="anke-cm-hint">No open Bill-by-Bill pending references in ${escapeAnkeHtml(preview.sourceFy.fyLabel)}.</td></tr>`;

  const numberingHtml = preview.numberingResets
    .map(
      (n) => `
      <div class="anke-fy-check-item">
        <span><strong>${escapeAnkeHtml(n.voucherType)}</strong> · Restart: ${escapeAnkeHtml(n.restartFrequency)}</span>
        <span class="anke-fy-check-status">${
          n.action === 'RESET_TO_START'
            ? `Reset to #${n.nextNumber}`
            : `Retained at #${n.nextNumber}`
        }</span>
      </div>
    `
    )
    .join('');

  return `
    <form class="anke-fy-wrap" data-anke-fy-rollover-form="1" autocomplete="off">
      <div class="anke-f11-banner">
        <div>
          <h2 class="anke-f11-title">Financial Year Rollover &amp; Carry-Forward</h2>
          <div class="anke-f11-subtitle">
            Company: <strong>${safeCompany}</strong> (<code>${safeId}</code>) ·
            <code>vouchers_${escapeAnkeHtml(preview.sourceFy.fyKey)}.anke</code> stays untouched
          </div>
        </div>
        <div class="anke-cm-hint">
          ${escapeAnkeHtml(preview.sourceFy.fyLabel)} (${escapeAnkeHtml(formatIsoToIndianDate(preview.sourceFy.fyStart))} – ${escapeAnkeHtml(formatIsoToIndianDate(preview.sourceFy.fyEnd))})
          &rarr; <strong>${escapeAnkeHtml(preview.targetFy.fyLabel)}</strong> (${escapeAnkeHtml(formatIsoToIndianDate(preview.targetFy.fyStart))} – ${escapeAnkeHtml(formatIsoToIndianDate(preview.targetFy.fyEnd))})
        </div>
      </div>

      <div class="anke-fy-summary-grid">
        <div class="anke-fy-stat">
          <div class="anke-fy-stat-label">Balance Sheet Ledgers</div>
          <div class="anke-fy-stat-value">${preview.balanceSheetLedgers.length}</div>
          <div class="anke-fy-stat-meta">${preview.profitAndLossLedgers.length} P&amp;L ledgers reset to ₹0.00</div>
        </div>
        <div class="anke-fy-stat">
          <div class="anke-fy-stat-label">Open Bill-by-Bill Refs</div>
          <div class="anke-fy-stat-value">${preview.openBillReferences.length}</div>
          <div class="anke-fy-stat-meta">Pending Debtor/Creditor bills carried</div>
        </div>
        <div class="anke-fy-stat">
          <div class="anke-fy-stat-label">Closing Stock (${escapeAnkeHtml(preview.valuationMethod)})</div>
          <div class="anke-fy-stat-value">${escapeAnkeHtml(formatIndianCurrency(preview.stockValuation.totalClosingStockValue))}</div>
          <div class="anke-fy-stat-meta">${preview.stockValuation.items.length} tracked stock items</div>
        </div>
        <div class="anke-fy-stat">
          <div class="anke-fy-stat-label">${netLabel} Transfer</div>
          <div class="anke-fy-stat-value is-accent">${escapeAnkeHtml(netDisplay)}</div>
          <div class="anke-fy-stat-meta">Opening Diff: ${escapeAnkeHtml(formatIndianCurrency(Math.abs(preview.openingDifference)))}</div>
        </div>
      </div>

      <section class="anke-f11-card">
        <div class="anke-f11-card-head">
          <span>1. Rollover Parameters &amp; Transfer Destination</span>
          <span>Encrypted Vault</span>
        </div>
        <div class="anke-fy-grid-2">
          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-fy-profit-ledger">Profit &amp; Loss / Capital Reserve Ledger</label>
            <select id="anke-fy-profit-ledger" class="anke-select" data-fy-field="profitTransferLedgerId" data-anke-row="1">
              ${reserveOpts}
            </select>
            <span class="anke-cm-hint">Receives ${netLabel} of ${escapeAnkeHtml(netDisplay)} on 01-04-${escapeAnkeHtml(preview.targetFy.fyStart.slice(0, 4))}.</span>
          </div>
          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-fy-valuation">Closing Stock Valuation Method (F11 Default)</label>
            <select id="anke-fy-valuation" class="anke-select" data-fy-field="valuationMethod" data-anke-row="1">
              <option value="FIFO"${preview.valuationMethod === 'FIFO' ? ' selected' : ''}>FIFO — First In, First Out</option>
              <option value="WEIGHTED_AVERAGE"${preview.valuationMethod === 'WEIGHTED_AVERAGE' ? ' selected' : ''}>WEIGHTED_AVERAGE — Weighted Average Cost</option>
            </select>
            <span class="anke-cm-hint">Carries forward opening qty &amp; valuation into <code>inventory.anke</code>.</span>
          </div>
        </div>
      </section>

      <section class="anke-f11-card">
        <div class="anke-f11-card-head">
          <span>2. Open Bill-by-Bill Pending References Carry-Forward (Rule 10)</span>
          <span>${preview.openBillReferences.length} Open Bills</span>
        </div>
        <div class="anke-fy-table-wrap">
          <table class="anke-table">
            <thead>
              <tr>
                <th>Party Ledger</th>
                <th class="anke-num">Bill No.</th>
                <th>Bill Date</th>
                <th>Due Date</th>
                <th>Ref Type</th>
                <th class="anke-num">Pending Balance</th>
              </tr>
            </thead>
            <tbody>
              ${billRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="anke-f11-card">
        <div class="anke-f11-card-head">
          <span>3. Automatic Voucher Numbering Counter Reset (Rule 28)</span>
          <span>Yearly &rarr; #1</span>
        </div>
        <div class="anke-fy-checklist">
          ${numberingHtml}
        </div>
      </section>
    </form>
  `;
}

/**
 * Mounts the guided full-width Financial Year Rollover screen using the 60-30-10 Matte Palette
 * and Universal 4-Way Keyboard Engine (`Ctrl+A` to execute rollover, `Esc` to step back).
 */
export function openFinancialYearRolloverScreen(
  container: HTMLElement,
  options: OpenRolloverScreenOptions = {}
): AnkeRolloverScreenHandle {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let currentPreview: AnkeFinancialYearRolloverPreview | null = null;
  let selectedProfitLedgerId: string | undefined;
  let selectedValuationMethod: AnkeStockValuationMethod | undefined;
  let executing = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'FY Rollover',
    screenTitle: 'Year-End Carry Forward',
    sidebarSections: [
      {
        title: 'Financial Year',
        items: [
          {
            id: 'fy-rollover',
            label: 'FY Rollover',
            shortcut: 'Ctrl+A',
            active: true,
          },
          {
            id: 'fy-switch-period',
            label: 'Switch Period',
            shortcut: 'Alt+F2',
            onClick: () => {
              openAltF2PeriodSwitcher({
                companyId,
                companyName,
                vault,
                passphraseOrCompanyKey: options.passphraseOrCompanyKey,
                skipCloudSync: options.skipCloudSync,
              });
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'fy-period-btn',
        label: 'Change Period',
        shortcut: 'Alt+F2',
        onClick: () => {
          openAltF2PeriodSwitcher({
            companyId,
            companyName,
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
          });
        },
      },
      {
        id: 'fy-execute-top',
        label: 'Execute Rollover',
        shortcut: 'Ctrl+A',
        onClick: () => {
          void handleExecute();
        },
      },
    ],
    mainHtml: `<div class="anke-cm-hint">Computing Financial Year rollover summary for ${escapeAnkeHtml(companyName)}...</div>`,
    footerLeftHtml:
      '<span><strong>↑↓</strong> Navigate · <strong>Alt+F2</strong> Switch Period · <strong>Ctrl+A</strong> Execute Rollover · <strong>Esc</strong> Back</span>',
    footerActions: [
      {
        id: 'fy-cancel',
        label: 'Cancel',
        shortcut: 'Esc',
        onClick: () => options.onCancel?.(),
      },
      {
        id: 'fy-execute',
        label: 'Initialize Next FY',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => {
          void handleExecute();
        },
      },
    ],
  });

  const mainEl = shell.mainEl!;

  const refreshPreview = async (): Promise<void> => {
    try {
      const preview = await computeFinancialYearRolloverPreview(companyId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        sourceFyKey: options.sourceFyKey,
        valuationMethod: selectedValuationMethod,
        profitTransferLedgerId: selectedProfitLedgerId,
      });
      currentPreview = preview;
      selectedProfitLedgerId = preview.profitTransferLedgerId;
      selectedValuationMethod = preview.valuationMethod;

      const reserveCandidates = preview.balanceSheetLedgers
        .filter((l) => l.nature === 'CAPITAL')
        .map((l) => ({ id: l.ledgerId, name: l.ledgerName }));
      if (!reserveCandidates.some((r) => r.id === preview.profitTransferLedgerId)) {
        reserveCandidates.unshift({
          id: preview.profitTransferLedgerId,
          name: preview.profitTransferLedgerName,
        });
      }

      mainEl.innerHTML = renderFinancialYearRolloverHtml(preview, reserveCandidates);
      // Deterministic first-input auto-focus (Rule 16)
      mainEl.querySelector<HTMLSelectElement>('[data-fy-field="profitTransferLedgerId"]')?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to compute FY rollover preview.';
      mainEl.innerHTML = `<div class="anke-cm-hint is-error">${escapeAnkeHtml(msg)}</div>`;
    }
  };

  const handleExecute = async (): Promise<void> => {
    if (executing || !currentPreview) return;
    executing = true;
    try {
      const res = await executeFinancialYearRollover(companyId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        sourceFyKey: currentPreview.sourceFy.fyKey,
        targetFyKey: currentPreview.targetFy.fyKey,
        valuationMethod: selectedValuationMethod,
        profitTransferLedgerId: selectedProfitLedgerId,
      });
      showToast(
        `${res.targetFy.fyLabel} initialized (${res.carriedBalanceSheetLedgers} ledgers, ${res.carriedOpenBills} open bills carried forward)`,
        'success',
        2000
      );
      options.onCompleted?.(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Financial Year rollover failed.', 'error', 2600);
    } finally {
      executing = false;
    }
  };

  mainEl.addEventListener('change', (rawEvent: Event) => {
    const target = rawEvent.target as HTMLElement | null;
    if (!target) return;
    const field = target.getAttribute('data-fy-field');
    if (field === 'profitTransferLedgerId' && target instanceof HTMLSelectElement) {
      selectedProfitLedgerId = target.value;
      void refreshPreview();
    } else if (field === 'valuationMethod' && target instanceof HTMLSelectElement) {
      selectedValuationMethod =
        target.value === 'WEIGHTED_AVERAGE' ? 'WEIGHTED_AVERAGE' : 'FIFO';
      void refreshPreview();
    }
  });

  mainEl.addEventListener('submit', (e: Event) => {
    e.preventDefault();
    void handleExecute();
  });

  const keyboard = attachUniversalAnkeKeyboard(shell.rootEl || container, {
    screenName: 'Financial Year Rollover',
    onSave: () => {
      void handleExecute();
    },
    onEscape: () => {
      options.onCancel?.();
    },
    onPeriodShortcut: () => {
      openAltF2PeriodSwitcher({
        companyId,
        companyName,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      });
    },
  });

  void refreshPreview();

  return {
    shell,
    keyboard,
    getPreview: () => currentPreview,
    destroy: () => {
      keyboard.destroy();
      shell.destroy();
    },
  };
}

// ============================================================================
// 2. Universal `Alt+F2` Financial Year & Working Period Switcher (Rules 12, 23, 100)
// ============================================================================

const activePeriodByCompany = new Map<string, AnkeActivePeriodContext>();
const periodListeners = new Set<AnkePeriodChangeListener>();
let activeAltF2DrawerHandle: AnkeAltF2DrawerHandle | null = null;

function notifyPeriodListeners(period: AnkeActivePeriodContext): void {
  const snapshot = { ...period };
  for (const fn of periodListeners) {
    try {
      fn(snapshot);
    } catch {
      // Ignore subscriber error
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('anke:period-changed', { detail: snapshot }));
  }
}

export function subscribePeriodChange(listener: AnkePeriodChangeListener): () => void {
  periodListeners.add(listener);
  return () => {
    periodListeners.delete(listener);
  };
}

export function setActivePeriodContext(period: AnkeActivePeriodContext): AnkeActivePeriodContext {
  const safeId = normalizeCompanyId(period.companyId);
  const fyBounds = getFinancialYearBoundsFromKey(period.fyKey);
  const next: AnkeActivePeriodContext = {
    companyId: safeId,
    fyKey: fyBounds.fyKey,
    fyLabel: fyBounds.fyLabel,
    fyStart: fyBounds.fyStart,
    fyEnd: fyBounds.fyEnd,
    fromDate: period.fromDate || fyBounds.fyStart,
    toDate: period.toDate || fyBounds.fyEnd,
  };
  activePeriodByCompany.set(safeId, next);
  notifyPeriodListeners(next);
  return { ...next };
}

export function getActivePeriodContext(companyId?: string): AnkeActivePeriodContext {
  const activeCtx = getActiveCompanyContext();
  const safeId = normalizeCompanyId(companyId || activeCtx?.companyId || 'CMP_10001');
  const cached = activePeriodByCompany.get(safeId);
  if (cached) return { ...cached };

  const bounds =
    activeCtx && normalizeCompanyId(activeCtx.companyId) === safeId
      ? getActiveFinancialYearBounds({ fyStart: activeCtx.fyStart, fyEnd: activeCtx.fyEnd })
      : getActiveFinancialYearBounds();

  return {
    companyId: safeId,
    fyKey: bounds.fyKey,
    fyLabel: bounds.fyLabel,
    fyStart: bounds.fyStart,
    fyEnd: bounds.fyEnd,
    fromDate: bounds.fyStart,
    toDate: bounds.fyEnd,
  };
}

export function clearActivePeriodCache(companyId?: string): void {
  if (!companyId) {
    activePeriodByCompany.clear();
    return;
  }
  activePeriodByCompany.delete(normalizeCompanyId(companyId));
}

/**
 * Discovers all available Financial Year partitions (`vouchers_YYYY_YY.anke`) for a company
 * by merging encrypted local vault partitions with `company.anke` metadata.
 */
export async function listAvailableFinancialYears(
  companyId: string,
  options: FinancialYearVaultOptions = {}
): Promise<AnkeAvailableFyPartition[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const [companyFile, storedFyKeys] = await Promise.all([
    vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.listCompanyFyPartitions(safeId),
  ]);

  const currentPeriod = getActivePeriodContext(safeId);
  const activeFyKey = companyFile
    ? getActiveFinancialYearBounds(companyFile).fyKey
    : currentPeriod.fyKey;

  const fyKeySet = new Set<string>(storedFyKeys);
  fyKeySet.add(activeFyKey);
  fyKeySet.add(currentPeriod.fyKey);

  if (Array.isArray(companyFile?.availableFyKeys)) {
    for (const k of companyFile.availableFyKeys as string[]) {
      fyKeySet.add(normalizeFyKey(k));
    }
  }

  const storedSet = new Set<string>(storedFyKeys);
  const sortedKeys = Array.from(fyKeySet).sort().reverse();
  const results: AnkeAvailableFyPartition[] = [];

  for (const fyKey of sortedKeys) {
    const bounds = getFinancialYearBoundsFromKey(fyKey);
    const hasPartition = storedSet.has(fyKey);
    let voucherCount = 0;

    if (hasPartition) {
      const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
        fy: fyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      voucherCount = Array.isArray(vFile?.vouchers) ? vFile.vouchers.length : 0;
    }

    results.push({
      fyKey: bounds.fyKey,
      fyLabel: bounds.fyLabel,
      fyStart: bounds.fyStart,
      fyEnd: bounds.fyEnd,
      fileName: `vouchers_${bounds.fyKey}.anke`,
      voucherCount,
      isCurrent: bounds.fyKey === currentPeriod.fyKey,
      hasVaultPartition: hasPartition,
    });
  }

  return results;
}

/**
 * Switches the active company's working Financial Year partition (`vouchers_YYYY_YY.anke`)
 * and sets the working date range to the full FY (`01-04-YYYY` to `31-03-YYYY+1`).
 */
export async function switchActiveFinancialYear(
  companyId: string,
  targetFyKey: string,
  options: FinancialYearVaultOptions = {}
): Promise<AnkeActivePeriodContext> {
  const safeId = normalizeCompanyId(companyId);
  const bounds = getFinancialYearBoundsFromKey(targetFyKey);

  const period = setActivePeriodContext({
    companyId: safeId,
    fyKey: bounds.fyKey,
    fyLabel: bounds.fyLabel,
    fyStart: bounds.fyStart,
    fyEnd: bounds.fyEnd,
    fromDate: bounds.fyStart,
    toDate: bounds.fyEnd,
  });

  const activeCtx = getActiveCompanyContext();
  if (activeCtx && normalizeCompanyId(activeCtx.companyId) === safeId) {
    setActiveCompanyContext({
      ...activeCtx,
      fyStart: bounds.fyStart,
      fyEnd: bounds.fyEnd,
    });
  }

  // Persist active FY pointer cleanly in company.anke if it already exists
  const vault = options.vault ?? ankeVaultEngine;
  const existingCompany = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (existingCompany) {
    const knownKeys = new Set<string>([
      ...(Array.isArray(existingCompany.availableFyKeys)
        ? (existingCompany.availableFyKeys as string[]).map((k) => normalizeFyKey(k))
        : []),
      bounds.fyKey,
    ]);
    await vault.saveVaultPartition(
      safeId,
      'company',
      {
        ...existingCompany,
        fyStart: bounds.fyStart,
        fyEnd: bounds.fyEnd,
        availableFyKeys: Array.from(knownKeys).sort(),
        updatedAt: new Date().toISOString(),
      },
      {
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
  }

  return period;
}

/**
 * Parses `From Date` and `To Date` using Anke smart date shorthand (`5`, `5-12`, `+`, `-`, `t`),
 * validates `From Date <= To Date`, and updates the active working/report period context.
 */
export function applyWorkingPeriodRange(
  companyId: string,
  fromInput: string,
  toInput: string,
  options: { basePeriod?: AnkeActivePeriodContext } = {}
): AnkeActivePeriodContext {
  const safeId = normalizeCompanyId(companyId);
  const base = options.basePeriod ?? getActivePeriodContext(safeId);

  const parsedFrom = parseSmartDate(fromInput, base.fromDate, base.fyStart);
  if (!parsedFrom) {
    throw new Error(`Invalid From Date "${fromInput}". Try 01-04-2026, 5-12, 5, or +/-.`);
  }

  const parsedTo = parseSmartDate(toInput, base.toDate, base.fyStart);
  if (!parsedTo) {
    throw new Error(`Invalid To Date "${toInput}". Try 31-03-2027, 5-12, 5, or +/-.`);
  }

  if (parsedFrom > parsedTo) {
    throw new Error(
      `From Date (${formatIsoToIndianDate(parsedFrom)}) cannot be after To Date (${formatIsoToIndianDate(parsedTo)}).`
    );
  }

  // Derive FY bounds from From Date so switching across FY boundaries updates partition cleanly
  const derivedFy = getActiveFinancialYearBounds(parsedFrom);

  return setActivePeriodContext({
    companyId: safeId,
    fyKey: derivedFy.fyKey,
    fyLabel: derivedFy.fyLabel,
    fyStart: derivedFy.fyStart,
    fyEnd: derivedFy.fyEnd,
    fromDate: parsedFrom,
    toDate: parsedTo,
  });
}

export function renderAltF2PeriodDrawerHtml(
  period: AnkeActivePeriodContext,
  partitions: readonly AnkeAvailableFyPartition[],
  companyName?: string
): string {
  const safeCompany = escapeAnkeHtml(companyName || period.companyId);

  const fyItemsHtml = partitions
    .map(
      (p, idx) => `
      <button
        type="button"
        class="anke-altf2-fy-item${p.fyKey === period.fyKey ? ' is-active' : ''}"
        data-altf2-fy-key="${escapeAnkeHtml(p.fyKey)}"
        data-altf2-fy-idx="${idx}"
      >
        <div class="anke-altf2-fy-row">
          <span class="anke-altf2-fy-label">${escapeAnkeHtml(p.fyLabel)}</span>
          <span class="anke-altf2-fy-tag">${
            p.fyKey === period.fyKey ? 'Active' : `${p.voucherCount} Vouchers`
          }</span>
        </div>
        <div class="anke-altf2-fy-meta">
          ${escapeAnkeHtml(formatIsoToIndianDate(p.fyStart))} to ${escapeAnkeHtml(formatIsoToIndianDate(p.fyEnd))} · ${escapeAnkeHtml(p.fileName)}
        </div>
      </button>
    `
    )
    .join('');

  return `
    <div class="anke-altf2-drawer" role="dialog" aria-modal="true" aria-label="Alt+F2 Change Financial Year & Working Period">
      <div class="anke-altf2-header">
        <div>
          <div class="anke-altf2-title">Alt+F2: Change Period &amp; Financial Year</div>
          <div class="anke-altf2-sub">${safeCompany} · Active: ${escapeAnkeHtml(period.fyLabel)}</div>
        </div>
        <button type="button" class="anke-fuzzy-close-btn" data-altf2-close="1" title="Close (Esc)" aria-label="Close Period Switcher">&times;</button>
      </div>

      <div class="anke-altf2-body">
        <section class="anke-altf2-section">
          <div class="anke-altf2-section-head">Working / Report Date Window</div>
          <div class="anke-altf2-date-grid">
            <div class="anke-cm-field">
              <label class="anke-cm-label" for="anke-altf2-from">From Date</label>
              <input
                id="anke-altf2-from"
                type="text"
                class="anke-input"
                data-altf2-input="from"
                value="${escapeAnkeHtml(formatIsoToIndianDate(period.fromDate))}"
                placeholder="01-04-2026 or 5-12"
              />
              <span class="anke-cm-hint" data-altf2-hint="from">ISO: ${escapeAnkeHtml(period.fromDate)}</span>
            </div>
            <div class="anke-cm-field">
              <label class="anke-cm-label" for="anke-altf2-to">To Date</label>
              <input
                id="anke-altf2-to"
                type="text"
                class="anke-input"
                data-altf2-input="to"
                value="${escapeAnkeHtml(formatIsoToIndianDate(period.toDate))}"
                placeholder="31-03-2027 or +"
              />
              <span class="anke-cm-hint" data-altf2-hint="to">ISO: ${escapeAnkeHtml(period.toDate)}</span>
            </div>
          </div>
          <div class="anke-altf2-presets">
            <button type="button" class="anke-btn anke-btn-sm" data-altf2-preset="FULL_FY">Full FY</button>
            <button type="button" class="anke-btn anke-btn-sm" data-altf2-preset="Q1">Q1 (Apr–Jun)</button>
            <button type="button" class="anke-btn anke-btn-sm" data-altf2-preset="Q2">Q2 (Jul–Sep)</button>
            <button type="button" class="anke-btn anke-btn-sm" data-altf2-preset="Q3">Q3 (Oct–Dec)</button>
            <button type="button" class="anke-btn anke-btn-sm" data-altf2-preset="Q4">Q4 (Jan–Mar)</button>
          </div>
        </section>

        <section class="anke-altf2-section">
          <div class="anke-altf2-section-head">Financial Year Partitions (vouchers_YYYY_YY.anke)</div>
          <div class="anke-altf2-fy-list" data-altf2-fy-list="1">
            ${fyItemsHtml}
          </div>
        </section>

        <div class="anke-cm-hint">
          Smart shorthand supported: type <strong>5</strong> (5th of month), <strong>5-12</strong> (5 Dec), or <strong>+</strong>/<strong>-</strong> (step day).
        </div>
      </div>

      <div class="anke-altf2-footer">
        <button type="button" class="anke-btn anke-btn-sm" data-altf2-rollover="1">FY Rollover</button>
        <div class="anke-f12-footer-actions">
          <button type="button" class="anke-btn anke-btn-sm" data-altf2-close="1">Cancel [Esc]</button>
          <button type="button" class="anke-btn anke-btn-primary anke-btn-sm" data-altf2-apply="1">Apply Period [Enter]</button>
        </div>
      </div>
    </div>
  `;
}

export function closeAltF2PeriodSwitcher(): void {
  activeAltF2DrawerHandle?.close();
}

export function isAltF2PeriodSwitcherOpen(): boolean {
  return Boolean(activeAltF2DrawerHandle?.isOpen());
}

/**
 * Opens the crisp Left-Overlay `Alt+F2` Financial Year & Working Period Switcher Drawer
 * positioned directly over the left F-series sidebar (Rule 12 & Rule 100).
 */
export function openAltF2PeriodSwitcher(
  options: OpenAltF2PeriodSwitcherOptions = {}
): AnkeAltF2DrawerHandle {
  closeAltF2PeriodSwitcher();

  if (typeof document === 'undefined' || !document.body) {
    return { close: () => {}, isOpen: () => false };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  const currentPeriod = getActivePeriodContext(companyId);
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let openState = true;
  let partitions: AnkeAvailableFyPartition[] = [
    {
      fyKey: currentPeriod.fyKey,
      fyLabel: currentPeriod.fyLabel,
      fyStart: currentPeriod.fyStart,
      fyEnd: currentPeriod.fyEnd,
      fileName: `vouchers_${currentPeriod.fyKey}.anke`,
      voucherCount: 0,
      isCurrent: true,
      hasVaultPartition: false,
    },
  ];
  let workingPeriod = { ...currentPeriod };

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-altf2-backdrop anke-no-print';
  backdrop.setAttribute('data-anke-altf2-backdrop', '1');
  backdrop.innerHTML = renderAltF2PeriodDrawerHtml(workingPeriod, partitions, companyName);
  document.body.appendChild(backdrop);

  const getFromInput = (): HTMLInputElement | null =>
    backdrop.querySelector<HTMLInputElement>('[data-altf2-input="from"]');
  const getToInput = (): HTMLInputElement | null =>
    backdrop.querySelector<HTMLInputElement>('[data-altf2-input="to"]');

  const updateDateHints = (): void => {
    const fromIn = getFromInput();
    const toIn = getToInput();
    const fromHint = backdrop.querySelector<HTMLElement>('[data-altf2-hint="from"]');
    const toHint = backdrop.querySelector<HTMLElement>('[data-altf2-hint="to"]');

    if (fromIn && fromHint) {
      const parsed = parseSmartDate(fromIn.value, workingPeriod.fromDate, workingPeriod.fyStart);
      if (parsed) {
        fromHint.textContent = `ISO: ${parsed}`;
        fromHint.className = 'anke-cm-hint is-valid';
      } else {
        fromHint.textContent = 'Invalid date shorthand';
        fromHint.className = 'anke-cm-hint is-error';
      }
    }

    if (toIn && toHint) {
      const parsed = parseSmartDate(toIn.value, workingPeriod.toDate, workingPeriod.fyStart);
      if (parsed) {
        toHint.textContent = `ISO: ${parsed}`;
        toHint.className = 'anke-cm-hint is-valid';
      } else {
        toHint.textContent = 'Invalid date shorthand';
        toHint.className = 'anke-cm-hint is-error';
      }
    }
  };

  const cleanupAndClose = (): void => {
    if (!openState) return;
    openState = false;
    window.removeEventListener('keydown', onGlobalKeydown, true);
    backdrop.remove();
    if (activeAltF2DrawerHandle === handle) {
      activeAltF2DrawerHandle = null;
    }
    if (previousFocus && document.body.contains(previousFocus)) {
      previousFocus.focus();
    }
    options.onClose?.();
  };

  const handleApplyRange = (): void => {
    const fromVal = getFromInput()?.value ?? '';
    const toVal = getToInput()?.value ?? '';
    try {
      const updated = applyWorkingPeriodRange(companyId, fromVal, toVal, {
        basePeriod: workingPeriod,
      });
      showToast(
        `Period set: ${formatIsoToIndianDate(updated.fromDate)} to ${formatIsoToIndianDate(updated.toDate)} (${updated.fyLabel})`,
        'success',
        2000
      );
      options.onPeriodChanged?.(updated);
      cleanupAndClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid period range.', 'error', 2400);
    }
  };

  const handleSwitchFy = async (fyKey: string): Promise<void> => {
    try {
      const updated = await switchActiveFinancialYear(companyId, fyKey, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      });
      showToast(
        `Switched to ${updated.fyLabel} (${formatIsoToIndianDate(updated.fyStart)} – ${formatIsoToIndianDate(updated.fyEnd)})`,
        'success',
        2000
      );
      options.onPeriodChanged?.(updated);
      cleanupAndClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to switch Financial Year.', 'error', 2400);
    }
  };

  const applyPreset = (preset: string): void => {
    const startYear = Number(workingPeriod.fyStart.slice(0, 4));
    const endYear = startYear + 1;
    let fromIso = workingPeriod.fyStart;
    let toIso = workingPeriod.fyEnd;

    if (preset === 'Q1') {
      fromIso = `${startYear}-04-01`;
      toIso = `${startYear}-06-30`;
    } else if (preset === 'Q2') {
      fromIso = `${startYear}-07-01`;
      toIso = `${startYear}-09-30`;
    } else if (preset === 'Q3') {
      fromIso = `${startYear}-10-01`;
      toIso = `${startYear}-12-31`;
    } else if (preset === 'Q4') {
      fromIso = `${endYear}-01-01`;
      toIso = `${endYear}-03-31`;
    }

    const fromIn = getFromInput();
    const toIn = getToInput();
    if (fromIn) fromIn.value = formatIsoToIndianDate(fromIso);
    if (toIn) toIn.value = formatIsoToIndianDate(toIso);
    workingPeriod = { ...workingPeriod, fromDate: fromIso, toDate: toIso };
    updateDateHints();
  };

  const onGlobalKeydown = (e: KeyboardEvent): void => {
    if (!openState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanupAndClose();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      e.stopPropagation();
      handleApplyRange();
      return;
    }
    if (e.key === 'Enter') {
      const active = document.activeElement as HTMLElement | null;
      const fromIn = getFromInput();
      const toIn = getToInput();
      if (fromIn && active === fromIn) {
        e.preventDefault();
        const parsed = parseSmartDate(
          fromIn.value,
          workingPeriod.fromDate,
          workingPeriod.fyStart
        );
        if (parsed) {
          fromIn.value = formatIsoToIndianDate(parsed);
          workingPeriod.fromDate = parsed;
          updateDateHints();
        }
        toIn?.focus();
        toIn?.select();
        return;
      }
      if (toIn && active === toIn) {
        e.preventDefault();
        handleApplyRange();
        return;
      }
    }
  };

  backdrop.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.target === backdrop) {
      e.preventDefault();
      cleanupAndClose();
    }
  });

  backdrop.addEventListener('input', (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target?.hasAttribute('data-altf2-input')) {
      updateDateHints();
    }
  });

  backdrop.addEventListener('click', (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (target.closest('[data-altf2-close="1"]')) {
      cleanupAndClose();
      return;
    }
    if (target.closest('[data-altf2-apply="1"]')) {
      handleApplyRange();
      return;
    }
    if (target.closest('[data-altf2-rollover="1"]')) {
      cleanupAndClose();
      options.onOpenRollover?.();
      return;
    }
    const presetBtn = target.closest<HTMLElement>('[data-altf2-preset]');
    if (presetBtn) {
      applyPreset(presetBtn.getAttribute('data-altf2-preset') || 'FULL_FY');
      return;
    }
    const fyBtn = target.closest<HTMLElement>('[data-altf2-fy-key]');
    if (fyBtn) {
      const fyKey = fyBtn.getAttribute('data-altf2-fy-key');
      if (fyKey) void handleSwitchFy(fyKey);
    }
  });

  window.addEventListener('keydown', onGlobalKeydown, true);

  // Hydrate all available vouchers_YYYY_YY.anke partitions from encrypted vault asynchronously
  void listAvailableFinancialYears(companyId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  }).then((loaded) => {
    if (!openState || loaded.length === 0) return;
    partitions = loaded;
    const listEl = backdrop.querySelector<HTMLElement>('[data-altf2-fy-list="1"]');
    if (listEl) {
      listEl.innerHTML = partitions
        .map(
          (p, idx) => `
        <button
          type="button"
          class="anke-altf2-fy-item${p.fyKey === workingPeriod.fyKey ? ' is-active' : ''}"
          data-altf2-fy-key="${escapeAnkeHtml(p.fyKey)}"
          data-altf2-fy-idx="${idx}"
        >
          <div class="anke-altf2-fy-row">
            <span class="anke-altf2-fy-label">${escapeAnkeHtml(p.fyLabel)}</span>
            <span class="anke-altf2-fy-tag">${
              p.fyKey === workingPeriod.fyKey ? 'Active' : `${p.voucherCount} Vouchers`
            }</span>
          </div>
          <div class="anke-altf2-fy-meta">
            ${escapeAnkeHtml(formatIsoToIndianDate(p.fyStart))} to ${escapeAnkeHtml(formatIsoToIndianDate(p.fyEnd))} · ${escapeAnkeHtml(p.fileName)}
          </div>
        </button>
      `
        )
        .join('');
    }
  });

  // Deterministic first-input auto-focus (Rule 16)
  const fromEl = getFromInput();
  fromEl?.focus();
  fromEl?.select();

  const handle: AnkeAltF2DrawerHandle = {
    close: cleanupAndClose,
    isOpen: () => openState,
  };
  activeAltF2DrawerHandle = handle;
  return handle;
}

/**
 * Binds the global `Alt+F2` shortcut and `anke:open-alt-f2-period` custom event so any screen
 * in Anke Cloud OS can open the Left-Overlay Period & Financial Year Switcher immediately.
 */
export function attachGlobalAltF2PeriodShortcut(
  onOpenPeriodSwitcher?: () => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const trigger = (): void => {
    if (onOpenPeriodSwitcher) {
      onOpenPeriodSwitcher();
    } else {
      openAltF2PeriodSwitcher();
    }
  };

  const onKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'F2' && e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      trigger();
    }
  };

  const onCustomOpen = (): void => {
    trigger();
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('anke:open-alt-f2-period', onCustomOpen);

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('anke:open-alt-f2-period', onCustomOpen);
  };
}
