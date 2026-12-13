/**
 * ============================================================================
 * ANKE CLOUD OS — GSTR-2B & IMS (INVOICE MANAGEMENT SYSTEM) PURCHASE
 * RECONCILIATION, ACCEPT / REJECT / PENDING WORKFLOW & ELIGIBLE ITC ENGINE
 * ============================================================================
 *
 * Enforces PROJECT_ARCHITECTURE.md Rules 1, 2, 3, 15, 18, 19, 26, 33, 39, 51,
 * 52, 62, 66, 67, 73, 76, 91, 92, 95, 97, and 100:
 *  - Official GST Portal `GSTR-2B` JSON (`B2B`, `B2BA`, `CDNR`, `CDNRA`, `ISD`,
 *    `IMPG` / `IMPGSEZ`) and `IMS` JSON / CSV importer with strict Rule 91 XSS
 *    and CSV formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`).
 *  - Supplier invoice number normalization (stripping punctuation and leading
 *    zeros for fuzzy matching while retaining exact portal invoice numbers).
 *  - AES-256 encrypted persistence per Financial Year inside
 *    `Anke_Cloud_OS_Vault/CMP_XXXXX/gst_2b_ims_YYYY_YY.anke` (Rule 67).
 *  - 4-Way Automated Purchase & ITC Reconciliation to exact `₹0.01` paise
 *    precision (Rule 39):
 *      1. `EXACT_MATCHED` (within configurable rounding tolerance, default `±₹1.00`)
 *      2. `MISMATCH` (Taxable, Tax Head `IGST` vs `CGST+SGST`, or Date variance)
 *      3. `BOOKS_ONLY_MISSING_IN_2B` (Section 16(2)(aa) ITC hold & supplier follow-up)
 *      4. `PORTAL_ONLY_MISSING_IN_BOOKS` (one-key `[B] Create Purchase Voucher`)
 *  - Single-key `IMS` Action Workflow (`A` Accept, `R` Reject, `P` Pending)
 *    with automatic `PENDING` carry-forward into the next tax period's ITC pool
 *    and exact `GSTR-3B Table 4` eligible ITC computation (`computeEligibleGstr3bItc`).
 *  - Full-Width 60-30-10 Matte Ivory canvas (`calc(100vw - 260px)`) with zero
 *    embedded filter sidebars; all import, status filters, GSTR-3B ITC summary,
 *    and exports (`IMS Action JSON`, `Supplier Follow-Up CSV`, `A4 Print`) routed
 *    into the unified `260px` Anke Magic Right Rail (`State D` Frosted Blur Drawer).
 * ============================================================================
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
  type AnkeCompanyFile,
  type AnkeMastersFile,
  type AnkeVaultEngine,
  type AnkeVouchersFile,
} from '../core/anke-vault-engine';
import {
  roundToPaise,
  toPaise,
  type AnkeCompanyRecord,
  type AnkeVoucherRecord,
} from '../core/anke-accounting-engine';
import {
  findIndianGstState,
  getActiveCompanyContext,
} from './company-manager';
import { formatInrAmount } from './chart-of-accounts';
import {
  loadAllLedgers,
  type AnkeLedgerMasterRecord,
} from './ledger-master';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import {
  openSalesOrPurchaseInvoiceScreen,
  type AnkeInvoiceDraft,
  type AnkeInvoiceLineItem,
} from './sales-purchase-invoicing';
import { normalizeGstRate } from '../utils/sales-voucher';
import {
  attachUniversalAnkeKeyboard,
  clearAnkeMagicRailReportActions,
  escapeAnkeHtml,
  mountAnkeMagicRailDrawer,
  renderAnkeShell,
  setAnkeMagicRailReportActions,
  showToast,
  syncAnkeMagicRailDrawerState,
  type AnkeKeyboardController,
  type AnkeMagicRailAction,
  type AnkeShellHandles,
} from '../ui/anke-ui-kit';
import {
  createVirtualScrollTable,
  type AnkeVirtualColumn,
  type AnkeVirtualTableHandle,
} from '../ui/anke-list-engine';

// ============================================================================
// 1. Public Types & Statutory Constants
// ============================================================================

export type AnkeGstr2bSection =
  | 'B2B'
  | 'B2BA'
  | 'CDNR'
  | 'CDNRA'
  | 'ISD'
  | 'IMPG'
  | 'IMPGSEZ';

export type AnkeImsAction = 'ACCEPT' | 'REJECT' | 'PENDING' | 'NO_ACTION';

export type AnkeGstr2bReconStatus =
  | 'EXACT_MATCHED'
  | 'MISMATCH'
  | 'BOOKS_ONLY_MISSING_IN_2B'
  | 'PORTAL_ONLY_MISSING_IN_BOOKS';

export type AnkeGstr2bFilterView =
  | 'ALL'
  | 'EXACT_MATCHED'
  | 'MISMATCH'
  | 'BOOKS_ONLY_MISSING_IN_2B'
  | 'PORTAL_ONLY_MISSING_IN_BOOKS'
  | 'IMS_PENDING'
  | 'IMS_REJECTED';

export type AnkeGstr2bSourceFormat =
  | 'GSTR2B_JSON'
  | 'IMS_JSON'
  | 'IMS_CSV'
  | 'MANUAL';

export interface AnkeGstr2bPortalRecord {
  /** Deterministic key for deduplication & IMS action persistence */
  recordKey: string;
  section: AnkeGstr2bSection;
  /** Document type: INVOICE | CREDIT_NOTE | DEBIT_NOTE | ISD_INVOICE | ISD_CN | BILL_OF_ENTRY */
  docType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'ISD_INVOICE' | 'ISD_CN' | 'BILL_OF_ENTRY';
  supplierGstin: string;
  supplierName: string;
  /** Exact portal invoice/note/BOE number (preserved verbatim for IMS export) */
  portalInvoiceNo: string;
  /** Normalized alphanumeric key (punctuation & leading zeros stripped) */
  normalizedInvoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  /** Original invoice number/date for B2BA/CDNRA amendments */
  originalInvoiceNo?: string;
  originalInvoiceDate?: string;
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  reverseCharge: boolean;
  /** 'Y' = ITC available per 2B, 'N' = ITC unavailable/ineligible per 2B */
  itcAvailable: 'Y' | 'N';
  itcUnavailableReason: string;
  /** Signed amounts (Credit Notes carry negative sign for net ITC calculation) */
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  totalTax: number;
  invoiceValue: number;
  /** Primary GST rate detected on invoice items (e.g., 18, 12, 5, 28) */
  gstRate: number;
  /** Filing period MMYYYY when this invoice appeared in 2B / IMS */
  returnPeriodMmYyyy: string;
  /** Source period MMYYYY if carried forward from an earlier PENDING month */
  carriedForwardFromPeriod?: string;
  imsAction: AnkeImsAction;
  imsActionUpdatedAt?: string;
  imsRemarks?: string;
  sourceFormat: AnkeGstr2bSourceFormat;
  portCode?: string;
  importedAt: string;
}

export interface AnkeGstr2bBooksRecord {
  voucherId: string;
  rawVoucherType: string;
  voucherTypeLabel: 'Purchase' | 'Debit Note' | 'Credit Note';
  voucherNo: string;
  supplierInvoiceNo: string;
  normalizedInvoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  voucherDate: string; // YYYY-MM-DD
  partyLedgerId: string;
  supplierName: string;
  supplierGstin: string;
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  reverseCharge: boolean;
  isBlockedCredit17_5: boolean;
  /** Signed amounts (inward Debit Note / Purchase Return carries negative ITC impact) */
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  totalTax: number;
  invoiceValue: number;
}

export interface AnkeGstr2bReconRow {
  rowKey: string;
  status: AnkeGstr2bReconStatus;
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  normalizedInvoiceNo: string;
  invoiceDate: string;
  section: AnkeGstr2bSection | 'BOOKS_ONLY';
  books: AnkeGstr2bBooksRecord | null;
  portal: AnkeGstr2bPortalRecord | null;
  /** Variance = Books - Portal (rounded to ₹0.01) */
  taxableVariance: number;
  igstVariance: number;
  cgstVariance: number;
  sgstVariance: number;
  cessVariance: number;
  totalTaxVariance: number;
  /** Absolute maximum tax/taxable variance for sorting/display */
  absVariance: number;
  mismatchReasons: string[];
  section16_2_aaHold: boolean;
  imsAction: AnkeImsAction | null;
  isCarriedForwardPending: boolean;
  isBlockedCredit17_5: boolean;
  canCreatePurchaseVoucher: boolean;
}

export interface AnkeGstr3bTable4ItcSummary {
  /** Table 4(A)(1): Import of Goods (IMPG / IMPGSEZ) */
  importOfGoods: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Table 4(A)(3): Inward supplies liable to Reverse Charge (RCM) */
  inwardRcm: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Table 4(A)(4): Inward supplies from ISD */
  isdCredit: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Table 4(A)(5): All other eligible ITC (B2B, B2BA, CDNR, CDNRA) */
  allOtherItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Total Net Eligible ITC Claimable in GSTR-3B Table 4(A) */
  netEligibleItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Table 4(D)(1) / Blocked Credit under Section 17(5) or Portal itcavl === 'N' */
  ineligibleBlockedItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Held ITC from IMS PENDING invoices (carried forward to next tax period) */
  imsPendingHoldItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Excluded ITC from IMS REJECTED invoices */
  imsRejectedExcludedItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Held Books ITC not found in 2B (Section 16(2)(aa) restriction) */
  section16_2_aaHoldItc: { igst: number; cgst: number; sgst: number; cess: number; total: number };
  /** Records marked PENDING that automatically carry forward to the next tax period */
  nextPeriodCarryForwardRecords: AnkeGstr2bPortalRecord[];
  counts: {
    acceptedCount: number;
    deemedAcceptedCount: number;
    pendingCount: number;
    rejectedCount: number;
    blocked17_5Count: number;
    booksOnlyHoldCount: number;
  };
}

export interface AnkeGstr2bReconSummary {
  companyId: string;
  companyName: string;
  companyGstin: string;
  companyStateCode: string;
  fyKey: string;
  monthIso: string; // YYYY-MM
  returnPeriodMmYyyy: string; // MMYYYY
  periodLabel: string;
  toleranceAmount: number;
  rows: AnkeGstr2bReconRow[];
  counts: {
    totalRows: number;
    exactMatched: number;
    mismatch: number;
    booksOnlyMissingIn2b: number;
    portalOnlyMissingInBooks: number;
    imsAccepted: number;
    imsPending: number;
    imsRejected: number;
    carriedForwardPending: number;
    excludedDraftCount: number;
  };
  totals: {
    booksTaxable: number;
    booksIgst: number;
    booksCgst: number;
    booksSgst: number;
    booksCess: number;
    booksTotalItc: number;
    portalTaxable: number;
    portalIgst: number;
    portalCgst: number;
    portalSgst: number;
    portalCess: number;
    portalTotalItc: number;
    acceptedEligibleItc: number;
    mismatchAndHoldItc: number;
  };
  gstr3bTable4: AnkeGstr3bTable4ItcSummary;
  generatedAt: string;
}

export interface AnkeGst2bImsPeriodStore {
  returnPeriodMmYyyy: string;
  monthIso: string;
  lastImportedAt: string;
  sourceFormat: AnkeGstr2bSourceFormat;
  records: AnkeGstr2bPortalRecord[];
}

export interface AnkeGst2bImsVaultFile extends Record<string, unknown> {
  schemaVersion: number;
  companyId: string;
  fyKey: string;
  periods: Record<string, AnkeGst2bImsPeriodStore>;
  updatedAt: string;
}

export interface ImportGstr2bOrImsOptions {
  companyId: string;
  rawInput: string | Record<string, unknown> | unknown[];
  formatHint?: 'AUTO' | 'JSON' | 'CSV';
  fyKey?: string;
  monthIso?: string;
  returnPeriodMmYyyy?: string;
  overwriteExistingActions?: boolean;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipPersist?: boolean;
}

export interface ImportGstr2bOrImsResult {
  companyId: string;
  fyKey: string;
  monthIso: string;
  returnPeriodMmYyyy: string;
  detectedFormat: AnkeGstr2bSourceFormat;
  importedCount: number;
  updatedCount: number;
  totalInPeriod: number;
  vaultFilePath: string;
  records: AnkeGstr2bPortalRecord[];
  vaultFile: AnkeGst2bImsVaultFile;
  warnings: string[];
}

export interface ReconcileBooksWithGstr2bInput {
  companyId: string;
  companyName?: string;
  companyGstin?: string;
  companyStateCode?: string;
  fyKey: string;
  monthIso: string; // YYYY-MM
  vouchers: readonly AnkeVoucherRecord[];
  ledgers?: readonly AnkeLedgerMasterRecord[];
  portalRecords: readonly AnkeGstr2bPortalRecord[];
  /** Optional carried-forward PENDING records from earlier months in the FY */
  carriedForwardPendingRecords?: readonly AnkeGstr2bPortalRecord[];
  /** Rounding tolerance in INR (default 1.00 = ±₹1.00) */
  toleranceAmount?: number;
}

export interface OpenGstr2bImsScreenOptions {
  companyId: string;
  companyName?: string;
  companyGstin?: string;
  companyStateCode?: string;
  fyKey?: string;
  monthIso?: string;
  toleranceAmount?: number;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  preloadedVouchers?: readonly AnkeVoucherRecord[];
  preloadedLedgers?: readonly AnkeLedgerMasterRecord[];
  preloadedPortalRecords?: readonly AnkeGstr2bPortalRecord[];
  onOpenVoucher?: (voucherId: string, voucherType?: string) => void;
  onCreatePurchaseVoucher?: (prefill: Partial<AnkeInvoiceDraft>) => void;
  onChangeFy?: (fyKey: string) => void;
  onEscape?: () => void;
}

export interface AnkeGstr2bImsScreenHandle {
  destroy: () => void;
  refresh: () => Promise<void>;
  getSummary: () => AnkeGstr2bReconSummary | null;
  setFilterView: (view: AnkeGstr2bFilterView) => void;
  setTolerance: (amount: number) => void;
  openFilterDrawer: () => void;
  closeFilterDrawer: () => void;
  importPayload: (rawText: string, formatHint?: 'AUTO' | 'JSON' | 'CSV') => Promise<ImportGstr2bOrImsResult>;
}

const DEFAULT_ROUNDING_TOLERANCE = 1.0;

const MONTH_SHORT_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

// ============================================================================
// 2. Pure Security, Sanitization, Date & Invoice Normalization Helpers
// ============================================================================

/**
 * Rule 91: Sanitizes untrusted portal/CSV strings by stripping control chars,
 * HTML angle tags, and neutralizing leading spreadsheet formula triggers when
 * imported from external CSVs.
 */
export function sanitizeGstr2bString(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .trim();
  return s;
}

/**
 * Rule 91: Neutralizes CSV formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * on inbound CSV strings and outbound CSV cells.
 */
export function stripLeadingFormulaTrigger(raw: unknown): string {
  const clean = sanitizeGstr2bString(raw);
  if (/^[\t\r]*[=+@-]/.test(clean) && !/^-\d+(\.\d+)?$/.test(clean)) {
    return clean.replace(/^[\t\r]*[=+@-]+/, '').trim();
  }
  return clean;
}

export function sanitizeCsvCell(value: unknown): string {
  let str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Normalizes supplier invoice numbers for fuzzy matching:
 * strips punctuation, spaces, slashes, hyphens, and leading zeros from
 * numeric segments (e.g. "INV/26-27/00042" -> "INV262742", "000123" -> "123")
 * while callers retain exact `portalInvoiceNo` verbatim.
 */
export function normalizeSupplierInvoiceNo(raw: unknown): string {
  const upper = sanitizeGstr2bString(raw).toUpperCase();
  if (!upper) return '';
  // Strip leading zeros on each numeric token BEFORE stripping punctuation so
  // "INV/26-27/00042" and "INV-26-27-42" both normalize to "INV262742".
  const withoutLeadingZeros = upper.replace(/\d+/g, (digits) => {
    const trimmed = digits.replace(/^0+/, '');
    return trimmed.length > 0 ? trimmed : '0';
  });
  return withoutLeadingZeros.replace(/[^A-Z0-9]/g, '');
}

export function normalizeGstin(raw: unknown): string {
  return sanitizeGstr2bString(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 15);
}

export function normalizeStateCode(raw: unknown): string {
  const s = sanitizeGstr2bString(raw);
  if (!s) return '';
  const digits = /^(\d{1,2})/.exec(s);
  if (digits) {
    const code = digits[1].padStart(2, '0');
    if (findIndianGstState(code)) return code;
  }
  const byName = findIndianGstState(s);
  return byName ? byName.code : '';
}

function resolveStateLabel(code: string): string {
  const st = findIndianGstState(code);
  return st ? `${st.code}-${st.name}` : code || 'Unknown';
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Parses GST Portal dates (`DD-MM-YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, `DD-Mon-YYYY`)
 * into canonical ISO `YYYY-MM-DD`.
 */
export function parsePortalDateToIso(raw: unknown): string {
  const s = sanitizeGstr2bString(raw);
  if (!s) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const dMonY = /^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{2,4})$/.exec(s);
  if (dMonY) {
    const mIdx = MONTH_SHORT_LABELS.findIndex(
      (m) => m.toLowerCase() === dMonY[2].toLowerCase()
    );
    if (mIdx >= 0) {
      const yr = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
      return `${yr}-${String(mIdx + 1).padStart(2, '0')}-${dMonY[1].padStart(2, '0')}`;
    }
  }
  return '';
}

export function formatIsoToPortalDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function formatDisplayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return iso || '—';
  const mon = MONTH_SHORT_LABELS[Math.max(0, Math.min(11, Number(m[2]) - 1))];
  return `${m[3]} ${mon} ${m[1]}`;
}

export function monthIsoToMmYyyy(monthIso: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthIso || '').trim());
  if (!m) {
    const today = getLocalTodayIso();
    return `${today.slice(5, 7)}${today.slice(0, 4)}`;
  }
  return `${m[2]}${m[1]}`;
}

export function mmYyyyToMonthIso(mmYyyy: string): string {
  const clean = String(mmYyyy || '').replace(/[^0-9]/g, '');
  if (clean.length === 6) {
    const mm = clean.slice(0, 2);
    const yyyy = clean.slice(2, 6);
    if (Number(mm) >= 1 && Number(mm) <= 12) {
      return `${yyyy}-${mm}`;
    }
  }
  const iso = /^(\d{4})-(\d{2})/.exec(String(mmYyyy || '').trim());
  if (iso) return `${iso[1]}-${iso[2]}`;
  return getLocalTodayIso().slice(0, 7);
}

function parseFyStartYear(fyKey: string): number {
  const m = /^(\d{4})_\d{2}$/.exec(normalizeFyKey(fyKey));
  return m ? Number(m[1]) : new Date().getFullYear();
}

export function getFyMonthOptions(fyKey: string): Array<{ monthIso: string; mmYyyy: string; label: string }> {
  const startYr = parseFyStartYear(fyKey);
  const out: Array<{ monthIso: string; mmYyyy: string; label: string }> = [];
  for (let i = 0; i < 12; i += 1) {
    const monthNum = ((3 + i) % 12) + 1; // Apr (4) .. Mar (3)
    const yr = monthNum >= 4 ? startYr : startYr + 1;
    const mm = String(monthNum).padStart(2, '0');
    const monthIso = `${yr}-${mm}`;
    out.push({
      monthIso,
      mmYyyy: `${mm}${yr}`,
      label: `${MONTH_SHORT_LABELS[monthNum - 1]} ${yr}`,
    });
  }
  return out;
}

function getMonthDateRange(monthIso: string): { fromDate: string; toDate: string; label: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(monthIso);
  if (!m) {
    const t = getLocalTodayIso().slice(0, 7);
    return getMonthDateRange(t);
  }
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const lastDay = new Date(yr, mo, 0).getDate();
  return {
    fromDate: `${m[1]}-${m[2]}-01`,
    toDate: `${m[1]}-${m[2]}-${String(lastDay).padStart(2, '0')}`,
    label: `${MONTH_SHORT_LABELS[mo - 1]} ${yr}`,
  };
}

function toSafeNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? roundToPaise(val) : 0;
  const cleaned = String(val ?? '')
    .replace(/[₹,\s]/g, '')
    .replace(/^'/, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? roundToPaise(n) : 0;
}

function parseBooleanFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toUpperCase();
  return s === 'Y' || s === 'YES' || s === 'TRUE' || s === '1';
}

function parseImsActionCode(raw: unknown): AnkeImsAction {
  const s = sanitizeGstr2bString(raw).toUpperCase();
  if (s === 'A' || s === 'ACCEPT' || s === 'ACCEPTED') return 'ACCEPT';
  if (s === 'R' || s === 'REJECT' || s === 'REJECTED') return 'REJECT';
  if (s === 'P' || s === 'PENDING' || s === 'KEEP PENDING') return 'PENDING';
  return 'NO_ACTION';
}

function imsActionToPortalCode(action: AnkeImsAction): 'A' | 'R' | 'P' | 'N' {
  switch (action) {
    case 'ACCEPT':
      return 'A';
    case 'REJECT':
      return 'R';
    case 'PENDING':
      return 'P';
    default:
      return 'N';
  }
}

function buildPortalRecordKey(
  section: AnkeGstr2bSection,
  supplierGstin: string,
  normalizedInvoiceNo: string,
  invoiceDate: string
): string {
  return `${section}::${supplierGstin || 'UNREG'}::${normalizedInvoiceNo || 'NOINV'}::${invoiceDate || 'NODATE'}`;
}

function addPaiseAmounts(...amounts: number[]): number {
  let total = 0;
  for (const a of amounts) {
    total += toPaise(a);
  }
  return roundToPaise(total / 100);
}

function diffPaise(a: number, b: number): number {
  return roundToPaise((toPaise(a) - toPaise(b)) / 100);
}

function inferGstRateFromAmounts(taxable: number, totalTax: number, explicitRate?: unknown): number {
  const exp = Number(explicitRate);
  if (Number.isFinite(exp) && exp >= 0 && exp <= 40) return exp;
  if (Math.abs(taxable) < 0.01) return 0;
  const rawPct = (Math.abs(totalTax) / Math.abs(taxable)) * 100;
  const slabs = [0, 5, 12, 18, 28, 40];
  let best = 0;
  let bestDiff = Infinity;
  for (const s of slabs) {
    const d = Math.abs(rawPct - s);
    if (d < bestDiff) {
      bestDiff = d;
      best = s;
    }
  }
  return bestDiff <= 1.2 ? best : roundToPaise(rawPct);
}

// ============================================================================
// 3. Official GSTR-2B JSON & IMS JSON/CSV Parser + Vault Persistence
// ============================================================================

/**
 * RFC-4180 CSV parser supporting quoted fields, embedded commas, escaped quotes,
 * UTF-8 BOM, and CRLF line endings.
 */
function parseCsvMatrix(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }
  return rows;
}

function sumPortalItems(
  node: Record<string, unknown>,
  sign: 1 | -1
): { taxable: number; igst: number; cgst: number; sgst: number; cess: number; gstRate: number } {
  const items = Array.isArray(node.items)
    ? (node.items as Array<Record<string, unknown>>)
    : Array.isArray(node.itms)
    ? (node.itms as Array<Record<string, unknown>>)
    : null;

  if (items && items.length > 0) {
    let txPaise = 0;
    let igstPaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let cessPaise = 0;
    let primaryRate = 0;

    for (const rawIt of items) {
      const det = (rawIt.itm_det as Record<string, unknown>) || rawIt;
      txPaise += toPaise(toSafeNum(det.txval ?? det.taxableValue ?? det.txval_amt));
      igstPaise += toPaise(toSafeNum(det.igst ?? det.iamt ?? det.igstAmt));
      cgstPaise += toPaise(toSafeNum(det.cgst ?? det.camt ?? det.cgstAmt));
      sgstPaise += toPaise(toSafeNum(det.sgst ?? det.samt ?? det.sgstAmt));
      cessPaise += toPaise(toSafeNum(det.cess ?? det.csamt ?? det.cessAmt));
      const rt = Number(det.rt ?? det.rate ?? 0);
      if (rt > primaryRate) primaryRate = rt;
    }

    return {
      taxable: roundToPaise((txPaise * sign) / 100),
      igst: roundToPaise((igstPaise * sign) / 100),
      cgst: roundToPaise((cgstPaise * sign) / 100),
      sgst: roundToPaise((sgstPaise * sign) / 100),
      cess: roundToPaise((cessPaise * sign) / 100),
      gstRate: primaryRate,
    };
  }

  const taxable = roundToPaise(toSafeNum(node.txval ?? node.taxableValue ?? node.taxable_value) * sign);
  const igst = roundToPaise(toSafeNum(node.igst ?? node.iamt ?? node.igstAmt) * sign);
  const cgst = roundToPaise(toSafeNum(node.cgst ?? node.camt ?? node.cgstAmt) * sign);
  const sgst = roundToPaise(toSafeNum(node.sgst ?? node.samt ?? node.sgstAmt) * sign);
  const cess = roundToPaise(toSafeNum(node.cess ?? node.csamt ?? node.cessAmt) * sign);
  const totalTax = addPaiseAmounts(igst, cgst, sgst, cess);
  const gstRate = inferGstRateFromAmounts(taxable, totalTax, node.rt ?? node.rate);
  return { taxable, igst, cgst, sgst, cess, gstRate };
}

function makePortalRecord(params: {
  section: AnkeGstr2bSection;
  docType: AnkeGstr2bPortalRecord['docType'];
  supplierGstin: string;
  supplierName: string;
  portalInvoiceNo: string;
  invoiceDate: string;
  originalInvoiceNo?: string;
  originalInvoiceDate?: string;
  placeOfSupplyCode: string;
  reverseCharge: boolean;
  itcAvailable: 'Y' | 'N';
  itcUnavailableReason: string;
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  invoiceValue?: number;
  gstRate?: number;
  returnPeriodMmYyyy: string;
  imsAction?: AnkeImsAction;
  sourceFormat: AnkeGstr2bSourceFormat;
  portCode?: string;
  importedAt: string;
}): AnkeGstr2bPortalRecord {
  const gstin = normalizeGstin(params.supplierGstin);
  const invNo = stripLeadingFormulaTrigger(params.portalInvoiceNo);
  const normInv = normalizeSupplierInvoiceNo(invNo);
  const isoDate = parsePortalDateToIso(params.invoiceDate);
  const posCode =
    normalizeStateCode(params.placeOfSupplyCode) ||
    (gstin.length >= 2 ? normalizeStateCode(gstin.slice(0, 2)) : '') ||
    '24';
  const totalTax = addPaiseAmounts(params.igst, params.cgst, params.sgst, params.cess);
  const computedVal = addPaiseAmounts(params.taxableValue, totalTax);
  const invVal =
    params.invoiceValue !== undefined && Math.abs(params.invoiceValue) > 0
      ? roundToPaise(params.invoiceValue)
      : computedVal;

  return {
    recordKey: buildPortalRecordKey(params.section, gstin, normInv, isoDate),
    section: params.section,
    docType: params.docType,
    supplierGstin: gstin,
    supplierName: stripLeadingFormulaTrigger(params.supplierName) || gstin || 'Unknown Supplier',
    portalInvoiceNo: invNo,
    normalizedInvoiceNo: normInv,
    invoiceDate: isoDate,
    originalInvoiceNo: params.originalInvoiceNo
      ? stripLeadingFormulaTrigger(params.originalInvoiceNo)
      : undefined,
    originalInvoiceDate: params.originalInvoiceDate
      ? parsePortalDateToIso(params.originalInvoiceDate)
      : undefined,
    placeOfSupplyCode: posCode,
    placeOfSupplyName: resolveStateLabel(posCode),
    reverseCharge: params.reverseCharge,
    itcAvailable: params.itcAvailable,
    itcUnavailableReason: stripLeadingFormulaTrigger(params.itcUnavailableReason),
    taxableValue: roundToPaise(params.taxableValue),
    igst: roundToPaise(params.igst),
    cgst: roundToPaise(params.cgst),
    sgst: roundToPaise(params.sgst),
    cess: roundToPaise(params.cess),
    totalTax,
    invoiceValue: invVal,
    gstRate: inferGstRateFromAmounts(params.taxableValue, totalTax, params.gstRate),
    returnPeriodMmYyyy: params.returnPeriodMmYyyy,
    imsAction: params.imsAction ?? 'NO_ACTION',
    sourceFormat: params.sourceFormat,
    portCode: params.portCode ? stripLeadingFormulaTrigger(params.portCode) : undefined,
    importedAt: params.importedAt,
  };
}

/**
 * Parses official GST Portal `GSTR-2B` JSON (`B2B`, `B2BA`, `CDNR`, `CDNRA`,
 * `ISD`, `IMPG`, `IMPGSEZ`), `IMS` JSON, or `IMS / GSTR-2B` CSV into sanitized,
 * normalized `AnkeGstr2bPortalRecord[]`.
 */
export function parseGstr2bOrImsPayload(
  rawInput: string | Record<string, unknown> | unknown[],
  options?: {
    formatHint?: 'AUTO' | 'JSON' | 'CSV';
    defaultReturnPeriodMmYyyy?: string;
  }
): {
  records: AnkeGstr2bPortalRecord[];
  detectedFormat: AnkeGstr2bSourceFormat;
  detectedReturnPeriodMmYyyy: string;
  warnings: string[];
} {
  const importedAt = new Date().toISOString();
  const warnings: string[] = [];
  let detectedPeriod = options?.defaultReturnPeriodMmYyyy || monthIsoToMmYyyy(getLocalTodayIso().slice(0, 7));

  // Determine whether input is JSON or CSV
  let parsedObj: unknown = null;
  let isCsv = options?.formatHint === 'CSV';

  if (typeof rawInput === 'string') {
    const trimmed = rawInput.replace(/^\uFEFF/, '').trim();
    if (!trimmed) {
      return {
        records: [],
        detectedFormat: 'MANUAL',
        detectedReturnPeriodMmYyyy: detectedPeriod,
        warnings: ['Empty import payload supplied.'],
      };
    }
    if (!isCsv && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try {
        parsedObj = JSON.parse(trimmed);
      } catch {
        isCsv = true;
      }
    } else {
      isCsv = true;
    }
  } else {
    parsedObj = rawInput;
    isCsv = false;
  }

  // --- PATH A: CSV Parser (IMS / GSTR-2B Portal CSV Export) ---
  if (isCsv && typeof rawInput === 'string') {
    const matrix = parseCsvMatrix(rawInput);
    if (matrix.length < 2) {
      return {
        records: [],
        detectedFormat: 'IMS_CSV',
        detectedReturnPeriodMmYyyy: detectedPeriod,
        warnings: ['CSV file must contain a header row and at least one invoice row.'],
      };
    }

    const headers = matrix[0].map((h) =>
      sanitizeGstr2bString(h).toLowerCase().replace(/[^a-z0-9]/g, '')
    );

    const findCol = (aliases: string[]): number => {
      for (const alias of aliases) {
        const idx = headers.findIndex((h) => h === alias || h.includes(alias));
        if (idx >= 0) return idx;
      }
      return -1;
    };

    const colGstin = findCol(['suppliergstin', 'gstinofsupplier', 'ctin', 'stin', 'gstin']);
    const colName = findCol(['suppliername', 'tradename', 'legalname', 'trdnm', 'partyname']);
    const colInvNo = findCol(['invoicenumber', 'invoiceno', 'documentnumber', 'docno', 'inum', 'ntnum', 'boenum']);
    const colInvDate = findCol(['invoicedate', 'documentdate', 'docdate', 'idt', 'dt', 'boedt']);
    const colSection = findCol(['section', 'table', 'documenttype', 'doctype', 'invoicetype']);
    const colNoteType = findCol(['notetype', 'ntty']);
    const colPos = findCol(['placeofsupply', 'pos', 'statecode']);
    const colRev = findCol(['reversecharge', 'rcm', 'rev', 'rchrg']);
    const colTaxable = findCol(['taxablevalue', 'txval', 'taxable']);
    const colIgst = findCol(['integratedtax', 'igst', 'iamt']);
    const colCgst = findCol(['centraltax', 'cgst', 'camt']);
    const colSgst = findCol(['statetax', 'uttax', 'sgst', 'samt']);
    const colCess = findCol(['cess', 'csamt']);
    const colVal = findCol(['invoicevalue', 'totalvalue', 'documentvalue', 'val']);
    const colRate = findCol(['rate', 'gstrate', 'rt']);
    const colItcAvl = findCol(['itcavailability', 'itcavl', 'eligible']);
    const colReason = findCol(['reason', 'rsn', 'ineligiblereason']);
    const colAction = findCol(['imsaction', 'action', 'status']);
    const colPeriod = findCol(['returnperiod', 'rtnprd', 'period', 'fp']);

    const records: AnkeGstr2bPortalRecord[] = [];
    for (let rIdx = 1; rIdx < matrix.length; rIdx += 1) {
      const cols = matrix[rIdx];
      const cell = (idx: number): string => (idx >= 0 && idx < cols.length ? cols[idx] : '');
      const rawInvNo = stripLeadingFormulaTrigger(cell(colInvNo));
      const rawGstin = normalizeGstin(cell(colGstin));
      if (!rawInvNo && !rawGstin) continue;

      const rawSec = sanitizeGstr2bString(cell(colSection)).toUpperCase();
      let section: AnkeGstr2bSection = 'B2B';
      let docType: AnkeGstr2bPortalRecord['docType'] = 'INVOICE';
      let sign: 1 | -1 = 1;

      if (rawSec.includes('CDNRA')) {
        section = 'CDNRA';
        const nt = sanitizeGstr2bString(cell(colNoteType)).toUpperCase();
        docType = nt === 'D' || rawSec.includes('DEBIT') ? 'DEBIT_NOTE' : 'CREDIT_NOTE';
        sign = docType === 'CREDIT_NOTE' ? -1 : 1;
      } else if (rawSec.includes('CDNR') || rawSec.includes('CREDIT') || rawSec.includes('DEBIT')) {
        section = 'CDNR';
        const nt = sanitizeGstr2bString(cell(colNoteType)).toUpperCase();
        docType = nt === 'D' || rawSec.includes('DEBIT') ? 'DEBIT_NOTE' : 'CREDIT_NOTE';
        sign = docType === 'CREDIT_NOTE' ? -1 : 1;
      } else if (rawSec.includes('B2BA')) {
        section = 'B2BA';
      } else if (rawSec.includes('ISD')) {
        section = 'ISD';
        docType = rawSec.includes('CN') ? 'ISD_CN' : 'ISD_INVOICE';
        sign = docType === 'ISD_CN' ? -1 : 1;
      } else if (rawSec.includes('IMPGSEZ')) {
        section = 'IMPGSEZ';
        docType = 'BILL_OF_ENTRY';
      } else if (rawSec.includes('IMPG') || rawSec.includes('IMPORT')) {
        section = 'IMPG';
        docType = 'BILL_OF_ENTRY';
      }

      const periodCell = sanitizeGstr2bString(cell(colPeriod)).replace(/[^0-9]/g, '');
      const rowPeriod = periodCell.length === 6 ? periodCell : detectedPeriod;
      if (periodCell.length === 6 && rIdx === 1) detectedPeriod = periodCell;

      const rawTaxable = toSafeNum(cell(colTaxable));
      const rawIgst = toSafeNum(cell(colIgst));
      const rawCgst = toSafeNum(cell(colCgst));
      const rawSgst = toSafeNum(cell(colSgst));
      const rawCess = toSafeNum(cell(colCess));
      const rawVal = toSafeNum(cell(colVal));
      const signedFactor = sign === -1 && rawTaxable > 0 ? -1 : 1;

      const itcFlagRaw = sanitizeGstr2bString(cell(colItcAvl)).toUpperCase();
      const itcAvailable: 'Y' | 'N' = itcFlagRaw === 'N' || itcFlagRaw === 'NO' ? 'N' : 'Y';

      records.push(
        makePortalRecord({
          section,
          docType,
          supplierGstin: rawGstin,
          supplierName: stripLeadingFormulaTrigger(cell(colName)),
          portalInvoiceNo: rawInvNo,
          invoiceDate: cell(colInvDate),
          placeOfSupplyCode: cell(colPos),
          reverseCharge: parseBooleanFlag(cell(colRev)),
          itcAvailable,
          itcUnavailableReason: cell(colReason),
          taxableValue: roundToPaise(rawTaxable * signedFactor),
          igst: roundToPaise(rawIgst * signedFactor),
          cgst: roundToPaise(rawCgst * signedFactor),
          sgst: roundToPaise(rawSgst * signedFactor),
          cess: roundToPaise(rawCess * signedFactor),
          invoiceValue: rawVal ? roundToPaise(rawVal * signedFactor) : undefined,
          gstRate: toSafeNum(cell(colRate)) || undefined,
          returnPeriodMmYyyy: rowPeriod,
          imsAction: parseImsActionCode(cell(colAction)),
          sourceFormat: 'IMS_CSV',
          importedAt,
        })
      );
    }

    return {
      records,
      detectedFormat: 'IMS_CSV',
      detectedReturnPeriodMmYyyy: detectedPeriod,
      warnings,
    };
  }

  // --- PATH B: JSON Parser (Official GSTR-2B JSON & IMS JSON) ---
  const records: AnkeGstr2bPortalRecord[] = [];
  let detectedFormat: AnkeGstr2bSourceFormat = 'GSTR2B_JSON';

  const root = (parsedObj && typeof parsedObj === 'object' ? parsedObj : {}) as Record<string, unknown>;
  const dataObj = (root.data && typeof root.data === 'object' ? root.data : root) as Record<string, unknown>;

  const rawRtnPrd = sanitizeGstr2bString(
    dataObj.rtnprd ?? root.rtnprd ?? dataObj.fp ?? root.fp ?? dataObj.returnPeriod
  ).replace(/[^0-9]/g, '');
  if (rawRtnPrd.length === 6) {
    detectedPeriod = rawRtnPrd;
  }

  // Detect IMS flat-list JSON or `imsdata` envelope
  const imsFlatList = Array.isArray(parsedObj)
    ? (parsedObj as Array<Record<string, unknown>>)
    : Array.isArray(root.records)
    ? (root.records as Array<Record<string, unknown>>)
    : Array.isArray(root.invoices)
    ? (root.invoices as Array<Record<string, unknown>>)
    : Array.isArray(dataObj.records)
    ? (dataObj.records as Array<Record<string, unknown>>)
    : null;

  if (imsFlatList) {
    detectedFormat = 'IMS_JSON';
    for (const item of imsFlatList) {
      if (!item || typeof item !== 'object') continue;
      const rawSec = sanitizeGstr2bString(item.section ?? item.table ?? item.inv_typ ?? 'B2B').toUpperCase();
      let section: AnkeGstr2bSection = 'B2B';
      let docType: AnkeGstr2bPortalRecord['docType'] = 'INVOICE';
      let sign: 1 | -1 = 1;

      if (rawSec === 'CDNRA') {
        section = 'CDNRA';
        docType = String(item.ntty || item.noteType || 'C').toUpperCase() === 'D' ? 'DEBIT_NOTE' : 'CREDIT_NOTE';
        sign = docType === 'CREDIT_NOTE' ? -1 : 1;
      } else if (rawSec === 'CDNR' || item.ntnum || item.ntty) {
        section = 'CDNR';
        docType = String(item.ntty || item.noteType || 'C').toUpperCase() === 'D' ? 'DEBIT_NOTE' : 'CREDIT_NOTE';
        sign = docType === 'CREDIT_NOTE' ? -1 : 1;
      } else if (rawSec === 'B2BA') {
        section = 'B2BA';
      } else if (rawSec === 'ISD') {
        section = 'ISD';
        docType = String(item.doctyp || '').toUpperCase().includes('CN') ? 'ISD_CN' : 'ISD_INVOICE';
        sign = docType === 'ISD_CN' ? -1 : 1;
      } else if (rawSec === 'IMPGSEZ') {
        section = 'IMPGSEZ';
        docType = 'BILL_OF_ENTRY';
      } else if (rawSec === 'IMPG' || item.boenum) {
        section = 'IMPG';
        docType = 'BILL_OF_ENTRY';
      }

      const amounts = sumPortalItems(item, sign);
      const rawVal = toSafeNum(item.val ?? item.invoiceValue ?? item.totalValue);
      const invVal = rawVal ? roundToPaise(Math.abs(rawVal) * sign) : undefined;
      const itcFlag = sanitizeGstr2bString(item.itcavl ?? item.itcAvailable ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y';

      records.push(
        makePortalRecord({
          section,
          docType,
          supplierGstin: String(item.stin ?? item.ctin ?? item.supplierGstin ?? item.gstin ?? ''),
          supplierName: String(item.trdnm ?? item.supplierName ?? item.legalName ?? ''),
          portalInvoiceNo: String(item.inum ?? item.ntnum ?? item.docnum ?? item.boenum ?? item.invoiceNo ?? ''),
          invoiceDate: String(item.idt ?? item.dt ?? item.docdt ?? item.boedt ?? item.invoiceDate ?? ''),
          originalInvoiceNo: item.oinum ? String(item.oinum) : undefined,
          originalInvoiceDate: item.odt ? String(item.odt) : undefined,
          placeOfSupplyCode: String(item.pos ?? item.placeOfSupply ?? ''),
          reverseCharge: parseBooleanFlag(item.rev ?? item.rchrg ?? item.reverseCharge),
          itcAvailable: itcFlag,
          itcUnavailableReason: String(item.rsn ?? item.reason ?? ''),
          taxableValue: amounts.taxable,
          igst: amounts.igst,
          cgst: amounts.cgst,
          sgst: amounts.sgst,
          cess: amounts.cess,
          invoiceValue: invVal,
          gstRate: amounts.gstRate,
          returnPeriodMmYyyy:
            sanitizeGstr2bString(item.rtnprd ?? item.fp ?? '').replace(/[^0-9]/g, '') || detectedPeriod,
          imsAction: parseImsActionCode(item.action ?? item.imsAction),
          sourceFormat: 'IMS_JSON',
          portCode: item.portcode ? String(item.portcode) : undefined,
          importedAt,
        })
      );
    }

    return {
      records,
      detectedFormat,
      detectedReturnPeriodMmYyyy: detectedPeriod,
      warnings,
    };
  }

  // Official GSTR-2B `docdata` or IMS `imsdata` nested structure
  const docData = (
    dataObj.docdata && typeof dataObj.docdata === 'object'
      ? dataObj.docdata
      : dataObj.imsdata && typeof dataObj.imsdata === 'object'
      ? (detectedFormat = 'IMS_JSON', dataObj.imsdata)
      : dataObj
  ) as Record<string, unknown>;

  // 1. B2B & B2BA
  const parseB2bBlock = (arr: unknown, section: 'B2B' | 'B2BA') => {
    if (!Array.isArray(arr)) return;
    for (const sup of arr as Array<Record<string, unknown>>) {
      const ctin = String(sup.ctin ?? sup.stin ?? sup.supplierGstin ?? '');
      const trdnm = String(sup.trdnm ?? sup.supplierName ?? '');
      const invList = Array.isArray(sup.inv)
        ? (sup.inv as Array<Record<string, unknown>>)
        : [sup];
      for (const inv of invList) {
        const inum = String(inv.inum ?? inv.invoiceNo ?? '');
        if (!inum) continue;
        const amounts = sumPortalItems(inv, 1);
        const itcAvl = sanitizeGstr2bString(inv.itcavl ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y';
        records.push(
          makePortalRecord({
            section,
            docType: 'INVOICE',
            supplierGstin: ctin || String(inv.ctin ?? inv.stin ?? ''),
            supplierName: trdnm || String(inv.trdnm ?? ''),
            portalInvoiceNo: inum,
            invoiceDate: String(inv.dt ?? inv.idt ?? inv.invoiceDate ?? ''),
            originalInvoiceNo: inv.oinum ? String(inv.oinum) : undefined,
            originalInvoiceDate: inv.odt ? String(inv.odt) : undefined,
            placeOfSupplyCode: String(inv.pos ?? ''),
            reverseCharge: parseBooleanFlag(inv.rev ?? inv.rchrg),
            itcAvailable: itcAvl,
            itcUnavailableReason: String(inv.rsn ?? ''),
            taxableValue: amounts.taxable,
            igst: amounts.igst,
            cgst: amounts.cgst,
            sgst: amounts.sgst,
            cess: amounts.cess,
            invoiceValue: toSafeNum(inv.val) || undefined,
            gstRate: amounts.gstRate,
            returnPeriodMmYyyy: detectedPeriod,
            imsAction: parseImsActionCode(inv.action ?? inv.imsAction),
            sourceFormat: detectedFormat,
            importedAt,
          })
        );
      }
    }
  };
  parseB2bBlock(docData.b2b ?? docData.B2B, 'B2B');
  parseB2bBlock(docData.b2ba ?? docData.B2BA, 'B2BA');

  // 2. CDNR & CDNRA
  const parseCdnrBlock = (arr: unknown, section: 'CDNR' | 'CDNRA') => {
    if (!Array.isArray(arr)) return;
    for (const sup of arr as Array<Record<string, unknown>>) {
      const ctin = String(sup.ctin ?? sup.stin ?? '');
      const trdnm = String(sup.trdnm ?? '');
      const ntList = Array.isArray(sup.nt)
        ? (sup.nt as Array<Record<string, unknown>>)
        : [sup];
      for (const nt of ntList) {
        const ntnum = String(nt.ntnum ?? nt.inum ?? '');
        if (!ntnum) continue;
        const ntty = sanitizeGstr2bString(nt.ntty ?? nt.typ ?? 'C').toUpperCase();
        const isCredit = ntty !== 'D' && ntty !== 'DEBIT';
        const sign: 1 | -1 = isCredit ? -1 : 1;
        const amounts = sumPortalItems(nt, sign);
        const rawVal = toSafeNum(nt.val);
        const itcAvl = sanitizeGstr2bString(nt.itcavl ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y';
        records.push(
          makePortalRecord({
            section,
            docType: isCredit ? 'CREDIT_NOTE' : 'DEBIT_NOTE',
            supplierGstin: ctin || String(nt.ctin ?? nt.stin ?? ''),
            supplierName: trdnm || String(nt.trdnm ?? ''),
            portalInvoiceNo: ntnum,
            invoiceDate: String(nt.dt ?? nt.ntdt ?? nt.idt ?? ''),
            originalInvoiceNo: nt.ontnum ? String(nt.ontnum) : nt.oinum ? String(nt.oinum) : undefined,
            originalInvoiceDate: nt.ontdt ? String(nt.ontdt) : nt.odt ? String(nt.odt) : undefined,
            placeOfSupplyCode: String(nt.pos ?? ''),
            reverseCharge: parseBooleanFlag(nt.rev ?? nt.rchrg),
            itcAvailable: itcAvl,
            itcUnavailableReason: String(nt.rsn ?? ''),
            taxableValue: amounts.taxable,
            igst: amounts.igst,
            cgst: amounts.cgst,
            sgst: amounts.sgst,
            cess: amounts.cess,
            invoiceValue: rawVal ? roundToPaise(Math.abs(rawVal) * sign) : undefined,
            gstRate: amounts.gstRate,
            returnPeriodMmYyyy: detectedPeriod,
            imsAction: parseImsActionCode(nt.action ?? nt.imsAction),
            sourceFormat: detectedFormat,
            importedAt,
          })
        );
      }
    }
  };
  parseCdnrBlock(docData.cdnr ?? docData.CDNR, 'CDNR');
  parseCdnrBlock(docData.cdnra ?? docData.CDNRA, 'CDNRA');

  // 3. ISD (Input Service Distributor)
  const isdArr = docData.isd ?? docData.ISD;
  if (Array.isArray(isdArr)) {
    for (const sup of isdArr as Array<Record<string, unknown>>) {
      const ctin = String(sup.ctin ?? '');
      const trdnm = String(sup.trdnm ?? 'ISD Distributor');
      const docs = Array.isArray(sup.doclist)
        ? (sup.doclist as Array<Record<string, unknown>>)
        : [sup];
      for (const doc of docs) {
        const docnum = String(doc.docnum ?? doc.inum ?? '');
        if (!docnum) continue;
        const isCn = sanitizeGstr2bString(doc.doctyp ?? '').toUpperCase().includes('CN');
        const sign: 1 | -1 = isCn ? -1 : 1;
        const igst = roundToPaise(toSafeNum(doc.igst ?? doc.iamt) * sign);
        const cgst = roundToPaise(toSafeNum(doc.cgst ?? doc.camt) * sign);
        const sgst = roundToPaise(toSafeNum(doc.sgst ?? doc.samt) * sign);
        const cess = roundToPaise(toSafeNum(doc.cess ?? doc.csamt) * sign);
        const itcAvl = sanitizeGstr2bString(doc.itcavl ?? doc.itcelg ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y';
        records.push(
          makePortalRecord({
            section: 'ISD',
            docType: isCn ? 'ISD_CN' : 'ISD_INVOICE',
            supplierGstin: ctin || String(doc.ctin ?? ''),
            supplierName: trdnm,
            portalInvoiceNo: docnum,
            invoiceDate: String(doc.docdt ?? doc.dt ?? ''),
            placeOfSupplyCode: ctin.slice(0, 2),
            reverseCharge: false,
            itcAvailable: itcAvl,
            itcUnavailableReason: String(doc.rsn ?? ''),
            taxableValue: 0,
            igst,
            cgst,
            sgst,
            cess,
            invoiceValue: addPaiseAmounts(igst, cgst, sgst, cess),
            gstRate: 0,
            returnPeriodMmYyyy: detectedPeriod,
            imsAction: parseImsActionCode(doc.action ?? doc.imsAction),
            sourceFormat: detectedFormat,
            importedAt,
          })
        );
      }
    }
  }

  // 4. IMPG & IMPGSEZ (Import of Goods / Bill of Entry)
  const parseImpgBlock = (arr: unknown, section: 'IMPG' | 'IMPGSEZ') => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr as Array<Record<string, unknown>>) {
      const boeList = Array.isArray(entry.boe)
        ? (entry.boe as Array<Record<string, unknown>>)
        : [entry];
      const sezGstin = String(entry.ctin ?? '');
      const sezName = String(entry.trdnm ?? (section === 'IMPGSEZ' ? 'SEZ Supplier' : 'Customs Import (ICEGATE)'));
      for (const boe of boeList) {
        const boenum = String(boe.boenum ?? boe.inum ?? '');
        if (!boenum) continue;
        const taxable = toSafeNum(boe.txval ?? boe.assessableValue);
        const igst = toSafeNum(boe.igst ?? boe.iamt);
        const cess = toSafeNum(boe.cess ?? boe.csamt);
        records.push(
          makePortalRecord({
            section,
            docType: 'BILL_OF_ENTRY',
            supplierGstin: sezGstin || String(boe.ctin ?? 'IMPORT_ICEGATE'),
            supplierName: sezName,
            portalInvoiceNo: boenum,
            invoiceDate: String(boe.boedt ?? boe.dt ?? ''),
            placeOfSupplyCode: String(boe.pos ?? ''),
            reverseCharge: false,
            itcAvailable: 'Y',
            itcUnavailableReason: '',
            taxableValue: taxable,
            igst,
            cgst: 0,
            sgst: 0,
            cess,
            invoiceValue: addPaiseAmounts(taxable, igst, cess),
            gstRate: inferGstRateFromAmounts(taxable, addPaiseAmounts(igst, cess)),
            returnPeriodMmYyyy: detectedPeriod,
            imsAction: parseImsActionCode(boe.action ?? boe.imsAction),
            sourceFormat: detectedFormat,
            portCode: boe.portcode ? String(boe.portcode) : undefined,
            importedAt,
          })
        );
      }
    }
  };
  parseImpgBlock(docData.impg ?? docData.IMPG, 'IMPG');
  parseImpgBlock(docData.impgsez ?? docData.IMPGSEZ, 'IMPGSEZ');

  if (records.length === 0) {
    warnings.push('No GSTR-2B (B2B/B2BA/CDNR/CDNRA/ISD/IMPG) or IMS invoice rows were found in the supplied file.');
  }

  return {
    records,
    detectedFormat,
    detectedReturnPeriodMmYyyy: detectedPeriod,
    warnings,
  };
}

// ============================================================================
// 4. Encrypted Vault Persistence (`Anke_Cloud_OS_Vault/CMP_XXXXX/gst_2b_ims_YYYY_YY.anke`)
// ============================================================================

export function createEmptyGst2bImsVaultFile(
  companyId: string,
  fyKey: string
): AnkeGst2bImsVaultFile {
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: normalizeCompanyId(companyId),
    fyKey: normalizeFyKey(fyKey),
    periods: {},
    updatedAt: new Date().toISOString(),
  };
}

export async function loadGstr2bImsVaultFile(
  companyId: string,
  options?: {
    fyKey?: string;
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
  }
): Promise<AnkeGst2bImsVaultFile> {
  const cid = normalizeCompanyId(companyId);
  const fyKey = normalizeFyKey(options?.fyKey);
  const vault = options?.vault ?? ankeVaultEngine;
  try {
    const loaded = await vault.loadVaultPartition<AnkeGst2bImsVaultFile>(cid, 'gst_2b_ims', {
      fy: fyKey,
      passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
    });
    if (loaded && typeof loaded === 'object' && loaded.periods) {
      return loaded;
    }
  } catch {
    // Return empty initialized vault file if not yet imported
  }
  return createEmptyGst2bImsVaultFile(cid, fyKey);
}

export async function saveGstr2bImsVaultFile(
  companyId: string,
  file: AnkeGst2bImsVaultFile,
  options?: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
  }
): Promise<string> {
  const cid = normalizeCompanyId(companyId);
  const fyKey = normalizeFyKey(file.fyKey);
  const vault = options?.vault ?? ankeVaultEngine;
  const payload: AnkeGst2bImsVaultFile = {
    ...file,
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: cid,
    fyKey,
    updatedAt: new Date().toISOString(),
  };
  await vault.saveVaultPartition(cid, 'gst_2b_ims', payload, {
    fy: fyKey,
    passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
  });
  return `Anke_Cloud_OS_Vault/${cid}/gst_2b_ims_${fyKey}.anke`;
}

/**
 * Collects all `PENDING` IMS records from strictly earlier periods in the same
 * financial year so they automatically carry forward into `targetMonthIso`'s ITC pool.
 */
export function collectCarriedForwardPendingRecords(
  vaultFile: AnkeGst2bImsVaultFile,
  targetMonthIso: string
): AnkeGstr2bPortalRecord[] {
  const out: AnkeGstr2bPortalRecord[] = [];
  const periods = Object.values(vaultFile.periods || {}).sort((a, b) =>
    a.monthIso.localeCompare(b.monthIso)
  );
  const seen = new Set<string>();

  for (const periodStore of periods) {
    if (!periodStore.monthIso || periodStore.monthIso >= targetMonthIso) continue;
    for (const rec of periodStore.records || []) {
      if (rec.imsAction === 'PENDING' && !seen.has(rec.recordKey)) {
        seen.add(rec.recordKey);
        out.push({
          ...rec,
          carriedForwardFromPeriod: rec.carriedForwardFromPeriod || periodStore.returnPeriodMmYyyy,
        });
      }
    }
  }
  return out;
}

/**
 * Imports Official GST Portal `GSTR-2B` JSON or `IMS` JSON/CSV, deduplicates &
 * merges with existing records for the period, and saves encrypted to
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/gst_2b_ims_YYYY_YY.anke`.
 */
export async function importGstr2bOrImsData(
  options: ImportGstr2bOrImsOptions
): Promise<ImportGstr2bOrImsResult> {
  const cid = normalizeCompanyId(options.companyId);
  const defaultMonthIso =
    options.monthIso ||
    (options.returnPeriodMmYyyy ? mmYyyyToMonthIso(options.returnPeriodMmYyyy) : getLocalTodayIso().slice(0, 7));
  const defaultMmYyyy = options.returnPeriodMmYyyy || monthIsoToMmYyyy(defaultMonthIso);

  const parsed = parseGstr2bOrImsPayload(options.rawInput, {
    formatHint: options.formatHint ?? 'AUTO',
    defaultReturnPeriodMmYyyy: defaultMmYyyy,
  });

  const resolvedMmYyyy = options.returnPeriodMmYyyy || parsed.detectedReturnPeriodMmYyyy || defaultMmYyyy;
  const resolvedMonthIso = options.monthIso || mmYyyyToMonthIso(resolvedMmYyyy);
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(`${resolvedMonthIso}-01`).fyKey;

  const vaultFile = options.skipPersist
    ? createEmptyGst2bImsVaultFile(cid, fyKey)
    : await loadGstr2bImsVaultFile(cid, {
        fyKey,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });

  const existingPeriod = vaultFile.periods[resolvedMmYyyy];
  const mergedMap = new Map<string, AnkeGstr2bPortalRecord>();
  if (existingPeriod) {
    for (const rec of existingPeriod.records) {
      mergedMap.set(rec.recordKey, rec);
    }
  }

  let importedCount = 0;
  let updatedCount = 0;
  for (const incoming of parsed.records) {
    const prev = mergedMap.get(incoming.recordKey);
    if (prev) {
      updatedCount += 1;
      mergedMap.set(incoming.recordKey, {
        ...incoming,
        returnPeriodMmYyyy: resolvedMmYyyy,
        imsAction:
          options.overwriteExistingActions || prev.imsAction === 'NO_ACTION'
            ? incoming.imsAction
            : prev.imsAction,
        imsActionUpdatedAt: prev.imsActionUpdatedAt,
        imsRemarks: prev.imsRemarks,
      });
    } else {
      importedCount += 1;
      mergedMap.set(incoming.recordKey, {
        ...incoming,
        returnPeriodMmYyyy: resolvedMmYyyy,
      });
    }
  }

  const finalRecords = Array.from(mergedMap.values()).sort((a, b) =>
    a.invoiceDate.localeCompare(b.invoiceDate) || a.portalInvoiceNo.localeCompare(b.portalInvoiceNo)
  );

  vaultFile.periods[resolvedMmYyyy] = {
    returnPeriodMmYyyy: resolvedMmYyyy,
    monthIso: resolvedMonthIso,
    lastImportedAt: new Date().toISOString(),
    sourceFormat: parsed.detectedFormat,
    records: finalRecords,
  };

  let vaultFilePath = `Anke_Cloud_OS_Vault/${cid}/gst_2b_ims_${fyKey}.anke`;
  if (!options.skipPersist) {
    vaultFilePath = await saveGstr2bImsVaultFile(cid, vaultFile, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
  }

  return {
    companyId: cid,
    fyKey,
    monthIso: resolvedMonthIso,
    returnPeriodMmYyyy: resolvedMmYyyy,
    detectedFormat: parsed.detectedFormat,
    importedCount,
    updatedCount,
    totalInPeriod: finalRecords.length,
    vaultFilePath,
    records: finalRecords,
    vaultFile,
    warnings: parsed.warnings,
  };
}

/**
 * Updates the IMS Action (`ACCEPT`, `REJECT`, `PENDING`) for a portal record
 * inside the vault file (including carried-forward pending records across periods).
 */
export function setImsInvoiceAction(
  vaultFile: AnkeGst2bImsVaultFile,
  recordKey: string,
  action: AnkeImsAction,
  options?: { returnPeriodMmYyyy?: string; remarks?: string }
): { updated: boolean; record: AnkeGstr2bPortalRecord | null } {
  const now = new Date().toISOString();
  const targetPeriods = options?.returnPeriodMmYyyy && vaultFile.periods[options.returnPeriodMmYyyy]
    ? [vaultFile.periods[options.returnPeriodMmYyyy], ...Object.values(vaultFile.periods)]
    : Object.values(vaultFile.periods);

  const visited = new Set<string>();
  for (const period of targetPeriods) {
    if (!period || visited.has(period.returnPeriodMmYyyy)) continue;
    visited.add(period.returnPeriodMmYyyy);
    const idx = period.records.findIndex((r) => r.recordKey === recordKey);
    if (idx >= 0) {
      const next: AnkeGstr2bPortalRecord = {
        ...period.records[idx],
        imsAction: action,
        imsActionUpdatedAt: now,
        imsRemarks: options?.remarks !== undefined ? sanitizeGstr2bString(options.remarks) : period.records[idx].imsRemarks,
      };
      period.records[idx] = next;
      vaultFile.updatedAt = now;
      return { updated: true, record: next };
    }
  }
  return { updated: false, record: null };
}

// ============================================================================
// 5. Inward Books Voucher Extraction & 4-Way Reconciliation Engine
// ============================================================================

function isVoucherExcludedFromStatutoryBooks(v: AnkeVoucherRecord): boolean {
  const rec = v as Record<string, unknown>;
  const approval = String(rec.approvalStatus ?? rec.approval_status ?? '').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return true;
  if (rec.isCancelled === true || rec.cancelled === true) return true;
  const status = String(rec.status ?? rec.voucherStatus ?? '').toUpperCase();
  if (status === 'CANCELLED' || status === 'CANCELED' || status === 'PENDING_APPROVAL' || status === 'REJECTED') {
    return true;
  }
  const tag = String(rec.voucherStatusTag ?? rec.lifecycleTag ?? rec.voucherTag ?? '').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM' || tag === 'PDC') return true;
  if (rec.isOptional === true || rec.isMemorandum === true) return true;
  return false;
}

function classifyInwardVoucherType(
  v: AnkeVoucherRecord
): { isInward: boolean; label: 'Purchase' | 'Debit Note' | 'Credit Note'; sign: 1 | -1 } {
  const rec = v as Record<string, unknown>;
  const rawType = String(v.voucherType || rec.type || '').toUpperCase().replace(/[\s-]+/g, '_');

  if (rawType === 'F9_PURCHASE' || rawType === 'PURCHASE' || rawType === 'PURCHASE_INVOICE') {
    return { isInward: true, label: 'Purchase', sign: 1 };
  }
  if (
    rawType === 'DEBIT_NOTE' ||
    rawType === 'ALT_F5_DEBIT_NOTE' ||
    rawType === 'PURCHASE_RETURN' ||
    rawType === 'DN'
  ) {
    // Outward debit notes are sales-side; inward debit notes (default for Alt+F5 purchase return) reduce ITC
    const dir = String(rec.supplyDirection ?? rec.noteDirection ?? rec.direction ?? '').toUpperCase();
    if (dir === 'OUTWARD' || dir === 'SALES') {
      return { isInward: false, label: 'Debit Note', sign: -1 };
    }
    return { isInward: true, label: 'Debit Note', sign: -1 };
  }
  if (rawType === 'CREDIT_NOTE' || rawType === 'ALT_F6_CREDIT_NOTE' || rawType === 'CN') {
    // Only include Credit Notes explicitly tagged as INWARD / PURCHASE / SUPPLIER side
    const dir = String(rec.supplyDirection ?? rec.noteDirection ?? rec.direction ?? '').toUpperCase();
    if (dir === 'INWARD' || dir === 'PURCHASE' || dir === 'SUPPLIER') {
      return { isInward: true, label: 'Credit Note', sign: -1 };
    }
    return { isInward: false, label: 'Credit Note', sign: -1 };
  }
  return { isInward: false, label: 'Purchase', sign: 1 };
}

function extractBooksInwardRecords(
  vouchers: readonly AnkeVoucherRecord[],
  ledgers: readonly AnkeLedgerMasterRecord[],
  fromDate: string,
  toDate: string
): { records: AnkeGstr2bBooksRecord[]; excludedDraftCount: number } {
  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  const ledgerByName = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) {
    if (l.id) ledgerById.set(String(l.id), l);
    if (l.name) ledgerByName.set(String(l.name).trim().toLowerCase(), l);
  }

  const out: AnkeGstr2bBooksRecord[] = [];
  let excludedDraftCount = 0;

  for (const v of vouchers) {
    const cls = classifyInwardVoucherType(v);
    if (!cls.isInward) continue;

    const rec = v as Record<string, unknown>;
    const vDate = parsePortalDateToIso(v.date || rec.voucherDate) || String(v.date || '').slice(0, 10);
    if (vDate && (vDate < fromDate || vDate > toDate)) continue;

    if (isVoucherExcludedFromStatutoryBooks(v)) {
      excludedDraftCount += 1;
      continue;
    }

    const partyLedgerId = String(rec.partyLedgerId ?? v.partyLedgerId ?? '');
    const partyNameRaw = String(rec.partyLedgerName ?? rec.partyName ?? v.partyName ?? '');
    const matchedLedger =
      (partyLedgerId ? ledgerById.get(partyLedgerId) : undefined) ||
      (partyNameRaw ? ledgerByName.get(partyNameRaw.trim().toLowerCase()) : undefined);

    const supplierGstin = normalizeGstin(
      rec.partyGstin ?? rec.supplierGstin ?? v.partyGstin ?? matchedLedger?.gstin ?? ''
    );
    const supplierName =
      sanitizeGstr2bString(partyNameRaw || matchedLedger?.name || supplierGstin || 'Unknown Supplier');

    const supplierInvoiceNo = sanitizeGstr2bString(
      rec.supplierInvoiceNo ?? rec.supplierBillNo ?? rec.referenceNo ?? v.voucherNo ?? ''
    );
    const supplierInvoiceDate =
      parsePortalDateToIso(rec.supplierInvoiceDate ?? rec.referenceDate ?? vDate) || vDate;

    // Extract tax & taxable figures accurately from calculation / explicit fields / entries
    const calc = (rec.calculation && typeof rec.calculation === 'object'
      ? (rec.calculation as Record<string, unknown>)
      : null);

    let taxable = toSafeNum(
      calc?.taxableSubtotal ?? rec.taxableSubtotal ?? rec.taxableValue ?? rec.taxableAmount ?? 0
    );
    let igst = toSafeNum(calc?.igstTotal ?? rec.igstTotal ?? rec.igst ?? rec.inputIgst ?? 0);
    let cgst = toSafeNum(calc?.cgstTotal ?? rec.cgstTotal ?? rec.cgst ?? rec.inputCgst ?? 0);
    let sgst = toSafeNum(calc?.sgstTotal ?? rec.sgstTotal ?? rec.sgst ?? rec.inputSgst ?? 0);
    let cess = toSafeNum(calc?.cessTotal ?? rec.cessTotal ?? rec.cess ?? rec.inputCess ?? 0);
    let invVal = toSafeNum(
      calc?.grandTotal ?? rec.grandTotal ?? rec.invoiceValue ?? rec.totalAmount ?? v.totalDebit ?? 0
    );

    // Fallback: derive from double-entry postings if header tax totals were omitted
    if (taxable === 0 && igst === 0 && cgst === 0 && sgst === 0 && Array.isArray(v.entries)) {
      let igstP = 0;
      let cgstP = 0;
      let sgstP = 0;
      let cessP = 0;
      let purchaseP = 0;
      for (const e of v.entries) {
        const lname = String(e.ledgerName || '').toLowerCase();
        const amtP = toPaise(toSafeNum(e.amount));
        if (lname.includes('igst')) igstP += amtP;
        else if (lname.includes('cgst')) cgstP += amtP;
        else if (lname.includes('sgst') || lname.includes('utgst')) sgstP += amtP;
        else if (lname.includes('cess')) cessP += amtP;
        else if (
          lname.includes('purchase') ||
          lname.includes('expense') ||
          (cls.sign === 1 && e.side === 'Dr' && e.ledgerId !== partyLedgerId) ||
          (cls.sign === -1 && e.side === 'Cr' && e.ledgerId !== partyLedgerId)
        ) {
          if (!lname.includes('round off')) purchaseP += amtP;
        }
      }
      taxable = roundToPaise(purchaseP / 100);
      igst = roundToPaise(igstP / 100);
      cgst = roundToPaise(cgstP / 100);
      sgst = roundToPaise(sgstP / 100);
      cess = roundToPaise(cessP / 100);
    }

    const totalTaxAbs = addPaiseAmounts(igst, cgst, sgst, cess);
    if (invVal === 0) invVal = addPaiseAmounts(taxable, totalTaxAbs);

    const sign = cls.sign;
    const posCode =
      normalizeStateCode(rec.placeOfSupplyCode ?? rec.placeOfSupply ?? matchedLedger?.stateCode) ||
      (supplierGstin.length >= 2 ? normalizeStateCode(supplierGstin.slice(0, 2)) : '') ||
      '24';

    out.push({
      voucherId: String(v.id || ''),
      rawVoucherType: String(v.voucherType || 'F9_PURCHASE'),
      voucherTypeLabel: cls.label,
      voucherNo: sanitizeGstr2bString(v.voucherNo),
      supplierInvoiceNo,
      normalizedInvoiceNo: normalizeSupplierInvoiceNo(supplierInvoiceNo),
      invoiceDate: supplierInvoiceDate,
      voucherDate: vDate,
      partyLedgerId: partyLedgerId || matchedLedger?.id || '',
      supplierName,
      supplierGstin,
      placeOfSupplyCode: posCode,
      placeOfSupplyName: resolveStateLabel(posCode),
      reverseCharge: parseBooleanFlag(rec.isReverseCharge ?? rec.reverseCharge),
      isBlockedCredit17_5: parseBooleanFlag(rec.isBlockedCredit17_5 ?? rec.blockedCredit17_5),
      taxableValue: roundToPaise(Math.abs(taxable) * sign),
      igst: roundToPaise(Math.abs(igst) * sign),
      cgst: roundToPaise(Math.abs(cgst) * sign),
      sgst: roundToPaise(Math.abs(sgst) * sign),
      cess: roundToPaise(Math.abs(cess) * sign),
      totalTax: roundToPaise(Math.abs(totalTaxAbs) * sign),
      invoiceValue: roundToPaise(Math.abs(invVal) * sign),
    });
  }

  return { records: out, excludedDraftCount };
}

/**
 * Computes GSTR-3B Table 4 Eligible ITC Summary strictly excluding `REJECT`,
 * `PENDING` (carried forward to next tax period), Section 17(5) blocked credits,
 * and `BOOKS_ONLY_MISSING_IN_2B` Section 16(2)(aa) holds.
 */
export function computeEligibleGstr3bItc(
  rows: readonly AnkeGstr2bReconRow[]
): AnkeGstr3bTable4ItcSummary {
  const zeroBucket = () => ({ igst: 0, cgst: 0, sgst: 0, cess: 0, total: 0 });
  const addTo = (
    bucket: { igst: number; cgst: number; sgst: number; cess: number; total: number },
    igst: number,
    cgst: number,
    sgst: number,
    cess: number
  ) => {
    bucket.igst = addPaiseAmounts(bucket.igst, igst);
    bucket.cgst = addPaiseAmounts(bucket.cgst, cgst);
    bucket.sgst = addPaiseAmounts(bucket.sgst, sgst);
    bucket.cess = addPaiseAmounts(bucket.cess, cess);
    bucket.total = addPaiseAmounts(bucket.igst, bucket.cgst, bucket.sgst, bucket.cess);
  };

  const importOfGoods = zeroBucket();
  const inwardRcm = zeroBucket();
  const isdCredit = zeroBucket();
  const allOtherItc = zeroBucket();
  const ineligibleBlockedItc = zeroBucket();
  const imsPendingHoldItc = zeroBucket();
  const imsRejectedExcludedItc = zeroBucket();
  const section16_2_aaHoldItc = zeroBucket();
  const nextPeriodCarryForwardRecords: AnkeGstr2bPortalRecord[] = [];

  let acceptedCount = 0;
  let deemedAcceptedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  let blocked17_5Count = 0;
  let booksOnlyHoldCount = 0;

  for (const row of rows) {
    // 1. Books-only missing in 2B -> Section 16(2)(aa) hold (NOT claimable in 3B Table 4)
    if (row.status === 'BOOKS_ONLY_MISSING_IN_2B' && row.books) {
      booksOnlyHoldCount += 1;
      addTo(section16_2_aaHoldItc, row.books.igst, row.books.cgst, row.books.sgst, row.books.cess);
      continue;
    }

    const portal = row.portal;
    if (!portal) continue;

    // 2. IMS REJECT -> strictly excluded from current month's eligible GSTR-3B Table 4 ITC
    if (portal.imsAction === 'REJECT') {
      rejectedCount += 1;
      addTo(imsRejectedExcludedItc, portal.igst, portal.cgst, portal.sgst, portal.cess);
      continue;
    }

    // 3. IMS PENDING -> held out of current month & automatically carried forward to next period
    if (portal.imsAction === 'PENDING') {
      pendingCount += 1;
      addTo(imsPendingHoldItc, portal.igst, portal.cgst, portal.sgst, portal.cess);
      nextPeriodCarryForwardRecords.push(portal);
      continue;
    }

    // 4. Section 17(5) Blocked Credit or Portal ITC Unavailable ('N') -> Table 4(D)(1) Ineligible
    if (row.isBlockedCredit17_5 || portal.itcAvailable === 'N') {
      blocked17_5Count += 1;
      addTo(ineligibleBlockedItc, portal.igst, portal.cgst, portal.sgst, portal.cess);
      continue;
    }

    // 5. Eligible ITC (explicitly ACCEPT or GSTN deemed-accepted NO_ACTION)
    if (portal.imsAction === 'ACCEPT') acceptedCount += 1;
    else deemedAcceptedCount += 1;

    if (portal.section === 'IMPG' || portal.section === 'IMPGSEZ') {
      addTo(importOfGoods, portal.igst, portal.cgst, portal.sgst, portal.cess);
    } else if (portal.reverseCharge || row.books?.reverseCharge) {
      addTo(inwardRcm, portal.igst, portal.cgst, portal.sgst, portal.cess);
    } else if (portal.section === 'ISD') {
      addTo(isdCredit, portal.igst, portal.cgst, portal.sgst, portal.cess);
    } else {
      addTo(allOtherItc, portal.igst, portal.cgst, portal.sgst, portal.cess);
    }
  }

  const netEligibleItc = zeroBucket();
  addTo(netEligibleItc, importOfGoods.igst, importOfGoods.cgst, importOfGoods.sgst, importOfGoods.cess);
  addTo(netEligibleItc, inwardRcm.igst, inwardRcm.cgst, inwardRcm.sgst, inwardRcm.cess);
  addTo(netEligibleItc, isdCredit.igst, isdCredit.cgst, isdCredit.sgst, isdCredit.cess);
  addTo(netEligibleItc, allOtherItc.igst, allOtherItc.cgst, allOtherItc.sgst, allOtherItc.cess);

  return {
    importOfGoods,
    inwardRcm,
    isdCredit,
    allOtherItc,
    netEligibleItc,
    ineligibleBlockedItc,
    imsPendingHoldItc,
    imsRejectedExcludedItc,
    section16_2_aaHoldItc,
    nextPeriodCarryForwardRecords,
    counts: {
      acceptedCount,
      deemedAcceptedCount,
      pendingCount,
      rejectedCount,
      blocked17_5Count,
      booksOnlyHoldCount,
    },
  };
}

/**
 * 4-Way Automated Purchase & ITC Reconciliation Engine (`reconcileBooksWithGstr2b`).
 * Matches finalized inward vouchers against GSTR-2B / IMS records (plus carried-forward
 * PENDING records) by Supplier GSTIN + Normalized Invoice No. + FY to ₹0.01 precision.
 */
export function reconcileBooksWithGstr2b(
  input: ReconcileBooksWithGstr2bInput
): AnkeGstr2bReconSummary {
  const companyId = normalizeCompanyId(input.companyId);
  const fyKey = normalizeFyKey(input.fyKey);
  const monthIso = /^\d{4}-\d{2}$/.test(input.monthIso)
    ? input.monthIso
    : getLocalTodayIso().slice(0, 7);
  const returnPeriodMmYyyy = monthIsoToMmYyyy(monthIso);
  const { fromDate, toDate, label: periodLabel } = getMonthDateRange(monthIso);
  const tolerance = Math.max(0, roundToPaise(input.toleranceAmount ?? DEFAULT_ROUNDING_TOLERANCE));
  const tolerancePaise = toPaise(tolerance);

  const { records: booksRecords, excludedDraftCount } = extractBooksInwardRecords(
    input.vouchers || [],
    input.ledgers || [],
    fromDate,
    toDate
  );

  // Merge current period portal records + carried-forward PENDING records from earlier months
  const combinedPortalMap = new Map<string, AnkeGstr2bPortalRecord>();
  for (const cf of input.carriedForwardPendingRecords || []) {
    combinedPortalMap.set(cf.recordKey, {
      ...cf,
      carriedForwardFromPeriod: cf.carriedForwardFromPeriod || cf.returnPeriodMmYyyy,
    });
  }
  for (const pr of input.portalRecords || []) {
    combinedPortalMap.set(pr.recordKey, pr);
  }
  const allPortalRecords = Array.from(combinedPortalMap.values());

  // Build O(1) lookup index on Supplier GSTIN + Normalized Invoice No. (Rule 92)
  const portalQueueByMatchKey = new Map<string, AnkeGstr2bPortalRecord[]>();
  const makeMatchKey = (gstin: string, normInv: string): string =>
    `${normalizeGstin(gstin)}::${normalizeSupplierInvoiceNo(normInv)}`;

  for (const pr of allPortalRecords) {
    const mk = makeMatchKey(pr.supplierGstin, pr.normalizedInvoiceNo || pr.portalInvoiceNo);
    const list = portalQueueByMatchKey.get(mk) ?? [];
    list.push(pr);
    portalQueueByMatchKey.set(mk, list);
  }

  const matchedPortalKeys = new Set<string>();
  const rows: AnkeGstr2bReconRow[] = [];

  for (const bk of booksRecords) {
    const mk = makeMatchKey(bk.supplierGstin, bk.normalizedInvoiceNo);
    const candidates = portalQueueByMatchKey.get(mk) ?? [];
    const portalMatch = candidates.find((c) => !matchedPortalKeys.has(c.recordKey)) || null;

    if (!portalMatch) {
      rows.push({
        rowKey: `BOOKS::${bk.voucherId || bk.voucherNo}`,
        status: 'BOOKS_ONLY_MISSING_IN_2B',
        supplierGstin: bk.supplierGstin,
        supplierName: bk.supplierName,
        invoiceNo: bk.supplierInvoiceNo || bk.voucherNo,
        normalizedInvoiceNo: bk.normalizedInvoiceNo,
        invoiceDate: bk.invoiceDate,
        section: 'BOOKS_ONLY',
        books: bk,
        portal: null,
        taxableVariance: bk.taxableValue,
        igstVariance: bk.igst,
        cgstVariance: bk.cgst,
        sgstVariance: bk.sgst,
        cessVariance: bk.cess,
        totalTaxVariance: bk.totalTax,
        absVariance: Math.abs(bk.totalTax),
        mismatchReasons: ['Not uploaded/filed by supplier in GSTR-2B (Sec 16(2)(aa) ITC hold)'],
        section16_2_aaHold: true,
        imsAction: null,
        isCarriedForwardPending: false,
        isBlockedCredit17_5: bk.isBlockedCredit17_5,
        canCreatePurchaseVoucher: false,
      });
      continue;
    }

    matchedPortalKeys.add(portalMatch.recordKey);

    const taxableVariance = diffPaise(bk.taxableValue, portalMatch.taxableValue);
    const igstVariance = diffPaise(bk.igst, portalMatch.igst);
    const cgstVariance = diffPaise(bk.cgst, portalMatch.cgst);
    const sgstVariance = diffPaise(bk.sgst, portalMatch.sgst);
    const cessVariance = diffPaise(bk.cess, portalMatch.cess);
    const totalTaxVariance = diffPaise(bk.totalTax, portalMatch.totalTax);

    const mismatchReasons: string[] = [];

    // Check Date mismatch
    if (bk.invoiceDate && portalMatch.invoiceDate && bk.invoiceDate !== portalMatch.invoiceDate) {
      mismatchReasons.push(
        `Date mismatch (Books ${formatDisplayDate(bk.invoiceDate)} vs Portal ${formatDisplayDate(portalMatch.invoiceDate)})`
      );
    }

    // Check Tax Head mismatch (IGST vs CGST+SGST swap)
    const booksHasIgst = Math.abs(toPaise(bk.igst)) > 0;
    const booksHasCs = Math.abs(toPaise(bk.cgst)) > 0 || Math.abs(toPaise(bk.sgst)) > 0;
    const portalHasIgst = Math.abs(toPaise(portalMatch.igst)) > 0;
    const portalHasCs = Math.abs(toPaise(portalMatch.cgst)) > 0 || Math.abs(toPaise(portalMatch.sgst)) > 0;

    if ((booksHasIgst && portalHasCs && !portalHasIgst) || (booksHasCs && portalHasIgst && !portalHasCs)) {
      mismatchReasons.push('Tax Head mismatch (IGST vs CGST+SGST)');
    }

    // Check Taxable & Tax component variances against tolerance (±₹1.00 default)
    if (Math.abs(toPaise(taxableVariance)) > tolerancePaise) {
      mismatchReasons.push(`Taxable value differs by ${formatInrAmount(taxableVariance)}`);
    }
    if (Math.abs(toPaise(igstVariance)) > tolerancePaise) {
      mismatchReasons.push(`IGST differs by ${formatInrAmount(igstVariance)}`);
    }
    if (Math.abs(toPaise(cgstVariance)) > tolerancePaise) {
      mismatchReasons.push(`CGST differs by ${formatInrAmount(cgstVariance)}`);
    }
    if (Math.abs(toPaise(sgstVariance)) > tolerancePaise) {
      mismatchReasons.push(`SGST differs by ${formatInrAmount(sgstVariance)}`);
    }
    if (Math.abs(toPaise(cessVariance)) > tolerancePaise) {
      mismatchReasons.push(`Cess differs by ${formatInrAmount(cessVariance)}`);
    }

    const status: AnkeGstr2bReconStatus = mismatchReasons.length === 0 ? 'EXACT_MATCHED' : 'MISMATCH';
    const absVariance = roundToPaise(
      Math.max(
        Math.abs(totalTaxVariance),
        Math.abs(taxableVariance),
        Math.abs(igstVariance),
        Math.abs(cgstVariance),
        Math.abs(sgstVariance)
      )
    );

    rows.push({
      rowKey: `MATCH::${portalMatch.recordKey}`,
      status,
      supplierGstin: portalMatch.supplierGstin || bk.supplierGstin,
      supplierName: bk.supplierName || portalMatch.supplierName,
      invoiceNo: portalMatch.portalInvoiceNo || bk.supplierInvoiceNo,
      normalizedInvoiceNo: portalMatch.normalizedInvoiceNo,
      invoiceDate: portalMatch.invoiceDate || bk.invoiceDate,
      section: portalMatch.section,
      books: bk,
      portal: portalMatch,
      taxableVariance,
      igstVariance,
      cgstVariance,
      sgstVariance,
      cessVariance,
      totalTaxVariance,
      absVariance,
      mismatchReasons,
      section16_2_aaHold: false,
      imsAction: portalMatch.imsAction,
      isCarriedForwardPending: Boolean(portalMatch.carriedForwardFromPeriod),
      isBlockedCredit17_5: bk.isBlockedCredit17_5 || portalMatch.itcAvailable === 'N',
      canCreatePurchaseVoucher: false,
    });
  }

  // Remaining unmatched portal records -> PORTAL_ONLY_MISSING_IN_BOOKS
  for (const pr of allPortalRecords) {
    if (matchedPortalKeys.has(pr.recordKey)) continue;
    rows.push({
      rowKey: `PORTAL::${pr.recordKey}`,
      status: 'PORTAL_ONLY_MISSING_IN_BOOKS',
      supplierGstin: pr.supplierGstin,
      supplierName: pr.supplierName,
      invoiceNo: pr.portalInvoiceNo,
      normalizedInvoiceNo: pr.normalizedInvoiceNo,
      invoiceDate: pr.invoiceDate,
      section: pr.section,
      books: null,
      portal: pr,
      taxableVariance: roundToPaise(-pr.taxableValue),
      igstVariance: roundToPaise(-pr.igst),
      cgstVariance: roundToPaise(-pr.cgst),
      sgstVariance: roundToPaise(-pr.sgst),
      cessVariance: roundToPaise(-pr.cess),
      totalTaxVariance: roundToPaise(-pr.totalTax),
      absVariance: Math.abs(pr.totalTax),
      mismatchReasons: ['Present in GSTR-2B / IMS but not yet recorded in Company Books'],
      section16_2_aaHold: false,
      imsAction: pr.imsAction,
      isCarriedForwardPending: Boolean(pr.carriedForwardFromPeriod),
      isBlockedCredit17_5: pr.itcAvailable === 'N',
      canCreatePurchaseVoucher: true,
    });
  }

  // Sort: MISMATCH first, then PORTAL_ONLY, then BOOKS_ONLY, then EXACT_MATCHED
  const statusRank: Record<AnkeGstr2bReconStatus, number> = {
    MISMATCH: 0,
    PORTAL_ONLY_MISSING_IN_BOOKS: 1,
    BOOKS_ONLY_MISSING_IN_2B: 2,
    EXACT_MATCHED: 3,
  };
  rows.sort(
    (a, b) =>
      statusRank[a.status] - statusRank[b.status] ||
      a.invoiceDate.localeCompare(b.invoiceDate) ||
      a.invoiceNo.localeCompare(b.invoiceNo)
  );

  // Compute totals & GSTR-3B Table 4 Eligible ITC
  const gstr3bTable4 = computeEligibleGstr3bItc(rows);

  let booksTaxable = 0;
  let booksIgst = 0;
  let booksCgst = 0;
  let booksSgst = 0;
  let booksCess = 0;
  let portalTaxable = 0;
  let portalIgst = 0;
  let portalCgst = 0;
  let portalSgst = 0;
  let portalCess = 0;

  let exactMatched = 0;
  let mismatch = 0;
  let booksOnlyMissingIn2b = 0;
  let portalOnlyMissingInBooks = 0;
  let imsAccepted = 0;
  let imsPending = 0;
  let imsRejected = 0;
  let carriedForwardPending = 0;
  let mismatchVarianceSum = 0;

  for (const r of rows) {
    if (r.status === 'EXACT_MATCHED') exactMatched += 1;
    else if (r.status === 'MISMATCH') {
      mismatch += 1;
      mismatchVarianceSum = addPaiseAmounts(mismatchVarianceSum, Math.abs(r.totalTaxVariance));
    } else if (r.status === 'BOOKS_ONLY_MISSING_IN_2B') booksOnlyMissingIn2b += 1;
    else if (r.status === 'PORTAL_ONLY_MISSING_IN_BOOKS') portalOnlyMissingInBooks += 1;

    if (r.imsAction === 'ACCEPT') imsAccepted += 1;
    else if (r.imsAction === 'PENDING') imsPending += 1;
    else if (r.imsAction === 'REJECT') imsRejected += 1;
    if (r.isCarriedForwardPending) carriedForwardPending += 1;

    if (r.books) {
      booksTaxable = addPaiseAmounts(booksTaxable, r.books.taxableValue);
      booksIgst = addPaiseAmounts(booksIgst, r.books.igst);
      booksCgst = addPaiseAmounts(booksCgst, r.books.cgst);
      booksSgst = addPaiseAmounts(booksSgst, r.books.sgst);
      booksCess = addPaiseAmounts(booksCess, r.books.cess);
    }
    if (r.portal) {
      portalTaxable = addPaiseAmounts(portalTaxable, r.portal.taxableValue);
      portalIgst = addPaiseAmounts(portalIgst, r.portal.igst);
      portalCgst = addPaiseAmounts(portalCgst, r.portal.cgst);
      portalSgst = addPaiseAmounts(portalSgst, r.portal.sgst);
      portalCess = addPaiseAmounts(portalCess, r.portal.cess);
    }
  }

  const booksTotalItc = addPaiseAmounts(booksIgst, booksCgst, booksSgst, booksCess);
  const portalTotalItc = addPaiseAmounts(portalIgst, portalCgst, portalSgst, portalCess);
  const mismatchAndHoldItc = addPaiseAmounts(
    mismatchVarianceSum,
    gstr3bTable4.imsPendingHoldItc.total,
    gstr3bTable4.section16_2_aaHoldItc.total,
    gstr3bTable4.imsRejectedExcludedItc.total
  );

  return {
    companyId,
    companyName: input.companyName || 'Anke Cloud OS Company',
    companyGstin: normalizeGstin(input.companyGstin),
    companyStateCode: normalizeStateCode(input.companyStateCode) || '24',
    fyKey,
    monthIso,
    returnPeriodMmYyyy,
    periodLabel,
    toleranceAmount: tolerance,
    rows,
    counts: {
      totalRows: rows.length,
      exactMatched,
      mismatch,
      booksOnlyMissingIn2b,
      portalOnlyMissingInBooks,
      imsAccepted,
      imsPending,
      imsRejected,
      carriedForwardPending,
      excludedDraftCount,
    },
    totals: {
      booksTaxable,
      booksIgst,
      booksCgst,
      booksSgst,
      booksCess,
      booksTotalItc,
      portalTaxable,
      portalIgst,
      portalCgst,
      portalSgst,
      portalCess,
      portalTotalItc,
      acceptedEligibleItc: gstr3bTable4.netEligibleItc.total,
      mismatchAndHoldItc,
    },
    gstr3bTable4,
    generatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 6. One-Key `[B] Create Purchase Voucher` Prefill & Exports (IMS JSON + CSV)
// ============================================================================

/**
 * Builds a pre-filled `F9: Purchase` voucher draft (`ACCOUNTING_INVOICE` mode)
 * from a `PORTAL_ONLY_MISSING_IN_BOOKS` GSTR-2B / IMS record so the operator
 * can save it in one keystroke via `openSalesOrPurchaseInvoiceScreen`.
 */
export function buildPurchaseVoucherPrefillFromPortalRecord(
  portal: AnkeGstr2bPortalRecord,
  ledgers: readonly AnkeLedgerMasterRecord[] = [],
  companyStateCode = '24'
): Partial<AnkeInvoiceDraft> {
  const matchedSupplier = ledgers.find((l) => {
    if (portal.supplierGstin && normalizeGstin(l.gstin) === portal.supplierGstin) return true;
    return l.name.trim().toLowerCase() === portal.supplierName.trim().toLowerCase();
  });

  const purchaseLedger = ledgers.find((l) =>
    /purchase/i.test(l.name) || /purchase/i.test(String(l.groupName || ''))
  );

  const isInterState = Math.abs(portal.igst) > 0 && Math.abs(portal.cgst) === 0 && Math.abs(portal.sgst) === 0;
  const posCode =
    portal.placeOfSupplyCode ||
    (isInterState ? (companyStateCode === '24' ? '27' : '24') : companyStateCode);

  const gstRate = normalizeGstRate(portal.gstRate);
  const absTaxable = Math.abs(portal.taxableValue);

  const line: AnkeInvoiceLineItem = {
    id: `ims_line_${Date.now().toString(36)}`,
    itemId: '',
    itemName: `Purchase against ${portal.portalInvoiceNo}`,
    ledgerId: purchaseLedger?.id || '',
    ledgerName: purchaseLedger?.name || 'Purchase Account',
    hsnSac: '',
    enableQuantity: false,
    enableGst: Math.abs(portal.totalTax) > 0 || gstRate > 0,
    qty: 1,
    unit: 'NOS',
    rate: absTaxable,
    discountPct: 0,
    gstRate,
    vatRate: 0,
  };

  return {
    voucherType: 'F9_PURCHASE',
    invoiceMode: 'ACCOUNTING_INVOICE',
    date: portal.invoiceDate || getLocalTodayIso(),
    supplierInvoiceNo: portal.portalInvoiceNo,
    supplierInvoiceDate: portal.invoiceDate || getLocalTodayIso(),
    partyLedgerId: matchedSupplier?.id || '',
    partyLedgerName: matchedSupplier?.name || portal.supplierName,
    partyGstin: portal.supplierGstin,
    placeOfSupplyCode: posCode,
    tradeLedgerId: purchaseLedger?.id || '',
    tradeLedgerName: purchaseLedger?.name || 'Purchase Account',
    isReverseCharge: portal.reverseCharge,
    isBlockedCredit17_5: portal.itcAvailable === 'N',
    lines: [line],
    narration: `Imported from GSTR-2B/IMS (${portal.section}) — Inv ${portal.portalInvoiceNo} dt. ${formatDisplayDate(portal.invoiceDate)} | Portal Tax: IGST ${formatInrAmount(portal.igst)}, CGST ${formatInrAmount(portal.cgst)}, SGST ${formatInrAmount(portal.sgst)}`,
  };
}

/**
 * Generates Official GST Portal `IMS Action JSON` payload (`IMS_<GSTIN>_<MMYYYY>.json`)
 * reflecting every `ACCEPT` (`A`), `REJECT` (`R`), and `PENDING` (`P`) action.
 */
export function buildImsActionPortalJson(summary: AnkeGstr2bReconSummary): {
  filename: string;
  payload: Record<string, unknown>;
  jsonString: string;
  actionedCount: number;
} {
  const b2b: Array<Record<string, unknown>> = [];
  const b2ba: Array<Record<string, unknown>> = [];
  const cdnr: Array<Record<string, unknown>> = [];
  const cdnra: Array<Record<string, unknown>> = [];
  let actionedCount = 0;

  for (const row of summary.rows) {
    const p = row.portal;
    if (!p) continue;
    const actionCode = imsActionToPortalCode(p.imsAction);
    if (p.imsAction !== 'NO_ACTION') actionedCount += 1;

    const entry: Record<string, unknown> = {
      stin: p.supplierGstin,
      inum: p.portalInvoiceNo,
      idt: formatIsoToPortalDate(p.invoiceDate),
      pos: p.placeOfSupplyCode,
      rev: p.reverseCharge ? 'Y' : 'N',
      txval: roundToPaise(Math.abs(p.taxableValue)),
      igst: roundToPaise(Math.abs(p.igst)),
      cgst: roundToPaise(Math.abs(p.cgst)),
      sgst: roundToPaise(Math.abs(p.sgst)),
      cess: roundToPaise(Math.abs(p.cess)),
      val: roundToPaise(Math.abs(p.invoiceValue)),
      action: actionCode,
      remarks: p.imsRemarks || undefined,
    };

    if (p.section === 'B2BA') b2ba.push(entry);
    else if (p.section === 'CDNR') {
      cdnr.push({
        ...entry,
        ntnum: p.portalInvoiceNo,
        ntty: p.docType === 'DEBIT_NOTE' ? 'D' : 'C',
      });
    } else if (p.section === 'CDNRA') {
      cdnra.push({
        ...entry,
        ntnum: p.portalInvoiceNo,
        ntty: p.docType === 'DEBIT_NOTE' ? 'D' : 'C',
      });
    } else {
      b2b.push(entry);
    }
  }

  const payload: Record<string, unknown> = {
    gstin: summary.companyGstin || 'UNCONFIGURED',
    rtnprd: summary.returnPeriodMmYyyy,
    generatedBy: 'Anke Cloud OS',
    imsdata: {
      b2b,
      b2ba,
      cdnr,
      cdnra,
    },
    gstr3bTable4EligibleItc: summary.gstr3bTable4.netEligibleItc,
  };

  const gstinPart = summary.companyGstin || summary.companyId;
  return {
    filename: `IMS_${gstinPart}_${summary.returnPeriodMmYyyy}.json`,
    payload,
    jsonString: JSON.stringify(payload, null, 2),
    actionedCount,
  };
}

/**
 * Generates Rule 91 sanitized CSV for Supplier Follow-Up (`BOOKS_ONLY_MISSING_IN_2B`
 * and `MISMATCH` invoices, plus optional full reconciliation export).
 */
export function buildSupplierFollowUpCsv(
  summary: AnkeGstr2bReconSummary,
  includeAllRows = false
): string {
  const header = [
    'Status',
    'Supplier GSTIN',
    'Supplier Name',
    'Invoice No',
    'Invoice Date',
    'Books Taxable',
    'Books IGST',
    'Books CGST',
    'Books SGST',
    'Portal 2B Taxable',
    'Portal 2B IGST',
    'Portal 2B CGST',
    'Portal 2B SGST',
    'Tax Variance (Books - 2B)',
    'IMS Action',
    'Action Required / Discrepancy',
  ];

  const targetRows = includeAllRows
    ? summary.rows
    : summary.rows.filter(
        (r) => r.status === 'BOOKS_ONLY_MISSING_IN_2B' || r.status === 'MISMATCH'
      );

  const lines: string[] = [header.map(sanitizeCsvCell).join(',')];
  for (const r of targetRows) {
    lines.push(
      [
        r.status,
        r.supplierGstin,
        r.supplierName,
        r.invoiceNo,
        formatDisplayDate(r.invoiceDate),
        (r.books?.taxableValue ?? 0).toFixed(2),
        (r.books?.igst ?? 0).toFixed(2),
        (r.books?.cgst ?? 0).toFixed(2),
        (r.books?.sgst ?? 0).toFixed(2),
        (r.portal?.taxableValue ?? 0).toFixed(2),
        (r.portal?.igst ?? 0).toFixed(2),
        (r.portal?.cgst ?? 0).toFixed(2),
        (r.portal?.sgst ?? 0).toFixed(2),
        r.totalTaxVariance.toFixed(2),
        r.imsAction ?? 'N/A',
        r.mismatchReasons.join('; ') || 'Matched',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 7. Vault Loader for Company, Ledgers, Vouchers & Encrypted `gst_2b_ims`
// ============================================================================

async function loadReconVaultData(
  companyId: string,
  options: {
    fyKey?: string;
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
  }
): Promise<{
  company: AnkeCompanyRecord;
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
  imsVaultFile: AnkeGst2bImsVaultFile;
  fyKey: string;
}> {
  const vault = options.vault ?? ankeVaultEngine;
  const cid = normalizeCompanyId(companyId);
  const pass = options.passphraseOrCompanyKey ?? cid;
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(getLocalTodayIso()).fyKey;

  const activeCtx = getActiveCompanyContext();
  const initialStateCode = normalizeStateCode(activeCtx?.stateCode) || '24';
  let companyRecord: AnkeCompanyRecord = {
    id: cid,
    companyId: cid,
    name: activeCtx?.name || 'Anke Cloud OS Company',
    gstin: activeCtx?.gstin || '',
    stateCode: initialStateCode,
    state: findIndianGstState(initialStateCode)?.name || 'Gujarat',
  };

  try {
    const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(cid, 'company', {
      passphraseOrCompanyKey: pass,
    });
    if (companyFile?.company) {
      companyRecord = {
        ...companyRecord,
        ...(companyFile.company as unknown as AnkeCompanyRecord),
      };
    }
  } catch {
    // Active context fallback
  }

  let ledgers: AnkeLedgerMasterRecord[] = [];
  try {
    const ledgerResult = await loadAllLedgers(cid, { vault, passphraseOrCompanyKey: pass });
    ledgers = Array.isArray(ledgerResult?.ledgers) ? ledgerResult.ledgers : [];
  } catch {
    try {
      const mastersFile = await vault.loadVaultPartition<AnkeMastersFile>(cid, 'masters', {
        passphraseOrCompanyKey: pass,
      });
      if (Array.isArray(mastersFile?.ledgers)) {
        ledgers = mastersFile.ledgers as unknown as AnkeLedgerMasterRecord[];
      }
    } catch {
      ledgers = [];
    }
  }

  let vouchers: AnkeVoucherRecord[] = [];
  try {
    const vf = await vault.loadVaultPartition<AnkeVouchersFile>(cid, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: pass,
    });
    if (Array.isArray(vf?.vouchers)) {
      vouchers = vf.vouchers as unknown as AnkeVoucherRecord[];
    }
  } catch {
    vouchers = [];
  }

  const imsVaultFile = await loadGstr2bImsVaultFile(cid, {
    fyKey,
    vault,
    passphraseOrCompanyKey: pass,
  });

  return { company: companyRecord, ledgers, vouchers, imsVaultFile, fyKey };
}

// ============================================================================
// 8. Full-Width Interactive `GSTR-2B` & `IMS` Reconciliation Screen
// ============================================================================

export async function openGstr2bImsReconciliationScreen(
  container: HTMLElement,
  options: OpenGstr2bImsScreenOptions
): Promise<AnkeGstr2bImsScreenHandle> {
  const companyId = normalizeCompanyId(options.companyId);
  const todayIso = getLocalTodayIso();
  let activeFyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(todayIso).fyKey;
  let companyName = options.companyName || 'Anke Cloud OS Company';
  let companyGstin = normalizeGstin(options.companyGstin);
  let companyStateCode = normalizeStateCode(options.companyStateCode) || '24';

  const fyMonths = () => getFyMonthOptions(activeFyKey);
  let activeMonthIso =
    options.monthIso ||
    (fyMonths().find((m) => m.monthIso === todayIso.slice(0, 7))?.monthIso ?? fyMonths()[0].monthIso);
  let toleranceAmount = roundToPaise(options.toleranceAmount ?? DEFAULT_ROUNDING_TOLERANCE);

  let filterView: AnkeGstr2bFilterView = 'ALL';
  let searchQuery = '';
  let highlightedIndex = 0;

  let showPeriodBar = false;
  let showFyBar = false;
  let isFilterDrawerOpen = false;
  let inspectedRowKey: string | null = null;
  let destroyed = false;

  let cachedLedgers: AnkeLedgerMasterRecord[] = [];
  let cachedVouchers: AnkeVoucherRecord[] = [];
  let imsVaultFile: AnkeGst2bImsVaultFile = createEmptyGst2bImsVaultFile(companyId, activeFyKey);
  let currentSummary: AnkeGstr2bReconSummary | null = null;

  let shellHandles: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<AnkeGstr2bReconRow> | null = null;
  let keyboardHandle: AnkeKeyboardController | null = null;
  let drawerEl: HTMLElement | null = null;
  let unmountDrawerCleanup: (() => void) | null = null;

  const fmtAmt = (n: number): string => formatInrAmount(n);

  async function fetchVaultData(): Promise<void> {
    if (options.preloadedVouchers || options.preloadedPortalRecords) {
      cachedVouchers = options.preloadedVouchers ? [...options.preloadedVouchers] : [];
      cachedLedgers = options.preloadedLedgers ? [...options.preloadedLedgers] : [];
      const mmYyyy = monthIsoToMmYyyy(activeMonthIso);
      if (options.preloadedPortalRecords) {
        imsVaultFile.periods[mmYyyy] = {
          returnPeriodMmYyyy: mmYyyy,
          monthIso: activeMonthIso,
          lastImportedAt: new Date().toISOString(),
          sourceFormat: 'GSTR2B_JSON',
          records: [...options.preloadedPortalRecords],
        };
      }
      return;
    }

    const loaded = await loadReconVaultData(companyId, {
      fyKey: activeFyKey,
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    cachedLedgers = loaded.ledgers;
    cachedVouchers = loaded.vouchers;
    imsVaultFile = loaded.imsVaultFile;
    activeFyKey = loaded.fyKey;
    if (loaded.company.name && !options.companyName) companyName = loaded.company.name;
    if (loaded.company.gstin && !options.companyGstin) {
      companyGstin = normalizeGstin(loaded.company.gstin);
    }
    if (!options.companyStateCode) {
      companyStateCode =
        normalizeStateCode(loaded.company.stateCode || loaded.company.state) ||
        (companyGstin.length >= 2 ? normalizeStateCode(companyGstin.slice(0, 2)) : '') ||
        '24';
    }
  }

  function recompute(): AnkeGstr2bReconSummary {
    const mmYyyy = monthIsoToMmYyyy(activeMonthIso);
    const periodStore = imsVaultFile.periods[mmYyyy];
    const portalRecords = periodStore ? periodStore.records : [];
    const carriedForward = collectCarriedForwardPendingRecords(imsVaultFile, activeMonthIso);

    currentSummary = reconcileBooksWithGstr2b({
      companyId,
      companyName,
      companyGstin,
      companyStateCode,
      fyKey: activeFyKey,
      monthIso: activeMonthIso,
      vouchers: cachedVouchers,
      ledgers: cachedLedgers,
      portalRecords,
      carriedForwardPendingRecords: carriedForward,
      toleranceAmount,
    });
    return currentSummary;
  }

  function getFilteredRows(summary: AnkeGstr2bReconSummary): AnkeGstr2bReconRow[] {
    let base = summary.rows;
    switch (filterView) {
      case 'EXACT_MATCHED':
        base = base.filter((r) => r.status === 'EXACT_MATCHED');
        break;
      case 'MISMATCH':
        base = base.filter((r) => r.status === 'MISMATCH');
        break;
      case 'BOOKS_ONLY_MISSING_IN_2B':
        base = base.filter((r) => r.status === 'BOOKS_ONLY_MISSING_IN_2B');
        break;
      case 'PORTAL_ONLY_MISSING_IN_BOOKS':
        base = base.filter((r) => r.status === 'PORTAL_ONLY_MISSING_IN_BOOKS');
        break;
      case 'IMS_PENDING':
        base = base.filter((r) => r.imsAction === 'PENDING');
        break;
      case 'IMS_REJECTED':
        base = base.filter((r) => r.imsAction === 'REJECT');
        break;
      default:
        break;
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.supplierName.toLowerCase().includes(q) ||
        r.supplierGstin.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q) ||
        r.normalizedInvoiceNo.toLowerCase().includes(q) ||
        r.mismatchReasons.some((m) => m.toLowerCase().includes(q))
    );
  }

  function getActiveRow(): AnkeGstr2bReconRow | null {
    const summary = currentSummary ?? recompute();
    const visible = getFilteredRows(summary);
    if (inspectedRowKey) {
      return visible.find((r) => r.rowKey === inspectedRowKey) ?? summary.rows.find((r) => r.rowKey === inspectedRowKey) ?? null;
    }
    if (visible.length === 0) return null;
    const idx = Math.max(0, Math.min(visible.length - 1, highlightedIndex));
    return visible[idx] ?? null;
  }

  async function applyImsActionToActiveRow(action: AnkeImsAction): Promise<void> {
    const row = getActiveRow();
    if (!row || !row.portal) {
      showToast('Select a GSTR-2B / IMS invoice row to apply Accept, Reject, or Pending.', 'warning', 2000);
      return;
    }
    const mmYyyy = monthIsoToMmYyyy(activeMonthIso);
    const res = setImsInvoiceAction(imsVaultFile, row.portal.recordKey, action, {
      returnPeriodMmYyyy: mmYyyy,
    });
    if (!res.updated) {
      // Handle preloaded / ephemeral record update
      row.portal.imsAction = action;
    } else if (!options.preloadedPortalRecords) {
      try {
        await saveGstr2bImsVaultFile(companyId, imsVaultFile, {
          vault: options.vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        });
      } catch {
        // Offline memory updated; warn gently
      }
    }
    recompute();
    const actionText =
      action === 'ACCEPT'
        ? 'Accepted into Eligible GSTR-3B Table 4 ITC'
        : action === 'PENDING'
        ? 'Marked Pending (auto-carried forward to next tax period)'
        : 'Rejected (excluded from current month Eligible ITC)';
    showToast(`${row.invoiceNo}: ${actionText}.`, action === 'REJECT' ? 'warning' : 'success', 2000);
    if (isFilterDrawerOpen) renderFilterDrawerContent();
    renderWorkspace();
  }

  async function handleCreateMissingPurchase(rowOverride?: AnkeGstr2bReconRow | null): Promise<void> {
    const row = rowOverride ?? getActiveRow();
    if (!row || !row.portal) {
      showToast('Select a Portal-Only invoice missing in Books to create a Purchase Voucher.', 'warning', 2000);
      return;
    }
    const prefill = buildPurchaseVoucherPrefillFromPortalRecord(
      row.portal,
      cachedLedgers,
      companyStateCode
    );
    if (options.onCreatePurchaseVoucher) {
      options.onCreatePurchaseVoucher(prefill);
      showToast(`Opening F9: Purchase pre-filled for ${row.portal.portalInvoiceNo}.`, 'info', 2000);
      return;
    }

    // Fallback: open `openSalesOrPurchaseInvoiceScreen` directly inside this container
    showToast(`Opening F9: Purchase pre-filled for ${row.portal.portalInvoiceNo}.`, 'info', 2000);
    await openSalesOrPurchaseInvoiceScreen(container, {
      companyId,
      companyName,
      voucherType: 'F9_PURCHASE',
      initialMode: 'ACCOUNTING_INVOICE',
      initialDraft: prefill,
      fyKey: activeFyKey,
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      onSaved: async () => {
        await fetchVaultData();
        recompute();
        renderWorkspace();
      },
      onClose: () => {
        renderWorkspace();
      },
    });
  }

  async function importPayloadAction(
    rawText: string,
    formatHint: 'AUTO' | 'JSON' | 'CSV' = 'AUTO'
  ): Promise<ImportGstr2bOrImsResult> {
    const result = await importGstr2bOrImsData({
      companyId,
      rawInput: rawText,
      formatHint,
      fyKey: activeFyKey,
      monthIso: activeMonthIso,
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipPersist: Boolean(options.preloadedPortalRecords),
    });

    imsVaultFile = result.vaultFile;
    activeMonthIso = result.monthIso;
    activeFyKey = result.fyKey;
    recompute();
    if (isFilterDrawerOpen) renderFilterDrawerContent();
    renderWorkspace();

    if (result.totalInPeriod > 0) {
      showToast(
        `Imported ${result.importedCount} new / ${result.updatedCount} updated ${result.detectedFormat.replace('_', ' ')} invoice(s) into encrypted vault.`,
        'success',
        2000
      );
    } else {
      showToast(result.warnings[0] || 'No valid GSTR-2B or IMS rows found in file.', 'warning', 2000);
    }
    return result;
  }

  function exportImsJsonAction(): void {
    const summary = currentSummary ?? recompute();
    const out = buildImsActionPortalJson(summary);
    triggerBlobDownload(out.filename, out.jsonString, 'application/json;charset=utf-8;');
    showToast(`Exported ${out.filename} (${out.actionedCount} IMS actioned invoice(s)).`, 'success', 2000);
  }

  function exportFollowUpCsvAction(includeAll = false): void {
    const summary = currentSummary ?? recompute();
    const csv = buildSupplierFollowUpCsv(summary, includeAll);
    const prefix = includeAll ? 'GSTR2B_FullRecon' : 'GSTR2B_SupplierFollowUp';
    const filename = `${prefix}_${summary.companyGstin || summary.companyId}_${summary.returnPeriodMmYyyy}.csv`;
    triggerBlobDownload(filename, csv, 'text/csv;charset=utf-8;');
    showToast(`Sanitized CSV exported (${filename}).`, 'success', 2000);
  }

  function printSummaryAction(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('Opened A4 GSTR-2B & IMS Reconciliation print preview.', 'info', 2000);
  }

  // --- Unified 260px Magic Right Rail & State D Frosted Blur Drawer ---

  function ensureFilterDrawerMounted(): void {
    if (drawerEl) return;
    const panel = document.createElement('aside');
    panel.className = 'anke-gstr2b-drawer is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'GSTR-2B & IMS Import, Filter & Export Controls');
    panel.setAttribute('aria-hidden', 'true');
    drawerEl = panel;
    unmountDrawerCleanup = mountAnkeMagicRailDrawer(panel, container);
  }

  function closeFilterDrawer(): void {
    isFilterDrawerOpen = false;
    if (drawerEl) {
      drawerEl.classList.add('is-hidden');
      drawerEl.setAttribute('aria-hidden', 'true');
      syncAnkeMagicRailDrawerState();
    }
    syncMagicRailActions();
  }

  function openFilterDrawer(focusImport = false): void {
    isFilterDrawerOpen = true;
    ensureFilterDrawerMounted();
    if (drawerEl) {
      renderFilterDrawerContent();
      drawerEl.classList.remove('is-hidden');
      drawerEl.setAttribute('aria-hidden', 'false');
      syncAnkeMagicRailDrawerState();
      if (focusImport) {
        drawerEl.querySelector<HTMLElement>('[data-gstr2b-drawer="file-btn"]')?.focus();
      } else {
        drawerEl.querySelector<HTMLElement>('input, select, button')?.focus();
      }
    }
    syncMagicRailActions();
  }

  function toggleFilterDrawer(): void {
    if (isFilterDrawerOpen) closeFilterDrawer();
    else openFilterDrawer(false);
  }

  function renderFilterDrawerContent(): void {
    if (!drawerEl) return;
    const summary = currentSummary ?? recompute();
    const t4 = summary.gstr3bTable4;

    const filterButtons: Array<{ id: AnkeGstr2bFilterView; label: string; count: number }> = [
      { id: 'ALL', label: 'All Records', count: summary.counts.totalRows },
      { id: 'EXACT_MATCHED', label: 'Exact Matched', count: summary.counts.exactMatched },
      { id: 'MISMATCH', label: 'Mismatch', count: summary.counts.mismatch },
      { id: 'BOOKS_ONLY_MISSING_IN_2B', label: 'Missing in 2B (Books Only)', count: summary.counts.booksOnlyMissingIn2b },
      { id: 'PORTAL_ONLY_MISSING_IN_BOOKS', label: 'Missing in Books (Portal Only)', count: summary.counts.portalOnlyMissingInBooks },
      { id: 'IMS_PENDING', label: 'IMS Pending (Carry Forward)', count: summary.counts.imsPending },
      { id: 'IMS_REJECTED', label: 'IMS Rejected', count: summary.counts.imsRejected },
    ];

    drawerEl.innerHTML = `
      <div class="anke-gstr2b-drawer-head">
        <div>
          <div class="anke-gstr2b-drawer-kicker">GSTR-2B &amp; IMS CONTROLS</div>
          <h3 class="anke-gstr2b-drawer-title">Import, Filters &amp; Exports</h3>
        </div>
        <button type="button" class="anke-gstr2b-drawer-close" data-gstr2b-drawer="close" title="Close (Esc)">✕</button>
      </div>

      <div class="anke-gstr2b-drawer-body">
        <div class="anke-gstr2b-field">
          <span class="anke-gstr2b-label">Import Official 2B JSON / IMS CSV</span>
          <input type="file" accept=".json,.csv,application/json,text/csv" class="anke-gstr2b-hidden-input" data-gstr2b-drawer="file-input" />
          <button type="button" class="anke-gstr2b-primary-btn" data-gstr2b-drawer="file-btn">Upload GSTR-2B JSON / IMS CSV</button>
          <textarea
            class="anke-gstr2b-textarea"
            rows="3"
            placeholder="Or paste GSTR-2B JSON / IMS CSV text here..."
            data-gstr2b-drawer="paste-area"
          ></textarea>
          <button type="button" class="anke-gstr2b-secondary-btn" data-gstr2b-drawer="paste-import">Parse &amp; Save Pasted Data</button>
        </div>

        <div class="anke-gstr2b-field">
          <span class="anke-gstr2b-label">Reconciliation Status Filter</span>
          <div class="anke-gstr2b-filter-stack">
            ${filterButtons
              .map(
                (fb) => `
                <button type="button" class="anke-gstr2b-filter-btn ${filterView === fb.id ? 'is-active' : ''}" data-gstr2b-filter="${fb.id}">
                  <span>${escapeAnkeHtml(fb.label)}</span>
                  <span class="anke-gstr2b-mono">${fb.count}</span>
                </button>`
              )
              .join('')}
          </div>
        </div>

        <div class="anke-gstr2b-field">
          <label class="anke-gstr2b-label" for="anke-gstr2b-tol-sel">Rounding Tolerance</label>
          <select id="anke-gstr2b-tol-sel" class="anke-gstr2b-input" data-gstr2b-drawer="tolerance">
            <option value="0" ${toleranceAmount === 0 ? 'selected' : ''}>Exact (±₹0.00)</option>
            <option value="1" ${toleranceAmount === 1 ? 'selected' : ''}>Standard (±₹1.00)</option>
            <option value="5" ${toleranceAmount === 5 ? 'selected' : ''}>Relaxed (±₹5.00)</option>
            <option value="10" ${toleranceAmount === 10 ? 'selected' : ''}>Broad (±₹10.00)</option>
          </select>
        </div>

        <div class="anke-gstr2b-field">
          <label class="anke-gstr2b-label" for="anke-gstr2b-search">Search Supplier / GSTIN / Invoice</label>
          <input
            id="anke-gstr2b-search"
            type="text"
            class="anke-gstr2b-input"
            placeholder="Filter supplier or invoice..."
            value="${escapeAnkeHtml(searchQuery)}"
            data-gstr2b-drawer="search"
          />
        </div>

        <div class="anke-gstr2b-3b-box">
          <div class="anke-gstr2b-label">GSTR-3B Table 4 Eligible ITC</div>
          <div class="anke-gstr2b-3b-row"><span>4(A)(1) Import of Goods</span><strong class="anke-gstr2b-mono">${fmtAmt(t4.importOfGoods.total)}</strong></div>
          <div class="anke-gstr2b-3b-row"><span>4(A)(3) Inward RCM</span><strong class="anke-gstr2b-mono">${fmtAmt(t4.inwardRcm.total)}</strong></div>
          <div class="anke-gstr2b-3b-row"><span>4(A)(4) ISD Credit</span><strong class="anke-gstr2b-mono">${fmtAmt(t4.isdCredit.total)}</strong></div>
          <div class="anke-gstr2b-3b-row"><span>4(A)(5) All Other ITC</span><strong class="anke-gstr2b-mono">${fmtAmt(t4.allOtherItc.total)}</strong></div>
          <div class="anke-gstr2b-3b-row is-total"><span>Net Eligible ITC</span><strong class="anke-gstr2b-mono">${fmtAmt(t4.netEligibleItc.total)}</strong></div>
          <div class="anke-gstr2b-3b-row is-hold"><span>4(D)(1) Blocked 17(5)</span><span class="anke-gstr2b-mono">${fmtAmt(t4.ineligibleBlockedItc.total)}</span></div>
          <div class="anke-gstr2b-3b-row is-hold"><span>IMS Pending Carry-Fwd</span><span class="anke-gstr2b-mono">${fmtAmt(t4.imsPendingHoldItc.total)}</span></div>
        </div>

        <div class="anke-gstr2b-drawer-actions">
          <button type="button" class="anke-gstr2b-primary-btn" data-gstr2b-drawer="export-ims-json">Export IMS Action JSON (Alt+J)</button>
          <button type="button" class="anke-gstr2b-secondary-btn" data-gstr2b-drawer="export-followup-csv">Supplier Follow-Up CSV (Alt+E)</button>
          <button type="button" class="anke-gstr2b-secondary-btn" data-gstr2b-drawer="export-all-csv">Full Reconciliation CSV</button>
          <button type="button" class="anke-gstr2b-secondary-btn" data-gstr2b-drawer="print">Print A4 Summary (Ctrl+P)</button>
        </div>
      </div>
    `;

    drawerEl.querySelector('[data-gstr2b-drawer="close"]')?.addEventListener('click', closeFilterDrawer);
    const fileInput = drawerEl.querySelector<HTMLInputElement>('[data-gstr2b-drawer="file-input"]');
    drawerEl.querySelector('[data-gstr2b-drawer="file-btn"]')?.addEventListener('click', () => {
      fileInput?.click();
    });
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      const hint = file.name.toLowerCase().endsWith('.csv') ? 'CSV' : 'AUTO';
      await importPayloadAction(text, hint);
      fileInput.value = '';
    });
    drawerEl.querySelector('[data-gstr2b-drawer="paste-import"]')?.addEventListener('click', async () => {
      const area = drawerEl?.querySelector<HTMLTextAreaElement>('[data-gstr2b-drawer="paste-area"]');
      const txt = area?.value.trim() || '';
      if (!txt) {
        showToast('Paste GSTR-2B JSON or IMS CSV text before importing.', 'warning', 2000);
        return;
      }
      await importPayloadAction(txt, 'AUTO');
      if (area) area.value = '';
    });
    drawerEl.querySelectorAll<HTMLButtonElement>('[data-gstr2b-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterView = (btn.dataset.gstr2bFilter as AnkeGstr2bFilterView) || 'ALL';
        highlightedIndex = 0;
        renderFilterDrawerContent();
        renderWorkspace();
      });
    });
    drawerEl.querySelector<HTMLSelectElement>('[data-gstr2b-drawer="tolerance"]')?.addEventListener('change', (ev) => {
      toleranceAmount = roundToPaise(Number((ev.target as HTMLSelectElement).value) || 0);
      recompute();
      renderFilterDrawerContent();
      renderWorkspace();
    });
    drawerEl.querySelector<HTMLInputElement>('[data-gstr2b-drawer="search"]')?.addEventListener('input', (ev) => {
      searchQuery = (ev.target as HTMLInputElement).value;
      highlightedIndex = 0;
      renderWorkspace();
    });
    drawerEl.querySelector('[data-gstr2b-drawer="export-ims-json"]')?.addEventListener('click', exportImsJsonAction);
    drawerEl.querySelector('[data-gstr2b-drawer="export-followup-csv"]')?.addEventListener('click', () =>
      exportFollowUpCsvAction(false)
    );
    drawerEl.querySelector('[data-gstr2b-drawer="export-all-csv"]')?.addEventListener('click', () =>
      exportFollowUpCsvAction(true)
    );
    drawerEl.querySelector('[data-gstr2b-drawer="print"]')?.addEventListener('click', printSummaryAction);
  }

  function syncMagicRailActions(): void {
    const actions: AnkeMagicRailAction[] = [
      {
        id: 'gstr2b-period',
        shortcut: 'F2',
        label: `Period (${getMonthDateRange(activeMonthIso).label})`,
        active: showPeriodBar,
        onClick: () => {
          showPeriodBar = !showPeriodBar;
          showFyBar = false;
          renderWorkspace();
        },
      },
      {
        id: 'gstr2b-fy',
        shortcut: 'Alt+F2',
        label: `FY ${activeFyKey.replace('_', '-')}`,
        active: showFyBar,
        onClick: () => {
          showFyBar = !showFyBar;
          showPeriodBar = false;
          renderWorkspace();
        },
      },
      {
        id: 'gstr2b-import',
        shortcut: 'F4',
        label: 'Import 2B / IMS',
        onClick: () => openFilterDrawer(true),
      },
      {
        id: 'gstr2b-filters',
        shortcut: 'F5',
        label: 'Filters & 3B ITC',
        active: isFilterDrawerOpen,
        onClick: () => toggleFilterDrawer(),
      },
      {
        id: 'gstr2b-accept',
        shortcut: 'A',
        label: 'IMS Accept',
        onClick: () => {
          void applyImsActionToActiveRow('ACCEPT');
        },
      },
      {
        id: 'gstr2b-reject',
        shortcut: 'R',
        label: 'IMS Reject',
        onClick: () => {
          void applyImsActionToActiveRow('REJECT');
        },
      },
      {
        id: 'gstr2b-pending',
        shortcut: 'P',
        label: 'IMS Pending',
        onClick: () => {
          void applyImsActionToActiveRow('PENDING');
        },
      },
      {
        id: 'gstr2b-create-purchase',
        shortcut: 'B',
        label: 'Create Purchase',
        onClick: () => {
          void handleCreateMissingPurchase();
        },
      },
      {
        id: 'gstr2b-ims-json',
        shortcut: 'Alt+J',
        label: 'IMS Action JSON',
        onClick: () => exportImsJsonAction(),
      },
      {
        id: 'gstr2b-followup-csv',
        shortcut: 'Alt+E',
        label: 'Follow-Up CSV',
        onClick: () => exportFollowUpCsvAction(false),
      },
      {
        id: 'gstr2b-print',
        shortcut: 'Ctrl+P',
        label: 'Print A4',
        onClick: () => printSummaryAction(),
      },
    ];
    setAnkeMagicRailReportActions('GSTR-2B & IMS', actions);
  }

  function handleStepBack(): void {
    if (inspectedRowKey) {
      inspectedRowKey = null;
      renderWorkspace();
      return;
    }
    if (isFilterDrawerOpen) {
      closeFilterDrawer();
      return;
    }
    if (showPeriodBar || showFyBar) {
      showPeriodBar = false;
      showFyBar = false;
      renderWorkspace();
      return;
    }
    if (filterView !== 'ALL' || searchQuery.trim()) {
      filterView = 'ALL';
      searchQuery = '';
      highlightedIndex = 0;
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  }

  function renderStatusBadgeHtml(status: AnkeGstr2bReconStatus): string {
    switch (status) {
      case 'EXACT_MATCHED':
        return `<span class="anke-gstr2b-status is-matched">Exact Matched</span>`;
      case 'MISMATCH':
        return `<span class="anke-gstr2b-status is-mismatch">Mismatch</span>`;
      case 'BOOKS_ONLY_MISSING_IN_2B':
        return `<span class="anke-gstr2b-status is-missing">Missing in 2B</span>`;
      case 'PORTAL_ONLY_MISSING_IN_BOOKS':
        return `<span class="anke-gstr2b-status is-portal-only">Missing in Books</span>`;
    }
  }

  function renderImsActionHtml(action: AnkeImsAction | null, isCarried: boolean): string {
    if (!action) return `<span class="anke-gstr2b-sub">Sec 16(2)(aa) Hold</span>`;
    const carryTag = isCarried ? ` <span class="anke-gstr2b-sub">· C/F</span>` : '';
    switch (action) {
      case 'ACCEPT':
        return `<span class="anke-gstr2b-ims is-accept">ACCEPT</span>${carryTag}`;
      case 'REJECT':
        return `<span class="anke-gstr2b-ims is-reject">REJECT</span>${carryTag}`;
      case 'PENDING':
        return `<span class="anke-gstr2b-ims is-pending">PENDING</span>${carryTag}`;
      default:
        return `<span class="anke-gstr2b-ims is-deemed">Deemed OK</span>${carryTag}`;
    }
  }

  function renderInspectionPanelHtml(row: AnkeGstr2bReconRow): string {
    const bk = row.books;
    const pr = row.portal;
    const diffClass = (n: number) => (Math.abs(n) > toleranceAmount ? 'anke-gstr2b-err-text' : '');

    return `
      <div class="anke-gstr2b-inspect-panel">
        <div class="anke-gstr2b-inspect-head">
          <div>
            <div class="anke-gstr2b-inspect-kicker">SIDE-BY-SIDE RECONCILIATION · ${escapeAnkeHtml(row.section)}</div>
            <h2 class="anke-gstr2b-inspect-title">${escapeAnkeHtml(row.supplierName)} · ${escapeAnkeHtml(row.invoiceNo)}</h2>
            <div class="anke-gstr2b-sub">
              GSTIN: <strong class="anke-gstr2b-mono">${escapeAnkeHtml(row.supplierGstin || 'Unregistered')}</strong>
              · ${renderStatusBadgeHtml(row.status)}
              · IMS: ${renderImsActionHtml(row.imsAction, row.isCarriedForwardPending)}
            </div>
          </div>
          <div class="anke-gstr2b-inspect-actions anke-no-print">
            ${
              pr
                ? `
              <button type="button" class="anke-gstr2b-btn-ghost" data-gstr2b-ins="accept">[A] Accept</button>
              <button type="button" class="anke-gstr2b-btn-ghost" data-gstr2b-ins="pending">[P] Pending</button>
              <button type="button" class="anke-gstr2b-btn-danger-ghost" data-gstr2b-ins="reject">[R] Reject</button>`
                : ''
            }
            ${
              row.canCreatePurchaseVoucher
                ? `<button type="button" class="anke-gstr2b-btn-primary" data-gstr2b-ins="create-purchase">[B] Create Purchase Voucher</button>`
                : ''
            }
            ${
              bk
                ? `<button type="button" class="anke-gstr2b-btn-primary" data-gstr2b-ins="alter-voucher">Alter Books Voucher</button>`
                : ''
            }
            <button type="button" class="anke-gstr2b-btn-ghost" data-gstr2b-ins="close">← Back to List (Esc)</button>
          </div>
        </div>

        ${
          row.mismatchReasons.length > 0
            ? `<div class="anke-gstr2b-reason-strip"><strong>Discrepancies:</strong> ${row.mismatchReasons.map(escapeAnkeHtml).join(' · ')}</div>`
            : ''
        }

        <div class="anke-gstr2b-compare-grid">
          <div class="anke-gstr2b-compare-col">
            <div class="anke-gstr2b-compare-title">Company Purchase Register (Books)</div>
            ${
              bk
                ? `
              <div class="anke-gstr2b-kv"><span>Voucher No. / Type</span><strong class="anke-gstr2b-mono">${escapeAnkeHtml(bk.voucherNo)} (${escapeAnkeHtml(bk.voucherTypeLabel)})</strong></div>
              <div class="anke-gstr2b-kv"><span>Supplier Invoice No.</span><strong class="anke-gstr2b-mono">${escapeAnkeHtml(bk.supplierInvoiceNo)}</strong></div>
              <div class="anke-gstr2b-kv"><span>Invoice Date</span><span class="anke-gstr2b-mono">${escapeAnkeHtml(formatDisplayDate(bk.invoiceDate))}</span></div>
              <div class="anke-gstr2b-kv"><span>Place of Supply</span><span>${escapeAnkeHtml(bk.placeOfSupplyName)}</span></div>
              <div class="anke-gstr2b-kv"><span>Reverse Charge / Sec 17(5)</span><span>${bk.reverseCharge ? 'RCM Yes' : 'RCM No'} · ${bk.isBlockedCredit17_5 ? 'Blocked 17(5)' : 'Eligible'}</span></div>
              <div class="anke-gstr2b-kv"><span>Taxable Value</span><strong class="anke-gstr2b-mono">${fmtAmt(bk.taxableValue)}</strong></div>
              <div class="anke-gstr2b-kv"><span>IGST</span><span class="anke-gstr2b-mono">${fmtAmt(bk.igst)}</span></div>
              <div class="anke-gstr2b-kv"><span>CGST</span><span class="anke-gstr2b-mono">${fmtAmt(bk.cgst)}</span></div>
              <div class="anke-gstr2b-kv"><span>SGST / UTGST</span><span class="anke-gstr2b-mono">${fmtAmt(bk.sgst)}</span></div>
              <div class="anke-gstr2b-kv"><span>Cess</span><span class="anke-gstr2b-mono">${fmtAmt(bk.cess)}</span></div>
              <div class="anke-gstr2b-kv is-total"><span>Total Books ITC</span><strong class="anke-gstr2b-mono">${fmtAmt(bk.totalTax)}</strong></div>`
                : `<div class="anke-gstr2b-empty-mini">Not yet recorded in Company Books. Press <strong>B</strong> to create a pre-filled F9 Purchase Voucher.</div>`
            }
          </div>

          <div class="anke-gstr2b-compare-col">
            <div class="anke-gstr2b-compare-title">GST Portal GSTR-2B / IMS Record</div>
            ${
              pr
                ? `
              <div class="anke-gstr2b-kv"><span>Portal Section / Period</span><strong class="anke-gstr2b-mono">${escapeAnkeHtml(pr.section)} · FP ${escapeAnkeHtml(pr.returnPeriodMmYyyy)}</strong></div>
              <div class="anke-gstr2b-kv"><span>Portal Invoice No.</span><strong class="anke-gstr2b-mono">${escapeAnkeHtml(pr.portalInvoiceNo)}</strong></div>
              <div class="anke-gstr2b-kv"><span>Portal Invoice Date</span><span class="anke-gstr2b-mono">${escapeAnkeHtml(formatDisplayDate(pr.invoiceDate))}</span></div>
              <div class="anke-gstr2b-kv"><span>Place of Supply</span><span>${escapeAnkeHtml(pr.placeOfSupplyName)}</span></div>
              <div class="anke-gstr2b-kv"><span>RCM / ITC Availability</span><span>${pr.reverseCharge ? 'RCM Yes' : 'RCM No'} · ${pr.itcAvailable === 'Y' ? 'ITC Available' : `Unavailable (${escapeAnkeHtml(pr.itcUnavailableReason || 'Ineligible')})`}</span></div>
              <div class="anke-gstr2b-kv"><span>Taxable Value</span><strong class="anke-gstr2b-mono">${fmtAmt(pr.taxableValue)}</strong></div>
              <div class="anke-gstr2b-kv"><span>IGST</span><span class="anke-gstr2b-mono">${fmtAmt(pr.igst)}</span></div>
              <div class="anke-gstr2b-kv"><span>CGST</span><span class="anke-gstr2b-mono">${fmtAmt(pr.cgst)}</span></div>
              <div class="anke-gstr2b-kv"><span>SGST / UTGST</span><span class="anke-gstr2b-mono">${fmtAmt(pr.sgst)}</span></div>
              <div class="anke-gstr2b-kv"><span>Cess</span><span class="anke-gstr2b-mono">${fmtAmt(pr.cess)}</span></div>
              <div class="anke-gstr2b-kv is-total"><span>Total Portal 2B ITC</span><strong class="anke-gstr2b-mono">${fmtAmt(pr.totalTax)}</strong></div>`
                : `<div class="anke-gstr2b-empty-mini">Not uploaded/filed by supplier in GSTR-2B for this period. Held under Section 16(2)(aa) for supplier follow-up.</div>`
            }
          </div>

          <div class="anke-gstr2b-compare-col is-variance-col">
            <div class="anke-gstr2b-compare-title">Variance (Books − Portal 2B)</div>
            <div class="anke-gstr2b-kv"><span>Normalized Match Key</span><span class="anke-gstr2b-mono">${escapeAnkeHtml(row.normalizedInvoiceNo)}</span></div>
            <div class="anke-gstr2b-kv"><span>Tolerance Threshold</span><span class="anke-gstr2b-mono">±${fmtAmt(toleranceAmount)}</span></div>
            <div class="anke-gstr2b-kv"><span>Taxable Variance</span><strong class="anke-gstr2b-mono ${diffClass(row.taxableVariance)}">${fmtAmt(row.taxableVariance)}</strong></div>
            <div class="anke-gstr2b-kv"><span>IGST Variance</span><span class="anke-gstr2b-mono ${diffClass(row.igstVariance)}">${fmtAmt(row.igstVariance)}</span></div>
            <div class="anke-gstr2b-kv"><span>CGST Variance</span><span class="anke-gstr2b-mono ${diffClass(row.cgstVariance)}">${fmtAmt(row.cgstVariance)}</span></div>
            <div class="anke-gstr2b-kv"><span>SGST Variance</span><span class="anke-gstr2b-mono ${diffClass(row.sgstVariance)}">${fmtAmt(row.sgstVariance)}</span></div>
            <div class="anke-gstr2b-kv"><span>Cess Variance</span><span class="anke-gstr2b-mono ${diffClass(row.cessVariance)}">${fmtAmt(row.cessVariance)}</span></div>
            <div class="anke-gstr2b-kv is-total"><span>Net Tax Variance</span><strong class="anke-gstr2b-mono ${diffClass(row.totalTaxVariance)}">${fmtAmt(row.totalTaxVariance)}</strong></div>
          </div>
        </div>
      </div>
    `;
  }

  function renderWorkspace(): void {
    if (destroyed) return;
    const summary = currentSummary ?? recompute();
    const visibleRows = getFilteredRows(summary);

    if (tableHandle) {
      tableHandle.destroy();
      tableHandle = null;
    }
    if (keyboardHandle) {
      keyboardHandle.destroy();
      keyboardHandle = null;
    }
    if (shellHandles) {
      shellHandles.destroy();
      shellHandles = null;
    }

    const inspectedRow = inspectedRowKey
      ? summary.rows.find((r) => r.rowKey === inspectedRowKey) ?? null
      : null;

    const screenTrail = inspectedRow
      ? `Statutory & GST › GSTR-2B & IMS › Compare ${inspectedRow.invoiceNo}`
      : `Statutory & GST › GSTR-2B & IMS Purchase Reconciliation`;

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'GSTR-2B & IMS',
      screenTitle: screenTrail,
      topbarMetaHtml: `<strong>${escapeAnkeHtml(summary.companyName)}</strong> · FY ${escapeAnkeHtml(activeFyKey.replace('_', '-'))} · ${escapeAnkeHtml(summary.periodLabel)}`,
      topbarShortcuts: [
        {
          id: 'gstr2b-top-period',
          shortcut: 'F2',
          label: 'Period',
          variant: 'topbar',
          onClick: () => {
            showPeriodBar = !showPeriodBar;
            showFyBar = false;
            renderWorkspace();
          },
        },
        {
          id: 'gstr2b-top-import',
          shortcut: 'F4',
          label: 'Import 2B/IMS',
          variant: 'topbar',
          onClick: () => openFilterDrawer(true),
        },
        {
          id: 'gstr2b-top-drawer',
          shortcut: 'F5',
          label: 'Filters & 3B ITC',
          variant: 'topbar',
          onClick: () => toggleFilterDrawer(),
        },
      ],
      sidebarSections: [],
      footerLeftHtml: `<strong>↑/↓</strong> Navigate · <strong>Enter</strong> Compare Books vs 2B · <strong>A</strong> Accept · <strong>R</strong> Reject · <strong>P</strong> Pending · <strong>B</strong> Create Purchase · <strong>Esc</strong> Back`,
      footerActions: [
        {
          id: 'gstr2b-foot-csv',
          shortcut: 'Alt+E',
          label: 'Supplier Follow-Up CSV',
          variant: 'secondary',
          onClick: () => exportFollowUpCsvAction(false),
        },
        {
          id: 'gstr2b-foot-json',
          shortcut: 'Alt+J',
          label: 'Export IMS Action JSON',
          variant: 'primary',
          onClick: () => exportImsJsonAction(),
        },
      ],
    });

    const host = shellHandles.mainEl;
    if (!host) return;

    const months = fyMonths();

    host.innerHTML = `
      <div class="anke-gstr2b-root">
        <div class="anke-gstr2b-header-bar">
          <div>
            <h1 class="anke-gstr2b-heading">GSTR-2B &amp; IMS Purchase Reconciliation</h1>
            <div class="anke-gstr2b-meta-inline">
              GSTIN: <strong class="anke-gstr2b-mono">${escapeAnkeHtml(summary.companyGstin || 'Not Configured')}</strong>
              · Period: <strong>${escapeAnkeHtml(summary.periodLabel)}</strong> (FP ${escapeAnkeHtml(summary.returnPeriodMmYyyy)})
              · Tolerance: <strong class="anke-gstr2b-mono">±${fmtAmt(summary.toleranceAmount)}</strong>
              ${
                summary.counts.carriedForwardPending > 0
                  ? `· <strong>${summary.counts.carriedForwardPending}</strong> Pending C/F`
                  : ''
              }
            </div>
          </div>
          <div class="anke-gstr2b-header-actions anke-no-print">
            <button type="button" class="anke-gstr2b-btn-ghost" data-gstr2b-act="open-drawer">Filters &amp; 3B ITC (F5)</button>
            <button type="button" class="anke-gstr2b-btn-primary" data-gstr2b-act="open-import">Import 2B JSON / IMS CSV (F4)</button>
          </div>
        </div>

        ${
          showPeriodBar
            ? `
          <div class="anke-gstr2b-inline-bar anke-no-print">
            <span class="anke-gstr2b-bar-label">Tax Period (F2):</span>
            <select class="anke-gstr2b-bar-select" data-gstr2b-bar="month">
              ${months
                .map(
                  (m) =>
                    `<option value="${m.monthIso}" ${m.monthIso === activeMonthIso ? 'selected' : ''}>${escapeAnkeHtml(m.label)} (${m.mmYyyy})</option>`
                )
                .join('')}
            </select>
            <button type="button" class="anke-gstr2b-bar-close" data-gstr2b-bar="close">Done</button>
          </div>`
            : ''
        }

        ${
          showFyBar
            ? `
          <div class="anke-gstr2b-inline-bar anke-no-print">
            <span class="anke-gstr2b-bar-label">Switch Financial Year (Alt+F2):</span>
            <input type="text" class="anke-gstr2b-bar-input" value="${escapeAnkeHtml(activeFyKey.replace('_', '-'))}" placeholder="2026-27" data-gstr2b-bar="fy-input" />
            <button type="button" class="anke-gstr2b-btn-primary" data-gstr2b-bar="fy-apply">Apply FY</button>
            <button type="button" class="anke-gstr2b-bar-close" data-gstr2b-bar="close">Cancel</button>
          </div>`
            : ''
        }

        <div class="anke-gstr2b-kpi-strip">
          <div class="anke-gstr2b-kpi-cell">
            <div class="anke-gstr2b-kpi-label">Books ITC</div>
            <div class="anke-gstr2b-kpi-val">${fmtAmt(summary.totals.booksTotalItc)}</div>
            <div class="anke-gstr2b-kpi-sub">Taxable ${fmtAmt(summary.totals.booksTaxable)} · ${summary.counts.exactMatched + summary.counts.mismatch + summary.counts.booksOnlyMissingIn2b} vouchers</div>
          </div>
          <div class="anke-gstr2b-kpi-cell">
            <div class="anke-gstr2b-kpi-label">Portal 2B / IMS ITC</div>
            <div class="anke-gstr2b-kpi-val">${fmtAmt(summary.totals.portalTotalItc)}</div>
            <div class="anke-gstr2b-kpi-sub">${summary.counts.exactMatched} matched · ${summary.counts.portalOnlyMissingInBooks} missing in books</div>
          </div>
          <div class="anke-gstr2b-kpi-cell is-ready-kpi">
            <div class="anke-gstr2b-kpi-label">Accepted Eligible ITC</div>
            <div class="anke-gstr2b-kpi-val">${fmtAmt(summary.totals.acceptedEligibleItc)}</div>
            <div class="anke-gstr2b-kpi-sub">GSTR-3B Table 4 · IGST ${fmtAmt(summary.gstr3bTable4.netEligibleItc.igst)} · C+S ${fmtAmt(addPaiseAmounts(summary.gstr3bTable4.netEligibleItc.cgst, summary.gstr3bTable4.netEligibleItc.sgst))}</div>
          </div>
          <div class="anke-gstr2b-kpi-cell ${summary.totals.mismatchAndHoldItc > 0 ? 'is-error-kpi' : ''}">
            <div class="anke-gstr2b-kpi-label">Mismatch / Pending Hold ITC</div>
            <div class="anke-gstr2b-kpi-val">${fmtAmt(summary.totals.mismatchAndHoldItc)}</div>
            <div class="anke-gstr2b-kpi-sub">${summary.counts.mismatch} mismatch · ${summary.counts.booksOnlyMissingIn2b} missing 2B · ${summary.counts.imsPending} pending · ${summary.counts.imsRejected} rejected</div>
          </div>
        </div>

        <div class="anke-gstr2b-stage" id="anke-gstr2b-stage-host">
          ${inspectedRow ? renderInspectionPanelHtml(inspectedRow) : ''}
        </div>
      </div>
    `;

    // Bind header & inline bar controls
    host.querySelector('[data-gstr2b-act="open-drawer"]')?.addEventListener('click', () => openFilterDrawer(false));
    host.querySelector('[data-gstr2b-act="open-import"]')?.addEventListener('click', () => openFilterDrawer(true));

    host.querySelector<HTMLSelectElement>('[data-gstr2b-bar="month"]')?.addEventListener('change', (ev) => {
      activeMonthIso = (ev.target as HTMLSelectElement).value;
      highlightedIndex = 0;
      inspectedRowKey = null;
      recompute();
      renderWorkspace();
    });
    host.querySelector('[data-gstr2b-bar="fy-apply"]')?.addEventListener('click', async () => {
      const inp = host.querySelector<HTMLInputElement>('[data-gstr2b-bar="fy-input"]');
      const nextFy = normalizeFyKey(inp?.value || activeFyKey);
      activeFyKey = nextFy;
      activeMonthIso = getFyMonthOptions(activeFyKey)[0].monthIso;
      showFyBar = false;
      inspectedRowKey = null;
      await fetchVaultData();
      recompute();
      options.onChangeFy?.(activeFyKey);
      renderWorkspace();
    });
    host.querySelector('[data-gstr2b-bar="close"]')?.addEventListener('click', () => {
      showPeriodBar = false;
      showFyBar = false;
      renderWorkspace();
    });

    if (inspectedRow) {
      host.querySelector('[data-gstr2b-ins="accept"]')?.addEventListener('click', () => void applyImsActionToActiveRow('ACCEPT'));
      host.querySelector('[data-gstr2b-ins="pending"]')?.addEventListener('click', () => void applyImsActionToActiveRow('PENDING'));
      host.querySelector('[data-gstr2b-ins="reject"]')?.addEventListener('click', () => void applyImsActionToActiveRow('REJECT'));
      host.querySelector('[data-gstr2b-ins="create-purchase"]')?.addEventListener('click', () => void handleCreateMissingPurchase(inspectedRow));
      host.querySelector('[data-gstr2b-ins="alter-voucher"]')?.addEventListener('click', () => {
        if (inspectedRow.books && options.onOpenVoucher) {
          options.onOpenVoucher(inspectedRow.books.voucherId, inspectedRow.books.rawVoucherType);
        } else if (inspectedRow.books) {
          showToast(`Selected ${inspectedRow.books.voucherNo} for alteration.`, 'info', 2000);
        }
      });
      host.querySelector('[data-gstr2b-ins="close"]')?.addEventListener('click', () => {
        inspectedRowKey = null;
        renderWorkspace();
      });
    } else {
      const stageHost = host.querySelector<HTMLElement>('#anke-gstr2b-stage-host');
      if (stageHost) {
        mountReconciliationGrid(stageHost, visibleRows);
      }
    }

    syncMagicRailActions();

    keyboardHandle = attachUniversalAnkeKeyboard(container, {
      screenName: 'GSTR-2B & IMS Reconciliation',
      companyId,
      onEscape: () => handleStepBack(),
      onDateShortcut: () => {
        showPeriodBar = !showPeriodBar;
        showFyBar = false;
        renderWorkspace();
      },
      onPeriodShortcut: () => {
        showFyBar = !showFyBar;
        showPeriodBar = false;
        renderWorkspace();
      },
      onPrint: () => printSummaryAction(),
      extraShortcuts: [
        { keys: 'Enter', label: 'Side-by-Side Books vs Portal 2B Inspection' },
        { keys: 'A', label: 'Mark IMS Invoice ACCEPT (Eligible ITC)' },
        { keys: 'R', label: 'Mark IMS Invoice REJECT (Exclude ITC)' },
        { keys: 'P', label: 'Mark IMS Invoice PENDING (Carry Forward)' },
        { keys: 'B', label: 'Create Purchase Voucher for Missing-in-Books Invoice' },
        { keys: 'F4', label: 'Import GSTR-2B JSON / IMS CSV' },
        { keys: 'F5', label: 'Open Filters & GSTR-3B Table 4 ITC Drawer' },
        { keys: 'Alt+J', label: 'Export IMS Action JSON' },
        { keys: 'Alt+E', label: 'Export Supplier Follow-Up CSV' },
      ],
    });
  }

  function mountReconciliationGrid(
    stageHost: HTMLElement,
    visibleRows: AnkeGstr2bReconRow[]
  ): void {
    if (visibleRows.length === 0) {
      stageHost.innerHTML = `
        <div class="anke-gstr2b-empty">
          <h3>No GSTR-2B / IMS reconciliation rows in this view</h3>
          <p>Press <strong>F4</strong> to upload an official GST Portal GSTR-2B JSON or IMS JSON/CSV export, or press <strong>F2</strong> to switch the tax period.</p>
          <button type="button" class="anke-gstr2b-btn-primary" data-gstr2b-empty="import">Import GSTR-2B JSON / IMS CSV (F4)</button>
        </div>
      `;
      stageHost.querySelector('[data-gstr2b-empty="import"]')?.addEventListener('click', () => openFilterDrawer(true));
      return;
    }

    const cols: AnkeVirtualColumn<AnkeGstr2bReconRow>[] = [
      {
        key: 'status',
        label: 'Status',
        renderCell: (r) => renderStatusBadgeHtml(r.status),
      },
      {
        key: 'supplierName',
        label: 'Supplier & GSTIN',
        renderCell: (r) =>
          `<div><strong>${escapeAnkeHtml(r.supplierName)}</strong></div><div class="anke-gstr2b-sub anke-gstr2b-mono">${escapeAnkeHtml(r.supplierGstin || 'Unregistered')} · ${escapeAnkeHtml(r.section)}</div>`,
      },
      {
        key: 'invoiceNo',
        label: 'Invoice No. & Date',
        renderCell: (r) =>
          `<div class="anke-gstr2b-mono"><strong>${escapeAnkeHtml(r.invoiceNo)}</strong></div><div class="anke-gstr2b-sub">${escapeAnkeHtml(formatDisplayDate(r.invoiceDate))}</div>`,
      },
      {
        key: 'booksTax',
        label: 'Books Taxable / ITC',
        align: 'right',
        numeric: true,
        renderCell: (r) =>
          r.books
            ? `<div>${fmtAmt(r.books.taxableValue)}</div><div class="anke-gstr2b-sub">ITC ${fmtAmt(r.books.totalTax)}</div>`
            : `<span class="anke-gstr2b-err-text">Not in Books</span>`,
      },
      {
        key: 'portalTax',
        label: 'Portal 2B Taxable / ITC',
        align: 'right',
        numeric: true,
        renderCell: (r) =>
          r.portal
            ? `<div>${fmtAmt(r.portal.taxableValue)}</div><div class="anke-gstr2b-sub">ITC ${fmtAmt(r.portal.totalTax)}</div>`
            : `<span class="anke-gstr2b-err-text">Missing in 2B</span>`,
      },
      {
        key: 'variance',
        label: 'Tax Variance',
        align: 'right',
        numeric: true,
        renderCell: (r) => {
          const hasDiff = Math.abs(r.totalTaxVariance) > toleranceAmount || r.status === 'MISMATCH';
          return `<strong class="${hasDiff ? 'anke-gstr2b-err-text' : ''}">${fmtAmt(r.totalTaxVariance)}</strong>`;
        },
      },
      {
        key: 'imsAction',
        label: 'IMS Action',
        renderCell: (r) => renderImsActionHtml(r.imsAction, r.isCarriedForwardPending),
      },
      {
        key: 'action',
        label: 'Quick Action',
        renderCell: (r) => {
          if (r.canCreatePurchaseVoucher) {
            return `<button type="button" class="anke-gstr2b-row-btn" data-gstr2b-create-row="${escapeAnkeHtml(r.rowKey)}">[B] Create Purchase</button>`;
          }
          if (r.status === 'MISMATCH') {
            return `<span class="anke-gstr2b-err-text">Enter to Inspect</span>`;
          }
          if (r.status === 'BOOKS_ONLY_MISSING_IN_2B') {
            return `<span class="anke-gstr2b-sub">Follow-Up Supplier</span>`;
          }
          return `<span class="anke-gstr2b-sub">Enter to Compare</span>`;
        },
      },
    ];

    tableHandle = createVirtualScrollTable<AnkeGstr2bReconRow>(stageHost, {
      columns: cols,
      items: visibleRows,
      rowHeight: 50,
      initialActiveIndex: Math.min(highlightedIndex, Math.max(0, visibleRows.length - 1)),
      onActiveIndexChange: (idx) => {
        highlightedIndex = idx;
      },
      onSelectRow: (row) => {
        inspectedRowKey = row.rowKey;
        renderWorkspace();
      },
    });

    // Delegate quick `[B] Create Purchase` button clicks inside virtual rows
    stageHost.addEventListener('click', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-gstr2b-create-row]');
      if (!target) return;
      ev.stopPropagation();
      const key = target.dataset.gstr2bCreateRow;
      const found = visibleRows.find((r) => r.rowKey === key);
      if (found) {
        void handleCreateMissingPurchase(found);
      }
    });
  }

  // Screen-level keyboard shortcuts (A, R, P, B, F4, F5, Alt+J, Alt+E)
  const onScreenKeydown = (ev: KeyboardEvent): void => {
    if (destroyed) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const isTypingInInput = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (ev.key === 'F4' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      openFilterDrawer(true);
      return;
    }
    if (ev.key === 'F5' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      toggleFilterDrawer();
      return;
    }
    if (ev.altKey && ev.key.toLowerCase() === 'j') {
      ev.preventDefault();
      exportImsJsonAction();
      return;
    }
    if (ev.altKey && ev.key.toLowerCase() === 'e') {
      ev.preventDefault();
      exportFollowUpCsvAction(false);
      return;
    }

    // Single-letter workflow shortcuts only when not typing in an input/textarea
    if (isTypingInInput || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const lower = ev.key.toLowerCase();
    if (lower === 'a') {
      ev.preventDefault();
      void applyImsActionToActiveRow('ACCEPT');
    } else if (lower === 'r') {
      ev.preventDefault();
      void applyImsActionToActiveRow('REJECT');
    } else if (lower === 'p') {
      ev.preventDefault();
      void applyImsActionToActiveRow('PENDING');
    } else if (lower === 'b') {
      ev.preventDefault();
      void handleCreateMissingPurchase();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onScreenKeydown);
  }

  await fetchVaultData();
  recompute();
  renderWorkspace();

  return {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onScreenKeydown);
      }
      if (tableHandle) {
        tableHandle.destroy();
        tableHandle = null;
      }
      if (keyboardHandle) {
        keyboardHandle.destroy();
        keyboardHandle = null;
      }
      if (shellHandles) {
        shellHandles.destroy();
        shellHandles = null;
      }
      if (unmountDrawerCleanup) {
        unmountDrawerCleanup();
        unmountDrawerCleanup = null;
      }
      drawerEl = null;
      clearAnkeMagicRailReportActions();
      syncAnkeMagicRailDrawerState();
    },
    refresh: async () => {
      await fetchVaultData();
      recompute();
      renderWorkspace();
    },
    getSummary: () => currentSummary,
    setFilterView: (view: AnkeGstr2bFilterView) => {
      filterView = view;
      highlightedIndex = 0;
      renderWorkspace();
    },
    setTolerance: (amount: number) => {
      toleranceAmount = Math.max(0, roundToPaise(amount));
      recompute();
      renderWorkspace();
    },
    openFilterDrawer: () => openFilterDrawer(false),
    closeFilterDrawer,
    importPayload: importPayloadAction,
  };
}
