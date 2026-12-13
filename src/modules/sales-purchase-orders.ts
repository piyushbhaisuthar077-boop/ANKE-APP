/**
 * ANKE CLOUD OS — CTRL+F8: SALES ORDER & CTRL+F9: PURCHASE ORDER ENGINE
 * WITH PENDING ORDER TRACKING, STOCK RESERVATION & BACKORDER PRE-CLOSE
 * Enforces Rules 1, 2, 3, 5, 8, 12, 13, 15, 16, 17, 18, 19, 21, 23, 24, 25, 26, 28,
 * 32, 33, 39, 40, 46, 62, 65, 66, 67, 88, 91, 92, 97, 99, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Global Order Shortcuts (`registerOrderVoucherGlobalShortcuts`):
 *    - `Ctrl+F8` -> Sales Order
 *    - `Ctrl+F9` -> Purchase Order
 * 2. Full-Width Single-Entry Order Screen (`openOrderScreen`):
 *    - 60-30-10 Matte Ivory UI (`#FDFBF7`, `#333333`, `#800000`, `#D4AF37` Gold focus ring)
 *      using `renderAnkeShell`, `attachUniversalAnkeKeyboard`, and Left-Overlay fuzzy drawers
 *      (Rule 100) for Party A/c Name, Stock Items, Godown, and Linked Quotation.
 *    - Captures Order No. (Rule 28 automatic numbering), Order Date (Rule 32 Lock Date check),
 *      Order-level & Line-level Expected Delivery / Due Date, Payment & Delivery Terms, line items
 *      with Godown, Due On, Ordered Qty, Rate, Disc %, GST %, estimated CGST+SGST / IGST, and
 *      automatic Round Off (+/- ₹0.50).
 *    - Persists encrypted in `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` with
 *      `impactMode: "ORDER_BOOK"` so financial ledgers remain unaffected.
 * 3. Live Stock Reservation Calculator (`getItemOrderStockReservation`):
 *    - Computes `physicalStock`, `reservedSalesOrderQty`, `incomingPurchaseOrderQty`, and
 *      `netAvailableStock = physicalStock - reservedSalesOrderQty + incomingPurchaseOrderQty`
 *      at exact `0.01` precision (company-wide or per-Godown).
 * 4. Partial Fulfillment, Backorder Pre-Close & 1-Click Billing (`openPendingOrdersRegister`):
 *    - Tracks per-line `orderedQty`, `fulfilledQty`, `preClosedQty`, and `pendingQty` (`0.01`
 *      precision) across linked Delivery Challans / Receipt Notes and F8/F9 Invoices.
 *    - Virtual-scrolled Pending Orders Register (`createVirtualScrollTable`) with Left-Overlay
 *      filters (`All Orders`, `Sales Orders`, `Purchase Orders`, `Pending / Backorder`,
 *      `Overdue Delivery`, `Fulfilled / Pre-Closed`), 1-key conversion of pending quantities into
 *      `openSalesOrPurchaseInvoiceScreen` (F8/F9) or Challans, audited `Pre-Close / Short-Close`
 *      in `edit_log.anke`, CSV export (Rule 91), and 2-second non-blocking Toast confirmations.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeVoucherRecord,
  computeAutoRoundOff,
  roundToPaise,
  sanitizeCsvCell,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeSidebarSection,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeFuzzyContextHint,
  AnkeFuzzySelectionHandle,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  createVirtualScrollTable,
  fuzzyFilterRecords,
  renderFuzzySelectionList,
} from '../ui/anke-list-engine';
import {
  getEffectiveVoucherDate,
  recordStickyVoucherDate,
} from '../ui/anke-workspace-preferences';
import {
  INDIAN_GST_STATES,
  getActiveCompanyContext,
} from './company-manager';
import {
  AnkeF11FeatureConfig,
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import {
  formatInrAmount,
  initializeDefaultChartOfAccounts,
} from './chart-of-accounts';
import {
  AnkeLedgerMasterRecord,
  loadAllLedgers,
  openInlineAltCLedgerModal,
} from './ledger-master';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
  getLocalTodayIso,
  loadCompanySecurityConfig,
  normalizeIsoDateStrict,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';
import {
  commitVoucherNumber,
  generateNextVoucherNumber,
  resolveIndianFyFromIsoDate,
} from './voucher-numbering-costcenters-budgets';
import {
  AnkeInvoiceDraft,
  AnkeInvoiceLineItem,
  AnkeInvoiceVoucherType,
  AnkePersistedInvoiceVoucher,
  AnkeSalesOrPurchaseInvoiceScreenHandle,
  AnkeStockItemRecord,
  computeLivePartyBalance,
  computeLiveStockBalances,
  filterPartyLedgersForInvoice,
  formatInvoiceAmountInWords,
  loadAllStockItems,
  loadInvoicesForFy,
  lookupLastRateForPartyItem,
  openSalesOrPurchaseInvoiceScreen,
  resolveCompanyStateCode,
  resolveIndianStateLabel,
  saveSalesOrPurchaseInvoice,
} from './sales-purchase-invoicing';
import { openInlineAltCStockItemModal } from './inventory-item-master';
import {
  AnkeGodownMaster,
  DEFAULT_MAIN_GODOWN_ID,
  DEFAULT_MAIN_GODOWN_NAME,
  ensureDefaultMainLocationGodown,
  getItemGodownStock,
} from './godown-and-stock-journal';
import {
  AnkePersistedQuotationVoucher,
  computeDaysUntilDate,
  computeDefaultValidUntilIso,
  formatDisplayDate,
  loadQuotationsForFy,
} from './quotations-and-estimates';
import {
  ALLOWED_SALES_GST_RATES,
  ALLOWED_STOCK_UNITS,
  SalesGstRate,
  StockUnitUqc,
  normalizeGstRate,
  normalizeStateCode,
  normalizeStockUnit,
} from '../utils/sales-voucher';
import {
  AnkeCreditLimitOverrideRequest,
  AnkePartyCreditExposureResult,
  evaluatePartyCreditExposure,
  verifyAndLogCreditLimitOverride,
} from './credit-limit-interest-and-reminders';

// ============================================================================
// 1. Constants & Types (Rules 12, 13, 18, 28, 32, 33, 39, 46, 62, 100)
// ============================================================================

export const DEFAULT_ORDER_DELIVERY_DAYS = 7;

export type AnkeOrderType = 'SALES_ORDER' | 'PURCHASE_ORDER';
export type AnkeOrderImpactMode = 'ORDER_BOOK';
export type AnkeOrderTaxRegime = 'GST_INTRA' | 'GST_INTER' | 'EXEMPT_NO_TAX';
export type AnkeOrderEffectiveStatus =
  | 'PENDING'
  | 'PARTIAL'
  | 'OVERDUE'
  | 'FULFILLED'
  | 'PRE_CLOSED'
  | 'CANCELLED';

export type AnkeOrderRegisterFilterKey =
  | 'ALL'
  | 'SALES_ORDERS'
  | 'PURCHASE_ORDERS'
  | 'PENDING_BACKORDER'
  | 'OVERDUE_DELIVERY'
  | 'FULFILLED_PRECLOSED';

export interface AnkeOrderEntryLine {
  id: string;
  itemId: string;
  itemName: string;
  hsnSac: string;
  godownId: string;
  godownName: string;
  dueDate: string;
  enableQuantity: boolean;
  enableGst: boolean;
  orderedQty: number;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
  preClosedQty: number;
}

export interface AnkeCalculatedOrderLine extends AnkeOrderEntryLine {
  qty: number;
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  lineTotal: number;
  fulfilledQty: number;
  pendingQty: number;
}

export interface AnkeOrderCalculationResult {
  orderType: AnkeOrderType;
  taxRegime: AnkeOrderTaxRegime;
  isInterState: boolean;
  lines: AnkeCalculatedOrderLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  rawTotal: number;
  autoRoundOff: number;
  roundOff: number;
  isRoundOffManual: boolean;
  grandTotal: number;
}

export interface AnkeOrderDraft {
  id?: string;
  orderType: AnkeOrderType;
  voucherNo: string;
  seriesId?: string;
  date: string;
  expectedDeliveryDate: string;
  referenceNo: string;
  linkedQuotationId: string;
  linkedQuotationNo: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  paymentTerms: string;
  deliveryTerms: string;
  manualRoundOffOverride: number | null;
  narration: string;
  lines: AnkeOrderEntryLine[];
}

export interface AnkePersistedOrderBookVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeOrderType;
  type: AnkeOrderType;
  orderType: AnkeOrderType;
  documentTitle: 'SALES ORDER' | 'PURCHASE ORDER';
  impactMode: AnkeOrderImpactMode;
  affectsAccounts: false;
  affectsStock: false;
  isOptional: true;
  voucherStatusTag: 'OPTIONAL';
  status: 'optional';
  seriesId?: string;
  date: string;
  expectedDeliveryDate: string;
  fyKey: string;
  referenceNo: string;
  linkedQuotationId?: string;
  linkedQuotationNo?: string;
  sourceQuotationId?: string;
  sourceQuotationNo?: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  paymentTerms: string;
  deliveryTerms: string;
  taxRegime: AnkeOrderTaxRegime;
  isInterState: boolean;
  orderStatus: 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'PRE_CLOSED' | 'CANCELLED';
  lines: AnkeCalculatedOrderLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  totalAmount: number;
  narration: string;
  entries: [];
  preClosedAt?: string;
  preClosedBy?: string;
  preCloseReason?: string;
  createdBy: string;
  createdRole: AnkeUserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AnkePersistedChallanVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: 'DELIVERY_CHALLAN' | 'RECEIPT_NOTE';
  type: 'DELIVERY_CHALLAN' | 'RECEIPT_NOTE';
  impactMode: 'INVENTORY_CHALLAN';
  affectsAccounts: false;
  affectsStock: true;
  isOptional: false;
  voucherStatusTag: 'REGULAR';
  status: 'active';
  seriesId?: string;
  date: string;
  fyKey: string;
  sourceOrderId: string;
  sourceOrderNo: string;
  orderChallanRef: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  challanStatus: 'UNBILLED' | 'BILLED' | 'CANCELLED';
  lines: Array<{
    id: string;
    sourceOrderLineId?: string;
    itemId: string;
    itemName: string;
    hsnSac: string;
    godownId: string;
    godownName: string;
    qty: number;
    unit: StockUnitUqc;
    rate: number;
    discountPct: number;
    gstRate: SalesGstRate;
    taxableValue: number;
  }>;
  taxableSubtotal: number;
  totalAmount: number;
  entries: [];
  narration: string;
  createdBy: string;
  createdRole: AnkeUserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeOrderLineFulfillment {
  lineId: string;
  itemId: string;
  itemName: string;
  hsnSac: string;
  godownId: string;
  godownName: string;
  dueDate: string;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
  orderedQty: number;
  fulfilledQty: number;
  preClosedQty: number;
  pendingQty: number;
  pendingTaxableValue: number;
  isOverdue: boolean;
  overdueDays: number;
}

export interface AnkeOrderWithFulfillment {
  order: AnkePersistedOrderBookVoucher;
  lines: AnkeOrderLineFulfillment[];
  totalOrderedQty: number;
  totalFulfilledQty: number;
  totalPreClosedQty: number;
  totalPendingQty: number;
  pendingValue: number;
  completionPct: number;
  effectiveStatus: AnkeOrderEffectiveStatus;
  statusLabel: string;
  earliestPendingDueDate: string;
  isOverdue: boolean;
  overdueDays: number;
  linkedDocumentNos: string[];
}

export interface AnkeItemOrderStockReservation {
  companyId: string;
  itemId: string;
  godownId: string | null;
  physicalStock: number;
  reservedSalesOrderQty: number;
  incomingPurchaseOrderQty: number;
  netAvailableStock: number;
  openSalesOrderCount: number;
  openPurchaseOrderCount: number;
}

export interface AnkeOrderVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  companyStateCode?: string;
  f11Override?: Partial<AnkeF11FeatureConfig>;
  silentToast?: boolean;
  /** Audited Admin/Owner override to bypass HARD_BLOCK credit limit or overdue bill blocks */
  creditLimitOverride?: AnkeCreditLimitOverrideRequest;
}

export interface SaveOrderResult {
  success: boolean;
  order?: AnkePersistedOrderBookVoucher;
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
  creditBlocked?: boolean;
  requiresAdminOverride?: boolean;
  creditExposure?: AnkePartyCreditExposureResult;
}

export interface PreCloseOrderInput {
  reason: string;
  /** Optional partial line-level pre-close quantities; if omitted, pre-closes all remaining pending qty. */
  lineQuantities?: Record<string, number>;
}

export interface PreCloseOrderResult {
  success: boolean;
  order?: AnkePersistedOrderBookVoucher;
  preClosedTotalQty?: number;
  error?: string;
}

export interface ConvertOrderToTargetOptions extends AnkeOrderVaultOptions {
  fyKey?: string;
  targetDateIso?: string;
  container?: HTMLElement;
  companyName?: string;
  /** Optional per-line quantities to fulfill (partial billing/dispatch); defaults to all pendingQty. */
  lineQuantities?: Record<string, number>;
  persistInvoiceDirectly?: boolean;
  onInvoiceSaved?: (invoice: AnkePersistedInvoiceVoucher) => void;
  onInvoiceClose?: () => void;
}

export interface ConvertOrderToTargetResult {
  success: boolean;
  error?: string;
  targetType?: AnkeInvoiceVoucherType | 'DELIVERY_CHALLAN' | 'RECEIPT_NOTE';
  targetVoucherId?: string;
  targetVoucherNo?: string;
  createdInvoice?: AnkePersistedInvoiceVoucher;
  createdChallan?: AnkePersistedChallanVoucher;
  prefilledInvoiceDraft?: Partial<AnkeInvoiceDraft>;
  invoiceScreenHandle?: AnkeSalesOrPurchaseInvoiceScreenHandle;
}

export interface AnkeOrderRegisterFilter {
  searchQuery: string;
  statusFilter: AnkeOrderRegisterFilterKey;
}

export interface AnkeOrderRegisterSummary {
  totalOrders: number;
  salesOrdersCount: number;
  purchaseOrdersCount: number;
  pendingBackorderCount: number;
  overdueDeliveryCount: number;
  fulfilledPreClosedCount: number;
  openSalesBackorderValue: number;
  openPurchaseBackorderValue: number;
}

export interface OpenOrderScreenOptions extends AnkeOrderVaultOptions {
  companyId?: string;
  companyName?: string;
  orderType?: AnkeOrderType;
  orderId?: string;
  initialDraft?: Partial<AnkeOrderDraft>;
  fyKey?: string;
  onSaved?: (order: AnkePersistedOrderBookVoucher) => void;
  onOpenRegister?: () => void;
  onEscape?: () => void;
}

export interface AnkeOrderScreenHandle {
  getDraft: () => AnkeOrderDraft;
  getCalculation: () => AnkeOrderCalculationResult;
  save: () => Promise<SaveOrderResult>;
  destroy: () => void;
}

export interface OpenPendingOrdersRegisterOptions extends AnkeOrderVaultOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  initialFilter?: AnkeOrderRegisterFilterKey;
  onCreateNew?: (orderType: AnkeOrderType) => void;
  onOpenOrder?: (order: AnkePersistedOrderBookVoucher) => void;
  onConverted?: (result: ConvertOrderToTargetResult) => void;
  onEscape?: () => void;
}

export interface AnkePendingOrdersRegisterHandle {
  refresh: () => Promise<void>;
  setFilter: (partial: Partial<AnkeOrderRegisterFilter>) => void;
  getFilteredOrders: () => AnkeOrderWithFulfillment[];
  destroy: () => void;
}

// ============================================================================
// 2. Global Keyboard Shortcuts (`Ctrl+F8` & `Ctrl+F9` — Rule 3)
// ============================================================================

/**
 * Registers global keyboard shortcuts for Order vouchers:
 * - `Ctrl+F8` -> Sales Order
 * - `Ctrl+F9` -> Purchase Order
 * Returns a cleanup callback to detach the listener cleanly.
 */
export function registerOrderVoucherGlobalShortcuts(handlers: {
  onOpenSalesOrder?: () => void;
  onOpenPurchaseOrder?: () => void;
  shouldIgnore?: () => boolean;
}): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const listener = (event: KeyboardEvent): void => {
    if (handlers.shouldIgnore?.()) return;
    if (!event.ctrlKey || event.altKey || event.metaKey) return;

    if (event.key === 'F8' && handlers.onOpenSalesOrder) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onOpenSalesOrder();
    } else if (event.key === 'F9' && handlers.onOpenPurchaseOrder) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onOpenPurchaseOrder();
    }
  };

  window.addEventListener('keydown', listener);
  return () => window.removeEventListener('keydown', listener);
}

// ============================================================================
// 3. Draft Factories & 1-Paisa Calculation Engine (Rules 12, 13, 39)
// ============================================================================

function generateUid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

export function createEmptyOrderLine(
  index = 0,
  defaults: {
    godownId?: string;
    godownName?: string;
    dueDate?: string;
  } = {}
): AnkeOrderEntryLine {
  return {
    id: `OLN_${index + 1}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    itemId: '',
    itemName: '',
    hsnSac: '',
    godownId: defaults.godownId || DEFAULT_MAIN_GODOWN_ID,
    godownName: defaults.godownName || DEFAULT_MAIN_GODOWN_NAME,
    dueDate:
      normalizeIsoDateStrict(defaults.dueDate || '') ||
      computeDefaultValidUntilIso(getLocalTodayIso(), DEFAULT_ORDER_DELIVERY_DAYS),
    enableQuantity: true,
    enableGst: true,
    orderedQty: 1,
    unit: 'NOS',
    rate: 0,
    discountPct: 0,
    gstRate: 18,
    preClosedQty: 0,
  };
}

export function createInitialOrderDraft(
  orderType: AnkeOrderType,
  dateIso: string,
  voucherNo: string,
  options: {
    placeOfSupplyCode?: string;
    seriesId?: string;
    deliveryDays?: number;
    defaultGodownId?: string;
    defaultGodownName?: string;
  } = {}
): AnkeOrderDraft {
  const safeDate = normalizeIsoDateStrict(dateIso) || getLocalTodayIso();
  const expectedDeliveryDate = computeDefaultValidUntilIso(
    safeDate,
    options.deliveryDays ?? DEFAULT_ORDER_DELIVERY_DAYS
  );
  return {
    orderType,
    voucherNo: String(voucherNo || '').trim(),
    seriesId: options.seriesId,
    date: safeDate,
    expectedDeliveryDate,
    referenceNo: '',
    linkedQuotationId: '',
    linkedQuotationNo: '',
    partyLedgerId: '',
    partyLedgerName: '',
    partyGstin: '',
    placeOfSupplyCode: normalizeStateCode(options.placeOfSupplyCode) || '24',
    paymentTerms: 'Net 30 Days',
    deliveryTerms:
      orderType === 'SALES_ORDER'
        ? 'Ex-Warehouse / Standard Road Dispatch'
        : 'Door Delivery at Main Location',
    manualRoundOffOverride: null,
    narration: '',
    lines: [
      createEmptyOrderLine(0, {
        godownId: options.defaultGodownId || DEFAULT_MAIN_GODOWN_ID,
        godownName: options.defaultGodownName || DEFAULT_MAIN_GODOWN_NAME,
        dueDate: expectedDeliveryDate,
      }),
    ],
  };
}

export function duplicateOrderDraft(
  source: AnkeOrderDraft | AnkePersistedOrderBookVoucher,
  nextVoucherNo: string,
  nextDateIso: string
): AnkeOrderDraft {
  const safeDate = normalizeIsoDateStrict(nextDateIso) || getLocalTodayIso();
  const nextDue = computeDefaultValidUntilIso(safeDate, DEFAULT_ORDER_DELIVERY_DAYS);
  return {
    id: undefined,
    orderType: source.orderType,
    voucherNo: String(nextVoucherNo || '').trim(),
    seriesId: source.seriesId,
    date: safeDate,
    expectedDeliveryDate: nextDue,
    referenceNo: source.referenceNo || '',
    linkedQuotationId: '',
    linkedQuotationNo: '',
    partyLedgerId: source.partyLedgerId || '',
    partyLedgerName: source.partyLedgerName || '',
    partyGstin: source.partyGstin || '',
    placeOfSupplyCode: source.placeOfSupplyCode || '24',
    paymentTerms: source.paymentTerms || 'Net 30 Days',
    deliveryTerms: source.deliveryTerms || '',
    manualRoundOffOverride: null,
    narration: source.narration || '',
    lines:
      source.lines && source.lines.length > 0
        ? source.lines.map((ln, idx) => ({
            id: generateUid('OLN') + '_' + idx,
            itemId: ln.itemId || '',
            itemName: ln.itemName || '',
            hsnSac: ln.hsnSac || '',
            godownId: ln.godownId || DEFAULT_MAIN_GODOWN_ID,
            godownName: ln.godownName || DEFAULT_MAIN_GODOWN_NAME,
            dueDate: nextDue,
            enableQuantity: ln.enableQuantity !== false,
            enableGst: ln.enableGst !== false,
            orderedQty: roundToPaise(Number(ln.orderedQty) || 0),
            unit: normalizeStockUnit(ln.unit),
            rate: roundToPaise(Number(ln.rate) || 0),
            discountPct: roundToPaise(Number(ln.discountPct) || 0),
            gstRate: normalizeGstRate(ln.gstRate),
            preClosedQty: 0,
          }))
        : [createEmptyOrderLine(0, { dueDate: nextDue })],
  };
}

export function calculateOrderTotals(
  draft: AnkeOrderDraft,
  options: {
    companyStateCode?: string;
    f11?: Partial<AnkeF11FeatureConfig>;
  } = {}
): AnkeOrderCalculationResult {
  const f11: AnkeF11FeatureConfig = {
    ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
    ...(options.f11 ?? {}),
  };
  const companyState = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);
  const posState = normalizeStateCode(draft.placeOfSupplyCode) || companyState;
  const isInterState = companyState !== posState;
  const isCompositionOrUnregistered =
    draft.orderType === 'SALES_ORDER' &&
    (f11.gstRegistrationType === 'Composition' || f11.gstRegistrationType === 'Unregistered');

  const gstEnabled = Boolean(f11.enableGST) && !isCompositionOrUnregistered;
  const taxRegime: AnkeOrderTaxRegime = !gstEnabled
    ? 'EXEMPT_NO_TAX'
    : isInterState
    ? 'GST_INTER'
    : 'GST_INTRA';

  let taxableSubtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const calculatedLines: AnkeCalculatedOrderLine[] = [];

  for (const rawLine of draft.lines || []) {
    const orderedQty =
      rawLine.enableQuantity === false
        ? 1
        : Math.max(0, roundToPaise(Number(rawLine.orderedQty) || 0));
    const rate = Math.max(0, roundToPaise(Number(rawLine.rate) || 0));
    const discountPct = Math.max(
      0,
      Math.min(100, roundToPaise(Number(rawLine.discountPct) || 0))
    );
    const gstRate = normalizeGstRate(rawLine.gstRate);
    const preClosedQty = Math.max(
      0,
      Math.min(orderedQty, roundToPaise(Number(rawLine.preClosedQty) || 0))
    );

    const grossAmount = roundToPaise(orderedQty * rate);
    const discountAmount = roundToPaise((grossAmount * discountPct) / 100);
    const taxableValue = roundToPaise(Math.max(0, grossAmount - discountAmount));

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (gstEnabled && rawLine.enableGst !== false && gstRate > 0 && taxableValue > 0) {
      if (taxRegime === 'GST_INTER') {
        igstAmount = roundToPaise((taxableValue * gstRate) / 100);
      } else if (taxRegime === 'GST_INTRA') {
        const halfRate = gstRate / 2;
        cgstAmount = roundToPaise((taxableValue * halfRate) / 100);
        sgstAmount = roundToPaise((taxableValue * halfRate) / 100);
      }
    }

    const taxAmount = roundToPaise(cgstAmount + sgstAmount + igstAmount);
    const lineTotal = roundToPaise(taxableValue + taxAmount);

    taxableSubtotal = roundToPaise(taxableSubtotal + taxableValue);
    cgstTotal = roundToPaise(cgstTotal + cgstAmount);
    sgstTotal = roundToPaise(sgstTotal + sgstAmount);
    igstTotal = roundToPaise(igstTotal + igstAmount);

    calculatedLines.push({
      ...rawLine,
      godownId: rawLine.godownId || DEFAULT_MAIN_GODOWN_ID,
      godownName: rawLine.godownName || DEFAULT_MAIN_GODOWN_NAME,
      dueDate:
        normalizeIsoDateStrict(rawLine.dueDate || '') ||
        normalizeIsoDateStrict(draft.expectedDeliveryDate || '') ||
        draft.date,
      orderedQty,
      qty: orderedQty,
      unit: normalizeStockUnit(rawLine.unit),
      rate,
      discountPct,
      gstRate,
      preClosedQty,
      grossAmount,
      discountAmount,
      taxableValue,
      cgstAmount,
      sgstAmount,
      igstAmount,
      taxAmount,
      lineTotal,
      fulfilledQty: 0,
      pendingQty: roundToPaise(Math.max(0, orderedQty - preClosedQty)),
    });
  }

  const taxTotal = roundToPaise(cgstTotal + sgstTotal + igstTotal);
  const rawTotal = roundToPaise(taxableSubtotal + taxTotal);
  const autoRound = computeAutoRoundOff(rawTotal);

  const isRoundOffManual =
    draft.manualRoundOffOverride !== null &&
    draft.manualRoundOffOverride !== undefined &&
    Number.isFinite(Number(draft.manualRoundOffOverride));

  const roundOff = isRoundOffManual
    ? roundToPaise(Number(draft.manualRoundOffOverride))
    : autoRound.roundOffDelta;

  const grandTotal = roundToPaise(rawTotal + roundOff);

  return {
    orderType: draft.orderType,
    taxRegime,
    isInterState,
    lines: calculatedLines,
    taxableSubtotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    rawTotal,
    autoRoundOff: autoRound.roundOffDelta,
    roundOff,
    isRoundOffManual,
    grandTotal,
  };
}

// ============================================================================
// 4. Order Normalization, Fulfillment Replay & Stock Reservation Engine
// ============================================================================

export function isSalesOrPurchaseOrderRecord(
  voucher: AnkeVoucherRecord | Record<string, unknown> | null | undefined
): boolean {
  if (!voucher || typeof voucher !== 'object') return false;
  const raw = voucher as Record<string, unknown>;
  const vt = String(raw.voucherType || raw.type || raw.orderType || '').toUpperCase();
  return vt === 'SALES_ORDER' || vt === 'PURCHASE_ORDER';
}

export function normalizePersistedOrderRecord(
  rawVoucher: AnkeVoucherRecord | Record<string, unknown>
): AnkePersistedOrderBookVoucher {
  const raw = rawVoucher as Record<string, unknown>;
  const orderType: AnkeOrderType =
    String(raw.orderType || raw.voucherType || raw.type || '').toUpperCase() === 'PURCHASE_ORDER'
      ? 'PURCHASE_ORDER'
      : 'SALES_ORDER';
  const date = normalizeIsoDateStrict(String(raw.date || '')) || getLocalTodayIso();
  const expectedDeliveryDate =
    normalizeIsoDateStrict(String(raw.expectedDeliveryDate || '')) ||
    computeDefaultValidUntilIso(date, DEFAULT_ORDER_DELIVERY_DAYS);

  const rawLines = Array.isArray(raw.lines) ? (raw.lines as Record<string, unknown>[]) : [];
  const lines: AnkeCalculatedOrderLine[] = rawLines.map((ln, idx) => {
    const orderedQty = roundToPaise(Number(ln.orderedQty ?? ln.qty ?? 0) || 0);
    const preClosedQty = roundToPaise(
      Math.max(0, Math.min(orderedQty, Number(ln.preClosedQty ?? 0) || 0))
    );
    const fulfilledQty = roundToPaise(Math.max(0, Number(ln.fulfilledQty ?? 0) || 0));
    const pendingQty = roundToPaise(Math.max(0, orderedQty - fulfilledQty - preClosedQty));
    return {
      id: String(ln.id || `OLN_${idx + 1}`),
      itemId: String(ln.itemId || ''),
      itemName: String(ln.itemName || ''),
      hsnSac: String(ln.hsnSac || ''),
      godownId: String(ln.godownId || DEFAULT_MAIN_GODOWN_ID),
      godownName: String(ln.godownName || DEFAULT_MAIN_GODOWN_NAME),
      dueDate: normalizeIsoDateStrict(String(ln.dueDate || '')) || expectedDeliveryDate,
      enableQuantity: ln.enableQuantity !== false,
      enableGst: ln.enableGst !== false,
      orderedQty,
      qty: orderedQty,
      unit: normalizeStockUnit(String(ln.unit || 'NOS')),
      rate: roundToPaise(Number(ln.rate) || 0),
      discountPct: roundToPaise(Number(ln.discountPct) || 0),
      gstRate: normalizeGstRate(Number(ln.gstRate) || 0),
      preClosedQty,
      grossAmount: roundToPaise(Number(ln.grossAmount) || orderedQty * (Number(ln.rate) || 0)),
      discountAmount: roundToPaise(Number(ln.discountAmount) || 0),
      taxableValue: roundToPaise(Number(ln.taxableValue) || 0),
      cgstAmount: roundToPaise(Number(ln.cgstAmount) || 0),
      sgstAmount: roundToPaise(Number(ln.sgstAmount) || 0),
      igstAmount: roundToPaise(Number(ln.igstAmount) || 0),
      taxAmount: roundToPaise(Number(ln.taxAmount) || 0),
      lineTotal: roundToPaise(Number(ln.lineTotal) || 0),
      fulfilledQty,
      pendingQty,
    };
  });

  const rawStatus = String(raw.orderStatus || 'OPEN').toUpperCase();
  const orderStatus: AnkePersistedOrderBookVoucher['orderStatus'] =
    rawStatus === 'PARTIAL' ||
    rawStatus === 'FULFILLED' ||
    rawStatus === 'PRE_CLOSED' ||
    rawStatus === 'CANCELLED'
      ? (rawStatus as AnkePersistedOrderBookVoucher['orderStatus'])
      : 'OPEN';

  return {
    ...(raw as unknown as AnkePersistedOrderBookVoucher),
    id: String(raw.id || ''),
    voucherNo: String(raw.voucherNo || ''),
    voucherType: orderType,
    type: orderType,
    orderType,
    documentTitle: orderType === 'PURCHASE_ORDER' ? 'PURCHASE ORDER' : 'SALES ORDER',
    impactMode: 'ORDER_BOOK',
    affectsAccounts: false,
    affectsStock: false,
    isOptional: true,
    voucherStatusTag: 'OPTIONAL',
    status: 'optional',
    date,
    expectedDeliveryDate,
    fyKey: String(raw.fyKey || resolveIndianFyFromIsoDate(date).fyKey),
    referenceNo: String(raw.referenceNo || ''),
    linkedQuotationId: String(raw.linkedQuotationId || raw.sourceQuotationId || ''),
    linkedQuotationNo: String(raw.linkedQuotationNo || raw.sourceQuotationNo || ''),
    partyLedgerId: String(raw.partyLedgerId || ''),
    partyLedgerName: String(raw.partyLedgerName || ''),
    partyGstin: String(raw.partyGstin || ''),
    placeOfSupplyCode: normalizeStateCode(String(raw.placeOfSupplyCode || '24')) || '24',
    paymentTerms: String(raw.paymentTerms || 'Net 30 Days'),
    deliveryTerms: String(raw.deliveryTerms || ''),
    taxRegime: (raw.taxRegime as AnkeOrderTaxRegime) || 'GST_INTRA',
    isInterState: Boolean(raw.isInterState),
    orderStatus,
    lines,
    taxableSubtotal: roundToPaise(Number(raw.taxableSubtotal) || 0),
    cgstTotal: roundToPaise(Number(raw.cgstTotal) || 0),
    sgstTotal: roundToPaise(Number(raw.sgstTotal) || 0),
    igstTotal: roundToPaise(Number(raw.igstTotal) || 0),
    taxTotal: roundToPaise(Number(raw.taxTotal) || 0),
    roundOff: roundToPaise(Number(raw.roundOff) || 0),
    totalAmount: roundToPaise(Number(raw.totalAmount) || 0),
    narration: String(raw.narration || ''),
    entries: [],
    createdBy: String(raw.createdBy || 'Owner'),
    createdRole: (raw.createdRole as AnkeUserRole) || 'Owner',
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

function isFulfillmentVoucherActive(v: Record<string, unknown>): boolean {
  if (!v || v.cancelled === true || v.isCancelled === true) return false;
  const status = String(v.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'optional' || status === 'memorandum') return false;
  const tag = String(v.voucherStatusTag || '').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  const approval = String(v.approvalStatus || 'APPROVED').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;
  return true;
}

function doesVoucherReferenceOrder(
  v: Record<string, unknown>,
  order: AnkePersistedOrderBookVoucher
): boolean {
  const sourceOrderId = String(v.sourceOrderId || v.linkedOrderId || v.orderId || '').trim();
  if (sourceOrderId && sourceOrderId === order.id) return true;

  const ref = String(v.orderChallanRef || v.sourceOrderNo || v.orderNo || '').trim();
  if (!ref || !order.voucherNo) return false;
  const orderNoUpper = order.voucherNo.trim().toUpperCase();
  const refUpper = ref.toUpperCase();
  if (refUpper === orderNoUpper) return true;
  // Match order number as an explicit token in composite refs like "SO/26-27/0001 (Partial)"
  const escaped = orderNoUpper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s,;|(])${escaped}($|[\\s,;|)])`).test(refUpper);
}

/**
 * Computes deterministic, `0.01`-precise per-line `orderedQty`, `fulfilledQty`,
 * `preClosedQty`, and `pendingQty` for an order across all linked Delivery Challans,
 * Receipt Notes, and `F8: Sales` / `F9: Purchase` invoices.
 */
export function computeOrderFulfillmentStatus(
  rawOrder: AnkePersistedOrderBookVoucher,
  allVouchers: readonly AnkeVoucherRecord[],
  referenceTodayIso = getLocalTodayIso()
): AnkeOrderWithFulfillment {
  const order = normalizePersistedOrderRecord(rawOrder);
  const isSales = order.orderType === 'SALES_ORDER';
  const matchingTypes = isSales
    ? new Set(['F8_SALES', 'SALES', 'DELIVERY_CHALLAN', 'DELIVERY_NOTE'])
    : new Set(['F9_PURCHASE', 'PURCHASE', 'RECEIPT_NOTE', 'GRN']);
  const rejectionType = isSales ? 'REJECTION_IN' : 'REJECTION_OUT';

  const fulfilledByLineId = new Map<string, number>();
  const fulfilledByItemFallback = new Map<string, number>();
  const linkedDocNos: string[] = [];
  const linkedChallanIdsForOrder = new Set<string>();
  const linkedChallanNosForOrder = new Set<string>();

  for (const vch of allVouchers) {
    const raw = vch as Record<string, unknown>;
    if (raw.id === order.id) continue;
    const vt = String(raw.voucherType || raw.type || '').toUpperCase();
    if (!matchingTypes.has(vt)) continue;
    if (!isFulfillmentVoucherActive(raw)) continue;

    // Avoid double-counting an invoice that explicitly billed an already-counted Challan
    const billedFromChallan =
      Boolean(String(raw.sourceChallanId || '').trim()) ||
      (Array.isArray(raw.sourceChallanIds) && raw.sourceChallanIds.length > 0) ||
      raw.stockAlreadyMovedByChallan === true;
    if (
      (vt === 'F8_SALES' || vt === 'SALES' || vt === 'F9_PURCHASE' || vt === 'PURCHASE') &&
      billedFromChallan
    ) {
      continue;
    }

    if (!doesVoucherReferenceOrder(raw, order)) continue;

    const docNo = String(raw.voucherNo || raw.invoiceNo || raw.id || '').trim();
    if (docNo && !linkedDocNos.includes(docNo)) {
      linkedDocNos.push(docNo);
    }
    if (vt === 'DELIVERY_CHALLAN' || vt === 'DELIVERY_NOTE' || vt === 'RECEIPT_NOTE' || vt === 'GRN') {
      if (raw.id) linkedChallanIdsForOrder.add(String(raw.id));
      if (docNo) linkedChallanNosForOrder.add(docNo.toUpperCase());
    }

    const vLines = Array.isArray(raw.lines)
      ? (raw.lines as Record<string, unknown>[])
      : Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[])
      : [];

    for (const ln of vLines) {
      const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
      if (q <= 0) continue;

      const srcLineId = String(ln.sourceOrderLineId || '').trim();
      if (srcLineId) {
        fulfilledByLineId.set(srcLineId, roundToPaise((fulfilledByLineId.get(srcLineId) ?? 0) + q));
      } else {
        const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();
        if (itemKey) {
          fulfilledByItemFallback.set(
            itemKey,
            roundToPaise((fulfilledByItemFallback.get(itemKey) ?? 0) + q)
          );
        }
      }
    }
  }

  // Subtract Rejection In (for Sales Orders) or Rejection Out (for Purchase Orders) linked to this order or its challans
  for (const vch of allVouchers) {
    const raw = vch as Record<string, unknown>;
    const vt = String(raw.voucherType || raw.type || '').toUpperCase();
    if (vt !== rejectionType) continue;
    if (!isFulfillmentVoucherActive(raw)) continue;

    const origChallanId = String(raw.originalChallanId || raw.sourceChallanId || '').trim();
    const origChallanNo = String(raw.originalChallanNo || '').trim().toUpperCase();
    const matchesOrder =
      doesVoucherReferenceOrder(raw, order) ||
      (origChallanId !== '' && linkedChallanIdsForOrder.has(origChallanId)) ||
      (origChallanNo !== '' && linkedChallanNosForOrder.has(origChallanNo));
    if (!matchesOrder) continue;

    const vLines = Array.isArray(raw.lines)
      ? (raw.lines as Record<string, unknown>[])
      : Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[])
      : [];
    for (const ln of vLines) {
      const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
      if (q <= 0) continue;
      const srcOrderLineId = String(ln.sourceOrderLineId || '').trim();
      if (srcOrderLineId && fulfilledByLineId.has(srcOrderLineId)) {
        fulfilledByLineId.set(
          srcOrderLineId,
          roundToPaise(Math.max(0, (fulfilledByLineId.get(srcOrderLineId) ?? 0) - q))
        );
      } else {
        const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();
        if (itemKey) {
          // Deduct from fallback first, then from matching lineId buckets
          const fb = fulfilledByItemFallback.get(itemKey) ?? 0;
          if (fb > 0) {
            const sub = Math.min(fb, q);
            fulfilledByItemFallback.set(itemKey, roundToPaise(fb - sub));
            let rem = roundToPaise(q - sub);
            if (rem > 0) {
              for (const oLn of order.lines) {
                const oKey = String(oLn.itemId || oLn.itemName || '').trim().toLowerCase();
                if (oKey !== itemKey) continue;
                const cur = fulfilledByLineId.get(oLn.id) ?? 0;
                if (cur <= 0) continue;
                const take = Math.min(cur, rem);
                fulfilledByLineId.set(oLn.id, roundToPaise(cur - take));
                rem = roundToPaise(rem - take);
                if (rem <= 0) break;
              }
            }
          } else {
            let rem = q;
            for (const oLn of order.lines) {
              const oKey = String(oLn.itemId || oLn.itemName || '').trim().toLowerCase();
              if (oKey !== itemKey) continue;
              const cur = fulfilledByLineId.get(oLn.id) ?? 0;
              if (cur <= 0) continue;
              const take = Math.min(cur, rem);
              fulfilledByLineId.set(oLn.id, roundToPaise(cur - take));
              rem = roundToPaise(rem - take);
              if (rem <= 0) break;
            }
          }
        }
      }
    }
  }

  // Allocate fallback item-matched quantities FIFO across matching order lines
  const remainingFallback = new Map<string, number>(fulfilledByItemFallback);

  let totalOrderedQty = 0;
  let totalFulfilledQty = 0;
  let totalPreClosedQty = 0;
  let totalPendingQty = 0;
  let pendingValue = 0;
  let earliestPendingDueDate = '';
  let maxOverdueDays = 0;

  const lineStatuses: AnkeOrderLineFulfillment[] = order.lines.map((ln) => {
    const orderedQty = roundToPaise(Math.max(0, ln.orderedQty));
    const directFulfilled = fulfilledByLineId.get(ln.id) ?? 0;

    let extraFulfilled = 0;
    const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();
    if (itemKey) {
      const availFallback = remainingFallback.get(itemKey) ?? 0;
      const room = roundToPaise(Math.max(0, orderedQty - directFulfilled - ln.preClosedQty));
      if (availFallback > 0 && room > 0) {
        extraFulfilled = roundToPaise(Math.min(availFallback, room));
        remainingFallback.set(itemKey, roundToPaise(availFallback - extraFulfilled));
      }
    }

    const fulfilledQty = roundToPaise(Math.min(orderedQty, directFulfilled + extraFulfilled));
    const preClosedQty = roundToPaise(
      Math.max(0, Math.min(orderedQty - fulfilledQty, ln.preClosedQty || 0))
    );
    const pendingQty = roundToPaise(Math.max(0, orderedQty - fulfilledQty - preClosedQty));

    const unitNetRate = roundToPaise(ln.rate * (1 - (ln.discountPct || 0) / 100));
    const pendingTaxableValue = roundToPaise(pendingQty * unitNetRate);

    const daysDiff = computeDaysUntilDate(referenceTodayIso, ln.dueDate);
    const isLineOverdue = pendingQty > 0 && daysDiff < 0;
    const overdueDays = isLineOverdue ? Math.abs(daysDiff) : 0;

    if (pendingQty > 0) {
      if (!earliestPendingDueDate || ln.dueDate < earliestPendingDueDate) {
        earliestPendingDueDate = ln.dueDate;
      }
      if (overdueDays > maxOverdueDays) {
        maxOverdueDays = overdueDays;
      }
    }

    totalOrderedQty = roundToPaise(totalOrderedQty + orderedQty);
    totalFulfilledQty = roundToPaise(totalFulfilledQty + fulfilledQty);
    totalPreClosedQty = roundToPaise(totalPreClosedQty + preClosedQty);
    totalPendingQty = roundToPaise(totalPendingQty + pendingQty);
    pendingValue = roundToPaise(pendingValue + pendingTaxableValue);

    return {
      lineId: ln.id,
      itemId: ln.itemId,
      itemName: ln.itemName,
      hsnSac: ln.hsnSac,
      godownId: ln.godownId,
      godownName: ln.godownName,
      dueDate: ln.dueDate,
      unit: ln.unit,
      rate: ln.rate,
      discountPct: ln.discountPct,
      gstRate: ln.gstRate,
      orderedQty,
      fulfilledQty,
      preClosedQty,
      pendingQty,
      pendingTaxableValue,
      isOverdue: isLineOverdue,
      overdueDays,
    };
  });

  const closedQty = roundToPaise(totalFulfilledQty + totalPreClosedQty);
  const completionPct =
    totalOrderedQty > 0 ? roundToPaise(Math.min(100, (closedQty / totalOrderedQty) * 100)) : 0;

  let effectiveStatus: AnkeOrderEffectiveStatus;
  let statusLabel: string;

  if (order.orderStatus === 'CANCELLED' || order.cancelled) {
    effectiveStatus = 'CANCELLED';
    statusLabel = 'Cancelled';
  } else if (totalPendingQty <= 0) {
    if (totalPreClosedQty > 0) {
      effectiveStatus = 'PRE_CLOSED';
      statusLabel =
        totalFulfilledQty > 0 ? 'Short-Closed (Partial)' : 'Pre-Closed';
    } else {
      effectiveStatus = 'FULFILLED';
      statusLabel = 'Fulfilled';
    }
  } else if (maxOverdueDays > 0) {
    effectiveStatus = 'OVERDUE';
    statusLabel = `Overdue (${maxOverdueDays}d)`;
  } else if (totalFulfilledQty > 0 || totalPreClosedQty > 0) {
    effectiveStatus = 'PARTIAL';
    statusLabel = `Partial (${completionPct.toFixed(0)}%)`;
  } else {
    effectiveStatus = 'PENDING';
    statusLabel = 'Pending / Backorder';
  }

  return {
    order,
    lines: lineStatuses,
    totalOrderedQty,
    totalFulfilledQty,
    totalPreClosedQty,
    totalPendingQty,
    pendingValue,
    completionPct,
    effectiveStatus,
    statusLabel,
    earliestPendingDueDate: earliestPendingDueDate || order.expectedDeliveryDate,
    isOverdue: maxOverdueDays > 0 && totalPendingQty > 0,
    overdueDays: maxOverdueDays,
    linkedDocumentNos: linkedDocNos,
  };
}

/**
 * Loads all Sales & Purchase Orders for the company & FY alongside live fulfillment tracking.
 */
export async function loadOrdersForFy(
  companyId: string,
  fyKey?: string,
  options: AnkeOrderVaultOptions = {}
): Promise<{
  fyKey: string;
  orders: AnkeOrderWithFulfillment[];
  allVouchers: AnkeVoucherRecord[];
}> {
  const safeId = normalizeCompanyId(companyId);
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const resolvedFy = normalizeFyKey(
    fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey
  );

  const fyData = await loadInvoicesForFy(safeId, resolvedFy, {
    vault: options.vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const orders = fyData.vouchers
    .filter((v) => isSalesOrPurchaseOrderRecord(v))
    .map((v) =>
      computeOrderFulfillmentStatus(
        normalizePersistedOrderRecord(v),
        fyData.vouchers,
        referenceTodayIso
      )
    );

  return {
    fyKey: resolvedFy,
    orders,
    allVouchers: fyData.vouchers,
  };
}

/**
 * Computes real-time stock reservation metrics for any Stock Item (company-wide or per-Godown):
 * - `physicalStock`: Live physical balance on hand
 * - `reservedSalesOrderQty`: Pending unfulfilled Sales Order quantities
 * - `incomingPurchaseOrderQty`: Pending unfulfilled Purchase Order quantities
 * - `netAvailableStock = physicalStock - reservedSalesOrderQty + incomingPurchaseOrderQty`
 */
export async function getItemOrderStockReservation(
  companyId: string,
  itemId: string,
  godownId?: string,
  options: AnkeOrderVaultOptions & { fyKey?: string } = {}
): Promise<AnkeItemOrderStockReservation> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey
  );

  const { orders, allVouchers } = await loadOrdersForFy(safeId, fyKey, {
    ...options,
    vault,
    referenceTodayIso,
  });

  // Compute live physical stock (per-Godown when godownId specified, else total physical balance)
  let physicalStock = 0;
  const targetGodownId = godownId ? String(godownId).trim() : null;

  try {
    const gdStock = await getItemGodownStock(
      safeId,
      itemId,
      targetGodownId ?? undefined,
      referenceTodayIso,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
    const hasGodownActivity = gdStock.byGodown.some(
      (b) => b.openingQty !== 0 || b.movementCount > 0 || b.closingQty !== 0
    );
    if (hasGodownActivity) {
      if (targetGodownId) {
        const bucket = gdStock.byGodown.find((g) => g.godownId === targetGodownId);
        physicalStock = roundToPaise(bucket ? bucket.closingQty : 0);
      } else {
        physicalStock = roundToPaise(gdStock.quantity);
      }
    } else if (!targetGodownId || targetGodownId === DEFAULT_MAIN_GODOWN_ID) {
      const stockItems = await loadAllStockItems(safeId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      const stockMap = computeLiveStockBalances(stockItems, allVouchers);
      physicalStock = roundToPaise(stockMap.get(itemId) ?? 0);
    } else {
      physicalStock = 0;
    }
  } catch {
    if (!targetGodownId || targetGodownId === DEFAULT_MAIN_GODOWN_ID) {
      const stockItems = await loadAllStockItems(safeId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      const stockMap = computeLiveStockBalances(stockItems, allVouchers);
      physicalStock = roundToPaise(stockMap.get(itemId) ?? 0);
    } else {
      physicalStock = 0;
    }
  }

  let reservedSalesOrderQty = 0;
  let incomingPurchaseOrderQty = 0;
  const openSalesOrderIds = new Set<string>();
  const openPurchaseOrderIds = new Set<string>();

  for (const ord of orders) {
    if (ord.effectiveStatus === 'CANCELLED') continue;
    for (const ln of ord.lines) {
      if (ln.itemId !== itemId) continue;
      if (targetGodownId && ln.godownId !== targetGodownId) continue;
      if (ln.pendingQty <= 0) continue;

      if (ord.order.orderType === 'SALES_ORDER') {
        reservedSalesOrderQty = roundToPaise(reservedSalesOrderQty + ln.pendingQty);
        openSalesOrderIds.add(ord.order.id);
      } else {
        incomingPurchaseOrderQty = roundToPaise(incomingPurchaseOrderQty + ln.pendingQty);
        openPurchaseOrderIds.add(ord.order.id);
      }
    }
  }

  const netAvailableStock = roundToPaise(
    physicalStock - reservedSalesOrderQty + incomingPurchaseOrderQty
  );

  return {
    companyId: safeId,
    itemId,
    godownId: targetGodownId,
    physicalStock,
    reservedSalesOrderQty,
    incomingPurchaseOrderQty,
    netAvailableStock,
    openSalesOrderCount: openSalesOrderIds.size,
    openPurchaseOrderCount: openPurchaseOrderIds.size,
  };
}

// ============================================================================
// 5. Encrypted Vault Persistence (`impactMode: "ORDER_BOOK"`) & Pre-Close
// ============================================================================

export async function saveOrderVoucher(
  companyId: string,
  draft: AnkeOrderDraft,
  options: AnkeOrderVaultOptions = {}
): Promise<SaveOrderResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const isUpdate = Boolean(draft.id && String(draft.id).trim());
  const perm = checkRolePermission(role, isUpdate ? 'canAlterVouchers' : 'canCreateVouchers');
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for order save.' };
  }

  const errors: string[] = [];
  const isoDate = normalizeIsoDateStrict(draft.date);
  if (!isoDate) {
    errors.push('Order Date must be a valid YYYY-MM-DD date.');
  }
  const deliveryIso =
    normalizeIsoDateStrict(draft.expectedDeliveryDate) ||
    (isoDate ? computeDefaultValidUntilIso(isoDate, DEFAULT_ORDER_DELIVERY_DAYS) : '');

  if (isoDate && deliveryIso && deliveryIso < isoDate) {
    errors.push('Expected Delivery / Due Date cannot be earlier than the Order Date.');
  }
  if (!String(draft.partyLedgerId || '').trim() || !String(draft.partyLedgerName || '').trim()) {
    errors.push('Please select a Party A/c Name before saving the order.');
  }

  const meaningfulLines = (draft.lines || []).filter(
    (ln) =>
      String(ln.itemName || '').trim() !== '' &&
      (ln.enableQuantity === false || (Number(ln.orderedQty) || 0) > 0)
  );
  if (meaningfulLines.length === 0) {
    errors.push('Add at least one Stock Item with a positive Ordered Qty before saving.');
  }

  if (errors.length > 0 || !isoDate) {
    return { success: false, error: errors[0], errors };
  }

  // Rule 32 — Statutory Period Lock Date validation
  const secConfig = await loadCompanySecurityConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const lockCheck = validateVoucherDateLock(safeId, isoDate, role, {
    securityConfig: secConfig,
    operation: isUpdate ? 'alter' : 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    showToastOnBlock: !options.silentToast,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      error: lockCheck.message || 'Order date falls inside a locked statutory period.',
      lockBlocked: true,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  const loadedF11 = await loadCompanyFeatureConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const f11: AnkeF11FeatureConfig = { ...loadedF11, ...(options.f11Override ?? {}) };
  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);

  const fyKey = normalizeFyKey(resolveIndianFyFromIsoDate(isoDate).fyKey);
  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchersList: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const existingIndex = isUpdate ? vouchersList.findIndex((v) => v.id === draft.id) : -1;
  const previousRecord =
    existingIndex >= 0 ? normalizePersistedOrderRecord(vouchersList[existingIndex]) : undefined;

  const preNormalizedDraft: AnkeOrderDraft = {
    ...draft,
    date: isoDate,
    expectedDeliveryDate: deliveryIso,
    lines: meaningfulLines,
  };
  const preCalc = calculateOrderTotals(preNormalizedDraft, { companyStateCode, f11 });

  // Real-Time Party Credit Limit & Overdue Exposure Guard for Sales Orders (Ctrl+F8)
  let creditExposure: AnkePartyCreditExposureResult | undefined;
  if (draft.orderType === 'SALES_ORDER') {
    creditExposure = await evaluatePartyCreditExposure(
      safeId,
      draft.partyLedgerId,
      preCalc.grandTotal,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        fyKey,
        asOfDate: isoDate,
        vouchers: vouchersList,
        openingBillReferences: existingPartition?.billReferences ?? [],
        excludeOrderId: previousRecord?.id,
      }
    );

    if (creditExposure.decision === 'HARD_BLOCK') {
      if (options.creditLimitOverride) {
        const overrideAudit = await verifyAndLogCreditLimitOverride(
          safeId,
          {
            override: options.creditLimitOverride,
            exposure: creditExposure,
            documentType: 'SALES_ORDER',
            documentRef: String(draft.voucherNo || previousRecord?.voucherNo || 'NEW_SO').trim(),
          },
          {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
          }
        );
        if (!overrideAudit.approved) {
          return {
            success: false,
            error: overrideAudit.error || creditExposure.summaryMessage,
            creditBlocked: true,
            requiresAdminOverride: true,
            creditExposure,
          };
        }
      } else {
        if (!options.silentToast && typeof document !== 'undefined') {
          showToast(creditExposure.summaryMessage, 'error', 2000);
        }
        return {
          success: false,
          error: creditExposure.summaryMessage,
          creditBlocked: true,
          requiresAdminOverride: true,
          creditExposure,
        };
      }
    } else if (
      creditExposure.decision === 'WARN' &&
      !options.silentToast &&
      typeof document !== 'undefined'
    ) {
      showToast(creditExposure.summaryMessage, 'warning', 2000);
    }
  }

  let finalVoucherNo = String(draft.voucherNo || '').trim();
  let seriesId = draft.seriesId;
  const voucherId =
    previousRecord?.id || generateUid(draft.orderType === 'PURCHASE_ORDER' ? 'PO' : 'SO');

  if (!previousRecord) {
    const gen = await generateNextVoucherNumber(safeId, draft.orderType, isoDate, {
      vault,
      seriesId,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    seriesId = gen.seriesId;
    if (!finalVoucherNo) {
      finalVoucherNo = gen.voucherNumber;
    }
    const commitRes = await commitVoucherNumber(safeId, draft.orderType, isoDate, {
      vault,
      seriesId,
      voucherNumber: finalVoucherNo,
      voucherId,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (!commitRes.committed) {
      return {
        success: false,
        error: commitRes.error || 'Unable to reserve order voucher number.',
      };
    }
    finalVoucherNo = commitRes.voucherNumber || finalVoucherNo;
  }

  const normalizedDraft: AnkeOrderDraft = {
    ...draft,
    id: voucherId,
    voucherNo: finalVoucherNo,
    seriesId,
    date: isoDate,
    expectedDeliveryDate: deliveryIso,
    lines: meaningfulLines,
  };

  const calc = preCalc;
  const nowIso = new Date().toISOString();

  const persisted: AnkePersistedOrderBookVoucher = {
    id: voucherId,
    voucherNo: finalVoucherNo,
    voucherType: draft.orderType,
    type: draft.orderType,
    orderType: draft.orderType,
    documentTitle: draft.orderType === 'PURCHASE_ORDER' ? 'PURCHASE ORDER' : 'SALES ORDER',
    impactMode: 'ORDER_BOOK',
    affectsAccounts: false,
    affectsStock: false,
    isOptional: true,
    voucherStatusTag: 'OPTIONAL',
    status: 'optional',
    seriesId,
    date: isoDate,
    expectedDeliveryDate: deliveryIso,
    fyKey,
    referenceNo: String(draft.referenceNo || '').trim(),
    linkedQuotationId: String(draft.linkedQuotationId || '').trim() || undefined,
    linkedQuotationNo: String(draft.linkedQuotationNo || '').trim() || undefined,
    partyLedgerId: String(draft.partyLedgerId).trim(),
    partyLedgerName: String(draft.partyLedgerName).trim(),
    partyGstin: String(draft.partyGstin || '').trim().toUpperCase(),
    placeOfSupplyCode: normalizeStateCode(draft.placeOfSupplyCode) || companyStateCode,
    paymentTerms: String(draft.paymentTerms || '').trim(),
    deliveryTerms: String(draft.deliveryTerms || '').trim(),
    taxRegime: calc.taxRegime,
    isInterState: calc.isInterState,
    orderStatus: previousRecord?.orderStatus || 'OPEN',
    lines: calc.lines,
    taxableSubtotal: calc.taxableSubtotal,
    cgstTotal: calc.cgstTotal,
    sgstTotal: calc.sgstTotal,
    igstTotal: calc.igstTotal,
    taxTotal: calc.taxTotal,
    roundOff: calc.roundOff,
    totalAmount: calc.grandTotal,
    narration: String(draft.narration || '').trim(),
    entries: [],
    preClosedAt: previousRecord?.preClosedAt,
    preClosedBy: previousRecord?.preClosedBy,
    preCloseReason: previousRecord?.preCloseReason,
    createdBy: previousRecord?.createdBy || userName,
    createdRole: previousRecord?.createdRole || role,
    createdAt: previousRecord?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  if (existingIndex >= 0) {
    vouchersList[existingIndex] = persisted;
  } else {
    vouchersList.push(persisted);
  }

  // If linked to an OPEN/APPROVED quotation, mark that quotation CONVERTED cleanly
  if (!previousRecord && persisted.linkedQuotationId) {
    const qIdx = vouchersList.findIndex((v) => v.id === persisted.linkedQuotationId);
    if (qIdx >= 0) {
      const qRec = vouchersList[qIdx] as unknown as Record<string, unknown>;
      const qStat = String(qRec.quotationStatus || '').toUpperCase();
      if (qStat === 'OPEN' || qStat === 'APPROVED') {
        vouchersList[qIdx] = {
          ...vouchersList[qIdx],
          quotationStatus: 'CONVERTED',
          convertedTargetType: persisted.orderType,
          convertedTargetVoucherId: persisted.id,
          convertedTargetVoucherNo: persisted.voucherNo,
          convertedAt: nowIso,
          convertedBy: userName,
          updatedAt: nowIso,
        };
      }
    }
  }

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fy: fyKey,
      fyKey,
      vouchers: vouchersList as unknown as Record<string, unknown>[],
      billReferences: Array.isArray(existingPartition?.billReferences)
        ? existingPartition!.billReferences
        : [],
      updatedAt: nowIso,
    } satisfies AnkeVouchersFile,
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  recordStickyVoucherDate(safeId, isoDate);

  await appendTamperProofEditLog(
    safeId,
    {
      entityType: 'VOUCHER',
      entityId: persisted.id,
      action: previousRecord ? 'ALTER' : 'CREATE',
      role,
      userName,
      beforeSnapshot: previousRecord
        ? (previousRecord as unknown as Record<string, unknown>)
        : null,
      afterSnapshot: persisted as unknown as Record<string, unknown>,
      summary: `${persisted.orderType} ${persisted.voucherNo} (${persisted.partyLedgerName})`,
      note: previousRecord
        ? `Altered ${persisted.orderType} ${persisted.voucherNo} (ORDER_BOOK)`
        : `Created ${persisted.orderType} ${persisted.voucherNo} (Due ${persisted.expectedDeliveryDate})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Saved ${persisted.orderType === 'SALES_ORDER' ? 'Sales Order' : 'Purchase Order'} ${persisted.voucherNo} (Order Book).`,
      'success'
    );
  }

  return { success: true, order: persisted, creditExposure };
}

/**
 * Audited `Pre-Close / Short-Close` of remaining backorders (Rule 62).
 * Closes remaining pending quantities (full or line-specified), updates order status,
 * persists to `vouchers_YYYY_YY.anke`, logs before/after diff in `edit_log.anke`, and
 * emits a 2-second Toast confirmation.
 */
export async function preCloseOrderBackorder(
  companyId: string,
  orderId: string,
  input: PreCloseOrderInput,
  options: AnkeOrderVaultOptions & { fyKey?: string } = {}
): Promise<PreCloseOrderResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();

  const perm = checkRolePermission(role, 'canAlterVouchers');
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for backorder pre-close.' };
  }

  const reason = String(input.reason || '').trim();
  if (!reason) {
    return { success: false, error: 'Please provide an audit reason for Pre-Close / Short-Close.' };
  }

  const fyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey
  );
  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchersList: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const idx = vouchersList.findIndex(
    (v) => v.id === orderId && isSalesOrPurchaseOrderRecord(v)
  );
  if (idx < 0) {
    return { success: false, error: `Order "${orderId}" not found in FY ${fyKey}.` };
  }

  const currentOrder = normalizePersistedOrderRecord(vouchersList[idx]);
  const liveStatus = computeOrderFulfillmentStatus(currentOrder, vouchersList, referenceTodayIso);
  if (liveStatus.totalPendingQty <= 0) {
    return {
      success: false,
      error: `Order ${currentOrder.voucherNo} has zero pending quantity to pre-close.`,
    };
  }

  let preClosedDeltaTotal = 0;
  const lineFulfillMap = new Map(liveStatus.lines.map((l) => [l.lineId, l]));

  const updatedLines: AnkeCalculatedOrderLine[] = currentOrder.lines.map((ln) => {
    const lf = lineFulfillMap.get(ln.id);
    const currentPending = lf ? lf.pendingQty : 0;
    const currentFulfilled = lf ? lf.fulfilledQty : 0;

    let closeQty = currentPending;
    if (input.lineQuantities && Object.prototype.hasOwnProperty.call(input.lineQuantities, ln.id)) {
      closeQty = roundToPaise(
        Math.max(0, Math.min(currentPending, Number(input.lineQuantities[ln.id]) || 0))
      );
    }

    preClosedDeltaTotal = roundToPaise(preClosedDeltaTotal + closeQty);
    const nextPreClosed = roundToPaise((ln.preClosedQty || 0) + closeQty);
    const nextPending = roundToPaise(Math.max(0, ln.orderedQty - currentFulfilled - nextPreClosed));

    return {
      ...ln,
      fulfilledQty: currentFulfilled,
      preClosedQty: nextPreClosed,
      pendingQty: nextPending,
    };
  });

  if (preClosedDeltaTotal <= 0) {
    return { success: false, error: 'Specify at least one pending quantity to pre-close.' };
  }

  const remainingAfter = updatedLines.reduce((acc, l) => roundToPaise(acc + l.pendingQty), 0);
  const nowIso = new Date().toISOString();

  const updatedOrder: AnkePersistedOrderBookVoucher = {
    ...currentOrder,
    lines: updatedLines,
    orderStatus: remainingAfter <= 0 ? 'PRE_CLOSED' : 'PARTIAL',
    preClosedAt: nowIso,
    preClosedBy: userName,
    preCloseReason: reason,
    updatedAt: nowIso,
  };

  vouchersList[idx] = updatedOrder;

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fy: fyKey,
      fyKey,
      vouchers: vouchersList as unknown as Record<string, unknown>[],
      billReferences: Array.isArray(existingPartition?.billReferences)
        ? existingPartition!.billReferences
        : [],
      updatedAt: nowIso,
    } satisfies AnkeVouchersFile,
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      entityType: 'VOUCHER',
      entityId: updatedOrder.id,
      action: 'ALTER',
      role,
      userName,
      beforeSnapshot: currentOrder as unknown as Record<string, unknown>,
      afterSnapshot: updatedOrder as unknown as Record<string, unknown>,
      summary: `Pre-Closed ${updatedOrder.orderType} ${updatedOrder.voucherNo} (${preClosedDeltaTotal} qty)`,
      note: `Pre-Closed / Short-Closed ${preClosedDeltaTotal} pending qty on ${updatedOrder.voucherNo}. Reason: ${reason}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Pre-closed ${preClosedDeltaTotal} pending qty on ${updatedOrder.voucherNo}.`,
      'success'
    );
  }

  return {
    success: true,
    order: updatedOrder,
    preClosedTotalQty: preClosedDeltaTotal,
  };
}

// ============================================================================
// 6. 1-Key Conversion of Pending Order Quantities to F8/F9 Invoice or Challan
// ============================================================================

export function buildPrefilledInvoiceFromPendingOrder(
  orderWithFulfillment: AnkeOrderWithFulfillment,
  nextInvoiceNo: string,
  targetDateIso?: string,
  lineQuantities?: Record<string, number>
): Partial<AnkeInvoiceDraft> {
  const { order, lines } = orderWithFulfillment;
  const invoiceType: AnkeInvoiceVoucherType =
    order.orderType === 'PURCHASE_ORDER' ? 'F9_PURCHASE' : 'F8_SALES';
  const safeDate = normalizeIsoDateStrict(targetDateIso || '') || getLocalTodayIso();

  const invoiceLines: AnkeInvoiceLineItem[] = [];
  for (const lf of lines) {
    if (lf.pendingQty <= 0) continue;
    const desiredQty =
      lineQuantities && Object.prototype.hasOwnProperty.call(lineQuantities, lf.lineId)
        ? roundToPaise(Math.max(0, Math.min(lf.pendingQty, Number(lineQuantities[lf.lineId]) || 0)))
        : lf.pendingQty;
    if (desiredQty <= 0) continue;

    invoiceLines.push({
      id: generateUid('INV_LN'),
      itemId: lf.itemId,
      itemName: lf.itemName,
      ledgerId: '',
      ledgerName: '',
      hsnSac: lf.hsnSac,
      enableQuantity: true,
      enableGst: true,
      qty: desiredQty,
      unit: lf.unit,
      rate: lf.rate,
      discountPct: lf.discountPct,
      gstRate: lf.gstRate,
      vatRate: 0,
    });
  }

  return {
    voucherType: invoiceType,
    invoiceMode: 'ITEM_INVOICE',
    voucherNo: nextInvoiceNo,
    date: safeDate,
    partyLedgerId: order.partyLedgerId,
    partyLedgerName: order.partyLedgerName,
    partyGstin: order.partyGstin || '',
    placeOfSupplyCode: order.placeOfSupplyCode || '24',
    orderChallanRef: order.voucherNo,
    manualRoundOffOverride: null,
    voucherStatusTag: 'REGULAR',
    lines: invoiceLines,
    narration: `Against ${order.orderType === 'PURCHASE_ORDER' ? 'Purchase Order' : 'Sales Order'} ${order.voucherNo}`,
  };
}

/**
 * Converts remaining pending quantities on a Sales/Purchase Order into either:
 * - `'INVOICE'` -> `F8: Sales` / `F9: Purchase` (via `openSalesOrPurchaseInvoiceScreen` or direct save)
 * - `'CHALLAN'` -> `Delivery Challan` (`DELIVERY_CHALLAN`) / `Receipt Note` (`RECEIPT_NOTE`)
 */
export async function convertPendingOrderToInvoiceOrChallan(
  companyId: string,
  orderId: string,
  target: 'INVOICE' | 'CHALLAN',
  options: ConvertOrderToTargetOptions = {}
): Promise<ConvertOrderToTargetResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;
  const targetDateIso =
    normalizeIsoDateStrict(options.targetDateIso || '') ||
    normalizeIsoDateStrict(options.referenceTodayIso || '') ||
    getLocalTodayIso();
  const sourceFyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(targetDateIso).fyKey
  );

  const perm = checkRolePermission(role, 'canCreateVouchers');
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for order conversion.' };
  }

  const { orders } = await loadOrdersForFy(safeId, sourceFyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso: targetDateIso,
  });

  const ordFul = orders.find((o) => o.order.id === orderId);
  if (!ordFul) {
    return { success: false, error: `Order "${orderId}" was not found in FY ${sourceFyKey}.` };
  }
  if (ordFul.totalPendingQty <= 0) {
    return {
      success: false,
      error: `Order ${ordFul.order.voucherNo} has no pending quantity left to convert.`,
    };
  }

  const { order } = ordFul;
  const targetFyKey = normalizeFyKey(resolveIndianFyFromIsoDate(targetDateIso).fyKey);

  // --------------------------------------------------------------------------
  // Path A: Delivery Challan / Receipt Note
  // --------------------------------------------------------------------------
  if (target === 'CHALLAN') {
    const challanType: 'DELIVERY_CHALLAN' | 'RECEIPT_NOTE' =
      order.orderType === 'PURCHASE_ORDER' ? 'RECEIPT_NOTE' : 'DELIVERY_CHALLAN';
    const challanId = generateUid(challanType === 'RECEIPT_NOTE' ? 'RN' : 'DC');

    const genNo = await generateNextVoucherNumber(safeId, challanType, targetDateIso, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const commitRes = await commitVoucherNumber(safeId, challanType, targetDateIso, {
      vault,
      seriesId: genNo.seriesId,
      voucherNumber: genNo.voucherNumber,
      voucherId: challanId,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    const challanNo = commitRes.voucherNumber || genNo.voucherNumber;

    const challanLines: AnkePersistedChallanVoucher['lines'] = [];
    let taxableSubtotal = 0;

    for (const lf of ordFul.lines) {
      if (lf.pendingQty <= 0) continue;
      const qty =
        options.lineQuantities &&
        Object.prototype.hasOwnProperty.call(options.lineQuantities, lf.lineId)
          ? roundToPaise(
              Math.max(0, Math.min(lf.pendingQty, Number(options.lineQuantities[lf.lineId]) || 0))
            )
          : lf.pendingQty;
      if (qty <= 0) continue;

      const gross = roundToPaise(qty * lf.rate);
      const disc = roundToPaise((gross * lf.discountPct) / 100);
      const taxable = roundToPaise(Math.max(0, gross - disc));
      taxableSubtotal = roundToPaise(taxableSubtotal + taxable);

      challanLines.push({
        id: generateUid('CLN'),
        sourceOrderLineId: lf.lineId,
        itemId: lf.itemId,
        itemName: lf.itemName,
        hsnSac: lf.hsnSac,
        godownId: lf.godownId,
        godownName: lf.godownName,
        qty,
        unit: lf.unit,
        rate: lf.rate,
        discountPct: lf.discountPct,
        gstRate: lf.gstRate,
        taxableValue: taxable,
      });
    }

    if (challanLines.length === 0) {
      return { success: false, error: 'No pending lines selected for Challan generation.' };
    }

    const nowIso = new Date().toISOString();
    const challanRecord: AnkePersistedChallanVoucher = {
      id: challanId,
      voucherNo: challanNo,
      voucherType: challanType,
      type: challanType,
      impactMode: 'INVENTORY_CHALLAN',
      affectsAccounts: false,
      affectsStock: true,
      isOptional: false,
      voucherStatusTag: 'REGULAR',
      status: 'active',
      seriesId: genNo.seriesId,
      date: targetDateIso,
      fyKey: targetFyKey,
      sourceOrderId: order.id,
      sourceOrderNo: order.voucherNo,
      orderChallanRef: order.voucherNo,
      partyLedgerId: order.partyLedgerId,
      partyLedgerName: order.partyLedgerName,
      partyGstin: order.partyGstin,
      placeOfSupplyCode: order.placeOfSupplyCode,
      challanStatus: 'UNBILLED',
      lines: challanLines,
      taxableSubtotal,
      totalAmount: taxableSubtotal,
      entries: [],
      narration: `${challanType === 'RECEIPT_NOTE' ? 'Receipt Note' : 'Delivery Challan'} against ${order.voucherNo}`,
      createdBy: userName,
      createdRole: role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const targetPart = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: targetFyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const list: AnkeVoucherRecord[] = Array.isArray(targetPart?.vouchers)
      ? [...(targetPart!.vouchers as AnkeVoucherRecord[])]
      : [];
    list.push(challanRecord);

    await vault.saveVaultPartition(
      safeId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: safeId,
        fy: targetFyKey,
        fyKey: targetFyKey,
        vouchers: list as unknown as Record<string, unknown>[],
        billReferences: Array.isArray(targetPart?.billReferences) ? targetPart!.billReferences : [],
        updatedAt: nowIso,
      } satisfies AnkeVouchersFile,
      {
        fy: targetFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    await appendTamperProofEditLog(
      safeId,
      {
        entityType: 'VOUCHER',
        entityId: challanRecord.id,
        action: 'CREATE',
        role,
        userName,
        beforeSnapshot: null,
        afterSnapshot: challanRecord as unknown as Record<string, unknown>,
        summary: `${challanType} ${challanNo} (against ${order.voucherNo})`,
        note: `Created ${challanType} ${challanNo} fulfilling pending quantities from ${order.voucherNo}`,
      },
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Created ${challanType === 'RECEIPT_NOTE' ? 'Receipt Note' : 'Delivery Challan'} ${challanNo} against ${order.voucherNo}.`,
        'success'
      );
    }

    return {
      success: true,
      targetType: challanType,
      targetVoucherId: challanId,
      targetVoucherNo: challanNo,
      createdChallan: challanRecord,
    };
  }

  // --------------------------------------------------------------------------
  // Path B: F8: Sales or F9: Purchase Invoice
  // --------------------------------------------------------------------------
  const invoiceType: AnkeInvoiceVoucherType =
    order.orderType === 'PURCHASE_ORDER' ? 'F9_PURCHASE' : 'F8_SALES';
  const genInv = await generateNextVoucherNumber(safeId, invoiceType, targetDateIso, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const prefilled = buildPrefilledInvoiceFromPendingOrder(
    ordFul,
    genInv.voucherNumber,
    targetDateIso,
    options.lineQuantities
  );

  if (!prefilled.lines || prefilled.lines.length === 0) {
    return { success: false, error: 'No pending line items available to bill.' };
  }

  if (options.container) {
    const handle = await openSalesOrPurchaseInvoiceScreen(options.container, {
      companyId: safeId,
      companyName: options.companyName,
      voucherType: invoiceType,
      initialMode: 'ITEM_INVOICE',
      initialDraft: prefilled,
      fyKey: targetFyKey,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role,
      userName,
      ownerPinOverrideVerified: options.ownerPinOverrideVerified,
      referenceTodayIso: targetDateIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      silentToast: options.silentToast,
      onSaved: (inv) => {
        options.onInvoiceSaved?.(inv);
      },
      onClose: options.onInvoiceClose,
    });

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Opened ${invoiceType === 'F8_SALES' ? 'F8: Sales' : 'F9: Purchase'} pre-filled with pending qty from ${order.voucherNo}.`,
        'success'
      );
    }

    return {
      success: true,
      targetType: invoiceType,
      targetVoucherNo: genInv.voucherNumber,
      prefilledInvoiceDraft: prefilled,
      invoiceScreenHandle: handle,
    };
  }

  if (options.persistInvoiceDirectly) {
    const fullDraft: AnkeInvoiceDraft = {
      voucherType: invoiceType,
      invoiceMode: 'ITEM_INVOICE',
      voucherNo: genInv.voucherNumber,
      seriesId: genInv.seriesId,
      date: targetDateIso,
      supplierInvoiceNo: invoiceType === 'F9_PURCHASE' ? order.voucherNo : '',
      supplierInvoiceDate: invoiceType === 'F9_PURCHASE' ? targetDateIso : '',
      partyLedgerId: order.partyLedgerId,
      partyLedgerName: order.partyLedgerName,
      partyGstin: order.partyGstin || '',
      placeOfSupplyCode: order.placeOfSupplyCode || '24',
      tradeLedgerId: '',
      tradeLedgerName: '',
      isReverseCharge: false,
      isBlockedCredit17_5: false,
      manualRoundOffOverride: null,
      transporterName: '',
      vehicleNo: '',
      orderChallanRef: order.voucherNo,
      voucherStatusTag: 'REGULAR',
      lines: prefilled.lines,
      billAllocations: [],
      narration: prefilled.narration || '',
      udfValues: {},
    };

    const savedInv = await saveSalesOrPurchaseInvoice(safeId, fullDraft, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role,
      userName,
      ownerPinOverrideVerified: options.ownerPinOverrideVerified,
      referenceTodayIso: targetDateIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      silentToast: options.silentToast,
    });
    if (!savedInv.success || !savedInv.voucher) {
      return { success: false, error: savedInv.error || 'Could not save invoice from order.' };
    }

    return {
      success: true,
      targetType: invoiceType,
      targetVoucherId: savedInv.voucher.id,
      targetVoucherNo: savedInv.voucher.voucherNo,
      createdInvoice: savedInv.voucher,
      prefilledInvoiceDraft: prefilled,
    };
  }

  return {
    success: true,
    targetType: invoiceType,
    targetVoucherNo: genInv.voucherNumber,
    prefilledInvoiceDraft: prefilled,
  };
}

// ============================================================================
// 7. Register Filtering, Summary KPIs & Formula-Safe CSV Export (Rules 15, 18, 91)
// ============================================================================

export function computeOrderRegisterSummary(
  orders: readonly AnkeOrderWithFulfillment[]
): AnkeOrderRegisterSummary {
  let salesOrdersCount = 0;
  let purchaseOrdersCount = 0;
  let pendingBackorderCount = 0;
  let overdueDeliveryCount = 0;
  let fulfilledPreClosedCount = 0;
  let openSalesBackorderValue = 0;
  let openPurchaseBackorderValue = 0;

  for (const row of orders) {
    if (row.order.orderType === 'SALES_ORDER') salesOrdersCount += 1;
    else purchaseOrdersCount += 1;

    if (row.effectiveStatus === 'FULFILLED' || row.effectiveStatus === 'PRE_CLOSED') {
      fulfilledPreClosedCount += 1;
    } else if (row.effectiveStatus !== 'CANCELLED') {
      pendingBackorderCount += 1;
      if (row.isOverdue) overdueDeliveryCount += 1;
      if (row.order.orderType === 'SALES_ORDER') {
        openSalesBackorderValue = roundToPaise(openSalesBackorderValue + row.pendingValue);
      } else {
        openPurchaseBackorderValue = roundToPaise(openPurchaseBackorderValue + row.pendingValue);
      }
    }
  }

  return {
    totalOrders: orders.length,
    salesOrdersCount,
    purchaseOrdersCount,
    pendingBackorderCount,
    overdueDeliveryCount,
    fulfilledPreClosedCount,
    openSalesBackorderValue,
    openPurchaseBackorderValue,
  };
}

export function filterOrdersForRegister(
  orders: readonly AnkeOrderWithFulfillment[],
  filter: Partial<AnkeOrderRegisterFilter> = {}
): AnkeOrderWithFulfillment[] {
  const statusFilter: AnkeOrderRegisterFilterKey = filter.statusFilter ?? 'ALL';
  const query = String(filter.searchQuery || '').trim();

  const byFacet = orders.filter((row) => {
    switch (statusFilter) {
      case 'ALL':
        return true;
      case 'SALES_ORDERS':
        return row.order.orderType === 'SALES_ORDER';
      case 'PURCHASE_ORDERS':
        return row.order.orderType === 'PURCHASE_ORDER';
      case 'PENDING_BACKORDER':
        return (
          row.totalPendingQty > 0 &&
          row.effectiveStatus !== 'CANCELLED'
        );
      case 'OVERDUE_DELIVERY':
        return row.isOverdue && row.totalPendingQty > 0;
      case 'FULFILLED_PRECLOSED':
        return (
          row.effectiveStatus === 'FULFILLED' || row.effectiveStatus === 'PRE_CLOSED'
        );
      default:
        return true;
    }
  });

  if (!query) {
    return [...byFacet].sort((a, b) => {
      if (a.order.date !== b.order.date) return b.order.date.localeCompare(a.order.date);
      return b.order.voucherNo.localeCompare(a.order.voucherNo);
    });
  }

  return fuzzyFilterRecords(byFacet, query, (row) => [
    row.order.voucherNo,
    row.order.partyLedgerName,
    row.order.partyGstin || '',
    row.order.referenceNo || '',
    row.order.linkedQuotationNo || '',
    row.order.orderType === 'SALES_ORDER' ? 'Sales Order' : 'Purchase Order',
    ...row.lines.map((l) => `${l.itemName} ${l.godownName}`),
  ]);
}

export function exportOrdersRegisterToCsv(orders: readonly AnkeOrderWithFulfillment[]): string {
  const headers = [
    'Order No',
    'Order Type',
    'Order Date',
    'Due Date',
    'Party Name',
    'Ordered Qty',
    'Fulfilled Qty',
    'Pre-Closed Qty',
    'Pending Qty',
    'Order Total',
    'Pending Value',
    'Status',
    'Linked Bills / Challans',
  ];

  const rows = orders.map((row) =>
    [
      sanitizeCsvCell(row.order.voucherNo),
      sanitizeCsvCell(row.order.orderType === 'SALES_ORDER' ? 'Sales Order' : 'Purchase Order'),
      sanitizeCsvCell(row.order.date),
      sanitizeCsvCell(row.earliestPendingDueDate),
      sanitizeCsvCell(row.order.partyLedgerName),
      sanitizeCsvCell(row.totalOrderedQty.toFixed(2)),
      sanitizeCsvCell(row.totalFulfilledQty.toFixed(2)),
      sanitizeCsvCell(row.totalPreClosedQty.toFixed(2)),
      sanitizeCsvCell(row.totalPendingQty.toFixed(2)),
      sanitizeCsvCell(row.order.totalAmount.toFixed(2)),
      sanitizeCsvCell(row.pendingValue.toFixed(2)),
      sanitizeCsvCell(row.statusLabel),
      sanitizeCsvCell(row.linkedDocumentNos.join('; ')),
    ].join(',')
  );

  return [headers.map((h) => sanitizeCsvCell(h)).join(','), ...rows].join('\n');
}

// ============================================================================
// 8. Pure HTML Renderers (60-30-10 Matte Ivory, Zero-Pill, Rule 91 Escaping)
// ============================================================================

export function renderOrderScreenHtml(params: {
  draft: AnkeOrderDraft;
  calc: AnkeOrderCalculationResult;
  activeRowIndex: number;
  partyBalanceLabel?: string;
  activeItemReservation?: AnkeItemOrderStockReservation | null;
  isAlteration: boolean;
}): string {
  const { draft, calc, activeRowIndex, partyBalanceLabel, activeItemReservation, isAlteration } =
    params;
  const isSales = draft.orderType === 'SALES_ORDER';
  const heading = isSales ? 'Ctrl+F8: Sales Order' : 'Ctrl+F9: Purchase Order';

  const stateOptionsHtml = INDIAN_GST_STATES.map((st) => {
    const selected = normalizeStateCode(st.code) === normalizeStateCode(draft.placeOfSupplyCode);
    return `<option value="${escapeAnkeHtml(st.code)}" ${selected ? 'selected' : ''}>${escapeAnkeHtml(
      `${st.code} - ${st.name}`
    )}</option>`;
  }).join('');

  const reserveStripHtml = activeItemReservation
    ? `
      <div class="anke-ord-reserve-bar" data-ord-reserve-bar="1">
        <div class="anke-ord-reserve-metrics">
          <span>Physical Stock: <strong>${activeItemReservation.physicalStock}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Reserved (Sales Orders): <strong>${activeItemReservation.reservedSalesOrderQty}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Incoming (Purchase Orders): <strong>${activeItemReservation.incomingPurchaseOrderQty}</strong></span>
        </div>
        <span class="anke-ord-reserve-net ${activeItemReservation.netAvailableStock < 0 ? 'is-short' : ''}">
          Net Available Stock: ${activeItemReservation.netAvailableStock}
        </span>
      </div>
    `
    : '';

  const rowsHtml = draft.lines
    .map((line, idx) => {
      const cLine = calc.lines[idx];
      const taxable = cLine ? cLine.taxableValue : 0;
      const isRowActive = idx === activeRowIndex;
      const unitOptions = ALLOWED_STOCK_UNITS.map(
        (u) =>
          `<option value="${escapeAnkeHtml(u)}" ${
            normalizeStockUnit(line.unit) === u ? 'selected' : ''
          }>${escapeAnkeHtml(u)}</option>`
      ).join('');
      const gstOptions = ALLOWED_SALES_GST_RATES.map(
        (r) =>
          `<option value="${r}" ${normalizeGstRate(line.gstRate) === r ? 'selected' : ''}>${r}%</option>`
      ).join('');

      return `
        <tr data-ord-row="${idx}" class="${isRowActive ? 'is-active-row' : ''}">
          <td class="is-num" style="width:32px;">${idx + 1}</td>
          <td style="min-width:190px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-ord-field="itemName"
              data-ord-row="${idx}"
              data-anke-lookup="item"
              value="${escapeAnkeHtml(line.itemName)}"
              placeholder="Stock Item (Alt+C new)"
              autocomplete="off"
            />
          </td>
          <td style="width:94px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-ord-field="hsnSac"
              data-ord-row="${idx}"
              value="${escapeAnkeHtml(line.hsnSac)}"
              placeholder="HSN/SAC"
            />
          </td>
          <td style="width:130px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-ord-field="godownName"
              data-ord-row="${idx}"
              data-anke-lookup="godown"
              value="${escapeAnkeHtml(line.godownName)}"
              placeholder="Main Location"
              autocomplete="off"
            />
          </td>
          <td style="width:108px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-ord-field="dueDate"
              data-ord-row="${idx}"
              data-anke-date="1"
              value="${escapeAnkeHtml(line.dueDate)}"
              placeholder="YYYY-MM-DD"
            />
          </td>
          <td style="width:82px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-ord-field="orderedQty"
              data-ord-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.orderedQty)}"
            />
          </td>
          <td style="width:76px;">
            <select class="anke-qt-cell-input" data-ord-field="unit" data-ord-row="${idx}">
              ${unitOptions}
            </select>
          </td>
          <td style="width:104px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-ord-field="rate"
              data-ord-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.rate ? line.rate.toFixed(2) : '')}"
              placeholder="0.00"
            />
          </td>
          <td style="width:68px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-ord-field="discountPct"
              data-ord-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.discountPct || 0)}"
            />
          </td>
          <td style="width:72px;">
            <select class="anke-qt-cell-input is-num" data-ord-field="gstRate" data-ord-row="${idx}">
              ${gstOptions}
            </select>
          </td>
          <td class="is-num anke-num" style="width:118px;font-weight:600;padding-right:8px;">
            ${escapeAnkeHtml(formatInrAmount(taxable))}
          </td>
          <td style="width:38px;">
            <div class="anke-qt-row-actions">
              <button
                type="button"
                class="anke-qt-icon-btn"
                data-ord-remove-row="${idx}"
                title="Remove line"
                aria-label="Remove line ${idx + 1}"
              >&times;</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  const taxSummaryHtml =
    calc.taxRegime === 'GST_INTER'
      ? `
        <div class="anke-qt-summary-row">
          <span>Estimated IGST (${escapeAnkeHtml(resolveIndianStateLabel(draft.placeOfSupplyCode))})</span>
          <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.igstTotal))}</span>
        </div>
      `
      : calc.taxRegime === 'GST_INTRA'
      ? `
        <div class="anke-qt-summary-row">
          <span>Estimated CGST</span>
          <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.cgstTotal))}</span>
        </div>
        <div class="anke-qt-summary-row">
          <span>Estimated SGST</span>
          <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.sgstTotal))}</span>
        </div>
      `
      : `
        <div class="anke-qt-summary-row">
          <span>Estimated GST</span>
          <span class="anke-num">₹0.00 (Non-GST / Exempt)</span>
        </div>
      `;

  return `
    <div class="anke-ord-wrap" data-ord-screen="entry">
      <section class="anke-ord-card">
        <div class="anke-ord-head">
          <div>
            <h2 class="anke-ord-title">${escapeAnkeHtml(heading)}</h2>
            <div class="anke-ord-meta">
              <span class="anke-qt-non-acc-note">Order Book Mode (No Financial Posting)</span>
              <span aria-hidden="true">·</span>
              <span>${isAlteration ? 'Alteration Mode' : 'New Order'}</span>
              ${
                draft.linkedQuotationNo
                  ? `<span aria-hidden="true">·</span><span>Linked Quote: <strong>${escapeAnkeHtml(draft.linkedQuotationNo)}</strong></span>`
                  : ''
              }
            </div>
          </div>

          <div class="anke-qt-mode-tabs" role="tablist" aria-label="Order Type">
            <button
              type="button"
              role="tab"
              aria-selected="${isSales ? 'true' : 'false'}"
              class="anke-qt-mode-tab ${isSales ? 'is-active' : ''}"
              data-ord-switch-type="SALES_ORDER"
            >Sales Order (Ctrl+F8)</button>
            <button
              type="button"
              role="tab"
              aria-selected="${!isSales ? 'true' : 'false'}"
              class="anke-qt-mode-tab ${!isSales ? 'is-active' : ''}"
              data-ord-switch-type="PURCHASE_ORDER"
            >Purchase Order (Ctrl+F9)</button>
          </div>
        </div>

        <div class="anke-qt-grid-4">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-no">
              <span>Order No.</span>
              <span class="anke-qt-label-hint">Auto Series</span>
            </label>
            <input
              id="anke-ord-no"
              type="text"
              class="anke-qt-input"
              data-ord-header="voucherNo"
              value="${escapeAnkeHtml(draft.voucherNo)}"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-date">
              <span>Order Date</span>
              <span class="anke-qt-label-hint">F2 · Lock Checked</span>
            </label>
            <input
              id="anke-ord-date"
              type="text"
              class="anke-qt-input"
              data-ord-header="date"
              data-anke-date="1"
              value="${escapeAnkeHtml(draft.date)}"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-due">
              <span>Expected Delivery / Due Date</span>
            </label>
            <input
              id="anke-ord-due"
              type="text"
              class="anke-qt-input"
              data-ord-header="expectedDeliveryDate"
              data-anke-date="1"
              value="${escapeAnkeHtml(draft.expectedDeliveryDate)}"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-quote">
              <span>Linked Quotation (Optional)</span>
              <span class="anke-qt-label-hint">Focus to pick</span>
            </label>
            <input
              id="anke-ord-quote"
              type="text"
              class="anke-qt-input"
              data-ord-header="linkedQuotationNo"
              data-anke-lookup="quotation"
              value="${escapeAnkeHtml(draft.linkedQuotationNo)}"
              placeholder="Select open Quotation..."
              autocomplete="off"
            />
          </div>
        </div>

        <div class="anke-qt-grid-3">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-party">
              <span>Party A/c Name</span>
              <span class="anke-qt-label-hint">${escapeAnkeHtml(partyBalanceLabel || 'Alt+C create')}</span>
            </label>
            <input
              id="anke-ord-party"
              type="text"
              class="anke-qt-input"
              data-ord-header="partyLedgerName"
              data-anke-lookup="party"
              value="${escapeAnkeHtml(draft.partyLedgerName)}"
              placeholder="Select Customer / Vendor..."
              autocomplete="off"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-gstin">
              <span>Party GSTIN</span>
            </label>
            <input
              id="anke-ord-gstin"
              type="text"
              class="anke-qt-input"
              data-ord-header="partyGstin"
              value="${escapeAnkeHtml(draft.partyGstin)}"
              maxlength="15"
              placeholder="Unregistered / 15-char GSTIN"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-pos">
              <span>Place of Supply</span>
              <span class="anke-qt-label-hint">${calc.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}</span>
            </label>
            <select id="anke-ord-pos" class="anke-qt-select" data-ord-header="placeOfSupplyCode">
              ${stateOptionsHtml}
            </select>
          </div>
        </div>
      </section>

      ${reserveStripHtml}

      <section class="anke-qt-table-card">
        <table class="anke-qt-table" aria-label="Order Line Items">
          <thead>
            <tr>
              <th class="is-num">#</th>
              <th>Stock Item</th>
              <th>HSN/SAC</th>
              <th>Godown</th>
              <th>Due On</th>
              <th class="is-num">Ordered Qty</th>
              <th>Unit</th>
              <th class="is-num">Rate (₹)</th>
              <th class="is-num">Disc %</th>
              <th class="is-num">GST %</th>
              <th class="is-num">Taxable Value</th>
              <th aria-label="Row Actions"></th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        <div class="anke-qt-table-foot">
          <div class="anke-ord-meta">
            <span>Lines: <strong>${draft.lines.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Enter advances cells · Inline math supported in Qty &amp; Rate</span>
          </div>
          <button type="button" class="anke-btn anke-btn-secondary" data-ord-action="add-row">
            + Add Order Line
          </button>
        </div>
      </section>

      <section class="anke-qt-bottom-grid">
        <div class="anke-qt-terms-card">
          <div class="anke-qt-grid-2">
            <div class="anke-qt-field">
              <label class="anke-qt-label" for="anke-ord-payterms">Payment Terms</label>
              <input
                id="anke-ord-payterms"
                type="text"
                class="anke-qt-input"
                data-ord-header="paymentTerms"
                value="${escapeAnkeHtml(draft.paymentTerms)}"
                placeholder="e.g. Net 30 Days / 50% Advance"
              />
            </div>
            <div class="anke-qt-field">
              <label class="anke-qt-label" for="anke-ord-delterms">Delivery Terms</label>
              <input
                id="anke-ord-delterms"
                type="text"
                class="anke-qt-input"
                data-ord-header="deliveryTerms"
                value="${escapeAnkeHtml(draft.deliveryTerms)}"
                placeholder="e.g. Ex-Factory / Door Delivery"
              />
            </div>
          </div>
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-ord-narration">Order Narration / Special Instructions</label>
            <input
              id="anke-ord-narration"
              type="text"
              class="anke-qt-input"
              data-ord-header="narration"
              value="${escapeAnkeHtml(draft.narration)}"
              placeholder="Optional dispatch or packing notes..."
            />
          </div>
        </div>

        <div class="anke-qt-summary-card">
          <div class="anke-qt-summary-row">
            <span>Taxable Subtotal</span>
            <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}</span>
          </div>
          ${taxSummaryHtml}
          <div class="anke-qt-summary-row">
            <label for="anke-ord-roundoff">Round Off (+/- ₹0.50)</label>
            <input
              id="anke-ord-roundoff"
              type="text"
              class="anke-qt-input is-num"
              style="width:110px;min-height:26px;"
              data-ord-header="manualRoundOffOverride"
              value="${escapeAnkeHtml(calc.roundOff.toFixed(2))}"
            />
          </div>
          <div class="anke-qt-summary-row is-total">
            <span>Order Total</span>
            <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.grandTotal))}</span>
          </div>
          <div class="anke-qt-amount-words">
            ${escapeAnkeHtml(formatInvoiceAmountInWords(calc.grandTotal))}
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderPendingOrdersRegisterHtml(params: {
  summary: AnkeOrderRegisterSummary;
  filter: AnkeOrderRegisterFilter;
  visibleCount: number;
  selectedRow: AnkeOrderWithFulfillment | null;
}): string {
  const { summary, filter, visibleCount, selectedRow } = params;
  const hasPending = Boolean(selectedRow && selectedRow.totalPendingQty > 0);
  const isSalesSelected = selectedRow?.order.orderType === 'SALES_ORDER';

  const actionStripHtml = selectedRow
    ? `
      <div class="anke-qt-action-strip" data-ord-selected-strip="1">
        <div class="anke-ord-meta">
          <strong>${escapeAnkeHtml(selectedRow.order.voucherNo)}</strong>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(selectedRow.order.partyLedgerName)}</span>
          <span aria-hidden="true">·</span>
          <span>Pending Qty: <strong>${selectedRow.totalPendingQty}</strong> / ${selectedRow.totalOrderedQty}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(selectedRow.statusLabel)}</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="open-selected">
            Open / Alter (Enter)
          </button>
          ${
            hasPending
              ? `
                <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="convert-challan">
                  Create ${isSalesSelected ? 'Delivery Challan' : 'Receipt Note'}
                </button>
                <button type="button" class="anke-btn anke-btn-primary" data-ord-reg-action="convert-invoice">
                  Bill Pending (${isSalesSelected ? 'F8 Sales' : 'F9 Purchase'})
                </button>
                <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="pre-close">
                  Pre-Close / Short-Close
                </button>
              `
              : ''
          }
        </div>
      </div>
    `
    : '';

  return `
    <div class="anke-ord-wrap" data-ord-screen="register">
      <div class="anke-qt-kpi-strip">
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Pending / Backorders</span>
          <span class="anke-qt-kpi-value">${summary.pendingBackorderCount}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Open Sales Backorder Value</span>
          <span class="anke-qt-kpi-value">${escapeAnkeHtml(formatInrAmount(summary.openSalesBackorderValue))}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Overdue Deliveries</span>
          <span class="anke-qt-kpi-value ${summary.overdueDeliveryCount > 0 ? 'is-maroon' : ''}">${summary.overdueDeliveryCount}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Fulfilled / Pre-Closed</span>
          <span class="anke-qt-kpi-value is-ok">${summary.fulfilledPreClosedCount}</span>
        </div>
      </div>

      <div class="anke-qt-register-toolbar">
        <div class="anke-ord-meta">
          <strong>Pending Sales &amp; Purchase Orders Register</strong>
          <span aria-hidden="true">·</span>
          <span>Showing ${visibleCount} of ${summary.totalOrders}</span>
          <span aria-hidden="true">·</span>
          <span>Filter: ${escapeAnkeHtml(filter.statusFilter)}</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="toggle-filters">
            Filters (Ctrl+F)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="export-csv">
            Export CSV (Alt+E)
          </button>
          <button type="button" class="anke-btn anke-btn-primary" data-ord-reg-action="new-sales-order">
            + Sales Order (Ctrl+F8)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-ord-reg-action="new-purchase-order">
            + Purchase Order (Ctrl+F9)
          </button>
        </div>
      </div>

      ${actionStripHtml}

      <div class="anke-qt-register-vtable" data-ord-vtable-host="1"></div>
    </div>
  `;
}

// ============================================================================
// 9. Interactive Order Screen (`openOrderScreen` — Rules 1, 2, 3, 28, 32, 99, 100)
// ============================================================================

export async function openOrderScreen(
  container: HTMLElement,
  options: OpenOrderScreenOptions = {}
): Promise<AnkeOrderScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;

  const loadedF11 = await loadCompanyFeatureConfig(companyId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const f11: AnkeF11FeatureConfig = { ...loadedF11, ...(options.f11Override ?? {}) };
  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);

  const { groups } = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });
  let ledgers = (
    await loadAllLedgers(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })
  ).ledgers;
  let stockItems = await loadAllStockItems(companyId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const godowns: AnkeGodownMaster[] = (
    await ensureDefaultMainLocationGodown(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    })
  ).godowns;

  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const workingDate =
    options.initialDraft?.date || getEffectiveVoucherDate(companyId, referenceTodayIso);
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(workingDate).fyKey);

  let ordersBundle = await loadOrdersForFy(companyId, fyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso,
  });
  const quoteBundle = await loadQuotationsForFy(companyId, fyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso,
  });

  const existingRow = options.orderId
    ? ordersBundle.orders.find((o) => o.order.id === options.orderId)
    : undefined;
  let existingRecord = existingRow?.order;

  const initialOrderType: AnkeOrderType =
    existingRecord?.orderType ||
    options.initialDraft?.orderType ||
    options.orderType ||
    'SALES_ORDER';

  let draft: AnkeOrderDraft;
  if (existingRecord) {
    draft = {
      id: existingRecord.id,
      orderType: existingRecord.orderType,
      voucherNo: existingRecord.voucherNo,
      seriesId: existingRecord.seriesId,
      date: existingRecord.date,
      expectedDeliveryDate: existingRecord.expectedDeliveryDate,
      referenceNo: existingRecord.referenceNo,
      linkedQuotationId: existingRecord.linkedQuotationId || '',
      linkedQuotationNo: existingRecord.linkedQuotationNo || '',
      partyLedgerId: existingRecord.partyLedgerId,
      partyLedgerName: existingRecord.partyLedgerName,
      partyGstin: existingRecord.partyGstin,
      placeOfSupplyCode: existingRecord.placeOfSupplyCode || companyStateCode,
      paymentTerms: existingRecord.paymentTerms,
      deliveryTerms: existingRecord.deliveryTerms,
      manualRoundOffOverride: null,
      narration: existingRecord.narration,
      lines:
        existingRecord.lines.length > 0
          ? existingRecord.lines.map((l) => ({
              id: l.id,
              itemId: l.itemId,
              itemName: l.itemName,
              hsnSac: l.hsnSac,
              godownId: l.godownId || DEFAULT_MAIN_GODOWN_ID,
              godownName: l.godownName || DEFAULT_MAIN_GODOWN_NAME,
              dueDate: l.dueDate || existingRecord!.expectedDeliveryDate,
              enableQuantity: l.enableQuantity !== false,
              enableGst: l.enableGst !== false,
              orderedQty: l.orderedQty,
              unit: l.unit,
              rate: l.rate,
              discountPct: l.discountPct,
              gstRate: l.gstRate,
              preClosedQty: l.preClosedQty || 0,
            }))
          : [createEmptyOrderLine(0, { dueDate: existingRecord.expectedDeliveryDate })],
    };
  } else {
    const genNo = await generateNextVoucherNumber(companyId, initialOrderType, workingDate, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = {
      ...createInitialOrderDraft(initialOrderType, workingDate, genNo.voucherNumber, {
        placeOfSupplyCode: companyStateCode,
        seriesId: genNo.seriesId,
      }),
      ...(options.initialDraft ?? {}),
    };
  }

  let activeRowIndex = 0;
  let activeItemReservation: AnkeItemOrderStockReservation | null = null;
  let activeLookupHandle: AnkeFuzzySelectionHandle<unknown> | null = null;
  let activeLookupKind: 'PARTY' | 'ITEM' | 'GODOWN' | 'QUOTATION' | null = null;
  let activeLookupRow = -1;
  let shell: AnkeShellHandles | null = null;
  let kbController: AnkeKeyboardController | null = null;

  const getCurrentCalc = (): AnkeOrderCalculationResult =>
    calculateOrderTotals(draft, { companyStateCode, f11 });

  const closeLookupDrawer = (): void => {
    if (activeLookupHandle) {
      activeLookupHandle.destroy();
      activeLookupHandle = null;
    }
    activeLookupKind = null;
    activeLookupRow = -1;
    shell?.setLeftDrawerOpen(false);
  };

  const refreshActiveItemReservation = async (rowIdx: number): Promise<void> => {
    const line = draft.lines[rowIdx];
    if (!line?.itemId) {
      activeItemReservation = null;
      return;
    }
    activeItemReservation = await getItemOrderStockReservation(
      companyId,
      line.itemId,
      line.godownId || undefined,
      {
        vault,
        fyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        referenceTodayIso,
      }
    );
  };

  const getPartyBalanceSummary = (): string => {
    if (!draft.partyLedgerId) return '';
    const ledger = ledgers.find((l) => l.id === draft.partyLedgerId);
    if (!ledger) return '';
    const bal = computeLivePartyBalance(ledger, ordersBundle.allVouchers);
    return `Cur Bal: ${formatInrAmount(bal.amount)} ${bal.side}`;
  };

  const openPartyLookup = (query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'PARTY';
    const invType: AnkeInvoiceVoucherType =
      draft.orderType === 'PURCHASE_ORDER' ? 'F9_PURCHASE' : 'F8_SALES';
    const partyLedgers = filterPartyLedgersForInvoice(invType, ledgers, groups);
    const listItems = partyLedgers.length > 0 ? partyLedgers : ledgers;

    shell.updateLeftDrawer({
      open: true,
      title: draft.orderType === 'PURCHASE_ORDER' ? 'Select Supplier' : 'Select Customer',
      subtitle: 'Type to filter · Enter to select · Alt+C create',
      createLabel: '+ Create Ledger (Alt+C)',
      onCreateClick: () => void triggerQuickCreateLedger(),
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(
      shell.leftDrawerBodyEl,
      listItems,
      {
        title: 'Party Ledger',
        overlayMode: 'inline',
        query,
        getLabel: (l) => l.name,
        getSubtitle: (l) =>
          [l.gstin || 'Unregistered', l.stateName || ''].filter(Boolean).join(' · '),
        searchFields: (l) => [l.name, l.alias || '', l.gstin || '', l.stateName || ''],
        getContextHint: (l): AnkeFuzzyContextHint => {
          const bal = computeLivePartyBalance(l, ordersBundle.allVouchers);
          return {
            title: l.name,
            liveBalance: `${formatInrAmount(bal.amount)} ${bal.side}`,
            lines: [
              { label: 'GSTIN', value: l.gstin || 'Unregistered' },
              { label: 'State', value: resolveIndianStateLabel(l.stateCode || companyStateCode) },
            ],
          };
        },
        onSelect: (ledger) => {
          draft.partyLedgerId = ledger.id;
          draft.partyLedgerName = ledger.name;
          draft.partyGstin = ledger.gstin || '';
          if (ledger.stateCode) {
            draft.placeOfSupplyCode =
              normalizeStateCode(ledger.stateCode) || draft.placeOfSupplyCode;
          }
          closeLookupDrawer();
          renderScreen('item-0');
        },
        onCreateClick: () => void triggerQuickCreateLedger(),
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openQuotationLookup = (query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'QUOTATION';
    const expectedKind =
      draft.orderType === 'PURCHASE_ORDER' ? 'PURCHASE_QUOTATION' : 'SALES_QUOTATION';
    const eligible = quoteBundle.quotations.filter(
      (q) =>
        q.quotationKind === expectedKind &&
        (q.quotationStatus === 'OPEN' || q.quotationStatus === 'APPROVED')
    );

    shell.updateLeftDrawer({
      open: true,
      title: 'Link Open Quotation',
      subtitle: 'Auto-fills Party, Items, Rates & GST',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkePersistedQuotationVoucher>(
      shell.leftDrawerBodyEl,
      eligible,
      {
        title: 'Open Quotations',
        overlayMode: 'inline',
        query,
        emptyMessage: 'No open/approved quotations available to link.',
        getLabel: (q) => `${q.voucherNo} · ${q.partyLedgerName}`,
        getSubtitle: (q) =>
          `Valid till ${formatDisplayDate(q.validUntilDate)} · ${formatInrAmount(q.totalAmount)}`,
        searchFields: (q) => [q.voucherNo, q.partyLedgerName, q.referenceNo || ''],
        onSelect: (q) => {
          draft.linkedQuotationId = q.id;
          draft.linkedQuotationNo = q.voucherNo;
          draft.partyLedgerId = q.partyLedgerId;
          draft.partyLedgerName = q.partyLedgerName;
          draft.partyGstin = q.partyGstin || '';
          draft.placeOfSupplyCode = q.placeOfSupplyCode || draft.placeOfSupplyCode;
          draft.referenceNo = q.referenceNo || q.voucherNo;
          draft.lines = q.lines.map((ln, idx) => ({
            id: generateUid('OLN') + '_' + idx,
            itemId: ln.itemId,
            itemName: ln.itemName,
            hsnSac: ln.hsnSac,
            godownId: DEFAULT_MAIN_GODOWN_ID,
            godownName: DEFAULT_MAIN_GODOWN_NAME,
            dueDate: draft.expectedDeliveryDate,
            enableQuantity: ln.enableQuantity !== false,
            enableGst: ln.enableGst !== false,
            orderedQty: ln.qty,
            unit: ln.unit,
            rate: ln.rate,
            discountPct: ln.discountPct,
            gstRate: ln.gstRate,
            preClosedQty: 0,
          }));
          closeLookupDrawer();
          renderScreen('item-0');
          if (!options.silentToast && typeof document !== 'undefined') {
            showToast(`Loaded party & items from Quotation ${q.voucherNo}.`, 'info');
          }
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openGodownLookup = (rowIdx: number, query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'GODOWN';
    activeLookupRow = rowIdx;

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Godown / Warehouse',
      subtitle: 'Assign stock location for reservation',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeGodownMaster>(
      shell.leftDrawerBodyEl,
      godowns,
      {
        title: 'Godowns',
        overlayMode: 'inline',
        query,
        getLabel: (g) => g.name,
        getSubtitle: (g) => g.address || (g.isSystemDefault ? 'Default Warehouse' : 'Storage Location'),
        searchFields: (g) => [g.name, g.address || ''],
        onSelect: (g) => {
          const line = draft.lines[rowIdx];
          if (line) {
            line.godownId = g.id;
            line.godownName = g.name;
          }
          closeLookupDrawer();
          void refreshActiveItemReservation(rowIdx).then(() => renderScreen(`qty-${rowIdx}`));
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openItemLookup = (rowIdx: number, query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'ITEM';
    activeLookupRow = rowIdx;
    const stockBalances = computeLiveStockBalances(stockItems, ordersBundle.allVouchers);
    const invType: AnkeInvoiceVoucherType =
      draft.orderType === 'PURCHASE_ORDER' ? 'F9_PURCHASE' : 'F8_SALES';

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item',
      subtitle: 'Type to filter · Enter to select · Alt+C create',
      createLabel: '+ Create Item (Alt+C)',
      onCreateClick: () => void triggerQuickCreateStockItem(rowIdx),
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeStockItemRecord>(
      shell.leftDrawerBodyEl,
      stockItems,
      {
        title: 'Stock Items',
        overlayMode: 'inline',
        query,
        getLabel: (item) => item.name,
        getSubtitle: (item) =>
          [item.hsn ? `HSN ${item.hsn}` : '', `${item.gstRate}% GST`, item.unit]
            .filter(Boolean)
            .join(' · '),
        searchFields: (item) => [item.name, item.sku, item.alias, item.hsn],
        getContextHint: (item): AnkeFuzzyContextHint => {
          const phys = stockBalances.get(item.id) ?? item.openingQty ?? 0;
          const lastRate = lookupLastRateForPartyItem(
            ordersBundle.allVouchers,
            draft.partyLedgerId,
            item.id,
            invType
          );
          return {
            title: item.name,
            liveBalance: `${phys} ${item.unit}`,
            lastRate: lastRate
              ? `${formatInrAmount(lastRate.rate)} (${lastRate.voucherNo})`
              : formatInrAmount(
                  draft.orderType === 'PURCHASE_ORDER'
                    ? item.purchaseRate || item.saleRate
                    : item.saleRate
                ),
            lines: [
              { label: 'HSN / SAC', value: item.hsn || 'N/A' },
              { label: 'GST Slab', value: `${item.gstRate}%` },
            ],
          };
        },
        onSelect: (item) => {
          const line = draft.lines[rowIdx];
          if (line) {
            const lastRate = lookupLastRateForPartyItem(
              ordersBundle.allVouchers,
              draft.partyLedgerId,
              item.id,
              invType
            );
            const fallbackRate =
              draft.orderType === 'PURCHASE_ORDER'
                ? item.purchaseRate || item.saleRate || 0
                : item.saleRate || 0;
            line.itemId = item.id;
            line.itemName = item.name;
            line.hsnSac = item.hsn || '';
            line.enableQuantity = item.enableQuantity !== false;
            line.enableGst = item.enableGst !== false;
            line.unit = normalizeStockUnit(item.unit);
            line.gstRate = normalizeGstRate(item.gstRate);
            line.rate = roundToPaise(lastRate?.rate ?? fallbackRate);
          }
          closeLookupDrawer();
          void refreshActiveItemReservation(rowIdx).then(() => renderScreen(`qty-${rowIdx}`));
        },
        onCreateClick: () => void triggerQuickCreateStockItem(rowIdx),
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const triggerQuickCreateLedger = async (): Promise<void> => {
    closeLookupDrawer();
    await openInlineAltCLedgerModal({
      companyId,
      companyName,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      onSaved: async (created) => {
        ledgers = (
          await loadAllLedgers(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          })
        ).ledgers;
        draft.partyLedgerId = created.id;
        draft.partyLedgerName = created.name;
        draft.partyGstin = created.gstin || '';
        if (created.stateCode) {
          draft.placeOfSupplyCode =
            normalizeStateCode(created.stateCode) || draft.placeOfSupplyCode;
        }
        renderScreen('item-0');
      },
    });
  };

  const triggerQuickCreateStockItem = async (rowIdx: number): Promise<void> => {
    closeLookupDrawer();
    const created = await openInlineAltCStockItemModal({
      companyId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (created) {
      stockItems = await loadAllStockItems(companyId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      const line = draft.lines[rowIdx];
      if (line) {
        line.itemId = created.id;
        line.itemName = created.name;
        line.hsnSac = created.hsn || '';
        line.unit = normalizeStockUnit(created.unit || 'NOS');
        line.gstRate = normalizeGstRate(created.gstRate);
        line.rate = roundToPaise(
          draft.orderType === 'PURCHASE_ORDER'
            ? created.purchaseRate || created.saleRate || 0
            : created.saleRate || 0
        );
      }
      await refreshActiveItemReservation(rowIdx);
      renderScreen(`qty-${rowIdx}`);
    }
  };

  const handleSave = async (): Promise<SaveOrderResult> => {
    const res = await saveOrderVoucher(companyId, draft, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      ownerPinOverrideVerified: options.ownerPinOverrideVerified,
      referenceTodayIso,
      companyStateCode,
      f11Override: options.f11Override,
      silentToast: options.silentToast,
    });
    if (!res.success) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(res.error || 'Could not save order.', 'error');
      }
      return res;
    }

    existingRecord = res.order;
    draft.id = res.order?.id;
    draft.voucherNo = res.order?.voucherNo || draft.voucherNo;
    ordersBundle = await loadOrdersForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    await refreshActiveItemReservation(activeRowIndex);
    renderScreen();
    if (res.order) {
      options.onSaved?.(res.order);
    }
    return res;
  };

  const handleDuplicate = async (): Promise<void> => {
    const nextNo = await generateNextVoucherNumber(companyId, draft.orderType, referenceTodayIso, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = duplicateOrderDraft(draft, nextNo.voucherNumber, referenceTodayIso);
    existingRecord = undefined;
    renderScreen('party');
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Duplicated into fresh draft ${draft.voucherNo}.`, 'info');
    }
  };

  const switchOrderType = async (nextType: AnkeOrderType): Promise<void> => {
    if (draft.orderType === nextType) return;
    if (existingRecord) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast('Saved orders cannot change type. Press Alt+2 to duplicate into a new draft.', 'warning');
      }
      return;
    }
    const nextNo = await generateNextVoucherNumber(companyId, nextType, draft.date, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft.orderType = nextType;
    draft.voucherNo = nextNo.voucherNumber;
    draft.seriesId = nextNo.seriesId;
    draft.linkedQuotationId = '';
    draft.linkedQuotationNo = '';
    renderScreen('party');
  };

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Order Processing',
      items: [
        {
          id: 'ord-sales',
          label: 'Sales Order',
          shortcut: 'Ctrl+F8',
          active: draft.orderType === 'SALES_ORDER',
          onClick: () => void switchOrderType('SALES_ORDER'),
        },
        {
          id: 'ord-purchase',
          label: 'Purchase Order',
          shortcut: 'Ctrl+F9',
          active: draft.orderType === 'PURCHASE_ORDER',
          onClick: () => void switchOrderType('PURCHASE_ORDER'),
        },
        {
          id: 'ord-register',
          label: 'Pending Orders',
          onClick: () => {
            if (options.onOpenRegister) {
              options.onOpenRegister();
            } else {
              void openPendingOrdersRegister(container, {
                companyId,
                companyName,
                fyKey,
                vault,
                passphraseOrCompanyKey: options.passphraseOrCompanyKey,
                skipCloudSync: options.skipCloudSync,
                role: options.role,
                userName: options.userName,
                referenceTodayIso,
                companyStateCode,
                f11Override: options.f11Override,
                onEscape: options.onEscape,
              });
            }
          },
        },
      ],
    },
  ];

  const renderScreen = (focusTarget?: string): void => {
    closeLookupDrawer();
    kbController?.destroy();
    shell?.destroy();

    const calc = getCurrentCalc();
    const mainHtml = renderOrderScreenHtml({
      draft,
      calc,
      activeRowIndex,
      partyBalanceLabel: getPartyBalanceSummary(),
      activeItemReservation,
      isAlteration: Boolean(existingRecord),
    });

    shell = renderAnkeShell({
      container,
      screenBadge: draft.orderType === 'SALES_ORDER' ? 'CTRL+F8 SALES ORDER' : 'CTRL+F9 PURCHASE ORDER',
      screenTitle: companyName,
      alterationBadge: Boolean(existingRecord),
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Order Book</span>`,
      topbarShortcuts: [
        {
          id: 'ord-date',
          label: 'Date',
          shortcut: 'F2',
          variant: 'topbar',
          onClick: () => container.querySelector<HTMLInputElement>('#anke-ord-date')?.focus(),
        },
        {
          id: 'ord-dup',
          label: 'Duplicate',
          shortcut: 'Alt+2',
          variant: 'topbar',
          onClick: () => void handleDuplicate(),
        },
        {
          id: 'ord-print',
          label: 'Print',
          shortcut: 'Ctrl+P',
          variant: 'topbar',
          onClick: () => {
            if (typeof window !== 'undefined' && typeof window.print === 'function') {
              window.print();
            }
          },
        },
      ],
      sidebarSections: buildSidebarSections(),
      mainHtml,
      footerLeftHtml:
        '<span>Enter: Next · Ctrl+A: Save · Alt+C: Create Master · Alt+2: Duplicate · Ctrl+F8/F9: Switch Order · Esc: Back</span>',
      footerSummaryHtml: `<span>Order Total: <strong class="anke-num">${escapeAnkeHtml(
        formatInrAmount(calc.grandTotal)
      )}</strong></span>`,
      footerActions: [
        {
          id: 'ord-back',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
        {
          id: 'ord-save',
          label: existingRecord ? 'Update Order (Ctrl+A)' : 'Save Order (Ctrl+A)',
          variant: 'primary',
          onClick: () => void handleSave(),
        },
      ],
    });

    const mainEl = shell.mainEl;
    if (mainEl) {
      mainEl.querySelectorAll<HTMLButtonElement>('[data-ord-switch-type]').forEach((btn) => {
        btn.addEventListener('click', () => {
          void switchOrderType(btn.dataset.ordSwitchType as AnkeOrderType);
        });
      });

      mainEl
        .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-ord-header]')
        .forEach((el) => {
          const field = el.dataset.ordHeader as keyof AnkeOrderDraft;
          if (field === 'partyLedgerName') {
            el.addEventListener('focus', () => openPartyLookup(el.value));
            el.addEventListener('input', () => {
              draft.partyLedgerName = el.value;
              if (!activeLookupHandle || activeLookupKind !== 'PARTY') {
                openPartyLookup(el.value);
              } else {
                activeLookupHandle.setQuery(el.value);
              }
            });
            return;
          }
          if (field === 'linkedQuotationNo') {
            el.addEventListener('focus', () => openQuotationLookup(el.value));
            el.addEventListener('input', () => {
              draft.linkedQuotationNo = el.value;
              if (!activeLookupHandle || activeLookupKind !== 'QUOTATION') {
                openQuotationLookup(el.value);
              } else {
                activeLookupHandle.setQuery(el.value);
              }
            });
            return;
          }

          el.addEventListener('change', () => {
            if (field === 'date') {
              const parsed = parseSmartDate(el.value, draft.date, fyKey);
              if (parsed) {
                draft.date = parsed;
                draft.expectedDeliveryDate = computeDefaultValidUntilIso(
                  parsed,
                  DEFAULT_ORDER_DELIVERY_DAYS
                );
                for (const ln of draft.lines) {
                  if (!ln.dueDate || ln.dueDate < parsed) {
                    ln.dueDate = draft.expectedDeliveryDate;
                  }
                }
                renderScreen('due');
              }
            } else if (field === 'expectedDeliveryDate') {
              const parsed = parseSmartDate(el.value, draft.expectedDeliveryDate, fyKey);
              if (parsed) {
                draft.expectedDeliveryDate = parsed;
                for (const ln of draft.lines) {
                  ln.dueDate = parsed;
                }
                renderScreen();
              }
            } else if (field === 'manualRoundOffOverride') {
              const trimmed = el.value.trim();
              if (!trimmed) {
                draft.manualRoundOffOverride = null;
              } else {
                const evalVal = evaluateMathInput(trimmed);
                draft.manualRoundOffOverride = evalVal !== null ? roundToPaise(evalVal) : null;
              }
              renderScreen();
            } else if (field === 'placeOfSupplyCode') {
              draft.placeOfSupplyCode = normalizeStateCode(el.value) || companyStateCode;
              renderScreen();
            } else {
              (draft as unknown as Record<string, unknown>)[field] = el.value;
            }
          });
        });

      mainEl
        .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-ord-field]')
        .forEach((el) => {
          const field = el.dataset.ordField as keyof AnkeOrderEntryLine;
          const rowIdx = Number(el.dataset.ordRow || 0);

          el.addEventListener('focus', () => {
            activeRowIndex = rowIdx;
            if (field === 'itemName') {
              openItemLookup(rowIdx, el.value);
            } else if (field === 'godownName') {
              openGodownLookup(rowIdx, el.value);
            } else if (activeLookupKind) {
              closeLookupDrawer();
            }
          });

          if (field === 'itemName') {
            el.addEventListener('input', () => {
              const line = draft.lines[rowIdx];
              if (line) line.itemName = el.value;
              if (!activeLookupHandle || activeLookupKind !== 'ITEM' || activeLookupRow !== rowIdx) {
                openItemLookup(rowIdx, el.value);
              } else {
                activeLookupHandle.setQuery(el.value);
              }
            });
            return;
          }

          if (field === 'godownName') {
            el.addEventListener('input', () => {
              const line = draft.lines[rowIdx];
              if (line) line.godownName = el.value;
              if (
                !activeLookupHandle ||
                activeLookupKind !== 'GODOWN' ||
                activeLookupRow !== rowIdx
              ) {
                openGodownLookup(rowIdx, el.value);
              } else {
                activeLookupHandle.setQuery(el.value);
              }
            });
            return;
          }

          el.addEventListener('change', () => {
            const line = draft.lines[rowIdx];
            if (!line) return;
            if (field === 'orderedQty' || field === 'rate' || field === 'discountPct') {
              const evalVal = evaluateMathInput(el.value);
              const numeric = evalVal !== null ? roundToPaise(evalVal) : Number(el.value) || 0;
              line[field] = Math.max(0, numeric);
              renderScreen();
            } else if (field === 'dueDate') {
              const parsed = parseSmartDate(el.value, line.dueDate || draft.expectedDeliveryDate, fyKey);
              if (parsed) line.dueDate = parsed;
            } else if (field === 'gstRate') {
              line.gstRate = normalizeGstRate(Number(el.value));
              renderScreen();
            } else if (field === 'unit') {
              line.unit = normalizeStockUnit(el.value);
            } else if (field === 'hsnSac') {
              line.hsnSac = el.value.trim();
            }
          });
        });

      mainEl.querySelector('[data-ord-action="add-row"]')?.addEventListener('click', () => {
        draft.lines.push(
          createEmptyOrderLine(draft.lines.length, { dueDate: draft.expectedDeliveryDate })
        );
        activeRowIndex = draft.lines.length - 1;
        renderScreen(`item-${activeRowIndex}`);
      });

      mainEl.querySelectorAll<HTMLButtonElement>('[data-ord-remove-row]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.ordRemoveRow || 0);
          if (draft.lines.length <= 1) {
            draft.lines[0] = createEmptyOrderLine(0, { dueDate: draft.expectedDeliveryDate });
          } else {
            draft.lines.splice(idx, 1);
          }
          activeRowIndex = Math.max(0, Math.min(activeRowIndex, draft.lines.length - 1));
          renderScreen();
        });
      });
    }

    kbController = attachUniversalAnkeKeyboard(container, {
      screenName:
        draft.orderType === 'SALES_ORDER'
          ? 'Ctrl+F8: Sales Order'
          : 'Ctrl+F9: Purchase Order',
      companyId,
      isLeftDrawerOpen: () => Boolean(activeLookupHandle),
      moveDrawerHighlight: (delta) => {
        if (!activeLookupHandle) return false;
        activeLookupHandle.moveHighlight(delta);
        return true;
      },
      selectDrawerHighlight: () => {
        if (!activeLookupHandle) return false;
        activeLookupHandle.selectActive();
        return true;
      },
      onSave: () => void handleSave(),
      onDuplicate: () => void handleDuplicate(),
      onDateShortcut: () => container.querySelector<HTMLInputElement>('#anke-ord-date')?.focus(),
      onCreateMaster: (activeEl) => {
        const lookup = activeEl?.getAttribute('data-anke-lookup');
        if (lookup === 'item') {
          const r = Number(activeEl?.getAttribute('data-ord-row') || activeRowIndex);
          void triggerQuickCreateStockItem(r);
        } else {
          void triggerQuickCreateLedger();
        }
      },
      onEscape: () => {
        if (activeLookupHandle) {
          closeLookupDrawer();
        } else {
          options.onEscape?.();
        }
      },
      onPrint: () => {
        if (typeof window !== 'undefined' && typeof window.print === 'function') {
          window.print();
        }
      },
      getCurrentIsoDate: () => draft.date,
      getFyStart: () => fyKey,
    });

    // Deterministic Rule 16 focus
    if (focusTarget === 'due') {
      container.querySelector<HTMLInputElement>('#anke-ord-due')?.focus();
    } else if (focusTarget?.startsWith('item-')) {
      const idx = Number(focusTarget.slice(5));
      container
        .querySelector<HTMLInputElement>(`[data-ord-field="itemName"][data-ord-row="${idx}"]`)
        ?.focus();
    } else if (focusTarget?.startsWith('qty-')) {
      const idx = Number(focusTarget.slice(4));
      container
        .querySelector<HTMLInputElement>(`[data-ord-field="orderedQty"][data-ord-row="${idx}"]`)
        ?.focus();
    } else {
      container.querySelector<HTMLInputElement>('#anke-ord-party')?.focus();
    }
  };

  renderScreen('party');

  return {
    getDraft: () => ({ ...draft, lines: draft.lines.map((l) => ({ ...l })) }),
    getCalculation: () => getCurrentCalc(),
    save: handleSave,
    destroy: () => {
      closeLookupDrawer();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}

// ============================================================================
// 10. Virtual-Scrolled Pending Sales & Purchase Orders Register (Rules 18, 62, 100)
// ============================================================================

export async function openPendingOrdersRegister(
  container: HTMLElement,
  options: OpenPendingOrdersRegisterOptions = {}
): Promise<AnkePendingOrdersRegisterHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey
  );

  let allOrders: AnkeOrderWithFulfillment[] = [];
  let filteredOrders: AnkeOrderWithFulfillment[] = [];
  let filter: AnkeOrderRegisterFilter = {
    searchQuery: '',
    statusFilter: options.initialFilter ?? 'ALL',
  };
  let filterDrawerOpen = false;
  let activeIndex = 0;

  let shell: AnkeShellHandles | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let vtableHandle: AnkeVirtualTableHandle<AnkeOrderWithFulfillment> | null = null;
  let shortcutCleanup: (() => void) | null = null;

  const reloadData = async (): Promise<void> => {
    const bundle = await loadOrdersForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    allOrders = bundle.orders;
    filteredOrders = filterOrdersForRegister(allOrders, filter);
    activeIndex =
      filteredOrders.length > 0 ? Math.max(0, Math.min(activeIndex, filteredOrders.length - 1)) : -1;
  };

  const getSelectedRow = (): AnkeOrderWithFulfillment | null =>
    activeIndex >= 0 && activeIndex < filteredOrders.length ? filteredOrders[activeIndex] : null;

  const openEditor = (order?: AnkePersistedOrderBookVoucher, orderType?: AnkeOrderType): void => {
    if (order && options.onOpenOrder) {
      options.onOpenOrder(order);
      return;
    }
    if (!order && options.onCreateNew) {
      options.onCreateNew(orderType || 'SALES_ORDER');
      return;
    }
    void openOrderScreen(container, {
      companyId,
      companyName,
      fyKey,
      orderType: order?.orderType || orderType || 'SALES_ORDER',
      orderId: order?.id,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      referenceTodayIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      onOpenRegister: () => void openPendingOrdersRegister(container, options),
      onEscape: () => void openPendingOrdersRegister(container, options),
    });
  };

  const triggerConversion = async (target: 'INVOICE' | 'CHALLAN'): Promise<void> => {
    const sel = getSelectedRow();
    if (!sel) return;
    const res = await convertPendingOrderToInvoiceOrChallan(companyId, sel.order.id, target, {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      referenceTodayIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      companyName,
      container: target === 'INVOICE' ? container : undefined,
      silentToast: options.silentToast,
      onInvoiceClose: () => void openPendingOrdersRegister(container, options),
    });
    if (!res.success) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(res.error || 'Could not convert pending order.', 'error');
      }
      return;
    }
    options.onConverted?.(res);
    if (target === 'CHALLAN') {
      await reloadData();
      renderRegister();
    }
  };

  // Matte Ivory inline modal for audited Pre-Close / Short-Close (zero window.prompt/confirm)
  const openPreCloseDialog = (): void => {
    const sel = getSelectedRow();
    if (!sel || sel.totalPendingQty <= 0 || typeof document === 'undefined') return;

    const backdrop = document.createElement('div');
    backdrop.className = 'anke-ord-modal-backdrop';
    backdrop.innerHTML = `
      <div class="anke-ord-modal" role="dialog" aria-modal="true" aria-label="Pre-Close Backorder">
        <h3 class="anke-ord-modal-title">Pre-Close / Short-Close Backorder</h3>
        <div class="anke-ord-meta">
          <strong>${escapeAnkeHtml(sel.order.voucherNo)}</strong>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(sel.order.partyLedgerName)}</span>
          <span aria-hidden="true">·</span>
          <span>Remaining Pending Qty: <strong>${sel.totalPendingQty}</strong></span>
        </div>
        <div class="anke-qt-field">
          <label class="anke-qt-label" for="anke-ord-preclose-reason">Audit Reason (logged in edit_log.anke)</label>
          <input
            id="anke-ord-preclose-reason"
            type="text"
            class="anke-qt-input"
            value="Short-closed remaining backorder on party confirmation"
            placeholder="Enter reason for pre-closing..."
          />
        </div>
        <div class="anke-ord-modal-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-preclose-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-preclose-confirm="1">Confirm Pre-Close</button>
        </div>
      </div>
    `;

    const close = (): void => {
      backdrop.remove();
    };

    backdrop.querySelector('[data-preclose-cancel="1"]')?.addEventListener('click', close);
    backdrop.querySelector('[data-preclose-confirm="1"]')?.addEventListener('click', () => {
      const reasonInput = backdrop.querySelector<HTMLInputElement>('#anke-ord-preclose-reason');
      const reason = reasonInput?.value.trim() || '';
      void (async () => {
        const res = await preCloseOrderBackorder(
          companyId,
          sel.order.id,
          { reason },
          {
            vault,
            fyKey,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
            role: options.role,
            userName: options.userName,
            referenceTodayIso,
            silentToast: options.silentToast,
          }
        );
        if (!res.success) {
          if (!options.silentToast) showToast(res.error || 'Pre-close failed.', 'error');
          return;
        }
        close();
        await reloadData();
        renderRegister();
      })();
    });

    backdrop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    });

    document.body.appendChild(backdrop);
    backdrop.querySelector<HTMLInputElement>('#anke-ord-preclose-reason')?.focus();
  };

  const triggerCsvExport = (): void => {
    const csv = exportOrdersRegisterToCsv(filteredOrders);
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Anke_Pending_Orders_${fyKey}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      } catch {
        // Ignore in headless environment
      }
    }
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Exported ${filteredOrders.length} orders to CSV.`, 'success');
    }
  };

  const renderFilterDrawerContent = (): void => {
    if (!shell?.leftDrawerBodyEl) return;
    const summary = computeOrderRegisterSummary(allOrders);
    const items: readonly { code: AnkeOrderRegisterFilterKey; label: string; count: number }[] = [
      { code: 'ALL', label: 'All Orders', count: summary.totalOrders },
      { code: 'SALES_ORDERS', label: 'Sales Orders', count: summary.salesOrdersCount },
      { code: 'PURCHASE_ORDERS', label: 'Purchase Orders', count: summary.purchaseOrdersCount },
      { code: 'PENDING_BACKORDER', label: 'Pending / Backorder', count: summary.pendingBackorderCount },
      { code: 'OVERDUE_DELIVERY', label: 'Overdue Delivery', count: summary.overdueDeliveryCount },
      { code: 'FULFILLED_PRECLOSED', label: 'Fulfilled / Pre-Closed', count: summary.fulfilledPreClosedCount },
    ];

    shell.leftDrawerBodyEl.innerHTML = `
      <div class="anke-qt-filter-drawer">
        <div class="anke-qt-field">
          <label class="anke-qt-label" for="anke-ord-reg-search">Fuzzy Search</label>
          <input
            id="anke-ord-reg-search"
            type="text"
            class="anke-qt-input"
            value="${escapeAnkeHtml(filter.searchQuery)}"
            placeholder="Order No., Party, Item, Godown..."
            autocomplete="off"
          />
        </div>
        <div class="anke-qt-field">
          <span class="anke-qt-label">Order Status &amp; Type</span>
          <div class="anke-qt-filter-list">
            ${items
              .map(
                (opt) => `
                  <button
                    type="button"
                    class="anke-qt-filter-btn ${filter.statusFilter === opt.code ? 'is-active' : ''}"
                    data-ord-filter="${opt.code}"
                  >
                    <span>${escapeAnkeHtml(opt.label)}</span>
                    <span class="anke-qt-filter-count">${opt.count}</span>
                  </button>
                `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    const searchEl = shell.leftDrawerBodyEl.querySelector<HTMLInputElement>('#anke-ord-reg-search');
    searchEl?.addEventListener('input', () => {
      filter.searchQuery = searchEl.value;
      filteredOrders = filterOrdersForRegister(allOrders, filter);
      activeIndex = filteredOrders.length > 0 ? 0 : -1;
      vtableHandle?.setItems(filteredOrders, true);
    });

    shell.leftDrawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-ord-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filter.statusFilter = btn.dataset.ordFilter as AnkeOrderRegisterFilterKey;
        filteredOrders = filterOrdersForRegister(allOrders, filter);
        activeIndex = filteredOrders.length > 0 ? 0 : -1;
        renderRegister();
      });
    });

    searchEl?.focus();
  };

  const renderRegister = (): void => {
    vtableHandle?.destroy();
    kbController?.destroy();
    shell?.destroy();

    const summary = computeOrderRegisterSummary(allOrders);
    const mainHtml = renderPendingOrdersRegisterHtml({
      summary,
      filter,
      visibleCount: filteredOrders.length,
      selectedRow: getSelectedRow(),
    });

    shell = renderAnkeShell({
      container,
      screenBadge: 'PENDING ORDERS REGISTER',
      screenTitle: companyName,
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Order Book &amp; Backorders</span>`,
      topbarShortcuts: [
        {
          id: 'ord-reg-filter',
          label: 'Filters',
          shortcut: 'Ctrl+F',
          variant: 'topbar',
          onClick: () => {
            filterDrawerOpen = !filterDrawerOpen;
            shell?.setLeftDrawerOpen(filterDrawerOpen);
            if (filterDrawerOpen) renderFilterDrawerContent();
          },
        },
        {
          id: 'ord-reg-so',
          label: 'Sales Order',
          shortcut: 'Ctrl+F8',
          variant: 'topbar',
          onClick: () => openEditor(undefined, 'SALES_ORDER'),
        },
        {
          id: 'ord-reg-po',
          label: 'Purchase Order',
          shortcut: 'Ctrl+F9',
          variant: 'topbar',
          onClick: () => openEditor(undefined, 'PURCHASE_ORDER'),
        },
      ],
      sidebarSections: [
        {
          title: 'Order Register Views',
          items: [
            {
              id: 'or-all',
              label: 'All Orders',
              active: filter.statusFilter === 'ALL',
              onClick: () => {
                filter.statusFilter = 'ALL';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
            {
              id: 'or-so',
              label: 'Sales Orders',
              active: filter.statusFilter === 'SALES_ORDERS',
              onClick: () => {
                filter.statusFilter = 'SALES_ORDERS';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
            {
              id: 'or-po',
              label: 'Purchase Orders',
              active: filter.statusFilter === 'PURCHASE_ORDERS',
              onClick: () => {
                filter.statusFilter = 'PURCHASE_ORDERS';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
            {
              id: 'or-pend',
              label: 'Pending / Backorder',
              active: filter.statusFilter === 'PENDING_BACKORDER',
              onClick: () => {
                filter.statusFilter = 'PENDING_BACKORDER';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
            {
              id: 'or-over',
              label: 'Overdue Delivery',
              active: filter.statusFilter === 'OVERDUE_DELIVERY',
              onClick: () => {
                filter.statusFilter = 'OVERDUE_DELIVERY';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
            {
              id: 'or-done',
              label: 'Fulfilled / Pre-Closed',
              active: filter.statusFilter === 'FULFILLED_PRECLOSED',
              onClick: () => {
                filter.statusFilter = 'FULFILLED_PRECLOSED';
                filteredOrders = filterOrdersForRegister(allOrders, filter);
                renderRegister();
              },
            },
          ],
        },
      ],
      leftDrawer: {
        open: filterDrawerOpen,
        title: 'Pending Orders Filter',
        subtitle: 'Fuzzy search & delivery status',
        onCloseClick: () => {
          filterDrawerOpen = false;
          shell?.setLeftDrawerOpen(false);
        },
      },
      mainHtml,
      footerLeftHtml:
        '<span>↑/↓: Navigate · Enter: Open · Ctrl+F8: Sales Order · Ctrl+F9: Purchase Order · Ctrl+F: Filters · Esc: Back</span>',
      footerSummaryHtml: `<span>Open Backorders: <strong class="anke-num">${summary.pendingBackorderCount}</strong></span>`,
      footerActions: [
        {
          id: 'ord-reg-back',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
      ],
    });

    if (filterDrawerOpen) {
      renderFilterDrawerContent();
    }

    const vtableHost = shell.mainEl?.querySelector<HTMLElement>('[data-ord-vtable-host="1"]');
    if (vtableHost) {
      const columns: AnkeVirtualColumn<AnkeOrderWithFulfillment>[] = [
        {
          key: 'date',
          label: 'Order Date',
          renderCell: (r) => escapeAnkeHtml(formatDisplayDate(r.order.date)),
        },
        {
          key: 'voucherNo',
          label: 'Order No.',
          renderCell: (r) => `<strong>${escapeAnkeHtml(r.order.voucherNo)}</strong>`,
        },
        {
          key: 'orderType',
          label: 'Type',
          renderCell: (r) =>
            escapeAnkeHtml(r.order.orderType === 'SALES_ORDER' ? 'Sales Order' : 'Purchase Order'),
        },
        {
          key: 'partyLedgerName',
          label: 'Party A/c Name',
          renderCell: (r) => escapeAnkeHtml(r.order.partyLedgerName),
        },
        {
          key: 'dueDate',
          label: 'Due On',
          renderCell: (r) => escapeAnkeHtml(formatDisplayDate(r.earliestPendingDueDate)),
        },
        {
          key: 'pendingQty',
          label: 'Pending / Ordered',
          align: 'right',
          numeric: true,
          renderCell: (r) =>
            `${escapeAnkeHtml(r.totalPendingQty)} / ${escapeAnkeHtml(r.totalOrderedQty)}`,
        },
        {
          key: 'pendingValue',
          label: 'Pending Val (₹)',
          align: 'right',
          numeric: true,
          renderCell: (r) => escapeAnkeHtml(formatInrAmount(r.pendingValue)),
        },
        {
          key: 'status',
          label: 'Delivery Status',
          renderCell: (r) => {
            const cls =
              r.effectiveStatus === 'OVERDUE'
                ? 'is-overdue'
                : r.effectiveStatus === 'PARTIAL'
                ? 'is-partial'
                : r.effectiveStatus === 'FULFILLED' || r.effectiveStatus === 'PRE_CLOSED'
                ? 'is-fulfilled'
                : 'is-pending';
            return `<span class="anke-ord-status-text ${cls}">${escapeAnkeHtml(r.statusLabel)}</span>`;
          },
        },
      ];

      vtableHandle = createVirtualScrollTable<AnkeOrderWithFulfillment>(vtableHost, {
        items: filteredOrders,
        columns,
        rowHeight: 38,
        viewportHeight: 420,
        initialActiveIndex: Math.max(0, activeIndex),
        ariaLabel: 'Anke Cloud OS Pending Orders Register',
        emptyTitle: 'No Orders Found',
        emptySubtitle:
          'Press Ctrl+F8 to record a Sales Order or Ctrl+F9 to record a Purchase Order with live stock reservation.',
        emptyActionLabel: '+ Create Sales Order (Ctrl+F8)',
        onEmptyAction: () => openEditor(undefined, 'SALES_ORDER'),
        onActiveIndexChange: (idx) => {
          activeIndex = idx;
        },
        onSelectRow: (item) => openEditor(item.order),
        onAlterRow: (item) => openEditor(item.order),
        onEscape: () => options.onEscape?.(),
      });
    }

    const mainEl = shell.mainEl;
    mainEl?.querySelector('[data-ord-reg-action="toggle-filters"]')?.addEventListener('click', () => {
      filterDrawerOpen = !filterDrawerOpen;
      shell?.setLeftDrawerOpen(filterDrawerOpen);
      if (filterDrawerOpen) renderFilterDrawerContent();
    });
    mainEl?.querySelector('[data-ord-reg-action="export-csv"]')?.addEventListener('click', triggerCsvExport);
    mainEl?.querySelector('[data-ord-reg-action="new-sales-order"]')?.addEventListener('click', () => {
      openEditor(undefined, 'SALES_ORDER');
    });
    mainEl?.querySelector('[data-ord-reg-action="new-purchase-order"]')?.addEventListener('click', () => {
      openEditor(undefined, 'PURCHASE_ORDER');
    });
    mainEl?.querySelector('[data-ord-reg-action="open-selected"]')?.addEventListener('click', () => {
      const sel = getSelectedRow();
      if (sel) openEditor(sel.order);
    });
    mainEl?.querySelector('[data-ord-reg-action="convert-challan"]')?.addEventListener('click', () => {
      void triggerConversion('CHALLAN');
    });
    mainEl?.querySelector('[data-ord-reg-action="convert-invoice"]')?.addEventListener('click', () => {
      void triggerConversion('INVOICE');
    });
    mainEl?.querySelector('[data-ord-reg-action="pre-close"]')?.addEventListener('click', openPreCloseDialog);

    kbController = attachUniversalAnkeKeyboard(container, {
      screenName: 'Pending Sales & Purchase Orders Register',
      companyId,
      onFilter: () => {
        filterDrawerOpen = !filterDrawerOpen;
        shell?.setLeftDrawerOpen(filterDrawerOpen);
        if (filterDrawerOpen) renderFilterDrawerContent();
      },
      onCreateMaster: () => openEditor(undefined, 'SALES_ORDER'),
      onEscape: () => {
        if (filterDrawerOpen) {
          filterDrawerOpen = false;
          shell?.setLeftDrawerOpen(false);
        } else {
          options.onEscape?.();
        }
      },
    });
  };

  shortcutCleanup = registerOrderVoucherGlobalShortcuts({
    onOpenSalesOrder: () => openEditor(undefined, 'SALES_ORDER'),
    onOpenPurchaseOrder: () => openEditor(undefined, 'PURCHASE_ORDER'),
  });

  await reloadData();
  renderRegister();

  return {
    refresh: async () => {
      await reloadData();
      renderRegister();
    },
    setFilter: (partial) => {
      filter = { ...filter, ...partial };
      filteredOrders = filterOrdersForRegister(allOrders, filter);
      activeIndex = filteredOrders.length > 0 ? 0 : -1;
      renderRegister();
    },
    getFilteredOrders: () => [...filteredOrders],
    destroy: () => {
      shortcutCleanup?.();
      vtableHandle?.destroy();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}
