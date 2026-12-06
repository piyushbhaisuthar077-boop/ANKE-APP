/**
 * ANKE CLOUD OS — BILL-BY-BILL REFERENCE POPOVER & PENDING BILLS SETTLEMENT ENGINE
 * Enforces Rules 1, 2, 3, 8, 10, 16, 17, 19, 23, 25, 26, 30, 39, 65, 66, 67, 77, 91, and 100
 * from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Real-Time Pending Bills Calculator (`getPartyPendingBills` — Rules 10, 39, 77):
 *    - Scans carried-forward opening bill references (`vouchersFile.billReferences` and
 *      ledger opening bill schedules) plus active finalized vouchers in
 *      `Anke_Cloud_OS_Vault/CMP_XXXXX/vouchers_YYYY_YY.anke` (strictly excluding
 *      `PENDING_APPROVAL`, `REJECTED`, `Optional`, `Memorandum`, and `Cancelled` vouchers).
 *    - Computes exact `₹0.01` (`toPaise`) `originalAmount`, `settledAmount`, `pendingAmount`,
 *      `overdueDays`, and MSME `Section 43B(h)` 15-day / 45-day compliance risk flags
 *      (`isMsme43BhAtRisk`) for Micro and Small suppliers.
 * 2. Bill-by-Bill Allocation Popover & Left-Overlay Pending Bills Drawer
 *    (`openBillWiseAllocationDrawer` — Rules 1, 2, 3, 10, 30, 100):
 *    - Triggers automatically whenever `enableBillWiseDetails` is enabled in `F11` and the
 *      selected ledger has `maintainBillByBill === true` across `F5`, `F6`, `F7`, `F8`, `F9`,
 *      and Credit/Debit Notes.
 *    - Supports all 4 reference methods (`New Ref`, `Agst Ref`, `Advance`, `On Account`),
 *      auto-calculates `dueDate` from party `creditPeriodDays`, enforces party
 *      `creditLimitAmount` (`Warn` via 2-second Toast or `Block` save per Rule 30), opens a
 *      Rule 100 Left-Overlay fuzzy Pending Bills Drawer over the F-series sidebar on `Agst Ref`,
 *      and provides `[Alt+F] Auto-Settle Oldest Bills (FIFO)` chronological bill distribution.
 */

import {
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
  toPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  parseSmartDate,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeFuzzyContextHint,
  AnkeFuzzySelectionHandle,
  renderFuzzySelectionList,
} from '../ui/anke-list-engine';
import { getActiveCompanyContext } from './company-manager';
import { isFeatureEnabled } from './company-features-f11';
import { formatInrAmount } from './chart-of-accounts';
import {
  AnkeCreditLimitAction,
  AnkeLedgerMasterRecord,
  loadAllLedgers,
} from './ledger-master';
import { resolveIndianFyFromIsoDate } from './voucher-numbering-costcenters-budgets';

// ============================================================================
// 1. Types & Constants (Rules 10, 30, 39, 77)
// ============================================================================

export type AnkeBillRefType = 'New Ref' | 'Agst Ref' | 'Advance' | 'On Account';

export const ANKE_BILL_REF_TYPES: readonly AnkeBillRefType[] = Object.freeze([
  'New Ref',
  'Agst Ref',
  'Advance',
  'On Account',
]);

export const MSME_43BH_NO_AGREEMENT_DAYS = 15;
export const MSME_43BH_WRITTEN_AGREEMENT_DAYS = 45;
export const MSME_43BH_WARNING_WINDOW_DAYS = 5;

export interface AnkeBillAllocationItem {
  refType: AnkeBillRefType;
  refName: string;
  billDate?: string;
  dueDate?: string;
  creditDays?: number;
  amount: number;
  side?: AnkeEntrySide;
}

export interface AnkePendingBillRecord {
  refName: string;
  refType: 'New Ref' | 'Advance';
  ledgerId: string;
  ledgerName: string;
  billDate: string;
  dueDate: string;
  side: AnkeEntrySide;
  originalAmount: number;
  settledAmount: number;
  pendingAmount: number;
  overdueDays: number;
  isMsme43BhAtRisk: boolean;
  msmeStatutoryLimitDays: 15 | 45 | null;
  msmeStatutoryDueDate: string | null;
  msmeDaysRemaining: number | null;
  sourceVoucherId?: string;
  carriedForward?: boolean;
}

export interface AnkePartyCreditLimitResult {
  hasLimit: boolean;
  exceeded: boolean;
  action: AnkeCreditLimitAction;
  creditLimitAmount: number;
  currentExposure: number;
  incomingAmount: number;
  projectedExposure: number;
  excessAmount: number;
  message: string;
}

export interface AnkeBillAllocationValidationResult {
  valid: boolean;
  targetAmount: number;
  allocatedAmount: number;
  differenceAmount: number;
  differencePaise: number;
  creditLimitResult: AnkePartyCreditLimitResult | null;
  errors: string[];
  warnings: string[];
}

export interface GetPartyPendingBillsOptions {
  fyKey?: string;
  asOfIsoDate?: string;
  excludeVoucherId?: string;
  ledger?: AnkeLedgerMasterRecord | null;
  vouchersFile?: AnkeVouchersFile | null;
  existingVouchers?: readonly AnkeVoucherRecord[];
  openingBillReferences?: readonly Record<string, unknown>[];
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
}

export interface OpenBillWiseAllocationDrawerOptions {
  companyId?: string;
  ledger: AnkeLedgerMasterRecord;
  voucherType?: string;
  voucherNo?: string;
  voucherDate: string;
  lineSide: AnkeEntrySide;
  lineAmount: number;
  existingAllocations?: readonly AnkeBillAllocationItem[];
  pendingBills?: readonly AnkePendingBillRecord[];
  currentPartyNetDr?: number;
  excludeVoucherId?: string;
  fyKey?: string;
  hostElement?: HTMLElement | null;
  enforceFeatureFlag?: boolean;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  onConfirm: (
    allocations: AnkeBillAllocationItem[],
    meta: { creditLimitResult: AnkePartyCreditLimitResult | null; summaryText: string }
  ) => void;
  onCancel?: () => void;
}

export interface AnkeBillWiseAllocationDrawerHandle {
  backdropEl: HTMLElement | null;
  keyboard: AnkeKeyboardController | null;
  getAllocations: () => AnkeBillAllocationItem[];
  getPendingBills: () => AnkePendingBillRecord[];
  validate: () => AnkeBillAllocationValidationResult;
  autoSettleFifo: () => AnkeBillAllocationItem[];
  confirm: () => boolean;
  close: () => void;
}

// ============================================================================
// 2. Pure Date, Feature Gate & Formatting Helpers
// ============================================================================

function normalizeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoUtc(iso: string | undefined | null): Date | null {
  const raw = String(iso ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

function formatUtcIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes exact UTC calendar days between `fromIso` and `toIso` (`toIso - fromIso`).
 */
export function diffCalendarDays(fromIso: string, toIso: string): number {
  const start = parseIsoUtc(fromIso);
  const end = parseIsoUtc(toIso);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

/**
 * Adds `creditPeriodDays` calendar days to `billDateIso` cleanly in UTC.
 */
export function calculateDueDateFromCreditDays(
  billDateIso: string,
  creditPeriodDays = 0
): string {
  const base = parseIsoUtc(billDateIso);
  if (!base) return String(billDateIso || '').trim();
  const safeDays = Number.isFinite(creditPeriodDays) ? Math.max(0, Math.floor(creditPeriodDays)) : 0;
  const due = new Date(base.getTime() + safeDays * 86400000);
  return formatUtcIso(due);
}

/**
 * Returns `true` when Bill-by-Bill allocation must trigger for the given company & ledger
 * (Rules 8 & 10: requires both F11 `enableBillWiseDetails` and ledger `maintainBillByBill`).
 */
export function shouldTriggerBillByBill(
  companyId: string,
  ledger: AnkeLedgerMasterRecord | null | undefined
): boolean {
  if (!ledger || !ledger.maintainBillByBill) return false;
  return isFeatureEnabled(normalizeCompanyId(companyId), 'enableBillWiseDetails');
}

export function summarizeBillAllocations(
  allocations: readonly AnkeBillAllocationItem[] | null | undefined
): string {
  if (!Array.isArray(allocations) || allocations.length === 0) return '';
  if (allocations.length === 1) {
    const first = allocations[0];
    if (first.refType === 'On Account') return 'On Account';
    return `${first.refType}: ${first.refName || 'Unassigned'}`;
  }
  const agstCount = allocations.filter((a) => a.refType === 'Agst Ref').length;
  if (agstCount === allocations.length) {
    return `${agstCount} Bills (Agst Ref)`;
  }
  return `${allocations.length} Bill Refs`;
}

// ============================================================================
// 3. Real-Time Pending Bills Calculator (`getPartyPendingBills` — Rules 10, 39, 77)
// ============================================================================

function isVoucherFinalizedForBills(voucher: AnkeVoucherRecord | null | undefined): boolean {
  if (!voucher || typeof voucher !== 'object' || voucher.cancelled) return false;
  const raw = voucher as Record<string, unknown>;
  if (raw.isOptional === true || raw.isMemorandum === true) {
    return false;
  }
  const status = String(voucher.status || '').trim().toLowerCase();
  if (status === 'cancelled' || status === 'optional' || status === 'memorandum') {
    return false;
  }
  const tag = String(raw.voucherStatusTag || '')
    .trim()
    .toUpperCase();
  if (tag === 'OPTIONAL' || tag === 'MEMORANDUM') {
    return false;
  }
  const vType = String(raw.voucherType || raw.type || '')
    .trim()
    .toUpperCase();
  if (vType === 'MEMORANDUM' || vType === 'OPTIONAL') {
    return false;
  }
  const approval = String(raw.approvalStatus || '')
    .trim()
    .toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') {
    return false;
  }
  return true;
}

interface InternalBillBucket {
  refName: string;
  refType: 'New Ref' | 'Advance';
  ledgerId: string;
  ledgerName: string;
  billDate: string;
  dueDate: string;
  side: AnkeEntrySide;
  originalPaise: number;
  settledPaise: number;
  sourceVoucherId?: string;
  carriedForward: boolean;
}

function normalizeBillRefType(raw: unknown): AnkeBillRefType | null {
  const key = normalizeKey(raw);
  if (key === 'new ref' || key === 'new_ref' || key === 'new') return 'New Ref';
  if (key === 'agst ref' || key === 'agst_ref' || key === 'against ref' || key === 'against') {
    return 'Agst Ref';
  }
  if (key === 'advance' || key === 'adv') return 'Advance';
  if (key === 'on account' || key === 'on_account') return 'On Account';
  return null;
}

function computeMsme43BhStatus(
  ledger: AnkeLedgerMasterRecord | null,
  billDate: string,
  side: AnkeEntrySide,
  refType: 'New Ref' | 'Advance',
  asOfIsoDate: string
): {
  isMsme43BhAtRisk: boolean;
  msmeStatutoryLimitDays: 15 | 45 | null;
  msmeStatutoryDueDate: string | null;
  msmeDaysRemaining: number | null;
} {
  // Section 43B(h) strictly covers Micro and Small suppliers on payable (Cr) bills
  const category = ledger?.msmeCategory;
  const isMicroOrSmall = category === 'Micro' || category === 'Small';
  if (!isMicroOrSmall || side !== 'Cr' || refType === 'Advance') {
    return {
      isMsme43BhAtRisk: false,
      msmeStatutoryLimitDays: null,
      msmeStatutoryDueDate: null,
      msmeDaysRemaining: null,
    };
  }

  const limitDays: 15 | 45 = ledger?.msmeHasWrittenAgreement
    ? MSME_43BH_WRITTEN_AGREEMENT_DAYS
    : MSME_43BH_NO_AGREEMENT_DAYS;
  const statutoryDueDate = calculateDueDateFromCreditDays(billDate, limitDays);
  const daysRemaining = diffCalendarDays(asOfIsoDate, statutoryDueDate);
  const atRisk = daysRemaining <= MSME_43BH_WARNING_WINDOW_DAYS;

  return {
    isMsme43BhAtRisk: atRisk,
    msmeStatutoryLimitDays: limitDays,
    msmeStatutoryDueDate: statutoryDueDate,
    msmeDaysRemaining: daysRemaining,
  };
}

/**
 * Pure synchronous pending bills computation from carried-forward opening bill references
 * and finalized vouchers (used directly by `getPartyPendingBills` and real-time UI views).
 */
export function computePartyPendingBillsFromData(params: {
  ledgerId: string;
  ledger?: AnkeLedgerMasterRecord | null;
  openingBillReferences: readonly Record<string, unknown>[];
  vouchers: readonly AnkeVoucherRecord[];
  asOfIsoDate?: string;
  excludeVoucherId?: string;
}): AnkePendingBillRecord[] {
  const targetLedgerId = String(params.ledgerId || params.ledger?.id || '').trim();
  const targetLedgerNameKey = normalizeKey(params.ledger?.name);
  const asOfIso = params.asOfIsoDate || getLocalTodayIso();
  const creditDays = Number(params.ledger?.creditPeriodDays) || 0;

  const matchesParty = (recLedgerId: unknown, recLedgerName: unknown): boolean => {
    const id = String(recLedgerId ?? '').trim();
    if (id && targetLedgerId && id === targetLedgerId) return true;
    const nameKey = normalizeKey(recLedgerName);
    return Boolean(!id && targetLedgerNameKey && nameKey === targetLedgerNameKey);
  };

  const buckets = new Map<string, InternalBillBucket>();

  // 1. Seed Carried-Forward Opening Bill References (from FY rollover / opening schedule)
  for (const rawRef of params.openingBillReferences) {
    if (!rawRef || typeof rawRef !== 'object') continue;
    if (!matchesParty(rawRef.ledgerId, rawRef.ledgerName)) continue;

    const refName = String(rawRef.refName ?? rawRef.billNo ?? '').trim();
    if (!refName) continue;

    const rawType = normalizeBillRefType(rawRef.refType) ?? 'New Ref';
    if (rawType === 'On Account' || rawType === 'Agst Ref') continue;

    const amount = roundToPaise(
      Math.abs(Number(rawRef.pendingAmount ?? rawRef.originalAmount ?? rawRef.amount ?? 0))
    );
    const paise = toPaise(amount);
    if (paise <= 0) continue;

    const side: AnkeEntrySide =
      String(rawRef.side || '').trim().toLowerCase() === 'cr' ? 'Cr' : 'Dr';
    const billDate = String(rawRef.billDate || asOfIso).trim() || asOfIso;
    const dueDate =
      String(rawRef.dueDate || '').trim() ||
      calculateDueDateFromCreditDays(billDate, creditDays);

    const key = normalizeKey(refName);
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        refName,
        refType: rawType,
        ledgerId: targetLedgerId || String(rawRef.ledgerId || ''),
        ledgerName: params.ledger?.name || String(rawRef.ledgerName || ''),
        billDate,
        dueDate,
        side,
        originalPaise: paise,
        settledPaise: 0,
        carriedForward: true,
      });
    } else if (existing.side === side) {
      existing.originalPaise += paise;
    } else {
      existing.settledPaise += paise;
    }
  }

  // 2. Replay Active Finalized Vouchers in Chronological Order
  const sortedVouchers = [...params.vouchers]
    .filter((v) => {
      if (!v) return false;
      if (params.excludeVoucherId && v.id === params.excludeVoucherId) return false;
      return isVoucherFinalizedForBills(v);
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  for (const vch of sortedVouchers) {
    if (!Array.isArray(vch.entries)) continue;
    const vchDate = String(vch.date || asOfIso).trim() || asOfIso;
    const defaultVchRef = String(vch.voucherNo || vch.invoiceNo || vch.number || vch.id || '').trim();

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
          if (!refType || refType === 'On Account') continue;

          const allocPaise = toPaise(Math.abs(Number(alloc.amount) || 0));
          if (allocPaise <= 0) continue;

          const allocSide: AnkeEntrySide =
            alloc.side === 'Cr' ? 'Cr' : alloc.side === 'Dr' ? 'Dr' : entrySide;
          const refName = String(alloc.refName ?? defaultVchRef).trim();
          if (!refName) continue;

          const key = normalizeKey(refName);

          if (refType === 'New Ref' || refType === 'Advance') {
            const billDate = String(alloc.billDate || vchDate).trim() || vchDate;
            const dueDate =
              String(alloc.dueDate || '').trim() ||
              calculateDueDateFromCreditDays(
                billDate,
                Number(alloc.creditDays ?? creditDays) || 0
              );

            const existing = buckets.get(key);
            if (!existing) {
              buckets.set(key, {
                refName,
                refType,
                ledgerId: targetLedgerId || String(entry.ledgerId || ''),
                ledgerName: params.ledger?.name || String(entry.ledgerName || ''),
                billDate,
                dueDate,
                side: allocSide,
                originalPaise: allocPaise,
                settledPaise: 0,
                sourceVoucherId: vch.id,
                carriedForward: false,
              });
            } else if (existing.side === allocSide) {
              existing.originalPaise += allocPaise;
            } else {
              existing.settledPaise += allocPaise;
            }
          } else if (refType === 'Agst Ref') {
            const existing = buckets.get(key);
            if (existing) {
              if (existing.side !== allocSide) {
                existing.settledPaise += allocPaise;
              } else {
                // Same-side adjustment (e.g., Debit Note on a Sales invoice) increases open receivable
                existing.originalPaise += allocPaise;
              }
            }
          }
        }
      } else if (entry.billRef && String(entry.billRef).trim()) {
        // Legacy fallback when a voucher entry carries a plain `billRef` string
        const refName = String(entry.billRef).trim();
        const entryPaise = toPaise(Math.abs(Number(entry.amount) || 0));
        if (entryPaise <= 0) continue;

        const key = normalizeKey(refName);
        const existing = buckets.get(key);
        if (existing) {
          if (existing.side !== entrySide) {
            existing.settledPaise += entryPaise;
          } else {
            existing.originalPaise += entryPaise;
          }
        } else {
          buckets.set(key, {
            refName,
            refType: 'New Ref',
            ledgerId: targetLedgerId || String(entry.ledgerId || ''),
            ledgerName: params.ledger?.name || String(entry.ledgerName || ''),
            billDate: vchDate,
            dueDate: calculateDueDateFromCreditDays(vchDate, creditDays),
            side: entrySide,
            originalPaise: entryPaise,
            settledPaise: 0,
            sourceVoucherId: vch.id,
            carriedForward: false,
          });
        }
      }
    }
  }

  // 3. Emit All Open Pending Bills (pendingPaise >= 1) Sorted Chronologically (Oldest First)
  const pendingBills: AnkePendingBillRecord[] = [];
  for (const bucket of buckets.values()) {
    const pendingPaise = bucket.originalPaise - bucket.settledPaise;
    if (pendingPaise < 1) continue;

    const overdueDays = Math.max(0, diffCalendarDays(bucket.dueDate, asOfIso));
    const msme = computeMsme43BhStatus(
      params.ledger ?? null,
      bucket.billDate,
      bucket.side,
      bucket.refType,
      asOfIso
    );

    pendingBills.push({
      refName: bucket.refName,
      refType: bucket.refType,
      ledgerId: bucket.ledgerId,
      ledgerName: bucket.ledgerName,
      billDate: bucket.billDate,
      dueDate: bucket.dueDate,
      side: bucket.side,
      originalAmount: roundToPaise(bucket.originalPaise / 100),
      settledAmount: roundToPaise(bucket.settledPaise / 100),
      pendingAmount: roundToPaise(pendingPaise / 100),
      overdueDays,
      isMsme43BhAtRisk: msme.isMsme43BhAtRisk,
      msmeStatutoryLimitDays: msme.msmeStatutoryLimitDays,
      msmeStatutoryDueDate: msme.msmeStatutoryDueDate,
      msmeDaysRemaining: msme.msmeDaysRemaining,
      sourceVoucherId: bucket.sourceVoucherId,
      carriedForward: bucket.carriedForward,
    });
  }

  pendingBills.sort((a, b) => {
    const byDate = a.billDate.localeCompare(b.billDate);
    if (byDate !== 0) return byDate;
    return a.refName.localeCompare(b.refName);
  });

  return pendingBills;
}

/**
 * Loads encrypted `masters.anke` and `vouchers_YYYY_YY.anke` and returns all open pending
 * bills for `ledgerId` with exact `₹0.01` precision, overdue days, and MSME `43B(h)` flags.
 */
export async function getPartyPendingBills(
  companyId: string,
  ledgerId: string,
  options: GetPartyPendingBillsOptions = {}
): Promise<AnkePendingBillRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const asOfIso = options.asOfIsoDate || getLocalTodayIso();
  const fyKey = options.fyKey
    ? normalizeFyKey(options.fyKey)
    : resolveIndianFyFromIsoDate(asOfIso).fyKey;

  let ledger = options.ledger ?? null;
  if (!ledger) {
    const { ledgers } = await loadAllLedgers(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    ledger = ledgers.find((l) => l.id === ledgerId) ?? null;
  }

  let vouchersFile = options.vouchersFile ?? null;
  if (!vouchersFile && !options.existingVouchers) {
    vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
  }

  const openingBillReferences: Record<string, unknown>[] = [];
  if (Array.isArray(options.openingBillReferences)) {
    openingBillReferences.push(...options.openingBillReferences);
  } else if (Array.isArray(vouchersFile?.billReferences)) {
    openingBillReferences.push(...vouchersFile.billReferences);
  }

  const ledgerOpeningBills = (ledger as Record<string, unknown> | null)?.openingBillReferences;
  if (Array.isArray(ledgerOpeningBills)) {
    for (const b of ledgerOpeningBills) {
      if (b && typeof b === 'object') {
        openingBillReferences.push({
          ledgerId: ledger?.id,
          ledgerName: ledger?.name,
          ...(b as Record<string, unknown>),
        });
      }
    }
  }

  const vouchers: readonly AnkeVoucherRecord[] = options.existingVouchers
    ? options.existingVouchers
    : Array.isArray(vouchersFile?.vouchers)
    ? (vouchersFile.vouchers as AnkeVoucherRecord[])
    : [];

  return computePartyPendingBillsFromData({
    ledgerId,
    ledger,
    openingBillReferences,
    vouchers,
    asOfIsoDate: asOfIso,
    excludeVoucherId: options.excludeVoucherId,
  });
}

// ============================================================================
// 4. Credit Limit Guard (Rule 30) & FIFO Auto-Settlement (`Alt+F`)
// ============================================================================

/**
 * Evaluates a party's `creditLimitAmount` & `creditLimitAction` (`Warn` | `Block`)
 * whenever `New Ref` bills increase party exposure (Rule 30).
 */
export function evaluatePartyCreditLimit(
  ledger: AnkeLedgerMasterRecord | null | undefined,
  currentPartyNetDr: number,
  allocations: readonly AnkeBillAllocationItem[],
  lineSide: AnkeEntrySide,
  options: { silent?: boolean } = {}
): AnkePartyCreditLimitResult {
  const limit = roundToPaise(Math.max(0, Number(ledger?.creditLimitAmount) || 0));
  const action: AnkeCreditLimitAction =
    ledger?.creditLimitAction === 'Block' ? 'Block' : 'Warn';

  if (!ledger || limit <= 0) {
    return {
      hasLimit: false,
      exceeded: false,
      action,
      creditLimitAmount: 0,
      currentExposure: roundToPaise(Math.abs(currentPartyNetDr)),
      incomingAmount: 0,
      projectedExposure: roundToPaise(Math.abs(currentPartyNetDr)),
      excessAmount: 0,
      message: '',
    };
  }

  const newRefPaise = allocations
    .filter((a) => a.refType === 'New Ref')
    .reduce((sum, a) => sum + toPaise(Math.max(0, Number(a.amount) || 0)), 0);

  const incomingAmount = roundToPaise(newRefPaise / 100);
  if (incomingAmount <= 0) {
    return {
      hasLimit: true,
      exceeded: false,
      action,
      creditLimitAmount: limit,
      currentExposure: roundToPaise(Math.abs(currentPartyNetDr)),
      incomingAmount: 0,
      projectedExposure: roundToPaise(Math.abs(currentPartyNetDr)),
      excessAmount: 0,
      message: '',
    };
  }

  // Signed net exposure: Dr increases receivable exposure, Cr increases payable exposure
  const signedDelta = lineSide === 'Dr' ? incomingAmount : -incomingAmount;
  const projectedSigned = roundToPaise(currentPartyNetDr + signedDelta);
  const currentExposure = roundToPaise(Math.abs(currentPartyNetDr));
  const projectedExposure = roundToPaise(Math.abs(projectedSigned));
  const excessAmount = roundToPaise(Math.max(0, projectedExposure - limit));
  const exceeded = projectedExposure > limit && projectedExposure > currentExposure;

  const message = exceeded
    ? action === 'Block'
      ? `Credit Limit Blocked for "${ledger.name}": Projected balance ₹${formatInrAmount(projectedExposure)} exceeds limit ₹${formatInrAmount(limit)} by ₹${formatInrAmount(excessAmount)}.`
      : `Credit Limit Warning for "${ledger.name}": Projected balance ₹${formatInrAmount(projectedExposure)} exceeds limit ₹${formatInrAmount(limit)} by ₹${formatInrAmount(excessAmount)}.`
    : '';

  if (exceeded && !options.silent) {
    showToast(message, action === 'Block' ? 'error' : 'warning', 2000);
  }

  return {
    hasLimit: true,
    exceeded,
    action,
    creditLimitAmount: limit,
    currentExposure,
    incomingAmount,
    projectedExposure,
    excessAmount,
    message,
  };
}

/**
 * `[Alt+F] Auto-Settle Oldest Bills (FIFO)` — distributes `lineAmount` chronologically
 * across the oldest open pending bills down to exact `₹0.01` precision. Any excess beyond
 * total pending bills is placed into `On Account` (or `Advance` when requested).
 */
export function autoSettleOldestBillsFifo(
  lineAmount: number,
  pendingBills: readonly AnkePendingBillRecord[],
  options: {
    settlementSide?: AnkeEntrySide;
    remainderRefType?: 'On Account' | 'Advance';
    defaultAdvanceRefName?: string;
    voucherDate?: string;
  } = {}
): AnkeBillAllocationItem[] {
  let remainingPaise = toPaise(Math.abs(Number(lineAmount) || 0));
  if (remainingPaise <= 0) return [];

  const eligible = [...pendingBills]
    .filter((b) => {
      if (toPaise(b.pendingAmount) <= 0) return false;
      if (options.settlementSide) {
        return b.side !== options.settlementSide;
      }
      return true;
    })
    .sort((a, b) => {
      const byDate = a.billDate.localeCompare(b.billDate);
      if (byDate !== 0) return byDate;
      return a.refName.localeCompare(b.refName);
    });

  const allocations: AnkeBillAllocationItem[] = [];

  for (const bill of eligible) {
    if (remainingPaise <= 0) break;
    const billPaise = toPaise(bill.pendingAmount);
    const takePaise = Math.min(remainingPaise, billPaise);
    if (takePaise <= 0) continue;

    allocations.push({
      refType: 'Agst Ref',
      refName: bill.refName,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      amount: roundToPaise(takePaise / 100),
      side: options.settlementSide,
    });
    remainingPaise -= takePaise;
  }

  if (remainingPaise > 0) {
    const remType = options.remainderRefType ?? 'On Account';
    allocations.push({
      refType: remType,
      refName: remType === 'Advance' ? (options.defaultAdvanceRefName || 'ADV') : '',
      billDate: options.voucherDate,
      dueDate: options.voucherDate,
      amount: roundToPaise(remainingPaise / 100),
      side: options.settlementSide,
    });
  }

  return allocations;
}

/**
 * Validates bill allocations against exact `₹0.01` line reconciliation, pending bill bounds,
 * and party Credit Limit rules (`Warn` vs `Block`).
 */
export function validateBillAllocations(
  lineAmount: number,
  allocations: readonly AnkeBillAllocationItem[],
  options: {
    ledger?: AnkeLedgerMasterRecord | null;
    pendingBills?: readonly AnkePendingBillRecord[];
    currentPartyNetDr?: number;
    lineSide?: AnkeEntrySide;
    silentCreditToast?: boolean;
  } = {}
): AnkeBillAllocationValidationResult {
  const targetAmount = roundToPaise(Math.abs(Number(lineAmount) || 0));
  const targetPaise = toPaise(targetAmount);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (targetPaise <= 0) {
    errors.push('Line amount must be greater than ₹0.00 to allocate bills.');
  }
  if (!Array.isArray(allocations) || allocations.length === 0) {
    errors.push('Add at least one Bill-by-Bill allocation row.');
  }

  const pendingByKey = new Map<string, AnkePendingBillRecord>();
  for (const bill of options.pendingBills ?? []) {
    pendingByKey.set(normalizeKey(bill.refName), bill);
  }

  const agstUsedPaise = new Map<string, number>();
  let allocatedPaise = 0;

  allocations.forEach((row, idx) => {
    const label = `Row #${idx + 1}`;
    if (!ANKE_BILL_REF_TYPES.includes(row.refType)) {
      errors.push(`${label}: Select a valid Reference Type.`);
    }

    const cleanName = String(row.refName ?? '').trim();
    if (row.refType !== 'On Account' && !cleanName) {
      errors.push(`${label}: Reference Name / Bill No. is required for ${row.refType}.`);
    }

    const rowPaise = toPaise(Number(row.amount) || 0);
    if (rowPaise <= 0) {
      errors.push(`${label}: Amount must be greater than ₹0.00.`);
    } else {
      allocatedPaise += rowPaise;
    }

    if (row.refType === 'Agst Ref' && cleanName) {
      const key = normalizeKey(cleanName);
      const pending = pendingByKey.get(key);
      if (pending) {
        const nextUsed = (agstUsedPaise.get(key) ?? 0) + rowPaise;
        agstUsedPaise.set(key, nextUsed);
        const maxPaise = toPaise(pending.pendingAmount);
        if (nextUsed > maxPaise) {
          errors.push(
            `${label}: Settlement ₹${formatInrAmount(nextUsed / 100)} exceeds pending balance ₹${formatInrAmount(pending.pendingAmount)} for bill "${pending.refName}".`
          );
        }
      } else if ((options.pendingBills?.length ?? 0) > 0) {
        warnings.push(`${label}: Reference "${cleanName}" was not found in open pending bills.`);
      }
    }
  });

  const differencePaise = targetPaise - allocatedPaise;
  const differenceAmount = roundToPaise(differencePaise / 100);
  const allocatedAmount = roundToPaise(allocatedPaise / 100);

  if (allocations.length > 0 && Math.abs(differencePaise) >= 1) {
    const direction = differencePaise > 0 ? 'Unallocated' : 'Over-allocated';
    errors.push(
      `Bill reconciliation mismatch (${direction} ₹${formatInrAmount(Math.abs(differenceAmount))}). Total allocated must equal ₹${formatInrAmount(targetAmount)} within ₹0.01 precision.`
    );
  }

  let creditLimitResult: AnkePartyCreditLimitResult | null = null;
  if (options.ledger) {
    creditLimitResult = evaluatePartyCreditLimit(
      options.ledger,
      options.currentPartyNetDr ?? 0,
      allocations,
      options.lineSide ?? 'Dr',
      { silent: options.silentCreditToast }
    );
    if (creditLimitResult.exceeded) {
      if (creditLimitResult.action === 'Block') {
        errors.push(creditLimitResult.message);
      } else {
        warnings.push(creditLimitResult.message);
      }
    }
  }

  return {
    valid: errors.length === 0,
    targetAmount,
    allocatedAmount,
    differenceAmount,
    differencePaise,
    creditLimitResult,
    errors,
    warnings,
  };
}

// ============================================================================
// 5. Pure HTML Renderer (60-30-10 Matte Ivory, XSS-Safe — Rules 1, 2, 91)
// ============================================================================

export interface RenderBillWiseAllocationHtmlContext {
  ledger: AnkeLedgerMasterRecord;
  voucherType: string;
  voucherDate: string;
  lineSide: AnkeEntrySide;
  lineAmount: number;
  rows: readonly AnkeBillAllocationItem[];
  pendingBills: readonly AnkePendingBillRecord[];
  activeRowIndex: number;
  validation: AnkeBillAllocationValidationResult;
}

export function renderBillWiseAllocationHtml(ctx: RenderBillWiseAllocationHtmlContext): string {
  const {
    ledger,
    voucherType,
    voucherDate,
    lineSide,
    lineAmount,
    rows,
    pendingBills,
    activeRowIndex,
    validation,
  } = ctx;

  const oppositePendingCount = pendingBills.filter((b) => b.side !== lineSide).length;
  const msmeRiskCount = pendingBills.filter((b) => b.isMsme43BhAtRisk).length;
  const isBalanced = validation.differencePaise === 0 && validation.allocatedAmount > 0;

  const creditBannerHtml =
    validation.creditLimitResult && validation.creditLimitResult.exceeded
      ? `
        <div class="anke-bb-credit-banner ${validation.creditLimitResult.action === 'Block' ? 'is-block' : 'is-warn'}" role="alert" data-bb-credit-banner="1">
          ${escapeAnkeHtml(validation.creditLimitResult.message)}
        </div>
      `
      : '';

  const rowsHtml = rows
    .map((row, idx) => {
      const isActive = idx === activeRowIndex;
      const isOnAccount = row.refType === 'On Account';
      const isAgst = row.refType === 'Agst Ref';
      const matchedPending = isAgst
        ? pendingBills.find((b) => normalizeKey(b.refName) === normalizeKey(row.refName))
        : null;

      return `
        <tr class="${isActive ? 'is-active-row' : ''}" data-bb-row="${idx}">
          <td style="width: 18%;">
            <select class="anke-select" data-bb-type="${idx}" data-anke-nav="1">
              ${ANKE_BILL_REF_TYPES.map(
                (t) =>
                  `<option value="${escapeAnkeHtml(t)}" ${row.refType === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
              ).join('')}
            </select>
          </td>
          <td style="width: 34%;">
            <input
              type="text"
              class="anke-input"
              autocomplete="off"
              placeholder="${isOnAccount ? 'On Account (No Ref)' : isAgst ? 'Focus for Pending Bills Drawer...' : 'Bill / Invoice Ref No.'}"
              value="${escapeAnkeHtml(isOnAccount ? '' : row.refName)}"
              ${isOnAccount ? 'disabled' : ''}
              data-bb-ref="${idx}"
              data-anke-nav="1"
            />
            ${
              matchedPending && matchedPending.isMsme43BhAtRisk
                ? `<div class="anke-bb-msme-tag">MSME 43B(h) ${matchedPending.msmeStatutoryLimitDays}d deadline (${matchedPending.msmeDaysRemaining !== null && matchedPending.msmeDaysRemaining < 0 ? `${Math.abs(matchedPending.msmeDaysRemaining)}d breached` : `${matchedPending.msmeDaysRemaining}d left`})</div>`
                : ''
            }
          </td>
          <td style="width: 20%;">
            <input
              type="text"
              class="anke-input"
              placeholder="YYYY-MM-DD"
              value="${escapeAnkeHtml(row.dueDate || '')}"
              ${isOnAccount ? 'disabled' : ''}
              data-bb-due="${idx}"
              data-anke-date="1"
              data-anke-nav="1"
            />
          </td>
          <td class="is-num" style="width: 20%;">
            <input
              type="text"
              class="anke-input anke-input-num"
              placeholder="0.00"
              value="${row.amount > 0 ? escapeAnkeHtml(row.amount.toFixed(2)) : ''}"
              data-bb-amount="${idx}"
              data-anke-math="1"
              data-anke-nav="1"
            />
          </td>
          <td style="width: 8%; text-align: right;">
            <button type="button" class="anke-sec-preset-btn" data-bb-del="${idx}" title="Remove Allocation Row">×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="anke-bb-modal" data-bb-modal="1">
      <div class="anke-bb-head">
        <div>
          <h2 class="anke-bb-title">Bill-wise Details for ${escapeAnkeHtml(ledger.name)}</h2>
          <div class="anke-bb-meta">
            ${escapeAnkeHtml(voucherType)} · ${escapeAnkeHtml(voucherDate)} · Target: ₹ ${escapeAnkeHtml(formatInrAmount(lineAmount))} ${escapeAnkeHtml(lineSide)} · Open Bills: ${oppositePendingCount}${msmeRiskCount > 0 ? ` · MSME 43B(h) At Risk: ${msmeRiskCount}` : ''}
          </div>
        </div>
        <div class="anke-bb-head-actions">
          <button
            type="button"
            class="anke-btn anke-btn-secondary"
            data-bb-fifo="1"
            ${oppositePendingCount === 0 ? 'disabled' : ''}
            title="Distribute amount across oldest pending bills chronologically (Alt+F)"
          >
            [Alt+F] Auto-Settle Oldest Bills (FIFO)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-bb-close="1">Close (Esc)</button>
        </div>
      </div>

      <div class="anke-bb-body">
        <div class="anke-bb-summary-bar ${isBalanced ? 'is-balanced' : 'is-mismatch'}">
          <span>
            ${
              isBalanced
                ? 'Reconciled to ₹0.00 difference — ready to accept.'
                : validation.differencePaise > 0
                ? `Unallocated Balance: ₹ ${escapeAnkeHtml(formatInrAmount(validation.differenceAmount))}`
                : `Over-Allocated By: ₹ ${escapeAnkeHtml(formatInrAmount(Math.abs(validation.differenceAmount)))}`
            }
          </span>
          <div class="anke-bb-summary-figures">
            <span>Target: ₹ ${escapeAnkeHtml(formatInrAmount(validation.targetAmount))}</span>
            <span>Allocated: ₹ ${escapeAnkeHtml(formatInrAmount(validation.allocatedAmount))}</span>
          </div>
        </div>

        ${creditBannerHtml}

        <div class="anke-bb-table-wrap">
          <table class="anke-bb-table">
            <thead>
              <tr>
                <th>Type of Ref</th>
                <th>Bill / Reference Name</th>
                <th>Due Date</th>
                <th class="is-num">Amount (₹)</th>
                <th style="text-align: right;">Row</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="anke-bb-foot">
        <div style="display: flex; align-items: center; gap: 10px;">
          <button type="button" class="anke-btn anke-btn-secondary" data-bb-add="1">+ Add Split Row</button>
          <span class="anke-sec-section-note">Agst Ref opens Left-Overlay Pending Bills Drawer · Alt+F FIFO · Ctrl+A Accept</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <button type="button" class="anke-btn anke-btn-secondary" data-bb-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-bb-confirm="1">Accept Bills (Ctrl+A)</button>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// 6. Interactive Popover + Rule 100 Left-Overlay Pending Bills Drawer
// ============================================================================

/**
 * Opens the matte 60-30-10 Bill-by-Bill Reference Popover wired to `attachUniversalAnkeKeyboard`
 * and a Rule 100 Left-Overlay Pending Bills Drawer (`renderFuzzySelectionList`) directly over
 * the left F-series sidebar whenever `Agst Ref` is focused.
 */
export async function openBillWiseAllocationDrawer(
  options: OpenBillWiseAllocationDrawerOptions
): Promise<AnkeBillWiseAllocationDrawerHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const targetAmount = roundToPaise(Math.abs(Number(options.lineAmount) || 0));
  const defaultDueDate = calculateDueDateFromCreditDays(
    options.voucherDate,
    Number(options.ledger.creditPeriodDays) || 0
  );

  if (options.enforceFeatureFlag !== false && !shouldTriggerBillByBill(companyId, options.ledger)) {
    return {
      backdropEl: null,
      keyboard: null,
      getAllocations: () => [...(options.existingAllocations ?? [])],
      getPendingBills: () => [...(options.pendingBills ?? [])],
      validate: () =>
        validateBillAllocations(targetAmount, options.existingAllocations ?? [], {
          ledger: options.ledger,
          lineSide: options.lineSide,
          silentCreditToast: true,
        }),
      autoSettleFifo: () => [],
      confirm: () => false,
      close: () => {
        options.onCancel?.();
      },
    };
  }

  const pendingBills: AnkePendingBillRecord[] = options.pendingBills
    ? options.pendingBills.map((b) => ({ ...b }))
    : await getPartyPendingBills(companyId, options.ledger.id, {
        fyKey: options.fyKey,
        asOfIsoDate: options.voucherDate,
        excludeVoucherId: options.excludeVoucherId,
        ledger: options.ledger,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });

  const oppositeBills = pendingBills.filter((b) => b.side !== options.lineSide);
  const defaultRefType: AnkeBillRefType =
    oppositeBills.length > 0 &&
    (options.voucherType === 'F5_PAYMENT' || options.voucherType === 'F6_RECEIPT')
      ? 'Agst Ref'
      : 'New Ref';

  let rows: AnkeBillAllocationItem[] =
    options.existingAllocations && options.existingAllocations.length > 0
      ? options.existingAllocations.map((a) => ({
          ...a,
          amount: roundToPaise(Math.abs(Number(a.amount) || 0)),
          side: a.side ?? options.lineSide,
        }))
      : [
          {
            refType: defaultRefType,
            refName: defaultRefType === 'New Ref' ? (options.voucherNo || '') : '',
            billDate: options.voucherDate,
            dueDate: defaultRefType === 'New Ref' ? defaultDueDate : '',
            creditDays: Number(options.ledger.creditPeriodDays) || 0,
            amount: targetAmount,
            side: options.lineSide,
          },
        ];

  let activeRowIndex = 0;
  let drawerRowIndex: number | null = null;
  let fuzzyHandle: AnkeFuzzySelectionHandle<AnkePendingBillRecord> | null = null;
  let destroyed = false;

  const host = options.hostElement ?? document.body;
  const backdrop = document.createElement('div');
  backdrop.className = 'anke-bb-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', `Bill-wise Details for ${options.ledger.name}`);

  const leftDrawerEl = document.createElement('aside');
  leftDrawerEl.className = 'anke-bb-left-drawer';
  leftDrawerEl.setAttribute('aria-label', 'Pending Bills Selection Drawer');
  leftDrawerEl.hidden = true;
  leftDrawerEl.innerHTML = `
    <div class="anke-bb-left-drawer-head">
      <div>
        <div class="anke-bb-left-drawer-title">Pending Bills — ${escapeAnkeHtml(options.ledger.name)}</div>
        <div class="anke-bb-left-drawer-sub">Type to fuzzy filter · Enter to settle · Esc close</div>
      </div>
      <button type="button" class="anke-sec-preset-btn" data-bb-drawer-close="1">Esc</button>
    </div>
    <div class="anke-bb-left-drawer-body" data-bb-drawer-body="1"></div>
  `;

  const modalHost = document.createElement('div');
  backdrop.appendChild(leftDrawerEl);
  backdrop.appendChild(modalHost);
  host.appendChild(backdrop);

  const drawerBodyEl = leftDrawerEl.querySelector<HTMLElement>('[data-bb-drawer-body="1"]')!;

  const getValidation = (silentCreditToast = true): AnkeBillAllocationValidationResult =>
    validateBillAllocations(targetAmount, rows, {
      ledger: options.ledger,
      pendingBills,
      currentPartyNetDr: options.currentPartyNetDr ?? 0,
      lineSide: options.lineSide,
      silentCreditToast,
    });

  const closePendingDrawer = () => {
    drawerRowIndex = null;
    if (fuzzyHandle) {
      fuzzyHandle.destroy();
      fuzzyHandle = null;
    }
    leftDrawerEl.hidden = true;
  };

  const computeRemainingPendingForBill = (
    bill: AnkePendingBillRecord,
    excludingRowIdx: number
  ): number => {
    const usedElsewherePaise = rows.reduce((sum, r, i) => {
      if (i === excludingRowIdx) return sum;
      if (r.refType !== 'Agst Ref') return sum;
      if (normalizeKey(r.refName) !== normalizeKey(bill.refName)) return sum;
      return sum + toPaise(r.amount);
    }, 0);
    return roundToPaise(Math.max(0, toPaise(bill.pendingAmount) - usedElsewherePaise) / 100);
  };

  const openPendingDrawerForRow = (rowIndex: number, initialQuery = '') => {
    if (destroyed) return;
    drawerRowIndex = rowIndex;
    leftDrawerEl.hidden = false;

    if (fuzzyHandle) {
      fuzzyHandle.destroy();
      fuzzyHandle = null;
    }

    const selectableBills = pendingBills
      .map((b) => ({
        ...b,
        pendingAmount: computeRemainingPendingForBill(b, rowIndex),
      }))
      .filter((b) => toPaise(b.pendingAmount) > 0);

    fuzzyHandle = renderFuzzySelectionList<AnkePendingBillRecord>(drawerBodyEl, selectableBills, {
      overlayMode: 'inline',
      open: true,
      showSearchInput: false,
      query: initialQuery,
      emptyMessage: 'No open pending bills remaining for this party.',
      searchFields: ['refName', 'billDate', 'dueDate'] as (keyof AnkePendingBillRecord)[],
      getId: (item) => item.refName,
      getLabel: (item) => item.refName,
      getSubtitle: (item) => {
        const overdueTxt = item.overdueDays > 0 ? `Overdue ${item.overdueDays}d` : `Due ${item.dueDate}`;
        const msmeTxt = item.isMsme43BhAtRisk ? ` · MSME 43B(h)` : '';
        return `${item.billDate} · ${overdueTxt}${msmeTxt}`;
      },
      getRightText: (item) => `₹ ${formatInrAmount(item.pendingAmount)} ${item.side}`,
      getBadge: (item) => (item.isMsme43BhAtRisk ? '43B(h)' : item.refType === 'Advance' ? 'ADV' : ''),
      getContextHint: (item): AnkeFuzzyContextHint => ({
        title: `${item.refName} (${item.refType})`,
        liveBalance: `₹ ${formatInrAmount(item.pendingAmount)} ${item.side}`,
        lines: [
          { label: 'Bill / Due Date', value: `${item.billDate} → ${item.dueDate}` },
          {
            label: 'Original / Settled',
            value: `₹ ${formatInrAmount(item.originalAmount)} / ₹ ${formatInrAmount(item.settledAmount)}`,
          },
          ...(item.msmeStatutoryLimitDays
            ? [
                {
                  label: `MSME 43B(h) (${item.msmeStatutoryLimitDays}d)`,
                  value: item.isMsme43BhAtRisk
                    ? `AT RISK — Deadline ${item.msmeStatutoryDueDate}`
                    : `Safe — Deadline ${item.msmeStatutoryDueDate}`,
                  tone: (item.isMsme43BhAtRisk ? 'maroon' : 'default') as 'maroon' | 'default',
                },
              ]
            : []),
        ],
      }),
      onSelect: (selected) => {
        const targetRow = rows[rowIndex];
        if (!targetRow) return;

        // Calculate remaining unallocated voucher line amount excluding this row
        const allocatedElsewherePaise = rows.reduce(
          (sum, r, i) => (i === rowIndex ? sum : sum + toPaise(r.amount)),
          0
        );
        const remainingLinePaise = Math.max(0, toPaise(targetAmount) - allocatedElsewherePaise);
        const billAvailPaise = toPaise(selected.pendingAmount);
        const autoFillPaise =
          remainingLinePaise > 0 ? Math.min(remainingLinePaise, billAvailPaise) : billAvailPaise;

        targetRow.refType = 'Agst Ref';
        targetRow.refName = selected.refName;
        targetRow.billDate = selected.billDate;
        targetRow.dueDate = selected.dueDate;
        targetRow.amount = roundToPaise(autoFillPaise / 100);

        // If unallocated balance remains on the voucher line, automatically add next split row
        const nextUnallocatedPaise = Math.max(0, remainingLinePaise - autoFillPaise);
        if (nextUnallocatedPaise > 0 && rowIndex === rows.length - 1) {
          rows.push({
            refType: 'Agst Ref',
            refName: '',
            billDate: options.voucherDate,
            dueDate: '',
            amount: roundToPaise(nextUnallocatedPaise / 100),
            side: options.lineSide,
          });
          activeRowIndex = rows.length - 1;
        }

        closePendingDrawer();
        renderModal();
      },
      onClose: () => closePendingDrawer(),
    });
  };

  const handleAutoSettleFifo = (): AnkeBillAllocationItem[] => {
    const settled = autoSettleOldestBillsFifo(targetAmount, pendingBills, {
      settlementSide: options.lineSide,
      remainderRefType: 'On Account',
      voucherDate: options.voucherDate,
    });
    if (settled.length === 0) {
      showToast('No open pending bills available for FIFO auto-settlement.', 'info', 2000);
      return [];
    }
    rows = settled;
    activeRowIndex = 0;
    closePendingDrawer();
    renderModal();
    showToast(
      `FIFO settled ${settled.filter((r) => r.refType === 'Agst Ref').length} oldest bill(s).`,
      'success',
      2000
    );
    return rows.map((r) => ({ ...r }));
  };

  const handleConfirm = (): boolean => {
    const validation = getValidation(false);
    if (!validation.valid) {
      showToast(validation.errors[0] || 'Fix highlighted Bill-by-Bill errors first.', 'warning', 2000);
      return false;
    }
    const finalAllocs = rows.map((r) => ({
      ...r,
      refName: r.refType === 'On Account' ? '' : r.refName.trim(),
      amount: roundToPaise(r.amount),
      side: options.lineSide,
    }));
    const summaryText = summarizeBillAllocations(finalAllocs);
    cleanup();
    options.onConfirm(finalAllocs, {
      creditLimitResult: validation.creditLimitResult,
      summaryText,
    });
    return true;
  };

  const onAltFKeydown = (e: KeyboardEvent) => {
    if (destroyed) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      handleAutoSettleFifo();
    }
  };

  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    closePendingDrawer();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onAltFKeydown, true);
    }
    keyboard.destroy();
    backdrop.remove();
  };

  const handleCancel = () => {
    if (destroyed) return;
    if (drawerRowIndex !== null) {
      closePendingDrawer();
      return;
    }
    cleanup();
    options.onCancel?.();
  };

  leftDrawerEl
    .querySelector<HTMLButtonElement>('[data-bb-drawer-close="1"]')
    ?.addEventListener('click', () => closePendingDrawer());

  const renderModal = () => {
    if (destroyed) return;
    const validation = getValidation(true);
    modalHost.innerHTML = renderBillWiseAllocationHtml({
      ledger: options.ledger,
      voucherType: options.voucherType || 'Voucher',
      voucherDate: options.voucherDate,
      lineSide: options.lineSide,
      lineAmount: targetAmount,
      rows,
      pendingBills,
      activeRowIndex,
      validation,
    });

    modalHost
      .querySelector<HTMLButtonElement>('[data-bb-fifo="1"]')
      ?.addEventListener('click', () => handleAutoSettleFifo());
    modalHost
      .querySelector<HTMLButtonElement>('[data-bb-close="1"]')
      ?.addEventListener('click', () => handleCancel());
    modalHost
      .querySelector<HTMLButtonElement>('[data-bb-cancel="1"]')
      ?.addEventListener('click', () => handleCancel());
    modalHost
      .querySelector<HTMLButtonElement>('[data-bb-confirm="1"]')
      ?.addEventListener('click', () => handleConfirm());

    modalHost
      .querySelector<HTMLButtonElement>('[data-bb-add="1"]')
      ?.addEventListener('click', () => {
        const val = getValidation(true);
        const rem = Math.max(0, val.differenceAmount);
        rows.push({
          refType: oppositeBills.length > 0 ? 'Agst Ref' : 'New Ref',
          refName: '',
          billDate: options.voucherDate,
          dueDate: oppositeBills.length > 0 ? '' : defaultDueDate,
          amount: rem,
          side: options.lineSide,
        });
        activeRowIndex = rows.length - 1;
        renderModal();
      });

    modalHost.querySelectorAll<HTMLSelectElement>('[data-bb-type]').forEach((el) => {
      const idx = Number(el.getAttribute('data-bb-type'));
      el.addEventListener('change', () => {
        const nextType = el.value as AnkeBillRefType;
        const row = rows[idx];
        if (!row) return;
        row.refType = nextType;
        if (nextType === 'New Ref') {
          if (!row.refName) row.refName = options.voucherNo || '';
          row.billDate = options.voucherDate;
          row.dueDate = defaultDueDate;
          closePendingDrawer();
        } else if (nextType === 'On Account') {
          row.refName = '';
          row.dueDate = '';
          closePendingDrawer();
        } else if (nextType === 'Advance') {
          if (!row.refName) row.refName = options.voucherNo ? `ADV-${options.voucherNo}` : 'ADV';
          row.billDate = options.voucherDate;
          row.dueDate = options.voucherDate;
          closePendingDrawer();
        }
        renderModal();
        if (nextType === 'Agst Ref') {
          openPendingDrawerForRow(idx, row.refName);
        }
      });
    });

    modalHost.querySelectorAll<HTMLInputElement>('[data-bb-ref]').forEach((el) => {
      const idx = Number(el.getAttribute('data-bb-ref'));
      el.addEventListener('focus', () => {
        activeRowIndex = idx;
        if (rows[idx]?.refType === 'Agst Ref') {
          openPendingDrawerForRow(idx, el.value);
        } else {
          closePendingDrawer();
        }
      });
      el.addEventListener('input', () => {
        if (rows[idx]) rows[idx].refName = el.value;
        if (rows[idx]?.refType === 'Agst Ref') {
          if (drawerRowIndex !== idx) openPendingDrawerForRow(idx, el.value);
          else fuzzyHandle?.setQuery(el.value);
        }
      });
    });

    modalHost.querySelectorAll<HTMLInputElement>('[data-bb-due]').forEach((el) => {
      const idx = Number(el.getAttribute('data-bb-due'));
      el.addEventListener('blur', () => {
        const parsed = parseSmartDate(el.value, options.voucherDate) || el.value.trim();
        if (rows[idx]) rows[idx].dueDate = parsed;
        el.value = parsed;
      });
    });

    modalHost.querySelectorAll<HTMLInputElement>('[data-bb-amount]').forEach((el) => {
      const idx = Number(el.getAttribute('data-bb-amount'));
      el.addEventListener('blur', () => {
        const evaluated = evaluateMathInput(el.value);
        const numeric = evaluated !== null ? roundToPaise(Math.max(0, evaluated)) : 0;
        if (rows[idx]) {
          rows[idx].amount = numeric;
          renderModal();
        }
      });
    });

    modalHost.querySelectorAll<HTMLButtonElement>('[data-bb-del]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-bb-del'));
      btn.addEventListener('click', () => {
        if (rows.length <= 1) {
          rows[0] = {
            refType: defaultRefType,
            refName: defaultRefType === 'New Ref' ? (options.voucherNo || '') : '',
            billDate: options.voucherDate,
            dueDate: defaultRefType === 'New Ref' ? defaultDueDate : '',
            amount: targetAmount,
            side: options.lineSide,
          };
        } else {
          rows.splice(idx, 1);
          activeRowIndex = Math.max(0, Math.min(activeRowIndex, rows.length - 1));
        }
        renderModal();
      });
    });
  };

  renderModal();

  const keyboard = attachUniversalAnkeKeyboard(modalHost, {
    companyId,
    screenName: 'Bill-by-Bill Reference Allocation',
    isLeftDrawerOpen: () => drawerRowIndex !== null && Boolean(fuzzyHandle?.isOpen()),
    moveDrawerHighlight: (delta) => {
      if (!fuzzyHandle || !fuzzyHandle.isOpen()) return false;
      fuzzyHandle.moveHighlight(delta);
      return true;
    },
    selectDrawerHighlight: () => {
      if (!fuzzyHandle || !fuzzyHandle.isOpen()) return false;
      return fuzzyHandle.selectActive() !== null;
    },
    onSave: () => {
      handleConfirm();
    },
    onEscape: () => handleCancel(),
    getCurrentIsoDate: () => options.voucherDate,
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onAltFKeydown, true);
  }

  keyboard.focusFirst();

  return {
    backdropEl: backdrop,
    keyboard,
    getAllocations: () => rows.map((r) => ({ ...r })),
    getPendingBills: () => pendingBills.map((b) => ({ ...b })),
    validate: () => getValidation(true),
    autoSettleFifo: handleAutoSettleFifo,
    confirm: handleConfirm,
    close: handleCancel,
  };
}
