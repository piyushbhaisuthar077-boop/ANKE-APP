/**
 * ANKE CLOUD OS — CONTEXT-ADAPTIVE LEDGER MASTER & INLINE ALT+C / CTRL+ENTER MODAL
 * Enforces Rules 1, 2, 3, 5, 8, 10, 11, 16, 17, 19, 23, 26, 30, 32, 39, 56, 61, 62,
 * 65, 66, 67, 68, 69, 73, 77, 88, 91, 92, and 100.
 *
 * Capabilities:
 * 1. Full-Width Context-Adaptive Ledger Master (`openLedgerMasterForm`) & Inline
 *    `Alt+C` / `Ctrl+Enter` Modal (`openInlineAltCLedgerModal`) built on the 60-30-10
 *    Matte Corporate Palette (`#FDFBF7` Ivory, `#333333` Charcoal, `#800000` Maroon,
 *    `#D4AF37` Soft Gold focus ring) with `attachUniversalAnkeKeyboard` (`↑`/`↓`,
 *    `Enter`, `Ctrl+A` Save, `Esc` Step Back) and deterministic first-input focus.
 * 2. Left-Overlay Selection Drawer (Rule 100) for choosing `Under Group` from the
 *    28-group Chart of Accounts (`src/modules/chart-of-accounts.ts`), dynamically
 *    showing/hiding Party (Sundry Debtors/Creditors), Bank/OD, Duties & Taxes, and
 *    Custom `"LEDGER"` UDF sections gated by active `F11` company toggles
 *    (`isFeatureEnabled` from `src/modules/company-features-f11.ts`).
 * 3. Live 15-char GSTIN Mod-36 checksum & state-code verification (Rule 73), MSME
 *    Udyam & Category for Section 43B(h) (Rule 77), Bill-by-Bill & Credit Limit
 *    controls (Rules 10, 30), Cheque Book Ranges (Rule 56), and live Opening Balance
 *    Difference preview (`computeOpeningBalanceSummary`, Rule 69).
 * 4. Encrypted `masters.anke` persistence, O(1) `Map` index sync in
 *    `AnkeAccountingEngine`, tamper-proof SHA-256 hash-chained `edit_log.anke`
 *    auditing, and strict linked-voucher deletion protection (Rules 11, 62, 67, 92).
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
  AnkeLedgerRecord,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  roundToPaise,
} from '../core/anke-accounting-engine';
import {
  AnkeKeyboardController,
  AnkeShellHandles,
  attachUniversalAnkeKeyboard,
  escapeAnkeHtml,
  fuzzyFilterRecords,
  renderAnkeShell,
  showToast,
} from '../ui/anke-ui-kit';
import {
  INDIAN_GST_STATES,
  IndianGstState,
  findIndianGstState,
  getActiveCompanyContext,
  validateGstinChecksum,
} from './company-manager';
import {
  ANKE_TDS_SECTION_OPTIONS,
  isFeatureEnabled,
  loadCompanyFeatureConfig,
} from './company-features-f11';
import {
  AnkeAccountGroup,
  AnkeOpeningBalanceSummary,
  computeOpeningBalanceSummary,
  formatInrAmount,
  initializeDefaultChartOfAccounts,
  renderOpeningBalanceDifferenceBannerHtml,
} from './chart-of-accounts';
import {
  AnkeCustomUdfDefinition,
  AnkeDynamicUdfHandle,
  AnkeUdfValuesMap,
  getCompanyUdfDefinitions,
  loadCompanyUdfDefinitions,
  renderDynamicUdfFields,
  validateUdfFieldValues,
} from './custom-udf-and-audit-tags';
import {
  AnkeUserRole,
  checkRolePermission,
  getActiveCompanyRole,
} from './security-roles-and-lock';
import { appendTamperProofEditLog } from './governance-maker-checker-and-editlog';

// ============================================================================
// Constants & Types
// ============================================================================

export type AnkeLedgerGstRegistrationType =
  | 'Regular'
  | 'Composition'
  | 'Unregistered'
  | 'Consumer';

export const ANKE_LEDGER_GST_REG_TYPES: readonly AnkeLedgerGstRegistrationType[] = [
  'Regular',
  'Composition',
  'Unregistered',
  'Consumer',
];

export type AnkeMsmeCategory = '' | 'Micro' | 'Small' | 'Medium';

export const ANKE_MSME_CATEGORIES: readonly AnkeMsmeCategory[] = [
  '',
  'Micro',
  'Small',
  'Medium',
];

export type AnkeMsmeActivity = 'MANUFACTURING' | 'SERVICES' | 'TRADING_ONLY';

export const ANKE_MSME_ACTIVITIES: readonly AnkeMsmeActivity[] = [
  'MANUFACTURING',
  'SERVICES',
  'TRADING_ONLY',
];

export type AnkeCreditLimitAction = 'Warn' | 'Block';

export const ANKE_CREDIT_LIMIT_ACTIONS: readonly AnkeCreditLimitAction[] = [
  'Warn',
  'Block',
];

export type AnkeCreditLimitMode = 'OFF' | 'WARN_ONLY' | 'HARD_BLOCK';

export const ANKE_CREDIT_LIMIT_MODES: readonly AnkeCreditLimitMode[] = [
  'OFF',
  'WARN_ONLY',
  'HARD_BLOCK',
];

export type AnkeInterestCalculationBasis = 'SIMPLE' | 'COMPOUND_MONTHLY';

export const ANKE_INTEREST_CALCULATION_BASES: readonly AnkeInterestCalculationBasis[] = [
  'SIMPLE',
  'COMPOUND_MONTHLY',
];

export type AnkeTaxLedgerType = 'GST' | 'Gujarat VAT' | 'TDS' | 'TCS';

export const ANKE_TAX_LEDGER_TYPES: readonly AnkeTaxLedgerType[] = [
  'GST',
  'Gujarat VAT',
  'TDS',
  'TCS',
];

export type AnkeTaxLedgerHead =
  | 'CGST'
  | 'SGST'
  | 'IGST'
  | 'Cess'
  | 'VAT'
  | 'TDS Section';

export const ANKE_TAX_LEDGER_HEADS: readonly AnkeTaxLedgerHead[] = [
  'CGST',
  'SGST',
  'IGST',
  'Cess',
  'VAT',
  'TDS Section',
];

export type AnkeLedgerSectionCategory = 'PARTY' | 'BANK' | 'DUTIES_TAXES' | 'GENERAL';

export interface AnkeLedgerMasterRecord extends AnkeLedgerRecord {
  id: string;
  name: string;
  alias?: string;
  groupId: string;
  group: string;
  parent: string;
  openingBalance: number;
  openingType: AnkeEntrySide;

  // Sundry Debtors / Creditors fields
  mailingName?: string;
  address?: string;
  stateCode?: string;
  stateName?: string;
  pinCode?: string;
  mobile?: string;
  email?: string;
  gstRegistrationType?: AnkeLedgerGstRegistrationType;
  gstin?: string;
  pan?: string;
  msmeUdyamNo?: string;
  udyamNumber?: string;
  msmeCategory?: AnkeMsmeCategory;
  msmeActivity?: AnkeMsmeActivity;
  msmeHasWrittenAgreement?: boolean;
  hasWrittenAgreement?: boolean;
  agreedCreditDays?: number;
  maintainBillByBill?: boolean;
  creditPeriodDays?: number;
  creditLimitAmount?: number;
  creditLimitAction?: AnkeCreditLimitAction;
  creditLimitMode?: AnkeCreditLimitMode;
  blockOnOverdueBills?: boolean;
  interestRatePercent?: number;
  interestCalculationBasis?: AnkeInterestCalculationBasis;
  interestGraceDays?: number;
  defaultVoucherLedgerId?: string;
  defaultTaxRate?: number | null;

  // Bank Accounts / Bank OD fields
  bankName?: string;
  bankAccountHolderName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankBranch?: string;
  chequeFrom?: string;
  chequeTo?: string;

  // Duties & Taxes fields
  taxType?: AnkeTaxLedgerType;
  taxHead?: AnkeTaxLedgerHead;
  tdsSectionCode?: string;
  taxRate?: number;

  // Custom UDF values (Rule 61)
  customUdfValues?: AnkeUdfValuesMap;

  createdAt: string;
  updatedAt: string;
}

export interface LedgerMasterDraft {
  id?: string;
  name: string;
  alias?: string;
  groupId: string;
  openingBalance: number;
  openingType: AnkeEntrySide;

  // Sundry Debtors / Creditors
  mailingName?: string;
  address?: string;
  stateCode?: string;
  stateName?: string;
  pinCode?: string;
  mobile?: string;
  email?: string;
  gstRegistrationType?: AnkeLedgerGstRegistrationType;
  gstin?: string;
  pan?: string;
  msmeUdyamNo?: string;
  udyamNumber?: string;
  msmeCategory?: AnkeMsmeCategory;
  msmeActivity?: AnkeMsmeActivity;
  msmeHasWrittenAgreement?: boolean;
  hasWrittenAgreement?: boolean;
  agreedCreditDays?: number;
  maintainBillByBill?: boolean;
  creditPeriodDays?: number;
  creditLimitAmount?: number;
  creditLimitAction?: AnkeCreditLimitAction;
  creditLimitMode?: AnkeCreditLimitMode;
  blockOnOverdueBills?: boolean;
  interestRatePercent?: number;
  interestCalculationBasis?: AnkeInterestCalculationBasis;
  interestGraceDays?: number;
  defaultVoucherLedgerId?: string;
  defaultTaxRate?: number | null;

  // Bank Accounts / Bank OD
  bankName?: string;
  bankAccountHolderName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankBranch?: string;
  chequeFrom?: string;
  chequeTo?: string;

  // Duties & Taxes
  taxType?: AnkeTaxLedgerType;
  taxHead?: AnkeTaxLedgerHead;
  tdsSectionCode?: string;
  taxRate?: number;

  // Custom UDF values
  customUdfValues?: AnkeUdfValuesMap;
}

export interface AnkeLedgerAdaptiveVisibility {
  category: AnkeLedgerSectionCategory;
  isDebtor: boolean;
  isCreditor: boolean;
  showPartySection: boolean;
  showGstPartyFields: boolean;
  showMsmeFields: boolean;
  showBillByBillField: boolean;
  showCreditControlFields: boolean;
  showPartyAutoDefaults: boolean;
  showBankSection: boolean;
  showDutiesTaxesSection: boolean;
  availableTaxTypes: AnkeTaxLedgerType[];
}

export interface LedgerValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface LedgerMutationResult {
  success: boolean;
  ledger?: AnkeLedgerMasterRecord;
  ledgers?: AnkeLedgerMasterRecord[];
  openingSummary?: AnkeOpeningBalanceSummary;
  error?: string;
  fieldErrors?: Record<string, string>;
  linkedVoucherCount?: number;
}

export interface LedgerVaultOptions {
  vault?: AnkeVaultEngine;
  accountingEngine?: AnkeAccountingEngine;
  passphraseOrCompanyKey?: string;
  skipCloudSync?: boolean;
  userName?: string;
  role?: AnkeUserRole;
}

export interface OpenLedgerMasterOptions extends LedgerVaultOptions {
  companyId?: string;
  companyName?: string;
  /** Existing ledger ID to open directly in `[Alteration]` mode (`Ctrl+Enter`). */
  ledgerId?: string;
  /** Pre-fill draft values (e.g. default group or name typed before pressing `Alt+C`). */
  initialDraft?: Partial<LedgerMasterDraft>;
  onSaved?: (ledger: AnkeLedgerMasterRecord, allLedgers: AnkeLedgerMasterRecord[]) => void;
  onDeleted?: (ledgerId: string, allLedgers: AnkeLedgerMasterRecord[]) => void;
  onClose?: () => void;
}

export interface AnkeLedgerMasterFormHandle {
  shell: AnkeShellHandles;
  keyboard: AnkeKeyboardController;
  getDraft: () => LedgerMasterDraft;
  destroy: () => void;
}

export interface OpenInlineAltCLedgerModalOptions extends OpenLedgerMasterOptions {
  /** Mount host element (defaults to `document.body`). */
  hostElement?: HTMLElement;
  /** Modal title override (`Quick Create Ledger (Alt+C)` or `Alter Ledger (Ctrl+Enter)`). */
  modalTitle?: string;
}

export interface AnkeInlineLedgerModalHandle {
  close: () => void;
  isOpen: () => boolean;
  getDraft: () => LedgerMasterDraft;
}

// ============================================================================
// Pure Normalization, Group Ancestry, Feature Gating & Validation Helpers
// ============================================================================

function normalizeNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function getDefaultOpeningSideForGroup(
  group: Pick<AnkeAccountGroup, 'nature'> | null | undefined
): AnkeEntrySide {
  if (!group) return 'Dr';
  return group.nature === 'LIABILITIES' || group.nature === 'INCOME' ? 'Cr' : 'Dr';
}

/**
 * Walks the Chart of Accounts ancestor chain so custom sub-groups (e.g., `Export Debtors`
 * under `Sundry Debtors`, or `Foreign Bank Accounts` under `Bank Accounts`) inherit the
 * exact adaptive Ledger Master section automatically.
 */
export function resolveLedgerGroupAncestry(
  group: AnkeAccountGroup | null | undefined,
  groups: readonly AnkeAccountGroup[]
): AnkeAccountGroup[] {
  if (!group) return [];
  const byId = new Map<string, AnkeAccountGroup>();
  for (const g of groups) byId.set(g.id, g);

  const chain: AnkeAccountGroup[] = [];
  const visited = new Set<string>();
  let cursor: AnkeAccountGroup | undefined = group;
  let guard = 0;

  while (cursor && !visited.has(cursor.id) && guard <= groups.length + 2) {
    chain.push(cursor);
    visited.add(cursor.id);
    cursor = cursor.parentGroupId ? byId.get(cursor.parentGroupId) : undefined;
    guard += 1;
  }
  return chain;
}

export function resolveLedgerSectionVisibility(
  group: AnkeAccountGroup | null | undefined,
  groups: readonly AnkeAccountGroup[],
  companyId: string
): AnkeLedgerAdaptiveVisibility {
  const chain = resolveLedgerGroupAncestry(group, groups);
  const chainIds = new Set(chain.map((g) => g.id));
  const chainNames = new Set(chain.map((g) => normalizeNameKey(g.name)));

  const isDebtor =
    chainIds.has('GRP_SUNDRY_DEBTORS') || chainNames.has('sundry debtors');
  const isCreditor =
    chainIds.has('GRP_SUNDRY_CREDITORS') || chainNames.has('sundry creditors');
  const isBank =
    chainIds.has('GRP_BANK_ACCOUNTS') ||
    chainIds.has('GRP_BANK_OD_AC') ||
    chainNames.has('bank accounts') ||
    chainNames.has('bank od a/c');
  const isDutiesTaxes =
    chainIds.has('GRP_DUTIES_TAXES') || chainNames.has('duties & taxes');

  const gstEnabled = isFeatureEnabled(companyId, 'enableGST');
  const vatEnabled = isFeatureEnabled(companyId, 'enableGujaratVAT');
  const tdsEnabled = isFeatureEnabled(companyId, 'enableTDS');
  const tcsEnabled = isFeatureEnabled(companyId, 'enableTCS');
  const billWiseEnabled = isFeatureEnabled(companyId, 'enableBillWiseDetails');

  const availableTaxTypes: AnkeTaxLedgerType[] = [];
  if (gstEnabled) availableTaxTypes.push('GST');
  if (vatEnabled) availableTaxTypes.push('Gujarat VAT');
  if (tdsEnabled) availableTaxTypes.push('TDS');
  if (tcsEnabled) availableTaxTypes.push('TCS');
  if (availableTaxTypes.length === 0) {
    // Allow GST/VAT fallback label if user explicitly opens a Duties & Taxes ledger with all statutory toggles off
    availableTaxTypes.push('GST');
  }

  let category: AnkeLedgerSectionCategory = 'GENERAL';
  if (isDebtor || isCreditor) category = 'PARTY';
  else if (isBank) category = 'BANK';
  else if (isDutiesTaxes) category = 'DUTIES_TAXES';

  return {
    category,
    isDebtor,
    isCreditor,
    showPartySection: category === 'PARTY',
    showGstPartyFields: category === 'PARTY' && gstEnabled,
    showMsmeFields: category === 'PARTY',
    showBillByBillField: category === 'PARTY' && billWiseEnabled,
    showCreditControlFields: category === 'PARTY',
    showPartyAutoDefaults: category === 'PARTY',
    showBankSection: category === 'BANK',
    showDutiesTaxesSection: category === 'DUTIES_TAXES',
    availableTaxTypes,
  };
}

export function getAllowedTaxHeadsForType(taxType: AnkeTaxLedgerType): AnkeTaxLedgerHead[] {
  switch (taxType) {
    case 'GST':
      return ['CGST', 'SGST', 'IGST', 'Cess'];
    case 'Gujarat VAT':
      return ['VAT'];
    case 'TDS':
    case 'TCS':
      return ['TDS Section'];
    default:
      return ['CGST', 'SGST', 'IGST', 'Cess'];
  }
}

export function validateLedgerPan(pan: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = String(pan || '').trim().toUpperCase();
  if (!normalized) return { valid: true, normalized: '' };
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'PAN must be 10 characters (e.g., ABCDE1234F).',
    };
  }
  return { valid: true, normalized };
}

/**
 * Validates Indian MSME Udyam Registration Number (`UDYAM-XX-00-0000000` — Rule 77).
 */
export function validateMsmeUdyamNumber(
  udyam: string
): { valid: boolean; normalized: string; error?: string } {
  const normalized = String(udyam || '').trim().toUpperCase();
  if (!normalized) return { valid: true, normalized: '' };
  if (!/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'MSME Udyam No. must follow UDYAM-XX-00-0000000 format (e.g., UDYAM-GJ-01-0012345).',
    };
  }
  return { valid: true, normalized };
}

/**
 * Validates 11-character Indian Bank IFSC code (`AAAA0BBBBBB`).
 */
export function validateBankIfsc(
  ifsc: string
): { valid: boolean; normalized: string; error?: string } {
  const normalized = String(ifsc || '').trim().toUpperCase();
  if (!normalized) return { valid: true, normalized: '' };
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'IFSC code must be 11 characters with "0" at position 5 (e.g., HDFC0001234).',
    };
  }
  return { valid: true, normalized };
}

export function validateChequeBookRange(
  chequeFrom: string,
  chequeTo: string
): { valid: boolean; error?: string } {
  const fromStr = String(chequeFrom || '').trim();
  const toStr = String(chequeTo || '').trim();
  if (!fromStr && !toStr) return { valid: true };
  if (!fromStr || !toStr) {
    return { valid: false, error: 'Enter both Cheque From and Cheque To numbers for a Cheque Book range.' };
  }
  if (!/^\d{1,10}$/.test(fromStr) || !/^\d{1,10}$/.test(toStr)) {
    return { valid: false, error: 'Cheque numbers must contain digits only.' };
  }
  const fromNum = Number(fromStr);
  const toNum = Number(toStr);
  if (toNum < fromNum) {
    return { valid: false, error: 'Cheque To number must be greater than or equal to Cheque From.' };
  }
  if (toNum - fromNum > 10000) {
    return { valid: false, error: 'Cheque book range cannot exceed 10,000 leaves per range.' };
  }
  return { valid: true };
}

export function normalizeLedgerMasterRecord(
  raw: unknown,
  groups: readonly AnkeAccountGroup[]
): AnkeLedgerMasterRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? '').trim().slice(0, 100);
  if (!id || !name) return null;

  const byId = new Map(groups.map((g) => [g.id, g]));
  const byName = new Map(groups.map((g) => [normalizeNameKey(g.name), g]));

  const rawGroupId = String(src.groupId ?? '').trim();
  const rawGroupName = String(src.group ?? src.parent ?? '').trim();
  const matchedGroup =
    (rawGroupId ? byId.get(rawGroupId) : undefined) ||
    (rawGroupName ? byName.get(normalizeNameKey(rawGroupName)) : undefined) ||
    byId.get('GRP_SUNDRY_DEBTORS') ||
    groups[0];

  const groupId = matchedGroup?.id ?? rawGroupId ?? 'GRP_SUNDRY_DEBTORS';
  const groupName = matchedGroup?.name ?? (rawGroupName || 'Sundry Debtors');

  const rawOp = Number(src.openingBalance ?? 0);
  const cleanOp = Number.isFinite(rawOp) ? roundToPaise(Math.abs(rawOp)) : 0;
  const rawSide = String(src.openingType ?? '').trim().toLowerCase();
  let openingType: AnkeEntrySide =
    rawSide === 'cr' || rawSide === 'credit'
      ? 'Cr'
      : rawSide === 'dr' || rawSide === 'debit'
      ? 'Dr'
      : getDefaultOpeningSideForGroup(matchedGroup);
  if (Number.isFinite(rawOp) && rawOp < 0) {
    openingType = openingType === 'Dr' ? 'Cr' : 'Dr';
  }

  const nowIso = new Date().toISOString();
  const regTypeRaw = String(src.gstRegistrationType ?? '').trim();
  const gstRegistrationType: AnkeLedgerGstRegistrationType = ANKE_LEDGER_GST_REG_TYPES.includes(
    regTypeRaw as AnkeLedgerGstRegistrationType
  )
    ? (regTypeRaw as AnkeLedgerGstRegistrationType)
    : 'Unregistered';

  const msmeCatRaw = String(src.msmeCategory ?? '').trim();
  const msmeCatLower = msmeCatRaw.toLowerCase();
  const msmeCategory: AnkeMsmeCategory =
    msmeCatLower === 'micro'
      ? 'Micro'
      : msmeCatLower === 'small'
      ? 'Small'
      : msmeCatLower === 'medium'
      ? 'Medium'
      : ANKE_MSME_CATEGORIES.includes(msmeCatRaw as AnkeMsmeCategory)
      ? (msmeCatRaw as AnkeMsmeCategory)
      : '';

  const msmeActRaw = String(src.msmeActivity ?? '').trim().toUpperCase();
  const msmeActivity: AnkeMsmeActivity | undefined = ANKE_MSME_ACTIVITIES.includes(
    msmeActRaw as AnkeMsmeActivity
  )
    ? (msmeActRaw as AnkeMsmeActivity)
    : undefined;

  const normalizedUdyam =
    typeof src.udyamNumber === 'string' && src.udyamNumber.trim()
      ? src.udyamNumber.trim().toUpperCase()
      : typeof src.msmeUdyamNo === 'string' && src.msmeUdyamNo.trim()
      ? src.msmeUdyamNo.trim().toUpperCase()
      : undefined;

  const resolvedWrittenAgreement = Boolean(
    src.hasWrittenAgreement ?? src.msmeHasWrittenAgreement
  );

  const rawAgreedDays = Number(src.agreedCreditDays);
  const resolvedAgreedCreditDays =
    Number.isFinite(rawAgreedDays) && rawAgreedDays > 0
      ? resolvedWrittenAgreement
        ? Math.min(45, Math.max(1, Math.round(rawAgreedDays)))
        : 15
      : undefined;

  const creditLimitAmount = Number.isFinite(Number(src.creditLimitAmount))
    ? roundToPaise(Math.max(0, Number(src.creditLimitAmount)))
    : 0;
  const creditModeRaw = String(src.creditLimitMode ?? '').trim().toUpperCase();
  const creditActionRaw = String(src.creditLimitAction ?? '').trim();
  const creditLimitMode: AnkeCreditLimitMode =
    creditModeRaw === 'OFF' || creditModeRaw === 'WARN_ONLY' || creditModeRaw === 'HARD_BLOCK'
      ? (creditModeRaw as AnkeCreditLimitMode)
      : creditLimitAmount > 0
      ? creditActionRaw === 'Block'
        ? 'HARD_BLOCK'
        : 'WARN_ONLY'
      : 'OFF';
  const creditLimitAction: AnkeCreditLimitAction =
    creditLimitMode === 'HARD_BLOCK' || creditActionRaw === 'Block' ? 'Block' : 'Warn';
  const blockOnOverdueBills = Boolean(src.blockOnOverdueBills);
  const interestRatePercent = Number.isFinite(Number(src.interestRatePercent))
    ? roundToPaise(Math.max(0, Math.min(100, Number(src.interestRatePercent))))
    : 0;
  const basisRaw = String(src.interestCalculationBasis ?? '').trim().toUpperCase();
  const interestCalculationBasis: AnkeInterestCalculationBasis =
    basisRaw === 'COMPOUND_MONTHLY' ? 'COMPOUND_MONTHLY' : 'SIMPLE';
  const interestGraceDays = Number.isFinite(Number(src.interestGraceDays))
    ? Math.max(0, Math.round(Number(src.interestGraceDays)))
    : 0;

  const taxTypeRaw = String(src.taxType ?? '').trim();
  const taxType: AnkeTaxLedgerType | undefined = ANKE_TAX_LEDGER_TYPES.includes(
    taxTypeRaw as AnkeTaxLedgerType
  )
    ? (taxTypeRaw as AnkeTaxLedgerType)
    : undefined;

  const taxHeadRaw = String(src.taxHead ?? '').trim();
  const taxHead: AnkeTaxLedgerHead | undefined = ANKE_TAX_LEDGER_HEADS.includes(
    taxHeadRaw as AnkeTaxLedgerHead
  )
    ? (taxHeadRaw as AnkeTaxLedgerHead)
    : undefined;

  const stateMatched = findIndianGstState(String(src.stateCode ?? src.stateName ?? ''));

  return {
    id,
    name,
    alias: typeof src.alias === 'string' && src.alias.trim() ? src.alias.trim().slice(0, 64) : undefined,
    groupId,
    group: groupName,
    parent: groupName,
    openingBalance: cleanOp,
    openingType,
    mailingName: typeof src.mailingName === 'string' && src.mailingName.trim() ? src.mailingName.trim().slice(0, 120) : undefined,
    address: typeof src.address === 'string' && src.address.trim() ? src.address.trim().slice(0, 320) : undefined,
    stateCode: stateMatched?.code ?? (typeof src.stateCode === 'string' && src.stateCode.trim() ? src.stateCode.trim() : undefined),
    stateName: stateMatched?.name ?? (typeof src.stateName === 'string' && src.stateName.trim() ? src.stateName.trim() : undefined),
    pinCode: typeof src.pinCode === 'string' && src.pinCode.trim() ? src.pinCode.trim().slice(0, 10) : undefined,
    mobile: typeof src.mobile === 'string' && src.mobile.trim() ? src.mobile.trim().slice(0, 20) : undefined,
    email: typeof src.email === 'string' && src.email.trim() ? src.email.trim().slice(0, 120) : undefined,
    gstRegistrationType,
    gstin: typeof src.gstin === 'string' && src.gstin.trim() ? src.gstin.trim().toUpperCase() : undefined,
    pan: typeof src.pan === 'string' && src.pan.trim() ? src.pan.trim().toUpperCase() : undefined,
    msmeUdyamNo: normalizedUdyam,
    udyamNumber: normalizedUdyam,
    msmeCategory,
    msmeActivity,
    msmeHasWrittenAgreement: resolvedWrittenAgreement,
    hasWrittenAgreement: resolvedWrittenAgreement,
    agreedCreditDays: resolvedAgreedCreditDays,
    maintainBillByBill: src.maintainBillByBill === undefined ? true : Boolean(src.maintainBillByBill),
    creditPeriodDays: Number.isFinite(Number(src.creditPeriodDays)) ? Math.max(0, Math.round(Number(src.creditPeriodDays))) : 0,
    creditLimitAmount,
    creditLimitAction,
    creditLimitMode,
    blockOnOverdueBills,
    interestRatePercent,
    interestCalculationBasis,
    interestGraceDays,
    defaultVoucherLedgerId: typeof src.defaultVoucherLedgerId === 'string' && src.defaultVoucherLedgerId.trim() ? src.defaultVoucherLedgerId.trim() : undefined,
    defaultTaxRate:
      src.defaultTaxRate !== null && src.defaultTaxRate !== undefined && src.defaultTaxRate !== '' && Number.isFinite(Number(src.defaultTaxRate))
        ? roundToPaise(Math.max(0, Number(src.defaultTaxRate)))
        : null,
    bankName: typeof src.bankName === 'string' && src.bankName.trim() ? src.bankName.trim().slice(0, 100) : undefined,
    bankAccountHolderName: typeof src.bankAccountHolderName === 'string' && src.bankAccountHolderName.trim() ? src.bankAccountHolderName.trim().slice(0, 100) : undefined,
    bankAccountNo: typeof src.bankAccountNo === 'string' && src.bankAccountNo.trim() ? src.bankAccountNo.trim().slice(0, 36) : undefined,
    bankIfsc: typeof src.bankIfsc === 'string' && src.bankIfsc.trim() ? src.bankIfsc.trim().toUpperCase() : undefined,
    bankBranch: typeof src.bankBranch === 'string' && src.bankBranch.trim() ? src.bankBranch.trim().slice(0, 100) : undefined,
    chequeFrom: typeof src.chequeFrom === 'string' && src.chequeFrom.trim() ? src.chequeFrom.trim() : undefined,
    chequeTo: typeof src.chequeTo === 'string' && src.chequeTo.trim() ? src.chequeTo.trim() : undefined,
    taxType,
    taxHead,
    tdsSectionCode: typeof src.tdsSectionCode === 'string' && src.tdsSectionCode.trim() ? src.tdsSectionCode.trim() : undefined,
    taxRate: Number.isFinite(Number(src.taxRate)) ? roundToPaise(Math.max(0, Number(src.taxRate))) : undefined,
    customUdfValues:
      src.customUdfValues && typeof src.customUdfValues === 'object'
        ? { ...(src.customUdfValues as AnkeUdfValuesMap) }
        : {},
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : nowIso,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : nowIso,
  };
}

export function validateLedgerMasterDraft(
  draft: LedgerMasterDraft,
  params: {
    companyId: string;
    groups: readonly AnkeAccountGroup[];
    existingLedgers: readonly AnkeLedgerMasterRecord[];
    udfDefinitions?: readonly AnkeCustomUdfDefinition[];
  }
): LedgerValidationResult {
  const errors: Record<string, string> = {};
  const cleanName = String(draft.name || '').trim();
  if (!cleanName) {
    errors.name = 'Ledger Name is required.';
  } else {
    const key = normalizeNameKey(cleanName);
    const dup = params.existingLedgers.find(
      (l) => normalizeNameKey(l.name) === key && (!draft.id || l.id !== draft.id)
    );
    if (dup) {
      errors.name = `A ledger named "${dup.name}" already exists.`;
    }
  }

  const group = params.groups.find((g) => g.id === draft.groupId);
  if (!group) {
    errors.groupId = 'Select a valid Account Group from the Chart of Accounts.';
  }

  const opBal = Number(draft.openingBalance ?? 0);
  if (!Number.isFinite(opBal) || opBal < 0) {
    errors.openingBalance = 'Opening Balance must be zero or a positive amount.';
  }

  const vis = resolveLedgerSectionVisibility(group, params.groups, params.companyId);

  if (vis.showPartySection) {
    if (draft.pinCode && !/^\d{6}$/.test(String(draft.pinCode).trim())) {
      errors.pinCode = 'PIN Code must be a valid 6-digit Indian postal code.';
    }
    if (draft.mobile && !/^[+\d][\d\s-]{8,16}$/.test(String(draft.mobile).trim())) {
      errors.mobile = 'Enter a valid mobile number (10 digits).';
    }
    if (draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(draft.email).trim())) {
      errors.email = 'Enter a valid email address.';
    }

    const panCheck = validateLedgerPan(draft.pan ?? '');
    if (!panCheck.valid) {
      errors.pan = panCheck.error!;
    }

    if (vis.showGstPartyFields) {
      const regType = draft.gstRegistrationType ?? 'Unregistered';
      const gstinStr = String(draft.gstin || '').trim().toUpperCase();
      if ((regType === 'Regular' || regType === 'Composition') && !gstinStr) {
        errors.gstin = `15-character GSTIN is required for ${regType} dealers.`;
      } else if (gstinStr) {
        const gstCheck = validateGstinChecksum(gstinStr);
        if (!gstCheck.valid) {
          errors.gstin = gstCheck.error || 'Invalid GSTIN.';
        } else {
          if (draft.stateCode && gstCheck.stateCode && draft.stateCode !== gstCheck.stateCode) {
            errors.gstin = `GSTIN state code (${gstCheck.stateCode}) does not match selected State (${draft.stateCode}).`;
          }
          if (panCheck.normalized && gstCheck.pan && panCheck.normalized !== gstCheck.pan) {
            errors.pan = `PAN (${panCheck.normalized}) does not match PAN embedded inside GSTIN (${gstCheck.pan}).`;
          }
        }
      }
    }

    const udyamCheck = validateMsmeUdyamNumber(draft.msmeUdyamNo ?? '');
    if (!udyamCheck.valid) {
      errors.msmeUdyamNo = udyamCheck.error!;
    }
    if (udyamCheck.normalized && !draft.msmeCategory) {
      errors.msmeCategory = 'Select MSME Category (Micro / Small / Medium) when Udyam No. is entered.';
    }

    if (draft.creditPeriodDays !== undefined && (!Number.isFinite(Number(draft.creditPeriodDays)) || Number(draft.creditPeriodDays) < 0)) {
      errors.creditPeriodDays = 'Credit Period (Days) must be zero or positive.';
    }
    if (draft.creditLimitAmount !== undefined && (!Number.isFinite(Number(draft.creditLimitAmount)) || Number(draft.creditLimitAmount) < 0)) {
      errors.creditLimitAmount = 'Credit Limit must be zero or positive.';
    }
    if (
      draft.defaultTaxRate !== null &&
      draft.defaultTaxRate !== undefined &&
      (!Number.isFinite(Number(draft.defaultTaxRate)) || Number(draft.defaultTaxRate) < 0 || Number(draft.defaultTaxRate) > 100)
    ) {
      errors.defaultTaxRate = 'Default Tax Rate must be between 0% and 100%.';
    }
  }

  if (vis.showBankSection) {
    const ifscCheck = validateBankIfsc(draft.bankIfsc ?? '');
    if (!ifscCheck.valid) {
      errors.bankIfsc = ifscCheck.error!;
    }
    const chqCheck = validateChequeBookRange(draft.chequeFrom ?? '', draft.chequeTo ?? '');
    if (!chqCheck.valid) {
      errors.chequeRange = chqCheck.error!;
    }
  }

  if (vis.showDutiesTaxesSection) {
    const rate = Number(draft.taxRate ?? 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      errors.taxRate = 'Tax Rate must be between 0% and 100%.';
    }
  }

  // Validate active LEDGER Custom UDFs (Rule 61)
  const udfDefs = (params.udfDefinitions ?? getCompanyUdfDefinitions(params.companyId, 'LEDGER', false)).filter(
    (d) => d.active && d.targetEntity === 'LEDGER'
  );
  if (udfDefs.length > 0) {
    const udfRes = validateUdfFieldValues(udfDefs, draft.customUdfValues ?? {});
    if (!udfRes.valid) {
      for (const [k, msg] of Object.entries(udfRes.errors)) {
        errors[`udf_${k}`] = msg;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Computes the live projected Opening Balance Difference across all company ledgers
 * including the draft currently being created or altered (Rule 69).
 */
export function computeProjectedOpeningSummary(
  existingLedgers: readonly AnkeLedgerMasterRecord[],
  draft: Pick<LedgerMasterDraft, 'id' | 'name' | 'groupId' | 'openingBalance' | 'openingType'>,
  groups: readonly AnkeAccountGroup[]
): AnkeOpeningBalanceSummary {
  const grp = groups.find((g) => g.id === draft.groupId);
  const simulatedRecord: AnkeLedgerRecord = {
    id: draft.id || '__DRAFT_LEDGER__',
    name: draft.name || 'Draft Ledger',
    group: grp?.name ?? 'Current Assets',
    groupId: draft.groupId,
    openingBalance: roundToPaise(Math.abs(Number(draft.openingBalance) || 0)),
    openingType: draft.openingType || getDefaultOpeningSideForGroup(grp),
  };

  const merged: AnkeLedgerRecord[] = draft.id
    ? existingLedgers.map((l) => (l.id === draft.id ? simulatedRecord : l))
    : [...existingLedgers, simulatedRecord];

  return computeOpeningBalanceSummary(merged, groups);
}

// ============================================================================
// 2. Encrypted `masters.anke` Persistence, Linked-Voucher Guard & Audit Log
// ============================================================================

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

export async function loadAllLedgers(
  companyId: string,
  options: LedgerVaultOptions = {}
): Promise<{
  groups: AnkeAccountGroup[];
  ledgers: AnkeLedgerMasterRecord[];
  openingSummary: AnkeOpeningBalanceSummary;
}> {
  const safeId = normalizeCompanyId(companyId);
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const { groups } = await initializeDefaultChartOfAccounts(safeId, options);
  const masters = await loadMastersRaw(safeId, options);
  const ledgers = (Array.isArray(masters.ledgers) ? masters.ledgers : [])
    .map((l) => normalizeLedgerMasterRecord(l, groups))
    .filter((l): l is AnkeLedgerMasterRecord => l !== null);

  engine.syncLedgersIndex(ledgers, safeId);
  const openingSummary = computeOpeningBalanceSummary(ledgers, groups);
  return { groups, ledgers, openingSummary };
}

/**
 * Creates or alters a Ledger Master inside `Anke_Cloud_OS_Vault/CMP_XXXXX/masters.anke`,
 * syncs the O(1) `Map` index in `AnkeAccountingEngine`, and appends a tamper-proof
 * SHA-256 hash-chained revision to `edit_log.anke` (Rules 11, 62, 67, 92).
 */
export async function saveLedgerMaster(
  companyId: string,
  draft: LedgerMasterDraft,
  options: LedgerVaultOptions & { udfDefinitions?: readonly AnkeCustomUdfDefinition[] } = {}
): Promise<LedgerMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const { groups, ledgers } = await loadAllLedgers(safeId, options);
  const validation = validateLedgerMasterDraft(draft, {
    companyId: safeId,
    groups,
    existingLedgers: ledgers,
    udfDefinitions: options.udfDefinitions,
  });

  if (!validation.valid) {
    const firstError = Object.values(validation.errors)[0] || 'Please fix highlighted ledger fields.';
    showToast(firstError, 'warning', 2000);
    return { success: false, error: firstError, fieldErrors: validation.errors };
  }

  const group = groups.find((g) => g.id === draft.groupId)!;
  const vis = resolveLedgerSectionVisibility(group, groups, safeId);
  const nowIso = new Date().toISOString();

  const existingIdx = draft.id ? ledgers.findIndex((l) => l.id === draft.id) : -1;
  const isAlter = existingIdx >= 0;
  const existing = isAlter ? ledgers[existingIdx] : null;

  const cleanName = String(draft.name).trim().slice(0, 100);
  const slug = cleanName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  const ledgerId =
    existing?.id || `LED_${slug || 'ACC'}_${Date.now().toString(36).toUpperCase()}`;

  const stateMatched = findIndianGstState(draft.stateCode || draft.stateName || '');
  const gstCheck = draft.gstin ? validateGstinChecksum(draft.gstin) : null;
  const effectiveStateCode = stateMatched?.code ?? gstCheck?.stateCode ?? undefined;
  const effectiveStateName = stateMatched?.name ?? gstCheck?.stateName ?? undefined;
  const effectivePan =
    (draft.pan && draft.pan.trim().toUpperCase()) || gstCheck?.pan || undefined;

  const savedRecord: AnkeLedgerMasterRecord = {
    id: ledgerId,
    name: cleanName,
    alias: draft.alias?.trim() ? draft.alias.trim().slice(0, 64) : undefined,
    groupId: group.id,
    group: group.name,
    parent: group.name,
    openingBalance: roundToPaise(Math.abs(Number(draft.openingBalance) || 0)),
    openingType: draft.openingType || getDefaultOpeningSideForGroup(group),

    // Party fields retained only for Sundry Debtors / Creditors
    ...(vis.showPartySection
      ? {
          mailingName: draft.mailingName?.trim() || cleanName,
          address: draft.address?.trim() || undefined,
          stateCode: effectiveStateCode,
          stateName: effectiveStateName,
          pinCode: draft.pinCode?.trim() || undefined,
          mobile: draft.mobile?.trim() || undefined,
          email: draft.email?.trim() || undefined,
          gstRegistrationType: draft.gstRegistrationType ?? 'Unregistered',
          gstin: gstCheck?.normalized || undefined,
          pan: effectivePan,
          msmeUdyamNo:
            (draft.udyamNumber ?? draft.msmeUdyamNo)?.trim().toUpperCase() || undefined,
          udyamNumber:
            (draft.udyamNumber ?? draft.msmeUdyamNo)?.trim().toUpperCase() || undefined,
          msmeCategory: draft.msmeCategory ?? '',
          msmeActivity: draft.msmeActivity,
          msmeHasWrittenAgreement: Boolean(
            draft.hasWrittenAgreement ?? draft.msmeHasWrittenAgreement
          ),
          hasWrittenAgreement: Boolean(
            draft.hasWrittenAgreement ?? draft.msmeHasWrittenAgreement
          ),
          agreedCreditDays:
            draft.agreedCreditDays !== undefined && Number.isFinite(Number(draft.agreedCreditDays))
              ? Boolean(draft.hasWrittenAgreement ?? draft.msmeHasWrittenAgreement)
                ? Math.min(45, Math.max(1, Math.round(Number(draft.agreedCreditDays))))
                : 15
              : undefined,
          maintainBillByBill: vis.showBillByBillField
            ? draft.maintainBillByBill !== false
            : false,
          creditPeriodDays: Math.max(0, Math.round(Number(draft.creditPeriodDays ?? 0) || 0)),
          creditLimitAmount: roundToPaise(Math.max(0, Number(draft.creditLimitAmount ?? 0) || 0)),
          creditLimitAction:
            draft.creditLimitMode === 'HARD_BLOCK' || draft.creditLimitAction === 'Block'
              ? 'Block'
              : 'Warn',
          creditLimitMode:
            draft.creditLimitMode === 'OFF' ||
            draft.creditLimitMode === 'WARN_ONLY' ||
            draft.creditLimitMode === 'HARD_BLOCK'
              ? draft.creditLimitMode
              : roundToPaise(Math.max(0, Number(draft.creditLimitAmount ?? 0) || 0)) > 0
              ? draft.creditLimitAction === 'Block'
                ? 'HARD_BLOCK'
                : 'WARN_ONLY'
              : 'OFF',
          blockOnOverdueBills: Boolean(draft.blockOnOverdueBills),
          interestRatePercent: roundToPaise(
            Math.max(0, Math.min(100, Number(draft.interestRatePercent ?? 0) || 0))
          ),
          interestCalculationBasis:
            draft.interestCalculationBasis === 'COMPOUND_MONTHLY'
              ? 'COMPOUND_MONTHLY'
              : 'SIMPLE',
          interestGraceDays: Math.max(0, Math.round(Number(draft.interestGraceDays ?? 0) || 0)),
          defaultVoucherLedgerId: draft.defaultVoucherLedgerId?.trim() || undefined,
          defaultTaxRate:
            draft.defaultTaxRate !== null &&
            draft.defaultTaxRate !== undefined &&
            Number.isFinite(Number(draft.defaultTaxRate))
              ? roundToPaise(Number(draft.defaultTaxRate))
              : null,
        }
      : {}),

    // Bank / OD fields retained only for Bank Accounts / Bank OD A/c
    ...(vis.showBankSection
      ? {
          bankName: draft.bankName?.trim() || undefined,
          bankAccountHolderName: draft.bankAccountHolderName?.trim() || undefined,
          bankAccountNo: draft.bankAccountNo?.trim() || undefined,
          bankIfsc: draft.bankIfsc?.trim().toUpperCase() || undefined,
          bankBranch: draft.bankBranch?.trim() || undefined,
          chequeFrom: draft.chequeFrom?.trim() || undefined,
          chequeTo: draft.chequeTo?.trim() || undefined,
        }
      : {}),

    // Duties & Taxes fields retained only for Duties & Taxes
    ...(vis.showDutiesTaxesSection
      ? {
          taxType: draft.taxType ?? vis.availableTaxTypes[0],
          taxHead:
            draft.taxHead ??
            getAllowedTaxHeadsForType(draft.taxType ?? vis.availableTaxTypes[0])[0],
          tdsSectionCode:
            draft.taxType === 'TDS' || draft.taxType === 'TCS'
              ? draft.tdsSectionCode?.trim() || ANKE_TDS_SECTION_OPTIONS[0].code
              : undefined,
          taxRate: roundToPaise(Math.max(0, Number(draft.taxRate ?? 0) || 0)),
        }
      : {}),

    customUdfValues: { ...(draft.customUdfValues ?? {}) },
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextLedgers = [...ledgers];
  if (isAlter) nextLedgers[existingIdx] = savedRecord;
  else nextLedgers.push(savedRecord);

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
      entityType: 'LEDGER',
      entityId: savedRecord.id,
      action: isAlter ? 'ALTER' : 'CREATE',
      beforeSnapshot: existing
        ? {
            name: existing.name,
            group: existing.group,
            openingBalance: existing.openingBalance,
            openingType: existing.openingType,
            gstin: existing.gstin ?? null,
          }
        : null,
      afterSnapshot: {
        name: savedRecord.name,
        group: savedRecord.group,
        openingBalance: savedRecord.openingBalance,
        openingType: savedRecord.openingType,
        gstin: savedRecord.gstin ?? null,
      },
      timestamp: nowIso,
      note: isAlter
        ? `Altered ledger "${savedRecord.name}" under ${savedRecord.group}`
        : `Created ledger "${savedRecord.name}" under ${savedRecord.group}`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const openingSummary = computeOpeningBalanceSummary(nextLedgers, groups);
  showToast(
    isAlter
      ? `Saved changes to ledger "${savedRecord.name}".`
      : `Created ledger "${savedRecord.name}" under ${savedRecord.group}.`,
    'success',
    2000
  );

  return {
    success: true,
    ledger: savedRecord,
    ledgers: nextLedgers,
    openingSummary,
  };
}

function voucherReferencesLedger(
  voucher: AnkeVoucherRecord,
  ledgerId: string,
  ledgerNameKey: string
): boolean {
  if (!voucher || typeof voucher !== 'object') return false;
  const v = voucher as Record<string, unknown>;

  const directIdFields = [
    v.partyLedgerId,
    v.partyId,
    v.accountLedgerId,
    v.cashBankLedgerId,
    v.ledgerId,
    v.salesLedgerId,
    v.purchaseLedgerId,
  ];
  for (const field of directIdFields) {
    if (typeof field === 'string' && field.trim() === ledgerId) return true;
  }

  const directNameFields = [v.partyName, v.accountName, v.ledgerName];
  for (const field of directNameFields) {
    if (typeof field === 'string' && normalizeNameKey(field) === ledgerNameKey) return true;
  }

  if (Array.isArray(voucher.entries)) {
    for (const entry of voucher.entries) {
      if (!entry) continue;
      if (String(entry.ledgerId || '').trim() === ledgerId) return true;
      if (entry.ledgerName && normalizeNameKey(entry.ledgerName) === ledgerNameKey) return true;
    }
  }
  return false;
}

/**
 * Counts all vouchers across in-memory engine cache and every encrypted `vouchers_YYYY_YY.anke`
 * FY partition referencing `ledger` so deletion protection is airtight (Rule 11).
 */
export async function findLinkedVoucherCountForLedger(
  companyId: string,
  ledger: Pick<AnkeLedgerMasterRecord, 'id' | 'name'>,
  options: LedgerVaultOptions = {}
): Promise<number> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const ledgerNameKey = normalizeNameKey(ledger.name);

  const matchedVoucherIds = new Set<string>();
  let anonymousMatches = 0;

  const inspectList = (list: readonly AnkeVoucherRecord[]) => {
    for (const v of list) {
      if (!voucherReferencesLedger(v, ledger.id, ledgerNameKey)) continue;
      const vid = String(v.id || '').trim();
      if (vid) matchedVoucherIds.add(vid);
      else anonymousMatches += 1;
    }
  };

  inspectList(engine.listIndexedVouchers());

  const fyPartitions = await vault.listCompanyFyPartitions(safeId);
  for (const fy of fyPartitions) {
    const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(safeId, 'vouchers', {
      fy,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
    });
    if (vFile && Array.isArray(vFile.vouchers)) {
      inspectList(vFile.vouchers as AnkeVoucherRecord[]);
    }
  }

  return matchedVoucherIds.size + anonymousMatches;
}

/**
 * Strictly blocks deleting any ledger referenced by one or more vouchers across any
 * Financial Year partition (Rule 11), displaying a 2-second non-blocking Toast alert.
 */
export async function deleteLedgerMaster(
  companyId: string,
  ledgerId: string,
  options: LedgerVaultOptions = {}
): Promise<LedgerMutationResult> {
  const safeId = normalizeCompanyId(companyId);
  const vault = options.vault ?? ankeVaultEngine;
  const engine = options.accountingEngine ?? ankeAccountingEngine;
  const role = options.role ?? getActiveCompanyRole(safeId);

  const perm = checkRolePermission(safeId, 'canAlterMasters', { role });
  if (!perm.allowed) {
    return { success: false, error: perm.reason };
  }

  const { groups, ledgers } = await loadAllLedgers(safeId, options);
  const target = ledgers.find((l) => l.id === ledgerId);
  if (!target) {
    return { success: false, error: 'Ledger not found.' };
  }

  const linkedVoucherCount = await findLinkedVoucherCountForLedger(safeId, target, options);
  if (linkedVoucherCount > 0) {
    const err = `Cannot delete "${target.name}": ${linkedVoucherCount} linked voucher${
      linkedVoucherCount === 1 ? '' : 's'
    } reference this ledger (Rule 11).`;
    showToast(err, 'warning', 2000);
    return { success: false, error: err, linkedVoucherCount };
  }

  const nowIso = new Date().toISOString();
  const nextLedgers = ledgers.filter((l) => l.id !== target.id);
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
      entityType: 'LEDGER',
      entityId: target.id,
      action: 'DELETE',
      beforeSnapshot: {
        name: target.name,
        group: target.group,
        openingBalance: target.openingBalance,
        openingType: target.openingType,
      },
      afterSnapshot: null,
      timestamp: nowIso,
      note: `Deleted unused ledger "${target.name}" (${target.group})`,
    },
    {
      vault,
      passphraseOrCompanyKey: options.passphraseOrCompanyKey,
      skipCloudSync: options.skipCloudSync,
    }
  );

  const openingSummary = computeOpeningBalanceSummary(nextLedgers, groups);
  showToast(`Deleted ledger "${target.name}".`, 'info', 2000);
  return {
    success: true,
    ledgers: nextLedgers,
    openingSummary,
    linkedVoucherCount: 0,
  };
}

// ============================================================================
// 3. Pure HTML Renderers (Left-Overlay Group/State Drawers & Adaptive Form)
// ============================================================================

export function renderLedgerGroupDrawerHtml(
  query: string,
  groups: readonly AnkeAccountGroup[],
  activeGroupId: string
): string {
  const byId = new Map(groups.map((g) => [g.id, g.name]));
  const items = groups.map((g) => ({
    id: g.id,
    name: g.name,
    alias: g.alias ?? '',
    nature: g.nature,
    parentName: g.parentGroupId ? byId.get(g.parentGroupId) ?? 'Primary' : 'Primary',
  }));
  const matched = query.trim()
    ? fuzzyFilterRecords(items, query.trim(), ['name', 'alias', 'parentName', 'nature'])
    : items.sort((a, b) => a.name.localeCompare(b.name));

  const listHtml =
    matched.length === 0
      ? '<div class="anke-sec-hint">No matching accounting groups.</div>'
      : matched
          .map(
            (m) => `
              <button
                type="button"
                class="anke-lm-drawer-item${m.id === activeGroupId ? ' is-active' : ''}"
                data-lm-pick-group="${escapeAnkeHtml(m.id)}"
              >
                <span class="anke-lm-drawer-name">${escapeAnkeHtml(m.name)}</span>
                <span class="anke-lm-drawer-meta">${escapeAnkeHtml(m.parentName)} · ${escapeAnkeHtml(m.nature)}</span>
              </button>
            `
          )
          .join('');

  return `
    <div class="anke-gov-filter-form" data-lm-drawer="group">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-lm-group-search">Filter Account Group</label>
        <input
          id="anke-lm-group-search"
          type="text"
          class="anke-sec-input"
          data-lm-drawer-search="group"
          value="${escapeAnkeHtml(query)}"
          placeholder="Type e.g. debtors, bank, duties, sales..."
          autocomplete="off"
        />
      </div>
      <div class="anke-coa-search-results" data-lm-drawer-results="group">${listHtml}</div>
    </div>
  `;
}

export function renderLedgerStateDrawerHtml(
  query: string,
  activeStateCode: string
): string {
  const items: IndianGstState[] = query.trim()
    ? fuzzyFilterRecords([...INDIAN_GST_STATES], query.trim(), ['code', 'name'])
    : [...INDIAN_GST_STATES];

  const listHtml =
    items.length === 0
      ? '<div class="anke-sec-hint">No matching Indian GST state.</div>'
      : items
          .map(
            (s) => `
              <button
                type="button"
                class="anke-lm-drawer-item${s.code === activeStateCode ? ' is-active' : ''}"
                data-lm-pick-state="${escapeAnkeHtml(s.code)}"
              >
                <span class="anke-lm-drawer-name">${escapeAnkeHtml(s.code)} — ${escapeAnkeHtml(s.name)}</span>
                <span class="anke-lm-drawer-meta">2-digit GST State Code</span>
              </button>
            `
          )
          .join('');

  return `
    <div class="anke-gov-filter-form" data-lm-drawer="state">
      <div class="anke-sec-field">
        <label class="anke-sec-label" for="anke-lm-state-search">Filter State or 2-Digit Code</label>
        <input
          id="anke-lm-state-search"
          type="text"
          class="anke-sec-input"
          data-lm-drawer-search="state"
          value="${escapeAnkeHtml(query)}"
          placeholder="e.g. 24, Gujarat, 27, Maharashtra..."
          autocomplete="off"
        />
      </div>
      <div class="anke-coa-search-results" data-lm-drawer-results="state">${listHtml}</div>
    </div>
  `;
}

export function renderLedgerMasterFormHtml(params: {
  companyId: string;
  companyName: string;
  mode: 'CREATE' | 'ALTER';
  draft: LedgerMasterDraft;
  groups: readonly AnkeAccountGroup[];
  existingLedgers: readonly AnkeLedgerMasterRecord[];
  openingSummary: AnkeOpeningBalanceSummary;
  fieldErrors?: Record<string, string>;
  inlineModal?: boolean;
}): string {
  const {
    companyId,
    companyName,
    mode,
    draft,
    groups,
    existingLedgers,
    openingSummary,
    fieldErrors = {},
    inlineModal = false,
  } = params;

  const selectedGroup = groups.find((g) => g.id === draft.groupId) ?? groups[0];
  const vis = resolveLedgerSectionVisibility(selectedGroup, groups, companyId);

  const gstCheck = draft.gstin ? validateGstinChecksum(draft.gstin) : null;
  let gstStatusText = 'Enter 15-char GSTIN for automatic checksum & state verification';
  let gstStatusCls = '';
  if (fieldErrors.gstin) {
    gstStatusText = fieldErrors.gstin;
    gstStatusCls = ' is-error';
  } else if (draft.gstin && gstCheck) {
    if (gstCheck.valid) {
      gstStatusText = `Verified GSTIN · State ${gstCheck.stateCode} (${gstCheck.stateName}) · PAN ${gstCheck.pan}`;
      gstStatusCls = ' is-valid';
    } else {
      gstStatusText = gstCheck.error || 'Invalid GSTIN.';
      gstStatusCls = ' is-error';
    }
  }

  const candidateDefaultLedgers = existingLedgers.filter((l) => {
    if (l.id === draft.id) return false;
    const lg = groups.find((g) => g.id === l.groupId);
    if (!lg) return false;
    return vis.isDebtor ? lg.nature === 'INCOME' : lg.nature === 'EXPENSES';
  });

  const activeTaxType: AnkeTaxLedgerType =
    draft.taxType && vis.availableTaxTypes.includes(draft.taxType)
      ? draft.taxType
      : vis.availableTaxTypes[0];
  const allowedTaxHeads = getAllowedTaxHeadsForType(activeTaxType);
  const activeTaxHead: AnkeTaxLedgerHead =
    draft.taxHead && allowedTaxHeads.includes(draft.taxHead)
      ? draft.taxHead
      : allowedTaxHeads[0];

  const errHint = (key: string) =>
    fieldErrors[key]
      ? `<div class="anke-lm-status-line is-error" role="alert">${escapeAnkeHtml(fieldErrors[key])}</div>`
      : '';

  const partySectionHtml = vis.showPartySection
    ? `
      <section class="anke-lm-section" data-lm-section="PARTY">
        <div class="anke-lm-section-head">
          <h2 class="anke-lm-section-title">${
            vis.isDebtor ? 'Customer / Sundry Debtor Details' : 'Supplier / Sundry Creditor Details'
          }</h2>
          <span class="anke-lm-section-note">Address, Statutory GST/MSME & Credit Governance</span>
        </div>
        <div class="anke-lm-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-mailing">Mailing Name</label>
            <input id="anke-lm-mailing" type="text" class="anke-sec-input" data-lm-field="mailingName" data-anke-nav="1" value="${escapeAnkeHtml(draft.mailingName ?? '')}" placeholder="Name printed on invoices" autocomplete="off" />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-state-btn">State & 2-Digit GST Code</label>
            <button id="anke-lm-state-btn" type="button" class="anke-lm-group-trigger" data-lm-open-state-drawer="1" data-anke-nav="1">
              <span>${
                draft.stateCode && draft.stateName
                  ? `${escapeAnkeHtml(draft.stateCode)} — ${escapeAnkeHtml(draft.stateName)}`
                  : 'Select State (Enter / Click)'
              }</span>
              <span class="anke-lm-group-meta">Left Drawer</span>
            </button>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-pin">PIN Code</label>
            <input id="anke-lm-pin" type="text" maxlength="6" class="anke-sec-input" data-lm-field="pinCode" data-anke-nav="1" value="${escapeAnkeHtml(draft.pinCode ?? '')}" placeholder="6-digit PIN" autocomplete="off" />
            ${errHint('pinCode')}
          </div>

          <div class="anke-sec-field anke-lm-span-full">
            <label class="anke-sec-label" for="anke-lm-address">Full Mailing Address</label>
            <input id="anke-lm-address" type="text" class="anke-sec-input" data-lm-field="address" data-anke-nav="1" value="${escapeAnkeHtml(draft.address ?? '')}" placeholder="Street, Building, Industrial Estate, City" autocomplete="off" />
          </div>

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-mobile">Mobile</label>
            <input id="anke-lm-mobile" type="tel" class="anke-sec-input" data-lm-field="mobile" data-anke-nav="1" value="${escapeAnkeHtml(draft.mobile ?? '')}" placeholder="+91 98XXXXXXXX" autocomplete="off" />
            ${errHint('mobile')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-email">Email</label>
            <input id="anke-lm-email" type="email" class="anke-sec-input" data-lm-field="email" data-anke-nav="1" value="${escapeAnkeHtml(draft.email ?? '')}" placeholder="accounts@company.in" autocomplete="off" />
            ${errHint('email')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-pan">PAN</label>
            <input id="anke-lm-pan" type="text" maxlength="10" class="anke-sec-input" data-lm-field="pan" data-anke-nav="1" value="${escapeAnkeHtml(draft.pan ?? '')}" placeholder="ABCDE1234F" autocomplete="off" />
            ${errHint('pan')}
          </div>

          ${
            vis.showGstPartyFields
              ? `
                <div class="anke-sec-field">
                  <label class="anke-sec-label" for="anke-lm-gst-reg">GST Registration Type</label>
                  <select id="anke-lm-gst-reg" class="anke-sec-select" data-lm-field="gstRegistrationType" data-anke-nav="1">
                    ${ANKE_LEDGER_GST_REG_TYPES.map(
                      (t) =>
                        `<option value="${escapeAnkeHtml(t)}" ${(draft.gstRegistrationType ?? 'Unregistered') === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
                    ).join('')}
                  </select>
                </div>
                <div class="anke-sec-field anke-lm-span-2">
                  <label class="anke-sec-label" for="anke-lm-gstin">15-Char GSTIN</label>
                  <input id="anke-lm-gstin" type="text" maxlength="15" class="anke-sec-input" data-lm-field="gstin" data-anke-nav="1" value="${escapeAnkeHtml(draft.gstin ?? '')}" placeholder="24ABCDE1234F1Z5" autocomplete="off" />
                  <div class="anke-lm-status-line${gstStatusCls}" data-lm-gstin-status="1">${escapeAnkeHtml(gstStatusText)}</div>
                </div>
              `
              : ''
          }

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-msme-no">MSME Udyam Number (Sec 43B(h))</label>
            <input id="anke-lm-msme-no" type="text" class="anke-sec-input" data-lm-field="msmeUdyamNo" data-anke-nav="1" value="${escapeAnkeHtml(draft.msmeUdyamNo ?? '')}" placeholder="UDYAM-GJ-01-0012345" autocomplete="off" />
            ${errHint('msmeUdyamNo')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-msme-cat">MSME Category</label>
            <select id="anke-lm-msme-cat" class="anke-sec-select" data-lm-field="msmeCategory" data-anke-nav="1">
              <option value="">Not Applicable</option>
              ${(['Micro', 'Small', 'Medium'] as const)
                .map(
                  (c) =>
                    `<option value="${c}" ${draft.msmeCategory === c ? 'selected' : ''}>${c} Enterprise</option>`
                )
                .join('')}
            </select>
            ${errHint('msmeCategory')}
          </div>
          ${
            vis.showBillByBillField
              ? `
                <div class="anke-sec-field">
                  <label class="anke-sec-label" for="anke-lm-billwise">Maintain Balances Bill-by-Bill</label>
                  <select id="anke-lm-billwise" class="anke-sec-select" data-lm-field="maintainBillByBill" data-anke-nav="1">
                    <option value="true" ${draft.maintainBillByBill !== false ? 'selected' : ''}>Yes</option>
                    <option value="false" ${draft.maintainBillByBill === false ? 'selected' : ''}>No</option>
                  </select>
                </div>
              `
              : ''
          }

          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-credit-days">Default Credit Period (Days)</label>
            <input id="anke-lm-credit-days" type="number" min="0" step="1" class="anke-sec-input" data-lm-field="creditPeriodDays" data-anke-nav="1" value="${escapeAnkeHtml(String(draft.creditPeriodDays ?? 0))}" />
            ${errHint('creditPeriodDays')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-credit-limit">Credit Limit (₹)</label>
            <input id="anke-lm-credit-limit" type="number" min="0" step="0.01" class="anke-sec-input" data-lm-field="creditLimitAmount" data-anke-nav="1" value="${escapeAnkeHtml(String(draft.creditLimitAmount ?? 0))}" />
            ${errHint('creditLimitAmount')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-credit-action">On Credit Limit Breach</label>
            <select id="anke-lm-credit-action" class="anke-sec-select" data-lm-field="creditLimitAction" data-anke-nav="1">
              ${ANKE_CREDIT_LIMIT_ACTIONS.map(
                (a) =>
                  `<option value="${a}" ${(draft.creditLimitAction ?? 'Warn') === a ? 'selected' : ''}>${a}</option>`
              ).join('')}
            </select>
          </div>

          <div class="anke-sec-field anke-lm-span-2">
            <label class="anke-sec-label" for="anke-lm-default-ledger">${
              vis.isDebtor ? 'Default Sales Ledger Hint' : 'Default Purchase Ledger Hint'
            }</label>
            <select id="anke-lm-default-ledger" class="anke-sec-select" data-lm-field="defaultVoucherLedgerId" data-anke-nav="1">
              <option value="">— None (Choose during voucher entry) —</option>
              ${candidateDefaultLedgers
                .map(
                  (l) =>
                    `<option value="${escapeAnkeHtml(l.id)}" ${draft.defaultVoucherLedgerId === l.id ? 'selected' : ''}>${escapeAnkeHtml(l.name)} (${escapeAnkeHtml(l.group)})</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-default-tax">Default Tax Rate Hint (%)</label>
            <input id="anke-lm-default-tax" type="number" min="0" max="100" step="0.01" class="anke-sec-input" data-lm-field="defaultTaxRate" data-anke-nav="1" value="${
              draft.defaultTaxRate !== null && draft.defaultTaxRate !== undefined
                ? escapeAnkeHtml(String(draft.defaultTaxRate))
                : ''
            }" placeholder="e.g. 18" />
            ${errHint('defaultTaxRate')}
          </div>
        </div>
      </section>
    `
    : '';

  const bankSectionHtml = vis.showBankSection
    ? `
      <section class="anke-lm-section" data-lm-section="BANK">
        <div class="anke-lm-section-head">
          <h2 class="anke-lm-section-title">Bank Account &amp; Cheque Book Configuration</h2>
          <span class="anke-lm-section-note">NEFT/RTGS Export, BRS & Calibrated Cheque Range</span>
        </div>
        <div class="anke-lm-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-bank-name">Bank Name</label>
            <input id="anke-lm-bank-name" type="text" class="anke-sec-input" data-lm-field="bankName" data-anke-nav="1" value="${escapeAnkeHtml(draft.bankName ?? '')}" placeholder="e.g. HDFC Bank Ltd." autocomplete="off" />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-bank-holder">Account Holder Name</label>
            <input id="anke-lm-bank-holder" type="text" class="anke-sec-input" data-lm-field="bankAccountHolderName" data-anke-nav="1" value="${escapeAnkeHtml(draft.bankAccountHolderName ?? '')}" placeholder="Beneficiary legal name" autocomplete="off" />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-bank-acno">Account Number</label>
            <input id="anke-lm-bank-acno" type="text" class="anke-sec-input" data-lm-field="bankAccountNo" data-anke-nav="1" value="${escapeAnkeHtml(draft.bankAccountNo ?? '')}" placeholder="Bank A/c No." autocomplete="off" />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-bank-ifsc">IFSC Code</label>
            <input id="anke-lm-bank-ifsc" type="text" maxlength="11" class="anke-sec-input" data-lm-field="bankIfsc" data-anke-nav="1" value="${escapeAnkeHtml(draft.bankIfsc ?? '')}" placeholder="HDFC0001234" autocomplete="off" />
            ${errHint('bankIfsc')}
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-bank-branch">Branch</label>
            <input id="anke-lm-bank-branch" type="text" class="anke-sec-input" data-lm-field="bankBranch" data-anke-nav="1" value="${escapeAnkeHtml(draft.bankBranch ?? '')}" placeholder="City / Branch Name" autocomplete="off" />
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-chq-from">Cheque Book Range (From – To)</label>
            <div class="anke-lm-inline-row">
              <input id="anke-lm-chq-from" type="text" class="anke-sec-input" data-lm-field="chequeFrom" data-anke-nav="1" value="${escapeAnkeHtml(draft.chequeFrom ?? '')}" placeholder="000001" autocomplete="off" />
              <input id="anke-lm-chq-to" type="text" class="anke-sec-input" data-lm-field="chequeTo" data-anke-nav="1" value="${escapeAnkeHtml(draft.chequeTo ?? '')}" placeholder="000100" autocomplete="off" />
            </div>
            ${errHint('chequeRange')}
          </div>
        </div>
      </section>
    `
    : '';

  const dutiesSectionHtml = vis.showDutiesTaxesSection
    ? `
      <section class="anke-lm-section" data-lm-section="DUTIES_TAXES">
        <div class="anke-lm-section-head">
          <h2 class="anke-lm-section-title">Duties & Taxes Configuration</h2>
          <span class="anke-lm-section-note">Filtered automatically by active F11 statutory toggles</span>
        </div>
        <div class="anke-lm-grid">
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-tax-type">Tax Type</label>
            <select id="anke-lm-tax-type" class="anke-sec-select" data-lm-field="taxType" data-anke-nav="1">
              ${vis.availableTaxTypes
                .map(
                  (t) =>
                    `<option value="${escapeAnkeHtml(t)}" ${activeTaxType === t ? 'selected' : ''}>${escapeAnkeHtml(t)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-tax-head">Tax Head</label>
            <select id="anke-lm-tax-head" class="anke-sec-select" data-lm-field="taxHead" data-anke-nav="1">
              ${allowedTaxHeads
                .map(
                  (h) =>
                    `<option value="${escapeAnkeHtml(h)}" ${activeTaxHead === h ? 'selected' : ''}>${escapeAnkeHtml(h)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="anke-sec-field">
            <label class="anke-sec-label" for="anke-lm-tax-rate">Tax Rate (%)</label>
            <input id="anke-lm-tax-rate" type="number" min="0" max="100" step="0.01" class="anke-sec-input" data-lm-field="taxRate" data-anke-nav="1" value="${escapeAnkeHtml(String(draft.taxRate ?? 0))}" />
            ${errHint('taxRate')}
          </div>
          ${
            activeTaxType === 'TDS' || activeTaxType === 'TCS'
              ? `
                <div class="anke-sec-field anke-lm-span-full">
                  <label class="anke-sec-label" for="anke-lm-tds-sec">Statutory Section</label>
                  <select id="anke-lm-tds-sec" class="anke-sec-select" data-lm-field="tdsSectionCode" data-anke-nav="1">
                    ${ANKE_TDS_SECTION_OPTIONS.map(
                      (s) =>
                        `<option value="${escapeAnkeHtml(s.code)}" ${(draft.tdsSectionCode ?? ANKE_TDS_SECTION_OPTIONS[0].code) === s.code ? 'selected' : ''}>${escapeAnkeHtml(s.label)}</option>`
                    ).join('')}
                  </select>
                </div>
              `
              : ''
          }
        </div>
      </section>
    `
    : '';

  return `
    <div class="anke-lm-screen" data-anke-ledger-master="1" data-mode="${mode}" data-company-id="${escapeAnkeHtml(companyId)}">
      ${
        inlineModal
          ? ''
          : `
            <div class="anke-gov-header">
              <div>
                <h1 class="anke-gov-title">${
                  mode === 'ALTER' ? 'Ledger Master — Alteration' : 'Ledger Master — Creation'
                }</h1>
                <p class="anke-gov-subtitle">
                  Context-adaptive ledger creation synchronized with your 28-group Chart of Accounts and active F11 statutory settings.
                </p>
              </div>
              <div class="anke-gov-meta">
                <span class="anke-gov-meta-strong">${escapeAnkeHtml(companyName)}</span>
                <span aria-hidden="true">·</span>
                <span>${existingLedgers.length} Ledgers</span>
              </div>
            </div>
          `
      }

      <div data-lm-opening-diff-host="1">
        ${renderOpeningBalanceDifferenceBannerHtml(openingSummary)}
      </div>

      <form class="anke-lm-form" data-lm-form="1" novalidate>
        <section class="anke-lm-section" data-lm-section="CORE">
          <div class="anke-lm-section-head">
            <h2 class="anke-lm-section-title">Core Ledger Identity & Opening Balance</h2>
            <span class="anke-lm-section-note">${
              selectedGroup
                ? `${escapeAnkeHtml(selectedGroup.nature)} · Default ${escapeAnkeHtml(getDefaultOpeningSideForGroup(selectedGroup))}`
                : ''
            }</span>
          </div>
          <div class="anke-lm-grid">
            <div class="anke-sec-field">
              <label class="anke-sec-label" for="anke-lm-name">Ledger Name *</label>
              <input id="anke-lm-name" type="text" class="anke-sec-input" data-lm-field="name" data-anke-nav="1" value="${escapeAnkeHtml(draft.name)}" placeholder="e.g. Reliance Retail Ltd., HDFC Current A/c" autocomplete="off" required />
              ${errHint('name')}
            </div>

            <div class="anke-sec-field">
              <label class="anke-sec-label" for="anke-lm-alias">Alias / Short Code</label>
              <input id="anke-lm-alias" type="text" class="anke-sec-input" data-lm-field="alias" data-anke-nav="1" value="${escapeAnkeHtml(draft.alias ?? '')}" placeholder="Optional fast lookup code" autocomplete="off" />
            </div>

            <div class="anke-sec-field">
              <label class="anke-sec-label" for="anke-lm-group-btn">Under Group *</label>
              <button id="anke-lm-group-btn" type="button" class="anke-lm-group-trigger" data-lm-open-group-drawer="1" data-anke-nav="1">
                <span>${escapeAnkeHtml(selectedGroup?.name ?? 'Select Group')}</span>
                <span class="anke-lm-group-meta">${escapeAnkeHtml(selectedGroup?.nature ?? '')}</span>
              </button>
              ${errHint('groupId')}
            </div>

            <div class="anke-sec-field">
              <label class="anke-sec-label" for="anke-lm-opening">Opening Balance (₹)</label>
              <div class="anke-lm-inline-row">
                <input id="anke-lm-opening" type="number" min="0" step="0.01" class="anke-sec-input" data-lm-field="openingBalance" data-anke-nav="1" value="${escapeAnkeHtml(String(draft.openingBalance ?? 0))}" />
                <select id="anke-lm-opening-side" class="anke-sec-select anke-lm-side-select" data-lm-field="openingType" data-anke-nav="1" aria-label="Opening Balance Dr or Cr">
                  <option value="Dr" ${draft.openingType === 'Dr' ? 'selected' : ''}>Dr</option>
                  <option value="Cr" ${draft.openingType === 'Cr' ? 'selected' : ''}>Cr</option>
                </select>
              </div>
              ${errHint('openingBalance')}
            </div>

            <div class="anke-sec-field anke-lm-span-2">
              <label class="anke-sec-label">Live Company Opening Balance Check</label>
              <div class="anke-cm-fy-bar" data-lm-opening-bar="1">
                <span>Total Dr: ₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningDebit))}</span>
                <span>Total Cr: ₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.totalOpeningCredit))}</span>
                <span>${
                  openingSummary.hasDifference
                    ? `Diff: ₹ ${escapeAnkeHtml(formatInrAmount(openingSummary.differenceAmount))} ${escapeAnkeHtml(openingSummary.differenceSide)}`
                    : 'Balanced'
                }</span>
              </div>
            </div>
          </div>
        </section>

        ${partySectionHtml}
        ${bankSectionHtml}
        ${dutiesSectionHtml}

        <div data-lm-udf-host="1"></div>

        <div class="anke-lm-actions-bar">
          <div class="anke-lm-actions-group">
            ${
              mode === 'ALTER'
                ? '<button type="button" class="anke-sec-preset-btn" data-lm-delete-btn="1">Delete Ledger</button>'
                : '<span class="anke-lm-section-note">Ctrl+A Save · Enter Advance · Esc Step Back</span>'
            }
          </div>
          <div class="anke-lm-actions-group">
            <button type="button" class="anke-btn anke-btn-secondary" data-lm-cancel-btn="1">Cancel (Esc)</button>
            <button type="submit" class="anke-btn anke-btn-primary" data-lm-save-btn="1">${
              mode === 'ALTER' ? 'Save Alteration (Ctrl+A)' : 'Create Ledger (Ctrl+A)'
            }</button>
          </div>
        </div>
      </form>
    </div>
  `;
}

// ============================================================================
// 4. Shared Interactive Form Controller (Full-Width Shell & Inline Alt+C Modal)
// ============================================================================

interface MountedLedgerFormController {
  getDraft: () => LedgerMasterDraft;
  triggerSave: () => Promise<void>;
  handleEscape: () => boolean;
  isDrawerOpen: () => boolean;
  destroy: () => void;
}

function buildInitialDraft(
  groups: readonly AnkeAccountGroup[],
  existingLedger: AnkeLedgerMasterRecord | null,
  initialDraft?: Partial<LedgerMasterDraft>
): LedgerMasterDraft {
  const defaultGroup =
    groups.find((g) => g.id === (existingLedger?.groupId || initialDraft?.groupId)) ||
    groups.find((g) => g.id === 'GRP_SUNDRY_DEBTORS') ||
    groups[0];
  const defaultSide = getDefaultOpeningSideForGroup(defaultGroup);

  if (existingLedger) {
    return {
      ...existingLedger,
      groupId: defaultGroup.id,
      customUdfValues: { ...(existingLedger.customUdfValues ?? {}) },
    };
  }

  return {
    name: initialDraft?.name ?? '',
    alias: initialDraft?.alias ?? '',
    groupId: defaultGroup.id,
    openingBalance: initialDraft?.openingBalance ?? 0,
    openingType: initialDraft?.openingType ?? defaultSide,
    mailingName: initialDraft?.mailingName ?? '',
    address: initialDraft?.address ?? '',
    stateCode: initialDraft?.stateCode ?? '',
    stateName: initialDraft?.stateName ?? '',
    pinCode: initialDraft?.pinCode ?? '',
    mobile: initialDraft?.mobile ?? '',
    email: initialDraft?.email ?? '',
    gstRegistrationType: initialDraft?.gstRegistrationType ?? 'Unregistered',
    gstin: initialDraft?.gstin ?? '',
    pan: initialDraft?.pan ?? '',
    msmeUdyamNo: initialDraft?.msmeUdyamNo ?? '',
    msmeCategory: initialDraft?.msmeCategory ?? '',
    msmeHasWrittenAgreement: initialDraft?.msmeHasWrittenAgreement ?? false,
    maintainBillByBill: initialDraft?.maintainBillByBill ?? true,
    creditPeriodDays: initialDraft?.creditPeriodDays ?? 0,
    creditLimitAmount: initialDraft?.creditLimitAmount ?? 0,
    creditLimitAction: initialDraft?.creditLimitAction ?? 'Warn',
    creditLimitMode: initialDraft?.creditLimitMode ?? 'OFF',
    blockOnOverdueBills: initialDraft?.blockOnOverdueBills ?? false,
    interestRatePercent: initialDraft?.interestRatePercent ?? 0,
    interestCalculationBasis: initialDraft?.interestCalculationBasis ?? 'SIMPLE',
    interestGraceDays: initialDraft?.interestGraceDays ?? 0,
    defaultVoucherLedgerId: initialDraft?.defaultVoucherLedgerId ?? '',
    defaultTaxRate: initialDraft?.defaultTaxRate ?? null,
    bankName: initialDraft?.bankName ?? '',
    bankAccountHolderName: initialDraft?.bankAccountHolderName ?? '',
    bankAccountNo: initialDraft?.bankAccountNo ?? '',
    bankIfsc: initialDraft?.bankIfsc ?? '',
    bankBranch: initialDraft?.bankBranch ?? '',
    chequeFrom: initialDraft?.chequeFrom ?? '',
    chequeTo: initialDraft?.chequeTo ?? '',
    taxType: initialDraft?.taxType,
    taxHead: initialDraft?.taxHead,
    tdsSectionCode: initialDraft?.tdsSectionCode,
    taxRate: initialDraft?.taxRate ?? 0,
    customUdfValues: { ...(initialDraft?.customUdfValues ?? {}) },
  };
}

function mountLedgerFormCore(params: {
  formContainer: HTMLElement;
  companyId: string;
  companyName: string;
  mode: 'CREATE' | 'ALTER';
  groups: AnkeAccountGroup[];
  existingLedgers: AnkeLedgerMasterRecord[];
  udfDefinitions: AnkeCustomUdfDefinition[];
  initialDraft: LedgerMasterDraft;
  inlineModal: boolean;
  openDrawer: (kind: 'group' | 'state', title: string, html: string) => void;
  closeDrawer: () => void;
  getDrawerBodyEl: () => HTMLElement | null;
  vaultOptions: OpenLedgerMasterOptions;
  onDone: () => void;
}): MountedLedgerFormController {
  const {
    formContainer,
    companyId,
    companyName,
    mode,
    groups,
    udfDefinitions,
    inlineModal,
    openDrawer,
    closeDrawer,
    getDrawerBodyEl,
    vaultOptions,
    onDone,
  } = params;

  let existingLedgers = [...params.existingLedgers];
  let draft: LedgerMasterDraft = {
    ...params.initialDraft,
    customUdfValues: { ...(params.initialDraft.customUdfValues ?? {}) },
  };
  let fieldErrors: Record<string, string> = {};
  let activeDrawerKind: 'group' | 'state' | null = null;
  let drawerQuery = '';
  let udfHandle: AnkeDynamicUdfHandle | null = null;
  let destroyed = false;

  const updateOpeningPreviewDom = () => {
    const summary = computeProjectedOpeningSummary(existingLedgers, draft, groups);
    const diffHost = formContainer.querySelector<HTMLElement>('[data-lm-opening-diff-host="1"]');
    if (diffHost) {
      diffHost.innerHTML = renderOpeningBalanceDifferenceBannerHtml(summary);
    }
    const barEl = formContainer.querySelector<HTMLElement>('[data-lm-opening-bar="1"]');
    if (barEl) {
      barEl.innerHTML = `
        <span>Total Dr: ₹ ${escapeAnkeHtml(formatInrAmount(summary.totalOpeningDebit))}</span>
        <span>Total Cr: ₹ ${escapeAnkeHtml(formatInrAmount(summary.totalOpeningCredit))}</span>
        <span>${
          summary.hasDifference
            ? `Diff: ₹ ${escapeAnkeHtml(formatInrAmount(summary.differenceAmount))} ${escapeAnkeHtml(summary.differenceSide)}`
            : 'Balanced'
        }</span>
      `;
    }
  };

  const updateGstinStatusDom = () => {
    const statusEl = formContainer.querySelector<HTMLElement>('[data-lm-gstin-status="1"]');
    if (!statusEl) return;
    const gstinStr = String(draft.gstin || '').trim().toUpperCase();
    if (!gstinStr) {
      statusEl.className = 'anke-lm-status-line';
      statusEl.textContent = 'Enter 15-char GSTIN for automatic checksum & state verification';
      return;
    }
    const check = validateGstinChecksum(gstinStr);
    if (check.valid) {
      statusEl.className = 'anke-lm-status-line is-valid';
      statusEl.textContent = `Verified GSTIN · State ${check.stateCode} (${check.stateName}) · PAN ${check.pan}`;
      if (check.stateCode && check.stateName && !draft.stateCode) {
        draft.stateCode = check.stateCode;
        draft.stateName = check.stateName;
        const stateBtn = formContainer.querySelector<HTMLElement>('[data-lm-open-state-drawer="1"] > span');
        if (stateBtn) stateBtn.textContent = `${check.stateCode} — ${check.stateName}`;
      }
      if (check.pan && !draft.pan) {
        draft.pan = check.pan;
        const panInput = formContainer.querySelector<HTMLInputElement>('[data-lm-field="pan"]');
        if (panInput) panInput.value = check.pan;
      }
    } else {
      statusEl.className = 'anke-lm-status-line is-error';
      statusEl.textContent = check.error || 'Invalid GSTIN.';
    }
  };

  const bindDrawerContent = (kind: 'group' | 'state') => {
    const body = getDrawerBodyEl();
    if (!body) return;

    const searchInput = body.querySelector<HTMLInputElement>(`[data-lm-drawer-search="${kind}"]`);
    const bindItemClicks = () => {
      if (kind === 'group') {
        body.querySelectorAll<HTMLButtonElement>('[data-lm-pick-group]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const gid = btn.getAttribute('data-lm-pick-group');
            if (!gid) return;
            const grp = groups.find((g) => g.id === gid);
            if (!grp) return;
            draft.groupId = grp.id;
            draft.openingType = getDefaultOpeningSideForGroup(grp);
            activeDrawerKind = null;
            closeDrawer();
            renderForm('#anke-lm-opening');
          });
        });
      } else {
        body.querySelectorAll<HTMLButtonElement>('[data-lm-pick-state]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const scode = btn.getAttribute('data-lm-pick-state');
            const st = scode ? findIndianGstState(scode) : null;
            if (!st) return;
            draft.stateCode = st.code;
            draft.stateName = st.name;
            activeDrawerKind = null;
            closeDrawer();
            renderForm('#anke-lm-pin');
          });
        });
      }
    };

    searchInput?.addEventListener('input', () => {
      drawerQuery = searchInput.value;
      const html =
        kind === 'group'
          ? renderLedgerGroupDrawerHtml(drawerQuery, groups, draft.groupId)
          : renderLedgerStateDrawerHtml(drawerQuery, draft.stateCode ?? '');
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      const nextResults = parsed.querySelector(`[data-lm-drawer-results="${kind}"]`);
      const targetResults = body.querySelector(`[data-lm-drawer-results="${kind}"]`);
      if (nextResults && targetResults) {
        targetResults.innerHTML = nextResults.innerHTML;
        bindItemClicks();
      }
    });

    searchInput?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstBtn = body.querySelector<HTMLButtonElement>(
          kind === 'group' ? '[data-lm-pick-group]' : '[data-lm-pick-state]'
        );
        firstBtn?.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        activeDrawerKind = null;
        closeDrawer();
        formContainer.querySelector<HTMLElement>(
          kind === 'group' ? '#anke-lm-group-btn' : '#anke-lm-state-btn'
        )?.focus();
      }
    });

    bindItemClicks();
    searchInput?.focus();
  };

  const openSelectionDrawer = (kind: 'group' | 'state') => {
    activeDrawerKind = kind;
    drawerQuery = '';
    if (kind === 'group') {
      openDrawer(
        'group',
        'Select Under Group',
        renderLedgerGroupDrawerHtml('', groups, draft.groupId)
      );
    } else {
      openDrawer(
        'state',
        'Select Indian GST State',
        renderLedgerStateDrawerHtml('', draft.stateCode ?? '')
      );
    }
    bindDrawerContent(kind);
  };

  const triggerSave = async () => {
    if (destroyed) return;
    if (udfHandle) {
      draft.customUdfValues = udfHandle.getValues();
    }

    const res = await saveLedgerMaster(companyId, draft, {
      ...vaultOptions,
      udfDefinitions,
    });

    if (!res.success) {
      fieldErrors = res.fieldErrors ?? {};
      renderForm();
      return;
    }

    fieldErrors = {};
    if (res.ledgers) existingLedgers = res.ledgers;
    if (res.ledger) {
      vaultOptions.onSaved?.(res.ledger, existingLedgers);
    }
    onDone();
  };

  const triggerDelete = async () => {
    if (destroyed || mode !== 'ALTER' || !draft.id) return;
    const res = await deleteLedgerMaster(companyId, draft.id, vaultOptions);
    if (!res.success) return;
    if (res.ledgers) existingLedgers = res.ledgers;
    vaultOptions.onDeleted?.(draft.id, existingLedgers);
    onDone();
  };

  const renderForm = (focusSelector?: string) => {
    if (destroyed) return;
    if (udfHandle) {
      udfHandle.destroy();
      udfHandle = null;
    }

    const openingSummary = computeProjectedOpeningSummary(existingLedgers, draft, groups);
    formContainer.innerHTML = renderLedgerMasterFormHtml({
      companyId,
      companyName,
      mode,
      draft,
      groups,
      existingLedgers,
      openingSummary,
      fieldErrors,
      inlineModal,
    });

    // Mount active "LEDGER" Custom UDF fields via renderDynamicUdfFields (Rule 61)
    const udfHost = formContainer.querySelector<HTMLElement>('[data-lm-udf-host="1"]');
    if (udfHost && udfDefinitions.length > 0) {
      udfHandle = renderDynamicUdfFields(
        udfHost,
        'LEDGER',
        draft.customUdfValues ?? {},
        (nextValues) => {
          draft.customUdfValues = { ...nextValues };
        },
        { companyId, definitions: udfDefinitions }
      );
    }

    // Bind field updates
    formContainer.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-lm-field]').forEach((el) => {
      const fieldKey = el.getAttribute('data-lm-field') as keyof LedgerMasterDraft | null;
      if (!fieldKey) return;

      const syncField = () => {
        const val = el.value;
        if (fieldKey === 'openingBalance' || fieldKey === 'creditLimitAmount' || fieldKey === 'taxRate') {
          (draft as unknown as Record<string, unknown>)[fieldKey] = Number(val) || 0;
          if (fieldKey === 'openingBalance') updateOpeningPreviewDom();
        } else if (fieldKey === 'creditPeriodDays') {
          draft.creditPeriodDays = Math.max(0, Math.round(Number(val) || 0));
        } else if (fieldKey === 'defaultTaxRate') {
          draft.defaultTaxRate = val.trim() === '' ? null : Number(val) || 0;
        } else if (fieldKey === 'maintainBillByBill') {
          draft.maintainBillByBill = val !== 'false';
        } else if (fieldKey === 'openingType') {
          draft.openingType = val === 'Cr' ? 'Cr' : 'Dr';
          updateOpeningPreviewDom();
        } else if (fieldKey === 'taxType') {
          draft.taxType = val as AnkeTaxLedgerType;
          const allowed = getAllowedTaxHeadsForType(draft.taxType);
          draft.taxHead = allowed[0];
          renderForm('#anke-lm-tax-head');
          return;
        } else if (fieldKey === 'gstin') {
          draft.gstin = val.toUpperCase();
          updateGstinStatusDom();
        } else {
          (draft as unknown as Record<string, unknown>)[fieldKey] = val;
        }
      };

      el.addEventListener('input', syncField);
      el.addEventListener('change', syncField);
    });

    formContainer
      .querySelector<HTMLButtonElement>('[data-lm-open-group-drawer="1"]')
      ?.addEventListener('click', () => openSelectionDrawer('group'));

    formContainer
      .querySelector<HTMLButtonElement>('[data-lm-open-state-drawer="1"]')
      ?.addEventListener('click', () => openSelectionDrawer('state'));

    formContainer
      .querySelector<HTMLFormElement>('[data-lm-form="1"]')
      ?.addEventListener('submit', (e) => {
        e.preventDefault();
        void triggerSave();
      });

    formContainer
      .querySelector<HTMLButtonElement>('[data-lm-cancel-btn="1"]')
      ?.addEventListener('click', () => {
        onDone();
      });

    formContainer
      .querySelector<HTMLButtonElement>('[data-lm-delete-btn="1"]')
      ?.addEventListener('click', () => {
        void triggerDelete();
      });

    if (focusSelector) {
      formContainer.querySelector<HTMLElement>(focusSelector)?.focus();
    } else {
      formContainer.querySelector<HTMLElement>('#anke-lm-name')?.focus();
    }
  };

  renderForm('#anke-lm-name');

  return {
    getDraft: () => ({
      ...draft,
      customUdfValues: udfHandle ? udfHandle.getValues() : { ...(draft.customUdfValues ?? {}) },
    }),
    triggerSave,
    handleEscape: () => {
      if (activeDrawerKind) {
        const prev = activeDrawerKind;
        activeDrawerKind = null;
        closeDrawer();
        formContainer
          .querySelector<HTMLElement>(prev === 'group' ? '#anke-lm-group-btn' : '#anke-lm-state-btn')
          ?.focus();
        return true;
      }
      return false;
    },
    isDrawerOpen: () => activeDrawerKind !== null,
    destroy: () => {
      destroyed = true;
      if (udfHandle) {
        udfHandle.destroy();
        udfHandle = null;
      }
    },
  };
}

// ============================================================================
// 5. Public Screen & Inline Alt+C / Ctrl+Enter Modal Mount APIs
// ============================================================================

/**
 * Opens the full-width 60-30-10 Matte Ivory Context-Adaptive Ledger Master form
 * inside the unified Anke Cloud OS shell with Left-Overlay group/state drawers and
 * universal keyboard navigation (`↑`/`↓`, `Enter`, `Ctrl+A`, `Esc`).
 */
export async function openLedgerMasterForm(
  container: HTMLElement,
  options: OpenLedgerMasterOptions = {}
): Promise<AnkeLedgerMasterFormHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;

  await loadCompanyFeatureConfig(companyId, options);
  const allUdfs = await loadCompanyUdfDefinitions(companyId, options);
  const ledgerUdfs = allUdfs.filter((d) => d.active && d.targetEntity === 'LEDGER');
  const { groups, ledgers } = await loadAllLedgers(companyId, options);

  const existingLedger = options.ledgerId
    ? ledgers.find((l) => l.id === options.ledgerId) ?? null
    : null;
  const mode: 'CREATE' | 'ALTER' = existingLedger ? 'ALTER' : 'CREATE';
  const initialDraft = buildInitialDraft(groups, existingLedger, options.initialDraft);

  let destroyed = false;
  let core: MountedLedgerFormController | null = null;

  const shell = renderAnkeShell({
    container,
    screenBadge: mode === 'ALTER' ? 'Ledger Alteration' : 'Ledger Creation',
    screenTitle: mode === 'ALTER' ? `Alter Ledger — ${existingLedger?.name ?? ''}` : 'Create Ledger Master',
    alterationBadge: mode === 'ALTER',
    topbarMetaHtml: `<span>${escapeAnkeHtml(companyName)}</span>`,
    topbarShortcuts: [
      { id: 'lm-top-save', shortcut: 'Ctrl+A', label: 'Accept & Save', variant: 'topbar', onClick: () => void core?.triggerSave() },
      { id: 'lm-top-close', shortcut: 'Esc', label: 'Close', variant: 'topbar', onClick: () => handleEscape() },
    ],
    mainHtml: '<div data-lm-shell-host="1"></div>',
    leftDrawer: {
      title: 'Select Under Group',
      subtitle: '28-group Indian Chart of Accounts',
      optionsHtml: '',
      contextHintHtml: '<span>Type to fuzzy filter · Enter to select · Esc to close</span>',
      open: false,
      onCloseClick: () => {
        core?.handleEscape();
      },
    },
    footerLeftHtml: '<span>↑/↓ Navigate · Enter Advance · Ctrl+A Save Ledger · Esc Step Back</span>',
    footerActions: [
      { id: 'lm-foot-save', shortcut: 'Ctrl+A', label: mode === 'ALTER' ? 'Save Alteration' : 'Create Ledger', variant: 'primary', onClick: () => void core?.triggerSave() },
      { id: 'lm-foot-close', shortcut: 'Esc', label: 'Cancel', variant: 'secondary', onClick: () => handleEscape() },
    ],
  });

  const mainEl = shell.mainEl ?? container;
  const hostEl = mainEl.querySelector<HTMLElement>('[data-lm-shell-host="1"]') ?? mainEl;

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    core?.destroy();
    keyboard.destroy();
    shell.destroy();
  };

  const handleEscape = () => {
    if (destroyed) return;
    if (core?.handleEscape()) return;
    destroy();
    options.onClose?.();
  };

  core = mountLedgerFormCore({
    formContainer: hostEl,
    companyId,
    companyName,
    mode,
    groups,
    existingLedgers: ledgers,
    udfDefinitions: ledgerUdfs,
    initialDraft,
    inlineModal: false,
    openDrawer: (_kind, title, html) => {
      shell.updateLeftDrawer({ title, optionsHtml: html });
      shell.setLeftDrawerOpen(true);
    },
    closeDrawer: () => {
      shell.setLeftDrawerOpen(false);
    },
    getDrawerBodyEl: () => shell.leftDrawerBodyEl,
    vaultOptions: options,
    onDone: () => {
      destroy();
      options.onClose?.();
    },
  });

  const keyboard = attachUniversalAnkeKeyboard(mainEl, {
    isLeftDrawerOpen: () => Boolean(core?.isDrawerOpen()),
    onSave: () => {
      void core?.triggerSave();
    },
    onEscape: () => handleEscape(),
    companyId,
    screenName: 'Ledger Master',
  });

  return {
    shell,
    keyboard,
    getDraft: () => core!.getDraft(),
    destroy,
  };
}

/**
 * Opens an inline `Alt+C` (Quick Create) or `Ctrl+Enter` (In-Place Alteration) Ledger
 * Master modal over the active voucher/report screen without losing caller context.
 */
export async function openInlineAltCLedgerModal(
  options: OpenInlineAltCLedgerModalOptions = {}
): Promise<AnkeInlineLedgerModalHandle> {
  const activeCtx = getActiveCompanyContext();
  const companyId = normalizeCompanyId(options.companyId || activeCtx?.companyId || 'CMP_10001');
  const companyName = options.companyName || activeCtx?.name || companyId;
  const host = options.hostElement ?? document.body;

  await loadCompanyFeatureConfig(companyId, options);
  const allUdfs = await loadCompanyUdfDefinitions(companyId, options);
  const ledgerUdfs = allUdfs.filter((d) => d.active && d.targetEntity === 'LEDGER');
  const { groups, ledgers } = await loadAllLedgers(companyId, options);

  const existingLedger = options.ledgerId
    ? ledgers.find((l) => l.id === options.ledgerId) ?? null
    : null;
  const mode: 'CREATE' | 'ALTER' = existingLedger ? 'ALTER' : 'CREATE';
  const initialDraft = buildInitialDraft(groups, existingLedger, options.initialDraft);
  const titleText =
    options.modalTitle ||
    (mode === 'ALTER'
      ? `Alter Ledger (Ctrl+Enter) — ${existingLedger?.name ?? ''}`
      : 'Quick Create Ledger (Alt+C)');

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-lm-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', titleText);
  backdrop.innerHTML = `
    <div class="anke-lm-modal-card">
      <div class="anke-lm-modal-header">
        <div>
          <h2 class="anke-lm-modal-title">${escapeAnkeHtml(titleText)}</h2>
          <div class="anke-lm-modal-sub">${escapeAnkeHtml(companyName)} · Ctrl+A Save · Esc Close</div>
        </div>
        <button type="button" class="anke-btn anke-btn-secondary" data-lm-modal-close="1">Close (Esc)</button>
      </div>
      <div class="anke-lm-modal-body">
        <aside class="anke-lm-modal-drawer" data-lm-modal-drawer="1" hidden>
          <div class="anke-lm-modal-drawer-head">
            <span data-lm-modal-drawer-title="1">Select Group</span>
            <button type="button" class="anke-sec-preset-btn" data-lm-modal-drawer-close="1">Esc</button>
          </div>
          <div class="anke-lm-modal-drawer-body" data-lm-modal-drawer-body="1"></div>
        </aside>
        <div data-lm-modal-form-host="1"></div>
      </div>
    </div>
  `;

  host.appendChild(backdrop);

  const formHost = backdrop.querySelector<HTMLElement>('[data-lm-modal-form-host="1"]')!;
  const drawerEl = backdrop.querySelector<HTMLElement>('[data-lm-modal-drawer="1"]')!;
  const drawerTitleEl = backdrop.querySelector<HTMLElement>('[data-lm-modal-drawer-title="1"]')!;
  const drawerBodyEl = backdrop.querySelector<HTMLElement>('[data-lm-modal-drawer-body="1"]')!;

  let open = true;
  let core: MountedLedgerFormController | null = null;

  const close = () => {
    if (!open) return;
    open = false;
    core?.destroy();
    keyboard.destroy();
    backdrop.remove();
    options.onClose?.();
  };

  const handleEscape = () => {
    if (!open) return;
    if (core?.handleEscape()) return;
    close();
  };

  backdrop
    .querySelector<HTMLButtonElement>('[data-lm-modal-close="1"]')
    ?.addEventListener('click', () => close());
  backdrop
    .querySelector<HTMLButtonElement>('[data-lm-modal-drawer-close="1"]')
    ?.addEventListener('click', () => {
      core?.handleEscape();
    });

  core = mountLedgerFormCore({
    formContainer: formHost,
    companyId,
    companyName,
    mode,
    groups,
    existingLedgers: ledgers,
    udfDefinitions: ledgerUdfs,
    initialDraft,
    inlineModal: true,
    openDrawer: (_kind, title, html) => {
      drawerTitleEl.textContent = title;
      drawerBodyEl.innerHTML = html;
      drawerEl.hidden = false;
    },
    closeDrawer: () => {
      drawerEl.hidden = true;
      drawerBodyEl.innerHTML = '';
    },
    getDrawerBodyEl: () => drawerBodyEl,
    vaultOptions: options,
    onDone: () => close(),
  });

  const keyboard = attachUniversalAnkeKeyboard(backdrop, {
    isLeftDrawerOpen: () => Boolean(core?.isDrawerOpen()),
    onSave: () => {
      void core?.triggerSave();
    },
    onEscape: () => handleEscape(),
    companyId,
    screenName: mode === 'ALTER' ? 'Alter Ledger Modal' : 'Quick Create Ledger Modal',
  });

  return {
    close,
    isOpen: () => open,
    getDraft: () => core!.getDraft(),
  };
}
