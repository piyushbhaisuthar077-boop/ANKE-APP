/**
 * Anke Cloud OS — MSME Udyam Supplier Classification & Income Tax Section 43B(h)
 * 15/45-Day Payment Compliance Engine
 *
 * Domain 9 Statutory Compliance Module:
 *  - Manages supplier MSME Udyam classification (`udyamNumber`, `msmeCategory`,
 *    `msmeActivity`, `hasWrittenAgreement`, `agreedCreditDays`) persisted inside
 *    AES-256 encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` with full
 *    backward compatibility.
 *  - Enforces strict statutory applicability under Section 43B(h) of the Income Tax Act
 *    & Section 15 of the MSMED Act, 2006:
 *      • Applies ONLY to `MICRO` and `SMALL` enterprises engaged in `MANUFACTURING`
 *        or `SERVICES` (strictly excludes `MEDIUM` enterprises and `TRADING_ONLY`).
 *      • Statutory credit window: strictly `15` days when `hasWrittenAgreement === false`,
 *        or `Math.min(45, agreedCreditDays)` when `hasWrittenAgreement === true`.
 *  - Scans finalized purchase bills (`F9: Purchase` / `New Ref` payables) and linked
 *    `F5: Payment` / `Debit Note` settlements (`Against Ref`) from `vouchers_YYYY_YY.anke`
 *    (reconciled with `src/modules/bill-by-bill-engine.ts`, excluding `PENDING_APPROVAL`,
 *    `REJECTED`, `Optional`, `Memorandum`, and `Cancelled` entries) to exact `0.01` paise
 *    precision.
 *  - Accurately models the March-to-April statutory grace window: March invoices settled
 *    in April within their 15/45-day statutory due date remain allowable in the FY of
 *    accrual (`COMPLIANT_PAID_ON_TIME`), while unpaid overdue bills as of `31st March`
 *    (or March bills left unpaid beyond their April/May statutory deadline) are flagged
 *    as `DISALLOWED_FY_END` for tax disallowance computation.
 *  - Renders a clean 60-30-10 Matte Ivory full-width screen (`#FDFBF7` Ivory canvas,
 *    `#333333` Charcoal, `#800000` Maroon, `#D4AF37` Gold active focus) with zero
 *    embedded filter side-panels — routing all status & category filters into the unified
 *    `260px` Anke Magic Right Rail (`State D` Frosted Blur Drawer), plus inline Quick-Edit
 *    Party Udyam (`Alt+E`), Bill Settlement Trail drill-down (`Enter`), A4 print (`Ctrl+P`),
 *    and sanitized CSV audit export neutralizing formula-injection prefixes.
 */

import {
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
  type AnkeMastersFile,
  type AnkeVaultEngine,
  type AnkeVouchersFile,
} from '../core/anke-vault-engine';
import type {
  AnkeEntrySide,
  AnkeVoucherRecord,
} from '../core/anke-accounting-engine';
import {
  calculateDueDateFromCreditDays,
  computePartyPendingBillsFromData,
  diffCalendarDays,
  MSME_43BH_NO_AGREEMENT_DAYS,
  MSME_43BH_WRITTEN_AGREEMENT_DAYS,
} from './bill-by-bill-engine';
import { formatInrAmount } from './chart-of-accounts';
import {
  loadAllLedgers,
  validateMsmeUdyamNumber,
  type AnkeLedgerMasterRecord,
  type AnkeMsmeActivity,
  type AnkeMsmeCategory,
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
// 1. Public Types & Constants
// ============================================================================

export type AnkeMsmeComplianceCategory = 'MICRO' | 'SMALL' | 'MEDIUM' | 'NONE';
export type AnkeMsmeEnterpriseActivity = AnkeMsmeActivity;

export type AnkeSection43BhStatus =
  | 'COMPLIANT_PAID_ON_TIME'
  | 'WITHIN_DUE_WINDOW'
  | 'DUE_SOON_7_DAYS'
  | 'OVERDUE_AT_RISK'
  | 'DISALLOWED_FY_END';

export type AnkeMsmeFilterPreset =
  | 'ALL'
  | 'DUE_SOON_7_DAYS'
  | 'OVERDUE_BREACHED'
  | 'DISALLOWED_FY_END'
  | 'COMPLIANT_PAID';

export type AnkeMsmeCategoryFilter = 'ALL' | 'MICRO' | 'SMALL';

export interface AnkePartyMsmeProfile {
  udyamNumber: string;
  msmeCategory: AnkeMsmeComplianceCategory;
  msmeActivity: AnkeMsmeEnterpriseActivity;
  hasWrittenAgreement: boolean;
  agreedCreditDays: number;
}

export interface UpdatePartyMsmeProfileInput {
  udyamNumber?: string;
  msmeCategory: AnkeMsmeComplianceCategory;
  msmeActivity: AnkeMsmeEnterpriseActivity;
  hasWrittenAgreement: boolean;
  agreedCreditDays?: number;
}

export interface UpdatePartyMsmeProfileOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
}

export interface UpdatePartyMsmeProfileResult {
  saved: boolean;
  ledger?: AnkeLedgerMasterRecord;
  profile?: AnkePartyMsmeProfile;
  error?: string;
}

export interface AnkeSection43BhSettlementEvent {
  eventId: string;
  date: string;
  voucherId?: string;
  voucherNo: string;
  voucherType: string;
  refType: 'Opening' | 'New Ref' | 'Agst Ref';
  side: AnkeEntrySide;
  amount: number;
  amountPaise: number;
  effect: 'INCREASE' | 'SETTLEMENT';
  runningPending: number;
  runningPendingPaise: number;
  narration?: string;
}

export interface AnkeSection43BhBillRow {
  billKey: string;
  refName: string;
  ledgerId: string;
  ledgerName: string;
  udyamNumber: string;
  msmeCategory: 'MICRO' | 'SMALL';
  msmeActivity: 'MANUFACTURING' | 'SERVICES';
  hasWrittenAgreement: boolean;
  statutoryLimitDays: number;
  agreementLabel: string;
  billDate: string;
  statutoryDueDate: string;
  actualSettlementDate: string | null;
  originalAmount: number;
  originalPaise: number;
  settledAmount: number;
  settledPaise: number;
  pendingAmount: number;
  pendingPaise: number;
  disallowedAmount: number;
  disallowedPaise: number;
  projectedDisallowanceAmount: number;
  projectedDisallowancePaise: number;
  daysRemainingOrOverdue: number;
  status: AnkeSection43BhStatus;
  statusLabel: string;
  complianceNote: string;
  isMarchGraceAllowed: boolean;
  isPaidLateWithinSameFy: boolean;
  sourceVoucherId?: string;
  sourceVoucherNo: string;
  sourceVoucherType: string;
  settlementTrail: AnkeSection43BhSettlementEvent[];
}

export interface AnkeSection43BhKpiSummary {
  totalMsmePayables: number;
  totalMsmePayablesPaise: number;
  dueWithin7DaysAmount: number;
  dueWithin7DaysPaise: number;
  dueWithin7DaysCount: number;
  breachedAmount: number;
  breachedPaise: number;
  breachedCount: number;
  projectedDisallowanceAmount: number;
  projectedDisallowancePaise: number;
  disallowedFyEndCount: number;
  compliantPaidCount: number;
  totalTrackedBills: number;
  eligibleSupplierCount: number;
  excludedSupplierCount: number;
}

export interface AnkeSection43BhComplianceReport {
  fyKey: string;
  fyStartDate: string;
  fyEndDate: string;
  fromDate: string;
  toDate: string;
  asOfDate: string;
  bills: AnkeSection43BhBillRow[];
  kpi: AnkeSection43BhKpiSummary;
  eligibleVoucherCount: number;
  excludedVoucherCount: number;
}

export interface ComputeSection43BhParams {
  ledgers: readonly AnkeLedgerMasterRecord[];
  vouchers: readonly AnkeVoucherRecord[];
  nextFyVouchers?: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  fyKey?: string;
  fromDate?: string;
  toDate?: string;
  asOfDate?: string;
  statusFilter?: AnkeMsmeFilterPreset;
  categoryFilter?: AnkeMsmeCategoryFilter;
  supplierQuery?: string;
}

export interface LoadSection43BhOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  fyKey?: string;
  asOfDate?: string;
}

export interface OpenSection43BhScreenOptions {
  companyId: string;
  companyName?: string;
  fyKey?: string;
  asOfDate?: string;
  fromDate?: string;
  toDate?: string;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  preloadedLedgers?: readonly AnkeLedgerMasterRecord[];
  preloadedVouchers?: readonly AnkeVoucherRecord[];
  preloadedNextFyVouchers?: readonly AnkeVoucherRecord[];
  preloadedOpeningBillReferences?: readonly Record<string, unknown>[];
  onOpenVoucher?: (voucherId: string, voucherType: string) => void;
  onChangeFy?: (nextFyKey: string) => void;
  onEscape?: () => void;
}

export interface AnkeSection43BhScreenHandle {
  destroy: () => void;
  refresh: () => Promise<void>;
  getReport: () => AnkeSection43BhComplianceReport | null;
  setStatusFilter: (preset: AnkeMsmeFilterPreset) => void;
  setCategoryFilter: (category: AnkeMsmeCategoryFilter) => void;
  openFilterDrawer: () => void;
  closeFilterDrawer: () => void;
  openQuickEditForSupplier: (ledgerId: string) => void;
  exportAuditCsv: () => string;
}

// ============================================================================
// 2. Integer-Paise Math, Date & Sanitization Utilities
// ============================================================================

function toPaise(amount: unknown): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise) || paise === 0) return 0;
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
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  return fallback;
}

function formatDisplayDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const idx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${m[3]}-${months[idx]}-${m[1]}`;
}

function normalizeKey(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function resolveFyDateBounds(fyKey: string): {
  fyKey: string;
  fyStartDate: string;
  fyEndDate: string;
  nextFyKey: string;
} {
  const clean = normalizeFyKey(fyKey);
  const m = clean.match(/^(\d{4})_(\d{2})$/);
  const startYear = m ? Number(m[1]) : new Date().getFullYear();
  const endYear = startYear + 1;
  const nextEndShort = String((endYear + 1) % 100).padStart(2, '0');
  return {
    fyKey: clean,
    fyStartDate: `${startYear}-04-01`,
    fyEndDate: `${endYear}-03-31`,
    nextFyKey: `${endYear}_${nextEndShort}`,
  };
}

function normalizeBillRefType(
  raw: unknown
): 'New Ref' | 'Agst Ref' | 'Advance' | 'On Account' | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (v === 'new ref' || v === 'new_ref' || v === 'newref' || v === 'new') return 'New Ref';
  if (
    v === 'agst ref' ||
    v === 'against ref' ||
    v === 'agst_ref' ||
    v === 'against_ref' ||
    v === 'agstref' ||
    v === 'against'
  ) {
    return 'Agst Ref';
  }
  if (v === 'advance' || v === 'adv') return 'Advance';
  if (v === 'on account' || v === 'on_account' || v === 'onaccount') return 'On Account';
  return null;
}

/**
 * Excludes `PENDING_APPROVAL`, `REJECTED`, `Optional`, `Memorandum`, and `Cancelled`
 * vouchers strictly before any Section 43B(h) calculation.
 */
export function isVoucherEligibleForSection43Bh(
  voucher: AnkeVoucherRecord | null | undefined
): boolean {
  if (!voucher) return false;
  const raw = voucher as Record<string, unknown>;
  const approval = String(raw.approvalStatus || '').trim().toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') return false;

  const status = String(raw.status || '').trim().toUpperCase();
  if (
    status === 'CANCELLED' ||
    status === 'CANCELED' ||
    status === 'DELETED' ||
    status === 'OPTIONAL' ||
    status === 'MEMORANDUM' ||
    status === 'PENDING_APPROVAL' ||
    status === 'REJECTED'
  ) {
    return false;
  }

  if (raw.isCancelled === true || raw.cancelled === true) return false;
  if (raw.isOptional === true || raw.optional === true) return false;
  if (raw.isMemorandum === true || raw.memorandum === true) return false;

  const vType = String(voucher.voucherType || voucher.type || '').trim().toUpperCase();
  if (vType === 'MEMORANDUM' || vType === 'OPTIONAL' || vType === 'MEMO') return false;

  return true;
}

/**
 * Neutralizes spreadsheet formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
 */
export function sanitizeMsmeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// ============================================================================
// 3. MSME Udyam Profile Validation, Statutory Eligibility & Vault Persistence
// ============================================================================

export function normalizeMsmeComplianceCategory(raw: unknown): AnkeMsmeComplianceCategory {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'MICRO') return 'MICRO';
  if (s === 'SMALL') return 'SMALL';
  if (s === 'MEDIUM') return 'MEDIUM';
  return 'NONE';
}

export function toLegacyMsmeCategory(cat: AnkeMsmeComplianceCategory): AnkeMsmeCategory {
  if (cat === 'MICRO') return 'Micro';
  if (cat === 'SMALL') return 'Small';
  if (cat === 'MEDIUM') return 'Medium';
  return '';
}

export function normalizeMsmeActivity(raw: unknown): AnkeMsmeEnterpriseActivity {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'SERVICES' || s === 'SERVICE') return 'SERVICES';
  if (s === 'TRADING_ONLY' || s === 'TRADING' || s === 'RETAIL' || s === 'WHOLESALE') {
    return 'TRADING_ONLY';
  }
  return 'MANUFACTURING';
}

/**
 * Enforces Section 15 of the MSMED Act, 2006 credit limit cap:
 *  - Without written agreement: strictly `15` days.
 *  - With written agreement: capped at `45` days (honoring shorter agreed terms like 30d).
 */
export function computeStatutoryCreditLimitDays(
  hasWrittenAgreement: boolean,
  agreedCreditDays?: number
): number {
  if (!hasWrittenAgreement) {
    return MSME_43BH_NO_AGREEMENT_DAYS;
  }
  const n = Number(agreedCreditDays);
  if (!Number.isFinite(n) || n <= 0) {
    return MSME_43BH_WRITTEN_AGREEMENT_DAYS;
  }
  return Math.min(MSME_43BH_WRITTEN_AGREEMENT_DAYS, Math.max(1, Math.floor(n)));
}

/**
 * Extracts a normalized, backward-compatible MSME Udyam profile from any ledger master.
 */
export function extractPartyMsmeProfile(
  ledger: AnkeLedgerMasterRecord | null | undefined
): AnkePartyMsmeProfile {
  if (!ledger) {
    return {
      udyamNumber: '',
      msmeCategory: 'NONE',
      msmeActivity: 'MANUFACTURING',
      hasWrittenAgreement: false,
      agreedCreditDays: MSME_43BH_NO_AGREEMENT_DAYS,
    };
  }

  const raw = ledger as Record<string, unknown>;
  const udyamNumber = String(ledger.udyamNumber || ledger.msmeUdyamNo || '')
    .trim()
    .toUpperCase();
  const msmeCategory = normalizeMsmeComplianceCategory(ledger.msmeCategory);
  const msmeActivity = normalizeMsmeActivity(raw.msmeActivity ?? 'MANUFACTURING');
  const hasWrittenAgreement = Boolean(
    ledger.hasWrittenAgreement ?? ledger.msmeHasWrittenAgreement
  );
  const fallbackAgreed =
    typeof ledger.agreedCreditDays === 'number' && ledger.agreedCreditDays > 0
      ? ledger.agreedCreditDays
      : hasWrittenAgreement && typeof ledger.creditPeriodDays === 'number' && ledger.creditPeriodDays > 0
      ? ledger.creditPeriodDays
      : hasWrittenAgreement
      ? MSME_43BH_WRITTEN_AGREEMENT_DAYS
      : MSME_43BH_NO_AGREEMENT_DAYS;

  const agreedCreditDays = computeStatutoryCreditLimitDays(hasWrittenAgreement, fallbackAgreed);

  return {
    udyamNumber,
    msmeCategory,
    msmeActivity,
    hasWrittenAgreement,
    agreedCreditDays,
  };
}

/**
 * Strict Income Tax Section 43B(h) applicability predicate:
 * Applies ONLY to `MICRO` and `SMALL` enterprises engaged in `MANUFACTURING` or `SERVICES`.
 * Strictly excludes `MEDIUM` enterprises, `NONE`, and `TRADING_ONLY` entities.
 */
export function isSection43BhApplicable(
  input:
    | AnkePartyMsmeProfile
    | AnkeLedgerMasterRecord
    | {
        msmeCategory?: unknown;
        msmeActivity?: unknown;
      }
    | null
    | undefined
): boolean {
  if (!input) return false;
  const cat = normalizeMsmeComplianceCategory(
    (input as Record<string, unknown>).msmeCategory
  );
  if (cat !== 'MICRO' && cat !== 'SMALL') return false;

  const actRaw = (input as Record<string, unknown>).msmeActivity;
  const act = normalizeMsmeActivity(actRaw ?? 'MANUFACTURING');
  return act === 'MANUFACTURING' || act === 'SERVICES';
}

/**
 * Validates and persists a supplier's MSME Udyam classification directly inside
 * AES-256 encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`.
 */
export async function updatePartyMsmeProfile(
  companyId: string,
  ledgerId: string,
  profileInput: UpdatePartyMsmeProfileInput,
  options: UpdatePartyMsmeProfileOptions = {}
): Promise<UpdatePartyMsmeProfileResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const msmeCategory = normalizeMsmeComplianceCategory(profileInput.msmeCategory);
  const msmeActivity = normalizeMsmeActivity(profileInput.msmeActivity);
  const hasWrittenAgreement = Boolean(profileInput.hasWrittenAgreement);
  const agreedCreditDays = computeStatutoryCreditLimitDays(
    hasWrittenAgreement,
    profileInput.agreedCreditDays
  );

  const udyamCheck = validateMsmeUdyamNumber(profileInput.udyamNumber ?? '');
  if (!udyamCheck.valid) {
    return {
      saved: false,
      error:
        udyamCheck.error ||
        'Udyam number must follow UDYAM-XX-00-0000000 format (e.g., UDYAM-GJ-01-0012345).',
    };
  }

  const normalizedProfile: AnkePartyMsmeProfile = {
    udyamNumber: udyamCheck.normalized,
    msmeCategory,
    msmeActivity,
    hasWrittenAgreement,
    agreedCreditDays,
  };

  const existingMasters =
    (await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) ?? null;

  const { groups, ledgers } = await loadAllLedgers(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const targetIdx = ledgers.findIndex((l) => l.id === ledgerId);
  if (targetIdx < 0) {
    return {
      saved: false,
      error: `Supplier ledger "${ledgerId}" was not found in company masters.`,
    };
  }

  const nowIso = new Date().toISOString();
  const updatedLedger: AnkeLedgerMasterRecord = {
    ...ledgers[targetIdx],
    udyamNumber: normalizedProfile.udyamNumber || undefined,
    msmeUdyamNo: normalizedProfile.udyamNumber || undefined,
    msmeCategory: toLegacyMsmeCategory(normalizedProfile.msmeCategory),
    msmeActivity: normalizedProfile.msmeActivity,
    hasWrittenAgreement: normalizedProfile.hasWrittenAgreement,
    msmeHasWrittenAgreement: normalizedProfile.hasWrittenAgreement,
    agreedCreditDays: normalizedProfile.agreedCreditDays,
    updatedAt: nowIso,
  };

  const nextLedgers = [...ledgers];
  nextLedgers[targetIdx] = updatedLedger;

  const nextMasters: AnkeMastersFile = {
    ...(existingMasters ?? {
      schemaVersion: 1,
      companyId: safeId,
      updatedAt: nowIso,
      groups,
      ledgers: nextLedgers,
      costCenters: [],
      priceLists: [],
      taxSlabs: [],
    }),
    companyId: safeId,
    updatedAt: nowIso,
    groups: existingMasters?.groups?.length ? existingMasters.groups : groups,
    ledgers: nextLedgers,
  };

  await vault.saveVaultPartition<AnkeMastersFile>(safeId, 'masters', nextMasters, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  return {
    saved: true,
    ledger: updatedLedger,
    profile: normalizedProfile,
  };
}

// ============================================================================
// 4. Section 43B(h) 15/45-Day Payment Tracker & Year-End Disallowance Engine
// ============================================================================

interface ReconstructedPayableBill {
  refKey: string;
  refName: string;
  billDate: string;
  originalPaise: number;
  sourceVoucherId?: string;
  sourceVoucherNo: string;
  sourceVoucherType: string;
  events: AnkeSection43BhSettlementEvent[];
}

function reconstructSupplierPayableBills(params: {
  ledgerId: string;
  ledgerName: string;
  openingBillReferences: readonly Record<string, unknown>[];
  eligibleVouchers: readonly AnkeVoucherRecord[];
  fyStartDate: string;
  fyEndDate: string;
  asOfDate: string;
}): ReconstructedPayableBill[] {
  const targetId = String(params.ledgerId || '').trim();
  const targetNameKey = normalizeKey(params.ledgerName);

  const matchesParty = (entryLedgerId?: string, entryLedgerName?: string): boolean => {
    if (targetId && entryLedgerId && entryLedgerId === targetId) return true;
    if (targetNameKey && entryLedgerName && normalizeKey(entryLedgerName) === targetNameKey) {
      return true;
    }
    return false;
  };

  interface RawEvent {
    refKey: string;
    refName: string;
    date: string;
    orderSeq: number;
    voucherId?: string;
    voucherNo: string;
    voucherType: string;
    refType: 'Opening' | 'New Ref' | 'Agst Ref';
    side: AnkeEntrySide;
    amountPaise: number;
    narration?: string;
  }

  const rawByRef = new Map<string, RawEvent[]>();
  let seq = 0;

  // 1. Opening / Carried-Forward Payable Bills (`side === 'Cr'`)
  for (const rawRef of params.openingBillReferences) {
    if (!rawRef || typeof rawRef !== 'object') continue;
    if (!matchesParty(String(rawRef.ledgerId || ''), String(rawRef.ledgerName || ''))) continue;

    const rawType = normalizeBillRefType(rawRef.refType) ?? 'New Ref';
    if (rawType !== 'New Ref') continue;

    const side: AnkeEntrySide = rawRef.side === 'Cr' ? 'Cr' : 'Dr';
    if (side !== 'Cr') continue;

    const refName = String(rawRef.refName || rawRef.name || '').trim();
    if (!refName) continue;
    const paise = toPaise(Math.abs(Number(rawRef.pendingAmount ?? rawRef.amount ?? 0)));
    if (paise <= 0) continue;

    const billDate = normalizeIsoDate(rawRef.billDate ?? rawRef.date, params.fyStartDate);
    if (billDate > params.asOfDate) continue;

    const refKey = normalizeKey(refName);
    const list = rawByRef.get(refKey) ?? [];
    list.push({
      refKey,
      refName,
      date: billDate,
      orderSeq: seq++,
      voucherNo: refName,
      voucherType: 'Opening Balance',
      refType: 'Opening',
      side: 'Cr',
      amountPaise: paise,
      narration: 'Carried-forward opening supplier bill',
    });
    rawByRef.set(refKey, list);
  }

  // 2. Chronological Finalized Vouchers (Current FY + Optional Next-FY April Settlements)
  const sortedVouchers = [...params.eligibleVouchers].sort((a, b) => {
    const da = normalizeIsoDate(a.date, params.asOfDate);
    const db = normalizeIsoDate(b.date, params.asOfDate);
    if (da !== db) return da.localeCompare(db);
    return String(a.voucherNo || a.invoiceNo || a.id || '').localeCompare(
      String(b.voucherNo || b.invoiceNo || b.id || '')
    );
  });

  for (const vch of sortedVouchers) {
    if (!Array.isArray(vch.entries)) continue;
    const vchDate = normalizeIsoDate(vch.date, params.asOfDate);
    if (vchDate > params.asOfDate) continue;

    const vchNo =
      String(vch.voucherNo || vch.invoiceNo || vch.number || vch.id || '').trim() || vch.id;
    const vchType = String(vch.voucherType || vch.type || 'Journal').trim() || 'Journal';
    const narration = String((vch as Record<string, unknown>).narration || '').trim() || undefined;

    for (const entry of vch.entries) {
      if (!entry) continue;
      if (!matchesParty(entry.ledgerId, entry.ledgerName)) continue;

      const entrySide: AnkeEntrySide = entry.side === 'Cr' ? 'Cr' : 'Dr';
      const rawAllocs = Array.isArray((entry as Record<string, unknown>).billAllocations)
        ? ((entry as Record<string, unknown>).billAllocations as Record<string, unknown>[])
        : [];

      if (rawAllocs.length > 0) {
        for (const alloc of rawAllocs) {
          if (!alloc || typeof alloc !== 'object') continue;
          const refType = normalizeBillRefType(alloc.refType);
          if (refType !== 'New Ref' && refType !== 'Agst Ref') continue;

          const allocPaise = toPaise(Math.abs(Number(alloc.amount) || 0));
          if (allocPaise <= 0) continue;

          const refName = String(alloc.refName ?? vchNo).trim();
          if (!refName) continue;

          const allocSide: AnkeEntrySide =
            alloc.side === 'Cr' ? 'Cr' : alloc.side === 'Dr' ? 'Dr' : entrySide;
          const eventDate =
            refType === 'New Ref'
              ? normalizeIsoDate(alloc.billDate ?? vchDate, vchDate)
              : vchDate;

          // Do not originate brand-new next-FY bills when auditing the active FY
          if (refType === 'New Ref' && eventDate > params.fyEndDate) continue;

          const refKey = normalizeKey(refName);
          const list = rawByRef.get(refKey) ?? [];

          // Only track payable (`Cr`) originated bills
          if (refType === 'New Ref' && allocSide !== 'Cr' && list.length === 0) continue;

          list.push({
            refKey,
            refName,
            date: eventDate,
            orderSeq: seq++,
            voucherId: vch.id,
            voucherNo: vchNo,
            voucherType: vchType,
            refType,
            side: allocSide,
            amountPaise: allocPaise,
            narration,
          });
          rawByRef.set(refKey, list);
        }
      } else if (entry.billRef && String(entry.billRef).trim()) {
        const refName = String(entry.billRef).trim();
        const paise = toPaise(Math.abs(Number(entry.amount) || 0));
        if (paise <= 0) continue;

        const refKey = normalizeKey(refName);
        const list = rawByRef.get(refKey) ?? [];
        const isFirst = list.length === 0;
        if (isFirst && (entrySide !== 'Cr' || vchDate > params.fyEndDate)) continue;

        list.push({
          refKey,
          refName,
          date: vchDate,
          orderSeq: seq++,
          voucherId: vch.id,
          voucherNo: vchNo,
          voucherType: vchType,
          refType: isFirst ? 'New Ref' : 'Agst Ref',
          side: entrySide,
          amountPaise: paise,
          narration,
        });
        rawByRef.set(refKey, list);
      }
    }
  }

  // 3. Emit Reconstructed Payable Bills with Full Running Settlement Trails
  const result: ReconstructedPayableBill[] = [];

  for (const [refKey, rawEvents] of rawByRef.entries()) {
    rawEvents.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const rank = (t: RawEvent['refType']) => (t === 'Opening' ? 0 : t === 'New Ref' ? 1 : 2);
      const diff = rank(a.refType) - rank(b.refType);
      if (diff !== 0) return diff;
      return a.orderSeq - b.orderSeq;
    });

    const firstCredit = rawEvents.find((e) => e.side === 'Cr');
    if (!firstCredit) continue;

    let runningPaise = 0;
    let originalPaise = 0;
    const finalized: AnkeSection43BhSettlementEvent[] = [];

    for (let i = 0; i < rawEvents.length; i++) {
      const ev = rawEvents[i];
      const effect: 'INCREASE' | 'SETTLEMENT' = ev.side === 'Cr' ? 'INCREASE' : 'SETTLEMENT';
      if (effect === 'INCREASE') {
        runningPaise += ev.amountPaise;
        originalPaise += ev.amountPaise;
      } else {
        runningPaise = Math.max(0, runningPaise - ev.amountPaise);
      }

      finalized.push({
        eventId: `${refKey}::${i}::${ev.voucherId || 'open'}`,
        date: ev.date,
        voucherId: ev.voucherId,
        voucherNo: ev.voucherNo,
        voucherType: ev.voucherType,
        refType: ev.refType,
        side: ev.side,
        amount: fromPaise(ev.amountPaise),
        amountPaise: ev.amountPaise,
        effect,
        runningPending: fromPaise(runningPaise),
        runningPendingPaise: runningPaise,
        narration: ev.narration,
      });
    }

    if (originalPaise <= 0) continue;

    result.push({
      refKey,
      refName: firstCredit.refName,
      billDate: firstCredit.date,
      originalPaise,
      sourceVoucherId: firstCredit.voucherId,
      sourceVoucherNo: firstCredit.voucherNo,
      sourceVoucherType: firstCredit.voucherType,
      events: finalized,
    });
  }

  return result;
}

function getPendingAsOfDate(
  events: readonly AnkeSection43BhSettlementEvent[],
  cutoffDate: string
): number {
  let pending = 0;
  for (const ev of events) {
    if (ev.date > cutoffDate) break;
    if (ev.effect === 'INCREASE') pending += ev.amountPaise;
    else pending = Math.max(0, pending - ev.amountPaise);
  }
  return pending;
}

/**
 * Pure, deterministic Income Tax Section 43B(h) compliance & year-end disallowance calculator.
 */
export function computeSection43BhComplianceReport(
  params: ComputeSection43BhParams
): AnkeSection43BhComplianceReport {
  const todayIso = getLocalTodayIso();
  const baseDate = normalizeIsoDate(params.asOfDate, todayIso);
  const fyResolved = params.fyKey
    ? resolveFyDateBounds(params.fyKey)
    : resolveFyDateBounds(resolveIndianFyFromIsoDate(baseDate).fyKey);

  const asOfDate = normalizeIsoDate(params.asOfDate, todayIso);
  const fromDate = normalizeIsoDate(params.fromDate, fyResolved.fyStartDate);
  const toDate = normalizeIsoDate(params.toDate, fyResolved.fyEndDate);

  // Merge active FY vouchers + optional next-FY April/May settlement vouchers
  const combinedInputVouchers: AnkeVoucherRecord[] = [
    ...params.vouchers,
    ...(params.nextFyVouchers ?? []),
  ];

  const eligibleVouchers: AnkeVoucherRecord[] = [];
  let excludedVoucherCount = 0;

  for (const v of combinedInputVouchers) {
    if (!v) continue;
    if (!isVoucherEligibleForSection43Bh(v)) {
      excludedVoucherCount++;
      continue;
    }
    const vDate = normalizeIsoDate(v.date, asOfDate);
    if (vDate > asOfDate) {
      excludedVoucherCount++;
      continue;
    }
    eligibleVouchers.push(v);
  }

  const globalOpeningRefs: Record<string, unknown>[] = [];
  if (Array.isArray(params.openingBillReferences)) {
    for (const ref of params.openingBillReferences) {
      if (ref && typeof ref === 'object') {
        globalOpeningRefs.push(ref);
      }
    }
  }

  let eligibleSupplierCount = 0;
  let excludedSupplierCount = 0;

  const supplierQueryNorm = normalizeKey(params.supplierQuery);
  const allRows: AnkeSection43BhBillRow[] = [];

  for (const ledger of params.ledgers) {
    if (!ledger || !ledger.id) continue;
    const profile = extractPartyMsmeProfile(ledger);
    const hasAnyMsmeTag =
      profile.msmeCategory !== 'NONE' || Boolean(profile.udyamNumber);

    if (!isSection43BhApplicable(profile)) {
      if (hasAnyMsmeTag) excludedSupplierCount++;
      continue;
    }

    eligibleSupplierCount++;
    const msmeCat = profile.msmeCategory as 'MICRO' | 'SMALL';
    const msmeAct = profile.msmeActivity as 'MANUFACTURING' | 'SERVICES';

    if (params.categoryFilter && params.categoryFilter !== 'ALL' && msmeCat !== params.categoryFilter) {
      continue;
    }

    if (supplierQueryNorm) {
      const hay = `${ledger.name} ${ledger.alias || ''} ${profile.udyamNumber} ${ledger.gstin || ''}`.toLowerCase();
      if (!hay.includes(supplierQueryNorm)) continue;
    }

    const partyOpeningRefs: Record<string, unknown>[] = [...globalOpeningRefs];
    const ledgerOpening = (ledger as Record<string, unknown>).openingBillReferences;
    if (Array.isArray(ledgerOpening)) {
      for (const b of ledgerOpening) {
        if (b && typeof b === 'object') {
          partyOpeningRefs.push({
            ledgerId: ledger.id,
            ledgerName: ledger.name,
            ...(b as Record<string, unknown>),
          });
        }
      }
    }

    // Reconcile open pending amounts with bill-by-bill-engine.ts
    const enginePending = computePartyPendingBillsFromData({
      ledgerId: ledger.id,
      ledger,
      openingBillReferences: partyOpeningRefs,
      vouchers: eligibleVouchers,
      asOfIsoDate: asOfDate,
    });
    const enginePendingByRef = new Map<string, number>();
    for (const pb of enginePending) {
      if (pb.side === 'Cr' && pb.refType === 'New Ref') {
        enginePendingByRef.set(normalizeKey(pb.refName), toPaise(pb.pendingAmount));
      }
    }

    const reconstructed = reconstructSupplierPayableBills({
      ledgerId: ledger.id,
      ledgerName: ledger.name,
      openingBillReferences: partyOpeningRefs,
      eligibleVouchers,
      fyStartDate: fyResolved.fyStartDate,
      fyEndDate: fyResolved.fyEndDate,
      asOfDate,
    });

    const statutoryLimitDays = computeStatutoryCreditLimitDays(
      profile.hasWrittenAgreement,
      profile.agreedCreditDays
    );
    const agreementLabel = profile.hasWrittenAgreement
      ? `Written (${statutoryLimitDays}d)`
      : `No Agreement (${MSME_43BH_NO_AGREEMENT_DAYS}d)`;

    for (const bill of reconstructed) {
      // Filter bill date by selected date range (Opening bills carried in before fromDate stay included if still pending or settled in FY)
      const isOpening = bill.sourceVoucherType === 'Opening Balance';
      if (!isOpening && (bill.billDate < fromDate || bill.billDate > toDate)) {
        continue;
      }

      const statutoryDueDate = calculateDueDateFromCreditDays(
        bill.billDate,
        statutoryLimitDays
      );

      const finalTrailEvent = bill.events[bill.events.length - 1];
      const trailPendingPaise = finalTrailEvent ? finalTrailEvent.runningPendingPaise : bill.originalPaise;
      const enginePendingPaise = enginePendingByRef.get(bill.refKey);
      const pendingPaise =
        enginePendingPaise !== undefined ? enginePendingPaise : trailPendingPaise;
      const settledPaise = Math.max(0, bill.originalPaise - pendingPaise);

      // Determine full settlement date (date when runningPending first hit 0)
      let actualSettlementDate: string | null = null;
      if (pendingPaise === 0) {
        for (const ev of bill.events) {
          if (ev.effect === 'SETTLEMENT' && ev.runningPendingPaise === 0) {
            actualSettlementDate = ev.date;
            break;
          }
        }
      }

      // Compute Statutory Status & Section 43B(h) Year-End Disallowance
      const pendingAtFyEndPaise = getPendingAsOfDate(bill.events, fyResolved.fyEndDate);
      const pendingAtDueDatePaise = getPendingAsOfDate(bill.events, statutoryDueDate);

      let status: AnkeSection43BhStatus;
      let statusLabel: string;
      let complianceNote: string;
      let disallowedPaise = 0;
      let projectedDisallowancePaise = 0;
      let isMarchGraceAllowed = false;
      let isPaidLateWithinSameFy = false;
      let daysRemainingOrOverdue: number;

      const dueFallsAfterFyEnd = statutoryDueDate > fyResolved.fyEndDate;
      const evaluationPastFyEnd = asOfDate >= fyResolved.fyEndDate;

      if (pendingPaise === 0 && actualSettlementDate !== null) {
        // Fully settled bill
        daysRemainingOrOverdue = diffCalendarDays(actualSettlementDate, statutoryDueDate);
        if (actualSettlementDate <= statutoryDueDate) {
          status = 'COMPLIANT_PAID_ON_TIME';
          isMarchGraceAllowed =
            bill.billDate <= fyResolved.fyEndDate &&
            actualSettlementDate > fyResolved.fyEndDate;
          statusLabel = isMarchGraceAllowed
            ? 'Compliant (April Grace)'
            : 'Compliant (Paid On Time)';
          complianceNote = isMarchGraceAllowed
            ? `Settled on ${formatDisplayDate(actualSettlementDate)} within ${statutoryLimitDays}d statutory window — allowable in FY ${fyResolved.fyKey.replace('_', '-')}.`
            : `Settled on ${formatDisplayDate(actualSettlementDate)} within ${statutoryLimitDays}d statutory deadline.`;
        } else if (actualSettlementDate <= fyResolved.fyEndDate) {
          // Paid late, but paid before 31st March of the same FY
          status = 'OVERDUE_AT_RISK';
          isPaidLateWithinSameFy = true;
          statusLabel = 'Paid Late (Same FY)';
          complianceNote = `Paid ${Math.abs(daysRemainingOrOverdue)}d past due date on ${formatDisplayDate(actualSettlementDate)} — allowable u/s 43B(h) in same FY, subject to MSMED Sec 16 interest.`;
        } else {
          // Paid after 31st March AND after statutory due date -> disallowed in FY of accrual!
          status = 'DISALLOWED_FY_END';
          disallowedPaise = dueFallsAfterFyEnd ? pendingAtDueDatePaise : pendingAtFyEndPaise;
          if (disallowedPaise <= 0) disallowedPaise = bill.originalPaise;
          projectedDisallowancePaise = disallowedPaise;
          statusLabel = 'Disallowed (FY End)';
          complianceNote = `Settled late on ${formatDisplayDate(actualSettlementDate)} after ${formatDisplayDate(statutoryDueDate)} — disallowed in FY ${fyResolved.fyKey.replace('_', '-')}, allowable on payment in next FY.`;
        }
      } else {
        // Open / Partially Unpaid bill as of `asOfDate`
        daysRemainingOrOverdue = diffCalendarDays(asOfDate, statutoryDueDate);

        const isDisallowedAtFyEnd =
          (!dueFallsAfterFyEnd && evaluationPastFyEnd && pendingAtFyEndPaise > 0) ||
          (dueFallsAfterFyEnd && asOfDate > statutoryDueDate && pendingAtDueDatePaise > 0);

        if (isDisallowedAtFyEnd) {
          status = 'DISALLOWED_FY_END';
          disallowedPaise = dueFallsAfterFyEnd ? pendingAtDueDatePaise : pendingAtFyEndPaise;
          if (disallowedPaise <= 0) disallowedPaise = pendingPaise;
          projectedDisallowancePaise = disallowedPaise;
          statusLabel = 'Disallowed (31 Mar)';
          complianceNote = dueFallsAfterFyEnd
            ? `March invoice remained unpaid past statutory deadline ${formatDisplayDate(statutoryDueDate)} — disallowed u/s 43B(h).`
            : `Overdue and unpaid on 31-Mar-${fyResolved.fyEndDate.slice(0, 4)} — disallowed u/s 43B(h) until actual payment.`;
        } else if (daysRemainingOrOverdue < 0) {
          status = 'OVERDUE_AT_RISK';
          projectedDisallowancePaise = pendingPaise;
          statusLabel = `Overdue (${Math.abs(daysRemainingOrOverdue)}d)`;
          complianceNote = `Breached ${statutoryLimitDays}d statutory window by ${Math.abs(daysRemainingOrOverdue)} day(s) — clear before 31-Mar to avoid disallowance.`;
        } else if (daysRemainingOrOverdue <= 7) {
          status = 'DUE_SOON_7_DAYS';
          statusLabel =
            daysRemainingOrOverdue === 0
              ? 'Due Today'
              : `Due in ${daysRemainingOrOverdue}d`;
          complianceNote = `Approaching ${statutoryLimitDays}d statutory deadline (${formatDisplayDate(statutoryDueDate)}).`;
        } else {
          status = 'WITHIN_DUE_WINDOW';
          statusLabel = `Within Window (${daysRemainingOrOverdue}d)`;
          complianceNote = `Within ${statutoryLimitDays}d statutory credit period (due ${formatDisplayDate(statutoryDueDate)}).`;
        }
      }

      allRows.push({
        billKey: `${ledger.id}::${bill.refKey}`,
        refName: bill.refName,
        ledgerId: ledger.id,
        ledgerName: ledger.name,
        udyamNumber: profile.udyamNumber || 'Not Provided',
        msmeCategory: msmeCat,
        msmeActivity: msmeAct,
        hasWrittenAgreement: profile.hasWrittenAgreement,
        statutoryLimitDays,
        agreementLabel,
        billDate: bill.billDate,
        statutoryDueDate,
        actualSettlementDate,
        originalAmount: fromPaise(bill.originalPaise),
        originalPaise: bill.originalPaise,
        settledAmount: fromPaise(settledPaise),
        settledPaise,
        pendingAmount: fromPaise(pendingPaise),
        pendingPaise,
        disallowedAmount: fromPaise(disallowedPaise),
        disallowedPaise,
        projectedDisallowanceAmount: fromPaise(projectedDisallowancePaise),
        projectedDisallowancePaise,
        daysRemainingOrOverdue,
        status,
        statusLabel,
        complianceNote,
        isMarchGraceAllowed,
        isPaidLateWithinSameFy,
        sourceVoucherId: bill.sourceVoucherId,
        sourceVoucherNo: bill.sourceVoucherNo,
        sourceVoucherType: bill.sourceVoucherType,
        settlementTrail: bill.events,
      });
    }
  }

  // Sort highest-risk bills first: Disallowed -> Overdue -> Due Soon -> Within Window -> Compliant Paid
  const severityRank: Record<AnkeSection43BhStatus, number> = {
    DISALLOWED_FY_END: 0,
    OVERDUE_AT_RISK: 1,
    DUE_SOON_7_DAYS: 2,
    WITHIN_DUE_WINDOW: 3,
    COMPLIANT_PAID_ON_TIME: 4,
  };

  allRows.sort((a, b) => {
    const rDiff = severityRank[a.status] - severityRank[b.status];
    if (rDiff !== 0) return rDiff;
    const dueDiff = a.statutoryDueDate.localeCompare(b.statutoryDueDate);
    if (dueDiff !== 0) return dueDiff;
    return a.refName.localeCompare(b.refName);
  });

  // Compute KPI Summary across all eligible MSME bills (before status view filter so KPI cards stay anchored)
  let totalMsmePayablesPaise = 0;
  let dueWithin7DaysPaise = 0;
  let dueWithin7DaysCount = 0;
  let breachedPaise = 0;
  let breachedCount = 0;
  let projectedDisallowancePaise = 0;
  let disallowedFyEndCount = 0;
  let compliantPaidCount = 0;

  for (const row of allRows) {
    totalMsmePayablesPaise += row.pendingPaise;
    if (row.status === 'DUE_SOON_7_DAYS') {
      dueWithin7DaysPaise += row.pendingPaise;
      dueWithin7DaysCount++;
    } else if (row.status === 'OVERDUE_AT_RISK') {
      breachedPaise += row.pendingPaise;
      breachedCount++;
      projectedDisallowancePaise += row.projectedDisallowancePaise;
    } else if (row.status === 'DISALLOWED_FY_END') {
      breachedPaise += row.pendingPaise;
      breachedCount++;
      disallowedFyEndCount++;
      projectedDisallowancePaise += row.projectedDisallowancePaise;
    } else if (row.status === 'COMPLIANT_PAID_ON_TIME') {
      compliantPaidCount++;
    }
  }

  // Apply Status Preset Filter to visible table rows
  const filterPreset = params.statusFilter ?? 'ALL';
  const filteredBills = allRows.filter((row) => {
    if (filterPreset === 'DUE_SOON_7_DAYS') return row.status === 'DUE_SOON_7_DAYS';
    if (filterPreset === 'OVERDUE_BREACHED') {
      return row.status === 'OVERDUE_AT_RISK' || row.status === 'DISALLOWED_FY_END';
    }
    if (filterPreset === 'DISALLOWED_FY_END') {
      return row.status === 'DISALLOWED_FY_END' || row.projectedDisallowancePaise > 0;
    }
    if (filterPreset === 'COMPLIANT_PAID') return row.status === 'COMPLIANT_PAID_ON_TIME';
    return true;
  });

  return {
    fyKey: fyResolved.fyKey,
    fyStartDate: fyResolved.fyStartDate,
    fyEndDate: fyResolved.fyEndDate,
    fromDate,
    toDate,
    asOfDate,
    bills: filteredBills,
    kpi: {
      totalMsmePayables: fromPaise(totalMsmePayablesPaise),
      totalMsmePayablesPaise,
      dueWithin7DaysAmount: fromPaise(dueWithin7DaysPaise),
      dueWithin7DaysPaise,
      dueWithin7DaysCount,
      breachedAmount: fromPaise(breachedPaise),
      breachedPaise,
      breachedCount,
      projectedDisallowanceAmount: fromPaise(projectedDisallowancePaise),
      projectedDisallowancePaise,
      disallowedFyEndCount,
      compliantPaidCount,
      totalTrackedBills: allRows.length,
      eligibleSupplierCount,
      excludedSupplierCount,
    },
    eligibleVoucherCount: eligibleVouchers.length,
    excludedVoucherCount,
  };
}

// ============================================================================
// 5. Encrypted Vault Loader (`loadSection43BhVaultData`)
// ============================================================================

export async function loadSection43BhVaultData(
  companyId: string,
  options: LoadSection43BhOptions = {}
): Promise<{
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
  nextFyVouchers: AnkeVoucherRecord[];
  openingBillReferences: Record<string, unknown>[];
  fyKey: string;
  asOfDate: string;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const asOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(asOfDate).fyKey;
  const bounds = resolveFyDateBounds(fyKey);

  const [{ ledgers }, currentVouchersFile, nextFyVouchersFile] = await Promise.all([
    loadAllLedgers(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: bounds.fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }),
    vault
      .loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
        fy: bounds.nextFyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      })
      .catch(() => null),
  ]);

  const vouchers: AnkeVoucherRecord[] = Array.isArray(currentVouchersFile?.vouchers)
    ? (currentVouchersFile.vouchers as AnkeVoucherRecord[])
    : [];
  const nextFyVouchers: AnkeVoucherRecord[] = Array.isArray(nextFyVouchersFile?.vouchers)
    ? (nextFyVouchersFile.vouchers as AnkeVoucherRecord[])
    : [];
  const openingBillReferences: Record<string, unknown>[] = Array.isArray(
    currentVouchersFile?.billReferences
  )
    ? (currentVouchersFile.billReferences as Record<string, unknown>[])
    : [];

  return {
    ledgers,
    vouchers,
    nextFyVouchers,
    openingBillReferences,
    fyKey: bounds.fyKey,
    asOfDate,
  };
}

// ============================================================================
// 6. Sanitized Audit CSV Export Builder (Formula Injection Neutralized)
// ============================================================================

export function buildSection43BhAuditCsv(
  report: AnkeSection43BhComplianceReport,
  companyName = 'Anke Cloud OS Company'
): string {
  const lines: string[] = [];
  lines.push(
    [
      companyName,
      'Income Tax Section 43B(h) MSME Payment Compliance Schedule',
      `FY ${report.fyKey.replace('_', '-')}`,
      `As On ${formatDisplayDate(report.asOfDate)}`,
    ]
      .map(sanitizeMsmeCsvCell)
      .join(',')
  );

  lines.push(
    [
      'Bill / Acceptance Date',
      'Ref. No.',
      'Supplier Name',
      'Udyam Registration No.',
      'MSME Category',
      'Enterprise Activity',
      'Agreement Type',
      'Statutory Due Date',
      'Actual Settlement Date',
      'Invoice Amount (INR)',
      'Settled Amount (INR)',
      'Pending Amount (INR)',
      'Days Remaining / Overdue',
      'Section 43B(h) Status',
      'Projected Disallowance (INR)',
      'Audit Remarks',
    ]
      .map(sanitizeMsmeCsvCell)
      .join(',')
  );

  for (const row of report.bills) {
    lines.push(
      [
        formatDisplayDate(row.billDate),
        row.refName,
        row.ledgerName,
        row.udyamNumber,
        row.msmeCategory,
        row.msmeActivity,
        row.agreementLabel,
        formatDisplayDate(row.statutoryDueDate),
        row.actualSettlementDate ? formatDisplayDate(row.actualSettlementDate) : 'Unpaid',
        row.originalAmount.toFixed(2),
        row.settledAmount.toFixed(2),
        row.pendingAmount.toFixed(2),
        String(row.daysRemainingOrOverdue),
        row.status,
        row.projectedDisallowanceAmount.toFixed(2),
        row.complianceNote,
      ]
        .map(sanitizeMsmeCsvCell)
        .join(',')
    );
  }

  lines.push(
    [
      'Grand Total',
      `${report.bills.length} Bill(s)`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      report.kpi.totalMsmePayables.toFixed(2),
      '',
      `${report.kpi.breachedCount} Breached / ${report.kpi.disallowedFyEndCount} Disallowed`,
      report.kpi.projectedDisallowanceAmount.toFixed(2),
      '',
    ]
      .map(sanitizeMsmeCsvCell)
      .join(',')
  );

  return lines.join('\r\n');
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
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
// 7. Full-Width Interactive UI (`openSection43BhComplianceScreen`)
// ============================================================================

export async function openSection43BhComplianceScreen(
  container: HTMLElement,
  options: OpenSection43BhScreenOptions
): Promise<AnkeSection43BhScreenHandle> {
  const companyId = normalizeCompanyId(options.companyId);
  const companyName = options.companyName || 'Anke Cloud OS Company';

  let activeAsOfDate = normalizeIsoDate(options.asOfDate, getLocalTodayIso());
  let activeFyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(activeAsOfDate).fyKey;
  let bounds = resolveFyDateBounds(activeFyKey);
  let activeFromDate = normalizeIsoDate(options.fromDate, bounds.fyStartDate);
  let activeToDate = normalizeIsoDate(options.toDate, bounds.fyEndDate);

  let statusFilter: AnkeMsmeFilterPreset = 'ALL';
  let categoryFilter: AnkeMsmeCategoryFilter = 'ALL';
  let supplierQuery = '';

  let showDateBar = false;
  let showFyBar = false;
  let isFilterDrawerOpen = false;
  let activeTrailBill: AnkeSection43BhBillRow | null = null;
  let activeTrailFocusIdx = 0;
  let quickEditLedgerId: string | null = null;
  let highlightedBillIndex = 0;

  let cachedLedgers: AnkeLedgerMasterRecord[] = [];
  let cachedVouchers: AnkeVoucherRecord[] = [];
  let cachedNextFyVouchers: AnkeVoucherRecord[] = [];
  let cachedOpeningRefs: Record<string, unknown>[] = [];
  let currentReport: AnkeSection43BhComplianceReport | null = null;

  let shellHandles: AnkeShellHandles | null = null;
  let tableHandle: AnkeVirtualTableHandle<unknown> | null = null;
  let keyboardHandle: AnkeKeyboardController | null = null;
  let drawerEl: HTMLElement | null = null;
  let unmountDrawerCleanup: (() => void) | null = null;
  let destroyed = false;

  const formatAmt = (n: number): string => formatInrAmount(n);

  async function fetchVaultData(): Promise<void> {
    if (options.preloadedLedgers && options.preloadedVouchers) {
      cachedLedgers = [...options.preloadedLedgers];
      cachedVouchers = [...options.preloadedVouchers];
      cachedNextFyVouchers = options.preloadedNextFyVouchers
        ? [...options.preloadedNextFyVouchers]
        : [];
      cachedOpeningRefs = options.preloadedOpeningBillReferences
        ? [...options.preloadedOpeningBillReferences]
        : [];
      return;
    }

    const loaded = await loadSection43BhVaultData(companyId, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      fyKey: activeFyKey,
      asOfDate: activeAsOfDate,
    });
    cachedLedgers = loaded.ledgers;
    cachedVouchers = loaded.vouchers;
    cachedNextFyVouchers = loaded.nextFyVouchers;
    cachedOpeningRefs = loaded.openingBillReferences;
    activeFyKey = loaded.fyKey;
    bounds = resolveFyDateBounds(activeFyKey);
  }

  function recomputeReport(): AnkeSection43BhComplianceReport {
    currentReport = computeSection43BhComplianceReport({
      ledgers: cachedLedgers,
      vouchers: cachedVouchers,
      nextFyVouchers: cachedNextFyVouchers,
      openingBillReferences: cachedOpeningRefs,
      fyKey: activeFyKey,
      fromDate: activeFromDate,
      toDate: activeToDate,
      asOfDate: activeAsOfDate,
      statusFilter,
      categoryFilter,
      supplierQuery,
    });
    return currentReport;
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
      const firstInput = drawerEl.querySelector<HTMLElement>('input, button');
      firstInput?.focus();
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
    panel.className = 'anke-msme-drawer is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'MSME Section 43B(h) Filters');
    panel.setAttribute('aria-hidden', 'true');
    drawerEl = panel;
    unmountDrawerCleanup = mountAnkeMagicRailDrawer(panel, container);
  }

  function renderFilterDrawerContent(): void {
    if (!drawerEl) return;

    drawerEl.innerHTML = `
      <div class="anke-msme-drawer-head">
        <div>
          <div class="anke-msme-drawer-kicker">SECTION 43B(h) FILTERS</div>
          <h3 class="anke-msme-drawer-title">MSME Compliance</h3>
        </div>
        <button type="button" class="anke-msme-drawer-close" data-msme-drawer="close" title="Close (Esc)">✕</button>
      </div>

      <div class="anke-msme-drawer-body">
        <div class="anke-msme-field">
          <label class="anke-msme-label" for="anke-msme-search">Supplier / Udyam Search</label>
          <input
            id="anke-msme-search"
            type="text"
            class="anke-msme-input"
            placeholder="Search supplier or UDYAM..."
            value="${escapeAnkeHtml(supplierQuery)}"
            data-msme-drawer="supplier-query"
          />
        </div>

        <div class="anke-msme-field">
          <span class="anke-msme-label">Compliance Status Filter</span>
          <div class="anke-msme-filter-stack">
            <button type="button" class="anke-msme-filter-btn ${statusFilter === 'ALL' ? 'is-active' : ''}" data-msme-status="ALL">All MSME Bills</button>
            <button type="button" class="anke-msme-filter-btn ${statusFilter === 'DUE_SOON_7_DAYS' ? 'is-active' : ''}" data-msme-status="DUE_SOON_7_DAYS">Due Within 7 Days</button>
            <button type="button" class="anke-msme-filter-btn ${statusFilter === 'OVERDUE_BREACHED' ? 'is-active' : ''}" data-msme-status="OVERDUE_BREACHED">Overdue / Breached</button>
            <button type="button" class="anke-msme-filter-btn ${statusFilter === 'DISALLOWED_FY_END' ? 'is-active' : ''}" data-msme-status="DISALLOWED_FY_END">31st March Disallowance Risk</button>
            <button type="button" class="anke-msme-filter-btn ${statusFilter === 'COMPLIANT_PAID' ? 'is-active' : ''}" data-msme-status="COMPLIANT_PAID">Compliant (Paid On Time)</button>
          </div>
        </div>

        <div class="anke-msme-field">
          <span class="anke-msme-label">Enterprise Category</span>
          <div class="anke-msme-seg-3">
            <button type="button" class="anke-msme-seg-btn ${categoryFilter === 'ALL' ? 'is-active' : ''}" data-msme-cat="ALL">All</button>
            <button type="button" class="anke-msme-seg-btn ${categoryFilter === 'MICRO' ? 'is-active' : ''}" data-msme-cat="MICRO">Micro Only</button>
            <button type="button" class="anke-msme-seg-btn ${categoryFilter === 'SMALL' ? 'is-active' : ''}" data-msme-cat="SMALL">Small Only</button>
          </div>
        </div>
      </div>

      <div class="anke-msme-drawer-foot">
        <button type="button" class="anke-msme-reset-btn" data-msme-drawer="reset">Reset</button>
        <button type="button" class="anke-msme-done-btn" data-msme-drawer="close">Done</button>
      </div>
    `;

    drawerEl.querySelectorAll<HTMLElement>('[data-msme-drawer="close"]').forEach((btn) => {
      btn.addEventListener('click', () => closeFilterDrawer());
    });

    const searchInput = drawerEl.querySelector<HTMLInputElement>(
      '[data-msme-drawer="supplier-query"]'
    );
    searchInput?.addEventListener('input', () => {
      supplierQuery = searchInput.value;
      renderWorkspace();
    });

    drawerEl.querySelectorAll<HTMLElement>('[data-msme-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = (btn.dataset.msmeStatus as AnkeMsmeFilterPreset) || 'ALL';
        renderWorkspace();
        renderFilterDrawerContent();
      });
    });

    drawerEl.querySelectorAll<HTMLElement>('[data-msme-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        categoryFilter = (btn.dataset.msmeCat as AnkeMsmeCategoryFilter) || 'ALL';
        renderWorkspace();
        renderFilterDrawerContent();
      });
    });

    drawerEl.querySelector<HTMLElement>('[data-msme-drawer="reset"]')?.addEventListener('click', () => {
      statusFilter = 'ALL';
      categoryFilter = 'ALL';
      supplierQuery = '';
      renderWorkspace();
      renderFilterDrawerContent();
      showToast('MSME compliance filters reset.', 'info', 2000);
    });
  }

  function exportAuditCsv(): string {
    const report = currentReport ?? recomputeReport();
    const csv = buildSection43BhAuditCsv(report, companyName);
    triggerCsvDownload(`msme-43bh-compliance-${report.fyKey}-${report.asOfDate}.csv`, csv);
    showToast(
      `Exported Section 43B(h) Audit CSV (${report.bills.length} MSME bill${report.bills.length === 1 ? '' : 's'}).`,
      'success',
      2000
    );
    return csv;
  }

  function doPrintA4(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    showToast('Prepared A4 Audit Print view for Section 43B(h).', 'info', 2000);
  }

  function openQuickEditForSupplier(ledgerId: string): void {
    if (!ledgerId) return;
    quickEditLedgerId = ledgerId;
    activeTrailBill = null;
    renderWorkspace();
  }

  function triggerQuickEditForCurrentSupplier(): void {
    const report = currentReport ?? recomputeReport();
    if (activeTrailBill) {
      openQuickEditForSupplier(activeTrailBill.ledgerId);
      return;
    }
    const targetBill = report.bills[highlightedBillIndex] ?? report.bills[0];
    if (targetBill) {
      openQuickEditForSupplier(targetBill.ledgerId);
      return;
    }
    const firstCreditor = cachedLedgers.find(
      (l) => l.group.toLowerCase().includes('creditor') || l.openingType === 'Cr'
    );
    if (firstCreditor) {
      openQuickEditForSupplier(firstCreditor.id);
    } else {
      showToast('No supplier ledger available to edit Udyam details.', 'warning', 2000);
    }
  }

  function handleStepBack(): void {
    if (isFilterDrawerOpen) {
      closeFilterDrawer();
      return;
    }
    if (quickEditLedgerId) {
      quickEditLedgerId = null;
      renderWorkspace();
      return;
    }
    if (showDateBar) {
      showDateBar = false;
      renderWorkspace();
      return;
    }
    if (showFyBar) {
      showFyBar = false;
      renderWorkspace();
      return;
    }
    if (activeTrailBill) {
      activeTrailBill = null;
      renderWorkspace();
      return;
    }
    options.onEscape?.();
  }

  function syncMagicRailActions(): void {
    const actions: AnkeMagicRailAction[] = [
      {
        id: 'msme-rail-ctrlf',
        shortcut: 'Ctrl+F',
        label: 'Filter MSME',
        active: isFilterDrawerOpen,
        onClick: () => toggleFilterDrawer(),
      },
      {
        id: 'msme-rail-alte',
        shortcut: 'Alt+E',
        label: 'Edit Udyam',
        active: Boolean(quickEditLedgerId),
        onClick: () => triggerQuickEditForCurrentSupplier(),
      },
      {
        id: 'msme-rail-f2',
        shortcut: 'F2',
        label: 'Date Range',
        active: showDateBar,
        onClick: () => {
          showDateBar = !showDateBar;
          showFyBar = false;
          renderWorkspace();
        },
      },
      {
        id: 'msme-rail-altf2',
        shortcut: 'Alt+F2',
        label: 'Switch FY',
        active: showFyBar,
        onClick: () => {
          showFyBar = !showFyBar;
          showDateBar = false;
          renderWorkspace();
        },
      },
      {
        id: 'msme-rail-csv',
        shortcut: 'Alt+X',
        label: 'Audit CSV',
        onClick: () => exportAuditCsv(),
      },
      {
        id: 'msme-rail-ctrlp',
        shortcut: 'Ctrl+P',
        label: 'Print A4',
        onClick: () => doPrintA4(),
      },
      {
        id: 'msme-rail-esc',
        shortcut: 'Esc',
        label: 'Back / Close',
        onClick: () => handleStepBack(),
      },
    ];

    setAnkeMagicRailReportActions('MSME 43B(h)', actions);
  }

  function renderQuickEditUdyamPanel(host: HTMLElement, ledger: AnkeLedgerMasterRecord): void {
    const profile = extractPartyMsmeProfile(ledger);
    const panel = document.createElement('section');
    panel.className = 'anke-msme-edit-card';
    panel.setAttribute('aria-label', `Edit MSME Udyam Profile for ${ledger.name}`);

    panel.innerHTML = `
      <div class="anke-msme-edit-head">
        <div>
          <div class="anke-msme-edit-kicker">QUICK-EDIT PARTY MSME PROFILE (Alt+E)</div>
          <h3 class="anke-msme-edit-title">${escapeAnkeHtml(ledger.name)}</h3>
        </div>
        <button type="button" class="anke-msme-btn" data-msme-edit="cancel">Cancel (Esc)</button>
      </div>

      <form class="anke-msme-edit-form" data-msme-edit-form>
        <div class="anke-msme-edit-grid">
          <div class="anke-msme-field">
            <label class="anke-msme-label" for="anke-msme-ed-udyam">Udyam Registration Number</label>
            <input
              id="anke-msme-ed-udyam"
              type="text"
              class="anke-msme-input"
              placeholder="UDYAM-GJ-01-0012345"
              value="${escapeAnkeHtml(profile.udyamNumber)}"
              data-msme-ed="udyamNumber"
            />
            <span class="anke-msme-hint">Format: UDYAM-XX-00-0000000</span>
          </div>

          <div class="anke-msme-field">
            <label class="anke-msme-label" for="anke-msme-ed-cat">MSME Category</label>
            <select id="anke-msme-ed-cat" class="anke-msme-input" data-msme-ed="msmeCategory">
              <option value="MICRO" ${profile.msmeCategory === 'MICRO' ? 'selected' : ''}>Micro Enterprise (43B(h) Covered)</option>
              <option value="SMALL" ${profile.msmeCategory === 'SMALL' ? 'selected' : ''}>Small Enterprise (43B(h) Covered)</option>
              <option value="MEDIUM" ${profile.msmeCategory === 'MEDIUM' ? 'selected' : ''}>Medium Enterprise (Exempt)</option>
              <option value="NONE" ${profile.msmeCategory === 'NONE' ? 'selected' : ''}>None / Non-MSME (Exempt)</option>
            </select>
          </div>

          <div class="anke-msme-field">
            <label class="anke-msme-label" for="anke-msme-ed-act">Enterprise Activity</label>
            <select id="anke-msme-ed-act" class="anke-msme-input" data-msme-ed="msmeActivity">
              <option value="MANUFACTURING" ${profile.msmeActivity === 'MANUFACTURING' ? 'selected' : ''}>Manufacturing (43B(h) Covered)</option>
              <option value="SERVICES" ${profile.msmeActivity === 'SERVICES' ? 'selected' : ''}>Services (43B(h) Covered)</option>
              <option value="TRADING_ONLY" ${profile.msmeActivity === 'TRADING_ONLY' ? 'selected' : ''}>Trading Only (Exempt from 43B(h))</option>
            </select>
          </div>

          <div class="anke-msme-field">
            <label class="anke-msme-label" for="anke-msme-ed-days">Agreed Credit Days (MSMED Sec 15 Cap)</label>
            <input
              id="anke-msme-ed-days"
              type="number"
              min="1"
              max="45"
              class="anke-msme-input"
              value="${profile.agreedCreditDays}"
              ${profile.hasWrittenAgreement ? '' : 'disabled'}
              data-msme-ed="agreedCreditDays"
            />
            <span class="anke-msme-hint" data-msme-ed-cap-hint>
              ${profile.hasWrittenAgreement ? 'Capped at 45 days with written agreement.' : 'Strictly 15 days without written agreement.'}
            </span>
          </div>
        </div>

        <label class="anke-msme-checkbox-row">
          <input type="checkbox" ${profile.hasWrittenAgreement ? 'checked' : ''} data-msme-ed="hasWrittenAgreement" />
          <span>Written Payment Agreement Executed (allows agreed credit up to 45 days)</span>
        </label>

        <div class="anke-msme-edit-err is-hidden" data-msme-ed-err></div>

        <div class="anke-msme-edit-actions">
          <button type="submit" class="anke-msme-btn is-primary">Save MSME Profile</button>
          <button type="button" class="anke-msme-btn" data-msme-edit="cancel">Cancel</button>
        </div>
      </form>
    `;

    const agreementChk = panel.querySelector<HTMLInputElement>(
      '[data-msme-ed="hasWrittenAgreement"]'
    );
    const daysInput = panel.querySelector<HTMLInputElement>('[data-msme-ed="agreedCreditDays"]');
    const capHint = panel.querySelector<HTMLElement>('[data-msme-ed-cap-hint]');
    const errBox = panel.querySelector<HTMLElement>('[data-msme-ed-err]');

    agreementChk?.addEventListener('change', () => {
      if (!daysInput || !capHint) return;
      if (agreementChk.checked) {
        daysInput.disabled = false;
        if (Number(daysInput.value) <= 15) daysInput.value = '45';
        capHint.textContent = 'Capped at 45 days with written agreement.';
      } else {
        daysInput.disabled = true;
        daysInput.value = '15';
        capHint.textContent = 'Strictly 15 days without written agreement.';
      }
    });

    panel.querySelectorAll<HTMLElement>('[data-msme-edit="cancel"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        quickEditLedgerId = null;
        renderWorkspace();
      });
    });

    panel.querySelector<HTMLFormElement>('[data-msme-edit-form]')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const udyamVal =
        panel.querySelector<HTMLInputElement>('[data-msme-ed="udyamNumber"]')?.value ?? '';
      const catVal = (panel.querySelector<HTMLSelectElement>('[data-msme-ed="msmeCategory"]')
        ?.value || 'NONE') as AnkeMsmeComplianceCategory;
      const actVal = (panel.querySelector<HTMLSelectElement>('[data-msme-ed="msmeActivity"]')
        ?.value || 'MANUFACTURING') as AnkeMsmeEnterpriseActivity;
      const writtenVal = Boolean(agreementChk?.checked);
      const agreedVal = Number(daysInput?.value || (writtenVal ? 45 : 15));

      const udyamCheck = validateMsmeUdyamNumber(udyamVal);
      if (!udyamCheck.valid) {
        if (errBox) {
          errBox.textContent = udyamCheck.error || 'Invalid Udyam Registration Number.';
          errBox.classList.remove('is-hidden');
        }
        return;
      }

      const cappedDays = computeStatutoryCreditLimitDays(writtenVal, agreedVal);

      if (options.preloadedLedgers) {
        // Update in-memory preloaded fixture cleanly
        cachedLedgers = cachedLedgers.map((l) =>
          l.id === ledger.id
            ? {
                ...l,
                udyamNumber: udyamCheck.normalized || undefined,
                msmeUdyamNo: udyamCheck.normalized || undefined,
                msmeCategory: toLegacyMsmeCategory(catVal),
                msmeActivity: actVal,
                hasWrittenAgreement: writtenVal,
                msmeHasWrittenAgreement: writtenVal,
                agreedCreditDays: cappedDays,
              }
            : l
        );
      } else {
        const res = await updatePartyMsmeProfile(
          companyId,
          ledger.id,
          {
            udyamNumber: udyamCheck.normalized,
            msmeCategory: catVal,
            msmeActivity: actVal,
            hasWrittenAgreement: writtenVal,
            agreedCreditDays: cappedDays,
          },
          {
            vault: options.vault,
            passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          }
        );
        if (!res.saved) {
          if (errBox) {
            errBox.textContent = res.error || 'Failed to update MSME profile.';
            errBox.classList.remove('is-hidden');
          }
          return;
        }
        if (res.ledger) {
          cachedLedgers = cachedLedgers.map((l) => (l.id === ledger.id ? res.ledger! : l));
        }
      }

      quickEditLedgerId = null;
      showToast(`Updated MSME Udyam profile for ${ledger.name}.`, 'success', 2000);
      renderWorkspace();
    });

    host.appendChild(panel);
    panel.querySelector<HTMLInputElement>('#anke-msme-ed-udyam')?.focus();
  }

  function renderTrailPanel(host: HTMLElement, bill: AnkeSection43BhBillRow): void {
    const card = document.createElement('section');
    card.className = 'anke-msme-trail-card';
    card.setAttribute('aria-label', `Section 43B(h) Settlement Trail for ${bill.refName}`);

    const events = bill.settlementTrail;
    const rowsHtml =
      events.length === 0
        ? `<tr><td colspan="7" class="anke-msme-empty">No linked purchase or settlement vouchers recorded.</td></tr>`
        : events
            .map((ev, idx) => {
              const isFocused = idx === activeTrailFocusIdx;
              const isSettlement = ev.effect === 'SETTLEMENT';
              return `
                <tr class="anke-msme-trail-row ${isFocused ? 'is-focused' : ''}" data-msme-trail-idx="${idx}" tabindex="0">
                  <td class="anke-num">${escapeAnkeHtml(formatDisplayDate(ev.date))}</td>
                  <td><span class="anke-msme-ref-tag ${isSettlement ? 'is-agst' : 'is-new'}">${escapeAnkeHtml(ev.refType)}</span></td>
                  <td>${escapeAnkeHtml(ev.voucherType)}</td>
                  <td class="anke-num">${escapeAnkeHtml(ev.voucherNo)}</td>
                  <td class="anke-num">${isSettlement ? `− ${escapeAnkeHtml(formatAmt(ev.amount))}` : escapeAnkeHtml(formatAmt(ev.amount))}</td>
                  <td class="anke-num anke-msme-strong">${escapeAnkeHtml(formatAmt(ev.runningPending))} Cr</td>
                  <td>${
                    ev.voucherId && options.onOpenVoucher
                      ? `<button type="button" class="anke-msme-open-vch-btn" data-msme-open-vch="${escapeAnkeHtml(ev.voucherId)}" data-msme-open-type="${escapeAnkeHtml(ev.voucherType)}">Open Voucher</button>`
                      : `<span class="anke-msme-muted">${escapeAnkeHtml(ev.narration || 'Opening')}</span>`
                  }</td>
                </tr>
              `;
            })
            .join('');

    card.innerHTML = `
      <div class="anke-msme-trail-head">
        <div>
          <div class="anke-msme-trail-kicker">SECTION 43B(h) BILL SETTLEMENT TRAIL · ${escapeAnkeHtml(bill.ledgerName)} (${escapeAnkeHtml(bill.msmeCategory)})</div>
          <h3 class="anke-msme-trail-title">Ref. ${escapeAnkeHtml(bill.refName)} · ${escapeAnkeHtml(bill.statusLabel)}</h3>
          <div class="anke-msme-trail-meta">
            <span>Udyam: ${escapeAnkeHtml(bill.udyamNumber)}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(bill.agreementLabel)}</span>
            <span>·</span>
            <span>Statutory Due: ${escapeAnkeHtml(formatDisplayDate(bill.statutoryDueDate))}</span>
            <span>·</span>
            <span>${escapeAnkeHtml(bill.complianceNote)}</span>
          </div>
        </div>
        <div class="anke-msme-trail-actions">
          <button type="button" class="anke-msme-btn" data-msme-action="edit-supplier">Edit Udyam (Alt+E)</button>
          <button type="button" class="anke-msme-btn" data-msme-action="close-trail">Back to Tracker (Esc)</button>
        </div>
      </div>

      <div class="anke-msme-trail-table-wrap">
        <table class="anke-msme-trail-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Allocation</th>
              <th>Voucher Type</th>
              <th>Voucher No.</th>
              <th class="anke-num">Amount (₹)</th>
              <th class="anke-num">Running Pending (₹)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    card.querySelector<HTMLElement>('[data-msme-action="close-trail"]')?.addEventListener('click', () => {
      activeTrailBill = null;
      renderWorkspace();
    });
    card.querySelector<HTMLElement>('[data-msme-action="edit-supplier"]')?.addEventListener('click', () => {
      openQuickEditForSupplier(bill.ledgerId);
    });
    card.querySelectorAll<HTMLElement>('[data-msme-open-vch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vId = btn.dataset.msmeOpenVch || '';
        const vType = btn.dataset.msmeOpenType || 'Purchase';
        if (vId && options.onOpenVoucher) {
          options.onOpenVoucher(vId, vType);
        }
      });
    });

    host.appendChild(card);
  }

  function renderWorkspace(): void {
    if (destroyed) return;

    const report = recomputeReport();

    tableHandle?.destroy();
    tableHandle = null;
    shellHandles?.destroy();
    shellHandles = null;

    const fyLabel = `FY ${report.fyKey.replace('_', '-')}`;
    const rangeLabel = `${formatDisplayDate(report.fromDate)} to ${formatDisplayDate(report.toDate)}`;

    shellHandles = renderAnkeShell({
      container,
      screenBadge: 'MSME SECTION 43B(h)',
      screenTitle: `${companyName} — MSME Udyam & Section 43B(h) Compliance`,
      topbarMetaHtml: `
        <span>${escapeAnkeHtml(fyLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))}</span>
        <span aria-hidden="true">·</span>
        <span>${report.kpi.eligibleSupplierCount} Eligible Micro/Small Suppliers</span>
      `,
      topbarShortcuts: [
        { id: 'msme-top-ctrlf', shortcut: 'Ctrl+F', label: 'Filter', variant: 'topbar' },
        { id: 'msme-top-alte', shortcut: 'Alt+E', label: 'Edit Udyam', variant: 'topbar' },
        { id: 'msme-top-f2', shortcut: 'F2', label: 'Dates', variant: 'topbar' },
        { id: 'msme-top-altf2', shortcut: 'Alt+F2', label: 'FY', variant: 'topbar' },
        { id: 'msme-top-csv', shortcut: 'Alt+X', label: 'CSV', variant: 'topbar' },
        { id: 'msme-top-ctrlp', shortcut: 'Ctrl+P', label: 'Print', variant: 'topbar' },
      ],
      sidebarSections: [],
      footerActions: [
        {
          id: 'msme-foot-ctrlf',
          shortcut: 'Ctrl+F',
          label: 'Filters',
          onClick: () => toggleFilterDrawer(),
        },
        {
          id: 'msme-foot-alte',
          shortcut: 'Alt+E',
          label: 'Edit Party Udyam',
          onClick: () => triggerQuickEditForCurrentSupplier(),
        },
        {
          id: 'msme-foot-csv',
          shortcut: 'Alt+X',
          label: 'Audit CSV',
          onClick: () => exportAuditCsv(),
        },
        {
          id: 'msme-foot-esc',
          shortcut: 'Esc',
          label: 'Back',
          onClick: () => handleStepBack(),
        },
      ],
    });

    syncMagicRailActions();

    const host = shellHandles.mainEl ?? container;
    const wrap = document.createElement('div');
    wrap.className = 'anke-msme-wrap';

    const activeFilterTags: string[] = [];
    if (statusFilter !== 'ALL') activeFilterTags.push(statusFilter.replace(/_/g, ' '));
    if (categoryFilter !== 'ALL') activeFilterTags.push(`${categoryFilter} Only`);
    if (supplierQuery.trim()) activeFilterTags.push(`Supplier: "${supplierQuery.trim()}"`);

    wrap.innerHTML = `
      <div class="anke-msme-toolbar anke-no-print">
        <div class="anke-msme-title-block">
          <h2 class="anke-msme-title">Section 43B(h) — 15/45-Day MSME Payment Tracker</h2>
          <div class="anke-msme-subtitle">
            <span>${escapeAnkeHtml(fyLabel)} (${escapeAnkeHtml(rangeLabel)})</span>
            <span>·</span>
            <span>As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))}</span>
            <span>·</span>
            <span>Covers Micro &amp; Small Manufacturing/Services Only</span>
            ${
              activeFilterTags.length > 0
                ? `<span>·</span><span class="anke-msme-filter-note">${escapeAnkeHtml(activeFilterTags.join(' | '))}</span>`
                : ''
            }
          </div>
        </div>
        <div class="anke-msme-controls">
          <button type="button" class="anke-msme-btn ${isFilterDrawerOpen ? 'is-primary' : ''}" data-msme-action="open-filter">Filter (Ctrl+F)</button>
          <button type="button" class="anke-msme-btn ${quickEditLedgerId ? 'is-primary' : ''}" data-msme-action="quick-edit">Edit Udyam (Alt+E)</button>
          <button type="button" class="anke-msme-btn" data-msme-action="export-csv">Audit CSV</button>
          <button type="button" class="anke-msme-btn" data-msme-action="print-a4">Print A4</button>
        </div>
      </div>

      ${
        showDateBar
          ? `
        <div class="anke-msme-inline-bar anke-no-print">
          <label class="anke-msme-bar-label" for="anke-msme-from">From:</label>
          <input id="anke-msme-from" type="date" class="anke-msme-bar-input" value="${escapeAnkeHtml(activeFromDate)}" />
          <label class="anke-msme-bar-label" for="anke-msme-to">To:</label>
          <input id="anke-msme-to" type="date" class="anke-msme-bar-input" value="${escapeAnkeHtml(activeToDate)}" />
          <label class="anke-msme-bar-label" for="anke-msme-asof">As Of:</label>
          <input id="anke-msme-asof" type="date" class="anke-msme-bar-input" value="${escapeAnkeHtml(activeAsOfDate)}" />
          <button type="button" class="anke-msme-btn is-primary" data-msme-action="apply-dates">Apply</button>
          <button type="button" class="anke-msme-btn" data-msme-action="close-bars">Cancel</button>
        </div>
      `
          : ''
      }

      ${
        showFyBar
          ? `
        <div class="anke-msme-inline-bar anke-no-print">
          <label class="anke-msme-bar-label" for="anke-msme-fy-input">Financial Year (Alt+F2):</label>
          <input id="anke-msme-fy-input" type="text" class="anke-msme-bar-input" value="${escapeAnkeHtml(activeFyKey.replace('_', '-'))}" placeholder="2025-26" />
          <button type="button" class="anke-msme-btn is-primary" data-msme-action="apply-fy">Switch FY</button>
          <button type="button" class="anke-msme-btn" data-msme-action="close-bars">Cancel</button>
        </div>
      `
          : ''
      }

      <div class="anke-msme-print-header">
        <div class="anke-msme-print-co">${escapeAnkeHtml(companyName)}</div>
        <div class="anke-msme-print-title">Income Tax Section 43B(h) — MSME Payment Compliance Audit Report</div>
        <div class="anke-msme-print-meta">${escapeAnkeHtml(fyLabel)} · As On ${escapeAnkeHtml(formatDisplayDate(report.asOfDate))} · Micro &amp; Small Manufacturing/Services Suppliers</div>
      </div>

      <section class="anke-msme-kpi-strip" aria-label="Section 43B(h) Compliance KPIs">
        <div class="anke-msme-kpi-card">
          <div class="anke-msme-kpi-label">Total MSME Payables</div>
          <div class="anke-msme-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.kpi.totalMsmePayables))}</div>
          <div class="anke-msme-kpi-sub">${report.kpi.totalTrackedBills} tracked bill${report.kpi.totalTrackedBills === 1 ? '' : 's'} · ${report.kpi.compliantPaidCount} paid on time</div>
        </div>
        <div class="anke-msme-kpi-card ${report.kpi.dueWithin7DaysCount > 0 ? 'is-watch' : ''}">
          <div class="anke-msme-kpi-label">Due Within 7 Days</div>
          <div class="anke-msme-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.kpi.dueWithin7DaysAmount))}</div>
          <div class="anke-msme-kpi-sub">${report.kpi.dueWithin7DaysCount} bill${report.kpi.dueWithin7DaysCount === 1 ? '' : 's'} nearing statutory deadline</div>
        </div>
        <div class="anke-msme-kpi-card ${report.kpi.breachedCount > 0 ? 'is-danger' : ''}">
          <div class="anke-msme-kpi-label">Breached 15/45 Days</div>
          <div class="anke-msme-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.kpi.breachedAmount))}</div>
          <div class="anke-msme-kpi-sub">${report.kpi.breachedCount} bill${report.kpi.breachedCount === 1 ? '' : 's'} past statutory credit window</div>
        </div>
        <div class="anke-msme-kpi-card ${report.kpi.projectedDisallowancePaise > 0 ? 'is-danger' : ''}">
          <div class="anke-msme-kpi-label">Projected Section 43B(h) Disallowance</div>
          <div class="anke-msme-kpi-val anke-num">₹${escapeAnkeHtml(formatAmt(report.kpi.projectedDisallowanceAmount))}</div>
          <div class="anke-msme-kpi-sub">${report.kpi.disallowedFyEndCount} confirmed 31-Mar disallowance${report.kpi.disallowedFyEndCount === 1 ? '' : 's'}</div>
        </div>
      </section>

      <div class="anke-msme-stage" data-msme-stage></div>

      <footer class="anke-msme-grand-footer" aria-label="Section 43B(h) Summary Totals">
        <div class="anke-msme-grand-label">
          Showing ${report.bills.length} of ${report.kpi.totalTrackedBills} MSME Bills · ${report.kpi.eligibleSupplierCount} Eligible (${report.kpi.excludedSupplierCount} Medium/Trading Excluded)
        </div>
        <div class="anke-msme-grand-metrics anke-num">
          <span>Pending: <strong>₹${escapeAnkeHtml(formatAmt(report.kpi.totalMsmePayables))}</strong></span>
          <span class="${report.kpi.projectedDisallowancePaise > 0 ? 'anke-msme-danger-text' : ''}">Projected Disallowance: <strong>₹${escapeAnkeHtml(formatAmt(report.kpi.projectedDisallowanceAmount))}</strong></span>
        </div>
      </footer>
    `;

    host.appendChild(wrap);

    wrap.querySelector<HTMLElement>('[data-msme-action="open-filter"]')?.addEventListener('click', () => {
      toggleFilterDrawer();
    });
    wrap.querySelector<HTMLElement>('[data-msme-action="quick-edit"]')?.addEventListener('click', () => {
      triggerQuickEditForCurrentSupplier();
    });
    wrap.querySelector<HTMLElement>('[data-msme-action="export-csv"]')?.addEventListener('click', () => {
      exportAuditCsv();
    });
    wrap.querySelector<HTMLElement>('[data-msme-action="print-a4"]')?.addEventListener('click', () => {
      doPrintA4();
    });

    if (showDateBar) {
      wrap.querySelector<HTMLElement>('[data-msme-action="apply-dates"]')?.addEventListener('click', () => {
        const fromEl = wrap.querySelector<HTMLInputElement>('#anke-msme-from');
        const toEl = wrap.querySelector<HTMLInputElement>('#anke-msme-to');
        const asOfEl = wrap.querySelector<HTMLInputElement>('#anke-msme-asof');
        if (fromEl?.value) activeFromDate = normalizeIsoDate(fromEl.value, activeFromDate);
        if (toEl?.value) activeToDate = normalizeIsoDate(toEl.value, activeToDate);
        if (asOfEl?.value) activeAsOfDate = normalizeIsoDate(asOfEl.value, activeAsOfDate);
        showDateBar = false;
        renderWorkspace();
      });
      wrap.querySelector<HTMLElement>('[data-msme-action="close-bars"]')?.addEventListener('click', () => {
        showDateBar = false;
        renderWorkspace();
      });
    }

    if (showFyBar) {
      wrap.querySelector<HTMLElement>('[data-msme-action="apply-fy"]')?.addEventListener('click', async () => {
        const fyInput = wrap.querySelector<HTMLInputElement>('#anke-msme-fy-input');
        const rawFy = (fyInput?.value || '').trim().replace('-', '_');
        if (/^\d{4}_\d{2}$/.test(rawFy)) {
          activeFyKey = normalizeFyKey(rawFy);
          bounds = resolveFyDateBounds(activeFyKey);
          activeFromDate = bounds.fyStartDate;
          activeToDate = bounds.fyEndDate;
          showFyBar = false;
          options.onChangeFy?.(activeFyKey);
          await fetchVaultData();
          renderWorkspace();
          showToast(`Switched compliance schedule to FY ${activeFyKey.replace('_', '-')}.`, 'info', 2000);
        } else {
          showToast('Enter Financial Year as YYYY-YY (e.g., 2025-26).', 'warning', 2000);
        }
      });
      wrap.querySelector<HTMLElement>('[data-msme-action="close-bars"]')?.addEventListener('click', () => {
        showFyBar = false;
        renderWorkspace();
      });
    }

    const stage = wrap.querySelector<HTMLElement>('[data-msme-stage]');
    if (!stage) return;

    if (quickEditLedgerId) {
      const targetLedger = cachedLedgers.find((l) => l.id === quickEditLedgerId);
      if (targetLedger) {
        renderQuickEditUdyamPanel(stage, targetLedger);
        return;
      }
      quickEditLedgerId = null;
    }

    if (activeTrailBill) {
      renderTrailPanel(stage, activeTrailBill);
      return;
    }

    const cols: AnkeVirtualColumn<AnkeSection43BhBillRow>[] = [
      {
        key: 'billDate',
        label: 'Bill / Accept. Date',
        numeric: true,
        renderCell: (row: AnkeSection43BhBillRow) =>
          escapeAnkeHtml(formatDisplayDate(row.billDate)),
      },
      {
        key: 'supplier',
        label: 'Supplier & Ref. No.',
        renderCell: (row: AnkeSection43BhBillRow) =>
          `<div class="anke-msme-party-cell"><span class="anke-msme-strong">${escapeAnkeHtml(row.ledgerName)}</span><span class="anke-msme-sub-ref">${escapeAnkeHtml(row.refName)} · ${escapeAnkeHtml(row.udyamNumber)}</span></div>`,
      },
      {
        key: 'category',
        label: 'MSME Category',
        renderCell: (row: AnkeSection43BhBillRow) =>
          `<span>${escapeAnkeHtml(row.msmeCategory)} · ${escapeAnkeHtml(row.msmeActivity === 'SERVICES' ? 'Services' : 'Mfg.')}</span>`,
      },
      {
        key: 'agreement',
        label: 'Agreement (15d/45d)',
        renderCell: (row: AnkeSection43BhBillRow) =>
          escapeAnkeHtml(row.agreementLabel),
      },
      {
        key: 'dueDate',
        label: 'Statutory Due Date',
        numeric: true,
        renderCell: (row: AnkeSection43BhBillRow) =>
          `<span class="${row.status === 'OVERDUE_AT_RISK' || row.status === 'DISALLOWED_FY_END' ? 'anke-msme-danger-text' : ''}">${escapeAnkeHtml(formatDisplayDate(row.statutoryDueDate))}</span>`,
      },
      {
        key: 'settledDate',
        label: 'Settlement Date',
        numeric: true,
        renderCell: (row: AnkeSection43BhBillRow) =>
          row.actualSettlementDate
            ? escapeAnkeHtml(formatDisplayDate(row.actualSettlementDate))
            : '<span class="anke-msme-muted">Unpaid</span>',
      },
      {
        key: 'pending',
        label: 'Pending (₹)',
        align: 'right',
        numeric: true,
        renderCell: (row: AnkeSection43BhBillRow) =>
          row.pendingPaise > 0
            ? `<span class="anke-msme-strong ${row.status === 'OVERDUE_AT_RISK' || row.status === 'DISALLOWED_FY_END' ? 'anke-msme-danger-text' : ''}">${escapeAnkeHtml(formatAmt(row.pendingAmount))}</span>`
            : '<span class="anke-msme-muted">0.00</span>',
      },
      {
        key: 'days',
        label: 'Days Rem. / Overdue',
        align: 'right',
        numeric: true,
        renderCell: (row: AnkeSection43BhBillRow) => {
          const d = row.daysRemainingOrOverdue;
          if (d < 0) {
            return `<span class="anke-msme-danger-text">${Math.abs(d)}d Overdue</span>`;
          }
          if (row.pendingPaise === 0) {
            return `<span class="anke-msme-safe-text">On Time (${d}d)</span>`;
          }
          return `<span>${d}d Left</span>`;
        },
      },
      {
        key: 'status',
        label: 'Section 43B(h) Status',
        renderCell: (row: AnkeSection43BhBillRow) => {
          const tone =
            row.status === 'DISALLOWED_FY_END' || row.status === 'OVERDUE_AT_RISK'
              ? 'is-danger'
              : row.status === 'DUE_SOON_7_DAYS'
              ? 'is-watch'
              : 'is-safe';
          return `<span class="anke-msme-status-tag ${tone}" title="${escapeAnkeHtml(row.complianceNote)}">${escapeAnkeHtml(row.statusLabel)}</span>`;
        },
      },
    ];

    tableHandle = createVirtualScrollTable<AnkeSection43BhBillRow>(stage, {
      columns: cols,
      items: report.bills,
      rowHeight: 42,
      viewportHeight: 420,
      ariaLabel: 'Section 43B(h) MSME Payment Compliance Register',
      emptyTitle: 'No MSME Section 43B(h) invoices in this view',
      emptySubtitle:
        'Tag Micro or Small Manufacturing/Services suppliers with Alt+E or adjust active filters.',
      onActiveIndexChange: (idx: number) => {
        highlightedBillIndex = Math.max(0, idx);
      },
      onSelectRow: (billRow: AnkeSection43BhBillRow) => {
        activeTrailBill = billRow;
        activeTrailFocusIdx = 0;
        renderWorkspace();
      },
      onEscape: () => handleStepBack(),
    }) as AnkeVirtualTableHandle<unknown>;
  }

  keyboardHandle = attachUniversalAnkeKeyboard(container, {
    onEscape: () => handleStepBack(),
    onPrint: () => doPrintA4(),
  });

  const onDocumentKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed || !ev || typeof ev.key !== 'string') return;
    const key = ev.key;
    const isMod = ev.ctrlKey || ev.metaKey;

    if (ev.altKey && (key === 'e' || key === 'E')) {
      ev.preventDefault();
      triggerQuickEditForCurrentSupplier();
      return;
    }

    if (ev.altKey && (key === 'x' || key === 'X')) {
      ev.preventDefault();
      exportAuditCsv();
      return;
    }

    if (key === 'F2' && ev.altKey) {
      ev.preventDefault();
      showFyBar = !showFyBar;
      showDateBar = false;
      renderWorkspace();
      return;
    }

    if (key === 'F2' && !isMod && !ev.altKey) {
      ev.preventDefault();
      showDateBar = !showDateBar;
      showFyBar = false;
      renderWorkspace();
      return;
    }

    if (isMod && (key === 'f' || key === 'F')) {
      ev.preventDefault();
      toggleFilterDrawer();
      return;
    }

    if (isMod && (key === 'p' || key === 'P')) {
      ev.preventDefault();
      doPrintA4();
      return;
    }

    if (activeTrailBill && !isFilterDrawerOpen && !quickEditLedgerId) {
      const events = activeTrailBill.settlementTrail;
      if (events.length === 0) return;

      if (key === 'ArrowDown') {
        ev.preventDefault();
        activeTrailFocusIdx = Math.min(events.length - 1, activeTrailFocusIdx + 1);
        renderWorkspace();
      } else if (key === 'ArrowUp') {
        ev.preventDefault();
        activeTrailFocusIdx = Math.max(0, activeTrailFocusIdx - 1);
        renderWorkspace();
      } else if (key === 'Enter') {
        const chosen = events[activeTrailFocusIdx];
        if (chosen?.voucherId && options.onOpenVoucher) {
          ev.preventDefault();
          options.onOpenVoucher(chosen.voucherId, chosen.voucherType);
        }
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  await fetchVaultData();
  renderWorkspace();

  return {
    destroy: () => {
      destroyed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
      keyboardHandle?.destroy();
      keyboardHandle = null;
      tableHandle?.destroy();
      tableHandle = null;
      unmountDrawerCleanup?.();
      unmountDrawerCleanup = null;
      drawerEl = null;
      clearAnkeMagicRailReportActions();
      shellHandles?.destroy();
      shellHandles = null;
    },
    refresh: async () => {
      await fetchVaultData();
      renderWorkspace();
    },
    getReport: () => currentReport,
    setStatusFilter: (preset: AnkeMsmeFilterPreset) => {
      statusFilter = preset;
      renderWorkspace();
    },
    setCategoryFilter: (category: AnkeMsmeCategoryFilter) => {
      categoryFilter = category;
      renderWorkspace();
    },
    openFilterDrawer,
    closeFilterDrawer,
    openQuickEditForSupplier,
    exportAuditCsv,
  };
}
