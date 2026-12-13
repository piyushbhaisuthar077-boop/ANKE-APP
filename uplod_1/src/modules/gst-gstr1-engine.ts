/**
 * ============================================================================
 * ANKE CLOUD OS — GSTR-1 RETURN PREPARATION, TABLE-WISE CLASSIFICATION,
 * PRE-FILING VALIDATION & PORTAL JSON EXPORT ENGINE (DOMAIN 10, PART 1)
 * ============================================================================
 *
 * Enforces PROJECT_ARCHITECTURE.md Rules 1, 2, 3, 15, 18, 19, 26, 33, 39, 51,
 * 62, 66, 67, 71, 73, 74, 91, 97, and 100:
 *  - Scans finalized outward supply vouchers (`F8: Sales`, `Alt+F6: Credit Note`,
 *    outward `Alt+F5: Debit Note`) from encrypted
 *    `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` (strictly excluding
 *    `PENDING_APPROVAL`, `REJECTED`, `Optional/Memorandum`, and `Cancelled` from
 *    liability tables while tracking cancelled voucher serials in Table 13).
 *  - Exact ₹0.01 paise-level fixed-point reconciliation across every GSTR-1 table:
 *      • Table 4A / 4B / 4C: B2B Regular, Reverse Charge & SEZ Supplies
 *      • Table 5           : B2C Large (unregistered inter-state > ₹1,00,000)
 *      • Table 6A          : Exports (WPAY / WOPAY with Shipping Bill & Port Code)
 *      • Table 7           : B2CS (consolidated by INTRA/INTER, POS, Rate)
 *      • Table 8           : Nil Rated, Exempted & Non-GST (4 portal buckets)
 *      • Table 9B          : CDNR (Registered) & CDNUR (Unregistered Notes)
 *      • Table 12          : HSN/SAC-Wise Summary (validating 4/6/8-digit HSN & UQC)
 *      • Table 13          : Documents Issued (From/To Serial, Total, Cancelled, Net)
 *  - Pre-Filing Validation & Mismatch Detector (`validateGstr1Vouchers`): flags
 *    malformed GSTIN, missing Place of Supply, Intra/Inter tax-type mismatch,
 *    missing/invalid HSN/SAC, and Credit/Debit Note missing original invoice ref.
 *  - Unified 260px Anke Magic Right Rail (`State D` In-Rail Frosted Blur Drawer)
 *    with Monthly / QRMP Quarterly selectors, Table & Mismatch filters, GST Portal
 *    Offline Tool JSON export (`GSTR1_<GSTIN>_<MMYYYY>.json`), A4 print, and
 *    Rule 91 sanitized CSV export.
 * ============================================================================
 */

import {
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
  INDIAN_GST_STATES,
  findIndianGstState,
  getActiveCompanyContext,
  validateGstinChecksum,
} from './company-manager';
import { formatInrAmount } from './chart-of-accounts';
import {
  loadAllLedgers,
  type AnkeLedgerMasterRecord,
} from './ledger-master';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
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

export const GSTR1_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const GSTR1_B2CL_THRESHOLD = 100000;
export const GSTR1_PORTAL_VERSION = 'GST3.1.6';

export type AnkeGstr1PeriodMode = 'MONTHLY' | 'QRMP_QUARTERLY' | 'CUSTOM';

export type AnkeGstr1QuarterCode = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export type AnkeGstr1TableCode =
  | '4A_B2B_REGULAR'
  | '4B_B2B_RCM'
  | '4C_B2B_SEZ'
  | '5_B2CL'
  | '6A_EXPORTS'
  | '7_B2CS'
  | '8_NIL_EXEMPT'
  | '9B_CDNR'
  | '9B_CDNUR'
  | '12_HSN'
  | '13_DOCS'
  | 'UNCERTAIN';

export type AnkeGstr1ViewFilter =
  | 'ALL_TABLES'
  | 'UNCERTAIN_ONLY'
  | 'HSN_SUMMARY'
  | 'DOC_SUMMARY';

export type AnkeGstr1ValidationCode =
  | 'INVALID_GSTIN'
  | 'GSTIN_CHECKSUM_WARNING'
  | 'MISSING_POS'
  | 'TAX_TYPE_MISMATCH'
  | 'MISSING_HSN_SAC'
  | 'INVALID_HSN_LENGTH'
  | 'CDN_MISSING_ORIGINAL_REF'
  | 'EXPORT_MISSING_SHIPPING_META';

export type AnkeGstr1IssueSeverity = 'ERROR' | 'WARNING';

export interface AnkeGstr1ValidationIssue {
  voucherId: string;
  voucherNo: string;
  voucherDate: string;
  voucherType: string;
  partyName: string;
  code: AnkeGstr1ValidationCode;
  severity: AnkeGstr1IssueSeverity;
  message: string;
  suggestedFix: string;
}

export interface AnkeGstr1NormalizedLine {
  description: string;
  hsnSac: string;
  uqc: string;
  qty: number;
  gstRate: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cgst: number;
  cgstPaise: number;
  sgst: number;
  sgstPaise: number;
  cess: number;
  cessPaise: number;
  lineTotal: number;
  lineTotalPaise: number;
  supplyCategory: 'TAXABLE' | 'NIL_RATED' | 'EXEMPT' | 'NON_GST';
}

export interface AnkeGstr1VoucherRow {
  voucherId: string;
  voucherNo: string;
  voucherDate: string;
  voucherType: 'SALES' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  rawVoucherType: string;
  partyLedgerId: string;
  partyName: string;
  partyGstin: string;
  isRegisteredParty: boolean;
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  isInterState: boolean;
  isReverseCharge: boolean;
  isSez: boolean;
  sezPaymentType: 'SEWP' | 'SEWOP' | null;
  isExport: boolean;
  exportType: 'WPAY' | 'WOPAY' | null;
  shippingBillNo: string;
  shippingBillDate: string;
  portCode: string;
  originalInvoiceNo: string;
  originalInvoiceDate: string;
  reasonCode: string;
  noteSign: 1 | -1;
  primaryTable: AnkeGstr1TableCode;
  invoiceValue: number;
  invoiceValuePaise: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cgst: number;
  cgstPaise: number;
  sgst: number;
  sgstPaise: number;
  cess: number;
  cessPaise: number;
  totalTax: number;
  totalTaxPaise: number;
  lines: AnkeGstr1NormalizedLine[];
  issues: AnkeGstr1ValidationIssue[];
  hasErrors: boolean;
}

export interface AnkeGstr1B2csRow {
  supplyType: 'INTRA' | 'INTER';
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  gstRate: number;
  voucherCount: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cgst: number;
  cgstPaise: number;
  sgst: number;
  sgstPaise: number;
  cess: number;
  cessPaise: number;
}

export interface AnkeGstr1B2clGroupRow {
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  gstRate: number;
  voucherCount: number;
  invoiceValue: number;
  invoiceValuePaise: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cess: number;
  cessPaise: number;
  vouchers: AnkeGstr1VoucherRow[];
}

export interface AnkeGstr1NilExemptRow {
  portalCode: 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
  label: string;
  nilRatedAmount: number;
  nilRatedPaise: number;
  exemptedAmount: number;
  exemptedPaise: number;
  nonGstAmount: number;
  nonGstPaise: number;
  totalAmount: number;
  totalPaise: number;
}

export interface AnkeGstr1HsnSummaryRow {
  hsnCode: string;
  description: string;
  uqc: string;
  gstRate: number;
  totalQty: number;
  totalValue: number;
  totalValuePaise: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cgst: number;
  cgstPaise: number;
  sgst: number;
  sgstPaise: number;
  cess: number;
  cessPaise: number;
  isValidHsnLength: boolean;
  hsnLengthNote: string;
}

export interface AnkeGstr1DocIssuedRow {
  docNum: 1 | 4 | 5;
  docTypeLabel: 'Invoices for outward supply' | 'Debit Note' | 'Credit Note';
  seriesPrefix: string;
  fromSerial: string;
  toSerial: string;
  totalNumber: number;
  cancelledCount: number;
  netIssued: number;
}

export interface AnkeGstr1TableSummaryRow {
  tableCode: AnkeGstr1TableCode;
  tableNumber: string;
  title: string;
  subtitle: string;
  voucherCount: number;
  taxableValue: number;
  taxablePaise: number;
  igst: number;
  igstPaise: number;
  cgst: number;
  cgstPaise: number;
  sgst: number;
  sgstPaise: number;
  cess: number;
  cessPaise: number;
  totalTax: number;
  totalTaxPaise: number;
  invoiceValue: number;
  invoiceValuePaise: number;
  isAlertRow?: boolean;
}

export interface AnkeGstr1ValidationSummary {
  issues: AnkeGstr1ValidationIssue[];
  errorCount: number;
  warningCount: number;
  uncertainVoucherIds: string[];
  uncertainVoucherCount: number;
  isReadyForPortalExport: boolean;
}

export interface AnkeGstr1ReturnSummary {
  companyId: string;
  companyName: string;
  companyGstin: string;
  companyStateCode: string;
  companyStateName: string;
  fyKey: string;
  periodMode: AnkeGstr1PeriodMode;
  periodLabel: string;
  filingPeriodMmYyyy: string;
  fromDate: string;
  toDate: string;
  tables: AnkeGstr1TableSummaryRow[];
  b2bRegular: AnkeGstr1VoucherRow[];
  b2bRcm: AnkeGstr1VoucherRow[];
  b2bSez: AnkeGstr1VoucherRow[];
  b2clVouchers: AnkeGstr1VoucherRow[];
  b2clGrouped: AnkeGstr1B2clGroupRow[];
  exportsVouchers: AnkeGstr1VoucherRow[];
  b2csVouchers: AnkeGstr1VoucherRow[];
  b2csConsolidated: AnkeGstr1B2csRow[];
  nilExemptVouchers: AnkeGstr1VoucherRow[];
  nilExemptBuckets: AnkeGstr1NilExemptRow[];
  cdnrVouchers: AnkeGstr1VoucherRow[];
  cdnurVouchers: AnkeGstr1VoucherRow[];
  hsnSummary: AnkeGstr1HsnSummaryRow[];
  documentsIssued: AnkeGstr1DocIssuedRow[];
  uncertainVouchers: AnkeGstr1VoucherRow[];
  allProcessedVouchers: AnkeGstr1VoucherRow[];
  validation: AnkeGstr1ValidationSummary;
  totals: {
    outwardVoucherCount: number;
    cancelledVoucherCount: number;
    excludedDraftCount: number;
    taxableValue: number;
    taxablePaise: number;
    igst: number;
    igstPaise: number;
    cgst: number;
    cgstPaise: number;
    sgst: number;
    sgstPaise: number;
    cess: number;
    cessPaise: number;
    totalTax: number;
    totalTaxPaise: number;
    invoiceValue: number;
    invoiceValuePaise: number;
  };
}

export interface ComputeGstr1Params {
  companyId?: string;
  companyName?: string;
  companyGstin?: string;
  companyStateCode?: string;
  vouchers: readonly AnkeVoucherRecord[];
  ledgers?: readonly AnkeLedgerMasterRecord[];
  fyKey?: string;
  periodMode?: AnkeGstr1PeriodMode;
  monthIso?: string; // YYYY-MM
  quarter?: AnkeGstr1QuarterCode;
  fromDate?: string;
  toDate?: string;
  enforceGstinChecksum?: boolean;
}

export interface AnkeGstr1PortalJsonPayload {
  gstin: string;
  fp: string;
  version: string;
  hash: string;
  b2b?: Array<{
    ctin: string;
    inv: Array<{
      inum: string;
      idt: string;
      val: number;
      pos: string;
      rchrg: 'Y' | 'N';
      inv_typ: 'R' | 'SEWP' | 'SEWOP';
      itms: Array<{
        num: number;
        itm_det: {
          rt: number;
          txval: number;
          iamt?: number;
          camt?: number;
          samt?: number;
          csamt: number;
        };
      }>;
    }>;
  }>;
  b2cl?: Array<{
    pos: string;
    inv: Array<{
      inum: string;
      idt: string;
      val: number;
      itms: Array<{
        num: number;
        itm_det: {
          rt: number;
          txval: number;
          iamt: number;
          csamt: number;
        };
      }>;
    }>;
  }>;
  b2cs?: Array<{
    sply_ty: 'INTRA' | 'INTER';
    pos: string;
    typ: 'OE';
    rt: number;
    txval: number;
    iamt?: number;
    camt?: number;
    samt?: number;
    csamt: number;
  }>;
  exp?: Array<{
    exp_typ: 'WPAY' | 'WOPAY';
    inv: Array<{
      inum: string;
      idt: string;
      val: number;
      sbpcode?: string;
      sbnum?: string;
      sbdt?: string;
      itms: Array<{
        txval: number;
        rt: number;
        iamt: number;
        csamt: number;
      }>;
    }>;
  }>;
  nil?: {
    inv: Array<{
      sply_ty: 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
      nil_amt: number;
      expt_amt: number;
      ngsup_amt: number;
    }>;
  };
  cdnr?: Array<{
    ctin: string;
    nt: Array<{
      ntty: 'C' | 'D';
      nt_num: string;
      nt_dt: string;
      p_gst: 'N';
      pos: string;
      rchrg: 'Y' | 'N';
      inv_typ: 'R' | 'SEWP' | 'SEWOP';
      val: number;
      inum?: string;
      idt?: string;
      itms: Array<{
        num: number;
        itm_det: {
          rt: number;
          txval: number;
          iamt?: number;
          camt?: number;
          samt?: number;
          csamt: number;
        };
      }>;
    }>;
  }>;
  cdnur?: Array<{
    typ: 'B2CL' | 'EXPWP' | 'EXPWOP';
    ntty: 'C' | 'D';
    nt_num: string;
    nt_dt: string;
    pos?: string;
    val: number;
    inum?: string;
    idt?: string;
    itms: Array<{
      num: number;
      itm_det: {
        rt: number;
        txval: number;
        iamt: number;
        csamt: number;
      };
    }>;
  }>;
  hsn?: {
    data: Array<{
      num: number;
      hsn_sc: string;
      desc: string;
      uqc: string;
      qty: number;
      val: number;
      txval: number;
      iamt: number;
      camt: number;
      samt: number;
      csamt: number;
    }>;
  };
  doc_issue?: {
    doc_det: Array<{
      doc_num: number;
      doc_typ: string;
      docs: Array<{
        num: number;
        from: string;
        to: string;
        totnum: number;
        cancel: number;
        net_issue: number;
      }>;
    }>;
  };
}

export interface BuildGstr1PortalJsonResult {
  allowed: boolean;
  blockedByErrors: boolean;
  errorCount: number;
  filename: string;
  payload: AnkeGstr1PortalJsonPayload | null;
  jsonString: string;
  message: string;
}

export interface OpenGstr1ScreenOptions {
  companyId: string;
  companyName?: string;
  companyGstin?: string;
  companyStateCode?: string;
  fyKey?: string;
  periodMode?: AnkeGstr1PeriodMode;
  monthIso?: string;
  quarter?: AnkeGstr1QuarterCode;
  fromDate?: string;
  toDate?: string;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  preloadedVouchers?: readonly AnkeVoucherRecord[];
  preloadedLedgers?: readonly AnkeLedgerMasterRecord[];
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onChangeFy?: (nextFyKey: string) => void;
  onEscape?: () => void;
}

export interface AnkeGstr1ScreenHandle {
  destroy: () => void;
  refresh: () => Promise<void>;
  getSummary: () => AnkeGstr1ReturnSummary | null;
  setPeriodMode: (mode: AnkeGstr1PeriodMode) => void;
  setViewFilter: (filter: AnkeGstr1ViewFilter) => void;
  openFilterDrawer: () => void;
  closeFilterDrawer: () => void;
  exportPortalJson: (allowWithUnresolvedErrors?: boolean) => BuildGstr1PortalJsonResult;
}

// ============================================================================
// 2. Statutory Lookups, Official UQC Mapping & Date/Period Helpers
// ============================================================================

const OFFICIAL_UQC_MAP: Record<string, string> = {
  NOS: 'NOS-NUMBERS',
  NO: 'NOS-NUMBERS',
  NUMBERS: 'NOS-NUMBERS',
  PCS: 'PCS-PIECES',
  PC: 'PCS-PIECES',
  PIECES: 'PCS-PIECES',
  KG: 'KGS-KILOGRAMS',
  KGS: 'KGS-KILOGRAMS',
  KILOGRAMS: 'KGS-KILOGRAMS',
  GM: 'GMS-GRAMMES',
  GMS: 'GMS-GRAMMES',
  BOX: 'BOX-BOX',
  BOXES: 'BOX-BOX',
  MTR: 'MTR-METERS',
  MTRS: 'MTR-METERS',
  METERS: 'MTR-METERS',
  LTR: 'LTR-LITRES',
  LTRS: 'LTR-LITRES',
  SET: 'SET-SETS',
  SETS: 'SET-SETS',
  DOZ: 'DOZ-DOZENS',
  BAG: 'BAG-BAGS',
  BAGS: 'BAG-BAGS',
  BTL: 'BTL-BOTTLES',
  CTN: 'CTN-CARTONS',
  PAC: 'PAC-PACKS',
  ROL: 'ROL-ROLLS',
  SQF: 'SQF-SQUARE FEET',
  SQM: 'SQM-SQUARE METERS',
  TON: 'TON-TONNES',
  UNT: 'UNT-UNITS',
  NONE: 'OTH-OTHERS',
  OTH: 'OTH-OTHERS',
};

const FY_MONTHS_ORDER = [
  { monthNum: 4, short: 'Apr', name: 'April', yearOffset: 0 },
  { monthNum: 5, short: 'May', name: 'May', yearOffset: 0 },
  { monthNum: 6, short: 'Jun', name: 'June', yearOffset: 0 },
  { monthNum: 7, short: 'Jul', name: 'July', yearOffset: 0 },
  { monthNum: 8, short: 'Aug', name: 'August', yearOffset: 0 },
  { monthNum: 9, short: 'Sep', name: 'September', yearOffset: 0 },
  { monthNum: 10, short: 'Oct', name: 'October', yearOffset: 0 },
  { monthNum: 11, short: 'Nov', name: 'November', yearOffset: 0 },
  { monthNum: 12, short: 'Dec', name: 'December', yearOffset: 0 },
  { monthNum: 1, short: 'Jan', name: 'January', yearOffset: 1 },
  { monthNum: 2, short: 'Feb', name: 'February', yearOffset: 1 },
  { monthNum: 3, short: 'Mar', name: 'March', yearOffset: 1 },
] as const;

const STATE_BY_CODE = new Map<string, string>(
  INDIAN_GST_STATES.map((s) => [s.code, s.name])
);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function normalizeGstr1Uqc(rawUnit?: string | null): string {
  const clean = String(rawUnit || '').trim().toUpperCase();
  if (!clean) return 'OTH-OTHERS';
  if (clean.includes('-')) {
    const prefix = clean.split('-')[0].trim();
    if (OFFICIAL_UQC_MAP[prefix]) return OFFICIAL_UQC_MAP[prefix];
    return clean;
  }
  return OFFICIAL_UQC_MAP[clean] ?? 'OTH-OTHERS';
}

export function normalizeGstr1StateCode(raw?: string | null): string {
  const trimmed = String(raw || '').trim().toUpperCase();
  if (!trimmed) return '';
  const lead = trimmed.match(/^(\d{2})/);
  if (lead) {
    const code = lead[1];
    if (code === '96' || STATE_BY_CODE.has(code)) return code;
    return code;
  }
  const found = findIndianGstState(trimmed);
  return found ? found.code : '';
}

export function resolveStateName(stateCode: string): string {
  if (!stateCode) return 'Unassigned POS';
  if (stateCode === '96') return '96-Foreign Country (Export)';
  const name = STATE_BY_CODE.get(stateCode);
  return name ? `${stateCode}-${name}` : stateCode;
}

export function validateGstr1GstinFormat(
  rawGstin: string,
  enforceChecksum = false
): {
  isEmpty: boolean;
  valid: boolean;
  normalized: string;
  stateCode: string;
  checksumWarning?: string;
  error?: string;
} {
  const normalized = String(rawGstin || '').trim().toUpperCase();
  if (!normalized) {
    return { isEmpty: true, valid: true, normalized: '', stateCode: '' };
  }
  if (!GSTR1_GSTIN_REGEX.test(normalized)) {
    return {
      isEmpty: false,
      valid: false,
      normalized,
      stateCode: normalized.slice(0, 2),
      error: `Malformed 15-character GSTIN "${normalized}". Expected format: 2-digit State + 10-char PAN + Entity + Z + Checksum.`,
    };
  }
  const stateCode = normalized.slice(0, 2);
  if (!STATE_BY_CODE.has(stateCode)) {
    return {
      isEmpty: false,
      valid: false,
      normalized,
      stateCode,
      error: `Invalid GST state code "${stateCode}" in GSTIN "${normalized}".`,
    };
  }

  const checksumResult = validateGstinChecksum(normalized);
  if (!checksumResult.valid) {
    if (enforceChecksum) {
      return {
        isEmpty: false,
        valid: false,
        normalized,
        stateCode,
        error: checksumResult.error || `GSTIN Mod-36 checksum mismatch for "${normalized}".`,
      };
    }
    return {
      isEmpty: false,
      valid: true,
      normalized,
      stateCode,
      checksumWarning: checksumResult.error,
    };
  }

  return { isEmpty: false, valid: true, normalized, stateCode };
}

export function validateHsnSacCode(rawHsn: string): {
  cleaned: string;
  isMissing: boolean;
  isValidLength: boolean;
  note: string;
} {
  const cleaned = String(rawHsn || '').replace(/\s+/g, '').trim();
  if (!cleaned) {
    return {
      cleaned: '',
      isMissing: true,
      isValidLength: false,
      note: 'Missing HSN/SAC',
    };
  }
  const digitsOnly = /^\d+$/.test(cleaned);
  const validLen = digitsOnly && (cleaned.length === 4 || cleaned.length === 6 || cleaned.length === 8);
  if (!validLen) {
    return {
      cleaned,
      isMissing: false,
      isValidLength: false,
      note: `Invalid HSN/SAC "${cleaned}" (must be 4, 6, or 8 digits)`,
    };
  }
  return {
    cleaned,
    isMissing: false,
    isValidLength: true,
    note: `${cleaned.length}-digit valid`,
  };
}

export function parseFyStartYear(fyKey: string): number {
  const clean = normalizeFyKey(fyKey);
  const match = clean.match(/^(\d{4})_/);
  if (match) return Number(match[1]);
  const today = new Date();
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
}

export function getFyMonthOptions(fyKey: string): Array<{
  monthIso: string;
  label: string;
  fromDate: string;
  toDate: string;
  fp: string;
}> {
  const startYear = parseFyStartYear(fyKey);
  return FY_MONTHS_ORDER.map((m) => {
    const yr = startYear + m.yearOffset;
    const lastDay = new Date(yr, m.monthNum, 0).getDate();
    return {
      monthIso: `${yr}-${pad2(m.monthNum)}`,
      label: `${m.short} ${yr}`,
      fromDate: `${yr}-${pad2(m.monthNum)}-01`,
      toDate: `${yr}-${pad2(m.monthNum)}-${pad2(lastDay)}`,
      fp: `${pad2(m.monthNum)}${yr}`,
    };
  });
}

export function getQrmpQuarterOptions(fyKey: string): Array<{
  quarter: AnkeGstr1QuarterCode;
  label: string;
  fromDate: string;
  toDate: string;
  fp: string;
}> {
  const y1 = parseFyStartYear(fyKey);
  const y2 = y1 + 1;
  return [
    {
      quarter: 'Q1',
      label: `Q1 (Apr–Jun ${y1})`,
      fromDate: `${y1}-04-01`,
      toDate: `${y1}-06-30`,
      fp: `06${y1}`,
    },
    {
      quarter: 'Q2',
      label: `Q2 (Jul–Sep ${y1})`,
      fromDate: `${y1}-07-01`,
      toDate: `${y1}-09-30`,
      fp: `09${y1}`,
    },
    {
      quarter: 'Q3',
      label: `Q3 (Oct–Dec ${y1})`,
      fromDate: `${y1}-10-01`,
      toDate: `${y1}-12-31`,
      fp: `12${y1}`,
    },
    {
      quarter: 'Q4',
      label: `Q4 (Jan–Mar ${y2})`,
      fromDate: `${y2}-01-01`,
      toDate: `${y2}-03-31`,
      fp: `03${y2}`,
    },
  ];
}

export function resolveGstr1PeriodBounds(params: {
  fyKey: string;
  periodMode: AnkeGstr1PeriodMode;
  monthIso?: string;
  quarter?: AnkeGstr1QuarterCode;
  fromDate?: string;
  toDate?: string;
}): {
  fromDate: string;
  toDate: string;
  periodLabel: string;
  filingPeriodMmYyyy: string;
} {
  const y1 = parseFyStartYear(params.fyKey);
  const y2 = y1 + 1;

  if (params.periodMode === 'MONTHLY' && params.monthIso && /^\d{4}-\d{2}$/.test(params.monthIso)) {
    const [yrStr, moStr] = params.monthIso.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    const lastDay = new Date(yr, mo, 0).getDate();
    const monthMeta = FY_MONTHS_ORDER.find((m) => m.monthNum === mo);
    return {
      fromDate: `${yr}-${pad2(mo)}-01`,
      toDate: `${yr}-${pad2(mo)}-${pad2(lastDay)}`,
      periodLabel: `${monthMeta?.name ?? moStr} ${yr} (Monthly)`,
      filingPeriodMmYyyy: `${pad2(mo)}${yr}`,
    };
  }

  if (params.periodMode === 'QRMP_QUARTERLY') {
    const quarters = getQrmpQuarterOptions(params.fyKey);
    const matched = quarters.find((q) => q.quarter === (params.quarter ?? 'Q1')) ?? quarters[0];
    return {
      fromDate: matched.fromDate,
      toDate: matched.toDate,
      periodLabel: `QRMP ${matched.label}`,
      filingPeriodMmYyyy: matched.fp,
    };
  }

  const fromDate =
    params.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate)
      ? params.fromDate
      : `${y1}-04-01`;
  const toDate =
    params.toDate && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate)
      ? params.toDate
      : `${y2}-03-31`;
  const endParts = toDate.split('-');
  const fp = endParts.length === 3 ? `${endParts[1]}${endParts[0]}` : `03${y2}`;
  return {
    fromDate,
    toDate,
    periodLabel: `${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`,
    filingPeriodMmYyyy: fp,
  };
}

function formatDisplayDate(iso: string): string {
  const clean = String(iso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean || '—';
  const [y, m, d] = clean.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const moName = names[Number(m) - 1] ?? m;
  return `${d}-${moName}-${y}`;
}

function formatPortalDateDdMmYyyy(iso: string): string {
  const clean = String(iso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}-${m}-${y}`;
}

/**
 * Rule 91 CSV formula-injection neutralizer.
 */
export function sanitizeGstr1CsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedLead = raw.replace(/^[\uFEFF]/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedLead) ? `'${trimmedLead}` : trimmedLead;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

// ============================================================================
// 3. Outward Voucher Classifier & Normalization Helpers
// ============================================================================

function isVoucherExcludedDraftOrPending(v: AnkeVoucherRecord): boolean {
  const approval = String(v.approvalStatus ?? '').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return true;

  const status = String(v.status ?? '').toLowerCase();
  if (status === 'optional' || status === 'memorandum' || status === 'draft') return true;

  const tag = String(v.voucherStatusTag ?? '').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return true;

  if (v.isOptional === true || v.isMemorandum === true) return true;
  return false;
}

function isVoucherCancelled(v: AnkeVoucherRecord): boolean {
  if (v.cancelled === true || v.isCancelled === true) return true;
  const status = String(v.status ?? '').toLowerCase();
  return status === 'cancelled' || status === 'canceled';
}

function resolveOutwardVoucherKind(
  v: AnkeVoucherRecord,
  ledgerById: Map<string, AnkeLedgerMasterRecord>
): 'SALES' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | null {
  const rawType = String(v.voucherType || v.type || '').toUpperCase().trim();
  if (!rawType) return null;

  if (
    rawType === 'F8_SALES' ||
    rawType === 'SALES' ||
    rawType === 'SALES_INVOICE' ||
    rawType === 'TAX_INVOICE'
  ) {
    return 'SALES';
  }

  if (
    rawType === 'CREDIT_NOTE' ||
    rawType === 'ALT_F6_CREDIT_NOTE' ||
    rawType === 'CN' ||
    rawType.includes('CREDIT_NOTE') ||
    rawType === 'CREDIT NOTE'
  ) {
    // Credit Note issued to customer is outward supply reduction
    const direction = String(v.noteDirection ?? v.supplyDirection ?? '').toUpperCase();
    if (direction === 'INWARD' || direction === 'PURCHASE') return null;
    return 'CREDIT_NOTE';
  }

  if (
    rawType === 'DEBIT_NOTE' ||
    rawType === 'ALT_F5_DEBIT_NOTE' ||
    rawType === 'DN' ||
    rawType.includes('DEBIT_NOTE') ||
    rawType === 'DEBIT NOTE'
  ) {
    // Exclude purchase-return Debit Notes (inward ITC reversals) from outward GSTR-1
    const direction = String(v.noteDirection ?? v.supplyDirection ?? '').toUpperCase();
    if (direction === 'INWARD' || direction === 'PURCHASE') return null;
    if (direction === 'OUTWARD' || direction === 'SALES') return 'DEBIT_NOTE';
    if (v.itcReversalTag || String(v.gstr3bTable ?? '').includes('4(B)')) return null;

    const partyLedger = ledgerById.get(String(v.partyLedgerId ?? ''));
    const groupName = String(partyLedger?.groupName ?? partyLedger?.group ?? '').toLowerCase();
    if (groupName.includes('creditor') || groupName.includes('supplier')) {
      return null;
    }
    return 'DEBIT_NOTE';
  }

  return null;
}

function extractLinesFromVoucher(v: AnkeVoucherRecord): AnkeGstr1NormalizedLine[] {
  const rawLines = Array.isArray(v.lines)
    ? (v.lines as Array<Record<string, unknown>>)
    : Array.isArray(v.items)
    ? (v.items as Array<Record<string, unknown>>)
    : [];

  const result: AnkeGstr1NormalizedLine[] = [];

  for (const line of rawLines) {
    const qty = Number(line.qty ?? line.quantity ?? 0) || 0;
    const gstRate = Number(line.gstRate ?? line.ratePct ?? line.taxRate ?? 0) || 0;
    const rawTaxable =
      line.taxableValue !== undefined
        ? Number(line.taxableValue)
        : line.amount !== undefined
        ? Number(line.amount)
        : qty * (Number(line.rate ?? 0) || 0);
    const taxablePaise = toPaise(rawTaxable);
    const igstPaise = toPaise(Number(line.igstAmount ?? line.igst ?? 0) || 0);
    const cgstPaise = toPaise(Number(line.cgstAmount ?? line.cgst ?? 0) || 0);
    const sgstPaise = toPaise(Number(line.sgstAmount ?? line.sgst ?? 0) || 0);
    const cessPaise = toPaise(Number(line.cessAmount ?? line.cess ?? 0) || 0);
    const lineTotalPaise =
      line.lineTotal !== undefined
        ? toPaise(Number(line.lineTotal))
        : taxablePaise + igstPaise + cgstPaise + sgstPaise + cessPaise;

    const explicitCategory = String(
      line.gstTaxability ?? line.supplyCategory ?? line.taxability ?? ''
    )
      .toUpperCase()
      .trim();

    let supplyCategory: 'TAXABLE' | 'NIL_RATED' | 'EXEMPT' | 'NON_GST' = 'TAXABLE';
    if (explicitCategory === 'NON_GST' || explicitCategory === 'NON-GST' || line.isNonGst === true) {
      supplyCategory = 'NON_GST';
    } else if (explicitCategory === 'EXEMPT' || explicitCategory === 'EXEMPTED' || line.isExempt === true) {
      supplyCategory = 'EXEMPT';
    } else if (
      explicitCategory === 'NIL' ||
      explicitCategory === 'NIL_RATED' ||
      explicitCategory === 'NIL-RATED' ||
      line.isNilRated === true
    ) {
      supplyCategory = 'NIL_RATED';
    } else if (
      line.enableGst === false ||
      (gstRate === 0 && igstPaise === 0 && cgstPaise === 0 && sgstPaise === 0)
    ) {
      supplyCategory = line.enableGst === false ? 'EXEMPT' : 'NIL_RATED';
    }

    result.push({
      description: String(
        line.description ?? line.itemName ?? line.ledgerName ?? line.name ?? 'Goods / Services'
      ).trim(),
      hsnSac: String(line.hsnSac ?? line.hsn ?? line.hsnCode ?? line.sac ?? '').trim(),
      uqc: normalizeGstr1Uqc(String(line.uqc ?? line.unit ?? line.uom ?? 'NOS')),
      qty: roundToPaise(qty),
      gstRate: roundToPaise(gstRate),
      taxableValue: roundToPaise(taxablePaise / 100),
      taxablePaise,
      igst: roundToPaise(igstPaise / 100),
      igstPaise,
      cgst: roundToPaise(cgstPaise / 100),
      cgstPaise,
      sgst: roundToPaise(sgstPaise / 100),
      sgstPaise,
      cess: roundToPaise(cessPaise / 100),
      cessPaise,
      lineTotal: roundToPaise(lineTotalPaise / 100),
      lineTotalPaise,
      supplyCategory,
    });
  }

  // Fallback for voucher records that only carry top-level totals / rateWiseSummary
  if (result.length === 0) {
    const rateSummary = Array.isArray(v.rateWiseSummary)
      ? (v.rateWiseSummary as Array<Record<string, unknown>>)
      : [];
    if (rateSummary.length > 0) {
      for (const slab of rateSummary) {
        const taxablePaise = toPaise(Number(slab.taxableValue ?? 0));
        const igstPaise = toPaise(Number(slab.igstAmount ?? 0));
        const cgstPaise = toPaise(Number(slab.cgstAmount ?? 0));
        const sgstPaise = toPaise(Number(slab.sgstAmount ?? 0));
        const cessPaise = toPaise(Number(slab.cessAmount ?? 0));
        const rate = Number(slab.ratePct ?? 0) || 0;
        const lineTotalPaise = taxablePaise + igstPaise + cgstPaise + sgstPaise + cessPaise;
        result.push({
          description: String(v.tradeLedgerName ?? 'Outward Supply'),
          hsnSac: String(v.hsnSac ?? v.hsn ?? '').trim(),
          uqc: 'OTH-OTHERS',
          qty: 0,
          gstRate: roundToPaise(rate),
          taxableValue: roundToPaise(taxablePaise / 100),
          taxablePaise,
          igst: roundToPaise(igstPaise / 100),
          igstPaise,
          cgst: roundToPaise(cgstPaise / 100),
          cgstPaise,
          sgst: roundToPaise(sgstPaise / 100),
          sgstPaise,
          cess: roundToPaise(cessPaise / 100),
          cessPaise,
          lineTotal: roundToPaise(lineTotalPaise / 100),
          lineTotalPaise,
          supplyCategory: rate === 0 && igstPaise + cgstPaise + sgstPaise === 0 ? 'NIL_RATED' : 'TAXABLE',
        });
      }
    } else {
      const taxablePaise = toPaise(Number(v.taxableSubtotal ?? v.taxableValue ?? v.totalAmount ?? 0));
      const igstPaise = toPaise(Number(v.igstTotal ?? v.igst ?? 0));
      const cgstPaise = toPaise(Number(v.cgstTotal ?? v.cgst ?? 0));
      const sgstPaise = toPaise(Number(v.sgstTotal ?? v.sgst ?? 0));
      const cessPaise = toPaise(Number(v.cessTotal ?? v.cess ?? 0));
      const totalTaxPaise = igstPaise + cgstPaise + sgstPaise;
      const inferredRate =
        taxablePaise > 0 && totalTaxPaise > 0
          ? Math.round((totalTaxPaise / taxablePaise) * 100)
          : 0;
      const lineTotalPaise = taxablePaise + totalTaxPaise + cessPaise;
      if (lineTotalPaise > 0 || taxablePaise > 0) {
        result.push({
          description: String(v.tradeLedgerName ?? 'Outward Supply'),
          hsnSac: String(v.hsnSac ?? v.hsn ?? '').trim(),
          uqc: 'OTH-OTHERS',
          qty: 0,
          gstRate: inferredRate,
          taxableValue: roundToPaise(taxablePaise / 100),
          taxablePaise,
          igst: roundToPaise(igstPaise / 100),
          igstPaise,
          cgst: roundToPaise(cgstPaise / 100),
          cgstPaise,
          sgst: roundToPaise(sgstPaise / 100),
          sgstPaise,
          cess: roundToPaise(cessPaise / 100),
          cessPaise,
          lineTotal: roundToPaise(lineTotalPaise / 100),
          lineTotalPaise,
          supplyCategory: inferredRate === 0 && totalTaxPaise === 0 ? 'NIL_RATED' : 'TAXABLE',
        });
      }
    }
  }

  return result;
}

function splitVoucherSerial(voucherNo: string): { prefix: string; numeric: number | null } {
  const clean = String(voucherNo || '').trim();
  const match = clean.match(/^(.*?)(\d+)$/);
  if (!match) return { prefix: clean || 'DEFAULT', numeric: null };
  return {
    prefix: match[1] || 'DEFAULT',
    numeric: Number(match[2]),
  };
}

function compareVoucherSerials(a: string, b: string): number {
  const sa = splitVoucherSerial(a);
  const sb = splitVoucherSerial(b);
  if (sa.prefix === sb.prefix && sa.numeric !== null && sb.numeric !== null) {
    return sa.numeric - sb.numeric;
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// ============================================================================
// 4. Pre-Filing GST Validation Engine (`validateGstr1Vouchers`)
// ============================================================================

export function validateGstr1Vouchers(
  rows: readonly AnkeGstr1VoucherRow[],
  options: { companyStateCode: string; enforceGstinChecksum?: boolean }
): AnkeGstr1ValidationSummary {
  const allIssues: AnkeGstr1ValidationIssue[] = [];
  const uncertainIdSet = new Set<string>();

  for (const row of rows) {
    const voucherIssues: AnkeGstr1ValidationIssue[] = [];

    // 1. Recipient GSTIN Validation
    if (row.partyGstin) {
      const gstinCheck = validateGstr1GstinFormat(
        row.partyGstin,
        Boolean(options.enforceGstinChecksum)
      );
      if (!gstinCheck.valid) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'INVALID_GSTIN',
          severity: 'ERROR',
          message: gstinCheck.error || `Invalid recipient GSTIN "${row.partyGstin}".`,
          suggestedFix: 'Open voucher / Party Master and enter a valid 15-character GSTIN or clear GSTIN if unregistered.',
        });
      } else if (gstinCheck.checksumWarning) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'GSTIN_CHECKSUM_WARNING',
          severity: 'WARNING',
          message: gstinCheck.checksumWarning,
          suggestedFix: 'Verify the 15th checksum digit of the customer GSTIN on the GST portal.',
        });
      }
    }

    // 2. Place of Supply Validation (not mandatory to be Indian state for Exports 96)
    if (!row.isExport) {
      const posValid = Boolean(row.placeOfSupplyCode && STATE_BY_CODE.has(row.placeOfSupplyCode));
      if (!posValid) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'MISSING_POS',
          severity: 'ERROR',
          message: row.placeOfSupplyCode
            ? `Unrecognized Place of Supply state code "${row.placeOfSupplyCode}".`
            : 'Missing Place of Supply (POS) state code.',
          suggestedFix: 'Set a valid 2-digit Indian GST State Code (e.g., 24-Gujarat, 27-Maharashtra) on the voucher.',
        });
      }
    }

    // 3. Tax-Type Mismatch (CGST+SGST on Inter-State, IGST on Intra-State, or mixed)
    const hasCgstOrSgst = row.cgstPaise > 0 || row.sgstPaise > 0;
    const hasIgst = row.igstPaise > 0;
    const compState = options.companyStateCode;

    if (hasCgstOrSgst && hasIgst) {
      voucherIssues.push({
        voucherId: row.voucherId,
        voucherNo: row.voucherNo,
        voucherDate: row.voucherDate,
        voucherType: row.voucherType,
        partyName: row.partyName,
        code: 'TAX_TYPE_MISMATCH',
        severity: 'ERROR',
        message: 'Both IGST and CGST/SGST are charged on the same voucher.',
        suggestedFix: 'Re-save voucher with either Intra-State (CGST+SGST) or Inter-State (IGST) tax ledgers only.',
      });
    } else if (compState && row.placeOfSupplyCode && !row.isExport) {
      const interStateSupply = row.isSez || row.placeOfSupplyCode !== compState;
      if (interStateSupply && hasCgstOrSgst) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'TAX_TYPE_MISMATCH',
          severity: 'ERROR',
          message: `CGST/SGST charged on Inter-State / SEZ supply (Company ${compState} → POS ${row.placeOfSupplyCode}).`,
          suggestedFix: 'Alter the voucher to charge Output IGST instead of CGST + SGST.',
        });
      } else if (!interStateSupply && hasIgst) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'TAX_TYPE_MISMATCH',
          severity: 'ERROR',
          message: `IGST charged on Intra-State supply (Company ${compState} → POS ${row.placeOfSupplyCode}).`,
          suggestedFix: 'Alter the voucher to charge Output CGST + Output SGST instead of IGST.',
        });
      }
    }

    // 4. HSN/SAC Validation on taxable lines
    let flaggedMissingHsn = false;
    let flaggedInvalidHsn = false;
    for (const line of row.lines) {
      if (line.taxablePaise <= 0 && line.lineTotalPaise <= 0) continue;
      const hsnCheck = validateHsnSacCode(line.hsnSac);
      if (hsnCheck.isMissing && !flaggedMissingHsn) {
        flaggedMissingHsn = true;
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'MISSING_HSN_SAC',
          severity: 'ERROR',
          message: `Missing HSN/SAC code on line "${line.description || 'Item'}".`,
          suggestedFix: 'Enter a valid 4-digit, 6-digit, or 8-digit HSN/SAC code on the item or voucher line.',
        });
      } else if (!hsnCheck.isMissing && !hsnCheck.isValidLength && !flaggedInvalidHsn) {
        flaggedInvalidHsn = true;
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'INVALID_HSN_LENGTH',
          severity: 'ERROR',
          message: `${hsnCheck.note} on line "${line.description || 'Item'}".`,
          suggestedFix: 'Update HSN/SAC to a valid 4-digit, 6-digit, or 8-digit numeric code per GST Table 12 rules.',
        });
      }
    }

    // 5. Credit / Debit Note Original Invoice Reference Check (Rule 71)
    if (row.voucherType === 'CREDIT_NOTE' || row.voucherType === 'DEBIT_NOTE') {
      if (!row.originalInvoiceNo || !row.originalInvoiceDate) {
        voucherIssues.push({
          voucherId: row.voucherId,
          voucherNo: row.voucherNo,
          voucherDate: row.voucherDate,
          voucherType: row.voucherType,
          partyName: row.partyName,
          code: 'CDN_MISSING_ORIGINAL_REF',
          severity: 'ERROR',
          message: `${row.voucherType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'} is missing Original Invoice Number or Original Invoice Date.`,
          suggestedFix: 'Open the Credit/Debit Note and link the Original Invoice No. and Date for Table 9B compliance.',
        });
      }
    }

    // 6. Export Shipping Bill & Port Code Check (Table 6A)
    if (row.isExport && (!row.shippingBillNo || !row.shippingBillDate || !row.portCode)) {
      voucherIssues.push({
        voucherId: row.voucherId,
        voucherNo: row.voucherNo,
        voucherDate: row.voucherDate,
        voucherType: row.voucherType,
        partyName: row.partyName,
        code: 'EXPORT_MISSING_SHIPPING_META',
        severity: 'WARNING',
        message: 'Export invoice is missing Shipping Bill Number, Date, or 6-char Port Code.',
        suggestedFix: 'Populate Shipping Bill No., Shipping Bill Date, and Port Code before filing Table 6A.',
      });
    }

    row.issues = voucherIssues;
    row.hasErrors = voucherIssues.some((i) => i.severity === 'ERROR');
    if (row.hasErrors) {
      uncertainIdSet.add(row.voucherId);
    }
    allIssues.push(...voucherIssues);
  }

  const errorCount = allIssues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = allIssues.filter((i) => i.severity === 'WARNING').length;

  return {
    issues: allIssues,
    errorCount,
    warningCount,
    uncertainVoucherIds: Array.from(uncertainIdSet),
    uncertainVoucherCount: uncertainIdSet.size,
    isReadyForPortalExport: errorCount === 0,
  };
}

// ============================================================================
// 5. Automated Table-Wise GSTR-1 Computation Engine (`computeGstr1ReturnSummary`)
// ============================================================================

export function computeGstr1ReturnSummary(
  params: ComputeGstr1Params
): AnkeGstr1ReturnSummary {
  const companyId = normalizeCompanyId(params.companyId || 'CMP_10001');
  const companyName = String(params.companyName || 'Anke Cloud OS Company').trim();
  const companyGstin = String(params.companyGstin || '').trim().toUpperCase();
  const companyStateCode =
    normalizeGstr1StateCode(params.companyStateCode) ||
    (companyGstin.length >= 2 ? normalizeGstr1StateCode(companyGstin.slice(0, 2)) : '') ||
    '24';
  const companyStateName = resolveStateName(companyStateCode);

  const periodMode: AnkeGstr1PeriodMode = params.periodMode ?? 'MONTHLY';
  const fyKey = params.fyKey
    ? normalizeFyKey(params.fyKey)
    : resolveIndianFyFromIsoDate(params.fromDate || getLocalTodayIso()).fyKey;

  const periodBounds = resolveGstr1PeriodBounds({
    fyKey,
    periodMode,
    monthIso: params.monthIso,
    quarter: params.quarter,
    fromDate: params.fromDate,
    toDate: params.toDate,
  });

  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  const ledgerByName = new Map<string, AnkeLedgerMasterRecord>();
  for (const ledger of params.ledgers ?? []) {
    if (ledger.id) ledgerById.set(ledger.id, ledger);
    if (ledger.name) ledgerByName.set(ledger.name.trim().toLowerCase(), ledger);
  }

  let excludedDraftCount = 0;
  let cancelledVoucherCount = 0;

  // Table 13 Document Series accumulator (includes cancelled vouchers in period)
  const docSeriesMap = new Map<
    string,
    {
      docNum: 1 | 4 | 5;
      docTypeLabel: 'Invoices for outward supply' | 'Debit Note' | 'Credit Note';
      seriesPrefix: string;
      serials: string[];
      cancelledCount: number;
    }
  >();

  const processedVouchers: AnkeGstr1VoucherRow[] = [];

  for (const v of params.vouchers ?? []) {
    const outwardKind = resolveOutwardVoucherKind(v, ledgerById);
    if (!outwardKind) continue;

    const vDate = String(v.date || '').trim();
    if (!vDate || vDate < periodBounds.fromDate || vDate > periodBounds.toDate) {
      continue;
    }

    if (isVoucherExcludedDraftOrPending(v)) {
      excludedDraftCount += 1;
      continue;
    }

    const voucherNo = String(v.voucherNo || v.invoiceNo || v.number || v.id || '').trim();
    const cancelled = isVoucherCancelled(v);

    // Record into Table 13 Documents Issued regardless of cancellation
    const docNum: 1 | 4 | 5 =
      outwardKind === 'SALES' ? 1 : outwardKind === 'DEBIT_NOTE' ? 4 : 5;
    const docTypeLabel: 'Invoices for outward supply' | 'Debit Note' | 'Credit Note' =
      outwardKind === 'SALES'
        ? 'Invoices for outward supply'
        : outwardKind === 'DEBIT_NOTE'
        ? 'Debit Note'
        : 'Credit Note';
    const { prefix } = splitVoucherSerial(voucherNo);
    const seriesKey = `${docNum}::${prefix}`;
    let seriesBucket = docSeriesMap.get(seriesKey);
    if (!seriesBucket) {
      seriesBucket = {
        docNum,
        docTypeLabel,
        seriesPrefix: prefix,
        serials: [],
        cancelledCount: 0,
      };
      docSeriesMap.set(seriesKey, seriesBucket);
    }
    if (voucherNo) seriesBucket.serials.push(voucherNo);

    if (cancelled) {
      cancelledVoucherCount += 1;
      seriesBucket.cancelledCount += 1;
      continue;
    }

    // Resolve party metadata from voucher + masters.anke fallback
    const partyLedgerId = String(v.partyLedgerId ?? '');
    const partyName = String(v.partyLedgerName ?? v.partyName ?? 'Cash / Walk-in Customer').trim();
    const partyMaster =
      ledgerById.get(partyLedgerId) ?? ledgerByName.get(partyName.toLowerCase());

    const rawPartyGstin = String(v.partyGstin ?? partyMaster?.gstin ?? '').trim().toUpperCase();
    const gstinFmt = validateGstr1GstinFormat(rawPartyGstin, Boolean(params.enforceGstinChecksum));
    const isRegisteredParty = !gstinFmt.isEmpty && gstinFmt.valid;

    const rawExportType = String(v.exportType ?? v.expTyp ?? '').trim().toUpperCase();
    const rawSupplyType = String(v.supplyType ?? v.gstr1SupplyType ?? '').trim().toUpperCase();
    const shippingBillNo = String(v.shippingBillNo ?? v.sbnum ?? '').trim();
    const shippingBillDate = String(v.shippingBillDate ?? v.sbdt ?? '').trim();
    const portCode = String(v.portCode ?? v.sbpcode ?? '').trim().toUpperCase();

    const rawPos = String(
      v.placeOfSupplyCode ??
        v.placeOfSupply ??
        v.pos ??
        (isRegisteredParty ? gstinFmt.stateCode : '') ??
        partyMaster?.stateCode ??
        partyMaster?.state ??
        ''
    ).trim();
    const posCode = normalizeGstr1StateCode(rawPos);

    const isExport =
      v.isExport === true ||
      rawSupplyType === 'EXPORT' ||
      rawExportType === 'WPAY' ||
      rawExportType === 'WOPAY' ||
      posCode === '96' ||
      Boolean(shippingBillNo);

    const rawSezType = String(v.sezType ?? v.invTyp ?? v.invoiceType ?? '').trim().toUpperCase();
    const partyRegType = String(
      v.partyRegistrationType ?? partyMaster?.gstRegistrationType ?? ''
    )
      .trim()
      .toUpperCase();
    const isSez =
      !isExport &&
      (v.isSez === true ||
        rawSezType === 'SEWP' ||
        rawSezType === 'SEWOP' ||
        partyRegType === 'SEZ' ||
        rawSupplyType === 'SEZ');

    const isReverseCharge =
      v.isReverseCharge === true || String(v.rchrg ?? '').toUpperCase() === 'Y';

    const lines = extractLinesFromVoucher(v);

    let taxablePaise = 0;
    let igstPaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let cessPaise = 0;

    for (const l of lines) {
      taxablePaise += l.taxablePaise;
      igstPaise += l.igstPaise;
      cgstPaise += l.cgstPaise;
      sgstPaise += l.sgstPaise;
      cessPaise += l.cessPaise;
    }

    // If voucher top-level tax totals exist and lines had 0 tax, sync cleanly
    if (igstPaise === 0 && cgstPaise === 0 && sgstPaise === 0) {
      const topIgst = toPaise(Number(v.igstTotal ?? v.igst ?? 0));
      const topCgst = toPaise(Number(v.cgstTotal ?? v.cgst ?? 0));
      const topSgst = toPaise(Number(v.sgstTotal ?? v.sgst ?? 0));
      const topCess = toPaise(Number(v.cessTotal ?? v.cess ?? 0));
      if (topIgst + topCgst + topSgst + topCess > 0) {
        igstPaise = topIgst;
        cgstPaise = topCgst;
        sgstPaise = topSgst;
        cessPaise = topCess;
      }
    }

    const totalTaxPaise = igstPaise + cgstPaise + sgstPaise + cessPaise;
    const rawInvoiceTotal =
      v.totalAmount !== undefined
        ? Number(v.totalAmount)
        : v.grandTotal !== undefined
        ? Number(v.grandTotal)
        : (taxablePaise + totalTaxPaise) / 100;
    const invoiceValuePaise = toPaise(rawInvoiceTotal);

    const exportType: 'WPAY' | 'WOPAY' | null = isExport
      ? rawExportType === 'WPAY' || rawExportType === 'WOPAY'
        ? (rawExportType as 'WPAY' | 'WOPAY')
        : igstPaise > 0
        ? 'WPAY'
        : 'WOPAY'
      : null;

    const sezPaymentType: 'SEWP' | 'SEWOP' | null = isSez
      ? rawSezType === 'SEWP' || rawSezType === 'SEWOP'
        ? (rawSezType as 'SEWP' | 'SEWOP')
        : igstPaise > 0
        ? 'SEWP'
        : 'SEWOP'
      : null;

    const effectivePosCode = isExport ? '96' : posCode;
    const isInterState =
      isExport ||
      isSez ||
      Boolean(companyStateCode && effectivePosCode && effectivePosCode !== companyStateCode);

    const noteSign: 1 | -1 = outwardKind === 'CREDIT_NOTE' ? -1 : 1;

    // Determine primary GSTR-1 table (will re-evaluate uncertain status after validation)
    const allLinesNilOrExempt =
      !isExport &&
      !isSez &&
      lines.length > 0 &&
      lines.every((l) => l.supplyCategory !== 'TAXABLE') &&
      totalTaxPaise === 0;

    let primaryTable: AnkeGstr1TableCode = '7_B2CS';

    if (!gstinFmt.isEmpty && !gstinFmt.valid) {
      primaryTable = 'UNCERTAIN';
    } else if (outwardKind === 'CREDIT_NOTE' || outwardKind === 'DEBIT_NOTE') {
      primaryTable = isRegisteredParty ? '9B_CDNR' : '9B_CDNUR';
    } else if (isExport) {
      primaryTable = '6A_EXPORTS';
    } else if (allLinesNilOrExempt) {
      primaryTable = '8_NIL_EXEMPT';
    } else if (isRegisteredParty) {
      if (isSez) primaryTable = '4C_B2B_SEZ';
      else if (isReverseCharge) primaryTable = '4B_B2B_RCM';
      else primaryTable = '4A_B2B_REGULAR';
    } else {
      // Unregistered outward supply: B2CL if Inter-State AND Invoice Value > ₹1,00,000
      if (isInterState && invoiceValuePaise > toPaise(GSTR1_B2CL_THRESHOLD)) {
        primaryTable = '5_B2CL';
      } else {
        primaryTable = '7_B2CS';
      }
    }

    processedVouchers.push({
      voucherId: String(v.id || voucherNo),
      voucherNo,
      voucherDate: vDate,
      voucherType: outwardKind,
      rawVoucherType: String(v.voucherType || v.type || outwardKind),
      partyLedgerId,
      partyName,
      partyGstin: rawPartyGstin,
      isRegisteredParty,
      placeOfSupplyCode: effectivePosCode,
      placeOfSupplyName: resolveStateName(effectivePosCode),
      isInterState,
      isReverseCharge,
      isSez,
      sezPaymentType,
      isExport,
      exportType,
      shippingBillNo,
      shippingBillDate,
      portCode,
      originalInvoiceNo: String(v.originalInvoiceNo ?? '').trim(),
      originalInvoiceDate: String(v.originalInvoiceDate ?? '').trim(),
      reasonCode: String(v.reasonCode ?? '').trim(),
      noteSign,
      primaryTable,
      invoiceValue: roundToPaise(invoiceValuePaise / 100),
      invoiceValuePaise,
      taxableValue: roundToPaise(taxablePaise / 100),
      taxablePaise,
      igst: roundToPaise(igstPaise / 100),
      igstPaise,
      cgst: roundToPaise(cgstPaise / 100),
      cgstPaise,
      sgst: roundToPaise(sgstPaise / 100),
      sgstPaise,
      cess: roundToPaise(cessPaise / 100),
      cessPaise,
      totalTax: roundToPaise(totalTaxPaise / 100),
      totalTaxPaise,
      lines,
      issues: [],
      hasErrors: false,
    });
  }

  // Sort chronologically then by voucherNo
  processedVouchers.sort((a, b) =>
    a.voucherDate !== b.voucherDate
      ? a.voucherDate.localeCompare(b.voucherDate)
      : compareVoucherSerials(a.voucherNo, b.voucherNo)
  );

  // Run Pre-Filing Validation Engine
  const validation = validateGstr1Vouchers(processedVouchers, {
    companyStateCode,
    enforceGstinChecksum: params.enforceGstinChecksum,
  });

  // Partition into GSTR-1 Tables
  const b2bRegular: AnkeGstr1VoucherRow[] = [];
  const b2bRcm: AnkeGstr1VoucherRow[] = [];
  const b2bSez: AnkeGstr1VoucherRow[] = [];
  const b2clVouchers: AnkeGstr1VoucherRow[] = [];
  const exportsVouchers: AnkeGstr1VoucherRow[] = [];
  const b2csVouchers: AnkeGstr1VoucherRow[] = [];
  const nilExemptVouchers: AnkeGstr1VoucherRow[] = [];
  const cdnrVouchers: AnkeGstr1VoucherRow[] = [];
  const cdnurVouchers: AnkeGstr1VoucherRow[] = [];
  const uncertainVouchers: AnkeGstr1VoucherRow[] = [];

  for (const row of processedVouchers) {
    if (row.hasErrors) {
      uncertainVouchers.push(row);
    }
    // Malformed GSTIN cannot enter B2B/CDNR; keep strictly in Uncertain
    if (row.primaryTable === 'UNCERTAIN') {
      continue;
    }

    switch (row.primaryTable) {
      case '4A_B2B_REGULAR':
        b2bRegular.push(row);
        break;
      case '4B_B2B_RCM':
        b2bRcm.push(row);
        break;
      case '4C_B2B_SEZ':
        b2bSez.push(row);
        break;
      case '5_B2CL':
        b2clVouchers.push(row);
        break;
      case '6A_EXPORTS':
        exportsVouchers.push(row);
        break;
      case '7_B2CS':
        b2csVouchers.push(row);
        break;
      case '8_NIL_EXEMPT':
        nilExemptVouchers.push(row);
        break;
      case '9B_CDNR':
        cdnrVouchers.push(row);
        break;
      case '9B_CDNUR':
        cdnurVouchers.push(row);
        break;
      default:
        break;
    }
  }

  // Table 5 B2CL Grouped by POS + GST Rate
  const b2clGroupMap = new Map<string, AnkeGstr1B2clGroupRow>();
  for (const v of b2clVouchers) {
    const byRate = new Map<number, { taxablePaise: number; igstPaise: number; cessPaise: number }>();
    for (const line of v.lines) {
      if (line.supplyCategory !== 'TAXABLE') continue;
      const cur = byRate.get(line.gstRate) ?? { taxablePaise: 0, igstPaise: 0, cessPaise: 0 };
      cur.taxablePaise += line.taxablePaise;
      cur.igstPaise += line.igstPaise;
      cur.cessPaise += line.cessPaise;
      byRate.set(line.gstRate, cur);
    }
    for (const [rate, agg] of byRate.entries()) {
      const key = `${v.placeOfSupplyCode}::${rate}`;
      let grp = b2clGroupMap.get(key);
      if (!grp) {
        grp = {
          placeOfSupplyCode: v.placeOfSupplyCode,
          placeOfSupplyName: v.placeOfSupplyName,
          gstRate: rate,
          voucherCount: 0,
          invoiceValue: 0,
          invoiceValuePaise: 0,
          taxableValue: 0,
          taxablePaise: 0,
          igst: 0,
          igstPaise: 0,
          cess: 0,
          cessPaise: 0,
          vouchers: [],
        };
        b2clGroupMap.set(key, grp);
      }
      grp.voucherCount += 1;
      grp.invoiceValuePaise += v.invoiceValuePaise;
      grp.taxablePaise += agg.taxablePaise;
      grp.igstPaise += agg.igstPaise;
      grp.cessPaise += agg.cessPaise;
      grp.vouchers.push(v);
    }
  }
  const b2clGrouped = Array.from(b2clGroupMap.values())
    .map((g) => ({
      ...g,
      invoiceValue: roundToPaise(g.invoiceValuePaise / 100),
      taxableValue: roundToPaise(g.taxablePaise / 100),
      igst: roundToPaise(g.igstPaise / 100),
      cess: roundToPaise(g.cessPaise / 100),
    }))
    .sort((a, b) =>
      a.placeOfSupplyCode !== b.placeOfSupplyCode
        ? a.placeOfSupplyCode.localeCompare(b.placeOfSupplyCode)
        : a.gstRate - b.gstRate
    );

  // Table 7 B2CS Consolidated by Supply Type (INTRA/INTER), POS, and GST Rate
  const b2csMap = new Map<string, AnkeGstr1B2csRow>();
  for (const v of b2csVouchers) {
    const splyTy: 'INTRA' | 'INTER' = v.isInterState ? 'INTER' : 'INTRA';
    const seenRates = new Set<number>();
    for (const line of v.lines) {
      if (line.supplyCategory !== 'TAXABLE') continue;
      const key = `${splyTy}::${v.placeOfSupplyCode}::${line.gstRate}`;
      let bucket = b2csMap.get(key);
      if (!bucket) {
        bucket = {
          supplyType: splyTy,
          placeOfSupplyCode: v.placeOfSupplyCode,
          placeOfSupplyName: v.placeOfSupplyName,
          gstRate: line.gstRate,
          voucherCount: 0,
          taxableValue: 0,
          taxablePaise: 0,
          igst: 0,
          igstPaise: 0,
          cgst: 0,
          cgstPaise: 0,
          sgst: 0,
          sgstPaise: 0,
          cess: 0,
          cessPaise: 0,
        };
        b2csMap.set(key, bucket);
      }
      if (!seenRates.has(line.gstRate)) {
        bucket.voucherCount += 1;
        seenRates.add(line.gstRate);
      }
      bucket.taxablePaise += line.taxablePaise;
      bucket.igstPaise += line.igstPaise;
      bucket.cgstPaise += line.cgstPaise;
      bucket.sgstPaise += line.sgstPaise;
      bucket.cessPaise += line.cessPaise;
    }
  }
  const b2csConsolidated = Array.from(b2csMap.values())
    .map((b) => ({
      ...b,
      taxableValue: roundToPaise(b.taxablePaise / 100),
      igst: roundToPaise(b.igstPaise / 100),
      cgst: roundToPaise(b.cgstPaise / 100),
      sgst: roundToPaise(b.sgstPaise / 100),
      cess: roundToPaise(b.cessPaise / 100),
    }))
    .sort((a, b) =>
      a.supplyType !== b.supplyType
        ? a.supplyType.localeCompare(b.supplyType)
        : a.placeOfSupplyCode !== b.placeOfSupplyCode
        ? a.placeOfSupplyCode.localeCompare(b.placeOfSupplyCode)
        : a.gstRate - b.gstRate
    );

  // Table 8 Nil Rated, Exempted & Non-GST (4 official portal categories — captures both full-nil invoices and nil lines inside mixed invoices)
  const nilBucketMap = new Map<
    'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C',
    AnkeGstr1NilExemptRow
  >([
    [
      'INTRB2B',
      {
        portalCode: 'INTRB2B',
        label: 'Inter-State supplies to registered persons',
        nilRatedAmount: 0,
        nilRatedPaise: 0,
        exemptedAmount: 0,
        exemptedPaise: 0,
        nonGstAmount: 0,
        nonGstPaise: 0,
        totalAmount: 0,
        totalPaise: 0,
      },
    ],
    [
      'INTRAB2B',
      {
        portalCode: 'INTRAB2B',
        label: 'Intra-State supplies to registered persons',
        nilRatedAmount: 0,
        nilRatedPaise: 0,
        exemptedAmount: 0,
        exemptedPaise: 0,
        nonGstAmount: 0,
        nonGstPaise: 0,
        totalAmount: 0,
        totalPaise: 0,
      },
    ],
    [
      'INTRB2C',
      {
        portalCode: 'INTRB2C',
        label: 'Inter-State supplies to unregistered persons',
        nilRatedAmount: 0,
        nilRatedPaise: 0,
        exemptedAmount: 0,
        exemptedPaise: 0,
        nonGstAmount: 0,
        nonGstPaise: 0,
        totalAmount: 0,
        totalPaise: 0,
      },
    ],
    [
      'INTRAB2C',
      {
        portalCode: 'INTRAB2C',
        label: 'Intra-State supplies to unregistered persons',
        nilRatedAmount: 0,
        nilRatedPaise: 0,
        exemptedAmount: 0,
        exemptedPaise: 0,
        nonGstAmount: 0,
        nonGstPaise: 0,
        totalAmount: 0,
        totalPaise: 0,
      },
    ],
  ]);

  for (const v of processedVouchers) {
    if (v.primaryTable === 'UNCERTAIN' || v.isExport || v.isSez) continue;
    const portalCode: 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C' = v.isRegisteredParty
      ? v.isInterState
        ? 'INTRB2B'
        : 'INTRAB2B'
      : v.isInterState
      ? 'INTRB2C'
      : 'INTRAB2C';
    const bucket = nilBucketMap.get(portalCode)!;
    const sign = v.noteSign;

    for (const line of v.lines) {
      if (line.supplyCategory === 'NIL_RATED') {
        bucket.nilRatedPaise += sign * line.taxablePaise;
      } else if (line.supplyCategory === 'EXEMPT') {
        bucket.exemptedPaise += sign * line.taxablePaise;
      } else if (line.supplyCategory === 'NON_GST') {
        bucket.nonGstPaise += sign * line.taxablePaise;
      }
    }
  }
  const nilExemptBuckets = Array.from(nilBucketMap.values()).map((b) => {
    const totalPaise = b.nilRatedPaise + b.exemptedPaise + b.nonGstPaise;
    return {
      ...b,
      nilRatedAmount: roundToPaise(b.nilRatedPaise / 100),
      exemptedAmount: roundToPaise(b.exemptedPaise / 100),
      nonGstAmount: roundToPaise(b.nonGstPaise / 100),
      totalPaise,
      totalAmount: roundToPaise(totalPaise / 100),
    };
  });

  // Table 12 HSN-Wise Summary (net of Credit/Debit notes)
  const hsnMap = new Map<string, AnkeGstr1HsnSummaryRow>();
  for (const v of processedVouchers) {
    if (v.primaryTable === 'UNCERTAIN') continue;
    const sign = v.noteSign;
    for (const line of v.lines) {
      const hsnCheck = validateHsnSacCode(line.hsnSac);
      const codeKey = hsnCheck.cleaned || 'UNSPECIFIED';
      const groupKey = `${codeKey}::${line.uqc}::${line.gstRate}`;
      let hsnRow = hsnMap.get(groupKey);
      if (!hsnRow) {
        hsnRow = {
          hsnCode: codeKey,
          description: line.description || 'Goods / Services',
          uqc: line.uqc,
          gstRate: line.gstRate,
          totalQty: 0,
          totalValue: 0,
          totalValuePaise: 0,
          taxableValue: 0,
          taxablePaise: 0,
          igst: 0,
          igstPaise: 0,
          cgst: 0,
          cgstPaise: 0,
          sgst: 0,
          sgstPaise: 0,
          cess: 0,
          cessPaise: 0,
          isValidHsnLength: hsnCheck.isValidLength,
          hsnLengthNote: hsnCheck.note,
        };
        hsnMap.set(groupKey, hsnRow);
      }
      hsnRow.totalQty = roundToPaise(hsnRow.totalQty + sign * line.qty);
      hsnRow.taxablePaise += sign * line.taxablePaise;
      hsnRow.igstPaise += sign * line.igstPaise;
      hsnRow.cgstPaise += sign * line.cgstPaise;
      hsnRow.sgstPaise += sign * line.sgstPaise;
      hsnRow.cessPaise += sign * line.cessPaise;
      hsnRow.totalValuePaise +=
        sign *
        (line.taxablePaise + line.igstPaise + line.cgstPaise + line.sgstPaise + line.cessPaise);
    }
  }
  const hsnSummary = Array.from(hsnMap.values())
    .map((h) => ({
      ...h,
      totalValue: roundToPaise(h.totalValuePaise / 100),
      taxableValue: roundToPaise(h.taxablePaise / 100),
      igst: roundToPaise(h.igstPaise / 100),
      cgst: roundToPaise(h.cgstPaise / 100),
      sgst: roundToPaise(h.sgstPaise / 100),
      cess: roundToPaise(h.cessPaise / 100),
    }))
    .sort((a, b) =>
      a.hsnCode !== b.hsnCode
        ? a.hsnCode.localeCompare(b.hsnCode)
        : a.gstRate - b.gstRate
    );

  // Table 13 Documents Issued
  const documentsIssued: AnkeGstr1DocIssuedRow[] = Array.from(docSeriesMap.values())
    .map((series) => {
      const sorted = [...series.serials].sort(compareVoucherSerials);
      const totalNumber = sorted.length;
      const netIssued = Math.max(0, totalNumber - series.cancelledCount);
      return {
        docNum: series.docNum,
        docTypeLabel: series.docTypeLabel,
        seriesPrefix: series.seriesPrefix,
        fromSerial: sorted[0] ?? '—',
        toSerial: sorted[sorted.length - 1] ?? '—',
        totalNumber,
        cancelledCount: series.cancelledCount,
        netIssued,
      };
    })
    .sort((a, b) =>
      a.docNum !== b.docNum
        ? a.docNum - b.docNum
        : a.seriesPrefix.localeCompare(b.seriesPrefix)
    );

  // Helper to aggregate voucher rows into a table summary row
  const buildVoucherTableRow = (
    tableCode: AnkeGstr1TableCode,
    tableNumber: string,
    title: string,
    subtitle: string,
    rows: readonly AnkeGstr1VoucherRow[],
    applyNoteSign = false,
    isAlertRow = false
  ): AnkeGstr1TableSummaryRow => {
    let taxablePaise = 0;
    let igstPaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let cessPaise = 0;
    let invoiceValuePaise = 0;

    for (const r of rows) {
      const sign = applyNoteSign ? r.noteSign : 1;
      taxablePaise += sign * r.taxablePaise;
      igstPaise += sign * r.igstPaise;
      cgstPaise += sign * r.cgstPaise;
      sgstPaise += sign * r.sgstPaise;
      cessPaise += sign * r.cessPaise;
      invoiceValuePaise += sign * r.invoiceValuePaise;
    }

    const totalTaxPaise = igstPaise + cgstPaise + sgstPaise + cessPaise;
    return {
      tableCode,
      tableNumber,
      title,
      subtitle,
      voucherCount: rows.length,
      taxableValue: roundToPaise(taxablePaise / 100),
      taxablePaise,
      igst: roundToPaise(igstPaise / 100),
      igstPaise,
      cgst: roundToPaise(cgstPaise / 100),
      cgstPaise,
      sgst: roundToPaise(sgstPaise / 100),
      sgstPaise,
      cess: roundToPaise(cessPaise / 100),
      cessPaise,
      totalTax: roundToPaise(totalTaxPaise / 100),
      totalTaxPaise,
      invoiceValue: roundToPaise(invoiceValuePaise / 100),
      invoiceValuePaise,
      isAlertRow,
    };
  };

  const nilTotalPaise = nilExemptBuckets.reduce((acc, b) => acc + b.totalPaise, 0);
  const hsnTotals = hsnSummary.reduce(
    (acc, h) => ({
      taxablePaise: acc.taxablePaise + h.taxablePaise,
      igstPaise: acc.igstPaise + h.igstPaise,
      cgstPaise: acc.cgstPaise + h.cgstPaise,
      sgstPaise: acc.sgstPaise + h.sgstPaise,
      cessPaise: acc.cessPaise + h.cessPaise,
      totalValuePaise: acc.totalValuePaise + h.totalValuePaise,
    }),
    { taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0, totalValuePaise: 0 }
  );
  const docsNetTotal = documentsIssued.reduce((acc, d) => acc + d.netIssued, 0);

  const tables: AnkeGstr1TableSummaryRow[] = [
    buildVoucherTableRow(
      '4A_B2B_REGULAR',
      '4A',
      'B2B Invoices — Regular',
      'Taxable outward supplies to registered persons (valid 15-char GSTIN)',
      b2bRegular
    ),
    buildVoucherTableRow(
      '4B_B2B_RCM',
      '4B',
      'B2B Invoices — Reverse Charge',
      'Registered outward supplies attracting tax under Reverse Charge Mechanism',
      b2bRcm
    ),
    buildVoucherTableRow(
      '4C_B2B_SEZ',
      '4C',
      'B2B Invoices — SEZ Supplies',
      'Supplies to SEZ unit or developer (SEWP / SEWOP)',
      b2bSez
    ),
    buildVoucherTableRow(
      '5_B2CL',
      '5',
      'B2C (Large) Invoices',
      'Unregistered inter-state supplies with invoice value exceeding ₹1,00,000',
      b2clVouchers
    ),
    buildVoucherTableRow(
      '6A_EXPORTS',
      '6A',
      'Exports Invoices',
      'Zero-rated exports with/without payment of tax (WPAY / WOPAY)',
      exportsVouchers
    ),
    buildVoucherTableRow(
      '7_B2CS',
      '7',
      'B2C (Others) Consolidated',
      'Intra-state unregistered & inter-state unregistered up to ₹1,00,000',
      b2csVouchers
    ),
    {
      tableCode: '8_NIL_EXEMPT',
      tableNumber: '8',
      title: 'Nil Rated, Exempted & Non-GST',
      subtitle: 'Grouped across Inter/Intra-State Registered and Unregistered buckets',
      voucherCount: nilExemptVouchers.length,
      taxableValue: roundToPaise(nilTotalPaise / 100),
      taxablePaise: nilTotalPaise,
      igst: 0,
      igstPaise: 0,
      cgst: 0,
      cgstPaise: 0,
      sgst: 0,
      sgstPaise: 0,
      cess: 0,
      cessPaise: 0,
      totalTax: 0,
      totalTaxPaise: 0,
      invoiceValue: roundToPaise(nilTotalPaise / 100),
      invoiceValuePaise: nilTotalPaise,
    },
    buildVoucherTableRow(
      '9B_CDNR',
      '9B (Reg)',
      'Credit / Debit Notes (Registered — CDNR)',
      'Net effect of Credit Notes (-) & Debit Notes (+) to registered recipients',
      cdnrVouchers,
      true
    ),
    buildVoucherTableRow(
      '9B_CDNUR',
      '9B (Unreg)',
      'Credit / Debit Notes (Unregistered — CDNUR)',
      'Net effect of Credit Notes (-) & Debit Notes (+) to unregistered / export recipients',
      cdnurVouchers,
      true
    ),
    {
      tableCode: '12_HSN',
      tableNumber: '12',
      title: 'HSN/SAC-Wise Summary of Outward Supplies',
      subtitle: `${hsnSummary.length} distinct HSN/SAC-UQC-Rate slab(s)`,
      voucherCount: hsnSummary.length,
      taxableValue: roundToPaise(hsnTotals.taxablePaise / 100),
      taxablePaise: hsnTotals.taxablePaise,
      igst: roundToPaise(hsnTotals.igstPaise / 100),
      igstPaise: hsnTotals.igstPaise,
      cgst: roundToPaise(hsnTotals.cgstPaise / 100),
      cgstPaise: hsnTotals.cgstPaise,
      sgst: roundToPaise(hsnTotals.sgstPaise / 100),
      sgstPaise: hsnTotals.sgstPaise,
      cess: roundToPaise(hsnTotals.cessPaise / 100),
      cessPaise: hsnTotals.cessPaise,
      totalTax: roundToPaise(
        (hsnTotals.igstPaise + hsnTotals.cgstPaise + hsnTotals.sgstPaise + hsnTotals.cessPaise) / 100
      ),
      totalTaxPaise:
        hsnTotals.igstPaise + hsnTotals.cgstPaise + hsnTotals.sgstPaise + hsnTotals.cessPaise,
      invoiceValue: roundToPaise(hsnTotals.totalValuePaise / 100),
      invoiceValuePaise: hsnTotals.totalValuePaise,
    },
    {
      tableCode: '13_DOCS',
      tableNumber: '13',
      title: 'Documents Issued',
      subtitle: `${documentsIssued.length} series · ${docsNetTotal} net issued · ${cancelledVoucherCount} cancelled`,
      voucherCount: docsNetTotal,
      taxableValue: 0,
      taxablePaise: 0,
      igst: 0,
      igstPaise: 0,
      cgst: 0,
      cgstPaise: 0,
      sgst: 0,
      sgstPaise: 0,
      cess: 0,
      cessPaise: 0,
      totalTax: 0,
      totalTaxPaise: 0,
      invoiceValue: 0,
      invoiceValuePaise: 0,
    },
  ];

  if (uncertainVouchers.length > 0) {
    tables.push(
      buildVoucherTableRow(
        'UNCERTAIN',
        'ERR',
        'Uncertain / Mismatches (Pre-Filing Corrections Required)',
        `${validation.errorCount} error(s) across ${uncertainVouchers.length} voucher(s) — press Enter to inspect & fix`,
        uncertainVouchers,
        false,
        true
      )
    );
  }

  // Grand Net Outward Liability Totals (Tables 4A..9B excluding 12/13/Uncertain duplicates)
  const liabilityRows = tables.filter(
    (t) => t.tableCode !== '12_HSN' && t.tableCode !== '13_DOCS' && t.tableCode !== 'UNCERTAIN'
  );
  let totalTaxablePaise = 0;
  let totalIgstPaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;
  let totalCessPaise = 0;
  let totalInvoicePaise = 0;

  for (const row of liabilityRows) {
    totalTaxablePaise += row.taxablePaise;
    totalIgstPaise += row.igstPaise;
    totalCgstPaise += row.cgstPaise;
    totalSgstPaise += row.sgstPaise;
    totalCessPaise += row.cessPaise;
    totalInvoicePaise += row.invoiceValuePaise;
  }
  const grandTotalTaxPaise = totalIgstPaise + totalCgstPaise + totalSgstPaise + totalCessPaise;

  return {
    companyId,
    companyName,
    companyGstin,
    companyStateCode,
    companyStateName,
    fyKey,
    periodMode,
    periodLabel: periodBounds.periodLabel,
    filingPeriodMmYyyy: periodBounds.filingPeriodMmYyyy,
    fromDate: periodBounds.fromDate,
    toDate: periodBounds.toDate,
    tables,
    b2bRegular,
    b2bRcm,
    b2bSez,
    b2clVouchers,
    b2clGrouped,
    exportsVouchers,
    b2csVouchers,
    b2csConsolidated,
    nilExemptVouchers,
    nilExemptBuckets,
    cdnrVouchers,
    cdnurVouchers,
    hsnSummary,
    documentsIssued,
    uncertainVouchers,
    allProcessedVouchers: processedVouchers,
    validation,
    totals: {
      outwardVoucherCount: processedVouchers.length,
      cancelledVoucherCount,
      excludedDraftCount,
      taxableValue: roundToPaise(totalTaxablePaise / 100),
      taxablePaise: totalTaxablePaise,
      igst: roundToPaise(totalIgstPaise / 100),
      igstPaise: totalIgstPaise,
      cgst: roundToPaise(totalCgstPaise / 100),
      cgstPaise: totalCgstPaise,
      sgst: roundToPaise(totalSgstPaise / 100),
      sgstPaise: totalSgstPaise,
      cess: roundToPaise(totalCessPaise / 100),
      cessPaise: totalCessPaise,
      totalTax: roundToPaise(grandTotalTaxPaise / 100),
      totalTaxPaise: grandTotalTaxPaise,
      invoiceValue: roundToPaise(totalInvoicePaise / 100),
      invoiceValuePaise: totalInvoicePaise,
    },
  };
}

// ============================================================================
// 6. GST Portal Offline Tool JSON Exporter & Sanitized CSV Builder
// ============================================================================

function buildRateGroupedPortalItems(
  v: AnkeGstr1VoucherRow
): Array<{
  num: number;
  itm_det: {
    rt: number;
    txval: number;
    iamt?: number;
    camt?: number;
    samt?: number;
    csamt: number;
  };
}> {
  const byRate = new Map<
    number,
    { taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number; cessPaise: number }
  >();
  for (const line of v.lines) {
    if (line.supplyCategory !== 'TAXABLE' && !v.isExport && !v.isSez) continue;
    const cur = byRate.get(line.gstRate) ?? {
      taxablePaise: 0,
      igstPaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      cessPaise: 0,
    };
    cur.taxablePaise += line.taxablePaise;
    cur.igstPaise += line.igstPaise;
    cur.cgstPaise += line.cgstPaise;
    cur.sgstPaise += line.sgstPaise;
    cur.cessPaise += line.cessPaise;
    byRate.set(line.gstRate, cur);
  }

  let idx = 1;
  return Array.from(byRate.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rt, agg]) => {
      const num = Number(`${idx++}01`);
      const det: {
        rt: number;
        txval: number;
        iamt?: number;
        camt?: number;
        samt?: number;
        csamt: number;
      } = {
        rt,
        txval: roundToPaise(agg.taxablePaise / 100),
        csamt: roundToPaise(agg.cessPaise / 100),
      };
      if (v.isInterState) {
        det.iamt = roundToPaise(agg.igstPaise / 100);
      } else {
        det.camt = roundToPaise(agg.cgstPaise / 100);
        det.samt = roundToPaise(agg.sgstPaise / 100);
      }
      return { num, itm_det: det };
    });
}

/**
 * Generates official GST Portal Offline Tool GSTR-1 JSON (`GSTR1_<GSTIN>_<MMYYYY>.json`).
 * Blocks export when unresolved validation errors exist unless explicitly acknowledged.
 */
export function buildGstr1PortalJson(
  summary: AnkeGstr1ReturnSummary,
  options: { allowWithUnresolvedErrors?: boolean } = {}
): BuildGstr1PortalJsonResult {
  const safeGstin = summary.companyGstin || 'UNREGISTERED';
  const filename = `GSTR1_${safeGstin}_${summary.filingPeriodMmYyyy}.json`;

  if (summary.validation.errorCount > 0 && !options.allowWithUnresolvedErrors) {
    return {
      allowed: false,
      blockedByErrors: true,
      errorCount: summary.validation.errorCount,
      filename,
      payload: null,
      jsonString: '',
      message: `Export blocked: ${summary.validation.errorCount} unresolved pre-filing error(s) across ${summary.validation.uncertainVoucherCount} voucher(s). Resolve mismatches or explicitly acknowledge draft export.`,
    };
  }

  const payload: AnkeGstr1PortalJsonPayload = {
    gstin: summary.companyGstin,
    fp: summary.filingPeriodMmYyyy,
    version: GSTR1_PORTAL_VERSION,
    hash: 'hash',
  };

  // 4A, 4B, 4C -> b2b
  const allB2b = [...summary.b2bRegular, ...summary.b2bRcm, ...summary.b2bSez];
  if (allB2b.length > 0) {
    const byCtin = new Map<string, AnkeGstr1VoucherRow[]>();
    for (const v of allB2b) {
      const list = byCtin.get(v.partyGstin) ?? [];
      list.push(v);
      byCtin.set(v.partyGstin, list);
    }
    payload.b2b = Array.from(byCtin.entries()).map(([ctin, vouchers]) => ({
      ctin,
      inv: vouchers.map((v) => ({
        inum: v.voucherNo,
        idt: formatPortalDateDdMmYyyy(v.voucherDate),
        val: v.invoiceValue,
        pos: v.placeOfSupplyCode,
        rchrg: v.isReverseCharge ? 'Y' : 'N',
        inv_typ: v.isSez ? (v.sezPaymentType ?? 'SEWP') : 'R',
        itms: buildRateGroupedPortalItems(v),
      })),
    }));
  }

  // 5 -> b2cl
  if (summary.b2clVouchers.length > 0) {
    const byPos = new Map<string, AnkeGstr1VoucherRow[]>();
    for (const v of summary.b2clVouchers) {
      const list = byPos.get(v.placeOfSupplyCode) ?? [];
      list.push(v);
      byPos.set(v.placeOfSupplyCode, list);
    }
    payload.b2cl = Array.from(byPos.entries()).map(([pos, vouchers]) => ({
      pos,
      inv: vouchers.map((v) => ({
        inum: v.voucherNo,
        idt: formatPortalDateDdMmYyyy(v.voucherDate),
        val: v.invoiceValue,
        itms: buildRateGroupedPortalItems(v).map((it) => ({
          num: it.num,
          itm_det: {
            rt: it.itm_det.rt,
            txval: it.itm_det.txval,
            iamt: it.itm_det.iamt ?? 0,
            csamt: it.itm_det.csamt,
          },
        })),
      })),
    }));
  }

  // 7 -> b2cs
  if (summary.b2csConsolidated.length > 0) {
    payload.b2cs = summary.b2csConsolidated.map((row) => {
      const entry: {
        sply_ty: 'INTRA' | 'INTER';
        pos: string;
        typ: 'OE';
        rt: number;
        txval: number;
        iamt?: number;
        camt?: number;
        samt?: number;
        csamt: number;
      } = {
        sply_ty: row.supplyType,
        pos: row.placeOfSupplyCode,
        typ: 'OE',
        rt: row.gstRate,
        txval: row.taxableValue,
        csamt: row.cess,
      };
      if (row.supplyType === 'INTER') {
        entry.iamt = row.igst;
      } else {
        entry.camt = row.cgst;
        entry.samt = row.sgst;
      }
      return entry;
    });
  }

  // 6A -> exp
  if (summary.exportsVouchers.length > 0) {
    const byExpTyp = new Map<'WPAY' | 'WOPAY', AnkeGstr1VoucherRow[]>();
    for (const v of summary.exportsVouchers) {
      const typ = v.exportType ?? 'WOPAY';
      const list = byExpTyp.get(typ) ?? [];
      list.push(v);
      byExpTyp.set(typ, list);
    }
    payload.exp = Array.from(byExpTyp.entries()).map(([exp_typ, vouchers]) => ({
      exp_typ,
      inv: vouchers.map((v) => ({
        inum: v.voucherNo,
        idt: formatPortalDateDdMmYyyy(v.voucherDate),
        val: v.invoiceValue,
        ...(v.portCode ? { sbpcode: v.portCode } : {}),
        ...(v.shippingBillNo ? { sbnum: v.shippingBillNo } : {}),
        ...(v.shippingBillDate ? { sbdt: formatPortalDateDdMmYyyy(v.shippingBillDate) } : {}),
        itms: buildRateGroupedPortalItems(v).map((it) => ({
          txval: it.itm_det.txval,
          rt: it.itm_det.rt,
          iamt: it.itm_det.iamt ?? 0,
          csamt: it.itm_det.csamt,
        })),
      })),
    }));
  }

  // 8 -> nil
  if (summary.nilExemptBuckets.some((b) => b.totalPaise !== 0)) {
    payload.nil = {
      inv: summary.nilExemptBuckets.map((b) => ({
        sply_ty: b.portalCode,
        nil_amt: b.nilRatedAmount,
        expt_amt: b.exemptedAmount,
        ngsup_amt: b.nonGstAmount,
      })),
    };
  }

  // 9B -> cdnr
  if (summary.cdnrVouchers.length > 0) {
    const byCtin = new Map<string, AnkeGstr1VoucherRow[]>();
    for (const v of summary.cdnrVouchers) {
      const list = byCtin.get(v.partyGstin) ?? [];
      list.push(v);
      byCtin.set(v.partyGstin, list);
    }
    payload.cdnr = Array.from(byCtin.entries()).map(([ctin, notes]) => ({
      ctin,
      nt: notes.map((n) => ({
        ntty: n.voucherType === 'CREDIT_NOTE' ? 'C' : 'D',
        nt_num: n.voucherNo,
        nt_dt: formatPortalDateDdMmYyyy(n.voucherDate),
        p_gst: 'N',
        pos: n.placeOfSupplyCode,
        rchrg: n.isReverseCharge ? 'Y' : 'N',
        inv_typ: n.isSez ? (n.sezPaymentType ?? 'SEWP') : 'R',
        val: n.invoiceValue,
        ...(n.originalInvoiceNo ? { inum: n.originalInvoiceNo } : {}),
        ...(n.originalInvoiceDate ? { idt: formatPortalDateDdMmYyyy(n.originalInvoiceDate) } : {}),
        itms: buildRateGroupedPortalItems(n),
      })),
    }));
  }

  // 9B -> cdnur
  if (summary.cdnurVouchers.length > 0) {
    payload.cdnur = summary.cdnurVouchers.map((n) => ({
      typ: n.isExport ? (n.exportType === 'WPAY' ? 'EXPWP' : 'EXPWOP') : 'B2CL',
      ntty: n.voucherType === 'CREDIT_NOTE' ? 'C' : 'D',
      nt_num: n.voucherNo,
      nt_dt: formatPortalDateDdMmYyyy(n.voucherDate),
      ...(n.placeOfSupplyCode && !n.isExport ? { pos: n.placeOfSupplyCode } : {}),
      val: n.invoiceValue,
      ...(n.originalInvoiceNo ? { inum: n.originalInvoiceNo } : {}),
      ...(n.originalInvoiceDate ? { idt: formatPortalDateDdMmYyyy(n.originalInvoiceDate) } : {}),
      itms: buildRateGroupedPortalItems(n).map((it) => ({
        num: it.num,
        itm_det: {
          rt: it.itm_det.rt,
          txval: it.itm_det.txval,
          iamt: it.itm_det.iamt ?? 0,
          csamt: it.itm_det.csamt,
        },
      })),
    }));
  }

  // 12 -> hsn
  if (summary.hsnSummary.length > 0) {
    payload.hsn = {
      data: summary.hsnSummary.map((h, i) => ({
        num: i + 1,
        hsn_sc: h.hsnCode === 'UNSPECIFIED' ? '' : h.hsnCode,
        desc: h.description.slice(0, 30),
        uqc: h.uqc,
        qty: h.totalQty,
        val: h.totalValue,
        txval: h.taxableValue,
        iamt: h.igst,
        camt: h.cgst,
        samt: h.sgst,
        csamt: h.cess,
      })),
    };
  }

  // 13 -> doc_issue
  if (summary.documentsIssued.length > 0) {
    const byDocNum = new Map<number, { doc_typ: string; rows: AnkeGstr1DocIssuedRow[] }>();
    for (const d of summary.documentsIssued) {
      const grp = byDocNum.get(d.docNum) ?? { doc_typ: d.docTypeLabel, rows: [] };
      grp.rows.push(d);
      byDocNum.set(d.docNum, grp);
    }
    payload.doc_issue = {
      doc_det: Array.from(byDocNum.entries()).map(([doc_num, grp]) => ({
        doc_num,
        doc_typ: grp.doc_typ,
        docs: grp.rows.map((r, idx) => ({
          num: idx + 1,
          from: r.fromSerial,
          to: r.toSerial,
          totnum: r.totalNumber,
          cancel: r.cancelledCount,
          net_issue: r.netIssued,
        })),
      })),
    };
  }

  return {
    allowed: true,
    blockedByErrors: false,
    errorCount: summary.validation.errorCount,
    filename,
    payload,
    jsonString: JSON.stringify(payload, null, 2),
    message:
      summary.validation.errorCount > 0
        ? `Draft GSTR-1 JSON exported (${filename}) with ${summary.validation.errorCount} acknowledged issue(s).`
        : `Portal-ready GSTR-1 JSON exported (${filename}).`,
  };
}

/**
 * Generates sanitized GSTR-1 summary & HSN CSV neutralizing formula-injection prefixes (Rule 91).
 */
export function buildGstr1SanitizedCsv(summary: AnkeGstr1ReturnSummary): string {
  const lines: string[] = [];

  lines.push(
    [
      'Anke Cloud OS — GSTR-1 Return Summary',
      summary.companyName,
      `GSTIN: ${summary.companyGstin || 'Unregistered'}`,
      `Period: ${summary.periodLabel}`,
      `FP: ${summary.filingPeriodMmYyyy}`,
    ]
      .map(sanitizeGstr1CsvCell)
      .join(',')
  );
  lines.push('');

  // Section 1: Table-Wise Summary
  lines.push(
    [
      'Table No.',
      'Particulars',
      'Voucher / Row Count',
      'Taxable Value (INR)',
      'IGST (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'Cess (INR)',
      'Total Tax (INR)',
      'Total Invoice Value (INR)',
    ]
      .map(sanitizeGstr1CsvCell)
      .join(',')
  );

  for (const t of summary.tables) {
    lines.push(
      [
        t.tableNumber,
        t.title,
        String(t.voucherCount),
        t.taxableValue.toFixed(2),
        t.igst.toFixed(2),
        t.cgst.toFixed(2),
        t.sgst.toFixed(2),
        t.cess.toFixed(2),
        t.totalTax.toFixed(2),
        t.invoiceValue.toFixed(2),
      ]
        .map(sanitizeGstr1CsvCell)
        .join(',')
    );
  }

  lines.push(
    [
      'TOTAL',
      'Net Outward Liability (Tables 4A to 9B)',
      String(summary.totals.outwardVoucherCount),
      summary.totals.taxableValue.toFixed(2),
      summary.totals.igst.toFixed(2),
      summary.totals.cgst.toFixed(2),
      summary.totals.sgst.toFixed(2),
      summary.totals.cess.toFixed(2),
      summary.totals.totalTax.toFixed(2),
      summary.totals.invoiceValue.toFixed(2),
    ]
      .map(sanitizeGstr1CsvCell)
      .join(',')
  );

  // Section 2: Table 12 HSN Summary
  lines.push('');
  lines.push(
    [
      'Table 12 HSN/SAC',
      'Description',
      'UQC',
      'GST Rate %',
      'Total Qty',
      'Total Value (INR)',
      'Taxable Value (INR)',
      'IGST (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'Cess (INR)',
    ]
      .map(sanitizeGstr1CsvCell)
      .join(',')
  );
  for (const h of summary.hsnSummary) {
    lines.push(
      [
        h.hsnCode,
        h.description,
        h.uqc,
        h.gstRate.toFixed(2),
        h.totalQty.toFixed(2),
        h.totalValue.toFixed(2),
        h.taxableValue.toFixed(2),
        h.igst.toFixed(2),
        h.cgst.toFixed(2),
        h.sgst.toFixed(2),
        h.cess.toFixed(2),
      ]
        .map(sanitizeGstr1CsvCell)
        .join(',')
    );
  }

  // Section 3: Table 13 Documents Issued
  lines.push('');
  lines.push(
    [
      'Table 13 Document Type',
      'Series Prefix',
      'From Serial No.',
      'To Serial No.',
      'Total Number',
      'Cancelled',
      'Net Issued',
    ]
      .map(sanitizeGstr1CsvCell)
      .join(',')
  );
  for (const d of summary.documentsIssued) {
    lines.push(
      [
        d.docTypeLabel,
        d.seriesPrefix,
        d.fromSerial,
        d.toSerial,
        String(d.totalNumber),
        String(d.cancelledCount),
        String(d.netIssued),
      ]
        .map(sanitizeGstr1CsvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}

function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 7. Vault Data Loader (`Anke_Cloud_OS_Vault/CMP_XXXXX/*.anke`)
// ============================================================================

export async function loadGstr1VaultData(
  companyId: string,
  options: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    fyKey?: string;
  } = {}
): Promise<{
  company: AnkeCompanyRecord;
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
  fyKey: string;
}> {
  const vault = options.vault ?? ankeVaultEngine;
  const cid = normalizeCompanyId(companyId);
  const pass = options.passphraseOrCompanyKey ?? cid;
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(getLocalTodayIso()).fyKey;

  const activeCtx = getActiveCompanyContext();
  const initialStateCode = normalizeGstr1StateCode(activeCtx?.stateCode) || '24';
  const initialStateName = findIndianGstState(initialStateCode)?.name || 'Gujarat';
  let companyRecord: AnkeCompanyRecord = {
    id: cid,
    companyId: cid,
    name: activeCtx?.name || 'Anke Cloud OS Company',
    gstin: activeCtx?.gstin || '',
    stateCode: initialStateCode,
    state: initialStateName,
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
    // Use active context fallback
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

  return { company: companyRecord, ledgers, vouchers, fyKey };
}

// ============================================================================
// 8. Full-Width Interactive GSTR-1 Screen (`openGstr1ReturnScreen`)
// ============================================================================

export async function openGstr1ReturnScreen(
  container: HTMLElement,
  options: OpenGstr1ScreenOptions
): Promise<AnkeGstr1ScreenHandle> {
  const companyId = normalizeCompanyId(options.companyId);
  const todayIso = getLocalTodayIso();
  let activeFyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(todayIso).fyKey;
  let companyName = options.companyName || 'Anke Cloud OS Company';
  let companyGstin = (options.companyGstin || '').trim().toUpperCase();
  let companyStateCode = normalizeGstr1StateCode(options.companyStateCode) || '24';

  let periodMode: AnkeGstr1PeriodMode = options.periodMode ?? 'MONTHLY';
  const fyMonths = () => getFyMonthOptions(activeFyKey);
  const defaultMonth =
    options.monthIso ||
    (fyMonths().find((m) => m.monthIso === todayIso.slice(0, 7))?.monthIso ?? fyMonths()[0].monthIso);
  let activeMonthIso = defaultMonth;
  let activeQuarter: AnkeGstr1QuarterCode = options.quarter ?? 'Q1';
  let customFromDate = options.fromDate || `${parseFyStartYear(activeFyKey)}-04-01`;
  let customToDate = options.toDate || `${parseFyStartYear(activeFyKey) + 1}-03-31`;
  let enforceGstinChecksum = false;

  let viewFilter: AnkeGstr1ViewFilter = 'ALL_TABLES';
  let activeDrillTable: AnkeGstr1TableCode | null = null;
  let searchQuery = '';
  let highlightedIndex = 0;

  let showPeriodBar = false;
  let showFyBar = false;
  let showExportAckBanner = false;
  let isFilterDrawerOpen = false;
  let destroyed = false;

  let cachedLedgers: AnkeLedgerMasterRecord[] = [];
  let cachedVouchers: AnkeVoucherRecord[] = [];
  let currentSummary: AnkeGstr1ReturnSummary | null = null;

  let shellHandles: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let keyboardHandle: AnkeKeyboardController | null = null;
  let drawerEl: HTMLElement | null = null;
  let unmountDrawerCleanup: (() => void) | null = null;

  const fmtAmt = (n: number): string => formatInrAmount(n);

  async function fetchVaultData(): Promise<void> {
    if (options.preloadedVouchers) {
      cachedVouchers = [...options.preloadedVouchers];
      cachedLedgers = options.preloadedLedgers ? [...options.preloadedLedgers] : [];
      return;
    }
    const loaded = await loadGstr1VaultData(companyId, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      fyKey: activeFyKey,
    });
    cachedLedgers = loaded.ledgers;
    cachedVouchers = loaded.vouchers;
    activeFyKey = loaded.fyKey;
    if (loaded.company.name && !options.companyName) companyName = loaded.company.name;
    if (loaded.company.gstin && !options.companyGstin) {
      companyGstin = String(loaded.company.gstin).trim().toUpperCase();
    }
    if (!options.companyStateCode) {
      companyStateCode =
        normalizeGstr1StateCode(loaded.company.stateCode || loaded.company.state) ||
        (companyGstin.length >= 2 ? normalizeGstr1StateCode(companyGstin.slice(0, 2)) : '') ||
        '24';
    }
  }

  function recompute(): AnkeGstr1ReturnSummary {
    currentSummary = computeGstr1ReturnSummary({
      companyId,
      companyName,
      companyGstin,
      companyStateCode,
      vouchers: cachedVouchers,
      ledgers: cachedLedgers,
      fyKey: activeFyKey,
      periodMode,
      monthIso: activeMonthIso,
      quarter: activeQuarter,
      fromDate: customFromDate,
      toDate: customToDate,
      enforceGstinChecksum,
    });
    return currentSummary;
  }

  function getVouchersForTable(
    summary: AnkeGstr1ReturnSummary,
    tableCode: AnkeGstr1TableCode
  ): AnkeGstr1VoucherRow[] {
    let base: AnkeGstr1VoucherRow[];
    switch (tableCode) {
      case '4A_B2B_REGULAR':
        base = summary.b2bRegular;
        break;
      case '4B_B2B_RCM':
        base = summary.b2bRcm;
        break;
      case '4C_B2B_SEZ':
        base = summary.b2bSez;
        break;
      case '5_B2CL':
        base = summary.b2clVouchers;
        break;
      case '6A_EXPORTS':
        base = summary.exportsVouchers;
        break;
      case '7_B2CS':
        base = summary.b2csVouchers;
        break;
      case '8_NIL_EXEMPT':
        base = summary.nilExemptVouchers;
        break;
      case '9B_CDNR':
        base = summary.cdnrVouchers;
        break;
      case '9B_CDNUR':
        base = summary.cdnurVouchers;
        break;
      case 'UNCERTAIN':
        base = summary.uncertainVouchers;
        break;
      default:
        base = summary.allProcessedVouchers;
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (v) =>
        v.voucherNo.toLowerCase().includes(q) ||
        v.partyName.toLowerCase().includes(q) ||
        v.partyGstin.toLowerCase().includes(q) ||
        v.placeOfSupplyName.toLowerCase().includes(q) ||
        v.issues.some((iss) => iss.message.toLowerCase().includes(q))
    );
  }

  function exportPortalJsonAction(allowWithUnresolvedErrors = false): BuildGstr1PortalJsonResult {
    const summary = currentSummary ?? recompute();
    const res = buildGstr1PortalJson(summary, { allowWithUnresolvedErrors });
    if (res.blockedByErrors) {
      showExportAckBanner = true;
      showToast(res.message, 'error', 2000);
      renderWorkspace();
      return res;
    }
    showExportAckBanner = false;
    triggerBlobDownload(res.filename, res.jsonString, 'application/json;charset=utf-8;');
    showToast(res.message, 'success', 2000);
    renderWorkspace();
    return res;
  }

  function exportCsvAction(): void {
    const summary = currentSummary ?? recompute();
    const csv = buildGstr1SanitizedCsv(summary);
    const filename = `GSTR1_Summary_${summary.companyGstin || summary.companyId}_${summary.filingPeriodMmYyyy}.csv`;
    triggerBlobDownload(filename, csv, 'text/csv;charset=utf-8;');
    showToast(`Sanitized GSTR-1 CSV exported (${filename}).`, 'success', 2000);
  }

  function printSummaryAction(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('Opened A4 GSTR-1 Return print preview.', 'info', 2000);
  }

  // --- Unified 260px Magic Right Rail & State D Frosted Blur Drawer ---

  function ensureFilterDrawerMounted(): void {
    if (drawerEl) return;
    const panel = document.createElement('aside');
    panel.className = 'anke-gstr1-drawer is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'GSTR-1 Period, Filter & Export Controls');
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

  function openFilterDrawer(): void {
    isFilterDrawerOpen = true;
    ensureFilterDrawerMounted();
    if (drawerEl) {
      renderFilterDrawerContent();
      drawerEl.classList.remove('is-hidden');
      drawerEl.setAttribute('aria-hidden', 'false');
      syncAnkeMagicRailDrawerState();
      drawerEl.querySelector<HTMLElement>('input, select, button')?.focus();
    }
    syncMagicRailActions();
  }

  function toggleFilterDrawer(): void {
    if (isFilterDrawerOpen) closeFilterDrawer();
    else openFilterDrawer();
  }

  function renderFilterDrawerContent(): void {
    if (!drawerEl) return;
    const months = fyMonths();
    const quarters = getQrmpQuarterOptions(activeFyKey);

    drawerEl.innerHTML = `
      <div class="anke-gstr1-drawer-head">
        <div>
          <div class="anke-gstr1-drawer-kicker">GSTR-1 CONTROLS</div>
          <h3 class="anke-gstr1-drawer-title">Period, Views &amp; Export</h3>
        </div>
        <button type="button" class="anke-gstr1-drawer-close" data-gstr1-drawer="close" title="Close (Esc)">✕</button>
      </div>

      <div class="anke-gstr1-drawer-body">
        <div class="anke-gstr1-field">
          <span class="anke-gstr1-label">Filing Frequency</span>
          <div class="anke-gstr1-segmented">
            <button type="button" class="anke-gstr1-seg-btn ${periodMode === 'MONTHLY' ? 'is-active' : ''}" data-gstr1-pmode="MONTHLY">Monthly</button>
            <button type="button" class="anke-gstr1-seg-btn ${periodMode === 'QRMP_QUARTERLY' ? 'is-active' : ''}" data-gstr1-pmode="QRMP_QUARTERLY">QRMP Qtr</button>
            <button type="button" class="anke-gstr1-seg-btn ${periodMode === 'CUSTOM' ? 'is-active' : ''}" data-gstr1-pmode="CUSTOM">Custom</button>
          </div>
        </div>

        ${
          periodMode === 'MONTHLY'
            ? `
          <div class="anke-gstr1-field">
            <label class="anke-gstr1-label" for="anke-gstr1-month-sel">Return Month (FY ${escapeAnkeHtml(activeFyKey.replace('_', '-'))})</label>
            <select id="anke-gstr1-month-sel" class="anke-gstr1-input" data-gstr1-drawer="month">
              ${months
                .map(
                  (m) =>
                    `<option value="${m.monthIso}" ${m.monthIso === activeMonthIso ? 'selected' : ''}>${escapeAnkeHtml(m.label)}</option>`
                )
                .join('')}
            </select>
          </div>`
            : periodMode === 'QRMP_QUARTERLY'
            ? `
          <div class="anke-gstr1-field">
            <label class="anke-gstr1-label" for="anke-gstr1-qtr-sel">QRMP Quarter</label>
            <select id="anke-gstr1-qtr-sel" class="anke-gstr1-input" data-gstr1-drawer="quarter">
              ${quarters
                .map(
                  (q) =>
                    `<option value="${q.quarter}" ${q.quarter === activeQuarter ? 'selected' : ''}>${escapeAnkeHtml(q.label)}</option>`
                )
                .join('')}
            </select>
          </div>`
            : `
          <div class="anke-gstr1-field-row">
            <div class="anke-gstr1-field">
              <label class="anke-gstr1-label" for="anke-gstr1-from">From Date</label>
              <input id="anke-gstr1-from" type="date" class="anke-gstr1-input" value="${escapeAnkeHtml(customFromDate)}" data-gstr1-drawer="from-date" />
            </div>
            <div class="anke-gstr1-field">
              <label class="anke-gstr1-label" for="anke-gstr1-to">To Date</label>
              <input id="anke-gstr1-to" type="date" class="anke-gstr1-input" value="${escapeAnkeHtml(customToDate)}" data-gstr1-drawer="to-date" />
            </div>
          </div>`
        }

        <div class="anke-gstr1-field">
          <span class="anke-gstr1-label">Table View Filter</span>
          <div class="anke-gstr1-filter-stack">
            <button type="button" class="anke-gstr1-filter-btn ${viewFilter === 'ALL_TABLES' && !activeDrillTable ? 'is-active' : ''}" data-gstr1-view="ALL_TABLES">All Tables (Summary)</button>
            <button type="button" class="anke-gstr1-filter-btn ${viewFilter === 'UNCERTAIN_ONLY' ? 'is-active' : ''}" data-gstr1-view="UNCERTAIN_ONLY">Uncertain / Mismatches Only</button>
            <button type="button" class="anke-gstr1-filter-btn ${viewFilter === 'HSN_SUMMARY' ? 'is-active' : ''}" data-gstr1-view="HSN_SUMMARY">Table 12 — HSN Summary</button>
            <button type="button" class="anke-gstr1-filter-btn ${viewFilter === 'DOC_SUMMARY' ? 'is-active' : ''}" data-gstr1-view="DOC_SUMMARY">Table 13 — Documents Issued</button>
          </div>
        </div>

        <div class="anke-gstr1-field">
          <label class="anke-gstr1-label" for="anke-gstr1-search">Search Party / GSTIN / Voucher</label>
          <input
            id="anke-gstr1-search"
            type="text"
            class="anke-gstr1-input"
            placeholder="Filter vouchers or HSN..."
            value="${escapeAnkeHtml(searchQuery)}"
            data-gstr1-drawer="search"
          />
        </div>

        <label class="anke-gstr1-checkbox-row">
          <input type="checkbox" ${enforceGstinChecksum ? 'checked' : ''} data-gstr1-drawer="checksum" />
          <span>Strict Mod-36 GSTIN Checksum Validation</span>
        </label>

        <div class="anke-gstr1-drawer-actions">
          <button type="button" class="anke-gstr1-primary-btn" data-gstr1-drawer="export-json">Export Portal JSON (Alt+J)</button>
          <button type="button" class="anke-gstr1-secondary-btn" data-gstr1-drawer="export-csv">Export Sanitized CSV (Alt+E)</button>
          <button type="button" class="anke-gstr1-secondary-btn" data-gstr1-drawer="print">Print A4 Summary (Ctrl+P)</button>
        </div>
      </div>
    `;

    drawerEl.querySelector('[data-gstr1-drawer="close"]')?.addEventListener('click', closeFilterDrawer);
    drawerEl.querySelectorAll<HTMLButtonElement>('[data-gstr1-pmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        periodMode = (btn.dataset.gstr1Pmode as AnkeGstr1PeriodMode) || 'MONTHLY';
        highlightedIndex = 0;
        recompute();
        renderFilterDrawerContent();
        renderWorkspace();
      });
    });
    drawerEl.querySelector<HTMLSelectElement>('[data-gstr1-drawer="month"]')?.addEventListener('change', (ev) => {
      activeMonthIso = (ev.target as HTMLSelectElement).value;
      highlightedIndex = 0;
      recompute();
      renderWorkspace();
    });
    drawerEl.querySelector<HTMLSelectElement>('[data-gstr1-drawer="quarter"]')?.addEventListener('change', (ev) => {
      activeQuarter = ((ev.target as HTMLSelectElement).value as AnkeGstr1QuarterCode) || 'Q1';
      highlightedIndex = 0;
      recompute();
      renderWorkspace();
    });
    drawerEl.querySelector<HTMLInputElement>('[data-gstr1-drawer="from-date"]')?.addEventListener('change', (ev) => {
      customFromDate = (ev.target as HTMLInputElement).value;
      recompute();
      renderWorkspace();
    });
    drawerEl.querySelector<HTMLInputElement>('[data-gstr1-drawer="to-date"]')?.addEventListener('change', (ev) => {
      customToDate = (ev.target as HTMLInputElement).value;
      recompute();
      renderWorkspace();
    });
    drawerEl.querySelectorAll<HTMLButtonElement>('[data-gstr1-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextView = (btn.dataset.gstr1View as AnkeGstr1ViewFilter) || 'ALL_TABLES';
        viewFilter = nextView;
        activeDrillTable = nextView === 'UNCERTAIN_ONLY' ? 'UNCERTAIN' : null;
        highlightedIndex = 0;
        renderFilterDrawerContent();
        renderWorkspace();
      });
    });
    drawerEl.querySelector<HTMLInputElement>('[data-gstr1-drawer="search"]')?.addEventListener('input', (ev) => {
      searchQuery = (ev.target as HTMLInputElement).value;
      highlightedIndex = 0;
      renderWorkspace();
    });
    drawerEl.querySelector<HTMLInputElement>('[data-gstr1-drawer="checksum"]')?.addEventListener('change', (ev) => {
      enforceGstinChecksum = (ev.target as HTMLInputElement).checked;
      recompute();
      renderWorkspace();
    });
    drawerEl.querySelector('[data-gstr1-drawer="export-json"]')?.addEventListener('click', () => {
      exportPortalJsonAction(false);
    });
    drawerEl.querySelector('[data-gstr1-drawer="export-csv"]')?.addEventListener('click', exportCsvAction);
    drawerEl.querySelector('[data-gstr1-drawer="print"]')?.addEventListener('click', printSummaryAction);
  }

  function syncMagicRailActions(): void {
    const errCount = currentSummary?.validation.errorCount ?? 0;
    const actions: AnkeMagicRailAction[] = [
      {
        id: 'gstr1-period',
        shortcut: 'F2',
        label: periodMode === 'QRMP_QUARTERLY' ? 'Period (QRMP)' : 'Period (Month)',
        active: showPeriodBar,
        onClick: () => {
          showPeriodBar = !showPeriodBar;
          showFyBar = false;
          renderWorkspace();
        },
      },
      {
        id: 'gstr1-fy',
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
        id: 'gstr1-filters',
        shortcut: 'F5',
        label: 'Filter & Tables',
        active: isFilterDrawerOpen,
        onClick: () => toggleFilterDrawer(),
      },
      {
        id: 'gstr1-mismatches',
        shortcut: 'F6',
        label: errCount > 0 ? `Mismatches (${errCount})` : 'Validation OK',
        active: viewFilter === 'UNCERTAIN_ONLY' || activeDrillTable === 'UNCERTAIN',
        onClick: () => {
          viewFilter = 'UNCERTAIN_ONLY';
          activeDrillTable = 'UNCERTAIN';
          highlightedIndex = 0;
          renderWorkspace();
        },
      },
      {
        id: 'gstr1-hsn',
        shortcut: 'F7',
        label: 'HSN Summary',
        active: viewFilter === 'HSN_SUMMARY',
        onClick: () => {
          viewFilter = 'HSN_SUMMARY';
          activeDrillTable = null;
          highlightedIndex = 0;
          renderWorkspace();
        },
      },
      {
        id: 'gstr1-docs',
        shortcut: 'F8',
        label: 'Docs Issued',
        active: viewFilter === 'DOC_SUMMARY',
        onClick: () => {
          viewFilter = 'DOC_SUMMARY';
          activeDrillTable = null;
          highlightedIndex = 0;
          renderWorkspace();
        },
      },
      {
        id: 'gstr1-json',
        shortcut: 'Alt+J',
        label: 'Portal JSON',
        onClick: () => exportPortalJsonAction(false),
      },
      {
        id: 'gstr1-csv',
        shortcut: 'Alt+E',
        label: 'Export CSV',
        onClick: () => exportCsvAction(),
      },
      {
        id: 'gstr1-print',
        shortcut: 'Ctrl+P',
        label: 'Print A4',
        onClick: () => printSummaryAction(),
      },
    ];
    setAnkeMagicRailReportActions('GSTR-1 Return', actions);
  }

  function drillIntoTable(tableRow: AnkeGstr1TableSummaryRow): void {
    if (tableRow.tableCode === '12_HSN') {
      viewFilter = 'HSN_SUMMARY';
      activeDrillTable = null;
      highlightedIndex = 0;
      renderWorkspace();
      return;
    }
    if (tableRow.tableCode === '13_DOCS') {
      viewFilter = 'DOC_SUMMARY';
      activeDrillTable = null;
      highlightedIndex = 0;
      renderWorkspace();
      return;
    }
    if (tableRow.tableCode === 'UNCERTAIN') {
      viewFilter = 'UNCERTAIN_ONLY';
      activeDrillTable = 'UNCERTAIN';
      highlightedIndex = 0;
      renderWorkspace();
      return;
    }
    activeDrillTable = tableRow.tableCode;
    highlightedIndex = 0;
    renderWorkspace();
  }

  function drillIntoVoucher(v: AnkeGstr1VoucherRow): void {
    if (options.onOpenVoucher) {
      options.onOpenVoucher(v.voucherId, v.rawVoucherType);
    } else {
      showToast(`Selected ${v.voucherType} ${v.voucherNo} (${v.partyName}) for alteration.`, 'info', 2000);
    }
  }

  function handleStepBack(): void {
    if (isFilterDrawerOpen) {
      closeFilterDrawer();
      return;
    }
    if (showPeriodBar || showFyBar || showExportAckBanner) {
      showPeriodBar = false;
      showFyBar = false;
      showExportAckBanner = false;
      renderWorkspace();
      return;
    }
    if (activeDrillTable !== null || viewFilter !== 'ALL_TABLES') {
      activeDrillTable = null;
      viewFilter = 'ALL_TABLES';
      highlightedIndex = 0;
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  }

  function renderWorkspace(): void {
    if (destroyed) return;
    const summary = currentSummary ?? recompute();

    if (tableHandle) {
      tableHandle.destroy();
      tableHandle = null;
    }
    if (keyboardHandle) {
      keyboardHandle.destroy();
      keyboardHandle = null;
    }

    const activeTableMeta = activeDrillTable
      ? summary.tables.find((t) => t.tableCode === activeDrillTable)
      : null;

    const breadcrumbParts = ['Statutory & GST', 'GSTR-1 Return'];
    if (viewFilter === 'HSN_SUMMARY') breadcrumbParts.push('Table 12: HSN/SAC Summary');
    else if (viewFilter === 'DOC_SUMMARY') breadcrumbParts.push('Table 13: Documents Issued');
    else if (viewFilter === 'UNCERTAIN_ONLY' || activeDrillTable === 'UNCERTAIN') {
      breadcrumbParts.push('Uncertain / Mismatches');
    } else if (activeTableMeta) {
      breadcrumbParts.push(`Table ${activeTableMeta.tableNumber}: ${activeTableMeta.title}`);
    } else {
      breadcrumbParts.push('Table-Wise Summary');
    }

    if (shellHandles) {
      shellHandles.destroy();
      shellHandles = null;
    }

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'GSTR-1 RETURN',
      screenTitle: breadcrumbParts.join(' › '),
      topbarMetaHtml: `<strong>${escapeAnkeHtml(summary.companyName)}</strong> · FY ${escapeAnkeHtml(activeFyKey.replace('_', '-'))} · ${escapeAnkeHtml(summary.periodLabel)}`,
      topbarShortcuts: [
        {
          id: 'gstr1-top-period',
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
          id: 'gstr1-top-filters',
          shortcut: 'F5',
          label: 'Filters',
          variant: 'topbar',
          onClick: () => toggleFilterDrawer(),
        },
        {
          id: 'gstr1-top-json',
          shortcut: 'Alt+J',
          label: 'Portal JSON',
          variant: 'topbar',
          onClick: () => exportPortalJsonAction(false),
        },
      ],
      sidebarSections: [],
      footerLeftHtml: `<strong>↑/↓</strong> Navigate · <strong>Enter</strong> ${activeDrillTable ? 'Alter Voucher' : 'Drill-Down'} · <strong>Esc</strong> ${activeDrillTable || viewFilter !== 'ALL_TABLES' ? 'Back' : 'Gateway'}`,
      footerActions: [
        {
          id: 'gstr1-foot-csv',
          shortcut: 'Alt+E',
          label: 'Export CSV',
          variant: 'secondary',
          onClick: () => exportCsvAction(),
        },
        {
          id: 'gstr1-foot-print',
          shortcut: 'Ctrl+P',
          label: 'Print A4',
          variant: 'secondary',
          onClick: () => printSummaryAction(),
        },
        {
          id: 'gstr1-foot-json',
          shortcut: 'Alt+J',
          label: 'Export Portal JSON',
          variant: 'primary',
          onClick: () => exportPortalJsonAction(false),
        },
      ],
    });

    const host = shellHandles.mainEl;
    if (!host) return;
    const months = fyMonths();
    const quarters = getQrmpQuarterOptions(activeFyKey);

    host.innerHTML = `
      <div class="anke-gstr1-root">
        <div class="anke-gstr1-header-bar">
          <div class="anke-gstr1-header-left">
            <div class="anke-gstr1-title-row">
              <h1 class="anke-gstr1-heading">GSTR-1 Outward Supplies Return</h1>
              <span class="anke-gstr1-meta-inline">
                GSTIN: <strong>${escapeAnkeHtml(summary.companyGstin || 'Not Configured')}</strong>
                &middot; State: <strong>${escapeAnkeHtml(summary.companyStateName)}</strong>
                &middot; Period: <strong>${escapeAnkeHtml(summary.periodLabel)}</strong>
                &middot; FP: <strong>${escapeAnkeHtml(summary.filingPeriodMmYyyy)}</strong>
              </span>
            </div>
          </div>
          <div class="anke-gstr1-header-actions anke-no-print">
            ${
              activeDrillTable !== null || viewFilter !== 'ALL_TABLES'
                ? `<button type="button" class="anke-gstr1-btn-ghost" data-gstr1-act="back-summary">← All Tables (Esc)</button>`
                : ''
            }
            <button type="button" class="anke-gstr1-btn-ghost" data-gstr1-act="open-drawer">Filters &amp; Period (F5)</button>
            <button type="button" class="anke-gstr1-btn-primary" data-gstr1-act="export-json">Export Portal JSON (Alt+J)</button>
          </div>
        </div>

        ${
          showPeriodBar
            ? `
          <div class="anke-gstr1-inline-bar anke-no-print">
            <span class="anke-gstr1-bar-label">Return Period:</span>
            <button type="button" class="anke-gstr1-bar-tab ${periodMode === 'MONTHLY' ? 'is-active' : ''}" data-gstr1-bar-mode="MONTHLY">Monthly</button>
            <button type="button" class="anke-gstr1-bar-tab ${periodMode === 'QRMP_QUARTERLY' ? 'is-active' : ''}" data-gstr1-bar-mode="QRMP_QUARTERLY">QRMP Quarterly</button>
            <button type="button" class="anke-gstr1-bar-tab ${periodMode === 'CUSTOM' ? 'is-active' : ''}" data-gstr1-bar-mode="CUSTOM">Custom Range</button>
            ${
              periodMode === 'MONTHLY'
                ? `<select class="anke-gstr1-bar-select" data-gstr1-bar="month">${months
                    .map(
                      (m) =>
                        `<option value="${m.monthIso}" ${m.monthIso === activeMonthIso ? 'selected' : ''}>${escapeAnkeHtml(m.label)}</option>`
                    )
                    .join('')}</select>`
                : periodMode === 'QRMP_QUARTERLY'
                ? `<select class="anke-gstr1-bar-select" data-gstr1-bar="quarter">${quarters
                    .map(
                      (q) =>
                        `<option value="${q.quarter}" ${q.quarter === activeQuarter ? 'selected' : ''}>${escapeAnkeHtml(q.label)}</option>`
                    )
                    .join('')}</select>`
                : `<input type="date" class="anke-gstr1-bar-input" value="${escapeAnkeHtml(customFromDate)}" data-gstr1-bar="from" />
                   <span>to</span>
                   <input type="date" class="anke-gstr1-bar-input" value="${escapeAnkeHtml(customToDate)}" data-gstr1-bar="to" />`
            }
            <button type="button" class="anke-gstr1-bar-close" data-gstr1-bar="close">Done</button>
          </div>`
            : ''
        }

        ${
          showFyBar
            ? `
          <div class="anke-gstr1-inline-bar anke-no-print">
            <span class="anke-gstr1-bar-label">Switch Financial Year (Alt+F2):</span>
            <input type="text" class="anke-gstr1-bar-input" value="${escapeAnkeHtml(activeFyKey.replace('_', '-'))}" placeholder="2026-27" data-gstr1-bar="fy-input" />
            <button type="button" class="anke-gstr1-btn-primary" data-gstr1-bar="fy-apply">Apply FY</button>
            <button type="button" class="anke-gstr1-bar-close" data-gstr1-bar="close">Cancel</button>
          </div>`
            : ''
        }

        ${
          showExportAckBanner && summary.validation.errorCount > 0
            ? `
          <div class="anke-gstr1-alert-banner anke-no-print" role="alert">
            <div>
              <strong>Portal JSON Export Blocked — ${summary.validation.errorCount} Unresolved Mismatch(es)</strong>
              <p>Fix invalid GSTINs, missing POS, tax-type mismatches, missing HSN/SAC, or unlinked Credit/Debit Notes before filing to avoid GSTN rejection.</p>
            </div>
            <div class="anke-gstr1-alert-actions">
              <button type="button" class="anke-gstr1-btn-primary" data-gstr1-act="inspect-mismatches">Inspect Mismatches</button>
              <button type="button" class="anke-gstr1-btn-ghost" data-gstr1-act="force-export-json">Acknowledge &amp; Export Draft JSON</button>
            </div>
          </div>`
            : ''
        }

        <div class="anke-gstr1-kpi-strip">
          <div class="anke-gstr1-kpi-cell">
            <div class="anke-gstr1-kpi-label">Outward Vouchers</div>
            <div class="anke-gstr1-kpi-val">${summary.totals.outwardVoucherCount}</div>
            <div class="anke-gstr1-kpi-sub">${summary.totals.cancelledVoucherCount} cancelled · ${summary.totals.excludedDraftCount} draft/optional excl.</div>
          </div>
          <div class="anke-gstr1-kpi-cell">
            <div class="anke-gstr1-kpi-label">Net Taxable Value</div>
            <div class="anke-gstr1-kpi-val">${fmtAmt(summary.totals.taxableValue)}</div>
            <div class="anke-gstr1-kpi-sub">Total Invoice Value: ${fmtAmt(summary.totals.invoiceValue)}</div>
          </div>
          <div class="anke-gstr1-kpi-cell">
            <div class="anke-gstr1-kpi-label">Total GST Liability</div>
            <div class="anke-gstr1-kpi-val">${fmtAmt(summary.totals.totalTax)}</div>
            <div class="anke-gstr1-kpi-sub">IGST ${fmtAmt(summary.totals.igst)} · CGST ${fmtAmt(summary.totals.cgst)} · SGST ${fmtAmt(summary.totals.sgst)}</div>
          </div>
          <div class="anke-gstr1-kpi-cell ${summary.validation.errorCount > 0 ? 'is-error-kpi' : 'is-ready-kpi'}">
            <div class="anke-gstr1-kpi-label">Pre-Filing Status</div>
            <div class="anke-gstr1-kpi-val">
              ${
                summary.validation.errorCount > 0
                  ? `${summary.validation.errorCount} Error(s)`
                  : 'Portal Ready'
              }
            </div>
            <div class="anke-gstr1-kpi-sub">
              ${
                summary.validation.errorCount > 0
                  ? `${summary.validation.uncertainVoucherCount} uncertain voucher(s) flagged`
                  : `${summary.validation.warningCount} advisory warning(s) · 0 errors`
              }
            </div>
          </div>
        </div>

        <div class="anke-gstr1-table-stage" id="anke-gstr1-grid-host"></div>
      </div>
    `;

    // Bind header & inline bar buttons
    host.querySelector('[data-gstr1-act="back-summary"]')?.addEventListener('click', () => {
      activeDrillTable = null;
      viewFilter = 'ALL_TABLES';
      highlightedIndex = 0;
      renderWorkspace();
    });
    host.querySelector('[data-gstr1-act="open-drawer"]')?.addEventListener('click', openFilterDrawer);
    host.querySelector('[data-gstr1-act="export-json"]')?.addEventListener('click', () => {
      exportPortalJsonAction(false);
    });
    host.querySelector('[data-gstr1-act="inspect-mismatches"]')?.addEventListener('click', () => {
      showExportAckBanner = false;
      viewFilter = 'UNCERTAIN_ONLY';
      activeDrillTable = 'UNCERTAIN';
      highlightedIndex = 0;
      renderWorkspace();
    });
    host.querySelector('[data-gstr1-act="force-export-json"]')?.addEventListener('click', () => {
      exportPortalJsonAction(true);
    });

    host.querySelectorAll<HTMLButtonElement>('[data-gstr1-bar-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        periodMode = (btn.dataset.gstr1BarMode as AnkeGstr1PeriodMode) || 'MONTHLY';
        recompute();
        renderWorkspace();
      });
    });
    host.querySelector<HTMLSelectElement>('[data-gstr1-bar="month"]')?.addEventListener('change', (ev) => {
      activeMonthIso = (ev.target as HTMLSelectElement).value;
      recompute();
      renderWorkspace();
    });
    host.querySelector<HTMLSelectElement>('[data-gstr1-bar="quarter"]')?.addEventListener('change', (ev) => {
      activeQuarter = ((ev.target as HTMLSelectElement).value as AnkeGstr1QuarterCode) || 'Q1';
      recompute();
      renderWorkspace();
    });
    host.querySelector<HTMLInputElement>('[data-gstr1-bar="from"]')?.addEventListener('change', (ev) => {
      customFromDate = (ev.target as HTMLInputElement).value;
      recompute();
      renderWorkspace();
    });
    host.querySelector<HTMLInputElement>('[data-gstr1-bar="to"]')?.addEventListener('change', (ev) => {
      customToDate = (ev.target as HTMLInputElement).value;
      recompute();
      renderWorkspace();
    });
    host.querySelector('[data-gstr1-bar="fy-apply"]')?.addEventListener('click', async () => {
      const inp = host.querySelector<HTMLInputElement>('[data-gstr1-bar="fy-input"]');
      const nextFy = normalizeFyKey(inp?.value || activeFyKey);
      activeFyKey = nextFy;
      activeMonthIso = getFyMonthOptions(activeFyKey)[0].monthIso;
      showFyBar = false;
      await fetchVaultData();
      recompute();
      options.onChangeFy?.(activeFyKey);
      renderWorkspace();
    });
    host.querySelector('[data-gstr1-bar="close"]')?.addEventListener('click', () => {
      showPeriodBar = false;
      showFyBar = false;
      renderWorkspace();
    });

    const gridHost = host.querySelector<HTMLElement>('#anke-gstr1-grid-host');
    if (gridHost) {
      mountActiveGrid(gridHost, summary);
    }

    syncMagicRailActions();

    // Attach Universal Keyboard Controller (Rule 3)
    keyboardHandle = attachUniversalAnkeKeyboard(container, {
      screenName: 'GSTR-1 Return Preparation',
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
        { keys: 'Enter', label: 'Drill down into Table / Alter Voucher' },
        { keys: 'F5', label: 'Open Period, Filter & Export Drawer' },
        { keys: 'F6', label: 'View Uncertain / Mismatches Only' },
        { keys: 'F7', label: 'View Table 12 HSN/SAC Summary' },
        { keys: 'F8', label: 'View Table 13 Documents Issued' },
        { keys: 'Alt+J', label: 'Export GST Portal Offline Tool JSON' },
        { keys: 'Alt+E', label: 'Export Sanitized GSTR-1 CSV' },
      ],
    });
  }

  function mountActiveGrid(gridHost: HTMLElement, summary: AnkeGstr1ReturnSummary): void {
    // 1. Table 12 HSN Summary View
    if (viewFilter === 'HSN_SUMMARY') {
      if (summary.hsnSummary.length === 0) {
        gridHost.innerHTML = buildEmptyStateHtml(
          'No HSN/SAC summary rows in this period',
          'Record finalized Sales invoices (F8) or switch the return period (F2) to compute Table 12 HSN totals.'
        );
        return;
      }
      const cols: AnkeVirtualColumn<AnkeGstr1HsnSummaryRow>[] = [
        {
          key: 'hsnCode',
          label: 'HSN / SAC',
          renderCell: (r) =>
            `<span class="anke-gstr1-mono ${r.isValidHsnLength ? '' : 'anke-gstr1-err-text'}">${escapeAnkeHtml(r.hsnCode)}</span>${
              r.isValidHsnLength ? '' : `<div class="anke-gstr1-err-sub">${escapeAnkeHtml(r.hsnLengthNote)}</div>`
            }`,
        },
        { key: 'description', label: 'Description', renderCell: (r) => escapeAnkeHtml(r.description) },
        { key: 'uqc', label: 'UQC', renderCell: (r) => `<span class="anke-gstr1-mono">${escapeAnkeHtml(r.uqc)}</span>` },
        { key: 'gstRate', label: 'Rate', align: 'right', numeric: true, renderCell: (r) => `${r.gstRate}%` },
        { key: 'totalQty', label: 'Total Qty', align: 'right', numeric: true, renderCell: (r) => r.totalQty.toFixed(2) },
        { key: 'taxableValue', label: 'Taxable Value', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.taxableValue) },
        { key: 'igst', label: 'IGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.igst) },
        { key: 'cgst', label: 'CGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.cgst) },
        { key: 'sgst', label: 'SGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.sgst) },
        { key: 'totalValue', label: 'Total Value', align: 'right', numeric: true, renderCell: (r) => `<strong>${fmtAmt(r.totalValue)}</strong>` },
      ];
      tableHandle = createVirtualScrollTable<AnkeGstr1HsnSummaryRow>(gridHost, {
        columns: cols,
        items: summary.hsnSummary,
        rowHeight: 42,
        initialActiveIndex: highlightedIndex,
        onActiveIndexChange: (idx) => {
          highlightedIndex = idx;
        },
      }) as AnkeVirtualTableHandle<unknown>;
      return;
    }

    // 2. Table 13 Documents Issued View
    if (viewFilter === 'DOC_SUMMARY') {
      if (summary.documentsIssued.length === 0) {
        gridHost.innerHTML = buildEmptyStateHtml(
          'No documents issued in this period',
          'Sales invoices, Credit Notes, and Debit Notes issued in the selected period automatically populate Table 13 serial ranges.'
        );
        return;
      }
      const cols: AnkeVirtualColumn<AnkeGstr1DocIssuedRow>[] = [
        { key: 'docTypeLabel', label: 'Nature of Document', renderCell: (r) => `<strong>${escapeAnkeHtml(r.docTypeLabel)}</strong>` },
        { key: 'seriesPrefix', label: 'Series', renderCell: (r) => `<span class="anke-gstr1-mono">${escapeAnkeHtml(r.seriesPrefix)}</span>` },
        { key: 'fromSerial', label: 'Sr. No. From', renderCell: (r) => `<span class="anke-gstr1-mono">${escapeAnkeHtml(r.fromSerial)}</span>` },
        { key: 'toSerial', label: 'Sr. No. To', renderCell: (r) => `<span class="anke-gstr1-mono">${escapeAnkeHtml(r.toSerial)}</span>` },
        { key: 'totalNumber', label: 'Total Number', align: 'right', numeric: true, renderCell: (r) => String(r.totalNumber) },
        {
          key: 'cancelledCount',
          label: 'Cancelled',
          align: 'right',
          numeric: true,
          renderCell: (r) =>
            r.cancelledCount > 0
              ? `<span class="anke-gstr1-err-text">${r.cancelledCount}</span>`
              : '0',
        },
        { key: 'netIssued', label: 'Net Issued', align: 'right', numeric: true, renderCell: (r) => `<strong>${r.netIssued}</strong>` },
      ];
      tableHandle = createVirtualScrollTable<AnkeGstr1DocIssuedRow>(gridHost, {
        columns: cols,
        items: summary.documentsIssued,
        rowHeight: 40,
        initialActiveIndex: highlightedIndex,
        onActiveIndexChange: (idx) => {
          highlightedIndex = idx;
        },
      }) as AnkeVirtualTableHandle<unknown>;
      return;
    }

    // 3. Level 2 Drill-Down: Voucher Register for Selected Table or Uncertain/Mismatches
    if (activeDrillTable !== null) {
      // Special supplementary breakdown for Table 8 Nil/Exempt buckets or Table 7 B2CS consolidated
      const vouchers = getVouchersForTable(summary, activeDrillTable);
      if (activeDrillTable === '8_NIL_EXEMPT' && vouchers.length === 0) {
        const nilCols: AnkeVirtualColumn<AnkeGstr1NilExemptRow>[] = [
          { key: 'portalCode', label: 'Code', renderCell: (r) => `<span class="anke-gstr1-mono">${r.portalCode}</span>` },
          { key: 'label', label: 'Supply Category', renderCell: (r) => escapeAnkeHtml(r.label) },
          { key: 'nilRatedAmount', label: 'Nil Rated', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.nilRatedAmount) },
          { key: 'exemptedAmount', label: 'Exempted', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.exemptedAmount) },
          { key: 'nonGstAmount', label: 'Non-GST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.nonGstAmount) },
          { key: 'totalAmount', label: 'Total', align: 'right', numeric: true, renderCell: (r) => `<strong>${fmtAmt(r.totalAmount)}</strong>` },
        ];
        tableHandle = createVirtualScrollTable<AnkeGstr1NilExemptRow>(gridHost, {
          columns: nilCols,
          items: summary.nilExemptBuckets,
          rowHeight: 40,
        }) as AnkeVirtualTableHandle<unknown>;
        return;
      }

      if (vouchers.length === 0) {
        gridHost.innerHTML = buildEmptyStateHtml(
          activeDrillTable === 'UNCERTAIN'
            ? 'Zero Pre-Filing Validation Mismatches'
            : 'No vouchers in this GSTR-1 table',
          activeDrillTable === 'UNCERTAIN'
            ? 'All outward supply vouchers in the selected period passed GSTIN, POS, tax-type, HSN/SAC, and Credit/Debit Note reference checks.'
            : 'Press Esc to return to the GSTR-1 Table Summary or change the return period (F2).'
        );
        return;
      }

      const vCols: AnkeVirtualColumn<AnkeGstr1VoucherRow>[] = [
        { key: 'voucherDate', label: 'Date', renderCell: (r) => `<span class="anke-gstr1-mono">${escapeAnkeHtml(formatDisplayDate(r.voucherDate))}</span>` },
        { key: 'voucherNo', label: 'Voucher No.', renderCell: (r) => `<strong class="anke-gstr1-mono">${escapeAnkeHtml(r.voucherNo)}</strong>` },
        {
          key: 'partyName',
          label: 'Party & GSTIN',
          renderCell: (r) =>
            `<div><strong>${escapeAnkeHtml(r.partyName)}</strong></div><div class="anke-gstr1-sub">${escapeAnkeHtml(r.partyGstin || 'Unregistered')} · POS ${escapeAnkeHtml(r.placeOfSupplyName)}</div>`,
        },
        { key: 'taxableValue', label: 'Taxable', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.taxableValue) },
        { key: 'igst', label: 'IGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.igst) },
        { key: 'cgst', label: 'CGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.cgst) },
        { key: 'sgst', label: 'SGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.sgst) },
        { key: 'invoiceValue', label: 'Invoice Val', align: 'right', numeric: true, renderCell: (r) => `<strong>${fmtAmt(r.invoiceValue)}</strong>` },
        {
          key: 'issues',
          label: 'Validation Status',
          renderCell: (r) => {
            if (r.issues.length === 0) {
              return `<span class="anke-gstr1-ok-text">Verified · Enter to Alter</span>`;
            }
            const firstErr = r.issues.find((i) => i.severity === 'ERROR') ?? r.issues[0];
            return `<span class="anke-gstr1-err-badge">${escapeAnkeHtml(firstErr.code)}</span> <span class="anke-gstr1-err-sub">${escapeAnkeHtml(firstErr.message)}</span>`;
          },
        },
      ];

      tableHandle = createVirtualScrollTable<AnkeGstr1VoucherRow>(gridHost, {
        columns: vCols,
        items: vouchers,
        rowHeight: 48,
        initialActiveIndex: Math.min(highlightedIndex, Math.max(0, vouchers.length - 1)),
        onActiveIndexChange: (idx) => {
          highlightedIndex = idx;
        },
        onSelectRow: (row) => drillIntoVoucher(row),
      }) as AnkeVirtualTableHandle<unknown>;
      return;
    }

    // 4. Level 1 Default: Table-Wise GSTR-1 Summary Grid
    const sumCols: AnkeVirtualColumn<AnkeGstr1TableSummaryRow>[] = [
      {
        key: 'tableNumber',
        label: 'Table',
        renderCell: (r) =>
          `<span class="anke-gstr1-table-code ${r.isAlertRow ? 'is-alert' : ''}">${escapeAnkeHtml(r.tableNumber)}</span>`,
      },
      {
        key: 'title',
        label: 'GSTR-1 Section / Particulars',
        renderCell: (r) =>
          `<div class="${r.isAlertRow ? 'anke-gstr1-err-text' : ''}"><strong>${escapeAnkeHtml(r.title)}</strong></div><div class="anke-gstr1-sub">${escapeAnkeHtml(r.subtitle)}</div>`,
      },
      { key: 'voucherCount', label: 'Count', align: 'right', numeric: true, renderCell: (r) => String(r.voucherCount) },
      { key: 'taxableValue', label: 'Taxable Value', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.taxableValue) },
      { key: 'igst', label: 'IGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.igst) },
      { key: 'cgst', label: 'CGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.cgst) },
      { key: 'sgst', label: 'SGST', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.sgst) },
      { key: 'totalTax', label: 'Total Tax', align: 'right', numeric: true, renderCell: (r) => fmtAmt(r.totalTax) },
      {
        key: 'invoiceValue',
        label: 'Invoice Value',
        align: 'right',
        numeric: true,
        renderCell: (r) => `<strong>${fmtAmt(r.invoiceValue)}</strong>`,
      },
    ];

    tableHandle = createVirtualScrollTable<AnkeGstr1TableSummaryRow>(gridHost, {
      columns: sumCols,
      items: summary.tables,
      rowHeight: 48,
      initialActiveIndex: Math.min(highlightedIndex, Math.max(0, summary.tables.length - 1)),
      onActiveIndexChange: (idx) => {
        highlightedIndex = idx;
      },
      onSelectRow: (row) => drillIntoTable(row),
    }) as AnkeVirtualTableHandle<unknown>;
  }

  function buildEmptyStateHtml(title: string, desc: string): string {
    return `
      <div class="anke-gstr1-empty">
        <h3>${escapeAnkeHtml(title)}</h3>
        <p>${escapeAnkeHtml(desc)}</p>
      </div>
    `;
  }

  // Screen-level shortcuts (F5, F6, F7, F8, Alt+J, Alt+E)
  const onScreenKeydown = (ev: KeyboardEvent): void => {
    if (destroyed) return;
    if (ev.key === 'F5' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      toggleFilterDrawer();
    } else if (ev.key === 'F6' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      viewFilter = 'UNCERTAIN_ONLY';
      activeDrillTable = 'UNCERTAIN';
      highlightedIndex = 0;
      renderWorkspace();
    } else if (ev.key === 'F7' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      viewFilter = 'HSN_SUMMARY';
      activeDrillTable = null;
      highlightedIndex = 0;
      renderWorkspace();
    } else if (ev.key === 'F8' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      viewFilter = 'DOC_SUMMARY';
      activeDrillTable = null;
      highlightedIndex = 0;
      renderWorkspace();
    } else if (ev.altKey && ev.key.toLowerCase() === 'j') {
      ev.preventDefault();
      exportPortalJsonAction(false);
    } else if (ev.altKey && ev.key.toLowerCase() === 'e') {
      ev.preventDefault();
      exportCsvAction();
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
    setPeriodMode: (mode: AnkeGstr1PeriodMode) => {
      periodMode = mode;
      recompute();
      renderWorkspace();
    },
    setViewFilter: (filter: AnkeGstr1ViewFilter) => {
      viewFilter = filter;
      activeDrillTable = filter === 'UNCERTAIN_ONLY' ? 'UNCERTAIN' : null;
      highlightedIndex = 0;
      renderWorkspace();
    },
    openFilterDrawer,
    closeFilterDrawer,
    exportPortalJson: exportPortalJsonAction,
  };
}
