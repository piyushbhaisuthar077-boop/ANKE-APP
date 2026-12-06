/**
 * ANKE CLOUD OS — SALES & PURCHASE VOUCHER SCREEN DELEGATION ADAPTER
 * Cleanly delegates all F8: Sales (and F9: Purchase) workspace mounting, keyboard shortcuts,
 * alteration flows, and window bridge calls to the unified isolated invoicing engine in
 * `src/modules/sales-purchase-invoicing.ts` (Rules 1, 2, 3, 6, 65, 66, 99, 100).
 */

import { SalesInvoiceMode } from '../utils/sales-voucher';
import {
  AnkeInvoiceEntryMode,
  AnkeInvoiceVoucherType,
  AnkeSalesOrPurchaseInvoiceScreenHandle,
  openSalesOrPurchaseInvoiceScreen,
} from './sales-purchase-invoicing';
import { getActiveCompanyContext } from './company-manager';

export interface OpenSalesVoucherOptions {
  voucherId?: string | null;
  voucherType?: AnkeInvoiceVoucherType;
  mode?: SalesInvoiceMode;
  date?: string;
  companyId?: string;
  companyName?: string;
  container?: HTMLElement | null;
  onClose?: () => void;
}

interface AnkeHostWindow extends Window {
  AnkeEntryGateway?: {
    hasActiveCompany?: () => boolean;
    getActiveCompanyId?: () => string | null;
    refreshCompanyViews?: () => void;
  };
  AnkeSalesVoucher?: {
    open: (opts?: OpenSalesVoucherOptions) => void;
    openPurchase: (opts?: Omit<OpenSalesVoucherOptions, 'voucherType'>) => void;
    openForEdit: (voucherId: string, voucherType?: AnkeInvoiceVoucherType) => boolean;
    openSalesVoucherForEdit: (voucherId: string) => boolean;
    close: () => void;
    isOpen: () => boolean;
    toggleInvoiceMode: () => void;
    saveVoucher: () => Promise<boolean>;
  };
}

const DELEGATE_ROOT_ID = 'anke-sales-purchase-delegate-root';

let initialized = false;
let activeHandle: AnkeSalesOrPurchaseInvoiceScreenHandle | null = null;
let mountEl: HTMLElement | null = null;

function hostWin(): AnkeHostWindow | null {
  return typeof window !== 'undefined' ? (window as unknown as AnkeHostWindow) : null;
}

function isWorkspaceActive(): boolean {
  if (typeof document === 'undefined') return false;
  const websiteEl =
    document.getElementById('anke-website-root') ||
    document.getElementById('website-landing');
  if (websiteEl && !websiteEl.classList.contains('hidden')) return false;

  const w = hostWin();
  if (typeof w?.AnkeEntryGateway?.hasActiveCompany === 'function') {
    return Boolean(w.AnkeEntryGateway.hasActiveCompany());
  }
  return true;
}

function ensureDelegateContainer(explicit?: HTMLElement | null): HTMLElement | null {
  if (explicit) return explicit;
  if (typeof document === 'undefined' || !document.body) return null;

  let el = document.getElementById(DELEGATE_ROOT_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = DELEGATE_ROOT_ID;
    el.className = 'anke-shell-host';
    el.style.position = 'fixed';
    el.style.inset = '0';
    el.style.zIndex = '50';
    el.style.backgroundColor = '#FDFBF7';
    document.body.appendChild(el);
  }
  el.style.display = 'block';
  return el;
}

export function closeSalesVoucherScreen(): void {
  if (activeHandle) {
    activeHandle.destroy();
    activeHandle = null;
  }
  if (mountEl && mountEl.id === DELEGATE_ROOT_ID) {
    mountEl.style.display = 'none';
    mountEl.innerHTML = '';
  }
  mountEl = null;
}

export function openSalesVoucherScreen(opts: OpenSalesVoucherOptions = {}): void {
  closeSalesVoucherScreen();

  const targetContainer = ensureDelegateContainer(opts.container);
  if (!targetContainer) return;
  mountEl = targetContainer;

  const activeCtx = getActiveCompanyContext();
  const w = hostWin();
  const companyId =
    opts.companyId ||
    w?.AnkeEntryGateway?.getActiveCompanyId?.() ||
    activeCtx?.companyId ||
    'CMP_10001';
  const companyName = opts.companyName || activeCtx?.name || 'Anke Cloud OS Company';
  const voucherType: AnkeInvoiceVoucherType = opts.voucherType ?? 'F8_SALES';
  const initialMode: AnkeInvoiceEntryMode =
    opts.mode === 'ACCOUNTING_INVOICE' ? 'ACCOUNTING_INVOICE' : 'ITEM_INVOICE';

  void openSalesOrPurchaseInvoiceScreen(targetContainer, {
    companyId,
    companyName,
    voucherType,
    voucherId: opts.voucherId ?? undefined,
    initialMode,
    initialDraft: opts.date ? { date: opts.date } : undefined,
    onSaved: () => {
      try {
        w?.AnkeEntryGateway?.refreshCompanyViews?.();
      } catch {
        // Ignore host refresh hook errors
      }
    },
    onSwitchVoucherType: (nextType) => {
      if (nextType === 'F8_SALES' || nextType === 'F9_PURCHASE') {
        openSalesVoucherScreen({
          ...opts,
          voucherId: null,
          voucherType: nextType,
        });
      }
    },
    onClose: () => {
      closeSalesVoucherScreen();
      opts.onClose?.();
    },
  }).then((handle) => {
    activeHandle = handle;
  });
}

export function openSalesVoucherForEdit(
  voucherId: string,
  voucherType: AnkeInvoiceVoucherType = 'F8_SALES'
): boolean {
  const cleanId = String(voucherId || '').trim();
  if (!cleanId) return false;
  openSalesVoucherScreen({ voucherId: cleanId, voucherType });
  return true;
}

export function initSalesVoucherModule(): void {
  if (initialized) return;
  initialized = true;

  const w = hostWin();
  if (!w) return;

  w.AnkeSalesVoucher = {
    open: (opts) => openSalesVoucherScreen(opts),
    openPurchase: (opts) =>
      openSalesVoucherScreen({ ...(opts ?? {}), voucherType: 'F9_PURCHASE' }),
    openForEdit: (voucherId, voucherType) =>
      openSalesVoucherForEdit(voucherId, voucherType),
    openSalesVoucherForEdit: (voucherId) => openSalesVoucherForEdit(voucherId, 'F8_SALES'),
    close: () => closeSalesVoucherScreen(),
    isOpen: () => activeHandle !== null,
    toggleInvoiceMode: () => {
      activeHandle?.toggleInvoiceMode();
    },
    saveVoucher: async () => {
      if (!activeHandle) return false;
      const res = await activeHandle.save();
      return res.success;
    },
  };

  w.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (activeHandle || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!isWorkspaceActive()) return;
      if (e.key === 'F8') {
        e.preventDefault();
        e.stopImmediatePropagation();
        openSalesVoucherScreen({ voucherType: 'F8_SALES' });
      } else if (e.key === 'F9') {
        e.preventDefault();
        e.stopImmediatePropagation();
        openSalesVoucherScreen({ voucherType: 'F9_PURCHASE' });
      }
    },
    true
  );
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initSalesVoucherModule());
  } else {
    initSalesVoucherModule();
  }
}
