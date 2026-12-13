/**
 * ANKE CLOUD OS — AES-256 ENCRYPTED `.anke` COMPANY VAULT & CLOUD SYNC ENGINE
 * Enforces Rules 5, 6, 7, 20, 36, 37, 38, 65, 66, 67, and 88 from PROJECT_ARCHITECTURE.md.
 *
 * Security & Storage Guarantees:
 * - Zero plain-text JSON written to IndexedDB, localStorage, backup exports, or Google Drive.
 * - Native Web Crypto API: PBKDF2 (SHA-256, 120,000 iterations) + AES-256-GCM with random
 *   16-byte salt & 12-byte IV per payload and authenticated `ANKE01` magic header (AAD).
 * - Company-wise folder isolation: `Anke_Cloud_OS_Vault/CMP_XXXXX/*.anke`.
 * - Offline-first encrypted local cache + 2-second debounced background Google Drive sync.
 */

// ============================================================================
// Constants & Hardcoded Cloud Identity (Rules 5, 66, 67, 88)
// ============================================================================

export const ANKE_GOOGLE_CLIENT_ID =
  '770901475615-kdn8ellqh5il3gndq4m59chrjd2cr06d.apps.googleusercontent.com';
export const ANKE_CUSTOM_DOMAIN = 'ankeapp.in';
export const ANKE_DRIVE_ROOT_FOLDER = 'Anke_Cloud_OS_Vault';
export const ANKE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const ANKE_BINARY_MAGIC = 'ANKE01';
export const ANKE_BINARY_MIME = 'application/octet-stream';
export const ANKE_VAULT_SCHEMA_VERSION = 1;
export const ANKE_SYNC_DEBOUNCE_MS = 2000;

const MAGIC_BYTES = new Uint8Array([0x41, 0x4e, 0x4b, 0x45, 0x30, 0x31]); // "ANKE01"
const SALT_BYTES = 16;
const IV_BYTES = 12;
const HEADER_BYTES = MAGIC_BYTES.length + SALT_BYTES + IV_BYTES; // 34 bytes
const MIN_CIPHERTEXT_BYTES = 16; // AES-GCM 128-bit auth tag minimum
const PBKDF2_ITERATIONS = 120_000;

const IDB_NAME = 'AnkeCloudOSVaultDB';
const IDB_VERSION = 1;
const STORE_VAULT_FILES = 'vault_files';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_AUTO_DRAFTS = 'auto_drafts';
const LS_PREFIX = 'anke_vault_bin_v1::';

// ============================================================================
// Vault Schema Types (Rules 28, 36, 37, 38, 67)
// ============================================================================

export type AnkeVaultPartitionKind =
  | 'company'
  | 'masters'
  | 'vouchers'
  | 'inventory'
  | 'edit_log'
  | 'gst_2b_ims';

export type AnkeVoucherNumberingMethod =
  | 'Automatic'
  | 'Automatic (Manual Override)'
  | 'Manual'
  | 'Multi-User Auto'
  | 'None';

export type AnkeNumberingRestart = 'Yearly' | 'Monthly' | 'Daily' | 'Never';

export interface AnkeVoucherNumberingConfig {
  method: AnkeVoucherNumberingMethod;
  prefix: string;
  suffix: string;
  startingNumber: number;
  zeroPadWidth: number;
  restartFrequency: AnkeNumberingRestart;
  retainOriginalOnAlter: boolean;
}

export interface AnkeCompanyFeatures {
  enableGst: boolean;
  enableInventory: boolean;
  enableBillByBill: boolean;
  enableCostCenters: boolean;
  enableMultiGodown: boolean;
  enableBatchExpiry: boolean;
  enableTdsTcs: boolean;
  enableMultiCurrency: boolean;
  enableBudgets: boolean;
  enablePayroll: boolean;
}

export interface AnkeCompanyFile {
  schemaVersion: number;
  companyId: string;
  name: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  address?: string;
  fyStart: string;
  fyEnd: string;
  lockDate: string | null;
  features: AnkeCompanyFeatures;
  voucherNumbering: Record<string, AnkeVoucherNumberingConfig>;
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeMastersFile {
  schemaVersion: number;
  companyId: string;
  groups: Record<string, unknown>[];
  ledgers: Record<string, unknown>[];
  costCenters: Record<string, unknown>[];
  taxSlabs: Record<string, unknown>[];
  priceLists: Record<string, unknown>[];
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeVouchersFile {
  schemaVersion: number;
  companyId: string;
  fyKey: string;
  vouchers: Record<string, unknown>[];
  billReferences: Record<string, unknown>[];
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeInventoryFile {
  schemaVersion: number;
  companyId: string;
  stockItems: Record<string, unknown>[];
  godowns: Record<string, unknown>[];
  batches: Record<string, unknown>[];
  boms: Record<string, unknown>[];
  units: Record<string, unknown>[];
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeEditLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  action: 'CREATE' | 'ALTER' | 'CANCEL' | 'DELETE' | 'IMPORT' | 'BACKUP' | 'APPROVE' | 'REJECT';
  entityType: string;
  entityId: string;
  summary: string;
  beforeHash?: string;
  afterHash?: string;
  versionNo?: number;
  chainSeq?: number;
  userName?: string;
  role?: string;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  prevHash?: string;
  entryHash?: string;
  note?: string;
}

export interface AnkeEditLogFile {
  schemaVersion: number;
  companyId: string;
  entries: AnkeEditLogEntry[];
  updatedAt: string;
  [key: string]: unknown;
}

export interface AnkeAutoDraftEnvelope<T = unknown> {
  schemaVersion: number;
  companyId: string;
  voucherType: string;
  savedAt: string;
  data: T;
}

export interface AnkeFullVaultBundle {
  schemaVersion: number;
  archiveFormat: 'ANKE_COMPANY_ARCHIVE_V1';
  companyId: string;
  exportedAt: string;
  company: AnkeCompanyFile | null;
  masters: AnkeMastersFile | null;
  vouchersByFy: Record<string, AnkeVouchersFile>;
  inventory: AnkeInventoryFile | null;
  editLog: AnkeEditLogFile | null;
}

export interface AnkeCompanyVaultPaths {
  companyId: string;
  folderName: string;
  driveFolderPath: string;
  company: string;
  masters: string;
  vouchers: string;
  inventory: string;
  editLog: string;
}

export interface AnkeSyncQueueItem {
  key: string;
  companyId: string;
  fileName: string;
  enqueuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface AnkeSyncStatus {
  state: 'idle' | 'scheduled' | 'syncing' | 'offline' | 'error';
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

// ============================================================================
// Company ID & Financial Year Path Helpers (Rule 67)
// ============================================================================

export function normalizeCompanyId(companyId: string): string {
  const cleaned = String(companyId || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Anke Vault: A valid companyId (e.g. CMP_10001) is required.');
  }
  return cleaned.startsWith('CMP_') ? cleaned : `CMP_${cleaned}`;
}

export function normalizeFyKey(fy?: string): string {
  const raw = String(fy || '').trim();
  if (raw) {
    const full = /^(\d{4})[-_/](\d{2,4})$/.exec(raw);
    if (full) {
      const start = full[1];
      const end = full[2].length === 4 ? full[2].slice(2) : full[2];
      return `${start}_${end}`;
    }
    const short = /^(\d{2})[-_/](\d{2})$/.exec(raw);
    if (short) {
      return `20${short[1]}_${short[2]}`;
    }
  }
  // Default active Indian Financial Year (1 Apr – 31 Mar)
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}_${String((y + 1) % 100).padStart(2, '0')}`;
}

export function getCompanyVaultPaths(companyId: string, fy?: string): AnkeCompanyVaultPaths {
  const normalizedId = normalizeCompanyId(companyId);
  const fyKey = normalizeFyKey(fy);
  return {
    companyId: normalizedId,
    folderName: normalizedId,
    driveFolderPath: `${ANKE_DRIVE_ROOT_FOLDER}/${normalizedId}`,
    company: 'company.anke',
    masters: 'masters.anke',
    vouchers: `vouchers_${fyKey}.anke`,
    inventory: 'inventory.anke',
    editLog: 'edit_log.anke',
  };
}

export function resolveVaultFileName(partition: AnkeVaultPartitionKind, fy?: string): string {
  switch (partition) {
    case 'company':
      return 'company.anke';
    case 'masters':
      return 'masters.anke';
    case 'vouchers':
      return `vouchers_${normalizeFyKey(fy)}.anke`;
    case 'inventory':
      return 'inventory.anke';
    case 'edit_log':
      return 'edit_log.anke';
    case 'gst_2b_ims':
      return `gst_2b_ims_${normalizeFyKey(fy)}.anke`;
  }
}

// ============================================================================
// Web Crypto AES-256-GCM Binary Encryption & Decryption (Rule 67)
// ============================================================================

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('Anke Vault: Web Crypto API (crypto.subtle) is unavailable in this environment.');
  }
  return cryptoObj.subtle;
}

function getRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function toExactArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function deriveAes256Key(
  passphraseOrCompanyKey: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const secret = String(passphraseOrCompanyKey || '');
  if (secret.length < 4) {
    throw new Error('Anke Vault: Encryption key/passphrase must be at least 4 characters.');
  }
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toExactArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Checks whether a binary buffer starts with the valid `ANKE01` header and meets minimum length.
 */
export function isAnkeBinary(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < HEADER_BYTES + MIN_CIPHERTEXT_BYTES) return false;
  for (let i = 0; i < MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== MAGIC_BYTES[i]) return false;
  }
  return true;
}

/**
 * Serializes any JSON-compatible payload and encrypts it into an authenticated AES-256-GCM
 * binary `.anke` frame (`ANKE01` + 16B salt + 12B IV + ciphertext/tag).
 * Zero plain-text JSON is exposed in the returned binary bytes.
 */
export async function encryptToAnkeBinary(
  payload: unknown,
  passphraseOrCompanyKey: string
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const salt = getRandomBytes(SALT_BYTES);
  const iv = getRandomBytes(IV_BYTES);
  const key = await deriveAes256Key(passphraseOrCompanyKey, salt);

  const plaintext = new TextEncoder().encode(JSON.stringify(payload));

  // Authenticate Magic Header + Salt as AAD to reject header tampering
  const aad = new Uint8Array(MAGIC_BYTES.length + SALT_BYTES);
  aad.set(MAGIC_BYTES, 0);
  aad.set(salt, MAGIC_BYTES.length);

  const cipherBuffer = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toExactArrayBuffer(iv),
      additionalData: toExactArrayBuffer(aad),
    },
    key,
    plaintext
  );

  const cipherBytes = new Uint8Array(cipherBuffer);
  const output = new Uint8Array(HEADER_BYTES + cipherBytes.byteLength);
  output.set(MAGIC_BYTES, 0);
  output.set(salt, MAGIC_BYTES.length);
  output.set(iv, MAGIC_BYTES.length + SALT_BYTES);
  output.set(cipherBytes, HEADER_BYTES);
  return output;
}

/**
 * Encrypts a payload into an `.anke` binary `Blob` (`application/octet-stream`).
 */
export async function encryptToAnkeBlob(
  payload: unknown,
  passphraseOrCompanyKey: string
): Promise<Blob> {
  const bytes = await encryptToAnkeBinary(payload, passphraseOrCompanyKey);
  return new Blob([toExactArrayBuffer(bytes)], { type: ANKE_BINARY_MIME });
}

/**
 * Verifies the `ANKE01` binary header, decrypts the AES-256-GCM ciphertext, and returns
 * the parsed object. Throws on wrong key, truncated payload, or tampered bytes.
 */
export async function decryptFromAnkeBinary<T = unknown>(
  buffer: Uint8Array | ArrayBuffer | Blob,
  passphraseOrCompanyKey: string
): Promise<T> {
  let bytes: Uint8Array;
  if (buffer instanceof Uint8Array) {
    bytes = buffer;
  } else if (buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(buffer);
  } else {
    bytes = new Uint8Array(await buffer.arrayBuffer());
  }

  if (!isAnkeBinary(bytes)) {
    throw new Error('Anke Vault: Invalid or corrupted .anke binary header (expected ANKE01).');
  }

  const salt = bytes.slice(MAGIC_BYTES.length, MAGIC_BYTES.length + SALT_BYTES);
  const iv = bytes.slice(MAGIC_BYTES.length + SALT_BYTES, HEADER_BYTES);
  const ciphertext = bytes.slice(HEADER_BYTES);

  const aad = new Uint8Array(MAGIC_BYTES.length + SALT_BYTES);
  aad.set(MAGIC_BYTES, 0);
  aad.set(salt, MAGIC_BYTES.length);

  const subtle = getSubtleCrypto();
  const key = await deriveAes256Key(passphraseOrCompanyKey, salt);

  try {
    const plainBuffer = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(iv),
        additionalData: toExactArrayBuffer(aad),
      },
      key,
      toExactArrayBuffer(ciphertext)
    );
    const jsonText = new TextDecoder().decode(plainBuffer);
    return JSON.parse(jsonText) as T;
  } catch {
    throw new Error('Anke Vault: Decryption failed — invalid vault key or tampered .anke file.');
  }
}

// Chunked Base64 encoding for binary storage fallback when IndexedDB is unavailable
function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(b64: string): Uint8Array {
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

// ============================================================================
// Schema Versioning & Safe Migrations (Rule 38)
// ============================================================================

export const DEFAULT_COMPANY_FEATURES: AnkeCompanyFeatures = {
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
};

export function createDefaultVoucherNumbering(): Record<string, AnkeVoucherNumberingConfig> {
  const base = (prefix: string): AnkeVoucherNumberingConfig => ({
    method: 'Automatic',
    prefix,
    suffix: '',
    startingNumber: 1,
    zeroPadWidth: 4,
    restartFrequency: 'Yearly',
    retainOriginalOnAlter: true,
  });

  return {
    SALES: base('INV/'),
    PURCHASE: base('PUR/'),
    PAYMENT: base('PAY/'),
    RECEIPT: base('REC/'),
    CONTRA: base('CNT/'),
    JOURNAL: base('JRN/'),
    CREDIT_NOTE: base('CN/'),
    DEBIT_NOTE: base('DN/'),
  };
}

/**
 * Safely migrates any vault partition or archive payload to `schemaVersion: 1`
 * with backward-compatible defaults while preserving all existing fields and custom UDFs.
 */
export function migrateVaultSchema<T extends Record<string, unknown>>(
  data: T
): T & { schemaVersion: number } {
  const source: Record<string, unknown> =
    data && typeof data === 'object' ? { ...data } : {};

  const nowIso = new Date().toISOString();
  const currentVersion =
    typeof source.schemaVersion === 'number' && Number.isFinite(source.schemaVersion)
      ? source.schemaVersion
      : 0;

  // Migrate v0 -> v1 safely by partition signature
  if (currentVersion < ANKE_VAULT_SCHEMA_VERSION) {
    if ('fyStart' in source || 'features' in source || 'voucherNumbering' in source) {
      const existingFeatures =
        source.features && typeof source.features === 'object'
          ? (source.features as Partial<AnkeCompanyFeatures>)
          : {};
      source.features = { ...DEFAULT_COMPANY_FEATURES, ...existingFeatures };

      const existingNumbering =
        source.voucherNumbering && typeof source.voucherNumbering === 'object'
          ? (source.voucherNumbering as Record<string, AnkeVoucherNumberingConfig>)
          : {};
      source.voucherNumbering = {
        ...createDefaultVoucherNumbering(),
        ...existingNumbering,
      };

      const fyKey = normalizeFyKey();
      const startYear = Number(fyKey.split('_')[0]);
      if (!source.fyStart) source.fyStart = `${startYear}-04-01`;
      if (!source.fyEnd) source.fyEnd = `${startYear + 1}-03-31`;
      if (source.lockDate === undefined) source.lockDate = null;
    }

    if ('ledgers' in source || 'groups' in source) {
      if (!Array.isArray(source.groups)) source.groups = [];
      if (!Array.isArray(source.ledgers)) source.ledgers = [];
      if (!Array.isArray(source.costCenters)) source.costCenters = [];
      if (!Array.isArray(source.taxSlabs)) source.taxSlabs = [];
      if (!Array.isArray(source.priceLists)) source.priceLists = [];
    }

    if ('vouchers' in source || 'billReferences' in source) {
      if (!Array.isArray(source.vouchers)) source.vouchers = [];
      if (!Array.isArray(source.billReferences)) source.billReferences = [];
      if (!source.fyKey) source.fyKey = normalizeFyKey();
    }

    if ('stockItems' in source || 'godowns' in source || 'batches' in source) {
      if (!Array.isArray(source.stockItems)) source.stockItems = [];
      if (!Array.isArray(source.godowns)) source.godowns = [];
      if (!Array.isArray(source.batches)) source.batches = [];
      if (!Array.isArray(source.boms)) source.boms = [];
      if (!Array.isArray(source.units)) source.units = [];
    }

    if ('entries' in source && !('vouchers' in source)) {
      if (!Array.isArray(source.entries)) source.entries = [];
    }
  }

  if (!source.updatedAt && source.archiveFormat !== 'ANKE_COMPANY_ARCHIVE_V1') {
    source.updatedAt = nowIso;
  }

  source.schemaVersion = Math.max(currentVersion, ANKE_VAULT_SCHEMA_VERSION);
  return source as T & { schemaVersion: number };
}

// ============================================================================
// Encrypted Offline Local Store (IndexedDB + localStorage + Memory Fallback)
// ============================================================================

class AnkeEncryptedLocalStore {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryVault = new Map<string, Uint8Array>();
  private memoryDrafts = new Map<string, Uint8Array>();
  private memoryQueue = new Map<string, AnkeSyncQueueItem>();

  private hasIndexedDb(): boolean {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  private hasLocalStorage(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch {
      return false;
    }
  }

  private async openDb(): Promise<IDBDatabase | null> {
    if (!this.hasIndexedDb()) return null;
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_VAULT_FILES)) {
            db.createObjectStore(STORE_VAULT_FILES);
          }
          if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
            db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(STORE_AUTO_DRAFTS)) {
            db.createObjectStore(STORE_AUTO_DRAFTS);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  private lsKey(store: string, key: string): string {
    return `${LS_PREFIX}${store}::${key}`;
  }

  async putBinary(storeName: string, key: string, bytes: Uint8Array): Promise<void> {
    if (storeName === STORE_AUTO_DRAFTS) {
      this.memoryDrafts.set(key, bytes);
    } else {
      this.memoryVault.set(key, bytes);
    }

    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(bytes, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    }

    if (this.hasLocalStorage()) {
      try {
        // Stores ONLY encrypted .anke binary bytes (base64-encoded), never plain-text JSON
        localStorage.setItem(this.lsKey(storeName, key), uint8ToBase64(bytes));
      } catch {
        // Quota exceeded; memory mirror remains active
      }
    }
  }

  async getBinary(storeName: string, key: string): Promise<Uint8Array | null> {
    const db = await this.openDb();
    if (db) {
      const fromDb = await new Promise<Uint8Array | null>((resolve) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => {
          const val = req.result;
          if (val instanceof Uint8Array) resolve(val);
          else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
          else resolve(null);
        };
        req.onerror = () => resolve(null);
      });
      if (fromDb) return fromDb;
    }

    if (this.hasLocalStorage()) {
      try {
        const b64 = localStorage.getItem(this.lsKey(storeName, key));
        if (b64) return base64ToUint8(b64);
      } catch {
        // Ignore storage read failure
      }
    }

    const mem = storeName === STORE_AUTO_DRAFTS ? this.memoryDrafts : this.memoryVault;
    return mem.get(key) || null;
  }

  async deleteBinary(storeName: string, key: string): Promise<void> {
    if (storeName === STORE_AUTO_DRAFTS) {
      this.memoryDrafts.delete(key);
    } else {
      this.memoryVault.delete(key);
    }

    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    if (this.hasLocalStorage()) {
      try {
        localStorage.removeItem(this.lsKey(storeName, key));
      } catch {
        // Ignore
      }
    }
  }

  async listKeysByPrefix(storeName: string, prefix: string): Promise<string[]> {
    const keys = new Set<string>();
    const db = await this.openDb();
    if (db) {
      const idbKeys = await new Promise<string[]>((resolve) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAllKeys();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? req.result.map(String) : [];
          resolve(list.filter((k) => k.startsWith(prefix)));
        };
        req.onerror = () => resolve([]);
      });
      for (const k of idbKeys) keys.add(k);
    }

    if (this.hasLocalStorage()) {
      const fullPrefix = this.lsKey(storeName, prefix);
      const stripPrefix = this.lsKey(storeName, '');
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith(fullPrefix)) {
            keys.add(k.slice(stripPrefix.length));
          }
        }
      } catch {
        // Ignore
      }
    }

    const mem = storeName === STORE_AUTO_DRAFTS ? this.memoryDrafts : this.memoryVault;
    for (const k of mem.keys()) {
      if (k.startsWith(prefix)) keys.add(k);
    }

    return Array.from(keys).sort();
  }

  async putQueueItem(item: AnkeSyncQueueItem): Promise<void> {
    this.memoryQueue.set(item.key, item);
    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
        tx.objectStore(STORE_SYNC_QUEUE).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  }

  async removeQueueItem(key: string): Promise<void> {
    this.memoryQueue.delete(key);
    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
        tx.objectStore(STORE_SYNC_QUEUE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  }

  async getAllQueueItems(): Promise<AnkeSyncQueueItem[]> {
    const db = await this.openDb();
    if (db) {
      const items = await new Promise<AnkeSyncQueueItem[]>((resolve) => {
        const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_SYNC_QUEUE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
      if (items.length > 0) {
        for (const it of items) this.memoryQueue.set(it.key, it);
        return items;
      }
    }
    return Array.from(this.memoryQueue.values());
  }
}

// ============================================================================
// Google Drive Vault Transport (Rules 5, 67, 88 — `drive.file` Scope)
// ============================================================================

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

class AnkeGoogleDriveVaultClient {
  private folderIdCache = new Map<string, string>();
  private fileIdCache = new Map<string, string>();

  clearCaches(): void {
    this.folderIdCache.clear();
    this.fileIdCache.clear();
  }

  private async findItemId(
    token: string,
    name: string,
    parentId: string | null,
    mimeType?: string
  ): Promise<string | null> {
    const clauses = [
      `name = '${escapeDriveQueryValue(name)}'`,
      'trashed = false',
    ];
    if (parentId) {
      clauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
    }
    if (mimeType) {
      clauses.push(`mimeType = '${escapeDriveQueryValue(mimeType)}'`);
    }

    const url =
      `https://www.googleapis.com/drive/v3/files?fields=files(id,name)&spaces=drive&q=` +
      encodeURIComponent(clauses.join(' and '));

    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Google Drive lookup failed (${res.status})`);
    }
    const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
    return json.files?.[0]?.id || null;
  }

  async ensureFolder(
    token: string,
    name: string,
    parentId: string | null
  ): Promise<string> {
    const cacheKey = `${parentId || 'ROOT'}::${name}`;
    const cached = this.folderIdCache.get(cacheKey);
    if (cached) return cached;

    const folderMime = 'application/vnd.google-apps.folder';
    const existingId = await this.findItemId(token, name, parentId, folderMime);
    if (existingId) {
      this.folderIdCache.set(cacheKey, existingId);
      return existingId;
    }

    const metadata: Record<string, unknown> = {
      name,
      mimeType: folderMime,
    };
    if (parentId) metadata.parents = [parentId];

    const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    });

    if (!res.ok) {
      throw new Error(`Google Drive folder creation failed (${res.status})`);
    }
    const created = (await res.json()) as { id: string };
    this.folderIdCache.set(cacheKey, created.id);
    return created.id;
  }

  async ensureCompanyFolder(token: string, companyId: string): Promise<string> {
    const rootId = await this.ensureFolder(token, ANKE_DRIVE_ROOT_FOLDER, null);
    return this.ensureFolder(token, normalizeCompanyId(companyId), rootId);
  }

  async uploadAnkeBinary(
    token: string,
    companyId: string,
    fileName: string,
    binary: Uint8Array
  ): Promise<string> {
    const normalizedId = normalizeCompanyId(companyId);
    let parentId = await this.ensureCompanyFolder(token, normalizedId);
    let targetName = fileName;

    // Support nested subfolder paths like "snapshots/backup_2026_12_05.anke"
    if (fileName.includes('/')) {
      const segments = fileName.split('/').filter(Boolean);
      targetName = segments.pop() || fileName;
      for (const seg of segments) {
        parentId = await this.ensureFolder(token, seg, parentId);
      }
    }

    const cacheKey = `${parentId}::${targetName}`;
    let existingFileId: string | null = this.fileIdCache.get(cacheKey) || null;
    if (!existingFileId) {
      existingFileId = await this.findItemId(token, targetName, parentId);
    }

    const boundary = `anke_vault_boundary_${Date.now()}`;
    const metadata = existingFileId
      ? { name: targetName, mimeType: ANKE_BINARY_MIME }
      : { name: targetName, parents: [parentId], mimeType: ANKE_BINARY_MIME };

    const enc = new TextEncoder();
    const headPart = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\nContent-Type: ${ANKE_BINARY_MIME}\r\n\r\n`
    );
    const tailPart = enc.encode(`\r\n--${boundary}--`);

    const multipartBody = new Uint8Array(
      headPart.byteLength + binary.byteLength + tailPart.byteLength
    );
    multipartBody.set(headPart, 0);
    multipartBody.set(binary, headPart.byteLength);
    multipartBody.set(tailPart, headPart.byteLength + binary.byteLength);

    const endpoint = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

    const res = await fetch(endpoint, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: toExactArrayBuffer(multipartBody),
    });

    if (!res.ok) {
      throw new Error(`Google Drive upload failed for ${targetName} (${res.status})`);
    }
    const uploaded = (await res.json()) as { id: string };
    this.fileIdCache.set(cacheKey, uploaded.id);
    return uploaded.id;
  }

  async downloadAnkeBinary(
    token: string,
    companyId: string,
    fileName: string
  ): Promise<Uint8Array | null> {
    let parentId = await this.ensureCompanyFolder(token, normalizeCompanyId(companyId));
    let targetName = fileName;

    if (fileName.includes('/')) {
      const segments = fileName.split('/').filter(Boolean);
      targetName = segments.pop() || fileName;
      for (const seg of segments) {
        const subId = await this.findItemId(
          token,
          seg,
          parentId,
          'application/vnd.google-apps.folder'
        );
        if (!subId) return null;
        parentId = subId;
      }
    }

    const fileId = await this.findItemId(token, targetName, parentId);
    if (!fileId) return null;

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) {
      throw new Error(`Google Drive download failed for ${fileName} (${res.status})`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
}

// ============================================================================
// Centralized Anke Vault Engine (Offline Queue + 2s Debounced Sync)
// ============================================================================

export class AnkeVaultEngine {
  private readonly store = new AnkeEncryptedLocalStore();
  private readonly drive = new AnkeGoogleDriveVaultClient();
  private readonly companyKeys = new Map<string, string>();
  private readonly listeners = new Set<(status: AnkeSyncStatus) => void>();

  private accessToken: string | null = null;
  private accessTokenProvider: (() => string | null | Promise<string | null>) | null = null;
  private activeCompanyId: string | null = null;
  private syncDebounceMs: number = ANKE_SYNC_DEBOUNCE_MS;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;

  private status: AnkeSyncStatus = {
    state: 'idle',
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
  };

  constructor() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', () => {
        void this.flushSyncQueueNow();
      });
    }
  }

  // --------------------------------------------------------------------------
  // Key & OAuth Token Management
  // --------------------------------------------------------------------------

  setCompanyVaultKey(companyId: string, passphraseOrKey: string): void {
    const id = normalizeCompanyId(companyId);
    this.activeCompanyId = id;
    this.companyKeys.set(id, passphraseOrKey);
  }

  resolveCompanyKey(companyId: string, explicitKey?: string): string {
    const id = normalizeCompanyId(companyId);
    this.activeCompanyId = id;
    if (explicitKey && explicitKey.length >= 4) return explicitKey;
    const registered = this.companyKeys.get(id);
    if (registered) return registered;
    // Deterministic company-scoped vault key when user has not set a custom passphrase
    return `ANKE_CLOUD_OS::${ANKE_CUSTOM_DOMAIN}::${id}::VAULT_V1`;
  }

  setSyncDebounceMs(ms: number): number {
    const allowed = [1000, 2000, 5000];
    this.syncDebounceMs = allowed.includes(ms) ? ms : ANKE_SYNC_DEBOUNCE_MS;
    return this.syncDebounceMs;
  }

  getSyncDebounceMs(): number {
    return this.syncDebounceMs;
  }

  cancelPendingTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
    if (!token) this.drive.clearCaches();
    if (token) {
      this.scheduleDebouncedSync();
    }
  }

  setAccessTokenProvider(provider: () => string | null | Promise<string | null>): void {
    this.accessTokenProvider = provider;
  }

  private async getActiveToken(): Promise<string | null> {
    if (this.accessTokenProvider) {
      const provided = await this.accessTokenProvider();
      if (provided) return provided;
    }
    return this.accessToken;
  }

  getSyncStatus(): AnkeSyncStatus {
    return { ...this.status };
  }

  onSyncStatusChange(listener: (status: AnkeSyncStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSyncStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateStatus(patch: Partial<AnkeSyncStatus>): void {
    this.status = { ...this.status, ...patch };
    const snap = this.getSyncStatus();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private vaultStorageKey(companyId: string, fileName: string): string {
    return `${normalizeCompanyId(companyId)}/${fileName}`;
  }

  private draftStorageKey(companyId: string, voucherType: string): string {
    const cleanType = String(voucherType || 'VOUCHER')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_');
    return `${normalizeCompanyId(companyId)}/draft_${cleanType}.anke`;
  }

  // --------------------------------------------------------------------------
  // Company-Wise Partition Read & Write (Rules 20, 38, 67, 88)
  // --------------------------------------------------------------------------

  async saveVaultPartition<T extends Record<string, unknown>>(
    companyId: string,
    partition: AnkeVaultPartitionKind,
    payload: T,
    options?: { fy?: string; passphraseOrCompanyKey?: string; skipCloudSync?: boolean }
  ): Promise<Uint8Array> {
    const normalizedId = normalizeCompanyId(companyId);
    const fileName = resolveVaultFileName(partition, options?.fy);
    const key = this.resolveCompanyKey(normalizedId, options?.passphraseOrCompanyKey);
    const migrated = migrateVaultSchema({ ...payload, companyId: normalizedId });

    const encrypted = await encryptToAnkeBinary(migrated, key);
    const storageKey = this.vaultStorageKey(normalizedId, fileName);

    // Offline-first write into encrypted local cache
    await this.store.putBinary(STORE_VAULT_FILES, storageKey, encrypted);

    if (!options?.skipCloudSync) {
      await this.enqueueCloudSync(normalizedId, fileName, storageKey);
    }

    return encrypted;
  }

  async loadVaultPartition<T extends Record<string, unknown>>(
    companyId: string,
    partition: AnkeVaultPartitionKind,
    options?: { fy?: string; passphraseOrCompanyKey?: string; pullFromDriveIfMissing?: boolean }
  ): Promise<(T & { schemaVersion: number }) | null> {
    const normalizedId = normalizeCompanyId(companyId);
    const fileName = resolveVaultFileName(partition, options?.fy);
    const key = this.resolveCompanyKey(normalizedId, options?.passphraseOrCompanyKey);
    const storageKey = this.vaultStorageKey(normalizedId, fileName);

    let encrypted = await this.store.getBinary(STORE_VAULT_FILES, storageKey);

    if (!encrypted && options?.pullFromDriveIfMissing) {
      const token = await this.getActiveToken();
      if (token) {
        const remoteBytes = await this.drive.downloadAnkeBinary(token, normalizedId, fileName);
        if (remoteBytes) {
          await this.store.putBinary(STORE_VAULT_FILES, storageKey, remoteBytes);
          encrypted = remoteBytes;
        }
      }
    }

    if (!encrypted) return null;
    const decrypted = await decryptFromAnkeBinary<T>(encrypted, key);
    return migrateVaultSchema(decrypted);
  }

  // --------------------------------------------------------------------------
  // 2-Second Debounced Google Drive Sync & Offline Queue (Rules 5, 20, 88)
  // --------------------------------------------------------------------------

  private async enqueueCloudSync(
    companyId: string,
    fileName: string,
    storageKey: string
  ): Promise<void> {
    await this.store.putQueueItem({
      key: storageKey,
      companyId,
      fileName,
      enqueuedAt: new Date().toISOString(),
      attempts: 0,
    });
    const pending = await this.store.getAllQueueItems();
    this.updateStatus({
      state: this.isOffline() ? 'offline' : 'scheduled',
      pendingCount: pending.length,
    });
    this.scheduleDebouncedSync();
  }

  private isOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  scheduleDebouncedSync(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flushSyncQueueNow();
    }, this.syncDebounceMs);
  }

  async flushSyncQueueNow(): Promise<{ synced: number; remaining: number }> {
    if (this.flushing) {
      const pending = await this.store.getAllQueueItems();
      return { synced: 0, remaining: pending.length };
    }

    const queue = await this.store.getAllQueueItems();
    if (queue.length === 0) {
      this.updateStatus({ state: 'idle', pendingCount: 0 });
      return { synced: 0, remaining: 0 };
    }

    if (this.isOffline()) {
      this.updateStatus({ state: 'offline', pendingCount: queue.length });
      return { synced: 0, remaining: queue.length };
    }

    const token = await this.getActiveToken();
    if (!token) {
      this.updateStatus({ state: 'offline', pendingCount: queue.length });
      return { synced: 0, remaining: queue.length };
    }

    this.flushing = true;
    this.updateStatus({ state: 'syncing', pendingCount: queue.length, lastError: null });

    let synced = 0;
    let lastError: string | null = null;

    try {
      for (const item of queue) {
        const bytes = await this.store.getBinary(STORE_VAULT_FILES, item.key);
        if (!bytes) {
          await this.store.removeQueueItem(item.key);
          continue;
        }
        try {
          await this.drive.uploadAnkeBinary(token, item.companyId, item.fileName, bytes);
          await this.store.removeQueueItem(item.key);
          synced += 1;
        } catch (err) {
          lastError = err instanceof Error ? err.message : 'Google Drive sync error';
          await this.store.putQueueItem({
            ...item,
            attempts: item.attempts + 1,
            lastError,
          });
        }
      }
    } finally {
      this.flushing = false;
    }

    const remainingQueue = await this.store.getAllQueueItems();
    if (remainingQueue.length === 0) {
      this.updateStatus({
        state: 'idle',
        pendingCount: 0,
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
    } else {
      this.updateStatus({
        state: lastError ? 'error' : 'offline',
        pendingCount: remainingQueue.length,
        lastError,
      });
      this.scheduleRetry(remainingQueue);
    }

    return { synced, remaining: remainingQueue.length };
  }

  private scheduleRetry(remainingQueue: AnkeSyncQueueItem[]): void {
    if (this.retryTimer || remainingQueue.length === 0) return;
    const maxAttempts = remainingQueue.reduce((m, it) => Math.max(m, it.attempts), 1);
    if (maxAttempts > 5) return;
    const backoffMs = Math.min(30_000, ANKE_SYNC_DEBOUNCE_MS * Math.pow(2, maxAttempts));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flushSyncQueueNow();
    }, backoffMs);
  }

  // --------------------------------------------------------------------------
  // Crash-Recovery Encrypted Auto-Draft (Rule 37)
  // --------------------------------------------------------------------------

  async saveEncryptedAutoDraft<T>(
    companyId: string,
    voucherType: string,
    draftData: T,
    passphraseOrCompanyKey?: string
  ): Promise<void> {
    const normalizedId = normalizeCompanyId(companyId);
    const key = this.resolveCompanyKey(normalizedId, passphraseOrCompanyKey);
    const envelope: AnkeAutoDraftEnvelope<T> = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: normalizedId,
      voucherType: String(voucherType || 'VOUCHER').toUpperCase(),
      savedAt: new Date().toISOString(),
      data: draftData,
    };
    const encrypted = await encryptToAnkeBinary(envelope, key);
    await this.store.putBinary(
      STORE_AUTO_DRAFTS,
      this.draftStorageKey(normalizedId, voucherType),
      encrypted
    );
  }

  async recoverAutoDraft<T = unknown>(
    companyId: string,
    voucherType: string,
    passphraseOrCompanyKey?: string
  ): Promise<AnkeAutoDraftEnvelope<T> | null> {
    const normalizedId = normalizeCompanyId(companyId);
    const key = this.resolveCompanyKey(normalizedId, passphraseOrCompanyKey);
    const storageKey = this.draftStorageKey(normalizedId, voucherType);
    const encrypted = await this.store.getBinary(STORE_AUTO_DRAFTS, storageKey);
    if (!encrypted) return null;

    try {
      const envelope = await decryptFromAnkeBinary<AnkeAutoDraftEnvelope<T>>(encrypted, key);
      if (!envelope || typeof envelope !== 'object' || !('data' in envelope)) {
        return null;
      }
      return envelope;
    } catch {
      return null;
    }
  }

  async clearAutoDraft(companyId: string, voucherType: string): Promise<void> {
    const normalizedId = normalizeCompanyId(companyId);
    await this.store.deleteBinary(
      STORE_AUTO_DRAFTS,
      this.draftStorageKey(normalizedId, voucherType)
    );
  }

  // --------------------------------------------------------------------------
  // Full Company Encrypted Vault Export, Import & Daily Snapshots (Rule 36)
  // --------------------------------------------------------------------------

  async exportFullCompanyVault(
    companyId: string,
    passphraseOrCompanyKey?: string
  ): Promise<Blob> {
    const normalizedId = normalizeCompanyId(companyId);
    const key = this.resolveCompanyKey(normalizedId, passphraseOrCompanyKey);
    const prefix = `${normalizedId}/`;
    const allKeys = await this.store.listKeysByPrefix(STORE_VAULT_FILES, prefix);

    const company = await this.loadVaultPartition<AnkeCompanyFile>(normalizedId, 'company', {
      passphraseOrCompanyKey: key,
    });
    const masters = await this.loadVaultPartition<AnkeMastersFile>(normalizedId, 'masters', {
      passphraseOrCompanyKey: key,
    });
    const inventory = await this.loadVaultPartition<AnkeInventoryFile>(normalizedId, 'inventory', {
      passphraseOrCompanyKey: key,
    });
    const editLog = await this.loadVaultPartition<AnkeEditLogFile>(normalizedId, 'edit_log', {
      passphraseOrCompanyKey: key,
    });

    const vouchersByFy: Record<string, AnkeVouchersFile> = {};
    for (const fullKey of allKeys) {
      const fileName = fullKey.slice(prefix.length);
      const match = /^vouchers_(\d{4}_\d{2})\.anke$/.exec(fileName);
      if (!match) continue;
      const fyKey = match[1];
      const vch = await this.loadVaultPartition<AnkeVouchersFile>(normalizedId, 'vouchers', {
        fy: fyKey,
        passphraseOrCompanyKey: key,
      });
      if (vch) vouchersByFy[fyKey] = vch;
    }

    const bundle: AnkeFullVaultBundle = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      archiveFormat: 'ANKE_COMPANY_ARCHIVE_V1',
      companyId: normalizedId,
      exportedAt: new Date().toISOString(),
      company,
      masters,
      vouchersByFy,
      inventory,
      editLog,
    };

    return encryptToAnkeBlob(bundle, key);
  }

  async importFullCompanyVault(
    ankeArchiveBlob: Blob | Uint8Array | ArrayBuffer,
    passphraseOrCompanyKey?: string,
    targetCompanyId?: string
  ): Promise<{ companyId: string; restoredFiles: string[] }> {
    const fallbackCompany = targetCompanyId || this.activeCompanyId;
    const decryptionKey =
      passphraseOrCompanyKey ||
      (fallbackCompany ? this.resolveCompanyKey(fallbackCompany) : '');

    if (!decryptionKey) {
      throw new Error(
        'Anke Vault: Provide passphraseOrCompanyKey or register an active company key before importing an archive.'
      );
    }

    const rawBundle = await decryptFromAnkeBinary<AnkeFullVaultBundle>(
      ankeArchiveBlob,
      decryptionKey
    );

    if (
      !rawBundle ||
      typeof rawBundle !== 'object' ||
      rawBundle.archiveFormat !== 'ANKE_COMPANY_ARCHIVE_V1'
    ) {
      throw new Error('Anke Vault: Unrecognized encrypted company archive format.');
    }

    const companyId = normalizeCompanyId(targetCompanyId || rawBundle.companyId);
    const writeKey = this.resolveCompanyKey(companyId, passphraseOrCompanyKey);
    const restoredFiles: string[] = [];

    if (rawBundle.company) {
      await this.saveVaultPartition(companyId, 'company', rawBundle.company, {
        passphraseOrCompanyKey: writeKey,
      });
      restoredFiles.push('company.anke');
    }
    if (rawBundle.masters) {
      await this.saveVaultPartition(companyId, 'masters', rawBundle.masters, {
        passphraseOrCompanyKey: writeKey,
      });
      restoredFiles.push('masters.anke');
    }
    if (rawBundle.inventory) {
      await this.saveVaultPartition(companyId, 'inventory', rawBundle.inventory, {
        passphraseOrCompanyKey: writeKey,
      });
      restoredFiles.push('inventory.anke');
    }
    if (rawBundle.editLog) {
      await this.saveVaultPartition(companyId, 'edit_log', rawBundle.editLog, {
        passphraseOrCompanyKey: writeKey,
      });
      restoredFiles.push('edit_log.anke');
    }

    const fyMap = rawBundle.vouchersByFy || {};
    for (const [fyKey, vchFile] of Object.entries(fyMap)) {
      if (!vchFile) continue;
      await this.saveVaultPartition(companyId, 'vouchers', vchFile, {
        fy: fyKey,
        passphraseOrCompanyKey: writeKey,
      });
      restoredFiles.push(`vouchers_${normalizeFyKey(fyKey)}.anke`);
    }

    return { companyId, restoredFiles };
  }

  async createDailyBackupSnapshot(
    companyId: string,
    passphraseOrCompanyKey?: string
  ): Promise<{ fileName: string; blob: Blob }> {
    const normalizedId = normalizeCompanyId(companyId);
    const blob = await this.exportFullCompanyVault(normalizedId, passphraseOrCompanyKey);
    const now = new Date();
    const dateStamp = `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}_${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const fileName = `snapshots/backup_${dateStamp}.anke`;
    const storageKey = this.vaultStorageKey(normalizedId, fileName);
    const bytes = new Uint8Array(await blob.arrayBuffer());

    await this.store.putBinary(STORE_VAULT_FILES, storageKey, bytes);
    await this.enqueueCloudSync(normalizedId, fileName, storageKey);
    return { fileName, blob };
  }

  // --------------------------------------------------------------------------
  // Confined Subfolder Encrypted Binary Files (`attachments/` & `snapshots/`)
  // --------------------------------------------------------------------------

  private sanitizeScopedRelativeAnkePath(relativePath: string): string {
    const clean = String(relativePath || '')
      .trim()
      .replace(/\\/g, '/');
    if (
      !clean ||
      clean.startsWith('/') ||
      clean.includes('..') ||
      !/^(attachments|snapshots)\/[A-Za-z0-9._-]+\.anke$/.test(clean)
    ) {
      throw new Error(
        'Anke Vault: Scoped binary path must stay inside attachments/*.anke or snapshots/*.anke.'
      );
    }
    return clean;
  }

  async saveEncryptedVaultFile(
    companyId: string,
    relativePath: string,
    encryptedBytes: Uint8Array,
    options?: { skipCloudSync?: boolean }
  ): Promise<{ storageKey: string; drivePath: string; byteLength: number }> {
    const normalizedId = normalizeCompanyId(companyId);
    const safeRel = this.sanitizeScopedRelativeAnkePath(relativePath);
    if (!isAnkeBinary(encryptedBytes)) {
      throw new Error('Anke Vault: Refusing to store unencrypted bytes — expected ANKE01 binary frame.');
    }
    const storageKey = this.vaultStorageKey(normalizedId, safeRel);
    await this.store.putBinary(STORE_VAULT_FILES, storageKey, encryptedBytes);
    if (!options?.skipCloudSync) {
      await this.enqueueCloudSync(normalizedId, safeRel, storageKey);
    }
    return {
      storageKey,
      drivePath: `${ANKE_DRIVE_ROOT_FOLDER}/${normalizedId}/${safeRel}`,
      byteLength: encryptedBytes.byteLength,
    };
  }

  async loadEncryptedVaultFile(
    companyId: string,
    relativePath: string,
    options?: { pullFromDriveIfMissing?: boolean }
  ): Promise<Uint8Array | null> {
    const normalizedId = normalizeCompanyId(companyId);
    const safeRel = this.sanitizeScopedRelativeAnkePath(relativePath);
    const storageKey = this.vaultStorageKey(normalizedId, safeRel);
    let encrypted = await this.store.getBinary(STORE_VAULT_FILES, storageKey);

    if (!encrypted && options?.pullFromDriveIfMissing) {
      const token = await this.getActiveToken();
      if (token) {
        const remoteBytes = await this.drive.downloadAnkeBinary(token, normalizedId, safeRel);
        if (remoteBytes && isAnkeBinary(remoteBytes)) {
          await this.store.putBinary(STORE_VAULT_FILES, storageKey, remoteBytes);
          encrypted = remoteBytes;
        }
      }
    }
    return encrypted;
  }

  async listEncryptedVaultFiles(
    companyId: string,
    folder: 'attachments' | 'snapshots'
  ): Promise<string[]> {
    const normalizedId = normalizeCompanyId(companyId);
    const companyPrefix = `${normalizedId}/`;
    const folderPrefix = `${companyPrefix}${folder}/`;
    const keys = await this.store.listKeysByPrefix(STORE_VAULT_FILES, folderPrefix);
    return keys
      .map((k) => k.slice(companyPrefix.length))
      .filter((rel) => rel.endsWith('.anke'))
      .sort();
  }

  async deleteEncryptedVaultFile(companyId: string, relativePath: string): Promise<void> {
    const normalizedId = normalizeCompanyId(companyId);
    const safeRel = this.sanitizeScopedRelativeAnkePath(relativePath);
    const storageKey = this.vaultStorageKey(normalizedId, safeRel);
    await this.store.deleteBinary(STORE_VAULT_FILES, storageKey);
    await this.store.removeQueueItem(storageKey);
  }

  /**
   * Lists all unique company IDs currently persisted in encrypted local vault storage.
   */
  async listLocalCompanyIds(): Promise<string[]> {
    const keys = await this.store.listKeysByPrefix(STORE_VAULT_FILES, '');
    const ids = new Set<string>();
    for (const fullKey of keys) {
      const slashIdx = fullKey.indexOf('/');
      if (slashIdx > 0) {
        const prefix = fullKey.slice(0, slashIdx);
        if (prefix.startsWith('CMP_')) {
          ids.add(prefix);
        }
      }
    }
    return Array.from(ids).sort();
  }

  /**
   * Lists all financial-year voucher partition keys (`YYYY_YY`) currently stored locally
   * for `companyId` (e.g., `['2025_26', '2026_27']`), sorted chronologically ascending.
   */
  async listCompanyFyPartitions(companyId: string): Promise<string[]> {
    const normalizedId = normalizeCompanyId(companyId);
    const prefix = `${normalizedId}/`;
    const keys = await this.store.listKeysByPrefix(STORE_VAULT_FILES, prefix);
    const fyKeys = new Set<string>();
    for (const fullKey of keys) {
      const fileName = fullKey.slice(prefix.length);
      const match = /^vouchers_(\d{4}_\d{2})\.anke$/.exec(fileName);
      if (match) {
        fyKeys.add(match[1]);
      }
    }
    return Array.from(fyKeys).sort();
  }

  /**
   * Removes all locally stored encrypted `.anke` partitions, drafts, and queued uploads
   * for a company folder. Callers MUST verify company passcode and export a snapshot first
   * (Rules 11 & 36).
   */
  async deleteCompanyVaultLocal(companyId: string): Promise<number> {
    const normalizedId = normalizeCompanyId(companyId);
    const prefix = `${normalizedId}/`;

    const vaultKeys = await this.store.listKeysByPrefix(STORE_VAULT_FILES, prefix);
    for (const k of vaultKeys) {
      await this.store.deleteBinary(STORE_VAULT_FILES, k);
      await this.store.removeQueueItem(k);
    }

    const draftKeys = await this.store.listKeysByPrefix(STORE_AUTO_DRAFTS, prefix);
    for (const k of draftKeys) {
      await this.store.deleteBinary(STORE_AUTO_DRAFTS, k);
    }

    this.companyKeys.delete(normalizedId);
    if (this.activeCompanyId === normalizedId) {
      this.activeCompanyId = null;
    }
    return vaultKeys.length + draftKeys.length;
  }
}

// ============================================================================
// Singleton Instance & Top-Level Convenience Exports
// ============================================================================

export const ankeVaultEngine = new AnkeVaultEngine();

export function saveEncryptedAutoDraft<T>(
  companyId: string,
  voucherType: string,
  draftData: T,
  passphraseOrCompanyKey?: string
): Promise<void> {
  return ankeVaultEngine.saveEncryptedAutoDraft(
    companyId,
    voucherType,
    draftData,
    passphraseOrCompanyKey
  );
}

export function recoverAutoDraft<T = unknown>(
  companyId: string,
  voucherType: string,
  passphraseOrCompanyKey?: string
): Promise<AnkeAutoDraftEnvelope<T> | null> {
  return ankeVaultEngine.recoverAutoDraft<T>(
    companyId,
    voucherType,
    passphraseOrCompanyKey
  );
}

export function clearAutoDraft(companyId: string, voucherType: string): Promise<void> {
  return ankeVaultEngine.clearAutoDraft(companyId, voucherType);
}

export function exportFullCompanyVault(
  companyId: string,
  passphraseOrCompanyKey?: string
): Promise<Blob> {
  return ankeVaultEngine.exportFullCompanyVault(companyId, passphraseOrCompanyKey);
}

export function importFullCompanyVault(
  ankeArchiveBlob: Blob | Uint8Array | ArrayBuffer,
  passphraseOrCompanyKey?: string,
  targetCompanyId?: string
): Promise<{ companyId: string; restoredFiles: string[] }> {
  return ankeVaultEngine.importFullCompanyVault(
    ankeArchiveBlob,
    passphraseOrCompanyKey,
    targetCompanyId
  );
}
