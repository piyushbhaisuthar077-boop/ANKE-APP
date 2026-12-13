/**
 * ============================================================================
 * ANKE CLOUD OS — UNIFIED LEGACY SHELL & MODULAR WORKSPACE BRIDGE
 * ============================================================================
 * Connects all isolated TypeScript modules (Prompts 1–40) into the main
 * Anke Cloud OS workspace shell (`index.html`) without disrupting login,
 * Google OAuth, or `.anke` vault initialization.
 *
 * Enforces PROJECT_ARCHITECTURE.md Rules 1–100:
 *  - Rule 1 & 100 : Full-width Matte Ivory canvas mount inside `#anke-main-stage`
 *  - Rule 2       : Fixed 60-30-10 Matte Corporate Palette (#FDFBF7, #333333,
 *                   #800000, #D4AF37 Gold active focus)
 *  - Rule 3 & 27  : Universal F-series shortcuts, `Alt+G` Go-To Command Palette,
 *                   `F1` Shortcut Pocket Guide, and clean `Esc` return to Gateway
 *  - Rule 66      : 100% original Anke Cloud OS naming (zero external brands)
 *  - Rule 90      : Defensive error boundary with `Reload Module` / `Gateway`
 *                   recovery on any module mount failure
 * ============================================================================
 */

import '../ui/anke-theme.css';

import {
  AnkeGoToItem,
  AnkeMagicRailContext,
  DEFAULT_ANKE_GOTO_ITEMS,
  clearAnkeMagicRailReportActions,
  ensureAnkeMagicRailStyles,
  escapeAnkeHtml,
  initAnkeMagicRailController,
  openAnkeGoToPalette,
  openAnkeShortcutGuide,
  setAnkeMagicRailState,
  showToast,
  syncAnkeMagicRailDrawerState,
} from '../ui/anke-ui-kit';
import {
  loadCompanyWorkspacePreferences,
  openF12ConfigDrawer,
  saveCompanyWorkspacePreferences,
} from '../ui/anke-workspace-preferences';
import { normalizeCompanyId } from './anke-vault-engine';
import { invalidateCompanyWorkspaceCache } from './anke-accounting-engine';

import {
  AnkeAccountingVoucherType,
  openAccountingVoucherScreen,
} from '../modules/accounting-vouchers';
import {
  AnkeInvoiceDraft,
  AnkeInvoiceEntryMode,
  AnkeInvoiceVoucherType,
  openSalesOrPurchaseInvoiceScreen,
} from '../modules/sales-purchase-invoicing';
import {
  AnkeCreditDebitNoteType,
  openCreditOrDebitNoteScreen,
} from '../modules/credit-debit-notes';
import {
  openGodownMasterForm,
  openPhysicalStockScreen,
  openStockJournalScreen,
} from '../modules/godown-and-stock-journal';
import {
  AnkeOrderType,
  openOrderScreen,
  openPendingOrdersRegister,
} from '../modules/sales-purchase-orders';
import {
  AnkeChallanDocType,
  openChallanOrRejectionScreen,
  openPendingChallansRegister,
} from '../modules/delivery-receipt-challans';
import {
  openQuotationRegister,
  openQuotationScreen,
} from '../modules/quotations-and-estimates';
import { openF11CompanyFeatures } from '../modules/company-features-f11';
import {
  getActiveCompanyContext,
  openF3CompanySwitcher,
  setActiveCompanyContext,
} from '../modules/company-manager';
import {
  openAltF2PeriodSwitcher,
  openFinancialYearRolloverScreen,
} from '../modules/financial-year-manager';
import { openChartOfAccountsTree } from '../modules/chart-of-accounts';
import {
  openBulkMasterImportWizard,
  openDuplicateLedgerMerge,
  openLedgerDirectory,
} from '../modules/ledger-directory-and-import';
import { openLedgerMasterForm } from '../modules/ledger-master';
import {
  openStockItemDirectory,
  openStockItemMasterForm,
} from '../modules/inventory-item-master';
import {
  openBomRecipeBuilder,
  openManufacturingJournalScreen,
  openPriceListManager,
} from '../modules/batch-pricelist-and-bom';
import { openNumberingCostCentersAndBudgetsScreen } from '../modules/voucher-numbering-costcenters-budgets';
import { openDaybookRegister } from '../modules/daybook-and-voucher-register';
import { openBankReconciliationScreen } from '../modules/bank-reconciliation-brs';
import { openChequeRegisterScreen } from '../modules/cheque-register-and-printing';
import {
  openCashAndBankBookScreen,
  openCashFlowStatementAndProjection,
} from '../modules/cash-bank-book-and-cashflow';
import { openTrialBalanceScreen } from '../modules/trial-balance-report';
import { openProfitAndLossScreen } from '../modules/profit-and-loss-report';
import { openBalanceSheetScreen } from '../modules/balance-sheet-report';
import { openRatioAnalysisScreen } from '../modules/ratio-analysis-report';
import { openBillsOutstandingScreen } from '../modules/receivables-payables-aging';
import { openSection43BhComplianceScreen } from '../modules/msme-section-43bh-compliance';
import { openInterestAndReminderScreen } from '../modules/credit-limit-interest-and-reminders';
import { openGstr1ReturnScreen } from '../modules/gst-gstr1-engine';
import { openGstr2bImsReconciliationScreen } from '../modules/gst-gstr2b-ims-reconciliation';
import { openSecurityRolesAndLockScreen } from '../modules/security-roles-and-lock';
import {
  openEditLogViewer,
  openMakerCheckerApprovalQueue,
} from '../modules/governance-maker-checker-and-editlog';
import {
  openAuditReviewTracker,
  openCustomUdfBuilder,
} from '../modules/custom-udf-and-audit-tags';
import { openVaultBackupRestoreManager } from '../modules/vault-attachments-and-backup';
import {
  initStandaloneAppShell,
  purgeStaleServiceWorkersAndCaches,
} from './standalone-app-shell';

// ============================================================================
// Route Definitions & Pure Resolvers
// ============================================================================

export type AnkeBridgeRouteId =
  // Vouchers (F4–F9, Alt+F5/F6/F7/F8/F9/F10, Ctrl+F8/F9)
  | 'contra'
  | 'payment'
  | 'receipt'
  | 'journal'
  | 'sales'
  | 'purchase'
  | 'credit-note'
  | 'debit-note'
  | 'stock-journal'
  | 'physical-stock'
  | 'sales-order'
  | 'purchase-order'
  | 'delivery-note'
  | 'receipt-note'
  | 'rejection-in'
  | 'rejection-out'
  | 'quotation-entry'
  // Masters
  | 'chart-of-accounts'
  | 'ledgers'
  | 'ledger-create'
  | 'stock-items'
  | 'stock-item-create'
  | 'godowns'
  | 'price-lists'
  | 'bom-recipes'
  | 'manufacturing-journal'
  | 'numbering-costcenters-budgets'
  // Transactions, Registers & Banking
  | 'daybook'
  | 'quotations'
  | 'pending-orders'
  | 'pending-challans'
  | 'bank-reconciliation'
  | 'cheque-register'
  | 'cash-bank-book'
  | 'cash-flow'
  // Financial Statements
  | 'trial-balance'
  | 'profit-loss'
  | 'balance-sheet'
  | 'ratio-analysis'
  | 'bills-receivable'
  | 'bills-payable'
  | 'msme-43bh-compliance'
  | 'credit-interest-reminders'
  | 'gstr-1'
  | 'gstr-2b-ims'
  // Configuration, Company & Period
  | 'f11-features'
  | 'company-switch'
  | 'period-switch'
  | 'fy-rollover'
  | 'f12-preferences'
  // Security & Utilities
  | 'security-roles-lock'
  | 'maker-checker'
  | 'edit-log'
  | 'custom-udf'
  | 'audit-review'
  | 'bulk-import'
  | 'duplicate-ledger-merge'
  | 'backup-vault-manager';

export interface AnkeBridgeRouteParams {
  voucherId?: string;
  companyId?: string;
  companyName?: string;
  fyKey?: string;
  date?: string;
  initialDraft?: Partial<AnkeInvoiceDraft>;
  initialMode?: AnkeInvoiceEntryMode;
}

export interface AnkeShortcutLikeEvent {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface AnkeBridgeHandle {
  openRoute: (routeId: AnkeBridgeRouteId, params?: AnkeBridgeRouteParams) => Promise<boolean>;
  closeActive: () => boolean;
  isModuleOpen: () => boolean;
  getActiveRoute: () => AnkeBridgeRouteId | null;
  openGoTo: () => void;
  openShortcutGuide: () => void;
}

interface DestroyableHandle {
  destroy?: () => void;
  close?: () => void;
  switchVoucherType?: (nextType: AnkeAccountingVoucherType) => Promise<void> | void;
  focusFirst?: () => void;
}

interface AnkeLegacyWindow extends Window {
  AnkeLegacyBridge?: AnkeBridgeHandle;
  AnkeAppRouter?: AnkeBridgeHandle;
  AnkeEntryGateway?: {
    hasActiveCompany?: () => boolean;
    getActiveCompanyId?: () => string | null;
    getActiveCompanyName?: () => string | null;
    closeAnyDropdownOrHub?: () => boolean;
    refreshCompanyViews?: () => void;
    openCompanyById?: (companyId: string) => void;
  };
  AnkeAccountingVouchers?: {
    open?: (voucherType: string) => void;
    close?: (silent?: boolean) => void;
    isOpen?: () => boolean;
    toggleF12Drawer?: () => void;
  };
  AnkeSalesVoucher?: {
    open?: (opts?: Record<string, unknown>) => void;
    openPurchase?: (opts?: Record<string, unknown>) => void;
    openForEdit?: (voucherId: string, voucherType?: AnkeInvoiceVoucherType) => boolean;
    openSalesVoucherForEdit?: (voucherId: string) => boolean;
    close?: (silent?: boolean) => void;
    isOpen?: () => boolean;
  };
  AnkeGSTReportsController?: {
    openGSTReports?: (tab?: string) => void;
  };
}

/**
 * Pure keyboard shortcut -> route resolver (Rules 3, 27, 40, 45, 46, 71).
 */
export function resolveShortcutToBridgeRoute(
  ev: AnkeShortcutLikeEvent
): AnkeBridgeRouteId | 'GOTO_PALETTE' | 'SHORTCUT_GUIDE' | null {
  if (!ev || typeof ev.key !== 'string' || !ev.key) return null;
  const key = ev.key;
  const keyLower = key.toLowerCase();
  const hasCtrlOrMeta = Boolean(ev.ctrlKey || ev.metaKey);
  const hasAlt = Boolean(ev.altKey);
  const hasShift = Boolean(ev.shiftKey);

  // Alt+G -> Global Go-To Command Palette
  if (hasAlt && !hasCtrlOrMeta && !hasShift && keyLower === 'g') {
    return 'GOTO_PALETTE';
  }

  // F1 -> Context-Sensitive Shortcut Pocket Guide
  if (!hasAlt && !hasCtrlOrMeta && !hasShift && key === 'F1') {
    return 'SHORTCUT_GUIDE';
  }

  // Plain F-series (no modifiers)
  if (!hasAlt && !hasCtrlOrMeta && !hasShift) {
    switch (key) {
      case 'F3':
        return 'company-switch';
      case 'F4':
        return 'contra';
      case 'F5':
        return 'payment';
      case 'F6':
        return 'receipt';
      case 'F7':
        return 'journal';
      case 'F8':
        return 'sales';
      case 'F9':
        return 'purchase';
      case 'F11':
        return 'f11-features';
      default:
        return null;
    }
  }

  // Alt + F-series
  if (hasAlt && !hasCtrlOrMeta && !hasShift) {
    switch (key) {
      case 'F2':
        return 'period-switch';
      case 'F5':
        return 'debit-note';
      case 'F6':
        return 'credit-note';
      case 'F7':
        return 'stock-journal';
      case 'F8':
        return 'delivery-note';
      case 'F9':
        return 'receipt-note';
      case 'F10':
        return 'physical-stock';
      default:
        return null;
    }
  }

  // Ctrl + F-series
  if (hasCtrlOrMeta && !hasAlt && !hasShift) {
    switch (key) {
      case 'F7':
        return 'physical-stock';
      case 'F8':
        return 'sales-order';
      case 'F9':
        return 'purchase-order';
      default:
        return null;
    }
  }

  return null;
}

const MENU_ACTION_ROUTE_MAP: Readonly<Record<string, AnkeBridgeRouteId>> = {
  // Vouchers
  'voucher-contra': 'contra',
  'f4-contra': 'contra',
  'F4': 'contra',
  'voucher-payment': 'payment',
  'f5-payment': 'payment',
  'F5': 'payment',
  'voucher-receipt': 'receipt',
  'f6-receipt': 'receipt',
  'F6': 'receipt',
  'voucher-journal': 'journal',
  'f7-journal': 'journal',
  'F7': 'journal',
  'voucher-sales': 'sales',
  'f8-sales': 'sales',
  'F8': 'sales',
  'vouchers-entry': 'sales',
  'voucher-purchase': 'purchase',
  'f9-purchase': 'purchase',
  'F9': 'purchase',
  'voucher-credit-note': 'credit-note',
  'credit-note': 'credit-note',
  'voucher-debit-note': 'debit-note',
  'debit-note': 'debit-note',
  'voucher-stock-journal': 'stock-journal',
  'stock-journal': 'stock-journal',
  'voucher-physical-stock': 'physical-stock',
  'physical-stock': 'physical-stock',
  'voucher-sales-order': 'sales-order',
  'sales-order': 'sales-order',
  'voucher-purchase-order': 'purchase-order',
  'purchase-order': 'purchase-order',
  'voucher-delivery-note': 'delivery-note',
  'delivery-note': 'delivery-note',
  'voucher-receipt-note': 'receipt-note',
  'receipt-note': 'receipt-note',
  'voucher-rejection-in': 'rejection-in',
  'voucher-rejection-out': 'rejection-out',
  'quotation-entry': 'quotation-entry',

  // Masters
  'chart-of-accounts': 'chart-of-accounts',
  'ledgers': 'ledgers',
  'ledgers-directory': 'ledgers',
  'master-create-ledger': 'ledger-create',
  'master-alter-ledger': 'ledgers',
  'master-create-group': 'chart-of-accounts',
  'master-alter-group': 'chart-of-accounts',
  'stock-items': 'stock-items',
  'stock-summary': 'stock-items',
  'master-create-stock': 'stock-item-create',
  'master-create-stock-group': 'stock-items',
  'master-create-unit': 'stock-items',
  'godowns': 'godowns',
  'price-lists': 'price-lists',
  'bom-recipes': 'bom-recipes',
  'manufacturing-journal': 'manufacturing-journal',
  'cost-centres': 'numbering-costcenters-budgets',
  'numbering-costcenters-budgets': 'numbering-costcenters-budgets',

  // Registers & Banking
  'daybook': 'daybook',
  'quotations': 'quotations',
  'pending-orders': 'pending-orders',
  'pending-challans': 'pending-challans',
  'bank-reconciliation': 'bank-reconciliation',
  'cheque-register': 'cheque-register',
  'cash-bank-book': 'cash-bank-book',
  'cash-flow': 'cash-flow',

  // Financial Statements
  'trial-balance': 'trial-balance',
  'profit-and-loss': 'profit-loss',
  'profit-loss': 'profit-loss',
  'balance-sheet': 'balance-sheet',
  'ratio-analysis': 'ratio-analysis',
  'bills-receivable': 'bills-receivable',
  'bills-outstanding': 'bills-receivable',
  'receivables-aging': 'bills-receivable',
  'bills-payable': 'bills-payable',
  'payables-aging': 'bills-payable',
  'msme-43bh-compliance': 'msme-43bh-compliance',
  'msme-43bh': 'msme-43bh-compliance',
  'section-43bh': 'msme-43bh-compliance',
  'credit-interest-reminders': 'credit-interest-reminders',
  'interest-calculation': 'credit-interest-reminders',
  'payment-reminders': 'credit-interest-reminders',
  'balance-confirmation': 'credit-interest-reminders',
  'gstr-1': 'gstr-1',
  'gstr1': 'gstr-1',
  'gst-gstr1': 'gstr-1',
  'gstr-1-return': 'gstr-1',
  'gstr-2b-ims': 'gstr-2b-ims',
  'gstr-2b': 'gstr-2b-ims',
  'gstr2b': 'gstr-2b-ims',
  'gstr2b-ims': 'gstr-2b-ims',
  'ims-reconciliation': 'gstr-2b-ims',
  'gst-gstr2b': 'gstr-2b-ims',

  // Company, Period & Features
  'f11-features': 'f11-features',
  'F11': 'f11-features',
  'switch-company': 'company-switch',
  'f3-company': 'company-switch',
  'F3': 'company-switch',
  'change-period': 'period-switch',
  'period-switch': 'period-switch',
  'fy-rollover': 'fy-rollover',
  'configure-workspace': 'f12-preferences',
  'configure': 'f12-preferences',

  // Security & Utilities
  'security-roles-lock': 'security-roles-lock',
  'maker-checker': 'maker-checker',
  'audit-trail': 'edit-log',
  'edit-log': 'edit-log',
  'custom-udf': 'custom-udf',
  'audit-review': 'audit-review',
  'bulk-import': 'bulk-import',
  'duplicate-ledger-merge': 'duplicate-ledger-merge',
  'backup-vault-manager': 'backup-vault-manager',
};

/**
 * Pure mapper from menu/hub/sidebar action strings to canonical bridge routes.
 */
export function resolveMenuActionToBridgeRoute(action: string): AnkeBridgeRouteId | null {
  const key = String(action || '').trim();
  if (!key) return null;
  return MENU_ACTION_ROUTE_MAP[key] ?? null;
}

// ============================================================================
// Runtime Bridge Controller
// ============================================================================

const CANVAS_HOST_ID = 'anke-modular-canvas-host';

let bridgeInitialized = false;
let activeRouteId: AnkeBridgeRouteId | null = null;
let activeHandle: DestroyableHandle | null = null;
let activeOverlayHandle: DestroyableHandle | null = null;
let routeRequestSeq = 0;

function hostWin(): AnkeLegacyWindow | null {
  return typeof window !== 'undefined' ? (window as unknown as AnkeLegacyWindow) : null;
}

function isWorkspaceActive(): boolean {
  if (typeof document === 'undefined') return false;
  const workspaceShell = document.getElementById('anke-workspace-shell');
  if (!workspaceShell || workspaceShell.classList.contains('hidden')) {
    return false;
  }
  const websiteEl =
    document.getElementById('anke-website-root') ||
    document.getElementById('website-landing');
  if (websiteEl && !websiteEl.classList.contains('hidden')) {
    return false;
  }
  const entryGateway = document.getElementById('anke-entry-gateway');
  if (entryGateway && !entryGateway.classList.contains('hidden')) {
    return false;
  }
  return true;
}

function resolveCompanyInfo(params?: AnkeBridgeRouteParams): {
  companyId: string;
  companyName: string;
  fyKey?: string;
} {
  const activeCtx = getActiveCompanyContext();
  const w = hostWin();
  const domName =
    typeof document !== 'undefined'
      ? document.getElementById('anke-header-company-name')?.textContent?.trim() || ''
      : '';
  const rawId =
    params?.companyId ||
    w?.AnkeEntryGateway?.getActiveCompanyId?.() ||
    activeCtx?.companyId ||
    'CMP_10001';
  const companyId = normalizeCompanyId(rawId);
  const companyName =
    params?.companyName ||
    w?.AnkeEntryGateway?.getActiveCompanyName?.() ||
    activeCtx?.name ||
    domName ||
    'Anke Cloud OS Company';

  return {
    companyId,
    companyName,
    fyKey: params?.fyKey,
  };
}

function closeLegacyDropdownsAndHubs(): void {
  const w = hostWin();
  try {
    w?.AnkeEntryGateway?.closeAnyDropdownOrHub?.();
  } catch {
    // Ignore legacy gateway cleanup errors
  }

  if (typeof document === 'undefined') return;
  document
    .querySelectorAll<HTMLElement>('[data-menu-panel]')
    .forEach((panel) => panel.classList.add('hidden'));
  document
    .querySelectorAll<HTMLElement>(
      '#anke-reports-hub-modal, #anke-masters-hub-modal, #anke-gst-hub-modal, #anke-studio-vault-modal, #anke-other-vouchers-modal, #anke-configure-modal'
    )
    .forEach((modal) => modal.classList.add('hidden'));
}

function ensureCanvasHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const mainStage = document.getElementById('anke-main-stage');
  if (!mainStage) return null;

  let host = document.getElementById(CANVAS_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = CANVAS_HOST_ID;
    host.className = 'anke-shell-host';
    host.style.display = 'none';
    host.style.width = '100%';
    host.style.minHeight = '100%';
    host.style.flex = '1 1 auto';
    host.style.backgroundColor = '#FDFBF7';
    host.style.color = '#333333';
    mainStage.appendChild(host);
  }
  return host;
}

function setGatewayVisibility(visible: boolean): void {
  if (typeof document === 'undefined') return;
  const gatewaySlot = document.getElementById('anke-modules-slot');
  if (gatewaySlot) {
    if (visible) gatewaySlot.classList.remove('hidden');
    else gatewaySlot.classList.add('hidden');
  }
  const submodulesHost = document.getElementById('anke-submodules-host');
  if (submodulesHost && !visible) {
    submodulesHost.classList.add('hidden');
  }
}

function clearStrayOverlays(): void {
  if (typeof document === 'undefined') return;
  document
    .querySelectorAll('.anke-left-overlay-drawer, .anke-fuzzy-backdrop')
    .forEach((el) => el.remove());
}

/**
 * Cleanly closes any active modular screen and returns to Gateway of Anke.
 */
export function closeActiveBridgeModule(): boolean {
  let closed = false;

  if (activeOverlayHandle) {
    try {
      activeOverlayHandle.close?.();
      activeOverlayHandle.destroy?.();
    } catch {
      // Defensive cleanup per Rule 90
    }
    activeOverlayHandle = null;
    closed = true;
  }

  if (activeHandle) {
    try {
      activeHandle.destroy?.();
      activeHandle.close?.();
    } catch {
      // Defensive cleanup per Rule 90
    }
    activeHandle = null;
    closed = true;
  }

  const host = typeof document !== 'undefined' ? document.getElementById(CANVAS_HOST_ID) : null;
  if (host) {
    if (host.style.display !== 'none' || host.innerHTML !== '') {
      closed = true;
    }
    host.style.display = 'none';
    host.innerHTML = '';
  }

  clearStrayOverlays();
  activeRouteId = null;
  setGatewayVisibility(true);
  clearAnkeMagicRailReportActions();
  setAnkeMagicRailState({ screenKind: 'gateway', screenTitle: 'GATEWAY' });
  syncAnkeMagicRailDrawerState();

  // Focus first Gateway card cleanly on return
  if (closed && typeof document !== 'undefined') {
    const firstCard = document.querySelector<HTMLElement>('.gateway-icon-card');
    if (firstCard && typeof firstCard.focus === 'function') {
      firstCard.focus();
    }
  }

  return closed;
}

export function resolveMagicRailContextForRoute(routeId: AnkeBridgeRouteId): AnkeMagicRailContext {
  switch (routeId) {
    case 'contra':
      return { screenKind: 'voucher', activeKey: 'F4', screenTitle: 'F4 : Contra' };
    case 'payment':
      return { screenKind: 'voucher', activeKey: 'F5', screenTitle: 'F5 : Payment' };
    case 'receipt':
      return { screenKind: 'voucher', activeKey: 'F6', screenTitle: 'F6 : Receipt' };
    case 'journal':
      return { screenKind: 'voucher', activeKey: 'F7', screenTitle: 'F7 : Journal' };
    case 'sales':
      return { screenKind: 'voucher', activeKey: 'F8', screenTitle: 'F8 : Sales' };
    case 'purchase':
      return { screenKind: 'voucher', activeKey: 'F9', screenTitle: 'F9 : Purchase' };
    case 'credit-note':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F6 : Credit Note' };
    case 'debit-note':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F5 : Debit Note' };
    case 'stock-journal':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F7 : Stock Journal' };
    case 'physical-stock':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F10 : Physical Stock' };
    case 'sales-order':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Ctrl+F8 : Sales Order' };
    case 'purchase-order':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Ctrl+F9 : Purchase Order' };
    case 'delivery-note':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F8 : Delivery Note' };
    case 'receipt-note':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Alt+F9 : Receipt Note' };
    case 'rejection-in':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Rejection In' };
    case 'rejection-out':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Rejection Out' };
    case 'quotation-entry':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Quotation / Proforma' };
    case 'manufacturing-journal':
      return { screenKind: 'voucher', activeKey: 'F10', screenTitle: 'Manufacturing Journal' };
    case 'f11-features':
      return { screenKind: 'voucher', activeKey: 'F11', screenTitle: 'F11 : Features' };
    case 'daybook':
      return { screenKind: 'report', screenTitle: 'Daybook / Register' };
    case 'trial-balance':
      return { screenKind: 'report', screenTitle: 'Trial Balance' };
    case 'profit-loss':
      return { screenKind: 'report', screenTitle: 'Profit & Loss A/c' };
    case 'balance-sheet':
      return { screenKind: 'report', screenTitle: 'Balance Sheet' };
    case 'ratio-analysis':
      return { screenKind: 'report', screenTitle: 'Ratio Analysis' };
    case 'bills-receivable':
      return { screenKind: 'report', screenTitle: 'Bills Receivable' };
    case 'bills-payable':
      return { screenKind: 'report', screenTitle: 'Bills Payable' };
    case 'msme-43bh-compliance':
      return { screenKind: 'report', screenTitle: 'MSME 43B(h)' };
    case 'credit-interest-reminders':
      return { screenKind: 'report', screenTitle: 'Interest & Reminders' };
    case 'gstr-1':
      return { screenKind: 'report', screenTitle: 'GSTR-1 Return' };
    case 'gstr-2b-ims':
      return { screenKind: 'report', screenTitle: 'GSTR-2B & IMS' };
    case 'bank-reconciliation':
      return { screenKind: 'report', screenTitle: 'Bank Reconciliation' };
    case 'cheque-register':
      return { screenKind: 'report', screenTitle: 'Cheque Register' };
    case 'cash-bank-book':
      return { screenKind: 'report', screenTitle: 'Cash & Bank Book' };
    case 'cash-flow':
      return { screenKind: 'report', screenTitle: 'Cash Flow Projection' };
    case 'pending-orders':
      return { screenKind: 'report', screenTitle: 'Pending Orders' };
    case 'pending-challans':
      return { screenKind: 'report', screenTitle: 'Pending Challans' };
    case 'quotations':
      return { screenKind: 'report', screenTitle: 'Quotations Register' };
    case 'audit-review':
      return { screenKind: 'report', screenTitle: 'Audit Review' };
    case 'edit-log':
      return { screenKind: 'report', screenTitle: 'Audit Edit Log' };
    default:
      return { screenKind: 'report', screenTitle: routeId.replace(/-/g, ' ') };
  }
}

function renderModuleErrorBoundary(
  host: HTMLElement,
  routeId: AnkeBridgeRouteId,
  err: unknown
): void {
  const message = err instanceof Error ? err.message : String(err || 'Unexpected error');
  host.innerHTML = `
    <div style="padding: 32px; max-width: 640px; margin: 40px auto; background: #FFFFFF; border: 1px solid #DFD8C8; border-top: 4px solid #800000; border-radius: 6px; color: #333333;">
      <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #800000; font-family: monospace;">
        ANKE CLOUD OS · MODULE RECOVERY
      </div>
      <h2 style="margin: 6px 0 8px; font-size: 18px; font-weight: 700;">Unable to open module (${escapeAnkeHtml(routeId)})</h2>
      <p style="margin: 0 0 18px; font-size: 13px; color: #5C5852;">${escapeAnkeHtml(message)}</p>
      <div style="display: flex; gap: 10px;">
        <button type="button" data-bridge-retry="1" style="padding: 8px 16px; background: #800000; color: #FDFBF7; border: 1px solid #800000; border-radius: 4px; font-size: 12.5px; font-weight: 600; cursor: pointer;">Reload Module</button>
        <button type="button" data-bridge-gateway="1" style="padding: 8px 16px; background: #FDFBF7; color: #333333; border: 1px solid #DFD8C8; border-radius: 4px; font-size: 12.5px; font-weight: 600; cursor: pointer;">Return to Gateway (Esc)</button>
      </div>
    </div>
  `;
  host.querySelector('[data-bridge-retry="1"]')?.addEventListener('click', () => {
    void openAnkeBridgeRoute(routeId);
  });
  host.querySelector('[data-bridge-gateway="1"]')?.addEventListener('click', () => {
    closeActiveBridgeModule();
  });
}

function mapVoucherCodeToRoute(code: string): AnkeBridgeRouteId {
  const upper = String(code || '').toUpperCase();
  if (upper.includes('CONTRA')) return 'contra';
  if (upper.includes('PAYMENT')) return 'payment';
  if (upper.includes('RECEIPT_NOTE')) return 'receipt-note';
  if (upper.includes('RECEIPT')) return 'receipt';
  if (upper.includes('STOCK_JOURNAL')) return 'stock-journal';
  if (upper.includes('JOURNAL')) return 'journal';
  if (upper.includes('CREDIT')) return 'credit-note';
  if (upper.includes('DEBIT')) return 'debit-note';
  if (upper.includes('SALES_ORDER')) return 'sales-order';
  if (upper.includes('PURCHASE_ORDER')) return 'purchase-order';
  if (upper.includes('DELIVERY')) return 'delivery-note';
  if (upper.includes('PURCHASE')) return 'purchase';
  return 'sales';
}

/**
 * Primary route dispatcher mounting every completed Anke Cloud OS module inside
 * the full-width Matte Ivory canvas (`#anke-modular-canvas-host`) with clean
 * `Esc` step-back to the Gateway screen.
 */
export async function openAnkeBridgeRoute(
  routeId: AnkeBridgeRouteId,
  params: AnkeBridgeRouteParams = {}
): Promise<boolean> {
  closeLegacyDropdownsAndHubs();
  const ctx = resolveCompanyInfo(params);
  const w = hostWin();

  // Overlay-only drawers that sit cleanly over the active screen without destroying it
  if (routeId === 'company-switch') {
    if (activeOverlayHandle) {
      activeOverlayHandle.close?.();
      activeOverlayHandle = null;
    }
    const handle = openF3CompanySwitcher(
      (company) => {
        invalidateCompanyWorkspaceCache();
        setActiveCompanyContext(company);
        try {
          w?.AnkeEntryGateway?.openCompanyById?.(company.companyId);
          w?.AnkeEntryGateway?.refreshCompanyViews?.();
        } catch {
          // Ignore legacy gateway refresh errors
        }
        const nameEl = document.getElementById('anke-header-company-name');
        const ctxNameEl = document.getElementById('anke-context-company-name');
        if (nameEl) nameEl.textContent = company.name;
        if (ctxNameEl) ctxNameEl.textContent = company.name;
        showToast(`Switched active company to ${company.name}`, 'success', 2000);
        if (activeRouteId) {
          void openAnkeBridgeRoute(activeRouteId);
        }
      },
      {
        activeCompanyId: ctx.companyId,
        onClose: () => {
          activeOverlayHandle = null;
        },
      }
    );
    activeOverlayHandle = handle;
    return true;
  }

  if (routeId === 'period-switch') {
    if (activeOverlayHandle) {
      activeOverlayHandle.close?.();
      activeOverlayHandle = null;
    }
    const handle = openAltF2PeriodSwitcher({
      companyId: ctx.companyId,
      companyName: ctx.companyName,
      onPeriodChanged: (period) => {
        const pillEl = document.getElementById('anke-header-period-pill');
        if (pillEl) pillEl.textContent = `FY ${period.fyKey.replace('_', '-')}`;
        showToast(`Active period set to FY ${period.fyKey.replace('_', '-')}`, 'success', 2000);
        if (activeRouteId) {
          void openAnkeBridgeRoute(activeRouteId, { fyKey: period.fyKey });
        }
      },
      onOpenRollover: () => {
        activeOverlayHandle = null;
        void openAnkeBridgeRoute('fy-rollover');
      },
      onClose: () => {
        activeOverlayHandle = null;
      },
    });
    activeOverlayHandle = handle;
    return true;
  }

  if (routeId === 'f12-preferences') {
    const currentPrefs = await loadCompanyWorkspacePreferences(ctx.companyId);
    const handle = openF12ConfigDrawer(
      activeRouteId ?? 'GATEWAY',
      currentPrefs,
      async (nextPrefs) => {
        await saveCompanyWorkspacePreferences(ctx.companyId, nextPrefs);
        showToast('Workspace preferences saved', 'success', 2000);
      },
      {
        companyId: ctx.companyId,
        onClose: () => {
          activeOverlayHandle = null;
        },
      }
    );
    activeOverlayHandle = handle;
    return true;
  }

  // Full-width canvas routes inside #anke-main-stage
  const host = ensureCanvasHost();
  if (!host) return false;

  const accountingTypeMap: Partial<Record<AnkeBridgeRouteId, AnkeAccountingVoucherType>> = {
    contra: 'F4_CONTRA',
    payment: 'F5_PAYMENT',
    receipt: 'F6_RECEIPT',
    journal: 'F7_JOURNAL',
  };

  // Zero-flicker instant in-place switch across F4 Contra / F5 Payment / F6 Receipt / F7 Journal
  const inPlaceAccountingType = accountingTypeMap[routeId];
  if (
    inPlaceAccountingType &&
    !params.voucherId &&
    activeHandle?.switchVoucherType &&
    activeRouteId &&
    Boolean(accountingTypeMap[activeRouteId])
  ) {
    activeRouteId = routeId;
    setAnkeMagicRailState(resolveMagicRailContextForRoute(routeId));
    await activeHandle.switchVoucherType(inPlaceAccountingType);
    return true;
  }

  const reqId = ++routeRequestSeq;
  clearAnkeMagicRailReportActions();

  const onReturnGateway = () => {
    closeActiveBridgeModule();
  };

  const onSavedNotify = () => {
    try {
      w?.AnkeEntryGateway?.refreshCompanyViews?.();
    } catch {
      // Ignore host refresh hook errors
    }
  };

  // Render into a detached staging container so the existing screen stays visible
  // during async vault loads — eliminating blank white flashes on voucher switch.
  const staging = document.createElement('div');
  staging.className = 'anke-stage-wrapper';
  staging.style.width = '100%';
  staging.style.minHeight = '100%';

  const commitMountedModule = (nextHandle: DestroyableHandle | null): boolean => {
    if (reqId !== routeRequestSeq) {
      try {
        nextHandle?.destroy?.();
        nextHandle?.close?.();
      } catch {
        // Ignore stale cleanup errors
      }
      return false;
    }

    if (activeHandle) {
      try {
        activeHandle.destroy?.();
        activeHandle.close?.();
      } catch {
        // Defensive cleanup
      }
      activeHandle = null;
    }
    clearStrayOverlays();
    setGatewayVisibility(false);

    if (typeof host.replaceChildren === 'function') {
      host.replaceChildren(staging);
    } else {
      host.innerHTML = '';
      host.appendChild(staging);
    }
    host.style.display = 'block';
    activeHandle = nextHandle;
    activeRouteId = routeId;
    setAnkeMagicRailState(resolveMagicRailContextForRoute(routeId));
    syncAnkeMagicRailDrawerState();

    // Focus first editable input AFTER attaching to live DOM
    if (nextHandle?.focusFirst) {
      nextHandle.focusFirst();
    } else {
      const firstInput = staging.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])'
      );
      if (firstInput && typeof firstInput.focus === 'function') {
        firstInput.focus();
      }
    }
    return true;
  };

  try {
    let nextHandle: DestroyableHandle | null = null;
    switch (routeId) {
      // --- F4–F7 Accounting Vouchers ---
      case 'contra':
      case 'payment':
      case 'receipt':
      case 'journal': {
        const typeMap: Record<'contra' | 'payment' | 'receipt' | 'journal', AnkeAccountingVoucherType> = {
          contra: 'F4_CONTRA',
          payment: 'F5_PAYMENT',
          receipt: 'F6_RECEIPT',
          journal: 'F7_JOURNAL',
        };
        nextHandle = await openAccountingVoucherScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          voucherType: typeMap[routeId],
          voucherId: params.voucherId,
          fyKey: ctx.fyKey,
          onSaved: onSavedNotify,
          onSwitchVoucherType: (nextType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(nextType));
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- F8 Sales & F9 Purchase ---
      case 'sales':
      case 'purchase': {
        const voucherType: AnkeInvoiceVoucherType =
          routeId === 'sales' ? 'F8_SALES' : 'F9_PURCHASE';
        const mergedDraft =
          params.initialDraft || params.date
            ? { ...(params.initialDraft || {}), ...(params.date ? { date: params.date } : {}) }
            : undefined;
        nextHandle = await openSalesOrPurchaseInvoiceScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          voucherType,
          voucherId: params.voucherId,
          initialMode: params.initialMode,
          fyKey: ctx.fyKey,
          initialDraft: mergedDraft,
          onSaved: onSavedNotify,
          onSwitchVoucherType: (nextType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(nextType));
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Alt+F6 Credit Note & Alt+F5 Debit Note ---
      case 'credit-note':
      case 'debit-note': {
        const noteType: AnkeCreditDebitNoteType =
          routeId === 'credit-note' ? 'CREDIT_NOTE' : 'DEBIT_NOTE';
        nextHandle = await openCreditOrDebitNoteScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          noteType,
          voucherId: params.voucherId,
          fyKey: ctx.fyKey,
          onSaved: onSavedNotify,
          onSwitchVoucherType: (nextType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(nextType));
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Alt+F7 Stock Journal & Alt+F10 Physical Stock ---
      case 'stock-journal': {
        nextHandle = await openStockJournalScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: onSavedNotify,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'physical-stock': {
        nextHandle = await openPhysicalStockScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: onSavedNotify,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Ctrl+F8 Sales Order & Ctrl+F9 Purchase Order ---
      case 'sales-order':
      case 'purchase-order': {
        const orderType: AnkeOrderType =
          routeId === 'sales-order' ? 'SALES_ORDER' : 'PURCHASE_ORDER';
        nextHandle = await openOrderScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          orderType,
          fyKey: ctx.fyKey,
          onSaved: onSavedNotify,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Alt+F8 Delivery Note, Alt+F9 Receipt Note, Rejection In/Out ---
      case 'delivery-note':
      case 'receipt-note':
      case 'rejection-in':
      case 'rejection-out': {
        const docMap: Record<
          'delivery-note' | 'receipt-note' | 'rejection-in' | 'rejection-out',
          AnkeChallanDocType
        > = {
          'delivery-note': 'DELIVERY_NOTE',
          'receipt-note': 'RECEIPT_NOTE',
          'rejection-in': 'REJECTION_IN',
          'rejection-out': 'REJECTION_OUT',
        };
        nextHandle = await openChallanOrRejectionScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          docType: docMap[routeId],
          fyKey: ctx.fyKey,
          onSaved: onSavedNotify,
          onOpenRegister: () => {
            void openAnkeBridgeRoute('pending-challans');
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Quotations & Proforma Estimates ---
      case 'quotation-entry': {
        nextHandle = await openQuotationScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onSaved: onSavedNotify,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'quotations': {
        nextHandle = await openQuotationRegister(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- F11 Company Features & FY Rollover ---
      case 'f11-features': {
        nextHandle = openF11CompanyFeatures(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: () => {
            invalidateCompanyWorkspaceCache(ctx.companyId);
            onSavedNotify();
            showToast('Company F11 Features saved', 'success', 2000);
          },
          onCancel: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'fy-rollover': {
        nextHandle = openFinancialYearRolloverScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onCompleted: () => {
            invalidateCompanyWorkspaceCache(ctx.companyId);
            onSavedNotify();
            showToast('Financial Year Rollover completed', 'success', 2000);
          },
          onCancel: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Masters ---
      case 'chart-of-accounts': {
        nextHandle = await openChartOfAccountsTree(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'ledgers': {
        nextHandle = await openLedgerDirectory(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'ledger-create': {
        nextHandle = await openLedgerMasterForm(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: () => {
            invalidateCompanyWorkspaceCache(ctx.companyId);
            onSavedNotify();
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'stock-items': {
        nextHandle = await openStockItemDirectory(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'stock-item-create': {
        nextHandle = await openStockItemMasterForm(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: () => {
            invalidateCompanyWorkspaceCache(ctx.companyId);
            onSavedNotify();
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'godowns': {
        nextHandle = await openGodownMasterForm(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onSaved: onSavedNotify,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'price-lists': {
        nextHandle = await openPriceListManager(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'bom-recipes': {
        nextHandle = await openBomRecipeBuilder(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'manufacturing-journal': {
        nextHandle = await openManufacturingJournalScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'numbering-costcenters-budgets': {
        nextHandle = openNumberingCostCentersAndBudgetsScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Transactions, Registers & Banking ---
      case 'daybook': {
        nextHandle = await openDaybookRegister(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onOpenVoucherScreen: ({ action, row, voucherTypeCode }) => {
            const targetRoute = mapVoucherCodeToRoute(voucherTypeCode);
            void openAnkeBridgeRoute(targetRoute, {
              voucherId: action === 'ALTER' ? row?.id : undefined,
            });
          },
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'pending-orders': {
        nextHandle = await openPendingOrdersRegister(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'pending-challans': {
        nextHandle = await openPendingChallansRegister(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'bank-reconciliation': {
        nextHandle = await openBankReconciliationScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'cheque-register': {
        nextHandle = await openChequeRegisterScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'cash-bank-book': {
        nextHandle = await openCashAndBankBookScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'cash-flow': {
        nextHandle = await openCashFlowStatementAndProjection(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Financial Statements (Domain 8) ---
      case 'trial-balance': {
        nextHandle = await openTrialBalanceScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType), { voucherId });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'profit-loss': {
        nextHandle = await openProfitAndLossScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType), { voucherId });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'balance-sheet': {
        nextHandle = await openBalanceSheetScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType), { voucherId });
          },
          onOpenProfitAndLoss: () => {
            void openAnkeBridgeRoute('profit-loss', { fyKey: ctx.fyKey });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'ratio-analysis': {
        nextHandle = openRatioAnalysisScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenBalanceSheet: () => {
            void openAnkeBridgeRoute('balance-sheet', { fyKey: ctx.fyKey });
          },
          onOpenProfitAndLoss: () => {
            void openAnkeBridgeRoute('profit-loss', { fyKey: ctx.fyKey });
          },
          onDrillDownToReport: (payload) => {
            const target: AnkeBridgeRouteId =
              payload.component.targetReport === 'BALANCE_SHEET'
                ? 'balance-sheet'
                : 'profit-loss';
            void openAnkeBridgeRoute(target, { fyKey: payload.fyKey });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'bills-receivable':
      case 'bills-payable': {
        nextHandle = await openBillsOutstandingScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          initialMode: routeId === 'bills-payable' ? 'PAYABLE' : 'RECEIVABLE',
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType), { voucherId });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'msme-43bh-compliance': {
        nextHandle = await openSection43BhComplianceScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType), { voucherId });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'credit-interest-reminders': {
        nextHandle = await openInterestAndReminderScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType || 'F8_SALES'), { voucherId });
          },
          onExit: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'gstr-1': {
        nextHandle = await openGstr1ReturnScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType || 'F8_SALES'), { voucherId });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'gstr-2b-ims': {
        nextHandle = await openGstr2bImsReconciliationScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          fyKey: ctx.fyKey,
          onOpenVoucher: (voucherId, voucherType) => {
            void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType || 'F9_PURCHASE'), { voucherId });
          },
          onCreatePurchaseVoucher: (prefill) => {
            void openAnkeBridgeRoute('purchase', {
              initialDraft: prefill,
              initialMode: 'ACCOUNTING_INVOICE',
            });
          },
          onEscape: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      // --- Security, Audit & Utilities ---
      case 'security-roles-lock': {
        nextHandle = await openSecurityRolesAndLockScreen(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'maker-checker': {
        nextHandle = await openMakerCheckerApprovalQueue(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'edit-log': {
        nextHandle = await openEditLogViewer(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'custom-udf': {
        nextHandle = await openCustomUdfBuilder(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'audit-review': {
        nextHandle = await openAuditReviewTracker(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'bulk-import': {
        nextHandle = await openBulkMasterImportWizard(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'duplicate-ledger-merge': {
        nextHandle = await openDuplicateLedgerMerge(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }
      case 'backup-vault-manager': {
        nextHandle = await openVaultBackupRestoreManager(staging, {
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          onClose: onReturnGateway,
        });
        return commitMountedModule(nextHandle);
      }

      default:
        return false;
    }
  } catch (err) {
    renderModuleErrorBoundary(host, routeId, err);
    return false;
  }
}

function handleGoToItemNavigation(item: AnkeGoToItem): void {
  const routeKey = String(item.route || item.id || '').trim();
  if (routeKey === 'gst-reports') {
    closeActiveBridgeModule();
    hostWin()?.AnkeGSTReportsController?.openGSTReports?.('GSTR1');
    return;
  }

  const resolved =
    resolveMenuActionToBridgeRoute(routeKey) ||
    resolveMenuActionToBridgeRoute(item.id) ||
    (routeKey as AnkeBridgeRouteId);

  if (resolved) {
    void openAnkeBridgeRoute(resolved);
  }
}

export function openGlobalGoToPalette(): void {
  if (!isWorkspaceActive()) return;
  openAnkeGoToPalette({
    items: DEFAULT_ANKE_GOTO_ITEMS,
    onNavigate: handleGoToItemNavigation,
  });
}

// ============================================================================
// Bootstrapper (Zero Disruption to Login, OAuth, or Vault Initialization)
// ============================================================================

export function initAnkeLegacyBridge(): AnkeBridgeHandle {
  const bridgeHandle: AnkeBridgeHandle = {
    openRoute: openAnkeBridgeRoute,
    closeActive: closeActiveBridgeModule,
    isModuleOpen: () => activeRouteId !== null,
    getActiveRoute: () => activeRouteId,
    openGoTo: openGlobalGoToPalette,
    openShortcutGuide: () => {
      if (isWorkspaceActive()) openAnkeShortcutGuide();
    },
  };

  const w = hostWin();
  if (!w || typeof document === 'undefined') {
    return bridgeHandle;
  }

  if (bridgeInitialized) {
    return bridgeHandle;
  }
  bridgeInitialized = true;

  w.AnkeLegacyBridge = bridgeHandle;
  w.AnkeAppRouter = bridgeHandle;

  // Unregister any stale Service Workers & purge old caches immediately on startup
  purgeStaleServiceWorkersAndCaches();
  ensureAnkeMagicRailStyles();
  initAnkeMagicRailController();
  setAnkeMagicRailState({ screenKind: 'gateway', screenTitle: 'GATEWAY' });
  initStandaloneAppShell({
    skipServiceWorker: true,
    onUnhandledShortcut: (shortcutId) => {
      if (!isWorkspaceActive()) return;
      if (shortcutId === 'Ctrl+G') {
        openGlobalGoToPalette();
      } else if (shortcutId === 'F1') {
        openAnkeShortcutGuide();
      }
    },
  });

  // Provide clean compatibility hooks for legacy index.html callers
  w.AnkeAccountingVouchers = {
    open: (voucherType: string) => {
      void openAnkeBridgeRoute(mapVoucherCodeToRoute(voucherType));
    },
    close: () => {
      closeActiveBridgeModule();
    },
    isOpen: () =>
      activeRouteId === 'contra' ||
      activeRouteId === 'payment' ||
      activeRouteId === 'receipt' ||
      activeRouteId === 'journal',
    toggleF12Drawer: () => {
      void openAnkeBridgeRoute('f12-preferences');
    },
  };

  // Listen to `anke:goto` dispatched by Alt+G inside any active module
  w.addEventListener('anke:goto', (ev: Event) => {
    const customEv = ev as CustomEvent<AnkeGoToItem>;
    if (customEv.detail) {
      handleGoToItemNavigation(customEv.detail);
    }
  });

  // Global keyboard shortcuts (capture phase, strictly active only inside workspace shell)
  w.addEventListener(
    'keydown',
    (ev: KeyboardEvent) => {
      if (!isWorkspaceActive()) return;
      if (!ev || typeof ev.key !== 'string') return;

      const resolved = resolveShortcutToBridgeRoute(ev);
      if (resolved === 'GOTO_PALETTE') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        openGlobalGoToPalette();
        return;
      }
      if (resolved === 'SHORTCUT_GUIDE') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        openAnkeShortcutGuide();
        return;
      }
      if (resolved) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        void openAnkeBridgeRoute(resolved);
        return;
      }
    },
    true
  );

  // Unified click interceptor (capture phase) for Menubar, Hub Modals, Right F-Bar & Gateway
  document.addEventListener(
    'click',
    (ev: MouseEvent) => {
      if (!isWorkspaceActive()) return;
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (!target) return;

      // 1. Explicit bridge route attribute (used on newly added Gateway/Menu/Sidebar controls)
      const explicitEl = target.closest<HTMLElement>('[data-bridge-route]');
      if (explicitEl) {
        const raw = explicitEl.getAttribute('data-bridge-route') || '';
        if (raw === 'GOTO_PALETTE') {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          closeLegacyDropdownsAndHubs();
          openGlobalGoToPalette();
          return;
        }
        const route = resolveMenuActionToBridgeRoute(raw) || (raw as AnkeBridgeRouteId);
        if (route) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          void openAnkeBridgeRoute(route);
          return;
        }
      }

      // 2. Top Menubar dropdown actions (`[data-menubar-action]`)
      const menuBtn = target.closest<HTMLElement>('[data-menubar-action]');
      if (menuBtn) {
        const action = menuBtn.getAttribute('data-menubar-action') || '';
        const route = resolveMenuActionToBridgeRoute(action);
        if (route) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          void openAnkeBridgeRoute(route);
          return;
        }
      }

      // 3. Hub Modal dispatch buttons (`[data-hub-dispatch]`)
      const hubBtn = target.closest<HTMLElement>('[data-hub-dispatch]');
      if (hubBtn) {
        const action = hubBtn.getAttribute('data-hub-dispatch') || '';
        const route = resolveMenuActionToBridgeRoute(action);
        if (route) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          void openAnkeBridgeRoute(route);
          return;
        }
      }

      // 4. Right F-Series Shortcut Sidebar buttons (`.sidebar-shortcut-btn`)
      const sidebarBtn = target.closest<HTMLElement>('.sidebar-shortcut-btn');
      if (sidebarBtn) {
        const keyAttr = sidebarBtn.getAttribute('data-key') || '';
        const actionAttr = sidebarBtn.getAttribute('data-action') || '';
        if (actionAttr === 'esc-back-shut' && activeRouteId) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          closeActiveBridgeModule();
          return;
        }
        const route =
          resolveMenuActionToBridgeRoute(actionAttr) ||
          resolveMenuActionToBridgeRoute(keyAttr);
        if (route) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          void openAnkeBridgeRoute(route);
          return;
        }
      }

      // 5. Gateway direct cards (`daybook`, `vouchers-entry`)
      const gwCard = target.closest<HTMLElement>('.gateway-icon-card[data-action]');
      if (gwCard) {
        const action = gwCard.getAttribute('data-action') || '';
        const route = resolveMenuActionToBridgeRoute(action);
        if (route) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          void openAnkeBridgeRoute(route);
          return;
        }
      }
    },
    true
  );

  return bridgeHandle;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initAnkeLegacyBridge();
    });
  } else {
    initAnkeLegacyBridge();
  }
}
