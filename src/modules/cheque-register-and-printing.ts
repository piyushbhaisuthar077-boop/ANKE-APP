/**
 * ============================================================================
 * ANKE CLOUD OS — CHEQUE REGISTER, PDC MATURITY TRACKER,
 *                 CHEQUE BOUNCE REVERSAL & CTS-2010 CHEQUE PRINTING
 * ============================================================================
 * Domain 7 (Part 2): Isolated Banking Instruments & Print Calibration Module
 *
 * Strictly enforces PROJECT_ARCHITECTURE.md Rules:
 *  - Rule 1 & 100 : Unified Workspace Shell + Full-Width Canvas + Left-Overlay
 *                   Bank Account & Status Filter Drawer
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory,
 *                   #333333 Charcoal, #800000 Maroon, #D4AF37 Gold focus ring)
 *  - Rule 3       : Universal 4-way keyboard engine (↑/↓, ←/→, Enter, Alt+C,
 *                   Ctrl+P, Esc) plus 1-key [R] Regularize PDC & [B] Bounce
 *  - Rule 4 & 10  : Audited Double-Entry Bounce Reversal restoring party
 *                   Bill-by-Bill receivable/payable balances (`bill-by-bill-engine`)
 *  - Rule 18      : Virtual-scrolled Cheque Register (`createVirtualScrollTable`)
 *  - Rule 26      : Non-blocking 2-second Toast confirmations
 *  - Rule 28 & 32 : Automatic voucher numbering & `validateVoucherDateLock`
 *  - Rule 33      : Post-Dated Cheque (`PDC`) maturity countdown & regularization
 *  - Rule 56      : Multi-book cheque leaf lifecycle, CTS-2010 mm-offset print
 *                   calibration, and RBI Bank Positive Pay (`PPS`) CSV export
 *  - Rule 62 & 67 : AES-256 encrypted `masters.anke` & `vouchers_YYYY_YY.anke`
 *                   + tamper-proof `edit_log.anke` (`appendTamperProofEditLog`)
 *  - Rule 91      : Strict XSS & CSV formula-injection neutralization (`=+-@`)
 *
 * 100% Original Anke Cloud OS Naming. Zero external brand references.
 * ============================================================================
 */

import {
  AnkeMastersFile,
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
  roundToPaise,
  sanitizeCsvCell,
  sanitizeTextInput,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeSidebarSection,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  renderAnkeShell,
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
  saveLedgerMaster,
  validateChequeBookRange,
} from './ledger-master';
import {
  AnkeAccountingVoucherDraft,
  AnkePersistedAccountingVoucher,
  createEmptyAccountingVoucherLine,
  createInitialAccountingVoucherDraft,
  isBankLedger,
  saveAccountingVoucher,
} from './accounting-vouchers';
import { AnkeBillAllocationItem, diffCalendarDays } from './bill-by-bill-engine';
import { getEligibleBankLedgers } from './bank-reconciliation-brs';
import {
  AnkeUserRole,
  getActiveCompanyRole,
  getLocalTodayIso,
  normalizeIsoDateStrict,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';

// ============================================================================
// 1. Types & Constants
// ============================================================================

export type AnkeChequeLeafStatus =
  | 'AVAILABLE'
  | 'ISSUED_UNRECONCILED'
  | 'RECONCILED'
  | 'PDC'
  | 'CANCELLED'
  | 'BOUNCED';

export type AnkeChequeRegisterFilterStatus = 'ALL' | AnkeChequeLeafStatus;

export const ANKE_CHEQUE_STATUS_LABELS: Record<AnkeChequeLeafStatus, string> = Object.freeze({
  AVAILABLE: 'Available (Blank)',
  ISSUED_UNRECONCILED: 'Issued / Unreconciled',
  RECONCILED: 'Reconciled (Cleared)',
  PDC: 'Post-Dated (PDC)',
  CANCELLED: 'Cancelled / Spoiled',
  BOUNCED: 'Bounced / Dishonoured',
});

export const POSITIVE_PAY_DEFAULT_THRESHOLD_INR = 50000;
const MAX_LEAVES_PER_CHEQUE_BOOK = 2000;

export interface AnkeChequeBookRange {
  id: string;
  bankLedgerId: string;
  bookName: string;
  chequeFrom: string;
  chequeTo: string;
  totalLeaves: number;
  digitsWidth: number;
  createdAt: string;
  isActive: boolean;
  isLegacyLedgerRange?: boolean;
}

export interface AnkeChequeLeafManualState {
  bankLedgerId: string;
  chequeNo: string;
  status: 'CANCELLED' | 'BOUNCED';
  reason: string;
  updatedAt: string;
  updatedBy: string;
  bounceDate?: string;
  originalVoucherId?: string;
  reversalVoucherId?: string;
  reversalVoucherNo?: string;
  returnChargesVoucherId?: string;
  returnChargesAmount?: number;
}

export interface AnkeCtsChequePrintConfig {
  bankLedgerId: string;
  chequeWidthMm: number;
  chequeHeightMm: number;
  payeeXMm: number;
  payeeYMm: number;
  dateXMm: number;
  dateYMm: number;
  dateBoxGapMm: number;
  wordsLine1XMm: number;
  wordsLine1YMm: number;
  wordsLine2XMm: number;
  wordsLine2YMm: number;
  figuresXMm: number;
  figuresYMm: number;
  acPayeeXMm: number;
  acPayeeYMm: number;
  defaultAcPayee: boolean;
  updatedAt?: string;
}

export interface AnkeChequeRegistryStore {
  chequeBooks: AnkeChequeBookRange[];
  leafOverrides: Record<string, AnkeChequeLeafManualState>;
  printConfigs: Record<string, AnkeCtsChequePrintConfig>;
}

export interface AnkeChequeLeafRecord {
  leafKey: string;
  bankLedgerId: string;
  bankLedgerName: string;
  chequeNo: string;
  bookId: string;
  bookName: string;
  status: AnkeChequeLeafStatus;
  statusLabel: string;
  direction: 'ISSUED' | 'RECEIVED' | 'BLANK';
  isOutOfRange: boolean;
  voucherId: string;
  voucherNo: string;
  voucherType: string;
  voucherDate: string;
  instrumentDate: string;
  pdcDueDate: string;
  /** Positive = days remaining until maturity; 0 = due today; negative = matured N days ago. */
  daysUntilMaturity: number | null;
  maturityLabel: string;
  bankDate: string;
  partyLedgerId: string;
  partyName: string;
  amount: number;
  narration: string;
  reason: string;
  reversalVoucherId?: string;
  reversalVoucherNo?: string;
}

export interface AnkeChequeRegisterSummary {
  totalLeaves: number;
  availableCount: number;
  issuedUnreconciledCount: number;
  reconciledCount: number;
  pdcCount: number;
  cancelledCount: number;
  bouncedCount: number;
  issuedUnreconciledAmount: number;
  pdcAmount: number;
  positivePayEligibleCount: number;
}

export interface AnkeChequeVaultOptions {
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

export interface NextAvailableChequeLeafResult {
  available: boolean;
  chequeNo: string | null;
  bookId?: string;
  bookName?: string;
  remainingCount: number;
}

export interface ValidateChequeNumberResult {
  valid: boolean;
  normalizedChequeNo: string;
  isDuplicate: boolean;
  isOutOfRange: boolean;
  existingStatus?: AnkeChequeLeafStatus;
  existingVoucherNo?: string;
  warning?: string;
  error?: string;
}

export interface RegisterChequeBookInput {
  bookName?: string;
  chequeFrom: string;
  chequeTo: string;
}

export interface RegisterChequeBookResult {
  success: boolean;
  book?: AnkeChequeBookRange;
  error?: string;
}

export interface MarkChequeCancelledResult {
  success: boolean;
  leafState?: AnkeChequeLeafManualState;
  error?: string;
}

export interface RegularizePdcOptions extends AnkeChequeVaultOptions {
  regularizeDate?: string;
}

export interface RegularizePdcResult {
  success: boolean;
  voucher?: AnkeVoucherRecord;
  regularizedDate?: string;
  error?: string;
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface ProcessChequeBounceOptions extends AnkeChequeVaultOptions {
  bounceDate?: string;
  bounceReason?: string;
  returnChargesAmount?: number;
  returnChargesLedgerId?: string;
  recoverChargesFromParty?: boolean;
}

export interface ProcessChequeBounceResult {
  success: boolean;
  reversalVoucher?: AnkePersistedAccountingVoucher;
  returnChargesVoucher?: AnkePersistedAccountingVoucher;
  restoredBillRefs: string[];
  bouncedChequeNo?: string;
  error?: string;
  errors?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface PositivePayExportOptions {
  thresholdAmount?: number;
  includeReconciled?: boolean;
  companyName?: string;
}

export interface PositivePayExportResult {
  csv: string;
  rowCount: number;
  totalAmount: number;
  thresholdAmount: number;
  filename: string;
}

export interface AnkeChequePrintData {
  bankLedgerId: string;
  bankLedgerName: string;
  chequeNo: string;
  payeeName: string;
  chequeDateIso: string;
  amount: number;
  acPayeeOnly: boolean;
}

export interface OpenChequePrintPreviewOptions extends AnkeChequeVaultOptions {
  companyId: string;
  chequeData: AnkeChequePrintData;
  initialConfig?: Partial<AnkeCtsChequePrintConfig>;
  onConfigSaved?: (config: AnkeCtsChequePrintConfig) => void;
  onClose?: () => void;
}

export interface AnkeChequePrintPreviewHandle {
  getConfig: () => AnkeCtsChequePrintConfig;
  updateConfig: (patch: Partial<AnkeCtsChequePrintConfig>) => void;
  saveConfig: () => Promise<boolean>;
  printNow: () => void;
  destroy: () => void;
}

export interface OpenChequeRegisterOptions extends AnkeChequeVaultOptions {
  companyId?: string;
  companyName?: string;
  initialBankLedgerId?: string;
  initialStatusFilter?: AnkeChequeRegisterFilterStatus;
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onEscape?: () => void;
}

export interface AnkeChequeRegisterHandle {
  refresh: () => Promise<void>;
  selectBankLedger: (bankLedgerId: string) => Promise<void>;
  setStatusFilter: (status: AnkeChequeRegisterFilterStatus) => void;
  getSummary: () => AnkeChequeRegisterSummary;
  getVisibleLeaves: () => AnkeChequeLeafRecord[];
  exportPositivePay: (opts?: PositivePayExportOptions) => PositivePayExportResult | null;
  destroy: () => void;
}

// ============================================================================
// 2. Formatting, Normalization & Indian Lakhs/Crores Amount-in-Words Engine
// ============================================================================

export function createDefaultCtsPrintConfig(bankLedgerId: string): AnkeCtsChequePrintConfig {
  return {
    bankLedgerId,
    chequeWidthMm: 202,
    chequeHeightMm: 92,
    payeeXMm: 22,
    payeeYMm: 22,
    dateXMm: 147,
    dateYMm: 8,
    dateBoxGapMm: 0.9,
    wordsLine1XMm: 30,
    wordsLine1YMm: 34,
    wordsLine2XMm: 18,
    wordsLine2YMm: 43,
    figuresXMm: 152,
    figuresYMm: 38,
    acPayeeXMm: 8,
    acPayeeYMm: 12,
    defaultAcPayee: true,
  };
}

function formatInrAmount(value: number): string {
  const safe = Number.isFinite(value) ? roundToPaise(Math.abs(value)) : 0;
  return `₹ ${safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatIndianFiguresWithoutSymbol(value: number): string {
  const safe = Number.isFinite(value) ? roundToPaise(Math.abs(value)) : 0;
  return `${safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}/-`;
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

function normalizeChequeNo(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '');
}

function canonicalChequeNumericKey(raw: unknown): string {
  const clean = normalizeChequeNo(raw);
  if (/^\d+$/.test(clean)) {
    return String(BigInt(clean));
  }
  return clean.toUpperCase();
}

function buildLeafOverrideKey(bankLedgerId: string, chequeNo: string): string {
  return `${bankLedgerId}::${canonicalChequeNumericKey(chequeNo)}`;
}

const ONES_WORDS = [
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

const TENS_WORDS = [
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

function twoDigitsToWords(n: number): string {
  if (n <= 0) return '';
  if (n < 20) return ONES_WORDS[n];
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return ones > 0 ? `${TENS_WORDS[tens]} ${ONES_WORDS[ones]}` : TENS_WORDS[tens];
}

function threeDigitsToWords(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(`${ONES_WORDS[hundreds]} Hundred`);
  if (rem > 0) parts.push(twoDigitsToWords(rem));
  return parts.join(' ');
}

function integerToIndianWords(num: number): string {
  if (num <= 0) return 'Zero';
  const parts: string[] = [];
  const crores = Math.floor(num / 10_000_000);
  const afterCrores = num % 10_000_000;
  const lakhs = Math.floor(afterCrores / 100_000);
  const afterLakhs = afterCrores % 100_000;
  const thousands = Math.floor(afterLakhs / 1000);
  const hundreds = afterLakhs % 1000;

  if (crores > 0) {
    parts.push(`${crores >= 100 ? integerToIndianWords(crores) : twoDigitsToWords(crores)} Crore`);
  }
  if (lakhs > 0) parts.push(`${twoDigitsToWords(lakhs)} Lakh`);
  if (thousands > 0) parts.push(`${twoDigitsToWords(thousands)} Thousand`);
  if (hundreds > 0) parts.push(threeDigitsToWords(hundreds));

  return parts.join(' ');
}

/**
 * Converts a monetary amount into official Indian Lakhs/Crores cheque wording.
 * Example: `125450.75` → `"Rupees One Lakh Twenty Five Thousand Four Hundred Fifty and Seventy Five Paise Only"`.
 */
export function convertAmountToIndianWords(amount: number): string {
  const rounded = roundToPaise(Math.abs(Number(amount) || 0));
  const totalPaise = Math.round(rounded * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const rupeeWords = integerToIndianWords(rupees);
  if (paise > 0) {
    return `Rupees ${rupeeWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `Rupees ${rupeeWords} Only`;
}

function splitWordsIntoTwoChequeLines(words: string, maxFirstLineChars = 54): [string, string] {
  const clean = String(words || '').trim();
  if (clean.length <= maxFirstLineChars) return [clean, ''];
  const tokens = clean.split(/\s+/);
  let line1 = '';
  let splitIdx = tokens.length;
  for (let i = 0; i < tokens.length; i += 1) {
    const candidate = line1 ? `${line1} ${tokens[i]}` : tokens[i];
    if (candidate.length > maxFirstLineChars && line1.length > 0) {
      splitIdx = i;
      break;
    }
    line1 = candidate;
  }
  const line2 = tokens.slice(splitIdx).join(' ');
  return [line1, line2];
}

function formatDateDigitsForCts(isoDate: string): string[] {
  const clean = normalizeIsoDateStrict(isoDate);
  if (!clean) return [' ', ' ', ' ', ' ', ' ', ' ', ' ', ' '];
  const [y, m, d] = clean.split('-');
  return `${d}${m}${y}`.split('');
}

// ============================================================================
// 3. Encrypted `masters.anke` Cheque Registry Persistence (Rule 67)
// ============================================================================

function normalizeChequeRegistryStore(raw: unknown): AnkeChequeRegistryStore {
  if (!raw || typeof raw !== 'object') {
    return { chequeBooks: [], leafOverrides: {}, printConfigs: {} };
  }
  const obj = raw as Record<string, unknown>;
  const chequeBooks = Array.isArray(obj.chequeBooks)
    ? (obj.chequeBooks.filter((b) => b && typeof b === 'object') as AnkeChequeBookRange[])
    : [];
  const leafOverrides =
    obj.leafOverrides && typeof obj.leafOverrides === 'object'
      ? { ...(obj.leafOverrides as Record<string, AnkeChequeLeafManualState>) }
      : {};
  const printConfigs =
    obj.printConfigs && typeof obj.printConfigs === 'object'
      ? { ...(obj.printConfigs as Record<string, AnkeCtsChequePrintConfig>) }
      : {};
  return { chequeBooks, leafOverrides, printConfigs };
}

async function loadMastersAndChequeRegistry(
  companyId: string,
  options: AnkeChequeVaultOptions = {}
): Promise<{
  mastersFile: AnkeMastersFile;
  registry: AnkeChequeRegistryStore;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const loaded = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const mastersFile: AnkeMastersFile = loaded
    ? { ...loaded }
    : {
        schemaVersion: 1,
        companyId: safeId,
        groups: [],
        ledgers: [],
        costCenters: [],
        taxSlabs: [],
        priceLists: [],
        updatedAt: new Date().toISOString(),
      };
  const registry = normalizeChequeRegistryStore(mastersFile.chequeRegistry);
  return { mastersFile, registry };
}

async function saveChequeRegistryToMasters(
  companyId: string,
  mastersFile: AnkeMastersFile,
  registry: AnkeChequeRegistryStore,
  options: AnkeChequeVaultOptions = {}
): Promise<void> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const nextMasters: AnkeMastersFile = {
    ...mastersFile,
    schemaVersion: mastersFile.schemaVersion ?? 1,
    companyId: safeId,
    chequeRegistry: registry,
    updatedAt: new Date().toISOString(),
  };
  await vault.saveVaultPartition(safeId, 'masters', nextMasters, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });
}

function getBooksForBankLedger(
  bankLedger: AnkeLedgerMasterRecord,
  registry: AnkeChequeRegistryStore
): AnkeChequeBookRange[] {
  const books = registry.chequeBooks
    .filter((b) => b.bankLedgerId === bankLedger.id && b.isActive !== false)
    .map((b) => ({ ...b }));

  // Auto-include ledger-level chequeFrom..chequeTo if configured on Bank Master
  const legacyFrom = normalizeChequeNo(bankLedger.chequeFrom);
  const legacyTo = normalizeChequeNo(bankLedger.chequeTo);
  if (legacyFrom && legacyTo && /^\d+$/.test(legacyFrom) && /^\d+$/.test(legacyTo)) {
    const exists = books.some(
      (b) =>
        canonicalChequeNumericKey(b.chequeFrom) === canonicalChequeNumericKey(legacyFrom) &&
        canonicalChequeNumericKey(b.chequeTo) === canonicalChequeNumericKey(legacyTo)
    );
    if (!exists) {
      const start = BigInt(legacyFrom);
      const end = BigInt(legacyTo);
      if (end >= start) {
        const count = Number(end - start + 1n);
        books.unshift({
          id: `CHQBOOK_MASTER_${bankLedger.id}`,
          bankLedgerId: bankLedger.id,
          bookName: `Primary Cheque Book (${legacyFrom}–${legacyTo})`,
          chequeFrom: legacyFrom,
          chequeTo: legacyTo,
          totalLeaves: Math.min(count, MAX_LEAVES_PER_CHEQUE_BOOK),
          digitsWidth: Math.max(legacyFrom.length, legacyTo.length, 6),
          createdAt: bankLedger.createdAt || new Date().toISOString(),
          isActive: true,
          isLegacyLedgerRange: true,
        });
      }
    }
  }

  return books;
}

/**
 * Registers a new cheque book range (`chequeFrom` – `chequeTo`) for a bank ledger
 * inside encrypted `masters.anke`, checking format and overlap, and logs to `edit_log.anke`.
 */
export async function registerChequeBookRange(
  companyId: string,
  bankLedgerId: string,
  input: RegisterChequeBookInput,
  options: AnkeChequeVaultOptions = {}
): Promise<RegisterChequeBookResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;

  const fromClean = normalizeChequeNo(input.chequeFrom);
  const toClean = normalizeChequeNo(input.chequeTo);
  const rangeValidation = validateChequeBookRange(fromClean, toClean);
  if (!rangeValidation.valid) {
    return { success: false, error: rangeValidation.error || 'Invalid cheque book range.' };
  }
  if (!fromClean || !toClean) {
    return { success: false, error: 'Both Cheque From and Cheque To numbers are required.' };
  }

  const startNum = BigInt(fromClean);
  const endNum = BigInt(toClean);
  const leafCount = Number(endNum - startNum + 1n);
  if (leafCount <= 0 || leafCount > MAX_LEAVES_PER_CHEQUE_BOOK) {
    return {
      success: false,
      error: `Cheque book range must contain between 1 and ${MAX_LEAVES_PER_CHEQUE_BOOK} leaves.`,
    };
  }

  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const bankLedger = ledgers.find((l) => l.id === bankLedgerId);
  if (!bankLedger || !isBankLedger(bankLedger, groups)) {
    return { success: false, error: 'Selected ledger is not a Bank or Bank OD account.' };
  }

  const { mastersFile, registry } = await loadMastersAndChequeRegistry(safeId, options);
  const existingBooks = getBooksForBankLedger(bankLedger, registry);
  for (const existing of existingBooks) {
    const exStart = BigInt(existing.chequeFrom);
    const exEnd = BigInt(existing.chequeTo);
    const overlaps = startNum <= exEnd && endNum >= exStart;
    if (overlaps) {
      return {
        success: false,
        error: `Cheque range ${fromClean}–${toClean} overlaps existing book "${existing.bookName}" (${existing.chequeFrom}–${existing.chequeTo}).`,
      };
    }
  }

  const width = Math.max(fromClean.length, toClean.length, 6);
  const paddedFrom = fromClean.padStart(width, '0');
  const paddedTo = toClean.padStart(width, '0');
  const bookName = sanitizeTextInput(
    input.bookName || `Cheque Book ${paddedFrom}–${paddedTo}`,
    100
  );

  const newBook: AnkeChequeBookRange = {
    id: `CHQBOOK_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    bankLedgerId: bankLedger.id,
    bookName,
    chequeFrom: paddedFrom,
    chequeTo: paddedTo,
    totalLeaves: leafCount,
    digitsWidth: width,
    createdAt: new Date().toISOString(),
    isActive: true,
  };

  registry.chequeBooks.push(newBook);
  await saveChequeRegistryToMasters(safeId, mastersFile, registry, options);

  await appendTamperProofEditLog(
    safeId,
    {
      action: 'CREATE',
      entityType: 'CHEQUE_BOOK',
      entityId: newBook.id,
      userName,
      role,
      note: `Registered cheque book ${bookName} (${leafCount} leaves) for ${bankLedger.name}.`,
      beforeSnapshot: null,
      afterSnapshot: newBook as unknown as Record<string, unknown>,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(`Registered cheque book ${paddedFrom}–${paddedTo} (${leafCount} leaves).`, 'success', 2000);
  }

  return { success: true, book: newBook };
}

// ============================================================================
// 4. Cheque Leaf Lifecycle Builder, Next Available Leaf & Duplicate Validator
// ============================================================================

function extractChequeVoucherInfo(
  voucher: AnkeVoucherRecord,
  bankLedgerId: string,
  ledgerMap: Map<string, AnkeLedgerMasterRecord>
): {
  touchesBank: boolean;
  isCheque: boolean;
  chequeNo: string;
  instrumentDate: string;
  pdcDueDate: string;
  isPostDated: boolean;
  bankDate: string;
  direction: 'ISSUED' | 'RECEIVED';
  amount: number;
  partyLedgerId: string;
  partyName: string;
  voucherTypeLabel: string;
} {
  const raw = voucher as Record<string, unknown>;
  const entries: AnkePostingEntry[] = Array.isArray(voucher.entries) ? voucher.entries : [];
  let bankDr = 0;
  let bankCr = 0;
  let touchesBank = false;
  let partyLedgerId = '';
  let partyName = '';

  for (const e of entries) {
    if (e.ledgerId === bankLedgerId) {
      touchesBank = true;
      const amt = roundToPaise(Math.abs(Number(e.amount) || 0));
      if (e.side === 'Dr') bankDr = roundToPaise(bankDr + amt);
      else bankCr = roundToPaise(bankCr + amt);
    } else if (!partyLedgerId && e.ledgerId) {
      partyLedgerId = e.ledgerId;
      partyName = e.ledgerName || ledgerMap.get(e.ledgerId)?.name || e.ledgerId;
    }
  }

  if (!touchesBank) {
    return {
      touchesBank: false,
      isCheque: false,
      chequeNo: '',
      instrumentDate: '',
      pdcDueDate: '',
      isPostDated: false,
      bankDate: '',
      direction: 'ISSUED',
      amount: 0,
      partyLedgerId: '',
      partyName: '',
      voucherTypeLabel: '',
    };
  }

  const lines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];
  let chequeNo = normalizeChequeNo(raw.instrumentNo || raw.chequeNo || '');
  let instrumentType = String(raw.instrumentType || raw.paymentMode || '').trim();
  let instrumentDate = normalizeIsoDateStrict(raw.instrumentDate) || '';

  for (const ln of lines) {
    const lnMode = String(ln.paymentMode || ln.instrumentType || '').trim();
    const lnNo = normalizeChequeNo(ln.instrumentNo || ln.chequeNo || '');
    const lnDate = normalizeIsoDateStrict(ln.instrumentDate) || '';
    if (!chequeNo && lnNo) chequeNo = lnNo;
    if (!instrumentType && lnMode) instrumentType = lnMode;
    if (!instrumentDate && lnDate) instrumentDate = lnDate;
  }

  const isCheque =
    instrumentType.toLowerCase() === 'cheque' ||
    Boolean(chequeNo && !/^utr|^neft|^rtgs|^upi|^imps/i.test(chequeNo));

  const brsMap = raw.bankReconciliation as Record<string, { bankDate?: string }> | undefined;
  const bankDate =
    normalizeIsoDateStrict(brsMap?.[bankLedgerId]?.bankDate) ||
    normalizeIsoDateStrict(raw.bankDate) ||
    '';

  const isPostDated = raw.isPostDated === true;
  const vchDate = normalizeIsoDateStrict(voucher.date) || '';
  const pdcDueDate = isPostDated
    ? normalizeIsoDateStrict(raw.pdcDate) || instrumentDate || vchDate
    : '';

  const direction: 'ISSUED' | 'RECEIVED' = bankCr > 0 ? 'ISSUED' : 'RECEIVED';
  const amount = bankCr > 0 ? bankCr : bankDr;
  const rawType = String(raw.voucherType || voucher.type || '').toUpperCase();
  const voucherTypeLabel =
    rawType === 'F5_PAYMENT' || rawType === 'PAYMENT'
      ? 'Payment'
      : rawType === 'F6_RECEIPT' || rawType === 'RECEIPT'
      ? 'Receipt'
      : rawType === 'F4_CONTRA' || rawType === 'CONTRA'
      ? 'Contra'
      : rawType || 'Voucher';

  return {
    touchesBank: true,
    isCheque,
    chequeNo,
    instrumentDate: instrumentDate || vchDate,
    pdcDueDate,
    isPostDated,
    bankDate,
    direction,
    amount,
    partyLedgerId,
    partyName: partyName || String(raw.partyLedgerName || 'Party'),
    voucherTypeLabel,
  };
}

function formatMaturityCountdown(daysUntil: number | null): string {
  if (daysUntil === null) return '—';
  if (daysUntil === 0) return 'Matures Today';
  if (daysUntil > 0) return `Due in ${daysUntil}d`;
  return `Matured ${Math.abs(daysUntil)}d ago`;
}

/**
 * Builds the complete list of cheque leaves (from configured cheque books plus
 * any out-of-range cheque vouchers and received PDCs) and summary counts for a bank.
 */
export function buildChequeLeavesForBank(params: {
  bankLedger: AnkeLedgerMasterRecord;
  vouchers: readonly AnkeVoucherRecord[];
  ledgerMap: Map<string, AnkeLedgerMasterRecord>;
  registry: AnkeChequeRegistryStore;
  referenceTodayIso: string;
}): {
  books: AnkeChequeBookRange[];
  leaves: AnkeChequeLeafRecord[];
  summary: AnkeChequeRegisterSummary;
} {
  const { bankLedger, vouchers, ledgerMap, registry, referenceTodayIso } = params;
  const todayIso = normalizeIsoDateStrict(referenceTodayIso) || getLocalTodayIso();
  const books = getBooksForBankLedger(bankLedger, registry);

  // Map cheque vouchers by canonical cheque number (for Issued cheques matching bank books)
  const issuedVoucherByCanon = new Map<
    string,
    { voucher: AnkeVoucherRecord; info: ReturnType<typeof extractChequeVoucherInfo> }
  >();
  const extraChequeVouchers: Array<{
    voucher: AnkeVoucherRecord;
    info: ReturnType<typeof extractChequeVoucherInfo>;
  }> = [];

  for (const v of vouchers) {
    if (!v) continue;
    const raw = v as Record<string, unknown>;
    const status = String(raw.status || 'active').toLowerCase();
    if (status === 'cancelled' || status === 'deleted' || status === 'optional' || status === 'memorandum') {
      continue;
    }
    if (raw.isBounceReversalVoucher === true) continue;

    const info = extractChequeVoucherInfo(v, bankLedger.id, ledgerMap);
    if (!info.touchesBank || !info.isCheque || !info.chequeNo) continue;

    if (info.direction === 'ISSUED') {
      const canon = canonicalChequeNumericKey(info.chequeNo);
      if (!issuedVoucherByCanon.has(canon)) {
        issuedVoucherByCanon.set(canon, { voucher: v, info });
      }
    } else {
      // Received cheques (especially Received PDCs and Bounced customer cheques)
      extraChequeVouchers.push({ voucher: v, info });
    }
  }

  const leaves: AnkeChequeLeafRecord[] = [];
  const coveredIssuedCanon = new Set<string>();

  // 1. Expand all configured cheque books for this bank
  for (const book of books) {
    if (!/^\d+$/.test(book.chequeFrom) || !/^\d+$/.test(book.chequeTo)) continue;
    const start = BigInt(book.chequeFrom);
    const end = BigInt(book.chequeTo);
    const maxEnd =
      end - start + 1n > BigInt(MAX_LEAVES_PER_CHEQUE_BOOK)
        ? start + BigInt(MAX_LEAVES_PER_CHEQUE_BOOK - 1)
        : end;
    const width = book.digitsWidth || Math.max(book.chequeFrom.length, book.chequeTo.length, 6);

    for (let num = start; num <= maxEnd; num += 1n) {
      const chequeNo = num.toString().padStart(width, '0');
      const canon = num.toString();
      const override = registry.leafOverrides[buildLeafOverrideKey(bankLedger.id, chequeNo)];
      const matched = issuedVoucherByCanon.get(canon);
      if (matched) coveredIssuedCanon.add(canon);

      let status: AnkeChequeLeafStatus = 'AVAILABLE';
      if (override?.status === 'BOUNCED') status = 'BOUNCED';
      else if (override?.status === 'CANCELLED') status = 'CANCELLED';
      else if (matched?.info.isPostDated) status = 'PDC';
      else if (matched?.info.bankDate) status = 'RECONCILED';
      else if (matched) status = 'ISSUED_UNRECONCILED';

      const pdcDue = matched?.info.pdcDueDate || '';
      const daysUntil = status === 'PDC' && pdcDue ? diffCalendarDays(todayIso, pdcDue) : null;

      leaves.push({
        leafKey: `${bankLedger.id}::${chequeNo}`,
        bankLedgerId: bankLedger.id,
        bankLedgerName: bankLedger.name,
        chequeNo,
        bookId: book.id,
        bookName: book.bookName,
        status,
        statusLabel: ANKE_CHEQUE_STATUS_LABELS[status],
        direction: matched ? 'ISSUED' : 'BLANK',
        isOutOfRange: false,
        voucherId: matched?.voucher.id || override?.originalVoucherId || '',
        voucherNo: matched ? String(matched.voucher.voucherNo || matched.voucher.id) : '',
        voucherType: matched?.info.voucherTypeLabel || '',
        voucherDate: matched ? normalizeIsoDateStrict(matched.voucher.date) || '' : '',
        instrumentDate: matched?.info.instrumentDate || '',
        pdcDueDate: pdcDue,
        daysUntilMaturity: daysUntil,
        maturityLabel: formatMaturityCountdown(daysUntil),
        bankDate: matched?.info.bankDate || '',
        partyLedgerId: matched?.info.partyLedgerId || '',
        partyName: matched?.info.partyName || '',
        amount: matched?.info.amount || 0,
        narration: matched ? String(matched.voucher.narration || '') : '',
        reason: override?.reason || '',
        reversalVoucherId: override?.reversalVoucherId,
        reversalVoucherNo: override?.reversalVoucherNo,
      });
    }
  }

  // 2. Append any Issued cheque vouchers outside configured cheque ranges
  issuedVoucherByCanon.forEach(({ voucher, info }, canon) => {
    if (coveredIssuedCanon.has(canon)) return;
    const override = registry.leafOverrides[buildLeafOverrideKey(bankLedger.id, info.chequeNo)];
    let status: AnkeChequeLeafStatus = 'ISSUED_UNRECONCILED';
    if (override?.status === 'BOUNCED') status = 'BOUNCED';
    else if (override?.status === 'CANCELLED') status = 'CANCELLED';
    else if (info.isPostDated) status = 'PDC';
    else if (info.bankDate) status = 'RECONCILED';

    const daysUntil =
      status === 'PDC' && info.pdcDueDate ? diffCalendarDays(todayIso, info.pdcDueDate) : null;

    leaves.push({
      leafKey: `${bankLedger.id}::OUT::${info.chequeNo}::${voucher.id}`,
      bankLedgerId: bankLedger.id,
      bankLedgerName: bankLedger.name,
      chequeNo: info.chequeNo,
      bookId: 'OUT_OF_RANGE',
      bookName: 'Outside Configured Range',
      status,
      statusLabel: ANKE_CHEQUE_STATUS_LABELS[status],
      direction: 'ISSUED',
      isOutOfRange: books.length > 0,
      voucherId: voucher.id,
      voucherNo: String(voucher.voucherNo || voucher.id),
      voucherType: info.voucherTypeLabel,
      voucherDate: normalizeIsoDateStrict(voucher.date) || '',
      instrumentDate: info.instrumentDate,
      pdcDueDate: info.pdcDueDate,
      daysUntilMaturity: daysUntil,
      maturityLabel: formatMaturityCountdown(daysUntil),
      bankDate: info.bankDate,
      partyLedgerId: info.partyLedgerId,
      partyName: info.partyName,
      amount: info.amount,
      narration: String(voucher.narration || ''),
      reason: override?.reason || '',
      reversalVoucherId: override?.reversalVoucherId,
      reversalVoucherNo: override?.reversalVoucherNo,
    });
  });

  // 3. Append Received Cheques (PDCs / Bounced / Unreconciled customer cheques)
  for (const { voucher, info } of extraChequeVouchers) {
    const override = registry.leafOverrides[buildLeafOverrideKey(bankLedger.id, info.chequeNo)];
    let status: AnkeChequeLeafStatus = 'ISSUED_UNRECONCILED';
    if (override?.status === 'BOUNCED') status = 'BOUNCED';
    else if (override?.status === 'CANCELLED') status = 'CANCELLED';
    else if (info.isPostDated) status = 'PDC';
    else if (info.bankDate) status = 'RECONCILED';

    const daysUntil =
      status === 'PDC' && info.pdcDueDate ? diffCalendarDays(todayIso, info.pdcDueDate) : null;

    leaves.push({
      leafKey: `${bankLedger.id}::RCV::${info.chequeNo}::${voucher.id}`,
      bankLedgerId: bankLedger.id,
      bankLedgerName: bankLedger.name,
      chequeNo: info.chequeNo,
      bookId: 'RECEIVED_CHEQUE',
      bookName: 'Customer Cheque (Received)',
      status,
      statusLabel: ANKE_CHEQUE_STATUS_LABELS[status],
      direction: 'RECEIVED',
      isOutOfRange: false,
      voucherId: voucher.id,
      voucherNo: String(voucher.voucherNo || voucher.id),
      voucherType: info.voucherTypeLabel,
      voucherDate: normalizeIsoDateStrict(voucher.date) || '',
      instrumentDate: info.instrumentDate,
      pdcDueDate: info.pdcDueDate,
      daysUntilMaturity: daysUntil,
      maturityLabel: formatMaturityCountdown(daysUntil),
      bankDate: info.bankDate,
      partyLedgerId: info.partyLedgerId,
      partyName: info.partyName,
      amount: info.amount,
      narration: String(voucher.narration || ''),
      reason: override?.reason || '',
      reversalVoucherId: override?.reversalVoucherId,
      reversalVoucherNo: override?.reversalVoucherNo,
    });
  }

  let availableCount = 0;
  let issuedUnreconciledCount = 0;
  let reconciledCount = 0;
  let pdcCount = 0;
  let cancelledCount = 0;
  let bouncedCount = 0;
  let issuedUnreconciledAmount = 0;
  let pdcAmount = 0;
  let positivePayEligibleCount = 0;

  for (const lf of leaves) {
    if (lf.status === 'AVAILABLE') availableCount += 1;
    else if (lf.status === 'ISSUED_UNRECONCILED') {
      issuedUnreconciledCount += 1;
      issuedUnreconciledAmount = roundToPaise(issuedUnreconciledAmount + lf.amount);
    } else if (lf.status === 'RECONCILED') reconciledCount += 1;
    else if (lf.status === 'PDC') {
      pdcCount += 1;
      pdcAmount = roundToPaise(pdcAmount + lf.amount);
    } else if (lf.status === 'CANCELLED') cancelledCount += 1;
    else if (lf.status === 'BOUNCED') bouncedCount += 1;

    if (
      lf.direction === 'ISSUED' &&
      (lf.status === 'ISSUED_UNRECONCILED' || lf.status === 'PDC') &&
      lf.amount >= POSITIVE_PAY_DEFAULT_THRESHOLD_INR
    ) {
      positivePayEligibleCount += 1;
    }
  }

  return {
    books,
    leaves,
    summary: {
      totalLeaves: leaves.length,
      availableCount,
      issuedUnreconciledCount,
      reconciledCount,
      pdcCount,
      cancelledCount,
      bouncedCount,
      issuedUnreconciledAmount,
      pdcAmount,
      positivePayEligibleCount,
    },
  };
}

async function loadBankChequeDataset(
  companyId: string,
  bankLedgerId?: string,
  options: AnkeChequeVaultOptions = {}
) {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const bankLedgers = getEligibleBankLedgers(ledgers, groups);
  const ledgerMap = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerMap.set(l.id, l);

  const { registry } = await loadMastersAndChequeRegistry(safeId, options);
  const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as AnkeVoucherRecord[])
    : [];

  const activeBankLedger =
    (bankLedgerId ? bankLedgers.find((b) => b.id === bankLedgerId) : null) ||
    bankLedgers[0] ||
    null;

  if (!activeBankLedger) {
    return {
      companyId: safeId,
      fyKey,
      referenceTodayIso,
      groups,
      ledgers,
      bankLedgers,
      registry,
      vouchers,
      activeBankLedger: null as AnkeLedgerMasterRecord | null,
      books: [] as AnkeChequeBookRange[],
      leaves: [] as AnkeChequeLeafRecord[],
      summary: {
        totalLeaves: 0,
        availableCount: 0,
        issuedUnreconciledCount: 0,
        reconciledCount: 0,
        pdcCount: 0,
        cancelledCount: 0,
        bouncedCount: 0,
        issuedUnreconciledAmount: 0,
        pdcAmount: 0,
        positivePayEligibleCount: 0,
      } as AnkeChequeRegisterSummary,
    };
  }

  const built = buildChequeLeavesForBank({
    bankLedger: activeBankLedger,
    vouchers,
    ledgerMap,
    registry,
    referenceTodayIso,
  });

  return {
    companyId: safeId,
    fyKey,
    referenceTodayIso,
    groups,
    ledgers,
    bankLedgers,
    registry,
    vouchers,
    activeBankLedger,
    books: built.books,
    leaves: built.leaves,
    summary: built.summary,
  };
}

/**
 * Returns the next sequential unused blank cheque leaf for `bankLedgerId`
 * (used by `F5: Payment` and `F4: Contra` cheque entry).
 */
export async function getNextAvailableChequeLeaf(
  companyId: string,
  bankLedgerId: string,
  options: AnkeChequeVaultOptions = {}
): Promise<NextAvailableChequeLeafResult> {
  const ds = await loadBankChequeDataset(companyId, bankLedgerId, options);
  if (!ds.activeBankLedger || ds.activeBankLedger.id !== bankLedgerId) {
    return { available: false, chequeNo: null, remainingCount: 0 };
  }
  const availableLeaves = ds.leaves.filter((lf) => lf.status === 'AVAILABLE');
  if (availableLeaves.length === 0) {
    return { available: false, chequeNo: null, remainingCount: 0 };
  }
  const first = availableLeaves[0];
  return {
    available: true,
    chequeNo: first.chequeNo,
    bookId: first.bookId,
    bookName: first.bookName,
    remainingCount: availableLeaves.length,
  };
}

/**
 * Validates a cheque number for `F5: Payment` and `F4: Contra` against configured
 * cheque book ranges (out-of-range check) and existing issued/cancelled/bounced leaves
 * (duplicate check).
 */
export async function validateChequeNumberForBank(
  companyId: string,
  bankLedgerId: string,
  chequeNo: string,
  options: AnkeChequeVaultOptions & { excludeVoucherId?: string } = {}
): Promise<ValidateChequeNumberResult> {
  const clean = normalizeChequeNo(chequeNo);
  if (!clean) {
    return {
      valid: false,
      normalizedChequeNo: '',
      isDuplicate: false,
      isOutOfRange: false,
      error: 'Enter a cheque leaf number.',
    };
  }

  const ds = await loadBankChequeDataset(companyId, bankLedgerId, options);
  const targetCanon = canonicalChequeNumericKey(clean);

  // Check duplicate / spoiled / bounced leaf
  const matchingLeaf = ds.leaves.find(
    (lf) =>
      lf.direction !== 'RECEIVED' &&
      canonicalChequeNumericKey(lf.chequeNo) === targetCanon &&
      (!options.excludeVoucherId || lf.voucherId !== options.excludeVoucherId)
  );

  if (matchingLeaf && matchingLeaf.status !== 'AVAILABLE') {
    const label = ANKE_CHEQUE_STATUS_LABELS[matchingLeaf.status];
    return {
      valid: false,
      normalizedChequeNo: clean,
      isDuplicate: true,
      isOutOfRange: matchingLeaf.isOutOfRange,
      existingStatus: matchingLeaf.status,
      existingVoucherNo: matchingLeaf.voucherNo || undefined,
      error: `Cheque #${clean} is already marked "${label}"${
        matchingLeaf.voucherNo ? ` (Voucher ${matchingLeaf.voucherNo})` : ''
      }.`,
    };
  }

  // Check configured cheque book range membership
  let isOutOfRange = false;
  if (ds.books.length > 0) {
    if (!/^\d+$/.test(clean)) {
      isOutOfRange = true;
    } else {
      const val = BigInt(clean);
      const inAnyBook = ds.books.some(
        (b) => val >= BigInt(b.chequeFrom) && val <= BigInt(b.chequeTo)
      );
      isOutOfRange = !inAnyBook;
    }
  }

  if (isOutOfRange) {
    return {
      valid: false,
      normalizedChequeNo: clean,
      isDuplicate: false,
      isOutOfRange: true,
      warning: `Cheque #${clean} falls outside configured cheque book ranges for ${
        ds.activeBankLedger?.name || 'this bank'
      }.`,
      error: `Cheque #${clean} is outside configured cheque book ranges for ${
        ds.activeBankLedger?.name || 'this bank'
      }.`,
    };
  }

  return {
    valid: true,
    normalizedChequeNo: matchingLeaf?.chequeNo || clean,
    isDuplicate: false,
    isOutOfRange: false,
  };
}

// ============================================================================
// 5. Mark Leaf Cancelled, PDC Maturity Regularization & Bounce Reversal
// ============================================================================

/**
 * Marks a blank or unpresented cheque leaf as `CANCELLED` (Spoiled/Voided) in
 * encrypted `masters.anke` and appends a tamper-proof audit entry in `edit_log.anke`.
 */
export async function markChequeLeafCancelled(
  companyId: string,
  bankLedgerId: string,
  chequeNo: string,
  reason: string,
  options: AnkeChequeVaultOptions = {}
): Promise<MarkChequeCancelledResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;
  const cleanNo = normalizeChequeNo(chequeNo);
  const cleanReason = sanitizeTextInput(reason || 'Spoiled / Cancelled Leaf', 180);

  if (!cleanNo) {
    return { success: false, error: 'Cheque number is required to mark leaf cancelled.' };
  }

  const ds = await loadBankChequeDataset(safeId, bankLedgerId, options);
  const existing = ds.leaves.find(
    (lf) => canonicalChequeNumericKey(lf.chequeNo) === canonicalChequeNumericKey(cleanNo)
  );
  if (existing?.status === 'RECONCILED') {
    return {
      success: false,
      error: `Cheque #${cleanNo} is already Reconciled (Cleared) in BRS and cannot be marked Cancelled.`,
    };
  }
  if (existing?.status === 'BOUNCED') {
    return {
      success: false,
      error: `Cheque #${cleanNo} is already marked Bounced / Dishonoured.`,
    };
  }

  const { mastersFile, registry } = await loadMastersAndChequeRegistry(safeId, options);
  const key = buildLeafOverrideKey(bankLedgerId, cleanNo);
  const leafState: AnkeChequeLeafManualState = {
    bankLedgerId,
    chequeNo: existing?.chequeNo || cleanNo,
    status: 'CANCELLED',
    reason: cleanReason,
    updatedAt: new Date().toISOString(),
    updatedBy: userName,
    originalVoucherId: existing?.voucherId || undefined,
  };
  registry.leafOverrides[key] = leafState;
  await saveChequeRegistryToMasters(safeId, mastersFile, registry, options);

  await appendTamperProofEditLog(
    safeId,
    {
      action: 'ALTER',
      entityType: 'CHEQUE_LEAF',
      entityId: key,
      userName,
      role,
      note: `Marked cheque #${leafState.chequeNo} as CANCELLED (${cleanReason}).`,
      beforeSnapshot: existing ? { status: existing.status, chequeNo: existing.chequeNo } : null,
      afterSnapshot: leafState as unknown as Record<string, unknown>,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(`Cheque #${leafState.chequeNo} marked Cancelled / Spoiled.`, 'success', 2000);
  }

  return { success: true, leafState };
}

/**
 * One-key `[R] Regularize on Maturity` for a Post-Dated Cheque (`PDC`) voucher:
 * enforces Rule 32 lock date, clears `isPostDated`, activates the voucher into official
 * books, persists encrypted in `vouchers_YYYY_YY.anke`, and records `edit_log.anke`.
 */
export async function regularizePdcVoucher(
  companyId: string,
  voucherId: string,
  options: RegularizePdcOptions = {}
): Promise<RegularizePdcResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;
  const referenceTodayIso = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers.map((v) => ({ ...(v as AnkeVoucherRecord) })) as AnkeVoucherRecord[])
    : [];

  const idx = vouchers.findIndex((v) => v.id === voucherId);
  if (idx < 0) {
    return { success: false, error: `PDC voucher ${voucherId} not found in FY ${fyKey}.` };
  }

  const target = vouchers[idx];
  const raw = target as Record<string, unknown>;
  if (raw.isPostDated !== true) {
    return { success: false, error: `Voucher ${target.voucherNo || target.id} is already regularized.` };
  }

  const regDate =
    normalizeIsoDateStrict(options.regularizeDate) ||
    normalizeIsoDateStrict(raw.pdcDate) ||
    referenceTodayIso;

  // Enforce Rule 32 statutory period lock date
  const lockCheck = validateVoucherDateLock(safeId, regDate, role, {
    operation: 'alter',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso,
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

  const beforeSnapshot = {
    voucherNo: target.voucherNo,
    date: target.date,
    isPostDated: true,
    pdcDate: raw.pdcDate,
  };

  const nowIso = new Date().toISOString();
  target.date = regDate;
  raw.isPostDated = false;
  raw.regularizedFromPdc = true;
  raw.regularizedAt = nowIso;
  raw.status = 'active';
  raw.voucherStatusTag = 'REGULAR';
  raw.updatedAt = nowIso;
  vouchers[idx] = target;

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      ...(vouchersFile || {}),
      schemaVersion: vouchersFile?.schemaVersion ?? 1,
      companyId: safeId,
      fyKey,
      vouchers,
      billReferences: Array.isArray(vouchersFile?.billReferences) ? vouchersFile.billReferences : [],
      updatedAt: nowIso,
    } as AnkeVouchersFile,
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  try {
    const { ledgers, groups } = await loadAllLedgers(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    engine.rebuildIndexes({ ledgers, accountGroups: groups, vouchers });
  } catch {
    // Non-fatal in isolated runs
  }

  await appendTamperProofEditLog(
    safeId,
    {
      action: 'ALTER',
      entityType: 'PDC_REGULARIZATION',
      entityId: target.id,
      userName,
      role,
      note: `Regularized PDC voucher ${target.voucherNo || target.id} on maturity date ${formatDisplayDate(
        regDate
      )}.`,
      beforeSnapshot,
      afterSnapshot: {
        voucherNo: target.voucherNo,
        date: regDate,
        isPostDated: false,
        status: 'active',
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
      `Regularized PDC ${target.voucherNo || target.id} into active books (${formatDisplayDate(regDate)}).`,
      'success',
      2000
    );
  }

  return {
    success: true,
    voucher: target,
    regularizedDate: regDate,
  };
}

/**
 * One-key `[B] Cheque Bounce / Dishonour Reversal` (Rules 4, 10, 32, 56, 62):
 *  1. Enforces `validateVoucherDateLock` on the bounce date (Rule 32).
 *  2. Posts an audited Double-Entry reversal voucher restoring the party's pending
 *     Bill-by-Bill receivable/payable balance (`src/modules/bill-by-bill-engine.ts`).
 *  3. Optionally posts Bank Cheque Return Charges (`F5: Payment`).
 *  4. Marks the cheque leaf `BOUNCED` in encrypted `masters.anke`, stamps metadata on
 *     the original voucher in `vouchers_YYYY_YY.anke`, and logs the full revision in
 *     tamper-proof `edit_log.anke` (`appendTamperProofEditLog`).
 */
export async function processChequeBounceReversal(
  companyId: string,
  voucherId: string,
  options: ProcessChequeBounceOptions = {}
): Promise<ProcessChequeBounceResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;
  const referenceTodayIso = normalizeIsoDateStrict(options.referenceTodayIso) || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  const bounceDate = normalizeIsoDateStrict(options.bounceDate) || referenceTodayIso;
  const bounceReason = sanitizeTextInput(
    options.bounceReason || 'Cheque Dishonoured / Returned Unpaid',
    180
  );

  // 1. Rule 32 Statutory Lock Date Enforcement
  const lockCheck = validateVoucherDateLock(safeId, bounceDate, role, {
    operation: 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso,
    showToastOnBlock: !options.silentToast,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      restoredBillRefs: [],
      error: lockCheck.message,
      errors: [lockCheck.message],
      lockBlocked: true,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  // 2. Load Ledgers & Original Cheque Voucher
  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const ledgerMap = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerMap.set(l.id, l);

  const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const vouchers: AnkeVoucherRecord[] = Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as AnkeVoucherRecord[])
    : [];

  const origVoucher = vouchers.find((v) => v.id === voucherId);
  if (!origVoucher) {
    return {
      success: false,
      restoredBillRefs: [],
      error: `Cheque voucher ${voucherId} was not found in FY ${fyKey}.`,
    };
  }

  const origEntries: AnkePostingEntry[] = Array.isArray(origVoucher.entries)
    ? origVoucher.entries
    : [];
  const bankEntry = origEntries.find((e) => {
    const l = e.ledgerId ? ledgerMap.get(e.ledgerId) : undefined;
    return l ? isBankLedger(l, groups) : false;
  });
  const partyEntry = origEntries.find((e) => e.ledgerId && e.ledgerId !== bankEntry?.ledgerId);

  if (!bankEntry || !bankEntry.ledgerId || !partyEntry || !partyEntry.ledgerId) {
    return {
      success: false,
      restoredBillRefs: [],
      error: 'Could not identify both Bank and Party ledgers on the selected cheque voucher.',
    };
  }

  const bankLedger = ledgerMap.get(bankEntry.ledgerId)!;
  const partyLedger = ledgerMap.get(partyEntry.ledgerId)!;
  const chequeAmount = roundToPaise(Math.abs(Number(bankEntry.amount) || 0));
  if (chequeAmount <= 0) {
    return { success: false, restoredBillRefs: [], error: 'Cheque amount must be greater than ₹0.00.' };
  }

  const info = extractChequeVoucherInfo(origVoucher, bankLedger.id, ledgerMap);
  const chequeNo = info.chequeNo || String(origVoucher.voucherNo || origVoucher.id);

  // Prevent double-bouncing the same cheque leaf
  const { mastersFile, registry } = await loadMastersAndChequeRegistry(safeId, options);
  const overrideKey = buildLeafOverrideKey(bankLedger.id, chequeNo);
  if (registry.leafOverrides[overrideKey]?.status === 'BOUNCED') {
    return {
      success: false,
      restoredBillRefs: [],
      error: `Cheque #${chequeNo} has already been bounced and reversed (${
        registry.leafOverrides[overrideKey].reversalVoucherNo || 'existing reversal'
      }).`,
    };
  }

  // 3. Build Reversal Bill-by-Bill Allocations so `getPartyPendingBills` Restores Exact Balance
  //    Original Customer Receipt (`Bank Dr / Party Cr`) -> Reversal (`Party Dr / Bank Cr`) via F5_PAYMENT
  //    Original Vendor Payment (`Party Dr / Bank Cr`)   -> Reversal (`Bank Dr / Party Cr`) via F6_RECEIPT
  const isCustomerReceiptBounce = bankEntry.side === 'Dr';
  const reversalVoucherType: 'F5_PAYMENT' | 'F6_RECEIPT' = isCustomerReceiptBounce
    ? 'F5_PAYMENT'
    : 'F6_RECEIPT';
  const partyReversalSide: AnkeEntrySide = isCustomerReceiptBounce ? 'Dr' : 'Cr';

  const origPartyAllocsRaw = Array.isArray((partyEntry as Record<string, unknown>).billAllocations)
    ? ((partyEntry as Record<string, unknown>).billAllocations as AnkeBillAllocationItem[])
    : [];

  const reversalAllocations: AnkeBillAllocationItem[] = [];
  const restoredBillRefs: string[] = [];
  let allocTotal = 0;

  for (const alloc of origPartyAllocsRaw) {
    const amt = roundToPaise(Math.abs(Number(alloc.amount) || 0));
    if (amt <= 0) continue;
    const refName =
      alloc.refType === 'On Account' || !String(alloc.refName || '').trim()
        ? `BOUNCE/${chequeNo}`
        : String(alloc.refName).trim();
    reversalAllocations.push({
      refType: 'New Ref',
      refName,
      amount: amt,
      side: partyReversalSide,
      billDate: alloc.billDate || origVoucher.date || bounceDate,
      dueDate: alloc.dueDate || bounceDate,
      creditDays: alloc.creditDays ?? 0,
    });
    allocTotal = roundToPaise(allocTotal + amt);
    if (!restoredBillRefs.includes(refName)) restoredBillRefs.push(refName);
  }

  // Handle legacy plain `billRef` or unallocated On-Account cheques
  if (reversalAllocations.length === 0) {
    const fallbackRef =
      typeof partyEntry.billRef === 'string' && partyEntry.billRef.trim()
        ? partyEntry.billRef.trim()
        : `BOUNCE/${chequeNo}`;
    reversalAllocations.push({
      refType: 'New Ref',
      refName: fallbackRef,
      amount: chequeAmount,
      side: partyReversalSide,
      billDate: bounceDate,
      dueDate: bounceDate,
      creditDays: 0,
    });
    restoredBillRefs.push(fallbackRef);
  } else if (roundToPaise(chequeAmount - allocTotal) >= 0.01) {
    const remainder = roundToPaise(chequeAmount - allocTotal);
    const remRef = `BOUNCE/${chequeNo}`;
    reversalAllocations.push({
      refType: 'New Ref',
      refName: remRef,
      amount: remainder,
      side: partyReversalSide,
      billDate: bounceDate,
      dueDate: bounceDate,
      creditDays: 0,
    });
    if (!restoredBillRefs.includes(remRef)) restoredBillRefs.push(remRef);
  }

  // 4. Post Audited Double-Entry Reversal Voucher through Centralized Engine (Rule 4)
  const revDraft: AnkeAccountingVoucherDraft = createInitialAccountingVoucherDraft(
    reversalVoucherType,
    bounceDate
  );
  revDraft.accountLedgerId = bankLedger.id;
  revDraft.accountLedgerName = bankLedger.name;
  revDraft.instrumentType = 'Cheque';
  revDraft.instrumentNo = `REV-${chequeNo}`;
  revDraft.instrumentDate = bounceDate;
  revDraft.narration = sanitizeTextInput(
    `Cheque Bounce Reversal for Chq #${chequeNo} (Orig Vch ${origVoucher.voucherNo || origVoucher.id}): ${bounceReason}`,
    280
  );

  const revLine = createEmptyAccountingVoucherLine(partyReversalSide);
  revLine.ledgerId = partyLedger.id;
  revLine.ledgerName = partyLedger.name;
  revLine.paymentMode = 'Cheque';
  revLine.instrumentNo = `REV-${chequeNo}`;
  revLine.instrumentDate = bounceDate;
  revLine.amount = chequeAmount;
  revLine.billRef = restoredBillRefs[0] || '';
  revLine.billAllocations = reversalAllocations;
  revDraft.lines = [revLine];

  const revSaveRes = await saveAccountingVoucher(safeId, revDraft, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
    role,
    userName,
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso,
    enableMakerCheckerOverride: false,
  });

  if (!revSaveRes.success || !revSaveRes.voucher) {
    return {
      success: false,
      restoredBillRefs: [],
      error: revSaveRes.error || 'Failed to post Cheque Bounce reversal voucher.',
      errors: revSaveRes.errors,
      lockBlocked: revSaveRes.lockBlocked,
      requiresOwnerPinOverride: revSaveRes.requiresOwnerPinOverride,
    };
  }

  // 5. Optionally Post Bank Cheque Return Charges (F5_PAYMENT)
  let returnChargesVoucher: AnkePersistedAccountingVoucher | undefined;
  const chargesAmt = roundToPaise(Math.max(0, Number(options.returnChargesAmount) || 0));
  if (chargesAmt > 0) {
    let chargesLedger: AnkeLedgerMasterRecord | undefined;
    if (options.recoverChargesFromParty) {
      chargesLedger = partyLedger;
    } else if (options.returnChargesLedgerId) {
      chargesLedger = ledgerMap.get(options.returnChargesLedgerId);
    }
    if (!chargesLedger) {
      chargesLedger = ledgers.find((l) => {
        const nm = normalizeNameKey(l.name);
        return nm === 'bank cheque return charges' || nm === 'bank charges';
      });
    }
    if (!chargesLedger) {
      const createdCharges = await saveLedgerMaster(
        safeId,
        {
          name: 'Bank Cheque Return Charges',
          groupId: 'GRP_INDIRECT_EXPENSES',
          openingBalance: 0,
          openingType: 'Dr',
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
      if (createdCharges.success && createdCharges.ledger) {
        chargesLedger = createdCharges.ledger;
      }
    }

    if (chargesLedger && chargesLedger.id !== bankLedger.id) {
      const chgDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', bounceDate);
      chgDraft.accountLedgerId = bankLedger.id;
      chgDraft.accountLedgerName = bankLedger.name;
      chgDraft.instrumentType = 'NEFT';
      chgDraft.instrumentNo = `CHG-${chequeNo}`;
      chgDraft.instrumentDate = bounceDate;
      chgDraft.narration = sanitizeTextInput(
        `Bank Cheque Return Charges for Dishonoured Chq #${chequeNo} (${partyLedger.name})`,
        260
      );
      const chgLine = createEmptyAccountingVoucherLine('Dr');
      chgLine.ledgerId = chargesLedger.id;
      chgLine.ledgerName = chargesLedger.name;
      chgLine.paymentMode = 'NEFT';
      chgLine.instrumentNo = `CHG-${chequeNo}`;
      chgLine.instrumentDate = bounceDate;
      chgLine.amount = chargesAmt;
      if (options.recoverChargesFromParty) {
        chgLine.billAllocations = [
          {
            refType: 'New Ref',
            refName: `CHG/${chequeNo}`,
            amount: chargesAmt,
            side: 'Dr',
            billDate: bounceDate,
            dueDate: bounceDate,
            creditDays: 0,
          },
        ];
      }
      chgDraft.lines = [chgLine];

      const chgSaveRes = await saveAccountingVoucher(safeId, chgDraft, {
        vault,
        accountingEngine: engine,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role,
        userName,
        ownerPinOverrideVerified: options.ownerPinOverrideVerified,
        referenceTodayIso,
        enableMakerCheckerOverride: false,
      });
      if (chgSaveRes.success && chgSaveRes.voucher) {
        returnChargesVoucher = chgSaveRes.voucher;
      }
    }
  }

  // 6. Stamp Bounce Metadata on Original & Reversal Vouchers in `vouchers_YYYY_YY.anke`
  const revFyKey = revSaveRes.voucher.fyKey || fyKey;
  const refreshedFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: revFyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const nowIso = new Date().toISOString();
  if (refreshedFile && Array.isArray(refreshedFile.vouchers)) {
    const updatedList = refreshedFile.vouchers.map((v) => {
      const rec = { ...(v as Record<string, unknown>) };
      if (rec.id === origVoucher.id) {
        rec.chequeBounceStatus = 'BOUNCED';
        rec.chequeBounceDate = bounceDate;
        rec.chequeBounceReason = bounceReason;
        rec.bounceReversalVoucherId = revSaveRes.voucher!.id;
        rec.bounceReversalVoucherNo = revSaveRes.voucher!.voucherNo;
        rec.updatedAt = nowIso;
      } else if (rec.id === revSaveRes.voucher!.id) {
        rec.isBounceReversalVoucher = true;
        rec.originalBouncedVoucherId = origVoucher.id;
        rec.originalBouncedChequeNo = chequeNo;
        rec.updatedAt = nowIso;
      }
      return rec;
    });
    await vault.saveVaultPartition(
      safeId,
      'vouchers',
      {
        ...refreshedFile,
        schemaVersion: refreshedFile.schemaVersion ?? 1,
        vouchers: updatedList,
        updatedAt: nowIso,
      },
      {
        fy: revFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
  }

  // 7. Mark Cheque Leaf `BOUNCED` in Encrypted `masters.anke`
  const latestMasters = await loadMastersAndChequeRegistry(safeId, options);
  latestMasters.registry.leafOverrides[overrideKey] = {
    bankLedgerId: bankLedger.id,
    chequeNo,
    status: 'BOUNCED',
    reason: bounceReason,
    updatedAt: nowIso,
    updatedBy: userName,
    bounceDate,
    originalVoucherId: origVoucher.id,
    reversalVoucherId: revSaveRes.voucher.id,
    reversalVoucherNo: revSaveRes.voucher.voucherNo,
    returnChargesVoucherId: returnChargesVoucher?.id,
    returnChargesAmount: chargesAmt > 0 ? chargesAmt : undefined,
  };
  await saveChequeRegistryToMasters(safeId, latestMasters.mastersFile, latestMasters.registry, options);

  // 8. Append Tamper-Proof Audit Trail in `edit_log.anke`
  await appendTamperProofEditLog(
    safeId,
    {
      action: 'ALTER',
      entityType: 'CHEQUE_BOUNCE_REVERSAL',
      entityId: `${bankLedger.id}_${chequeNo}`,
      userName,
      role,
      note: `Cheque #${chequeNo} (${formatInrAmount(chequeAmount)}) bounced on ${formatDisplayDate(
        bounceDate
      )}. Posted reversal ${revSaveRes.voucher.voucherNo}${
        returnChargesVoucher ? ` + return charges ${returnChargesVoucher.voucherNo}` : ''
      }. Restored bills: ${restoredBillRefs.join(', ')}.`,
      beforeSnapshot: {
        chequeNo,
        status: info.bankDate ? 'RECONCILED' : 'ISSUED_UNRECONCILED',
        originalVoucherNo: origVoucher.voucherNo,
        amount: chequeAmount,
      },
      afterSnapshot: {
        chequeNo,
        status: 'BOUNCED',
        bounceDate,
        bounceReason,
        reversalVoucherNo: revSaveRes.voucher.voucherNo,
        returnChargesVoucherNo: returnChargesVoucher?.voucherNo || null,
        restoredBillRefs,
      },
    },
    {
      vault,
      fyKey: revFyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast(
      `Cheque #${chequeNo} bounced — Reversal ${revSaveRes.voucher.voucherNo} posted & bill balance restored.`,
      'success',
      2000
    );
  }

  return {
    success: true,
    reversalVoucher: revSaveRes.voucher,
    returnChargesVoucher,
    restoredBillRefs,
    bouncedChequeNo: chequeNo,
  };
}

// ============================================================================
// 6. CTS-2010 Cheque Print Calibration & Bank Positive Pay (`PPS`) CSV Export
// ============================================================================

export async function saveBankCtsPrintConfig(
  companyId: string,
  config: AnkeCtsChequePrintConfig,
  options: AnkeChequeVaultOptions = {}
): Promise<boolean> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;

  const { mastersFile, registry } = await loadMastersAndChequeRegistry(safeId, options);
  const before = registry.printConfigs[config.bankLedgerId] || null;
  const saved: AnkeCtsChequePrintConfig = {
    ...createDefaultCtsPrintConfig(config.bankLedgerId),
    ...config,
    updatedAt: new Date().toISOString(),
  };
  registry.printConfigs[config.bankLedgerId] = saved;
  await saveChequeRegistryToMasters(safeId, mastersFile, registry, options);

  await appendTamperProofEditLog(
    safeId,
    {
      action: 'ALTER',
      entityType: 'CTS_PRINT_CONFIG',
      entityId: config.bankLedgerId,
      userName,
      role,
      note: `Updated CTS-2010 cheque print mm offsets for bank ledger ${config.bankLedgerId}.`,
      beforeSnapshot: before as unknown as Record<string, unknown> | null,
      afterSnapshot: saved as unknown as Record<string, unknown>,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast && typeof document !== 'undefined') {
    showToast('Saved CTS-2010 millimeter print offsets for this bank.', 'success', 2000);
  }
  return true;
}

/**
 * Renders the print-ready CTS-2010 Indian standard cheque layout (`202mm × 92mm`)
 * with Payee Name, spaced `D D M M Y Y Y Y` boxes, Indian Lakhs/Crores Amount in Words,
 * `₹ Amount in Figures`, and `A/c Payee Only` crossing positioned using bank-specific
 * millimeter X/Y alignment offsets.
 */
export function renderCts2010ChequeHtml(
  chequeData: AnkeChequePrintData,
  configInput?: Partial<AnkeCtsChequePrintConfig>
): string {
  const cfg: AnkeCtsChequePrintConfig = {
    ...createDefaultCtsPrintConfig(chequeData.bankLedgerId),
    ...(configInput || {}),
  };
  const dateDigits = formatDateDigitsForCts(chequeData.chequeDateIso);
  const amountWords = convertAmountToIndianWords(chequeData.amount);
  const [wordsLine1, wordsLine2] = splitWordsIntoTwoChequeLines(amountWords);
  const figuresDisplay = `** ${formatIndianFiguresWithoutSymbol(chequeData.amount)}`;

  return `
    <div
      class="anke-cts-sheet"
      style="width:${cfg.chequeWidthMm}mm;height:${cfg.chequeHeightMm}mm;"
      aria-label="CTS-2010 Cheque Print Sheet"
    >
      ${
        chequeData.acPayeeOnly
          ? `<div
               class="anke-cts-ac-payee"
               style="left:${cfg.acPayeeXMm}mm;top:${cfg.acPayeeYMm}mm;"
             >A/c Payee Only</div>`
          : ''
      }

      <div
        class="anke-cts-date-boxes"
        style="left:${cfg.dateXMm}mm;top:${cfg.dateYMm}mm;gap:${cfg.dateBoxGapMm}mm;"
        aria-label="Cheque Date DDMMYYYY"
      >
        ${dateDigits
          .map((d) => `<span class="anke-cts-date-digit">${escapeAnkeHtml(d)}</span>`)
          .join('')}
      </div>

      <div
        class="anke-cts-payee"
        style="left:${cfg.payeeXMm}mm;top:${cfg.payeeYMm}mm;"
      >${escapeAnkeHtml(chequeData.payeeName)}</div>

      <div
        class="anke-cts-words-line"
        style="left:${cfg.wordsLine1XMm}mm;top:${cfg.wordsLine1YMm}mm;"
      >${escapeAnkeHtml(wordsLine1)}</div>

      ${
        wordsLine2
          ? `<div
               class="anke-cts-words-line"
               style="left:${cfg.wordsLine2XMm}mm;top:${cfg.wordsLine2YMm}mm;"
             >${escapeAnkeHtml(wordsLine2)}</div>`
          : ''
      }

      <div
        class="anke-cts-figures"
        style="left:${cfg.figuresXMm}mm;top:${cfg.figuresYMm}mm;"
      >${escapeAnkeHtml(figuresDisplay)}</div>
    </div>
  `;
}

/**
 * Exports a sanitized Bank Positive Pay (`PPS`) CSV for issued cheques
 * (`>= ₹50,000` by default per RBI Positive Pay mandate), neutralizing `=`, `+`, `-`, `@`
 * formula-injection prefixes per Rule 91.
 */
export function exportPositivePayCsv(
  bankLedger: AnkeLedgerMasterRecord,
  leaves: readonly AnkeChequeLeafRecord[],
  options: PositivePayExportOptions = {}
): PositivePayExportResult {
  const threshold = roundToPaise(
    Math.max(0, options.thresholdAmount ?? POSITIVE_PAY_DEFAULT_THRESHOLD_INR)
  );
  const eligible = leaves.filter((lf) => {
    if (lf.direction !== 'ISSUED') return false;
    if (lf.status === 'CANCELLED' || lf.status === 'BOUNCED' || lf.status === 'AVAILABLE') {
      return false;
    }
    if (!options.includeReconciled && lf.status === 'RECONCILED') return false;
    return lf.amount >= threshold;
  });

  const headers = [
    'Bank Account No.',
    'IFSC Code',
    'Cheque No.',
    'Cheque Date (DD-MM-YYYY)',
    'Amount (INR)',
    'Payee / Beneficiary Name',
    'Transaction Code',
    'Voucher No.',
    'Cheque Status',
  ];

  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(',')];
  let totalAmount = 0;

  for (const lf of eligible) {
    totalAmount = roundToPaise(totalAmount + lf.amount);
    const chqDate = lf.status === 'PDC' && lf.pdcDueDate ? lf.pdcDueDate : lf.instrumentDate || lf.voucherDate;
    lines.push(
      [
        sanitizeCsvCell(bankLedger.bankAccountNo || ''),
        sanitizeCsvCell(bankLedger.bankIfsc || ''),
        sanitizeCsvCell(lf.chequeNo),
        sanitizeCsvCell(formatDisplayDate(chqDate)),
        sanitizeCsvCell(lf.amount.toFixed(2)),
        sanitizeCsvCell(lf.partyName),
        sanitizeCsvCell('10'), // CTS-2010 standard Current/Savings cheque code
        sanitizeCsvCell(lf.voucherNo),
        sanitizeCsvCell(lf.statusLabel),
      ].join(',')
    );
  }

  const safeBankSlug = bankLedger.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Bank';
  return {
    csv: lines.join('\n'),
    rowCount: eligible.length,
    totalAmount,
    thresholdAmount: threshold,
    filename: `Anke_Positive_Pay_PPS_${safeBankSlug}.csv`,
  };
}

// ============================================================================
// 7. Interactive CTS-2010 Cheque Print Preview Modal (`openChequePrintPreview`)
// ============================================================================

export function openChequePrintPreview(
  options: OpenChequePrintPreviewOptions
): AnkeChequePrintPreviewHandle {
  let config: AnkeCtsChequePrintConfig = {
    ...createDefaultCtsPrintConfig(options.chequeData.bankLedgerId),
    ...(options.initialConfig || {}),
  };
  let chequeData: AnkeChequePrintData = { ...options.chequeData };
  let backdropEl: HTMLElement | null = null;

  const destroy = (): void => {
    if (backdropEl) {
      backdropEl.remove();
      backdropEl = null;
    }
  };

  const printNow = (): void => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const saveConfig = async (): Promise<boolean> => {
    const ok = await saveBankCtsPrintConfig(options.companyId, config, options);
    if (ok) options.onConfigSaved?.(config);
    return ok;
  };

  const renderModal = (): void => {
    if (typeof document === 'undefined') return;
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.className = 'anke-chq-modal-backdrop';
      document.body.appendChild(backdropEl);
    }

    backdropEl.innerHTML = `
      <div class="anke-chq-modal is-wide" role="dialog" aria-modal="true" aria-label="CTS-2010 Cheque Print Preview">
        <div class="anke-chq-modal-header">
          <div>
            <strong>CTS-2010 Cheque Print Preview — #${escapeAnkeHtml(chequeData.chequeNo)}</strong>
            <span style="margin-left:10px;font-size:12px;opacity:0.85;">${escapeAnkeHtml(
              chequeData.bankLedgerName
            )}</span>
          </div>
          <button type="button" class="anke-btn anke-btn-secondary" data-cts-close="1" style="padding:2px 8px;">Esc</button>
        </div>

        <div class="anke-chq-modal-body">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;" class="anke-no-print">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;cursor:pointer;">
              <input type="checkbox" data-cts-ac-payee="1" ${chequeData.acPayeeOnly ? 'checked' : ''} />
              <span>A/c Payee Only Crossing</span>
            </label>
            <div style="font-size:12px;color:var(--text-charcoal-muted);">
              Amount in Words: <strong style="color:var(--text-charcoal);">${escapeAnkeHtml(
                convertAmountToIndianWords(chequeData.amount)
              )}</strong>
            </div>
          </div>

          <div class="anke-cts-preview-stage">
            ${renderCts2010ChequeHtml(chequeData, config)}
          </div>

          <div class="anke-cts-calibration-grid anke-no-print">
            <label class="anke-chq-field">
              <span>Payee X (mm)</span>
              <input type="number" step="0.5" data-cts-mm="payeeXMm" value="${config.payeeXMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Payee Y (mm)</span>
              <input type="number" step="0.5" data-cts-mm="payeeYMm" value="${config.payeeYMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Date X (mm)</span>
              <input type="number" step="0.5" data-cts-mm="dateXMm" value="${config.dateXMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Date Y (mm)</span>
              <input type="number" step="0.5" data-cts-mm="dateYMm" value="${config.dateYMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Words Line 1 X (mm)</span>
              <input type="number" step="0.5" data-cts-mm="wordsLine1XMm" value="${config.wordsLine1XMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Words Line 1 Y (mm)</span>
              <input type="number" step="0.5" data-cts-mm="wordsLine1YMm" value="${config.wordsLine1YMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Figures X (mm)</span>
              <input type="number" step="0.5" data-cts-mm="figuresXMm" value="${config.figuresXMm}" />
            </label>
            <label class="anke-chq-field">
              <span>Figures Y (mm)</span>
              <input type="number" step="0.5" data-cts-mm="figuresYMm" value="${config.figuresYMm}" />
            </label>
          </div>
        </div>

        <div class="anke-chq-modal-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-cts-reset="1">Reset Defaults</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-cts-save="1">Save Bank Offsets</button>
          <button type="button" class="anke-btn anke-btn-primary" data-cts-print="1">Print Cheque (Ctrl+P)</button>
        </div>
      </div>
    `;

    backdropEl.querySelectorAll('[data-cts-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        destroy();
        options.onClose?.();
      });
    });

    backdropEl.querySelector<HTMLInputElement>('[data-cts-ac-payee]')?.addEventListener('change', (ev) => {
      chequeData.acPayeeOnly = (ev.target as HTMLInputElement).checked;
      config.defaultAcPayee = chequeData.acPayeeOnly;
      renderModal();
    });

    backdropEl.querySelectorAll<HTMLInputElement>('[data-cts-mm]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.ctsMm as keyof AnkeCtsChequePrintConfig;
        const val = Number(input.value);
        if (Number.isFinite(val)) {
          (config as unknown as Record<string, unknown>)[key] = val;
          renderModal();
        }
      });
    });

    backdropEl.querySelector('[data-cts-reset]')?.addEventListener('click', () => {
      config = createDefaultCtsPrintConfig(chequeData.bankLedgerId);
      renderModal();
    });
    backdropEl.querySelector('[data-cts-save]')?.addEventListener('click', () => {
      void saveConfig();
    });
    backdropEl.querySelector('[data-cts-print]')?.addEventListener('click', () => {
      printNow();
    });
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!backdropEl) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      destroy();
      options.onClose?.();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      printNow();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onKeyDown);
  }
  renderModal();

  return {
    getConfig: () => ({ ...config }),
    updateConfig: (patch) => {
      config = { ...config, ...patch };
      renderModal();
    },
    saveConfig,
    printNow,
    destroy: () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onKeyDown);
      }
      destroy();
    },
  };
}

// ============================================================================
// 8. Pure HTML Renderer & Full-Width Virtual-Scrolled `openChequeRegisterScreen`
// ============================================================================

export function renderChequeRegisterScreenHtml(params: {
  bankLedger: AnkeLedgerMasterRecord | null;
  books: readonly AnkeChequeBookRange[];
  summary: AnkeChequeRegisterSummary;
  statusFilter: AnkeChequeRegisterFilterStatus;
  visibleCount: number;
  activeLeaf: AnkeChequeLeafRecord | null;
}): string {
  const { bankLedger, books, summary, statusFilter, visibleCount, activeLeaf } = params;

  if (!bankLedger) {
    return `
      <div class="anke-chq-wrap">
        <div class="anke-brs-table-card" style="padding:36px 24px;text-align:center;">
          <h3 style="margin:0 0 8px;font-size:16px;color:var(--text-charcoal);">No Bank Account Ledger Found</h3>
          <p style="margin:0 0 16px;font-size:13px;color:var(--text-charcoal-muted);">
            Create a Bank Accounts or Bank OD A/c ledger to manage cheque books, PDC maturity, and CTS-2010 printing.
          </p>
          <button type="button" class="anke-btn anke-btn-primary" data-chq-action="create-bank-ledger">
            + Create Bank Ledger (Alt+C)
          </button>
        </div>
      </div>
    `;
  }

  const metaParts = [
    bankLedger.bankName || '',
    bankLedger.bankAccountNo ? `A/c ${bankLedger.bankAccountNo}` : '',
    bankLedger.bankIfsc ? `IFSC ${bankLedger.bankIfsc}` : '',
    `${books.length} cheque book${books.length === 1 ? '' : 's'}`,
    `${summary.positivePayEligibleCount} Positive Pay (≥ ₹50,000)`,
  ]
    .filter(Boolean)
    .map((m) => `<span>${escapeAnkeHtml(m)}</span>`)
    .join('<span aria-hidden="true">·</span>');

  const canRegularize = activeLeaf?.status === 'PDC' && Boolean(activeLeaf.voucherId);
  const canBounce =
    Boolean(activeLeaf?.voucherId) &&
    (activeLeaf?.status === 'ISSUED_UNRECONCILED' || activeLeaf?.status === 'RECONCILED');
  const canCancel =
    Boolean(activeLeaf) &&
    (activeLeaf?.status === 'AVAILABLE' || activeLeaf?.status === 'ISSUED_UNRECONCILED');
  const canPrint =
    Boolean(activeLeaf) &&
    activeLeaf?.direction === 'ISSUED' &&
    activeLeaf?.status !== 'AVAILABLE' &&
    activeLeaf?.status !== 'CANCELLED';

  return `
    <div class="anke-chq-wrap">
      <section class="anke-chq-header-card">
        <div class="anke-brs-bank-identity">
          <div class="anke-brs-bank-title-row">
            <h2 class="anke-brs-bank-title">${escapeAnkeHtml(bankLedger.name)} — Cheque Register</h2>
            <button
              type="button"
              class="anke-btn anke-btn-secondary anke-no-print"
              data-chq-action="open-filter-drawer"
              style="padding:3px 10px;font-size:12px;"
            >Switch Bank / Filter</button>
          </div>
          <div class="anke-brs-bank-meta">${metaParts}</div>
        </div>

        <div class="anke-brs-toolbar-group anke-no-print">
          <button type="button" class="anke-btn anke-btn-primary" data-chq-action="new-cheque-book">
            + Register Cheque Book (Alt+C)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-chq-action="export-positive-pay">
            Positive Pay CSV (≥ ₹50k)
          </button>
        </div>
      </section>

      <section class="anke-chq-summary-strip anke-no-print" aria-label="Cheque Leaf Lifecycle Filters">
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'AVAILABLE' ? 'is-active' : ''
        }" data-chq-status-tab="AVAILABLE">
          <span class="anke-chq-stat-label">Available (Blank)</span>
          <span class="anke-chq-stat-value">${summary.availableCount}</span>
        </button>
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'ISSUED_UNRECONCILED' ? 'is-active' : ''
        }" data-chq-status-tab="ISSUED_UNRECONCILED">
          <span class="anke-chq-stat-label">Issued / Unreconciled</span>
          <span class="anke-chq-stat-value">${summary.issuedUnreconciledCount}</span>
        </button>
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'RECONCILED' ? 'is-active' : ''
        }" data-chq-status-tab="RECONCILED">
          <span class="anke-chq-stat-label">Reconciled (Cleared)</span>
          <span class="anke-chq-stat-value">${summary.reconciledCount}</span>
        </button>
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'PDC' ? 'is-active' : ''
        }" data-chq-status-tab="PDC">
          <span class="anke-chq-stat-label">Post-Dated (PDC)</span>
          <span class="anke-chq-stat-value">${summary.pdcCount}</span>
        </button>
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'CANCELLED' ? 'is-active' : ''
        }" data-chq-status-tab="CANCELLED">
          <span class="anke-chq-stat-label">Cancelled / Spoiled</span>
          <span class="anke-chq-stat-value">${summary.cancelledCount}</span>
        </button>
        <button type="button" class="anke-chq-stat-cell ${
          statusFilter === 'BOUNCED' ? 'is-active' : ''
        }" data-chq-status-tab="BOUNCED">
          <span class="anke-chq-stat-label">Bounced / Dishonoured</span>
          <span class="anke-chq-stat-value">${summary.bouncedCount}</span>
        </button>
      </section>

      <section class="anke-chq-action-bar anke-no-print" aria-label="Selected Cheque Leaf Actions">
        <div style="font-size:12.5px;color:var(--text-charcoal-muted);">
          ${
            activeLeaf
              ? `Selected Leaf: <strong class="anke-num" style="color:var(--text-charcoal);">#${escapeAnkeHtml(
                  activeLeaf.chequeNo
                )}</strong> · ${escapeAnkeHtml(activeLeaf.statusLabel)}${
                  activeLeaf.partyName ? ` · ${escapeAnkeHtml(activeLeaf.partyName)}` : ''
                }${activeLeaf.amount > 0 ? ` · <strong class="anke-num">${escapeAnkeHtml(formatInrAmount(activeLeaf.amount))}</strong>` : ''}`
              : `Showing ${visibleCount} cheque leaf record(s) · Select a row to act`
          }
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${
            statusFilter !== 'ALL'
              ? '<button type="button" class="anke-btn anke-btn-secondary" data-chq-status-tab="ALL">Show All Leaves</button>'
              : ''
          }
          <button type="button" class="anke-btn anke-btn-secondary" data-chq-action="regularize-pdc" ${
            canRegularize ? '' : 'disabled'
          }>[R] Regularize PDC</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-chq-action="bounce-cheque" ${
            canBounce ? '' : 'disabled'
          }>[B] Bounce Reversal</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-chq-action="cancel-leaf" ${
            canCancel ? '' : 'disabled'
          }>Mark Cancelled</button>
          <button type="button" class="anke-btn anke-btn-primary" data-chq-action="print-cts" ${
            canPrint ? '' : 'disabled'
          }>Print CTS-2010</button>
        </div>
      </section>

      <section class="anke-brs-table-card" aria-label="Cheque Register Leaves">
        <div class="anke-brs-table-host" data-chq-vtable-host="1"></div>
      </section>
    </div>
  `;
}

export async function openChequeRegisterScreen(
  container: HTMLElement,
  options: OpenChequeRegisterOptions = {}
): Promise<AnkeChequeRegisterHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const vault = options.vault ?? ankeVaultEngine;
  const referenceTodayIso = options.referenceTodayIso || getLocalTodayIso();
  const fyKey = normalizeFyKey(options.fyKey || resolveIndianFyFromIsoDate(referenceTodayIso).fyKey);

  let selectedBankId = options.initialBankLedgerId || '';
  let statusFilter: AnkeChequeRegisterFilterStatus = options.initialStatusFilter || 'ALL';
  let activeIndex = 0;
  let destroyed = false;

  let dataset = await loadBankChequeDataset(companyId, selectedBankId || undefined, {
    ...options,
    vault,
    fyKey,
    referenceTodayIso,
  });
  if (dataset.activeBankLedger) selectedBankId = dataset.activeBankLedger.id;

  let visibleLeaves: AnkeChequeLeafRecord[] = [];
  let shell: AnkeShellHandles | null = null;
  let vTable: AnkeVirtualTableHandle<AnkeChequeLeafRecord> | null = null;
  let kbController: AnkeKeyboardController | null = null;
  let bankDrawerHandle: AnkeFuzzySelectionHandle<AnkeLedgerMasterRecord> | null = null;
  let printHandle: AnkeChequePrintPreviewHandle | null = null;
  let activeModalEl: HTMLElement | null = null;

  const closeActiveModal = (): void => {
    if (activeModalEl) {
      activeModalEl.remove();
      activeModalEl = null;
    }
  };

  const closeBankDrawer = (): void => {
    if (bankDrawerHandle) {
      bankDrawerHandle.destroy();
      bankDrawerHandle = null;
    }
    shell?.updateLeftDrawer({ open: false });
  };

  const getActiveLeaf = (): AnkeChequeLeafRecord | null => visibleLeaves[activeIndex] ?? null;

  const openBankFilterDrawer = (): void => {
    if (!shell?.leftDrawerBodyEl) return;
    closeBankDrawer();

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Bank Account (Cheques)',
      subtitle: 'Bank Accounts & Bank OD A/c · Enter to switch · Esc close',
      createLabel: '+ Register Cheque Book (Alt+C)',
      onCreateClick: () => openRegisterChequeBookModal(),
      onCloseClick: () => closeBankDrawer(),
    });

    bankDrawerHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(
      shell.leftDrawerBodyEl,
      dataset.bankLedgers,
      {
        title: 'Bank Ledgers',
        overlayMode: 'inline',
        getLabel: (b) => b.name,
        getSubtitle: (b) =>
          [b.bankAccountNo ? `A/c ${b.bankAccountNo}` : '', b.bankIfsc || '']
            .filter(Boolean)
            .join(' · ') || 'Bank Ledger',
        searchFields: (b) => [b.name, b.bankName || '', b.bankAccountNo || '', b.bankIfsc || ''],
        getContextHint: (b): AnkeFuzzyContextHint => ({
          title: b.name,
          lines: [
            { label: 'Default Range', value: b.chequeFrom && b.chequeTo ? `${b.chequeFrom}–${b.chequeTo}` : 'Not set' },
            { label: 'IFSC', value: b.bankIfsc || 'Not set' },
          ],
        }),
        onSelect: (picked) => {
          closeBankDrawer();
          void selectBankLedger(picked.id);
        },
        onCreateClick: () => openRegisterChequeBookModal(),
        onClose: () => closeBankDrawer(),
      }
    );
  };

  const openRegisterChequeBookModal = (): void => {
    if (!dataset.activeBankLedger || typeof document === 'undefined') return;
    closeBankDrawer();
    closeActiveModal();

    const backdrop = document.createElement('div');
    backdrop.className = 'anke-chq-modal-backdrop';
    backdrop.innerHTML = `
      <div class="anke-chq-modal" role="dialog" aria-modal="true" aria-label="Register New Cheque Book Range">
        <div class="anke-chq-modal-header">
          <strong>Register Cheque Book — ${escapeAnkeHtml(dataset.activeBankLedger.name)}</strong>
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1" style="padding:2px 8px;">Esc</button>
        </div>
        <div class="anke-chq-modal-body">
          <div class="anke-chq-form-grid">
            <label class="anke-chq-field" style="grid-column:1 / -1;">
              <span>Cheque Book Label</span>
              <input id="anke-cb-name" type="text" placeholder="e.g. HDFC Book FY 26-27 (50 Leaves)" />
            </label>
            <label class="anke-chq-field">
              <span>Cheque From (6–10 digits)</span>
              <input id="anke-cb-from" type="text" placeholder="000101" />
            </label>
            <label class="anke-chq-field">
              <span>Cheque To (6–10 digits)</span>
              <input id="anke-cb-to" type="text" placeholder="000150" />
            </label>
          </div>
        </div>
        <div class="anke-chq-modal-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-m-save="1">Register Book</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    const fromInput = backdrop.querySelector<HTMLInputElement>('#anke-cb-from');
    const toInput = backdrop.querySelector<HTMLInputElement>('#anke-cb-to');
    const nameInput = backdrop.querySelector<HTMLInputElement>('#anke-cb-name');
    fromInput?.focus();

    const submit = async (): Promise<void> => {
      const res = await registerChequeBookRange(
        companyId,
        dataset.activeBankLedger!.id,
        {
          bookName: nameInput?.value || '',
          chequeFrom: fromInput?.value || '',
          chequeTo: toInput?.value || '',
        },
        { ...options, vault, fyKey, referenceTodayIso }
      );
      if (res.success) {
        closeActiveModal();
        await reloadData();
      } else if (res.error && !options.silentToast) {
        showToast(res.error, 'warning', 2000);
      }
    };

    backdrop.querySelectorAll('[data-m-close]').forEach((b) =>
      b.addEventListener('click', () => closeActiveModal())
    );
    backdrop.querySelector('[data-m-save]')?.addEventListener('click', () => void submit());
  };

  const openCancelLeafModal = (leaf: AnkeChequeLeafRecord): void => {
    if (typeof document === 'undefined') return;
    closeActiveModal();

    const backdrop = document.createElement('div');
    backdrop.className = 'anke-chq-modal-backdrop';
    backdrop.innerHTML = `
      <div class="anke-chq-modal" role="dialog" aria-modal="true" aria-label="Mark Cheque Leaf Cancelled">
        <div class="anke-chq-modal-header">
          <strong>Mark Cheque #${escapeAnkeHtml(leaf.chequeNo)} Cancelled / Spoiled</strong>
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1" style="padding:2px 8px;">Esc</button>
        </div>
        <div class="anke-chq-modal-body">
          <label class="anke-chq-field">
            <span>Reason for Cancellation / Spoilage</span>
            <input id="anke-cancel-reason" type="text" value="Printing alignment error / Spoiled leaf" />
          </label>
        </div>
        <div class="anke-chq-modal-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1">Back (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-m-save="1">Confirm Cancel</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;
    const reasonInput = backdrop.querySelector<HTMLInputElement>('#anke-cancel-reason');
    reasonInput?.focus();

    backdrop.querySelectorAll('[data-m-close]').forEach((b) =>
      b.addEventListener('click', () => closeActiveModal())
    );
    backdrop.querySelector('[data-m-save]')?.addEventListener('click', async () => {
      const res = await markChequeLeafCancelled(
        companyId,
        leaf.bankLedgerId,
        leaf.chequeNo,
        reasonInput?.value || 'Spoiled leaf',
        { ...options, vault, fyKey, referenceTodayIso }
      );
      if (res.success) {
        closeActiveModal();
        await reloadData();
      } else if (res.error && !options.silentToast) {
        showToast(res.error, 'warning', 2000);
      }
    });
  };

  const openBounceReversalModal = (leaf: AnkeChequeLeafRecord): void => {
    if (!leaf.voucherId || typeof document === 'undefined') return;
    closeActiveModal();

    const backdrop = document.createElement('div');
    backdrop.className = 'anke-chq-modal-backdrop';
    backdrop.innerHTML = `
      <div class="anke-chq-modal" role="dialog" aria-modal="true" aria-label="Cheque Bounce Reversal">
        <div class="anke-chq-modal-header">
          <strong>[B] Cheque Bounce Reversal — #${escapeAnkeHtml(leaf.chequeNo)}</strong>
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1" style="padding:2px 8px;">Esc</button>
        </div>
        <div class="anke-chq-modal-body">
          <div style="font-size:12.5px;color:var(--text-charcoal-muted);">
            Party: <strong style="color:var(--text-charcoal);">${escapeAnkeHtml(
              leaf.partyName
            )}</strong> · Amount: <strong class="anke-num" style="color:var(--accent-maroon);">${escapeAnkeHtml(
              formatInrAmount(leaf.amount)
            )}</strong> · Restores Bill-by-Bill pending balance automatically.
          </div>
          <div class="anke-chq-form-grid">
            <label class="anke-chq-field">
              <span>Bounce Date (YYYY-MM-DD)</span>
              <input id="anke-bnc-date" type="text" value="${escapeAnkeHtml(referenceTodayIso)}" />
            </label>
            <label class="anke-chq-field">
              <span>Bank Return Charges (₹, optional)</span>
              <input id="anke-bnc-chg" type="number" min="0" step="0.01" value="0" />
            </label>
            <label class="anke-chq-field" style="grid-column:1 / -1;">
              <span>Dishonour Reason</span>
              <input id="anke-bnc-reason" type="text" value="Insufficient Funds / Cheque Returned Unpaid" />
            </label>
          </div>
        </div>
        <div class="anke-chq-modal-footer">
          <button type="button" class="anke-btn anke-btn-secondary" data-m-close="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-m-save="1">Post Bounce Reversal</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    const dateInput = backdrop.querySelector<HTMLInputElement>('#anke-bnc-date');
    const chgInput = backdrop.querySelector<HTMLInputElement>('#anke-bnc-chg');
    const reasonInput = backdrop.querySelector<HTMLInputElement>('#anke-bnc-reason');
    dateInput?.focus();

    backdrop.querySelectorAll('[data-m-close]').forEach((b) =>
      b.addEventListener('click', () => closeActiveModal())
    );
    backdrop.querySelector('[data-m-save]')?.addEventListener('click', async () => {
      const res = await processChequeBounceReversal(companyId, leaf.voucherId, {
        ...options,
        vault,
        fyKey,
        referenceTodayIso,
        bounceDate: dateInput?.value || referenceTodayIso,
        bounceReason: reasonInput?.value || 'Cheque Returned Unpaid',
        returnChargesAmount: Number(chgInput?.value) || 0,
      });
      if (res.success) {
        closeActiveModal();
        await reloadData();
      } else if (res.error && !options.silentToast) {
        showToast(res.error, 'error', 2000);
      }
    });
  };

  const triggerRegularizePdc = async (leaf: AnkeChequeLeafRecord): Promise<void> => {
    if (leaf.status !== 'PDC' || !leaf.voucherId) return;
    const res = await regularizePdcVoucher(companyId, leaf.voucherId, {
      ...options,
      vault,
      fyKey,
      referenceTodayIso,
    });
    if (res.success) {
      await reloadData();
    } else if (res.error && !options.silentToast) {
      showToast(res.error, 'error', 2000);
    }
  };

  const triggerOpenPrintPreview = (leaf: AnkeChequeLeafRecord): void => {
    if (!dataset.activeBankLedger) return;
    printHandle?.destroy();
    const savedCfg = dataset.registry.printConfigs[dataset.activeBankLedger.id];
    printHandle = openChequePrintPreview({
      ...options,
      companyId,
      vault,
      fyKey,
      referenceTodayIso,
      chequeData: {
        bankLedgerId: dataset.activeBankLedger.id,
        bankLedgerName: dataset.activeBankLedger.name,
        chequeNo: leaf.chequeNo,
        payeeName: leaf.partyName || 'Self',
        chequeDateIso: leaf.status === 'PDC' && leaf.pdcDueDate ? leaf.pdcDueDate : leaf.instrumentDate || leaf.voucherDate,
        amount: leaf.amount,
        acPayeeOnly: savedCfg?.defaultAcPayee ?? true,
      },
      initialConfig: savedCfg,
      onConfigSaved: () => void reloadData(),
      onClose: () => {
        printHandle = null;
      },
    });
  };

  const triggerPositivePayExport = (
    extraOpts?: PositivePayExportOptions
  ): PositivePayExportResult | null => {
    if (!dataset.activeBankLedger) return null;
    const exported = exportPositivePayCsv(dataset.activeBankLedger, dataset.leaves, {
      companyName,
      ...(extraOpts || {}),
    });
    if (
      typeof document !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined'
    ) {
      const blob = new Blob([exported.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exported.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    if (!options.silentToast && typeof document !== 'undefined') {
      showToast(
        exported.rowCount > 0
          ? `Exported Positive Pay (PPS) CSV: ${exported.rowCount} cheque(s) totaling ${formatInrAmount(
              exported.totalAmount
            )}.`
          : `No active issued cheques ≥ ${formatInrAmount(exported.thresholdAmount)} found for Positive Pay.`,
        exported.rowCount > 0 ? 'success' : 'info',
        2000
      );
    }
    return exported;
  };

  const columns: AnkeVirtualColumn<AnkeChequeLeafRecord>[] = [
    {
      key: 'chequeNo',
      label: 'Cheque No.',
      renderCell: (r) => `<strong class="anke-num">${escapeAnkeHtml(r.chequeNo)}</strong>`,
    },
    {
      key: 'status',
      label: 'Lifecycle Status',
      renderCell: (r) => {
        const cls =
          r.status === 'AVAILABLE'
            ? 'is-available'
            : r.status === 'ISSUED_UNRECONCILED'
            ? 'is-issued'
            : r.status === 'RECONCILED'
            ? 'is-reconciled'
            : r.status === 'PDC'
            ? 'is-pdc'
            : r.status === 'CANCELLED'
            ? 'is-cancelled'
            : 'is-bounced';
        return `<span class="anke-chq-status-text ${cls}">${escapeAnkeHtml(r.statusLabel)}</span>`;
      },
    },
    {
      key: 'partyName',
      label: 'Payee / Party',
      renderCell: (r) => escapeAnkeHtml(r.partyName || (r.status === 'AVAILABLE' ? 'Blank Leaf' : '—')),
    },
    {
      key: 'voucherNo',
      label: 'Voucher No.',
      renderCell: (r) => escapeAnkeHtml(r.voucherNo || '—'),
    },
    {
      key: 'instrumentDate',
      label: 'Cheque / PDC Date',
      renderCell: (r) =>
        `<span class="anke-num">${escapeAnkeHtml(
          r.status === 'PDC' && r.pdcDueDate
            ? formatDisplayDate(r.pdcDueDate)
            : r.instrumentDate
            ? formatDisplayDate(r.instrumentDate)
            : '—'
        )}</span>`,
    },
    {
      key: 'maturity',
      label: 'Maturity / Bank Date',
      renderCell: (r) =>
        r.status === 'PDC'
          ? `<span class="anke-chq-status-text is-pdc">${escapeAnkeHtml(r.maturityLabel)}</span>`
          : r.bankDate
          ? `<span class="anke-num">${escapeAnkeHtml(formatDisplayDate(r.bankDate))}</span>`
          : escapeAnkeHtml(r.reason || '—'),
    },
    {
      key: 'amount',
      label: 'Amount (₹)',
      align: 'right',
      numeric: true,
      renderCell: (r) => (r.amount > 0 ? escapeAnkeHtml(formatInrAmount(r.amount)) : '—'),
    },
  ];

  const buildSidebarSections = (): AnkeSidebarSection[] => [
    {
      title: 'Cheque Register',
      items: [
        {
          id: 'chq-bank',
          label: 'Switch Bank Account',
          onClick: () => openBankFilterDrawer(),
        },
        {
          id: 'chq-all',
          label: 'All Leaves',
          active: statusFilter === 'ALL',
          onClick: () => {
            statusFilter = 'ALL';
            renderScreen();
          },
        },
        {
          id: 'chq-pdc',
          label: 'PDC Maturity Tracker',
          shortcut: `${dataset.summary.pdcCount}`,
          active: statusFilter === 'PDC',
          onClick: () => {
            statusFilter = 'PDC';
            renderScreen();
          },
        },
        {
          id: 'chq-issued',
          label: 'Issued / Unreconciled',
          active: statusFilter === 'ISSUED_UNRECONCILED',
          onClick: () => {
            statusFilter = 'ISSUED_UNRECONCILED';
            renderScreen();
          },
        },
        {
          id: 'chq-bounced',
          label: 'Bounced / Dishonoured',
          active: statusFilter === 'BOUNCED',
          onClick: () => {
            statusFilter = 'BOUNCED';
            renderScreen();
          },
        },
        {
          id: 'chq-new-book',
          label: 'Register Cheque Book',
          shortcut: 'Alt+C',
          onClick: () => openRegisterChequeBookModal(),
        },
      ],
    },
  ];

  const onScreenKeyDown = (e: KeyboardEvent): void => {
    if (activeModalEl || printHandle) return;
    const tag = (e.target as HTMLElement | null)?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const leaf = getActiveLeaf();
    if (!leaf) return;

    if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'r') {
      if (leaf.status === 'PDC' && leaf.voucherId) {
        e.preventDefault();
        void triggerRegularizePdc(leaf);
      }
    } else if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'b') {
      if (
        leaf.voucherId &&
        (leaf.status === 'ISSUED_UNRECONCILED' || leaf.status === 'RECONCILED')
      ) {
        e.preventDefault();
        openBounceReversalModal(leaf);
      }
    }
  };

  const renderScreen = (): void => {
    if (destroyed) return;
    if (vTable) {
      vTable.destroy();
      vTable = null;
    }
    kbController?.destroy();
    kbController = null;

    visibleLeaves =
      statusFilter === 'ALL'
        ? [...dataset.leaves]
        : dataset.leaves.filter((lf) => lf.status === statusFilter);
    if (activeIndex >= visibleLeaves.length) {
      activeIndex = Math.max(0, visibleLeaves.length - 1);
    }

    const mainHtml = renderChequeRegisterScreenHtml({
      bankLedger: dataset.activeBankLedger,
      books: dataset.books,
      summary: dataset.summary,
      statusFilter,
      visibleCount: visibleLeaves.length,
      activeLeaf: getActiveLeaf(),
    });

    shell = renderAnkeShell({
      container,
      screenBadge: 'CHEQUE REGISTER & CTS-2010',
      screenTitle: companyName,
      topbarMetaHtml: `<span>FY ${escapeAnkeHtml(fyKey)}</span><span aria-hidden="true">·</span><span>${escapeAnkeHtml(
        dataset.activeBankLedger?.name || 'No Bank'
      )}</span>`,
      topbarShortcuts: [
        {
          id: 'chq-top-bank',
          label: 'Bank A/c',
          variant: 'topbar',
          onClick: () => openBankFilterDrawer(),
        },
        {
          id: 'chq-top-book',
          label: '+ Cheque Book',
          shortcut: 'Alt+C',
          variant: 'topbar',
          onClick: () => openRegisterChequeBookModal(),
        },
        {
          id: 'chq-top-pps',
          label: 'Positive Pay CSV',
          variant: 'topbar',
          onClick: () => void triggerPositivePayExport(),
        },
      ],
      sidebarSections: buildSidebarSections(),
      mainHtml,
      footerLeftHtml:
        '<span>↑/↓: Navigate · Enter: Open Voucher · [R]: Regularize PDC · [B]: Bounce Reversal · Alt+C: Register Book · Esc: Back</span>',
      footerSummaryHtml: `<span>Available: <strong class="anke-num">${dataset.summary.availableCount}</strong> · PDC: <strong class="anke-num">${dataset.summary.pdcCount}</strong></span>`,
      footerActions: [
        {
          id: 'chq-back',
          label: 'Back (Esc)',
          variant: 'secondary',
          onClick: () => options.onEscape?.(),
        },
      ],
    });

    const mainEl = shell.mainEl;
    if (mainEl) {
      mainEl.querySelector('[data-chq-action="open-filter-drawer"]')?.addEventListener('click', () => {
        openBankFilterDrawer();
      });
      mainEl.querySelector('[data-chq-action="create-bank-ledger"]')?.addEventListener('click', () => {
        void openInlineAltCLedgerModal({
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
      });
      mainEl.querySelector('[data-chq-action="new-cheque-book"]')?.addEventListener('click', () => {
        openRegisterChequeBookModal();
      });
      mainEl.querySelector('[data-chq-action="export-positive-pay"]')?.addEventListener('click', () => {
        triggerPositivePayExport();
      });
      mainEl.querySelectorAll<HTMLButtonElement>('[data-chq-status-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          statusFilter = btn.dataset.chqStatusTab as AnkeChequeRegisterFilterStatus;
          activeIndex = 0;
          renderScreen();
        });
      });
      mainEl.querySelector('[data-chq-action="regularize-pdc"]')?.addEventListener('click', () => {
        const lf = getActiveLeaf();
        if (lf) void triggerRegularizePdc(lf);
      });
      mainEl.querySelector('[data-chq-action="bounce-cheque"]')?.addEventListener('click', () => {
        const lf = getActiveLeaf();
        if (lf) openBounceReversalModal(lf);
      });
      mainEl.querySelector('[data-chq-action="cancel-leaf"]')?.addEventListener('click', () => {
        const lf = getActiveLeaf();
        if (lf) openCancelLeafModal(lf);
      });
      mainEl.querySelector('[data-chq-action="print-cts"]')?.addEventListener('click', () => {
        const lf = getActiveLeaf();
        if (lf) triggerOpenPrintPreview(lf);
      });

      const vtableHost = mainEl.querySelector<HTMLElement>('[data-chq-vtable-host]');
      if (vtableHost && dataset.activeBankLedger) {
        vTable = createVirtualScrollTable<AnkeChequeLeafRecord>(vtableHost, {
          items: visibleLeaves,
          columns,
          rowHeight: 38,
          viewportHeight: 410,
          initialActiveIndex: activeIndex,
          ariaLabel: 'Anke Cloud OS Cheque Register',
          emptyTitle:
            dataset.books.length === 0
              ? 'No Cheque Book Range Configured'
              : 'No Cheque Leaves Match This Filter',
          emptySubtitle:
            dataset.books.length === 0
              ? 'Press Alt+C to register a cheque book range (e.g. 000101–000150) for this bank account.'
              : 'Switch status tabs or view all leaves to inspect available and cleared cheques.',
          emptyActionLabel:
            dataset.books.length === 0 ? '+ Register Cheque Book (Alt+C)' : 'Show All Leaves',
          onEmptyAction: () => {
            if (dataset.books.length === 0) {
              openRegisterChequeBookModal();
            } else {
              statusFilter = 'ALL';
              renderScreen();
            }
          },
          onActiveIndexChange: (idx) => {
            activeIndex = idx;
          },
          onSelectRow: (item) => {
            if (item.voucherId) {
              options.onOpenVoucher?.(item.voucherId, item.voucherType);
            }
          },
          onAlterRow: (item) => {
            if (item.voucherId) {
              options.onOpenVoucher?.(item.voucherId, item.voucherType);
            }
          },
          onEscape: () => options.onEscape?.(),
        });
      }
    }

    kbController = attachUniversalAnkeKeyboard(container, {
      screenName: 'Cheque Register & CTS-2010 Printing',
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
      onCreateMaster: () => openRegisterChequeBookModal(),
      onPrint: () => {
        const lf = getActiveLeaf();
        if (lf && lf.direction === 'ISSUED' && lf.status !== 'AVAILABLE' && lf.status !== 'CANCELLED') {
          triggerOpenPrintPreview(lf);
        }
      },
      onEscape: () => {
        if (activeModalEl) {
          closeActiveModal();
        } else if (bankDrawerHandle) {
          closeBankDrawer();
        } else {
          options.onEscape?.();
        }
      },
      getCurrentIsoDate: () => referenceTodayIso,
      getFyStart: () => fyKey,
    });
  };

  const reloadData = async (): Promise<void> => {
    dataset = await loadBankChequeDataset(companyId, selectedBankId || undefined, {
      ...options,
      vault,
      fyKey,
      referenceTodayIso,
    });
    if (dataset.activeBankLedger) selectedBankId = dataset.activeBankLedger.id;
    renderScreen();
  };

  const selectBankLedger = async (bankLedgerId: string): Promise<void> => {
    selectedBankId = bankLedgerId;
    activeIndex = 0;
    await reloadData();
  };

  container.addEventListener('keydown', onScreenKeyDown);
  renderScreen();

  return {
    refresh: reloadData,
    selectBankLedger,
    setStatusFilter: (next) => {
      statusFilter = next;
      activeIndex = 0;
      renderScreen();
    },
    getSummary: () => ({ ...dataset.summary }),
    getVisibleLeaves: () => [...visibleLeaves],
    exportPositivePay: triggerPositivePayExport,
    destroy: () => {
      destroyed = true;
      container.removeEventListener('keydown', onScreenKeyDown);
      closeActiveModal();
      closeBankDrawer();
      printHandle?.destroy();
      vTable?.destroy();
      kbController?.destroy();
      shell?.destroy();
    },
  };
}
