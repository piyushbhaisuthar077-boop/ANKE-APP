/**
 * ANKE CLOUD OS — PARTY CREDIT LIMIT GUARD, OVERDUE INTEREST CALCULATOR
 *                 & CUSTOMER REMINDER / BALANCE CONFIRMATION ENGINE
 *
 * Enforces Rules 1, 2, 3, 18, 19, 28, 32, 33, 39, 62, 67, 91, and 100.
 *
 * Capabilities:
 * 1. Real-Time Party Credit Limit & Overdue Exposure Guard (`evaluatePartyCreditExposure`,
 *    `evaluatePartyCreditExposureFromData`, `verifyAndLogCreditLimitOverride`):
 *    - Combines current finalized receivable balance + unfulfilled Sales Orders + proposed
 *      document amount to exact `0.01` integer-paise precision.
 *    - Enforces `OFF` / `WARN_ONLY` / `HARD_BLOCK` and `blockOnOverdueBills` policy from
 *      encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`.
 *    - Supports audited Admin/Owner overrides written to SHA-256 hash-chained `edit_log.anke`.
 * 2. Automated Late-Payment Interest Engine & 1-Click `Debit Note` Posting
 *    (`calculateBillAccruedInterest`, `computeOverdueInterestRegister`,
 *    `postAccruedInterestDebitNote`, `openInterestAndReminderScreen`):
 *    - Computes per-bill overdue days (after `interestGraceDays`) and exact accrued interest
 *      (`SIMPLE` or `COMPOUND_MONTHLY`) across open `New Ref` receivable bills from
 *      `bill-by-bill-engine.ts` (excluding `PENDING_APPROVAL`, `REJECTED`, `Optional`,
 *      `Memorandum`, and `Cancelled` entries).
 *    - Posts strictly balanced (`Total Dr === Total Cr`) `Debit Note` vouchers into
 *      `vouchers_YYYY_YY.anke` while enforcing `validateVoucherDateLock`.
 * 3. Formal A4 Payment Reminder Letter & Year-End Account Confirmation Statement
 *    (`openPartyStatementPrintView`, `buildPartyStatementHtml`, `buildInterestRegisterCsv`):
 *    - Full-width Matte Ivory canvas (`calc(100vw - 260px)`), zero embedded sidebars,
 *      with all mode & party filters routed into the unified 260px Anke Magic Right Rail
 *      (`State D` In-Rail Frosted Blur Drawer).
 *    - Sanitized CSV export escaping `=`, `+`, `-`, `@`, `\t`, `\r` prefixes.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeEntrySide,
  AnkeVoucherRecord,
  roundToPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  mountAnkeMagicRailDrawer,
  renderAnkeShell,
  setAnkeMagicRailReportActions,
  showToast,
  syncAnkeMagicRailDrawerState,
} from '../ui/anke-ui-kit';
import {
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  createVirtualScrollTable,
} from '../ui/anke-list-engine';
import {
  AnkeCreditLimitMode,
  AnkeInterestCalculationBasis,
  AnkeLedgerMasterRecord,
  loadAllLedgers,
  normalizeLedgerMasterRecord,
} from './ledger-master';
import {
  AnkePendingBillRecord,
  computePartyPendingBillsFromData,
} from './bill-by-bill-engine';
import {
  formatInrAmount,
  initializeDefaultChartOfAccounts,
} from './chart-of-accounts';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';
import {
  AnkeCompanySecurityConfig,
  AnkeUserRole,
  getActiveCompanyRole,
  loadCompanySecurityConfig,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// 1. Types & Constants
// ============================================================================

export type AnkeCreditExposureDecision = 'ALLOW' | 'WARN' | 'HARD_BLOCK';

export type AnkeInterestAndReminderViewMode =
  | 'INTEREST_REGISTER'
  | 'PAYMENT_REMINDER'
  | 'BALANCE_CONFIRMATION';

export type AnkePartyStatementKind = 'PAYMENT_REMINDER' | 'BALANCE_CONFIRMATION';

export interface AnkePartyCreditPolicy {
  creditLimitAmount: number;
  creditLimitMode: AnkeCreditLimitMode;
  blockOnOverdueBills: boolean;
  interestRatePercent: number;
  interestCalculationBasis: AnkeInterestCalculationBasis;
  interestGraceDays: number;
  creditPeriodDays: number;
}

export interface AnkeCreditLimitOverrideRequest {
  approvedBy: string;
  role: AnkeUserRole | 'Admin';
  reason: string;
  overrideAtIso?: string;
}

export interface AnkeCreditLimitOverrideAuditResult {
  approved: boolean;
  error?: string;
  auditEntryId?: string;
  entryHash?: string;
}

export interface AnkePartyCreditExposureResult {
  companyId: string;
  partyLedgerId: string;
  partyLedgerName: string;
  asOfDate: string;
  policy: AnkePartyCreditPolicy;
  currentReceivableBalance: number;
  unfulfilledSalesOrdersAmount: number;
  unfulfilledSalesOrderCount: number;
  proposedAmount: number;
  totalProjectedExposure: number;
  remainingCreditHeadroom: number;
  excessAmount: number;
  overdueBillCount: number;
  overdueAmount: number;
  maxOverdueDays: number;
  overdueBills: AnkePendingBillRecord[];
  limitExceeded: boolean;
  overdueBlocked: boolean;
  decision: AnkeCreditExposureDecision;
  blocked: boolean;
  requiresAdminOverride: boolean;
  reasons: string[];
  summaryMessage: string;
}

export interface EvaluatePartyCreditExposureOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  fyKey?: string;
  asOfDate?: string;
  /** Optional preloaded ledgers for fast deterministic evaluation */
  ledgers?: readonly AnkeLedgerMasterRecord[];
  /** Optional preloaded party ledger */
  partyLedger?: AnkeLedgerMasterRecord | null;
  /** Optional preloaded FY vouchers (including Sales Orders if stored in vouchers partition) */
  vouchers?: readonly AnkeVoucherRecord[];
  /** Optional preloaded carried-forward opening bill references */
  openingBillReferences?: readonly Record<string, unknown>[];
  /** Optional Sales Order ID to exclude (prevents double-counting when converting/altering an order) */
  excludeOrderId?: string;
  /** Optional voucher ID to exclude (prevents double-counting when altering an existing invoice) */
  excludeVoucherId?: string;
}

export interface UpdatePartyCreditPolicyInput {
  creditLimitAmount?: number;
  creditLimitMode?: AnkeCreditLimitMode;
  blockOnOverdueBills?: boolean;
  interestRatePercent?: number;
  interestCalculationBasis?: AnkeInterestCalculationBasis;
  interestGraceDays?: number;
  creditPeriodDays?: number;
}

export interface UpdatePartyCreditPolicyOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
}

export interface UpdatePartyCreditPolicyResult {
  updated: boolean;
  ledger?: AnkeLedgerMasterRecord;
  error?: string;
}

export interface CalculateBillAccruedInterestParams {
  pendingAmount: number;
  overdueDays: number;
  graceDays?: number;
  annualRatePercent: number;
  basis?: AnkeInterestCalculationBasis;
  daysInYear?: number;
}

export interface AnkeOverdueInterestBillRow {
  rowKey: string;
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  partyEmail: string;
  partyMobile: string;
  refName: string;
  billDate: string;
  dueDate: string;
  originalAmount: number;
  settledAmount: number;
  pendingAmount: number;
  overdueDays: number;
  graceDays: number;
  chargeableDays: number;
  annualRatePercent: number;
  calculationBasis: AnkeInterestCalculationBasis;
  accruedInterest: number;
  totalWithInterest: number;
  sourceVoucherId?: string;
  sourceVoucherNo?: string;
  sourceVoucherType?: string;
  isOverdue: boolean;
  carriedForward: boolean;
}

export interface AnkePartyInterestSummary {
  partyLedgerId: string;
  partyLedgerName: string;
  partyGstin: string;
  partyAddress: string;
  partyStateName: string;
  partyEmail: string;
  partyMobile: string;
  policy: AnkePartyCreditPolicy;
  openBillCount: number;
  overdueBillCount: number;
  totalPendingPrincipal: number;
  totalOverduePrincipal: number;
  totalAccruedInterest: number;
  totalPayableWithInterest: number;
  maxOverdueDays: number;
  bills: AnkeOverdueInterestBillRow[];
}

export interface AnkeOverdueInterestKpis {
  totalOpenReceivables: number;
  totalOverduePrincipal: number;
  totalAccruedInterest: number;
  totalPayableWithInterest: number;
  openBillCount: number;
  overdueBillCount: number;
  partiesWithOverdueCount: number;
  hardBlockPartiesCount: number;
}

export interface AnkeOverdueInterestRegister {
  asOfDate: string;
  fyKey: string;
  rows: AnkeOverdueInterestBillRow[];
  partySummaries: AnkePartyInterestSummary[];
  kpis: AnkeOverdueInterestKpis;
}

export interface ComputeOverdueInterestRegisterParams {
  ledgers: readonly AnkeLedgerMasterRecord[];
  vouchers: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  asOfDate?: string;
  fyKey?: string;
  partyLedgerId?: string;
  searchQuery?: string;
  overdueOnly?: boolean;
  defaultInterestRatePercent?: number;
}

export interface PostAccruedInterestDebitNoteParams {
  partyLedgerId: string;
  voucherDate: string;
  /** Optional explicit interest amount; if omitted, uses sum of billRows accruedInterest */
  interestAmount?: number;
  /** Optional itemized bills on which interest is charged */
  billRows?: readonly AnkeOverdueInterestBillRow[];
  interestIncomeLedgerId?: string;
  voucherNo?: string;
  narration?: string;
}

export interface PostAccruedInterestDebitNoteOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  securityConfig?: AnkeCompanySecurityConfig;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  silentToast?: boolean;
}

export interface PostAccruedInterestDebitNoteResult {
  posted: boolean;
  voucher?: AnkeVoucherRecord;
  interestIncomeLedgerId?: string;
  interestAmount?: number;
  lockBlocked?: boolean;
  requiresOwnerPinOverride?: boolean;
  error?: string;
}

export interface AnkeCompanyStatementHeader {
  companyId: string;
  companyName: string;
  gstin: string;
  address: string;
  stateName: string;
  email: string;
  phone: string;
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
  bankIfsc: string;
  bankBranch: string;
}

export interface OpenPartyStatementPrintViewOptions {
  companyId: string;
  companyHeader?: Partial<AnkeCompanyStatementHeader>;
  partySummary: AnkePartyInterestSummary;
  statementKind: AnkePartyStatementKind;
  asOfDate: string;
  fyKey: string;
  onExportCsv?: () => void;
  onPrint?: () => void;
  onClose?: () => void;
}

export interface AnkePartyStatementPrintHandle {
  getHtml: () => string;
  print: () => void;
  exportCsv: () => string;
  destroy: () => void;
}

export interface OpenInterestAndReminderScreenOptions {
  companyId: string;
  companyName?: string;
  fyKey?: string;
  asOfDate?: string;
  initialMode?: AnkeInterestAndReminderViewMode;
  initialPartyLedgerId?: string;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  preloadedLedgers?: readonly AnkeLedgerMasterRecord[];
  preloadedVouchers?: readonly AnkeVoucherRecord[];
  preloadedOpeningBillReferences?: readonly Record<string, unknown>[];
  preloadedCompanyHeader?: Partial<AnkeCompanyStatementHeader>;
  onOpenVoucher?: (voucherId: string, voucherType?: string) => void;
  onExit?: () => void;
}

export interface AnkeInterestAndReminderScreenHandle {
  refresh: () => Promise<void>;
  setMode: (mode: AnkeInterestAndReminderViewMode) => void;
  setSelectedParty: (partyLedgerId: string) => void;
  getRegister: () => AnkeOverdueInterestRegister | null;
  postDebitNoteForParty: (partyLedgerId: string) => Promise<PostAccruedInterestDebitNoteResult>;
  destroy: () => void;
}

// ============================================================================
// 2. Pure Precision, Date & Classification Helpers (Rule 39, Rule 91)
// ============================================================================

function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeIsoDate(raw: unknown, fallback: string): string {
  const str = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(str);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return fallback;
}

function formatIsoToDisplayDmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function normalizeKey(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function isReceivableDebtorLedger(ledger: AnkeLedgerMasterRecord): boolean {
  const groupId = normalizeKey(ledger.groupId);
  const groupName = normalizeKey(ledger.group || ledger.parent);
  return (
    groupId === 'grp_sundry_debtors' ||
    groupName === 'sundry debtors' ||
    groupName.includes('sundry debtor') ||
    groupName.includes('trade receivable')
  );
}

/**
 * Excludes PENDING_APPROVAL, REJECTED, Optional, Memorandum, Order-Book, and Cancelled vouchers
 * from accounting & bill-by-bill balances.
 */
export function isFinalizedAccountingVoucher(vch: AnkeVoucherRecord): boolean {
  const raw = vch as Record<string, unknown>;
  if (raw.isCancelled === true || raw.cancelled === true || raw.deleted === true) return false;
  if (raw.isOptional === true || raw.optional === true) return false;
  if (raw.isMemorandum === true || raw.memorandum === true) return false;
  if (raw.affectsAccounts === false) return false;

  const impactMode = String(raw.impactMode || '').trim().toUpperCase();
  if (impactMode === 'ORDER_BOOK' || impactMode === 'INVENTORY_ONLY') return false;

  const status = String(raw.status || '').trim().toLowerCase();
  if (
    status === 'cancelled' ||
    status === 'canceled' ||
    status === 'optional' ||
    status === 'memorandum' ||
    status === 'draft' ||
    status === 'deleted'
  ) {
    return false;
  }

  const tag = String(raw.voucherStatusTag || '').trim().toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM' || tag === 'CANCELLED') return false;

  const approval = String(raw.approvalStatus || '').trim().toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;

  const vType = String(raw.voucherType || raw.type || '').trim().toUpperCase();
  if (
    vType === 'SALES_ORDER' ||
    vType === 'PURCHASE_ORDER' ||
    vType === 'DELIVERY_CHALLAN' ||
    vType === 'DELIVERY_NOTE' ||
    vType === 'RECEIPT_NOTE' ||
    vType === 'GRN' ||
    vType === 'MEMORANDUM'
  ) {
    return false;
  }

  return true;
}

/**
 * Sanitizes CSV cells against spreadsheet formula injection (Rule 91).
 */
export function sanitizeCreditReportCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function extractPartyCreditPolicy(
  ledger?: AnkeLedgerMasterRecord | null
): AnkePartyCreditPolicy {
  if (!ledger) {
    return {
      creditLimitAmount: 0,
      creditLimitMode: 'OFF',
      blockOnOverdueBills: false,
      interestRatePercent: 0,
      interestCalculationBasis: 'SIMPLE',
      interestGraceDays: 0,
      creditPeriodDays: 0,
    };
  }
  const creditLimitAmount = roundToPaise(Math.max(0, Number(ledger.creditLimitAmount ?? 0) || 0));
  const rawMode = String(ledger.creditLimitMode ?? '').trim().toUpperCase();
  const creditLimitMode: AnkeCreditLimitMode =
    rawMode === 'OFF' || rawMode === 'WARN_ONLY' || rawMode === 'HARD_BLOCK'
      ? (rawMode as AnkeCreditLimitMode)
      : creditLimitAmount > 0
      ? ledger.creditLimitAction === 'Block'
        ? 'HARD_BLOCK'
        : 'WARN_ONLY'
      : 'OFF';

  const basisRaw = String(ledger.interestCalculationBasis ?? '').trim().toUpperCase();
  const interestCalculationBasis: AnkeInterestCalculationBasis =
    basisRaw === 'COMPOUND_MONTHLY' ? 'COMPOUND_MONTHLY' : 'SIMPLE';

  return {
    creditLimitAmount,
    creditLimitMode,
    blockOnOverdueBills: Boolean(ledger.blockOnOverdueBills),
    interestRatePercent: roundToPaise(
      Math.max(0, Math.min(100, Number(ledger.interestRatePercent ?? 0) || 0))
    ),
    interestCalculationBasis,
    interestGraceDays: Math.max(0, Math.round(Number(ledger.interestGraceDays ?? 0) || 0)),
    creditPeriodDays: Math.max(0, Math.round(Number(ledger.creditPeriodDays ?? 0) || 0)),
  };
}

// ============================================================================
// 3. Real-Time Party Credit Limit & Overdue Exposure Guard
// ============================================================================

/**
 * Computes a party ledger's current net receivable balance (`signedNetDr >= 0` for Dr receivable)
 * from Opening Balance + finalized accounting vouchers up to `asOfDate` in strict integer paise.
 */
function computePartyReceivableBalancePaise(
  ledger: AnkeLedgerMasterRecord,
  vouchers: readonly AnkeVoucherRecord[],
  asOfDate: string,
  excludeVoucherId?: string
): number {
  const targetId = String(ledger.id || '').trim();
  const targetNameKey = normalizeKey(ledger.name);

  let signedDrPaise = 0;
  const openAmtPaise = toPaise(Math.abs(Number(ledger.openingBalance) || 0));
  if (openAmtPaise > 0) {
    signedDrPaise += ledger.openingType === 'Cr' ? -openAmtPaise : openAmtPaise;
  }

  for (const vch of vouchers) {
    const raw = vch as Record<string, unknown>;
    if (excludeVoucherId && String(raw.id || '') === excludeVoucherId) continue;
    if (!isFinalizedAccountingVoucher(vch)) continue;

    const vDate = normalizeIsoDate(raw.date, asOfDate);
    if (vDate > asOfDate) continue;

    const entries = Array.isArray(raw.entries)
      ? (raw.entries as Record<string, unknown>[])
      : [];
    if (entries.length > 0) {
      for (const entry of entries) {
        const eid = String(entry.ledgerId ?? '').trim();
        const enameKey = normalizeKey(entry.ledgerName);
        const matches =
          (eid !== '' && eid === targetId) ||
          (eid === '' && targetNameKey !== '' && enameKey === targetNameKey);
        if (!matches) continue;

        const amtPaise = toPaise(Math.abs(Number(entry.amount ?? 0) || 0));
        if (amtPaise <= 0) continue;
        const side = String(entry.type ?? entry.side ?? '').trim().toLowerCase();
        signedDrPaise += side === 'cr' ? -amtPaise : amtPaise;
      }
      continue;
    }

    // Legacy fallback if a finalized Sales invoice has partyLedgerId + totalAmount without entries[]
    const pid = String(raw.partyLedgerId ?? '').trim();
    const pnameKey = normalizeKey(raw.partyLedgerName);
    const partyMatch =
      (pid !== '' && pid === targetId) ||
      (pid === '' && targetNameKey !== '' && pnameKey === targetNameKey);
    if (!partyMatch) continue;

    const vt = String(raw.voucherType || raw.type || '').trim().toUpperCase();
    const totalPaise = toPaise(
      Math.abs(Number(raw.partyPayableOrReceivable ?? raw.totalAmount ?? raw.grandTotal ?? 0) || 0)
    );
    if (totalPaise <= 0) continue;

    if (vt === 'F8_SALES' || vt === 'SALES' || vt === 'ALT_F5_DEBIT_NOTE' || vt === 'DEBIT_NOTE') {
      signedDrPaise += totalPaise;
    } else if (
      vt === 'F6_RECEIPT' ||
      vt === 'RECEIPT' ||
      vt === 'ALT_F6_CREDIT_NOTE' ||
      vt === 'CREDIT_NOTE'
    ) {
      signedDrPaise -= totalPaise;
    }
  }

  return Math.max(0, signedDrPaise);
}

/**
 * Computes unfulfilled pending Sales Order exposure for a party in integer paise without
 * creating circular module dependencies with `sales-purchase-orders.ts`.
 */
function computeUnfulfilledSalesOrdersPaise(
  partyLedgerId: string,
  partyLedgerName: string,
  allVouchers: readonly AnkeVoucherRecord[],
  asOfDate: string,
  excludeOrderId?: string
): { totalPaise: number; openOrderCount: number } {
  const targetId = String(partyLedgerId || '').trim();
  const targetNameKey = normalizeKey(partyLedgerName);

  const salesOrders: Record<string, unknown>[] = [];
  for (const vch of allVouchers) {
    const raw = vch as Record<string, unknown>;
    if (excludeOrderId && String(raw.id || '') === excludeOrderId) continue;

    const vt = String(raw.voucherType || raw.type || raw.orderType || '').trim().toUpperCase();
    if (vt !== 'SALES_ORDER') continue;
    if (raw.isCancelled === true || raw.cancelled === true || raw.deleted === true) continue;

    const status = String(raw.status || '').trim().toLowerCase();
    const effStatus = String(raw.effectiveStatus || '').trim().toUpperCase();
    if (
      status === 'cancelled' ||
      status === 'deleted' ||
      effStatus === 'CLOSED' ||
      effStatus === 'PRE_CLOSED' ||
      effStatus === 'FULFILLED' ||
      raw.isPreClosed === true
    ) {
      continue;
    }

    const oDate = normalizeIsoDate(raw.date, asOfDate);
    if (oDate > asOfDate) continue;

    const pid = String(raw.partyLedgerId ?? '').trim();
    const pnameKey = normalizeKey(raw.partyLedgerName);
    const matches =
      (pid !== '' && pid === targetId) ||
      (pid === '' && targetNameKey !== '' && pnameKey === targetNameKey);
    if (!matches) continue;

    salesOrders.push(raw);
  }

  if (salesOrders.length === 0) {
    return { totalPaise: 0, openOrderCount: 0 };
  }

  let totalPendingPaise = 0;
  let openOrderCount = 0;

  for (const order of salesOrders) {
    const orderId = String(order.id || '').trim();
    const orderNoUpper = String(order.voucherNo || '').trim().toUpperCase();

    const fulfilledByLineId = new Map<string, number>();
    const fulfilledByItem = new Map<string, number>();
    const linkedChallanIds = new Set<string>();
    const linkedChallanNos = new Set<string>();

    const matchesOrder = (cand: Record<string, unknown>): boolean => {
      if (orderId && String(cand.sourceOrderId || cand.orderId || '').trim() === orderId) {
        return true;
      }
      if (orderNoUpper) {
        const ref = String(cand.orderChallanRef || cand.sourceOrderNo || '').trim().toUpperCase();
        if (ref && (ref === orderNoUpper || ref.includes(orderNoUpper))) return true;
      }
      return false;
    };

    for (const vch of allVouchers) {
      const raw = vch as Record<string, unknown>;
      if (String(raw.id || '') === orderId) continue;
      if (raw.isCancelled === true || raw.cancelled === true || raw.deleted === true) continue;
      const approval = String(raw.approvalStatus || '').trim().toUpperCase();
      if (approval === 'REJECTED' || approval === 'PENDING_APPROVAL') continue;

      const vt = String(raw.voucherType || raw.type || '').trim().toUpperCase();
      if (
        vt !== 'F8_SALES' &&
        vt !== 'SALES' &&
        vt !== 'DELIVERY_CHALLAN' &&
        vt !== 'DELIVERY_NOTE'
      ) {
        continue;
      }

      // Prevent double-counting Sales invoices already converted from a counted Delivery Challan
      const billedFromChallan =
        Boolean(String(raw.sourceChallanId || '').trim()) ||
        (Array.isArray(raw.sourceChallanIds) && raw.sourceChallanIds.length > 0) ||
        raw.stockAlreadyMovedByChallan === true;
      if ((vt === 'F8_SALES' || vt === 'SALES') && billedFromChallan) continue;

      if (!matchesOrder(raw)) continue;

      if (vt === 'DELIVERY_CHALLAN' || vt === 'DELIVERY_NOTE') {
        if (raw.id) linkedChallanIds.add(String(raw.id));
        const cNo = String(raw.voucherNo || '').trim().toUpperCase();
        if (cNo) linkedChallanNos.add(cNo);
      }

      const vLines = Array.isArray(raw.lines)
        ? (raw.lines as Record<string, unknown>[])
        : Array.isArray(raw.items)
        ? (raw.items as Record<string, unknown>[])
        : [];
      for (const ln of vLines) {
        const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
        if (q <= 0) continue;
        const srcLineId = String(ln.sourceOrderLineId || '').trim();
        if (srcLineId) {
          fulfilledByLineId.set(srcLineId, roundToPaise((fulfilledByLineId.get(srcLineId) ?? 0) + q));
        } else {
          const itemKey = normalizeKey(ln.itemId || ln.itemName);
          if (itemKey) {
            fulfilledByItem.set(itemKey, roundToPaise((fulfilledByItem.get(itemKey) ?? 0) + q));
          }
        }
      }
    }

    // Subtract Rejection In returned against this order/challans
    for (const vch of allVouchers) {
      const raw = vch as Record<string, unknown>;
      if (raw.isCancelled === true || raw.cancelled === true || raw.deleted === true) continue;
      const vt = String(raw.voucherType || raw.type || '').trim().toUpperCase();
      if (vt !== 'REJECTION_IN') continue;
      const origChallanId = String(raw.originalChallanId || raw.sourceChallanId || '').trim();
      const origChallanNo = String(raw.originalChallanNo || '').trim().toUpperCase();
      const linked =
        matchesOrder(raw) ||
        (origChallanId !== '' && linkedChallanIds.has(origChallanId)) ||
        (origChallanNo !== '' && linkedChallanNos.has(origChallanNo));
      if (!linked) continue;

      const vLines = Array.isArray(raw.lines)
        ? (raw.lines as Record<string, unknown>[])
        : Array.isArray(raw.items)
        ? (raw.items as Record<string, unknown>[])
        : [];
      for (const ln of vLines) {
        const q = Math.max(0, roundToPaise(Number(ln.qty ?? ln.quantity ?? 0) || 0));
        if (q <= 0) continue;
        const srcLineId = String(ln.sourceOrderLineId || '').trim();
        if (srcLineId) {
          fulfilledByLineId.set(
            srcLineId,
            Math.max(0, roundToPaise((fulfilledByLineId.get(srcLineId) ?? 0) - q))
          );
        } else {
          const itemKey = normalizeKey(ln.itemId || ln.itemName);
          if (itemKey) {
            fulfilledByItem.set(
              itemKey,
              Math.max(0, roundToPaise((fulfilledByItem.get(itemKey) ?? 0) - q))
            );
          }
        }
      }
    }

    const orderLines = Array.isArray(order.lines)
      ? (order.lines as Record<string, unknown>[])
      : [];

    let orderPendingPaise = 0;
    if (orderLines.length === 0) {
      // Fallback for summary-only order records without line breakdown
      orderPendingPaise = toPaise(
        Math.max(0, Number(order.pendingValue ?? order.totalAmount ?? order.grandTotal ?? 0) || 0)
      );
    } else {
      const orderGrandTotal = Number(order.totalAmount ?? order.grandTotal ?? 0) || 0;
      const orderTaxableTotal = orderLines.reduce((acc, ln) => {
        const qty = Math.max(0, Number(ln.orderedQty ?? ln.qty ?? 0) || 0);
        const rate = Math.max(0, Number(ln.rate ?? 0) || 0);
        const disc = Math.max(0, Math.min(100, Number(ln.discountPct ?? 0) || 0));
        return acc + qty * rate * (1 - disc / 100);
      }, 0);
      const taxMultiplier =
        orderGrandTotal > 0 && orderTaxableTotal > 0 ? orderGrandTotal / orderTaxableTotal : 1;

      for (const ln of orderLines) {
        const lineId = String(ln.id || '').trim();
        const orderedQty = Math.max(0, roundToPaise(Number(ln.orderedQty ?? ln.qty ?? 0) || 0));
        const preClosedQty = Math.max(0, roundToPaise(Number(ln.preClosedQty ?? 0) || 0));

        let fulfilledQty = 0;
        if (lineId && fulfilledByLineId.has(lineId)) {
          fulfilledQty = fulfilledByLineId.get(lineId) ?? 0;
        } else {
          const itemKey = normalizeKey(ln.itemId || ln.itemName);
          const avail = fulfilledByItem.get(itemKey) ?? 0;
          fulfilledQty = Math.min(orderedQty, avail);
          if (avail > 0) {
            fulfilledByItem.set(itemKey, Math.max(0, roundToPaise(avail - fulfilledQty)));
          }
        }

        const pendingQty = Math.max(0, roundToPaise(orderedQty - fulfilledQty - preClosedQty));
        if (pendingQty <= 0) continue;

        const rate = Math.max(0, Number(ln.rate ?? 0) || 0);
        const disc = Math.max(0, Math.min(100, Number(ln.discountPct ?? 0) || 0));
        const pendingTaxable = pendingQty * rate * (1 - disc / 100);

        const explicitLineTotal = Number(ln.lineTotal ?? 0) || 0;
        const pendingGross =
          explicitLineTotal > 0 && orderedQty > 0
            ? (explicitLineTotal * pendingQty) / orderedQty
            : pendingTaxable * taxMultiplier;

        orderPendingPaise += toPaise(Math.max(0, pendingGross));
      }
    }

    if (orderPendingPaise > 0) {
      totalPendingPaise += orderPendingPaise;
      openOrderCount += 1;
    }
  }

  return { totalPaise: totalPendingPaise, openOrderCount };
}

/**
 * Pure synchronous exposure evaluator used by both `evaluatePartyCreditExposure` and unit tests.
 */
export function evaluatePartyCreditExposureFromData(params: {
  companyId: string;
  partyLedger: AnkeLedgerMasterRecord;
  vouchers: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  proposedAmount: number;
  asOfDate?: string;
  excludeOrderId?: string;
  excludeVoucherId?: string;
}): AnkePartyCreditExposureResult {
  const companyId = normalizeCompanyId(params.companyId || 'CMP_10001');
  const asOfDate = normalizeIsoDate(params.asOfDate, getLocalTodayIso());
  const policy = extractPartyCreditPolicy(params.partyLedger);

  const currentReceivablePaise = computePartyReceivableBalancePaise(
    params.partyLedger,
    params.vouchers,
    asOfDate,
    params.excludeVoucherId
  );

  const { totalPaise: unfulfilledOrdersPaise, openOrderCount } =
    computeUnfulfilledSalesOrdersPaise(
      params.partyLedger.id,
      params.partyLedger.name,
      params.vouchers,
      asOfDate,
      params.excludeOrderId
    );

  const proposedPaise = toPaise(Math.max(0, Number(params.proposedAmount) || 0));
  const projectedExposurePaise = currentReceivablePaise + unfulfilledOrdersPaise + proposedPaise;
  const creditLimitPaise = toPaise(policy.creditLimitAmount);

  const excessPaise =
    creditLimitPaise > 0 ? Math.max(0, projectedExposurePaise - creditLimitPaise) : 0;
  const headroomPaise =
    creditLimitPaise > 0 ? Math.max(0, creditLimitPaise - projectedExposurePaise) : 0;

  // Evaluate open overdue Dr receivable bills using bill-by-bill-engine
  const pendingBills = computePartyPendingBillsFromData({
    ledgerId: params.partyLedger.id,
    ledger: params.partyLedger,
    openingBillReferences: params.openingBillReferences ?? [],
    vouchers: params.vouchers,
    asOfIsoDate: asOfDate,
    excludeVoucherId: params.excludeVoucherId,
  });
  const overdueBills = pendingBills.filter((b) => b.side === 'Dr' && b.overdueDays > 0);
  const overdueAmountPaise = overdueBills.reduce((acc, b) => acc + toPaise(b.pendingAmount), 0);
  const maxOverdueDays = overdueBills.reduce((max, b) => Math.max(max, b.overdueDays), 0);

  const limitExceeded =
    policy.creditLimitMode !== 'OFF' &&
    creditLimitPaise > 0 &&
    projectedExposurePaise > creditLimitPaise;
  const overdueBlocked = policy.blockOnOverdueBills && overdueBills.length > 0;

  const reasons: string[] = [];
  if (limitExceeded) {
    reasons.push(
      `Projected exposure ₹${formatInrAmount(fromPaise(projectedExposurePaise))} ` +
        `(Receivable ₹${formatInrAmount(fromPaise(currentReceivablePaise))} + ` +
        `Pending Orders ₹${formatInrAmount(fromPaise(unfulfilledOrdersPaise))} + ` +
        `Current ₹${formatInrAmount(fromPaise(proposedPaise))}) exceeds credit limit ` +
        `₹${formatInrAmount(policy.creditLimitAmount)} by ₹${formatInrAmount(fromPaise(excessPaise))}.`
    );
  }
  if (overdueBlocked) {
    reasons.push(
      `Party has ${overdueBills.length} overdue bill(s) totalling ` +
        `₹${formatInrAmount(fromPaise(overdueAmountPaise))} (max ${maxOverdueDays} days overdue) ` +
        `with Overdue Bill Block active.`
    );
  }

  let decision: AnkeCreditExposureDecision = 'ALLOW';
  if ((policy.creditLimitMode === 'HARD_BLOCK' && limitExceeded) || overdueBlocked) {
    decision = 'HARD_BLOCK';
  } else if (policy.creditLimitMode === 'WARN_ONLY' && limitExceeded) {
    decision = 'WARN';
  }

  const blocked = decision === 'HARD_BLOCK';
  const summaryMessage =
    reasons.length > 0
      ? blocked
        ? `Credit Limit Blocked: ${reasons.join(' ')}`
        : reasons.join(' ')
      : `Credit exposure ₹${formatInrAmount(fromPaise(projectedExposurePaise))} is within policy limits.`;

  return {
    companyId,
    partyLedgerId: params.partyLedger.id,
    partyLedgerName: params.partyLedger.name,
    asOfDate,
    policy,
    currentReceivableBalance: fromPaise(currentReceivablePaise),
    unfulfilledSalesOrdersAmount: fromPaise(unfulfilledOrdersPaise),
    unfulfilledSalesOrderCount: openOrderCount,
    proposedAmount: fromPaise(proposedPaise),
    totalProjectedExposure: fromPaise(projectedExposurePaise),
    remainingCreditHeadroom: fromPaise(headroomPaise),
    excessAmount: fromPaise(excessPaise),
    overdueBillCount: overdueBills.length,
    overdueAmount: fromPaise(overdueAmountPaise),
    maxOverdueDays,
    overdueBills,
    limitExceeded,
    overdueBlocked,
    decision,
    blocked,
    requiresAdminOverride: blocked,
    reasons,
    summaryMessage,
  };
}

/**
 * Evaluates a party's real-time credit limit & overdue bill exposure against encrypted vault partitions.
 */
export async function evaluatePartyCreditExposure(
  companyId: string,
  partyLedgerId: string,
  proposedAmount: number,
  options: EvaluatePartyCreditExposureOptions = {}
): Promise<AnkePartyCreditExposureResult> {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const vault = options.vault ?? ankeVaultEngine;
  const asOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(asOfDate).fyKey;

  let partyLedger: AnkeLedgerMasterRecord | null | undefined = options.partyLedger;
  if (!partyLedger && options.ledgers) {
    partyLedger = options.ledgers.find((l) => l.id === partyLedgerId) ?? null;
  }
  if (!partyLedger) {
    const { ledgers } = await loadAllLedgers(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    partyLedger = ledgers.find((l) => l.id === partyLedgerId) ?? null;
  }

  if (!partyLedger) {
    const cleanProposed = roundToPaise(Math.max(0, Number(proposedAmount) || 0));
    return {
      companyId: safeId,
      partyLedgerId,
      partyLedgerName: partyLedgerId,
      asOfDate,
      policy: extractPartyCreditPolicy(null),
      currentReceivableBalance: 0,
      unfulfilledSalesOrdersAmount: 0,
      unfulfilledSalesOrderCount: 0,
      proposedAmount: cleanProposed,
      totalProjectedExposure: cleanProposed,
      remainingCreditHeadroom: 0,
      excessAmount: 0,
      overdueBillCount: 0,
      overdueAmount: 0,
      maxOverdueDays: 0,
      overdueBills: [],
      limitExceeded: false,
      overdueBlocked: false,
      decision: 'ALLOW',
      blocked: false,
      requiresAdminOverride: false,
      reasons: [],
      summaryMessage: 'Party ledger not found in masters; credit limit check bypassed.',
    };
  }

  let vouchers: readonly AnkeVoucherRecord[];
  let openingBillReferences: readonly Record<string, unknown>[];

  if (options.vouchers) {
    vouchers = options.vouchers;
    openingBillReferences = options.openingBillReferences ?? [];
  } else {
    const partition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    vouchers = Array.isArray(partition?.vouchers)
      ? (partition.vouchers as AnkeVoucherRecord[])
      : [];
    openingBillReferences =
      options.openingBillReferences ??
      (Array.isArray(partition?.billReferences) ? partition.billReferences : []);
  }

  return evaluatePartyCreditExposureFromData({
    companyId: safeId,
    partyLedger,
    vouchers,
    openingBillReferences,
    proposedAmount,
    asOfDate,
    excludeOrderId: options.excludeOrderId,
    excludeVoucherId: options.excludeVoucherId,
  });
}

/**
 * Verifies an Admin/Owner credit limit override request and writes an immutable tamper-proof
 * audit entry into `Anke_Cloud_OS_Vault/CMP_XXXXX/edit_log.anke`.
 */
export async function verifyAndLogCreditLimitOverride(
  companyId: string,
  params: {
    override: AnkeCreditLimitOverrideRequest;
    exposure: AnkePartyCreditExposureResult;
    documentType: 'F8_SALES' | 'SALES_ORDER';
    documentRef: string;
  },
  options: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
  } = {}
): Promise<AnkeCreditLimitOverrideAuditResult> {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const rawRole = String(params.override?.role ?? '').trim();
  const isAdminOrOwner =
    rawRole === 'Owner' || rawRole.toLowerCase() === 'admin' || rawRole.toLowerCase() === 'owner';

  if (!isAdminOrOwner) {
    return {
      approved: false,
      error: 'Credit limit Hard Block override requires Admin or Owner authorization.',
    };
  }

  const reason = String(params.override?.reason ?? '').trim();
  if (reason.length < 3) {
    return {
      approved: false,
      error: 'Enter a valid justification reason (at least 3 characters) to record credit override.',
    };
  }

  const approverName = String(params.override?.approvedBy ?? '').trim() || 'Owner';
  const entry = await appendTamperProofEditLog(
    safeId,
    {
      userName: approverName,
      role: 'Owner',
      entityType: 'CREDIT_LIMIT_OVERRIDE',
      entityId: `${params.documentType}:${params.exposure.partyLedgerId}:${params.documentRef || 'DRAFT'}`,
      action: 'APPROVE',
      beforeSnapshot: {
        partyLedgerId: params.exposure.partyLedgerId,
        partyLedgerName: params.exposure.partyLedgerName,
        creditLimitAmount: params.exposure.policy.creditLimitAmount,
        creditLimitMode: params.exposure.policy.creditLimitMode,
        blockOnOverdueBills: params.exposure.policy.blockOnOverdueBills,
        currentReceivableBalance: params.exposure.currentReceivableBalance,
        unfulfilledSalesOrdersAmount: params.exposure.unfulfilledSalesOrdersAmount,
        overdueBillCount: params.exposure.overdueBillCount,
        overdueAmount: params.exposure.overdueAmount,
      },
      afterSnapshot: {
        documentType: params.documentType,
        documentRef: params.documentRef,
        proposedAmount: params.exposure.proposedAmount,
        totalProjectedExposure: params.exposure.totalProjectedExposure,
        excessAmount: params.exposure.excessAmount,
        approvedBy: approverName,
        approvedRole: rawRole,
        reason,
      },
      summary: `Admin credit limit override approved for ${params.exposure.partyLedgerName} (${params.documentType} ${params.documentRef || 'Draft'}): ${reason}`,
      note: reason,
      timestamp: params.override.overrideAtIso,
    },
    {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return {
    approved: true,
    auditEntryId: entry.id,
    entryHash: entry.entryHash,
  };
}

/**
 * Updates party credit limit & overdue interest settings directly inside encrypted `masters.anke`
 * and logs the change into `edit_log.anke`.
 */
export async function updatePartyCreditAndInterestPolicy(
  companyId: string,
  ledgerId: string,
  input: UpdatePartyCreditPolicyInput,
  options: UpdatePartyCreditPolicyOptions = {}
): Promise<UpdatePartyCreditPolicyResult> {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const loaded = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const idx = loaded.ledgers.findIndex((l) => l.id === ledgerId);
  if (idx < 0) {
    return { updated: false, error: `Party ledger "${ledgerId}" not found in masters.` };
  }

  const before = loaded.ledgers[idx];
  const nextCreditLimit =
    input.creditLimitAmount !== undefined
      ? roundToPaise(Math.max(0, Number(input.creditLimitAmount) || 0))
      : before.creditLimitAmount ?? 0;
  const nextMode: AnkeCreditLimitMode =
    input.creditLimitMode === 'OFF' ||
    input.creditLimitMode === 'WARN_ONLY' ||
    input.creditLimitMode === 'HARD_BLOCK'
      ? input.creditLimitMode
      : before.creditLimitMode ?? (nextCreditLimit > 0 ? 'WARN_ONLY' : 'OFF');
  const nextRate =
    input.interestRatePercent !== undefined
      ? roundToPaise(Math.max(0, Math.min(100, Number(input.interestRatePercent) || 0)))
      : before.interestRatePercent ?? 0;
  const nextBasis: AnkeInterestCalculationBasis =
    input.interestCalculationBasis === 'COMPOUND_MONTHLY' ||
    input.interestCalculationBasis === 'SIMPLE'
      ? input.interestCalculationBasis
      : before.interestCalculationBasis ?? 'SIMPLE';
  const nextGrace =
    input.interestGraceDays !== undefined
      ? Math.max(0, Math.round(Number(input.interestGraceDays) || 0))
      : before.interestGraceDays ?? 0;
  const nextCreditPeriod =
    input.creditPeriodDays !== undefined
      ? Math.max(0, Math.round(Number(input.creditPeriodDays) || 0))
      : before.creditPeriodDays ?? 0;

  const nowIso = new Date().toISOString();
  const updatedLedger = normalizeLedgerMasterRecord(
    {
      ...before,
      creditLimitAmount: nextCreditLimit,
      creditLimitMode: nextMode,
      creditLimitAction: nextMode === 'HARD_BLOCK' ? 'Block' : 'Warn',
      blockOnOverdueBills:
        input.blockOnOverdueBills !== undefined
          ? Boolean(input.blockOnOverdueBills)
          : Boolean(before.blockOnOverdueBills),
      interestRatePercent: nextRate,
      interestCalculationBasis: nextBasis,
      interestGraceDays: nextGrace,
      creditPeriodDays: nextCreditPeriod,
      updatedAt: nowIso,
    },
    loaded.groups
  );
  if (!updatedLedger) {
    return { updated: false, error: 'Failed to normalize updated ledger credit policy.' };
  }

  const nextLedgers = [...loaded.ledgers];
  nextLedgers[idx] = updatedLedger;

  const existingMasters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const nextMasters: AnkeMastersFile = {
    schemaVersion: existingMasters?.schemaVersion ?? ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    updatedAt: nowIso,
    groups: existingMasters?.groups ?? loaded.groups,
    ledgers: nextLedgers,
    costCenters: existingMasters?.costCenters ?? [],
    taxSlabs: existingMasters?.taxSlabs ?? [],
    priceLists: existingMasters?.priceLists ?? [],
    udfDefinitions: existingMasters?.udfDefinitions ?? [],
  };

  await vault.saveVaultPartition(safeId, 'masters', nextMasters, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: 'LEDGER_CREDIT_POLICY',
      entityId: updatedLedger.id,
      action: 'ALTER',
      beforeSnapshot: extractPartyCreditPolicy(before) as unknown as Record<string, unknown>,
      afterSnapshot: extractPartyCreditPolicy(updatedLedger) as unknown as Record<string, unknown>,
      summary: `Updated credit & interest policy for ${updatedLedger.name}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { updated: true, ledger: updatedLedger };
}

// ============================================================================
// 4. Automated Late-Payment Interest Engine & 1-Click Debit Note Posting
// ============================================================================

/**
 * Calculates exact overdue interest on a single bill to strict `0.01` paise precision.
 * Supports `SIMPLE` (principal * rate * chargeableDays / 365) and `COMPOUND_MONTHLY`
 * (monthly compounding over `chargeableDays / 30` months).
 */
export function calculateBillAccruedInterest(params: CalculateBillAccruedInterestParams): number {
  const principalPaise = toPaise(Math.max(0, Number(params.pendingAmount) || 0));
  const annualRate = Math.max(0, Number(params.annualRatePercent) || 0);
  const overdueDays = Math.max(0, Math.floor(Number(params.overdueDays) || 0));
  const graceDays = Math.max(0, Math.floor(Number(params.graceDays ?? 0) || 0));
  const chargeableDays = Math.max(0, overdueDays - graceDays);
  const daysInYear = Math.max(1, Math.floor(Number(params.daysInYear ?? 365) || 365));

  if (principalPaise <= 0 || annualRate <= 0 || chargeableDays <= 0) {
    return 0;
  }

  const principal = fromPaise(principalPaise);
  if (params.basis === 'COMPOUND_MONTHLY') {
    const monthlyRate = annualRate / 100 / 12;
    const months = chargeableDays / 30;
    const accrued = principal * (Math.pow(1 + monthlyRate, months) - 1);
    return roundToPaise(Math.max(0, accrued));
  }

  // Exact simple interest using integer-paise scaling to minimize floating-point drift
  const simpleInterest = (principalPaise * annualRate * chargeableDays) / (100 * daysInYear * 100);
  return roundToPaise(Math.max(0, simpleInterest));
}

/**
 * Computes the full Overdue Interest Register and Party Summaries across open receivable bills.
 */
export function computeOverdueInterestRegister(
  params: ComputeOverdueInterestRegisterParams
): AnkeOverdueInterestRegister {
  const asOfDate = normalizeIsoDate(params.asOfDate, getLocalTodayIso());
  const fyKey = params.fyKey
    ? normalizeFyKey(params.fyKey)
    : resolveIndianFyFromIsoDate(asOfDate).fyKey;
  const searchKey = normalizeKey(params.searchQuery);
  const fallbackRate = Math.max(0, Number(params.defaultInterestRatePercent ?? 0) || 0);

  const debtorLedgers = params.ledgers
    .filter((l) => isReceivableDebtorLedger(l))
    .sort((a, b) => a.name.localeCompare(b.name));

  const allPartySummaries: AnkePartyInterestSummary[] = [];
  const filteredRows: AnkeOverdueInterestBillRow[] = [];

  let totalOpenReceivablesPaise = 0;
  let totalOverduePrincipalPaise = 0;
  let totalAccruedInterestPaise = 0;
  let openBillCount = 0;
  let overdueBillCount = 0;
  let partiesWithOverdueCount = 0;
  let hardBlockPartiesCount = 0;

  for (const ledger of debtorLedgers) {
    if (params.partyLedgerId && ledger.id !== params.partyLedgerId) continue;

    const policy = extractPartyCreditPolicy(ledger);
    if (policy.creditLimitMode === 'HARD_BLOCK' || policy.blockOnOverdueBills) {
      hardBlockPartiesCount += 1;
    }

    const pendingBills = computePartyPendingBillsFromData({
      ledgerId: ledger.id,
      ledger,
      openingBillReferences: params.openingBillReferences ?? [],
      vouchers: params.vouchers,
      asOfIsoDate: asOfDate,
    }).filter((b) => b.side === 'Dr' && b.pendingAmount > 0);

    const effectiveRate =
      policy.interestRatePercent > 0 ? policy.interestRatePercent : fallbackRate;

    const partyBillRows: AnkeOverdueInterestBillRow[] = [];
    let partyPendingPaise = 0;
    let partyOverduePaise = 0;
    let partyInterestPaise = 0;
    let partyOverdueCount = 0;
    let partyMaxOverdueDays = 0;

    for (const bill of pendingBills) {
      const overdueDays = Math.max(0, Math.floor(bill.overdueDays || 0));
      const chargeableDays = Math.max(0, overdueDays - policy.interestGraceDays);
      const accruedInterest = calculateBillAccruedInterest({
        pendingAmount: bill.pendingAmount,
        overdueDays,
        graceDays: policy.interestGraceDays,
        annualRatePercent: effectiveRate,
        basis: policy.interestCalculationBasis,
      });

      const pendingPaise = toPaise(bill.pendingAmount);
      const interestPaise = toPaise(accruedInterest);
      const totalWithInterestPaise = pendingPaise + interestPaise;

      const billRec = bill as unknown as Record<string, unknown>;
      const row: AnkeOverdueInterestBillRow = {
        rowKey: `${ledger.id}::${bill.refName}`,
        partyLedgerId: ledger.id,
        partyLedgerName: ledger.name,
        partyGstin: ledger.gstin ?? '',
        partyEmail: ledger.email ?? '',
        partyMobile: ledger.mobile ?? '',
        refName: bill.refName,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        originalAmount: bill.originalAmount,
        settledAmount: bill.settledAmount,
        pendingAmount: bill.pendingAmount,
        overdueDays,
        graceDays: policy.interestGraceDays,
        chargeableDays,
        annualRatePercent: effectiveRate,
        calculationBasis: policy.interestCalculationBasis,
        accruedInterest,
        totalWithInterest: fromPaise(totalWithInterestPaise),
        sourceVoucherId: bill.sourceVoucherId,
        sourceVoucherNo:
          typeof billRec.sourceVoucherNo === 'string' ? billRec.sourceVoucherNo : undefined,
        sourceVoucherType:
          typeof billRec.sourceVoucherType === 'string' ? billRec.sourceVoucherType : undefined,
        isOverdue: overdueDays > 0,
        carriedForward: Boolean(bill.carriedForward),
      };

      partyBillRows.push(row);
      partyPendingPaise += pendingPaise;
      partyInterestPaise += interestPaise;
      if (overdueDays > 0) {
        partyOverduePaise += pendingPaise;
        partyOverdueCount += 1;
        if (overdueDays > partyMaxOverdueDays) partyMaxOverdueDays = overdueDays;
      }
    }

    if (partyBillRows.length === 0) continue;

    // Apply search filter across party name, GSTIN, or bill ref
    const matchesSearch =
      !searchKey ||
      normalizeKey(ledger.name).includes(searchKey) ||
      normalizeKey(ledger.gstin).includes(searchKey) ||
      partyBillRows.some((r) => normalizeKey(r.refName).includes(searchKey));
    if (!matchesSearch) continue;

    const visiblePartyBills = partyBillRows.filter((r) => {
      if (params.overdueOnly && !r.isOverdue) return false;
      if (
        searchKey &&
        !normalizeKey(ledger.name).includes(searchKey) &&
        !normalizeKey(ledger.gstin).includes(searchKey)
      ) {
        return normalizeKey(r.refName).includes(searchKey);
      }
      return true;
    });

    if (visiblePartyBills.length === 0 && params.overdueOnly) continue;

    const summary: AnkePartyInterestSummary = {
      partyLedgerId: ledger.id,
      partyLedgerName: ledger.name,
      partyGstin: ledger.gstin ?? '',
      partyAddress: ledger.address ?? '',
      partyStateName: ledger.stateName ?? '',
      partyEmail: ledger.email ?? '',
      partyMobile: ledger.mobile ?? '',
      policy: {
        ...policy,
        interestRatePercent: effectiveRate,
      },
      openBillCount: partyBillRows.length,
      overdueBillCount: partyOverdueCount,
      totalPendingPrincipal: fromPaise(partyPendingPaise),
      totalOverduePrincipal: fromPaise(partyOverduePaise),
      totalAccruedInterest: fromPaise(partyInterestPaise),
      totalPayableWithInterest: fromPaise(partyPendingPaise + partyInterestPaise),
      maxOverdueDays: partyMaxOverdueDays,
      bills: partyBillRows.sort((a, b) => b.overdueDays - a.overdueDays || a.dueDate.localeCompare(b.dueDate)),
    };

    allPartySummaries.push(summary);
    filteredRows.push(...visiblePartyBills);

    totalOpenReceivablesPaise += partyPendingPaise;
    totalOverduePrincipalPaise += partyOverduePaise;
    totalAccruedInterestPaise += partyInterestPaise;
    openBillCount += partyBillRows.length;
    overdueBillCount += partyOverdueCount;
    if (partyOverdueCount > 0) partiesWithOverdueCount += 1;
  }

  filteredRows.sort(
    (a, b) =>
      b.accruedInterest - a.accruedInterest ||
      b.overdueDays - a.overdueDays ||
      a.partyLedgerName.localeCompare(b.partyLedgerName)
  );

  return {
    asOfDate,
    fyKey,
    rows: filteredRows,
    partySummaries: allPartySummaries,
    kpis: {
      totalOpenReceivables: fromPaise(totalOpenReceivablesPaise),
      totalOverduePrincipal: fromPaise(totalOverduePrincipalPaise),
      totalAccruedInterest: fromPaise(totalAccruedInterestPaise),
      totalPayableWithInterest: fromPaise(totalOpenReceivablesPaise + totalAccruedInterestPaise),
      openBillCount,
      overdueBillCount,
      partiesWithOverdueCount,
      hardBlockPartiesCount,
    },
  };
}

/**
 * Posts a strictly balanced (`Total Dr === Total Cr`) 1-Click `Debit Note` voucher for
 * accrued late-payment interest into `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke`.
 * Enforces `validateVoucherDateLock` before persistence and logs into `edit_log.anke`.
 */
export async function postAccruedInterestDebitNote(
  companyId: string,
  params: PostAccruedInterestDebitNoteParams,
  options: PostAccruedInterestDebitNoteOptions = {}
): Promise<PostAccruedInterestDebitNoteResult> {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const vault = options.vault ?? ankeVaultEngine;
  const role: AnkeUserRole = options.role ?? getActiveCompanyRole(safeId);
  const userName = options.userName || `${role} User`;

  const voucherDate = normalizeIsoDate(params.voucherDate, '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(voucherDate)) {
    return { posted: false, error: 'Enter a valid Debit Note date (YYYY-MM-DD).' };
  }

  // 1. Enforce GST / ITR Filing Lock Date & Back-Date Guard (Rule 32)
  const securityConfig =
    options.securityConfig ??
    (await loadCompanySecurityConfig(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }));
  const lockResult = validateVoucherDateLock(safeId, voucherDate, role, {
    securityConfig,
    operation: 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    showToastOnBlock: !options.silentToast,
  });
  if (!lockResult.allowed) {
    return {
      posted: false,
      lockBlocked: true,
      requiresOwnerPinOverride: lockResult.requiresOwnerPinOverride,
      error: lockResult.message,
    };
  }

  // 2. Compute exact interest amount to strict 0.01 paise
  const billRows = Array.isArray(params.billRows) ? params.billRows : [];
  const computedInterestPaise =
    params.interestAmount !== undefined
      ? toPaise(Math.max(0, Number(params.interestAmount) || 0))
      : billRows.reduce((acc, r) => acc + toPaise(r.accruedInterest), 0);

  if (computedInterestPaise <= 0) {
    return {
      posted: false,
      error: 'Accrued interest amount must be greater than ₹0.00 to post a Debit Note.',
    };
  }
  const interestAmount = fromPaise(computedInterestPaise);

  // 3. Resolve Party Ledger & Interest Income Ledger in masters.anke
  await initializeDefaultChartOfAccounts(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });
  const { ledgers, groups } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const partyLedger = ledgers.find((l) => l.id === params.partyLedgerId);
  if (!partyLedger) {
    return { posted: false, error: 'Selected party ledger was not found in masters.' };
  }

  let interestIncomeLedger = params.interestIncomeLedgerId
    ? ledgers.find((l) => l.id === params.interestIncomeLedgerId)
    : ledgers.find(
        (l) =>
          normalizeKey(l.name) === 'interest on overdue bills' ||
          normalizeKey(l.name) === 'interest received'
      );

  const nowIso = new Date().toISOString();
  if (!interestIncomeLedger) {
    const indirectIncomeGroup =
      groups.find((g) => g.id === 'GRP_INDIRECT_INCOMES') ??
      groups.find((g) => normalizeKey(g.name) === 'indirect incomes');
    const createdIncomeLedger = normalizeLedgerMasterRecord(
      {
        id: 'LED_INTEREST_OVERDUE_INCOME',
        name: 'Interest on Overdue Bills',
        groupId: indirectIncomeGroup?.id ?? 'GRP_INDIRECT_INCOMES',
        group: indirectIncomeGroup?.name ?? 'Indirect Incomes',
        parent: indirectIncomeGroup?.name ?? 'Indirect Incomes',
        openingBalance: 0,
        openingType: 'Cr',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      groups
    );
    if (!createdIncomeLedger) {
      return { posted: false, error: 'Unable to initialize Interest on Overdue Bills ledger.' };
    }
    interestIncomeLedger = createdIncomeLedger;

    const existingMasters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const nextMasters: AnkeMastersFile = {
      schemaVersion: existingMasters?.schemaVersion ?? ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      updatedAt: nowIso,
      groups: existingMasters?.groups ?? groups,
      ledgers: [...ledgers, interestIncomeLedger],
      costCenters: existingMasters?.costCenters ?? [],
      taxSlabs: existingMasters?.taxSlabs ?? [],
      priceLists: existingMasters?.priceLists ?? [],
      udfDefinitions: existingMasters?.udfDefinitions ?? [],
    };
    await vault.saveVaultPartition(safeId, 'masters', nextMasters, {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
  }

  const resolvedIncomeLedger = interestIncomeLedger;

  // 4. Persist strictly balanced Debit Note voucher into vouchers_YYYY_YY.anke
  const fyKey = resolveIndianFyFromIsoDate(voucherDate).fyKey;
  const existingPartition = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const existingVouchers: AnkeVoucherRecord[] = Array.isArray(existingPartition?.vouchers)
    ? [...(existingPartition.vouchers as AnkeVoucherRecord[])]
    : [];

  const existingIntDnCount = existingVouchers.filter((v) => {
    const raw = v as Record<string, unknown>;
    return String(raw.voucherNo || '').startsWith('INT-DN/');
  }).length;

  const voucherNo =
    String(params.voucherNo || '').trim() ||
    `INT-DN/${fyKey.replace('_', '-')}/${String(existingIntDnCount + 1).padStart(4, '0')}`;
  const voucherId = `VCH_INT_DN_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  const refList = billRows.map((b) => b.refName).filter(Boolean);
  const narration =
    String(params.narration || '').trim() ||
    (refList.length > 0
      ? `Late-payment interest Debit Note charged on overdue bill(s): ${refList.join(', ')} as of ${formatIsoToDisplayDmy(voucherDate)}.`
      : `Late-payment interest Debit Note charged to ${partyLedger.name} as of ${formatIsoToDisplayDmy(voucherDate)}.`);

  // Guarantee exact double-entry equality (Total Dr === Total Cr)
  const totalDr = interestAmount;
  const totalCr = interestAmount;

  const debitNoteVoucher: AnkeVoucherRecord = {
    id: voucherId,
    voucherNo,
    voucherType: 'ALT_F5_DEBIT_NOTE',
    type: 'DEBIT_NOTE',
    date: voucherDate,
    fyKey,
    partyLedgerId: partyLedger.id,
    partyLedgerName: partyLedger.name,
    status: 'active',
    voucherStatusTag: 'REGULAR',
    approvalStatus: 'APPROVED',
    affectsAccounts: true,
    affectsStock: false,
    isInterestDebitNote: true,
    totalDr,
    totalCr,
    totalAmount: interestAmount,
    narration,
    submittedBy: userName,
    submittedRole: role,
    submittedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
    interestReferenceBills: billRows.map((b) => ({
      refName: b.refName,
      billDate: b.billDate,
      dueDate: b.dueDate,
      pendingAmount: b.pendingAmount,
      overdueDays: b.overdueDays,
      chargeableDays: b.chargeableDays,
      annualRatePercent: b.annualRatePercent,
      calculationBasis: b.calculationBasis,
      accruedInterest: b.accruedInterest,
    })),
    entries: [
      {
        ledgerId: partyLedger.id,
        ledgerName: partyLedger.name,
        side: 'Dr' as AnkeEntrySide,
        type: 'Dr' as AnkeEntrySide,
        amount: totalDr,
        billAllocations: [
          {
            refType: 'New Ref',
            refName: voucherNo,
            amount: totalDr,
            dueDate: voucherDate,
          },
        ],
      },
      {
        ledgerId: resolvedIncomeLedger.id,
        ledgerName: resolvedIncomeLedger.name,
        side: 'Cr' as AnkeEntrySide,
        type: 'Cr' as AnkeEntrySide,
        amount: totalCr,
      },
    ],
  };

  const nextPartition: AnkeVouchersFile = {
    schemaVersion: existingPartition?.schemaVersion ?? ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    fyKey,
    updatedAt: nowIso,
    vouchers: [...existingVouchers, debitNoteVoucher],
    billReferences: existingPartition?.billReferences ?? [],
    chequeRegister: existingPartition?.chequeRegister ?? [],
  };

  await vault.saveVaultPartition(safeId, 'vouchers', nextPartition, {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: 'INTEREST_DEBIT_NOTE',
      entityId: voucherId,
      action: 'CREATE',
      beforeSnapshot: null,
      afterSnapshot: {
        voucherId,
        voucherNo,
        voucherDate,
        partyLedgerId: partyLedger.id,
        partyLedgerName: partyLedger.name,
        interestIncomeLedgerId: resolvedIncomeLedger.id,
        totalDr,
        totalCr,
        billRefs: refList,
      },
      summary: `Posted Interest Debit Note ${voucherNo} for ${partyLedger.name} (₹${formatInrAmount(interestAmount)})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  if (!options.silentToast) {
    showToast(
      `Interest Debit Note ${voucherNo} posted for ₹${formatInrAmount(interestAmount)}.`,
      'success',
      2000
    );
  }

  return {
    posted: true,
    voucher: debitNoteVoucher,
    interestIncomeLedgerId: resolvedIncomeLedger.id,
    interestAmount,
  };
}

// ============================================================================
// 5. Formal A4 Payment Reminder & Balance Confirmation Statement + CSV Export
// ============================================================================

export function buildInterestRegisterCsv(register: AnkeOverdueInterestRegister): string {
  const headers = [
    'Party Name',
    'Party GSTIN',
    'Bill Ref No',
    'Bill Date',
    'Due Date',
    'Opening Amount (INR)',
    'Pending Principal (INR)',
    'Overdue Days',
    'Grace Days',
    'Chargeable Days',
    'Interest Rate (% p.a.)',
    'Interest Basis',
    'Accrued Interest (INR)',
    'Total Payable (INR)',
  ];

  const lines: string[] = [headers.map(sanitizeCreditReportCsvCell).join(',')];

  for (const row of register.rows) {
    lines.push(
      [
        row.partyLedgerName,
        row.partyGstin || '-',
        row.refName,
        formatIsoToDisplayDmy(row.billDate),
        formatIsoToDisplayDmy(row.dueDate),
        row.originalAmount.toFixed(2),
        row.pendingAmount.toFixed(2),
        String(row.overdueDays),
        String(row.graceDays),
        String(row.chargeableDays),
        row.annualRatePercent.toFixed(2),
        row.calculationBasis,
        row.accruedInterest.toFixed(2),
        row.totalWithInterest.toFixed(2),
      ]
        .map(sanitizeCreditReportCsvCell)
        .join(',')
    );
  }

  lines.push(
    [
      'GRAND TOTAL',
      '',
      `${register.rows.length} Bill(s)`,
      '',
      '',
      '',
      register.kpis.totalOpenReceivables.toFixed(2),
      '',
      '',
      '',
      '',
      '',
      register.kpis.totalAccruedInterest.toFixed(2),
      register.kpis.totalPayableWithInterest.toFixed(2),
    ]
      .map(sanitizeCreditReportCsvCell)
      .join(',')
  );

  return lines.join('\r\n');
}

export function buildPartyStatementCsv(
  party: AnkePartyInterestSummary,
  statementKind: AnkePartyStatementKind,
  asOfDate: string
): string {
  const headers = [
    'Statement Type',
    'As Of Date',
    'Party Name',
    'Party GSTIN',
    'Bill Date',
    'Bill Ref No',
    'Due Date',
    'Opening Amount (INR)',
    'Pending Amount (INR)',
    'Overdue Days',
    'Accrued Interest (INR)',
    'Total Due (INR)',
  ];

  const label =
    statementKind === 'BALANCE_CONFIRMATION'
      ? 'Year-End Account Confirmation'
      : 'Payment Reminder Letter';

  const lines: string[] = [headers.map(sanitizeCreditReportCsvCell).join(',')];

  for (const bill of party.bills) {
    lines.push(
      [
        label,
        formatIsoToDisplayDmy(asOfDate),
        party.partyLedgerName,
        party.partyGstin || '-',
        formatIsoToDisplayDmy(bill.billDate),
        bill.refName,
        formatIsoToDisplayDmy(bill.dueDate),
        bill.originalAmount.toFixed(2),
        bill.pendingAmount.toFixed(2),
        String(bill.overdueDays),
        bill.accruedInterest.toFixed(2),
        bill.totalWithInterest.toFixed(2),
      ]
        .map(sanitizeCreditReportCsvCell)
        .join(',')
    );
  }

  lines.push(
    [
      'TOTAL',
      formatIsoToDisplayDmy(asOfDate),
      party.partyLedgerName,
      '',
      '',
      `${party.bills.length} Bill(s)`,
      '',
      '',
      party.totalPendingPrincipal.toFixed(2),
      String(party.maxOverdueDays),
      party.totalAccruedInterest.toFixed(2),
      party.totalPayableWithInterest.toFixed(2),
    ]
      .map(sanitizeCreditReportCsvCell)
      .join(',')
  );

  return lines.join('\r\n');
}

export function buildPartyStatementHtml(params: {
  companyHeader: AnkeCompanyStatementHeader;
  partySummary: AnkePartyInterestSummary;
  statementKind: AnkePartyStatementKind;
  asOfDate: string;
  fyKey: string;
}): string {
  const { companyHeader, partySummary, statementKind, asOfDate, fyKey } = params;
  const isConfirmation = statementKind === 'BALANCE_CONFIRMATION';
  const title = isConfirmation
    ? 'YEAR-END ACCOUNT CONFIRMATION STATEMENT'
    : 'FORMAL PAYMENT REMINDER & OUTSTANDING STATEMENT';
  const displayAsOf = formatIsoToDisplayDmy(asOfDate);
  const fyLabel = `FY ${fyKey.replace('_', '-')}`;

  const bankBlock =
    companyHeader.bankAccountNo || companyHeader.bankName || companyHeader.bankIfsc
      ? `
      <div class="anke-clir-a4-bank">
        <div class="anke-clir-a4-section-label">REMITTANCE / BANK DETAILS</div>
        <div class="anke-clir-a4-bank-grid">
          <div><span>Bank Name</span><strong>${escapeAnkeHtml(companyHeader.bankName || 'Primary Business Bank')}</strong></div>
          <div><span>Account Holder</span><strong>${escapeAnkeHtml(companyHeader.bankAccountHolder || companyHeader.companyName)}</strong></div>
          <div><span>Account No.</span><strong class="anke-mono">${escapeAnkeHtml(companyHeader.bankAccountNo || '—')}</strong></div>
          <div><span>IFSC / Branch</span><strong class="anke-mono">${escapeAnkeHtml([companyHeader.bankIfsc, companyHeader.bankBranch].filter(Boolean).join(' · ') || '—')}</strong></div>
        </div>
      </div>`
      : `
      <div class="anke-clir-a4-bank">
        <div class="anke-clir-a4-section-label">REMITTANCE / BANK DETAILS</div>
        <div class="anke-clir-a4-muted">Configure a Bank Account ledger in Masters to print NEFT/RTGS account details automatically.</div>
      </div>`;

  const billRowsHtml =
    partySummary.bills.length > 0
      ? partySummary.bills
          .map(
            (b, idx) => `
          <tr class="${b.isOverdue ? 'is-overdue' : ''}">
            <td class="anke-mono">${idx + 1}</td>
            <td class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(b.billDate))}</td>
            <td class="anke-mono"><strong>${escapeAnkeHtml(b.refName)}</strong></td>
            <td class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(b.dueDate))}</td>
            <td class="anke-num">${escapeAnkeHtml(formatInrAmount(b.originalAmount))}</td>
            <td class="anke-num"><strong>${escapeAnkeHtml(formatInrAmount(b.pendingAmount))}</strong></td>
            <td class="anke-num ${b.isOverdue ? 'anke-clir-maroon' : ''}">${
              b.overdueDays > 0 ? `${b.overdueDays} d` : 'Within Terms'
            }</td>
            <td class="anke-num ${b.accruedInterest > 0 ? 'anke-clir-maroon' : ''}">${escapeAnkeHtml(
              formatInrAmount(b.accruedInterest)
            )}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="8" class="anke-clir-a4-empty">No open pending bills as of ${escapeAnkeHtml(displayAsOf)}.</td></tr>`;

  const openingParagraph = isConfirmation
    ? `As part of our statutory year-end books reconciliation for <strong>${escapeAnkeHtml(
        fyLabel
      )}</strong>, our ledger reflects a receivable balance of <strong>₹${escapeAnkeHtml(
        formatInrAmount(partySummary.totalPendingPrincipal)
      )} Dr</strong> (plus accrued overdue interest of <strong>₹${escapeAnkeHtml(
        formatInrAmount(partySummary.totalAccruedInterest)
      )}</strong>, where applicable) as on <strong>${escapeAnkeHtml(
        displayAsOf
      )}</strong>. Kindly verify the bill-wise schedule below and return a signed confirmation copy at your earliest convenience.`
    : `We draw your kind attention to the pending invoices itemized below standing overdue in your account as on <strong>${escapeAnkeHtml(
        displayAsOf
      )}</strong>. Total pending principal is <strong>₹${escapeAnkeHtml(
        formatInrAmount(partySummary.totalPendingPrincipal)
      )}</strong>, of which <strong>₹${escapeAnkeHtml(
        formatInrAmount(partySummary.totalOverduePrincipal)
      )}</strong> is past due with estimated accrued late-payment interest of <strong>₹${escapeAnkeHtml(
        formatInrAmount(partySummary.totalAccruedInterest)
      )}</strong>. Please arrange remittance promptly and share UTR details for immediate reconciliation.`;

  const signOffHtml = isConfirmation
    ? `
      <div class="anke-clir-a4-confirm-box">
        <div class="anke-clir-a4-section-label">PARTY CONFIRMATION &amp; AUDIT SIGN-OFF</div>
        <p class="anke-clir-a4-confirm-copy">
          We hereby confirm that the closing balance of <strong>₹${escapeAnkeHtml(
            formatInrAmount(partySummary.totalPendingPrincipal)
          )}</strong> as on <strong>${escapeAnkeHtml(
            displayAsOf
          )}</strong> agrees with our books of account (subject to remarks, if any, attached).
        </p>
        <div class="anke-clir-a4-sign-grid">
          <div class="anke-clir-a4-sign-col">
            <div class="anke-clir-a4-sign-line"></div>
            <div><strong>For ${escapeAnkeHtml(companyHeader.companyName)}</strong></div>
            <div class="anke-clir-a4-muted">Authorized Signatory · Accounts Department</div>
          </div>
          <div class="anke-clir-a4-sign-col">
            <div class="anke-clir-a4-sign-line"></div>
            <div><strong>Confirmed by ${escapeAnkeHtml(partySummary.partyLedgerName)}</strong></div>
            <div class="anke-clir-a4-muted">Signature, Name, Date &amp; Company Stamp</div>
          </div>
        </div>
      </div>`
    : `
      <div class="anke-clir-a4-sign-grid anke-clir-a4-sign-single">
        <div class="anke-clir-a4-sign-col">
          <div class="anke-clir-a4-muted">If payment has already been dispatched, kindly ignore this reminder and share your remittance advice.</div>
        </div>
        <div class="anke-clir-a4-sign-col">
          <div class="anke-clir-a4-sign-line"></div>
          <div><strong>For ${escapeAnkeHtml(companyHeader.companyName)}</strong></div>
          <div class="anke-clir-a4-muted">Accounts Receivable Desk</div>
        </div>
      </div>`;

  return `
    <article class="anke-clir-a4-sheet" data-statement-kind="${escapeAnkeHtml(statementKind)}">
      <header class="anke-clir-a4-header">
        <div>
          <div class="anke-clir-a4-kicker">${escapeAnkeHtml(title)}</div>
          <h2 class="anke-clir-a4-company">${escapeAnkeHtml(companyHeader.companyName)}</h2>
          <div class="anke-clir-a4-meta">
            ${companyHeader.address ? `<div>${escapeAnkeHtml(companyHeader.address)}</div>` : ''}
            <div>
              ${companyHeader.gstin ? `<span><strong>GSTIN:</strong> <span class="anke-mono">${escapeAnkeHtml(companyHeader.gstin)}</span></span>` : ''}
              ${companyHeader.stateName ? `<span> · ${escapeAnkeHtml(companyHeader.stateName)}</span>` : ''}
              ${companyHeader.phone ? `<span> · ${escapeAnkeHtml(companyHeader.phone)}</span>` : ''}
              ${companyHeader.email ? `<span> · ${escapeAnkeHtml(companyHeader.email)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="anke-clir-a4-datebox">
          <div><span>Statement Date</span><strong class="anke-mono">${escapeAnkeHtml(displayAsOf)}</strong></div>
          <div><span>Financial Year</span><strong class="anke-mono">${escapeAnkeHtml(fyLabel)}</strong></div>
          <div><span>Credit Terms</span><strong>${partySummary.policy.creditPeriodDays} Days</strong></div>
        </div>
      </header>

      <section class="anke-clir-a4-party">
        <div>
          <div class="anke-clir-a4-section-label">TO PARTY</div>
          <div class="anke-clir-a4-party-name">${escapeAnkeHtml(partySummary.partyLedgerName)}</div>
          ${partySummary.partyAddress ? `<div class="anke-clir-a4-muted">${escapeAnkeHtml(partySummary.partyAddress)}</div>` : ''}
          <div class="anke-clir-a4-muted">
            ${partySummary.partyGstin ? `GSTIN: <span class="anke-mono">${escapeAnkeHtml(partySummary.partyGstin)}</span>` : 'GSTIN: Unregistered'}
            ${partySummary.partyStateName ? ` · ${escapeAnkeHtml(partySummary.partyStateName)}` : ''}
            ${partySummary.partyMobile ? ` · ${escapeAnkeHtml(partySummary.partyMobile)}` : ''}
            ${partySummary.partyEmail ? ` · ${escapeAnkeHtml(partySummary.partyEmail)}` : ''}
          </div>
        </div>
        <div class="anke-clir-a4-party-summary">
          <div><span>Credit Limit</span><strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(partySummary.policy.creditLimitAmount))}</strong></div>
          <div><span>Interest Policy</span><strong class="anke-mono">${partySummary.policy.interestRatePercent.toFixed(2)}% p.a. (${partySummary.policy.interestCalculationBasis === 'COMPOUND_MONTHLY' ? 'Compound Monthly' : 'Simple'})</strong></div>
          <div><span>Grace Period</span><strong class="anke-mono">${partySummary.policy.interestGraceDays} Day(s)</strong></div>
        </div>
      </section>

      <p class="anke-clir-a4-letter-body">${openingParagraph}</p>

      <div class="anke-clir-a4-table-wrap">
        <table class="anke-clir-a4-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Bill Date</th>
              <th>Bill Ref. No.</th>
              <th>Due Date</th>
              <th class="anke-num">Opening (₹)</th>
              <th class="anke-num">Pending (₹)</th>
              <th class="anke-num">Overdue</th>
              <th class="anke-num">Interest (₹)</th>
            </tr>
          </thead>
          <tbody>
            ${billRowsHtml}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5"><strong>TOTAL OUTSTANDING (${partySummary.bills.length} Bill${partySummary.bills.length === 1 ? '' : 's'})</strong></td>
              <td class="anke-num"><strong>₹${escapeAnkeHtml(formatInrAmount(partySummary.totalPendingPrincipal))}</strong></td>
              <td class="anke-num ${partySummary.maxOverdueDays > 0 ? 'anke-clir-maroon' : ''}"><strong>${
                partySummary.maxOverdueDays > 0 ? `Max ${partySummary.maxOverdueDays} d` : 'Current'
              }</strong></td>
              <td class="anke-num anke-clir-maroon"><strong>₹${escapeAnkeHtml(formatInrAmount(partySummary.totalAccruedInterest))}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <section class="anke-clir-a4-totals-strip">
        <div class="anke-clir-a4-total-card">
          <span>Pending Principal</span>
          <strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(partySummary.totalPendingPrincipal))}</strong>
        </div>
        <div class="anke-clir-a4-total-card">
          <span>Overdue Principal</span>
          <strong class="anke-mono anke-clir-maroon">₹${escapeAnkeHtml(formatInrAmount(partySummary.totalOverduePrincipal))}</strong>
        </div>
        <div class="anke-clir-a4-total-card">
          <span>Accrued Overdue Interest</span>
          <strong class="anke-mono anke-clir-maroon">₹${escapeAnkeHtml(formatInrAmount(partySummary.totalAccruedInterest))}</strong>
        </div>
        <div class="anke-clir-a4-total-card is-accent">
          <span>Net Amount Payable</span>
          <strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(partySummary.totalPayableWithInterest))}</strong>
        </div>
      </section>

      ${bankBlock}
      ${signOffHtml}
    </article>
  `;
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Renders the formal A4 Payment Reminder or Year-End Account Confirmation Statement into a container
 * with 1-click Print (`Ctrl+P`) and sanitized CSV export (`Alt+E`).
 */
export function openPartyStatementPrintView(
  container: HTMLElement,
  options: OpenPartyStatementPrintViewOptions
): AnkePartyStatementPrintHandle {
  const companyHeader: AnkeCompanyStatementHeader = {
    companyId: normalizeCompanyId(options.companyId),
    companyName: options.companyHeader?.companyName || 'Anke Cloud OS Company',
    gstin: options.companyHeader?.gstin || '',
    address: options.companyHeader?.address || '',
    stateName: options.companyHeader?.stateName || '',
    email: options.companyHeader?.email || '',
    phone: options.companyHeader?.phone || '',
    bankName: options.companyHeader?.bankName || '',
    bankAccountHolder: options.companyHeader?.bankAccountHolder || '',
    bankAccountNo: options.companyHeader?.bankAccountNo || '',
    bankIfsc: options.companyHeader?.bankIfsc || '',
    bankBranch: options.companyHeader?.bankBranch || '',
  };

  const statementHtml = buildPartyStatementHtml({
    companyHeader,
    partySummary: options.partySummary,
    statementKind: options.statementKind,
    asOfDate: options.asOfDate,
    fyKey: options.fyKey,
  });

  const exportCsv = (): string => {
    const csv = buildPartyStatementCsv(
      options.partySummary,
      options.statementKind,
      options.asOfDate
    );
    const safeParty = options.partySummary.partyLedgerName
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .slice(0, 32);
    const prefix =
      options.statementKind === 'BALANCE_CONFIRMATION'
        ? 'Anke_Balance_Confirmation'
        : 'Anke_Payment_Reminder';
    triggerCsvDownload(`${prefix}_${safeParty}_${options.asOfDate}.csv`, csv);
    showToast('Statement exported to sanitized CSV.', 'success', 2000);
    options.onExportCsv?.();
    return csv;
  };

  const print = (): void => {
    if (options.onPrint) {
      options.onPrint();
    } else if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('A4 statement ready for print / PDF.', 'info', 2000);
  };

  container.innerHTML = `
    <div class="anke-clir-print-stage">
      <div class="anke-clir-print-toolbar anke-no-print">
        <div class="anke-clir-print-toolbar-meta">
          <strong>${escapeAnkeHtml(
            options.statementKind === 'BALANCE_CONFIRMATION'
              ? 'Year-End Account Confirmation Statement'
              : 'Formal Payment Reminder Letter'
          )}</strong>
          <span>· ${escapeAnkeHtml(options.partySummary.partyLedgerName)}</span>
        </div>
        <div class="anke-clir-print-toolbar-actions">
          <button type="button" class="anke-clir-btn" data-clir-stmt="csv">Alt+E · Export CSV</button>
          <button type="button" class="anke-clir-btn anke-clir-btn-primary" data-clir-stmt="print">Ctrl+P · Print A4</button>
        </div>
      </div>
      ${statementHtml}
    </div>
  `;

  const onClick = (ev: Event) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-clir-stmt]');
    if (!btn) return;
    const action = btn.dataset.clirStmt;
    if (action === 'csv') exportCsv();
    else if (action === 'print') print();
  };
  container.addEventListener('click', onClick);

  return {
    getHtml: () => statementHtml,
    print,
    exportCsv,
    destroy: () => {
      container.removeEventListener('click', onClick);
    },
  };
}

// ============================================================================
// 6. Vault Loader Helper
// ============================================================================

async function loadCompanyStatementHeaderFromVault(
  companyId: string,
  ledgers: readonly AnkeLedgerMasterRecord[],
  fallbackName: string,
  overrideHeader?: Partial<AnkeCompanyStatementHeader>,
  options: { vault?: AnkeVaultEngine; passphraseOrCompanyKey?: string } = {}
): Promise<AnkeCompanyStatementHeader> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const bankLedger = ledgers.find((l) => {
    const g = normalizeKey(l.group || l.parent || l.groupId);
    return (
      (g.includes('bank') || g === 'grp_bank_accounts' || g === 'grp_bank_od') &&
      Boolean(l.bankAccountNo || l.bankIfsc || l.bankName)
    );
  });

  const coRec = (companyFile ?? {}) as Record<string, unknown>;
  const coName = typeof coRec.companyName === 'string' ? coRec.companyName : '';
  return {
    companyId: safeId,
    companyName:
      overrideHeader?.companyName || coName || fallbackName || 'Anke Cloud OS Company',
    gstin:
      overrideHeader?.gstin || (typeof coRec.gstin === 'string' ? coRec.gstin : ''),
    address:
      overrideHeader?.address || (typeof coRec.address === 'string' ? coRec.address : ''),
    stateName:
      overrideHeader?.stateName || (typeof coRec.state === 'string' ? coRec.state : ''),
    email:
      overrideHeader?.email || (typeof coRec.email === 'string' ? coRec.email : ''),
    phone:
      overrideHeader?.phone || (typeof coRec.phone === 'string' ? coRec.phone : ''),
    bankName: overrideHeader?.bankName || bankLedger?.bankName || bankLedger?.name || '',
    bankAccountHolder:
      overrideHeader?.bankAccountHolder ||
      bankLedger?.bankAccountHolderName ||
      coName ||
      fallbackName,
    bankAccountNo: overrideHeader?.bankAccountNo || bankLedger?.bankAccountNo || '',
    bankIfsc: overrideHeader?.bankIfsc || bankLedger?.bankIfsc || '',
    bankBranch: overrideHeader?.bankBranch || bankLedger?.bankBranch || '',
  };
}

// ============================================================================
// 7. Full-Width Interactive UI (`openInterestAndReminderScreen`)
// ============================================================================

export async function openInterestAndReminderScreen(
  container: HTMLElement,
  options: OpenInterestAndReminderScreenOptions
): Promise<AnkeInterestAndReminderScreenHandle> {
  const companyId = normalizeCompanyId(options.companyId || 'CMP_10001');
  const companyName = options.companyName || 'Anke Cloud OS Company';

  let activeAsOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  let activeFyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(activeAsOfDate).fyKey;
  let activeMode: AnkeInterestAndReminderViewMode =
    options.initialMode ?? 'INTEREST_REGISTER';
  let selectedPartyLedgerId = options.initialPartyLedgerId ?? '';
  let searchQuery = '';
  let overdueOnly = false;
  let showDateBar = false;
  let isFilterDrawerOpen = false;
  let activeDetailBill: AnkeOverdueInterestBillRow | null = null;
  let highlightedIndex = 0;

  let cachedLedgers: AnkeLedgerMasterRecord[] = [];
  let cachedVouchers: AnkeVoucherRecord[] = [];
  let cachedOpeningRefs: Record<string, unknown>[] = [];
  let companyHeader: AnkeCompanyStatementHeader = {
    companyId,
    companyName,
    gstin: '',
    address: '',
    stateName: '',
    email: '',
    phone: '',
    bankName: '',
    bankAccountHolder: companyName,
    bankAccountNo: '',
    bankIfsc: '',
    bankBranch: '',
  };
  let currentRegister: AnkeOverdueInterestRegister | null = null;

  let shellHandles: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<AnkeOverdueInterestBillRow> | null = null;
  let statementHandle: AnkePartyStatementPrintHandle | null = null;
  let keyboardHandle: AnkeKeyboardController | null = null;
  let drawerEl: HTMLElement | null = null;
  let unmountDrawerCleanup: (() => void) | null = null;
  let destroyed = false;

  async function fetchVaultData(): Promise<void> {
    if (options.preloadedLedgers && options.preloadedVouchers) {
      cachedLedgers = [...options.preloadedLedgers];
      cachedVouchers = [...options.preloadedVouchers];
      cachedOpeningRefs = options.preloadedOpeningBillReferences
        ? [...options.preloadedOpeningBillReferences]
        : [];
    } else {
      const vault = options.vault ?? ankeVaultEngine;
      const loaded = await loadAllLedgers(companyId, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      cachedLedgers = loaded.ledgers;

      const partition = await vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
        fy: activeFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      cachedVouchers = Array.isArray(partition?.vouchers)
        ? (partition.vouchers as AnkeVoucherRecord[])
        : [];
      cachedOpeningRefs = Array.isArray(partition?.billReferences)
        ? partition.billReferences
        : [];
    }

    companyHeader = await loadCompanyStatementHeaderFromVault(
      companyId,
      cachedLedgers,
      companyName,
      options.preloadedCompanyHeader,
      {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      }
    );
  }

  function recomputeRegister(): AnkeOverdueInterestRegister {
    currentRegister = computeOverdueInterestRegister({
      ledgers: cachedLedgers,
      vouchers: cachedVouchers,
      openingBillReferences: cachedOpeningRefs,
      asOfDate: activeAsOfDate,
      fyKey: activeFyKey,
      partyLedgerId: activeMode === 'INTEREST_REGISTER' ? selectedPartyLedgerId || undefined : undefined,
      searchQuery: activeMode === 'INTEREST_REGISTER' ? searchQuery : '',
      overdueOnly: activeMode === 'INTEREST_REGISTER' ? overdueOnly : false,
    });
    return currentRegister;
  }

  function getActivePartySummary(): AnkePartyInterestSummary | null {
    const reg = currentRegister ?? recomputeRegister();
    if (selectedPartyLedgerId) {
      const found = reg.partySummaries.find((p) => p.partyLedgerId === selectedPartyLedgerId);
      if (found) return found;
    }
    return reg.partySummaries[0] ?? null;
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
      const firstFocusable = drawerEl.querySelector<HTMLElement>('button, select, input');
      firstFocusable?.focus();
    }
    syncMagicRailActions();
  }

  function toggleFilterDrawer(): void {
    if (isFilterDrawerOpen) closeFilterDrawer();
    else openFilterDrawer();
  }

  function ensureFilterDrawerMounted(): void {
    if (drawerEl) return;
    const panel = document.createElement('aside');
    panel.className = 'anke-clir-drawer is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Credit Interest and Statement Filters');
    panel.setAttribute('aria-hidden', 'true');
    drawerEl = panel;
    unmountDrawerCleanup = mountAnkeMagicRailDrawer(panel, container);
  }

  function renderFilterDrawerContent(): void {
    if (!drawerEl) return;
    const allPartiesRegister = computeOverdueInterestRegister({
      ledgers: cachedLedgers,
      vouchers: cachedVouchers,
      openingBillReferences: cachedOpeningRefs,
      asOfDate: activeAsOfDate,
      fyKey: activeFyKey,
    });
    const activeParty = getActivePartySummary();
    const policy = activeParty?.policy;

    const partyOptionsHtml = allPartiesRegister.partySummaries
      .map(
        (p) =>
          `<option value="${escapeAnkeHtml(p.partyLedgerId)}" ${
            selectedPartyLedgerId === p.partyLedgerId ? 'selected' : ''
          }>${escapeAnkeHtml(p.partyLedgerName)} (₹${escapeAnkeHtml(
            formatInrAmount(p.totalPendingPrincipal)
          )})</option>`
      )
      .join('');

    drawerEl.innerHTML = `
      <div class="anke-clir-drawer-head">
        <div>
          <div class="anke-clir-drawer-kicker">CREDIT &amp; REMINDERS</div>
          <h3 class="anke-clir-drawer-title">View &amp; Party Filter</h3>
        </div>
        <button type="button" class="anke-clir-drawer-close" data-clir-drawer="close" title="Close (Esc)">✕</button>
      </div>

      <div class="anke-clir-drawer-body">
        <div class="anke-clir-drawer-section">
          <div class="anke-clir-drawer-label">STATEMENT MODE</div>
          <div class="anke-clir-mode-list">
            <button type="button" class="anke-clir-mode-btn ${activeMode === 'INTEREST_REGISTER' ? 'is-active' : ''}" data-clir-mode="INTEREST_REGISTER">
              <strong>Overdue Interest Register</strong>
              <span>Bill-wise interest &amp; 1-Click Debit Note</span>
            </button>
            <button type="button" class="anke-clir-mode-btn ${activeMode === 'PAYMENT_REMINDER' ? 'is-active' : ''}" data-clir-mode="PAYMENT_REMINDER">
              <strong>Payment Reminder Letter</strong>
              <span>Formal A4 overdue payment notice</span>
            </button>
            <button type="button" class="anke-clir-mode-btn ${activeMode === 'BALANCE_CONFIRMATION' ? 'is-active' : ''}" data-clir-mode="BALANCE_CONFIRMATION">
              <strong>Year-End Account Confirmation</strong>
              <span>Audit balance confirmation statement</span>
            </button>
          </div>
        </div>

        <div class="anke-clir-drawer-section">
          <label class="anke-clir-drawer-label" for="anke-clir-party-select">PARTY FILTER</label>
          <select id="anke-clir-party-select" class="anke-clir-drawer-select" data-clir-drawer="party">
            <option value="">All Sundry Debtors (${allPartiesRegister.partySummaries.length})</option>
            ${partyOptionsHtml}
          </select>
        </div>

        ${
          activeMode === 'INTEREST_REGISTER'
            ? `
          <div class="anke-clir-drawer-section">
            <label class="anke-clir-drawer-label" for="anke-clir-search-input">SEARCH PARTY / BILL REF</label>
            <input id="anke-clir-search-input" type="text" class="anke-clir-drawer-input" data-clir-drawer="search" value="${escapeAnkeHtml(searchQuery)}" placeholder="Party name, GSTIN, Bill No..." />
            <label class="anke-clir-drawer-check">
              <input type="checkbox" data-clir-drawer="overdue-only" ${overdueOnly ? 'checked' : ''} />
              <span>Show Overdue Bills Only</span>
            </label>
          </div>`
            : ''
        }

        ${
          activeParty && policy
            ? `
          <div class="anke-clir-drawer-section anke-clir-policy-box">
            <div class="anke-clir-drawer-label">PARTY CREDIT &amp; INTEREST POLICY</div>
            <div class="anke-clir-policy-party">${escapeAnkeHtml(activeParty.partyLedgerName)}</div>
            <div class="anke-clir-policy-grid">
              <label>
                <span>Credit Limit (₹)</span>
                <input type="number" min="0" step="0.01" class="anke-clir-drawer-input" data-clir-policy="creditLimitAmount" value="${policy.creditLimitAmount}" />
              </label>
              <label>
                <span>Enforcement</span>
                <select class="anke-clir-drawer-select" data-clir-policy="creditLimitMode">
                  <option value="OFF" ${policy.creditLimitMode === 'OFF' ? 'selected' : ''}>OFF</option>
                  <option value="WARN_ONLY" ${policy.creditLimitMode === 'WARN_ONLY' ? 'selected' : ''}>Warn Only</option>
                  <option value="HARD_BLOCK" ${policy.creditLimitMode === 'HARD_BLOCK' ? 'selected' : ''}>Hard Block</option>
                </select>
              </label>
              <label>
                <span>Interest % p.a.</span>
                <input type="number" min="0" max="100" step="0.25" class="anke-clir-drawer-input" data-clir-policy="interestRatePercent" value="${policy.interestRatePercent}" />
              </label>
              <label>
                <span>Grace Days</span>
                <input type="number" min="0" step="1" class="anke-clir-drawer-input" data-clir-policy="interestGraceDays" value="${policy.interestGraceDays}" />
              </label>
              <label class="is-wide">
                <span>Calculation Basis</span>
                <select class="anke-clir-drawer-select" data-clir-policy="interestCalculationBasis">
                  <option value="SIMPLE" ${policy.interestCalculationBasis === 'SIMPLE' ? 'selected' : ''}>Simple Interest</option>
                  <option value="COMPOUND_MONTHLY" ${policy.interestCalculationBasis === 'COMPOUND_MONTHLY' ? 'selected' : ''}>Compound Monthly</option>
                </select>
              </label>
              <label class="anke-clir-drawer-check is-wide">
                <input type="checkbox" data-clir-policy="blockOnOverdueBills" ${policy.blockOnOverdueBills ? 'checked' : ''} />
                <span>Hard-Block New Billing on Overdue Bills</span>
              </label>
            </div>
            <button type="button" class="anke-clir-drawer-save-btn" data-clir-drawer="save-policy">
              Save Party Policy
            </button>
          </div>`
            : ''
        }
      </div>
    `;

    drawerEl.onclick = async (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const modeBtn = target.closest<HTMLElement>('[data-clir-mode]');
      if (modeBtn) {
        activeMode = modeBtn.dataset.clirMode as AnkeInterestAndReminderViewMode;
        activeDetailBill = null;
        renderMainWorkspace();
        renderFilterDrawerContent();
        return;
      }

      const actionBtn = target.closest<HTMLElement>('[data-clir-drawer]');
      if (!actionBtn) return;
      const act = actionBtn.dataset.clirDrawer;
      if (act === 'close') {
        closeFilterDrawer();
      } else if (act === 'save-policy' && activeParty && drawerEl) {
        const limEl = drawerEl.querySelector<HTMLInputElement>('[data-clir-policy="creditLimitAmount"]');
        const modeEl = drawerEl.querySelector<HTMLSelectElement>('[data-clir-policy="creditLimitMode"]');
        const rateEl = drawerEl.querySelector<HTMLInputElement>('[data-clir-policy="interestRatePercent"]');
        const graceEl = drawerEl.querySelector<HTMLInputElement>('[data-clir-policy="interestGraceDays"]');
        const basisEl = drawerEl.querySelector<HTMLSelectElement>('[data-clir-policy="interestCalculationBasis"]');
        const blockEl = drawerEl.querySelector<HTMLInputElement>('[data-clir-policy="blockOnOverdueBills"]');

        const res = await updatePartyCreditAndInterestPolicy(
          companyId,
          activeParty.partyLedgerId,
          {
            creditLimitAmount: Number(limEl?.value ?? 0),
            creditLimitMode: (modeEl?.value as AnkeCreditLimitMode) ?? 'OFF',
            interestRatePercent: Number(rateEl?.value ?? 0),
            interestGraceDays: Number(graceEl?.value ?? 0),
            interestCalculationBasis:
              (basisEl?.value as AnkeInterestCalculationBasis) ?? 'SIMPLE',
            blockOnOverdueBills: Boolean(blockEl?.checked),
          },
          {
            vault: options.vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
            role: options.role,
            userName: options.userName,
          }
        );

        if (res.updated && res.ledger) {
          const idx = cachedLedgers.findIndex((l) => l.id === res.ledger!.id);
          if (idx >= 0) cachedLedgers[idx] = res.ledger;
          showToast(`Saved credit & interest policy for ${res.ledger.name}.`, 'success', 2000);
          renderMainWorkspace();
          renderFilterDrawerContent();
        } else {
          showToast(res.error || 'Could not save policy.', 'error', 2000);
        }
      }
    };

    const partySelect = drawerEl.querySelector<HTMLSelectElement>('[data-clir-drawer="party"]');
    if (partySelect) {
      partySelect.onchange = () => {
        selectedPartyLedgerId = partySelect.value;
        activeDetailBill = null;
        renderMainWorkspace();
        renderFilterDrawerContent();
      };
    }

    const searchInput = drawerEl.querySelector<HTMLInputElement>('[data-clir-drawer="search"]');
    if (searchInput) {
      searchInput.oninput = () => {
        searchQuery = searchInput.value;
        renderMainWorkspace();
      };
    }

    const overdueToggle = drawerEl.querySelector<HTMLInputElement>('[data-clir-drawer="overdue-only"]');
    if (overdueToggle) {
      overdueToggle.onchange = () => {
        overdueOnly = overdueToggle.checked;
        renderMainWorkspace();
      };
    }
  }

  async function handlePostDebitNoteForActive(): Promise<PostAccruedInterestDebitNoteResult> {
    const reg = currentRegister ?? recomputeRegister();
    const highlightedRow = reg.rows[highlightedIndex];
    const targetPartyId =
      activeDetailBill?.partyLedgerId ||
      highlightedRow?.partyLedgerId ||
      selectedPartyLedgerId ||
      reg.partySummaries[0]?.partyLedgerId;

    if (!targetPartyId) {
      showToast('Select a party with accrued overdue interest first.', 'warning', 2000);
      return { posted: false, error: 'No party selected.' };
    }

    return postDebitNoteForParty(targetPartyId);
  }

  async function postDebitNoteForParty(
    partyLedgerId: string
  ): Promise<PostAccruedInterestDebitNoteResult> {
    const reg = currentRegister ?? recomputeRegister();
    const summary = reg.partySummaries.find((p) => p.partyLedgerId === partyLedgerId);
    if (!summary || summary.totalAccruedInterest <= 0) {
      const err = 'No accrued overdue interest (> ₹0.00) available to post a Debit Note.';
      showToast(err, 'warning', 2000);
      return { posted: false, error: err };
    }

    const interestBills = summary.bills.filter((b) => b.accruedInterest > 0);
    const result = await postAccruedInterestDebitNote(
      companyId,
      {
        partyLedgerId,
        voucherDate: activeAsOfDate,
        billRows: interestBills,
      },
      {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        role: options.role,
        userName: options.userName,
      }
    );

    if (result.posted && result.voucher) {
      cachedVouchers = [...cachedVouchers, result.voucher];
      renderMainWorkspace();
    } else if (!result.lockBlocked && result.error) {
      showToast(result.error, 'error', 2000);
    }

    return result;
  }

  function handleExportCsv(): void {
    const reg = currentRegister ?? recomputeRegister();
    if (activeMode === 'INTEREST_REGISTER') {
      const csv = buildInterestRegisterCsv(reg);
      triggerCsvDownload(`Anke_Overdue_Interest_Register_${activeAsOfDate}.csv`, csv);
      showToast('Overdue Interest Register exported to sanitized CSV.', 'success', 2000);
    } else if (statementHandle) {
      statementHandle.exportCsv();
    }
  }

  function handlePrint(): void {
    if (activeMode === 'INTEREST_REGISTER') {
      const party = getActivePartySummary();
      if (!party) {
        showToast('No party outstanding statement available to print.', 'warning', 2000);
        return;
      }
      activeMode = 'PAYMENT_REMINDER';
      selectedPartyLedgerId = party.partyLedgerId;
      renderMainWorkspace();
      setTimeout(() => {
        if (typeof window !== 'undefined' && typeof window.print === 'function') {
          window.print();
        }
      }, 60);
      return;
    }
    statementHandle?.print();
  }

  function syncMagicRailActions(): void {
    setAnkeMagicRailReportActions('Interest & Reminders', [
      {
        id: 'clir-filter',
        shortcut: 'Ctrl+F',
        label: isFilterDrawerOpen ? 'Close Filter Rail' : 'View / Party Filter',
        active: isFilterDrawerOpen,
        onClick: () => toggleFilterDrawer(),
      },
      {
        id: 'clir-post-dn',
        shortcut: 'Alt+I',
        label: 'Post Interest DN',
        onClick: () => {
          void handlePostDebitNoteForActive();
        },
      },
      {
        id: 'clir-asof-date',
        shortcut: 'F2',
        label: 'As-Of Date',
        active: showDateBar,
        onClick: () => {
          showDateBar = !showDateBar;
          renderMainWorkspace();
        },
      },
      {
        id: 'clir-export-csv',
        shortcut: 'Alt+E',
        label: 'Export CSV',
        onClick: () => handleExportCsv(),
      },
      {
        id: 'clir-print-a4',
        shortcut: 'Ctrl+P',
        label: 'Print A4',
        onClick: () => handlePrint(),
      },
    ]);
  }

  function renderMainWorkspace(): void {
    if (destroyed || !shellHandles?.mainEl) return;
    const reg = recomputeRegister();
    const workspace = shellHandles.mainEl;

    tableHandle?.destroy();
    tableHandle = null;
    statementHandle?.destroy();
    statementHandle = null;

    const modeLabel =
      activeMode === 'INTEREST_REGISTER'
        ? 'Overdue Interest Register'
        : activeMode === 'PAYMENT_REMINDER'
        ? 'Payment Reminder Letter'
        : 'Year-End Account Confirmation Statement';

    const dateBarHtml = showDateBar
      ? `
        <div class="anke-clir-datebar anke-no-print">
          <label for="anke-clir-asof-input">As-Of Calculation Date (F2):</label>
          <input id="anke-clir-asof-input" type="date" class="anke-clir-date-input" value="${escapeAnkeHtml(activeAsOfDate)}" />
          <button type="button" class="anke-clir-btn anke-clir-btn-primary" data-clir-act="apply-date">Apply Date</button>
          <button type="button" class="anke-clir-btn" data-clir-act="close-date">Cancel</button>
        </div>`
      : '';

    const detailModalHtml = activeDetailBill
      ? `
        <div class="anke-clir-detail-overlay anke-no-print" role="dialog" aria-label="Bill Interest Drill-Down">
          <div class="anke-clir-detail-card">
            <div class="anke-clir-detail-head">
              <div>
                <div class="anke-clir-drawer-kicker">BILL INTEREST BREAKDOWN</div>
                <h3>${escapeAnkeHtml(activeDetailBill.partyLedgerName)} · ${escapeAnkeHtml(activeDetailBill.refName)}</h3>
              </div>
              <button type="button" class="anke-clir-drawer-close" data-clir-act="close-detail">✕</button>
            </div>
            <div class="anke-clir-detail-grid">
              <div><span>Bill Date</span><strong class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(activeDetailBill.billDate))}</strong></div>
              <div><span>Due Date</span><strong class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(activeDetailBill.dueDate))}</strong></div>
              <div><span>Pending Principal</span><strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(activeDetailBill.pendingAmount))}</strong></div>
              <div><span>Overdue / Grace / Chargeable</span><strong class="anke-mono">${activeDetailBill.overdueDays}d / ${activeDetailBill.graceDays}d / ${activeDetailBill.chargeableDays}d</strong></div>
              <div><span>Interest Rate &amp; Basis</span><strong class="anke-mono">${activeDetailBill.annualRatePercent.toFixed(2)}% p.a. (${activeDetailBill.calculationBasis === 'COMPOUND_MONTHLY' ? 'Compound Monthly' : 'Simple'})</strong></div>
              <div><span>Accrued Interest</span><strong class="anke-mono anke-clir-maroon">₹${escapeAnkeHtml(formatInrAmount(activeDetailBill.accruedInterest))}</strong></div>
            </div>
            <div class="anke-clir-detail-actions">
              ${
                activeDetailBill.sourceVoucherId && options.onOpenVoucher
                  ? `<button type="button" class="anke-clir-btn" data-clir-act="open-source-voucher">Open Source Voucher</button>`
                  : ''
              }
              <button type="button" class="anke-clir-btn anke-clir-btn-primary" data-clir-act="post-dn-single">Alt+I · Post Interest Debit Note</button>
              <button type="button" class="anke-clir-btn" data-clir-act="open-reminder-party">View A4 Reminder</button>
            </div>
          </div>
        </div>`
      : '';

    workspace.innerHTML = `
      <div class="anke-clir-root">
        <div class="anke-clir-header anke-no-print">
          <div>
            <div class="anke-clir-kicker">RECEIVABLES CREDIT CONTROL &amp; INTEREST DESK</div>
            <h2 class="anke-clir-title">${escapeAnkeHtml(modeLabel)}</h2>
          </div>
          <div class="anke-clir-header-meta">
            <span class="anke-clir-meta-chip">As of <strong class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(activeAsOfDate))}</strong></span>
            <span class="anke-clir-meta-chip">FY <strong class="anke-mono">${escapeAnkeHtml(activeFyKey.replace('_', '-'))}</strong></span>
            <button type="button" class="anke-clir-btn" data-clir-act="toggle-rail">Ctrl+F · Filter / Mode</button>
            <button type="button" class="anke-clir-btn anke-clir-btn-primary" data-clir-act="post-dn">Alt+I · Post Interest DN</button>
          </div>
        </div>

        ${dateBarHtml}

        <div class="anke-clir-kpi-strip anke-no-print">
          <div class="anke-clir-kpi-card">
            <span>Open Receivables</span>
            <strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalOpenReceivables))}</strong>
            <small>${reg.kpis.openBillCount} open bill(s)</small>
          </div>
          <div class="anke-clir-kpi-card">
            <span>Overdue Principal</span>
            <strong class="anke-mono anke-clir-maroon">₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalOverduePrincipal))}</strong>
            <small>${reg.kpis.overdueBillCount} bill(s) · ${reg.kpis.partiesWithOverdueCount} part${reg.kpis.partiesWithOverdueCount === 1 ? 'y' : 'ies'}</small>
          </div>
          <div class="anke-clir-kpi-card">
            <span>Accrued Late Interest</span>
            <strong class="anke-mono anke-clir-maroon">₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalAccruedInterest))}</strong>
            <small>Exact paise precision</small>
          </div>
          <div class="anke-clir-kpi-card">
            <span>Total Payable with Interest</span>
            <strong class="anke-mono">₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalPayableWithInterest))}</strong>
            <small>${reg.kpis.hardBlockPartiesCount} Hard-Block part${reg.kpis.hardBlockPartiesCount === 1 ? 'y' : 'ies'}</small>
          </div>
        </div>

        <div class="anke-clir-stage" data-clir-stage="1"></div>
        ${detailModalHtml}
      </div>
    `;

    const stageEl = workspace.querySelector<HTMLElement>('[data-clir-stage="1"]');
    if (stageEl) {
      if (activeMode === 'INTEREST_REGISTER') {
        stageEl.innerHTML = `
          <div class="anke-clir-table-shell" data-clir-table="1"></div>
          <div class="anke-clir-footer-bar anke-no-print">
            <div>
              <strong>GRAND TOTAL</strong>
              <span>(${reg.rows.length} bill${reg.rows.length === 1 ? '' : 's'}) · ↑/↓ Navigate · Enter Breakdown · Alt+I Post Debit Note</span>
            </div>
            <div class="anke-clir-footer-totals anke-mono">
              <span>Principal: <strong>₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalOpenReceivables))}</strong></span>
              <span class="anke-clir-maroon">Interest: <strong>₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalAccruedInterest))}</strong></span>
              <span>Payable: <strong>₹${escapeAnkeHtml(formatInrAmount(reg.kpis.totalPayableWithInterest))}</strong></span>
            </div>
          </div>
        `;

        const tableHost = stageEl.querySelector<HTMLElement>('[data-clir-table="1"]');
        if (tableHost) {
          const columns: AnkeVirtualColumn<AnkeOverdueInterestBillRow>[] = [
            {
              key: 'party',
              label: 'Party Name',
              renderCell: (r) =>
                `<div class="anke-clir-cell-party"><strong>${escapeAnkeHtml(r.partyLedgerName)}</strong>${
                  r.partyGstin ? `<small class="anke-mono">${escapeAnkeHtml(r.partyGstin)}</small>` : ''
                }</div>`,
            },
            {
              key: 'refName',
              label: 'Bill Ref.',
              renderCell: (r) => `<span class="anke-mono">${escapeAnkeHtml(r.refName)}</span>`,
            },
            {
              key: 'dueDate',
              label: 'Due Date',
              renderCell: (r) =>
                `<span class="anke-mono">${escapeAnkeHtml(formatIsoToDisplayDmy(r.dueDate))}</span>`,
            },
            {
              key: 'pendingAmount',
              label: 'Pending (₹)',
              align: 'right',
              renderCell: (r) =>
                `<span class="anke-mono">${escapeAnkeHtml(formatInrAmount(r.pendingAmount))}</span>`,
            },
            {
              key: 'overdueDays',
              label: 'Overdue / Chg.',
              align: 'right',
              renderCell: (r) =>
                `<span class="anke-mono ${r.isOverdue ? 'anke-clir-maroon' : ''}">${
                  r.overdueDays > 0 ? `${r.overdueDays}d (${r.chargeableDays}d)` : 'Current'
                }</span>`,
            },
            {
              key: 'rate',
              label: 'Rate / Basis',
              align: 'right',
              renderCell: (r) =>
                `<span class="anke-mono">${r.annualRatePercent.toFixed(1)}% ${
                  r.calculationBasis === 'COMPOUND_MONTHLY' ? 'CMP' : 'SMP'
                }</span>`,
            },
            {
              key: 'accruedInterest',
              label: 'Interest (₹)',
              align: 'right',
              renderCell: (r) =>
                `<strong class="anke-mono ${r.accruedInterest > 0 ? 'anke-clir-maroon' : ''}">${escapeAnkeHtml(
                  formatInrAmount(r.accruedInterest)
                )}</strong>`,
            },
          ];

          tableHandle = createVirtualScrollTable<AnkeOverdueInterestBillRow>(tableHost, {
            items: reg.rows,
            columns,
            rowHeight: 42,
            viewportHeight: 420,
            ariaLabel: 'Overdue Interest Register',
            emptyTitle: 'No Open Receivable Bills Found',
            emptySubtitle:
              'All customer invoices are settled or no matching Sundry Debtor bills exist as of the selected date.',
            onActiveIndexChange: (idx) => {
              highlightedIndex = idx;
            },
            onSelectRow: (row) => {
              activeDetailBill = row;
              renderMainWorkspace();
            },
            onEscape: () => {
              if (activeDetailBill) {
                activeDetailBill = null;
                renderMainWorkspace();
              } else {
                options.onExit?.();
              }
            },
          });
        }
      } else {
        const party = getActivePartySummary();
        if (!party) {
          stageEl.innerHTML = `
            <div class="anke-clir-empty-statement">
              <h3>No Open Receivable Balance for Selected Party</h3>
              <p>Select another Sundry Debtor from the Ctrl+F Filter Rail to preview a formal A4 Payment Reminder or Balance Confirmation Statement.</p>
            </div>
          `;
        } else {
          statementHandle = openPartyStatementPrintView(stageEl, {
            companyId,
            companyHeader,
            partySummary: party,
            statementKind:
              activeMode === 'BALANCE_CONFIRMATION'
                ? 'BALANCE_CONFIRMATION'
                : 'PAYMENT_REMINDER',
            asOfDate: activeAsOfDate,
            fyKey: activeFyKey,
          });
        }
      }
    }

    workspace.onclick = async (ev: MouseEvent) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-clir-act]');
      if (!btn) return;
      const act = btn.dataset.clirAct;
      if (act === 'toggle-rail') {
        toggleFilterDrawer();
      } else if (act === 'post-dn') {
        await handlePostDebitNoteForActive();
      } else if (act === 'apply-date') {
        const inp = workspace.querySelector<HTMLInputElement>('#anke-clir-asof-input');
        if (inp?.value && /^\d{4}-\d{2}-\d{2}$/.test(inp.value)) {
          activeAsOfDate = inp.value;
          const nextFy = resolveIndianFyFromIsoDate(activeAsOfDate).fyKey;
          showDateBar = false;
          if (nextFy !== activeFyKey) {
            activeFyKey = nextFy;
            await fetchVaultData();
          }
          renderMainWorkspace();
        }
      } else if (act === 'close-date') {
        showDateBar = false;
        renderMainWorkspace();
      } else if (act === 'close-detail') {
        activeDetailBill = null;
        renderMainWorkspace();
      } else if (act === 'open-source-voucher' && activeDetailBill?.sourceVoucherId) {
        options.onOpenVoucher?.(
          activeDetailBill.sourceVoucherId,
          activeDetailBill.sourceVoucherType
        );
      } else if (act === 'post-dn-single' && activeDetailBill) {
        const bill = activeDetailBill;
        activeDetailBill = null;
        const res = await postAccruedInterestDebitNote(
          companyId,
          {
            partyLedgerId: bill.partyLedgerId,
            voucherDate: activeAsOfDate,
            billRows: [bill],
          },
          {
            vault: options.vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
            skipCloudSync: options.skipCloudSync,
            role: options.role,
            userName: options.userName,
          }
        );
        if (res.posted && res.voucher) {
          cachedVouchers = [...cachedVouchers, res.voucher];
        }
        renderMainWorkspace();
      } else if (act === 'open-reminder-party' && activeDetailBill) {
        selectedPartyLedgerId = activeDetailBill.partyLedgerId;
        activeMode = 'PAYMENT_REMINDER';
        activeDetailBill = null;
        renderMainWorkspace();
      }
    };

    syncMagicRailActions();
  }

  // Mount full-width shell with ZERO embedded sidebars (filters live in Magic Right Rail)
  shellHandles = renderAnkeShell({
    container,
    screenBadge: 'CREDIT & INTEREST',
    screenTitle: 'Credit Limits, Interest & Reminders',
    topbarMetaHtml: `${escapeAnkeHtml(companyName)} · FY ${escapeAnkeHtml(activeFyKey.replace('_', '-'))}`,
    sidebarSections: [],
  });

  await fetchVaultData();
  renderMainWorkspace();

  keyboardHandle = attachUniversalAnkeKeyboard(container, {
    onPrint: () => handlePrint(),
    onEscape: () => {
      if (activeDetailBill) {
        activeDetailBill = null;
        renderMainWorkspace();
      } else if (isFilterDrawerOpen) {
        closeFilterDrawer();
      } else if (showDateBar) {
        showDateBar = false;
        renderMainWorkspace();
      } else {
        options.onExit?.();
      }
    },
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    if (destroyed) return;
    const keyLower = (ev.key || '').toLowerCase();

    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && keyLower === 'i') {
      ev.preventDefault();
      void handlePostDebitNoteForActive();
      return;
    }
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && keyLower === 'e') {
      ev.preventDefault();
      handleExportCsv();
      return;
    }
    if (ev.ctrlKey && !ev.altKey && keyLower === 'f') {
      ev.preventDefault();
      toggleFilterDrawer();
      return;
    }
    if (ev.key === 'F2' && !ev.altKey && !ev.ctrlKey) {
      ev.preventDefault();
      showDateBar = !showDateBar;
      renderMainWorkspace();
      return;
    }
  };
  document.addEventListener('keydown', onKeyDown);

  return {
    refresh: async () => {
      await fetchVaultData();
      renderMainWorkspace();
    },
    setMode: (mode: AnkeInterestAndReminderViewMode) => {
      activeMode = mode;
      activeDetailBill = null;
      renderMainWorkspace();
    },
    setSelectedParty: (partyLedgerId: string) => {
      selectedPartyLedgerId = partyLedgerId;
      activeDetailBill = null;
      renderMainWorkspace();
    },
    getRegister: () => currentRegister,
    postDebitNoteForParty,
    destroy: () => {
      destroyed = true;
      document.removeEventListener('keydown', onKeyDown);
      keyboardHandle?.destroy();
      tableHandle?.destroy();
      statementHandle?.destroy();
      unmountDrawerCleanup?.();
      setAnkeMagicRailReportActions('Interest & Reminders', []);
    },
  };
}
