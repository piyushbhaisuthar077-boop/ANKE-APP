/**
 * ANKE CLOUD OS — ALT+F6: CREDIT NOTE & ALT+F5: DEBIT NOTE ENGINE
 * (Sales/Purchase Returns, Post-Sale Discounts & Rate Differences)
 * Enforces Rules 1, 2, 3, 4, 8, 10, 11, 12, 13, 14, 16, 17, 19, 21, 22, 23, 24, 25,
 * 26, 27, 28, 32, 33, 39, 51, 52, 61, 62, 66, 67, 71, 73, 74, 91, 92, 96, 99, and 100
 * from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Full-Width 60-30-10 Matte Ivory Single-Entry Workspace (`openCreditOrDebitNoteScreen`):
 *    - Global shortcuts `Alt+F6` (Credit Note) and `Alt+F5` (Debit Note) via
 *      `registerCreditDebitNoteShortcuts` and in-screen navigation.
 *    - Rule 99 Default Single-Entry Layout: Top Party header card (`Party A/c Name`, `GSTIN`,
 *      `Place of Supply`, `Original Invoice No. & Date`, and `GST Reason Code`:
 *      `01-Sales/Purchase Return` | `02-Post-Sale Discount` | `03-Deficiency in Service` |
 *      `04-Correction in Invoice` | `05-Change in POS`).
 *    - `Ctrl+H` Mode Toggle: Switch cleanly between `Item Note Mode` (adjusts inventory stock
 *      in/out with HSN, Qty, Rate, GST %) and `Accounting / Rate-Diff Note Mode` (adjusts ledger
 *      value & GST without touching stock quantities).
 *    - Rule 100 Left-Overlay Selection Drawer (`renderFuzzySelectionList`) over the left sidebar
 *      for `Party A/c`, `Original Invoice No.` (historical party invoices with date, taxable value,
 *      and GST rate), `Stock Item`, and `Ledger / Particulars`.
 * 2. Original Invoice Tax Parity, ITC Reversal & Auto `Agst Ref` Settlement:
 *    - Inherits `CGST+SGST` vs `IGST` (or Gujarat VAT) from the linked Original Invoice (or Place
 *      of Supply), auto-applies `Round Off (+/- ₹0.50)` (Rule 12), and classifies each note as
 *      `CDNR` (B2B Registered) or `CDNUR` (B2C Large > ₹2.5L / Unregistered) for GSTR-1 (Rule 51).
 *    - On `Alt+F5: Debit Note`, automatically tags input GST reversal as
 *      `ITC Reversal — Purchase Return` mapped to GSTR-3B Table 4(B)(2) (Rule 52).
 *    - Auto-defaults Bill-by-Bill allocation to `Agst Ref` against the linked Original Invoice
 *      with full `openBillWiseAllocationDrawer` editing (Rule 10), enforces `validateVoucherDateLock`
 *      (Rule 32), `generateNextVoucherNumber`/`commitVoucherNumber` (Rule 28), Maker-Checker &
 *      `edit_log.anke` (Rule 62), and AES-256 encrypted persistence in `vouchers_YYYY_YY.anke`.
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
  getActiveCompanyContext,
} from './company-manager';
import {
  AnkeF11FeatureConfig,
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
  validateBillAllocations,
} from './bill-by-bill-engine';
import {
  ALLOWED_SALES_GST_RATES,
  ALLOWED_STOCK_UNITS,
  SalesGstRate,
  StockUnitUqc,
} from '../utils/sales-voucher';
import {
  AnkeCalculatedInvoiceLine,
  AnkeInvoiceHsnSummary,
  AnkeInvoiceLifecycleTag,
  AnkeInvoiceLineItem,
  AnkeInvoiceRateSlabSummary,
  AnkeInvoiceTaxRegime,
  AnkeLastRateLookupResult,
  AnkePartyLiveBalance,
  AnkeStockItemRecord,
  computeLivePartyBalance,
  computeLiveStockBalances,
  createEmptyInvoiceLine,
  filterPartyLedgersForInvoice,
  filterTradeLedgersForInvoice,
  formatInvoiceAmountInWords,
  loadAllStockItems,
  loadInvoicesForFy,
  lookupLastRateForPartyItem,
  resolveCompanyStateCode,
  resolveIndianStateLabel,
} from './sales-purchase-invoicing';

// ============================================================================
// 1. Types & Constants (Rules 10, 12, 33, 51, 52, 71, 99, 100)
// ============================================================================

export type AnkeCreditDebitNoteType = 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type AnkeNoteEntryMode = 'ITEM_NOTE' | 'ACCOUNTING_NOTE';

export type AnkeGstNoteReasonCode =
  | '01-Sales/Purchase Return'
  | '02-Post-Sale Discount'
  | '03-Deficiency in Service'
  | '04-Correction in Invoice'
  | '05-Change in POS';

export const ANKE_GST_NOTE_REASON_CODES: readonly AnkeGstNoteReasonCode[] = Object.freeze([
  '01-Sales/Purchase Return',
  '02-Post-Sale Discount',
  '03-Deficiency in Service',
  '04-Correction in Invoice',
  '05-Change in POS',
]);

export type AnkeGstr1CdnBucket = 'CDNR' | 'CDNUR';

export const GSTR1_B2C_LARGE_THRESHOLD = 250000;
export const ITC_REVERSAL_PURCHASE_RETURN_TAG = 'ITC Reversal — Purchase Return';
export const GSTR3B_ITC_REVERSAL_TABLE = '4(B)(2)';

export interface AnkeOriginalInvoiceOption {
  voucherId: string;
  voucherNo: string;
  billRefName: string;
  date: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  taxRegime: AnkeInvoiceTaxRegime;
  taxableSubtotal: number;
  taxTotal: number;
  totalAmount: number;
  gstRatesLabel: string;
  lines: AnkeInvoiceLineItem[];
}

export interface AnkeCreditDebitNoteDraft {
  id?: string;
  noteType: AnkeCreditDebitNoteType;
  noteMode: AnkeNoteEntryMode;
  voucherNo: string;
  seriesId?: string;
  date: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  originalInvoiceId: string;
  originalInvoiceNo: string;
  originalInvoiceDate: string;
  originalInvoiceTaxRegime?: AnkeInvoiceTaxRegime | null;
  reasonCode: AnkeGstNoteReasonCode;
  tradeLedgerId: string;
  tradeLedgerName: string;
  manualRoundOffOverride: number | null;
  voucherStatusTag: AnkeInvoiceLifecycleTag;
  lines: AnkeInvoiceLineItem[];
  billAllocations: AnkeBillAllocationItem[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
}

export interface AnkeCreditDebitNoteCalculation {
  noteType: AnkeCreditDebitNoteType;
  noteMode: AnkeNoteEntryMode;
  taxRegime: AnkeInvoiceTaxRegime;
  taxParitySource: 'ORIGINAL_INVOICE' | 'PLACE_OF_SUPPLY' | 'COMPANY_REGIME';
  isInterState: boolean;
  documentTitle: 'CREDIT NOTE' | 'DEBIT NOTE';
  gstr1Table: AnkeGstr1CdnBucket;
  isB2cLargeCdnur: boolean;
  itcReversalTag: string | null;
  gstr3bTable: string | null;
  itcReversalAmount: number;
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
  rateWiseSummary: AnkeInvoiceRateSlabSummary[];
  hsnWiseSummary: AnkeInvoiceHsnSummary[];
}

export interface AnkeCreditDebitNoteAlert {
  code: 'NEGATIVE_STOCK' | 'ITC_REVERSAL_3B' | 'MISSING_ORIGINAL_INVOICE' | 'CDNUR_B2CL';
  severity: 'info' | 'warning' | 'danger';
  title: string;
  message: string;
  itemId?: string;
  amount?: number;
}

export interface AnkePersistedCreditDebitNote extends AnkeVoucherRecord {
  voucherNo: string;
  voucherType: AnkeCreditDebitNoteType;
  type: AnkeCreditDebitNoteType;
  noteMode: AnkeNoteEntryMode;
  invoiceMode: 'ITEM_INVOICE' | 'ACCOUNTING_INVOICE';
  documentTitle: 'CREDIT NOTE' | 'DEBIT NOTE';
  taxRegime: AnkeInvoiceTaxRegime;
  taxParitySource: 'ORIGINAL_INVOICE' | 'PLACE_OF_SUPPLY' | 'COMPANY_REGIME';
  seriesId?: string;
  fyKey: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  placeOfSupplyCode: string;
  originalInvoiceId?: string;
  originalInvoiceNo: string;
  originalInvoiceDate: string;
  reasonCode: AnkeGstNoteReasonCode;
  gstr1Table: AnkeGstr1CdnBucket;
  isB2cLargeCdnur: boolean;
  itcReversalTag: string | null;
  gstr3bTable: string | null;
  itcReversalAmount: number;
  tradeLedgerId: string;
  tradeLedgerName: string;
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
  rateWiseSummary: AnkeInvoiceRateSlabSummary[];
  hsnWiseSummary: AnkeInvoiceHsnSummary[];
  entries: AnkePostingEntry[];
  billAllocations: AnkeBillAllocationItem[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
  statutoryAlerts: AnkeCreditDebitNoteAlert[];
  createdAt: string;
  updatedAt: string;
}

export interface AnkeCreditDebitNoteVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  ownerPinOverrideVerified?: boolean;
  companyStateCode?: string;
  f11Override?: Partial<AnkeF11FeatureConfig>;
  enableInventoryColumn?: boolean;
  udfDefinitions?: readonly AnkeCustomUdfDefinition[];
  silentToast?: boolean;
}

export interface SaveCreditDebitNoteResult {
  success: boolean;
  voucher?: AnkePersistedCreditDebitNote;
  calculation?: AnkeCreditDebitNoteCalculation;
  alerts?: AnkeCreditDebitNoteAlert[];
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface OpenCreditOrDebitNoteScreenOptions extends AnkeCreditDebitNoteVaultOptions {
  companyId?: string;
  companyName?: string;
  noteType?: AnkeCreditDebitNoteType;
  voucherId?: string;
  fyKey?: string;
  initialMode?: AnkeNoteEntryMode;
  initialDraft?: Partial<AnkeCreditDebitNoteDraft>;
  referenceTodayIso?: string;
  onSaved?: (voucher: AnkePersistedCreditDebitNote) => void;
  onClose?: () => void;
  onSwitchVoucherType?: (voucherType: AnkeVoucherTypeCode) => void;
}

export interface AnkeCreditOrDebitNoteScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeCreditDebitNoteDraft;
  getCalculation: () => AnkeCreditDebitNoteCalculation;
  toggleNoteMode: () => AnkeNoteEntryMode;
  duplicateCurrent: () => Promise<void>;
  save: () => Promise<SaveCreditDebitNoteResult>;
  focusFirst: () => void;
  destroy: () => void;
}

// ============================================================================
// 2. Helpers, Draft Builders & Global Alt+F5 / Alt+F6 Shortcut Registration
// ============================================================================

let noteLineSeq = 1;

function nextNoteLineUid(): string {
  noteLineSeq += 1;
  return `cdn_ln_${Date.now().toString(36)}_${noteLineSeq}`;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeStateCode(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (/^\d{2}$/.test(raw)) return raw;
  const gstMatch = raw.match(/^(\d{2})[A-Z0-9]{13}$/i);
  if (gstMatch) return gstMatch[1];
  const prefixMatch = raw.match(/^(\d{2})\b/);
  if (prefixMatch) return prefixMatch[1];
  return '';
}

function normalizeGstRate(value: unknown): SalesGstRate {
  const n = Number(value);
  if (ALLOWED_SALES_GST_RATES.includes(n as SalesGstRate)) return n as SalesGstRate;
  return 18;
}

function normalizeStockUnit(value: unknown): StockUnitUqc {
  const s = String(value ?? 'NOS').trim();
  if (s.toLowerCase() === 'none') return 'None';
  const upper = s.toUpperCase();
  if (ALLOWED_STOCK_UNITS.includes(upper as StockUnitUqc)) return upper as StockUnitUqc;
  return 'NOS';
}

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isVoucherFinalized(v: AnkeVoucherRecord): boolean {
  const raw = v as Record<string, unknown>;
  const status = String(raw.status ?? 'active').toLowerCase();
  if (status === 'optional' || status === 'memorandum' || status === 'cancelled') {
    return false;
  }
  const tag = String(raw.voucherStatusTag ?? 'REGULAR').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  if (raw.approvalStatus === 'PENDING_APPROVAL' || raw.approvalStatus === 'REJECTED') {
    return false;
  }
  return true;
}

function hasValidGstinFormat(gstin?: string | null): boolean {
  const cleaned = String(gstin ?? '').trim().toUpperCase();
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(cleaned);
}

/**
 * Registers global keyboard shortcuts:
 * - `Alt+F6` -> Credit Note (`CREDIT_NOTE`)
 * - `Alt+F5` -> Debit Note (`DEBIT_NOTE`)
 * Returns a cleanup callback to detach the listener cleanly.
 */
export function registerCreditDebitNoteShortcuts(
  handlers: {
    onOpenCreditNote?: () => void;
    onOpenDebitNote?: () => void;
    shouldIgnore?: () => boolean;
  },
  target: EventTarget | null = typeof window !== 'undefined' ? window : null
): () => void {
  if (!target) return () => {};

  const onKeyDown = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (handlers.shouldIgnore?.()) return;

    if (e.key === 'F6') {
      e.preventDefault();
      e.stopPropagation();
      handlers.onOpenCreditNote?.();
    } else if (e.key === 'F5') {
      e.preventDefault();
      e.stopPropagation();
      handlers.onOpenDebitNote?.();
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener('keydown', onKeyDown);
  };
}

export function createInitialCreditDebitNoteDraft(
  noteType: AnkeCreditDebitNoteType,
  dateIso: string,
  voucherNo = '',
  opts: {
    noteMode?: AnkeNoteEntryMode;
    placeOfSupplyCode?: string;
    seriesId?: string;
    reasonCode?: AnkeGstNoteReasonCode;
  } = {}
): AnkeCreditDebitNoteDraft {
  return {
    noteType,
    noteMode: opts.noteMode ?? 'ITEM_NOTE',
    voucherNo,
    seriesId: opts.seriesId,
    date: dateIso,
    partyLedgerId: '',
    partyLedgerName: '',
    partyGstin: '',
    placeOfSupplyCode: opts.placeOfSupplyCode || '24',
    originalInvoiceId: '',
    originalInvoiceNo: '',
    originalInvoiceDate: '',
    originalInvoiceTaxRegime: null,
    reasonCode: opts.reasonCode ?? '01-Sales/Purchase Return',
    tradeLedgerId: '',
    tradeLedgerName: '',
    manualRoundOffOverride: null,
    voucherStatusTag: 'REGULAR',
    lines: [createEmptyInvoiceLine(0)],
    billAllocations: [],
    narration: '',
    udfValues: {},
  };
}

export function toggleCreditDebitNoteMode(
  draft: AnkeCreditDebitNoteDraft
): AnkeCreditDebitNoteDraft {
  const nextMode: AnkeNoteEntryMode =
    draft.noteMode === 'ITEM_NOTE' ? 'ACCOUNTING_NOTE' : 'ITEM_NOTE';
  return {
    ...draft,
    noteMode: nextMode,
    lines:
      draft.lines.length > 0
        ? draft.lines.map((ln) => ({
            ...ln,
            enableQuantity: nextMode === 'ITEM_NOTE',
            qty: nextMode === 'ITEM_NOTE' ? (ln.qty > 0 ? ln.qty : 1) : 1,
          }))
        : [createEmptyInvoiceLine(0)],
  };
}

export function duplicateCreditDebitNoteDraft(
  draft: AnkeCreditDebitNoteDraft,
  newVoucherNo: string,
  newDateIso?: string
): AnkeCreditDebitNoteDraft {
  return {
    ...draft,
    id: undefined,
    voucherNo: newVoucherNo,
    date: newDateIso || draft.date,
    lines: draft.lines.map((l) => ({ ...l, id: nextNoteLineUid() })),
    billAllocations: [],
    udfValues: { ...draft.udfValues },
  };
}

// ============================================================================
// 3. Historical Original Invoice Lookup (Rule 71 & Rule 100)
// ============================================================================

/**
 * Extracts eligible finalized Original Invoices from the FY voucher stream:
 * - For `CREDIT_NOTE` (`Alt+F6`): scans finalized `F8_SALES` / `SALES` invoices.
 * - For `DEBIT_NOTE` (`Alt+F5`): scans finalized `F9_PURCHASE` / `PURCHASE` invoices.
 * Optionally filters by `partyLedgerId` when a party is already selected.
 */
export function extractOriginalInvoiceOptions(
  noteType: AnkeCreditDebitNoteType,
  vouchers: readonly AnkeVoucherRecord[],
  partyLedgerId?: string
): AnkeOriginalInvoiceOption[] {
  const targetTypes =
    noteType === 'CREDIT_NOTE'
      ? new Set(['F8_SALES', 'SALES'])
      : new Set(['F9_PURCHASE', 'PURCHASE']);

  const options: AnkeOriginalInvoiceOption[] = [];

  for (const v of vouchers) {
    if (!isVoucherFinalized(v)) continue;
    const raw = v as Record<string, unknown>;
    const vType = String(raw.voucherType || raw.type || '').toUpperCase();
    if (!targetTypes.has(vType)) continue;

    const pid = String(raw.partyLedgerId || '').trim();
    if (partyLedgerId && pid && pid !== partyLedgerId) continue;

    const voucherNo = String(raw.voucherNo || raw.voucherNumber || v.id || '').trim();
    const supplierInvoiceNo = String(raw.supplierInvoiceNo || '').trim();
    const billRefName =
      noteType === 'DEBIT_NOTE' && supplierInvoiceNo ? supplierInvoiceNo : voucherNo;
    const date = String(raw.date || '').trim();

    let taxRegime: AnkeInvoiceTaxRegime = 'EXEMPT_NO_TAX';
    const rawRegime = String(raw.taxRegime || '').toUpperCase();
    if (
      rawRegime === 'GST_INTRA' ||
      rawRegime === 'GST_INTER' ||
      rawRegime === 'GUJARAT_VAT' ||
      rawRegime === 'EXEMPT_NO_TAX'
    ) {
      taxRegime = rawRegime as AnkeInvoiceTaxRegime;
    } else {
      const igst = Number(raw.igstTotal) || 0;
      const cgst = Number(raw.cgstTotal) || 0;
      const vat = Number(raw.vatTotal) || 0;
      if (igst > 0) taxRegime = 'GST_INTER';
      else if (cgst > 0) taxRegime = 'GST_INTRA';
      else if (vat > 0) taxRegime = 'GUJARAT_VAT';
    }

    const rawLines = Array.isArray(raw.lines)
      ? (raw.lines as Record<string, unknown>[])
      : Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[])
      : [];

    const rateSet = new Set<number>();
    const mappedLines: AnkeInvoiceLineItem[] = rawLines.map((ln) => {
      const gRate = normalizeGstRate(ln.gstRate ?? 0);
      if (gRate > 0) rateSet.add(gRate);
      return {
        id: nextNoteLineUid(),
        itemId: String(ln.itemId || ''),
        itemName: String(ln.itemName || ln.description || ''),
        ledgerId: String(ln.ledgerId || ''),
        ledgerName: String(ln.ledgerName || ln.description || ''),
        hsnSac: String(ln.hsnSac || ln.hsn || ''),
        enableQuantity: ln.enableQuantity !== false,
        enableGst: ln.enableGst !== false,
        qty: Math.max(0, roundToPaise(Number(ln.qty) || 1)),
        unit: normalizeStockUnit(ln.unit || 'NOS'),
        rate: Math.max(0, roundToPaise(Number(ln.rate) || 0)),
        discountPct: Math.max(0, roundToPaise(Number(ln.discountPct) || 0)),
        gstRate: gRate,
        vatRate: Math.max(0, roundToPaise(Number(ln.vatRate) || 0)),
      };
    });

    const ratesSorted = Array.from(rateSet).sort((a, b) => a - b);
    const gstRatesLabel =
      taxRegime === 'EXEMPT_NO_TAX'
        ? 'No Tax'
        : taxRegime === 'GUJARAT_VAT'
        ? 'Gujarat VAT'
        : ratesSorted.length > 0
        ? `${taxRegime === 'GST_INTER' ? 'IGST' : 'CGST+SGST'} (${ratesSorted.map((r) => `${r}%`).join(', ')})`
        : taxRegime === 'GST_INTER'
        ? 'IGST'
        : 'CGST+SGST';

    options.push({
      voucherId: v.id,
      voucherNo,
      billRefName,
      date,
      partyLedgerId: pid,
      partyLedgerName: String(raw.partyLedgerName || ''),
      partyGstin: String(raw.partyGstin || ''),
      placeOfSupplyCode: normalizeStateCode(String(raw.placeOfSupplyCode || '')) || '24',
      taxRegime,
      taxableSubtotal: roundToPaise(Number(raw.taxableSubtotal) || 0),
      taxTotal: roundToPaise(Number(raw.taxTotal) || 0),
      totalAmount: roundToPaise(Number(raw.totalAmount) || 0),
      gstRatesLabel,
      lines: mappedLines,
    });
  }

  return options.sort((a, b) => b.date.localeCompare(a.date) || b.voucherNo.localeCompare(a.voucherNo));
}

/**
 * Applies a selected Original Invoice to the active Note draft:
 * - Links `originalInvoiceId`, `originalInvoiceNo`, `originalInvoiceDate`, and `originalInvoiceTaxRegime`.
 * - Auto-populates Party, GSTIN, and Place of Supply if empty or mismatched.
 * - Pre-fills line items when the draft currently only has a single blank row.
 */
export function applyOriginalInvoiceToNoteDraft(
  draft: AnkeCreditDebitNoteDraft,
  orig: AnkeOriginalInvoiceOption
): AnkeCreditDebitNoteDraft {
  const hasOnlyBlankLine =
    draft.lines.length === 0 ||
    (draft.lines.length === 1 &&
      !draft.lines[0].itemName.trim() &&
      !draft.lines[0].ledgerName.trim() &&
      draft.lines[0].rate <= 0);

  return {
    ...draft,
    partyLedgerId: draft.partyLedgerId || orig.partyLedgerId,
    partyLedgerName: draft.partyLedgerName || orig.partyLedgerName,
    partyGstin: draft.partyGstin || orig.partyGstin,
    placeOfSupplyCode: orig.placeOfSupplyCode || draft.placeOfSupplyCode,
    originalInvoiceId: orig.voucherId,
    originalInvoiceNo: orig.billRefName || orig.voucherNo,
    originalInvoiceDate: orig.date,
    originalInvoiceTaxRegime: orig.taxRegime,
    billAllocations: [],
    lines:
      hasOnlyBlankLine && orig.lines.length > 0
        ? orig.lines.map((l) => ({
            ...l,
            id: nextNoteLineUid(),
            enableQuantity: draft.noteMode === 'ITEM_NOTE' && l.enableQuantity,
          }))
        : draft.lines,
  };
}

// ============================================================================
// 4. Tax Parity, CDNR/CDNUR Tagging, ITC Reversal & Auto Round Off Engine
// ============================================================================

export function resolveNoteTaxRegime(params: {
  draft: AnkeCreditDebitNoteDraft;
  companyStateCode: string;
  f11: AnkeF11FeatureConfig;
}): {
  taxRegime: AnkeInvoiceTaxRegime;
  taxParitySource: 'ORIGINAL_INVOICE' | 'PLACE_OF_SUPPLY' | 'COMPANY_REGIME';
  isInterState: boolean;
} {
  const { draft, f11 } = params;
  const compState = normalizeStateCode(params.companyStateCode) || '24';
  const posState =
    normalizeStateCode(draft.placeOfSupplyCode || draft.partyGstin) || compState;
  const isInterState = posState !== compState;

  // Composition / Unregistered companies cannot collect/reverse GST on Credit Notes (Rule 73)
  const isCompOrUnreg =
    f11.gstRegistrationType === 'Composition' || f11.gstRegistrationType === 'Unregistered';
  if (draft.noteType === 'CREDIT_NOTE' && isCompOrUnreg && !f11.enableGujaratVAT) {
    return {
      taxRegime: 'EXEMPT_NO_TAX',
      taxParitySource: 'COMPANY_REGIME',
      isInterState,
    };
  }

  // Rule 51 & Rule 71: Inherit exact CGST+SGST vs IGST parity from linked Original Invoice
  // unless the reason is explicitly `05-Change in POS`.
  if (
    draft.originalInvoiceTaxRegime &&
    draft.reasonCode !== '05-Change in POS'
  ) {
    if (draft.originalInvoiceTaxRegime === 'GST_INTER' && f11.enableGST) {
      return {
        taxRegime: 'GST_INTER',
        taxParitySource: 'ORIGINAL_INVOICE',
        isInterState: true,
      };
    }
    if (draft.originalInvoiceTaxRegime === 'GST_INTRA' && f11.enableGST) {
      return {
        taxRegime: 'GST_INTRA',
        taxParitySource: 'ORIGINAL_INVOICE',
        isInterState: false,
      };
    }
    if (draft.originalInvoiceTaxRegime === 'GUJARAT_VAT' && f11.enableGujaratVAT) {
      return {
        taxRegime: 'GUJARAT_VAT',
        taxParitySource: 'ORIGINAL_INVOICE',
        isInterState: false,
      };
    }
    if (draft.originalInvoiceTaxRegime === 'EXEMPT_NO_TAX') {
      return {
        taxRegime: 'EXEMPT_NO_TAX',
        taxParitySource: 'ORIGINAL_INVOICE',
        isInterState,
      };
    }
  }

  if (f11.enableGST) {
    return {
      taxRegime: isInterState ? 'GST_INTER' : 'GST_INTRA',
      taxParitySource: 'PLACE_OF_SUPPLY',
      isInterState,
    };
  }

  if (f11.enableGujaratVAT) {
    return {
      taxRegime: 'GUJARAT_VAT',
      taxParitySource: 'COMPANY_REGIME',
      isInterState,
    };
  }

  return {
    taxRegime: 'EXEMPT_NO_TAX',
    taxParitySource: 'COMPANY_REGIME',
    isInterState,
  };
}

/**
 * Classifies a Credit/Debit Note for GSTR-1 export (Rule 51):
 * - `CDNR`: Party is GST-registered (valid 15-char GSTIN or `Regular` / `Composition`).
 * - `CDNUR`: Unregistered / Consumer / B2C Large (> ₹2,50,000 inter-state).
 */
export function classifyGstr1CdnBucket(params: {
  partyGstin?: string | null;
  partyLedger?: AnkeLedgerMasterRecord | null;
  grandTotal: number;
  isInterState: boolean;
}): { gstr1Table: AnkeGstr1CdnBucket; isB2cLargeCdnur: boolean } {
  const gstin = String(params.partyGstin || params.partyLedger?.gstin || '').trim();
  const regType = params.partyLedger?.gstRegistrationType;
  const isRegistered =
    hasValidGstinFormat(gstin) ||
    regType === 'Regular' ||
    regType === 'Composition';

  if (isRegistered) {
    return { gstr1Table: 'CDNR', isB2cLargeCdnur: false };
  }

  const isB2cLargeCdnur =
    params.isInterState && params.grandTotal > GSTR1_B2C_LARGE_THRESHOLD;
  return { gstr1Table: 'CDNUR', isB2cLargeCdnur };
}

/**
 * Pure paise-precision Credit/Debit Note calculator (Rules 12, 39, 51, 52, 74).
 */
export function calculateCreditDebitNoteTotals(
  draft: AnkeCreditDebitNoteDraft,
  options: {
    companyStateCode: string;
    f11: AnkeF11FeatureConfig;
    partyLedger?: AnkeLedgerMasterRecord | null;
    enableQuantityColumn?: boolean;
  }
): AnkeCreditDebitNoteCalculation {
  const { taxRegime, taxParitySource, isInterState } = resolveNoteTaxRegime({
    draft,
    companyStateCode: options.companyStateCode,
    f11: options.f11,
  });

  const isAccountingMode = draft.noteMode === 'ACCOUNTING_NOTE';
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
    };
  });

  const taxablePaise = calculatedLines.reduce((s, l) => s + toPaise(l.taxableValue), 0);
  const cgstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.cgstAmount), 0);
  const sgstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.sgstAmount), 0);
  const igstPaise = calculatedLines.reduce((s, l) => s + toPaise(l.igstAmount), 0);
  const vatPaise = calculatedLines.reduce((s, l) => s + toPaise(l.vatAmount), 0);
  const taxPaise = cgstPaise + sgstPaise + igstPaise + vatPaise;
  const rawTotalPaise = taxablePaise + taxPaise;

  // Rule 12: Automatic Round Off strictly within +/- ₹0.50 with manual override
  const roundedPaise = Math.round(rawTotalPaise / 100) * 100;
  const autoRoundOffPaise = roundedPaise - rawTotalPaise;
  const isRoundOffManual =
    draft.manualRoundOffOverride !== null &&
    draft.manualRoundOffOverride !== undefined &&
    Number.isFinite(draft.manualRoundOffOverride);
  const effectiveRoundOffPaise = isRoundOffManual
    ? toPaise(draft.manualRoundOffOverride as number)
    : autoRoundOffPaise;

  const grandTotalPaise = Math.max(0, rawTotalPaise + effectiveRoundOffPaise);
  const grandTotal = roundToPaise(grandTotalPaise / 100);
  const taxTotal = roundToPaise(taxPaise / 100);

  // Rule 51: CDNR vs CDNUR GSTR-1 classification
  const { gstr1Table, isB2cLargeCdnur } = classifyGstr1CdnBucket({
    partyGstin: draft.partyGstin,
    partyLedger: options.partyLedger,
    grandTotal,
    isInterState,
  });

  // Rule 52: Purchase Return (Debit Note) ITC Reversal for GSTR-3B Table 4(B)(2)
  const hasDebitItcReversal =
    draft.noteType === 'DEBIT_NOTE' &&
    (taxRegime === 'GST_INTRA' || taxRegime === 'GST_INTER') &&
    taxTotal > 0;

  // Rate-Wise & HSN-Wise Summaries (Rule 74)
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
    noteType: draft.noteType,
    noteMode: draft.noteMode,
    taxRegime,
    taxParitySource,
    isInterState,
    documentTitle: draft.noteType === 'CREDIT_NOTE' ? 'CREDIT NOTE' : 'DEBIT NOTE',
    gstr1Table,
    isB2cLargeCdnur,
    itcReversalTag: hasDebitItcReversal ? ITC_REVERSAL_PURCHASE_RETURN_TAG : null,
    gstr3bTable: hasDebitItcReversal ? GSTR3B_ITC_REVERSAL_TABLE : null,
    itcReversalAmount: hasDebitItcReversal ? taxTotal : 0,
    lines: calculatedLines,
    taxableSubtotal: roundToPaise(taxablePaise / 100),
    cgstTotal: roundToPaise(cgstPaise / 100),
    sgstTotal: roundToPaise(sgstPaise / 100),
    igstTotal: roundToPaise(igstPaise / 100),
    vatTotal: roundToPaise(vatPaise / 100),
    taxTotal,
    rawTotal: roundToPaise(rawTotalPaise / 100),
    autoRoundOff: roundToPaise(autoRoundOffPaise / 100),
    roundOff: roundToPaise(effectiveRoundOffPaise / 100),
    isRoundOffManual,
    grandTotal,
    rateWiseSummary: Array.from(rateMap.values()).sort((a, b) => a.ratePct - b.ratePct),
    hsnWiseSummary: Array.from(hsnMap.values()).sort((a, b) => a.hsnSac.localeCompare(b.hsnSac)),
  };
}

export function evaluateCreditDebitNoteAlerts(params: {
  draft: AnkeCreditDebitNoteDraft;
  calc: AnkeCreditDebitNoteCalculation;
  f11: AnkeF11FeatureConfig;
  stockBalances: Map<string, number>;
}): AnkeCreditDebitNoteAlert[] {
  const { draft, calc, f11, stockBalances } = params;
  const alerts: AnkeCreditDebitNoteAlert[] = [];

  // 1. Original Invoice reference advisory when GST is enabled
  if (f11.enableGST && (!draft.originalInvoiceNo.trim() || !draft.originalInvoiceDate.trim())) {
    alerts.push({
      code: 'MISSING_ORIGINAL_INVOICE',
      severity: 'warning',
      title: 'Original Invoice Link Required',
      message:
        'Link an Original Invoice No. & Date for GSTR-1 CDNR/CDNUR filing and automatic tax parity.',
    });
  }

  // 2. Purchase Return ITC Reversal notice for GSTR-3B Table 4(B)(2)
  if (calc.itcReversalTag && calc.itcReversalAmount > 0) {
    alerts.push({
      code: 'ITC_REVERSAL_3B',
      severity: 'info',
      title: `${calc.itcReversalTag} (GSTR-3B Table ${calc.gstr3bTable})`,
      message: `Input GST of ₹${formatInrAmount(calc.itcReversalAmount)} will be reversed in GSTR-3B Table 4(B)(2) as Purchase Return ITC Reversal.`,
      amount: calc.itcReversalAmount,
    });
  }

  // 3. B2C Large CDNUR threshold notice
  if (calc.isB2cLargeCdnur) {
    alerts.push({
      code: 'CDNUR_B2CL',
      severity: 'info',
      title: 'GSTR-1 CDNUR (B2C Large > ₹2,50,000)',
      message: `Inter-state unregistered note of ₹${formatInrAmount(calc.grandTotal)} qualifies for GSTR-1 CDNUR reporting.`,
      amount: calc.grandTotal,
    });
  }

  // 4. Negative Stock Warning on Alt+F5 Debit Note in Item Note Mode (Purchase Return = Stock Out)
  if (draft.noteType === 'DEBIT_NOTE' && draft.noteMode === 'ITEM_NOTE') {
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
          message: `Purchase return qty for "${req.name}" (${req.qty} ${req.unit}) exceeds available stock (${available} ${req.unit}) by ${shortage} ${req.unit}.`,
          itemId,
          amount: shortage,
        });
      }
    }
  }

  return alerts;
}

// ============================================================================
// 5. System Statutory Ledgers & Double-Entry Posting Builder (Rules 4, 39, 52)
// ============================================================================

async function ensureNoteSystemLedger(
  companyId: string,
  ledgers: AnkeLedgerMasterRecord[],
  spec: {
    name: string;
    groupId: string;
    openingType: AnkeEntrySide;
    taxDutyType?: 'CGST' | 'SGST' | 'IGST' | 'VAT';
  },
  options: AnkeCreditDebitNoteVaultOptions
): Promise<AnkeLedgerMasterRecord> {
  const existing = ledgers.find(
    (l) => normalizeNameKey(l.name) === normalizeNameKey(spec.name)
  );
  if (existing) return existing;

  const mappedTaxType = spec.taxDutyType ? 'GST' : undefined;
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

export interface NoteDoubleEntryLedgerRefs {
  partyLedgerId: string;
  partyLedgerName: string;
  tradeLedgerId: string;
  tradeLedgerName: string;
  cgstLedger: { id: string; name: string };
  sgstLedger: { id: string; name: string };
  igstLedger: { id: string; name: string };
  vatLedger: { id: string; name: string };
  roundOffLedger: { id: string; name: string };
}

/**
 * Builds exact `Total Dr === Total Cr` double-entry postings (`₹0.01` precision):
 * - `CREDIT_NOTE` (`Alt+F6`): Party `Cr` (reduces Debtor Receivable), Sales Return `Dr`, Output GST `Dr`.
 * - `DEBIT_NOTE` (`Alt+F5`): Party `Dr` (reduces Creditor Payable), Purchase Return `Cr`, Input GST Reversal `Cr`.
 */
export function buildCreditDebitNoteDoubleEntryPostings(
  draft: AnkeCreditDebitNoteDraft,
  calc: AnkeCreditDebitNoteCalculation,
  refs: NoteDoubleEntryLedgerRefs,
  partyBillAllocations: readonly AnkeBillAllocationItem[] = []
): AnkePostingEntry[] {
  const entries: AnkePostingEntry[] = [];
  const isCreditNote = draft.noteType === 'CREDIT_NOTE';

  // 1. Party Ledger (Credit Note = Cr Customer Receivable; Debit Note = Dr Supplier Payable)
  if (calc.grandTotal > 0) {
    entries.push({
      ledgerId: refs.partyLedgerId,
      ledgerName: refs.partyLedgerName,
      side: isCreditNote ? 'Cr' : 'Dr',
      amount: roundToPaise(calc.grandTotal),
      ...(partyBillAllocations.length > 0
        ? { billAllocations: partyBillAllocations.map((b) => ({ ...b })) }
        : {}),
    });
  }

  // 2. Trade / Return / Rate-Difference Ledger (Credit Note = Dr; Debit Note = Cr)
  if (draft.noteMode === 'ACCOUNTING_NOTE') {
    const grouped = new Map<string, { id: string; name: string; paise: number }>();
    for (const ln of calc.lines) {
      const p = toPaise(ln.taxableValue);
      if (p <= 0) continue;
      const lid = ln.ledgerId || refs.tradeLedgerId;
      const lname = ln.ledgerName || ln.description || refs.tradeLedgerName;
      const prev = grouped.get(lid);
      if (prev) prev.paise += p;
      else grouped.set(lid, { id: lid, name: lname, paise: p });
    }
    for (const item of grouped.values()) {
      entries.push({
        ledgerId: item.id,
        ledgerName: item.name,
        side: isCreditNote ? 'Dr' : 'Cr',
        amount: roundToPaise(item.paise / 100),
      });
    }
  } else if (calc.taxableSubtotal > 0) {
    entries.push({
      ledgerId: refs.tradeLedgerId,
      ledgerName: refs.tradeLedgerName,
      side: isCreditNote ? 'Dr' : 'Cr',
      amount: roundToPaise(calc.taxableSubtotal),
    });
  }

  // 3. Tax Reversal Ledgers (Credit Note = Output GST Dr; Debit Note = Input GST Reversal Cr)
  const taxSide: AnkeEntrySide = isCreditNote ? 'Dr' : 'Cr';
  if (calc.cgstTotal > 0) {
    entries.push({
      ledgerId: refs.cgstLedger.id,
      ledgerName: refs.cgstLedger.name,
      side: taxSide,
      amount: roundToPaise(calc.cgstTotal),
    });
  }
  if (calc.sgstTotal > 0) {
    entries.push({
      ledgerId: refs.sgstLedger.id,
      ledgerName: refs.sgstLedger.name,
      side: taxSide,
      amount: roundToPaise(calc.sgstTotal),
    });
  }
  if (calc.igstTotal > 0) {
    entries.push({
      ledgerId: refs.igstLedger.id,
      ledgerName: refs.igstLedger.name,
      side: taxSide,
      amount: roundToPaise(calc.igstTotal),
    });
  }
  if (calc.vatTotal > 0) {
    entries.push({
      ledgerId: refs.vatLedger.id,
      ledgerName: refs.vatLedger.name,
      side: taxSide,
      amount: roundToPaise(calc.vatTotal),
    });
  }

  // 4. Auto Round Off (+/- ₹0.50 — Rule 12)
  const roundOffPaise = toPaise(calc.roundOff);
  if (Math.abs(roundOffPaise) >= 1) {
    // Credit Note: Party is Cr; +roundOff increases Cr, so Round Off is Dr; -roundOff is Cr
    // Debit Note: Party is Dr; +roundOff increases Dr, so Round Off is Cr; -roundOff is Dr
    const roundSide: AnkeEntrySide = isCreditNote
      ? roundOffPaise > 0
        ? 'Dr'
        : 'Cr'
      : roundOffPaise > 0
      ? 'Cr'
      : 'Dr';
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
// 6. Auto `Agst Ref` Bill-by-Bill Builder & End-to-End Persistence
// ============================================================================

/**
 * Builds default `Agst Ref` bill allocation against the linked Original Invoice (Rule 10).
 * If the note amount exceeds the open pending balance on the Original Invoice, caps `Agst Ref`
 * to the pending balance and allocates the excess cleanly to `On Account` (or `New Ref` when no
 * linked pending bill exists).
 */
export function buildDefaultAgstRefAllocations(params: {
  noteAmount: number;
  partySide: AnkeEntrySide;
  originalInvoiceNo: string;
  originalInvoiceDate: string;
  noteVoucherNo: string;
  noteDate: string;
  creditDays: number;
  pendingBills: ReturnType<typeof computePartyPendingBillsFromData>;
}): AnkeBillAllocationItem[] {
  const totalPaise = toPaise(params.noteAmount);
  if (totalPaise <= 0) return [];

  const origRef = params.originalInvoiceNo.trim();
  const matchedPending = origRef
    ? params.pendingBills.find(
        (b) => b.refName.trim().toLowerCase() === origRef.toLowerCase() && b.pendingAmount > 0
      )
    : undefined;

  if (matchedPending) {
    const pendingPaise = toPaise(matchedPending.pendingAmount);
    const settlePaise = Math.min(totalPaise, pendingPaise);
    const excessPaise = totalPaise - settlePaise;

    const allocs: AnkeBillAllocationItem[] = [
      {
        refType: 'Agst Ref',
        refName: matchedPending.refName,
        billDate: matchedPending.billDate,
        dueDate: matchedPending.dueDate,
        creditDays: params.creditDays || 0,
        amount: roundToPaise(settlePaise / 100),
        side: params.partySide,
      },
    ];

    if (excessPaise > 0) {
      allocs.push({
        refType: 'On Account',
        refName: params.noteVoucherNo || 'ON-ACCOUNT',
        billDate: params.noteDate,
        dueDate: params.noteDate,
        creditDays: 0,
        amount: roundToPaise(excessPaise / 100),
        side: params.partySide,
      });
    }
    return allocs;
  }

  // Linked original invoice ref typed manually (not yet in FY pending list) -> still Agst Ref
  if (origRef) {
    const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(params.originalInvoiceDate)
      ? params.originalInvoiceDate
      : params.noteDate;
    return [
      {
        refType: 'Agst Ref',
        refName: origRef,
        billDate: baseDate,
        dueDate: calculateDueDateFromCreditDays(baseDate, params.creditDays || 0),
        creditDays: params.creditDays || 0,
        amount: roundToPaise(totalPaise / 100),
        side: params.partySide,
      },
    ];
  }

  return [
    {
      refType: 'New Ref',
      refName: params.noteVoucherNo || 'NOTE-REF',
      billDate: params.noteDate,
      dueDate: calculateDueDateFromCreditDays(params.noteDate, params.creditDays || 0),
      creditDays: params.creditDays || 0,
      amount: roundToPaise(totalPaise / 100),
      side: params.partySide,
    },
  ];
}

export async function saveCreditOrDebitNote(
  companyId: string,
  draft: AnkeCreditDebitNoteDraft,
  options: AnkeCreditDebitNoteVaultOptions = {}
): Promise<SaveCreditDebitNoteResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const isAlteration = Boolean(draft.id);
  const isCreditNote = draft.noteType === 'CREDIT_NOTE';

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
      error: permResult.reason || 'Insufficient role permission for note entry.',
    };
  }

  // 2. Date & GST/ITR Lock Date Guard (Rule 32)
  const isoDate = String(draft.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { success: false, error: 'Enter a valid note date (YYYY-MM-DD).' };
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

  // 3. Load Company F11, Chart of Accounts, Ledgers, Stock Items, FY Vouchers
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

  // 4. Validate Party, Original Invoice Parity & Lines
  const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId);
  if (!partyLedger) {
    return { success: false, error: 'Select a valid Party A/c ledger before saving.' };
  }

  // If originalInvoiceId or originalInvoiceNo matches an existing FY invoice, auto-sync taxRegime parity
  let resolvedDraft: AnkeCreditDebitNoteDraft = { ...draft };
  if (!resolvedDraft.originalInvoiceTaxRegime && (draft.originalInvoiceId || draft.originalInvoiceNo.trim())) {
    const origOptions = extractOriginalInvoiceOptions(
      draft.noteType,
      existingVouchers,
      partyLedger.id
    );
    const matchedOrig = origOptions.find(
      (o) =>
        (draft.originalInvoiceId && o.voucherId === draft.originalInvoiceId) ||
        (draft.originalInvoiceNo.trim() &&
          (o.billRefName.toLowerCase() === draft.originalInvoiceNo.trim().toLowerCase() ||
            o.voucherNo.toLowerCase() === draft.originalInvoiceNo.trim().toLowerCase()))
    );
    if (matchedOrig) {
      resolvedDraft = {
        ...resolvedDraft,
        originalInvoiceId: matchedOrig.voucherId,
        originalInvoiceNo: matchedOrig.billRefName || matchedOrig.voucherNo,
        originalInvoiceDate: resolvedDraft.originalInvoiceDate || matchedOrig.date,
        originalInvoiceTaxRegime: matchedOrig.taxRegime,
      };
    }
  }

  const nonEmptyLines = resolvedDraft.lines.filter(
    (l) =>
      String(l.itemName || l.ledgerName || '').trim() !== '' &&
      (Number(l.rate) || 0) > 0 &&
      (resolvedDraft.noteMode === 'ACCOUNTING_NOTE' || !l.enableQuantity || (Number(l.qty) || 0) > 0)
  );
  if (nonEmptyLines.length === 0) {
    return {
      success: false,
      error: 'Add at least one valid return item or rate-difference ledger line with a positive value.',
    };
  }

  const companyStateCode = resolveCompanyStateCode(options.companyStateCode, f11.primaryGstin);
  const workingDraft: AnkeCreditDebitNoteDraft = {
    ...resolvedDraft,
    lines: nonEmptyLines,
  };
  const calc = calculateCreditDebitNoteTotals(workingDraft, {
    companyStateCode,
    f11,
    partyLedger,
    enableQuantityColumn: options.enableInventoryColumn,
  });

  if (calc.grandTotal <= 0) {
    return { success: false, error: 'Note total must be greater than ₹0.00.' };
  }

  // 5. UDF Validation (Rule 61 — SALES for Credit Note, PURCHASE for Debit Note)
  const udfTarget = isCreditNote ? 'SALES' : 'PURCHASE';
  const udfDefs =
    options.udfDefinitions ??
    (await loadCompanyUdfDefinitions(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }));
  const targetUdfDefs = udfDefs.filter((d) => d.targetEntity === udfTarget);
  const udfValidation = validateUdfFieldValues(targetUdfDefs, workingDraft.udfValues);
  if (!udfValidation.valid) {
    const udfErrors = Object.values(udfValidation.errors);
    return {
      success: false,
      error: udfErrors[0] || 'Required custom fields are missing.',
      errors: udfErrors,
    };
  }

  // 6. Voucher Numbering (`CREDIT_NOTE` / `DEBIT_NOTE` — Rule 28)
  let voucherNo = String(workingDraft.voucherNo || '').trim();
  if (!isAlteration) {
    if (!voucherNo) {
      const gen = await generateNextVoucherNumber(safeId, workingDraft.noteType, isoDate, {
        seriesId: workingDraft.seriesId,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      voucherNo = gen.voucherNumber;
    }
  } else if (!voucherNo) {
    const prev = existingVouchers.find((v) => v.id === workingDraft.id) as
      | Record<string, unknown>
      | undefined;
    voucherNo = String(prev?.voucherNo || prev?.voucherNumber || '');
  }

  // 7. Auto `Agst Ref` Bill-by-Bill Settlement (Rule 10)
  const partySide: AnkeEntrySide = isCreditNote ? 'Cr' : 'Dr';
  let billAllocations: AnkeBillAllocationItem[] = Array.isArray(workingDraft.billAllocations)
    ? workingDraft.billAllocations.map((b) => ({ ...b }))
    : [];

  const billWiseActive =
    f11.enableBillWiseDetails && Boolean(partyLedger.maintainBillByBill);
  if (billWiseActive) {
    const pendingBills = computePartyPendingBillsFromData({
      ledgerId: partyLedger.id,
      ledger: partyLedger,
      openingBillReferences: existingOpeningBillRefs,
      vouchers: existingVouchers,
      asOfIsoDate: isoDate,
      excludeVoucherId: workingDraft.id,
    });

    if (billAllocations.length === 0 && calc.grandTotal > 0) {
      billAllocations = buildDefaultAgstRefAllocations({
        noteAmount: calc.grandTotal,
        partySide,
        originalInvoiceNo: workingDraft.originalInvoiceNo,
        originalInvoiceDate: workingDraft.originalInvoiceDate,
        noteVoucherNo: voucherNo,
        noteDate: isoDate,
        creditDays: partyLedger.creditPeriodDays || 0,
        pendingBills,
      });
    }

    const partyBal = computeLivePartyBalance(partyLedger, existingVouchers, workingDraft.id);
    const bbCheck = validateBillAllocations(calc.grandTotal, billAllocations, {
      ledger: partyLedger,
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
      };
    }
  }

  // 8. Ensure Trade Return & Tax Reversal Ledgers Exist in masters.anke
  let tradeLedger = ledgers.find((l) => l.id === workingDraft.tradeLedgerId);
  if (!tradeLedger) {
    tradeLedger = await ensureNoteSystemLedger(
      safeId,
      ledgers,
      isCreditNote
        ? { name: 'Sales Return', groupId: 'GRP_SALES_ACCOUNTS', openingType: 'Dr' }
        : { name: 'Purchase Return', groupId: 'GRP_PURCHASE_ACCOUNTS', openingType: 'Cr' },
      options
    );
  }

  const cgstLedger = await ensureNoteSystemLedger(
    safeId,
    ledgers,
    {
      name: isCreditNote ? 'Output CGST' : 'Input CGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isCreditNote ? 'Cr' : 'Dr',
      taxDutyType: 'CGST',
    },
    options
  );
  const sgstLedger = await ensureNoteSystemLedger(
    safeId,
    ledgers,
    {
      name: isCreditNote ? 'Output SGST' : 'Input SGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isCreditNote ? 'Cr' : 'Dr',
      taxDutyType: 'SGST',
    },
    options
  );
  const igstLedger = await ensureNoteSystemLedger(
    safeId,
    ledgers,
    {
      name: isCreditNote ? 'Output IGST' : 'Input IGST',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isCreditNote ? 'Cr' : 'Dr',
      taxDutyType: 'IGST',
    },
    options
  );
  const vatLedger = await ensureNoteSystemLedger(
    safeId,
    ledgers,
    {
      name: isCreditNote ? 'Output Gujarat VAT' : 'Input Gujarat VAT',
      groupId: 'GRP_DUTIES_TAXES',
      openingType: isCreditNote ? 'Cr' : 'Dr',
      taxDutyType: 'VAT',
    },
    options
  );
  const roundOffLedger = await ensureNoteSystemLedger(
    safeId,
    ledgers,
    {
      name: 'Round Off',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingType: 'Dr',
    },
    options
  );

  // 9. Build & Validate Double-Entry Postings (Rules 4 & 39)
  const entries = buildCreditDebitNoteDoubleEntryPostings(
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

  // 10. Statutory & Negative Stock Alerts (Rules 14, 51, 52, 71)
  const stockBalances = computeLiveStockBalances(stockItems, existingVouchers, {
    excludeVoucherId: workingDraft.id,
  });
  const alerts = evaluateCreditDebitNoteAlerts({
    draft: workingDraft,
    calc,
    f11,
    stockBalances,
  });

  if (!options.silentToast) {
    for (const alert of alerts) {
      if (alert.code === 'NEGATIVE_STOCK') {
        showToast(alert.message, 'error', 2000);
      }
    }
  }

  // 11. Maker-Checker Status (Rule 62)
  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: f11.enableMakerChecker,
  });

  const nowIso = new Date().toISOString();
  const prevVoucher = isAlteration
    ? (existingVouchers.find((v) => v.id === workingDraft.id) as
        | AnkePersistedCreditDebitNote
        | undefined)
    : undefined;

  const voucherId =
    workingDraft.id ||
    `VCH_${isCreditNote ? 'CN' : 'DN'}_${Date.now().toString(36).toUpperCase()}_${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;

  const statusLower: 'active' | 'optional' | 'memorandum' =
    workingDraft.voucherStatusTag === 'OPTIONAL'
      ? 'optional'
      : workingDraft.voucherStatusTag === 'MEMORANDUM'
      ? 'memorandum'
      : 'active';

  const persisted: AnkePersistedCreditDebitNote = {
    id: voucherId,
    voucherNo,
    voucherType: workingDraft.noteType,
    type: workingDraft.noteType,
    noteMode: workingDraft.noteMode,
    invoiceMode: workingDraft.noteMode === 'ITEM_NOTE' ? 'ITEM_INVOICE' : 'ACCOUNTING_INVOICE',
    documentTitle: calc.documentTitle,
    taxRegime: calc.taxRegime,
    taxParitySource: calc.taxParitySource,
    seriesId: workingDraft.seriesId,
    date: isoDate,
    fyKey,
    partyLedgerId: partyLedger.id,
    partyLedgerName: partyLedger.name,
    partyGstin: (workingDraft.partyGstin || partyLedger.gstin || '').trim(),
    placeOfSupplyCode:
      normalizeStateCode(workingDraft.placeOfSupplyCode || partyLedger.stateCode) ||
      companyStateCode,
    originalInvoiceId: workingDraft.originalInvoiceId || undefined,
    originalInvoiceNo: workingDraft.originalInvoiceNo.trim(),
    originalInvoiceDate: workingDraft.originalInvoiceDate.trim(),
    reasonCode: workingDraft.reasonCode,
    gstr1Table: calc.gstr1Table,
    isB2cLargeCdnur: calc.isB2cLargeCdnur,
    itcReversalTag: calc.itcReversalTag,
    gstr3bTable: calc.gstr3bTable,
    itcReversalAmount: calc.itcReversalAmount,
    tradeLedgerId: tradeLedger.id,
    tradeLedgerName: tradeLedger.name,
    voucherStatusTag: workingDraft.voucherStatusTag,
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
    rateWiseSummary: calc.rateWiseSummary,
    hsnWiseSummary: calc.hsnWiseSummary,
    entries,
    billAllocations,
    narration: workingDraft.narration.trim(),
    udfValues: { ...workingDraft.udfValues },
    statutoryAlerts: alerts,
    createdAt: prevVoucher?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  // 12. Commit Numbering Sequence & Save AES-256 Encrypted vouchers_YYYY_YY.anke (Rule 67)
  if (!isAlteration) {
    await commitVoucherNumber(safeId, workingDraft.noteType, isoDate, {
      seriesId: workingDraft.seriesId,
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
      vouchers: nextVouchers.filter(isVoucherFinalized),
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
        entityType: workingDraft.noteType,
        entityId: voucherId,
        summary: `${isAlteration ? 'Altered' : 'Created'} ${calc.documentTitle} ${voucherNo} (${workingDraft.reasonCode}) for ${partyLedger.name} (₹${formatInrAmount(calc.grandTotal)})`,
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
    calculation: calc,
    alerts,
  };
}

// ============================================================================
// 7. Pure 60-30-10 Matte Ivory HTML Renderer (Rules 1, 2, 8, 51, 52, 91, 99)
// ============================================================================

export interface RenderCreditDebitNoteHtmlContext {
  draft: AnkeCreditDebitNoteDraft;
  calc: AnkeCreditDebitNoteCalculation;
  f11: AnkeF11FeatureConfig;
  prefs: AnkeWorkspacePreferences;
  companyStateCode: string;
  partyLedger: AnkeLedgerMasterRecord | null;
  partyBalance: AnkePartyLiveBalance;
  stockBalances: Map<string, number>;
  lastRateByRow: Map<number, AnkeLastRateLookupResult | null>;
  alerts: readonly AnkeCreditDebitNoteAlert[];
  activeRowIndex: number;
  enableQuantityColumn: boolean;
  isAlteration: boolean;
  hasActiveUdfs?: boolean;
}

export function renderCreditOrDebitNoteHtml(ctx: RenderCreditDebitNoteHtmlContext): string {
  const {
    draft,
    calc,
    f11,
    prefs,
    partyLedger,
    partyBalance,
    stockBalances,
    alerts,
    activeRowIndex,
    enableQuantityColumn,
    isAlteration,
    hasActiveUdfs = false,
  } = ctx;

  const isCreditNote = draft.noteType === 'CREDIT_NOTE';
  const isItemMode = draft.noteMode === 'ITEM_NOTE';
  const showGstCols = f11.enableGST && calc.taxRegime !== 'EXEMPT_NO_TAX';
  const showVatCol = !f11.enableGST && f11.enableGujaratVAT;
  const showQtyCols = isItemMode && enableQuantityColumn;
  const showDiscCol = Boolean(prefs.showLineDiscountPct);
  const showCurBal = prefs.showPartyLiveBalance !== false;

  const stateOptionsHtml = INDIAN_GST_STATES.map((st) => {
    const selected = st.code === draft.placeOfSupplyCode ? 'selected' : '';
    return `<option value="${escapeAnkeHtml(st.code)}" ${selected}>${escapeAnkeHtml(st.code)} - ${escapeAnkeHtml(st.name)}</option>`;
  }).join('');

  const reasonOptionsHtml = ANKE_GST_NOTE_REASON_CODES.map((rc) => {
    const selected = rc === draft.reasonCode ? 'selected' : '';
    return `<option value="${escapeAnkeHtml(rc)}" ${selected}>${escapeAnkeHtml(rc)}</option>`;
  }).join('');

  const statusTagOptionsHtml = (['REGULAR', 'OPTIONAL', 'MEMORANDUM'] as AnkeInvoiceLifecycleTag[])
    .map((tag) => {
      const selected = tag === draft.voucherStatusTag ? 'selected' : '';
      const label =
        tag === 'REGULAR'
          ? 'Regular (Books)'
          : tag === 'OPTIONAL'
          ? 'Optional (Non-Accounting)'
          : 'Memorandum';
      return `<option value="${tag}" ${selected}>${label}</option>`;
    })
    .join('');

  const rowsHtml = draft.lines
    .map((ln, idx) => {
      const calcLine = calc.lines[idx];
      const isRowActive = idx === activeRowIndex;
      const liveStock = ln.itemId ? stockBalances.get(ln.itemId) ?? 0 : null;
      const isShortStock =
        !isCreditNote && isItemMode && liveStock !== null && ln.enableQuantity && ln.qty > liveStock;

      const unitOptionsHtml = ALLOWED_STOCK_UNITS.map((u) => {
        const sel = u === ln.unit ? 'selected' : '';
        return `<option value="${u}" ${sel}>${u}</option>`;
      }).join('');

      const gstRateOptionsHtml = ALLOWED_SALES_GST_RATES.map((r) => {
        const sel = r === ln.gstRate ? 'selected' : '';
        return `<option value="${r}" ${sel}>${r}%</option>`;
      }).join('');

      return `
        <tr class="anke-inv-row ${isRowActive ? 'is-active' : ''}" data-cdn-row="${idx}">
          <td class="anke-inv-col-sl">${idx + 1}</td>
          <td class="anke-inv-col-item">
            <input
              type="text"
              class="anke-input anke-inv-cell-input"
              value="${escapeAnkeHtml(isItemMode ? ln.itemName : ln.ledgerName)}"
              placeholder="${isItemMode ? 'Select Stock Item' : 'Select Return / Rate-Diff Ledger'}"
              data-cdn-lookup="${isItemMode ? 'ITEM' : 'SERVICE_LEDGER'}"
              data-anke-lookup="1"
              data-cdn-row-idx="${idx}"
              data-anke-nav="1"
              autocomplete="off"
            />
            ${
              isItemMode && liveStock !== null
                ? `<div class="anke-inv-cell-hint ${isShortStock ? 'is-danger' : ''}">Stock: ${escapeAnkeHtml(String(liveStock))} ${escapeAnkeHtml(ln.unit)} · ${isCreditNote ? 'Return In (+)' : 'Return Out (-)'}</div>`
                : ''
            }
          </td>
          ${
            showGstCols
              ? `
                <td class="anke-inv-col-hsn">
                  <input
                    type="text"
                    class="anke-input anke-inv-cell-input anke-mono"
                    value="${escapeAnkeHtml(ln.hsnSac)}"
                    placeholder="${isItemMode ? 'HSN' : 'SAC'}"
                    data-cdn-field="hsnSac"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  />
                </td>
              `
              : ''
          }
          ${
            showQtyCols
              ? `
                <td class="anke-inv-col-qty">
                  <input
                    type="text"
                    class="anke-input anke-inv-cell-input anke-num"
                    value="${escapeAnkeHtml(String(ln.qty || ''))}"
                    placeholder="Qty"
                    data-cdn-field="qty"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  />
                </td>
                <td class="anke-inv-col-unit">
                  <select
                    class="anke-select anke-inv-cell-input"
                    data-cdn-field="unit"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  >
                    ${unitOptionsHtml}
                  </select>
                </td>
              `
              : ''
          }
          <td class="anke-inv-col-rate">
            <input
              type="text"
              class="anke-input anke-inv-cell-input anke-num"
              value="${escapeAnkeHtml(ln.rate ? String(ln.rate) : '')}"
              placeholder="${isItemMode ? '0.00' : 'Amount / Diff'}"
              data-cdn-field="rate"
              data-cdn-row-idx="${idx}"
              data-anke-nav="1"
            />
          </td>
          ${
            showDiscCol
              ? `
                <td class="anke-inv-col-disc">
                  <input
                    type="text"
                    class="anke-input anke-inv-cell-input anke-num"
                    value="${escapeAnkeHtml(ln.discountPct ? String(ln.discountPct) : '')}"
                    placeholder="0%"
                    data-cdn-field="discountPct"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  />
                </td>
              `
              : ''
          }
          ${
            showGstCols
              ? `
                <td class="anke-inv-col-gst">
                  <select
                    class="anke-select anke-inv-cell-input anke-num"
                    data-cdn-field="gstRate"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  >
                    ${gstRateOptionsHtml}
                  </select>
                </td>
              `
              : ''
          }
          ${
            showVatCol
              ? `
                <td class="anke-inv-col-gst">
                  <input
                    type="text"
                    class="anke-input anke-inv-cell-input anke-num"
                    value="${escapeAnkeHtml(String(ln.vatRate || 0))}"
                    data-cdn-field="vatRate"
                    data-cdn-row-idx="${idx}"
                    data-anke-nav="1"
                  />
                </td>
              `
              : ''
          }
          <td class="anke-inv-col-amt anke-num">${escapeAnkeHtml(formatInrAmount(calcLine?.taxableValue ?? 0))}</td>
          <td class="anke-inv-col-act">
            <button
              type="button"
              class="anke-inv-row-del"
              title="Remove row"
              data-cdn-remove-row="${idx}"
            >×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  const alertsHtml =
    alerts.length > 0
      ? `
        <div class="anke-inv-alerts-stack" data-cdn-alerts="1">
          ${alerts
            .map(
              (a) => `
                <div class="anke-inv-alert is-${escapeAnkeHtml(a.severity)}" data-cdn-alert-code="${escapeAnkeHtml(a.code)}">
                  <strong class="anke-inv-alert-title">${escapeAnkeHtml(a.title)}:</strong>
                  <span>${escapeAnkeHtml(a.message)}</span>
                </div>
              `
            )
            .join('')}
        </div>
      `
      : '';

  const taxRowsHtml =
    calc.taxRegime === 'GST_INTRA'
      ? `
        <div class="anke-inv-sum-row">
          <span>${isCreditNote ? 'Output CGST Reversal' : 'Input CGST Reversal (ITC 4(B)(2))'}</span>
          <span class="anke-num">₹${escapeAnkeHtml(formatInrAmount(calc.cgstTotal))}</span>
        </div>
        <div class="anke-inv-sum-row">
          <span>${isCreditNote ? 'Output SGST Reversal' : 'Input SGST Reversal (ITC 4(B)(2))'}</span>
          <span class="anke-num">₹${escapeAnkeHtml(formatInrAmount(calc.sgstTotal))}</span>
        </div>
      `
      : calc.taxRegime === 'GST_INTER'
      ? `
        <div class="anke-inv-sum-row">
          <span>${isCreditNote ? 'Output IGST Reversal' : 'Input IGST Reversal (ITC 4(B)(2))'}</span>
          <span class="anke-num">₹${escapeAnkeHtml(formatInrAmount(calc.igstTotal))}</span>
        </div>
      `
      : calc.taxRegime === 'GUJARAT_VAT'
      ? `
        <div class="anke-inv-sum-row">
          <span>${isCreditNote ? 'Output Gujarat VAT Reversal' : 'Input Gujarat VAT Reversal'}</span>
          <span class="anke-num">₹${escapeAnkeHtml(formatInrAmount(calc.vatTotal))}</span>
        </div>
      `
      : `
        <div class="anke-inv-sum-row is-muted">
          <span>GST / Tax</span>
          <span class="anke-num">₹0.00 (Non-GST)</span>
        </div>
      `;

  const taxRegimeLabel =
    calc.taxRegime === 'GST_INTRA'
      ? 'Intra-State CGST + SGST'
      : calc.taxRegime === 'GST_INTER'
      ? 'Inter-State IGST'
      : calc.taxRegime === 'GUJARAT_VAT'
      ? 'Gujarat VAT'
      : 'Non-GST';

  const billAllocSummaryText =
    draft.billAllocations.length > 0
      ? draft.billAllocations
          .map((b) => `${b.refType}: ${b.refName} (₹${formatInrAmount(b.amount)})`)
          .join(' · ')
      : draft.originalInvoiceNo.trim()
      ? `Auto Agst Ref: ${draft.originalInvoiceNo.trim()} on Save`
      : 'Auto New Ref on Save';

  return `
    <div class="anke-inv-workspace" data-cdn-type="${draft.noteType}" data-cdn-mode="${draft.noteMode}">
      <!-- Header Banner -->
      <div class="anke-inv-topbar-strip">
        <div class="anke-inv-title-cluster">
          <h2 class="anke-inv-doc-title" data-cdn-doc-title="1">${escapeAnkeHtml(calc.documentTitle)}</h2>
          <span class="anke-cdn-sep" aria-hidden="true">·</span>
          <span class="anke-inv-doc-sub">${isCreditNote ? 'Alt+F6 · Sales Return & Post-Sale Credit' : 'Alt+F5 · Purchase Return & Supplier Debit'}</span>
          ${isAlteration ? '<span class="anke-cdn-sep" aria-hidden="true">·</span><span class="anke-cdn-accent-label">Alteration Mode</span>' : ''}
        </div>

        <div class="anke-inv-mode-cluster">
          <div class="anke-inv-segmented" role="group" aria-label="Note Entry Mode">
            <button
              type="button"
              class="anke-inv-seg-btn ${isItemMode ? 'is-active' : ''}"
              data-cdn-set-mode="ITEM_NOTE"
            >Item Note</button>
            <button
              type="button"
              class="anke-inv-seg-btn ${!isItemMode ? 'is-active' : ''}"
              data-cdn-set-mode="ACCOUNTING_NOTE"
            >Accounting / Rate-Diff</button>
          </div>
          <button type="button" class="anke-btn anke-btn-secondary" data-cdn-action="f12">
            F12: Configure
          </button>
        </div>
      </div>

      <!-- Statutory Classification Strip (Unboxed Typography — Rules 51 & 52) -->
      <div class="anke-cdn-statutory-bar" data-cdn-statutory-bar="1">
        <div class="anke-cdn-statutory-meta">
          <span>GSTR-1 Table: <strong class="anke-cdn-accent-label" data-cdn-gstr1-table="1">${escapeAnkeHtml(calc.gstr1Table)}</strong>${calc.isB2cLargeCdnur ? ' (B2C Large > ₹2.5L)' : ''}</span>
          <span class="anke-cdn-sep" aria-hidden="true">·</span>
          <span>Tax Parity: <strong>${escapeAnkeHtml(taxRegimeLabel)}</strong> (${calc.taxParitySource === 'ORIGINAL_INVOICE' ? 'Inherited from Original Invoice' : 'Derived from Place of Supply'})</span>
          <span class="anke-cdn-sep" aria-hidden="true">·</span>
          <span>Stock Impact: <strong>${isItemMode ? (isCreditNote ? 'Stock In (+)' : 'Stock Out (-)') : 'None (Value / Rate-Diff Only)'}</strong></span>
        </div>
        ${
          calc.itcReversalTag
            ? `<div class="anke-cdn-itc-note" data-cdn-itc-tag="1">${escapeAnkeHtml(calc.itcReversalTag)} · GSTR-3B Table ${escapeAnkeHtml(calc.gstr3bTable || '4(B)(2)')} (₹${escapeAnkeHtml(formatInrAmount(calc.itcReversalAmount))})</div>`
            : ''
        }
      </div>

      ${alertsHtml}

      <!-- Top Party & Original Invoice Reference Card -->
      <section class="anke-inv-header-card">
        <div class="anke-inv-header-grid">
          <div class="anke-inv-field anke-inv-field-wide">
            <label class="anke-inv-label" for="anke-cdn-party">
              Party A/c Name (${isCreditNote ? 'Customer' : 'Supplier'})
              ${
                showCurBal && partyLedger
                  ? `<span class="anke-inv-curbal" data-cdn-curbal="1">Cur Bal: ₹${escapeAnkeHtml(formatInrAmount(partyBalance.amount))} ${partyBalance.side}</span>`
                  : ''
              }
            </label>
            <input
              id="anke-cdn-party"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(draft.partyLedgerName)}"
              placeholder="Select Party A/c"
              data-cdn-lookup="PARTY"
              data-anke-lookup="1"
              data-anke-nav="1"
              autocomplete="off"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-no">${isCreditNote ? 'Credit Note No.' : 'Debit Note No.'}</label>
            <input
              id="anke-cdn-no"
              type="text"
              class="anke-input anke-mono"
              value="${escapeAnkeHtml(draft.voucherNo)}"
              placeholder="Auto-generated"
              data-cdn-header="voucherNo"
              data-anke-nav="1"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-date">Note Date</label>
            <input
              id="anke-cdn-date"
              type="text"
              class="anke-input anke-mono"
              value="${escapeAnkeHtml(draft.date)}"
              placeholder="YYYY-MM-DD"
              data-cdn-header="date"
              data-anke-nav="1"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-orig-no">Original Invoice No.</label>
            <input
              id="anke-cdn-orig-no"
              type="text"
              class="anke-input anke-mono"
              value="${escapeAnkeHtml(draft.originalInvoiceNo)}"
              placeholder="Select Original Invoice"
              data-cdn-lookup="ORIGINAL_INVOICE"
              data-anke-lookup="1"
              data-anke-nav="1"
              autocomplete="off"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-orig-date">Original Invoice Date</label>
            <input
              id="anke-cdn-orig-date"
              type="text"
              class="anke-input anke-mono"
              value="${escapeAnkeHtml(draft.originalInvoiceDate)}"
              placeholder="YYYY-MM-DD"
              data-cdn-header="originalInvoiceDate"
              data-anke-nav="1"
            />
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-reason">GST Reason Code</label>
            <select
              id="anke-cdn-reason"
              class="anke-select"
              data-cdn-header="reasonCode"
              data-anke-nav="1"
            >
              ${reasonOptionsHtml}
            </select>
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-pos">Place of Supply</label>
            <select
              id="anke-cdn-pos"
              class="anke-select"
              data-cdn-header="placeOfSupplyCode"
              data-anke-nav="1"
            >
              ${stateOptionsHtml}
            </select>
          </div>

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-gstin">Party GSTIN</label>
            <input
              id="anke-cdn-gstin"
              type="text"
              class="anke-input anke-mono"
              value="${escapeAnkeHtml(draft.partyGstin)}"
              placeholder="15-char GSTIN (blank if Unregistered)"
              data-cdn-header="partyGstin"
              data-anke-nav="1"
            />
          </div>

          ${
            isItemMode
              ? `
                <div class="anke-inv-field">
                  <label class="anke-inv-label" for="anke-cdn-trade">${isCreditNote ? 'Sales Return Ledger' : 'Purchase Return Ledger'}</label>
                  <input
                    id="anke-cdn-trade"
                    type="text"
                    class="anke-input"
                    value="${escapeAnkeHtml(draft.tradeLedgerName || (isCreditNote ? 'Sales Return' : 'Purchase Return'))}"
                    placeholder="Select Return Ledger"
                    data-cdn-lookup="TRADE_LEDGER"
                    data-anke-lookup="1"
                    data-anke-nav="1"
                    autocomplete="off"
                  />
                </div>
              `
              : ''
          }

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-status">Status</label>
            <select
              id="anke-cdn-status"
              class="anke-select"
              data-cdn-header="voucherStatusTag"
              data-anke-nav="1"
            >
              ${statusTagOptionsHtml}
            </select>
          </div>
        </div>

        ${
          draft.originalInvoiceNo.trim()
            ? `
              <div class="anke-cdn-orig-banner" data-cdn-orig-banner="1">
                <span>
                  Linked Original Invoice: <strong>${escapeAnkeHtml(draft.originalInvoiceNo)}</strong>
                  ${draft.originalInvoiceDate ? ` dated <strong>${escapeAnkeHtml(draft.originalInvoiceDate)}</strong>` : ''}
                  · State: <strong>${escapeAnkeHtml(resolveIndianStateLabel(draft.placeOfSupplyCode))}</strong>
                </span>
                <button type="button" class="anke-cdn-orig-clear" data-cdn-action="clear-orig">
                  Unlink Invoice
                </button>
              </div>
            `
            : ''
        }
      </section>

      <!-- Full-Width Note Grid -->
      <section class="anke-inv-grid-card">
        <div class="anke-inv-table-wrap">
          <table class="anke-inv-table anke-adaptive-card-table">
            <thead>
              <tr>
                <th class="anke-inv-col-sl">#</th>
                <th>${isItemMode ? 'Name of Stock Item' : 'Particulars / Return or Rate-Diff Ledger'}</th>
                ${showGstCols ? '<th>HSN / SAC</th>' : ''}
                ${showQtyCols ? '<th class="anke-num">Qty</th><th>Unit</th>' : ''}
                <th class="anke-num">${isItemMode ? 'Rate (₹)' : 'Amount / Diff (₹)'}</th>
                ${showDiscCol ? '<th class="anke-num">Disc %</th>' : ''}
                ${showGstCols ? '<th class="anke-num">GST %</th>' : ''}
                ${showVatCol ? '<th class="anke-num">VAT %</th>' : ''}
                <th class="anke-num">Taxable Value (₹)</th>
                <th class="anke-inv-col-act"></th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
        <div class="anke-inv-grid-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-cdn-action="add-row">
            + Add Line
          </button>
          <span class="anke-inv-grid-hint">
            Enter advances cell · Inline math supported (e.g. 500*2) · Ctrl+H switches Item / Rate-Diff mode
          </span>
        </div>
      </section>

      <!-- Bottom Split: Narration + Bill-by-Bill Agst Ref + UDFs (Left) | Tax & Auto Round Off Totals (Right) -->
      <div class="anke-inv-bottom-split">
        <section class="anke-inv-left-meta">
          ${
            f11.enableBillWiseDetails && partyLedger?.maintainBillByBill
              ? `
                <div class="anke-inv-billwise-bar">
                  <div class="anke-inv-billwise-text">
                    <strong>Bill-by-Bill Settlement (Agst Ref):</strong>
                    <span>${escapeAnkeHtml(billAllocSummaryText)}</span>
                  </div>
                  <button type="button" class="anke-btn anke-btn-secondary" data-cdn-action="open-bills">
                    Allocate Bills
                  </button>
                </div>
              `
              : ''
          }

          ${hasActiveUdfs ? '<div class="anke-inv-udf-host" data-cdn-udf-host="1"></div>' : ''}

          <div class="anke-inv-field">
            <label class="anke-inv-label" for="anke-cdn-narration">Narration</label>
            <textarea
              id="anke-cdn-narration"
              class="anke-input anke-inv-narration"
              rows="2"
              placeholder="Enter narration..."
              data-cdn-header="narration"
              data-anke-enter-submit="1"
              data-anke-nav="1"
            >${escapeAnkeHtml(draft.narration)}</textarea>
          </div>
          <div class="anke-inv-words" data-cdn-words="1">
            Amount in Words: <strong>${escapeAnkeHtml(formatInvoiceAmountInWords(calc.grandTotal))}</strong>
          </div>
        </section>

        <section class="anke-inv-totals-card">
          <div class="anke-inv-sum-row">
            <span>Taxable Subtotal</span>
            <span class="anke-num">₹${escapeAnkeHtml(formatInrAmount(calc.taxableSubtotal))}</span>
          </div>
          ${taxRowsHtml}
          <div class="anke-inv-sum-row anke-inv-roundoff-row">
            <label for="anke-cdn-roundoff">Round Off${calc.isRoundOffManual ? ' (Manual)' : ''}</label>
            <input
              id="anke-cdn-roundoff"
              type="text"
              class="anke-input anke-inv-roundoff-input anke-num"
              value="${escapeAnkeHtml(calc.roundOff.toFixed(2))}"
              data-cdn-header="roundOff"
              data-anke-nav="1"
            />
          </div>
          <div class="anke-inv-grand-row">
            <span>Net ${isCreditNote ? 'Credit Note' : 'Debit Note'} Total</span>
            <span class="anke-num" data-cdn-grand-total="1">₹${escapeAnkeHtml(formatInrAmount(calc.grandTotal))}</span>
          </div>
        </section>
      </div>
    </div>
  `;
}

// ============================================================================
// 8. Interactive Full-Width Screen (`openCreditOrDebitNoteScreen`)
// ============================================================================

export async function openCreditOrDebitNoteScreen(
  container: HTMLElement,
  options: OpenCreditOrDebitNoteScreenOptions = {}
): Promise<AnkeCreditOrDebitNoteScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId || activeCtx?.companyId || 'CMP_10001'
  );
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const noteType: AnkeCreditDebitNoteType = options.noteType ?? 'CREDIT_NOTE';
  const vault = options.vault ?? ankeVaultEngine;

  const useWorkspaceCache = !options.vault;
  const cachedWs = useWorkspaceCache ? getCachedCompanyWorkspace(companyId) : null;

  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const initialDate =
    options.initialDraft?.date || getEffectiveVoucherDate(companyId, todayIso);
  const fyInfo = resolveIndianFyFromIsoDate(initialDate);
  const fyKey = options.fyKey || fyInfo.fyKey;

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
  const stockItems = loadedStockItems;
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

  // Initialize draft (new or alter existing voucherId)
  let draft: AnkeCreditDebitNoteDraft;
  const existingEdit = options.voucherId
    ? (fyData.vouchers.find((v) => v.id === options.voucherId) as
        | AnkePersistedCreditDebitNote
        | undefined)
    : undefined;

  if (existingEdit) {
    draft = {
      id: existingEdit.id,
      noteType: existingEdit.voucherType || noteType,
      noteMode: existingEdit.noteMode || 'ITEM_NOTE',
      voucherNo: existingEdit.voucherNo || '',
      seriesId: existingEdit.seriesId,
      date: existingEdit.date || initialDate,
      partyLedgerId: existingEdit.partyLedgerId || '',
      partyLedgerName: existingEdit.partyLedgerName || '',
      partyGstin: existingEdit.partyGstin || '',
      placeOfSupplyCode: existingEdit.placeOfSupplyCode || companyStateCode,
      originalInvoiceId: existingEdit.originalInvoiceId || '',
      originalInvoiceNo: existingEdit.originalInvoiceNo || '',
      originalInvoiceDate: existingEdit.originalInvoiceDate || '',
      originalInvoiceTaxRegime: existingEdit.taxRegime || null,
      reasonCode: existingEdit.reasonCode || '01-Sales/Purchase Return',
      tradeLedgerId: existingEdit.tradeLedgerId || '',
      tradeLedgerName: existingEdit.tradeLedgerName || '',
      manualRoundOffOverride: null,
      voucherStatusTag: existingEdit.voucherStatusTag || 'REGULAR',
      lines:
        existingEdit.lines?.length > 0
          ? existingEdit.lines.map((l) => ({
              id: l.id || nextNoteLineUid(),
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
    const genNo = await generateNextVoucherNumber(companyId, noteType, initialDate, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = {
      ...createInitialCreditDebitNoteDraft(noteType, initialDate, genNo.voucherNumber, {
        noteMode: options.initialMode ?? 'ITEM_NOTE',
        placeOfSupplyCode: companyStateCode,
      }),
      ...(options.initialDraft ?? {}),
    };
  }

  const enableQuantityColumn =
    options.enableInventoryColumn !== undefined ? options.enableInventoryColumn : true;

  let activeRowIndex = 0;
  let activeLookupHandle: AnkeFuzzySelectionHandle<unknown> | null = null;
  let activeLookupKind: 'PARTY' | 'ORIGINAL_INVOICE' | 'TRADE_LEDGER' | 'ITEM' | 'SERVICE_LEDGER' | null =
    null;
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

  const getCurrentCalc = () => {
    const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId) ?? null;
    return calculateCreditDebitNoteTotals(draft, {
      companyStateCode,
      f11,
      partyLedger,
      enableQuantityColumn,
    });
  };

  const shell = renderAnkeShell({
    container,
    screenBadge: noteType === 'CREDIT_NOTE' ? 'Alt+F6: Credit Note' : 'Alt+F5: Debit Note',
    screenTitle:
      noteType === 'CREDIT_NOTE'
        ? 'Credit Note (Sales Return / Rate Diff)'
        : 'Debit Note (Purchase Return / Rate Diff)',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)} · FY ${escapeAnkeHtml(fyKey.replace('_', '-'))}</span>`,
    topbarShortcuts: [
      {
        id: 'cdn-top-date',
        shortcut: 'F2',
        label: 'Date',
        variant: 'topbar',
        onClick: () => {
          const dateEl = hostEl.querySelector<HTMLInputElement>('#anke-cdn-date');
          dateEl?.focus();
          dateEl?.select();
        },
      },
      {
        id: 'cdn-top-mode',
        shortcut: 'Ctrl+H',
        label: 'Change Mode',
        variant: 'topbar',
        onClick: () => toggleMode(),
      },
      {
        id: 'cdn-top-dup',
        shortcut: 'Alt+2',
        label: 'Duplicate',
        variant: 'topbar',
        onClick: () => void duplicateCurrent(),
      },
      {
        id: 'cdn-top-save',
        shortcut: 'Ctrl+A',
        label: 'Accept & Save',
        variant: 'topbar',
        onClick: () => void handleSave(),
      },
      {
        id: 'cdn-top-close',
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
    mainHtml: '<div data-cdn-host="1"></div>',
    leftDrawer: {
      open: false,
      title: 'Selection List',
      subtitle: 'Type to fuzzy search · Alt+C Create · Ctrl+Enter Alter',
      createLabel: '+ Alt+C',
      onCreateClick: () => handleQuickCreateAltC(),
      onCloseClick: () => closeLeftDrawer(),
    },
    footerLeftHtml:
      '<span>↑/↓/←/→ Navigate · Enter Next · Alt+F6 Credit Note · Alt+F5 Debit Note · Ctrl+H Item/Rate-Diff · Alt+C Create · Ctrl+A Save</span>',
    footerActions: [
      {
        id: 'cdn-foot-save',
        shortcut: 'Ctrl+A',
        label: draft.id ? 'Save Alteration' : 'Accept & Save',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
      {
        id: 'cdn-foot-close',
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
  const hostEl = mainEl.querySelector<HTMLElement>('[data-cdn-host="1"]') ?? mainEl;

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
      draft.noteType,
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

  const toggleMode = (): AnkeNoteEntryMode => {
    closeLeftDrawer();
    draft = toggleCreditDebitNoteMode(draft);
    renderWorkspace();
    showToast(
      `Switched to ${draft.noteMode === 'ITEM_NOTE' ? 'Item Note Mode (Stock Impact)' : 'Accounting / Rate-Diff Note Mode (Value Only)'}.`,
      'info',
      1800
    );
    return draft.noteMode;
  };

  const duplicateCurrent = async () => {
    closeLeftDrawer();
    const gen = await generateNextVoucherNumber(companyId, draft.noteType, draft.date, {
      seriesId: draft.seriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = duplicateCreditDebitNoteDraft(draft, gen.voucherNumber, draft.date);
    renderWorkspace();
    showToast(`Duplicated into fresh draft ${gen.voucherNumber}.`, 'info', 2000);
  };

  const openBillAllocationIfApplicable = () => {
    const partyLedger = ledgers.find((l) => l.id === draft.partyLedgerId);
    if (!partyLedger || !shouldTriggerBillByBill(companyId, partyLedger)) {
      showToast('Enable Bill-by-Bill on F11 and Party ledger to allocate Agst Ref bills.', 'info', 2000);
      return;
    }
    const calc = getCurrentCalc();
    const partySide: AnkeEntrySide = draft.noteType === 'CREDIT_NOTE' ? 'Cr' : 'Dr';
    const partyBal = computeLivePartyBalance(partyLedger, fyData.vouchers, draft.id);
    const pendingBills = computePartyPendingBillsFromData({
      ledgerId: partyLedger.id,
      ledger: partyLedger,
      openingBillReferences: fyData.billReferences,
      vouchers: fyData.vouchers,
      asOfIsoDate: draft.date,
      excludeVoucherId: draft.id,
    });

    const initialAllocs =
      draft.billAllocations.length > 0
        ? draft.billAllocations
        : buildDefaultAgstRefAllocations({
            noteAmount: calc.grandTotal,
            partySide,
            originalInvoiceNo: draft.originalInvoiceNo,
            originalInvoiceDate: draft.originalInvoiceDate,
            noteVoucherNo: draft.voucherNo,
            noteDate: draft.date,
            creditDays: partyLedger.creditPeriodDays || 0,
            pendingBills,
          });

    openBillWiseAllocationDrawer({
      companyId,
      ledger: partyLedger,
      voucherType: draft.noteType,
      voucherNo: draft.originalInvoiceNo.trim() || draft.voucherNo,
      voucherDate: draft.date,
      lineSide: partySide,
      lineAmount: calc.grandTotal,
      existingAllocations: initialAllocs,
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
    kind: 'PARTY' | 'ORIGINAL_INVOICE' | 'TRADE_LEDGER' | 'ITEM' | 'SERVICE_LEDGER',
    rowIdx: number,
    initialQuery = ''
  ) => {
    closeLeftDrawer();
    activeLookupKind = kind;
    activeLookupRow = rowIdx;
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    // 1. Historical Original Invoices Lookup (Rule 71 & Rule 100)
    if (kind === 'ORIGINAL_INVOICE') {
      const invoiceList = extractOriginalInvoiceOptions(
        draft.noteType,
        fyData.vouchers,
        draft.partyLedgerId || undefined
      );
      shell.updateLeftDrawer({
        title:
          draft.noteType === 'CREDIT_NOTE'
            ? 'Original Sales Invoices'
            : 'Original Purchase Invoices',
        subtitle: `${invoiceList.length} finalized invoices · Auto-inherits Tax Parity & Agst Ref`,
        createLabel: '',
      });
      shell.setLeftDrawerOpen(true);

      activeLookupHandle = renderFuzzySelectionList<AnkeOriginalInvoiceOption>(
        drawerBody,
        invoiceList,
        {
          overlayMode: 'inline',
          open: true,
          showSearchInput: false,
          query: initialQuery,
          searchFields: [
            'billRefName',
            'voucherNo',
            'partyLedgerName',
            'date',
            'gstRatesLabel',
          ] as (keyof AnkeOriginalInvoiceOption)[],
          getId: (inv) => inv.voucherId,
          getLabel: (inv) => inv.billRefName || inv.voucherNo,
          getSubtitle: (inv) =>
            `${inv.date} · Taxable ₹${formatInrAmount(inv.taxableSubtotal)} · ${inv.gstRatesLabel}`,
          getRightText: (inv) => `₹${formatInrAmount(inv.totalAmount)}`,
          getContextHint: (inv): AnkeFuzzyContextHint => ({
            title: `${inv.billRefName} (${inv.partyLedgerName})`,
            liveBalance: `Total ₹${formatInrAmount(inv.totalAmount)}`,
            lines: [
              { label: 'Invoice Date', value: inv.date, tone: 'default' },
              {
                label: 'Taxable & Tax',
                value: `₹${formatInrAmount(inv.taxableSubtotal)} + GST ₹${formatInrAmount(inv.taxTotal)}`,
                tone: 'gold',
              },
              { label: 'Tax Parity', value: inv.gstRatesLabel, tone: 'maroon' },
            ],
          }),
          onSelect: (selected) => {
            draft = applyOriginalInvoiceToNoteDraft(draft, selected);
            closeLeftDrawer();
            renderWorkspace();
            showToast(
              `Linked ${selected.billRefName} (${selected.date}) — Tax parity & Agst Ref synced.`,
              'info',
              1800
            );
            const firstRowLookup = hostEl.querySelector<HTMLInputElement>(
              `[data-cdn-lookup="${draft.noteMode === 'ITEM_NOTE' ? 'ITEM' : 'SERVICE_LEDGER'}"][data-cdn-row-idx="0"]`
            );
            firstRowLookup?.focus();
          },
          onClose: () => closeLeftDrawer(),
        }
      ) as unknown as AnkeFuzzySelectionHandle<unknown>;
      return;
    }

    // 2. Stock Items Lookup (Item Note Mode — strictly Stock Items only)
    if (kind === 'ITEM') {
      const safeStockItems = stockItems.filter((it) =>
        Boolean(it && it.name && !('groupId' in (it as unknown as Record<string, unknown>)))
      );
      const stockBalances = computeLiveStockBalances(safeStockItems, fyData.vouchers, {
        excludeVoucherId: draft.id,
      });
      const rateLookupType = draft.noteType === 'CREDIT_NOTE' ? 'F8_SALES' : 'F9_PURCHASE';

      shell.updateLeftDrawer({
        title: 'List of Stock Items',
        subtitle: `${safeStockItems.length} items · Press Enter to select`,
        createLabel: '',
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
          const rate = draft.noteType === 'CREDIT_NOTE' ? it.saleRate : it.purchaseRate;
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
            rateLookupType
          );
          const stdRate = draft.noteType === 'CREDIT_NOTE' ? it.saleRate : it.purchaseRate;
          return {
            title: it.name,
            liveBalance: it.enableQuantity ? `${qty} ${it.unit}` : 'No Qty Tracking',
            lines: [
              {
                label: 'Last Invoice Rate',
                value: last
                  ? `₹${formatInrAmount(last.rate)} (${last.date})`
                  : `Std ₹${formatInrAmount(stdRate)}`,
                tone: 'gold',
              },
              {
                label: 'HSN / GST',
                value: `${it.hsn || '—'} · ${it.gstRate}%`,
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
              rateLookupType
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
              (draft.noteType === 'CREDIT_NOTE' ? item.saleRate : item.purchaseRate);
          }
          closeLeftDrawer();
          renderWorkspace();
          const nextField =
            line && line.enableQuantity && enableQuantityColumn
              ? hostEl.querySelector<HTMLInputElement>(`[data-cdn-field="qty"][data-cdn-row-idx="${rowIdx}"]`)
              : hostEl.querySelector<HTMLInputElement>(`[data-cdn-field="rate"][data-cdn-row-idx="${rowIdx}"]`);
          nextField?.focus();
          nextField?.select?.();
        },
        onClose: () => closeLeftDrawer(),
      }) as unknown as AnkeFuzzySelectionHandle<unknown>;
      return;
    }

    // 3. Party / Trade Return / Accounting Ledgers Lookup
    const mappedInvType = draft.noteType === 'CREDIT_NOTE' ? 'F8_SALES' : 'F9_PURCHASE';
    const ledgerPool =
      kind === 'PARTY'
        ? filterPartyLedgersForInvoice(mappedInvType, ledgers, groups)
        : filterTradeLedgersForInvoice(mappedInvType, ledgers, groups);

    shell.updateLeftDrawer({
      title:
        kind === 'PARTY'
          ? draft.noteType === 'CREDIT_NOTE'
            ? 'List of Customers (Party A/c)'
            : 'List of Suppliers (Party A/c)'
          : kind === 'TRADE_LEDGER'
          ? draft.noteType === 'CREDIT_NOTE'
            ? 'Sales Return Ledgers'
            : 'Purchase Return Ledgers'
          : 'Rate-Difference / Adjustment Ledgers',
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
        const partyInvCount = extractOriginalInvoiceOptions(
          draft.noteType,
          fyData.vouchers,
          l.id
        ).length;
        return {
          title: l.name,
          liveBalance: `₹${formatInrAmount(bal.amount)} ${bal.side}`,
          lines: [
            {
              label: 'State / GST',
              value: `${l.stateCode || '24'} · ${l.gstRegistrationType || 'Unregistered'}`,
              tone: 'gold',
            },
            {
              label: 'Linkable Invoices',
              value: `${partyInvCount} invoice${partyInvCount === 1 ? '' : 's'} in FY`,
              tone: 'default',
            },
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
        if (kind === 'PARTY') {
          hostEl.querySelector<HTMLInputElement>('#anke-cdn-orig-no')?.focus();
        } else if (kind === 'TRADE_LEDGER') {
          hostEl
            .querySelector<HTMLInputElement>(
              `[data-cdn-lookup="${draft.noteMode === 'ITEM_NOTE' ? 'ITEM' : 'SERVICE_LEDGER'}"][data-cdn-row-idx="0"]`
            )
            ?.focus();
        } else if (kind === 'SERVICE_LEDGER') {
          const rateEl = hostEl.querySelector<HTMLInputElement>(
            `[data-cdn-field="rate"][data-cdn-row-idx="${rowIdx}"]`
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
    const ledgerIdToAlter =
      activeLookupKind === 'PARTY'
        ? draft.partyLedgerId
        : activeLookupKind === 'TRADE_LEDGER'
        ? draft.tradeLedgerId
        : draft.lines[activeLookupRow]?.ledgerId || draft.partyLedgerId;
    if (!ledgerIdToAlter) return;

    closeLeftDrawer();
    void openLedgerMasterForm(mainEl, {
      companyId,
      ledgerId: ledgerIdToAlter,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      onSaved: (updated) => {
        ledgers = ledgers.map((l) => (l.id === updated.id ? updated : l));
        if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
        renderWorkspace();
      },
      onClose: () => renderWorkspace(),
    });
  };

  const handleSave = async (): Promise<SaveCreditDebitNoteResult> => {
    closeLeftDrawer();
    if (udfHandle) {
      draft.udfValues = udfHandle.getValues();
    }
    const res = await saveCreditOrDebitNote(companyId, draft, {
      ...options,
      companyStateCode,
      f11Override: f11,
      enableInventoryColumn: enableQuantityColumn,
    });

    if (!res.success || !res.voucher) {
      showToast(res.error || 'Unable to save note.', 'error', 2000);
      return res;
    }

    showToast(
      `${res.voucher.documentTitle} ${res.voucher.voucherNo} saved (${res.voucher.gstr1Table}${res.voucher.itcReversalTag ? ' · ITC 4(B)(2)' : ''}).`,
      'success',
      2000
    );
    options.onSaved?.(res.voucher);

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
      const nextNo = await generateNextVoucherNumber(companyId, draft.noteType, nextDate, {
        seriesId: draft.seriesId,
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      draft = createInitialCreditDebitNoteDraft(draft.noteType, nextDate, nextNo.voucherNumber, {
        noteMode: draft.noteMode,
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
    const alerts = evaluateCreditDebitNoteAlerts({
      draft,
      calc,
      f11,
      stockBalances,
    });

    const lastRateByRow = new Map<number, AnkeLastRateLookupResult | null>();
    const rateLookupType = draft.noteType === 'CREDIT_NOTE' ? 'F8_SALES' : 'F9_PURCHASE';
    draft.lines.forEach((ln, idx) => {
      lastRateByRow.set(
        idx,
        lookupLastRateForPartyItem(fyData.vouchers, draft.partyLedgerId, ln.itemId, rateLookupType)
      );
    });

    const targetUdfVoucher = draft.noteType === 'CREDIT_NOTE' ? 'SALES' : 'PURCHASE';
    const hasActiveUdfs = udfDefs.some(
      (def) => def.active && def.targetEntity === targetUdfVoucher
    );

    hostEl.innerHTML = renderCreditOrDebitNoteHtml({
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

    // Attach Dynamic UDF fields only when active definitions exist
    const udfHost = hostEl.querySelector<HTMLElement>('[data-cdn-udf-host="1"]');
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
    const narrationEl = hostEl.querySelector<HTMLTextAreaElement>('#anke-cdn-narration');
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
    hostEl.querySelectorAll<HTMLInputElement>('[data-cdn-lookup]').forEach((input) => {
      const kind = input.dataset.cdnLookup as
        | 'PARTY'
        | 'ORIGINAL_INVOICE'
        | 'TRADE_LEDGER'
        | 'ITEM'
        | 'SERVICE_LEDGER';
      const rowIdx = Number(input.dataset.cdnRowIdx ?? -1);

      input.addEventListener('focus', () => {
        if (rowIdx >= 0) activeRowIndex = rowIdx;
        openLookupFor(kind, rowIdx, '');
      });
      input.addEventListener('input', () => {
        if (kind === 'PARTY') draft.partyLedgerName = input.value;
        else if (kind === 'ORIGINAL_INVOICE') draft.originalInvoiceNo = input.value;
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
              hostEl.querySelector<HTMLTextAreaElement>('#anke-cdn-narration')?.focus();
            }
          }
        }
      });
    });

    // Wire header field edits
    hostEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-cdn-header]')
      .forEach((el) => {
        const field = el.dataset.cdnHeader;
        el.addEventListener('change', () => {
          if (field === 'voucherNo') draft.voucherNo = el.value.trim();
          else if (field === 'date') {
            const parsed = parseSmartDate(el.value, draft.date);
            if (parsed) draft.date = parsed;
            renderWorkspace();
          } else if (field === 'originalInvoiceDate') {
            const parsed = parseSmartDate(el.value, draft.date);
            if (parsed) draft.originalInvoiceDate = parsed;
            renderWorkspace();
          } else if (field === 'reasonCode') {
            draft.reasonCode = el.value as AnkeGstNoteReasonCode;
            renderWorkspace();
          } else if (field === 'placeOfSupplyCode') {
            draft.placeOfSupplyCode = normalizeStateCode(el.value) || companyStateCode;
            renderWorkspace();
          } else if (field === 'partyGstin') {
            draft.partyGstin = el.value.trim().toUpperCase();
            const fromGstin = normalizeStateCode(draft.partyGstin);
            if (fromGstin) draft.placeOfSupplyCode = fromGstin;
            renderWorkspace();
          } else if (field === 'voucherStatusTag') {
            draft.voucherStatusTag = el.value as AnkeInvoiceLifecycleTag;
            renderWorkspace();
          } else if (field === 'narration') {
            draft.narration = el.value;
          } else if (field === 'roundOff') {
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

    // Wire line fields (with inline math evaluation & smooth Enter progression)
    hostEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-cdn-field]')
      .forEach((el) => {
        const field = el.dataset.cdnField;
        const rowIdx = Number(el.dataset.cdnRowIdx ?? -1);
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
              `[data-cdn-field="rate"][data-cdn-row-idx="${rowIdx}"]`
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
              `[data-cdn-lookup][data-cdn-row-idx="${activeRowIndex}"]`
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
    hostEl.querySelectorAll<HTMLButtonElement>('[data-cdn-set-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.cdnSetMode as AnkeNoteEntryMode;
        if (target !== draft.noteMode) toggleMode();
      });
    });
    hostEl.querySelector('[data-cdn-action="f12"]')?.addEventListener('click', openF12Drawer);
    hostEl
      .querySelector('[data-cdn-action="open-bills"]')
      ?.addEventListener('click', openBillAllocationIfApplicable);
    hostEl.querySelector('[data-cdn-action="clear-orig"]')?.addEventListener('click', () => {
      draft.originalInvoiceId = '';
      draft.originalInvoiceNo = '';
      draft.originalInvoiceDate = '';
      draft.originalInvoiceTaxRegime = null;
      draft.billAllocations = [];
      renderWorkspace();
    });
    hostEl.querySelector('[data-cdn-action="add-row"]')?.addEventListener('click', () => {
      draft.lines.push(createEmptyInvoiceLine(draft.lines.length));
      activeRowIndex = draft.lines.length - 1;
      renderWorkspace();
    });
    hostEl.querySelectorAll<HTMLButtonElement>('[data-cdn-remove-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cdnRemoveRow);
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

  // Global Alt+F6 / Alt+F5 switcher & F12 / Ctrl+R / Alt+R shortcuts
  const unregisterGlobalNoteKeys = registerCreditDebitNoteShortcuts({
    onOpenCreditNote: () => {
      if (draft.noteType !== 'CREDIT_NOTE') {
        options.onSwitchVoucherType?.('CREDIT_NOTE');
      }
    },
    onOpenDebitNote: () => {
      if (draft.noteType !== 'DEBIT_NOTE') {
        options.onSwitchVoucherType?.('DEBIT_NOTE');
      }
    },
  });

  const onSpecialShortcuts = (e: KeyboardEvent) => {
    if (!e || typeof e.key !== 'string') return;
    const keyLower = e.key.toLowerCase();
    if (e.key === 'F12' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      openF12Drawer();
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
    if (target.hasAttribute('data-anke-lookup') || target.hasAttribute('data-cdn-lookup')) return;
    if (activeLookupHandle) {
      closeLeftDrawer();
    }
  };
  mainEl.addEventListener('focusin', onFocusInGuard);

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    companyId,
    screenName: noteType === 'CREDIT_NOTE' ? 'Alt+F6: Credit Note' : 'Alt+F5: Debit Note',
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
        title: `Accept ${draft.noteType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'}?`,
        message: `${draft.voucherNo || 'Note'} · ₹${formatInrAmount(getCurrentCalc().grandTotal)}`,
        onConfirm: () => {
          void handleSave();
        },
        onCancel: () => {
          hostEl.querySelector<HTMLTextAreaElement>('#anke-cdn-narration')?.focus();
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
      const dateEl = hostEl.querySelector<HTMLInputElement>('#anke-cdn-date');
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
      hostEl.querySelector<HTMLInputElement>('#anke-cdn-date') ??
      hostEl.querySelector<HTMLInputElement>('#anke-cdn-no') ??
      hostEl.querySelector<HTMLInputElement>('#anke-cdn-party');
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
    toggleNoteMode: toggleMode,
    duplicateCurrent,
    save: handleSave,
    focusFirst,
    destroy: () => {
      unregisterGlobalNoteKeys();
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
