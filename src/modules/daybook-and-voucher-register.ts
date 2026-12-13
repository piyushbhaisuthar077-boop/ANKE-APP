/**
 * ANKE CLOUD OS — DAYBOOK / BILL HISTORY & VOUCHER REGISTER OPERATIONS ENGINE
 * Enforces Rules 1, 2, 3, 4, 11, 15, 16, 17, 18, 19, 21, 23, 25, 26, 28, 32, 33, 39,
 * 60, 62, 65, 66, 67, 87, 88, 89, 91, 92, 97, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Virtual-Scrolled Full-Width Daybook / Bill History (`openDaybookRegister`):
 *    - Loads and indexes FY-partitioned vouchers from `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke`
 *      using O(1) `Map` lookups and renders 5,000+ rows in <100ms via `createVirtualScrollTable`.
 *    - Rule 100 Left-Overlay Filter Drawer (`Ctrl+F` / `F2`) with instant fuzzy search and filters for
 *      Voucher Type (`All`, `F4 Contra`, `F5 Payment`, `F6 Receipt`, `F7 Journal`, `F8 Sales`,
 *      `F9 Purchase`, `Credit Note`, `Debit Note`), Date Range (`F2`), Audit Status (`Verified`,
 *      `Query Raised`, `Unreviewed`), Approval Status (`Approved`, `Pending Approval`), and
 *      Voucher Mode (`Regular`, `Post-Dated PDC`, `Optional`, `Cancelled`).
 * 2. Keyboard-First Voucher Register Operations (`Enter`, `Ctrl+Enter`, `Alt+2`, `Alt+X`, `Alt+D`, `R`, `Ctrl+P`):
 *    - `Enter` / `Ctrl+Enter`: Opens the highlighted voucher in its native screen
 *      (`openAccountingVoucherScreen`, `openSalesOrPurchaseInvoiceScreen`, or `openCreditOrDebitNoteScreen`)
 *      enforcing `validateVoucherDateLock` & `checkRolePermission`, logging alterations to `edit_log.anke`.
 *    - `Alt+2`: Duplicates the highlighted voucher into a fresh pre-filled entry with the sticky/effective
 *      date and next automatic voucher number (Rule 21 / Rule 28).
 *    - `Alt+X`: Cancels the voucher (retaining its voucher number per Rule 28 while zeroing financial &
 *      stock impact) vs `Alt+D` guarded deletion (enforcing numbering retention/renumbering and logging
 *      full snapshot to `edit_log.anke`).
 *    - `R`: One-key regularize action converting `Post-Dated (PDC)` or `Optional / Memorandum` vouchers
 *      into finalized `Regular` entries once cleared/confirmed (Rule 33).
 * 3. Multi-Row Batch Operations (`Space`) & Sanitized CSV Export (Rules 15, 62, 87, 91):
 *    - `Space` toggles multi-row selection with a compact floating batch toolbar for bulk `Verified`
 *      audit tagging (`V`), bulk `Owner Approval`, and sanitized CSV export (escaping `=`, `+`, `-`, `@`
 *      prefixes per Rule 91) with 2-second non-blocking Toast confirmations.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import { roundToPaise } from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeMagicRailAction,
  AnkeShellHandles,
  AnkeSidebarSection,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  attachUniversalAnkeKeyboard,
  clearAnkeMagicRailReportActions,
  createVirtualScrollTable,
  escapeAnkeHtml,
  fuzzyFilterRecords,
  parseSmartDate,
  renderAnkeShell,
  setAnkeMagicRailReportActions,
  showToast,
  syncAnkeMagicRailDrawerState,
} from '../ui/anke-ui-kit';
import { getEffectiveVoucherDate } from '../ui/anke-workspace-preferences';
import { getActiveCompanyContext } from './company-manager';
import { formatInrAmount } from './chart-of-accounts';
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
  approvePendingItems,
} from './governance-maker-checker-and-editlog';
import {
  AnkeAuditReviewStatus,
  setVoucherAuditTag,
} from './custom-udf-and-audit-tags';
import {
  AnkeVoucherTypeCode,
  generateNextVoucherNumber,
  handleVoucherDeletionNumbering,
  resolveIndianFyFromIsoDate,
} from './voucher-numbering-costcenters-budgets';
import {
  AnkeAccountingVoucherDraft,
  AnkeAccountingVoucherType,
  openAccountingVoucherScreen,
} from './accounting-vouchers';
import {
  AnkeInvoiceDraft,
  AnkeInvoiceVoucherType,
  openSalesOrPurchaseInvoiceScreen,
} from './sales-purchase-invoicing';
import {
  AnkeCreditDebitNoteDraft,
  AnkeCreditDebitNoteType,
  openCreditOrDebitNoteScreen,
} from './credit-debit-notes';

// ============================================================================
// 1. Types & Constants (Rules 18, 19, 28, 33, 60, 62, 87, 91, 100)
// ============================================================================

export type AnkeDaybookScreenTarget = 'ACCOUNTING' | 'INVOICE' | 'NOTE';

export type AnkeDaybookVoucherMode =
  | 'REGULAR'
  | 'PDC'
  | 'OPTIONAL'
  | 'MEMORANDUM'
  | 'CANCELLED';

export type AnkeDaybookVoucherModeFilter =
  | 'ALL'
  | 'REGULAR'
  | 'PDC'
  | 'OPTIONAL'
  | 'CANCELLED';

export type AnkeDaybookAuditFilter =
  | 'ALL'
  | 'VERIFIED'
  | 'QUERY_RAISED'
  | 'UNREVIEWED';

export type AnkeDaybookApprovalFilter =
  | 'ALL'
  | 'APPROVED'
  | 'PENDING_APPROVAL';

export interface AnkeDaybookVoucherTypeMeta {
  code: AnkeVoucherTypeCode;
  label: string;
  shortTag: string;
  screenTarget: AnkeDaybookScreenTarget;
}

export const ANKE_DAYBOOK_VOUCHER_TYPES: readonly AnkeDaybookVoucherTypeMeta[] = [
  { code: 'F4_CONTRA', label: 'F4 Contra', shortTag: 'Contra', screenTarget: 'ACCOUNTING' },
  { code: 'F5_PAYMENT', label: 'F5 Payment', shortTag: 'Payment', screenTarget: 'ACCOUNTING' },
  { code: 'F6_RECEIPT', label: 'F6 Receipt', shortTag: 'Receipt', screenTarget: 'ACCOUNTING' },
  { code: 'F7_JOURNAL', label: 'F7 Journal', shortTag: 'Journal', screenTarget: 'ACCOUNTING' },
  { code: 'F8_SALES', label: 'F8 Sales', shortTag: 'Sales', screenTarget: 'INVOICE' },
  { code: 'F9_PURCHASE', label: 'F9 Purchase', shortTag: 'Purchase', screenTarget: 'INVOICE' },
  { code: 'CREDIT_NOTE', label: 'Credit Note', shortTag: 'Cr. Note', screenTarget: 'NOTE' },
  { code: 'DEBIT_NOTE', label: 'Debit Note', shortTag: 'Dr. Note', screenTarget: 'NOTE' },
];

const VOUCHER_TYPE_META_MAP = new Map<AnkeVoucherTypeCode, AnkeDaybookVoucherTypeMeta>(
  ANKE_DAYBOOK_VOUCHER_TYPES.map((m) => [m.code, m])
);

export interface AnkeDaybookRow {
  id: string;
  voucherNo: string;
  date: string;
  voucherTypeCode: AnkeVoucherTypeCode;
  voucherTypeLabel: string;
  shortTypeTag: string;
  screenTarget: AnkeDaybookScreenTarget;
  particulars: string;
  gstin: string;
  narration: string;
  debitTotal: number;
  creditTotal: number;
  grossAmount: number;
  auditStatus: AnkeAuditReviewStatus;
  auditRemark: string;
  approvalStatus: AnkeApprovalStatus;
  voucherMode: AnkeDaybookVoucherMode;
  isCancelled: boolean;
  isPostDated: boolean;
  pdcDate: string;
  isOptional: boolean;
  isMemorandum: boolean;
  seriesId?: string;
  raw: Record<string, unknown>;
}

export interface AnkeDaybookFilterCriteria {
  query: string;
  voucherType: 'ALL' | AnkeVoucherTypeCode;
  fromDate: string;
  toDate: string;
  auditStatus: AnkeDaybookAuditFilter;
  approvalStatus: AnkeDaybookApprovalFilter;
  voucherMode: AnkeDaybookVoucherModeFilter;
}

export const DEFAULT_DAYBOOK_FILTER: AnkeDaybookFilterCriteria = {
  query: '',
  voucherType: 'ALL',
  fromDate: '',
  toDate: '',
  auditStatus: 'ALL',
  approvalStatus: 'ALL',
  voucherMode: 'ALL',
};

export interface AnkeDaybookSummary {
  totalCount: number;
  activeCount: number;
  activeValueTotal: number;
  totalDebit: number;
  totalCredit: number;
  pendingApprovalCount: number;
  nonFinalCount: number;
  cancelledCount: number;
  verifiedCount: number;
  queryRaisedCount: number;
}

export interface AnkeDaybookVaultOptions {
  vault?: AnkeVaultEngine;
  fyKey?: string;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  referenceTodayIso?: string;
  ownerPinOverrideVerified?: boolean;
}

export interface AnkeDaybookMutationResult {
  success: boolean;
  voucherId: string;
  voucherNo?: string;
  error?: string;
  renumberedCount?: number;
  updatedRecord?: Record<string, unknown>;
}

export interface AnkeDuplicateDraftResult {
  success: boolean;
  screenTarget?: AnkeDaybookScreenTarget;
  voucherTypeCode?: AnkeVoucherTypeCode;
  voucherNo?: string;
  date?: string;
  accountingDraft?: Partial<AnkeAccountingVoucherDraft>;
  invoiceDraft?: Partial<AnkeInvoiceDraft>;
  noteDraft?: Partial<AnkeCreditDebitNoteDraft>;
  error?: string;
}

export interface AnkeBatchAuditResult {
  updatedCount: number;
  updatedIds: string[];
  failedIds: string[];
}

export interface AnkeBatchApprovalResult {
  approvedCount: number;
  approvedIds: string[];
  blockedReason?: string;
}

export interface OpenDaybookRegisterOptions extends AnkeDaybookVaultOptions {
  companyId?: string;
  companyName?: string;
  initialFilter?: Partial<AnkeDaybookFilterCriteria>;
  onOpenVoucherScreen?: (params: {
    action: 'ALTER' | 'DUPLICATE' | 'CREATE';
    row?: AnkeDaybookRow;
    voucherTypeCode: AnkeVoucherTypeCode;
    duplicateDraft?: AnkeDuplicateDraftResult;
  }) => void | Promise<void>;
  onClose?: () => void;
}

export interface AnkeDaybookRegisterHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeDaybookRow>;
  refresh: () => Promise<void>;
  getRows: () => readonly AnkeDaybookRow[];
  getFilteredRows: () => readonly AnkeDaybookRow[];
  getSelectedIds: () => string[];
  setFilter: (patch: Partial<AnkeDaybookFilterCriteria>) => void;
  openFilterDrawer: (focusTarget?: 'search' | 'date') => void;
  closeFilterDrawer: () => void;
  exportCsv: () => string;
  destroy: () => void;
}

// ============================================================================
// 2. Pure Normalization, Indexing & Filtering Engine (Rules 18, 19, 39, 92)
// ============================================================================

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall through to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function normalizeDaybookVoucherType(rawType: unknown): AnkeVoucherTypeCode {
  const normalized = String(rawType ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  switch (normalized) {
    case 'F4_CONTRA':
    case 'CONTRA':
      return 'F4_CONTRA';
    case 'F5_PAYMENT':
    case 'PAYMENT':
      return 'F5_PAYMENT';
    case 'F6_RECEIPT':
    case 'RECEIPT':
      return 'F6_RECEIPT';
    case 'F7_JOURNAL':
    case 'JOURNAL':
      return 'F7_JOURNAL';
    case 'F8_SALES':
    case 'SALES':
    case 'SALES_INVOICE':
      return 'F8_SALES';
    case 'F9_PURCHASE':
    case 'PURCHASE':
    case 'PURCHASE_INVOICE':
      return 'F9_PURCHASE';
    case 'CREDIT_NOTE':
    case 'ALT_F6_CREDIT_NOTE':
    case 'SALES_RETURN':
      return 'CREDIT_NOTE';
    case 'DEBIT_NOTE':
    case 'ALT_F5_DEBIT_NOTE':
    case 'PURCHASE_RETURN':
      return 'DEBIT_NOTE';
    default:
      return 'F7_JOURNAL';
  }
}

export function getDaybookVoucherTypeMeta(code: AnkeVoucherTypeCode): AnkeDaybookVoucherTypeMeta {
  return (
    VOUCHER_TYPE_META_MAP.get(code) ?? {
      code: 'F7_JOURNAL',
      label: 'F7 Journal',
      shortTag: 'Journal',
      screenTarget: 'ACCOUNTING',
    }
  );
}

function resolveAuditStatus(raw: Record<string, unknown>): AnkeAuditReviewStatus {
  const status = String(raw.auditStatus ?? '')
    .trim()
    .toUpperCase();
  if (
    status === 'VERIFIED' ||
    status === 'QUERY_RAISED' ||
    status === 'RESOLVED' ||
    status === 'UNREVIEWED'
  ) {
    return status;
  }
  return 'UNREVIEWED';
}

function resolveApprovalStatus(raw: Record<string, unknown>): AnkeApprovalStatus {
  const status = String(raw.approvalStatus ?? '')
    .trim()
    .toUpperCase();
  if (status === 'PENDING_APPROVAL' || status === 'REJECTED' || status === 'APPROVED') {
    return status;
  }
  return 'APPROVED';
}

function resolveVoucherMode(raw: Record<string, unknown>): {
  mode: AnkeDaybookVoucherMode;
  isCancelled: boolean;
  isPostDated: boolean;
  isOptional: boolean;
  isMemorandum: boolean;
} {
  const statusTag = String(raw.voucherStatusTag ?? raw.lifecycleTag ?? raw.status ?? '')
    .trim()
    .toUpperCase();
  const isCancelled = Boolean(raw.isCancelled) || statusTag === 'CANCELLED';
  if (isCancelled) {
    return {
      mode: 'CANCELLED',
      isCancelled: true,
      isPostDated: false,
      isOptional: false,
      isMemorandum: false,
    };
  }
  const isPostDated = Boolean(raw.isPostDated) || statusTag === 'PDC' || statusTag === 'POST_DATED';
  if (isPostDated) {
    return {
      mode: 'PDC',
      isCancelled: false,
      isPostDated: true,
      isOptional: false,
      isMemorandum: false,
    };
  }
  const isMemorandum = Boolean(raw.isMemorandum) || statusTag === 'MEMORANDUM';
  if (isMemorandum) {
    return {
      mode: 'MEMORANDUM',
      isCancelled: false,
      isPostDated: false,
      isOptional: false,
      isMemorandum: true,
    };
  }
  const isOptional = Boolean(raw.isOptional) || statusTag === 'OPTIONAL';
  if (isOptional) {
    return {
      mode: 'OPTIONAL',
      isCancelled: false,
      isPostDated: false,
      isOptional: true,
      isMemorandum: false,
    };
  }
  return {
    mode: 'REGULAR',
    isCancelled: false,
    isPostDated: false,
    isOptional: false,
    isMemorandum: false,
  };
}

function resolveParticulars(raw: Record<string, unknown>): string {
  const candidates = [
    raw.partyLedgerName,
    raw.partyName,
    raw.accountLedgerName,
    raw.tradeLedgerName,
  ];
  for (const cand of candidates) {
    const str = String(cand ?? '').trim();
    if (str) return str;
  }
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  for (const line of lines) {
    if (line && typeof line === 'object') {
      const rec = line as Record<string, unknown>;
      const label = String(rec.ledgerName ?? rec.particulars ?? rec.itemName ?? '').trim();
      if (label) return label;
    }
  }
  const entries = Array.isArray(raw.entries)
    ? raw.entries
    : Array.isArray(raw.postings)
      ? raw.postings
      : [];
  for (const entry of entries) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const label = String(rec.ledgerName ?? rec.ledgerId ?? '').trim();
      if (label) return label;
    }
  }
  return 'Unassigned Particulars';
}

function resolveAmounts(
  raw: Record<string, unknown>,
  isCancelled: boolean
): { debitTotal: number; creditTotal: number; grossAmount: number } {
  if (isCancelled) {
    return { debitTotal: 0, creditTotal: 0, grossAmount: 0 };
  }

  let debitTotal = 0;
  let creditTotal = 0;
  const entries = Array.isArray(raw.entries)
    ? raw.entries
    : Array.isArray(raw.postings)
      ? raw.postings
      : [];

  if (entries.length > 0) {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const side = String(rec.side ?? rec.type ?? '')
        .trim()
        .toUpperCase();
      const amt = Math.abs(Number(rec.amount ?? 0) || 0);
      if (side === 'DR' || side === 'DEBIT') {
        debitTotal += amt;
      } else if (side === 'CR' || side === 'CREDIT') {
        creditTotal += amt;
      } else {
        debitTotal += Math.abs(Number(rec.debit ?? 0) || 0);
        creditTotal += Math.abs(Number(rec.credit ?? 0) || 0);
      }
    }
  }

  debitTotal = roundToPaise(debitTotal);
  creditTotal = roundToPaise(creditTotal);

  const explicitTotal = roundToPaise(
    Math.abs(
      Number(
        raw.grandTotal ??
          raw.totalAmount ??
          raw.amount ??
          raw.totalDebit ??
          raw.totalCredit ??
          0
      ) || 0
    )
  );

  if (debitTotal === 0 && creditTotal === 0 && explicitTotal > 0) {
    debitTotal = explicitTotal;
    creditTotal = explicitTotal;
  }

  const grossAmount = roundToPaise(Math.max(explicitTotal, debitTotal, creditTotal));
  return { debitTotal, creditTotal, grossAmount };
}

export function normalizeDaybookRow(
  raw: Record<string, unknown>,
  fallbackIndex = 0
): AnkeDaybookRow {
  const voucherTypeCode = normalizeDaybookVoucherType(
    raw.voucherType ?? raw.noteType ?? raw.type ?? 'F7_JOURNAL'
  );
  const meta = getDaybookVoucherTypeMeta(voucherTypeCode);
  const modeInfo = resolveVoucherMode(raw);
  const amounts = resolveAmounts(raw, modeInfo.isCancelled);
  const id =
    String(raw.id ?? '').trim() ||
    `${voucherTypeCode}_${String(raw.voucherNo ?? fallbackIndex).trim()}`;
  const voucherNo = String(raw.voucherNo ?? raw.invoiceNo ?? raw.noteNo ?? '—').trim() || '—';
  const date = String(raw.date ?? raw.voucherDate ?? '').trim().slice(0, 10);

  return {
    id,
    voucherNo,
    date,
    voucherTypeCode,
    voucherTypeLabel: meta.label,
    shortTypeTag: meta.shortTag,
    screenTarget: meta.screenTarget,
    particulars: resolveParticulars(raw),
    gstin: String(raw.partyGstin ?? raw.gstin ?? '').trim().toUpperCase(),
    narration: String(raw.narration ?? '').trim(),
    debitTotal: amounts.debitTotal,
    creditTotal: amounts.creditTotal,
    grossAmount: amounts.grossAmount,
    auditStatus: resolveAuditStatus(raw),
    auditRemark: String(raw.auditRemark ?? '').trim(),
    approvalStatus: resolveApprovalStatus(raw),
    voucherMode: modeInfo.mode,
    isCancelled: modeInfo.isCancelled,
    isPostDated: modeInfo.isPostDated,
    pdcDate: String(raw.pdcDate ?? '').trim().slice(0, 10),
    isOptional: modeInfo.isOptional,
    isMemorandum: modeInfo.isMemorandum,
    seriesId: typeof raw.seriesId === 'string' ? raw.seriesId : undefined,
    raw,
  };
}

/**
 * Loads and normalizes all vouchers for the active Financial Year from encrypted
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke`, sorted chronologically
 * (newest first, stable by voucherNo) and indexed in an O(1) `Map` (Rule 92).
 */
export async function loadDaybookVouchersForFy(
  companyId: string,
  options: AnkeDaybookVaultOptions = {}
): Promise<{
  fyKey: string;
  rows: AnkeDaybookRow[];
  rowById: Map<string, AnkeDaybookRow>;
  rawFile: AnkeVouchersFile | null;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(todayIso).fyKey);

  const rawFile = (await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  const rawList = Array.isArray(rawFile?.vouchers) ? rawFile.vouchers : [];
  const rows = rawList.map((rec, idx) =>
    normalizeDaybookRow(rec as Record<string, unknown>, idx)
  );

  rows.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.voucherNo.localeCompare(a.voucherNo, undefined, { numeric: true });
  });

  const rowById = new Map<string, AnkeDaybookRow>();
  for (const row of rows) {
    rowById.set(row.id, row);
  }

  return { fyKey, rows, rowById, rawFile };
}

export function filterDaybookRows(
  rows: readonly AnkeDaybookRow[],
  criteria: Partial<AnkeDaybookFilterCriteria>
): AnkeDaybookRow[] {
  const f: AnkeDaybookFilterCriteria = { ...DEFAULT_DAYBOOK_FILTER, ...criteria };
  let out: AnkeDaybookRow[] = rows.filter((row) => {
    if (f.voucherType !== 'ALL' && row.voucherTypeCode !== f.voucherType) {
      return false;
    }
    if (f.fromDate && row.date && row.date < f.fromDate) {
      return false;
    }
    if (f.toDate && row.date && row.date > f.toDate) {
      return false;
    }
    if (f.auditStatus !== 'ALL') {
      if (f.auditStatus === 'UNREVIEWED') {
        if (row.auditStatus !== 'UNREVIEWED' && row.auditStatus !== 'RESOLVED') {
          return false;
        }
      } else if (row.auditStatus !== f.auditStatus) {
        return false;
      }
    }
    if (f.approvalStatus !== 'ALL' && row.approvalStatus !== f.approvalStatus) {
      return false;
    }
    if (f.voucherMode !== 'ALL') {
      if (f.voucherMode === 'OPTIONAL') {
        if (row.voucherMode !== 'OPTIONAL' && row.voucherMode !== 'MEMORANDUM') {
          return false;
        }
      } else if (row.voucherMode !== f.voucherMode) {
        return false;
      }
    }
    return true;
  });

  const q = f.query.trim();
  if (q) {
    out = fuzzyFilterRecords(out, q, [
      'voucherNo',
      'particulars',
      'voucherTypeLabel',
      'shortTypeTag',
      'narration',
      'gstin',
      'date',
      'voucherMode',
      'auditStatus',
      'approvalStatus',
    ]);
  }

  return out;
}

export function computeDaybookSummary(rows: readonly AnkeDaybookRow[]): AnkeDaybookSummary {
  let activeCount = 0;
  let activeValueTotal = 0;
  let totalDebit = 0;
  let totalCredit = 0;
  let pendingApprovalCount = 0;
  let nonFinalCount = 0;
  let cancelledCount = 0;
  let verifiedCount = 0;
  let queryRaisedCount = 0;

  for (const row of rows) {
    if (row.isCancelled) {
      cancelledCount += 1;
    } else if (row.isPostDated || row.isOptional || row.isMemorandum) {
      nonFinalCount += 1;
    }

    if (row.approvalStatus === 'PENDING_APPROVAL') {
      pendingApprovalCount += 1;
    }
    if (row.auditStatus === 'VERIFIED') {
      verifiedCount += 1;
    } else if (row.auditStatus === 'QUERY_RAISED') {
      queryRaisedCount += 1;
    }

    const isOfficialBooked =
      !row.isCancelled &&
      !row.isPostDated &&
      !row.isOptional &&
      !row.isMemorandum &&
      row.approvalStatus !== 'PENDING_APPROVAL' &&
      row.approvalStatus !== 'REJECTED';

    if (isOfficialBooked) {
      activeCount += 1;
      activeValueTotal += row.grossAmount;
      totalDebit += row.debitTotal;
      totalCredit += row.creditTotal;
    }
  }

  return {
    totalCount: rows.length,
    activeCount,
    activeValueTotal: roundToPaise(activeValueTotal),
    totalDebit: roundToPaise(totalDebit),
    totalCredit: roundToPaise(totalCredit),
    pendingApprovalCount,
    nonFinalCount,
    cancelledCount,
    verifiedCount,
    queryRaisedCount,
  };
}

// ============================================================================
// 3. Keyboard-First Voucher Register Operations (Rules 11, 21, 28, 32, 33, 62)
// ============================================================================

/**
 * Validates RBAC & Lock Date before allowing Alteration (`Enter` / `Ctrl+Enter`)
 * on a Daybook row.
 */
export async function validateDaybookVoucherAlterGuard(
  companyId: string,
  row: AnkeDaybookRow,
  options: AnkeDaybookVaultOptions = {}
): Promise<{ allowed: boolean; reason?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    return { allowed: false, reason: perm.reason };
  }

  if (row.isCancelled) {
    const msg = `Voucher ${row.voucherNo} is Cancelled and read-only. Use Alt+2 to duplicate into a new entry.`;
    showToast(msg, 'warning', 2000);
    return { allowed: false, reason: msg };
  }

  const lockCheck = validateVoucherDateLock(safeId, row.date, role, {
    operation: 'alter',
    securityConfig: secCfg,
    referenceTodayIso: options.referenceTodayIso,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
  });
  if (!lockCheck.allowed) {
    return { allowed: false, reason: lockCheck.message };
  }

  return { allowed: true };
}

/**
 * Builds a fresh duplicated voucher draft (`Alt+2` — Rules 21, 23, 28) using the
 * company's effective/sticky date and the next automatic voucher number.
 */
export async function buildDuplicatedVoucherDraft(
  companyId: string,
  row: AnkeDaybookRow,
  options: AnkeDaybookVaultOptions = {}
): Promise<AnkeDuplicateDraftResult> {
  const safeId = normalizeCompanyId(companyId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canCreateVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const effectiveDate = getEffectiveVoucherDate(safeId, todayIso);
  const lockCheck = validateVoucherDateLock(safeId, effectiveDate, role, {
    operation: 'create',
    securityConfig: secCfg,
    referenceTodayIso: todayIso,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
  });
  if (!lockCheck.allowed) {
    return { success: false, error: lockCheck.message };
  }

  const nextNum = await generateNextVoucherNumber(
    safeId,
    row.voucherTypeCode,
    effectiveDate,
    {
      seriesId: row.seriesId,
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }
  );
  const nextVoucherNo = nextNum.voucherNumber || '';
  const clonedRaw = deepClone(row.raw);

  // Strip identity, cancellation, audit, and approval metadata so the duplicate starts clean
  delete clonedRaw.id;
  delete clonedRaw.isCancelled;
  delete clonedRaw.cancelledAt;
  delete clonedRaw.cancelledBy;
  delete clonedRaw.cancelReason;
  delete clonedRaw.preCancelSnapshot;
  delete clonedRaw.auditStatus;
  delete clonedRaw.auditRemark;
  delete clonedRaw.auditorName;
  delete clonedRaw.reviewedAt;
  delete clonedRaw.approvalStatus;
  delete clonedRaw.approvedBy;
  delete clonedRaw.approvedAt;
  delete clonedRaw.createdAt;
  delete clonedRaw.updatedAt;

  // If the duplicated source had been cancelled, recover lines/entries from preCancelSnapshot if present
  const sourcePayload =
    row.isCancelled &&
    row.raw.preCancelSnapshot &&
    typeof row.raw.preCancelSnapshot === 'object'
      ? deepClone(row.raw.preCancelSnapshot as Record<string, unknown>)
      : clonedRaw;

  if (row.screenTarget === 'ACCOUNTING') {
    const accountingDraft: Partial<AnkeAccountingVoucherDraft> = {
      ...(sourcePayload as unknown as Partial<AnkeAccountingVoucherDraft>),
      id: undefined,
      voucherType: row.voucherTypeCode as AnkeAccountingVoucherType,
      voucherNo: nextVoucherNo,
      date: effectiveDate,
      isPostDated: false,
      pdcDate: '',
      voucherStatusTag: 'REGULAR',
    };
    return {
      success: true,
      screenTarget: 'ACCOUNTING',
      voucherTypeCode: row.voucherTypeCode,
      voucherNo: nextVoucherNo,
      date: effectiveDate,
      accountingDraft,
    };
  }

  if (row.screenTarget === 'INVOICE') {
    const invoiceDraft: Partial<AnkeInvoiceDraft> = {
      ...(sourcePayload as unknown as Partial<AnkeInvoiceDraft>),
      id: undefined,
      voucherType: row.voucherTypeCode as AnkeInvoiceVoucherType,
      voucherNo: nextVoucherNo,
      date: effectiveDate,
      voucherStatusTag: 'REGULAR',
      billAllocations: [],
    };
    return {
      success: true,
      screenTarget: 'INVOICE',
      voucherTypeCode: row.voucherTypeCode,
      voucherNo: nextVoucherNo,
      date: effectiveDate,
      invoiceDraft,
    };
  }

  const noteDraft: Partial<AnkeCreditDebitNoteDraft> = {
    ...(sourcePayload as unknown as Partial<AnkeCreditDebitNoteDraft>),
    id: undefined,
    noteType: row.voucherTypeCode as AnkeCreditDebitNoteType,
    voucherNo: nextVoucherNo,
    date: effectiveDate,
    voucherStatusTag: 'REGULAR',
    billAllocations: [],
  };
  return {
    success: true,
    screenTarget: 'NOTE',
    voucherTypeCode: row.voucherTypeCode,
    voucherNo: nextVoucherNo,
    date: effectiveDate,
    noteDraft,
  };
}

/**
 * Cancels a voucher (`Alt+X` — Rules 28, 32, 62):
 * Retains the statutory `voucherNo` intact, marks `isCancelled: true` / `CANCELLED`,
 * zeroes financial & stock impact (`entries: []`, `postings: []`, `lines: []`,
 * `grandTotal: 0`, `taxableSubtotal: 0`, `totalDebit: 0`, `totalCredit: 0`), stores
 * `preCancelSnapshot`, persists to encrypted `vouchers_YYYY_YY.anke`, and logs
 * an immutable `ALTER` audit entry in `edit_log.anke`.
 */
export async function cancelDaybookVoucher(
  companyId: string,
  voucherId: string,
  options: AnkeDaybookVaultOptions & { cancelReason?: string } = {}
): Promise<AnkeDaybookMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(todayIso).fyKey);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = String(options.userName || role).trim() || role;

  const perm = checkRolePermission(safeId, 'canAlterVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    return { success: false, voucherId, error: perm.reason };
  }

  const vFile = (await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  if (!vFile || !Array.isArray(vFile.vouchers)) {
    const err = `No vouchers found for FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const vouchers = [...vFile.vouchers];
  const idx = vouchers.findIndex(
    (v) => String(v.id ?? '') === voucherId || String(v.voucherNo ?? '') === voucherId
  );
  if (idx < 0) {
    const err = `Voucher "${voucherId}" not found in FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const prev = vouchers[idx] as Record<string, unknown>;
  const row = normalizeDaybookRow(prev, idx);

  if (row.isCancelled) {
    const err = `Voucher ${row.voucherNo} is already marked Cancelled.`;
    showToast(err, 'info', 2000);
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: err };
  }

  const lockCheck = validateVoucherDateLock(safeId, row.date, role, {
    operation: 'alter',
    securityConfig: secCfg,
    referenceTodayIso: todayIso,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
  });
  if (!lockCheck.allowed) {
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: lockCheck.message };
  }

  const nowIso = new Date().toISOString();
  const beforeSnapshot = deepClone(prev);
  const cleanReason =
    String(options.cancelReason ?? '').trim().slice(0, 240) ||
    'Cancelled via Daybook (Voucher No. retained per statutory audit sequence)';

  const cancelledRecord: Record<string, unknown> = {
    ...prev,
    id: row.id,
    voucherNo: row.voucherNo, // Rule 28: Retain voucher number
    date: row.date,
    isCancelled: true,
    status: 'CANCELLED',
    voucherStatusTag: 'CANCELLED',
    lifecycleTag: 'CANCELLED',
    isPostDated: false,
    isOptional: false,
    isMemorandum: false,
    cancelledAt: nowIso,
    cancelledBy: userName,
    cancelReason: cleanReason,
    // Zero out financial and inventory postings so Balance Sheet / Trial Balance / Stock stay clean
    entries: [],
    postings: [],
    lines: [],
    billAllocations: [],
    taxableSubtotal: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalIgst: 0,
    totalVat: 0,
    totalTax: 0,
    roundOff: 0,
    grandTotal: 0,
    totalDebit: 0,
    totalCredit: 0,
    amount: 0,
    preCancelSnapshot: {
      lines: Array.isArray(prev.lines) ? deepClone(prev.lines) : [],
      entries: Array.isArray(prev.entries) ? deepClone(prev.entries) : [],
      grandTotal: row.grossAmount,
      partyLedgerId: prev.partyLedgerId,
      partyLedgerName: prev.partyLedgerName,
      accountLedgerId: prev.accountLedgerId,
      accountLedgerName: prev.accountLedgerName,
      tradeLedgerId: prev.tradeLedgerId,
      tradeLedgerName: prev.tradeLedgerName,
      narration: prev.narration,
    },
    updatedAt: nowIso,
  };

  vouchers[idx] = cancelledRecord;

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      ...vFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fy: fyKey,
      vouchers,
      updatedAt: nowIso,
    },
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: row.voucherTypeCode,
      entityId: row.id,
      action: 'ALTER',
      beforeSnapshot,
      afterSnapshot: cancelledRecord,
      summary: `Cancelled ${row.voucherTypeLabel} ${row.voucherNo} (Voucher No. retained, financial & stock impact zeroed)`,
      note: cleanReason,
      timestamp: nowIso,
    },
    {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Voucher ${row.voucherNo} marked Cancelled (number retained).`, 'success', 2000);

  return {
    success: true,
    voucherId: row.id,
    voucherNo: row.voucherNo,
    updatedRecord: cancelledRecord,
  };
}

/**
 * Guarded permanent deletion of a voucher (`Alt+D` — Rules 11, 28, 32, 62):
 * Enforces `canDeleteVouchers` RBAC permission and `validateVoucherDateLock`,
 * invokes `handleVoucherDeletionNumbering` (applying `RETAIN_ORIGINAL` vs
 * `RENUMBER_VOUCHERS` atomically across sibling vouchers), persists encrypted
 * `vouchers_YYYY_YY.anke`, and logs the full deleted snapshot to `edit_log.anke`.
 */
export async function deleteDaybookVoucher(
  companyId: string,
  voucherId: string,
  options: AnkeDaybookVaultOptions & { deleteReason?: string } = {}
): Promise<AnkeDaybookMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(todayIso).fyKey);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = String(options.userName || role).trim() || role;

  const perm = checkRolePermission(safeId, 'canDeleteVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    return { success: false, voucherId, error: perm.reason };
  }

  const vFile = (await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  if (!vFile || !Array.isArray(vFile.vouchers)) {
    const err = `No vouchers found for FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const vouchers = [...vFile.vouchers];
  const idx = vouchers.findIndex(
    (v) => String(v.id ?? '') === voucherId || String(v.voucherNo ?? '') === voucherId
  );
  if (idx < 0) {
    const err = `Voucher "${voucherId}" not found in FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const prev = vouchers[idx] as Record<string, unknown>;
  const row = normalizeDaybookRow(prev, idx);

  const lockCheck = validateVoucherDateLock(safeId, row.date, role, {
    operation: 'delete',
    securityConfig: secCfg,
    referenceTodayIso: todayIso,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
  });
  if (!lockCheck.allowed) {
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: lockCheck.message };
  }

  const nowIso = new Date().toISOString();
  const beforeSnapshot = deepClone(prev);

  // Remove target voucher
  vouchers.splice(idx, 1);

  // Apply series numbering policy (RETAIN_ORIGINAL vs RENUMBER_VOUCHERS — Rule 28)
  const numResult = await handleVoucherDeletionNumbering(
    safeId,
    row.voucherTypeCode,
    row.date,
    row.voucherNo,
    {
      seriesId: row.seriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  let renumberedCount = 0;
  if (numResult.success && numResult.renumberMap.length > 0) {
    const mapByOld = new Map<string, string>(
      numResult.renumberMap.map((m) => [m.oldVoucherNo.trim().toUpperCase(), m.newVoucherNo])
    );
    for (let i = 0; i < vouchers.length; i += 1) {
      const rec = vouchers[i] as Record<string, unknown>;
      const vType = normalizeDaybookVoucherType(rec.voucherType ?? rec.noteType ?? rec.type);
      if (vType !== row.voucherTypeCode) continue;
      const oldNo = String(rec.voucherNo ?? '').trim().toUpperCase();
      const mapped = mapByOld.get(oldNo);
      if (mapped) {
        vouchers[i] = { ...rec, voucherNo: mapped, updatedAt: nowIso };
        renumberedCount += 1;
      }
    }
  }

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      ...vFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fy: fyKey,
      vouchers,
      updatedAt: nowIso,
    },
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const cleanReason =
    String(options.deleteReason ?? '').trim().slice(0, 240) ||
    `Deleted via Daybook (${numResult.deletionBehavior})`;

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: row.voucherTypeCode,
      entityId: row.id,
      action: 'DELETE',
      beforeSnapshot,
      afterSnapshot: null,
      summary: `Deleted ${row.voucherTypeLabel} ${row.voucherNo}`,
      note: cleanReason,
      timestamp: nowIso,
    },
    {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const msg =
    renumberedCount > 0
      ? `Deleted ${row.voucherNo} (${renumberedCount} sibling voucher(s) renumbered).`
      : `Deleted ${row.voucherNo} (full snapshot recorded in Edit Log).`;
  showToast(msg, 'success', 2000);

  return {
    success: true,
    voucherId: row.id,
    voucherNo: row.voucherNo,
    renumberedCount,
  };
}

/**
 * One-key Regularize action (`R` — Rules 32, 33, 62):
 * Converts a `Post-Dated (PDC)`, `Optional`, or `Memorandum` voucher into a
 * finalized `Regular` entry once cleared/confirmed, persisting in `vouchers_YYYY_YY.anke`
 * and appending an immutable `ALTER` entry to `edit_log.anke`.
 */
export async function regularizeDaybookVoucher(
  companyId: string,
  voucherId: string,
  options: AnkeDaybookVaultOptions & { clearingDate?: string } = {}
): Promise<AnkeDaybookMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const todayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(todayIso).fyKey);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = String(options.userName || role).trim() || role;

  const perm = checkRolePermission(safeId, 'canAlterVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    return { success: false, voucherId, error: perm.reason };
  }

  const vFile = (await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  if (!vFile || !Array.isArray(vFile.vouchers)) {
    const err = `No vouchers found for FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const vouchers = [...vFile.vouchers];
  const idx = vouchers.findIndex(
    (v) => String(v.id ?? '') === voucherId || String(v.voucherNo ?? '') === voucherId
  );
  if (idx < 0) {
    const err = `Voucher "${voucherId}" not found in FY ${fyKey}.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId, error: err };
  }

  const prev = vouchers[idx] as Record<string, unknown>;
  const row = normalizeDaybookRow(prev, idx);

  if (row.isCancelled) {
    const err = `Cancelled voucher ${row.voucherNo} cannot be regularized.`;
    showToast(err, 'warning', 2000);
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: err };
  }

  if (row.voucherMode === 'REGULAR') {
    const err = `Voucher ${row.voucherNo} is already a finalized Regular entry.`;
    showToast(err, 'info', 2000);
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: err };
  }

  const effectiveDate =
    options.clearingDate || (row.isPostDated && row.pdcDate ? row.pdcDate : row.date);

  const lockCheck = validateVoucherDateLock(safeId, effectiveDate, role, {
    operation: 'alter',
    securityConfig: secCfg,
    referenceTodayIso: todayIso,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
  });
  if (!lockCheck.allowed) {
    return { success: false, voucherId: row.id, voucherNo: row.voucherNo, error: lockCheck.message };
  }

  const nowIso = new Date().toISOString();
  const beforeSnapshot = deepClone(prev);
  const previousMode = row.voucherMode;

  const regularizedRecord: Record<string, unknown> = {
    ...prev,
    date: effectiveDate,
    isPostDated: false,
    isOptional: false,
    isMemorandum: false,
    voucherStatusTag: 'REGULAR',
    lifecycleTag: 'REGULAR',
    status: 'REGULAR',
    regularizedFrom: previousMode,
    regularizedAt: nowIso,
    regularizedBy: userName,
    updatedAt: nowIso,
  };

  vouchers[idx] = regularizedRecord;

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      ...vFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fy: fyKey,
      vouchers,
      updatedAt: nowIso,
    },
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: row.voucherTypeCode,
      entityId: row.id,
      action: 'ALTER',
      beforeSnapshot,
      afterSnapshot: regularizedRecord,
      summary: `Regularized ${previousMode} voucher ${row.voucherNo} to finalized Regular entry`,
      note: `Converted from ${previousMode} on ${effectiveDate}`,
      timestamp: nowIso,
    },
    {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Voucher ${row.voucherNo} regularized into active books.`, 'success', 2000);

  return {
    success: true,
    voucherId: row.id,
    voucherNo: row.voucherNo,
    updatedRecord: regularizedRecord,
  };
}

// ============================================================================
// 4. Multi-Row Batch Operations & Sanitized CSV Export (Rules 15, 62, 87, 91)
// ============================================================================

/**
 * Bulk-tags selected vouchers as `VERIFIED` without mutating any financial
 * postings (Rule 87), logging each review into `edit_log.anke`.
 */
export async function batchMarkVouchersVerified(
  companyId: string,
  voucherIds: readonly string[],
  options: AnkeDaybookVaultOptions & { auditorName?: string; auditRemark?: string } = {}
): Promise<AnkeBatchAuditResult> {
  const safeId = normalizeCompanyId(companyId);
  const uniqueIds = Array.from(new Set(voucherIds.filter(Boolean)));
  const updatedIds: string[] = [];
  const failedIds: string[] = [];

  for (const id of uniqueIds) {
    const res = await setVoucherAuditTag(
      safeId,
      id,
      {
        auditStatus: 'VERIFIED',
        auditRemark: options.auditRemark || 'Batch verified via Daybook',
        auditorName: options.auditorName || options.userName || 'Tax Auditor',
      },
      {
        vault: options.vault,
        fyKey: options.fyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
      }
    );
    if (res.success) {
      updatedIds.push(id);
    } else {
      failedIds.push(id);
    }
  }

  if (updatedIds.length > 0) {
    showToast(
      `Marked ${updatedIds.length} voucher${updatedIds.length === 1 ? '' : 's'} as Verified.`,
      'success',
      2000
    );
  }

  return {
    updatedCount: updatedIds.length,
    updatedIds,
    failedIds,
  };
}

/**
 * Bulk Owner-only approval for selected `PENDING_APPROVAL` vouchers (Rule 62).
 */
export async function batchApproveDaybookVouchers(
  companyId: string,
  voucherIds: readonly string[],
  options: AnkeDaybookVaultOptions = {}
): Promise<AnkeBatchApprovalResult> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const result = await approvePendingItems(safeId, voucherIds, {
    vault: options.vault,
    fyKey: options.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
    reviewerRole: role,
    reviewerName: options.userName || 'Owner',
  });

  if (result.blockedReason) {
    return {
      approvedCount: 0,
      approvedIds: [],
      blockedReason: result.blockedReason,
    };
  }

  if (result.approvedCount > 0) {
    showToast(
      `Approved ${result.approvedCount} pending voucher${result.approvedCount === 1 ? '' : 's'}.`,
      'success',
      2000
    );
  } else {
    showToast('No selected vouchers were awaiting Owner approval.', 'info', 2000);
  }

  return {
    approvedCount: result.approvedCount,
    approvedIds: result.approvedIds,
  };
}

/**
 * Strictly neutralizes CSV formula injection payloads (leading `=`, `+`, `-`, `@`,
 * `\t`, `\r` — Rule 91) and applies RFC-4180 double-quote escaping.
 */
export function sanitizeDaybookCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r\n/g, ' ').replace(/\n/g, ' ');
  const trimmedLeading = raw.replace(/^ +/, '');
  const startsDangerous =
    raw.length > 0 &&
    (/^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedLeading));
  const safe = startsDangerous ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const DAYBOOK_CSV_HEADERS = [
  'Date',
  'Voucher No',
  'Voucher Type',
  'Particulars',
  'GSTIN',
  'Voucher Mode',
  'Audit Status',
  'Approval Status',
  'Debit (INR)',
  'Credit (INR)',
  'Narration',
] as const;

export function buildDaybookRegisterCsv(rows: readonly AnkeDaybookRow[]): string {
  const lines: string[] = [DAYBOOK_CSV_HEADERS.map((h) => sanitizeDaybookCsvCell(h)).join(',')];
  for (const row of rows) {
    const cells = [
      row.date,
      row.voucherNo,
      row.voucherTypeLabel,
      row.particulars,
      row.gstin,
      formatVoucherModeLabel(row.voucherMode),
      formatAuditStatusLabel(row.auditStatus),
      formatApprovalStatusLabel(row.approvalStatus),
      row.debitTotal.toFixed(2),
      row.creditTotal.toFixed(2),
      row.narration,
    ];
    lines.push(cells.map((c) => sanitizeDaybookCsvCell(c)).join(','));
  }
  return lines.join('\r\n');
}

export function triggerDaybookCsvDownload(
  rows: readonly AnkeDaybookRow[],
  filePrefix = 'Anke_Daybook_Register'
): string {
  const csvContent = buildDaybookRegisterCsv(rows);
  if (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filePrefix}_${getLocalTodayIso()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  showToast(
    `Exported ${rows.length} voucher${rows.length === 1 ? '' : 's'} to sanitized CSV.`,
    'success',
    2000
  );
  return csvContent;
}

// ============================================================================
// 5. Display Helpers & HTML Renderers (Rules 2, 66, 91, 97, 100)
// ============================================================================

export function formatVoucherModeLabel(mode: AnkeDaybookVoucherMode): string {
  switch (mode) {
    case 'PDC':
      return 'Post-Dated (PDC)';
    case 'OPTIONAL':
      return 'Optional';
    case 'MEMORANDUM':
      return 'Memorandum';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return 'Regular';
  }
}

export function formatAuditStatusLabel(status: AnkeAuditReviewStatus): string {
  switch (status) {
    case 'VERIFIED':
      return 'Verified';
    case 'QUERY_RAISED':
      return 'Query Raised';
    case 'RESOLVED':
      return 'Resolved';
    default:
      return 'Unreviewed';
  }
}

export function formatApprovalStatusLabel(status: AnkeApprovalStatus): string {
  switch (status) {
    case 'PENDING_APPROVAL':
      return 'Pending Approval';
    case 'REJECTED':
      return 'Rejected';
    default:
      return 'Approved';
  }
}

function formatDateDisplay(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

export function renderDaybookSummaryStripHtml(summary: AnkeDaybookSummary): string {
  return `
    <div class="anke-db-kpi-grid" data-db-kpis="1">
      <div class="anke-db-kpi">
        <span class="anke-db-kpi-label">Active Booked Value</span>
        <span class="anke-db-kpi-value is-maroon">₹ ${escapeAnkeHtml(formatInrAmount(summary.activeValueTotal))}</span>
        <span class="anke-db-kpi-meta">${summary.activeCount} finalized · ${summary.totalCount} total shown</span>
      </div>
      <div class="anke-db-kpi">
        <span class="anke-db-kpi-label">Posted Debit / Credit</span>
        <span class="anke-db-kpi-value">₹ ${escapeAnkeHtml(formatInrAmount(summary.totalDebit))}</span>
        <span class="anke-db-kpi-meta">Cr ₹ ${escapeAnkeHtml(formatInrAmount(summary.totalCredit))}</span>
      </div>
      <div class="anke-db-kpi">
        <span class="anke-db-kpi-label">Audit Review Status</span>
        <span class="anke-db-kpi-value">${summary.verifiedCount} Verified</span>
        <span class="anke-db-kpi-meta">${summary.queryRaisedCount} Query Raised</span>
      </div>
      <div class="anke-db-kpi">
        <span class="anke-db-kpi-label">Governance &amp; Staging</span>
        <span class="anke-db-kpi-value">${summary.pendingApprovalCount} Pending</span>
        <span class="anke-db-kpi-meta">${summary.nonFinalCount} PDC/Optional · ${summary.cancelledCount} Cancelled</span>
      </div>
    </div>
  `;
}

export function renderDaybookFilterDrawerHtml(
  filter: AnkeDaybookFilterCriteria,
  isOpen: boolean
): string {
  const typeOptions = [
    `<option value="ALL"${filter.voucherType === 'ALL' ? ' selected' : ''}>All Voucher Types</option>`,
    ...ANKE_DAYBOOK_VOUCHER_TYPES.map(
      (t) =>
        `<option value="${escapeAnkeHtml(t.code)}"${filter.voucherType === t.code ? ' selected' : ''}>${escapeAnkeHtml(t.label)}</option>`
    ),
  ].join('');

  return `
    <aside
      class="anke-db-filter-drawer${isOpen ? ' is-open' : ''}"
      data-db-filter-drawer="1"
      aria-label="Daybook Filter Drawer"
      aria-hidden="${isOpen ? 'false' : 'true'}"
    >
      <div class="anke-db-filter-head">
        <span class="anke-db-filter-head-title">Filter Daybook Register (Ctrl+F / F2)</span>
        <button type="button" class="anke-db-filter-close" data-db-close-filter="1">Esc</button>
      </div>
      <div class="anke-db-filter-body">
        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-db-drawer-query">Fuzzy Search</label>
          <input
            id="anke-db-drawer-query"
            type="text"
            class="anke-input"
            placeholder="Party, Voucher No., GSTIN, Narration..."
            value="${escapeAnkeHtml(filter.query)}"
            data-db-filter-input="query"
          />
        </div>

        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-db-drawer-type">Voucher Type</label>
          <select id="anke-db-drawer-type" class="anke-input" data-db-filter-input="voucherType">
            ${typeOptions}
          </select>
        </div>

        <div class="anke-db-filter-group">
          <span class="anke-db-filter-label">Date Range (F2 · Smart Shorthand)</span>
          <div class="anke-db-filter-dates">
            <input
              id="anke-db-drawer-from"
              type="text"
              class="anke-input anke-num"
              placeholder="From (YYYY-MM-DD)"
              value="${escapeAnkeHtml(filter.fromDate)}"
              data-db-filter-input="fromDate"
            />
            <input
              id="anke-db-drawer-to"
              type="text"
              class="anke-input anke-num"
              placeholder="To (YYYY-MM-DD)"
              value="${escapeAnkeHtml(filter.toDate)}"
              data-db-filter-input="toDate"
            />
          </div>
        </div>

        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-db-drawer-audit">Audit Status</label>
          <select id="anke-db-drawer-audit" class="anke-input" data-db-filter-input="auditStatus">
            <option value="ALL"${filter.auditStatus === 'ALL' ? ' selected' : ''}>All Audit States</option>
            <option value="VERIFIED"${filter.auditStatus === 'VERIFIED' ? ' selected' : ''}>Verified</option>
            <option value="QUERY_RAISED"${filter.auditStatus === 'QUERY_RAISED' ? ' selected' : ''}>Query Raised</option>
            <option value="UNREVIEWED"${filter.auditStatus === 'UNREVIEWED' ? ' selected' : ''}>Unreviewed</option>
          </select>
        </div>

        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-db-drawer-approval">Approval Status</label>
          <select id="anke-db-drawer-approval" class="anke-input" data-db-filter-input="approvalStatus">
            <option value="ALL"${filter.approvalStatus === 'ALL' ? ' selected' : ''}>All Approval States</option>
            <option value="APPROVED"${filter.approvalStatus === 'APPROVED' ? ' selected' : ''}>Approved</option>
            <option value="PENDING_APPROVAL"${filter.approvalStatus === 'PENDING_APPROVAL' ? ' selected' : ''}>Pending Approval</option>
          </select>
        </div>

        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-db-drawer-mode">Voucher Mode</label>
          <select id="anke-db-drawer-mode" class="anke-input" data-db-filter-input="voucherMode">
            <option value="ALL"${filter.voucherMode === 'ALL' ? ' selected' : ''}>All Modes</option>
            <option value="REGULAR"${filter.voucherMode === 'REGULAR' ? ' selected' : ''}>Regular</option>
            <option value="PDC"${filter.voucherMode === 'PDC' ? ' selected' : ''}>Post-Dated (PDC)</option>
            <option value="OPTIONAL"${filter.voucherMode === 'OPTIONAL' ? ' selected' : ''}>Optional / Memorandum</option>
            <option value="CANCELLED"${filter.voucherMode === 'CANCELLED' ? ' selected' : ''}>Cancelled</option>
          </select>
        </div>
      </div>
      <div class="anke-db-filter-foot">
        <button type="button" class="anke-btn anke-btn-secondary" data-db-reset-filter="1">Reset</button>
        <button type="button" class="anke-btn anke-btn-primary" data-db-apply-filter="1">Apply (Enter)</button>
      </div>
    </aside>
  `;
}

function buildActiveFilterSummaryText(filter: AnkeDaybookFilterCriteria): string {
  const parts: string[] = [];
  if (filter.voucherType !== 'ALL') {
    parts.push(`Type: ${getDaybookVoucherTypeMeta(filter.voucherType).label}`);
  }
  if (filter.fromDate || filter.toDate) {
    parts.push(`Period: ${filter.fromDate || 'Start'} to ${filter.toDate || 'End'}`);
  }
  if (filter.auditStatus !== 'ALL') {
    parts.push(`Audit: ${formatAuditStatusLabel(filter.auditStatus as AnkeAuditReviewStatus)}`);
  }
  if (filter.approvalStatus !== 'ALL') {
    parts.push(`Approval: ${formatApprovalStatusLabel(filter.approvalStatus as AnkeApprovalStatus)}`);
  }
  if (filter.voucherMode !== 'ALL') {
    parts.push(
      `Mode: ${formatVoucherModeLabel(filter.voucherMode as AnkeDaybookVoucherMode)}`
    );
  }
  if (parts.length === 0) {
    return 'Showing all FY vouchers';
  }
  return parts.join(' · ');
}

function openInlineConfirmationDialog(params: {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
}): void {
  if (typeof document === 'undefined') {
    void params.onConfirm();
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-db-confirm-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="anke-db-confirm-card">
      <h3 class="anke-db-confirm-title">${escapeAnkeHtml(params.title)}</h3>
      <p class="anke-db-confirm-desc">${escapeAnkeHtml(params.description)}</p>
      <div class="anke-db-confirm-actions">
        <button type="button" class="anke-btn anke-btn-secondary" data-db-confirm-cancel="1">Cancel (Esc)</button>
        <button type="button" class="anke-btn anke-btn-primary" data-db-confirm-ok="1">${escapeAnkeHtml(params.confirmLabel)}</button>
      </div>
    </div>
  `;

  const close = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
  };

  const confirm = () => {
    close();
    void params.onConfirm();
  };

  const cancel = () => {
    close();
    params.onCancel?.();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key === 'Enter' || e.key.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopPropagation();
      confirm();
    }
  };

  backdrop.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target === backdrop || target?.closest('[data-db-confirm-cancel="1"]')) {
      cancel();
    } else if (target?.closest('[data-db-confirm-ok="1"]')) {
      confirm();
    }
  });

  window.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(backdrop);
  backdrop.querySelector<HTMLButtonElement>('[data-db-confirm-ok="1"]')?.focus();
}

// ============================================================================
// 6. Interactive Full-Width Daybook Register (`openDaybookRegister`)
// ============================================================================

/**
 * Opens the full-width, virtual-scrolled 60-30-10 Matte Ivory Daybook / Bill History
 * & Voucher Register inside `container` with Rule 100 Left-Overlay Filter Drawer,
 * keyboard-first voucher actions (`Enter`, `Ctrl+Enter`, `Alt+2`, `Alt+X`, `Alt+D`,
 * `R`, `Ctrl+P`, `F2`, `Ctrl+F`), `Space` multi-row batch operations (`V` Verified,
 * Owner Approval, sanitized CSV export), and seamless round-trip navigation into
 * the respective voucher alteration/creation screens.
 */
export async function openDaybookRegister(
  container: HTMLElement,
  options: OpenDaybookRegisterOptions = {}
): Promise<AnkeDaybookRegisterHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(
    options.companyId || activeCtx?.companyId || 'CMP_10001'
  );
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const todayIso = options.referenceTodayIso || getLocalTodayIso();

  let filter: AnkeDaybookFilterCriteria = {
    ...DEFAULT_DAYBOOK_FILTER,
    ...(options.initialFilter ?? {}),
  };
  let isFilterDrawerOpen = false;
  let allRows: AnkeDaybookRow[] = [];
  let filteredRows: AnkeDaybookRow[] = [];
  let fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(todayIso).fyKey);
  const selectedIds = new Set<string>();
  let destroyed = false;

  const sidebarSections: AnkeSidebarSection[] = [
    {
      title: 'Quick Entry',
      items: [
        { id: 'f4', label: 'Contra', shortcut: 'F4', onClick: () => void openFreshVoucher('F4_CONTRA') },
        { id: 'f5', label: 'Payment', shortcut: 'F5', onClick: () => void openFreshVoucher('F5_PAYMENT') },
        { id: 'f6', label: 'Receipt', shortcut: 'F6', onClick: () => void openFreshVoucher('F6_RECEIPT') },
        { id: 'f7', label: 'Journal', shortcut: 'F7', onClick: () => void openFreshVoucher('F7_JOURNAL') },
        { id: 'f8', label: 'Sales', shortcut: 'F8', onClick: () => void openFreshVoucher('F8_SALES') },
        { id: 'f9', label: 'Purchase', shortcut: 'F9', onClick: () => void openFreshVoucher('F9_PURCHASE') },
        { id: 'cn', label: 'Credit Note', shortcut: 'Alt+F6', onClick: () => void openFreshVoucher('CREDIT_NOTE') },
        { id: 'dn', label: 'Debit Note', shortcut: 'Alt+F5', onClick: () => void openFreshVoucher('DEBIT_NOTE') },
      ],
    },
    {
      title: 'Register Actions',
      items: [
        { id: 'filter', label: 'Filter Register', shortcut: 'Ctrl+F', onClick: () => openFilterDrawer('search') },
        { id: 'period', label: 'Date Range', shortcut: 'F2', onClick: () => openFilterDrawer('date') },
        { id: 'export', label: 'Export CSV', shortcut: 'Alt+E', onClick: () => exportCurrentCsv() },
        { id: 'print', label: 'Print Register', shortcut: 'Ctrl+P', onClick: () => triggerPrint() },
      ],
    },
  ];

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Daybook',
    screenTitle: 'Daybook / Bill History',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>FY ${escapeAnkeHtml(fyKey)}</span>`,
    sidebarSections: [],
    topbarShortcuts: [
      { id: 'f2', label: 'Period', shortcut: 'F2', variant: 'topbar', onClick: () => openFilterDrawer('date') },
      { id: 'ctrlf', label: 'Filter', shortcut: 'Ctrl+F', variant: 'topbar', onClick: () => openFilterDrawer('search') },
      { id: 'alte', label: 'CSV Export', shortcut: 'Alt+E', variant: 'topbar', onClick: () => exportCurrentCsv() },
      { id: 'ctrlp', label: 'Print', shortcut: 'Ctrl+P', variant: 'topbar', onClick: () => triggerPrint() },
    ],
    footerLeftHtml:
      '<span>Enter Alter · Alt+2 Duplicate · Alt+X Cancel · Alt+D Delete · R Regularize · Space Select · V Verify · Esc Back</span>',
    footerActions: [
      { id: 'ft-filter', label: 'Filters', shortcut: 'Ctrl+F', variant: 'secondary', onClick: () => openFilterDrawer('search') },
      { id: 'ft-export', label: 'Export CSV', shortcut: 'Alt+E', variant: 'secondary', onClick: () => exportCurrentCsv() },
    ],
  });

  const railActions: AnkeMagicRailAction[] = sidebarSections
    .filter((sec) => sec.title === 'Register Actions')
    .flatMap((sec) =>
      sec.items.map((item) => ({
        id: item.id,
        shortcut: item.shortcut || '',
        label: item.label,
        active: item.active,
        onClick: item.onClick,
      }))
    );
  setAnkeMagicRailReportActions('Daybook / Bill History', railActions);

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  mainEl.innerHTML = `
    <div class="anke-db-wrap" data-db-root="1">
      <div class="anke-db-header-bar">
        <div class="anke-db-title-block">
          <h2 class="anke-db-title">Daybook / Bill History</h2>
          <div class="anke-db-subtitle" data-db-subtitle="1">
            <span>${escapeAnkeHtml(companyName)}</span>
            <span aria-hidden="true">·</span>
            <span>FY ${escapeAnkeHtml(fyKey)}</span>
            <span aria-hidden="true">·</span>
            <span data-db-count-text="1">Loading register...</span>
          </div>
        </div>
        <div class="anke-db-actions-bar anke-no-print">
          <button type="button" class="anke-btn anke-btn-secondary" data-db-btn="filter">Filters (Ctrl+F)</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-db-btn="export">Export CSV (Alt+E)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-db-btn="new-sales">+ New Sales (F8)</button>
        </div>
      </div>

      <div data-db-kpi-host="1"></div>

      <div class="anke-db-search-strip anke-no-print">
        <div class="anke-db-search-input-wrap">
          <input
            type="text"
            class="anke-input anke-db-search-input"
            placeholder="Instant fuzzy search by Voucher No., Party, GSTIN, Narration, Type..."
            value="${escapeAnkeHtml(filter.query)}"
            data-db-quick-search="1"
            aria-label="Fuzzy search Daybook vouchers"
          />
          <button type="button" class="anke-btn anke-btn-secondary" data-db-btn="reset-filters">Reset</button>
        </div>
        <div class="anke-db-active-filters" data-db-filter-summary="1"></div>
      </div>

      <section class="anke-db-grid-card" aria-label="Daybook Virtual Voucher Table">
        <div class="anke-db-grid-host" data-db-table-host="1"></div>
        <div class="anke-db-shortcut-legend anke-no-print">
          <span><strong>↑/↓</strong> Navigate · <strong>Space</strong> Select · <strong>Enter</strong> Alter · <strong>Alt+2</strong> Duplicate · <strong>Alt+X</strong> Cancel · <strong>Alt+D</strong> Delete · <strong>R</strong> Regularize</span>
          <span><strong>V</strong> Mark Verified · <strong>Ctrl+F</strong> Filter Drawer · <strong>F2</strong> Date Range · <strong>Ctrl+P</strong> Print</span>
        </div>
      </section>
    </div>

    <div data-db-filter-host="1"></div>

    <div class="anke-db-batch-bar is-hidden anke-no-print" data-db-batch-bar="1" role="region" aria-label="Batch Voucher Actions">
      <span class="anke-db-batch-count" data-db-batch-count="1">0 selected</span>
      <button type="button" class="anke-db-batch-btn" data-db-batch="verify">Mark Verified (V)</button>
      <button type="button" class="anke-db-batch-btn" data-db-batch="approve">Owner Approve</button>
      <button type="button" class="anke-db-batch-btn is-ghost" data-db-batch="csv">Export Selected CSV</button>
      <button type="button" class="anke-db-batch-btn is-ghost" data-db-batch="clear">Clear</button>
    </div>
  `;

  const kpiHost = mainEl.querySelector<HTMLElement>('[data-db-kpi-host="1"]')!;
  const tableHost = mainEl.querySelector<HTMLElement>('[data-db-table-host="1"]')!;
  const filterHost = mainEl.querySelector<HTMLElement>('[data-db-filter-host="1"]')!;
  const filterSummaryEl = mainEl.querySelector<HTMLElement>('[data-db-filter-summary="1"]')!;
  const countTextEl = mainEl.querySelector<HTMLElement>('[data-db-count-text="1"]')!;
  const quickSearchEl = mainEl.querySelector<HTMLInputElement>('[data-db-quick-search="1"]')!;
  const batchBarEl = mainEl.querySelector<HTMLElement>('[data-db-batch-bar="1"]')!;
  const batchCountEl = mainEl.querySelector<HTMLElement>('[data-db-batch-count="1"]')!;

  const columns: AnkeVirtualColumn<AnkeDaybookRow>[] = [
    {
      key: 'select',
      label: 'Sel',
      align: 'center',
      renderCell: (row) => {
        const isSel = selectedIds.has(row.id);
        return `<span class="anke-db-check-cell${isSel ? ' is-selected' : ''}" data-db-toggle-select="${escapeAnkeHtml(row.id)}" role="checkbox" aria-checked="${isSel ? 'true' : 'false'}">${isSel ? '✓' : ''}</span>`;
      },
    },
    {
      key: 'date',
      label: 'Date',
      align: 'left',
      numeric: true,
      renderCell: (row) => escapeAnkeHtml(formatDateDisplay(row.date)),
    },
    {
      key: 'voucherNo',
      label: 'Voucher No.',
      align: 'left',
      renderCell: (row) =>
        `<span class="anke-db-cell-vno${row.isCancelled ? ' is-cancelled' : ''}">${escapeAnkeHtml(row.voucherNo)}</span>`,
    },
    {
      key: 'voucherTypeLabel',
      label: 'Type',
      align: 'left',
      renderCell: (row) =>
        `<span class="anke-db-meta-text">${escapeAnkeHtml(row.shortTypeTag)}</span>`,
    },
    {
      key: 'particulars',
      label: 'Particulars',
      align: 'left',
      renderCell: (row) => {
        const extra = row.isCancelled
          ? 'Cancelled'
          : row.isPostDated
            ? `PDC${row.pdcDate ? ` ${formatDateDisplay(row.pdcDate)}` : ''}`
            : row.isOptional
              ? 'Optional'
              : row.isMemorandum
                ? 'Memorandum'
                : '';
        return `<div class="anke-db-cell-primary" title="${escapeAnkeHtml(row.particulars)}">${escapeAnkeHtml(row.particulars)}${
          extra ? `<span class="anke-db-cell-sub">· ${escapeAnkeHtml(extra)}</span>` : ''
        }</div>`;
      },
    },
    {
      key: 'auditStatus',
      label: 'Audit / Approval',
      align: 'left',
      renderCell: (row) => {
        const auditCls =
          row.auditStatus === 'VERIFIED'
            ? ' is-verified'
            : row.auditStatus === 'QUERY_RAISED'
              ? ' is-query'
              : '';
        const approvalPart =
          row.approvalStatus === 'PENDING_APPROVAL'
            ? ` · <span class="anke-db-meta-text is-pending">Pending</span>`
            : row.approvalStatus === 'REJECTED'
              ? ` · <span class="anke-db-meta-text is-query">Rejected</span>`
              : '';
        const modePart = row.isCancelled
          ? `<span class="anke-db-meta-text is-cancelled">Cancelled</span>`
          : `<span class="anke-db-meta-text${auditCls}">${escapeAnkeHtml(formatAuditStatusLabel(row.auditStatus))}</span>${approvalPart}`;
        return modePart;
      },
    },
    {
      key: 'debitTotal',
      label: 'Debit (₹)',
      align: 'right',
      numeric: true,
      renderCell: (row) =>
        row.isCancelled || row.debitTotal === 0
          ? '—'
          : escapeAnkeHtml(formatInrAmount(row.debitTotal)),
    },
    {
      key: 'creditTotal',
      label: 'Credit (₹)',
      align: 'right',
      numeric: true,
      renderCell: (row) =>
        row.isCancelled || row.creditTotal === 0
          ? '—'
          : escapeAnkeHtml(formatInrAmount(row.creditTotal)),
    },
  ];

  const table = createVirtualScrollTable<AnkeDaybookRow>(tableHost, {
    items: [],
    columns,
    rowHeight: 36,
    viewportHeight: 460,
    overscan: 10,
    ariaLabel: 'Daybook Voucher Register',
    getRowId: (row) => row.id,
    emptyTitle: 'No Vouchers Match Current Filter',
    emptySubtitle:
      'Press F8 to record your first Sales Invoice, F5 for Payment, or Reset Filters to view all FY entries.',
    emptyActionLabel: 'Record Sales Invoice (F8)',
    onEmptyAction: () => {
      void openFreshVoucher('F8_SALES');
    },
    onSelectRow: (row) => {
      void handleAlterRow(row);
    },
    onAlterRow: (row) => {
      void handleAlterRow(row);
    },
  });

  const syncBatchBar = (): void => {
    const count = selectedIds.size;
    batchCountEl.textContent = `${count} selected`;
    batchBarEl.classList.toggle('is-hidden', count === 0);
  };

  const railDrawerSlot =
    typeof document !== 'undefined'
      ? document.getElementById('anke-magic-rail-drawer-slot')
      : null;
  if (railDrawerSlot) {
    filterHost.style.width = '100%';
    filterHost.style.height = '100%';
    railDrawerSlot.appendChild(filterHost);
  }

  const renderFilterDrawerDom = (): void => {
    filterHost.innerHTML = renderDaybookFilterDrawerHtml(filter, isFilterDrawerOpen);
    syncAnkeMagicRailDrawerState();
  };

  const applyFilterAndRender = (resetActive = false): void => {
    filteredRows = filterDaybookRows(allRows, filter);
    // Drop selections that no longer exist in allRows
    const existingSet = new Set(allRows.map((r) => r.id));
    for (const id of Array.from(selectedIds)) {
      if (!existingSet.has(id)) selectedIds.delete(id);
    }
    const summary = computeDaybookSummary(filteredRows);
    kpiHost.innerHTML = renderDaybookSummaryStripHtml(summary);
    countTextEl.textContent = `${filteredRows.length} of ${allRows.length} vouchers`;
    filterSummaryEl.innerHTML = `<span>${escapeAnkeHtml(buildActiveFilterSummaryText(filter))}</span>`;
    table.setItems(filteredRows, resetActive);
    syncBatchBar();
  };

  const refresh = async (): Promise<void> => {
    if (destroyed) return;
    const loaded = await loadDaybookVouchersForFy(companyId, {
      ...options,
      fyKey,
    });
    fyKey = loaded.fyKey;
    allRows = loaded.rows;
    applyFilterAndRender(false);
  };

  const openFilterDrawer = (focusTarget: 'search' | 'date' = 'search'): void => {
    isFilterDrawerOpen = true;
    renderFilterDrawerDom();
    const targetSelector =
      focusTarget === 'date' ? '#anke-db-drawer-from' : '#anke-db-drawer-query';
    filterHost.querySelector<HTMLInputElement>(targetSelector)?.focus();
  };

  const closeFilterDrawer = (): void => {
    if (!isFilterDrawerOpen) return;
    isFilterDrawerOpen = false;
    renderFilterDrawerDom();
    table.focus();
  };

  const resetFilters = (): void => {
    filter = { ...DEFAULT_DAYBOOK_FILTER };
    quickSearchEl.value = '';
    renderFilterDrawerDom();
    applyFilterAndRender(true);
    showToast('Daybook filters reset.', 'info', 2000);
  };

  const triggerPrint = (): void => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const exportCurrentCsv = (selectedOnly = false): string => {
    const sourceRows =
      selectedOnly && selectedIds.size > 0
        ? filteredRows.filter((r) => selectedIds.has(r.id))
        : filteredRows;
    return triggerDaybookCsvDownload(sourceRows, `Anke_Daybook_${companyId}_${fyKey}`);
  };

  const reopenDaybookAfterSubscreen = async (): Promise<void> => {
    await openDaybookRegister(container, {
      ...options,
      companyId,
      companyName,
      fyKey,
      initialFilter: filter,
    });
  };

  const openFreshVoucher = async (voucherTypeCode: AnkeVoucherTypeCode): Promise<void> => {
    if (options.onOpenVoucherScreen) {
      await options.onOpenVoucherScreen({
        action: 'CREATE',
        voucherTypeCode,
      });
      return;
    }
    const meta = getDaybookVoucherTypeMeta(voucherTypeCode);
    destroy();
    const commonBack = () => {
      void reopenDaybookAfterSubscreen();
    };
    if (meta.screenTarget === 'ACCOUNTING') {
      await openAccountingVoucherScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: voucherTypeCode as AnkeAccountingVoucherType,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else if (meta.screenTarget === 'INVOICE') {
      await openSalesOrPurchaseInvoiceScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: voucherTypeCode as AnkeInvoiceVoucherType,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else {
      await openCreditOrDebitNoteScreen(container, {
        companyId,
        companyName,
        fyKey,
        noteType: voucherTypeCode as AnkeCreditDebitNoteType,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    }
  };

  const handleAlterRow = async (row: AnkeDaybookRow): Promise<void> => {
    const guard = await validateDaybookVoucherAlterGuard(companyId, row, options);
    if (!guard.allowed) return;

    if (options.onOpenVoucherScreen) {
      await options.onOpenVoucherScreen({
        action: 'ALTER',
        row,
        voucherTypeCode: row.voucherTypeCode,
      });
      return;
    }

    destroy();
    const commonBack = () => {
      void reopenDaybookAfterSubscreen();
    };

    if (row.screenTarget === 'ACCOUNTING') {
      await openAccountingVoucherScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: row.voucherTypeCode as AnkeAccountingVoucherType,
        voucherId: row.id,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else if (row.screenTarget === 'INVOICE') {
      await openSalesOrPurchaseInvoiceScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: row.voucherTypeCode as AnkeInvoiceVoucherType,
        voucherId: row.id,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else {
      await openCreditOrDebitNoteScreen(container, {
        companyId,
        companyName,
        fyKey,
        noteType: row.voucherTypeCode as AnkeCreditDebitNoteType,
        voucherId: row.id,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    }
  };

  const handleDuplicateRow = async (row: AnkeDaybookRow): Promise<void> => {
    const dup = await buildDuplicatedVoucherDraft(companyId, row, options);
    if (!dup.success || !dup.voucherTypeCode) return;

    showToast(`Duplicated ${row.voucherNo} → new draft ${dup.voucherNo || ''}.`, 'info', 2000);

    if (options.onOpenVoucherScreen) {
      await options.onOpenVoucherScreen({
        action: 'DUPLICATE',
        row,
        voucherTypeCode: dup.voucherTypeCode,
        duplicateDraft: dup,
      });
      return;
    }

    destroy();
    const commonBack = () => {
      void reopenDaybookAfterSubscreen();
    };

    if (dup.screenTarget === 'ACCOUNTING') {
      await openAccountingVoucherScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: dup.voucherTypeCode as AnkeAccountingVoucherType,
        initialDraft: dup.accountingDraft,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else if (dup.screenTarget === 'INVOICE') {
      await openSalesOrPurchaseInvoiceScreen(container, {
        companyId,
        companyName,
        fyKey,
        voucherType: dup.voucherTypeCode as AnkeInvoiceVoucherType,
        initialDraft: dup.invoiceDraft,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    } else {
      await openCreditOrDebitNoteScreen(container, {
        companyId,
        companyName,
        fyKey,
        noteType: dup.voucherTypeCode as AnkeCreditDebitNoteType,
        initialDraft: dup.noteDraft,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
        onSaved: commonBack,
        onClose: commonBack,
      });
    }
  };

  const handleCancelRow = (row: AnkeDaybookRow): void => {
    openInlineConfirmationDialog({
      title: `Cancel Voucher ${row.voucherNo}?`,
      description:
        'Marking this voucher as Cancelled retains its statutory voucher number while zeroing all financial and stock impact. A full audit trail entry will be recorded.',
      confirmLabel: 'Mark Cancelled (Enter)',
      onConfirm: async () => {
        const res = await cancelDaybookVoucher(companyId, row.id, { ...options, fyKey });
        if (res.success) {
          await refresh();
          table.focus();
        }
      },
      onCancel: () => table.focus(),
    });
  };

  const handleDeleteRow = (row: AnkeDaybookRow): void => {
    openInlineConfirmationDialog({
      title: `Delete Voucher ${row.voucherNo}?`,
      description:
        'Permanently deletes this voucher from the active FY partition while preserving a full snapshot in the tamper-proof Edit Log. Voucher numbering follows your company series policy.',
      confirmLabel: 'Delete Permanently (Enter)',
      onConfirm: async () => {
        const res = await deleteDaybookVoucher(companyId, row.id, { ...options, fyKey });
        if (res.success) {
          selectedIds.delete(row.id);
          await refresh();
          table.focus();
        }
      },
      onCancel: () => table.focus(),
    });
  };

  const handleRegularizeRow = async (row: AnkeDaybookRow): Promise<void> => {
    const res = await regularizeDaybookVoucher(companyId, row.id, { ...options, fyKey });
    if (res.success) {
      await refresh();
      table.focus();
    }
  };

  const handleBatchVerify = async (): Promise<void> => {
    const activeRow = table.getActiveItem();
    const targetIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : activeRow
          ? [activeRow.id]
          : [];
    if (targetIds.length === 0) return;

    const res = await batchMarkVouchersVerified(companyId, targetIds, {
      ...options,
      fyKey,
    });
    if (res.updatedCount > 0) {
      selectedIds.clear();
      await refresh();
      table.focus();
    }
  };

  const handleBatchApprove = async (): Promise<void> => {
    const activeRow = table.getActiveItem();
    const targetIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : activeRow
          ? [activeRow.id]
          : [];
    if (targetIds.length === 0) return;

    const res = await batchApproveDaybookVouchers(companyId, targetIds, {
      ...options,
      fyKey,
    });
    if (res.approvedCount > 0) {
      selectedIds.clear();
      await refresh();
      table.focus();
    }
  };

  const toggleRowSelection = (rowId: string): void => {
    if (selectedIds.has(rowId)) {
      selectedIds.delete(rowId);
    } else {
      selectedIds.add(rowId);
    }
    syncBatchBar();
    table.refresh();
  };

  // DOM listeners
  const onQuickSearchInput = () => {
    filter = { ...filter, query: quickSearchEl.value };
    applyFilterAndRender(true);
  };
  quickSearchEl.addEventListener('input', onQuickSearchInput);

  const onMainClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const checkEl = target.closest<HTMLElement>('[data-db-toggle-select]');
    if (checkEl?.dataset.dbToggleSelect) {
      e.stopPropagation();
      toggleRowSelection(checkEl.dataset.dbToggleSelect);
      return;
    }

    const btn = target.closest<HTMLElement>('[data-db-btn]');
    if (btn?.dataset.dbBtn) {
      const action = btn.dataset.dbBtn;
      if (action === 'filter') openFilterDrawer('search');
      else if (action === 'export') exportCurrentCsv(false);
      else if (action === 'new-sales') void openFreshVoucher('F8_SALES');
      else if (action === 'reset-filters') resetFilters();
      return;
    }

    const batchBtn = target.closest<HTMLElement>('[data-db-batch]');
    if (batchBtn?.dataset.dbBatch) {
      const action = batchBtn.dataset.dbBatch;
      if (action === 'verify') void handleBatchVerify();
      else if (action === 'approve') void handleBatchApprove();
      else if (action === 'csv') exportCurrentCsv(true);
      else if (action === 'clear') {
        selectedIds.clear();
        syncBatchBar();
        table.refresh();
      }
      return;
    }

    if (target.closest('[data-db-close-filter="1"]')) {
      closeFilterDrawer();
      return;
    }
    if (target.closest('[data-db-reset-filter="1"]')) {
      resetFilters();
      return;
    }
    if (target.closest('[data-db-apply-filter="1"]')) {
      closeFilterDrawer();
    }
  };
  mainEl.addEventListener('click', onMainClick);

  const onFilterHostChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement | null;
    const field = el?.dataset.dbFilterInput;
    if (!field || !el) return;

    if (field === 'fromDate' || field === 'toDate') {
      const rawVal = el.value.trim();
      const parsed = rawVal ? parseSmartDate(rawVal, todayIso) : '';
      const finalDate = parsed || rawVal;
      el.value = finalDate;
      filter = { ...filter, [field]: finalDate };
    } else if (field === 'query') {
      filter = { ...filter, query: el.value };
      quickSearchEl.value = el.value;
    } else {
      filter = { ...filter, [field]: el.value } as AnkeDaybookFilterCriteria;
    }
    applyFilterAndRender(true);
  };
  const onFilterHostClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-db-close-filter="1"]')) {
      closeFilterDrawer();
      return;
    }
    if (target.closest('[data-db-reset-filter="1"]')) {
      resetFilters();
      return;
    }
    if (target.closest('[data-db-apply-filter="1"]')) {
      closeFilterDrawer();
    }
  };
  filterHost.addEventListener('click', onFilterHostClick);
  filterHost.addEventListener('change', onFilterHostChange);
  filterHost.addEventListener('input', (e: Event) => {
    const el = e.target as HTMLInputElement | null;
    if (el?.dataset.dbFilterInput === 'query') {
      filter = { ...filter, query: el.value };
      quickSearchEl.value = el.value;
      applyFilterAndRender(true);
    }
  });

  // Universal Keyboard Engine + Register-Specific Hotkeys
  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onDateShortcut: () => openFilterDrawer('date'),
    onFilter: () => {
      if (isFilterDrawerOpen) closeFilterDrawer();
      else openFilterDrawer('search');
    },
    onDuplicate: () => {
      const active = table.getActiveItem();
      if (active) void handleDuplicateRow(active);
    },
    onAlter: () => {
      const active = table.getActiveItem();
      if (active) void handleAlterRow(active);
    },
    onPrint: () => triggerPrint(),
    onEscape: () => {
      if (isFilterDrawerOpen) {
        closeFilterDrawer();
      } else if (selectedIds.size > 0) {
        selectedIds.clear();
        syncBatchBar();
        table.refresh();
      } else {
        options.onClose?.();
      }
    },
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    const target = e.target as HTMLElement | null;
    const isTypingInInput = Boolean(
      target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
    );

    // Ctrl+F -> Toggle Left-Overlay Filter Drawer (Rule 60 & Rule 100)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      if (isFilterDrawerOpen) closeFilterDrawer();
      else openFilterDrawer('search');
      return;
    }

    // Alt+E -> Sanitized CSV Export (Rules 15 & 91)
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      e.stopPropagation();
      exportCurrentCsv(selectedIds.size > 0);
      return;
    }

    // Alt+2 -> Duplicate Highlighted Voucher (Rule 21)
    if (e.altKey && !e.ctrlKey && e.key === '2') {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      void handleDuplicateRow(active);
      return;
    }

    // Alt+X -> Cancel Voucher (Retain Number — Rule 28)
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'x') {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      handleCancelRow(active);
      return;
    }

    // Alt+D -> Guarded Delete Voucher (Rules 11, 28, 32, 62)
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'd') {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      handleDeleteRow(active);
      return;
    }

    if (isTypingInInput) {
      if (isFilterDrawerOpen && e.key === 'Enter') {
        e.preventDefault();
        closeFilterDrawer();
      }
      return;
    }

    // Space -> Toggle multi-row selection on highlighted row
    if (e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      toggleRowSelection(active.id);
      return;
    }

    // R -> One-key Regularize PDC / Optional / Memorandum voucher (Rule 33)
    if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      void handleRegularizeRow(active);
      return;
    }

    // V -> Quick/Bulk Verified audit tag (Rule 87)
    if (e.key.toLowerCase() === 'v' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      void handleBatchVerify();
      return;
    }

    // F4..F9 / Alt+F5 / Alt+F6 quick voucher creation from Daybook
    if (e.altKey && e.key === 'F6') {
      e.preventDefault();
      void openFreshVoucher('CREDIT_NOTE');
    } else if (e.altKey && e.key === 'F5') {
      e.preventDefault();
      void openFreshVoucher('DEBIT_NOTE');
    } else if (!e.altKey && !e.ctrlKey) {
      const fMap: Record<string, AnkeVoucherTypeCode> = {
        F4: 'F4_CONTRA',
        F5: 'F5_PAYMENT',
        F6: 'F6_RECEIPT',
        F7: 'F7_JOURNAL',
        F8: 'F8_SALES',
        F9: 'F9_PURCHASE',
      };
      const targetType = fMap[e.key];
      if (targetType) {
        e.preventDefault();
        void openFreshVoucher(targetType);
      }
    }
  };
  rootEl.addEventListener('keydown', onKeyDown);

  renderFilterDrawerDom();
  await refresh();

  // Deterministic first-control focus (Rule 16)
  if (filteredRows.length > 0) {
    table.focus();
  } else {
    quickSearchEl.focus();
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    quickSearchEl.removeEventListener('input', onQuickSearchInput);
    mainEl.removeEventListener('click', onMainClick);
    filterHost.removeEventListener('click', onFilterHostClick);
    filterHost.removeEventListener('change', onFilterHostChange);
    if (railDrawerSlot && filterHost.parentElement === railDrawerSlot) {
      filterHost.remove();
    }
    syncAnkeMagicRailDrawerState();
    clearAnkeMagicRailReportActions();
    rootEl.removeEventListener('keydown', onKeyDown);
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  }

  return {
    shell,
    keyboard,
    table,
    refresh,
    getRows: () => allRows,
    getFilteredRows: () => filteredRows,
    getSelectedIds: () => Array.from(selectedIds),
    setFilter: (patch) => {
      filter = { ...filter, ...patch };
      quickSearchEl.value = filter.query;
      renderFilterDrawerDom();
      applyFilterAndRender(true);
    },
    openFilterDrawer,
    closeFilterDrawer,
    exportCsv: () => exportCurrentCsv(selectedIds.size > 0),
    destroy,
  };
}
