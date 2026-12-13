/**
 * ANKE CLOUD OS — BATCH & EXPIRY TRACKING, CUSTOMER SLAB PRICE LISTS & MANUFACTURING BOM ENGINE
 * Enforces Rules 1, 2, 3, 5, 8, 11, 14, 15, 16, 17, 19, 23, 25, 26, 28, 32, 39, 40, 41, 42, 44,
 * 62, 65, 66, 67, 88, 91, 92, 97, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Batch / Lot & Expiry Date Tracking (`getAvailableItemBatches`, `openBatchSelectorDrawer`):
 *    - Respects `isFeatureEnabled(companyId, "enableBatchExpiry")` and item-level `maintainBatches`
 *      (`maintainInBatches`).
 *    - Tracks `batchNo`, `godownId`, `mfgDate`, `expiryDate`, `availableQty`, and `costRate`
 *      across inward/outward vouchers and inventory seed records in `Anke_Cloud_OS_Vault/CMP_XXXXX/`.
 *    - Renders a crisp Left-Overlay Drawer (Rule 100) sorted by earliest expiry (`FEFO` / `FIFO`),
 *      highlighting batches expiring within 30 days in Soft Gold (`#D4AF37`) and warning/blocking
 *      expired batches (`expiryDate < voucherIsoDate`) in Rich Maroon (`#800000`).
 * 2. Party-Category Slab Price Lists (`openPriceListManager`, `resolveApplicableItemPrice`):
 *    - Manages named Price Levels (`Wholesale`, `Retail`, `Dealer`, `Distributor`, plus custom levels)
 *      and effective-dated quantity-slab pricing (`fromQty`, `lessThanQty`, `rate`, `discountPercent`)
 *      in encrypted `masters.anke`.
 *    - `resolveApplicableItemPrice(companyId, priceLevelId, itemId, qty, voucherIsoDate)` matches
 *      the latest effective price list revision and slab for `F8: Sales` auto-pricing.
 * 3. Manufacturing `BOM` (Bill of Materials) & Production Journal
 *    (`openBomRecipeBuilder`, `openManufacturingJournalScreen`, `saveManufacturingJournalVoucher`):
 *    - Persists multi-component BOM recipes (`targetOutputQty`, `defaultGodownId`, `components[]`
 *      with `rawItemId`, `godownId`, `requiredQty`, `scrapPercent`) in encrypted `masters.anke`
 *      (mirrored into `inventory.anke`).
 *    - Full-width 60-30-10 Matte Ivory Manufacturing Journal auto-populating proportional raw
 *      material consumption, direct manufacturing overheads (Labor, Power, Freight), exact
 *      `Effective Unit Cost = (Raw Material Cost + Additional Overheads) / Manufactured Qty`
 *      (0.01 precision), `validateVoucherDateLock`, `edit_log.anke`, and encrypted `vouchers_YYYY_YY.anke`.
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
  roundToPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  evaluateMathInput,
  fuzzyFilterRecords,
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
} from './inventory-item-master';
import {
  AnkeGodownMaster,
  DEFAULT_MAIN_GODOWN_NAME,
  ensureDefaultMainLocationGodown,
  getItemGodownStock,
  roundQty4,
} from './godown-and-stock-journal';

// ============================================================================
// 1. Constants & Types (Rules 8, 15, 23, 28, 32, 39, 40, 41, 42, 44, 62, 100)
// ============================================================================

export const NEAR_EXPIRY_WARNING_DAYS = 30;

export const DEFAULT_PRICE_LEVEL_SPECS: readonly {
  id: string;
  name: string;
  description: string;
}[] = Object.freeze([
  { id: 'pl_wholesale', name: 'Wholesale', description: 'Bulk trade pricing for wholesale buyers' },
  { id: 'pl_retail', name: 'Retail', description: 'Standard counter & consumer retail pricing' },
  { id: 'pl_dealer', name: 'Dealer', description: 'Authorized dealer slab rates & trade discounts' },
  { id: 'pl_distributor', name: 'Distributor', description: 'Regional stockist & distributor volume slabs' },
]);

export type AnkeBatchExpiryStatus = 'EXPIRED' | 'EXPIRING_SOON' | 'VALID' | 'NO_EXPIRY';

export interface AnkeItemBatchRecord {
  batchNo: string;
  itemId: string;
  itemName: string;
  unitSymbol: string;
  godownId: string;
  godownName: string;
  mfgDate: string | null;
  expiryDate: string | null;
  availableQty: number;
  costRate: number;
  availableValue: number;
  daysToExpiry: number | null;
  expiryStatus: AnkeBatchExpiryStatus;
  isExpired: boolean;
  isExpiringWithin30Days: boolean;
  firstInwardDate: string;
}

export interface AnkeAvailableBatchesResult {
  companyId: string;
  itemId: string;
  itemName: string;
  voucherIsoDate: string;
  batchFeatureEnabled: boolean;
  itemMaintainsBatches: boolean;
  batches: AnkeItemBatchRecord[];
}

export interface AnkeBatchSeedInput {
  batchNo: string;
  itemId: string;
  godownId?: string;
  mfgDate?: string | null;
  expiryDate?: string | null;
  openingQty: number;
  costRate: number;
}

export interface AnkePriceLevel {
  id: string;
  name: string;
  description: string;
  isSystemDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkePriceSlab {
  id: string;
  fromQty: number;
  lessThanQty: number | null;
  rate: number;
  discountPercent: number;
}

export interface AnkeItemPriceListEntry {
  id: string;
  priceLevelId: string;
  priceLevelName: string;
  itemId: string;
  itemName: string;
  applicableFrom: string;
  slabs: AnkePriceSlab[];
  createdAt: string;
  updatedAt: string;
}

export interface AnkeResolvedItemPrice {
  matched: boolean;
  fallbackUsed: boolean;
  companyId: string;
  priceLevelId: string;
  priceLevelName: string;
  itemId: string;
  itemName: string;
  qty: number;
  voucherIsoDate: string;
  applicableFrom: string | null;
  matchedSlab: AnkePriceSlab | null;
  rate: number;
  discountPercent: number;
  effectiveNetRate: number;
}

export interface AnkeBomComponent {
  id: string;
  rawItemId: string;
  rawItemName: string;
  unitSymbol: string;
  godownId: string;
  godownName: string;
  requiredQty: number;
  scrapPercent: number;
}

export interface AnkeBomRecipe {
  id: string;
  bomName: string;
  finishedItemId: string;
  finishedItemName: string;
  finishedUnitSymbol: string;
  targetOutputQty: number;
  defaultGodownId: string;
  defaultGodownName: string;
  components: AnkeBomComponent[];
  defaultOverheads: Array<{ id: string; label: string; amount: number }>;
  isDefaultForItem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeManufacturingRawLine {
  id: string;
  rawItemId: string;
  rawItemName: string;
  unitSymbol: string;
  godownId: string;
  godownName: string;
  batchNo: string;
  baseQty: number;
  scrapPercent: number;
  scrapQty: number;
  consumedQty: number;
  rate: number;
  amount: number;
  availableQtyHint?: number;
  exceedsAvailableStock?: boolean;
}

export interface AnkeManufacturingOverheadLine {
  id: string;
  label: string;
  amount: number;
}

export interface AnkeManufacturingCostSummary {
  manufacturedQty: number;
  rawMaterialCost: number;
  additionalOverheadsCost: number;
  totalProductionCost: number;
  effectiveUnitCost: number;
}

export interface AnkeManufacturingJournalDraft {
  id?: string;
  voucherNo: string;
  seriesId?: string;
  date: string;
  finishedItemId: string;
  finishedItemName: string;
  finishedUnitSymbol: string;
  bomId: string;
  bomName: string;
  destinationGodownId: string;
  destinationGodownName: string;
  manufacturedQty: number;
  batchNo: string;
  mfgDate: string;
  expiryDate: string;
  rawMaterialLines: AnkeManufacturingRawLine[];
  overheads: AnkeManufacturingOverheadLine[];
  narration: string;
  voucherStatusTag: 'FINAL' | 'OPTIONAL' | 'MEMORANDUM';
}

export interface AnkeManufacturingJournalVoucherRecord {
  id: string;
  voucherType: 'MANUFACTURING_JOURNAL';
  voucherNo: string;
  seriesId?: string;
  date: string;
  fyKey: string;
  bomId: string;
  bomName: string;
  finishedItemId: string;
  finishedItemName: string;
  finishedUnitSymbol: string;
  destinationGodownId: string;
  destinationGodownName: string;
  manufacturedQty: number;
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string | null;
  rawMaterialLines: AnkeManufacturingRawLine[];
  overheads: AnkeManufacturingOverheadLine[];
  // Canonical Stock Journal / Godown Stock replay arrays
  sourceLines: Array<{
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
  }>;
  destinationLines: Array<{
    id: string;
    itemId: string;
    itemName: string;
    unitSymbol: string;
    godownId: string;
    godownName: string;
    batchNo: string;
    mfgDate: string | null;
    expiryDate: string | null;
    qty: number;
    rate: number;
    amount: number;
  }>;
  rawMaterialCost: number;
  additionalOverheadsCost: number;
  totalProductionCost: number;
  effectiveUnitCost: number;
  shortageWarnings: string[];
  narration: string;
  voucherStatusTag: 'FINAL' | 'OPTIONAL' | 'MEMORANDUM';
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

export interface AnkeManufacturingSaveResult {
  success: boolean;
  voucher?: AnkeManufacturingJournalVoucherRecord;
  shortageWarnings?: string[];
  error?: string;
  requiresOwnerPinOverride?: boolean;
}

export interface BatchPriceBomVaultOptions {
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
  includeZeroQty?: boolean;
}

// ============================================================================
// 2. Shared Utilities & Vault Partition Helpers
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

function formatQty(qty: number): string {
  const safe = roundQty4(qty);
  if (Math.abs(safe - Math.round(safe)) < 1e-6) return String(Math.round(safe));
  return safe.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function calendarDayDiff(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function itemHasBatchTracking(item: AnkeStockItemMaster | null | undefined): boolean {
  if (!item) return false;
  const raw = item as unknown as Record<string, unknown>;
  return Boolean(item.maintainBatches || raw.maintainInBatches);
}

function isVoucherInactive(v: Record<string, unknown>, excludeVoucherId?: string): boolean {
  if (excludeVoucherId && String(v.id ?? '').trim() === excludeVoucherId) return true;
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

async function resolveF11(
  companyId: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeF11FeatureConfig> {
  const safeId = normalizeCompanyId(companyId);
  const loaded = await loadCompanyFeatureConfig(safeId, {
    vault: options.vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return { ...loaded, ...(options.f11Override ?? {}) };
}

async function loadMastersRaw(
  companyId: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeMastersFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const existing = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (existing && typeof existing === 'object') return existing;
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
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeInventoryFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const existing = await vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (existing && typeof existing === 'object') return existing;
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

// ============================================================================
// 3. Batch / Lot & Expiry Date Tracking Engine (Rules 8, 15, 41, 67, 100)
// ============================================================================

/**
 * Seeds or updates an opening/master batch record inside encrypted `inventory.anke`
 * so opening batch stock, Mfg Date, Expiry Date, and Cost Rate participate in FEFO/FIFO tracking.
 */
export async function saveOpeningItemBatch(
  companyId: string,
  input: AnkeBatchSeedInput,
  options: BatchPriceBomVaultOptions = {}
): Promise<{ success: boolean; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const batchNo = String(input.batchNo || '').trim().toUpperCase();
  if (!batchNo) return { success: false, error: 'Batch / Lot number is required.' };
  if (!input.itemId) return { success: false, error: 'Stock Item ID is required.' };

  const invFile = await loadInventoryRaw(safeId, options);
  const existingBatches = Array.isArray(invFile.batches)
    ? (invFile.batches as Array<Record<string, unknown>>)
    : [];
  const gdnId = String(input.godownId || DEFAULT_MAIN_GODOWN_ID).trim();
  const keyMatch = (b: Record<string, unknown>) =>
    String(b.itemId ?? '') === input.itemId &&
    String(b.godownId ?? DEFAULT_MAIN_GODOWN_ID) === gdnId &&
    String(b.batchNo ?? '').trim().toUpperCase() === batchNo;

  const nowIso = new Date().toISOString();
  const rec: Record<string, unknown> = {
    id: generateId('bat'),
    batchNo,
    itemId: input.itemId,
    godownId: gdnId,
    mfgDate: normalizeIsoDateStrict(input.mfgDate) ?? null,
    expiryDate: normalizeIsoDateStrict(input.expiryDate) ?? null,
    openingQty: roundQty4(Math.max(0, Number(input.openingQty) || 0)),
    costRate: roundToPaise(Math.max(0, Number(input.costRate) || 0)),
    updatedAt: nowIso,
  };

  const exists = existingBatches.some(keyMatch);
  const nextBatches = exists
    ? existingBatches.map((b) => (keyMatch(b) ? { ...b, ...rec } : b))
    : [...existingBatches, rec];

  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...invFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      batches: nextBatches,
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true };
}

/**
 * Computes available Batch/Lot records for a Stock Item (optionally scoped to a Godown)
 * as of `voucherIsoDate`, sorted strictly in **FEFO** (earliest expiry first) with **FIFO**
 * tie-breaking. Respects `F11 -> enableBatchExpiry` and item-level `maintainBatches`.
 */
export async function getAvailableItemBatches(
  companyId: string,
  itemId: string,
  godownId?: string,
  voucherIsoDate?: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeAvailableBatchesResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const effectiveDate = normalizeIsoDateStrict(voucherIsoDate) ?? getLocalTodayIso();

  const [f11, { godownById }, invBundle, invFile] = await Promise.all([
    resolveF11(safeId, options),
    ensureDefaultMainLocationGodown(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
    loadInventoryRaw(safeId, options),
  ]);

  const batchFeatureEnabled =
    typeof options.f11Override?.enableBatchExpiry === 'boolean'
      ? options.f11Override.enableBatchExpiry
      : f11.enableBatchExpiry || isFeatureEnabled(safeId, 'enableBatchExpiry');

  const item =
    invBundle.itemById.get(itemId) ??
    invBundle.stockItems.find((s) => normalizeKey(s.name) === normalizeKey(itemId)) ??
    null;

  const maintainsBatches = itemHasBatchTracking(item);
  if (!batchFeatureEnabled || !maintainsBatches) {
    return {
      companyId: safeId,
      itemId: item?.id ?? itemId,
      itemName: item?.name ?? itemId,
      voucherIsoDate: effectiveDate,
      batchFeatureEnabled,
      itemMaintainsBatches: maintainsBatches,
      batches: [],
    };
  }

  const targetItemId = item!.id;
  const targetItemNameKey = normalizeKey(item!.name);
  const fallbackRate =
    item!.openingRate > 0
      ? roundToPaise(item!.openingRate)
      : roundToPaise(item!.standardCostRate || 0);

  interface MutableBatch {
    batchNo: string;
    godownId: string;
    mfgDate: string | null;
    expiryDate: string | null;
    qty: number;
    value: number;
    costRate: number;
    firstInwardDate: string;
  }

  const map = new Map<string, MutableBatch>();
  const ensureBatch = (batchNoRaw: string, gdnIdRaw: string, inwardDate: string): MutableBatch => {
    const cleanBatch = batchNoRaw.trim().toUpperCase();
    const cleanGdn = gdnIdRaw.trim() || DEFAULT_MAIN_GODOWN_ID;
    const key = `${cleanBatch}::${cleanGdn}`;
    const existing = map.get(key);
    if (existing) {
      if (inwardDate && inwardDate < existing.firstInwardDate) {
        existing.firstInwardDate = inwardDate;
      }
      return existing;
    }
    const created: MutableBatch = {
      batchNo: cleanBatch,
      godownId: cleanGdn,
      mfgDate: null,
      expiryDate: null,
      qty: 0,
      value: 0,
      costRate: fallbackRate,
      firstInwardDate: inwardDate || '1970-01-01',
    };
    map.set(key, created);
    return created;
  };

  // 1. Seed opening batches from `inventory.anke`
  const rawBatches = Array.isArray(invFile.batches) ? invFile.batches : [];
  for (const bRaw of rawBatches) {
    if (!bRaw || typeof bRaw !== 'object') continue;
    const b = bRaw as Record<string, unknown>;
    if (String(b.itemId ?? '') !== targetItemId) continue;
    const bNo = String(b.batchNo ?? '').trim();
    if (!bNo) continue;
    const gId = String(b.godownId ?? DEFAULT_MAIN_GODOWN_ID).trim();
    const mfg = normalizeIsoDateStrict(b.mfgDate) ?? null;
    const exp = normalizeIsoDateStrict(b.expiryDate) ?? null;
    const qty = roundQty4(Number(b.openingQty ?? b.availableQty ?? 0) || 0);
    const rate = roundToPaise(Number(b.costRate ?? fallbackRate) || fallbackRate);
    const bucket = ensureBatch(bNo, gId, mfg || '1970-01-01');
    if (mfg) bucket.mfgDate = mfg;
    if (exp) bucket.expiryDate = exp;
    bucket.qty = roundQty4(bucket.qty + qty);
    bucket.value = roundToPaise(bucket.value + qty * rate);
    bucket.costRate = bucket.qty > 0 ? roundToPaise(bucket.value / bucket.qty) : rate;
  }

  // 2. Scan all finalized vouchers across FY partitions up to `effectiveDate`
  const matchesItem = (line: Record<string, unknown>): boolean => {
    const lId = String(line.itemId ?? line.stockItemId ?? '').trim();
    if (lId && lId === targetItemId) return true;
    const lName = normalizeKey(line.itemName ?? line.name ?? '');
    return Boolean(lName && lName === targetItemNameKey);
  };

  const applyLine = (
    line: Record<string, unknown>,
    vDate: string,
    isInward: boolean
  ): void => {
    if (!matchesItem(line)) return;
    const bNo = String(line.batchNo ?? line.lotNo ?? '').trim();
    if (!bNo) return;
    const qty = roundQty4(Math.abs(Number(line.actualQty ?? line.qty ?? line.quantity ?? 0) || 0));
    if (qty <= 0) return;
    const gId = String(line.godownId ?? DEFAULT_MAIN_GODOWN_ID).trim() || DEFAULT_MAIN_GODOWN_ID;
    const rate = roundToPaise(Number(line.rate ?? line.costRate ?? fallbackRate) || fallbackRate);
    const mfg = normalizeIsoDateStrict(line.mfgDate) ?? null;
    const exp = normalizeIsoDateStrict(line.expiryDate) ?? null;

    const bucket = ensureBatch(bNo, gId, vDate);
    if (mfg) bucket.mfgDate = mfg;
    if (exp) bucket.expiryDate = exp;

    if (isInward) {
      const addVal = roundToPaise(Number(line.amount ?? 0) || qty * rate);
      bucket.qty = roundQty4(bucket.qty + qty);
      bucket.value = roundToPaise(bucket.value + addVal);
      if (bucket.qty > 0) {
        bucket.costRate = roundToPaise(Math.max(0, bucket.value) / bucket.qty);
      } else if (rate > 0) {
        bucket.costRate = rate;
      }
    } else {
      const unitCost = bucket.costRate > 0 ? bucket.costRate : rate;
      bucket.qty = roundQty4(bucket.qty - qty);
      bucket.value = roundToPaise(bucket.qty * unitCost);
    }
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
      if (isVoucherInactive(v, options.excludeVoucherId)) continue;
      const vDate = normalizeIsoDateStrict(v.date) ?? '';
      if (!vDate || vDate > effectiveDate) continue;

      const rawType = String(v.voucherType ?? v.noteType ?? v.type ?? '').toUpperCase();
      if (rawType === 'STOCK_JOURNAL' || rawType === 'MANUFACTURING_JOURNAL') {
        const src = Array.isArray(v.sourceLines) ? (v.sourceLines as Array<Record<string, unknown>>) : [];
        const dst = Array.isArray(v.destinationLines)
          ? (v.destinationLines as Array<Record<string, unknown>>)
          : [];
        for (const l of src) applyLine(l, vDate, false);
        for (const l of dst) applyLine(l, vDate, true);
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
      for (const l of lines) applyLine(l, vDate, isInward);
    }
  }

  const filterGdn = godownId ? String(godownId).trim() : null;
  const batches: AnkeItemBatchRecord[] = [];
  for (const b of map.values()) {
    if (filterGdn && b.godownId !== filterGdn) continue;
    if (!options.includeZeroQty && b.qty <= 0) continue;

    const daysToExpiry = b.expiryDate ? calendarDayDiff(effectiveDate, b.expiryDate) : null;
    const isExpired = b.expiryDate !== null && b.expiryDate < effectiveDate;
    const isExpiringWithin30Days =
      !isExpired && daysToExpiry !== null && daysToExpiry >= 0 && daysToExpiry <= NEAR_EXPIRY_WARNING_DAYS;
    const expiryStatus: AnkeBatchExpiryStatus = isExpired
      ? 'EXPIRED'
      : isExpiringWithin30Days
        ? 'EXPIRING_SOON'
        : b.expiryDate
          ? 'VALID'
          : 'NO_EXPIRY';

    batches.push({
      batchNo: b.batchNo,
      itemId: targetItemId,
      itemName: item!.name,
      unitSymbol: item!.unitSymbol,
      godownId: b.godownId,
      godownName: godownById.get(b.godownId)?.name ?? DEFAULT_MAIN_GODOWN_NAME,
      mfgDate: b.mfgDate,
      expiryDate: b.expiryDate,
      availableQty: roundQty4(b.qty),
      costRate: roundToPaise(b.costRate),
      availableValue: roundToPaise(b.qty * b.costRate),
      daysToExpiry,
      expiryStatus,
      isExpired,
      isExpiringWithin30Days,
      firstInwardDate: b.firstInwardDate,
    });
  }

  // Strict FEFO (earliest expiryDate first) + FIFO (mfgDate / firstInwardDate) ordering
  batches.sort((a, b) => {
    const expA = a.expiryDate ?? '9999-12-31';
    const expB = b.expiryDate ?? '9999-12-31';
    const expCmp = expA.localeCompare(expB);
    if (expCmp !== 0) return expCmp;
    const fifoA = a.mfgDate ?? a.firstInwardDate;
    const fifoB = b.mfgDate ?? b.firstInwardDate;
    const fifoCmp = fifoA.localeCompare(fifoB);
    if (fifoCmp !== 0) return fifoCmp;
    return a.batchNo.localeCompare(b.batchNo);
  });

  return {
    companyId: safeId,
    itemId: targetItemId,
    itemName: item!.name,
    voucherIsoDate: effectiveDate,
    batchFeatureEnabled,
    itemMaintainsBatches: maintainsBatches,
    batches,
  };
}

export function renderBatchSelectorDrawerHtml(params: {
  itemName: string;
  godownLabel: string;
  voucherIsoDate: string;
  query: string;
  batches: readonly AnkeItemBatchRecord[];
  activeIndex: number;
}): string {
  const { itemName, godownLabel, voucherIsoDate, query, batches, activeIndex } = params;
  const activeBatch =
    activeIndex >= 0 && activeIndex < batches.length ? batches[activeIndex] : null;

  const listHtml =
    batches.length === 0
      ? `<div class="anke-bpb-body"><div class="anke-bpb-card-meta">No active batches found for this item &amp; location.</div></div>`
      : batches
          .map((b, idx) => {
            const rowStateClass = [
              idx === activeIndex ? 'is-active' : '',
              b.isExpired ? 'is-expired' : b.isExpiringWithin30Days ? 'is-expiring-soon' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const statusHtml = b.isExpired
              ? `<span class="anke-bpb-status-maroon">EXPIRED (${escapeAnkeHtml(String(Math.abs(b.daysToExpiry ?? 0)))}d ago)</span>`
              : b.isExpiringWithin30Days
                ? `<span class="anke-bpb-status-gold">Expiring in ${escapeAnkeHtml(String(b.daysToExpiry ?? 0))}d</span>`
                : b.expiryDate
                  ? `<span class="anke-bpb-status-ok">Valid (${escapeAnkeHtml(String(b.daysToExpiry ?? 0))}d left)</span>`
                  : `<span class="anke-bpb-card-meta">No Expiry</span>`;

            return `
              <div
                class="anke-bpb-batch-row ${rowStateClass}"
                role="option"
                aria-selected="${idx === activeIndex ? 'true' : 'false'}"
                data-bpb-batch-idx="${idx}"
              >
                <div class="anke-bpb-batch-top">
                  <span class="anke-bpb-batch-no">${escapeAnkeHtml(b.batchNo)}</span>
                  <span class="anke-bpb-batch-qty">${escapeAnkeHtml(formatQty(b.availableQty))} ${escapeAnkeHtml(b.unitSymbol)}</span>
                </div>
                <div class="anke-bpb-batch-meta">
                  <span>Mfg: ${escapeAnkeHtml(b.mfgDate || '—')} · Exp: ${escapeAnkeHtml(b.expiryDate || '—')}</span>
                  ${statusHtml}
                </div>
                <div class="anke-bpb-batch-meta">
                  <span>${escapeAnkeHtml(b.godownName)}</span>
                  <span>Cost: ${escapeAnkeHtml(formatInrAmount(b.costRate))}</span>
                </div>
              </div>
            `;
          })
          .join('');

  return `
    <aside class="anke-bpb-batch-drawer anke-no-print" role="dialog" aria-label="Select Batch (FEFO)">
      <div class="anke-bpb-batch-head">
        <div>
          <h3 class="anke-bpb-batch-title">Select Batch / Lot (FEFO)</h3>
          <div class="anke-bpb-batch-sub">${escapeAnkeHtml(itemName)} · ${escapeAnkeHtml(godownLabel)} · As of ${escapeAnkeHtml(voucherIsoDate)}</div>
        </div>
        <button type="button" class="anke-fuzzy-close-btn" data-bpb-batch-close="1" aria-label="Close">×</button>
      </div>
      <div class="anke-bpb-batch-search">
        <input
          type="text"
          class="anke-bpb-input"
          data-bpb-batch-search="1"
          value="${escapeAnkeHtml(query)}"
          placeholder="Filter batch no. or godown..."
          autocomplete="off"
        />
      </div>
      <div class="anke-bpb-batch-list" role="listbox">
        ${listHtml}
      </div>
      <div class="anke-bpb-batch-foot">
        ${
          activeBatch
            ? `<div><strong>Selected:</strong> ${escapeAnkeHtml(activeBatch.batchNo)} · Avail: ${escapeAnkeHtml(formatQty(activeBatch.availableQty))} ${escapeAnkeHtml(activeBatch.unitSymbol)} · Cost: ${escapeAnkeHtml(formatInrAmount(activeBatch.costRate))}</div>`
            : `<div>↑/↓ Navigate · Enter Select · Esc Close</div>`
        }
        <div class="anke-bpb-card-meta">Gold = Expiring ≤30d · Maroon = Expired (blocked by default)</div>
      </div>
    </aside>
  `;
}

export interface AnkeBatchSelectorDrawerHandle {
  batches: AnkeItemBatchRecord[];
  close: () => void;
}

/**
 * Opens a Left-Overlay Batch & Expiry Selection Drawer (Rule 41 & Rule 100)
 * sorted by FEFO/FIFO, highlighting near-expiry batches (≤30 days) in Soft Gold (`#D4AF37`)
 * and blocking/warning expired batches (`expiryDate < voucherIsoDate`) in Rich Maroon (`#800000`).
 */
export async function openBatchSelectorDrawer(
  companyId: string,
  itemId: string,
  godownId: string | undefined,
  voucherIsoDate: string,
  onSelect: (batch: AnkeItemBatchRecord) => void,
  options: BatchPriceBomVaultOptions & {
    hostElement?: HTMLElement | null;
    allowExpiredSelection?: boolean;
    onClose?: () => void;
  } = {}
): Promise<AnkeBatchSelectorDrawerHandle | null> {
  const result = await getAvailableItemBatches(
    companyId,
    itemId,
    godownId,
    voucherIsoDate,
    options
  );

  if (!result.batchFeatureEnabled) {
    showToast('Batch & Expiry tracking is disabled in F11: Company Features.', 'warning', 2000);
    return null;
  }
  if (!result.itemMaintainsBatches) {
    showToast(`Item "${result.itemName}" does not maintain batches.`, 'info', 2000);
    return null;
  }

  if (typeof document === 'undefined') {
    return { batches: result.batches, close: () => options.onClose?.() };
  }

  const host = options.hostElement || document.body;
  const wrapper = document.createElement('div');
  host.appendChild(wrapper);

  let query = '';
  let filtered = [...result.batches];
  let activeIndex = filtered.length > 0 ? 0 : -1;
  let closed = false;

  const godownLabel = godownId
    ? result.batches[0]?.godownName || godownId
    : 'All Godowns';

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    wrapper.remove();
    options.onClose?.();
  };

  const commitSelection = (batch: AnkeItemBatchRecord | undefined) => {
    if (!batch) return;
    if (batch.isExpired && !options.allowExpiredSelection) {
      showToast(
        `Blocked: Batch "${batch.batchNo}" expired on ${batch.expiryDate} (Rich Maroon warning).`,
        'warning',
        2000
      );
      return;
    }
    if (batch.isExpired && options.allowExpiredSelection) {
      showToast(
        `Warning: Selecting expired Batch "${batch.batchNo}" (Expired ${batch.expiryDate}).`,
        'warning',
        2000
      );
    } else if (batch.isExpiringWithin30Days) {
      showToast(
        `Notice: Batch "${batch.batchNo}" expires in ${batch.daysToExpiry} day(s) (${batch.expiryDate}).`,
        'warning',
        2000
      );
    }
    close();
    onSelect(batch);
  };

  const render = () => {
    if (closed) return;
    filtered = query.trim()
      ? fuzzyFilterRecords(result.batches, query, ['batchNo', 'godownName', 'expiryDate', 'mfgDate'])
      : [...result.batches];
    if (activeIndex >= filtered.length) activeIndex = filtered.length - 1;
    if (activeIndex < 0 && filtered.length > 0) activeIndex = 0;

    wrapper.innerHTML = renderBatchSelectorDrawerHtml({
      itemName: result.itemName,
      godownLabel,
      voucherIsoDate: result.voucherIsoDate,
      query,
      batches: filtered,
      activeIndex,
    });

    const inputEl = wrapper.querySelector<HTMLInputElement>('[data-bpb-batch-search="1"]');
    if (inputEl) {
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
      inputEl.addEventListener('input', () => {
        query = inputEl.value;
        activeIndex = 0;
        render();
      });
    }

    wrapper.querySelector('[data-bpb-batch-close="1"]')?.addEventListener('click', close);
    wrapper.querySelectorAll<HTMLElement>('[data-bpb-batch-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.getAttribute('data-bpb-batch-idx'));
        commitSelection(filtered[idx]);
      });
    });
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (closed) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      ev.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex + 1) % filtered.length;
        render();
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      ev.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        render();
      }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      commitSelection(filtered[activeIndex]);
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  render();

  return { batches: result.batches, close };
}

// ============================================================================
// 4. Party-Category Slab Price Lists (`resolveApplicableItemPrice`, CRUD)
// ============================================================================

function buildDefaultPriceLevels(nowIso: string): AnkePriceLevel[] {
  return DEFAULT_PRICE_LEVEL_SPECS.map((spec) => ({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    isSystemDefault: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

function normalizePriceSlabs(rawSlabs: readonly Partial<AnkePriceSlab>[]): AnkePriceSlab[] {
  return rawSlabs
    .map((s) => {
      const fromQty = roundQty4(Math.max(0, Number(s.fromQty ?? 0) || 0));
      const rawLess =
        s.lessThanQty === null || s.lessThanQty === undefined || String(s.lessThanQty).trim() === ''
          ? null
          : roundQty4(Number(s.lessThanQty));
      const lessThanQty =
        rawLess !== null && Number.isFinite(rawLess) && rawLess > fromQty ? rawLess : null;
      const rate = roundToPaise(Math.max(0, Number(s.rate ?? 0) || 0));
      const discountPercent = roundToPaise(
        Math.min(100, Math.max(0, Number(s.discountPercent ?? 0) || 0))
      );
      return {
        id: s.id || generateId('pslb'),
        fromQty,
        lessThanQty,
        rate,
        discountPercent,
      };
    })
    .sort((a, b) => a.fromQty - b.fromQty);
}

/**
 * Ensures default Price Levels (`Wholesale`, `Retail`, `Dealer`, `Distributor`) exist
 * inside encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` and returns all Price Levels
 * and Item Slab Price Lists.
 */
export async function loadPriceListsBundle(
  companyId: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<{
  priceLevels: AnkePriceLevel[];
  priceLists: AnkeItemPriceListEntry[];
  levelById: Map<string, AnkePriceLevel>;
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const nowIso = new Date().toISOString();
  const masters = await loadMastersRaw(safeId, options);

  const rawLevels = Array.isArray(masters.priceLevels)
    ? (masters.priceLevels as Array<Record<string, unknown>>)
    : [];
  const levelMap = new Map<string, AnkePriceLevel>();
  for (const r of rawLevels) {
    if (!r || typeof r !== 'object') continue;
    const id = String(r.id ?? '').trim();
    const name = String(r.name ?? '').trim();
    if (!id || !name) continue;
    levelMap.set(id, {
      id,
      name,
      description: String(r.description ?? '').trim(),
      isSystemDefault: Boolean(r.isSystemDefault),
      createdAt: String(r.createdAt ?? nowIso),
      updatedAt: String(r.updatedAt ?? nowIso),
    });
  }

  let mutated = false;
  for (const def of buildDefaultPriceLevels(nowIso)) {
    if (!levelMap.has(def.id)) {
      levelMap.set(def.id, def);
      mutated = true;
    }
  }

  const priceLevels = Array.from(levelMap.values());
  const levelById = new Map(priceLevels.map((l) => [l.id, l]));

  if (mutated) {
    await vault.saveVaultPartition(
      safeId,
      'masters',
      {
        ...masters,
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: safeId,
        priceLevels: priceLevels as unknown as Record<string, unknown>[],
        updatedAt: nowIso,
      },
      {
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
  }

  const rawLists = Array.isArray(masters.priceLists) ? masters.priceLists : [];
  const priceLists: AnkeItemPriceListEntry[] = [];
  for (const raw of rawLists) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const priceLevelId = String(r.priceLevelId ?? '').trim();
    const itemId = String(r.itemId ?? '').trim();
    const applicableFrom = normalizeIsoDateStrict(r.applicableFrom);
    if (!priceLevelId || !itemId || !applicableFrom) continue;
    const slabs = Array.isArray(r.slabs)
      ? normalizePriceSlabs(r.slabs as Array<Partial<AnkePriceSlab>>)
      : [];
    priceLists.push({
      id: String(r.id ?? generateId('plentry')),
      priceLevelId,
      priceLevelName:
        levelById.get(priceLevelId)?.name ?? String(r.priceLevelName ?? priceLevelId),
      itemId,
      itemName: String(r.itemName ?? itemId),
      applicableFrom,
      slabs,
      createdAt: String(r.createdAt ?? nowIso),
      updatedAt: String(r.updatedAt ?? nowIso),
    });
  }

  return { priceLevels, priceLists, levelById };
}

export async function savePriceLevel(
  companyId: string,
  input: { id?: string; name: string; description?: string },
  options: BatchPriceBomVaultOptions = {}
): Promise<{ success: boolean; priceLevel?: AnkePriceLevel; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const cleanName = String(input.name || '').trim();
  if (!cleanName) return { success: false, error: 'Price Level name is required.' };

  const bundle = await loadPriceListsBundle(safeId, options);
  const existing = input.id ? bundle.levelById.get(input.id) : undefined;
  const dup = bundle.priceLevels.find(
    (l) => normalizeKey(l.name) === normalizeKey(cleanName) && l.id !== existing?.id
  );
  if (dup) return { success: false, error: `Price Level "${cleanName}" already exists.` };

  const nowIso = new Date().toISOString();
  const level: AnkePriceLevel = {
    id: existing?.id ?? generateId('pl'),
    name: cleanName,
    description: String(input.description ?? '').trim(),
    isSystemDefault: existing?.isSystemDefault ?? false,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextLevels = existing
    ? bundle.priceLevels.map((l) => (l.id === level.id ? level : l))
    : [...bundle.priceLevels, level];

  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      priceLevels: nextLevels as unknown as Record<string, unknown>[],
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
      userName: options.userName || role,
      role,
      entityType: 'PRICE_LEVEL',
      entityId: level.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: level as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Price Level "${level.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Price Level "${level.name}" saved.`, 'success', 2000);
  return { success: true, priceLevel: level };
}

export async function saveItemPriceListEntry(
  companyId: string,
  input: {
    id?: string;
    priceLevelId: string;
    itemId: string;
    itemName?: string;
    applicableFrom: string;
    slabs: Array<Partial<AnkePriceSlab>>;
  },
  options: BatchPriceBomVaultOptions = {}
): Promise<{ success: boolean; entry?: AnkeItemPriceListEntry; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const applicableFrom = normalizeIsoDateStrict(input.applicableFrom);
  if (!applicableFrom) return { success: false, error: 'Valid effective date (YYYY-MM-DD) is required.' };
  if (!input.itemId) return { success: false, error: 'Select a Stock Item.' };

  const [bundle, invBundle] = await Promise.all([
    loadPriceListsBundle(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
  ]);

  const level = bundle.levelById.get(input.priceLevelId);
  if (!level) return { success: false, error: 'Selected Price Level does not exist.' };

  const slabs = normalizePriceSlabs(input.slabs);
  if (slabs.length === 0) return { success: false, error: 'Add at least one quantity pricing slab.' };

  // Guard overlapping slabs cleanly
  for (let i = 1; i < slabs.length; i++) {
    const prev = slabs[i - 1];
    const curr = slabs[i];
    if (prev.lessThanQty === null || curr.fromQty < prev.lessThanQty) {
      return {
        success: false,
        error: `Overlapping quantity slabs detected at From Qty ${curr.fromQty}. Ensure each slab's From Qty >= previous slab's Less Than Qty.`,
      };
    }
  }

  const item = invBundle.itemById.get(input.itemId);
  const nowIso = new Date().toISOString();
  const existing = bundle.priceLists.find(
    (e) =>
      (input.id && e.id === input.id) ||
      (e.priceLevelId === level.id &&
        e.itemId === input.itemId &&
        e.applicableFrom === applicableFrom)
  );

  const entry: AnkeItemPriceListEntry = {
    id: existing?.id ?? generateId('plentry'),
    priceLevelId: level.id,
    priceLevelName: level.name,
    itemId: input.itemId,
    itemName: item?.name ?? input.itemName ?? input.itemId,
    applicableFrom,
    slabs,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextLists = existing
    ? bundle.priceLists.map((e) => (e.id === entry.id ? entry : e))
    : [...bundle.priceLists, entry];

  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      priceLists: nextLists as unknown as Record<string, unknown>[],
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
      userName: options.userName || role,
      role,
      entityType: 'PRICE_LIST',
      entityId: entry.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: entry as unknown as Record<string, unknown>,
      summary: `${existing ? 'Updated' : 'Saved'} ${level.name} price list for "${entry.itemName}" effective ${applicableFrom} (${slabs.length} slab(s))`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Saved ${level.name} price slabs for ${entry.itemName}.`, 'success', 2000);
  return { success: true, entry };
}

/**
 * Resolves the applicable slab rate and trade discount for a Stock Item under a party's
 * assigned Price Level (`Wholesale`, `Retail`, `Dealer`, `Distributor`, etc.) on `voucherIsoDate`.
 * Designed for direct invocation by `F8: Sales` whenever a party has a Price Level assigned.
 */
export async function resolveApplicableItemPrice(
  companyId: string,
  priceLevelId: string,
  itemId: string,
  qty: number,
  voucherIsoDate?: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeResolvedItemPrice> {
  const safeId = normalizeCompanyId(companyId);
  const effectiveDate = normalizeIsoDateStrict(voucherIsoDate) ?? getLocalTodayIso();
  const safeQty = roundQty4(Math.max(0, Number(qty) || 0));

  const [bundle, invBundle] = await Promise.all([
    loadPriceListsBundle(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
  ]);

  const item = invBundle.itemById.get(itemId);
  const fallbackRate = roundToPaise(item?.standardSellingRate ?? item?.saleRate ?? 0);

  // Allow matching by either priceLevelId or priceLevel name (case-insensitive)
  const level =
    bundle.levelById.get(priceLevelId) ??
    bundle.priceLevels.find((l) => normalizeKey(l.name) === normalizeKey(priceLevelId));

  if (!level) {
    return {
      matched: false,
      fallbackUsed: true,
      companyId: safeId,
      priceLevelId,
      priceLevelName: priceLevelId,
      itemId,
      itemName: item?.name ?? itemId,
      qty: safeQty,
      voucherIsoDate: effectiveDate,
      applicableFrom: null,
      matchedSlab: null,
      rate: fallbackRate,
      discountPercent: 0,
      effectiveNetRate: fallbackRate,
    };
  }

  // Filter revisions effective on or before voucherIsoDate and take the latest applicableFrom
  const candidates = bundle.priceLists
    .filter(
      (entry) =>
        entry.priceLevelId === level.id &&
        entry.itemId === itemId &&
        entry.applicableFrom <= effectiveDate
    )
    .sort((a, b) => b.applicableFrom.localeCompare(a.applicableFrom));

  const activeRevision = candidates[0];
  if (activeRevision) {
    const matchedSlab =
      activeRevision.slabs.find(
        (slab) =>
          safeQty >= slab.fromQty &&
          (slab.lessThanQty === null || safeQty < slab.lessThanQty)
      ) ?? null;

    if (matchedSlab) {
      const effectiveNetRate = roundToPaise(
        matchedSlab.rate * (1 - matchedSlab.discountPercent / 100)
      );
      return {
        matched: true,
        fallbackUsed: false,
        companyId: safeId,
        priceLevelId: level.id,
        priceLevelName: level.name,
        itemId,
        itemName: item?.name ?? activeRevision.itemName,
        qty: safeQty,
        voucherIsoDate: effectiveDate,
        applicableFrom: activeRevision.applicableFrom,
        matchedSlab,
        rate: matchedSlab.rate,
        discountPercent: matchedSlab.discountPercent,
        effectiveNetRate,
      };
    }
  }

  return {
    matched: false,
    fallbackUsed: true,
    companyId: safeId,
    priceLevelId: level.id,
    priceLevelName: level.name,
    itemId,
    itemName: item?.name ?? itemId,
    qty: safeQty,
    voucherIsoDate: effectiveDate,
    applicableFrom: activeRevision?.applicableFrom ?? null,
    matchedSlab: null,
    rate: fallbackRate,
    discountPercent: 0,
    effectiveNetRate: fallbackRate,
  };
}

// ============================================================================
// 5. Manufacturing BOM Recipe & Production Journal Engine (Rules 28, 32, 39, 42, 62)
// ============================================================================

export async function loadBomRecipes(
  companyId: string,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeBomRecipe[]> {
  const safeId = normalizeCompanyId(companyId);
  const masters = await loadMastersRaw(safeId, options);
  const raw = Array.isArray(masters.boms) ? masters.boms : [];
  const nowIso = new Date().toISOString();

  return raw
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((b) => ({
      id: String(b.id ?? generateId('bom')),
      bomName: String(b.bomName ?? 'Standard BOM').trim(),
      finishedItemId: String(b.finishedItemId ?? '').trim(),
      finishedItemName: String(b.finishedItemName ?? '').trim(),
      finishedUnitSymbol: String(b.finishedUnitSymbol ?? 'NOS').trim(),
      targetOutputQty: roundQty4(Math.max(0.0001, Number(b.targetOutputQty ?? 1) || 1)),
      defaultGodownId: String(b.defaultGodownId ?? DEFAULT_MAIN_GODOWN_ID).trim(),
      defaultGodownName: String(b.defaultGodownName ?? DEFAULT_MAIN_GODOWN_NAME).trim(),
      components: Array.isArray(b.components)
        ? (b.components as Array<Record<string, unknown>>).map((c) => ({
            id: String(c.id ?? generateId('bomc')),
            rawItemId: String(c.rawItemId ?? '').trim(),
            rawItemName: String(c.rawItemName ?? '').trim(),
            unitSymbol: String(c.unitSymbol ?? 'NOS').trim(),
            godownId: String(c.godownId ?? DEFAULT_MAIN_GODOWN_ID).trim(),
            godownName: String(c.godownName ?? DEFAULT_MAIN_GODOWN_NAME).trim(),
            requiredQty: roundQty4(Math.max(0, Number(c.requiredQty ?? 0) || 0)),
            scrapPercent: roundToPaise(Math.min(99.99, Math.max(0, Number(c.scrapPercent ?? 0) || 0))),
          }))
        : [],
      defaultOverheads: Array.isArray(b.defaultOverheads)
        ? (b.defaultOverheads as Array<Record<string, unknown>>).map((o) => ({
            id: String(o.id ?? generateId('ovh')),
            label: String(o.label ?? 'Overhead').trim(),
            amount: roundToPaise(Math.max(0, Number(o.amount ?? 0) || 0)),
          }))
        : [],
      isDefaultForItem: Boolean(b.isDefaultForItem),
      createdAt: String(b.createdAt ?? nowIso),
      updatedAt: String(b.updatedAt ?? nowIso),
    }))
    .filter((b) => b.finishedItemId.length > 0);
}

export async function saveBomRecipe(
  companyId: string,
  input: {
    id?: string;
    bomName: string;
    finishedItemId: string;
    targetOutputQty: number;
    defaultGodownId?: string;
    components: Array<{
      id?: string;
      rawItemId: string;
      godownId?: string;
      requiredQty: number;
      scrapPercent?: number;
    }>;
    defaultOverheads?: Array<{ id?: string; label: string; amount: number }>;
    isDefaultForItem?: boolean;
  },
  options: BatchPriceBomVaultOptions = {}
): Promise<{ success: boolean; bom?: AnkeBomRecipe; error?: string }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const bomName = String(input.bomName || '').trim();
  if (!bomName) return { success: false, error: 'BOM Recipe name is required.' };
  const targetOutputQty = roundQty4(Number(input.targetOutputQty) || 0);
  if (targetOutputQty <= 0) return { success: false, error: 'Target Output Quantity must be greater than zero.' };

  const [{ godownById }, invBundle, existingBoms] = await Promise.all([
    ensureDefaultMainLocationGodown(safeId, options),
    initializeDefaultInventoryMasters(safeId, options),
    loadBomRecipes(safeId, options),
  ]);

  const finishedItem = invBundle.itemById.get(input.finishedItemId);
  if (!finishedItem) return { success: false, error: 'Select a valid Finished Good Stock Item.' };

  const cleanComponents: AnkeBomComponent[] = [];
  for (const c of input.components || []) {
    if (!c.rawItemId || Number(c.requiredQty) <= 0) continue;
    if (c.rawItemId === finishedItem.id) {
      return { success: false, error: 'A Finished Good cannot reference itself as a raw material component.' };
    }
    const rawItem = invBundle.itemById.get(c.rawItemId);
    if (!rawItem) continue;
    const gdn = godownById.get(c.godownId || DEFAULT_MAIN_GODOWN_ID) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
    cleanComponents.push({
      id: c.id || generateId('bomc'),
      rawItemId: rawItem.id,
      rawItemName: rawItem.name,
      unitSymbol: rawItem.unitSymbol,
      godownId: gdn.id,
      godownName: gdn.name,
      requiredQty: roundQty4(Number(c.requiredQty)),
      scrapPercent: roundToPaise(Math.min(99.99, Math.max(0, Number(c.scrapPercent ?? 0) || 0))),
    });
  }

  if (cleanComponents.length === 0) {
    return { success: false, error: 'Add at least one raw material component with quantity > 0.' };
  }

  const defGdn =
    godownById.get(input.defaultGodownId || DEFAULT_MAIN_GODOWN_ID) ??
    godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
  const existing = input.id ? existingBoms.find((b) => b.id === input.id) : undefined;
  const nowIso = new Date().toISOString();

  const bom: AnkeBomRecipe = {
    id: existing?.id ?? generateId('bom'),
    bomName,
    finishedItemId: finishedItem.id,
    finishedItemName: finishedItem.name,
    finishedUnitSymbol: finishedItem.unitSymbol,
    targetOutputQty,
    defaultGodownId: defGdn.id,
    defaultGodownName: defGdn.name,
    components: cleanComponents,
    defaultOverheads: (input.defaultOverheads ?? [])
      .filter((o) => String(o.label || '').trim().length > 0 && Number(o.amount) >= 0)
      .map((o) => ({
        id: o.id || generateId('ovh'),
        label: String(o.label).trim(),
        amount: roundToPaise(Number(o.amount) || 0),
      })),
    isDefaultForItem: input.isDefaultForItem ?? true,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextBoms = existing
    ? existingBoms.map((b) => (b.id === bom.id ? bom : b))
    : [...existingBoms, bom];

  // Persist in `masters.anke` and mirror to `inventory.anke`
  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      boms: nextBoms as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const invFile = await loadInventoryRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...invFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      boms: nextBoms as unknown as Record<string, unknown>[],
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
      userName: options.userName || role,
      role,
      entityType: 'BOM_RECIPE',
      entityId: bom.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: bom as unknown as Record<string, unknown>,
      summary: `${existing ? 'Updated' : 'Created'} BOM "${bom.bomName}" for ${bom.finishedItemName} (Target: ${formatQty(bom.targetOutputQty)} ${bom.finishedUnitSymbol}, ${bom.components.length} components)`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`BOM Recipe "${bom.bomName}" saved.`, 'success', 2000);
  return { success: true, bom };
}

/**
 * Pure proportional BOM explosion calculator:
 * Scales component quantities by `manufacturedQty / bom.targetOutputQty` and applies
 * `scrapPercent` to compute gross raw material consumption and cost.
 */
export function explodeBomForQuantity(
  bom: AnkeBomRecipe,
  manufacturedQty: number,
  rateByRawItemId: Map<string, number> = new Map()
): AnkeManufacturingRawLine[] {
  const safeMfgQty = roundQty4(Math.max(0, Number(manufacturedQty) || 0));
  const scale = bom.targetOutputQty > 0 ? safeMfgQty / bom.targetOutputQty : 0;

  return bom.components.map((comp) => {
    const baseQty = roundQty4(comp.requiredQty * scale);
    const scrapQty = roundQty4(baseQty * (comp.scrapPercent / 100));
    const consumedQty = roundQty4(baseQty + scrapQty);
    const rate = roundToPaise(rateByRawItemId.get(comp.rawItemId) ?? 0);
    const amount = roundToPaise(consumedQty * rate);

    return {
      id: generateId('mrl'),
      rawItemId: comp.rawItemId,
      rawItemName: comp.rawItemName,
      unitSymbol: comp.unitSymbol,
      godownId: comp.godownId,
      godownName: comp.godownName,
      batchNo: '',
      baseQty,
      scrapPercent: comp.scrapPercent,
      scrapQty,
      consumedQty,
      rate,
      amount,
    };
  });
}

/**
 * Pure exact `0.01`-precision Manufacturing Unit Cost calculator (Rule 39 & Rule 42):
 * `Effective Unit Cost = (Raw Material Cost + Additional Overheads) / Manufactured Qty`
 */
export function calculateManufacturingCost(
  rawMaterialLines: readonly AnkeManufacturingRawLine[],
  overheads: readonly AnkeManufacturingOverheadLine[],
  manufacturedQty: number
): AnkeManufacturingCostSummary {
  const safeQty = roundQty4(Math.max(0, Number(manufacturedQty) || 0));
  const rawMaterialCost = roundToPaise(
    rawMaterialLines.reduce((acc, l) => acc + roundToPaise(l.consumedQty * l.rate), 0)
  );
  const additionalOverheadsCost = roundToPaise(
    overheads.reduce((acc, o) => acc + roundToPaise(Math.max(0, Number(o.amount) || 0)), 0)
  );
  const totalProductionCost = roundToPaise(rawMaterialCost + additionalOverheadsCost);
  const effectiveUnitCost = safeQty > 0 ? roundToPaise(totalProductionCost / safeQty) : 0;

  return {
    manufacturedQty: safeQty,
    rawMaterialCost,
    additionalOverheadsCost,
    totalProductionCost,
    effectiveUnitCost,
  };
}

export function createEmptyManufacturingDraft(
  partial: Partial<AnkeManufacturingJournalDraft> = {}
): AnkeManufacturingJournalDraft {
  return {
    id: partial.id,
    voucherNo: partial.voucherNo ?? '',
    seriesId: partial.seriesId,
    date: partial.date ?? getLocalTodayIso(),
    finishedItemId: partial.finishedItemId ?? '',
    finishedItemName: partial.finishedItemName ?? '',
    finishedUnitSymbol: partial.finishedUnitSymbol ?? 'NOS',
    bomId: partial.bomId ?? '',
    bomName: partial.bomName ?? '',
    destinationGodownId: partial.destinationGodownId ?? DEFAULT_MAIN_GODOWN_ID,
    destinationGodownName: partial.destinationGodownName ?? DEFAULT_MAIN_GODOWN_NAME,
    manufacturedQty: roundQty4(Math.max(0, Number(partial.manufacturedQty ?? 1) || 1)),
    batchNo: partial.batchNo ?? '',
    mfgDate: partial.mfgDate ?? (partial.date ?? getLocalTodayIso()),
    expiryDate: partial.expiryDate ?? '',
    rawMaterialLines: partial.rawMaterialLines ? [...partial.rawMaterialLines] : [],
    overheads:
      partial.overheads && partial.overheads.length > 0
        ? [...partial.overheads]
        : [
            { id: generateId('ovh'), label: 'Direct Labor', amount: 0 },
            { id: generateId('ovh'), label: 'Power & Fuel', amount: 0 },
            { id: generateId('ovh'), label: 'Factory Freight / Packing', amount: 0 },
          ],
    narration: partial.narration ?? '',
    voucherStatusTag: partial.voucherStatusTag ?? 'FINAL',
  };
}

/**
 * Validates and persists a Manufacturing Journal voucher into encrypted `vouchers_YYYY_YY.anke`.
 * Enforces RBAC, `validateVoucherDateLock` (Rule 32), `generateNextVoucherNumber` (Rule 28),
 * Maker-Checker & `edit_log.anke` (Rule 62), and exact `Effective Unit Cost` valuation (Rule 39 & 42).
 */
export async function saveManufacturingJournalVoucher(
  companyId: string,
  draftInput: AnkeManufacturingJournalDraft,
  options: BatchPriceBomVaultOptions = {}
): Promise<AnkeManufacturingSaveResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const isAlteration = Boolean(draftInput.id);

  const perm = checkRolePermission(safeId, isAlteration ? 'canAlterVouchers' : 'canCreateVouchers', {
    role,
    securityConfig: secCfg,
  });
  if (!perm.allowed) {
    showToast(perm.reason, 'warning', 2000);
    return { success: false, error: perm.reason };
  }

  const normalizedDate = normalizeIsoDateStrict(draftInput.date);
  if (!normalizedDate) {
    const err = 'Enter a valid Manufacturing Journal date (YYYY-MM-DD).';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  // Rule 32: GST / ITR Period Lock Date Guard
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
    resolveF11(safeId, options),
  ]);

  const finishedItem = invBundle.itemById.get(draftInput.finishedItemId);
  if (!finishedItem) {
    const err = 'Select a valid Finished Good to manufacture.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const manufacturedQty = roundQty4(Number(draftInput.manufacturedQty) || 0);
  if (manufacturedQty <= 0) {
    const err = 'Manufactured Quantity must be greater than zero.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const cleanRawLines: AnkeManufacturingRawLine[] = draftInput.rawMaterialLines
    .filter((l) => l.rawItemId && l.consumedQty > 0)
    .map((l) => {
      const rItem = invBundle.itemById.get(l.rawItemId);
      const gdn = godownById.get(l.godownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
      const consumedQty = roundQty4(Math.max(0, l.consumedQty));
      const rate = roundToPaise(Math.max(0, l.rate || rItem?.standardCostRate || 0));
      return {
        ...l,
        rawItemId: rItem?.id ?? l.rawItemId,
        rawItemName: rItem?.name ?? l.rawItemName,
        unitSymbol: rItem?.unitSymbol ?? l.unitSymbol,
        godownId: gdn.id,
        godownName: gdn.name,
        consumedQty,
        rate,
        amount: roundToPaise(consumedQty * rate),
      };
    });

  if (cleanRawLines.length === 0) {
    const err = 'Add at least one consumed raw material line.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const destGdn =
    godownById.get(draftInput.destinationGodownId) ?? godownById.get(DEFAULT_MAIN_GODOWN_ID)!;
  if (!destGdn.allowStorageOfMaterials) {
    const err = `Destination godown "${destGdn.name}" does not allow material storage.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  // Check raw material stock availability (non-blocking warning per Rule 14)
  const shortageWarnings: string[] = [];
  for (const line of cleanRawLines) {
    const live = await getItemGodownStock(safeId, line.rawItemId, line.godownId, normalizedDate, {
      vault,
      accountingEngine: options.accountingEngine,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      excludeVoucherId: draftInput.id,
    });
    line.availableQtyHint = live.quantity;
    line.exceedsAvailableStock = line.consumedQty > live.quantity;
    if (line.exceedsAvailableStock) {
      shortageWarnings.push(
        `Raw material "${line.rawItemName}" requires ${formatQty(line.consumedQty)} ${line.unitSymbol}, but only ${formatQty(live.quantity)} is available in ${line.godownName}.`
      );
    }
  }

  const cleanOverheads: AnkeManufacturingOverheadLine[] = (draftInput.overheads ?? [])
    .filter((o) => String(o.label || '').trim().length > 0 && Number(o.amount) > 0)
    .map((o) => ({
      id: o.id || generateId('ovh'),
      label: String(o.label).trim(),
      amount: roundToPaise(Number(o.amount) || 0),
    }));

  const costSummary = calculateManufacturingCost(cleanRawLines, cleanOverheads, manufacturedQty);

  const fyKey = resolveIndianFyFromIsoDate(normalizedDate).fyKey;
  const voucherId = draftInput.id || generateId('mfgv');
  let finalVoucherNo = String(draftInput.voucherNo || '').trim();
  let finalSeriesId = draftInput.seriesId;

  if (!isAlteration) {
    const preview = await generateNextVoucherNumber(safeId, 'MANUFACTURING_JOURNAL', normalizedDate, {
      seriesId: finalSeriesId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    finalSeriesId = preview.seriesId;
    const committed = await commitVoucherNumber(safeId, 'MANUFACTURING_JOURNAL', normalizedDate, {
      seriesId: preview.seriesId,
      voucherNumber: finalVoucherNo || preview.voucherNumber,
      voucherId,
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    if (!committed.committed) {
      const err = committed.error || 'Failed to allocate Manufacturing Journal voucher number.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    finalVoucherNo = committed.voucherNumber;
  } else if (!finalVoucherNo) {
    const preview = await generateNextVoucherNumber(safeId, 'MANUFACTURING_JOURNAL', normalizedDate, {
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

  const statusTag = draftInput.voucherStatusTag ?? 'FINAL';
  const cleanBatchNo = String(draftInput.batchNo || '').trim().toUpperCase();
  const cleanMfgDate = normalizeIsoDateStrict(draftInput.mfgDate) ?? normalizedDate;
  const cleanExpDate = normalizeIsoDateStrict(draftInput.expiryDate) ?? null;

  const record: AnkeManufacturingJournalVoucherRecord = {
    id: voucherId,
    voucherType: 'MANUFACTURING_JOURNAL',
    voucherNo: finalVoucherNo,
    seriesId: finalSeriesId,
    date: normalizedDate,
    fyKey,
    bomId: draftInput.bomId,
    bomName: draftInput.bomName,
    finishedItemId: finishedItem.id,
    finishedItemName: finishedItem.name,
    finishedUnitSymbol: finishedItem.unitSymbol,
    destinationGodownId: destGdn.id,
    destinationGodownName: destGdn.name,
    manufacturedQty,
    batchNo: cleanBatchNo,
    mfgDate: cleanMfgDate,
    expiryDate: cleanExpDate,
    rawMaterialLines: cleanRawLines,
    overheads: cleanOverheads,
    sourceLines: cleanRawLines.map((l) => ({
      id: l.id,
      itemId: l.rawItemId,
      itemName: l.rawItemName,
      unitSymbol: l.unitSymbol,
      godownId: l.godownId,
      godownName: l.godownName,
      batchNo: l.batchNo,
      qty: l.consumedQty,
      rate: l.rate,
      amount: l.amount,
    })),
    destinationLines: [
      {
        id: generateId('mfg_out'),
        itemId: finishedItem.id,
        itemName: finishedItem.name,
        unitSymbol: finishedItem.unitSymbol,
        godownId: destGdn.id,
        godownName: destGdn.name,
        batchNo: cleanBatchNo,
        mfgDate: cleanMfgDate,
        expiryDate: cleanExpDate,
        qty: manufacturedQty,
        rate: costSummary.effectiveUnitCost,
        amount: costSummary.totalProductionCost,
      },
    ],
    rawMaterialCost: costSummary.rawMaterialCost,
    additionalOverheadsCost: costSummary.additionalOverheadsCost,
    totalProductionCost: costSummary.totalProductionCost,
    effectiveUnitCost: costSummary.effectiveUnitCost,
    shortageWarnings,
    narration: String(draftInput.narration || '').trim(),
    voucherStatusTag: statusTag,
    isOptional: statusTag === 'OPTIONAL',
    isMemorandum: statusTag === 'MEMORANDUM',
    isCancelled: false,
    approvalStatus,
    createdBy: String(beforeRecord?.createdBy ?? options.userName ?? role),
    createdAt: String(beforeRecord?.createdAt ?? nowIso),
    updatedAt: nowIso,
    totalAmount: costSummary.totalProductionCost,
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
      entityType: 'MANUFACTURING_JOURNAL',
      entityId: record.id,
      action: beforeRecord ? 'ALTER' : 'CREATE',
      beforeSnapshot: beforeRecord ?? null,
      afterSnapshot: record as unknown as Record<string, unknown>,
      summary: `${beforeRecord ? 'Altered' : 'Posted'} Manufacturing Journal ${record.voucherNo}: Produced ${formatQty(manufacturedQty)} ${finishedItem.unitSymbol} of "${finishedItem.name}" @ Effective Unit Cost ${formatInrAmount(costSummary.effectiveUnitCost)}${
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
      ? `Manufacturing Journal ${record.voucherNo} submitted for approval.`
      : `Manufacturing Journal ${record.voucherNo} saved (Unit Cost: ${formatInrAmount(costSummary.effectiveUnitCost)}).`,
    shortageWarnings.length > 0 ? 'warning' : 'success',
    2000
  );

  return { success: true, voucher: record, shortageWarnings };
}

// ============================================================================
// 6. Pure XSS-Safe Matte Ivory HTML Renderers (Rules 2, 91, 100)
// ============================================================================

export function renderPriceListManagerHtml(params: {
  priceLevels: readonly AnkePriceLevel[];
  selectedLevelId: string;
  selectedItemName: string;
  applicableFrom: string;
  slabs: readonly AnkePriceSlab[];
  savedEntries: readonly AnkeItemPriceListEntry[];
}): string {
  const { priceLevels, selectedLevelId, selectedItemName, applicableFrom, slabs, savedEntries } = params;
  const levelTabsHtml = priceLevels
    .map(
      (l) => `
        <button
          type="button"
          class="anke-bpb-level-tab ${l.id === selectedLevelId ? 'is-active' : ''}"
          data-pl-select-level="${escapeAnkeHtml(l.id)}"
        >${escapeAnkeHtml(l.name)}</button>
      `
    )
    .join('');

  const slabRowsHtml = slabs
    .map((s, idx) => {
      const netRate = roundToPaise(s.rate * (1 - s.discountPercent / 100));
      return `
        <tr data-pl-slab-idx="${idx}">
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-pl-field="fromQty" data-pl-slab-idx="${idx}" value="${escapeAnkeHtml(formatQty(s.fromQty))}" />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-pl-field="lessThanQty" data-pl-slab-idx="${idx}" value="${s.lessThanQty !== null ? escapeAnkeHtml(formatQty(s.lessThanQty)) : ''}" placeholder="Open (∞)" />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-pl-field="rate" data-pl-slab-idx="${idx}" value="${s.rate > 0 ? escapeAnkeHtml(s.rate.toFixed(2)) : ''}" placeholder="0.00" />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-pl-field="discountPercent" data-pl-slab-idx="${idx}" value="${escapeAnkeHtml(s.discountPercent.toFixed(2))}" />
          </td>
          <td class="is-right anke-num">${escapeAnkeHtml(formatInrAmount(netRate))}</td>
          <td class="is-right">
            <button type="button" class="anke-btn anke-btn-secondary" data-pl-action="remove-slab" data-pl-slab-idx="${idx}">×</button>
          </td>
        </tr>
      `;
    })
    .join('');

  const savedRowsHtml =
    savedEntries.length === 0
      ? `<tr><td colspan="4" class="anke-bpb-card-meta">No slab revisions saved for this Price Level yet. Select a Stock Item above and save slabs.</td></tr>`
      : savedEntries
          .map(
            (e) => `
              <tr>
                <td><strong>${escapeAnkeHtml(e.itemName)}</strong></td>
                <td class="anke-num">${escapeAnkeHtml(e.applicableFrom)}</td>
                <td>${escapeAnkeHtml(
                  e.slabs
                    .map(
                      (s) =>
                        `${formatQty(s.fromQty)}–${s.lessThanQty !== null ? formatQty(s.lessThanQty) : '∞'}: ₹${s.rate.toFixed(2)}${
                          s.discountPercent > 0 ? ` (-${s.discountPercent}%)` : ''
                        }`
                    )
                    .join(' · ')
                )}</td>
                <td class="is-right">
                  <button type="button" class="anke-btn anke-btn-secondary" data-pl-action="load-entry" data-pl-entry-id="${escapeAnkeHtml(e.id)}">Edit</button>
                </td>
              </tr>
            `
          )
          .join('');

  return `
    <div class="anke-bpb-screen">
      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h2 class="anke-bpb-card-title">Party-Category Price Levels &amp; Quantity Slabs</h2>
          <span class="anke-bpb-card-meta">Auto-applied in F8: Sales</span>
        </div>
        <div class="anke-bpb-body">
          <div class="anke-bpb-level-tabs">${levelTabsHtml}</div>
          <div class="anke-bpb-grid-2">
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-pl-item">Stock Item</label>
              <input id="anke-pl-item" type="text" class="anke-bpb-input" data-pl-lookup="item" value="${escapeAnkeHtml(selectedItemName)}" readonly placeholder="Click or press Enter to choose Stock Item" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-pl-date">Applicable From Date</label>
              <input id="anke-pl-date" type="text" class="anke-bpb-input" data-pl-header="applicableFrom" value="${escapeAnkeHtml(applicableFrom)}" placeholder="YYYY-MM-DD" />
            </div>
          </div>
          <div class="anke-bpb-table-wrap">
            <table class="anke-bpb-table">
              <thead>
                <tr>
                  <th class="is-right">From Qty (≥)</th>
                  <th class="is-right">Less Than Qty (&lt;)</th>
                  <th class="is-right">Rate (₹)</th>
                  <th class="is-right">Discount %</th>
                  <th class="is-right">Net Effective Rate</th>
                  <th class="is-right">Act</th>
                </tr>
              </thead>
              <tbody>${slabRowsHtml}</tbody>
            </table>
          </div>
          <div>
            <button type="button" class="anke-btn anke-btn-secondary" data-pl-action="add-slab">+ Add Quantity Slab</button>
          </div>
        </div>
      </section>

      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h3 class="anke-bpb-card-title">Configured Item Price Lists</h3>
          <span class="anke-bpb-card-meta">${escapeAnkeHtml(String(savedEntries.length))} revision(s)</span>
        </div>
        <div class="anke-bpb-table-wrap">
          <table class="anke-bpb-table">
            <thead>
              <tr>
                <th>Stock Item</th>
                <th>Effective From</th>
                <th>Quantity Slabs</th>
                <th class="is-right">Action</th>
              </tr>
            </thead>
            <tbody>${savedRowsHtml}</tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export function renderBomRecipeBuilderHtml(params: {
  bomName: string;
  finishedItemName: string;
  targetOutputQty: number;
  defaultGodownName: string;
  components: readonly AnkeBomComponent[];
  savedBoms: readonly AnkeBomRecipe[];
}): string {
  const { bomName, finishedItemName, targetOutputQty, defaultGodownName, components, savedBoms } = params;

  const compRowsHtml = components
    .map(
      (c, idx) => `
        <tr data-bom-comp-idx="${idx}">
          <td>
            <input type="text" class="anke-bpb-input" data-bom-lookup="raw-item" data-bom-comp-idx="${idx}" value="${escapeAnkeHtml(c.rawItemName)}" readonly placeholder="Select Raw Material" />
          </td>
          <td>
            <input type="text" class="anke-bpb-input" data-bom-lookup="comp-godown" data-bom-comp-idx="${idx}" value="${escapeAnkeHtml(c.godownName)}" readonly />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-bom-field="requiredQty" data-bom-comp-idx="${idx}" value="${c.requiredQty > 0 ? escapeAnkeHtml(formatQty(c.requiredQty)) : ''}" placeholder="0" />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-bom-field="scrapPercent" data-bom-comp-idx="${idx}" value="${escapeAnkeHtml(c.scrapPercent.toFixed(2))}" />
          </td>
          <td class="is-right">
            <button type="button" class="anke-btn anke-btn-secondary" data-bom-action="remove-comp" data-bom-comp-idx="${idx}">×</button>
          </td>
        </tr>
      `
    )
    .join('');

  const bomListHtml =
    savedBoms.length === 0
      ? `<tr><td colspan="4" class="anke-bpb-card-meta">No BOM recipes configured yet.</td></tr>`
      : savedBoms
          .map(
            (b) => `
              <tr>
                <td><strong>${escapeAnkeHtml(b.bomName)}</strong></td>
                <td>${escapeAnkeHtml(b.finishedItemName)}</td>
                <td class="is-right anke-num">${escapeAnkeHtml(formatQty(b.targetOutputQty))} ${escapeAnkeHtml(b.finishedUnitSymbol)}</td>
                <td class="is-right">${escapeAnkeHtml(String(b.components.length))} component(s)</td>
              </tr>
            `
          )
          .join('');

  return `
    <div class="anke-bpb-screen">
      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h2 class="anke-bpb-card-title">Bill of Materials (BOM) Recipe Builder</h2>
          <span class="anke-bpb-card-meta">Rule 42 · Multi-Component Manufacturing</span>
        </div>
        <div class="anke-bpb-body">
          <div class="anke-bpb-grid-4">
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-bom-name">BOM Recipe Name</label>
              <input id="anke-bom-name" type="text" class="anke-bpb-input" data-bom-header="bomName" value="${escapeAnkeHtml(bomName)}" placeholder="e.g., Standard Batch Recipe" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-bom-fg">Finished Good</label>
              <input id="anke-bom-fg" type="text" class="anke-bpb-input" data-bom-lookup="finished-item" value="${escapeAnkeHtml(finishedItemName)}" readonly placeholder="Select Finished Good" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-bom-qty">Target Output Qty</label>
              <input id="anke-bom-qty" type="text" class="anke-bpb-input anke-bpb-input-num" data-bom-header="targetOutputQty" value="${escapeAnkeHtml(formatQty(targetOutputQty))}" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-bom-gdn">Default Output Godown</label>
              <input id="anke-bom-gdn" type="text" class="anke-bpb-input" data-bom-lookup="default-godown" value="${escapeAnkeHtml(defaultGodownName)}" readonly />
            </div>
          </div>

          <div class="anke-bpb-table-wrap">
            <table class="anke-bpb-table">
              <thead>
                <tr>
                  <th>Raw Material Component</th>
                  <th>Source Godown</th>
                  <th class="is-right">Required Qty</th>
                  <th class="is-right">Scrap %</th>
                  <th class="is-right">Act</th>
                </tr>
              </thead>
              <tbody>${compRowsHtml}</tbody>
            </table>
          </div>
          <div>
            <button type="button" class="anke-btn anke-btn-secondary" data-bom-action="add-comp">+ Add Raw Material</button>
          </div>
        </div>
      </section>

      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h3 class="anke-bpb-card-title">Saved BOM Recipes</h3>
          <span class="anke-bpb-card-meta">${escapeAnkeHtml(String(savedBoms.length))} recipe(s)</span>
        </div>
        <div class="anke-bpb-table-wrap">
          <table class="anke-bpb-table">
            <thead>
              <tr>
                <th>Recipe Name</th>
                <th>Finished Good</th>
                <th class="is-right">Target Output</th>
                <th class="is-right">Components</th>
              </tr>
            </thead>
            <tbody>${bomListHtml}</tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export function renderManufacturingJournalHtml(params: {
  draft: AnkeManufacturingJournalDraft;
  cost: AnkeManufacturingCostSummary;
  isAlteration: boolean;
}): string {
  const { draft, cost, isAlteration } = params;

  const rawRowsHtml =
    draft.rawMaterialLines.length === 0
      ? `<tr><td colspan="7" class="anke-bpb-card-meta">Select a Finished Good with a BOM recipe above to auto-populate proportional raw material consumption.</td></tr>`
      : draft.rawMaterialLines
          .map(
            (l, idx) => `
              <tr class="${l.exceedsAvailableStock ? 'anke-sj-row-warn' : ''}">
                <td>
                  <strong>${escapeAnkeHtml(l.rawItemName)}</strong>
                  ${
                    l.exceedsAvailableStock
                      ? `<span class="anke-sj-shortage-note">Low stock in ${escapeAnkeHtml(l.godownName)} (Avail: ${escapeAnkeHtml(formatQty(l.availableQtyHint ?? 0))})</span>`
                      : ''
                  }
                </td>
                <td>${escapeAnkeHtml(l.godownName)}</td>
                <td class="is-right anke-num">${escapeAnkeHtml(formatQty(l.baseQty))}</td>
                <td class="is-right anke-num">${escapeAnkeHtml(l.scrapPercent.toFixed(1))}% (${escapeAnkeHtml(formatQty(l.scrapQty))})</td>
                <td class="is-right">
                  <input type="text" class="anke-bpb-input anke-bpb-input-num" data-mfg-raw="consumedQty" data-mfg-idx="${idx}" value="${escapeAnkeHtml(formatQty(l.consumedQty))}" />
                </td>
                <td class="is-right">
                  <input type="text" class="anke-bpb-input anke-bpb-input-num" data-mfg-raw="rate" data-mfg-idx="${idx}" value="${escapeAnkeHtml(l.rate.toFixed(2))}" />
                </td>
                <td class="is-right anke-num">${escapeAnkeHtml(formatInrAmount(roundToPaise(l.consumedQty * l.rate)))}</td>
              </tr>
            `
          )
          .join('');

  const ovhRowsHtml = draft.overheads
    .map(
      (o, idx) => `
        <tr>
          <td>
            <input type="text" class="anke-bpb-input" data-mfg-ovh="label" data-mfg-ovh-idx="${idx}" value="${escapeAnkeHtml(o.label)}" placeholder="e.g., Direct Labor, Power, Freight" />
          </td>
          <td class="is-right">
            <input type="text" class="anke-bpb-input anke-bpb-input-num" data-mfg-ovh="amount" data-mfg-ovh-idx="${idx}" value="${o.amount > 0 ? escapeAnkeHtml(o.amount.toFixed(2)) : ''}" placeholder="0.00" />
          </td>
          <td class="is-right">
            <button type="button" class="anke-btn anke-btn-secondary" data-mfg-action="remove-ovh" data-mfg-ovh-idx="${idx}">×</button>
          </td>
        </tr>
      `
    )
    .join('');

  return `
    <div class="anke-bpb-screen">
      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h2 class="anke-bpb-card-title">${isAlteration ? 'Alter Manufacturing Journal' : 'Manufacturing Journal — BOM Production &amp; Unit Costing'}</h2>
          <span class="anke-bpb-card-meta">Rule 42 · Exact 0.01 Unit Costing</span>
        </div>
        <div class="anke-bpb-body">
          <div class="anke-bpb-grid-4">
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-vno">Voucher No.</label>
              <input id="anke-mfg-vno" type="text" class="anke-bpb-input" data-mfg-header="voucherNo" value="${escapeAnkeHtml(draft.voucherNo)}" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-date">Production Date (F2)</label>
              <input id="anke-mfg-date" type="text" class="anke-bpb-input" data-mfg-header="date" value="${escapeAnkeHtml(draft.date)}" placeholder="YYYY-MM-DD" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-fg">Finished Good (BOM)</label>
              <input id="anke-mfg-fg" type="text" class="anke-bpb-input" data-mfg-lookup="finished-item" value="${escapeAnkeHtml(draft.finishedItemName)}" readonly placeholder="Select Finished Good" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-qty">Manufactured Quantity (${escapeAnkeHtml(draft.finishedUnitSymbol)})</label>
              <input id="anke-mfg-qty" type="text" class="anke-bpb-input anke-bpb-input-num" data-mfg-header="manufacturedQty" value="${escapeAnkeHtml(formatQty(draft.manufacturedQty))}" />
            </div>
          </div>

          <div class="anke-bpb-grid-4">
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-gdn">Destination Godown</label>
              <input id="anke-mfg-gdn" type="text" class="anke-bpb-input" data-mfg-lookup="dest-godown" value="${escapeAnkeHtml(draft.destinationGodownName)}" readonly />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-batch">Output Batch / Lot No. (Optional)</label>
              <input id="anke-mfg-batch" type="text" class="anke-bpb-input" data-mfg-header="batchNo" value="${escapeAnkeHtml(draft.batchNo)}" placeholder="e.g., LOT-2605A" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-mfgdt">Mfg Date</label>
              <input id="anke-mfg-mfgdt" type="text" class="anke-bpb-input" data-mfg-header="mfgDate" value="${escapeAnkeHtml(draft.mfgDate)}" />
            </div>
            <div class="anke-bpb-field">
              <label class="anke-bpb-label" for="anke-mfg-expdt">Expiry Date</label>
              <input id="anke-mfg-expdt" type="text" class="anke-bpb-input" data-mfg-header="expiryDate" value="${escapeAnkeHtml(draft.expiryDate)}" placeholder="YYYY-MM-DD" />
            </div>
          </div>

          <div class="anke-bpb-kpi-strip">
            <div class="anke-bpb-kpi">
              <span class="anke-bpb-kpi-label">Raw Material Cost</span>
              <span class="anke-bpb-kpi-value">${escapeAnkeHtml(formatInrAmount(cost.rawMaterialCost))}</span>
            </div>
            <div class="anke-bpb-kpi">
              <span class="anke-bpb-kpi-label">Direct Overheads</span>
              <span class="anke-bpb-kpi-value">${escapeAnkeHtml(formatInrAmount(cost.additionalOverheadsCost))}</span>
            </div>
            <div class="anke-bpb-kpi">
              <span class="anke-bpb-kpi-label">Total Production Cost</span>
              <span class="anke-bpb-kpi-value">${escapeAnkeHtml(formatInrAmount(cost.totalProductionCost))}</span>
            </div>
            <div class="anke-bpb-kpi is-highlight">
              <span class="anke-bpb-kpi-label">Effective Unit Cost</span>
              <span class="anke-bpb-kpi-value">${escapeAnkeHtml(formatInrAmount(cost.effectiveUnitCost))} / ${escapeAnkeHtml(draft.finishedUnitSymbol)}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h3 class="anke-bpb-card-title">Proportional Raw Material Consumption (${escapeAnkeHtml(draft.bomName || 'No BOM Selected')})</h3>
          <span class="anke-bpb-card-meta">${escapeAnkeHtml(String(draft.rawMaterialLines.length))} component(s)</span>
        </div>
        <div class="anke-bpb-table-wrap">
          <table class="anke-bpb-table">
            <thead>
              <tr>
                <th>Raw Material</th>
                <th>Source Godown</th>
                <th class="is-right">Base Qty</th>
                <th class="is-right">Scrap</th>
                <th class="is-right">Consumed Qty</th>
                <th class="is-right">Cost Rate (₹)</th>
                <th class="is-right">Amount</th>
              </tr>
            </thead>
            <tbody>${rawRowsHtml}</tbody>
          </table>
        </div>
      </section>

      <section class="anke-bpb-card">
        <div class="anke-bpb-card-head">
          <h3 class="anke-bpb-card-title">Additional Manufacturing Overheads (Labor, Power, Freight)</h3>
          <button type="button" class="anke-btn anke-btn-secondary" data-mfg-action="add-ovh">+ Add Overhead</button>
        </div>
        <div class="anke-bpb-table-wrap">
          <table class="anke-bpb-table">
            <thead>
              <tr>
                <th>Overhead Expense Head</th>
                <th class="is-right">Amount (₹)</th>
                <th class="is-right">Act</th>
              </tr>
            </thead>
            <tbody>${ovhRowsHtml}</tbody>
          </table>
        </div>
      </section>

      <section class="anke-bpb-card">
        <div class="anke-bpb-body">
          <div class="anke-bpb-field">
            <label class="anke-bpb-label" for="anke-mfg-narration">Production Batch Remarks / Narration</label>
            <input id="anke-mfg-narration" type="text" class="anke-bpb-input" data-mfg-header="narration" value="${escapeAnkeHtml(draft.narration)}" placeholder="Work order no., shift supervisor, or batch QC note" />
          </div>
        </div>
      </section>
    </div>
  `;
}

// ============================================================================
// 7. Interactive Full-Width Screens (`openPriceListManager`,
//    `openBomRecipeBuilder`, `openManufacturingJournalScreen` — Rules 1, 2, 3, 100)
// ============================================================================

export async function openPriceListManager(
  container: HTMLElement,
  options: BatchPriceBomVaultOptions & {
    companyId?: string;
    companyName?: string;
    onClose?: () => void;
  } = {}
): Promise<{ shell: AnkeShellHandles; keyboard: AnkeKeyboardController; destroy: () => void }> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  let [plBundle, invBundle] = await Promise.all([
    loadPriceListsBundle(companyId, options),
    initializeDefaultInventoryMasters(companyId, options),
  ]);

  let selectedLevelId = plBundle.priceLevels[0]?.id || 'pl_wholesale';
  let selectedItemId = '';
  let selectedItemName = '';
  let applicableFrom = getLocalTodayIso();
  let slabs: AnkePriceSlab[] = [
    { id: generateId('pslb'), fromQty: 0, lessThanQty: 10, rate: 0, discountPercent: 0 },
    { id: generateId('pslb'), fromQty: 10, lessThanQty: null, rate: 0, discountPercent: 5 },
  ];

  interface Opt {
    id: string;
    label: string;
    sublabel: string;
    meta?: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<Opt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Price Lists',
    screenTitle: 'Party-Category Slab Price List Manager',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Pricing Rules</span>`,
    sidebarSections: [
      {
        title: 'Price List Actions',
        items: [
          { id: 'pl-item', label: 'Select Stock Item', shortcut: 'Enter', onClick: () => openItemDrawer() },
          {
            id: 'pl-slab',
            label: 'Add Quantity Slab',
            shortcut: '+',
            onClick: () => {
              const last = slabs[slabs.length - 1];
              slabs.push({
                id: generateId('pslb'),
                fromQty: last?.lessThanQty ?? (last ? last.fromQty + 10 : 0),
                lessThanQty: null,
                rate: last?.rate ?? 0,
                discountPercent: last?.discountPercent ?? 0,
              });
              render();
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      { id: 'save', label: 'Save Price Slabs', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
    footerLeftHtml: '<span>↑/↓ Navigate · Enter Select · Ctrl+A Save Slabs · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Save Price Slabs', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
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
    mainEl.innerHTML = renderPriceListManagerHtml({
      priceLevels: plBundle.priceLevels,
      selectedLevelId,
      selectedItemName,
      applicableFrom,
      slabs,
      savedEntries: plBundle.priceLists.filter((e) => e.priceLevelId === selectedLevelId),
    });
  };

  const openItemDrawer = () => {
    closeDrawer();
    const body = shell.leftDrawerBodyEl;
    if (!body) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Select Stock Item',
      subtitle: 'Type to search · Enter select · Esc close',
      onCloseClick: closeDrawer,
    });
    const opts: Opt[] = invBundle.stockItems.map((it) => ({
      id: it.id,
      label: it.name,
      sublabel: `${it.stockGroupName} · ${it.unitSymbol}`,
      meta: `Std Sell: ₹${it.standardSellingRate.toFixed(2)}`,
    }));
    drawerHandle = renderFuzzySelectionList(body, opts, {
      overlayMode: 'inline',
      title: 'Stock Items',
      placeholder: 'Search item...',
      searchFields: ['label', 'sublabel'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      getRightText: (o) => o.meta || '',
      onSelect: (opt) => {
        const item = invBundle.itemById.get(opt.id);
        if (item) {
          selectedItemId = item.id;
          selectedItemName = item.name;
          const existing = plBundle.priceLists.find(
            (e) => e.priceLevelId === selectedLevelId && e.itemId === item.id
          );
          if (existing) {
            applicableFrom = existing.applicableFrom;
            slabs = existing.slabs.map((s) => ({ ...s }));
          } else {
            slabs = [
              { id: generateId('pslb'), fromQty: 0, lessThanQty: 10, rate: item.standardSellingRate, discountPercent: 0 },
              { id: generateId('pslb'), fromQty: 10, lessThanQty: null, rate: item.standardSellingRate, discountPercent: 5 },
            ];
          }
        }
        closeDrawer();
        render();
      },
      onClose: closeDrawer,
    });
  };

  const handleSave = async () => {
    const res = await saveItemPriceListEntry(
      companyId,
      {
        priceLevelId: selectedLevelId,
        itemId: selectedItemId,
        itemName: selectedItemName,
        applicableFrom,
        slabs,
      },
      options
    );
    if (res.success) {
      plBundle = await loadPriceListsBundle(companyId, options);
      render();
    } else if (res.error) {
      showToast(res.error, 'warning', 2000);
    }
  };

  const onChange = (ev: Event) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target) return;
    if (target.getAttribute('data-pl-header') === 'applicableFrom') {
      const parsed = parseSmartDate(target.value);
      if (parsed) {
        applicableFrom = parsed;
        target.value = parsed;
      }
      return;
    }
    const field = target.getAttribute('data-pl-field');
    const idx = Number(target.getAttribute('data-pl-slab-idx'));
    const slab = slabs[idx];
    if (!field || !slab) return;

    if (field === 'lessThanQty' && target.value.trim() === '') {
      slab.lessThanQty = null;
      render();
      return;
    }
    const evalVal = evaluateMathInput(target.value);
    const num = Math.max(0, evalVal !== null ? evalVal : Number(target.value) || 0);
    if (field === 'fromQty') slab.fromQty = roundQty4(num);
    else if (field === 'lessThanQty') slab.lessThanQty = num > 0 ? roundQty4(num) : null;
    else if (field === 'rate') slab.rate = roundToPaise(num);
    else if (field === 'discountPercent') slab.discountPercent = roundToPaise(Math.min(100, num));
    render();
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const lvlBtn = target.closest<HTMLElement>('[data-pl-select-level]');
    if (lvlBtn) {
      selectedLevelId = lvlBtn.getAttribute('data-pl-select-level') || selectedLevelId;
      render();
      return;
    }
    if (target.getAttribute('data-pl-lookup') === 'item') {
      openItemDrawer();
      return;
    }
    const actBtn = target.closest<HTMLElement>('[data-pl-action]');
    if (!actBtn) return;
    const action = actBtn.getAttribute('data-pl-action');
    if (action === 'add-slab') {
      const last = slabs[slabs.length - 1];
      slabs.push({
        id: generateId('pslb'),
        fromQty: last?.lessThanQty ?? (last ? last.fromQty + 10 : 0),
        lessThanQty: null,
        rate: last?.rate ?? 0,
        discountPercent: last?.discountPercent ?? 0,
      });
      render();
    } else if (action === 'remove-slab') {
      const idx = Number(actBtn.getAttribute('data-pl-slab-idx'));
      if (slabs.length > 1) slabs.splice(idx, 1);
      render();
    } else if (action === 'load-entry') {
      const entryId = actBtn.getAttribute('data-pl-entry-id');
      const found = plBundle.priceLists.find((e) => e.id === entryId);
      if (found) {
        selectedItemId = found.itemId;
        selectedItemName = found.itemName;
        applicableFrom = found.applicableFrom;
        slabs = found.slabs.map((s) => ({ ...s }));
        render();
      }
    }
  };

  mainEl.addEventListener('change', onChange);
  mainEl.addEventListener('click', onClick);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onEscape: () => {
      if (drawerHandle) closeDrawer();
      else options.onClose?.();
    },
  });

  render();
  mainEl.querySelector<HTMLInputElement>('#anke-pl-item')?.focus();

  return {
    shell,
    keyboard,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('change', onChange);
      mainEl.removeEventListener('click', onClick);
      keyboard.destroy();
    },
  };
}

export async function openBomRecipeBuilder(
  container: HTMLElement,
  options: BatchPriceBomVaultOptions & {
    companyId?: string;
    companyName?: string;
    onSaved?: (bom: AnkeBomRecipe) => void;
    onClose?: () => void;
  } = {}
): Promise<{ shell: AnkeShellHandles; keyboard: AnkeKeyboardController; destroy: () => void }> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  let [{ godowns, godownById }, invBundle, savedBoms] = await Promise.all([
    ensureDefaultMainLocationGodown(companyId, options),
    initializeDefaultInventoryMasters(companyId, options),
    loadBomRecipes(companyId, options),
  ]);

  let bomName = 'Standard Recipe';
  let finishedItemId = '';
  let finishedItemName = '';
  let targetOutputQty = 1;
  let defaultGodownId = DEFAULT_MAIN_GODOWN_ID;
  let defaultGodownName = DEFAULT_MAIN_GODOWN_NAME;
  let components: AnkeBomComponent[] = [
    {
      id: generateId('bomc'),
      rawItemId: '',
      rawItemName: '',
      unitSymbol: 'NOS',
      godownId: DEFAULT_MAIN_GODOWN_ID,
      godownName: DEFAULT_MAIN_GODOWN_NAME,
      requiredQty: 0,
      scrapPercent: 0,
    },
  ];

  interface Opt {
    id: string;
    label: string;
    sublabel: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<Opt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'BOM Builder',
    screenTitle: 'Bill of Materials (BOM) Recipe Configuration',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Manufacturing</span>`,
    sidebarSections: [
      {
        title: 'BOM Tools',
        items: [
          {
            id: 'bom-add',
            label: 'Add Raw Material',
            shortcut: '+',
            onClick: () => {
              components.push({
                id: generateId('bomc'),
                rawItemId: '',
                rawItemName: '',
                unitSymbol: 'NOS',
                godownId: DEFAULT_MAIN_GODOWN_ID,
                godownName: DEFAULT_MAIN_GODOWN_NAME,
                requiredQty: 0,
                scrapPercent: 0,
              });
              render();
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      { id: 'save', label: 'Save BOM Recipe', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
    footerLeftHtml: '<span>↑/↓ Navigate · Enter Select · Ctrl+A Save BOM · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Save BOM Recipe', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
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
    mainEl.innerHTML = renderBomRecipeBuilderHtml({
      bomName,
      finishedItemName,
      targetOutputQty,
      defaultGodownName,
      components,
      savedBoms,
    });
  };

  const openLookup = (kind: 'finished' | 'default-godown' | 'raw-item' | 'comp-godown', compIdx = 0) => {
    closeDrawer();
    const body = shell.leftDrawerBodyEl;
    if (!body) return;
    const isItem = kind === 'finished' || kind === 'raw-item';
    shell.updateLeftDrawer({
      open: true,
      title: isItem ? 'Select Stock Item' : 'Select Godown',
      subtitle: 'Type to filter · Enter select · Esc close',
      onCloseClick: closeDrawer,
    });

    const opts: Opt[] = isItem
      ? invBundle.stockItems.map((it) => ({
          id: it.id,
          label: it.name,
          sublabel: `${it.stockGroupName} · ${it.unitSymbol}`,
        }))
      : godowns
          .filter((g) => g.allowStorageOfMaterials)
          .map((g) => ({ id: g.id, label: g.name, sublabel: g.siteCode || g.parentGodownName }));

    drawerHandle = renderFuzzySelectionList(body, opts, {
      overlayMode: 'inline',
      title: isItem ? 'Stock Items' : 'Godowns',
      placeholder: isItem ? 'Search item...' : 'Search godown...',
      searchFields: ['label', 'sublabel'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      onSelect: (opt) => {
        if (kind === 'finished') {
          const it = invBundle.itemById.get(opt.id);
          if (it) {
            finishedItemId = it.id;
            finishedItemName = it.name;
          }
        } else if (kind === 'default-godown') {
          const g = godownById.get(opt.id);
          if (g) {
            defaultGodownId = g.id;
            defaultGodownName = g.name;
          }
        } else if (kind === 'raw-item') {
          const it = invBundle.itemById.get(opt.id);
          const comp = components[compIdx];
          if (it && comp) {
            comp.rawItemId = it.id;
            comp.rawItemName = it.name;
            comp.unitSymbol = it.unitSymbol;
          }
        } else if (kind === 'comp-godown') {
          const g = godownById.get(opt.id);
          const comp = components[compIdx];
          if (g && comp) {
            comp.godownId = g.id;
            comp.godownName = g.name;
          }
        }
        closeDrawer();
        render();
      },
      onClose: closeDrawer,
    });
  };

  const handleSave = async () => {
    const res = await saveBomRecipe(
      companyId,
      {
        bomName,
        finishedItemId,
        targetOutputQty,
        defaultGodownId,
        components,
      },
      options
    );
    if (res.success && res.bom) {
      options.onSaved?.(res.bom);
      savedBoms = await loadBomRecipes(companyId, options);
      render();
    } else if (res.error) {
      showToast(res.error, 'warning', 2000);
    }
  };

  const onChange = (ev: Event) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target) return;
    const h = target.getAttribute('data-bom-header');
    if (h === 'bomName') {
      bomName = target.value;
      return;
    }
    if (h === 'targetOutputQty') {
      const evNum = evaluateMathInput(target.value);
      targetOutputQty = roundQty4(Math.max(0.0001, evNum !== null ? evNum : Number(target.value) || 1));
      render();
      return;
    }
    const f = target.getAttribute('data-bom-field');
    const idx = Number(target.getAttribute('data-bom-comp-idx'));
    const comp = components[idx];
    if (!f || !comp) return;
    const evNum = evaluateMathInput(target.value);
    const num = Math.max(0, evNum !== null ? evNum : Number(target.value) || 0);
    if (f === 'requiredQty') comp.requiredQty = roundQty4(num);
    else if (f === 'scrapPercent') comp.scrapPercent = roundToPaise(Math.min(99.99, num));
    render();
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const lookup = target.getAttribute('data-bom-lookup');
    if (lookup === 'finished-item') {
      openLookup('finished');
      return;
    }
    if (lookup === 'default-godown') {
      openLookup('default-godown');
      return;
    }
    if (lookup === 'raw-item') {
      openLookup('raw-item', Number(target.getAttribute('data-bom-comp-idx')));
      return;
    }
    if (lookup === 'comp-godown') {
      openLookup('comp-godown', Number(target.getAttribute('data-bom-comp-idx')));
      return;
    }
    const btn = target.closest<HTMLElement>('[data-bom-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-bom-action');
    if (action === 'add-comp') {
      components.push({
        id: generateId('bomc'),
        rawItemId: '',
        rawItemName: '',
        unitSymbol: 'NOS',
        godownId: DEFAULT_MAIN_GODOWN_ID,
        godownName: DEFAULT_MAIN_GODOWN_NAME,
        requiredQty: 0,
        scrapPercent: 0,
      });
      render();
    } else if (action === 'remove-comp') {
      const idx = Number(btn.getAttribute('data-bom-comp-idx'));
      if (components.length > 1) components.splice(idx, 1);
      render();
    }
  };

  mainEl.addEventListener('change', onChange);
  mainEl.addEventListener('click', onClick);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onEscape: () => {
      if (drawerHandle) closeDrawer();
      else options.onClose?.();
    },
  });

  render();
  mainEl.querySelector<HTMLInputElement>('#anke-bom-name')?.focus();

  return {
    shell,
    keyboard,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('change', onChange);
      mainEl.removeEventListener('click', onClick);
      keyboard.destroy();
    },
  };
}

export async function openManufacturingJournalScreen(
  container: HTMLElement,
  options: BatchPriceBomVaultOptions & {
    companyId?: string;
    companyName?: string;
    initialDraft?: Partial<AnkeManufacturingJournalDraft>;
    onSaved?: (voucher: AnkeManufacturingJournalVoucherRecord) => void;
    onClose?: () => void;
  } = {}
): Promise<{
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeManufacturingJournalDraft;
  destroy: () => void;
}> {
  const ctx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || ctx?.companyId || 'CMP_10001');
  const companyName = options.companyName || ctx?.name || 'Anke Cloud OS Company';

  const [{ godowns, godownById }, invBundle, bomRecipes] = await Promise.all([
    ensureDefaultMainLocationGodown(companyId, options),
    initializeDefaultInventoryMasters(companyId, options),
    loadBomRecipes(companyId, options),
  ]);

  const initialDate = normalizeIsoDateStrict(options.initialDraft?.date) ?? getLocalTodayIso();
  const previewNo =
    options.initialDraft?.voucherNo ||
    (
      await generateNextVoucherNumber(companyId, 'MANUFACTURING_JOURNAL', initialDate, {
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      })
    ).voucherNumber;

  let draft = createEmptyManufacturingDraft({
    ...options.initialDraft,
    voucherNo: previewNo,
    date: initialDate,
  });

  interface Opt {
    id: string;
    label: string;
    sublabel: string;
    meta?: string;
  }
  let drawerHandle: AnkeFuzzySelectionHandle<Opt> | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Manufacturing Journal',
    screenTitle: draft.id
      ? `Alter Manufacturing Journal — ${draft.voucherNo}`
      : 'Manufacturing Journal (BOM Production)',
    alterationBadge: Boolean(draft.id),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Production Costing</span>`,
    sidebarSections: [
      {
        title: 'Production Actions',
        items: [
          { id: 'mfg-fg', label: 'Select Finished Good', shortcut: 'Enter', onClick: () => openLookup('finished') },
          { id: 'mfg-gdn', label: 'Destination Godown', shortcut: 'G', onClick: () => openLookup('dest-godown') },
          {
            id: 'mfg-ovh',
            label: 'Add Overhead Expense',
            shortcut: '+',
            onClick: () => {
              draft.overheads.push({ id: generateId('ovh'), label: '', amount: 0 });
              render();
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      { id: 'save', label: 'Post Production', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
    footerLeftHtml:
      '<span>↑/↓ Navigate · Enter Select/Next · F2 Date · Ctrl+A Post Manufacturing Journal · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'save', label: 'Post Production', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  const closeDrawer = () => {
    drawerHandle?.destroy();
    drawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const applyBomExplosion = async (bom: AnkeBomRecipe, qty: number) => {
    const rateMap = new Map<string, number>();
    const availMap = new Map<string, number>();

    for (const comp of bom.components) {
      const live = await getItemGodownStock(companyId, comp.rawItemId, comp.godownId, draft.date, {
        vault: options.vault,
        accountingEngine: options.accountingEngine,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        excludeVoucherId: draft.id,
      });
      const rawItem = invBundle.itemById.get(comp.rawItemId);
      const effectiveRate =
        live.avgRate > 0 ? live.avgRate : roundToPaise(rawItem?.standardCostRate ?? 0);
      rateMap.set(comp.rawItemId, effectiveRate);
      availMap.set(`${comp.rawItemId}::${comp.godownId}`, live.quantity);
    }

    const lines = explodeBomForQuantity(bom, qty, rateMap).map((line) => {
      const avail = availMap.get(`${line.rawItemId}::${line.godownId}`) ?? 0;
      return {
        ...line,
        availableQtyHint: avail,
        exceedsAvailableStock: line.consumedQty > avail,
      };
    });

    draft.bomId = bom.id;
    draft.bomName = bom.bomName;
    draft.destinationGodownId = bom.defaultGodownId;
    draft.destinationGodownName = bom.defaultGodownName;
    draft.rawMaterialLines = lines;
    if (bom.defaultOverheads.length > 0) {
      draft.overheads = bom.defaultOverheads.map((o) => ({
        id: generateId('ovh'),
        label: o.label,
        amount: o.amount,
      }));
    }
  };

  const render = () => {
    if (destroyed) return;
    const cost = calculateManufacturingCost(
      draft.rawMaterialLines,
      draft.overheads,
      draft.manufacturedQty
    );
    mainEl.innerHTML = renderManufacturingJournalHtml({
      draft,
      cost,
      isAlteration: Boolean(draft.id),
    });
  };

  const openLookup = (kind: 'finished' | 'dest-godown') => {
    closeDrawer();
    const body = shell.leftDrawerBodyEl;
    if (!body) return;

    shell.updateLeftDrawer({
      open: true,
      title: kind === 'finished' ? 'Select Finished Good (BOM)' : 'Select Destination Godown',
      subtitle: 'Type to search · Enter select · Esc close',
      onCloseClick: closeDrawer,
    });

    const opts: Opt[] =
      kind === 'finished'
        ? invBundle.stockItems.map((it) => {
            const matchedBom = bomRecipes.find((b) => b.finishedItemId === it.id);
            return {
              id: it.id,
              label: it.name,
              sublabel: matchedBom
                ? `BOM: ${matchedBom.bomName} (${matchedBom.components.length} components)`
                : `${it.stockGroupName} · No BOM configured`,
              meta: it.unitSymbol,
            };
          })
        : godowns
            .filter((g: AnkeGodownMaster) => g.allowStorageOfMaterials)
            .map((g) => ({ id: g.id, label: g.name, sublabel: g.siteCode || g.parentGodownName }));

    drawerHandle = renderFuzzySelectionList(body, opts, {
      overlayMode: 'inline',
      title: kind === 'finished' ? 'Finished Goods' : 'Godowns',
      placeholder: kind === 'finished' ? 'Search finished good...' : 'Search godown...',
      searchFields: ['label', 'sublabel'],
      getLabel: (o) => o.label,
      getSubtitle: (o) => o.sublabel,
      getRightText: (o) => o.meta || '',
      onSelect: (opt) => {
        closeDrawer();
        if (kind === 'finished') {
          const it = invBundle.itemById.get(opt.id);
          if (!it) return;
          draft.finishedItemId = it.id;
          draft.finishedItemName = it.name;
          draft.finishedUnitSymbol = it.unitSymbol;
          const bom = bomRecipes.find((b) => b.finishedItemId === it.id);
          if (bom) {
            void applyBomExplosion(bom, draft.manufacturedQty).then(() => {
              render();
              mainEl.querySelector<HTMLInputElement>('#anke-mfg-qty')?.focus();
            });
          } else {
            draft.bomId = '';
            draft.bomName = '';
            draft.rawMaterialLines = [];
            render();
            showToast(`No BOM recipe configured for "${it.name}".`, 'info', 2000);
          }
        } else {
          const g = godownById.get(opt.id);
          if (g) {
            draft.destinationGodownId = g.id;
            draft.destinationGodownName = g.name;
            render();
          }
        }
      },
      onClose: closeDrawer,
    });
  };

  const handleSave = async () => {
    const res = await saveManufacturingJournalVoucher(companyId, draft, options);
    if (res.success && res.voucher) {
      options.onSaved?.(res.voucher);
      const nextNo = (
        await generateNextVoucherNumber(companyId, 'MANUFACTURING_JOURNAL', draft.date, {
          vault: options.vault,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        })
      ).voucherNumber;
      draft = createEmptyManufacturingDraft({
        voucherNo: nextNo,
        date: draft.date,
        destinationGodownId: draft.destinationGodownId,
        destinationGodownName: draft.destinationGodownName,
      });
      render();
      mainEl.querySelector<HTMLInputElement>('#anke-mfg-fg')?.focus();
    }
  };

  const onChange = (ev: Event) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target) return;

    const headerKey = target.getAttribute('data-mfg-header');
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
    if (headerKey === 'batchNo') {
      draft.batchNo = target.value;
      return;
    }
    if (headerKey === 'mfgDate') {
      const parsed = parseSmartDate(target.value);
      if (parsed) draft.mfgDate = parsed;
      return;
    }
    if (headerKey === 'expiryDate') {
      const parsed = parseSmartDate(target.value);
      draft.expiryDate = parsed || '';
      return;
    }
    if (headerKey === 'narration') {
      draft.narration = target.value;
      return;
    }
    if (headerKey === 'manufacturedQty') {
      const evNum = evaluateMathInput(target.value);
      draft.manufacturedQty = roundQty4(
        Math.max(0.0001, evNum !== null ? evNum : Number(target.value) || 1)
      );
      const bom = bomRecipes.find((b) => b.id === draft.bomId);
      if (bom) {
        void applyBomExplosion(bom, draft.manufacturedQty).then(render);
      } else {
        render();
      }
      return;
    }

    const rawField = target.getAttribute('data-mfg-raw');
    if (rawField) {
      const idx = Number(target.getAttribute('data-mfg-idx'));
      const line = draft.rawMaterialLines[idx];
      if (!line) return;
      const evNum = evaluateMathInput(target.value);
      const num = Math.max(0, evNum !== null ? evNum : Number(target.value) || 0);
      if (rawField === 'consumedQty') {
        line.consumedQty = roundQty4(num);
        line.exceedsAvailableStock =
          line.availableQtyHint !== undefined && line.consumedQty > line.availableQtyHint;
      } else if (rawField === 'rate') {
        line.rate = roundToPaise(num);
      }
      line.amount = roundToPaise(line.consumedQty * line.rate);
      render();
      return;
    }

    const ovhField = target.getAttribute('data-mfg-ovh');
    if (ovhField) {
      const idx = Number(target.getAttribute('data-mfg-ovh-idx'));
      const ovh = draft.overheads[idx];
      if (!ovh) return;
      if (ovhField === 'label') {
        ovh.label = target.value;
      } else if (ovhField === 'amount') {
        const evNum = evaluateMathInput(target.value);
        ovh.amount = roundToPaise(Math.max(0, evNum !== null ? evNum : Number(target.value) || 0));
        render();
      }
    }
  };

  const onClick = (ev: Event) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const lookup = target.getAttribute('data-mfg-lookup');
    if (lookup === 'finished-item') {
      openLookup('finished');
      return;
    }
    if (lookup === 'dest-godown') {
      openLookup('dest-godown');
      return;
    }
    const btn = target.closest<HTMLElement>('[data-mfg-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-mfg-action');
    if (action === 'add-ovh') {
      draft.overheads.push({ id: generateId('ovh'), label: '', amount: 0 });
      render();
    } else if (action === 'remove-ovh') {
      const idx = Number(btn.getAttribute('data-mfg-ovh-idx'));
      draft.overheads.splice(idx, 1);
      render();
    }
  };

  mainEl.addEventListener('change', onChange);
  mainEl.addEventListener('click', onClick);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onSave: () => void handleSave(),
    onDateShortcut: () => mainEl.querySelector<HTMLInputElement>('#anke-mfg-date')?.focus(),
    onEscape: () => {
      if (drawerHandle) closeDrawer();
      else options.onClose?.();
    },
  });

  render();
  mainEl.querySelector<HTMLInputElement>('#anke-mfg-fg')?.focus();

  return {
    shell,
    keyboard,
    getDraft: () => draft,
    destroy: () => {
      destroyed = true;
      closeDrawer();
      mainEl.removeEventListener('change', onChange);
      mainEl.removeEventListener('click', onClick);
      keyboard.destroy();
    },
  };
}
