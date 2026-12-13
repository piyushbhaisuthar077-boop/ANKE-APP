/**
 * ANKE CLOUD OS — MULTI-COMPANY MANAGER, F3 SWITCHER & SNAPSHOT DEACTIVATION GUARD
 * Part 2, Domain 2:
 * 1. Company Create & Alter Form (`createOrAlterCompany` — Rules 12, 67, 73, 100)
 * 2. Universal `F3: Switch Company` Left-Overlay Switcher (`openF3CompanySwitcher` — Rules 34, 100)
 * 3. Safe Company Deactivation & Snapshot Guard (`deactivateCompanyWithSnapshot` — Rules 11, 36)
 *
 * Strictly obeys all 100 rules of PROJECT_ARCHITECTURE.md (100% original Anke Cloud OS identity).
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
  ANKE_DEMO_COMPANY_ID,
  ANKE_DEMO_COMPANY_NAME,
  getActiveDemoSandboxSession,
  isDemoSandboxActive,
} from '../core/anke-sandbox-and-guard';
import {
  AnkeFuzzySelectionHandle,
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  fuzzyFilterRecords,
  renderAnkeShell,
  renderFuzzySelectionList,
  showToast,
} from '../ui/anke-ui-kit';

// ============================================================================
// Constants & Indian GST State Directory (Rule 73)
// ============================================================================

export const COMPANY_ID_START = 10001;
const COMPANY_DIRECTORY_VAULT_ID = 'CMP_INDEX';

export interface IndianGstState {
  code: string;
  name: string;
}

export const INDIAN_GST_STATES: readonly IndianGstState[] = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
];

const GST_STATE_BY_CODE = new Map<string, IndianGstState>(
  INDIAN_GST_STATES.map((s) => [s.code, s])
);

const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkeCompanySyncBadge =
  | 'Synced'
  | 'Pending Sync'
  | 'Offline'
  | 'Sandbox'
  | 'Archived';

export interface AnkeCompanyDraft {
  companyId?: string;
  name: string;
  mailingName: string;
  address: string;
  stateCode: string;
  stateName: string;
  pinCode: string;
  mobile: string;
  email: string;
  gstin: string;
  pan: string;
  /** Financial year start (`YYYY-04-01` or `01-04-YYYY`). */
  fyStart: string;
  /** Company vault passcode / PIN (stored only as salted SHA-256 hash). */
  passcode: string;
}

export interface AnkeCompanyDirectoryEntry {
  companyId: string;
  name: string;
  mailingName?: string;
  stateCode?: string;
  stateName?: string;
  gstin?: string;
  fyStart: string;
  fyEnd: string;
  fyLabel: string;
  syncBadge: AnkeCompanySyncBadge;
  isDemoSandbox?: boolean;
  archived?: boolean;
  updatedAt: string;
}

export interface AnkeCompanyValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface GstinValidationResult {
  valid: boolean;
  normalized: string;
  stateCode: string | null;
  stateName: string | null;
  pan: string | null;
  error?: string;
}

export interface FinancialYearRangeResult {
  fyStartIso: string;
  fyEndIso: string;
  fyStartDisplay: string;
  fyEndDisplay: string;
  fyLabel: string;
  fyKey: string;
}

export interface PersistCompanyOptions {
  vault?: AnkeVaultEngine;
  skipCloudSync?: boolean;
  isAlteration?: boolean;
}

export interface PersistCompanyResult {
  companyId: string;
  companyFile: AnkeCompanyFile;
  entry: AnkeCompanyDirectoryEntry;
}

export interface CreateOrAlterCompanyOptions {
  /** Provide an existing companyId or full company profile to open in `[Alteration]` mode. */
  companyId?: string;
  initialProfile?: Partial<AnkeCompanyDraft>;
  vault?: AnkeVaultEngine;
  skipCloudSync?: boolean;
  onSaved?: (result: PersistCompanyResult) => void;
  onDeactivated?: (result: DeactivateCompanyResult) => void;
  onCancel?: () => void;
  onSwitchCompany?: (entry: AnkeCompanyDirectoryEntry) => void;
}

export interface CreateOrAlterCompanyHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => AnkeCompanyDraft;
  destroy: () => void;
}

export interface F3CompanySwitcherOptions {
  vault?: AnkeVaultEngine;
  companies?: readonly AnkeCompanyDirectoryEntry[];
  activeCompanyId?: string | null;
  includeDemoSandbox?: boolean;
  includeArchived?: boolean;
  onCreateNew?: () => void;
  onClose?: () => void;
}

export interface F3CompanySwitcherHandle {
  close: () => void;
  isOpen: () => boolean;
}

export interface DeactivateCompanyOptions {
  vault?: AnkeVaultEngine;
  mode?: 'archive' | 'remove';
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  triggerDownload?: boolean;
}

export interface DeactivateCompanyResult {
  companyId: string;
  mode: 'archive' | 'remove';
  snapshotFileName: string;
  snapshotBlob: Blob;
  removedFilesCount: number;
  deactivatedAt: string;
}

// ============================================================================
// Pure Validators & Indian Accounting Utilities (Rules 12, 73, 91)
// ============================================================================

export function findIndianGstState(codeOrName: string): IndianGstState | null {
  const raw = String(codeOrName || '').trim();
  if (!raw) return null;
  const paddedCode = /^\d{1,2}$/.test(raw) ? raw.padStart(2, '0') : raw;
  const byCode = GST_STATE_BY_CODE.get(paddedCode);
  if (byCode) return byCode;

  const lower = raw.toLowerCase();
  for (const state of INDIAN_GST_STATES) {
    if (
      state.name.toLowerCase() === lower ||
      `${state.code} - ${state.name}`.toLowerCase() === lower ||
      `${state.code} ${state.name}`.toLowerCase() === lower
    ) {
      return state;
    }
  }
  return null;
}

/**
 * Computes the official 15th Mod-36 checksum character for the first 14 characters of an Indian GSTIN.
 */
export function computeGstinChecksumChar(first14: string): string | null {
  const clean = String(first14 || '').trim().toUpperCase();
  if (clean.length !== 14) return null;

  let total = 0;
  for (let i = 0; i < 14; i += 1) {
    const codePoint = GSTIN_CHARSET.indexOf(clean[i]);
    if (codePoint < 0) return null;
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    const quotient = Math.floor(product / 36);
    const remainder = product % 36;
    total += quotient + remainder;
  }

  const checkCodePoint = (36 - (total % 36)) % 36;
  return GSTIN_CHARSET[checkCodePoint] ?? null;
}

/**
 * Validates a 15-character Indian GSTIN including official state code, embedded PAN format,
 * and Mod-36 checksum digit (Rule 73). Empty string is treated as valid (unregistered dealer).
 */
export function validateGstinChecksum(gstin: string): GstinValidationResult {
  const normalized = String(gstin || '').trim().toUpperCase();
  if (!normalized) {
    return {
      valid: true,
      normalized: '',
      stateCode: null,
      stateName: null,
      pan: null,
    };
  }

  if (normalized.length !== 15) {
    return {
      valid: false,
      normalized,
      stateCode: null,
      stateName: null,
      pan: null,
      error: 'GSTIN must be exactly 15 characters.',
    };
  }

  const pattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  if (!pattern.test(normalized)) {
    return {
      valid: false,
      normalized,
      stateCode: null,
      stateName: null,
      pan: null,
      error: 'GSTIN format is invalid (expected 2-digit State + 10-char PAN + Entity + Z + Checksum).',
    };
  }

  const stateCode = normalized.slice(0, 2);
  const state = GST_STATE_BY_CODE.get(stateCode);
  if (!state) {
    return {
      valid: false,
      normalized,
      stateCode,
      stateName: null,
      pan: normalized.slice(2, 12),
      error: `Invalid GST state code "${stateCode}".`,
    };
  }

  const expectedChecksum = computeGstinChecksumChar(normalized.slice(0, 14));
  const actualChecksum = normalized[14];
  if (!expectedChecksum || expectedChecksum !== actualChecksum) {
    return {
      valid: false,
      normalized,
      stateCode: state.code,
      stateName: state.name,
      pan: normalized.slice(2, 12),
      error: `GSTIN checksum mismatch (expected "${expectedChecksum ?? '?'}").`,
    };
  }

  return {
    valid: true,
    normalized,
    stateCode: state.code,
    stateName: state.name,
    pan: normalized.slice(2, 12),
  };
}

export function extractPanFromGstin(gstin: string): string | null {
  const normalized = String(gstin || '').trim().toUpperCase();
  if (normalized.length !== 15) return null;
  const pan = normalized.slice(2, 12);
  return validatePanFormat(pan) ? pan : null;
}

export function validatePanFormat(pan: string): boolean {
  const normalized = String(pan || '').trim().toUpperCase();
  if (!normalized) return true;
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalized);
}

/**
 * Parses Financial Year Start (`YYYY-04-01` or `01-04-YYYY` or `YYYY`) and auto-computes
 * the corresponding Indian Financial Year End (`31-03-YYYY+1` / `(YYYY+1)-03-31`) per Rule 12.
 */
export function computeFinancialYearRange(fyStartInput?: string): FinancialYearRangeResult {
  const raw = String(fyStartInput || '').trim();
  const now = new Date();
  let startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const dmyMatch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw);
  const yearOnlyMatch = /^(\d{4})$/.exec(raw);

  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    if (y >= 1950 && y <= 2100) {
      startYear = m >= 4 ? y : y - 1;
    }
  } else if (dmyMatch) {
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 1950 && y <= 2100) {
      startYear = m >= 4 ? y : y - 1;
    }
  } else if (yearOnlyMatch) {
    const y = Number(yearOnlyMatch[1]);
    if (y >= 1950 && y <= 2100) {
      startYear = y;
    }
  }

  const endYear = startYear + 1;
  const endShort = String(endYear).slice(-2);

  return {
    fyStartIso: `${startYear}-04-01`,
    fyEndIso: `${endYear}-03-31`,
    fyStartDisplay: `01-04-${startYear}`,
    fyEndDisplay: `31-03-${endYear}`,
    fyLabel: `FY ${startYear}-${endShort}`,
    fyKey: `${startYear}_${endShort}`,
  };
}

/**
 * Generates the next isolated company ID (`CMP_10001`, `CMP_10002`, ...) strictly above
 * all existing numeric company IDs while ignoring `CMP_DEMO` and internal index keys.
 */
export function generateNextCompanyId(existingIds: readonly string[]): string {
  let maxNum = COMPANY_ID_START - 1;
  for (const id of existingIds) {
    const match = /^CMP_(\d{5,})$/.exec(String(id || '').trim().toUpperCase());
    if (match) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  return `CMP_${maxNum + 1}`;
}

// ============================================================================
// Passcode Hashing & Constant-Time Verification (Web Crypto SHA-256)
// ============================================================================

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export async function hashCompanyPasscode(
  passcode: string,
  saltHex?: string
): Promise<{ salt: string; hash: string }> {
  const cleanPasscode = String(passcode || '').trim();
  const salt =
    saltHex ||
    bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const payload = new TextEncoder().encode(`ANKE_COMPANY_PIN_V1::${salt}::${cleanPasscode}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', payload);
  return {
    salt,
    hash: bytesToHex(new Uint8Array(digest)),
  };
}

export async function verifyCompanyPasscode(
  companyFile: AnkeCompanyFile | null | undefined,
  enteredPasscode: string
): Promise<boolean> {
  const clean = String(enteredPasscode || '').trim();
  if (!clean || !companyFile) return false;

  const storedHash =
    typeof companyFile.passcodeHash === 'string' ? companyFile.passcodeHash : '';
  const storedSalt =
    typeof companyFile.passcodeSalt === 'string' ? companyFile.passcodeSalt : '';

  if (!storedHash || !storedSalt) return false;
  const computed = await hashCompanyPasscode(clean, storedSalt);
  return constantTimeHexEqual(computed.hash, storedHash);
}

// ============================================================================
// Draft Validation (Rules 12, 73, 91)
// ============================================================================

export function validateCompanyDraft(
  draft: AnkeCompanyDraft,
  isAlteration = false
): AnkeCompanyValidationResult {
  const errors: Record<string, string> = {};

  if (!String(draft.name || '').trim()) {
    errors.name = 'Company Name is required.';
  }

  const state = findIndianGstState(draft.stateCode || draft.stateName);
  if (!state) {
    errors.state = 'Select a valid 2-digit Indian GST State.';
  }

  const pinCode = String(draft.pinCode || '').trim();
  if (pinCode && !/^\d{6}$/.test(pinCode)) {
    errors.pinCode = 'PIN Code must be 6 digits.';
  }

  const mobile = String(draft.mobile || '').trim();
  if (mobile && !/^[+\d][\d\s-]{8,15}$/.test(mobile)) {
    errors.mobile = 'Enter a valid mobile number.';
  }

  const email = String(draft.email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Enter a valid email address.';
  }

  const gstinCheck = validateGstinChecksum(draft.gstin);
  if (!gstinCheck.valid) {
    errors.gstin = gstinCheck.error || 'Invalid GSTIN.';
  } else if (gstinCheck.stateCode && state && gstinCheck.stateCode !== state.code) {
    errors.gstin = `GSTIN state code (${gstinCheck.stateCode}) does not match selected state (${state.code} - ${state.name}).`;
  }

  const pan = String(draft.pan || '').trim().toUpperCase();
  if (pan && !validatePanFormat(pan)) {
    errors.pan = 'PAN must follow the 10-character format (e.g., AABCA1234F).';
  }

  const passcode = String(draft.passcode || '').trim();
  if (!isAlteration && passcode.length < 4) {
    errors.passcode = 'Company Vault Passcode / PIN must be at least 4 characters.';
  } else if (isAlteration && passcode.length > 0 && passcode.length < 4) {
    errors.passcode = 'New Company Vault Passcode / PIN must be at least 4 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

// ============================================================================
// Encrypted Company Directory Index & Active Context (Rules 34, 67)
// ============================================================================

interface AnkeCompanyDirectoryFile {
  schemaVersion: number;
  companyId: string;
  entries: AnkeCompanyDirectoryEntry[];
  updatedAt: string;
  [key: string]: unknown;
}

let activeCompanyContext: AnkeCompanyDirectoryEntry | null = null;
const activeCompanyListeners = new Set<(entry: AnkeCompanyDirectoryEntry) => void>();

export function getActiveCompanyContext(): AnkeCompanyDirectoryEntry | null {
  return activeCompanyContext ? { ...activeCompanyContext } : null;
}

export function setActiveCompanyContext(entry: AnkeCompanyDirectoryEntry): AnkeCompanyDirectoryEntry {
  activeCompanyContext = { ...entry };
  for (const listener of activeCompanyListeners) {
    try {
      listener(getActiveCompanyContext()!);
    } catch {
      // Ignore subscriber error
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('anke:company-switched', { detail: getActiveCompanyContext() })
    );
  }
  return getActiveCompanyContext()!;
}

export function onActiveCompanyChange(
  listener: (entry: AnkeCompanyDirectoryEntry) => void
): () => void {
  activeCompanyListeners.add(listener);
  return () => {
    activeCompanyListeners.delete(listener);
  };
}

function resolveSyncBadge(vault: AnkeVaultEngine, archived?: boolean): AnkeCompanySyncBadge {
  if (archived) return 'Archived';
  const status = vault.getSyncStatus();
  if (status.state === 'offline') return 'Offline';
  if (status.pendingCount > 0 || status.state === 'scheduled' || status.state === 'syncing') {
    return 'Pending Sync';
  }
  return 'Synced';
}

async function loadDirectoryEntries(vault: AnkeVaultEngine): Promise<AnkeCompanyDirectoryEntry[]> {
  try {
    const dir = await vault.loadVaultPartition<AnkeCompanyDirectoryFile>(
      COMPANY_DIRECTORY_VAULT_ID,
      'company'
    );
    if (dir && Array.isArray(dir.entries)) {
      return dir.entries.map((e) => ({ ...e }));
    }
  } catch {
    // Directory not yet initialized
  }
  return [];
}

async function saveDirectoryEntries(
  vault: AnkeVaultEngine,
  entries: AnkeCompanyDirectoryEntry[],
  skipCloudSync?: boolean
): Promise<void> {
  const payload: AnkeCompanyDirectoryFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: COMPANY_DIRECTORY_VAULT_ID,
    entries,
    updatedAt: new Date().toISOString(),
  };
  await vault.saveVaultPartition(COMPANY_DIRECTORY_VAULT_ID, 'company', payload, {
    skipCloudSync,
  });
}

/**
 * Lists all local/synced companies from the encrypted `.anke` directory index,
 * automatically appending `Demo Sandbox` (`CMP_DEMO`) when sandbox mode is active.
 */
export async function listCompanyDirectory(options: {
  vault?: AnkeVaultEngine;
  includeDemoSandbox?: boolean;
  includeArchived?: boolean;
} = {}): Promise<AnkeCompanyDirectoryEntry[]> {
  const vault = options.vault ?? ankeVaultEngine;
  const entries = await loadDirectoryEntries(vault);
  const byId = new Map<string, AnkeCompanyDirectoryEntry>();

  for (const entry of entries) {
    if (!options.includeArchived && entry.archived) continue;
    byId.set(entry.companyId, {
      ...entry,
      syncBadge: entry.isDemoSandbox ? 'Sandbox' : resolveSyncBadge(vault, entry.archived),
    });
  }

  // Also discover any locally encrypted CMP_XXXXX vaults not yet registered in directory
  const localIds = await vault.listLocalCompanyIds();
  for (const id of localIds) {
    if (id === COMPANY_DIRECTORY_VAULT_ID || id === ANKE_DEMO_COMPANY_ID) continue;
    if (byId.has(id)) continue;
    try {
      const company = await vault.loadVaultPartition<AnkeCompanyFile>(id, 'company');
      if (!company) continue;
      if (!options.includeArchived && company.archived === true) continue;
      const fy = computeFinancialYearRange(company.fyStart);
      byId.set(id, {
        companyId: id,
        name: company.name || id,
        mailingName: typeof company.mailingName === 'string' ? company.mailingName : company.name,
        stateCode: company.stateCode,
        stateName: company.stateName,
        gstin: company.gstin,
        fyStart: fy.fyStartIso,
        fyEnd: fy.fyEndIso,
        fyLabel: fy.fyLabel,
        syncBadge: resolveSyncBadge(vault, company.archived === true),
        archived: company.archived === true,
        updatedAt: company.updatedAt || new Date().toISOString(),
      });
    } catch {
      // Encrypted with custom key not registered in this session — still surface minimal stub
      byId.set(id, {
        companyId: id,
        name: id,
        fyStart: computeFinancialYearRange().fyStartIso,
        fyEnd: computeFinancialYearRange().fyEndIso,
        fyLabel: computeFinancialYearRange().fyLabel,
        syncBadge: resolveSyncBadge(vault, false),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  const shouldIncludeSandbox =
    options.includeDemoSandbox === true ||
    (options.includeDemoSandbox !== false && isDemoSandboxActive());

  if (shouldIncludeSandbox) {
    const demoSession = getActiveDemoSandboxSession();
    const fy = computeFinancialYearRange(demoSession?.fyBounds?.fyStart);
    byId.set(ANKE_DEMO_COMPANY_ID, {
      companyId: ANKE_DEMO_COMPANY_ID,
      name: demoSession?.companyName || ANKE_DEMO_COMPANY_NAME,
      stateCode: '24',
      stateName: 'Gujarat',
      fyStart: fy.fyStartIso,
      fyEnd: fy.fyEndIso,
      fyLabel: fy.fyLabel,
      syncBadge: 'Sandbox',
      isDemoSandbox: true,
      updatedAt: demoSession?.launchedAt || new Date().toISOString(),
    });
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.isDemoSandbox && !b.isDemoSandbox) return 1;
    if (!a.isDemoSandbox && b.isDemoSandbox) return -1;
    return a.companyId.localeCompare(b.companyId);
  });
}

/**
 * Pure async company create / alter persistence into `Anke_Cloud_OS_Vault/CMP_XXXXX/company.anke`
 * using AES-256 binary encryption via `AnkeVaultEngine` (Rules 12, 67, 73).
 */
export async function persistCompanyProfile(
  draft: AnkeCompanyDraft,
  options: PersistCompanyOptions = {}
): Promise<PersistCompanyResult> {
  const vault = options.vault ?? ankeVaultEngine;
  const isAlteration = Boolean(options.isAlteration || draft.companyId);

  const validation = validateCompanyDraft(draft, isAlteration);
  if (!validation.valid) {
    const firstMsg = Object.values(validation.errors)[0] || 'Invalid company details.';
    throw new Error(firstMsg);
  }

  const existingEntries = await loadDirectoryEntries(vault);
  const localIds = await vault.listLocalCompanyIds();
  const allKnownIds = Array.from(
    new Set([...existingEntries.map((e) => e.companyId), ...localIds])
  );

  const companyId = draft.companyId
    ? normalizeCompanyId(draft.companyId)
    : generateNextCompanyId(allKnownIds);

  const state = findIndianGstState(draft.stateCode || draft.stateName)!;
  const gstinCheck = validateGstinChecksum(draft.gstin);
  const fy = computeFinancialYearRange(draft.fyStart);
  const cleanName = draft.name.trim();
  const cleanMailingName = (draft.mailingName || cleanName).trim();
  const cleanPan = (draft.pan || gstinCheck.pan || '').trim().toUpperCase();

  let existingFile: AnkeCompanyFile | null = null;
  if (isAlteration) {
    try {
      existingFile = await vault.loadVaultPartition<AnkeCompanyFile>(companyId, 'company');
    } catch {
      existingFile = null;
    }
  }

  let passcodeSalt =
    typeof existingFile?.passcodeSalt === 'string' ? existingFile.passcodeSalt : '';
  let passcodeHash =
    typeof existingFile?.passcodeHash === 'string' ? existingFile.passcodeHash : '';

  const enteredPasscode = String(draft.passcode || '').trim();
  if (enteredPasscode) {
    const hashed = await hashCompanyPasscode(enteredPasscode);
    passcodeSalt = hashed.salt;
    passcodeHash = hashed.hash;
  }

  const nowIso = new Date().toISOString();
  const companyFile: AnkeCompanyFile = {
    ...(existingFile ?? {}),
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId,
    name: cleanName,
    mailingName: cleanMailingName,
    address: String(draft.address || '').trim(),
    stateCode: state.code,
    stateName: state.name,
    pinCode: String(draft.pinCode || '').trim(),
    mobile: String(draft.mobile || '').trim(),
    email: String(draft.email || '').trim(),
    gstin: gstinCheck.normalized,
    pan: cleanPan,
    fyStart: fy.fyStartIso,
    fyEnd: fy.fyEndIso,
    fyLabel: fy.fyLabel,
    lockDate: existingFile?.lockDate ?? null,
    features: existingFile?.features ?? { ...DEFAULT_COMPANY_FEATURES },
    voucherNumbering: existingFile?.voucherNumbering ?? createDefaultVoucherNumbering(),
    passcodeSalt,
    passcodeHash,
    archived: false,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(companyId, 'company', companyFile, {
    skipCloudSync: options.skipCloudSync,
  });

  const entry: AnkeCompanyDirectoryEntry = {
    companyId,
    name: cleanName,
    mailingName: cleanMailingName,
    stateCode: state.code,
    stateName: state.name,
    gstin: gstinCheck.normalized,
    fyStart: fy.fyStartIso,
    fyEnd: fy.fyEndIso,
    fyLabel: fy.fyLabel,
    syncBadge: resolveSyncBadge(vault, false),
    archived: false,
    updatedAt: nowIso,
  };

  const nextDir = existingEntries.filter((e) => e.companyId !== companyId);
  nextDir.push(entry);
  await saveDirectoryEntries(vault, nextDir, options.skipCloudSync);

  setActiveCompanyContext(entry);

  return {
    companyId,
    companyFile,
    entry,
  };
}

// ============================================================================
// 1. Company Create & Alter Form UI (`createOrAlterCompany` — Rules 12, 67, 100)
// ============================================================================

function buildEmptyCompanyDraft(partial?: Partial<AnkeCompanyDraft>): AnkeCompanyDraft {
  const fy = computeFinancialYearRange(partial?.fyStart);
  const state = findIndianGstState(partial?.stateCode || partial?.stateName || '24') || {
    code: '24',
    name: 'Gujarat',
  };
  return {
    companyId: partial?.companyId,
    name: partial?.name ?? '',
    mailingName: partial?.mailingName ?? '',
    address: partial?.address ?? '',
    stateCode: state.code,
    stateName: state.name,
    pinCode: partial?.pinCode ?? '',
    mobile: partial?.mobile ?? '',
    email: partial?.email ?? '',
    gstin: partial?.gstin ?? '',
    pan: partial?.pan ?? '',
    fyStart: fy.fyStartIso,
    passcode: partial?.passcode ?? '',
  };
}

export function renderCompanyFormHtml(
  draft: AnkeCompanyDraft,
  options: { isAlteration?: boolean; previewCompanyId?: string } = {}
): string {
  const fy = computeFinancialYearRange(draft.fyStart);
  const isAlter = Boolean(options.isAlteration || draft.companyId);
  const codeDisplay = draft.companyId || options.previewCompanyId || `CMP_${COMPANY_ID_START}`;
  const stateDisplay =
    draft.stateCode && draft.stateName ? `${draft.stateCode} - ${draft.stateName}` : '';

  return `
    <form class="anke-cm-wrap" data-anke-cm-form="1" autocomplete="off">
      <div class="anke-cm-header">
        <div>
          <h2 class="anke-cm-title">${isAlter ? 'Alter Company Profile' : 'Create New Company Vault'}</h2>
          <div class="anke-cm-subtitle">
            Encrypted Vault Folder: <strong>Anke_Cloud_OS_Vault/${escapeAnkeHtml(codeDisplay)}/company.anke</strong>
          </div>
        </div>
        <div class="anke-cm-fy-bar" data-anke-cm-fy-summary="1">
          <span>Active FY: <strong>${escapeAnkeHtml(fy.fyLabel)}</strong></span>
          <span>${escapeAnkeHtml(fy.fyStartDisplay)} to ${escapeAnkeHtml(fy.fyEndDisplay)}</span>
        </div>
      </div>

      <section class="anke-cm-section">
        <div class="anke-cm-section-head">Company Identity &amp; Communication</div>
        <div class="anke-cm-grid">
          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-name">Company Name *</label>
            <input
              id="anke-cm-name"
              type="text"
              class="anke-input"
              data-anke-cm-field="name"
              data-anke-row="1"
              value="${escapeAnkeHtml(draft.name)}"
              placeholder="e.g., Meridian Precision Industries Pvt Ltd"
              required
            />
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-mailingName">Mailing Name</label>
            <input
              id="anke-cm-mailingName"
              type="text"
              class="anke-input"
              data-anke-cm-field="mailingName"
              data-anke-row="1"
              value="${escapeAnkeHtml(draft.mailingName)}"
              placeholder="Printed on invoices & statutory statements"
            />
          </div>

          <div class="anke-cm-field anke-cm-field-full">
            <label class="anke-cm-label" for="anke-cm-address">Full Address</label>
            <input
              id="anke-cm-address"
              type="text"
              class="anke-input"
              data-anke-cm-field="address"
              data-anke-row="2"
              value="${escapeAnkeHtml(draft.address)}"
              placeholder="Plot / Building, Street, Area, City"
            />
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-state">State &amp; State Code * (Left Drawer Lookup)</label>
            <input
              id="anke-cm-state"
              type="text"
              class="anke-input"
              data-anke-cm-field="stateDisplay"
              data-anke-lookup="state"
              data-anke-row="3"
              value="${escapeAnkeHtml(stateDisplay)}"
              placeholder="Type state name or 2-digit GST code (e.g., 24)"
            />
            <span class="anke-cm-hint" data-anke-cm-state-hint="1">
              Selected Code: ${escapeAnkeHtml(draft.stateCode || '--')} · ${escapeAnkeHtml(draft.stateName || 'Select from left drawer')}
            </span>
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-pinCode">PIN Code</label>
            <input
              id="anke-cm-pinCode"
              type="text"
              inputmode="numeric"
              maxlength="6"
              class="anke-input"
              data-anke-cm-field="pinCode"
              data-anke-row="3"
              value="${escapeAnkeHtml(draft.pinCode)}"
              placeholder="6-digit Postal PIN"
            />
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-mobile">Mobile</label>
            <input
              id="anke-cm-mobile"
              type="tel"
              class="anke-input"
              data-anke-cm-field="mobile"
              data-anke-row="4"
              value="${escapeAnkeHtml(draft.mobile)}"
              placeholder="+91 98XXXXXXXX"
            />
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-email">Email</label>
            <input
              id="anke-cm-email"
              type="email"
              class="anke-input"
              data-anke-cm-field="email"
              data-anke-row="4"
              value="${escapeAnkeHtml(draft.email)}"
              placeholder="accounts@company.in"
            />
          </div>
        </div>
      </section>

      <section class="anke-cm-section">
        <div class="anke-cm-section-head">Statutory Registration, Financial Year &amp; Vault Security</div>
        <div class="anke-cm-grid">
          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-gstin">GSTIN (15-Char Checksum Verified)</label>
            <input
              id="anke-cm-gstin"
              type="text"
              maxlength="15"
              class="anke-input"
              data-anke-cm-field="gstin"
              data-anke-row="5"
              value="${escapeAnkeHtml(draft.gstin)}"
              placeholder="e.g., 24AABCM1234F1Z2"
            />
            <span class="anke-cm-hint" data-anke-cm-gstin-hint="1">
              Optional for unregistered businesses; Mod-36 checksum verified automatically.
            </span>
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-pan">PAN (Income Tax)</label>
            <input
              id="anke-cm-pan"
              type="text"
              maxlength="10"
              class="anke-input"
              data-anke-cm-field="pan"
              data-anke-row="5"
              value="${escapeAnkeHtml(draft.pan)}"
              placeholder="e.g., AABCM1234F"
            />
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-fyStart">Financial Year Start (01-04-YYYY) *</label>
            <input
              id="anke-cm-fyStart"
              type="date"
              class="anke-input"
              data-anke-cm-field="fyStart"
              data-anke-row="6"
              value="${escapeAnkeHtml(fy.fyStartIso)}"
              required
            />
            <span class="anke-cm-hint" data-anke-cm-fy-hint="1">
              Auto-computed Year End: ${escapeAnkeHtml(fy.fyEndDisplay)} (${escapeAnkeHtml(fy.fyLabel)})
            </span>
          </div>

          <div class="anke-cm-field">
            <label class="anke-cm-label" for="anke-cm-passcode">
              Company Vault Passcode / PIN ${isAlter ? '(Leave blank to keep existing)' : '*'}
            </label>
            <input
              id="anke-cm-passcode"
              type="password"
              class="anke-input"
              data-anke-cm-field="passcode"
              data-anke-row="6"
              value=""
              placeholder="${isAlter ? 'Enter new PIN to rotate passcode' : 'Minimum 4 characters'}"
              autocomplete="new-password"
            />
          </div>
        </div>
      </section>

      ${
        isAlter
          ? `
        <div class="anke-cm-danger-bar">
          <div>
            <strong style="font-size: 12.5px;">Safe Company Deactivation &amp; Snapshot Guard</strong>
            <div class="anke-cm-hint">Requires company passcode confirmation and exports a downloadable AES-256 <code>.anke</code> vault snapshot before archiving or removing.</div>
          </div>
          <button
            type="button"
            class="anke-btn"
            data-anke-cm-deactivate="1"
          >Deactivate / Archive Company…</button>
        </div>
      `
          : ''
      }
    </form>
  `;
}

/**
 * Renders and wires the full-width 60-30-10 Matte Ivory Company Create & Alter Screen
 * inside `container` using `renderAnkeShell` and `attachUniversalAnkeKeyboard` (Rules 1, 2, 3, 12, 67, 100).
 */
export function createOrAlterCompany(
  container: HTMLElement,
  options: CreateOrAlterCompanyOptions = {}
): CreateOrAlterCompanyHandle {
  const vault = options.vault ?? ankeVaultEngine;
  const isAlteration = Boolean(options.companyId || options.initialProfile?.companyId);
  const stateDraft = buildEmptyCompanyDraft({
    ...options.initialProfile,
    companyId: options.companyId || options.initialProfile?.companyId,
  });

  let mailingNameTouched = Boolean(stateDraft.mailingName);
  let stateDrawerHandle: AnkeFuzzySelectionHandle<IndianGstState> | null = null;
  let stateDrawerOpen = false;
  let saving = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Company',
    screenTitle: isAlteration ? 'Alter Company' : 'Create Company',
    alterationBadge: isAlteration,
    sidebarSections: [
      {
        title: 'Company Vault',
        items: [
          {
            id: 'cm-create',
            label: isAlteration ? 'Alter Profile' : 'Create Company',
            active: true,
          },
          {
            id: 'cm-switch',
            label: 'Switch Company',
            shortcut: 'F3',
            onClick: () => {
              openF3CompanySwitcher(
                (entry) => options.onSwitchCompany?.(entry),
                { vault, activeCompanyId: stateDraft.companyId }
              );
            },
          },
        ],
      },
    ],
    topbarShortcuts: [
      {
        id: 'cm-f3',
        label: 'Switch Company',
        shortcut: 'F3',
        onClick: () => {
          openF3CompanySwitcher(
            (entry) => options.onSwitchCompany?.(entry),
            { vault, activeCompanyId: stateDraft.companyId }
          );
        },
      },
      {
        id: 'cm-save',
        label: 'Accept & Save',
        shortcut: 'Ctrl+A',
        onClick: () => {
          void handleSave();
        },
      },
    ],
    mainHtml: renderCompanyFormHtml(stateDraft, { isAlteration }),
    footerLeftHtml: '<span><strong>↑↓←→</strong> Move · <strong>Enter</strong> Next · <strong>F3</strong> Switch Company · <strong>Ctrl+A</strong> Save</span>',
    footerActions: [
      {
        id: 'cm-cancel',
        label: 'Cancel',
        shortcut: 'Esc',
        onClick: () => options.onCancel?.(),
      },
      {
        id: 'cm-submit',
        label: isAlteration ? 'Save Changes' : 'Create Encrypted Vault',
        shortcut: 'Ctrl+A',
        variant: 'primary',
        onClick: () => {
          void handleSave();
        },
      },
    ],
  });

  const mainEl = shell.mainEl!;
  const getInput = (field: string): HTMLInputElement | null =>
    mainEl.querySelector<HTMLInputElement>(`[data-anke-cm-field="${field}"]`);

  const nameInput = getInput('name');
  const mailingInput = getInput('mailingName');
  const addressInput = getInput('address');
  const stateInput = getInput('stateDisplay');
  const pinCodeInput = getInput('pinCode');
  const mobileInput = getInput('mobile');
  const emailInput = getInput('email');
  const gstinInput = getInput('gstin');
  const panInput = getInput('pan');
  const fyStartInput = getInput('fyStart');
  const passcodeInput = getInput('passcode');

  const stateHintEl = mainEl.querySelector<HTMLElement>('[data-anke-cm-state-hint="1"]');
  const gstinHintEl = mainEl.querySelector<HTMLElement>('[data-anke-cm-gstin-hint="1"]');
  const fyHintEl = mainEl.querySelector<HTMLElement>('[data-anke-cm-fy-hint="1"]');
  const fySummaryEl = mainEl.querySelector<HTMLElement>('[data-anke-cm-fy-summary="1"]');

  const closeStateDrawer = (): void => {
    stateDrawerOpen = false;
    stateDrawerHandle?.destroy();
    stateDrawerHandle = null;
    shell.setLeftDrawerOpen(false);
  };

  const applySelectedState = (st: IndianGstState): void => {
    stateDraft.stateCode = st.code;
    stateDraft.stateName = st.name;
    if (stateInput) stateInput.value = `${st.code} - ${st.name}`;
    if (stateHintEl) {
      stateHintEl.textContent = `Selected Code: ${st.code} · ${st.name}`;
      stateHintEl.className = 'anke-cm-hint is-valid';
    }
    closeStateDrawer();
  };

  const openStateDrawer = (query = ''): void => {
    if (!shell.leftDrawerBodyEl) return;
    shell.updateLeftDrawer({
      open: true,
      title: 'Indian GST States & UTs',
      subtitle: 'Type state name or 2-digit GST code',
      createLabel: '',
    });
    stateDrawerOpen = true;
    stateDrawerHandle?.destroy();
    stateDrawerHandle = renderFuzzySelectionList<IndianGstState>(
      shell.leftDrawerBodyEl,
      INDIAN_GST_STATES,
      {
        overlayMode: 'inline',
        showSearchInput: false,
        title: 'Indian GST States',
        query,
        searchFields: ['code', 'name'],
        getId: (st: IndianGstState) => st.code,
        getLabel: (st: IndianGstState) => `${st.code} - ${st.name}`,
        getRightText: (st: IndianGstState) => `Code ${st.code}`,
        onSelect: (st: IndianGstState) => {
          applySelectedState(st);
          pinCodeInput?.focus();
        },
        onClose: () => closeStateDrawer(),
      }
    );
  };

  const refreshFyDisplay = (): void => {
    const fy = computeFinancialYearRange(fyStartInput?.value || stateDraft.fyStart);
    stateDraft.fyStart = fy.fyStartIso;
    if (fyHintEl) {
      fyHintEl.textContent = `Auto-computed Year End: ${fy.fyEndDisplay} (${fy.fyLabel})`;
    }
    if (fySummaryEl) {
      fySummaryEl.innerHTML = `<span>Active FY: <strong>${escapeAnkeHtml(fy.fyLabel)}</strong></span><span>${escapeAnkeHtml(fy.fyStartDisplay)} to ${escapeAnkeHtml(fy.fyEndDisplay)}</span>`;
    }
  };

  const refreshGstinFeedback = (): void => {
    const val = (gstinInput?.value || '').trim().toUpperCase();
    stateDraft.gstin = val;
    if (!gstinHintEl) return;
    if (!val) {
      gstinHintEl.textContent = 'Optional for unregistered businesses; Mod-36 checksum verified automatically.';
      gstinHintEl.className = 'anke-cm-hint';
      return;
    }
    const res = validateGstinChecksum(val);
    if (res.valid) {
      gstinHintEl.textContent = `Valid GSTIN · ${res.stateCode} (${res.stateName}) · PAN ${res.pan}`;
      gstinHintEl.className = 'anke-cm-hint is-valid';
      if (res.pan && panInput && !panInput.value.trim()) {
        panInput.value = res.pan;
        stateDraft.pan = res.pan;
      }
      if (res.stateCode && res.stateName) {
        stateDraft.stateCode = res.stateCode;
        stateDraft.stateName = res.stateName;
        if (stateInput) stateInput.value = `${res.stateCode} - ${res.stateName}`;
      }
    } else {
      gstinHintEl.textContent = res.error || 'Invalid GSTIN';
      gstinHintEl.className = 'anke-cm-hint is-error';
    }
  };

  const collectDraft = (): AnkeCompanyDraft => {
    const matchedState = findIndianGstState(stateInput?.value || stateDraft.stateCode);
    return {
      companyId: stateDraft.companyId,
      name: nameInput?.value.trim() ?? stateDraft.name,
      mailingName: mailingInput?.value.trim() || nameInput?.value.trim() || stateDraft.mailingName,
      address: addressInput?.value.trim() ?? stateDraft.address,
      stateCode: matchedState?.code ?? stateDraft.stateCode,
      stateName: matchedState?.name ?? stateDraft.stateName,
      pinCode: pinCodeInput?.value.trim() ?? stateDraft.pinCode,
      mobile: mobileInput?.value.trim() ?? stateDraft.mobile,
      email: emailInput?.value.trim() ?? stateDraft.email,
      gstin: (gstinInput?.value ?? stateDraft.gstin).trim().toUpperCase(),
      pan: (panInput?.value ?? stateDraft.pan).trim().toUpperCase(),
      fyStart: fyStartInput?.value || stateDraft.fyStart,
      passcode: passcodeInput?.value ?? '',
    };
  };

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    const draft = collectDraft();
    const validation = validateCompanyDraft(draft, isAlteration);
    if (!validation.valid) {
      const firstErr = Object.values(validation.errors)[0] || 'Please check required fields.';
      showToast(firstErr, 'error', 2600);
      return;
    }

    saving = true;
    try {
      const result = await persistCompanyProfile(draft, {
        vault,
        skipCloudSync: options.skipCloudSync,
        isAlteration,
      });
      stateDraft.companyId = result.companyId;
      showToast(
        `${isAlteration ? 'Updated' : 'Created'} ${result.entry.name} (${result.companyId})`,
        'success',
        2000
      );
      options.onSaved?.(result);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save company vault.', 'error', 2800);
    } finally {
      saving = false;
    }
  };

  // Field listeners
  nameInput?.addEventListener('input', () => {
    stateDraft.name = nameInput.value;
    if (!mailingNameTouched && mailingInput) {
      mailingInput.value = nameInput.value;
      stateDraft.mailingName = nameInput.value;
    }
  });

  mailingInput?.addEventListener('input', () => {
    mailingNameTouched = mailingInput.value.trim().length > 0;
    stateDraft.mailingName = mailingInput.value;
  });

  stateInput?.addEventListener('focus', () => openStateDrawer(stateInput.value));
  stateInput?.addEventListener('input', () => {
    if (!stateDrawerOpen) {
      openStateDrawer(stateInput.value);
    } else {
      stateDrawerHandle?.setQuery(stateInput.value);
    }
  });

  const nonLookupInputs = [
    nameInput,
    mailingInput,
    addressInput,
    pinCodeInput,
    mobileInput,
    emailInput,
    gstinInput,
    panInput,
    fyStartInput,
    passcodeInput,
  ];
  for (const inp of nonLookupInputs) {
    inp?.addEventListener('focus', () => {
      if (stateDrawerOpen) closeStateDrawer();
    });
  }

  gstinInput?.addEventListener('input', refreshGstinFeedback);
  fyStartInput?.addEventListener('change', refreshFyDisplay);
  fyStartInput?.addEventListener('input', refreshFyDisplay);

  const formEl = mainEl.querySelector<HTMLFormElement>('[data-anke-cm-form="1"]');
  formEl?.addEventListener('submit', (e: Event) => {
    e.preventDefault();
    void handleSave();
  });

  const deactivateBtn = mainEl.querySelector<HTMLElement>('[data-anke-cm-deactivate="1"]');
  deactivateBtn?.addEventListener('click', () => {
    if (!stateDraft.companyId) return;
    openCompanyDeactivationModal(stateDraft.companyId, collectDraft().name || stateDraft.companyId, {
      vault,
      skipCloudSync: options.skipCloudSync,
      onDeactivated: (res) => options.onDeactivated?.(res),
    });
  });

  const keyboard = attachUniversalAnkeKeyboard(shell.rootEl || container, {
    screenName: isAlteration ? 'Alter Company' : 'Create Company',
    isLeftDrawerOpen: () => stateDrawerOpen,
    moveDrawerHighlight: (delta) => {
      if (!stateDrawerOpen || !stateDrawerHandle) return false;
      stateDrawerHandle.moveHighlight(delta);
      return true;
    },
    selectDrawerHighlight: () => {
      if (!stateDrawerOpen || !stateDrawerHandle) return false;
      return Boolean(stateDrawerHandle.selectActive());
    },
    onSave: () => {
      void handleSave();
    },
    onSwitchCompany: () => {
      openF3CompanySwitcher(
        (entry) => options.onSwitchCompany?.(entry),
        { vault, activeCompanyId: stateDraft.companyId }
      );
    },
    onEscape: () => {
      if (stateDrawerOpen) {
        closeStateDrawer();
        return;
      }
      options.onCancel?.();
    },
    onEnterLastField: () => {
      void handleSave();
    },
  });

  // Deterministic first-input auto-focus (Rule 16)
  nameInput?.focus();

  return {
    shell,
    keyboard,
    getDraft: collectDraft,
    destroy: () => {
      closeStateDrawer();
      keyboard.destroy();
      shell.destroy();
    },
  };
}

// ============================================================================
// 2. Universal `F3: Switch Company` Left-Overlay Switcher (Rules 34, 100)
// ============================================================================

const F3_BACKDROP_ID = 'anke-f3-company-switcher-backdrop';
let activeF3Cleanup: (() => void) | null = null;

export function renderF3CompanySwitcherHtml(
  entries: readonly AnkeCompanyDirectoryEntry[],
  activeIndex: number,
  query = '',
  activeCompanyId?: string | null
): string {
  const listHtml =
    entries.length === 0
      ? `<div class="anke-left-drawer-empty">No matching companies found. Create a company to initialize an encrypted <code>.anke</code> vault.</div>`
      : entries
          .map((item, idx) => {
            const isHighlighted = idx === activeIndex;
            const isCurrent = activeCompanyId && item.companyId === activeCompanyId;
            return `
              <button
                type="button"
                class="anke-f3-item${isHighlighted ? ' is-active' : ''}"
                data-anke-f3-idx="${idx}"
                data-anke-f3-id="${escapeAnkeHtml(item.companyId)}"
              >
                <div class="anke-f3-item-top">
                  <span class="anke-f3-item-name">${escapeAnkeHtml(item.name)}${isCurrent ? ' (Active)' : ''}</span>
                  <span class="anke-f3-sync-tag">${escapeAnkeHtml(item.syncBadge)}</span>
                </div>
                <div class="anke-f3-item-meta">
                  <span>${escapeAnkeHtml(item.companyId)}</span>
                  <span>${escapeAnkeHtml(item.fyLabel)}</span>
                </div>
              </button>
            `;
          })
          .join('');

  return `
    <div
      class="anke-f3-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="F3 Switch Company"
      data-anke-f3-drawer="1"
    >
      <div class="anke-f3-header">
        <div>
          <div class="anke-f3-title">F3: Switch Company</div>
          <div class="anke-f3-sub">Anke Cloud OS Encrypted Vaults · Instant Context Switch</div>
        </div>
        <button
          type="button"
          class="anke-fuzzy-close-btn"
          data-anke-f3-close="1"
          aria-label="Close Company Switcher"
          title="Close (Esc)"
        >&times;</button>
      </div>

      <div class="anke-f3-search-wrap">
        <input
          type="text"
          class="anke-input"
          data-anke-f3-search="1"
          value="${escapeAnkeHtml(query)}"
          placeholder="Search company name, CMP code, or FY…"
          aria-label="Filter companies"
        />
      </div>

      <div class="anke-f3-list" data-anke-f3-list="1">
        ${listHtml}
      </div>

      <div class="anke-f3-footer">
        <span>↑/↓ Select · Enter Switch · Esc Close</span>
        <button type="button" class="anke-btn anke-btn-primary anke-btn-sm" data-anke-f3-create="1">
          + New Company
        </button>
      </div>
    </div>
  `;
}

export function closeF3CompanySwitcher(): void {
  if (activeF3Cleanup) {
    const fn = activeF3Cleanup;
    activeF3Cleanup = null;
    fn();
    return;
  }
  if (typeof document !== 'undefined') {
    document.getElementById(F3_BACKDROP_ID)?.remove();
  }
}

export function isF3CompanySwitcherOpen(): boolean {
  return activeF3Cleanup !== null;
}

/**
 * Opens the crisp Left-Overlay `F3: Switch Company` drawer directly over the left F-series sidebar
 * (Rules 34 & 100), supporting `↑`/`↓` + `Enter` instant company switching with a 2-second Toast.
 */
export function openF3CompanySwitcher(
  onCompanySelected: (company: AnkeCompanyDirectoryEntry) => void | Promise<void>,
  options: F3CompanySwitcherOptions = {}
): F3CompanySwitcherHandle {
  closeF3CompanySwitcher();

  let openState = true;
  if (typeof document === 'undefined' || !document.body) {
    return {
      close: () => {
        openState = false;
      },
      isOpen: () => openState,
    };
  }

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const activeId = options.activeCompanyId ?? getActiveCompanyContext()?.companyId ?? null;

  let allCompanies: AnkeCompanyDirectoryEntry[] = options.companies
    ? [...options.companies]
    : [];
  let filtered: AnkeCompanyDirectoryEntry[] = [...allCompanies];
  let activeIndex = 0;
  let query = '';

  const backdrop = document.createElement('div');
  backdrop.id = F3_BACKDROP_ID;
  backdrop.className = 'anke-f3-backdrop anke-no-print';
  backdrop.innerHTML = renderF3CompanySwitcherHtml(filtered, activeIndex, query, activeId);
  document.body.appendChild(backdrop);

  const searchInput = backdrop.querySelector<HTMLInputElement>('[data-anke-f3-search="1"]');
  const listEl = backdrop.querySelector<HTMLElement>('[data-anke-f3-list="1"]');

  const renderListOnly = (): void => {
    if (!listEl) return;
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="anke-left-drawer-empty">No matching companies found.</div>`;
      return;
    }
    listEl.innerHTML = filtered
      .map((item, idx) => {
        const isHighlighted = idx === activeIndex;
        const isCurrent = activeId && item.companyId === activeId;
        return `
          <button
            type="button"
            class="anke-f3-item${isHighlighted ? ' is-active' : ''}"
            data-anke-f3-idx="${idx}"
            data-anke-f3-id="${escapeAnkeHtml(item.companyId)}"
          >
            <div class="anke-f3-item-top">
              <span class="anke-f3-item-name">${escapeAnkeHtml(item.name)}${isCurrent ? ' (Active)' : ''}</span>
              <span class="anke-f3-sync-tag">${escapeAnkeHtml(item.syncBadge)}</span>
            </div>
            <div class="anke-f3-item-meta">
              <span>${escapeAnkeHtml(item.companyId)}</span>
              <span>${escapeAnkeHtml(item.fyLabel)}</span>
            </div>
          </button>
        `;
      })
      .join('');
    const activeBtn = listEl.querySelector<HTMLElement>(`[data-anke-f3-idx="${activeIndex}"]`);
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  };

  const applyFilter = (): void => {
    filtered = query.trim()
      ? fuzzyFilterRecords(allCompanies, query, ['name', 'companyId', 'fyLabel', 'syncBadge'])
      : [...allCompanies];
    activeIndex = 0;
    renderListOnly();
  };

  const cleanup = (): void => {
    if (!openState) return;
    openState = false;
    window.removeEventListener('keydown', onWindowKeyDown, true);
    backdrop.remove();
    if (activeF3Cleanup === cleanup) {
      activeF3Cleanup = null;
    }
    if (previousFocus && document.contains(previousFocus)) {
      previousFocus.focus();
    }
    options.onClose?.();
  };

  const selectCompany = (entry: AnkeCompanyDirectoryEntry | undefined): void => {
    if (!entry) return;
    setActiveCompanyContext(entry);
    cleanup();
    showToast(`Switched to ${entry.name} (${entry.companyId})`, 'success', 2000);
    void onCompanySelected(entry);
  };

  const onWindowKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'Escape' || (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex + 1) % filtered.length;
        renderListOnly();
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        renderListOnly();
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      selectCompany(filtered[activeIndex]);
    }
  };

  searchInput?.addEventListener('input', () => {
    query = searchInput.value;
    applyFilter();
  });

  backdrop.addEventListener('click', (rawEvent: Event) => {
    const e = rawEvent as MouseEvent;
    if (e.target === backdrop) {
      cleanup();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-anke-f3-close="1"]')) {
      cleanup();
      return;
    }
    if (target?.closest('[data-anke-f3-create="1"]')) {
      cleanup();
      options.onCreateNew?.();
      return;
    }
    const row = target?.closest<HTMLElement>('[data-anke-f3-idx]');
    if (row) {
      const idx = Number(row.getAttribute('data-anke-f3-idx'));
      if (Number.isInteger(idx) && filtered[idx]) {
        selectCompany(filtered[idx]);
      }
    }
  });

  window.addEventListener('keydown', onWindowKeyDown, true);
  activeF3Cleanup = cleanup;

  searchInput?.focus();

  // If caller did not pass a pre-loaded list, hydrate asynchronously from encrypted vault directory
  if (!options.companies) {
    void listCompanyDirectory({
      vault: options.vault,
      includeDemoSandbox: options.includeDemoSandbox,
      includeArchived: options.includeArchived,
    }).then((loaded) => {
      if (!openState) return;
      allCompanies = loaded;
      applyFilter();
    });
  }

  return {
    close: cleanup,
    isOpen: () => openState,
  };
}

/**
 * Registers a global `F3` shortcut and `anke:open-f3-switcher` event listener
 * so any screen in Anke Cloud OS can invoke the Left-Overlay Company Switcher seamlessly.
 */
export function attachGlobalF3CompanySwitcher(
  onCompanySelected: (company: AnkeCompanyDirectoryEntry) => void | Promise<void>,
  options: F3CompanySwitcherOptions = {}
): () => void {
  if (typeof window === 'undefined') return () => {};

  const onKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (isF3CompanySwitcherOpen()) {
        closeF3CompanySwitcher();
      } else {
        openF3CompanySwitcher(onCompanySelected, options);
      }
    }
  };

  const onCustomOpen = (): void => {
    openF3CompanySwitcher(onCompanySelected, options);
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('anke:open-f3-switcher', onCustomOpen);

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('anke:open-f3-switcher', onCustomOpen);
  };
}

// ============================================================================
// 3. Safe Company Deactivation & Snapshot Guard (Rules 11 & 36)
// ============================================================================

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5000);
}

/**
 * Strictly guards company archival/removal against accidental deletion (Rules 11 & 36):
 * 1. Verifies the company's salted SHA-256 Vault Passcode / PIN.
 * 2. Generates a full AES-256 encrypted `.anke` vault snapshot (`Blob`) and automatically
 *    triggers a browser download (`CMP_XXXXX_snapshot_YYYY-MM-DD.anke`).
 * 3. Only after passcode verification AND snapshot creation succeed does it archive
 *    (`mode: 'archive'`) or remove the local vault folder (`mode: 'remove'`).
 */
export async function deactivateCompanyWithSnapshot(
  companyId: string,
  enteredPasscode: string,
  options: DeactivateCompanyOptions = {}
): Promise<DeactivateCompanyResult> {
  const safeId = normalizeCompanyId(companyId);
  if (safeId === ANKE_DEMO_COMPANY_ID) {
    throw new Error('Demo Sandbox cannot be permanently deleted; use Reset Demo Sandbox instead.');
  }

  const vault = options.vault ?? ankeVaultEngine;
  const mode: 'archive' | 'remove' = options.mode === 'remove' ? 'remove' : 'archive';

  const companyFile = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  if (!companyFile) {
    throw new Error(`Company vault ${safeId} was not found.`);
  }

  const passcodeValid = await verifyCompanyPasscode(companyFile, enteredPasscode);
  if (!passcodeValid) {
    throw new Error('Invalid company passcode. Deactivation blocked and vault remains intact.');
  }

  // Mandatory full encrypted `.anke` snapshot BEFORE any archival or removal (Rule 36)
  const snapshotBlob = await vault.exportFullCompanyVault(
    safeId,
    options.passphraseOrCompanyKey
  );
  const dateStamp = new Date().toISOString().slice(0, 10);
  const snapshotFileName = `${safeId}_snapshot_${dateStamp}.anke`;

  if (options.triggerDownload !== false) {
    triggerBrowserBlobDownload(snapshotBlob, snapshotFileName);
  }

  const deactivatedAt = new Date().toISOString();
  let removedFilesCount = 0;

  if (mode === 'remove') {
    removedFilesCount = await vault.deleteCompanyVaultLocal(safeId);
    const dir = await loadDirectoryEntries(vault);
    await saveDirectoryEntries(
      vault,
      dir.filter((e) => e.companyId !== safeId),
      options.skipCloudSync
    );
  } else {
    const archivedCompany: AnkeCompanyFile = {
      ...companyFile,
      archived: true,
      archivedAt: deactivatedAt,
      updatedAt: deactivatedAt,
    };
    await vault.saveVaultPartition(safeId, 'company', archivedCompany, {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
    const dir = await loadDirectoryEntries(vault);
    const updatedDir = dir.map((entry) =>
      entry.companyId === safeId
        ? {
            ...entry,
            archived: true,
            syncBadge: 'Archived' as AnkeCompanySyncBadge,
            updatedAt: deactivatedAt,
          }
        : entry
    );
    await saveDirectoryEntries(vault, updatedDir, options.skipCloudSync);
  }

  if (activeCompanyContext?.companyId === safeId) {
    activeCompanyContext = null;
  }

  return {
    companyId: safeId,
    mode,
    snapshotFileName,
    snapshotBlob,
    removedFilesCount,
    deactivatedAt,
  };
}

/**
 * Opens a Matte Ivory Passcode + Snapshot Deactivation confirmation modal (zero `window.confirm`).
 */
export function openCompanyDeactivationModal(
  companyId: string,
  companyName: string,
  options: DeactivateCompanyOptions & {
    onDeactivated?: (result: DeactivateCompanyResult) => void;
    onClose?: () => void;
  } = {}
): { close: () => void } {
  if (typeof document === 'undefined' || !document.body) {
    return { close: () => {} };
  }

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-deact-backdrop anke-no-print';
  backdrop.innerHTML = `
    <div class="anke-deact-card" role="dialog" aria-modal="true" aria-label="Safe Company Deactivation">
      <div class="anke-deact-header">
        <strong>Safe Company Deactivation &amp; Snapshot Guard</strong>
        <button type="button" class="anke-fuzzy-close-btn" data-deact-close="1" aria-label="Close">&times;</button>
      </div>
      <form class="anke-deact-body" data-deact-form="1">
        <div style="font-size: 13px;">
          Deactivating <strong>${escapeAnkeHtml(companyName)}</strong> (<code>${escapeAnkeHtml(companyId)}</code>).
        </div>
        <div class="anke-cm-hint">
          Before archiving or removing this vault folder, Anke Cloud OS will automatically download a complete AES-256 encrypted <code>.anke</code> backup snapshot.
        </div>
        <div class="anke-cm-field">
          <label class="anke-cm-label" for="anke-deact-mode">Deactivation Action</label>
          <select id="anke-deact-mode" class="anke-select" data-deact-mode="1">
            <option value="archive">Archive Company (Keep encrypted vault, hide from active list)</option>
            <option value="remove">Download Snapshot &amp; Remove Local Vault Folder</option>
          </select>
        </div>
        <div class="anke-cm-field">
          <label class="anke-cm-label" for="anke-deact-passcode">Confirm Company Vault Passcode / PIN *</label>
          <input
            id="anke-deact-passcode"
            type="password"
            class="anke-input"
            data-deact-passcode="1"
            placeholder="Enter company passcode to authorize"
            required
          />
        </div>
        <div class="anke-cm-hint is-error" data-deact-error="1" role="alert"></div>
        <div class="anke-deact-footer">
          <button type="button" class="anke-btn" data-deact-close="1">Cancel [Esc]</button>
          <button type="submit" class="anke-btn anke-btn-primary">Export .anke Snapshot &amp; Proceed</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = (): void => {
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
    options.onClose?.();
  };

  const onKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const form = backdrop.querySelector<HTMLFormElement>('[data-deact-form="1"]');
  const modeSel = backdrop.querySelector<HTMLSelectElement>('[data-deact-mode="1"]');
  const passInput = backdrop.querySelector<HTMLInputElement>('[data-deact-passcode="1"]');
  const errEl = backdrop.querySelector<HTMLElement>('[data-deact-error="1"]');

  form?.addEventListener('submit', (e: Event) => {
    e.preventDefault();
    const entered = passInput?.value || '';
    const selectedMode = modeSel?.value === 'remove' ? 'remove' : 'archive';
    void deactivateCompanyWithSnapshot(companyId, entered, {
      ...options,
      mode: selectedMode,
    })
      .then((res) => {
        showToast(`Snapshot ${res.snapshotFileName} exported & company ${res.mode === 'remove' ? 'removed' : 'archived'}.`, 'success', 2400);
        close();
        options.onDeactivated?.(res);
      })
      .catch((err) => {
        if (errEl) {
          errEl.textContent = err instanceof Error ? err.message : 'Deactivation failed.';
        }
        passInput?.focus();
      });
  });

  backdrop.addEventListener('click', (rawEvent: Event) => {
    const e = rawEvent as MouseEvent;
    if (e.target === backdrop || (e.target as HTMLElement | null)?.closest('[data-deact-close="1"]')) {
      close();
    }
  });

  window.addEventListener('keydown', onKeyDown, true);
  passInput?.focus();

  return { close };
}
