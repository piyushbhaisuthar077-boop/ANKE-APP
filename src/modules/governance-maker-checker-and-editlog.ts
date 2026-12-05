/**
 * ANKE CLOUD OS — MAKER-CHECKER APPROVAL WORKFLOW & TAMPER-PROOF EDIT LOG
 * Enforces Rules 1, 2, 3, 5, 11, 16, 17, 18, 19, 26, 32, 62, 65, 66, 67, 88, 91, 92, 97, and 100.
 *
 * Capabilities:
 * 1. Maker-Checker Approval Workflow (`openMakerCheckerApprovalQueue`, `resolveApprovalStatusForMutation`,
 *    `tagRecordForMakerChecker`, `filterFinalizedRecords`, `submitForMakerCheckerApproval`,
 *    `approvePendingItems`, `rejectPendingItem`):
 *    - When `enableMakerChecker` is `true` in `F11`, vouchers and masters created/edited by
 *      non-Owner roles (`SeniorOperator`, `JuniorTrainee`) are tagged `approvalStatus: "PENDING_APPROVAL"`
 *      and excluded from finalized financial/tax summaries until approved by the Owner.
 *    - Full-width 60-30-10 Matte Ivory Approval Queue wired to `attachUniversalAnkeKeyboard`
 *      (`↑`/`↓` row navigation, `Space` toggle selection, `Enter` inspect side-by-side diff,
 *      `Ctrl+A` batch approve, `Esc` step-back) with mandatory rejection note enforcement.
 * 2. Tamper-Proof Hash-Chained `Edit Log` & Diff Viewer (`appendTamperProofEditLog`,
 *    `loadEditLogEntries`, `verifyEditLogHashChain`, `computeSnapshotFieldDiffs`, `openEditLogViewer`):
 *    - Append-only SHA-256 hash-chained revision records stored in encrypted
 *      `Anke_Cloud_OS_Vault/CMP_XXXXX/edit_log.anke` with ZERO deletion or mutation methods.
 *    - Full-width virtual-scrolled Edit Log Explorer (`createVirtualScrollTable`), Rule 100
 *      Left-Overlay Filter Drawer, fuzzy search (`fuzzyFilterRecords`), and highlighted
 *      side-by-side Before vs After field comparisons.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeEditLogEntry,
  AnkeEditLogFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from '../core/anke-vault-engine';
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
import { isFeatureEnabled } from './company-features-f11';
import {
  ANKE_ROLE_LABELS,
  AnkeUserRole,
  getActiveCompanyRole,
  isValidAnkeUserRole,
} from './security-roles-and-lock';

// ============================================================================
// Constants & Types (Rules 11, 62, 67)
// ============================================================================

export const ANKE_EDIT_LOG_GENESIS_HASH = '0'.repeat(64);

export type AnkeApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export type AnkeTamperProofAction = 'CREATE' | 'ALTER' | 'DELETE' | 'APPROVE' | 'REJECT';

export type AnkeApprovalEntityKind = 'VOUCHER' | 'MASTER';

export interface AnkeTamperProofEditLogRecord extends AnkeEditLogEntry {
  versionNo: number;
  chainSeq: number;
  timestamp: string;
  userName: string;
  role: AnkeUserRole;
  entityType: string;
  entityId: string;
  action: AnkeTamperProofAction;
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown> | null;
  prevHash: string;
  entryHash: string;
  note?: string;
}

export interface AppendTamperProofEditLogInput {
  userName: string;
  role: AnkeUserRole;
  entityType: string;
  entityId: string;
  action: AnkeTamperProofAction;
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown> | null;
  summary?: string;
  note?: string;
  timestamp?: string;
}

export interface EditLogChainVerificationResult {
  valid: boolean;
  totalEntries: number;
  chainedEntries: number;
  tamperedIndices: number[];
  brokenEntryIds: string[];
  latestHash: string;
}

export interface AnkeFieldDiffRow {
  field: string;
  label: string;
  beforeDisplay: string;
  afterDisplay: string;
  status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
}

export interface AnkeApprovalQueueItem {
  id: string;
  kind: AnkeApprovalEntityKind;
  entityType: string;
  entityId: string;
  referenceNo: string;
  date: string;
  partyOrName: string;
  amount: number | null;
  approvalStatus: AnkeApprovalStatus;
  submittedBy: string;
  submittedRole: AnkeUserRole;
  submittedAt: string;
  fyKey?: string;
  masterBucket?: 'ledgers' | 'groups' | 'costCenters';
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown>;
  rejectionNote?: string;
}

export interface GovernanceVaultOptions {
  vault?: AnkeVaultEngine;
  fyKey?: string;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
}

export interface SubmitMakerCheckerInput {
  kind: AnkeApprovalEntityKind;
  entityType: string;
  entityId: string;
  action: 'CREATE' | 'ALTER';
  userName: string;
  role: AnkeUserRole;
  beforeSnapshot: Record<string, unknown> | null;
  record: Record<string, unknown>;
  masterBucket?: 'ledgers' | 'groups' | 'costCenters';
  enableMakerCheckerOverride?: boolean;
}

export interface SubmitMakerCheckerResult {
  approvalStatus: AnkeApprovalStatus;
  record: Record<string, unknown>;
  editLogEntry: AnkeTamperProofEditLogRecord;
}

export interface ApproveOrRejectOptions extends GovernanceVaultOptions {
  reviewerName?: string;
  reviewerRole?: AnkeUserRole;
}

export interface BatchApproveResult {
  approvedCount: number;
  approvedIds: string[];
  blockedReason?: string;
}

export interface RejectItemResult {
  rejected: boolean;
  itemId: string;
  rejectionNote?: string;
  blockedReason?: string;
}

export interface AnkeEditLogFilterCriteria {
  query?: string;
  action?: AnkeTamperProofAction | 'ALL';
  entityType?: string;
  role?: AnkeUserRole | 'ALL';
  fromDate?: string;
  toDate?: string;
}

export interface OpenMakerCheckerQueueOptions extends GovernanceVaultOptions {
  companyId?: string;
  companyName?: string;
  reviewerName?: string;
  reviewerRole?: AnkeUserRole;
  onQueueChanged?: (remainingCount: number) => void;
  onClose?: () => void;
}

export interface AnkeApprovalQueueHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  refresh: () => Promise<void>;
  getItems: () => readonly AnkeApprovalQueueItem[];
  destroy: () => void;
}

export interface OpenEditLogViewerOptions extends GovernanceVaultOptions {
  companyId?: string;
  companyName?: string;
  initialFilter?: AnkeEditLogFilterCriteria;
  onClose?: () => void;
}

export interface AnkeEditLogViewerHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeTamperProofEditLogRecord>;
  refresh: () => Promise<void>;
  getVerification: () => EditLogChainVerificationResult;
  destroy: () => void;
}

// ============================================================================
// Pure Canonical JSON, Deep Clone & SHA-256 Hash-Chain Engine (Rules 11, 62)
// ============================================================================

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Deterministic canonical JSON serializer with recursively sorted object keys
 * so SHA-256 chain hashes stay identical across serializations and reloads.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value as number) || typeof value === 'boolean'
      ? JSON.stringify(value)
      : 'null';
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const pairs = keys.map(
      (k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`
    );
    return `{${pairs.join(',')}}`;
  }
  return 'null';
}

function deepCloneSnapshot(
  snapshot: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  return JSON.parse(canonicalJsonStringify(snapshot)) as Record<string, unknown>;
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export interface HashChainPayloadInput {
  companyId: string;
  chainSeq: number;
  versionNo: number;
  timestamp: string;
  userName: string;
  role: string;
  entityType: string;
  entityId: string;
  action: string;
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown> | null;
  prevHash: string;
  note?: string;
}

export async function computeEditLogEntryHash(
  payload: HashChainPayloadInput
): Promise<string> {
  const canonicalMaterial = [
    'ANKE_EDIT_LOG_CHAIN_V1',
    payload.companyId,
    String(payload.chainSeq),
    String(payload.versionNo),
    payload.timestamp,
    payload.userName,
    payload.role,
    payload.entityType,
    payload.entityId,
    payload.action,
    canonicalJsonStringify(payload.beforeSnapshot),
    canonicalJsonStringify(payload.afterSnapshot),
    payload.prevHash,
    payload.note ?? '',
  ].join('::');

  return sha256Hex(canonicalMaterial);
}

function isTamperProofRecord(entry: AnkeEditLogEntry): entry is AnkeTamperProofEditLogRecord {
  return (
    typeof entry.entryHash === 'string' &&
    entry.entryHash.length === 64 &&
    typeof entry.prevHash === 'string' &&
    entry.prevHash.length === 64 &&
    typeof entry.versionNo === 'number' &&
    typeof entry.chainSeq === 'number'
  );
}

/**
 * Append-only writer for `Anke_Cloud_OS_Vault/CMP_XXXXX/edit_log.anke`.
 * Computes monotonic `versionNo` per entity, monotonic `chainSeq`, and SHA-256 `entryHash`
 * linked to `prevHash`. Intentionally provides ZERO delete, edit, or clear operations.
 */
export async function appendTamperProofEditLog(
  companyId: string,
  input: AppendTamperProofEditLogInput,
  options: GovernanceVaultOptions = {}
): Promise<AnkeTamperProofEditLogRecord> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const cleanUserName = String(input.userName || 'System').trim().slice(0, 80) || 'System';
  const safeRole: AnkeUserRole = isValidAnkeUserRole(input.role) ? input.role : 'Owner';
  const cleanEntityType = String(input.entityType || 'RECORD').trim().slice(0, 64) || 'RECORD';
  const cleanEntityId = String(input.entityId || 'UNKNOWN').trim().slice(0, 128) || 'UNKNOWN';
  const cleanNote = input.note ? String(input.note).trim().slice(0, 300) : undefined;
  const timestamp = input.timestamp || new Date().toISOString();

  const existingFile = (await vault.loadVaultPartition(safeId, 'edit_log', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeEditLogFile | null;

  const existingEntries: AnkeEditLogEntry[] = Array.isArray(existingFile?.entries)
    ? [...existingFile.entries]
    : [];

  // Determine previous hash and monotonic chain sequence from existing chained records
  let prevHash = ANKE_EDIT_LOG_GENESIS_HASH;
  let lastChainSeq = 0;
  let maxEntityVersion = 0;

  for (const entry of existingEntries) {
    if (isTamperProofRecord(entry)) {
      prevHash = entry.entryHash;
      if (entry.chainSeq > lastChainSeq) lastChainSeq = entry.chainSeq;
    }
    if (
      entry.entityType === cleanEntityType &&
      entry.entityId === cleanEntityId
    ) {
      const v = typeof entry.versionNo === 'number' ? entry.versionNo : 1;
      if (v > maxEntityVersion) maxEntityVersion = v;
    }
  }

  const chainSeq = lastChainSeq + 1;
  const versionNo = maxEntityVersion + 1;
  const beforeSnapshot = deepCloneSnapshot(input.beforeSnapshot);
  const afterSnapshot = deepCloneSnapshot(input.afterSnapshot);

  const beforeHash = beforeSnapshot ? await sha256Hex(canonicalJsonStringify(beforeSnapshot)) : undefined;
  const afterHash = afterSnapshot ? await sha256Hex(canonicalJsonStringify(afterSnapshot)) : undefined;

  const entryHash = await computeEditLogEntryHash({
    companyId: safeId,
    chainSeq,
    versionNo,
    timestamp,
    userName: cleanUserName,
    role: safeRole,
    entityType: cleanEntityType,
    entityId: cleanEntityId,
    action: input.action,
    beforeSnapshot,
    afterSnapshot,
    prevHash,
    note: cleanNote,
  });

  const summary =
    input.summary?.trim() ||
    `${input.action} ${cleanEntityType} ${cleanEntityId} (v${versionNo}) by ${cleanUserName} [${ANKE_ROLE_LABELS[safeRole]}]${cleanNote ? ` — ${cleanNote}` : ''}`;

  const record: AnkeTamperProofEditLogRecord = {
    id: `ELOG_${chainSeq}_${entryHash.slice(0, 10)}`,
    versionNo,
    chainSeq,
    timestamp,
    userId: cleanUserName,
    userName: cleanUserName,
    role: safeRole,
    entityType: cleanEntityType,
    entityId: cleanEntityId,
    action: input.action,
    summary,
    beforeHash,
    afterHash,
    beforeSnapshot,
    afterSnapshot,
    prevHash,
    entryHash,
    ...(cleanNote ? { note: cleanNote } : {}),
  };

  const nextEditLog: AnkeEditLogFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    entries: [...existingEntries, record],
    updatedAt: timestamp,
  };

  await vault.saveVaultPartition(safeId, 'edit_log', nextEditLog, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  return record;
}

/**
 * Loads all hash-chained Edit Log entries from `edit_log.anke` (newest or oldest first).
 */
export async function loadTamperProofEditLog(
  companyId: string,
  options: GovernanceVaultOptions = {}
): Promise<AnkeTamperProofEditLogRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const file = (await vault.loadVaultPartition(safeId, 'edit_log', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeEditLogFile | null;

  const rawEntries = Array.isArray(file?.entries) ? file.entries : [];
  return rawEntries.filter(isTamperProofRecord);
}

/**
 * Verifies cryptographic SHA-256 hash-chain continuity across every record in `edit_log.anke`.
 * Detects any altered field, timestamp modification, snapshot tampering, deletion, or reordering.
 */
export async function verifyEditLogHashChain(
  companyId: string,
  entries: readonly AnkeEditLogEntry[]
): Promise<EditLogChainVerificationResult> {
  const safeId = normalizeCompanyId(companyId);
  const chained = entries.filter(isTamperProofRecord);
  const tamperedIndices: number[] = [];
  const brokenEntryIds: string[] = [];

  let expectedPrevHash = ANKE_EDIT_LOG_GENESIS_HASH;
  let expectedSeq = 1;

  for (let i = 0; i < chained.length; i += 1) {
    const rec = chained[i];
    const recomputed = await computeEditLogEntryHash({
      companyId: safeId,
      chainSeq: rec.chainSeq,
      versionNo: rec.versionNo,
      timestamp: rec.timestamp,
      userName: rec.userName,
      role: rec.role,
      entityType: rec.entityType,
      entityId: rec.entityId,
      action: rec.action,
      beforeSnapshot: rec.beforeSnapshot,
      afterSnapshot: rec.afterSnapshot,
      prevHash: rec.prevHash,
      note: rec.note,
    });

    const chainBroken =
      rec.prevHash !== expectedPrevHash ||
      rec.chainSeq !== expectedSeq ||
      recomputed !== rec.entryHash;

    if (chainBroken) {
      tamperedIndices.push(i);
      brokenEntryIds.push(rec.id);
    }

    expectedPrevHash = rec.entryHash;
    expectedSeq = rec.chainSeq + 1;
  }

  return {
    valid: tamperedIndices.length === 0,
    totalEntries: entries.length,
    chainedEntries: chained.length,
    tamperedIndices,
    brokenEntryIds,
    latestHash: chained.length > 0 ? chained[chained.length - 1].entryHash : ANKE_EDIT_LOG_GENESIS_HASH,
  };
}

// ============================================================================
// Pure Side-by-Side Before vs After Field Diff Engine
// ============================================================================

function formatSnapshotFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
      : String(value);
  }
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    return value
      .map((item) =>
        typeof item === 'object' && item !== null ? canonicalJsonStringify(item) : String(item)
      )
      .join(' | ');
  }
  return canonicalJsonStringify(value);
}

function prettifyFieldLabel(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Computes deterministic field-by-field Before vs After diff rows for inspection in both
 * the Maker-Checker Approval Queue and the Tamper-Proof Edit Log Explorer.
 */
export function computeSnapshotFieldDiffs(
  beforeSnapshot: Record<string, unknown> | null | undefined,
  afterSnapshot: Record<string, unknown> | null | undefined
): AnkeFieldDiffRow[] {
  const before = beforeSnapshot && typeof beforeSnapshot === 'object' ? beforeSnapshot : {};
  const after = afterSnapshot && typeof afterSnapshot === 'object' ? afterSnapshot : {};

  const ignoredInternalKeys = new Set(['previousApprovedSnapshot']);
  const keys = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)])
  )
    .filter((k) => !ignoredInternalKeys.has(k))
    .sort();

  const rows: AnkeFieldDiffRow[] = [];

  for (const field of keys) {
    const hasBefore = Object.prototype.hasOwnProperty.call(before, field) && before[field] !== undefined;
    const hasAfter = Object.prototype.hasOwnProperty.call(after, field) && after[field] !== undefined;

    const beforeCanon = hasBefore ? canonicalJsonStringify(before[field]) : null;
    const afterCanon = hasAfter ? canonicalJsonStringify(after[field]) : null;

    let status: AnkeFieldDiffRow['status'] = 'UNCHANGED';
    if (!hasBefore && hasAfter) {
      status = 'ADDED';
    } else if (hasBefore && !hasAfter) {
      status = 'REMOVED';
    } else if (beforeCanon !== afterCanon) {
      status = 'CHANGED';
    }

    rows.push({
      field,
      label: prettifyFieldLabel(field),
      beforeDisplay: hasBefore ? formatSnapshotFieldValue(before[field]) : '—',
      afterDisplay: hasAfter ? formatSnapshotFieldValue(after[field]) : '—',
      status,
    });
  }

  // Place changed/added/removed fields at top for rapid audit review
  const rank: Record<AnkeFieldDiffRow['status'], number> = {
    CHANGED: 0,
    ADDED: 1,
    REMOVED: 2,
    UNCHANGED: 3,
  };
  return rows.sort((a, b) => rank[a.status] - rank[b.status] || a.field.localeCompare(b.field));
}

export function renderBeforeAfterDiffHtml(
  diffs: readonly AnkeFieldDiffRow[],
  options: {
    title?: string;
    subtitle?: string;
    prevHash?: string;
    entryHash?: string;
    note?: string;
  } = {}
): string {
  const title = options.title || 'Before vs After Field Comparison';
  const changedCount = diffs.filter((d) => d.status !== 'UNCHANGED').length;

  const rowsHtml =
    diffs.length === 0
      ? `<tr><td colspan="4" class="anke-sec-hint">No field snapshot data recorded for this revision.</td></tr>`
      : diffs
          .map((d) => {
            const rowCls =
              d.status === 'CHANGED'
                ? 'is-changed'
                : d.status === 'ADDED'
                  ? 'is-added'
                  : d.status === 'REMOVED'
                    ? 'is-removed'
                    : 'is-unchanged';
            const statusText =
              d.status === 'CHANGED'
                ? 'Modified'
                : d.status === 'ADDED'
                  ? 'Added'
                  : d.status === 'REMOVED'
                    ? 'Removed'
                    : 'Unchanged';
            return `
              <tr class="anke-gov-diff-row ${rowCls}" data-diff-field="${escapeAnkeHtml(d.field)}" data-diff-status="${d.status}">
                <td><strong>${escapeAnkeHtml(d.label)}</strong></td>
                <td class="is-before">${escapeAnkeHtml(d.beforeDisplay)}</td>
                <td class="is-after">${escapeAnkeHtml(d.afterDisplay)}</td>
                <td class="anke-gov-diff-status">${statusText}</td>
              </tr>
            `;
          })
          .join('');

  const hashStripHtml =
    options.entryHash || options.prevHash || options.note
      ? `
        <div class="anke-gov-hash-strip">
          ${options.note ? `<span><strong>Note:</strong> ${escapeAnkeHtml(options.note)}</span>` : ''}
          ${options.prevHash ? `<span><strong>Prev Hash:</strong> ${escapeAnkeHtml(options.prevHash.slice(0, 16))}…</span>` : ''}
          ${options.entryHash ? `<span><strong>Entry SHA-256:</strong> ${escapeAnkeHtml(options.entryHash.slice(0, 16))}…</span>` : ''}
        </div>
      `
      : '';

  return `
    <div class="anke-gov-diff-panel" data-anke-diff-panel="1">
      <div class="anke-gov-diff-head">
        <h3 class="anke-gov-diff-title">${escapeAnkeHtml(title)}</h3>
        <span class="anke-sec-section-note">${changedCount} field${changedCount === 1 ? '' : 's'} changed · ${diffs.length} total${options.subtitle ? ` · ${escapeAnkeHtml(options.subtitle)}` : ''}</span>
      </div>
      <div class="anke-gov-table-wrap">
        <table class="anke-gov-diff-table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Before Snapshot</th>
              <th scope="col">After Snapshot</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
      ${hashStripHtml}
    </div>
  `;
}

// ============================================================================
// 1. Maker-Checker Approval Engine (Rule 62)
// ============================================================================

/**
 * Determines whether a voucher or master mutation must enter `PENDING_APPROVAL`
 * based on `F11 -> enableMakerChecker` and the acting user's role.
 */
export function resolveApprovalStatusForMutation(
  companyId: string,
  activeRole: AnkeUserRole,
  options: { enableMakerCheckerOverride?: boolean } = {}
): AnkeApprovalStatus {
  const makerCheckerEnabled =
    typeof options.enableMakerCheckerOverride === 'boolean'
      ? options.enableMakerCheckerOverride
      : isFeatureEnabled(companyId, 'enableMakerChecker');

  if (makerCheckerEnabled && activeRole !== 'Owner') {
    return 'PENDING_APPROVAL';
  }
  return 'APPROVED';
}

/**
 * Tags a voucher or master record with Maker-Checker workflow metadata.
 */
export function tagRecordForMakerChecker<T extends Record<string, unknown>>(
  companyId: string,
  record: T,
  context: {
    userName: string;
    role: AnkeUserRole;
    beforeSnapshot?: Record<string, unknown> | null;
    timestamp?: string;
    enableMakerCheckerOverride?: boolean;
  }
): T & {
  approvalStatus: AnkeApprovalStatus;
  submittedBy: string;
  submittedRole: AnkeUserRole;
  submittedAt: string;
} {
  const status = resolveApprovalStatusForMutation(companyId, context.role, {
    enableMakerCheckerOverride: context.enableMakerCheckerOverride,
  });
  const nowIso = context.timestamp || new Date().toISOString();

  const next: Record<string, unknown> = {
    ...record,
    approvalStatus: status,
    submittedBy: String(context.userName || context.role).trim() || context.role,
    submittedRole: context.role,
    submittedAt: nowIso,
  };

  if (status === 'PENDING_APPROVAL' && context.beforeSnapshot) {
    next.previousApprovedSnapshot = deepCloneSnapshot(context.beforeSnapshot);
  } else if (status === 'APPROVED') {
    delete next.previousApprovedSnapshot;
    delete next.rejectionNote;
    next.approvedBy = String(context.userName || 'Owner').trim();
    next.approvedAt = nowIso;
  }

  return next as T & {
    approvalStatus: AnkeApprovalStatus;
    submittedBy: string;
    submittedRole: AnkeUserRole;
    submittedAt: string;
  };
}

/**
 * Returns `true` only if the voucher or master is finalized for official financial
 * and statutory tax summaries (excludes `PENDING_APPROVAL` and `REJECTED` records).
 */
export function isRecordFinalizedForReports(record: Record<string, unknown> | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false;
  const status = record.approvalStatus;
  return status !== 'PENDING_APPROVAL' && status !== 'REJECTED';
}

/**
 * Filters a list of vouchers or masters to include only approved/finalized entries
 * for Balance Sheet, Profit & Loss, Trial Balance, and GST return summaries (Rule 62).
 */
export function filterFinalizedRecords<T extends Record<string, unknown>>(records: readonly T[]): T[] {
  return records.filter((rec) => isRecordFinalizedForReports(rec));
}

function extractAmountFromRecord(rec: Record<string, unknown>): number | null {
  if (typeof rec.totalAmount === 'number' && Number.isFinite(rec.totalAmount)) return rec.totalAmount;
  if (typeof rec.amount === 'number' && Number.isFinite(rec.amount)) return rec.amount;
  if (typeof rec.openingBalance === 'number' && Number.isFinite(rec.openingBalance)) return rec.openingBalance;
  if (Array.isArray(rec.entries)) {
    let debitSum = 0;
    for (const line of rec.entries) {
      if (line && typeof line === 'object') {
        const l = line as Record<string, unknown>;
        if (l.side === 'Dr' && typeof l.amount === 'number' && Number.isFinite(l.amount)) {
          debitSum += l.amount;
        }
      }
    }
    if (debitSum > 0) return Math.round((debitSum + Number.EPSILON) * 100) / 100;
  }
  return null;
}

function formatInrAmount(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return '—';
  return `₹ ${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Persists a voucher or master mutation under Maker-Checker governance and appends
 * a tamper-proof hash-chained entry to `edit_log.anke`.
 */
export async function submitForMakerCheckerApproval(
  companyId: string,
  input: SubmitMakerCheckerInput,
  options: GovernanceVaultOptions = {}
): Promise<SubmitMakerCheckerResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const fyKey = normalizeFyKey(options.fyKey);
  const nowIso = new Date().toISOString();

  const tagged = tagRecordForMakerChecker(safeId, input.record, {
    userName: input.userName,
    role: input.role,
    beforeSnapshot: input.beforeSnapshot,
    timestamp: nowIso,
    enableMakerCheckerOverride: input.enableMakerCheckerOverride,
  });

  if (input.kind === 'VOUCHER') {
    const existingVouchersFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeVouchersFile | null;

    const list: Record<string, unknown>[] = Array.isArray(existingVouchersFile?.vouchers)
      ? [...existingVouchersFile.vouchers]
      : [];
    const idx = list.findIndex((v) => String(v.id ?? '') === input.entityId);
    if (idx >= 0) {
      list[idx] = tagged;
    } else {
      list.push(tagged);
    }

    const nextVouchersFile: AnkeVouchersFile = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      fyKey,
      vouchers: list,
      billReferences: Array.isArray(existingVouchersFile?.billReferences)
        ? existingVouchersFile.billReferences
        : [],
      updatedAt: nowIso,
    };

    await vault.saveVaultPartition(safeId, 'vouchers', nextVouchersFile, {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
  } else {
    const bucket = input.masterBucket ?? 'ledgers';
    const existingMastersFile = (await vault.loadVaultPartition(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeMastersFile | null;

    const baseMasters: AnkeMastersFile = existingMastersFile ?? {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      groups: [],
      ledgers: [],
      costCenters: [],
      taxSlabs: [],
      priceLists: [],
      updatedAt: nowIso,
    };

    const bucketList: Record<string, unknown>[] = Array.isArray(baseMasters[bucket])
      ? [...(baseMasters[bucket] as Record<string, unknown>[])]
      : [];
    const idx = bucketList.findIndex((m) => String(m.id ?? '') === input.entityId);
    if (idx >= 0) {
      bucketList[idx] = tagged;
    } else {
      bucketList.push(tagged);
    }

    const nextMastersFile: AnkeMastersFile = {
      ...baseMasters,
      [bucket]: bucketList,
      updatedAt: nowIso,
    };

    await vault.saveVaultPartition(safeId, 'masters', nextMastersFile, {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    });
  }

  const editLogEntry = await appendTamperProofEditLog(
    safeId,
    {
      userName: input.userName,
      role: input.role,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      beforeSnapshot: input.beforeSnapshot,
      afterSnapshot: tagged,
      timestamp: nowIso,
      note:
        tagged.approvalStatus === 'PENDING_APPROVAL'
          ? 'Queued for Maker-Checker Owner approval'
          : undefined,
    },
    options
  );

  return {
    approvalStatus: tagged.approvalStatus,
    record: tagged,
    editLogEntry,
  };
}

/**
 * Loads all `PENDING_APPROVAL` vouchers and masters across the active FY partition and `masters.anke`.
 */
export async function loadPendingApprovalQueue(
  companyId: string,
  options: GovernanceVaultOptions = {}
): Promise<AnkeApprovalQueueItem[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const fyKey = normalizeFyKey(options.fyKey);

  const items: AnkeApprovalQueueItem[] = [];

  // 1. Scan active FY vouchers
  const vouchersFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  const vouchers = Array.isArray(vouchersFile?.vouchers) ? vouchersFile.vouchers : [];
  for (const v of vouchers) {
    if (v && typeof v === 'object' && v.approvalStatus === 'PENDING_APPROVAL') {
      const entityId = String(v.id ?? v.voucherNo ?? '');
      const roleRaw = v.submittedRole;
      items.push({
        id: `VOUCHER::${fyKey}::${entityId}`,
        kind: 'VOUCHER',
        entityType: String(v.type ?? 'Voucher'),
        entityId,
        referenceNo: String(v.voucherNo ?? entityId),
        date: String(v.date ?? ''),
        partyOrName: String(v.partyName ?? v.ledgerName ?? v.narration ?? 'Voucher Entry'),
        amount: extractAmountFromRecord(v),
        approvalStatus: 'PENDING_APPROVAL',
        submittedBy: String(v.submittedBy ?? 'Staff'),
        submittedRole: isValidAnkeUserRole(roleRaw) ? roleRaw : 'SeniorOperator',
        submittedAt: String(v.submittedAt ?? v.updatedAt ?? ''),
        fyKey,
        beforeSnapshot:
          v.previousApprovedSnapshot && typeof v.previousApprovedSnapshot === 'object'
            ? (v.previousApprovedSnapshot as Record<string, unknown>)
            : null,
        afterSnapshot: v,
      });
    }
  }

  // 2. Scan masters (`ledgers`, `groups`, `costCenters`)
  const mastersFile = (await vault.loadVaultPartition(safeId, 'masters', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeMastersFile | null;

  const buckets: Array<{ key: 'ledgers' | 'groups' | 'costCenters'; label: string }> = [
    { key: 'ledgers', label: 'Ledger' },
    { key: 'groups', label: 'Group' },
    { key: 'costCenters', label: 'Cost Center' },
  ];

  for (const b of buckets) {
    const list = Array.isArray(mastersFile?.[b.key])
      ? (mastersFile[b.key] as Record<string, unknown>[])
      : [];
    for (const m of list) {
      if (m && typeof m === 'object' && m.approvalStatus === 'PENDING_APPROVAL') {
        const entityId = String(m.id ?? m.name ?? '');
        const roleRaw = m.submittedRole;
        items.push({
          id: `MASTER::${b.key}::${entityId}`,
          kind: 'MASTER',
          entityType: b.label,
          entityId,
          referenceNo: String(m.code ?? entityId),
          date: String(m.submittedAt ?? '').slice(0, 10),
          partyOrName: String(m.name ?? entityId),
          amount: extractAmountFromRecord(m),
          approvalStatus: 'PENDING_APPROVAL',
          submittedBy: String(m.submittedBy ?? 'Staff'),
          submittedRole: isValidAnkeUserRole(roleRaw) ? roleRaw : 'SeniorOperator',
          submittedAt: String(m.submittedAt ?? ''),
          masterBucket: b.key,
          beforeSnapshot:
            m.previousApprovedSnapshot && typeof m.previousApprovedSnapshot === 'object'
              ? (m.previousApprovedSnapshot as Record<string, unknown>)
              : null,
          afterSnapshot: m,
        });
      }
    }
  }

  return items.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
}

/**
 * Approves one or more `PENDING_APPROVAL` items in batch (Owner-only), updating the
 * encrypted `.anke` partitions and appending tamper-proof `'APPROVE'` Edit Log entries.
 */
export async function approvePendingItems(
  companyId: string,
  queueItemIds: readonly string[],
  options: ApproveOrRejectOptions = {}
): Promise<BatchApproveResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const reviewerRole = options.reviewerRole ?? getActiveCompanyRole(safeId);
  const reviewerName = String(options.reviewerName || 'Owner').trim() || 'Owner';

  if (reviewerRole !== 'Owner') {
    const msg = 'Only the Owner role can approve Maker-Checker entries.';
    showToast(msg, 'warning', 2000);
    return { approvedCount: 0, approvedIds: [], blockedReason: msg };
  }

  const targetIds = new Set(queueItemIds);
  if (targetIds.size === 0) {
    return { approvedCount: 0, approvedIds: [] };
  }

  const fyKey = normalizeFyKey(options.fyKey);
  const pending = await loadPendingApprovalQueue(safeId, options);
  const matched = pending.filter((item) => targetIds.has(item.id) || targetIds.has(item.entityId));
  if (matched.length === 0) {
    return { approvedCount: 0, approvedIds: [] };
  }

  const nowIso = new Date().toISOString();
  const approvedIds: string[] = [];

  // Group mutations cleanly by partition
  const voucherItems = matched.filter((m) => m.kind === 'VOUCHER');
  const masterItems = matched.filter((m) => m.kind === 'MASTER');

  if (voucherItems.length > 0) {
    const vFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeVouchersFile | null;

    if (vFile && Array.isArray(vFile.vouchers)) {
      const updatedVouchers = [...vFile.vouchers];
      for (const item of voucherItems) {
        const idx = updatedVouchers.findIndex((v) => String(v.id ?? v.voucherNo ?? '') === item.entityId);
        if (idx < 0) continue;
        const beforeSnap = deepCloneSnapshot(updatedVouchers[idx]);
        const nextRec: Record<string, unknown> = {
          ...updatedVouchers[idx],
          approvalStatus: 'APPROVED',
          approvedBy: reviewerName,
          approvedAt: nowIso,
        };
        delete nextRec.previousApprovedSnapshot;
        delete nextRec.rejectionNote;
        updatedVouchers[idx] = nextRec;
        approvedIds.push(item.id);

        await appendTamperProofEditLog(
          safeId,
          {
            userName: reviewerName,
            role: 'Owner',
            entityType: item.entityType,
            entityId: item.entityId,
            action: 'APPROVE',
            beforeSnapshot: beforeSnap,
            afterSnapshot: nextRec,
            timestamp: nowIso,
            note: `Approved ${item.entityType} ${item.referenceNo}`,
          },
          options
        );
      }

      await vault.saveVaultPartition(
        safeId,
        'vouchers',
        { ...vFile, vouchers: updatedVouchers, updatedAt: nowIso },
        {
          fy: fyKey,
          passphraseOrCompanyKey: options.passphraseOrCompanyKey,
          skipCloudSync: options.skipCloudSync,
        }
      );
    }
  }

  if (masterItems.length > 0) {
    const mFile = (await vault.loadVaultPartition(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeMastersFile | null;

    if (mFile) {
      const nextMasters: AnkeMastersFile = { ...mFile, updatedAt: nowIso };
      for (const item of masterItems) {
        const bucket = item.masterBucket ?? 'ledgers';
        const list = Array.isArray(nextMasters[bucket])
          ? [...(nextMasters[bucket] as Record<string, unknown>[])]
          : [];
        const idx = list.findIndex((m) => String(m.id ?? m.name ?? '') === item.entityId);
        if (idx < 0) continue;

        const beforeSnap = deepCloneSnapshot(list[idx]);
        const nextRec: Record<string, unknown> = {
          ...list[idx],
          approvalStatus: 'APPROVED',
          approvedBy: reviewerName,
          approvedAt: nowIso,
        };
        delete nextRec.previousApprovedSnapshot;
        delete nextRec.rejectionNote;
        list[idx] = nextRec;
        nextMasters[bucket] = list;
        approvedIds.push(item.id);

        await appendTamperProofEditLog(
          safeId,
          {
            userName: reviewerName,
            role: 'Owner',
            entityType: item.entityType,
            entityId: item.entityId,
            action: 'APPROVE',
            beforeSnapshot: beforeSnap,
            afterSnapshot: nextRec,
            timestamp: nowIso,
            note: `Approved ${item.entityType} ${item.partyOrName}`,
          },
          options
        );
      }

      await vault.saveVaultPartition(safeId, 'masters', nextMasters, {
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      });
    }
  }

  return {
    approvedCount: approvedIds.length,
    approvedIds,
  };
}

/**
 * Rejects a single `PENDING_APPROVAL` item (Owner-only) with a MANDATORY rejection note,
 * persisting `approvalStatus: "REJECTED"` and appending a tamper-proof `'REJECT'` Edit Log entry.
 */
export async function rejectPendingItem(
  companyId: string,
  queueItemId: string,
  rejectionNote: string,
  options: ApproveOrRejectOptions = {}
): Promise<RejectItemResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const reviewerRole = options.reviewerRole ?? getActiveCompanyRole(safeId);
  const reviewerName = String(options.reviewerName || 'Owner').trim() || 'Owner';

  if (reviewerRole !== 'Owner') {
    const msg = 'Only the Owner role can reject Maker-Checker entries.';
    showToast(msg, 'warning', 2000);
    return { rejected: false, itemId: queueItemId, blockedReason: msg };
  }

  const cleanNote = String(rejectionNote ?? '').trim();
  if (!cleanNote) {
    const msg = 'A rejection note is mandatory before rejecting a pending entry.';
    showToast(msg, 'warning', 2000);
    return { rejected: false, itemId: queueItemId, blockedReason: msg };
  }

  const fyKey = normalizeFyKey(options.fyKey);
  const pending = await loadPendingApprovalQueue(safeId, options);
  const item = pending.find((p) => p.id === queueItemId || p.entityId === queueItemId);

  if (!item) {
    return {
      rejected: false,
      itemId: queueItemId,
      blockedReason: 'Pending entry not found in Approval Queue.',
    };
  }

  const nowIso = new Date().toISOString();

  if (item.kind === 'VOUCHER') {
    const vFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeVouchersFile | null;

    if (!vFile || !Array.isArray(vFile.vouchers)) {
      return { rejected: false, itemId: queueItemId, blockedReason: 'Voucher partition unavailable.' };
    }

    const updatedVouchers = [...vFile.vouchers];
    const idx = updatedVouchers.findIndex((v) => String(v.id ?? v.voucherNo ?? '') === item.entityId);
    if (idx < 0) {
      return { rejected: false, itemId: queueItemId, blockedReason: 'Voucher not found.' };
    }

    const beforeSnap = deepCloneSnapshot(updatedVouchers[idx]);
    const nextRec: Record<string, unknown> = {
      ...updatedVouchers[idx],
      approvalStatus: 'REJECTED',
      rejectionNote: cleanNote,
      rejectedBy: reviewerName,
      rejectedAt: nowIso,
    };
    updatedVouchers[idx] = nextRec;

    await vault.saveVaultPartition(
      safeId,
      'vouchers',
      { ...vFile, vouchers: updatedVouchers, updatedAt: nowIso },
      {
        fy: fyKey,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    await appendTamperProofEditLog(
      safeId,
      {
        userName: reviewerName,
        role: 'Owner',
        entityType: item.entityType,
        entityId: item.entityId,
        action: 'REJECT',
        beforeSnapshot: beforeSnap,
        afterSnapshot: nextRec,
        timestamp: nowIso,
        note: cleanNote,
      },
      options
    );
  } else {
    const bucket = item.masterBucket ?? 'ledgers';
    const mFile = (await vault.loadVaultPartition(safeId, 'masters', {
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    })) as AnkeMastersFile | null;

    if (!mFile || !Array.isArray(mFile[bucket])) {
      return { rejected: false, itemId: queueItemId, blockedReason: 'Masters partition unavailable.' };
    }

    const list = [...(mFile[bucket] as Record<string, unknown>[])];
    const idx = list.findIndex((m) => String(m.id ?? m.name ?? '') === item.entityId);
    if (idx < 0) {
      return { rejected: false, itemId: queueItemId, blockedReason: 'Master record not found.' };
    }

    const beforeSnap = deepCloneSnapshot(list[idx]);
    const nextRec: Record<string, unknown> = {
      ...list[idx],
      approvalStatus: 'REJECTED',
      rejectionNote: cleanNote,
      rejectedBy: reviewerName,
      rejectedAt: nowIso,
    };
    list[idx] = nextRec;

    await vault.saveVaultPartition(
      safeId,
      'masters',
      { ...mFile, [bucket]: list, updatedAt: nowIso },
      {
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
      }
    );

    await appendTamperProofEditLog(
      safeId,
      {
        userName: reviewerName,
        role: 'Owner',
        entityType: item.entityType,
        entityId: item.entityId,
        action: 'REJECT',
        beforeSnapshot: beforeSnap,
        afterSnapshot: nextRec,
        timestamp: nowIso,
        note: cleanNote,
      },
      options
    );
  }

  return {
    rejected: true,
    itemId: item.id,
    rejectionNote: cleanNote,
  };
}

// ============================================================================
// Maker-Checker Approval Queue Screen (`openMakerCheckerApprovalQueue`)
// ============================================================================

export function renderMakerCheckerQueueHtml(params: {
  companyId: string;
  companyName: string;
  items: readonly AnkeApprovalQueueItem[];
  selectedIds: ReadonlySet<string>;
  activeIndex: number;
  inspectedItem: AnkeApprovalQueueItem | null;
  rejectingItemId: string | null;
}): string {
  const { companyId, companyName, items, selectedIds, activeIndex, inspectedItem, rejectingItemId } = params;
  const safeCompanyId = normalizeCompanyId(companyId || 'CMP_10001');

  const bodyHtml =
    items.length === 0
      ? `
        <div class="anke-empty-state" data-anke-mc-empty="1">
          <h2 class="anke-empty-state-title">Approval Queue is Clear</h2>
          <p class="anke-empty-state-message">
            No vouchers or masters are currently waiting for Owner approval. Entries created or edited by Senior Operator or Junior Trainee roles appear here automatically when Maker-Checker is enabled in F11.
          </p>
        </div>
      `
      : `
        <div class="anke-gov-table-card">
          <div class="anke-gov-table-wrap">
            <table class="anke-gov-table" role="grid" aria-label="Pending Maker-Checker Approvals">
              <thead>
                <tr>
                  <th scope="col" class="is-check">Sel</th>
                  <th scope="col">Date</th>
                  <th scope="col">Type</th>
                  <th scope="col">Ref / ID</th>
                  <th scope="col">Party / Particular</th>
                  <th scope="col" class="is-num">Amount</th>
                  <th scope="col">Submitted By</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${items
                  .map((item, idx) => {
                    const isActive = idx === activeIndex;
                    const isSelected = selectedIds.has(item.id);
                    return `
                      <tr
                        class="${isActive ? 'is-active' : ''}${isSelected ? ' is-selected' : ''}"
                        data-mc-row-index="${idx}"
                        data-mc-item-id="${escapeAnkeHtml(item.id)}"
                        tabindex="${isActive ? '0' : '-1'}"
                      >
                        <td class="is-check">
                          <input
                            type="checkbox"
                            class="anke-gov-checkbox"
                            data-mc-check="${escapeAnkeHtml(item.id)}"
                            ${isSelected ? 'checked' : ''}
                            aria-label="Select ${escapeAnkeHtml(item.referenceNo)}"
                          />
                        </td>
                        <td class="anke-gov-mono">${escapeAnkeHtml(item.date || '—')}</td>
                        <td><strong>${escapeAnkeHtml(item.entityType)}</strong></td>
                        <td class="anke-gov-mono">${escapeAnkeHtml(item.referenceNo)}</td>
                        <td>${escapeAnkeHtml(item.partyOrName)}</td>
                        <td class="is-num">${escapeAnkeHtml(formatInrAmount(item.amount))}</td>
                        <td>${escapeAnkeHtml(item.submittedBy)} · ${escapeAnkeHtml(ANKE_ROLE_LABELS[item.submittedRole])}</td>
                        <td>
                          <button type="button" class="anke-sec-preset-btn" data-mc-inspect="${escapeAnkeHtml(item.id)}">Inspect Diff</button>
                          <button type="button" class="anke-sec-preset-btn" data-mc-reject-open="${escapeAnkeHtml(item.id)}">Reject</button>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
          ${
            rejectingItemId
              ? `
                <div class="anke-gov-reject-box" data-mc-reject-panel="1">
                  <label class="anke-sec-label" for="anke-mc-reject-note">Mandatory Rejection Note</label>
                  <div class="anke-gov-reject-row">
                    <input
                      id="anke-mc-reject-note"
                      type="text"
                      class="anke-sec-input"
                      data-mc-reject-input="1"
                      placeholder="State exact reason for rejection (e.g. Wrong GST slab or missing bill ref)"
                      autocomplete="off"
                    />
                    <button type="button" class="anke-btn anke-btn-primary" data-mc-reject-confirm="1">Confirm Reject</button>
                    <button type="button" class="anke-btn anke-btn-secondary" data-mc-reject-cancel="1">Cancel</button>
                  </div>
                </div>
              `
              : ''
          }
        </div>
      `;

  const diffHtml = inspectedItem
    ? renderBeforeAfterDiffHtml(
        computeSnapshotFieldDiffs(inspectedItem.beforeSnapshot, inspectedItem.afterSnapshot),
        {
          title: `Inspecting ${inspectedItem.entityType} — ${inspectedItem.referenceNo}`,
          subtitle: `Submitted by ${inspectedItem.submittedBy} (${ANKE_ROLE_LABELS[inspectedItem.submittedRole]})`,
        }
      )
    : '';

  return `
    <div class="anke-gov-screen" data-anke-mc-queue="1" data-company-id="${escapeAnkeHtml(safeCompanyId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Maker-Checker Approval Queue</h1>
          <p class="anke-gov-subtitle">
            Review pending staff vouchers and masters before they enter finalized Trial Balance, P&amp;L, Balance Sheet, and GST returns.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span>Pending: ${items.length}</span>
          <span aria-hidden="true">·</span>
          <span>Selected: ${selectedIds.size}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-mc-select-all="1">Toggle Select All</button>
          <button type="button" class="anke-sec-preset-btn" data-mc-inspect-active="1">Inspect Active (Enter)</button>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-mc-batch-approve="1">
            Approve Selected (Ctrl+A)
          </button>
          <button type="button" class="anke-btn anke-btn-secondary" data-mc-close="1">Close (Esc)</button>
        </div>
      </div>

      ${bodyHtml}
      ${diffHtml}
    </div>
  `;
}

export async function openMakerCheckerApprovalQueue(
  container: HTMLElement,
  options: OpenMakerCheckerQueueOptions = {}
): Promise<AnkeApprovalQueueHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let items = await loadPendingApprovalQueue(companyId, options);
  const selectedIds = new Set<string>();
  let activeIndex = items.length > 0 ? 0 : -1;
  let inspectedItem: AnkeApprovalQueueItem | null = null;
  let rejectingItemId: string | null = null;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Maker-Checker',
    screenTitle: 'Pending Approval Queue',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'mc-top-approve', shortcut: 'Ctrl+A', label: 'Batch Approve', variant: 'topbar', onClick: () => void handleBatchApprove() },
      { id: 'mc-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: '',
    footerLeftHtml: '<span>↑/↓ Navigate · Space Select · Enter Inspect Diff · Ctrl+A Batch Approve · Esc Back</span>',
    footerActions: [
      { id: 'mc-foot-approve', shortcut: 'Ctrl+A', label: 'Batch Approve', variant: 'primary', onClick: () => void handleBatchApprove() },
      { id: 'mc-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;

  const rerender = () => {
    if (destroyed) return;
    if (items.length === 0) {
      activeIndex = -1;
      inspectedItem = null;
      rejectingItemId = null;
    } else if (activeIndex < 0 || activeIndex >= items.length) {
      activeIndex = 0;
    }

    mainEl.innerHTML = renderMakerCheckerQueueHtml({
      companyId,
      companyName,
      items,
      selectedIds,
      activeIndex,
      inspectedItem,
      rejectingItemId,
    });

    bindDomEvents();

    if (rejectingItemId) {
      mainEl.querySelector<HTMLInputElement>('[data-mc-reject-input="1"]')?.focus();
    } else if (activeIndex >= 0) {
      mainEl.querySelector<HTMLElement>(`[data-mc-row-index="${activeIndex}"]`)?.focus();
    }
  };

  const refresh = async () => {
    items = await loadPendingApprovalQueue(companyId, options);
    const validIds = new Set(items.map((i) => i.id));
    for (const id of Array.from(selectedIds)) {
      if (!validIds.has(id)) selectedIds.delete(id);
    }
    if (inspectedItem && !validIds.has(inspectedItem.id)) {
      inspectedItem = null;
    }
    rerender();
    options.onQueueChanged?.(items.length);
  };

  const handleBatchApprove = async () => {
    if (destroyed || items.length === 0) return;
    const targetIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : activeIndex >= 0 && items[activeIndex]
          ? [items[activeIndex].id]
          : [];

    if (targetIds.length === 0) return;

    const result = await approvePendingItems(companyId, targetIds, {
      ...options,
      reviewerName: options.reviewerName,
      reviewerRole: options.reviewerRole,
    });

    if (result.approvedCount > 0) {
      showToast(
        `Approved ${result.approvedCount} pending entr${result.approvedCount === 1 ? 'y' : 'ies'} and logged to Edit Log.`,
        'success',
        2000
      );
      await refresh();
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectingItemId) return;
    const noteInput = mainEl.querySelector<HTMLInputElement>('[data-mc-reject-input="1"]');
    const note = noteInput?.value ?? '';
    const res = await rejectPendingItem(companyId, rejectingItemId, note, {
      ...options,
      reviewerName: options.reviewerName,
      reviewerRole: options.reviewerRole,
    });

    if (res.rejected) {
      rejectingItemId = null;
      showToast('Entry rejected with audit note recorded in Edit Log.', 'info', 2000);
      await refresh();
    } else {
      noteInput?.focus();
    }
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (rejectingItemId) {
      rejectingItemId = null;
      rerender();
      return;
    }
    if (inspectedItem) {
      inspectedItem = null;
      rerender();
      return;
    }
    destroy();
    options.onClose?.();
  };

  const bindDomEvents = () => {
    mainEl.querySelectorAll<HTMLElement>('[data-mc-row-index]').forEach((row) => {
      row.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, input')) return;
        const idx = Number(row.getAttribute('data-mc-row-index'));
        if (Number.isInteger(idx) && idx >= 0 && idx < items.length) {
          activeIndex = idx;
          rerender();
        }
      });
    });

    mainEl.querySelectorAll<HTMLInputElement>('[data-mc-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-mc-check');
        if (!id) return;
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        rerender();
      });
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-mc-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-mc-inspect');
        const found = items.find((i) => i.id === id) ?? null;
        inspectedItem = found;
        rerender();
      });
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-mc-reject-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        rejectingItemId = btn.getAttribute('data-mc-reject-open');
        rerender();
      });
    });

    mainEl.querySelector<HTMLButtonElement>('[data-mc-reject-confirm="1"]')?.addEventListener('click', () => {
      void handleConfirmReject();
    });
    mainEl.querySelector<HTMLButtonElement>('[data-mc-reject-cancel="1"]')?.addEventListener('click', () => {
      rejectingItemId = null;
      rerender();
    });
    mainEl.querySelector<HTMLInputElement>('[data-mc-reject-input="1"]')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void handleConfirmReject();
      }
    });

    mainEl.querySelector<HTMLButtonElement>('[data-mc-select-all="1"]')?.addEventListener('click', () => {
      if (selectedIds.size === items.length) selectedIds.clear();
      else items.forEach((i) => selectedIds.add(i.id));
      rerender();
    });

    mainEl.querySelector<HTMLButtonElement>('[data-mc-inspect-active="1"]')?.addEventListener('click', () => {
      if (activeIndex >= 0 && items[activeIndex]) {
        inspectedItem = items[activeIndex];
        rerender();
      }
    });

    mainEl.querySelector<HTMLButtonElement>('[data-mc-batch-approve="1"]')?.addEventListener('click', () => {
      void handleBatchApprove();
    });

    mainEl.querySelector<HTMLButtonElement>('[data-mc-close="1"]')?.addEventListener('click', () => {
      handleEscape();
    });
  };

  const onQueueKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      activeIndex = Math.min(items.length - 1, activeIndex + 1);
      rerender();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      activeIndex = Math.max(0, activeIndex - 1);
      rerender();
    } else if (e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const active = items[activeIndex];
      if (active) {
        if (selectedIds.has(active.id)) selectedIds.delete(active.id);
        else selectedIds.add(active.id);
        rerender();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const active = items[activeIndex];
      if (active) {
        inspectedItem = active;
        rerender();
      }
    }
  };

  mainEl.addEventListener('keydown', onQueueKeyDown);

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onSave: () => {
      void handleBatchApprove();
    },
    onEscape: () => {
      handleEscape();
    },
    companyId,
    screenName: 'Maker-Checker Approval Queue',
  });

  rerender();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    mainEl.removeEventListener('keydown', onQueueKeyDown);
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    refresh,
    getItems: () => [...items],
    destroy,
  };
}

// ============================================================================
// 2. Tamper-Proof Edit Log Filter & Full-Width Explorer (`openEditLogViewer`)
// ============================================================================

export function filterEditLogEntries(
  entries: readonly AnkeTamperProofEditLogRecord[],
  criteria: AnkeEditLogFilterCriteria = {}
): AnkeTamperProofEditLogRecord[] {
  let result = [...entries];

  if (criteria.action && criteria.action !== 'ALL') {
    result = result.filter((e) => e.action === criteria.action);
  }
  if (criteria.role && criteria.role !== 'ALL') {
    result = result.filter((e) => e.role === criteria.role);
  }
  if (criteria.entityType && criteria.entityType.trim() && criteria.entityType !== 'ALL') {
    const targetType = criteria.entityType.trim().toLowerCase();
    result = result.filter((e) => e.entityType.toLowerCase() === targetType);
  }
  if (criteria.fromDate && criteria.fromDate.trim()) {
    const fromIso = criteria.fromDate.trim();
    result = result.filter((e) => e.timestamp.slice(0, 10) >= fromIso);
  }
  if (criteria.toDate && criteria.toDate.trim()) {
    const toIso = criteria.toDate.trim();
    result = result.filter((e) => e.timestamp.slice(0, 10) <= toIso);
  }
  if (criteria.query && criteria.query.trim()) {
    result = fuzzyFilterRecords(result, criteria.query.trim(), [
      'entityId',
      'entityType',
      'userName',
      'role',
      'action',
      'summary',
      'note',
    ]);
  }

  return result;
}

export function renderEditLogFilterDrawerHtml(
  filter: AnkeEditLogFilterCriteria,
  entityTypes: readonly string[]
): string {
  const actions: Array<{ value: AnkeTamperProofAction | 'ALL'; label: string }> = [
    { value: 'ALL', label: 'All Actions' },
    { value: 'CREATE', label: 'CREATE' },
    { value: 'ALTER', label: 'ALTER' },
    { value: 'DELETE', label: 'DELETE' },
    { value: 'APPROVE', label: 'APPROVE' },
    { value: 'REJECT', label: 'REJECT' },
  ];

  const roles: Array<{ value: AnkeUserRole | 'ALL'; label: string }> = [
    { value: 'ALL', label: 'All Roles' },
    { value: 'Owner', label: 'Owner' },
    { value: 'SeniorOperator', label: 'Senior Operator' },
    { value: 'JuniorTrainee', label: 'Junior Trainee' },
  ];

  return `
    <div class="anke-gov-filter-form" data-elog-filter-form="1">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-q">Fuzzy Search</label>
        <input
          id="anke-elog-q"
          type="text"
          class="anke-sec-input"
          data-elog-filter-query="1"
          value="${escapeAnkeHtml(filter.query ?? '')}"
          placeholder="Voucher ID, user, note..."
          autocomplete="off"
        />
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-action">Action</label>
        <select id="anke-elog-action" class="anke-sec-select" data-elog-filter-action="1">
          ${actions
            .map(
              (a) =>
                `<option value="${a.value}" ${(filter.action ?? 'ALL') === a.value ? 'selected' : ''}>${escapeAnkeHtml(a.label)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-entity">Entity Type</label>
        <select id="anke-elog-entity" class="anke-sec-select" data-elog-filter-entity="1">
          <option value="ALL">All Entity Types</option>
          ${entityTypes
            .map(
              (t) =>
                `<option value="${escapeAnkeHtml(t)}" ${(filter.entityType ?? 'ALL') === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-role">User Role</label>
        <select id="anke-elog-role" class="anke-sec-select" data-elog-filter-role="1">
          ${roles
            .map(
              (r) =>
                `<option value="${r.value}" ${(filter.role ?? 'ALL') === r.value ? 'selected' : ''}>${escapeAnkeHtml(r.label)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-from">From Date (YYYY-MM-DD)</label>
        <input
          id="anke-elog-from"
          type="text"
          class="anke-sec-input"
          data-elog-filter-from="1"
          value="${escapeAnkeHtml(filter.fromDate ?? '')}"
          placeholder="YYYY-MM-DD"
        />
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-elog-to">To Date (YYYY-MM-DD)</label>
        <input
          id="anke-elog-to"
          type="text"
          class="anke-sec-input"
          data-elog-filter-to="1"
          value="${escapeAnkeHtml(filter.toDate ?? '')}"
          placeholder="YYYY-MM-DD"
        />
      </div>

      <div class="anke-gov-filter-actions">
        <button type="button" class="anke-btn anke-btn-secondary" data-elog-filter-reset="1">Reset</button>
        <button type="button" class="anke-btn anke-btn-primary" data-elog-filter-apply="1">Apply Filter</button>
      </div>
    </div>
  `;
}

export function renderEditLogViewerShellHtml(params: {
  companyId: string;
  companyName: string;
  verification: EditLogChainVerificationResult;
  filteredCount: number;
  selectedRecord: AnkeTamperProofEditLogRecord | null;
}): string {
  const { companyId, companyName, verification, filteredCount, selectedRecord } = params;
  const safeCompanyId = normalizeCompanyId(companyId || 'CMP_10001');
  const integrityText = verification.valid
    ? `SHA-256 Chain Verified (${verification.chainedEntries} records)`
    : `Chain Integrity Alert (${verification.tamperedIndices.length} tampered)`;

  const diffHtml = selectedRecord
    ? renderBeforeAfterDiffHtml(
        computeSnapshotFieldDiffs(selectedRecord.beforeSnapshot, selectedRecord.afterSnapshot),
        {
          title: `Revision v${selectedRecord.versionNo} · ${selectedRecord.action} ${selectedRecord.entityType} (${selectedRecord.entityId})`,
          subtitle: `${selectedRecord.userName} (${ANKE_ROLE_LABELS[selectedRecord.role]}) · ${selectedRecord.timestamp.replace('T', ' ').slice(0, 19)}`,
          prevHash: selectedRecord.prevHash,
          entryHash: selectedRecord.entryHash,
          note: selectedRecord.note,
        }
      )
    : `
      <div class="anke-gov-diff-panel">
        <div class="anke-gov-diff-head">
          <h3 class="anke-gov-diff-title">Before vs After Field Comparison</h3>
          <span class="anke-sec-section-note">Select any revision row and press Enter to inspect full field diff</span>
        </div>
      </div>
    `;

  return `
    <div class="anke-gov-screen" data-anke-editlog-viewer="1" data-company-id="${escapeAnkeHtml(safeCompanyId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Tamper-Proof Audit Trail &amp; Edit Log</h1>
          <p class="anke-gov-subtitle">
            Append-only SHA-256 hash-chained revision history stored inside encrypted edit_log.anke. Deletions and retroactive edits are impossible.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span data-elog-integrity="1">${escapeAnkeHtml(integrityText)}</span>
          <span aria-hidden="true">·</span>
          <span data-elog-count="1">Showing ${filteredCount} of ${verification.chainedEntries}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-elog-open-filter="1">Filter Log (Ctrl+F)</button>
          <button type="button" class="anke-sec-preset-btn" data-elog-verify-now="1">Verify Hash Chain</button>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-secondary" data-elog-close="1">Close (Esc)</button>
        </div>
      </div>

      <div class="anke-gov-table-card">
        <div class="anke-gov-vtable-host" data-elog-vtable-host="1"></div>
      </div>

      <div data-elog-diff-host="1">
        ${diffHtml}
      </div>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Tamper-Proof Edit Log Explorer with
 * virtual scrolling (Rule 18), Rule 100 Left-Overlay Filter Drawer, and highlighted
 * side-by-side Before vs After field comparisons.
 */
export async function openEditLogViewer(
  container: HTMLElement,
  options: OpenEditLogViewerOptions = {}
): Promise<AnkeEditLogViewerHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let allRecords = await loadTamperProofEditLog(companyId, options);
  let verification = await verifyEditLogHashChain(companyId, allRecords);
  let filter: AnkeEditLogFilterCriteria = { ...(options.initialFilter ?? {}) };
  let filteredRecords = filterEditLogEntries([...allRecords].reverse(), filter);
  let selectedRecord: AnkeTamperProofEditLogRecord | null = filteredRecords[0] ?? null;
  let filterOpen = false;
  let destroyed = false;

  const getDistinctEntityTypes = (): string[] =>
    Array.from(new Set(allRecords.map((r) => r.entityType))).sort();

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Edit Log',
    screenTitle: 'Tamper-Proof Audit Trail',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'elog-top-filter', shortcut: 'Ctrl+F', label: 'Filter Drawer', variant: 'topbar', onClick: () => toggleFilterDrawer() },
      { id: 'elog-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: renderEditLogViewerShellHtml({
      companyId,
      companyName,
      verification,
      filteredCount: filteredRecords.length,
      selectedRecord,
    }),
    leftDrawer: {
      title: 'Filter Edit Log',
      subtitle: 'Filter by action, role, entity, date or fuzzy keyword',
      optionsHtml: renderEditLogFilterDrawerHtml(filter, getDistinctEntityTypes()),
      contextHintHtml: '<span>Append-only SHA-256 chain · Press Esc to close filter</span>',
      open: false,
      onCloseClick: () => setFilterDrawerOpen(false),
    },
    footerLeftHtml: '<span>↑/↓/PgUp/PgDn Virtual Scroll · Enter Inspect Diff · Ctrl+F Filter Drawer · Esc Close</span>',
    footerActions: [
      { id: 'elog-foot-filter', shortcut: 'Ctrl+F', label: 'Filter Log', variant: 'secondary', onClick: () => toggleFilterDrawer() },
      { id: 'elog-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const vtableHost = mainEl.querySelector<HTMLElement>('[data-elog-vtable-host="1"]') ?? mainEl;
  const diffHost = mainEl.querySelector<HTMLElement>('[data-elog-diff-host="1"]');
  const countEl = mainEl.querySelector<HTMLElement>('[data-elog-count="1"]');
  const integrityEl = mainEl.querySelector<HTMLElement>('[data-elog-integrity="1"]');

  const columns: AnkeVirtualColumn<AnkeTamperProofEditLogRecord>[] = [
    {
      key: 'versionNo',
      label: 'Ver',
      align: 'center',
      renderCell: (rec) => `<span class="anke-gov-mono">v${rec.versionNo}</span>`,
    },
    {
      key: 'timestamp',
      label: 'Timestamp',
      renderCell: (rec) =>
        `<span class="anke-gov-mono">${escapeAnkeHtml(rec.timestamp.replace('T', ' ').slice(0, 19))}</span>`,
    },
    {
      key: 'action',
      label: 'Action',
      renderCell: (rec) => {
        const cls = `is-${rec.action.toLowerCase()}`;
        return `<span class="anke-gov-action-text ${cls}">${escapeAnkeHtml(rec.action)}</span>`;
      },
    },
    {
      key: 'entityType',
      label: 'Entity',
      renderCell: (rec) =>
        `<strong>${escapeAnkeHtml(rec.entityType)}</strong> · <span class="anke-gov-mono">${escapeAnkeHtml(rec.entityId)}</span>`,
    },
    {
      key: 'userName',
      label: 'User / Role',
      renderCell: (rec) =>
        `${escapeAnkeHtml(rec.userName)} · ${escapeAnkeHtml(ANKE_ROLE_LABELS[rec.role])}`,
    },
    {
      key: 'entryHash',
      label: 'SHA-256 Hash',
      renderCell: (rec) => `<span class="anke-gov-mono">${escapeAnkeHtml(rec.entryHash.slice(0, 12))}…</span>`,
    },
  ];

  const updateDiffPanel = (record: AnkeTamperProofEditLogRecord | null) => {
    selectedRecord = record;
    if (!diffHost) return;
    if (!record) {
      diffHost.innerHTML = renderBeforeAfterDiffHtml([], {
        title: 'Before vs After Field Comparison',
      });
      return;
    }
    diffHost.innerHTML = renderBeforeAfterDiffHtml(
      computeSnapshotFieldDiffs(record.beforeSnapshot, record.afterSnapshot),
      {
        title: `Revision v${record.versionNo} · ${record.action} ${record.entityType} (${record.entityId})`,
        subtitle: `${record.userName} (${ANKE_ROLE_LABELS[record.role]}) · ${record.timestamp.replace('T', ' ').slice(0, 19)}`,
        prevHash: record.prevHash,
        entryHash: record.entryHash,
        note: record.note,
      }
    );
  };

  const table = createVirtualScrollTable<AnkeTamperProofEditLogRecord>(vtableHost, {
    items: filteredRecords,
    columns,
    rowHeight: 36,
    viewportHeight: 340,
    ariaLabel: 'Tamper-Proof Edit Log Revisions',
    getRowId: (rec) => rec.id,
    emptyTitle: 'No Edit Log Entries Match',
    emptySubtitle: 'Adjust filters in the Left-Overlay Filter Drawer or record a voucher/master change to populate the tamper-proof hash chain.',
    onActiveIndexChange: (_idx, item) => {
      if (item) updateDiffPanel(item);
    },
    onSelectRow: (item) => {
      updateDiffPanel(item);
    },
    onEscape: () => handleEscape(),
  });

  const applyFilterToTable = () => {
    filteredRecords = filterEditLogEntries([...allRecords].reverse(), filter);
    table.setItems(filteredRecords, true);
    if (countEl) {
      countEl.textContent = `Showing ${filteredRecords.length} of ${verification.chainedEntries}`;
    }
    updateDiffPanel(filteredRecords[0] ?? null);
  };

  const bindFilterDrawerEvents = () => {
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    const readFormIntoFilter = () => {
      const q = drawerBody.querySelector<HTMLInputElement>('[data-elog-filter-query="1"]')?.value ?? '';
      const act = drawerBody.querySelector<HTMLSelectElement>('[data-elog-filter-action="1"]')?.value ?? 'ALL';
      const ent = drawerBody.querySelector<HTMLSelectElement>('[data-elog-filter-entity="1"]')?.value ?? 'ALL';
      const rol = drawerBody.querySelector<HTMLSelectElement>('[data-elog-filter-role="1"]')?.value ?? 'ALL';
      const frm = drawerBody.querySelector<HTMLInputElement>('[data-elog-filter-from="1"]')?.value ?? '';
      const to = drawerBody.querySelector<HTMLInputElement>('[data-elog-filter-to="1"]')?.value ?? '';

      filter = {
        query: q.trim() || undefined,
        action: act as AnkeTamperProofAction | 'ALL',
        entityType: ent,
        role: rol as AnkeUserRole | 'ALL',
        fromDate: frm.trim() || undefined,
        toDate: to.trim() || undefined,
      };
    };

    drawerBody.querySelector<HTMLButtonElement>('[data-elog-filter-apply="1"]')?.addEventListener('click', () => {
      readFormIntoFilter();
      applyFilterToTable();
      setFilterDrawerOpen(false);
    });

    drawerBody.querySelector<HTMLButtonElement>('[data-elog-filter-reset="1"]')?.addEventListener('click', () => {
      filter = {};
      shell.updateLeftDrawer({
        optionsHtml: renderEditLogFilterDrawerHtml(filter, getDistinctEntityTypes()),
      });
      bindFilterDrawerEvents();
      applyFilterToTable();
    });

    drawerBody.querySelector<HTMLInputElement>('[data-elog-filter-query="1"]')?.addEventListener('input', () => {
      readFormIntoFilter();
      applyFilterToTable();
    });
  };

  const setFilterDrawerOpen = (open: boolean) => {
    filterOpen = open;
    shell.setLeftDrawerOpen(open);
    if (open) {
      shell.leftDrawerBodyEl?.querySelector<HTMLInputElement>('[data-elog-filter-query="1"]')?.focus();
    } else {
      table.focus();
    }
  };

  const toggleFilterDrawer = () => {
    setFilterDrawerOpen(!filterOpen);
  };

  const refresh = async () => {
    allRecords = await loadTamperProofEditLog(companyId, options);
    verification = await verifyEditLogHashChain(companyId, allRecords);
    if (integrityEl) {
      integrityEl.textContent = verification.valid
        ? `SHA-256 Chain Verified (${verification.chainedEntries} records)`
        : `Chain Integrity Alert (${verification.tamperedIndices.length} tampered)`;
    }
    shell.updateLeftDrawer({
      optionsHtml: renderEditLogFilterDrawerHtml(filter, getDistinctEntityTypes()),
    });
    bindFilterDrawerEvents();
    applyFilterToTable();
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (filterOpen) {
      setFilterDrawerOpen(false);
      return;
    }
    destroy();
    options.onClose?.();
  };

  mainEl.querySelector<HTMLButtonElement>('[data-elog-open-filter="1"]')?.addEventListener('click', () => {
    toggleFilterDrawer();
  });

  mainEl.querySelector<HTMLButtonElement>('[data-elog-verify-now="1"]')?.addEventListener('click', () => {
    void (async () => {
      verification = await verifyEditLogHashChain(companyId, allRecords);
      showToast(
        verification.valid
          ? `Hash chain intact across ${verification.chainedEntries} immutable records.`
          : `Tamper detected on ${verification.tamperedIndices.length} record(s)!`,
        verification.valid ? 'success' : 'error',
        2000
      );
    })();
  });

  mainEl.querySelector<HTMLButtonElement>('[data-elog-close="1"]')?.addEventListener('click', () => {
    handleEscape();
  });

  bindFilterDrawerEvents();

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onFilter: () => toggleFilterDrawer(),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Tamper-Proof Edit Log',
  });

  table.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    table,
    refresh,
    getVerification: () => verification,
    destroy,
  };
}
