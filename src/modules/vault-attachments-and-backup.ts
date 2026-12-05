/**
 * ANKE CLOUD OS — ENCRYPTED DIGITAL BILL ATTACHMENTS & BACKUP SNAPSHOT / RESTORE MANAGER
 * Enforces Rules 1, 2, 3, 5, 11, 16, 18, 20, 26, 32, 36, 38, 65, 66, 67, 84, 88, 91, 92, and 100.
 *
 * Capabilities:
 * 1. Encrypted Digital Bill / Photo / PDF Attachment Engine (`attachEncryptedVoucherDocument`,
 *    `openAttachmentViewer` — Rules 67, 84):
 *    - Supports invoice photos (`JPG`, `PNG`, `WEBP`) and `PDF` documents up to 5 MB per file
 *      across `F5`, `F6`, `F7`, `F8`, `F9`, and Credit/Debit Notes.
 *    - Validates MIME type, extension, magic-byte file signature, and 5 MB limit; compresses
 *      losslessly when beneficial; encrypts via `encryptToAnkeBinary` into
 *      `Anke_Cloud_OS_Vault/CMP_XXXXX/attachments/ATT_<voucherId>_<index>.anke` so zero
 *      unencrypted raw bills ever touch local storage or Google Drive.
 *    - Provides a clean 60-30-10 Matte Ivory inline attachment badge and full-screen preview modal
 *      (`Esc` to close) with role-authorized decrypted download.
 * 2. Encrypted `.anke` Backup Snapshot & Safe Restore Manager (`openVaultBackupRestoreManager` —
 *    Rules 36, 67, 100):
 *    - Full-width 60-30-10 Matte Ivory screen wired to `attachUniversalAnkeKeyboard` (`↑`/`↓` list
 *      navigation, `Enter` inspect/restore, `Ctrl+A` create instant snapshot, `Esc` step-back).
 *    - Lists daily, manual, and pre-restore encrypted snapshots, supports one-click full `.anke`
 *      archive export, and performs passcode-verified safe `.anke` restoration that automatically
 *      creates a pre-restore safety snapshot before overwriting active vault partitions.
 */

import {
  ANKE_BINARY_MIME,
  ANKE_DRIVE_ROOT_FOLDER,
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeFullVaultBundle,
  AnkeInventoryFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  decryptFromAnkeBinary,
  encryptToAnkeBinary,
  isAnkeBinary,
  normalizeCompanyId,
} from '../core/anke-vault-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  attachUniversalAnkeKeyboard,
  createVirtualScrollTable,
  escapeAnkeHtml,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  getActiveCompanyContext,
  verifyCompanyPasscode,
} from './company-manager';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// Constants & Types — Encrypted Digital Bill Attachments (Rules 67, 84)
// ============================================================================

export const ANKE_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB strict ceiling

export type AnkeAllowedAttachmentMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf';

export const ANKE_ALLOWED_ATTACHMENT_MIMES: readonly AnkeAllowedAttachmentMime[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export type AnkeAttachableVoucherType =
  | 'F5'
  | 'F6'
  | 'F7'
  | 'F8'
  | 'F9'
  | 'NOTES'
  | 'PAYMENT'
  | 'RECEIPT'
  | 'JOURNAL'
  | 'SALES'
  | 'PURCHASE'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE';

export interface AnkeVoucherAttachmentInput {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array | ArrayBuffer;
  voucherType?: AnkeAttachableVoucherType | string;
}

export interface AnkeAttachmentMetadata {
  attachmentId: string;
  companyId: string;
  voucherId: string;
  voucherType: string;
  index: number;
  relativePath: string; // attachments/ATT_<voucherId>_<index>.anke
  drivePath: string; // Anke_Cloud_OS_Vault/CMP_XXXXX/attachments/ATT_<voucherId>_<index>.anke
  fileName: string;
  mimeType: AnkeAllowedAttachmentMime;
  originalSizeBytes: number;
  encryptedSizeBytes: number;
  compressed: boolean;
  sha256Hex: string;
  attachedBy: string;
  attachedAt: string;
}

interface AnkeEncryptedAttachmentPayload {
  schemaVersion: number;
  format: 'ANKE_VOUCHER_ATTACHMENT_V1';
  meta: AnkeAttachmentMetadata;
  dataBase64: string;
}

interface AnkeAttachmentIndexFile {
  schemaVersion: number;
  companyId: string;
  items: AnkeAttachmentMetadata[];
  updatedAt: string;
}

export interface AnkeAttachmentVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface AttachDocumentResult {
  success: boolean;
  attachment?: AnkeAttachmentMetadata;
  error?: string;
}

export interface DecryptedVoucherAttachment {
  meta: AnkeAttachmentMetadata;
  bytes: Uint8Array;
  blob: Blob;
}

export interface MountAttachmentBadgeOptions extends AnkeAttachmentVaultOptions {
  companyId: string;
  voucherId: string;
  voucherLabel?: string;
  voucherType?: AnkeAttachableVoucherType | string;
  readOnly?: boolean;
  onAttachmentsChanged?: (items: AnkeAttachmentMetadata[]) => void;
}

export interface AnkeAttachmentBadgeHandle {
  refresh: () => Promise<void>;
  getAttachments: () => readonly AnkeAttachmentMetadata[];
  destroy: () => void;
}

export interface OpenAttachmentViewerOptions extends AnkeAttachmentVaultOptions {
  companyId: string;
  voucherId: string;
  voucherLabel?: string;
  initialAttachmentId?: string;
  onClose?: () => void;
  onDeleted?: (attachmentId: string) => void;
}

export interface AnkeAttachmentViewerHandle {
  close: () => void;
  getActiveAttachment: () => AnkeAttachmentMetadata | null;
}

// ============================================================================
// Constants & Types — Backup Snapshot & Safe Restore Manager (Rules 36, 67, 100)
// ============================================================================

export type AnkeVaultSnapshotKind = 'DAILY' | 'MANUAL' | 'PRE_RESTORE';

export interface AnkeVaultSnapshotRecord {
  snapshotId: string;
  companyId: string;
  fileName: string; // snapshots/<name>.anke
  drivePath: string; // Anke_Cloud_OS_Vault/CMP_XXXXX/snapshots/<name>.anke
  kind: AnkeVaultSnapshotKind;
  label: string;
  createdAt: string;
  createdBy: string;
  sizeBytes: number;
  fyKeys: string[];
  voucherCount: number;
  ledgerCount: number;
  attachmentCount: number;
}

interface AnkeSnapshotCatalogFile {
  schemaVersion: number;
  companyId: string;
  snapshots: AnkeVaultSnapshotRecord[];
  updatedAt: string;
}

export interface AnkeArchiveInspection {
  companyId: string;
  companyName: string;
  exportedAt: string;
  schemaVersion: number;
  fyKeys: string[];
  voucherCount: number;
  ledgerCount: number;
  stockItemCount: number;
  editLogCount: number;
  sizeBytes: number;
}

export interface BackupVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface CreateSnapshotOptions extends BackupVaultOptions {
  kind?: AnkeVaultSnapshotKind;
  label?: string;
  nowDate?: Date;
}

export interface SafeRestoreOptions extends BackupVaultOptions {
  /** Company vault passcode entered by the user to authorize destructive overwrite. */
  companyPasscode?: string;
  /** Optional decryption passphrase for the archive if different from the active vault key. */
  archivePassphrase?: string;
  /** Target company ID to restore into (defaults to the active company). */
  targetCompanyId?: string;
}

export interface SafeRestoreResult {
  success: boolean;
  restoredCompanyId?: string;
  restoredFiles?: string[];
  preRestoreSnapshot?: AnkeVaultSnapshotRecord | null;
  error?: string;
}

export interface OpenBackupManagerOptions extends BackupVaultOptions {
  companyId?: string;
  companyName?: string;
  onRestored?: (result: SafeRestoreResult) => void;
  onClose?: () => void;
}

export interface AnkeBackupManagerHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeVaultSnapshotRecord>;
  refresh: () => Promise<void>;
  createInstantSnapshot: () => Promise<AnkeVaultSnapshotRecord | null>;
  getSnapshots: () => readonly AnkeVaultSnapshotRecord[];
  destroy: () => void;
}

const ATTACHMENT_INDEX_PATH = 'attachments/ATT_INDEX.anke';
const SNAPSHOT_CATALOG_PATH = 'snapshots/SNAPSHOT_CATALOG.anke';

// ============================================================================
// Pure Binary, Encoding, Magic-Byte & Compression Helpers (Rules 67, 84, 91)
// ============================================================================

function toUint8(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function toExactBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toExactBuffer(bytes));
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function sanitizeVoucherIdForPath(voucherId: string): string {
  const clean = String(voucherId || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return clean || 'VOUCHER';
}

export function sanitizeAttachmentFileName(fileName: string): string {
  const base = String(fileName || 'bill_document')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || 'bill_document';
  const clean = base
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .trim()
    .slice(0, 120);
  return clean || 'bill_document';
}

export function formatBytesReadable(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildAttachmentRelativePath(voucherId: string, index: number): string {
  const safeVoucher = sanitizeVoucherIdForPath(voucherId);
  const safeIdx = Math.max(1, Math.floor(index));
  return `attachments/ATT_${safeVoucher}_${safeIdx}.anke`;
}

/**
 * Verifies file magic bytes against the claimed MIME type so renamed executables,
 * HTML files, or SVG scripts cannot masquerade as JPG, PNG, WEBP, or PDF bills.
 */
export function detectAllowedAttachmentMimeBySignature(
  bytes: Uint8Array
): AnkeAllowedAttachmentMime | null {
  if (bytes.byteLength < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  return null;
}

export function validateAttachmentFileInput(input: AnkeVoucherAttachmentInput): {
  valid: boolean;
  mimeType?: AnkeAllowedAttachmentMime;
  sanitizedFileName?: string;
  error?: string;
} {
  const bytes = toUint8(input.bytes);
  if (bytes.byteLength === 0) {
    return { valid: false, error: 'Selected bill file is empty.' };
  }
  if (bytes.byteLength > ANKE_MAX_ATTACHMENT_BYTES) {
    return {
      valid: false,
      error: `Attachment exceeds the 5 MB limit (${formatBytesReadable(bytes.byteLength)}).`,
    };
  }

  const sanitizedFileName = sanitizeAttachmentFileName(input.fileName);
  const ext = sanitizedFileName.toLowerCase().split('.').pop() || '';
  const claimedMime = String(input.mimeType || '').trim().toLowerCase();

  const extToMime: Record<string, AnkeAllowedAttachmentMime> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    pdf: 'application/pdf',
  };

  const resolvedClaimed: AnkeAllowedAttachmentMime | null =
    (ANKE_ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(claimedMime)
      ? (claimedMime as AnkeAllowedAttachmentMime)
      : extToMime[ext] ?? null;

  if (!resolvedClaimed) {
    return {
      valid: false,
      error: 'Unsupported format. Attach JPG, PNG, WEBP, or PDF files up to 5 MB.',
    };
  }

  const detectedSig = detectAllowedAttachmentMimeBySignature(bytes);
  if (!detectedSig || detectedSig !== resolvedClaimed) {
    return {
      valid: false,
      error: 'File content does not match an authentic JPG, PNG, WEBP, or PDF document.',
    };
  }

  return {
    valid: true,
    mimeType: detectedSig,
    sanitizedFileName,
  };
}

async function compressAttachmentBytesIfSmaller(
  bytes: Uint8Array
): Promise<{ payloadBytes: Uint8Array; compressed: boolean }> {
  if (typeof CompressionStream === 'undefined' || bytes.byteLength < 128) {
    return { payloadBytes: bytes, compressed: false };
  }
  try {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    await writer.write(toExactBuffer(bytes));
    await writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    const compressedBytes = new Uint8Array(compressedBuf);
    if (compressedBytes.byteLength < bytes.byteLength) {
      return { payloadBytes: compressedBytes, compressed: true };
    }
  } catch {
    // Fallback cleanly to uncompressed bytes
  }
  return { payloadBytes: bytes, compressed: false };
}

async function decompressAttachmentBytes(
  payloadBytes: Uint8Array,
  compressed: boolean
): Promise<Uint8Array> {
  if (!compressed) return payloadBytes;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Gzip decompression is unavailable in this environment.');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  await writer.write(toExactBuffer(payloadBytes));
  await writer.close();
  const rawBuf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(rawBuf);
}

// ============================================================================
// 1. Encrypted Digital Bill Attachment Engine (Rules 67, 84)
// ============================================================================

async function loadAttachmentIndex(
  companyId: string,
  options: AnkeAttachmentVaultOptions = {}
): Promise<AnkeAttachmentIndexFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const enc = await vault.loadEncryptedVaultFile(safeId, ATTACHMENT_INDEX_PATH);
  if (!enc) {
    return {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      items: [],
      updatedAt: new Date().toISOString(),
    };
  }
  const decoded = await decryptFromAnkeBinary<AnkeAttachmentIndexFile>(enc, key);
  return {
    schemaVersion: decoded?.schemaVersion ?? ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    items: Array.isArray(decoded?.items) ? decoded.items : [],
    updatedAt: decoded?.updatedAt ?? new Date().toISOString(),
  };
}

async function saveAttachmentIndex(
  companyId: string,
  items: AnkeAttachmentMetadata[],
  options: AnkeAttachmentVaultOptions = {}
): Promise<void> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const payload: AnkeAttachmentIndexFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    items,
    updatedAt: new Date().toISOString(),
  };
  const encrypted = await encryptToAnkeBinary(payload, key);
  await vault.saveEncryptedVaultFile(safeId, ATTACHMENT_INDEX_PATH, encrypted, {
    skipCloudSync: options.skipCloudSync,
  });
}

export async function listVoucherAttachments(
  companyId: string,
  voucherId?: string,
  options: AnkeAttachmentVaultOptions = {}
): Promise<AnkeAttachmentMetadata[]> {
  const index = await loadAttachmentIndex(companyId, options);
  const target = voucherId ? sanitizeVoucherIdForPath(voucherId) : null;
  return index.items
    .filter((item) => (target ? sanitizeVoucherIdForPath(item.voucherId) === target : true))
    .sort((a, b) => a.index - b.index || a.attachedAt.localeCompare(b.attachedAt));
}

/**
 * Validates, compresses, and AES-256 encrypts a supporting invoice photo (JPG/PNG/WEBP)
 * or PDF (<= 5 MB) into `Anke_Cloud_OS_Vault/CMP_XXXXX/attachments/ATT_<voucherId>_<index>.anke`.
 */
export async function attachEncryptedVoucherDocument(
  companyId: string,
  voucherId: string,
  fileOrInput: File | AnkeVoucherAttachmentInput,
  options: AnkeAttachmentVaultOptions = {}
): Promise<AttachDocumentResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);

  let normalizedInput: AnkeVoucherAttachmentInput;
  if (typeof File !== 'undefined' && fileOrInput instanceof File) {
    const ab = await fileOrInput.arrayBuffer();
    normalizedInput = {
      fileName: fileOrInput.name,
      mimeType: fileOrInput.type,
      bytes: new Uint8Array(ab),
    };
  } else {
    normalizedInput = fileOrInput as AnkeVoucherAttachmentInput;
  }

  const check = validateAttachmentFileInput(normalizedInput);
  if (!check.valid || !check.mimeType || !check.sanitizedFileName) {
    showToast(check.error ?? 'Invalid bill attachment.', 'warning', 2000);
    return { success: false, error: check.error };
  }

  const rawBytes = toUint8(normalizedInput.bytes);
  const sha256Hex = await computeSha256Hex(rawBytes);
  const { payloadBytes, compressed } = await compressAttachmentBytesIfSmaller(rawBytes);

  const indexFile = await loadAttachmentIndex(safeId, options);
  const safeVoucher = sanitizeVoucherIdForPath(voucherId);
  const existingForVoucher = indexFile.items.filter(
    (item) => sanitizeVoucherIdForPath(item.voucherId) === safeVoucher
  );
  const nextIndex = existingForVoucher.reduce((max, it) => Math.max(max, it.index), 0) + 1;
  const relativePath = buildAttachmentRelativePath(voucherId, nextIndex);
  const drivePath = `${ANKE_DRIVE_ROOT_FOLDER}/${safeId}/${relativePath}`;
  const nowIso = new Date().toISOString();

  const draftMeta: AnkeAttachmentMetadata = {
    attachmentId: `ATT_${safeVoucher}_${nextIndex}`,
    companyId: safeId,
    voucherId: String(voucherId).trim(),
    voucherType: String(normalizedInput.voucherType || 'VOUCHER').toUpperCase(),
    index: nextIndex,
    relativePath,
    drivePath,
    fileName: check.sanitizedFileName,
    mimeType: check.mimeType,
    originalSizeBytes: rawBytes.byteLength,
    encryptedSizeBytes: 0,
    compressed,
    sha256Hex,
    attachedBy: String(options.userName || 'Owner').trim() || 'Owner',
    attachedAt: nowIso,
  };

  const payload: AnkeEncryptedAttachmentPayload = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    format: 'ANKE_VOUCHER_ATTACHMENT_V1',
    meta: draftMeta,
    dataBase64: bytesToBase64(payloadBytes),
  };

  const encryptedBinary = await encryptToAnkeBinary(payload, key);
  draftMeta.encryptedSizeBytes = encryptedBinary.byteLength;

  await vault.saveEncryptedVaultFile(safeId, relativePath, encryptedBinary, {
    skipCloudSync: options.skipCloudSync,
  });

  const nextItems = [...indexFile.items, draftMeta];
  await saveAttachmentIndex(safeId, nextItems, options);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: draftMeta.attachedBy,
      role: options.role ?? getActiveCompanyRole(safeId),
      entityType: 'VOUCHER_ATTACHMENT',
      entityId: draftMeta.attachmentId,
      action: 'CREATE',
      beforeSnapshot: null,
      afterSnapshot: {
        voucherId: draftMeta.voucherId,
        fileName: draftMeta.fileName,
        mimeType: draftMeta.mimeType,
        originalSizeBytes: draftMeta.originalSizeBytes,
        relativePath: draftMeta.relativePath,
        sha256Hex: draftMeta.sha256Hex,
      },
      timestamp: nowIso,
      note: `Encrypted bill attached to ${draftMeta.voucherId}: ${draftMeta.fileName}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Bill "${draftMeta.fileName}" encrypted & attached.`, 'success', 2000);
  return { success: true, attachment: draftMeta };
}

export async function decryptVoucherAttachment(
  companyId: string,
  attachmentOrPath: AnkeAttachmentMetadata | string,
  options: AnkeAttachmentVaultOptions = {}
): Promise<DecryptedVoucherAttachment> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const relativePath =
    typeof attachmentOrPath === 'string' ? attachmentOrPath : attachmentOrPath.relativePath;

  const encrypted = await vault.loadEncryptedVaultFile(safeId, relativePath, {
    pullFromDriveIfMissing: true,
  });
  if (!encrypted) {
    throw new Error(`Encrypted attachment not found in vault: ${relativePath}`);
  }

  const payload = await decryptFromAnkeBinary<AnkeEncryptedAttachmentPayload>(encrypted, key);
  if (!payload || payload.format !== 'ANKE_VOUCHER_ATTACHMENT_V1' || !payload.dataBase64) {
    throw new Error('Unrecognized or corrupted encrypted bill attachment payload.');
  }

  const encodedBytes = base64ToBytes(payload.dataBase64);
  const rawBytes = await decompressAttachmentBytes(encodedBytes, Boolean(payload.meta.compressed));

  // Verify SHA-256 integrity of decrypted bill bytes
  const actualHash = await computeSha256Hex(rawBytes);
  if (payload.meta.sha256Hex && actualHash !== payload.meta.sha256Hex) {
    throw new Error('Attachment integrity check failed: decrypted digest mismatch.');
  }

  const blob = new Blob([toExactBuffer(rawBytes)], { type: payload.meta.mimeType });
  return {
    meta: payload.meta,
    bytes: rawBytes,
    blob,
  };
}

export async function deleteVoucherAttachment(
  companyId: string,
  attachmentId: string,
  options: AnkeAttachmentVaultOptions = {}
): Promise<boolean> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canAlterVouchers', { role });
  if (!perm.allowed) return false;

  const indexFile = await loadAttachmentIndex(safeId, options);
  const target = indexFile.items.find((it) => it.attachmentId === attachmentId);
  if (!target) return false;

  await vault.deleteEncryptedVaultFile(safeId, target.relativePath);
  const remaining = indexFile.items.filter((it) => it.attachmentId !== attachmentId);
  await saveAttachmentIndex(safeId, remaining, options);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'VOUCHER_ATTACHMENT',
      entityId: target.attachmentId,
      action: 'DELETE',
      beforeSnapshot: {
        voucherId: target.voucherId,
        fileName: target.fileName,
        relativePath: target.relativePath,
      },
      afterSnapshot: null,
      note: `Removed encrypted bill attachment ${target.fileName}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Removed attachment "${target.fileName}".`, 'info', 2000);
  return true;
}

// ============================================================================
// Inline Attachment Badge & Full-Screen Preview Modal (`openAttachmentViewer`)
// ============================================================================

export function renderVoucherAttachmentBadgeHtml(params: {
  voucherId: string;
  count: number;
  readOnly?: boolean;
}): string {
  const { voucherId, count, readOnly } = params;
  const safeVid = escapeAnkeHtml(voucherId);
  const hasFiles = count > 0;

  return `
    <div class="anke-att-badge-wrap" data-anke-att-badge="${safeVid}">
      <button
        type="button"
        class="anke-att-badge-btn${hasFiles ? ' has-files' : ''}"
        data-att-open-viewer="1"
        aria-label="View attached bills for ${safeVid}"
      >
        <span>Encrypted Bills</span>
        <span class="anke-att-badge-count" data-att-count="1">(${count})</span>
      </button>
      ${
        readOnly
          ? ''
          : `
            <label class="anke-att-upload-btn" tabindex="0" role="button" aria-label="Attach encrypted bill photo or PDF">
              <span>+ Attach Bill</span>
              <input
                type="file"
                class="anke-bkp-hidden-file"
                data-att-file-input="1"
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
              />
            </label>
          `
      }
    </div>
  `;
}

export async function mountVoucherAttachmentBadge(
  container: HTMLElement,
  options: MountAttachmentBadgeOptions
): Promise<AnkeAttachmentBadgeHandle> {
  let items = await listVoucherAttachments(options.companyId, options.voucherId, options);
  let destroyed = false;

  const render = () => {
    if (destroyed) return;
    container.innerHTML = renderVoucherAttachmentBadgeHtml({
      voucherId: options.voucherId,
      count: items.length,
      readOnly: options.readOnly,
    });

    container.querySelector<HTMLButtonElement>('[data-att-open-viewer="1"]')?.addEventListener('click', () => {
      if (items.length === 0) {
        showToast('No supporting bill attached yet. Click "+ Attach Bill" to upload JPG, PNG, WEBP, or PDF.', 'info', 2000);
        return;
      }
      void openAttachmentViewer({
        companyId: options.companyId,
        voucherId: options.voucherId,
        voucherLabel: options.voucherLabel,
        vault: options.vault,
        passphraseOrCompanyKey: options.passphraseOrCompanyKey,
        skipCloudSync: options.skipCloudSync,
        userName: options.userName,
        role: options.role,
        onDeleted: () => {
          void refresh();
        },
      });
    });

    const fileInput = container.querySelector<HTMLInputElement>('[data-att-file-input="1"]');
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void (async () => {
        const ab = await file.arrayBuffer();
        const res = await attachEncryptedVoucherDocument(
          options.companyId,
          options.voucherId,
          {
            fileName: file.name,
            mimeType: file.type,
            bytes: new Uint8Array(ab),
            voucherType: options.voucherType,
          },
          options
        );
        if (res.success) {
          await refresh();
        }
      })();
    });
  };

  const refresh = async () => {
    items = await listVoucherAttachments(options.companyId, options.voucherId, options);
    render();
    options.onAttachmentsChanged?.([...items]);
  };

  render();

  return {
    refresh,
    getAttachments: () => [...items],
    destroy: () => {
      destroyed = true;
      container.innerHTML = '';
    },
  };
}

export function renderAttachmentViewerModalHtml(params: {
  voucherLabel: string;
  attachments: readonly AnkeAttachmentMetadata[];
  activeId: string | null;
  canDownload: boolean;
}): string {
  const { voucherLabel, attachments, activeId, canDownload } = params;
  const active = attachments.find((a) => a.attachmentId === activeId) ?? attachments[0] ?? null;

  const listHtml =
    attachments.length === 0
      ? '<div class="anke-sec-hint">No encrypted attachments found for this voucher.</div>'
      : attachments
          .map((item) => {
            const isActive = active?.attachmentId === item.attachmentId;
            return `
              <button
                type="button"
                class="anke-att-list-item${isActive ? ' is-active' : ''}"
                data-att-select="${escapeAnkeHtml(item.attachmentId)}"
              >
                <span class="anke-att-list-name">${escapeAnkeHtml(item.fileName)}</span>
                <span class="anke-att-list-sub">${escapeAnkeHtml(item.mimeType)} · ${escapeAnkeHtml(formatBytesReadable(item.originalSizeBytes))}</span>
              </button>
            `;
          })
          .join('');

  return `
    <div class="anke-att-modal-backdrop" role="dialog" aria-modal="true" aria-label="Encrypted Voucher Bill Viewer" data-anke-att-modal="1">
      <div class="anke-att-modal">
        <div class="anke-att-modal-head">
          <div>
            <h2 class="anke-att-modal-title">Encrypted Bill Vault — ${escapeAnkeHtml(voucherLabel)}</h2>
            <div class="anke-att-modal-meta" data-att-active-meta="1">
              ${
                active
                  ? `${escapeAnkeHtml(active.relativePath)} · ${escapeAnkeHtml(formatBytesReadable(active.originalSizeBytes))} · AES-256 Encrypted`
                  : 'Zero unencrypted files stored on disk or Drive'
              }
            </div>
          </div>
          <div class="anke-att-modal-actions">
            ${
              canDownload
                ? '<button type="button" class="anke-btn anke-btn-primary" data-att-download="1">Download Decrypted</button>'
                : ''
            }
            <button type="button" class="anke-btn anke-btn-secondary" data-att-close="1">Close (Esc)</button>
          </div>
        </div>
        <div class="anke-att-modal-body">
          <div class="anke-att-sidebar" data-att-sidebar="1">${listHtml}</div>
          <div class="anke-att-stage" data-att-stage="1">
            <div class="anke-sec-hint">Decrypting bill preview in memory...</div>
          </div>
        </div>
        <div class="anke-att-modal-foot">
          <span>←/→ Switch Bills · Esc Close Viewer · Decrypted preview stays strictly in volatile memory</span>
          <span data-att-foot-count="1">${attachments.length} encrypted file${attachments.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>
  `;
}

/**
 * Opens a full-screen 60-30-10 Matte Ivory modal to preview decrypted JPG/PNG/WEBP/PDF
 * attachments in volatile memory (`Esc` to close) with role-authorized download.
 */
export async function openAttachmentViewer(
  options: OpenAttachmentViewerOptions
): Promise<AnkeAttachmentViewerHandle> {
  const safeId = normalizeCompanyId(options.companyId);
  const role = options.role ?? getActiveCompanyRole(safeId);
  const canDownload = checkRolePermission(safeId, 'canExportOrRestoreVault', {
    role,
    silent: true,
  }).allowed;

  const attachments = await listVoucherAttachments(safeId, options.voucherId, options);
  let active: AnkeAttachmentMetadata | null =
    attachments.find((a) => a.attachmentId === options.initialAttachmentId) ?? attachments[0] ?? null;

  if (typeof document === 'undefined') {
    return {
      close: () => options.onClose?.(),
      getActiveAttachment: () => active,
    };
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  let activeObjectUrl: string | null = null;
  let closed = false;

  const revokeActiveUrl = () => {
    if (activeObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
  };

  const renderPreview = async () => {
    if (closed) return;
    revokeActiveUrl();

    host.innerHTML = renderAttachmentViewerModalHtml({
      voucherLabel: options.voucherLabel || options.voucherId,
      attachments,
      activeId: active?.attachmentId ?? null,
      canDownload,
    });

    const stage = host.querySelector<HTMLElement>('[data-att-stage="1"]');

    host.querySelectorAll<HTMLButtonElement>('[data-att-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-att-select');
        const next = attachments.find((a) => a.attachmentId === id) ?? null;
        if (next) {
          active = next;
          void renderPreview();
        }
      });
    });

    host.querySelector<HTMLButtonElement>('[data-att-close="1"]')?.addEventListener('click', close);
    host.querySelector<HTMLElement>('[data-anke-att-modal="1"]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) close();
    });

    host.querySelector<HTMLButtonElement>('[data-att-download="1"]')?.addEventListener('click', () => {
      if (!active) return;
      const perm = checkRolePermission(safeId, 'canExportOrRestoreVault', { role });
      if (!perm.allowed) return;
      void (async () => {
        try {
          const decrypted = await decryptVoucherAttachment(safeId, active!, options);
          triggerBrowserBlobDownload(decrypted.blob, decrypted.meta.fileName);
          showToast(`Downloaded decrypted bill "${decrypted.meta.fileName}".`, 'success', 2000);
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : 'Unable to decrypt bill for download.',
            'error',
            2000
          );
        }
      })();
    });

    if (!active || !stage) return;

    try {
      const decrypted = await decryptVoucherAttachment(safeId, active, options);
      if (closed) return;
      activeObjectUrl = URL.createObjectURL(decrypted.blob);

      stage.innerHTML = '';
      if (decrypted.meta.mimeType === 'application/pdf') {
        const iframe = document.createElement('iframe');
        iframe.className = 'anke-att-preview-pdf';
        iframe.title = decrypted.meta.fileName;
        iframe.src = activeObjectUrl;
        stage.appendChild(iframe);
      } else {
        const img = document.createElement('img');
        img.className = 'anke-att-preview-img';
        img.alt = decrypted.meta.fileName;
        img.referrerPolicy = 'no-referrer';
        img.src = activeObjectUrl;
        stage.appendChild(img);
      }
    } catch (err) {
      if (stage) {
        stage.innerHTML = `<div class="anke-sec-hint">${escapeAnkeHtml(
          err instanceof Error ? err.message : 'Unable to decrypt attachment.'
        )}</div>`;
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (closed) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowRight' && attachments.length > 1 && active) {
      const idx = attachments.findIndex((a) => a.attachmentId === active?.attachmentId);
      active = attachments[(idx + 1) % attachments.length];
      void renderPreview();
    } else if (e.key === 'ArrowLeft' && attachments.length > 1 && active) {
      const idx = attachments.findIndex((a) => a.attachmentId === active?.attachmentId);
      active = attachments[(idx - 1 + attachments.length) % attachments.length];
      void renderPreview();
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    revokeActiveUrl();
    host.remove();
    options.onClose?.();
  };

  document.addEventListener('keydown', onKeyDown, true);
  await renderPreview();

  return {
    close,
    getActiveAttachment: () => active,
  };
}

// ============================================================================
// 2. Encrypted `.anke` Backup Snapshot & Safe Restore Engine (Rules 36, 67)
// ============================================================================

function formatSnapshotStamp(date: Date): { dateKey: string; fullKey: string } {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return {
    dateKey: `${y}_${m}_${d}`,
    fullKey: `${y}_${m}_${d}_${hh}${mm}${ss}_${ms}`,
  };
}

async function computeCompanyVaultMetrics(
  companyId: string,
  vault: AnkeVaultEngine,
  key: string
): Promise<{ fyKeys: string[]; voucherCount: number; ledgerCount: number; attachmentCount: number }> {
  const fyKeys = await vault.listCompanyFyPartitions(companyId);
  let voucherCount = 0;
  for (const fy of fyKeys) {
    const vf = await vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: key,
    });
    if (Array.isArray(vf?.vouchers)) voucherCount += vf.vouchers.length;
  }

  const masters = await vault.loadVaultPartition<AnkeMastersFile>(companyId, 'masters', {
    passphraseOrCompanyKey: key,
  });
  const ledgerCount = Array.isArray(masters?.ledgers) ? masters.ledgers.length : 0;

  const attFiles = await vault.listEncryptedVaultFiles(companyId, 'attachments');
  const attachmentCount = attFiles.filter((f) => f !== ATTACHMENT_INDEX_PATH).length;

  return { fyKeys, voucherCount, ledgerCount, attachmentCount };
}

async function loadSnapshotCatalog(
  companyId: string,
  options: BackupVaultOptions = {}
): Promise<AnkeSnapshotCatalogFile> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const enc = await vault.loadEncryptedVaultFile(safeId, SNAPSHOT_CATALOG_PATH);
  if (!enc) {
    return {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: safeId,
      snapshots: [],
      updatedAt: new Date().toISOString(),
    };
  }
  const decoded = await decryptFromAnkeBinary<AnkeSnapshotCatalogFile>(enc, key);
  return {
    schemaVersion: decoded?.schemaVersion ?? ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    snapshots: Array.isArray(decoded?.snapshots) ? decoded.snapshots : [],
    updatedAt: decoded?.updatedAt ?? new Date().toISOString(),
  };
}

async function saveSnapshotCatalog(
  companyId: string,
  snapshots: AnkeVaultSnapshotRecord[],
  options: BackupVaultOptions = {}
): Promise<void> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const payload: AnkeSnapshotCatalogFile = {
    schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
    companyId: safeId,
    snapshots,
    updatedAt: new Date().toISOString(),
  };
  const encrypted = await encryptToAnkeBinary(payload, key);
  await vault.saveEncryptedVaultFile(safeId, SNAPSHOT_CATALOG_PATH, encrypted, {
    skipCloudSync: options.skipCloudSync,
  });
}

export async function createVaultBackupSnapshot(
  companyId: string,
  options: CreateSnapshotOptions = {}
): Promise<{ record: AnkeVaultSnapshotRecord; bytes: Uint8Array; blob: Blob }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const kind: AnkeVaultSnapshotKind = options.kind ?? 'MANUAL';

  // Automatic pre-restore safety snapshots are always permitted during authorized restore
  if (kind !== 'PRE_RESTORE') {
    const perm = checkRolePermission(safeId, 'canExportOrRestoreVault', { role });
    if (!perm.allowed) {
      throw new Error(perm.reason);
    }
  }

  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const now = options.nowDate ?? new Date();
  const { dateKey, fullKey } = formatSnapshotStamp(now);
  const fileName =
    kind === 'DAILY'
      ? `snapshots/backup_${dateKey}.anke`
      : kind === 'PRE_RESTORE'
      ? `snapshots/pre_restore_${fullKey}.anke`
      : `snapshots/manual_${fullKey}.anke`;

  const blob = await vault.exportFullCompanyVault(safeId, key);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!isAnkeBinary(bytes)) {
    throw new Error('Failed to generate encrypted ANKE01 backup snapshot.');
  }

  const savedMeta = await vault.saveEncryptedVaultFile(safeId, fileName, bytes, {
    skipCloudSync: options.skipCloudSync,
  });
  const metrics = await computeCompanyVaultMetrics(safeId, vault, key);

  const label =
    options.label?.trim() ||
    (kind === 'DAILY'
      ? `Daily Encrypted Snapshot (${dateKey.replace(/_/g, '-')})`
      : kind === 'PRE_RESTORE'
      ? 'Automatic Pre-Restore Safety Snapshot'
      : 'Manual Instant Vault Snapshot');

  const record: AnkeVaultSnapshotRecord = {
    snapshotId: `SNP_${fullKey}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    companyId: safeId,
    fileName,
    drivePath: savedMeta.drivePath,
    kind,
    label,
    createdAt: now.toISOString(),
    createdBy: String(options.userName || 'Owner').trim() || 'Owner',
    sizeBytes: bytes.byteLength,
    fyKeys: metrics.fyKeys,
    voucherCount: metrics.voucherCount,
    ledgerCount: metrics.ledgerCount,
    attachmentCount: metrics.attachmentCount,
  };

  const catalog = await loadSnapshotCatalog(safeId, options);
  const deduped = catalog.snapshots.filter((s) => s.fileName !== fileName);
  deduped.unshift(record);
  await saveSnapshotCatalog(safeId, deduped, options);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: record.createdBy,
      role,
      entityType: 'VAULT_SNAPSHOT',
      entityId: record.snapshotId,
      action: 'CREATE',
      beforeSnapshot: null,
      afterSnapshot: {
        fileName: record.fileName,
        kind: record.kind,
        sizeBytes: record.sizeBytes,
        voucherCount: record.voucherCount,
        ledgerCount: record.ledgerCount,
      },
      timestamp: record.createdAt,
      note: `${record.label} (${formatBytesReadable(record.sizeBytes)})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return { record, bytes, blob };
}

export async function ensureDailyBackupSnapshot(
  companyId: string,
  options: Omit<CreateSnapshotOptions, 'kind'> = {}
): Promise<AnkeVaultSnapshotRecord> {
  const safeId = normalizeCompanyId(companyId);
  const now = options.nowDate ?? new Date();
  const { dateKey } = formatSnapshotStamp(now);
  const expectedFile = `snapshots/backup_${dateKey}.anke`;
  const existing = await listVaultSnapshots(safeId, options);
  const found = existing.find((s) => s.fileName === expectedFile);
  if (found) return found;

  const created = await createVaultBackupSnapshot(safeId, {
    ...options,
    kind: 'DAILY',
    nowDate: now,
  });
  return created.record;
}

export async function listVaultSnapshots(
  companyId: string,
  options: BackupVaultOptions = {}
): Promise<AnkeVaultSnapshotRecord[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const catalog = await loadSnapshotCatalog(safeId, options);
  const onDisk = await vault.listEncryptedVaultFiles(safeId, 'snapshots');
  const existingMap = new Map<string, AnkeVaultSnapshotRecord>();

  for (const rec of catalog.snapshots) {
    existingMap.set(rec.fileName, rec);
  }

  for (const rel of onDisk) {
    if (rel === SNAPSHOT_CATALOG_PATH) continue;
    if (!existingMap.has(rel)) {
      const bytes = await vault.loadEncryptedVaultFile(safeId, rel);
      const kind: AnkeVaultSnapshotKind = rel.includes('pre_restore_')
        ? 'PRE_RESTORE'
        : rel.includes('backup_')
        ? 'DAILY'
        : 'MANUAL';
      existingMap.set(rel, {
        snapshotId: `SNP_${rel.replace(/[^A-Za-z0-9]/g, '_')}`,
        companyId: safeId,
        fileName: rel,
        drivePath: `${ANKE_DRIVE_ROOT_FOLDER}/${safeId}/${rel}`,
        kind,
        label: rel.split('/').pop() || rel,
        createdAt: new Date(0).toISOString(),
        createdBy: 'Vault Engine',
        sizeBytes: bytes?.byteLength ?? 0,
        fyKeys: [],
        voucherCount: 0,
        ledgerCount: 0,
        attachmentCount: 0,
      });
    }
  }

  return Array.from(existingMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.fileName.localeCompare(a.fileName)
  );
}

export async function inspectEncryptedArchive(
  archiveBytesOrBlob: Blob | Uint8Array | ArrayBuffer,
  passphraseOrCompanyKey: string
): Promise<AnkeArchiveInspection> {
  const bytes =
    archiveBytesOrBlob instanceof Uint8Array
      ? archiveBytesOrBlob
      : archiveBytesOrBlob instanceof ArrayBuffer
      ? new Uint8Array(archiveBytesOrBlob)
      : new Uint8Array(await archiveBytesOrBlob.arrayBuffer());

  if (!isAnkeBinary(bytes)) {
    throw new Error('Selected file is not a valid encrypted .anke archive.');
  }

  const bundle = await decryptFromAnkeBinary<AnkeFullVaultBundle>(bytes, passphraseOrCompanyKey);
  if (!bundle || bundle.archiveFormat !== 'ANKE_COMPANY_ARCHIVE_V1') {
    throw new Error('Unrecognized encrypted company archive structure.');
  }

  const fyKeys = Object.keys(bundle.vouchersByFy || {}).sort();
  let voucherCount = 0;
  for (const fy of fyKeys) {
    const vf = bundle.vouchersByFy[fy];
    if (Array.isArray(vf?.vouchers)) voucherCount += vf.vouchers.length;
  }

  const inventory = bundle.inventory as AnkeInventoryFile | null;

  return {
    companyId: normalizeCompanyId(bundle.companyId),
    companyName: bundle.company?.name || bundle.companyId,
    exportedAt: bundle.exportedAt,
    schemaVersion: bundle.schemaVersion,
    fyKeys,
    voucherCount,
    ledgerCount: Array.isArray(bundle.masters?.ledgers) ? bundle.masters.ledgers.length : 0,
    stockItemCount: Array.isArray(inventory?.stockItems) ? inventory.stockItems.length : 0,
    editLogCount: Array.isArray(bundle.editLog?.entries) ? bundle.editLog.entries.length : 0,
    sizeBytes: bytes.byteLength,
  };
}

function triggerBrowserBlobDownload(blob: Blob, downloadFileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadFileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportCompanyArchiveDownload(
  companyId: string,
  options: BackupVaultOptions = {}
): Promise<{ fileName: string; blob: Blob; byteLength: number }> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);
  const perm = checkRolePermission(safeId, 'canExportOrRestoreVault', { role });
  if (!perm.allowed) {
    throw new Error(perm.reason);
  }

  const key = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const blob = await vault.exportFullCompanyVault(safeId, key);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const datePart = new Date().toISOString().slice(0, 10);
  const fileName = `Anke_${safeId}_Backup_${datePart}.anke`;

  triggerBrowserBlobDownload(new Blob([toExactBuffer(bytes)], { type: ANKE_BINARY_MIME }), fileName);

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'VAULT_ARCHIVE_EXPORT',
      entityId: safeId,
      action: 'CREATE',
      beforeSnapshot: null,
      afterSnapshot: { fileName, byteLength: bytes.byteLength },
      note: `Exported full encrypted .anke archive (${formatBytesReadable(bytes.byteLength)})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(`Exported encrypted archive "${fileName}".`, 'success', 2000);
  return { fileName, blob, byteLength: bytes.byteLength };
}

/**
 * Safely restores an encrypted `.anke` company archive:
 * 1. Verifies role permission (`canExportOrRestoreVault`).
 * 2. Verifies company vault passcode against `company.anke` when configured.
 * 3. Pre-validates archive integrity & decryption BEFORE mutating live vault partitions.
 * 4. Automatically creates an encrypted `pre_restore_*.anke` safety snapshot first.
 * 5. Restores encrypted partitions and logs an immutable audit entry in `edit_log.anke`.
 */
export async function safeRestoreCompanyVault(
  companyId: string,
  archiveBytesOrBlob: Blob | Uint8Array | ArrayBuffer,
  options: SafeRestoreOptions = {}
): Promise<SafeRestoreResult> {
  const safeId = normalizeCompanyId(options.targetCompanyId || companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canExportOrRestoreVault', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const activeVaultKey = vault.resolveCompanyKey(safeId, options.passphraseOrCompanyKey);
  const activeCompany = await vault.loadVaultPartition<AnkeCompanyFile>(safeId, 'company', {
    passphraseOrCompanyKey: activeVaultKey,
  });

  // Verify company vault passcode whenever a passcode hash is stored on the active company
  const hasPasscodeConfigured = Boolean(
    activeCompany &&
      typeof activeCompany.passcodeHash === 'string' &&
      activeCompany.passcodeHash.trim() &&
      typeof activeCompany.passcodeSalt === 'string' &&
      activeCompany.passcodeSalt.trim()
  );

  if (hasPasscodeConfigured) {
    const entered = String(options.companyPasscode || '').trim();
    if (!entered) {
      const err = 'Enter the Company Vault Passcode to authorize safe archive restoration.';
      showToast(err, 'warning', 2000);
      return { success: false, error: err };
    }
    const ok = await verifyCompanyPasscode(activeCompany, entered);
    if (!ok) {
      const err = 'Incorrect Company Vault Passcode. Restoration cancelled safely.';
      showToast(err, 'error', 2000);
      return { success: false, error: err };
    }
  }

  // Validate archive decryption BEFORE creating snapshot or touching active files
  const archiveDecryptKey =
    options.archivePassphrase?.trim() ||
    options.passphraseOrCompanyKey?.trim() ||
    activeVaultKey;

  let inspection: AnkeArchiveInspection;
  try {
    inspection = await inspectEncryptedArchive(archiveBytesOrBlob, archiveDecryptKey);
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Unable to decrypt .anke archive — verify passcode or archive integrity.';
    showToast(msg, 'error', 2000);
    return { success: false, error: msg };
  }

  // Automatically create a pre-restore safety snapshot of the current active vault
  let preRestoreSnapshot: AnkeVaultSnapshotRecord | null = null;
  if (activeCompany) {
    const safety = await createVaultBackupSnapshot(safeId, {
      vault,
      passphraseOrCompanyKey: activeVaultKey,
      skipCloudSync: options.skipCloudSync,
      userName: options.userName || 'Owner',
      role,
      kind: 'PRE_RESTORE',
      label: `Auto Pre-Restore Safety Snapshot (before restoring ${inspection.exportedAt.slice(0, 10)})`,
    });
    preRestoreSnapshot = safety.record;
  }

  // Perform encrypted partition restoration
  const restored = await vault.importFullCompanyVault(
    archiveBytesOrBlob,
    archiveDecryptKey,
    safeId
  );

  // If archive was encrypted with a different passphrase than activeVaultKey, register it cleanly
  if (archiveDecryptKey !== activeVaultKey) {
    vault.setCompanyVaultKey(safeId, archiveDecryptKey);
  }

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role,
      entityType: 'VAULT_RESTORE',
      entityId: safeId,
      action: 'ALTER',
      beforeSnapshot: preRestoreSnapshot
        ? { preRestoreSafetySnapshot: preRestoreSnapshot.fileName }
        : null,
      afterSnapshot: {
        restoredFiles: restored.restoredFiles,
        archiveExportedAt: inspection.exportedAt,
        voucherCount: inspection.voucherCount,
      },
      note: `Safely restored ${restored.restoredFiles.length} encrypted vault partition(s) after pre-restore safety snapshot`,
    },
    {
      vault,
      passphraseOrCompanyKey: archiveDecryptKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  showToast(
    `Vault restored (${restored.restoredFiles.length} encrypted files). Pre-restore snapshot saved.`,
    'success',
    2000
  );

  return {
    success: true,
    restoredCompanyId: restored.companyId,
    restoredFiles: restored.restoredFiles,
    preRestoreSnapshot,
  };
}

// ============================================================================
// Full-Width Backup Snapshot & Safe Restore Manager Screen (Rules 36, 67, 100)
// ============================================================================

export function renderBackupManagerShellHtml(params: {
  companyId: string;
  companyName: string;
  snapshots: readonly AnkeVaultSnapshotRecord[];
  restoreTargetLabel: string | null;
  restoreInspection: AnkeArchiveInspection | null;
}): string {
  const { companyId, companyName, snapshots, restoreTargetLabel, restoreInspection } = params;
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const dailyCount = snapshots.filter((s) => s.kind === 'DAILY').length;
  const preRestoreCount = snapshots.filter((s) => s.kind === 'PRE_RESTORE').length;
  const latest = snapshots[0] ?? null;

  const restorePanelHtml = restoreTargetLabel
    ? `
      <section class="anke-bkp-restore-panel" data-bkp-restore-panel="1" aria-label="Safe Vault Restore Confirmation">
        <div class="anke-sec-section-head">
          <h2 class="anke-sec-section-title">Safe Restore Verification — ${escapeAnkeHtml(restoreTargetLabel)}</h2>
          <span class="anke-sec-section-note">Passcode verified · Auto pre-restore safety snapshot enabled</span>
        </div>
        ${
          restoreInspection
            ? `
              <div class="anke-bkp-safety-note">
                Archive verified for <strong>${escapeAnkeHtml(restoreInspection.companyName)}</strong>
                (${escapeAnkeHtml(restoreInspection.companyId)}) · Exported ${escapeAnkeHtml(restoreInspection.exportedAt.slice(0, 19).replace('T', ' '))} ·
                ${restoreInspection.ledgerCount} Ledgers · ${restoreInspection.voucherCount} Vouchers · FY: ${escapeAnkeHtml(restoreInspection.fyKeys.join(', ') || 'Default')}
              </div>
            `
            : `
              <div class="anke-bkp-safety-note">
                Restoring this encrypted <code>.anke</code> archive will first save an automatic <strong>Pre-Restore Safety Snapshot</strong> of your current live vault so you can roll back anytime.
              </div>
            `
        }
        <div class="anke-bkp-restore-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-bkp-passcode">Company Vault Passcode / PIN *</label>
            <input
              id="anke-bkp-passcode"
              type="password"
              class="anke-sec-input"
              data-bkp-passcode="1"
              placeholder="Enter company passcode to authorize restore"
              autocomplete="off"
            />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-bkp-archive-key">Archive Encryption Key (optional if same as active vault)</label>
            <input
              id="anke-bkp-archive-key"
              type="password"
              class="anke-sec-input"
              data-bkp-archive-key="1"
              placeholder="Leave blank to use active company vault key"
              autocomplete="off"
            />
          </div>
        </div>
        <div class="anke-audit-query-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-bkp-restore-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-bkp-restore-confirm="1">Verify Passcode &amp; Safe Restore</button>
        </div>
      </section>
    `
    : '';

  return `
    <div class="anke-gov-screen" data-anke-backup-manager="1" data-company-id="${escapeAnkeHtml(safeId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Encrypted .anke Backup Snapshots &amp; Safe Restore</h1>
          <p class="anke-gov-subtitle">
            Manage daily AES-256 encrypted snapshots inside ${escapeAnkeHtml(`${ANKE_DRIVE_ROOT_FOLDER}/${safeId}/snapshots/`)}, export full company archives, or restore with automatic pre-restore protection.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span class="anke-gov-mono">${escapeAnkeHtml(safeId)}</span>
        </div>
      </div>

      <div class="anke-bkp-summary-grid" data-bkp-summary="1">
        <div class="anke-bkp-stat">
          <span class="anke-bkp-stat-label">Total Encrypted Snapshots</span>
          <span class="anke-bkp-stat-value is-maroon" data-bkp-stat="total">${snapshots.length}</span>
        </div>
        <div class="anke-bkp-stat">
          <span class="anke-bkp-stat-label">Daily Rolling Backups</span>
          <span class="anke-bkp-stat-value" data-bkp-stat="daily">${dailyCount}</span>
        </div>
        <div class="anke-bkp-stat">
          <span class="anke-bkp-stat-label">Pre-Restore Safety Points</span>
          <span class="anke-bkp-stat-value" data-bkp-stat="preRestore">${preRestoreCount}</span>
        </div>
        <div class="anke-bkp-stat">
          <span class="anke-bkp-stat-label">Latest Snapshot Size</span>
          <span class="anke-bkp-stat-value" data-bkp-stat="latestSize">${latest ? escapeAnkeHtml(formatBytesReadable(latest.sizeBytes)) : '—'}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-bkp-create-instant="1">Create Instant Snapshot (Ctrl+A)</button>
          <button type="button" class="anke-sec-preset-btn" data-bkp-export-archive="1">Export Full .anke Archive</button>
          <label class="anke-sec-preset-btn" tabindex="0" role="button">
            <span>Restore External .anke File</span>
            <input type="file" class="anke-bkp-hidden-file" data-bkp-upload-archive="1" accept=".anke" />
          </label>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-bkp-inspect-selected="1">Inspect / Restore Selected (Enter)</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-bkp-close="1">Close (Esc)</button>
        </div>
      </div>

      <div data-bkp-restore-host="1">${restorePanelHtml}</div>

      <div class="anke-gov-table-card">
        <div class="anke-gov-vtable-host" data-bkp-vtable-host="1"></div>
      </div>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Backup Snapshot & Safe Restore Manager
 * with `attachUniversalAnkeKeyboard` (`↑`/`↓`, `Enter`, `Ctrl+A`, `Esc`).
 */
export async function openVaultBackupRestoreManager(
  container: HTMLElement,
  options: OpenBackupManagerOptions = {}
): Promise<AnkeBackupManagerHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let snapshots = await listVaultSnapshots(companyId, options);
  let pendingRestoreBytes: Uint8Array | null = null;
  let pendingRestoreLabel: string | null = null;
  let pendingInspection: AnkeArchiveInspection | null = null;
  let processing = false;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Vault Backup',
    screenTitle: 'Encrypted Backup Snapshots & Safe Restore',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'bkp-top-snap', shortcut: 'Ctrl+A', label: 'Instant Snapshot', variant: 'topbar', onClick: () => void handleCreateInstantSnapshot() },
      { id: 'bkp-top-export', label: 'Export .anke', variant: 'topbar', onClick: () => void handleExportArchive() },
      { id: 'bkp-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: renderBackupManagerShellHtml({
      companyId,
      companyName,
      snapshots,
      restoreTargetLabel: null,
      restoreInspection: null,
    }),
    footerLeftHtml: '<span>↑/↓ Navigate Snapshots · Enter Inspect / Restore · Ctrl+A Instant Snapshot · Esc Step Back</span>',
    footerActions: [
      { id: 'bkp-foot-snap', shortcut: 'Ctrl+A', label: 'Instant Snapshot', variant: 'primary', onClick: () => void handleCreateInstantSnapshot() },
      { id: 'bkp-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const vtableHost = mainEl.querySelector<HTMLElement>('[data-bkp-vtable-host="1"]') ?? mainEl;
  const restoreHost = mainEl.querySelector<HTMLElement>('[data-bkp-restore-host="1"]');

  const columns: AnkeVirtualColumn<AnkeVaultSnapshotRecord>[] = [
    {
      key: 'createdAt',
      label: 'Created At',
      renderCell: (row) =>
        `<span class="anke-gov-mono">${escapeAnkeHtml(row.createdAt ? row.createdAt.slice(0, 19).replace('T', ' ') : '—')}</span>`,
    },
    {
      key: 'kind',
      label: 'Type',
      renderCell: (row) =>
        `<span class="anke-bkp-kind is-${row.kind.toLowerCase()}">${escapeAnkeHtml(row.kind.replace('_', ' '))}</span>`,
    },
    {
      key: 'label',
      label: 'Snapshot Description & File',
      renderCell: (row) =>
        `<strong>${escapeAnkeHtml(row.label)}</strong><div class="anke-gov-mono">${escapeAnkeHtml(row.fileName)}</div>`,
    },
    {
      key: 'voucherCount',
      label: 'Records',
      renderCell: (row) =>
        `<span class="anke-gov-mono">${row.ledgerCount} Ldg · ${row.voucherCount} Vch · ${row.attachmentCount} Bills</span>`,
    },
    {
      key: 'sizeBytes',
      label: 'Encrypted Size',
      align: 'right',
      numeric: true,
      renderCell: (row) => `<span class="anke-gov-mono">${escapeAnkeHtml(formatBytesReadable(row.sizeBytes))}</span>`,
    },
  ];

  const table = createVirtualScrollTable<AnkeVaultSnapshotRecord>(vtableHost, {
    items: snapshots,
    columns,
    rowHeight: 42,
    viewportHeight: 340,
    ariaLabel: 'Encrypted Vault Backup Snapshots',
    getRowId: (row) => row.snapshotId,
    emptyTitle: 'No Encrypted Backup Snapshots Yet',
    emptySubtitle: 'Press Ctrl+A to create your first encrypted AES-256 company vault snapshot immediately.',
    onSelectRow: (row) => {
      void openRestorePanelForSnapshot(row);
    },
    onEscape: () => handleEscape(),
  });

  const syncSummaryStats = () => {
    const setStat = (key: string, val: string) => {
      const el = mainEl.querySelector<HTMLElement>(`[data-bkp-stat="${key}"]`);
      if (el) el.textContent = val;
    };
    setStat('total', String(snapshots.length));
    setStat('daily', String(snapshots.filter((s) => s.kind === 'DAILY').length));
    setStat('preRestore', String(snapshots.filter((s) => s.kind === 'PRE_RESTORE').length));
    setStat('latestSize', snapshots[0] ? formatBytesReadable(snapshots[0].sizeBytes) : '—');
  };

  const renderRestorePanel = () => {
    if (!restoreHost) return;
    if (!pendingRestoreBytes || !pendingRestoreLabel) {
      restoreHost.innerHTML = '';
      return;
    }

    const tempHtml = renderBackupManagerShellHtml({
      companyId,
      companyName,
      snapshots,
      restoreTargetLabel: pendingRestoreLabel,
      restoreInspection: pendingInspection,
    });
    const doc = new DOMParser().parseFromString(tempHtml, 'text/html');
    const panel = doc.querySelector('[data-bkp-restore-panel="1"]');
    restoreHost.innerHTML = panel ? panel.outerHTML : '';

    const passcodeInput = restoreHost.querySelector<HTMLInputElement>('[data-bkp-passcode="1"]');
    const archiveKeyInput = restoreHost.querySelector<HTMLInputElement>('[data-bkp-archive-key="1"]');

    const confirmRestore = async () => {
      if (processing || !pendingRestoreBytes) return;
      processing = true;
      try {
        const res = await safeRestoreCompanyVault(companyId, pendingRestoreBytes, {
          ...options,
          companyPasscode: passcodeInput?.value ?? '',
          archivePassphrase: archiveKeyInput?.value?.trim() || undefined,
        });
        if (res.success) {
          pendingRestoreBytes = null;
          pendingRestoreLabel = null;
          pendingInspection = null;
          renderRestorePanel();
          await refresh();
          options.onRestored?.(res);
          table.focus();
        } else {
          passcodeInput?.focus();
        }
      } finally {
        processing = false;
      }
    };

    restoreHost.querySelector<HTMLButtonElement>('[data-bkp-restore-confirm="1"]')?.addEventListener('click', () => {
      void confirmRestore();
    });
    restoreHost.querySelector<HTMLButtonElement>('[data-bkp-restore-cancel="1"]')?.addEventListener('click', () => {
      pendingRestoreBytes = null;
      pendingRestoreLabel = null;
      pendingInspection = null;
      renderRestorePanel();
      table.focus();
    });
    passcodeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void confirmRestore();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        pendingRestoreBytes = null;
        pendingRestoreLabel = null;
        pendingInspection = null;
        renderRestorePanel();
        table.focus();
      }
    });

    passcodeInput?.focus();
  };

  const openRestorePanelForSnapshot = async (row: AnkeVaultSnapshotRecord) => {
    const vault = options.vault ?? ankeVaultEngine;
    const bytes = await vault.loadEncryptedVaultFile(companyId, row.fileName, {
      pullFromDriveIfMissing: true,
    });
    if (!bytes) {
      showToast('Snapshot binary file could not be located in local or cloud vault.', 'warning', 2000);
      return;
    }
    const key = vault.resolveCompanyKey(companyId, options.passphraseOrCompanyKey);
    try {
      pendingInspection = await inspectEncryptedArchive(bytes, key);
    } catch {
      pendingInspection = null;
    }
    pendingRestoreBytes = bytes;
    pendingRestoreLabel = row.label;
    renderRestorePanel();
  };

  const refresh = async () => {
    snapshots = await listVaultSnapshots(companyId, options);
    table.setItems(snapshots, false);
    syncSummaryStats();
  };

  const handleCreateInstantSnapshot = async (): Promise<AnkeVaultSnapshotRecord | null> => {
    if (destroyed || processing) return null;
    processing = true;
    try {
      const created = await createVaultBackupSnapshot(companyId, {
        ...options,
        kind: 'MANUAL',
      });
      showToast(`Instant encrypted snapshot saved (${formatBytesReadable(created.record.sizeBytes)}).`, 'success', 2000);
      await refresh();
      return created.record;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create backup snapshot.', 'warning', 2000);
      return null;
    } finally {
      processing = false;
    }
  };

  const handleExportArchive = async () => {
    if (destroyed || processing) return;
    processing = true;
    try {
      await exportCompanyArchiveDownload(companyId, options);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to export .anke archive.', 'warning', 2000);
    } finally {
      processing = false;
    }
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (pendingRestoreBytes) {
      pendingRestoreBytes = null;
      pendingRestoreLabel = null;
      pendingInspection = null;
      renderRestorePanel();
      table.focus();
      return;
    }
    destroy();
    options.onClose?.();
  };

  mainEl.querySelector<HTMLButtonElement>('[data-bkp-create-instant="1"]')?.addEventListener('click', () => {
    void handleCreateInstantSnapshot();
  });
  mainEl.querySelector<HTMLButtonElement>('[data-bkp-export-archive="1"]')?.addEventListener('click', () => {
    void handleExportArchive();
  });
  mainEl.querySelector<HTMLButtonElement>('[data-bkp-inspect-selected="1"]')?.addEventListener('click', () => {
    const active = table.getActiveItem();
    if (active) void openRestorePanelForSnapshot(active);
  });
  mainEl.querySelector<HTMLButtonElement>('[data-bkp-close="1"]')?.addEventListener('click', () => {
    handleEscape();
  });

  const fileInput = mainEl.querySelector<HTMLInputElement>('[data-bkp-upload-archive="1"]');
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    void (async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isAnkeBinary(bytes)) {
        showToast('Invalid file: select an encrypted Anke Cloud OS (.anke) archive.', 'warning', 2000);
        return;
      }
      const vault = options.vault ?? ankeVaultEngine;
      const key = vault.resolveCompanyKey(companyId, options.passphraseOrCompanyKey);
      try {
        pendingInspection = await inspectEncryptedArchive(bytes, key);
      } catch {
        pendingInspection = null;
      }
      pendingRestoreBytes = bytes;
      pendingRestoreLabel = file.name;
      renderRestorePanel();
    })();
  });

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onSave: () => {
      void handleCreateInstantSnapshot();
    },
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Vault Backup & Safe Restore',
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
    createInstantSnapshot: handleCreateInstantSnapshot,
    getSnapshots: () => [...snapshots],
    destroy,
  };
}
