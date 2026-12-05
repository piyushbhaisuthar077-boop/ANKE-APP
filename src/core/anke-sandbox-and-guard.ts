/**
 * ANKE CLOUD OS — MODULE ERROR BOUNDARY & INTERACTIVE DEMO SANDBOX (PART 2, DOMAIN 1)
 * Implements:
 * - Rule 90: Graceful Module Error Boundary & Self-Healing UI Recovery
 * - Rule 93: Built-In Isolated `Demo Sandbox` Practice Company (`CMP_DEMO`)
 *
 * Strictly enforces Rules 2, 4, 12, 39, 66, 67, 90, 91, 92, and 93 from PROJECT_ARCHITECTURE.md.
 * Zero external accounting software names; zero impact on live `.anke` business vaults.
 */

import {
  AnkeAccountingEngine,
  AnkeErpStateLike,
  AnkeFinancialYearBounds,
  AnkeIndexStats,
  AnkeLedgerRecord,
  AnkeStockItemRecord,
  AnkeVoucherRecord,
  ankeAccountingEngine,
  escapeHtmlText,
  getActiveFinancialYearBounds,
  validateDoubleEntry,
} from './anke-accounting-engine';
import { AnkeVaultEngine, ankeVaultEngine } from './anke-vault-engine';

// ============================================================================
// Constants
// ============================================================================

export const ANKE_DEMO_COMPANY_ID = 'CMP_DEMO';
export const ANKE_DEMO_COMPANY_NAME = 'Anke Demo Trading Pvt. Ltd.';
export const ANKE_DEMO_BADGE_LABEL = 'DEMO SANDBOX MODE';

const DEMO_DRAFT_VOUCHER_TYPES = [
  'SALES',
  'PURCHASE',
  'RECEIPT',
  'PAYMENT',
  'JOURNAL',
  'CONTRA',
  'CREDIT_NOTE',
  'DEBIT_NOTE',
] as const;

// ============================================================================
// 1. Graceful Module Error Boundary & Self-Healing UI Recovery (Rule 90)
// ============================================================================

export type AnkeBoundaryCleanup = void | (() => void) | { destroy: () => void };

export type AnkeBoundaryRenderFn = (
  container: HTMLElement
) => AnkeBoundaryCleanup | Promise<AnkeBoundaryCleanup>;

export interface AnkeErrorBoundaryOptions {
  /** Optional hook run right before resetting and reloading the failed module. */
  onBeforeReset?: () => void;
  /** Optional callback notified whenever an error is caught inside the module. */
  onError?: (error: Error, info: { moduleTitle: string; attempt: number }) => void;
  /** Optional secondary recovery button (e.g., Restore Auto-Draft). */
  secondaryActionLabel?: string;
  /** Handler for the optional secondary recovery button. */
  onSecondaryAction?: () => void;
}

export interface AnkeErrorBoundaryHandle {
  hasError: () => boolean;
  getLastError: () => Error | null;
  getAttemptCount: () => number;
  reload: () => void;
  destroy: () => void;
}

function normalizeRuntimeError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === 'string' && err.trim()) return new Error(err.trim());
  try {
    return new Error(JSON.stringify(err) || 'Unexpected module runtime error.');
  } catch {
    return new Error('Unexpected module runtime error.');
  }
}

function extractCleanup(result: AnkeBoundaryCleanup): (() => void) | null {
  if (typeof result === 'function') return result;
  if (result && typeof result === 'object' && typeof result.destroy === 'function') {
    return () => result.destroy();
  }
  return null;
}

/**
 * Pure HTML renderer for the Rule 90 Self-Healing Module Recovery Card.
 * Uses the fixed 60-30-10 Matte Corporate Palette (#FDFBF7 Ivory, #333333 Charcoal,
 * #800000 Rich Maroon CTA, #D4AF37 Soft Gold accent) and escapes all error text (Rule 91).
 */
export function renderErrorRecoveryCardHtml(
  moduleTitle: string,
  errorSummary: string,
  options?: { secondaryActionLabel?: string }
): string {
  const safeTitle = escapeHtmlText(moduleTitle || 'Workspace Module');
  const safeSummary = escapeHtmlText(errorSummary || 'An unexpected rendering issue interrupted this module.');

  return `
    <section
      class="anke-error-boundary"
      data-anke-error-boundary="1"
      role="alert"
      aria-live="assertive"
    >
      <div class="anke-error-boundary-header">
        <span class="anke-error-boundary-title">${safeTitle}</span>
        <span class="anke-badge anke-badge-gold">Module Guard</span>
      </div>
      <div class="anke-error-boundary-body">
        <h3 class="anke-error-boundary-heading">Module interrupted safely</h3>
        <p class="anke-error-boundary-summary" data-anke-boundary-summary="1">${safeSummary}</p>
        <p class="anke-error-boundary-assurance">
          All other Anke Cloud OS modules and encrypted <code>.anke</code> company vaults remain completely intact.
        </p>
        <div class="anke-error-boundary-actions">
          <button
            type="button"
            class="anke-btn anke-btn-primary"
            data-anke-boundary-reload="1"
          >Reset &amp; Reload Module</button>
          ${
            options?.secondaryActionLabel
              ? `<button type="button" class="anke-btn" data-anke-boundary-secondary="1">${escapeHtmlText(options.secondaryActionLabel)}</button>`
              : ''
          }
        </div>
      </div>
    </section>
  `;
}

/**
 * Wraps any screen, voucher, or report renderer in an isolated self-healing Error Boundary (Rule 90).
 * Prevents full-app white-screen crashes by catching synchronous and async render failures,
 * displaying a matte Ivory recovery card with a Rich Maroon "Reset & Reload Module" button,
 * and leaving every other module and encrypted `.anke` vault untouched.
 */
export function mountWithAnkeErrorBoundary(
  container: HTMLElement,
  moduleTitle: string,
  renderFn: AnkeBoundaryRenderFn,
  options: AnkeErrorBoundaryOptions = {}
): AnkeErrorBoundaryHandle {
  const cleanTitle = String(moduleTitle || 'Workspace Module').trim();
  let destroyed = false;
  let hasErrorState = false;
  let lastError: Error | null = null;
  let attemptCount = 0;
  let mountToken = 0;
  let activeCleanup: (() => void) | null = null;
  let recoveryCleanups: Array<() => void> = [];

  const clearRecoveryListeners = (): void => {
    for (const fn of recoveryCleanups) fn();
    recoveryCleanups = [];
  };

  const disposeModuleCleanup = (): void => {
    if (!activeCleanup) return;
    try {
      activeCleanup();
    } catch {
      // Never allow cleanup error to crash the outer shell
    }
    activeCleanup = null;
  };

  const renderRecoveryUi = (err: unknown): void => {
    if (destroyed) return;
    const normalized = normalizeRuntimeError(err);
    hasErrorState = true;
    lastError = normalized;
    disposeModuleCleanup();
    clearRecoveryListeners();

    try {
      options.onError?.(normalized, { moduleTitle: cleanTitle, attempt: attemptCount });
    } catch {
      // Protect boundary from callback exceptions
    }

    container.innerHTML = renderErrorRecoveryCardHtml(cleanTitle, normalized.message, {
      secondaryActionLabel: options.secondaryActionLabel,
    });

    const reloadBtn = container.querySelector<HTMLElement>('[data-anke-boundary-reload="1"]');
    if (reloadBtn) {
      const onReloadClick = (e: Event): void => {
        e.preventDefault();
        executeMount(true);
      };
      reloadBtn.addEventListener('click', onReloadClick);
      recoveryCleanups.push(() => reloadBtn.removeEventListener('click', onReloadClick));
    }

    const secondaryBtn = container.querySelector<HTMLElement>('[data-anke-boundary-secondary="1"]');
    if (secondaryBtn && options.onSecondaryAction) {
      const onSecondaryClick = (e: Event): void => {
        e.preventDefault();
        try {
          options.onSecondaryAction?.();
        } catch (secErr) {
          renderRecoveryUi(secErr);
        }
      };
      secondaryBtn.addEventListener('click', onSecondaryClick);
      recoveryCleanups.push(() => secondaryBtn.removeEventListener('click', onSecondaryClick));
    }
  };

  const executeMount = (isResetReload: boolean): void => {
    if (destroyed) return;
    const currentToken = ++mountToken;
    attemptCount += 1;
    hasErrorState = false;
    lastError = null;
    disposeModuleCleanup();
    clearRecoveryListeners();

    if (isResetReload) {
      try {
        options.onBeforeReset?.();
      } catch (resetErr) {
        renderRecoveryUi(resetErr);
        return;
      }
    }

    container.innerHTML = '';

    try {
      const result = renderFn(container);
      if (result && typeof (result as Promise<AnkeBoundaryCleanup>).then === 'function') {
        (result as Promise<AnkeBoundaryCleanup>).then(
          (resolved) => {
            if (destroyed || currentToken !== mountToken) {
              const staleCleanup = extractCleanup(resolved);
              if (staleCleanup) {
                try {
                  staleCleanup();
                } catch {
                  // Ignore stale cleanup error
                }
              }
              return;
            }
            activeCleanup = extractCleanup(resolved);
          },
          (asyncErr) => {
            if (destroyed || currentToken !== mountToken) return;
            renderRecoveryUi(asyncErr);
          }
        );
      } else {
        activeCleanup = extractCleanup(result as AnkeBoundaryCleanup);
      }
    } catch (syncErr) {
      renderRecoveryUi(syncErr);
    }
  };

  executeMount(false);

  return {
    hasError: () => hasErrorState,
    getLastError: () => lastError,
    getAttemptCount: () => attemptCount,
    reload: () => executeMount(true),
    destroy: () => {
      destroyed = true;
      mountToken += 1;
      disposeModuleCleanup();
      clearRecoveryListeners();
    },
  };
}

// ============================================================================
// 2. Interactive Sample Practice Company — `Demo Sandbox` (Rule 93)
// ============================================================================

export interface AnkeDemoSandboxSession {
  companyId: typeof ANKE_DEMO_COMPANY_ID;
  companyName: string;
  isDemoMode: true;
  badgeLabel: typeof ANKE_DEMO_BADGE_LABEL;
  fyBounds: AnkeFinancialYearBounds;
  state: AnkeErpStateLike;
  stats: AnkeIndexStats;
  launchedAt: string;
  previousCompanyId: string | null;
}

export interface AnkeDemoSandboxOptions {
  /** Optional custom vault instance (defaults to singleton `ankeVaultEngine`). */
  vault?: AnkeVaultEngine;
  /** Optional custom accounting engine instance (defaults to singleton `ankeAccountingEngine`). */
  accountingEngine?: AnkeAccountingEngine;
  /** Remember the live company ID so operators can return cleanly after exiting sandbox. */
  previousCompanyId?: string | null;
  /** Optional ISO date inside the desired Financial Year for deterministic seeding. */
  referenceIsoDate?: string;
  /** If true, forces re-seeding `CMP_DEMO` even if an existing sandbox vault is present. */
  forceReset?: boolean;
  /** Optional container where the `DEMO SANDBOX MODE` banner + one-click reset button mounts. */
  badgeContainer?: HTMLElement | null;
  /** Optional callback triggered after a one-click reset completes. */
  onReset?: (session: AnkeDemoSandboxSession) => void;
  /** Optional callback triggered when the user clicks Exit Sandbox. */
  onExit?: (previousCompanyId: string | null) => void;
}

export interface AnkeDemoBadgeHandle {
  html: string;
  destroy: () => void;
}

let activeDemoSession: AnkeDemoSandboxSession | null = null;

function buildFyIsoDate(fyStartYear: number, month: number, day: number): string {
  const year = month >= 4 ? fyStartYear : fyStartYear + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Builds a complete, balanced, Indian GST-compliant practice company dataset for `CMP_DEMO`:
 * - Balanced Opening Trial Balance (`₹5,00,000 Dr === ₹5,00,000 Cr`)
 * - Realistic Indian Masters: Cash, HDFC Bank A/c, Capital, Sundry Debtors & Creditors with GSTINs,
 *   Sales/Purchase ledgers, Output & Input CGST/SGST/IGST ledgers, Rent Expense/Payable, Round Off
 * - 5 Stock Items with official HSN codes, UQCs, opening quantities, and GST slabs (5%, 18%, 28%)
 * - Sample Vouchers covering `F8: Sales` (intra-state & inter-state), `F9: Purchase`, `F6: Receipt`,
 *   `F5: Payment`, and `F7: Journal` — every voucher verified `Dr === Cr` down to 1 paisa (₹0.01).
 */
export function buildDemoSandboxDataset(referenceIsoDate?: string): AnkeErpStateLike {
  const fyBounds = getActiveFinancialYearBounds(referenceIsoDate);
  const startYear = Number(fyBounds.fyStart.slice(0, 4));

  const ledgers: AnkeLedgerRecord[] = [
    {
      id: 'DEMO_LED_CASH',
      name: 'Cash',
      group: 'Cash-in-Hand',
      openingBalance: 75000,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_BANK',
      name: 'HDFC Bank Current A/c',
      group: 'Bank Accounts',
      openingBalance: 425000,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_CAPITAL',
      name: 'Share Capital A/c',
      group: 'Capital Account',
      openingBalance: 500000,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_DEB_PATEL',
      name: 'Patel Hardware Distributors',
      group: 'Sundry Debtors',
      gstin: '24AABCP1111F1Z5',
      state: 'Gujarat',
      stateCode: '24',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_DEB_MEHTA',
      name: 'Mehta Electricals & Automation',
      group: 'Sundry Debtors',
      gstin: '27AABCM2222G1Z8',
      state: 'Maharashtra',
      stateCode: '27',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_DEB_SHREEJI',
      name: 'Shreeji Retail Mart',
      group: 'Sundry Debtors',
      gstin: '24AABCS3333H1Z2',
      state: 'Gujarat',
      stateCode: '24',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_CRED_BHARAT',
      name: 'Bharat Industrial Suppliers',
      group: 'Sundry Creditors',
      gstin: '24AABCB4444J1Z9',
      state: 'Gujarat',
      stateCode: '24',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_CRED_APEX',
      name: 'Apex Cable & Polymer LLP',
      group: 'Sundry Creditors',
      gstin: '27AABCA5555K1Z1',
      state: 'Maharashtra',
      stateCode: '27',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_SALES',
      name: 'Sales Account',
      group: 'Sales Accounts',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_PURCHASE',
      name: 'Purchase Account',
      group: 'Purchase Accounts',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_OUT_CGST',
      name: 'Output CGST',
      group: 'Duties & Taxes',
      taxType: 'CGST',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_OUT_SGST',
      name: 'Output SGST',
      group: 'Duties & Taxes',
      taxType: 'SGST',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_OUT_IGST',
      name: 'Output IGST',
      group: 'Duties & Taxes',
      taxType: 'IGST',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_IN_CGST',
      name: 'Input CGST',
      group: 'Duties & Taxes',
      taxType: 'CGST',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_IN_SGST',
      name: 'Input SGST',
      group: 'Duties & Taxes',
      taxType: 'SGST',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_IN_IGST',
      name: 'Input IGST',
      group: 'Duties & Taxes',
      taxType: 'IGST',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_RENT_EXP',
      name: 'Office Rent Expense',
      group: 'Indirect Expenses',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'DEMO_LED_RENT_PAYABLE',
      name: 'Rent Payable',
      group: 'Current Liabilities',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'DEMO_LED_ROUNDOFF',
      name: 'Round Off',
      group: 'Indirect Expenses',
      openingBalance: 0,
      openingType: 'Dr',
    },
  ];

  const stockItems: AnkeStockItemRecord[] = [
    {
      id: 'DEMO_STK_01',
      name: 'LED Panel Light 18W',
      hsn: '9405',
      hsnCode: '9405',
      unit: 'NOS',
      uom: 'NOS',
      gstRate: 18,
      enableGst: true,
      enableQuantity: true,
      openingQty: 40,
      rate: 450,
      salePrice: 450,
    },
    {
      id: 'DEMO_STK_02',
      name: 'Copper Flexible Wire 1.5mm',
      hsn: '8544',
      hsnCode: '8544',
      unit: 'BOX',
      uom: 'BOX',
      gstRate: 18,
      enableGst: true,
      enableQuantity: true,
      openingQty: 25,
      rate: 1250,
      salePrice: 1250,
    },
    {
      id: 'DEMO_STK_03',
      name: 'Modular 6A Switch Socket',
      hsn: '8536',
      hsnCode: '8536',
      unit: 'PCS',
      uom: 'PCS',
      gstRate: 18,
      enableGst: true,
      enableQuantity: true,
      openingQty: 120,
      rate: 85,
      salePrice: 85,
    },
    {
      id: 'DEMO_STK_04',
      name: 'Industrial Air Circulator Fan',
      hsn: '8414',
      hsnCode: '8414',
      unit: 'NOS',
      uom: 'NOS',
      gstRate: 28,
      enableGst: true,
      enableQuantity: true,
      openingQty: 12,
      rate: 3200,
      salePrice: 3200,
    },
    {
      id: 'DEMO_STK_05',
      name: 'Cotton Packaging Twine',
      hsn: '5607',
      hsnCode: '5607',
      unit: 'KG',
      uom: 'KG',
      gstRate: 5,
      enableGst: true,
      enableQuantity: true,
      openingQty: 60,
      rate: 180,
      salePrice: 180,
    },
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // 1. F9: Purchase (Intra-State Gujarat — CGST 9% + SGST 9%)
    {
      id: 'DEMO_VCH_PUR_01',
      voucherNo: 'PUR/DEMO/0001',
      type: 'PURCHASE',
      voucherType: 'Purchase',
      date: buildFyIsoDate(startYear, 4, 5),
      partyId: 'DEMO_LED_CRED_BHARAT',
      partyName: 'Bharat Industrial Suppliers',
      narration: 'Goods purchased on credit against Supplier Inv BIS/26-27/102',
      items: [
        {
          itemId: 'DEMO_STK_01',
          itemName: 'LED Panel Light 18W',
          hsn: '9405',
          qty: 10,
          unit: 'NOS',
          rate: 350,
          gstRate: 18,
          amount: 3500,
        },
        {
          itemId: 'DEMO_STK_02',
          itemName: 'Copper Flexible Wire 1.5mm',
          hsn: '8544',
          qty: 5,
          unit: 'BOX',
          rate: 1000,
          gstRate: 18,
          amount: 5000,
        },
      ],
      entries: [
        { ledgerId: 'DEMO_LED_PURCHASE', ledgerName: 'Purchase Account', side: 'Dr', amount: 8500 },
        { ledgerId: 'DEMO_LED_IN_CGST', ledgerName: 'Input CGST', side: 'Dr', amount: 765 },
        { ledgerId: 'DEMO_LED_IN_SGST', ledgerName: 'Input SGST', side: 'Dr', amount: 765 },
        {
          ledgerId: 'DEMO_LED_CRED_BHARAT',
          ledgerName: 'Bharat Industrial Suppliers',
          side: 'Cr',
          amount: 10030,
          billRef: 'PUR/DEMO/0001',
        },
      ],
    },

    // 2. F8: Sales (Intra-State TAX INVOICE — CGST 9% + SGST 9%)
    {
      id: 'DEMO_VCH_SAL_01',
      voucherNo: 'INV/DEMO/0001',
      invoiceNo: 'INV/DEMO/0001',
      type: 'SALES',
      voucherType: 'Sales',
      invoiceTitle: 'TAX INVOICE',
      date: buildFyIsoDate(startYear, 4, 10),
      partyId: 'DEMO_LED_DEB_PATEL',
      partyName: 'Patel Hardware Distributors',
      narration: 'Goods sold on credit (30 days terms)',
      items: [
        {
          itemId: 'DEMO_STK_01',
          itemName: 'LED Panel Light 18W',
          hsn: '9405',
          qty: 10,
          unit: 'NOS',
          rate: 450,
          gstRate: 18,
          amount: 4500,
        },
        {
          itemId: 'DEMO_STK_03',
          itemName: 'Modular 6A Switch Socket',
          hsn: '8536',
          qty: 20,
          unit: 'PCS',
          rate: 85,
          gstRate: 18,
          amount: 1700,
        },
      ],
      entries: [
        {
          ledgerId: 'DEMO_LED_DEB_PATEL',
          ledgerName: 'Patel Hardware Distributors',
          side: 'Dr',
          amount: 7316,
          billRef: 'INV/DEMO/0001',
        },
        { ledgerId: 'DEMO_LED_SALES', ledgerName: 'Sales Account', side: 'Cr', amount: 6200 },
        { ledgerId: 'DEMO_LED_OUT_CGST', ledgerName: 'Output CGST', side: 'Cr', amount: 558 },
        { ledgerId: 'DEMO_LED_OUT_SGST', ledgerName: 'Output SGST', side: 'Cr', amount: 558 },
      ],
    },

    // 3. F8: Sales (Inter-State Maharashtra TAX INVOICE — IGST 28%)
    {
      id: 'DEMO_VCH_SAL_02',
      voucherNo: 'INV/DEMO/0002',
      invoiceNo: 'INV/DEMO/0002',
      type: 'SALES',
      voucherType: 'Sales',
      invoiceTitle: 'TAX INVOICE',
      date: buildFyIsoDate(startYear, 4, 14),
      partyId: 'DEMO_LED_DEB_MEHTA',
      partyName: 'Mehta Electricals & Automation',
      narration: 'Inter-state dispatch via road transport to Mumbai',
      items: [
        {
          itemId: 'DEMO_STK_04',
          itemName: 'Industrial Air Circulator Fan',
          hsn: '8414',
          qty: 2,
          unit: 'NOS',
          rate: 3200,
          gstRate: 28,
          amount: 6400,
        },
      ],
      entries: [
        {
          ledgerId: 'DEMO_LED_DEB_MEHTA',
          ledgerName: 'Mehta Electricals & Automation',
          side: 'Dr',
          amount: 8192,
          billRef: 'INV/DEMO/0002',
        },
        { ledgerId: 'DEMO_LED_SALES', ledgerName: 'Sales Account', side: 'Cr', amount: 6400 },
        { ledgerId: 'DEMO_LED_OUT_IGST', ledgerName: 'Output IGST', side: 'Cr', amount: 1792 },
      ],
    },

    // 4. F6: Receipt (Part settlement via NEFT into HDFC Bank)
    {
      id: 'DEMO_VCH_REC_01',
      voucherNo: 'REC/DEMO/0001',
      type: 'RECEIPT',
      voucherType: 'Receipt',
      date: buildFyIsoDate(startYear, 4, 18),
      partyId: 'DEMO_LED_DEB_PATEL',
      partyName: 'Patel Hardware Distributors',
      narration: 'NEFT Ref HDFC902841 part receipt against INV/DEMO/0001',
      entries: [
        { ledgerId: 'DEMO_LED_BANK', ledgerName: 'HDFC Bank Current A/c', side: 'Dr', amount: 5000 },
        {
          ledgerId: 'DEMO_LED_DEB_PATEL',
          ledgerName: 'Patel Hardware Distributors',
          side: 'Cr',
          amount: 5000,
          billRef: 'INV/DEMO/0001',
        },
      ],
    },

    // 5. F5: Payment (Vendor payment via RTGS from HDFC Bank)
    {
      id: 'DEMO_VCH_PAY_01',
      voucherNo: 'PAY/DEMO/0001',
      type: 'PAYMENT',
      voucherType: 'Payment',
      date: buildFyIsoDate(startYear, 4, 20),
      partyId: 'DEMO_LED_CRED_BHARAT',
      partyName: 'Bharat Industrial Suppliers',
      narration: 'RTGS Ref HDFC771024 payment against PUR/DEMO/0001',
      entries: [
        {
          ledgerId: 'DEMO_LED_CRED_BHARAT',
          ledgerName: 'Bharat Industrial Suppliers',
          side: 'Dr',
          amount: 6000,
          billRef: 'PUR/DEMO/0001',
        },
        { ledgerId: 'DEMO_LED_BANK', ledgerName: 'HDFC Bank Current A/c', side: 'Cr', amount: 6000 },
      ],
    },

    // 6. F7: Journal (Monthly Office Rent Accrual)
    {
      id: 'DEMO_VCH_JRN_01',
      voucherNo: 'JRN/DEMO/0001',
      type: 'JOURNAL',
      voucherType: 'Journal',
      date: buildFyIsoDate(startYear, 4, 30),
      narration: 'Being office rent accrued for April',
      entries: [
        { ledgerId: 'DEMO_LED_RENT_EXP', ledgerName: 'Office Rent Expense', side: 'Dr', amount: 12000 },
        { ledgerId: 'DEMO_LED_RENT_PAYABLE', ledgerName: 'Rent Payable', side: 'Cr', amount: 12000 },
      ],
    },
  ];

  // Self-check every seeded voucher through the centralized Double-Entry Guard (Rule 4 & Rule 39)
  for (const vch of vouchers) {
    const check = validateDoubleEntry(vch.entries);
    if (!check.valid) {
      throw new Error(`Demo Sandbox seed integrity error in ${vch.voucherNo}: ${check.errors.join(' ')}`);
    }
  }

  return {
    company: {
      id: ANKE_DEMO_COMPANY_ID,
      companyId: ANKE_DEMO_COMPANY_ID,
      name: ANKE_DEMO_COMPANY_NAME,
      gstin: '24AAACA4821K1Z5',
      state: 'Gujarat',
      stateName: 'Gujarat',
      stateCode: '24',
      address: '402, Commerce Square, Ashram Road, Ahmedabad, Gujarat 380009',
      fyStart: fyBounds.fyStart,
      fyEnd: fyBounds.fyEnd,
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
    },
    groups: [
      { id: 'GRP_CASH', name: 'Cash-in-Hand', nature: 'Assets' },
      { id: 'GRP_BANK', name: 'Bank Accounts', nature: 'Assets' },
      { id: 'GRP_CAP', name: 'Capital Account', nature: 'Liabilities' },
      { id: 'GRP_DEB', name: 'Sundry Debtors', nature: 'Assets' },
      { id: 'GRP_CRED', name: 'Sundry Creditors', nature: 'Liabilities' },
      { id: 'GRP_SAL', name: 'Sales Accounts', nature: 'Income' },
      { id: 'GRP_PUR', name: 'Purchase Accounts', nature: 'Expenses' },
      { id: 'GRP_TAX', name: 'Duties & Taxes', nature: 'Liabilities' },
      { id: 'GRP_IEXP', name: 'Indirect Expenses', nature: 'Expenses' },
      { id: 'GRP_CL', name: 'Current Liabilities', nature: 'Liabilities' },
    ],
    ledgers,
    stockItems,
    items: stockItems,
    units: [
      { code: 'NOS', name: 'Numbers' },
      { code: 'PCS', name: 'Pieces' },
      { code: 'BOX', name: 'Box' },
      { code: 'KG', name: 'Kilograms' },
    ],
    vouchers,
    billReferences: [
      {
        refNo: 'INV/DEMO/0001',
        partyId: 'DEMO_LED_DEB_PATEL',
        originalAmount: 7316,
        adjustedAmount: 5000,
        pendingAmount: 2316,
        side: 'Dr',
      },
      {
        refNo: 'INV/DEMO/0002',
        partyId: 'DEMO_LED_DEB_MEHTA',
        originalAmount: 8192,
        adjustedAmount: 0,
        pendingAmount: 8192,
        side: 'Dr',
      },
      {
        refNo: 'PUR/DEMO/0001',
        partyId: 'DEMO_LED_CRED_BHARAT',
        originalAmount: 10030,
        adjustedAmount: 6000,
        pendingAmount: 4030,
        side: 'Cr',
      },
    ],
  };
}

/**
 * Pure HTML renderer for the `DEMO SANDBOX MODE` indicator strip with one-click reset (Rule 93).
 */
export function renderDemoSandboxBadgeHtml(options?: {
  companyName?: string;
  showExitButton?: boolean;
}): string {
  const name = options?.companyName || ANKE_DEMO_COMPANY_NAME;
  return `
    <div class="anke-sandbox-bar anke-no-print" data-anke-sandbox-bar="1" role="status">
      <div class="anke-sandbox-meta">
        <span class="anke-badge anke-badge-gold" data-anke-sandbox-badge="1">${ANKE_DEMO_BADGE_LABEL}</span>
        <span class="anke-sandbox-text">
          ${escapeHtmlText(name)} · Isolated Vault (<code>${ANKE_DEMO_COMPANY_ID}</code>) · Live company books untouched
        </span>
      </div>
      <div class="anke-sandbox-actions">
        <button
          type="button"
          class="anke-btn anke-btn-primary anke-btn-sm"
          data-anke-sandbox-reset="1"
        >Reset Sandbox</button>
        ${
          options?.showExitButton
            ? `<button type="button" class="anke-btn anke-btn-sm" data-anke-sandbox-exit="1">Exit Sandbox</button>`
            : ''
        }
      </div>
    </div>
  `;
}

/**
 * Mounts the `DEMO SANDBOX MODE` banner + one-click reset action inside `container`.
 */
export function mountDemoSandboxBadge(
  container: HTMLElement,
  options: AnkeDemoSandboxOptions = {}
): AnkeDemoBadgeHandle {
  const html = renderDemoSandboxBadgeHtml({
    companyName: ANKE_DEMO_COMPANY_NAME,
    showExitButton: Boolean(options.onExit),
  });
  container.innerHTML = html;

  const cleanups: Array<() => void> = [];
  const resetBtn = container.querySelector<HTMLElement>('[data-anke-sandbox-reset="1"]');
  if (resetBtn) {
    const onResetClick = (e: Event): void => {
      e.preventDefault();
      void resetDemoSandboxCompany(options).then((fresh) => {
        options.onReset?.(fresh);
      });
    };
    resetBtn.addEventListener('click', onResetClick);
    cleanups.push(() => resetBtn.removeEventListener('click', onResetClick));
  }

  const exitBtn = container.querySelector<HTMLElement>('[data-anke-sandbox-exit="1"]');
  if (exitBtn && options.onExit) {
    const onExitClick = (e: Event): void => {
      e.preventDefault();
      const prevId = exitDemoSandboxCompany();
      options.onExit?.(prevId);
    };
    exitBtn.addEventListener('click', onExitClick);
    cleanups.push(() => exitBtn.removeEventListener('click', onExitClick));
  }

  return {
    html,
    destroy: () => {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    },
  };
}

export function isDemoSandboxActive(): boolean {
  return Boolean(activeDemoSession?.isDemoMode);
}

export function getActiveDemoSandboxSession(): AnkeDemoSandboxSession | null {
  return activeDemoSession;
}

export function exitDemoSandboxCompany(): string | null {
  const previous = activeDemoSession?.previousCompanyId ?? null;
  activeDemoSession = null;
  return previous;
}

/**
 * Launches the isolated `Demo Sandbox` practice company (`CMP_DEMO`) per Rule 93.
 * - Uses AES-256 encrypted local vault partitions under `CMP_DEMO/` with `skipCloudSync: true`
 *   so practice entries NEVER touch real business vaults or Google Drive.
 * - Loads existing sandbox progress if already initialized, or seeds fresh realistic Indian
 *   accounting masters, 5 stock items, and balanced sample vouchers automatically.
 */
export async function launchDemoSandboxCompany(
  options: AnkeDemoSandboxOptions = {}
): Promise<AnkeDemoSandboxSession> {
  const vault = options.vault || ankeVaultEngine;
  const engine = options.accountingEngine || ankeAccountingEngine;
  const previousCompanyId =
    options.previousCompanyId !== undefined
      ? options.previousCompanyId
      : activeDemoSession?.previousCompanyId ??
        (engine.getIndexedCompanyId() && engine.getIndexedCompanyId() !== ANKE_DEMO_COMPANY_ID
          ? engine.getIndexedCompanyId()
          : null);

  let sandboxState: AnkeErpStateLike | null = null;
  if (!options.forceReset) {
    sandboxState = await engine.loadStateFromEncryptedVault(ANKE_DEMO_COMPANY_ID, {
      vault,
      fy: options.referenceIsoDate
        ? getActiveFinancialYearBounds(options.referenceIsoDate).fyKey
        : undefined,
    });
  }

  if (!sandboxState || !Array.isArray(sandboxState.ledgers) || sandboxState.ledgers.length === 0) {
    sandboxState = buildDemoSandboxDataset(options.referenceIsoDate);
    await engine.persistStateToEncryptedVault(ANKE_DEMO_COMPANY_ID, sandboxState, {
      vault,
      skipCloudSync: true,
      auditEntry: {
        userId: 'DEMO_SANDBOX',
        action: 'CREATE',
        entityType: 'SANDBOX_VAULT',
        entityId: ANKE_DEMO_COMPANY_ID,
        summary: 'Initialized isolated Anke Cloud OS Demo Sandbox (CMP_DEMO).',
      },
    });
  }

  const stats = engine.rebuildIndexes(sandboxState, ANKE_DEMO_COMPANY_ID);
  const fyBounds = getActiveFinancialYearBounds(sandboxState.company || options.referenceIsoDate);

  const session: AnkeDemoSandboxSession = {
    companyId: ANKE_DEMO_COMPANY_ID,
    companyName: sandboxState.company?.name || ANKE_DEMO_COMPANY_NAME,
    isDemoMode: true,
    badgeLabel: ANKE_DEMO_BADGE_LABEL,
    fyBounds,
    state: sandboxState,
    stats,
    launchedAt: new Date().toISOString(),
    previousCompanyId,
  };

  activeDemoSession = session;

  if (options.badgeContainer) {
    mountDemoSandboxBadge(options.badgeContainer, options);
  }

  return session;
}

/**
 * One-click reset of `CMP_DEMO` back to its clean, balanced Indian accounting seed state (Rule 93).
 * Clears any sandbox auto-drafts and re-encrypts `CMP_DEMO` locally (`skipCloudSync: true`),
 * leaving every real business vault (`CMP_XXXXX`) completely untouched.
 */
export async function resetDemoSandboxCompany(
  options: AnkeDemoSandboxOptions = {}
): Promise<AnkeDemoSandboxSession> {
  const vault = options.vault || ankeVaultEngine;

  // Clear any in-progress sandbox voucher drafts
  for (const vType of DEMO_DRAFT_VOUCHER_TYPES) {
    await vault.clearAutoDraft(ANKE_DEMO_COMPANY_ID, vType);
  }

  return launchDemoSandboxCompany({
    ...options,
    forceReset: true,
  });
}
