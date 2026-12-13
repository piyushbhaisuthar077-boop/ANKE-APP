/**
 * ANKE CLOUD OS — USER ROLE PERMISSIONS & GST/ITR FILING LOCK DATE PROTECTION
 * Enforces Rules 1, 2, 3, 5, 11, 16, 17, 23, 26, 32, 65, 66, 67, 88, 91, 92, and 100.
 *
 * Capabilities:
 * 1. Role-Based Access Control Engine (`Owner`, `SeniorOperator`, `JuniorTrainee`):
 *    - 7 granular permissions persisted per company inside AES-256 encrypted `company.anke`.
 *    - `checkRolePermission(companyId, action)` blocks unauthorized operations and surfaces
 *      a clear 2-second non-blocking Toast alert (`showToast`) without losing state.
 * 2. GST / ITR Filing Lock Date & Staff Back-Date Guard (`validateVoucherDateLock`):
 *    - Stores `booksLockDate` (`YYYY-MM-DD`) and `staffBackdateLimitDays` (`number | null`)
 *      in `company.anke` (kept in sync with `company.lockDate`).
 *    - Blocks create/alter/delete on or before `booksLockDate` (all roles) and beyond
 *      `staffBackdateLimitDays` (non-Owner roles), requiring explicit Owner PIN override
 *      verified against the company's salted SHA-256 passcode hash and logged to `edit_log.anke`.
 * 3. Full-Width Security & Lock Configuration Screen (`openSecurityRolesAndLockScreen`):
 *    - 60-30-10 Matte Corporate Ivory workspace wired to `attachUniversalAnkeKeyboard`
 *      (`↑`/`↓`/`←`/`→` traversal, `Enter` toggle/advance, smart date shorthand on Lock Date,
 *      `Ctrl+A` Save, `Esc` Step Back) with deterministic first-control focus.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeEditLogEntry,
  AnkeEditLogFile,
  AnkeVaultEngine,
  DEFAULT_COMPANY_FEATURES,
  ankeVaultEngine,
  createDefaultVoucherNumbering,
  normalizeCompanyId,
} from '../core/anke-vault-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  getActiveCompanyContext,
  verifyCompanyPasscode,
} from './company-manager';

// ============================================================================
// Types, Roles & Canonical Permission Definitions (Rule 32)
// ============================================================================

export type AnkeUserRole = 'Owner' | 'SeniorOperator' | 'JuniorTrainee';

export const ANKE_USER_ROLES: readonly AnkeUserRole[] = [
  'Owner',
  'SeniorOperator',
  'JuniorTrainee',
];

export type AnkeRolePermissionKey =
  | 'canCreateVouchers'
  | 'canAlterVouchers'
  | 'canDeleteVouchers'
  | 'canAlterMasters'
  | 'canViewFinancialStatements'
  | 'canManageSecurityAndF11'
  | 'canExportOrRestoreVault';

export const ALL_ANKE_PERMISSION_KEYS: readonly AnkeRolePermissionKey[] = [
  'canCreateVouchers',
  'canAlterVouchers',
  'canDeleteVouchers',
  'canAlterMasters',
  'canViewFinancialStatements',
  'canManageSecurityAndF11',
  'canExportOrRestoreVault',
];

export type AnkeRolePermissions = Record<AnkeRolePermissionKey, boolean>;
export type AnkeRoleMatrix = Record<AnkeUserRole, AnkeRolePermissions>;

export interface AnkePermissionDescriptor {
  key: AnkeRolePermissionKey;
  label: string;
  description: string;
}

export const ANKE_PERMISSION_CATALOG: readonly AnkePermissionDescriptor[] = [
  {
    key: 'canCreateVouchers',
    label: 'Create Vouchers',
    description: 'Record new Sales, Purchase, Receipt, Payment, Contra, Journal, and Note entries.',
  },
  {
    key: 'canAlterVouchers',
    label: 'Alter Vouchers',
    description: 'Modify existing posted vouchers in Alteration mode (tracked in immutable Edit Log).',
  },
  {
    key: 'canDeleteVouchers',
    label: 'Delete Vouchers',
    description: 'Permanently delete unreferenced vouchers within open unlocked periods.',
  },
  {
    key: 'canAlterMasters',
    label: 'Create & Alter Masters',
    description: 'Create or edit Ledgers, Groups, Stock Items, Godowns, Units, and Cost Centers.',
  },
  {
    key: 'canViewFinancialStatements',
    label: 'View Financial Statements',
    description: 'Access Balance Sheet, Profit & Loss Account, Trial Balance, Ratio Analysis, and GST Returns.',
  },
  {
    key: 'canManageSecurityAndF11',
    label: 'Manage Security, Lock Date & F11 Features',
    description: 'Configure user roles, GST/ITR books lock dates, back-date limits, and F11 company features.',
  },
  {
    key: 'canExportOrRestoreVault',
    label: 'Export or Restore Encrypted .anke Vault',
    description: 'Download full encrypted vault snapshots, restore backups, or execute year-end rollover.',
  },
];

export const ANKE_ROLE_LABELS: Record<AnkeUserRole, string> = {
  Owner: 'Owner',
  SeniorOperator: 'Senior Operator',
  JuniorTrainee: 'Junior Trainee',
};

export const DEFAULT_ROLE_PERMISSIONS: Readonly<AnkeRoleMatrix> = Object.freeze({
  Owner: Object.freeze({
    canCreateVouchers: true,
    canAlterVouchers: true,
    canDeleteVouchers: true,
    canAlterMasters: true,
    canViewFinancialStatements: true,
    canManageSecurityAndF11: true,
    canExportOrRestoreVault: true,
  }),
  SeniorOperator: Object.freeze({
    canCreateVouchers: true,
    canAlterVouchers: true,
    canDeleteVouchers: false,
    canAlterMasters: true,
    canViewFinancialStatements: true,
    canManageSecurityAndF11: false,
    canExportOrRestoreVault: false,
  }),
  JuniorTrainee: Object.freeze({
    canCreateVouchers: true,
    canAlterVouchers: false,
    canDeleteVouchers: false,
    canAlterMasters: false,
    canViewFinancialStatements: false,
    canManageSecurityAndF11: false,
    canExportOrRestoreVault: false,
  }),
});

export interface AnkeCompanySecurityConfig {
  activeRole: AnkeUserRole;
  rolePermissions: AnkeRoleMatrix;
  /** Inclusive ISO date (`YYYY-MM-DD`) on or before which books are locked (e.g. filed GSTR-3B/ITR). */
  booksLockDate: string | null;
  /** Maximum days in the past non-Owner staff may post or edit vouchers (`null` = no extra limit). */
  staffBackdateLimitDays: number | null;
  /** Require explicit Owner PIN override to modify locked periods (always true by default). */
  requireOwnerPinForLockedPeriod: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AnkePermissionCheckOptions {
  /** Override active role for this check (defaults to company's active session role). */
  role?: AnkeUserRole;
  /** Suppress the 2-second non-blocking Toast alert (defaults to `false`). */
  silent?: boolean;
  /** Optional explicit config snapshot to evaluate synchronously without touching cache. */
  securityConfig?: AnkeCompanySecurityConfig;
}

export interface AnkePermissionCheckResult {
  allowed: boolean;
  companyId: string;
  role: AnkeUserRole;
  action: AnkeRolePermissionKey;
  actionLabel: string;
  reason: string;
}

export type AnkeVoucherLockOperation = 'create' | 'alter' | 'delete';

export type AnkeVoucherLockReasonCode =
  | 'ALLOWED'
  | 'ALLOWED_WITH_OWNER_PIN'
  | 'INVALID_DATE'
  | 'BOOKS_LOCKED'
  | 'STAFF_BACKDATE_EXCEEDED';

export interface ValidateVoucherDateLockOptions {
  /** Voucher operation being attempted (`create`, `alter`, or `delete`). */
  operation?: AnkeVoucherLockOperation;
  /** Deterministic reference "today" ISO date (`YYYY-MM-DD`) for staff back-date window calculations. */
  referenceTodayIso?: string;
  /** Set `true` only after `verifyOwnerPinForLockedPeriod` succeeds for this transaction. */
  ownerPinOverrideVerified?: boolean;
  /** Display a 2-second non-blocking Toast when blocked (defaults to `true`). */
  showToastOnBlock?: boolean;
  /** Optional explicit config snapshot to evaluate directly. */
  securityConfig?: AnkeCompanySecurityConfig;
}

export interface AnkeVoucherDateLockResult {
  allowed: boolean;
  requiresOwnerPinOverride: boolean;
  overrideApplied: boolean;
  reasonCode: AnkeVoucherLockReasonCode;
  companyId: string;
  voucherIsoDate: string;
  activeRole: AnkeUserRole;
  booksLockDate: string | null;
  staffBackdateLimitDays: number | null;
  daysInPast: number | null;
  message: string;
}

export interface OwnerPinOverrideContext {
  voucherIsoDate: string;
  operation?: AnkeVoucherLockOperation;
  activeRole?: AnkeUserRole;
  voucherRef?: string;
  reason?: string;
}

export interface OwnerPinOverrideVerificationResult {
  authorized: boolean;
  message: string;
  auditLogId?: string;
}

export interface SecurityVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userId?: string;
}

export interface OpenSecurityRolesAndLockOptions extends SecurityVaultOptions {
  companyId?: string;
  companyName?: string;
  referenceTodayIso?: string;
  onSaved?: (config: AnkeCompanySecurityConfig) => void;
  onClose?: () => void;
}

export interface AnkeSecurityScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraftConfig: () => AnkeCompanySecurityConfig;
  save: () => Promise<AnkeCompanySecurityConfig | null>;
  destroy: () => void;
}

// ============================================================================
// Pure Normalization, Cloning & Date Helpers (Rules 23, 91, 92)
// ============================================================================

const PERMISSION_LABEL_MAP = new Map<AnkeRolePermissionKey, string>(
  ANKE_PERMISSION_CATALOG.map((item) => [item.key, item.label])
);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DMY_DATE_RE = /^(\d{2})-(\d{2})-(\d{4})$/;

/**
 * Validates and normalizes an ISO calendar date (`YYYY-MM-DD`) or `DD-MM-YYYY` string.
 * Rejects impossible calendar dates such as `2026-02-30`.
 */
export function normalizeIsoDateStrict(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let y = 0;
  let m = 0;
  let d = 0;

  if (ISO_DATE_RE.test(trimmed)) {
    const parts = trimmed.split('-').map(Number);
    [y, m, d] = parts;
  } else {
    const dmy = trimmed.match(DMY_DATE_RE);
    if (!dmy) return null;
    d = Number(dmy[1]);
    m = Number(dmy[2]);
    y = Number(dmy[3]);
  }

  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return null;

  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }

  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function formatIsoToDisplayDmy(isoDate: string | null | undefined): string {
  const clean = normalizeIsoDateStrict(isoDate);
  if (!clean) return 'Unlocked';
  const [y, m, d] = clean.split('-');
  return `${d}-${m}-${y}`;
}

export function getLocalTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeCalendarDaysAgo(voucherIso: string, referenceTodayIso: string): number {
  const [vy, vm, vd] = voucherIso.split('-').map(Number);
  const [ty, tm, td] = referenceTodayIso.split('-').map(Number);
  const voucherUtc = Date.UTC(vy, vm - 1, vd);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.floor((todayUtc - voucherUtc) / 86_400_000);
}

export function isValidAnkeUserRole(value: unknown): value is AnkeUserRole {
  return value === 'Owner' || value === 'SeniorOperator' || value === 'JuniorTrainee';
}

export function isValidAnkePermissionKey(value: unknown): value is AnkeRolePermissionKey {
  return typeof value === 'string' && PERMISSION_LABEL_MAP.has(value as AnkeRolePermissionKey);
}

export function cloneDefaultRoleMatrix(): AnkeRoleMatrix {
  return {
    Owner: { ...DEFAULT_ROLE_PERMISSIONS.Owner },
    SeniorOperator: { ...DEFAULT_ROLE_PERMISSIONS.SeniorOperator },
    JuniorTrainee: { ...DEFAULT_ROLE_PERMISSIONS.JuniorTrainee },
  };
}

export function createDefaultCompanySecurityConfig(): AnkeCompanySecurityConfig {
  return {
    activeRole: 'Owner',
    rolePermissions: cloneDefaultRoleMatrix(),
    booksLockDate: null,
    staffBackdateLimitDays: null,
    requireOwnerPinForLockedPeriod: true,
  };
}

export function normalizeStaffBackdateLimit(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(3650, Math.floor(num));
}

export function normalizeCompanySecurityConfig(
  raw: unknown,
  legacyLockDate?: string | null
): AnkeCompanySecurityConfig {
  const defaults = createDefaultCompanySecurityConfig();
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const activeRole: AnkeUserRole = isValidAnkeUserRole(src.activeRole)
    ? src.activeRole
    : defaults.activeRole;

  const rawMatrix =
    src.rolePermissions && typeof src.rolePermissions === 'object'
      ? (src.rolePermissions as Record<string, unknown>)
      : {};

  const rolePermissions = cloneDefaultRoleMatrix();
  for (const role of ANKE_USER_ROLES) {
    const rawRolePerms =
      rawMatrix[role] && typeof rawMatrix[role] === 'object'
        ? (rawMatrix[role] as Record<string, unknown>)
        : {};
    for (const permKey of ALL_ANKE_PERMISSION_KEYS) {
      if (typeof rawRolePerms[permKey] === 'boolean') {
        rolePermissions[role][permKey] = rawRolePerms[permKey] as boolean;
      }
    }
  }

  // Non-lockout invariant: Owner always retains security & F11 administration access.
  rolePermissions.Owner.canManageSecurityAndF11 = true;

  const hasExplicitBooksLockDate = Object.prototype.hasOwnProperty.call(src, 'booksLockDate');
  const booksLockDate = hasExplicitBooksLockDate
    ? normalizeIsoDateStrict(src.booksLockDate)
    : normalizeIsoDateStrict(legacyLockDate);

  const staffBackdateLimitDays = normalizeStaffBackdateLimit(src.staffBackdateLimitDays);

  const requireOwnerPinForLockedPeriod =
    typeof src.requireOwnerPinForLockedPeriod === 'boolean'
      ? src.requireOwnerPinForLockedPeriod
      : true;

  return {
    activeRole,
    rolePermissions,
    booksLockDate,
    staffBackdateLimitDays,
    requireOwnerPinForLockedPeriod,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : undefined,
  };
}

function cloneSecurityConfig(config: AnkeCompanySecurityConfig): AnkeCompanySecurityConfig {
  return {
    activeRole: config.activeRole,
    rolePermissions: {
      Owner: { ...config.rolePermissions.Owner },
      SeniorOperator: { ...config.rolePermissions.SeniorOperator },
      JuniorTrainee: { ...config.rolePermissions.JuniorTrainee },
    },
    booksLockDate: config.booksLockDate,
    staffBackdateLimitDays: config.staffBackdateLimitDays,
    requireOwnerPinForLockedPeriod: config.requireOwnerPinForLockedPeriod,
    updatedAt: config.updatedAt,
    updatedBy: config.updatedBy,
  };
}

/**
 * Parses Lock Date input using Anke Cloud OS Smart Date Shorthand (Rule 23):
 * accepts blank (unlocks books), `YYYY-MM-DD`, `DD-MM-YYYY`, `5`, `5-12`, `+`, or `-`.
 */
export function parseLockDateSmartInput(
  rawInput: string,
  options: { referenceDateIso?: string; currentLockDateIso?: string | null } = {}
): { ok: true; isoDate: string | null } | { ok: false; error: string } {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) {
    return { ok: true, isoDate: null };
  }

  const strictDirect = normalizeIsoDateStrict(trimmed);
  if (strictDirect) {
    return { ok: true, isoDate: strictDirect };
  }

  const refIso =
    (trimmed === '+' || trimmed === '-') && options.currentLockDateIso
      ? options.currentLockDateIso
      : options.referenceDateIso || getLocalTodayIso();

  const parsed = parseSmartDate(trimmed, refIso);

  if (parsed) {
    const validated = normalizeIsoDateStrict(parsed);
    if (validated) {
      return { ok: true, isoDate: validated };
    }
  }

  return {
    ok: false,
    error: 'Enter a valid Lock Date (DD-MM-YYYY, YYYY-MM-DD, or shorthand like 31-03, 15, +, -).',
  };
}

// ============================================================================
// O(1) Company Security Cache & Encrypted `company.anke` Persistence (Rules 67, 92)
// ============================================================================

const securityConfigCache = new Map<string, AnkeCompanySecurityConfig>();

export function clearSecurityConfigCache(companyId?: string): void {
  if (companyId) {
    securityConfigCache.delete(normalizeCompanyId(companyId));
    return;
  }
  securityConfigCache.clear();
}

export function getCompanySecurityConfig(companyId: string): AnkeCompanySecurityConfig {
  const safeId = normalizeCompanyId(companyId);
  const cached = securityConfigCache.get(safeId);
  if (cached) return cloneSecurityConfig(cached);
  return createDefaultCompanySecurityConfig();
}

export function getActiveCompanyRole(companyId: string): AnkeUserRole {
  return getCompanySecurityConfig(companyId).activeRole;
}

export function setActiveCompanyRole(
  companyId: string,
  role: AnkeUserRole
): AnkeUserRole {
  const safeId = normalizeCompanyId(companyId);
  if (!isValidAnkeUserRole(role)) {
    throw new Error(`Invalid Anke Cloud OS user role: ${String(role)}`);
  }
  const current = getCompanySecurityConfig(safeId);
  current.activeRole = role;
  securityConfigCache.set(safeId, cloneSecurityConfig(current));
  return role;
}

function buildFallbackCompanyFile(companyId: string): AnkeCompanyFile {
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId,
    name: companyId,
    fyStart: `${fyStartYear}-04-01`,
    fyEnd: `${fyStartYear + 1}-03-31`,
    lockDate: null,
    features: { ...DEFAULT_COMPANY_FEATURES },
    voucherNumbering: createDefaultVoucherNumbering(),
    updatedAt: now.toISOString(),
  };
}

export async function loadCompanySecurityConfig(
  companyId: string,
  options: SecurityVaultOptions = {}
): Promise<AnkeCompanySecurityConfig> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const companyFile = (await vault.loadVaultPartition(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeCompanyFile | null;

  const normalized = normalizeCompanySecurityConfig(
    companyFile?.securityConfig,
    typeof companyFile?.lockDate === 'string' ? companyFile.lockDate : null
  );
  securityConfigCache.set(safeId, cloneSecurityConfig(normalized));
  return cloneSecurityConfig(normalized);
}

export async function saveCompanySecurityConfig(
  companyId: string,
  partial: Partial<AnkeCompanySecurityConfig>,
  options: SecurityVaultOptions = {}
): Promise<AnkeCompanySecurityConfig> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const nowIso = new Date().toISOString();

  const existingCompany = (await vault.loadVaultPartition(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeCompanyFile | null;
  const baseCompany: AnkeCompanyFile = existingCompany ?? buildFallbackCompanyFile(safeId);
  const currentConfig = normalizeCompanySecurityConfig(
    baseCompany.securityConfig,
    typeof baseCompany.lockDate === 'string' ? baseCompany.lockDate : null
  );

  const mergedRolePermissions: AnkeRoleMatrix = {
    Owner: {
      ...currentConfig.rolePermissions.Owner,
      ...(partial.rolePermissions?.Owner ?? {}),
      canManageSecurityAndF11: true,
    },
    SeniorOperator: {
      ...currentConfig.rolePermissions.SeniorOperator,
      ...(partial.rolePermissions?.SeniorOperator ?? {}),
    },
    JuniorTrainee: {
      ...currentConfig.rolePermissions.JuniorTrainee,
      ...(partial.rolePermissions?.JuniorTrainee ?? {}),
    },
  };

  const mergedRaw: AnkeCompanySecurityConfig = {
    activeRole: isValidAnkeUserRole(partial.activeRole)
      ? partial.activeRole
      : currentConfig.activeRole,
    rolePermissions: mergedRolePermissions,
    booksLockDate:
      partial.booksLockDate !== undefined
        ? normalizeIsoDateStrict(partial.booksLockDate)
        : currentConfig.booksLockDate,
    staffBackdateLimitDays:
      partial.staffBackdateLimitDays !== undefined
        ? normalizeStaffBackdateLimit(partial.staffBackdateLimitDays)
        : currentConfig.staffBackdateLimitDays,
    requireOwnerPinForLockedPeriod:
      typeof partial.requireOwnerPinForLockedPeriod === 'boolean'
        ? partial.requireOwnerPinForLockedPeriod
        : currentConfig.requireOwnerPinForLockedPeriod,
    updatedAt: nowIso,
    updatedBy: options.userId || currentConfig.activeRole,
  };

  const normalized = normalizeCompanySecurityConfig(mergedRaw, mergedRaw.booksLockDate);
  const nextCompanyFile: AnkeCompanyFile = {
    ...baseCompany,
    companyId: safeId,
    lockDate: normalized.booksLockDate,
    securityConfig: normalized,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  // Append immutable audit trail entry to edit_log.anke (Rule 11 & Rule 67)
  const existingEditLog = (await vault.loadVaultPartition(safeId, 'edit_log', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeEditLogFile | null;

  const lockLabel = normalized.booksLockDate
    ? formatIsoToDisplayDmy(normalized.booksLockDate)
    : 'Unlocked';
  const backdateLabel =
    normalized.staffBackdateLimitDays === null
      ? 'Unlimited'
      : `${normalized.staffBackdateLimitDays}d`;

  const auditEntry: AnkeEditLogEntry = {
    id: `LOG_SEC_${Date.now()}`,
    timestamp: nowIso,
    userId: String(options.userId || normalized.activeRole).slice(0, 64),
    action: 'ALTER',
    entityType: 'SECURITY_ROLES_AND_LOCK',
    entityId: safeId,
    summary: `Updated security policy: Active Role=${normalized.activeRole}, Books Lock Date=${lockLabel}, Staff Back-Date Limit=${backdateLabel}.`,
  };

  const priorEntries = Array.isArray(existingEditLog?.entries) ? existingEditLog.entries : [];
  const nextEditLog: AnkeEditLogFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    entries: [...priorEntries, auditEntry],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'edit_log', nextEditLog, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  securityConfigCache.set(safeId, cloneSecurityConfig(normalized));

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('anke:security-config-updated', {
        detail: { companyId: safeId, config: cloneSecurityConfig(normalized) },
      })
    );
  }

  return cloneSecurityConfig(normalized);
}

// ============================================================================
// 1. Role-Based Access Control Guard (`checkRolePermission` — Rule 32)
// ============================================================================

/**
 * Evaluates whether the active (or specified) role for `companyId` is authorized
 * to perform `action`. Fails closed on unknown roles/actions and displays a crisp
 * 2-second non-blocking Toast alert (`showToast`) when blocked without losing state.
 */
export function checkRolePermission(
  companyId: string,
  action: AnkeRolePermissionKey,
  options: AnkePermissionCheckOptions = {}
): AnkePermissionCheckResult {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const config = options.securityConfig
    ? normalizeCompanySecurityConfig(options.securityConfig)
    : getCompanySecurityConfig(safeId);

  const requestedRole = options.role ?? config.activeRole;
  const actionLabel = PERMISSION_LABEL_MAP.get(action) ?? String(action);

  if (!isValidAnkeUserRole(requestedRole)) {
    const reason = `Access denied: unrecognized role "${String(requestedRole)}" cannot perform ${actionLabel}.`;
    if (!options.silent) {
      showToast(reason, 'warning', 2000);
    }
    return {
      allowed: false,
      companyId: safeId,
      role: 'JuniorTrainee',
      action,
      actionLabel,
      reason,
    };
  }

  if (!isValidAnkePermissionKey(action)) {
    const reason = `Access denied: permission "${String(action)}" is not recognized.`;
    if (!options.silent) {
      showToast(reason, 'warning', 2000);
    }
    return {
      allowed: false,
      companyId: safeId,
      role: requestedRole,
      action,
      actionLabel,
      reason,
    };
  }

  const allowed = Boolean(config.rolePermissions[requestedRole][action]);
  const roleLabel = ANKE_ROLE_LABELS[requestedRole];

  if (!allowed) {
    const reason = `Access blocked: ${roleLabel} does not have permission to ${actionLabel}.`;
    if (!options.silent) {
      showToast(reason, 'warning', 2000);
    }
    return {
      allowed: false,
      companyId: safeId,
      role: requestedRole,
      action,
      actionLabel,
      reason,
    };
  }

  return {
    allowed: true,
    companyId: safeId,
    role: requestedRole,
    action,
    actionLabel,
    reason: `${roleLabel} authorized for ${actionLabel}.`,
  };
}

// ============================================================================
// 2. GST / ITR Filing Lock Date & Back-Date Guard (`validateVoucherDateLock` — Rule 32)
// ============================================================================

/**
 * Validates whether a voucher dated `voucherIsoDate` may be created, altered, or deleted
 * under the company's GST/ITR `booksLockDate` and `staffBackdateLimitDays` policy.
 *
 * Enforcement rules:
 * - Any date `<= booksLockDate` is blocked for ALL roles (including Owner) unless an
 *   explicit Owner PIN override has been verified (`ownerPinOverrideVerified: true`).
 * - Any date older than `staffBackdateLimitDays` days from today is blocked for non-Owner
 *   roles (`SeniorOperator`, `JuniorTrainee`) unless Owner PIN override is verified.
 */
export function validateVoucherDateLock(
  companyId: string,
  voucherIsoDate: string,
  activeRole?: AnkeUserRole,
  options: ValidateVoucherDateLockOptions = {}
): AnkeVoucherDateLockResult {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const config = options.securityConfig
    ? normalizeCompanySecurityConfig(options.securityConfig)
    : getCompanySecurityConfig(safeId);

  const effectiveRole: AnkeUserRole = isValidAnkeUserRole(activeRole)
    ? activeRole
    : config.activeRole;

  const operation: AnkeVoucherLockOperation = options.operation ?? 'create';
  const showBlockToast = options.showToastOnBlock !== false;
  const normalizedVoucherIso = normalizeIsoDateStrict(voucherIsoDate);

  if (!normalizedVoucherIso) {
    const message = 'Invalid voucher date. Enter a valid YYYY-MM-DD or DD-MM-YYYY date.';
    if (showBlockToast) {
      showToast(message, 'warning', 2000);
    }
    return {
      allowed: false,
      requiresOwnerPinOverride: false,
      overrideApplied: false,
      reasonCode: 'INVALID_DATE',
      companyId: safeId,
      voucherIsoDate: String(voucherIsoDate ?? ''),
      activeRole: effectiveRole,
      booksLockDate: config.booksLockDate,
      staffBackdateLimitDays: config.staffBackdateLimitDays,
      daysInPast: null,
      message,
    };
  }

  const todayIso = normalizeIsoDateStrict(options.referenceTodayIso) ?? getLocalTodayIso();
  const daysInPast = computeCalendarDaysAgo(normalizedVoucherIso, todayIso);
  const opVerb =
    operation === 'delete' ? 'delete' : operation === 'alter' ? 'alter' : 'record';

  // 1. Check GST / ITR Filing Lock Date (`booksLockDate`, inclusive)
  if (config.booksLockDate && normalizedVoucherIso <= config.booksLockDate) {
    if (options.ownerPinOverrideVerified === true) {
      return {
        allowed: true,
        requiresOwnerPinOverride: true,
        overrideApplied: true,
        reasonCode: 'ALLOWED_WITH_OWNER_PIN',
        companyId: safeId,
        voucherIsoDate: normalizedVoucherIso,
        activeRole: effectiveRole,
        booksLockDate: config.booksLockDate,
        staffBackdateLimitDays: config.staffBackdateLimitDays,
        daysInPast,
        message: `Owner PIN override verified to ${opVerb} voucher dated ${formatIsoToDisplayDmy(normalizedVoucherIso)} inside locked period (up to ${formatIsoToDisplayDmy(config.booksLockDate)}).`,
      };
    }

    const message = `Period locked up to ${formatIsoToDisplayDmy(config.booksLockDate)} (GST/ITR Lock Date). Owner PIN override is required to ${opVerb} vouchers dated ${formatIsoToDisplayDmy(normalizedVoucherIso)}.`;
    if (showBlockToast) {
      showToast(message, 'warning', 2000);
    }
    return {
      allowed: false,
      requiresOwnerPinOverride: true,
      overrideApplied: false,
      reasonCode: 'BOOKS_LOCKED',
      companyId: safeId,
      voucherIsoDate: normalizedVoucherIso,
      activeRole: effectiveRole,
      booksLockDate: config.booksLockDate,
      staffBackdateLimitDays: config.staffBackdateLimitDays,
      daysInPast,
      message,
    };
  }

  // 2. Check Staff Back-Date Window (`staffBackdateLimitDays`) for non-Owner roles
  if (
    effectiveRole !== 'Owner' &&
    config.staffBackdateLimitDays !== null &&
    daysInPast > config.staffBackdateLimitDays
  ) {
    if (options.ownerPinOverrideVerified === true) {
      return {
        allowed: true,
        requiresOwnerPinOverride: true,
        overrideApplied: true,
        reasonCode: 'ALLOWED_WITH_OWNER_PIN',
        companyId: safeId,
        voucherIsoDate: normalizedVoucherIso,
        activeRole: effectiveRole,
        booksLockDate: config.booksLockDate,
        staffBackdateLimitDays: config.staffBackdateLimitDays,
        daysInPast,
        message: `Owner PIN override verified for ${ANKE_ROLE_LABELS[effectiveRole]} back-dated voucher (${daysInPast} days old).`,
      };
    }

    const limitLabel =
      config.staffBackdateLimitDays === 0
        ? 'today only (0 back-date days)'
        : `${config.staffBackdateLimitDays} day${config.staffBackdateLimitDays === 1 ? '' : 's'}`;
    const message = `Back-date limit active: ${ANKE_ROLE_LABELS[effectiveRole]} can only ${opVerb} vouchers within ${limitLabel}. Owner PIN override required for ${formatIsoToDisplayDmy(normalizedVoucherIso)}.`;
    if (showBlockToast) {
      showToast(message, 'warning', 2000);
    }
    return {
      allowed: false,
      requiresOwnerPinOverride: true,
      overrideApplied: false,
      reasonCode: 'STAFF_BACKDATE_EXCEEDED',
      companyId: safeId,
      voucherIsoDate: normalizedVoucherIso,
      activeRole: effectiveRole,
      booksLockDate: config.booksLockDate,
      staffBackdateLimitDays: config.staffBackdateLimitDays,
      daysInPast,
      message,
    };
  }

  return {
    allowed: true,
    requiresOwnerPinOverride: false,
    overrideApplied: false,
    reasonCode: 'ALLOWED',
    companyId: safeId,
    voucherIsoDate: normalizedVoucherIso,
    activeRole: effectiveRole,
    booksLockDate: config.booksLockDate,
    staffBackdateLimitDays: config.staffBackdateLimitDays,
    daysInPast,
    message: `Voucher date ${formatIsoToDisplayDmy(normalizedVoucherIso)} is within the open posting period.`,
  };
}

/**
 * Verifies the Owner's Company Vault PIN against the salted SHA-256 hash in `company.anke`
 * and logs an immutable override record to `edit_log.anke` when authorized.
 */
export async function verifyOwnerPinForLockedPeriod(
  companyId: string,
  enteredPin: string,
  context: OwnerPinOverrideContext,
  options: SecurityVaultOptions = {}
): Promise<OwnerPinOverrideVerificationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const cleanPin = String(enteredPin ?? '').trim();

  if (!cleanPin) {
    return {
      authorized: false,
      message: 'Enter the Owner Company Vault PIN to authorize this locked-period change.',
    };
  }

  const companyFile = (await vault.loadVaultPartition(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeCompanyFile | null;

  if (!companyFile) {
    return {
      authorized: false,
      message: 'Company vault profile could not be loaded. Override blocked.',
    };
  }

  const isValid = await verifyCompanyPasscode(companyFile, cleanPin);
  if (!isValid) {
    return {
      authorized: false,
      message: 'Invalid Owner PIN. Locked period remains protected.',
    };
  }

  const nowIso = new Date().toISOString();
  const auditId = `LOG_PIN_OVR_${Date.now()}`;
  const existingEditLog = (await vault.loadVaultPartition(safeId, 'edit_log', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeEditLogFile | null;

  const op = context.operation ?? 'alter';
  const refNote = context.voucherRef ? ` (${String(context.voucherRef).slice(0, 48)})` : '';
  const reasonNote = context.reason ? ` — ${String(context.reason).slice(0, 120)}` : '';
  const auditEntry: AnkeEditLogEntry = {
    id: auditId,
    timestamp: nowIso,
    userId: String(options.userId || 'Owner (PIN Override)').slice(0, 64),
    action: op === 'delete' ? 'DELETE' : op === 'create' ? 'CREATE' : 'ALTER',
    entityType: 'LOCKED_PERIOD_PIN_OVERRIDE',
    entityId: `${safeId}::${context.voucherIsoDate}`,
    summary: `Owner PIN override approved to ${op} voucher dated ${formatIsoToDisplayDmy(context.voucherIsoDate)}${refNote} while active role was ${context.activeRole ?? getActiveCompanyRole(safeId)}${reasonNote}.`,
  };

  const priorEntries = Array.isArray(existingEditLog?.entries) ? existingEditLog.entries : [];
  const nextEditLog: AnkeEditLogFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    entries: [...priorEntries, auditEntry],
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'edit_log', nextEditLog, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  return {
    authorized: true,
    message: 'Owner PIN verified. Locked-period override logged to Edit Log.',
    auditLogId: auditId,
  };
}

/**
 * Renders the Matte Ivory Owner PIN Override modal markup cleanly with strict XSS escaping.
 */
export function renderOwnerPinOverrideModalHtml(
  lockResult: AnkeVoucherDateLockResult,
  companyName?: string
): string {
  const safeTitle = companyName
    ? `Owner PIN Override — ${companyName}`
    : 'Owner PIN Override Required';
  return `
    <div class="anke-pin-override-backdrop" data-anke-pin-override="1" role="dialog" aria-modal="true" aria-labelledby="anke-pin-override-title">
      <div class="anke-pin-override-dialog">
        <div class="anke-pin-override-head">
          <h2 id="anke-pin-override-title" class="anke-pin-override-title">${escapeAnkeHtml(safeTitle)}</h2>
        </div>
        <div class="anke-pin-override-body">
          <p class="anke-pin-override-reason">${escapeAnkeHtml(lockResult.message)}</p>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-pin-override-input">Owner Company Vault PIN</label>
            <input
              id="anke-pin-override-input"
              type="password"
              inputmode="numeric"
              autocomplete="off"
              class="anke-sec-input"
              data-pin-override-input="1"
              placeholder="Enter Owner PIN to authorize"
            />
          </div>
          <p class="anke-pin-override-error" data-pin-override-error="1" role="alert"></p>
        </div>
        <div class="anke-pin-override-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-pin-override-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-pin-override-submit="1">Authorize Override (Enter)</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Opens an interactive Matte Ivory Owner PIN Override dialog (never `window.prompt`),
 * verifying the Owner's Company Vault PIN before unlocking a single locked-period transaction.
 */
export function promptOwnerPinOverrideModal(
  companyId: string,
  lockResult: AnkeVoucherDateLockResult,
  options: SecurityVaultOptions & { companyName?: string; voucherRef?: string } = {}
): Promise<boolean> {
  if (typeof document === 'undefined') {
    return Promise.resolve(false);
  }

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = renderOwnerPinOverrideModalHtml(lockResult, options.companyName);
  const backdrop = wrapper.firstElementChild as HTMLElement | null;
  if (!backdrop) return Promise.resolve(false);

  document.body.appendChild(backdrop);

  const pinInput = backdrop.querySelector<HTMLInputElement>('[data-pin-override-input="1"]');
  const errEl = backdrop.querySelector<HTMLElement>('[data-pin-override-error="1"]');
  const cancelBtn = backdrop.querySelector<HTMLButtonElement>('[data-pin-override-cancel="1"]');
  const submitBtn = backdrop.querySelector<HTMLButtonElement>('[data-pin-override-submit="1"]');

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let verifying = false;

    const cleanup = (outcome: boolean) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (prevFocus && document.contains(prevFocus)) {
        prevFocus.focus();
      }
      resolve(outcome);
    };

    const attemptVerify = async () => {
      if (verifying || settled) return;
      verifying = true;
      if (submitBtn) submitBtn.disabled = true;
      if (errEl) errEl.textContent = '';

      try {
        const entered = pinInput?.value ?? '';
        const res = await verifyOwnerPinForLockedPeriod(
          companyId,
          entered,
          {
            voucherIsoDate: lockResult.voucherIsoDate,
            activeRole: lockResult.activeRole,
            voucherRef: options.voucherRef,
            reason: lockResult.reasonCode,
          },
          options
        );

        if (res.authorized) {
          showToast(res.message, 'success', 2000);
          cleanup(true);
          return;
        }

        if (errEl) errEl.textContent = res.message;
        if (pinInput) {
          pinInput.value = '';
          pinInput.focus();
        }
      } catch {
        if (errEl) errEl.textContent = 'Unable to verify Owner PIN right now. Please try again.';
      } finally {
        verifying = false;
        if (submitBtn && !settled) submitBtn.disabled = false;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void attemptVerify();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    cancelBtn?.addEventListener('click', () => cleanup(false));
    submitBtn?.addEventListener('click', () => void attemptVerify());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(false);
    });

    pinInput?.focus();
  });
}

// ============================================================================
// 3. Full-Width Security & Lock Configuration Screen (Rules 2, 3, 17, 100)
// ============================================================================

export interface RenderSecurityScreenHtmlParams {
  companyId: string;
  companyName: string;
  config: AnkeCompanySecurityConfig;
  referenceTodayIso?: string;
}

/**
 * Pure, XSS-safe HTML renderer for the full-width 60-30-10 Matte Ivory Security & Lock screen.
 */
export function renderSecurityRolesAndLockHtml(params: RenderSecurityScreenHtmlParams): string {
  const { companyId, companyName, config } = params;
  const safeCompanyId = normalizeCompanyId(companyId || 'CMP_10001');
  const lockDisplay = config.booksLockDate ? formatIsoToDisplayDmy(config.booksLockDate) : '';
  const lockStatusText = config.booksLockDate
    ? `Locked on & before ${formatIsoToDisplayDmy(config.booksLockDate)}`
    : 'Unlocked (all dates open)';
  const backdateValue =
    config.staffBackdateLimitDays === null ? '' : String(config.staffBackdateLimitDays);
  const backdateSummary =
    config.staffBackdateLimitDays === null
      ? 'Unlimited'
      : `${config.staffBackdateLimitDays} day${config.staffBackdateLimitDays === 1 ? '' : 's'}`;

  const roleTabsHtml = ANKE_USER_ROLES.map((role) => {
    const isActive = config.activeRole === role;
    return `
      <button
        type="button"
        class="anke-sec-role-tab${isActive ? ' is-active' : ''}"
        data-sec-active-role="${role}"
        data-anke-nav="1"
        aria-pressed="${isActive ? 'true' : 'false'}"
      >${escapeAnkeHtml(ANKE_ROLE_LABELS[role])}</button>
    `;
  }).join('');

  const matrixRowsHtml = ANKE_PERMISSION_CATALOG.map((perm, rowIdx) => {
    const roleCellsHtml = ANKE_USER_ROLES.map((role, colIdx) => {
      const enabled = Boolean(config.rolePermissions[role][perm.key]);
      const isPermanentOwnerControl =
        role === 'Owner' && perm.key === 'canManageSecurityAndF11';
      return `
        <td class="is-role-col">
          <button
            type="button"
            class="anke-sec-toggle${enabled ? ' is-yes' : ''}${isPermanentOwnerControl ? ' is-locked' : ''}"
            data-sec-perm-toggle="1"
            data-sec-role="${role}"
            data-sec-perm="${perm.key}"
            data-sec-row="${rowIdx}"
            data-sec-col="${colIdx}"
            data-anke-nav="1"
            aria-pressed="${enabled ? 'true' : 'false'}"
            aria-label="${escapeAnkeHtml(`${ANKE_ROLE_LABELS[role]} — ${perm.label}: ${enabled ? 'Yes' : 'No'}`)}"
            ${isPermanentOwnerControl ? 'data-sec-locked="1" title="Owner always retains Security & F11 control"' : ''}
          >${enabled ? 'Yes' : 'No'}</button>
        </td>
      `;
    }).join('');

    return `
      <tr>
        <td>
          <div class="anke-sec-perm-name">${escapeAnkeHtml(perm.label)}</div>
          <div class="anke-sec-perm-desc">${escapeAnkeHtml(perm.description)}</div>
        </td>
        ${roleCellsHtml}
      </tr>
    `;
  }).join('');

  return `
    <div class="anke-sec-screen" data-anke-security-screen="1" data-company-id="${escapeAnkeHtml(safeCompanyId)}">
      <div class="anke-sec-header">
        <div>
          <h1 class="anke-sec-title">User Role Permissions &amp; GST/ITR Lock Date Protection</h1>
          <p class="anke-sec-subtitle">
            Control staff permissions per role and freeze filed GST / Income Tax periods against accidental edits or deletions.
          </p>
        </div>
        <div class="anke-sec-meta">
          <span class="anke-sec-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeAnkeHtml(safeCompanyId)}</span>
          <span aria-hidden="true">·</span>
          <span>Encrypted Vault: company.anke</span>
        </div>
      </div>

      <section class="anke-sec-section" aria-labelledby="anke-sec-lock-heading">
        <div class="anke-sec-section-head">
          <h2 id="anke-sec-lock-heading" class="anke-sec-section-title">1. Active Session Role &amp; Statutory Lock Guard</h2>
          <span class="anke-sec-section-note">Smart date shorthand: 5, 31-03, +, - · Leave blank to unlock</span>
        </div>

        <div class="anke-sec-lock-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-sec-lock-date">GST / ITR Filing Lock Date</label>
            <input
              id="anke-sec-lock-date"
              type="text"
              class="anke-sec-input"
              data-sec-lock-date="1"
              data-anke-nav="1"
              value="${escapeAnkeHtml(lockDisplay)}"
              placeholder="DD-MM-YYYY or shorthand (e.g. 31-03)"
              autocomplete="off"
            />
            <div class="anke-sec-date-preview" data-sec-lock-preview="1">${escapeAnkeHtml(lockStatusText)}</div>
            <div class="anke-sec-presets">
              <button type="button" class="anke-sec-preset-btn" data-sec-lock-preset="last-month">End of Last Month</button>
              <button type="button" class="anke-sec-preset-btn" data-sec-lock-preset="last-fy">Last FY (31-03)</button>
              <button type="button" class="anke-sec-preset-btn" data-sec-lock-preset="clear">Clear Lock</button>
            </div>
          </div>

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-sec-backdate-days">Staff Back-Date Limit (Days)</label>
            <input
              id="anke-sec-backdate-days"
              type="number"
              min="0"
              max="3650"
              step="1"
              class="anke-sec-input"
              data-sec-backdate-days="1"
              data-anke-nav="1"
              value="${escapeAnkeHtml(backdateValue)}"
              placeholder="Blank = Unlimited (e.g. 7)"
            />
            <div class="anke-sec-hint">
              Applies to Senior Operator &amp; Junior Trainee. Older vouchers require Owner PIN override.
            </div>
          </div>

          <div class="anke-sec-field">
            <span class="anke-sec-label">Active Workspace Role</span>
            <div class="anke-sec-role-tabs" role="group" aria-label="Active Workspace Role">
              ${roleTabsHtml}
            </div>
            <div class="anke-sec-hint">
              Changes active session enforcement immediately upon save. Owner PIN override applies to locked dates for all roles.
            </div>
          </div>
        </div>
      </section>

      <section class="anke-sec-section" aria-labelledby="anke-sec-matrix-heading">
        <div class="anke-sec-section-head">
          <h2 id="anke-sec-matrix-heading" class="anke-sec-section-title">2. Role-Based Access Control Matrix</h2>
          <button type="button" class="anke-sec-preset-btn" data-sec-reset-defaults="1">Reset Role Defaults</button>
        </div>

        <div class="anke-sec-matrix-wrap">
          <table class="anke-sec-matrix">
            <thead>
              <tr>
                <th scope="col">Capability / Accounting Action</th>
                <th scope="col" class="is-role-col">Owner</th>
                <th scope="col" class="is-role-col">Senior Operator</th>
                <th scope="col" class="is-role-col">Junior Trainee</th>
              </tr>
            </thead>
            <tbody>
              ${matrixRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <div class="anke-sec-footer-bar">
        <div class="anke-sec-summary-text" data-sec-live-summary="1">
          Active Role: ${escapeAnkeHtml(ANKE_ROLE_LABELS[config.activeRole])} · Lock Date: ${escapeAnkeHtml(lockStatusText)} · Staff Back-Date Limit: ${escapeAnkeHtml(backdateSummary)}
        </div>
        <div class="anke-sec-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-sec-cancel="1">Close (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-sec-save="1">Save Security Policy (Ctrl+A)</button>
        </div>
      </div>
    </div>
  `;
}

function computeLastMonthEndIso(referenceTodayIso: string): string {
  const [y, m] = referenceTodayIso.split('-').map(Number);
  const lastDayPrevMonth = new Date(Date.UTC(y, m - 1, 0));
  const py = lastDayPrevMonth.getUTCFullYear();
  const pm = String(lastDayPrevMonth.getUTCMonth() + 1).padStart(2, '0');
  const pd = String(lastDayPrevMonth.getUTCDate()).padStart(2, '0');
  return `${py}-${pm}-${pd}`;
}

function computeLastIndianFyEndIso(referenceTodayIso: string): string {
  const [y, m] = referenceTodayIso.split('-').map(Number);
  const fyEndYear = m >= 4 ? y : y - 1;
  return `${fyEndYear}-03-31`;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Security Roles & GST/ITR Lock Date Configuration Screen
 * inside `container` using the unified Anke Cloud OS shell and universal keyboard engine.
 */
export async function openSecurityRolesAndLockScreen(
  container: HTMLElement,
  options: OpenSecurityRolesAndLockOptions = {}
): Promise<AnkeSecurityScreenHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  const referenceTodayIso = normalizeIsoDateStrict(options.referenceTodayIso) ?? getLocalTodayIso();

  const initialConfig = await loadCompanySecurityConfig(companyId, options);
  const draft: AnkeCompanySecurityConfig = cloneSecurityConfig(initialConfig);

  const mainHtml = renderSecurityRolesAndLockHtml({
    companyId,
    companyName,
    config: draft,
    referenceTodayIso,
  });

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Security Control',
    screenTitle: 'User Role Permissions & GST/ITR Lock Date',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'sec-top-save', shortcut: 'Ctrl+A', label: 'Save Policy', variant: 'topbar', onClick: () => void handleSave() },
      { id: 'sec-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleClose() },
    ],
    mainHtml,
    footerLeftHtml: '<span>↑/↓/←/→ Navigate · Enter Toggle/Next · Ctrl+A Save · Esc Close</span>',
    footerActions: [
      { id: 'sec-foot-save', shortcut: 'Ctrl+A', label: 'Accept & Save', variant: 'primary', onClick: () => void handleSave() },
      { id: 'sec-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleClose() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const root: HTMLElement =
    mainEl.querySelector<HTMLElement>('[data-anke-security-screen="1"]') ?? mainEl;
  const lockInput = root.querySelector<HTMLInputElement>('[data-sec-lock-date="1"]');
  const lockPreview = root.querySelector<HTMLElement>('[data-sec-lock-preview="1"]');
  const backdateInput = root.querySelector<HTMLInputElement>('[data-sec-backdate-days="1"]');
  const summaryEl = root.querySelector<HTMLElement>('[data-sec-live-summary="1"]');
  const saveBtn = root.querySelector<HTMLButtonElement>('[data-sec-save="1"]');
  const cancelBtn = root.querySelector<HTMLButtonElement>('[data-sec-cancel="1"]');
  const resetDefaultsBtn = root.querySelector<HTMLButtonElement>('[data-sec-reset-defaults="1"]');

  let destroyed = false;
  let saving = false;

  const syncSummary = () => {
    const lockText = draft.booksLockDate
      ? `Locked on & before ${formatIsoToDisplayDmy(draft.booksLockDate)}`
      : 'Unlocked (all dates open)';
    const backdateText =
      draft.staffBackdateLimitDays === null
        ? 'Unlimited'
        : `${draft.staffBackdateLimitDays} day${draft.staffBackdateLimitDays === 1 ? '' : 's'}`;

    if (lockPreview) {
      lockPreview.textContent = lockText;
    }
    if (summaryEl) {
      summaryEl.textContent = `Active Role: ${ANKE_ROLE_LABELS[draft.activeRole]} · Lock Date: ${lockText} · Staff Back-Date Limit: ${backdateText}`;
    }
  };

  const syncRoleButtonsDom = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-sec-active-role]').forEach((btn) => {
      const role = btn.getAttribute('data-sec-active-role');
      const active = role === draft.activeRole;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };

  const syncMatrixDom = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-sec-perm-toggle="1"]').forEach((btn) => {
      const role = btn.getAttribute('data-sec-role') as AnkeUserRole | null;
      const perm = btn.getAttribute('data-sec-perm') as AnkeRolePermissionKey | null;
      if (!role || !perm || !isValidAnkeUserRole(role) || !isValidAnkePermissionKey(perm)) return;
      const enabled = Boolean(draft.rolePermissions[role][perm]);
      btn.classList.toggle('is-yes', enabled);
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      btn.textContent = enabled ? 'Yes' : 'No';
      const permLabel = PERMISSION_LABEL_MAP.get(perm) ?? perm;
      btn.setAttribute('aria-label', `${ANKE_ROLE_LABELS[role]} — ${permLabel}: ${enabled ? 'Yes' : 'No'}`);
    });
  };

  const commitLockDateInput = (showErrorToast = true): boolean => {
    if (!lockInput) return true;
    const parsed = parseLockDateSmartInput(lockInput.value, {
      referenceDateIso: referenceTodayIso,
      currentLockDateIso: draft.booksLockDate,
    });
    if (!parsed.ok) {
      if (showErrorToast) {
        showToast(parsed.error, 'warning', 2000);
      }
      return false;
    }
    draft.booksLockDate = parsed.isoDate;
    lockInput.value = parsed.isoDate ? formatIsoToDisplayDmy(parsed.isoDate) : '';
    syncSummary();
    return true;
  };

  const commitBackdateInput = (): boolean => {
    if (!backdateInput) return true;
    const raw = backdateInput.value.trim();
    if (!raw) {
      draft.staffBackdateLimitDays = null;
      syncSummary();
      return true;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
      showToast('Staff Back-Date Limit must be a whole number of days (0 or higher), or blank for unlimited.', 'warning', 2000);
      return false;
    }
    draft.staffBackdateLimitDays = Math.min(3650, parsed);
    backdateInput.value = String(draft.staffBackdateLimitDays);
    syncSummary();
    return true;
  };

  const handleSave = async (): Promise<AnkeCompanySecurityConfig | null> => {
    if (destroyed || saving) return null;
    if (!commitLockDateInput(true)) {
      lockInput?.focus();
      return null;
    }
    if (!commitBackdateInput()) {
      backdateInput?.focus();
      return null;
    }

    saving = true;
    if (saveBtn) saveBtn.disabled = true;

    try {
      const saved = await saveCompanySecurityConfig(companyId, draft, options);
      showToast('Security roles & GST/ITR lock policy saved to encrypted company.anke.', 'success', 2000);
      options.onSaved?.(saved);
      return saved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save security policy.';
      showToast(msg, 'error', 2000);
      return null;
    } finally {
      saving = false;
      if (saveBtn && !destroyed) saveBtn.disabled = false;
    }
  };

  const handleClose = () => {
    if (destroyed) return;
    destroy();
    options.onClose?.();
  };

  // Wire Lock Date smart shorthand (`Enter` / `blur`) & quick presets
  lockInput?.addEventListener('blur', () => {
    commitLockDateInput(false);
  });

  lockInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commitLockDateInput(true)) {
        backdateInput?.focus();
        backdateInput?.select();
      }
    }
  });

  backdateInput?.addEventListener('change', () => {
    commitBackdateInput();
  });

  backdateInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commitBackdateInput()) {
        const firstRoleTab = root.querySelector<HTMLButtonElement>('[data-sec-active-role]');
        firstRoleTab?.focus();
      }
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-sec-lock-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.getAttribute('data-sec-lock-preset');
      if (preset === 'clear') {
        draft.booksLockDate = null;
      } else if (preset === 'last-month') {
        draft.booksLockDate = computeLastMonthEndIso(referenceTodayIso);
      } else if (preset === 'last-fy') {
        draft.booksLockDate = computeLastIndianFyEndIso(referenceTodayIso);
      }
      if (lockInput) {
        lockInput.value = draft.booksLockDate ? formatIsoToDisplayDmy(draft.booksLockDate) : '';
      }
      syncSummary();
      lockInput?.focus();
    });
  });

  // Wire Active Role buttons
  root.querySelectorAll<HTMLButtonElement>('[data-sec-active-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const role = btn.getAttribute('data-sec-active-role');
      if (!isValidAnkeUserRole(role)) return;
      draft.activeRole = role;
      syncRoleButtonsDom();
      syncSummary();
    });
  });

  // Wire Matrix Toggle buttons + 4-way arrow navigation across the matrix grid
  const focusMatrixCell = (row: number, col: number) => {
    const target = root.querySelector<HTMLButtonElement>(
      `[data-sec-perm-toggle="1"][data-sec-row="${row}"][data-sec-col="${col}"]`
    );
    target?.focus();
  };

  root.querySelectorAll<HTMLButtonElement>('[data-sec-perm-toggle="1"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const role = btn.getAttribute('data-sec-role');
      const perm = btn.getAttribute('data-sec-perm');
      if (!isValidAnkeUserRole(role) || !isValidAnkePermissionKey(perm)) return;

      if (btn.getAttribute('data-sec-locked') === '1') {
        showToast('Owner must retain Security & F11 permission to prevent account lockout.', 'info', 2000);
        return;
      }

      draft.rolePermissions[role][perm] = !draft.rolePermissions[role][perm];
      syncMatrixDom();
    });

    btn.addEventListener('keydown', (e) => {
      const row = Number(btn.getAttribute('data-sec-row'));
      const col = Number(btn.getAttribute('data-sec-col'));
      const maxRow = ANKE_PERMISSION_CATALOG.length - 1;
      const maxCol = ANKE_USER_ROLES.length - 1;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (row < maxRow) focusMatrixCell(row + 1, col);
        else saveBtn?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (row > 0) focusMatrixCell(row - 1, col);
        else lockInput?.focus();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (col < maxCol) focusMatrixCell(row, col + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        if (col > 0) focusMatrixCell(row, col - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        btn.click();
      }
    });
  });

  resetDefaultsBtn?.addEventListener('click', () => {
    draft.rolePermissions = cloneDefaultRoleMatrix();
    syncMatrixDom();
    showToast('Role permissions restored to Anke Cloud OS defaults.', 'info', 2000);
  });

  saveBtn?.addEventListener('click', () => void handleSave());
  cancelBtn?.addEventListener('click', () => handleClose());

  const keyboard = attachUniversalAnkeKeyboard(root, {
    onSave: () => {
      void handleSave();
    },
    onEscape: () => {
      handleClose();
    },
    getCurrentIsoDate: () => referenceTodayIso,
    companyId,
    screenName: 'Security Control — User Roles & Lock Date',
  });

  // Deterministic first-input focus (Rule 16)
  lockInput?.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    getDraftConfig: () => cloneSecurityConfig(draft),
    save: handleSave,
    destroy,
  };
}
