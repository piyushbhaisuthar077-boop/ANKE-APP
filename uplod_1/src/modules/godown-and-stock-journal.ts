/**
 * ANKE CLOUD OS — MULTI-GODOWN MANAGEMENT, ALT+F7 STOCK JOURNAL & ALT+F10 PHYSICAL STOCK VERIFICATION
 * Enforces Rules 1, 2, 3, 5, 8, 11, 14, 15, 16, 17, 19, 21, 22, 23, 25, 26, 28, 32, 39, 40,
 * 42, 45, 62, 65, 66, 67, 88, 91, 92, 97, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Multi-Godown / Warehouse / Site Master & Live Location Balances
 *    (`ensureDefaultMainLocationGodown`, `saveGodownMaster`, `deleteGodownMaster`,
 *     `getItemGodownStock`, `openGodownMasterForm`):
 *    - Automatically seeds `"Main Location"` inside encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`
 *      (mirrored into `inventory.anke`).
 *    - Respects `isFeatureEnabled(companyId, "enableMultiGodown")` in F11 for creating/altering
 *      hierarchical Godowns, Warehouses, and Contract Sites (`Godown Name`, `Under Parent Godown`,
 *      `Address / Site Code`, `Allow Storage of Materials`).
 *    - Computes exact live quantity and 0.01-precision valuation per godown up to any ISO date and
 *      enforces strict Rule 11 deletion protection whenever a godown has stock movements or child sites.
 * 2. `Alt+F7: Stock Journal` — Inter-Godown Transfer & Wastage / Production Adjustment
 *    (`saveStockJournalVoucher`, `openStockJournalScreen`, `registerInventoryVoucherGlobalShortcuts`):
 *    - Full-width 60-30-10 Matte Ivory split-pane screen (Source / Consumption Outward vs
 *      Destination / Production Inward) with Left-Overlay fuzzy drawers (Rule 100) for Items & Godowns.
 *    - Supports one-key `[T] Inter-Godown Transfer Mode` (auto-copying consumed items/rates to
 *      Destination Godown) and unbalanced wastage/damage/production entries, with inline shortage
 *      warnings whenever outward quantity exceeds available godown stock.
 *    - Enforces `validateVoucherDateLock` (Rule 32), `generateNextVoucherNumber` / `commitVoucherNumber`
 *      (Rule 28), Maker-Checker & `edit_log.anke` (Rule 62), and encrypted `vouchers_YYYY_YY.anke`.
 * 3. `Alt+F10: Physical Stock Verification` & Auto-Reconciliation
 *    (`computePhysicalStockVariance`, `savePhysicalStockVoucher`, `openPhysicalStockScreen`):
 *    - Displays live `Book Stock Qty` beside `Physical Counted Qty`, auto-computes `Variance (+/-)`
 *      and valuation impact (0.01 precision), and posts an audited reconciliation voucher into
 *      encrypted `vouchers_YYYY_YY.anke` and `edit_log.anke` with a 2-second Toast confirmation.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeInventoryFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
} from '../core/anke-vault-engine';
import {
  AnkeAccountingEngine,
  ankeAccountingEngine,
  roundToPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  AnkeFuzzySelectionHandle,
  renderFuzzySelectionList,
} from '../ui/anke-list-engine';
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeF11FeatureConfig,
  isFeatureEnabled,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import { formatInrAmount } from './chart-of-accounts';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
  getLocalTodayIso,
  loadCompanySecurityConfig,
  normalizeIsoDateStrict,
  validateVoucherDateLock,
} from './security-roles-and-lock';
import {
  AnkeApprovalStatus,
  appendTamperProofEditLog,
  resolveApprovalStatusForMutation,
} from './governance-maker-checker-and-editlog';
import {
  commitVoucherNumber,
  generateNextVoucherNumber,
  resolveIndianFyFromIsoDate,
} from './voucher-numbering-costcenters-budgets';
import {
  AnkeStockItemMaster,
  DEFAULT_MAIN_GODOWN_ID,
  initializeDefaultInventoryMasters,
  openInlineAltCStockItemModal,
} from './inventory-item-master';

// ============================================================================
// 1. Constants & Types (Rules 8, 11, 28, 32, 39, 40, 42, 45, 62, 100)
// ============================================================================

export { DEFAULT_MAIN_GODOWN_ID };
export const DEFAULT_MAIN_GODOWN_NAME = 'Main Location';
export const PRIMARY_GODOWN_LABEL = 'Primary';

export interface AnkeGodownMaster {
  id: string;
  name: string;
  alias: string;
  parentGodownId: string | null;
  parentGodownName: string;
  address: string;
  siteCode: string;
  allowStorageOfMaterials: boolean;
  isSystemDefault: boolean;
  approvalStatus: AnkeApprovalStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeGodownDraft {
  id?: string;
  name: string;
  alias: string;
  parentGodownId: string | null;
  address: string;
  siteCode: string;
  allowStorageOfMaterials: boolean;
}

export interface AnkeGodownMutationResult {
  success: boolean;
  godown?: AnkeGodownMaster;
  error?: string;
  blockedReferenceCount?: number;
}

export interface AnkeGodownStockBucket {
  godownId: string;
  godownName: string;
  allowStorageOfMaterials: boolean;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  adjustmentQty: number;
  closingQty: number;
  avgRate: number;
  closingValue: number;
  isNegative: boolean;
  movementCount: number;
}

export interface AnkeItemGodownStockResult {
  companyId: string;
  itemId: string;
  itemName: string;
  unitSymbol: string;
  asOfIsoDate: string;
  requestedGodownId: string | null;
  quantity: number;
  value: number;
  avgRate: number;
  isNegative: boolean;
  byGodown: AnkeGodownStockBucket[];
}

export type AnkeStockJournalMode = 'TRANSFER' | 'CONSUMPTION_PRODUCTION';
export type AnkeInventoryVoucherStatusTag = 'FINAL' | 'OPTIONAL' | 'MEMORANDUM';

export interface AnkeStockJournalLine {
  id: string;
  itemId: string;
  itemName: string;
  unitSymbol: string;
  godownId: string;
  godownName: string;
  batchNo: string;
  qty: number;
  rate: number;
  amount: number;
  availableQtyHint?: number;
  exceedsAvailableStock?: boolean;
}

export interface AnkeStockJournalDraft {
  id?: string;
  voucherNo: string;
  seriesId?: string;
  date: string;
  mode: AnkeStockJournalMode;
  destinationGodownId: string;
  destinationGodownName: string;
  sourceLines: AnkeStockJournalLine[];
  destinationLines: AnkeStockJournalLine[];
  narration: string;
  voucherStatusTag: AnkeInventoryVoucherStatusTag;
}

export interface AnkeStockJournalShortageWarning {
  lineId: string;
  itemId: string;
  itemName: string;
  godownId: string;
  godownName: string;
  requestedQty: number;
  availableQty: number;
  shortfallQty: number;
  message: string;
}

export interface AnkeStockJournalSummary {
  totalOutwardQty: number;
  totalOutwardValue: number;
  totalInwardQty: number;
  totalInwardValue: number;
  netVarianceQty: number;
  netVarianceValue: number;
  isBalancedTransfer: boolean;
  shortageWarnings: AnkeStockJournalShortageWarning[];
}

export interface AnkeStockJournalVoucherRecord {
  id: string;
  voucherType: 'STOCK_JOURNAL';
  voucherNo: string;
  seriesId?: string;
  date: string;
  fyKey: string;
  mode: AnkeStockJournalMode;
  isInterGodownTransfer: boolean;
  destinationGodownId: string;
  destinationGodownName: string;
  sourceLines: AnkeStockJournalLine[];
  destinationLines: AnkeStockJournalLine[];
  totalOutwardQty: number;
  totalOutwardValue: number;
  totalInwardQty: number;
  totalInwardValue: number;
  netVarianceQty: number;
  netVarianceValue: number;
  shortageWarnings: AnkeStockJournalShortageWarning[];
  narration: string;
  voucherStatusTag: AnkeInventoryVoucherStatusTag;
  isOptional: boolean;
  isMemorandum: boolean;
  isCancelled: boolean;
  approvalStatus: AnkeApprovalStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  totalAmount: number;
  entries: [];
}

export interface AnkeStockJournalSaveResult {
  success: boolean;
  voucher?: AnkeStockJournalVoucherRecord;
  shortageWarnings?: AnkeStockJournalShortageWarning[];
  error?: string;
  requiresOwnerPinOverride?: boolean;
}

export type AnkePhysicalVarianceType = 'SURPLUS' | 'SHORTAGE' | 'MATCHED';

export interface AnkePhysicalVarianceResult {
  bookQty: number;
  physicalCountedQty: number;
  varianceQty: number;
  unitRate: number;
  bookValue: number;
  physicalValue: number;
  varianceValue: number;
  varianceType: AnkePhysicalVarianceType;
}

export interface AnkePhysicalStockLine extends AnkePhysicalVarianceResult {
  id: string;
  godownId: string;
  godownName: string;
  itemId: string;
  itemName: string;
  unitSymbol: string;
}

export interface AnkePhysicalStockDraft {
  id?: string;
  voucherNo: string;
  seriesId?: string;
  date: string;
  defaultGodownId: string;
  defaultGodownName: string;
  verificationLines: AnkePhysicalStockLine[];
  narration: string;
  voucherStatusTag: AnkeInventoryVoucherStatusTag;
}

export interface AnkePhysicalStockVoucherRecord {
  id: string;
  voucherType: 'PHYSICAL_STOCK';
  voucherNo: string;
  seriesId?: string;
  date: string;
  fyKey: string;
  defaultGodownId: string;
  defaultGodownName: string;
  verificationLines: AnkePhysicalStockLine[];
  totalBookQty: number;
  totalPhysicalQty: number;
  netVarianceQty: number;
  totalBookValue: number;
  totalPhysicalValue: number;
  netVarianceValue: number;
  narration: string;
  voucherStatusTag: AnkeInventoryVoucherStatusTag;
  isOptional: boolean;
  isMemorandum: boolean;
  isCancelled: boolean;
  approvalStatus: AnkeApprovalStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  totalAmount: number;
  entries: [];
}

export interface AnkePhysicalStockSaveResult {
  success: boolean;
  voucher?: AnkePhysicalStockVoucherRecord;
  error?: string;
  requiresOwnerPinOverride?: boolean;
}

export interface GodownVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  f11Override?: Partial<AnkeF11FeatureConfig>;
  ownerPinOverrideVerified?: boolean;
  referenceTodayIso?: string;
  excludeVoucherId?: string;
}

// ============================================================================
// 2. Pure Helpers & Global Shortcut Registration (Alt+F7 & Alt+F10)
// ============================================================================

function normalizeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

export function roundQty4(value: number): number {
  const safe = Number.isFinite(value) ? value : 0;
  return Math.round((safe + Number.EPSILON) * 10000) / 10000;
}

function formatQtyDisplay(qty: number): string {
  const safe = roundQty4(qty);
  if (Math.abs(safe - Math.round(safe)) < 1e-6) {
    return String(Math.round(safe));
  }
  return safe.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function isVoucherExcludedFromStock(v: Record<string, unknown>, excludeVoucherId?: string): boolean {
  const vId = String(v.id ?? '').trim();
  if (excludeVoucherId && vId === excludeVoucherId) return true;
  const impact = String(v.impactMode ?? '').trim().toUpperCase();
  if (impact === 'NON_ACCOUNTING' || impact === 'ORDER_BOOK') return true;
  const status = String(v.voucherStatusTag ?? v.lifecycleTag ?? v.status ?? '').toUpperCase();
  const approval = String(v.approvalStatus ?? 'APPROVED').toUpperCase();
  return (
    Boolean(v.isCancelled) ||
    Boolean(v.isOptional) ||
    Boolean(v.isMemorandum) ||
    Boolean(v.isPostDated) ||
    status === 'CANCELLED' ||
    status === 'OPTIONAL' ||
    status === 'MEMORANDUM' ||
    status === 'PDC' ||
    approval === 'PENDING_APPROVAL' ||
    approval === 'REJECTED'
  );
}

/**
 * Registers global keyboard shortcuts for inventory vouchers:
 * - `Alt+F7`  -> Stock Journal (Inter-Godown Transfer & Wastage/Production)
 * - `Alt+F10` -> Physical Stock Verification & Auto-Reconciliation
 * Returns a cleanup callback to detach the listener cleanly.
 */
export function registerInventoryVoucherGlobalShortcuts(
  handlers: {
    onOpenStockJournal?: () => void;
    onOpenPhysicalStock?: () => void;
    shouldIgnore?: () => boolean;
  },
  target: EventTarget | null = typeof window !== 'undefined' ? window : null
): () => void {
  if (!target) return () => {};

  const onKeyDown = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (handlers.shouldIgnore?.()) return;

    if (e.key === 'F7') {
      e.preventDefault();
      e.stopPropagation();
      handlers.onOpenStockJournal?.();
    } else if (e.key === 'F10') {
      e.preventDefault();
      e.stopPropagation();
      handlers.onOpenPhysicalStock?.();
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener('keydown', onKeyDown);
  };
}

// ============================================================================
// 3. Multi-Godown Master Persistence (`masters.anke` + `inventory.anke` mirror)
// ============================================================================

async function loadMastersRaw(
  companyId: string,
  options: GodownVaultOptions = {}
): Promise<AnkeMastersFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const existing = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (existing && typeof existing === 'object') {
    return existing;
  }
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    groups: [],
    ledgers: [],
    costCenters: [],
    taxSlabs: [],
    priceLists: [],
    updatedAt: new Date().toISOString(),
  };
}

async function loadInventoryRaw(
  companyId: string,
  options: GodownVaultOptions = {}
): Promise<AnkeInventoryFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const existing = await vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (existing && typeof existing === 'object') {
    return existing;
  }
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    stockItems: [],
    godowns: [],
    batches: [],
    boms: [],
    units: [],
    updatedAt: new Date().toISOString(),
  };
}

function buildDefaultMainLocationGodown(nowIso: string): AnkeGodownMaster {
  return {
    id: DEFAULT_MAIN_GODOWN_ID,
    name: DEFAULT_MAIN_GODOWN_NAME,
    alias: 'MAIN',
    parentGodownId: null,
    parentGodownName: PRIMARY_GODOWN_LABEL,
    address: '',
    siteCode: 'MAIN-01',
    allowStorageOfMaterials: true,
    isSystemDefault: true,
    approvalStatus: 'APPROVED',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function normalizeGodownRecord(
  raw: unknown,
  nowIso: string
): AnkeGodownMaster | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  const name = String(r.name ?? '').trim();
  if (!id || !name) return null;
  const isDefault =
    Boolean(r.isSystemDefault) ||
    Boolean(r.isDefault) ||
    id === DEFAULT_MAIN_GODOWN_ID ||
    normalizeKey(name) === normalizeKey(DEFAULT_MAIN_GODOWN_NAME);
  const parentId =
    isDefault || !r.parentGodownId || String(r.parentGodownId).trim() === id
      ? null
      : String(r.parentGodownId).trim();
  return {
    id: isDefault ? DEFAULT_MAIN_GODOWN_ID : id,
    name: isDefault && !name ? DEFAULT_MAIN_GODOWN_NAME : name,
    alias: String(r.alias ?? (isDefault ? 'MAIN' : '')).trim(),
    parentGodownId: parentId,
    parentGodownName: String(r.parentGodownName ?? PRIMARY_GODOWN_LABEL).trim() || PRIMARY_GODOWN_LABEL,
    address: String(r.address ?? '').trim(),
    siteCode: String(r.siteCode ?? (isDefault ? 'MAIN-01' : '')).trim().toUpperCase(),
    allowStorageOfMaterials:
      typeof r.allowStorageOfMaterials === 'boolean' ? r.allowStorageOfMaterials : true,
    isSystemDefault: isDefault,
    approvalStatus:
      r.approvalStatus === 'PENDING_APPROVAL' || r.approvalStatus === 'REJECTED'
        ? r.approvalStatus
        : 'APPROVED',
    createdAt: String(r.createdAt ?? nowIso),
    updatedAt: String(r.updatedAt ?? nowIso),
  };
}

function resolveGodownParentNames(godowns: AnkeGodownMaster[]): AnkeGodownMaster[] {
  const byId = new Map(godowns.map((g) => [g.id, g]));
  return godowns.map((g) => {
    if (!g.parentGodownId || !byId.has(g.parentGodownId) || g.parentGodownId === g.id) {
      return { ...g, parentGodownId: null, parentGodownName: PRIMARY_GODOWN_LABEL };
    }
    return {
      ...g,
      parentGodownName: byId.get(g.parentGodownId)!.name,
    };
  });
}

async function persistGodownsToVault(
  companyId: string,
  godowns: AnkeGodownMaster[],
  options: GodownVaultOptions = {}
): Promise<void> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const nowIso = new Date().toISOString();

  // 1. Canonical persistence in `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`
  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      godowns: godowns as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  // 2. Mirror into `inventory.anke` so Stock Item Masters and Inventory reports read identical godowns
  const invFile = await loadInventoryRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...invFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      godowns: godowns.map((g) => ({
        ...g,
        isDefault: g.isSystemDefault,
      })) as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );
}

/**
 * Guarantees that default `"Main Location"` exists per company in encrypted
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` (and mirrored into `inventory.anke`).
 */
export async function ensureDefaultMainLocationGodown(
  companyId: string,
  options: GodownVaultOptions = {}
): Promise<{
  godowns: AnkeGodownMaster[];
  godownById: Map<string, AnkeGodownMaster>;
  mainGodown: AnkeGodownMaster;
}> {
  const safeId = normalizeCompanyId(companyId);
  const nowIso = new Date().toISOString();
  const masters = await loadMastersRaw(safeId, options);
  const invFile = await loadInventoryRaw(safeId, options);

  const rawFromMasters = Array.isArray(masters.godowns) ? masters.godowns : [];
  const rawFromInventory = Array.isArray(invFile.godowns) ? invFile.godowns : [];
  const mergedMap = new Map<string, AnkeGodownMaster>();

  for (const raw of [...rawFromInventory, ...rawFromMasters]) {
    const norm = normalizeGodownRecord(raw, nowIso);
    if (norm) {
      mergedMap.set(norm.id, norm);
    }
  }

  let needsPersist = rawFromMasters.length === 0 || rawFromInventory.length === 0;
  if (!mergedMap.has(DEFAULT_MAIN_GODOWN_ID)) {
    mergedMap.set(DEFAULT_MAIN_GODOWN_ID, buildDefaultMainLocationGodown(nowIso));
    needsPersist = true;
  }

  const normalized = resolveGodownParentNames(Array.from(mergedMap.values())).sort((a, b) => {
    if (a.isSystemDefault && !b.isSystemDefault) return -1;
    if (!a.isSystemDefault && b.isSystemDefault) return 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  if (needsPersist) {
    await persistGodownsToVault(safeId, normalized, options);
  }

  const godownById = new Map(normalized.map((g) => [g.id, g]));
  const mainGodown = godownById.get(DEFAULT_MAIN_GODOWN_ID) ?? buildDefaultMainLocationGodown(nowIso);
  return { godowns: normalized, godownById, mainGodown };
}

export async function loadGodowns(
  companyId: string,
  options: GodownVaultOptions = {}
): Promise<AnkeGodownMaster[]> {
  const res = await ensureDefaultMainLocationGodown(companyId, options);
  return res.godowns;
}

async function resolveF11Config(
  companyId: string,
  options: GodownVaultOptions = {}
): Promise<AnkeF11FeatureConfig> {
  const safeId = normalizeCompanyId(companyId);
  const loaded = await loadCompanyFeatureConfig(safeId, {
    vault: options.vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return { ...loaded, ...(options.f11Override ?? {}) };
}

export function createEmptyGodownDraft(partial: Partial<AnkeGodownDraft> = {}): AnkeGodownDraft {
  return {
    id: partial.id,
    name: partial.name ?? '',
    alias: partial.alias ?? '',
    parentGodownId: partial.parentGodownId ?? null,
    address: partial.address ?? '',
    siteCode: partial.siteCode ?? '',
    allowStorageOfMaterials: partial.allowStorageOfMaterials ?? true,
  };
}

/**
 * Creates or alters a Godown / Warehouse / Contract Site inside encrypted `masters.anke`.
 * Enforces F11 `enableMultiGodown`, RBAC, cycle prevention, unique naming, Maker-Checker,
 * and tamper-proof `edit_log.anke` recording.
 */
export async function saveGodownMaster(
  companyId: string,
  input: AnkeGodownDraft,
  options: GodownVaultOptions = {}
): Promise<AnkeGodownMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) {
    showToast(perm.reason, 'warning', 2000);
    return { success: false, error: perm.reason };
  }

  const f11 = await resolveF11Config(safeId, options);
  const multiGodownActive =
    typeof options.f11Override?.enableMultiGodown === 'boolean'
      ? options.f11Override.enableMultiGodown
      : f11.enableMultiGodown || isFeatureEnabled(safeId, 'enableMultiGodown');

  const { godowns, godownById } = await ensureDefaultMainLocationGodown(safeId, options);
  const existing = input.id ? godownById.get(input.id) : undefined;

  if (!multiGodownActive && (!existing || !existing.isSystemDefault)) {
    const err =
      'Multi-Godown is disabled in F11: Company Features. Enable "Multi-Godown / Warehouses" in F11 to create additional godowns or sites.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    const err = 'Godown / Warehouse name is required.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const duplicateName = godowns.find(
    (g) => normalizeKey(g.name) === normalizeKey(cleanName) && g.id !== existing?.id
  );
  if (duplicateName) {
    const err = `Godown "${cleanName}" already exists.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const cleanSiteCode = String(input.siteCode || '').trim().toUpperCase();
  if (cleanSiteCode) {
    const duplicateCode = godowns.find(
      (g) => g.siteCode && g.siteCode.toUpperCase() === cleanSiteCode && g.id !== existing?.id
    );
    if (duplicateCode) {
      const err = `Site Code "${cleanSiteCode}" is already assigned to "${duplicateCode.name}".`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
  }

  const requestedParentId =
    existing?.isSystemDefault || !input.parentGodownId
      ? null
      : godownById.has(input.parentGodownId)
        ? input.parentGodownId
        : null;

  // Prevent circular hierarchy
  if (existing && requestedParentId) {
    let cursor: string | null = requestedParentId;
    while (cursor) {
      if (cursor === existing.id) {
        const err = 'Circular Godown hierarchy is not allowed.';
        showToast(err, 'warning', 2000);
        return { success: false, error: err };
      }
      cursor = godownById.get(cursor)?.parentGodownId ?? null;
    }
  }

  // Prevent disabling storage on a godown that currently holds stock
  const allowStorage = existing?.isSystemDefault ? true : Boolean(input.allowStorageOfMaterials);
  if (existing && !allowStorage && existing.allowStorageOfMaterials) {
    const refs = await countGodownStockMovements(safeId, existing.id, options);
    if (refs.movementCount > 0) {
      const err = `Cannot disable material storage on "${existing.name}": ${refs.movementCount} stock movement(s) exist.`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err, blockedReferenceCount: refs.movementCount };
    }
  }

  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: Boolean(f11.enableMakerChecker),
  });
  const nowIso = new Date().toISOString();

  const savedGodown: AnkeGodownMaster = {
    id: existing?.id ?? generateId('gdn'),
    name: cleanName,
    alias: String(input.alias ?? '').trim(),
    parentGodownId: requestedParentId,
    parentGodownName: requestedParentId
      ? godownById.get(requestedParentId)?.name || PRIMARY_GODOWN_LABEL
      : PRIMARY_GODOWN_LABEL,
    address: String(input.address ?? '').trim(),
    siteCode: cleanSiteCode,
    allowStorageOfMaterials: allowStorage,
    isSystemDefault: existing?.isSystemDefault ?? false,
    approvalStatus,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextGodowns = resolveGodownParentNames(
    existing
      ? godowns.map((g) => (g.id === savedGodown.id ? savedGodown : g))
      : [...godowns, savedGodown]
  );

  await persistGodownsToVault(safeId, nextGodowns, options);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || role,
      role,
      entityType: 'GODOWN',
      entityId: savedGodown.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: savedGodown as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Godown "${savedGodown.name}"${
        savedGodown.siteCode ? ` (${savedGodown.siteCode})` : ''
      }${approvalStatus === 'PENDING_APPROVAL' ? ' [Pending Approval]' : ''}`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    approvalStatus === 'PENDING_APPROVAL'
      ? `Godown "${savedGodown.name}" submitted for approval.`
      : `Godown "${savedGodown.name}" saved.`,
    'success',
    2000
  );

  return { success: true, godown: savedGodown };
}

/**
 * Counts all child godowns, opening stock allocations, and voucher stock movements
 * referencing a godown to enforce Rule 11 deletion protection.
 */
export async function countGodownStockMovements(
  companyId: string,
  godownId: string,
  options: GodownVaultOptions = {}
): Promise<{
  childGodownCount: number;
  openingAllocationCount: number;
  voucherMovementCount: number;
  movementCount: number;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const { godowns } = await ensureDefaultMainLocationGodown(safeId, options);
  const childGodownCount = godowns.filter((g) => g.parentGodownId === godownId).length;

  let openingAllocationCount = 0;
  const invFile = await loadInventoryRaw(safeId, options);
  const rawItems = Array.isArray(invFile.stockItems) ? invFile.stockItems : [];
  for (const itemRaw of rawItems) {
    if (!itemRaw || typeof itemRaw !== 'object') continue;
    const item = itemRaw as Record<string, unknown>;
    const allocs = Array.isArray(item.openingGodownAllocations)
      ? (item.openingGodownAllocations as Array<Record<string, unknown>>)
      : [];
    if (allocs.length > 0) {
      for (const alloc of allocs) {
        const gId = String(alloc.godownId ?? '').trim();
        const qty = Number(alloc.qty ?? 0) || 0;
        if (gId === godownId && Math.abs(qty) > 0) {
          openingAllocationCount += 1;
        }
      }
    } else if (godownId === DEFAULT_MAIN_GODOWN_ID && Math.abs(Number(item.openingQty ?? 0) || 0) > 0) {
      openingAllocationCount += 1;
    }
  }

  let voucherMovementCount = 0;
  const fyList = await vault.listCompanyFyPartitions(safeId);
  for (const fy of fyList) {
    const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (!vFile || !Array.isArray(vFile.vouchers)) continue;
    for (const vRaw of vFile.vouchers) {
      if (!vRaw || typeof vRaw !== 'object') continue;
      const v = vRaw as Record<string, unknown>;
      if (Boolean(v.isCancelled)) continue;

      let touched =
        String(v.godownId ?? '') === godownId ||
        String(v.sourceGodownId ?? '') === godownId ||
        String(v.destinationGodownId ?? '') === godownId ||
        String(v.defaultGodownId ?? '') === godownId;

      if (!touched) {
        const arrays = [
          v.lines,
          v.items,
          v.sourceLines,
          v.destinationLines,
          v.verificationLines,
        ];
        for (const arr of arrays) {
          if (!Array.isArray(arr)) continue;
          for (const row of arr) {
            if (!row || typeof row !== 'object') continue;
            const rec = row as Record<string, unknown>;
            const lineGdn = String(rec.godownId ?? '').trim() || DEFAULT_MAIN_GODOWN_ID;
            if (lineGdn === godownId) {
              touched = true;
              break;
            }
          }
          if (touched) break;
        }
      }

      if (touched) voucherMovementCount += 1;
    }
  }

  return {
    childGodownCount,
    openingAllocationCount,
    voucherMovementCount,
    movementCount: openingAllocationCount + voucherMovementCount,
  };
}

/**
 * Deletes a Godown only if it is not `"Main Location"`, has no child godowns,
 * and has zero stock movements or opening allocations (Rule 11).
 */
export async function deleteGodownMaster(
  companyId: string,
  godownId: string,
  options: GodownVaultOptions = {}
): Promise<AnkeGodownMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) {
    showToast(perm.reason, 'warning', 2000);
    return { success: false, error: perm.reason };
  }

  const { godowns, godownById } = await ensureDefaultMainLocationGodown(safeId, options);
  const target = godownById.get(godownId);
  if (!target) {
    return { success: false, error: 'Godown not found.' };
  }

  if (target.isSystemDefault || target.id === DEFAULT_MAIN_GODOWN_ID) {
    const err = 'Default "Main Location" godown cannot be deleted.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const refs = await countGodownStockMovements(safeId, target.id, options);
  if (refs.childGodownCount > 0) {
    const err = `Cannot delete "${target.name}": ${refs.childGodownCount} sub-godown(s) exist underneath it.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err, blockedReferenceCount: refs.childGodownCount };
  }
  if (refs.movementCount > 0) {
    const err = `Deletion blocked (Rule 11): "${target.name}" has ${refs.movementCount} linked stock movement(s) or opening balance(s).`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err, blockedReferenceCount: refs.movementCount };
  }

  const nowIso = new Date().toISOString();
  const nextGodowns = godowns.filter((g) => g.id !== target.id);
  await persistGodownsToVault(safeId, nextGodowns, options);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || role,
      role,
      entityType: 'GODOWN',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: target as unknown as Record<string, unknown>,
      afterSnapshot: null,
      summary: `Deleted Godown "${target.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Godown "${target.name}" deleted.`, 'success', 2000);
  return { success: true, godown: target };
}

// ============================================================================
// 4. Live Item-Godown Stock Calculator (`getItemGodownStock` — Rules 17, 39, 40)
// ============================================================================

interface InternalStockEvent {
  date: string;
  sortOrder: number;
  createdAt: string;
  kind: 'INWARD' | 'OUTWARD' | 'PHYSICAL_SET';
  godownId: string;
  qty: number;
  rate: number;
  amount: number;
}

function resolveLineGodownId(
  line: Record<string, unknown>,
  voucher: Record<string, unknown>,
  godownById: Map<string, AnkeGodownMaster>,
  godownByName: Map<string, AnkeGodownMaster>
): string {
  const explicitId = String(line.godownId ?? voucher.godownId ?? '').trim();
  if (explicitId && godownById.has(explicitId)) return explicitId;
  const explicitName = String(line.godownName ?? voucher.godownName ?? '').trim();
  if (explicitName) {
    const byName = godownByName.get(normalizeKey(explicitName));
    if (byName) return byName.id;
  }
  return explicitId || DEFAULT_MAIN_GODOWN_ID;
}

/**
 * Computes exact live quantity and 0.01-precision valuation per godown for a given Stock Item
 * up to `asOfIsoDate` (inclusive), replaying opening balances, purchases, sales, credit/debit notes,
 * Stock Journals (`Alt+F7`), and Physical Stock Verifications (`Alt+F10`) in chronological order.
 */
export async function getItemGodownStock(
  companyId: string,
  itemId: string,
  godownId?: string,
  asOfIsoDate?: string,
  options: GodownVaultOptions = {}
): Promise<AnkeItemGodownStockResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const effectiveAsOf = normalizeIsoDateStrict(asOfIsoDate) ?? '9999-12-31';

  const [{ godowns, godownById }, invBundle] = await Promise.all([
    ensureDefaultMainLocationGodown(safeId, options),
    initializeDefaultInventoryMasters(safeId, {
      vault,
      accountingEngine: options.accountingEngine,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }),
  ]);

  const godownByName = new Map(godowns.map((g) => [normalizeKey(g.name), g]));
  const item =
    invBundle.itemById.get(itemId) ??
    invBundle.stockItems.find((s) => normalizeKey(s.name) === normalizeKey(itemId)) ??
    null;

  const targetItemId = item?.id ?? itemId;
  const targetItemNameKey = item ? normalizeKey(item.name) : normalizeKey(itemId);
  const fallbackCostRate =
    item && item.openingRate > 0
      ? roundToPaise(item.openingRate)
      : item && item.standardCostRate > 0
        ? roundToPaise(item.standardCostRate)
        : 0;

  interface MutableBucket {
    godownId: string;
    godownName: string;
    allowStorageOfMaterials: boolean;
    openingQty: number;
    inwardQty: number;
    outwardQty: number;
    adjustmentQty: number;
    qty: number;
    value: number;
    avgRate: number;
    movementCount: number;
  }

  const buckets = new Map<string, MutableBucket>();
  const ensureBucket = (gId: string): MutableBucket => {
    const cleanGdnId = gId || DEFAULT_MAIN_GODOWN_ID;
    const existing = buckets.get(cleanGdnId);
    if (existing) return existing;
    const master = godownById.get(cleanGdnId);
    const created: MutableBucket = {
      godownId: cleanGdnId,
      godownName: master?.name ?? (cleanGdnId === DEFAULT_MAIN_GODOWN_ID ? DEFAULT_MAIN_GODOWN_NAME : cleanGdnId),
      allowStorageOfMaterials: master?.allowStorageOfMaterials ?? true,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      adjustmentQty: 0,
      qty: 0,
      value: 0,
      avgRate: fallbackCostRate,
      movementCount: 0,
    };
    buckets.set(cleanGdnId, created);
    return created;
  };

  // Pre-register all company godowns so callers see complete location distribution
  for (const g of godowns) {
    ensureBucket(g.id);
  }

  // 1. Seed Opening Stock allocations
  if (item) {
    if (Array.isArray(item.openingGodownAllocations) && item.openingGodownAllocations.length > 0) {
      for (const alloc of item.openingGodownAllocations) {
        const qty = roundQty4(Number(alloc.qty) || 0);
        if (qty === 0) continue;
        const rate = roundToPaise(Number(alloc.rate) || fallbackCostRate);
        const val = roundToPaise(Number(alloc.value) || qty * rate);
        const b = ensureBucket(alloc.godownId || DEFAULT_MAIN_GODOWN_ID);
        b.openingQty = roundQty4(b.openingQty + qty);
        b.qty = roundQty4(b.qty + qty);
        b.value = roundToPaise(b.value + val);
        b.avgRate = b.qty > 0 ? roundToPaise(b.value / b.qty) : rate || b.avgRate;
      }
    } else if (item.openingQty !== 0) {
      const b = ensureBucket(DEFAULT_MAIN_GODOWN_ID);
      const qty = roundQty4(item.openingQty);
      const rate = roundToPaise(item.openingRate || fallbackCostRate);
      const val = roundToPaise(item.openingValue || qty * rate);
      b.openingQty = roundQty4(b.openingQty + qty);
      b.qty = roundQty4(b.qty + qty);
      b.value = roundToPaise(b.value + val);
      b.avgRate = b.qty > 0 ? roundToPaise(b.value / b.qty) : rate || b.avgRate;
    }
  }

  // 2. Collect stock events across all FY partitions up to `effectiveAsOf`
  const events: InternalStockEvent[] = [];
  const matchesTargetItem = (line: Record<string, unknown>): boolean => {
    const lId = String(line.itemId ?? line.stockItemId ?? '').trim();
    if (lId && lId === targetItemId) return true;
    const lName = normalizeKey(line.itemName ?? line.name ?? '');
    return Boolean(lName && lName === targetItemNameKey);
  };

  const fyList = await vault.listCompanyFyPartitions(safeId);
  for (const fy of fyList) {
    const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (!vFile || !Array.isArray(vFile.vouchers)) continue;

    for (const vRaw of vFile.vouchers) {
      if (!vRaw || typeof vRaw !== 'object') continue;
      const v = vRaw as Record<string, unknown>;
      if (isVoucherExcludedFromStock(v, options.excludeVoucherId)) continue;

      const vDate = normalizeIsoDateStrict(v.date) ?? '';
      if (!vDate || vDate > effectiveAsOf) continue;
      const createdAt = String(v.createdAt ?? v.updatedAt ?? vDate);
      const rawType = String(v.voucherType ?? v.noteType ?? v.type ?? '').toUpperCase();

      if (rawType === 'STOCK_JOURNAL' || rawType === 'MANUFACTURING_JOURNAL') {
        const srcLines = Array.isArray(v.sourceLines)
          ? (v.sourceLines as Array<Record<string, unknown>>)
          : [];
        for (const line of srcLines) {
          if (!line || typeof line !== 'object' || !matchesTargetItem(line)) continue;
          const qty = roundQty4(Math.abs(Number(line.qty ?? 0) || 0));
          if (qty <= 0) continue;
          const rate = roundToPaise(Number(line.rate ?? 0) || fallbackCostRate);
          const amount = roundToPaise(Number(line.amount ?? 0) || qty * rate);
          events.push({
            date: vDate,
            sortOrder: 20,
            createdAt,
            kind: 'OUTWARD',
            godownId: resolveLineGodownId(line, v, godownById, godownByName),
            qty,
            rate,
            amount,
          });
        }

        const dstLines = Array.isArray(v.destinationLines)
          ? (v.destinationLines as Array<Record<string, unknown>>)
          : [];
        for (const line of dstLines) {
          if (!line || typeof line !== 'object' || !matchesTargetItem(line)) continue;
          const qty = roundQty4(Math.abs(Number(line.qty ?? 0) || 0));
          if (qty <= 0) continue;
          const rate = roundToPaise(Number(line.rate ?? 0) || fallbackCostRate);
          const amount = roundToPaise(Number(line.amount ?? 0) || qty * rate);
          events.push({
            date: vDate,
            sortOrder: 25,
            createdAt,
            kind: 'INWARD',
            godownId: resolveLineGodownId(line, v, godownById, godownByName),
            qty,
            rate,
            amount,
          });
        }
        continue;
      }

      if (rawType === 'PHYSICAL_STOCK') {
        const verLines = Array.isArray(v.verificationLines)
          ? (v.verificationLines as Array<Record<string, unknown>>)
          : [];
        for (const line of verLines) {
          if (!line || typeof line !== 'object' || !matchesTargetItem(line)) continue;
          const physicalQty = roundQty4(Math.max(0, Number(line.physicalCountedQty ?? 0) || 0));
          const rate = roundToPaise(Number(line.unitRate ?? 0) || fallbackCostRate);
          events.push({
            date: vDate,
            sortOrder: 90,
            createdAt,
            kind: 'PHYSICAL_SET',
            godownId: resolveLineGodownId(line, v, godownById, godownByName),
            qty: physicalQty,
            rate,
            amount: roundToPaise(physicalQty * rate),
          });
        }
        continue;
      }

      const mode = String(v.invoiceMode ?? v.noteMode ?? '').toUpperCase();
      if (mode === 'ACCOUNTING_INVOICE' || mode === 'ACCOUNTING_NOTE') continue;

      const isInvoiceType =
        rawType === 'F8_SALES' || rawType === 'SALES' || rawType === 'F9_PURCHASE' || rawType === 'PURCHASE';
      if (
        isInvoiceType &&
        (v.stockAlreadyMovedByChallan === true ||
          Boolean(String(v.sourceChallanId ?? '').trim()) ||
          (Array.isArray(v.sourceChallanIds) && v.sourceChallanIds.length > 0))
      ) {
        continue;
      }

      const isInward =
        rawType.includes('PURCHASE') ||
        rawType.includes('CREDIT_NOTE') ||
        rawType.includes('RECEIPT_NOTE') ||
        rawType === 'REJECTION_IN';
      const isOutward =
        rawType.includes('SALES') ||
        rawType.includes('DEBIT_NOTE') ||
        rawType.includes('DELIVERY') ||
        rawType === 'REJECTION_OUT';
      if (!isInward && !isOutward) continue;

      const lines = Array.isArray(v.lines)
        ? (v.lines as Array<Record<string, unknown>>)
        : Array.isArray(v.items)
          ? (v.items as Array<Record<string, unknown>>)
          : [];
      for (const line of lines) {
        if (!line || typeof line !== 'object' || !matchesTargetItem(line)) continue;
        const qty = roundQty4(Math.abs(Number(line.actualQty ?? line.qty ?? line.quantity ?? 0) || 0));
        if (qty <= 0) continue;
        const rate = roundToPaise(Number(line.rate ?? 0) || fallbackCostRate);
        const amount = roundToPaise(Number(line.taxableAmount ?? line.amount ?? 0) || qty * rate);
        events.push({
          date: vDate,
          sortOrder: isInward ? 10 : 30,
          createdAt,
          kind: isInward ? 'INWARD' : 'OUTWARD',
          godownId: resolveLineGodownId(line, v, godownById, godownByName),
          qty,
          rate,
          amount,
        });
      }
    }
  }

  // 3. Replay chronologically so Physical Stock checkpoints & weighted average rates stay deterministic
  events.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });

  for (const ev of events) {
    const b = ensureBucket(ev.godownId);
    b.movementCount += 1;

    if (ev.kind === 'INWARD') {
      const nextQty = roundQty4(b.qty + ev.qty);
      const addedVal = ev.amount > 0 ? ev.amount : roundToPaise(ev.qty * (ev.rate || b.avgRate));
      const nextVal = roundToPaise(b.value + addedVal);
      b.inwardQty = roundQty4(b.inwardQty + ev.qty);
      b.qty = nextQty;
      b.value = nextVal;
      if (b.qty > 0) {
        b.avgRate = roundToPaise(Math.max(0, b.value) / b.qty);
      } else if (ev.rate > 0) {
        b.avgRate = ev.rate;
      }
    } else if (ev.kind === 'OUTWARD') {
      const unitCost = b.avgRate > 0 ? b.avgRate : ev.rate || fallbackCostRate;
      const outVal = roundToPaise(ev.qty * unitCost);
      b.outwardQty = roundQty4(b.outwardQty + ev.qty);
      b.qty = roundQty4(b.qty - ev.qty);
      b.value = roundToPaise(b.qty * unitCost);
      if (b.avgRate <= 0 && unitCost > 0) b.avgRate = unitCost;
      void outVal;
    } else {
      // PHYSICAL_SET: reconciles book qty to verified physical qty on the verification date
      const variance = roundQty4(ev.qty - b.qty);
      const unitCost = b.avgRate > 0 ? b.avgRate : ev.rate || fallbackCostRate;
      b.adjustmentQty = roundQty4(b.adjustmentQty + variance);
      b.qty = ev.qty;
      b.avgRate = unitCost;
      b.value = roundToPaise(b.qty * unitCost);
    }
  }

  const byGodown: AnkeGodownStockBucket[] = Array.from(buckets.values()).map((b) => ({
    godownId: b.godownId,
    godownName: b.godownName,
    allowStorageOfMaterials: b.allowStorageOfMaterials,
    openingQty: b.openingQty,
    inwardQty: b.inwardQty,
    outwardQty: b.outwardQty,
    adjustmentQty: b.adjustmentQty,
    closingQty: roundQty4(b.qty),
    avgRate: roundToPaise(b.avgRate),
    closingValue: roundToPaise(b.value),
    isNegative: b.qty < 0,
    movementCount: b.movementCount,
  }));

  const normalizedGodownFilter = godownId ? String(godownId).trim() : null;
  if (normalizedGodownFilter) {
    const matched = byGodown.find((b) => b.godownId === normalizedGodownFilter) ?? {
      godownId: normalizedGodownFilter,
      godownName: godownById.get(normalizedGodownFilter)?.name ?? normalizedGodownFilter,
      allowStorageOfMaterials: godownById.get(normalizedGodownFilter)?.allowStorageOfMaterials ?? true,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      adjustmentQty: 0,
      closingQty: 0,
      avgRate: fallbackCostRate,
      closingValue: 0,
      isNegative: false,
      movementCount: 0,
    };
    return {
      companyId: safeId,
      itemId: targetItemId,
      itemName: item?.name ?? itemId,
      unitSymbol: item?.unitSymbol ?? 'NOS',
      asOfIsoDate: effectiveAsOf === '9999-12-31' ? getLocalTodayIso() : effectiveAsOf,
      requestedGodownId: normalizedGodownFilter,
      quantity: matched.closingQty,
      value: matched.closingValue,
      avgRate: matched.avgRate,
      isNegative: matched.isNegative,
      byGodown,
    };
  }

  const totalQty = roundQty4(byGodown.reduce((acc, b) => acc + b.closingQty, 0));
  const totalVal = roundToPaise(byGodown.reduce((acc, b) => acc + b.closingValue, 0));
  const totalAvgRate = totalQty > 0 ? roundToPaise(totalVal / totalQty) : fallbackCostRate;

  return {
    companyId: safeId,
    itemId: targetItemId,
    itemName: item?.name ?? itemId,
    unitSymbol: item?.unitSymbol ?? 'NOS',
    asOfIsoDate: effectiveAsOf === '9999-12-31' ? getLocalTodayIso() : effectiveAsOf,
    requestedGodownId: null,
    quantity: totalQty,
    value: totalVal,
    avgRate: totalAvgRate,
    isNegative: totalQty < 0,
    byGodown,
  };
}

// ============================================================================
// 5. Alt+F7 Stock Journal Engine (Transfer & Wastage/Production — Rules 15, 28, 32, 40, 62)
// ============================================================================

export function createEmptyStockJournalLine(
  partial: Partial<AnkeStockJournalLine> = {}
): AnkeStockJournalLine {
  const qty = roundQty4(Math.max(0, Number(partial.qty ?? 0) || 0));
  const rate = roundToPaise(Math.max(0, Number(partial.rate ?? 0) || 0));
  return {
    id: partial.id || generateId('sjl'),
    itemId: partial.itemId ?? '',
    itemName: partial.itemName ?? '',
    unitSymbol: partial.unitSymbol ?? 'NOS',
    godownId: partial.godownId ?? DEFAULT_MAIN_GODOWN_ID,
    godownName: partial.godownName ?? DEFAULT_MAIN_GODOWN_NAME,
    batchNo: partial.batchNo ?? '',
    qty,
    rate,
    amount: roundToPaise(partial.amount ?? qty * rate),
    availableQtyHint: partial.availableQtyHint,
    exceedsAvailableStock: partial.exceedsAvailableStock,
  };
}

export function createEmptyStockJournalDraft(
  partial: Partial<AnkeStockJournalDraft> = {}
): AnkeStockJournalDraft {
  return {
    id: partial.id,
    voucherNo: partial.voucherNo ?? '',
    seriesId: partial.seriesId,
    date: partial.date ?? getLocalTodayIso(),
    mode: partial.mode ?? 'TRANSFER',
    destinationGodownId: partial.destinationGodownId ?? DEFAULT_MAIN_GODOWN_ID,
    destinationGodownName: partial.destinationGodownName ?? DEFAULT_MAIN_GODOWN_NAME,
    sourceLines:
      partial.sourceLines && partial.sourceLines.length > 0
        ? partial.sourceLines.map((l) => createEmptyStockJournalLine(l))
        : [createEmptyStockJournalLine()],
    destinationLines:
      partial.destinationLines && partial.destinationLines.length > 0
        ? partial.destinationLines.map((l) => createEmptyStockJournalLine(l))
        : [createEmptyStockJournalLine()],
    narration: partial.narration ?? '',
    voucherStatusTag: partial.voucherStatusTag ?? 'FINAL',
  };
}

/**
 * One-key `[T] Inter-Godown Transfer Mode` helper:
 * Auto-copies consumed source items, quantities, units, batches, and rates directly into
 * the Destination (Inward) pane using the chosen Destination Godown.
 */
export function applyInterGodownTransferSync(
  draft: AnkeStockJournalDraft,
  destinationGodown?: { id: string; name: string }
): AnkeStockJournalDraft {
  const destId = destinationGodown?.id || draft.destinationGodownId || DEFAULT_MAIN_GODOWN_ID;
  const destName = destinationGodown?.name || draft.destinationGodownName || DEFAULT_MAIN_GODOWN_NAME;

  const syncedDestination: AnkeStockJournalLine[] = draft.sourceLines
    .filter((line) => line.itemId.trim().length > 0 && line.qty > 0)
    .map((line) => {
      const amt = roundToPaise(line.qty * line.rate);
      return createEmptyStockJournalLine({
        itemId: line.itemId,
        itemName: line.itemName,
        unitSymbol: line.unitSymbol,
        godownId: destId,
        godownName: destName,
        batchNo: line.batchNo,
        qty: line.qty,
        rate: line.rate,
        amount: amt,
      });
    });

  return {
    ...draft,
    mode: 'TRANSFER',
    destinationGodownId: destId,
    destinationGodownName: destName,
    destinationLines:
      syncedDestination.length > 0
        ? syncedDestination
        : [createEmptyStockJournalLine({ godownId: destId, godownName: destName })],
  };
}

/**
 * Evaluates Stock Journal totals, balance status, and godown stock shortage warnings.
 */
export function evaluateStockJournalDraft(
  draft: AnkeStockJournalDraft,
  availableByItemGodown: Map<string, number> = new Map()
): AnkeStockJournalSummary {
  const validSource = draft.sourceLines.filter((l) => l.itemId && l.qty > 0);
  const validDest = draft.destinationLines.filter((l) => l.itemId && l.qty > 0);

  const totalOutwardQty = roundQty4(validSource.reduce((acc, l) => acc + l.qty, 0));
  const totalOutwardValue = roundToPaise(
    validSource.reduce((acc, l) => acc + roundToPaise(l.qty * l.rate), 0)
  );
  const totalInwardQty = roundQty4(validDest.reduce((acc, l) => acc + l.qty, 0));
  const totalInwardValue = roundToPaise(
    validDest.reduce((acc, l) => acc + roundToPaise(l.qty * l.rate), 0)
  );

  // Aggregate outward demand per (itemId::godownId) to detect combined shortage cleanly
  const cumulativeRequested = new Map<string, number>();
  const shortageWarnings: AnkeStockJournalShortageWarning[] = [];

  for (const line of validSource) {
    const key = `${line.itemId}::${line.godownId || DEFAULT_MAIN_GODOWN_ID}`;
    const nextReq = roundQty4((cumulativeRequested.get(key) ?? 0) + line.qty);
    cumulativeRequested.set(key, nextReq);

    if (availableByItemGodown.has(key)) {
      const avail = roundQty4(availableByItemGodown.get(key) ?? 0);
      if (nextReq > avail) {
        const shortfall = roundQty4(nextReq - avail);
        shortageWarnings.push({
          lineId: line.id,
          itemId: line.itemId,
          itemName: line.itemName,
          godownId: line.godownId || DEFAULT_MAIN_GODOWN_ID,
          godownName: line.godownName || DEFAULT_MAIN_GODOWN_NAME,
          requestedQty: nextReq,
          availableQty: avail,
          shortfallQty: shortfall,
          message: `Outward qty (${formatQtyDisplay(nextReq)} ${line.unitSymbol}) for "${line.itemName}" exceeds available stock (${formatQtyDisplay(avail)} ${line.unitSymbol}) in ${line.godownName || DEFAULT_MAIN_GODOWN_NAME} by ${formatQtyDisplay(shortfall)}.`,
        });
      }
    }
  }

  const netVarianceQty = roundQty4(totalInwardQty - totalOutwardQty);
  const netVarianceValue = roundToPaise(totalInwardValue - totalOutwardValue);
  const isBalancedTransfer =
    draft.mode === 'TRANSFER' &&
    validSource.length > 0 &&
    validDest.length > 0 &&
    Math.abs(netVarianceQty) < 1e-6 &&
    Math.abs(netVarianceValue) < 0.01;

  return {
    totalOutwardQty,
    totalOutwardValue,
    totalInwardQty,
    totalInwardValue,
    netVarianceQty,
    netVarianceValue,
    isBalancedTransfer,
    shortageWarnings,
  };
}

/**
 * Validates and persists an `Alt+F7: Stock Journal` voucher into encrypted `vouchers_YYYY_YY.anke`.
 * Enforces RBAC, Date Lock (Rule 32), Voucher Numbering (Rule 28), Maker-Checker & Edit Log (Rule 62).
 */
export async function saveStockJournalVoucher(
  companyId: string,
  draftInput: AnkeStockJournalDraft,
  options: GodownVaultOptions = {}
): Promise<AnkeStockJournalSaveResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const isAlteration = Boolean(draftInput.id);

  const permKey = isAlteration ? 'canAlterVouchers' : 'canCreateVouchers';
  const perm = checkRolePermission(safeId, permKey, { role, securityConfig: secCfg });
  if (!perm.allowed) {
    showToast(perm.reason, 'warning', 2000);
    return { success: false, error: perm.reason };
  }

  const normalizedDate = normalizeIsoDateStrict(draftInput.date);
  if (!normalizedDate) {
    const err = 'Enter a valid Stock Journal date (YYYY-MM-DD).';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  // Rule 32: GST/ITR Period Lock Date & Staff Backdate Guard
  const lockCheck = validateVoucherDateLock(safeId, normalizedDate, role, {
    securityConfig: secCfg,
    operation: isAlteration ? 'alter' : 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    showToastOnBlock: true,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      error: lockCheck.message,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  const [{ godownById }, invBundle, f11] = await Promise.all([
    ensureDefaultMainLocationGodown(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
    resolveF11Config(safeId, options),
  ]);

  let workingDraft: AnkeStockJournalDraft = {
    ...draftInput,
    date: normalizedDate,
  };
  if (workingDraft.mode === 'TRANSFER') {
    const destGdn = godownById.get(workingDraft.destinationGodownId);
    workingDraft = applyInterGodownTransferSync(workingDraft, destGdn
      ? { id: destGdn.id, name: destGdn.name }
      : {
          id: workingDraft.destinationGodownId || DEFAULT_MAIN_GODOWN_ID,
          name: workingDraft.destinationGodownName || DEFAULT_MAIN_GODOWN_NAME,
        });
  }

  const cleanSource: AnkeStockJournalLine[] = workingDraft.sourceLines
    .filter((l) => l.itemId && l.qty > 0)
    .map((l) => {
      const item = invBundle.itemById.get(l.itemId);
      const gdn = godownById.get(l.godownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
      const qty = roundQty4(Math.max(0, l.qty));
      const rate = roundToPaise(Math.max(0, l.rate || item?.standardCostRate || 0));
      return createEmptyStockJournalLine({
        ...l,
        itemId: item?.id ?? l.itemId,
        itemName: item?.name ?? l.itemName,
        unitSymbol: item?.unitSymbol ?? l.unitSymbol,
        godownId: gdn.id,
        godownName: gdn.name,
        qty,
        rate,
        amount: roundToPaise(qty * rate),
      });
    });

  const cleanDest: AnkeStockJournalLine[] = workingDraft.destinationLines
    .filter((l) => l.itemId && l.qty > 0)
    .map((l) => {
      const item = invBundle.itemById.get(l.itemId);
      const gdn = godownById.get(l.godownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
      const qty = roundQty4(Math.max(0, l.qty));
      const rate = roundToPaise(Math.max(0, l.rate || item?.standardCostRate || 0));
      return createEmptyStockJournalLine({
        ...l,
        itemId: item?.id ?? l.itemId,
        itemName: item?.name ?? l.itemName,
        unitSymbol: item?.unitSymbol ?? l.unitSymbol,
        godownId: gdn.id,
        godownName: gdn.name,
        qty,
        rate,
        amount: roundToPaise(qty * rate),
      });
    });

  if (cleanSource.length === 0 && cleanDest.length === 0) {
    const err = 'Add at least one Source (Consumption) or Destination (Production) stock item row.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  // Validate storage permission on referenced godowns
  for (const line of [...cleanSource, ...cleanDest]) {
    const gdn = godownById.get(line.godownId);
    if (gdn && !gdn.allowStorageOfMaterials) {
      const err = `Godown "${gdn.name}" does not allow storage of materials.`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
  }

  // In Transfer Mode, block transferring from a godown into the exact same godown
  if (workingDraft.mode === 'TRANSFER') {
    for (const src of cleanSource) {
      if (src.godownId === workingDraft.destinationGodownId) {
        const err = `Inter-Godown Transfer requires a different Destination Godown than "${src.godownName}".`;
        showToast(err, 'warning', 2000);
        return { success: false, error: err };
      }
    }
  }

  // Compute live available stock for every source (item, godown) pair (Rule 14/15 warning)
  const availMap = new Map<string, number>();
  const checkedItemIds = new Set<string>(cleanSource.map((l) => l.itemId));
  for (const itemId of checkedItemIds) {
    const stock = await getItemGodownStock(safeId, itemId, undefined, normalizedDate, {
      ...options,
      excludeVoucherId: workingDraft.id,
    });
    for (const bucket of stock.byGodown) {
      availMap.set(`${itemId}::${bucket.godownId}`, bucket.closingQty);
    }
  }

  const annotatedSource = cleanSource.map((line) => {
    const avail = availMap.get(`${line.itemId}::${line.godownId}`) ?? 0;
    return {
      ...line,
      availableQtyHint: avail,
      exceedsAvailableStock: line.qty > avail,
    };
  });

  const summary = evaluateStockJournalDraft(
    { ...workingDraft, sourceLines: annotatedSource, destinationLines: cleanDest },
    availMap
  );

  // Rule 28: Voucher Numbering
  const fyInfo = resolveIndianFyFromIsoDate(normalizedDate);
  const fyKey = fyInfo.fyKey;
  const voucherId = workingDraft.id || generateId('sjv');
  let finalVoucherNo = String(workingDraft.voucherNo || '').trim();
  let finalSeriesId = workingDraft.seriesId;

  if (!isAlteration) {
    const preview = await generateNextVoucherNumber(safeId, 'STOCK_JOURNAL', normalizedDate, {
      seriesId: finalSeriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    finalSeriesId = preview.seriesId;
    const committed = await commitVoucherNumber(safeId, 'STOCK_JOURNAL', normalizedDate, {
      seriesId: preview.seriesId,
      voucherNumber: finalVoucherNo || preview.voucherNumber,
      voucherId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (!committed.committed) {
      const err = committed.error || 'Failed to allocate Stock Journal voucher number.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    finalVoucherNo = committed.voucherNumber;
  } else if (!finalVoucherNo) {
    const preview = await generateNextVoucherNumber(safeId, 'STOCK_JOURNAL', normalizedDate, {
      seriesId: finalSeriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    finalVoucherNo = preview.voucherNumber;
  }

  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: Boolean(f11.enableMakerChecker),
  });

  const nowIso = new Date().toISOString();
  const existingVFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const existingList = Array.isArray(existingVFile?.vouchers) ? existingVFile.vouchers : [];
  const beforeRecord = existingList.find((v) => String((v as Record<string, unknown>).id) === voucherId) as
    | Record<string, unknown>
    | undefined;

  const statusTag = workingDraft.voucherStatusTag ?? 'FINAL';
  const record: AnkeStockJournalVoucherRecord = {
    id: voucherId,
    voucherType: 'STOCK_JOURNAL',
    voucherNo: finalVoucherNo,
    seriesId: finalSeriesId,
    date: normalizedDate,
    fyKey,
    mode: workingDraft.mode,
    isInterGodownTransfer: workingDraft.mode === 'TRANSFER',
    destinationGodownId: workingDraft.destinationGodownId,
    destinationGodownName: workingDraft.destinationGodownName,
    sourceLines: annotatedSource,
    destinationLines: cleanDest,
    totalOutwardQty: summary.totalOutwardQty,
    totalOutwardValue: summary.totalOutwardValue,
    totalInwardQty: summary.totalInwardQty,
    totalInwardValue: summary.totalInwardValue,
    netVarianceQty: summary.netVarianceQty,
    netVarianceValue: summary.netVarianceValue,
    shortageWarnings: summary.shortageWarnings,
    narration: String(workingDraft.narration || '').trim(),
    voucherStatusTag: statusTag,
    isOptional: statusTag === 'OPTIONAL',
    isMemorandum: statusTag === 'MEMORANDUM',
    isCancelled: false,
    approvalStatus,
    createdBy: String(beforeRecord?.createdBy ?? options.userName ?? role),
    createdAt: String(beforeRecord?.createdAt ?? nowIso),
    updatedAt: nowIso,
    totalAmount: Math.max(summary.totalOutwardValue, summary.totalInwardValue),
    entries: [],
  };

  const nextVouchers = beforeRecord
    ? existingList.map((v) =>
        String((v as Record<string, unknown>).id) === voucherId
          ? (record as unknown as Record<string, unknown>)
          : v
      )
    : [...existingList, record as unknown as Record<string, unknown>];

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fyKey,
      vouchers: nextVouchers,
      billReferences: Array.isArray(existingVFile?.billReferences) ? existingVFile.billReferences : [],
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
      userName: options.userName || role,
      role,
      entityType: 'STOCK_JOURNAL',
      entityId: record.id,
      action: beforeRecord ? 'ALTER' : 'CREATE',
      beforeSnapshot: beforeRecord ?? null,
      afterSnapshot: record as unknown as Record<string, unknown>,
      summary: `${beforeRecord ? 'Altered' : 'Posted'} Stock Journal ${record.voucherNo} (${
        record.isInterGodownTransfer ? 'Inter-Godown Transfer' : 'Consumption / Adjustment'
      }; Out: ${formatQtyDisplay(record.totalOutwardQty)}, In: ${formatQtyDisplay(record.totalInwardQty)})${
        approvalStatus === 'PENDING_APPROVAL' ? ' [Pending Approval]' : ''
      }`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    approvalStatus === 'PENDING_APPROVAL'
      ? `Stock Journal ${record.voucherNo} saved for approval.`
      : summary.shortageWarnings.length > 0
        ? `Stock Journal ${record.voucherNo} saved with ${summary.shortageWarnings.length} negative stock warning(s).`
        : `Stock Journal ${record.voucherNo} saved.`,
    summary.shortageWarnings.length > 0 ? 'warning' : 'success',
    2000
  );

  return {
    success: true,
    voucher: record,
    shortageWarnings: summary.shortageWarnings,
  };
}

// ============================================================================
// 6. Alt+F10 Physical Stock Verification Engine (Rules 28, 32, 40, 45, 62, 100)
// ============================================================================

/**
 * Pure exact calculator for Physical Stock Variance and 0.01-precision valuation impact.
 */
export function computePhysicalStockVariance(
  bookQty: number,
  physicalCountedQty: number,
  unitRate: number
): AnkePhysicalVarianceResult {
  const safeBook = roundQty4(Number(bookQty) || 0);
  const safePhys = roundQty4(Math.max(0, Number(physicalCountedQty) || 0));
  const safeRate = roundToPaise(Math.max(0, Number(unitRate) || 0));
  const varianceQty = roundQty4(safePhys - safeBook);
  const bookValue = roundToPaise(safeBook * safeRate);
  const physicalValue = roundToPaise(safePhys * safeRate);
  const varianceValue = roundToPaise(physicalValue - bookValue);
  const varianceType: AnkePhysicalVarianceType =
    varianceQty > 0 ? 'SURPLUS' : varianceQty < 0 ? 'SHORTAGE' : 'MATCHED';

  return {
    bookQty: safeBook,
    physicalCountedQty: safePhys,
    varianceQty,
    unitRate: safeRate,
    bookValue,
    physicalValue,
    varianceValue,
    varianceType,
  };
}

export function createEmptyPhysicalStockLine(
  partial: Partial<AnkePhysicalStockLine> = {}
): AnkePhysicalStockLine {
  const calc = computePhysicalStockVariance(
    partial.bookQty ?? 0,
    partial.physicalCountedQty ?? 0,
    partial.unitRate ?? 0
  );
  return {
    id: partial.id || generateId('psl'),
    godownId: partial.godownId ?? DEFAULT_MAIN_GODOWN_ID,
    godownName: partial.godownName ?? DEFAULT_MAIN_GODOWN_NAME,
    itemId: partial.itemId ?? '',
    itemName: partial.itemName ?? '',
    unitSymbol: partial.unitSymbol ?? 'NOS',
    ...calc,
  };
}

export function createEmptyPhysicalStockDraft(
  partial: Partial<AnkePhysicalStockDraft> = {}
): AnkePhysicalStockDraft {
  const defGdnId = partial.defaultGodownId ?? DEFAULT_MAIN_GODOWN_ID;
  const defGdnName = partial.defaultGodownName ?? DEFAULT_MAIN_GODOWN_NAME;
  return {
    id: partial.id,
    voucherNo: partial.voucherNo ?? '',
    seriesId: partial.seriesId,
    date: partial.date ?? getLocalTodayIso(),
    defaultGodownId: defGdnId,
    defaultGodownName: defGdnName,
    verificationLines:
      partial.verificationLines && partial.verificationLines.length > 0
        ? partial.verificationLines.map((l) => createEmptyPhysicalStockLine(l))
        : [createEmptyPhysicalStockLine({ godownId: defGdnId, godownName: defGdnName })],
    narration: partial.narration ?? '',
    voucherStatusTag: partial.voucherStatusTag ?? 'FINAL',
  };
}

/**
 * Validates and posts an audited `Alt+F10: Physical Stock Verification` reconciliation voucher
 * into encrypted `vouchers_YYYY_YY.anke` and `edit_log.anke`.
 */
export async function savePhysicalStockVoucher(
  companyId: string,
  draftInput: AnkePhysicalStockDraft,
  options: GodownVaultOptions = {}
): Promise<AnkePhysicalStockSaveResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const isAlteration = Boolean(draftInput.id);

  const permKey = isAlteration ? 'canAlterVouchers' : 'canCreateVouchers';
  const perm = checkRolePermission(safeId, permKey, { role, securityConfig: secCfg });
  if (!perm.allowed) {
    showToast(perm.reason, 'warning', 2000);
    return { success: false, error: perm.reason };
  }

  const normalizedDate = normalizeIsoDateStrict(draftInput.date);
  if (!normalizedDate) {
    const err = 'Enter a valid Physical Stock verification date (YYYY-MM-DD).';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  // Rule 32: GST/ITR Period Lock Date & Staff Backdate Guard
  const lockCheck = validateVoucherDateLock(safeId, normalizedDate, role, {
    securityConfig: secCfg,
    operation: isAlteration ? 'alter' : 'create',
    ownerPinOverrideVerified: options.ownerPinOverrideVerified,
    referenceTodayIso: options.referenceTodayIso,
    showToastOnBlock: true,
  });
  if (!lockCheck.allowed) {
    return {
      success: false,
      error: lockCheck.message,
      requiresOwnerPinOverride: lockCheck.requiresOwnerPinOverride,
    };
  }

  const [{ godownById }, invBundle, f11] = await Promise.all([
    ensureDefaultMainLocationGodown(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
    resolveF11Config(safeId, options),
  ]);

  const populatedLines = draftInput.verificationLines.filter((l) => l.itemId.trim().length > 0);
  if (populatedLines.length === 0) {
    const err = 'Select at least one Stock Item to verify physical stock.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const verifiedLines: AnkePhysicalStockLine[] = [];
  for (const rawLine of populatedLines) {
    if (Number(rawLine.physicalCountedQty) < 0) {
      const err = `Physical counted quantity cannot be negative for "${rawLine.itemName}".`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    const item = invBundle.itemById.get(rawLine.itemId);
    const gdn = godownById.get(rawLine.godownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
    if (!gdn.allowStorageOfMaterials) {
      const err = `Godown "${gdn.name}" does not allow storage of materials.`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }

    const liveStock = await getItemGodownStock(
      safeId,
      item?.id ?? rawLine.itemId,
      gdn.id,
      normalizedDate,
      { ...options, excludeVoucherId: draftInput.id }
    );
    const rate =
      rawLine.unitRate > 0
        ? roundToPaise(rawLine.unitRate)
        : liveStock.avgRate > 0
          ? liveStock.avgRate
          : roundToPaise(item?.standardCostRate ?? 0);

    const calc = computePhysicalStockVariance(
      liveStock.quantity,
      rawLine.physicalCountedQty,
      rate
    );
    verifiedLines.push({
      id: rawLine.id || generateId('psl'),
      godownId: gdn.id,
      godownName: gdn.name,
      itemId: item?.id ?? rawLine.itemId,
      itemName: item?.name ?? rawLine.itemName,
      unitSymbol: item?.unitSymbol ?? rawLine.unitSymbol,
      ...calc,
    });
  }

  const fyKey = resolveIndianFyFromIsoDate(normalizedDate).fyKey;
  const voucherId = draftInput.id || generateId('psv');
  let finalVoucherNo = String(draftInput.voucherNo || '').trim();
  let finalSeriesId = draftInput.seriesId;

  if (!isAlteration) {
    const preview = await generateNextVoucherNumber(safeId, 'PHYSICAL_STOCK', normalizedDate, {
      seriesId: finalSeriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    finalSeriesId = preview.seriesId;
    const committed = await commitVoucherNumber(safeId, 'PHYSICAL_STOCK', normalizedDate, {
      seriesId: preview.seriesId,
      voucherNumber: finalVoucherNo || preview.voucherNumber,
      voucherId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (!committed.committed) {
      const err = committed.error || 'Failed to allocate Physical Stock voucher number.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    finalVoucherNo = committed.voucherNumber;
  } else if (!finalVoucherNo) {
    const preview = await generateNextVoucherNumber(safeId, 'PHYSICAL_STOCK', normalizedDate, {
      seriesId: finalSeriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    finalVoucherNo = preview.voucherNumber;
  }

  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: Boolean(f11.enableMakerChecker),
  });

  const totalBookQty = roundQty4(verifiedLines.reduce((acc, l) => acc + l.bookQty, 0));
  const totalPhysicalQty = roundQty4(verifiedLines.reduce((acc, l) => acc + l.physicalCountedQty, 0));
  const netVarianceQty = roundQty4(verifiedLines.reduce((acc, l) => acc + l.varianceQty, 0));
  const totalBookValue = roundToPaise(verifiedLines.reduce((acc, l) => acc + l.bookValue, 0));
  const totalPhysicalValue = roundToPaise(verifiedLines.reduce((acc, l) => acc + l.physicalValue, 0));
  const netVarianceValue = roundToPaise(verifiedLines.reduce((acc, l) => acc + l.varianceValue, 0));

  const nowIso = new Date().toISOString();
  const existingVFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const existingList = Array.isArray(existingVFile?.vouchers) ? existingVFile.vouchers : [];
  const beforeRecord = existingList.find((v) => String((v as Record<string, unknown>).id) === voucherId) as
    | Record<string, unknown>
    | undefined;

  const defGdn = godownById.get(draftInput.defaultGodownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
  const statusTag = draftInput.voucherStatusTag ?? 'FINAL';

  const record: AnkePhysicalStockVoucherRecord = {
    id: voucherId,
    voucherType: 'PHYSICAL_STOCK',
    voucherNo: finalVoucherNo,
    seriesId: finalSeriesId,
    date: normalizedDate,
    fyKey,
    defaultGodownId: defGdn.id,
    defaultGodownName: defGdn.name,
    verificationLines: verifiedLines,
    totalBookQty,
    totalPhysicalQty,
    netVarianceQty,
    totalBookValue,
    totalPhysicalValue,
    netVarianceValue,
    narration: String(draftInput.narration || '').trim(),
    voucherStatusTag: statusTag,
    isOptional: statusTag === 'OPTIONAL',
    isMemorandum: statusTag === 'MEMORANDUM',
    isCancelled: false,
    approvalStatus,
    createdBy: String(beforeRecord?.createdBy ?? options.userName ?? role),
    createdAt: String(beforeRecord?.createdAt ?? nowIso),
    updatedAt: nowIso,
    totalAmount: Math.abs(netVarianceValue),
    entries: [],
  };

  const nextVouchers = beforeRecord
    ? existingList.map((v) =>
        String((v as Record<string, unknown>).id) === voucherId
          ? (record as unknown as Record<string, unknown>)
          : v
      )
    : [...existingList, record as unknown as Record<string, unknown>];

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fyKey,
      vouchers: nextVouchers,
      billReferences: Array.isArray(existingVFile?.billReferences) ? existingVFile.billReferences : [],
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
      userName: options.userName || role,
      role,
      entityType: 'PHYSICAL_STOCK',
      entityId: record.id,
      action: beforeRecord ? 'ALTER' : 'CREATE',
      beforeSnapshot: beforeRecord ?? null,
      afterSnapshot: record as unknown as Record<string, unknown>,
      summary: `${beforeRecord ? 'Altered' : 'Posted'} Physical Stock Verification ${record.voucherNo} (${
        verifiedLines.length
      } item(s), Net Qty Variance: ${netVarianceQty >= 0 ? '+' : ''}${formatQtyDisplay(
        netVarianceQty
      )}, Value Impact: ${formatInrAmount(netVarianceValue)})${
        approvalStatus === 'PENDING_APPROVAL' ? ' [Pending Approval]' : ''
      }`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    approvalStatus === 'PENDING_APPROVAL'
      ? `Physical Stock ${record.voucherNo} submitted for approval.`
      : `Physical Stock ${record.voucherNo} reconciled (Impact: ${formatInrAmount(netVarianceValue)}).`,
    'success',
    2000
  );

  return { success: true, voucher: record };
}

// ============================================================================
// 7. Pure HTML Renderers (XSS-Safe, Matte Ivory 60-30-10, Rule 91 & Rule 100)
// ============================================================================

export function renderGodownMasterFormHtml(params: {
  draft: AnkeGodownDraft;
  godowns: readonly AnkeGodownMaster[];
  multiGodownEnabled: boolean;
  isAlteration: boolean;
}): string {
  const { draft, godowns, multiGodownEnabled, isAlteration } = params;
  const parentName = draft.parentGodownId
    ? godowns.find((g) => g.id === draft.parentGodownId)?.name || PRIMARY_GODOWN_LABEL
    : PRIMARY_GODOWN_LABEL;

  const rowsHtml = godowns
    .map((g) => {
      const storageLabel = g.allowStorageOfMaterials ? 'Storage Enabled' : 'Group / Non-Storage';
      return `
        <tr data-gdn-row-id="${escapeAnkeHtml(g.id)}">
          <td><strong>${escapeAnkeHtml(g.name)}</strong>${
            g.isSystemDefault ? ' <span class="anke-gdn-card-meta">· Default</span>' : ''
          }</td>
          <td>${escapeAnkeHtml(g.parentGodownName || PRIMARY_GODOWN_LABEL)}</td>
          <td class="anke-num">${escapeAnkeHtml(g.siteCode || '—')}</td>
          <td>${escapeAnkeHtml(g.address || '—')}</td>
          <td>${escapeAnkeHtml(storageLabel)}</td>
          <td class="is-right">
            <button type="button" class="anke-btn anke-btn-secondary" data-gdn-action="alter" data-gdn-id="${escapeAnkeHtml(g.id)}">Alter</button>
            ${
              g.isSystemDefault
                ? ''
                : `<button type="button" class="anke-btn anke-btn-secondary" data-gdn-action="delete" data-gdn-id="${escapeAnkeHtml(g.id)}">Delete</button>`
            }
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="anke-gdn-screen">
      ${
        !multiGodownEnabled
          ? `<div class="anke-gdn-notice" role="status">
              <strong>Multi-Godown is currently disabled in F11: Company Features.</strong>
              All stock defaults to <strong>${escapeAnkeHtml(DEFAULT_MAIN_GODOWN_NAME)}</strong>.
              Enable <em>Multi-Godown / Warehouses</em> in F11 to create hierarchical warehouses, depots, or contract sites.
            </div>`
          : ''
      }
      <section class="anke-gdn-card">
        <div class="anke-gdn-card-head">
          <h2 class="anke-gdn-card-title">${isAlteration ? 'Alter Godown / Warehouse / Site' : 'Create Godown / Warehouse / Site'}</h2>
          <span class="anke-gdn-card-meta">${escapeAnkeHtml(String(godowns.length))} location(s) configured</span>
        </div>
        <div class="anke-gdn-form-body">
          <div class="anke-gdn-grid-3">
            <div class="anke-gdn-field">
              <label class="anke-gdn-label" for="anke-gdn-name">Godown / Site Name</label>
              <input
                id="anke-gdn-name"
                type="text"
                class="anke-gdn-input"
                data-gdn-field="name"
                value="${escapeAnkeHtml(draft.name)}"
                placeholder="e.g., Surat GIDC Warehouse"
                ${!multiGodownEnabled && !isAlteration ? 'disabled' : ''}
              />
            </div>
            <div class="anke-gdn-field">
              <label class="anke-gdn-label" for="anke-gdn-parent">Under Parent Godown</label>
              <input
                id="anke-gdn-parent"
                type="text"
                class="anke-gdn-input"
                data-gdn-lookup="parent"
                value="${escapeAnkeHtml(parentName)}"
                readonly
                placeholder="Press Enter or click to select"
                ${!multiGodownEnabled ? 'disabled' : ''}
              />
            </div>
            <div class="anke-gdn-field">
              <label class="anke-gdn-label" for="anke-gdn-code">Site Code / Alias</label>
              <input
                id="anke-gdn-code"
                type="text"
                class="anke-gdn-input"
                data-gdn-field="siteCode"
                value="${escapeAnkeHtml(draft.siteCode)}"
                placeholder="e.g., SRT-WH01"
                ${!multiGodownEnabled && !isAlteration ? 'disabled' : ''}
              />
            </div>
          </div>
          <div class="anke-gdn-grid-2">
            <div class="anke-gdn-field">
              <label class="anke-gdn-label" for="anke-gdn-address">Address / Site Location</label>
              <input
                id="anke-gdn-address"
                type="text"
                class="anke-gdn-input"
                data-gdn-field="address"
                value="${escapeAnkeHtml(draft.address)}"
                placeholder="Plot No., Industrial Estate, City, State"
                ${!multiGodownEnabled && !isAlteration ? 'disabled' : ''}
              />
            </div>
            <div class="anke-gdn-field">
              <span class="anke-gdn-label">Material Storage Policy</span>
              <label class="anke-gdn-toggle-row" for="anke-gdn-storage">
                <span>Allow Storage of Materials in this Godown</span>
                <input
                  id="anke-gdn-storage"
                  type="checkbox"
                  data-gdn-field="allowStorageOfMaterials"
                  ${draft.allowStorageOfMaterials ? 'checked' : ''}
                  ${!multiGodownEnabled ? 'disabled' : ''}
                />
              </label>
            </div>
          </div>
        </div>
      </section>

      <section class="anke-gdn-card">
        <div class="anke-gdn-card-head">
          <h3 class="anke-gdn-card-title">Configured Godowns &amp; Contract Sites</h3>
          <span class="anke-gdn-card-meta">Rule 11 Deletion Guard Active</span>
        </div>
        <div class="anke-sj-pane-table-wrap">
          <table class="anke-gdn-list-table">
            <thead>
              <tr>
                <th>Godown / Site</th>
                <th>Under</th>
                <th>Site Code</th>
                <th>Address</th>
                <th>Storage</th>
                <th class="is-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export function renderStockJournalScreenHtml(params: {
  draft: AnkeStockJournalDraft;
  summary: AnkeStockJournalSummary;
  isAlteration: boolean;
}): string {
  const { draft, summary, isAlteration } = params;
  const isTransfer = draft.mode === 'TRANSFER';

  const renderLines = (side: 'source' | 'destination', lines: readonly AnkeStockJournalLine[]) =>
    lines
      .map((line, idx) => {
        const warn = side === 'source' && line.exceedsAvailableStock;
        return `
          <tr class="${warn ? 'anke-sj-row-warn' : ''}" data-sj-side="${side}" data-sj-idx="${idx}">
            <td>
              <input
                type="text"
                class="anke-sj-input"
                data-sj-lookup="item"
                data-sj-side="${side}"
                data-sj-idx="${idx}"
                value="${escapeAnkeHtml(line.itemName)}"
                placeholder="Select Item (Enter / Type)"
                ${side === 'destination' && isTransfer ? 'readonly' : ''}
              />
              ${
                warn
                  ? `<span class="anke-sj-shortage-note">Warning: Exceeds available stock (${escapeAnkeHtml(formatQtyDisplay(line.availableQtyHint ?? 0))} ${escapeAnkeHtml(line.unitSymbol)})</span>`
                  : ''
              }
            </td>
            <td>
              <input
                type="text"
                class="anke-sj-input"
                data-sj-lookup="godown"
                data-sj-side="${side}"
                data-sj-idx="${idx}"
                value="${escapeAnkeHtml(line.godownName)}"
                readonly
              />
            </td>
            <td class="is-right">
              <input
                type="text"
                class="anke-sj-input anke-sj-input-num"
                data-sj-field="qty"
                data-sj-side="${side}"
                data-sj-idx="${idx}"
                value="${line.qty > 0 ? escapeAnkeHtml(formatQtyDisplay(line.qty)) : ''}"
                placeholder="0"
                ${side === 'destination' && isTransfer ? 'readonly' : ''}
              />
            </td>
            <td class="is-right">
              <input
                type="text"
                class="anke-sj-input anke-sj-input-num"
                data-sj-field="rate"
                data-sj-side="${side}"
                data-sj-idx="${idx}"
                value="${line.rate > 0 ? escapeAnkeHtml(line.rate.toFixed(2)) : ''}"
                placeholder="0.00"
                ${side === 'destination' && isTransfer ? 'readonly' : ''}
              />
            </td>
            <td class="is-right anke-num">${escapeAnkeHtml(formatInrAmount(roundToPaise(line.qty * line.rate)))}</td>
            <td class="is-right">
              ${
                side === 'destination' && isTransfer
                  ? '—'
                  : `<button type="button" class="anke-btn anke-btn-secondary" data-sj-action="remove-row" data-sj-side="${side}" data-sj-idx="${idx}" aria-label="Remove row">×</button>`
              }
            </td>
          </tr>
        `;
      })
      .join('');

  return `
    <div class="anke-sj-screen">
      <section class="anke-sj-card">
        <div class="anke-sj-card-head">
          <h2 class="anke-sj-card-title">${isAlteration ? 'Alter Stock Journal (Alt+F7)' : 'Stock Journal — Inter-Godown Transfer &amp; Adjustment (Alt+F7)'}</h2>
          <span class="anke-sj-card-meta">${isTransfer ? 'Mode: Inter-Godown Transfer' : 'Mode: Consumption / Production / Wastage'}</span>
        </div>
        <div class="anke-sj-header-body">
          <div class="anke-sj-header-grid-4">
            <div class="anke-sj-field">
              <label class="anke-sj-label" for="anke-sj-vno">Voucher No.</label>
              <input id="anke-sj-vno" type="text" class="anke-sj-input" data-sj-header="voucherNo" value="${escapeAnkeHtml(draft.voucherNo)}" />
            </div>
            <div class="anke-sj-field">
              <label class="anke-sj-label" for="anke-sj-date">Date (F2)</label>
              <input id="anke-sj-date" type="text" class="anke-sj-input" data-sj-header="date" value="${escapeAnkeHtml(draft.date)}" placeholder="YYYY-MM-DD or 5-12" />
            </div>
            <div class="anke-sj-field">
              <label class="anke-sj-label" for="anke-sj-dest-gdn">Destination Godown (Transfer)</label>
              <input id="anke-sj-dest-gdn" type="text" class="anke-sj-input" data-sj-lookup="dest-godown" value="${escapeAnkeHtml(draft.destinationGodownName)}" readonly />
            </div>
            <div class="anke-sj-field">
              <label class="anke-sj-label" for="anke-sj-status">Voucher Status</label>
              <select id="anke-sj-status" class="anke-sj-input" data-sj-header="voucherStatusTag">
                <option value="FINAL" ${draft.voucherStatusTag === 'FINAL' ? 'selected' : ''}>Regular (Final)</option>
                <option value="OPTIONAL" ${draft.voucherStatusTag === 'OPTIONAL' ? 'selected' : ''}>Optional</option>
                <option value="MEMORANDUM" ${draft.voucherStatusTag === 'MEMORANDUM' ? 'selected' : ''}>Memorandum</option>
              </select>
            </div>
          </div>
          <div class="anke-sj-mode-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <button type="button" class="anke-sj-mode-btn ${isTransfer ? 'is-active' : ''}" data-sj-action="toggle-transfer">
                [T] Inter-Godown Transfer Mode: ${isTransfer ? 'ON' : 'OFF'}
              </button>
              <span class="anke-sj-card-meta">
                ${
                  isTransfer
                    ? 'Source outward items &amp; rates auto-mirror into Destination Godown with zero accounting distortion.'
                    : 'Enter independent Consumption (Outward) and Production / Wastage / Damage rows.'
                }
              </span>
            </div>
            <span class="anke-sj-card-meta anke-num">
              Net Variance: ${summary.netVarianceQty >= 0 ? '+' : ''}${escapeAnkeHtml(formatQtyDisplay(summary.netVarianceQty))} qty · ${escapeAnkeHtml(formatInrAmount(summary.netVarianceValue))}
            </span>
          </div>
        </div>
      </section>

      ${
        summary.shortageWarnings.length > 0
          ? `<div class="anke-sj-warn-banner" role="alert">
              Negative Stock Warning: ${escapeAnkeHtml(summary.shortageWarnings[0].message)}
            </div>`
          : ''
      }

      <div class="anke-sj-split-grid">
        <section class="anke-sj-pane">
          <div class="anke-sj-pane-head">
            <h3 class="anke-sj-pane-title is-source">Source / Consumption (Outward)</h3>
            <button type="button" class="anke-btn anke-btn-secondary" data-sj-action="add-source-row">+ Add Row</button>
          </div>
          <div class="anke-sj-pane-table-wrap">
            <table class="anke-sj-table">
              <thead>
                <tr>
                  <th>Name of Item</th>
                  <th>Source Godown</th>
                  <th class="is-right">Qty</th>
                  <th class="is-right">Rate (₹)</th>
                  <th class="is-right">Amount</th>
                  <th class="is-right">Act</th>
                </tr>
              </thead>
              <tbody>
                ${renderLines('source', draft.sourceLines)}
              </tbody>
            </table>
          </div>
          <div class="anke-sj-pane-foot">
            <span>Total Outward Qty: ${escapeAnkeHtml(formatQtyDisplay(summary.totalOutwardQty))}</span>
            <span>Outward Value: ${escapeAnkeHtml(formatInrAmount(summary.totalOutwardValue))}</span>
          </div>
        </section>

        <section class="anke-sj-pane">
          <div class="anke-sj-pane-head">
            <h3 class="anke-sj-pane-title is-dest">Destination / Production (Inward)</h3>
            ${
              isTransfer
                ? `<span class="anke-sj-card-meta">Auto-Synced from Source</span>`
                : `<button type="button" class="anke-btn anke-btn-secondary" data-sj-action="add-dest-row">+ Add Row</button>`
            }
          </div>
          <div class="anke-sj-pane-table-wrap">
            <table class="anke-sj-table">
              <thead>
                <tr>
                  <th>Name of Item</th>
                  <th>Dest. Godown</th>
                  <th class="is-right">Qty</th>
                  <th class="is-right">Rate (₹)</th>
                  <th class="is-right">Amount</th>
                  <th class="is-right">Act</th>
                </tr>
              </thead>
              <tbody>
                ${renderLines('destination', draft.destinationLines)}
              </tbody>
            </table>
          </div>
          <div class="anke-sj-pane-foot">
            <span>Total Inward Qty: ${escapeAnkeHtml(formatQtyDisplay(summary.totalInwardQty))}</span>
            <span>Inward Value: ${escapeAnkeHtml(formatInrAmount(summary.totalInwardValue))}</span>
          </div>
        </section>
      </div>

      <section class="anke-sj-card">
        <div class="anke-sj-header-body">
          <div class="anke-sj-field">
            <label class="anke-sj-label" for="anke-sj-narration">Narration / Transfer Reference</label>
            <input
              id="anke-sj-narration"
              type="text"
              class="anke-sj-input"
              data-sj-header="narration"
              value="${escapeAnkeHtml(draft.narration)}"
              placeholder="Transfer slip no., vehicle no., or wastage/damage audit reason"
            />
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderPhysicalStockScreenHtml(params: {
  draft: AnkePhysicalStockDraft;
  isAlteration: boolean;
}): string {
  const { draft, isAlteration } = params;
  const activeLines = draft.verificationLines.filter((l) => l.itemId);
  const totalBookQty = roundQty4(activeLines.reduce((a, l) => a + l.bookQty, 0));
  const totalPhysQty = roundQty4(activeLines.reduce((a, l) => a + l.physicalCountedQty, 0));
  const netVarQty = roundQty4(activeLines.reduce((a, l) => a + l.varianceQty, 0));
  const netVarValue = roundToPaise(activeLines.reduce((a, l) => a + l.varianceValue, 0));

  const rowsHtml = draft.verificationLines
    .map((line, idx) => {
      const varClass =
        line.varianceType === 'SURPLUS'
          ? 'anke-ps-var-surplus'
          : line.varianceType === 'SHORTAGE'
            ? 'anke-ps-var-shortage'
            : 'anke-ps-var-matched';
      const varPrefix = line.varianceQty > 0 ? '+' : '';
      const varText =
        line.varianceType === 'SURPLUS'
          ? `Surplus ${varPrefix}${formatQtyDisplay(line.varianceQty)}`
          : line.varianceType === 'SHORTAGE'
            ? `Shortage ${formatQtyDisplay(line.varianceQty)}`
            : 'Matched (0)';

      return `
        <tr data-ps-idx="${idx}">
          <td>
            <input
              type="text"
              class="anke-ps-input"
              data-ps-lookup="godown"
              data-ps-idx="${idx}"
              value="${escapeAnkeHtml(line.godownName)}"
              readonly
            />
          </td>
          <td>
            <input
              type="text"
              class="anke-ps-input"
              data-ps-lookup="item"
              data-ps-idx="${idx}"
              value="${escapeAnkeHtml(line.itemName)}"
              placeholder="Select Stock Item"
            />
          </td>
          <td class="is-right anke-num">${escapeAnkeHtml(formatQtyDisplay(line.bookQty))} ${escapeAnkeHtml(line.unitSymbol)}</td>
          <td class="is-right">
            <input
              type="text"
              class="anke-ps-input anke-ps-input-num"
              data-ps-field="physicalCountedQty"
              data-ps-idx="${idx}"
              value="${escapeAnkeHtml(formatQtyDisplay(line.physicalCountedQty))}"
              placeholder="0"
            />
          </td>
          <td class="is-right ${varClass}">${escapeAnkeHtml(varText)}</td>
          <td class="is-right anke-num">${escapeAnkeHtml(line.unitRate.toFixed(2))}</td>
          <td class="is-right ${varClass}">${escapeAnkeHtml(formatInrAmount(line.varianceValue))}</td>
          <td class="is-right">
            <button type="button" class="anke-btn anke-btn-secondary" data-ps-action="remove-row" data-ps-idx="${idx}" aria-label="Remove row">×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="anke-ps-screen">
      <section class="anke-ps-card">
        <div class="anke-ps-card-head">
          <h2 class="anke-ps-card-title">${isAlteration ? 'Alter Physical Stock Verification (Alt+F10)' : 'Physical Stock Verification &amp; Auto-Reconciliation (Alt+F10)'}</h2>
          <span class="anke-ps-card-meta">Audited Book vs Physical Count</span>
        </div>
        <div class="anke-ps-header-body">
          <div class="anke-ps-header-grid">
            <div class="anke-ps-field">
              <label class="anke-ps-label" for="anke-ps-vno">Voucher No.</label>
              <input id="anke-ps-vno" type="text" class="anke-ps-input" data-ps-header="voucherNo" value="${escapeAnkeHtml(draft.voucherNo)}" />
            </div>
            <div class="anke-ps-field">
              <label class="anke-ps-label" for="anke-ps-date">Verification Date (F2)</label>
              <input id="anke-ps-date" type="text" class="anke-ps-input" data-ps-header="date" value="${escapeAnkeHtml(draft.date)}" placeholder="YYYY-MM-DD" />
            </div>
            <div class="anke-ps-field">
              <label class="anke-ps-label" for="anke-ps-gdn">Default Godown</label>
              <input id="anke-ps-gdn" type="text" class="anke-ps-input" data-ps-lookup="default-godown" value="${escapeAnkeHtml(draft.defaultGodownName)}" readonly />
            </div>
          </div>

          <div class="anke-ps-summary-grid">
            <div class="anke-ps-kpi">
              <span class="anke-ps-kpi-label">Items Counted</span>
              <span class="anke-ps-kpi-val">${escapeAnkeHtml(String(activeLines.length))}</span>
            </div>
            <div class="anke-ps-kpi">
              <span class="anke-ps-kpi-label">Total Book Qty</span>
              <span class="anke-ps-kpi-val">${escapeAnkeHtml(formatQtyDisplay(totalBookQty))}</span>
            </div>
            <div class="anke-ps-kpi">
              <span class="anke-ps-kpi-label">Physical Counted / Variance</span>
              <span class="anke-ps-kpi-val">${escapeAnkeHtml(formatQtyDisplay(totalPhysQty))} (${netVarQty >= 0 ? '+' : ''}${escapeAnkeHtml(formatQtyDisplay(netVarQty))})</span>
            </div>
            <div class="anke-ps-kpi">
              <span class="anke-ps-kpi-label">Valuation Impact (₹)</span>
              <span class="anke-ps-kpi-val ${netVarValue > 0 ? 'anke-ps-var-surplus' : netVarValue < 0 ? 'anke-ps-var-shortage' : ''}">${escapeAnkeHtml(formatInrAmount(netVarValue))}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="anke-ps-card">
        <div class="anke-ps-card-head">
          <h3 class="anke-ps-card-title">Stock Count Reconciliation Grid</h3>
          <button type="button" class="anke-btn anke-btn-secondary" data-ps-action="add-row">+ Add Item Row</button>
        </div>
        <div class="anke-sj-pane-table-wrap">
          <table class="anke-ps-table">
            <thead>
              <tr>
                <th>Godown</th>
                <th>Stock Item</th>
                <th class="is-right">Book Stock Qty</th>
                <th class="is-right">Physical Counted Qty</th>
                <th class="is-right">Variance (+/-)</th>
                <th class="is-right">Rate (₹)</th>
                <th class="is-right">Valuation Impact</th>
                <th class="is-right">Act</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="anke-ps-card">
        <div class="anke-ps-header-body">
          <div class="anke-ps-field">
            <label class="anke-ps-label" for="anke-ps-narration">Verification Audit Remarks / Narration</label>
            <input
              id="anke-ps-narration"
              type="text"
              class="anke-ps-input"
              data-ps-header="narration"
              value="${escapeAnkeHtml(draft.narration)}"
              placeholder="Stock audit team, cycle count reference, or reconciliation remarks"
            />
          </div>
        </div>
      </section>
    </div>
  `;
}

// ============================================================================
// 8. Interactive Full-Width Screens (`openGodownMasterForm`, `openStockJournalScreen`,
//    `openPhysicalStockScreen` — Rules 1, 2, 3, 16, 40, 45, 100)
// ============================================================================

export interface AnkeGodownMasterScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  reload: () => Promise<void>;
  destroy: () => void;
}

export async function openGodownMasterForm(
  container: HTMLElement,
  options: GodownVaultOptions & {
    companyId?: string;
    companyName?: string;
    alterGodownId?: string;
    onSaved?: (godown: AnkeGodownMaster) => void;
    onClose?: () => void;
  } = {}
): Promise<AnkeGodownMasterScreenHandle> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  let { godowns } = await ensureDefaultMainLocationGodown(companyId, options);
  const f11 = await resolveF11Config(companyId, options);
  const multiGodownEnabled =
    typeof options.f11Override?.enableMultiGodown === 'boolean'
      ? options.f11Override.enableMultiGodown
      : f11.enableMultiGodown || isFeatureEnabled(companyId, 'enableMultiGodown');

  const existing = options.alterGodownId
    ? godowns.find((g) => g.id === options.alterGodownId)
    : undefined;
  let draft: AnkeGodownDraft = existing
    ? {
        id: existing.id,
        name: existing.name,
        alias: existing.alias,
        parentGodownId: existing.parentGodownId,
        address: existing.address,
        siteCode: existing.siteCode,
        allowStorageOfMaterials: existing.allowStorageOfMaterials,
      }
    : createEmptyGodownDraft();

  interface DrawerOpt {
    id: string;
    label: string;
    sublabel: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<DrawerOpt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: draft.id ? 'Alter Godown' : 'Multi-Godown',
    screenTitle: 'Godowns, Warehouses & Contract Sites',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Inventory Locations</span>`,
    sidebarSections: [
      {
        title: 'Location Masters',
        items: [
          {
            id: 'gdn-new',
            label: 'New Godown / Site',
            shortcut: 'Alt+C',
            onClick: () => {
              draft = createEmptyGodownDraft();
              render();
              focusFirst();
            },
          },
          {
            id: 'gdn-parent',
            label: 'Select Parent Godown',
            shortcut: 'Enter',
            onClick: () => openParentDrawer(),
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'gdn-save',
        label: 'Accept & Save',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
    ],
    footerLeftHtml:
      '<span>↑/↓ Navigate · Enter Select / Advance · Alt+C New Godown · Ctrl+A Save · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Accept & Save', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  const closeDrawer = () => {
    drawerHandle?.destroy();
    drawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const focusFirst = () => {
    const first = mainEl.querySelector<HTMLInputElement>('#anke-gdn-name:not(:disabled)');
    first?.focus();
  };

  const render = () => {
    if (destroyed) return;
    mainEl.innerHTML = renderGodownMasterFormHtml({
      draft,
      godowns,
      multiGodownEnabled,
      isAlteration: Boolean(draft.id),
    });
  };

  const openParentDrawer = () => {
    if (!multiGodownEnabled) return;
    closeDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    shell.updateLeftDrawer({
      open: true,
      title: 'Select Parent Godown',
      subtitle: 'Type to search · Enter select · Esc close',
      onCloseClick: () => closeDrawer(),
    });

    const opts: DrawerOpt[] = [
      { id: '', label: PRIMARY_GODOWN_LABEL, sublabel: 'Top-Level Warehouse / Site' },
      ...godowns
        .filter((g) => g.id !== draft.id)
        .map((g) => ({
          id: g.id,
          label: g.name,
          sublabel: g.siteCode || g.parentGodownName || PRIMARY_GODOWN_LABEL,
        })),
    ];

    drawerHandle = renderFuzzySelectionList(drawerBody, opts, {
      overlayMode: 'inline',
      title: 'Parent Godown',
      placeholder: 'Search parent godown...',
      searchFields: ['label', 'sublabel'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      onSelect: (opt) => {
        draft.parentGodownId = opt.id || null;
        closeDrawer();
        render();
        mainEl.querySelector<HTMLInputElement>('#anke-gdn-code')?.focus();
      },
      onClose: () => closeDrawer(),
    });
  };

  const reload = async () => {
    const res = await ensureDefaultMainLocationGodown(companyId, options);
    godowns = res.godowns;
    render();
  };

  const handleSave = async () => {
    const result = await saveGodownMaster(companyId, draft, options);
    if (result.success && result.godown) {
      options.onSaved?.(result.godown);
      draft = createEmptyGodownDraft();
      await reload();
      focusFirst();
    }
  };

  const onInput = (ev: Event) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target) return;
    const field = target.getAttribute('data-gdn-field');
    if (field === 'name') draft.name = target.value;
    else if (field === 'siteCode') draft.siteCode = target.value;
    else if (field === 'address') draft.address = target.value;
    else if (field === 'allowStorageOfMaterials') draft.allowStorageOfMaterials = target.checked;
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.getAttribute('data-gdn-lookup') === 'parent') {
      openParentDrawer();
      return;
    }
    const btn = target.closest<HTMLElement>('[data-gdn-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-gdn-action');
    const id = btn.getAttribute('data-gdn-id') || '';
    if (action === 'alter') {
      const found = godowns.find((g) => g.id === id);
      if (found) {
        draft = {
          id: found.id,
          name: found.name,
          alias: found.alias,
          parentGodownId: found.parentGodownId,
          address: found.address,
          siteCode: found.siteCode,
          allowStorageOfMaterials: found.allowStorageOfMaterials,
        };
        render();
        focusFirst();
      }
    } else if (action === 'delete') {
      void deleteGodownMaster(companyId, id, options).then((res) => {
        if (res.success) {
          if (draft.id === id) draft = createEmptyGodownDraft();
          void reload();
        }
      });
    }
  };

  mainEl.addEventListener('input', onInput);
  mainEl.addEventListener('change', onInput);
  mainEl.addEventListener('click', onClick);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onCreateMaster: () => {
      draft = createEmptyGodownDraft();
      render();
      focusFirst();
    },
    onEscape: () => {
      if (drawerHandle) {
        closeDrawer();
      } else {
        options.onClose?.();
      }
    },
  });

  render();
  focusFirst();

  return {
    shell,
    keyboard,
    reload,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('input', onInput);
      mainEl.removeEventListener('change', onInput);
      mainEl.removeEventListener('click', onClick);
      keyboard.destroy();
    },
  };
}

export interface AnkeStockJournalScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeStockJournalDraft;
  toggleTransferMode: () => void;
  destroy: () => void;
}

export async function openStockJournalScreen(
  container: HTMLElement,
  options: GodownVaultOptions & {
    companyId?: string;
    companyName?: string;
    initialDraft?: Partial<AnkeStockJournalDraft>;
    onSaved?: (voucher: AnkeStockJournalVoucherRecord) => void;
    onOpenPhysicalStock?: () => void;
    onClose?: () => void;
  } = {}
): Promise<AnkeStockJournalScreenHandle> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  let [{ godowns, godownById }, invBundle] = await Promise.all([
    ensureDefaultMainLocationGodown(companyId, options),
    initializeDefaultInventoryMasters(companyId, options),
  ]);

  const initialDate = normalizeIsoDateStrict(options.initialDraft?.date) ?? getLocalTodayIso();
  const previewNo =
    options.initialDraft?.voucherNo ||
    (
      await generateNextVoucherNumber(companyId, 'STOCK_JOURNAL', initialDate, {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      })
    ).voucherNumber;

  const altDest = godowns.find((g) => g.id !== DEFAULT_MAIN_GODOWN_ID && g.allowStorageOfMaterials);
  let draft = createEmptyStockJournalDraft({
    ...options.initialDraft,
    voucherNo: previewNo,
    date: initialDate,
    destinationGodownId: options.initialDraft?.destinationGodownId || altDest?.id || DEFAULT_MAIN_GODOWN_ID,
    destinationGodownName:
      options.initialDraft?.destinationGodownName || altDest?.name || DEFAULT_MAIN_GODOWN_NAME,
  });

  const availCache = new Map<string, number>();

  interface LookupOpt {
    id: string;
    label: string;
    sublabel: string;
    meta?: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<LookupOpt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Alt+F7: Stock Journal',
    screenTitle: draft.id ? `Alter Stock Journal — ${draft.voucherNo}` : 'Stock Journal (Transfer & Adjustment)',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Inventory Voucher</span>`,
    sidebarSections: [
      {
        title: 'Inventory Vouchers',
        items: [
          {
            id: 'sj-transfer',
            label: 'Toggle Transfer Mode',
            shortcut: 'T',
            onClick: () => toggleTransferMode(),
          },
          {
            id: 'sj-altc',
            label: 'Create Stock Item',
            shortcut: 'Alt+C',
            onClick: () => void triggerQuickCreateItem(),
          },
          {
            id: 'sj-phys',
            label: 'Physical Stock',
            shortcut: 'Alt+F10',
            onClick: () => options.onOpenPhysicalStock?.(),
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'sj-print',
        label: 'Print',
        shortcut: 'Ctrl+P',
        variant: 'secondary',
        onClick: () => {
          if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
        },
      },
      {
        id: 'sj-save',
        label: 'Accept & Save',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
    ],
    footerLeftHtml:
      '<span>↑/↓/←/→ Navigate · Enter Select/Next · [T] Transfer Mode · Alt+C New Item · Alt+2 Duplicate · F2 Date · Ctrl+A Save</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Accept & Save', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  const closeDrawer = () => {
    drawerHandle?.destroy();
    drawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const refreshLineAvailability = async (itemId: string) => {
    if (!itemId) return;
    const stock = await getItemGodownStock(companyId, itemId, undefined, draft.date, {
      ...options,
      excludeVoucherId: draft.id,
    });
    for (const bucket of stock.byGodown) {
      availCache.set(`${itemId}::${bucket.godownId}`, bucket.closingQty);
    }
    for (const line of draft.sourceLines) {
      if (line.itemId === itemId) {
        const avail = availCache.get(`${line.itemId}::${line.godownId}`) ?? 0;
        line.availableQtyHint = avail;
        line.exceedsAvailableStock = line.qty > avail;
      }
    }
  };

  const render = () => {
    if (destroyed) return;
    if (draft.mode === 'TRANSFER') {
      const destGdn = godownById.get(draft.destinationGodownId);
      draft = applyInterGodownTransferSync(
        draft,
        destGdn
          ? { id: destGdn.id, name: destGdn.name }
          : { id: draft.destinationGodownId, name: draft.destinationGodownName }
      );
    }
    const summary = evaluateStockJournalDraft(draft, availCache);
    mainEl.innerHTML = renderStockJournalScreenHtml({
      draft,
      summary,
      isAlteration: Boolean(draft.id),
    });
  };

  const toggleTransferMode = () => {
    draft.mode = draft.mode === 'TRANSFER' ? 'CONSUMPTION_PRODUCTION' : 'TRANSFER';
    render();
    showToast(
      draft.mode === 'TRANSFER'
        ? 'Inter-Godown Transfer Mode enabled.'
        : 'Consumption / Wastage / Production Mode enabled.',
      'info',
      2000
    );
  };

  const triggerQuickCreateItem = async () => {
    const created: AnkeStockItemMaster | null = await openInlineAltCStockItemModal({
      companyId,
      vault: options.vault,
      accountingEngine: options.accountingEngine,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (created) {
      invBundle = await initializeDefaultInventoryMasters(companyId, options);
      const targetRow = draft.sourceLines.find((l) => !l.itemId) ?? draft.sourceLines[0];
      if (targetRow) {
        targetRow.itemId = created.id;
        targetRow.itemName = created.name;
        targetRow.unitSymbol = created.unitSymbol;
        targetRow.rate = created.standardCostRate;
        await refreshLineAvailability(created.id);
        render();
      }
    }
  };

  const openItemDrawer = (side: 'source' | 'destination', idx: number) => {
    closeDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item',
      subtitle: 'Type to search · Enter select · Alt+C create · Esc close',
      createLabel: '+ Alt+C New Item',
      onCreateClick: () => void triggerQuickCreateItem(),
      onCloseClick: () => closeDrawer(),
    });

    const opts: LookupOpt[] = invBundle.stockItems.map((it) => ({
      id: it.id,
      label: it.name,
      sublabel: `${it.stockGroupName} · HSN ${it.hsn || '—'}`,
      meta: `₹${it.standardCostRate.toFixed(2)} / ${it.unitSymbol}`,
    }));

    drawerHandle = renderFuzzySelectionList(drawerBody, opts, {
      overlayMode: 'inline',
      title: 'Stock Items',
      placeholder: 'Search item name, SKU, or HSN...',
      searchFields: ['label', 'sublabel', 'meta'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      getRightText: (o) => o.meta || '',
      onSelect: (opt) => {
        const item = invBundle.itemById.get(opt.id);
        const list = side === 'source' ? draft.sourceLines : draft.destinationLines;
        const row = list[idx];
        if (item && row) {
          row.itemId = item.id;
          row.itemName = item.name;
          row.unitSymbol = item.unitSymbol;
          row.rate = item.standardCostRate > 0 ? item.standardCostRate : item.openingRate;
          row.amount = roundToPaise(row.qty * row.rate);
        }
        closeDrawer();
        void refreshLineAvailability(opt.id).then(() => {
          render();
          mainEl
            .querySelector<HTMLInputElement>(
              `[data-sj-field="qty"][data-sj-side="${side}"][data-sj-idx="${idx}"]`
            )
            ?.focus();
        });
      },
      onClose: () => closeDrawer(),
    });
  };

  const openGodownDrawer = (target: { kind: 'dest-header' } | { kind: 'line'; side: 'source' | 'destination'; idx: number }) => {
    closeDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Select Godown / Warehouse',
      subtitle: 'Type to filter · Enter select · Esc close',
      onCloseClick: () => closeDrawer(),
    });

    const activeItemId =
      target.kind === 'line'
        ? (target.side === 'source' ? draft.sourceLines : draft.destinationLines)[target.idx]?.itemId || ''
        : '';

    const storageGodowns = godowns.filter((g) => g.allowStorageOfMaterials);
    const opts: LookupOpt[] = storageGodowns.map((g) => {
      const avail = activeItemId ? availCache.get(`${activeItemId}::${g.id}`) : undefined;
      return {
        id: g.id,
        label: g.name,
        sublabel: g.siteCode ? `${g.siteCode} · ${g.parentGodownName}` : g.parentGodownName,
        meta: avail !== undefined ? `Avail: ${formatQtyDisplay(avail)}` : undefined,
      };
    });

    drawerHandle = renderFuzzySelectionList(drawerBody, opts, {
      overlayMode: 'inline',
      title: 'Godowns',
      placeholder: 'Search godown or site code...',
      searchFields: ['label', 'sublabel', 'meta'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      getRightText: (o) => o.meta || '',
      onSelect: (opt) => {
        const gdn = godownById.get(opt.id);
        if (gdn) {
          if (target.kind === 'dest-header') {
            draft.destinationGodownId = gdn.id;
            draft.destinationGodownName = gdn.name;
          } else {
            const list = target.side === 'source' ? draft.sourceLines : draft.destinationLines;
            const row = list[target.idx];
            if (row) {
              row.godownId = gdn.id;
              row.godownName = gdn.name;
              const avail = availCache.get(`${row.itemId}::${gdn.id}`);
              if (avail !== undefined) {
                row.availableQtyHint = avail;
                row.exceedsAvailableStock = row.qty > avail;
              }
            }
          }
        }
        closeDrawer();
        render();
      },
      onClose: () => closeDrawer(),
    });
  };

  const handleSave = async () => {
    const res = await saveStockJournalVoucher(companyId, draft, options);
    if (res.success && res.voucher) {
      options.onSaved?.(res.voucher);
      const nextPreview = await generateNextVoucherNumber(companyId, 'STOCK_JOURNAL', draft.date, {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      });
      draft = createEmptyStockJournalDraft({
        voucherNo: nextPreview.voucherNumber,
        date: draft.date,
        mode: draft.mode,
        destinationGodownId: draft.destinationGodownId,
        destinationGodownName: draft.destinationGodownName,
      });
      render();
      mainEl.querySelector<HTMLInputElement>('[data-sj-lookup="item"]')?.focus();
    }
  };

  const onChangeOrBlur = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target) return;

    const headerKey = target.getAttribute('data-sj-header');
    if (headerKey === 'voucherNo') {
      draft.voucherNo = target.value;
      return;
    }
    if (headerKey === 'date') {
      const parsed = parseSmartDate(target.value);
      if (parsed) {
        draft.date = parsed;
        target.value = parsed;
      }
      return;
    }
    if (headerKey === 'voucherStatusTag') {
      draft.voucherStatusTag = target.value as AnkeInventoryVoucherStatusTag;
      return;
    }
    if (headerKey === 'narration') {
      draft.narration = target.value;
      return;
    }

    const field = target.getAttribute('data-sj-field');
    const side = target.getAttribute('data-sj-side') as 'source' | 'destination' | null;
    const idx = Number(target.getAttribute('data-sj-idx'));
    if (!field || !side || !Number.isInteger(idx)) return;
    const list = side === 'source' ? draft.sourceLines : draft.destinationLines;
    const row = list[idx];
    if (!row) return;

    const evaluated = evaluateMathInput(target.value);
    const num = Math.max(0, evaluated !== null ? evaluated : Number(target.value) || 0);
    if (field === 'qty') {
      row.qty = roundQty4(num);
      row.amount = roundToPaise(row.qty * row.rate);
      const avail = availCache.get(`${row.itemId}::${row.godownId}`);
      if (avail !== undefined) {
        row.availableQtyHint = avail;
        row.exceedsAvailableStock = row.qty > avail;
      }
      render();
    } else if (field === 'rate') {
      row.rate = roundToPaise(num);
      row.amount = roundToPaise(row.qty * row.rate);
      render();
    }
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const lookup = target.getAttribute('data-sj-lookup');
    if (lookup === 'dest-godown') {
      openGodownDrawer({ kind: 'dest-header' });
      return;
    }
    if (lookup === 'item') {
      const side = target.getAttribute('data-sj-side') as 'source' | 'destination';
      const idx = Number(target.getAttribute('data-sj-idx'));
      if (!(side === 'destination' && draft.mode === 'TRANSFER')) {
        openItemDrawer(side, idx);
      }
      return;
    }
    if (lookup === 'godown') {
      const side = target.getAttribute('data-sj-side') as 'source' | 'destination';
      const idx = Number(target.getAttribute('data-sj-idx'));
      if (side === 'destination' && draft.mode === 'TRANSFER') {
        openGodownDrawer({ kind: 'dest-header' });
      } else {
        openGodownDrawer({ kind: 'line', side, idx });
      }
      return;
    }

    const btn = target.closest<HTMLElement>('[data-sj-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-sj-action');
    if (action === 'toggle-transfer') {
      toggleTransferMode();
    } else if (action === 'add-source-row') {
      draft.sourceLines.push(createEmptyStockJournalLine());
      render();
    } else if (action === 'add-dest-row') {
      draft.destinationLines.push(
        createEmptyStockJournalLine({
          godownId: draft.destinationGodownId,
          godownName: draft.destinationGodownName,
        })
      );
      render();
    } else if (action === 'remove-row') {
      const side = btn.getAttribute('data-sj-side') as 'source' | 'destination';
      const idx = Number(btn.getAttribute('data-sj-idx'));
      const list = side === 'source' ? draft.sourceLines : draft.destinationLines;
      if (list.length > 1) {
        list.splice(idx, 1);
      } else {
        list[0] = createEmptyStockJournalLine();
      }
      render();
    }
  };

  const onKeyShortcut = (ev: KeyboardEvent) => {
    if (ev.altKey && ev.key === 'F10') {
      ev.preventDefault();
      options.onOpenPhysicalStock?.();
      return;
    }
    // Single-key [T] toggles Transfer Mode when focus is not inside an editable text field
    if (!ev.ctrlKey && !ev.altKey && !ev.metaKey && (ev.key === 't' || ev.key === 'T')) {
      const active = document.activeElement as HTMLElement | null;
      const isTyping =
        active &&
        (active.tagName === 'TEXTAREA' ||
          (active.tagName === 'INPUT' && !(active as HTMLInputElement).readOnly));
      if (!isTyping) {
        ev.preventDefault();
        toggleTransferMode();
      }
    }
  };

  mainEl.addEventListener('change', onChangeOrBlur);
  mainEl.addEventListener('click', onClick);
  rootEl.addEventListener('keydown', onKeyShortcut);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onCreateMaster: () => void triggerQuickCreateItem(),
    onDateShortcut: () => mainEl.querySelector<HTMLInputElement>('#anke-sj-date')?.focus(),
    onDuplicate: async () => {
      const nextNo = (
        await generateNextVoucherNumber(companyId, 'STOCK_JOURNAL', draft.date, {
          vault: options.vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        })
      ).voucherNumber;
      draft = { ...draft, id: undefined, voucherNo: nextNo };
      render();
      showToast(`Duplicated Stock Journal as ${nextNo}.`, 'info', 2000);
    },
    onEscape: () => {
      if (drawerHandle) closeDrawer();
      else options.onClose?.();
    },
  });

  render();
  // Rule 16: deterministic first-input auto-focus
  mainEl.querySelector<HTMLInputElement>('[data-sj-lookup="item"]')?.focus();

  return {
    shell,
    keyboard,
    getDraft: () => draft,
    toggleTransferMode,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('change', onChangeOrBlur);
      mainEl.removeEventListener('click', onClick);
      rootEl.removeEventListener('keydown', onKeyShortcut);
      keyboard.destroy();
    },
  };
}

export interface AnkePhysicalStockScreenHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkePhysicalStockDraft;
  destroy: () => void;
}

export async function openPhysicalStockScreen(
  container: HTMLElement,
  options: GodownVaultOptions & {
    companyId?: string;
    companyName?: string;
    initialDraft?: Partial<AnkePhysicalStockDraft>;
    onSaved?: (voucher: AnkePhysicalStockVoucherRecord) => void;
    onOpenStockJournal?: () => void;
    onClose?: () => void;
  } = {}
): Promise<AnkePhysicalStockScreenHandle> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  const [{ godowns, godownById }, invBundle] = await Promise.all([
    ensureDefaultMainLocationGodown(companyId, options),
    initializeDefaultInventoryMasters(companyId, options),
  ]);

  const initialDate = normalizeIsoDateStrict(options.initialDraft?.date) ?? getLocalTodayIso();
  const previewNo =
    options.initialDraft?.voucherNo ||
    (
      await generateNextVoucherNumber(companyId, 'PHYSICAL_STOCK', initialDate, {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      })
    ).voucherNumber;

  let draft = createEmptyPhysicalStockDraft({
    ...options.initialDraft,
    voucherNo: previewNo,
    date: initialDate,
  });

  interface LookupOpt {
    id: string;
    label: string;
    sublabel: string;
    meta?: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<LookupOpt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Alt+F10: Physical Stock',
    screenTitle: draft.id
      ? `Alter Physical Stock — ${draft.voucherNo}`
      : 'Physical Stock Verification & Auto-Reconciliation',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Stock Audit</span>`,
    sidebarSections: [
      {
        title: 'Inventory Audit',
        items: [
          {
            id: 'ps-add-row',
            label: 'Add Item Count Row',
            shortcut: '+',
            onClick: () => {
              draft.verificationLines.push(
                createEmptyPhysicalStockLine({
                  godownId: draft.defaultGodownId,
                  godownName: draft.defaultGodownName,
                })
              );
              render();
            },
          },
          {
            id: 'ps-sj',
            label: 'Stock Journal',
            shortcut: 'Alt+F7',
            onClick: () => options.onOpenStockJournal?.(),
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'ps-print',
        label: 'Print',
        shortcut: 'Ctrl+P',
        variant: 'secondary',
        onClick: () => {
          if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
        },
      },
      {
        id: 'ps-save',
        label: 'Post Reconciliation',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => void handleSave(),
      },
    ],
    footerLeftHtml:
      '<span>↑/↓/←/→ Navigate · Enter Select/Next · F2 Date · Alt+F7 Stock Journal · Ctrl+A Post Reconciliation · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Post Reconciliation', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  const closeDrawer = () => {
    drawerHandle?.destroy();
    drawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const render = () => {
    if (destroyed) return;
    mainEl.innerHTML = renderPhysicalStockScreenHtml({
      draft,
      isAlteration: Boolean(draft.id),
    });
  };

  const populateLiveBookStock = async (idx: number) => {
    const row = draft.verificationLines[idx];
    if (!row || !row.itemId) return;
    const live = await getItemGodownStock(companyId, row.itemId, row.godownId, draft.date, {
      ...options,
      excludeVoucherId: draft.id,
    });
    const item = invBundle.itemById.get(row.itemId);
    const rate = live.avgRate > 0 ? live.avgRate : roundToPaise(item?.standardCostRate ?? 0);
    const calc = computePhysicalStockVariance(live.quantity, row.physicalCountedQty, rate);
    draft.verificationLines[idx] = {
      ...row,
      ...calc,
    };
    render();
  };

  const openGodownDrawer = (target: 'default' | number) => {
    closeDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Select Godown for Stock Audit',
      subtitle: 'Type to search · Enter select · Esc close',
      onCloseClick: () => closeDrawer(),
    });

    const opts: LookupOpt[] = godowns
      .filter((g) => g.allowStorageOfMaterials)
      .map((g) => ({
        id: g.id,
        label: g.name,
        sublabel: g.siteCode || g.parentGodownName,
      }));

    drawerHandle = renderFuzzySelectionList(drawerBody, opts, {
      overlayMode: 'inline',
      title: 'Godowns',
      placeholder: 'Search godown...',
      searchFields: ['label', 'sublabel'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      onSelect: (opt) => {
        const gdn = godownById.get(opt.id);
        closeDrawer();
        if (!gdn) return;
        if (target === 'default') {
          draft.defaultGodownId = gdn.id;
          draft.defaultGodownName = gdn.name;
          render();
        } else {
          const row = draft.verificationLines[target];
          if (row) {
            row.godownId = gdn.id;
            row.godownName = gdn.name;
            void populateLiveBookStock(target);
          }
        }
      },
      onClose: () => closeDrawer(),
    });
  };

  const openItemDrawer = (idx: number) => {
    closeDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item to Count',
      subtitle: 'Type to search · Enter select · Esc close',
      onCloseClick: () => closeDrawer(),
    });

    const opts: LookupOpt[] = invBundle.stockItems.map((it) => ({
      id: it.id,
      label: it.name,
      sublabel: `${it.stockGroupName} · ${it.unitSymbol}`,
      meta: `₹${it.standardCostRate.toFixed(2)}`,
    }));

    drawerHandle = renderFuzzySelectionList(drawerBody, opts, {
      overlayMode: 'inline',
      title: 'Stock Items',
      placeholder: 'Search stock item...',
      searchFields: ['label', 'sublabel', 'meta'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      getRightText: (o) => o.meta || '',
      onSelect: (opt) => {
        const item = invBundle.itemById.get(opt.id);
        const row = draft.verificationLines[idx];
        closeDrawer();
        if (item && row) {
          row.itemId = item.id;
          row.itemName = item.name;
          row.unitSymbol = item.unitSymbol;
          void populateLiveBookStock(idx).then(() => {
            mainEl
              .querySelector<HTMLInputElement>(
                `[data-ps-field="physicalCountedQty"][data-ps-idx="${idx}"]`
              )
              ?.focus();
          });
        }
      },
      onClose: () => closeDrawer(),
    });
  };

  const handleSave = async () => {
    const res = await savePhysicalStockVoucher(companyId, draft, options);
    if (res.success && res.voucher) {
      options.onSaved?.(res.voucher);
      const nextNo = (
        await generateNextVoucherNumber(companyId, 'PHYSICAL_STOCK', draft.date, {
          vault: options.vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        })
      ).voucherNumber;
      draft = createEmptyPhysicalStockDraft({
        voucherNo: nextNo,
        date: draft.date,
        defaultGodownId: draft.defaultGodownId,
        defaultGodownName: draft.defaultGodownName,
      });
      render();
      mainEl.querySelector<HTMLInputElement>('[data-ps-lookup="item"]')?.focus();
    }
  };

  const onChange = (ev: Event) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target) return;

    const headerKey = target.getAttribute('data-ps-header');
    if (headerKey === 'voucherNo') {
      draft.voucherNo = target.value;
      return;
    }
    if (headerKey === 'date') {
      const parsed = parseSmartDate(target.value);
      if (parsed) {
        draft.date = parsed;
        target.value = parsed;
        for (let i = 0; i < draft.verificationLines.length; i++) {
          if (draft.verificationLines[i].itemId) {
            void populateLiveBookStock(i);
          }
        }
      }
      return;
    }
    if (headerKey === 'narration') {
      draft.narration = target.value;
      return;
    }

    if (target.getAttribute('data-ps-field') === 'physicalCountedQty') {
      const idx = Number(target.getAttribute('data-ps-idx'));
      const row = draft.verificationLines[idx];
      if (!row) return;
      const evaluated = evaluateMathInput(target.value);
      const counted = Math.max(0, evaluated !== null ? evaluated : Number(target.value) || 0);
      const calc = computePhysicalStockVariance(row.bookQty, counted, row.unitRate);
      draft.verificationLines[idx] = { ...row, ...calc };
      render();
    }
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const lookup = target.getAttribute('data-ps-lookup');
    if (lookup === 'default-godown') {
      openGodownDrawer('default');
      return;
    }
    if (lookup === 'godown') {
      openGodownDrawer(Number(target.getAttribute('data-ps-idx')));
      return;
    }
    if (lookup === 'item') {
      openItemDrawer(Number(target.getAttribute('data-ps-idx')));
      return;
    }
    const btn = target.closest<HTMLElement>('[data-ps-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-ps-action');
    if (action === 'add-row') {
      draft.verificationLines.push(
        createEmptyPhysicalStockLine({
          godownId: draft.defaultGodownId,
          godownName: draft.defaultGodownName,
        })
      );
      render();
    } else if (action === 'remove-row') {
      const idx = Number(btn.getAttribute('data-ps-idx'));
      if (draft.verificationLines.length > 1) {
        draft.verificationLines.splice(idx, 1);
      } else {
        draft.verificationLines[0] = createEmptyPhysicalStockLine({
          godownId: draft.defaultGodownId,
          godownName: draft.defaultGodownName,
        });
      }
      render();
    }
  };

  const onKeyShortcut = (ev: KeyboardEvent) => {
    if (ev.altKey && ev.key === 'F7') {
      ev.preventDefault();
      options.onOpenStockJournal?.();
    }
  };

  mainEl.addEventListener('change', onChange);
  mainEl.addEventListener('click', onClick);
  rootEl.addEventListener('keydown', onKeyShortcut);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onDateShortcut: () => mainEl.querySelector<HTMLInputElement>('#anke-ps-date')?.focus(),
    onEscape: () => {
      if (drawerHandle) closeDrawer();
      else options.onClose?.();
    },
  });

  render();
  mainEl.querySelector<HTMLInputElement>('[data-ps-lookup="item"]')?.focus();

  return {
    shell,
    keyboard,
    getDraft: () => draft,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('change', onChange);
      mainEl.removeEventListener('click', onClick);
      rootEl.removeEventListener('keydown', onKeyShortcut);
      keyboard.destroy();
    },
  };
}
