/**
 * Anke Cloud OS — Configurable Workspace Preferences, F12 Drawer & Sticky Date Engine
 * Strictly enforces Rules 1, 2, 3, 22, 27, 65, 66, 67, 88, and 91.
 *
 * Capabilities:
 * 1. F12: Configure Optional Fields Overlay (Rule 27)
 * 2. Sticky Date Engine — On / Off per Company (Rule 22)
 * 3. Table Density (Compact vs Comfortable) & Vault Auto-Save Interval (Rules 1 & 88)
 *    persisted in the active company's AES-256 encrypted `company.anke` settings file.
 */

import {
  ANKE_SYNC_DEBOUNCE_MS,
  AnkeCompanyFile,
  AnkeVaultEngine,
  ankeVaultEngine,
  normalizeCompanyId,
} from '../core/anke-vault-engine';

// ────────────────────────────────────────────────────────────────────────────
// Types & Constants
// ────────────────────────────────────────────────────────────────────────────

export type AnkeTableDensity = 'compact' | 'comfortable';
export type AnkeAutoSaveDebounceMs = 1000 | 2000 | 5000;

export const ANKE_AUTO_SAVE_INTERVAL_OPTIONS: readonly AnkeAutoSaveDebounceMs[] = [
  1000,
  2000,
  5000,
];

export type AnkeOptionalFieldKey =
  | 'showTransporterVehicle'
  | 'showOrderChallanRef'
  | 'showLineDiscountPct'
  | 'showPartyLiveBalance'
  | 'confirmBeforeSave';

export interface AnkeWorkspacePreferences {
  /** Toggle Transporter Name & Vehicle Number fields on vouchers. */
  showTransporterVehicle: boolean;
  /** Toggle Order No. / Delivery Challan reference fields on vouchers. */
  showOrderChallanRef: boolean;
  /** Toggle line-item Discount % column on vouchers. */
  showLineDiscountPct: boolean;
  /** Toggle live Party Closing Balance indicator on vouchers. */
  showPartyLiveBalance: boolean;
  /** Require explicit Yes/No confirmation before committing voucher saves. */
  confirmBeforeSave: boolean;
  /** Retain the last entered voucher date across consecutive entries (Rule 22). */
  stickyDateEnabled: boolean;
  /** Table row vertical density applied to `.anke-shell` tables (Rule 1). */
  tableDensity: AnkeTableDensity;
  /** Cloud vault background sync debounce interval in milliseconds (Rule 88). */
  autoSaveDebounceMs: AnkeAutoSaveDebounceMs;
}

export interface AnkeF12FieldDefinition {
  key: AnkeOptionalFieldKey;
  label: string;
  hint: string;
}

export const DEFAULT_ANKE_WORKSPACE_PREFERENCES: Readonly<AnkeWorkspacePreferences> = {
  showTransporterVehicle: false,
  showOrderChallanRef: false,
  showLineDiscountPct: false,
  showPartyLiveBalance: true,
  confirmBeforeSave: true,
  stickyDateEnabled: true,
  tableDensity: 'compact',
  autoSaveDebounceMs: ANKE_SYNC_DEBOUNCE_MS as AnkeAutoSaveDebounceMs,
};

export const F12_OPTIONAL_FIELD_DEFINITIONS: readonly AnkeF12FieldDefinition[] = [
  {
    key: 'showTransporterVehicle',
    label: 'Show Transporter & Vehicle No.',
    hint: 'Display dispatch transporter details and vehicle registration on vouchers.',
  },
  {
    key: 'showOrderChallanRef',
    label: 'Show Order / Challan Ref',
    hint: 'Display purchase order and delivery challan reference fields.',
  },
  {
    key: 'showLineDiscountPct',
    label: 'Show Line Discount %',
    hint: 'Add a per-line percentage discount column to item and service grids.',
  },
  {
    key: 'showPartyLiveBalance',
    label: 'Show Party Live Balance',
    hint: 'Show real-time closing Dr/Cr balance beside the selected Party ledger.',
  },
  {
    key: 'confirmBeforeSave',
    label: 'Confirm Before Save',
    hint: 'Prompt a quick Yes/No confirmation bar before committing entries.',
  },
];

export interface StickyDateOptions {
  /** Explicit override for whether Sticky Date is enabled; defaults to per-company setting. */
  stickyDateEnabled?: boolean;
}

export interface WorkspacePreferencesStorageOptions {
  /** Custom AnkeVaultEngine instance (defaults to global `ankeVaultEngine`). */
  vault?: AnkeVaultEngine;
  /** Optional explicit company vault encryption key. */
  passphraseOrCompanyKey?: string;
  /** Skip debounced cloud sync during local-only saves or tests. */
  skipCloudSync?: boolean;
  /** Optional shell root element for immediate table density class updates. */
  shellEl?: HTMLElement | null;
}

export interface OpenF12ConfigDrawerOptions extends WorkspacePreferencesStorageOptions {
  /** Active company ID — when provided, preferences also persist into encrypted `company.anke`. */
  companyId?: string;
  /** Optional callback fired whenever the F12 drawer closes (Save or Esc/Cancel). */
  onClose?: () => void;
}

export interface AnkeF12DrawerHandle {
  close: () => void;
  isOpen: () => boolean;
  getDraftPreferences: () => AnkeWorkspacePreferences;
}

// ────────────────────────────────────────────────────────────────────────────
// Normalization & Validation Helpers (Rule 91)
// ────────────────────────────────────────────────────────────────────────────

function escapePrefHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseAutoSaveDebounceMs(value: unknown): AnkeAutoSaveDebounceMs {
  const num = Number(value);
  if (num === 1000 || num === 2000 || num === 5000) {
    return num;
  }
  return DEFAULT_ANKE_WORKSPACE_PREFERENCES.autoSaveDebounceMs;
}

function parseTableDensity(value: unknown): AnkeTableDensity {
  return value === 'comfortable' ? 'comfortable' : 'compact';
}

/**
 * Safely normalizes a partial or untrusted preferences payload into a complete
 * `AnkeWorkspacePreferences` object with valid defaults.
 */
export function normalizeWorkspacePreferences(
  raw?: Partial<Record<keyof AnkeWorkspacePreferences, unknown>> | null
): AnkeWorkspacePreferences {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    showTransporterVehicle:
      typeof src.showTransporterVehicle === 'boolean'
        ? src.showTransporterVehicle
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.showTransporterVehicle,
    showOrderChallanRef:
      typeof src.showOrderChallanRef === 'boolean'
        ? src.showOrderChallanRef
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.showOrderChallanRef,
    showLineDiscountPct:
      typeof src.showLineDiscountPct === 'boolean'
        ? src.showLineDiscountPct
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.showLineDiscountPct,
    showPartyLiveBalance:
      typeof src.showPartyLiveBalance === 'boolean'
        ? src.showPartyLiveBalance
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.showPartyLiveBalance,
    confirmBeforeSave:
      typeof src.confirmBeforeSave === 'boolean'
        ? src.confirmBeforeSave
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.confirmBeforeSave,
    stickyDateEnabled:
      typeof src.stickyDateEnabled === 'boolean'
        ? src.stickyDateEnabled
        : DEFAULT_ANKE_WORKSPACE_PREFERENCES.stickyDateEnabled,
    tableDensity: parseTableDensity(src.tableDensity),
    autoSaveDebounceMs: parseAutoSaveDebounceMs(src.autoSaveDebounceMs),
  };
}

/**
 * Validates and normalizes an ISO calendar date string (`YYYY-MM-DD`).
 * Rejects impossible calendar dates such as `2026-02-31`.
 */
export function normalizeIsoDateString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ────────────────────────────────────────────────────────────────────────────
// 2. Sticky Date Engine (Rule 22 — On / Off per Company)
// ────────────────────────────────────────────────────────────────────────────

const stickyDateByCompany = new Map<string, string>();
const stickyDateEnabledByCompany = new Map<string, boolean>();

/**
 * Enables or disables the Sticky Date Engine for the specified company.
 */
export function setStickyDateEnabled(companyId: string, enabled: boolean): boolean {
  const safeId = normalizeCompanyId(companyId);
  const flag = Boolean(enabled);
  stickyDateEnabledByCompany.set(safeId, flag);
  return flag;
}

/**
 * Returns whether Sticky Date is enabled for the specified company (default: `true`).
 */
export function isStickyDateEnabled(companyId: string): boolean {
  const safeId = normalizeCompanyId(companyId);
  const stored = stickyDateEnabledByCompany.get(safeId);
  return stored === undefined ? DEFAULT_ANKE_WORKSPACE_PREFERENCES.stickyDateEnabled : stored;
}

/**
 * Records the last valid voucher date entered by the user for a company so consecutive
 * voucher entries automatically retain that date when Sticky Date is enabled.
 */
export function recordStickyVoucherDate(companyId: string, enteredIso: string): string | null {
  const safeId = normalizeCompanyId(companyId);
  const validIso = normalizeIsoDateString(enteredIso);
  if (!validIso) return null;
  stickyDateByCompany.set(safeId, validIso);
  return validIso;
}

/**
 * Returns the active voucher date to pre-fill for a new voucher entry:
 * - When Sticky Date is `On` and a previous voucher date was recorded for `companyId`,
 *   returns that sticky date.
 * - When Sticky Date is `Off` (or no previous date has been recorded yet), returns `todayIso`.
 */
export function getEffectiveVoucherDate(
  companyId: string,
  todayIso: string,
  options?: StickyDateOptions
): string {
  const safeId = normalizeCompanyId(companyId);
  const normalizedToday = normalizeIsoDateString(todayIso) ?? getLocalTodayIso();
  const enabled =
    typeof options?.stickyDateEnabled === 'boolean'
      ? options.stickyDateEnabled
      : isStickyDateEnabled(safeId);

  if (!enabled) {
    return normalizedToday;
  }

  const remembered = stickyDateByCompany.get(safeId);
  return remembered ?? normalizedToday;
}

/**
 * Clears the stored sticky voucher date for a company (useful on company switch or reset).
 */
export function clearStickyVoucherDate(companyId: string): void {
  const safeId = normalizeCompanyId(companyId);
  stickyDateByCompany.delete(safeId);
}

// ────────────────────────────────────────────────────────────────────────────
// 3. Table Density & Encrypted `company.anke` Persistence (Rules 1, 67, 88)
// ────────────────────────────────────────────────────────────────────────────

const DENSITY_COMPACT_CLASS = 'anke-density-compact';
const DENSITY_COMFORTABLE_CLASS = 'anke-density-comfortable';

/**
 * Applies `.anke-density-compact` or `.anke-density-comfortable` directly to the provided
 * `.anke-shell` element (or to all `.anke-shell` elements in the document when omitted).
 */
export function applyTableDensityToShell(
  density: AnkeTableDensity,
  rootEl?: HTMLElement | null
): AnkeTableDensity {
  const normalized = parseTableDensity(density);
  const targets: HTMLElement[] = [];

  if (rootEl) {
    targets.push(rootEl);
  } else if (typeof document !== 'undefined') {
    document.querySelectorAll<HTMLElement>('.anke-shell').forEach((el) => targets.push(el));
  }

  for (const el of targets) {
    el.classList.remove(DENSITY_COMPACT_CLASS, DENSITY_COMFORTABLE_CLASS);
    el.classList.add(
      normalized === 'comfortable' ? DENSITY_COMFORTABLE_CLASS : DENSITY_COMPACT_CLASS
    );
    el.setAttribute('data-anke-density', normalized);
  }

  return normalized;
}

function buildMinimalCompanyFile(companyId: string): AnkeCompanyFile {
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    schemaVersion: 1,
    companyId,
    name: companyId,
    fyStart: `${fyStartYear}-04-01`,
    fyEnd: `${fyStartYear + 1}-03-31`,
    lockDate: null,
    features: {
      enableGst: true,
      enableInventory: true,
      enableBillByBill: true,
      enableCostCenters: false,
      enableMultiGodown: false,
      enableBatchExpiry: false,
      enableTdsTcs: false,
      enableMultiCurrency: false,
      enableBudgets: false,
      enablePayroll: false,
    },
    voucherNumbering: {},
    updatedAt: now.toISOString(),
  };
}

/**
 * Persists workspace preferences (`F12` optional fields, Sticky Date toggle, Table Density,
 * and Vault Auto-Save Interval) into the active company's AES-256 encrypted `company.anke`
 * vault partition (zero plain-text JSON ever stored — Rule 67), and immediately applies
 * Sticky Date, Table Density, and Vault Auto-Save debounce timing.
 */
export async function saveCompanyWorkspacePreferences(
  companyId: string,
  prefs: Partial<AnkeWorkspacePreferences>,
  options: WorkspacePreferencesStorageOptions = {}
): Promise<AnkeWorkspacePreferences> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const existing = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const prevPrefs = normalizeWorkspacePreferences(
    existing?.workspacePreferences as Partial<AnkeWorkspacePreferences> | undefined
  );
  const merged = normalizeWorkspacePreferences({
    ...prevPrefs,
    ...prefs,
  });

  const nextCompanyFile: AnkeCompanyFile = {
    ...(existing ?? buildMinimalCompanyFile(safeId)),
    companyId: safeId,
    workspacePreferences: merged,
    updatedAt: new Date().toISOString(),
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  setStickyDateEnabled(safeId, merged.stickyDateEnabled);
  vault.setSyncDebounceMs(merged.autoSaveDebounceMs);
  applyTableDensityToShell(merged.tableDensity, options.shellEl);

  return merged;
}

/**
 * Loads and decrypts workspace preferences from the active company's `company.anke`
 * vault partition, falling back safely to defaults when not yet configured, and applies
 * Sticky Date, Table Density, and Vault Auto-Save debounce timing immediately.
 */
export async function loadCompanyWorkspacePreferences(
  companyId: string,
  options: WorkspacePreferencesStorageOptions = {}
): Promise<AnkeWorkspacePreferences> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const existing = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });

  const prefs = normalizeWorkspacePreferences(
    existing?.workspacePreferences as Partial<AnkeWorkspacePreferences> | undefined
  );

  setStickyDateEnabled(safeId, prefs.stickyDateEnabled);
  vault.setSyncDebounceMs(prefs.autoSaveDebounceMs);
  applyTableDensityToShell(prefs.tableDensity, options.shellEl);

  return prefs;
}

// ────────────────────────────────────────────────────────────────────────────
// 1. F12: Configure Optional Fields Overlay (Rule 27)
// ────────────────────────────────────────────────────────────────────────────

const F12_BACKDROP_ID = 'anke-f12-config-backdrop';

let activeF12DrawerCleanup: (() => void) | null = null;

function formatIntervalLabel(ms: AnkeAutoSaveDebounceMs): string {
  return `${ms / 1000}s (${ms} ms)`;
}

/**
 * Pure HTML renderer for the F12: Configure Optional Fields Drawer.
 * Follows the fixed 60-30-10 Matte Corporate Palette (`#FDFBF7`, `#333333`, `#800000`, `#D4AF37`).
 */
export function renderF12ConfigDrawerHtml(
  screenType: string,
  currentPrefs?: Partial<AnkeWorkspacePreferences> | null
): string {
  const prefs = normalizeWorkspacePreferences(currentPrefs);
  const safeScreen = escapePrefHtml((screenType || 'Workspace').trim() || 'Workspace');

  const optionalRowsHtml = F12_OPTIONAL_FIELD_DEFINITIONS.map((field) => {
    const isYes = prefs[field.key];
    return `
      <div class="anke-f12-row" data-f12-row="${field.key}">
        <div class="anke-f12-row-info">
          <label class="anke-f12-row-label" for="anke-f12-${field.key}">${escapePrefHtml(field.label)}</label>
          <div class="anke-f12-row-hint">${escapePrefHtml(field.hint)}</div>
        </div>
        <div class="anke-f12-control">
          <select
            id="anke-f12-${field.key}"
            class="anke-select"
            data-f12-field="${field.key}"
            data-f12-control="true"
            aria-label="${escapePrefHtml(field.label)}"
          >
            <option value="true"${isYes ? ' selected' : ''}>Yes</option>
            <option value="false"${!isYes ? ' selected' : ''}>No</option>
          </select>
        </div>
      </div>
    `;
  }).join('');

  const intervalOptionsHtml = ANKE_AUTO_SAVE_INTERVAL_OPTIONS.map((ms) => {
    const selected = prefs.autoSaveDebounceMs === ms ? ' selected' : '';
    return `<option value="${ms}"${selected}>${escapePrefHtml(formatIntervalLabel(ms))}</option>`;
  }).join('');

  return `
    <div
      class="anke-f12-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="anke-f12-drawer-title"
      data-screen-type="${safeScreen}"
    >
      <div class="anke-f12-header">
        <div>
          <h3 id="anke-f12-drawer-title" class="anke-f12-title">F12: Configure — ${safeScreen}</h3>
          <div class="anke-f12-sub">Optional fields, Sticky Date, table density &amp; encrypted .anke vault sync</div>
        </div>
        <button
          type="button"
          class="anke-btn anke-btn-ghost anke-btn-sm"
          data-f12-action="close"
          aria-label="Close F12 Configuration"
        >
          Esc · Close
        </button>
      </div>

      <div class="anke-f12-body">
        <div class="anke-f12-section">
          <div class="anke-f12-section-title">Optional Screen Fields (Rule 27)</div>
          ${optionalRowsHtml}
        </div>

        <div class="anke-f12-section">
          <div class="anke-f12-section-title">Entry Flow, Density &amp; Encrypted Vault Sync</div>

          <div class="anke-f12-row" data-f12-row="stickyDateEnabled">
            <div class="anke-f12-row-info">
              <label class="anke-f12-row-label" for="anke-f12-stickyDateEnabled">Sticky Voucher Date</label>
              <div class="anke-f12-row-hint">Retain the last entered voucher date across consecutive entries (On / Off).</div>
            </div>
            <div class="anke-f12-control">
              <select
                id="anke-f12-stickyDateEnabled"
                class="anke-select"
                data-f12-field="stickyDateEnabled"
                data-f12-control="true"
                aria-label="Sticky Voucher Date"
              >
                <option value="true"${prefs.stickyDateEnabled ? ' selected' : ''}>On</option>
                <option value="false"${!prefs.stickyDateEnabled ? ' selected' : ''}>Off</option>
              </select>
            </div>
          </div>

          <div class="anke-f12-row" data-f12-row="tableDensity">
            <div class="anke-f12-row-info">
              <label class="anke-f12-row-label" for="anke-f12-tableDensity">Table Row Density</label>
              <div class="anke-f12-row-hint">Switch between high-density Compact rows and spacious Comfortable rows.</div>
            </div>
            <div class="anke-f12-control">
              <select
                id="anke-f12-tableDensity"
                class="anke-select"
                data-f12-field="tableDensity"
                data-f12-control="true"
                aria-label="Table Row Density"
              >
                <option value="compact"${prefs.tableDensity === 'compact' ? ' selected' : ''}>Compact</option>
                <option value="comfortable"${prefs.tableDensity === 'comfortable' ? ' selected' : ''}>Comfortable</option>
              </select>
            </div>
          </div>

          <div class="anke-f12-row" data-f12-row="autoSaveDebounceMs">
            <div class="anke-f12-row-info">
              <label class="anke-f12-row-label" for="anke-f12-autoSaveDebounceMs">Vault Auto-Save Interval</label>
              <div class="anke-f12-row-hint">Background debounce interval for syncing encrypted .anke partitions.</div>
            </div>
            <div class="anke-f12-control">
              <select
                id="anke-f12-autoSaveDebounceMs"
                class="anke-select"
                data-f12-field="autoSaveDebounceMs"
                data-f12-control="true"
                aria-label="Vault Auto-Save Interval"
              >
                ${intervalOptionsHtml}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="anke-f12-footer">
        <div class="anke-f12-footer-hint">↑/↓ Navigate · Enter Next · Ctrl+A Save · Esc Cancel</div>
        <div class="anke-f12-footer-actions">
          <button
            type="button"
            class="anke-btn anke-btn-ghost anke-btn-sm"
            data-f12-action="cancel"
          >
            Cancel [Esc]
          </button>
          <button
            type="button"
            class="anke-btn anke-btn-primary anke-btn-sm"
            data-f12-action="save"
          >
            Accept &amp; Save [Ctrl+A]
          </button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Closes any currently open F12: Configure drawer and restores focus cleanly.
 */
export function closeF12ConfigDrawer(): void {
  if (activeF12DrawerCleanup) {
    const cleanup = activeF12DrawerCleanup;
    activeF12DrawerCleanup = null;
    cleanup();
    return;
  }
  if (typeof document !== 'undefined') {
    document.getElementById(F12_BACKDROP_ID)?.remove();
  }
}

/**
 * Returns true if the F12: Configure drawer is currently open in the DOM.
 */
export function isF12ConfigDrawerOpen(): boolean {
  return activeF12DrawerCleanup !== null;
}

function readDraftFromDrawer(root: HTMLElement, base: AnkeWorkspacePreferences): AnkeWorkspacePreferences {
  const getVal = (field: keyof AnkeWorkspacePreferences): string | null => {
    const el = root.querySelector<HTMLSelectElement>(`[data-f12-field="${field}"]`);
    return el ? el.value : null;
  };

  const toBool = (val: string | null, fallback: boolean): boolean => {
    if (val === 'true') return true;
    if (val === 'false') return false;
    return fallback;
  };

  return normalizeWorkspacePreferences({
    showTransporterVehicle: toBool(getVal('showTransporterVehicle'), base.showTransporterVehicle),
    showOrderChallanRef: toBool(getVal('showOrderChallanRef'), base.showOrderChallanRef),
    showLineDiscountPct: toBool(getVal('showLineDiscountPct'), base.showLineDiscountPct),
    showPartyLiveBalance: toBool(getVal('showPartyLiveBalance'), base.showPartyLiveBalance),
    confirmBeforeSave: toBool(getVal('confirmBeforeSave'), base.confirmBeforeSave),
    stickyDateEnabled: toBool(getVal('stickyDateEnabled'), base.stickyDateEnabled),
    tableDensity: getVal('tableDensity') ?? base.tableDensity,
    autoSaveDebounceMs: getVal('autoSaveDebounceMs') ?? base.autoSaveDebounceMs,
  });
}

/**
 * Opens the `F12: Configure` Optional Fields Drawer over the active voucher or report screen.
 * Supports full keyboard navigation (`↑`/`↓`, `Enter`, `Ctrl+A` Save, `Esc`/`F12` Cancel)
 * with zero focus loss when closed.
 */
export function openF12ConfigDrawer(
  screenType: string,
  currentPrefs: Partial<AnkeWorkspacePreferences> | null | undefined,
  onSave: (nextPrefs: AnkeWorkspacePreferences) => void | Promise<void>,
  options: OpenF12ConfigDrawerOptions = {}
): AnkeF12DrawerHandle {
  closeF12ConfigDrawer();

  const initialPrefs = normalizeWorkspacePreferences(currentPrefs);
  let openState = true;

  if (typeof document === 'undefined' || !document.body) {
    return {
      close: () => {
        openState = false;
      },
      isOpen: () => openState,
      getDraftPreferences: () => ({ ...initialPrefs }),
    };
  }

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const backdrop = document.createElement('div');
  backdrop.id = F12_BACKDROP_ID;
  backdrop.className = 'anke-f12-backdrop';
  backdrop.innerHTML = renderF12ConfigDrawerHtml(screenType, initialPrefs);
  document.body.appendChild(backdrop);

  const controls = Array.from(
    backdrop.querySelectorAll<HTMLSelectElement>('[data-f12-control="true"]')
  );

  const restoreFocus = (): void => {
    if (previousFocus && document.contains(previousFocus)) {
      previousFocus.focus();
    }
  };

  const cleanup = (): void => {
    if (!openState) return;
    openState = false;
    window.removeEventListener('keydown', onWindowKeyDown, true);
    backdrop.remove();
    if (activeF12DrawerCleanup === cleanup) {
      activeF12DrawerCleanup = null;
    }
    restoreFocus();
    options.onClose?.();
  };

  const commitSave = (): void => {
    const nextPrefs = readDraftFromDrawer(backdrop, initialPrefs);

    // Apply immediate visual & runtime preferences
    applyTableDensityToShell(nextPrefs.tableDensity, options.shellEl);
    const vault = options.vault ?? ankeVaultEngine;
    vault.setSyncDebounceMs(nextPrefs.autoSaveDebounceMs);
    if (options.companyId) {
      setStickyDateEnabled(options.companyId, nextPrefs.stickyDateEnabled);
      void saveCompanyWorkspacePreferences(options.companyId, nextPrefs, {
        vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        shellEl: options.shellEl,
      });
    }

    cleanup();
    void onSave(nextPrefs);
  };

  const focusControlAt = (index: number): void => {
    if (controls.length === 0) return;
    const bounded = Math.max(0, Math.min(controls.length - 1, index));
    controls[bounded]?.focus();
  };

  const onWindowKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    const isMod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (e.key === 'Escape' || (e.key === 'F12' && !isMod && !e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      return;
    }

    if (isMod && keyLower === 'a') {
      e.preventDefault();
      e.stopPropagation();
      commitSave();
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    const idx = controls.indexOf(activeEl as HTMLSelectElement);

    if (e.key === 'ArrowDown' && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      focusControlAt(idx < 0 ? 0 : (idx + 1) % controls.length);
      return;
    }

    if (e.key === 'ArrowUp' && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      focusControlAt(idx < 0 ? controls.length - 1 : (idx - 1 + controls.length) % controls.length);
      return;
    }

    if (e.key === 'Enter' && !isMod && !e.altKey) {
      if (activeEl instanceof HTMLButtonElement) return;
      e.preventDefault();
      e.stopPropagation();
      if (idx >= 0 && idx < controls.length - 1) {
        focusControlAt(idx + 1);
      } else {
        commitSave();
      }
    }
  };

  backdrop.addEventListener('click', (rawEvent: Event) => {
    const e = rawEvent as MouseEvent;
    if (e.target === backdrop) {
      cleanup();
      return;
    }
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-f12-action]');
    if (!target) return;
    const action = target.dataset.f12Action;
    if (action === 'close' || action === 'cancel') {
      cleanup();
    } else if (action === 'save') {
      commitSave();
    }
  });

  window.addEventListener('keydown', onWindowKeyDown, true);
  activeF12DrawerCleanup = cleanup;

  if (controls.length > 0) {
    controls[0].focus();
  }

  return {
    close: cleanup,
    isOpen: () => openState,
    getDraftPreferences: () =>
      openState ? readDraftFromDrawer(backdrop, initialPrefs) : { ...initialPrefs },
  };
}
