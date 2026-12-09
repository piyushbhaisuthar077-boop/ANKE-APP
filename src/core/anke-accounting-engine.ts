/**
 * ANKE CLOUD OS — CORE ACCOUNTING ENGINE, VALIDATION GUARDS, SUB-SECOND INDEX & LEGACY VAULT BRIDGE
 * Enforces Rules 4, 12, 14, 28, 38, 39, 65, 66, 67, 91, and 92 from PROJECT_ARCHITECTURE.md.
 *
 * Capabilities:
 * 1. Double-Entry & 1-Paisa Reconciliation Guard (`Total Debit === Total Credit` to ₹0.01).
 * 2. Automatic `Round Off (+/- ₹0.50)` calculation & negative cash/stock warnings.
 * 3. Indian Financial Year (`1 April – 31 March`) date validation + book-lock guard.
 * 4. XSS & CSV Formula-Injection input sanitization (`=`, `+`, `-`, `@`, `\t`, `\r`).
 * 5. Sub-Second In-Memory `Map` Lookup Index for Ledgers, Stock Items, HSN/SAC, Vouchers, & Closing Balances.
 * 6. One-time silent Legacy `localStorage` -> AES-256 Encrypted `.anke` Vault Auto-Migration Bridge.
 */

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeCompanyFeatures,
  AnkeCompanyFile,
  AnkeEditLogEntry,
  AnkeEditLogFile,
  AnkeInventoryFile,
  AnkeMastersFile,
  AnkeVaultEngine,
  AnkeVouchersFile,
  ankeVaultEngine,
  normalizeCompanyId,
  normalizeFyKey,
} from './anke-vault-engine';

// ============================================================================
// Core Accounting Types
// ============================================================================

export type AnkeEntrySide = 'Dr' | 'Cr';

export interface AnkePostingEntry {
  ledgerId?: string;
  ledgerName?: string;
  side: AnkeEntrySide;
  amount: number;
  narration?: string;
  billRef?: string;
  [key: string]: unknown;
}

export interface AnkeDoubleEntryValidationResult {
  valid: boolean;
  errors: string[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  diffPaise: number;
}

export interface AnkeRoundOffResult {
  rawAmount: number;
  roundedTotal: number;
  roundOffDelta: number;
  side: 'Cr' | 'Dr' | 'NONE';
}

export interface AnkeFinancialYearBounds {
  fyKey: string;
  fyLabel: string;
  fyStart: string;
  fyEnd: string;
}

export interface AnkeDateValidationResult {
  valid: boolean;
  reason?: string;
  isoDate: string;
  fyStart: string;
  fyEnd: string;
  fyKey: string;
}

export interface AnkeLedgerBalance {
  ledgerId: string;
  amount: number;
  side: AnkeEntrySide;
  netDr: number;
}

export interface AnkeNegativeWarning {
  kind: 'NEGATIVE_CASH' | 'NEGATIVE_STOCK';
  entityId: string;
  entityName: string;
  projectedValue: number;
  message: string;
}

export interface AnkeLedgerRecord {
  id: string;
  name: string;
  group?: string;
  parent?: string;
  openingBalance?: number;
  openingType?: AnkeEntrySide | string;
  gstin?: string;
  state?: string;
  stateCode?: string;
  [key: string]: unknown;
}

export interface AnkeStockItemRecord {
  id: string;
  name: string;
  hsn?: string;
  hsnCode?: string;
  unit?: string;
  uom?: string;
  gstRate?: number;
  enableGst?: boolean;
  enableQuantity?: boolean;
  openingQty?: number;
  qty?: number;
  stockQty?: number;
  rate?: number;
  salePrice?: number;
  [key: string]: unknown;
}

export interface AnkeVoucherRecord {
  id: string;
  voucherNo?: string;
  invoiceNo?: string;
  number?: string;
  type?: string;
  voucherType?: string;
  date?: string;
  status?: string;
  cancelled?: boolean;
  entries?: AnkePostingEntry[];
  items?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface AnkeCompanyRecord {
  id?: string;
  companyId?: string;
  name?: string;
  gstin?: string;
  state?: string;
  stateName?: string;
  stateCode?: string;
  address?: string;
  fy?: string;
  fyStart?: string;
  fyEnd?: string;
  lockDate?: string | null;
  features?: Partial<AnkeCompanyFeatures> | Record<string, boolean>;
  voucherNumbering?: Record<string, unknown>;
}

export interface AnkeErpStateLike {
  company?: AnkeCompanyRecord;
  ledgers?: AnkeLedgerRecord[];
  stockItems?: AnkeStockItemRecord[];
  items?: AnkeStockItemRecord[];
  vouchers?: AnkeVoucherRecord[];
  groups?: Record<string, unknown>[];
  costCenters?: Record<string, unknown>[];
  taxSlabs?: Record<string, unknown>[];
  priceLists?: Record<string, unknown>[];
  godowns?: Record<string, unknown>[];
  batches?: Record<string, unknown>[];
  boms?: Record<string, unknown>[];
  units?: Record<string, unknown>[];
  billReferences?: Record<string, unknown>[];
  [key: string]: unknown;
}

export interface AnkeAccountGroupIndexRecord {
  id: string;
  name: string;
  alias?: string;
  nature?: 'ASSETS' | 'LIABILITIES' | 'INCOME' | 'EXPENSES' | string;
  affectsGrossProfit?: boolean;
  parentGroupId?: string | null;
  isSystemDefault?: boolean;
  [key: string]: unknown;
}

export interface AnkeIndexStats {
  groupCount: number;
  ledgerCount: number;
  stockItemCount: number;
  hsnCount: number;
  voucherCount: number;
  rebuildMs: number;
}

export interface AnkeLegacyMigrationResult {
  migrated: boolean;
  alreadyMigrated: boolean;
  companyId: string;
  counts: {
    ledgers: number;
    stockItems: number;
    vouchers: number;
    fyPartitions: string[];
  };
  state: AnkeErpStateLike | null;
}

// ============================================================================
// 1. Fixed-Point 1-Paisa Precision & Auto Round Off (Rules 12 & 39)
// ============================================================================

export function roundToPaise(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function toPaise(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

/**
 * Computes automatic Indian invoice `Round Off (+/- ₹0.50)` adjustment (Rule 12).
 * Positive delta means adding paise to reach the nearest whole rupee (`Cr` on Sales),
 * negative delta means deducting paise (`Dr` on Sales).
 */
export function computeAutoRoundOff(rawAmount: number): AnkeRoundOffResult {
  const cleanRaw = roundToPaise(rawAmount);
  const roundedTotal = Math.round(cleanRaw);
  const delta = roundToPaise(roundedTotal - cleanRaw);
  const boundedDelta = Math.abs(delta) <= 0.5 ? delta : roundToPaise(Math.sign(delta) * 0.5);
  const finalTotal = roundToPaise(cleanRaw + boundedDelta);

  return {
    rawAmount: cleanRaw,
    roundedTotal: finalTotal,
    roundOffDelta: boundedDelta,
    side: boundedDelta > 0 ? 'Cr' : boundedDelta < 0 ? 'Dr' : 'NONE',
  };
}

// ============================================================================
// 2. Double-Entry & 1-Paisa Reconciliation Guard (Rules 4, 14, 39)
// ============================================================================

/**
 * Validates every accounting voucher before save:
 * - Blocks empty postings or single-sided entries.
 * - Blocks missing/empty ledger IDs and names.
 * - Blocks zero, negative, or non-finite posting amounts.
 * - Enforces `Total Debit === Total Credit` down to exact `₹0.01` (1 paisa).
 */
export function validateDoubleEntry(
  entries: AnkePostingEntry[] | null | undefined
): AnkeDoubleEntryValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      valid: false,
      errors: ['Voucher must contain at least one Debit and one Credit ledger entry.'],
      totalDebit: 0,
      totalCredit: 0,
      difference: 0,
      diffPaise: 0,
    };
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;
  let debitLines = 0;
  let creditLines = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const rowLabel = `Row ${i + 1}`;
    const ledgerId = String(entry?.ledgerId ?? '').trim();
    const ledgerName = String(entry?.ledgerName ?? '').trim();

    if (!ledgerId && !ledgerName) {
      errors.push(`${rowLabel}: Ledger account is required (empty-ledger posting blocked).`);
    }

    if (entry?.side !== 'Dr' && entry?.side !== 'Cr') {
      errors.push(`${rowLabel}: Entry side must be 'Dr' or 'Cr'.`);
      continue;
    }

    const rawAmt = Number(entry.amount);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
      errors.push(`${rowLabel} (${ledgerName || ledgerId || 'Ledger'}): Amount must be greater than ₹0.00.`);
      continue;
    }

    const amtPaise = toPaise(rawAmt);
    if (amtPaise <= 0) {
      errors.push(`${rowLabel} (${ledgerName || ledgerId || 'Ledger'}): Amount must be at least ₹0.01.`);
      continue;
    }

    if (entry.side === 'Dr') {
      totalDebitPaise += amtPaise;
      debitLines += 1;
    } else {
      totalCreditPaise += amtPaise;
      creditLines += 1;
    }
  }

  if (debitLines === 0) {
    errors.push('Voucher requires at least one Debit (Dr) ledger entry.');
  }
  if (creditLines === 0) {
    errors.push('Voucher requires at least one Credit (Cr) ledger entry.');
  }
  if (totalDebitPaise <= 0 || totalCreditPaise <= 0) {
    errors.push('Voucher total cannot be zero.');
  }

  const diffPaise = Math.abs(totalDebitPaise - totalCreditPaise);
  const totalDebit = roundToPaise(totalDebitPaise / 100);
  const totalCredit = roundToPaise(totalCreditPaise / 100);
  const difference = roundToPaise(diffPaise / 100);

  if (diffPaise !== 0) {
    errors.push(
      `Double-entry mismatch: Total Debit (₹${totalDebit.toFixed(2)}) ≠ Total Credit (₹${totalCredit.toFixed(2)}). Difference: ₹${difference.toFixed(2)}.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    totalDebit,
    totalCredit,
    difference,
    diffPaise,
  };
}

/**
 * Checks for negative Cash balance (Cr) or negative Stock quantity warnings (Rule 14).
 * Non-blocking: returns warnings so the user can be notified via a 2-second corner toast.
 */
export function checkNegativeCashAndStockWarnings(
  engine: AnkeAccountingEngine,
  draft: {
    entries?: AnkePostingEntry[];
    outwardItems?: Array<{ itemId?: string; itemName?: string; qty: number }>;
  }
): AnkeNegativeWarning[] {
  const warnings: AnkeNegativeWarning[] = [];

  if (Array.isArray(draft.entries)) {
    for (const entry of draft.entries) {
      if (entry.side !== 'Cr' || !entry.amount || entry.amount <= 0) continue;
      const ledger =
        (entry.ledgerId ? engine.getLedgerById(entry.ledgerId) : null) ||
        (entry.ledgerName ? engine.getLedgerByName(entry.ledgerName) : null);
      if (!ledger) continue;
      const groupName = String(ledger.group || ledger.parent || '').toLowerCase();
      if (!groupName.includes('cash')) continue;

      const currBal = engine.getLedgerClosingBalance(ledger.id);
      const projectedNetDr = roundToPaise(currBal.netDr - entry.amount);
      if (projectedNetDr < -0.005) {
        warnings.push({
          kind: 'NEGATIVE_CASH',
          entityId: ledger.id,
          entityName: ledger.name,
          projectedValue: projectedNetDr,
          message: `Warning: Negative Cash balance in ${ledger.name} (₹${Math.abs(projectedNetDr).toFixed(2)} Cr).`,
        });
      }
    }
  }

  if (Array.isArray(draft.outwardItems)) {
    const qtyByItem = new Map<string, { name: string; qty: number }>();
    for (const row of draft.outwardItems) {
      const q = Number(row.qty) || 0;
      if (q <= 0) continue;
      const item =
        (row.itemId ? engine.getStockItemById(row.itemId) : null) ||
        (row.itemName ? engine.getStockItemByName(row.itemName) : null);
      if (!item || item.enableQuantity === false) continue;

      const prev = qtyByItem.get(item.id) || { name: item.name, qty: 0 };
      prev.qty += q;
      qtyByItem.set(item.id, prev);
    }

    for (const [itemId, req] of qtyByItem.entries()) {
      const currentQty = engine.getStockClosingQty(itemId);
      const projectedQty = roundToPaise(currentQty - req.qty);
      if (projectedQty < 0) {
        warnings.push({
          kind: 'NEGATIVE_STOCK',
          entityId: itemId,
          entityName: req.name,
          projectedValue: projectedQty,
          message: `Warning: Negative Stock for ${req.name} (Closing Qty: ${projectedQty}).`,
        });
      }
    }
  }

  return warnings;
}

// ============================================================================
// 3. Financial Year (1 April – 31 March) & Input Sanitization (Rules 12, 28, 91)
// ============================================================================

function parseIsoCalendarDate(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function getActiveFinancialYearBounds(
  companyOrIsoDate?: AnkeCompanyRecord | string | null
): AnkeFinancialYearBounds {
  if (companyOrIsoDate && typeof companyOrIsoDate === 'object') {
    const startOk = companyOrIsoDate.fyStart ? parseIsoCalendarDate(companyOrIsoDate.fyStart) : null;
    const endOk = companyOrIsoDate.fyEnd ? parseIsoCalendarDate(companyOrIsoDate.fyEnd) : null;
    if (startOk && endOk) {
      const startYear = startOk.year;
      const endShort = String(endOk.year % 100).padStart(2, '0');
      return {
        fyKey: `${startYear}_${endShort}`,
        fyLabel: `${startYear}-${endShort}`,
        fyStart: companyOrIsoDate.fyStart!,
        fyEnd: companyOrIsoDate.fyEnd!,
      };
    }
  }

  let refYear: number;
  let refMonth: number;
  if (typeof companyOrIsoDate === 'string' && parseIsoCalendarDate(companyOrIsoDate)) {
    const parts = parseIsoCalendarDate(companyOrIsoDate)!;
    refYear = parts.year;
    refMonth = parts.month;
  } else {
    const now = new Date();
    refYear = now.getFullYear();
    refMonth = now.getMonth() + 1;
  }

  const startYear = refMonth >= 4 ? refYear : refYear - 1;
  const endYear = startYear + 1;
  const endShort = String(endYear % 100).padStart(2, '0');

  return {
    fyKey: `${startYear}_${endShort}`,
    fyLabel: `${startYear}-${endShort}`,
    fyStart: `${startYear}-04-01`,
    fyEnd: `${endYear}-03-31`,
  };
}

/**
 * Validates that a voucher date is a real calendar date falling within the active
 * company's Financial Year (`1 April – 31 March`) and after any configured `lockDate`.
 */
export function validateDateWithinFinancialYear(
  isoDate: string,
  companyOrBounds?: AnkeCompanyRecord | AnkeFinancialYearBounds | null
): AnkeDateValidationResult {
  const cleaned = String(isoDate || '').trim();
  const bounds: AnkeFinancialYearBounds =
    companyOrBounds && 'fyKey' in companyOrBounds && 'fyStart' in companyOrBounds && 'fyEnd' in companyOrBounds
      ? (companyOrBounds as AnkeFinancialYearBounds)
      : getActiveFinancialYearBounds(companyOrBounds as AnkeCompanyRecord | null | undefined);

  const parsed = parseIsoCalendarDate(cleaned);
  if (!parsed) {
    return {
      valid: false,
      reason: `Invalid voucher date "${cleaned}". Expected YYYY-MM-DD.`,
      isoDate: cleaned,
      fyStart: bounds.fyStart,
      fyEnd: bounds.fyEnd,
      fyKey: bounds.fyKey,
    };
  }

  if (cleaned < bounds.fyStart || cleaned > bounds.fyEnd) {
    return {
      valid: false,
      reason: `Voucher date ${cleaned} is outside active Financial Year (${bounds.fyStart} to ${bounds.fyEnd}).`,
      isoDate: cleaned,
      fyStart: bounds.fyStart,
      fyEnd: bounds.fyEnd,
      fyKey: bounds.fyKey,
    };
  }

  const lockDate =
    companyOrBounds && typeof companyOrBounds === 'object' && 'lockDate' in companyOrBounds
      ? String((companyOrBounds as AnkeCompanyRecord).lockDate || '').trim()
      : '';
  if (lockDate && parseIsoCalendarDate(lockDate) && cleaned <= lockDate) {
    return {
      valid: false,
      reason: `Books are locked up to ${lockDate}. Voucher date ${cleaned} cannot be posted or altered.`,
      isoDate: cleaned,
      fyStart: bounds.fyStart,
      fyEnd: bounds.fyEnd,
      fyKey: bounds.fyKey,
    };
  }

  return {
    valid: true,
    isoDate: cleaned,
    fyStart: bounds.fyStart,
    fyEnd: bounds.fyEnd,
    fyKey: bounds.fyKey,
  };
}

/**
 * Sanitizes free-text accounting inputs (narration, ledger/item names, addresses)
 * to strip XSS script/HTML tags and control characters while keeping business text intact (Rule 91).
 */
export function sanitizeTextInput(value: unknown, maxLength = 500): string {
  const raw = String(value ?? '');
  const withoutScripts = raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();

  if (maxLength > 0 && withoutScripts.length > maxLength) {
    return withoutScripts.slice(0, maxLength).trim();
  }
  return withoutScripts;
}

export function escapeHtmlText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) before
 * exporting any cell to CSV / Excel (Rule 91).
 */
export function sanitizeCsvCell(value: unknown): string {
  const cleaned = sanitizeTextInput(value, 2000);
  if (!cleaned) return '';

  // Allow purely numeric negative numbers (e.g. "-125.50") without mangling accounting sign,
  // while neutralizing formula expressions like "-1+1", "=SUM(A1)", "+CMD", "@SUM(A1)".
  const isPureNumeric = /^-?\d+(\.\d+)?$/.test(cleaned);
  let safe = cleaned;
  if (!isPureNumeric && /^[=+\-@\t\r]/.test(safe)) {
    safe = `'${safe}`;
  }

  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// ============================================================================
// 4. Sub-Second In-Memory Lookup Index (Rule 92)
// ============================================================================

function normalizeLookupKey(text: unknown): string {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function getStockListFromState(state: AnkeErpStateLike): AnkeStockItemRecord[] {
  if (Array.isArray(state.stockItems) && state.stockItems.length > 0) return state.stockItems;
  if (Array.isArray(state.items)) return state.items;
  return Array.isArray(state.stockItems) ? state.stockItems : [];
}

function isOpeningCredit(ledger: AnkeLedgerRecord): boolean {
  const t = String(ledger.openingType || '').trim().toLowerCase();
  if (t === 'cr' || t === 'credit') return true;
  if (t === 'dr' || t === 'debit') return false;
  const grp = String(ledger.group || ledger.parent || '').toLowerCase();
  return (
    grp.includes('creditor') ||
    grp.includes('liabilit') ||
    grp.includes('capital') ||
    grp.includes('sales') ||
    grp.includes('income') ||
    grp.includes('duties') ||
    grp.includes('tax') ||
    grp.includes('loan')
  );
}

export class AnkeAccountingEngine {
  private groupsById = new Map<string, AnkeAccountGroupIndexRecord>();
  private groupsByName = new Map<string, AnkeAccountGroupIndexRecord>();
  private childGroupsByParentId = new Map<string, AnkeAccountGroupIndexRecord[]>();
  private ledgersById = new Map<string, AnkeLedgerRecord>();
  private ledgersByName = new Map<string, AnkeLedgerRecord>();
  private stockItemsById = new Map<string, AnkeStockItemRecord>();
  private stockItemsByName = new Map<string, AnkeStockItemRecord>();
  private stockItemsByHsn = new Map<string, AnkeStockItemRecord[]>();
  private vouchersById = new Map<string, AnkeVoucherRecord>();
  private vouchersByNumber = new Map<string, AnkeVoucherRecord>();
  private ledgerBalancesById = new Map<string, AnkeLedgerBalance>();
  private stockQtyByItemId = new Map<string, number>();

  private indexedCompanyId: string | null = null;
  private lastStats: AnkeIndexStats = {
    groupCount: 0,
    ledgerCount: 0,
    stockItemCount: 0,
    hsnCount: 0,
    voucherCount: 0,
    rebuildMs: 0,
  };

  getStats(): AnkeIndexStats {
    return { ...this.lastStats };
  }

  getIndexedCompanyId(): string | null {
    return this.indexedCompanyId;
  }

  /**
   * Rebuilds all `Map` lookup indexes and pre-aggregates O(1) ledger closing balances
   * and stock closing quantities in a single linear pass (Rule 92).
   */
  rebuildIndexes(state: AnkeErpStateLike | null | undefined, companyId?: string): AnkeIndexStats {
    const startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    this.groupsById.clear();
    this.groupsByName.clear();
    this.childGroupsByParentId.clear();
    this.ledgersById.clear();
    this.ledgersByName.clear();
    this.stockItemsById.clear();
    this.stockItemsByName.clear();
    this.stockItemsByHsn.clear();
    this.vouchersById.clear();
    this.vouchersByNumber.clear();
    this.ledgerBalancesById.clear();
    this.stockQtyByItemId.clear();

    if (companyId) {
      try {
        this.indexedCompanyId = normalizeCompanyId(companyId);
      } catch {
        this.indexedCompanyId = companyId;
      }
    }

    const groups = Array.isArray(state?.groups) ? state.groups : [];
    this.populateGroupMaps(groups as AnkeAccountGroupIndexRecord[]);

    const netDrPaiseByLedgerId = new Map<string, number>();

    const ledgers = Array.isArray(state?.ledgers) ? state.ledgers : [];
    for (const ledger of ledgers) {
      if (!ledger || typeof ledger !== 'object') continue;
      const id = String(ledger.id || '').trim();
      const nameKey = normalizeLookupKey(ledger.name);
      if (id) this.ledgersById.set(id, ledger);
      if (nameKey) this.ledgersByName.set(nameKey, ledger);

      if (id) {
        const opAmt = Number(ledger.openingBalance) || 0;
        const signedOp = isOpeningCredit(ledger) ? -Math.abs(opAmt) : Math.abs(opAmt);
        netDrPaiseByLedgerId.set(id, toPaise(signedOp));
      }
    }

    const stockItems = state ? getStockListFromState(state) : [];
    for (const item of stockItems) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim();
      const nameKey = normalizeLookupKey(item.name);
      if (id) {
        this.stockItemsById.set(id, item);
        const opQty = Number(item.openingQty ?? item.stockQty ?? item.qty ?? 0) || 0;
        this.stockQtyByItemId.set(id, opQty);
      }
      if (nameKey) this.stockItemsByName.set(nameKey, item);

      const hsn = String(item.hsn || item.hsnCode || '').trim();
      if (hsn) {
        const bucket = this.stockItemsByHsn.get(hsn);
        if (bucket) bucket.push(item);
        else this.stockItemsByHsn.set(hsn, [item]);
      }
    }

    const vouchers = Array.isArray(state?.vouchers) ? state.vouchers : [];
    for (const voucher of vouchers) {
      if (!voucher || typeof voucher !== 'object') continue;
      const vid = String(voucher.id || '').trim();
      if (vid) this.vouchersById.set(vid, voucher);

      const vno = normalizeLookupKey(voucher.voucherNo || voucher.invoiceNo || voucher.number);
      if (vno) this.vouchersByNumber.set(vno, voucher);

      const status = String(voucher.status || '').toLowerCase();
      const impactMode = String((voucher as Record<string, unknown>).impactMode || '').toUpperCase();
      if (
        voucher.cancelled ||
        status === 'cancelled' ||
        status === 'optional' ||
        status === 'memorandum' ||
        impactMode === 'NON_ACCOUNTING' ||
        impactMode === 'ORDER_BOOK'
      ) {
        continue;
      }

      if (Array.isArray(voucher.entries)) {
        for (const entry of voucher.entries) {
          if (!entry) continue;
          const amtPaise = toPaise(Math.abs(Number(entry.amount) || 0));
          if (amtPaise === 0) continue;

          let targetId = String(entry.ledgerId || '').trim();
          if (!targetId && entry.ledgerName) {
            targetId = this.ledgersByName.get(normalizeLookupKey(entry.ledgerName))?.id || '';
          }
          if (!targetId) continue;

          const prev = netDrPaiseByLedgerId.get(targetId) ?? 0;
          const delta = entry.side === 'Dr' ? amtPaise : -amtPaise;
          netDrPaiseByLedgerId.set(targetId, prev + delta);
        }
      }

      // Track stock quantity movement for Sales/Purchase/Notes/Challans/Rejections
      const stockLines = Array.isArray(voucher.lines)
        ? (voucher.lines as Array<Record<string, unknown>>)
        : Array.isArray(voucher.items)
          ? (voucher.items as Array<Record<string, unknown>>)
          : [];
      if (stockLines.length > 0) {
        const rawV = voucher as Record<string, unknown>;
        const vType = String(voucher.voucherType || voucher.type || '').toUpperCase();
        const isInvoiceType =
          vType === 'SALES' || vType === 'F8_SALES' || vType === 'PURCHASE' || vType === 'F9_PURCHASE';
        const stockAlreadyMoved =
          isInvoiceType &&
          (rawV.stockAlreadyMovedByChallan === true ||
            Boolean(String(rawV.sourceChallanId || '').trim()) ||
            (Array.isArray(rawV.sourceChallanIds) && rawV.sourceChallanIds.length > 0));
        const mode = String(rawV.invoiceMode ?? rawV.noteMode ?? '').toUpperCase();
        if (!stockAlreadyMoved && mode !== 'ACCOUNTING_INVOICE' && mode !== 'ACCOUNTING_NOTE') {
          const isOutward =
            vType === 'SALES' ||
            vType === 'F8_SALES' ||
            vType === 'DEBIT_NOTE' ||
            vType === 'DELIVERY_NOTE' ||
            vType === 'DELIVERY_CHALLAN' ||
            vType === 'REJECTION_OUT';
          const isInward =
            vType === 'PURCHASE' ||
            vType === 'F9_PURCHASE' ||
            vType === 'CREDIT_NOTE' ||
            vType === 'RECEIPT_NOTE' ||
            vType === 'REJECTION_IN';
          if (isOutward || isInward) {
            for (const line of stockLines) {
              const q = Math.abs(Number(line.qty ?? line.quantity ?? 0) || 0);
              if (q === 0) continue;
              const itemId =
                String(line.itemId || line.stockItemId || '').trim() ||
                this.stockItemsByName.get(normalizeLookupKey(String(line.itemName || line.name || '')))?.id ||
                '';
              if (!itemId) continue;
              const curr = this.stockQtyByItemId.get(itemId) ?? 0;
              this.stockQtyByItemId.set(itemId, roundToPaise(curr + (isInward ? q : -q)));
            }
          }
        }
      }
    }

    for (const [ledgerId, netPaise] of netDrPaiseByLedgerId.entries()) {
      const netDr = roundToPaise(netPaise / 100);
      this.ledgerBalancesById.set(ledgerId, {
        ledgerId,
        amount: roundToPaise(Math.abs(netDr)),
        side: netDr >= 0 ? 'Dr' : 'Cr',
        netDr,
      });
    }

    const endTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastStats = {
      groupCount: this.groupsById.size,
      ledgerCount: this.ledgersById.size,
      stockItemCount: this.stockItemsById.size,
      hsnCount: this.stockItemsByHsn.size,
      voucherCount: this.vouchersById.size,
      rebuildMs: roundToPaise(endTs - startTs),
    };
    return this.getStats();
  }

  private populateGroupMaps(groups: readonly AnkeAccountGroupIndexRecord[]): void {
    this.groupsById.clear();
    this.groupsByName.clear();
    this.childGroupsByParentId.clear();

    for (const grp of groups) {
      if (!grp || typeof grp !== 'object') continue;
      const id = String(grp.id || '').trim();
      const nameKey = normalizeLookupKey(grp.name);
      if (id) this.groupsById.set(id, grp);
      if (nameKey) this.groupsByName.set(nameKey, grp);
      if (grp.alias) {
        const aliasKey = normalizeLookupKey(grp.alias);
        if (aliasKey && !this.groupsByName.has(aliasKey)) {
          this.groupsByName.set(aliasKey, grp);
        }
      }
      const parentKey = grp.parentGroupId ? String(grp.parentGroupId).trim() : '__ROOT__';
      const bucket = this.childGroupsByParentId.get(parentKey);
      if (bucket) bucket.push(grp);
      else this.childGroupsByParentId.set(parentKey, [grp]);
    }
  }

  /**
   * Synchronizes the O(1) Accounting Groups `Map` index independently whenever
   * groups are seeded, created, altered, or deleted (Rule 92).
   */
  syncGroupsIndex(
    groups: readonly AnkeAccountGroupIndexRecord[],
    companyId?: string
  ): number {
    if (companyId) {
      try {
        this.indexedCompanyId = normalizeCompanyId(companyId);
      } catch {
        this.indexedCompanyId = companyId;
      }
    }
    this.populateGroupMaps(groups);
    this.lastStats = {
      ...this.lastStats,
      groupCount: this.groupsById.size,
    };
    return this.groupsById.size;
  }

  // O(1) Lookups
  getGroupById(id: string): AnkeAccountGroupIndexRecord | null {
    return this.groupsById.get(String(id || '').trim()) || null;
  }

  getGroupByName(name: string): AnkeAccountGroupIndexRecord | null {
    return this.groupsByName.get(normalizeLookupKey(name)) || null;
  }

  getChildGroups(parentGroupId: string | null): AnkeAccountGroupIndexRecord[] {
    const key = parentGroupId ? String(parentGroupId).trim() : '__ROOT__';
    return [...(this.childGroupsByParentId.get(key) || [])];
  }

  listIndexedGroups(): AnkeAccountGroupIndexRecord[] {
    return Array.from(this.groupsById.values());
  }

  /**
   * Synchronizes the O(1) Ledgers `Map` index independently whenever ledgers are
   * created, altered, or deleted without clobbering indexed groups or vouchers (Rule 92).
   */
  syncLedgersIndex(
    ledgers: readonly AnkeLedgerRecord[],
    companyId?: string
  ): number {
    if (companyId) {
      try {
        this.indexedCompanyId = normalizeCompanyId(companyId);
      } catch {
        this.indexedCompanyId = companyId;
      }
    }

    this.ledgersById.clear();
    this.ledgersByName.clear();

    const activeIds = new Set<string>();
    for (const ledger of ledgers) {
      if (!ledger || typeof ledger !== 'object') continue;
      const id = String(ledger.id || '').trim();
      const nameKey = normalizeLookupKey(ledger.name);
      if (id) {
        this.ledgersById.set(id, ledger);
        activeIds.add(id);
      }
      if (nameKey) {
        this.ledgersByName.set(nameKey, ledger);
      }
      const aliasRaw = (ledger as Record<string, unknown>).alias;
      if (typeof aliasRaw === 'string' && aliasRaw.trim()) {
        const aliasKey = normalizeLookupKey(aliasRaw);
        if (aliasKey && !this.ledgersByName.has(aliasKey)) {
          this.ledgersByName.set(aliasKey, ledger);
        }
      }
    }

    // Recompute closing balances cleanly from new opening balances + indexed vouchers
    const netDrPaiseByLedgerId = new Map<string, number>();
    for (const ledger of this.ledgersById.values()) {
      const opAmt = Number(ledger.openingBalance) || 0;
      const signedOp = isOpeningCredit(ledger) ? -Math.abs(opAmt) : Math.abs(opAmt);
      netDrPaiseByLedgerId.set(ledger.id, toPaise(signedOp));
    }

    for (const voucher of this.vouchersById.values()) {
      const status = String(voucher.status || '').toLowerCase();
      if (voucher.cancelled || status === 'cancelled' || status === 'optional') {
        continue;
      }
      if (Array.isArray(voucher.entries)) {
        for (const entry of voucher.entries) {
          if (!entry) continue;
          const amtPaise = toPaise(Math.abs(Number(entry.amount) || 0));
          if (amtPaise === 0) continue;
          let targetId = String(entry.ledgerId || '').trim();
          if (!targetId && entry.ledgerName) {
            targetId = this.ledgersByName.get(normalizeLookupKey(entry.ledgerName))?.id || '';
          }
          if (!targetId || !activeIds.has(targetId)) continue;
          const prev = netDrPaiseByLedgerId.get(targetId) ?? 0;
          const delta = entry.side === 'Dr' ? amtPaise : -amtPaise;
          netDrPaiseByLedgerId.set(targetId, prev + delta);
        }
      }
    }

    this.ledgerBalancesById.clear();
    for (const [ledgerId, netPaise] of netDrPaiseByLedgerId.entries()) {
      const netDr = roundToPaise(netPaise / 100);
      this.ledgerBalancesById.set(ledgerId, {
        ledgerId,
        amount: roundToPaise(Math.abs(netDr)),
        side: netDr >= 0 ? 'Dr' : 'Cr',
        netDr,
      });
    }

    this.lastStats = {
      ...this.lastStats,
      ledgerCount: this.ledgersById.size,
    };
    return this.ledgersById.size;
  }

  /**
   * Synchronizes the in-memory Stock Item `Map` indexes (`stockItemsById`, `stockItemsByName`,
   * `stockItemsByHsn`) and recomputes closing stock quantities from opening stock + indexed
   * vouchers without disturbing Ledger, Group, or Voucher indexes (Rule 92).
   */
  syncStockItemsIndex(
    stockItems: readonly AnkeStockItemRecord[],
    companyId?: string
  ): number {
    if (companyId) {
      try {
        this.indexedCompanyId = normalizeCompanyId(companyId);
      } catch {
        this.indexedCompanyId = companyId;
      }
    }

    this.stockItemsById.clear();
    this.stockItemsByName.clear();
    this.stockItemsByHsn.clear();
    this.stockQtyByItemId.clear();

    for (const item of stockItems) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim();
      const nameKey = normalizeLookupKey(item.name);
      if (id) {
        this.stockItemsById.set(id, item);
        const opening = Number(item.openingQty ?? item.stockQty ?? item.qty ?? 0) || 0;
        this.stockQtyByItemId.set(id, roundToPaise(opening));
      }
      if (nameKey) {
        this.stockItemsByName.set(nameKey, item);
      }
      const hsn = String(item.hsn || item.hsnCode || '').trim();
      if (hsn) {
        const bucket = this.stockItemsByHsn.get(hsn);
        if (bucket) bucket.push(item);
        else this.stockItemsByHsn.set(hsn, [item]);
      }
    }

    // Apply active indexed vouchers to keep O(1) stockQtyByItemId live
    for (const voucher of this.vouchersById.values()) {
      const status = String(voucher.status || '').toLowerCase();
      if (voucher.cancelled || status === 'cancelled' || status === 'optional' || status === 'memorandum') {
        continue;
      }
      const rawV = voucher as Record<string, unknown>;
      const rawType = String(voucher.voucherType || voucher.type || '').toUpperCase();
      const isInvoiceType =
        rawType === 'SALES' || rawType === 'F8_SALES' || rawType === 'PURCHASE' || rawType === 'F9_PURCHASE';
      const stockAlreadyMoved =
        isInvoiceType &&
        (rawV.stockAlreadyMovedByChallan === true ||
          Boolean(String(rawV.sourceChallanId || '').trim()) ||
          (Array.isArray(rawV.sourceChallanIds) && rawV.sourceChallanIds.length > 0));
      if (stockAlreadyMoved) continue;
      const lines = Array.isArray(voucher.lines)
        ? (voucher.lines as Array<Record<string, unknown>>)
        : Array.isArray(voucher.items)
          ? voucher.items
          : [];
      for (const line of lines) {
        if (!line || typeof line !== 'object') continue;
        const qty = Math.abs(Number(line.qty ?? line.quantity ?? 0) || 0);
        if (qty === 0) continue;
        const targetId =
          String(line.itemId || line.stockItemId || '').trim() ||
          this.stockItemsByName.get(normalizeLookupKey(String(line.itemName || line.name || '')))?.id ||
          '';
        if (!targetId || !this.stockItemsById.has(targetId)) continue;
        const prevQty = this.stockQtyByItemId.get(targetId) ?? 0;
        const isInward =
          rawType.includes('PURCHASE') ||
          rawType.includes('CREDIT_NOTE') ||
          rawType.includes('RECEIPT_NOTE') ||
          rawType === 'REJECTION_IN';
        const isOutward =
          rawType.includes('SALES') ||
          rawType.includes('DEBIT_NOTE') ||
          rawType.includes('DELIVERY') ||
          rawType === 'REJECTION_OUT';
        const delta = isInward ? qty : isOutward ? -qty : 0;
        if (delta !== 0) {
          this.stockQtyByItemId.set(targetId, roundToPaise(prevQty + delta));
        }
      }
    }

    this.lastStats = {
      ...this.lastStats,
      stockItemCount: this.stockItemsById.size,
      hsnCount: this.stockItemsByHsn.size,
    };
    return this.stockItemsById.size;
  }

  listIndexedLedgers(): AnkeLedgerRecord[] {
    return Array.from(this.ledgersById.values());
  }

  listIndexedStockItems(): AnkeStockItemRecord[] {
    return Array.from(this.stockItemsById.values());
  }

  listIndexedVouchers(): AnkeVoucherRecord[] {
    return Array.from(this.vouchersById.values());
  }

  getLedgerById(id: string): AnkeLedgerRecord | null {
    return this.ledgersById.get(String(id || '').trim()) || null;
  }

  getLedgerByName(name: string): AnkeLedgerRecord | null {
    return this.ledgersByName.get(normalizeLookupKey(name)) || null;
  }

  getStockItemById(id: string): AnkeStockItemRecord | null {
    return this.stockItemsById.get(String(id || '').trim()) || null;
  }

  getStockItemByName(name: string): AnkeStockItemRecord | null {
    return this.stockItemsByName.get(normalizeLookupKey(name)) || null;
  }

  getStockItemsByHsn(hsn: string): AnkeStockItemRecord[] {
    return this.stockItemsByHsn.get(String(hsn || '').trim()) || [];
  }

  getVoucherById(id: string): AnkeVoucherRecord | null {
    return this.vouchersById.get(String(id || '').trim()) || null;
  }

  getVoucherByNumber(voucherNo: string): AnkeVoucherRecord | null {
    return this.vouchersByNumber.get(normalizeLookupKey(voucherNo)) || null;
  }

  getLedgerClosingBalance(ledgerId: string): AnkeLedgerBalance {
    const id = String(ledgerId || '').trim();
    const cached = this.ledgerBalancesById.get(id);
    if (cached) return { ...cached };
    return { ledgerId: id, amount: 0, side: 'Dr', netDr: 0 };
  }

  getStockClosingQty(itemId: string): number {
    return this.stockQtyByItemId.get(String(itemId || '').trim()) ?? 0;
  }

  searchLedgers(query: string, limit = 50): AnkeLedgerRecord[] {
    const q = normalizeLookupKey(query);
    if (!q) return Array.from(this.ledgersById.values()).slice(0, limit);

    const exact = this.ledgersByName.get(q);
    const results: AnkeLedgerRecord[] = [];
    const seen = new Set<string>();
    if (exact) {
      results.push(exact);
      seen.add(exact.id);
    }

    for (const ledger of this.ledgersById.values()) {
      if (results.length >= limit) break;
      if (seen.has(ledger.id)) continue;
      const nameNorm = normalizeLookupKey(ledger.name);
      const gstinNorm = normalizeLookupKey(ledger.gstin);
      if (nameNorm.includes(q) || (gstinNorm && gstinNorm.includes(q))) {
        results.push(ledger);
        seen.add(ledger.id);
      }
    }
    return results;
  }

  searchStockItems(query: string, limit = 50): AnkeStockItemRecord[] {
    const q = normalizeLookupKey(query);
    if (!q) return Array.from(this.stockItemsById.values()).slice(0, limit);

    const exact = this.stockItemsByName.get(q);
    const results: AnkeStockItemRecord[] = [];
    const seen = new Set<string>();
    if (exact) {
      results.push(exact);
      seen.add(exact.id);
    }

    const byHsn = this.stockItemsByHsn.get(query.trim());
    if (byHsn) {
      for (const item of byHsn) {
        if (results.length >= limit) break;
        if (!seen.has(item.id)) {
          results.push(item);
          seen.add(item.id);
        }
      }
    }

    for (const item of this.stockItemsById.values()) {
      if (results.length >= limit) break;
      if (seen.has(item.id)) continue;
      const nameNorm = normalizeLookupKey(item.name);
      const hsnNorm = normalizeLookupKey(item.hsn || item.hsnCode);
      if (nameNorm.includes(q) || (hsnNorm && hsnNorm.includes(q))) {
        results.push(item);
        seen.add(item.id);
      }
    }
    return results;
  }

  // ============================================================================
  // 5. Encrypted `.anke` Vault Persistence & Legacy Auto-Migration (Rules 38, 67)
  // ============================================================================

  private migrationMarkerKey(companyId: string): string {
    return `ANKE_VAULT_MIGRATED_V1::${normalizeCompanyId(companyId)}`;
  }

  private hasLocalStorage(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch {
      return false;
    }
  }

  private safeReadLegacyJson(key: string): Record<string, unknown> | null {
    if (!this.hasLocalStorage()) return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private partitionVouchersByFy(
    vouchers: AnkeVoucherRecord[],
    fallbackCompany?: AnkeCompanyRecord
  ): Map<string, AnkeVoucherRecord[]> {
    const grouped = new Map<string, AnkeVoucherRecord[]>();
    const defaultFyKey = getActiveFinancialYearBounds(fallbackCompany).fyKey;

    for (const v of vouchers) {
      if (!v || typeof v !== 'object') continue;
      const fyKey = v.date ? getActiveFinancialYearBounds(v.date).fyKey : defaultFyKey;
      const list = grouped.get(fyKey);
      if (list) list.push(v);
      else grouped.set(fyKey, [v]);
    }

    if (grouped.size === 0) {
      grouped.set(defaultFyKey, []);
    }
    return grouped;
  }

  /**
   * Persists the full ERP state into AES-256 encrypted `.anke` partitions
   * (`company.anke`, `masters.anke`, FY-partitioned `vouchers_YYYY_YY.anke`,
   * `inventory.anke`, and optional audit `edit_log.anke`) via `AnkeVaultEngine`.
   */
  async persistStateToEncryptedVault(
    companyId: string,
    state: AnkeErpStateLike,
    options?: {
      vault?: AnkeVaultEngine;
      passphraseOrCompanyKey?: string;
      skipCloudSync?: boolean;
      auditEntry?: Omit<AnkeEditLogEntry, 'id' | 'timestamp'>;
    }
  ): Promise<{ companyId: string; fyPartitions: string[] }> {
    const vault = options?.vault || ankeVaultEngine;
    const normalizedId = normalizeCompanyId(companyId);
    const nowIso = new Date().toISOString();

    // Keep in-memory O(1) indexes strictly in sync
    this.rebuildIndexes(state, normalizedId);

    const fyBounds = getActiveFinancialYearBounds(state.company);
    const companyPayload: AnkeCompanyFile = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: normalizedId,
      name: sanitizeTextInput(state.company?.name || 'Anke Company', 180),
      gstin: sanitizeTextInput(state.company?.gstin || '', 20),
      stateCode: sanitizeTextInput(state.company?.stateCode || '', 8),
      stateName: sanitizeTextInput(state.company?.stateName || state.company?.state || '', 80),
      address: sanitizeTextInput(state.company?.address || '', 400),
      fyStart: state.company?.fyStart || fyBounds.fyStart,
      fyEnd: state.company?.fyEnd || fyBounds.fyEnd,
      lockDate: state.company?.lockDate ?? null,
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
        ...((state.company?.features as Record<string, boolean> | undefined) || {}),
      },
      voucherNumbering:
        ((state.company?.voucherNumbering as AnkeCompanyFile['voucherNumbering'] | undefined) || {}),
      updatedAt: nowIso,
    };

    const mastersPayload: AnkeMastersFile = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: normalizedId,
      groups: Array.isArray(state.groups) ? state.groups : [],
      ledgers: Array.isArray(state.ledgers) ? (state.ledgers as Record<string, unknown>[]) : [],
      costCenters: Array.isArray(state.costCenters) ? state.costCenters : [],
      taxSlabs: Array.isArray(state.taxSlabs) ? state.taxSlabs : [],
      priceLists: Array.isArray(state.priceLists) ? state.priceLists : [],
      updatedAt: nowIso,
    };

    const stockItems = getStockListFromState(state);
    const inventoryPayload: AnkeInventoryFile = {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId: normalizedId,
      stockItems: stockItems as Record<string, unknown>[],
      godowns: Array.isArray(state.godowns) ? state.godowns : [],
      batches: Array.isArray(state.batches) ? state.batches : [],
      boms: Array.isArray(state.boms) ? state.boms : [],
      units: Array.isArray(state.units) ? state.units : [],
      updatedAt: nowIso,
    };

    const saveOpts = {
      passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
      skipCloudSync: options?.skipCloudSync,
    };

    await vault.saveVaultPartition(normalizedId, 'company', companyPayload, saveOpts);
    await vault.saveVaultPartition(normalizedId, 'masters', mastersPayload, saveOpts);
    await vault.saveVaultPartition(normalizedId, 'inventory', inventoryPayload, saveOpts);

    const byFy = this.partitionVouchersByFy(
      Array.isArray(state.vouchers) ? state.vouchers : [],
      state.company
    );
    const fyPartitions: string[] = [];

    for (const [fyKey, fyVouchers] of byFy.entries()) {
      const normalizedFy = normalizeFyKey(fyKey);
      const vouchersPayload: AnkeVouchersFile = {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: normalizedId,
        fyKey: normalizedFy,
        vouchers: fyVouchers as Record<string, unknown>[],
        billReferences: Array.isArray(state.billReferences) ? state.billReferences : [],
        updatedAt: nowIso,
      };
      await vault.saveVaultPartition(normalizedId, 'vouchers', vouchersPayload, {
        ...saveOpts,
        fy: normalizedFy,
      });
      fyPartitions.push(normalizedFy);
    }

    if (options?.auditEntry) {
      const existingLog = await vault.loadVaultPartition<AnkeEditLogFile>(
        normalizedId,
        'edit_log',
        { passphraseOrCompanyKey: options?.passphraseOrCompanyKey }
      );
      const entries: AnkeEditLogEntry[] = Array.isArray(existingLog?.entries)
        ? [...existingLog.entries]
        : [];
      entries.push({
        id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: nowIso,
        ...options.auditEntry,
      });
      const logPayload: AnkeEditLogFile = {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId: normalizedId,
        entries,
        updatedAt: nowIso,
      };
      await vault.saveVaultPartition(normalizedId, 'edit_log', logPayload, saveOpts);
    }

    return { companyId: normalizedId, fyPartitions };
  }

  /**
   * Loads and decrypts company partitions from the encrypted `.anke` vault
   * and rebuilds the O(1) in-memory lookup indexes.
   */
  async loadStateFromEncryptedVault(
    companyId: string,
    options?: {
      vault?: AnkeVaultEngine;
      fy?: string;
      passphraseOrCompanyKey?: string;
      pullFromDriveIfMissing?: boolean;
    }
  ): Promise<AnkeErpStateLike | null> {
    const vault = options?.vault || ankeVaultEngine;
    const normalizedId = normalizeCompanyId(companyId);
    const loadOpts = {
      passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
      pullFromDriveIfMissing: options?.pullFromDriveIfMissing,
    };

    const company = await vault.loadVaultPartition<AnkeCompanyFile>(normalizedId, 'company', loadOpts);
    const masters = await vault.loadVaultPartition<AnkeMastersFile>(normalizedId, 'masters', loadOpts);
    const inventory = await vault.loadVaultPartition<AnkeInventoryFile>(
      normalizedId,
      'inventory',
      loadOpts
    );

    const activeFy = normalizeFyKey(options?.fy || (company?.fyStart ? getActiveFinancialYearBounds(company).fyKey : undefined));
    const vouchersFile = await vault.loadVaultPartition<AnkeVouchersFile>(normalizedId, 'vouchers', {
      ...loadOpts,
      fy: activeFy,
    });

    if (!company && !masters && !inventory && !vouchersFile) {
      return null;
    }

    const stockItems = Array.isArray(inventory?.stockItems)
      ? (inventory.stockItems as AnkeStockItemRecord[])
      : [];

    const state: AnkeErpStateLike = {
      company: company
        ? {
            id: normalizedId,
            companyId: normalizedId,
            name: company.name,
            gstin: company.gstin,
            state: company.stateName,
            stateName: company.stateName,
            stateCode: company.stateCode,
            address: company.address,
            fyStart: company.fyStart,
            fyEnd: company.fyEnd,
            lockDate: company.lockDate,
            features: company.features,
            voucherNumbering: company.voucherNumbering,
          }
        : undefined,
      groups: Array.isArray(masters?.groups) ? masters.groups : [],
      ledgers: Array.isArray(masters?.ledgers) ? (masters.ledgers as AnkeLedgerRecord[]) : [],
      costCenters: Array.isArray(masters?.costCenters) ? masters.costCenters : [],
      taxSlabs: Array.isArray(masters?.taxSlabs) ? masters.taxSlabs : [],
      priceLists: Array.isArray(masters?.priceLists) ? masters.priceLists : [],
      stockItems,
      items: stockItems,
      godowns: Array.isArray(inventory?.godowns) ? inventory.godowns : [],
      batches: Array.isArray(inventory?.batches) ? inventory.batches : [],
      boms: Array.isArray(inventory?.boms) ? inventory.boms : [],
      units: Array.isArray(inventory?.units) ? inventory.units : [],
      vouchers: Array.isArray(vouchersFile?.vouchers)
        ? (vouchersFile.vouchers as AnkeVoucherRecord[])
        : [],
      billReferences: Array.isArray(vouchersFile?.billReferences)
        ? vouchersFile.billReferences
        : [],
    };

    this.rebuildIndexes(state, normalizedId);
    return state;
  }

  /**
   * Silent one-time Legacy Data Auto-Migration Bridge (Rule 38):
   * Detects pre-vault plain `localStorage` data (`ANKE_COMPANY_VAULT_<id>`,
   * `ANKE_ERP_STATE_V1`, `ANKE_COMPANIES_V1`) and migrates every party/ledger,
   * stock item, and voucher into AES-256 encrypted `.anke` partitions without data loss.
   */
  async migrateLegacyLocalStorageToVault(
    companyId: string,
    fallbackState?: AnkeErpStateLike | null,
    options?: {
      vault?: AnkeVaultEngine;
      passphraseOrCompanyKey?: string;
      skipCloudSync?: boolean;
    }
  ): Promise<AnkeLegacyMigrationResult> {
    const vault = options?.vault || ankeVaultEngine;
    const rawId = String(companyId || 'CMP_10001').trim();
    const normalizedId = normalizeCompanyId(rawId);
    const markerKey = this.migrationMarkerKey(normalizedId);

    // 1. If already migrated and vault data exists, never overwrite newer encrypted data
    const existingVaultState = await this.loadStateFromEncryptedVault(normalizedId, {
      vault,
      passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
    });
    const markerFlag = this.hasLocalStorage() ? localStorage.getItem(markerKey) : null;

    if (markerFlag === '1' && existingVaultState) {
      return {
        migrated: false,
        alreadyMigrated: true,
        companyId: normalizedId,
        counts: {
          ledgers: existingVaultState.ledgers?.length || 0,
          stockItems: getStockListFromState(existingVaultState).length,
          vouchers: existingVaultState.vouchers?.length || 0,
          fyPartitions: [getActiveFinancialYearBounds(existingVaultState.company).fyKey],
        },
        state: existingVaultState,
      };
    }

    // 2. Gather legacy data from all known earlier storage keys
    const legacyCompanyVault =
      this.safeReadLegacyJson(`ANKE_COMPANY_VAULT_${rawId}`) ||
      this.safeReadLegacyJson(`ANKE_COMPANY_VAULT_${normalizedId}`);
    const legacyGlobalState = this.safeReadLegacyJson('ANKE_ERP_STATE_V1');

    const sourceCandidate =
      (legacyCompanyVault as AnkeErpStateLike | null) ||
      (legacyGlobalState as AnkeErpStateLike | null) ||
      fallbackState ||
      null;

    if (!sourceCandidate) {
      if (existingVaultState) {
        if (this.hasLocalStorage()) {
          try {
            localStorage.setItem(markerKey, '1');
          } catch {
            // Ignore storage quota issues
          }
        }
        return {
          migrated: false,
          alreadyMigrated: true,
          companyId: normalizedId,
          counts: {
            ledgers: existingVaultState.ledgers?.length || 0,
            stockItems: getStockListFromState(existingVaultState).length,
            vouchers: existingVaultState.vouchers?.length || 0,
            fyPartitions: [getActiveFinancialYearBounds(existingVaultState.company).fyKey],
          },
          state: existingVaultState,
        };
      }

      return {
        migrated: false,
        alreadyMigrated: false,
        companyId: normalizedId,
        counts: { ledgers: 0, stockItems: 0, vouchers: 0, fyPartitions: [] },
        state: null,
      };
    }

    // Merge legacy records with any existing encrypted vault records (deduped by id) so zero records are lost
    const mergedLedgers = mergeRecordsById<AnkeLedgerRecord>(
      existingVaultState?.ledgers || [],
      sourceCandidate.ledgers || []
    );
    const mergedItems = mergeRecordsById<AnkeStockItemRecord>(
      existingVaultState ? getStockListFromState(existingVaultState) : [],
      getStockListFromState(sourceCandidate)
    );
    const mergedVouchers = mergeRecordsById<AnkeVoucherRecord>(
      existingVaultState?.vouchers || [],
      sourceCandidate.vouchers || []
    );

    const mergedState: AnkeErpStateLike = {
      ...sourceCandidate,
      ...(existingVaultState || {}),
      company: {
        ...(sourceCandidate.company || {}),
        ...(existingVaultState?.company || {}),
        id: normalizedId,
        companyId: normalizedId,
      },
      ledgers: mergedLedgers,
      stockItems: mergedItems,
      items: mergedItems,
      vouchers: mergedVouchers,
    };

    const persisted = await this.persistStateToEncryptedVault(normalizedId, mergedState, {
      vault,
      passphraseOrCompanyKey: options?.passphraseOrCompanyKey,
      skipCloudSync: options?.skipCloudSync,
      auditEntry: {
        userId: 'SYSTEM_MIGRATION',
        action: 'IMPORT',
        entityType: 'COMPANY_VAULT',
        entityId: normalizedId,
        summary: `Auto-migrated legacy storage to AES-256 .anke vault (${mergedLedgers.length} ledgers, ${mergedItems.length} stock items, ${mergedVouchers.length} vouchers).`,
      },
    });

    if (this.hasLocalStorage()) {
      try {
        localStorage.setItem(markerKey, '1');
      } catch {
        // Ignore
      }
    }

    return {
      migrated: true,
      alreadyMigrated: false,
      companyId: normalizedId,
      counts: {
        ledgers: mergedLedgers.length,
        stockItems: mergedItems.length,
        vouchers: mergedVouchers.length,
        fyPartitions: persisted.fyPartitions,
      },
      state: mergedState,
    };
  }
}

function mergeRecordsById<T extends { id?: string; name?: string }>(
  primary: T[],
  secondary: T[]
): T[] {
  const byKey = new Map<string, T>();
  // Secondary (legacy) first, then primary (newer encrypted vault) overrides matching IDs
  for (const rec of secondary) {
    if (!rec || typeof rec !== 'object') continue;
    const key = String(rec.id || '').trim() || normalizeLookupKey(rec.name);
    if (key) byKey.set(key, rec);
  }
  for (const rec of primary) {
    if (!rec || typeof rec !== 'object') continue;
    const key = String(rec.id || '').trim() || normalizeLookupKey(rec.name);
    if (key) byKey.set(key, rec);
  }
  return Array.from(byKey.values());
}

// ============================================================================
// Singleton Instance & Top-Level Convenience Exports
// ============================================================================

export const ankeAccountingEngine = new AnkeAccountingEngine();

export function migrateLegacyLocalStorageToVault(
  companyId: string,
  fallbackState?: AnkeErpStateLike | null,
  options?: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
  }
): Promise<AnkeLegacyMigrationResult> {
  return ankeAccountingEngine.migrateLegacyLocalStorageToVault(
    companyId,
    fallbackState,
    options
  );
}

export function persistStateToEncryptedVault(
  companyId: string,
  state: AnkeErpStateLike,
  options?: {
    vault?: AnkeVaultEngine;
    passphraseOrCompanyKey?: string;
    skipCloudSync?: boolean;
    auditEntry?: Omit<AnkeEditLogEntry, 'id' | 'timestamp'>;
  }
): Promise<{ companyId: string; fyPartitions: string[] }> {
  return ankeAccountingEngine.persistStateToEncryptedVault(companyId, state, options);
}

export function loadStateFromEncryptedVault(
  companyId: string,
  options?: {
    vault?: AnkeVaultEngine;
    fy?: string;
    passphraseOrCompanyKey?: string;
    pullFromDriveIfMissing?: boolean;
  }
): Promise<AnkeErpStateLike | null> {
  return ankeAccountingEngine.loadStateFromEncryptedVault(companyId, options);
}

// ============================================================================
// In-Memory Company Workspace Cache (Zero-Flicker Instant Voucher Switching)
// ============================================================================

export interface AnkeCompanyFyVoucherCache {
  vouchers: unknown[];
  billReferences: unknown[];
  updatedAt: number;
}

export interface AnkeCompanyWorkspaceCacheEntry {
  companyId: string;
  groups?: unknown[];
  ledgers?: unknown[];
  stockItems?: unknown[];
  f11?: unknown;
  prefs?: unknown;
  udfDefinitions?: unknown[];
  vouchersByFy: Map<string, AnkeCompanyFyVoucherCache>;
  updatedAt: number;
}

const companyWorkspaceMemoryCache = new Map<string, AnkeCompanyWorkspaceCacheEntry>();

/**
 * Returns the cached in-memory masters & FY vouchers snapshot for the active
 * company so switching between F4, F5, F6, F7, F8, F9, and Credit/Debit Notes
 * mounts synchronously without waiting on repeated AES-256 vault decryptions.
 */
export function getCachedCompanyWorkspace(
  companyId: string
): AnkeCompanyWorkspaceCacheEntry | null {
  const key = normalizeCompanyId(companyId);
  return companyWorkspaceMemoryCache.get(key) ?? null;
}

/**
 * Updates or seeds the in-memory company workspace cache (called on load and
 * immediately after any master/voucher mutation so balances stay 100% live).
 */
export function updateCachedCompanyWorkspace(
  companyId: string,
  patch: {
    groups?: unknown[];
    ledgers?: unknown[];
    stockItems?: unknown[];
    f11?: unknown;
    prefs?: unknown;
    udfDefinitions?: unknown[];
    fyKey?: string;
    vouchers?: unknown[];
    billReferences?: unknown[];
  }
): AnkeCompanyWorkspaceCacheEntry {
  const key = normalizeCompanyId(companyId);
  const now = Date.now();
  let entry = companyWorkspaceMemoryCache.get(key);
  if (!entry) {
    entry = {
      companyId: key,
      vouchersByFy: new Map(),
      updatedAt: now,
    };
    companyWorkspaceMemoryCache.set(key, entry);
  }
  if (patch.groups !== undefined) entry.groups = patch.groups;
  if (patch.ledgers !== undefined) entry.ledgers = patch.ledgers;
  if (patch.stockItems !== undefined) entry.stockItems = patch.stockItems;
  if (patch.f11 !== undefined) entry.f11 = patch.f11;
  if (patch.prefs !== undefined) entry.prefs = patch.prefs;
  if (patch.udfDefinitions !== undefined) entry.udfDefinitions = patch.udfDefinitions;
  if (patch.fyKey && (patch.vouchers !== undefined || patch.billReferences !== undefined)) {
    const fy = normalizeFyKey(patch.fyKey);
    const prev = entry.vouchersByFy.get(fy);
    entry.vouchersByFy.set(fy, {
      vouchers: patch.vouchers ?? prev?.vouchers ?? [],
      billReferences: patch.billReferences ?? prev?.billReferences ?? [],
      updatedAt: now,
    });
  }
  entry.updatedAt = now;
  return entry;
}

/**
 * Flushes cached company masters/vouchers (e.g., on F3 Company Switch or vault restore).
 */
export function invalidateCompanyWorkspaceCache(companyId?: string): void {
  if (!companyId) {
    companyWorkspaceMemoryCache.clear();
    return;
  }
  companyWorkspaceMemoryCache.delete(normalizeCompanyId(companyId));
}

