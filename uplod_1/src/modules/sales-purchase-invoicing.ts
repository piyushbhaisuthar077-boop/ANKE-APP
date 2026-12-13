/**
 * ANKE CLOUD OS — UNIFIED F8: SALES & F9: PURCHASE SINGLE-ENTRY INVOICING & AUTO-TAX ENGINE
 * Enforces Rules 1, 2, 3, 4, 8, 10, 12, 13, 14, 15, 16, 17, 19, 21, 22, 23, 24, 25,
 * 26, 27, 28, 30, 32, 33, 39, 52, 53, 61, 62, 65, 66, 67, 73, 74, 91, 92, 96, 99, and 100
 * from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Full-Width 60-30-10 Matte Ivory Single-Entry Workspace (`openSalesOrPurchaseInvoiceScreen`):
 *    - Rule 99 Default Single-Entry Layout: Top Party header card (`Party A/c Name`, `GSTIN`,
 *      `Place of Supply`, `Cur Bal`, plus `Supplier Invoice No. & Date` for `F9: Purchase`),
 *      full-width invoice grid, and bottom tax & Round Off summary rows.
 *    - `Ctrl+H` Mode Toggle: Defaults to `Item Invoice Mode` (`Name of Item`, `HSN/SAC`, `Qty`,
 *      `Unit`, `Rate`, `Disc %` [via F12], `GST %`, `Taxable Value`) and toggles seamlessly to
 *      `Accounting / Service Invoice Mode` (`Particulars / Service Ledger`, `SAC`, `Amount`, `GST %`).
 *    - F11 & F12 Dynamic Column Visibility: Cleanly hides GST/VAT columns or Quantity columns
 *      when disabled in `F11`, and toggles `Disc %`, `Transporter & Vehicle`, `Order / Challan Ref`,
 *      and `Cur Bal` via `F12: Configure`.
 *    - Rule 100 Left-Overlay Drawer: Focusing `Party A/c`, `Sales / Purchase Ledger`, `Name of Item`,
 *      or `Particulars` opens `renderFuzzySelectionList` directly over the left F-series sidebar
 *      with `+ Alt+C`, `Ctrl+Enter`, and a bottom contextual card showing **Last Rate to Party**
 *      (Rule 24) and live stock/balance.
 * 2. Automatic GST / Gujarat VAT, `Round Off (+/- ₹0.50)` & Statutory Guards:
 *    - Compares Company State Code vs Place of Supply to auto-apply Intra-State `CGST + SGST`
 *      or Inter-State `IGST` (or Gujarat VAT when enabled), and auto-labels `TAX INVOICE` vs
 *      `BILL OF SUPPLY` (Composition `CMP-08` or Unregistered — Rule 73).
 *    - Automatic `Round Off (+/- ₹0.50)` with exact `₹0.01` paise precision & manual override.
 *    - Real-time E-Way Bill threshold (`₹50,000`, Rule 53) & Negative Stock Warning (Rule 14)
 *      via 2-second non-blocking Toast and inline alert strip.
 *    - `F9: Purchase` per-voucher `Reverse Charge (RCM)` and `Section 17(5) Blocked Credit`
 *      accounting treatment (Rule 52).
 *    - Full RBAC & Lock Date (`validateVoucherDateLock`), Voucher Numbering (`generateNextVoucherNumber`),
 *      Inline Math (`evaluateMathInput`), Smart/Sticky Date (`parseSmartDate`), automatic `New Ref`
 *      Bill-by-Bill (`openBillWiseAllocationDrawer`), Dynamic UDFs (`"SALES"` / `"PURCHASE"`),
 *      Maker-Checker (`PENDING_APPROVAL`), SHA-256 `edit_log.anke`, and AES-256 `.anke` vault persistence.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeInventoryFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeAccountingEngine,
  AnkeEntrySide,
  AnkeErpStateLike,
  AnkePostingEntry,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  getCachedCompanyWorkspace,
  roundToPaise,
  toPaise,
  updateCachedCompanyWorkspace,
  validateDoubleEntry,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  openInlineSaveConfirmPrompt,
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeFuzzyContextHint,
  AnkeFuzzySelectionHandle,
  renderFuzzySelectionList,
} from '../ui/anke-list-engine';
import {
  AnkeSmartNarrationHandle,
  attachSmartNarrationInput,
  resolveLastPartyNarration,
  resolveLastVoucherNarration,
} from '../ui/anke-productivity-kit';
import {
  AnkeWorkspacePreferences,
  DEFAULT_ANKE_WORKSPACE_PREFERENCES,
  getEffectiveVoucherDate,
  loadCompanyWorkspacePreferences,
  openF12ConfigDrawer,
  recordStickyVoucherDate,
} from '../ui/anke-workspace-preferences';
import {
  INDIAN_GST_STATES,
  findIndianGstState,
  getActiveCompanyContext,
} from './company-manager';
import {
  AnkeF11FeatureConfig,
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  DEFAULT_EWAY_BILL_THRESHOLD,
  isFeatureEnabled,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import {
  AnkeAccountGroup,
  formatInrAmount,
  initializeDefaultChartOfAccounts,
} from './chart-of-accounts';
import {
  AnkeLedgerMasterRecord,
  loadAllLedgers,
  openInlineAltCLedgerModal,
  openLedgerMasterForm,
  resolveLedgerGroupAncestry,
  saveLedgerMaster,
} from './ledger-master';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
  loadCompanySecurityConfig,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import {
  AnkeApprovalStatus,
  appendTamperProofEditLog,
  resolveApprovalStatusForMutation,
} from './governance-maker-checker-and-editlog';
import {
  AnkeCustomUdfDefinition,
  AnkeDynamicUdfHandle,
  AnkeUdfValuesMap,
  loadCompanyUdfDefinitions,
  renderDynamicUdfFields,
  validateUdfFieldValues,
} from './custom-udf-and-audit-tags';
import {
  AnkeVoucherTypeCode,
  commitVoucherNumber,
  generateNextVoucherNumber,
  resolveIndianFyFromIsoDate,
} from './voucher-numbering-costcenters-budgets';
import {
  AnkeBillAllocationItem,
  calculateDueDateFromCreditDays,
  computePartyPendingBillsFromData,
  openBillWiseAllocationDrawer,
  shouldTriggerBillByBill,
  summarizeBillAllocations,
  validateBillAllocations,
} from './bill-by-bill-engine';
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
// 1. Types & Constants (Rules 8, 12, 13, 52, 53, 73, 74, 99)
// ============================================================================

export type AnkeInvoiceVoucherType = 'F8_SALES' | 'F9_PURCHASE';
export type AnkeInvoiceEntryMode = 'ITEM_INVOICE' | 'ACCOUNTING_INVOICE';
export type AnkeInvoiceDocumentTitle = 'TAX INVOICE' | 'BILL OF SUPPLY';
export type AnkeInvoiceTaxRegime =
  | 'GST_INTRA'
  | 'GST_INTER'
  | 'GUJARAT_VAT'
  | 'EXEMPT_NO_TAX';
export type AnkeInvoiceLifecycleTag = 'REGULAR' | 'OPTIONAL' | 'MEMORANDUM';

export const ALLOWED_GUJARAT_VAT_RATES: readonly number[] = Object.freeze([
  0, 4, 5, 12.5, 15, 20, 22, 24,
]);

export interface AnkeStockItemRecord {
  id: string;
  name: string;
  sku: string;
  alias: string;
  hsn: string;
  unit: StockUnitUqc;
  enableQuantity: boolean;
  enableGst: boolean;
  gstRate: SalesGstRate;
  vatRate: number;
  saleRate: number;
  purchaseRate: number;
  openingQty: number;
  openingRate: number;
  reorderLevel: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface AnkeInvoiceLineItem {
  id: string;
  itemId: string;
  itemName: string;
  ledgerId: string;
  ledgerName: string;
  hsnSac: string;
  enableQuantity: boolean;
  enableGst: boolean;
  qty: number;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
  vatRate: number;
  godownId?: string;
  godownName?: string;
  batchNo?: string;
  sourceChallanId?: string;
  sourceChallanLineId?: string;
  sourceOrderLineId?: string;
}

export interface AnkeCalculatedInvoiceLine {
  id: string;
  itemId: string;
  itemName: string;
  ledgerId: string;
  ledgerName: string;
  description: string;
  hsnSac: string;
  enableQuantity: boolean;
  enableGst: boolean;
  qty: number;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  gstRate: SalesGstRate;
  vatRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  vatAmount: number;
  taxAmount: number;
  lineTotal: number;
  godownId?: string;
  godownName?: string;
  batchNo?: string;
  sourceChallanId?: string;
  sourceChallanLineId?: string;
  sourceOrderLineId?: string;
}

export interface AnkeInvoiceRateSlabSummary {
  ratePct: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  vatAmount: number;
  totalTax: number;
}

export interface AnkeInvoiceHsnSummary {
  hsnSac: string;
  unit: string;
  totalQty: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  vatAmount: number;
  totalTax: number;
}

export interface AnkeInvoiceCalculationResult {
  voucherType: AnkeInvoiceVoucherType;
  invoiceMode: AnkeInvoiceEntryMode;
  taxRegime: AnkeInvoiceTaxRegime;
  documentTitle: AnkeInvoiceDocumentTitle;
  isInterState: boolean;
  isCompositionOrUnregistered: boolean;
  lines: AnkeCalculatedInvoiceLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  vatTotal: number;
  taxTotal: number;
  rawTotal: number;
  autoRoundOff: number;
  roundOff: number;
  isRoundOffManual: boolean;
  grandTotal: number;
  partyPayableOrReceivable: number;
  rateWiseSummary: AnkeInvoiceRateSlabSummary[];
  hsnWiseSummary: AnkeInvoiceHsnSummary[];
}

export type AnkeInvoiceAlertCode =
  | 'EWAY_BILL_THRESHOLD'
  | 'NEGATIVE_STOCK'
  | 'RCM_LIABILITY'
  | 'BLOCKED_CREDIT_17_5'
  | 'COMPOSITION_BILL_OF_SUPPLY';

export interface AnkeInvoiceAlert {
  code: AnkeInvoiceAlertCode;
  severity: 'warning' | 'danger' | 'info';
  title: string;
  message: string;
  itemId?: string;
  itemName?: string;
  amount?: number;
}

export interface AnkeInvoiceDraft {
  id?: string;
  voucherType: AnkeInvoiceVoucherType;
  invoiceMode: AnkeInvoiceEntryMode;
  voucherNo: string;
  seriesId?: string;
  date: string;
  /** F9: Purchase supplier invoice reference */
  supplierInvoiceNo: string;
  supplierInvoiceDate: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  /** Default Sales Accounts / Purchase Accounts ledger for Item Invoice Mode */
  tradeLedgerId: string;
  tradeLedgerName: string;
  /** F9: Purchase Rule 52 statutory flags */
  isReverseCharge: boolean;
  isBlockedCredit17_5: boolean;
  /** Null = automatic +/- ₹0.50 round off (Rule 12); number = manual override */
  manualRoundOffOverride: number | null;
  /** Optional F12 dispatch/reference fields */
  transporterName: string;
  vehicleNo: string;
  lrBiltyNo?: string;
  orderChallanRef: string;
  sourceOrderId?: string;
  sourceChallanId?: string;
  sourceChallanIds?: string[];
  sourceChallanNos?: string[];
  stockAlreadyMovedByChallan?: boolean;
  voucherStatusTag: AnkeInvoiceLifecycleTag;
  lines: AnkeInvoiceLineItem[];
  billAllocations: AnkeBillAllocationItem[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
}

export interface AnkePersistedInvoiceVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeInvoiceVoucherType;
  type: 'SALES' | 'PURCHASE';
  invoiceMode: AnkeInvoiceEntryMode;
  documentTitle: AnkeInvoiceDocumentTitle;
  taxRegime: AnkeInvoiceTaxRegime;
  seriesId?: string;
  date: string;
  fyKey: string;
  supplierInvoiceNo?: string;
  supplierInvoiceDate?: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin?: string;
  placeOfSupplyCode: string;
  tradeLedgerId: string;
  tradeLedgerName: string;
  isReverseCharge: boolean;
  isBlockedCredit17_5: boolean;
  transporterName?: string;
  vehicleNo?: string;
  lrBiltyNo?: string;
  orderChallanRef?: string;
  sourceOrderId?: string;
  sourceChallanId?: string;
  sourceChallanIds?: string[];
  sourceChallanNos?: string[];
  stockAlreadyMovedByChallan?: boolean;
  voucherStatusTag: AnkeInvoiceLifecycleTag;
  status: 'active' | 'optional' | 'memorandum';
  approvalStatus: AnkeApprovalStatus;
  submittedBy: string;
  submittedRole: AnkeUserRole;
  submittedAt: string;
  lines: AnkeCalculatedInvoiceLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  vatTotal: number;
  taxTotal: number;
  roundOff: number;
  totalAmount: number;
  partyPayableOrReceivable: number;
  rateWiseSummary: AnkeInvoiceRateSlabSummary[];
  hsnWiseSummary: AnkeInvoiceHsnSummary[];
  entries: AnkePostingEntry[];
  billAllocations: AnkeBillAllocationItem[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
  statutoryAlerts: AnkeInvoiceAlert[];
  createdAt: string;
  updatedAt: string;
}

export interface AnkeInvoiceVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  companyStateCode?: string;
  f11Override?: Partial<AnkeF11FeatureConfig>;
  enableInventoryColumn?: boolean;
  udfDefinitions?: readonly AnkeCustomUdfDefinition[];
  silentToast?: boolean;
  /** Audited Admin/Owner override to bypass HARD_BLOCK credit limit or overdue bill blocks */
  creditLimitOverride?: AnkeCreditLimitOverrideRequest;
}

export interface SaveInvoiceResult {
  success: boolean;
  voucher?: AnkePersistedInvoiceVoucher;
  error?: string;
  errors?: string[];
  alerts?: AnkeInvoiceAlert[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
  creditBlocked?: boolean;
  requiresAdminOverride?: boolean;
  creditExposure?: AnkePartyCreditExposureResult;
}

export interface OpenSalesOrPurchaseInvoiceScreenOptions extends AnkeInvoiceVaultOptions {
  companyId?: string;
  companyName?: string;
  voucherType?: AnkeInvoiceVoucherType;
  voucherId?: string;
  initialMode?: AnkeInvoiceEntryMode;
  initialDraft?: Partial<AnkeInvoiceDraft>;
  fyKey?: string;
  onSaved?: (voucher: AnkePersistedInvoiceVoucher) => void;
  onSwitchVoucherType?: (voucherType: AnkeVoucherTypeCode) => void;
  onClose?: () => void;
}

export interface AnkeSalesOrPurchaseInvoiceScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeInvoiceDraft;
  getCalculation: () => AnkeInvoiceCalculationResult;
  toggleInvoiceMode: () => AnkeInvoiceEntryMode;
  duplicateCurrent: () => Promise<void>;
  save: () => Promise<SaveInvoiceResult>;
  focusFirst: () => void;
  destroy: () => void;
}

// ============================================================================
// 2. Pure Helpers: Formatting, Words, State & Stock Normalization
// ============================================================================

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createLineUid(seed = 0): string {
  return `invl_${Date.now().toString(36)}_${seed}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function resolveIndianStateLabel(stateCode?: string | null): string {
  const norm = normalizeStateCode(stateCode) || '24';
  const match = findIndianGstState(norm);
  return match ? `${match.code} - ${match.name}` : `${norm} - Gujarat`;
}

export function resolveCompanyStateCode(
  companyStateCode?: string | null,
  primaryGstin?: string | null
): string {
  const fromGstin = normalizeStateCode(primaryGstin);
  if (fromGstin) return fromGstin;
  const fromState = normalizeStateCode(companyStateCode);
  if (fromState) return fromState;
  const ctx = getActiveCompanyContext();
  if (ctx?.stateCode) {
    const norm = normalizeStateCode(ctx.stateCode);
    if (norm) return norm;
  }
  return '24';
}

export function formatInvoiceAmountInWords(amount: number): string {
  const paise = toPaise(Math.abs(Number(amount) || 0));
  const rupees = Math.floor(paise / 100);
  const remPaise = paise % 100;
  if (rupees === 0 && remPaise === 0) return 'INR Zero Only';

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];

  const twoDigits = (n: number): string => {
    if (n < 20) return ones[n];
    const t = Math.floor(n / 10);
    const o = n % 10;
    return `${tens[t]}${o ? ' ' + ones[o] : ''}`;
  };
  const threeDigits = (n: number): string => {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? twoDigits(rem) : ''}`;
  };

  const toWords = (num: number): string => {
    let n = num;
    const parts: string[] = [];
    const crores = Math.floor(n / 10000000);
    if (crores) {
      parts.push(`${threeDigits(crores)} Crore`);
      n %= 10000000;
    }
    const lakhs = Math.floor(n / 100000);
    if (lakhs) {
      parts.push(`${twoDigits(lakhs)} Lakh`);
      n %= 100000;
    }
    const thousands = Math.floor(n / 1000);
    if (thousands) {
      parts.push(`${twoDigits(thousands)} Thousand`);
      n %= 1000;
    }
    if (n) {
      parts.push(threeDigits(n));
    }
    return parts.join(' ').trim();
  };

  const rupeePart = rupees > 0 ? `${toWords(rupees)} Rupees` : '';
  const paisePart = remPaise > 0 ? `${twoDigits(remPaise)} Paise` : '';
  if (rupeePart && paisePart) return `INR ${rupeePart} and ${paisePart} Only`;
  return `INR ${rupeePart || paisePart} Only`;
}

export function normalizeStockItemRecord(
  raw: Partial<AnkeStockItemRecord> & { name: string; rate?: number; qty?: number }
): AnkeStockItemRecord {
  const unit = normalizeStockUnit(raw.unit ?? 'NOS');
  const enableQuantity = raw.enableQuantity === false || unit === 'None' ? false : true;
  const resolvedUnit: StockUnitUqc = enableQuantity ? (unit === 'None' ? 'NOS' : unit) : 'None';
  const enableGst = raw.enableGst === false ? false : true;
  const gstRate: SalesGstRate = enableGst ? normalizeGstRate(raw.gstRate ?? 18) : 0;
  const vatRate = Math.max(0, roundToPaise(Number(raw.vatRate) || 0));
  const saleRate = Math.max(0, roundToPaise(Number(raw.saleRate ?? raw.rate) || 0));
  const purchaseRate = Math.max(0, roundToPaise(Number(raw.purchaseRate ?? raw.rate) || 0));
  const openingQty = enableQuantity
    ? Math.max(0, roundToPaise(Number(raw.openingQty ?? raw.qty) || 0))
    : 0;
  const openingRate = Math.max(0, roundToPaise(Number(raw.openingRate ?? purchaseRate) || 0));

  return {
    id:
      String(raw.id || '').trim() ||
      `STK_${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    name: String(raw.name || '').trim(),
    sku: String(raw.sku || '').trim(),
    alias: String(raw.alias || '').trim(),
    hsn: enableGst ? String(raw.hsn || '').trim() : '',
    unit: resolvedUnit,
    enableQuantity,
    enableGst,
    gstRate,
    vatRate,
    saleRate,
    purchaseRate,
    openingQty,
    openingRate,
    reorderLevel: Math.max(0, roundToPaise(Number(raw.reorderLevel) || 0)),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function createEmptyInvoiceLine(index = 0): AnkeInvoiceLineItem {
  return {
    id: createLineUid(index),
    itemId: '',
    itemName: '',
    ledgerId: '',
    ledgerName: '',
    hsnSac: '',
    enableQuantity: true,
    enableGst: true,
    qty: 1,
    unit: 'NOS',
    rate: 0,
    discountPct: 0,
    gstRate: 18,
    vatRate: 0,
  };
}

export function createInitialInvoiceDraft(
  voucherType: AnkeInvoiceVoucherType,
  dateIso: string,
  voucherNo = '',
  options: {
    invoiceMode?: AnkeInvoiceEntryMode;
    placeOfSupplyCode?: string;
    seriesId?: string;
  } = {}
): AnkeInvoiceDraft {
  return {
    voucherType,
    invoiceMode: options.invoiceMode ?? 'ITEM_INVOICE',
    voucherNo,
    seriesId: options.seriesId,
    date: dateIso,
    supplierInvoiceNo: '',
    supplierInvoiceDate: voucherType === 'F9_PURCHASE' ? dateIso : '',
    partyLedgerId: '',
    partyLedgerName: '',
    partyGstin: '',
    placeOfSupplyCode: normalizeStateCode(options.placeOfSupplyCode) || '24',
    tradeLedgerId: '',
    tradeLedgerName: '',
    isReverseCharge: false,
    isBlockedCredit17_5: false,
    manualRoundOffOverride: null,
    transporterName: '',
    vehicleNo: '',
    orderChallanRef: '',
    voucherStatusTag: 'REGULAR',
    lines: [createEmptyInvoiceLine(0)],
    billAllocations: [],
    narration: '',
    udfValues: {},
  };
}

export function toggleInvoiceEntryMode(draft: AnkeInvoiceDraft): AnkeInvoiceDraft {
  const nextMode: AnkeInvoiceEntryMode =
    draft.invoiceMode === 'ITEM_INVOICE' ? 'ACCOUNTING_INVOICE' : 'ITEM_INVOICE';

  const nextLines = draft.lines.map((ln) => {
    if (nextMode === 'ACCOUNTING_INVOICE') {
      return {
        ...ln,
        ledgerName: ln.ledgerName || ln.itemName,
        qty: 1,
        rate: roundToPaise(
          ln.enableQuantity && ln.qty > 0 && ln.rate > 0 ? ln.qty * ln.rate : ln.rate
        ),
      };
    }
    return {
      ...ln,
      itemName: ln.itemName || ln.ledgerName,
    };
  });

  return {
    ...draft,
    invoiceMode: nextMode,
    lines: nextLines.length > 0 ? nextLines : [createEmptyInvoiceLine(0)],
  };
}

export function duplicateInvoiceDraft(
  source: AnkeInvoiceDraft,
  newVoucherNo: string,
  newDateIso: string
): AnkeInvoiceDraft {
  return {
    ...source,
    id: undefined,
    voucherNo: newVoucherNo,
    date: newDateIso,
    supplierInvoiceNo: source.voucherType === 'F9_PURCHASE' ? '' : source.supplierInvoiceNo,
    supplierInvoiceDate: source.voucherType === 'F9_PURCHASE' ? newDateIso : '',
    lines: source.lines.map((ln, idx) => ({ ...ln, id: createLineUid(idx) })),
    billAllocations: [],
    udfValues: { ...source.udfValues },
  };
}

// ============================================================================
// 3. Vault Storage for Stock Items, Stock Balances & Last Rate to Party (Rule 24)
// ============================================================================

export async function loadAllStockItems(
  companyId: string,
  options: { vault?: AnkeVaultEngine; passphraseOrCompanyKey?: string } = {}
): Promise<AnkeStockItemRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const invFile = await vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const rawList = Array.isArray(invFile?.stockItems) ? invFile.stockItems : [];
  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) =>
      normalizeStockItemRecord(
        item as Partial<AnkeStockItemRecord> & { name: string; rate?: number; qty?: number }
      )
    );
}

export async function saveStockItemRecord(
  companyId: string,
  input: Partial<AnkeStockItemRecord> & { name: string },
  options: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
  } = {}
): Promise<{ success: boolean; item?: AnkeStockItemRecord; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    return { success: false, error: 'Stock Item name is required.' };
  }

  const existingInv = await vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const currentItems = await loadAllStockItems(safeId, options);
  const duplicate = currentItems.find(
    (s) => normalizeNameKey(s.name) === normalizeNameKey(cleanName) && s.id !== input.id
  );
  if (duplicate) {
    return {
      success: false,
      error: `Stock Item "${cleanName}" already exists in this company.`,
    };
  }

  const nowIso = new Date().toISOString();
  const existingMatch = input.id ? currentItems.find((s) => s.id === input.id) : null;
  const normalized = normalizeStockItemRecord({
    ...existingMatch,
    ...input,
    name: cleanName,
    createdAt: existingMatch?.createdAt ?? nowIso,
    updatedAt: nowIso,
  });

  const nextItems = existingMatch
    ? currentItems.map((s) => (s.id === normalized.id ? normalized : s))
    : [...currentItems, normalized];

  const payload: AnkeInventoryFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    stockItems: nextItems as unknown as Record<string, unknown>[],
    godowns: Array.isArray(existingInv?.godowns) ? existingInv.godowns : [],
    batches: Array.isArray(existingInv?.batches) ? existingInv.batches : [],
    boms: Array.isArray(existingInv?.boms) ? existingInv.boms : [],
    units: Array.isArray(existingInv?.units) ? existingInv.units : [],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'inventory', payload, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  return { success: true, item: normalized };
}

function isVoucherFinalizedForInvoice(voucher: AnkeVoucherRecord | null | undefined): boolean {
  if (!voucher || typeof voucher !== 'object' || voucher.cancelled) return false;
  const raw = voucher as Record<string, unknown>;
  const impact = String(raw.impactMode || '').trim().toUpperCase();
  if (impact === 'NON_ACCOUNTING' || impact === 'ORDER_BOOK') return false;
  if (raw.isOptional === true || raw.isMemorandum === true) return false;
  const status = String(voucher.status || '').trim().toLowerCase();
  if (status === 'cancelled' || status === 'optional' || status === 'memorandum') return false;
  const tag = String(raw.voucherStatusTag || '').trim().toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  const approval = String(raw.approvalStatus || '').trim().toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;
  return true;
}

/**
 * Computes real-time available stock quantity per Stock Item ID from opening stock
 * plus finalized Purchase inflows minus finalized Sales outflows (Rules 14 & 17).
 */
export function computeLiveStockBalances(
  stockItems: readonly AnkeStockItemRecord[],
  vouchers: readonly AnkeVoucherRecord[],
  options: { excludeVoucherId?: string } = {}
): Map<string, number> {
  const balances = new Map<string, number>();
  for (const item of stockItems) {
    balances.set(item.id, item.enableQuantity ? roundToPaise(item.openingQty) : 0);
  }

  for (const v of vouchers) {
    if (!isVoucherFinalizedForInvoice(v)) continue;
    if (options.excludeVoucherId && v.id === options.excludeVoucherId) continue;

    const raw = v as Record<string, unknown>;
    const vType = String(raw.voucherType || raw.type || '').toUpperCase();
    const isSale = vType === 'F8_SALES' || vType === 'SALES';
    const isPurchase = vType === 'F9_PURCHASE' || vType === 'PURCHASE';
    const isCreditNote = vType === 'CREDIT_NOTE' || vType === 'CN';
    const isDebitNote = vType === 'DEBIT_NOTE' || vType === 'DN';
    const isDeliveryNote = vType === 'DELIVERY_NOTE' || vType === 'DELIVERY_CHALLAN';
    const isReceiptNote = vType === 'RECEIPT_NOTE';
    const isRejectionIn = vType === 'REJECTION_IN';
    const isRejectionOut = vType === 'REJECTION_OUT';
    if (
      !isSale &&
      !isPurchase &&
      !isCreditNote &&
      !isDebitNote &&
      !isDeliveryNote &&
      !isReceiptNote &&
      !isRejectionIn &&
      !isRejectionOut
    ) {
      continue;
    }

    // Avoid double-deducting/double-adding stock when an invoice bills an already-dispatched Challan
    if (
      (isSale || isPurchase) &&
      (raw.stockAlreadyMovedByChallan === true ||
        Boolean(String(raw.sourceChallanId || '').trim()) ||
        (Array.isArray(raw.sourceChallanIds) && raw.sourceChallanIds.length > 0))
    ) {
      continue;
    }

    const mode = String(raw.noteMode || raw.invoiceMode || 'ITEM_INVOICE').toUpperCase();
    if (mode === 'ACCOUNTING_INVOICE' || mode === 'ACCOUNTING_NOTE') continue;

    const isInflow = isPurchase || isCreditNote || isReceiptNote || isRejectionIn;

    const rawLines = Array.isArray(raw.lines)
      ? (raw.lines as Record<string, unknown>[])
      : Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[])
      : [];

    for (const ln of rawLines) {
      const itemId = String(ln.itemId || '').trim();
      if (!itemId) continue;
      if (ln.enableQuantity === false) continue;
      const qty = Math.max(0, roundToPaise(Number(ln.qty) || 0));
      if (qty <= 0) continue;

      const current = balances.get(itemId) ?? 0;
      balances.set(itemId, roundToPaise(isInflow ? current + qty : current - qty));
    }
  }

  return balances;
}

export interface AnkeLastRateLookupResult {
  rate: number;
  date: string;
  voucherNo: string;
  voucherType: string;
}

/**
 * Rule 24 — Scans finalized prior vouchers to return the **Last Rate to Party**
 * for a given `partyLedgerId` + `itemId` pair.
 */
export function lookupLastRateForPartyItem(
  vouchers: readonly AnkeVoucherRecord[],
  partyLedgerId: string,
  itemId: string,
  voucherType?: AnkeInvoiceVoucherType
): AnkeLastRateLookupResult | null {
  if (!partyLedgerId || !itemId) return null;

  let best: AnkeLastRateLookupResult | null = null;

  for (const v of vouchers) {
    if (!isVoucherFinalizedForInvoice(v)) continue;
    const raw = v as Record<string, unknown>;
    const vType = String(raw.voucherType || raw.type || '').toUpperCase();
    if (voucherType === 'F8_SALES' && vType !== 'F8_SALES' && vType !== 'SALES') continue;
    if (voucherType === 'F9_PURCHASE' && vType !== 'F9_PURCHASE' && vType !== 'PURCHASE') continue;

    const vPartyId = String(raw.partyLedgerId || '').trim();
    if (vPartyId !== partyLedgerId) continue;

    const rawLines = Array.isArray(raw.lines)
      ? (raw.lines as Record<string, unknown>[])
      : Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[])
      : [];

    for (const ln of rawLines) {
      if (String(ln.itemId || '').trim() !== itemId) continue;
      const rate = roundToPaise(Number(ln.rate) || 0);
      if (rate <= 0) continue;
      const date = String(v.date || '');
      const voucherNo = String(raw.voucherNo || raw.voucherNumber || v.voucherNo || '');
      if (!best || date >= best.date) {
        best = { rate, date, voucherNo, voucherType: vType };
      }
    }
  }

  return best;
}

// ============================================================================
// 4. Auto GST / Gujarat VAT Tax Engine, Round Off (+/- ₹0.50) & Statutory Guards
// ============================================================================

export function resolveInvoiceTaxRegimeAndTitle(params: {
  voucherType: AnkeInvoiceVoucherType;
  companyStateCode: string;
  placeOfSupplyCode: string;
  f11: AnkeF11FeatureConfig;
  lines: readonly AnkeInvoiceLineItem[];
}): {
  taxRegime: AnkeInvoiceTaxRegime;
  documentTitle: AnkeInvoiceDocumentTitle;
  isInterState: boolean;
  isCompositionOrUnregistered: boolean;
} {
  const { voucherType, companyStateCode, placeOfSupplyCode, f11, lines } = params;
  const compState = normalizeStateCode(companyStateCode) || '24';
  const posState = normalizeStateCode(placeOfSupplyCode) || compState;
  const isInterState = compState !== posState;

  const isCompositionOrUnregistered =
    f11.gstRegistrationType === 'Composition' ||
    f11.gstRegistrationType === 'Unregistered';

  const activeLines = lines.filter(
    (l) =>
      String(l.itemName || l.ledgerName || '').trim() !== '' ||
      (Number(l.rate) || 0) > 0
  );
  const candidates = activeLines.length > 0 ? activeLines : lines;

  // Rule 13 & Rule 73: Composition (CMP-08) / Unregistered Sales MUST emit BILL OF SUPPLY with zero GST
  if (f11.enableGST) {
    if (voucherType === 'F8_SALES' && isCompositionOrUnregistered) {
      return {
        taxRegime: 'EXEMPT_NO_TAX',
        documentTitle: 'BILL OF SUPPLY',
        isInterState,
        isCompositionOrUnregistered: true,
      };
    }

    const anyGstTaxable = candidates.some(
      (ln) => ln.enableGst !== false && normalizeGstRate(ln.gstRate) > 0
    );

    if (anyGstTaxable) {
      return {
        taxRegime: isInterState ? 'GST_INTER' : 'GST_INTRA',
        documentTitle: 'TAX INVOICE',
        isInterState,
        isCompositionOrUnregistered: false,
      };
    }

    // If GST is enabled but Gujarat VAT is also enabled and lines carry VAT rates (e.g. non-GST goods)
    if (f11.enableGujaratVAT && candidates.some((ln) => (Number(ln.vatRate) || 0) > 0)) {
      return {
        taxRegime: 'GUJARAT_VAT',
        documentTitle: 'TAX INVOICE',
        isInterState,
        isCompositionOrUnregistered: false,
      };
    }

    return {
      taxRegime: isInterState ? 'GST_INTER' : 'GST_INTRA',
      documentTitle: 'BILL OF SUPPLY',
      isInterState,
      isCompositionOrUnregistered: false,
    };
  }

  // Gujarat VAT Mode when GST is disabled
  if (f11.enableGujaratVAT) {
    const anyVat = candidates.some((ln) => (Number(ln.vatRate) || 0) > 0);
    return {
      taxRegime: 'GUJARAT_VAT',
      documentTitle: anyVat ? 'TAX INVOICE' : 'BILL OF SUPPLY',
      isInterState,
      isCompositionOrUnregistered,
    };
  }

  return {
    taxRegime: 'EXEMPT_NO_TAX',
    documentTitle: 'BILL OF SUPPLY',
    isInterState,
    isCompositionOrUnregistered,
  };
}

/**
 * Exact `₹0.01` paise-accurate calculation engine for F8: Sales and F9: Purchase
 * supporting Intra-State CGST+SGST, Inter-State IGST, Gujarat VAT, Composition `BILL OF SUPPLY`,
 * Rate-Wise & HSN/SAC-Wise Tax Summaries (Rule 74), and Auto `Round Off (+/- ₹0.50)` (Rule 12).
 */
export function calculateInvoiceTotals(
  draft: AnkeInvoiceDraft,
  options: {
    companyStateCode?: string;
    f11?: Partial<AnkeF11FeatureConfig>;
    enableQuantityColumn?: boolean;
  } = {}
): AnkeInvoiceCalculationResult {
  const f11: AnkeF11FeatureConfig = {
    ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
    ...(options.f11 ?? {}),
  };
  const companyState = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);

  const { taxRegime, documentTitle, isInterState, isCompositionOrUnregistered } =
    resolveInvoiceTaxRegimeAndTitle({
      voucherType: draft.voucherType,
      companyStateCode: companyState,
      placeOfSupplyCode: draft.placeOfSupplyCode,
      f11,
      lines: draft.lines,
    });

  const isAccountingMode = draft.invoiceMode === 'ACCOUNTING_INVOICE';
  const allowQtyGlobally = options.enableQuantityColumn !== false;

  const calculatedLines: AnkeCalculatedInvoiceLine[] = draft.lines.map((ln) => {
    const unit = normalizeStockUnit(ln.unit);
    const enableQuantity =
      !isAccountingMode && allowQtyGlobally && ln.enableQuantity !== false && unit !== 'None';
    const qty = enableQuantity ? Math.max(0, roundToPaise(Number(ln.qty) || 0)) : 1;
    const rate = Math.max(0, roundToPaise(Number(ln.rate) || 0));
    const discountPct = Math.min(100, Math.max(0, roundToPaise(Number(ln.discountPct) || 0)));

    const grossPaise = toPaise(enableQuantity ? qty * rate : rate);
    const discountPaise = Math.round((grossPaise * discountPct) / 100);
    const taxablePaise = Math.max(0, grossPaise - discountPaise);
    const taxableValue = roundToPaise(taxablePaise / 100);

    const enableGst = ln.enableGst !== false;
    const gstRate: SalesGstRate = enableGst ? normalizeGstRate(ln.gstRate) : 0;
    const vatRate = Math.max(0, roundToPaise(Number(ln.vatRate) || 0));

    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;
    let vatPaise = 0;

    if (taxablePaise > 0) {
      if (taxRegime === 'GST_INTRA' && enableGst && gstRate > 0) {
        const halfRate = gstRate / 2;
        cgstPaise = Math.round((taxablePaise * halfRate) / 100);
        sgstPaise = Math.round((taxablePaise * halfRate) / 100);
      } else if (taxRegime === 'GST_INTER' && enableGst && gstRate > 0) {
        igstPaise = Math.round((taxablePaise * gstRate) / 100);
      } else if (taxRegime === 'GUJARAT_VAT' && vatRate > 0) {
        vatPaise = Math.round((taxablePaise * vatRate) / 100);
      }
    }

    const totalTaxPaise = cgstPaise + sgstPaise + igstPaise + vatPaise;

    return {
      id: ln.id,
      itemId: ln.itemId,
      itemName: ln.itemName,
      ledgerId: ln.ledgerId,
      ledgerName: ln.ledgerName,
      description: isAccountingMode
        ? (ln.ledgerName || ln.itemName).trim()
        : (ln.itemName || ln.ledgerName).trim(),
      hsnSac: String(ln.hsnSac || '').trim(),
      enableQuantity,
      enableGst,
      qty,
      unit: enableQuantity ? unit : 'None',
      rate,
      discountPct,
      grossAmount: roundToPaise(grossPaise / 100),
      discountAmount: roundToPaise(discountPaise / 100),
      taxableValue,
      gstRate,
      vatRate,
      cgstAmount: roundToPaise(cgstPaise / 100),
      sgstAmount: roundToPaise(sgstPaise / 100),
      igstAmount: roundToPaise(igstPaise / 100),
      vatAmount: roundToPaise(vatPaise / 100),
      taxAmount: roundToPaise(totalTaxPaise / 100),
      lineTotal: roundToPaise((taxablePaise + totalTaxPaise) / 100),
      godownId: ln.godownId,
      godownName: ln.godownName,
      batchNo: ln.batchNo,
      sourceChallanId: ln.sourceChallanId,
      sourceChallanLineId: ln.sourceChallanLineId,
      sourceOrderLineId: ln.sourceOrderLineId,
    };
  });

  const taxablePaise = calculatedLines.reduce((s, l) => s + toPaise(l.taxableValue), 0);
  const cgstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.cgstAmount), 0);
  const sgstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.sgstAmount), 0);
  const igstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.igstAmount), 0);
  const vatPaise = calculatedLines.reduce((s, l) => s + toPaise(l.vatAmount), 0);
  const taxPaise = cgstPaise + sgstPaise + igstPaise + vatPaise;

  // Under Purchase Reverse Charge (RCM), supplier invoice payable excludes GST (buyer pays GST directly to Govt)
  const isPurchaseRcm = draft.voucherType === 'F9_PURCHASE' && draft.isReverseCharge;
  const rawPayablePaise = isPurchaseRcm ? taxablePaise : taxablePaise + taxPaise;
  const rawTotalPaise = taxablePaise + taxPaise;

  // Rule 12: Automatic Round Off strictly within +/- ₹0.50
  const roundedPayableRupeesPaise = Math.round(rawPayablePaise / 100) * 100;
  const autoRoundOffPaise = roundedPayableRupeesPaise - rawPayablePaise;
  const isRoundOffManual =
    draft.manualRoundOffOverride !== null &&
    draft.manualRoundOffOverride !== undefined &&
    Number.isFinite(draft.manualRoundOffOverride);
  const effectiveRoundOffPaise = isRoundOffManual
    ? toPaise(draft.manualRoundOffOverride as number)
    : autoRoundOffPaise;

  const partyPayablePaise = Math.max(0, rawPayablePaise + effectiveRoundOffPaise);
  const grandTotalPaise = isPurchaseRcm
    ? Math.max(0, rawTotalPaise + effectiveRoundOffPaise)
    : partyPayablePaise;

  // Rule 74: Rate-Wise & HSN/SAC-Wise Tax Summaries
  const rateMap = new Map<number, AnkeInvoiceRateSlabSummary>();
  const hsnMap = new Map<string, AnkeInvoiceHsnSummary>();

  for (const ln of calculatedLines) {
    if (ln.taxableValue <= 0 && ln.taxAmount <= 0) continue;
    const rateKey = taxRegime === 'GUJARAT_VAT' ? ln.vatRate : ln.gstRate;
    const existingRate = rateMap.get(rateKey) ?? {
      ratePct: rateKey,
      taxableValue: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      vatAmount: 0,
      totalTax: 0,
    };
    existingRate.taxableValue = roundToPaise(existingRate.taxableValue + ln.taxableValue);
    existingRate.cgstAmount = roundToPaise(existingRate.cgstAmount + ln.cgstAmount);
    existingRate.sgstAmount = roundToPaise(existingRate.sgstAmount + ln.sgstAmount);
    existingRate.igstAmount = roundToPaise(existingRate.igstAmount + ln.igstAmount);
    existingRate.vatAmount = roundToPaise(existingRate.vatAmount + ln.vatAmount);
    existingRate.totalTax = roundToPaise(existingRate.totalTax + ln.taxAmount);
    rateMap.set(rateKey, existingRate);

    const hsnKey = ln.hsnSac || 'UNSPECIFIED';
    const existingHsn = hsnMap.get(hsnKey) ?? {
      hsnSac: hsnKey,
      unit: ln.unit,
      totalQty: 0,
      taxableValue: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      vatAmount: 0,
      totalTax: 0,
    };
    existingHsn.totalQty = roundToPaise(existingHsn.totalQty + (ln.enableQuantity ? ln.qty : 0));
    existingHsn.taxableValue = roundToPaise(existingHsn.taxableValue + ln.taxableValue);
    existingHsn.cgstAmount = roundToPaise(existingHsn.cgstAmount + ln.cgstAmount);
    existingHsn.sgstAmount = roundToPaise(existingHsn.sgstAmount + ln.sgstAmount);
    existingHsn.igstAmount = roundToPaise(existingHsn.igstAmount + ln.igstAmount);
    existingHsn.vatAmount = roundToPaise(existingHsn.vatAmount + ln.vatAmount);
    existingHsn.totalTax = roundToPaise(existingHsn.totalTax + ln.taxAmount);
    hsnMap.set(hsnKey, existingHsn);
  }

  return {
    voucherType: draft.voucherType,
    invoiceMode: draft.invoiceMode,
    taxRegime,
    documentTitle,
    isInterState,
    isCompositionOrUnregistered,
    lines: calculatedLines,
    taxableSubtotal: roundToPaise(taxablePaise / 100),
    cgstTotal: roundToPaise(cgstPaise / 100),
    sgstTotal: roundToPaise(sgstPaise / 100),
    igstTotal: roundToPaise(igstPaise / 100),
    vatTotal: roundToPaise(vatPaise / 100),
    taxTotal: roundToPaise(taxPaise / 100),
    rawTotal: roundToPaise(rawTotalPaise / 100),
    autoRoundOff: roundToPaise(autoRoundOffPaise / 100),
    roundOff: roundToPaise(effectiveRoundOffPaise / 100),
    isRoundOffManual,
    grandTotal: roundToPaise(grandTotalPaise / 100),
    partyPayableOrReceivable: roundToPaise(partyPayablePaise / 100),
    rateWiseSummary: Array.from(rateMap.values()).sort((a, b) => a.ratePct - b.ratePct),
    hsnWiseSummary: Array.from(hsnMap.values()).sort((a, b) => a.hsnSac.localeCompare(b.hsnSac)),
  };
}

/**
 * Evaluates statutory & inventory warnings:
 * - Rule 53: E-Way Bill Threshold Alert (> ₹50,000 default when `enableEWayBill` is on)
 * - Rule 14: Negative Stock Warning on `F8_SALES` when billed qty exceeds live stock
 * - Rule 52: Reverse Charge (RCM) & Section 17(5) Blocked Credit alerts on `F9_PURCHASE`
 * - Rule 73: Composition `CMP-08` / Unregistered `BILL OF SUPPLY` notice
 */
export function evaluateInvoiceStatutoryAndStockAlerts(params: {
  draft: AnkeInvoiceDraft;
  calc: AnkeInvoiceCalculationResult;
  f11: AnkeF11FeatureConfig;
  stockBalances: Map<string, number>;
}): AnkeInvoiceAlert[] {
  const { draft, calc, f11, stockBalances } = params;
  const alerts: AnkeInvoiceAlert[] = [];

  // 1. E-Way Bill Threshold (Rule 53)
  const eWayThreshold =
    Number.isFinite(f11.eWayBillThreshold) && f11.eWayBillThreshold > 0
      ? f11.eWayBillThreshold
      : DEFAULT_EWAY_BILL_THRESHOLD;
  if (f11.enableEWayBill && calc.grandTotal > eWayThreshold) {
    alerts.push({
      code: 'EWAY_BILL_THRESHOLD',
      severity: 'warning',
      title: 'E-Way Bill Required',
      message: `Invoice value ₹${formatInrAmount(calc.grandTotal)} exceeds the ₹${formatInrAmount(eWayThreshold)} E-Way Bill threshold. Capture Transporter & Vehicle details (F12) before dispatch.`,
      amount: calc.grandTotal,
    });
  }

  // 2. Negative Stock Warning on F8: Sales Item Invoice
  if (draft.voucherType === 'F8_SALES' && draft.invoiceMode === 'ITEM_INVOICE') {
    const qtyByItem = new Map<string, { name: string; qty: number; unit: string }>();
    for (const ln of calc.lines) {
      if (!ln.itemId || !ln.enableQuantity || ln.qty <= 0) continue;
      const prev = qtyByItem.get(ln.itemId);
      if (prev) {
        prev.qty = roundToPaise(prev.qty + ln.qty);
      } else {
        qtyByItem.set(ln.itemId, {
          name: ln.itemName || ln.description || ln.itemId,
          qty: ln.qty,
          unit: ln.unit,
        });
      }
    }

    for (const [itemId, req] of qtyByItem.entries()) {
      const available = stockBalances.get(itemId) ?? 0;
      if (req.qty > available) {
        const shortage = roundToPaise(req.qty - available);
        alerts.push({
          code: 'NEGATIVE_STOCK',
          severity: 'danger',
          title: 'Negative Stock Warning',
          message: `"${req.name}" billed qty (${req.qty} ${req.unit}) exceeds available stock (${available} ${req.unit}) by ${shortage} ${req.unit}.`,
          itemId,
          itemName: req.name,
          amount: shortage,
        });
      }
    }
  }

  // 3. F9: Purchase RCM & Section 17(5) Blocked Credit
  if (draft.voucherType === 'F9_PURCHASE' && draft.isReverseCharge) {
    alerts.push({
      code: 'RCM_LIABILITY',
      severity: 'info',
      title: 'Reverse Charge Mechanism (RCM)',
      message: `Self-assessed GST of ₹${formatInrAmount(calc.taxTotal)} will be booked to RCM GST Payable (not added to supplier payable ₹${formatInrAmount(calc.partyPayableOrReceivable)}).`,
      amount: calc.taxTotal,
    });
  }

  if (draft.voucherType === 'F9_PURCHASE' && draft.isBlockedCredit17_5) {
    alerts.push({
      code: 'BLOCKED_CREDIT_17_5',
      severity: 'warning',
      title: 'Section 17(5) Blocked Credit',
      message: `GST of ₹${formatInrAmount(calc.taxTotal)} is tagged Ineligible ITC under Section 17(5) and excluded from claimable Electronic Credit Ledger.`,
      amount: calc.taxTotal,
    });
  }

  if (draft.voucherType === 'F8_SALES' && calc.isCompositionOrUnregistered && f11.enableGST) {
    alerts.push({
      code: 'COMPOSITION_BILL_OF_SUPPLY',
      severity: 'info',
      title: `Bill of Supply (${f11.gstRegistrationType})`,
      message: `Company GST registration is "${f11.gstRegistrationType}" — issuing BILL OF SUPPLY with ₹0.00 GST collected.`,
    });
  }

  return alerts;
}

// ============================================================================
// 5. System Statutory Ledgers & Double-Entry Posting Builder (Rules 4, 39, 52)
// ============================================================================

async function ensureSystemInvoiceLedger(
  companyId: string,
  ledgers: AnkeLedgerMasterRecord[],
  spec: {
    name: string;
    groupId: string;
    openingType: AnkeEntrySide;
    taxDutyType?: 'CGST' | 'SGST' | 'IGST' | 'VAT' | 'TDS' | 'TCS' | 'Other';
  },
  options: AnkeInvoiceVaultOptions
): Promise<AnkeLedgerMasterRecord> {
  const existing = ledgers.find(
    (l) => normalizeNameKey(l.name) === normalizeNameKey(spec.name)
  );
  if (existing) return existing;

  const mappedTaxType =
    spec.taxDutyType === 'CGST' ||
    spec.taxDutyType === 'SGST' ||
    spec.taxDutyType === 'IGST' ||
    spec.taxDutyType === 'VAT' ||
    spec.taxDutyType === 'Other'
      ? 'GST'
      : spec.taxDutyType === 'TDS'
      ? 'TDS'
      : spec.taxDutyType === 'TCS'
      ? 'TCS'
      : undefined;
  const mappedTaxHead =
    spec.taxDutyType === 'CGST' ||
    spec.taxDutyType === 'SGST' ||
    spec.taxDutyType === 'IGST'
      ? spec.taxDutyType
      : undefined;

  const created = await saveLedgerMaster(
    companyId,
    {
      name: spec.name,
      groupId: spec.groupId,
      openingBalance: 0,
      openingType: spec.openingType,
      taxType: mappedTaxType,
      taxHead: mappedTaxHead,
    },
    {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: 'Owner',
    }
  );
  if (created.success && created.ledger) {
    ledgers.push(created.ledger);
    return created.ledger;
  }

  // Fallback synthetic object if ledger creation could not run
  const fallback: AnkeLedgerMasterRecord = {
    id: `LED_SYS_${spec.name.replace(/[^A-Z0-9]+/gi, '_').toUpperCase()}`,
    name: spec.name,
    groupId: spec.groupId,
    group: spec.groupId,
    parent: spec.groupId,
    openingBalance: 0,
    openingType: spec.openingType,
    maintainBillByBill: false,
    creditPeriodDays: 0,
    creditLimitAmount: 0,
    creditLimitAction: 'Warn',
    gstRegistrationType: 'Unregistered',
    gstin: '',
    pan: '',
    stateCode: '24',
    stateName: 'Gujarat',
    address: '',
    msmeHasWrittenAgreement: false,
    udfValues: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  ledgers.push(fallback);
  return fallback;
}

export interface InvoiceDoubleEntryLedgerRefs {
  partyLedgerId: string;
  partyLedgerName: string;
  tradeLedgerId: string;
  tradeLedgerName: string;
  cgstLedger: { id: string; name: string };
  sgstLedger: { id: string; name: string };
  igstLedger: { id: string; name: string };
  vatLedger: { id: string; name: string };
  blockedItcLedger?: { id: string; name: string };
  rcmPayableLedger?: { id: string; name: string };
  roundOffLedger: { id: string; name: string };
}

/**
 * Converts a calculated `F8: Sales` or `F9: Purchase` invoice into strictly balanced
 * `Total Dr === Total Cr` (`₹0.01` precision) double-entry ledger postings (Rules 4, 12, 39, 52).
 */
export function buildInvoiceDoubleEntryPostings(
  draft: AnkeInvoiceDraft,
  calc: AnkeInvoiceCalculationResult,
  refs: InvoiceDoubleEntryLedgerRefs,
  partyBillAllocations: readonly AnkeBillAllocationItem[] = []
): AnkePostingEntry[] {
  const entries: AnkePostingEntry[] = [];
  const isSales = draft.voucherType === 'F8_SALES';

  // 1. Party Ledger Entry (Sales = Dr Receivable, Purchase = Cr Payable)
  if (calc.partyPayableOrReceivable > 0) {
    const partyEntry: AnkePostingEntry = {
      ledgerId: refs.partyLedgerId,
      ledgerName: refs.partyLedgerName,
      side: isSales ? 'Dr' : 'Cr',
      amount: roundToPaise(calc.partyPayableOrReceivable),
      ...(partyBillAllocations.length > 0
        ? { billAllocations: partyBillAllocations.map((b) => ({ ...b })) }
        : {}),
    };
    entries.push(partyEntry);
  }

  // 2. Trade / Income / Expense Ledger Entry (Sales = Cr, Purchase = Dr)
  if (draft.invoiceMode === 'ACCOUNTING_INVOICE') {
    const grouped = new Map<string, { id: string; name: string; paise: number }>();
    for (const ln of calc.lines) {
      const p = toPaise(ln.taxableValue);
      if (p <= 0) continue;
      const lid = ln.ledgerId || refs.tradeLedgerId;
      const lname = ln.ledgerName || ln.description || refs.tradeLedgerName;
      const prev = grouped.get(lid);
      if (prev) {
        prev.paise += p;
      } else {
        grouped.set(lid, { id: lid, name: lname, paise: p });
      }
    }
    for (const item of grouped.values()) {
      entries.push({
        ledgerId: item.id,
        ledgerName: item.name,
        side: isSales ? 'Cr' : 'Dr',
        amount: roundToPaise(item.paise / 100),
      });
    }
  } else if (calc.taxableSubtotal > 0) {
    entries.push({
      ledgerId: refs.tradeLedgerId,
      ledgerName: refs.tradeLedgerName,
      side: isSales ? 'Cr' : 'Dr',
      amount: roundToPaise(calc.taxableSubtotal),
    });
  }

  // 3. Tax Duties Postings (Sales = Output Cr, Purchase = Input Dr or Sec 17(5) Blocked Dr + RCM Payable Cr)
  const isPurchaseBlocked = !isSales && draft.isBlockedCredit17_5;
  const isPurchaseRcm = !isSales && draft.isReverseCharge;

  if (calc.taxTotal > 0) {
    if (isPurchaseBlocked && refs.blockedItcLedger) {
      entries.push({
        ledgerId: refs.blockedItcLedger.id,
        ledgerName: refs.blockedItcLedger.name,
        side: 'Dr',
        amount: roundToPaise(calc.taxTotal),
      });
    } else {
      if (calc.cgstTotal > 0) {
        entries.push({
          ledgerId: refs.cgstLedger.id,
          ledgerName: refs.cgstLedger.name,
          side: isSales ? 'Cr' : 'Dr',
          amount: roundToPaise(calc.cgstTotal),
        });
      }
      if (calc.sgstTotal > 0) {
        entries.push({
          ledgerId: refs.sgstLedger.id,
          ledgerName: refs.sgstLedger.name,
          side: isSales ? 'Cr' : 'Dr',
          amount: roundToPaise(calc.sgstTotal),
        });
      }
      if (calc.igstTotal > 0) {
        entries.push({
          ledgerId: refs.igstLedger.id,
          ledgerName: refs.igstLedger.name,
          side: isSales ? 'Cr' : 'Dr',
          amount: roundToPaise(calc.igstTotal),
        });
      }
      if (calc.vatTotal > 0) {
        entries.push({
          ledgerId: refs.vatLedger.id,
          ledgerName: refs.vatLedger.name,
          side: isSales ? 'Cr' : 'Dr',
          amount: roundToPaise(calc.vatTotal),
        });
      }
    }

    if (isPurchaseRcm && refs.rcmPayableLedger) {
      entries.push({
        ledgerId: refs.rcmPayableLedger.id,
        ledgerName: refs.rcmPayableLedger.name,
        side: 'Cr',
        amount: roundToPaise(calc.taxTotal),
      });
    }
  }

  // 4. Round Off (+/- ₹0.50 — Rule 12)
  const roundOffPaise = toPaise(calc.roundOff);
  if (Math.abs(roundOffPaise) >= 1) {
    // Sales: +roundOff increases Receivable (Dr), so Round Off is Cr; -roundOff is Dr
    // Purchase: +roundOff increases Payable (Cr), so Round Off is Dr; -roundOff is Cr
    const roundSide: AnkeEntrySide = isSales
      ? roundOffPaise > 0
        ? 'Cr'
        : 'Dr'
      : roundOffPaise > 0
      ? 'Dr'
      : 'Cr';
    entries.push({
      ledgerId: refs.roundOffLedger.id,
      ledgerName: refs.roundOffLedger.name,
      side: roundSide,
      amount: roundToPaise(Math.abs(roundOffPaise) / 100),
    });
  }

  return entries;
}

// ============================================================================
// 6. Ledger Classification Helpers
// ============================================================================

export interface AnkePartyLiveBalance {
  amount: number;
  side: AnkeEntrySide;
  signedNetDr: number;
}

export function filterPartyLedgersForInvoice(
  voucherType: AnkeInvoiceVoucherType,
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): AnkeLedgerMasterRecord[] {
  const allowedGroups =
    voucherType === 'F8_SALES'
      ? new Set(['Sundry Debtors', 'Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c', 'Sundry Creditors'])
      : new Set(['Sundry Creditors', 'Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c', 'Sundry Debtors']);
  const groupById = new Map<string, AnkeAccountGroup>();
  for (const g of groups) groupById.set(g.id, g);

  const matched = ledgers.filter((l) => {
    const chain = resolveLedgerGroupAncestry(groupById.get(l.groupId), groups);
    return chain.some((g) => allowedGroups.has(g.name));
  });
  return matched.length > 0 ? matched : [...ledgers];
}

export function filterTradeLedgersForInvoice(
  voucherType: AnkeInvoiceVoucherType,
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): AnkeLedgerMasterRecord[] {
  const allowedGroups =
    voucherType === 'F8_SALES'
      ? new Set(['Sales Accounts', 'Direct Incomes', 'Indirect Incomes'])
      : new Set(['Purchase Accounts', 'Direct Expenses', 'Indirect Expenses', 'Fixed Assets']);
  const groupById = new Map<string, AnkeAccountGroup>();
  for (const g of groups) groupById.set(g.id, g);

  const matched = ledgers.filter((l) => {
    const chain = resolveLedgerGroupAncestry(groupById.get(l.groupId), groups);
    return chain.some((g) => allowedGroups.has(g.name));
  });
  return matched.length > 0 ? matched : [...ledgers];
}

export function computeLivePartyBalance(
  ledger: AnkeLedgerMasterRecord | null | undefined,
  vouchers: readonly AnkeVoucherRecord[],
  excludeVoucherId?: string
): AnkePartyLiveBalance {
  if (!ledger) {
    return { amount: 0, side: 'Dr', signedNetDr: 0 };
  }
  let netPaise =
    toPaise(Math.abs(Number(ledger.openingBalance) || 0)) *
    (ledger.openingType === 'Cr' ? -1 : 1);

  for (const v of vouchers) {
    if (!isVoucherFinalizedForInvoice(v)) continue;
    if (excludeVoucherId && v.id === excludeVoucherId) continue;
    for (const entry of v.entries ?? []) {
      if (entry.ledgerId !== ledger.id) continue;
      const p = toPaise(Math.abs(Number(entry.amount) || 0));
      netPaise += entry.side === 'Cr' ? -p : p;
    }
  }

  return {
    amount: roundToPaise(Math.abs(netPaise) / 100),
    side: netPaise < 0 ? 'Cr' : 'Dr',
    signedNetDr: roundToPaise(netPaise / 100),
  };
}

// ============================================================================
// 7. End-to-End Persistence (`saveSalesOrPurchaseInvoice`)
// ============================================================================

export async function loadInvoicesForFy(
  companyId: string,
  fyKey: string,
  options: { vault?: AnkeVaultEngine; passphraseOrCompanyKey?: string } = {}
): Promise<{
  vouchers: AnkeVoucherRecord[];
  billReferences: Record<string, unknown>[];
}> {
  const safeId = normalizeCompanyId(companyId);
  const safeFy = normalizeFyKey(fyKey);
  const vault = options.vault ?? ankeVaultEngine;
  const file = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: safeFy,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return {
    vouchers: Array.isArray(file?.vouchers) ? (file.vouchers as AnkeVoucherRecord[]) : [],
    billReferences: Array.isArray(file?.billReferences) ? file.billReferences : [],
  };
}

export async function saveSalesOrPurchaseInvoice(
  companyId: string,
  draft: AnkeInvoiceDraft,
  options: AnkeInvoiceVaultOptions = {}
): Promise<SaveInvoiceResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const isAlteration = Boolean(draft.id);

  // 1. RBAC Enforcement (Rule 32)
  const securityConfig = await loadCompanySecurityConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const permAction = isAlteration ? 'canAlterVouchers' : 'canCreateVouchers';
  const permResult = checkRolePermission(safeId, permAction, {
    role,
    silent: options.silentToast,
    securityConfig,
  });
  if (!permResult.allowed) {
    return {
      success: false,
      error: permResult.reason || 'Insufficient role permission for invoice entry.',
    };
  }

  // 2. Date & GST/ITR Lock Date Guard (Rule 32)
  const isoDate = String(draft.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { success: false, error: 'Enter a valid invoice date (YYYY-MM-DD).' };
  }
  const lockCheck = validateVoucherDateLock(safeId, isoDate, role, {
    securityConfig,
    operation: isAlteration ? 'alter' : 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    showToastOnBlock: !options.silentToast,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      error: lockCheck.message,
      lockBlocked: true,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  // 3. Load Company F11, Ledgers, Groups, Stock Items, Existing Vouchers
  const loadedF11 = await loadCompanyFeatureConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const f11: AnkeF11FeatureConfig = {
    ...loadedF11,
    ...(options.f11Override ?? {}),
  };

  await initializeDefaultChartOfAccounts(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });
  const { ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const stockItems = await loadAllStockItems(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const fyKey = resolveIndianFyFromIsoDate(isoDate).fyKey;
  const { vouchers: existingVouchers, billReferences: existingOpeningBillRefs } =
    await loadInvoicesForFy(safeId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });

  // 4. Validate Party & Active Lines
  const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId);
  if (!partyLedger) {
    return { success: false, error: 'Select a valid Party A/c ledger before saving.' };
  }

  const nonEmptyLines = draft.lines.filter(
    (l) =>
      String(l.itemName || l.ledgerName || '').trim() !== '' &&
      (Number(l.rate) || 0) > 0 &&
      (draft.invoiceMode === 'ACCOUNTING_INVOICE' || !l.enableQuantity || (Number(l.qty) || 0) > 0)
  );
  if (nonEmptyLines.length === 0) {
    return {
      success: false,
      error: 'Add at least one valid item or service line with a positive rate.',
    };
  }

  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);
  const workingDraft: AnkeInvoiceDraft = {
    ...draft,
    lines: nonEmptyLines,
  };
  const calc = calculateInvoiceTotals(workingDraft, {
    companyStateCode,
    f11,
    enableQuantityColumn: options.enableInventoryColumn,
  });

  if (calc.taxableSubtotal <= 0 && calc.grandTotal <= 0) {
    return { success: false, error: 'Invoice total must be greater than ₹0.00.' };
  }

  // 5. UDF Validation (Rule 61 — "SALES" | "PURCHASE")
  const udfTarget = draft.voucherType === 'F8_SALES' ? 'SALES' : 'PURCHASE';
  const udfDefs =
    options.udfDefinitions ??
    (await loadCompanyUdfDefinitions(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }));
  const targetUdfDefs = udfDefs.filter((d) => d.targetEntity === udfTarget);
  const udfValidation = validateUdfFieldValues(targetUdfDefs, draft.udfValues);
  if (!udfValidation.valid) {
    const udfErrorList = Object.values(udfValidation.errors);
    return {
      success: false,
      error: udfErrorList[0] || 'Required custom fields are missing.',
      errors: udfErrorList,
    };
  }

  // 6. Voucher Numbering (Rule 28)
  let voucherNo = String(draft.voucherNo || '').trim();
  if (!isAlteration) {
    if (!voucherNo) {
      const gen = await generateNextVoucherNumber(safeId, draft.voucherType, isoDate, {
        seriesId: draft.seriesId,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      voucherNo = gen.voucherNumber;
    }
  } else if (!voucherNo) {
    const prev = existingVouchers.find((v) => v.id === draft.id) as
      | Record<string, unknown>
      | undefined;
    voucherNo = String(prev?.voucherNo || prev?.voucherNumber || '');
  }

  // 7. Real-Time Credit Limit & Overdue Exposure Guard + Bill-by-Bill (Rules 10, 28, 30, 62, 67)
  const isSales = draft.voucherType === 'F8_SALES';
  const partySide: AnkeEntrySide = isSales ? 'Dr' : 'Cr';
  let creditExposure: AnkePartyCreditExposureResult | undefined;
  let creditOverrideApproved = false;

  if (isSales && draft.voucherStatusTag === 'REGULAR') {
    creditExposure = await evaluatePartyCreditExposure(
      safeId,
      partyLedger.id,
      calc.partyPayableOrReceivable,
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        fyKey,
        asOfDate: isoDate,
        partyLedger,
        vouchers: existingVouchers,
        openingBillReferences: existingOpeningBillRefs,
        excludeVoucherId: draft.id,
        excludeOrderId: draft.sourceOrderId,
      }
    );

    if (creditExposure.decision === 'HARD_BLOCK') {
      if (options.creditLimitOverride) {
        const overrideAudit = await verifyAndLogCreditLimitOverride(
          safeId,
          {
            override: options.creditLimitOverride,
            exposure: creditExposure,
            documentType: 'F8_SALES',
            documentRef: voucherNo || draft.id || 'NEW_SALES',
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
        creditOverrideApproved = true;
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
    } else if (creditExposure.decision === 'WARN' && !options.silentToast && typeof document !== 'undefined') {
      showToast(creditExposure.summaryMessage, 'warning', 2000);
    }
  }

  let billAllocations: AnkeBillAllocationItem[] = Array.isArray(draft.billAllocations)
    ? draft.billAllocations.map((b) => ({ ...b }))
    : [];

  const billWiseActive =
    f11.enableBillWiseDetails && Boolean(partyLedger.maintainBillByBill);
  if (billWiseActive) {
    if (billAllocations.length === 0 && calc.partyPayableOrReceivable > 0) {
      const refName =
        !isSales && draft.supplierInvoiceNo.trim()
          ? draft.supplierInvoiceNo.trim()
          : voucherNo || 'NEW-REF';
      const billBaseDate =
        !isSales && /^\d{4}-\d{2}-\d{2}$/.test(draft.supplierInvoiceDate)
          ? draft.supplierInvoiceDate
          : isoDate;
      billAllocations = [
        {
          refType: 'New Ref',
          refName,
          billDate: billBaseDate,
          dueDate: calculateDueDateFromCreditDays(
            billBaseDate,
            partyLedger.creditPeriodDays || 0
          ),
          creditDays: partyLedger.creditPeriodDays || 0,
          amount: calc.partyPayableOrReceivable,
          side: partySide,
        },
      ];
    }

    const partyBal = computeLivePartyBalance(partyLedger, existingVouchers, draft.id);
    const pendingBills = computePartyPendingBillsFromData({
      ledgerId: partyLedger.id,
      ledger: partyLedger,
      openingBillReferences: existingOpeningBillRefs,
      vouchers: existingVouchers,
      asOfIsoDate: isoDate,
      excludeVoucherId: draft.id,
    });
    const effectiveBbLedger: AnkeLedgerMasterRecord =
      creditOverrideApproved || partyLedger.creditLimitMode === 'OFF'
        ? {
            ...partyLedger,
            creditLimitAmount: 0,
            creditLimitAction: 'Warn',
            creditLimitMode: 'OFF',
          }
        : partyLedger;
    const bbCheck = validateBillAllocations(calc.partyPayableOrReceivable, billAllocations, {
      ledger: effectiveBbLedger,
      pendingBills,
      currentPartyNetDr: partyBal.signedNetDr,
      lineSide: partySide,
      silentCreditToast: options.silentToast,
    });
    if (!bbCheck.valid) {
      return {
        success: false,
        error: bbCheck.errors[0] || 'Bill-by-Bill allocation validation failed.',
        errors: bbCheck.errors,
        creditExposure,
      };
    }
  }

  // 8. Ensure Trade & Statutory Tax Ledgers Exist in masters.anke
  let tradeLedger = ledgers.find((l) => l.id === draft.tradeLedgerId);
  if (!tradeLedger) {
    tradeLedger = await ensureSystemInvoiceLedger(
      safeId,
      ledgers,
      isSales
        ? { name: 'Sales Accounts', groupId: 'GRP_SALES_ACCOUNTS', openingType: 'Cr' }
        : { name: 'Purchase Accounts', groupId: 'GRP_PURCHASE_ACCOUNTS', openingType: 'Dr' },
      options
    );
  }

  const cgstLedger = await ensureSystemInvoiceLedger(
    safeId,
    ledgers,
    {
      name: isSales ? 'Output CGST' : 'Input CGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isSales ? 'Cr' : 'Dr',
      taxDutyType: 'CGST',
    },
    options
  );
  const sgstLedger = await ensureSystemInvoiceLedger(
    safeId,
    ledgers,
    {
      name: isSales ? 'Output SGST' : 'Input SGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isSales ? 'Cr' : 'Dr',
      taxDutyType: 'SGST',
    },
    options
  );
  const igstLedger = await ensureSystemInvoiceLedger(
    safeId,
    ledgers,
    {
      name: isSales ? 'Output IGST' : 'Input IGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isSales ? 'Cr' : 'Dr',
      taxDutyType: 'IGST',
    },
    options
  );
  const vatLedger = await ensureSystemInvoiceLedger(
    safeId,
    ledgers,
    {
      name: isSales ? 'Output Gujarat VAT' : 'Input Gujarat VAT',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isSales ? 'Cr' : 'Dr',
      taxDutyType: 'VAT',
    },
    options
  );
  const roundOffLedger = await ensureSystemInvoiceLedger(
    safeId,
    ledgers,
    {
      name: 'Round Off',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingType: 'Dr',
    },
    options
  );

  const blockedItcLedger =
    !isSales && draft.isBlockedCredit17_5
      ? await ensureSystemInvoiceLedger(
          safeId,
          ledgers,
          {
            name: 'Ineligible ITC (Sec 17(5))',
            groupId: 'GRP_INDIRECT_EXPENSES',
            openingType: 'Dr',
          },
          options
        )
      : undefined;

  const rcmPayableLedger =
    !isSales && draft.isReverseCharge
      ? await ensureSystemInvoiceLedger(
          safeId,
          ledgers,
          {
            name: 'RCM GST Payable',
            groupId: 'GRP_DUTIES_TAXES',
            openingType: 'Cr',
            taxDutyType: 'Other',
          },
          options
        )
      : undefined;

  // 9. Build & Validate Double-Entry Postings (Rule 4 & Rule 39)
  const entries = buildInvoiceDoubleEntryPostings(
    workingDraft,
    calc,
    {
      partyLedgerId: partyLedger.id,
      partyLedgerName: partyLedger.name,
      tradeLedgerId: tradeLedger.id,
      tradeLedgerName: tradeLedger.name,
      cgstLedger: { id: cgstLedger.id, name: cgstLedger.name },
      sgstLedger: { id: sgstLedger.id, name: sgstLedger.name },
      igstLedger: { id: igstLedger.id, name: igstLedger.name },
      vatLedger: { id: vatLedger.id, name: vatLedger.name },
      blockedItcLedger: blockedItcLedger
        ? { id: blockedItcLedger.id, name: blockedItcLedger.name }
        : undefined,
      rcmPayableLedger: rcmPayableLedger
        ? { id: rcmPayableLedger.id, name: rcmPayableLedger.name }
        : undefined,
      roundOffLedger: { id: roundOffLedger.id, name: roundOffLedger.name },
    },
    billAllocations
  );

  const balanceCheck = validateDoubleEntry(entries);
  if (!balanceCheck.valid) {
    return {
      success: false,
      error: `Double-entry imbalance detected (Dr ₹${formatInrAmount(balanceCheck.totalDebit)} vs Cr ₹${formatInrAmount(balanceCheck.totalCredit)}).`,
    };
  }

  // 10. Statutory & Negative Stock Alerts (Rules 14, 52, 53)
  const stockBalances = computeLiveStockBalances(stockItems, existingVouchers, {
    excludeVoucherId: draft.id,
  });
  const alerts = evaluateInvoiceStatutoryAndStockAlerts({
    draft: workingDraft,
    calc,
    f11,
    stockBalances,
  });

  if (!options.silentToast) {
    for (const alert of alerts) {
      if (alert.code === 'EWAY_BILL_THRESHOLD' || alert.code === 'NEGATIVE_STOCK') {
        showToast(alert.message, alert.severity === 'danger' ? 'error' : 'warning', 2000);
      }
    }
  }

  // 11. Maker-Checker Status (Rule 62)
  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: f11.enableMakerChecker,
  });

  const nowIso = new Date().toISOString();
  const prevVoucher = isAlteration
    ? (existingVouchers.find((v) => v.id === draft.id) as
        | AnkePersistedInvoiceVoucher
        | undefined)
    : undefined;

  const voucherId =
    draft.id ||
    `VCH_${isSales ? 'SAL' : 'PUR'}_${Date.now().toString(36).toUpperCase()}_${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;

  const statusLower: 'active' | 'optional' | 'memorandum' =
    draft.voucherStatusTag === 'OPTIONAL'
      ? 'optional'
      : draft.voucherStatusTag === 'MEMORANDUM'
      ? 'memorandum'
      : 'active';

  const persisted: AnkePersistedInvoiceVoucher = {
    id: voucherId,
    voucherNo,
    voucherType: draft.voucherType,
    type: isSales ? 'SALES' : 'PURCHASE',
    invoiceMode: draft.invoiceMode,
    documentTitle: calc.documentTitle,
    taxRegime: calc.taxRegime,
    seriesId: draft.seriesId,
    date: isoDate,
    fyKey,
    supplierInvoiceNo: !isSales ? draft.supplierInvoiceNo.trim() : undefined,
    supplierInvoiceDate: !isSales ? draft.supplierInvoiceDate.trim() : undefined,
    partyLedgerId: partyLedger.id,
    partyLedgerName: partyLedger.name,
    partyGstin: (draft.partyGstin || partyLedger.gstin || '').trim(),
    placeOfSupplyCode: normalizeStateCode(draft.placeOfSupplyCode || partyLedger.stateCode) || companyStateCode,
    tradeLedgerId: tradeLedger.id,
    tradeLedgerName: tradeLedger.name,
    isReverseCharge: !isSales && Boolean(draft.isReverseCharge),
    isBlockedCredit17_5: !isSales && Boolean(draft.isBlockedCredit17_5),
    transporterName: draft.transporterName.trim() || undefined,
    vehicleNo: draft.vehicleNo.trim() || undefined,
    lrBiltyNo: draft.lrBiltyNo ? draft.lrBiltyNo.trim() : undefined,
    orderChallanRef: draft.orderChallanRef.trim() || undefined,
    sourceOrderId: draft.sourceOrderId ? draft.sourceOrderId.trim() : undefined,
    sourceChallanId: draft.sourceChallanId ? draft.sourceChallanId.trim() : undefined,
    sourceChallanIds:
      Array.isArray(draft.sourceChallanIds) && draft.sourceChallanIds.length > 0
        ? [...draft.sourceChallanIds]
        : undefined,
    sourceChallanNos:
      Array.isArray(draft.sourceChallanNos) && draft.sourceChallanNos.length > 0
        ? [...draft.sourceChallanNos]
        : undefined,
    stockAlreadyMovedByChallan: Boolean(
      draft.stockAlreadyMovedByChallan ||
        draft.sourceChallanId ||
        (Array.isArray(draft.sourceChallanIds) && draft.sourceChallanIds.length > 0)
    )
      ? true
      : undefined,
    voucherStatusTag: draft.voucherStatusTag,
    status: statusLower,
    approvalStatus,
    submittedBy: options.userName || role,
    submittedRole: role,
    submittedAt: nowIso,
    lines: calc.lines,
    taxableSubtotal: calc.taxableSubtotal,
    cgstTotal: calc.cgstTotal,
    sgstTotal: calc.sgstTotal,
    igstTotal: calc.igstTotal,
    vatTotal: calc.vatTotal,
    taxTotal: calc.taxTotal,
    roundOff: calc.roundOff,
    totalAmount: calc.grandTotal,
    partyPayableOrReceivable: calc.partyPayableOrReceivable,
    rateWiseSummary: calc.rateWiseSummary,
    hsnWiseSummary: calc.hsnWiseSummary,
    entries,
    billAllocations,
    narration: draft.narration.trim(),
    udfValues: { ...draft.udfValues },
    statutoryAlerts: alerts,
    createdAt: prevVoucher?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  // 12. Commit Numbering Sequence & Save AES-256 Encrypted vouchers_YYYY_YY.anke (Rule 67)
  if (!isAlteration) {
    await commitVoucherNumber(safeId, draft.voucherType, isoDate, {
      seriesId: draft.seriesId,
      voucherNumber: voucherNo || undefined,
      voucherId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
  }

  const nextVouchers = isAlteration
    ? existingVouchers.map((v) => (v.id === voucherId ? persisted : v))
    : [...existingVouchers, persisted];

  const vouchersFile: AnkeVouchersFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    fyKey,
    vouchers: nextVouchers as unknown as Record<string, unknown>[],
    billReferences: existingOpeningBillRefs,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'vouchers', vouchersFile, {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 13. Rebuild O(1) Accounting Engine Indexes on Finalized Vouchers Only (Rules 17, 62, 92)
  engine.rebuildIndexes(
    {
      company: { id: safeId },
      ledgers,
      vouchers: nextVouchers.filter(isVoucherFinalizedForInvoice),
      stockItems,
    } as unknown as AnkeErpStateLike,
    safeId
  );

  // 14. Sticky Working Date (Rule 22) & Tamper-Proof Edit Log (Rule 62)
  recordStickyVoucherDate(safeId, isoDate);

  if (f11.enableEditLog) {
    await appendTamperProofEditLog(
      safeId,
      {
        action: isAlteration ? 'ALTER' : 'CREATE',
        entityType: draft.voucherType,
        entityId: voucherId,
        summary: `${isAlteration ? 'Altered' : 'Created'} ${calc.documentTitle} ${voucherNo} for ${partyLedger.name} (₹${formatInrAmount(calc.grandTotal)})`,
        beforeSnapshot: prevVoucher ? (prevVoucher as unknown as Record<string, unknown>) : null,
        afterSnapshot: persisted as unknown as Record<string, unknown>,
        userName: options.userName || role,
        role,
      },
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
  }

  return {
    success: true,
    voucher: persisted,
    alerts,
    creditExposure,
  };
}

// ============================================================================
// 8. Pure XSS-Safe 60-30-10 Matte Ivory HTML Renderer (Rules 1, 2, 8, 91, 99, 100)
// ============================================================================

export interface RenderInvoiceHtmlContext {
  draft: AnkeInvoiceDraft;
  calc: AnkeInvoiceCalculationResult;
  f11: AnkeF11FeatureConfig;
  prefs: AnkeWorkspacePreferences;
  companyStateCode: string;
  partyLedger: AnkeLedgerMasterRecord | null;
  partyBalance: AnkePartyLiveBalance;
  stockBalances: Map<string, number>;
  lastRateByRow: Map<number, AnkeLastRateLookupResult | null>;
  alerts: readonly AnkeInvoiceAlert[];
  activeRowIndex: number;
  enableQuantityColumn: boolean;
  isAlteration: boolean;
  hasActiveUdfs?: boolean;
}

export function renderSalesOrPurchaseInvoiceHtml(ctx: RenderInvoiceHtmlContext): string {
  const {
    draft,
    calc,
    f11,
    prefs,
    companyStateCode,
    partyLedger,
    partyBalance,
    stockBalances,
    lastRateByRow,
    alerts,
    activeRowIndex,
    enableQuantityColumn,
    isAlteration,
    hasActiveUdfs = false,
  } = ctx;

  const isSales = draft.voucherType === 'F8_SALES';
  const isItemMode = draft.invoiceMode === 'ITEM_INVOICE';
  const showTaxColumns = f11.enableGST || f11.enableGujaratVAT;
  const showVatMode = calc.taxRegime === 'GUJARAT_VAT';
  const showQtyCols = isItemMode && enableQuantityColumn;
  const showDiscountCol = Boolean(prefs.showLineDiscountPct);
  const showCurBal = Boolean(prefs.showPartyLiveBalance);

  const supplyBadgeText =
    calc.taxRegime === 'GST_INTER'
      ? `Inter-State IGST (${companyStateCode} → ${draft.placeOfSupplyCode})`
      : calc.taxRegime === 'GST_INTRA'
      ? `Intra-State CGST + SGST (${companyStateCode})`
      : calc.taxRegime === 'GUJARAT_VAT'
      ? 'Gujarat VAT Regime'
      : 'Non-GST / Exempt';

  const alertsHtml =
    alerts.length > 0
      ? `
        <div class="anke-inv-alerts" data-inv-alerts="1">
          ${alerts
            .map(
              (a) => `
                <div class="anke-inv-alert-bar is-${a.severity}" role="status" data-inv-alert-code="${escapeAnkeHtml(a.code)}">
                  <span><strong>${escapeAnkeHtml(a.title)}:</strong> ${escapeAnkeHtml(a.message)}</span>
                </div>
              `
            )
            .join('')}
        </div>
      `
      : '';

  const stateOptionsHtml = INDIAN_GST_STATES.map((st) => {
    const selected = st.code === draft.placeOfSupplyCode ? 'selected' : '';
    return `<option value="${escapeAnkeHtml(st.code)}" ${selected}>${escapeAnkeHtml(`${st.code} - ${st.name}`)}</option>`;
  }).join('');

  const gstRateOptions = ALLOWED_SALES_GST_RATES.map((r) => ({ value: r, label: `${r}%` }));
  const vatRateOptions = ALLOWED_GUJARAT_VAT_RATES.map((r) => ({ value: r, label: `${r}%` }));
  const activeTaxOptions = showVatMode ? vatRateOptions : gstRateOptions;

  const linesHtml = draft.lines
    .map((ln, idx) => {
      const cLine = calc.lines[idx];
      const isActive = idx === activeRowIndex;
      const availStock = ln.itemId ? stockBalances.get(ln.itemId) ?? 0 : null;
      const isNegStock =
        isSales &&
        isItemMode &&
        ln.itemId !== '' &&
        ln.enableQuantity &&
        availStock !== null &&
        ln.qty > availStock;
      const lastRate = lastRateByRow.get(idx) ?? null;

      const subhints: string[] = [];
      if (isItemMode && ln.itemId && availStock !== null) {
        subhints.push(
          `<span class="${isNegStock ? 'is-warn' : ''}">Stock: ${escapeAnkeHtml(String(availStock))} ${escapeAnkeHtml(ln.unit)}</span>`
        );
      }
      if (lastRate) {
        subhints.push(
          `<span>Last Rate: ₹${escapeAnkeHtml(formatInrAmount(lastRate.rate))} (${escapeAnkeHtml(lastRate.date)})</span>`
        );
      }

      const selectedRate = showVatMode ? ln.vatRate : ln.gstRate;

      return `
        <tr class="${isActive ? 'is-active-row' : ''} ${isNegStock ? 'is-neg-stock' : ''}" data-inv-row="${idx}">
          <td style="width: 34px; text-align: center; color: var(--text-charcoal-muted);">${idx + 1}</td>
          <td style="min-width: 220px;">
            <input
              type="text"
              class="anke-inv-cell-input"
              value="${escapeAnkeHtml(isItemMode ? ln.itemName : ln.ledgerName)}"
              placeholder="${isItemMode ? 'Select Stock Item' : 'Select Service Ledger'}"
              data-inv-lookup="${isItemMode ? 'ITEM' : 'SERVICE_LEDGER'}"
              data-anke-lookup="1"
              data-inv-row-idx="${idx}"
              data-anke-nav="1"
              autocomplete="off"
            />
            ${subhints.length > 0 ? `<div class="anke-inv-row-subhint">${subhints.join('')}</div>` : ''}
          </td>
          ${
            showTaxColumns
              ? `
                <td style="width: 108px;">
                  <input
                    type="text"
                    class="anke-inv-cell-input"
                    value="${escapeAnkeHtml(ln.hsnSac)}"
                    placeholder="${isItemMode ? 'HSN' : 'SAC'}"
                    data-inv-field="hsnSac"
                    data-inv-row-idx="${idx}"
                    data-anke-nav="1"
                  />
                </td>
              `
              : ''
          }
          ${
            showQtyCols
              ? `
                <td style="width: 92px;">
                  <input
                    type="text"
                    class="anke-inv-cell-input is-num"
                    value="${ln.enableQuantity ? escapeAnkeHtml(String(ln.qty)) : '—'}"
                    ${ln.enableQuantity ? '' : 'disabled'}
                    data-inv-field="qty"
                    data-inv-row-idx="${idx}"
                    data-anke-math="1"
                    data-anke-nav="1"
                  />
                </td>
                <td style="width: 84px;">
                  <select
                    class="anke-inv-cell-input"
                    data-inv-field="unit"
                    data-inv-row-idx="${idx}"
                    data-anke-nav="1"
                  >
                    ${ALLOWED_STOCK_UNITS.map(
                      (u) =>
                        `<option value="${escapeAnkeHtml(u)}" ${ln.unit === u ? 'selected' : ''}>${escapeAnkeHtml(u)}</option>`
                    ).join('')}
                  </select>
                </td>
              `
              : ''
          }
          <td style="width: 118px;">
            <input
              type="text"
              class="anke-inv-cell-input is-num"
              value="${ln.rate > 0 ? escapeAnkeHtml(String(ln.rate)) : ''}"
              placeholder="0.00"
              data-inv-field="rate"
              data-inv-row-idx="${idx}"
              data-anke-math="1"
              data-anke-nav="1"
            />
          </td>
          ${
            showDiscountCol
              ? `
                <td style="width: 82px;">
                  <input
                    type="text"
                    class="anke-inv-cell-input is-num"
                    value="${ln.discountPct > 0 ? escapeAnkeHtml(String(ln.discountPct)) : ''}"
                    placeholder="0%"
                    data-inv-field="discountPct"
                    data-inv-row-idx="${idx}"
                    data-anke-math="1"
                    data-anke-nav="1"
                  />
                </td>
              `
              : ''
          }
          ${
            showTaxColumns
              ? `
                <td style="width: 86px;">
                  <select
                    class="anke-inv-cell-input is-num"
                    data-inv-field="${showVatMode ? 'vatRate' : 'gstRate'}"
                    data-inv-row-idx="${idx}"
                    data-anke-nav="1"
                  >
                    ${activeTaxOptions
                      .map(
                        (opt) =>
                          `<option value="${opt.value}" ${Number(selectedRate) === opt.value ? 'selected' : ''}>${opt.label}</option>`
                      )
                      .join('')}
                  </select>
                </td>
              `
              : ''
          }
          <td class="is-num" style="width: 132px; font-weight: 700;">
            ₹${escapeAnkeHtml(formatInrAmount(cLine?.taxableValue ?? 0))}
          </td>
          <td style="width: 34px; text-align: center;">
            <button
              type="button"
              class="anke-btn anke-btn-ghost anke-btn-sm"
              data-inv-remove-row="${idx}"
              title="Remove line"
              aria-label="Remove line ${idx + 1}"
            >×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  const billSummaryText = summarizeBillAllocations(draft.billAllocations);

  return `
    <div class="anke-inv-wrap" data-inv-root="1" data-inv-type="${escapeAnkeHtml(draft.voucherType)}">
      <!-- Top Document Title & Mode Bar -->
      <div class="anke-inv-banner">
        <div class="anke-inv-banner-left">
          <span class="anke-inv-doc-title ${calc.documentTitle === 'BILL OF SUPPLY' ? 'is-bos' : ''}" data-inv-doc-title="1">
            ${escapeAnkeHtml(calc.documentTitle)}
          </span>
          <div class="anke-inv-meta-strip">
            <strong>${isSales ? 'F8: Sales' : 'F9: Purchase'}</strong>
            <span class="anke-inv-meta-sep">·</span>
            <span>${escapeAnkeHtml(supplyBadgeText)}</span>
            ${isAlteration ? '<span class="anke-inv-meta-sep">·</span><span>Alteration Mode</span>' : ''}
          </div>
        </div>
        <div class="anke-inv-banner-right">
          <div class="anke-inv-mode-toggle" role="tablist" aria-label="Invoice Entry Mode">
            <button
              type="button"
              class="anke-inv-mode-btn ${isItemMode ? 'is-active' : ''}"
              data-inv-set-mode="ITEM_INVOICE"
            >Item Invoice</button>
            <button
              type="button"
              class="anke-inv-mode-btn ${!isItemMode ? 'is-active' : ''}"
              data-inv-set-mode="ACCOUNTING_INVOICE"
            >Accounting / Service</button>
          </div>
          <button type="button" class="anke-btn anke-btn-ghost anke-btn-sm" data-inv-action="f12">
            F12: Configure
          </button>
        </div>
      </div>

      ${alertsHtml}

      <!-- Single-Entry Party & Invoice Header Card -->
      <div class="anke-inv-header-card">
        <div class="anke-inv-header-grid">
          <div class="anke-inv-field is-span-2">
            <label class="anke-inv-label" for="anke-inv-party">
              <span>Party A/c Name *</span>
              ${
                showCurBal && partyLedger
                  ? `<span class="anke-inv-cur-bal" data-inv-cur-bal="1">Cur Bal: ₹${escapeAnkeHtml(formatInrAmount(partyBalance.amount))} ${partyBalance.side}</span>`
                  : ''
              }
            </label>
            <input
              id="anke-inv-party"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(draft.partyLedgerName)}"
              placeholder="Select Party A/c"
              data-inv-lookup="PARTY"
              data-anke-lookup="1"
              data-anke-nav="1"
              autocomplete="off"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-inv-vchno">
              <span>${isSales ? 'Invoice No.' : 'Voucher No.'}</span>
            </label>
            <input
              id="anke-inv-vchno"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(draft.voucherNo)}"
              placeholder="Auto-generated"
              data-inv-header="voucherNo"
              data-anke-nav="1"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-inv-date">
              <span>Invoice Date</span>
            </label>
            <input
              id="anke-inv-date"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(draft.date)}"
              placeholder="YYYY-MM-DD"
              data-inv-header="date"
              data-anke-nav="1"
            />
          </div>

          ${
            isItemMode
              ? `
                <div class="anke-inv-field is-span-2">
                  <label class="anke-inv-label" for="anke-inv-trade-ledger">
                    <span>${isSales ? 'Sales Ledger' : 'Purchase Ledger'}</span>
                  </label>
                  <input
                    id="anke-inv-trade-ledger"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.tradeLedgerName)}"
                    placeholder="${isSales ? 'Sales Accounts (Auto)' : 'Purchase Accounts (Auto)'}"
                    data-inv-lookup="TRADE_LEDGER"
                    data-anke-lookup="1"
                    data-anke-nav="1"
                    autocomplete="off"
                  />
                </div>
              `
              : ''
          }

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-inv-pos">
              <span>Place of Supply</span>
            </label>
            <select
              id="anke-inv-pos"
              class="anke-select"
              data-inv-header="placeOfSupplyCode"
              data-anke-nav="1"
            >
              ${stateOptionsHtml}
            </select>
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-inv-gstin">
              <span>Party GSTIN</span>
            </label>
            <input
              id="anke-inv-gstin"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(draft.partyGstin)}"
              placeholder="Unregistered / 15-char GSTIN"
              data-inv-header="partyGstin"
              data-anke-nav="1"
            />
          </div>

          ${
            !isSales
              ? `
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-inv-sup-no">
                    <span>Supplier Invoice No.</span>
                  </label>
                  <input
                    id="anke-inv-sup-no"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.supplierInvoiceNo)}"
                    placeholder="Vendor Bill No."
                    data-inv-header="supplierInvoiceNo"
                    data-anke-nav="1"
                  />
                </div>
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-inv-sup-date">
                    <span>Supplier Invoice Date</span>
                  </label>
                  <input
                    id="anke-inv-sup-date"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.supplierInvoiceDate)}"
                    placeholder="YYYY-MM-DD"
                    data-inv-header="supplierInvoiceDate"
                    data-anke-nav="1"
                  />
                </div>
              `
              : ''
          }

          ${
            prefs.showTransporterVehicle
              ? `
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-inv-transporter">
                    <span>Transporter Name</span>
                  </label>
                  <input
                    id="anke-inv-transporter"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.transporterName)}"
                    placeholder="Transport / Logistics"
                    data-inv-header="transporterName"
                    data-anke-nav="1"
                  />
                </div>
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-inv-vehicle">
                    <span>Vehicle No.</span>
                  </label>
                  <input
                    id="anke-inv-vehicle"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.vehicleNo)}"
                    placeholder="GJ-01-XX-0000"
                    data-inv-header="vehicleNo"
                    data-anke-nav="1"
                  />
                </div>
              `
              : ''
          }

          ${
            prefs.showOrderChallanRef
              ? `
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-inv-order-ref">
                    <span>Order / Challan Ref</span>
                  </label>
                  <input
                    id="anke-inv-order-ref"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.orderChallanRef)}"
                    placeholder="PO / DC Reference"
                    data-inv-header="orderChallanRef"
                    data-anke-nav="1"
                  />
                </div>
              `
              : ''
          }
        </div>

        ${
          partyLedger
            ? `
              <div class="anke-inv-party-meta">
                <span><strong>GST Reg:</strong> ${escapeAnkeHtml(partyLedger.gstRegistrationType || 'Unregistered')}</span>
                <span><strong>State:</strong> ${escapeAnkeHtml(resolveIndianStateLabel(draft.placeOfSupplyCode))}</span>
                ${
                  (partyLedger.creditPeriodDays ?? 0) > 0
                    ? `<span><strong>Credit Days:</strong> ${partyLedger.creditPeriodDays}d</span>`
                    : ''
                }
                ${
                  (partyLedger.creditLimitAmount ?? 0) > 0
                    ? `<span><strong>Credit Limit:</strong> ₹${escapeAnkeHtml(formatInrAmount(partyLedger.creditLimitAmount ?? 0))} (${escapeAnkeHtml(partyLedger.creditLimitAction || 'Warn')})</span>`
                    : ''
                }
              </div>
            `
            : ''
        }

        ${
          !isSales
            ? `
              <div class="anke-inv-flags-row" data-inv-purchase-flags="1">
                <label class="anke-inv-check-label">
                  <input
                    type="checkbox"
                    ${draft.isReverseCharge ? 'checked' : ''}
                    data-inv-flag="isReverseCharge"
                  />
                  <span>Reverse Charge (RCM)</span>
                </label>
                <label class="anke-inv-check-label">
                  <input
                    type="checkbox"
                    ${draft.isBlockedCredit17_5 ? 'checked' : ''}
                    data-inv-flag="isBlockedCredit17_5"
                  />
                  <span>Section 17(5) Blocked Credit (Ineligible ITC)</span>
                </label>
              </div>
            `
            : ''
        }
      </div>

      <!-- Full-Width Invoice Grid -->
      <div class="anke-inv-grid-card">
        <table class="anke-inv-table" aria-label="Invoice line items">
          <thead>
            <tr>
              <th style="text-align: center;">#</th>
              <th>${isItemMode ? 'Name of Item' : 'Particulars / Service Ledger'}</th>
              ${showTaxColumns ? `<th>${isItemMode ? 'HSN / SAC' : 'SAC'}</th>` : ''}
              ${showQtyCols ? '<th class="is-num">Qty</th><th>Unit</th>' : ''}
              <th class="is-num">${isItemMode ? 'Rate (₹)' : 'Amount (₹)'}</th>
              ${showDiscountCol ? '<th class="is-num">Disc %</th>' : ''}
              ${showTaxColumns ? `<th class="is-num">${showVatMode ? 'VAT %' : 'GST %'}</th>` : ''}
              <th class="is-num">Taxable Value</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${linesHtml}
          </tbody>
        </table>
        <div class="anke-inv-grid-footer">
          <button type="button" class="anke-btn anke-btn-ghost anke-btn-sm" data-inv-action="add-row">
            + Add Line
          </button>
          <div>
            <span>Taxable Subtotal:</span>
            <strong style="font-family: var(--font-mono); margin-left: 6px;">
              ₹${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}
            </strong>
          </div>
        </div>
      </div>

      <!-- Bottom Split: Narration & Bill-by-Bill | Auto-Tax & Round Off Summary -->
      <div class="anke-inv-bottom-split">
        <div class="anke-inv-panel">
          <div class="anke-inv-panel-title">Narration &amp; Bill Details</div>
          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-inv-narration">
              <span>Narration</span>
            </label>
            <textarea
              id="anke-inv-narration"
              class="anke-input"
              rows="2"
              placeholder="Enter narration..."
              data-inv-header="narration"
              data-anke-enter-submit="1"
              data-anke-nav="1"
            >${escapeAnkeHtml(draft.narration)}</textarea>
          </div>

          <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
            <div style="font-size: 12px; color: var(--text-charcoal-muted);">
              <strong>Bill Ref:</strong>
              <span>${escapeAnkeHtml(billSummaryText || (f11.enableBillWiseDetails && partyLedger?.maintainBillByBill ? `Auto New Ref (${draft.voucherNo || 'Next No.'})` : 'Not Applicable'))}</span>
            </div>
            ${
              f11.enableBillWiseDetails && partyLedger?.maintainBillByBill
                ? `<button type="button" class="anke-btn anke-btn-ghost anke-btn-sm" data-inv-action="open-bills">Bill-by-Bill Allocation</button>`
                : ''
            }
          </div>

          ${hasActiveUdfs ? '<div data-inv-udf-host="1"></div>' : ''}
        </div>

        <div class="anke-inv-panel">
          <div class="anke-inv-panel-title">Tax &amp; Invoice Summary</div>
          <table class="anke-inv-tax-table">
            <tbody>
              <tr>
                <td>Taxable Value</td>
                <td class="is-amt">₹${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}</td>
              </tr>
              ${
                calc.taxRegime === 'GST_INTRA'
                  ? `
                    <tr>
                      <td>${isSales ? 'Output CGST' : draft.isBlockedCredit17_5 ? 'CGST (Sec 17(5) Blocked)' : 'Input CGST'}</td>
                      <td class="is-amt">₹${escapeAnkeHtml(formatInrAmount(calc.cgstTotal))}</td>
                    </tr>
                    <tr>
                      <td>${isSales ? 'Output SGST' : draft.isBlockedCredit17_5 ? 'SGST (Sec 17(5) Blocked)' : 'Input SGST'}</td>
                      <td class="is-amt">₹${escapeAnkeHtml(formatInrAmount(calc.sgstTotal))}</td>
                    </tr>
                  `
                  : calc.taxRegime === 'GST_INTER'
                  ? `
                    <tr>
                      <td>${isSales ? 'Output IGST' : draft.isBlockedCredit17_5 ? 'IGST (Sec 17(5) Blocked)' : 'Input IGST'}</td>
                      <td class="is-amt">₹${escapeAnkeHtml(formatInrAmount(calc.igstTotal))}</td>
                    </tr>
                  `
                  : calc.taxRegime === 'GUJARAT_VAT'
                  ? `
                    <tr>
                      <td>${isSales ? 'Output Gujarat VAT' : 'Input Gujarat VAT'}</td>
                      <td class="is-amt">₹${escapeAnkeHtml(formatInrAmount(calc.vatTotal))}</td>
                    </tr>
                  `
                  : ''
              }
              <tr>
                <td>
                  <label for="anke-inv-roundoff" style="font-size: 12px;">
                    Round Off${calc.isRoundOffManual ? ' (Manual)' : ''}
                  </label>
                </td>
                <td class="is-amt">
                  <input
                    id="anke-inv-roundoff"
                    type="text"
                    class="anke-inv-cell-input is-num"
                    style="width: 96px;"
                    value="${escapeAnkeHtml(calc.roundOff.toFixed(2))}"
                    data-inv-header="roundOff"
                    data-anke-nav="1"
                  />
                </td>
              </tr>
              <tr class="is-grand-total">
                <td>${!isSales && draft.isReverseCharge ? 'Net Supplier Payable' : 'Grand Total'}</td>
                <td class="is-amt" data-inv-grand-total="1">₹${escapeAnkeHtml(formatInrAmount(calc.partyPayableOrReceivable))}</td>
              </tr>
            </tbody>
          </table>
          <div class="anke-inv-words">${escapeAnkeHtml(formatInvoiceAmountInWords(calc.partyPayableOrReceivable))}</div>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// 9. Inline Stock Item Quick-Create / Alter Modal (Alt+C / Ctrl+Enter)
// ============================================================================

function openInlineStockItemModal(params: {
  companyId: string;
  initialName?: string;
  editingItem?: AnkeStockItemRecord | null;
  vaultOptions: AnkeInvoiceVaultOptions;
  onSaved: (item: AnkeStockItemRecord) => void;
  onCancel?: () => void;
}): void {
  if (typeof document === 'undefined' || !document.body) return;

  const existing = params.editingItem ?? null;
  const backdrop = document.createElement('div');
  backdrop.className = 'anke-inv-stock-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="anke-inv-stock-modal">
      <div class="anke-inv-stock-modal-head">
        <span>${existing ? 'Alter Stock Item' : 'Quick Create Stock Item [Alt+C]'}</span>
        <button type="button" class="anke-btn anke-btn-ghost anke-btn-sm" style="color: #FDFBF7;" data-stk-action="close">✕</button>
      </div>
      <div class="anke-inv-stock-modal-body">
        <div class="anke-inv-field" style="grid-column: span 2;">
          <label class="anke-inv-label" for="anke-stk-name">Item Name *</label>
          <input id="anke-stk-name" class="anke-input" value="${escapeAnkeHtml(existing?.name ?? params.initialName ?? '')}" placeholder="e.g. Cotton Yarn 40s" />
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-hsn">HSN / SAC Code</label>
          <input id="anke-stk-hsn" class="anke-input" value="${escapeAnkeHtml(existing?.hsn ?? '')}" placeholder="e.g. 5205" />
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-unit">Unit (UQC)</label>
          <select id="anke-stk-unit" class="anke-select">
            ${ALLOWED_STOCK_UNITS.map(
              (u) => `<option value="${u}" ${(existing?.unit ?? 'NOS') === u ? 'selected' : ''}>${u}</option>`
            ).join('')}
          </select>
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-gst">GST Rate (%)</label>
          <select id="anke-stk-gst" class="anke-select">
            ${ALLOWED_SALES_GST_RATES.map(
              (r) => `<option value="${r}" ${(existing?.gstRate ?? 18) === r ? 'selected' : ''}>${r}%</option>`
            ).join('')}
          </select>
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-salerate">Standard Sale Rate (₹)</label>
          <input id="anke-stk-salerate" class="anke-input" value="${escapeAnkeHtml(String(existing?.saleRate ?? 0))}" />
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-purrate">Standard Purchase Rate (₹)</label>
          <input id="anke-stk-purrate" class="anke-input" value="${escapeAnkeHtml(String(existing?.purchaseRate ?? 0))}" />
        </div>
        <div class="anke-inv-field">
          <label class="anke-inv-label" for="anke-stk-opqty">Opening Stock Qty</label>
          <input id="anke-stk-opqty" class="anke-input" value="${escapeAnkeHtml(String(existing?.openingQty ?? 0))}" />
        </div>
      </div>
      <div class="anke-inv-stock-modal-foot">
        <button type="button" class="anke-btn anke-btn-ghost anke-btn-sm" data-stk-action="close">Cancel [Esc]</button>
        <button type="button" class="anke-btn anke-btn-primary anke-btn-sm" data-stk-action="save">Save Item [Ctrl+A]</button>
      </div>
    </div>
  `;

  const close = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
  };

  const commit = async () => {
    const name = (backdrop.querySelector<HTMLInputElement>('#anke-stk-name')?.value ?? '').trim();
    const hsn = (backdrop.querySelector<HTMLInputElement>('#anke-stk-hsn')?.value ?? '').trim();
    const unit = normalizeStockUnit(
      backdrop.querySelector<HTMLSelectElement>('#anke-stk-unit')?.value ?? 'NOS'
    );
    const gstRate = normalizeGstRate(
      Number(backdrop.querySelector<HTMLSelectElement>('#anke-stk-gst')?.value ?? 18)
    );
    const saleRate = Number(
      backdrop.querySelector<HTMLInputElement>('#anke-stk-salerate')?.value ?? 0
    );
    const purchaseRate = Number(
      backdrop.querySelector<HTMLInputElement>('#anke-stk-purrate')?.value ?? 0
    );
    const openingQty = Number(
      backdrop.querySelector<HTMLInputElement>('#anke-stk-opqty')?.value ?? 0
    );

    const res = await saveStockItemRecord(
      params.companyId,
      {
        id: existing?.id,
        name,
        hsn,
        unit,
        enableQuantity: unit !== 'None',
        enableGst: true,
        gstRate,
        saleRate,
        purchaseRate,
        openingQty,
      },
      params.vaultOptions
    );
    if (!res.success || !res.item) {
      showToast(res.error || 'Unable to save Stock Item.', 'error', 2000);
      return;
    }
    close();
    showToast(`Stock Item "${res.item.name}" saved.`, 'success', 2000);
    params.onSaved(res.item);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      params.onCancel?.();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      void commit();
    }
  };

  backdrop.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-stk-action]');
    if (e.target === backdrop || btn?.dataset.stkAction === 'close') {
      close();
      params.onCancel?.();
    } else if (btn?.dataset.stkAction === 'save') {
      void commit();
    }
  });

  window.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(backdrop);
  backdrop.querySelector<HTMLInputElement>('#anke-stk-name')?.focus();
}

// ============================================================================
// 10. Interactive Full-Width Screen (`openSalesOrPurchaseInvoiceScreen`)
// ============================================================================

export async function openSalesOrPurchaseInvoiceScreen(
  container: HTMLElement,
  options: OpenSalesOrPurchaseInvoiceScreenOptions = {}
): Promise<AnkeSalesOrPurchaseInvoiceScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId || activeCtx?.companyId || 'CMP_10001'
  );
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const voucherType: AnkeInvoiceVoucherType = options.voucherType ?? 'F8_SALES';
  const vault = options.vault ?? ankeVaultEngine;

  const useWorkspaceCache = !options.vault;
  const cachedWs = useWorkspaceCache ? getCachedCompanyWorkspace(companyId) : null;

  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const initialDate =
    options.initialDraft?.date || getEffectiveVoucherDate(companyId, todayIso);
  const fyInfo = resolveIndianFyFromIsoDate(initialDate);
  const fyKey = options.fyKey || fyInfo.fyKey;

  // Load company F11, F12 preferences, groups, ledgers, stock items, UDFs, and FY vouchers (using in-memory cache when available)
  const [loadedF11, loadedPrefs, coaResult, ledgersResult, loadedStockItems, loadedUdfDefs, loadedFyData] =
    await Promise.all([
      cachedWs?.f11
        ? Promise.resolve(cachedWs.f11 as AnkeF11FeatureConfig)
        : loadCompanyFeatureConfig(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
      cachedWs?.prefs
        ? Promise.resolve(cachedWs.prefs as AnkeWorkspacePreferences)
        : loadCompanyWorkspacePreferences(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
      cachedWs?.groups
        ? Promise.resolve({ groups: cachedWs.groups as AnkeAccountGroup[] })
        : initializeDefaultChartOfAccounts(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
          }),
      cachedWs?.ledgers
        ? Promise.resolve({ ledgers: cachedWs.ledgers as AnkeLedgerMasterRecord[] })
        : loadAllLedgers(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
      cachedWs?.stockItems
        ? Promise.resolve(cachedWs.stockItems as AnkeStockItemRecord[])
        : loadAllStockItems(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
      options.udfDefinitions
        ? Promise.resolve([...options.udfDefinitions])
        : cachedWs?.udfDefinitions
        ? Promise.resolve(cachedWs.udfDefinitions as AnkeCustomUdfDefinition[])
        : loadCompanyUdfDefinitions(companyId, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
      cachedWs?.vouchersByFy.get(normalizeFyKey(fyKey))
        ? Promise.resolve({
            vouchers: [
              ...(cachedWs.vouchersByFy.get(normalizeFyKey(fyKey))!.vouchers as AnkeVoucherRecord[]),
            ],
            billReferences: [
              ...(cachedWs.vouchersByFy.get(normalizeFyKey(fyKey))!.billReferences as Record<string, unknown>[]),
            ],
          })
        : loadInvoicesForFy(companyId, fyKey, {
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }),
    ]);

  const f11: AnkeF11FeatureConfig = { ...loadedF11, ...(options.f11Override ?? {}) };
  let prefs: AnkeWorkspacePreferences = {
    ...DEFAULT_ANKE_WORKSPACE_PREFERENCES,
    ...loadedPrefs,
  };
  const { groups } = coaResult;
  let ledgers = ledgersResult.ledgers;
  let stockItems = loadedStockItems;
  const udfDefs = loadedUdfDefs;
  let fyData = loadedFyData;
  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);

  if (useWorkspaceCache) {
    updateCachedCompanyWorkspace(companyId, {
      f11: loadedF11,
      prefs,
      groups,
      ledgers,
      stockItems,
      udfDefinitions: udfDefs,
      fyKey,
      vouchers: fyData.vouchers,
      billReferences: fyData.billReferences,
    });
  }

  // Initialize draft (new or edit existing voucherId)
  let draft: AnkeInvoiceDraft;
  const existingEdit = options.voucherId
    ? (fyData.vouchers.find((v) => v.id === options.voucherId) as
        | AnkePersistedInvoiceVoucher
        | undefined)
    : undefined;

  if (existingEdit) {
    draft = {
      id: existingEdit.id,
      voucherType: existingEdit.voucherType || voucherType,
      invoiceMode: existingEdit.invoiceMode || 'ITEM_INVOICE',
      voucherNo: existingEdit.voucherNo || '',
      seriesId: existingEdit.seriesId,
      date: existingEdit.date || initialDate,
      supplierInvoiceNo: existingEdit.supplierInvoiceNo || '',
      supplierInvoiceDate: existingEdit.supplierInvoiceDate || '',
      partyLedgerId: existingEdit.partyLedgerId || '',
      partyLedgerName: existingEdit.partyLedgerName || '',
      partyGstin: existingEdit.partyGstin || '',
      placeOfSupplyCode: existingEdit.placeOfSupplyCode || companyStateCode,
      tradeLedgerId: existingEdit.tradeLedgerId || '',
      tradeLedgerName: existingEdit.tradeLedgerName || '',
      isReverseCharge: Boolean(existingEdit.isReverseCharge),
      isBlockedCredit17_5: Boolean(existingEdit.isBlockedCredit17_5),
      manualRoundOffOverride: null,
      transporterName: existingEdit.transporterName || '',
      vehicleNo: existingEdit.vehicleNo || '',
      orderChallanRef: existingEdit.orderChallanRef || '',
      voucherStatusTag: existingEdit.voucherStatusTag || 'REGULAR',
      lines:
        existingEdit.lines?.length > 0
          ? existingEdit.lines.map((l) => ({
              id: l.id || createLineUid(),
              itemId: l.itemId || '',
              itemName: l.itemName || l.description || '',
              ledgerId: l.ledgerId || '',
              ledgerName: l.ledgerName || l.description || '',
              hsnSac: l.hsnSac || '',
              enableQuantity: l.enableQuantity !== false,
              enableGst: l.enableGst !== false,
              qty: l.qty,
              unit: l.unit || 'NOS',
              rate: l.rate,
              discountPct: l.discountPct || 0,
              gstRate: l.gstRate,
              vatRate: l.vatRate || 0,
            }))
          : [createEmptyInvoiceLine(0)],
      billAllocations: existingEdit.billAllocations?.map((b) => ({ ...b })) ?? [],
      narration: existingEdit.narration || '',
      udfValues: { ...(existingEdit.udfValues ?? {}) },
    };
  } else {
    const genNo = await generateNextVoucherNumber(companyId, voucherType, initialDate, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = {
      ...createInitialInvoiceDraft(voucherType, initialDate, genNo.voucherNumber, {
        invoiceMode: options.initialMode ?? 'ITEM_INVOICE',
        placeOfSupplyCode: companyStateCode,
      }),
      ...(options.initialDraft ?? {}),
    };
  }

  const enableQuantityColumn =
    options.enableInventoryColumn !== undefined ? options.enableInventoryColumn : true;

  let activeRowIndex = 0;
  let activeLookupHandle: AnkeFuzzySelectionHandle<unknown> | null = null;
  let activeLookupKind: 'PARTY' | 'TRADE_LEDGER' | 'ITEM' | 'SERVICE_LEDGER' | null = null;
  let activeLookupRow = -1;
  let narrationHandle: AnkeSmartNarrationHandle | null = null;
  let udfHandle: AnkeDynamicUdfHandle | null = null;

  const lookupLastVoucherNarrationText = (): string => {
    for (let i = fyData.vouchers.length - 1; i >= 0; i -= 1) {
      const v = fyData.vouchers[i] as Record<string, unknown>;
      const narr = String(v?.narration || '').trim();
      if (narr) return narr;
    }
    return '';
  };

  const lookupLastPartyNarrationText = (): string => {
    const pid = draft.partyLedgerId;
    if (!pid) return '';
    for (let i = fyData.vouchers.length - 1; i >= 0; i -= 1) {
      const v = fyData.vouchers[i] as Record<string, unknown>;
      if (v?.partyLedgerId === pid) {
        const narr = String(v?.narration || '').trim();
        if (narr) return narr;
      }
    }
    return '';
  };

  const getCurrentCalc = () =>
    calculateInvoiceTotals(draft, {
      companyStateCode,
      f11,
      enableQuantityColumn,
    });

  const shell = renderAnkeShell({
    container,
    screenBadge: voucherType === 'F8_SALES' ? 'F8: Sales' : 'F9: Purchase',
    screenTitle:
      voucherType === 'F8_SALES' ? 'F8: Sales Invoice' : 'F9: Purchase Invoice',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)} · FY ${escapeAnkeHtml(fyKey.replace('_', '-'))}</span>`,
    topbarShortcuts: [
      {
        id: 'inv-top-date',
        shortcut: 'F2',
        label: 'Date',
        variant: 'topbar',
        onClick: () => {
          const dateEl = mainEl.querySelector<HTMLInputElement>('#anke-inv-date');
          dateEl?.focus();
          dateEl?.select();
        },
      },
      {
        id: 'inv-top-mode',
        shortcut: 'Ctrl+H',
        label: 'Change Mode',
        variant: 'topbar',
        onClick: () => toggleMode(),
      },
      {
        id: 'inv-top-dup',
        shortcut: 'Alt+2',
        label: 'Duplicate',
        variant: 'topbar',
        onClick: () => void duplicateCurrent(),
      },
      {
        id: 'inv-top-f12',
        shortcut: 'F12',
        label: 'Configure',
        variant: 'topbar',
        onClick: () => openF12Drawer(),
      },
      {
        id: 'inv-top-save',
        shortcut: 'Ctrl+A',
        label: 'Accept & Save',
        variant: 'topbar',
        onClick: () => void handleSave(),
      },
      {
        id: 'inv-top-close',
        shortcut: 'Esc',
        label: 'Close',
        variant: 'topbar',
        onClick: () => {
          if (activeLookupHandle) {
            closeLeftDrawer();
            return;
          }
          options.onClose?.();
        },
      },
    ],
    sidebarSections: [],
    mainHtml: '<div data-inv-host="1"></div>',
    leftDrawer: {
      open: false,
      title: 'Selection List',
      subtitle: 'Type to fuzzy search · Alt+C Create · Ctrl+Enter Alter',
      createLabel: '+ Alt+C',
      onCreateClick: () => handleQuickCreateAltC(),
      onCloseClick: () => closeLeftDrawer(),
    },
    footerLeftHtml:
      '<span>↑/↓/←/→ Navigate · Enter Next · Alt+C Quick Create · Ctrl+Enter Alter · Ctrl+H Item/Service · F12 Configure · Ctrl+A Save</span>',
    footerActions: [
      {
        id: 'inv-foot-save',
        shortcut: 'Ctrl+A',
        label: draft.id ? 'Save Alteration' : 'Accept & Save',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
      {
        id: 'inv-foot-close',
        shortcut: 'Esc',
        label: 'Back',
        variant: 'secondary',
        onClick: () => {
          if (activeLookupHandle) {
            closeLeftDrawer();
            return;
          }
          options.onClose?.();
        },
      },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const hostEl = mainEl.querySelector<HTMLElement>('[data-inv-host="1"]') ?? mainEl;

  const closeLeftDrawer = () => {
    if (activeLookupHandle) {
      activeLookupHandle.destroy();
      activeLookupHandle = null;
    }
    activeLookupKind = null;
    activeLookupRow = -1;
    shell.setLeftDrawerOpen(false);
  };

  const openF12Drawer = () => {
    openF12ConfigDrawer(
      voucherType,
      prefs,
      (nextPrefs) => {
        prefs = nextPrefs;
        renderWorkspace();
      },
      {
        companyId,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
  };

  const toggleMode = (): AnkeInvoiceEntryMode => {
    closeLeftDrawer();
    draft = toggleInvoiceEntryMode(draft);
    renderWorkspace();
    showToast(
      `Switched to ${draft.invoiceMode === 'ITEM_INVOICE' ? 'Item Invoice Mode' : 'Accounting / Service Invoice Mode'}.`,
      'info',
      1800
    );
    return draft.invoiceMode;
  };

  const duplicateCurrent = async () => {
    closeLeftDrawer();
    const gen = await generateNextVoucherNumber(companyId, draft.voucherType, draft.date, {
      seriesId: draft.seriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = duplicateInvoiceDraft(draft, gen.voucherNumber, draft.date);
    renderWorkspace();
    showToast(`Duplicated into fresh draft ${gen.voucherNumber}.`, 'info', 2000);
  };

  const openBillAllocationIfApplicable = () => {
    const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId);
    if (!partyLedger || !shouldTriggerBillByBill(companyId, partyLedger)) {
      showToast('Enable Bill-by-Bill on F11 and Party ledger to allocate references.', 'info', 2000);
      return;
    }
    const calc = getCurrentCalc();
    const partyBal = computeLivePartyBalance(partyLedger, fyData.vouchers, draft.id);
    const pendingBills = computePartyPendingBillsFromData({
      ledgerId: partyLedger.id,
      ledger: partyLedger,
      openingBillReferences: fyData.billReferences,
      vouchers: fyData.vouchers,
      asOfIsoDate: draft.date,
      excludeVoucherId: draft.id,
    });

    openBillWiseAllocationDrawer({
      companyId,
      ledger: partyLedger,
      voucherType: draft.voucherType,
      voucherNo:
        draft.voucherType === 'F9_PURCHASE' && draft.supplierInvoiceNo.trim()
          ? draft.supplierInvoiceNo.trim()
          : draft.voucherNo,
      voucherDate: draft.date,
      lineSide: draft.voucherType === 'F8_SALES' ? 'Dr' : 'Cr',
      lineAmount: calc.partyPayableOrReceivable,
      existingAllocations: draft.billAllocations,
      pendingBills,
      currentPartyNetDr: partyBal.signedNetDr,
      excludeVoucherId: draft.id,
      fyKey,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      onConfirm: (allocs) => {
        draft.billAllocations = allocs;
        renderWorkspace();
      },
    });
  };

  const openLookupFor = (
    kind: 'PARTY' | 'TRADE_LEDGER' | 'ITEM' | 'SERVICE_LEDGER',
    rowIdx: number,
    initialQuery = ''
  ) => {
    closeLeftDrawer();
    activeLookupKind = kind;
    activeLookupRow = rowIdx;
    const stockBalances = computeLiveStockBalances(stockItems, fyData.vouchers, {
      excludeVoucherId: draft.id,
    });

    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    if (kind === 'ITEM') {
      const safeStockItems = stockItems.filter((it) =>
        Boolean(it && it.name && !('groupId' in (it as unknown as Record<string, unknown>)))
      );
      shell.updateLeftDrawer({
        title: 'List of Stock Items',
        subtitle: `${safeStockItems.length} items · + Alt+C Create · Ctrl+Enter Alter`,
        createLabel: '+ Alt+C',
        onCreateClick: () => handleQuickCreateAltC(),
      });
      shell.setLeftDrawerOpen(true);

      activeLookupHandle = renderFuzzySelectionList<AnkeStockItemRecord>(drawerBody, safeStockItems, {
        overlayMode: 'inline',
        open: true,
        showSearchInput: false,
        query: initialQuery,
        searchFields: ['name', 'sku', 'alias', 'hsn'] as (keyof AnkeStockItemRecord)[],
        getId: (it) => it.id,
        getLabel: (it) => it.name,
        getSubtitle: (it) => {
          const rate = draft.voucherType === 'F8_SALES' ? it.saleRate : it.purchaseRate;
          return `HSN ${it.hsn || '—'} · GST ${it.gstRate}% · ₹${formatInrAmount(rate)}`;
        },
        getRightText: (it) => {
          const qty = stockBalances.get(it.id) ?? 0;
          return it.enableQuantity ? `${qty} ${it.unit}` : 'Service';
        },
        getContextHint: (it): AnkeFuzzyContextHint => {
          const qty = stockBalances.get(it.id) ?? 0;
          const last = lookupLastRateForPartyItem(
            fyData.vouchers,
            draft.partyLedgerId,
            it.id,
            draft.voucherType
          );
          const stdRate = draft.voucherType === 'F8_SALES' ? it.saleRate : it.purchaseRate;
          return {
            title: it.name,
            liveBalance: it.enableQuantity ? `${qty} ${it.unit}` : 'No Qty Tracking',
            lines: [
              {
                label: 'Last Rate to Party',
                value: last
                  ? `₹${formatInrAmount(last.rate)} (${last.date})`
                  : `Std ₹${formatInrAmount(stdRate)}`,
                tone: 'gold',
              },
              {
                label: 'HSN / Tax',
                value: `${it.hsn || '—'} · GST ${it.gstRate}%`,
                tone: 'default',
              },
            ],
          };
        },
        onSelect: (item) => {
          const line = draft.lines[rowIdx];
          if (line) {
            const last = lookupLastRateForPartyItem(
              fyData.vouchers,
              draft.partyLedgerId,
              item.id,
              draft.voucherType
            );
            line.itemId = item.id;
            line.itemName = item.name;
            line.hsnSac = item.hsn;
            line.unit = item.unit;
            line.enableQuantity = item.enableQuantity;
            line.enableGst = item.enableGst;
            line.gstRate = item.gstRate;
            line.vatRate = item.vatRate;
            line.rate =
              last?.rate ??
              (draft.voucherType === 'F8_SALES' ? item.saleRate : item.purchaseRate);
          }
          closeLeftDrawer();
          renderWorkspace();
          const nextField =
            line && line.enableQuantity && enableQuantityColumn
              ? hostEl.querySelector<HTMLInputElement>(`[data-inv-field="qty"][data-inv-row-idx="${rowIdx}"]`)
              : hostEl.querySelector<HTMLInputElement>(`[data-inv-field="rate"][data-inv-row-idx="${rowIdx}"]`);
          nextField?.focus();
          nextField?.select?.();
        },
        onAlter: (item) => {
          closeLeftDrawer();
          openInlineStockItemModal({
            companyId,
            editingItem: item,
            vaultOptions: options,
            onSaved: (updated) => {
              stockItems = stockItems.map((s) => (s.id === updated.id ? updated : s));
              if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { stockItems });
              renderWorkspace();
            },
          });
        },
        onClose: () => closeLeftDrawer(),
      }) as unknown as AnkeFuzzySelectionHandle<unknown>;
      return;
    }

    const ledgerPool =
      kind === 'PARTY'
        ? filterPartyLedgersForInvoice(draft.voucherType, ledgers, groups)
        : filterTradeLedgersForInvoice(draft.voucherType, ledgers, groups);

    shell.updateLeftDrawer({
      title:
        kind === 'PARTY'
          ? 'List of Party Accounts'
          : kind === 'TRADE_LEDGER'
          ? draft.voucherType === 'F8_SALES'
            ? 'List of Sales Ledgers'
            : 'List of Purchase Ledgers'
          : 'List of Income / Service Ledgers',
      subtitle: `${ledgerPool.length} ledgers · + Alt+C Create · Ctrl+Enter Alter`,
      createLabel: '+ Alt+C',
      onCreateClick: () => handleQuickCreateAltC(),
    });
    shell.setLeftDrawerOpen(true);

    activeLookupHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(drawerBody, ledgerPool, {
      overlayMode: 'inline',
      open: true,
      showSearchInput: false,
      query: initialQuery,
      searchFields: ['name', 'alias', 'gstin', 'stateName', 'stateCode'] as (keyof AnkeLedgerMasterRecord)[],
      getId: (l) => l.id,
      getLabel: (l) => l.name,
      getSubtitle: (l) =>
        `${l.gstRegistrationType || 'Unregistered'}${l.gstin ? ` · ${l.gstin}` : ''}`,
      getRightText: (l) => {
        const bal = computeLivePartyBalance(l, fyData.vouchers, draft.id);
        return `₹${formatInrAmount(bal.amount)} ${bal.side}`;
      },
      getContextHint: (l): AnkeFuzzyContextHint => {
        const bal = computeLivePartyBalance(l, fyData.vouchers, draft.id);
        return {
          title: l.name,
          liveBalance: `₹${formatInrAmount(bal.amount)} ${bal.side}`,
          lines: [
            {
              label: 'State / GST',
              value: `${l.stateCode || '24'} · ${l.gstRegistrationType || 'Unregistered'}`,
              tone: 'gold',
            },
            ...(l.gstin ? [{ label: 'GSTIN', value: l.gstin, tone: 'default' as const }] : []),
          ],
        };
      },
      onSelect: (ledger) => {
        if (kind === 'PARTY') {
          draft.partyLedgerId = ledger.id;
          draft.partyLedgerName = ledger.name;
          draft.partyGstin = ledger.gstin || '';
          draft.placeOfSupplyCode =
            normalizeStateCode(ledger.gstin || ledger.stateCode) || companyStateCode;
          draft.billAllocations = [];
        } else if (kind === 'TRADE_LEDGER') {
          draft.tradeLedgerId = ledger.id;
          draft.tradeLedgerName = ledger.name;
        } else if (kind === 'SERVICE_LEDGER') {
          const line = draft.lines[rowIdx];
          if (line) {
            line.ledgerId = ledger.id;
            line.ledgerName = ledger.name;
            line.itemName = ledger.name;
          }
        }
        closeLeftDrawer();
        renderWorkspace();
        if (kind === 'PARTY' || kind === 'TRADE_LEDGER') {
          const firstRowLookup = hostEl.querySelector<HTMLInputElement>(
            `[data-inv-lookup="${draft.invoiceMode === 'ITEM_INVOICE' ? 'ITEM' : 'SERVICE_LEDGER'}"][data-inv-row-idx="0"]`
          );
          firstRowLookup?.focus();
        } else if (kind === 'SERVICE_LEDGER') {
          const rateEl = hostEl.querySelector<HTMLInputElement>(
            `[data-inv-field="rate"][data-inv-row-idx="${rowIdx}"]`
          );
          rateEl?.focus();
          rateEl?.select?.();
        }
      },
      onAlter: (ledger) => {
        closeLeftDrawer();
        void openLedgerMasterForm(mainEl, {
          companyId,
          ledgerId: ledger.id,
          vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          onSaved: (updated) => {
            ledgers = ledgers.map((l) => (l.id === updated.id ? updated : l));
            if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
            renderWorkspace();
          },
          onClose: () => renderWorkspace(),
        });
      },
      onClose: () => closeLeftDrawer(),
    }) as unknown as AnkeFuzzySelectionHandle<unknown>;
  };

  const handleQuickCreateAltC = () => {
    if (activeLookupKind === 'ITEM') {
      const targetRow = activeLookupRow;
      closeLeftDrawer();
      openInlineStockItemModal({
        companyId,
        vaultOptions: options,
        onSaved: (created) => {
          stockItems = [...stockItems, created];
          if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { stockItems });
          if (draft.lines[targetRow]) {
            draft.lines[targetRow].itemId = created.id;
            draft.lines[targetRow].itemName = created.name;
            draft.lines[targetRow].hsnSac = created.hsn;
            draft.lines[targetRow].unit = created.unit;
            draft.lines[targetRow].gstRate = created.gstRate;
            draft.lines[targetRow].rate =
              draft.voucherType === 'F8_SALES' ? created.saleRate : created.purchaseRate;
          }
          renderWorkspace();
        },
      });
      return;
    }

    const captureKind = activeLookupKind || 'PARTY';
    const captureRow = activeLookupRow;
    closeLeftDrawer();

    void openInlineAltCLedgerModal({
      companyId,
      companyName,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      onSaved: (created: AnkeLedgerMasterRecord) => {
        ledgers = [...ledgers, created];
        if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
        if (captureKind === 'PARTY') {
          draft.partyLedgerId = created.id;
          draft.partyLedgerName = created.name;
          draft.partyGstin = created.gstin || '';
          draft.placeOfSupplyCode =
            normalizeStateCode(created.gstin || created.stateCode) || companyStateCode;
        } else if (captureKind === 'TRADE_LEDGER') {
          draft.tradeLedgerId = created.id;
          draft.tradeLedgerName = created.name;
        } else if (captureKind === 'SERVICE_LEDGER' && draft.lines[captureRow]) {
          draft.lines[captureRow].ledgerId = created.id;
          draft.lines[captureRow].ledgerName = created.name;
        }
        renderWorkspace();
      },
    });
  };

  const handleAlterCtrlEnter = () => {
    if (activeLookupKind === 'ITEM') {
      const line = draft.lines[activeLookupRow];
      const match = stockItems.find((s) => s.id === line?.itemId);
      if (!match) return;
      closeLeftDrawer();
      openInlineStockItemModal({
        companyId,
        editingItem: match,
        vaultOptions: options,
        onSaved: (updated) => {
          stockItems = stockItems.map((s) => (s.id === updated.id ? updated : s));
          renderWorkspace();
        },
      });
      return;
    }

    const ledgerIdToAlter =
      activeLookupKind === 'PARTY'
        ? draft.partyLedgerId
        : activeLookupKind === 'TRADE_LEDGER'
        ? draft.tradeLedgerId
        : draft.lines[activeLookupRow]?.ledgerId;
    if (!ledgerIdToAlter) return;

    closeLeftDrawer();
    void openLedgerMasterForm(mainEl, {
      companyId,
      ledgerId: ledgerIdToAlter,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      onSaved: (updated) => {
        ledgers = ledgers.map((l) => (l.id === updated.id ? updated : l));
        renderWorkspace();
      },
      onClose: () => renderWorkspace(),
    });
  };

  const handleSave = async (): Promise<SaveInvoiceResult> => {
    closeLeftDrawer();
    if (udfHandle) {
      draft.udfValues = udfHandle.getValues();
    }
    const res = await saveSalesOrPurchaseInvoice(companyId, draft, {
      ...options,
      companyStateCode,
      f11Override: f11,
      enableInventoryColumn: enableQuantityColumn,
    });

    if (!res.success || !res.voucher) {
      showToast(res.error || 'Unable to save invoice.', 'error', 2000);
      return res;
    }

    showToast(
      `${res.voucher.documentTitle} ${res.voucher.voucherNo} saved (${res.voucher.approvalStatus === 'PENDING_APPROVAL' ? 'Pending Approval' : 'Posted'}).`,
      'success',
      2000
    );
    options.onSaved?.(res.voucher);

    // Reload FY vouchers & prepare next blank invoice
    fyData = await loadInvoicesForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (useWorkspaceCache) {
      updateCachedCompanyWorkspace(companyId, {
        fyKey,
        vouchers: fyData.vouchers,
        billReferences: fyData.billReferences,
      });
    }
    if (!options.voucherId) {
      const nextDate = getEffectiveVoucherDate(companyId, todayIso);
      const nextNo = await generateNextVoucherNumber(companyId, draft.voucherType, nextDate, {
        seriesId: draft.seriesId,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      draft = createInitialInvoiceDraft(draft.voucherType, nextDate, nextNo.voucherNumber, {
        invoiceMode: draft.invoiceMode,
        placeOfSupplyCode: companyStateCode,
        seriesId: draft.seriesId,
      });
      renderWorkspace();
      focusFirst();
    }
    return res;
  };

  const renderWorkspace = () => {
    if (narrationHandle) {
      narrationHandle.destroy();
      narrationHandle = null;
    }
    if (udfHandle) {
      udfHandle.destroy();
      udfHandle = null;
    }

    const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId) ?? null;
    const partyBalance = computeLivePartyBalance(partyLedger, fyData.vouchers, draft.id);
    const stockBalances = computeLiveStockBalances(stockItems, fyData.vouchers, {
      excludeVoucherId: draft.id,
    });
    const calc = getCurrentCalc();
    const alerts = evaluateInvoiceStatutoryAndStockAlerts({
      draft,
      calc,
      f11,
      stockBalances,
    });

    const lastRateByRow = new Map<number, AnkeLastRateLookupResult | null>();
    draft.lines.forEach((ln, idx) => {
      lastRateByRow.set(
        idx,
        lookupLastRateForPartyItem(fyData.vouchers, draft.partyLedgerId, ln.itemId, draft.voucherType)
      );
    });

    const targetUdfVoucher = draft.voucherType === 'F8_SALES' ? 'SALES' : 'PURCHASE';
    const hasActiveUdfs = udfDefs.some(
      (def) => def.active && def.targetEntity === targetUdfVoucher
    );

    hostEl.innerHTML = renderSalesOrPurchaseInvoiceHtml({
      draft,
      calc,
      f11,
      prefs,
      companyStateCode,
      partyLedger,
      partyBalance,
      stockBalances,
      lastRateByRow,
      alerts,
      activeRowIndex,
      enableQuantityColumn,
      isAlteration: Boolean(draft.id),
      hasActiveUdfs,
    });

    // Attach Dynamic UDF fields only when active definitions exist for this voucher
    const udfHost = hostEl.querySelector<HTMLElement>('[data-inv-udf-host="1"]');
    if (udfHost && hasActiveUdfs) {
      udfHandle = renderDynamicUdfFields(
        udfHost,
        targetUdfVoucher,
        draft.udfValues,
        (nextVals) => {
          draft.udfValues = nextVals;
        },
        {
          companyId,
          definitions: udfDefs,
          referenceDateIso: draft.date,
        }
      );
    }

    // Attach Smart Narration Autocomplete (Rule 96)
    const narrationEl = hostEl.querySelector<HTMLTextAreaElement>('#anke-inv-narration');
    if (narrationEl) {
      narrationHandle = attachSmartNarrationInput(narrationEl, {
        getLastVoucherNarration: () => lookupLastVoucherNarrationText(),
        getPartyName: () => draft.partyLedgerName,
        getLastPartyNarration: () => lookupLastPartyNarrationText(),
        onApply: (val) => {
          draft.narration = val;
        },
      });
    }

    // Wire lookup focus & typing
    hostEl.querySelectorAll<HTMLInputElement>('[data-inv-lookup]').forEach((input) => {
      const kind = input.dataset.invLookup as
        | 'PARTY'
        | 'TRADE_LEDGER'
        | 'ITEM'
        | 'SERVICE_LEDGER';
      const rowIdx = Number(input.dataset.invRowIdx ?? -1);

      input.addEventListener('focus', () => {
        if (rowIdx >= 0) activeRowIndex = rowIdx;
        openLookupFor(kind, rowIdx, '');
      });
      input.addEventListener('input', () => {
        if (kind === 'PARTY') draft.partyLedgerName = input.value;
        else if (kind === 'TRADE_LEDGER') draft.tradeLedgerName = input.value;
        else if (kind === 'ITEM' && draft.lines[rowIdx]) draft.lines[rowIdx].itemName = input.value;
        else if (kind === 'SERVICE_LEDGER' && draft.lines[rowIdx]) {
          draft.lines[rowIdx].ledgerName = input.value;
        }
        activeLookupHandle?.setQuery(input.value);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
          if ((kind === 'ITEM' || kind === 'SERVICE_LEDGER') && rowIdx > 0 && !input.value.trim()) {
            const hasPriorLine = draft.lines.some(
              (l, i) => i < rowIdx && (l.itemId || l.ledgerId || l.rate > 0)
            );
            if (hasPriorLine) {
              e.preventDefault();
              e.stopPropagation();
              closeLeftDrawer();
              hostEl.querySelector<HTMLTextAreaElement>('#anke-inv-narration')?.focus();
            }
          }
        }
      });
    });

    // Wire header field edits
    hostEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-inv-header]')
      .forEach((el) => {
        const field = el.dataset.invHeader;
        el.addEventListener('change', () => {
          if (field === 'voucherNo') draft.voucherNo = el.value.trim();
          else if (field === 'date') {
            const parsed = parseSmartDate(el.value, draft.date);
            if (parsed) draft.date = parsed;
            renderWorkspace();
          } else if (field === 'placeOfSupplyCode') {
            draft.placeOfSupplyCode = normalizeStateCode(el.value) || companyStateCode;
            renderWorkspace();
          } else if (field === 'partyGstin') {
            draft.partyGstin = el.value.trim().toUpperCase();
            const fromGstin = normalizeStateCode(draft.partyGstin);
            if (fromGstin) draft.placeOfSupplyCode = fromGstin;
            renderWorkspace();
          } else if (field === 'supplierInvoiceNo') {
            draft.supplierInvoiceNo = el.value.trim();
          } else if (field === 'supplierInvoiceDate') {
            const parsed = parseSmartDate(el.value, draft.date);
            if (parsed) draft.supplierInvoiceDate = parsed;
            renderWorkspace();
          } else if (field === 'transporterName') draft.transporterName = el.value;
          else if (field === 'vehicleNo') draft.vehicleNo = el.value.toUpperCase();
          else if (field === 'orderChallanRef') draft.orderChallanRef = el.value;
          else if (field === 'narration') draft.narration = el.value;
          else if (field === 'roundOff') {
            const raw = el.value.trim();
            if (raw === '') {
              draft.manualRoundOffOverride = null;
            } else {
              const num = evaluateMathInput(raw) ?? Number(raw);
              if (Number.isFinite(num)) draft.manualRoundOffOverride = roundToPaise(num);
            }
            renderWorkspace();
          }
        });
      });

    // Wire F9 Purchase RCM / Blocked Credit flags
    hostEl.querySelectorAll<HTMLInputElement>('[data-inv-flag]').forEach((chk) => {
      chk.addEventListener('change', () => {
        if (chk.dataset.invFlag === 'isReverseCharge') {
          draft.isReverseCharge = chk.checked;
        } else if (chk.dataset.invFlag === 'isBlockedCredit17_5') {
          draft.isBlockedCredit17_5 = chk.checked;
        }
        renderWorkspace();
      });
    });

    // Wire line numeric / tax / HSN fields (with inline math evaluator & smooth Enter progression)
    hostEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-inv-field]')
      .forEach((el) => {
        const field = el.dataset.invField;
        const rowIdx = Number(el.dataset.invRowIdx ?? -1);
        el.addEventListener('focus', () => {
          closeLeftDrawer();
          if (rowIdx >= 0) activeRowIndex = rowIdx;
        });
        el.addEventListener('keydown', (ev) => {
          const e = ev as KeyboardEvent;
          if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
          const ln = draft.lines[rowIdx];
          if (!ln) return;
          if (field === 'qty') {
            e.preventDefault();
            e.stopPropagation();
            const val = evaluateMathInput(el.value) ?? Number(el.value);
            ln.qty = Number.isFinite(val) ? Math.max(0, roundToPaise(val)) : 0;
            renderWorkspace();
            const rateEl = hostEl.querySelector<HTMLInputElement>(
              `[data-inv-field="rate"][data-inv-row-idx="${rowIdx}"]`
            );
            rateEl?.focus();
            rateEl?.select?.();
          } else if (field === 'rate') {
            e.preventDefault();
            e.stopPropagation();
            const val = evaluateMathInput(el.value) ?? Number(el.value);
            ln.rate = Number.isFinite(val) ? Math.max(0, roundToPaise(val)) : 0;
            if (rowIdx === draft.lines.length - 1 && (ln.itemId || ln.ledgerId || ln.rate > 0)) {
              draft.lines.push(createEmptyInvoiceLine(draft.lines.length));
            }
            const nextIdx = rowIdx + 1;
            activeRowIndex = Math.min(nextIdx, draft.lines.length - 1);
            renderWorkspace();
            const nextLookup = hostEl.querySelector<HTMLInputElement>(
              `[data-inv-lookup][data-inv-row-idx="${activeRowIndex}"]`
            );
            nextLookup?.focus();
          }
        });
        el.addEventListener('change', () => {
          const ln = draft.lines[rowIdx];
          if (!ln) return;
          if (field === 'hsnSac') {
            ln.hsnSac = el.value.trim();
          } else if (field === 'unit') {
            ln.unit = normalizeStockUnit(el.value);
            ln.enableQuantity = ln.unit !== 'None';
            renderWorkspace();
          } else if (field === 'qty') {
            const val = evaluateMathInput(el.value) ?? Number(el.value);
            ln.qty = Number.isFinite(val) ? Math.max(0, roundToPaise(val)) : 0;
            renderWorkspace();
          } else if (field === 'rate') {
            const val = evaluateMathInput(el.value) ?? Number(el.value);
            ln.rate = Number.isFinite(val) ? Math.max(0, roundToPaise(val)) : 0;
            renderWorkspace();
          } else if (field === 'discountPct') {
            const val = evaluateMathInput(el.value) ?? Number(el.value);
            ln.discountPct = Number.isFinite(val)
              ? Math.min(100, Math.max(0, roundToPaise(val)))
              : 0;
            renderWorkspace();
          } else if (field === 'gstRate') {
            ln.gstRate = normalizeGstRate(Number(el.value));
            renderWorkspace();
          } else if (field === 'vatRate') {
            ln.vatRate = Math.max(0, roundToPaise(Number(el.value) || 0));
            renderWorkspace();
          }
        });
      });

    // Wire action buttons
    hostEl.querySelectorAll<HTMLButtonElement>('[data-inv-set-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.invSetMode as AnkeInvoiceEntryMode;
        if (target !== draft.invoiceMode) toggleMode();
      });
    });
    hostEl.querySelector('[data-inv-action="f12"]')?.addEventListener('click', openF12Drawer);
    hostEl
      .querySelector('[data-inv-action="open-bills"]')
      ?.addEventListener('click', openBillAllocationIfApplicable);
    hostEl.querySelector('[data-inv-action="add-row"]')?.addEventListener('click', () => {
      draft.lines.push(createEmptyInvoiceLine(draft.lines.length));
      activeRowIndex = draft.lines.length - 1;
      renderWorkspace();
    });
    hostEl.querySelectorAll<HTMLButtonElement>('[data-inv-remove-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.invRemoveRow);
        if (draft.lines.length > 1) {
          draft.lines.splice(idx, 1);
        } else {
          draft.lines[0] = createEmptyInvoiceLine(0);
        }
        activeRowIndex = Math.max(0, Math.min(activeRowIndex, draft.lines.length - 1));
        renderWorkspace();
      });
    });
  };

  // Universal 4-way keyboard engine (Rules 3, 21, 22, 23, 25, 27, 100)
  const onSpecialShortcuts = (e: KeyboardEvent) => {
    if (!e || typeof e.key !== 'string') return;
    const keyLower = e.key.toLowerCase();
    if (e.key === 'F12' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      openF12Drawer();
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === '2') {
      e.preventDefault();
      e.stopPropagation();
      void duplicateCurrent();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'r') {
      const prev = resolveLastVoucherNarration({
        lastVoucherNarration: lookupLastVoucherNarrationText(),
      });
      if (prev) {
        e.preventDefault();
        draft.narration = prev;
        renderWorkspace();
        showToast('Repeated last voucher narration [Ctrl+R].', 'info', 1600);
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && keyLower === 'r') {
      const prev = resolveLastPartyNarration({
        partyName: draft.partyLedgerName,
        lastPartyNarration: lookupLastPartyNarrationText(),
      });
      if (prev) {
        e.preventDefault();
        draft.narration = prev;
        renderWorkspace();
        showToast('Repeated last party narration [Alt+R].', 'info', 1600);
      }
    }
  };
  mainEl.addEventListener('keydown', onSpecialShortcuts);

  // Close floating picker whenever focus moves to a non-lookup field
  const onFocusInGuard = (e: FocusEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.anke-left-drawer')) return;
    if (target.hasAttribute('data-anke-lookup') || target.hasAttribute('data-inv-lookup')) return;
    if (activeLookupHandle) {
      closeLeftDrawer();
    }
  };
  mainEl.addEventListener('focusin', onFocusInGuard);

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    companyId,
    screenName: voucherType === 'F8_SALES' ? 'F8: Sales' : 'F9: Purchase',
    isLeftDrawerOpen: () => Boolean(activeLookupHandle && activeLookupHandle.isOpen()),
    moveDrawerHighlight: (delta) => {
      if (!activeLookupHandle || !activeLookupHandle.isOpen()) return false;
      activeLookupHandle.moveHighlight(delta);
      return true;
    },
    selectDrawerHighlight: () => {
      if (!activeLookupHandle || !activeLookupHandle.isOpen()) return false;
      return activeLookupHandle.selectActive() !== null;
    },
    onSave: () => {
      void handleSave();
    },
    onEnterLastField: () => {
      openInlineSaveConfirmPrompt({
        title: `Accept ${draft.voucherType === 'F8_SALES' ? 'Sales' : 'Purchase'} Invoice?`,
        message: `${draft.voucherNo || 'Invoice'} · ₹${formatInrAmount(getCurrentCalc().partyPayableOrReceivable)}`,
        onConfirm: () => {
          void handleSave();
        },
        onCancel: () => {
          hostEl.querySelector<HTMLTextAreaElement>('#anke-inv-narration')?.focus();
        },
      });
    },
    onCreateMaster: () => {
      handleQuickCreateAltC();
    },
    onAlter: () => {
      handleAlterCtrlEnter();
    },
    onChangeMode: () => {
      toggleMode();
    },
    onDuplicate: () => {
      void duplicateCurrent();
    },
    onDateShortcut: () => {
      const dateEl = hostEl.querySelector<HTMLInputElement>('#anke-inv-date');
      dateEl?.focus();
      dateEl?.select();
    },
    onRepeatNarration: (samePartyOnly) => {
      if (samePartyOnly) {
        narrationHandle?.applyLastParty();
      } else {
        narrationHandle?.applyLastVoucher();
      }
    },
    onEscape: () => {
      if (activeLookupHandle) {
        closeLeftDrawer();
        return;
      }
      options.onClose?.();
    },
    getCurrentIsoDate: () => draft.date,
    getFyStart: () => fyInfo.fyStart,
  });

  const focusFirst = () => {
    const first =
      hostEl.querySelector<HTMLInputElement>('#anke-inv-date') ??
      hostEl.querySelector<HTMLInputElement>('#anke-inv-vchno') ??
      hostEl.querySelector<HTMLInputElement>('#anke-inv-party');
    first?.focus();
    first?.select?.();
  };

  renderWorkspace();
  focusFirst();

  return {
    shell,
    keyboard,
    getDraft: () => ({
      ...draft,
      lines: draft.lines.map((l) => ({ ...l })),
      billAllocations: draft.billAllocations.map((b) => ({ ...b })),
    }),
    getCalculation: getCurrentCalc,
    toggleInvoiceMode: toggleMode,
    duplicateCurrent,
    save: handleSave,
    focusFirst,
    destroy: () => {
      closeLeftDrawer();
      narrationHandle?.destroy();
      udfHandle?.destroy();
      mainEl.removeEventListener('focusin', onFocusInGuard);
      mainEl.removeEventListener('keydown', onSpecialShortcuts);
      keyboard.destroy();
      shell.destroy();
    },
  };
}
