/**
 * ANKE CLOUD OS — F11: COMPANY FEATURES MASTER CONTROL SCREEN
 * Complete Master Configuration: Accounting & Operations, Inventory & Valuation,
 * Taxation & Statutory, and Security & Audit Governance.
 * Strictly enforces Rules 1, 2, 3, 8, 10, 13, 16, 17, 31, 40, 41, 48, 53, 54, 62, 65, 66, 67, 73, 75, 91, and 100.
 *
 * Capabilities:
 * 1. Full-width 60-30-10 Matte Ivory `F11: Company Features` screen (`openF11CompanyFeatures`)
 *    wired to `attachUniversalAnkeKeyboard` (`↑`/`↓`, `Enter`, `Ctrl+A` Save, `Esc` Step Back)
 *    with deterministic first-toggle auto-focus and encrypted `company.anke` persistence.
 * 2. Four Keyboard-Navigable Master Sections (12 Boolean Toggles + Stock Valuation Method):
 *    - Accounting & Operations: `enableBillWiseDetails` (default Yes), `enableCostCenters` (default No)
 *    - Inventory & Valuation: `enableMultiGodown` (default No), `enableBatchExpiry` (default No),
 *      `stockValuationMethod` (`FIFO` | `WEIGHTED_AVERAGE`, default `FIFO`)
 *    - Taxation & Statutory: `enableGST`, `enableGujaratVAT`, `enableTDS`, `enableTCS`,
 *      `enableEWayBill`, `enableEInvoice` (with inline sub-options & multi-state GSTIN branches)
 *    - Security & Audit Governance: `enableMakerChecker` (default No), `enableEditLog` (default Yes)
 * 3. Central O(1) Feature-Gate Helpers (`getActiveCompanyFeatureFlags`, `isFeatureEnabled`,
 *    `getCompanyFeatureConfig`, `getStockValuationMethod`) so every voucher, master, and report
 *    screen dynamically hides disabled sections cleanly.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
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
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  INDIAN_GST_STATES,
  findIndianGstState,
  getActiveCompanyContext,
  validateGstinChecksum,
} from './company-manager';

// ============================================================================
// Types & Constants
// ============================================================================

export type AnkeGstRegistrationType = 'Regular' | 'Composition' | 'Unregistered';

export type AnkeTdsSectionCode =
  | '194C'
  | '194J'
  | '194I'
  | '194H'
  | '194A'
  | '194Q'
  | '194O'
  | '192';

export interface AnkeTdsSectionOption {
  code: AnkeTdsSectionCode;
  label: string;
}

export const ANKE_TDS_SECTION_OPTIONS: readonly AnkeTdsSectionOption[] = [
  { code: '194C', label: '194C — Payments to Contractors & Sub-Contractors' },
  { code: '194J', label: '194J — Professional & Technical Services' },
  { code: '194I', label: '194I — Rent (Plant, Machinery, Land or Building)' },
  { code: '194H', label: '194H — Commission or Brokerage' },
  { code: '194A', label: '194A — Interest other than Interest on Securities' },
  { code: '194Q', label: '194Q — Purchase of Goods' },
  { code: '194O', label: '194O — E-Commerce Participants' },
  { code: '192', label: '192 — Payment of Salaries' },
];

export const ANKE_GST_REGISTRATION_TYPES: readonly AnkeGstRegistrationType[] = [
  'Regular',
  'Composition',
  'Unregistered',
];

export const DEFAULT_EWAY_BILL_THRESHOLD = 50000;

export type AnkeStockValuationMethod = 'FIFO' | 'WEIGHTED_AVERAGE';

export interface AnkeStockValuationOption {
  value: AnkeStockValuationMethod;
  label: string;
}

export const ANKE_STOCK_VALUATION_METHODS: readonly AnkeStockValuationOption[] = [
  { value: 'FIFO', label: 'FIFO — First In, First Out' },
  { value: 'WEIGHTED_AVERAGE', label: 'WEIGHTED_AVERAGE — Weighted Average Cost' },
];

export interface AnkeMultiStateGstinBranch {
  id: string;
  stateCode: string;
  stateName: string;
  gstin: string;
  branchName: string;
  invoicePrefix?: string;
}

export type AnkeStatutoryFeatureKey =
  | 'enableGST'
  | 'enableGujaratVAT'
  | 'enableTDS'
  | 'enableTCS'
  | 'enableEWayBill'
  | 'enableEInvoice';

export type AnkeOperationalFeatureKey =
  | 'enableBillWiseDetails'
  | 'enableCostCenters'
  | 'enableMultiGodown'
  | 'enableBatchExpiry'
  | 'enableMakerChecker'
  | 'enableEditLog';

export type AnkeFeatureKey = AnkeOperationalFeatureKey | AnkeStatutoryFeatureKey;

export const ALL_ANKE_FEATURE_KEYS: readonly AnkeFeatureKey[] = [
  'enableBillWiseDetails',
  'enableCostCenters',
  'enableMultiGodown',
  'enableBatchExpiry',
  'enableGST',
  'enableGujaratVAT',
  'enableTDS',
  'enableTCS',
  'enableEWayBill',
  'enableEInvoice',
  'enableMakerChecker',
  'enableEditLog',
];

export interface AnkeF11FeatureConfig {
  // --- Section 1: Accounting & Operations ---
  /** Master toggle: Bill-by-bill tracking (New Ref, Agst Ref, Advance, On Account) (Rule 31). */
  enableBillWiseDetails: boolean;
  /** Master toggle: Cost category & cost center allocation on income/expense vouchers (Rule 41). */
  enableCostCenters: boolean;

  // --- Section 2: Inventory & Valuation ---
  /** Master toggle: Multi-warehouse / branch godown stock tracking & transfers (Rule 40). */
  enableMultiGodown: boolean;
  /** Master toggle: Batch numbers, manufacturing dates & expiry alerts (Rule 40). */
  enableBatchExpiry: boolean;
  /** Company-wide default closing stock valuation method (Rule 10). */
  stockValuationMethod: AnkeStockValuationMethod;

  // --- Section 3: Taxation & Statutory ---
  /** Master toggle: Goods and Services Tax (Rule 13 & Rule 73). */
  enableGST: boolean;
  /** GST registration category when `enableGST` is Yes. */
  gstRegistrationType: AnkeGstRegistrationType;
  /** Primary 15-character GSTIN validated via Mod-36 checksum. */
  primaryGstin: string;
  /** Additional Multi-State GSTIN branches (Rule 75). */
  multiStateGstins: AnkeMultiStateGstinBranch[];
  /** Master toggle: Gujarat VAT rates & Form 201 tracking for non-GST/petroleum goods. */
  enableGujaratVAT: boolean;
  /** Master toggle: Tax Deducted at Source (Rule 54). */
  enableTDS: boolean;
  /** 10-character Company TAN (e.g., AHMA12345B) shown when `enableTDS` is Yes. */
  companyTan: string;
  /** Default TDS section applied on qualifying vendor bills/payments. */
  defaultTdsSection: AnkeTdsSectionCode;
  /** Master toggle: Section 206C Tax Collected at Source (Rule 54). */
  enableTCS: boolean;
  /** Master toggle: E-Way Bill Part-A / Part-B threshold engine (Rule 53). */
  enableEWayBill: boolean;
  /** Configurable invoice value threshold in ₹ (default ₹50,000). */
  eWayBillThreshold: number;
  /** Master toggle: NIC E-Invoice IRN & signed QR readiness checks on B2B invoices (Rule 53). */
  enableEInvoice: boolean;

  // --- Section 4: Security & Audit Governance ---
  /** Master toggle: Owner/supervisor approval gate before junior staff entries finalize (Rule 62). */
  enableMakerChecker: boolean;
  /** Master toggle: Tamper-proof before/after revision logs inside `edit_log.anke` (Rule 48). */
  enableEditLog: boolean;
}

export const DEFAULT_ANKE_F11_FEATURE_CONFIG: Readonly<AnkeF11FeatureConfig> = {
  enableBillWiseDetails: true,
  enableCostCenters: false,
  enableMultiGodown: false,
  enableBatchExpiry: false,
  stockValuationMethod: 'FIFO',
  enableGST: true,
  gstRegistrationType: 'Regular',
  primaryGstin: '',
  multiStateGstins: [],
  enableGujaratVAT: false,
  enableTDS: false,
  companyTan: '',
  defaultTdsSection: '194C',
  enableTCS: false,
  enableEWayBill: true,
  eWayBillThreshold: DEFAULT_EWAY_BILL_THRESHOLD,
  enableEInvoice: false,
  enableMakerChecker: false,
  enableEditLog: true,
};

export interface F11ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface F11StorageOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
}

export interface OpenF11CompanyFeaturesOptions extends F11StorageOptions {
  companyId?: string;
  companyName?: string;
  initialConfig?: Partial<AnkeF11FeatureConfig>;
  onSaved?: (config: AnkeF11FeatureConfig, companyId: string) => void;
  onCancel?: () => void;
}

export interface AnkeF11FeaturesHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeF11FeatureConfig;
  destroy: () => void;
}

// ============================================================================
// Normalization & Statutory Validators (Rules 13, 53, 54, 73, 75, 91)
// ============================================================================

const VALID_TDS_CODES = new Set<string>(ANKE_TDS_SECTION_OPTIONS.map((o) => o.code));

export function validateTanFormat(tan: string): boolean {
  const normalized = String(tan || '').trim().toUpperCase();
  if (!normalized) return true;
  return /^[A-Z]{4}[0-9]{5}[A-Z]$/.test(normalized);
}

function normalizeRegistrationType(val: unknown): AnkeGstRegistrationType {
  if (val === 'Composition' || val === 'Unregistered' || val === 'Regular') {
    return val;
  }
  return DEFAULT_ANKE_F11_FEATURE_CONFIG.gstRegistrationType;
}

function normalizeTdsSection(val: unknown): AnkeTdsSectionCode {
  const clean = String(val || '').trim().toUpperCase();
  if (VALID_TDS_CODES.has(clean)) {
    return clean as AnkeTdsSectionCode;
  }
  return DEFAULT_ANKE_F11_FEATURE_CONFIG.defaultTdsSection;
}

function normalizeThreshold(val: unknown): number {
  const parsed = Number(val);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_EWAY_BILL_THRESHOLD;
  }
  return Math.round(parsed);
}

function normalizeBranches(raw: unknown): AnkeMultiStateGstinBranch[] {
  if (!Array.isArray(raw)) return [];
  const out: AnkeMultiStateGstinBranch[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const gstin = String(rec.gstin ?? '').trim().toUpperCase();
    const state =
      findIndianGstState(String(rec.stateCode ?? '')) ||
      findIndianGstState(gstin.slice(0, 2)) ||
      findIndianGstState(String(rec.stateName ?? ''));
    out.push({
      id: String(rec.id || `BR_${i + 1}`),
      stateCode: state?.code ?? String(rec.stateCode ?? '').trim(),
      stateName: state?.name ?? String(rec.stateName ?? '').trim(),
      gstin,
      branchName: String(rec.branchName ?? '').trim(),
      invoicePrefix: String(rec.invoicePrefix ?? '').trim(),
    });
  }
  return out;
}

function normalizeStockValuationMethod(val: unknown): AnkeStockValuationMethod {
  const clean = String(val || '').trim().toUpperCase();
  if (clean === 'WEIGHTED_AVERAGE') {
    return 'WEIGHTED_AVERAGE';
  }
  return 'FIFO';
}

export function normalizeF11FeatureConfig(
  raw?: Partial<Record<keyof AnkeF11FeatureConfig, unknown>> | null
): AnkeF11FeatureConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enableBillWiseDetails:
      typeof src.enableBillWiseDetails === 'boolean'
        ? src.enableBillWiseDetails
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableBillWiseDetails,
    enableCostCenters:
      typeof src.enableCostCenters === 'boolean'
        ? src.enableCostCenters
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableCostCenters,
    enableMultiGodown:
      typeof src.enableMultiGodown === 'boolean'
        ? src.enableMultiGodown
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableMultiGodown,
    enableBatchExpiry:
      typeof src.enableBatchExpiry === 'boolean'
        ? src.enableBatchExpiry
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableBatchExpiry,
    stockValuationMethod: normalizeStockValuationMethod(src.stockValuationMethod),
    enableGST:
      typeof src.enableGST === 'boolean'
        ? src.enableGST
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableGST,
    gstRegistrationType: normalizeRegistrationType(src.gstRegistrationType),
    primaryGstin: String(src.primaryGstin ?? '').trim().toUpperCase(),
    multiStateGstins: normalizeBranches(src.multiStateGstins),
    enableGujaratVAT:
      typeof src.enableGujaratVAT === 'boolean'
        ? src.enableGujaratVAT
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableGujaratVAT,
    enableTDS:
      typeof src.enableTDS === 'boolean'
        ? src.enableTDS
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableTDS,
    companyTan: String(src.companyTan ?? '').trim().toUpperCase(),
    defaultTdsSection: normalizeTdsSection(src.defaultTdsSection),
    enableTCS:
      typeof src.enableTCS === 'boolean'
        ? src.enableTCS
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableTCS,
    enableEWayBill:
      typeof src.enableEWayBill === 'boolean'
        ? src.enableEWayBill
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableEWayBill,
    eWayBillThreshold: normalizeThreshold(src.eWayBillThreshold),
    enableEInvoice:
      typeof src.enableEInvoice === 'boolean'
        ? src.enableEInvoice
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableEInvoice,
    enableMakerChecker:
      typeof src.enableMakerChecker === 'boolean'
        ? src.enableMakerChecker
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableMakerChecker,
    enableEditLog:
      typeof src.enableEditLog === 'boolean'
        ? src.enableEditLog
        : DEFAULT_ANKE_F11_FEATURE_CONFIG.enableEditLog,
  };
}

export function validateF11FeatureConfig(config: AnkeF11FeatureConfig): F11ValidationResult {
  const errors: Record<string, string> = {};

  if (config.enableGST) {
    if (config.primaryGstin) {
      const primaryCheck = validateGstinChecksum(config.primaryGstin);
      if (!primaryCheck.valid) {
        errors.primaryGstin = primaryCheck.error || 'Primary GSTIN is invalid.';
      }
    }

    const seenGstins = new Set<string>();
    if (config.primaryGstin) seenGstins.add(config.primaryGstin.toUpperCase());

    config.multiStateGstins.forEach((branch, idx) => {
      if (!branch.gstin) return;
      const check = validateGstinChecksum(branch.gstin);
      if (!check.valid) {
        errors[`branch_${idx}`] = `Branch #${idx + 1}: ${check.error || 'Invalid GSTIN.'}`;
        return;
      }
      if (branch.stateCode && check.stateCode && branch.stateCode !== check.stateCode) {
        errors[`branch_${idx}`] = `Branch #${idx + 1}: GSTIN state code (${check.stateCode}) does not match selected state (${branch.stateCode}).`;
        return;
      }
      if (seenGstins.has(check.normalized)) {
        errors[`branch_${idx}`] = `Branch #${idx + 1}: Duplicate GSTIN (${check.normalized}).`;
        return;
      }
      seenGstins.add(check.normalized);
    });
  }

  if (config.enableTDS && config.companyTan && !validateTanFormat(config.companyTan)) {
    errors.companyTan = 'Company TAN must follow the 10-character format (e.g., AHMA12345B).';
  }

  if (config.enableEWayBill && (!Number.isFinite(config.eWayBillThreshold) || config.eWayBillThreshold < 0)) {
    errors.eWayBillThreshold = 'E-Way Bill threshold must be a non-negative amount.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

// ============================================================================
// 3. Central Feature-Gate Cache & Encrypted Vault Persistence (Rules 8, 17, 67)
// ============================================================================

const featureConfigByCompany = new Map<string, AnkeF11FeatureConfig>();

function cloneConfig(cfg: AnkeF11FeatureConfig): AnkeF11FeatureConfig {
  return {
    ...cfg,
    multiStateGstins: cfg.multiStateGstins.map((b) => ({ ...b })),
  };
}

export function setCompanyFeatureConfigCache(
  companyId: string,
  config: Partial<AnkeF11FeatureConfig>
): AnkeF11FeatureConfig {
  const safeId = normalizeCompanyId(companyId);
  const normalized = normalizeF11FeatureConfig(config);
  featureConfigByCompany.set(safeId, normalized);
  return cloneConfig(normalized);
}

export function clearCompanyFeatureConfigCache(companyId?: string): void {
  if (!companyId) {
    featureConfigByCompany.clear();
    return;
  }
  featureConfigByCompany.delete(normalizeCompanyId(companyId));
}

/**
 * Synchronous O(1) lookup returning the full `F11` statutory configuration for `companyId`
 * (falling back cleanly to `DEFAULT_ANKE_F11_FEATURE_CONFIG` if not yet customized).
 */
export function getCompanyFeatureConfig(companyId: string): AnkeF11FeatureConfig {
  const safeId = normalizeCompanyId(companyId);
  const cached = featureConfigByCompany.get(safeId);
  return cloneConfig(cached ?? (DEFAULT_ANKE_F11_FEATURE_CONFIG as AnkeF11FeatureConfig));
}

/**
 * Central Feature-Gate Helper (Rule 8): returns the active company's F11 statutory feature flags.
 * Uses explicit `companyId` when provided, or resolves the active company context automatically.
 */
export function getActiveCompanyFeatureFlags(companyId?: string): AnkeF11FeatureConfig {
  const targetId = companyId || getActiveCompanyContext()?.companyId || 'CMP_10001';
  return getCompanyFeatureConfig(targetId);
}

/**
 * Central Boolean Feature-Gate Helper (Rule 8): allows any voucher, master, inventory, or report
 * screen to check `isFeatureEnabled(companyId, featureKey)` across all 12 `F11` toggles in O(1)
 * time and hide disabled sections cleanly.
 */
export function isFeatureEnabled(
  companyId: string,
  featureKey: AnkeFeatureKey
): boolean {
  const cfg = getCompanyFeatureConfig(companyId);
  return Boolean(cfg[featureKey]);
}

/**
 * Returns the active company's configured closing stock valuation method (`FIFO` or `WEIGHTED_AVERAGE`).
 */
export function getStockValuationMethod(companyId: string): AnkeStockValuationMethod {
  return getCompanyFeatureConfig(companyId).stockValuationMethod;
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

/**
 * Loads and decrypts all `F11` features (Accounting, Inventory, Taxation, Governance) from
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/company.anke` and hydrates the central O(1) feature-gate cache.
 */
export async function loadCompanyFeatureConfig(
  companyId: string,
  options: F11StorageOptions = {}
): Promise<AnkeF11FeatureConfig> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const existing = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const savedRaw = (existing?.companyFeatures ?? existing?.statutoryFeatures) as
    | Partial<AnkeF11FeatureConfig>
    | undefined;
  const normalized = normalizeF11FeatureConfig({
    ...(savedRaw ?? {}),
    enableBillWiseDetails:
      savedRaw?.enableBillWiseDetails !== undefined
        ? savedRaw.enableBillWiseDetails
        : existing?.features?.enableBillByBill ??
          DEFAULT_ANKE_F11_FEATURE_CONFIG.enableBillWiseDetails,
    enableCostCenters:
      savedRaw?.enableCostCenters !== undefined
        ? savedRaw.enableCostCenters
        : existing?.features?.enableCostCenters ??
          DEFAULT_ANKE_F11_FEATURE_CONFIG.enableCostCenters,
    enableMultiGodown:
      savedRaw?.enableMultiGodown !== undefined
        ? savedRaw.enableMultiGodown
        : existing?.features?.enableMultiGodown ??
          DEFAULT_ANKE_F11_FEATURE_CONFIG.enableMultiGodown,
    enableBatchExpiry:
      savedRaw?.enableBatchExpiry !== undefined
        ? savedRaw.enableBatchExpiry
        : existing?.features?.enableBatchExpiry ??
          DEFAULT_ANKE_F11_FEATURE_CONFIG.enableBatchExpiry,
    enableGST:
      savedRaw?.enableGST !== undefined
        ? savedRaw.enableGST
        : existing?.features?.enableGst ?? DEFAULT_ANKE_F11_FEATURE_CONFIG.enableGST,
    primaryGstin:
      savedRaw?.primaryGstin !== undefined
        ? savedRaw.primaryGstin
        : existing?.gstin ?? '',
  });

  featureConfigByCompany.set(safeId, normalized);
  return cloneConfig(normalized);
}

/**
 * Validates and persists all 12 boolean `F11` toggles, `stockValuationMethod`, and statutory
 * sub-options inside the active company's AES-256 encrypted `company.anke` vault partition
 * (`Anke_Cloud_OS_Vault/CMP_XXXXX/company.anke` — Rules 8, 17, 67).
 */
export async function saveCompanyFeatureConfig(
  companyId: string,
  config: Partial<AnkeF11FeatureConfig>,
  options: F11StorageOptions = {}
): Promise<AnkeF11FeatureConfig> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const existing = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const prev = normalizeF11FeatureConfig(
    (existing?.companyFeatures ?? existing?.statutoryFeatures) as
      | Partial<AnkeF11FeatureConfig>
      | undefined
  );
  const merged = normalizeF11FeatureConfig({
    ...prev,
    ...config,
  });

  const validation = validateF11FeatureConfig(merged);
  if (!validation.valid) {
    const firstMsg = Object.values(validation.errors)[0] || 'Invalid F11 company feature settings.';
    throw new Error(firstMsg);
  }

  const baseFile = existing ?? buildFallbackCompanyFile(safeId);
  const nextCompanyFile: AnkeCompanyFile = {
    ...baseFile,
    companyId: safeId,
    gstin: merged.enableGST ? merged.primaryGstin || baseFile.gstin : baseFile.gstin,
    features: {
      ...(baseFile.features ?? DEFAULT_COMPANY_FEATURES),
      enableGst: merged.enableGST,
      enableBillByBill: merged.enableBillWiseDetails,
      enableCostCenters: merged.enableCostCenters,
      enableMultiGodown: merged.enableMultiGodown,
      enableBatchExpiry: merged.enableBatchExpiry,
      enableTdsTcs: merged.enableTDS || merged.enableTCS,
    },
    companyFeatures: merged,
    statutoryFeatures: merged,
    updatedAt: new Date().toISOString(),
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  featureConfigByCompany.set(safeId, merged);

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('anke:f11-features-updated', {
        detail: { companyId: safeId, features: cloneConfig(merged) },
      })
    );
  }

  return cloneConfig(merged);
}

// ============================================================================
// 1 & 2. F11: Company Features Full-Width UI Renderer & Controller
// ============================================================================

function renderBranchRowsHtml(branches: readonly AnkeMultiStateGstinBranch[]): string {
  if (branches.length === 0) {
    return `<div class="anke-f11-branch-empty">No additional Multi-State GSTIN branches configured. Click "+ Add Branch GSTIN" to isolate another state registration (Rule 75).</div>`;
  }

  return branches
    .map((branch, idx) => {
      const stateOpts = INDIAN_GST_STATES.map((st) => {
        const sel = st.code === branch.stateCode ? ' selected' : '';
        return `<option value="${escapeAnkeHtml(st.code)}"${sel}>${escapeAnkeHtml(st.code)} - ${escapeAnkeHtml(st.name)}</option>`;
      }).join('');

      return `
        <div class="anke-f11-branch-row" data-f11-branch-idx="${idx}">
          <select
            class="anke-select"
            data-f11-branch-field="stateCode"
            data-f11-branch-idx="${idx}"
            aria-label="Branch ${idx + 1} State"
          >
            ${stateOpts}
          </select>
          <input
            type="text"
            class="anke-input"
            data-f11-branch-field="branchName"
            data-f11-branch-idx="${idx}"
            value="${escapeAnkeHtml(branch.branchName)}"
            placeholder="Branch Name (e.g., Mumbai Depot)"
          />
          <input
            type="text"
            maxlength="15"
            class="anke-input"
            data-f11-branch-field="gstin"
            data-f11-branch-idx="${idx}"
            value="${escapeAnkeHtml(branch.gstin)}"
            placeholder="15-Char Branch GSTIN"
          />
          <input
            type="text"
            class="anke-input"
            data-f11-branch-field="invoicePrefix"
            data-f11-branch-idx="${idx}"
            value="${escapeAnkeHtml(branch.invoicePrefix || '')}"
            placeholder="Prefix (MH/)"
          />
          <button
            type="button"
            class="anke-btn anke-btn-sm"
            data-f11-remove-branch="${idx}"
            aria-label="Remove branch ${idx + 1}"
          >Remove</button>
        </div>
      `;
    })
    .join('');
}

export function renderF11CompanyFeaturesHtml(
  config: AnkeF11FeatureConfig,
  options: { companyId?: string; companyName?: string } = {}
): string {
  const safeId = escapeAnkeHtml(options.companyId || 'CMP_10001');
  const safeName = escapeAnkeHtml(options.companyName || options.companyId || 'Active Company');

  const valuationOpts = ANKE_STOCK_VALUATION_METHODS.map(
    (opt) =>
      `<option value="${escapeAnkeHtml(opt.value)}"${config.stockValuationMethod === opt.value ? ' selected' : ''}>${escapeAnkeHtml(opt.label)}</option>`
  ).join('');

  const regOpts = ANKE_GST_REGISTRATION_TYPES.map(
    (rt) =>
      `<option value="${escapeAnkeHtml(rt)}"${config.gstRegistrationType === rt ? ' selected' : ''}>${escapeAnkeHtml(rt)}</option>`
  ).join('');

  const tdsOpts = ANKE_TDS_SECTION_OPTIONS.map(
    (opt) =>
      `<option value="${escapeAnkeHtml(opt.code)}"${config.defaultTdsSection === opt.code ? ' selected' : ''}>${escapeAnkeHtml(opt.label)}</option>`
  ).join('');

  return `
    <form class="anke-f11-wrap" data-anke-f11-form="1" autocomplete="off">
      <div class="anke-f11-banner">
        <div>
          <h2 class="anke-f11-title">F11: Company Features — Master Configuration</h2>
          <div class="anke-f11-subtitle">
            Company: <strong>${safeName}</strong> (<code>${safeId}</code>) · Stored encrypted in <code>company.anke</code>
          </div>
        </div>
        <div class="anke-cm-hint">
          Disabled features hide their operational, inventory, statutory, and governance fields cleanly across all screens (Rule 8).
        </div>
      </div>

      <!-- SECTION 1: Accounting & Operations -->
      <section class="anke-f11-card" id="f11-sec-accounting" data-f11-group="accounting">
        <div class="anke-f11-card-head">
          <span>1. Accounting &amp; Operations</span>
          <span>Yes / No</span>
        </div>

        <!-- enableBillWiseDetails -->
        <div class="anke-f11-row" data-f11-section="enableBillWiseDetails">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableBillWiseDetails">Enable Bill-Wise Details</label>
              <div class="anke-f11-row-desc">Track invoice references (New Ref, Agst Ref, Advance, On Account) on party ledgers and vouchers (Rule 31).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableBillWiseDetails" class="anke-select" data-f11-toggle="enableBillWiseDetails" data-anke-row="1">
                <option value="true"${config.enableBillWiseDetails ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableBillWiseDetails ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- enableCostCenters -->
        <div class="anke-f11-row" data-f11-section="enableCostCenters">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableCostCenters">Enable Cost Centers &amp; Cost Categories</label>
              <div class="anke-f11-row-desc">Allocate income and expense vouchers across projects, departments, or branch cost centers (Rule 41).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableCostCenters" class="anke-select" data-f11-toggle="enableCostCenters" data-anke-row="2">
                <option value="true"${config.enableCostCenters ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableCostCenters ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 2: Inventory & Valuation -->
      <section class="anke-f11-card" id="f11-sec-inventory" data-f11-group="inventory">
        <div class="anke-f11-card-head">
          <span>2. Inventory &amp; Valuation</span>
          <span>Toggle / Method</span>
        </div>

        <!-- enableMultiGodown -->
        <div class="anke-f11-row" data-f11-section="enableMultiGodown">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableMultiGodown">Enable Multi-Godown / Multi-Warehouse Tracking</label>
              <div class="anke-f11-row-desc">Track stock balances across multiple warehouses, sites, or depots with stock journal transfers (Rule 40).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableMultiGodown" class="anke-select" data-f11-toggle="enableMultiGodown" data-anke-row="3">
                <option value="true"${config.enableMultiGodown ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableMultiGodown ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- enableBatchExpiry -->
        <div class="anke-f11-row" data-f11-section="enableBatchExpiry">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableBatchExpiry">Enable Batch-Wise &amp; Expiry Date Tracking</label>
              <div class="anke-f11-row-desc">Capture lot/batch numbers, manufacturing dates, and near-expiry alerts for pharma, FMCG, and chemicals (Rule 40).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableBatchExpiry" class="anke-select" data-f11-toggle="enableBatchExpiry" data-anke-row="4">
                <option value="true"${config.enableBatchExpiry ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableBatchExpiry ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- stockValuationMethod -->
        <div class="anke-f11-row" data-f11-section="stockValuationMethod">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-stockValuationMethod">Default Stock Valuation Method</label>
              <div class="anke-f11-row-desc">Company-wide default closing stock valuation formula for Trading &amp; Profit &amp; Loss reports (Rule 10).</div>
            </div>
            <div class="anke-f11-toggle-wrap anke-f11-toggle-wrap--wide">
              <select id="anke-f11-stockValuationMethod" class="anke-select" data-f11-field="stockValuationMethod" data-anke-row="5">
                ${valuationOpts}
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 3: Taxation & Statutory -->
      <section class="anke-f11-card" id="f11-sec-statutory" data-f11-group="statutory">
        <div class="anke-f11-card-head">
          <span>3. Taxation &amp; Statutory</span>
          <span>Yes / No</span>
        </div>

        <!-- enableGST -->
        <div class="anke-f11-row" data-f11-section="enableGST">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableGST">Enable Goods and Services Tax (GST)</label>
              <div class="anke-f11-row-desc">Enable CGST, SGST, IGST auto-detection, HSN/SAC tax summaries, and GST return exports (Rules 13, 73, 75).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableGST" class="anke-select" data-f11-toggle="enableGST" data-anke-row="6">
                <option value="true"${config.enableGST ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableGST ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>

          <div class="anke-f11-subpanel${config.enableGST ? '' : ' is-hidden'}" data-f11-subpanel="enableGST">
            <div class="anke-f11-subgrid">
              <div class="anke-cm-field">
                <label class="anke-cm-label" for="anke-f11-gstRegistrationType">Registration Type</label>
                <select id="anke-f11-gstRegistrationType" class="anke-select" data-f11-field="gstRegistrationType" data-anke-row="7">
                  ${regOpts}
                </select>
              </div>
              <div class="anke-cm-field">
                <label class="anke-cm-label" for="anke-f11-primaryGstin">Primary GSTIN (15-Char Checksum Verified)</label>
                <input
                  id="anke-f11-primaryGstin"
                  type="text"
                  maxlength="15"
                  class="anke-input"
                  data-f11-field="primaryGstin"
                  data-anke-row="7"
                  value="${escapeAnkeHtml(config.primaryGstin)}"
                  placeholder="e.g., 24AABCM1234F1Z2"
                />
                <span class="anke-cm-hint" data-f11-gstin-hint="1">Mod-36 checksum validated automatically.</span>
              </div>
            </div>

            <div class="anke-f11-branch-box">
              <div class="anke-f11-branch-head">
                <span>Multi-State GSTIN Branches (Rule 75)</span>
                <button type="button" class="anke-btn anke-btn-sm" data-f11-add-branch="1">+ Add Branch GSTIN</button>
              </div>
              <div class="anke-f11-branch-list" data-f11-branch-list="1">
                ${renderBranchRowsHtml(config.multiStateGstins)}
              </div>
            </div>
          </div>
        </div>

        <!-- enableGujaratVAT -->
        <div class="anke-f11-row" data-f11-section="enableGujaratVAT">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableGujaratVAT">Enable Gujarat VAT &amp; Form 201 Tracking</label>
              <div class="anke-f11-row-desc">Enable Gujarat Value Added Tax rates and Form 201 register tracking for non-GST / petroleum goods.</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableGujaratVAT" class="anke-select" data-f11-toggle="enableGujaratVAT" data-anke-row="8">
                <option value="true"${config.enableGujaratVAT ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableGujaratVAT ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- enableTDS -->
        <div class="anke-f11-row" data-f11-section="enableTDS">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableTDS">Enable Tax Deducted at Source (TDS)</label>
              <div class="anke-f11-row-desc">Enable section-wise TDS deduction checks and ITNS 281 challan tracking on qualifying vendor bills (Rule 54).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableTDS" class="anke-select" data-f11-toggle="enableTDS" data-anke-row="9">
                <option value="true"${config.enableTDS ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableTDS ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>

          <div class="anke-f11-subpanel${config.enableTDS ? '' : ' is-hidden'}" data-f11-subpanel="enableTDS">
            <div class="anke-f11-subgrid">
              <div class="anke-cm-field">
                <label class="anke-cm-label" for="anke-f11-companyTan">Company TAN (10-Character)</label>
                <input
                  id="anke-f11-companyTan"
                  type="text"
                  maxlength="10"
                  class="anke-input"
                  data-f11-field="companyTan"
                  data-anke-row="10"
                  value="${escapeAnkeHtml(config.companyTan)}"
                  placeholder="e.g., AHMA12345B"
                />
                <span class="anke-cm-hint" data-f11-tan-hint="1">Format: 4 Letters + 5 Digits + 1 Letter</span>
              </div>
              <div class="anke-cm-field">
                <label class="anke-cm-label" for="anke-f11-defaultTdsSection">Default TDS Section</label>
                <select id="anke-f11-defaultTdsSection" class="anke-select" data-f11-field="defaultTdsSection" data-anke-row="10">
                  ${tdsOpts}
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- enableTCS -->
        <div class="anke-f11-row" data-f11-section="enableTCS">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableTCS">Enable Tax Collected at Source (TCS — Section 206C)</label>
              <div class="anke-f11-row-desc">Enable Section 206C TCS collection fields on qualifying sales invoices and receipts (Rule 54).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableTCS" class="anke-select" data-f11-toggle="enableTCS" data-anke-row="11">
                <option value="true"${config.enableTCS ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableTCS ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- enableEWayBill -->
        <div class="anke-f11-row" data-f11-section="enableEWayBill">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableEWayBill">Enable E-Way Bill Compliance</label>
              <div class="anke-f11-row-desc">Trigger Part-A &amp; Part-B transporter/vehicle checks and NIC JSON export above threshold (Rule 53).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableEWayBill" class="anke-select" data-f11-toggle="enableEWayBill" data-anke-row="12">
                <option value="true"${config.enableEWayBill ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableEWayBill ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>

          <div class="anke-f11-subpanel${config.enableEWayBill ? '' : ' is-hidden'}" data-f11-subpanel="enableEWayBill">
            <div class="anke-f11-subgrid">
              <div class="anke-cm-field">
                <label class="anke-cm-label" for="anke-f11-eWayBillThreshold">Configurable Threshold Limit (₹)</label>
                <input
                  id="anke-f11-eWayBillThreshold"
                  type="text"
                  inputmode="decimal"
                  data-anke-math="1"
                  class="anke-input"
                  data-f11-field="eWayBillThreshold"
                  data-anke-row="13"
                  value="${escapeAnkeHtml(config.eWayBillThreshold)}"
                  placeholder="50000"
                />
                <span class="anke-cm-hint">Default statutory interstate threshold: ₹50,000 (supports inline arithmetic).</span>
              </div>
            </div>
          </div>
        </div>

        <!-- enableEInvoice -->
        <div class="anke-f11-row" data-f11-section="enableEInvoice">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableEInvoice">Enable E-Invoice (IRN &amp; Signed QR Readiness)</label>
              <div class="anke-f11-row-desc">Enable NIC E-Invoice JSON schema, IRN, Ack No., and signed QR code readiness checks on B2B invoices (Rule 53).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableEInvoice" class="anke-select" data-f11-toggle="enableEInvoice" data-anke-row="14">
                <option value="true"${config.enableEInvoice ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableEInvoice ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 4: Security & Audit Governance -->
      <section class="anke-f11-card" id="f11-sec-governance" data-f11-group="governance">
        <div class="anke-f11-card-head">
          <span>4. Security &amp; Audit Governance</span>
          <span>Yes / No</span>
        </div>

        <!-- enableMakerChecker -->
        <div class="anke-f11-row" data-f11-section="enableMakerChecker">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableMakerChecker">Enable Maker-Checker Approval Workflow</label>
              <div class="anke-f11-row-desc">Require owner or supervisor sign-off before vouchers entered by junior staff finalize into books (Rule 62).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableMakerChecker" class="anke-select" data-f11-toggle="enableMakerChecker" data-anke-row="15">
                <option value="true"${config.enableMakerChecker ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableMakerChecker ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>

        <!-- enableEditLog -->
        <div class="anke-f11-row" data-f11-section="enableEditLog">
          <div class="anke-f11-row-main">
            <div class="anke-f11-row-info">
              <label class="anke-f11-row-label" for="anke-f11-enableEditLog">Enable Tamper-Proof Audit Trail &amp; Edit Log</label>
              <div class="anke-f11-row-desc">Record immutable before/after diffs with timestamp and user stamp inside encrypted <code>edit_log.anke</code> (Rule 48).</div>
            </div>
            <div class="anke-f11-toggle-wrap">
              <select id="anke-f11-enableEditLog" class="anke-select" data-f11-toggle="enableEditLog" data-anke-row="16">
                <option value="true"${config.enableEditLog ? ' selected' : ''}>Yes</option>
                <option value="false"${!config.enableEditLog ? ' selected' : ''}>No</option>
              </select>
            </div>
          </div>
        </div>
      </section>
    </form>
  `;
}

/**
 * Mounts the full-width `F11: Company Features` Master Control Screen (Accounting & Operations,
 * Inventory & Valuation, Taxation & Statutory, Security & Audit Governance) inside `container`
 * using the 60-30-10 Matte Corporate Palette and Universal 4-Way Keyboard Engine.
 */
export function openF11CompanyFeatures(
  container: HTMLElement,
  options: OpenF11CompanyFeaturesOptions = {}
): AnkeF11FeaturesHandle {
  const vault = options.vault ?? ankeVaultEngine;
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  const draft = normalizeF11FeatureConfig({
    ...getCompanyFeatureConfig(companyId),
    ...(options.initialConfig ?? {}),
  });

  let saving = false;

  const jumpToSection = (sectionId: string, firstToggleKey: AnkeFeatureKey): void => {
    const secEl = shell.mainEl?.querySelector<HTMLElement>(`#${sectionId}`);
    secEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const firstEl = shell.mainEl?.querySelector<HTMLElement>(`[data-f11-toggle="${firstToggleKey}"]`);
    firstEl?.focus();
  };

  const shell = renderAnkeShell({
    container,
    screenBadge: 'F11: Features',
    screenTitle: 'Company Features',
    sidebarSections: [
      {
        title: 'F11 Configuration',
        items: [
          {
            id: 'f11-accounting',
            label: 'Accounting & Operations',
            shortcut: '1',
            active: true,
            onClick: () => jumpToSection('f11-sec-accounting', 'enableBillWiseDetails'),
          },
          {
            id: 'f11-inventory',
            label: 'Inventory & Valuation',
            shortcut: '2',
            onClick: () => jumpToSection('f11-sec-inventory', 'enableMultiGodown'),
          },
          {
            id: 'f11-statutory',
            label: 'Taxation & Statutory',
            shortcut: '3',
            onClick: () => jumpToSection('f11-sec-statutory', 'enableGST'),
          },
          {
            id: 'f11-governance',
            label: 'Security & Audit Governance',
            shortcut: '4',
            onClick: () => jumpToSection('f11-sec-governance', 'enableMakerChecker'),
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'f11-save',
        label: 'Accept & Save',
        shortcut: 'Ctrl+A',
        onClick: () => {
          void handleSave();
        },
      },
    ],
    mainHtml: renderF11CompanyFeaturesHtml(draft, { companyId, companyName }),
    footerLeftHtml:
      '<span><strong>↑↓</strong> Navigate · <strong>Enter</strong> Toggle/Advance · <strong>Ctrl+A</strong> Save · <strong>Esc</strong> Back</span>',
    footerActions: [
      {
        id: 'f11-cancel',
        label: 'Cancel',
        shortcut: 'Esc',
        onClick: () => options.onCancel?.(),
      },
      {
        id: 'f11-accept',
        label: 'Save Features',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => {
          void handleSave();
        },
      },
    ],
  });

  const mainEl = shell.mainEl!;
  const getToggleEl = (key: AnkeFeatureKey): HTMLSelectElement | null =>
    mainEl.querySelector<HTMLSelectElement>(`[data-f11-toggle="${key}"]`);

  const syncSubpanelVisibility = (): void => {
    const toggleKeys: AnkeStatutoryFeatureKey[] = ['enableGST', 'enableTDS', 'enableEWayBill'];
    for (const key of toggleKeys) {
      const panel = mainEl.querySelector<HTMLElement>(`[data-f11-subpanel="${key}"]`);
      if (panel) {
        panel.classList.toggle('is-hidden', !draft[key]);
      }
    }
  };

  const renderBranchesDom = (): void => {
    const listEl = mainEl.querySelector<HTMLElement>('[data-f11-branch-list="1"]');
    if (!listEl) return;
    listEl.innerHTML = renderBranchRowsHtml(draft.multiStateGstins);
  };

  const updateGstinHint = (): void => {
    const hintEl = mainEl.querySelector<HTMLElement>('[data-f11-gstin-hint="1"]');
    if (!hintEl) return;
    const val = draft.primaryGstin.trim().toUpperCase();
    if (!val) {
      hintEl.textContent = 'Mod-36 checksum validated automatically.';
      hintEl.className = 'anke-cm-hint';
      return;
    }
    const res = validateGstinChecksum(val);
    if (res.valid) {
      hintEl.textContent = `Valid GSTIN · ${res.stateCode} (${res.stateName}) · PAN ${res.pan}`;
      hintEl.className = 'anke-cm-hint is-valid';
    } else {
      hintEl.textContent = res.error || 'Invalid GSTIN.';
      hintEl.className = 'anke-cm-hint is-error';
    }
  };

  const updateTanHint = (): void => {
    const hintEl = mainEl.querySelector<HTMLElement>('[data-f11-tan-hint="1"]');
    if (!hintEl) return;
    const val = draft.companyTan.trim().toUpperCase();
    if (!val) {
      hintEl.textContent = 'Format: 4 Letters + 5 Digits + 1 Letter';
      hintEl.className = 'anke-cm-hint';
      return;
    }
    if (validateTanFormat(val)) {
      hintEl.textContent = `Valid TAN (${val})`;
      hintEl.className = 'anke-cm-hint is-valid';
    } else {
      hintEl.textContent = 'TAN must be 10 characters (e.g., AHMA12345B).';
      hintEl.className = 'anke-cm-hint is-error';
    }
  };

  const syncDomFromDraft = (): void => {
    for (const k of ALL_ANKE_FEATURE_KEYS) {
      const sel = getToggleEl(k);
      if (sel) sel.value = draft[k] ? 'true' : 'false';
    }
    const valEl = mainEl.querySelector<HTMLSelectElement>('[data-f11-field="stockValuationMethod"]');
    if (valEl) valEl.value = draft.stockValuationMethod;
    const regEl = mainEl.querySelector<HTMLSelectElement>('[data-f11-field="gstRegistrationType"]');
    if (regEl) regEl.value = draft.gstRegistrationType;
    const gstinEl = mainEl.querySelector<HTMLInputElement>('[data-f11-field="primaryGstin"]');
    if (gstinEl) gstinEl.value = draft.primaryGstin;
    const tanEl = mainEl.querySelector<HTMLInputElement>('[data-f11-field="companyTan"]');
    if (tanEl) tanEl.value = draft.companyTan;
    const tdsEl = mainEl.querySelector<HTMLSelectElement>('[data-f11-field="defaultTdsSection"]');
    if (tdsEl) tdsEl.value = draft.defaultTdsSection;
    const thrEl = mainEl.querySelector<HTMLInputElement>('[data-f11-field="eWayBillThreshold"]');
    if (thrEl) thrEl.value = String(draft.eWayBillThreshold);

    syncSubpanelVisibility();
    renderBranchesDom();
    updateGstinHint();
    updateTanHint();
  };

  const readDraft = (): AnkeF11FeatureConfig => normalizeF11FeatureConfig(draft);

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    const candidate = readDraft();
    const check = validateF11FeatureConfig(candidate);
    if (!check.valid) {
      showToast(Object.values(check.errors)[0] || 'Check F11 configuration fields.', 'error', 2600);
      return;
    }

    saving = true;
    try {
      const saved = await saveCompanyFeatureConfig(companyId, candidate, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      });
      showToast(`F11 Company Features saved (${companyId})`, 'success', 2000);
      options.onSaved?.(saved, companyId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save F11 features.', 'error', 2800);
    } finally {
      saving = false;
    }
  };

  // Delegate form changes & branch actions cleanly
  mainEl.addEventListener('change', (rawEvent: Event) => {
    const target = rawEvent.target as HTMLElement | null;
    if (!target) return;

    const toggleKey = target.getAttribute('data-f11-toggle') as AnkeFeatureKey | null;
    if (toggleKey && target instanceof HTMLSelectElement && ALL_ANKE_FEATURE_KEYS.includes(toggleKey)) {
      draft[toggleKey] = target.value === 'true';
      syncSubpanelVisibility();
      return;
    }

    const field = target.getAttribute('data-f11-field');
    if (field === 'stockValuationMethod' && target instanceof HTMLSelectElement) {
      draft.stockValuationMethod = normalizeStockValuationMethod(target.value);
    } else if (field === 'gstRegistrationType' && target instanceof HTMLSelectElement) {
      draft.gstRegistrationType = normalizeRegistrationType(target.value);
    } else if (field === 'defaultTdsSection' && target instanceof HTMLSelectElement) {
      draft.defaultTdsSection = normalizeTdsSection(target.value);
    } else if (field === 'eWayBillThreshold' && target instanceof HTMLInputElement) {
      draft.eWayBillThreshold = normalizeThreshold(target.value);
    }

    const branchField = target.getAttribute('data-f11-branch-field');
    const branchIdx = Number(target.getAttribute('data-f11-branch-idx'));
    if (branchField && Number.isInteger(branchIdx) && draft.multiStateGstins[branchIdx]) {
      const br = draft.multiStateGstins[branchIdx];
      if (branchField === 'stateCode' && target instanceof HTMLSelectElement) {
        const st = findIndianGstState(target.value);
        br.stateCode = st?.code ?? target.value;
        br.stateName = st?.name ?? '';
      }
    }
  });

  mainEl.addEventListener('input', (rawEvent: Event) => {
    const target = rawEvent.target as HTMLElement | null;
    if (!target) return;

    const field = target.getAttribute('data-f11-field');
    if (field === 'primaryGstin' && target instanceof HTMLInputElement) {
      draft.primaryGstin = target.value.trim().toUpperCase();
      updateGstinHint();
    } else if (field === 'companyTan' && target instanceof HTMLInputElement) {
      draft.companyTan = target.value.trim().toUpperCase();
      updateTanHint();
    } else if (field === 'eWayBillThreshold' && target instanceof HTMLInputElement) {
      const num = Number(target.value.replace(/,/g, ''));
      if (Number.isFinite(num) && num >= 0) {
        draft.eWayBillThreshold = Math.round(num);
      }
    }

    const branchField = target.getAttribute('data-f11-branch-field');
    const branchIdx = Number(target.getAttribute('data-f11-branch-idx'));
    if (branchField && Number.isInteger(branchIdx) && draft.multiStateGstins[branchIdx]) {
      const br = draft.multiStateGstins[branchIdx];
      if (branchField === 'branchName' && target instanceof HTMLInputElement) {
        br.branchName = target.value;
      } else if (branchField === 'gstin' && target instanceof HTMLInputElement) {
        br.gstin = target.value.trim().toUpperCase();
      } else if (branchField === 'invoicePrefix' && target instanceof HTMLInputElement) {
        br.invoicePrefix = target.value.trim();
      }
    }
  });

  mainEl.addEventListener('click', (rawEvent: Event) => {
    const target = rawEvent.target as HTMLElement | null;
    if (!target) return;

    if (target.closest('[data-f11-add-branch="1"]')) {
      draft.multiStateGstins.push({
        id: `BR_${Date.now()}_${draft.multiStateGstins.length + 1}`,
        stateCode: '27',
        stateName: 'Maharashtra',
        gstin: '',
        branchName: '',
        invoicePrefix: '',
      });
      renderBranchesDom();
      return;
    }

    const remBtn = target.closest<HTMLElement>('[data-f11-remove-branch]');
    if (remBtn) {
      const idx = Number(remBtn.getAttribute('data-f11-remove-branch'));
      if (Number.isInteger(idx) && idx >= 0 && idx < draft.multiStateGstins.length) {
        draft.multiStateGstins.splice(idx, 1);
        renderBranchesDom();
      }
    }
  });

  const formEl = mainEl.querySelector<HTMLFormElement>('[data-anke-f11-form="1"]');
  formEl?.addEventListener('submit', (e: Event) => {
    e.preventDefault();
    void handleSave();
  });

  const keyboard = attachUniversalAnkeKeyboard(shell.rootEl || container, {
    screenName: 'F11: Company Features',
    onSave: () => {
      void handleSave();
    },
    onEscape: () => {
      options.onCancel?.();
    },
    onEnterLastField: () => {
      void handleSave();
    },
  });

  // Hydrate latest encrypted company.anke features asynchronously if no explicit override passed
  if (!options.initialConfig) {
    void loadCompanyFeatureConfig(companyId, {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    }).then((loaded) => {
      Object.assign(draft, cloneConfig(loaded));
      syncDomFromDraft();
    });
  } else {
    updateGstinHint();
    updateTanHint();
  }

  // Deterministic first-toggle auto-focus (Rule 16)
  getToggleEl('enableBillWiseDetails')?.focus();

  return {
    shell,
    keyboard,
    getDraft: readDraft,
    destroy: () => {
      keyboard.destroy();
      shell.destroy();
    },
  };
}

/**
 * Registers a global `F11` shortcut and `anke:open-f11-features` listener so any screen
 * in Anke Cloud OS can open `F11: Company Features` immediately.
 */
export function attachGlobalF11FeaturesShortcut(onOpenF11: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'F11' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      onOpenF11();
    }
  };

  const onCustomOpen = (): void => {
    onOpenF11();
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('anke:open-f11-features', onCustomOpen);

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('anke:open-f11-features', onCustomOpen);
  };
}
