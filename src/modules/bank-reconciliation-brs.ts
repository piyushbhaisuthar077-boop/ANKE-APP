/**
 * ============================================================================
 * ANKE CLOUD OS — BANK RECONCILIATION STATEMENT (BRS) & AUTO STATEMENT MATCHING
 * ============================================================================
 * Domain 7 (Part 2): Isolated Banking & Reconciliation Module
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + Full-Width Canvas + Left-Overlay
 *                   Bank Account Selector Drawer (zero permanent right dock)
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold focus ring)
 *  - Rule 3       : Universal 4-way keyboard engine (↑/↓, ←/→, natural Backspace,
 *                   Enter, Ctrl+A, F2, Alt+F2, Alt+C, Esc)
 *  - Rule 4       : All Quick Vouchers post through centralized Double-Entry engine
 *  - Rule 15 & 91 : Printable BRS (`Ctrl+P`), CSV Export (`Alt+E`), strict XSS &
 *                   CSV formula-injection sanitization (`=`, `+`, `-`, `@`)
 *  - Rule 18 & 19 : Virtual-scrolled BRS register + instant fuzzy bank lookup
 *  - Rule 22 & 23 : Inline `Bank Date` shorthand (`5`, `5-12`, `+`, `-`)
 *  - Rule 26      : Non-blocking 2-second Toast confirmations (zero browser alerts)
 *  - Rule 29 & 39 : Exact 0.01 paisa BRS computation:
 *                   1. Balance as per Company Books
 *                   2. Amounts not reflected in Bank (Add Issued / Less Deposited)
 *                   3. Balance as per Bank
 *  - Rule 32      : `validateVoucherDateLock` enforcement on Quick Voucher posting
 *  - Rule 56      : Instrument/Cheque/UTR matching & statement reconciliation
 *  - Rule 62 & 67 : AES-256 encrypted `vouchers_YYYY_YY.anke` + tamper-proof
 *                   `edit_log.anke` audit trail
 *
 * 100% Original Anke Cloud OS Naming. Zero external brand references.
 * ============================================================================
 */

import {
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeAccountingEngine,
  AnkeEntrySide,
  AnkePostingEntry,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  getActiveFinancialYearBounds,
  roundToPaise,
  sanitizeCsvCell,
  sanitizeTextInput,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeMagicRailAction,
  AnkeShellHandles,
  AnkeSidebarSection,
  attachUniversalAnkeKeyboard,
  clearAnkeMagicRailReportActions,
  escapeAnkeHtml,
  parseSmartDate,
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
import { AnkeAccountGroup } from './chart-of-accounts';
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeLedgerMasterRecord,
  loadAllLedgers,
  openInlineAltCLedgerModal,
  resolveLedgerGroupAncestry,
  saveLedgerMaster,
} from './ledger-master';
import {
  AnkeAccountingVoucherDraft,
  AnkePaymentInstrumentType,
  AnkePersistedAccountingVoucher,
  createEmptyAccountingVoucherLine,
  createInitialAccountingVoucherDraft,
  isBankLedger,
  saveAccountingVoucher,
} from './accounting-vouchers';
import {
  AnkeUserRole,
  getActiveCompanyRole,
  getLocalTodayIso,
  normalizeIsoDateStrict,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import {
  appendTamperProofEditLog,
  isRecordFinalizedForReports,
} from './governance-maker-checker-and-editlog';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';

// ============================================================================
// 1. Types & Constants
// ============================================================================

export type AnkeBrsReconciledSource =
  | ''
  | 'MANUAL'
  | 'AUTO_STATEMENT'
  | 'QUICK_VOUCHER';

export interface AnkeBankReconciliationStamp {
  bankDate: string;
  reconciledAt: string;
  reconciledBy: string;
  source: Exclude<AnkeBrsReconciledSource, ''>;
  statementRef?: string;
}

export interface AnkeBrsEntryRow {
  rowKey: string;
  voucherId: string;
  entryIndex: number;
  voucherNo: string;
  voucherType: string;
  voucherDate: string;
  particulars: string;
  narration: string;
  transactionType: AnkePaymentInstrumentType | 'Transfer';
  instrumentNo: string;
  instrumentDate: string;
  /** Deposit into Bank in Company Books (Dr to Bank Account). */
  debitAmount: number;
  /** Withdrawal / Payment from Bank in Company Books (Cr to Bank Account). */
  creditAmount: number;
  /** Bank statement clearing date (`YYYY-MM-DD`), or `''` if unreconciled. */
  bankDate: string;
  /** True when `bankDate` is populated and `<=` active BRS cut-off date. */
  isReconciledAsOfCutoff: boolean;
  reconciledSource: AnkeBrsReconciledSource;
  statementRef: string;
}

export interface AnkeBrsSignedBalance {
  /** Always non-negative, rounded to exact 0.01 paisa. */
  amount: number;
  /** `Dr` when positive/zero (favorable Bank asset), `Cr` when negative (Bank OD). */
  side: AnkeEntrySide;
  /** Signed book balance (`+` = Dr, `-` = Cr). */
  signedAmount: number;
}

export interface AnkeBrsSummary {
  bankLedgerId: string;
  bankLedgerName: string;
  asOfDate: string;
  openingBalance: AnkeBrsSignedBalance;
  periodDebitTotal: number;
  periodCreditTotal: number;
  /** 1. Balance as per Company Books (`opening + sum(Dr - Cr) up to asOfDate`). */
  balanceAsPerCompanyBooks: AnkeBrsSignedBalance;
  /**
   * 2. Amounts not reflected in Bank (as of `asOfDate`):
   * - `addChequesIssuedNotCleared`: Book Cr (payments/cheques issued) not yet debited by Bank → ADD to Company Books.
   * - `lessChequesDepositedNotCleared`: Book Dr (receipts/cheques deposited) not yet credited by Bank → LESS from Company Books.
   */
  amountsNotReflectedInBank: {
    addChequesIssuedNotCleared: number;
    lessChequesDepositedNotCleared: number;
    netAdjustmentSigned: number;
    unreconciledCount: number;
    reconciledCount: number;
  };
  /** 3. Balance as per Bank (`Company Books + Add Issued - Less Deposited`). */
  balanceAsPerBank: AnkeBrsSignedBalance;
}

export interface AnkeBrsVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  fyKey?: string;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  silentToast?: boolean;
}

export interface AnkeBrsBankDateUpdateItem {
  voucherId: string;
  bankDate: string;
  source?: Exclude<AnkeBrsReconciledSource, ''>;
  statementRef?: string;
}

export interface SaveBrsBankDatesResult {
  success: boolean;
  updatedCount: number;
  clearedCount: number;
  reconciledCount: number;
  errors: string[];
  updatedVoucherIds: string[];
}

export interface AnkeBrsDataset {
  companyId: string;
  fyKey: string;
  fromDate: string;
  toDate: string;
  bankLedgers: AnkeLedgerMasterRecord[];
  allLedgers: AnkeLedgerMasterRecord[];
  groups: AnkeAccountGroup[];
  activeBankLedger: AnkeLedgerMasterRecord | null;
  allRows: AnkeBrsEntryRow[];
  periodRows: AnkeBrsEntryRow[];
  summary: AnkeBrsSummary | null;
  rawVouchers: AnkeVoucherRecord[];
}

export interface AnkeBankStatementRow {
  rowId: string;
  lineNumber: number;
  txnDate: string;
  rawDate: string;
  narration: string;
  chequeOrUtrNo: string;
  /** Withdrawal from Bank (Bank Dr = Book Cr / Payment). */
  withdrawalAmount: number;
  /** Deposit into Bank (Bank Cr = Book Dr / Receipt). */
  depositAmount: number;
  runningBalance: number | null;
  wasSanitized: boolean;
  sanitizationNotes: string[];
}

export interface AnkeBankStatementParseResult {
  rows: AnkeBankStatementRow[];
  delimiter: ',' | '\t' | ';';
  detectedHeader: boolean;
  sanitizedCellCount: number;
  skippedLineCount: number;
  warnings: string[];
}

export type AnkeBankStatementMatchStatus =
  | 'MATCHED_EXACT_INSTRUMENT_DATE'
  | 'MATCHED_INSTRUMENT'
  | 'MATCHED_AMOUNT_DATE'
  | 'UNMATCHED';

export interface AnkeBankStatementMatchRow {
  statementRow: AnkeBankStatementRow;
  status: AnkeBankStatementMatchStatus;
  matchedBookRow: AnkeBrsEntryRow | null;
  matchScore: number;
  daysDifference: number | null;
  matchReason: string;
  suggestedBankDate: string;
  /** User toggle to include this match when applying bulk Bank Dates. */
  confirmed: boolean;
  /** Populated once a Quick Voucher is created for an unmatched statement line. */
  quickVoucherId?: string;
  quickVoucherNo?: string;
}

export interface AnkeBankStatementAutoMatchSummary {
  totalStatementRows: number;
  matchedCount: number;
  exactInstrumentCount: number;
  amountDateCount: number;
  unmatchedCount: number;
  matchedAmountTotal: number;
  unmatchedWithdrawalTotal: number;
  unmatchedDepositTotal: number;
}

export interface AnkeBankStatementAutoMatchResult {
  matches: AnkeBankStatementMatchRow[];
  summary: AnkeBankStatementAutoMatchSummary;
}

export interface AutoMatchBankStatementOptions {
  /** Default `3` days (`±3 days` per BRS specification). */
  dateWindowDays?: number;
  /** Cheque/instrument clearing tolerance window (default `90` days for Indian cheques). */
  instrumentMaxDays?: number;
  /** Allow bank clearing date to precede voucher date when matching by amount+window (default `true` for ±3 days). */
  allowEarlierBankDateInWindow?: boolean;
}

export interface AnkeQuickVoucherSuggestion {
  voucherType: 'F5_PAYMENT' | 'F6_RECEIPT';
  amount: number;
  suggestedLedgerId: string;
  suggestedLedgerName: string;
  suggestedGroupId: string;
  autoCreateIfMissing: boolean;
  paymentMode: AnkePaymentInstrumentType;
  reasonLabel: string;
}

export interface CreateQuickVoucherFromStatementOptions extends AnkeBrsVaultOptions {
  /** Override counter ledger ID (e.g., user picked a specific expense/income ledger). */
  counterLedgerId?: string;
  /** Override counter ledger name to auto-create if `counterLedgerId` is omitted. */
  counterLedgerName?: string;
  /** Group ID when auto-creating a missing counter ledger (defaults to Indirect Expenses / Incomes). */
  counterGroupId?: string;
  /** Optional custom narration override. */
  narration?: string;
  /** Optional voucher type override (`F5_PAYMENT` or `F6_RECEIPT`). */
  voucherTypeOverride?: 'F5_PAYMENT' | 'F6_RECEIPT';
}

export interface CreateQuickVoucherFromStatementResult {
  success: boolean;
  voucher?: AnkePersistedAccountingVoucher;
  bankDate?: string;
  counterLedger?: AnkeLedgerMasterRecord;
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface OpenBankReconciliationOptions extends AnkeBrsVaultOptions {
  companyId?: string;
  companyName?: string;
  initialBankLedgerId?: string;
  fromDate?: string;
  toDate?: string;
  showReconciled?: boolean;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onEscape?: () => void;
}

export interface AnkeBrsScreenHandle {
  refresh: () => Promise<void>;
  selectBankLedger: (bankLedgerId: string) => Promise<void>;
  setShowReconciled: (show: boolean) => void;
  setPeriod: (fromDate: string, toDate: string) => Promise<void>;
  getSummary: () => AnkeBrsSummary | null;
  getVisibleRows: () => AnkeBrsEntryRow[];
  setPendingBankDate: (voucherId: string, rawDateInput: string) => { valid: boolean; isoDate: string; error?: string };
  savePendingChanges: () => Promise<SaveBrsBankDatesResult>;
  openStatementImport: () => void;
  destroy: () => void;
}

export interface OpenBankStatementImportOptions extends AnkeBrsVaultOptions {
  companyId: string;
  companyName?: string;
  bankLedger: AnkeLedgerMasterRecord;
  bookRows: readonly AnkeBrsEntryRow[];
  allLedgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  initialStatementText?: string;
  onApplied?: () => void | Promise<void>;
  onClose?: () => void;
}

export interface AnkeBankStatementImportDrawerHandle {
  parseAndMatch: (rawText: string) => AnkeBankStatementAutoMatchResult;
  getMatchResult: () => AnkeBankStatementAutoMatchResult | null;
  applyConfirmed: () => Promise<SaveBrsBankDatesResult>;
  createQuickVoucherForRow: (
    rowIndex: number,
    overrides?: CreateQuickVoucherFromStatementOptions
  ) => Promise<CreateQuickVoucherFromStatementResult>;
  destroy: () => void;
}

const DEFAULT_BRS_DATE_WINDOW_DAYS = 3;
const DEFAULT_INSTRUMENT_CLEARING_WINDOW_DAYS = 90;

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

// ============================================================================
// 2. Formatting & Date Utilities
// ============================================================================

function formatInrAmount(value: number): string {
  const safe = Number.isFinite(value) ? roundToPaise(Math.abs(value)) : 0;
  return `₹ ${safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBalanceWithSide(bal: AnkeBrsSignedBalance): string {
  return `${formatInrAmount(bal.amount)} ${bal.side}`;
}

function formatDisplayDate(isoDate: string): string {
  const clean = normalizeIsoDateStrict(isoDate);
  if (!clean) return isoDate || '—';
  const [y, m, d] = clean.split('-');
  return `${d}-${m}-${y}`;
}

function normalizeNameKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeInstrumentToken(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function stripLeadingZerosToken(token: string): string {
  const stripped = token.replace(/^0+/, '');
  return stripped || token;
}

function computeCalendarDaysDiff(isoA: string, isoB: string): number | null {
  const cleanA = normalizeIsoDateStrict(isoA);
  const cleanB = normalizeIsoDateStrict(isoB);
  if (!cleanA || !cleanB) return null;
  const [ya, ma, da] = cleanA.split('-').map(Number);
  const [yb, mb, db] = cleanB.split('-').map(Number);
  const utcA = Date.UTC(ya, ma - 1, da);
  const utcB = Date.UTC(yb, mb - 1, db);
  return Math.round((utcA - utcB) / 86_400_000);
}

function toSignedBalance(signedValue: number): AnkeBrsSignedBalance {
  const rounded = roundToPaise(signedValue);
  if (rounded < 0) {
    return { amount: roundToPaise(Math.abs(rounded)), side: 'Cr', signedAmount: rounded };
  }
  return { amount: rounded, side: 'Dr', signedAmount: rounded };
}

function parseIndianCurrencyNumber(raw: string): number {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === '-' || trimmed === '--') return 0;
  const isParenNegative = trimmed.startsWith('(') && trimmed.endsWith(')');
  const cleaned = trimmed
    .replace(/[₹$,\s()]/g, '')
    .replace(/(dr|cr)$/i, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  const signed = isParenNegative ? -Math.abs(num) : num;
  return roundToPaise(Math.abs(signed));
}

function parseSignedCurrencyOrNull(raw: string): number | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === '-' || trimmed === '--') return null;
  const isCr = /cr$/i.test(trimmed);
  const isParenNeg = trimmed.startsWith('(') && trimmed.endsWith(')');
  const cleaned = trimmed
    .replace(/[₹$,\s()]/g, '')
    .replace(/(dr|cr)$/i, '')
    .trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  if (isParenNeg) return roundToPaise(-Math.abs(num));
  if (isCr) return roundToPaise(Math.abs(num));
  return roundToPaise(num);
}

// ============================================================================
// 3. Bank Account Filtering & BRS Extraction Engine
// ============================================================================

/**
 * Returns all ledgers belonging to `Bank Accounts` (`GRP_BANK_ACCOUNTS`) or
 * `Bank OD A/c` (`GRP_BANK_OD_AC`) including any nested custom sub-groups.
 */
export function getEligibleBankLedgers(
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): AnkeLedgerMasterRecord[] {
  return ledgers
    .filter((ledger) => {
      if (!ledger || ledger.isActive === false) return false;
      if (isBankLedger(ledger, groups)) return true;
      const grp = groups.find(
        (g) =>
          g.id === ledger.groupId ||
          normalizeNameKey(g.name) === normalizeNameKey(ledger.group || ledger.parent)
      );
      if (!grp) return false;
      const chain = resolveLedgerGroupAncestry(grp, groups);
      return chain.some(
        (g) =>
          g.id === 'GRP_BANK_ACCOUNTS' ||
          g.id === 'GRP_BANK_OD_AC' ||
          normalizeNameKey(g.name) === 'bank accounts' ||
          normalizeNameKey(g.name) === 'bank od a/c'
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function isVoucherEligibleForBrs(voucher: AnkeVoucherRecord): boolean {
  if (!voucher) return false;
  const raw = voucher as Record<string, unknown>;
  if (!isRecordFinalizedForReports(raw)) return false;

  const status = String(raw.status || 'active').toLowerCase();
  if (
    status === 'cancelled' ||
    status === 'deleted' ||
    status === 'optional' ||
    status === 'memorandum'
  ) {
    return false;
  }

  const tag = String(raw.voucherStatusTag || 'REGULAR').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') return false;
  if (raw.isPostDated === true) return false;

  const impactMode = String(raw.impactMode || '').toUpperCase();
  if (
    impactMode === 'NON_ACCOUNTING' ||
    impactMode === 'ORDER_RESERVATION_ONLY' ||
    impactMode === 'CHALLAN_STOCK_ONLY'
  ) {
    return false;
  }

  if (raw.affectsAccounts === false) return false;
  return true;
}

function readBankStampForLedger(
  voucher: AnkeVoucherRecord,
  bankLedgerId: string
): AnkeBankReconciliationStamp | null {
  const raw = voucher as Record<string, unknown>;
  const map = raw.bankReconciliation as Record<string, AnkeBankReconciliationStamp> | undefined;
  if (map && typeof map === 'object' && map[bankLedgerId]?.bankDate) {
    const stamp = map[bankLedgerId];
    const cleanDate = normalizeIsoDateStrict(stamp.bankDate);
    if (cleanDate) {
      return {
        bankDate: cleanDate,
        reconciledAt: String(stamp.reconciledAt || ''),
        reconciledBy: String(stamp.reconciledBy || ''),
        source:
          stamp.source === 'AUTO_STATEMENT' || stamp.source === 'QUICK_VOUCHER'
            ? stamp.source
            : 'MANUAL',
        statementRef: stamp.statementRef ? String(stamp.statementRef) : undefined,
      };
    }
  }

  const topBankDate = normalizeIsoDateStrict(raw.bankDate);
  if (topBankDate) {
    return {
      bankDate: topBankDate,
      reconciledAt: String(raw.updatedAt || ''),
      reconciledBy: String(raw.reconciledBy || ''),
      source:
        raw.reconciledSource === 'AUTO_STATEMENT' || raw.reconciledSource === 'QUICK_VOUCHER'
          ? (raw.reconciledSource as 'AUTO_STATEMENT' | 'QUICK_VOUCHER')
          : 'MANUAL',
      statementRef: typeof raw.statementRef === 'string' ? raw.statementRef : undefined,
    };
  }
  return null;
}

function extractVoucherInstrumentMeta(
  voucher: AnkeVoucherRecord,
  bankLedgerId: string
): {
  transactionType: AnkePaymentInstrumentType | 'Transfer';
  instrumentNo: string;
  instrumentDate: string;
} {
  const raw = voucher as Record<string, unknown>;
  const lines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];

  let transactionType: AnkePaymentInstrumentType | 'Transfer' = 'Transfer';
  let instrumentNo = '';
  let instrumentDate = '';

  const rawType = String(raw.instrumentType || raw.paymentMode || '').trim();
  if (
    rawType === 'Cash' ||
    rawType === 'Cheque' ||
    rawType === 'NEFT' ||
    rawType === 'RTGS' ||
    rawType === 'UPI'
  ) {
    transactionType = rawType;
  }
  if (typeof raw.instrumentNo === 'string' && raw.instrumentNo.trim()) {
    instrumentNo = raw.instrumentNo.trim();
  } else if (typeof raw.chequeNo === 'string' && raw.chequeNo.trim()) {
    instrumentNo = raw.chequeNo.trim();
  } else if (typeof raw.utrNo === 'string' && raw.utrNo.trim()) {
    instrumentNo = raw.utrNo.trim();
  }
  if (typeof raw.instrumentDate === 'string' && raw.instrumentDate.trim()) {
    instrumentDate = normalizeIsoDateStrict(raw.instrumentDate) || '';
  }

  // Also check single-entry lines (F5 Payment / F6 Receipt carry instrumentNo on lines)
  for (const ln of lines) {
    const lnNo = String(ln.instrumentNo || ln.chequeNo || ln.utrNo || '').trim();
    const lnMode = String(ln.paymentMode || ln.instrumentType || '').trim();
    const lnDate = normalizeIsoDateStrict(ln.instrumentDate) || '';
    if (!instrumentNo && lnNo) instrumentNo = lnNo;
    if (
      transactionType === 'Transfer' &&
      (lnMode === 'Cash' ||
        lnMode === 'Cheque' ||
        lnMode === 'NEFT' ||
        lnMode === 'RTGS' ||
        lnMode === 'UPI')
    ) {
      transactionType = lnMode;
    }
    if (!instrumentDate && lnDate) instrumentDate = lnDate;
    if (String(ln.ledgerId || '') === bankLedgerId && lnNo) {
      instrumentNo = lnNo;
    }
  }

  return {
    transactionType,
    instrumentNo,
    instrumentDate: instrumentDate || normalizeIsoDateStrict(voucher.date) || '',
  };
}

function buildVoucherParticularsLabel(
  voucher: AnkeVoucherRecord,
  bankLedgerId: string,
  ledgerMap: Map<string, AnkeLedgerMasterRecord>
): string {
  const entries = Array.isArray(voucher.entries) ? voucher.entries : [];
  const oppositeNames: string[] = [];
  for (const e of entries) {
    if (e.ledgerId === bankLedgerId) continue;
    const resolved =
      e.ledgerName || (e.ledgerId ? ledgerMap.get(e.ledgerId)?.name : undefined) || e.ledgerId || 'Counter Account';
    if (!oppositeNames.includes(resolved)) {
      oppositeNames.push(resolved);
    }
  }
  if (oppositeNames.length > 0) {
    return oppositeNames.length <= 2
      ? oppositeNames.join(', ')
      : `${oppositeNames[0]} (+${oppositeNames.length - 1} more)`;
  }
  return String((voucher as Record<string, unknown>).partyLedgerName || voucher.narration || 'Bank Entry');
}

function formatVoucherTypeLabel(rawType: unknown): string {
  const upper = String(rawType || '').toUpperCase();
  if (upper === 'F5_PAYMENT' || upper === 'PAYMENT') return 'Payment';
  if (upper === 'F6_RECEIPT' || upper === 'RECEIPT') return 'Receipt';
  if (upper === 'F4_CONTRA' || upper === 'CONTRA') return 'Contra';
  if (upper === 'F7_JOURNAL' || upper === 'JOURNAL') return 'Journal';
  if (upper === 'F8_SALES' || upper === 'SALES') return 'Sales';
  if (upper === 'F9_PURCHASE' || upper === 'PURCHASE') return 'Purchase';
  return String(rawType || 'Voucher');
}

/**
 * Extracts all finalized bank transactions for the selected bank ledger and
 * annotates each with its persisted `Bank Date` and reconciliation state as of `toDateIso`.
 */
export function extractBankReconciliationRows(
  bankLedger: AnkeLedgerMasterRecord,
  vouchers: readonly AnkeVoucherRecord[],
  ledgerMap: Map<string, AnkeLedgerMasterRecord>,
  toDateIso: string
): AnkeBrsEntryRow[] {
  const cutoff = normalizeIsoDateStrict(toDateIso) || getLocalTodayIso();
  const rows: AnkeBrsEntryRow[] = [];

  for (const voucher of vouchers) {
    if (!isVoucherEligibleForBrs(voucher)) continue;
    const entries: AnkePostingEntry[] = Array.isArray(voucher.entries) ? voucher.entries : [];
    const matchingIndices: number[] = [];
    let netBankDr = 0;
    let netBankCr = 0;

    entries.forEach((entry, idx) => {
      if (entry.ledgerId === bankLedger.id) {
        matchingIndices.push(idx);
        const amt = roundToPaise(Math.abs(Number(entry.amount) || 0));
        if (entry.side === 'Dr') {
          netBankDr = roundToPaise(netBankDr + amt);
        } else {
          netBankCr = roundToPaise(netBankCr + amt);
        }
      }
    });

    if (matchingIndices.length === 0) continue;
    const voucherDate = normalizeIsoDateStrict(voucher.date) || '';
    if (!voucherDate) continue;

    const stamp = readBankStampForLedger(voucher, bankLedger.id);
    const bankDate = stamp?.bankDate || '';
    const isReconciledAsOfCutoff = Boolean(bankDate && bankDate <= cutoff);
    const meta = extractVoucherInstrumentMeta(voucher, bankLedger.id);
    const particulars = buildVoucherParticularsLabel(voucher, bankLedger.id, ledgerMap);
    const raw = voucher as Record<string, unknown>;

    rows.push({
      rowKey: `${voucher.id}:${matchingIndices[0]}`,
      voucherId: voucher.id,
      entryIndex: matchingIndices[0],
      voucherNo: String(voucher.voucherNo || voucher.id),
      voucherType: formatVoucherTypeLabel(raw.voucherType || voucher.type),
      voucherDate,
      particulars,
      narration: String(voucher.narration || ''),
      transactionType: meta.transactionType,
      instrumentNo: meta.instrumentNo,
      instrumentDate: meta.instrumentDate,
      debitAmount: netBankDr,
      creditAmount: netBankCr,
      bankDate,
      isReconciledAsOfCutoff,
      reconciledSource: stamp?.source || '',
      statementRef: stamp?.statementRef || '',
    });
  }

  rows.sort((a, b) => {
    const cmpDate = a.voucherDate.localeCompare(b.voucherDate);
    if (cmpDate !== 0) return cmpDate;
    return a.voucherNo.localeCompare(b.voucherNo);
  });

  return rows;
}

/**
 * Computes the exact 3-part Bank Reconciliation Statement summary to 0.01 precision (Rules 29 & 39):
 *  1. `Balance as per Company Books`
 *  2. `Amounts not reflected in Bank` (Add Issued/Paid not cleared vs Less Deposited not cleared)
 *  3. `Balance as per Bank`
 */
export function computeBankReconciliationSummary(
  bankLedger: AnkeLedgerMasterRecord,
  allBankRows: readonly AnkeBrsEntryRow[],
  toDateIso: string,
  fromDateIso?: string
): AnkeBrsSummary {
  const cutoff = normalizeIsoDateStrict(toDateIso) || getLocalTodayIso();
  const periodFrom = normalizeIsoDateStrict(fromDateIso) || '';

  const openAmt = roundToPaise(Math.abs(Number(bankLedger.openingBalance) || 0));
  const openSide: AnkeEntrySide = bankLedger.openingType === 'Cr' ? 'Cr' : 'Dr';
  const openSigned = openSide === 'Dr' ? openAmt : -openAmt;

  let totalBookDrUpToCutoff = 0;
  let totalBookCrUpToCutoff = 0;
  let periodDebitTotal = 0;
  let periodCreditTotal = 0;
  let addChequesIssuedNotCleared = 0;
  let lessChequesDepositedNotCleared = 0;
  let unreconciledCount = 0;
  let reconciledCount = 0;

  for (const row of allBankRows) {
    if (row.voucherDate > cutoff) continue;

    totalBookDrUpToCutoff = roundToPaise(totalBookDrUpToCutoff + row.debitAmount);
    totalBookCrUpToCutoff = roundToPaise(totalBookCrUpToCutoff + row.creditAmount);

    if (!periodFrom || row.voucherDate >= periodFrom) {
      periodDebitTotal = roundToPaise(periodDebitTotal + row.debitAmount);
      periodCreditTotal = roundToPaise(periodCreditTotal + row.creditAmount);
    }

    const clearedByCutoff = Boolean(row.bankDate && row.bankDate <= cutoff);
    if (clearedByCutoff) {
      reconciledCount += 1;
    } else {
      unreconciledCount += 1;
      // Book Credit (Payment/Cheque Issued) not yet debited by Bank -> ADD to Company Books
      addChequesIssuedNotCleared = roundToPaise(addChequesIssuedNotCleared + row.creditAmount);
      // Book Debit (Receipt/Cheque Deposited) not yet credited by Bank -> LESS from Company Books
      lessChequesDepositedNotCleared = roundToPaise(lessChequesDepositedNotCleared + row.debitAmount);
    }
  }

  const companyBooksSigned = roundToPaise(
    openSigned + totalBookDrUpToCutoff - totalBookCrUpToCutoff
  );
  const netAdjustmentSigned = roundToPaise(
    addChequesIssuedNotCleared - lessChequesDepositedNotCleared
  );
  const balanceAsPerBankSigned = roundToPaise(companyBooksSigned + netAdjustmentSigned);

  return {
    bankLedgerId: bankLedger.id,
    bankLedgerName: bankLedger.name,
    asOfDate: cutoff,
    openingBalance: toSignedBalance(openSigned),
    periodDebitTotal,
    periodCreditTotal,
    balanceAsPerCompanyBooks: toSignedBalance(companyBooksSigned),
    amountsNotReflectedInBank: {
      addChequesIssuedNotCleared,
      lessChequesDepositedNotCleared,
      netAdjustmentSigned,
      unreconciledCount,
      reconciledCount,
    },
    balanceAsPerBank: toSignedBalance(balanceAsPerBankSigned),
  };
}

/**
 * Loads all ledgers, eligible Bank/Bank OD accounts, and FY vouchers from encrypted `.anke`
 * vault partitions to construct a complete BRS dataset.
 */
export async function loadBankReconciliationData(
  companyId: string,
  bankLedgerId?: string,
  options: AnkeBrsVaultOptions & { fromDate?: string; toDate?: string } = {}
): Promise<AnkeBrsDataset> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const referenceToday = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const fyInfo = options.fyKey
    ? { fyKey: normalizeFyKey(options.fyKey) }
    : resolveIndianFyFromIsoDate(referenceToday);
  const fyBounds = getActiveFinancialYearBounds(referenceToday);

  const [fyStartYearStr] = fyInfo.fyKey.split('_');
  const fyStartYear = Number(fyStartYearStr) || Number(fyBounds.fyStart.slice(0, 4));
  const defaultFrom = `${fyStartYear}-04-01`;
  const defaultTo = `${fyStartYear + 1}-03-31`;

  const fromDate = normalizeIsoDateStrict(options.fromDate) || defaultFrom;
  const toDate = normalizeIsoDateStrict(options.toDate) || defaultTo;

  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const bankLedgers = getEligibleBankLedgers(ledgers, groups);
  const ledgerMap = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerMap.set(l.id, l);

  const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyInfo.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const rawVouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as AnkeVoucherRecord[])
    : [];

  const activeBankLedger =
    (bankLedgerId ? bankLedgers.find((b) => b.id === bankLedgerId) : null) ||
    bankLedgers[0] ||
    null;

  if (!activeBankLedger) {
    return {
      companyId: safeId,
      fyKey: fyInfo.fyKey,
      fromDate,
      toDate,
      bankLedgers,
      allLedgers: ledgers,
      groups,
      activeBankLedger: null,
      allRows: [],
      periodRows: [],
      summary: null,
      rawVouchers,
    };
  }

  const allRows = extractBankReconciliationRows(activeBankLedger, rawVouchers, ledgerMap, toDate);
  const periodRows = allRows.filter((r) => r.voucherDate >= fromDate && r.voucherDate <= toDate);
  const summary = computeBankReconciliationSummary(activeBankLedger, allRows, toDate, fromDate);

  return {
    companyId: safeId,
    fyKey: fyInfo.fyKey,
    fromDate,
    toDate,
    bankLedgers,
    allLedgers: ledgers,
    groups,
    activeBankLedger,
    allRows,
    periodRows,
    summary,
    rawVouchers,
  };
}

/**
 * Validates and persists one or more `Bank Date` updates onto vouchers inside
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` and logs an immutable
 * audit entry in `edit_log.anke`.
 */
export async function saveBrsBankDateUpdates(
  companyId: string,
  bankLedgerId: string,
  updates: readonly AnkeBrsBankDateUpdateItem[],
  options: AnkeBrsVaultOptions & { allowBankDateBeforeVoucherDate?: boolean } = {}
): Promise<SaveBrsBankDatesResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;
  const referenceToday = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceToday).fyKey);

  if (!updates || updates.length === 0) {
    return {
      success: true,
      updatedCount: 0,
      clearedCount: 0,
      reconciledCount: 0,
      errors: [],
      updatedVoucherIds: [],
    };
  }

  const existingFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchers: AnkeVoucherRecord[] = Array.isArray(existingFile?.vouchers)
    ? (existingFile.vouchers.map((v) => ({ ...(v as AnkeVoucherRecord) })) as AnkeVoucherRecord[])
    : [];
  const voucherIndexById = new Map<string, number>();
  vouchers.forEach((v, idx) => voucherIndexById.set(v.id, idx));

  const errors: string[] = [];
  const updatedVoucherIds: string[] = [];
  let reconciledCount = 0;
  let clearedCount = 0;
  const nowIso = new Date().toISOString();
  const auditChanges: Array<{ voucherNo: string; beforeBankDate: string; afterBankDate: string }> = [];

  for (const upd of updates) {
    const idx = voucherIndexById.get(upd.voucherId);
    if (idx === undefined) {
      errors.push(`Voucher ${upd.voucherId} was not found in FY ${fyKey}.`);
      continue;
    }

    const voucher = vouchers[idx];
    const voucherIso = normalizeIsoDateStrict(voucher.date) || '';
    const rawTrimmed = String(upd.bankDate ?? '').trim();
    let nextIso = '';

    if (rawTrimmed) {
      const parsed = normalizeIsoDateStrict(rawTrimmed);
      if (!parsed) {
        errors.push(`Invalid Bank Date "${rawTrimmed}" for voucher ${voucher.voucherNo || voucher.id}.`);
        continue;
      }
      if (!options.allowBankDateBeforeVoucherDate && voucherIso && parsed < voucherIso) {
        errors.push(
          `Bank Date (${formatDisplayDate(parsed)}) cannot precede Voucher Date (${formatDisplayDate(
            voucherIso
          )}) for ${voucher.voucherNo || voucher.id}.`
        );
        continue;
      }
      nextIso = parsed;
    }

    const rawVoucher = voucher as Record<string, unknown>;
    const existingMap: Record<string, AnkeBankReconciliationStamp> =
      rawVoucher.bankReconciliation && typeof rawVoucher.bankReconciliation === 'object'
        ? { ...(rawVoucher.bankReconciliation as Record<string, AnkeBankReconciliationStamp>) }
        : {};
    const prevBankDate = existingMap[bankLedgerId]?.bankDate || (typeof rawVoucher.bankDate === 'string' ? rawVoucher.bankDate : '');

    if (prevBankDate === nextIso) continue;

    if (nextIso) {
      existingMap[bankLedgerId] = {
        bankDate: nextIso,
        reconciledAt: nowIso,
        reconciledBy: userName,
        source: upd.source ?? 'MANUAL',
        statementRef: upd.statementRef ? sanitizeTextInput(upd.statementRef, 160) : undefined,
      };
      reconciledCount += 1;
    } else {
      delete existingMap[bankLedgerId];
      clearedCount += 1;
    }

    rawVoucher.bankReconciliation = existingMap;
    // Mirror single-bank top-level bankDate convenience property when only 0 or 1 bank entries exist
    const remainingKeys = Object.keys(existingMap);
    if (remainingKeys.length === 1 && remainingKeys[0] === bankLedgerId) {
      rawVoucher.bankDate = nextIso;
      rawVoucher.reconciledSource = upd.source ?? 'MANUAL';
    } else if (remainingKeys.length === 0) {
      rawVoucher.bankDate = '';
      rawVoucher.reconciledSource = '';
    }
    rawVoucher.updatedAt = nowIso;
    vouchers[idx] = voucher;
    updatedVoucherIds.push(voucher.id);
    auditChanges.push({
      voucherNo: String(voucher.voucherNo || voucher.id),
      beforeBankDate: prevBankDate,
      afterBankDate: nextIso,
    });
  }

  if (errors.length > 0 && updatedVoucherIds.length === 0) {
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(errors[0], 'warning', 2000);
    }
    return {
      success: false,
      updatedCount: 0,
      clearedCount: 0,
      reconciledCount: 0,
      errors,
      updatedVoucherIds: [],
    };
  }

  if (updatedVoucherIds.length > 0) {
    const nextFile: AnkeVouchersFile = {
      ...(existingFile || {}),
      schemaVersion: existingFile?.schemaVersion ?? 1,
      companyId: safeId,
      fyKey,
      vouchers,
      billReferences: Array.isArray(existingFile?.billReferences) ? existingFile.billReferences : [],
      updatedAt: nowIso,
    };

    await vault.saveVaultPartition(safeId, 'vouchers', nextFile, {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });

    // Keep centralized accounting engine index synchronized (Rule 92)
    try {
      const { ledgers, groups } = await loadAllLedgers(safeId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      engine.rebuildIndexes({
        ledgers,
        accountGroups: groups,
        vouchers,
      });
    } catch {
      // Non-fatal in isolated vault-only test runs
    }

    await appendTamperProofEditLog(
      safeId,
      {
        action: 'ALTER',
        entityType: 'BANK_RECONCILIATION',
        entityId: `${bankLedgerId}_${fyKey}`,
        userName,
        role,
        note: `BRS updated ${updatedVoucherIds.length} bank entry(ies): ${reconciledCount} reconciled, ${clearedCount} cleared.`,
        beforeSnapshot: {
          bankLedgerId,
          entries: auditChanges.map((c) => ({ voucherNo: c.voucherNo, bankDate: c.beforeBankDate })),
        },
        afterSnapshot: {
          bankLedgerId,
          entries: auditChanges.map((c) => ({ voucherNo: c.voucherNo, bankDate: c.afterBankDate })),
        },
      },
      {
        vault,
        fyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        `BRS saved: ${reconciledCount} reconciled${clearedCount > 0 ? `, ${clearedCount} cleared` : ''}.`,
        'success',
        2000
      );
    }
  }

  return {
    success: errors.length === 0,
    updatedCount: updatedVoucherIds.length,
    clearedCount,
    reconciledCount,
    errors,
    updatedVoucherIds,
  };
}

// ============================================================================
// 4. Bank Statement CSV / Excel Parser & Rule 91 Sanitizer
// ============================================================================

/**
 * Sanitizes a bank statement cell against XSS payloads and spreadsheet formula
 * injection (`=`, `+`, `-`, `@`, `\t`, `\r` — Rule 91).
 */
export function sanitizeBankStatementCell(
  rawValue: unknown,
  columnKind: 'TEXT' | 'NUMERIC' | 'DATE' = 'TEXT'
): { value: string; wasSanitized: boolean; warning?: string } {
  const rawStr = String(rawValue ?? '');
  let cleaned = sanitizeTextInput(rawStr, 360);
  // Strip any residual HTML tag markup to eliminate XSS payloads
  const withoutTags = cleaned.replace(/<[^>]*>/g, '').trim();
  let wasSanitized = withoutTags !== rawStr.trim();
  cleaned = withoutTags;

  if (!cleaned) return { value: '', wasSanitized };

  if (columnKind === 'NUMERIC') {
    const compact = cleaned.replace(/[₹$,\s()]/g, '').replace(/(dr|cr)$/i, '');
    if (/^[=+\-@\t\r]/.test(cleaned) && !/^-?\d+(\.\d+)?$/.test(compact)) {
      cleaned = cleaned.replace(/^[=+\-@\t\r]+/, '').trim();
      wasSanitized = true;
      return {
        value: cleaned,
        wasSanitized,
        warning: 'Neutralized formula-injection prefix in numeric column.',
      };
    }
    return { value: cleaned, wasSanitized };
  }

  if (/^[=+\-@\t\r]/.test(cleaned)) {
    cleaned = cleaned.replace(/^[=+\-@\t\r]+/, '').trim();
    wasSanitized = true;
    return {
      value: cleaned,
      wasSanitized,
      warning: 'Neutralized CSV formula-injection prefix (=, +, -, @).',
    };
  }

  return { value: cleaned, wasSanitized };
}

/**
 * Parses bank statement date strings (`YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`,
 * `DD-MMM-YYYY`, `DD MMM YY`, or Rule 22 smart shorthand) into strict ISO `YYYY-MM-DD`.
 */
export function parseStatementDateToIso(
  rawDate: string,
  referenceIsoDate?: string,
  fyKey?: string
): string | null {
  const trimmed = String(rawDate ?? '').trim();
  if (!trimmed) return null;

  const strict = normalizeIsoDateStrict(trimmed);
  if (strict) return strict;

  // Match DD-MMM-YYYY or DD MMM YYYY or DD-MMM-YY (e.g., 05-Dec-2026 or 5 Dec 26)
  const monMatch = trimmed.match(/^(\d{1,2})[\s\-/\.]([A-Za-z]{3,9})[\s\-/\.](\d{2,4})$/);
  if (monMatch) {
    const day = Number(monMatch[1]);
    const month = MONTH_NAME_MAP[monMatch[2].toLowerCase()];
    let year = Number(monMatch[3]);
    if (year < 100) year += 2000;
    if (month && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return normalizeIsoDateStrict(iso);
    }
  }

  // Match DD/MM/YY or DD-MM-YY
  const dmyShort = trimmed.match(/^(\d{1,2})[\-/](\d{1,2})[\-/](\d{2})$/);
  if (dmyShort) {
    const day = Number(dmyShort[1]);
    const month = Number(dmyShort[2]);
    const year = 2000 + Number(dmyShort[3]);
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return normalizeIsoDateStrict(iso);
  }

  // Fallback to Rule 22 smart date parser
  const smart = parseSmartDate(trimmed, referenceIsoDate || getLocalTodayIso(), fyKey);
  return normalizeIsoDateStrict(smart);
}

function splitDelimitedLine(line: string, delimiter: ',' | '\t' | ';'): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function detectDelimiter(lines: string[]): ',' | '\t' | ';' {
  const sample = lines.slice(0, 5).join('\n');
  const tabCount = (sample.match(/\t/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;
  if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) return '\t';
  if (semiCount > commaCount && semiCount > 0) return ';';
  return ',';
}

interface StatementColumnMapping {
  dateIdx: number;
  narrationIdx: number;
  refIdx: number;
  withdrawalIdx: number;
  depositIdx: number;
  balanceIdx: number;
  detectedHeader: boolean;
}

function detectStatementColumnMapping(cells: string[]): StatementColumnMapping {
  const lowered = cells.map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const findIdx = (patterns: RegExp[]): number =>
    lowered.findIndex((col) => patterns.some((re) => re.test(col)));

  const dateIdx = findIdx([/txndate/, /valuedate/, /trandate/, /^date$/, /postingdate/]);
  const narrationIdx = findIdx([/narration/, /description/, /particulars/, /remarks/, /details/]);
  const refIdx = findIdx([/cheque/, /chq/, /utr/, /refno/, /instrument/, /reference/]);
  const withdrawalIdx = findIdx([/withdrawal/, /debit/, /^dr$/, /debitamt/, /withdraw/]);
  const depositIdx = findIdx([/deposit/, /credit/, /^cr$/, /creditamt/]);
  const balanceIdx = findIdx([/balance/, /closingbal/, /runningbal/]);

  const headerHits = [dateIdx, narrationIdx, withdrawalIdx, depositIdx].filter((i) => i >= 0).length;
  if (headerHits >= 2) {
    return {
      dateIdx: dateIdx >= 0 ? dateIdx : 0,
      narrationIdx: narrationIdx >= 0 ? narrationIdx : 1,
      refIdx: refIdx >= 0 ? refIdx : 2,
      withdrawalIdx: withdrawalIdx >= 0 ? withdrawalIdx : 3,
      depositIdx: depositIdx >= 0 ? depositIdx : 4,
      balanceIdx: balanceIdx >= 0 ? balanceIdx : 5,
      detectedHeader: true,
    };
  }

  return {
    dateIdx: 0,
    narrationIdx: 1,
    refIdx: 2,
    withdrawalIdx: 3,
    depositIdx: 4,
    balanceIdx: 5,
    detectedHeader: false,
  };
}

/**
 * Parses uploaded `.csv` bank statements or pasted tabular Excel rows
 * (`Txn Date, Narration / Ref, Cheque / UTR No., Withdrawal (Dr), Deposit (Cr), Balance`)
 * with strict Rule 91 XSS and CSV formula-injection sanitization.
 */
export function parseBankStatementText(
  rawText: string,
  options: { referenceIsoDate?: string; fyKey?: string } = {}
): AnkeBankStatementParseResult {
  const normalizedLines = String(rawText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((ln) => ln.trim())
    .filter((ln) => ln.length > 0);

  if (normalizedLines.length === 0) {
    return {
      rows: [],
      delimiter: ',',
      detectedHeader: false,
      sanitizedCellCount: 0,
      skippedLineCount: 0,
      warnings: [],
    };
  }

  const delimiter = detectDelimiter(normalizedLines);
  const firstRowCells = splitDelimitedLine(normalizedLines[0], delimiter);
  const mapping = detectStatementColumnMapping(firstRowCells);
  const startIdx = mapping.detectedHeader ? 1 : 0;

  const rows: AnkeBankStatementRow[] = [];
  const warnings: string[] = [];
  let sanitizedCellCount = 0;
  let skippedLineCount = 0;

  for (let i = startIdx; i < normalizedLines.length; i += 1) {
    const cells = splitDelimitedLine(normalizedLines[i], delimiter);
    const rawDateCell = cells[mapping.dateIdx] ?? '';
    const rawNarrCell = cells[mapping.narrationIdx] ?? '';
    const rawRefCell = cells[mapping.refIdx] ?? '';
    const rawWithCell = cells[mapping.withdrawalIdx] ?? '';
    const rawDepCell = cells[mapping.depositIdx] ?? '';
    const rawBalCell = cells[mapping.balanceIdx] ?? '';

    const sDate = sanitizeBankStatementCell(rawDateCell, 'DATE');
    const sNarr = sanitizeBankStatementCell(rawNarrCell, 'TEXT');
    const sRef = sanitizeBankStatementCell(rawRefCell, 'TEXT');
    const sWith = sanitizeBankStatementCell(rawWithCell, 'NUMERIC');
    const sDep = sanitizeBankStatementCell(rawDepCell, 'NUMERIC');
    const sBal = sanitizeBankStatementCell(rawBalCell, 'NUMERIC');

    const notes: string[] = [];
    for (const s of [sDate, sNarr, sRef, sWith, sDep, sBal]) {
      if (s.wasSanitized) {
        sanitizedCellCount += 1;
        if (s.warning && !notes.includes(s.warning)) notes.push(s.warning);
      }
    }

    const isoDate = parseStatementDateToIso(sDate.value, options.referenceIsoDate, options.fyKey);
    const withdrawalAmount = parseIndianCurrencyNumber(sWith.value);
    const depositAmount = parseIndianCurrencyNumber(sDep.value);
    const runningBalance = parseSignedCurrencyOrNull(sBal.value);

    if (!isoDate) {
      skippedLineCount += 1;
      warnings.push(`Line ${i + 1}: Skipped row with unreadable Txn Date "${sDate.value || rawDateCell}".`);
      continue;
    }

    if (withdrawalAmount <= 0 && depositAmount <= 0) {
      skippedLineCount += 1;
      warnings.push(`Line ${i + 1}: Skipped zero-amount row on ${formatDisplayDate(isoDate)}.`);
      continue;
    }

    rows.push({
      rowId: `STMT_${i + 1}_${isoDate}`,
      lineNumber: i + 1,
      txnDate: isoDate,
      rawDate: sDate.value,
      narration: sNarr.value || 'Bank Statement Entry',
      chequeOrUtrNo: sRef.value,
      withdrawalAmount,
      depositAmount,
      runningBalance,
      wasSanitized: notes.length > 0 || [sDate, sNarr, sRef, sWith, sDep, sBal].some((c) => c.wasSanitized),
      sanitizationNotes: notes,
    });
  }

  return {
    rows,
    delimiter,
    detectedHeader: mapping.detectedHeader,
    sanitizedCellCount,
    skippedLineCount,
    warnings,
  };
}

// ============================================================================
// 5. Auto-Matching Engine (Exact 0.01 Amount, Instrument/UTR, ±3 Days Window)
// ============================================================================

function doesInstrumentMatch(stmt: AnkeBankStatementRow, book: AnkeBrsEntryRow): boolean {
  const bookToken = normalizeInstrumentToken(book.instrumentNo);
  if (!bookToken || bookToken.length < 3) return false;
  const bookCore = stripLeadingZerosToken(bookToken);

  const stmtRefToken = normalizeInstrumentToken(stmt.chequeOrUtrNo);
  if (stmtRefToken) {
    const stmtRefCore = stripLeadingZerosToken(stmtRefToken);
    if (
      stmtRefToken === bookToken ||
      stmtRefCore === bookCore ||
      stmtRefToken.includes(bookCore) ||
      bookToken.includes(stmtRefCore)
    ) {
      return true;
    }
  }

  // Also inspect statement narration for embedded UTR / Cheque numbers
  const narrToken = normalizeInstrumentToken(stmt.narration);
  if (narrToken && bookCore.length >= 4 && narrToken.includes(bookCore)) {
    return true;
  }

  return false;
}

/**
 * Auto-matches sanitized bank statement rows against unreconciled book entries
 * using exact `0.01` amount matching, Cheque/UTR instrument matching, and a
 * `±3 days` date window (1-to-1 optimal assignment so no book entry is double-matched).
 */
export function autoMatchBankStatementRows(
  statementRows: readonly AnkeBankStatementRow[],
  bookRows: readonly AnkeBrsEntryRow[],
  options: AutoMatchBankStatementOptions = {}
): AnkeBankStatementAutoMatchResult {
  const dateWindowDays = options.dateWindowDays ?? DEFAULT_BRS_DATE_WINDOW_DAYS;
  const instrumentMaxDays = options.instrumentMaxDays ?? DEFAULT_INSTRUMENT_CLEARING_WINDOW_DAYS;
  const allowEarlierInWindow = options.allowEarlierBankDateInWindow !== false;

  // Only match against unreconciled book entries
  const unreconciledBooks = bookRows.filter((b) => !b.bankDate);

  interface CandidateEdge {
    stmtIdx: number;
    bookIdx: number;
    status: Exclude<AnkeBankStatementMatchStatus, 'UNMATCHED'>;
    score: number;
    daysDiff: number;
    reason: string;
  }

  const candidates: CandidateEdge[] = [];

  statementRows.forEach((stmt, stmtIdx) => {
    const isWithdrawal = stmt.withdrawalAmount > 0 && stmt.depositAmount === 0;
    const isDeposit = stmt.depositAmount > 0 && stmt.withdrawalAmount === 0;
    const stmtAmount = isWithdrawal ? stmt.withdrawalAmount : isDeposit ? stmt.depositAmount : 0;
    if (stmtAmount <= 0) return;

    unreconciledBooks.forEach((book, bookIdx) => {
      // Bank Withdrawal (Dr) matches Book Credit (Cr); Bank Deposit (Cr) matches Book Debit (Dr)
      const bookAmount = isWithdrawal ? book.creditAmount : book.debitAmount;
      if (roundToPaise(bookAmount) !== roundToPaise(stmtAmount)) return;

      const daysDiff = computeCalendarDaysDiff(stmt.txnDate, book.voucherDate);
      if (daysDiff === null) return;
      const absDays = Math.abs(daysDiff);
      const instrMatched = doesInstrumentMatch(stmt, book);

      if (instrMatched && absDays <= dateWindowDays) {
        candidates.push({
          stmtIdx,
          bookIdx,
          status: 'MATCHED_EXACT_INSTRUMENT_DATE',
          score: 100 - absDays,
          daysDiff,
          reason: `Exact amount + Cheque/UTR (${book.instrumentNo}) + ${absDays}d delta`,
        });
      } else if (instrMatched && daysDiff >= 0 && daysDiff <= instrumentMaxDays) {
        candidates.push({
          stmtIdx,
          bookIdx,
          status: 'MATCHED_INSTRUMENT',
          score: 90 - Math.min(20, Math.floor(daysDiff / 5)),
          daysDiff,
          reason: `Exact amount + Cheque/UTR (${book.instrumentNo}) cleared in ${daysDiff}d`,
        });
      } else if (absDays <= dateWindowDays && (allowEarlierInWindow || daysDiff >= 0)) {
        candidates.push({
          stmtIdx,
          bookIdx,
          status: 'MATCHED_AMOUNT_DATE',
          score: 80 - absDays,
          daysDiff,
          reason: `Exact amount (${formatInrAmount(stmtAmount)}) within ±${dateWindowDays}d (${absDays}d delta)`,
        });
      }
    });
  });

  // Sort highest confidence first; tie-break by smallest absolute day gap
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Math.abs(a.daysDiff) - Math.abs(b.daysDiff);
  });

  const usedStmt = new Set<number>();
  const usedBook = new Set<number>();
  const assignedByStmtIdx = new Map<number, CandidateEdge>();

  for (const edge of candidates) {
    if (usedStmt.has(edge.stmtIdx) || usedBook.has(edge.bookIdx)) continue;
    usedStmt.add(edge.stmtIdx);
    usedBook.add(edge.bookIdx);
    assignedByStmtIdx.set(edge.stmtIdx, edge);
  }

  let matchedCount = 0;
  let exactInstrumentCount = 0;
  let amountDateCount = 0;
  let unmatchedCount = 0;
  let matchedAmountTotal = 0;
  let unmatchedWithdrawalTotal = 0;
  let unmatchedDepositTotal = 0;

  const matches: AnkeBankStatementMatchRow[] = statementRows.map((stmt, stmtIdx) => {
    const hit = assignedByStmtIdx.get(stmtIdx);
    if (hit) {
      const book = unreconciledBooks[hit.bookIdx];
      matchedCount += 1;
      if (hit.status === 'MATCHED_EXACT_INSTRUMENT_DATE' || hit.status === 'MATCHED_INSTRUMENT') {
        exactInstrumentCount += 1;
      } else {
        amountDateCount += 1;
      }
      matchedAmountTotal = roundToPaise(
        matchedAmountTotal + (stmt.withdrawalAmount > 0 ? stmt.withdrawalAmount : stmt.depositAmount)
      );
      return {
        statementRow: stmt,
        status: hit.status,
        matchedBookRow: book,
        matchScore: hit.score,
        daysDifference: hit.daysDiff,
        matchReason: hit.reason,
        suggestedBankDate: stmt.txnDate,
        confirmed: true,
      };
    }

    unmatchedCount += 1;
    unmatchedWithdrawalTotal = roundToPaise(unmatchedWithdrawalTotal + stmt.withdrawalAmount);
    unmatchedDepositTotal = roundToPaise(unmatchedDepositTotal + stmt.depositAmount);
    return {
      statementRow: stmt,
      status: 'UNMATCHED',
      matchedBookRow: null,
      matchScore: 0,
      daysDifference: null,
      matchReason: 'Unmatched in Books — Press [C] to create Quick Voucher',
      suggestedBankDate: stmt.txnDate,
      confirmed: false,
    };
  });

  return {
    matches,
    summary: {
      totalStatementRows: statementRows.length,
      matchedCount,
      exactInstrumentCount,
      amountDateCount,
      unmatchedCount,
      matchedAmountTotal,
      unmatchedWithdrawalTotal,
      unmatchedDepositTotal,
    },
  };
}

/**
 * Applies all confirmed auto-matched statement rows to the encrypted vault by
 * auto-filling `Bank Date` on the corresponding book vouchers.
 */
export async function applyConfirmedStatementMatches(
  companyId: string,
  bankLedgerId: string,
  matches: readonly AnkeBankStatementMatchRow[],
  options: AnkeBrsVaultOptions = {}
): Promise<SaveBrsBankDatesResult> {
  const updates: AnkeBrsBankDateUpdateItem[] = [];
  for (const m of matches) {
    if (!m.confirmed || !m.matchedBookRow || !m.suggestedBankDate) continue;
    updates.push({
      voucherId: m.matchedBookRow.voucherId,
      bankDate: m.suggestedBankDate,
      source: 'AUTO_STATEMENT',
      statementRef: m.statementRow.chequeOrUtrNo || m.statementRow.narration.slice(0, 80),
    });
  }

  return saveBrsBankDateUpdates(companyId, bankLedgerId, updates, {
    ...options,
    allowBankDateBeforeVoucherDate: true,
  });
}

// ============================================================================
// 6. One-Key `[C] Create Quick Voucher` for Unmatched Statement Lines
// ============================================================================

/**
 * Inspects an unmatched bank statement row (e.g., `Bank Charges`, `SMS Alert Fee`,
 * `Bank Interest`) and suggests the appropriate voucher type (`F5_PAYMENT` or `F6_RECEIPT`)
 * and counter ledger.
 */
export function suggestCounterLedgerForStatementRow(
  stmtRow: AnkeBankStatementRow,
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): AnkeQuickVoucherSuggestion {
  const isWithdrawal = stmtRow.withdrawalAmount > 0;
  const voucherType: 'F5_PAYMENT' | 'F6_RECEIPT' = isWithdrawal ? 'F5_PAYMENT' : 'F6_RECEIPT';
  const amount = isWithdrawal ? stmtRow.withdrawalAmount : stmtRow.depositAmount;
  const narrLower = stmtRow.narration.toLowerCase();

  let paymentMode: AnkePaymentInstrumentType = 'NEFT';
  if (/upi|gpay|phonepe|paytm|bhim/.test(narrLower)) paymentMode = 'UPI';
  else if (/rtgs/.test(narrLower)) paymentMode = 'RTGS';
  else if (/chq|cheque|clg/.test(narrLower)) paymentMode = 'Cheque';

  const findByKeywords = (keywords: string[]): AnkeLedgerMasterRecord | undefined =>
    ledgers.find((l) => {
      if (isBankLedger(l, groups)) return false;
      const nm = normalizeNameKey(l.name);
      return keywords.some((kw) => nm.includes(kw));
    });

  if (isWithdrawal) {
    if (/sms|alert|charge|fee|commission|gst on|folio|neft chg|rtgs chg|pos|locker|bounce|return chg/.test(narrLower)) {
      const existing = findByKeywords(['bank charge', 'bank fee', 'sms alert', 'bank commission']);
      return {
        voucherType,
        amount,
        suggestedLedgerId: existing?.id || '',
        suggestedLedgerName: existing?.name || 'Bank Charges',
        suggestedGroupId: 'GRP_INDIRECT_EXPENSES',
        autoCreateIfMissing: !existing,
        paymentMode,
        reasonLabel: 'Detected bank fee / service charge',
      };
    }
    if (/interest|od int|int\.dr/.test(narrLower)) {
      const existing = findByKeywords(['bank interest paid', 'interest on od', 'interest paid', 'bank interest']);
      return {
        voucherType,
        amount,
        suggestedLedgerId: existing?.id || '',
        suggestedLedgerName: existing?.name || 'Bank Interest Paid',
        suggestedGroupId: 'GRP_INDIRECT_EXPENSES',
        autoCreateIfMissing: !existing,
        paymentMode,
        reasonLabel: 'Detected bank / OD interest debit',
      };
    }
    const fallbackExp = findByKeywords(['bank charge', 'misc', 'office expense']);
    return {
      voucherType,
      amount,
      suggestedLedgerId: fallbackExp?.id || '',
      suggestedLedgerName: fallbackExp?.name || 'Bank Charges',
      suggestedGroupId: 'GRP_INDIRECT_EXPENSES',
      autoCreateIfMissing: !fallbackExp,
      paymentMode,
      reasonLabel: 'Unmatched bank withdrawal (F5: Payment)',
    };
  }

  // Deposit (Cr in Bank -> F6: Receipt)
  if (/interest|int\.cr|sb int|fd int/.test(narrLower)) {
    const existing = findByKeywords(['bank interest received', 'interest received', 'bank interest']);
    return {
      voucherType,
      amount,
      suggestedLedgerId: existing?.id || '',
      suggestedLedgerName: existing?.name || 'Bank Interest Received',
      suggestedGroupId: 'GRP_INDIRECT_INCOMES',
      autoCreateIfMissing: !existing,
      paymentMode,
      reasonLabel: 'Detected bank interest credit',
    };
  }
  const fallbackInc = findByKeywords(['bank interest', 'interest received', 'misc income', 'indirect income']);
  return {
    voucherType,
    amount,
    suggestedLedgerId: fallbackInc?.id || '',
    suggestedLedgerName: fallbackInc?.name || 'Bank Interest Received',
    suggestedGroupId: 'GRP_INDIRECT_INCOMES',
    autoCreateIfMissing: !fallbackInc,
    paymentMode,
    reasonLabel: 'Unmatched bank deposit (F6: Receipt)',
  };
}

/**
 * Posts an `F5: Payment` or `F6: Receipt` directly from an unmatched bank statement row,
 * enforcing `validateVoucherDateLock` (Rule 32) and centralized Double-Entry balance (Rule 4),
 * auto-reconciling its `Bank Date` immediately inside `vouchers_YYYY_YY.anke`, and recording
 * an immutable audit trail entry in `edit_log.anke`.
 */
export async function createQuickVoucherFromStatementRow(
  companyId: string,
  bankLedgerId: string,
  stmtRow: AnkeBankStatementRow,
  options: CreateQuickVoucherFromStatementOptions = {}
): Promise<CreateQuickVoucherFromStatementResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;

  const txnIso = normalizeIsoDateStrict(stmtRow.txnDate);
  if (!txnIso) {
    return { success: false, error: 'Invalid transaction date on bank statement row.' };
  }

  // 1. Enforce Rule 32 Statutory Lock Date & Back-Date Guard
  const lockCheck = validateVoucherDateLock(safeId, txnIso, role, {
    operation: 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    showToastOnBlock: !options.silentToast,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      error: lockCheck.message,
      errors: [lockCheck.message],
      lockBlocked: true,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  // 2. Load Ledgers & Resolve Bank + Counter Ledger
  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const bankLedger = ledgers.find((l) => l.id === bankLedgerId);
  if (!bankLedger || !isBankLedger(bankLedger, groups)) {
    return { success: false, error: 'Selected account is not a valid Bank or Bank OD ledger.' };
  }

  const suggestion = suggestCounterLedgerForStatementRow(stmtRow, ledgers, groups);
  const voucherType = options.voucherTypeOverride ?? suggestion.voucherType;
  const amount = roundToPaise(
    voucherType === 'F5_PAYMENT'
      ? stmtRow.withdrawalAmount || stmtRow.depositAmount
      : stmtRow.depositAmount || stmtRow.withdrawalAmount
  );

  if (amount <= 0) {
    return { success: false, error: 'Statement row amount must be greater than ₹0.00.' };
  }

  let counterLedger: AnkeLedgerMasterRecord | undefined;
  if (options.counterLedgerId) {
    counterLedger = ledgers.find((l) => l.id === options.counterLedgerId);
  }
  if (!counterLedger && suggestion.suggestedLedgerId && !options.counterLedgerName) {
    counterLedger = ledgers.find((l) => l.id === suggestion.suggestedLedgerId);
  }
  if (!counterLedger) {
    const targetName = sanitizeTextInput(
      options.counterLedgerName || suggestion.suggestedLedgerName,
      120
    );
    counterLedger = ledgers.find((l) => normalizeNameKey(l.name) === normalizeNameKey(targetName));
    if (!counterLedger) {
      const targetGroupId = options.counterGroupId || suggestion.suggestedGroupId;
      const created = await saveLedgerMaster(
        safeId,
        {
          name: targetName,
          groupId: targetGroupId,
          openingBalance: 0,
          openingType: targetGroupId === 'GRP_INDIRECT_INCOMES' ? 'Cr' : 'Dr',
        },
        {
          vault,
          accountingEngine: engine,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
          role,
          userName,
        }
      );
      if (!created.success || !created.ledger) {
        return {
          success: false,
          error: created.error || `Failed to create counter ledger "${targetName}".`,
        };
      }
      counterLedger = created.ledger;
    }
  }

  if (counterLedger.id === bankLedger.id) {
    return {
      success: false,
      error: 'Counter ledger cannot be the same as the active Bank ledger.',
    };
  }

  // 3. Build Single-Entry F5 Payment or F6 Receipt Draft (Rule 4 & Rule 99)
  const draft: AnkeAccountingVoucherDraft = createInitialAccountingVoucherDraft(voucherType, txnIso);
  draft.accountLedgerId = bankLedger.id;
  draft.accountLedgerName = bankLedger.name;
  draft.instrumentType = suggestion.paymentMode;
  draft.instrumentNo = stmtRow.chequeOrUtrNo || '';
  draft.instrumentDate = txnIso;
  draft.narration = sanitizeTextInput(
    options.narration ||
      `Auto-reconciled from Bank Statement: ${stmtRow.narration}${
        stmtRow.chequeOrUtrNo ? ` (Ref: ${stmtRow.chequeOrUtrNo})` : ''
      }`,
    280
  );

  const line = createEmptyAccountingVoucherLine(voucherType === 'F5_PAYMENT' ? 'Dr' : 'Cr');
  line.ledgerId = counterLedger.id;
  line.ledgerName = counterLedger.name;
  line.paymentMode = suggestion.paymentMode;
  line.instrumentNo = stmtRow.chequeOrUtrNo || '';
  line.instrumentDate = txnIso;
  line.amount = amount;
  draft.lines = [line];

  // 4. Post via Centralized Accounting Voucher Engine
  const saveRes = await saveAccountingVoucher(safeId, draft, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
    role,
    userName,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    enableMakerCheckerOverride: false,
  });

  if (!saveRes.success || !saveRes.voucher) {
    return {
      success: false,
      error: saveRes.error || 'Could not post Quick Voucher.',
      errors: saveRes.errors,
      lockBlocked: saveRes.lockBlocked,
      requiresOwnerPinOverride: saveRes.requiresOwnerPinOverride,
    };
  }

  // 5. Immediately Stamp Reconciled Bank Date on the Newly Created Voucher
  const fyKey = saveRes.voucher.fyKey || resolveIndianFyFromIsoDate(txnIso).fyKey;
  const brsRes = await saveBrsBankDateUpdates(
    safeId,
    bankLedger.id,
    [
      {
        voucherId: saveRes.voucher.id,
        bankDate: txnIso,
        source: 'QUICK_VOUCHER',
        statementRef: stmtRow.chequeOrUtrNo || stmtRow.narration.slice(0, 80),
      },
    ],
    {
      vault,
      accountingEngine: engine,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role,
      userName,
      referenceTodayIso: options.referenceTodayIso,
      silentToast: true,
    }
  );

  if (!brsRes.success) {
    return {
      success: false,
      voucher: saveRes.voucher,
      counterLedger,
      error: brsRes.errors[0] || 'Voucher saved, but failed to stamp Bank Date.',
    };
  }

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Posted & reconciled ${voucherType === 'F5_PAYMENT' ? 'Payment' : 'Receipt'} ${saveRes.voucher.voucherNo} (${formatInrAmount(
        amount
      )}).`,
      'success',
      2000
    );
  }

  return {
    success: true,
    voucher: saveRes.voucher,
    bankDate: txnIso,
    counterLedger,
  };
}

// ============================================================================
// 7. Rule 91 Safe CSV Export
// ============================================================================

export function exportBrsToCsv(
  bankLedger: AnkeLedgerMasterRecord,
  rows: readonly AnkeBrsEntryRow[],
  summary: AnkeBrsSummary,
  period: { fromDate: string; toDate: string }
): string {
  const headers = [
    'Voucher Date',
    'Voucher No.',
    'Voucher Type',
    'Particulars',
    'Transaction Type',
    'Instrument / UTR No.',
    'Instrument Date',
    'Bank Date',
    'Debit / Deposit (INR)',
    'Credit / Withdrawal (INR)',
    'Status',
  ];

  const lines: string[] = [
    [
      sanitizeCsvCell(`Anke Cloud OS — Bank Reconciliation Statement: ${bankLedger.name}`),
      sanitizeCsvCell(`Period: ${formatDisplayDate(period.fromDate)} to ${formatDisplayDate(period.toDate)}`),
    ].join(','),
    headers.map((h) => sanitizeCsvCell(h)).join(','),
  ];

  for (const r of rows) {
    lines.push(
      [
        sanitizeCsvCell(formatDisplayDate(r.voucherDate)),
        sanitizeCsvCell(r.voucherNo),
        sanitizeCsvCell(r.voucherType),
        sanitizeCsvCell(r.particulars),
        sanitizeCsvCell(r.transactionType),
        sanitizeCsvCell(r.instrumentNo || ''),
        sanitizeCsvCell(r.instrumentDate ? formatDisplayDate(r.instrumentDate) : ''),
        sanitizeCsvCell(r.bankDate ? formatDisplayDate(r.bankDate) : ''),
        sanitizeCsvCell(r.debitAmount > 0 ? r.debitAmount.toFixed(2) : ''),
        sanitizeCsvCell(r.creditAmount > 0 ? r.creditAmount.toFixed(2) : ''),
        sanitizeCsvCell(r.isReconciledAsOfCutoff ? 'Reconciled' : 'Unreconciled'),
      ].join(',')
    );
  }

  lines.push('');
  lines.push(
    [
      sanitizeCsvCell('Balance as per Company Books'),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      sanitizeCsvCell(
        summary.balanceAsPerCompanyBooks.side === 'Dr'
          ? summary.balanceAsPerCompanyBooks.amount.toFixed(2)
          : ''
      ),
      sanitizeCsvCell(
        summary.balanceAsPerCompanyBooks.side === 'Cr'
          ? summary.balanceAsPerCompanyBooks.amount.toFixed(2)
          : ''
      ),
      sanitizeCsvCell(summary.balanceAsPerCompanyBooks.side),
    ].join(',')
  );
  lines.push(
    [
      sanitizeCsvCell('Amounts not reflected in Bank (Add Issued / Less Deposited)'),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      sanitizeCsvCell(summary.amountsNotReflectedInBank.lessChequesDepositedNotCleared.toFixed(2)),
      sanitizeCsvCell(summary.amountsNotReflectedInBank.addChequesIssuedNotCleared.toFixed(2)),
      sanitizeCsvCell(`${summary.amountsNotReflectedInBank.unreconciledCount} Pending`),
    ].join(',')
  );
  lines.push(
    [
      sanitizeCsvCell('Balance as per Bank'),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      sanitizeCsvCell(
        summary.balanceAsPerBank.side === 'Dr' ? summary.balanceAsPerBank.amount.toFixed(2) : ''
      ),
      sanitizeCsvCell(
        summary.balanceAsPerBank.side === 'Cr' ? summary.balanceAsPerBank.amount.toFixed(2) : ''
      ),
      sanitizeCsvCell(summary.balanceAsPerBank.side),
    ].join(',')
  );

  return lines.join('\n');
}

// ============================================================================
// 8. Pure HTML Renderers (60-30-10 Matte Ivory, Zero-Pill, Tabular Numerals)
// ============================================================================

export function renderBankReconciliationScreenHtml(params: {
  bankLedger: AnkeLedgerMasterRecord | null;
  summary: AnkeBrsSummary | null;
  fromDate: string;
  toDate: string;
  showReconciled: boolean;
  visibleCount: number;
  dirtyCount: number;
  statementPanelOpen: boolean;
}): string {
  const {
    bankLedger,
    summary,
    fromDate,
    toDate,
    showReconciled,
    visibleCount,
    dirtyCount,
    statementPanelOpen,
  } = params;

  if (!bankLedger || !summary) {
    return `
      <div class="anke-brs-wrap">
        <div class="anke-brs-table-card" style="padding:36px 24px;text-align:center;">
          <h3 style="margin:0 0 8px;font-size:16px;color:var(--text-charcoal);">No Bank Account Ledger Found</h3>
          <p style="margin:0 0 16px;font-size:13px;color:var(--text-charcoal-muted);">
            Create a ledger under Bank Accounts or Bank OD A/c to start Bank Reconciliation.
          </p>
          <div>
            <button type="button" class="anke-btn anke-btn-primary" data-brs-action="create-bank-ledger">
              + Create Bank Ledger (Alt+C)
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const bankSubMeta = [
    bankLedger.bankName || '',
    bankLedger.bankAccountNo ? `A/c ${bankLedger.bankAccountNo}` : '',
    bankLedger.bankIfsc ? `IFSC ${bankLedger.bankIfsc}` : '',
    `${summary.amountsNotReflectedInBank.unreconciledCount} unreconciled`,
    `${summary.amountsNotReflectedInBank.reconciledCount} reconciled`,
  ]
    .filter(Boolean)
    .map((part) => `<span>${escapeAnkeHtml(part)}</span>`)
    .join('<span aria-hidden="true">·</span>');

  const netAdjAbs = formatInrAmount(Math.abs(summary.amountsNotReflectedInBank.netAdjustmentSigned));
  const netAdjLabel =
    summary.amountsNotReflectedInBank.netAdjustmentSigned > 0
      ? `+ ${netAdjAbs}`
      : summary.amountsNotReflectedInBank.netAdjustmentSigned < 0
      ? `- ${netAdjAbs}`
      : formatInrAmount(0);

  return `
    <div class="anke-brs-wrap">
      <section class="anke-brs-header-card">
        <div class="anke-brs-bank-identity">
          <div class="anke-brs-bank-title-row">
            <h2 class="anke-brs-bank-title">${escapeAnkeHtml(bankLedger.name)}</h2>
            <button
              type="button"
              class="anke-btn anke-btn-secondary anke-no-print"
              data-brs-action="select-bank"
              style="padding:3px 10px;font-size:12px;"
            >Switch Bank Account</button>
          </div>
          <div class="anke-brs-bank-meta">${bankSubMeta}</div>
        </div>

        <div class="anke-brs-toolbar anke-no-print">
          <div class="anke-brs-toolbar-group">
            <div class="anke-brs-segmented" role="tablist" aria-label="Reconciliation Visibility">
              <button
                type="button"
                role="tab"
                aria-selected="${!showReconciled ? 'true' : 'false'}"
                class="anke-brs-seg-btn ${!showReconciled ? 'is-active' : ''}"
                data-brs-toggle-reconciled="false"
              >Unreconciled Entries Only</button>
              <button
                type="button"
                role="tab"
                aria-selected="${showReconciled ? 'true' : 'false'}"
                class="anke-brs-seg-btn ${showReconciled ? 'is-active' : ''}"
                data-brs-toggle-reconciled="true"
              >Include Reconciled Entries</button>
            </div>

            <div class="anke-brs-period-inline">
              <label for="anke-brs-from-date">From</label>
              <input
                id="anke-brs-from-date"
                type="text"
                class="anke-brs-date-input"
                value="${escapeAnkeHtml(formatDisplayDate(fromDate))}"
                placeholder="DD-MM-YYYY"
                data-brs-period="from"
              />
              <label for="anke-brs-to-date">To</label>
              <input
                id="anke-brs-to-date"
                type="text"
                class="anke-brs-date-input"
                value="${escapeAnkeHtml(formatDisplayDate(toDate))}"
                placeholder="DD-MM-YYYY"
                data-brs-period="to"
              />
            </div>
          </div>

          <div class="anke-brs-toolbar-group">
            <button
              type="button"
              class="anke-btn ${statementPanelOpen ? 'anke-btn-primary' : 'anke-btn-secondary'}"
              data-brs-action="toggle-statement-import"
            >${statementPanelOpen ? 'Hide Statement Import' : 'Import Bank Statement (CSV / Excel)'}</button>
            <button
              type="button"
              class="anke-btn anke-btn-secondary"
              data-brs-action="export-csv"
            >Export CSV (Alt+E)</button>
            ${
              dirtyCount > 0
                ? `<button type="button" class="anke-btn anke-btn-primary" data-brs-action="save-brs">Save ${dirtyCount} Bank Date${
                    dirtyCount === 1 ? '' : 's'
                  } (Ctrl+A)</button>`
                : ''
            }
          </div>
        </div>
      </section>

      <div data-brs-statement-host="1" class="${statementPanelOpen ? '' : 'anke-no-print'}"></div>

      <section class="anke-brs-table-card" aria-label="Bank Reconciliation Entries">
        <div
          style="display:flex;align-items:center;justify-content:space-between;padding:8px 14px;border-bottom:1px solid var(--border-hairline);background-color:var(--bg-ivory-muted);font-size:12px;color:var(--text-charcoal-muted);"
        >
          <span>Showing <strong style="color:var(--text-charcoal);">${visibleCount}</strong> ${
            showReconciled ? 'total bank entries' : 'unreconciled bank entries'
          } · Type Bank Date shorthand (e.g. 5, 5-12, +, -) directly in Bank Date</span>
          <span class="anke-num">Opening: ${escapeAnkeHtml(formatBalanceWithSide(summary.openingBalance))}</span>
        </div>
        <div class="anke-brs-table-host" data-brs-vtable-host="1"></div>
      </section>

      <section class="anke-brs-summary-footer" aria-label="Live Bank Reconciliation Summary">
        <div class="anke-brs-summary-row">
          <div class="anke-brs-summary-label">
            <strong>Balance as per Company Books</strong>
            <span class="anke-brs-summary-sub">As on ${escapeAnkeHtml(
              formatDisplayDate(summary.asOfDate)
            )} · Period Dr ${escapeAnkeHtml(formatInrAmount(summary.periodDebitTotal))} / Cr ${escapeAnkeHtml(
              formatInrAmount(summary.periodCreditTotal)
            )}</span>
          </div>
          <div class="anke-brs-num-cell">${
            summary.balanceAsPerCompanyBooks.side === 'Dr'
              ? escapeAnkeHtml(formatInrAmount(summary.balanceAsPerCompanyBooks.amount))
              : '—'
          }</div>
          <div class="anke-brs-num-cell">${
            summary.balanceAsPerCompanyBooks.side === 'Cr'
              ? escapeAnkeHtml(formatInrAmount(summary.balanceAsPerCompanyBooks.amount))
              : '—'
          }</div>
          <div class="anke-brs-num-cell"><strong>${escapeAnkeHtml(
            formatBalanceWithSide(summary.balanceAsPerCompanyBooks)
          )}</strong></div>
        </div>

        <div class="anke-brs-summary-row">
          <div class="anke-brs-summary-label">
            <span>Amounts not reflected in Bank</span>
            <span class="anke-brs-summary-sub">
              Add: Issued/Paid not cleared (${escapeAnkeHtml(
                formatInrAmount(summary.amountsNotReflectedInBank.addChequesIssuedNotCleared)
              )}) · Less: Deposited not cleared (${escapeAnkeHtml(
                formatInrAmount(summary.amountsNotReflectedInBank.lessChequesDepositedNotCleared)
              )})
            </span>
          </div>
          <div class="anke-brs-num-cell" title="Less: Deposited not yet cleared in Bank">${escapeAnkeHtml(
            formatInrAmount(summary.amountsNotReflectedInBank.lessChequesDepositedNotCleared)
          )}</div>
          <div class="anke-brs-num-cell" title="Add: Issued/Paid not yet cleared in Bank">${escapeAnkeHtml(
            formatInrAmount(summary.amountsNotReflectedInBank.addChequesIssuedNotCleared)
          )}</div>
          <div class="anke-brs-num-cell">${escapeAnkeHtml(netAdjLabel)}</div>
        </div>

        <div class="anke-brs-summary-row">
          <div class="anke-brs-summary-label">
            <span>Balance as per Bank</span>
            <span class="anke-brs-summary-sub">Computed in real time to ₹0.01 precision</span>
          </div>
          <div class="anke-brs-num-cell">${
            summary.balanceAsPerBank.side === 'Dr'
              ? escapeAnkeHtml(formatInrAmount(summary.balanceAsPerBank.amount))
              : '—'
          }</div>
          <div class="anke-brs-num-cell">${
            summary.balanceAsPerBank.side === 'Cr'
              ? escapeAnkeHtml(formatInrAmount(summary.balanceAsPerBank.amount))
              : '—'
          }</div>
          <div class="anke-brs-num-cell">${escapeAnkeHtml(
            formatBalanceWithSide(summary.balanceAsPerBank)
          )}</div>
        </div>
      </section>
    </div>
  `;
}

export function renderBankStatementImportDrawerHtml(params: {
  bankLedgerName: string;
  rawText: string;
  parseResult: AnkeBankStatementParseResult | null;
  matchResult: AnkeBankStatementAutoMatchResult | null;
  activeStmtIndex: number;
}): string {
  const { bankLedgerName, rawText, parseResult, matchResult, activeStmtIndex } = params;
  const confirmedCount =
    matchResult?.matches.filter((m) => m.confirmed && m.matchedBookRow).length ?? 0;

  return `
    <section class="anke-brs-stmt-panel" aria-label="Bank Statement CSV and Excel Auto-Matcher">
      <div class="anke-brs-stmt-header">
        <div>
          <strong style="font-size:14px;color:var(--text-charcoal);">Bank Statement Auto-Match — ${escapeAnkeHtml(
            bankLedgerName
          )}</strong>
          <div style="font-size:12px;color:var(--text-charcoal-muted);margin-top:2px;">
            Upload CSV or paste Excel rows (Txn Date, Narration / Ref, Cheque / UTR No., Withdrawal (Dr), Deposit (Cr), Balance) · Sanitized against XSS &amp; CSV formula injection
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <label class="anke-btn anke-btn-secondary" style="cursor:pointer;">
            Upload .CSV File
            <input type="file" accept=".csv,.txt,.tsv" data-brs-stmt-file="1" style="display:none;" />
          </label>
          <button type="button" class="anke-btn anke-btn-primary" data-brs-stmt-action="run-match">
            Parse &amp; Auto-Match
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-brs-stmt-action="close-panel">
            Close
          </button>
        </div>
      </div>

      <textarea
        class="anke-brs-stmt-textarea"
        data-brs-stmt-input="1"
        placeholder="Txn Date,Narration / Ref,Cheque / UTR No.,Withdrawal (Dr),Deposit (Cr),Balance&#10;05-12-2026,NEFT Vendor Payment,UTR998877,15000.00,,85000.00&#10;06-12-2026,SMS Alert Charges,,17.70,,84982.30"
      >${escapeAnkeHtml(rawText)}</textarea>

      ${
        parseResult && parseResult.sanitizedCellCount > 0
          ? `<div style="font-size:12px;color:#8a6907;">Security Notice: Neutralized ${parseResult.sanitizedCellCount} potentially unsafe cell(s) (formula prefix or markup stripped).</div>`
          : ''
      }

      ${
        matchResult
          ? `
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:12.5px;">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <span>Rows: <strong>${matchResult.summary.totalStatementRows}</strong></span>
                <span aria-hidden="true">·</span>
                <span class="anke-brs-status-text is-matched">Matched: ${matchResult.summary.matchedCount}</span>
                <span aria-hidden="true">·</span>
                <span class="anke-brs-status-text is-unmatched">Unmatched: ${matchResult.summary.unmatchedCount}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <button
                  type="button"
                  class="anke-btn anke-btn-primary"
                  data-brs-stmt-action="apply-confirmed"
                  ${confirmedCount === 0 ? 'disabled' : ''}
                >Apply ${confirmedCount} Confirmed Match${confirmedCount === 1 ? '' : 'es'}</button>
              </div>
            </div>

            <div class="anke-brs-stmt-table-wrap">
              <table class="anke-brs-stmt-table">
                <thead>
                  <tr>
                    <th style="width:36px;">Use</th>
                    <th>Txn Date</th>
                    <th>Narration / Ref</th>
                    <th>Cheque / UTR</th>
                    <th style="text-align:right;">Withdrawal (Dr)</th>
                    <th style="text-align:right;">Deposit (Cr)</th>
                    <th>Match Status / Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${matchResult.matches
                    .map((m, idx) => {
                      const isActive = idx === activeStmtIndex;
                      const s = m.statementRow;
                      const isMatched = m.status !== 'UNMATCHED' && Boolean(m.matchedBookRow);
                      return `
                        <tr class="${isActive ? 'is-active' : ''}" data-brs-stmt-row="${idx}">
                          <td style="text-align:center;">
                            ${
                              isMatched
                                ? `<input type="checkbox" data-brs-stmt-confirm="${idx}" ${
                                    m.confirmed ? 'checked' : ''
                                  } />`
                                : '—'
                            }
                          </td>
                          <td class="anke-num">${escapeAnkeHtml(formatDisplayDate(s.txnDate))}</td>
                          <td>${escapeAnkeHtml(s.narration)}</td>
                          <td class="anke-num">${escapeAnkeHtml(s.chequeOrUtrNo || '—')}</td>
                          <td class="anke-brs-num-cell">${
                            s.withdrawalAmount > 0
                              ? escapeAnkeHtml(formatInrAmount(s.withdrawalAmount))
                              : '—'
                          }</td>
                          <td class="anke-brs-num-cell">${
                            s.depositAmount > 0
                              ? escapeAnkeHtml(formatInrAmount(s.depositAmount))
                              : '—'
                          }</td>
                          <td>
                            ${
                              isMatched && m.matchedBookRow
                                ? `<span class="anke-brs-status-text is-matched">Matched: ${escapeAnkeHtml(
                                    m.matchedBookRow.voucherNo
                                  )}</span> <span style="color:var(--text-charcoal-muted);font-size:11px;">(${escapeAnkeHtml(
                                    m.matchReason
                                  )})</span>`
                                : m.quickVoucherNo
                                ? `<span class="anke-brs-status-text is-reconciled">Posted &amp; Reconciled: ${escapeAnkeHtml(
                                    m.quickVoucherNo
                                  )}</span>`
                                : `<button
                                     type="button"
                                     class="anke-btn anke-btn-secondary"
                                     style="padding:2px 8px;font-size:11.5px;"
                                     data-brs-stmt-quick-create="${idx}"
                                   >[C] Create Quick Voucher</button>`
                            }
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          : ''
      }
    </section>
  `;
}

// ============================================================================
// 9. Interactive Statement Import Drawer (`openBankStatementImportDrawer`)
// ============================================================================

export function openBankStatementImportDrawer(
  hostEl: HTMLElement,
  options: OpenBankStatementImportOptions
): AnkeBankStatementImportDrawerHandle {
  let rawText = options.initialStatementText || '';
  let parseResult: AnkeBankStatementParseResult | null = null;
  let matchResult: AnkeBankStatementAutoMatchResult | null = null;
  let activeStmtIndex = 0;
  let destroyed = false;
  let modalEl: HTMLElement | null = null;

  const closeQuickModal = (): void => {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
    }
  };

  const runParseAndMatch = (inputText: string): AnkeBankStatementAutoMatchResult => {
    rawText = inputText;
    parseResult = parseBankStatementText(rawText, {
      referenceIsoDate: options.referenceTodayIso,
      fyKey: options.fyKey,
    });
    matchResult = autoMatchBankStatementRows(parseResult.rows, options.bookRows);
    activeStmtIndex = 0;
    renderPanel();
    return matchResult;
  };

  const runApplyConfirmed = async (): Promise<SaveBrsBankDatesResult> => {
    if (!matchResult) {
      return {
        success: false,
        updatedCount: 0,
        clearedCount: 0,
        reconciledCount: 0,
        errors: ['Parse a bank statement first before applying matches.'],
        updatedVoucherIds: [],
      };
    }
    const res = await applyConfirmedStatementMatches(
      options.companyId,
      options.bankLedger.id,
      matchResult.matches,
      options
    );
    if (res.success && res.updatedCount > 0) {
      await options.onApplied?.();
    }
    return res;
  };

  const runCreateQuickVoucher = async (
    rowIndex: number,
    overrides: CreateQuickVoucherFromStatementOptions = {}
  ): Promise<CreateQuickVoucherFromStatementResult> => {
    const matchRow = matchResult?.matches[rowIndex];
    if (!matchRow) {
      return { success: false, error: 'Statement row not found.' };
    }
    const res = await createQuickVoucherFromStatementRow(
      options.companyId,
      options.bankLedger.id,
      matchRow.statementRow,
      {
        ...options,
        ...overrides,
      }
    );
    if (res.success && res.voucher) {
      matchRow.quickVoucherId = res.voucher.id;
      matchRow.quickVoucherNo = res.voucher.voucherNo;
      renderPanel();
      await options.onApplied?.();
    }
    return res;
  };

  const openQuickVoucherModal = (rowIndex: number): void => {
    const matchRow = matchResult?.matches[rowIndex];
    if (!matchRow || typeof document === 'undefined') return;
    closeQuickModal();

    const stmt = matchRow.statementRow;
    const suggestion = suggestCounterLedgerForStatementRow(
      stmt,
      options.allLedgers,
      options.groups
    );
    const eligibleCounterLedgers = options.allLedgers.filter(
      (l) => l.id !== options.bankLedger.id && l.isActive !== false
    );

    const backdrop = document.createElement('div');
    backdrop.className = 'anke-brs-quick-modal-backdrop';
    backdrop.innerHTML = `
      <div class="anke-brs-quick-modal" role="dialog" aria-modal="true" aria-label="Create Quick Reconciled Voucher">
        <div class="anke-brs-quick-modal-header">
          <strong>Create Quick ${
            suggestion.voucherType === 'F5_PAYMENT' ? 'F5: Payment' : 'F6: Receipt'
          } (Pre-Reconciled)</strong>
          <button type="button" class="anke-btn anke-btn-secondary" data-qv-close="1" style="padding:2px 8px;">Esc</button>
        </div>
        <div class="anke-brs-quick-modal-body">
          <div style="font-size:12.5px;color:var(--text-charcoal-muted);">
            Bank: <strong style="color:var(--text-charcoal);">${escapeAnkeHtml(
              options.bankLedger.name
            )}</strong> · Txn Date &amp; Bank Date: <strong class="anke-num" style="color:var(--text-charcoal);">${escapeAnkeHtml(
              formatDisplayDate(stmt.txnDate)
            )}</strong> · Amount: <strong class="anke-num" style="color:var(--accent-maroon);">${escapeAnkeHtml(
              formatInrAmount(suggestion.amount)
            )}</strong>
          </div>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
            <span>Counter Ledger (${escapeAnkeHtml(suggestion.reasonLabel)})</span>
            <select id="anke-brs-qv-ledger" class="anke-input" style="padding:6px 8px;">
              ${
                suggestion.autoCreateIfMissing
                  ? `<option value="__AUTO_CREATE__">+ Auto-create "${escapeAnkeHtml(
                      suggestion.suggestedLedgerName
                    )}"</option>`
                  : ''
              }
              ${eligibleCounterLedgers
                .map(
                  (l) =>
                    `<option value="${escapeAnkeHtml(l.id)}" ${
                      l.id === suggestion.suggestedLedgerId ? 'selected' : ''
                    }>${escapeAnkeHtml(l.name)}</option>`
                )
                .join('')}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
            <span>Narration</span>
            <input
              id="anke-brs-qv-narr"
              type="text"
              class="anke-input"
              value="${escapeAnkeHtml(stmt.narration)}"
              style="padding:6px 8px;"
            />
          </label>
        </div>
        <div class="anke-brs-quick-modal-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-qv-close="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-qv-post="1">Post &amp; Reconcile (Enter)</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    modalEl = backdrop;

    const ledgerSelect = backdrop.querySelector<HTMLSelectElement>('#anke-brs-qv-ledger');
    const narrInput = backdrop.querySelector<HTMLInputElement>('#anke-brs-qv-narr');
    ledgerSelect?.focus();

    const submit = async (): Promise<void> => {
      const picked = ledgerSelect?.value || '';
      const narr = narrInput?.value || stmt.narration;
      const res = await runCreateQuickVoucher(rowIndex, {
        counterLedgerId: picked === '__AUTO_CREATE__' ? undefined : picked,
        counterLedgerName: picked === '__AUTO_CREATE__' ? suggestion.suggestedLedgerName : undefined,
        counterGroupId: suggestion.suggestedGroupId,
        narration: narr,
      });
      if (res.success) {
        closeQuickModal();
      } else if (res.error && !options.silentToast) {
        showToast(res.error, 'error', 2000);
      }
    };

    backdrop.querySelectorAll('[data-qv-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeQuickModal());
    });
    backdrop.querySelector('[data-qv-post]')?.addEventListener('click', () => {
      void submit();
    });
    backdrop.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeQuickModal();
      } else if (ev.key === 'Enter' && (ev.ctrlKey || (ev.target as HTMLElement)?.tagName !== 'SELECT')) {
        ev.preventDefault();
        void submit();
      }
    });
  };

  const onPanelKeyDown = (e: KeyboardEvent): void => {
    if (!matchResult || modalEl) return;
    const tag = (e.target as HTMLElement | null)?.tagName || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeStmtIndex = Math.min(matchResult.matches.length - 1, activeStmtIndex + 1);
      renderPanel();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeStmtIndex = Math.max(0, activeStmtIndex - 1);
      renderPanel();
    } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const current = matchResult.matches[activeStmtIndex];
      if (current && current.status === 'UNMATCHED' && !current.quickVoucherNo) {
        e.preventDefault();
        openQuickVoucherModal(activeStmtIndex);
      }
    }
  };

  const renderPanel = (): void => {
    if (destroyed) return;
    hostEl.innerHTML = renderBankStatementImportDrawerHtml({
      bankLedgerName: options.bankLedger.name,
      rawText,
      parseResult,
      matchResult,
      activeStmtIndex,
    });

    const textarea = hostEl.querySelector<HTMLTextAreaElement>('[data-brs-stmt-input]');
    textarea?.addEventListener('input', () => {
      rawText = textarea.value;
    });

    const fileInput = hostEl.querySelector<HTMLInputElement>('[data-brs-stmt-file]');
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void file.text().then((content) => {
        runParseAndMatch(content);
      });
    });

    hostEl.querySelector('[data-brs-stmt-action="run-match"]')?.addEventListener('click', () => {
      runParseAndMatch(textarea?.value ?? rawText);
    });
    hostEl.querySelector('[data-brs-stmt-action="close-panel"]')?.addEventListener('click', () => {
      options.onClose?.();
    });
    hostEl.querySelector('[data-brs-stmt-action="apply-confirmed"]')?.addEventListener('click', () => {
      void runApplyConfirmed();
    });

    hostEl.querySelectorAll<HTMLInputElement>('[data-brs-stmt-confirm]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.dataset.brsStmtConfirm);
        if (matchResult?.matches[idx]) {
          matchResult.matches[idx].confirmed = cb.checked;
          renderPanel();
        }
      });
    });

    hostEl.querySelectorAll<HTMLTableRowElement>('[data-brs-stmt-row]').forEach((tr) => {
      tr.addEventListener('click', () => {
        activeStmtIndex = Number(tr.dataset.brsStmtRow || 0);
        renderPanel();
      });
    });

    hostEl.querySelectorAll<HTMLButtonElement>('[data-brs-stmt-quick-create]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.brsStmtQuickCreate || 0);
        activeStmtIndex = idx;
        openQuickVoucherModal(idx);
      });
    });
  };

  hostEl.addEventListener('keydown', onPanelKeyDown);
  if (rawText.trim()) {
    runParseAndMatch(rawText);
  } else {
    renderPanel();
  }

  return {
    parseAndMatch: runParseAndMatch,
    getMatchResult: () => matchResult,
    applyConfirmed: runApplyConfirmed,
    createQuickVoucherForRow: runCreateQuickVoucher,
    destroy: () => {
      destroyed = true;
      closeQuickModal();
      hostEl.removeEventListener('keydown', onPanelKeyDown);
      hostEl.innerHTML = '';
    },
  };
}

// ============================================================================
// 10. Full-Width Virtual-Scrolled BRS Screen (`openBankReconciliationScreen`)
// ============================================================================

export async function openBankReconciliationScreen(
  container: HTMLElement,
  options: OpenBankReconciliationOptions = {}
): Promise<AnkeBrsScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  let selectedBankId = options.initialBankLedgerId || '';
  let fromDate = options.fromDate || '';
  let toDate = options.toDate || '';
  let showReconciled = Boolean(options.showReconciled);
  let statementPanelOpen = false;
  let activeRowIndex = 0;
  let destroyed = false;

  // Pending inline Bank Date edits (`voucherId -> isoDate or ''`)
  const pendingEdits = new Map<string, string>();

  let dataset: AnkeBrsDataset | null = null;
  let visibleRows: AnkeBrsEntryRow[] = [];

  let shell: AnkeShellHandles | null = null;
  let vTable: AnkeVirtualTableHandle<AnkeBrsEntryRow> | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let bankDrawerHandle: AnkeFuzzySelectionHandle<AnkeLedgerMasterRecord> | null = null;
  let stmtDrawerHandle: AnkeBankStatementImportDrawerHandle | null = null;

  const closeBankSelectorDrawer = (): void => {
    if (bankDrawerHandle) {
      bankDrawerHandle.destroy();
      bankDrawerHandle = null;
    }
    shell?.updateLeftDrawer({ open: false });
  };

  const computeEffectiveRows = (): AnkeBrsEntryRow[] => {
    if (!dataset) return [];
    const cutoff = dataset.toDate;
    return dataset.allRows.map((row) => {
      if (!pendingEdits.has(row.voucherId)) return row;
      const nextBankDate = pendingEdits.get(row.voucherId) || '';
      return {
        ...row,
        bankDate: nextBankDate,
        isReconciledAsOfCutoff: Boolean(nextBankDate && nextBankDate <= cutoff),
      };
    });
  };

  const computeLiveSummary = (): AnkeBrsSummary | null => {
    if (!dataset?.activeBankLedger) return null;
    return computeBankReconciliationSummary(
      dataset.activeBankLedger,
      computeEffectiveRows(),
      dataset.toDate,
      dataset.fromDate
    );
  };

  const openBankAccountSelectorDrawer = (): void => {
    if (!shell?.leftDrawerBodyEl || !dataset) return;
    closeBankSelectorDrawer();

    const bankLedgers = dataset.bankLedgers;
    const ledgerMap = new Map<string, AnkeLedgerMasterRecord>();
    for (const l of dataset.allLedgers) ledgerMap.set(l.id, l);

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Bank Account (BRS)',
      subtitle: 'Bank Accounts & Bank OD A/c · Enter to open · Alt+C create',
      createLabel: '+ Create Bank Ledger (Alt+C)',
      onCreateClick: () => void triggerCreateBankLedger(),
      onCloseClick: () => closeBankSelectorDrawer(),
    });

    bankDrawerHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(
      shell.leftDrawerBodyEl,
      bankLedgers,
      {
        title: 'Bank & Bank OD Ledgers',
        overlayMode: 'inline',
        getLabel: (b) => b.name,
        getSubtitle: (b) =>
          [b.bankAccountNo ? `A/c ${b.bankAccountNo}` : '', b.bankIfsc || '']
            .filter(Boolean)
            .join(' · ') || 'Bank Ledger',
        searchFields: (b) => [b.name, b.alias || '', b.bankName || '', b.bankAccountNo || '', b.bankIfsc || ''],
        getContextHint: (b): AnkeFuzzyContextHint => {
          const bRows = extractBankReconciliationRows(
            b,
            dataset?.rawVouchers || [],
            ledgerMap,
            dataset?.toDate || referenceTodayIso
          );
          const bSum = computeBankReconciliationSummary(
            b,
            bRows,
            dataset?.toDate || referenceTodayIso,
            dataset?.fromDate
          );
          return {
            title: b.name,
            liveBalance: formatBalanceWithSide(bSum.balanceAsPerCompanyBooks),
            pendingBills: `${bSum.amountsNotReflectedInBank.unreconciledCount} Unreconciled`,
            lines: [
              { label: 'As per Bank', value: formatBalanceWithSide(bSum.balanceAsPerBank) },
              { label: 'IFSC / Branch', value: b.bankIfsc || b.bankBranch || 'Not set' },
            ],
          };
        },
        onSelect: (picked) => {
          closeBankSelectorDrawer();
          void selectBankLedger(picked.id);
        },
        onCreateClick: () => void triggerCreateBankLedger(),
        onClose: () => closeBankSelectorDrawer(),
      }
    );
  };

  const triggerCreateBankLedger = async (): Promise<void> => {
    closeBankSelectorDrawer();
    await openInlineAltCLedgerModal({
      companyId,
      companyName,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      onSaved: async (created) => {
        selectedBankId = created.id;
        await reloadData();
      },
    });
  };

  const stageBankDate = (
    voucherId: string,
    rawInput: string
  ): { valid: boolean; isoDate: string; error?: string } => {
    const trimmed = String(rawInput ?? '').trim();
    const baseRow = dataset?.allRows.find((r) => r.voucherId === voucherId);
    if (!baseRow) return { valid: false, isoDate: '', error: 'Entry not found.' };

    if (!trimmed) {
      pendingEdits.set(voucherId, '');
      renderScreen();
      return { valid: true, isoDate: '' };
    }

    const parsed = parseStatementDateToIso(trimmed, baseRow.voucherDate || referenceTodayIso, fyKey);
    if (!parsed) {
      const msg = `Invalid Bank Date "${trimmed}". Use DD-MM-YYYY or shorthand like 5, 5-12, +, -.`;
      if (!options.silentToast && typeof document !== 'undefined') showToast(msg, 'warning', 2000);
      return { valid: false, isoDate: '', error: msg };
    }
    if (parsed < baseRow.voucherDate) {
      const msg = `Bank Date (${formatDisplayDate(parsed)}) cannot be before Voucher Date (${formatDisplayDate(
        baseRow.voucherDate
      )}).`;
      if (!options.silentToast && typeof document !== 'undefined') showToast(msg, 'warning', 2000);
      return { valid: false, isoDate: '', error: msg };
    }

    pendingEdits.set(voucherId, parsed);
    renderScreen();
    return { valid: true, isoDate: parsed };
  };

  const savePendingChanges = async (): Promise<SaveBrsBankDatesResult> => {
    if (!dataset?.activeBankLedger) {
      return {
        success: false,
        updatedCount: 0,
        clearedCount: 0,
        reconciledCount: 0,
        errors: ['Select a Bank ledger first.'],
        updatedVoucherIds: [],
      };
    }

    const updates: AnkeBrsBankDateUpdateItem[] = [];
    pendingEdits.forEach((bankDate, voucherId) => {
      updates.push({ voucherId, bankDate, source: 'MANUAL' });
    });

    const res = await saveBrsBankDateUpdates(companyId, dataset.activeBankLedger.id, updates, {
      vault,
      accountingEngine: options.accountingEngine,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      referenceTodayIso,
      silentToast: options.silentToast,
    });

    if (res.success) {
      pendingEdits.clear();
      await reloadData();
    }
    return res;
  };

  const triggerCsvExport = (): void => {
    const summary = computeLiveSummary();
    if (!dataset?.activeBankLedger || !summary) return;
    const csv = exportBrsToCsv(dataset.activeBankLedger, visibleRows, summary, {
      fromDate: dataset.fromDate,
      toDate: dataset.toDate,
    });
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Anke_BRS_${dataset.activeBankLedger.name.replace(/\W+/g, '_')}_${fyKey}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(`Exported BRS (${visibleRows.length} entries) to CSV.`, 'success', 2000);
    }
  };

  const columns: AnkeVirtualColumn<AnkeBrsEntryRow>[] = [
    {
      key: 'voucherDate',
      label: 'Vch Date',
      renderCell: (r) => `<span class="anke-num">${escapeAnkeHtml(formatDisplayDate(r.voucherDate))}</span>`,
    },
    {
      key: 'voucherNo',
      label: 'Vch No.',
      renderCell: (r) => `<strong>${escapeAnkeHtml(r.voucherNo)}</strong>`,
    },
    {
      key: 'particulars',
      label: 'Particulars',
      renderCell: (r) => escapeAnkeHtml(r.particulars),
    },
    {
      key: 'voucherType',
      label: 'Vch Type',
      renderCell: (r) => escapeAnkeHtml(r.voucherType),
    },
    {
      key: 'transactionType',
      label: 'Mode',
      renderCell: (r) => escapeAnkeHtml(r.transactionType),
    },
    {
      key: 'instrumentNo',
      label: 'Cheque / UTR',
      renderCell: (r) => `<span class="anke-num">${escapeAnkeHtml(r.instrumentNo || '—')}</span>`,
    },
    {
      key: 'bankDate',
      label: 'Bank Date',
      renderCell: (r) => {
        const isDirty = pendingEdits.has(r.voucherId);
        return `<input
          type="text"
          class="anke-brs-date-input ${isDirty ? 'is-dirty' : ''}"
          value="${escapeAnkeHtml(r.bankDate ? formatDisplayDate(r.bankDate) : '')}"
          placeholder="DD-MM-YYYY"
          aria-label="Bank Date for ${escapeAnkeHtml(r.voucherNo)}"
          data-brs-bank-date="${escapeAnkeHtml(r.voucherId)}"
        />`;
      },
    },
    {
      key: 'debit',
      label: 'Debit (Deposit)',
      align: 'right',
      numeric: true,
      renderCell: (r) =>
        r.debitAmount > 0 ? escapeAnkeHtml(formatInrAmount(r.debitAmount)) : '—',
    },
    {
      key: 'credit',
      label: 'Credit (Payment)',
      align: 'right',
      numeric: true,
      renderCell: (r) =>
        r.creditAmount > 0 ? escapeAnkeHtml(formatInrAmount(r.creditAmount)) : '—',
    },
    {
      key: 'status',
      label: 'Status',
      renderCell: (r) =>
        r.isReconciledAsOfCutoff
          ? '<span class="anke-brs-status-text is-reconciled">Reconciled</span>'
          : '<span class="anke-brs-status-text is-pending">Unreconciled</span>',
    },
  ];

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Banking & BRS',
      items: [
        {
          id: 'brs-select-bank',
          label: 'Select Bank Account',
          shortcut: 'Bank',
          onClick: () => openBankAccountSelectorDrawer(),
        },
        {
          id: 'brs-import-stmt',
          label: 'Import Bank Statement',
          shortcut: 'CSV',
          active: statementPanelOpen,
          onClick: () => {
            statementPanelOpen = !statementPanelOpen;
            renderScreen();
          },
        },
        {
          id: 'brs-unrec',
          label: 'Unreconciled Only',
          active: !showReconciled,
          onClick: () => {
            showReconciled = false;
            renderScreen();
          },
        },
        {
          id: 'brs-all',
          label: 'Include Reconciled',
          active: showReconciled,
          onClick: () => {
            showReconciled = true;
            renderScreen();
          },
        },
      ],
    },
  ];

  const renderScreen = (): void => {
    if (destroyed || !dataset) return;
    if (vTable) {
      vTable.destroy();
      vTable = null;
    }
    if (stmtDrawerHandle) {
      stmtDrawerHandle.destroy();
      stmtDrawerHandle = null;
    }
    kbController?.destroy();
    kbController = null;

    const effectiveRows = computeEffectiveRows();
    const periodRows = effectiveRows.filter(
      (r) => r.voucherDate >= dataset!.fromDate && r.voucherDate <= dataset!.toDate
    );
    visibleRows = showReconciled
      ? periodRows
      : periodRows.filter((r) => !r.isReconciledAsOfCutoff);
    if (activeRowIndex >= visibleRows.length) {
      activeRowIndex = Math.max(0, visibleRows.length - 1);
    }

    const summary = computeLiveSummary();
    const mainHtml = renderBankReconciliationScreenHtml({
      bankLedger: dataset.activeBankLedger,
      summary,
      fromDate: dataset.fromDate,
      toDate: dataset.toDate,
      showReconciled,
      visibleCount: visibleRows.length,
      dirtyCount: pendingEdits.size,
      statementPanelOpen,
    });

    shell = renderAnkeShell({
      container,
      screenBadge: 'BANK RECONCILIATION (BRS)',
      screenTitle: companyName,
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>${escapeAnkeHtml(
        dataset.activeBankLedger?.name || 'No Bank Selected'
      )}</span>`,
      topbarShortcuts: [
        {
          id: 'brs-bank',
          label: 'Bank A/c',
          shortcut: 'F4',
          variant: 'topbar',
          onClick: () => openBankAccountSelectorDrawer(),
        },
        {
          id: 'brs-period',
          label: 'Period',
          shortcut: 'Alt+F2',
          variant: 'topbar',
          onClick: () => container.querySelector<HTMLInputElement>('#anke-brs-from-date')?.focus(),
        },
        {
          id: 'brs-print',
          label: 'Print',
          shortcut: 'Ctrl+P',
          variant: 'topbar',
          onClick: () => {
            if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
          },
        },
      ],
      sidebarSections: [],
      mainHtml,
      footerLeftHtml:
        '<span>↑/↓: Navigate · Enter: Next/Open · Bank Date: 5, 5-12, +/- · Ctrl+A: Save BRS · F2/Alt+F2: Period · Alt+E: CSV · Esc: Back</span>',
      footerSummaryHtml: summary
        ? `<span>As per Bank: <strong class="anke-num">${escapeAnkeHtml(
            formatBalanceWithSide(summary.balanceAsPerBank)
          )}</strong></span>`
        : '',
      footerActions: [
        {
          id: 'brs-back',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
        {
          id: 'brs-save',
          label: pendingEdits.size > 0 ? `Save BRS (${pendingEdits.size}) (Ctrl+A)` : 'Save BRS (Ctrl+A)',
          variant: 'primary',
          onClick: () => void savePendingChanges(),
        },
      ],
    });

    const railActions: AnkeMagicRailAction[] = buildSidebarSections().flatMap((sec) =>
      sec.items.map((item) => ({
        id: item.id,
        shortcut: item.shortcut || '•',
        label: item.label,
        active: item.active,
        onClick: item.onClick,
      }))
    );
    setAnkeMagicRailReportActions('Bank Reconciliation', railActions);

    const mainEl = shell.mainEl;
    if (mainEl) {
      mainEl.querySelector('[data-brs-action="select-bank"]')?.addEventListener('click', () => {
        openBankAccountSelectorDrawer();
      });
      mainEl.querySelector('[data-brs-action="create-bank-ledger"]')?.addEventListener('click', () => {
        void triggerCreateBankLedger();
      });
      mainEl.querySelector('[data-brs-action="export-csv"]')?.addEventListener('click', () => {
        triggerCsvExport();
      });
      mainEl.querySelector('[data-brs-action="save-brs"]')?.addEventListener('click', () => {
        void savePendingChanges();
      });
      mainEl
        .querySelector('[data-brs-action="toggle-statement-import"]')
        ?.addEventListener('click', () => {
          statementPanelOpen = !statementPanelOpen;
          renderScreen();
        });

      mainEl.querySelectorAll<HTMLButtonElement>('[data-brs-toggle-reconciled]').forEach((btn) => {
        btn.addEventListener('click', () => {
          showReconciled = btn.dataset.brsToggleReconciled === 'true';
          renderScreen();
        });
      });

      const fromInput = mainEl.querySelector<HTMLInputElement>('#anke-brs-from-date');
      const toInput = mainEl.querySelector<HTMLInputElement>('#anke-brs-to-date');
      fromInput?.addEventListener('change', () => {
        const parsed = parseStatementDateToIso(fromInput.value, dataset?.fromDate, fyKey);
        if (parsed) {
          fromDate = parsed;
          void reloadData();
        }
      });
      toInput?.addEventListener('change', () => {
        const parsed = parseStatementDateToIso(toInput.value, dataset?.toDate, fyKey);
        if (parsed) {
          toDate = parsed;
          void reloadData();
        }
      });

      if (statementPanelOpen && dataset.activeBankLedger) {
        const stmtHost = mainEl.querySelector<HTMLElement>('[data-brs-statement-host]');
        if (stmtHost) {
          stmtDrawerHandle = openBankStatementImportDrawer(stmtHost, {
            companyId,
            companyName,
            bankLedger: dataset.activeBankLedger,
            bookRows: effectiveRows,
            allLedgers: dataset.allLedgers,
            groups: dataset.groups,
            vault,
            accountingEngine: options.accountingEngine,
            fyKey,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
            role: options.role,
            userName: options.userName,
            ownerPinOverrideVerified: options.ownerPinOverrideVerified,
            referenceTodayIso,
            silentToast: options.silentToast,
            onApplied: async () => {
              pendingEdits.clear();
              await reloadData();
            },
            onClose: () => {
              statementPanelOpen = false;
              renderScreen();
            },
          });
        }
      }

      const vtableHost = mainEl.querySelector<HTMLElement>('[data-brs-vtable-host]');
      if (vtableHost && dataset.activeBankLedger) {
        vTable = createVirtualScrollTable<AnkeBrsEntryRow>(vtableHost, {
          items: visibleRows,
          columns,
          rowHeight: 40,
          viewportHeight: 390,
          initialActiveIndex: activeRowIndex,
          ariaLabel: 'Anke Cloud OS Bank Reconciliation Statement',
          emptyTitle: showReconciled
            ? 'No Bank Transactions in This Period'
            : 'All Bank Entries Are Reconciled',
          emptySubtitle: showReconciled
            ? 'Record an F4 Contra, F5 Payment, or F6 Receipt using this Bank account, or import a bank statement CSV.'
            : 'Every book transaction up to the cut-off date has a Bank Date. Toggle "Include Reconciled Entries" to inspect cleared items.',
          emptyActionLabel: showReconciled ? 'Import Bank Statement' : 'Include Reconciled Entries',
          onEmptyAction: () => {
            if (showReconciled) {
              statementPanelOpen = true;
            } else {
              showReconciled = true;
            }
            renderScreen();
          },
          onActiveIndexChange: (idx) => {
            activeRowIndex = idx;
          },
          onSelectRow: (item) => {
            options.onOpenVoucher?.(item.voucherId, item.voucherType);
          },
          onAlterRow: (item) => {
            options.onOpenVoucher?.(item.voucherId, item.voucherType);
          },
          onEscape: () => options.onEscape?.(),
        });

        // Delegate inline Bank Date input commits (Rule 22 smart date shorthand)
        vtableHost.addEventListener('change', (ev: Event) => {
          const target = ev.target as HTMLInputElement | null;
          if (!target || !target.dataset.brsBankDate) return;
          stageBankDate(target.dataset.brsBankDate, target.value);
        });
      }
    }

    kbController = attachUniversalAnkeKeyboard(container, {
      screenName: 'Bank Reconciliation Statement (BRS)',
      companyId,
      isLeftDrawerOpen: () => Boolean(bankDrawerHandle),
      moveDrawerHighlight: (delta) => {
        if (!bankDrawerHandle) return false;
        bankDrawerHandle.moveHighlight(delta);
        return true;
      },
      selectDrawerHighlight: () => {
        if (!bankDrawerHandle) return false;
        bankDrawerHandle.selectActive();
        return true;
      },
      onSave: () => void savePendingChanges(),
      onDateShortcut: () => container.querySelector<HTMLInputElement>('#anke-brs-to-date')?.focus(),
      onPeriodShortcut: () => container.querySelector<HTMLInputElement>('#anke-brs-from-date')?.focus(),
      onCreateMaster: () => void triggerCreateBankLedger(),
      onPrint: () => {
        if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
      },
      onEscape: () => {
        if (bankDrawerHandle) {
          closeBankSelectorDrawer();
        } else if (statementPanelOpen) {
          statementPanelOpen = false;
          renderScreen();
        } else {
          options.onEscape?.();
        }
      },
      getCurrentIsoDate: () => dataset?.toDate || referenceTodayIso,
      getFyStart: () => fyKey,
    });
  };

  const reloadData = async (): Promise<void> => {
    dataset = await loadBankReconciliationData(companyId, selectedBankId || undefined, {
      vault,
      fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      referenceTodayIso,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
    });
    if (dataset.activeBankLedger) {
      selectedBankId = dataset.activeBankLedger.id;
    }
    fromDate = dataset.fromDate;
    toDate = dataset.toDate;
    renderScreen();
  };

  const selectBankLedger = async (bankLedgerId: string): Promise<void> => {
    pendingEdits.clear();
    selectedBankId = bankLedgerId;
    await reloadData();
  };

  const setPeriod = async (nextFrom: string, nextTo: string): Promise<void> => {
    fromDate = normalizeIsoDateStrict(nextFrom) || fromDate;
    toDate = normalizeIsoDateStrict(nextTo) || toDate;
    await reloadData();
  };

  await reloadData();

  return {
    refresh: reloadData,
    selectBankLedger,
    setShowReconciled: (show) => {
      showReconciled = show;
      renderScreen();
    },
    setPeriod,
    getSummary: () => computeLiveSummary(),
    getVisibleRows: () => [...visibleRows],
    setPendingBankDate: stageBankDate,
    savePendingChanges,
    openStatementImport: () => {
      statementPanelOpen = true;
      renderScreen();
    },
    destroy: () => {
      destroyed = true;
      closeBankSelectorDrawer();
      clearAnkeMagicRailReportActions();
      stmtDrawerHandle?.destroy();
      vTable?.destroy();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}
