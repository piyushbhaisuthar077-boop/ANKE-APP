/**
 * ANKE CLOUD OS — CUSTOM USER-DEFINED FIELDS (UDF) BUILDER & AUDITOR REVIEW TAGS
 * Enforces Rules 1, 2, 3, 5, 11, 16, 17, 18, 19, 23, 26, 61, 65, 66, 67, 87, 88, 91, 92, 97, and 100.
 *
 * Capabilities:
 * 1. Custom UDF Builder & Dynamic Field Renderer (`openCustomUdfBuilder`, `renderDynamicUdfFields`):
 *    - Define custom fields per target entity (`SALES`, `PURCHASE`, `PAYMENT_RECEIPT`, `LEDGER`,
 *      `STOCK_ITEM`) such as `Vehicle No.`, `LR / Bilty No.`, `Site Name`, or `Salesman`.
 *    - Supports `TEXT`, `NUMBER`, `DATE` (with smart date shorthand), and `DROPDOWN` (custom options),
 *      `isRequired` validation, and `showOnPrint` print visibility persisted inside `company.anke`.
 *    - Exports `renderDynamicUdfFields(container, targetEntity, currentValues, onChange)` using the
 *      60-30-10 Matte Corporate Palette so any voucher or master form renders and validates custom fields.
 * 2. Auditor `Verified / Query` Review Tags & Query Register (`setVoucherAuditTag`,
 *    `openAuditReviewTracker`):
 *    - Tags any voucher with `auditStatus` (`UNREVIEWED` | `VERIFIED` | `QUERY_RAISED` | `RESOLVED`),
 *      `auditRemark`, `auditorName`, and `reviewedAt` without altering any financial figures, and
 *      appends a tamper-proof hash-chained record into `edit_log.anke`.
 *    - Full-width Audit Review & Query Register with Rule 100 Left-Overlay filter drawer, virtual
 *      scrolling, keyboard shortcuts (`↑`/`↓`, `V` Verified, `Q` Raise/Edit Query, `Enter` Alter
 *      Voucher, `Ctrl+F` Filter, `Esc` Step Back), and 2-second non-blocking Toast confirmations.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  DEFAULT_COMPANY_FEATURES,
  ankeVaultEngine,
  createDefaultVoucherNumbering,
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
  parseSmartDate,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import { getActiveCompanyContext } from './company-manager';
import {
  AnkeUserRole,
  getActiveCompanyRole,
  normalizeIsoDateStrict,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// Constants & Types — Custom UDF Engine (Rule 61)
// ============================================================================

export type AnkeUdfTargetEntity =
  | 'SALES'
  | 'PURCHASE'
  | 'PAYMENT_RECEIPT'
  | 'LEDGER'
  | 'STOCK_ITEM';

export const ANKE_UDF_TARGET_ENTITIES: readonly AnkeUdfTargetEntity[] = [
  'SALES',
  'PURCHASE',
  'PAYMENT_RECEIPT',
  'LEDGER',
  'STOCK_ITEM',
];

export const ANKE_UDF_ENTITY_LABELS: Record<AnkeUdfTargetEntity, string> = {
  SALES: 'Sales Vouchers',
  PURCHASE: 'Purchase Vouchers',
  PAYMENT_RECEIPT: 'Payment / Receipt',
  LEDGER: 'Ledger Masters',
  STOCK_ITEM: 'Stock Items',
};

export type AnkeUdfFieldType = 'TEXT' | 'NUMBER' | 'DATE' | 'DROPDOWN';

export const ANKE_UDF_FIELD_TYPES: readonly AnkeUdfFieldType[] = [
  'TEXT',
  'NUMBER',
  'DATE',
  'DROPDOWN',
];

export interface AnkeCustomUdfDefinition {
  id: string;
  targetEntity: AnkeUdfTargetEntity;
  fieldKey: string;
  label: string;
  fieldType: AnkeUdfFieldType;
  dropdownOptions: string[];
  isRequired: boolean;
  showOnPrint: boolean;
  placeholder?: string;
  displayOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnkeUdfPresetTemplate {
  label: string;
  fieldType: AnkeUdfFieldType;
  targetEntity: AnkeUdfTargetEntity;
  dropdownOptions?: string[];
  isRequired: boolean;
  showOnPrint: boolean;
  placeholder?: string;
}

export const ANKE_UDF_COMMON_PRESETS: readonly AnkeUdfPresetTemplate[] = [
  {
    label: 'Vehicle No.',
    fieldType: 'TEXT',
    targetEntity: 'SALES',
    isRequired: false,
    showOnPrint: true,
    placeholder: 'e.g. GJ-01-AB-1234',
  },
  {
    label: 'LR / Bilty No.',
    fieldType: 'TEXT',
    targetEntity: 'SALES',
    isRequired: false,
    showOnPrint: true,
    placeholder: 'Transport LR number',
  },
  {
    label: 'Site Name',
    fieldType: 'TEXT',
    targetEntity: 'PURCHASE',
    isRequired: false,
    showOnPrint: true,
    placeholder: 'Project / Delivery site',
  },
  {
    label: 'Salesman',
    fieldType: 'DROPDOWN',
    targetEntity: 'SALES',
    dropdownOptions: ['Direct Office', 'Field Team A', 'Field Team B'],
    isRequired: false,
    showOnPrint: false,
  },
];

export type AnkeUdfValuesMap = Record<string, string | number | null>;

export interface AnkeUdfValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface AnkePrintableUdfPair {
  fieldKey: string;
  label: string;
  value: string;
}

export interface RenderDynamicUdfOptions {
  companyId?: string;
  definitions?: readonly AnkeCustomUdfDefinition[];
  readOnly?: boolean;
  referenceDateIso?: string;
}

export interface AnkeDynamicUdfHandle {
  getValues: () => AnkeUdfValuesMap;
  setValues: (nextValues: AnkeUdfValuesMap) => void;
  validate: () => AnkeUdfValidationResult;
  destroy: () => void;
}

export interface UdfVaultOptions {
  vault?: AnkeVaultEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface OpenCustomUdfBuilderOptions extends UdfVaultOptions {
  companyId?: string;
  companyName?: string;
  initialEntity?: AnkeUdfTargetEntity;
  onSaved?: (definitions: AnkeCustomUdfDefinition[]) => void;
  onClose?: () => void;
}

export interface AnkeUdfBuilderHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDefinitions: () => AnkeCustomUdfDefinition[];
  save: () => Promise<AnkeCustomUdfDefinition[] | null>;
  destroy: () => void;
}

// ============================================================================
// Constants & Types — Auditor Review Tags & Query Register (Rule 87)
// ============================================================================

export type AnkeAuditReviewStatus =
  | 'UNREVIEWED'
  | 'VERIFIED'
  | 'QUERY_RAISED'
  | 'RESOLVED';

export const ANKE_AUDIT_STATUS_OPTIONS: readonly AnkeAuditReviewStatus[] = [
  'UNREVIEWED',
  'VERIFIED',
  'QUERY_RAISED',
  'RESOLVED',
];

export const ANKE_AUDIT_STATUS_LABELS: Record<AnkeAuditReviewStatus, string> = {
  UNREVIEWED: 'Unreviewed',
  VERIFIED: 'Verified',
  QUERY_RAISED: 'Query Raised',
  RESOLVED: 'Resolved',
};

export interface SetVoucherAuditTagInput {
  auditStatus: AnkeAuditReviewStatus;
  auditRemark?: string;
  auditorName: string;
  reviewedAt?: string;
}

export interface AnkeAuditRegisterRow {
  voucherId: string;
  voucherNo: string;
  voucherType: string;
  date: string;
  partyName: string;
  amount: number;
  fyKey: string;
  auditStatus: AnkeAuditReviewStatus;
  auditRemark: string;
  auditorName: string;
  reviewedAt: string;
}

export interface AnkeAuditSummaryCounts {
  total: number;
  unreviewed: number;
  verified: number;
  queryRaised: number;
  resolved: number;
}

export interface SetVoucherAuditTagResult {
  success: boolean;
  updatedRow?: AnkeAuditRegisterRow;
  error?: string;
}

export interface AnkeAuditFilterCriteria {
  status?: AnkeAuditReviewStatus | 'ALL';
  partyQuery?: string;
  voucherType?: string;
  fromDate?: string;
  toDate?: string;
}

export interface AuditVaultOptions {
  vault?: AnkeVaultEngine;
  fyKey?: string;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  role?: AnkeUserRole;
}

export interface OpenAuditReviewTrackerOptions extends AuditVaultOptions {
  companyId?: string;
  companyName?: string;
  auditorName?: string;
  initialFilter?: AnkeAuditFilterCriteria;
  onOpenVoucherForAlteration?: (row: AnkeAuditRegisterRow) => void;
  onTagUpdated?: (row: AnkeAuditRegisterRow) => void;
  onClose?: () => void;
}

export interface AnkeAuditTrackerHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  table: AnkeVirtualTableHandle<AnkeAuditRegisterRow>;
  refresh: () => Promise<void>;
  getRows: () => readonly AnkeAuditRegisterRow[];
  destroy: () => void;
}

// ============================================================================
// Pure UDF Normalization, Slug & Validation Helpers (Rules 61, 91, 92)
// ============================================================================

export function isValidUdfTargetEntity(value: unknown): value is AnkeUdfTargetEntity {
  return (
    value === 'SALES' ||
    value === 'PURCHASE' ||
    value === 'PAYMENT_RECEIPT' ||
    value === 'LEDGER' ||
    value === 'STOCK_ITEM'
  );
}

export function isValidUdfFieldType(value: unknown): value is AnkeUdfFieldType {
  return value === 'TEXT' || value === 'NUMBER' || value === 'DATE' || value === 'DROPDOWN';
}

export function isValidAuditReviewStatus(value: unknown): value is AnkeAuditReviewStatus {
  return (
    value === 'UNREVIEWED' ||
    value === 'VERIFIED' ||
    value === 'QUERY_RAISED' ||
    value === 'RESOLVED'
  );
}

export function slugifyUdfFieldKey(label: string): string {
  const words = String(label || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return 'customField';
  return words
    .map((w, idx) =>
      idx === 0
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('')
    .slice(0, 48);
}

export function parseDropdownOptionsString(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw || '').split(/[\n,]+/)) {
    const clean = part.trim().slice(0, 80);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

export function normalizeUdfDefinition(
  raw: unknown,
  fallbackOrder = 0
): AnkeCustomUdfDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const label = String(src.label ?? '').trim().slice(0, 64);
  if (!label) return null;

  const targetEntity: AnkeUdfTargetEntity = isValidUdfTargetEntity(src.targetEntity)
    ? src.targetEntity
    : 'SALES';
  const fieldType: AnkeUdfFieldType = isValidUdfFieldType(src.fieldType)
    ? src.fieldType
    : 'TEXT';

  const rawKey = String(src.fieldKey ?? '').trim();
  const fieldKey = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(rawKey)
    ? rawKey
    : slugifyUdfFieldKey(label);

  const dropdownOptions = Array.isArray(src.dropdownOptions)
    ? src.dropdownOptions
        .map((opt) => String(opt ?? '').trim().slice(0, 80))
        .filter(Boolean)
    : [];

  const nowIso = new Date().toISOString();
  const id =
    typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 64)
      : `UDF_${targetEntity}_${fieldKey}`;

  return {
    id,
    targetEntity,
    fieldKey,
    label,
    fieldType,
    dropdownOptions: fieldType === 'DROPDOWN' ? dropdownOptions : [],
    isRequired: Boolean(src.isRequired),
    showOnPrint: Boolean(src.showOnPrint),
    placeholder:
      typeof src.placeholder === 'string' && src.placeholder.trim()
        ? src.placeholder.trim().slice(0, 96)
        : undefined,
    displayOrder:
      typeof src.displayOrder === 'number' && Number.isFinite(src.displayOrder)
        ? Math.floor(src.displayOrder)
        : fallbackOrder,
    active: src.active === undefined ? true : Boolean(src.active),
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

export function validateUdfDefinitionsList(
  definitions: readonly AnkeCustomUdfDefinition[]
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const uniqueKeySet = new Set<string>();

  for (const def of definitions) {
    const label = String(def.label || '').trim();
    if (!label) {
      errors.push('Every custom field must have a non-empty label.');
      continue;
    }
    const composite = `${def.targetEntity}::${def.fieldKey.toLowerCase()}`;
    if (uniqueKeySet.has(composite)) {
      errors.push(`Duplicate custom field "${label}" for ${ANKE_UDF_ENTITY_LABELS[def.targetEntity]}.`);
    }
    uniqueKeySet.add(composite);

    if (def.fieldType === 'DROPDOWN' && def.dropdownOptions.length === 0) {
      errors.push(`Dropdown field "${label}" must define at least one option.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validates runtime voucher/master custom UDF values against their active company definitions.
 */
export function validateUdfFieldValues(
  definitions: readonly AnkeCustomUdfDefinition[],
  values: AnkeUdfValuesMap
): AnkeUdfValidationResult {
  const errors: Record<string, string> = {};

  for (const def of definitions) {
    if (!def.active) continue;
    const rawVal = values?.[def.fieldKey];
    const strVal =
      rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();

    if (def.isRequired && !strVal) {
      errors[def.fieldKey] = `${def.label} is required.`;
      continue;
    }

    if (!strVal) continue;

    if (def.fieldType === 'NUMBER') {
      const n = Number(strVal);
      if (!Number.isFinite(n)) {
        errors[def.fieldKey] = `${def.label} must be a valid number.`;
      }
    } else if (def.fieldType === 'DATE') {
      if (!normalizeIsoDateStrict(strVal)) {
        errors[def.fieldKey] = `${def.label} must be a valid date (YYYY-MM-DD or DD-MM-YYYY).`;
      }
    } else if (def.fieldType === 'DROPDOWN') {
      if (def.dropdownOptions.length > 0 && !def.dropdownOptions.includes(strVal)) {
        errors[def.fieldKey] = `Select a valid option for ${def.label}.`;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Extracts printable UDF label/value pairs where `showOnPrint === true` and value is present.
 */
export function getPrintableUdfPairs(
  definitions: readonly AnkeCustomUdfDefinition[],
  values: AnkeUdfValuesMap
): AnkePrintableUdfPair[] {
  const pairs: AnkePrintableUdfPair[] = [];
  const sorted = [...definitions]
    .filter((d) => d.active && d.showOnPrint)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  for (const def of sorted) {
    const raw = values?.[def.fieldKey];
    const str = raw === null || raw === undefined ? '' : String(raw).trim();
    if (!str) continue;
    pairs.push({
      fieldKey: def.fieldKey,
      label: def.label,
      value: str,
    });
  }
  return pairs;
}

// ============================================================================
// O(1) Company UDF Cache & Encrypted `company.anke` Persistence (Rules 61, 67, 92)
// ============================================================================

const udfDefinitionsCache = new Map<string, AnkeCustomUdfDefinition[]>();

function cloneUdfList(list: readonly AnkeCustomUdfDefinition[]): AnkeCustomUdfDefinition[] {
  return list.map((item) => ({
    ...item,
    dropdownOptions: [...item.dropdownOptions],
  }));
}

export function clearUdfDefinitionsCache(companyId?: string): void {
  if (companyId) {
    udfDefinitionsCache.delete(normalizeCompanyId(companyId));
    return;
  }
  udfDefinitionsCache.clear();
}

export function setCompanyUdfDefinitionsCache(
  companyId: string,
  definitions: readonly AnkeCustomUdfDefinition[]
): void {
  const safeId = normalizeCompanyId(companyId);
  const normalized = definitions
    .map((d, idx) => normalizeUdfDefinition(d, idx))
    .filter((d): d is AnkeCustomUdfDefinition => d !== null);
  udfDefinitionsCache.set(safeId, cloneUdfList(normalized));
}

export function getCompanyUdfDefinitions(
  companyId: string,
  targetEntity?: AnkeUdfTargetEntity,
  includeInactive = false
): AnkeCustomUdfDefinition[] {
  const safeId = normalizeCompanyId(companyId || 'CMP_10001');
  const cached = udfDefinitionsCache.get(safeId) ?? [];
  return cloneUdfList(cached)
    .filter((d) => (includeInactive ? true : d.active))
    .filter((d) => (targetEntity ? d.targetEntity === targetEntity : true))
    .sort((a, b) => a.displayOrder - b.displayOrder);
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

export async function loadCompanyUdfDefinitions(
  companyId: string,
  options: UdfVaultOptions = {}
): Promise<AnkeCustomUdfDefinition[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;

  const companyFile = (await vault.loadVaultPartition(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeCompanyFile | null;

  const rawList = Array.isArray(companyFile?.customUdfs) ? companyFile.customUdfs : [];
  const normalized = rawList
    .map((item, idx) => normalizeUdfDefinition(item, idx))
    .filter((item): item is AnkeCustomUdfDefinition => item !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  udfDefinitionsCache.set(safeId, cloneUdfList(normalized));
  return cloneUdfList(normalized);
}

export async function saveCompanyUdfDefinitions(
  companyId: string,
  definitions: readonly AnkeCustomUdfDefinition[],
  options: UdfVaultOptions = {}
): Promise<AnkeCustomUdfDefinition[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const nowIso = new Date().toISOString();

  const normalized = definitions
    .map((d, idx) => normalizeUdfDefinition({ ...d, displayOrder: idx, updatedAt: nowIso }, idx))
    .filter((d): d is AnkeCustomUdfDefinition => d !== null);

  const check = validateUdfDefinitionsList(normalized);
  if (!check.valid) {
    throw new Error(check.errors[0]);
  }

  const existingCompany = (await vault.loadVaultPartition(safeId, 'company', {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeCompanyFile | null;
  const baseCompany: AnkeCompanyFile = existingCompany ?? buildFallbackCompanyFile(safeId);
  const beforeUdfs = Array.isArray(baseCompany.customUdfs) ? baseCompany.customUdfs : [];

  const nextCompanyFile: AnkeCompanyFile = {
    ...baseCompany,
    companyId: safeId,
    customUdfs: normalized,
    updatedAt: nowIso,
  };

  await vault.saveVaultPartition(safeId, 'company', nextCompanyFile, {
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    skipCloudSync: options.skipCloudSync,
  });

  await appendTamperProofEditLog(
    safeId,
    {
      userName: options.userName || 'Owner',
      role: options.role ?? getActiveCompanyRole(safeId),
      entityType: 'CUSTOM_UDF_CONFIG',
      entityId: safeId,
      action: 'ALTER',
      beforeSnapshot: { customUdfCount: beforeUdfs.length },
      afterSnapshot: {
        customUdfCount: normalized.length,
        fields: normalized.map((u) => `${u.targetEntity}:${u.label}`),
      },
      timestamp: nowIso,
      note: `Saved ${normalized.length} custom user-defined field(s) to company.anke`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  udfDefinitionsCache.set(safeId, cloneUdfList(normalized));

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('anke:udf-config-updated', {
        detail: { companyId: safeId, definitions: cloneUdfList(normalized) },
      })
    );
  }

  return cloneUdfList(normalized);
}

// ============================================================================
// Dynamic UDF Field Renderer (`renderDynamicUdfFields` — Rule 61)
// ============================================================================

export function renderDynamicUdfFieldsHtml(
  targetEntity: AnkeUdfTargetEntity,
  definitions: readonly AnkeCustomUdfDefinition[],
  currentValues: AnkeUdfValuesMap,
  options: { readOnly?: boolean; errors?: Record<string, string> } = {}
): string {
  const activeDefs = definitions
    .filter((d) => d.active && d.targetEntity === targetEntity)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  if (activeDefs.length === 0) return '';

  const errors = options.errors ?? {};
  const disabledAttr = options.readOnly ? 'disabled' : '';

  const fieldsHtml = activeDefs
    .map((def) => {
      const rawVal = currentValues?.[def.fieldKey];
      const valStr = rawVal === null || rawVal === undefined ? '' : String(rawVal);
      const errMsg = errors[def.fieldKey] ?? '';
      const inputId = `anke-udf-${escapeAnkeHtml(def.targetEntity.toLowerCase())}-${escapeAnkeHtml(def.fieldKey)}`;
      const reqMark = def.isRequired ? '<span class="anke-udf-req" aria-hidden="true">*</span>' : '';
      const printTag = def.showOnPrint ? '<span class="anke-udf-print-note">Print</span>' : '';

      let controlHtml = '';
      if (def.fieldType === 'DROPDOWN') {
        const optsHtml = [
          `<option value="">— Select ${escapeAnkeHtml(def.label)} —</option>`,
          ...def.dropdownOptions.map(
            (opt) =>
              `<option value="${escapeAnkeHtml(opt)}" ${valStr === opt ? 'selected' : ''}>${escapeAnkeHtml(opt)}</option>`
          ),
        ].join('');
        controlHtml = `
          <select
            id="${inputId}"
            class="anke-sec-select"
            data-udf-input="${escapeAnkeHtml(def.fieldKey)}"
            data-udf-type="DROPDOWN"
            data-anke-nav="1"
            ${def.isRequired ? 'required' : ''}
            ${disabledAttr}
          >${optsHtml}</select>
        `;
      } else if (def.fieldType === 'NUMBER') {
        controlHtml = `
          <input
            id="${inputId}"
            type="number"
            step="any"
            class="anke-sec-input"
            data-udf-input="${escapeAnkeHtml(def.fieldKey)}"
            data-udf-type="NUMBER"
            data-anke-nav="1"
            value="${escapeAnkeHtml(valStr)}"
            placeholder="${escapeAnkeHtml(def.placeholder ?? 'Enter number')}"
            ${def.isRequired ? 'required' : ''}
            ${disabledAttr}
          />
        `;
      } else if (def.fieldType === 'DATE') {
        controlHtml = `
          <input
            id="${inputId}"
            type="text"
            class="anke-sec-input"
            data-udf-input="${escapeAnkeHtml(def.fieldKey)}"
            data-udf-type="DATE"
            data-anke-nav="1"
            value="${escapeAnkeHtml(valStr)}"
            placeholder="${escapeAnkeHtml(def.placeholder ?? 'YYYY-MM-DD or shorthand (5, 31-03)')}"
            autocomplete="off"
            ${def.isRequired ? 'required' : ''}
            ${disabledAttr}
          />
        `;
      } else {
        controlHtml = `
          <input
            id="${inputId}"
            type="text"
            class="anke-sec-input"
            data-udf-input="${escapeAnkeHtml(def.fieldKey)}"
            data-udf-type="TEXT"
            data-anke-nav="1"
            value="${escapeAnkeHtml(valStr)}"
            placeholder="${escapeAnkeHtml(def.placeholder ?? `Enter ${def.label}`)}"
            autocomplete="off"
            ${def.isRequired ? 'required' : ''}
            ${disabledAttr}
          />
        `;
      }

      return `
        <div class="anke-sec-field" data-udf-field-wrap="${escapeAnkeHtml(def.fieldKey)}">
          <label class="anke-sec-label" for="${inputId}">${escapeAnkeHtml(def.label)}${reqMark}${printTag}</label>
          ${controlHtml}
          <div class="anke-udf-error" data-udf-error="${escapeAnkeHtml(def.fieldKey)}" role="alert">${escapeAnkeHtml(errMsg)}</div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="anke-udf-grid" data-anke-udf-container="${escapeAnkeHtml(targetEntity)}">
      <div class="anke-udf-block-head">
        <h3 class="anke-udf-block-title">Additional Details — ${escapeAnkeHtml(ANKE_UDF_ENTITY_LABELS[targetEntity])}</h3>
        <span class="anke-sec-section-note">${activeDefs.length} custom field${activeDefs.length === 1 ? '' : 's'}</span>
      </div>
      ${fieldsHtml}
    </div>
  `;
}

/**
 * Renders and binds active company Custom UDF fields for `targetEntity` inside `container`,
 * keeping the 60-30-10 Matte Corporate Palette and firing `onChange(values, validation)` on edits.
 */
export function renderDynamicUdfFields(
  container: HTMLElement,
  targetEntity: AnkeUdfTargetEntity,
  currentValues: AnkeUdfValuesMap = {},
  onChange?: (values: AnkeUdfValuesMap, validation: AnkeUdfValidationResult) => void,
  options: RenderDynamicUdfOptions = {}
): AnkeDynamicUdfHandle {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const definitions = options.definitions
    ? options.definitions.filter((d) => d.active && d.targetEntity === targetEntity)
    : getCompanyUdfDefinitions(companyId, targetEntity, false);

  const values: AnkeUdfValuesMap = { ...(currentValues ?? {}) };
  let destroyed = false;

  const syncErrorDom = (validation: AnkeUdfValidationResult) => {
    for (const def of definitions) {
      const errEl = container.querySelector<HTMLElement>(`[data-udf-error="${def.fieldKey}"]`);
      if (errEl) {
        errEl.textContent = validation.errors[def.fieldKey] ?? '';
      }
    }
  };

  const render = () => {
    if (destroyed) return;
    container.innerHTML = renderDynamicUdfFieldsHtml(targetEntity, definitions, values, {
      readOnly: options.readOnly,
    });

    container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-udf-input]').forEach((el) => {
      const fieldKey = el.getAttribute('data-udf-input');
      const fieldType = el.getAttribute('data-udf-type') as AnkeUdfFieldType | null;
      if (!fieldKey || !fieldType) return;

      const handleUpdate = (finalizeDate: boolean) => {
        const raw = el.value.trim();
        if (!raw) {
          values[fieldKey] = null;
        } else if (fieldType === 'NUMBER') {
          const parsedNum = Number(raw);
          values[fieldKey] = Number.isFinite(parsedNum) ? parsedNum : raw;
        } else if (fieldType === 'DATE' && finalizeDate) {
          const parsedIso =
            normalizeIsoDateStrict(raw) ||
            parseSmartDate(raw, options.referenceDateIso);
          if (parsedIso) {
            values[fieldKey] = parsedIso;
            el.value = parsedIso;
          } else {
            values[fieldKey] = raw;
          }
        } else {
          values[fieldKey] = raw;
        }

        const validation = validateUdfFieldValues(definitions, values);
        syncErrorDom(validation);
        onChange?.({ ...values }, validation);
      };

      el.addEventListener('input', () => handleUpdate(false));
      el.addEventListener('change', () => handleUpdate(true));
      if (fieldType === 'DATE') {
        el.addEventListener('blur', () => handleUpdate(true));
      }
    });
  };

  render();

  return {
    getValues: () => ({ ...values }),
    setValues: (nextValues: AnkeUdfValuesMap) => {
      for (const k of Object.keys(values)) delete values[k];
      Object.assign(values, nextValues ?? {});
      render();
    },
    validate: () => {
      const validation = validateUdfFieldValues(definitions, values);
      syncErrorDom(validation);
      return validation;
    },
    destroy: () => {
      destroyed = true;
      container.innerHTML = '';
    },
  };
}

// ============================================================================
// Full-Width Custom UDF Builder Screen (`openCustomUdfBuilder` — Rules 61, 100)
// ============================================================================

export function renderCustomUdfBuilderHtml(params: {
  companyId: string;
  companyName: string;
  activeEntity: AnkeUdfTargetEntity;
  definitions: readonly AnkeCustomUdfDefinition[];
  draftType: AnkeUdfFieldType;
  draftRequired: boolean;
  draftShowOnPrint: boolean;
}): string {
  const {
    companyId,
    companyName,
    activeEntity,
    definitions,
    draftType,
    draftRequired,
    draftShowOnPrint,
  } = params;
  const safeCompanyId = normalizeCompanyId(companyId || 'CMP_10001');
  const entityDefs = definitions
    .filter((d) => d.targetEntity === activeEntity)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  const entityTabsHtml = ANKE_UDF_TARGET_ENTITIES.map((ent) => {
    const count = definitions.filter((d) => d.targetEntity === ent && d.active).length;
    const isActive = ent === activeEntity;
    return `
      <button
        type="button"
        class="anke-sec-role-tab${isActive ? ' is-active' : ''}"
        data-udf-entity-tab="${ent}"
        aria-pressed="${isActive ? 'true' : 'false'}"
      >${escapeAnkeHtml(ANKE_UDF_ENTITY_LABELS[ent])} (${count})</button>
    `;
  }).join('');

  const presetsHtml = ANKE_UDF_COMMON_PRESETS.map(
    (p, idx) =>
      `<button type="button" class="anke-sec-preset-btn" data-udf-preset="${idx}">+ ${escapeAnkeHtml(p.label)}</button>`
  ).join('');

  const rowsHtml =
    entityDefs.length === 0
      ? `
        <tr>
          <td colspan="6" class="anke-sec-hint">
            No custom fields configured for ${escapeAnkeHtml(ANKE_UDF_ENTITY_LABELS[activeEntity])} yet. Add one above or click a quick preset.
          </td>
        </tr>
      `
      : entityDefs
          .map(
            (def) => `
              <tr data-udf-row-id="${escapeAnkeHtml(def.id)}">
                <td>
                  <strong>${escapeAnkeHtml(def.label)}</strong>
                  <div class="anke-gov-mono">${escapeAnkeHtml(def.fieldKey)}</div>
                </td>
                <td class="anke-gov-mono">${escapeAnkeHtml(def.fieldType)}</td>
                <td>${
                  def.fieldType === 'DROPDOWN'
                    ? escapeAnkeHtml(def.dropdownOptions.join(', '))
                    : '—'
                }</td>
                <td>
                  <button
                    type="button"
                    class="anke-sec-toggle${def.isRequired ? ' is-yes' : ''}"
                    data-udf-toggle-req="${escapeAnkeHtml(def.id)}"
                  >${def.isRequired ? 'Yes' : 'No'}</button>
                </td>
                <td>
                  <button
                    type="button"
                    class="anke-sec-toggle${def.showOnPrint ? ' is-yes' : ''}"
                    data-udf-toggle-print="${escapeAnkeHtml(def.id)}"
                  >${def.showOnPrint ? 'Yes' : 'No'}</button>
                </td>
                <td>
                  <button
                    type="button"
                    class="anke-sec-preset-btn"
                    data-udf-remove="${escapeAnkeHtml(def.id)}"
                  >Remove</button>
                </td>
              </tr>
            `
          )
          .join('');

  return `
    <div class="anke-gov-screen" data-anke-udf-builder="1" data-company-id="${escapeAnkeHtml(safeCompanyId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Custom User-Defined Fields (UDF) Builder</h1>
          <p class="anke-gov-subtitle">
            Add business-specific fields such as Vehicle No., LR / Bilty No., Site Name, or Salesman to any voucher or master form and control invoice printing.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span>Total Active Fields: ${definitions.filter((d) => d.active).length}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-sec-role-tabs" role="tablist" aria-label="UDF Target Entities">
          ${entityTabsHtml}
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-udf-save="1">Save Custom Fields (Ctrl+A)</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-udf-close="1">Close (Esc)</button>
        </div>
      </div>

      <section class="anke-sec-section" aria-labelledby="anke-udf-add-head">
        <div class="anke-sec-section-head">
          <h2 id="anke-udf-add-head" class="anke-sec-section-title">Add Field to ${escapeAnkeHtml(ANKE_UDF_ENTITY_LABELS[activeEntity])}</h2>
          <div class="anke-udf-presets">
            <span class="anke-sec-section-note">Quick Presets:</span>
            ${presetsHtml}
          </div>
        </div>

        <div class="anke-udf-builder-form">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-udf-new-label">Field Label *</label>
            <input
              id="anke-udf-new-label"
              type="text"
              class="anke-sec-input"
              data-udf-new-label="1"
              data-anke-nav="1"
              placeholder="e.g. Vehicle No., Site Name"
              autocomplete="off"
            />
          </div>

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-udf-new-type">Field Type</label>
            <select id="anke-udf-new-type" class="anke-sec-select" data-udf-new-type="1" data-anke-nav="1">
              ${ANKE_UDF_FIELD_TYPES.map(
                (ft) =>
                  `<option value="${ft}" ${draftType === ft ? 'selected' : ''}>${escapeAnkeHtml(ft)}</option>`
              ).join('')}
            </select>
          </div>

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-udf-new-placeholder">Input Hint / Placeholder</label>
            <input
              id="anke-udf-new-placeholder"
              type="text"
              class="anke-sec-input"
              data-udf-new-placeholder="1"
              data-anke-nav="1"
              placeholder="Optional placeholder hint"
              autocomplete="off"
            />
          </div>

          ${
            draftType === 'DROPDOWN'
              ? `
                <div class="anke-sec-field anke-udf-form-span-2">
                  <label class="anke-sec-label" for="anke-udf-new-options">Dropdown Options (comma-separated) *</label>
                  <input
                    id="anke-udf-new-options"
                    type="text"
                    class="anke-sec-input"
                    data-udf-new-options="1"
                    data-anke-nav="1"
                    placeholder="e.g. Direct Office, Field Team A, Field Team B"
                    autocomplete="off"
                  />
                </div>
              `
              : ''
          }

          <div class="anke-udf-form-actions">
            <div class="anke-gov-toolbar-group">
              <button type="button" class="anke-sec-toggle${draftRequired ? ' is-yes' : ''}" data-udf-new-req="1">
                Required: ${draftRequired ? 'Yes' : 'No'}
              </button>
              <button type="button" class="anke-sec-toggle${draftShowOnPrint ? ' is-yes' : ''}" data-udf-new-print="1">
                Show on Print: ${draftShowOnPrint ? 'Yes' : 'No'}
              </button>
            </div>
            <button type="button" class="anke-btn anke-btn-primary" data-udf-add-btn="1">Add Custom Field</button>
          </div>
        </div>
      </section>

      <section class="anke-sec-section" aria-labelledby="anke-udf-list-head">
        <div class="anke-sec-section-head">
          <h2 id="anke-udf-list-head" class="anke-sec-section-title">Configured Fields for ${escapeAnkeHtml(ANKE_UDF_ENTITY_LABELS[activeEntity])}</h2>
          <span class="anke-sec-section-note">Persisted encrypted inside company.anke</span>
        </div>

        <div class="anke-gov-table-wrap">
          <table class="anke-gov-table">
            <thead>
              <tr>
                <th scope="col">Label &amp; Key</th>
                <th scope="col">Type</th>
                <th scope="col">Options</th>
                <th scope="col">Required</th>
                <th scope="col">Show on Print</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export async function openCustomUdfBuilder(
  container: HTMLElement,
  options: OpenCustomUdfBuilderOptions = {}
): Promise<AnkeUdfBuilderHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  let definitions = await loadCompanyUdfDefinitions(companyId, options);
  let activeEntity: AnkeUdfTargetEntity = options.initialEntity ?? 'SALES';
  let draftType: AnkeUdfFieldType = 'TEXT';
  let draftRequired = false;
  let draftShowOnPrint = true;
  let destroyed = false;

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Custom UDFs',
    screenTitle: 'User-Defined Fields Builder',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'udf-top-save', shortcut: 'Ctrl+A', label: 'Save UDFs', variant: 'topbar', onClick: () => void handleSave() },
      { id: 'udf-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleClose() },
    ],
    mainHtml: '',
    footerLeftHtml: '<span>Enter Advance / Add · Ctrl+A Save to company.anke · Esc Step Back</span>',
    footerActions: [
      { id: 'udf-foot-save', shortcut: 'Ctrl+A', label: 'Save Custom Fields', variant: 'primary', onClick: () => void handleSave() },
      { id: 'udf-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleClose() },
    ],
  });

  const mainEl = shell.mainEl ?? container;

  const handleSave = async (): Promise<AnkeCustomUdfDefinition[] | null> => {
    if (destroyed) return null;
    try {
      const saved = await saveCompanyUdfDefinitions(companyId, definitions, options);
      definitions = saved;
      showToast('Custom UDF fields saved to encrypted company.anke.', 'success', 2000);
      options.onSaved?.(saved);
      rerender();
      return saved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save custom fields.';
      showToast(msg, 'warning', 2000);
      return null;
    }
  };

  const handleClose = () => {
    if (destroyed) return;
    destroy();
    options.onClose?.();
  };

  const rerender = () => {
    if (destroyed) return;
    mainEl.innerHTML = renderCustomUdfBuilderHtml({
      companyId,
      companyName,
      activeEntity,
      definitions,
      draftType,
      draftRequired,
      draftShowOnPrint,
    });

    bindEvents();
    mainEl.querySelector<HTMLInputElement>('[data-udf-new-label="1"]')?.focus();
  };

  const bindEvents = () => {
    mainEl.querySelectorAll<HTMLButtonElement>('[data-udf-entity-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ent = btn.getAttribute('data-udf-entity-tab');
        if (isValidUdfTargetEntity(ent)) {
          activeEntity = ent;
          rerender();
        }
      });
    });

    mainEl.querySelector<HTMLSelectElement>('[data-udf-new-type="1"]')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value;
      if (isValidUdfFieldType(val)) {
        draftType = val;
        rerender();
      }
    });

    mainEl.querySelector<HTMLButtonElement>('[data-udf-new-req="1"]')?.addEventListener('click', () => {
      draftRequired = !draftRequired;
      rerender();
    });

    mainEl.querySelector<HTMLButtonElement>('[data-udf-new-print="1"]')?.addEventListener('click', () => {
      draftShowOnPrint = !draftShowOnPrint;
      rerender();
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-udf-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-udf-preset'));
        const preset = ANKE_UDF_COMMON_PRESETS[idx];
        if (!preset) return;
        const fieldKey = slugifyUdfFieldKey(preset.label);
        const dup = definitions.some(
          (d) => d.targetEntity === activeEntity && d.fieldKey.toLowerCase() === fieldKey.toLowerCase()
        );
        if (dup) {
          showToast(`"${preset.label}" already exists for ${ANKE_UDF_ENTITY_LABELS[activeEntity]}.`, 'info', 2000);
          return;
        }
        const nowIso = new Date().toISOString();
        definitions.push({
          id: `UDF_${activeEntity}_${fieldKey}_${Date.now()}`,
          targetEntity: activeEntity,
          fieldKey,
          label: preset.label,
          fieldType: preset.fieldType,
          dropdownOptions: [...(preset.dropdownOptions ?? [])],
          isRequired: preset.isRequired,
          showOnPrint: preset.showOnPrint,
          placeholder: preset.placeholder,
          displayOrder: definitions.length,
          active: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        showToast(`Added "${preset.label}" to ${ANKE_UDF_ENTITY_LABELS[activeEntity]}.`, 'success', 2000);
        rerender();
      });
    });

    mainEl.querySelector<HTMLButtonElement>('[data-udf-add-btn="1"]')?.addEventListener('click', () => {
      const labelEl = mainEl.querySelector<HTMLInputElement>('[data-udf-new-label="1"]');
      const phEl = mainEl.querySelector<HTMLInputElement>('[data-udf-new-placeholder="1"]');
      const optsEl = mainEl.querySelector<HTMLInputElement>('[data-udf-new-options="1"]');

      const label = labelEl?.value.trim() ?? '';
      if (!label) {
        showToast('Enter a Field Label before adding.', 'warning', 2000);
        labelEl?.focus();
        return;
      }

      const dropdownOptions = draftType === 'DROPDOWN' ? parseDropdownOptionsString(optsEl?.value ?? '') : [];
      if (draftType === 'DROPDOWN' && dropdownOptions.length === 0) {
        showToast('Enter at least one comma-separated dropdown option.', 'warning', 2000);
        optsEl?.focus();
        return;
      }

      const fieldKey = slugifyUdfFieldKey(label);
      if (
        definitions.some(
          (d) => d.targetEntity === activeEntity && d.fieldKey.toLowerCase() === fieldKey.toLowerCase()
        )
      ) {
        showToast(`A field named "${label}" already exists for this entity.`, 'warning', 2000);
        labelEl?.focus();
        return;
      }

      const nowIso = new Date().toISOString();
      definitions.push({
        id: `UDF_${activeEntity}_${fieldKey}_${Date.now()}`,
        targetEntity: activeEntity,
        fieldKey,
        label,
        fieldType: draftType,
        dropdownOptions,
        isRequired: draftRequired,
        showOnPrint: draftShowOnPrint,
        placeholder: phEl?.value.trim() || undefined,
        displayOrder: definitions.length,
        active: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      draftType = 'TEXT';
      draftRequired = false;
      draftShowOnPrint = true;
      showToast(`Custom field "${label}" added. Press Ctrl+A to save.`, 'info', 2000);
      rerender();
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-udf-toggle-req]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-udf-toggle-req');
        const target = definitions.find((d) => d.id === id);
        if (target) {
          target.isRequired = !target.isRequired;
          rerender();
        }
      });
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-udf-toggle-print]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-udf-toggle-print');
        const target = definitions.find((d) => d.id === id);
        if (target) {
          target.showOnPrint = !target.showOnPrint;
          rerender();
        }
      });
    });

    mainEl.querySelectorAll<HTMLButtonElement>('[data-udf-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-udf-remove');
        definitions = definitions.filter((d) => d.id !== id);
        rerender();
      });
    });

    mainEl.querySelector<HTMLButtonElement>('[data-udf-save="1"]')?.addEventListener('click', () => {
      void handleSave();
    });
    mainEl.querySelector<HTMLButtonElement>('[data-udf-close="1"]')?.addEventListener('click', () => {
      handleClose();
    });
  };

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onSave: () => {
      void handleSave();
    },
    onEscape: () => {
      handleClose();
    },
    companyId,
    screenName: 'Custom UDF Builder',
  });

  rerender();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    getDefinitions: () => cloneUdfList(definitions),
    save: handleSave,
    destroy,
  };
}

// ============================================================================
// 2. Auditor `Verified / Query` Review Tags & Query Register (Rules 87, 100)
// ============================================================================

function computeVoucherAmount(rec: Record<string, unknown>): number {
  if (typeof rec.totalAmount === 'number' && Number.isFinite(rec.totalAmount)) return rec.totalAmount;
  if (typeof rec.amount === 'number' && Number.isFinite(rec.amount)) return rec.amount;
  if (Array.isArray(rec.entries)) {
    let drSum = 0;
    for (const line of rec.entries) {
      if (line && typeof line === 'object') {
        const l = line as Record<string, unknown>;
        if (l.side === 'Dr' && typeof l.amount === 'number' && Number.isFinite(l.amount)) {
          drSum += l.amount;
        }
      }
    }
    return Math.round((drSum + Number.EPSILON) * 100) / 100;
  }
  return 0;
}

function mapVoucherToAuditRow(v: Record<string, unknown>, fyKey: string): AnkeAuditRegisterRow {
  const statusRaw = v.auditStatus;
  const auditStatus: AnkeAuditReviewStatus = isValidAuditReviewStatus(statusRaw)
    ? statusRaw
    : 'UNREVIEWED';

  return {
    voucherId: String(v.id ?? v.voucherNo ?? ''),
    voucherNo: String(v.voucherNo ?? v.id ?? ''),
    voucherType: String(v.type ?? 'Voucher'),
    date: String(v.date ?? ''),
    partyName: String(v.partyName ?? v.ledgerName ?? v.narration ?? 'General Voucher'),
    amount: computeVoucherAmount(v),
    fyKey,
    auditStatus,
    auditRemark: typeof v.auditRemark === 'string' ? v.auditRemark : '',
    auditorName: typeof v.auditorName === 'string' ? v.auditorName : '',
    reviewedAt: typeof v.reviewedAt === 'string' ? v.reviewedAt : '',
  };
}

export function computeAuditSummaryCounts(rows: readonly AnkeAuditRegisterRow[]): AnkeAuditSummaryCounts {
  const counts: AnkeAuditSummaryCounts = {
    total: rows.length,
    unreviewed: 0,
    verified: 0,
    queryRaised: 0,
    resolved: 0,
  };
  for (const r of rows) {
    if (r.auditStatus === 'VERIFIED') counts.verified += 1;
    else if (r.auditStatus === 'QUERY_RAISED') counts.queryRaised += 1;
    else if (r.auditStatus === 'RESOLVED') counts.resolved += 1;
    else counts.unreviewed += 1;
  }
  return counts;
}

export async function loadAuditReviewRegister(
  companyId: string,
  options: AuditVaultOptions = {}
): Promise<AnkeAuditRegisterRow[]> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const fyKey = normalizeFyKey(options.fyKey);

  const vFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  const list = Array.isArray(vFile?.vouchers) ? vFile.vouchers : [];
  return list
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v) => mapVoucherToAuditRow(v, fyKey))
    .sort((a, b) => b.date.localeCompare(a.date) || b.voucherNo.localeCompare(a.voucherNo));
}

export function filterAuditReviewRows(
  rows: readonly AnkeAuditRegisterRow[],
  criteria: AnkeAuditFilterCriteria = {}
): AnkeAuditRegisterRow[] {
  let result = [...rows];

  if (criteria.status && criteria.status !== 'ALL') {
    result = result.filter((r) => r.auditStatus === criteria.status);
  }
  if (criteria.voucherType && criteria.voucherType !== 'ALL') {
    const target = criteria.voucherType.toLowerCase();
    result = result.filter((r) => r.voucherType.toLowerCase() === target);
  }
  if (criteria.fromDate && criteria.fromDate.trim()) {
    const fromIso = criteria.fromDate.trim();
    result = result.filter((r) => r.date >= fromIso);
  }
  if (criteria.toDate && criteria.toDate.trim()) {
    const toIso = criteria.toDate.trim();
    result = result.filter((r) => r.date <= toIso);
  }
  if (criteria.partyQuery && criteria.partyQuery.trim()) {
    result = fuzzyFilterRecords(result, criteria.partyQuery.trim(), [
      'partyName',
      'voucherNo',
      'voucherType',
      'auditRemark',
      'auditorName',
    ]);
  }

  return result;
}

/**
 * Tags a voucher with Auditor Review metadata (`auditStatus`, `auditRemark`, `auditorName`,
 * `reviewedAt`) inside `vouchers_YYYY_YY.anke` WITHOUT altering any financial amounts or
 * Dr/Cr postings (Rule 87), and logs an immutable hash-chained record into `edit_log.anke`.
 */
export async function setVoucherAuditTag(
  companyId: string,
  voucherId: string,
  tagInput: SetVoucherAuditTagInput,
  options: AuditVaultOptions = {}
): Promise<SetVoucherAuditTagResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const fyKey = normalizeFyKey(options.fyKey);

  if (!isValidAuditReviewStatus(tagInput.auditStatus)) {
    const err = `Invalid audit status: ${String(tagInput.auditStatus)}`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const cleanRemark = String(tagInput.auditRemark ?? '').trim().slice(0, 400);
  const cleanAuditor = String(tagInput.auditorName ?? '').trim().slice(0, 80) || 'Tax Auditor';

  if (tagInput.auditStatus === 'QUERY_RAISED' && !cleanRemark) {
    const err = 'Enter an audit query remark before marking a voucher as Query Raised.';
    showToast(err, 'warning', 2000);
    return { success: false, error: err };
  }

  const vFile = (await vault.loadVaultPartition(safeId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: options.passphraseOrCompanyKey,
  })) as AnkeVouchersFile | null;

  if (!vFile || !Array.isArray(vFile.vouchers)) {
    return { success: false, error: `No vouchers partition found for FY ${fyKey}.` };
  }

  const vouchers = [...vFile.vouchers];
  const idx = vouchers.findIndex(
    (v) => String(v.id ?? '') === voucherId || String(v.voucherNo ?? '') === voucherId
  );

  if (idx < 0) {
    return { success: false, error: `Voucher "${voucherId}" not found in FY ${fyKey}.` };
  }

  const prev = vouchers[idx];
  const reviewedAt = tagInput.reviewedAt || new Date().toISOString();

  const beforeAuditSnapshot = {
    auditStatus: isValidAuditReviewStatus(prev.auditStatus) ? prev.auditStatus : 'UNREVIEWED',
    auditRemark: typeof prev.auditRemark === 'string' ? prev.auditRemark : '',
    auditorName: typeof prev.auditorName === 'string' ? prev.auditorName : '',
    reviewedAt: typeof prev.reviewedAt === 'string' ? prev.reviewedAt : '',
  };

  // Preserve 100% of financial postings & entries; update ONLY audit review metadata (Rule 87)
  const updatedVoucher: Record<string, unknown> = {
    ...prev,
    auditStatus: tagInput.auditStatus,
    auditRemark: cleanRemark,
    auditorName: cleanAuditor,
    reviewedAt,
  };
  vouchers[idx] = updatedVoucher;

  await vault.saveVaultPartition(
    safeId,
    'vouchers',
    { ...vFile, vouchers, updatedAt: reviewedAt },
    {
      fy: fyKey,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  await appendTamperProofEditLog(
    safeId,
    {
      userName: cleanAuditor,
      role: options.role ?? getActiveCompanyRole(safeId),
      entityType: 'AUDIT_REVIEW_TAG',
      entityId: String(prev.id ?? prev.voucherNo ?? voucherId),
      action: 'ALTER',
      beforeSnapshot: beforeAuditSnapshot,
      afterSnapshot: {
        auditStatus: tagInput.auditStatus,
        auditRemark: cleanRemark,
        auditorName: cleanAuditor,
        reviewedAt,
      },
      timestamp: reviewedAt,
      note: cleanRemark
        ? `${ANKE_AUDIT_STATUS_LABELS[tagInput.auditStatus]}: ${cleanRemark}`
        : `Tagged ${ANKE_AUDIT_STATUS_LABELS[tagInput.auditStatus]}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  return {
    success: true,
    updatedRow: mapVoucherToAuditRow(updatedVoucher, fyKey),
  };
}

// ============================================================================
// Full-Width Audit Review & Query Register Screen (`openAuditReviewTracker`)
// ============================================================================

export function renderAuditFilterDrawerHtml(
  filter: AnkeAuditFilterCriteria,
  voucherTypes: readonly string[]
): string {
  return `
    <div class="anke-gov-filter-form" data-audit-filter-form="1">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-audit-f-status">Audit Status</label>
        <select id="anke-audit-f-status" class="anke-sec-select" data-audit-f-status="1">
          <option value="ALL" ${(filter.status ?? 'ALL') === 'ALL' ? 'selected' : ''}>All Statuses</option>
          ${ANKE_AUDIT_STATUS_OPTIONS.map(
            (st) =>
              `<option value="${st}" ${filter.status === st ? 'selected' : ''}>${escapeAnkeHtml(ANKE_AUDIT_STATUS_LABELS[st])}</option>`
          ).join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-audit-f-party">Party / Voucher / Remark</label>
        <input
          id="anke-audit-f-party"
          type="text"
          class="anke-sec-input"
          data-audit-f-party="1"
          value="${escapeAnkeHtml(filter.partyQuery ?? '')}"
          placeholder="Fuzzy filter party or voucher..."
          autocomplete="off"
        />
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-audit-f-vtype">Voucher Type</label>
        <select id="anke-audit-f-vtype" class="anke-sec-select" data-audit-f-vtype="1">
          <option value="ALL">All Voucher Types</option>
          ${voucherTypes
            .map(
              (vt) =>
                `<option value="${escapeAnkeHtml(vt)}" ${(filter.voucherType ?? 'ALL') === vt ? 'selected' : ''}>${escapeAnkeHtml(vt)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-audit-f-from">From Date (YYYY-MM-DD)</label>
        <input
          id="anke-audit-f-from"
          type="text"
          class="anke-sec-input"
          data-audit-f-from="1"
          value="${escapeAnkeHtml(filter.fromDate ?? '')}"
          placeholder="YYYY-MM-DD"
        />
      </div>

      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-audit-f-to">To Date (YYYY-MM-DD)</label>
        <input
          id="anke-audit-f-to"
          type="text"
          class="anke-sec-input"
          data-audit-f-to="1"
          value="${escapeAnkeHtml(filter.toDate ?? '')}"
          placeholder="YYYY-MM-DD"
        />
      </div>

      <div class="anke-gov-filter-actions">
        <button type="button" class="anke-btn anke-btn-secondary" data-audit-f-reset="1">Reset</button>
        <button type="button" class="anke-btn anke-btn-primary" data-audit-f-apply="1">Apply Filter</button>
      </div>
    </div>
  `;
}

export function renderAuditReviewTrackerShellHtml(params: {
  companyId: string;
  companyName: string;
  auditorName: string;
  counts: AnkeAuditSummaryCounts;
  filteredCount: number;
  editingQueryRow: AnkeAuditRegisterRow | null;
}): string {
  const { companyId, companyName, auditorName, counts, filteredCount, editingQueryRow } = params;
  const safeCompanyId = normalizeCompanyId(companyId || 'CMP_10001');

  const queryPanelHtml = editingQueryRow
    ? `
      <div class="anke-audit-query-drawer" data-audit-query-panel="1">
        <div class="anke-sec-section-head">
          <h3 class="anke-sec-section-title">
            Audit Review Note — ${escapeAnkeHtml(editingQueryRow.voucherType)} ${escapeAnkeHtml(editingQueryRow.voucherNo)} (${escapeAnkeHtml(editingQueryRow.partyName)})
          </h3>
          <span class="anke-sec-section-note">Financial amounts remain untouched · Logged to edit_log.anke</span>
        </div>
        <div class="anke-audit-query-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-audit-q-status">Tag Status</label>
            <select id="anke-audit-q-status" class="anke-sec-select" data-audit-q-status="1">
              <option value="QUERY_RAISED" ${editingQueryRow.auditStatus !== 'RESOLVED' ? 'selected' : ''}>Query Raised</option>
              <option value="RESOLVED" ${editingQueryRow.auditStatus === 'RESOLVED' ? 'selected' : ''}>Resolved</option>
              <option value="VERIFIED">Verified</option>
            </select>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-audit-q-remark">Audit Remark / Query Details</label>
            <input
              id="anke-audit-q-remark"
              type="text"
              class="anke-sec-input"
              data-audit-q-remark="1"
              value="${escapeAnkeHtml(editingQueryRow.auditRemark)}"
              placeholder="e.g. Confirm HSN code & supplier GSTR-2B invoice match"
              autocomplete="off"
            />
          </div>
        </div>
        <div class="anke-audit-query-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-audit-q-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-audit-q-save="1">Save Audit Tag (Enter)</button>
        </div>
      </div>
    `
    : '';

  return `
    <div class="anke-gov-screen" data-anke-audit-tracker="1" data-company-id="${escapeAnkeHtml(safeCompanyId)}">
      <div class="anke-gov-header">
        <div>
          <h1 class="anke-gov-title">Audit Review &amp; Query Register</h1>
          <p class="anke-gov-subtitle">
            Tag vouchers as Verified, Query Raised, or Resolved during statutory GST &amp; Income Tax review without modifying accounting figures.
          </p>
        </div>
        <div class="anke-gov-meta">
          <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
          <span aria-hidden="true">·</span>
          <span>Auditor: ${escapeAnkeHtml(auditorName)}</span>
          <span aria-hidden="true">·</span>
          <span data-audit-count="1">Showing ${filteredCount} of ${counts.total}</span>
        </div>
      </div>

      <div class="anke-audit-summary-strip" data-audit-summary="1">
        <div class="anke-audit-stat">
          <span class="anke-audit-stat-label">Unreviewed</span>
          <span class="anke-audit-stat-value" data-audit-stat="unreviewed">${counts.unreviewed}</span>
        </div>
        <div class="anke-audit-stat">
          <span class="anke-audit-stat-label">Verified</span>
          <span class="anke-audit-stat-value is-verified" data-audit-stat="verified">${counts.verified}</span>
        </div>
        <div class="anke-audit-stat">
          <span class="anke-audit-stat-label">Query Raised</span>
          <span class="anke-audit-stat-value is-query" data-audit-stat="queryRaised">${counts.queryRaised}</span>
        </div>
        <div class="anke-audit-stat">
          <span class="anke-audit-stat-label">Resolved</span>
          <span class="anke-audit-stat-value" data-audit-stat="resolved">${counts.resolved}</span>
        </div>
      </div>

      <div class="anke-gov-toolbar">
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-sec-preset-btn" data-audit-open-filter="1">Filter Status / Party (Ctrl+F)</button>
          <button type="button" class="anke-sec-preset-btn" data-audit-mark-verified="1">Mark Verified (V)</button>
          <button type="button" class="anke-sec-preset-btn" data-audit-open-query="1">Raise / Edit Query (Q)</button>
        </div>
        <div class="anke-gov-toolbar-group">
          <button type="button" class="anke-btn anke-btn-primary" data-audit-alter-voucher="1">Open Voucher (Enter)</button>
          <button type="button" class="anke-btn anke-btn-secondary" data-audit-close="1">Close (Esc)</button>
        </div>
      </div>

      <div data-audit-query-host="1">${queryPanelHtml}</div>

      <div class="anke-gov-table-card">
        <div class="anke-gov-vtable-host" data-audit-vtable-host="1"></div>
      </div>
    </div>
  `;
}

/**
 * Mounts the full-width 60-30-10 Matte Ivory Audit Review & Query Register with virtual scrolling,
 * Left-Overlay status/party filter drawer (Rule 100), and full keyboard workflow (`↑`/`↓`, `V`, `Q`, `Enter`, `Esc`).
 */
export async function openAuditReviewTracker(
  container: HTMLElement,
  options: OpenAuditReviewTrackerOptions = {}
): Promise<AnkeAuditTrackerHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  const auditorName = String(options.auditorName || 'CA Tax Consultant').trim() || 'CA Tax Consultant';

  let allRows = await loadAuditReviewRegister(companyId, options);
  let filter: AnkeAuditFilterCriteria = { ...(options.initialFilter ?? {}) };
  let filteredRows = filterAuditReviewRows(allRows, filter);
  let editingQueryRow: AnkeAuditRegisterRow | null = null;
  let filterOpen = false;
  let destroyed = false;

  const getVoucherTypes = (): string[] =>
    Array.from(new Set(allRows.map((r) => r.voucherType))).sort();

  const shell = renderAnkeShell({
    container,
    screenBadge: 'Audit Tracker',
    screenTitle: 'Audit Review & Query Register',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'audit-top-filter', shortcut: 'Ctrl+F', label: 'Filter', variant: 'topbar', onClick: () => toggleFilterDrawer() },
      { id: 'audit-top-verified', shortcut: 'V', label: 'Verified', variant: 'topbar', onClick: () => void markActiveVerified() },
      { id: 'audit-top-query', shortcut: 'Q', label: 'Query', variant: 'topbar', onClick: () => openQueryForActive() },
      { id: 'audit-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: renderAuditReviewTrackerShellHtml({
      companyId,
      companyName,
      auditorName,
      counts: computeAuditSummaryCounts(allRows),
      filteredCount: filteredRows.length,
      editingQueryRow: null,
    }),
    leftDrawer: {
      title: 'Filter Audit Register',
      subtitle: 'Filter by review status, party, voucher type, or date range',
      optionsHtml: renderAuditFilterDrawerHtml(filter, getVoucherTypes()),
      contextHintHtml: '<span>Press V for Verified · Q for Query · Enter to Alter Voucher</span>',
      open: false,
      onCloseClick: () => setFilterDrawerOpen(false),
    },
    footerLeftHtml: '<span>↑/↓ Navigate · V Mark Verified · Q Raise/Edit Query · Enter Alter Voucher · Ctrl+F Filter · Esc Back</span>',
    footerActions: [
      { id: 'audit-foot-verify', shortcut: 'V', label: 'Mark Verified', variant: 'primary', onClick: () => void markActiveVerified() },
      { id: 'audit-foot-close', shortcut: 'Esc', label: 'Step Back', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const vtableHost = mainEl.querySelector<HTMLElement>('[data-audit-vtable-host="1"]') ?? mainEl;
  const queryHost = mainEl.querySelector<HTMLElement>('[data-audit-query-host="1"]');
  const countEl = mainEl.querySelector<HTMLElement>('[data-audit-count="1"]');

  const columns: AnkeVirtualColumn<AnkeAuditRegisterRow>[] = [
    {
      key: 'date',
      label: 'Date',
      renderCell: (row) => `<span class="anke-gov-mono">${escapeAnkeHtml(row.date || '—')}</span>`,
    },
    {
      key: 'voucherNo',
      label: 'Voucher No.',
      renderCell: (row) =>
        `<strong>${escapeAnkeHtml(row.voucherNo)}</strong> · ${escapeAnkeHtml(row.voucherType)}`,
    },
    {
      key: 'partyName',
      label: 'Party / Particular',
      renderCell: (row) => escapeAnkeHtml(row.partyName),
    },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      numeric: true,
      renderCell: (row) =>
        `<span class="anke-gov-mono">₹ ${row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`,
    },
    {
      key: 'auditStatus',
      label: 'Audit Status',
      renderCell: (row) =>
        `<span class="anke-audit-status-text is-${row.auditStatus.toLowerCase()}">${escapeAnkeHtml(ANKE_AUDIT_STATUS_LABELS[row.auditStatus])}</span>`,
    },
    {
      key: 'auditRemark',
      label: 'Auditor Remark',
      renderCell: (row) =>
        row.auditRemark
          ? escapeAnkeHtml(row.auditRemark)
          : `<span class="anke-sec-hint">${row.auditorName ? escapeAnkeHtml(row.auditorName) : '—'}</span>`,
    },
  ];

  const table = createVirtualScrollTable<AnkeAuditRegisterRow>(vtableHost, {
    items: filteredRows,
    columns,
    rowHeight: 36,
    viewportHeight: 360,
    ariaLabel: 'Audit Review and Query Register',
    getRowId: (row) => row.voucherId,
    emptyTitle: 'No Vouchers Match Audit Filter',
    emptySubtitle: 'Reset filters in the Left-Overlay Filter Drawer or record vouchers in the active financial year.',
    onSelectRow: (row) => {
      options.onOpenVoucherForAlteration?.(row);
    },
    onEscape: () => handleEscape(),
  });

  const syncSummaryStrip = () => {
    const counts = computeAuditSummaryCounts(allRows);
    const setStat = (key: string, val: number) => {
      const el = mainEl.querySelector<HTMLElement>(`[data-audit-stat="${key}"]`);
      if (el) el.textContent = String(val);
    };
    setStat('unreviewed', counts.unreviewed);
    setStat('verified', counts.verified);
    setStat('queryRaised', counts.queryRaised);
    setStat('resolved', counts.resolved);
    if (countEl) {
      countEl.textContent = `Showing ${filteredRows.length} of ${counts.total}`;
    }
  };

  const renderQueryPanel = () => {
    if (!queryHost) return;
    if (!editingQueryRow) {
      queryHost.innerHTML = '';
      return;
    }

    const row = editingQueryRow;
    queryHost.innerHTML = `
      <div class="anke-audit-query-drawer" data-audit-query-panel="1">
        <div class="anke-sec-section-head">
          <h3 class="anke-sec-section-title">
            Audit Review Note — ${escapeAnkeHtml(row.voucherType)} ${escapeAnkeHtml(row.voucherNo)} (${escapeAnkeHtml(row.partyName)})
          </h3>
          <span class="anke-sec-section-note">Financial amounts remain untouched · Logged to edit_log.anke</span>
        </div>
        <div class="anke-audit-query-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-audit-q-status">Tag Status</label>
            <select id="anke-audit-q-status" class="anke-sec-select" data-audit-q-status="1">
              <option value="QUERY_RAISED" ${row.auditStatus !== 'RESOLVED' ? 'selected' : ''}>Query Raised</option>
              <option value="RESOLVED" ${row.auditStatus === 'RESOLVED' ? 'selected' : ''}>Resolved</option>
              <option value="VERIFIED">Verified</option>
            </select>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-audit-q-remark">Audit Remark / Query Details</label>
            <input
              id="anke-audit-q-remark"
              type="text"
              class="anke-sec-input"
              data-audit-q-remark="1"
              value="${escapeAnkeHtml(row.auditRemark)}"
              placeholder="e.g. Confirm HSN code & supplier GSTR-2B invoice match"
              autocomplete="off"
            />
          </div>
        </div>
        <div class="anke-audit-query-actions">
          <button type="button" class="anke-btn anke-btn-secondary" data-audit-q-cancel="1">Cancel (Esc)</button>
          <button type="button" class="anke-btn anke-btn-primary" data-audit-q-save="1">Save Audit Tag (Enter)</button>
        </div>
      </div>
    `;

    const remarkInput = queryHost.querySelector<HTMLInputElement>('[data-audit-q-remark="1"]');
    const statusSel = queryHost.querySelector<HTMLSelectElement>('[data-audit-q-status="1"]');

    const saveQuery = async () => {
      const nextStatus = (statusSel?.value ?? 'QUERY_RAISED') as AnkeAuditReviewStatus;
      const remark = remarkInput?.value ?? '';
      const res = await setVoucherAuditTag(
        companyId,
        row.voucherId,
        {
          auditStatus: nextStatus,
          auditRemark: remark,
          auditorName,
        },
        options
      );
      if (res.success && res.updatedRow) {
        editingQueryRow = null;
        renderQueryPanel();
        showToast(
          `Voucher ${row.voucherNo} marked ${ANKE_AUDIT_STATUS_LABELS[nextStatus]}.`,
          'success',
          2000
        );
        options.onTagUpdated?.(res.updatedRow);
        await refresh();
        table.focus();
      } else {
        remarkInput?.focus();
      }
    };

    queryHost.querySelector<HTMLButtonElement>('[data-audit-q-save="1"]')?.addEventListener('click', () => {
      void saveQuery();
    });
    queryHost.querySelector<HTMLButtonElement>('[data-audit-q-cancel="1"]')?.addEventListener('click', () => {
      editingQueryRow = null;
      renderQueryPanel();
      table.focus();
    });
    remarkInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void saveQuery();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        editingQueryRow = null;
        renderQueryPanel();
        table.focus();
      }
    });

    remarkInput?.focus();
  };

  const applyFilter = () => {
    filteredRows = filterAuditReviewRows(allRows, filter);
    table.setItems(filteredRows, false);
    syncSummaryStrip();
  };

  const refresh = async () => {
    allRows = await loadAuditReviewRegister(companyId, options);
    shell.updateLeftDrawer({
      optionsHtml: renderAuditFilterDrawerHtml(filter, getVoucherTypes()),
    });
    bindFilterDrawerEvents();
    applyFilter();
  };

  const markActiveVerified = async () => {
    const active = table.getActiveItem();
    if (!active) return;
    const res = await setVoucherAuditTag(
      companyId,
      active.voucherId,
      {
        auditStatus: 'VERIFIED',
        auditRemark: active.auditRemark,
        auditorName,
      },
      options
    );
    if (res.success && res.updatedRow) {
      showToast(`Voucher ${active.voucherNo} marked Verified.`, 'success', 2000);
      options.onTagUpdated?.(res.updatedRow);
      await refresh();
    }
  };

  const openQueryForActive = () => {
    const active = table.getActiveItem();
    if (!active) return;
    editingQueryRow = active;
    renderQueryPanel();
  };

  const setFilterDrawerOpen = (open: boolean) => {
    filterOpen = open;
    shell.setLeftDrawerOpen(open);
    if (open) {
      shell.leftDrawerBodyEl?.querySelector<HTMLElement>('[data-audit-f-status="1"]')?.focus();
    } else {
      table.focus();
    }
  };

  const toggleFilterDrawer = () => {
    setFilterDrawerOpen(!filterOpen);
  };

  const bindFilterDrawerEvents = () => {
    const drawerBody = shell.leftDrawerBodyEl;
    if (!drawerBody) return;

    const readFilter = () => {
      const st = drawerBody.querySelector<HTMLSelectElement>('[data-audit-f-status="1"]')?.value ?? 'ALL';
      const pq = drawerBody.querySelector<HTMLInputElement>('[data-audit-f-party="1"]')?.value ?? '';
      const vt = drawerBody.querySelector<HTMLSelectElement>('[data-audit-f-vtype="1"]')?.value ?? 'ALL';
      const fm = drawerBody.querySelector<HTMLInputElement>('[data-audit-f-from="1"]')?.value ?? '';
      const to = drawerBody.querySelector<HTMLInputElement>('[data-audit-f-to="1"]')?.value ?? '';

      filter = {
        status: st as AnkeAuditReviewStatus | 'ALL',
        partyQuery: pq.trim() || undefined,
        voucherType: vt,
        fromDate: fm.trim() || undefined,
        toDate: to.trim() || undefined,
      };
    };

    drawerBody.querySelector<HTMLButtonElement>('[data-audit-f-apply="1"]')?.addEventListener('click', () => {
      readFilter();
      applyFilter();
      setFilterDrawerOpen(false);
    });

    drawerBody.querySelector<HTMLButtonElement>('[data-audit-f-reset="1"]')?.addEventListener('click', () => {
      filter = {};
      shell.updateLeftDrawer({
        optionsHtml: renderAuditFilterDrawerHtml(filter, getVoucherTypes()),
      });
      bindFilterDrawerEvents();
      applyFilter();
    });

    drawerBody.querySelector<HTMLInputElement>('[data-audit-f-party="1"]')?.addEventListener('input', () => {
      readFilter();
      applyFilter();
    });
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (editingQueryRow) {
      editingQueryRow = null;
      renderQueryPanel();
      table.focus();
      return;
    }
    if (filterOpen) {
      setFilterDrawerOpen(false);
      return;
    }
    destroy();
    options.onClose?.();
  };

  const onAuditKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const lower = e.key.toLowerCase();
    if (lower === 'v') {
      e.preventDefault();
      e.stopPropagation();
      void markActiveVerified();
    } else if (lower === 'q') {
      e.preventDefault();
      e.stopPropagation();
      openQueryForActive();
    }
  };

  mainEl.addEventListener('keydown', onAuditKeyDown);
  mainEl.querySelector<HTMLButtonElement>('[data-audit-open-filter="1"]')?.addEventListener('click', () => toggleFilterDrawer());
  mainEl.querySelector<HTMLButtonElement>('[data-audit-mark-verified="1"]')?.addEventListener('click', () => void markActiveVerified());
  mainEl.querySelector<HTMLButtonElement>('[data-audit-open-query="1"]')?.addEventListener('click', () => openQueryForActive());
  mainEl.querySelector<HTMLButtonElement>('[data-audit-alter-voucher="1"]')?.addEventListener('click', () => {
    const active = table.getActiveItem();
    if (active) options.onOpenVoucherForAlteration?.(active);
  });
  mainEl.querySelector<HTMLButtonElement>('[data-audit-close="1"]')?.addEventListener('click', () => handleEscape());

  bindFilterDrawerEvents();

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    onFilter: () => toggleFilterDrawer(),
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Audit Review & Query Register',
  });

  table.focus();

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    mainEl.removeEventListener('keydown', onAuditKeyDown);
    table.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  return {
    shell,
    keyboard,
    table,
    refresh,
    getRows: () => [...filteredRows],
    destroy,
  };
}
