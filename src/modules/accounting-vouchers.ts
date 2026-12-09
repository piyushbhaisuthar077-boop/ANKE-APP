/**
 * ANKE CLOUD OS — CORE ACCOUNTING VOUCHERS ENGINE
 * Unified F4: Contra, F5: Payment, F6: Receipt, and F7: Journal Module
 * Enforces Rules 1, 2, 3, 4, 8, 12, 14, 15, 17, 18, 19, 21, 22, 23, 24, 25, 28,
 * 32, 33, 39, 48, 49, 55, 57, 61, 62, 65, 66, 67, 70, 91, 92, 99, and 100
 * from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Full-Width 60-30-10 Matte Ivory Split-Canvas (`openAccountingVoucherScreen`):
 *    - Rule 99 Default Entry Modes: F4 Contra, F5 Payment, and F6 Receipt open in
 *      Single-Entry Mode (top Cash/Bank Account card with live closing balance +
 *      full-width Particulars table); F7 Journal opens in Double-Entry Mode with
 *      exact ₹0.01 `Total Debit === Total Credit` validation.
 *    - `Ctrl+H` toggles seamlessly between Single-Entry and Double-Entry mode
 *      without losing entered lines, amounts, bill references, or allocations.
 *    - Rule 100 Left-Overlay Selection Drawer (`renderFuzzySelectionList`) directly
 *      over the left F-series sidebar with `+ Alt+C` quick ledger creation
 *      (`openInlineAltCLedgerModal`), `Ctrl+Enter` in-place alteration
 *      (`openLedgerMasterForm`), and bottom contextual card showing live closing
 *      balance & last narration.
 * 2. Voucher-Specific Rules & Statutory Alerts:
 *    - `F4: Contra` (Rule 70): Restricts ledgers strictly to Cash-in-Hand, Bank
 *      Accounts, and Bank OD A/c; blocks self-transfer; captures Instrument Type
 *      (`Cash | Cheque | NEFT | RTGS | UPI`), Instrument No., Instrument Date,
 *      and optional Cash Denomination breakdown (`₹500`, `₹200`, `₹100`, `₹50`, `₹20`, `₹10`).
 *    - `F5: Payment` Staff Salary Advance (`ઉપાડ`) Separation (Rule 55): One-click
 *      routing to `Staff Salary Advance (ઉપાડ)` under `Loans & Advances (Asset)`
 *      (Current Assets), keeping advances isolated from `Salary Expense`.
 *    - Cash Limits & Negative Cash Guards (Rules 14, 15, 57): Real-time inline
 *      alert strip & 2-second non-blocking Toast for Section 40A(3) (`> ₹10,000`/day
 *      cash payment), Section 269ST (`>= ₹2,00,000` cash receipt), and Negative
 *      `Cash-in-Hand` (`Cr`) balance.
 * 3. Integrated Platform Controls:
 *    - RBAC & GST/ITR Lock Date Guard (`checkRolePermission`, `validateVoucherDateLock`),
 *      auto/sub-series Voucher Numbering (`generateNextVoucherNumber`, `commitVoucherNumber`),
 *      Sticky Working Date (`getEffectiveVoucherDate`, `recordStickyVoucherDate`),
 *      Smart Narration (`attachSmartNarrationInput`, `Ctrl+R`, `Alt+R`), `Alt+2`
 *      Duplication, `PDC` & `Optional / Memorandum` tags, F11-gated Cost Center
 *      Allocation (`openCostCenterAllocationModal`), Budget Variance Warning
 *      (`checkBudgetVariance`), Dynamic `"PAYMENT_RECEIPT"` UDFs (`renderDynamicUdfFields`),
 *      Maker-Checker `PENDING_APPROVAL` governance, tamper-proof SHA-256 `edit_log.anke`,
 *      and encrypted `vouchers_YYYY_YY.anke` persistence + live `AnkeAccountingEngine` sync.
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
  AnkeLedgerBalance,
  AnkeLedgerRecord,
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
import { getActiveCompanyContext } from './company-manager';
import { isFeatureEnabled, loadCompanyFeatureConfig } from './company-features-f11';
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
  AnkeCostCenterAllocationItem,
  AnkeVoucherTypeCode,
  checkBudgetVariance,
  commitVoucherNumber,
  generateNextVoucherNumber,
  openCostCenterAllocationModal,
  resolveIndianFyFromIsoDate,
  validateCostCenterAllocations,
} from './voucher-numbering-costcenters-budgets';
import {
  AnkeBillAllocationItem,
  computePartyPendingBillsFromData,
  openBillWiseAllocationDrawer,
  shouldTriggerBillByBill,
  summarizeBillAllocations,
  validateBillAllocations,
} from './bill-by-bill-engine';

// ============================================================================
// 1. Types & Constants (Rules 4, 14, 33, 55, 57, 70, 99)
// ============================================================================

export type AnkeAccountingVoucherType =
  | 'F4_CONTRA'
  | 'F5_PAYMENT'
  | 'F6_RECEIPT'
  | 'F7_JOURNAL';

export type AnkeVoucherEntryMode = 'SINGLE_ENTRY' | 'DOUBLE_ENTRY';

export type AnkePaymentInstrumentType = 'Cash' | 'Cheque' | 'NEFT' | 'RTGS' | 'UPI';

export type AnkeVoucherLifecycleTag = 'REGULAR' | 'OPTIONAL' | 'MEMORANDUM';

export interface AnkeCashDenominationBreakdown {
  d500: number;
  d200: number;
  d100: number;
  d50: number;
  d20: number;
  d10: number;
}

export const ANKE_CASH_DENOMINATION_NOTES: readonly {
  key: keyof AnkeCashDenominationBreakdown;
  faceValue: number;
  label: string;
}[] = Object.freeze([
  { key: 'd500', faceValue: 500, label: '₹500' },
  { key: 'd200', faceValue: 200, label: '₹200' },
  { key: 'd100', faceValue: 100, label: '₹100' },
  { key: 'd50', faceValue: 50, label: '₹50' },
  { key: 'd20', faceValue: 20, label: '₹20' },
  { key: 'd10', faceValue: 10, label: '₹10' },
]);

export const ANKE_PAYMENT_INSTRUMENT_TYPES: readonly AnkePaymentInstrumentType[] = Object.freeze([
  'Cash',
  'Cheque',
  'NEFT',
  'RTGS',
  'UPI',
]);

export const SECTION_40A3_DAILY_CASH_PAYMENT_LIMIT = 10000;
export const SECTION_269ST_CASH_RECEIPT_LIMIT = 200000;
export const STAFF_SALARY_ADVANCE_LEDGER_NAME = 'Staff Salary Advance (ઉપાડ)';
export const STAFF_SALARY_ADVANCE_GROUP_ID = 'GRP_LOANS_ADVANCES_ASSET';

export interface AnkeAccountingVoucherLine {
  id: string;
  /** Used in Double-Entry mode (`Dr` / `Cr`); automatically derived in Single-Entry mode. */
  side: AnkeEntrySide;
  ledgerId: string;
  ledgerName: string;
  billRef: string;
  /** Structured Bill-by-Bill allocations (`New Ref`, `Agst Ref`, `Advance`, `On Account` — Rule 10). */
  billAllocations?: AnkeBillAllocationItem[];
  paymentMode: AnkePaymentInstrumentType;
  instrumentNo: string;
  instrumentDate: string;
  amount: number;
  costCenterAllocations: AnkeCostCenterAllocationItem[];
}

export interface AnkeAccountingVoucherDraft {
  id?: string;
  voucherType: AnkeAccountingVoucherType;
  entryMode: AnkeVoucherEntryMode;
  voucherNo: string;
  seriesId?: string;
  date: string;
  /** Header Cash/Bank account used in Single-Entry mode (`F4`, `F5`, `F6`). */
  accountLedgerId: string;
  accountLedgerName: string;
  /** Header instrument metadata (primarily used by `F4: Contra`). */
  instrumentType: AnkePaymentInstrumentType;
  instrumentNo: string;
  instrumentDate: string;
  /** Optional Cash Denomination breakdown for `F4: Contra` (Rule 70). */
  cashDenominations: AnkeCashDenominationBreakdown;
  /** Staff Salary Advance (`ઉપાડ`) separation toggle for `F5: Payment` (Rule 55). */
  isStaffSalaryAdvance: boolean;
  staffEmployeeName: string;
  /** PDC & Optional / Memorandum voucher tags (Rule 33). */
  isPostDated: boolean;
  pdcDate: string;
  voucherStatusTag: AnkeVoucherLifecycleTag;
  lines: AnkeAccountingVoucherLine[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
}

export type AnkeStatutoryAlertCode =
  | 'SECTION_40A3_CASH_PAYMENT'
  | 'SECTION_269ST_CASH_RECEIPT'
  | 'NEGATIVE_CASH_BALANCE';

export interface AnkeStatutoryAlert {
  code: AnkeStatutoryAlertCode;
  severity: 'warning' | 'danger';
  title: string;
  message: string;
  ledgerId?: string;
  ledgerName?: string;
  amount?: number;
}

export interface AnkePersistedAccountingVoucher extends AnkeVoucherRecord {
  id: string;
  voucherNo: string;
  voucherType: AnkeAccountingVoucherType;
  type: 'CONTRA' | 'PAYMENT' | 'RECEIPT' | 'JOURNAL';
  entryMode: AnkeVoucherEntryMode;
  seriesId?: string;
  date: string;
  fyKey: string;
  accountLedgerId?: string;
  accountLedgerName?: string;
  instrumentType?: AnkePaymentInstrumentType;
  instrumentNo?: string;
  instrumentDate?: string;
  cashDenominations?: AnkeCashDenominationBreakdown;
  isStaffSalaryAdvance?: boolean;
  staffEmployeeName?: string;
  isPostDated: boolean;
  pdcDate?: string;
  voucherStatusTag: AnkeVoucherLifecycleTag;
  status: 'active' | 'optional' | 'memorandum';
  approvalStatus: AnkeApprovalStatus;
  submittedBy: string;
  submittedRole: AnkeUserRole;
  submittedAt: string;
  totalAmount: number;
  entries: AnkePostingEntry[];
  lines: AnkeAccountingVoucherLine[];
  narration: string;
  udfValues: AnkeUdfValuesMap;
  statutoryWarnings: AnkeStatutoryAlert[];
  budgetWarnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AnkeAccountingVoucherVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  enableMakerCheckerOverride?: boolean;
  udfDefinitions?: readonly AnkeCustomUdfDefinition[];
}

export interface SaveAccountingVoucherResult {
  success: boolean;
  voucher?: AnkePersistedAccountingVoucher;
  error?: string;
  errors?: string[];
  statutoryAlerts?: AnkeStatutoryAlert[];
  budgetWarnings?: string[];
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
}

export interface OpenAccountingVoucherScreenOptions extends AnkeAccountingVoucherVaultOptions {
  companyId?: string;
  companyName?: string;
  voucherType?: AnkeAccountingVoucherType;
  voucherId?: string;
  initialDraft?: Partial<AnkeAccountingVoucherDraft>;
  fyKey?: string;
  onSaved?: (voucher: AnkePersistedAccountingVoucher) => void;
  onSwitchVoucherType?: (voucherType: AnkeAccountingVoucherType) => void;
  onClose?: () => void;
}

export interface AnkeAccountingVoucherScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeAccountingVoucherDraft;
  toggleEntryMode: () => AnkeVoucherEntryMode;
  switchVoucherType: (nextType: AnkeAccountingVoucherType) => Promise<void>;
  focusFirst: () => void;
  duplicateCurrent: () => Promise<void>;
  save: () => Promise<SaveAccountingVoucherResult>;
  destroy: () => void;
}

interface VoucherTypeMeta {
  code: AnkeAccountingVoucherType;
  legacyType: 'CONTRA' | 'PAYMENT' | 'RECEIPT' | 'JOURNAL';
  badge: string;
  title: string;
  shortcut: string;
  accountLabel: string;
  defaultLineSide: AnkeEntrySide;
  accountSide: AnkeEntrySide;
}

const VOUCHER_TYPE_META: Record<AnkeAccountingVoucherType, VoucherTypeMeta> = {
  F4_CONTRA: {
    code: 'F4_CONTRA',
    legacyType: 'CONTRA',
    badge: 'F4: Contra',
    title: 'Contra Voucher',
    shortcut: 'F4',
    accountLabel: 'Account',
    defaultLineSide: 'Cr',
    accountSide: 'Dr',
  },
  F5_PAYMENT: {
    code: 'F5_PAYMENT',
    legacyType: 'PAYMENT',
    badge: 'F5: Payment',
    title: 'Payment Voucher',
    shortcut: 'F5',
    accountLabel: 'Account',
    defaultLineSide: 'Dr',
    accountSide: 'Cr',
  },
  F6_RECEIPT: {
    code: 'F6_RECEIPT',
    legacyType: 'RECEIPT',
    badge: 'F6: Receipt',
    title: 'Receipt Voucher',
    shortcut: 'F6',
    accountLabel: 'Account',
    defaultLineSide: 'Cr',
    accountSide: 'Dr',
  },
  F7_JOURNAL: {
    code: 'F7_JOURNAL',
    legacyType: 'JOURNAL',
    badge: 'F7: Journal',
    title: 'Journal Voucher',
    shortcut: 'F7',
    accountLabel: 'Account',
    defaultLineSide: 'Dr',
    accountSide: 'Cr',
  },
};

// ============================================================================
// 2. Pure Helpers — Mode Defaults, Cash/Bank Ancestry, Denominations & Dates
// ============================================================================

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function createLineId(index: number): string {
  return `AVL_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createEmptyCashDenominations(): AnkeCashDenominationBreakdown {
  return { d500: 0, d200: 0, d100: 0, d50: 0, d20: 0, d10: 0 };
}

export function computeCashDenominationTotal(
  denom: Partial<AnkeCashDenominationBreakdown> | null | undefined
): number {
  if (!denom) return 0;
  let total = 0;
  for (const note of ANKE_CASH_DENOMINATION_NOTES) {
    const count = Math.max(0, Math.floor(Number(denom[note.key]) || 0));
    total += count * note.faceValue;
  }
  return roundToPaise(total);
}

/**
 * Rule 99 Default Entry Modes:
 * - `F4_CONTRA`, `F5_PAYMENT`, `F6_RECEIPT` open in `SINGLE_ENTRY` by default.
 * - `F7_JOURNAL` opens in `DOUBLE_ENTRY` by default.
 */
export function getDefaultEntryModeForVoucherType(
  voucherType: AnkeAccountingVoucherType
): AnkeVoucherEntryMode {
  return voucherType === 'F7_JOURNAL' ? 'DOUBLE_ENTRY' : 'SINGLE_ENTRY';
}

export function createEmptyAccountingVoucherLine(
  side: AnkeEntrySide = 'Dr',
  paymentMode: AnkePaymentInstrumentType = 'Cash'
): AnkeAccountingVoucherLine {
  return {
    id: createLineId(0),
    side,
    ledgerId: '',
    ledgerName: '',
    billRef: '',
    paymentMode,
    instrumentNo: '',
    instrumentDate: '',
    amount: 0,
    costCenterAllocations: [],
  };
}

export function createInitialAccountingVoucherDraft(
  voucherType: AnkeAccountingVoucherType,
  dateIso: string,
  voucherNo = '',
  seriesId?: string
): AnkeAccountingVoucherDraft {
  const entryMode = getDefaultEntryModeForVoucherType(voucherType);
  const meta = VOUCHER_TYPE_META[voucherType];
  const lines: AnkeAccountingVoucherLine[] =
    entryMode === 'DOUBLE_ENTRY'
      ? [
          createEmptyAccountingVoucherLine('Dr', 'Cash'),
          createEmptyAccountingVoucherLine('Cr', 'Cash'),
        ]
      : [createEmptyAccountingVoucherLine(meta.defaultLineSide, 'Cash')];

  return {
    voucherType,
    entryMode,
    voucherNo,
    seriesId,
    date: dateIso,
    accountLedgerId: '',
    accountLedgerName: '',
    instrumentType: 'Cash',
    instrumentNo: '',
    instrumentDate: dateIso,
    cashDenominations: createEmptyCashDenominations(),
    isStaffSalaryAdvance: false,
    staffEmployeeName: '',
    isPostDated: false,
    pdcDate: '',
    voucherStatusTag: 'REGULAR',
    lines,
    narration: '',
    udfValues: {},
  };
}

function findLedgerGroup(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): AnkeAccountGroup | null {
  if (!ledger) return null;
  const gId = String((ledger as AnkeLedgerMasterRecord).groupId ?? '').trim();
  if (gId) {
    const byId = groups.find((g) => g.id === gId);
    if (byId) return byId;
  }
  const gName = normalizeNameKey(ledger.group || ledger.parent || '');
  if (gName) {
    const byName = groups.find((g) => normalizeNameKey(g.name) === gName);
    if (byName) return byName;
  }
  return null;
}

export function isCashLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): boolean {
  if (!ledger) return false;
  const grp = findLedgerGroup(ledger, groups);
  if (grp) {
    const chain = resolveLedgerGroupAncestry(grp, groups);
    return chain.some(
      (g) => g.id === 'GRP_CASH_IN_HAND' || normalizeNameKey(g.name) === 'cash-in-hand'
    );
  }
  const raw = normalizeNameKey(ledger.group || ledger.parent || ledger.name);
  return raw === 'cash-in-hand' || raw === 'cash';
}

export function isBankLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): boolean {
  if (!ledger) return false;
  const grp = findLedgerGroup(ledger, groups);
  if (grp) {
    const chain = resolveLedgerGroupAncestry(grp, groups);
    return chain.some(
      (g) =>
        g.id === 'GRP_BANK_ACCOUNTS' ||
        g.id === 'GRP_BANK_OD_AC' ||
        normalizeNameKey(g.name) === 'bank accounts' ||
        normalizeNameKey(g.name) === 'bank od a/c'
    );
  }
  const raw = normalizeNameKey(ledger.group || ledger.parent || '');
  return raw.includes('bank');
}

export function isContraEligibleLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): boolean {
  return isCashLedger(ledger, groups) || isBankLedger(ledger, groups);
}

export function isExpenseOrIncomeLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): boolean {
  if (!ledger) return false;
  const grp = findLedgerGroup(ledger, groups);
  if (!grp) return false;
  return grp.nature === 'EXPENSES' || grp.nature === 'INCOME';
}

export function isSalaryExpenseLedger(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): boolean {
  if (!ledger) return false;
  const nameKey = normalizeNameKey(ledger.name);
  const grp = findLedgerGroup(ledger, groups);
  const isExpenseGroup = grp?.nature === 'EXPENSES';
  return (
    isExpenseGroup &&
    (nameKey.includes('salary') || nameKey.includes('wages') || nameKey.includes('payroll'))
  );
}

/**
 * Filters selectable ledgers for an accounting voucher slot (`ACCOUNT` header vs `PARTICULARS` row).
 * - `ACCOUNT` header slot (Single-Entry `F4/F5/F6`): Cash-in-Hand, Bank Accounts, Bank OD A/c only.
 * - `F4_CONTRA` Particulars: Cash-in-Hand, Bank Accounts, Bank OD A/c only (Rule 70).
 * - `F5_PAYMENT` / `F6_RECEIPT` / `F7_JOURNAL` Particulars: all active ledgers.
 */
export function filterLedgersForAccountingVoucher(
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[],
  voucherType: AnkeAccountingVoucherType,
  slot: 'ACCOUNT' | 'PARTICULARS'
): AnkeLedgerMasterRecord[] {
  const active = ledgers.filter((l) => l.active !== false);
  if (slot === 'ACCOUNT' || voucherType === 'F4_CONTRA') {
    return active.filter((l) => isContraEligibleLedger(l, groups));
  }
  return active;
}

/**
 * `Ctrl+H` Lossless Mode Toggle between Single-Entry and Double-Entry (Rule 99).
 * Preserves every entered ledger, amount, bill reference, instrument reference,
 * and cost center allocation without dropping data.
 */
export function toggleAccountingVoucherMode(
  draft: AnkeAccountingVoucherDraft,
  ledgers: readonly AnkeLedgerMasterRecord[] = [],
  groups: readonly AnkeAccountGroup[] = []
): AnkeAccountingVoucherDraft {
  const meta = VOUCHER_TYPE_META[draft.voucherType];

  if (draft.entryMode === 'SINGLE_ENTRY') {
    const nextLines: AnkeAccountingVoucherLine[] = [];
    let totalPaise = 0;

    for (const line of draft.lines) {
      const cleanAmt = roundToPaise(Math.max(0, Number(line.amount) || 0));
      if (!line.ledgerId && !line.ledgerName && cleanAmt <= 0) continue;
      totalPaise += toPaise(cleanAmt);
      nextLines.push({
        ...line,
        side: meta.defaultLineSide,
        amount: cleanAmt,
        costCenterAllocations: line.costCenterAllocations.map((a) => ({ ...a })),
      });
    }

    const headerAmount = roundToPaise(totalPaise / 100);
    if (draft.accountLedgerId || draft.accountLedgerName || headerAmount > 0) {
      nextLines.push({
        id: createLineId(nextLines.length + 1),
        side: meta.accountSide,
        ledgerId: draft.accountLedgerId,
        ledgerName: draft.accountLedgerName,
        billRef: '',
        paymentMode: draft.instrumentType,
        instrumentNo: draft.instrumentNo,
        instrumentDate: draft.instrumentDate || draft.date,
        amount: headerAmount,
        costCenterAllocations: [],
      });
    }

    while (nextLines.length < 2) {
      const neededSide: AnkeEntrySide = nextLines.length === 0 ? 'Dr' : 'Cr';
      nextLines.push(createEmptyAccountingVoucherLine(neededSide, draft.instrumentType));
    }

    return {
      ...draft,
      entryMode: 'DOUBLE_ENTRY',
      lines: nextLines,
    };
  }

  // DOUBLE_ENTRY -> SINGLE_ENTRY
  const ledgerMap = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerMap.set(l.id, l);

  let accountIdx = -1;
  // Prefer a Cash/Bank line on the expected account side for F4/F5/F6
  for (let i = 0; i < draft.lines.length; i += 1) {
    const line = draft.lines[i];
    if (line.side !== meta.accountSide) continue;
    const led = ledgerMap.get(line.ledgerId);
    if (isContraEligibleLedger(led, groups) || (!led && line.ledgerId === draft.accountLedgerId && line.ledgerId)) {
      accountIdx = i;
      break;
    }
  }
  // Fallback to last line on expected account side
  if (accountIdx < 0) {
    for (let i = draft.lines.length - 1; i >= 0; i -= 1) {
      if (draft.lines[i].side === meta.accountSide && (draft.lines[i].ledgerId || draft.lines[i].ledgerName)) {
        accountIdx = i;
        break;
      }
    }
  }

  const lifted = accountIdx >= 0 ? draft.lines[accountIdx] : null;
  const remaining: AnkeAccountingVoucherLine[] = draft.lines
    .filter((_, idx) => idx !== accountIdx)
    .filter((l) => l.ledgerId || l.ledgerName || l.amount > 0)
    .map((l) => ({
      ...l,
      side: meta.defaultLineSide,
      costCenterAllocations: l.costCenterAllocations.map((a) => ({ ...a })),
    }));

  if (remaining.length === 0) {
    remaining.push(createEmptyAccountingVoucherLine(meta.defaultLineSide, draft.instrumentType));
  }

  return {
    ...draft,
    entryMode: 'SINGLE_ENTRY',
    accountLedgerId: lifted?.ledgerId || draft.accountLedgerId,
    accountLedgerName: lifted?.ledgerName || draft.accountLedgerName,
    instrumentType: lifted?.paymentMode || draft.instrumentType,
    instrumentNo: lifted?.instrumentNo || draft.instrumentNo,
    instrumentDate: lifted?.instrumentDate || draft.instrumentDate,
    lines: remaining,
  };
}

// ============================================================================
// 3. Live Closing Balance, Statutory Alerts & Double-Entry Builder
// ============================================================================

function isFinalizedFinancialVoucher(voucher: AnkeVoucherRecord): boolean {
  if (!voucher || voucher.cancelled) return false;
  const raw = voucher as Record<string, unknown>;
  const impact = String(raw.impactMode || '').trim().toUpperCase();
  if (impact === 'NON_ACCOUNTING' || impact === 'ORDER_BOOK') {
    return false;
  }
  const status = String(voucher.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'optional' || status === 'memorandum') {
    return false;
  }
  const tag = String(raw.voucherStatusTag || '').toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') {
    return false;
  }
  const approval = String(raw.approvalStatus || '').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') {
    return false;
  }
  return true;
}

/**
 * Computes exact 1-paisa live closing balance for a ledger from its opening balance,
 * finalized vouchers in the active FY, and optional in-progress draft postings (Rule 17).
 */
export function computeLiveLedgerBalance(
  ledger: AnkeLedgerMasterRecord | AnkeLedgerRecord | null | undefined,
  vouchers: readonly AnkeVoucherRecord[],
  excludeVoucherId?: string,
  draftPostings: readonly AnkePostingEntry[] = []
): AnkeLedgerBalance {
  if (!ledger) {
    return { ledgerId: '', amount: 0, side: 'Dr', netDr: 0 };
  }

  const openingAmt = roundToPaise(Math.abs(Number(ledger.openingBalance) || 0));
  const openType = String(ledger.openingType || 'Dr').trim().toLowerCase();
  let netDrPaise = openType === 'cr' || openType === 'credit'
    ? -toPaise(openingAmt)
    : toPaise(openingAmt);

  const targetId = String(ledger.id || '').trim();
  const targetNameKey = normalizeNameKey(ledger.name);

  for (const vch of vouchers) {
    if (!vch) continue;
    if (excludeVoucherId && vch.id === excludeVoucherId) continue;
    if (!isFinalizedFinancialVoucher(vch)) continue;
    if (!Array.isArray(vch.entries)) continue;

    for (const entry of vch.entries) {
      if (!entry) continue;
      const matchesId = Boolean(entry.ledgerId && entry.ledgerId === targetId);
      const matchesName = !entry.ledgerId && normalizeNameKey(entry.ledgerName) === targetNameKey;
      if (!matchesId && !matchesName) continue;
      const amtPaise = toPaise(Math.abs(Number(entry.amount) || 0));
      netDrPaise += entry.side === 'Dr' ? amtPaise : -amtPaise;
    }
  }

  for (const entry of draftPostings) {
    if (!entry) continue;
    const matchesId = Boolean(entry.ledgerId && entry.ledgerId === targetId);
    const matchesName = !entry.ledgerId && normalizeNameKey(entry.ledgerName) === targetNameKey;
    if (!matchesId && !matchesName) continue;
    const amtPaise = toPaise(Math.abs(Number(entry.amount) || 0));
    netDrPaise += entry.side === 'Dr' ? amtPaise : -amtPaise;
  }

  const netDr = roundToPaise(netDrPaise / 100);
  return {
    ledgerId: targetId,
    amount: roundToPaise(Math.abs(netDr)),
    side: netDr >= 0 ? 'Dr' : 'Cr',
    netDr,
  };
}

export function formatLedgerBalanceDisplay(balance: AnkeLedgerBalance): string {
  return `₹ ${formatInrAmount(balance.amount)} ${balance.side}`;
}

export interface BuildPostingsResult {
  valid: boolean;
  entries: AnkePostingEntry[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  errors: string[];
}

/**
 * Converts a Single-Entry or Double-Entry accounting voucher draft into balanced
 * Double-Entry ledger postings and enforces:
 * - Exact `₹0.01` `Total Debit === Total Credit` reconciliation (Rules 4 & 39).
 * - `F4: Contra` Cash/Bank-only ledger restriction & non-self-transfer guard (Rule 70).
 * - `F5: Payment` Staff Salary Advance (`ઉપાડ`) separation guard (Rule 55).
 * - Cost Center reconciliation validation when allocations are attached (Rule 48).
 */
export function buildDoubleEntryPostingsFromDraft(
  draft: AnkeAccountingVoucherDraft,
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[]
): BuildPostingsResult {
  const errors: string[] = [];
  const entries: AnkePostingEntry[] = [];
  const meta = VOUCHER_TYPE_META[draft.voucherType];

  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  const ledgerByName = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) {
    ledgerById.set(l.id, l);
    ledgerByName.set(normalizeNameKey(l.name), l);
  }

  const resolveLedger = (id: string, name: string): AnkeLedgerMasterRecord | null =>
    (id ? ledgerById.get(id) ?? null : null) ||
    (name ? ledgerByName.get(normalizeNameKey(name)) ?? null : null);

  if (draft.entryMode === 'SINGLE_ENTRY') {
    const headerLedger = resolveLedger(draft.accountLedgerId, draft.accountLedgerName);
    if (!headerLedger) {
      errors.push('Select a valid Cash or Bank Account in the header before saving.');
    } else if (!isContraEligibleLedger(headerLedger, groups)) {
      errors.push(
        `Header Account "${headerLedger.name}" must belong to Cash-in-Hand, Bank Accounts, or Bank OD A/c.`
      );
    }

    let sumPaise = 0;
    const populatedLines = draft.lines.filter(
      (l) => l.ledgerId.trim() || l.ledgerName.trim() || Number(l.amount) > 0
    );

    if (populatedLines.length === 0) {
      errors.push('Enter at least one Particulars row with a ledger and amount greater than ₹0.00.');
    }

    populatedLines.forEach((line, idx) => {
      const rowNum = idx + 1;
      const lineLedger = resolveLedger(line.ledgerId, line.ledgerName);
      const amt = roundToPaise(Number(line.amount) || 0);

      if (!lineLedger) {
        errors.push(`Row ${rowNum}: Select a valid ledger from the list.`);
      } else {
        if (draft.voucherType === 'F4_CONTRA') {
          if (!isContraEligibleLedger(lineLedger, groups)) {
            errors.push(
              `Row ${rowNum}: F4 Contra permits only Cash-in-Hand, Bank Accounts, or Bank OD A/c ledgers ("${lineLedger.name}" is not allowed).`
            );
          }
          if (headerLedger && lineLedger.id === headerLedger.id) {
            errors.push(
              `Row ${rowNum}: Contra transfer cannot debit and credit the same Cash/Bank account ("${lineLedger.name}").`
            );
          }
        }
        if (
          draft.voucherType === 'F5_PAYMENT' &&
          draft.isStaffSalaryAdvance &&
          isSalaryExpenseLedger(lineLedger, groups)
        ) {
          errors.push(
            `Row ${rowNum}: Staff Salary Advance (ઉપાડ) must be posted to "${STAFF_SALARY_ADVANCE_LEDGER_NAME}" under Loans & Advances (Asset), not "${lineLedger.name}".`
          );
        }
      }

      if (amt <= 0) {
        errors.push(`Row ${rowNum}: Amount must be greater than ₹0.00.`);
      }

      if (line.costCenterAllocations.length > 0 && amt > 0) {
        const ccCheck = validateCostCenterAllocations(amt, line.costCenterAllocations);
        if (!ccCheck.valid) {
          errors.push(`Row ${rowNum} Cost Centers: ${ccCheck.errors[0]}`);
        }
      }

      if (lineLedger && amt > 0) {
        sumPaise += toPaise(amt);
        entries.push({
          ledgerId: lineLedger.id,
          ledgerName: lineLedger.name,
          side: meta.defaultLineSide,
          amount: amt,
          billRef: line.billRef.trim() || undefined,
          billAllocations:
            Array.isArray(line.billAllocations) && line.billAllocations.length > 0
              ? line.billAllocations.map((b) => ({ ...b }))
              : undefined,
          paymentMode: line.paymentMode,
          instrumentNo: line.instrumentNo.trim() || undefined,
          instrumentDate: line.instrumentDate.trim() || undefined,
          costCenterAllocations:
            line.costCenterAllocations.length > 0
              ? line.costCenterAllocations.map((a) => ({ ...a }))
              : undefined,
        });
      }
    });

    const totalAmt = roundToPaise(sumPaise / 100);
    if (headerLedger && totalAmt > 0) {
      entries.push({
        ledgerId: headerLedger.id,
        ledgerName: headerLedger.name,
        side: meta.accountSide,
        amount: totalAmt,
        paymentMode: draft.instrumentType,
        instrumentNo: draft.instrumentNo.trim() || undefined,
        instrumentDate: draft.instrumentDate.trim() || undefined,
      });
    }
  } else {
    // DOUBLE_ENTRY mode
    const populatedLines = draft.lines.filter(
      (l) => l.ledgerId.trim() || l.ledgerName.trim() || Number(l.amount) > 0
    );

    if (populatedLines.length < 2) {
      errors.push('Double-Entry voucher requires at least one Debit (Dr) and one Credit (Cr) line.');
    }

    const drIds = new Set<string>();
    const crIds = new Set<string>();

    populatedLines.forEach((line, idx) => {
      const rowNum = idx + 1;
      const lineLedger = resolveLedger(line.ledgerId, line.ledgerName);
      const amt = roundToPaise(Number(line.amount) || 0);

      if (!lineLedger) {
        errors.push(`Row ${rowNum}: Select a valid ledger from the list.`);
      } else {
        if (line.side === 'Dr') drIds.add(lineLedger.id);
        else crIds.add(lineLedger.id);

        if (draft.voucherType === 'F4_CONTRA' && !isContraEligibleLedger(lineLedger, groups)) {
          errors.push(
            `Row ${rowNum}: F4 Contra permits only Cash-in-Hand, Bank Accounts, or Bank OD A/c ledgers ("${lineLedger.name}" is not allowed).`
          );
        }
        if (
          draft.voucherType === 'F5_PAYMENT' &&
          draft.isStaffSalaryAdvance &&
          line.side === 'Dr' &&
          isSalaryExpenseLedger(lineLedger, groups)
        ) {
          errors.push(
            `Row ${rowNum}: Staff Salary Advance (ઉપાડ) must be posted to "${STAFF_SALARY_ADVANCE_LEDGER_NAME}" under Loans & Advances (Asset), not "${lineLedger.name}".`
          );
        }
      }

      if (amt <= 0) {
        errors.push(`Row ${rowNum}: Amount must be greater than ₹0.00.`);
      }

      if (line.costCenterAllocations.length > 0 && amt > 0) {
        const ccCheck = validateCostCenterAllocations(amt, line.costCenterAllocations);
        if (!ccCheck.valid) {
          errors.push(`Row ${rowNum} Cost Centers: ${ccCheck.errors[0]}`);
        }
      }

      if (lineLedger && amt > 0) {
        entries.push({
          ledgerId: lineLedger.id,
          ledgerName: lineLedger.name,
          side: line.side,
          amount: amt,
          billRef: line.billRef.trim() || undefined,
          billAllocations:
            Array.isArray(line.billAllocations) && line.billAllocations.length > 0
              ? line.billAllocations.map((b) => ({ ...b }))
              : undefined,
          paymentMode: line.paymentMode,
          instrumentNo: line.instrumentNo.trim() || undefined,
          instrumentDate: line.instrumentDate.trim() || undefined,
          costCenterAllocations:
            line.costCenterAllocations.length > 0
              ? line.costCenterAllocations.map((a) => ({ ...a }))
              : undefined,
        });
      }
    });

    if (draft.voucherType === 'F4_CONTRA') {
      for (const id of drIds) {
        if (crIds.has(id)) {
          const dup = ledgerById.get(id);
          errors.push(
            `Contra transfer cannot debit and credit the same Cash/Bank account ("${dup?.name || id}").`
          );
        }
      }
    }
  }

  // Enforce F4 Contra cash denomination check when user entered notes
  if (draft.voucherType === 'F4_CONTRA') {
    const denomTotal = computeCashDenominationTotal(draft.cashDenominations);
    const totalDebitCheck = roundToPaise(
      entries
        .filter((e) => e.side === 'Dr')
        .reduce((acc, e) => acc + toPaise(e.amount), 0) / 100
    );
    if (denomTotal > 0 && totalDebitCheck > 0 && Math.abs(toPaise(denomTotal) - toPaise(totalDebitCheck)) >= 1) {
      errors.push(
        `Cash denomination total (₹${formatInrAmount(denomTotal)}) does not match Contra amount (₹${formatInrAmount(totalDebitCheck)}).`
      );
    }
  }

  const deValidation = validateDoubleEntry(entries);
  if (!deValidation.valid) {
    for (const msg of deValidation.errors) {
      if (!errors.includes(msg)) errors.push(msg);
    }
  }

  return {
    valid: errors.length === 0,
    entries,
    totalDebit: deValidation.totalDebit,
    totalCredit: deValidation.totalCredit,
    difference: deValidation.difference,
    errors,
  };
}

/**
 * Evaluates all real-time statutory & cash-control alerts for an accounting voucher
 * (Rules 14, 15, 57):
 * - Section 40A(3): Single or aggregate same-day cash payment > ₹10,000 to any party/expense.
 * - Section 269ST: Single or aggregate same-day cash receipt >= ₹2,00,000 from any party.
 * - Negative Cash Balance: Cash-in-Hand projected closing balance going Credit (`Cr`).
 */
export function evaluateAccountingStatutoryAlerts(
  draft: AnkeAccountingVoucherDraft,
  context: {
    ledgers: readonly AnkeLedgerMasterRecord[];
    groups: readonly AnkeAccountGroup[];
    existingVouchers: readonly AnkeVoucherRecord[];
  }
): AnkeStatutoryAlert[] {
  const alerts: AnkeStatutoryAlert[] = [];
  const { ledgers, groups, existingVouchers } = context;

  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerById.set(l.id, l);

  const built = buildDoubleEntryPostingsFromDraft(draft, ledgers, groups);
  const draftEntries = built.entries;
  if (draftEntries.length === 0) return alerts;

  const voucherDate = String(draft.date || '').trim();
  const isNonFinalized =
    draft.voucherStatusTag === 'OPTIONAL' || draft.voucherStatusTag === 'MEMORANDUM';

  const cashCreditEntries = draftEntries.filter((e) => {
    if (e.side !== 'Cr') return false;
    const led = e.ledgerId ? ledgerById.get(e.ledgerId) : null;
    return isCashLedger(led, groups);
  });

  const cashDebitEntries = draftEntries.filter((e) => {
    if (e.side !== 'Dr') return false;
    const led = e.ledgerId ? ledgerById.get(e.ledgerId) : null;
    return isCashLedger(led, groups);
  });

  // 1. Section 40A(3) — Cash Payment > ₹10,000 in a single day (Rule 57)
  if (cashCreditEntries.length > 0 && draft.voucherType !== 'F4_CONTRA') {
    const nonCashDebits = draftEntries.filter((e) => {
      if (e.side !== 'Dr') return false;
      const led = e.ledgerId ? ledgerById.get(e.ledgerId) : null;
      return led !== null && !isContraEligibleLedger(led, groups);
    });

    const draftDrByLedger = new Map<string, { name: string; paise: number }>();
    for (const e of nonCashDebits) {
      const id = String(e.ledgerId || '');
      const prev = draftDrByLedger.get(id) ?? { name: String(e.ledgerName || id), paise: 0 };
      prev.paise += toPaise(e.amount);
      draftDrByLedger.set(id, prev);
    }

    // Aggregate same-day existing finalized cash payments to each target ledger
    for (const [targetId, info] of draftDrByLedger.entries()) {
      let sameDayExistingPaise = 0;
      for (const vch of existingVouchers) {
        if (!vch || (draft.id && vch.id === draft.id)) continue;
        if (!isFinalizedFinancialVoucher(vch)) continue;
        if (String(vch.date || '').trim() !== voucherDate) continue;
        if (!Array.isArray(vch.entries)) continue;

        const hasCashCr = vch.entries.some((en) => {
          if (en.side !== 'Cr') return false;
          const led = en.ledgerId ? ledgerById.get(en.ledgerId) : null;
          return isCashLedger(led, groups);
        });
        if (!hasCashCr) continue;

        for (const en of vch.entries) {
          if (en.side === 'Dr' && en.ledgerId === targetId) {
            sameDayExistingPaise += toPaise(en.amount);
          }
        }
      }

      const combinedAmount = roundToPaise((info.paise + sameDayExistingPaise) / 100);
      if (combinedAmount > SECTION_40A3_DAILY_CASH_PAYMENT_LIMIT) {
        alerts.push({
          code: 'SECTION_40A3_CASH_PAYMENT',
          severity: 'danger',
          title: 'Section 40A(3) Cash Payment Limit Alert',
          message:
            sameDayExistingPaise > 0
              ? `Aggregate cash payment to "${info.name}" on ${voucherDate} is ₹${formatInrAmount(combinedAmount)} (exceeds ₹10,000/day under Section 40A(3) of the Income Tax Act).`
              : `Cash payment to "${info.name}" is ₹${formatInrAmount(combinedAmount)}, exceeding ₹10,000 in a single day (Section 40A(3) disallowance risk).`,
          ledgerId: targetId,
          ledgerName: info.name,
          amount: combinedAmount,
        });
      }
    }
  }

  // 2. Section 269ST — Cash Receipt >= ₹2,00,000 (Rule 57)
  if (cashDebitEntries.length > 0 && draft.voucherType !== 'F4_CONTRA') {
    const nonCashCredits = draftEntries.filter((e) => {
      if (e.side !== 'Cr') return false;
      const led = e.ledgerId ? ledgerById.get(e.ledgerId) : null;
      return led !== null && !isContraEligibleLedger(led, groups);
    });

    const draftCrByLedger = new Map<string, { name: string; paise: number }>();
    for (const e of nonCashCredits) {
      const id = String(e.ledgerId || '');
      const prev = draftCrByLedger.get(id) ?? { name: String(e.ledgerName || id), paise: 0 };
      prev.paise += toPaise(e.amount);
      draftCrByLedger.set(id, prev);
    }

    for (const [targetId, info] of draftCrByLedger.entries()) {
      let sameDayExistingPaise = 0;
      for (const vch of existingVouchers) {
        if (!vch || (draft.id && vch.id === draft.id)) continue;
        if (!isFinalizedFinancialVoucher(vch)) continue;
        if (String(vch.date || '').trim() !== voucherDate) continue;
        if (!Array.isArray(vch.entries)) continue;

        const hasCashDr = vch.entries.some((en) => {
          if (en.side !== 'Dr') return false;
          const led = en.ledgerId ? ledgerById.get(en.ledgerId) : null;
          return isCashLedger(led, groups);
        });
        if (!hasCashDr) continue;

        for (const en of vch.entries) {
          if (en.side === 'Cr' && en.ledgerId === targetId) {
            sameDayExistingPaise += toPaise(en.amount);
          }
        }
      }

      const combinedAmount = roundToPaise((info.paise + sameDayExistingPaise) / 100);
      if (combinedAmount >= SECTION_269ST_CASH_RECEIPT_LIMIT) {
        alerts.push({
          code: 'SECTION_269ST_CASH_RECEIPT',
          severity: 'danger',
          title: 'Section 269ST Cash Receipt Limit Alert',
          message: `Cash receipt from "${info.name}" reaches ₹${formatInrAmount(combinedAmount)} (₹2,00,000 threshold under Section 269ST attracts 100% penalty).`,
          ledgerId: targetId,
          ledgerName: info.name,
          amount: combinedAmount,
        });
      }
    }
  }

  // 3. Negative Cash Balance Guard (Rules 14 & 15)
  if (!isNonFinalized && cashCreditEntries.length > 0) {
    const checkedCashIds = new Set<string>();
    for (const entry of cashCreditEntries) {
      const cashId = String(entry.ledgerId || '').trim();
      if (!cashId || checkedCashIds.has(cashId)) continue;
      checkedCashIds.add(cashId);

      const cashLedger = ledgerById.get(cashId);
      if (!cashLedger) continue;

      const projected = computeLiveLedgerBalance(
        cashLedger,
        existingVouchers,
        draft.id,
        draftEntries
      );
      if (projected.netDr < 0) {
        alerts.push({
          code: 'NEGATIVE_CASH_BALANCE',
          severity: 'warning',
          title: 'Negative Cash Balance Warning',
          message: `Warning: "${cashLedger.name}" goes into negative balance (₹${formatInrAmount(projected.amount)} Cr) after this entry.`,
          ledgerId: cashLedger.id,
          ledgerName: cashLedger.name,
          amount: projected.amount,
        });
      }
    }
  }

  return alerts;
}

// ============================================================================
// 4. Staff Salary Advance (ઉપાડ) Helper (Rule 55)
// ============================================================================

/**
 * Ensures the dedicated `Staff Salary Advance (ઉપાડ)` ledger exists under
 * `Loans & Advances (Asset)` (Current Assets) so staff advances are never mixed
 * into `Salary Expense` (Rule 55).
 */
export async function ensureStaffSalaryAdvanceLedger(
  companyId: string,
  options: AnkeAccountingVoucherVaultOptions = {}
): Promise<AnkeLedgerMasterRecord | null> {
  const safeId = normalizeCompanyId(companyId);
  const { groups, ledgers } = await loadAllLedgers(safeId, options);

  const existing = ledgers.find((l) => {
    const nameKey = normalizeNameKey(l.name);
    if (nameKey === normalizeNameKey(STAFF_SALARY_ADVANCE_LEDGER_NAME)) return true;
    const grp = findLedgerGroup(l, groups);
    const chain = grp ? resolveLedgerGroupAncestry(grp, groups) : [];
    const underLoansAsset = chain.some(
      (g) => g.id === STAFF_SALARY_ADVANCE_GROUP_ID || normalizeNameKey(g.name) === 'loans & advances (asset)'
    );
    return underLoansAsset && (nameKey.includes('salary advance') || nameKey.includes('ઉપાડ'));
  });

  if (existing) return existing;

  const loansGroup =
    groups.find((g) => g.id === STAFF_SALARY_ADVANCE_GROUP_ID) ||
    groups.find((g) => normalizeNameKey(g.name) === 'loans & advances (asset)') ||
    groups.find((g) => g.id === 'GRP_CURRENT_ASSETS');

  if (!loansGroup) return null;

  const created = await saveLedgerMaster(
    safeId,
    {
      name: STAFF_SALARY_ADVANCE_LEDGER_NAME,
      alias: 'Upad / Staff Advance',
      groupId: loansGroup.id,
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      ...options,
      role: 'Owner',
    }
  );

  return created.success && created.ledger ? created.ledger : null;
}

/**
 * Routes a `F5: Payment` draft cleanly to `Staff Salary Advance (ઉપાડ)` under
 * `Loans & Advances (Asset)` and prepends the employee tag into narration if empty.
 */
export function applyStaffSalaryAdvanceToDraft(
  draft: AnkeAccountingVoucherDraft,
  advanceLedger: AnkeLedgerMasterRecord,
  employeeName = ''
): AnkeAccountingVoucherDraft {
  const cleanEmp = employeeName.trim();
  const nextLines = draft.lines.map((line, idx) => {
    if (draft.entryMode === 'SINGLE_ENTRY' && idx === 0) {
      return {
        ...line,
        side: 'Dr' as AnkeEntrySide,
        ledgerId: advanceLedger.id,
        ledgerName: advanceLedger.name,
        billRef: cleanEmp ? `UPAD-${cleanEmp.slice(0, 18)}` : line.billRef,
      };
    }
    if (draft.entryMode === 'DOUBLE_ENTRY' && line.side === 'Dr' && idx === 0) {
      return {
        ...line,
        ledgerId: advanceLedger.id,
        ledgerName: advanceLedger.name,
        billRef: cleanEmp ? `UPAD-${cleanEmp.slice(0, 18)}` : line.billRef,
      };
    }
    return { ...line };
  });

  const nextNarration =
    draft.narration.trim() ||
    (cleanEmp
      ? `Being staff salary advance (ઉપાડ) paid to ${cleanEmp}`
      : 'Being staff salary advance (ઉપાડ) paid');

  return {
    ...draft,
    isStaffSalaryAdvance: true,
    staffEmployeeName: cleanEmp,
    lines: nextLines,
    narration: nextNarration,
  };
}

// ============================================================================
// 5. Vault Persistence, Duplication (`Alt+2`) & Platform Integration
// ============================================================================

export async function loadAccountingVouchersForFy(
  companyId: string,
  fyKey: string,
  options: AnkeAccountingVoucherVaultOptions = {}
): Promise<AnkeVoucherRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const safeFy = normalizeFyKey(fyKey);
  const vault = options.vault ?? ankeVaultEngine;

  const file = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: safeFy,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return Array.isArray(file?.vouchers) ? (file.vouchers as AnkeVoucherRecord[]) : [];
}

/**
 * Duplicates an accounting voucher draft (`Alt+2`), clearing its ID and pre-fetching
 * the next auto-generated voucher number for the working date.
 */
export async function duplicateAccountingVoucherDraft(
  companyId: string,
  source: AnkeAccountingVoucherDraft,
  options: AnkeAccountingVoucherVaultOptions & { newDateIso?: string } = {}
): Promise<AnkeAccountingVoucherDraft> {
  const safeId = normalizeCompanyId(companyId);
  const nextDate = options.newDateIso || source.date;
  const nextNum = await generateNextVoucherNumber(safeId, source.voucherType, nextDate, {
    seriesId: source.seriesId,
    vault: options.vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  return {
    ...source,
    id: undefined,
    date: nextDate,
    voucherNo: nextNum.voucherNumber,
    seriesId: nextNum.seriesId,
    cashDenominations: { ...source.cashDenominations },
    lines: source.lines.map((line, idx) => ({
      ...line,
      id: createLineId(idx + 1),
      costCenterAllocations: line.costCenterAllocations.map((a) => ({ ...a })),
    })),
    udfValues: { ...source.udfValues },
  };
}

/**
 * Validates and persists an accounting voucher (`F4`, `F5`, `F6`, `F7`) into
 * encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` with full
 * platform governance:
 * - RBAC (`canCreateVouchers` / `canAlterVouchers`)
 * - GST/ITR Lock Date & Back-Date Guard (`validateVoucherDateLock`)
 * - Strict ₹0.01 Double-Entry + F4 Contra + F5 Staff Advance validation
 * - Dynamic `"PAYMENT_RECEIPT"` UDF validation (Rule 61)
 * - Voucher Number atomic commit (`commitVoucherNumber`, Rule 28)
 * - Statutory Alerts (`Section 40A(3)`, `Section 269ST`, `Negative Cash`)
 * - Budget Variance Guard (`checkBudgetVariance`, Rule 49)
 * - Maker-Checker `PENDING_APPROVAL` tagging (Rule 62)
 * - Tamper-proof SHA-256 `edit_log.anke` append (Rule 62)
 * - Sticky Working Date update (`recordStickyVoucherDate`)
 * - Live `AnkeAccountingEngine` O(1) index sync (Rule 92)
 */
export async function saveAccountingVoucher(
  companyId: string,
  draft: AnkeAccountingVoucherDraft,
  options: AnkeAccountingVoucherVaultOptions = {}
): Promise<SaveAccountingVoucherResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = (options.userName || role).trim() || role;
  const isAlter = Boolean(draft.id && draft.id.trim());

  // 1. RBAC Permission Check (Rule 32)
  const perm = checkRolePermission(safeId, isAlter ? 'canAlterVouchers' : 'canCreateVouchers', {
    role,
  });
  if (!perm.allowed) {
    return { success: false, error: perm.reason, errors: [perm.reason] };
  }

  // 2. GST/ITR Filing Lock Date & Back-Date Guard (Rule 32)
  const lockCheck = validateVoucherDateLock(safeId, draft.date, role, {
    operation: isAlter ? 'alter' : 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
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

  // 3. Load Company Features, Chart of Accounts, Ledgers, UDFs & FY Vouchers
  await loadCompanyFeatureConfig(safeId, options);
  const { groups, ledgers } = await loadAllLedgers(safeId, options);
  const fy = resolveIndianFyFromIsoDate(draft.date);
  const existingVouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fy.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const existingVouchers: AnkeVoucherRecord[] = Array.isArray(existingVouchersFile?.vouchers)
    ? (existingVouchersFile.vouchers as AnkeVoucherRecord[])
    : [];
  const existingOpeningBillRefs: Record<string, unknown>[] = Array.isArray(
    existingVouchersFile?.billReferences
  )
    ? existingVouchersFile.billReferences
    : [];

  // 4. Validate Double-Entry, F4 Contra, F5 Staff Salary Advance & Cost Centers
  const built = buildDoubleEntryPostingsFromDraft(draft, ledgers, groups);
  if (!built.valid) {
    const firstErr = built.errors[0] || 'Voucher validation failed.';
    showToast(firstErr, 'warning', 2000);
    return { success: false, error: firstErr, errors: built.errors };
  }

  // 4b. Validate Bill-by-Bill Allocations & Party Credit Limits (Rules 10 & 30)
  const ledgerLookupById = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerLookupById.set(l.id, l);
  for (const entry of built.entries) {
    const allocs = Array.isArray((entry as Record<string, unknown>).billAllocations)
      ? ((entry as Record<string, unknown>).billAllocations as AnkeBillAllocationItem[])
      : [];
    if (allocs.length === 0) continue;
    const partyLedger = entry.ledgerId ? ledgerLookupById.get(entry.ledgerId) ?? null : null;
    if (!partyLedger) continue;
    const pendingForParty = computePartyPendingBillsFromData({
      ledgerId: partyLedger.id,
      ledger: partyLedger,
      openingBillReferences: existingOpeningBillRefs,
      vouchers: existingVouchers,
      asOfIsoDate: draft.date,
      excludeVoucherId: draft.id,
    });
    const currentBal = computeLiveLedgerBalance(partyLedger, existingVouchers, draft.id);
    const billValidation = validateBillAllocations(entry.amount, allocs, {
      ledger: partyLedger,
      pendingBills: pendingForParty,
      currentPartyNetDr: currentBal.netDr,
      lineSide: entry.side,
      silentCreditToast: false,
    });
    if (!billValidation.valid) {
      const errMsg = billValidation.errors[0] || 'Bill-by-Bill allocation validation failed.';
      showToast(errMsg, 'warning', 2000);
      return { success: false, error: errMsg, errors: billValidation.errors };
    }
  }

  // 5. Validate PDC date if Post-Dated toggle is active (Rule 33)
  if (draft.isPostDated) {
    const effectivePdc = (draft.pdcDate || draft.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectivePdc)) {
      const msg = 'Post-Dated (PDC) voucher requires a valid maturity date (YYYY-MM-DD).';
      showToast(msg, 'warning', 2000);
      return { success: false, error: msg, errors: [msg] };
    }
  }

  // 6. Validate Custom `"PAYMENT_RECEIPT"` UDFs (Rule 61)
  const allUdfs = options.udfDefinitions
    ? [...options.udfDefinitions]
    : await loadCompanyUdfDefinitions(safeId, options);
  const prUdfs = allUdfs.filter((d) => d.active && d.targetEntity === 'PAYMENT_RECEIPT');
  if (prUdfs.length > 0) {
    const udfCheck = validateUdfFieldValues(prUdfs, draft.udfValues);
    if (!udfCheck.valid) {
      const firstErr = Object.values(udfCheck.errors)[0] || 'Required custom field is missing.';
      showToast(firstErr, 'warning', 2000);
      return {
        success: false,
        error: firstErr,
        errors: Object.values(udfCheck.errors),
      };
    }
  }

  // 7. Evaluate Statutory Cash & Negative Cash Alerts (non-blocking, Rules 14, 15, 57)
  const statutoryAlerts = evaluateAccountingStatutoryAlerts(draft, {
    ledgers,
    groups,
    existingVouchers,
  });
  for (const alert of statutoryAlerts) {
    showToast(alert.message, alert.severity === 'danger' ? 'error' : 'warning', 2000);
  }

  // 8. Check Budget Variance across Debit expense/budgeted entries (non-blocking, Rule 49)
  const budgetWarnings: string[] = [];
  const ledgerById = new Map<string, AnkeLedgerMasterRecord>();
  for (const l of ledgers) ledgerById.set(l.id, l);

  if (draft.voucherStatusTag === 'REGULAR') {
    const checkedBudgetLedgers = new Set<string>();
    for (const entry of built.entries) {
      if (entry.side !== 'Dr' || !entry.ledgerId) continue;
      if (checkedBudgetLedgers.has(entry.ledgerId)) continue;
      checkedBudgetLedgers.add(entry.ledgerId);

      const led = ledgerById.get(entry.ledgerId);
      if (led && isContraEligibleLedger(led, groups)) continue;

      const variance = await checkBudgetVariance(safeId, entry.ledgerId, draft.date, entry.amount, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        existingVouchers: existingVouchers.filter((v) => v.id !== draft.id),
      });
      if (variance.isExceeded && variance.warnings.length > 0) {
        budgetWarnings.push(...variance.warnings);
      }
    }
  }

  // 9. Resolve Voucher ID & Commit Voucher Number (Rule 28)
  const existingIdx = isAlter
    ? existingVouchers.findIndex((v) => v.id === draft.id)
    : -1;
  const previousRecord = existingIdx >= 0 ? existingVouchers[existingIdx] : null;
  const voucherId =
    previousRecord?.id ||
    `VCH_${VOUCHER_TYPE_META[draft.voucherType].legacyType}_${Date.now().toString(36).toUpperCase()}`;

  let finalVoucherNo = draft.voucherNo.trim();
  let finalSeriesId = draft.seriesId;

  if (!isAlter) {
    const committed = await commitVoucherNumber(safeId, draft.voucherType, draft.date, {
      seriesId: draft.seriesId,
      voucherNumber: finalVoucherNo || undefined,
      voucherId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (!committed.committed) {
      const errMsg = committed.error || 'Could not allocate voucher number.';
      showToast(errMsg, 'warning', 2000);
      return { success: false, error: errMsg, errors: [errMsg] };
    }
    finalVoucherNo = committed.voucherNumber;
    finalSeriesId = committed.seriesId;
  }

  // 10. Maker-Checker Approval Status Tagging (Rule 62)
  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: options.enableMakerCheckerOverride,
  });

  const nowIso = new Date().toISOString();
  const meta = VOUCHER_TYPE_META[draft.voucherType];
  const lifecycleStatus: 'active' | 'optional' | 'memorandum' =
    draft.voucherStatusTag === 'OPTIONAL'
      ? 'optional'
      : draft.voucherStatusTag === 'MEMORANDUM'
      ? 'memorandum'
      : 'active';

  const persisted: AnkePersistedAccountingVoucher = {
    id: voucherId,
    voucherNo: finalVoucherNo,
    voucherType: draft.voucherType,
    type: meta.legacyType,
    entryMode: draft.entryMode,
    seriesId: finalSeriesId,
    date: draft.date,
    fyKey: fy.fyKey,
    accountLedgerId: draft.accountLedgerId || undefined,
    accountLedgerName: draft.accountLedgerName || undefined,
    instrumentType: draft.instrumentType,
    instrumentNo: draft.instrumentNo.trim() || undefined,
    instrumentDate: draft.instrumentDate.trim() || undefined,
    cashDenominations:
      draft.voucherType === 'F4_CONTRA' && computeCashDenominationTotal(draft.cashDenominations) > 0
        ? { ...draft.cashDenominations }
        : undefined,
    isStaffSalaryAdvance: draft.voucherType === 'F5_PAYMENT' ? draft.isStaffSalaryAdvance : undefined,
    staffEmployeeName:
      draft.voucherType === 'F5_PAYMENT' && draft.isStaffSalaryAdvance
        ? draft.staffEmployeeName.trim() || undefined
        : undefined,
    isPostDated: draft.isPostDated,
    pdcDate: draft.isPostDated ? (draft.pdcDate.trim() || draft.date) : undefined,
    voucherStatusTag: draft.voucherStatusTag,
    status: lifecycleStatus,
    approvalStatus,
    submittedBy: userName,
    submittedRole: role,
    submittedAt: nowIso,
    totalAmount: built.totalDebit,
    entries: built.entries,
    lines: draft.lines
      .filter((l) => l.ledgerId.trim() || l.ledgerName.trim() || Number(l.amount) > 0)
      .map((l) => ({
        ...l,
        amount: roundToPaise(l.amount),
        costCenterAllocations: l.costCenterAllocations.map((a) => ({ ...a })),
      })),
    narration: draft.narration.trim(),
    udfValues: { ...draft.udfValues },
    statutoryWarnings: statutoryAlerts,
    budgetWarnings,
    createdAt:
      typeof previousRecord?.createdAt === 'string' && previousRecord.createdAt
        ? previousRecord.createdAt
        : nowIso,
    updatedAt: nowIso,
  };

  // 11. Write Encrypted `vouchers_YYYY_YY.anke` Partition (Rule 67)
  const nextVouchers = [...existingVouchers];
  if (existingIdx >= 0) {
    nextVouchers[existingIdx] = persisted;
  } else {
    nextVouchers.push(persisted);
  }

  const voucherFile: AnkeVouchersFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    fyKey: fy.fyKey,
    vouchers: nextVouchers,
    billReferences: existingOpeningBillRefs,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'vouchers', voucherFile, {
    fy: fy.fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // 12. Append Tamper-Proof SHA-256 Hash-Chained Edit Log (Rule 62)
  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: draft.voucherType,
      entityId: voucherId,
      action: isAlter ? 'ALTER' : 'CREATE',
      beforeSnapshot: previousRecord ? (previousRecord as Record<string, unknown>) : null,
      afterSnapshot: persisted as unknown as Record<string, unknown>,
      summary: `${meta.badge} ${finalVoucherNo || voucherId} (${draft.date}) — ₹${formatInrAmount(built.totalDebit)} [${approvalStatus}]`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  // 13. Persist Sticky Working Date & Refresh Live `AnkeAccountingEngine` Index (Rules 22 & 92)
  recordStickyVoucherDate(safeId, draft.date);
  engine.rebuildIndexes(
    {
      groups: groups as unknown as Record<string, unknown>[],
      ledgers: ledgers as unknown as AnkeLedgerRecord[],
      vouchers: nextVouchers.filter(isFinalizedFinancialVoucher),
    },
    safeId
  );

  const toastSuffix =
    approvalStatus === 'PENDING_APPROVAL'
      ? ' (Submitted for Owner Approval)'
      : draft.voucherStatusTag !== 'REGULAR'
      ? ` (${draft.voucherStatusTag})`
      : '';

  showToast(
    `${meta.badge} ${finalVoucherNo || ''} saved — ₹${formatInrAmount(built.totalDebit)}${toastSuffix}.`,
    'success',
    2000
  );

  return {
    success: true,
    voucher: persisted,
    statutoryAlerts,
    budgetWarnings,
  };
}

// ============================================================================
// 6. Pure HTML Renderer (60-30-10 Matte Ivory Palette, XSS-Safe — Rules 1, 2, 91)
// ============================================================================

export interface RenderAccountingVoucherHtmlContext {
  draft: AnkeAccountingVoucherDraft;
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  existingVouchers: readonly AnkeVoucherRecord[];
  activeRowIndex: number;
  costCentersEnabled: boolean;
  billWiseEnabled?: boolean;
  udfDefinitions: readonly AnkeCustomUdfDefinition[];
  showContraBankPanel?: boolean;
  showPaymentModeColumn?: boolean;
}

export function renderAccountingVoucherHtml(ctx: RenderAccountingVoucherHtmlContext): string {
  const {
    draft,
    ledgers,
    groups,
    existingVouchers,
    activeRowIndex,
    costCentersEnabled,
    billWiseEnabled = true,
    udfDefinitions,
    showContraBankPanel = false,
    showPaymentModeColumn = false,
  } = ctx;
  const meta = VOUCHER_TYPE_META[draft.voucherType];
  const isSingle = draft.entryMode === 'SINGLE_ENTRY';
  const isContra = draft.voucherType === 'F4_CONTRA';
  const isPayment = draft.voucherType === 'F5_PAYMENT';

  const built = buildDoubleEntryPostingsFromDraft(draft, ledgers, groups);
  const alerts = evaluateAccountingStatutoryAlerts(draft, {
    ledgers,
    groups,
    existingVouchers,
  });

  const accountLedger = ledgers.find((l) => l.id === draft.accountLedgerId) ?? null;
  const accountLiveBal = accountLedger
    ? computeLiveLedgerBalance(accountLedger, existingVouchers, draft.id, built.entries)
    : null;
  const isAccountCashNegative =
    Boolean(accountLedger && accountLiveBal && isCashLedger(accountLedger, groups) && accountLiveBal.netDr < 0);
  const isAccountBank = isBankLedger(accountLedger, groups);
  const anyLineBank = draft.lines.some((line) =>
    isBankLedger(
      ledgers.find((l) => l.id === line.ledgerId),
      groups
    )
  );

  const denomTotal = computeCashDenominationTotal(draft.cashDenominations);
  const shouldShowContraBankPanel =
    isContra &&
    (showContraBankPanel ||
      isAccountBank ||
      anyLineBank ||
      draft.instrumentType !== 'Cash' ||
      Boolean(draft.instrumentNo.trim()) ||
      denomTotal > 0);

  const shouldShowPaymentCol =
    isSingle && (showPaymentModeColumn || isAccountBank || draft.lines.some((l) => l.paymentMode !== 'Cash' || Boolean(l.instrumentNo.trim())));

  const hasActiveUdfs = udfDefinitions.some(
    (d) => d.active && d.targetEntity === 'PAYMENT_RECEIPT'
  );

  const alertsHtml =
    alerts.length > 0
      ? `
        <div class="anke-av-alert-strip" role="alert" data-av-alerts="1">
          ${alerts
            .map(
              (a) => `
                <div class="anke-av-alert ${a.severity === 'danger' ? 'is-danger' : 'is-warning'}" data-av-alert-code="${escapeAnkeHtml(a.code)}">
                  <span><strong>${escapeAnkeHtml(a.title)}:</strong> ${escapeAnkeHtml(a.message)}</span>
                </div>
              `
            )
            .join('')}
        </div>
      `
      : '';

  const accountCardHtml = isSingle
    ? `
      <section class="anke-av-account-card" aria-label="Account">
        <div class="anke-av-account-input-wrap">
          <label class="anke-field-label" for="anke-av-account-input">
            ${escapeAnkeHtml(meta.accountLabel)}
          </label>
          <input
            id="anke-av-account-input"
            type="text"
            class="anke-input"
            autocomplete="off"
            placeholder="Select Cash or Bank Account"
            value="${escapeAnkeHtml(draft.accountLedgerName)}"
            data-av-account-input="1"
            data-anke-lookup="1"
            data-anke-nav="1"
          />
        </div>
        <div class="anke-av-balance-readout">
          <span class="anke-av-balance-label">Cur Bal</span>
          <span class="anke-av-balance-value ${isAccountCashNegative ? 'is-negative' : ''}" data-av-account-balance="1">
            ${accountLiveBal ? escapeAnkeHtml(formatLedgerBalanceDisplay(accountLiveBal)) : '₹ 0.00 Dr'}
          </span>
        </div>
      </section>
    `
    : '';

  const staffAdvanceBarHtml = isPayment
    ? `
      <div class="anke-av-advance-bar ${draft.isStaffSalaryAdvance ? 'is-active' : ''}" data-av-staff-advance-bar="1">
        <label class="anke-checkbox-row">
          <input
            type="checkbox"
            data-av-staff-advance-toggle="1"
            ${draft.isStaffSalaryAdvance ? 'checked' : ''}
          />
          <span><strong>Staff Salary Advance (ઉપાડ)</strong></span>
        </label>
        ${
          draft.isStaffSalaryAdvance
            ? `
              <input
                type="text"
                class="anke-input"
                style="max-width: 260px;"
                placeholder="Employee Name"
                value="${escapeAnkeHtml(draft.staffEmployeeName)}"
                data-av-staff-name="1"
                data-anke-nav="1"
              />
            `
            : ''
        }
      </div>
    `
    : '';

  const contraPanelHtml = shouldShowContraBankPanel
    ? `
      <section class="anke-av-subpanel" aria-label="Banking Instrument and Cash Denomination" data-av-contra-panel="1">
        <div class="anke-av-subpanel-head">
          <span>Banking Instrument &amp; Cash Denomination</span>
          <span>Denomination Total: <strong data-av-denom-total="1">₹ ${escapeAnkeHtml(formatInrAmount(denomTotal))}</strong></span>
        </div>
        <div class="anke-av-header-strip" style="padding: 8px 10px;">
          <div class="anke-field-group">
            <label class="anke-field-label" for="anke-av-inst-type">Instrument</label>
            <select id="anke-av-inst-type" class="anke-select" data-av-inst-type="1" data-anke-nav="1">
              ${ANKE_PAYMENT_INSTRUMENT_TYPES.map(
                (t) =>
                  `<option value="${escapeAnkeHtml(t)}" ${draft.instrumentType === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="anke-field-group">
            <label class="anke-field-label" for="anke-av-inst-no">Ref / Cheque No.</label>
            <input
              id="anke-av-inst-no"
              type="text"
              class="anke-input"
              placeholder="Cheque / UTR / UPI"
              value="${escapeAnkeHtml(draft.instrumentNo)}"
              data-av-inst-no="1"
              data-anke-nav="1"
            />
          </div>
          <div class="anke-field-group">
            <label class="anke-field-label" for="anke-av-inst-date">Instrument Date</label>
            <input
              id="anke-av-inst-date"
              type="text"
              class="anke-input"
              placeholder="YYYY-MM-DD"
              value="${escapeAnkeHtml(draft.instrumentDate)}"
              data-av-inst-date="1"
              data-anke-date="1"
              data-anke-nav="1"
            />
          </div>
        </div>
        <div class="anke-av-denom-grid" aria-label="Cash Denomination Counts">
          ${ANKE_CASH_DENOMINATION_NOTES.map(
            (n) => `
              <div class="anke-av-denom-cell">
                <label class="anke-field-label" for="anke-av-denom-${n.key}">${escapeAnkeHtml(n.label)}</label>
                <input
                  id="anke-av-denom-${n.key}"
                  type="number"
                  min="0"
                  step="1"
                  class="anke-input anke-input-num"
                  value="${draft.cashDenominations[n.key] || ''}"
                  placeholder="0"
                  data-av-denom="${n.key}"
                  data-anke-nav="1"
                />
              </div>
            `
          ).join('')}
        </div>
      </section>
    `
    : '';

  const tableHeaderHtml = isSingle
    ? `
      <tr>
        <th style="width: ${shouldShowPaymentCol ? '36%' : '52%'};">Particulars</th>
        <th style="width: 20%;">Bill Ref</th>
        ${shouldShowPaymentCol ? '<th style="width: 20%;">Mode / Ref</th>' : ''}
        <th class="is-num" style="width: 18%;">Amount (₹)</th>
        <th style="width: 10%; text-align: right;"></th>
      </tr>
    `
    : `
      <tr>
        <th style="width: 10%;">Dr / Cr</th>
        <th style="width: 48%;">Particulars</th>
        <th class="is-num" style="width: 17%;">Debit (₹)</th>
        <th class="is-num" style="width: 17%;">Credit (₹)</th>
        <th style="width: 8%; text-align: right;"></th>
      </tr>
    `;

  const tableRowsHtml = draft.lines
    .map((line, idx) => {
      const isActive = idx === activeRowIndex;
      const lineLedger = ledgers.find((l) => l.id === line.ledgerId) ?? null;
      const showCcBtn = costCentersEnabled && isExpenseOrIncomeLedger(lineLedger, groups) && line.amount > 0;
      const ccLabel =
        line.costCenterAllocations.length > 0
          ? `CC (${line.costCenterAllocations.length})`
          : 'CC';
      const showBillsBtn =
        billWiseEnabled &&
        draft.voucherType !== 'F4_CONTRA' &&
        Boolean(lineLedger?.maintainBillByBill) &&
        line.amount > 0;
      const billsLabel =
        Array.isArray(line.billAllocations) && line.billAllocations.length > 0
          ? `Bills (${line.billAllocations.length})`
          : 'Bills';

      if (isSingle) {
        return `
          <tr class="${isActive ? 'is-active-row' : ''}" data-av-row="${idx}">
            <td>
              <input
                type="text"
                class="anke-input"
                autocomplete="off"
                placeholder="Select Ledger"
                value="${escapeAnkeHtml(line.ledgerName)}"
                data-av-line-ledger="${idx}"
                data-anke-lookup="1"
                data-anke-nav="1"
              />
            </td>
            <td>
              <input
                type="text"
                class="anke-input"
                placeholder="Bill / Ref"
                value="${escapeAnkeHtml(line.billRef)}"
                data-av-line-billref="${idx}"
                data-anke-nav="1"
              />
            </td>
            ${
              shouldShowPaymentCol
                ? `
                  <td>
                    <div style="display: flex; gap: 6px;">
                      <select class="anke-select" style="width: 92px;" data-av-line-mode="${idx}" data-anke-nav="1">
                        ${ANKE_PAYMENT_INSTRUMENT_TYPES.map(
                          (t) =>
                            `<option value="${escapeAnkeHtml(t)}" ${line.paymentMode === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
                        ).join('')}
                      </select>
                      <input
                        type="text"
                        class="anke-input"
                        placeholder="Chq / UTR"
                        value="${escapeAnkeHtml(line.instrumentNo)}"
                        data-av-line-refno="${idx}"
                        data-anke-nav="1"
                      />
                    </div>
                  </td>
                `
                : ''
            }
            <td class="is-num">
              <input
                type="text"
                class="anke-input anke-input-num"
                placeholder="0.00"
                value="${line.amount > 0 ? escapeAnkeHtml(line.amount.toFixed(2)) : ''}"
                data-av-line-amount="${idx}"
                data-anke-math="1"
                data-anke-nav="1"
              />
            </td>
            <td style="text-align: right; white-space: nowrap;">
              ${
                showBillsBtn
                  ? `<button type="button" class="anke-sec-preset-btn" data-av-line-bills="${idx}" title="Bill-by-Bill References">${escapeAnkeHtml(billsLabel)}</button>`
                  : ''
              }
              ${
                showCcBtn
                  ? `<button type="button" class="anke-sec-preset-btn" data-av-line-cc="${idx}" title="Cost Centers">${escapeAnkeHtml(ccLabel)}</button>`
                  : ''
              }
              <button type="button" class="anke-sec-preset-btn" data-av-line-del="${idx}" title="Remove Row">×</button>
            </td>
          </tr>
        `;
      }

      // True Double-Entry Row (F7: Journal & Ctrl+H Double-Entry Mode)
      return `
        <tr class="${isActive ? 'is-active-row' : ''}" data-av-row="${idx}">
          <td>
            <select class="anke-select" data-av-line-side="${idx}" data-anke-nav="1">
              <option value="Dr" ${line.side === 'Dr' ? 'selected' : ''}>Dr</option>
              <option value="Cr" ${line.side === 'Cr' ? 'selected' : ''}>Cr</option>
            </select>
          </td>
          <td>
            <input
              type="text"
              class="anke-input"
              autocomplete="off"
              placeholder="Select Ledger"
              value="${escapeAnkeHtml(line.ledgerName)}"
              data-av-line-ledger="${idx}"
              data-anke-lookup="1"
              data-anke-nav="1"
            />
          </td>
          <td class="is-num">
            <input
              type="text"
              class="anke-input anke-input-num"
              placeholder="0.00"
              value="${line.side === 'Dr' && line.amount > 0 ? escapeAnkeHtml(line.amount.toFixed(2)) : ''}"
              ${line.side !== 'Dr' ? 'disabled' : ''}
              data-av-line-debit="${idx}"
              data-anke-math="1"
              data-anke-nav="1"
            />
          </td>
          <td class="is-num">
            <input
              type="text"
              class="anke-input anke-input-num"
              placeholder="0.00"
              value="${line.side === 'Cr' && line.amount > 0 ? escapeAnkeHtml(line.amount.toFixed(2)) : ''}"
              ${line.side !== 'Cr' ? 'disabled' : ''}
              data-av-line-credit="${idx}"
              data-anke-math="1"
              data-anke-nav="1"
            />
          </td>
          <td style="text-align: right; white-space: nowrap;">
            ${
              showBillsBtn
                ? `<button type="button" class="anke-sec-preset-btn" data-av-line-bills="${idx}" title="Bill-by-Bill References">${escapeAnkeHtml(billsLabel)}</button>`
                : ''
            }
            ${
              showCcBtn
                ? `<button type="button" class="anke-sec-preset-btn" data-av-line-cc="${idx}" title="Cost Centers">${escapeAnkeHtml(ccLabel)}</button>`
                : ''
            }
            <button type="button" class="anke-sec-preset-btn" data-av-line-del="${idx}" title="Remove Row">×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  const balancedLabel =
    built.difference === 0 && built.totalDebit > 0
      ? 'Balanced'
      : built.difference > 0
      ? `Diff: ₹ ${formatInrAmount(built.difference)}`
      : '';

  const tableFooterHtml = isSingle
    ? `
      <tfoot>
        <tr>
          <td colspan="${shouldShowPaymentCol ? 3 : 2}">Total</td>
          <td class="is-num" data-av-single-total="1">₹ ${escapeAnkeHtml(formatInrAmount(built.totalDebit))}</td>
          <td></td>
        </tr>
      </tfoot>
    `
    : `
      <tfoot>
        <tr>
          <td colspan="2">Total ${balancedLabel ? `<span style="margin-left: 8px; font-weight: 600; color: ${built.difference === 0 ? '#1F6F3D' : '#800000'};" data-av-balance-status="1">${escapeAnkeHtml(balancedLabel)}</span>` : ''}</td>
          <td class="is-num" data-av-total-debit="1">₹ ${escapeAnkeHtml(formatInrAmount(built.totalDebit))}</td>
          <td class="is-num" data-av-total-credit="1">₹ ${escapeAnkeHtml(formatInrAmount(built.totalCredit))}</td>
          <td></td>
        </tr>
      </tfoot>
    `;

  return `
    <div class="anke-av-wrap" data-av-root="${escapeAnkeHtml(draft.voucherType)}" data-av-mode="${escapeAnkeHtml(draft.entryMode)}">
      <section class="anke-av-header-strip" aria-label="Voucher Details">
        <div class="anke-field-group">
          <label class="anke-field-label" for="anke-av-vchno">Voucher No.</label>
          <input
            id="anke-av-vchno"
            type="text"
            class="anke-input"
            value="${escapeAnkeHtml(draft.voucherNo)}"
            placeholder="Auto"
            data-av-vchno="1"
            data-anke-nav="1"
          />
        </div>
        <div class="anke-field-group">
          <label class="anke-field-label" for="anke-av-date">Date</label>
          <input
            id="anke-av-date"
            type="text"
            class="anke-input"
            value="${escapeAnkeHtml(draft.date)}"
            placeholder="YYYY-MM-DD"
            data-av-date="1"
            data-anke-date="1"
            data-anke-nav="1"
          />
        </div>
        <div class="anke-field-group">
          <label class="anke-field-label" for="anke-av-tag">Status</label>
          <select id="anke-av-tag" class="anke-select" data-av-status-tag="1" data-anke-nav="1">
            <option value="REGULAR" ${draft.voucherStatusTag === 'REGULAR' ? 'selected' : ''}>Regular</option>
            <option value="OPTIONAL" ${draft.voucherStatusTag === 'OPTIONAL' ? 'selected' : ''}>Optional</option>
            <option value="MEMORANDUM" ${draft.voucherStatusTag === 'MEMORANDUM' ? 'selected' : ''}>Memorandum</option>
          </select>
        </div>
        <div class="anke-field-group">
          <label class="anke-field-label">Post-Dated</label>
          <div style="display: flex; align-items: center; gap: 8px;">
            <label class="anke-checkbox-row" style="margin: 0;">
              <input type="checkbox" data-av-pdc-toggle="1" ${draft.isPostDated ? 'checked' : ''} />
              <span>PDC</span>
            </label>
            ${
              draft.isPostDated
                ? `<input type="text" class="anke-input" placeholder="PDC Date" value="${escapeAnkeHtml(draft.pdcDate || draft.date)}" data-av-pdc-date="1" data-anke-date="1" data-anke-nav="1" />`
                : `<span class="anke-sec-section-note">${isSingle ? 'Single-Entry' : 'Double-Entry'}</span>`
            }
          </div>
        </div>
      </section>

      ${alertsHtml}
      ${accountCardHtml}
      ${staffAdvanceBarHtml}
      ${contraPanelHtml}

      <section class="anke-av-table-card" aria-label="Voucher Entries">
        <table class="anke-av-table" data-av-grid-mode="${escapeAnkeHtml(draft.entryMode)}">
          <thead>${tableHeaderHtml}</thead>
          <tbody>${tableRowsHtml}</tbody>
          ${tableFooterHtml}
        </table>
        <div class="anke-av-totals-bar">
          <div style="display: flex; align-items: center; gap: 8px;">
            <button type="button" class="anke-btn anke-btn-secondary" data-av-add-row="1">+ Add Row</button>
            ${
              isContra && !shouldShowContraBankPanel
                ? `<button type="button" class="anke-btn anke-btn-secondary" data-av-toggle-contra-panel="1">Bank / Cash Slip</button>`
                : ''
            }
          </div>
          <div class="anke-av-total-figures">
            ${
              isSingle
                ? `<span>Total: ₹ ${escapeAnkeHtml(formatInrAmount(built.totalDebit))}</span>`
                : `<span>Dr: ₹ ${escapeAnkeHtml(formatInrAmount(built.totalDebit))}</span><span>Cr: ₹ ${escapeAnkeHtml(formatInrAmount(built.totalCredit))}</span>`
            }
          </div>
        </div>
      </section>

      <section class="anke-av-bottom-grid ${hasActiveUdfs ? '' : 'is-single-col'}">
        <div class="anke-av-subpanel">
          <label class="anke-field-label" for="anke-av-narration">Narration</label>
          <div class="anke-narration-anchor">
            <input
              id="anke-av-narration"
              type="text"
              class="anke-input"
              placeholder="Narration..."
              value="${escapeAnkeHtml(draft.narration)}"
              data-av-narration="1"
              data-anke-enter-submit="1"
              data-anke-nav="1"
            />
          </div>
        </div>
        ${hasActiveUdfs ? '<div class="anke-av-subpanel" data-av-udf-host="1"></div>' : ''}
      </section>
    </div>
  `;
}

// ============================================================================
// 7. Interactive Full-Width Screen (`openAccountingVoucherScreen`)
// ============================================================================

/**
 * Opens the full-width 60-30-10 Matte Ivory Core Accounting Voucher screen
 * (`F4: Contra`, `F5: Payment`, `F6: Receipt`, `F7: Journal`) inside `container`
 * with Rule 99 default entry modes, Rule 100 Left-Overlay fuzzy ledger selection
 * drawer (`+ Alt+C`, `Ctrl+Enter`, live balance & last narration hint), universal
 * keyboard shortcuts, Smart Narration, Dynamic UDFs, and encrypted vault persistence.
 */
export async function openAccountingVoucherScreen(
  container: HTMLElement,
  options: OpenAccountingVoucherScreenOptions = {}
): Promise<AnkeAccountingVoucherScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  let currentVoucherType: AnkeAccountingVoucherType = options.voucherType ?? 'F5_PAYMENT';
  const useWorkspaceCache = !options.vault;

  const todayIso = new Date().toISOString().slice(0, 10);
  const workingDate = options.initialDraft?.date || getEffectiveVoucherDate(companyId, todayIso);
  const fy = resolveIndianFyFromIsoDate(workingDate);
  const fyKey = options.fyKey || fy.fyKey;

  const cached = useWorkspaceCache ? getCachedCompanyWorkspace(companyId) : null;
  if (!cached?.f11) {
    const loadedF11 = await loadCompanyFeatureConfig(companyId, options);
    if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { f11: loadedF11 });
  }

  let prefs: AnkeWorkspacePreferences = {
    ...DEFAULT_ANKE_WORKSPACE_PREFERENCES,
    ...((cached?.prefs as Partial<AnkeWorkspacePreferences> | undefined) ??
      (await loadCompanyWorkspacePreferences(companyId, options))),
  };
  if (useWorkspaceCache && !cached?.prefs) {
    updateCachedCompanyWorkspace(companyId, { prefs });
  }

  let groups: AnkeAccountGroup[];
  let ledgers: AnkeLedgerMasterRecord[];
  if (cached?.groups && cached?.ledgers) {
    groups = cached.groups as AnkeAccountGroup[];
    ledgers = cached.ledgers as AnkeLedgerMasterRecord[];
  } else {
    const coa = await initializeDefaultChartOfAccounts(companyId, options);
    groups = coa.groups;
    ledgers = (await loadAllLedgers(companyId, options)).ledgers;
    if (useWorkspaceCache) {
      updateCachedCompanyWorkspace(companyId, { groups, ledgers });
    }
  }

  const allUdfs: AnkeCustomUdfDefinition[] = options.udfDefinitions
    ? [...options.udfDefinitions]
    : cached?.udfDefinitions
    ? (cached.udfDefinitions as AnkeCustomUdfDefinition[])
    : await loadCompanyUdfDefinitions(companyId, options);
  if (useWorkspaceCache && !options.udfDefinitions && !cached?.udfDefinitions) {
    updateCachedCompanyWorkspace(companyId, { udfDefinitions: allUdfs });
  }
  const prUdfs = allUdfs.filter((d) => d.active && d.targetEntity === 'PAYMENT_RECEIPT');

  let existingVouchers: AnkeVoucherRecord[];
  const cachedFyEntry = cached?.vouchersByFy.get(normalizeFyKey(fyKey));
  if (cachedFyEntry) {
    existingVouchers = [...(cachedFyEntry.vouchers as AnkeVoucherRecord[])];
  } else {
    existingVouchers = await loadAccountingVouchersForFy(companyId, fyKey, options);
    if (useWorkspaceCache) {
      updateCachedCompanyWorkspace(companyId, {
        fyKey,
        vouchers: [...existingVouchers],
      });
    }
  }

  // Load existing voucher for Alteration or initialize a clean Rule 99 draft
  let draft: AnkeAccountingVoucherDraft;
  const existingToAlter = options.voucherId
    ? (existingVouchers.find((v) => v.id === options.voucherId) as
        | AnkePersistedAccountingVoucher
        | undefined)
    : undefined;

  if (existingToAlter) {
    currentVoucherType = existingToAlter.voucherType || currentVoucherType;
    draft = {
      id: existingToAlter.id,
      voucherType: currentVoucherType,
      entryMode: existingToAlter.entryMode || getDefaultEntryModeForVoucherType(currentVoucherType),
      voucherNo: existingToAlter.voucherNo || '',
      seriesId: existingToAlter.seriesId,
      date: existingToAlter.date || workingDate,
      accountLedgerId: existingToAlter.accountLedgerId || '',
      accountLedgerName: existingToAlter.accountLedgerName || '',
      instrumentType: existingToAlter.instrumentType || 'Cash',
      instrumentNo: existingToAlter.instrumentNo || '',
      instrumentDate: existingToAlter.instrumentDate || existingToAlter.date || workingDate,
      cashDenominations: existingToAlter.cashDenominations
        ? { ...existingToAlter.cashDenominations }
        : createEmptyCashDenominations(),
      isStaffSalaryAdvance: Boolean(existingToAlter.isStaffSalaryAdvance),
      staffEmployeeName: existingToAlter.staffEmployeeName || '',
      isPostDated: Boolean(existingToAlter.isPostDated),
      pdcDate: existingToAlter.pdcDate || '',
      voucherStatusTag: existingToAlter.voucherStatusTag || 'REGULAR',
      lines:
        Array.isArray(existingToAlter.lines) && existingToAlter.lines.length > 0
          ? existingToAlter.lines.map((l) => ({
              ...l,
              costCenterAllocations: Array.isArray(l.costCenterAllocations)
                ? l.costCenterAllocations.map((a) => ({ ...a }))
                : [],
            }))
          : createInitialAccountingVoucherDraft(currentVoucherType, workingDate).lines,
      narration: existingToAlter.narration || '',
      udfValues: existingToAlter.udfValues ? { ...existingToAlter.udfValues } : {},
    };
  } else {
    const nextNum = await generateNextVoucherNumber(companyId, currentVoucherType, workingDate, {
      seriesId: options.initialDraft?.seriesId,
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const baseDraft = createInitialAccountingVoucherDraft(
      currentVoucherType,
      workingDate,
      nextNum.voucherNumber,
      nextNum.seriesId
    );
    draft = {
      ...baseDraft,
      ...(options.initialDraft ?? {}),
      cashDenominations: {
        ...baseDraft.cashDenominations,
        ...(options.initialDraft?.cashDenominations ?? {}),
      },
      lines: options.initialDraft?.lines ?? baseDraft.lines,
      udfValues: options.initialDraft?.udfValues ?? {},
    };
  }

  let destroyed = false;
  let activeRowIndex = 0;
  let showContraBankPanel = false;
  let activeDrawerTarget: { kind: 'ACCOUNT' } | { kind: 'LINE'; rowIndex: number } | null = null;
  let fuzzyHandle: AnkeFuzzySelectionHandle<AnkeLedgerMasterRecord> | null = null;
  let narrationHandle: AnkeSmartNarrationHandle | null = null;
  let udfHandle: AnkeDynamicUdfHandle | null = null;

  const meta = VOUCHER_TYPE_META[draft.voucherType];

  const shell = renderAnkeShell({
    container,
    screenBadge: meta.badge,
    screenTitle: meta.title,
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)} · FY ${escapeAnkeHtml(fyKey.replace('_', '-'))}</span>`,
    topbarShortcuts: [
      {
        id: 'av-top-mode',
        shortcut: 'Ctrl+H',
        label: 'Mode',
        variant: 'topbar',
        onClick: () => handleToggleMode(),
      },
      {
        id: 'av-top-dup',
        shortcut: 'Alt+2',
        label: 'Duplicate',
        variant: 'topbar',
        onClick: () => void handleDuplicate(),
      },
      {
        id: 'av-top-f12',
        shortcut: 'F12',
        label: 'Configure',
        variant: 'topbar',
        onClick: () => openF12Drawer(),
      },
      {
        id: 'av-top-save',
        shortcut: 'Ctrl+A',
        label: 'Save',
        variant: 'topbar',
        onClick: () => void handleSave(),
      },
      {
        id: 'av-top-close',
        shortcut: 'Esc',
        label: 'Close',
        variant: 'topbar',
        onClick: () => handleEscape(),
      },
    ],
    sidebarSections: [],
    mainHtml: '<div data-av-host="1"></div>',
    leftDrawer: {
      open: false,
      title: 'List of Ledgers',
      subtitle: 'Type to filter · Alt+C Create · Ctrl+Enter Alter',
      createLabel: '+ Alt+C',
      onCreateClick: () => void openQuickLedgerModal(),
      onCloseClick: () => closeLedgerDrawer(),
    },
    footerLeftHtml:
      '<span>Enter Next · ↑/↓ Navigate · Ctrl+H Single/Double · Alt+C Create Ledger · Ctrl+A Save</span>',
    footerActions: [
      {
        id: 'av-foot-save',
        shortcut: 'Ctrl+A',
        label: draft.id ? 'Save Alteration' : 'Accept & Save',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
      {
        id: 'av-foot-close',
        shortcut: 'Esc',
        label: 'Back',
        variant: 'secondary',
        onClick: () => handleEscape(),
      },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const hostEl = mainEl.querySelector<HTMLElement>('[data-av-host="1"]') ?? mainEl;

  const openF12Drawer = () => {
    openF12ConfigDrawer(
      draft.voucherType,
      prefs,
      (nextPrefs) => {
        prefs = nextPrefs;
        if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { prefs });
        renderForm();
      },
      {
        companyId,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
  };

  const getPrimaryPartyName = (): string => {
    const firstNonAccount = draft.lines.find((l) => l.ledgerName.trim());
    return firstNonAccount?.ledgerName.trim() || draft.accountLedgerName.trim() || '';
  };

  const lookupLastVoucherNarration = (legacyType: string): string => {
    for (let i = existingVouchers.length - 1; i >= 0; i -= 1) {
      const v = existingVouchers[i];
      const narr = String((v as Record<string, unknown>).narration || '').trim();
      if (!narr) continue;
      if (String(v.type || '').toUpperCase() === legacyType) return narr;
    }
    for (let i = existingVouchers.length - 1; i >= 0; i -= 1) {
      const narr = String((existingVouchers[i] as Record<string, unknown>).narration || '').trim();
      if (narr) return narr;
    }
    return '';
  };

  const lookupLastPartyNarration = (partyName: string): string => {
    const target = normalizeNameKey(partyName);
    if (!target) return '';
    for (let i = existingVouchers.length - 1; i >= 0; i -= 1) {
      const v = existingVouchers[i];
      const narr = String((v as Record<string, unknown>).narration || '').trim();
      if (!narr || !Array.isArray(v.entries)) continue;
      if (v.entries.some((e) => normalizeNameKey(e.ledgerName) === target)) {
        return narr;
      }
    }
    return '';
  };

  const getLastNarrationForLedger = (ledger: AnkeLedgerMasterRecord): string => {
    const partyNarr = resolveLastPartyNarration({
      partyName: ledger.name,
      lastPartyNarration: lookupLastPartyNarration(ledger.name),
    });
    if (partyNarr) return partyNarr;
    return (
      resolveLastVoucherNarration({
        lastVoucherNarration: lookupLastVoucherNarration(VOUCHER_TYPE_META[draft.voucherType].legacyType),
      }) || 'No prior narration'
    );
  };

  const closeLedgerDrawer = () => {
    activeDrawerTarget = null;
    if (fuzzyHandle) {
      fuzzyHandle.destroy();
      fuzzyHandle = null;
    }
    shell.setLeftDrawerOpen(false);
  };

  const focusSelector = (selector: string) => {
    const targetEl = hostEl.querySelector<HTMLElement>(selector);
    if (targetEl && typeof targetEl.focus === 'function') {
      targetEl.focus();
      if (targetEl instanceof HTMLInputElement && targetEl.type === 'text') {
        targetEl.select();
      }
    }
  };

  const focusFirstField = () => {
    if (destroyed) return;
    closeLedgerDrawer();
    const dateInput = hostEl.querySelector<HTMLInputElement>('#anke-av-date');
    if (dateInput) {
      dateInput.focus();
      dateInput.select();
      return;
    }
    keyboard.focusFirst();
  };

  const openLedgerDrawerFor = (
    target: { kind: 'ACCOUNT' } | { kind: 'LINE'; rowIndex: number },
    initialQuery = ''
  ) => {
    if (destroyed) return;
    activeDrawerTarget = target;
    const slot = target.kind === 'ACCOUNT' ? 'ACCOUNT' : 'PARTICULARS';
    const eligible = filterLedgersForAccountingVoucher(ledgers, groups, draft.voucherType, slot);
    const drawerTitle =
      slot === 'ACCOUNT'
        ? 'List of Cash / Bank Accounts'
        : draft.voucherType === 'F4_CONTRA'
        ? 'List of Cash / Bank Ledgers'
        : 'List of Ledgers';

    shell.updateLeftDrawer({
      title: drawerTitle,
      subtitle: `${eligible.length} ledgers · Alt+C Create · Ctrl+Enter Alter`,
      createLabel: '+ Alt+C',
      onCreateClick: () => void openQuickLedgerModal(),
    });
    shell.setLeftDrawerOpen(true);

    if (fuzzyHandle) {
      fuzzyHandle.destroy();
      fuzzyHandle = null;
    }

    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    const built = buildDoubleEntryPostingsFromDraft(draft, ledgers, groups);

    fuzzyHandle = renderFuzzySelectionList<AnkeLedgerMasterRecord>(drawerBody, eligible, {
      overlayMode: 'inline',
      open: true,
      showSearchInput: false,
      query: initialQuery,
      searchFields: ['name', 'alias', 'group', 'gstin'] as (keyof AnkeLedgerMasterRecord)[],
      getId: (item) => item.id,
      getLabel: (item) => item.name,
      getSubtitle: (item) => item.group || '',
      getRightText: (item) => {
        const bal = computeLiveLedgerBalance(item, existingVouchers, draft.id, built.entries);
        return formatLedgerBalanceDisplay(bal);
      },
      getContextHint: (item): AnkeFuzzyContextHint => {
        const bal = computeLiveLedgerBalance(item, existingVouchers, draft.id, built.entries);
        const lastNarr = getLastNarrationForLedger(item);
        return {
          title: item.name,
          liveBalance: formatLedgerBalanceDisplay(bal),
          lines: [
            { label: 'Under Group', value: item.group || 'General' },
            { label: 'Last Narration', value: lastNarr.slice(0, 68), tone: 'gold' },
          ],
        };
      },
      onSelect: (selected) => {
        if (target.kind === 'ACCOUNT') {
          draft.accountLedgerId = selected.id;
          draft.accountLedgerName = selected.name;
          if (isBankLedger(selected, groups) && draft.instrumentType === 'Cash') {
            draft.instrumentType = 'NEFT';
          }
          closeLedgerDrawer();
          renderForm();
          focusSelector('[data-av-line-ledger="0"]');
          return;
        }
        const row = draft.lines[target.rowIndex];
        if (row) {
          row.ledgerId = selected.id;
          row.ledgerName = selected.name;
        }
        closeLedgerDrawer();
        renderForm();
        if (draft.entryMode === 'SINGLE_ENTRY') {
          focusSelector(`[data-av-line-amount="${target.rowIndex}"]`);
        } else {
          const amtSel =
            row?.side === 'Cr'
              ? `[data-av-line-credit="${target.rowIndex}"]`
              : `[data-av-line-debit="${target.rowIndex}"]`;
          focusSelector(amtSel);
        }
      },
      onAlter: (selected) => {
        void openAlterLedgerModal(selected.id);
      },
      onClose: () => closeLedgerDrawer(),
    });
  };

  const openQuickLedgerModal = async () => {
    if (destroyed) return;
    await openInlineAltCLedgerModal({
      companyId,
      companyName,
      vault: options.vault,
      accountingEngine: options.accountingEngine,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      onSaved: (created) => {
        ledgers = [...ledgers.filter((l) => l.id !== created.id), created];
        if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
        const prevTarget = activeDrawerTarget;
        if (prevTarget?.kind === 'ACCOUNT') {
          draft.accountLedgerId = created.id;
          draft.accountLedgerName = created.name;
        } else if (prevTarget?.kind === 'LINE') {
          const row = draft.lines[prevTarget.rowIndex];
          if (row) {
            row.ledgerId = created.id;
            row.ledgerName = created.name;
          }
        }
        closeLedgerDrawer();
        renderForm();
        if (prevTarget?.kind === 'ACCOUNT') {
          focusSelector('[data-av-line-ledger="0"]');
        } else if (prevTarget?.kind === 'LINE') {
          const row = draft.lines[prevTarget.rowIndex];
          if (draft.entryMode === 'SINGLE_ENTRY') {
            focusSelector(`[data-av-line-amount="${prevTarget.rowIndex}"]`);
          } else {
            focusSelector(
              row?.side === 'Cr'
                ? `[data-av-line-credit="${prevTarget.rowIndex}"]`
                : `[data-av-line-debit="${prevTarget.rowIndex}"]`
            );
          }
        }
      },
    });
  };

  const openAlterLedgerModal = async (ledgerId: string) => {
    if (destroyed || !ledgerId) return;
    await openInlineAltCLedgerModal({
      companyId,
      companyName,
      ledgerId,
      modalTitle: 'Alter Ledger',
      vault: options.vault,
      accountingEngine: options.accountingEngine,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      role: options.role,
      userName: options.userName,
      onSaved: (updated) => {
        ledgers = ledgers.map((l) => (l.id === updated.id ? updated : l));
        if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
        if (draft.accountLedgerId === updated.id) {
          draft.accountLedgerName = updated.name;
        }
        draft.lines.forEach((line) => {
          if (line.ledgerId === updated.id) line.ledgerName = updated.name;
        });
        renderForm();
      },
    });
  };

  const switchVoucherTypeInPlace = async (nextType: AnkeAccountingVoucherType) => {
    if (destroyed) return;
    currentVoucherType = nextType;
    const nextMeta = VOUCHER_TYPE_META[nextType];
    const nextNum = await generateNextVoucherNumber(companyId, nextType, draft.date, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    draft = createInitialAccountingVoucherDraft(
      nextType,
      draft.date,
      nextNum.voucherNumber,
      nextNum.seriesId
    );
    activeRowIndex = 0;
    showContraBankPanel = false;
    closeLedgerDrawer();

    // Update topbar header badge & title atomically in place (zero flicker)
    const badgeEl = shell.rootEl?.querySelector<HTMLElement>('.anke-screen-badge');
    const titleEl = shell.rootEl?.querySelector<HTMLElement>('.anke-screen-title');
    if (badgeEl) badgeEl.textContent = nextMeta.badge;
    if (titleEl) titleEl.textContent = nextMeta.title;

    renderForm();
    focusFirstField();
  };

  const handleToggleMode = (): AnkeVoucherEntryMode => {
    draft = toggleAccountingVoucherMode(draft, ledgers, groups);
    closeLedgerDrawer();
    renderForm();
    showToast(
      `Switched to ${draft.entryMode === 'SINGLE_ENTRY' ? 'Single-Entry' : 'Double-Entry'} Mode.`,
      'info',
      1800
    );
    return draft.entryMode;
  };

  const handleDuplicate = async (): Promise<void> => {
    draft = await duplicateAccountingVoucherDraft(companyId, draft, options);
    closeLedgerDrawer();
    renderForm();
    showToast(`Duplicated voucher draft (${draft.voucherNo || 'New No.'}).`, 'info', 2000);
  };

  const handleSave = async (): Promise<SaveAccountingVoucherResult> => {
    closeLedgerDrawer();
    const result = await saveAccountingVoucher(companyId, draft, {
      ...options,
      udfDefinitions: prUdfs,
    });
    if (result.success && result.voucher) {
      const idx = existingVouchers.findIndex((v) => v.id === result.voucher!.id);
      if (idx >= 0) existingVouchers[idx] = result.voucher;
      else existingVouchers.push(result.voucher);

      if (useWorkspaceCache) {
        updateCachedCompanyWorkspace(companyId, {
          fyKey,
          vouchers: [...existingVouchers],
        });
      }

      options.onSaved?.(result.voucher);

      // Prepare fresh next voucher when creating
      if (!draft.id) {
        const nextNum = await generateNextVoucherNumber(companyId, draft.voucherType, draft.date, {
          seriesId: draft.seriesId,
          vault: options.vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        });
        draft = createInitialAccountingVoucherDraft(
          draft.voucherType,
          draft.date,
          nextNum.voucherNumber,
          nextNum.seriesId
        );
        activeRowIndex = 0;
        showContraBankPanel = false;
        renderForm();
        focusFirstField();
      }
    }
    return result;
  };

  const onMainFocusIn = (e: FocusEvent) => {
    if (!activeDrawerTarget) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.anke-left-drawer')) return;
    if (!target.hasAttribute('data-anke-lookup')) {
      closeLedgerDrawer();
    }
  };
  mainEl.addEventListener('focusin', onMainFocusIn);

  const onMainKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'F12' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      openF12Drawer();
    }
  };
  mainEl.addEventListener('keydown', onMainKeyDown);

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    closeLedgerDrawer();
    mainEl.removeEventListener('focusin', onMainFocusIn);
    mainEl.removeEventListener('keydown', onMainKeyDown);
    narrationHandle?.destroy();
    udfHandle?.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (activeDrawerTarget) {
      closeLedgerDrawer();
      return;
    }
    destroy();
    options.onClose?.();
  };

  const renderForm = () => {
    if (destroyed) return;
    narrationHandle?.destroy();
    narrationHandle = null;
    udfHandle?.destroy();
    udfHandle = null;

    const costCentersEnabled = isFeatureEnabled(companyId, 'enableCostCenters');
    const billWiseEnabled = isFeatureEnabled(companyId, 'enableBillWiseDetails');
    hostEl.innerHTML = renderAccountingVoucherHtml({
      draft,
      ledgers,
      groups,
      existingVouchers,
      activeRowIndex,
      costCentersEnabled,
      billWiseEnabled,
      udfDefinitions: prUdfs,
      showContraBankPanel,
      showPaymentModeColumn: Boolean(prefs.showOrderChallanRef),
    });

    // Mount Dynamic `"PAYMENT_RECEIPT"` UDFs only when active UDFs exist
    const udfHost = hostEl.querySelector<HTMLElement>('[data-av-udf-host="1"]');
    if (udfHost && prUdfs.length > 0) {
      udfHandle = renderDynamicUdfFields(
        udfHost,
        'PAYMENT_RECEIPT',
        draft.udfValues,
        (vals) => {
          draft.udfValues = { ...vals };
        },
        {
          companyId,
          definitions: prUdfs,
          referenceDateIso: draft.date,
        }
      );
    }

    // Mount Smart Narration Auto-Complete (`Ctrl+R`, `Alt+R`)
    const narrInput = hostEl.querySelector<HTMLInputElement>('[data-av-narration="1"]');
    if (narrInput) {
      narrInput.addEventListener('input', () => {
        draft.narration = narrInput.value;
      });
      narrationHandle = attachSmartNarrationInput(narrInput, {
        getLastVoucherNarration: () =>
          resolveLastVoucherNarration({
            lastVoucherNarration: lookupLastVoucherNarration(
              VOUCHER_TYPE_META[draft.voucherType].legacyType
            ),
          }),
        getPartyName: () => getPrimaryPartyName(),
        getLastPartyNarration: () => {
          const p = getPrimaryPartyName();
          return p
            ? resolveLastPartyNarration({
                partyName: p,
                lastPartyNarration: lookupLastPartyNarration(p),
              })
            : '';
        },
        onApply: (text) => {
          draft.narration = text;
        },
      });
    }

    // Bind Header Controls
    const vchNoEl = hostEl.querySelector<HTMLInputElement>('[data-av-vchno="1"]');
    vchNoEl?.addEventListener('input', () => {
      draft.voucherNo = vchNoEl.value;
    });

    const dateEl = hostEl.querySelector<HTMLInputElement>('[data-av-date="1"]');
    dateEl?.addEventListener('blur', () => {
      const parsed = parseSmartDate(dateEl.value, draft.date) || dateEl.value.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
        draft.date = parsed;
        dateEl.value = parsed;
      }
    });

    const tagEl = hostEl.querySelector<HTMLSelectElement>('[data-av-status-tag="1"]');
    tagEl?.addEventListener('change', () => {
      draft.voucherStatusTag = tagEl.value as AnkeVoucherLifecycleTag;
      renderForm();
    });

    const pdcToggle = hostEl.querySelector<HTMLInputElement>('[data-av-pdc-toggle="1"]');
    pdcToggle?.addEventListener('change', () => {
      draft.isPostDated = pdcToggle.checked;
      if (draft.isPostDated && !draft.pdcDate) draft.pdcDate = draft.date;
      renderForm();
    });

    const pdcDateEl = hostEl.querySelector<HTMLInputElement>('[data-av-pdc-date="1"]');
    pdcDateEl?.addEventListener('blur', () => {
      const parsed = parseSmartDate(pdcDateEl.value, draft.date) || pdcDateEl.value.trim();
      draft.pdcDate = parsed;
      pdcDateEl.value = parsed;
    });

    // Bind Account Header Input (Single-Entry)
    const accInput = hostEl.querySelector<HTMLInputElement>('[data-av-account-input="1"]');
    if (accInput) {
      accInput.addEventListener('focus', () => {
        openLedgerDrawerFor({ kind: 'ACCOUNT' }, accInput.value);
      });
      accInput.addEventListener('input', () => {
        draft.accountLedgerName = accInput.value;
        if (!activeDrawerTarget || activeDrawerTarget.kind !== 'ACCOUNT') {
          openLedgerDrawerFor({ kind: 'ACCOUNT' }, accInput.value);
        } else {
          fuzzyHandle?.setQuery(accInput.value);
        }
      });
    }

    // Bind F5 Staff Salary Advance (ઉપાડ) Controls
    const advToggle = hostEl.querySelector<HTMLInputElement>('[data-av-staff-advance-toggle="1"]');
    advToggle?.addEventListener('change', () => {
      draft.isStaffSalaryAdvance = advToggle.checked;
      if (draft.isStaffSalaryAdvance) {
        void ensureStaffSalaryAdvanceLedger(companyId, options).then((advLedger) => {
          if (advLedger) {
            if (!ledgers.some((l) => l.id === advLedger.id)) {
              ledgers = [...ledgers, advLedger];
              if (useWorkspaceCache) updateCachedCompanyWorkspace(companyId, { ledgers });
            }
            draft = applyStaffSalaryAdvanceToDraft(draft, advLedger, draft.staffEmployeeName);
          }
          renderForm();
        });
      } else {
        renderForm();
      }
    });

    const staffNameEl = hostEl.querySelector<HTMLInputElement>('[data-av-staff-name="1"]');
    staffNameEl?.addEventListener('input', () => {
      draft.staffEmployeeName = staffNameEl.value;
    });

    // Optional Contra Bank / Cash Slip reveal button
    hostEl
      .querySelector<HTMLButtonElement>('[data-av-toggle-contra-panel="1"]')
      ?.addEventListener('click', () => {
        showContraBankPanel = true;
        renderForm();
        focusSelector('#anke-av-inst-type');
      });

    // Bind F4 Contra Instrument & Cash Denomination Inputs
    const instTypeEl = hostEl.querySelector<HTMLSelectElement>('[data-av-inst-type="1"]');
    instTypeEl?.addEventListener('change', () => {
      draft.instrumentType = instTypeEl.value as AnkePaymentInstrumentType;
    });

    const instNoEl = hostEl.querySelector<HTMLInputElement>('[data-av-inst-no="1"]');
    instNoEl?.addEventListener('input', () => {
      draft.instrumentNo = instNoEl.value;
    });

    const instDateEl = hostEl.querySelector<HTMLInputElement>('[data-av-inst-date="1"]');
    instDateEl?.addEventListener('blur', () => {
      const parsed = parseSmartDate(instDateEl.value, draft.date) || instDateEl.value.trim();
      draft.instrumentDate = parsed;
      instDateEl.value = parsed;
    });

    hostEl.querySelectorAll<HTMLInputElement>('[data-av-denom]').forEach((el) => {
      const key = el.getAttribute('data-av-denom') as keyof AnkeCashDenominationBreakdown;
      el.addEventListener('input', () => {
        draft.cashDenominations[key] = Math.max(0, Math.floor(Number(el.value) || 0));
        const totalEl = hostEl.querySelector<HTMLElement>('[data-av-denom-total="1"]');
        if (totalEl) {
          totalEl.textContent = `₹ ${formatInrAmount(computeCashDenominationTotal(draft.cashDenominations))}`;
        }
      });
    });

    // Bind Line Grid Inputs
    hostEl.querySelectorAll<HTMLInputElement>('[data-av-line-ledger]').forEach((el) => {
      const idx = Number(el.getAttribute('data-av-line-ledger'));
      el.addEventListener('focus', () => {
        activeRowIndex = idx;
        openLedgerDrawerFor({ kind: 'LINE', rowIndex: idx }, el.value);
      });
      el.addEventListener('input', () => {
        if (draft.lines[idx]) {
          draft.lines[idx].ledgerName = el.value;
          if (!el.value.trim()) draft.lines[idx].ledgerId = '';
        }
        if (
          !activeDrawerTarget ||
          activeDrawerTarget.kind !== 'LINE' ||
          activeDrawerTarget.rowIndex !== idx
        ) {
          openLedgerDrawerFor({ kind: 'LINE', rowIndex: idx }, el.value);
        } else {
          fuzzyHandle?.setQuery(el.value);
        }
      });
      // Pressing Enter on an empty trailing ledger row jumps cleanly to Narration
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !el.value.trim() && idx > 0) {
          const hasPriorPopulated = draft.lines.some((l, i) => i < idx && l.ledgerId && l.amount > 0);
          if (hasPriorPopulated) {
            e.preventDefault();
            e.stopPropagation();
            closeLedgerDrawer();
            focusSelector('#anke-av-narration');
          }
        }
      });
    });

    hostEl.querySelectorAll<HTMLSelectElement>('[data-av-line-side]').forEach((el) => {
      const idx = Number(el.getAttribute('data-av-line-side'));
      el.addEventListener('change', () => {
        if (draft.lines[idx]) {
          draft.lines[idx].side = el.value === 'Cr' ? 'Cr' : 'Dr';
          renderForm();
          focusSelector(`[data-av-line-ledger="${idx}"]`);
        }
      });
    });

    hostEl.querySelectorAll<HTMLInputElement>('[data-av-line-billref]').forEach((el) => {
      const idx = Number(el.getAttribute('data-av-line-billref'));
      el.addEventListener('input', () => {
        if (draft.lines[idx]) draft.lines[idx].billRef = el.value;
      });
    });

    hostEl.querySelectorAll<HTMLSelectElement>('[data-av-line-mode]').forEach((el) => {
      const idx = Number(el.getAttribute('data-av-line-mode'));
      el.addEventListener('change', () => {
        if (draft.lines[idx]) {
          draft.lines[idx].paymentMode = el.value as AnkePaymentInstrumentType;
        }
      });
    });

    hostEl.querySelectorAll<HTMLInputElement>('[data-av-line-refno]').forEach((el) => {
      const idx = Number(el.getAttribute('data-av-line-refno'));
      el.addEventListener('input', () => {
        if (draft.lines[idx]) draft.lines[idx].instrumentNo = el.value;
      });
    });

    const triggerBillAllocationForLine = (idx: number) => {
      const line = draft.lines[idx];
      if (!line || line.amount <= 0 || draft.voucherType === 'F4_CONTRA') return;
      const lineLedger = ledgers.find((l) => l.id === line.ledgerId) ?? null;
      if (!lineLedger || !shouldTriggerBillByBill(companyId, lineLedger)) return;

      const lineSide: AnkeEntrySide =
        draft.entryMode === 'SINGLE_ENTRY'
          ? VOUCHER_TYPE_META[draft.voucherType].defaultLineSide
          : line.side;
      const partyBal = computeLiveLedgerBalance(lineLedger, existingVouchers, draft.id);

      void openBillWiseAllocationDrawer({
        companyId,
        ledger: lineLedger,
        voucherType: draft.voucherType,
        voucherNo: draft.voucherNo,
        voucherDate: draft.date,
        lineSide,
        lineAmount: line.amount,
        existingAllocations: line.billAllocations,
        currentPartyNetDr: partyBal.netDr,
        excludeVoucherId: draft.id,
        fyKey,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        onConfirm: (allocations, metaInfo) => {
          line.billAllocations = allocations;
          line.billRef = metaInfo.summaryText || summarizeBillAllocations(allocations);
          renderForm();
        },
      });
    };

    const commitLineAmountAndAdvance = (
      idx: number,
      rawValue: string,
      sideOverride: AnkeEntrySide | undefined,
      advanceOnEnter: boolean
    ) => {
      const evaluated = evaluateMathInput(rawValue);
      const numeric = evaluated !== null ? roundToPaise(Math.max(0, evaluated)) : 0;
      const line = draft.lines[idx];
      if (!line) return;

      const prevAmt = line.amount;
      if (sideOverride) line.side = sideOverride;
      line.amount = numeric;

      if (advanceOnEnter) {
        const isLastRow = idx === draft.lines.length - 1;
        if (draft.entryMode === 'DOUBLE_ENTRY') {
          const builtNow = buildDoubleEntryPostingsFromDraft(draft, ledgers, groups);
          if (builtNow.difference === 0 && builtNow.totalDebit > 0) {
            renderForm();
            focusSelector('#anke-av-narration');
            return;
          }
          if (isLastRow && numeric > 0) {
            const nextSide: AnkeEntrySide = builtNow.totalDebit > builtNow.totalCredit ? 'Cr' : 'Dr';
            draft.lines.push(createEmptyAccountingVoucherLine(nextSide, draft.instrumentType));
            activeRowIndex = draft.lines.length - 1;
            renderForm();
            focusSelector(`[data-av-line-ledger="${activeRowIndex}"]`);
            return;
          }
          renderForm();
          focusSelector(`[data-av-line-ledger="${Math.min(idx + 1, draft.lines.length - 1)}"]`);
          return;
        }

        // Single-Entry Enter progression
        if (isLastRow && numeric > 0) {
          draft.lines.push(
            createEmptyAccountingVoucherLine(
              VOUCHER_TYPE_META[draft.voucherType].defaultLineSide,
              draft.instrumentType
            )
          );
          activeRowIndex = draft.lines.length - 1;
          renderForm();
          focusSelector(`[data-av-line-ledger="${activeRowIndex}"]`);
          return;
        }
        renderForm();
        focusSelector('#anke-av-narration');
        return;
      }

      if (numeric !== prevAmt) {
        renderForm();
        if (numeric > 0) {
          triggerBillAllocationForLine(idx);
        }
      }
    };

    const bindAmountInput = (selector: string, sideOverride?: AnkeEntrySide) => {
      hostEl.querySelectorAll<HTMLInputElement>(selector).forEach((el) => {
        const idx = Number(el.getAttribute(selector.replace(/^\[|\]$/g, '')));
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitLineAmountAndAdvance(idx, el.value, sideOverride, true);
          }
        });
        el.addEventListener('blur', () => {
          commitLineAmountAndAdvance(idx, el.value, sideOverride, false);
        });
      });
    };

    bindAmountInput('[data-av-line-amount]');
    bindAmountInput('[data-av-line-debit]', 'Dr');
    bindAmountInput('[data-av-line-credit]', 'Cr');

    // Bill-by-Bill Allocation Manual Trigger Button
    hostEl.querySelectorAll<HTMLButtonElement>('[data-av-line-bills]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-av-line-bills'));
      btn.addEventListener('click', () => triggerBillAllocationForLine(idx));
    });

    // Cost Center Allocation Trigger
    hostEl.querySelectorAll<HTMLButtonElement>('[data-av-line-cc]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-av-line-cc'));
      btn.addEventListener('click', () => {
        const line = draft.lines[idx];
        if (!line || line.amount <= 0) return;
        openCostCenterAllocationModal(
          line.amount,
          line.costCenterAllocations,
          (allocations) => {
            line.costCenterAllocations = allocations;
            renderForm();
          },
          {
            companyId,
            ledgerName: line.ledgerName,
            vault: options.vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }
        );
      });
    });

    // Row Delete & Add Row Buttons
    hostEl.querySelectorAll<HTMLButtonElement>('[data-av-line-del]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-av-line-del'));
      btn.addEventListener('click', () => {
        if (draft.lines.length <= 1) {
          draft.lines[0] = createEmptyAccountingVoucherLine(
            VOUCHER_TYPE_META[draft.voucherType].defaultLineSide,
            draft.instrumentType
          );
        } else {
          draft.lines.splice(idx, 1);
          activeRowIndex = Math.max(0, Math.min(activeRowIndex, draft.lines.length - 1));
        }
        renderForm();
      });
    });

    hostEl.querySelector<HTMLButtonElement>('[data-av-add-row="1"]')?.addEventListener('click', () => {
      const nextSide: AnkeEntrySide =
        draft.entryMode === 'DOUBLE_ENTRY'
          ? draft.lines[draft.lines.length - 1]?.side === 'Dr'
            ? 'Cr'
            : 'Dr'
          : VOUCHER_TYPE_META[draft.voucherType].defaultLineSide;
      draft.lines.push(createEmptyAccountingVoucherLine(nextSide, draft.instrumentType));
      activeRowIndex = draft.lines.length - 1;
      renderForm();
      focusSelector(`[data-av-line-ledger="${activeRowIndex}"]`);
    });
  };

  renderForm();

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    companyId,
    screenName: meta.badge,
    isLeftDrawerOpen: () => Boolean(activeDrawerTarget && fuzzyHandle?.isOpen()),
    moveDrawerHighlight: (delta) => {
      if (!fuzzyHandle || !fuzzyHandle.isOpen()) return false;
      fuzzyHandle.moveHighlight(delta);
      return true;
    },
    selectDrawerHighlight: () => {
      if (!fuzzyHandle || !fuzzyHandle.isOpen()) return false;
      return fuzzyHandle.selectActive() !== null;
    },
    onSave: () => void handleSave(),
    onEnterLastField: () => {
      openInlineSaveConfirmPrompt({
        title: `Accept ${VOUCHER_TYPE_META[draft.voucherType].title}?`,
        message: 'Press Enter to save or Esc to continue editing.',
        onConfirm: () => {
          void handleSave();
        },
        onCancel: () => {
          focusSelector('#anke-av-narration');
        },
      });
    },
    onChangeMode: () => {
      handleToggleMode();
    },
    onDuplicate: () => void handleDuplicate(),
    onCreateMaster: () => void openQuickLedgerModal(),
    onAlter: () => {
      const highlighted = fuzzyHandle?.getActiveItem();
      if (highlighted) {
        void openAlterLedgerModal(highlighted.id);
        return;
      }
      if (activeDrawerTarget?.kind === 'ACCOUNT' && draft.accountLedgerId) {
        void openAlterLedgerModal(draft.accountLedgerId);
        return;
      }
      const rowLedgerId = draft.lines[activeRowIndex]?.ledgerId;
      if (rowLedgerId) {
        void openAlterLedgerModal(rowLedgerId);
      } else if (draft.accountLedgerId) {
        void openLedgerMasterForm(container, { companyId, ledgerId: draft.accountLedgerId });
      }
    },
    onDateShortcut: () => {
      const dateInput = hostEl.querySelector<HTMLInputElement>('[data-av-date="1"]');
      dateInput?.focus();
      dateInput?.select();
    },
    onRepeatNarration: (sameTypeOnly) => {
      if (sameTypeOnly) {
        narrationHandle?.applyLastParty();
      } else {
        narrationHandle?.applyLastVoucher();
      }
    },
    onEscape: () => handleEscape(),
    getCurrentIsoDate: () => draft.date,
    getFyStart: () => fy.fyStart,
  });

  // Deterministic auto-focus on Voucher Date without sticking drawer open
  focusFirstField();

  return {
    shell,
    keyboard,
    getDraft: () => ({
      ...draft,
      cashDenominations: { ...draft.cashDenominations },
      lines: draft.lines.map((l) => ({
        ...l,
        costCenterAllocations: l.costCenterAllocations.map((a) => ({ ...a })),
      })),
      udfValues: { ...draft.udfValues },
    }),
    toggleEntryMode: handleToggleMode,
    switchVoucherType: switchVoucherTypeInPlace,
    focusFirst: focusFirstField,
    duplicateCurrent: handleDuplicate,
    save: handleSave,
    destroy,
  };
}
