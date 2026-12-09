/**
 * ANKE CLOUD OS — INVENTORY MASTERS, UNITS OF MEASURE & STOCK ITEM DIRECTORY ENGINE
 * Enforces Rules 1, 2, 3, 8, 11, 16, 17, 18, 19, 23, 25, 26, 29, 39, 40, 41, 43, 45,
 * 51, 61, 62, 65, 66, 67, 78, 88, 91, 92, 97, and 100 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Stock Groups, Stock Categories & Simple/Compound Units (`UQC`):
 *    - Hierarchical `Stock Groups` (with `Primary` root & `shouldQuantitiesBeAdded` toggle)
 *      and `Stock Categories` persisted in encrypted `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`.
 *    - Simple Units mapped to official Indian GST UQC codes (`NOS-NUMBERS`, `KGS-KILOGRAMS`,
 *      `LTR-LITRES`, `MTR-METERS`, `BOX-BOX`, `PCS-PIECES`, `BAG-BAGS`, `TON-TONNES`,
 *      `QTL-QUINTAL`) and Compound Units (e.g., `1 BOX = 12 NOS`, `1 TON = 1000 KGS`)
 *      with exact conversion math (`convertUnitQuantity`, `formatCompoundQuantity`).
 * 2. Full-Width Stock Item Master & Inline `Alt+C` / `Ctrl+Enter` Modal
 *    (`openStockItemMasterForm`, `openInlineAltCStockItemModal`):
 *    - 60-30-10 Matte Ivory form with Left-Overlay selection drawers (Rule 100) for
 *      `Under Stock Group`, `Stock Category`, and `Unit of Measure`, plus `attachUniversalAnkeKeyboard`.
 *    - Captures Name, Alias / Barcode / SKU, Group, Category, Simple/Compound Unit, HSN/SAC,
 *      Taxability (`Taxable` | `Exempt` | `Nil Rated` | `Non-GST / Gujarat VAT`), GST % + Cess,
 *      Standard Cost & Selling Rates, Minimum Reorder Level, `Maintain in Batches` (when
 *      `enableBatchExpiry` is active in F11), Opening Stock (with Godown allocation when
 *      `enableMultiGodown` is active), and `"STOCK_ITEM"` dynamic UDF fields (Rule 61).
 * 3. Virtual-Scrolled Stock Item Directory & Deletion Guard (`openStockItemDirectory`):
 *    - Virtualized directory (`createVirtualScrollTable`, <100ms for 5,000+ items) with
 *      Left-Overlay fuzzy filter drawer (Stock Group, Low Stock / Below Reorder Level, GST Rate),
 *      `Alt+C` create, `Ctrl+Enter` alter, strict voucher-reference deletion guard (Rule 11),
 *      `edit_log.anke` audit logging, and sub-second `Map` lookup sync in `AnkeAccountingEngine`.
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
  AnkeStockItemRecord as AnkeEngineStockItemRecord,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  roundToPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeSidebarSection,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  attachUniversalAnkeKeyboard,
  createVirtualScrollTable,
  escapeAnkeHtml,
  evaluateMathInput,
  fuzzyFilterRecords,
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
  loadCompanyFeatureConfig,
} from './company-features-f11';
import { formatInrAmount } from './chart-of-accounts';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
  loadCompanySecurityConfig,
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
  ALLOWED_SALES_GST_RATES,
  SalesGstRate,
  StockUnitUqc,
  normalizeStockUnit,
} from '../utils/sales-voucher';

// ============================================================================
// 1. Constants & Types (Rules 11, 29, 39, 40, 43, 51, 61, 92)
// ============================================================================

export const PRIMARY_STOCK_GROUP_ID = 'stk_grp_primary';
export const PRIMARY_STOCK_CATEGORY_ID = 'stk_cat_primary';
export const DEFAULT_MAIN_GODOWN_ID = 'gdn_main_location';

export type AnkeOfficialGstUqcCode =
  | 'NOS-NUMBERS'
  | 'KGS-KILOGRAMS'
  | 'LTR-LITRES'
  | 'MTR-METERS'
  | 'BOX-BOX'
  | 'PCS-PIECES'
  | 'BAG-BAGS'
  | 'TON-TONNES'
  | 'QTL-QUINTAL';

export interface AnkeOfficialUqcSpec {
  code: AnkeOfficialGstUqcCode;
  symbol: string;
  formalName: string;
  defaultDecimals: number;
}

export const OFFICIAL_GST_UQC_CATALOG: readonly AnkeOfficialUqcSpec[] = [
  { code: 'NOS-NUMBERS', symbol: 'NOS', formalName: 'Numbers', defaultDecimals: 0 },
  { code: 'KGS-KILOGRAMS', symbol: 'KGS', formalName: 'Kilograms', defaultDecimals: 3 },
  { code: 'LTR-LITRES', symbol: 'LTR', formalName: 'Litres', defaultDecimals: 3 },
  { code: 'MTR-METERS', symbol: 'MTR', formalName: 'Meters', defaultDecimals: 2 },
  { code: 'BOX-BOX', symbol: 'BOX', formalName: 'Box', defaultDecimals: 0 },
  { code: 'PCS-PIECES', symbol: 'PCS', formalName: 'Pieces', defaultDecimals: 0 },
  { code: 'BAG-BAGS', symbol: 'BAG', formalName: 'Bags', defaultDecimals: 0 },
  { code: 'TON-TONNES', symbol: 'TON', formalName: 'Tonnes', defaultDecimals: 3 },
  { code: 'QTL-QUINTAL', symbol: 'QTL', formalName: 'Quintal', defaultDecimals: 2 },
];

export type AnkeUnitKind = 'SIMPLE' | 'COMPOUND';

export interface AnkeUnitOfMeasure {
  id: string;
  kind: AnkeUnitKind;
  symbol: string;
  formalName: string;
  uqcCode: AnkeOfficialGstUqcCode;
  decimalPlaces: number;
  // Compound unit fields (e.g., 1 BOX = 12 NOS)
  firstUnitId?: string;
  firstUnitSymbol?: string;
  conversionFactor?: number;
  secondUnitId?: string;
  secondUnitSymbol?: string;
  isSystemDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeStockGroup {
  id: string;
  name: string;
  alias: string;
  parentGroupId: string | null;
  shouldQuantitiesBeAdded: boolean;
  isSystemDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeStockCategory {
  id: string;
  name: string;
  alias: string;
  parentCategoryId: string | null;
  isSystemDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeGodownBasicRecord {
  id: string;
  name: string;
  address?: string;
  isDefault?: boolean;
}

export interface AnkeGodownOpeningAllocation {
  godownId: string;
  godownName: string;
  qty: number;
  rate: number;
  value: number;
}

export type AnkeStockTaxability =
  | 'TAXABLE'
  | 'EXEMPT'
  | 'NIL_RATED'
  | 'NON_GST_VAT';

export const ANKE_STOCK_TAXABILITY_LABELS: Record<AnkeStockTaxability, string> = {
  TAXABLE: 'Taxable',
  EXEMPT: 'Exempt',
  NIL_RATED: 'Nil Rated',
  NON_GST_VAT: 'Non-GST / Gujarat VAT',
};

export interface AnkeStockItemMaster extends AnkeEngineStockItemRecord {
  id: string;
  name: string;
  alias: string;
  sku: string;
  stockGroupId: string;
  stockGroupName: string;
  stockCategoryId: string;
  stockCategoryName: string;
  unitId: string;
  unitSymbol: string;
  unit: StockUnitUqc;
  uqcCode: AnkeOfficialGstUqcCode;
  hsn: string;
  taxability: AnkeStockTaxability;
  enableGst: boolean;
  enableQuantity: boolean;
  gstRate: SalesGstRate;
  cessRate: number;
  vatRate: number;
  standardCostRate: number;
  standardSellingRate: number;
  purchaseRate: number;
  saleRate: number;
  reorderLevel: number;
  maintainBatches: boolean;
  openingQty: number;
  openingRate: number;
  openingValue: number;
  openingGodownAllocations: AnkeGodownOpeningAllocation[];
  udfValues: AnkeUdfValuesMap;
  approvalStatus: AnkeApprovalStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeStockItemDirectoryRow extends AnkeStockItemMaster {
  closingQty: number;
  closingValue: number;
  isLowStock: boolean;
  isOutOfStock: boolean;
  stockStatusLabel: 'Out of Stock' | 'Low Stock' | 'In Stock';
}

export interface AnkeStockItemDraft {
  id?: string;
  name: string;
  alias: string;
  sku: string;
  stockGroupId: string;
  stockCategoryId: string;
  unitId: string;
  hsn: string;
  taxability: AnkeStockTaxability;
  gstRate: SalesGstRate;
  cessRate: number;
  vatRate: number;
  standardCostRate: number;
  standardSellingRate: number;
  reorderLevel: number;
  maintainBatches: boolean;
  openingQty: number;
  openingRate: number;
  openingGodownAllocations: AnkeGodownOpeningAllocation[];
  udfValues: AnkeUdfValuesMap;
}

export interface AnkeStockItemFilterCriteria {
  query: string;
  stockGroupId: string;
  lowStockOnly: boolean;
  gstRate: 'ALL' | SalesGstRate;
}

export const DEFAULT_STOCK_ITEM_FILTER: AnkeStockItemFilterCriteria = {
  query: '',
  stockGroupId: 'ALL',
  lowStockOnly: false,
  gstRate: 'ALL',
};

export interface InventoryMasterVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
  userName?: string;
  f11Override?: Partial<AnkeF11FeatureConfig>;
}

export interface InventoryMastersBundle {
  stockGroups: AnkeStockGroup[];
  stockCategories: AnkeStockCategory[];
  units: AnkeUnitOfMeasure[];
  godowns: AnkeGodownBasicRecord[];
  stockItems: AnkeStockItemMaster[];
  groupById: Map<string, AnkeStockGroup>;
  categoryById: Map<string, AnkeStockCategory>;
  unitById: Map<string, AnkeUnitOfMeasure>;
  itemById: Map<string, AnkeStockItemMaster>;
  itemBySku: Map<string, AnkeStockItemMaster>;
}

export interface StockItemMutationResult {
  success: boolean;
  item?: AnkeStockItemMaster;
  error?: string;
  voucherRefCount?: number;
}

export interface StockGroupMutationResult {
  success: boolean;
  group?: AnkeStockGroup;
  error?: string;
}

export interface StockCategoryMutationResult {
  success: boolean;
  category?: AnkeStockCategory;
  error?: string;
}

export interface UnitMutationResult {
  success: boolean;
  unit?: AnkeUnitOfMeasure;
  error?: string;
}

export interface OpenStockItemMasterFormOptions extends InventoryMasterVaultOptions {
  companyId?: string;
  companyName?: string;
  itemId?: string;
  initialDraft?: Partial<AnkeStockItemDraft>;
  udfDefinitions?: readonly AnkeCustomUdfDefinition[];
  onSaved?: (item: AnkeStockItemMaster) => void;
  onClose?: () => void;
}

export interface AnkeStockItemMasterFormHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeStockItemDraft;
  save: () => Promise<StockItemMutationResult>;
  destroy: () => void;
}

export interface OpenInlineAltCStockItemModalOptions extends InventoryMasterVaultOptions {
  companyId?: string;
  itemId?: string;
  initialName?: string;
  initialDraft?: Partial<AnkeStockItemDraft>;
  onSaved?: (item: AnkeStockItemMaster) => void;
  onCancel?: () => void;
}

export interface OpenStockItemDirectoryOptions extends InventoryMasterVaultOptions {
  companyId?: string;
  companyName?: string;
  initialFilter?: Partial<AnkeStockItemFilterCriteria>;
  onSelectItem?: (item: AnkeStockItemDirectoryRow) => void;
  onClose?: () => void;
}

export interface AnkeStockItemDirectoryHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeStockItemDirectoryRow>;
  refresh: () => Promise<void>;
  getItems: () => readonly AnkeStockItemDirectoryRow[];
  getFilteredItems: () => readonly AnkeStockItemDirectoryRow[];
  setFilter: (patch: Partial<AnkeStockItemFilterCriteria>) => void;
  openFilterDrawer: () => void;
  closeFilterDrawer: () => void;
  destroy: () => void;
}

// ============================================================================
// 2. Pure Precision & Unit Conversion Engine (Rules 39, 43, 51)
// ============================================================================

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function roundToExactDecimals(value: number, decimals = 4): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const d = Math.max(0, Math.min(6, Math.floor(decimals)));
  const factor = Math.pow(10, d);
  const rounded = Math.round((num + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeGstRateValue(value: unknown): SalesGstRate {
  const num = Number(value);
  if ((ALLOWED_SALES_GST_RATES as readonly number[]).includes(num)) {
    return num as SalesGstRate;
  }
  return 18;
}

function mapSymbolToUqc(symbol: string): AnkeOfficialGstUqcCode {
  const upper = String(symbol || '').trim().toUpperCase();
  const direct = OFFICIAL_GST_UQC_CATALOG.find(
    (u) => u.code === upper || u.symbol === upper
  );
  if (direct) return direct.code;
  if (upper.startsWith('KG')) return 'KGS-KILOGRAMS';
  if (upper.startsWith('LT') || upper.startsWith('LIT')) return 'LTR-LITRES';
  if (upper.startsWith('MT') || upper.startsWith('MET')) return 'MTR-METERS';
  if (upper.startsWith('PC')) return 'PCS-PIECES';
  if (upper.startsWith('BOX')) return 'BOX-BOX';
  if (upper.startsWith('BAG')) return 'BAG-BAGS';
  if (upper.startsWith('TON') || upper.startsWith('MTS')) return 'TON-TONNES';
  if (upper.startsWith('QTL')) return 'QTL-QUINTAL';
  return 'NOS-NUMBERS';
}

function mapUqcToSalesUnit(symbolOrUqc: string): StockUnitUqc {
  const short = String(symbolOrUqc || '').split('-')[0].trim().toUpperCase();
  return normalizeStockUnit(short);
}

/**
 * Exact Unit Conversion Engine (Rules 39 & 43):
 * Converts a quantity between any two linked Simple or Compound units using
 * exact conversion factors (supports direct and multi-hop graphs, e.g.
 * `1 BOX = 12 NOS`, `1 TON = 1000 KGS`, `1 CARTON = 10 BOX = 120 NOS`).
 */
export function convertUnitQuantity(
  quantity: number,
  fromUnitIdOrSymbol: string,
  toUnitIdOrSymbol: string,
  units: readonly AnkeUnitOfMeasure[]
): {
  success: boolean;
  convertedQty: number;
  factor: number;
  error?: string;
} {
  const qty = Number(quantity);
  if (!Number.isFinite(qty)) {
    return { success: false, convertedQty: 0, factor: 0, error: 'Quantity must be a valid number.' };
  }

  const byId = new Map<string, AnkeUnitOfMeasure>();
  const bySymbol = new Map<string, AnkeUnitOfMeasure>();
  for (const u of units) {
    byId.set(u.id, u);
    bySymbol.set(normalizeNameKey(u.symbol), u);
  }

  const resolveUnit = (key: string): AnkeUnitOfMeasure | undefined =>
    byId.get(key) ?? bySymbol.get(normalizeNameKey(key));

  const fromUnit = resolveUnit(fromUnitIdOrSymbol);
  const toUnit = resolveUnit(toUnitIdOrSymbol);
  if (!fromUnit || !toUnit) {
    return {
      success: false,
      convertedQty: 0,
      factor: 0,
      error: 'Source or target unit of measure not found.',
    };
  }

  if (fromUnit.id === toUnit.id) {
    return {
      success: true,
      convertedQty: roundToExactDecimals(qty, Math.max(toUnit.decimalPlaces, 2)),
      factor: 1,
    };
  }

  // Build bidirectional weighted conversion graph from Compound units:
  // For compound C (`1 firstUnit = k * secondUnit`):
  //   C <-> secondUnit with factor k (and 1/k)
  //   C <-> firstUnit with factor 1 (representing 1 compound = 1 firstUnit)
  //   firstUnit <-> secondUnit with factor k (and 1/k)
  const adj = new Map<string, Array<{ to: string; mul: number }>>();
  const addEdge = (a: string, b: string, mul: number) => {
    if (!a || !b || !Number.isFinite(mul) || mul <= 0) return;
    const list = adj.get(a) ?? [];
    list.push({ to: b, mul });
    adj.set(a, list);
  };

  for (const u of units) {
    if (u.kind === 'COMPOUND' && u.conversionFactor && u.conversionFactor > 0) {
      const k = u.conversionFactor;
      if (u.secondUnitId) {
        addEdge(u.id, u.secondUnitId, k);
        addEdge(u.secondUnitId, u.id, 1 / k);
      }
      if (u.firstUnitId) {
        addEdge(u.id, u.firstUnitId, 1);
        addEdge(u.firstUnitId, u.id, 1);
      }
      if (u.firstUnitId && u.secondUnitId) {
        addEdge(u.firstUnitId, u.secondUnitId, k);
        addEdge(u.secondUnitId, u.firstUnitId, 1 / k);
      }
    }
  }

  // BFS to find exact conversion factor path
  const visited = new Set<string>([fromUnit.id]);
  const queue: Array<{ id: string; factor: number }> = [{ id: fromUnit.id, factor: 1 }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const edges = adj.get(current.id) ?? [];
    for (const edge of edges) {
      if (visited.has(edge.to)) continue;
      const nextFactor = current.factor * edge.mul;
      if (edge.to === toUnit.id) {
        const decimals = Math.max(toUnit.decimalPlaces, 4);
        return {
          success: true,
          convertedQty: roundToExactDecimals(qty * nextFactor, decimals),
          factor: roundToExactDecimals(nextFactor, 6),
        };
      }
      visited.add(edge.to);
      queue.push({ id: edge.to, factor: nextFactor });
    }
  }

  return {
    success: false,
    convertedQty: 0,
    factor: 0,
    error: `No conversion link exists between "${fromUnit.symbol}" and "${toUnit.symbol}".`,
  };
}

/**
 * Formats a compound quantity into human-readable major + minor units
 * (e.g., `2.5` of `BOX of 12 NOS` -> `2 BOX 6 NOS`).
 */
export function formatCompoundQuantity(
  quantity: number,
  unit: AnkeUnitOfMeasure
): string {
  const qty = Number(quantity) || 0;
  if (
    unit.kind !== 'COMPOUND' ||
    !unit.conversionFactor ||
    unit.conversionFactor <= 0 ||
    !unit.firstUnitSymbol ||
    !unit.secondUnitSymbol
  ) {
    return `${roundToExactDecimals(qty, Math.max(unit.decimalPlaces, 2))} ${unit.symbol}`;
  }
  const sign = qty < 0 ? '-' : '';
  const absQty = Math.abs(qty);
  const wholeMajor = Math.floor(absQty + 1e-9);
  const remainderMinor = roundToExactDecimals(
    (absQty - wholeMajor) * unit.conversionFactor,
    Math.max(unit.decimalPlaces, 2)
  );
  if (remainderMinor === 0) {
    return `${sign}${wholeMajor} ${unit.firstUnitSymbol}`;
  }
  return `${sign}${wholeMajor} ${unit.firstUnitSymbol} ${remainderMinor} ${unit.secondUnitSymbol}`;
}

// ============================================================================
// 3. Vault Seeding & Masters Persistence (`masters.anke` & `inventory.anke`)
// ============================================================================

function buildDefaultStockGroups(nowIso: string): AnkeStockGroup[] {
  return [
    {
      id: PRIMARY_STOCK_GROUP_ID,
      name: 'Primary',
      alias: 'Root Stock Group',
      parentGroupId: null,
      shouldQuantitiesBeAdded: true,
      isSystemDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

function buildDefaultStockCategories(nowIso: string): AnkeStockCategory[] {
  return [
    {
      id: PRIMARY_STOCK_CATEGORY_ID,
      name: 'Primary',
      alias: 'General Category',
      parentCategoryId: null,
      isSystemDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

function buildDefaultUnits(nowIso: string): AnkeUnitOfMeasure[] {
  return OFFICIAL_GST_UQC_CATALOG.map((spec) => ({
    id: `uom_${spec.symbol.toLowerCase()}`,
    kind: 'SIMPLE',
    symbol: spec.symbol,
    formalName: spec.formalName,
    uqcCode: spec.code,
    decimalPlaces: spec.defaultDecimals,
    isSystemDefault: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

async function loadMastersRaw(
  companyId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<AnkeMastersFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const loaded = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (loaded) return loaded;
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    groups: [],
    ledgers: [],
    costCenters: [],
    taxSlabs: [],
    priceLists: [],
    stockGroups: [],
    stockCategories: [],
    unitsOfMeasure: [],
    updatedAt: new Date().toISOString(),
  };
}

async function loadInventoryRaw(
  companyId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<AnkeInventoryFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const loaded = await vault.loadVaultPartition<AnkeInventoryFile>(safeId, 'inventory', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (loaded) return loaded;
  return {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    stockItems: [],
    godowns: [{ id: DEFAULT_MAIN_GODOWN_ID, name: 'Main Location', isDefault: true }],
    batches: [],
    boms: [],
    units: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeStockGroup(raw: unknown): AnkeStockGroup | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const name = String(rec.name ?? '').trim();
  if (!name) return null;
  const nowIso = new Date().toISOString();
  return {
    id: String(rec.id || generateId('stk_grp')).trim(),
    name,
    alias: String(rec.alias ?? '').trim(),
    parentGroupId:
      rec.parentGroupId === null || rec.parentGroupId === undefined || rec.parentGroupId === ''
        ? null
        : String(rec.parentGroupId).trim(),
    shouldQuantitiesBeAdded:
      rec.shouldQuantitiesBeAdded === undefined ? true : Boolean(rec.shouldQuantitiesBeAdded),
    isSystemDefault: Boolean(rec.isSystemDefault),
    createdAt: String(rec.createdAt || nowIso),
    updatedAt: String(rec.updatedAt || nowIso),
  };
}

function normalizeStockCategory(raw: unknown): AnkeStockCategory | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const name = String(rec.name ?? '').trim();
  if (!name) return null;
  const nowIso = new Date().toISOString();
  return {
    id: String(rec.id || generateId('stk_cat')).trim(),
    name,
    alias: String(rec.alias ?? '').trim(),
    parentCategoryId:
      rec.parentCategoryId === null ||
      rec.parentCategoryId === undefined ||
      rec.parentCategoryId === ''
        ? null
        : String(rec.parentCategoryId).trim(),
    isSystemDefault: Boolean(rec.isSystemDefault),
    createdAt: String(rec.createdAt || nowIso),
    updatedAt: String(rec.updatedAt || nowIso),
  };
}

function normalizeUnitOfMeasure(raw: unknown): AnkeUnitOfMeasure | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const symbol = String(rec.symbol ?? '').trim();
  if (!symbol) return null;
  const nowIso = new Date().toISOString();
  const kind: AnkeUnitKind =
    String(rec.kind || '').toUpperCase() === 'COMPOUND' ? 'COMPOUND' : 'SIMPLE';
  const uqcCode = mapSymbolToUqc(String(rec.uqcCode || symbol));
  const decimalPlaces = Math.max(0, Math.min(4, Math.floor(Number(rec.decimalPlaces ?? 0) || 0)));

  return {
    id: String(rec.id || generateId('uom')).trim(),
    kind,
    symbol,
    formalName: String(rec.formalName ?? symbol).trim() || symbol,
    uqcCode,
    decimalPlaces,
    firstUnitId: rec.firstUnitId ? String(rec.firstUnitId).trim() : undefined,
    firstUnitSymbol: rec.firstUnitSymbol ? String(rec.firstUnitSymbol).trim() : undefined,
    conversionFactor:
      kind === 'COMPOUND' ? Math.max(0.0001, Number(rec.conversionFactor ?? 1) || 1) : undefined,
    secondUnitId: rec.secondUnitId ? String(rec.secondUnitId).trim() : undefined,
    secondUnitSymbol: rec.secondUnitSymbol ? String(rec.secondUnitSymbol).trim() : undefined,
    isSystemDefault: Boolean(rec.isSystemDefault),
    createdAt: String(rec.createdAt || nowIso),
    updatedAt: String(rec.updatedAt || nowIso),
  };
}

function normalizeStockItemMaster(
  raw: unknown,
  groups: readonly AnkeStockGroup[],
  categories: readonly AnkeStockCategory[],
  units: readonly AnkeUnitOfMeasure[]
): AnkeStockItemMaster | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const name = String(rec.name ?? '').trim();
  if (!name) return null;
  const nowIso = new Date().toISOString();

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const unitMap = new Map(units.map((u) => [u.id, u]));
  const unitBySym = new Map(units.map((u) => [normalizeNameKey(u.symbol), u]));

  const resolvedGroup =
    groupMap.get(String(rec.stockGroupId || '')) ??
    groups.find((g) => g.id === PRIMARY_STOCK_GROUP_ID) ??
    groups[0];
  const resolvedCat =
    catMap.get(String(rec.stockCategoryId || '')) ??
    categories.find((c) => c.id === PRIMARY_STOCK_CATEGORY_ID) ??
    categories[0];
  const resolvedUnit =
    unitMap.get(String(rec.unitId || '')) ??
    unitBySym.get(normalizeNameKey(rec.unitSymbol ?? rec.unit ?? 'NOS')) ??
    units[0];

  const taxabilityRaw = String(rec.taxability ?? '')
    .trim()
    .toUpperCase();
  const taxability: AnkeStockTaxability =
    taxabilityRaw === 'EXEMPT' ||
    taxabilityRaw === 'NIL_RATED' ||
    taxabilityRaw === 'NON_GST_VAT'
      ? taxabilityRaw
      : rec.enableGst === false
        ? 'EXEMPT'
        : 'TAXABLE';

  const gstRate: SalesGstRate =
    taxability === 'TAXABLE' ? normalizeGstRateValue(rec.gstRate ?? 18) : 0;
  const cessRate = taxability === 'TAXABLE' ? roundToPaise(Math.max(0, Number(rec.cessRate ?? 0) || 0)) : 0;
  const vatRate = taxability === 'NON_GST_VAT' ? roundToPaise(Math.max(0, Number(rec.vatRate ?? 0) || 0)) : 0;

  const standardCostRate = roundToPaise(
    Math.max(0, Number(rec.standardCostRate ?? rec.purchaseRate ?? 0) || 0)
  );
  const standardSellingRate = roundToPaise(
    Math.max(0, Number(rec.standardSellingRate ?? rec.saleRate ?? rec.rate ?? 0) || 0)
  );

  const rawAlloc = Array.isArray(rec.openingGodownAllocations)
    ? (rec.openingGodownAllocations as Array<Record<string, unknown>>)
    : [];
  const openingGodownAllocations: AnkeGodownOpeningAllocation[] = rawAlloc
    .filter((a) => a && typeof a === 'object' && String(a.godownName ?? '').trim())
    .map((a) => {
      const q = roundToExactDecimals(Math.max(0, Number(a.qty ?? 0) || 0), 4);
      const r = roundToPaise(Math.max(0, Number(a.rate ?? 0) || 0));
      return {
        godownId: String(a.godownId || DEFAULT_MAIN_GODOWN_ID).trim(),
        godownName: String(a.godownName).trim(),
        qty: q,
        rate: r,
        value: roundToPaise(q * r),
      };
    });

  const openingQty =
    openingGodownAllocations.length > 0
      ? roundToExactDecimals(
          openingGodownAllocations.reduce((sum, a) => sum + a.qty, 0),
          4
        )
      : roundToExactDecimals(Math.max(0, Number(rec.openingQty ?? rec.qty ?? 0) || 0), 4);
  const openingValue =
    openingGodownAllocations.length > 0
      ? roundToPaise(openingGodownAllocations.reduce((sum, a) => sum + a.value, 0))
      : roundToPaise(
          openingQty *
            roundToPaise(Math.max(0, Number(rec.openingRate ?? standardCostRate) || 0))
        );
  const openingRate =
    openingQty > 0
      ? roundToPaise(openingValue / openingQty)
      : roundToPaise(Math.max(0, Number(rec.openingRate ?? standardCostRate) || 0));

  const approvalRaw = String(rec.approvalStatus ?? 'APPROVED').toUpperCase();
  const approvalStatus: AnkeApprovalStatus =
    approvalRaw === 'PENDING_APPROVAL' || approvalRaw === 'REJECTED' ? approvalRaw : 'APPROVED';

  const unitSymbol = resolvedUnit?.symbol ?? String(rec.unitSymbol ?? rec.unit ?? 'NOS');
  const uqcCode = resolvedUnit?.uqcCode ?? mapSymbolToUqc(unitSymbol);

  return {
    id: String(rec.id || generateId('stk')).trim(),
    name,
    alias: String(rec.alias ?? '').trim(),
    sku: String(rec.sku ?? '').trim(),
    stockGroupId: resolvedGroup?.id ?? PRIMARY_STOCK_GROUP_ID,
    stockGroupName: resolvedGroup?.name ?? 'Primary',
    stockCategoryId: resolvedCat?.id ?? PRIMARY_STOCK_CATEGORY_ID,
    stockCategoryName: resolvedCat?.name ?? 'Primary',
    unitId: resolvedUnit?.id ?? 'uom_nos',
    unitSymbol,
    unit: mapUqcToSalesUnit(resolvedUnit?.firstUnitSymbol || unitSymbol),
    uqcCode,
    hsn: String(rec.hsn ?? rec.hsnCode ?? '').trim().toUpperCase(),
    taxability,
    enableGst: taxability === 'TAXABLE',
    enableQuantity: true,
    gstRate,
    cessRate,
    vatRate,
    standardCostRate,
    standardSellingRate,
    purchaseRate: standardCostRate,
    saleRate: standardSellingRate,
    reorderLevel: roundToExactDecimals(Math.max(0, Number(rec.reorderLevel ?? 0) || 0), 4),
    maintainBatches: Boolean(rec.maintainBatches),
    openingQty,
    openingRate,
    openingValue,
    openingGodownAllocations,
    udfValues:
      rec.udfValues && typeof rec.udfValues === 'object'
        ? { ...(rec.udfValues as AnkeUdfValuesMap) }
        : {},
    approvalStatus,
    createdAt: String(rec.createdAt || nowIso),
    updatedAt: String(rec.updatedAt || nowIso),
  };
}

/**
 * Seeds default `Primary` Stock Group, `Primary` Stock Category, and the 9 official
 * GST UQC Simple Units inside `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` if not
 * yet initialized, and returns the complete normalized inventory masters bundle.
 */
export async function initializeDefaultInventoryMasters(
  companyId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<InventoryMastersBundle> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const nowIso = new Date().toISOString();

  const masters = await loadMastersRaw(safeId, options);
  const existingGroups = (Array.isArray(masters.stockGroups) ? masters.stockGroups : [])
    .map((g) => normalizeStockGroup(g))
    .filter((g): g is AnkeStockGroup => g !== null);
  const existingCats = (Array.isArray(masters.stockCategories) ? masters.stockCategories : [])
    .map((c) => normalizeStockCategory(c))
    .filter((c): c is AnkeStockCategory => c !== null);
  const existingUnits = (Array.isArray(masters.unitsOfMeasure) ? masters.unitsOfMeasure : [])
    .map((u) => normalizeUnitOfMeasure(u))
    .filter((u): u is AnkeUnitOfMeasure => u !== null);

  let mutatedMasters = false;
  const stockGroups = [...existingGroups];
  if (!stockGroups.some((g) => g.id === PRIMARY_STOCK_GROUP_ID)) {
    stockGroups.unshift(...buildDefaultStockGroups(nowIso));
    mutatedMasters = true;
  }

  const stockCategories = [...existingCats];
  if (!stockCategories.some((c) => c.id === PRIMARY_STOCK_CATEGORY_ID)) {
    stockCategories.unshift(...buildDefaultStockCategories(nowIso));
    mutatedMasters = true;
  }

  const units = [...existingUnits];
  const existingUnitIds = new Set(units.map((u) => u.id));
  for (const defUnit of buildDefaultUnits(nowIso)) {
    if (!existingUnitIds.has(defUnit.id)) {
      units.push(defUnit);
      mutatedMasters = true;
    }
  }

  if (mutatedMasters) {
    await vault.saveVaultPartition(
      safeId,
      'masters',
      {
        ...masters,
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: safeId,
        stockGroups: stockGroups as unknown as Record<string, unknown>[],
        stockCategories: stockCategories as unknown as Record<string, unknown>[],
        unitsOfMeasure: units as unknown as Record<string, unknown>[],
        updatedAt: nowIso,
      },
      {
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );
  }

  const invFile = await loadInventoryRaw(safeId, options);
  const rawGodowns = Array.isArray(invFile.godowns) ? invFile.godowns : [];
  const godowns: AnkeGodownBasicRecord[] =
    rawGodowns.length > 0
      ? rawGodowns
          .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
          .map((g) => ({
            id: String(g.id || DEFAULT_MAIN_GODOWN_ID).trim(),
            name: String(g.name || 'Main Location').trim(),
            address: typeof g.address === 'string' ? g.address : undefined,
            isDefault: Boolean(g.isDefault),
          }))
      : [{ id: DEFAULT_MAIN_GODOWN_ID, name: 'Main Location', isDefault: true }];

  const stockItems = (Array.isArray(invFile.stockItems) ? invFile.stockItems : [])
    .map((item) => normalizeStockItemMaster(item, stockGroups, stockCategories, units))
    .filter((item): item is AnkeStockItemMaster => item !== null);

  // Rule 92: Sub-second Map lookup sync in AnkeAccountingEngine
  engine.syncStockItemsIndex(stockItems, safeId);

  return {
    stockGroups,
    stockCategories,
    units,
    godowns,
    stockItems,
    groupById: new Map(stockGroups.map((g) => [g.id, g])),
    categoryById: new Map(stockCategories.map((c) => [c.id, c])),
    unitById: new Map(units.map((u) => [u.id, u])),
    itemById: new Map(stockItems.map((i) => [i.id, i])),
    itemBySku: new Map(
      stockItems
        .filter((i) => i.sku.trim().length > 0)
        .map((i) => [normalizeNameKey(i.sku), i])
    ),
  };
}

// ============================================================================
// 4. Stock Group, Category & Unit CRUD (Persisted in `masters.anke` — Rules 11, 67)
// ============================================================================

export async function saveStockGroup(
  companyId: string,
  input: {
    id?: string;
    name: string;
    alias?: string;
    parentGroupId?: string | null;
    shouldQuantitiesBeAdded?: boolean;
  },
  options: InventoryMasterVaultOptions = {}
): Promise<StockGroupMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    const err = 'Stock Group name is required.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const existing = input.id ? bundle.groupById.get(input.id) : undefined;
  const dup = bundle.stockGroups.find(
    (g) => normalizeNameKey(g.name) === normalizeNameKey(cleanName) && g.id !== input.id
  );
  if (dup) {
    const err = `Stock Group "${cleanName}" already exists.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const parentId =
    existing?.id === PRIMARY_STOCK_GROUP_ID
      ? null
      : input.parentGroupId && bundle.groupById.has(input.parentGroupId)
        ? input.parentGroupId
        : PRIMARY_STOCK_GROUP_ID;

  // Prevent circular hierarchy
  if (existing && parentId) {
    let cursor: string | null = parentId;
    while (cursor) {
      if (cursor === existing.id) {
        const err = 'Circular Stock Group hierarchy is not allowed.';
        showToast(err, 'warning', 2000);
        return { success: false, error: err };
      }
      cursor = bundle.groupById.get(cursor)?.parentGroupId ?? null;
    }
  }

  const nowIso = new Date().toISOString();
  const group: AnkeStockGroup = {
    id: existing?.id ?? generateId('stk_grp'),
    name: cleanName,
    alias: String(input.alias ?? existing?.alias ?? '').trim(),
    parentGroupId: parentId,
    shouldQuantitiesBeAdded:
      input.shouldQuantitiesBeAdded ?? existing?.shouldQuantitiesBeAdded ?? true,
    isSystemDefault: existing?.isSystemDefault ?? false,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextGroups = existing
    ? bundle.stockGroups.map((g) => (g.id === group.id ? group : g))
    : [...bundle.stockGroups, group];

  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      stockGroups: nextGroups as unknown as Record<string, unknown>[],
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
      entityType: 'STOCK_GROUP',
      entityId: group.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: group as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Stock Group "${group.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, group };
}

export async function deleteStockGroup(
  companyId: string,
  groupId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<StockGroupMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const target = bundle.groupById.get(groupId);
  if (!target) return { success: false, error: 'Stock Group not found.' };
  if (target.isSystemDefault || target.id === PRIMARY_STOCK_GROUP_ID) {
    const err = 'System default "Primary" Stock Group cannot be deleted.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }
  if (bundle.stockGroups.some((g) => g.parentGroupId === target.id)) {
    const err = `Cannot delete "${target.name}": child Stock Groups exist underneath it.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }
  if (bundle.stockItems.some((item) => item.stockGroupId === target.id)) {
    const err = `Cannot delete "${target.name}": one or more Stock Items are assigned to it.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const nowIso = new Date().toISOString();
  const nextGroups = bundle.stockGroups.filter((g) => g.id !== target.id);
  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      stockGroups: nextGroups as unknown as Record<string, unknown>[],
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
      entityType: 'STOCK_GROUP',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: target as unknown as Record<string, unknown>,
      afterSnapshot: null,
      summary: `Deleted Stock Group "${target.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, group: target };
}

export async function saveStockCategory(
  companyId: string,
  input: {
    id?: string;
    name: string;
    alias?: string;
    parentCategoryId?: string | null;
  },
  options: InventoryMasterVaultOptions = {}
): Promise<StockCategoryMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    const err = 'Stock Category name is required.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const existing = input.id ? bundle.categoryById.get(input.id) : undefined;
  const dup = bundle.stockCategories.find(
    (c) => normalizeNameKey(c.name) === normalizeNameKey(cleanName) && c.id !== input.id
  );
  if (dup) {
    const err = `Stock Category "${cleanName}" already exists.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const nowIso = new Date().toISOString();
  const category: AnkeStockCategory = {
    id: existing?.id ?? generateId('stk_cat'),
    name: cleanName,
    alias: String(input.alias ?? existing?.alias ?? '').trim(),
    parentCategoryId:
      existing?.id === PRIMARY_STOCK_CATEGORY_ID
        ? null
        : input.parentCategoryId && bundle.categoryById.has(input.parentCategoryId)
          ? input.parentCategoryId
          : PRIMARY_STOCK_CATEGORY_ID,
    isSystemDefault: existing?.isSystemDefault ?? false,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextCats = existing
    ? bundle.stockCategories.map((c) => (c.id === category.id ? category : c))
    : [...bundle.stockCategories, category];

  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      stockCategories: nextCats as unknown as Record<string, unknown>[],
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
      entityType: 'STOCK_CATEGORY',
      entityId: category.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: category as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Stock Category "${category.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, category };
}

export async function saveUnitOfMeasure(
  companyId: string,
  input:
    | {
        id?: string;
        kind: 'SIMPLE';
        symbol: string;
        formalName: string;
        uqcCode: AnkeOfficialGstUqcCode;
        decimalPlaces?: number;
      }
    | {
        id?: string;
        kind: 'COMPOUND';
        firstUnitId: string;
        conversionFactor: number;
        secondUnitId: string;
        symbol?: string;
        formalName?: string;
        decimalPlaces?: number;
      },
  options: InventoryMasterVaultOptions = {}
): Promise<UnitMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const existing = input.id ? bundle.unitById.get(input.id) : undefined;
  const nowIso = new Date().toISOString();

  let unit: AnkeUnitOfMeasure;
  if (input.kind === 'SIMPLE') {
    const symbol = String(input.symbol || '').trim().toUpperCase();
    if (!symbol) {
      const err = 'Unit symbol is required.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    const dup = bundle.units.find(
      (u) => normalizeNameKey(u.symbol) === normalizeNameKey(symbol) && u.id !== input.id
    );
    if (dup) {
      const err = `Unit "${symbol}" already exists.`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    unit = {
      id: existing?.id ?? generateId('uom'),
      kind: 'SIMPLE',
      symbol,
      formalName: String(input.formalName || symbol).trim(),
      uqcCode: mapSymbolToUqc(input.uqcCode || symbol),
      decimalPlaces: Math.max(0, Math.min(4, Math.floor(Number(input.decimalPlaces ?? 0) || 0))),
      isSystemDefault: existing?.isSystemDefault ?? false,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  } else {
    const first = bundle.unitById.get(input.firstUnitId);
    const second = bundle.unitById.get(input.secondUnitId);
    const factor = Number(input.conversionFactor);
    if (!first || !second) {
      const err = 'Both First Unit and Second Unit are required for a Compound Unit.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    if (first.id === second.id) {
      const err = 'Compound Unit First Unit and Second Unit must be different.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    if (!Number.isFinite(factor) || factor <= 0) {
      const err = 'Conversion factor must be a positive number (e.g. 12 or 1000).';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    const exactFactor = roundToExactDecimals(factor, 4);
    const symbol =
      String(input.symbol || '').trim() ||
      `${first.symbol} of ${exactFactor} ${second.symbol}`;
    const dup = bundle.units.find(
      (u) => normalizeNameKey(u.symbol) === normalizeNameKey(symbol) && u.id !== input.id
    );
    if (dup) {
      const err = `Compound Unit "${symbol}" already exists.`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    unit = {
      id: existing?.id ?? generateId('uom_cmp'),
      kind: 'COMPOUND',
      symbol,
      formalName:
        String(input.formalName || '').trim() ||
        `1 ${first.symbol} = ${exactFactor} ${second.symbol}`,
      uqcCode: first.uqcCode,
      decimalPlaces: Math.max(
        0,
        Math.min(4, Math.floor(Number(input.decimalPlaces ?? second.decimalPlaces) || 0))
      ),
      firstUnitId: first.id,
      firstUnitSymbol: first.symbol,
      conversionFactor: exactFactor,
      secondUnitId: second.id,
      secondUnitSymbol: second.symbol,
      isSystemDefault: false,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  }

  const nextUnits = existing
    ? bundle.units.map((u) => (u.id === unit.id ? unit : u))
    : [...bundle.units, unit];

  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      unitsOfMeasure: nextUnits as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  // Mirror units into inventory.anke as well for complete vault parity
  const inv = await loadInventoryRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...inv,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      units: nextUnits as unknown as Record<string, unknown>[],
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
      entityType: 'UNIT_OF_MEASURE',
      entityId: unit.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: unit as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Unit "${unit.symbol}" (${unit.uqcCode})`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, unit };
}

export async function deleteUnitOfMeasure(
  companyId: string,
  unitId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<UnitMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) return { success: false, error: perm.reason };

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const target = bundle.unitById.get(unitId);
  if (!target) return { success: false, error: 'Unit of Measure not found.' };
  if (target.isSystemDefault) {
    const err = `Official GST UQC Unit "${target.symbol}" cannot be deleted.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }
  if (bundle.units.some((u) => u.firstUnitId === target.id || u.secondUnitId === target.id)) {
    const err = `Cannot delete "${target.symbol}": referenced by a Compound Unit.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }
  if (bundle.stockItems.some((item) => item.unitId === target.id)) {
    const err = `Cannot delete "${target.symbol}": assigned to one or more Stock Items (Rule 11).`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const nowIso = new Date().toISOString();
  const nextUnits = bundle.units.filter((u) => u.id !== target.id);
  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      unitsOfMeasure: nextUnits as unknown as Record<string, unknown>[],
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
      entityType: 'UNIT_OF_MEASURE',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: target as unknown as Record<string, unknown>,
      afterSnapshot: null,
      summary: `Deleted Unit "${target.symbol}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { success: true, unit: target };
}

// ============================================================================
// 5. Stock Item Master CRUD, Live Closing Stock & Rule 11 Deletion Guard
// ============================================================================

export function createEmptyStockItemDraft(
  overrides: Partial<AnkeStockItemDraft> = {}
): AnkeStockItemDraft {
  return {
    name: '',
    alias: '',
    sku: '',
    stockGroupId: PRIMARY_STOCK_GROUP_ID,
    stockCategoryId: PRIMARY_STOCK_CATEGORY_ID,
    unitId: 'uom_nos',
    hsn: '',
    taxability: 'TAXABLE',
    gstRate: 18,
    cessRate: 0,
    vatRate: 0,
    standardCostRate: 0,
    standardSellingRate: 0,
    reorderLevel: 0,
    maintainBatches: false,
    openingQty: 0,
    openingRate: 0,
    openingGodownAllocations: [],
    udfValues: {},
    ...overrides,
  };
}

function voucherReferencesStockItem(
  voucher: AnkeVoucherRecord,
  itemId: string,
  itemNameKey: string
): boolean {
  const rec = voucher as Record<string, unknown>;
  const lines = Array.isArray(rec.lines)
    ? (rec.lines as Array<Record<string, unknown>>)
    : Array.isArray(rec.items)
      ? (rec.items as Array<Record<string, unknown>>)
      : [];

  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    const lid = String(line.itemId ?? line.stockItemId ?? '').trim();
    if (lid && lid === itemId) return true;
    const lname = normalizeNameKey(line.itemName ?? line.name ?? '');
    if (lname && lname === itemNameKey) return true;
  }
  return false;
}

/**
 * Counts how many vouchers across all Financial Year partitions reference a Stock Item
 * so deletion is strictly blocked per Rule 11 if any voucher uses it.
 */
export async function countStockItemVoucherReferences(
  companyId: string,
  item: Pick<AnkeStockItemMaster, 'id' | 'name'>,
  options: InventoryMasterVaultOptions = {}
): Promise<number> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const nameKey = normalizeNameKey(item.name);

  const matchedIds = new Set<string>();
  let anonymousCount = 0;

  const inspect = (vouchers: readonly AnkeVoucherRecord[]) => {
    for (const v of vouchers) {
      if (!v || typeof v !== 'object') continue;
      if (!voucherReferencesStockItem(v, item.id, nameKey)) continue;
      const vid = String(v.id || '').trim();
      if (vid) matchedIds.add(vid);
      else anonymousCount += 1;
    }
  };

  inspect(engine.listIndexedVouchers());

  const fyList = await vault.listCompanyFyPartitions(safeId);
  for (const fy of fyList) {
    const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (vFile && Array.isArray(vFile.vouchers)) {
      inspect(vFile.vouchers as AnkeVoucherRecord[]);
    }
  }

  return matchedIds.size + anonymousCount;
}

/**
 * Saves or alters a Stock Item Master in encrypted `inventory.anke`, enforces
 * duplicate Name & SKU checks, validates `"STOCK_ITEM"` UDFs, applies Maker-Checker,
 * logs immutable revision to `edit_log.anke`, and syncs `AnkeAccountingEngine` O(1) Maps.
 */
export async function saveStockItemMaster(
  companyId: string,
  draft: AnkeStockItemDraft,
  options: InventoryMasterVaultOptions & {
    udfDefinitions?: readonly AnkeCustomUdfDefinition[];
  } = {}
): Promise<StockItemMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = String(options.userName || role).trim() || role;

  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const cleanName = String(draft.name || '').trim();
  if (!cleanName) {
    const err = 'Stock Item Name is required.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const existing = draft.id ? bundle.itemById.get(draft.id) : undefined;

  const dupName = bundle.stockItems.find(
    (s) => normalizeNameKey(s.name) === normalizeNameKey(cleanName) && s.id !== draft.id
  );
  if (dupName) {
    const err = `Stock Item "${cleanName}" already exists.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const cleanSku = String(draft.sku || '').trim();
  if (cleanSku) {
    const dupSku = bundle.stockItems.find(
      (s) => s.sku && normalizeNameKey(s.sku) === normalizeNameKey(cleanSku) && s.id !== draft.id
    );
    if (dupSku) {
      const err = `Barcode / SKU "${cleanSku}" is already assigned to "${dupSku.name}".`;
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
  }

  // Validate required STOCK_ITEM UDFs (Rule 61)
  const udfDefs =
    options.udfDefinitions ??
    (await loadCompanyUdfDefinitions(safeId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }));
  const itemUdfDefs = udfDefs.filter((d) => d.active && d.targetEntity === 'STOCK_ITEM');
  if (itemUdfDefs.length > 0) {
    const udfCheck = validateUdfFieldValues(itemUdfDefs, draft.udfValues || {});
    if (!udfCheck.valid) {
      const firstErr = Object.values(udfCheck.errors)[0] || 'Required custom field missing.';
      showToast(firstErr, 'warning', 2000);
      return { success: false, error: firstErr };
    }
  }

  const loadedF11 = await loadCompanyFeatureConfig(safeId, {
    vault,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  const f11: AnkeF11FeatureConfig = { ...loadedF11, ...(options.f11Override ?? {}) };
  const approvalStatus = resolveApprovalStatusForMutation(safeId, role, {
    enableMakerCheckerOverride: Boolean(f11.enableMakerChecker),
  });

  const nowIso = new Date().toISOString();
  const normalizedItem = normalizeStockItemMaster(
    {
      ...existing,
      ...draft,
      id: existing?.id ?? generateId('stk'),
      name: cleanName,
      sku: cleanSku,
      maintainBatches: f11.enableBatchExpiry ? Boolean(draft.maintainBatches) : false,
      openingGodownAllocations: f11.enableMultiGodown
        ? draft.openingGodownAllocations || []
        : [],
      approvalStatus,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    },
    bundle.stockGroups,
    bundle.stockCategories,
    bundle.units
  );

  if (!normalizedItem) {
    return { success: false, error: 'Failed to normalize Stock Item record.' };
  }

  const nextItems = existing
    ? bundle.stockItems.map((s) => (s.id === normalizedItem.id ? normalizedItem : s))
    : [...bundle.stockItems, normalizedItem];

  const invFile = await loadInventoryRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...invFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      stockItems: nextItems as unknown as Record<string, unknown>[],
      units: bundle.units as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  // Rule 92: Sub-second O(1) Map sync in AnkeAccountingEngine
  engine.syncStockItemsIndex(nextItems, safeId);

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: 'STOCK_ITEM',
      entityId: normalizedItem.id,
      action: existing ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing ? (existing as unknown as Record<string, unknown>) : null,
      afterSnapshot: normalizedItem as unknown as Record<string, unknown>,
      summary: `${existing ? 'Altered' : 'Created'} Stock Item "${normalizedItem.name}" (${normalizedItem.unitSymbol})`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    `Stock Item "${normalizedItem.name}" ${existing ? 'updated' : 'created'}.`,
    'success',
    2000
  );

  return { success: true, item: normalizedItem };
}

/**
 * Deletes a Stock Item Master only if zero vouchers reference it across all FY
 * partitions (Rule 11), updates encrypted `inventory.anke`, syncs O(1) Maps, and
 * records a tamper-proof `DELETE` snapshot in `edit_log.anke`.
 */
export async function deleteStockItemMaster(
  companyId: string,
  itemId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<StockItemMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const userName = String(options.userName || role).trim() || role;

  const secCfg = await loadCompanySecurityConfig(safeId, options);
  const perm = checkRolePermission(safeId, 'canAlterMasters', { role, securityConfig: secCfg });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const bundle = await initializeDefaultInventoryMasters(safeId, options);
  const target = bundle.itemById.get(itemId);
  if (!target) {
    const err = 'Stock Item not found.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const refCount = await countStockItemVoucherReferences(safeId, target, options);
  if (refCount > 0) {
    const err = `Cannot delete "${target.name}": referenced by ${refCount} voucher${refCount === 1 ? '' : 's'} (Rule 11).`;
    showToast(err, 'warning', 2000);
    return { success: false, item: target, error: err, voucherRefCount: refCount };
  }

  const nowIso = new Date().toISOString();
  const nextItems = bundle.stockItems.filter((s) => s.id !== target.id);
  const invFile = await loadInventoryRaw(safeId, options);

  await vault.saveVaultPartition(
    safeId,
    'inventory',
    {
      ...invFile,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      stockItems: nextItems as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  engine.syncStockItemsIndex(nextItems, safeId);

  await appendTamperProofEditLog(
    safeId,
    {
      userName,
      role,
      entityType: 'STOCK_ITEM',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: target as unknown as Record<string, unknown>,
      afterSnapshot: null,
      summary: `Deleted Stock Item "${target.name}"`,
      timestamp: nowIso,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Stock Item "${target.name}" deleted.`, 'success', 2000);
  return { success: true, item: target, voucherRefCount: 0 };
}

/**
 * Loads all Stock Items with live closing quantities computed from opening stock
 * plus active vouchers across all FY partitions (Rule 17), returning directory rows
 * tagged for Low Stock / Out of Stock alerts (Rule 29 / Rule 45).
 */
export async function loadStockItemDirectoryRows(
  companyId: string,
  options: InventoryMasterVaultOptions = {}
): Promise<{
  bundle: InventoryMastersBundle;
  rows: AnkeStockItemDirectoryRow[];
}> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const bundle = await initializeDefaultInventoryMasters(safeId, options);

  const qtyByItemId = new Map<string, number>();
  const idByNameKey = new Map<string, string>();
  for (const item of bundle.stockItems) {
    qtyByItemId.set(item.id, item.openingQty);
    idByNameKey.set(normalizeNameKey(item.name), item.id);
  }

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
      const status = String(v.voucherStatusTag ?? v.lifecycleTag ?? v.status ?? '').toUpperCase();
      const approval = String(v.approvalStatus ?? 'APPROVED').toUpperCase();
      if (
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
      ) {
        continue;
      }

      const mode = String(v.invoiceMode ?? v.noteMode ?? '').toUpperCase();
      if (mode === 'ACCOUNTING_INVOICE' || mode === 'ACCOUNTING_NOTE') {
        continue;
      }

      const rawType = String(v.voucherType ?? v.noteType ?? v.type ?? '').toUpperCase();
      const impact = String(v.impactMode ?? '').toUpperCase();
      if (impact === 'NON_ACCOUNTING' || impact === 'ORDER_BOOK') continue;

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
        if (!line || typeof line !== 'object') continue;
        const qty = Math.abs(Number(line.qty ?? line.quantity ?? 0) || 0);
        if (qty === 0) continue;
        const targetId =
          String(line.itemId ?? line.stockItemId ?? '').trim() ||
          idByNameKey.get(normalizeNameKey(line.itemName ?? line.name ?? '')) ||
          '';
        if (!targetId || !qtyByItemId.has(targetId)) continue;
        const prev = qtyByItemId.get(targetId) ?? 0;
        qtyByItemId.set(targetId, roundToExactDecimals(prev + (isInward ? qty : -qty), 4));
      }
    }
  }

  const rows: AnkeStockItemDirectoryRow[] = bundle.stockItems.map((item) => {
    const closingQty = qtyByItemId.get(item.id) ?? item.openingQty;
    const rateForVal = item.openingRate > 0 ? item.openingRate : item.standardCostRate;
    const closingValue = roundToPaise(closingQty * rateForVal);
    const isOutOfStock = closingQty <= 0;
    const isLowStock = item.reorderLevel > 0 && closingQty <= item.reorderLevel;
    const stockStatusLabel: AnkeStockItemDirectoryRow['stockStatusLabel'] = isOutOfStock
      ? 'Out of Stock'
      : isLowStock
        ? 'Low Stock'
        : 'In Stock';

    return {
      ...item,
      closingQty,
      closingValue,
      isLowStock,
      isOutOfStock,
      stockStatusLabel,
    };
  });

  rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { bundle, rows };
}

function collectDescendantStockGroupIds(
  rootGroupId: string,
  groups: readonly AnkeStockGroup[]
): Set<string> {
  const ids = new Set<string>([rootGroupId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of groups) {
      if (g.parentGroupId && ids.has(g.parentGroupId) && !ids.has(g.id)) {
        ids.add(g.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function filterStockItemDirectoryRows(
  rows: readonly AnkeStockItemDirectoryRow[],
  groups: readonly AnkeStockGroup[],
  criteria: Partial<AnkeStockItemFilterCriteria>
): AnkeStockItemDirectoryRow[] {
  const f: AnkeStockItemFilterCriteria = { ...DEFAULT_STOCK_ITEM_FILTER, ...criteria };
  const allowedGroupIds =
    f.stockGroupId && f.stockGroupId !== 'ALL'
      ? collectDescendantStockGroupIds(f.stockGroupId, groups)
      : null;

  let filtered = rows.filter((row) => {
    if (allowedGroupIds && !allowedGroupIds.has(row.stockGroupId)) {
      return false;
    }
    if (f.lowStockOnly && !row.isLowStock && !row.isOutOfStock) {
      return false;
    }
    if (f.gstRate !== 'ALL' && row.gstRate !== f.gstRate) {
      return false;
    }
    return true;
  });

  const q = f.query.trim();
  if (q) {
    filtered = fuzzyFilterRecords(filtered, q, [
      'name',
      'alias',
      'sku',
      'hsn',
      'stockGroupName',
      'stockCategoryName',
      'unitSymbol',
      'uqcCode',
    ]);
  }

  return filtered;
}

// ============================================================================
// 6. HTML Renderers (60-30-10 Matte Ivory Palette, Zero-Pill Metadata, XSS Safe)
// ============================================================================

export function renderStockItemMasterFormHtml(params: {
  draft: AnkeStockItemDraft;
  bundle: InventoryMastersBundle;
  f11: AnkeF11FeatureConfig;
  isAlteration: boolean;
}): string {
  const { draft, bundle, f11, isAlteration } = params;
  const group = bundle.groupById.get(draft.stockGroupId);
  const category = bundle.categoryById.get(draft.stockCategoryId);
  const unit = bundle.unitById.get(draft.unitId);

  const gstOptions = ALLOWED_SALES_GST_RATES.map(
    (rate) =>
      `<option value="${rate}"${draft.gstRate === rate ? ' selected' : ''}>${rate}%</option>`
  ).join('');

  const taxabilityOptions = (
    Object.keys(ANKE_STOCK_TAXABILITY_LABELS) as AnkeStockTaxability[]
  )
    .map(
      (key) =>
        `<option value="${key}"${draft.taxability === key ? ' selected' : ''}>${escapeAnkeHtml(
          ANKE_STOCK_TAXABILITY_LABELS[key]
        )}</option>`
    )
    .join('');

  const openingValue = roundToPaise(
    (Number(draft.openingQty) || 0) * (Number(draft.openingRate) || 0)
  );

  const conversionBanner =
    unit && unit.kind === 'COMPOUND' && unit.conversionFactor
      ? `<div class="anke-stk-conversion-note">Compound Unit Active: 1 ${escapeAnkeHtml(
          unit.firstUnitSymbol || ''
        )} = ${escapeAnkeHtml(String(unit.conversionFactor))} ${escapeAnkeHtml(
          unit.secondUnitSymbol || ''
        )} · UQC: ${escapeAnkeHtml(unit.uqcCode)}</div>`
      : '';

  const godownRowsHtml = f11.enableMultiGodown
    ? (draft.openingGodownAllocations.length > 0
        ? draft.openingGodownAllocations
        : bundle.godowns.map((g) => ({
            godownId: g.id,
            godownName: g.name,
            qty: 0,
            rate: draft.openingRate || draft.standardCostRate || 0,
            value: 0,
          }))
      )
        .map(
          (row, idx) => `
        <tr data-stk-godown-row="${idx}">
          <td>${escapeAnkeHtml(row.godownName)}</td>
          <td>
            <input type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              String(row.qty)
            )}" data-stk-gdn-field="qty" data-stk-gdn-idx="${idx}" data-anke-nav="1" />
          </td>
          <td>
            <input type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              row.rate.toFixed(2)
            )}" data-stk-gdn-field="rate" data-stk-gdn-idx="${idx}" data-anke-nav="1" />
          </td>
          <td class="anke-num" data-stk-gdn-val="${idx}">₹ ${escapeAnkeHtml(
            formatInrAmount(roundToPaise(row.qty * row.rate))
          )}</td>
        </tr>
      `
        )
        .join('')
    : '';

  return `
    <div class="anke-stk-wrap" data-stk-form-root="1">
      <div class="anke-stk-header-bar">
        <div>
          <h2 class="anke-stk-title">${isAlteration ? 'Alter Stock Item' : 'Create Stock Item'}</h2>
          <div class="anke-stk-subtitle">
            <span>Inventory Master</span>
            <span aria-hidden="true">·</span>
            <span>UQC: ${escapeAnkeHtml(unit?.uqcCode || 'NOS-NUMBERS')}</span>
            <span aria-hidden="true">·</span>
            <span>Ctrl+A Accept &amp; Save · Esc Back</span>
          </div>
        </div>
        <div class="anke-db-actions-bar">
          <button type="button" class="anke-btn anke-btn-secondary" data-stk-action="cancel">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-stk-action="save">Accept &amp; Save (Ctrl+A)</button>
        </div>
      </div>

      <section class="anke-stk-card">
        <h3 class="anke-stk-section-title">1. Identification, Classification &amp; Unit of Measure</h3>
        <div class="anke-stk-grid-2">
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-name">Item Name <span class="anke-stk-hint">Required</span></label>
            <input id="anke-stk-name" type="text" class="anke-input" value="${escapeAnkeHtml(
              draft.name
            )}" placeholder="e.g. Copper Winding Wire 18 SWG" data-stk-field="name" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-sku">Alias / Barcode / SKU</label>
            <input id="anke-stk-sku" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              draft.sku || draft.alias
            )}" placeholder="EAN-13 / Internal SKU / Alias" data-stk-field="sku" data-anke-nav="1" />
          </div>
        </div>

        <div class="anke-stk-grid-3">
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-group">Under Stock Group <span class="anke-stk-hint">Left Drawer · Alt+C</span></label>
            <input id="anke-stk-group" type="text" class="anke-input" readonly value="${escapeAnkeHtml(
              group?.name || 'Primary'
            )}" data-stk-lookup="group" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-category">Stock Category <span class="anke-stk-hint">Left Drawer · Alt+C</span></label>
            <input id="anke-stk-category" type="text" class="anke-input" readonly value="${escapeAnkeHtml(
              category?.name || 'Primary'
            )}" data-stk-lookup="category" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-unit">Unit of Measure <span class="anke-stk-hint">Simple / Compound</span></label>
            <input id="anke-stk-unit" type="text" class="anke-input" readonly value="${escapeAnkeHtml(
              unit ? `${unit.symbol} (${unit.uqcCode})` : 'NOS (NOS-NUMBERS)'
            )}" data-stk-lookup="unit" data-anke-nav="1" />
          </div>
        </div>
        ${conversionBanner}
      </section>

      <section class="anke-stk-card">
        <h3 class="anke-stk-section-title">2. Statutory GST / Gujarat VAT &amp; Standard Pricing</h3>
        <div class="anke-stk-grid-4">
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-hsn">HSN / SAC Code</label>
            <input id="anke-stk-hsn" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              draft.hsn
            )}" placeholder="4 / 6 / 8 digit HSN" data-stk-field="hsn" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-taxability">Taxability</label>
            <select id="anke-stk-taxability" class="anke-input" data-stk-field="taxability" data-anke-nav="1">
              ${taxabilityOptions}
            </select>
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-gst">GST Rate (%)</label>
            <select id="anke-stk-gst" class="anke-input anke-num" ${
              draft.taxability !== 'TAXABLE' ? 'disabled' : ''
            } data-stk-field="gstRate" data-anke-nav="1">
              ${gstOptions}
            </select>
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-cess">${
              draft.taxability === 'NON_GST_VAT' ? 'Gujarat VAT (%)' : 'GST Cess (%)'
            }</label>
            <input id="anke-stk-cess" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              String(draft.taxability === 'NON_GST_VAT' ? draft.vatRate : draft.cessRate)
            )}" data-stk-field="${
    draft.taxability === 'NON_GST_VAT' ? 'vatRate' : 'cessRate'
  }" data-anke-nav="1" />
          </div>
        </div>

        <div class="anke-stk-grid-4">
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-cost">Standard Cost Rate (₹)</label>
            <input id="anke-stk-cost" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              draft.standardCostRate.toFixed(2)
            )}" data-stk-field="standardCostRate" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-sell">Standard Selling Rate (₹)</label>
            <input id="anke-stk-sell" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              draft.standardSellingRate.toFixed(2)
            )}" data-stk-field="standardSellingRate" data-anke-nav="1" />
          </div>
          <div class="anke-stk-field">
            <label class="anke-stk-label" for="anke-stk-reorder">Minimum Reorder Level</label>
            <input id="anke-stk-reorder" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
              String(draft.reorderLevel)
            )}" data-stk-field="reorderLevel" data-anke-nav="1" />
          </div>
          ${
            f11.enableBatchExpiry
              ? `<div class="anke-stk-field">
                  <label class="anke-stk-label" for="anke-stk-batch">Maintain in Batches</label>
                  <select id="anke-stk-batch" class="anke-input" data-stk-field="maintainBatches" data-anke-nav="1">
                    <option value="false"${!draft.maintainBatches ? ' selected' : ''}>No</option>
                    <option value="true"${draft.maintainBatches ? ' selected' : ''}>Yes (Batch / Expiry)</option>
                  </select>
                </div>`
              : `<div class="anke-stk-field">
                  <label class="anke-stk-label" for="anke-stk-alias">Secondary Alias</label>
                  <input id="anke-stk-alias" type="text" class="anke-input" value="${escapeAnkeHtml(
                    draft.alias
                  )}" placeholder="Optional short name" data-stk-field="alias" data-anke-nav="1" />
                </div>`
          }
        </div>
      </section>

      <section class="anke-stk-card">
        <h3 class="anke-stk-section-title">3. Opening Stock Balance${
          f11.enableMultiGodown ? ' &amp; Godown Allocation' : ''
        }</h3>
        ${
          f11.enableMultiGodown
            ? `<table class="anke-stk-godown-table">
                <thead>
                  <tr>
                    <th>Godown / Warehouse</th>
                    <th>Opening Qty (${escapeAnkeHtml(unit?.symbol || 'NOS')})</th>
                    <th>Rate (₹)</th>
                    <th>Opening Value (₹)</th>
                  </tr>
                </thead>
                <tbody>${godownRowsHtml}</tbody>
              </table>`
            : `<div class="anke-stk-grid-3">
                <div class="anke-stk-field">
                  <label class="anke-stk-label" for="anke-stk-opqty">Opening Qty (${escapeAnkeHtml(
                    unit?.symbol || 'NOS'
                  )})</label>
                  <input id="anke-stk-opqty" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                    String(draft.openingQty)
                  )}" data-stk-field="openingQty" data-anke-nav="1" />
                </div>
                <div class="anke-stk-field">
                  <label class="anke-stk-label" for="anke-stk-oprate">Opening Rate (₹)</label>
                  <input id="anke-stk-oprate" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                    draft.openingRate.toFixed(2)
                  )}" data-stk-field="openingRate" data-anke-nav="1" />
                </div>
                <div class="anke-stk-field">
                  <label class="anke-stk-label">Opening Value (₹)</label>
                  <div class="anke-input anke-num" data-stk-opval="1">₹ ${escapeAnkeHtml(
                    formatInrAmount(openingValue)
                  )}</div>
                </div>
              </div>`
        }
      </section>

      <section class="anke-stk-card" data-stk-udf-card="1">
        <h3 class="anke-stk-section-title">4. Custom Stock Item Fields (UDF)</h3>
        <div data-stk-udf-host="1"></div>
      </section>
    </div>
  `;
}

// ============================================================================
// 7. Interactive Full-Width Stock Item Master (`openStockItemMasterForm`)
// ============================================================================

export async function openStockItemMasterForm(
  container: HTMLElement,
  options: OpenStockItemMasterFormOptions = {}
): Promise<AnkeStockItemMasterFormHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';

  const loadedF11 = await loadCompanyFeatureConfig(companyId, options);
  const f11: AnkeF11FeatureConfig = { ...loadedF11, ...(options.f11Override ?? {}) };
  let bundle = await initializeDefaultInventoryMasters(companyId, options);
  const udfDefs =
    options.udfDefinitions ??
    (await loadCompanyUdfDefinitions(companyId, {
      vault: options.vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }));
  const itemUdfs = udfDefs.filter((d) => d.active && d.targetEntity === 'STOCK_ITEM');

  const existing = options.itemId ? bundle.itemById.get(options.itemId) : undefined;
  let draft: AnkeStockItemDraft = existing
    ? {
        id: existing.id,
        name: existing.name,
        alias: existing.alias,
        sku: existing.sku,
        stockGroupId: existing.stockGroupId,
        stockCategoryId: existing.stockCategoryId,
        unitId: existing.unitId,
        hsn: existing.hsn,
        taxability: existing.taxability,
        gstRate: existing.gstRate,
        cessRate: existing.cessRate,
        vatRate: existing.vatRate,
        standardCostRate: existing.standardCostRate,
        standardSellingRate: existing.standardSellingRate,
        reorderLevel: existing.reorderLevel,
        maintainBatches: existing.maintainBatches,
        openingQty: existing.openingQty,
        openingRate: existing.openingRate,
        openingGodownAllocations: existing.openingGodownAllocations.map((a) => ({ ...a })),
        udfValues: { ...existing.udfValues },
      }
    : createEmptyStockItemDraft(options.initialDraft);

  if (f11.enableMultiGodown && draft.openingGodownAllocations.length === 0) {
    draft.openingGodownAllocations = bundle.godowns.map((g) => ({
      godownId: g.id,
      godownName: g.name,
      qty: 0,
      rate: draft.openingRate || draft.standardCostRate || 0,
      value: 0,
    }));
  }

  interface StockLookupDrawerOption {
    id: string;
    label: string;
    sublabel: string;
    meta?: string;
  }

  let activeDrawerHandle: AnkeFuzzySelectionHandle<StockLookupDrawerOption> | null = null;
  let udfHandle: AnkeDynamicUdfHandle | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: existing ? 'Alter Stock Item' : 'Create Stock Item',
    screenTitle: existing ? `Stock Item Alteration — ${existing.name}` : 'Stock Item Creation',
    alterationBadge: Boolean(existing),
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Inventory Masters</span>`,
    sidebarSections: [
      {
        title: 'Inventory Masters',
        items: [
          { id: 'stk-grp', label: 'Select Stock Group', shortcut: 'G', onClick: () => openLookupDrawer('group') },
          { id: 'stk-cat', label: 'Select Category', shortcut: 'C', onClick: () => openLookupDrawer('category') },
          { id: 'stk-uom', label: 'Select Unit (UQC)', shortcut: 'U', onClick: () => openLookupDrawer('unit') },
        ],
      },
    ],
    topbarShortcuts: [
      { id: 'save', label: 'Accept & Save', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
    footerLeftHtml:
      '<span>↑/↓ Navigate · Enter Advance / Select · Alt+C Quick Create Group/Unit · Ctrl+A Save · Esc Back</span>',
    footerActions: [
      { id: 'cancel', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
      { id: 'accept', label: 'Accept & Save', shortcut: 'Ctrl+A', variant: 'primary', onClick: () => void handleSave() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  const closeLookupDrawer = (): void => {
    activeDrawerHandle?.destroy();
    activeDrawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const renderForm = (): void => {
    udfHandle?.destroy();
    udfHandle = null;
    mainEl.innerHTML = renderStockItemMasterFormHtml({
      draft,
      bundle,
      f11,
      isAlteration: Boolean(existing),
    });

    const udfCard = mainEl.querySelector<HTMLElement>('[data-stk-udf-card="1"]');
    const udfHost = mainEl.querySelector<HTMLElement>('[data-stk-udf-host="1"]');
    if (udfCard && udfHost) {
      if (itemUdfs.length === 0) {
        udfCard.style.display = 'none';
      } else {
        udfHandle = renderDynamicUdfFields(
          udfHost,
          'STOCK_ITEM',
          draft.udfValues,
          (nextVals) => {
            draft.udfValues = nextVals;
          },
          { companyId, definitions: itemUdfs }
        );
      }
    }
  };

  const openLookupDrawer = (kind: 'group' | 'category' | 'unit'): void => {
    closeLookupDrawer();
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    const titleMap = {
      group: 'Select Stock Group',
      category: 'Select Stock Category',
      unit: 'Select Unit of Measure (UQC)',
    };

    shell.updateLeftDrawer({
      open: true,
      title: titleMap[kind],
      subtitle: 'Type to fuzzy search · Enter select · Esc close',
      createLabel: '+ Alt+C Quick Create',
      onCloseClick: () => closeLookupDrawer(),
    });

    if (kind === 'group') {
      const groupItems: StockLookupDrawerOption[] = bundle.stockGroups.map((g) => ({
        id: g.id,
        label: g.name,
        sublabel: g.shouldQuantitiesBeAdded ? 'Add Quantities: Yes' : 'Add Quantities: No',
        meta: g.parentGroupId ? bundle.groupById.get(g.parentGroupId)?.name || 'Primary' : 'Root',
      }));
      activeDrawerHandle = renderFuzzySelectionList(drawerBody, groupItems, {
        overlayMode: 'inline',
        title: titleMap.group,
        placeholder: 'Search Stock Group...',
        searchFields: ['label', 'sublabel', 'meta'],
        getLabel: (opt) => opt.label,
        getSubtitle: (opt) => opt.sublabel,
        getRightText: (opt) => opt.meta || '',
        onSelect: (opt) => {
          draft.stockGroupId = opt.id;
          closeLookupDrawer();
          renderForm();
          mainEl.querySelector<HTMLInputElement>('#anke-stk-category')?.focus();
        },
        onClose: () => closeLookupDrawer(),
      });
    } else if (kind === 'category') {
      const categoryItems: StockLookupDrawerOption[] = bundle.stockCategories.map((c) => ({
        id: c.id,
        label: c.name,
        sublabel: c.alias || 'Stock Category',
      }));
      activeDrawerHandle = renderFuzzySelectionList(drawerBody, categoryItems, {
        overlayMode: 'inline',
        title: titleMap.category,
        placeholder: 'Search Stock Category...',
        searchFields: ['label', 'sublabel'],
        getLabel: (opt) => opt.label,
        getSubtitle: (opt) => opt.sublabel,
        onSelect: (opt) => {
          draft.stockCategoryId = opt.id;
          closeLookupDrawer();
          renderForm();
          mainEl.querySelector<HTMLInputElement>('#anke-stk-unit')?.focus();
        },
        onClose: () => closeLookupDrawer(),
      });
    } else {
      const unitItems: StockLookupDrawerOption[] = bundle.units.map((u) => ({
        id: u.id,
        label: u.symbol,
        sublabel: u.formalName,
        meta: u.kind === 'COMPOUND' ? 'Compound' : u.uqcCode,
      }));
      activeDrawerHandle = renderFuzzySelectionList(drawerBody, unitItems, {
        overlayMode: 'inline',
        title: titleMap.unit,
        placeholder: 'Search Simple or Compound Unit...',
        searchFields: ['label', 'sublabel', 'meta'],
        getLabel: (opt) => opt.label,
        getSubtitle: (opt) => opt.sublabel,
        getRightText: (opt) => opt.meta || '',
        onSelect: (opt) => {
          draft.unitId = opt.id;
          closeLookupDrawer();
          renderForm();
          mainEl.querySelector<HTMLInputElement>('#anke-stk-hsn')?.focus();
        },
        onClose: () => closeLookupDrawer(),
      });
    }
  };

  const syncNumericInput = (el: HTMLInputElement, field: string): void => {
    const evaluated = evaluateMathInput(el.value);
    const num = evaluated !== null ? Math.max(0, evaluated) : Math.max(0, Number(el.value) || 0);
    if (field === 'standardCostRate') {
      draft.standardCostRate = roundToPaise(num);
      el.value = draft.standardCostRate.toFixed(2);
    } else if (field === 'standardSellingRate') {
      draft.standardSellingRate = roundToPaise(num);
      el.value = draft.standardSellingRate.toFixed(2);
    } else if (field === 'cessRate') {
      draft.cessRate = roundToPaise(num);
    } else if (field === 'vatRate') {
      draft.vatRate = roundToPaise(num);
    } else if (field === 'reorderLevel') {
      draft.reorderLevel = roundToExactDecimals(num, 4);
    } else if (field === 'openingQty') {
      draft.openingQty = roundToExactDecimals(num, 4);
      const valEl = mainEl.querySelector<HTMLElement>('[data-stk-opval="1"]');
      if (valEl) {
        valEl.textContent = `₹ ${formatInrAmount(roundToPaise(draft.openingQty * draft.openingRate))}`;
      }
    } else if (field === 'openingRate') {
      draft.openingRate = roundToPaise(num);
      el.value = draft.openingRate.toFixed(2);
      const valEl = mainEl.querySelector<HTMLElement>('[data-stk-opval="1"]');
      if (valEl) {
        valEl.textContent = `₹ ${formatInrAmount(roundToPaise(draft.openingQty * draft.openingRate))}`;
      }
    }
  };

  const handleSave = async (): Promise<StockItemMutationResult> => {
    const res = await saveStockItemMaster(companyId, draft, {
      ...options,
      udfDefinitions: udfDefs,
    });
    if (res.success && res.item) {
      bundle = await initializeDefaultInventoryMasters(companyId, options);
      options.onSaved?.(res.item);
    }
    return res;
  };

  const onMainChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement | null;
    if (!el) return;

    const gdnField = el.dataset.stkGdnField;
    if (gdnField) {
      const idx = Number(el.dataset.stkGdnIdx ?? -1);
      if (idx >= 0 && draft.openingGodownAllocations[idx]) {
        const evaluated = evaluateMathInput(el.value);
        const num = evaluated !== null ? Math.max(0, evaluated) : Math.max(0, Number(el.value) || 0);
        if (gdnField === 'qty') {
          draft.openingGodownAllocations[idx].qty = roundToExactDecimals(num, 4);
        } else if (gdnField === 'rate') {
          draft.openingGodownAllocations[idx].rate = roundToPaise(num);
        }
        const row = draft.openingGodownAllocations[idx];
        row.value = roundToPaise(row.qty * row.rate);
        const cell = mainEl.querySelector<HTMLElement>(`[data-stk-gdn-val="${idx}"]`);
        if (cell) cell.textContent = `₹ ${formatInrAmount(row.value)}`;
      }
      return;
    }

    const field = el.dataset.stkField;
    if (!field) return;

    if (field === 'name') draft.name = el.value;
    else if (field === 'sku') draft.sku = el.value;
    else if (field === 'alias') draft.alias = el.value;
    else if (field === 'hsn') draft.hsn = el.value.trim().toUpperCase();
    else if (field === 'taxability') {
      draft.taxability = el.value as AnkeStockTaxability;
      if (draft.taxability !== 'TAXABLE') draft.gstRate = 0;
      renderForm();
    } else if (field === 'gstRate') {
      draft.gstRate = normalizeGstRateValue(el.value);
    } else if (field === 'maintainBatches') {
      draft.maintainBatches = el.value === 'true';
    } else if (el instanceof HTMLInputElement) {
      syncNumericInput(el, field);
    }
  };

  const onMainFocusIn = (e: FocusEvent) => {
    const el = e.target as HTMLElement | null;
    const lookup = el?.dataset.stkLookup as 'group' | 'category' | 'unit' | undefined;
    if (lookup) {
      openLookupDrawer(lookup);
    }
  };

  const onMainClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLElement>('[data-stk-action]');
    if (btn?.dataset.stkAction === 'save') void handleSave();
    else if (btn?.dataset.stkAction === 'cancel') options.onClose?.();
    const lookupEl = target?.closest<HTMLElement>('[data-stk-lookup]');
    if (lookupEl?.dataset.stkLookup) {
      openLookupDrawer(lookupEl.dataset.stkLookup as 'group' | 'category' | 'unit');
    }
  };

  mainEl.addEventListener('change', onMainChange);
  mainEl.addEventListener('input', (e: Event) => {
    const el = e.target as HTMLInputElement | null;
    if (el?.dataset.stkField === 'name') draft.name = el.value;
    else if (el?.dataset.stkField === 'sku') draft.sku = el.value;
    else if (el?.dataset.stkField === 'alias') draft.alias = el.value;
    else if (el?.dataset.stkField === 'hsn') draft.hsn = el.value.trim().toUpperCase();
  });
  mainEl.addEventListener('focusin', onMainFocusIn);
  mainEl.addEventListener('click', onMainClick);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    isLeftDrawerOpen: () => Boolean(activeDrawerHandle),
    onSave: () => void handleSave(),
    onEscape: () => {
      if (activeDrawerHandle) closeLookupDrawer();
      else options.onClose?.();
    },
  });

  renderForm();
  mainEl.querySelector<HTMLInputElement>('#anke-stk-name')?.focus();

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    closeLookupDrawer();
    udfHandle?.destroy();
    mainEl.removeEventListener('change', onMainChange);
    mainEl.removeEventListener('focusin', onMainFocusIn);
    mainEl.removeEventListener('click', onMainClick);
    keyboard.destroy();
    shell.destroy();
  }

  return {
    shell,
    keyboard,
    getDraft: () => ({ ...draft }),
    save: handleSave,
    destroy,
  };
}

// ============================================================================
// 8. Inline `Alt+C` / `Ctrl+Enter` Stock Item Modal (`openInlineAltCStockItemModal`)
// ============================================================================

export async function openInlineAltCStockItemModal(
  options: OpenInlineAltCStockItemModalOptions = {}
): Promise<AnkeStockItemMaster | null> {
  if (typeof document === 'undefined') return null;

  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const bundle = await initializeDefaultInventoryMasters(companyId, options);
  const existing = options.itemId ? bundle.itemById.get(options.itemId) : undefined;

  const draft: AnkeStockItemDraft = existing
    ? {
        id: existing.id,
        name: existing.name,
        alias: existing.alias,
        sku: existing.sku,
        stockGroupId: existing.stockGroupId,
        stockCategoryId: existing.stockCategoryId,
        unitId: existing.unitId,
        hsn: existing.hsn,
        taxability: existing.taxability,
        gstRate: existing.gstRate,
        cessRate: existing.cessRate,
        vatRate: existing.vatRate,
        standardCostRate: existing.standardCostRate,
        standardSellingRate: existing.standardSellingRate,
        reorderLevel: existing.reorderLevel,
        maintainBatches: existing.maintainBatches,
        openingQty: existing.openingQty,
        openingRate: existing.openingRate,
        openingGodownAllocations: existing.openingGodownAllocations,
        udfValues: existing.udfValues,
      }
    : createEmptyStockItemDraft({
        name: options.initialName || '',
        ...(options.initialDraft ?? {}),
      });

  return new Promise<AnkeStockItemMaster | null>((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'anke-stk-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const groupOpts = bundle.stockGroups
      .map(
        (g) =>
          `<option value="${escapeAnkeHtml(g.id)}"${
            draft.stockGroupId === g.id ? ' selected' : ''
          }>${escapeAnkeHtml(g.name)}</option>`
      )
      .join('');
    const unitOpts = bundle.units
      .map(
        (u) =>
          `<option value="${escapeAnkeHtml(u.id)}"${
            draft.unitId === u.id ? ' selected' : ''
          }>${escapeAnkeHtml(u.symbol)} (${escapeAnkeHtml(u.uqcCode)})</option>`
      )
      .join('');
    const gstOpts = ALLOWED_SALES_GST_RATES.map(
      (r) => `<option value="${r}"${draft.gstRate === r ? ' selected' : ''}>${r}%</option>`
    ).join('');

    backdrop.innerHTML = `
      <div class="anke-stk-modal-card">
        <div class="anke-stk-modal-head">
          <h3 class="anke-stk-modal-title">${
            existing ? `Quick Alter Stock Item (Ctrl+Enter)` : 'Quick Create Stock Item (Alt+C)'
          }</h3>
          <button type="button" class="anke-db-filter-close" data-stkm-close="1">Esc</button>
        </div>
        <div class="anke-stk-modal-body">
          <div class="anke-stk-grid-2">
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-name">Item Name</label>
              <input id="anke-stkm-name" type="text" class="anke-input" value="${escapeAnkeHtml(
                draft.name
              )}" placeholder="Stock item name" />
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-sku">Barcode / SKU</label>
              <input id="anke-stkm-sku" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                draft.sku
              )}" placeholder="Optional SKU / Barcode" />
            </div>
          </div>
          <div class="anke-stk-grid-3">
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-group">Stock Group</label>
              <select id="anke-stkm-group" class="anke-input">${groupOpts}</select>
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-unit">Unit (UQC)</label>
              <select id="anke-stkm-unit" class="anke-input">${unitOpts}</select>
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-hsn">HSN / SAC</label>
              <input id="anke-stkm-hsn" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                draft.hsn
              )}" placeholder="HSN code" />
            </div>
          </div>
          <div class="anke-stk-grid-4">
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-gst">GST %</label>
              <select id="anke-stkm-gst" class="anke-input anke-num">${gstOpts}</select>
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-cost">Std Cost (₹)</label>
              <input id="anke-stkm-cost" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                draft.standardCostRate.toFixed(2)
              )}" />
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-sell">Std Sale (₹)</label>
              <input id="anke-stkm-sell" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                draft.standardSellingRate.toFixed(2)
              )}" />
            </div>
            <div class="anke-stk-field">
              <label class="anke-stk-label" for="anke-stkm-opqty">Opening Qty</label>
              <input id="anke-stkm-opqty" type="text" class="anke-input anke-num" value="${escapeAnkeHtml(
                String(draft.openingQty)
              )}" />
            </div>
          </div>
        </div>
        <div class="anke-stk-modal-foot">
          <span class="anke-stk-hint">Ctrl+A Save · Esc Cancel</span>
          <div style="display:flex; gap:8px;">
            <button type="button" class="anke-btn anke-btn-secondary" data-stkm-close="1">Cancel</button>
            <button type="button" class="anke-btn anke-btn-primary" data-stkm-save="1">Save Item (Ctrl+A)</button>
          </div>
        </div>
      </div>
    `;

    const cleanup = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
    };

    const cancel = () => {
      cleanup();
      options.onCancel?.();
      resolve(null);
    };

    const commit = async () => {
      const nextDraft: AnkeStockItemDraft = {
        ...draft,
        name: backdrop.querySelector<HTMLInputElement>('#anke-stkm-name')?.value.trim() || '',
        sku: backdrop.querySelector<HTMLInputElement>('#anke-stkm-sku')?.value.trim() || '',
        stockGroupId:
          backdrop.querySelector<HTMLSelectElement>('#anke-stkm-group')?.value ||
          PRIMARY_STOCK_GROUP_ID,
        unitId: backdrop.querySelector<HTMLSelectElement>('#anke-stkm-unit')?.value || 'uom_nos',
        hsn:
          backdrop.querySelector<HTMLInputElement>('#anke-stkm-hsn')?.value.trim().toUpperCase() ||
          '',
        gstRate: normalizeGstRateValue(
          backdrop.querySelector<HTMLSelectElement>('#anke-stkm-gst')?.value ?? 18
        ),
        standardCostRate: roundToPaise(
          Number(
            evaluateMathInput(
              backdrop.querySelector<HTMLInputElement>('#anke-stkm-cost')?.value || '0'
            ) ?? 0
          )
        ),
        standardSellingRate: roundToPaise(
          Number(
            evaluateMathInput(
              backdrop.querySelector<HTMLInputElement>('#anke-stkm-sell')?.value || '0'
            ) ?? 0
          )
        ),
        openingQty: roundToExactDecimals(
          Number(
            evaluateMathInput(
              backdrop.querySelector<HTMLInputElement>('#anke-stkm-opqty')?.value || '0'
            ) ?? 0
          ),
          4
        ),
      };

      const res = await saveStockItemMaster(companyId, nextDraft, options);
      if (res.success && res.item) {
        cleanup();
        options.onSaved?.(res.item);
        resolve(res.item);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        void commit();
      }
    };

    backdrop.addEventListener('click', (e) => {
      const t = e.target as HTMLElement | null;
      if (t === backdrop || t?.closest('[data-stkm-close="1"]')) cancel();
      else if (t?.closest('[data-stkm-save="1"]')) void commit();
    });

    window.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(backdrop);
    backdrop.querySelector<HTMLInputElement>('#anke-stkm-name')?.focus();
  });
}

// ============================================================================
// 9. Virtual-Scrolled Stock Item Directory (`openStockItemDirectory`)
// ============================================================================

export function renderStockItemFilterDrawerHtml(
  filter: AnkeStockItemFilterCriteria,
  groups: readonly AnkeStockGroup[],
  isOpen: boolean
): string {
  const groupOpts = [
    `<option value="ALL"${filter.stockGroupId === 'ALL' ? ' selected' : ''}>All Stock Groups</option>`,
    ...groups.map(
      (g) =>
        `<option value="${escapeAnkeHtml(g.id)}"${
          filter.stockGroupId === g.id ? ' selected' : ''
        }>${escapeAnkeHtml(g.name)}</option>`
    ),
  ].join('');

  const gstOpts = [
    `<option value="ALL"${filter.gstRate === 'ALL' ? ' selected' : ''}>All GST Slabs</option>`,
    ...ALLOWED_SALES_GST_RATES.map(
      (rate) =>
        `<option value="${rate}"${filter.gstRate === rate ? ' selected' : ''}>${rate}% GST</option>`
    ),
  ].join('');

  return `
    <aside
      class="anke-db-filter-drawer${isOpen ? ' is-open' : ''}"
      data-stk-dir-drawer="1"
      aria-label="Stock Item Filter Drawer"
      aria-hidden="${isOpen ? 'false' : 'true'}"
    >
      <div class="anke-db-filter-head">
        <span class="anke-db-filter-head-title">Filter Stock Items (Ctrl+F)</span>
        <button type="button" class="anke-db-filter-close" data-stk-dir-close-filter="1">Esc</button>
      </div>
      <div class="anke-db-filter-body">
        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-stk-dir-q">Fuzzy Search</label>
          <input id="anke-stk-dir-q" type="text" class="anke-input" placeholder="Item Name, SKU, Barcode, HSN..." value="${escapeAnkeHtml(
            filter.query
          )}" data-stk-dir-filter="query" />
        </div>
        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-stk-dir-grp">Stock Group</label>
          <select id="anke-stk-dir-grp" class="anke-input" data-stk-dir-filter="stockGroupId">${groupOpts}</select>
        </div>
        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-stk-dir-gst">GST Rate Slab</label>
          <select id="anke-stk-dir-gst" class="anke-input anke-num" data-stk-dir-filter="gstRate">${gstOpts}</select>
        </div>
        <div class="anke-db-filter-group">
          <label class="anke-db-filter-label" for="anke-stk-dir-low">Reorder Alert Filter</label>
          <select id="anke-stk-dir-low" class="anke-input" data-stk-dir-filter="lowStockOnly">
            <option value="false"${!filter.lowStockOnly ? ' selected' : ''}>All Stock Levels</option>
            <option value="true"${filter.lowStockOnly ? ' selected' : ''}>Low Stock / Below Reorder Only</option>
          </select>
        </div>
      </div>
      <div class="anke-db-filter-foot">
        <button type="button" class="anke-btn anke-btn-secondary" data-stk-dir-reset="1">Reset</button>
        <button type="button" class="anke-btn anke-btn-primary" data-stk-dir-close-filter="1">Apply (Enter)</button>
      </div>
    </aside>
  `;
}

export async function openStockItemDirectory(
  container: HTMLElement,
  options: OpenStockItemDirectoryOptions = {}
): Promise<AnkeStockItemDirectoryHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || 'Anke Cloud OS Company';

  let filter: AnkeStockItemFilterCriteria = {
    ...DEFAULT_STOCK_ITEM_FILTER,
    ...(options.initialFilter ?? {}),
  };
  let isFilterOpen = false;
  let allRows: AnkeStockItemDirectoryRow[] = [];
  let filteredRows: AnkeStockItemDirectoryRow[] = [];
  let groups: AnkeStockGroup[] = [];
  let destroyed = false;

  const sidebarSections: AnkeSidebarSection[] = [
    {
      title: 'Inventory Actions',
      items: [
        { id: 'create', label: 'Create Stock Item', shortcut: 'Alt+C', onClick: () => void openCreateForm() },
        { id: 'filter', label: 'Filter Items', shortcut: 'Ctrl+F', onClick: () => openFilterDrawer() },
        {
          id: 'low',
          label: 'Low Stock Alerts',
          shortcut: 'L',
          onClick: () => {
            filter = { ...filter, lowStockOnly: !filter.lowStockOnly };
            applyFilter(true);
          },
        },
      ],
    },
  ];

  const shell = renderAnkeShell({
    container,
    brandTitle: 'Anke Cloud OS',
    screenBadge: 'Stock Items',
    screenTitle: 'Stock Item Directory',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span><span>·</span><span>Inventory Masters</span>`,
    sidebarSections,
    topbarShortcuts: [
      { id: 'filter', label: 'Filter', shortcut: 'Ctrl+F', variant: 'topbar', onClick: () => openFilterDrawer() },
      { id: 'create', label: 'New Item', shortcut: 'Alt+C', variant: 'primary', onClick: () => void openCreateForm() },
    ],
    footerLeftHtml:
      '<span>↑/↓ Navigate · Enter / Ctrl+Enter Alter · Alt+C Create Item · Delete Remove (Guarded) · Ctrl+F Filter · Esc Back</span>',
    footerActions: [
      { id: 'back', label: 'Back', shortcut: 'Esc', variant: 'secondary', onClick: () => options.onClose?.() },
    ],
  });

  const mainEl = shell.mainEl as HTMLElement;
  const rootEl = shell.rootEl as HTMLElement;

  mainEl.innerHTML = `
    <div class="anke-stk-wrap" data-stk-dir-root="1">
      <div class="anke-stk-header-bar">
        <div>
          <h2 class="anke-stk-title">Stock Item Directory</h2>
          <div class="anke-stk-subtitle">
            <span>${escapeAnkeHtml(companyName)}</span>
            <span aria-hidden="true">·</span>
            <span data-stk-dir-count="1">Loading inventory...</span>
          </div>
        </div>
        <div class="anke-db-actions-bar">
          <button type="button" class="anke-btn anke-btn-secondary" data-stk-dir-btn="filter">Filters (Ctrl+F)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-stk-dir-btn="create">+ Create Stock Item (Alt+C)</button>
        </div>
      </div>

      <div class="anke-db-search-strip">
        <div class="anke-db-search-input-wrap">
          <input type="text" class="anke-input anke-db-search-input" placeholder="Fuzzy search by Item Name, SKU / Barcode, HSN, Stock Group, Unit..." value="${escapeAnkeHtml(
            filter.query
          )}" data-stk-dir-search="1" />
          <button type="button" class="anke-btn anke-btn-secondary" data-stk-dir-btn="reset">Reset</button>
        </div>
        <div class="anke-db-active-filters" data-stk-dir-summary="1"></div>
      </div>

      <section class="anke-db-grid-card" aria-label="Virtual Stock Item Table">
        <div class="anke-db-grid-host" data-stk-dir-table="1"></div>
        <div class="anke-db-shortcut-legend">
          <span><strong>↑/↓</strong> Navigate · <strong>Ctrl+Enter</strong> Alter · <strong>Alt+C</strong> Create · <strong>Delete</strong> Guarded Delete</span>
          <span><strong>Ctrl+F</strong> Filter Drawer · <strong>L</strong> Toggle Low Stock</span>
        </div>
      </section>
    </div>
    <div data-stk-dir-drawer-host="1"></div>
  `;

  const tableHost = mainEl.querySelector<HTMLElement>('[data-stk-dir-table="1"]')!;
  const drawerHost = mainEl.querySelector<HTMLElement>('[data-stk-dir-drawer-host="1"]')!;
  const countEl = mainEl.querySelector<HTMLElement>('[data-stk-dir-count="1"]')!;
  const summaryEl = mainEl.querySelector<HTMLElement>('[data-stk-dir-summary="1"]')!;
  const searchEl = mainEl.querySelector<HTMLInputElement>('[data-stk-dir-search="1"]')!;

  const columns: AnkeVirtualColumn<AnkeStockItemDirectoryRow>[] = [
    {
      key: 'name',
      label: 'Stock Item',
      align: 'left',
      renderCell: (row) =>
        `<div class="anke-db-cell-primary" title="${escapeAnkeHtml(row.name)}">${escapeAnkeHtml(
          row.name
        )}${row.sku ? `<span class="anke-db-cell-sub">· ${escapeAnkeHtml(row.sku)}</span>` : ''}</div>`,
    },
    {
      key: 'stockGroupName',
      label: 'Group / Category',
      align: 'left',
      renderCell: (row) =>
        `<span class="anke-db-meta-text">${escapeAnkeHtml(row.stockGroupName)} · ${escapeAnkeHtml(
          row.stockCategoryName
        )}</span>`,
    },
    {
      key: 'hsn',
      label: 'HSN / GST',
      align: 'left',
      numeric: true,
      renderCell: (row) =>
        `${escapeAnkeHtml(row.hsn || '—')} · ${
          row.taxability === 'TAXABLE'
            ? `${row.gstRate}%`
            : escapeAnkeHtml(ANKE_STOCK_TAXABILITY_LABELS[row.taxability])
        }`,
    },
    {
      key: 'unitSymbol',
      label: 'Unit',
      align: 'left',
      renderCell: (row) => escapeAnkeHtml(row.unitSymbol),
    },
    {
      key: 'standardSellingRate',
      label: 'Sale Rate (₹)',
      align: 'right',
      numeric: true,
      renderCell: (row) => escapeAnkeHtml(formatInrAmount(row.standardSellingRate)),
    },
    {
      key: 'closingQty',
      label: 'Closing Stock',
      align: 'right',
      numeric: true,
      renderCell: (row) => {
        const cls = row.isLowStock || row.isOutOfStock ? 'anke-stk-low-stock' : 'anke-stk-ok-stock';
        return `<span class="${cls}">${escapeAnkeHtml(String(row.closingQty))} ${escapeAnkeHtml(
          row.unitSymbol
        )}</span>`;
      },
    },
    {
      key: 'stockStatusLabel',
      label: 'Status',
      align: 'left',
      renderCell: (row) => {
        const cls = row.isLowStock || row.isOutOfStock ? 'anke-stk-low-stock' : 'anke-stk-ok-stock';
        return `<span class="${cls}">${escapeAnkeHtml(row.stockStatusLabel)}</span>`;
      },
    },
  ];

  const table = createVirtualScrollTable<AnkeStockItemDirectoryRow>(tableHost, {
    items: [],
    columns,
    rowHeight: 36,
    viewportHeight: 460,
    overscan: 10,
    ariaLabel: 'Stock Item Directory',
    getRowId: (r) => r.id,
    emptyTitle: 'No Stock Items Found',
    emptySubtitle:
      'Press Alt+C to create your first Stock Item with GST UQC units, HSN code, and reorder level.',
    emptyActionLabel: 'Create Stock Item (Alt+C)',
    onEmptyAction: () => void openCreateForm(),
    onSelectRow: (row) => {
      if (options.onSelectItem) options.onSelectItem(row);
      else void openAlterForm(row);
    },
    onAlterRow: (row) => void openAlterForm(row),
  });

  const renderDrawer = (): void => {
    drawerHost.innerHTML = renderStockItemFilterDrawerHtml(filter, groups, isFilterOpen);
  };

  const applyFilter = (resetActive = false): void => {
    filteredRows = filterStockItemDirectoryRows(allRows, groups, filter);
    const lowCount = allRows.filter((r) => r.isLowStock || r.isOutOfStock).length;
    countEl.textContent = `${filteredRows.length} of ${allRows.length} items · ${lowCount} Low/Out of Stock`;
    summaryEl.textContent = filter.lowStockOnly
      ? 'Showing Low Stock / Below Reorder items'
      : filter.stockGroupId !== 'ALL'
        ? `Group: ${groups.find((g) => g.id === filter.stockGroupId)?.name || 'Filtered'}`
        : 'Showing all Stock Items';
    table.setItems(filteredRows, resetActive);
  };

  const refresh = async (): Promise<void> => {
    if (destroyed) return;
    const loaded = await loadStockItemDirectoryRows(companyId, options);
    groups = loaded.bundle.stockGroups;
    allRows = loaded.rows;
    renderDrawer();
    applyFilter(false);
  };

  const openFilterDrawer = (): void => {
    isFilterOpen = true;
    renderDrawer();
    drawerHost.querySelector<HTMLInputElement>('#anke-stk-dir-q')?.focus();
  };

  const closeFilterDrawer = (): void => {
    if (!isFilterOpen) return;
    isFilterOpen = false;
    renderDrawer();
    table.focus();
  };

  const reopenDirectory = async (): Promise<void> => {
    await openStockItemDirectory(container, {
      ...options,
      companyId,
      companyName,
      initialFilter: filter,
    });
  };

  const openCreateForm = async (): Promise<void> => {
    destroy();
    await openStockItemMasterForm(container, {
      ...options,
      companyId,
      companyName,
      onSaved: () => void reopenDirectory(),
      onClose: () => void reopenDirectory(),
    });
  };

  const openAlterForm = async (row: AnkeStockItemDirectoryRow): Promise<void> => {
    destroy();
    await openStockItemMasterForm(container, {
      ...options,
      companyId,
      companyName,
      itemId: row.id,
      onSaved: () => void reopenDirectory(),
      onClose: () => void reopenDirectory(),
    });
  };

  const handleDeleteActive = async (row: AnkeStockItemDirectoryRow): Promise<void> => {
    const res = await deleteStockItemMaster(companyId, row.id, options);
    if (res.success) {
      await refresh();
      table.focus();
    }
  };

  const onSearchInput = () => {
    filter = { ...filter, query: searchEl.value };
    applyFilter(true);
  };
  searchEl.addEventListener('input', onSearchInput);

  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement | null;
    const btn = t?.closest<HTMLElement>('[data-stk-dir-btn]');
    if (btn?.dataset.stkDirBtn === 'filter') openFilterDrawer();
    else if (btn?.dataset.stkDirBtn === 'create') void openCreateForm();
    else if (btn?.dataset.stkDirBtn === 'reset') {
      filter = { ...DEFAULT_STOCK_ITEM_FILTER };
      searchEl.value = '';
      renderDrawer();
      applyFilter(true);
    } else if (t?.closest('[data-stk-dir-close-filter="1"]')) {
      closeFilterDrawer();
    } else if (t?.closest('[data-stk-dir-reset="1"]')) {
      filter = { ...DEFAULT_STOCK_ITEM_FILTER };
      searchEl.value = '';
      renderDrawer();
      applyFilter(true);
    }
  };
  mainEl.addEventListener('click', onClick);

  const onDrawerChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement | null;
    const key = el?.dataset.stkDirFilter;
    if (!key || !el) return;
    if (key === 'query') {
      filter = { ...filter, query: el.value };
      searchEl.value = el.value;
    } else if (key === 'stockGroupId') {
      filter = { ...filter, stockGroupId: el.value };
    } else if (key === 'lowStockOnly') {
      filter = { ...filter, lowStockOnly: el.value === 'true' };
    } else if (key === 'gstRate') {
      filter = {
        ...filter,
        gstRate: el.value === 'ALL' ? 'ALL' : normalizeGstRateValue(el.value),
      };
    }
    applyFilter(true);
  };
  drawerHost.addEventListener('change', onDrawerChange);

  const keyboard = attachUniversalAnkeKeyboard(rootEl, {
    onFilter: () => (isFilterOpen ? closeFilterDrawer() : openFilterDrawer()),
    onCreateMaster: () => void openCreateForm(),
    onAlter: () => {
      const active = table.getActiveItem();
      if (active) void openAlterForm(active);
    },
    onEscape: () => {
      if (isFilterOpen) closeFilterDrawer();
      else options.onClose?.();
    },
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    const t = e.target as HTMLElement | null;
    const isInput = Boolean(
      t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')
    );
    if (isInput) return;

    if (e.key === 'Delete') {
      const active = table.getActiveItem();
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
      void handleDeleteActive(active);
    } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      filter = { ...filter, lowStockOnly: !filter.lowStockOnly };
      applyFilter(true);
    }
  };
  rootEl.addEventListener('keydown', onKeyDown);

  await refresh();
  if (filteredRows.length > 0) table.focus();
  else searchEl.focus();

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    searchEl.removeEventListener('input', onSearchInput);
    mainEl.removeEventListener('click', onClick);
    drawerHost.removeEventListener('change', onDrawerChange);
    rootEl.removeEventListener('keydown', onKeyDown);
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  }

  return {
    shell,
    keyboard,
    table,
    refresh,
    getItems: () => allRows,
    getFilteredItems: () => filteredRows,
    setFilter: (patch) => {
      filter = { ...filter, ...patch };
      searchEl.value = filter.query;
      renderDrawer();
      applyFilter(true);
    },
    openFilterDrawer,
    closeFilterDrawer,
    destroy,
  };
}
