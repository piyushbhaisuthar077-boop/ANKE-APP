/**
 * ANKE CLOUD OS — CHART OF ACCOUNTS (28 STANDARD GROUPS) & OPENING BALANCE GUARD
 * Enforces Rules 1, 2, 3, 5, 11, 16, 17, 18, 19, 26, 39, 65, 66, 67, 68, 69, 88, 91, 92, and 100.
 *
 * Capabilities:
 * 1. 28 Pre-Seeded Hierarchical Accounting Groups (`initializeDefaultChartOfAccounts` — Rule 68):
 *    - 15 Primary Groups + 13 Standard Sub-Groups persisted encrypted inside
 *      `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` via `src/core/anke-vault-engine.ts`.
 *    - Stores `nature`, `affectsGrossProfit`, `parentGroupId`, and `isSystemDefault: true`
 *      (blocking deletion of system groups per Rule 11).
 *    - Supports creating & altering custom sub-groups (`createOrAlterAccountGroup`) with
 *      circular-hierarchy prevention and O(1) `Map` index sync in `src/core/anke-accounting-engine.ts`.
 * 2. Full-Width Hierarchical Chart of Accounts Tree & Left-Overlay Search (`openChartOfAccountsTree` —
 *    Rules 1, 2, 3, 18, 100):
 *    - 60-30-10 Matte Corporate Palette (`#FDFBF7` Ivory, `#333333` Charcoal, `#800000` Maroon,
 *      `#D4AF37` Gold focus ring) with `attachUniversalAnkeKeyboard` (`↑`/`↓` navigate, `←`/`→`
 *      collapse/expand, `Enter` drill-down to group ledgers, `Alt+C` create custom sub-group,
 *      `Ctrl+Enter` alter group, `Ctrl+F` Left-Overlay fuzzy search, `Esc` step-back).
 * 3. Opening Balance Difference Highlight Guard (`computeOpeningBalanceSummary` — Rule 69):
 *    - Exact 1-paisa calculation of total `openingDebit` vs `openingCredit` across all company ledgers;
 *      renders a prominent Rich Maroon (`#800000`) alert banner whenever difference `>= ₹0.01`,
 *      exported for Chart of Accounts, Trial Balance, and Balance Sheet screens.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeMastersFile,
  AnkeVaultEngine,
  ankeVaultEngine,
  normalizeCompanyId,
} from '../core/anke-vault-engine';
import {
  AnkeAccountingEngine,
  AnkeEntrySide,
  AnkeLedgerRecord,
  ankeAccountingEngine,
  roundToPaise,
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
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// Constants & Types — 28 Standard Indian Accounting Groups (Rule 68)
// ============================================================================

export type AnkeAccountGroupNature = 'ASSETS' | 'LIABILITIES' | 'INCOME' | 'EXPENSES';

export const ANKE_ACCOUNT_GROUP_NATURES: readonly AnkeAccountGroupNature[] = [
  'ASSETS',
  'LIABILITIES',
  'INCOME',
  'EXPENSES',
];

export interface AnkeAccountGroup {
  id: string;
  name: string;
  alias?: string;
  nature: AnkeAccountGroupNature;
  affectsGrossProfit: boolean;
  parentGroupId: string | null;
  isSystemDefault: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface CreateOrAlterAccountGroupInput {
  id?: string;
  name: string;
  alias?: string;
  parentGroupId: string;
  affectsGrossProfit?: boolean;
}

export interface AccountGroupMutationResult {
  success: boolean;
  group?: AnkeAccountGroup;
  groups?: AnkeAccountGroup[];
  error?: string;
}

export interface AnkeOpeningBalanceSummary {
  totalOpeningDebit: number;
  totalOpeningCredit: number;
  differenceAmount: number;
  differencePaise: number;
  /** Which side has the higher total (`'Dr'` | `'Cr'` | `'BALANCED'`). */
  differenceSide: AnkeEntrySide | 'BALANCED';
  /** Which side needs a balancing entry to balance Opening Balances. */
  balancingSide: AnkeEntrySide | 'BALANCED';
  hasDifference: boolean;
  ledgerCount: number;
  bannerText: string;
}

export interface AnkeChartOfAccountsTreeRow {
  group: AnkeAccountGroup;
  parentName: string;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  directLedgerCount: number;
  subtreeLedgerCount: number;
  openingNetDr: number;
  openingDisplay: string;
}

export interface ChartOfAccountsVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface OpenChartOfAccountsOptions extends ChartOfAccountsVaultOptions {
  companyId?: string;
  companyName?: string;
  onDrillDownGroup?: (group: AnkeAccountGroup, ledgers: AnkeLedgerRecord[]) => void;
  onGroupsUpdated?: (groups: AnkeAccountGroup[]) => void;
  onClose?: () => void;
}

export interface AnkeChartOfAccountsHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeChartOfAccountsTreeRow>;
  refresh: () => Promise<void>;
  getGroups: () => readonly AnkeAccountGroup[];
  getOpeningSummary: () => AnkeOpeningBalanceSummary;
  destroy: () => void;
}

interface StandardGroupSeed {
  id: string;
  name: string;
  nature: AnkeAccountGroupNature;
  affectsGrossProfit: boolean;
  parentGroupId: string | null;
}

/**
 * Canonical 28 Indian Accounting Groups (15 Primary Groups + 13 Standard Sub-Groups — Rule 68).
 */
export const STANDARD_INDIAN_ACCOUNT_GROUPS: readonly StandardGroupSeed[] = Object.freeze([
  // --- 15 Primary Groups ---
  { id: 'GRP_CAPITAL_ACCOUNT', name: 'Capital Account', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_CURRENT_ASSETS', name: 'Current Assets', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_CURRENT_LIABILITIES', name: 'Current Liabilities', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_FIXED_ASSETS', name: 'Fixed Assets', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_INVESTMENTS', name: 'Investments', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_LOANS_LIABILITY', name: 'Loans (Liability)', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_SUSPENSE_AC', name: 'Suspense A/c', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_MISC_EXPENSES_ASSET', name: 'Misc. Expenses (ASSET)', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_BRANCH_DIVISIONS', name: 'Branch / Divisions', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_SALES_ACCOUNTS', name: 'Sales Accounts', nature: 'INCOME', affectsGrossProfit: true, parentGroupId: null },
  { id: 'GRP_PURCHASE_ACCOUNTS', name: 'Purchase Accounts', nature: 'EXPENSES', affectsGrossProfit: true, parentGroupId: null },
  { id: 'GRP_DIRECT_INCOMES', name: 'Direct Incomes', nature: 'INCOME', affectsGrossProfit: true, parentGroupId: null },
  { id: 'GRP_DIRECT_EXPENSES', name: 'Direct Expenses', nature: 'EXPENSES', affectsGrossProfit: true, parentGroupId: null },
  { id: 'GRP_INDIRECT_INCOMES', name: 'Indirect Incomes', nature: 'INCOME', affectsGrossProfit: false, parentGroupId: null },
  { id: 'GRP_INDIRECT_EXPENSES', name: 'Indirect Expenses', nature: 'EXPENSES', affectsGrossProfit: false, parentGroupId: null },

  // --- 13 Standard Sub-Groups ---
  // Under Capital Account
  { id: 'GRP_RESERVES_SURPLUS', name: 'Reserves & Surplus', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_CAPITAL_ACCOUNT' },

  // Under Current Assets
  { id: 'GRP_BANK_ACCOUNTS', name: 'Bank Accounts', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_BANK_OD_AC', name: 'Bank OD A/c', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_CASH_IN_HAND', name: 'Cash-in-Hand', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_DEPOSITS_ASSET', name: 'Deposits (Asset)', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_LOANS_ADVANCES_ASSET', name: 'Loans & Advances (Asset)', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_STOCK_IN_HAND', name: 'Stock-in-Hand', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },
  { id: 'GRP_SUNDRY_DEBTORS', name: 'Sundry Debtors', nature: 'ASSETS', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_ASSETS' },

  // Under Current Liabilities
  { id: 'GRP_SUNDRY_CREDITORS', name: 'Sundry Creditors', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_LIABILITIES' },
  { id: 'GRP_DUTIES_TAXES', name: 'Duties & Taxes', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_LIABILITIES' },
  { id: 'GRP_PROVISIONS', name: 'Provisions', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_CURRENT_LIABILITIES' },

  // Under Loans (Liability)
  { id: 'GRP_SECURED_LOANS', name: 'Secured Loans', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_LOANS_LIABILITY' },
  { id: 'GRP_UNSECURED_LOANS', name: 'Unsecured Loans', nature: 'LIABILITIES', affectsGrossProfit: false, parentGroupId: 'GRP_LOANS_LIABILITY' },
]);

// ============================================================================
// Pure Formatting, Normalization, Cycle Check & Tree Helpers (Rules 39, 68, 69)
// ============================================================================

export function formatInrAmount(amount: number): string {
  const clean = roundToPaise(Math.abs(Number(amount) || 0));
  return clean.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isValidGroupNature(value: unknown): value is AnkeAccountGroupNature {
  return (
    value === 'ASSETS' ||
    value === 'LIABILITIES' ||
    value === 'INCOME' ||
    value === 'EXPENSES'
  );
}

export function normalizeAccountGroup(raw: unknown): AnkeAccountGroup | null {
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
    nature: isValidGroupNature(src.nature) ? src.nature : 'ASSETS',
    affectsGrossProfit: Boolean(src.affectsGrossProfit),
    parentGroupId:
      typeof src.parentGroupId === 'string' && src.parentGroupId.trim()
        ? src.parentGroupId.trim()
        : null,
    isSystemDefault: Boolean(src.isSystemDefault),
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

/**
 * Checks whether setting `candidateParentId` as the parent of `groupId` would introduce
 * a self-reference or cycle anywhere up the ancestor chain.
 */
export function wouldCreateGroupCycle(
  groups: readonly AnkeAccountGroup[],
  groupId: string,
  candidateParentId: string | null
): boolean {
  if (!candidateParentId) return false;
  if (groupId === candidateParentId) return true;

  const byId = new Map<string, AnkeAccountGroup>();
  for (const g of groups) byId.set(g.id, g);

  const visited = new Set<string>([groupId]);
  let cursor: string | null = candidateParentId;
  let guard = 0;

  while (cursor && guard <= groups.length + 2) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    cursor = node.parentGroupId;
    guard += 1;
  }
  return false;
}

export function buildStandardAccountGroupSeeds(timestampIso?: string): AnkeAccountGroup[] {
  const iso = timestampIso || new Date().toISOString();
  return STANDARD_INDIAN_ACCOUNT_GROUPS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    nature: seed.nature,
    affectsGrossProfit: seed.affectsGrossProfit,
    parentGroupId: seed.parentGroupId,
    isSystemDefault: true,
    createdAt: iso,
    updatedAt: iso,
  }));
}

function resolveLedgerGroupMatch(
  ledger: AnkeLedgerRecord,
  groupsById: Map<string, AnkeAccountGroup>,
  groupsByName: Map<string, AnkeAccountGroup>
): AnkeAccountGroup | null {
  const rawGroupId = String((ledger as Record<string, unknown>).groupId ?? '').trim();
  if (rawGroupId && groupsById.has(rawGroupId)) {
    return groupsById.get(rawGroupId)!;
  }
  const byName = normalizeNameKey(ledger.group || ledger.parent);
  if (byName && groupsByName.has(byName)) {
    return groupsByName.get(byName)!;
  }
  return null;
}

function resolveLedgerOpeningSide(
  ledger: AnkeLedgerRecord,
  matchedGroup: AnkeAccountGroup | null
): AnkeEntrySide {
  const rawType = String(ledger.openingType ?? '').trim().toLowerCase();
  if (rawType === 'cr' || rawType === 'credit') return 'Cr';
  if (rawType === 'dr' || rawType === 'debit') return 'Dr';

  if (matchedGroup) {
    return matchedGroup.nature === 'LIABILITIES' || matchedGroup.nature === 'INCOME'
      ? 'Cr'
      : 'Dr';
  }

  const grp = String(ledger.group || ledger.parent || '').toLowerCase();
  if (
    grp.includes('creditor') ||
    grp.includes('liabilit') ||
    grp.includes('capital') ||
    grp.includes('sales') ||
    grp.includes('income') ||
    grp.includes('duties') ||
    grp.includes('provision') ||
    grp.includes('reserve') ||
    grp.includes('loan')
  ) {
    return 'Cr';
  }
  return 'Dr';
}

/**
 * Opening Balance Difference Highlight Guard (Rule 69).
 * Computes exact 1-paisa Total Opening Debit vs Total Opening Credit across all ledgers,
 * exported for Chart of Accounts, Trial Balance, and Balance Sheet screens.
 */
export function computeOpeningBalanceSummary(
  ledgers: readonly AnkeLedgerRecord[],
  groups: readonly AnkeAccountGroup[] = []
): AnkeOpeningBalanceSummary {
  const groupsById = new Map<string, AnkeAccountGroup>();
  const groupsByName = new Map<string, AnkeAccountGroup>();
  for (const g of groups) {
    groupsById.set(g.id, g);
    groupsByName.set(normalizeNameKey(g.name), g);
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;

  for (const ledger of ledgers) {
    if (!ledger || typeof ledger !== 'object') continue;
    const rawOp = Number(ledger.openingBalance ?? 0);
    if (!Number.isFinite(rawOp) || rawOp === 0) continue;

    const matchedGroup = resolveLedgerGroupMatch(ledger, groupsById, groupsByName);
    let side = resolveLedgerOpeningSide(ledger, matchedGroup);
    if (rawOp < 0) {
      side = side === 'Dr' ? 'Cr' : 'Dr';
    }
    const amtPaise = toPaise(Math.abs(rawOp));
    if (side === 'Dr') totalDebitPaise += amtPaise;
    else totalCreditPaise += amtPaise;
  }

  const totalOpeningDebit = roundToPaise(totalDebitPaise / 100);
  const totalOpeningCredit = roundToPaise(totalCreditPaise / 100);
  const differencePaise = Math.abs(totalDebitPaise - totalCreditPaise);
  const differenceAmount = roundToPaise(differencePaise / 100);
  const hasDifference = differencePaise >= 1; // >= ₹0.01

  const differenceSide: AnkeEntrySide | 'BALANCED' = !hasDifference
    ? 'BALANCED'
    : totalDebitPaise > totalCreditPaise
    ? 'Dr'
    : 'Cr';
  const balancingSide: AnkeEntrySide | 'BALANCED' = !hasDifference
    ? 'BALANCED'
    : differenceSide === 'Dr'
    ? 'Cr'
    : 'Dr';

  const bannerText = hasDifference
    ? `Difference in Opening Balances: ₹ ${formatInrAmount(differenceAmount)} ${differenceSide}`
    : 'Opening Balances Balanced (₹ 0.00 Difference)';

  return {
    totalOpeningDebit,
    totalOpeningCredit,
    differenceAmount,
    differencePaise,
    differenceSide,
    balancingSide,
    hasDifference,
    ledgerCount: ledgers.length,
    bannerText,
  };
}

/**
 * Reusable Rich Maroon (`#800000`) Opening Balance Difference Alert Banner for
 * Chart of Accounts, Trial Balance, and Balance Sheet screens (Rule 69).
 */
export function renderOpeningBalanceDifferenceBannerHtml(
  summary: AnkeOpeningBalanceSummary,
  actionButtonLabel?: string
): string {
  if (!summary.hasDifference) return '';

  return `
    <div class="anke-coa-diff-banner" role="alert" data-anke-opening-diff-banner="1">
      <div class="anke-coa-diff-main">
        <div class="anke-coa-diff-title">${escapeAnkeHtml(summary.bannerText)}</div>
        <div class="anke-coa-diff-sub">
          Total Opening Dr: ₹ ${escapeAnkeHtml(formatInrAmount(summary.totalOpeningDebit))} ·
          Total Opening Cr: ₹ ${escapeAnkeHtml(formatInrAmount(summary.totalOpeningCredit))} ·
          Requires ₹ ${escapeAnkeHtml(formatInrAmount(summary.differenceAmount))} ${escapeAnkeHtml(summary.balancingSide)} to balance
        </div>
      </div>
      ${
        actionButtonLabel
          ? `<button type="button" class="anke-coa-diff-action" data-coa-diff-action="1">${escapeAnkeHtml(actionButtonLabel)}</button>`
          : ''
      }
    </div>
  `;
}

export function buildFlattenedChartOfAccountsRows(
  groups: readonly AnkeAccountGroup[],
  ledgers: readonly AnkeLedgerRecord[],
  expandedIds: ReadonlySet<string>
): AnkeChartOfAccountsTreeRow[] {
  const byId = new Map<string, AnkeAccountGroup>();
  const byName = new Map<string, AnkeAccountGroup>();
  const childrenMap = new Map<string, AnkeAccountGroup[]>();

  for (const g of groups) {
    byId.set(g.id, g);
    byName.set(normalizeNameKey(g.name), g);
    const pKey = g.parentGroupId && g.parentGroupId.trim() ? g.parentGroupId : '__ROOT__';
    const bucket = childrenMap.get(pKey);
    if (bucket) bucket.push(g);
    else childrenMap.set(pKey, [g]);
  }

  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  // Direct ledger counts & opening net Dr paise per group
  const directLedgersByGroup = new Map<string, number>();
  const directNetPaiseByGroup = new Map<string, number>();

  for (const ledger of ledgers) {
    const matched = resolveLedgerGroupMatch(ledger, byId, byName);
    if (!matched) continue;
    directLedgersByGroup.set(matched.id, (directLedgersByGroup.get(matched.id) ?? 0) + 1);
    const rawOp = Number(ledger.openingBalance ?? 0);
    if (Number.isFinite(rawOp) && rawOp !== 0) {
      let side = resolveLedgerOpeningSide(ledger, matched);
      if (rawOp < 0) side = side === 'Dr' ? 'Cr' : 'Dr';
      const delta = side === 'Dr' ? toPaise(Math.abs(rawOp)) : -toPaise(Math.abs(rawOp));
      directNetPaiseByGroup.set(matched.id, (directNetPaiseByGroup.get(matched.id) ?? 0) + delta);
    }
  }

  const subtreeCache = new Map<string, { count: number; netPaise: number }>();
  const computeSubtree = (groupId: string, guard = new Set<string>()): { count: number; netPaise: number } => {
    const cached = subtreeCache.get(groupId);
    if (cached) return cached;
    if (guard.has(groupId)) return { count: 0, netPaise: 0 };
    guard.add(groupId);

    let count = directLedgersByGroup.get(groupId) ?? 0;
    let netPaise = directNetPaiseByGroup.get(groupId) ?? 0;
    for (const child of childrenMap.get(groupId) ?? []) {
      const sub = computeSubtree(child.id, guard);
      count += sub.count;
      netPaise += sub.netPaise;
    }
    const res = { count, netPaise };
    subtreeCache.set(groupId, res);
    return res;
  };

  const rows: AnkeChartOfAccountsTreeRow[] = [];
  const walk = (parentKey: string, depth: number, visited = new Set<string>()) => {
    const list = childrenMap.get(parentKey) ?? [];
    for (const grp of list) {
      if (visited.has(grp.id)) continue;
      visited.add(grp.id);
      const kids = childrenMap.get(grp.id) ?? [];
      const hasChildren = kids.length > 0;
      const isExpanded = hasChildren && expandedIds.has(grp.id);
      const sub = computeSubtree(grp.id);
      const netDr = roundToPaise(sub.netPaise / 100);
      const absAmt = roundToPaise(Math.abs(netDr));
      const openingDisplay =
        absAmt === 0 ? '—' : `₹ ${formatInrAmount(absAmt)} ${netDr >= 0 ? 'Dr' : 'Cr'}`;

      rows.push({
        group: grp,
        parentName: grp.parentGroupId ? byId.get(grp.parentGroupId)?.name ?? 'Primary' : 'Primary',
        depth,
        hasChildren,
        isExpanded,
        directLedgerCount: directLedgersByGroup.get(grp.id) ?? 0,
        subtreeLedgerCount: sub.count,
        openingNetDr: netDr,
        openingDisplay,
      });

      if (isExpanded) {
        walk(grp.id, depth + 1, visited);
      }
    }
  };

  walk('__ROOT__', 0);
  return rows;
}

// ============================================================================
// 1. Encrypted `masters.anke` Persistence & `Map` Index Sync (Rules 11, 67, 68, 92)
// ============================================================================

function buildEmptyMastersFile(companyId: string): AnkeMastersFile {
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

async function loadMastersFileRaw(
  companyId: string,
  options: ChartOfAccountsVaultOptions = {}
): Promise<AnkeMastersFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const loaded = await vault.loadVaultPartition<AnkeMastersFile>(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  });
  return loaded ?? buildEmptyMastersFile(safeId);
}

/**
 * Automatically seeds the 28 standard Indian accounting groups (15 Primary + 13 Sub-Groups)
 * into `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke` idempotently while preserving any
 * custom sub-groups and existing ledgers, and syncs the O(1) `Map` index in `AnkeAccountingEngine`.
 */
export async function initializeDefaultChartOfAccounts(
  companyId: string,
  options: ChartOfAccountsVaultOptions = {}
): Promise<{ groups: AnkeAccountGroup[]; seededCount: number; alreadyInitialized: boolean }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const nowIso = new Date().toISOString();

  const masters = await loadMastersFileRaw(safeId, options);
  const existingGroups = (Array.isArray(masters.groups) ? masters.groups : [])
    .map((g) => normalizeAccountGroup(g))
    .filter((g): g is AnkeAccountGroup => g !== null);

  const byId = new Map<string, AnkeAccountGroup>();
  const byName = new Map<string, AnkeAccountGroup>();
  for (const g of existingGroups) {
    byId.set(g.id, g);
    byName.set(normalizeNameKey(g.name), g);
  }

  const standardSeeds = buildStandardAccountGroupSeeds(nowIso);
  let seededCount = 0;

  for (const seed of standardSeeds) {
    if (!byId.has(seed.id) && !byName.has(normalizeNameKey(seed.name))) {
      existingGroups.push(seed);
      byId.set(seed.id, seed);
      byName.set(normalizeNameKey(seed.name), seed);
      seededCount += 1;
    }
  }

  if (seededCount > 0 || !Array.isArray(masters.groups) || masters.groups.length === 0) {
    const nextMasters: AnkeMastersFile = {
      ...masters,
      companyId: safeId,
      groups: existingGroups as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    };
    await vault.saveVaultPartition(safeId, 'masters', nextMasters, {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
  }

  engine.syncGroupsIndex(existingGroups, safeId);

  return {
    groups: existingGroups,
    seededCount,
    alreadyInitialized: seededCount === 0,
  };
}

export async function loadChartOfAccountsData(
  companyId: string,
  options: ChartOfAccountsVaultOptions = {}
): Promise<{
  groups: AnkeAccountGroup[];
  ledgers: AnkeLedgerRecord[];
  openingSummary: AnkeOpeningBalanceSummary;
}> {
  const safeId = normalizeCompanyId(companyId);
  const { groups } = await initializeDefaultChartOfAccounts(safeId, options);
  const masters = await loadMastersFileRaw(safeId, options);
  const ledgers = (Array.isArray(masters.ledgers) ? masters.ledgers : []) as AnkeLedgerRecord[];
  const openingSummary = computeOpeningBalanceSummary(ledgers, groups);
  return { groups, ledgers, openingSummary };
}

/**
 * Creates a custom sub-group or alters an existing group in `masters.anke`, enforcing
 * circular-hierarchy prevention, role permissions, system-default invariants, and O(1) `Map` sync.
 */
export async function createOrAlterAccountGroup(
  companyId: string,
  input: CreateOrAlterAccountGroupInput,
  options: ChartOfAccountsVaultOptions = {}
): Promise<AccountGroupMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const cleanName = String(input.name || '').trim().slice(0, 80);
  if (!cleanName) {
    const err = 'Account Group Name is required.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const { groups } = await initializeDefaultChartOfAccounts(safeId, options);
  const masters = await loadMastersFileRaw(safeId, options);
  const nowIso = new Date().toISOString();

  const existingIdx = input.id ? groups.findIndex((g) => g.id === input.id) : -1;
  const isAlter = existingIdx >= 0;
  const existing = isAlter ? groups[existingIdx] : null;

  // Duplicate name check (case-insensitive)
  const nameKey = normalizeNameKey(cleanName);
  const duplicate = groups.find(
    (g) => normalizeNameKey(g.name) === nameKey && (!existing || g.id !== existing.id)
  );
  if (duplicate) {
    const err = `Account group "${cleanName}" already exists.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const parentId = String(input.parentGroupId || '').trim();
  const parentGroup = parentId ? groups.find((g) => g.id === parentId) ?? null : null;

  if (!isAlter && !parentGroup) {
    const err = 'Select a valid parent group when creating a custom sub-group.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  if (existing && existing.isSystemDefault && parentId !== (existing.parentGroupId ?? '')) {
    const err = 'System default primary/standard groups cannot be reparented (Rule 11 & 68).';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  if (isAlter && existing && !existing.isSystemDefault) {
    if (!parentGroup) {
      const err = 'Custom sub-groups must remain nested under an existing parent group.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    if (wouldCreateGroupCycle(groups, existing.id, parentGroup.id)) {
      const err = 'Circular group hierarchy detected: a group cannot be placed under itself or its descendant.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
  }

  const inheritedNature: AnkeAccountGroupNature = existing?.isSystemDefault
    ? existing.nature
    : parentGroup!.nature;

  const inheritedAffectsGp =
    typeof input.affectsGrossProfit === 'boolean' &&
    (inheritedNature === 'INCOME' || inheritedNature === 'EXPENSES')
      ? input.affectsGrossProfit
      : existing?.isSystemDefault
      ? existing.affectsGrossProfit
      : parentGroup!.affectsGrossProfit;

  const cleanAlias =
    typeof input.alias === 'string' && input.alias.trim()
      ? input.alias.trim().slice(0, 64)
      : undefined;

  let savedGroup: AnkeAccountGroup;
  const nextGroups = [...groups];

  if (isAlter && existing) {
    savedGroup = {
      ...existing,
      name: existing.isSystemDefault ? existing.name : cleanName,
      alias: cleanAlias,
      parentGroupId: existing.isSystemDefault ? existing.parentGroupId : parentGroup!.id,
      nature: inheritedNature,
      affectsGrossProfit: inheritedAffectsGp,
      updatedAt: nowIso,
    };
    nextGroups[existingIdx] = savedGroup;
  } else {
    const slug = cleanName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28);
    savedGroup = {
      id: `GRP_CUST_${slug || 'SUB'}_${Date.now().toString(36).toUpperCase()}`,
      name: cleanName,
      alias: cleanAlias,
      nature: inheritedNature,
      affectsGrossProfit: inheritedAffectsGp,
      parentGroupId: parentGroup!.id,
      isSystemDefault: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    nextGroups.push(savedGroup);
  }

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      companyId: safeId,
      groups: nextGroups as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  engine.syncGroupsIndex(nextGroups, safeId);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'ACCOUNT_GROUP',
      entityId: savedGroup.id,
      action: isAlter ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing
        ? {
            name: existing.name,
            alias: existing.alias ?? null,
            parentGroupId: existing.parentGroupId,
            nature: existing.nature,
          }
        : null,
      afterSnapshot: {
        name: savedGroup.name,
        alias: savedGroup.alias ?? null,
        parentGroupId: savedGroup.parentGroupId,
        nature: savedGroup.nature,
        affectsGrossProfit: savedGroup.affectsGrossProfit,
      },
      timestamp: nowIso,
      note: isAlter
        ? `Altered account group "${savedGroup.name}"`
        : `Created custom sub-group "${savedGroup.name}" under ${parentGroup!.name}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    isAlter
      ? `Updated account group "${savedGroup.name}".`
      : `Created sub-group "${savedGroup.name}" under ${parentGroup!.name}.`,
    'success',
    2000
  );

  return { success: true, group: savedGroup, groups: nextGroups };
}

/**
 * Deletes a custom sub-group ONLY if it is NOT a system default group, has zero child groups,
 * and has zero linked ledgers (Rule 11).
 */
export async function deleteAccountGroup(
  companyId: string,
  groupId: string,
  options: ChartOfAccountsVaultOptions = {}
): Promise<AccountGroupMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const { groups, ledgers } = await loadChartOfAccountsData(safeId, options);
  const target = groups.find((g) => g.id === groupId);
  if (!target) {
    return { success: false, error: 'Account group not found.' };
  }

  if (target.isSystemDefault) {
    const err = `System default group "${target.name}" cannot be deleted (Rule 11 & 68).`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const hasChildGroup = groups.some((g) => g.parentGroupId === target.id);
  if (hasChildGroup) {
    const err = `Cannot delete "${target.name}" while child sub-groups exist under it.`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const targetNameKey = normalizeNameKey(target.name);
  const hasLinkedLedger = ledgers.some((l) => {
    const gid = String((l as Record<string, unknown>).groupId ?? '').trim();
    return gid === target.id || normalizeNameKey(l.group || l.parent) === targetNameKey;
  });
  if (hasLinkedLedger) {
    const err = `Cannot delete "${target.name}" because one or more ledgers belong to this group (Rule 11).`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const nowIso = new Date().toISOString();
  const masters = await loadMastersFileRaw(safeId, options);
  const nextGroups = groups.filter((g) => g.id !== target.id);

  await vault.saveVaultPartition(
    safeId,
    'masters',
    {
      ...masters,
      companyId: safeId,
      groups: nextGroups as unknown as Record<string, unknown>[],
      updatedAt: nowIso,
    },
    {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  engine.syncGroupsIndex(nextGroups, safeId);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'ACCOUNT_GROUP',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: { name: target.name, parentGroupId: target.parentGroupId, nature: target.nature },
      afterSnapshot: null,
      timestamp: nowIso,
      note: `Deleted unused custom sub-group "${target.name}"`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Deleted custom sub-group "${target.name}".`, 'info', 2000);
  return { success: true, groups: nextGroups };
}

// ============================================================================
// 2. Full-Width Hierarchical Chart of Accounts Tree & Left-Overlay Search
// ============================================================================

export function renderCoaSearchDrawerHtml(
  query: string,
  groups: readonly AnkeAccountGroup[]
): string {
  const byId = new Map(groups.map((g) => [g.id, g.name]));
  const searchable = groups.map((g) => ({
    id: g.id,
    name: g.name,
    alias: g.alias ?? '',
    nature: g.nature,
    parentName: g.parentGroupId ? byId.get(g.parentGroupId) ?? 'Primary' : 'Primary',
  }));
  const matched = query.trim()
    ? fuzzyFilterRecords(searchable, query.trim(), ['name', 'alias', 'parentName', 'nature'])
    : searchable.slice(0, 40);

  const itemsHtml =
    matched.length === 0
      ? '<div class="anke-sec-hint">No matching accounting groups found.</div>'
      : matched
          .map(
            (m) => `
              <button type="button" class="anke-coa-search-item" data-coa-jump="${escapeAnkeHtml(m.id)}">
                <span class="anke-coa-search-name">${escapeAnkeHtml(m.name)}</span>
                <span class="anke-coa-search-meta">${escapeAnkeHtml(m.parentName)} · ${escapeAnkeHtml(m.nature)}</span>
              </button>
            `
          )
          .join('');

  return `
    <div class="anke-gov-filter-form" data-coa-search-drawer="1">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-coa-search-input">Fuzzy Search Account Group</label>
        <input
          id="anke-coa-search-input"
          type="text"
          class="anke-sec-input"
          data-coa-search-input="1"
          value="${escapeAnkeHtml(query)}"
          placeholder="Type e.g. debtors, cash, gst, loans..."
          autocomplete="off"
        />
      </div>
      <div class="anke-coa-search-results" data-coa-search-results="1">${itemsHtml}</div>
    </div>
  `;
}

export function renderCoaGroupFormHtml(params: {
  mode: 'CREATE' | 'ALTER';
  editingGroup: AnkeAccountGroup | null;
  defaultParentId: string;
  groups: readonly AnkeAccountGroup[];
}): string {
  const { mode, editingGroup, defaultParentId, groups } = params;
  const isAlter = mode === 'ALTER' && Boolean(editingGroup);
  const isSystem = Boolean(editingGroup?.isSystemDefault);
  const selectedParent = isAlter
    ? editingGroup!.parentGroupId ?? ''
    : defaultParentId || 'GRP_CURRENT_ASSETS';

  const parentOptionsHtml = groups
    .filter((g) => !editingGroup || !wouldCreateGroupCycle(groups, editingGroup.id, g.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (g) =>
        `<option value="${escapeAnkeHtml(g.id)}" ${selectedParent === g.id ? 'selected' : ''}>${escapeAnkeHtml(g.name)} (${escapeAnkeHtml(g.nature)})</option>`
    )
    .join('');

  return `
    <section class="anke-coa-form-panel" data-coa-form-panel="1" aria-label="${isAlter ? 'Alter Account Group' : 'Create Custom Sub-Group'}">
      <div class="anke-sec-section-head">
        <h2 class="anke-sec-section-title">${
          isAlter ? `Alter Account Group — ${escapeAnkeHtml(editingGroup!.name)}` : 'Create Custom Sub-Group (Alt+C)'
        }</h2>
        <span class="anke-sec-section-note">${
          isSystem ? 'System group: alias editable only (Rule 11 & 68)' : 'Nature inherits automatically from parent group'
        }</span>
      </div>
      <div class="anke-coa-form-grid">
        <div class="anke-sec-field">
          <label class="anke-sec-label" for="anke-coa-f-name">Group Name *</label>
          <input
            id="anke-coa-f-name"
            type="text"
            class="anke-sec-input"
            data-coa-f-name="1"
            value="${escapeAnkeHtml(editingGroup?.name ?? '')}"
            placeholder="e.g. Export Debtors, Gujarat Branch"
            autocomplete="off"
            ${isSystem ? 'disabled' : ''}
          />
        </div>
        <div class="anke-sec-field">
          <label class="anke-sec-label" for="anke-coa-f-alias">Alias / Short Code</label>
          <input
            id="anke-coa-f-alias"
            type="text"
            class="anke-sec-input"
            data-coa-f-alias="1"
            value="${escapeAnkeHtml(editingGroup?.alias ?? '')}"
            placeholder="Optional quick-search alias"
            autocomplete="off"
          />
        </div>
        <div class="anke-sec-field">
          <label class="anke-sec-label" for="anke-coa-f-parent">Under Parent Group *</label>
          <select id="anke-coa-f-parent" class="anke-sec-select" data-coa-f-parent="1" ${isSystem ? 'disabled' : ''}>
            ${parentOptionsHtml}
          </select>
        </div>
      </div>
      <div class="anke-audit-query-actions">
        ${
          isAlter && !isSystem
            ? '<button type="button" class="anke-sec-preset-btn" data-coa-f-delete="1">Delete Unused Group</button>'
            : ''
        }
        <button type="button" class="anke-btn anke-btn-secondary" data-coa-f-cancel="1">Cancel (Esc)</button>
        <button type="button" class="anke-btn anke-btn-primary" data-coa-f-save="1">${isAlter ? 'Save Changes (Enter)' : 'Create Sub-Group (Enter)'}</button>
      </div>
    </section>
  `;
}

export function renderChartOfAccountsShellHtml(params: {
  companyId: string;
  companyName: string;
  groups: readonly AnkeAccountGroup[];
  openingSummary: AnkeOpeningBalanceSummary;
}): string {
  const { companyId, companyName, groups, openingSummary } = params;
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const primaryCount = groups.filter((g) => !g.parentGroupId).length;
  const customCount = groups.filter((g) => !g.isSystemDefault).length;

  return `
    <div class="anke-gov-screen" data-anke-coa-screen="1" data-company-id="${escapeAnkeHtml(safeId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Chart of Accounts — Hierarchical Groups</h1>
          <p class="anke-gov-subtitle">
            28 standard Indian accounting groups with unlimited custom sub-groups, nature inheritance, and real-time Opening Balance difference verification.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span data-coa-meta-counts="1">${groups.length} Groups (${primaryCount} Primary · ${customCount} Custom)</span>
        </div>
      </div>

      <div data-coa-diff-host="1">
        ${renderOpeningBalanceDifferenceBannerHtml(openingSummary)}
      </div>

      <div class="anke-coa-summary-strip" data-coa-summary="1">
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Total Groups</span>
          <span class="anke-coa-stat-value" data-coa-stat="groups">${groups.length}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Total Ledgers</span>
          <span class="anke-coa-stat-value" data-coa-stat="ledgers">${openingSummary.ledgerCount}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Opening Debit (Dr)</span>
          <span class="anke-coa-stat-value" data-coa-stat="opDr">₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningDebit))}</span>
        </div>
        <div class="anke-coa-stat">
          <span class="anke-coa-stat-label">Opening Credit (Cr)</span>
          <span class="anke-coa-stat-value${openingSummary.hasDifference ? ' is-maroon' : ''}" data-coa-stat="opCr">₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningCredit))}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-coa-create-btn="1">+ New Sub-Group (Alt+C)</button>
          <button type="button" class="anke-sec-preset-btn" data-coa-alter-btn="1">Alter Group (Ctrl+Enter)</button>
          <button type="button" class="anke-sec-preset-btn" data-coa-search-btn="1">Fuzzy Search (Ctrl+F)</button>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-coa-expand-all="1">Expand All</button>
          <button type="button" class="anke-sec-preset-btn" data-coa-collapse-all="1">Collapse All</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-coa-close="1">Close (Esc)</button>
        </div>
      </div>

      <div data-coa-form-host="1"></div>
      <div data-coa-drill-host="1"></div>

      <div class="anke-gov-table-card">
        <div class="anke-gov-vtable-host" data-coa-vtable-host="1"></div>
      </div>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Hierarchical Chart of Accounts Tree
 * with Left-Overlay fuzzy search drawer and full keyboard navigation (`↑`/`↓`, `←`/`→`,
 * `Enter`, `Alt+C`, `Ctrl+Enter`, `Ctrl+F`, `Esc`).
 */
export async function openChartOfAccountsTree(
  container: HTMLElement,
  options: OpenChartOfAccountsOptions = {}
): Promise<AnkeChartOfAccountsHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let loaded = await loadChartOfAccountsData(companyId, options);
  let groups = loaded.groups;
  let ledgers = loaded.ledgers;
  let openingSummary = loaded.openingSummary;

  // Expand all primary groups by default so all 28 standard groups are immediately visible
  const expandedIds = new Set<string>(groups.filter((g) => !g.parentGroupId).map((g) => g.id));
  let visibleRows = buildFlattenedChartOfAccountsRows(groups, ledgers, expandedIds);

  let formMode: 'CREATE' | 'ALTER' | null = null;
  let formGroup: AnkeAccountGroup | null = null;
  let formDefaultParentId = 'GRP_CURRENT_ASSETS';
  let drilledGroup: AnkeAccountGroup | null = null;
  let searchQuery = '';
  let searchDrawerOpen = false;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Chart of Accounts',
    screenTitle: 'Hierarchical Accounting Groups',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'coa-top-create', shortcut: 'Alt+C', label: 'New Sub-Group', variant: 'topbar', onClick: () => openCreateForm() },
      { id: 'coa-top-search', shortcut: 'Ctrl+F', label: 'Search Groups', variant: 'topbar', onClick: () => toggleSearchDrawer() },
      { id: 'coa-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: renderChartOfAccountsShellHtml({
      companyId,
      companyName,
      groups,
      openingSummary,
    }),
    leftDrawer: {
      title: 'Search Account Groups',
      subtitle: 'Fuzzy jump to any primary or custom sub-group',
      optionsHtml: renderCoaSearchDrawerHtml(searchQuery, groups),
      contextHintHtml: '<span>←/→ Collapse/Expand · Enter Drill Ledgers · Alt+C New · Ctrl+Enter Alter</span>',
      open: false,
      onCloseClick: () => setSearchDrawerOpen(false),
    },
    footerLeftHtml: '<span>↑/↓ Navigate · ←/→ Collapse/Expand · Enter Drill Ledgers · Alt+C Create · Ctrl+Enter Alter · Ctrl+F Search · Esc Back</span>',
    footerActions: [
      { id: 'coa-foot-create', shortcut: 'Alt+C', label: 'New Sub-Group', variant: 'primary', onClick: () => openCreateForm() },
      { id: 'coa-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const vtableHost = mainEl.querySelector<HTMLElement>('[data-coa-vtable-host="1"]') ?? mainEl;
  const formHost = mainEl.querySelector<HTMLElement>('[data-coa-form-host="1"]');
  const drillHost = mainEl.querySelector<HTMLElement>('[data-coa-drill-host="1"]');
  const diffHost = mainEl.querySelector<HTMLElement>('[data-coa-diff-host="1"]');

  const columns: AnkeVirtualColumn<AnkeChartOfAccountsTreeRow>[] = [
    {
      key: 'name',
      label: 'Accounting Group Hierarchy',
      renderCell: (row) => {
        const indentPx = row.depth * 22;
        const symbol = row.hasChildren ? (row.isExpanded ? '−' : '+') : '·';
        const primaryCls = row.depth === 0 ? ' is-primary' : '';
        const sysLabel = row.group.isSystemDefault
          ? '<span class="anke-coa-system-tag">System</span>'
          : '<span class="anke-coa-system-tag">Custom</span>';
        return `
          <div class="anke-coa-tree-cell">
            <span class="anke-coa-indent" style="width:${indentPx}px"></span>
            <span class="anke-coa-expander${row.hasChildren ? '' : ' is-leaf'}" data-coa-toggle-id="${escapeAnkeHtml(row.group.id)}">${symbol}</span>
            <span class="anke-coa-group-name${primaryCls}">${escapeAnkeHtml(row.group.name)}</span>
            ${sysLabel}
          </div>
        `;
      },
    },
    {
      key: 'nature',
      label: 'Nature',
      renderCell: (row) =>
        `<span class="anke-coa-nature is-${row.group.nature.toLowerCase()}">${escapeAnkeHtml(row.group.nature)}</span>`,
    },
    {
      key: 'grossProfit',
      label: 'Gross Profit',
      renderCell: (row) =>
        `<span class="anke-gov-mono">${row.group.affectsGrossProfit ? 'Yes' : 'No'}</span>`,
    },
    {
      key: 'ledgers',
      label: 'Ledgers',
      align: 'right',
      numeric: true,
      renderCell: (row) => `<span class="anke-gov-mono">${row.subtreeLedgerCount}</span>`,
    },
    {
      key: 'opening',
      label: 'Opening Balance',
      align: 'right',
      numeric: true,
      renderCell: (row) => `<span class="anke-gov-mono">${escapeAnkeHtml(row.openingDisplay)}</span>`,
    },
  ];

  const table = createVirtualScrollTable<AnkeChartOfAccountsTreeRow>(vtableHost, {
    items: visibleRows,
    columns,
    rowHeight: 36,
    viewportHeight: 380,
    ariaLabel: 'Chart of Accounts Hierarchical Tree',
    getRowId: (row) => row.group.id,
    emptyTitle: 'No Accounting Groups Available',
    emptySubtitle: 'Press Alt+C to create a custom accounting group.',
    onSelectRow: (row) => {
      drillIntoGroup(row.group);
    },
    onEscape: () => handleEscape(),
  });

  const syncTableAndStats = (preserveActiveId?: string) => {
    visibleRows = buildFlattenedChartOfAccountsRows(groups, ledgers, expandedIds);
    table.setItems(visibleRows, false);
    if (preserveActiveId) {
      const idx = visibleRows.findIndex((r) => r.group.id === preserveActiveId);
      if (idx >= 0) table.setActiveIndex(idx);
    }

    if (diffHost) {
      diffHost.innerHTML = renderOpeningBalanceDifferenceBannerHtml(openingSummary);
    }
    const setStat = (key: string, val: string) => {
      const el = mainEl.querySelector<HTMLElement>(`[data-coa-stat="${key}"]`);
      if (el) el.textContent = val;
    };
    setStat('groups', String(groups.length));
    setStat('ledgers', String(openingSummary.ledgerCount));
    setStat('opDr', `₹ ${formatInrAmount(openingSummary.totalOpeningDebit)}`);
    setStat('opCr', `₹ ${formatInrAmount(openingSummary.totalOpeningCredit)}`);
    const metaEl = mainEl.querySelector<HTMLElement>('[data-coa-meta-counts="1"]');
    if (metaEl) {
      const pCount = groups.filter((g) => !g.parentGroupId).length;
      const cCount = groups.filter((g) => !g.isSystemDefault).length;
      metaEl.textContent = `${groups.length} Groups (${pCount} Primary · ${cCount} Custom)`;
    }
  };

  const renderFormPanel = () => {
    if (!formHost) return;
    if (!formMode) {
      formHost.innerHTML = '';
      return;
    }

    formHost.innerHTML = renderCoaGroupFormHtml({
      mode: formMode,
      editingGroup: formGroup,
      defaultParentId: formDefaultParentId,
      groups,
    });

    const nameInput = formHost.querySelector<HTMLInputElement>('[data-coa-f-name="1"]');
    const aliasInput = formHost.querySelector<HTMLInputElement>('[data-coa-f-alias="1"]');
    const parentSelect = formHost.querySelector<HTMLSelectElement>('[data-coa-f-parent="1"]');

    const submitForm = async () => {
      const res = await createOrAlterAccountGroup(
        companyId,
        {
          id: formMode === 'ALTER' ? formGroup?.id : undefined,
          name: formGroup?.isSystemDefault ? formGroup.name : nameInput?.value ?? '',
          alias: aliasInput?.value ?? '',
          parentGroupId: parentSelect?.value ?? '',
        },
        options
      );
      if (res.success && res.group) {
        if (res.group.parentGroupId) expandedIds.add(res.group.parentGroupId);
        formMode = null;
        formGroup = null;
        renderFormPanel();
        await refresh(res.group.id);
        options.onGroupsUpdated?.(groups);
        table.focus();
      } else {
        (nameInput && !nameInput.disabled ? nameInput : aliasInput)?.focus();
      }
    };

    formHost.querySelector<HTMLButtonElement>('[data-coa-f-save="1"]')?.addEventListener('click', () => {
      void submitForm();
    });
    formHost.querySelector<HTMLButtonElement>('[data-coa-f-cancel="1"]')?.addEventListener('click', () => {
      formMode = null;
      formGroup = null;
      renderFormPanel();
      table.focus();
    });
    formHost.querySelector<HTMLButtonElement>('[data-coa-f-delete="1"]')?.addEventListener('click', () => {
      if (!formGroup) return;
      void (async () => {
        const res = await deleteAccountGroup(companyId, formGroup!.id, options);
        if (res.success) {
          formMode = null;
          formGroup = null;
          renderFormPanel();
          await refresh();
          options.onGroupsUpdated?.(groups);
          table.focus();
        }
      })();
    });

    formHost.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach((el) => {
      el.addEventListener('keydown', (ev: Event) => {
        const e = ev as KeyboardEvent;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void submitForm();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          formMode = null;
          formGroup = null;
          renderFormPanel();
          table.focus();
        }
      });
    });

    (nameInput && !nameInput.disabled ? nameInput : aliasInput)?.focus();
  };

  const renderDrillPanel = () => {
    if (!drillHost) return;
    if (!drilledGroup) {
      drillHost.innerHTML = '';
      return;
    }

    const byId = new Map(groups.map((g) => [g.id, g]));
    const byName = new Map(groups.map((g) => [normalizeNameKey(g.name), g]));
    const matchingLedgers = ledgers.filter((l) => {
      const m = resolveLedgerGroupMatch(l, byId, byName);
      return m?.id === drilledGroup!.id;
    });

    const rowsHtml =
      matchingLedgers.length === 0
        ? `<tr><td colspan="3" class="anke-sec-hint">No ledgers directly under "${escapeAnkeHtml(drilledGroup.name)}" yet.</td></tr>`
        : matchingLedgers
            .map((l) => {
              const opAmt = Number(l.openingBalance ?? 0);
              const side = resolveLedgerOpeningSide(l, drilledGroup!);
              return `
                <tr>
                  <td><strong>${escapeAnkeHtml(l.name)}</strong></td>
                  <td class="anke-gov-mono">${escapeAnkeHtml(l.gstin || '—')}</td>
                  <td class="anke-gov-mono" style="text-align:right">₹ ${escapeAnkeHtml(formatInrAmount(opAmt))} ${escapeAnkeHtml(side)}</td>
                </tr>
              `;
            })
            .join('');

    drillHost.innerHTML = `
      <section class="anke-coa-drill-panel" data-coa-drill-panel="1">
        <div class="anke-sec-section-head">
          <h2 class="anke-sec-section-title">Ledgers Under ${escapeAnkeHtml(drilledGroup.name)} (${matchingLedgers.length})</h2>
          <button type="button" class="anke-sec-preset-btn" data-coa-drill-close="1">Back to Tree (Esc)</button>
        </div>
        <div class="anke-gov-table-wrap">
          <table class="anke-gov-table">
            <thead>
              <tr>
                <th scope="col">Ledger Name</th>
                <th scope="col">GSTIN</th>
                <th scope="col" style="text-align:right">Opening Balance</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>
    `;

    drillHost.querySelector<HTMLButtonElement>('[data-coa-drill-close="1"]')?.addEventListener('click', () => {
      drilledGroup = null;
      renderDrillPanel();
      table.focus();
    });
  };

  const drillIntoGroup = (group: AnkeAccountGroup) => {
    const byId = new Map(groups.map((g) => [g.id, g]));
    const byName = new Map(groups.map((g) => [normalizeNameKey(g.name), g]));
    const matchingLedgers = ledgers.filter((l) => resolveLedgerGroupMatch(l, byId, byName)?.id === group.id);
    if (options.onDrillDownGroup) {
      options.onDrillDownGroup(group, matchingLedgers);
    }
    drilledGroup = group;
    renderDrillPanel();
  };

  const openCreateForm = () => {
    const active = table.getActiveItem();
    formDefaultParentId = active?.group.id || 'GRP_CURRENT_ASSETS';
    formMode = 'CREATE';
    formGroup = null;
    renderFormPanel();
  };

  const openAlterForm = () => {
    const active = table.getActiveItem();
    if (!active) return;
    formMode = 'ALTER';
    formGroup = active.group;
    renderFormPanel();
  };

  const jumpToGroup = (groupId: string) => {
    const byId = new Map(groups.map((g) => [g.id, g]));
    let cur = byId.get(groupId);
    while (cur && cur.parentGroupId) {
      expandedIds.add(cur.parentGroupId);
      cur = byId.get(cur.parentGroupId);
    }
    setSearchDrawerOpen(false);
    syncTableAndStats(groupId);
    table.focus();
  };

  const bindSearchDrawerEvents = () => {
    const body = shell.leftDrawerBodyEl;
    if (!body) return;
    const input = body.querySelector<HTMLInputElement>('[data-coa-search-input="1"]');
    input?.addEventListener('input', () => {
      searchQuery = input.value;
      const resultsEl = body.querySelector<HTMLElement>('[data-coa-search-results="1"]');
      if (resultsEl) {
        const tmp = new DOMParser().parseFromString(
          renderCoaSearchDrawerHtml(searchQuery, groups),
          'text/html'
        );
        const nextList = tmp.querySelector('[data-coa-search-results="1"]');
        if (nextList) resultsEl.innerHTML = nextList.innerHTML;
        bindSearchJumpClicks();
      }
    });
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstBtn = body.querySelector<HTMLButtonElement>('[data-coa-jump]');
        const id = firstBtn?.getAttribute('data-coa-jump');
        if (id) jumpToGroup(id);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setSearchDrawerOpen(false);
      }
    });
    bindSearchJumpClicks();
  };

  const bindSearchJumpClicks = () => {
    shell.leftDrawerBodyEl?.querySelectorAll<HTMLButtonElement>('[data-coa-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-coa-jump');
        if (id) jumpToGroup(id);
      });
    });
  };

  const setSearchDrawerOpen = (open: boolean) => {
    searchDrawerOpen = open;
    shell.setLeftDrawerOpen(open);
    if (open) {
      shell.updateLeftDrawer({
        optionsHtml: renderCoaSearchDrawerHtml(searchQuery, groups),
      });
      bindSearchDrawerEvents();
      shell.leftDrawerBodyEl?.querySelector<HTMLInputElement>('[data-coa-search-input="1"]')?.focus();
    } else {
      table.focus();
    }
  };

  const toggleSearchDrawer = () => setSearchDrawerOpen(!searchDrawerOpen);

  const refresh = async (focusGroupId?: string) => {
    loaded = await loadChartOfAccountsData(companyId, options);
    groups = loaded.groups;
    ledgers = loaded.ledgers;
    openingSummary = loaded.openingSummary;
    syncTableAndStats(focusGroupId);
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (formMode) {
      formMode = null;
      formGroup = null;
      renderFormPanel();
      table.focus();
      return;
    }
    if (drilledGroup) {
      drilledGroup = null;
      renderDrillPanel();
      table.focus();
      return;
    }
    if (searchDrawerOpen) {
      setSearchDrawerOpen(false);
      return;
    }
    destroy();
    options.onClose?.();
  };

  const onTreeKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const active = table.getActiveItem();
    if (!active) return;

    if (e.key === 'ArrowRight' && !e.ctrlKey && !e.altKey) {
      if (active.hasChildren && !active.isExpanded) {
        e.preventDefault();
        e.stopPropagation();
        expandedIds.add(active.group.id);
        syncTableAndStats(active.group.id);
      }
    } else if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.altKey) {
      if (active.hasChildren && active.isExpanded) {
        e.preventDefault();
        e.stopPropagation();
        expandedIds.delete(active.group.id);
        syncTableAndStats(active.group.id);
      } else if (active.group.parentGroupId) {
        e.preventDefault();
        e.stopPropagation();
        syncTableAndStats(active.group.parentGroupId);
      }
    }
  };

  mainEl.addEventListener('keydown', onTreeKeyDown);
  vtableHost.addEventListener('click', (e) => {
    const toggleEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-coa-toggle-id]');
    if (!toggleEl || toggleEl.classList.contains('is-leaf')) return;
    e.stopPropagation();
    const id = toggleEl.getAttribute('data-coa-toggle-id');
    if (!id) return;
    if (expandedIds.has(id)) expandedIds.delete(id);
    else expandedIds.add(id);
    syncTableAndStats(id);
  });

  mainEl.querySelector<HTMLButtonElement>('[data-coa-create-btn="1"]')?.addEventListener('click', () => openCreateForm());
  mainEl.querySelector<HTMLButtonElement>('[data-coa-alter-btn="1"]')?.addEventListener('click', () => openAlterForm());
  mainEl.querySelector<HTMLButtonElement>('[data-coa-search-btn="1"]')?.addEventListener('click', () => toggleSearchDrawer());
  mainEl.querySelector<HTMLButtonElement>('[data-coa-expand-all="1"]')?.addEventListener('click', () => {
    for (const g of groups) expandedIds.add(g.id);
    syncTableAndStats(table.getActiveItem()?.group.id);
  });
  mainEl.querySelector<HTMLButtonElement>('[data-coa-collapse-all="1"]')?.addEventListener('click', () => {
    expandedIds.clear();
    syncTableAndStats(table.getActiveItem()?.group.id);
  });
  mainEl.querySelector<HTMLButtonElement>('[data-coa-close="1"]')?.addEventListener('click', () => handleEscape());

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onCreateMaster: () => openCreateForm(),
    onAlter: () => openAlterForm(),
    onFilter: () => toggleSearchDrawer(),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Chart of Accounts',
  });

  bindSearchDrawerEvents();
  table.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    mainEl.removeEventListener('keydown', onTreeKeyDown);
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    table,
    refresh,
    getGroups: () => [...groups],
    getOpeningSummary: () => ({ ...openingSummary }),
    destroy,
  };
}
