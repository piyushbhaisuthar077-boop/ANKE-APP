/**
 * ANKE CLOUD OS — LEDGER DIRECTORY, DUPLICATE LEDGER MERGE & BULK CSV/EXCEL IMPORT WIZARD
 * Enforces Rules 1, 2, 3, 5, 11, 16, 17, 18, 19, 26, 32, 39, 62, 63, 65, 66, 67, 68, 69,
 * 73, 77, 88, 91, 92, 97, and 100.
 *
 * Capabilities:
 * 1. Full-Width Virtual-Scrolled Ledger Directory (`openLedgerDirectory`):
 *    - 60-30-10 Matte Corporate Palette (`#FDFBF7` Ivory, `#333333` Charcoal, `#800000` Maroon,
 *      `#D4AF37` Soft Gold focus ring) using `createVirtualScrollTable` & `attachUniversalAnkeKeyboard`
 *      (`↑`/`↓` row navigation, `Enter` drill-down to Ledger Vouchers, `Ctrl+Enter` alter via
 *      `openLedgerMasterForm`, `Alt+C` create new ledger, `Delete` guarded by Rule 11).
 *    - Left-Overlay fuzzy filter drawer (Rule 100) by Account Group, GST Registration Type, or
 *      MSME status, plus live Opening Balance Difference alert banner (`computeOpeningBalanceSummary`).
 * 2. Safe Duplicate Ledger Merge Utility (`executeDuplicateLedgerMerge`, `openDuplicateLedgerMerge`):
 *    - Validates compatible group nature and prevents self-merge.
 *    - Atomically re-links all historical vouchers, line items, and bill-by-bill references
 *      (`New Ref` / `Agst Ref`) across all Financial Year partitions (`vouchers_YYYY_YY.anke`)
 *      to the Target Ledger, consolidates opening balances to exact 1-paisa precision, deletes the
 *      duplicate from `masters.anke`, logs full snapshot to `edit_log.anke`, and refreshes the
 *      `AnkeAccountingEngine` `Map` lookup index.
 * 3. Bulk CSV / Excel Party & Ledger Import Wizard (`parseBulkLedgerImportText`,
 *    `validateBulkImportRows`, `commitBulkLedgerImport`, `openBulkMasterImportWizard`):
 *    - Uploads `.csv` or parses pasted Excel/TSV/CSV rows (`Ledger Name, Under Group, Opening
 *      Balance, Dr/Cr, GSTIN, PAN, State, Mobile, Address`).
 *    - Sanitizes every cell against XSS and CSV formula injection (`=`, `+`, `-`, `@` — Rule 91),
 *      validates 15-char GSTIN Mod-36 checksums (Rule 73), maps groups against the 28-group Chart
 *      of Accounts, previews valid vs flagged rows, and commits valid ledgers into `masters.anke`.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
} from '../core/anke-vault-engine';
import {
  AnkeAccountingEngine,
  AnkeEntrySide,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  roundToPaise,
  sanitizeTextInput,
  toPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  attachUniversalAnkeKeyboard,
  createVirtualScrollTable,
  escapeAnkeHtml,
  fuzzyFilterRecords,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  findIndianGstState,
  getActiveCompanyContext,
  validateGstinChecksum,
} from './company-manager';
import {
  AnkeAccountGroup,
  AnkeOpeningBalanceSummary,
  computeOpeningBalanceSummary,
  formatInrAmount,
  initializeDefaultChartOfAccounts,
  renderOpeningBalanceDifferenceBannerHtml,
} from './chart-of-accounts';
import {
  ANKE_LEDGER_GST_REG_TYPES,
  AnkeLedgerGstRegistrationType,
  AnkeLedgerMasterRecord,
  LedgerMasterDraft,
  LedgerVaultOptions,
  deleteLedgerMaster,
  findLinkedVoucherCountForLedger,
  getDefaultOpeningSideForGroup,
  loadAllLedgers,
  openLedgerMasterForm,
  validateLedgerPan,
} from './ledger-master';
import {
  checkRolePermission,
  getActiveCompanyRole,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// Constants & Types
// ============================================================================

export type AnkeLedgerMsmeFilter =
  | 'ALL'
  | 'MSME_ONLY'
  | 'Micro'
  | 'Small'
  | 'Medium'
  | 'NON_MSME';

export interface LedgerDirectoryFilters {
  query: string;
  groupId: string;
  gstRegistrationType: 'ALL' | AnkeLedgerGstRegistrationType;
  msmeFilter: AnkeLedgerMsmeFilter;
}

export const DEFAULT_LEDGER_DIRECTORY_FILTERS: LedgerDirectoryFilters = {
  query: '',
  groupId: 'ALL',
  gstRegistrationType: 'ALL',
  msmeFilter: 'ALL',
};

export interface OpenLedgerDirectoryOptions extends LedgerVaultOptions {
  companyId?: string;
  companyName?: string;
  initialFilters?: Partial<LedgerDirectoryFilters>;
  onDrillDownLedger?: (ledger: AnkeLedgerMasterRecord) => void;
  onLedgersChanged?: (ledgers: AnkeLedgerMasterRecord[]) => void;
  onClose?: () => void;
}

export interface AnkeLedgerDirectoryHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeLedgerMasterRecord>;
  refresh: () => Promise<void>;
  getLedgers: () => readonly AnkeLedgerMasterRecord[];
  getFilteredLedgers: () => readonly AnkeLedgerMasterRecord[];
  destroy: () => void;
}

export interface DuplicateMergeValidationResult {
  valid: boolean;
  reason?: string;
  sourceNature?: AnkeAccountGroup['nature'];
  targetNature?: AnkeAccountGroup['nature'];
}

export interface ConsolidatedOpeningResult {
  openingBalance: number;
  openingType: AnkeEntrySide;
  netDrPaise: number;
}

export interface VoucherRelinkResult {
  changed: boolean;
  voucher: AnkeVoucherRecord;
  relinkedEntriesCount: number;
  relinkedItemsCount: number;
  relinkedBillsCount: number;
}

export interface DuplicateLedgerMergeResult {
  success: boolean;
  error?: string;
  mergedTarget?: AnkeLedgerMasterRecord;
  removedSourceId?: string;
  relinkedVouchersCount: number;
  relinkedEntriesCount: number;
  relinkedItemsCount: number;
  relinkedBillsCount: number;
  updatedFyPartitions: string[];
  consolidatedOpening?: ConsolidatedOpeningResult;
}

export interface OpenDuplicateLedgerMergeOptions extends LedgerVaultOptions {
  companyId?: string;
  companyName?: string;
  initialSourceId?: string;
  initialTargetId?: string;
  onMerged?: (result: DuplicateLedgerMergeResult) => void;
  onClose?: () => void;
}

export interface AnkeDuplicateMergeHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  destroy: () => void;
}

export interface RawImportedLedgerRow {
  rowNumber: number;
  name: string;
  groupName: string;
  openingBalanceRaw: string;
  openingSideRaw: string;
  gstin: string;
  pan: string;
  stateRaw: string;
  mobile: string;
  address: string;
  alias?: string;
  email?: string;
  pinCode?: string;
  sanitizedWarnings: string[];
}

export interface ValidatedImportLedgerRow {
  rowNumber: number;
  status: 'VALID' | 'FLAGGED';
  issues: string[];
  sanitizedWarnings: string[];
  raw: RawImportedLedgerRow;
  matchedGroup: AnkeAccountGroup | null;
  draft: LedgerMasterDraft | null;
}

export interface BulkImportValidationSummary {
  rows: ValidatedImportLedgerRow[];
  totalRows: number;
  validCount: number;
  flaggedCount: number;
  sanitizedCount: number;
}

export interface BulkImportCommitResult {
  success: boolean;
  error?: string;
  importedCount: number;
  skippedCount: number;
  importedLedgers: AnkeLedgerMasterRecord[];
  openingSummary?: AnkeOpeningBalanceSummary;
}

export interface OpenBulkImportWizardOptions extends LedgerVaultOptions {
  companyId?: string;
  companyName?: string;
  onImported?: (result: BulkImportCommitResult) => void;
  onClose?: () => void;
}

export interface AnkeBulkImportWizardHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  destroy: () => void;
}

// ============================================================================
// Shared Pure Helpers
// ============================================================================

function normalizeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function collectGroupSubtreeIds(
  rootGroupId: string,
  groups: readonly AnkeAccountGroup[]
): Set<string> {
  const result = new Set<string>([rootGroupId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const g of groups) {
      if (g.parentGroupId && result.has(g.parentGroupId) && !result.has(g.id)) {
        result.add(g.id);
        expanded = true;
      }
    }
  }
  return result;
}

async function loadMastersRaw(
  companyId: string,
  options: LedgerVaultOptions = {}
): Promise<AnkeMastersFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const loaded = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return (
    loaded ?? {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      groups: [],
      ledgers: [],
      costCenters: [],
      taxSlabs: [],
      priceLists: [],
      updatedAt: new Date().toISOString(),
    }
  );
}

// ============================================================================
// 1. Virtual-Scrolled Ledger Directory Filtering & Rendering
//    (Rules 1, 2, 3, 11, 18, 19, 69, 100)
// ============================================================================

export function filterLedgerDirectoryRecords(
  ledgers: readonly AnkeLedgerMasterRecord[],
  groups: readonly AnkeAccountGroup[],
  filters: Partial<LedgerDirectoryFilters>
): AnkeLedgerMasterRecord[] {
  const f: LedgerDirectoryFilters = {
    ...DEFAULT_LEDGER_DIRECTORY_FILTERS,
    ...filters,
  };

  const allowedGroupIds =
    f.groupId && f.groupId !== 'ALL' ? collectGroupSubtreeIds(f.groupId, groups) : null;

  let list = ledgers.filter((l) => {
    if (allowedGroupIds && !allowedGroupIds.has(l.groupId)) return false;

    if (f.gstRegistrationType !== 'ALL') {
      const reg = l.gstRegistrationType ?? 'Unregistered';
      if (reg !== f.gstRegistrationType) return false;
    }

    if (f.msmeFilter !== 'ALL') {
      const cat = l.msmeCategory ?? '';
      const hasMsme = Boolean(cat || l.msmeUdyamNo);
      if (f.msmeFilter === 'MSME_ONLY' && !hasMsme) return false;
      if (f.msmeFilter === 'NON_MSME' && hasMsme) return false;
      if (
        (f.msmeFilter === 'Micro' || f.msmeFilter === 'Small' || f.msmeFilter === 'Medium') &&
        cat !== f.msmeFilter
      ) {
        return false;
      }
    }

    return true;
  });

  if (f.query.trim()) {
    list = fuzzyFilterRecords(list, f.query.trim(), [
      'name',
      'alias',
      'group',
      'gstin',
      'pan',
      'mobile',
      'stateName',
    ]);
  } else {
    list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  }

  return list;
}

export function renderLedgerDirectoryFilterDrawerHtml(
  filters: LedgerDirectoryFilters,
  groups: readonly AnkeAccountGroup[]
): string {
  const sortedGroups = [...groups].sort((a, b) => a.name.localeCompare(b.name));
  return `
    <div class="anke-gov-filter-form" data-ldi-filter-drawer="1">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-ldi-f-query">Fuzzy Search Ledgers</label>
        <input
          id="anke-ldi-f-query"
          type="text"
          class="anke-sec-input"
          data-ldi-filter="query"
          value="${escapeAnkeHtml(filters.query)}"
          placeholder="Name, alias, GSTIN, PAN, mobile..."
          autocomplete="off"
        />
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-ldi-f-group">Account Group (Includes Sub-Groups)</label>
        <select id="anke-ldi-f-group" class="anke-sec-select" data-ldi-filter="groupId">
          <option value="ALL" ${filters.groupId === 'ALL' ? 'selected' : ''}>All 28+ Account Groups</option>
          ${sortedGroups
            .map(
              (g) =>
                `<option value="${escapeAnkeHtml(g.id)}" ${filters.groupId === g.id ? 'selected' : ''}>${escapeAnkeHtml(g.name)} (${escapeAnkeHtml(g.nature)})</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-ldi-f-gst">GST Registration Type</label>
        <select id="anke-ldi-f-gst" class="anke-sec-select" data-ldi-filter="gstRegistrationType">
          <option value="ALL" ${filters.gstRegistrationType === 'ALL' ? 'selected' : ''}>All Registration Types</option>
          ${ANKE_LEDGER_GST_REG_TYPES.map(
            (t) =>
              `<option value="${escapeAnkeHtml(t)}" ${filters.gstRegistrationType === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
          ).join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-ldi-f-msme">MSME Status (Sec 43B(h))</label>
        <select id="anke-ldi-f-msme" class="anke-sec-select" data-ldi-filter="msmeFilter">
          <option value="ALL" ${filters.msmeFilter === 'ALL' ? 'selected' : ''}>All Parties</option>
          <option value="MSME_ONLY" ${filters.msmeFilter === 'MSME_ONLY' ? 'selected' : ''}>MSME Registered Only</option>
          <option value="Micro" ${filters.msmeFilter === 'Micro' ? 'selected' : ''}>Micro Enterprise</option>
          <option value="Small" ${filters.msmeFilter === 'Small' ? 'selected' : ''}>Small Enterprise</option>
          <option value="Medium" ${filters.msmeFilter === 'Medium' ? 'selected' : ''}>Medium Enterprise</option>
          <option value="NON_MSME" ${filters.msmeFilter === 'NON_MSME' ? 'selected' : ''}>Non-MSME</option>
        </select>
      </div>

      <div class="anke-audit-query-actions">
        <button type="button" class="anke-sec-preset-btn" data-ldi-filter-reset="1">Reset Filters</button>
        <button type="button" class="anke-btn anke-btn-primary" data-ldi-filter-apply="1">Done (Esc)</button>
      </div>
    </div>
  `;
}

export function renderLedgerDirectoryShellHtml(params: {
  companyId: string;
  companyName: string;
  totalLedgers: number;
  filteredCount: number;
  openingSummary: AnkeOpeningBalanceSummary;
}): string {
  const { companyId, companyName, totalLedgers, filteredCount, openingSummary } = params;
  return `
    <div class="anke-gov-screen" data-anke-ledger-directory="1" data-company-id="${escapeAnkeHtml(companyId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Ledger Directory & Master Operations</h1>
          <p class="anke-gov-subtitle">
            Virtual-scrolled directory of all accounting ledgers with instant fuzzy filtering, safe duplicate merge, and bulk CSV/Excel onboarding.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span data-ldi-meta-count="1">${filteredCount} of ${totalLedgers} Ledgers</span>
        </div>
      </div>

      <div data-ldi-diff-host="1">
        ${renderOpeningBalanceDifferenceBannerHtml(openingSummary)}
      </div>

      <div class="anke-coa-summary-strip" data-ldi-summary="1">
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Total Ledgers</span>
          <span class="anke-coa-stat-value" data-ldi-stat="total">${totalLedgers}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Matching Filter</span>
          <span class="anke-coa-stat-value" data-ldi-stat="filtered">${filteredCount}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Opening Debit (Dr)</span>
          <span class="anke-coa-stat-value" data-ldi-stat="opDr">₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningDebit))}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Opening Credit (Cr)</span>
          <span class="anke-coa-stat-value${openingSummary.hasDifference ? ' is-maroon' : ''}" data-ldi-stat="opCr">₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningCredit))}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-ldi-create="1">+ New Ledger (Alt+C)</button>
          <button type="button" class="anke-sec-preset-btn" data-ldi-alter="1">Alter (Ctrl+Enter)</button>
          <button type="button" class="anke-sec-preset-btn" data-ldi-delete="1">Delete (Del)</button>
          <button type="button" class="anke-sec-preset-btn" data-ldi-filter-btn="1">Filter (Ctrl+F)</button>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-ldi-merge="1">Merge Duplicates</button>
          <button type="button" class="anke-sec-preset-btn" data-ldi-import="1">Bulk CSV / Excel Import</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-ldi-close="1">Close (Esc)</button>
        </div>
      </div>

      <div class="anke-gov-table-card">
        <div class="anke-gov-vtable-host" data-ldi-vtable-host="1"></div>
      </div>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Virtual-Scrolled Ledger Directory
 * with Left-Overlay fuzzy filter drawer, Opening Balance Difference guard, and
 * full keyboard control (`↑`/`↓`, `Enter`, `Ctrl+Enter`, `Alt+C`, `Delete`, `Ctrl+F`, `Esc`).
 */
export async function openLedgerDirectory(
  container: HTMLElement,
  options: OpenLedgerDirectoryOptions = {}
): Promise<AnkeLedgerDirectoryHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let loaded = await loadAllLedgers(companyId, options);
  let groups = loaded.groups;
  let ledgers = loaded.ledgers;
  let openingSummary = loaded.openingSummary;

  let filters: LedgerDirectoryFilters = {
    ...DEFAULT_LEDGER_DIRECTORY_FILTERS,
    ...(options.initialFilters ?? {}),
  };
  let filteredLedgers = filterLedgerDirectoryRecords(ledgers, groups, filters);
  let drawerOpen = false;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Ledger Directory',
    screenTitle: 'All Ledgers & Master Operations',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'ldi-top-create', shortcut: 'Alt+C', label: 'New Ledger', variant: 'topbar', onClick: () => openCreateScreen() },
      { id: 'ldi-top-filter', shortcut: 'Ctrl+F', label: 'Filter', variant: 'topbar', onClick: () => setDrawerOpen(!drawerOpen) },
      { id: 'ldi-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: renderLedgerDirectoryShellHtml({
      companyId,
      companyName,
      totalLedgers: ledgers.length,
      filteredCount: filteredLedgers.length,
      openingSummary,
    }),
    leftDrawer: {
      title: 'Filter Ledger Directory',
      subtitle: 'Fuzzy search, Account Group, GST & MSME',
      optionsHtml: renderLedgerDirectoryFilterDrawerHtml(filters, groups),
      contextHintHtml: '<span>Enter Drill Vouchers · Ctrl+Enter Alter · Alt+C Create · Del Guarded Delete</span>',
      open: false,
      onCloseClick: () => setDrawerOpen(false),
    },
    footerLeftHtml: '<span>↑/↓ Navigate · Enter Vouchers · Ctrl+Enter Alter · Alt+C New · Del Delete · Ctrl+F Filter · Esc Back</span>',
    footerActions: [
      { id: 'ldi-foot-create', shortcut: 'Alt+C', label: 'New Ledger', variant: 'primary', onClick: () => openCreateScreen() },
      { id: 'ldi-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const vtableHost = mainEl.querySelector<HTMLElement>('[data-ldi-vtable-host="1"]') ?? mainEl;

  const columns: AnkeVirtualColumn<AnkeLedgerMasterRecord>[] = [
    {
      key: 'name',
      label: 'Ledger Name',
      renderCell: (l) =>
        `<strong>${escapeAnkeHtml(l.name)}</strong>${
          l.alias ? ` <span class="anke-sec-hint">(${escapeAnkeHtml(l.alias)})</span>` : ''
        }`,
    },
    {
      key: 'group',
      label: 'Under Group',
      renderCell: (l) => escapeAnkeHtml(l.group),
    },
    {
      key: 'gstin',
      label: 'GSTIN / Reg Type',
      cellClass: 'anke-gov-mono',
      renderCell: (l) =>
        l.gstin
          ? escapeAnkeHtml(l.gstin)
          : escapeAnkeHtml(l.gstRegistrationType || '—'),
    },
    {
      key: 'msme',
      label: 'MSME',
      renderCell: (l) =>
        l.msmeCategory
          ? `${escapeAnkeHtml(l.msmeCategory)}${l.msmeUdyamNo ? ` · ${escapeAnkeHtml(l.msmeUdyamNo)}` : ''}`
          : '—',
    },
    {
      key: 'opening',
      label: 'Opening Balance',
      align: 'right',
      numeric: true,
      cellClass: 'anke-gov-mono',
      renderCell: (l) =>
        l.openingBalance > 0
          ? `₹ ${escapeAnkeHtml(formatInrAmount(l.openingBalance))} ${escapeAnkeHtml(l.openingType)}`
          : '—',
    },
  ];

  const openCreateScreen = () => {
    destroy();
    void openLedgerMasterForm(container, {
      ...options,
      companyId,
      companyName,
      onSaved: (_saved, all) => {
        options.onLedgersChanged?.(all);
      },
      onClose: () => {
        void openLedgerDirectory(container, options);
      },
    });
  };

  const openAlterScreen = () => {
    const active = table.getActiveItem();
    if (!active) return;
    destroy();
    void openLedgerMasterForm(container, {
      ...options,
      companyId,
      companyName,
      ledgerId: active.id,
      onSaved: (_saved, all) => {
        options.onLedgersChanged?.(all);
      },
      onDeleted: (_id, all) => {
        options.onLedgersChanged?.(all);
      },
      onClose: () => {
        void openLedgerDirectory(container, options);
      },
    });
  };

  const openMergeScreen = () => {
    const active = table.getActiveItem();
    destroy();
    void openDuplicateLedgerMerge(container, {
      ...options,
      companyId,
      companyName,
      initialSourceId: active?.id,
      onMerged: () => {
        void openLedgerDirectory(container, options);
      },
      onClose: () => {
        void openLedgerDirectory(container, options);
      },
    });
  };

  const openImportScreen = () => {
    destroy();
    void openBulkMasterImportWizard(container, {
      ...options,
      companyId,
      companyName,
      onImported: () => {
        void openLedgerDirectory(container, options);
      },
      onClose: () => {
        void openLedgerDirectory(container, options);
      },
    });
  };

  const handleDeleteActive = async () => {
    const active = table.getActiveItem();
    if (!active) return;
    const res = await deleteLedgerMaster(companyId, active.id, options);
    if (res.success && res.ledgers) {
      options.onLedgersChanged?.(res.ledgers);
      await refresh();
    }
  };

  const table = createVirtualScrollTable<AnkeLedgerMasterRecord>(vtableHost, {
    items: filteredLedgers,
    columns,
    rowHeight: 38,
    viewportHeight: 460,
    ariaLabel: 'Ledger Directory',
    getRowId: (l) => l.id,
    emptyTitle: 'No ledgers match the active filter',
    emptySubtitle: 'Press Alt+C to create a new ledger or import parties from CSV/Excel.',
    emptyActionLabel: 'Create Ledger (Alt+C)',
    onEmptyAction: () => openCreateScreen(),
    onSelectRow: (ledger) => {
      if (options.onDrillDownLedger) {
        options.onDrillDownLedger(ledger);
      } else {
        showToast(`Selected "${ledger.name}" — press Ctrl+Enter to alter.`, 'info', 2000);
      }
    },
    onAlterRow: () => {
      openAlterScreen();
    },
  });

  const syncView = () => {
    filteredLedgers = filterLedgerDirectoryRecords(ledgers, groups, filters);
    table.setItems(filteredLedgers);

    const diffHost = mainEl.querySelector<HTMLElement>('[data-ldi-diff-host="1"]');
    if (diffHost) diffHost.innerHTML = renderOpeningBalanceDifferenceBannerHtml(openingSummary);

    const meta = mainEl.querySelector<HTMLElement>('[data-ldi-meta-count="1"]');
    if (meta) meta.textContent = `${filteredLedgers.length} of ${ledgers.length} Ledgers`;

    const setStat = (key: string, val: string) => {
      const el = mainEl.querySelector<HTMLElement>(`[data-ldi-stat="${key}"]`);
      if (el) el.textContent = val;
    };
    setStat('total', String(ledgers.length));
    setStat('filtered', String(filteredLedgers.length));
    setStat('opDr', `₹ ${formatInrAmount(openingSummary.totalOpeningDebit)}`);
    setStat('opCr', `₹ ${formatInrAmount(openingSummary.totalOpeningCredit)}`);
  };

  const bindFilterDrawerEvents = () => {
    const body = shell.leftDrawerBodyEl;
    if (!body) return;

    body.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-ldi-filter]').forEach((el) => {
      const key = el.getAttribute('data-ldi-filter') as keyof LedgerDirectoryFilters | null;
      if (!key) return;
      const update = () => {
        (filters as unknown as Record<string, string>)[key] = el.value;
        syncView();
      };
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });

    body.querySelector<HTMLButtonElement>('[data-ldi-filter-reset="1"]')?.addEventListener('click', () => {
      filters = { ...DEFAULT_LEDGER_DIRECTORY_FILTERS };
      shell.updateLeftDrawer({ optionsHtml: renderLedgerDirectoryFilterDrawerHtml(filters, groups) });
      bindFilterDrawerEvents();
      syncView();
    });

    body.querySelector<HTMLButtonElement>('[data-ldi-filter-apply="1"]')?.addEventListener('click', () => {
      setDrawerOpen(false);
    });
  };

  const setDrawerOpen = (open: boolean) => {
    drawerOpen = open;
    shell.setLeftDrawerOpen(open);
    if (open) {
      shell.updateLeftDrawer({ optionsHtml: renderLedgerDirectoryFilterDrawerHtml(filters, groups) });
      bindFilterDrawerEvents();
      shell.leftDrawerBodyEl?.querySelector<HTMLInputElement>('#anke-ldi-f-query')?.focus();
    } else {
      table.focus();
    }
  };

  const refresh = async () => {
    loaded = await loadAllLedgers(companyId, options);
    groups = loaded.groups;
    ledgers = loaded.ledgers;
    openingSummary = loaded.openingSummary;
    syncView();
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (drawerOpen) {
      setDrawerOpen(false);
      return;
    }
    destroy();
    options.onClose?.();
  };

  const onDeleteKey = (e: KeyboardEvent) => {
    if (destroyed) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (e.key === 'Delete' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      void handleDeleteActive();
    }
  };

  mainEl.addEventListener('keydown', onDeleteKey);
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-create="1"]')?.addEventListener('click', () => openCreateScreen());
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-alter="1"]')?.addEventListener('click', () => openAlterScreen());
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-delete="1"]')?.addEventListener('click', () => void handleDeleteActive());
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-filter-btn="1"]')?.addEventListener('click', () => setDrawerOpen(!drawerOpen));
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-merge="1"]')?.addEventListener('click', () => openMergeScreen());
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-import="1"]')?.addEventListener('click', () => openImportScreen());
  mainEl.querySelector<HTMLButtonElement>('[data-ldi-close="1"]')?.addEventListener('click', () => handleEscape());

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    isLeftDrawerOpen: () => drawerOpen,
    onCreateMaster: () => openCreateScreen(),
    onAlter: () => openAlterScreen(),
    onFilter: () => setDrawerOpen(!drawerOpen),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Ledger Directory',
  });

  bindFilterDrawerEvents();
  table.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    mainEl.removeEventListener('keydown', onDeleteKey);
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    table,
    refresh,
    getLedgers: () => [...ledgers],
    getFilteredLedgers: () => [...filteredLedgers],
    destroy,
  };
}

// ============================================================================
// 2. Safe Duplicate Ledger Merge Utility (Rules 11, 39, 62, 63, 67, 92)
// ============================================================================

export function validateDuplicateLedgerMerge(
  source: AnkeLedgerMasterRecord | null | undefined,
  target: AnkeLedgerMasterRecord | null | undefined,
  groups: readonly AnkeAccountGroup[]
): DuplicateMergeValidationResult {
  if (!source) {
    return { valid: false, reason: 'Select a Source (Duplicate) Ledger to merge.' };
  }
  if (!target) {
    return { valid: false, reason: 'Select a Target (Primary) Ledger to retain.' };
  }
  if (source.id === target.id) {
    return { valid: false, reason: 'Source and Target ledgers cannot be the same ledger.' };
  }

  const byId = new Map(groups.map((g) => [g.id, g]));
  const sourceGroup = byId.get(source.groupId);
  const targetGroup = byId.get(target.groupId);

  if (!sourceGroup || !targetGroup) {
    return { valid: false, reason: 'Unable to resolve Account Group nature for selected ledgers.' };
  }

  if (sourceGroup.nature !== targetGroup.nature) {
    return {
      valid: false,
      sourceNature: sourceGroup.nature,
      targetNature: targetGroup.nature,
      reason: `Incompatible group nature: cannot merge "${source.name}" (${sourceGroup.nature}) into "${target.name}" (${targetGroup.nature}).`,
    };
  }

  return {
    valid: true,
    sourceNature: sourceGroup.nature,
    targetNature: targetGroup.nature,
  };
}

/**
 * Consolidates two ledgers' opening balances at exact 1-paisa integer precision (Rule 39).
 */
export function consolidateOpeningBalances(
  source: Pick<AnkeLedgerMasterRecord, 'openingBalance' | 'openingType'>,
  target: Pick<AnkeLedgerMasterRecord, 'openingBalance' | 'openingType'>
): ConsolidatedOpeningResult {
  const srcPaise =
    (source.openingType === 'Cr' ? -1 : 1) * toPaise(Math.abs(Number(source.openingBalance) || 0));
  const tgtPaise =
    (target.openingType === 'Cr' ? -1 : 1) * toPaise(Math.abs(Number(target.openingBalance) || 0));
  const netDrPaise = srcPaise + tgtPaise;

  return {
    openingBalance: roundToPaise(Math.abs(netDrPaise) / 100),
    openingType: netDrPaise < 0 ? 'Cr' : 'Dr',
    netDrPaise,
  };
}

function relinkBillAllocationList(
  rawList: unknown,
  sourceId: string,
  sourceNameKey: string,
  target: Pick<AnkeLedgerMasterRecord, 'id' | 'name'>
): { changed: boolean; nextList: unknown; count: number } {
  if (!Array.isArray(rawList)) return { changed: false, nextList: rawList, count: 0 };
  let changed = false;
  let count = 0;
  const nextList = rawList.map((bill) => {
    if (!bill || typeof bill !== 'object') return bill;
    const b = { ...(bill as Record<string, unknown>) };
    let hit = false;
    for (const idField of ['ledgerId', 'partyLedgerId', 'partyId']) {
      if (typeof b[idField] === 'string' && b[idField].trim() === sourceId) {
        b[idField] = target.id;
        hit = true;
      }
    }
    for (const nameField of ['ledgerName', 'partyName']) {
      if (typeof b[nameField] === 'string' && normalizeKey(b[nameField]) === sourceNameKey) {
        b[nameField] = target.name;
        hit = true;
      }
    }
    if (hit) {
      changed = true;
      count += 1;
    }
    return b;
  });
  return { changed, nextList, count };
}

/**
 * Pure atomic re-linker: rewrites all voucher headers, double-entry lines, item allocations,
 * and Bill-by-Bill references (`New Ref` / `Agst Ref` / `Advance` / `On Account`) referencing
 * `source` to point to `target` without altering any monetary Dr/Cr amount.
 */
export function relinkVoucherLedgerReferences(
  voucher: AnkeVoucherRecord,
  source: Pick<AnkeLedgerMasterRecord, 'id' | 'name'>,
  target: Pick<AnkeLedgerMasterRecord, 'id' | 'name'>
): VoucherRelinkResult {
  const sourceId = source.id;
  const sourceNameKey = normalizeKey(source.name);
  const nextVoucher: Record<string, unknown> = { ...(voucher as Record<string, unknown>) };

  let changed = false;
  let relinkedEntriesCount = 0;
  let relinkedItemsCount = 0;
  let relinkedBillsCount = 0;

  // 1. Top-level header ledger IDs & names
  for (const idKey of [
    'partyLedgerId',
    'partyId',
    'accountLedgerId',
    'cashBankLedgerId',
    'ledgerId',
    'salesLedgerId',
    'purchaseLedgerId',
  ]) {
    if (typeof nextVoucher[idKey] === 'string' && (nextVoucher[idKey] as string).trim() === sourceId) {
      nextVoucher[idKey] = target.id;
      changed = true;
    }
  }
  for (const nameKey of ['partyName', 'accountName', 'ledgerName']) {
    if (typeof nextVoucher[nameKey] === 'string' && normalizeKey(nextVoucher[nameKey]) === sourceNameKey) {
      nextVoucher[nameKey] = target.name;
      changed = true;
    }
  }

  // 2. Double-entry postings (`entries[]`) & nested bill-by-bill references
  if (Array.isArray(voucher.entries)) {
    nextVoucher.entries = voucher.entries.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const e: Record<string, unknown> = { ...(entry as Record<string, unknown>) };
      let entryHit = false;
      if (typeof e.ledgerId === 'string' && e.ledgerId.trim() === sourceId) {
        e.ledgerId = target.id;
        entryHit = true;
      }
      if (typeof e.ledgerName === 'string' && normalizeKey(e.ledgerName) === sourceNameKey) {
        e.ledgerName = target.name;
        entryHit = true;
      }
      if (entryHit) {
        if (!e.ledgerId) e.ledgerId = target.id;
        e.ledgerName = target.name;
        relinkedEntriesCount += 1;
        changed = true;
      }

      for (const billKey of ['billAllocations', 'billReferences', 'bills']) {
        if (Array.isArray(e[billKey])) {
          const billRes = relinkBillAllocationList(e[billKey], sourceId, sourceNameKey, target);
          if (billRes.changed) {
            e[billKey] = billRes.nextList;
            relinkedBillsCount += billRes.count;
            changed = true;
          } else if (entryHit) {
            // Bills nested directly under the re-linked entry belong to the party even if bill objects omit ledgerId
            relinkedBillsCount += (e[billKey] as unknown[]).length;
          }
        }
      }
      return e;
    });
  }

  // 3. Voucher-level bill-by-bill allocations (`New Ref` / `Agst Ref`)
  for (const billKey of ['billAllocations', 'billReferences', 'bills']) {
    if (Array.isArray(nextVoucher[billKey])) {
      const billRes = relinkBillAllocationList(nextVoucher[billKey], sourceId, sourceNameKey, target);
      if (billRes.changed) {
        nextVoucher[billKey] = billRes.nextList;
        relinkedBillsCount += billRes.count;
        changed = true;
      }
    }
  }

  // 4. Line items referencing ledger overrides (`items[]`)
  if (Array.isArray(voucher.items)) {
    nextVoucher.items = voucher.items.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const it: Record<string, unknown> = { ...(item as Record<string, unknown>) };
      let itemHit = false;
      for (const idKey of ['ledgerId', 'salesLedgerId', 'purchaseLedgerId', 'taxLedgerId']) {
        if (typeof it[idKey] === 'string' && (it[idKey] as string).trim() === sourceId) {
          it[idKey] = target.id;
          itemHit = true;
        }
      }
      if (typeof it.ledgerName === 'string' && normalizeKey(it.ledgerName) === sourceNameKey) {
        it.ledgerName = target.name;
        itemHit = true;
      }
      if (itemHit) {
        relinkedItemsCount += 1;
        changed = true;
      }
      return it;
    });
  }

  return {
    changed,
    voucher: nextVoucher as AnkeVoucherRecord,
    relinkedEntriesCount,
    relinkedItemsCount,
    relinkedBillsCount,
  };
}

/**
 * Safely merges a Duplicate (Source) Ledger into a Primary (Target) Ledger across all
 * Financial Year voucher partitions, consolidates opening balances, removes the duplicate
 * from `masters.anke`, records the complete merge snapshot to `edit_log.anke`, and
 * refreshes the O(1) `Map` lookup index in `AnkeAccountingEngine` (Rules 11, 62, 63, 67, 92).
 */
export async function executeDuplicateLedgerMerge(
  companyId: string,
  sourceLedgerId: string,
  targetLedgerId: string,
  options: LedgerVaultOptions = {}
): Promise<DuplicateLedgerMergeResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return {
      success: false,
      error: perm.reason,
      relinkedVouchersCount: 0,
      relinkedEntriesCount: 0,
      relinkedItemsCount: 0,
      relinkedBillsCount: 0,
      updatedFyPartitions: [],
    };
  }

  const { groups, ledgers } = await loadAllLedgers(safeId, options);
  const source = ledgers.find((l) => l.id === sourceLedgerId) ?? null;
  const target = ledgers.find((l) => l.id === targetLedgerId) ?? null;

  const check = validateDuplicateLedgerMerge(source, target, groups);
  if (!check.valid || !source || !target) {
    const err = check.reason || 'Invalid duplicate ledger merge selection.';
    showToast(err, 'warning', 2000);
    return {
      success: false,
      error: err,
      relinkedVouchersCount: 0,
      relinkedEntriesCount: 0,
      relinkedItemsCount: 0,
      relinkedBillsCount: 0,
      updatedFyPartitions: [],
    };
  }

  const nowIso = new Date().toISOString();
  const fyPartitions = await vault.listCompanyFyPartitions(safeId);
  const updatedFyPartitions: string[] = [];
  const allUpdatedVouchers: AnkeVoucherRecord[] = [];
  let relinkedVouchersCount = 0;
  let relinkedEntriesCount = 0;
  let relinkedItemsCount = 0;
  let relinkedBillsCount = 0;

  // 1. Re-link every FY voucher partition atomically
  for (const fy of fyPartitions) {
    const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (!vFile || !Array.isArray(vFile.vouchers)) continue;

    let partitionChanged = false;
    const nextVouchers = (vFile.vouchers as AnkeVoucherRecord[]).map((v) => {
      const res = relinkVoucherLedgerReferences(v, source, target);
      if (res.changed) {
        partitionChanged = true;
        relinkedVouchersCount += 1;
        relinkedEntriesCount += res.relinkedEntriesCount;
        relinkedItemsCount += res.relinkedItemsCount;
        relinkedBillsCount += res.relinkedBillsCount;
      }
      allUpdatedVouchers.push(res.voucher);
      return res.voucher;
    });

    if (partitionChanged) {
      await vault.saveVaultPartition(
        safeId,
        'vouchers',
        {
          ...vFile,
          companyId: safeId,
          fy,
          vouchers: nextVouchers as unknown as Record<string, unknown>[],
          updatedAt: nowIso,
        },
        {
          fy,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
        }
      );
      updatedFyPartitions.push(fy);
    }
  }

  // 2. Consolidate Opening Balances & preserve missing metadata on Target Ledger
  const consolidatedOpening = consolidateOpeningBalances(source, target);
  const mergedTarget: AnkeLedgerMasterRecord = {
    ...target,
    openingBalance: consolidatedOpening.openingBalance,
    openingType: consolidatedOpening.openingType,
    gstin: target.gstin || source.gstin,
    pan: target.pan || source.pan,
    stateCode: target.stateCode || source.stateCode,
    stateName: target.stateName || source.stateName,
    mobile: target.mobile || source.mobile,
    email: target.email || source.email,
    address: target.address || source.address,
    pinCode: target.pinCode || source.pinCode,
    msmeUdyamNo: target.msmeUdyamNo || source.msmeUdyamNo,
    msmeCategory: target.msmeCategory || source.msmeCategory,
    updatedAt: nowIso,
  };

  const nextLedgers = ledgers
    .filter((l) => l.id !== source.id)
    .map((l) => (l.id === target.id ? mergedTarget : l));

  // 3. Persist updated masters.anke
  const masters = await loadMastersRaw(safeId, options);
  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      companyId: safeId,
      groups: groups as unknown as Record<string, unknown>[],
      ledgers: nextLedgers as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  // 4. Refresh O(1) Map lookup indexes in AnkeAccountingEngine (Rule 92)
  engine.rebuildIndexes({
    company: { id: safeId, companyId: safeId },
    groups,
    ledgers: nextLedgers,
    vouchers: allUpdatedVouchers.length > 0 ? allUpdatedVouchers : engine.listIndexedVouchers().map((v) => relinkVoucherLedgerReferences(v, source, target).voucher),
  });

  // 5. Append full tamper-proof merge snapshot to edit_log.anke (Rule 62)
  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'LEDGER_MERGE',
      entityId: `${source.id}->${target.id}`,
      action: 'ALTER',
      beforeSnapshot: {
        sourceLedger: {
          id: source.id,
          name: source.name,
          group: source.group,
          openingBalance: source.openingBalance,
          openingType: source.openingType,
        },
        targetLedger: {
          id: target.id,
          name: target.name,
          group: target.group,
          openingBalance: target.openingBalance,
          openingType: target.openingType,
        },
      },
      afterSnapshot: {
        retainedLedgerId: mergedTarget.id,
        retainedLedgerName: mergedTarget.name,
        removedDuplicateId: source.id,
        consolidatedOpeningBalance: mergedTarget.openingBalance,
        consolidatedOpeningType: mergedTarget.openingType,
        relinkedVouchersCount,
        relinkedEntriesCount,
        relinkedItemsCount,
        relinkedBillsCount,
        updatedFyPartitions,
      },
      timestamp: nowIso,
      note: `Merged duplicate ledger "${source.name}" into "${mergedTarget.name}" (${relinkedVouchersCount} voucher(s) re-linked)`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    `Merged "${source.name}" into "${mergedTarget.name}" (${relinkedVouchersCount} voucher${relinkedVouchersCount === 1 ? '' : 's'} re-linked).`,
    'success',
    2000
  );

  return {
    success: true,
    mergedTarget,
    removedSourceId: source.id,
    relinkedVouchersCount,
    relinkedEntriesCount,
    relinkedItemsCount,
    relinkedBillsCount,
    updatedFyPartitions,
    consolidatedOpening,
  };
}

export function renderDuplicateLedgerMergeHtml(params: {
  companyName: string;
  ledgers: readonly AnkeLedgerMasterRecord[];
  groups: readonly AnkeAccountGroup[];
  sourceId: string;
  targetId: string;
  sourceVoucherCount: number;
}): string {
  const { companyName, ledgers, groups, sourceId, targetId, sourceVoucherCount } = params;
  const source = ledgers.find((l) => l.id === sourceId) ?? null;
  const target = ledgers.find((l) => l.id === targetId) ?? null;
  const check = validateDuplicateLedgerMerge(source, target, groups);
  const consolidated = source && target ? consolidateOpeningBalances(source, target) : null;

  const optsHtml = (selectedId: string) =>
    [
      '<option value="">— Select Ledger —</option>',
      ...[...ledgers]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(
          (l) =>
            `<option value="${escapeAnkeHtml(l.id)}" ${l.id === selectedId ? 'selected' : ''}>${escapeAnkeHtml(l.name)} (${escapeAnkeHtml(l.group)})</option>`
        ),
    ].join('');

  const metaHtml = (ledger: AnkeLedgerMasterRecord | null) =>
    ledger
      ? `
        <div class="anke-ldi-merge-meta">
          <div class="anke-ldi-merge-meta-item">
            <span class="anke-ldi-merge-meta-label">Account Group</span>
            <span class="anke-ldi-merge-meta-val">${escapeAnkeHtml(ledger.group)}</span>
          </div>
          <div class="anke-ldi-merge-meta-item">
            <span class="anke-ldi-merge-meta-label">Opening Balance</span>
            <span class="anke-ldi-merge-meta-val">₹ ${escapeAnkeHtml(formatInrAmount(ledger.openingBalance))} ${escapeAnkeHtml(ledger.openingType)}</span>
          </div>
          <div class="anke-ldi-merge-meta-item">
            <span class="anke-ldi-merge-meta-label">GSTIN</span>
            <span class="anke-ldi-merge-meta-val">${escapeAnkeHtml(ledger.gstin || '—')}</span>
          </div>
          <div class="anke-ldi-merge-meta-item">
            <span class="anke-ldi-merge-meta-label">PAN</span>
            <span class="anke-ldi-merge-meta-val">${escapeAnkeHtml(ledger.pan || '—')}</span>
          </div>
        </div>
      `
      : '<div class="anke-sec-hint">Choose a ledger above to inspect its group nature and opening balance.</div>';

  return `
    <div class="anke-gov-screen" data-anke-ledger-merge="1">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Safe Duplicate Ledger Merge Utility</h1>
          <p class="anke-gov-subtitle">
            Atomically re-link historical vouchers, line items, and bill-by-bill references from a duplicate ledger into a primary ledger with full edit-log traceability.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
        </div>
      </div>

      <div class="anke-ldi-merge-grid">
        <section class="anke-ldi-merge-card">
          <div class="anke-ldi-merge-card-head">
            <h2 class="anke-ldi-merge-card-title">1. Source (Duplicate Ledger — Will Be Removed)</h2>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-ldi-merge-source">Source Ledger *</label>
            <select id="anke-ldi-merge-source" class="anke-sec-select" data-ldi-merge-source="1" data-anke-nav="1">
              ${optsHtml(sourceId)}
            </select>
          </div>
          ${metaHtml(source)}
        </section>

        <section class="anke-ldi-merge-card">
          <div class="anke-ldi-merge-card-head">
            <h2 class="anke-ldi-merge-card-title">2. Target (Primary Ledger — Will Be Retained)</h2>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-ldi-merge-target">Target Ledger *</label>
            <select id="anke-ldi-merge-target" class="anke-sec-select" data-ldi-merge-target="1" data-anke-nav="1">
              ${optsHtml(targetId)}
            </select>
          </div>
          ${metaHtml(target)}
        </section>
      </div>

      <div class="anke-ldi-impact-box${!check.valid && source && target ? ' is-error' : ''}" data-ldi-merge-impact="1">
        <div class="anke-ldi-impact-title">${
          check.valid
            ? `Ready to Merge "${escapeAnkeHtml(source!.name)}" → "${escapeAnkeHtml(target!.name)}"`
            : escapeAnkeHtml(check.reason || 'Select compatible Source and Target ledgers.')
        }</div>
        ${
          check.valid && consolidated
            ? `
              <div class="anke-ldi-impact-row">
                <span>Group Nature: <strong>${escapeAnkeHtml(check.sourceNature ?? '')}</strong></span>
                <span>Historical Vouchers to Re-Link: <strong>${sourceVoucherCount}</strong></span>
                <span>Consolidated Opening Balance: <strong>₹ ${escapeAnkeHtml(formatInrAmount(consolidated.openingBalance))} ${escapeAnkeHtml(consolidated.openingType)}</strong></span>
              </div>
            `
            : ''
        }
      </div>

      <div class="anke-lm-actions-bar">
        <span class="anke-lm-section-note">Ctrl+A Execute Merge · Esc Back to Directory</span>
        <div class="anke-lm-actions-group">
          <button type="button" class="anke-btn anke-btn-secondary" data-ldi-merge-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-ldi-merge-execute="1" ${check.valid ? '' : 'disabled'}>Execute Atomic Merge (Ctrl+A)</button>
        </div>
      </div>
    </div>
  `;
}

export async function openDuplicateLedgerMerge(
  container: HTMLElement,
  options: OpenDuplicateLedgerMergeOptions = {}
): Promise<AnkeDuplicateMergeHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  const { groups, ledgers } = await loadAllLedgers(companyId, options);
  let sourceId = options.initialSourceId ?? '';
  let targetId = options.initialTargetId ?? '';
  let sourceVoucherCount = 0;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Duplicate Merge',
    screenTitle: 'Merge Duplicate Ledgers Safely',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'ldi-m-save', shortcut: 'Ctrl+A', label: 'Execute Merge', variant: 'topbar', onClick: () => void runMerge() },
      { id: 'ldi-m-close', shortcut: 'Esc', label: 'Back', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: '<div data-ldi-merge-host="1"></div>',
    footerLeftHtml: '<span>Select compatible Source & Target ledgers · Ctrl+A Execute Merge · Esc Back</span>',
    footerActions: [
      { id: 'ldi-mf-save', shortcut: 'Ctrl+A', label: 'Execute Merge', variant: 'primary', onClick: () => void runMerge() },
      { id: 'ldi-mf-close', shortcut: 'Esc', label: 'Cancel', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const hostEl = mainEl.querySelector<HTMLElement>('[data-ldi-merge-host="1"]') ?? mainEl;

  const renderView = async () => {
    if (destroyed) return;
    const srcLedger = ledgers.find((l) => l.id === sourceId);
    sourceVoucherCount = srcLedger
      ? await findLinkedVoucherCountForLedger(companyId, srcLedger, options)
      : 0;
    if (destroyed) return;

    hostEl.innerHTML = renderDuplicateLedgerMergeHtml({
      companyName,
      ledgers,
      groups,
      sourceId,
      targetId,
      sourceVoucherCount,
    });

    hostEl.querySelector<HTMLSelectElement>('[data-ldi-merge-source="1"]')?.addEventListener('change', (e) => {
      sourceId = (e.target as HTMLSelectElement).value;
      void renderView();
    });
    hostEl.querySelector<HTMLSelectElement>('[data-ldi-merge-target="1"]')?.addEventListener('change', (e) => {
      targetId = (e.target as HTMLSelectElement).value;
      void renderView();
    });
    hostEl.querySelector<HTMLButtonElement>('[data-ldi-merge-execute="1"]')?.addEventListener('click', () => {
      void runMerge();
    });
    hostEl.querySelector<HTMLButtonElement>('[data-ldi-merge-cancel="1"]')?.addEventListener('click', () => {
      handleEscape();
    });
  };

  const runMerge = async () => {
    if (destroyed) return;
    const res = await executeDuplicateLedgerMerge(companyId, sourceId, targetId, options);
    if (!res.success) return;
    destroy();
    options.onMerged?.(res);
  };

  const handleEscape = () => {
    if (destroyed) return;
    destroy();
    options.onClose?.();
  };

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onSave: () => void runMerge(),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Duplicate Ledger Merge',
  });

  await renderView();
  hostEl.querySelector<HTMLSelectElement>('#anke-ldi-merge-source')?.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    keyboard.destroy();
    shell.destroy();
  };

  return { shell, keyboard, destroy };
}

// ============================================================================
// 3. Bulk CSV / Excel Party & Ledger Import Wizard (Rules 63, 67, 73, 91)
// ============================================================================

export const SAMPLE_BULK_LEDGER_CSV = [
  'Ledger Name,Under Group,Opening Balance,Dr/Cr,GSTIN,PAN,State,Mobile,Address',
  'Surya Solar Enterprises,Sundry Debtors,45000,Dr,,AABCS1429B,Gujarat,9825011223,"Plot 14, GIDC Phase 2, Ahmedabad"',
  'Narmada Packaging Co.,Sundry Creditors,22500,Cr,,AABCN9876K,Gujarat,9879044556,"212 Ring Road, Surat"',
  'Axis Bank Current A/c,Bank Accounts,120000,Dr,,,,07926581234,"C.G. Road, Ahmedabad"',
].join('\n');

const GROUP_SYNONYM_MAP: Record<string, string> = {
  debtors: 'GRP_SUNDRY_DEBTORS',
  'sundry debtor': 'GRP_SUNDRY_DEBTORS',
  customer: 'GRP_SUNDRY_DEBTORS',
  customers: 'GRP_SUNDRY_DEBTORS',
  creditors: 'GRP_SUNDRY_CREDITORS',
  'sundry creditor': 'GRP_SUNDRY_CREDITORS',
  supplier: 'GRP_SUNDRY_CREDITORS',
  suppliers: 'GRP_SUNDRY_CREDITORS',
  vendor: 'GRP_SUNDRY_CREDITORS',
  vendors: 'GRP_SUNDRY_CREDITORS',
  bank: 'GRP_BANK_ACCOUNTS',
  'bank account': 'GRP_BANK_ACCOUNTS',
  'bank od': 'GRP_BANK_OD_AC',
  cash: 'GRP_CASH_IN_HAND',
  sales: 'GRP_SALES_ACCOUNTS',
  purchase: 'GRP_PURCHASE_ACCOUNTS',
  purchases: 'GRP_PURCHASE_ACCOUNTS',
  capital: 'GRP_CAPITAL_ACCOUNT',
  taxes: 'GRP_DUTIES_TAXES',
  gst: 'GRP_DUTIES_TAXES',
};

/**
 * Sanitizes an imported CSV/Excel cell against XSS payloads and spreadsheet formula
 * injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r` — Rule 91).
 */
export function sanitizeImportedCell(
  rawValue: unknown,
  columnKind: 'TEXT' | 'NUMERIC' | 'MOBILE' = 'TEXT'
): { value: string; wasSanitized: boolean; warning?: string } {
  const rawStr = String(rawValue ?? '');
  let cleaned = sanitizeTextInput(rawStr, 320);
  let wasSanitized = cleaned !== rawStr.trim();

  if (!cleaned) return { value: '', wasSanitized };

  if (columnKind === 'NUMERIC') {
    const numOnly = cleaned.replace(/[₹,\s]/g, '');
    if (/^[=+\-@\t\r]/.test(cleaned) && !/^-?\d+(\.\d+)?$/.test(numOnly)) {
      cleaned = cleaned.replace(/^[=+\-@\t\r]+/, '').trim();
      wasSanitized = true;
      return {
        value: cleaned,
        wasSanitized,
        warning: 'Stripped formula prefix from numeric cell.',
      };
    }
    return { value: numOnly, wasSanitized };
  }

  if (columnKind === 'MOBILE') {
    // Allow genuine international phone prefix like +91 9825012345 while blocking formula payloads like +CMD|...
    if (/^\+\d[\d\s-]{6,16}$/.test(cleaned)) {
      return { value: cleaned, wasSanitized };
    }
  }

  if (/^[=+\-@\t\r]/.test(cleaned)) {
    cleaned = cleaned.replace(/^[=+\-@\t\r]+/, '').trim();
    return {
      value: cleaned,
      wasSanitized: true,
      warning: 'Neutralized leading spreadsheet formula character (=, +, -, @).',
    };
  }

  return {
    value: cleaned,
    wasSanitized,
    warning: wasSanitized ? 'Removed unsafe HTML/script markup from cell.' : undefined,
  };
}

/**
 * RFC-4180 compliant CSV / TSV line parser that cleanly handles quoted fields,
 * embedded commas, escaped double quotes (`""`), and pasted Excel tab-delimited rows.
 */
function parseDelimitedMatrix(rawText: string): string[][] {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  // Detect tab-delimited paste from Excel / Google Sheets on first non-empty line
  const firstLine = normalized.split('\n')[0] || '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export function parseBulkLedgerImportText(rawText: string): RawImportedLedgerRow[] {
  const matrix = parseDelimitedMatrix(rawText);
  if (matrix.length === 0) return [];

  const firstRowKeys = matrix[0].map((c) => normalizeKey(c).replace(/[^a-z0-9]/g, ''));
  const hasHeader =
    firstRowKeys.some((k) => k.includes('ledgername') || k === 'name' || k === 'partyname') &&
    firstRowKeys.some((k) => k.includes('group') || k.includes('under'));

  const colIndex = {
    name: 0,
    groupName: 1,
    openingBalance: 2,
    openingSide: 3,
    gstin: 4,
    pan: 5,
    state: 6,
    mobile: 7,
    address: 8,
    alias: -1,
    email: -1,
    pinCode: -1,
  };

  if (hasHeader) {
    colIndex.name = firstRowKeys.findIndex((k) => k.includes('ledgername') || k === 'name' || k === 'partyname' || k === 'party');
    colIndex.groupName = firstRowKeys.findIndex((k) => k.includes('undergroup') || k === 'group' || k === 'accountgroup' || k === 'parent');
    colIndex.openingBalance = firstRowKeys.findIndex((k) => k.includes('openingbalance') || k === 'opening' || k === 'balance');
    colIndex.openingSide = firstRowKeys.findIndex((k) => k === 'drcr' || k.includes('openingtype') || k === 'side' || k === 'type');
    colIndex.gstin = firstRowKeys.findIndex((k) => k.includes('gstin') || k === 'gstno' || k === 'gst');
    colIndex.pan = firstRowKeys.findIndex((k) => k === 'pan' || k === 'panno');
    colIndex.state = firstRowKeys.findIndex((k) => k === 'state' || k === 'statename' || k === 'statecode');
    colIndex.mobile = firstRowKeys.findIndex((k) => k === 'mobile' || k === 'phone' || k === 'contact');
    colIndex.address = firstRowKeys.findIndex((k) => k.includes('address'));
    colIndex.alias = firstRowKeys.findIndex((k) => k === 'alias' || k === 'code');
    colIndex.email = firstRowKeys.findIndex((k) => k === 'email');
    colIndex.pinCode = firstRowKeys.findIndex((k) => k === 'pin' || k === 'pincode');
  }

  const dataRows = hasHeader ? matrix.slice(1) : matrix;
  const pick = (r: string[], idx: number) => (idx >= 0 && idx < r.length ? r[idx] : '');

  return dataRows.map((r, idx) => {
    const warnings: string[] = [];
    const read = (colIdx: number, kind: 'TEXT' | 'NUMERIC' | 'MOBILE' = 'TEXT'): string => {
      const res = sanitizeImportedCell(pick(r, colIdx), kind);
      if (res.warning && !warnings.includes(res.warning)) warnings.push(res.warning);
      return res.value;
    };

    return {
      rowNumber: hasHeader ? idx + 2 : idx + 1,
      name: read(colIndex.name, 'TEXT'),
      groupName: read(colIndex.groupName, 'TEXT'),
      openingBalanceRaw: read(colIndex.openingBalance, 'NUMERIC'),
      openingSideRaw: read(colIndex.openingSide, 'TEXT'),
      gstin: read(colIndex.gstin, 'TEXT').toUpperCase(),
      pan: read(colIndex.pan, 'TEXT').toUpperCase(),
      stateRaw: read(colIndex.state, 'TEXT'),
      mobile: read(colIndex.mobile, 'MOBILE'),
      address: read(colIndex.address, 'TEXT'),
      alias: colIndex.alias >= 0 ? read(colIndex.alias, 'TEXT') : undefined,
      email: colIndex.email >= 0 ? read(colIndex.email, 'TEXT') : undefined,
      pinCode: colIndex.pinCode >= 0 ? read(colIndex.pinCode, 'TEXT') : undefined,
      sanitizedWarnings: warnings,
    };
  });
}

export function matchAccountGroupForImport(
  groupNameOrId: string,
  groups: readonly AnkeAccountGroup[]
): AnkeAccountGroup | null {
  const key = normalizeKey(groupNameOrId);
  if (!key) return null;

  for (const g of groups) {
    if (normalizeKey(g.id) === key || normalizeKey(g.name) === key) return g;
    if (g.alias && normalizeKey(g.alias) === key) return g;
  }

  const synId = GROUP_SYNONYM_MAP[key];
  if (synId) {
    return groups.find((g) => g.id === synId) ?? null;
  }
  return null;
}

export function validateBulkImportRows(
  parsedRows: readonly RawImportedLedgerRow[],
  params: {
    groups: readonly AnkeAccountGroup[];
    existingLedgers: readonly AnkeLedgerMasterRecord[];
  }
): BulkImportValidationSummary {
  const existingNames = new Set(params.existingLedgers.map((l) => normalizeKey(l.name)));
  const batchNames = new Set<string>();

  const rows: ValidatedImportLedgerRow[] = parsedRows.map((raw) => {
    const issues: string[] = [];

    if (!raw.name) {
      issues.push('Ledger Name is required.');
    } else {
      const nameKey = normalizeKey(raw.name);
      if (existingNames.has(nameKey)) {
        issues.push(`Ledger "${raw.name}" already exists in company masters.`);
      } else if (batchNames.has(nameKey)) {
        issues.push(`Duplicate ledger "${raw.name}" within import batch.`);
      } else {
        batchNames.add(nameKey);
      }
    }

    const matchedGroup = matchAccountGroupForImport(raw.groupName, params.groups);
    if (!matchedGroup) {
      issues.push(`Unknown Account Group "${raw.groupName || '(empty)'}" — must match the 28-group Chart of Accounts.`);
    }

    let openingBalance = 0;
    if (raw.openingBalanceRaw) {
      const parsedNum = Number(raw.openingBalanceRaw);
      if (!Number.isFinite(parsedNum) || parsedNum < 0) {
        issues.push(`Invalid Opening Balance "${raw.openingBalanceRaw}".`);
      } else {
        openingBalance = roundToPaise(parsedNum);
      }
    }

    const sideLower = raw.openingSideRaw.trim().toLowerCase();
    let openingType: AnkeEntrySide = getDefaultOpeningSideForGroup(matchedGroup);
    if (sideLower === 'dr' || sideLower === 'debit') openingType = 'Dr';
    else if (sideLower === 'cr' || sideLower === 'credit') openingType = 'Cr';
    else if (sideLower !== '') {
      issues.push(`Invalid Dr/Cr side "${raw.openingSideRaw}" (use Dr or Cr).`);
    }

    // GSTIN Checksum Validation (Rule 73)
    const gstCheck = raw.gstin ? validateGstinChecksum(raw.gstin) : null;
    if (raw.gstin && gstCheck && !gstCheck.valid) {
      issues.push(gstCheck.error || 'Invalid 15-character GSTIN.');
    }

    // State resolution & cross-check against GSTIN state code
    let resolvedState = raw.stateRaw ? findIndianGstState(raw.stateRaw) : null;
    if (raw.stateRaw && !resolvedState) {
      issues.push(`Unrecognized Indian GST State "${raw.stateRaw}".`);
    }
    if (gstCheck?.valid && gstCheck.stateCode) {
      if (resolvedState && resolvedState.code !== gstCheck.stateCode) {
        issues.push(`State (${resolvedState.code}) mismatches GSTIN state code (${gstCheck.stateCode}).`);
      } else if (!resolvedState) {
        resolvedState = findIndianGstState(gstCheck.stateCode);
      }
    }

    // PAN validation & cross-check
    const panCheck = validateLedgerPan(raw.pan);
    if (!panCheck.valid) {
      issues.push(panCheck.error!);
    } else if (panCheck.normalized && gstCheck?.valid && gstCheck.pan && panCheck.normalized !== gstCheck.pan) {
      issues.push(`PAN (${panCheck.normalized}) mismatches PAN inside GSTIN (${gstCheck.pan}).`);
    }

    const valid = issues.length === 0 && Boolean(matchedGroup);
    const draft: LedgerMasterDraft | null = valid && matchedGroup
      ? {
          name: raw.name,
          alias: raw.alias || undefined,
          groupId: matchedGroup.id,
          openingBalance,
          openingType,
          mailingName: raw.name,
          address: raw.address || undefined,
          stateCode: resolvedState?.code,
          stateName: resolvedState?.name,
          pinCode: raw.pinCode || undefined,
          mobile: raw.mobile || undefined,
          email: raw.email || undefined,
          gstRegistrationType: gstCheck?.valid && gstCheck.normalized ? 'Regular' : 'Unregistered',
          gstin: gstCheck?.valid && gstCheck.normalized ? gstCheck.normalized : undefined,
          pan: panCheck.normalized || gstCheck?.pan || undefined,
          maintainBillByBill: true,
        }
      : null;

    return {
      rowNumber: raw.rowNumber,
      status: valid ? 'VALID' : 'FLAGGED',
      issues,
      sanitizedWarnings: raw.sanitizedWarnings,
      raw,
      matchedGroup,
      draft,
    };
  });

  const validCount = rows.filter((r) => r.status === 'VALID').length;
  const sanitizedCount = rows.filter((r) => r.sanitizedWarnings.length > 0).length;

  return {
    rows,
    totalRows: rows.length,
    validCount,
    flaggedCount: rows.length - validCount,
    sanitizedCount,
  };
}

/**
 * Commits all VALID rows from a Bulk CSV / Excel Import preview into encrypted
 * `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`, syncs the O(1) `Map` index in
 * `AnkeAccountingEngine`, appends a tamper-proof `edit_log.anke` entry, and
 * displays a 2-second non-blocking Toast confirmation (Rules 63, 67, 92).
 */
export async function commitBulkLedgerImport(
  companyId: string,
  validatedRows: readonly ValidatedImportLedgerRow[],
  options: LedgerVaultOptions = {}
): Promise<BulkImportCommitResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return {
      success: false,
      error: perm.reason,
      importedCount: 0,
      skippedCount: validatedRows.length,
      importedLedgers: [],
    };
  }

  const validRows = validatedRows.filter((r) => r.status === 'VALID' && r.draft && r.matchedGroup);
  if (validRows.length === 0) {
    const err = 'No valid ledger rows available to import. Fix flagged rows first.';
    showToast(err, 'warning', 2000);
    return {
      success: false,
      error: err,
      importedCount: 0,
      skippedCount: validatedRows.length,
      importedLedgers: [],
    };
  }

  const { groups, ledgers } = await loadAllLedgers(safeId, options);
  const existingNames = new Set(ledgers.map((l) => normalizeKey(l.name)));
  const nowIso = new Date().toISOString();
  const baseTs = Date.now().toString(36).toUpperCase();

  const importedLedgers: AnkeLedgerMasterRecord[] = [];
  let seq = 0;

  for (const row of validRows) {
    const d = row.draft!;
    const grp = row.matchedGroup!;
    const key = normalizeKey(d.name);
    if (existingNames.has(key)) continue;
    existingNames.add(key);
    seq += 1;

    const slug = d.name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20);
    const id = `LED_IMP_${slug || 'ACC'}_${baseTs}_${seq}`;

    importedLedgers.push({
      id,
      name: d.name,
      alias: d.alias,
      groupId: grp.id,
      group: grp.name,
      parent: grp.name,
      openingBalance: roundToPaise(Math.abs(Number(d.openingBalance) || 0)),
      openingType: d.openingType,
      mailingName: d.mailingName || d.name,
      address: d.address,
      stateCode: d.stateCode,
      stateName: d.stateName,
      pinCode: d.pinCode,
      mobile: d.mobile,
      email: d.email,
      gstRegistrationType: d.gstRegistrationType ?? 'Unregistered',
      gstin: d.gstin,
      pan: d.pan,
      maintainBillByBill: d.maintainBillByBill !== false,
      customUdfValues: {},
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (importedLedgers.length === 0) {
    const err = 'All valid rows already exist in company masters.';
    showToast(err, 'info', 2000);
    return {
      success: false,
      error: err,
      importedCount: 0,
      skippedCount: validatedRows.length,
      importedLedgers: [],
    };
  }

  const nextLedgers = [...ledgers, ...importedLedgers];
  const masters = await loadMastersRaw(safeId, options);

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      companyId: safeId,
      groups: groups as unknown as Record<string, unknown>[],
      ledgers: nextLedgers as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  engine.syncLedgersIndex(nextLedgers, safeId);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'LEDGER_BULK_IMPORT',
      entityId: `${safeId}_IMP_${baseTs}`,
      action: 'CREATE',
      beforeSnapshot: { ledgerCount: ledgers.length },
      afterSnapshot: {
        ledgerCount: nextLedgers.length,
        importedCount: importedLedgers.length,
        skippedCount: validatedRows.length - importedLedgers.length,
        sampleNames: importedLedgers.slice(0, 10).map((l) => l.name),
      },
      timestamp: nowIso,
      note: `Bulk imported ${importedLedgers.length} ledger(s) into masters.anke`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const openingSummary = computeOpeningBalanceSummary(nextLedgers, groups);
  showToast(
    `Imported ${importedLedgers.length} valid ledger${importedLedgers.length === 1 ? '' : 's'} into encrypted masters.anke.`,
    'success',
    2000
  );

  return {
    success: true,
    importedCount: importedLedgers.length,
    skippedCount: validatedRows.length - importedLedgers.length,
    importedLedgers,
    openingSummary,
  };
}

export function renderBulkImportPreviewTableHtml(
  summary: BulkImportValidationSummary,
  activeTab: 'ALL' | 'VALID' | 'FLAGGED'
): string {
  const rows = summary.rows.filter((r) => {
    if (activeTab === 'VALID') return r.status === 'VALID';
    if (activeTab === 'FLAGGED') return r.status === 'FLAGGED';
    return true;
  });

  if (summary.totalRows === 0) {
    return '<div class="anke-sec-hint">Upload a .csv file or paste Excel/CSV rows above to preview validation results.</div>';
  }

  const bodyHtml =
    rows.length === 0
      ? '<tr><td colspan="7" class="anke-sec-hint">No rows in this preview filter.</td></tr>'
      : rows
          .map(
            (r) => `
              <tr data-import-row="${r.rowNumber}" data-import-status="${r.status}">
                <td class="anke-gov-mono">${r.rowNumber}</td>
                <td>
                  <span class="${r.status === 'VALID' ? 'anke-ldi-status-ok' : 'anke-ldi-status-err'}">
                    ${r.status === 'VALID' ? 'Valid' : 'Flagged'}
                  </span>
                </td>
                <td><strong>${escapeAnkeHtml(r.raw.name || '—')}</strong></td>
                <td>${escapeAnkeHtml(r.matchedGroup ? r.matchedGroup.name : r.raw.groupName || '—')}</td>
                <td class="anke-gov-mono" style="text-align:right">${
                  r.draft && r.draft.openingBalance > 0
                    ? `₹ ${escapeAnkeHtml(formatInrAmount(r.draft.openingBalance))} ${escapeAnkeHtml(r.draft.openingType)}`
                    : escapeAnkeHtml(r.raw.openingBalanceRaw || '0.00')
                }</td>
                <td class="anke-gov-mono">${escapeAnkeHtml(r.raw.gstin || '—')}</td>
                <td>${
                  r.issues.length > 0
                    ? `<span class="anke-ldi-status-err">${escapeAnkeHtml(r.issues.join(' · '))}</span>`
                    : r.sanitizedWarnings.length > 0
                    ? `<span class="anke-sec-hint">${escapeAnkeHtml(r.sanitizedWarnings.join(' · '))}</span>`
                    : '<span class="anke-ldi-status-ok">Ready</span>'
                }</td>
              </tr>
            `
          )
          .join('');

  return `
    <div class="anke-ldi-preview-wrap">
      <table class="anke-gov-table">
        <thead>
          <tr>
            <th scope="col">Row</th>
            <th scope="col">Status</th>
            <th scope="col">Ledger Name</th>
            <th scope="col">Mapped Group</th>
            <th scope="col" style="text-align:right">Opening</th>
            <th scope="col">GSTIN</th>
            <th scope="col">Validation / Sanitization Notes</th>
          </tr>
        </thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>
  `;
}

export function renderBulkImportWizardHtml(params: {
  companyName: string;
  rawText: string;
  summary: BulkImportValidationSummary;
  activeTab: 'ALL' | 'VALID' | 'FLAGGED';
}): string {
  const { companyName, rawText, summary, activeTab } = params;
  return `
    <div class="anke-gov-screen" data-anke-bulk-import="1">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Bulk CSV / Excel Party & Ledger Import Wizard</h1>
          <p class="anke-gov-subtitle">
            Upload a .csv file or paste Excel rows (Ledger Name, Under Group, Opening Balance, Dr/Cr, GSTIN, PAN, State, Mobile, Address) with automatic XSS, formula-injection, and GSTIN checksum protection.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
        </div>
      </div>

      <section class="anke-ldi-upload-zone">
        <div class="anke-gov-toolbar">
          <div class="anke-gov-toolbar-group">
            <label class="anke-btn anke-btn-secondary" for="anke-ldi-csv-file">Upload .CSV File</label>
            <input id="anke-ldi-csv-file" type="file" accept=".csv,.tsv,.txt,text/csv" data-ldi-csv-file="1" hidden />
            <button type="button" class="anke-sec-preset-btn" data-ldi-load-sample="1">Load Sample Template</button>
            <button type="button" class="anke-sec-preset-btn" data-ldi-clear-input="1">Clear</button>
          </div>
          <span class="anke-lm-section-note">Columns: Ledger Name, Under Group, Opening Balance, Dr/Cr, GSTIN, PAN, State, Mobile, Address</span>
        </div>

        <label class="anke-sec-label" for="anke-ldi-paste-area">Paste CSV or Tab-Separated Excel Rows</label>
        <textarea
          id="anke-ldi-paste-area"
          class="anke-ldi-textarea"
          data-ldi-paste-area="1"
          placeholder="Paste rows directly from Excel or CSV..."
        >${escapeAnkeHtml(rawText)}</textarea>
      </section>

      <div class="anke-gov-toolbar">
        <div class="anke-ldi-tabs" role="tablist" aria-label="Import Preview Filter">
          <button type="button" class="anke-ldi-tab${activeTab === 'ALL' ? ' is-active' : ''}" data-ldi-tab="ALL">All Rows (${summary.totalRows})</button>
          <button type="button" class="anke-ldi-tab${activeTab === 'VALID' ? ' is-active' : ''}" data-ldi-tab="VALID">Valid (${summary.validCount})</button>
          <button type="button" class="anke-ldi-tab${activeTab === 'FLAGGED' ? ' is-active' : ''}" data-ldi-tab="FLAGGED">Flagged (${summary.flaggedCount})</button>
        </div>
        <span class="anke-lm-section-note">${
          summary.sanitizedCount > 0
            ? `${summary.sanitizedCount} row(s) sanitized for XSS / formula safety (Rule 91)`
            : 'All cells checked for XSS, formula safety & GSTIN Mod-36 checksum'
        }</span>
      </div>

      <div data-ldi-preview-host="1">
        ${renderBulkImportPreviewTableHtml(summary, activeTab)}
      </div>

      <div class="anke-lm-actions-bar">
        <span class="anke-lm-section-note">Ctrl+A Import Valid Ledgers · Esc Back</span>
        <div class="anke-lm-actions-group">
          <button type="button" class="anke-btn anke-btn-secondary" data-ldi-imp-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-ldi-imp-commit="1" ${summary.validCount > 0 ? '' : 'disabled'}>Import ${summary.validCount} Valid Ledger${summary.validCount === 1 ? '' : 's'} (Ctrl+A)</button>
        </div>
      </div>
    </div>
  `;
}

export async function openBulkMasterImportWizard(
  container: HTMLElement,
  options: OpenBulkImportWizardOptions = {}
): Promise<AnkeBulkImportWizardHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  await initializeDefaultChartOfAccounts(companyId, options);
  const { groups, ledgers } = await loadAllLedgers(companyId, options);

  let rawText = '';
  let activeTab: 'ALL' | 'VALID' | 'FLAGGED' = 'ALL';
  let summary = validateBulkImportRows([], { groups, existingLedgers: ledgers });
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Bulk Import',
    screenTitle: 'CSV / Excel Party & Ledger Import Wizard',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'ldi-i-save', shortcut: 'Ctrl+A', label: 'Import Valid', variant: 'topbar', onClick: () => void runCommit() },
      { id: 'ldi-i-close', shortcut: 'Esc', label: 'Back', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: '<div data-ldi-import-host="1"></div>',
    footerLeftHtml: '<span>Upload .CSV or paste Excel rows · Preview Valid vs Flagged · Ctrl+A Commit · Esc Back</span>',
    footerActions: [
      { id: 'ldi-if-save', shortcut: 'Ctrl+A', label: 'Import Valid Ledgers', variant: 'primary', onClick: () => void runCommit() },
      { id: 'ldi-if-close', shortcut: 'Esc', label: 'Cancel', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const hostEl = mainEl.querySelector<HTMLElement>('[data-ldi-import-host="1"]') ?? mainEl;

  const recomputeAndRender = (focusTextarea = false) => {
    if (destroyed) return;
    summary = validateBulkImportRows(parseBulkLedgerImportText(rawText), {
      groups,
      existingLedgers: ledgers,
    });
    hostEl.innerHTML = renderBulkImportWizardHtml({
      companyName,
      rawText,
      summary,
      activeTab,
    });

    const textarea = hostEl.querySelector<HTMLTextAreaElement>('[data-ldi-paste-area="1"]');
    textarea?.addEventListener('input', () => {
      rawText = textarea.value;
      summary = validateBulkImportRows(parseBulkLedgerImportText(rawText), {
        groups,
        existingLedgers: ledgers,
      });
      const previewHost = hostEl.querySelector<HTMLElement>('[data-ldi-preview-host="1"]');
      if (previewHost) previewHost.innerHTML = renderBulkImportPreviewTableHtml(summary, activeTab);
      const commitBtn = hostEl.querySelector<HTMLButtonElement>('[data-ldi-imp-commit="1"]');
      if (commitBtn) {
        commitBtn.disabled = summary.validCount === 0;
        commitBtn.textContent = `Import ${summary.validCount} Valid Ledger${summary.validCount === 1 ? '' : 's'} (Ctrl+A)`;
      }
      hostEl.querySelector<HTMLButtonElement>('[data-ldi-tab="ALL"]')!.textContent = `All Rows (${summary.totalRows})`;
      hostEl.querySelector<HTMLButtonElement>('[data-ldi-tab="VALID"]')!.textContent = `Valid (${summary.validCount})`;
      hostEl.querySelector<HTMLButtonElement>('[data-ldi-tab="FLAGGED"]')!.textContent = `Flagged (${summary.flaggedCount})`;
    });

    hostEl.querySelector<HTMLInputElement>('[data-ldi-csv-file="1"]')?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        rawText = text;
        recomputeAndRender(false);
      });
    });

    hostEl.querySelector<HTMLButtonElement>('[data-ldi-load-sample="1"]')?.addEventListener('click', () => {
      rawText = SAMPLE_BULK_LEDGER_CSV;
      recomputeAndRender(false);
    });

    hostEl.querySelector<HTMLButtonElement>('[data-ldi-clear-input="1"]')?.addEventListener('click', () => {
      rawText = '';
      recomputeAndRender(true);
    });

    hostEl.querySelectorAll<HTMLButtonElement>('[data-ldi-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-ldi-tab') as 'ALL' | 'VALID' | 'FLAGGED';
        activeTab = nextTab;
        recomputeAndRender(false);
      });
    });

    hostEl.querySelector<HTMLButtonElement>('[data-ldi-imp-commit="1"]')?.addEventListener('click', () => {
      void runCommit();
    });
    hostEl.querySelector<HTMLButtonElement>('[data-ldi-imp-cancel="1"]')?.addEventListener('click', () => {
      handleEscape();
    });

    if (focusTextarea) textarea?.focus();
  };

  const runCommit = async () => {
    if (destroyed) return;
    const res = await commitBulkLedgerImport(companyId, summary.rows, options);
    if (!res.success) return;
    destroy();
    options.onImported?.(res);
  };

  const handleEscape = () => {
    if (destroyed) return;
    destroy();
    options.onClose?.();
  };

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onSave: () => void runCommit(),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Bulk Ledger Import Wizard',
  });

  recomputeAndRender(true);

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    keyboard.destroy();
    shell.destroy();
  };

  return { shell, keyboard, destroy };
}
