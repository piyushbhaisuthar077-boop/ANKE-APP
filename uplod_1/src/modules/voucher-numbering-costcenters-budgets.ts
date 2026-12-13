/**
 * ANKE CLOUD OS — VOUCHER NUMBERING ENGINE, COST CENTERS & BUDGET VARIANCE GUARD
 * Enforces Rules 1, 2, 3, 5, 8, 11, 12, 16, 17, 19, 25, 26, 28, 32, 39, 48, 49, 62,
 * 65, 66, 67, 68, 88, 91, 92, 97, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Configurable Voucher Numbering Engine & Sub-Series (`generateNextVoucherNumber`,
 *    `commitVoucherNumber`, `handleVoucherDeletionNumbering` — Rules 28, 67, 100):
 *    - Defaults all 8 voucher types (`F4_CONTRA`, `F5_PAYMENT`, `F6_RECEIPT`, `F7_JOURNAL`,
 *      `F8_SALES`, `F9_PURCHASE`, `CREDIT_NOTE`, `DEBIT_NOTE`) to `method: "AUTOMATIC"`.
 *    - Supports custom sub-series (e.g., `B2B Tax Invoice`, `Retail Cash Bill`, `Branch Series`)
 *      persisted encrypted inside `Anke_Cloud_OS_Vault/CMP_XXXXX/company.anke`.
 *    - Supports all 5 methods (`AUTOMATIC`, `AUTOMATIC_MANUAL_OVERRIDE`, `MANUAL`,
 *      `MULTI_USER_AUTO`, `NONE`), `startingNumber`, `zeroPaddingWidth`, `prefix`, `suffix`,
 *      `restartFrequency` (`YEARLY`, `MONTHLY`, `DAILY`, `NEVER`), and `deletionBehavior`
 *      (`RETAIN_ORIGINAL` default for GST continuity vs `RENUMBER_VOUCHERS`).
 * 2. Cost Categories, Cost Centers & Percentage/Amount Split Modal (`openCostCenterAllocationModal`
 *    — Rules 8, 11, 48, 100):
 *    - Respects `isFeatureEnabled(companyId, "enableCostCenters")` from `company-features-f11.ts`.
 *    - Persists Cost Categories and Cost Centers in encrypted `masters.anke` with cycle prevention
 *      and linked-voucher deletion protection.
 *    - Provides an inline keyboard-first `openCostCenterAllocationModal` with `%` and `₹` split
 *      inputs, inline arithmetic evaluation, Left-Overlay Cost Center drawer, and strict `₹0.01`
 *      reconciliation validation.
 * 3. Budgets & Overspend Variance Guard (`checkBudgetVariance` — Rules 49, 100):
 *    - Persists Ledger-wise and Group-wise Budgets (`MONTHLY`, `QUARTERLY`, `ANNUAL`) in `masters.anke`.
 *    - Computes exact 1-paisa Budget vs Actual spend and triggers a non-blocking 2-second Toast
 *      warning whenever actual + incoming spend exceeds budgeted limits.
 * 4. Full-Width 60-30-10 Matte Ivory Management Screen (`openNumberingCostCentersAndBudgetsScreen`)
 *    wired to `renderAnkeShell`, Left-Overlay Selection Drawers, and `attachUniversalAnkeKeyboard`.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeMastersFile,
  AnkeNumberingRestart,
  AnkeVaultEngine,
  AnkeVoucherNumberingConfig,
  AnkeVoucherNumberingMethod,
  AnkeVouchersFile,
  DEFAULT_COMPANY_FEATURES,
  ankeVaultEngine,
  createDefaultVoucherNumbering,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
import {
  AnkeLedgerRecord,
  AnkeVoucherRecord,
  roundToPaise,
  toPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  fuzzyFilterRecords,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import { getActiveCompanyContext } from './company-manager';
import { isFeatureEnabled, loadCompanyFeatureConfig } from './company-features-f11';
import {
  AnkeAccountGroup,
  formatInrAmount,
  initializeDefaultChartOfAccounts,
} from './chart-of-accounts';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// 1. Types & Constants — Voucher Numbering & Sub-Series (Rule 28)
// ============================================================================

export type AnkeVoucherTypeCode =
  | 'F4_CONTRA'
  | 'F5_PAYMENT'
  | 'F6_RECEIPT'
  | 'F7_JOURNAL'
  | 'F8_SALES'
  | 'F9_PURCHASE'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'STOCK_JOURNAL'
  | 'PHYSICAL_STOCK'
  | 'MANUFACTURING_JOURNAL'
  | 'SALES_QUOTATION'
  | 'PURCHASE_QUOTATION'
  | 'SALES_ORDER'
  | 'PURCHASE_ORDER'
  | 'DELIVERY_CHALLAN'
  | 'RECEIPT_NOTE'
  | 'REJECTION_IN'
  | 'REJECTION_OUT';

export type AnkeNumberingMethodCode =
  | 'AUTOMATIC'
  | 'AUTOMATIC_MANUAL_OVERRIDE'
  | 'MANUAL'
  | 'MULTI_USER_AUTO'
  | 'NONE';

export type AnkeRestartFrequencyCode = 'YEARLY' | 'MONTHLY' | 'DAILY' | 'NEVER';

export type AnkeDeletionBehaviorCode = 'RETAIN_ORIGINAL' | 'RENUMBER_VOUCHERS';

export interface AnkeVoucherTypeDescriptor {
  code: AnkeVoucherTypeCode;
  label: string;
  shortcut: string;
  defaultPrefix: string;
  legacyKey: string;
}

export const ANKE_VOUCHER_TYPES: readonly AnkeVoucherTypeDescriptor[] = Object.freeze([
  { code: 'F4_CONTRA', label: 'F4: Contra', shortcut: 'F4', defaultPrefix: 'CNT/', legacyKey: 'CONTRA' },
  { code: 'F5_PAYMENT', label: 'F5: Payment', shortcut: 'F5', defaultPrefix: 'PAY/', legacyKey: 'PAYMENT' },
  { code: 'F6_RECEIPT', label: 'F6: Receipt', shortcut: 'F6', defaultPrefix: 'REC/', legacyKey: 'RECEIPT' },
  { code: 'F7_JOURNAL', label: 'F7: Journal', shortcut: 'F7', defaultPrefix: 'JRN/', legacyKey: 'JOURNAL' },
  { code: 'F8_SALES', label: 'F8: Sales', shortcut: 'F8', defaultPrefix: 'INV/', legacyKey: 'SALES' },
  { code: 'F9_PURCHASE', label: 'F9: Purchase', shortcut: 'F9', defaultPrefix: 'PUR/', legacyKey: 'PURCHASE' },
  { code: 'CREDIT_NOTE', label: 'Credit Note', shortcut: 'Alt+F6', defaultPrefix: 'CN/', legacyKey: 'CREDIT_NOTE' },
  { code: 'DEBIT_NOTE', label: 'Debit Note', shortcut: 'Alt+F5', defaultPrefix: 'DN/', legacyKey: 'DEBIT_NOTE' },
  { code: 'STOCK_JOURNAL', label: 'Stock Journal', shortcut: 'Alt+F7', defaultPrefix: 'SJ/', legacyKey: 'STOCK_JOURNAL' },
  { code: 'PHYSICAL_STOCK', label: 'Physical Stock', shortcut: 'Alt+F10', defaultPrefix: 'PS/', legacyKey: 'PHYSICAL_STOCK' },
  { code: 'MANUFACTURING_JOURNAL', label: 'Manufacturing Journal', shortcut: 'Alt+F7', defaultPrefix: 'MFG/', legacyKey: 'MANUFACTURING_JOURNAL' },
  { code: 'SALES_QUOTATION', label: 'Sales Quotation', shortcut: 'Alt+Q', defaultPrefix: 'SQ/', legacyKey: 'SALES_QUOTATION' },
  { code: 'PURCHASE_QUOTATION', label: 'Purchase Quotation', shortcut: 'Alt+Shift+Q', defaultPrefix: 'PQ/', legacyKey: 'PURCHASE_QUOTATION' },
  { code: 'SALES_ORDER', label: 'Sales Order', shortcut: 'Ctrl+F8', defaultPrefix: 'SO/', legacyKey: 'SALES_ORDER' },
  { code: 'PURCHASE_ORDER', label: 'Purchase Order', shortcut: 'Ctrl+F9', defaultPrefix: 'PO/', legacyKey: 'PURCHASE_ORDER' },
  { code: 'DELIVERY_CHALLAN', label: 'Delivery Note / Challan', shortcut: 'Alt+F8', defaultPrefix: 'DC/', legacyKey: 'DELIVERY_CHALLAN' },
  { code: 'RECEIPT_NOTE', label: 'Receipt Note', shortcut: 'Alt+F9', defaultPrefix: 'RN/', legacyKey: 'RECEIPT_NOTE' },
  { code: 'REJECTION_IN', label: 'Rejection In', shortcut: 'Ctrl+F6', defaultPrefix: 'RI/', legacyKey: 'REJECTION_IN' },
  { code: 'REJECTION_OUT', label: 'Rejection Out', shortcut: 'Ctrl+F5', defaultPrefix: 'RO/', legacyKey: 'REJECTION_OUT' },
]);

export const ANKE_NUMBERING_METHODS: readonly {
  code: AnkeNumberingMethodCode;
  label: string;
  description: string;
}[] = Object.freeze([
  {
    code: 'AUTOMATIC',
    label: 'Automatic',
    description: 'Sequential auto-numbering managed by Anke Cloud OS.',
  },
  {
    code: 'AUTOMATIC_MANUAL_OVERRIDE',
    label: 'Automatic (Manual Override)',
    description: 'Auto-suggests next number while allowing verified manual edits.',
  },
  {
    code: 'MANUAL',
    label: 'Manual',
    description: 'Operator enters custom voucher number with duplicate prevention.',
  },
  {
    code: 'MULTI_USER_AUTO',
    label: 'Multi-User Auto',
    description: 'Concurrency-safe atomic sequence allocation at save time.',
  },
  {
    code: 'NONE',
    label: 'None',
    description: 'Disables voucher numbering for this series.',
  },
]);

export const ANKE_RESTART_FREQUENCIES: readonly {
  code: AnkeRestartFrequencyCode;
  label: string;
}[] = Object.freeze([
  { code: 'YEARLY', label: 'Yearly (Indian FY: 1 Apr – 31 Mar)' },
  { code: 'MONTHLY', label: 'Monthly (Calendar Month)' },
  { code: 'DAILY', label: 'Daily (Per Date)' },
  { code: 'NEVER', label: 'Never (Continuous Sequence)' },
]);

export const ANKE_DELETION_BEHAVIORS: readonly {
  code: AnkeDeletionBehaviorCode;
  label: string;
  description: string;
}[] = Object.freeze([
  {
    code: 'RETAIN_ORIGINAL',
    label: 'Retain Original Voucher No. (GST Compliant)',
    description: 'Preserves existing invoice numbers when a voucher is deleted.',
  },
  {
    code: 'RENUMBER_VOUCHERS',
    label: 'Renumber Subsequent Vouchers',
    description: 'Closes numbering gaps by renumbering later vouchers in the bucket.',
  },
]);

export interface AnkeVoucherNumberingSeries {
  id: string;
  voucherType: AnkeVoucherTypeCode;
  name: string;
  method: AnkeNumberingMethodCode;
  startingNumber: number;
  zeroPaddingWidth: number;
  prefix: string;
  suffix: string;
  restartFrequency: AnkeRestartFrequencyCode;
  deletionBehavior: AnkeDeletionBehaviorCode;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeCommittedVoucherEntry {
  voucherNumber: string;
  sequenceNumber: number | null;
  voucherId?: string;
  voucherIsoDate: string;
  committedAt: string;
  status: 'ACTIVE' | 'DELETED_RETAINED';
}

export interface AnkeSeriesBucketCounter {
  bucketKey: string;
  nextSequence: number;
  entries: AnkeCommittedVoucherEntry[];
  updatedAt: string;
}

export interface AnkeVoucherNumberingStateStore {
  /** Keyed by `${seriesId}::${bucketKey}` */
  buckets: Record<string, AnkeSeriesBucketCounter>;
}

export interface SaveVoucherNumberingSeriesInput {
  id?: string;
  voucherType: AnkeVoucherTypeCode;
  name: string;
  method?: AnkeNumberingMethodCode;
  startingNumber?: number;
  zeroPaddingWidth?: number;
  prefix?: string;
  suffix?: string;
  restartFrequency?: AnkeRestartFrequencyCode;
  deletionBehavior?: AnkeDeletionBehaviorCode;
  isDefault?: boolean;
  active?: boolean;
}

export interface GenerateNextVoucherNumberResult {
  voucherNumber: string;
  sequenceNumber: number | null;
  seriesId: string;
  seriesName: string;
  voucherType: AnkeVoucherTypeCode;
  method: AnkeNumberingMethodCode;
  bucketKey: string;
  deletionBehavior: AnkeDeletionBehaviorCode;
  allowManualOverride: boolean;
  isManualOnly: boolean;
  isNone: boolean;
}

export interface CommitVoucherNumberResult {
  committed: boolean;
  voucherNumber: string;
  sequenceNumber: number | null;
  seriesId: string;
  seriesName: string;
  voucherType: AnkeVoucherTypeCode;
  method: AnkeNumberingMethodCode;
  bucketKey: string;
  wasOverridden: boolean;
  error?: string;
}

export interface VoucherDeletionNumberingResult {
  success: boolean;
  deletionBehavior: AnkeDeletionBehaviorCode;
  bucketKey: string;
  retainedDeletedNumber?: string;
  renumberMap: Array<{
    voucherId?: string;
    oldVoucherNo: string;
    newVoucherNo: string;
  }>;
  nextSequence: number;
  error?: string;
}

// ============================================================================
// 2. Types — Cost Categories, Cost Centers & Allocations (Rule 48)
// ============================================================================

export const PRIMARY_COST_CATEGORY_ID = 'CCAT_PRIMARY';

export interface AnkeCostCategory {
  id: string;
  name: string;
  alias?: string;
  allocateRevenueItems: boolean;
  allocateNonRevenueItems: boolean;
  isPrimary: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeCostCenter {
  id: string;
  name: string;
  alias?: string;
  categoryId: string;
  parentCenterId: string | null;
  defaultPercent?: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export type AnkeAllocationInputMode = 'PERCENT' | 'AMOUNT';

export interface AnkeCostCenterAllocationItem {
  categoryId: string;
  categoryName?: string;
  costCenterId: string;
  costCenterName: string;
  percentage: number;
  amount: number;
  mode?: AnkeAllocationInputMode;
}

export interface CostCenterAllocationValidationResult {
  valid: boolean;
  targetAmount: number;
  allocatedAmount: number;
  differenceAmount: number;
  differencePaise: number;
  totalPercentage: number;
  errors: string[];
}

export interface OpenCostCenterAllocationModalOptions {
  companyId?: string;
  categories?: readonly AnkeCostCategory[];
  costCenters?: readonly AnkeCostCenter[];
  ledgerName?: string;
  enforceFeatureFlag?: boolean;
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  container?: HTMLElement | null;
  onCancel?: () => void;
}

export interface AnkeCostCenterAllocationModalHandle {
  backdropEl: HTMLElement | null;
  keyboard: AnkeKeyboardController | null;
  getAllocations: () => AnkeCostCenterAllocationItem[];
  validate: () => CostCenterAllocationValidationResult;
  confirm: () => boolean;
  close: () => void;
}

// ============================================================================
// 3. Types — Budgets & Variance Guard (Rule 49)
// ============================================================================

export type AnkeBudgetTargetType = 'LEDGER' | 'GROUP';
export type AnkeBudgetPeriodType = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';

export const ANKE_BUDGET_PERIOD_TYPES: readonly {
  code: AnkeBudgetPeriodType;
  label: string;
}[] = Object.freeze([
  { code: 'MONTHLY', label: 'Monthly' },
  { code: 'QUARTERLY', label: 'Quarterly (Q1–Q4 Indian FY)' },
  { code: 'ANNUAL', label: 'Annual (Full Financial Year)' },
]);

export interface AnkeBudgetRecord {
  id: string;
  name: string;
  targetType: AnkeBudgetTargetType;
  targetId: string;
  targetName: string;
  periodType: AnkeBudgetPeriodType;
  fyKey: string;
  limitAmount: number;
  periodOverrides?: Record<string, number>;
  includeSubGroups: boolean;
  alertThresholdPercent: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface SaveBudgetInput {
  id?: string;
  name: string;
  targetType: AnkeBudgetTargetType;
  targetId: string;
  targetName?: string;
  periodType: AnkeBudgetPeriodType;
  fyKey?: string;
  limitAmount: number;
  periodOverrides?: Record<string, number>;
  includeSubGroups?: boolean;
  alertThresholdPercent?: number;
  active?: boolean;
}

export interface AnkeBudgetPeriodWindow {
  periodType: AnkeBudgetPeriodType;
  fyKey: string;
  periodKey: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
}

export interface AnkeBudgetVarianceEvaluation {
  budgetId: string;
  budgetName: string;
  targetType: AnkeBudgetTargetType;
  targetId: string;
  targetName: string;
  periodType: AnkeBudgetPeriodType;
  fyKey: string;
  periodKey: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  budgetAmount: number;
  actualBefore: number;
  newAmount: number;
  projectedActual: number;
  /** Positive = within budget remaining; Negative = overspent by this amount. */
  varianceAmount: number;
  overspendAmount: number;
  utilizationPercent: number;
  isExceeded: boolean;
  isApproachingThreshold: boolean;
  warningMessage: string | null;
}

export interface AnkeBudgetVarianceResult {
  hasBudget: boolean;
  isExceeded: boolean;
  warnings: string[];
  evaluations: AnkeBudgetVarianceEvaluation[];
}

export interface NumberingCostCenterBudgetVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface CheckBudgetVarianceOptions extends NumberingCostCenterBudgetVaultOptions {
  /** Exclude a voucher currently being altered so its previous amount is not double-counted. */
  excludeVoucherId?: string;
  /** Optional pre-loaded vouchers for deterministic/in-memory evaluations. */
  existingVouchers?: readonly AnkeVoucherRecord[];
  /** Suppress UI toast (default false — fires 2-second Toast when exceeded). */
  silentToast?: boolean;
}

export type AnkeNcbActiveTab = 'NUMBERING' | 'COST_CENTERS' | 'BUDGETS';

export interface OpenNumberingCostCentersBudgetsOptions
  extends NumberingCostCenterBudgetVaultOptions {
  companyId?: string;
  companyName?: string;
  initialTab?: AnkeNcbActiveTab;
  onOpenF11Features?: () => void;
  onClose?: () => void;
}

export interface AnkeNcbScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getActiveTab: () => AnkeNcbActiveTab;
  switchTab: (tab: AnkeNcbActiveTab) => Promise<void>;
  refresh: () => Promise<void>;
  destroy: () => void;
}

// ============================================================================
// Pure Utility & Normalization Helpers
// ============================================================================

const VOUCHER_TYPE_MAP = new Map<AnkeVoucherTypeCode, AnkeVoucherTypeDescriptor>(
  ANKE_VOUCHER_TYPES.map((d) => [d.code, d])
);

const LEGACY_TO_VOUCHER_TYPE = new Map<string, AnkeVoucherTypeCode>([
  ['CONTRA', 'F4_CONTRA'],
  ['F4_CONTRA', 'F4_CONTRA'],
  ['F4', 'F4_CONTRA'],
  ['PAYMENT', 'F5_PAYMENT'],
  ['F5_PAYMENT', 'F5_PAYMENT'],
  ['F5', 'F5_PAYMENT'],
  ['RECEIPT', 'F6_RECEIPT'],
  ['F6_RECEIPT', 'F6_RECEIPT'],
  ['F6', 'F6_RECEIPT'],
  ['JOURNAL', 'F7_JOURNAL'],
  ['F7_JOURNAL', 'F7_JOURNAL'],
  ['F7', 'F7_JOURNAL'],
  ['SALES', 'F8_SALES'],
  ['F8_SALES', 'F8_SALES'],
  ['F8', 'F8_SALES'],
  ['PURCHASE', 'F9_PURCHASE'],
  ['F9_PURCHASE', 'F9_PURCHASE'],
  ['F9', 'F9_PURCHASE'],
  ['CREDIT_NOTE', 'CREDIT_NOTE'],
  ['CN', 'CREDIT_NOTE'],
  ['ALT+F6', 'CREDIT_NOTE'],
  ['DEBIT_NOTE', 'DEBIT_NOTE'],
  ['DN', 'DEBIT_NOTE'],
  ['ALT+F5', 'DEBIT_NOTE'],
  ['STOCK_JOURNAL', 'STOCK_JOURNAL'],
  ['SJ', 'STOCK_JOURNAL'],
  ['ALT+F7', 'STOCK_JOURNAL'],
  ['PHYSICAL_STOCK', 'PHYSICAL_STOCK'],
  ['PS', 'PHYSICAL_STOCK'],
  ['ALT+F10', 'PHYSICAL_STOCK'],
  ['MANUFACTURING_JOURNAL', 'MANUFACTURING_JOURNAL'],
  ['MFG', 'MANUFACTURING_JOURNAL'],
  ['MFG_JOURNAL', 'MANUFACTURING_JOURNAL'],
  ['SALES_QUOTATION', 'SALES_QUOTATION'],
  ['SQ', 'SALES_QUOTATION'],
  ['PROFORMA', 'SALES_QUOTATION'],
  ['PROFORMA_ESTIMATE', 'SALES_QUOTATION'],
  ['QUOTATION', 'SALES_QUOTATION'],
  ['PURCHASE_QUOTATION', 'PURCHASE_QUOTATION'],
  ['PQ', 'PURCHASE_QUOTATION'],
  ['VENDOR_QUOTE', 'PURCHASE_QUOTATION'],
  ['SALES_ORDER', 'SALES_ORDER'],
  ['SO', 'SALES_ORDER'],
  ['PURCHASE_ORDER', 'PURCHASE_ORDER'],
  ['PO', 'PURCHASE_ORDER'],
  ['DELIVERY_CHALLAN', 'DELIVERY_CHALLAN'],
  ['DELIVERY_NOTE', 'DELIVERY_CHALLAN'],
  ['DC', 'DELIVERY_CHALLAN'],
  ['RECEIPT_NOTE', 'RECEIPT_NOTE'],
  ['GRN', 'RECEIPT_NOTE'],
  ['RN', 'RECEIPT_NOTE'],
  ['REJECTION_IN', 'REJECTION_IN'],
  ['REJ_IN', 'REJECTION_IN'],
  ['RI', 'REJECTION_IN'],
  ['REJECTION_OUT', 'REJECTION_OUT'],
  ['REJ_OUT', 'REJECTION_OUT'],
  ['RO', 'REJECTION_OUT'],
]);

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function todayIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function normalizeVoucherTypeCode(raw: string): AnkeVoucherTypeCode {
  const key = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  const mapped = LEGACY_TO_VOUCHER_TYPE.get(key);
  if (mapped) return mapped;
  throw new Error(`Anke Cloud OS: Unsupported voucher type "${raw}".`);
}

function normalizeMethodCode(raw: unknown): AnkeNumberingMethodCode {
  const clean = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  if (clean === 'AUTOMATIC_MANUAL_OVERRIDE') return 'AUTOMATIC_MANUAL_OVERRIDE';
  if (clean === 'MANUAL') return 'MANUAL';
  if (clean === 'MULTI_USER_AUTO') return 'MULTI_USER_AUTO';
  if (clean === 'NONE') return 'NONE';
  return 'AUTOMATIC';
}

function normalizeRestartCode(raw: unknown): AnkeRestartFrequencyCode {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (clean === 'MONTHLY' || clean === 'DAILY' || clean === 'NEVER') return clean;
  return 'YEARLY';
}

function normalizeDeletionBehavior(raw: unknown): AnkeDeletionBehaviorCode {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (clean === 'RENUMBER_VOUCHERS') return 'RENUMBER_VOUCHERS';
  return 'RETAIN_ORIGINAL';
}

function mapMethodToLegacy(method: AnkeNumberingMethodCode): AnkeVoucherNumberingMethod {
  switch (method) {
    case 'AUTOMATIC_MANUAL_OVERRIDE':
      return 'Automatic (Manual Override)';
    case 'MANUAL':
      return 'Manual';
    case 'MULTI_USER_AUTO':
      return 'Multi-User Auto';
    case 'NONE':
      return 'None';
    default:
      return 'Automatic';
  }
}

function mapRestartToLegacy(restart: AnkeRestartFrequencyCode): AnkeNumberingRestart {
  switch (restart) {
    case 'MONTHLY':
      return 'Monthly';
    case 'DAILY':
      return 'Daily';
    case 'NEVER':
      return 'Never';
    default:
      return 'Yearly';
  }
}

function parseIsoDateStrict(isoDate?: string): { year: number; month: number; day: number; iso: string } {
  const raw = String(isoDate || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    ) {
      return { year, month, day, iso: `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}` };
    }
  }
  const fallback = todayIsoDate();
  const [y, m, d] = fallback.split('-').map(Number);
  return { year: y, month: m, day: d, iso: fallback };
}

export function resolveIndianFyFromIsoDate(isoDate?: string): {
  fyKey: string;
  fyShort: string;
  fyStart: string;
  fyEnd: string;
} {
  const parts = parseIsoDateStrict(isoDate);
  const startYear = parts.month >= 4 ? parts.year : parts.year - 1;
  const endTwo = String((startYear + 1) % 100).padStart(2, '0');
  const startTwo = String(startYear % 100).padStart(2, '0');
  return {
    fyKey: `${startYear}_${endTwo}`,
    fyShort: `${startTwo}-${endTwo}`,
    fyStart: `${startYear}-04-01`,
    fyEnd: `${startYear + 1}-03-31`,
  };
}

export function resolveNumberingBucketKey(
  restartFrequency: AnkeRestartFrequencyCode,
  voucherIsoDate?: string
): string {
  const parts = parseIsoDateStrict(voucherIsoDate);
  switch (restartFrequency) {
    case 'YEARLY': {
      const fy = resolveIndianFyFromIsoDate(parts.iso);
      return `FY_${fy.fyKey}`;
    }
    case 'MONTHLY':
      return `M_${parts.year}_${pad2(parts.month)}`;
    case 'DAILY':
      return `D_${parts.iso}`;
    case 'NEVER':
      return 'GLOBAL';
  }
}

function interpolateAffixTokens(affix: string, voucherIsoDate?: string): string {
  if (!affix || !affix.includes('{')) return affix;
  const parts = parseIsoDateStrict(voucherIsoDate);
  const fy = resolveIndianFyFromIsoDate(parts.iso);
  return affix
    .replace(/\{FY\}/gi, fy.fyShort)
    .replace(/\{FY_FULL\}/gi, fy.fyKey.replace('_', '-'))
    .replace(/\{YYYY\}/gi, String(parts.year))
    .replace(/\{YY\}/gi, String(parts.year % 100).padStart(2, '0'))
    .replace(/\{MM\}/gi, pad2(parts.month))
    .replace(/\{DD\}/gi, pad2(parts.day));
}

export function formatVoucherNumberPreview(
  series: Pick<
    AnkeVoucherNumberingSeries,
    'method' | 'prefix' | 'suffix' | 'startingNumber' | 'zeroPaddingWidth'
  >,
  sequenceNumber?: number,
  voucherIsoDate?: string
): string {
  if (series.method === 'NONE') return '';
  const seq = Math.max(1, Math.floor(sequenceNumber ?? series.startingNumber ?? 1));
  const width = Math.max(0, Math.min(10, Math.floor(series.zeroPaddingWidth ?? 3)));
  const padded = width > 0 ? String(seq).padStart(width, '0') : String(seq);
  const prefix = interpolateAffixTokens(String(series.prefix ?? ''), voucherIsoDate);
  const suffix = interpolateAffixTokens(String(series.suffix ?? ''), voucherIsoDate);
  return `${prefix}${padded}${suffix}`;
}

export function createDefaultVoucherNumberingSeriesList(): AnkeVoucherNumberingSeries[] {
  const nowIso = new Date().toISOString();
  return ANKE_VOUCHER_TYPES.map((desc) => ({
    id: `SER_DEFAULT_${desc.code}`,
    voucherType: desc.code,
    name: `${desc.label.replace(/^F\d+:\s*/i, '')} (Default)`,
    method: 'AUTOMATIC',
    startingNumber: 1,
    zeroPaddingWidth: 3,
    prefix: desc.defaultPrefix,
    suffix: '',
    restartFrequency: 'YEARLY',
    deletionBehavior: 'RETAIN_ORIGINAL',
    isDefault: true,
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

function normalizeSeriesRecord(raw: unknown): AnkeVoucherNumberingSeries | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  let voucherType: AnkeVoucherTypeCode;
  try {
    voucherType = normalizeVoucherTypeCode(String(src.voucherType ?? ''));
  } catch {
    return null;
  }
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? '').trim().slice(0, 80);
  if (!id || !name) return null;
  const startRaw = Number(src.startingNumber);
  const padRaw = Number(src.zeroPaddingWidth ?? src.zeroPadWidth);
  const nowIso = new Date().toISOString();
  return {
    id,
    voucherType,
    name,
    method: normalizeMethodCode(src.method),
    startingNumber: Number.isFinite(startRaw) && startRaw >= 1 ? Math.floor(startRaw) : 1,
    zeroPaddingWidth:
      Number.isFinite(padRaw) && padRaw >= 0 ? Math.min(10, Math.floor(padRaw)) : 3,
    prefix: String(src.prefix ?? '').slice(0, 32),
    suffix: String(src.suffix ?? '').slice(0, 32),
    restartFrequency: normalizeRestartCode(src.restartFrequency),
    deletionBehavior: normalizeDeletionBehavior(src.deletionBehavior),
    isDefault: Boolean(src.isDefault),
    active: src.active !== false,
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

function buildFallbackCompanyFile(companyId: string): AnkeCompanyFile {
  const fy = resolveIndianFyFromIsoDate();
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId,
    name: companyId,
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    lockDate: null,
    features: { ...DEFAULT_COMPANY_FEATURES },
    voucherNumbering: createDefaultVoucherNumbering(),
    updatedAt: new Date().toISOString(),
  };
}

function buildFallbackMastersFile(companyId: string): AnkeMastersFile {
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId,
    groups: [],
    ledgers: [],
    costCenters: [],
    taxSlabs: [],
    priceLists: [],
    updatedAt: new Date().toISOString(),
  };
}

function ensureAllDefaultSeriesPresent(
  existing: AnkeVoucherNumberingSeries[],
  legacyMap?: Record<string, AnkeVoucherNumberingConfig>
): AnkeVoucherNumberingSeries[] {
  const defaults = createDefaultVoucherNumberingSeriesList();
  const result = existing.map((s) => ({ ...s }));

  for (const def of defaults) {
    const hasForType = result.some((s) => s.voucherType === def.voucherType && s.isDefault);
    if (hasForType) continue;
    const anyForType = result.find((s) => s.voucherType === def.voucherType);
    if (anyForType) {
      anyForType.isDefault = true;
      continue;
    }

    // Hydrate from legacy company.voucherNumbering if available
    const desc = VOUCHER_TYPE_MAP.get(def.voucherType);
    const legacy = desc && legacyMap ? legacyMap[desc.legacyKey] : undefined;
    if (legacy) {
      result.push({
        ...def,
        method: normalizeMethodCode(legacy.method),
        prefix: typeof legacy.prefix === 'string' ? legacy.prefix : def.prefix,
        suffix: typeof legacy.suffix === 'string' ? legacy.suffix : def.suffix,
        startingNumber:
          Number.isFinite(legacy.startingNumber) && legacy.startingNumber >= 1
            ? Math.floor(legacy.startingNumber)
            : 1,
        zeroPaddingWidth:
          Number.isFinite(legacy.zeroPadWidth) && legacy.zeroPadWidth >= 0
            ? Math.min(10, Math.floor(legacy.zeroPadWidth))
            : def.zeroPaddingWidth,
        restartFrequency: normalizeRestartCode(legacy.restartFrequency),
        deletionBehavior:
          legacy.retainOriginalOnAlter === false ? 'RENUMBER_VOUCHERS' : 'RETAIN_ORIGINAL',
      });
    } else {
      result.push(def);
    }
  }

  return result;
}

function syncLegacyNumberingMap(
  seriesList: readonly AnkeVoucherNumberingSeries[],
  existingLegacy?: Record<string, AnkeVoucherNumberingConfig>
): Record<string, AnkeVoucherNumberingConfig> {
  const next: Record<string, AnkeVoucherNumberingConfig> = {
    ...createDefaultVoucherNumbering(),
    ...(existingLegacy ?? {}),
  };

  for (const desc of ANKE_VOUCHER_TYPES) {
    const primary =
      seriesList.find((s) => s.voucherType === desc.code && s.isDefault) ??
      seriesList.find((s) => s.voucherType === desc.code);
    if (!primary) continue;
    next[desc.legacyKey] = {
      method: mapMethodToLegacy(primary.method),
      prefix: primary.prefix,
      suffix: primary.suffix,
      startingNumber: primary.startingNumber,
      zeroPadWidth: primary.zeroPaddingWidth,
      restartFrequency: mapRestartToLegacy(primary.restartFrequency),
      retainOriginalOnAlter: primary.deletionBehavior === 'RETAIN_ORIGINAL',
    };
  }

  return next;
}

function readNumberingStateStore(companyFile: AnkeCompanyFile | null): AnkeVoucherNumberingStateStore {
  const raw = companyFile?.voucherNumberingState as AnkeVoucherNumberingStateStore | undefined;
  if (!raw || typeof raw !== 'object' || !raw.buckets || typeof raw.buckets !== 'object') {
    return { buckets: {} };
  }
  const clonedBuckets: Record<string, AnkeSeriesBucketCounter> = {};
  for (const [k, v] of Object.entries(raw.buckets)) {
    if (!v || typeof v !== 'object') continue;
    clonedBuckets[k] = {
      bucketKey: String(v.bucketKey ?? ''),
      nextSequence:
        Number.isFinite(Number(v.nextSequence)) && Number(v.nextSequence) >= 1
          ? Math.floor(Number(v.nextSequence))
          : 1,
      entries: Array.isArray(v.entries)
        ? v.entries.map((entry) => ({
            voucherNumber: String(entry.voucherNumber ?? ''),
            sequenceNumber:
              entry.sequenceNumber === null || entry.sequenceNumber === undefined
                ? null
                : Number(entry.sequenceNumber),
            voucherId: entry.voucherId ? String(entry.voucherId) : undefined,
            voucherIsoDate: String(entry.voucherIsoDate ?? ''),
            committedAt: String(entry.committedAt ?? ''),
            status: entry.status === 'DELETED_RETAINED' ? 'DELETED_RETAINED' : 'ACTIVE',
          }))
        : [],
      updatedAt: String(v.updatedAt ?? new Date().toISOString()),
    };
  }
  return { buckets: clonedBuckets };
}

function extractSequenceFromFormatted(
  series: AnkeVoucherNumberingSeries,
  voucherNumber: string,
  voucherIsoDate?: string
): number | null {
  const prefix = interpolateAffixTokens(series.prefix, voucherIsoDate);
  const suffix = interpolateAffixTokens(series.suffix, voucherIsoDate);
  if (!voucherNumber.startsWith(prefix) || !voucherNumber.endsWith(suffix)) return null;
  const middle = voucherNumber.slice(
    prefix.length,
    suffix.length > 0 ? voucherNumber.length - suffix.length : undefined
  );
  if (!/^\d+$/.test(middle)) return null;
  const num = Number(middle);
  return Number.isInteger(num) && num >= 1 ? num : null;
}

function resolveNextUnusedSequence(
  series: AnkeVoucherNumberingSeries,
  bucket: AnkeSeriesBucketCounter | undefined,
  voucherIsoDate?: string
): { sequenceNumber: number; voucherNumber: string } {
  const usedNumbers = new Set<string>(
    (bucket?.entries ?? []).map((e) => e.voucherNumber.trim().toUpperCase())
  );
  let seq = Math.max(series.startingNumber, bucket?.nextSequence ?? series.startingNumber);
  let candidate = formatVoucherNumberPreview(series, seq, voucherIsoDate);
  let guard = 0;
  while (usedNumbers.has(candidate.trim().toUpperCase()) && guard < 100_000) {
    seq += 1;
    candidate = formatVoucherNumberPreview(series, seq, voucherIsoDate);
    guard += 1;
  }
  return { sequenceNumber: seq, voucherNumber: candidate };
}

// ============================================================================
// 1. Voucher Numbering & Sub-Series Vault API (Rules 28, 67)
// ============================================================================

export async function loadVoucherNumberingSeries(
  companyId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<AnkeVoucherNumberingSeries[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const rawList = Array.isArray(companyFile?.voucherNumberingSeries)
    ? (companyFile?.voucherNumberingSeries as unknown[])
    : [];
  const parsed = rawList
    .map((item) => normalizeSeriesRecord(item))
    .filter((item): item is AnkeVoucherNumberingSeries => item !== null);

  return ensureAllDefaultSeriesPresent(parsed, companyFile?.voucherNumbering);
}

export async function saveVoucherNumberingSeries(
  companyId: string,
  input: SaveVoucherNumberingSeriesInput,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{
  success: boolean;
  series?: AnkeVoucherNumberingSeries;
  allSeries?: AnkeVoucherNumberingSeries[];
  error?: string;
}> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  let voucherType: AnkeVoucherTypeCode;
  try {
    voucherType = normalizeVoucherTypeCode(input.voucherType);
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Invalid voucher type.' };
  }

  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) {
    return { success: false, error: 'Series name is required.' };
  }

  const startNum = Math.floor(Number(input.startingNumber ?? 1));
  if (!Number.isFinite(startNum) || startNum < 1) {
    return { success: false, error: 'Starting number must be an integer greater than or equal to 1.' };
  }

  const padWidth = Math.floor(Number(input.zeroPaddingWidth ?? 3));
  if (!Number.isFinite(padWidth) || padWidth < 0 || padWidth > 10) {
    return { success: false, error: 'Zero-padding width must be between 0 and 10.' };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const baseFile = existingFile ?? buildFallbackCompanyFile(safeId);
  const existingSeries = ensureAllDefaultSeriesPresent(
    (Array.isArray(baseFile.voucherNumberingSeries) ? baseFile.voucherNumberingSeries : [])
      .map((item) => normalizeSeriesRecord(item))
      .filter((item): item is AnkeVoucherNumberingSeries => item !== null),
    baseFile.voucherNumbering
  );

  const existingIdx = input.id ? existingSeries.findIndex((s) => s.id === input.id) : -1;
  const beforeSnapshot = existingIdx >= 0 ? { ...existingSeries[existingIdx] } : null;

  const nameKey = normalizeNameKey(name);
  const duplicate = existingSeries.find(
    (s, idx) =>
      idx !== existingIdx &&
      s.voucherType === voucherType &&
      normalizeNameKey(s.name) === nameKey
  );
  if (duplicate) {
    return {
      success: false,
      error: `A numbering series named "${name}" already exists for ${VOUCHER_TYPE_MAP.get(voucherType)?.label ?? voucherType}.`,
    };
  }

  const nowIso = new Date().toISOString();
  const isDefault =
    input.isDefault !== undefined
      ? Boolean(input.isDefault)
      : existingIdx >= 0
      ? existingSeries[existingIdx].isDefault
      : false;

  const saved: AnkeVoucherNumberingSeries = {
    id: existingIdx >= 0 ? existingSeries[existingIdx].id : generateId(`SER_${voucherType}`),
    voucherType,
    name,
    method: normalizeMethodCode(input.method ?? existingSeries[existingIdx]?.method ?? 'AUTOMATIC'),
    startingNumber: startNum,
    zeroPaddingWidth: padWidth,
    prefix: String(input.prefix ?? '').slice(0, 32),
    suffix: String(input.suffix ?? '').slice(0, 32),
    restartFrequency: normalizeRestartCode(
      input.restartFrequency ?? existingSeries[existingIdx]?.restartFrequency ?? 'YEARLY'
    ),
    deletionBehavior: normalizeDeletionBehavior(
      input.deletionBehavior ?? existingSeries[existingIdx]?.deletionBehavior ?? 'RETAIN_ORIGINAL'
    ),
    isDefault,
    active: input.active !== false,
    createdAt: existingIdx >= 0 ? existingSeries[existingIdx].createdAt : nowIso,
    updatedAt: nowIso,
  };

  const nextSeries = existingSeries.map((s) => ({ ...s }));
  if (isDefault) {
    for (const s of nextSeries) {
      if (s.voucherType === voucherType && s.id !== saved.id) {
        s.isDefault = false;
      }
    }
  }
  if (existingIdx >= 0) {
    nextSeries[existingIdx] = saved;
  } else {
    nextSeries.push(saved);
  }

  // Ensure every voucher type retains one default series
  if (!nextSeries.some((s) => s.voucherType === voucherType && s.isDefault)) {
    const first = nextSeries.find((s) => s.voucherType === voucherType);
    if (first) first.isDefault = true;
  }

  const nextFile: AnkeCompanyFile = {
    ...baseFile,
    companyId: safeId,
    voucherNumberingSeries: nextSeries,
    voucherNumbering: syncLegacyNumberingMap(nextSeries, baseFile.voucherNumbering),
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'company', nextFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'VOUCHER_NUMBERING_SERIES',
      entityId: saved.id,
      action: beforeSnapshot ? 'ALTER' : 'CREATE',
      beforeSnapshot,
      afterSnapshot: { ...saved },
      summary: `${beforeSnapshot ? 'Updated' : 'Created'} numbering series "${saved.name}" (${saved.voucherType})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, series: saved, allSeries: nextSeries };
}

export async function deleteVoucherNumberingSeries(
  companyId: string,
  seriesId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (!existingFile) {
    return { success: false, error: 'Company configuration not found.' };
  }

  const allSeries = ensureAllDefaultSeriesPresent(
    (Array.isArray(existingFile.voucherNumberingSeries) ? existingFile.voucherNumberingSeries : [])
      .map((item) => normalizeSeriesRecord(item))
      .filter((item): item is AnkeVoucherNumberingSeries => item !== null),
    existingFile.voucherNumbering
  );

  const target = allSeries.find((s) => s.id === seriesId);
  if (!target) {
    return { success: false, error: 'Numbering series not found.' };
  }
  if (target.isDefault) {
    return {
      success: false,
      error: 'Cannot delete the default primary series for a voucher type. Alter it instead.',
    };
  }

  // Rule 11: Protect series with existing committed voucher entries
  const state = readNumberingStateStore(existingFile);
  const hasCommittedVouchers = Object.entries(state.buckets).some(
    ([key, bucket]) => key.startsWith(`${seriesId}::`) && bucket.entries.length > 0
  );
  if (hasCommittedVouchers) {
    return {
      success: false,
      error: `Cannot delete "${target.name}" because vouchers have already been issued under this series (Rule 11).`,
    };
  }

  const nextSeries = allSeries.filter((s) => s.id !== seriesId);
  const nowIso = new Date().toISOString();
  await vault.saveVaultPartition(
    safeId,
    'company',
    {
      ...existingFile,
      voucherNumberingSeries: nextSeries,
      voucherNumbering: syncLegacyNumberingMap(nextSeries, existingFile.voucherNumbering),
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'VOUCHER_NUMBERING_SERIES',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: { ...target },
      afterSnapshot: null,
      summary: `Deleted custom numbering series "${target.name}" (${target.voucherType})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true };
}

function resolveTargetSeries(
  seriesList: readonly AnkeVoucherNumberingSeries[],
  voucherType: AnkeVoucherTypeCode,
  seriesId?: string
): AnkeVoucherNumberingSeries {
  if (seriesId) {
    const exact = seriesList.find((s) => s.id === seriesId && s.voucherType === voucherType);
    if (exact) return exact;
    const byName = seriesList.find(
      (s) =>
        s.voucherType === voucherType &&
        normalizeNameKey(s.name) === normalizeNameKey(seriesId)
    );
    if (byName) return byName;
  }
  const def = seriesList.find((s) => s.voucherType === voucherType && s.isDefault);
  if (def) return def;
  const first = seriesList.find((s) => s.voucherType === voucherType);
  if (first) return first;
  return createDefaultVoucherNumberingSeriesList().find((s) => s.voucherType === voucherType)!;
}

/**
 * Generates (without consuming/mutating) the next formatted voucher number for the
 * given voucher type, sub-series, and ISO date based on `restartFrequency` and `method`.
 */
export async function generateNextVoucherNumber(
  companyId: string,
  voucherType: AnkeVoucherTypeCode | string,
  voucherIsoDate?: string,
  options: {
    seriesId?: string;
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
  } = {}
): Promise<GenerateNextVoucherNumberResult> {
  const safeId = normalizeCompanyId(companyId);
  const vType = normalizeVoucherTypeCode(voucherType);
  const vault = options.vault ?? ankeVaultEngine;

  const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const allSeries = ensureAllDefaultSeriesPresent(
    (Array.isArray(companyFile?.voucherNumberingSeries) ? companyFile?.voucherNumberingSeries : [])
      .map((item) => normalizeSeriesRecord(item))
      .filter((item): item is AnkeVoucherNumberingSeries => item !== null),
    companyFile?.voucherNumbering
  );

  const series = resolveTargetSeries(allSeries, vType, options.seriesId);
  const bucketKey = resolveNumberingBucketKey(series.restartFrequency, voucherIsoDate);
  const state = readNumberingStateStore(companyFile);
  const bucket = state.buckets[`${series.id}::${bucketKey}`];

  if (series.method === 'NONE') {
    return {
      voucherNumber: '',
      sequenceNumber: null,
      seriesId: series.id,
      seriesName: series.name,
      voucherType: vType,
      method: series.method,
      bucketKey,
      deletionBehavior: series.deletionBehavior,
      allowManualOverride: false,
      isManualOnly: false,
      isNone: true,
    };
  }

  if (series.method === 'MANUAL') {
    return {
      voucherNumber: '',
      sequenceNumber: null,
      seriesId: series.id,
      seriesName: series.name,
      voucherType: vType,
      method: series.method,
      bucketKey,
      deletionBehavior: series.deletionBehavior,
      allowManualOverride: true,
      isManualOnly: true,
      isNone: false,
    };
  }

  const { sequenceNumber, voucherNumber } = resolveNextUnusedSequence(
    series,
    bucket,
    voucherIsoDate
  );

  return {
    voucherNumber,
    sequenceNumber,
    seriesId: series.id,
    seriesName: series.name,
    voucherType: vType,
    method: series.method,
    bucketKey,
    deletionBehavior: series.deletionBehavior,
    allowManualOverride: series.method === 'AUTOMATIC_MANUAL_OVERRIDE',
    isManualOnly: false,
    isNone: false,
  };
}

/**
 * Atomically commits and persists a voucher number inside encrypted `company.anke`,
 * enforcing method semantics (`AUTOMATIC`, `AUTOMATIC_MANUAL_OVERRIDE`, `MANUAL`,
 * `MULTI_USER_AUTO`, `NONE`) and preventing duplicate voucher numbers per bucket.
 */
export async function commitVoucherNumber(
  companyId: string,
  voucherType: AnkeVoucherTypeCode | string,
  voucherIsoDate?: string,
  options: {
    seriesId?: string;
    voucherNumber?: string;
    voucherId?: string;
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
  } = {}
): Promise<CommitVoucherNumberResult> {
  const safeId = normalizeCompanyId(companyId);
  const vType = normalizeVoucherTypeCode(voucherType);
  const vault = options.vault ?? ankeVaultEngine;
  const dateParts = parseIsoDateStrict(voucherIsoDate);

  const existingFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const baseFile = existingFile ?? buildFallbackCompanyFile(safeId);
  const allSeries = ensureAllDefaultSeriesPresent(
    (Array.isArray(baseFile.voucherNumberingSeries) ? baseFile.voucherNumberingSeries : [])
      .map((item) => normalizeSeriesRecord(item))
      .filter((item): item is AnkeVoucherNumberingSeries => item !== null),
    baseFile.voucherNumbering
  );

  const series = resolveTargetSeries(allSeries, vType, options.seriesId);
  const bucketKey = resolveNumberingBucketKey(series.restartFrequency, dateParts.iso);
  const storeKey = `${series.id}::${bucketKey}`;
  const state = readNumberingStateStore(baseFile);
  const nowIso = new Date().toISOString();

  const bucket: AnkeSeriesBucketCounter = state.buckets[storeKey] ?? {
    bucketKey,
    nextSequence: series.startingNumber,
    entries: [],
    updatedAt: nowIso,
  };

  if (series.method === 'NONE') {
    return {
      committed: true,
      voucherNumber: '',
      sequenceNumber: null,
      seriesId: series.id,
      seriesName: series.name,
      voucherType: vType,
      method: series.method,
      bucketKey,
      wasOverridden: false,
    };
  }

  const supplied = String(options.voucherNumber ?? '').trim();
  const usedActiveOrRetained = new Set<string>(
    bucket.entries.map((e) => e.voucherNumber.trim().toUpperCase())
  );

  let finalNumber = '';
  let finalSeq: number | null = null;
  let wasOverridden = false;

  if (series.method === 'MANUAL') {
    if (!supplied) {
      return {
        committed: false,
        voucherNumber: '',
        sequenceNumber: null,
        seriesId: series.id,
        seriesName: series.name,
        voucherType: vType,
        method: series.method,
        bucketKey,
        wasOverridden: false,
        error: `Manual voucher number is required for "${series.name}".`,
      };
    }
    if (usedActiveOrRetained.has(supplied.toUpperCase())) {
      return {
        committed: false,
        voucherNumber: supplied,
        sequenceNumber: null,
        seriesId: series.id,
        seriesName: series.name,
        voucherType: vType,
        method: series.method,
        bucketKey,
        wasOverridden: false,
        error: `Duplicate voucher number "${supplied}" already exists in series "${series.name}" (${bucketKey}).`,
      };
    }
    finalNumber = supplied;
    finalSeq = extractSequenceFromFormatted(series, supplied, dateParts.iso);
  } else if (series.method === 'AUTOMATIC_MANUAL_OVERRIDE' && supplied) {
    const autoNext = resolveNextUnusedSequence(series, bucket, dateParts.iso);
    if (supplied.toUpperCase() === autoNext.voucherNumber.toUpperCase()) {
      finalNumber = autoNext.voucherNumber;
      finalSeq = autoNext.sequenceNumber;
      bucket.nextSequence = Math.max(bucket.nextSequence, autoNext.sequenceNumber + 1);
    } else {
      if (usedActiveOrRetained.has(supplied.toUpperCase())) {
        return {
          committed: false,
          voucherNumber: supplied,
          sequenceNumber: null,
          seriesId: series.id,
          seriesName: series.name,
          voucherType: vType,
          method: series.method,
          bucketKey,
          wasOverridden: true,
          error: `Voucher number "${supplied}" is already used in "${series.name}" (${bucketKey}).`,
        };
      }
      finalNumber = supplied;
      finalSeq = extractSequenceFromFormatted(series, supplied, dateParts.iso);
      if (finalSeq !== null && finalSeq >= bucket.nextSequence) {
        bucket.nextSequence = finalSeq + 1;
      }
      wasOverridden = true;
    }
  } else {
    // AUTOMATIC or MULTI_USER_AUTO (always allocates strictly next unused sequence at commit time)
    const autoNext = resolveNextUnusedSequence(series, bucket, dateParts.iso);
    finalNumber = autoNext.voucherNumber;
    finalSeq = autoNext.sequenceNumber;
    bucket.nextSequence = Math.max(bucket.nextSequence, autoNext.sequenceNumber + 1);
  }

  bucket.entries.push({
    voucherNumber: finalNumber,
    sequenceNumber: finalSeq,
    voucherId: options.voucherId,
    voucherIsoDate: dateParts.iso,
    committedAt: nowIso,
    status: 'ACTIVE',
  });
  bucket.updatedAt = nowIso;
  state.buckets[storeKey] = bucket;

  const nextCompanyFile: AnkeCompanyFile = {
    ...baseFile,
    companyId: safeId,
    voucherNumberingSeries: allSeries,
    voucherNumbering: syncLegacyNumberingMap(allSeries, baseFile.voucherNumbering),
    voucherNumberingState: state,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  return {
    committed: true,
    voucherNumber: finalNumber,
    sequenceNumber: finalSeq,
    seriesId: series.id,
    seriesName: series.name,
    voucherType: vType,
    method: series.method,
    bucketKey,
    wasOverridden,
  };
}

/**
 * Applies the series' configured `deletionBehavior` (`RETAIN_ORIGINAL` vs `RENUMBER_VOUCHERS`)
 * when an existing voucher is deleted (Rule 28).
 */
export async function handleVoucherDeletionNumbering(
  companyId: string,
  voucherType: AnkeVoucherTypeCode | string,
  voucherIsoDate: string,
  deletedVoucherNo: string,
  options: {
    seriesId?: string;
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
  } = {}
): Promise<VoucherDeletionNumberingResult> {
  const safeId = normalizeCompanyId(companyId);
  const vType = normalizeVoucherTypeCode(voucherType);
  const vault = options.vault ?? ankeVaultEngine;

  const existingFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (!existingFile) {
    return {
      success: false,
      deletionBehavior: 'RETAIN_ORIGINAL',
      bucketKey: '',
      renumberMap: [],
      nextSequence: 1,
      error: 'Company vault file not found.',
    };
  }

  const allSeries = ensureAllDefaultSeriesPresent(
    (Array.isArray(existingFile.voucherNumberingSeries) ? existingFile.voucherNumberingSeries : [])
      .map((item) => normalizeSeriesRecord(item))
      .filter((item): item is AnkeVoucherNumberingSeries => item !== null),
    existingFile.voucherNumbering
  );
  const series = resolveTargetSeries(allSeries, vType, options.seriesId);
  const bucketKey = resolveNumberingBucketKey(series.restartFrequency, voucherIsoDate);
  const storeKey = `${series.id}::${bucketKey}`;
  const state = readNumberingStateStore(existingFile);
  const bucket = state.buckets[storeKey];

  if (!bucket) {
    return {
      success: true,
      deletionBehavior: series.deletionBehavior,
      bucketKey,
      renumberMap: [],
      nextSequence: series.startingNumber,
    };
  }

  const targetUpper = String(deletedVoucherNo || '').trim().toUpperCase();
  const idx = bucket.entries.findIndex(
    (e) => e.voucherNumber.trim().toUpperCase() === targetUpper && e.status === 'ACTIVE'
  );
  if (idx < 0) {
    return {
      success: true,
      deletionBehavior: series.deletionBehavior,
      bucketKey,
      renumberMap: [],
      nextSequence: bucket.nextSequence,
    };
  }

  const nowIso = new Date().toISOString();
  const renumberMap: Array<{ voucherId?: string; oldVoucherNo: string; newVoucherNo: string }> = [];

  if (series.deletionBehavior === 'RETAIN_ORIGINAL') {
    // GST statutory continuity: keep the gap permanently consumed and never renumber siblings
    bucket.entries[idx] = {
      ...bucket.entries[idx],
      status: 'DELETED_RETAINED',
    };
    bucket.updatedAt = nowIso;
  } else {
    // RENUMBER_VOUCHERS: remove deleted entry and renumber active sequential entries cleanly
    bucket.entries.splice(idx, 1);
    let seq = series.startingNumber;
    for (let i = 0; i < bucket.entries.length; i += 1) {
      const entry = bucket.entries[i];
      if (entry.status !== 'ACTIVE') continue;
      const newNo = formatVoucherNumberPreview(series, seq, entry.voucherIsoDate || voucherIsoDate);
      if (newNo !== entry.voucherNumber) {
        renumberMap.push({
          voucherId: entry.voucherId,
          oldVoucherNo: entry.voucherNumber,
          newVoucherNo: newNo,
        });
      }
      bucket.entries[i] = {
        ...entry,
        voucherNumber: newNo,
        sequenceNumber: seq,
      };
      seq += 1;
    }
    bucket.nextSequence = seq;
    bucket.updatedAt = nowIso;
  }

  state.buckets[storeKey] = bucket;

  await vault.saveVaultPartition(
    safeId,
    'company',
    {
      ...existingFile,
      voucherNumberingSeries: allSeries,
      voucherNumberingState: state,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return {
    success: true,
    deletionBehavior: series.deletionBehavior,
    bucketKey,
    retainedDeletedNumber:
      series.deletionBehavior === 'RETAIN_ORIGINAL' ? deletedVoucherNo : undefined,
    renumberMap,
    nextSequence: bucket.nextSequence,
  };
}

// ============================================================================
// 2. Cost Categories, Cost Centers & Percentage/Amount Split (Rules 8, 11, 48)
// ============================================================================

export function isCostCentersFeatureActive(companyId: string): boolean {
  return isFeatureEnabled(companyId, 'enableCostCenters');
}

export function createPrimaryCostCategory(): AnkeCostCategory {
  const nowIso = new Date().toISOString();
  return {
    id: PRIMARY_COST_CATEGORY_ID,
    name: 'Primary Cost Category',
    allocateRevenueItems: true,
    allocateNonRevenueItems: false,
    isPrimary: true,
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function normalizeCostCategory(raw: unknown): AnkeCostCategory | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? '').trim().slice(0, 80);
  if (!id || !name) return null;
  const nowIso = new Date().toISOString();
  return {
    id,
    name,
    alias: typeof src.alias === 'string' && src.alias.trim() ? src.alias.trim().slice(0, 64) : undefined,
    allocateRevenueItems: src.allocateRevenueItems !== false,
    allocateNonRevenueItems: Boolean(src.allocateNonRevenueItems),
    isPrimary: Boolean(src.isPrimary) || id === PRIMARY_COST_CATEGORY_ID,
    active: src.active !== false,
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

function normalizeCostCenter(raw: unknown): AnkeCostCenter | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? '').trim().slice(0, 80);
  if (!id || !name) return null;
  const nowIso = new Date().toISOString();
  const defPct = Number(src.defaultPercent);
  return {
    id,
    name,
    alias: typeof src.alias === 'string' && src.alias.trim() ? src.alias.trim().slice(0, 64) : undefined,
    categoryId: String(src.categoryId ?? PRIMARY_COST_CATEGORY_ID).trim() || PRIMARY_COST_CATEGORY_ID,
    parentCenterId:
      typeof src.parentCenterId === 'string' && src.parentCenterId.trim()
        ? src.parentCenterId.trim()
        : null,
    defaultPercent:
      Number.isFinite(defPct) && defPct >= 0 && defPct <= 100 ? roundToPaise(defPct) : undefined,
    active: src.active !== false,
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

function wouldCreateCostCenterCycle(
  centers: readonly AnkeCostCenter[],
  centerId: string,
  candidateParentId: string | null
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === centerId) return true;
  const byId = new Map(centers.map((c) => [c.id, c]));
  let cursor: string | null = candidateParentId;
  let depth = 0;
  while (cursor && depth < 128) {
    if (cursor === centerId) return true;
    cursor = byId.get(cursor)?.parentCenterId ?? null;
    depth += 1;
  }
  return false;
}

export async function loadCostCategoriesAndCenters(
  companyId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{
  categories: AnkeCostCategory[];
  costCenters: AnkeCostCenter[];
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const masters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const rawCategories = Array.isArray(masters?.costCategories)
    ? (masters?.costCategories as unknown[])
    : [];
  const categories = rawCategories
    .map((c) => normalizeCostCategory(c))
    .filter((c): c is AnkeCostCategory => c !== null);

  if (!categories.some((c) => c.id === PRIMARY_COST_CATEGORY_ID)) {
    categories.unshift(createPrimaryCostCategory());
  }

  const rawCenters = Array.isArray(masters?.costCenters)
    ? (masters?.costCenters as unknown[])
    : [];
  const costCenters = rawCenters
    .map((c) => normalizeCostCenter(c))
    .filter((c): c is AnkeCostCenter => c !== null);

  return { categories, costCenters };
}

export async function saveCostCategory(
  companyId: string,
  input: {
    id?: string;
    name: string;
    alias?: string;
    allocateRevenueItems?: boolean;
    allocateNonRevenueItems?: boolean;
    active?: boolean;
  },
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; category?: AnkeCostCategory; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) {
    return { success: false, error: 'Cost Category name is required.' };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters =
    (await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) ?? buildFallbackMastersFile(safeId);

  const loaded = await loadCostCategoriesAndCenters(safeId, options);
  const categories = loaded.categories.map((c) => ({ ...c }));
  const existingIdx = input.id ? categories.findIndex((c) => c.id === input.id) : -1;
  const beforeSnapshot = existingIdx >= 0 ? { ...categories[existingIdx] } : null;

  const duplicate = categories.find(
    (c, idx) => idx !== existingIdx && normalizeNameKey(c.name) === normalizeNameKey(name)
  );
  if (duplicate) {
    return { success: false, error: `Cost Category "${name}" already exists.` };
  }

  const nowIso = new Date().toISOString();
  const saved: AnkeCostCategory = {
    id: existingIdx >= 0 ? categories[existingIdx].id : generateId('CCAT'),
    name,
    alias: input.alias?.trim() ? input.alias.trim().slice(0, 64) : undefined,
    allocateRevenueItems: input.allocateRevenueItems !== false,
    allocateNonRevenueItems: Boolean(input.allocateNonRevenueItems),
    isPrimary: existingIdx >= 0 ? categories[existingIdx].isPrimary : false,
    active: input.active !== false,
    createdAt: existingIdx >= 0 ? categories[existingIdx].createdAt : nowIso,
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    categories[existingIdx] = saved;
  } else {
    categories.push(saved);
  }

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...existingMasters,
      costCategories: categories,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'COST_CATEGORY',
      entityId: saved.id,
      action: beforeSnapshot ? 'ALTER' : 'CREATE',
      beforeSnapshot,
      afterSnapshot: { ...saved },
      summary: `${beforeSnapshot ? 'Altered' : 'Created'} Cost Category "${saved.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, category: saved };
}

export async function deleteCostCategory(
  companyId: string,
  categoryId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const { categories, costCenters } = await loadCostCategoriesAndCenters(safeId, options);
  const target = categories.find((c) => c.id === categoryId);
  if (!target) {
    return { success: false, error: 'Cost Category not found.' };
  }
  if (target.isPrimary || target.id === PRIMARY_COST_CATEGORY_ID) {
    return { success: false, error: 'Primary Cost Category cannot be deleted (Rule 11).' };
  }
  if (costCenters.some((cc) => cc.categoryId === categoryId)) {
    return {
      success: false,
      error: `Cannot delete Cost Category "${target.name}" while Cost Centers belong to it (Rule 11).`,
    };
  }

  const nextCategories = categories.filter((c) => c.id !== categoryId);
  const nowIso = new Date().toISOString();
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...(existingMasters ?? buildFallbackMastersFile(safeId)),
      costCategories: nextCategories,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'COST_CATEGORY',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: { ...target },
      afterSnapshot: null,
      summary: `Deleted Cost Category "${target.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true };
}

export async function saveCostCenter(
  companyId: string,
  input: {
    id?: string;
    name: string;
    alias?: string;
    categoryId: string;
    parentCenterId?: string | null;
    defaultPercent?: number;
    active?: boolean;
  },
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; costCenter?: AnkeCostCenter; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) {
    return { success: false, error: 'Cost Center name is required.' };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters =
    (await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) ?? buildFallbackMastersFile(safeId);

  const { categories, costCenters } = await loadCostCategoriesAndCenters(safeId, options);
  const categoryId = String(input.categoryId || PRIMARY_COST_CATEGORY_ID).trim();
  if (!categories.some((c) => c.id === categoryId)) {
    return { success: false, error: 'Selected Cost Category does not exist.' };
  }

  const nextCenters = costCenters.map((c) => ({ ...c }));
  const existingIdx = input.id ? nextCenters.findIndex((c) => c.id === input.id) : -1;
  const beforeSnapshot = existingIdx >= 0 ? { ...nextCenters[existingIdx] } : null;
  const centerId = existingIdx >= 0 ? nextCenters[existingIdx].id : generateId('CC');

  const duplicate = nextCenters.find(
    (c, idx) =>
      idx !== existingIdx &&
      c.categoryId === categoryId &&
      normalizeNameKey(c.name) === normalizeNameKey(name)
  );
  if (duplicate) {
    return {
      success: false,
      error: `Cost Center "${name}" already exists in this Cost Category.`,
    };
  }

  const parentCenterId =
    typeof input.parentCenterId === 'string' && input.parentCenterId.trim()
      ? input.parentCenterId.trim()
      : null;

  if (parentCenterId) {
    const parent = nextCenters.find((c) => c.id === parentCenterId);
    if (!parent) {
      return { success: false, error: 'Selected Parent Cost Center was not found.' };
    }
    if (parent.categoryId !== categoryId) {
      return {
        success: false,
        error: 'Parent Cost Center must belong to the same Cost Category.',
      };
    }
    if (wouldCreateCostCenterCycle(nextCenters, centerId, parentCenterId)) {
      return {
        success: false,
        error: 'Invalid hierarchy: a Cost Center cannot be placed under itself or its descendant.',
      };
    }
  }

  const defPct =
    input.defaultPercent !== undefined && Number.isFinite(Number(input.defaultPercent))
      ? roundToPaise(Number(input.defaultPercent))
      : undefined;
  if (defPct !== undefined && (defPct < 0 || defPct > 100)) {
    return { success: false, error: 'Default percentage must be between 0% and 100%.' };
  }

  const nowIso = new Date().toISOString();
  const saved: AnkeCostCenter = {
    id: centerId,
    name,
    alias: input.alias?.trim() ? input.alias.trim().slice(0, 64) : undefined,
    categoryId,
    parentCenterId,
    defaultPercent: defPct,
    active: input.active !== false,
    createdAt: existingIdx >= 0 ? nextCenters[existingIdx].createdAt : nowIso,
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    nextCenters[existingIdx] = saved;
  } else {
    nextCenters.push(saved);
  }

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...existingMasters,
      costCategories: categories,
      costCenters: nextCenters,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'COST_CENTER',
      entityId: saved.id,
      action: beforeSnapshot ? 'ALTER' : 'CREATE',
      beforeSnapshot,
      afterSnapshot: { ...saved },
      summary: `${beforeSnapshot ? 'Altered' : 'Created'} Cost Center "${saved.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, costCenter: saved };
}

function voucherReferencesCostCenter(voucher: Record<string, unknown>, centerId: string): boolean {
  const checkList = (arr: unknown): boolean => {
    if (!Array.isArray(arr)) return false;
    return arr.some((item) => {
      if (!item || typeof item !== 'object') return false;
      const rec = item as Record<string, unknown>;
      return (
        String(rec.costCenterId ?? rec.centerId ?? '') === centerId ||
        checkList(rec.costCenterAllocations) ||
        checkList(rec.costAllocations)
      );
    });
  };
  return (
    String(voucher.costCenterId ?? '') === centerId ||
    checkList(voucher.costCenterAllocations) ||
    checkList(voucher.costAllocations) ||
    checkList(voucher.entries)
  );
}

export async function deleteCostCenter(
  companyId: string,
  centerId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const { categories, costCenters } = await loadCostCategoriesAndCenters(safeId, options);
  const target = costCenters.find((c) => c.id === centerId);
  if (!target) {
    return { success: false, error: 'Cost Center not found.' };
  }

  if (costCenters.some((c) => c.parentCenterId === centerId)) {
    return {
      success: false,
      error: `Cannot delete "${target.name}" because sub-cost centers exist under it (Rule 11).`,
    };
  }

  // Rule 11: Block deletion if any voucher across any FY references this Cost Center
  const fyKeys = await vault.listCompanyFyPartitions(safeId);
  for (const fyKey of fyKeys) {
    const vchFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    const list = Array.isArray(vchFile?.vouchers) ? vchFile.vouchers : [];
    if (list.some((v) => voucherReferencesCostCenter(v, centerId))) {
      return {
        success: false,
        error: `Cannot delete Cost Center "${target.name}" because vouchers in FY ${fyKey.replace('_', '-')} reference it (Rule 11).`,
      };
    }
  }

  const nextCenters = costCenters.filter((c) => c.id !== centerId);
  const nowIso = new Date().toISOString();
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...(existingMasters ?? buildFallbackMastersFile(safeId)),
      costCategories: categories,
      costCenters: nextCenters,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'COST_CENTER',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: { ...target },
      afterSnapshot: null,
      summary: `Deleted Cost Center "${target.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true };
}

/**
 * Pure 1-paisa reconciliation validator for Cost Center allocations (Rules 39 & 48).
 * Guarantees allocated amounts match `totalAmount` to exact `₹0.01` precision.
 */
export function validateCostCenterAllocations(
  totalAmount: number,
  allocations: readonly AnkeCostCenterAllocationItem[]
): CostCenterAllocationValidationResult {
  const targetAmount = roundToPaise(Math.abs(Number(totalAmount) || 0));
  const targetPaise = toPaise(targetAmount);
  const errors: string[] = [];

  if (targetPaise <= 0) {
    errors.push('Voucher allocation total amount must be greater than ₹0.00.');
  }
  if (!Array.isArray(allocations) || allocations.length === 0) {
    errors.push('Add at least one Cost Center allocation row.');
  }

  const seenCenterKeys = new Set<string>();
  let allocatedPaise = 0;
  let totalPct = 0;

  for (let i = 0; i < allocations.length; i += 1) {
    const row = allocations[i];
    const rowLabel = `Row #${i + 1}`;
    const centerId = String(row.costCenterId || '').trim();
    if (!centerId) {
      errors.push(`${rowLabel}: Select a valid Cost Center.`);
    } else {
      const key = `${row.categoryId || PRIMARY_COST_CATEGORY_ID}::${centerId}`;
      if (seenCenterKeys.has(key)) {
        errors.push(`${rowLabel}: Duplicate Cost Center "${row.costCenterName || centerId}".`);
      }
      seenCenterKeys.add(key);
    }

    const rowAmount = roundToPaise(Number(row.amount) || 0);
    const rowPaise = toPaise(rowAmount);
    if (rowPaise <= 0) {
      errors.push(`${rowLabel}: Allocation amount must be greater than ₹0.00.`);
    } else {
      allocatedPaise += rowPaise;
    }

    const rowPct = roundToPaise(Number(row.percentage) || 0);
    if (rowPct < 0 || rowPct > 100) {
      errors.push(`${rowLabel}: Percentage must be between 0% and 100%.`);
    } else {
      totalPct = roundToPaise(totalPct + rowPct);
    }
  }

  const differencePaise = targetPaise - allocatedPaise;
  const differenceAmount = roundToPaise(differencePaise / 100);
  const allocatedAmount = roundToPaise(allocatedPaise / 100);

  if (allocations.length > 0 && Math.abs(differencePaise) >= 1) {
    const direction = differencePaise > 0 ? 'Unallocated' : 'Over-allocated';
    errors.push(
      `Reconciliation mismatch (${direction} ₹${formatInrAmount(Math.abs(differenceAmount))}). Total allocated must equal ₹${formatInrAmount(targetAmount)} within ₹0.01 precision.`
    );
  }

  return {
    valid: errors.length === 0,
    targetAmount,
    allocatedAmount,
    differenceAmount,
    differencePaise,
    totalPercentage: totalPct,
    errors,
  };
}

/**
 * Pure helper to recompute a Cost Center allocation row when edited in `%` or `₹` mode.
 */
export function computeAllocationRowValues(
  totalAmount: number,
  mode: AnkeAllocationInputMode,
  value: number
): { percentage: number; amount: number } {
  const cleanTotal = roundToPaise(Math.abs(Number(totalAmount) || 0));
  const cleanVal = Number.isFinite(value) && value >= 0 ? value : 0;
  if (cleanTotal <= 0) {
    return { percentage: 0, amount: 0 };
  }
  if (mode === 'PERCENT') {
    const pct = roundToPaise(cleanVal);
    const amount = roundToPaise((cleanTotal * pct) / 100);
    return { percentage: pct, amount };
  }
  const amount = roundToPaise(cleanVal);
  const percentage = roundToPaise((amount / cleanTotal) * 100);
  return { percentage, amount };
}

/**
 * Opens an inline keyboard-first Cost Center Percentage (`%`) & Amount (`₹`) Split Modal
 * with strict `₹0.01` reconciliation validation and Left-Overlay Cost Center selection (Rules 8, 48, 100).
 */
export function openCostCenterAllocationModal(
  totalAmount: number,
  existingAllocations: readonly AnkeCostCenterAllocationItem[] = [],
  onConfirm: (allocations: AnkeCostCenterAllocationItem[]) => void,
  options: OpenCostCenterAllocationModalOptions = {}
): AnkeCostCenterAllocationModalHandle {
  const safeTotal = roundToPaise(Math.abs(Number(totalAmount) || 0));
  const activeCtx = getActiveCompanyContext();
  const companyId = options.companyId
    ? normalizeCompanyId(options.companyId)
    : activeCtx?.companyId
    ? normalizeCompanyId(activeCtx.companyId)
    : null;

  // Respect F11 enableCostCenters feature flag when companyId is active
  if (
    companyId &&
    options.enforceFeatureFlag !== false &&
    !isFeatureEnabled(companyId, 'enableCostCenters')
  ) {
    showToast(
      'Cost Centers are disabled in F11: Company Features. Press F11 to enable them first.',
      'warning',
      2000
    );
    return {
      backdropEl: null,
      keyboard: null,
      getAllocations: () => [...existingAllocations],
      validate: () => validateCostCenterAllocations(safeTotal, existingAllocations),
      confirm: () => false,
      close: () => {
        options.onCancel?.();
      },
    };
  }

  let categories: AnkeCostCategory[] = options.categories
    ? options.categories.map((c) => ({ ...c }))
    : [createPrimaryCostCategory()];
  let costCenters: AnkeCostCenter[] = options.costCenters
    ? options.costCenters.map((c) => ({ ...c }))
    : [];

  let rows: AnkeCostCenterAllocationItem[] =
    existingAllocations.length > 0
      ? existingAllocations.map((a) => ({
          ...a,
          amount: roundToPaise(a.amount),
          percentage: roundToPaise(a.percentage),
          mode: a.mode ?? 'PERCENT',
        }))
      : [
          {
            categoryId: categories[0]?.id ?? PRIMARY_COST_CATEGORY_ID,
            categoryName: categories[0]?.name ?? 'Primary Cost Category',
            costCenterId: costCenters[0]?.id ?? '',
            costCenterName: costCenters[0]?.name ?? '',
            percentage: 100,
            amount: safeTotal,
            mode: 'PERCENT',
          },
        ];

  const getAllocationsSnapshot = (): AnkeCostCenterAllocationItem[] =>
    rows.map((r) => ({ ...r }));

  const validateCurrent = (): CostCenterAllocationValidationResult =>
    validateCostCenterAllocations(safeTotal, rows);

  // Headless fallback if document is unavailable (unit testing non-DOM paths)
  if (typeof document === 'undefined' || !document.body) {
    return {
      backdropEl: null,
      keyboard: null,
      getAllocations: getAllocationsSnapshot,
      validate: validateCurrent,
      confirm: () => {
        const check = validateCurrent();
        if (!check.valid) return false;
        onConfirm(getAllocationsSnapshot());
        return true;
      },
      close: () => {
        options.onCancel?.();
      },
    };
  }

  const mountTarget = options.container ?? document.body;
  const backdrop = document.createElement('div');
  backdrop.className = 'anke-ncb-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Cost Center Allocation');

  let drawerOpen = false;
  let drawerRowIdx = -1;
  let drawerHighlight = 0;
  let drawerFiltered: AnkeCostCenter[] = [];
  let keyboard: AnkeKeyboardController | null = null;

  const categoryNameById = (catId: string): string =>
    categories.find((c) => c.id === catId)?.name ?? 'Primary Cost Category';

  const renderModalHtml = (): string => {
    const check = validateCurrent();
    const stripClass = check.valid ? 'is-balanced' : 'is-mismatch';
    const ledgerCaption = options.ledgerName
      ? ` · Ledger: ${escapeAnkeHtml(options.ledgerName)}`
      : '';

    const rowsHtml = rows
      .map((row, idx) => {
        const rNum = idx + 1;
        return `
          <tr data-cc-alloc-row="${idx}">
            <td>
              <input
                type="text"
                class="anke-input"
                data-cc-field="costCenterName"
                data-cc-row="${idx}"
                data-anke-row="${rNum}"
                data-anke-col="1"
                value="${escapeAnkeHtml(row.costCenterName)}"
                placeholder="Type or select Cost Center..."
              />
              <div class="anke-ncb-meta-inline">${escapeAnkeHtml(categoryNameById(row.categoryId))}</div>
            </td>
            <td>
              <select
                class="anke-select"
                data-cc-field="mode"
                data-cc-row="${idx}"
                data-anke-row="${rNum}"
                data-anke-col="2"
                aria-label="Allocation Mode Row ${rNum}"
              >
                <option value="PERCENT"${row.mode !== 'AMOUNT' ? ' selected' : ''}>% Split</option>
                <option value="AMOUNT"${row.mode === 'AMOUNT' ? ' selected' : ''}>₹ Fixed</option>
              </select>
            </td>
            <td class="is-num">
              <input
                type="text"
                inputmode="decimal"
                data-anke-math="1"
                class="anke-input"
                style="text-align:right"
                data-cc-field="percentage"
                data-cc-row="${idx}"
                data-anke-row="${rNum}"
                data-anke-col="3"
                value="${escapeAnkeHtml(row.percentage.toFixed(2))}"
                aria-label="Percentage Row ${rNum}"
              />
            </td>
            <td class="is-num">
              <input
                type="text"
                inputmode="decimal"
                data-anke-math="1"
                class="anke-input"
                style="text-align:right"
                data-cc-field="amount"
                data-cc-row="${idx}"
                data-anke-row="${rNum}"
                data-anke-col="4"
                value="${escapeAnkeHtml(row.amount.toFixed(2))}"
                aria-label="Amount Row ${rNum}"
              />
            </td>
            <td>
              <div style="display:flex;gap:4px;justify-content:flex-end;">
                <button type="button" class="anke-btn anke-btn-sm" data-cc-autobalance="${idx}" title="Assign remaining difference to this row">Fill Bal</button>
                <button type="button" class="anke-btn anke-btn-sm" data-cc-remove-row="${idx}" aria-label="Remove row ${rNum}"${rows.length <= 1 ? ' disabled' : ''}>&times;</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="anke-ncb-modal" data-anke-cc-modal="1">
        <aside class="anke-left-drawer ${drawerOpen ? '' : 'is-hidden'}" data-cc-drawer="1" aria-label="Cost Center List">
          <div class="anke-left-drawer-header">
            <div class="anke-left-drawer-heading">
              <div class="anke-left-drawer-title">Select Cost Center</div>
              <div class="anke-left-drawer-sub">↑/↓ Navigate · Enter Select · Esc Close</div>
            </div>
            <button type="button" class="anke-fuzzy-close-btn" data-cc-drawer-close="1" aria-label="Close list">&times;</button>
          </div>
          <div class="anke-left-drawer-body" data-cc-drawer-body="1"></div>
        </aside>

        <div class="anke-ncb-modal-head">
          <div>
            <div class="anke-ncb-modal-title">Cost Center Allocation${ledgerCaption}</div>
            <div class="anke-ncb-modal-sub">Target Voucher Amount: ₹${formatInrAmount(safeTotal)} · Strict ₹0.01 Reconciliation</div>
          </div>
          <button type="button" class="anke-fuzzy-close-btn" data-cc-modal-close="1" aria-label="Close modal">&times;</button>
        </div>

        <div class="anke-ncb-modal-body">
          <div class="anke-ncb-reconcile-strip ${stripClass}" data-cc-reconcile-strip="1">
            <span>Target: <strong>₹${formatInrAmount(check.targetAmount)}</strong></span>
            <span>Allocated: <strong>₹${formatInrAmount(check.allocatedAmount)}</strong> (${check.totalPercentage.toFixed(2)}%)</span>
            <span>
              Difference:
              <strong class="${check.valid ? 'anke-ncb-status-ok' : 'anke-ncb-status-over'}">
                ₹${formatInrAmount(Math.abs(check.differenceAmount))}
                ${check.valid ? ' (Balanced)' : check.differencePaise > 0 ? ' (Unallocated)' : ' (Excess)'}
              </strong>
            </span>
          </div>

          <div class="anke-ncb-table-wrap">
            <table class="anke-ncb-table">
              <thead>
                <tr>
                  <th>Cost Center (Category)</th>
                  <th style="width:110px">Split Mode</th>
                  <th class="is-num" style="width:110px">Share (%)</th>
                  <th class="is-num" style="width:140px">Amount (₹)</th>
                  <th style="width:118px;text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody data-cc-tbody="1">
                ${rowsHtml}
              </tbody>
            </table>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="anke-btn anke-btn-sm" data-cc-add-row="1">+ Add Cost Center Row</button>
            <span class="anke-ncb-hint">Supports inline math (e.g., 100/3 or 25000*0.4) · Ctrl+A Confirm · Esc Cancel</span>
          </div>
        </div>

        <div class="anke-ncb-modal-foot">
          <span class="anke-ncb-hint" data-cc-error-msg="1">${check.valid ? 'Ready to accept allocation.' : escapeAnkeHtml(check.errors[0] || '')}</span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="anke-btn" data-cc-cancel="1">Cancel [Esc]</button>
            <button type="button" class="anke-btn anke-btn-primary" data-cc-confirm="1">Accept Allocation [Ctrl+A]</button>
          </div>
        </div>
      </div>
    `;
  };

  const renderDrawerOptions = (query = ''): void => {
    const drawerEl = backdrop.querySelector<HTMLElement>('[data-cc-drawer="1"]');
    const bodyEl = backdrop.querySelector<HTMLElement>('[data-cc-drawer-body="1"]');
    if (!drawerEl || !bodyEl) return;

    drawerFiltered = fuzzyFilterRecords(costCenters.filter((c) => c.active), query, (c) => [
      c.name,
      c.alias ?? '',
      categoryNameById(c.categoryId),
    ]);
    if (drawerHighlight >= drawerFiltered.length) drawerHighlight = 0;

    drawerEl.classList.toggle('is-hidden', !drawerOpen);
    if (!drawerOpen) return;

    if (drawerFiltered.length === 0) {
      bodyEl.innerHTML = `<div class="anke-left-drawer-empty">No matching Cost Centers found. Create Cost Centers in Masters first.</div>`;
      return;
    }

    bodyEl.innerHTML = drawerFiltered
      .map((cc, idx) => {
        const active = idx === drawerHighlight ? ' is-highlighted' : '';
        return `
          <button type="button" class="anke-fuzzy-item${active}" data-cc-pick-idx="${idx}">
            <span class="anke-fuzzy-item-name">${escapeAnkeHtml(cc.name)}</span>
            <span class="anke-fuzzy-item-meta">${escapeAnkeHtml(categoryNameById(cc.categoryId))}</span>
          </button>
        `;
      })
      .join('');
  };

  const selectCostCenterForRow = (rowIdx: number, cc: AnkeCostCenter): void => {
    if (rowIdx < 0 || rowIdx >= rows.length) return;
    rows[rowIdx] = {
      ...rows[rowIdx],
      categoryId: cc.categoryId,
      categoryName: categoryNameById(cc.categoryId),
      costCenterId: cc.id,
      costCenterName: cc.name,
    };
    drawerOpen = false;
    drawerRowIdx = -1;
    rerender();
    const pctInput = backdrop.querySelector<HTMLElement>(
      `[data-cc-field="${rows[rowIdx].mode === 'AMOUNT' ? 'amount' : 'percentage'}"][data-cc-row="${rowIdx}"]`
    );
    pctInput?.focus();
  };

  const updateReconcileStrip = (): void => {
    const check = validateCurrent();
    const strip = backdrop.querySelector<HTMLElement>('[data-cc-reconcile-strip="1"]');
    const errEl = backdrop.querySelector<HTMLElement>('[data-cc-error-msg="1"]');
    if (strip) {
      strip.classList.toggle('is-balanced', check.valid);
      strip.classList.toggle('is-mismatch', !check.valid);
      strip.innerHTML = `
        <span>Target: <strong>₹${formatInrAmount(check.targetAmount)}</strong></span>
        <span>Allocated: <strong>₹${formatInrAmount(check.allocatedAmount)}</strong> (${check.totalPercentage.toFixed(2)}%)</span>
        <span>
          Difference:
          <strong class="${check.valid ? 'anke-ncb-status-ok' : 'anke-ncb-status-over'}">
            ₹${formatInrAmount(Math.abs(check.differenceAmount))}
            ${check.valid ? ' (Balanced)' : check.differencePaise > 0 ? ' (Unallocated)' : ' (Excess)'}
          </strong>
        </span>
      `;
    }
    if (errEl) {
      errEl.textContent = check.valid ? 'Ready to accept allocation.' : check.errors[0] || '';
    }
  };

  const confirm = (): boolean => {
    const check = validateCurrent();
    if (!check.valid) {
      showToast(check.errors[0] || 'Allocation total must equal voucher amount.', 'error', 2000);
      return false;
    }
    const finalItems = getAllocationsSnapshot();
    close(false);
    onConfirm(finalItems);
    showToast(`Allocated ₹${formatInrAmount(safeTotal)} across ${finalItems.length} Cost Center(s).`, 'success', 2000);
    return true;
  };

  const close = (fireCancel = true): void => {
    keyboard?.destroy();
    keyboard = null;
    backdrop.remove();
    if (fireCancel) options.onCancel?.();
  };

  const rerender = (): void => {
    keyboard?.destroy();
    backdrop.innerHTML = renderModalHtml();
    renderDrawerOptions('');

    const modalEl = backdrop.querySelector<HTMLElement>('[data-anke-cc-modal="1"]');
    if (modalEl) {
      keyboard = attachUniversalAnkeKeyboard(modalEl, {
        isLeftDrawerOpen: () => drawerOpen,
        moveDrawerHighlight: (delta) => {
          if (!drawerOpen || drawerFiltered.length === 0) return false;
          drawerHighlight = (drawerHighlight + delta + drawerFiltered.length) % drawerFiltered.length;
          const activeInput = backdrop.querySelector<HTMLInputElement>(
            `[data-cc-field="costCenterName"][data-cc-row="${drawerRowIdx}"]`
          );
          renderDrawerOptions(activeInput?.value ?? '');
          return true;
        },
        selectDrawerHighlight: () => {
          if (!drawerOpen || drawerFiltered.length === 0) return false;
          const picked = drawerFiltered[drawerHighlight];
          if (picked) selectCostCenterForRow(drawerRowIdx, picked);
          return true;
        },
        onSave: () => {
          confirm();
        },
        onEscape: () => {
          if (drawerOpen) {
            drawerOpen = false;
            renderDrawerOptions('');
            return;
          }
          close(true);
        },
      });
    }
  };

  const onInput = (e: Event): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const field = target.getAttribute('data-cc-field');
    const rowIdx = Number(target.getAttribute('data-cc-row'));
    if (!field || !Number.isInteger(rowIdx) || rowIdx < 0 || rowIdx >= rows.length) return;

    if (field === 'costCenterName' && target instanceof HTMLInputElement) {
      rows[rowIdx].costCenterName = target.value;
      const exact = costCenters.find(
        (c) => normalizeNameKey(c.name) === normalizeNameKey(target.value)
      );
      rows[rowIdx].costCenterId = exact ? exact.id : '';
      if (exact) {
        rows[rowIdx].categoryId = exact.categoryId;
        rows[rowIdx].categoryName = categoryNameById(exact.categoryId);
      }
      drawerOpen = true;
      drawerRowIdx = rowIdx;
      drawerHighlight = 0;
      renderDrawerOptions(target.value);
      updateReconcileStrip();
      return;
    }

    if (field === 'mode' && target instanceof HTMLSelectElement) {
      rows[rowIdx].mode = target.value === 'AMOUNT' ? 'AMOUNT' : 'PERCENT';
      return;
    }

    if ((field === 'percentage' || field === 'amount') && target instanceof HTMLInputElement) {
      const evaluated = evaluateMathInput(target.value);
      const numVal = evaluated !== null ? evaluated : Number(target.value);
      if (!Number.isFinite(numVal) || numVal < 0) {
        updateReconcileStrip();
        return;
      }
      const mode: AnkeAllocationInputMode = field === 'percentage' ? 'PERCENT' : 'AMOUNT';
      const computed = computeAllocationRowValues(safeTotal, mode, numVal);
      rows[rowIdx].mode = mode;
      rows[rowIdx].percentage = computed.percentage;
      rows[rowIdx].amount = computed.amount;

      const siblingField = field === 'percentage' ? 'amount' : 'percentage';
      const siblingEl = backdrop.querySelector<HTMLInputElement>(
        `[data-cc-field="${siblingField}"][data-cc-row="${rowIdx}"]`
      );
      if (siblingEl) {
        siblingEl.value =
          siblingField === 'amount'
            ? computed.amount.toFixed(2)
            : computed.percentage.toFixed(2);
      }
      updateReconcileStrip();
    }
  };

  const onFocusIn = (e: FocusEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.getAttribute('data-cc-field') === 'costCenterName' && target instanceof HTMLInputElement) {
      drawerOpen = true;
      drawerRowIdx = Number(target.getAttribute('data-cc-row'));
      drawerHighlight = 0;
      renderDrawerOptions(target.value);
    } else if (!target.closest('[data-cc-drawer="1"]')) {
      if (drawerOpen) {
        drawerOpen = false;
        renderDrawerOptions('');
      }
    }
  };

  const onClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const pickBtn = target.closest<HTMLElement>('[data-cc-pick-idx]');
    if (pickBtn) {
      const pickIdx = Number(pickBtn.getAttribute('data-cc-pick-idx'));
      const picked = drawerFiltered[pickIdx];
      if (picked) selectCostCenterForRow(drawerRowIdx, picked);
      return;
    }

    if (target.closest('[data-cc-drawer-close="1"]')) {
      drawerOpen = false;
      renderDrawerOptions('');
      return;
    }

    if (target.closest('[data-cc-modal-close="1"]') || target.closest('[data-cc-cancel="1"]')) {
      close(true);
      return;
    }

    if (target.closest('[data-cc-confirm="1"]')) {
      confirm();
      return;
    }

    if (target.closest('[data-cc-add-row="1"]')) {
      const check = validateCurrent();
      const remAmt = check.differencePaise > 0 ? check.differenceAmount : 0;
      const computed = computeAllocationRowValues(safeTotal, 'AMOUNT', remAmt);
      rows.push({
        categoryId: categories[0]?.id ?? PRIMARY_COST_CATEGORY_ID,
        categoryName: categories[0]?.name ?? 'Primary Cost Category',
        costCenterId: '',
        costCenterName: '',
        percentage: computed.percentage,
        amount: computed.amount,
        mode: 'PERCENT',
      });
      rerender();
      const newInput = backdrop.querySelector<HTMLElement>(
        `[data-cc-field="costCenterName"][data-cc-row="${rows.length - 1}"]`
      );
      newInput?.focus();
      return;
    }

    const autoBalBtn = target.closest<HTMLElement>('[data-cc-autobalance]');
    if (autoBalBtn) {
      const idx = Number(autoBalBtn.getAttribute('data-cc-autobalance'));
      if (idx >= 0 && idx < rows.length) {
        const otherPaise = rows.reduce(
          (sum, r, i) => (i === idx ? sum : sum + toPaise(r.amount)),
          0
        );
        const remPaise = Math.max(0, toPaise(safeTotal) - otherPaise);
        const remAmt = roundToPaise(remPaise / 100);
        const computed = computeAllocationRowValues(safeTotal, 'AMOUNT', remAmt);
        rows[idx].amount = computed.amount;
        rows[idx].percentage = computed.percentage;
        rerender();
      }
      return;
    }

    const removeBtn = target.closest<HTMLElement>('[data-cc-remove-row]');
    if (removeBtn && rows.length > 1) {
      const idx = Number(removeBtn.getAttribute('data-cc-remove-row'));
      if (idx >= 0 && idx < rows.length) {
        rows.splice(idx, 1);
        rerender();
      }
    }
  };

  backdrop.addEventListener('input', onInput);
  backdrop.addEventListener('change', onInput);
  backdrop.addEventListener('focusin', onFocusIn);
  backdrop.addEventListener('click', onClick);

  mountTarget.appendChild(backdrop);
  rerender();
  (keyboard as AnkeKeyboardController | null)?.focusFirst();

  // Hydrate Cost Categories & Cost Centers from encrypted vault if not passed explicitly
  if (companyId && !options.costCenters) {
    void loadCostCategoriesAndCenters(companyId, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }).then((loaded) => {
      categories = loaded.categories;
      costCenters = loaded.costCenters;
      if (rows.length === 1 && !rows[0].costCenterId && costCenters[0]) {
        rows[0].costCenterId = costCenters[0].id;
        rows[0].costCenterName = costCenters[0].name;
        rows[0].categoryId = costCenters[0].categoryId;
        rows[0].categoryName = categoryNameById(costCenters[0].categoryId);
      }
      if (backdrop.isConnected) {
        rerender();
        (keyboard as AnkeKeyboardController | null)?.focusFirst();
      }
    });
  }

  return {
    backdropEl: backdrop,
    keyboard,
    getAllocations: getAllocationsSnapshot,
    validate: validateCurrent,
    confirm,
    close: () => close(true),
  };
}

// ============================================================================
// 3. Budgets & Overspend Variance Guard (Rule 49)
// ============================================================================

const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function resolveBudgetPeriodWindow(
  periodType: AnkeBudgetPeriodType,
  voucherIsoDate?: string
): AnkeBudgetPeriodWindow {
  const parts = parseIsoDateStrict(voucherIsoDate);
  const fy = resolveIndianFyFromIsoDate(parts.iso);

  if (periodType === 'MONTHLY') {
    const lastDay = lastDayOfMonth(parts.year, parts.month);
    const periodKey = `${parts.year}-${pad2(parts.month)}`;
    return {
      periodType,
      fyKey: fy.fyKey,
      periodKey,
      periodLabel: `${MONTH_NAMES_SHORT[parts.month - 1]} ${parts.year}`,
      periodStart: `${parts.year}-${pad2(parts.month)}-01`,
      periodEnd: `${parts.year}-${pad2(parts.month)}-${pad2(lastDay)}`,
    };
  }

  if (periodType === 'QUARTERLY') {
    const startYear = Number(fy.fyKey.split('_')[0]);
    if (parts.month >= 4 && parts.month <= 6) {
      return {
        periodType,
        fyKey: fy.fyKey,
        periodKey: `${fy.fyKey}_Q1`,
        periodLabel: `Q1 (Apr–Jun ${startYear})`,
        periodStart: `${startYear}-04-01`,
        periodEnd: `${startYear}-06-30`,
      };
    }
    if (parts.month >= 7 && parts.month <= 9) {
      return {
        periodType,
        fyKey: fy.fyKey,
        periodKey: `${fy.fyKey}_Q2`,
        periodLabel: `Q2 (Jul–Sep ${startYear})`,
        periodStart: `${startYear}-07-01`,
        periodEnd: `${startYear}-09-30`,
      };
    }
    if (parts.month >= 10 && parts.month <= 12) {
      return {
        periodType,
        fyKey: fy.fyKey,
        periodKey: `${fy.fyKey}_Q3`,
        periodLabel: `Q3 (Oct–Dec ${startYear})`,
        periodStart: `${startYear}-10-01`,
        periodEnd: `${startYear}-12-31`,
      };
    }
    return {
      periodType,
      fyKey: fy.fyKey,
      periodKey: `${fy.fyKey}_Q4`,
      periodLabel: `Q4 (Jan–Mar ${startYear + 1})`,
      periodStart: `${startYear + 1}-01-01`,
      periodEnd: `${startYear + 1}-03-31`,
    };
  }

  return {
    periodType: 'ANNUAL',
    fyKey: fy.fyKey,
    periodKey: `FY_${fy.fyKey}`,
    periodLabel: `FY ${fy.fyKey.replace('_', '-')}`,
    periodStart: fy.fyStart,
    periodEnd: fy.fyEnd,
  };
}

function normalizeBudgetRecord(raw: unknown): AnkeBudgetRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? '').trim().slice(0, 80);
  const targetId = String(src.targetId ?? '').trim();
  if (!id || !name || !targetId) return null;

  const targetType: AnkeBudgetTargetType =
    String(src.targetType ?? '').toUpperCase() === 'GROUP' ? 'GROUP' : 'LEDGER';
  const periodRaw = String(src.periodType ?? '').toUpperCase();
  const periodType: AnkeBudgetPeriodType =
    periodRaw === 'MONTHLY' || periodRaw === 'QUARTERLY' ? periodRaw : 'ANNUAL';

  const limit = roundToPaise(Math.max(0, Number(src.limitAmount) || 0));
  const thresholdRaw = Number(src.alertThresholdPercent);
  const nowIso = new Date().toISOString();

  const overrides: Record<string, number> = {};
  if (src.periodOverrides && typeof src.periodOverrides === 'object') {
    for (const [k, v] of Object.entries(src.periodOverrides as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) {
        overrides[k] = roundToPaise(n);
      }
    }
  }

  return {
    id,
    name,
    targetType,
    targetId,
    targetName: String(src.targetName ?? targetId).trim(),
    periodType,
    fyKey: normalizeFyKey(typeof src.fyKey === 'string' ? src.fyKey : undefined),
    limitAmount: limit,
    periodOverrides: Object.keys(overrides).length > 0 ? overrides : undefined,
    includeSubGroups: src.includeSubGroups !== false,
    alertThresholdPercent:
      Number.isFinite(thresholdRaw) && thresholdRaw > 0 && thresholdRaw <= 100
        ? roundToPaise(thresholdRaw)
        : 100,
    active: src.active !== false,
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

export async function loadBudgets(
  companyId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<AnkeBudgetRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const masters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const raw = Array.isArray(masters?.budgets) ? (masters?.budgets as unknown[]) : [];
  return raw
    .map((item) => normalizeBudgetRecord(item))
    .filter((item): item is AnkeBudgetRecord => item !== null);
}

export async function saveBudget(
  companyId: string,
  input: SaveBudgetInput,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; budget?: AnkeBudgetRecord; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) {
    return { success: false, error: 'Budget name is required.' };
  }
  const targetId = String(input.targetId ?? '').trim();
  if (!targetId) {
    return { success: false, error: 'Select a target Ledger or Account Group.' };
  }
  const limitAmount = roundToPaise(Number(input.limitAmount));
  if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
    return { success: false, error: 'Budget limit amount must be greater than ₹0.00.' };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters =
    (await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) ?? buildFallbackMastersFile(safeId);

  const budgets = await loadBudgets(safeId, options);
  const nextBudgets = budgets.map((b) => ({ ...b }));
  const existingIdx = input.id ? nextBudgets.findIndex((b) => b.id === input.id) : -1;
  const beforeSnapshot = existingIdx >= 0 ? { ...nextBudgets[existingIdx] } : null;

  const fyKey = normalizeFyKey(input.fyKey);
  const duplicate = nextBudgets.find(
    (b, idx) =>
      idx !== existingIdx &&
      b.fyKey === fyKey &&
      b.targetType === input.targetType &&
      b.targetId === targetId &&
      b.periodType === input.periodType
  );
  if (duplicate) {
    return {
      success: false,
      error: `A ${input.periodType.toLowerCase()} budget already exists for "${input.targetName || targetId}" in FY ${fyKey.replace('_', '-')}.`,
    };
  }

  const nowIso = new Date().toISOString();
  const saved: AnkeBudgetRecord = {
    id: existingIdx >= 0 ? nextBudgets[existingIdx].id : generateId('BDG'),
    name,
    targetType: input.targetType === 'GROUP' ? 'GROUP' : 'LEDGER',
    targetId,
    targetName: String(input.targetName ?? targetId).trim(),
    periodType: input.periodType,
    fyKey,
    limitAmount,
    periodOverrides: input.periodOverrides,
    includeSubGroups: input.includeSubGroups !== false,
    alertThresholdPercent:
      input.alertThresholdPercent && input.alertThresholdPercent > 0 && input.alertThresholdPercent <= 100
        ? roundToPaise(input.alertThresholdPercent)
        : 100,
    active: input.active !== false,
    createdAt: existingIdx >= 0 ? nextBudgets[existingIdx].createdAt : nowIso,
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    nextBudgets[existingIdx] = saved;
  } else {
    nextBudgets.push(saved);
  }

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...existingMasters,
      budgets: nextBudgets,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'BUDGET',
      entityId: saved.id,
      action: beforeSnapshot ? 'ALTER' : 'CREATE',
      beforeSnapshot,
      afterSnapshot: { ...saved },
      summary: `${beforeSnapshot ? 'Altered' : 'Created'} ${saved.periodType} Budget "${saved.name}" (₹${formatInrAmount(saved.limitAmount)})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, budget: saved };
}

export async function deleteBudget(
  companyId: string,
  budgetId: string,
  options: NumberingCostCenterBudgetVaultOptions = {}
): Promise<{ success: boolean; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const vault = options.vault ?? ankeVaultEngine;
  const existingMasters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const budgets = await loadBudgets(safeId, options);
  const target = budgets.find((b) => b.id === budgetId);
  if (!target) {
    return { success: false, error: 'Budget record not found.' };
  }

  const nextBudgets = budgets.filter((b) => b.id !== budgetId);
  const nowIso = new Date().toISOString();
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...(existingMasters ?? buildFallbackMastersFile(safeId)),
      budgets: nextBudgets,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName ?? role,
      role,
      entityType: 'BUDGET',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: { ...target },
      afterSnapshot: null,
      summary: `Deleted Budget "${target.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true };
}

function collectDescendantGroupIds(
  groups: readonly AnkeAccountGroup[],
  rootGroupId: string,
  includeSubGroups: boolean
): Set<string> {
  const result = new Set<string>([rootGroupId]);
  if (!includeSubGroups) return result;
  let added = true;
  while (added) {
    added = false;
    for (const g of groups) {
      if (g.parentGroupId && result.has(g.parentGroupId) && !result.has(g.id)) {
        result.add(g.id);
        added = true;
      }
    }
  }
  return result;
}

function isFinalizedPostedVoucher(v: AnkeVoucherRecord): boolean {
  if (v.cancelled) return false;
  const status = String(v.status ?? '').toUpperCase();
  if (
    status === 'CANCELLED' ||
    status === 'DELETED' ||
    status === 'OPTIONAL' ||
    status === 'MEMORANDUM' ||
    status === 'DRAFT'
  ) {
    return false;
  }
  const approval = String((v as Record<string, unknown>).approvalStatus ?? '').toUpperCase();
  if (approval === 'PENDING_APPROVAL' || approval === 'REJECTED') {
    return false;
  }
  return true;
}

function resolveLedgerGroupId(
  ledger: AnkeLedgerRecord,
  groupsByName: Map<string, string>
): string {
  const rec = ledger as Record<string, unknown>;
  if (typeof rec.groupId === 'string' && rec.groupId.trim()) return rec.groupId.trim();
  const groupName = String(ledger.group ?? ledger.parent ?? '').trim();
  if (!groupName) return '';
  return groupsByName.get(normalizeNameKey(groupName)) ?? groupName;
}

function sumActualSpendForLedgers(
  vouchers: readonly AnkeVoucherRecord[],
  targetLedgerIds: Set<string>,
  targetLedgerNamesLower: Set<string>,
  periodStart: string,
  periodEnd: string,
  excludeVoucherId?: string
): number {
  let netPaise = 0;

  for (const v of vouchers) {
    if (!isFinalizedPostedVoucher(v)) continue;
    if (excludeVoucherId && v.id === excludeVoucherId) continue;

    const vDate = String(v.date ?? '').slice(0, 10);
    if (!vDate || vDate < periodStart || vDate > periodEnd) continue;

    const entries = Array.isArray(v.entries) ? v.entries : [];
    for (const entry of entries) {
      const eLedgerId = String(entry.ledgerId ?? '').trim();
      const eLedgerName = normalizeNameKey(entry.ledgerName ?? '');
      const matches =
        (eLedgerId && targetLedgerIds.has(eLedgerId)) ||
        (eLedgerName && targetLedgerNamesLower.has(eLedgerName));
      if (!matches) continue;

      const amtPaise = toPaise(Math.abs(Number(entry.amount) || 0));
      // Expense/spend postings debit the ledger; reversals/credits reduce net spend
      if (entry.side === 'Dr') {
        netPaise += amtPaise;
      } else {
        netPaise -= amtPaise;
      }
    }
  }

  return roundToPaise(Math.max(0, netPaise) / 100);
}

/**
 * Evaluates actual vs budgeted spend for a Ledger or Account Group on `voucherIsoDate`
 * plus `newAmount` (Rule 49). Triggers a non-blocking 2-second Toast warning when any
 * applicable Monthly, Quarterly, or Annual budget limit is exceeded.
 */
export async function checkBudgetVariance(
  companyId: string,
  ledgerOrGroupId: string,
  voucherIsoDate: string,
  newAmount: number,
  options: CheckBudgetVarianceOptions = {}
): Promise<AnkeBudgetVarianceResult> {
  const safeId = normalizeCompanyId(companyId);
  const targetKey = String(ledgerOrGroupId ?? '').trim();
  const incomingAmount = roundToPaise(Math.max(0, Number(newAmount) || 0));
  const vault = options.vault ?? ankeVaultEngine;

  const fy = resolveIndianFyFromIsoDate(voucherIsoDate);
  const masters = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const budgets = (Array.isArray(masters?.budgets) ? masters.budgets : [])
    .map((b) => normalizeBudgetRecord(b))
    .filter((b): b is AnkeBudgetRecord => b !== null && b.active && b.fyKey === fy.fyKey);

  if (!targetKey || budgets.length === 0) {
    return { hasBudget: false, isExceeded: false, warnings: [], evaluations: [] };
  }

  const groups: AnkeAccountGroup[] = Array.isArray(masters?.groups)
    ? (masters.groups as AnkeAccountGroup[])
    : [];
  const ledgers: AnkeLedgerRecord[] = Array.isArray(masters?.ledgers)
    ? (masters.ledgers as AnkeLedgerRecord[])
    : [];

  const groupsByName = new Map<string, string>();
  for (const g of groups) {
    groupsByName.set(normalizeNameKey(g.name), g.id);
  }

  const targetLedger = ledgers.find(
    (l) => l.id === targetKey || normalizeNameKey(l.name) === normalizeNameKey(targetKey)
  );
  const targetLedgerGroupId = targetLedger ? resolveLedgerGroupId(targetLedger, groupsByName) : '';

  // Match all budgets governing this ledger or group
  const matchingBudgets = budgets.filter((budget) => {
    if (budget.targetType === 'LEDGER') {
      return (
        budget.targetId === targetKey ||
        (targetLedger !== undefined && budget.targetId === targetLedger.id)
      );
    }
    const coveredGroups = collectDescendantGroupIds(
      groups,
      budget.targetId,
      budget.includeSubGroups
    );
    if (coveredGroups.has(targetKey)) return true;
    if (targetLedgerGroupId && coveredGroups.has(targetLedgerGroupId)) return true;
    return false;
  });

  if (matchingBudgets.length === 0) {
    return { hasBudget: false, isExceeded: false, warnings: [], evaluations: [] };
  }

  let vouchers: readonly AnkeVoucherRecord[];
  if (options.existingVouchers) {
    vouchers = options.existingVouchers;
  } else {
    const vchFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy: fy.fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    vouchers = Array.isArray(vchFile?.vouchers)
      ? (vchFile.vouchers as AnkeVoucherRecord[])
      : [];
  }

  const evaluations: AnkeBudgetVarianceEvaluation[] = [];
  const warnings: string[] = [];

  for (const budget of matchingBudgets) {
    const window = resolveBudgetPeriodWindow(budget.periodType, voucherIsoDate);
    const budgetAmount =
      budget.periodOverrides && budget.periodOverrides[window.periodKey] !== undefined
        ? roundToPaise(budget.periodOverrides[window.periodKey])
        : budget.limitAmount;

    const coveredLedgerIds = new Set<string>();
    const coveredLedgerNames = new Set<string>();

    if (budget.targetType === 'LEDGER') {
      coveredLedgerIds.add(budget.targetId);
      const l = ledgers.find((x) => x.id === budget.targetId);
      if (l?.name) coveredLedgerNames.add(normalizeNameKey(l.name));
      else if (budget.targetName) coveredLedgerNames.add(normalizeNameKey(budget.targetName));
    } else {
      const coveredGroups = collectDescendantGroupIds(
        groups,
        budget.targetId,
        budget.includeSubGroups
      );
      for (const l of ledgers) {
        const gId = resolveLedgerGroupId(l, groupsByName);
        if (gId && coveredGroups.has(gId)) {
          coveredLedgerIds.add(l.id);
          if (l.name) coveredLedgerNames.add(normalizeNameKey(l.name));
        }
      }
      if (targetLedger && coveredGroups.has(targetLedgerGroupId)) {
        coveredLedgerIds.add(targetLedger.id);
        if (targetLedger.name) coveredLedgerNames.add(normalizeNameKey(targetLedger.name));
      }
    }

    const actualBefore = sumActualSpendForLedgers(
      vouchers,
      coveredLedgerIds,
      coveredLedgerNames,
      window.periodStart,
      window.periodEnd,
      options.excludeVoucherId
    );
    const projectedActual = roundToPaise(actualBefore + incomingAmount);
    const variancePaise = toPaise(budgetAmount) - toPaise(projectedActual);
    const varianceAmount = roundToPaise(variancePaise / 100);
    const overspendAmount = variancePaise < 0 ? roundToPaise(Math.abs(variancePaise) / 100) : 0;
    const utilizationPercent =
      budgetAmount > 0 ? roundToPaise((projectedActual / budgetAmount) * 100) : 0;
    const isExceeded = variancePaise < 0;
    const isApproachingThreshold =
      !isExceeded && utilizationPercent >= budget.alertThresholdPercent;

    const warningMessage = isExceeded
      ? `Budget Exceeded (${budget.name} · ${window.periodLabel}): Projected ₹${formatInrAmount(projectedActual)} exceeds ₹${formatInrAmount(budgetAmount)} by ₹${formatInrAmount(overspendAmount)} (${utilizationPercent.toFixed(1)}%).`
      : null;

    if (warningMessage) {
      warnings.push(warningMessage);
    }

    evaluations.push({
      budgetId: budget.id,
      budgetName: budget.name,
      targetType: budget.targetType,
      targetId: budget.targetId,
      targetName: budget.targetName,
      periodType: budget.periodType,
      fyKey: window.fyKey,
      periodKey: window.periodKey,
      periodLabel: window.periodLabel,
      periodStart: window.periodStart,
      periodEnd: window.periodEnd,
      budgetAmount,
      actualBefore,
      newAmount: incomingAmount,
      projectedActual,
      varianceAmount,
      overspendAmount,
      utilizationPercent,
      isExceeded,
      isApproachingThreshold,
      warningMessage,
    });
  }

  const isExceeded = warnings.length > 0;
  if (isExceeded && !options.silentToast) {
    showToast(warnings[0], 'warning', 2000);
  }

  return {
    hasBudget: true,
    isExceeded,
    warnings,
    evaluations,
  };
}

// ============================================================================
// 4. Full-Width 60-30-10 Matte Ivory Management Screen (Rule 1, 2, 3, 100)
// ============================================================================

export function renderNumberingTabHtml(
  seriesList: readonly AnkeVoucherNumberingSeries[],
  draft: SaveVoucherNumberingSeriesInput,
  selectedVoucherType: AnkeVoucherTypeCode,
  previewDate: string
): string {
  const filteredSeries = seriesList.filter((s) => s.voucherType === selectedVoucherType);
  const typeDesc = VOUCHER_TYPE_MAP.get(selectedVoucherType);

  const previewSample = formatVoucherNumberPreview(
    {
      method: draft.method ?? 'AUTOMATIC',
      prefix: draft.prefix ?? '',
      suffix: draft.suffix ?? '',
      startingNumber: draft.startingNumber ?? 1,
      zeroPaddingWidth: draft.zeroPaddingWidth ?? 3,
    },
    draft.startingNumber ?? 1,
    previewDate
  );

  const methodOpts = ANKE_NUMBERING_METHODS.map(
    (m) =>
      `<option value="${m.code}"${(draft.method ?? 'AUTOMATIC') === m.code ? ' selected' : ''}>${escapeAnkeHtml(m.label)}</option>`
  ).join('');

  const restartOpts = ANKE_RESTART_FREQUENCIES.map(
    (r) =>
      `<option value="${r.code}"${(draft.restartFrequency ?? 'YEARLY') === r.code ? ' selected' : ''}>${escapeAnkeHtml(r.label)}</option>`
  ).join('');

  const deletionOpts = ANKE_DELETION_BEHAVIORS.map(
    (d) =>
      `<option value="${d.code}"${(draft.deletionBehavior ?? 'RETAIN_ORIGINAL') === d.code ? ' selected' : ''}>${escapeAnkeHtml(d.label)}</option>`
  ).join('');

  const rowsHtml = filteredSeries
    .map((s) => {
      const selected = s.id === draft.id ? ' is-selected' : '';
      const sample = formatVoucherNumberPreview(s, s.startingNumber, previewDate);
      const methodLabel = ANKE_NUMBERING_METHODS.find((m) => m.code === s.method)?.label ?? s.method;
      return `
        <tr class="${selected}" data-ncb-series-id="${escapeAnkeHtml(s.id)}" tabindex="0">
          <td>
            <strong>${escapeAnkeHtml(s.name)}</strong>
            <div class="anke-ncb-meta-inline">${s.isDefault ? 'Default Primary' : 'Custom Sub-Series'} · ${escapeAnkeHtml(s.restartFrequency)}</div>
          </td>
          <td>${escapeAnkeHtml(methodLabel)}</td>
          <td class="is-num">${sample ? escapeAnkeHtml(sample) : '—'}</td>
          <td>${s.deletionBehavior === 'RETAIN_ORIGINAL' ? 'Retain Original' : 'Renumber'}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="anke-ncb-split">
      <section class="anke-ncb-panel">
        <div class="anke-ncb-panel-head">
          <span>Series for ${escapeAnkeHtml(typeDesc?.label ?? selectedVoucherType)}</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="anke-btn anke-btn-sm" data-ncb-open-drawer="VOUCHER_TYPE">Change Type</button>
            <button type="button" class="anke-btn anke-btn-sm" data-ncb-new-series="1">+ New Sub-Series [Alt+C]</button>
          </div>
        </div>
        <div class="anke-ncb-table-wrap">
          <table class="anke-ncb-table">
            <thead>
              <tr>
                <th>Series Name</th>
                <th>Method</th>
                <th class="is-num">Next Format</th>
                <th>On Delete</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="anke-ncb-panel">
        <div class="anke-ncb-panel-head">
          <span>${draft.id ? 'Alter Numbering Series' : 'Create Custom Sub-Series'}</span>
          <span class="anke-ncb-meta-inline">${escapeAnkeHtml(typeDesc?.label ?? selectedVoucherType)}</span>
        </div>
        <div class="anke-ncb-panel-body">
          <div class="anke-ncb-preview-bar">
            <span class="anke-ncb-label">Live Numbering Preview (${escapeAnkeHtml(previewDate)})</span>
            <span class="anke-ncb-preview-value" data-ncb-num-preview="1">
              ${draft.method === 'NONE' ? '(Numbering Disabled)' : draft.method === 'MANUAL' ? '(Manual Entry)' : escapeAnkeHtml(previewSample)}
            </span>
          </div>

          <div class="anke-ncb-form-grid">
            <div class="anke-ncb-field anke-ncb-field--full">
              <label class="anke-ncb-label" for="ncb-ser-name">Series Name (e.g., B2B Tax Invoice, Retail Cash Bill)</label>
              <input id="ncb-ser-name" type="text" class="anke-input" data-ncb-ser-field="name" data-anke-row="1" value="${escapeAnkeHtml(draft.name)}" placeholder="e.g., B2B Tax Invoice" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-method">Numbering Method</label>
              <select id="ncb-ser-method" class="anke-select" data-ncb-ser-field="method" data-anke-row="2">
                ${methodOpts}
              </select>
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-restart">Restart Frequency</label>
              <select id="ncb-ser-restart" class="anke-select" data-ncb-ser-field="restartFrequency" data-anke-row="2">
                ${restartOpts}
              </select>
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-prefix">Prefix (supports {FY}, {YYYY}, {MM})</label>
              <input id="ncb-ser-prefix" type="text" class="anke-input" data-ncb-ser-field="prefix" data-anke-row="3" value="${escapeAnkeHtml(draft.prefix ?? '')}" placeholder="e.g., INV/{FY}/" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-suffix">Suffix</label>
              <input id="ncb-ser-suffix" type="text" class="anke-input" data-ncb-ser-field="suffix" data-anke-row="3" value="${escapeAnkeHtml(draft.suffix ?? '')}" placeholder="e.g., /GST" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-start">Starting Number</label>
              <input id="ncb-ser-start" type="number" min="1" class="anke-input" data-ncb-ser-field="startingNumber" data-anke-row="4" value="${escapeAnkeHtml(draft.startingNumber ?? 1)}" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-ser-pad">Zero-Padding Width (3 → 001)</label>
              <input id="ncb-ser-pad" type="number" min="0" max="10" class="anke-input" data-ncb-ser-field="zeroPaddingWidth" data-anke-row="4" value="${escapeAnkeHtml(draft.zeroPaddingWidth ?? 3)}" />
            </div>

            <div class="anke-ncb-field anke-ncb-field--full">
              <label class="anke-ncb-label" for="ncb-ser-del">Voucher Deletion Policy (Rule 28)</label>
              <select id="ncb-ser-del" class="anke-select" data-ncb-ser-field="deletionBehavior" data-anke-row="5">
                ${deletionOpts}
              </select>
            </div>
          </div>

          <div class="anke-ncb-actions">
            ${draft.id && !draft.isDefault ? `<button type="button" class="anke-btn" data-ncb-delete-series="${escapeAnkeHtml(draft.id)}">Delete Series</button>` : ''}
            <button type="button" class="anke-btn anke-btn-primary" data-ncb-save-series="1">Save Series [Ctrl+A]</button>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderCostCentersTabHtml(
  featureEnabled: boolean,
  categories: readonly AnkeCostCategory[],
  costCenters: readonly AnkeCostCenter[],
  categoryDraft: { id?: string; name: string; allocateRevenueItems: boolean; allocateNonRevenueItems: boolean },
  centerDraft: { id?: string; name: string; categoryId: string; parentCenterId: string | null; defaultPercent?: number }
): string {
  if (!featureEnabled) {
    return `
      <div class="anke-ncb-gate-banner" data-ncb-cc-disabled="1">
        <div class="anke-ncb-gate-title">Cost Centers &amp; Cost Categories are Disabled in F11</div>
        <div>
          Enable <strong>Enable Cost Centers &amp; Cost Categories</strong> under
          <code>F11: Company Features → 1. Accounting &amp; Operations</code> to track Branches,
          Vehicles, Contract Sites, and percentage splits on vouchers (Rules 8 &amp; 48).
        </div>
        <div>
          <button type="button" class="anke-btn anke-btn-primary" data-ncb-open-f11="1">Open F11: Company Features</button>
        </div>
      </div>
    `;
  }

  const catName = (id: string): string =>
    categories.find((c) => c.id === id)?.name ?? 'Primary Cost Category';
  const centerName = (id: string | null): string =>
    id ? costCenters.find((c) => c.id === id)?.name ?? 'Primary' : 'Primary';

  const catRows = categories
    .map(
      (cat) => `
      <tr class="${cat.id === categoryDraft.id ? 'is-selected' : ''}" data-ncb-cat-id="${escapeAnkeHtml(cat.id)}" tabindex="0">
        <td><strong>${escapeAnkeHtml(cat.name)}</strong>${cat.isPrimary ? ' · System' : ''}</td>
        <td>${cat.allocateRevenueItems ? 'Revenue' : ''}${cat.allocateRevenueItems && cat.allocateNonRevenueItems ? ' + ' : ''}${cat.allocateNonRevenueItems ? 'Non-Revenue' : ''}</td>
        <td class="is-num">${costCenters.filter((cc) => cc.categoryId === cat.id).length}</td>
      </tr>
    `
    )
    .join('');

  const ccRows =
    costCenters.length > 0
      ? costCenters
          .map(
            (cc) => `
        <tr class="${cc.id === centerDraft.id ? 'is-selected' : ''}" data-ncb-cc-id="${escapeAnkeHtml(cc.id)}" tabindex="0">
          <td><strong>${escapeAnkeHtml(cc.name)}</strong></td>
          <td>${escapeAnkeHtml(catName(cc.categoryId))}</td>
          <td>${escapeAnkeHtml(centerName(cc.parentCenterId))}</td>
          <td class="is-num">${cc.defaultPercent !== undefined ? `${cc.defaultPercent.toFixed(2)}%` : '—'}</td>
        </tr>
      `
          )
          .join('')
      : `<tr><td colspan="4"><div class="anke-ncb-empty">No Cost Centers created yet. Use the form on the right to add your first Branch, Vehicle, or Contract Site.</div></td></tr>`;

  return `
    <div class="anke-ncb-split">
      <div style="display:flex;flex-direction:column;gap:14px;">
        <section class="anke-ncb-panel">
          <div class="anke-ncb-panel-head">
            <span>Cost Categories (${categories.length})</span>
            <button type="button" class="anke-btn anke-btn-sm" data-ncb-new-cat="1">+ New Category</button>
          </div>
          <div class="anke-ncb-table-wrap">
            <table class="anke-ncb-table">
              <thead>
                <tr>
                  <th>Category Name</th>
                  <th>Allocation Scope</th>
                  <th class="is-num">Centers</th>
                </tr>
              </thead>
              <tbody>${catRows}</tbody>
            </table>
          </div>
        </section>

        <section class="anke-ncb-panel">
          <div class="anke-ncb-panel-head">
            <span>Cost Centers (${costCenters.length})</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="anke-btn anke-btn-sm" data-ncb-test-split="1">Preview % / ₹ Split Modal</button>
              <button type="button" class="anke-btn anke-btn-sm" data-ncb-new-cc="1">+ New Center [Alt+C]</button>
            </div>
          </div>
          <div class="anke-ncb-table-wrap">
            <table class="anke-ncb-table">
              <thead>
                <tr>
                  <th>Cost Center</th>
                  <th>Category</th>
                  <th>Under</th>
                  <th class="is-num">Default %</th>
                </tr>
              </thead>
              <tbody>${ccRows}</tbody>
            </table>
          </div>
        </section>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px;">
        <section class="anke-ncb-panel">
          <div class="anke-ncb-panel-head">
            <span>${centerDraft.id ? 'Alter Cost Center' : 'Create Cost Center'}</span>
          </div>
          <div class="anke-ncb-panel-body">
            <div class="anke-ncb-form-grid">
              <div class="anke-ncb-field anke-ncb-field--full">
                <label class="anke-ncb-label" for="ncb-cc-name">Cost Center Name (e.g., Ahmedabad Branch, Truck GJ-01)</label>
                <input id="ncb-cc-name" type="text" class="anke-input" data-ncb-cc-field="name" data-anke-row="1" value="${escapeAnkeHtml(centerDraft.name)}" placeholder="e.g., Ahmedabad Branch" />
              </div>

              <div class="anke-ncb-field">
                <label class="anke-ncb-label" for="ncb-cc-cat-display">Cost Category (Left-Overlay Picker)</label>
                <input id="ncb-cc-cat-display" type="text" readonly class="anke-input" data-ncb-open-drawer="COST_CATEGORY" data-anke-row="2" value="${escapeAnkeHtml(catName(centerDraft.categoryId))}" />
              </div>

              <div class="anke-ncb-field">
                <label class="anke-ncb-label" for="ncb-cc-parent-display">Parent Cost Center</label>
                <input id="ncb-cc-parent-display" type="text" readonly class="anke-input" data-ncb-open-drawer="PARENT_COST_CENTER" data-anke-row="2" value="${escapeAnkeHtml(centerName(centerDraft.parentCenterId))}" />
              </div>

              <div class="anke-ncb-field">
                <label class="anke-ncb-label" for="ncb-cc-pct">Default Split % (Optional)</label>
                <input id="ncb-cc-pct" type="text" inputmode="decimal" data-anke-math="1" class="anke-input" data-ncb-cc-field="defaultPercent" data-anke-row="3" value="${centerDraft.defaultPercent !== undefined ? escapeAnkeHtml(centerDraft.defaultPercent) : ''}" placeholder="e.g., 50" />
              </div>
            </div>

            <div class="anke-ncb-actions">
              ${centerDraft.id ? `<button type="button" class="anke-btn" data-ncb-delete-cc="${escapeAnkeHtml(centerDraft.id)}">Delete Center</button>` : ''}
              <button type="button" class="anke-btn anke-btn-primary" data-ncb-save-cc="1">Save Cost Center [Ctrl+A]</button>
            </div>
          </div>
        </section>

        <section class="anke-ncb-panel">
          <div class="anke-ncb-panel-head">
            <span>${categoryDraft.id ? 'Alter Cost Category' : 'Create Cost Category'}</span>
          </div>
          <div class="anke-ncb-panel-body">
            <div class="anke-ncb-form-grid">
              <div class="anke-ncb-field anke-ncb-field--full">
                <label class="anke-ncb-label" for="ncb-cat-name">Category Name (e.g., Branches, Vehicles, Contract Sites)</label>
                <input id="ncb-cat-name" type="text" class="anke-input" data-ncb-cat-field="name" data-anke-row="4" value="${escapeAnkeHtml(categoryDraft.name)}" placeholder="e.g., Branches" />
              </div>
              <div class="anke-ncb-field">
                <label class="anke-ncb-label" for="ncb-cat-rev">Allocate Revenue Items</label>
                <select id="ncb-cat-rev" class="anke-select" data-ncb-cat-field="allocateRevenueItems" data-anke-row="5">
                  <option value="true"${categoryDraft.allocateRevenueItems ? ' selected' : ''}>Yes</option>
                  <option value="false"${!categoryDraft.allocateRevenueItems ? ' selected' : ''}>No</option>
                </select>
              </div>
              <div class="anke-ncb-field">
                <label class="anke-ncb-label" for="ncb-cat-nonrev">Allocate Non-Revenue Items</label>
                <select id="ncb-cat-nonrev" class="anke-select" data-ncb-cat-field="allocateNonRevenueItems" data-anke-row="5">
                  <option value="true"${categoryDraft.allocateNonRevenueItems ? ' selected' : ''}>Yes</option>
                  <option value="false"${!categoryDraft.allocateNonRevenueItems ? ' selected' : ''}>No</option>
                </select>
              </div>
            </div>
            <div class="anke-ncb-actions">
              ${categoryDraft.id && categoryDraft.id !== PRIMARY_COST_CATEGORY_ID ? `<button type="button" class="anke-btn" data-ncb-delete-cat="${escapeAnkeHtml(categoryDraft.id)}">Delete Category</button>` : ''}
              <button type="button" class="anke-btn" data-ncb-save-cat="1">Save Category</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function renderBudgetsTabHtml(
  budgets: readonly AnkeBudgetRecord[],
  evaluationsById: ReadonlyMap<string, AnkeBudgetVarianceEvaluation>,
  draft: SaveBudgetInput
): string {
  const periodOpts = ANKE_BUDGET_PERIOD_TYPES.map(
    (p) =>
      `<option value="${p.code}"${draft.periodType === p.code ? ' selected' : ''}>${escapeAnkeHtml(p.label)}</option>`
  ).join('');

  const rowsHtml =
    budgets.length > 0
      ? budgets
          .map((b) => {
            const evalRow = evaluationsById.get(b.id);
            const actual = evalRow?.actualBefore ?? 0;
            const variance = evalRow?.varianceAmount ?? b.limitAmount;
            const statusClass = evalRow?.isExceeded
              ? 'anke-ncb-status-over'
              : evalRow?.isApproachingThreshold
              ? 'anke-ncb-status-warn'
              : 'anke-ncb-status-ok';
            const statusText = evalRow?.isExceeded
              ? `Overspent ₹${formatInrAmount(evalRow.overspendAmount)}`
              : `Remaining ₹${formatInrAmount(Math.max(0, variance))}`;

            return `
              <tr class="${b.id === draft.id ? 'is-selected' : ''}" data-ncb-budget-id="${escapeAnkeHtml(b.id)}" tabindex="0">
                <td>
                  <strong>${escapeAnkeHtml(b.name)}</strong>
                  <div class="anke-ncb-meta-inline">${b.targetType === 'GROUP' ? 'Group' : 'Ledger'}: ${escapeAnkeHtml(b.targetName)} · ${escapeAnkeHtml(b.periodType)}</div>
                </td>
                <td class="is-num">₹${formatInrAmount(b.limitAmount)}</td>
                <td class="is-num">₹${formatInrAmount(actual)}</td>
                <td class="is-num"><span class="${statusClass}">${escapeAnkeHtml(statusText)}</span></td>
              </tr>
            `;
          })
          .join('')
      : `<tr><td colspan="4"><div class="anke-ncb-empty">No budgets configured yet. Press Alt+C or use the form on the right to set Monthly, Quarterly, or Annual spend limits (Rule 49).</div></td></tr>`;

  return `
    <div class="anke-ncb-split">
      <section class="anke-ncb-panel">
        <div class="anke-ncb-panel-head">
          <span>Active Budgets vs Actuals (${budgets.length})</span>
          <button type="button" class="anke-btn anke-btn-sm" data-ncb-new-budget="1">+ New Budget [Alt+C]</button>
        </div>
        <div class="anke-ncb-table-wrap">
          <table class="anke-ncb-table">
            <thead>
              <tr>
                <th>Budget &amp; Target</th>
                <th class="is-num">Budget (₹)</th>
                <th class="is-num">Actual (₹)</th>
                <th class="is-num">Variance Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>

      <section class="anke-ncb-panel">
        <div class="anke-ncb-panel-head">
          <span>${draft.id ? 'Alter Budget & Overspend Guard' : 'Create Budget & Overspend Guard'}</span>
        </div>
        <div class="anke-ncb-panel-body">
          <div class="anke-ncb-form-grid">
            <div class="anke-ncb-field anke-ncb-field--full">
              <label class="anke-ncb-label" for="ncb-bdg-name">Budget Name</label>
              <input id="ncb-bdg-name" type="text" class="anke-input" data-ncb-bdg-field="name" data-anke-row="1" value="${escapeAnkeHtml(draft.name)}" placeholder="e.g., Monthly Travel & Fuel Cap" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-bdg-type">Budget Scope</label>
              <select id="ncb-bdg-type" class="anke-select" data-ncb-bdg-field="targetType" data-anke-row="2">
                <option value="LEDGER"${draft.targetType === 'LEDGER' ? ' selected' : ''}>Ledger-Wise</option>
                <option value="GROUP"${draft.targetType === 'GROUP' ? ' selected' : ''}>Group-Wise (incl. Sub-Groups)</option>
              </select>
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-bdg-period">Period Cadence</label>
              <select id="ncb-bdg-period" class="anke-select" data-ncb-bdg-field="periodType" data-anke-row="2">
                ${periodOpts}
              </select>
            </div>

            <div class="anke-ncb-field anke-ncb-field--full">
              <label class="anke-ncb-label" for="ncb-bdg-target">Target ${draft.targetType === 'GROUP' ? 'Account Group' : 'Ledger'} (Left-Overlay Picker)</label>
              <input id="ncb-bdg-target" type="text" readonly class="anke-input" data-ncb-open-drawer="BUDGET_TARGET" data-anke-row="3" value="${escapeAnkeHtml(draft.targetName || '')}" placeholder="Click or press Enter to choose from Left-Overlay Drawer..." />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-bdg-limit">Budget Limit Amount (₹)</label>
              <input id="ncb-bdg-limit" type="text" inputmode="decimal" data-anke-math="1" class="anke-input" data-ncb-bdg-field="limitAmount" data-anke-row="4" value="${draft.limitAmount > 0 ? escapeAnkeHtml(draft.limitAmount) : ''}" placeholder="e.g., 50000" />
            </div>

            <div class="anke-ncb-field">
              <label class="anke-ncb-label" for="ncb-bdg-fy">Financial Year</label>
              <input id="ncb-bdg-fy" type="text" class="anke-input" data-ncb-bdg-field="fyKey" data-anke-row="4" value="${escapeAnkeHtml((draft.fyKey || resolveIndianFyFromIsoDate().fyKey).replace('_', '-'))}" placeholder="2026-27" />
            </div>
          </div>

          <div class="anke-ncb-actions">
            ${draft.id ? `<button type="button" class="anke-btn" data-ncb-delete-budget="${escapeAnkeHtml(draft.id)}">Delete Budget</button>` : ''}
            <button type="button" class="anke-btn anke-btn-primary" data-ncb-save-budget="1">Save Budget [Ctrl+A]</button>
          </div>
        </div>
      </section>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory management screen for Voucher Numbering,
 * Cost Categories & Cost Centers, and Budgets & Variance Guard inside `container`
 * with Left-Overlay Selection Drawers (Rule 100) and Universal Keyboard navigation (Rule 3).
 */
export function openNumberingCostCentersAndBudgetsScreen(
  container: HTMLElement,
  options: OpenNumberingCostCentersBudgetsOptions = {}
): AnkeNcbScreenHandle {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  const previewDate = todayIsoDate();

  let activeTab: AnkeNcbActiveTab = options.initialTab ?? 'NUMBERING';
  let selectedVoucherType: AnkeVoucherTypeCode = 'F8_SALES';

  let seriesList: AnkeVoucherNumberingSeries[] = createDefaultVoucherNumberingSeriesList();
  let seriesDraft: SaveVoucherNumberingSeriesInput = {
    ...seriesList.find((s) => s.voucherType === selectedVoucherType)!,
  };

  let costCentersEnabled = isCostCentersFeatureActive(companyId);
  let categories: AnkeCostCategory[] = [createPrimaryCostCategory()];
  let costCenters: AnkeCostCenter[] = [];
  let categoryDraft = {
    id: undefined as string | undefined,
    name: '',
    allocateRevenueItems: true,
    allocateNonRevenueItems: false,
  };
  let centerDraft = {
    id: undefined as string | undefined,
    name: '',
    categoryId: PRIMARY_COST_CATEGORY_ID,
    parentCenterId: null as string | null,
    defaultPercent: undefined as number | undefined,
  };

  let budgets: AnkeBudgetRecord[] = [];
  let budgetEvals = new Map<string, AnkeBudgetVarianceEvaluation>();
  let groups: AnkeAccountGroup[] = [];
  let ledgers: AnkeLedgerRecord[] = [];
  let budgetDraft: SaveBudgetInput = {
    name: '',
    targetType: 'LEDGER',
    targetId: '',
    targetName: '',
    periodType: 'MONTHLY',
    fyKey: resolveIndianFyFromIsoDate().fyKey,
    limitAmount: 0,
    includeSubGroups: true,
  };

  // Left-Overlay Drawer State (Rule 100)
  type DrawerMode =
    | 'NONE'
    | 'VOUCHER_TYPE'
    | 'COST_CATEGORY'
    | 'PARENT_COST_CENTER'
    | 'BUDGET_TARGET';
  interface DrawerOptionItem {
    id: string;
    label: string;
    meta: string;
  }
  let drawerMode: DrawerMode = 'NONE';
  let drawerItems: DrawerOptionItem[] = [];
  let drawerHighlight = 0;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Masters & Controls',
    screenTitle: 'Numbering, Cost Centers & Budgets',
    topbarMetaHtml: `<span class="anke-ncb-meta-inline" style="color:var(--text-on-dark-muted)">${escapeAnkeHtml(companyName)} (${escapeAnkeHtml(companyId)})</span>`,
    sidebarSections: [
      {
        title: 'Domain 3 Controls',
        items: [
          {
            id: 'tab-numbering',
            label: 'Voucher Numbering',
            shortcut: '1',
            active: activeTab === 'NUMBERING',
            onClick: () => {
              void switchTab('NUMBERING');
            },
          },
          {
            id: 'tab-cost-centers',
            label: 'Cost Centers',
            shortcut: '2',
            active: activeTab === 'COST_CENTERS',
            onClick: () => {
              void switchTab('COST_CENTERS');
            },
          },
          {
            id: 'tab-budgets',
            label: 'Budgets & Variance',
            shortcut: '3',
            active: activeTab === 'BUDGETS',
            onClick: () => {
              void switchTab('BUDGETS');
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'ncb-save',
        label: 'Accept & Save',
        shortcut: 'Ctrl+A',
        onClick: () => {
          void saveActiveForm();
        },
      },
      {
        id: 'ncb-new',
        label: 'New Record',
        shortcut: 'Alt+C',
        onClick: () => {
          resetActiveDraft();
        },
      },
      {
        id: 'ncb-esc',
        label: 'Back',
        shortcut: 'Esc',
        onClick: () => {
          handleEscape();
        },
      },
    ],
    footerLeftHtml: `<span class="anke-ncb-meta-inline">↑/↓ Navigate · Enter Advance · Ctrl+A Save · Alt+C New · Esc Back</span>`,
    footerActions: [
      {
        id: 'ncb-foot-save',
        label: 'Save Active Form',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => {
          void saveActiveForm();
        },
      },
    ],
  });

  const closeDrawer = (): void => {
    drawerMode = 'NONE';
    drawerItems = [];
    drawerHighlight = 0;
    shell.setLeftDrawerOpen(false);
  };

  const renderDrawerList = (): void => {
    const html =
      drawerItems.length > 0
        ? drawerItems
            .map(
              (item, idx) => `
          <button type="button" class="anke-fuzzy-item${idx === drawerHighlight ? ' is-highlighted' : ''}" data-ncb-drawer-idx="${idx}">
            <span class="anke-fuzzy-item-name">${escapeAnkeHtml(item.label)}</span>
            <span class="anke-fuzzy-item-meta">${escapeAnkeHtml(item.meta)}</span>
          </button>
        `
            )
            .join('')
        : `<div class="anke-left-drawer-empty">No options available.</div>`;
    shell.updateLeftDrawer({ open: true, optionsHtml: html });
  };

  const openLeftDrawer = (mode: DrawerMode): void => {
    drawerMode = mode;
    drawerHighlight = 0;

    if (mode === 'VOUCHER_TYPE') {
      drawerItems = ANKE_VOUCHER_TYPES.map((vt) => ({
        id: vt.code,
        label: vt.label,
        meta: `${seriesList.filter((s) => s.voucherType === vt.code).length} series`,
      }));
      shell.updateLeftDrawer({
        open: true,
        title: 'Select Voucher Type',
        subtitle: 'Rule 28 — Automatic & Custom Sub-Series',
      });
    } else if (mode === 'COST_CATEGORY') {
      drawerItems = categories.map((c) => ({
        id: c.id,
        label: c.name,
        meta: c.isPrimary ? 'Primary' : 'Custom',
      }));
      shell.updateLeftDrawer({
        open: true,
        title: 'Select Cost Category',
        subtitle: 'Rule 48 — Branches, Vehicles, Contract Sites',
      });
    } else if (mode === 'PARENT_COST_CENTER') {
      drawerItems = [
        { id: '', label: 'Primary (Top-Level)', meta: 'Root Cost Center' },
        ...costCenters
          .filter((cc) => cc.categoryId === centerDraft.categoryId && cc.id !== centerDraft.id)
          .map((cc) => ({
            id: cc.id,
            label: cc.name,
            meta: 'Parent Center',
          })),
      ];
      shell.updateLeftDrawer({
        open: true,
        title: 'Select Parent Cost Center',
        subtitle: 'Same Cost Category hierarchy',
      });
    } else if (mode === 'BUDGET_TARGET') {
      drawerItems =
        budgetDraft.targetType === 'GROUP'
          ? groups.map((g) => ({
              id: g.id,
              label: g.name,
              meta: g.nature,
            }))
          : ledgers.map((l) => ({
              id: l.id,
              label: l.name,
              meta: String(l.group ?? l.parent ?? 'Ledger'),
            }));
      shell.updateLeftDrawer({
        open: true,
        title:
          budgetDraft.targetType === 'GROUP' ? 'Select Account Group' : 'Select Target Ledger',
        subtitle: 'Rule 49 — Budgets vs Actuals',
      });
    }

    renderDrawerList();
  };

  const applyDrawerPick = (idx: number): void => {
    const picked = drawerItems[idx];
    if (!picked) return;

    if (drawerMode === 'VOUCHER_TYPE') {
      selectedVoucherType = picked.id as AnkeVoucherTypeCode;
      const def =
        seriesList.find((s) => s.voucherType === selectedVoucherType && s.isDefault) ??
        seriesList.find((s) => s.voucherType === selectedVoucherType);
      if (def) seriesDraft = { ...def };
    } else if (drawerMode === 'COST_CATEGORY') {
      centerDraft.categoryId = picked.id;
      centerDraft.parentCenterId = null;
    } else if (drawerMode === 'PARENT_COST_CENTER') {
      centerDraft.parentCenterId = picked.id || null;
    } else if (drawerMode === 'BUDGET_TARGET') {
      budgetDraft.targetId = picked.id;
      budgetDraft.targetName = picked.label;
      if (!budgetDraft.name.trim()) {
        budgetDraft.name = `${picked.label} (${budgetDraft.periodType})`;
      }
    }

    closeDrawer();
    renderWorkspace();
  };

  const renderWorkspace = (): void => {
    if (!shell.mainEl) return;

    shell.sidebarEl?.querySelectorAll<HTMLElement>('[data-anke-sidebar-id]').forEach((btn) => {
      const id = btn.getAttribute('data-anke-sidebar-id');
      const isAct =
        (id === 'tab-numbering' && activeTab === 'NUMBERING') ||
        (id === 'tab-cost-centers' && activeTab === 'COST_CENTERS') ||
        (id === 'tab-budgets' && activeTab === 'BUDGETS');
      btn.classList.toggle('is-active', isAct);
    });

    let bodyHtml = '';
    if (activeTab === 'NUMBERING') {
      bodyHtml = renderNumberingTabHtml(seriesList, seriesDraft, selectedVoucherType, previewDate);
    } else if (activeTab === 'COST_CENTERS') {
      bodyHtml = renderCostCentersTabHtml(
        costCentersEnabled,
        categories,
        costCenters,
        categoryDraft,
        centerDraft
      );
    } else {
      bodyHtml = renderBudgetsTabHtml(budgets, budgetEvals, budgetDraft);
    }

    shell.mainEl.innerHTML = `
      <div class="anke-ncb-wrap" data-anke-ncb-screen="1">
        <div class="anke-ncb-header">
          <div>
            <h2 class="anke-ncb-title">Voucher Numbering, Cost Centers &amp; Budgets</h2>
            <div class="anke-ncb-subtitle">
              Company: <strong>${escapeAnkeHtml(companyName)}</strong> · Stored encrypted in
              <code>company.anke</code> &amp; <code>masters.anke</code>
            </div>
          </div>
          <div class="anke-ncb-tabs" role="tablist">
            <button type="button" role="tab" class="anke-ncb-tab${activeTab === 'NUMBERING' ? ' is-active' : ''}" data-ncb-tab="NUMBERING">1. Voucher Numbering</button>
            <button type="button" role="tab" class="anke-ncb-tab${activeTab === 'COST_CENTERS' ? ' is-active' : ''}" data-ncb-tab="COST_CENTERS">2. Cost Centers</button>
            <button type="button" role="tab" class="anke-ncb-tab${activeTab === 'BUDGETS' ? ' is-active' : ''}" data-ncb-tab="BUDGETS">3. Budgets &amp; Variance</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;
  };

  const resetActiveDraft = (): void => {
    if (activeTab === 'NUMBERING') {
      const desc = VOUCHER_TYPE_MAP.get(selectedVoucherType);
      seriesDraft = {
        voucherType: selectedVoucherType,
        name: '',
        method: 'AUTOMATIC',
        startingNumber: 1,
        zeroPaddingWidth: 3,
        prefix: desc?.defaultPrefix ?? '',
        suffix: '',
        restartFrequency: 'YEARLY',
        deletionBehavior: 'RETAIN_ORIGINAL',
        isDefault: false,
      };
    } else if (activeTab === 'COST_CENTERS') {
      centerDraft = {
        id: undefined,
        name: '',
        categoryId: categories[0]?.id ?? PRIMARY_COST_CATEGORY_ID,
        parentCenterId: null,
        defaultPercent: undefined,
      };
    } else {
      budgetDraft = {
        name: '',
        targetType: budgetDraft.targetType,
        targetId: '',
        targetName: '',
        periodType: 'MONTHLY',
        fyKey: resolveIndianFyFromIsoDate().fyKey,
        limitAmount: 0,
        includeSubGroups: true,
      };
    }
    renderWorkspace();
    keyboard.focusFirst();
  };

  const saveActiveForm = async (): Promise<void> => {
    if (activeTab === 'NUMBERING') {
      const res = await saveVoucherNumberingSeries(companyId, seriesDraft, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      });
      if (!res.success) {
        showToast(res.error || 'Could not save numbering series.', 'error', 2000);
        return;
      }
      showToast(`Saved numbering series "${res.series?.name}".`, 'success', 2000);
      await refresh();
      if (res.series) seriesDraft = { ...res.series };
      renderWorkspace();
      return;
    }

    if (activeTab === 'COST_CENTERS') {
      if (!costCentersEnabled) {
        showToast('Enable Cost Centers in F11: Company Features first.', 'warning', 2000);
        return;
      }
      const res = await saveCostCenter(companyId, centerDraft, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      });
      if (!res.success) {
        showToast(res.error || 'Could not save Cost Center.', 'error', 2000);
        return;
      }
      showToast(`Saved Cost Center "${res.costCenter?.name}".`, 'success', 2000);
      await refresh();
      resetActiveDraft();
      return;
    }

    const res = await saveBudget(companyId, budgetDraft, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
      userName: options.userName,
      role: options.role,
    });
    if (!res.success) {
      showToast(res.error || 'Could not save budget.', 'error', 2000);
      return;
    }
    showToast(`Saved Budget "${res.budget?.name}".`, 'success', 2000);
    await refresh();
    if (res.budget) {
      budgetDraft = {
        id: res.budget.id,
        name: res.budget.name,
        targetType: res.budget.targetType,
        targetId: res.budget.targetId,
        targetName: res.budget.targetName,
        periodType: res.budget.periodType,
        fyKey: res.budget.fyKey,
        limitAmount: res.budget.limitAmount,
        includeSubGroups: res.budget.includeSubGroups,
      };
    }
    renderWorkspace();
  };

  const refresh = async (): Promise<void> => {
    const f11 = await loadCompanyFeatureConfig(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    costCentersEnabled = f11.enableCostCenters;

    seriesList = await loadVoucherNumberingSeries(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (!seriesDraft.id || !seriesList.some((s) => s.id === seriesDraft.id)) {
      const def =
        seriesList.find((s) => s.voucherType === selectedVoucherType && s.isDefault) ??
        seriesList[0];
      if (def) seriesDraft = { ...def };
    }

    const ccData = await loadCostCategoriesAndCenters(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    categories = ccData.categories;
    costCenters = ccData.costCenters;

    const coaSeed = await initializeDefaultChartOfAccounts(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    groups = coaSeed.groups;
    const masters = await vault.loadVaultPartition<AnkeMastersFile>(companyId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    ledgers = Array.isArray(masters?.ledgers) ? (masters.ledgers as AnkeLedgerRecord[]) : [];

    budgets = await loadBudgets(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });

    budgetEvals = new Map();
    for (const b of budgets) {
      const res = await checkBudgetVariance(companyId, b.targetId, previewDate, 0, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        silentToast: true,
      });
      const match = res.evaluations.find((ev) => ev.budgetId === b.id);
      if (match) budgetEvals.set(b.id, match);
    }

    renderWorkspace();
  };

  const switchTab = async (tab: AnkeNcbActiveTab): Promise<void> => {
    activeTab = tab;
    closeDrawer();
    renderWorkspace();
    keyboard.focusFirst();
  };

  const handleEscape = (): void => {
    if (drawerMode !== 'NONE') {
      closeDrawer();
      return;
    }
    options.onClose?.();
  };

  const keyboard = attachUniversalAnkeKeyboard(shell.rootEl ?? container, {
    screenName: 'Numbering, Cost Centers & Budgets',
    companyId,
    isLeftDrawerOpen: () => drawerMode !== 'NONE',
    moveDrawerHighlight: (delta) => {
      if (drawerMode === 'NONE' || drawerItems.length === 0) return false;
      drawerHighlight = (drawerHighlight + delta + drawerItems.length) % drawerItems.length;
      renderDrawerList();
      return true;
    },
    selectDrawerHighlight: () => {
      if (drawerMode === 'NONE' || drawerItems.length === 0) return false;
      applyDrawerPick(drawerHighlight);
      return true;
    },
    onSave: () => {
      void saveActiveForm();
    },
    onCreateMaster: () => {
      resetActiveDraft();
    },
    onEscape: () => {
      handleEscape();
    },
  });

  const onMainClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const tabBtn = target.closest<HTMLElement>('[data-ncb-tab]');
    if (tabBtn) {
      const tab = tabBtn.getAttribute('data-ncb-tab') as AnkeNcbActiveTab;
      if (tab) void switchTab(tab);
      return;
    }

    const drawerBtn = target.closest<HTMLElement>('[data-ncb-open-drawer]');
    if (drawerBtn) {
      openLeftDrawer(drawerBtn.getAttribute('data-ncb-open-drawer') as DrawerMode);
      return;
    }

    if (target.closest('[data-ncb-open-f11="1"]')) {
      options.onOpenF11Features?.();
      return;
    }

    if (target.closest('[data-ncb-new-series="1"]') || target.closest('[data-ncb-new-cc="1"]') || target.closest('[data-ncb-new-budget="1"]')) {
      resetActiveDraft();
      return;
    }

    if (target.closest('[data-ncb-new-cat="1"]')) {
      categoryDraft = { id: undefined, name: '', allocateRevenueItems: true, allocateNonRevenueItems: false };
      renderWorkspace();
      return;
    }

    if (target.closest('[data-ncb-save-series="1"]') || target.closest('[data-ncb-save-cc="1"]') || target.closest('[data-ncb-save-budget="1"]')) {
      void saveActiveForm();
      return;
    }

    if (target.closest('[data-ncb-save-cat="1"]')) {
      void saveCostCategory(companyId, categoryDraft, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      }).then(async (res) => {
        if (!res.success) {
          showToast(res.error || 'Could not save Cost Category.', 'error', 2000);
          return;
        }
        showToast(`Saved Cost Category "${res.category?.name}".`, 'success', 2000);
        categoryDraft = { id: undefined, name: '', allocateRevenueItems: true, allocateNonRevenueItems: false };
        await refresh();
      });
      return;
    }

    if (target.closest('[data-ncb-test-split="1"]')) {
      openCostCenterAllocationModal(
        10000,
        [],
        (allocs) => {
          showToast(`Verified split across ${allocs.length} center(s).`, 'success', 2000);
        },
        {
          companyId,
          categories,
          costCenters,
          ledgerName: 'Sample Allocation Preview',
          enforceFeatureFlag: true,
        }
      );
      return;
    }

    const delSerBtn = target.closest<HTMLElement>('[data-ncb-delete-series]');
    if (delSerBtn) {
      const id = delSerBtn.getAttribute('data-ncb-delete-series') || '';
      void deleteVoucherNumberingSeries(companyId, id, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      }).then(async (res) => {
        if (!res.success) {
          showToast(res.error || 'Cannot delete series.', 'error', 2000);
          return;
        }
        showToast('Custom numbering series deleted.', 'success', 2000);
        seriesDraft.id = undefined;
        await refresh();
      });
      return;
    }

    const delCcBtn = target.closest<HTMLElement>('[data-ncb-delete-cc]');
    if (delCcBtn) {
      const id = delCcBtn.getAttribute('data-ncb-delete-cc') || '';
      void deleteCostCenter(companyId, id, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      }).then(async (res) => {
        if (!res.success) {
          showToast(res.error || 'Cannot delete Cost Center.', 'error', 2000);
          return;
        }
        showToast('Cost Center deleted.', 'success', 2000);
        resetActiveDraft();
        await refresh();
      });
      return;
    }

    const delCatBtn = target.closest<HTMLElement>('[data-ncb-delete-cat]');
    if (delCatBtn) {
      const id = delCatBtn.getAttribute('data-ncb-delete-cat') || '';
      void deleteCostCategory(companyId, id, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      }).then(async (res) => {
        if (!res.success) {
          showToast(res.error || 'Cannot delete Cost Category.', 'error', 2000);
          return;
        }
        showToast('Cost Category deleted.', 'success', 2000);
        categoryDraft = { id: undefined, name: '', allocateRevenueItems: true, allocateNonRevenueItems: false };
        await refresh();
      });
      return;
    }

    const delBdgBtn = target.closest<HTMLElement>('[data-ncb-delete-budget]');
    if (delBdgBtn) {
      const id = delBdgBtn.getAttribute('data-ncb-delete-budget') || '';
      void deleteBudget(companyId, id, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
      }).then(async (res) => {
        if (!res.success) {
          showToast(res.error || 'Cannot delete budget.', 'error', 2000);
          return;
        }
        showToast('Budget deleted.', 'success', 2000);
        resetActiveDraft();
        await refresh();
      });
      return;
    }

    const serRow = target.closest<HTMLElement>('[data-ncb-series-id]');
    if (serRow) {
      const id = serRow.getAttribute('data-ncb-series-id');
      const found = seriesList.find((s) => s.id === id);
      if (found) {
        seriesDraft = { ...found };
        renderWorkspace();
      }
      return;
    }

    const catRow = target.closest<HTMLElement>('[data-ncb-cat-id]');
    if (catRow) {
      const id = catRow.getAttribute('data-ncb-cat-id');
      const found = categories.find((c) => c.id === id);
      if (found) {
        categoryDraft = {
          id: found.id,
          name: found.name,
          allocateRevenueItems: found.allocateRevenueItems,
          allocateNonRevenueItems: found.allocateNonRevenueItems,
        };
        renderWorkspace();
      }
      return;
    }

    const ccRow = target.closest<HTMLElement>('[data-ncb-cc-id]');
    if (ccRow) {
      const id = ccRow.getAttribute('data-ncb-cc-id');
      const found = costCenters.find((c) => c.id === id);
      if (found) {
        centerDraft = {
          id: found.id,
          name: found.name,
          categoryId: found.categoryId,
          parentCenterId: found.parentCenterId,
          defaultPercent: found.defaultPercent,
        };
        renderWorkspace();
      }
      return;
    }

    const bdgRow = target.closest<HTMLElement>('[data-ncb-budget-id]');
    if (bdgRow) {
      const id = bdgRow.getAttribute('data-ncb-budget-id');
      const found = budgets.find((b) => b.id === id);
      if (found) {
        budgetDraft = {
          id: found.id,
          name: found.name,
          targetType: found.targetType,
          targetId: found.targetId,
          targetName: found.targetName,
          periodType: found.periodType,
          fyKey: found.fyKey,
          limitAmount: found.limitAmount,
          includeSubGroups: found.includeSubGroups,
        };
        renderWorkspace();
      }
    }
  };

  const onMainInput = (e: Event): void => {
    const target = e.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target) return;

    const serField = target.getAttribute('data-ncb-ser-field');
    if (serField) {
      if (serField === 'name') seriesDraft.name = target.value;
      else if (serField === 'method') seriesDraft.method = target.value as AnkeNumberingMethodCode;
      else if (serField === 'restartFrequency')
        seriesDraft.restartFrequency = target.value as AnkeRestartFrequencyCode;
      else if (serField === 'prefix') seriesDraft.prefix = target.value;
      else if (serField === 'suffix') seriesDraft.suffix = target.value;
      else if (serField === 'startingNumber') seriesDraft.startingNumber = Number(target.value) || 1;
      else if (serField === 'zeroPaddingWidth')
        seriesDraft.zeroPaddingWidth = Math.max(0, Math.min(10, Number(target.value) || 0));
      else if (serField === 'deletionBehavior')
        seriesDraft.deletionBehavior = target.value as AnkeDeletionBehaviorCode;

      const previewEl = shell.mainEl?.querySelector<HTMLElement>('[data-ncb-num-preview="1"]');
      if (previewEl) {
        previewEl.textContent =
          seriesDraft.method === 'NONE'
            ? '(Numbering Disabled)'
            : seriesDraft.method === 'MANUAL'
            ? '(Manual Entry)'
            : formatVoucherNumberPreview(
                {
                  method: seriesDraft.method ?? 'AUTOMATIC',
                  prefix: seriesDraft.prefix ?? '',
                  suffix: seriesDraft.suffix ?? '',
                  startingNumber: seriesDraft.startingNumber ?? 1,
                  zeroPaddingWidth: seriesDraft.zeroPaddingWidth ?? 3,
                },
                seriesDraft.startingNumber ?? 1,
                previewDate
              );
      }
      return;
    }

    const ccField = target.getAttribute('data-ncb-cc-field');
    if (ccField) {
      if (ccField === 'name') centerDraft.name = target.value;
      else if (ccField === 'defaultPercent') {
        const val = target.value.trim();
        centerDraft.defaultPercent = val ? Number(val) : undefined;
      }
      return;
    }

    const catField = target.getAttribute('data-ncb-cat-field');
    if (catField) {
      if (catField === 'name') categoryDraft.name = target.value;
      else if (catField === 'allocateRevenueItems')
        categoryDraft.allocateRevenueItems = target.value === 'true';
      else if (catField === 'allocateNonRevenueItems')
        categoryDraft.allocateNonRevenueItems = target.value === 'true';
      return;
    }

    const bdgField = target.getAttribute('data-ncb-bdg-field');
    if (bdgField) {
      if (bdgField === 'name') budgetDraft.name = target.value;
      else if (bdgField === 'targetType') {
        budgetDraft.targetType = target.value === 'GROUP' ? 'GROUP' : 'LEDGER';
        budgetDraft.targetId = '';
        budgetDraft.targetName = '';
        renderWorkspace();
      } else if (bdgField === 'periodType') {
        budgetDraft.periodType = target.value as AnkeBudgetPeriodType;
      } else if (bdgField === 'limitAmount') {
        const evaluated = evaluateMathInput(target.value);
        budgetDraft.limitAmount = evaluated !== null ? evaluated : Number(target.value) || 0;
      } else if (bdgField === 'fyKey') {
        budgetDraft.fyKey = target.value;
      }
    }
  };

  const onDrawerClick = (e: MouseEvent): void => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-ncb-drawer-idx]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-ncb-drawer-idx'));
    applyDrawerPick(idx);
  };

  shell.mainEl?.addEventListener('click', onMainClick);
  shell.mainEl?.addEventListener('input', onMainInput);
  shell.mainEl?.addEventListener('change', onMainInput);
  shell.leftDrawerBodyEl?.addEventListener('click', onDrawerClick);

  renderWorkspace();
  void refresh().then(() => {
    keyboard.focusFirst();
  });

  const destroy = (): void => {
    shell.mainEl?.removeEventListener('click', onMainClick);
    shell.mainEl?.removeEventListener('input', onMainInput);
    shell.mainEl?.removeEventListener('change', onMainInput);
    shell.leftDrawerBodyEl?.removeEventListener('click', onDrawerClick);
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    getActiveTab: () => activeTab,
    switchTab,
    refresh,
    destroy,
  };
}
