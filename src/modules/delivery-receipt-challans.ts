/**
 * ANKE CLOUD OS — ALT+F8: DELIVERY NOTE, ALT+F9: RECEIPT NOTE, REJECTION IN/OUT
 * & PENDING CHALLANS (SALES/PURCHASE BILLS PENDING) TO INVOICE ENGINE
 * Enforces Rules 1, 2, 3, 5, 8, 12, 13, 14, 15, 16, 17, 18, 19, 21, 23, 24, 25,
 * 26, 28, 32, 33, 39, 40, 41, 46, 47, 62, 65, 66, 67, 88, 91, 92, 97, 99, and 100.
 *
 * Capabilities:
 * 1. Global Shortcuts (`registerChallanVoucherGlobalShortcuts`):
 *    - `Alt+F8` -> Delivery Note (Sales Dispatch Challan)
 *    - `Alt+F9` -> Receipt Note (Goods Receipt Note / Purchase Challan)
 *    - Plus inline mode switchers for `Rejection In` (customer challan return)
 *      and `Rejection Out` (vendor challan return).
 * 2. Full-Width Single-Entry Challan & Rejection Screen (`openChallanOrRejectionScreen`):
 *    - 60-30-10 Matte Ivory UI (`#FDFBF7`, `#333333`, `#800000`, `#D4AF37` Gold focus ring)
 *      using `renderAnkeShell`, `attachUniversalAnkeKeyboard`, and Left-Overlay fuzzy drawers
 *      (Rule 100) for Party A/c Name, Pending Sales/Purchase Orders, Original Challan No.,
 *      Stock Items, and Godown.
 *    - Captures Challan No. (Rule 28 automatic numbering), Challan Date (Rule 32 Lock Date),
 *      Transporter Name, Vehicle No., LR / Bilty No., Place of Supply, and line items
 *      (Item, HSN/SAC, Godown, Batch No., Qty, Unit, Rate, Disc %, GST %, Taxable Value).
 *    - Persists encrypted in `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` with
 *      `impactMode: "CHALLAN_STOCK_ONLY"`, `affectsAccounts: false`, `affectsStock: true`,
 *      and `entries: []` so Godown/Batch stock & linked Order `fulfilledQty` update immediately
 *      while Party financial ledger balances remain untouched until billed.
 * 3. Pending Challans Register (`Sales/Purchase Bills Pending`) & 1-Click Consolidation
 *    (`openPendingChallansRegister`):
 *    - Tracks exact net pending billable quantity per challan line
 *      (`challanQty - rejectedQty - billedQty`, `0.01` precision).
 *    - Virtual-scrolled register (`createVirtualScrollTable`) with Left-Overlay filter drawer
 *      (`All Challans`, `Delivery Notes — Sales Bills Pending`, `Receipt Notes — Purchase Bills Pending`,
 *      `Rejection In/Out`, `Fully Billed`) and `Space` multi-row selection to consolidate one or
 *      multiple pending challans for the same party into `openSalesOrPurchaseInvoiceScreen` (`F8`/`F9`),
 *      marking source challans as `BILLED` and logging the audit trail in `edit_log.anke`.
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
  AnkeVoucherTypeCode,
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
} from './godown-and-stock-journal';
import {
  AnkeOrderWithFulfillment,
  loadOrdersForFy,
} from './sales-purchase-orders';
import { formatDisplayDate } from './quotations-and-estimates';
import {
  ALLOWED_SALES_GST_RATES,
  ALLOWED_STOCK_UNITS,
  SalesGstRate,
  StockUnitUqc,
  normalizeGstRate,
  normalizeStateCode,
  normalizeStockUnit,
} from '../utils/sales-voucher';

// ============================================================================
// 1. Constants & Types (Rules 12, 13, 18, 28, 32, 33, 40, 46, 47, 62, 100)
// ============================================================================

export type AnkeChallanDocType =
  | 'DELIVERY_NOTE'
  | 'RECEIPT_NOTE'
  | 'REJECTION_IN'
  | 'REJECTION_OUT';

export type AnkeChallanImpactMode = 'CHALLAN_STOCK_ONLY';
export type AnkeChallanTaxRegime = 'GST_INTRA' | 'GST_INTER' | 'EXEMPT_NO_TAX';
export type AnkeChallanLifecycleStatus =
  | 'UNBILLED'
  | 'PARTIAL'
  | 'BILLED'
  | 'FULLY_REJECTED'
  | 'REJECTION_RECORD'
  | 'CANCELLED';

export type AnkeChallanRegisterFilterKey =
  | 'ALL'
  | 'DELIVERY_PENDING'
  | 'RECEIPT_PENDING'
  | 'REJECTIONS'
  | 'FULLY_BILLED';

export interface AnkeChallanEntryLine {
  id: string;
  itemId: string;
  itemName: string;
  hsnSac: string;
  godownId: string;
  godownName: string;
  batchNo: string;
  enableQuantity: boolean;
  enableGst: boolean;
  qty: number;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
  sourceOrderLineId?: string;
  originalChallanLineId?: string;
}

export interface AnkeCalculatedChallanLine extends AnkeChallanEntryLine {
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export interface AnkeChallanCalculationResult {
  docType: AnkeChallanDocType;
  taxRegime: AnkeChallanTaxRegime;
  isInterState: boolean;
  lines: AnkeCalculatedChallanLine[];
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

export interface AnkeChallanDraft {
  id?: string;
  docType: AnkeChallanDocType;
  voucherNo: string;
  seriesId?: string;
  date: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  sourceOrderId: string;
  sourceOrderNo: string;
  originalChallanId: string;
  originalChallanNo: string;
  transporterName: string;
  vehicleNo: string;
  lrBiltyNo: string;
  rejectionReason: string;
  manualRoundOffOverride: number | null;
  narration: string;
  lines: AnkeChallanEntryLine[];
}

export interface AnkePersistedChallanOrRejectionVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeChallanDocType;
  type: AnkeChallanDocType;
  docType: AnkeChallanDocType;
  documentTitle: 'DELIVERY NOTE' | 'RECEIPT NOTE' | 'REJECTION IN' | 'REJECTION OUT';
  impactMode: AnkeChallanImpactMode;
  affectsAccounts: false;
  affectsStock: true;
  isOptional: false;
  voucherStatusTag: 'REGULAR';
  status: 'active';
  seriesId?: string;
  date: string;
  fyKey: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  sourceOrderId?: string;
  sourceOrderNo?: string;
  orderChallanRef?: string;
  originalChallanId?: string;
  originalChallanNo?: string;
  transporterName?: string;
  vehicleNo?: string;
  lrBiltyNo?: string;
  rejectionReason?: string;
  taxRegime: AnkeChallanTaxRegime;
  isInterState: boolean;
  challanStatus: AnkeChallanLifecycleStatus;
  billedInvoiceIds?: string[];
  billedInvoiceNos?: string[];
  billedAt?: string;
  billedBy?: string;
  lines: AnkeCalculatedChallanLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  totalAmount: number;
  narration: string;
  entries: [];
  createdBy: string;
  createdRole: AnkeUserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeChallanLinePendingStatus {
  lineId: string;
  itemId: string;
  itemName: string;
  hsnSac: string;
  godownId: string;
  godownName: string;
  batchNo: string;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
  sourceOrderLineId?: string;
  challanQty: number;
  rejectedQty: number;
  billedQty: number;
  pendingBillableQty: number;
  pendingTaxableValue: number;
}

export interface AnkeChallanWithPendingStatus {
  challan: AnkePersistedChallanOrRejectionVoucher;
  lines: AnkeChallanLinePendingStatus[];
  totalChallanQty: number;
  totalRejectedQty: number;
  totalBilledQty: number;
  totalPendingBillableQty: number;
  pendingBillableValue: number;
  effectiveStatus: AnkeChallanLifecycleStatus;
  statusLabel: string;
  linkedRejectionNos: string[];
  linkedInvoiceNos: string[];
  isBillableChallan: boolean;
}

export interface AnkeChallanRegisterSummary {
  totalCount: number;
  deliveryPendingCount: number;
  receiptPendingCount: number;
  rejectionsCount: number;
  fullyBilledCount: number;
  salesBillsPendingValue: number;
  purchaseBillsPendingValue: number;
}

export interface AnkeChallanRegisterFilter {
  statusFilter: AnkeChallanRegisterFilterKey;
  searchQuery: string;
}

export interface AnkeChallanVaultOptions {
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
}

export interface SaveChallanResult {
  success: boolean;
  challan?: AnkePersistedChallanOrRejectionVoucher;
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface ConsolidateChallansOptions extends AnkeChallanVaultOptions {
  fyKey?: string;
  targetDateIso?: string;
  container?: HTMLElement;
  companyName?: string;
  persistInvoiceDirectly?: boolean;
  /** Optional per-challan, per-line custom qty map: `{ [challanId]: { [lineId]: qty } }` */
  customLineQuantities?: Record<string, Record<string, number>>;
  onInvoiceSaved?: (invoice: AnkePersistedInvoiceVoucher) => void;
  onInvoiceClose?: () => void;
}

export interface ConsolidateChallansResult {
  success: boolean;
  targetType?: AnkeInvoiceVoucherType;
  targetVoucherId?: string;
  targetVoucherNo?: string;
  prefilledInvoiceDraft?: Partial<AnkeInvoiceDraft>;
  createdInvoice?: AnkePersistedInvoiceVoucher;
  invoiceScreenHandle?: AnkeSalesOrPurchaseInvoiceScreenHandle;
  billedChallanIds?: string[];
  error?: string;
}

export interface OpenChallanScreenOptions extends AnkeChallanVaultOptions {
  companyId?: string;
  companyName?: string;
  docType?: AnkeChallanDocType;
  challanId?: string;
  initialDraft?: Partial<AnkeChallanDraft>;
  fyKey?: string;
  onSaved?: (challan: AnkePersistedChallanOrRejectionVoucher) => void;
  onOpenRegister?: () => void;
  onClose?: () => void;
}

export interface AnkeChallanScreenHandle {
  getDraft: () => AnkeChallanDraft;
  getCalculation: () => AnkeChallanCalculationResult;
  save: () => Promise<SaveChallanResult>;
  switchDocType: (nextType: AnkeChallanDocType) => Promise<void>;
  duplicateCurrent: () => Promise<void>;
  destroy: () => void;
}

export interface OpenPendingChallansRegisterOptions extends AnkeChallanVaultOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  initialFilter?: Partial<AnkeChallanRegisterFilter>;
  onOpenChallan?: (docType: AnkeChallanDocType, challanId?: string) => void;
  onInvoiceCreated?: (invoice: AnkePersistedInvoiceVoucher, challanIds: string[]) => void;
  onClose?: () => void;
}

export interface AnkePendingChallansRegisterHandle {
  refresh: () => Promise<void>;
  setFilter: (next: Partial<AnkeChallanRegisterFilter>) => void;
  getVisibleRows: () => AnkeChallanWithPendingStatus[];
  getSelectedChallanIds: () => string[];
  toggleSelectChallan: (challanId: string) => void;
  consolidateSelected: (opts?: ConsolidateChallansOptions) => Promise<ConsolidateChallansResult>;
  destroy: () => void;
}

export interface ChallanGlobalShortcutOptions {
  onOpenDeliveryNote: () => void;
  onOpenReceiptNote: () => void;
  onOpenRejectionIn?: () => void;
  onOpenRejectionOut?: () => void;
  target?: Window | Document | HTMLElement;
}

// ============================================================================
// 2. Global Shortcuts (`Alt+F8` Delivery Note / `Alt+F9` Receipt Note)
// ============================================================================

export function registerChallanVoucherGlobalShortcuts(
  options: ChallanGlobalShortcutOptions
): () => void {
  const target = options.target ?? (typeof window !== 'undefined' ? window : null);
  if (!target) return () => {};

  const handler = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (e.key === 'F8') {
        e.preventDefault();
        options.onOpenDeliveryNote();
      } else if (e.key === 'F9') {
        e.preventDefault();
        options.onOpenReceiptNote();
      }
    }
  };

  target.addEventListener('keydown', handler);
  return () => target.removeEventListener('keydown', handler);
}

// ============================================================================
// 3. Pure Helpers, Draft Factory & Exact 0.01 Tax Calculation (Rules 12, 13, 39)
// ============================================================================

function generateUid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

export function isRejectionDocType(docType: AnkeChallanDocType): boolean {
  return docType === 'REJECTION_IN' || docType === 'REJECTION_OUT';
}

export function isSalesSideDocType(docType: AnkeChallanDocType): boolean {
  return docType === 'DELIVERY_NOTE' || docType === 'REJECTION_IN';
}

export function isInwardStockDocType(docType: AnkeChallanDocType): boolean {
  return docType === 'RECEIPT_NOTE' || docType === 'REJECTION_IN';
}

export function mapDocTypeToNumberingCode(docType: AnkeChallanDocType): AnkeVoucherTypeCode {
  switch (docType) {
    case 'DELIVERY_NOTE':
      return 'DELIVERY_CHALLAN';
    case 'RECEIPT_NOTE':
      return 'RECEIPT_NOTE';
    case 'REJECTION_IN':
      return 'REJECTION_IN';
    case 'REJECTION_OUT':
      return 'REJECTION_OUT';
  }
}

export function getChallanDocumentTitle(
  docType: AnkeChallanDocType
): 'DELIVERY NOTE' | 'RECEIPT NOTE' | 'REJECTION IN' | 'REJECTION OUT' {
  switch (docType) {
    case 'DELIVERY_NOTE':
      return 'DELIVERY NOTE';
    case 'RECEIPT_NOTE':
      return 'RECEIPT NOTE';
    case 'REJECTION_IN':
      return 'REJECTION IN';
    case 'REJECTION_OUT':
      return 'REJECTION OUT';
  }
}

export function getChallanScreenHeading(docType: AnkeChallanDocType): string {
  switch (docType) {
    case 'DELIVERY_NOTE':
      return 'Alt+F8: Delivery Note (Sales Challan)';
    case 'RECEIPT_NOTE':
      return 'Alt+F9: Receipt Note (Goods Receipt)';
    case 'REJECTION_IN':
      return 'Rejection In (Customer Challan Return)';
    case 'REJECTION_OUT':
      return 'Rejection Out (Vendor Challan Return)';
  }
}

export function createEmptyChallanLine(
  overrides: Partial<AnkeChallanEntryLine> = {}
): AnkeChallanEntryLine {
  return {
    id: overrides.id || generateUid('CLN'),
    itemId: overrides.itemId || '',
    itemName: overrides.itemName || '',
    hsnSac: overrides.hsnSac || '',
    godownId: overrides.godownId || DEFAULT_MAIN_GODOWN_ID,
    godownName: overrides.godownName || DEFAULT_MAIN_GODOWN_NAME,
    batchNo: overrides.batchNo || '',
    enableQuantity: overrides.enableQuantity !== false,
    enableGst: overrides.enableGst !== false,
    qty: overrides.qty ?? 1,
    unit: normalizeStockUnit(overrides.unit || 'NOS'),
    rate: overrides.rate ?? 0,
    discountPct: overrides.discountPct ?? 0,
    gstRate: normalizeGstRate(overrides.gstRate ?? 18),
    sourceOrderLineId: overrides.sourceOrderLineId,
    originalChallanLineId: overrides.originalChallanLineId,
  };
}

export function createInitialChallanDraft(
  docType: AnkeChallanDocType = 'DELIVERY_NOTE',
  dateIso?: string,
  voucherNo = '',
  options: {
    placeOfSupplyCode?: string;
    seriesId?: string;
    defaultGodownId?: string;
    defaultGodownName?: string;
  } = {}
): AnkeChallanDraft {
  const safeDate = normalizeIsoDateStrict(dateIso || '') || getLocalTodayIso();
  return {
    docType,
    voucherNo,
    seriesId: options.seriesId,
    date: safeDate,
    partyLedgerId: '',
    partyLedgerName: '',
    partyGstin: '',
    placeOfSupplyCode: normalizeStateCode(options.placeOfSupplyCode || '24') || '24',
    sourceOrderId: '',
    sourceOrderNo: '',
    originalChallanId: '',
    originalChallanNo: '',
    transporterName: '',
    vehicleNo: '',
    lrBiltyNo: '',
    rejectionReason: '',
    manualRoundOffOverride: null,
    narration: '',
    lines: [
      createEmptyChallanLine({
        godownId: options.defaultGodownId || DEFAULT_MAIN_GODOWN_ID,
        godownName: options.defaultGodownName || DEFAULT_MAIN_GODOWN_NAME,
      }),
    ],
  };
}

export function duplicateChallanDraft(
  source: AnkeChallanDraft,
  nextVoucherNo: string,
  nextDateIso?: string
): AnkeChallanDraft {
  const safeDate = normalizeIsoDateStrict(nextDateIso || '') || source.date || getLocalTodayIso();
  return {
    ...source,
    id: undefined,
    voucherNo: nextVoucherNo,
    date: safeDate,
    lines: source.lines.map((ln) => ({
      ...ln,
      id: generateUid('CLN'),
    })),
  };
}

export function calculateChallanTotals(
  draft: AnkeChallanDraft,
  options: {
    companyStateCode?: string;
    f11?: Partial<AnkeF11FeatureConfig>;
  } = {}
): AnkeChallanCalculationResult {
  const f11: AnkeF11FeatureConfig = {
    ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
    ...(options.f11 ?? {}),
  };
  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);
  const posCode = normalizeStateCode(draft.placeOfSupplyCode) || companyStateCode;
  const isInterState = Boolean(companyStateCode && posCode && companyStateCode !== posCode);
  const gstEnabled =
    f11.enableGST !== false &&
    f11.gstRegistrationType !== 'Composition' &&
    f11.gstRegistrationType !== 'Unregistered';

  const taxRegime: AnkeChallanTaxRegime = !gstEnabled
    ? 'EXEMPT_NO_TAX'
    : isInterState
    ? 'GST_INTER'
    : 'GST_INTRA';

  let taxableSubtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const calculatedLines: AnkeCalculatedChallanLine[] = [];

  for (const rawLine of draft.lines || []) {
    const qty =
      rawLine.enableQuantity === false
        ? 1
        : Math.max(0, roundToPaise(Number(rawLine.qty) || 0));
    const rate = Math.max(0, roundToPaise(Number(rawLine.rate) || 0));
    const discountPct = Math.max(
      0,
      Math.min(100, roundToPaise(Number(rawLine.discountPct) || 0))
    );
    const gstRate = normalizeGstRate(rawLine.gstRate);

    const grossAmount = roundToPaise(qty * rate);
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
      batchNo: String(rawLine.batchNo || '').trim(),
      qty,
      unit: normalizeStockUnit(rawLine.unit),
      rate,
      discountPct,
      gstRate,
      grossAmount,
      discountAmount,
      taxableValue,
      cgstAmount,
      sgstAmount,
      igstAmount,
      taxAmount,
      lineTotal,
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
    docType: draft.docType,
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
// 4. Challan Normalization & Pending Billable Quantity Calculator (`0.01` Precision)
// ============================================================================

export function isChallanOrRejectionRecord(
  voucher: AnkeVoucherRecord | Record<string, unknown> | null | undefined
): boolean {
  if (!voucher || typeof voucher !== 'object') return false;
  const raw = voucher as Record<string, unknown>;
  const vt = String(raw.voucherType || raw.type || raw.docType || '').toUpperCase();
  return (
    vt === 'DELIVERY_NOTE' ||
    vt === 'DELIVERY_CHALLAN' ||
    vt === 'RECEIPT_NOTE' ||
    vt === 'REJECTION_IN' ||
    vt === 'REJECTION_OUT'
  );
}

export function normalizeChallanDocType(rawType: unknown): AnkeChallanDocType {
  const vt = String(rawType || '').toUpperCase();
  if (vt === 'RECEIPT_NOTE' || vt === 'GRN') return 'RECEIPT_NOTE';
  if (vt === 'REJECTION_IN' || vt === 'REJ_IN') return 'REJECTION_IN';
  if (vt === 'REJECTION_OUT' || vt === 'REJ_OUT') return 'REJECTION_OUT';
  return 'DELIVERY_NOTE';
}

export function normalizePersistedChallanRecord(
  rawVoucher: AnkeVoucherRecord | Record<string, unknown>
): AnkePersistedChallanOrRejectionVoucher {
  const raw = rawVoucher as Record<string, unknown>;
  const docType = normalizeChallanDocType(raw.docType || raw.voucherType || raw.type);
  const date = normalizeIsoDateStrict(String(raw.date || '')) || getLocalTodayIso();

  const rawLines = Array.isArray(raw.lines)
    ? (raw.lines as Record<string, unknown>[])
    : Array.isArray(raw.items)
    ? (raw.items as Record<string, unknown>[])
    : [];

  const lines: AnkeCalculatedChallanLine[] = rawLines.map((ln, idx) => {
    const qty = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
    const rate = Math.max(0, roundToPaise(Number(ln.rate ?? 0) || 0));
    const discountPct = Math.max(0, Math.min(100, roundToPaise(Number(ln.discountPct ?? 0) || 0)));
    const grossAmount = roundToPaise(Number(ln.grossAmount ?? qty * rate) || qty * rate);
    const discountAmount = roundToPaise(
      Number(ln.discountAmount ?? (grossAmount * discountPct) / 100) || 0
    );
    const taxableValue = roundToPaise(
      Number(ln.taxableValue ?? Math.max(0, grossAmount - discountAmount)) || 0
    );
    const cgstAmount = roundToPaise(Number(ln.cgstAmount ?? 0) || 0);
    const sgstAmount = roundToPaise(Number(ln.sgstAmount ?? 0) || 0);
    const igstAmount = roundToPaise(Number(ln.igstAmount ?? 0) || 0);
    const taxAmount = roundToPaise(Number(ln.taxAmount ?? cgstAmount + sgstAmount + igstAmount) || 0);
    const lineTotal = roundToPaise(Number(ln.lineTotal ?? taxableValue + taxAmount) || 0);

    return {
      id: String(ln.id || `CLN_${idx + 1}`),
      itemId: String(ln.itemId || ''),
      itemName: String(ln.itemName || ''),
      hsnSac: String(ln.hsnSac || ''),
      godownId: String(ln.godownId || DEFAULT_MAIN_GODOWN_ID),
      godownName: String(ln.godownName || DEFAULT_MAIN_GODOWN_NAME),
      batchNo: String(ln.batchNo || '').trim(),
      enableQuantity: ln.enableQuantity !== false,
      enableGst: ln.enableGst !== false,
      qty,
      unit: normalizeStockUnit(String(ln.unit || 'NOS')),
      rate,
      discountPct,
      gstRate: normalizeGstRate(Number(ln.gstRate ?? 0) || 0),
      sourceOrderLineId: ln.sourceOrderLineId ? String(ln.sourceOrderLineId) : undefined,
      originalChallanLineId: ln.originalChallanLineId ? String(ln.originalChallanLineId) : undefined,
      grossAmount,
      discountAmount,
      taxableValue,
      cgstAmount,
      sgstAmount,
      igstAmount,
      taxAmount,
      lineTotal,
    };
  });

  const rawStatus = String(raw.challanStatus || '').toUpperCase();
  const challanStatus: AnkeChallanLifecycleStatus =
    raw.cancelled === true
      ? 'CANCELLED'
      : isRejectionDocType(docType)
      ? 'REJECTION_RECORD'
      : rawStatus === 'BILLED' ||
        rawStatus === 'PARTIAL' ||
        rawStatus === 'FULLY_REJECTED' ||
        rawStatus === 'CANCELLED'
      ? (rawStatus as AnkeChallanLifecycleStatus)
      : 'UNBILLED';

  return {
    ...(raw as unknown as AnkePersistedChallanOrRejectionVoucher),
    id: String(raw.id || ''),
    voucherNo: String(raw.voucherNo || ''),
    voucherType: docType,
    type: docType,
    docType,
    documentTitle: getChallanDocumentTitle(docType),
    impactMode: 'CHALLAN_STOCK_ONLY',
    affectsAccounts: false,
    affectsStock: true,
    isOptional: false,
    voucherStatusTag: 'REGULAR',
    status: 'active',
    date,
    fyKey: String(raw.fyKey || resolveIndianFyFromIsoDate(date).fyKey),
    partyLedgerId: String(raw.partyLedgerId || ''),
    partyLedgerName: String(raw.partyLedgerName || ''),
    partyGstin: String(raw.partyGstin || ''),
    placeOfSupplyCode: normalizeStateCode(String(raw.placeOfSupplyCode || '24')) || '24',
    sourceOrderId: raw.sourceOrderId ? String(raw.sourceOrderId) : undefined,
    sourceOrderNo: raw.sourceOrderNo ? String(raw.sourceOrderNo) : undefined,
    orderChallanRef: raw.orderChallanRef
      ? String(raw.orderChallanRef)
      : raw.sourceOrderNo
      ? String(raw.sourceOrderNo)
      : undefined,
    originalChallanId: raw.originalChallanId ? String(raw.originalChallanId) : undefined,
    originalChallanNo: raw.originalChallanNo ? String(raw.originalChallanNo) : undefined,
    transporterName: raw.transporterName ? String(raw.transporterName) : undefined,
    vehicleNo: raw.vehicleNo ? String(raw.vehicleNo) : undefined,
    lrBiltyNo: raw.lrBiltyNo ? String(raw.lrBiltyNo) : undefined,
    rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : undefined,
    taxRegime: (raw.taxRegime as AnkeChallanTaxRegime) || 'GST_INTRA',
    isInterState: Boolean(raw.isInterState),
    challanStatus,
    billedInvoiceIds: Array.isArray(raw.billedInvoiceIds)
      ? (raw.billedInvoiceIds as string[]).map(String)
      : undefined,
    billedInvoiceNos: Array.isArray(raw.billedInvoiceNos)
      ? (raw.billedInvoiceNos as string[]).map(String)
      : undefined,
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

function isVoucherActiveForChallanSettlement(v: Record<string, unknown>): boolean {
  if (!v || v.cancelled === true || v.isCancelled === true) return false;
  const status = String(v.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'optional' || status === 'memorandum') return false;
  const tag = String(v.voucherStatusTag || '').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  const approval = String(v.approvalStatus || 'APPROVED').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;
  return true;
}

function doesInvoiceReferenceChallan(
  invRaw: Record<string, unknown>,
  challan: AnkePersistedChallanOrRejectionVoucher
): boolean {
  const singleId = String(invRaw.sourceChallanId || '').trim();
  if (singleId && singleId === challan.id) return true;

  if (Array.isArray(invRaw.sourceChallanIds)) {
    if ((invRaw.sourceChallanIds as unknown[]).some((id) => String(id).trim() === challan.id)) {
      return true;
    }
  }
  if (Array.isArray(invRaw.sourceChallanNos) && challan.voucherNo) {
    const noUpper = challan.voucherNo.trim().toUpperCase();
    if (
      (invRaw.sourceChallanNos as unknown[]).some(
        (no) => String(no).trim().toUpperCase() === noUpper
      )
    ) {
      return true;
    }
  }
  const ref = String(invRaw.orderChallanRef || '').trim();
  if (ref && challan.voucherNo) {
    const escaped = challan.voucherNo
      .trim()
      .toUpperCase()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[\\s,;|(])${escaped}($|[\\s,;|)])`).test(ref.toUpperCase())) {
      return true;
    }
  }
  return false;
}

function doesRejectionReferenceChallan(
  rejRaw: Record<string, unknown>,
  challan: AnkePersistedChallanOrRejectionVoucher
): boolean {
  const origId = String(rejRaw.originalChallanId || rejRaw.sourceChallanId || '').trim();
  if (origId && origId === challan.id) return true;
  const origNo = String(rejRaw.originalChallanNo || '').trim().toUpperCase();
  if (origNo && challan.voucherNo && origNo === challan.voucherNo.trim().toUpperCase()) {
    return true;
  }
  return false;
}

/**
 * Computes exact `0.01`-precision per-line `challanQty`, `rejectedQty`, `billedQty`,
 * and `pendingBillableQty = challanQty - rejectedQty - billedQty` for any Delivery Note
 * or Receipt Note across all linked Rejections In/Out and `F8: Sales` / `F9: Purchase` invoices.
 */
export function computeChallanPendingStatus(
  rawChallan: AnkePersistedChallanOrRejectionVoucher,
  allVouchers: readonly AnkeVoucherRecord[]
): AnkeChallanWithPendingStatus {
  const challan = normalizePersistedChallanRecord(rawChallan);
  const isRejection = isRejectionDocType(challan.docType);

  if (isRejection) {
    const lines: AnkeChallanLinePendingStatus[] = challan.lines.map((ln) => ({
      lineId: ln.id,
      itemId: ln.itemId,
      itemName: ln.itemName,
      hsnSac: ln.hsnSac,
      godownId: ln.godownId,
      godownName: ln.godownName,
      batchNo: ln.batchNo,
      unit: ln.unit,
      rate: ln.rate,
      discountPct: ln.discountPct,
      gstRate: ln.gstRate,
      sourceOrderLineId: ln.sourceOrderLineId,
      challanQty: ln.qty,
      rejectedQty: ln.qty,
      billedQty: 0,
      pendingBillableQty: 0,
      pendingTaxableValue: 0,
    }));
    const totalQty = lines.reduce((acc, l) => roundToPaise(acc + l.challanQty), 0);
    return {
      challan,
      lines,
      totalChallanQty: totalQty,
      totalRejectedQty: totalQty,
      totalBilledQty: 0,
      totalPendingBillableQty: 0,
      pendingBillableValue: 0,
      effectiveStatus: challan.cancelled ? 'CANCELLED' : 'REJECTION_RECORD',
      statusLabel:
        challan.docType === 'REJECTION_IN'
          ? 'Rejection In (Customer Return)'
          : 'Rejection Out (Vendor Return)',
      linkedRejectionNos: [],
      linkedInvoiceNos: [],
      isBillableChallan: false,
    };
  }

  const isDelivery = challan.docType === 'DELIVERY_NOTE';
  const expectedRejectionType = isDelivery ? 'REJECTION_IN' : 'REJECTION_OUT';
  const expectedInvoiceTypes = isDelivery
    ? new Set(['F8_SALES', 'SALES'])
    : new Set(['F9_PURCHASE', 'PURCHASE']);

  const rejectedByLineId = new Map<string, number>();
  const rejectedByItemFallback = new Map<string, number>();
  const billedByLineId = new Map<string, number>();
  const billedByItemFallback = new Map<string, number>();

  const linkedRejectionNos: string[] = [];
  const linkedInvoiceNos: string[] = [];

  for (const vch of allVouchers) {
    const raw = vch as Record<string, unknown>;
    if (raw.id === challan.id) continue;
    if (!isVoucherActiveForChallanSettlement(raw)) continue;

    const vt = String(raw.voucherType || raw.type || '').toUpperCase();

    // 1. Linked Rejections In / Out
    if (vt === expectedRejectionType && doesRejectionReferenceChallan(raw, challan)) {
      const rejNo = String(raw.voucherNo || raw.id || '').trim();
      if (rejNo && !linkedRejectionNos.includes(rejNo)) linkedRejectionNos.push(rejNo);

      const vLines = Array.isArray(raw.lines)
        ? (raw.lines as Record<string, unknown>[])
        : Array.isArray(raw.items)
        ? (raw.items as Record<string, unknown>[])
        : [];
      for (const ln of vLines) {
        const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
        if (q <= 0) continue;
        const origLineId = String(ln.originalChallanLineId || '').trim();
        if (origLineId) {
          rejectedByLineId.set(origLineId, roundToPaise((rejectedByLineId.get(origLineId) ?? 0) + q));
        } else {
          const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();
          if (itemKey) {
            rejectedByItemFallback.set(
              itemKey,
              roundToPaise((rejectedByItemFallback.get(itemKey) ?? 0) + q)
            );
          }
        }
      }
      continue;
    }

    // 2. Linked F8: Sales or F9: Purchase Invoices
    if (expectedInvoiceTypes.has(vt) && doesInvoiceReferenceChallan(raw, challan)) {
      const invNo = String(raw.voucherNo || raw.invoiceNo || raw.id || '').trim();
      if (invNo && !linkedInvoiceNos.includes(invNo)) linkedInvoiceNos.push(invNo);

      const vLines = Array.isArray(raw.lines)
        ? (raw.lines as Record<string, unknown>[])
        : Array.isArray(raw.items)
        ? (raw.items as Record<string, unknown>[])
        : [];
      for (const ln of vLines) {
        const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
        if (q <= 0) continue;

        const srcChallanId = String(ln.sourceChallanId || '').trim();
        const srcChallanLineId = String(ln.sourceChallanLineId || '').trim();

        // If line explicitly specifies a different challan in a consolidated invoice, skip it for THIS challan
        if (srcChallanId && srcChallanId !== challan.id) continue;

        if (srcChallanLineId) {
          billedByLineId.set(
            srcChallanLineId,
            roundToPaise((billedByLineId.get(srcChallanLineId) ?? 0) + q)
          );
        } else {
          const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();
          if (itemKey) {
            billedByItemFallback.set(
              itemKey,
              roundToPaise((billedByItemFallback.get(itemKey) ?? 0) + q)
            );
          }
        }
      }
    }
  }

  const remainingRejFallback = new Map(rejectedByItemFallback);
  const remainingBillFallback = new Map(billedByItemFallback);

  let totalChallanQty = 0;
  let totalRejectedQty = 0;
  let totalBilledQty = 0;
  let totalPendingBillableQty = 0;
  let pendingBillableValue = 0;

  const lineStatuses: AnkeChallanLinePendingStatus[] = challan.lines.map((ln) => {
    const challanQty = roundToPaise(Math.max(0, ln.qty));
    const itemKey = String(ln.itemId || ln.itemName || '').trim().toLowerCase();

    const directRej = rejectedByLineId.get(ln.id) ?? 0;
    let extraRej = 0;
    if (itemKey) {
      const availRej = remainingRejFallback.get(itemKey) ?? 0;
      const room = roundToPaise(Math.max(0, challanQty - directRej));
      if (availRej > 0 && room > 0) {
        extraRej = roundToPaise(Math.min(availRej, room));
        remainingRejFallback.set(itemKey, roundToPaise(availRej - extraRej));
      }
    }
    const rejectedQty = roundToPaise(Math.min(challanQty, directRej + extraRej));

    const netAfterRejection = roundToPaise(Math.max(0, challanQty - rejectedQty));
    const directBilled = billedByLineId.get(ln.id) ?? 0;
    let extraBilled = 0;
    if (itemKey) {
      const availBill = remainingBillFallback.get(itemKey) ?? 0;
      const room = roundToPaise(Math.max(0, netAfterRejection - directBilled));
      if (availBill > 0 && room > 0) {
        extraBilled = roundToPaise(Math.min(availBill, room));
        remainingBillFallback.set(itemKey, roundToPaise(availBill - extraBilled));
      }
    }
    const billedQty = roundToPaise(Math.min(netAfterRejection, directBilled + extraBilled));
    const pendingBillableQty = roundToPaise(Math.max(0, challanQty - rejectedQty - billedQty));

    const unitNetRate = roundToPaise(ln.rate * (1 - (ln.discountPct || 0) / 100));
    const pendingTaxableValue = roundToPaise(pendingBillableQty * unitNetRate);

    totalChallanQty = roundToPaise(totalChallanQty + challanQty);
    totalRejectedQty = roundToPaise(totalRejectedQty + rejectedQty);
    totalBilledQty = roundToPaise(totalBilledQty + billedQty);
    totalPendingBillableQty = roundToPaise(totalPendingBillableQty + pendingBillableQty);
    pendingBillableValue = roundToPaise(pendingBillableValue + pendingTaxableValue);

    return {
      lineId: ln.id,
      itemId: ln.itemId,
      itemName: ln.itemName,
      hsnSac: ln.hsnSac,
      godownId: ln.godownId,
      godownName: ln.godownName,
      batchNo: ln.batchNo,
      unit: ln.unit,
      rate: ln.rate,
      discountPct: ln.discountPct,
      gstRate: ln.gstRate,
      sourceOrderLineId: ln.sourceOrderLineId,
      challanQty,
      rejectedQty,
      billedQty,
      pendingBillableQty,
      pendingTaxableValue,
    };
  });

  // Also include explicitly stored billedInvoiceNos if any
  for (const invNo of challan.billedInvoiceNos || []) {
    if (invNo && !linkedInvoiceNos.includes(invNo)) linkedInvoiceNos.push(invNo);
  }

  let effectiveStatus: AnkeChallanLifecycleStatus;
  let statusLabel: string;

  if (challan.cancelled || challan.challanStatus === 'CANCELLED') {
    effectiveStatus = 'CANCELLED';
    statusLabel = 'Cancelled';
  } else if (totalPendingBillableQty <= 0) {
    if (totalBilledQty > 0 || challan.challanStatus === 'BILLED') {
      effectiveStatus = 'BILLED';
      statusLabel = 'Billed';
    } else {
      effectiveStatus = 'FULLY_REJECTED';
      statusLabel = 'Fully Returned';
    }
  } else if (totalBilledQty > 0) {
    effectiveStatus = 'PARTIAL';
    statusLabel = isDelivery ? 'Partially Billed (Sales)' : 'Partially Billed (Purchase)';
  } else {
    effectiveStatus = 'UNBILLED';
    statusLabel = isDelivery ? 'Sales Bill Pending' : 'Purchase Bill Pending';
  }

  return {
    challan,
    lines: lineStatuses,
    totalChallanQty,
    totalRejectedQty,
    totalBilledQty,
    totalPendingBillableQty,
    pendingBillableValue,
    effectiveStatus,
    statusLabel,
    linkedRejectionNos,
    linkedInvoiceNos,
    isBillableChallan: totalPendingBillableQty > 0 && effectiveStatus !== 'CANCELLED',
  };
}

/**
 * Loads all Delivery Notes, Receipt Notes, and Rejections In/Out for the active FY
 * alongside exact `0.01`-precision pending billable quantities.
 */
export async function loadChallansForFy(
  companyId: string,
  fyKey?: string,
  options: AnkeChallanVaultOptions = {}
): Promise<{
  fyKey: string;
  challans: AnkeChallanWithPendingStatus[];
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

  const challans = fyData.vouchers
    .filter((v) => isChallanOrRejectionRecord(v))
    .map((v) => computeChallanPendingStatus(normalizePersistedChallanRecord(v), fyData.vouchers));

  return {
    fyKey: resolvedFy,
    challans,
    allVouchers: fyData.vouchers,
  };
}

// ============================================================================
// 5. Encrypted Vault Persistence (`impactMode: "CHALLAN_STOCK_ONLY"`)
// ============================================================================

export async function saveChallanOrRejectionVoucher(
  companyId: string,
  draft: AnkeChallanDraft,
  options: AnkeChallanVaultOptions = {}
): Promise<SaveChallanResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const secConfig = await loadCompanySecurityConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const isUpdate = Boolean(draft.id && String(draft.id).trim());
  const perm = checkRolePermission(safeId, isUpdate ? 'canAlterVouchers' : 'canCreateVouchers', {
    role,
    securityConfig: secConfig,
    silent: options.silentToast,
  });
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for challan save.' };
  }

  const errors: string[] = [];
  const isoDate = normalizeIsoDateStrict(draft.date);
  if (!isoDate) {
    errors.push('Challan Date must be a valid YYYY-MM-DD date.');
  }
  if (!String(draft.partyLedgerId || '').trim() || !String(draft.partyLedgerName || '').trim()) {
    errors.push('Please select a Party A/c Name before saving.');
  }

  const meaningfulLines = (draft.lines || []).filter(
    (ln) =>
      String(ln.itemName || '').trim() !== '' &&
      (ln.enableQuantity === false || (Number(ln.qty) || 0) > 0)
  );
  if (meaningfulLines.length === 0) {
    errors.push('Add at least one Stock Item with a positive Qty before saving.');
  }

  if (errors.length > 0 || !isoDate) {
    return { success: false, error: errors[0], errors };
  }

  // Rule 32 — Statutory Period Lock Date Check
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
      error: lockCheck.message || 'Challan date falls inside a locked statutory period.',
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
    existingIndex >= 0 ? normalizePersistedChallanRecord(vouchersList[existingIndex]) : undefined;

  // Guard for Rejection In / Rejection Out: cannot reject more than pending billable qty on linked Original Challan
  if (isRejectionDocType(draft.docType) && String(draft.originalChallanId || '').trim()) {
    const origRaw = vouchersList.find(
      (v) => v.id === draft.originalChallanId && isChallanOrRejectionRecord(v)
    );
    if (origRaw) {
      const vouchersWithoutSelf = previousRecord
        ? vouchersList.filter((v) => v.id !== previousRecord.id)
        : vouchersList;
      const origStatus = computeChallanPendingStatus(
        normalizePersistedChallanRecord(origRaw),
        vouchersWithoutSelf
      );
      for (const ln of meaningfulLines) {
        const matchedOrigLine =
          origStatus.lines.find((ol) => ln.originalChallanLineId && ol.lineId === ln.originalChallanLineId) ||
          origStatus.lines.find((ol) => ol.itemId === ln.itemId);
        if (matchedOrigLine && roundToPaise(ln.qty) > matchedOrigLine.pendingBillableQty) {
          return {
            success: false,
            error: `Cannot reject ${ln.qty} ${ln.unit} of "${ln.itemName}" — only ${matchedOrigLine.pendingBillableQty} ${ln.unit} remains unbilled on ${origStatus.challan.voucherNo}.`,
          };
        }
      }
    }
  }

  const numberingCode = mapDocTypeToNumberingCode(draft.docType);
  let finalVoucherNo = String(draft.voucherNo || '').trim();
  let seriesId = draft.seriesId;
  const idPrefix =
    draft.docType === 'RECEIPT_NOTE'
      ? 'RN'
      : draft.docType === 'REJECTION_IN'
      ? 'RI'
      : draft.docType === 'REJECTION_OUT'
      ? 'RO'
      : 'DN';
  const voucherId = previousRecord?.id || generateUid(idPrefix);

  if (!previousRecord) {
    const gen = await generateNextVoucherNumber(safeId, numberingCode, isoDate, {
      vault,
      seriesId,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    seriesId = gen.seriesId;
    if (!finalVoucherNo) {
      finalVoucherNo = gen.voucherNumber;
    }
    const commitRes = await commitVoucherNumber(safeId, numberingCode, isoDate, {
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
        error: commitRes.error || 'Unable to reserve challan voucher number.',
      };
    }
    finalVoucherNo = commitRes.voucherNumber || finalVoucherNo;
  }

  const normalizedDraft: AnkeChallanDraft = {
    ...draft,
    id: voucherId,
    voucherNo: finalVoucherNo,
    seriesId,
    date: isoDate,
    lines: meaningfulLines,
  };

  const calc = calculateChallanTotals(normalizedDraft, { companyStateCode, f11 });
  const nowIso = new Date().toISOString();

  const persisted: AnkePersistedChallanOrRejectionVoucher = {
    id: voucherId,
    voucherNo: finalVoucherNo,
    voucherType: draft.docType,
    type: draft.docType,
    docType: draft.docType,
    documentTitle: getChallanDocumentTitle(draft.docType),
    impactMode: 'CHALLAN_STOCK_ONLY',
    affectsAccounts: false,
    affectsStock: true,
    isOptional: false,
    voucherStatusTag: 'REGULAR',
    status: 'active',
    seriesId,
    date: isoDate,
    fyKey,
    partyLedgerId: String(draft.partyLedgerId).trim(),
    partyLedgerName: String(draft.partyLedgerName).trim(),
    partyGstin: String(draft.partyGstin || '').trim().toUpperCase(),
    placeOfSupplyCode: normalizeStateCode(draft.placeOfSupplyCode) || companyStateCode,
    sourceOrderId: String(draft.sourceOrderId || '').trim() || undefined,
    sourceOrderNo: String(draft.sourceOrderNo || '').trim() || undefined,
    orderChallanRef:
      String(draft.sourceOrderNo || '').trim() ||
      String(draft.originalChallanNo || '').trim() ||
      undefined,
    originalChallanId: String(draft.originalChallanId || '').trim() || undefined,
    originalChallanNo: String(draft.originalChallanNo || '').trim() || undefined,
    transporterName: String(draft.transporterName || '').trim() || undefined,
    vehicleNo: String(draft.vehicleNo || '').trim().toUpperCase() || undefined,
    lrBiltyNo: String(draft.lrBiltyNo || '').trim() || undefined,
    rejectionReason: String(draft.rejectionReason || '').trim() || undefined,
    taxRegime: calc.taxRegime,
    isInterState: calc.isInterState,
    challanStatus: isRejectionDocType(draft.docType)
      ? 'REJECTION_RECORD'
      : previousRecord?.challanStatus || 'UNBILLED',
    billedInvoiceIds: previousRecord?.billedInvoiceIds,
    billedInvoiceNos: previousRecord?.billedInvoiceNos,
    billedAt: previousRecord?.billedAt,
    billedBy: previousRecord?.billedBy,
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

  // If this Rejection fully returned all remaining pending qty of the original challan, update its stored status
  if (isRejectionDocType(draft.docType) && persisted.originalChallanId) {
    const origIdx = vouchersList.findIndex((v) => v.id === persisted.originalChallanId);
    if (origIdx >= 0) {
      const origNorm = normalizePersistedChallanRecord(vouchersList[origIdx]);
      const updatedStatus = computeChallanPendingStatus(origNorm, vouchersList);
      vouchersList[origIdx] = {
        ...origNorm,
        challanStatus: updatedStatus.effectiveStatus,
        updatedAt: nowIso,
      };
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
      summary: `${persisted.docType} ${persisted.voucherNo} (${persisted.partyLedgerName})`,
      note: previousRecord
        ? `Altered ${persisted.docType} ${persisted.voucherNo} (CHALLAN_STOCK_ONLY)`
        : `Created ${persisted.docType} ${persisted.voucherNo} (CHALLAN_STOCK_ONLY${
            persisted.sourceOrderNo ? ` against ${persisted.sourceOrderNo}` : ''
          }${persisted.originalChallanNo ? ` returning ${persisted.originalChallanNo}` : ''})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Saved ${getChallanDocumentTitle(persisted.docType)} ${persisted.voucherNo} (Stock Updated, Ledger Unbilled).`,
      'success',
      2000
    );
  }

  return { success: true, challan: persisted };
}

// ============================================================================
// 6. Multi-Challan Consolidation -> F8: Sales / F9: Purchase & Marking BILLED
// ============================================================================

export function validateChallansForConsolidation(
  rows: readonly AnkeChallanWithPendingStatus[]
): {
  valid: boolean;
  error?: string;
  targetInvoiceType?: AnkeInvoiceVoucherType;
  partyLedgerId?: string;
  partyLedgerName?: string;
} {
  if (!rows || rows.length === 0) {
    return { valid: false, error: 'Select at least one pending challan to convert into an invoice.' };
  }

  const first = rows[0];
  if (first.challan.docType !== 'DELIVERY_NOTE' && first.challan.docType !== 'RECEIPT_NOTE') {
    return {
      valid: false,
      error: 'Only Delivery Notes and Receipt Notes can be converted into Sales/Purchase invoices.',
    };
  }

  const expectedType = first.challan.docType;
  const expectedPartyId = first.challan.partyLedgerId;

  for (const row of rows) {
    if (row.challan.docType !== expectedType) {
      return {
        valid: false,
        error: 'Cannot mix Delivery Notes and Receipt Notes in the same consolidated invoice.',
      };
    }
    if (row.challan.partyLedgerId !== expectedPartyId) {
      return {
        valid: false,
        error: 'All selected challans must belong to the same Party A/c Name for consolidation.',
      };
    }
    if (row.totalPendingBillableQty <= 0 || !row.isBillableChallan) {
      return {
        valid: false,
        error: `Challan ${row.challan.voucherNo} has zero pending billable quantity.`,
      };
    }
  }

  return {
    valid: true,
    targetInvoiceType: expectedType === 'DELIVERY_NOTE' ? 'F8_SALES' : 'F9_PURCHASE',
    partyLedgerId: expectedPartyId,
    partyLedgerName: first.challan.partyLedgerName,
  };
}

export function buildConsolidatedInvoiceDraftFromChallans(
  rows: readonly AnkeChallanWithPendingStatus[],
  nextInvoiceNo: string,
  targetDateIso?: string,
  customLineQuantities?: Record<string, Record<string, number>>
): Partial<AnkeInvoiceDraft> {
  const first = rows[0].challan;
  const invoiceType: AnkeInvoiceVoucherType =
    first.docType === 'RECEIPT_NOTE' ? 'F9_PURCHASE' : 'F8_SALES';
  const safeDate = normalizeIsoDateStrict(targetDateIso || '') || getLocalTodayIso();

  const challanIds = rows.map((r) => r.challan.id);
  const challanNos = rows.map((r) => r.challan.voucherNo);
  const invoiceLines: AnkeInvoiceLineItem[] = [];

  for (const row of rows) {
    const overrides = customLineQuantities?.[row.challan.id];
    for (const lf of row.lines) {
      if (lf.pendingBillableQty <= 0) continue;
      const qty =
        overrides && Object.prototype.hasOwnProperty.call(overrides, lf.lineId)
          ? roundToPaise(
              Math.max(0, Math.min(lf.pendingBillableQty, Number(overrides[lf.lineId]) || 0))
            )
          : lf.pendingBillableQty;
      if (qty <= 0) continue;

      invoiceLines.push({
        id: generateUid('INV_LN'),
        itemId: lf.itemId,
        itemName: lf.itemName,
        ledgerId: '',
        ledgerName: '',
        hsnSac: lf.hsnSac,
        enableQuantity: true,
        enableGst: true,
        qty,
        unit: lf.unit,
        rate: lf.rate,
        discountPct: lf.discountPct,
        gstRate: lf.gstRate,
        vatRate: 0,
        godownId: lf.godownId,
        godownName: lf.godownName,
        batchNo: lf.batchNo,
        sourceChallanId: row.challan.id,
        sourceChallanLineId: lf.lineId,
        sourceOrderLineId: lf.sourceOrderLineId,
      });
    }
  }

  const transporters = Array.from(
    new Set(rows.map((r) => r.challan.transporterName || '').filter(Boolean))
  );
  const vehicles = Array.from(
    new Set(rows.map((r) => r.challan.vehicleNo || '').filter(Boolean))
  );
  const lrNos = Array.from(
    new Set(rows.map((r) => r.challan.lrBiltyNo || '').filter(Boolean))
  );

  return {
    voucherType: invoiceType,
    invoiceMode: 'ITEM_INVOICE',
    voucherNo: nextInvoiceNo,
    date: safeDate,
    supplierInvoiceNo: invoiceType === 'F9_PURCHASE' ? challanNos.join(', ') : '',
    supplierInvoiceDate: invoiceType === 'F9_PURCHASE' ? safeDate : '',
    partyLedgerId: first.partyLedgerId,
    partyLedgerName: first.partyLedgerName,
    partyGstin: first.partyGstin || '',
    placeOfSupplyCode: first.placeOfSupplyCode || '24',
    transporterName: transporters.join(', '),
    vehicleNo: vehicles.join(', '),
    lrBiltyNo: lrNos.join(', '),
    orderChallanRef: challanNos.join(', '),
    sourceOrderId: first.sourceOrderId,
    sourceChallanId: challanIds.length === 1 ? challanIds[0] : challanIds[0],
    sourceChallanIds: challanIds,
    sourceChallanNos: challanNos,
    stockAlreadyMovedByChallan: true,
    manualRoundOffOverride: null,
    voucherStatusTag: 'REGULAR',
    lines: invoiceLines,
    narration: `Consolidated against ${
      invoiceType === 'F8_SALES' ? 'Delivery Note(s)' : 'Receipt Note(s)'
    }: ${challanNos.join(', ')}`,
  };
}

/**
 * Updates source Delivery Notes / Receipt Notes in `vouchers_YYYY_YY.anke` after billing,
 * recomputing exact `challanStatus` (`BILLED` or `PARTIAL`), linking `billedInvoiceIds` /
 * `billedInvoiceNos`, and appending a tamper-proof audit entry in `edit_log.anke` (Rule 62).
 */
export async function markChallansBilledByInvoice(
  companyId: string,
  challanIds: readonly string[],
  invoice: AnkePersistedInvoiceVoucher,
  options: AnkeChallanVaultOptions & { fyKey?: string } = {}
): Promise<{ updatedCount: number; billedChallanIds: string[] }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;
  const fyKey = normalizeFyKey(
    options.fyKey || invoice.fyKey || resolveIndianFyFromIsoDate(invoice.date).fyKey
  );

  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchersList: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const targetSet = new Set(challanIds);
  const nowIso = new Date().toISOString();
  const updatedIds: string[] = [];
  const auditPairs: Array<{
    before: AnkePersistedChallanOrRejectionVoucher;
    after: AnkePersistedChallanOrRejectionVoucher;
  }> = [];

  for (let i = 0; i < vouchersList.length; i++) {
    const raw = vouchersList[i];
    if (!targetSet.has(raw.id) || !isChallanOrRejectionRecord(raw)) continue;

    const before = normalizePersistedChallanRecord(raw);
    const liveStatus = computeChallanPendingStatus(before, vouchersList);
    const nextInvIds = Array.from(new Set([...(before.billedInvoiceIds || []), invoice.id]));
    const nextInvNos = Array.from(new Set([...(before.billedInvoiceNos || []), invoice.voucherNo]));
    const nextChallanStatus: AnkeChallanLifecycleStatus =
      liveStatus.totalPendingBillableQty <= 0 ? 'BILLED' : 'PARTIAL';

    const after: AnkePersistedChallanOrRejectionVoucher = {
      ...before,
      challanStatus: nextChallanStatus,
      billedInvoiceIds: nextInvIds,
      billedInvoiceNos: nextInvNos,
      billedAt: nowIso,
      billedBy: userName,
      updatedAt: nowIso,
    };

    vouchersList[i] = after;
    updatedIds.push(after.id);
    auditPairs.push({ before, after });
  }

  if (updatedIds.length > 0) {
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

    for (const pair of auditPairs) {
      await appendTamperProofEditLog(
        safeId,
        {
          entityType: 'VOUCHER',
          entityId: pair.after.id,
          action: 'ALTER',
          role,
          userName,
          beforeSnapshot: pair.before as unknown as Record<string, unknown>,
          afterSnapshot: pair.after as unknown as Record<string, unknown>,
          summary: `Marked ${pair.after.docType} ${pair.after.voucherNo} as ${pair.after.challanStatus} via ${invoice.voucherNo}`,
          note: `Consolidated ${pair.after.docType} ${pair.after.voucherNo} into ${invoice.voucherType} ${invoice.voucherNo} (${pair.after.challanStatus})`,
        },
        {
          vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
        }
      );
    }
  }

  return { updatedCount: updatedIds.length, billedChallanIds: updatedIds };
}

/**
 * Converts one or multiple pending Delivery Notes or Receipt Notes for the same party
 * into a single consolidated `F8: Sales` or `F9: Purchase` invoice, marking the source
 * challans `BILLED` and logging the audit trail in `edit_log.anke` with a 2-second Toast.
 */
export async function consolidateChallansToInvoice(
  companyId: string,
  challanIds: readonly string[],
  options: ConsolidateChallansOptions = {}
): Promise<ConsolidateChallansResult> {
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

  const secConfig = await loadCompanySecurityConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const perm = checkRolePermission(safeId, 'canCreateVouchers', {
    role,
    securityConfig: secConfig,
    silent: options.silentToast,
  });
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied to bill challans.' };
  }

  const { challans } = await loadChallansForFy(safeId, sourceFyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso: targetDateIso,
  });

  const selectedRows = challanIds
    .map((id) => challans.find((c) => c.challan.id === id))
    .filter((c): c is AnkeChallanWithPendingStatus => Boolean(c));

  const check = validateChallansForConsolidation(selectedRows);
  if (!check.valid || !check.targetInvoiceType) {
    return { success: false, error: check.error || 'Selected challans cannot be consolidated.' };
  }

  const invoiceType = check.targetInvoiceType;
  const targetFyKey = normalizeFyKey(resolveIndianFyFromIsoDate(targetDateIso).fyKey);

  const genInv = await generateNextVoucherNumber(safeId, invoiceType, targetDateIso, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const prefilled = buildConsolidatedInvoiceDraftFromChallans(
    selectedRows,
    genInv.voucherNumber,
    targetDateIso,
    options.customLineQuantities
  );

  if (!prefilled.lines || prefilled.lines.length === 0) {
    return { success: false, error: 'No pending billable line quantities available to invoice.' };
  }

  const sourceIds = selectedRows.map((r) => r.challan.id);
  const sourceNos = selectedRows.map((r) => r.challan.voucherNo);

  // Interactive Mode: Open F8: Sales / F9: Purchase screen pre-filled with consolidated lines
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
        void markChallansBilledByInvoice(safeId, sourceIds, inv, {
          vault,
          fyKey: sourceFyKey,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
          role,
          userName,
          silentToast: options.silentToast,
        }).then(() => {
          if (!options.silentToast && typeof document !== 'undefined') {
            showToast(
              `Billed ${sourceIds.length} challan(s) into ${inv.voucherNo} and updated audit log.`,
              'success',
              2000
            );
          }
          options.onInvoiceSaved?.(inv);
        });
      },
      onClose: options.onInvoiceClose,
    });

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Consolidated ${sourceNos.join(', ')} into ${
          invoiceType === 'F8_SALES' ? 'F8: Sales' : 'F9: Purchase'
        } draft.`,
        'success',
        2000
      );
    }

    return {
      success: true,
      targetType: invoiceType,
      targetVoucherNo: genInv.voucherNumber,
      prefilledInvoiceDraft: prefilled,
      invoiceScreenHandle: handle,
      billedChallanIds: sourceIds,
    };
  }

  // Headless / Direct Persistence Mode (for 1-click programmatic billing & tests)
  if (options.persistInvoiceDirectly) {
    const fullDraft: AnkeInvoiceDraft = {
      voucherType: invoiceType,
      invoiceMode: 'ITEM_INVOICE',
      voucherNo: genInv.voucherNumber,
      seriesId: genInv.seriesId,
      date: targetDateIso,
      supplierInvoiceNo: prefilled.supplierInvoiceNo || '',
      supplierInvoiceDate: prefilled.supplierInvoiceDate || '',
      partyLedgerId: prefilled.partyLedgerId || '',
      partyLedgerName: prefilled.partyLedgerName || '',
      partyGstin: prefilled.partyGstin || '',
      placeOfSupplyCode: prefilled.placeOfSupplyCode || '24',
      tradeLedgerId: '',
      tradeLedgerName: '',
      isReverseCharge: false,
      isBlockedCredit17_5: false,
      manualRoundOffOverride: null,
      transporterName: prefilled.transporterName || '',
      vehicleNo: prefilled.vehicleNo || '',
      lrBiltyNo: prefilled.lrBiltyNo || '',
      orderChallanRef: prefilled.orderChallanRef || '',
      sourceOrderId: prefilled.sourceOrderId,
      sourceChallanId: prefilled.sourceChallanId,
      sourceChallanIds: prefilled.sourceChallanIds,
      sourceChallanNos: prefilled.sourceChallanNos,
      stockAlreadyMovedByChallan: true,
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
      return { success: false, error: savedInv.error || 'Could not save consolidated invoice.' };
    }

    const markRes = await markChallansBilledByInvoice(safeId, sourceIds, savedInv.voucher, {
      vault,
      fyKey: sourceFyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role,
      userName,
      silentToast: options.silentToast,
    });

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Consolidated ${sourceIds.length} challan(s) into ${savedInv.voucher.voucherNo} (Marked BILLED).`,
        'success',
        2000
      );
    }

    return {
      success: true,
      targetType: invoiceType,
      targetVoucherId: savedInv.voucher.id,
      targetVoucherNo: savedInv.voucher.voucherNo,
      createdInvoice: savedInv.voucher,
      prefilledInvoiceDraft: prefilled,
      billedChallanIds: markRes.billedChallanIds,
    };
  }

  return {
    success: true,
    targetType: invoiceType,
    targetVoucherNo: genInv.voucherNumber,
    prefilledInvoiceDraft: prefilled,
    billedChallanIds: sourceIds,
  };
}

// ============================================================================
// 7. Pending Challans Register Filters, KPIs & CSV Export (Rules 15, 18, 91)
// ============================================================================

export function computeChallanRegisterSummary(
  rows: readonly AnkeChallanWithPendingStatus[]
): AnkeChallanRegisterSummary {
  let deliveryPendingCount = 0;
  let receiptPendingCount = 0;
  let rejectionsCount = 0;
  let fullyBilledCount = 0;
  let salesBillsPendingValue = 0;
  let purchaseBillsPendingValue = 0;

  for (const row of rows) {
    if (isRejectionDocType(row.challan.docType)) {
      rejectionsCount += 1;
    } else if (row.effectiveStatus === 'BILLED') {
      fullyBilledCount += 1;
    } else if (row.totalPendingBillableQty > 0 && row.effectiveStatus !== 'CANCELLED') {
      if (row.challan.docType === 'DELIVERY_NOTE') {
        deliveryPendingCount += 1;
        salesBillsPendingValue = roundToPaise(salesBillsPendingValue + row.pendingBillableValue);
      } else {
        receiptPendingCount += 1;
        purchaseBillsPendingValue = roundToPaise(
          purchaseBillsPendingValue + row.pendingBillableValue
        );
      }
    }
  }

  return {
    totalCount: rows.length,
    deliveryPendingCount,
    receiptPendingCount,
    rejectionsCount,
    fullyBilledCount,
    salesBillsPendingValue,
    purchaseBillsPendingValue,
  };
}

export function filterChallansForRegister(
  rows: readonly AnkeChallanWithPendingStatus[],
  filter: Partial<AnkeChallanRegisterFilter> = {}
): AnkeChallanWithPendingStatus[] {
  const statusFilter: AnkeChallanRegisterFilterKey = filter.statusFilter ?? 'ALL';
  const query = String(filter.searchQuery || '').trim();

  const byFacet = rows.filter((row) => {
    switch (statusFilter) {
      case 'ALL':
        return true;
      case 'DELIVERY_PENDING':
        return (
          row.challan.docType === 'DELIVERY_NOTE' &&
          row.totalPendingBillableQty > 0 &&
          row.effectiveStatus !== 'CANCELLED'
        );
      case 'RECEIPT_PENDING':
        return (
          row.challan.docType === 'RECEIPT_NOTE' &&
          row.totalPendingBillableQty > 0 &&
          row.effectiveStatus !== 'CANCELLED'
        );
      case 'REJECTIONS':
        return isRejectionDocType(row.challan.docType);
      case 'FULLY_BILLED':
        return row.effectiveStatus === 'BILLED';
      default:
        return true;
    }
  });

  if (!query) {
    return [...byFacet].sort((a, b) => {
      if (a.challan.date !== b.challan.date) return b.challan.date.localeCompare(a.challan.date);
      return b.challan.voucherNo.localeCompare(a.challan.voucherNo);
    });
  }

  return fuzzyFilterRecords(byFacet, query, (row) => [
    row.challan.voucherNo,
    row.challan.partyLedgerName,
    row.challan.partyGstin || '',
    row.challan.sourceOrderNo || '',
    row.challan.originalChallanNo || '',
    row.challan.transporterName || '',
    row.challan.vehicleNo || '',
    row.challan.lrBiltyNo || '',
    getChallanDocumentTitle(row.challan.docType),
    ...row.lines.map((l) => `${l.itemName} ${l.godownName} ${l.batchNo}`),
  ]);
}

export function exportChallansRegisterToCsv(
  rows: readonly AnkeChallanWithPendingStatus[]
): string {
  const headers = [
    'Challan No',
    'Document Type',
    'Date',
    'Party Name',
    'Linked Order / Orig Challan',
    'Transporter',
    'Vehicle No',
    'LR / Bilty No',
    'Challan Qty',
    'Rejected Qty',
    'Billed Qty',
    'Pending Billable Qty',
    'Pending Taxable Value',
    'Status',
    'Billed Invoice(s)',
  ];

  const lines = rows.map((row) =>
    [
      sanitizeCsvCell(row.challan.voucherNo),
      sanitizeCsvCell(getChallanDocumentTitle(row.challan.docType)),
      sanitizeCsvCell(row.challan.date),
      sanitizeCsvCell(row.challan.partyLedgerName),
      sanitizeCsvCell(row.challan.sourceOrderNo || row.challan.originalChallanNo || ''),
      sanitizeCsvCell(row.challan.transporterName || ''),
      sanitizeCsvCell(row.challan.vehicleNo || ''),
      sanitizeCsvCell(row.challan.lrBiltyNo || ''),
      sanitizeCsvCell(row.totalChallanQty.toFixed(2)),
      sanitizeCsvCell(row.totalRejectedQty.toFixed(2)),
      sanitizeCsvCell(row.totalBilledQty.toFixed(2)),
      sanitizeCsvCell(row.totalPendingBillableQty.toFixed(2)),
      sanitizeCsvCell(row.pendingBillableValue.toFixed(2)),
      sanitizeCsvCell(row.statusLabel),
      sanitizeCsvCell(row.linkedInvoiceNos.join('; ')),
    ].join(',')
  );

  return [headers.map((h) => sanitizeCsvCell(h)).join(','), ...lines].join('\n');
}

// ============================================================================
// 8. Pure HTML Renderers (60-30-10 Matte Ivory, Zero-Pill, Rule 91 Escaping)
// ============================================================================

export function renderChallanScreenHtml(params: {
  draft: AnkeChallanDraft;
  calc: AnkeChallanCalculationResult;
  activeRowIndex: number;
  partyBalanceLabel?: string;
  isAlteration: boolean;
}): string {
  const { draft, calc, activeRowIndex, partyBalanceLabel, isAlteration } = params;
  const heading = getChallanScreenHeading(draft.docType);
  const isRejection = isRejectionDocType(draft.docType);
  const isSalesSide = isSalesSideDocType(draft.docType);
  const stockDirectionNote = isInwardStockDocType(draft.docType)
    ? 'Stock Inward (+Qty Immediate · Ledger Unbilled)'
    : 'Stock Outward (-Qty Immediate · Ledger Unbilled)';

  const stateOptionsHtml = INDIAN_GST_STATES.map((st) => {
    const selected = normalizeStateCode(st.code) === normalizeStateCode(draft.placeOfSupplyCode);
    return `<option value="${escapeAnkeHtml(st.code)}" ${selected ? 'selected' : ''}>${escapeAnkeHtml(
      `${st.code} - ${st.name}`
    )}</option>`;
  }).join('');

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
        <tr data-chl-row="${idx}" class="${isRowActive ? 'is-active-row' : ''}">
          <td class="is-num" style="width:30px;">${idx + 1}</td>
          <td style="min-width:175px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-chl-field="itemName"
              data-chl-row="${idx}"
              data-anke-lookup="item"
              value="${escapeAnkeHtml(line.itemName)}"
              placeholder="Stock Item (Alt+C new)"
              autocomplete="off"
            />
          </td>
          <td style="width:88px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-chl-field="hsnSac"
              data-chl-row="${idx}"
              value="${escapeAnkeHtml(line.hsnSac)}"
              placeholder="HSN/SAC"
            />
          </td>
          <td style="width:124px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-chl-field="godownName"
              data-chl-row="${idx}"
              data-anke-lookup="godown"
              value="${escapeAnkeHtml(line.godownName)}"
              placeholder="Main Location"
              autocomplete="off"
            />
          </td>
          <td style="width:94px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-chl-field="batchNo"
              data-chl-row="${idx}"
              value="${escapeAnkeHtml(line.batchNo)}"
              placeholder="Batch/Lot"
            />
          </td>
          <td style="width:76px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-chl-field="qty"
              data-chl-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.qty)}"
            />
          </td>
          <td style="width:72px;">
            <select class="anke-qt-cell-input" data-chl-field="unit" data-chl-row="${idx}">
              ${unitOptions}
            </select>
          </td>
          <td style="width:98px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-chl-field="rate"
              data-chl-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.rate ? line.rate.toFixed(2) : '')}"
              placeholder="0.00"
            />
          </td>
          <td style="width:64px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-chl-field="discountPct"
              data-chl-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.discountPct || 0)}"
            />
          </td>
          <td style="width:68px;">
            <select class="anke-qt-cell-input is-num" data-chl-field="gstRate" data-chl-row="${idx}">
              ${gstOptions}
            </select>
          </td>
          <td class="is-num anke-num" style="width:112px;font-weight:600;padding-right:8px;">
            ${escapeAnkeHtml(formatInrAmount(taxable))}
          </td>
          <td style="width:36px;">
            <div class="anke-qt-row-actions">
              <button
                type="button"
                class="anke-qt-icon-btn"
                data-chl-remove-row="${idx}"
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
          <span class="anke-num">₹0.00 (Exempt / Composition)</span>
        </div>
      `;

  const modeTabs: Array<{ type: AnkeChallanDocType; label: string }> = [
    { type: 'DELIVERY_NOTE', label: 'Delivery Note (Alt+F8)' },
    { type: 'RECEIPT_NOTE', label: 'Receipt Note (Alt+F9)' },
    { type: 'REJECTION_IN', label: 'Rejection In' },
    { type: 'REJECTION_OUT', label: 'Rejection Out' },
  ];

  return `
    <div class="anke-chl-wrap" data-chl-screen="entry">
      <section class="anke-chl-card">
        <div class="anke-chl-head">
          <div>
            <h2 class="anke-chl-title">${escapeAnkeHtml(heading)}</h2>
            <div class="anke-chl-meta">
              <span class="anke-qt-non-acc-note">${escapeAnkeHtml(stockDirectionNote)}</span>
              <span aria-hidden="true">·</span>
              <span>${isAlteration ? 'Alteration Mode' : 'New Entry'}</span>
              ${
                draft.sourceOrderNo
                  ? `<span aria-hidden="true">·</span><span>Order: <strong>${escapeAnkeHtml(draft.sourceOrderNo)}</strong></span>`
                  : ''
              }
              ${
                draft.originalChallanNo
                  ? `<span aria-hidden="true">·</span><span>Orig Challan: <strong>${escapeAnkeHtml(draft.originalChallanNo)}</strong></span>`
                  : ''
              }
            </div>
          </div>

          <div class="anke-qt-mode-tabs" role="tablist" aria-label="Challan Document Type">
            ${modeTabs
              .map(
                (t) => `
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${draft.docType === t.type ? 'true' : 'false'}"
                    class="anke-qt-mode-tab ${draft.docType === t.type ? 'is-active' : ''}"
                    data-chl-switch-type="${t.type}"
                  >${escapeAnkeHtml(t.label)}</button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="anke-qt-grid-4">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-no">
              <span>${isRejection ? 'Rejection No.' : 'Challan No.'}</span>
              <span class="anke-qt-label-hint">Auto Series</span>
            </label>
            <input
              id="anke-chl-no"
              type="text"
              class="anke-qt-input"
              data-chl-header="voucherNo"
              value="${escapeAnkeHtml(draft.voucherNo)}"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-date">
              <span>${isRejection ? 'Return Date' : 'Challan Date'}</span>
              <span class="anke-qt-label-hint">F2 · Lock Checked</span>
            </label>
            <input
              id="anke-chl-date"
              type="text"
              class="anke-qt-input"
              data-chl-header="date"
              data-anke-date="1"
              value="${escapeAnkeHtml(draft.date)}"
            />
          </div>

          ${
            isRejection
              ? `
                <div class="anke-qt-field">
                  <label class="anke-qt-label" for="anke-chl-orig">
                    <span>Original Challan No.</span>
                    <span class="anke-qt-label-hint">Focus to pick</span>
                  </label>
                  <input
                    id="anke-chl-orig"
                    type="text"
                    class="anke-qt-input"
                    data-chl-header="originalChallanNo"
                    data-anke-lookup="challan"
                    value="${escapeAnkeHtml(draft.originalChallanNo)}"
                    placeholder="Select Pending Challan..."
                    autocomplete="off"
                  />
                </div>
              `
              : `
                <div class="anke-qt-field">
                  <label class="anke-qt-label" for="anke-chl-order">
                    <span>Linked Pending Order</span>
                    <span class="anke-qt-label-hint">Focus to pick</span>
                  </label>
                  <input
                    id="anke-chl-order"
                    type="text"
                    class="anke-qt-input"
                    data-chl-header="sourceOrderNo"
                    data-anke-lookup="order"
                    value="${escapeAnkeHtml(draft.sourceOrderNo)}"
                    placeholder="Select ${isSalesSide ? 'Sales Order' : 'Purchase Order'}..."
                    autocomplete="off"
                  />
                </div>
              `
          }

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-pos">
              <span>Place of Supply</span>
            </label>
            <select id="anke-chl-pos" class="anke-qt-input" data-chl-header="placeOfSupplyCode">
              ${stateOptionsHtml}
            </select>
          </div>
        </div>

        <div class="anke-qt-grid-3">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-party">
              <span>Party A/c Name</span>
              <span class="anke-qt-label-hint">${escapeAnkeHtml(partyBalanceLabel || 'Alt+C create')}</span>
            </label>
            <input
              id="anke-chl-party"
              type="text"
              class="anke-qt-input"
              data-chl-header="partyLedgerName"
              data-anke-lookup="party"
              value="${escapeAnkeHtml(draft.partyLedgerName)}"
              placeholder="Select ${isSalesSide ? 'Customer' : 'Supplier'}..."
              autocomplete="off"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-gstin">
              <span>Party GSTIN</span>
            </label>
            <input
              id="anke-chl-gstin"
              type="text"
              class="anke-qt-input"
              data-chl-header="partyGstin"
              value="${escapeAnkeHtml(draft.partyGstin)}"
              maxlength="15"
              placeholder="Unregistered / 15-char GSTIN"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-reason">
              <span>${isRejection ? 'Rejection / Return Reason' : 'Dispatch / Reference Note'}</span>
            </label>
            <input
              id="anke-chl-reason"
              type="text"
              class="anke-qt-input"
              data-chl-header="rejectionReason"
              value="${escapeAnkeHtml(draft.rejectionReason)}"
              placeholder="${isRejection ? 'Damaged / Spec mismatch / Excess qty' : 'Gate pass / Delivery note ref'}"
            />
          </div>
        </div>

        <div class="anke-chl-dispatch-strip">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-transporter"><span>Transporter Name</span></label>
            <input
              id="anke-chl-transporter"
              type="text"
              class="anke-qt-input"
              data-chl-header="transporterName"
              value="${escapeAnkeHtml(draft.transporterName)}"
              placeholder="e.g. VRL Logistics"
            />
          </div>
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-vehicle"><span>Vehicle No.</span></label>
            <input
              id="anke-chl-vehicle"
              type="text"
              class="anke-qt-input"
              data-chl-header="vehicleNo"
              value="${escapeAnkeHtml(draft.vehicleNo)}"
              placeholder="e.g. GJ03BW4521"
            />
          </div>
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-lr"><span>LR / Bilty No.</span></label>
            <input
              id="anke-chl-lr"
              type="text"
              class="anke-qt-input"
              data-chl-header="lrBiltyNo"
              value="${escapeAnkeHtml(draft.lrBiltyNo)}"
              placeholder="e.g. LR-884920"
            />
          </div>
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-chl-order-ref"><span>Order Ref</span></label>
            <input
              id="anke-chl-order-ref"
              type="text"
              class="anke-qt-input"
              data-chl-header="sourceOrderNo"
              value="${escapeAnkeHtml(draft.sourceOrderNo)}"
              placeholder="SO/PO Reference"
            />
          </div>
        </div>

        <div class="anke-qt-table-wrap">
          <table class="anke-qt-table">
            <thead>
              <tr>
                <th class="is-num">#</th>
                <th>Stock Item</th>
                <th>HSN/SAC</th>
                <th>Godown</th>
                <th>Batch No.</th>
                <th class="is-num">Qty</th>
                <th>Unit</th>
                <th class="is-num">Rate</th>
                <th class="is-num">Disc %</th>
                <th class="is-num">GST %</th>
                <th class="is-num">Taxable Value</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-add-row="1">
            + Add Line Item
          </button>
          <span class="anke-chl-meta">
            <span>Enter advances cells · Alt+C creates Party/Item · Ctrl+A saves stock-only challan</span>
          </span>
        </div>

        <div class="anke-qt-bottom-grid">
          <div class="anke-qt-terms-box">
            <div class="anke-qt-field">
              <label class="anke-qt-label" for="anke-chl-narration"><span>Narration / Logistics Notes</span></label>
              <textarea
                id="anke-chl-narration"
                class="anke-qt-textarea"
                rows="3"
                data-chl-header="narration"
                placeholder="Goods dispatched / received in good condition subject to final billing..."
              >${escapeAnkeHtml(draft.narration)}</textarea>
            </div>
            <div class="anke-chl-meta">
              <span><strong>Estimated Value in Words:</strong> ${escapeAnkeHtml(formatInvoiceAmountInWords(calc.grandTotal))}</span>
            </div>
          </div>

          <div class="anke-qt-summary-box">
            <div class="anke-qt-summary-row">
              <span>Taxable Subtotal</span>
              <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}</span>
            </div>
            ${taxSummaryHtml}
            <div class="anke-qt-summary-row">
              <span>Round Off (${calc.isRoundOffManual ? 'Manual' : 'Auto +/- ₹0.50'})</span>
              <input
                type="text"
                class="anke-qt-cell-input is-num"
                style="width:92px;border:1px solid var(--border-hairline);"
                data-chl-header="manualRoundOffOverride"
                value="${escapeAnkeHtml(calc.roundOff.toFixed(2))}"
                aria-label="Round Off"
              />
            </div>
            <div class="anke-qt-summary-row is-grand">
              <span>Estimated Challan Total</span>
              <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.grandTotal))}</span>
            </div>
          </div>
        </div>

        <div class="anke-qt-action-strip">
          <div class="anke-chl-meta">
            <span>Esc to Close · Alt+2 Duplicate · Ctrl+P Print Challan</span>
          </div>
          <div class="anke-qt-convert-actions">
            <button type="button" class="anke-btn anke-btn-secondary" data-chl-action="open-register">
              Pending Challans Register
            </button>
            <button type="button" class="anke-btn anke-btn-secondary" data-chl-action="print">
              Print (Ctrl+P)
            </button>
            <button type="button" class="anke-btn anke-btn-primary" data-chl-action="save">
              Save ${escapeAnkeHtml(getChallanDocumentTitle(draft.docType))} (Ctrl+A)
            </button>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderPendingChallansRegisterHtml(params: {
  summary: AnkeChallanRegisterSummary;
  filter: AnkeChallanRegisterFilter;
  visibleCount: number;
  selectedRows: readonly AnkeChallanWithPendingStatus[];
  activeRow: AnkeChallanWithPendingStatus | null;
}): string {
  const { summary, filter, visibleCount, selectedRows, activeRow } = params;

  let consolidationBarHtml = '';
  if (selectedRows.length > 0) {
    const check = validateChallansForConsolidation(selectedRows);
    const totalPendingVal = selectedRows.reduce(
      (acc, r) => roundToPaise(acc + r.pendingBillableValue),
      0
    );
    const targetBtnLabel =
      check.targetInvoiceType === 'F9_PURCHASE'
        ? `Consolidate into F9: Purchase (${selectedRows.length})`
        : `Consolidate into F8: Sales (${selectedRows.length})`;

    consolidationBarHtml = `
      <div class="anke-chl-consolidation-bar ${check.valid ? '' : 'is-conflict'}" data-chl-consolidation-bar="1">
        <div class="anke-chl-meta">
          <strong>${selectedRows.length} Challan(s) Selected</strong>
          <span aria-hidden="true">·</span>
          <span>Pending Value: <strong>${escapeAnkeHtml(formatInrAmount(totalPendingVal))}</strong></span>
          ${
            check.valid
              ? `<span aria-hidden="true">·</span><span>Party: <strong>${escapeAnkeHtml(check.partyLedgerName || '')}</strong></span>`
              : `<span aria-hidden="true">·</span><span style="color:var(--accent-maroon);font-weight:700;">${escapeAnkeHtml(check.error || '')}</span>`
          }
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="clear-selection">
            Clear Selection
          </button>
          <button
            type="button"
            class="anke-btn anke-btn-primary"
            data-chl-reg-action="consolidate-selected"
            ${check.valid ? '' : 'disabled'}
          >${escapeAnkeHtml(targetBtnLabel)}</button>
        </div>
      </div>
    `;
  } else if (activeRow) {
    const isDelivery = activeRow.challan.docType === 'DELIVERY_NOTE';
    const isBillable = activeRow.isBillableChallan;
    consolidationBarHtml = `
      <div class="anke-qt-convert-bar" data-chl-active-bar="1">
        <div class="anke-chl-meta">
          <strong>${escapeAnkeHtml(activeRow.challan.voucherNo)}</strong>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(activeRow.challan.partyLedgerName)}</span>
          <span aria-hidden="true">·</span>
          <span>Pending Billable: <strong>${activeRow.totalPendingBillableQty}</strong> / ${activeRow.totalChallanQty}</span>
          <span aria-hidden="true">·</span>
          <span>Press Space to multi-select challans</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="open-active">
            Alter (Enter)
          </button>
          ${
            isBillable
              ? `
                <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="record-rejection">
                  Record ${isDelivery ? 'Rejection In' : 'Rejection Out'}
                </button>
                <button type="button" class="anke-btn anke-btn-primary" data-chl-reg-action="bill-active">
                  Convert to ${isDelivery ? 'F8: Sales' : 'F9: Purchase'}
                </button>
              `
              : ''
          }
        </div>
      </div>
    `;
  }

  return `
    <div class="anke-chl-wrap" data-chl-screen="register">
      <div class="anke-qt-kpi-strip">
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Sales Bills Pending</span>
          <span class="anke-qt-kpi-value is-maroon">${summary.deliveryPendingCount} (${escapeAnkeHtml(formatInrAmount(summary.salesBillsPendingValue))})</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Purchase Bills Pending</span>
          <span class="anke-qt-kpi-value">${summary.receiptPendingCount} (${escapeAnkeHtml(formatInrAmount(summary.purchaseBillsPendingValue))})</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Rejections In / Out</span>
          <span class="anke-qt-kpi-value">${summary.rejectionsCount}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Fully Billed Challans</span>
          <span class="anke-qt-kpi-value is-ok">${summary.fullyBilledCount}</span>
        </div>
      </div>

      <div class="anke-qt-register-toolbar">
        <div class="anke-chl-meta">
          <strong>Pending Challans &amp; Bills-Pending Register</strong>
          <span aria-hidden="true">·</span>
          <span>Showing ${visibleCount} of ${summary.totalCount}</span>
          <span aria-hidden="true">·</span>
          <span>Filter: ${escapeAnkeHtml(filter.statusFilter)}</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="toggle-filters">
            Filters (Ctrl+F)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="export-csv">
            Export CSV (Alt+E)
          </button>
          <button type="button" class="anke-btn anke-btn-primary" data-chl-reg-action="new-delivery-note">
            + Delivery Note (Alt+F8)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-chl-reg-action="new-receipt-note">
            + Receipt Note (Alt+F9)
          </button>
        </div>
      </div>

      ${consolidationBarHtml}

      <div class="anke-qt-register-vtable" data-chl-vtable-host="1"></div>
    </div>
  `;
}

// ============================================================================
// 9. Interactive Challan & Rejection Screen (`openChallanOrRejectionScreen`)
// ============================================================================

export async function openChallanOrRejectionScreen(
  container: HTMLElement,
  options: OpenChallanScreenOptions = {}
): Promise<AnkeChallanScreenHandle> {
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

  let challanBundle = await loadChallansForFy(companyId, fyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso,
  });
  let ordersBundle = await loadOrdersForFy(companyId, fyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso,
  });

  const existingRow = options.challanId
    ? challanBundle.challans.find((c) => c.challan.id === options.challanId)
    : undefined;
  let existingRecord = existingRow?.challan;

  const initialDocType: AnkeChallanDocType =
    existingRecord?.docType ||
    options.initialDraft?.docType ||
    options.docType ||
    'DELIVERY_NOTE';

  let draft: AnkeChallanDraft;
  if (existingRecord) {
    draft = {
      id: existingRecord.id,
      docType: existingRecord.docType,
      voucherNo: existingRecord.voucherNo,
      seriesId: existingRecord.seriesId,
      date: existingRecord.date,
      partyLedgerId: existingRecord.partyLedgerId,
      partyLedgerName: existingRecord.partyLedgerName,
      partyGstin: existingRecord.partyGstin,
      placeOfSupplyCode: existingRecord.placeOfSupplyCode,
      sourceOrderId: existingRecord.sourceOrderId || '',
      sourceOrderNo: existingRecord.sourceOrderNo || '',
      originalChallanId: existingRecord.originalChallanId || '',
      originalChallanNo: existingRecord.originalChallanNo || '',
      transporterName: existingRecord.transporterName || '',
      vehicleNo: existingRecord.vehicleNo || '',
      lrBiltyNo: existingRecord.lrBiltyNo || '',
      rejectionReason: existingRecord.rejectionReason || '',
      manualRoundOffOverride: null,
      narration: existingRecord.narration,
      lines:
        existingRecord.lines.length > 0
          ? existingRecord.lines.map((ln) => ({
              id: ln.id,
              itemId: ln.itemId,
              itemName: ln.itemName,
              hsnSac: ln.hsnSac,
              godownId: ln.godownId,
              godownName: ln.godownName,
              batchNo: ln.batchNo,
              enableQuantity: ln.enableQuantity,
              enableGst: ln.enableGst,
              qty: ln.qty,
              unit: ln.unit,
              rate: ln.rate,
              discountPct: ln.discountPct,
              gstRate: ln.gstRate,
              sourceOrderLineId: ln.sourceOrderLineId,
              originalChallanLineId: ln.originalChallanLineId,
            }))
          : [createEmptyChallanLine()],
    };
  } else {
    const genNo = await generateNextVoucherNumber(
      companyId,
      mapDocTypeToNumberingCode(initialDocType),
      workingDate,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
    const base = createInitialChallanDraft(initialDocType, workingDate, genNo.voucherNumber, {
      placeOfSupplyCode: companyStateCode,
      seriesId: genNo.seriesId,
    });
    draft = {
      ...base,
      ...(options.initialDraft ?? {}),
      docType: initialDocType,
      voucherNo: options.initialDraft?.voucherNo || genNo.voucherNumber,
      lines:
        options.initialDraft?.lines && options.initialDraft.lines.length > 0
          ? options.initialDraft.lines.map((l) => createEmptyChallanLine(l))
          : base.lines,
    };
  }

  let activeRowIndex = 0;
  let shell: AnkeShellHandles | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let activeLookupHandle: AnkeFuzzySelectionHandle<unknown> | null = null;
  let activeLookupKind: 'PARTY' | 'ITEM' | 'GODOWN' | 'ORDER' | 'CHALLAN' | null = null;
  let activeLookupRow = 0;
  let destroyed = false;

  const closeLookupDrawer = (): void => {
    if (activeLookupHandle) {
      activeLookupHandle.destroy();
      activeLookupHandle = null;
    }
    activeLookupKind = null;
    shell?.updateLeftDrawer({ open: false });
  };

  const getPartyBalanceLabel = (): string => {
    const ledger = ledgers.find((l) => l.id === draft.partyLedgerId);
    if (!ledger) return 'Alt+C create';
    const bal = computeLivePartyBalance(ledger, challanBundle.allVouchers);
    return `Cur Bal: ${formatInrAmount(bal.amount)} ${bal.side}`;
  };

  const openPartyLookup = (query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'PARTY';
    const invType: AnkeInvoiceVoucherType = isSalesSideDocType(draft.docType)
      ? 'F8_SALES'
      : 'F9_PURCHASE';
    const eligibleRaw = filterPartyLedgersForInvoice(invType, ledgers, groups);
    const eligible = eligibleRaw.length > 0 ? eligibleRaw : ledgers;

    shell.updateLeftDrawer({
      open: true,
      title: isSalesSideDocType(draft.docType) ? 'Select Customer' : 'Select Supplier',
      subtitle: 'Enter to pick · Alt+C new ledger · Esc close',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(
      shell.leftDrawerBodyEl,
      eligible,
      {
        title: 'Party Accounts',
        overlayMode: 'inline',
        query,
        getLabel: (l) => l.name,
        getSubtitle: (l) =>
          [l.gstin || 'Unregistered', l.stateName || ''].filter(Boolean).join(' · '),
        searchFields: (l) => [l.name, l.alias || '', l.gstin || '', l.stateName || ''],
        getContextHint: (l): AnkeFuzzyContextHint => {
          const bal = computeLivePartyBalance(l, challanBundle.allVouchers);
          return {
            title: l.name,
            liveBalance: `${formatInrAmount(bal.amount)} ${bal.side}`,
            lines: [
              { label: 'GSTIN', value: l.gstin || 'Unregistered' },
              {
                label: 'State',
                value: resolveIndianStateLabel(l.stateCode || companyStateCode),
              },
            ],
          };
        },
        onSelect: (ledger) => {
          draft.partyLedgerId = ledger.id;
          draft.partyLedgerName = ledger.name;
          draft.partyGstin = ledger.gstin || '';
          if (ledger.stateCode) draft.placeOfSupplyCode = ledger.stateCode;
          closeLookupDrawer();
          renderScreen('item-0');
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openOrderLookup = (query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'ORDER';

    const wantedType = draft.docType === 'RECEIPT_NOTE' ? 'PURCHASE_ORDER' : 'SALES_ORDER';
    const pendingOrders = ordersBundle.orders.filter(
      (o) =>
        o.order.orderType === wantedType &&
        o.totalPendingQty > 0 &&
        o.effectiveStatus !== 'CANCELLED'
    );

    shell.updateLeftDrawer({
      open: true,
      title: wantedType === 'SALES_ORDER' ? 'Pending Sales Orders' : 'Pending Purchase Orders',
      subtitle: 'Auto-fills party, godown & pending quantities',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeOrderWithFulfillment>(
      shell.leftDrawerBodyEl,
      pendingOrders,
      {
        title: 'Pending Orders',
        overlayMode: 'inline',
        query,
        getLabel: (o) => `${o.order.voucherNo} · ${o.order.partyLedgerName}`,
        getSubtitle: (o) =>
          `Pending: ${o.totalPendingQty} · Due ${formatDisplayDate(o.earliestPendingDueDate)}`,
        searchFields: (o) => [o.order.voucherNo, o.order.partyLedgerName, o.order.referenceNo || ''],
        onSelect: (ord) => {
          draft.sourceOrderId = ord.order.id;
          draft.sourceOrderNo = ord.order.voucherNo;
          draft.partyLedgerId = ord.order.partyLedgerId;
          draft.partyLedgerName = ord.order.partyLedgerName;
          draft.partyGstin = ord.order.partyGstin || '';
          draft.placeOfSupplyCode = ord.order.placeOfSupplyCode || companyStateCode;
          draft.lines = ord.lines
            .filter((ln) => ln.pendingQty > 0)
            .map((ln) =>
              createEmptyChallanLine({
                itemId: ln.itemId,
                itemName: ln.itemName,
                hsnSac: ln.hsnSac,
                godownId: ln.godownId,
                godownName: ln.godownName,
                qty: ln.pendingQty,
                unit: ln.unit,
                rate: ln.rate,
                discountPct: ln.discountPct,
                gstRate: ln.gstRate,
                sourceOrderLineId: ln.lineId,
              })
            );
          if (draft.lines.length === 0) draft.lines = [createEmptyChallanLine()];
          closeLookupDrawer();
          renderScreen('qty-0');
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openOriginalChallanLookup = (query = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'CHALLAN';

    const wantedType: AnkeChallanDocType =
      draft.docType === 'REJECTION_IN' ? 'DELIVERY_NOTE' : 'RECEIPT_NOTE';
    const openChallans = challanBundle.challans.filter(
      (c) => c.challan.docType === wantedType && c.isBillableChallan
    );

    shell.updateLeftDrawer({
      open: true,
      title:
        wantedType === 'DELIVERY_NOTE'
          ? 'Select Original Delivery Note'
          : 'Select Original Receipt Note',
      subtitle: 'Auto-fills pending unbilled items for rejection',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeChallanWithPendingStatus>(
      shell.leftDrawerBodyEl,
      openChallans,
      {
        title: 'Pending Challans',
        overlayMode: 'inline',
        query,
        getLabel: (c) => `${c.challan.voucherNo} · ${c.challan.partyLedgerName}`,
        getSubtitle: (c) =>
          `Pending: ${c.totalPendingBillableQty} · ${formatDisplayDate(c.challan.date)}`,
        searchFields: (c) => [c.challan.voucherNo, c.challan.partyLedgerName],
        onSelect: (orig) => {
          draft.originalChallanId = orig.challan.id;
          draft.originalChallanNo = orig.challan.voucherNo;
          draft.sourceOrderId = orig.challan.sourceOrderId || '';
          draft.sourceOrderNo = orig.challan.sourceOrderNo || '';
          draft.partyLedgerId = orig.challan.partyLedgerId;
          draft.partyLedgerName = orig.challan.partyLedgerName;
          draft.partyGstin = orig.challan.partyGstin || '';
          draft.placeOfSupplyCode = orig.challan.placeOfSupplyCode || companyStateCode;
          draft.lines = orig.lines
            .filter((ln) => ln.pendingBillableQty > 0)
            .map((ln) =>
              createEmptyChallanLine({
                itemId: ln.itemId,
                itemName: ln.itemName,
                hsnSac: ln.hsnSac,
                godownId: ln.godownId,
                godownName: ln.godownName,
                batchNo: ln.batchNo,
                qty: ln.pendingBillableQty,
                unit: ln.unit,
                rate: ln.rate,
                discountPct: ln.discountPct,
                gstRate: ln.gstRate,
                sourceOrderLineId: ln.sourceOrderLineId,
                originalChallanLineId: ln.lineId,
              })
            );
          if (draft.lines.length === 0) draft.lines = [createEmptyChallanLine()];
          closeLookupDrawer();
          renderScreen('qty-0');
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
      subtitle: 'Stock updates immediately at selected location',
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
          renderScreen(`qty-${rowIdx}`);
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
    const stockBalances = computeLiveStockBalances(stockItems, challanBundle.allVouchers);

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item',
      subtitle: 'Enter to pick · Alt+C new item · Esc close',
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeStockItemRecord>(
      shell.leftDrawerBodyEl,
      stockItems,
      {
        title: 'Stock Items',
        overlayMode: 'inline',
        query,
        getLabel: (it) => it.name,
        getSubtitle: (it) => `${it.hsn || 'No HSN'} · GST ${it.gstRate}% · ${it.unit}`,
        searchFields: (it) => [it.name, it.sku || '', it.alias || '', it.hsn || ''],
        getContextHint: (it): AnkeFuzzyContextHint => {
          const avail = stockBalances.get(it.id) ?? 0;
          const last = draft.partyLedgerId
            ? lookupLastRateForPartyItem(
                challanBundle.allVouchers,
                draft.partyLedgerId,
                it.id,
                isSalesSideDocType(draft.docType) ? 'F8_SALES' : 'F9_PURCHASE'
              )
            : null;
          return {
            title: it.name,
            liveBalance: `${avail} ${it.unit}`,
            lastRate: last
              ? `${formatInrAmount(last.rate)} (${last.voucherNo})`
              : formatInrAmount(
                  isSalesSideDocType(draft.docType) ? it.saleRate : it.purchaseRate
                ),
            lines: [
              { label: 'HSN / SAC', value: it.hsn || 'N/A' },
              { label: 'GST Slab', value: `${it.gstRate}%` },
            ],
          };
        },
        onSelect: (item) => {
          const line = draft.lines[rowIdx];
          if (line) {
            line.itemId = item.id;
            line.itemName = item.name;
            line.hsnSac = item.hsn || '';
            line.unit = normalizeStockUnit(item.unit);
            line.enableQuantity = item.enableQuantity;
            line.enableGst = item.enableGst;
            line.gstRate = normalizeGstRate(item.gstRate);
            const last = draft.partyLedgerId
              ? lookupLastRateForPartyItem(
                  challanBundle.allVouchers,
                  draft.partyLedgerId,
                  item.id,
                  isSalesSideDocType(draft.docType) ? 'F8_SALES' : 'F9_PURCHASE'
                )
              : null;
            line.rate =
              last?.rate ??
              (isSalesSideDocType(draft.docType) ? item.saleRate : item.purchaseRate) ??
              0;
          }
          closeLookupDrawer();
          renderScreen(`qty-${rowIdx}`);
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const handleSave = async (): Promise<SaveChallanResult> => {
    const res = await saveChallanOrRejectionVoucher(companyId, draft, {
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
    if (!res.success || !res.challan) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(res.error || 'Could not save challan.', 'error', 2000);
      }
      return res;
    }

    existingRecord = res.challan;
    draft.id = res.challan.id;
    draft.voucherNo = res.challan.voucherNo;
    challanBundle = await loadChallansForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    ordersBundle = await loadOrdersForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    options.onSaved?.(res.challan);
    renderScreen();
    return res;
  };

  const switchDocType = async (nextType: AnkeChallanDocType): Promise<void> => {
    if (draft.docType === nextType && !existingRecord) return;
    existingRecord = undefined;
    const genNo = await generateNextVoucherNumber(
      companyId,
      mapDocTypeToNumberingCode(nextType),
      draft.date,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
    draft = createInitialChallanDraft(nextType, draft.date, genNo.voucherNumber, {
      placeOfSupplyCode: companyStateCode,
      seriesId: genNo.seriesId,
    });
    activeRowIndex = 0;
    closeLookupDrawer();
    renderScreen('party');
  };

  const duplicateCurrent = async (): Promise<void> => {
    const genNo = await generateNextVoucherNumber(
      companyId,
      mapDocTypeToNumberingCode(draft.docType),
      draft.date,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
    existingRecord = undefined;
    draft = duplicateChallanDraft(draft, genNo.voucherNumber, draft.date);
    renderScreen('party');
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Duplicated into fresh draft ${genNo.voucherNumber}.`, 'info', 2000);
    }
  };

  const sidebarSections: AnkeSidebarSection[] = [
    {
      title: 'Challans & Rejections',
      items: [
        {
          id: 'delivery-note',
          label: 'Delivery Note',
          shortcut: 'Alt+F8',
          active: draft.docType === 'DELIVERY_NOTE',
          onClick: () => void switchDocType('DELIVERY_NOTE'),
        },
        {
          id: 'receipt-note',
          label: 'Receipt Note',
          shortcut: 'Alt+F9',
          active: draft.docType === 'RECEIPT_NOTE',
          onClick: () => void switchDocType('RECEIPT_NOTE'),
        },
        {
          id: 'rejection-in',
          label: 'Rejection In',
          shortcut: 'Ctrl+F6',
          active: draft.docType === 'REJECTION_IN',
          onClick: () => void switchDocType('REJECTION_IN'),
        },
        {
          id: 'rejection-out',
          label: 'Rejection Out',
          shortcut: 'Ctrl+F5',
          active: draft.docType === 'REJECTION_OUT',
          onClick: () => void switchDocType('REJECTION_OUT'),
        },
        {
          id: 'pending-challans',
          label: 'Pending Challans',
          shortcut: 'Bills',
          onClick: () => options.onOpenRegister?.(),
        },
      ],
    },
  ];

  shell = renderAnkeShell({
    container,
    screenBadge: getChallanScreenHeading(draft.docType).toUpperCase(),
    screenTitle: companyName,
    alterationBadge: Boolean(existingRecord),
    topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Stock Only (Challan)</span>`,
    topbarShortcuts: [
      {
        id: 'chl-date',
        label: 'Date',
        shortcut: 'F2',
        variant: 'topbar',
        onClick: () => container.querySelector<HTMLInputElement>('#anke-chl-date')?.focus(),
      },
      {
        id: 'chl-dup',
        label: 'Duplicate',
        shortcut: 'Alt+2',
        variant: 'topbar',
        onClick: () => void duplicateCurrent(),
      },
      {
        id: 'chl-reg',
        label: 'Pending Challans',
        variant: 'topbar',
        onClick: () => options.onOpenRegister?.(),
      },
    ],
    sidebarSections,
    mainHtml: '',
    footerLeftHtml:
      '<span>↑↓←→: Navigate · Enter: Next/Pick · Alt+F8/F9: Delivery/Receipt · Alt+C: Quick Create · Ctrl+A: Save · Esc: Back</span>',
    footerActions: [
      {
        id: 'chl-back',
        label: 'Back (Esc)',
        variant: 'secondary',
        onClick: () => options.onClose?.(),
      },
      {
        id: 'chl-save',
        label: existingRecord ? 'Update (Ctrl+A)' : 'Save (Ctrl+A)',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
    ],
  });

  const renderScreen = (focusKey?: string): void => {
    if (destroyed || !shell?.mainEl) return;
    const mainEl = shell.mainEl;
    const calc = calculateChallanTotals(draft, { companyStateCode, f11 });
    mainEl.innerHTML = renderChallanScreenHtml({
      draft,
      calc,
      activeRowIndex,
      partyBalanceLabel: getPartyBalanceLabel(),
      isAlteration: Boolean(existingRecord),
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-chl-switch-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.chlSwitchType as AnkeChallanDocType;
        void switchDocType(next);
      });
    });

    mainEl.querySelector('[data-chl-add-row]')?.addEventListener('click', () => {
      draft.lines.push(createEmptyChallanLine());
      activeRowIndex = draft.lines.length - 1;
      renderScreen(`item-${activeRowIndex}`);
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-chl-remove-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.chlRemoveRow);
        if (draft.lines.length > 1) {
          draft.lines.splice(idx, 1);
          activeRowIndex = Math.max(0, Math.min(activeRowIndex, draft.lines.length - 1));
          renderScreen();
        }
      });
    });

    mainEl.querySelector('[data-chl-action="save"]')?.addEventListener('click', () => {
      void handleSave();
    });
    mainEl
      .querySelector('[data-chl-action="open-register"]')
      ?.addEventListener('click', () => options.onOpenRegister?.());
    mainEl.querySelector('[data-chl-action="print"]')?.addEventListener('click', () => {
      if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
    });

    mainEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-chl-header]')
      .forEach((el) => {
        const field = el.dataset.chlHeader as keyof AnkeChallanDraft;
        el.addEventListener('focus', () => {
          const lookup = el.dataset.ankeLookup;
          if (lookup === 'party') openPartyLookup(el.value);
          else if (lookup === 'order') openOrderLookup(el.value);
          else if (lookup === 'challan') openOriginalChallanLookup(el.value);
          else closeLookupDrawer();
        });
        el.addEventListener('input', () => {
          const lookup = el.dataset.ankeLookup;
          if (lookup === 'party' && activeLookupKind === 'PARTY') {
            activeLookupHandle?.setQuery(el.value);
          } else if (lookup === 'order' && activeLookupKind === 'ORDER') {
            activeLookupHandle?.setQuery(el.value);
          } else if (lookup === 'challan' && activeLookupKind === 'CHALLAN') {
            activeLookupHandle?.setQuery(el.value);
          }
          if (field === 'manualRoundOffOverride') {
            const parsed = Number(el.value);
            draft.manualRoundOffOverride = Number.isFinite(parsed) ? roundToPaise(parsed) : null;
          } else {
            (draft as unknown as Record<string, unknown>)[field] = el.value;
          }
        });
        el.addEventListener('change', () => {
          if (field === 'date') {
            const parsed = parseSmartDate(el.value, draft.date);
            if (parsed) draft.date = parsed;
          } else if (field === 'placeOfSupplyCode') {
            draft.placeOfSupplyCode = el.value;
          }
          renderScreen();
        });
      });

    mainEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-chl-field]')
      .forEach((el) => {
        const rowIdx = Number(el.dataset.chlRow);
        const field = el.dataset.chlField as keyof AnkeChallanEntryLine;
        el.addEventListener('focus', () => {
          activeRowIndex = rowIdx;
          const lookup = el.dataset.ankeLookup;
          if (lookup === 'item') openItemLookup(rowIdx, el.value);
          else if (lookup === 'godown') openGodownLookup(rowIdx, el.value);
          else closeLookupDrawer();
        });
        el.addEventListener('input', () => {
          const line = draft.lines[rowIdx];
          if (!line) return;
          if (el.dataset.ankeLookup === 'item' && activeLookupKind === 'ITEM') {
            activeLookupHandle?.setQuery(el.value);
          } else if (el.dataset.ankeLookup === 'godown' && activeLookupKind === 'GODOWN') {
            activeLookupHandle?.setQuery(el.value);
          }
          if (
            field === 'itemName' ||
            field === 'hsnSac' ||
            field === 'godownName' ||
            field === 'batchNo'
          ) {
            line[field] = el.value;
          }
        });
        el.addEventListener('change', () => {
          const line = draft.lines[rowIdx];
          if (!line) return;
          if (field === 'qty' || field === 'rate' || field === 'discountPct') {
            const evaluated = evaluateMathInput(el.value);
            const num = evaluated !== null ? evaluated : Number(el.value) || 0;
            line[field] = roundToPaise(Math.max(0, num));
          } else if (field === 'unit') {
            line.unit = normalizeStockUnit(el.value);
          } else if (field === 'gstRate') {
            line.gstRate = normalizeGstRate(Number(el.value));
          }
          renderScreen();
        });
      });

    if (focusKey === 'party') {
      mainEl.querySelector<HTMLInputElement>('#anke-chl-party')?.focus();
    } else if (focusKey?.startsWith('item-')) {
      const idx = Number(focusKey.slice(5));
      mainEl
        .querySelector<HTMLInputElement>(`[data-chl-field="itemName"][data-chl-row="${idx}"]`)
        ?.focus();
    } else if (focusKey?.startsWith('qty-')) {
      const idx = Number(focusKey.slice(4));
      mainEl
        .querySelector<HTMLInputElement>(`[data-chl-field="qty"][data-chl-row="${idx}"]`)
        ?.focus();
    }
  };

  kbController = attachUniversalAnkeKeyboard(container, {
    screenName: getChallanScreenHeading(draft.docType),
    companyId,
    onSave: () => void handleSave(),
    onEscape: () => {
      if (activeLookupHandle) {
        closeLookupDrawer();
        return;
      }
      options.onClose?.();
    },
    onCreateMaster: (activeEl) => {
      const lookup = activeEl?.getAttribute('data-anke-lookup');
      if (activeLookupKind === 'ITEM' || lookup === 'item') {
        const targetRow = Number(activeEl?.getAttribute('data-chl-row') ?? activeLookupRow);
        void openInlineAltCStockItemModal({
          companyId,
          vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
        }).then(async (created) => {
          if (!created) return;
          stockItems = await loadAllStockItems(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          });
          const line = draft.lines[targetRow];
          if (line) {
            line.itemId = created.id;
            line.itemName = created.name;
            line.hsnSac = created.hsn || '';
            line.unit = normalizeStockUnit(created.unit || 'NOS');
            line.gstRate = normalizeGstRate(created.gstRate);
            line.rate = roundToPaise(
              isSalesSideDocType(draft.docType)
                ? created.saleRate || 0
                : created.purchaseRate || created.saleRate || 0
            );
          }
          closeLookupDrawer();
          renderScreen(`qty-${targetRow}`);
        });
      } else {
        void openInlineAltCLedgerModal({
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
            if (created.stateCode) draft.placeOfSupplyCode = created.stateCode;
            closeLookupDrawer();
            renderScreen('item-0');
          },
        });
      }
    },
    onDateShortcut: () => {
      container.querySelector<HTMLInputElement>('#anke-chl-date')?.focus();
    },
    onDuplicate: () => void duplicateCurrent(),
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
    getCurrentIsoDate: () => draft.date,
    getFyStart: () => fyKey,
  });

  renderScreen('party');

  return {
    getDraft: () => ({ ...draft, lines: draft.lines.map((l) => ({ ...l })) }),
    getCalculation: () => calculateChallanTotals(draft, { companyStateCode, f11 }),
    save: () => handleSave(),
    switchDocType: (nextType) => switchDocType(nextType),
    duplicateCurrent: () => duplicateCurrent(),
    destroy: () => {
      destroyed = true;
      closeLookupDrawer();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}

// ============================================================================
// 10. Virtual-Scrolled Pending Challans Register (`openPendingChallansRegister`)
// ============================================================================

export async function openPendingChallansRegister(
  container: HTMLElement,
  options: OpenPendingChallansRegisterOptions = {}
): Promise<AnkePendingChallansRegisterHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  let allRows: AnkeChallanWithPendingStatus[] = [];
  let visibleRows: AnkeChallanWithPendingStatus[] = [];
  let filter: AnkeChallanRegisterFilter = {
    statusFilter: options.initialFilter?.statusFilter ?? 'ALL',
    searchQuery: options.initialFilter?.searchQuery ?? '',
  };
  const selectedIds = new Set<string>();
  let activeRowIndex = 0;
  let filterDrawerOpen = false;
  let destroyed = false;

  let shell: AnkeShellHandles | null = null;
  let vTable: AnkeVirtualTableHandle<AnkeChallanWithPendingStatus> | null = null;
  let kbController: AnkeKeyboardController | null = null;

  const getActiveRow = (): AnkeChallanWithPendingStatus | null =>
    visibleRows[activeRowIndex] ?? null;

  const getSelectedRows = (): AnkeChallanWithPendingStatus[] =>
    allRows.filter((r) => selectedIds.has(r.challan.id));

  const toggleSelectChallan = (challanId: string): void => {
    const row = allRows.find((r) => r.challan.id === challanId);
    if (!row || !row.isBillableChallan) return;
    if (selectedIds.has(challanId)) {
      selectedIds.delete(challanId);
    } else {
      selectedIds.add(challanId);
    }
    renderRegister();
  };

  const triggerExportCsv = (): void => {
    const csv = exportChallansRegisterToCsv(visibleRows);
    if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Anke_Pending_Challans_${fyKey}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Exported ${visibleRows.length} challan record(s) to CSV.`, 'success', 2000);
    }
  };

  const runConsolidate = async (
    ids: string[],
    extraOpts: ConsolidateChallansOptions = {}
  ): Promise<ConsolidateChallansResult> => {
    const res = await consolidateChallansToInvoice(companyId, ids, {
      vault,
      fyKey,
      companyName,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      ownerPinOverrideVerified: options.ownerPinOverrideVerified,
      referenceTodayIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      silentToast: options.silentToast,
      container: extraOpts.persistInvoiceDirectly ? undefined : container,
      onInvoiceSaved: (inv) => {
        selectedIds.clear();
        options.onInvoiceCreated?.(inv, ids);
      },
      ...extraOpts,
    });
    if (!res.success && !options.silentToast && typeof document !== 'undefined') {
      showToast(res.error || 'Could not consolidate challans.', 'error', 2000);
    }
    return res;
  };

  const openFilterDrawer = (): void => {
    if (!shell?.leftDrawerBodyEl) return;
    filterDrawerOpen = true;
    shell.updateLeftDrawer({
      open: true,
      title: 'Filter Pending Challans',
      subtitle: 'Sales/Purchase Bills Pending & Rejections',
      onCloseClick: () => {
        filterDrawerOpen = false;
        shell?.updateLeftDrawer({ open: false });
      },
    });

    const facets: Array<{ key: AnkeChallanRegisterFilterKey; label: string }> = [
      { key: 'ALL', label: 'All Challans' },
      { key: 'DELIVERY_PENDING', label: 'Delivery Notes — Sales Bills Pending' },
      { key: 'RECEIPT_PENDING', label: 'Receipt Notes — Purchase Bills Pending' },
      { key: 'REJECTIONS', label: 'Rejection In / Out' },
      { key: 'FULLY_BILLED', label: 'Fully Billed' },
    ];

    shell.leftDrawerBodyEl.innerHTML = `
      <div class="anke-qt-filter-panel">
        <div class="anke-qt-field">
          <label class="anke-qt-label" for="anke-chl-search"><span>Fuzzy Search</span></label>
          <input
            id="anke-chl-search"
            type="text"
            class="anke-qt-input"
            value="${escapeAnkeHtml(filter.searchQuery)}"
            placeholder="Challan no, party, vehicle, item..."
          />
        </div>
        <div class="anke-qt-field">
          <span class="anke-qt-label">View</span>
          <div style="display:flex;flex-direction:column;gap:4px;">
            ${facets
              .map(
                (f) => `
                  <button
                    type="button"
                    class="anke-btn ${
                      filter.statusFilter === f.key ? 'anke-btn-primary' : 'anke-btn-secondary'
                    }"
                    style="justify-content:flex-start;text-align:left;"
                    data-chl-facet="${f.key}"
                  >${escapeAnkeHtml(f.label)}</button>
                `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    const searchInput = shell.leftDrawerBodyEl.querySelector<HTMLInputElement>('#anke-chl-search');
    searchInput?.focus();
    searchInput?.addEventListener('input', () => {
      filter.searchQuery = searchInput.value;
      renderRegister();
    });

    shell.leftDrawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-chl-facet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filter.statusFilter = btn.dataset.chlFacet as AnkeChallanRegisterFilterKey;
        renderRegister();
        openFilterDrawer();
      });
    });
  };

  const columns: AnkeVirtualColumn<AnkeChallanWithPendingStatus>[] = [
    {
      key: 'select',
      label: '✓',
      align: 'center',
      renderCell: (r) => {
        if (!r.isBillableChallan) return '<span style="color:var(--text-charcoal-muted);">—</span>';
        const checked = selectedIds.has(r.challan.id);
        return `<span class="anke-chl-check-cell ${checked ? 'is-checked' : ''}" data-chl-toggle-id="${escapeAnkeHtml(
          r.challan.id
        )}">${checked ? '✓' : ''}</span>`;
      },
    },
    {
      key: 'voucherNo',
      label: 'Challan No.',
      renderCell: (r) => `<strong>${escapeAnkeHtml(r.challan.voucherNo)}</strong>`,
    },
    {
      key: 'docType',
      label: 'Type',
      renderCell: (r) => escapeAnkeHtml(getChallanDocumentTitle(r.challan.docType)),
    },
    {
      key: 'date',
      label: 'Date',
      renderCell: (r) => escapeAnkeHtml(formatDisplayDate(r.challan.date)),
    },
    {
      key: 'party',
      label: 'Party A/c Name',
      renderCell: (r) => escapeAnkeHtml(r.challan.partyLedgerName),
    },
    {
      key: 'qty',
      label: 'Pending / Net',
      align: 'right',
      numeric: true,
      renderCell: (r) =>
        isRejectionDocType(r.challan.docType)
          ? `<span class="anke-num">${r.totalRejectedQty} returned</span>`
          : `<span class="anke-num"><strong>${r.totalPendingBillableQty}</strong> / ${r.totalChallanQty}${
              r.totalRejectedQty > 0 ? ` (-${r.totalRejectedQty})` : ''
            }</span>`,
    },
    {
      key: 'pendingVal',
      label: 'Pending Value',
      align: 'right',
      numeric: true,
      renderCell: (r) =>
        `<span class="anke-num">${escapeAnkeHtml(formatInrAmount(r.pendingBillableValue))}</span>`,
    },
    {
      key: 'status',
      label: 'Status',
      renderCell: (r) => {
        const cls =
          r.effectiveStatus === 'BILLED' || r.effectiveStatus === 'FULLY_REJECTED'
            ? 'is-billed'
            : r.effectiveStatus === 'PARTIAL'
            ? 'is-partial'
            : r.effectiveStatus === 'REJECTION_RECORD'
            ? 'is-rejection'
            : 'is-pending';
        return `<span class="anke-chl-status-text ${cls}">${escapeAnkeHtml(r.statusLabel)}</span>`;
      },
    },
  ];

  shell = renderAnkeShell({
    container,
    screenBadge: 'PENDING CHALLANS REGISTER',
    screenTitle: companyName,
    topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Sales &amp; Purchase Bills Pending</span>`,
    topbarShortcuts: [
      {
        id: 'new-dn',
        label: '+ Delivery Note',
        shortcut: 'Alt+F8',
        variant: 'topbar',
        onClick: () => options.onOpenChallan?.('DELIVERY_NOTE'),
      },
      {
        id: 'new-rn',
        label: '+ Receipt Note',
        shortcut: 'Alt+F9',
        variant: 'topbar',
        onClick: () => options.onOpenChallan?.('RECEIPT_NOTE'),
      },
      {
        id: 'csv',
        label: 'Export CSV',
        shortcut: 'Alt+E',
        variant: 'topbar',
        onClick: () => triggerExportCsv(),
      },
    ],
    sidebarSections: [
      {
        title: 'Bills Pending',
        items: [
          {
            id: 'f-all',
            label: 'All Challans',
            active: filter.statusFilter === 'ALL',
            onClick: () => {
              filter.statusFilter = 'ALL';
              renderRegister();
            },
          },
          {
            id: 'f-del',
            label: 'Sales Bills Pending',
            shortcut: 'Alt+F8',
            active: filter.statusFilter === 'DELIVERY_PENDING',
            onClick: () => {
              filter.statusFilter = 'DELIVERY_PENDING';
              renderRegister();
            },
          },
          {
            id: 'f-rec',
            label: 'Purchase Bills Pending',
            shortcut: 'Alt+F9',
            active: filter.statusFilter === 'RECEIPT_PENDING',
            onClick: () => {
              filter.statusFilter = 'RECEIPT_PENDING';
              renderRegister();
            },
          },
          {
            id: 'f-rej',
            label: 'Rejection In / Out',
            active: filter.statusFilter === 'REJECTIONS',
            onClick: () => {
              filter.statusFilter = 'REJECTIONS';
              renderRegister();
            },
          },
          {
            id: 'f-billed',
            label: 'Fully Billed',
            active: filter.statusFilter === 'FULLY_BILLED',
            onClick: () => {
              filter.statusFilter = 'FULLY_BILLED';
              renderRegister();
            },
          },
        ],
      },
    ],
    leftDrawer: {
      open: filterDrawerOpen,
      title: 'Filter Pending Challans',
      subtitle: 'Sales/Purchase Bills Pending & Rejections',
      onCloseClick: () => {
        filterDrawerOpen = false;
        shell?.updateLeftDrawer({ open: false });
      },
    },
    mainHtml: '',
    footerLeftHtml:
      '<span>↑↓: Highlight · Space: Multi-Select for Billing · Enter: Alter · Ctrl+F: Filters · Alt+E: CSV · Esc: Back</span>',
    footerActions: [
      {
        id: 'chl-reg-back',
        label: 'Back (Esc)',
        variant: 'secondary',
        onClick: () => options.onClose?.(),
      },
    ],
  });

  const renderRegister = (): void => {
    if (destroyed || !shell?.mainEl) return;
    const mainEl = shell.mainEl;
    const summary = computeChallanRegisterSummary(allRows);
    visibleRows = filterChallansForRegister(allRows, filter);
    if (activeRowIndex >= visibleRows.length) {
      activeRowIndex = Math.max(0, visibleRows.length - 1);
    }

    mainEl.innerHTML = renderPendingChallansRegisterHtml({
      summary,
      filter,
      visibleCount: visibleRows.length,
      selectedRows: getSelectedRows(),
      activeRow: getActiveRow(),
    });

    const host = mainEl.querySelector<HTMLElement>('[data-chl-vtable-host]');
    if (vTable) {
      vTable.destroy();
      vTable = null;
    }

    if (host) {
      if (visibleRows.length === 0) {
        host.innerHTML = `
          <div class="anke-empty-state" style="padding:36px 24px;text-align:center;">
            <p style="margin:0 0 12px;font-size:14px;color:var(--text-charcoal-muted);">
              No Delivery Notes, Receipt Notes, or Rejections match this filter yet.
            </p>
            <div style="display:inline-flex;gap:8px;">
              <button type="button" class="anke-btn anke-btn-primary" data-chl-empty-dn="1">
                Press Alt+F8 for Delivery Note
              </button>
              <button type="button" class="anke-btn anke-btn-secondary" data-chl-empty-rn="1">
                Press Alt+F9 for Receipt Note
              </button>
            </div>
          </div>
        `;
        host
          .querySelector('[data-chl-empty-dn]')
          ?.addEventListener('click', () => options.onOpenChallan?.('DELIVERY_NOTE'));
        host
          .querySelector('[data-chl-empty-rn]')
          ?.addEventListener('click', () => options.onOpenChallan?.('RECEIPT_NOTE'));
      } else {
        vTable = createVirtualScrollTable<AnkeChallanWithPendingStatus>(host, {
          items: visibleRows,
          columns,
          rowHeight: 40,
          viewportHeight: 420,
          initialActiveIndex: activeRowIndex,
          ariaLabel: 'Anke Cloud OS Pending Challans Register',
          onActiveIndexChange: (idx) => {
            activeRowIndex = idx;
          },
          onSelectRow: (r) => {
            options.onOpenChallan?.(r.challan.docType, r.challan.id);
          },
          onAlterRow: (r) => {
            options.onOpenChallan?.(r.challan.docType, r.challan.id);
          },
          onEscape: () => options.onClose?.(),
        });

        host.addEventListener('click', (ev: MouseEvent) => {
          const target = ev.target as HTMLElement | null;
          const toggleEl = target?.closest<HTMLElement>('[data-chl-toggle-id]');
          if (toggleEl?.dataset.chlToggleId) {
            ev.stopPropagation();
            toggleSelectChallan(toggleEl.dataset.chlToggleId);
          }
        });
      }
    }

    mainEl
      .querySelector('[data-chl-reg-action="toggle-filters"]')
      ?.addEventListener('click', () => openFilterDrawer());
    mainEl
      .querySelector('[data-chl-reg-action="export-csv"]')
      ?.addEventListener('click', () => triggerExportCsv());
    mainEl
      .querySelector('[data-chl-reg-action="new-delivery-note"]')
      ?.addEventListener('click', () => options.onOpenChallan?.('DELIVERY_NOTE'));
    mainEl
      .querySelector('[data-chl-reg-action="new-receipt-note"]')
      ?.addEventListener('click', () => options.onOpenChallan?.('RECEIPT_NOTE'));
    mainEl
      .querySelector('[data-chl-reg-action="clear-selection"]')
      ?.addEventListener('click', () => {
        selectedIds.clear();
        renderRegister();
      });
    mainEl
      .querySelector('[data-chl-reg-action="consolidate-selected"]')
      ?.addEventListener('click', () => {
        void runConsolidate(Array.from(selectedIds));
      });
    mainEl
      .querySelector('[data-chl-reg-action="open-active"]')
      ?.addEventListener('click', () => {
        const active = getActiveRow();
        if (active) options.onOpenChallan?.(active.challan.docType, active.challan.id);
      });
    mainEl
      .querySelector('[data-chl-reg-action="bill-active"]')
      ?.addEventListener('click', () => {
        const active = getActiveRow();
        if (active) void runConsolidate([active.challan.id]);
      });
    mainEl
      .querySelector('[data-chl-reg-action="record-rejection"]')
      ?.addEventListener('click', () => {
        const active = getActiveRow();
        if (!active) return;
        const rejType: AnkeChallanDocType =
          active.challan.docType === 'DELIVERY_NOTE' ? 'REJECTION_IN' : 'REJECTION_OUT';
        options.onOpenChallan?.(rejType);
      });
  };

  const refresh = async (): Promise<void> => {
    const bundle = await loadChallansForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    allRows = bundle.challans;
    renderRegister();
  };

  // Space-key multi-select handler + Ctrl+F / Alt+E shortcuts
  const onRegisterKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const active = getActiveRow();
      if (active && active.isBillableChallan) {
        e.preventDefault();
        toggleSelectChallan(active.challan.id);
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFilterDrawer();
    } else if (e.altKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      triggerExportCsv();
    }
  };
  container.addEventListener('keydown', onRegisterKeyDown);

  kbController = attachUniversalAnkeKeyboard(container, {
    screenName: 'Pending Challans Register',
    companyId,
    onFilter: () => openFilterDrawer(),
    onEscape: () => {
      if (filterDrawerOpen) {
        filterDrawerOpen = false;
        shell?.updateLeftDrawer({ open: false });
        return;
      }
      options.onClose?.();
    },
  });

  await refresh();

  return {
    refresh,
    setFilter: (next) => {
      filter = { ...filter, ...next };
      renderRegister();
    },
    getVisibleRows: () => [...visibleRows],
    getSelectedChallanIds: () => Array.from(selectedIds),
    toggleSelectChallan,
    consolidateSelected: (opts) => runConsolidate(Array.from(selectedIds), opts),
    destroy: () => {
      destroyed = true;
      container.removeEventListener('keydown', onRegisterKeyDown);
      vTable?.destroy();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}
