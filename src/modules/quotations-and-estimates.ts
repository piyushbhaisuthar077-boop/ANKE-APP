/**
 * ANKE CLOUD OS — SALES & PURCHASE QUOTATIONS / PROFORMA ESTIMATES & 1-CLICK CONVERSION ENGINE
 * Enforces Rules 1, 2, 3, 5, 8, 12, 13, 15, 16, 17, 18, 19, 21, 23, 24, 25, 26, 28, 32, 33,
 * 39, 62, 65, 66, 67, 85, 88, 91, 92, 97, 99, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Full-Width Single-Entry Quotation & Proforma Estimate Screen (`openQuotationScreen`):
 *    - Clean 60-30-10 Matte Ivory UI (`#FDFBF7` Ivory, `#333333` Charcoal, `#800000` Maroon,
 *      `#D4AF37` Gold active focus ring) built on `renderAnkeShell`, `attachUniversalAnkeKeyboard`,
 *      and Left-Overlay fuzzy selection drawers (`renderFuzzySelectionList`, Rule 100).
 *    - Supports both `Sales Quotation / Proforma Estimate` (`SALES_QUOTATION`) and
 *      `Purchase Quotation / Vendor Quote` (`PURCHASE_QUOTATION`) with Rule 28 automatic numbering,
 *      auto-defaulted `+15 days` Valid Until Date, Reference / Inquiry No., line items (`Item`,
 *      `HSN/SAC`, `Qty`, `Unit`, `Rate`, `Disc %`, `GST %`, `Taxable Value`), estimated
 *      Intra-State `CGST + SGST` or Inter-State `IGST`, automatic `Round Off (+/- ₹0.50)`,
 *      and Terms & Conditions.
 *    - Strictly Non-Accounting & Non-Stock (`impactMode: "NON_ACCOUNTING"`, `entries: []`),
 *      persisted encrypted inside `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` without
 *      ever mutating ledger balances or stock quantities.
 * 2. 1-Click Conversion Engine (`convertQuotationToTarget`):
 *    - Converts any `OPEN` or `APPROVED` quotation into a pre-filled `Sales Order` /
 *      `Purchase Order` or directly into `openSalesOrPurchaseInvoiceScreen` (`F8: Sales` /
 *      `F9: Purchase`), preserving all party details, items, rates, discounts, and GST splits.
 *    - Marks source quotation as `CONVERTED` with linked target voucher ID & number, and appends
 *      an immutable audit record to `edit_log.anke`.
 * 3. Full-Width Quotation Tracker & Follow-Up Register (`openQuotationRegister`):
 *    - Virtual-scrolled register (`createVirtualScrollTable`, Rule 18) with a Left-Overlay
 *      status filter drawer (`All`, `Open / Pending`, `Expiring Within 3 Days`, `Expired`,
 *      `Converted`, `Rejected`), instant fuzzy search, KPI summary strip, 1-click conversion,
 *      formula-safe CSV export, and 2-second non-blocking Toast confirmations.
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
  AnkeAccountGroup,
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
  ALLOWED_SALES_GST_RATES,
  ALLOWED_STOCK_UNITS,
  SalesGstRate,
  StockUnitUqc,
  normalizeGstRate,
  normalizeStateCode,
  normalizeStockUnit,
} from '../utils/sales-voucher';

// ============================================================================
// 1. Constants & Types (Rules 12, 13, 18, 28, 33, 39, 99, 100)
// ============================================================================

export const DEFAULT_QUOTATION_VALIDITY_DAYS = 15;
export const QUOTATION_EXPIRING_SOON_DAYS = 3;

export const DEFAULT_SALES_QUOTATION_TERMS =
  '1. Prices quoted are valid for 15 days from the Quotation Date.\n' +
  '2. GST and statutory levies will be charged as applicable at the time of invoicing.\n' +
  '3. Delivery schedule begins upon written order confirmation / PO receipt.';

export const DEFAULT_PURCHASE_QUOTATION_TERMS =
  '1. Vendor rates remain valid until the Valid Until Date.\n' +
  '2. Material supply is subject to quality inspection and agreed delivery timeline.\n' +
  '3. Tax invoice with valid GSTIN and HSN/SAC details is required upon dispatch.';

export type AnkeQuotationKind = 'SALES_QUOTATION' | 'PURCHASE_QUOTATION';
export type AnkeOrderVoucherKind = 'SALES_ORDER' | 'PURCHASE_ORDER';
export type AnkeQuotationImpactMode = 'NON_ACCOUNTING';
export type AnkeQuotationLifecycleStatus = 'OPEN' | 'APPROVED' | 'CONVERTED' | 'REJECTED';
export type AnkeQuotationEffectiveStatus =
  | 'OPEN'
  | 'APPROVED'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'CONVERTED'
  | 'REJECTED';
export type AnkeQuotationFilterStatus =
  | 'ALL'
  | 'OPEN'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'CONVERTED'
  | 'REJECTED';

export type AnkeQuotationConversionTarget =
  | 'ORDER'
  | 'INVOICE'
  | 'SALES_ORDER'
  | 'PURCHASE_ORDER'
  | 'F8_SALES'
  | 'F9_PURCHASE';

export type AnkeQuotationTaxRegime = 'GST_INTRA' | 'GST_INTER' | 'EXEMPT_NO_TAX';

export interface AnkeQuotationLineItem {
  id: string;
  itemId: string;
  itemName: string;
  hsnSac: string;
  enableQuantity: boolean;
  enableGst: boolean;
  qty: number;
  unit: StockUnitUqc;
  rate: number;
  discountPct: number;
  gstRate: SalesGstRate;
}

export interface AnkeCalculatedQuotationLine extends AnkeQuotationLineItem {
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export interface AnkeQuotationCalculationResult {
  quotationKind: AnkeQuotationKind;
  taxRegime: AnkeQuotationTaxRegime;
  isInterState: boolean;
  lines: AnkeCalculatedQuotationLine[];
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

export interface AnkeQuotationDraft {
  id?: string;
  quotationKind: AnkeQuotationKind;
  voucherNo: string;
  seriesId?: string;
  date: string;
  validUntilDate: string;
  referenceNo: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  manualRoundOffOverride: number | null;
  termsAndConditions: string;
  narration: string;
  quotationStatus: AnkeQuotationLifecycleStatus;
  lines: AnkeQuotationLineItem[];
}

export interface AnkePersistedQuotationVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeQuotationKind;
  type: AnkeQuotationKind;
  quotationKind: AnkeQuotationKind;
  documentTitle: 'PROFORMA ESTIMATE / SALES QUOTATION' | 'PURCHASE QUOTATION / VENDOR QUOTE';
  impactMode: AnkeQuotationImpactMode;
  affectsAccounts: false;
  affectsStock: false;
  isOptional: true;
  voucherStatusTag: 'OPTIONAL';
  status: 'optional';
  seriesId?: string;
  date: string;
  validUntilDate: string;
  fyKey: string;
  referenceNo: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  taxRegime: AnkeQuotationTaxRegime;
  isInterState: boolean;
  quotationStatus: AnkeQuotationLifecycleStatus;
  lines: AnkeCalculatedQuotationLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  totalAmount: number;
  termsAndConditions: string;
  narration: string;
  entries: [];
  convertedTargetType?: AnkeOrderVoucherKind | AnkeInvoiceVoucherType;
  convertedTargetVoucherId?: string;
  convertedTargetVoucherNo?: string;
  convertedAt?: string;
  convertedBy?: string;
  createdBy: string;
  createdRole: AnkeUserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeOrderLineItem extends AnkeCalculatedQuotationLine {
  orderedQty: number;
  fulfilledQty: number;
  pendingQty: number;
}

export interface AnkePersistedOrderVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeOrderVoucherKind;
  type: AnkeOrderVoucherKind;
  impactMode: AnkeQuotationImpactMode;
  affectsAccounts: false;
  affectsStock: false;
  isOptional: true;
  voucherStatusTag: 'OPTIONAL';
  status: 'optional';
  seriesId?: string;
  date: string;
  fyKey: string;
  referenceNo: string;
  sourceQuotationId: string;
  sourceQuotationNo: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  taxRegime: AnkeQuotationTaxRegime;
  isInterState: boolean;
  orderStatus: 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'CANCELLED';
  lines: AnkeOrderLineItem[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  totalAmount: number;
  termsAndConditions: string;
  narration: string;
  entries: [];
  createdBy: string;
  createdRole: AnkeUserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeQuotationVaultOptions {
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

export interface SaveQuotationResult {
  success: boolean;
  quotation?: AnkePersistedQuotationVoucher;
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface ConvertQuotationOptions extends AnkeQuotationVaultOptions {
  fyKey?: string;
  targetDateIso?: string;
  /** Optional host container: when converting to INVOICE, launches openSalesOrPurchaseInvoiceScreen directly. */
  container?: HTMLElement;
  companyName?: string;
  /** When true (headless API usage), immediately posts a finalized F8/F9 invoice via saveSalesOrPurchaseInvoice. */
  persistInvoiceDirectly?: boolean;
  onInvoiceSaved?: (invoice: AnkePersistedInvoiceVoucher) => void;
  onInvoiceEscape?: () => void;
}

export interface ConvertQuotationResult {
  success: boolean;
  error?: string;
  sourceQuotation?: AnkePersistedQuotationVoucher;
  targetType?: AnkeOrderVoucherKind | AnkeInvoiceVoucherType;
  targetVoucherId?: string;
  targetVoucherNo?: string;
  createdOrder?: AnkePersistedOrderVoucher;
  createdInvoice?: AnkePersistedInvoiceVoucher;
  prefilledInvoiceDraft?: Partial<AnkeInvoiceDraft>;
  invoiceScreenHandle?: AnkeSalesOrPurchaseInvoiceScreenHandle;
}

export interface AnkeQuotationRegisterFilter {
  searchQuery: string;
  statusFilter: AnkeQuotationFilterStatus;
  kindFilter: 'ALL' | AnkeQuotationKind;
}

export interface AnkeQuotationRegisterSummary {
  totalCount: number;
  openCount: number;
  expiringSoonCount: number;
  expiredCount: number;
  convertedCount: number;
  rejectedCount: number;
  openPipelineValue: number;
  convertedValue: number;
  conversionRatePct: number;
}

export interface OpenQuotationScreenOptions extends AnkeQuotationVaultOptions {
  companyId?: string;
  companyName?: string;
  quotationKind?: AnkeQuotationKind;
  quotationId?: string;
  initialDraft?: Partial<AnkeQuotationDraft>;
  fyKey?: string;
  onSaved?: (quotation: AnkePersistedQuotationVoucher) => void;
  onConverted?: (result: ConvertQuotationResult) => void;
  onOpenRegister?: () => void;
  onEscape?: () => void;
}

export interface AnkeQuotationScreenHandle {
  getDraft: () => AnkeQuotationDraft;
  getCalculation: () => AnkeQuotationCalculationResult;
  save: () => Promise<SaveQuotationResult>;
  convertTo: (target: 'ORDER' | 'INVOICE') => Promise<ConvertQuotationResult>;
  destroy: () => void;
}

export interface OpenQuotationRegisterOptions extends AnkeQuotationVaultOptions {
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  initialStatusFilter?: AnkeQuotationFilterStatus;
  initialKindFilter?: 'ALL' | AnkeQuotationKind;
  onCreateNew?: (kind: AnkeQuotationKind) => void;
  onOpenQuotation?: (quotation: AnkePersistedQuotationVoucher) => void;
  onConverted?: (result: ConvertQuotationResult) => void;
  onEscape?: () => void;
}

export interface AnkeQuotationRegisterHandle {
  refresh: () => Promise<void>;
  setFilter: (partial: Partial<AnkeQuotationRegisterFilter>) => void;
  getFilteredQuotations: () => AnkePersistedQuotationVoucher[];
  destroy: () => void;
}

// ============================================================================
// 2. Date, ID, Validity & Status Helpers (Rules 23, 33, 39)
// ============================================================================

function generateUid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

function createLineUid(): string {
  return generateUid('QLN');
}

function parseUtcDate(isoDate: string): Date | null {
  const clean = normalizeIsoDateStrict(isoDate);
  if (!clean) return null;
  const [y, m, d] = clean.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes default `Valid Until Date` (`+15 days` from Quotation Date).
 */
export function computeDefaultValidUntilIso(
  quotationIsoDate: string,
  validityDays = DEFAULT_QUOTATION_VALIDITY_DAYS
): string {
  const base = parseUtcDate(quotationIsoDate) ?? parseUtcDate(getLocalTodayIso())!;
  const safeDays = Math.max(0, Math.floor(Number(validityDays) || 0));
  base.setUTCDate(base.getUTCDate() + safeDays);
  return formatUtcIsoDate(base);
}

/**
 * Returns signed calendar day difference (`toIso - fromIso`).
 * Negative means `toIso` is already in the past (expired).
 */
export function computeDaysUntilDate(fromIso: string, toIso: string): number {
  const from = parseUtcDate(fromIso);
  const to = parseUtcDate(toIso);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

export function formatDisplayDate(iso: string): string {
  const clean = normalizeIsoDateStrict(iso);
  if (!clean) return String(iso || '');
  const [y, m, d] = clean.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = months[Math.max(0, Math.min(11, Number(m) - 1))] || m;
  return `${d}-${monthLabel}-${y}`;
}

/**
 * Resolves the effective tracker status of a quotation against `referenceTodayIso`,
 * distinguishing `EXPIRING_SOON` (0..3 days left) and `EXPIRED` (< 0 days left).
 */
export function resolveQuotationEffectiveStatus(
  quotation: Pick<AnkePersistedQuotationVoucher, 'quotationStatus' | 'validUntilDate'>,
  referenceTodayIso = getLocalTodayIso()
): {
  status: AnkeQuotationEffectiveStatus;
  daysToExpiry: number;
  label: string;
} {
  const lifecycle = quotation.quotationStatus || 'OPEN';
  const daysToExpiry = computeDaysUntilDate(referenceTodayIso, quotation.validUntilDate);

  if (lifecycle === 'CONVERTED') {
    return { status: 'CONVERTED', daysToExpiry, label: 'Converted' };
  }
  if (lifecycle === 'REJECTED') {
    return { status: 'REJECTED', daysToExpiry, label: 'Rejected' };
  }
  if (daysToExpiry < 0) {
    return {
      status: 'EXPIRED',
      daysToExpiry,
      label: `Expired (${Math.abs(daysToExpiry)}d ago)`,
    };
  }
  if (daysToExpiry <= QUOTATION_EXPIRING_SOON_DAYS) {
    return {
      status: 'EXPIRING_SOON',
      daysToExpiry,
      label:
        daysToExpiry === 0
          ? 'Expires Today'
          : `Expiring in ${daysToExpiry}d`,
    };
  }
  if (lifecycle === 'APPROVED') {
    return { status: 'APPROVED', daysToExpiry, label: 'Approved' };
  }
  return { status: 'OPEN', daysToExpiry, label: 'Open / Pending' };
}

export function createEmptyQuotationLine(index = 0): AnkeQuotationLineItem {
  return {
    id: `QLN_${index + 1}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    itemId: '',
    itemName: '',
    hsnSac: '',
    enableQuantity: true,
    enableGst: true,
    qty: 1,
    unit: 'NOS',
    rate: 0,
    discountPct: 0,
    gstRate: 18,
  };
}

export function createInitialQuotationDraft(
  quotationKind: AnkeQuotationKind,
  dateIso: string,
  voucherNo: string,
  options: {
    placeOfSupplyCode?: string;
    seriesId?: string;
    validityDays?: number;
  } = {}
): AnkeQuotationDraft {
  const safeDate = normalizeIsoDateStrict(dateIso) || getLocalTodayIso();
  const validUntilDate = computeDefaultValidUntilIso(
    safeDate,
    options.validityDays ?? DEFAULT_QUOTATION_VALIDITY_DAYS
  );
  return {
    quotationKind,
    voucherNo: String(voucherNo || '').trim(),
    seriesId: options.seriesId,
    date: safeDate,
    validUntilDate,
    referenceNo: '',
    partyLedgerId: '',
    partyLedgerName: '',
    partyGstin: '',
    placeOfSupplyCode: normalizeStateCode(options.placeOfSupplyCode) || '24',
    manualRoundOffOverride: null,
    termsAndConditions:
      quotationKind === 'PURCHASE_QUOTATION'
        ? DEFAULT_PURCHASE_QUOTATION_TERMS
        : DEFAULT_SALES_QUOTATION_TERMS,
    narration: '',
    quotationStatus: 'OPEN',
    lines: [createEmptyQuotationLine(0)],
  };
}

/**
 * Rule 21 — Duplicates an existing quotation into a fresh OPEN draft with a new
 * quotation number and reset +15 day validity.
 */
export function duplicateQuotationDraft(
  source: AnkeQuotationDraft | AnkePersistedQuotationVoucher,
  nextVoucherNo: string,
  nextDateIso: string
): AnkeQuotationDraft {
  const safeDate = normalizeIsoDateStrict(nextDateIso) || getLocalTodayIso();
  return {
    id: undefined,
    quotationKind: source.quotationKind,
    voucherNo: String(nextVoucherNo || '').trim(),
    seriesId: source.seriesId,
    date: safeDate,
    validUntilDate: computeDefaultValidUntilIso(safeDate, DEFAULT_QUOTATION_VALIDITY_DAYS),
    referenceNo: source.referenceNo || '',
    partyLedgerId: source.partyLedgerId || '',
    partyLedgerName: source.partyLedgerName || '',
    partyGstin: source.partyGstin || '',
    placeOfSupplyCode: source.placeOfSupplyCode || '24',
    manualRoundOffOverride: null,
    termsAndConditions: source.termsAndConditions || '',
    narration: source.narration || '',
    quotationStatus: 'OPEN',
    lines:
      source.lines && source.lines.length > 0
        ? source.lines.map((ln, idx) => ({
            id: createLineUid() + '_' + idx,
            itemId: ln.itemId || '',
            itemName: ln.itemName || '',
            hsnSac: ln.hsnSac || '',
            enableQuantity: ln.enableQuantity !== false,
            enableGst: ln.enableGst !== false,
            qty: roundToPaise(Number(ln.qty) || 0),
            unit: normalizeStockUnit(ln.unit),
            rate: roundToPaise(Number(ln.rate) || 0),
            discountPct: roundToPaise(Number(ln.discountPct) || 0),
            gstRate: normalizeGstRate(ln.gstRate),
          }))
        : [createEmptyQuotationLine(0)],
  };
}

// ============================================================================
// 3. Exact 1-Paisa Tax & Round Off Calculation Engine (Rules 12, 13, 39)
// ============================================================================

export function calculateQuotationTotals(
  draft: AnkeQuotationDraft,
  options: {
    companyStateCode?: string;
    f11?: Partial<AnkeF11FeatureConfig>;
  } = {}
): AnkeQuotationCalculationResult {
  const f11: AnkeF11FeatureConfig = {
    ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
    ...(options.f11 ?? {}),
  };
  const companyState = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);
  const posState = normalizeStateCode(draft.placeOfSupplyCode) || companyState;
  const isInterState = companyState !== posState;
  const isCompositionOrUnregistered =
    draft.quotationKind === 'SALES_QUOTATION' &&
    (f11.gstRegistrationType === 'Composition' || f11.gstRegistrationType === 'Unregistered');

  const gstEnabled = Boolean(f11.enableGST) && !isCompositionOrUnregistered;
  const taxRegime: AnkeQuotationTaxRegime = !gstEnabled
    ? 'EXEMPT_NO_TAX'
    : isInterState
    ? 'GST_INTER'
    : 'GST_INTRA';

  let taxableSubtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const calculatedLines: AnkeCalculatedQuotationLine[] = [];

  for (const rawLine of draft.lines || []) {
    const qty = rawLine.enableQuantity === false ? 1 : Math.max(0, roundToPaise(Number(rawLine.qty) || 0));
    const rate = Math.max(0, roundToPaise(Number(rawLine.rate) || 0));
    const discountPct = Math.max(0, Math.min(100, roundToPaise(Number(rawLine.discountPct) || 0)));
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
    quotationKind: draft.quotationKind,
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
// 4. Encrypted Vault Storage & Non-Accounting Persistence (Rules 28, 32, 62, 67)
// ============================================================================

export function isQuotationVoucherRecord(
  voucher: AnkeVoucherRecord | Record<string, unknown> | null | undefined
): voucher is AnkePersistedQuotationVoucher {
  if (!voucher || typeof voucher !== 'object') return false;
  const raw = voucher as Record<string, unknown>;
  const vt = String(raw.voucherType || raw.type || raw.quotationKind || '').toUpperCase();
  return vt === 'SALES_QUOTATION' || vt === 'PURCHASE_QUOTATION';
}

export function isOrderVoucherRecord(
  voucher: AnkeVoucherRecord | Record<string, unknown> | null | undefined
): voucher is AnkePersistedOrderVoucher {
  if (!voucher || typeof voucher !== 'object') return false;
  const raw = voucher as Record<string, unknown>;
  const vt = String(raw.voucherType || raw.type || '').toUpperCase();
  return vt === 'SALES_ORDER' || vt === 'PURCHASE_ORDER';
}

/**
 * Loads all encrypted Sales & Purchase Quotations for the requested company & FY
 * from `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke`.
 */
export async function loadQuotationsForFy(
  companyId: string,
  fyKey?: string,
  options: AnkeQuotationVaultOptions = {}
): Promise<{
  fyKey: string;
  quotations: AnkePersistedQuotationVoucher[];
  orders: AnkePersistedOrderVoucher[];
  allVouchers: AnkeVoucherRecord[];
}> {
  const safeId = normalizeCompanyId(companyId);
  const resolvedFy = normalizeFyKey(
    fyKey || resolveIndianFyFromIsoDate(options.referenceTodayIso || getLocalTodayIso()).fyKey
  );
  const fyData = await loadInvoicesForFy(safeId, resolvedFy, {
    vault: options.vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const quotations = fyData.vouchers.filter((v) =>
    isQuotationVoucherRecord(v)
  ) as AnkePersistedQuotationVoucher[];
  const orders = fyData.vouchers.filter((v) =>
    isOrderVoucherRecord(v)
  ) as AnkePersistedOrderVoucher[];

  return {
    fyKey: resolvedFy,
    quotations,
    orders,
    allVouchers: fyData.vouchers,
  };
}

/**
 * Saves or updates a Sales/Purchase Quotation in `vouchers_YYYY_YY.anke` strictly as
 * `impactMode: "NON_ACCOUNTING"` with zero ledger postings (`entries: []`) and zero
 * inventory impact (`affectsAccounts: false`, `affectsStock: false`).
 */
export async function saveQuotationVoucher(
  companyId: string,
  draft: AnkeQuotationDraft,
  options: AnkeQuotationVaultOptions = {}
): Promise<SaveQuotationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const isUpdate = Boolean(draft.id && String(draft.id).trim());
  const perm = checkRolePermission(role, isUpdate ? 'canAlterVouchers' : 'canCreateVouchers');
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for quotation save.' };
  }

  // Validate required fields
  const errors: string[] = [];
  const isoDate = normalizeIsoDateStrict(draft.date);
  if (!isoDate) {
    errors.push('Quotation Date must be a valid YYYY-MM-DD date.');
  }
  const validUntilIso =
    normalizeIsoDateStrict(draft.validUntilDate) ||
    (isoDate ? computeDefaultValidUntilIso(isoDate, DEFAULT_QUOTATION_VALIDITY_DAYS) : '');

  if (isoDate && validUntilIso && validUntilIso < isoDate) {
    errors.push('Valid Until Date cannot be earlier than the Quotation Date.');
  }
  if (!String(draft.partyLedgerId || '').trim() || !String(draft.partyLedgerName || '').trim()) {
    errors.push('Please select a Party A/c Name before saving the quotation.');
  }

  const meaningfulLines = (draft.lines || []).filter(
    (ln) =>
      String(ln.itemName || '').trim() !== '' &&
      (Number(ln.rate) || 0) >= 0 &&
      (ln.enableQuantity === false || (Number(ln.qty) || 0) > 0)
  );
  if (meaningfulLines.length === 0) {
    errors.push('Add at least one Stock Item with a valid quantity before saving.');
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
      error: lockCheck.message || 'Date falls within locked statutory period.',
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

  const fyInfo = resolveIndianFyFromIsoDate(isoDate);
  const fyKey = normalizeFyKey(fyInfo.fyKey);

  // Load existing FY vouchers partition
  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchersList: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const existingIndex = isUpdate ? vouchersList.findIndex((v) => v.id === draft.id) : -1;
  const previousRecord =
    existingIndex >= 0
      ? (vouchersList[existingIndex] as AnkePersistedQuotationVoucher)
      : undefined;

  if (previousRecord && previousRecord.quotationStatus === 'CONVERTED') {
    return {
      success: false,
      error: `Quotation ${previousRecord.voucherNo} is already CONVERTED and locked from further edits.`,
    };
  }

  // Rule 28 — Generate / Commit Voucher Number
  let finalVoucherNo = String(draft.voucherNo || '').trim();
  let seriesId = draft.seriesId;
  const voucherId =
    previousRecord?.id ||
    generateUid(draft.quotationKind === 'PURCHASE_QUOTATION' ? 'PQ' : 'SQ');

  if (!previousRecord) {
    const gen = await generateNextVoucherNumber(safeId, draft.quotationKind, isoDate, {
      vault,
      seriesId,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    seriesId = gen.seriesId;
    if (!finalVoucherNo) {
      finalVoucherNo = gen.voucherNumber;
    }
    const commitRes = await commitVoucherNumber(
      safeId,
      draft.quotationKind,
      isoDate,
      {
        vault,
        seriesId,
        voucherNumber: finalVoucherNo,
        voucherId,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
    if (!commitRes.committed) {
      return {
        success: false,
        error: commitRes.error || 'Unable to reserve quotation number.',
      };
    }
    finalVoucherNo = commitRes.voucherNumber || finalVoucherNo;
  }

  const normalizedDraft: AnkeQuotationDraft = {
    ...draft,
    id: voucherId,
    voucherNo: finalVoucherNo,
    seriesId,
    date: isoDate,
    validUntilDate: validUntilIso,
    lines: meaningfulLines,
  };

  const calc = calculateQuotationTotals(normalizedDraft, {
    companyStateCode,
    f11,
  });

  const nowIso = new Date().toISOString();
  const persisted: AnkePersistedQuotationVoucher = {
    id: voucherId,
    voucherNo: finalVoucherNo,
    voucherType: draft.quotationKind,
    type: draft.quotationKind,
    quotationKind: draft.quotationKind,
    documentTitle:
      draft.quotationKind === 'PURCHASE_QUOTATION'
        ? 'PURCHASE QUOTATION / VENDOR QUOTE'
        : 'PROFORMA ESTIMATE / SALES QUOTATION',
    impactMode: 'NON_ACCOUNTING',
    affectsAccounts: false,
    affectsStock: false,
    isOptional: true,
    voucherStatusTag: 'OPTIONAL',
    status: 'optional',
    seriesId,
    date: isoDate,
    validUntilDate: validUntilIso,
    fyKey,
    referenceNo: String(draft.referenceNo || '').trim(),
    partyLedgerId: String(draft.partyLedgerId).trim(),
    partyLedgerName: String(draft.partyLedgerName).trim(),
    partyGstin: String(draft.partyGstin || '').trim().toUpperCase(),
    placeOfSupplyCode: normalizeStateCode(draft.placeOfSupplyCode) || companyStateCode,
    taxRegime: calc.taxRegime,
    isInterState: calc.isInterState,
    quotationStatus: previousRecord?.quotationStatus || draft.quotationStatus || 'OPEN',
    lines: calc.lines,
    taxableSubtotal: calc.taxableSubtotal,
    cgstTotal: calc.cgstTotal,
    sgstTotal: calc.sgstTotal,
    igstTotal: calc.igstTotal,
    taxTotal: calc.taxTotal,
    roundOff: calc.roundOff,
    totalAmount: calc.grandTotal,
    termsAndConditions: String(draft.termsAndConditions || '').trim(),
    narration: String(draft.narration || '').trim(),
    // Strictly empty postings so accounting balances remain untouched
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

  const nextPayload: AnkeVouchersFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    fy: fyKey,
    fyKey,
    vouchers: vouchersList as unknown as Record<string, unknown>[],
    billReferences: Array.isArray(existingPartition?.billReferences)
      ? existingPartition!.billReferences
      : [],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'vouchers', nextPayload, {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // Rule 23 — Persist sticky working date
  recordStickyVoucherDate(safeId, isoDate);

  // Rule 62 — Tamper-proof audit trail in edit_log.anke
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
      summary: `${persisted.voucherType} ${persisted.voucherNo} (${persisted.partyLedgerName})`,
      note: previousRecord
        ? `Altered non-accounting quotation ${persisted.voucherNo}`
        : `Created non-accounting ${persisted.quotationKind} ${persisted.voucherNo} (Valid until ${persisted.validUntilDate})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Saved ${persisted.quotationKind === 'SALES_QUOTATION' ? 'Sales Quotation' : 'Purchase Quotation'} ${persisted.voucherNo} (Non-Accounting).`,
      'success'
    );
  }

  return { success: true, quotation: persisted };
}

/**
 * Updates quotation status (`OPEN`, `APPROVED`, `REJECTED`) in encrypted `vouchers_YYYY_YY.anke`
 * and logs the status transition in `edit_log.anke`.
 */
export async function updateQuotationLifecycleStatus(
  companyId: string,
  quotationId: string,
  nextStatus: 'OPEN' | 'APPROVED' | 'REJECTED',
  options: AnkeQuotationVaultOptions & { fyKey?: string; reason?: string } = {}
): Promise<SaveQuotationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const fyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(options.referenceTodayIso || getLocalTodayIso()).fyKey
  );
  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchersList: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const idx = vouchersList.findIndex(
    (v) => v.id === quotationId && isQuotationVoucherRecord(v)
  );
  if (idx < 0) {
    return { success: false, error: `Quotation "${quotationId}" was not found in FY ${fyKey}.` };
  }

  const current = vouchersList[idx] as AnkePersistedQuotationVoucher;
  if (current.quotationStatus === 'CONVERTED') {
    return {
      success: false,
      error: `Quotation ${current.voucherNo} has already been converted and cannot change status.`,
    };
  }

  const nowIso = new Date().toISOString();
  const updated: AnkePersistedQuotationVoucher = {
    ...current,
    quotationStatus: nextStatus,
    updatedAt: nowIso,
  };
  vouchersList[idx] = updated;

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
      entityId: updated.id,
      action: 'ALTER',
      role,
      userName,
      beforeSnapshot: current as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
      summary: `${updated.voucherType} ${updated.voucherNo}`,
      note:
        options.reason ||
        `Quotation ${updated.voucherNo} status updated from ${current.quotationStatus} to ${nextStatus}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(`Quotation ${updated.voucherNo} marked as ${nextStatus}.`, 'success');
  }

  return { success: true, quotation: updated };
}

// ============================================================================
// 5. 1-Click Conversion Engine (`convertQuotationToTarget` — Rules 25, 33, 62, 100)
// ============================================================================

function resolveNormalizedConversionTarget(
  quotationKind: AnkeQuotationKind,
  targetType: AnkeQuotationConversionTarget
): {
  mode: 'ORDER' | 'INVOICE';
  voucherType: AnkeOrderVoucherKind | AnkeInvoiceVoucherType;
} {
  if (targetType === 'ORDER') {
    return {
      mode: 'ORDER',
      voucherType: quotationKind === 'PURCHASE_QUOTATION' ? 'PURCHASE_ORDER' : 'SALES_ORDER',
    };
  }
  if (targetType === 'SALES_ORDER' || targetType === 'PURCHASE_ORDER') {
    return { mode: 'ORDER', voucherType: targetType };
  }
  if (targetType === 'INVOICE') {
    return {
      mode: 'INVOICE',
      voucherType: quotationKind === 'PURCHASE_QUOTATION' ? 'F9_PURCHASE' : 'F8_SALES',
    };
  }
  return { mode: 'INVOICE', voucherType: targetType };
}

/**
 * Builds a complete pre-filled `AnkeInvoiceDraft` carrying over all party details,
 * items, quantities, rates, discounts, GST rates, and terms from a Quotation.
 */
export function buildPrefilledInvoiceDraftFromQuotation(
  quotation: AnkePersistedQuotationVoucher,
  nextInvoiceNo: string,
  targetDateIso?: string
): Partial<AnkeInvoiceDraft> {
  const invoiceType: AnkeInvoiceVoucherType =
    quotation.quotationKind === 'PURCHASE_QUOTATION' ? 'F9_PURCHASE' : 'F8_SALES';
  const safeDate = normalizeIsoDateStrict(targetDateIso || '') || getLocalTodayIso();

  const lines: AnkeInvoiceLineItem[] = (quotation.lines || []).map((ln, idx) => ({
    id: `INV_LN_${idx + 1}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    itemId: ln.itemId || '',
    itemName: ln.itemName || '',
    ledgerId: '',
    ledgerName: '',
    hsnSac: ln.hsnSac || '',
    enableQuantity: ln.enableQuantity !== false,
    enableGst: ln.enableGst !== false,
    qty: roundToPaise(Number(ln.qty) || 0),
    unit: normalizeStockUnit(ln.unit),
    rate: roundToPaise(Number(ln.rate) || 0),
    discountPct: roundToPaise(Number(ln.discountPct) || 0),
    gstRate: normalizeGstRate(ln.gstRate),
    vatRate: 0,
  }));

  const refSummary = quotation.referenceNo
    ? `${quotation.voucherNo} (Ref: ${quotation.referenceNo})`
    : quotation.voucherNo;

  return {
    voucherType: invoiceType,
    invoiceMode: 'ITEM_INVOICE',
    voucherNo: nextInvoiceNo,
    date: safeDate,
    partyLedgerId: quotation.partyLedgerId,
    partyLedgerName: quotation.partyLedgerName,
    partyGstin: quotation.partyGstin || '',
    placeOfSupplyCode: quotation.placeOfSupplyCode || '24',
    orderChallanRef: refSummary,
    manualRoundOffOverride: null,
    voucherStatusTag: 'REGULAR',
    lines: lines.length > 0 ? lines : undefined,
    narration:
      quotation.narration ||
      `Converted from ${quotation.quotationKind === 'PURCHASE_QUOTATION' ? 'Purchase Quotation' : 'Sales Quotation'} ${quotation.voucherNo}`,
  };
}

/**
 * 1-Click Conversion Engine (`convertQuotationToTarget`):
 * - Allows converting any `OPEN` or `APPROVED` quotation into a pre-filled `Sales Order` /
 *   `Purchase Order` OR directly into `F8: Sales` / `F9: Purchase` Tax Invoice
 *   (`openSalesOrPurchaseInvoiceScreen`).
 * - Carries over all party details, items, rates, discounts, and GST splits.
 * - Marks the source quotation as `CONVERTED` with linked target voucher ID & number.
 * - Records an immutable audit record in `edit_log.anke`.
 */
export async function convertQuotationToTarget(
  companyId: string,
  quotationId: string,
  targetType: AnkeQuotationConversionTarget,
  options: ConvertQuotationOptions = {}
): Promise<ConvertQuotationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const perm = checkRolePermission(role, 'canCreateVouchers');
  if (!perm.allowed) {
    return { success: false, error: perm.reason || 'Permission denied for quotation conversion.' };
  }

  const targetDateIso =
    normalizeIsoDateStrict(options.targetDateIso || '') ||
    normalizeIsoDateStrict(options.referenceTodayIso || '') ||
    getLocalTodayIso();
  const sourceFyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(targetDateIso).fyKey
  );

  const sourcePartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: sourceFyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const sourceVouchers: AnkeVoucherRecord[] = Array.isArray(sourcePartition?.vouchers)
    ? [...(sourcePartition!.vouchers as AnkeVoucherRecord[])]
    : [];

  const qIdx = sourceVouchers.findIndex(
    (v) => v.id === quotationId && isQuotationVoucherRecord(v)
  );
  if (qIdx < 0) {
    return {
      success: false,
      error: `Quotation "${quotationId}" not found in FY ${sourceFyKey}.`,
    };
  }

  const sourceQuotation = sourceVouchers[qIdx] as AnkePersistedQuotationVoucher;
  if (
    sourceQuotation.quotationStatus !== 'OPEN' &&
    sourceQuotation.quotationStatus !== 'APPROVED'
  ) {
    return {
      success: false,
      error: `Only OPEN or APPROVED quotations can be converted. Current status: ${sourceQuotation.quotationStatus}.`,
    };
  }

  const resolved = resolveNormalizedConversionTarget(sourceQuotation.quotationKind, targetType);
  const targetFyKey = normalizeFyKey(resolveIndianFyFromIsoDate(targetDateIso).fyKey);
  const nowIso = new Date().toISOString();

  // Helper to mark the source quotation as CONVERTED and append edit_log.anke
  const markSourceConverted = async (
    linkedVoucherId: string,
    linkedVoucherNo: string,
    linkedVoucherType: AnkeOrderVoucherKind | AnkeInvoiceVoucherType,
    extraNote?: string
  ): Promise<AnkePersistedQuotationVoucher> => {
    const freshPart = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: sourceFyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const list: AnkeVoucherRecord[] = Array.isArray(freshPart?.vouchers)
      ? [...(freshPart!.vouchers as AnkeVoucherRecord[])]
      : [...sourceVouchers];

    const idxNow = list.findIndex((v) => v.id === sourceQuotation.id);
    const beforeSnapshot =
      idxNow >= 0 ? (list[idxNow] as AnkePersistedQuotationVoucher) : sourceQuotation;

    const updatedQuotation: AnkePersistedQuotationVoucher = {
      ...beforeSnapshot,
      quotationStatus: 'CONVERTED',
      convertedTargetType: linkedVoucherType,
      convertedTargetVoucherId: linkedVoucherId,
      convertedTargetVoucherNo: linkedVoucherNo,
      convertedAt: nowIso,
      convertedBy: userName,
      updatedAt: nowIso,
    };

    if (idxNow >= 0) {
      list[idxNow] = updatedQuotation;
    } else {
      list.push(updatedQuotation);
    }

    await vault.saveVaultPartition(
      safeId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: safeId,
        fy: sourceFyKey,
        fyKey: sourceFyKey,
        vouchers: list as unknown as Record<string, unknown>[],
        billReferences: Array.isArray(freshPart?.billReferences) ? freshPart!.billReferences : [],
        updatedAt: nowIso,
      } satisfies AnkeVouchersFile,
      {
        fy: sourceFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    await appendTamperProofEditLog(
      safeId,
      {
        entityType: 'VOUCHER',
        entityId: updatedQuotation.id,
        action: 'ALTER',
        role,
        userName,
        beforeSnapshot: beforeSnapshot as unknown as Record<string, unknown>,
        afterSnapshot: updatedQuotation as unknown as Record<string, unknown>,
        summary: `${updatedQuotation.voucherType} ${updatedQuotation.voucherNo} -> ${linkedVoucherType} ${linkedVoucherNo}`,
        note:
          extraNote ||
          `Converted ${updatedQuotation.voucherType} ${updatedQuotation.voucherNo} to ${linkedVoucherType} ${linkedVoucherNo} (${linkedVoucherId})`,
      },
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    return updatedQuotation;
  };

  // --------------------------------------------------------------------------
  // Path A: Convert to Sales Order / Purchase Order
  // --------------------------------------------------------------------------
  if (resolved.mode === 'ORDER') {
    const orderType = resolved.voucherType as AnkeOrderVoucherKind;
    const orderId = generateUid(orderType === 'PURCHASE_ORDER' ? 'PO' : 'SO');
    const genNo = await generateNextVoucherNumber(safeId, orderType, targetDateIso, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const committed = await commitVoucherNumber(
      safeId,
      orderType,
      targetDateIso,
      {
        vault,
        seriesId: genNo.seriesId,
        voucherNumber: genNo.voucherNumber,
        voucherId: orderId,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
    const orderNo = committed.voucherNumber || genNo.voucherNumber;

    const orderLines: AnkeOrderLineItem[] = sourceQuotation.lines.map((ln) => ({
      ...ln,
      orderedQty: ln.qty,
      fulfilledQty: 0,
      pendingQty: ln.qty,
    }));

    const orderRecord: AnkePersistedOrderVoucher = {
      id: orderId,
      voucherNo: orderNo,
      voucherType: orderType,
      type: orderType,
      impactMode: 'NON_ACCOUNTING',
      affectsAccounts: false,
      affectsStock: false,
      isOptional: true,
      voucherStatusTag: 'OPTIONAL',
      status: 'optional',
      seriesId: genNo.seriesId,
      date: targetDateIso,
      fyKey: targetFyKey,
      referenceNo: sourceQuotation.referenceNo || sourceQuotation.voucherNo,
      sourceQuotationId: sourceQuotation.id,
      sourceQuotationNo: sourceQuotation.voucherNo,
      partyLedgerId: sourceQuotation.partyLedgerId,
      partyLedgerName: sourceQuotation.partyLedgerName,
      partyGstin: sourceQuotation.partyGstin,
      placeOfSupplyCode: sourceQuotation.placeOfSupplyCode,
      taxRegime: sourceQuotation.taxRegime,
      isInterState: sourceQuotation.isInterState,
      orderStatus: 'OPEN',
      lines: orderLines,
      taxableSubtotal: sourceQuotation.taxableSubtotal,
      cgstTotal: sourceQuotation.cgstTotal,
      sgstTotal: sourceQuotation.sgstTotal,
      igstTotal: sourceQuotation.igstTotal,
      taxTotal: sourceQuotation.taxTotal,
      roundOff: sourceQuotation.roundOff,
      totalAmount: sourceQuotation.totalAmount,
      termsAndConditions: sourceQuotation.termsAndConditions,
      narration:
        sourceQuotation.narration ||
        `Order generated from ${sourceQuotation.voucherType} ${sourceQuotation.voucherNo}`,
      entries: [],
      createdBy: userName,
      createdRole: role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Persist new order in target FY vouchers partition
    const targetPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: targetFyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const targetList: AnkeVoucherRecord[] = Array.isArray(targetPartition?.vouchers)
      ? [...(targetPartition!.vouchers as AnkeVoucherRecord[])]
      : [];
    targetList.push(orderRecord);

    await vault.saveVaultPartition(
      safeId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: safeId,
        fy: targetFyKey,
        fyKey: targetFyKey,
        vouchers: targetList as unknown as Record<string, unknown>[],
        billReferences: Array.isArray(targetPartition?.billReferences)
          ? targetPartition!.billReferences
          : [],
        updatedAt: nowIso,
      } satisfies AnkeVouchersFile,
      {
        fy: targetFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    const updatedQuotation = await markSourceConverted(orderId, orderNo, orderType);

    await appendTamperProofEditLog(
      safeId,
      {
        entityType: 'VOUCHER',
        entityId: orderRecord.id,
        action: 'CREATE',
        role,
        userName,
        beforeSnapshot: null,
        afterSnapshot: orderRecord as unknown as Record<string, unknown>,
        summary: `${orderType} ${orderNo} (from ${sourceQuotation.voucherNo})`,
        note: `Created ${orderType} ${orderNo} via 1-click conversion from ${sourceQuotation.voucherNo}`,
      },
      {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Converted ${sourceQuotation.voucherNo} to ${orderType === 'SALES_ORDER' ? 'Sales Order' : 'Purchase Order'} ${orderNo}.`,
        'success'
      );
    }

    return {
      success: true,
      sourceQuotation: updatedQuotation,
      targetType: orderType,
      targetVoucherId: orderId,
      targetVoucherNo: orderNo,
      createdOrder: orderRecord,
    };
  }

  // --------------------------------------------------------------------------
  // Path B: Convert to F8: Sales or F9: Purchase Tax Invoice
  // --------------------------------------------------------------------------
  const invoiceType = resolved.voucherType as AnkeInvoiceVoucherType;
  const genInvNo = await generateNextVoucherNumber(safeId, invoiceType, targetDateIso, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const prefilledDraft = buildPrefilledInvoiceDraftFromQuotation(
    sourceQuotation,
    genInvNo.voucherNumber,
    targetDateIso
  );

  // Sub-path B1: Interactive UI flow — launch openSalesOrPurchaseInvoiceScreen directly
  if (options.container) {
    const tentativeId = generateUid(invoiceType === 'F9_PURCHASE' ? 'PUR' : 'INV');
    const updatedOnLaunch = await markSourceConverted(
      tentativeId,
      genInvNo.voucherNumber,
      invoiceType,
      `1-Click launched ${invoiceType} draft (${genInvNo.voucherNumber}) from ${sourceQuotation.voucherNo}`
    );

    const handle = await openSalesOrPurchaseInvoiceScreen(options.container, {
      companyId: safeId,
      companyName: options.companyName,
      voucherType: invoiceType,
      initialMode: 'ITEM_INVOICE',
      initialDraft: prefilledDraft,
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
      onSaved: async (savedInvoice) => {
        await markSourceConverted(
          savedInvoice.id,
          savedInvoice.voucherNo,
          invoiceType,
          `Finalized ${invoiceType} ${savedInvoice.voucherNo} converted from ${sourceQuotation.voucherNo}`
        );
        options.onInvoiceSaved?.(savedInvoice);
      },
      onClose: options.onInvoiceEscape,
    });

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `Opened ${invoiceType === 'F8_SALES' ? 'F8: Sales' : 'F9: Purchase'} pre-filled from ${sourceQuotation.voucherNo}.`,
        'success'
      );
    }

    return {
      success: true,
      sourceQuotation: updatedOnLaunch,
      targetType: invoiceType,
      targetVoucherId: tentativeId,
      targetVoucherNo: genInvNo.voucherNumber,
      prefilledInvoiceDraft: prefilledDraft,
      invoiceScreenHandle: handle,
    };
  }

  // Sub-path B2: Direct programmatic invoice posting (balanced double-entry F8/F9)
  if (options.persistInvoiceDirectly) {
    const fullDraft: AnkeInvoiceDraft = {
      voucherType: invoiceType,
      invoiceMode: 'ITEM_INVOICE',
      voucherNo: genInvNo.voucherNumber,
      seriesId: genInvNo.seriesId,
      date: targetDateIso,
      supplierInvoiceNo:
        invoiceType === 'F9_PURCHASE' ? sourceQuotation.referenceNo || sourceQuotation.voucherNo : '',
      supplierInvoiceDate: invoiceType === 'F9_PURCHASE' ? targetDateIso : '',
      partyLedgerId: sourceQuotation.partyLedgerId,
      partyLedgerName: sourceQuotation.partyLedgerName,
      partyGstin: sourceQuotation.partyGstin || '',
      placeOfSupplyCode: sourceQuotation.placeOfSupplyCode || '24',
      tradeLedgerId: '',
      tradeLedgerName: '',
      isReverseCharge: false,
      isBlockedCredit17_5: false,
      manualRoundOffOverride: null,
      transporterName: '',
      vehicleNo: '',
      orderChallanRef: prefilledDraft.orderChallanRef || sourceQuotation.voucherNo,
      voucherStatusTag: 'REGULAR',
      lines: prefilledDraft.lines || [],
      billAllocations: [],
      narration: prefilledDraft.narration || '',
      udfValues: {},
    };

    const invRes = await saveSalesOrPurchaseInvoice(safeId, fullDraft, {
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

    if (!invRes.success || !invRes.voucher) {
      return {
        success: false,
        error: invRes.error || 'Failed to save converted invoice.',
      };
    }

    const updatedQuotation = await markSourceConverted(
      invRes.voucher.id,
      invRes.voucher.voucherNo,
      invoiceType
    );

    return {
      success: true,
      sourceQuotation: updatedQuotation,
      targetType: invoiceType,
      targetVoucherId: invRes.voucher.id,
      targetVoucherNo: invRes.voucher.voucherNo,
      createdInvoice: invRes.voucher,
      prefilledInvoiceDraft: prefilledDraft,
    };
  }

  // Sub-path B3: Headless conversion returning prefilled F8/F9 draft & marking source converted
  const linkedInvoiceId = generateUid(invoiceType === 'F9_PURCHASE' ? 'PUR' : 'INV');
  const updatedQuotation = await markSourceConverted(
    linkedInvoiceId,
    genInvNo.voucherNumber,
    invoiceType
  );

  return {
    success: true,
    sourceQuotation: updatedQuotation,
    targetType: invoiceType,
    targetVoucherId: linkedInvoiceId,
    targetVoucherNo: genInvNo.voucherNumber,
    prefilledInvoiceDraft: prefilledDraft,
  };
}

// ============================================================================
// 6. Tracker Filter, Summary & CSV Export (Rules 15, 18, 19, 85, 91)
// ============================================================================

export function computeQuotationRegisterSummary(
  quotations: readonly AnkePersistedQuotationVoucher[],
  referenceTodayIso = getLocalTodayIso()
): AnkeQuotationRegisterSummary {
  let openCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let convertedCount = 0;
  let rejectedCount = 0;
  let openPipelineValue = 0;
  let convertedValue = 0;

  for (const q of quotations) {
    const eff = resolveQuotationEffectiveStatus(q, referenceTodayIso);
    if (eff.status === 'CONVERTED') {
      convertedCount += 1;
      convertedValue = roundToPaise(convertedValue + (Number(q.totalAmount) || 0));
    } else if (eff.status === 'REJECTED') {
      rejectedCount += 1;
    } else if (eff.status === 'EXPIRED') {
      expiredCount += 1;
    } else if (eff.status === 'EXPIRING_SOON') {
      expiringSoonCount += 1;
      openCount += 1;
      openPipelineValue = roundToPaise(openPipelineValue + (Number(q.totalAmount) || 0));
    } else {
      openCount += 1;
      openPipelineValue = roundToPaise(openPipelineValue + (Number(q.totalAmount) || 0));
    }
  }

  const totalCount = quotations.length;
  const conversionRatePct =
    totalCount > 0 ? roundToPaise((convertedCount / totalCount) * 100) : 0;

  return {
    totalCount,
    openCount,
    expiringSoonCount,
    expiredCount,
    convertedCount,
    rejectedCount,
    openPipelineValue,
    convertedValue,
    conversionRatePct,
  };
}

/**
 * Filters quotations by Left-Overlay status filter (`ALL`, `OPEN`, `EXPIRING_SOON`,
 * `EXPIRED`, `CONVERTED`, `REJECTED`), quotation kind, and instant fuzzy search.
 */
export function filterQuotationsForRegister(
  quotations: readonly AnkePersistedQuotationVoucher[],
  filter: Partial<AnkeQuotationRegisterFilter> = {},
  referenceTodayIso = getLocalTodayIso()
): AnkePersistedQuotationVoucher[] {
  const statusFilter: AnkeQuotationFilterStatus = filter.statusFilter ?? 'ALL';
  const kindFilter = filter.kindFilter ?? 'ALL';
  const query = String(filter.searchQuery || '').trim();

  const byFacet = quotations.filter((q) => {
    if (kindFilter !== 'ALL' && q.quotationKind !== kindFilter) return false;
    const eff = resolveQuotationEffectiveStatus(q, referenceTodayIso);

    switch (statusFilter) {
      case 'ALL':
        return true;
      case 'OPEN':
        return eff.status === 'OPEN' || eff.status === 'APPROVED' || eff.status === 'EXPIRING_SOON';
      case 'EXPIRING_SOON':
        return eff.status === 'EXPIRING_SOON';
      case 'EXPIRED':
        return eff.status === 'EXPIRED';
      case 'CONVERTED':
        return eff.status === 'CONVERTED';
      case 'REJECTED':
        return eff.status === 'REJECTED';
      default:
        return true;
    }
  });

  if (!query) {
    return [...byFacet].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.voucherNo.localeCompare(a.voucherNo);
    });
  }

  return fuzzyFilterRecords(byFacet, query, (q) => [
    q.voucherNo,
    q.partyLedgerName,
    q.partyGstin || '',
    q.referenceNo || '',
    q.convertedTargetVoucherNo || '',
    q.quotationKind === 'SALES_QUOTATION' ? 'Sales Quotation Proforma' : 'Purchase Quotation Vendor',
  ]);
}

/**
 * Generates formula-injection-safe CSV export of the Quotation Register (Rules 15 & 91).
 */
export function exportQuotationsToCsv(
  quotations: readonly AnkePersistedQuotationVoucher[],
  referenceTodayIso = getLocalTodayIso()
): string {
  const headers = [
    'Quotation No',
    'Type',
    'Quotation Date',
    'Valid Until',
    'Reference / Inquiry No',
    'Party Name',
    'Party GSTIN',
    'Taxable Value',
    'CGST',
    'SGST',
    'IGST',
    'Round Off',
    'Grand Total',
    'Status',
    'Converted Target',
  ];

  const rows = quotations.map((q) => {
    const eff = resolveQuotationEffectiveStatus(q, referenceTodayIso);
    return [
      sanitizeCsvCell(q.voucherNo),
      sanitizeCsvCell(q.quotationKind === 'SALES_QUOTATION' ? 'Sales Quotation' : 'Purchase Quotation'),
      sanitizeCsvCell(q.date),
      sanitizeCsvCell(q.validUntilDate),
      sanitizeCsvCell(q.referenceNo),
      sanitizeCsvCell(q.partyLedgerName),
      sanitizeCsvCell(q.partyGstin),
      sanitizeCsvCell(q.taxableSubtotal.toFixed(2)),
      sanitizeCsvCell(q.cgstTotal.toFixed(2)),
      sanitizeCsvCell(q.sgstTotal.toFixed(2)),
      sanitizeCsvCell(q.igstTotal.toFixed(2)),
      sanitizeCsvCell(q.roundOff.toFixed(2)),
      sanitizeCsvCell(q.totalAmount.toFixed(2)),
      sanitizeCsvCell(eff.label),
      sanitizeCsvCell(
        q.convertedTargetVoucherNo
          ? `${q.convertedTargetType || ''} ${q.convertedTargetVoucherNo}`.trim()
          : ''
      ),
    ].join(',');
  });

  return [headers.map((h) => sanitizeCsvCell(h)).join(','), ...rows].join('\n');
}

// ============================================================================
// 7. Pure HTML Renderers (60-30-10 Matte Ivory, Zero-Pill Discipline)
// ============================================================================

export function renderQuotationScreenHtml(params: {
  draft: AnkeQuotationDraft;
  calc: AnkeQuotationCalculationResult;
  activeRowIndex: number;
  companyName: string;
  partyBalanceLabel?: string;
  referenceTodayIso: string;
  isAlteration: boolean;
  existingRecord?: AnkePersistedQuotationVoucher;
}): string {
  const { draft, calc, activeRowIndex, partyBalanceLabel, referenceTodayIso, isAlteration, existingRecord } =
    params;
  const isSales = draft.quotationKind === 'SALES_QUOTATION';
  const docHeading = isSales
    ? 'Sales Quotation / Proforma Estimate'
    : 'Purchase Quotation / Vendor Quote';
  const eff = resolveQuotationEffectiveStatus(
    { quotationStatus: draft.quotationStatus, validUntilDate: draft.validUntilDate },
    referenceTodayIso
  );
  const canConvert =
    Boolean(existingRecord) &&
    (existingRecord!.quotationStatus === 'OPEN' || existingRecord!.quotationStatus === 'APPROVED');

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
        <tr data-qt-row="${idx}" class="${isRowActive ? 'is-active-row' : ''}">
          <td class="is-num" style="width:36px;">${idx + 1}</td>
          <td style="min-width:210px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-qt-field="itemName"
              data-qt-row="${idx}"
              data-anke-lookup="item"
              value="${escapeAnkeHtml(line.itemName)}"
              placeholder="Type item name or Alt+C..."
              autocomplete="off"
            />
          </td>
          <td style="width:105px;">
            <input
              type="text"
              class="anke-qt-cell-input"
              data-qt-field="hsnSac"
              data-qt-row="${idx}"
              value="${escapeAnkeHtml(line.hsnSac)}"
              placeholder="HSN/SAC"
            />
          </td>
          <td style="width:88px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-qt-field="qty"
              data-qt-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.qty)}"
            />
          </td>
          <td style="width:88px;">
            <select class="anke-qt-cell-input" data-qt-field="unit" data-qt-row="${idx}">
              ${unitOptions}
            </select>
          </td>
          <td style="width:115px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-qt-field="rate"
              data-qt-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.rate ? line.rate.toFixed(2) : '')}"
              placeholder="0.00"
            />
          </td>
          <td style="width:76px;">
            <input
              type="text"
              class="anke-qt-cell-input is-num"
              data-qt-field="discountPct"
              data-qt-row="${idx}"
              data-anke-math="1"
              value="${escapeAnkeHtml(line.discountPct || 0)}"
            />
          </td>
          <td style="width:82px;">
            <select class="anke-qt-cell-input is-num" data-qt-field="gstRate" data-qt-row="${idx}">
              ${gstOptions}
            </select>
          </td>
          <td class="is-num anke-num" style="width:128px;font-weight:600;padding-right:10px;">
            ${escapeAnkeHtml(formatInrAmount(taxable))}
          </td>
          <td style="width:44px;">
            <div class="anke-qt-row-actions">
              <button
                type="button"
                class="anke-qt-icon-btn"
                data-qt-remove-row="${idx}"
                title="Remove row"
                aria-label="Remove line ${idx + 1}"
              >&times;</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  const taxLinesHtml =
    calc.taxRegime === 'GST_INTER'
      ? `
        <div class="anke-qt-summary-row">
          <span>Estimated Output/Input IGST (${escapeAnkeHtml(resolveIndianStateLabel(draft.placeOfSupplyCode))})</span>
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
          <span>GST Estimate</span>
          <span class="anke-num">₹0.00 (Exempt / Non-GST)</span>
        </div>
      `;

  const convertedBannerHtml = existingRecord?.convertedTargetVoucherNo
    ? `
      <div class="anke-qt-convert-bar">
        <div class="anke-qt-meta-inline">
          <span class="anke-qt-status-text is-converted">Converted</span>
          <span aria-hidden="true">·</span>
          <span>Linked ${escapeAnkeHtml(existingRecord.convertedTargetType || '')}: <strong class="anke-qt-meta-strong">${escapeAnkeHtml(existingRecord.convertedTargetVoucherNo)}</strong></span>
        </div>
      </div>
    `
    : canConvert
    ? `
      <div class="anke-qt-convert-bar">
        <div class="anke-qt-meta-inline">
          <span class="anke-qt-meta-strong">1-Click Conversion Ready</span>
          <span aria-hidden="true">·</span>
          <span>Carry all party details, line items, discounts &amp; GST splits directly into an Order or Tax Invoice.</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-action="convert-order">
            Convert to ${isSales ? 'Sales Order' : 'Purchase Order'}
          </button>
          <button type="button" class="anke-btn anke-btn-primary" data-qt-action="convert-invoice">
            Convert to ${isSales ? 'F8: Sales Invoice' : 'F9: Purchase Invoice'}
          </button>
        </div>
      </div>
    `
    : '';

  return `
    <div class="anke-qt-wrap" data-qt-screen="entry">
      ${convertedBannerHtml}

      <section class="anke-qt-header-card">
        <div class="anke-qt-title-bar">
          <div class="anke-qt-title-group">
            <h2 class="anke-qt-title">${escapeAnkeHtml(docHeading)}</h2>
            <div class="anke-qt-meta-inline">
              <span class="anke-qt-non-acc-note">Non-Accounting &amp; Non-Stock Document</span>
              <span aria-hidden="true">·</span>
              <span>Status: <strong class="anke-qt-meta-strong">${escapeAnkeHtml(eff.label)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>${isAlteration ? 'Alteration Mode' : 'New Entry'}</span>
            </div>
          </div>

          <div class="anke-qt-mode-tabs" role="tablist" aria-label="Quotation Type">
            <button
              type="button"
              role="tab"
              aria-selected="${isSales ? 'true' : 'false'}"
              class="anke-qt-mode-tab ${isSales ? 'is-active' : ''}"
              data-qt-switch-kind="SALES_QUOTATION"
            >Sales Quotation / Proforma</button>
            <button
              type="button"
              role="tab"
              aria-selected="${!isSales ? 'true' : 'false'}"
              class="anke-qt-mode-tab ${!isSales ? 'is-active' : ''}"
              data-qt-switch-kind="PURCHASE_QUOTATION"
            >Purchase Quotation / Vendor Quote</button>
          </div>
        </div>

        <div class="anke-qt-grid-4">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-no">
              <span>Quotation No.</span>
              <span class="anke-qt-label-hint">Auto Series</span>
            </label>
            <input
              id="anke-qt-no"
              type="text"
              class="anke-qt-input"
              data-qt-header="voucherNo"
              value="${escapeAnkeHtml(draft.voucherNo)}"
              placeholder="SQ/26-27/0001"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-date">
              <span>Quotation Date</span>
              <span class="anke-qt-label-hint">F2 · Smart Date</span>
            </label>
            <input
              id="anke-qt-date"
              type="text"
              class="anke-qt-input"
              data-qt-header="date"
              data-anke-date="1"
              value="${escapeAnkeHtml(draft.date)}"
              placeholder="YYYY-MM-DD"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-valid">
              <span>Valid Until Date</span>
              <span class="anke-qt-label-hint">Default +15d</span>
            </label>
            <input
              id="anke-qt-valid"
              type="text"
              class="anke-qt-input"
              data-qt-header="validUntilDate"
              data-anke-date="1"
              value="${escapeAnkeHtml(draft.validUntilDate)}"
              placeholder="YYYY-MM-DD"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-ref">
              <span>Reference / Inquiry No.</span>
            </label>
            <input
              id="anke-qt-ref"
              type="text"
              class="anke-qt-input"
              data-qt-header="referenceNo"
              value="${escapeAnkeHtml(draft.referenceNo)}"
              placeholder="RFQ / Email / Inquiry Ref"
            />
          </div>
        </div>

        <div class="anke-qt-grid-3">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-party">
              <span>Party A/c Name</span>
              <span class="anke-qt-label-hint">${escapeAnkeHtml(partyBalanceLabel || 'Focus for list · Alt+C new')}</span>
            </label>
            <input
              id="anke-qt-party"
              type="text"
              class="anke-qt-input"
              data-qt-header="partyLedgerName"
              data-anke-lookup="party"
              value="${escapeAnkeHtml(draft.partyLedgerName)}"
              placeholder="Select Customer / Vendor..."
              autocomplete="off"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-gstin">
              <span>Party GSTIN</span>
            </label>
            <input
              id="anke-qt-gstin"
              type="text"
              class="anke-qt-input"
              data-qt-header="partyGstin"
              value="${escapeAnkeHtml(draft.partyGstin)}"
              placeholder="Unregistered / 15-char GSTIN"
              maxlength="15"
            />
          </div>

          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-pos">
              <span>Place of Supply</span>
              <span class="anke-qt-label-hint">${calc.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}</span>
            </label>
            <select id="anke-qt-pos" class="anke-qt-select" data-qt-header="placeOfSupplyCode">
              ${stateOptionsHtml}
            </select>
          </div>
        </div>
      </section>

      <section class="anke-qt-table-card">
        <table class="anke-qt-table" aria-label="Quotation Line Items">
          <thead>
            <tr>
              <th class="is-num">#</th>
              <th>Stock Item / Particulars</th>
              <th>HSN / SAC</th>
              <th class="is-num">Qty</th>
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
          <div class="anke-qt-meta-inline">
            <span>Lines: <strong class="anke-qt-meta-strong">${draft.lines.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Enter advances cells · Inline math supported in Qty/Rate (e.g. 250*4)</span>
          </div>
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-action="add-row">
            + Add Item Line
          </button>
        </div>
      </section>

      <section class="anke-qt-bottom-grid">
        <div class="anke-qt-terms-card">
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-terms">
              <span>Terms &amp; Conditions</span>
            </label>
            <textarea
              id="anke-qt-terms"
              class="anke-qt-textarea"
              data-qt-header="termsAndConditions"
              rows="3"
            >${escapeAnkeHtml(draft.termsAndConditions)}</textarea>
          </div>
          <div class="anke-qt-field">
            <label class="anke-qt-label" for="anke-qt-narration">
              <span>Internal Remarks / Narration</span>
            </label>
            <input
              id="anke-qt-narration"
              type="text"
              class="anke-qt-input"
              data-qt-header="narration"
              value="${escapeAnkeHtml(draft.narration)}"
              placeholder="Optional internal note for follow-up..."
            />
          </div>
        </div>

        <div class="anke-qt-summary-card">
          <div class="anke-qt-summary-row">
            <span>Taxable Subtotal</span>
            <span class="anke-num">${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}</span>
          </div>
          ${taxLinesHtml}
          <div class="anke-qt-summary-row">
            <label for="anke-qt-roundoff">Round Off (+/- ₹0.50)</label>
            <input
              id="anke-qt-roundoff"
              type="text"
              class="anke-qt-input is-num"
              style="width:110px;min-height:26px;"
              data-qt-header="manualRoundOffOverride"
              value="${escapeAnkeHtml(calc.roundOff.toFixed(2))}"
            />
          </div>
          <div class="anke-qt-summary-row is-total">
            <span>Estimated Grand Total</span>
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

export function renderQuotationRegisterHtml(params: {
  summary: AnkeQuotationRegisterSummary;
  filter: AnkeQuotationRegisterFilter;
  visibleCount: number;
  selectedQuotation: AnkePersistedQuotationVoucher | null;
  referenceTodayIso: string;
}): string {
  const { summary, filter, visibleCount, selectedQuotation, referenceTodayIso } = params;
  const selEff = selectedQuotation
    ? resolveQuotationEffectiveStatus(selectedQuotation, referenceTodayIso)
    : null;
  const canConvertSelected =
    Boolean(selectedQuotation) &&
    (selectedQuotation!.quotationStatus === 'OPEN' ||
      selectedQuotation!.quotationStatus === 'APPROVED');

  const selectedStripHtml = selectedQuotation
    ? `
      <div class="anke-qt-action-strip" data-qt-selected-strip="1">
        <div class="anke-qt-meta-inline">
          <strong class="anke-qt-meta-strong">${escapeAnkeHtml(selectedQuotation.voucherNo)}</strong>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(selectedQuotation.partyLedgerName)}</span>
          <span aria-hidden="true">·</span>
          <span class="anke-num">${escapeAnkeHtml(formatInrAmount(selectedQuotation.totalAmount))}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(selEff?.label || '')}</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="open-selected">
            Open / Alter (Enter)
          </button>
          ${
            canConvertSelected
              ? `
                <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="approve-selected">
                  Mark Approved
                </button>
                <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="convert-order">
                  1-Click Order
                </button>
                <button type="button" class="anke-btn anke-btn-primary" data-qt-reg-action="convert-invoice">
                  1-Click ${selectedQuotation.quotationKind === 'PURCHASE_QUOTATION' ? 'F9 Invoice' : 'F8 Invoice'}
                </button>
                <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="reject-selected">
                  Mark Rejected
                </button>
              `
              : ''
          }
        </div>
      </div>
    `
    : '';

  return `
    <div class="anke-qt-wrap" data-qt-screen="register">
      <div class="anke-qt-kpi-strip">
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Total Quotations</span>
          <span class="anke-qt-kpi-value">${summary.totalCount}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Open Pipeline Value</span>
          <span class="anke-qt-kpi-value">${escapeAnkeHtml(formatInrAmount(summary.openPipelineValue))}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Expiring Within 3 Days</span>
          <span class="anke-qt-kpi-value ${summary.expiringSoonCount > 0 ? 'is-gold' : ''}">${summary.expiringSoonCount}</span>
        </div>
        <div class="anke-qt-kpi-cell">
          <span class="anke-qt-kpi-label">Conversion Rate</span>
          <span class="anke-qt-kpi-value ${summary.convertedCount > 0 ? 'is-ok' : ''}">${summary.conversionRatePct.toFixed(1)}%</span>
        </div>
      </div>

      <div class="anke-qt-register-toolbar">
        <div class="anke-qt-meta-inline">
          <strong class="anke-qt-meta-strong">Quotation Tracker &amp; Follow-Up Register</strong>
          <span aria-hidden="true">·</span>
          <span>Showing ${visibleCount} of ${summary.totalCount}</span>
          <span aria-hidden="true">·</span>
          <span>Filter: ${escapeAnkeHtml(filter.statusFilter)}</span>
        </div>
        <div class="anke-qt-convert-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="toggle-filters">
            Filters (Ctrl+F)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="export-csv">
            Export CSV (Alt+E)
          </button>
          <button type="button" class="anke-btn anke-btn-primary" data-qt-reg-action="new-sales-quote">
            + Sales Quotation (Alt+C)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-qt-reg-action="new-purchase-quote">
            + Purchase Quote
          </button>
        </div>
      </div>

      ${selectedStripHtml}

      <div class="anke-qt-register-vtable" data-qt-vtable-host="1"></div>
    </div>
  `;
}

// ============================================================================
// 8. Interactive Quotation Screen (`openQuotationScreen` — Rules 1, 2, 3, 99, 100)
// ============================================================================

export async function openQuotationScreen(
  container: HTMLElement,
  options: OpenQuotationScreenOptions = {}
): Promise<AnkeQuotationScreenHandle> {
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

  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const workingDate =
    options.initialDraft?.date || getEffectiveVoucherDate(companyId, referenceTodayIso);
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(workingDate).fyKey);

  let fyBundle = await loadQuotationsForFy(companyId, fyKey, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    referenceTodayIso,
  });

  let existingRecord = options.quotationId
    ? fyBundle.quotations.find((q) => q.id === options.quotationId)
    : undefined;

  const initialKind: AnkeQuotationKind =
    existingRecord?.quotationKind ||
    options.initialDraft?.quotationKind ||
    options.quotationKind ||
    'SALES_QUOTATION';

  let draft: AnkeQuotationDraft;
  if (existingRecord) {
    draft = {
      id: existingRecord.id,
      quotationKind: existingRecord.quotationKind,
      voucherNo: existingRecord.voucherNo,
      seriesId: existingRecord.seriesId,
      date: existingRecord.date,
      validUntilDate: existingRecord.validUntilDate,
      referenceNo: existingRecord.referenceNo || '',
      partyLedgerId: existingRecord.partyLedgerId,
      partyLedgerName: existingRecord.partyLedgerName,
      partyGstin: existingRecord.partyGstin || '',
      placeOfSupplyCode: existingRecord.placeOfSupplyCode || companyStateCode,
      manualRoundOffOverride: null,
      termsAndConditions: existingRecord.termsAndConditions || '',
      narration: existingRecord.narration || '',
      quotationStatus: existingRecord.quotationStatus,
      lines:
        existingRecord.lines.length > 0
          ? existingRecord.lines.map((ln) => ({
              id: ln.id || createLineUid(),
              itemId: ln.itemId,
              itemName: ln.itemName,
              hsnSac: ln.hsnSac,
              enableQuantity: ln.enableQuantity !== false,
              enableGst: ln.enableGst !== false,
              qty: ln.qty,
              unit: ln.unit,
              rate: ln.rate,
              discountPct: ln.discountPct,
              gstRate: ln.gstRate,
            }))
          : [createEmptyQuotationLine(0)],
    };
  } else {
    const nextNo = await generateNextVoucherNumber(companyId, initialKind, workingDate, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = {
      ...createInitialQuotationDraft(initialKind, workingDate, nextNo.voucherNumber, {
        placeOfSupplyCode: companyStateCode,
        seriesId: nextNo.seriesId,
      }),
      ...(options.initialDraft ?? {}),
    };
  }

  let activeRowIndex = 0;
  let activeLookupHandle: AnkeFuzzySelectionHandle<unknown> | null = null;
  let activeLookupKind: 'PARTY' | 'ITEM' | null = null;
  let activeLookupRow = -1;
  let shell: AnkeShellHandles | null = null;
  let kbController: AnkeKeyboardController | null = null;

  const getCurrentCalc = (): AnkeQuotationCalculationResult =>
    calculateQuotationTotals(draft, { companyStateCode, f11 });

  const closeLookupDrawer = (): void => {
    if (activeLookupHandle) {
      activeLookupHandle.destroy();
      activeLookupHandle = null;
    }
    activeLookupKind = null;
    activeLookupRow = -1;
    shell?.setLeftDrawerOpen(false);
  };

  const getPartyBalanceSummary = (): string => {
    if (!draft.partyLedgerId) return '';
    const ledger = ledgers.find((l) => l.id === draft.partyLedgerId);
    if (!ledger) return '';
    const bal = computeLivePartyBalance(ledger, fyBundle.allVouchers);
    return `Cur Bal: ${formatInrAmount(bal.amount)} ${bal.side}`;
  };

  const openPartyLookupDrawer = (initialQuery = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'PARTY';
    const invType: AnkeInvoiceVoucherType =
      draft.quotationKind === 'PURCHASE_QUOTATION' ? 'F9_PURCHASE' : 'F8_SALES';
    const partyLedgers = filterPartyLedgersForInvoice(invType, ledgers, groups);
    const listItems = partyLedgers.length > 0 ? partyLedgers : ledgers;

    shell.updateLeftDrawer({
      open: true,
      title:
        draft.quotationKind === 'PURCHASE_QUOTATION'
          ? 'Select Vendor / Supplier'
          : 'Select Customer / Party',
      subtitle: 'Type to filter · Enter to select · Alt+C create',
      createLabel: '+ Create Ledger (Alt+C)',
      onCreateClick: () => {
        void triggerQuickCreateLedger();
      },
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(
      shell.leftDrawerBodyEl,
      listItems,
      {
        title: 'Party Ledger',
        overlayMode: 'inline',
        query: initialQuery,
        getLabel: (l) => l.name,
        getSubtitle: (l) =>
          [l.gstin || 'Unregistered', l.stateName || ''].filter(Boolean).join(' · '),
        searchFields: (l) => [l.name, l.alias || '', l.gstin || '', l.stateName || ''],
        getContextHint: (l): AnkeFuzzyContextHint => {
          const bal = computeLivePartyBalance(l, fyBundle.allVouchers);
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
            draft.placeOfSupplyCode = normalizeStateCode(ledger.stateCode) || draft.placeOfSupplyCode;
          }
          closeLookupDrawer();
          renderScreen('item-0');
        },
        onCreateClick: () => {
          void triggerQuickCreateLedger();
        },
        onClose: () => closeLookupDrawer(),
      }
    ) as AnkeFuzzySelectionHandle<unknown>;
  };

  const openItemLookupDrawer = (rowIdx: number, initialQuery = ''): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeLookupDrawer();
    activeLookupKind = 'ITEM';
    activeLookupRow = rowIdx;
    const stockBalances = computeLiveStockBalances(stockItems, fyBundle.allVouchers);
    const invType: AnkeInvoiceVoucherType =
      draft.quotationKind === 'PURCHASE_QUOTATION' ? 'F9_PURCHASE' : 'F8_SALES';

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item',
      subtitle: 'Type to filter · Enter to select · Alt+C create',
      createLabel: '+ Create Item (Alt+C)',
      onCreateClick: () => {
        void triggerQuickCreateStockItem(rowIdx);
      },
      onCloseClick: () => closeLookupDrawer(),
    });

    activeLookupHandle = renderFuzzySelectionList<AnkeStockItemRecord>(
      shell.leftDrawerBodyEl,
      stockItems,
      {
        title: 'Stock Items',
        overlayMode: 'inline',
        query: initialQuery,
        getLabel: (item) => item.name,
        getSubtitle: (item) =>
          [item.hsn ? `HSN ${item.hsn}` : '', `${item.gstRate}% GST`, item.unit]
            .filter(Boolean)
            .join(' · '),
        searchFields: (item) => [item.name, item.sku, item.alias, item.hsn],
        getContextHint: (item): AnkeFuzzyContextHint => {
          const avail = stockBalances.get(item.id) ?? item.openingQty ?? 0;
          const lastRate = lookupLastRateForPartyItem(
            fyBundle.allVouchers,
            draft.partyLedgerId,
            item.id,
            invType
          );
          return {
            title: item.name,
            liveBalance: `${avail} ${item.unit}`,
            lastRate: lastRate
              ? `${formatInrAmount(lastRate.rate)} (${lastRate.voucherNo})`
              : formatInrAmount(
                  draft.quotationKind === 'PURCHASE_QUOTATION'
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
              fyBundle.allVouchers,
              draft.partyLedgerId,
              item.id,
              invType
            );
            const fallbackRate =
              draft.quotationKind === 'PURCHASE_QUOTATION'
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
          renderScreen(`qty-${rowIdx}`);
        },
        onCreateClick: () => {
          void triggerQuickCreateStockItem(rowIdx);
        },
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
          draft.placeOfSupplyCode = normalizeStateCode(created.stateCode) || draft.placeOfSupplyCode;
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
          draft.quotationKind === 'PURCHASE_QUOTATION'
            ? created.purchaseRate || created.saleRate || 0
            : created.saleRate || 0
        );
      }
      renderScreen(`qty-${rowIdx}`);
    }
  };

  const handleSave = async (): Promise<SaveQuotationResult> => {
    const result = await saveQuotationVoucher(companyId, draft, {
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
    if (!result.success) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(result.error || 'Could not save quotation.', 'error');
      }
      return result;
    }

    existingRecord = result.quotation;
    draft.id = result.quotation?.id;
    draft.voucherNo = result.quotation?.voucherNo || draft.voucherNo;
    fyBundle = await loadQuotationsForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    renderScreen();
    if (result.quotation) {
      options.onSaved?.(result.quotation);
    }
    return result;
  };

  const handleConvert = async (target: 'ORDER' | 'INVOICE'): Promise<ConvertQuotationResult> => {
    if (!existingRecord) {
      const saved = await handleSave();
      if (!saved.success || !saved.quotation) {
        return { success: false, error: saved.error || 'Save quotation before converting.' };
      }
    }
    if (!existingRecord) {
      return { success: false, error: 'Quotation record unavailable.' };
    }

    const res = await convertQuotationToTarget(companyId, existingRecord.id, target, {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      ownerPinOverrideVerified: options.ownerPinOverrideVerified,
      referenceTodayIso,
      companyStateCode,
      f11Override: options.f11Override,
      companyName,
      container: target === 'INVOICE' ? container : undefined,
      silentToast: options.silentToast,
      onInvoiceEscape: () => {
        void openQuotationScreen(container, {
          ...options,
          quotationId: existingRecord?.id,
        });
      },
    });

    if (!res.success) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(res.error || 'Conversion failed.', 'error');
      }
      return res;
    }

    options.onConverted?.(res);
    if (target === 'ORDER') {
      existingRecord = res.sourceQuotation;
      draft.quotationStatus = 'CONVERTED';
      renderScreen();
    }
    return res;
  };

  const handleDuplicate = async (): Promise<void> => {
    const nextNo = await generateNextVoucherNumber(companyId, draft.quotationKind, referenceTodayIso, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = duplicateQuotationDraft(draft, nextNo.voucherNumber, referenceTodayIso);
    existingRecord = undefined;
    renderScreen('party');
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Duplicated into new draft ${draft.voucherNo}.`, 'info');
    }
  };

  const switchQuotationKind = async (nextKind: AnkeQuotationKind): Promise<void> => {
    if (draft.quotationKind === nextKind) return;
    if (existingRecord) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast('Saved quotations cannot change document type. Use Alt+2 to create a new draft.', 'warning');
      }
      return;
    }
    const nextNo = await generateNextVoucherNumber(companyId, nextKind, draft.date, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft.quotationKind = nextKind;
    draft.voucherNo = nextNo.voucherNumber;
    draft.seriesId = nextNo.seriesId;
    draft.termsAndConditions =
      nextKind === 'PURCHASE_QUOTATION'
        ? DEFAULT_PURCHASE_QUOTATION_TERMS
        : DEFAULT_SALES_QUOTATION_TERMS;
    renderScreen('party');
  };

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Quotations & Estimates',
      items: [
        {
          id: 'qt-sales',
          label: 'Sales Quotation',
          shortcut: 'Alt+Q',
          active: draft.quotationKind === 'SALES_QUOTATION',
          onClick: () => void switchQuotationKind('SALES_QUOTATION'),
        },
        {
          id: 'qt-purchase',
          label: 'Purchase Quote',
          shortcut: 'Alt+Shift+Q',
          active: draft.quotationKind === 'PURCHASE_QUOTATION',
          onClick: () => void switchQuotationKind('PURCHASE_QUOTATION'),
        },
        {
          id: 'qt-register',
          label: 'Quotation Tracker',
          onClick: () => {
            if (options.onOpenRegister) {
              options.onOpenRegister();
            } else {
              void openQuotationRegister(container, {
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
    const mainHtml = renderQuotationScreenHtml({
      draft,
      calc,
      activeRowIndex,
      companyName,
      partyBalanceLabel: getPartyBalanceSummary(),
      referenceTodayIso,
      isAlteration: Boolean(existingRecord),
      existingRecord,
    });

    shell = renderAnkeShell({
      container,
      screenBadge: draft.quotationKind === 'SALES_QUOTATION' ? 'SALES QUOTATION' : 'PURCHASE QUOTATION',
      screenTitle: companyName,
      alterationBadge: Boolean(existingRecord),
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Non-Accounting</span>`,
      topbarShortcuts: [
        {
          id: 'qt-date',
          label: 'Date',
          shortcut: 'F2',
          variant: 'topbar',
          onClick: () => container.querySelector<HTMLInputElement>('#anke-qt-date')?.focus(),
        },
        {
          id: 'qt-dup',
          label: 'Duplicate',
          shortcut: 'Alt+2',
          variant: 'topbar',
          onClick: () => void handleDuplicate(),
        },
        {
          id: 'qt-print',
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
      footerLeftHtml: '<span>Enter: Next · Ctrl+A: Save · Alt+C: Quick Create · Alt+2: Duplicate · Esc: Back</span>',
      footerSummaryHtml: `<span>Total: <strong class="anke-num">${escapeAnkeHtml(
        formatInrAmount(calc.grandTotal)
      )}</strong></span>`,
      footerActions: [
        {
          id: 'qt-cancel',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
        {
          id: 'qt-save',
          label: existingRecord ? 'Update Quotation (Ctrl+A)' : 'Save Quotation (Ctrl+A)',
          variant: 'primary',
          onClick: () => void handleSave(),
        },
      ],
    });

    const mainEl = shell.mainEl;
    if (mainEl) {
      // Switch kind tabs
      mainEl.querySelectorAll<HTMLButtonElement>('[data-qt-switch-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.qtSwitchKind as AnkeQuotationKind;
          void switchQuotationKind(next);
        });
      });

      // Header inputs
      mainEl.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-qt-header]').forEach((el) => {
        const field = el.dataset.qtHeader as keyof AnkeQuotationDraft;
        if (field === 'partyLedgerName') {
          el.addEventListener('focus', () => openPartyLookupDrawer(el.value));
          el.addEventListener('input', () => {
            draft.partyLedgerName = el.value;
            if (!activeLookupHandle || activeLookupKind !== 'PARTY') {
              openPartyLookupDrawer(el.value);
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
              draft.validUntilDate = computeDefaultValidUntilIso(
                parsed,
                DEFAULT_QUOTATION_VALIDITY_DAYS
              );
              renderScreen('valid');
            }
          } else if (field === 'validUntilDate') {
            const parsed = parseSmartDate(el.value, draft.validUntilDate, fyKey);
            if (parsed) {
              draft.validUntilDate = parsed;
              renderScreen('ref');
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

      // Line inputs
      mainEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-qt-field]').forEach((el) => {
        const field = el.dataset.qtField as keyof AnkeQuotationLineItem;
        const rowIdx = Number(el.dataset.qtRow || 0);

        el.addEventListener('focus', () => {
          activeRowIndex = rowIdx;
          if (field === 'itemName') {
            openItemLookupDrawer(rowIdx, el.value);
          } else if (activeLookupKind) {
            closeLookupDrawer();
          }
        });

        if (field === 'itemName') {
          el.addEventListener('input', () => {
            const line = draft.lines[rowIdx];
            if (line) line.itemName = el.value;
            if (!activeLookupHandle || activeLookupKind !== 'ITEM' || activeLookupRow !== rowIdx) {
              openItemLookupDrawer(rowIdx, el.value);
            } else {
              activeLookupHandle.setQuery(el.value);
            }
          });
          return;
        }

        el.addEventListener('change', () => {
          const line = draft.lines[rowIdx];
          if (!line) return;
          if (field === 'qty' || field === 'rate' || field === 'discountPct') {
            const evaluated = evaluateMathInput(el.value);
            const numeric = evaluated !== null ? roundToPaise(evaluated) : Number(el.value) || 0;
            line[field] = Math.max(0, numeric);
            renderScreen();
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

      // Row add/remove & conversion actions
      mainEl.querySelector<HTMLButtonElement>('[data-qt-action="add-row"]')?.addEventListener('click', () => {
        draft.lines.push(createEmptyQuotationLine(draft.lines.length));
        activeRowIndex = draft.lines.length - 1;
        renderScreen(`item-${activeRowIndex}`);
      });

      mainEl.querySelectorAll<HTMLButtonElement>('[data-qt-remove-row]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.qtRemoveRow || 0);
          if (draft.lines.length <= 1) {
            draft.lines[0] = createEmptyQuotationLine(0);
          } else {
            draft.lines.splice(idx, 1);
          }
          activeRowIndex = Math.max(0, Math.min(activeRowIndex, draft.lines.length - 1));
          renderScreen();
        });
      });

      mainEl.querySelector<HTMLButtonElement>('[data-qt-action="convert-order"]')?.addEventListener('click', () => {
        void handleConvert('ORDER');
      });
      mainEl.querySelector<HTMLButtonElement>('[data-qt-action="convert-invoice"]')?.addEventListener('click', () => {
        void handleConvert('INVOICE');
      });
    }

    // Rule 3 — Universal 4-way keyboard engine
    kbController = attachUniversalAnkeKeyboard(container, {
      screenName:
        draft.quotationKind === 'SALES_QUOTATION'
          ? 'Sales Quotation / Proforma Estimate'
          : 'Purchase Quotation / Vendor Quote',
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
      onDateShortcut: () => container.querySelector<HTMLInputElement>('#anke-qt-date')?.focus(),
      onCreateMaster: (activeEl) => {
        const lookup = activeEl?.getAttribute('data-anke-lookup');
        if (lookup === 'item') {
          const r = Number(activeEl?.getAttribute('data-qt-row') || activeRowIndex);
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

    // Deterministic focus placement (Rule 16)
    if (focusTarget === 'party') {
      container.querySelector<HTMLInputElement>('#anke-qt-party')?.focus();
    } else if (focusTarget === 'valid') {
      container.querySelector<HTMLInputElement>('#anke-qt-valid')?.focus();
    } else if (focusTarget === 'ref') {
      container.querySelector<HTMLInputElement>('#anke-qt-ref')?.focus();
    } else if (focusTarget?.startsWith('item-')) {
      const idx = Number(focusTarget.slice(5));
      container
        .querySelector<HTMLInputElement>(`[data-qt-field="itemName"][data-qt-row="${idx}"]`)
        ?.focus();
    } else if (focusTarget?.startsWith('qty-')) {
      const idx = Number(focusTarget.slice(4));
      container
        .querySelector<HTMLInputElement>(`[data-qt-field="qty"][data-qt-row="${idx}"]`)
        ?.focus();
    } else {
      container.querySelector<HTMLInputElement>('#anke-qt-party')?.focus();
    }
  };

  renderScreen('party');

  return {
    getDraft: () => ({ ...draft, lines: draft.lines.map((l) => ({ ...l })) }),
    getCalculation: () => getCurrentCalc(),
    save: handleSave,
    convertTo: handleConvert,
    destroy: () => {
      closeLookupDrawer();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}

// ============================================================================
// 9. Virtual-Scrolled Quotation Tracker & Follow-Up Register (Rules 18, 85, 100)
// ============================================================================

export async function openQuotationRegister(
  container: HTMLElement,
  options: OpenQuotationRegisterOptions = {}
): Promise<AnkeQuotationRegisterHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(
    options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey
  );

  let allQuotations: AnkePersistedQuotationVoucher[] = [];
  let filteredQuotations: AnkePersistedQuotationVoucher[] = [];
  let filter: AnkeQuotationRegisterFilter = {
    searchQuery: '',
    statusFilter: options.initialStatusFilter ?? 'ALL',
    kindFilter: options.initialKindFilter ?? 'ALL',
  };
  let filterDrawerOpen = false;
  let activeIndex = 0;

  let shell: AnkeShellHandles | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let vtableHandle: AnkeVirtualTableHandle<AnkePersistedQuotationVoucher> | null = null;

  const reloadData = async (): Promise<void> => {
    const bundle = await loadQuotationsForFy(companyId, fyKey, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
    });
    allQuotations = bundle.quotations;
    filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
    activeIndex =
      filteredQuotations.length > 0
        ? Math.max(0, Math.min(activeIndex, filteredQuotations.length - 1))
        : -1;
  };

  const getSelectedQuotation = (): AnkePersistedQuotationVoucher | null =>
    activeIndex >= 0 && activeIndex < filteredQuotations.length
      ? filteredQuotations[activeIndex]
      : null;

  const openEditorFor = (quotation?: AnkePersistedQuotationVoucher, kind?: AnkeQuotationKind): void => {
    if (quotation && options.onOpenQuotation) {
      options.onOpenQuotation(quotation);
      return;
    }
    if (!quotation && options.onCreateNew) {
      options.onCreateNew(kind || 'SALES_QUOTATION');
      return;
    }
    void openQuotationScreen(container, {
      companyId,
      companyName,
      fyKey,
      quotationKind: quotation?.quotationKind || kind || 'SALES_QUOTATION',
      quotationId: quotation?.id,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      referenceTodayIso,
      companyStateCode: options.companyStateCode,
      f11Override: options.f11Override,
      onOpenRegister: () => {
        void openQuotationRegister(container, options);
      },
      onEscape: () => {
        void openQuotationRegister(container, options);
      },
    });
  };

  const triggerRegisterConversion = async (target: 'ORDER' | 'INVOICE'): Promise<void> => {
    const sel = getSelectedQuotation();
    if (!sel) return;
    const res = await convertQuotationToTarget(companyId, sel.id, target, {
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
      onInvoiceEscape: () => {
        void openQuotationRegister(container, options);
      },
    });
    if (!res.success) {
      if (!options.silentToast && typeof document !== 'undefined') {
        showToast(res.error || 'Unable to convert quotation.', 'error');
      }
      return;
    }
    options.onConverted?.(res);
    if (target === 'ORDER') {
      await reloadData();
      renderRegister();
    }
  };

  const triggerStatusUpdate = async (nextStatus: 'APPROVED' | 'REJECTED'): Promise<void> => {
    const sel = getSelectedQuotation();
    if (!sel) return;
    const res = await updateQuotationLifecycleStatus(companyId, sel.id, nextStatus, {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      referenceTodayIso,
      silentToast: options.silentToast,
    });
    if (!res.success && !options.silentToast && typeof document !== 'undefined') {
      showToast(res.error || 'Could not update status.', 'error');
      return;
    }
    await reloadData();
    renderRegister();
  };

  const triggerCsvExport = (): void => {
    const csv = exportQuotationsToCsv(filteredQuotations, referenceTodayIso);
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Anke_Quotation_Register_${fyKey}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      } catch {
        // Ignore download trigger in headless DOM
      }
    }
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Exported ${filteredQuotations.length} quotations to CSV.`, 'success');
    }
  };

  const renderFilterDrawerContent = (): void => {
    if (!shell?.leftDrawerBodyEl) return;
    const summary = computeQuotationRegisterSummary(allQuotations, referenceTodayIso);
    const statusOptions: readonly {
      code: AnkeQuotationFilterStatus;
      label: string;
      count: number;
    }[] = [
      { code: 'ALL', label: 'All Quotations', count: summary.totalCount },
      { code: 'OPEN', label: 'Open / Pending', count: summary.openCount },
      { code: 'EXPIRING_SOON', label: 'Expiring Within 3 Days', count: summary.expiringSoonCount },
      { code: 'EXPIRED', label: 'Expired', count: summary.expiredCount },
      { code: 'CONVERTED', label: 'Converted', count: summary.convertedCount },
      { code: 'REJECTED', label: 'Rejected', count: summary.rejectedCount },
    ];

    shell.leftDrawerBodyEl.innerHTML = `
      <div class="anke-qt-filter-drawer">
        <div class="anke-qt-field">
          <label class="anke-qt-label" for="anke-qt-reg-search">Fuzzy Search</label>
          <input
            id="anke-qt-reg-search"
            type="text"
            class="anke-qt-input"
            value="${escapeAnkeHtml(filter.searchQuery)}"
            placeholder="Quote No., Party, GSTIN, Ref..."
            autocomplete="off"
          />
        </div>

        <div class="anke-qt-field">
          <span class="anke-qt-label">Status Filter</span>
          <div class="anke-qt-filter-list">
            ${statusOptions
              .map(
                (opt) => `
                  <button
                    type="button"
                    class="anke-qt-filter-btn ${filter.statusFilter === opt.code ? 'is-active' : ''}"
                    data-qt-filter-status="${opt.code}"
                  >
                    <span>${escapeAnkeHtml(opt.label)}</span>
                    <span class="anke-qt-filter-count">${opt.count}</span>
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="anke-qt-field">
          <span class="anke-qt-label">Quotation Type</span>
          <div class="anke-qt-filter-list">
            <button type="button" class="anke-qt-filter-btn ${filter.kindFilter === 'ALL' ? 'is-active' : ''}" data-qt-filter-kind="ALL">
              <span>All Types</span>
            </button>
            <button type="button" class="anke-qt-filter-btn ${filter.kindFilter === 'SALES_QUOTATION' ? 'is-active' : ''}" data-qt-filter-kind="SALES_QUOTATION">
              <span>Sales Quotations / Proforma</span>
            </button>
            <button type="button" class="anke-qt-filter-btn ${filter.kindFilter === 'PURCHASE_QUOTATION' ? 'is-active' : ''}" data-qt-filter-kind="PURCHASE_QUOTATION">
              <span>Purchase Quotations / Vendor Quotes</span>
            </button>
          </div>
        </div>
      </div>
    `;

    const searchInput = shell.leftDrawerBodyEl.querySelector<HTMLInputElement>('#anke-qt-reg-search');
    searchInput?.addEventListener('input', () => {
      filter.searchQuery = searchInput.value;
      filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
      activeIndex = filteredQuotations.length > 0 ? 0 : -1;
      vtableHandle?.setItems(filteredQuotations, true);
    });

    shell.leftDrawerBodyEl
      .querySelectorAll<HTMLButtonElement>('[data-qt-filter-status]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          filter.statusFilter = btn.dataset.qtFilterStatus as AnkeQuotationFilterStatus;
          filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
          activeIndex = filteredQuotations.length > 0 ? 0 : -1;
          renderRegister();
        });
      });

    shell.leftDrawerBodyEl
      .querySelectorAll<HTMLButtonElement>('[data-qt-filter-kind]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          filter.kindFilter = btn.dataset.qtFilterKind as 'ALL' | AnkeQuotationKind;
          filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
          activeIndex = filteredQuotations.length > 0 ? 0 : -1;
          renderRegister();
        });
      });

    searchInput?.focus();
  };

  const renderRegister = (): void => {
    vtableHandle?.destroy();
    kbController?.destroy();
    shell?.destroy();

    const summary = computeQuotationRegisterSummary(allQuotations, referenceTodayIso);
    const mainHtml = renderQuotationRegisterHtml({
      summary,
      filter,
      visibleCount: filteredQuotations.length,
      selectedQuotation: getSelectedQuotation(),
      referenceTodayIso,
    });

    shell = renderAnkeShell({
      container,
      screenBadge: 'QUOTATION TRACKER',
      screenTitle: companyName,
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>Non-Accounting Pipeline</span>`,
      topbarShortcuts: [
        {
          id: 'qt-reg-filter',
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
          id: 'qt-reg-new',
          label: 'New Quote',
          shortcut: 'Alt+C',
          variant: 'topbar',
          onClick: () => openEditorFor(undefined, 'SALES_QUOTATION'),
        },
        {
          id: 'qt-reg-export',
          label: 'Export CSV',
          shortcut: 'Alt+E',
          variant: 'topbar',
          onClick: triggerCsvExport,
        },
      ],
      sidebarSections: [
        {
          title: 'Quotation Tracker',
          items: [
            {
              id: 'qt-f-all',
              label: 'All Quotations',
              active: filter.statusFilter === 'ALL',
              onClick: () => {
                filter.statusFilter = 'ALL';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
            {
              id: 'qt-f-open',
              label: 'Open / Pending',
              active: filter.statusFilter === 'OPEN',
              onClick: () => {
                filter.statusFilter = 'OPEN';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
            {
              id: 'qt-f-expiring',
              label: 'Expiring ≤ 3 Days',
              active: filter.statusFilter === 'EXPIRING_SOON',
              onClick: () => {
                filter.statusFilter = 'EXPIRING_SOON';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
            {
              id: 'qt-f-expired',
              label: 'Expired',
              active: filter.statusFilter === 'EXPIRED',
              onClick: () => {
                filter.statusFilter = 'EXPIRED';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
            {
              id: 'qt-f-converted',
              label: 'Converted',
              active: filter.statusFilter === 'CONVERTED',
              onClick: () => {
                filter.statusFilter = 'CONVERTED';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
            {
              id: 'qt-f-rejected',
              label: 'Rejected',
              active: filter.statusFilter === 'REJECTED',
              onClick: () => {
                filter.statusFilter = 'REJECTED';
                filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
                renderRegister();
              },
            },
          ],
        },
      ],
      leftDrawer: {
        open: filterDrawerOpen,
        title: 'Quotation Filter Drawer',
        subtitle: 'Fuzzy search & follow-up status',
        onCloseClick: () => {
          filterDrawerOpen = false;
          shell?.setLeftDrawerOpen(false);
        },
      },
      mainHtml,
      footerLeftHtml:
        '<span>↑/↓: Navigate · Enter: Open · Alt+C: New Quotation · Ctrl+F: Filter Drawer · Esc: Back</span>',
      footerSummaryHtml: `<span>Open Pipeline: <strong class="anke-num">${escapeAnkeHtml(
        formatInrAmount(summary.openPipelineValue)
      )}</strong></span>`,
      footerActions: [
        {
          id: 'qt-reg-back',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
      ],
    });

    if (filterDrawerOpen) {
      renderFilterDrawerContent();
    }

    const vtableHost = shell.mainEl?.querySelector<HTMLElement>('[data-qt-vtable-host="1"]');
    if (vtableHost) {
      const columns: AnkeVirtualColumn<AnkePersistedQuotationVoucher>[] = [
        {
          key: 'date',
          label: 'Date',
          renderCell: (q) => escapeAnkeHtml(formatDisplayDate(q.date)),
        },
        {
          key: 'voucherNo',
          label: 'Quotation No.',
          renderCell: (q) => `<strong>${escapeAnkeHtml(q.voucherNo)}</strong>`,
        },
        {
          key: 'quotationKind',
          label: 'Type',
          renderCell: (q) =>
            escapeAnkeHtml(
              q.quotationKind === 'SALES_QUOTATION' ? 'Sales Quote' : 'Purchase Quote'
            ),
        },
        {
          key: 'partyLedgerName',
          label: 'Party A/c Name',
          renderCell: (q) => escapeAnkeHtml(q.partyLedgerName),
        },
        {
          key: 'validUntilDate',
          label: 'Valid Until',
          renderCell: (q) => escapeAnkeHtml(formatDisplayDate(q.validUntilDate)),
        },
        {
          key: 'totalAmount',
          label: 'Est. Total (₹)',
          align: 'right',
          numeric: true,
          renderCell: (q) => escapeAnkeHtml(formatInrAmount(q.totalAmount)),
        },
        {
          key: 'status',
          label: 'Follow-Up Status',
          renderCell: (q) => {
            const eff = resolveQuotationEffectiveStatus(q, referenceTodayIso);
            const cls =
              eff.status === 'EXPIRING_SOON'
                ? 'is-expiring'
                : eff.status === 'EXPIRED'
                ? 'is-expired'
                : eff.status === 'CONVERTED'
                ? 'is-converted'
                : eff.status === 'REJECTED'
                ? 'is-rejected'
                : 'is-open';
            const linked = q.convertedTargetVoucherNo
              ? ` (${escapeAnkeHtml(q.convertedTargetVoucherNo)})`
              : '';
            return `<span class="anke-qt-status-text ${cls}">${escapeAnkeHtml(eff.label)}${linked}</span>`;
          },
        },
      ];

      vtableHandle = createVirtualScrollTable<AnkePersistedQuotationVoucher>(vtableHost, {
        items: filteredQuotations,
        columns,
        rowHeight: 38,
        viewportHeight: 420,
        initialActiveIndex: Math.max(0, activeIndex),
        ariaLabel: 'Anke Cloud OS Quotation Register',
        emptyTitle: 'No Quotations Found',
        emptySubtitle:
          filter.statusFilter === 'ALL' && !filter.searchQuery
            ? 'Create your first Sales Quotation or Purchase Vendor Quote without affecting accounts or stock.'
            : 'No quotations match your active Left-Overlay status or search filter.',
        emptyActionLabel: '+ Create Sales Quotation (Alt+C)',
        onEmptyAction: () => openEditorFor(undefined, 'SALES_QUOTATION'),
        onActiveIndexChange: (idx) => {
          activeIndex = idx;
        },
        onSelectRow: (item) => openEditorFor(item),
        onAlterRow: (item) => openEditorFor(item),
        onEscape: () => options.onEscape?.(),
      });
    }

    // Bind toolbar & selected strip buttons
    const mainEl = shell.mainEl;
    mainEl?.querySelector('[data-qt-reg-action="toggle-filters"]')?.addEventListener('click', () => {
      filterDrawerOpen = !filterDrawerOpen;
      shell?.setLeftDrawerOpen(filterDrawerOpen);
      if (filterDrawerOpen) renderFilterDrawerContent();
    });
    mainEl?.querySelector('[data-qt-reg-action="export-csv"]')?.addEventListener('click', triggerCsvExport);
    mainEl?.querySelector('[data-qt-reg-action="new-sales-quote"]')?.addEventListener('click', () => {
      openEditorFor(undefined, 'SALES_QUOTATION');
    });
    mainEl?.querySelector('[data-qt-reg-action="new-purchase-quote"]')?.addEventListener('click', () => {
      openEditorFor(undefined, 'PURCHASE_QUOTATION');
    });
    mainEl?.querySelector('[data-qt-reg-action="open-selected"]')?.addEventListener('click', () => {
      const sel = getSelectedQuotation();
      if (sel) openEditorFor(sel);
    });
    mainEl?.querySelector('[data-qt-reg-action="approve-selected"]')?.addEventListener('click', () => {
      void triggerStatusUpdate('APPROVED');
    });
    mainEl?.querySelector('[data-qt-reg-action="reject-selected"]')?.addEventListener('click', () => {
      void triggerStatusUpdate('REJECTED');
    });
    mainEl?.querySelector('[data-qt-reg-action="convert-order"]')?.addEventListener('click', () => {
      void triggerRegisterConversion('ORDER');
    });
    mainEl?.querySelector('[data-qt-reg-action="convert-invoice"]')?.addEventListener('click', () => {
      void triggerRegisterConversion('INVOICE');
    });

    kbController = attachUniversalAnkeKeyboard(container, {
      screenName: 'Quotation Tracker & Follow-Up Register',
      companyId,
      onFilter: () => {
        filterDrawerOpen = !filterDrawerOpen;
        shell?.setLeftDrawerOpen(filterDrawerOpen);
        if (filterDrawerOpen) renderFilterDrawerContent();
      },
      onCreateMaster: () => openEditorFor(undefined, 'SALES_QUOTATION'),
      onDuplicate: () => {
        const sel = getSelectedQuotation();
        if (!sel) return;
        void (async () => {
          const nextNo = await generateNextVoucherNumber(
            companyId,
            sel.quotationKind,
            referenceTodayIso,
            {
              vault,
              passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            }
          );
          const dup = duplicateQuotationDraft(sel, nextNo.voucherNumber, referenceTodayIso);
          void openQuotationScreen(container, {
            companyId,
            companyName,
            fyKey,
            quotationKind: dup.quotationKind,
            initialDraft: dup,
            vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
            role: options.role,
            userName: options.userName,
            referenceTodayIso,
            companyStateCode: options.companyStateCode,
            f11Override: options.f11Override,
            onEscape: () => void openQuotationRegister(container, options),
          });
        })();
      },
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

  await reloadData();
  renderRegister();

  return {
    refresh: async () => {
      await reloadData();
      renderRegister();
    },
    setFilter: (partial) => {
      filter = { ...filter, ...partial };
      filteredQuotations = filterQuotationsForRegister(allQuotations, filter, referenceTodayIso);
      activeIndex = filteredQuotations.length > 0 ? 0 : -1;
      renderRegister();
    },
    getFilteredQuotations: () => [...filteredQuotations],
    destroy: () => {
      vtableHandle?.destroy();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}
