import {
  ALLOWED_SALES_GST_RATES,
  ALLOWED_STOCK_UNITS,
  BottomTaxLedgerLine,
  SalesDocumentTitle,
  SalesInvoiceMode,
  SalesLineInput,
  StockItemMaster,
  buildSalesPostingsWithLedgers,
  calculateSalesVoucherTotals,
  determineSupplyType,
  getNextSalesInvoiceNumber,
  normalizeGstRate,
  normalizeStateCode,
  normalizeStockItemMaster,
  normalizeStockUnit,
  round2,
} from '../utils/sales-voucher';

// ---------------------------------------------------------------------------
// Types & Constants
// ---------------------------------------------------------------------------

interface LedgerRecord {
  id: string;
  name: string;
  group: string;
  subGroup?: string;
  gstin?: string;
  state?: string;
  stateCode?: string;
  openingBalance?: number;
  openingType?: 'Dr' | 'Cr';
  balance?: number;
  taxType?: 'CGST' | 'SGST' | 'IGST' | '';
  taxRate?: number;
}

interface CompanyRecord {
  id?: string;
  name?: string;
  gstin?: string;
  state?: string;
  stateCode?: string;
  address?: string;
  fy?: string;
  fyStart?: string;
  fyEnd?: string;
}

interface ErpState {
  company?: CompanyRecord;
  ledgers: LedgerRecord[];
  inventory: StockItemMaster[];
  stockItems?: StockItemMaster[];
  vouchers: Record<string, unknown>[];
  currentDate?: string;
}

interface DraftLineRow {
  id: string;
  itemId: string;
  ledgerId: string;
  ledgerName: string;
  description: string;
  hsn: string;
  enableQuantity: boolean;
  enableGst: boolean;
  qty: number;
  unit: string;
  rate: number;
  discountPct: number;
  gstRate: number;
}

type LookupKind = 'PARTY' | 'SALES_LEDGER' | 'STOCK_ITEM' | 'INCOME_LEDGER' | 'TAX_LEDGER';

interface ActiveLookup {
  kind: LookupKind;
  rowIndex: number;
  query: string;
  highlightIndex: number;
}

interface SelectionOption {
  id: string;
  label: string;
  subtitle: string;
  rightText: string;
  badge?: string;
  entityType: 'LEDGER' | 'STOCK_ITEM';
}

export interface OpenSalesVoucherOptions {
  voucherId?: string | null;
  mode?: SalesInvoiceMode;
  date?: string;
}

const INDIAN_STATES: ReadonlyArray<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
];

const LEDGER_GROUPS: ReadonlyArray<string> = [
  'Sundry Debtors',
  'Sales Accounts',
  'Direct Incomes',
  'Indirect Incomes',
  'Duties & Taxes',
  'Direct Expenses',
  'Indirect Expenses',
  'Cash-in-Hand',
  'Bank Accounts',
  'Sundry Creditors',
];

const ROOT_ID = 'anke-sales-standalone-root';
const STYLE_ID = 'anke-sales-standalone-styles';

// ---------------------------------------------------------------------------
// Global Host Window Bridge Helpers
// ---------------------------------------------------------------------------

interface AnkeHostWindow extends Window {
  ERP_STATE?: ErpState;
  persistState?: () => void;
  renderDashboard?: () => void;
  refreshAllViews?: () => void;
  showAnkeToast?: (message: string) => void;
  AnkeDriveSync?: {
    scheduleAutoSync?: () => void;
    syncNow?: () => Promise<unknown>;
  };
  AnkeEntryGateway?: {
    hasActiveCompany?: () => boolean;
    getActiveCompanyId?: () => string | null;
    refreshCompanyViews?: () => void;
  };
  AnkeAccountingVouchers?: {
    open?: (type: string) => void;
    isOpen?: () => boolean;
    close?: () => void;
  };
  AnkeVoucherController?: {
    openVoucherScreen?: (type: string, mode?: string) => void;
    isOpen?: () => boolean;
    close?: () => void;
  };
  AnkeSalesVoucher?: {
    open: (opts?: OpenSalesVoucherOptions) => void;
    close: () => void;
    isOpen: () => boolean;
    syncDateDisplay: (isoDate?: string) => void;
    toggleInvoiceMode: () => void;
    openPrintPreview: () => void;
    handleEscape: () => boolean;
    handleContextAltC: () => void;
    saveVoucher: () => boolean;
  };
}

function hostWin(): AnkeHostWindow {
  return window as unknown as AnkeHostWindow;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatINR(value: number): string {
  const num = Number(value) || 0;
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDisplayDate(iso: string): string {
  const parts = String(iso || '').split('-');
  if (parts.length !== 3) return iso || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${parts[2]}-${months[mIdx]}-${parts[0]}`;
}

function getWeekday(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'long' });
}

function stateLabelFromCode(code?: string | null): string {
  const norm = normalizeStateCode(code) || '24';
  const match = INDIAN_STATES.find((s) => s.code === norm);
  return match ? `${match.code} - ${match.name}` : `${norm} - Gujarat`;
}

function stateCodeFromString(input?: string | null): string {
  const raw = String(input || '').trim();
  const direct = normalizeStateCode(raw);
  if (direct) return direct;
  const lower = raw.toLowerCase();
  const byName = INDIAN_STATES.find((s) => lower.includes(s.name.toLowerCase()));
  return byName ? byName.code : '24';
}

function amountToIndianWords(amount: number): string {
  const rounded = Math.round(Math.abs(Number(amount) || 0));
  if (rounded === 0) return 'Zero Rupees Only';

  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (n: number): string => {
    if (n < 20) return ones[n];
    const t = Math.floor(n / 10);
    const o = n % 10;
    return `${tens[t]}${o ? ' ' + ones[o] : ''}`;
  };

  const threeDigits = (n: number): string => {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? twoDigits(rem) : ''}`;
  };

  let n = rounded;
  const parts: string[] = [];
  const crores = Math.floor(n / 10000000);
  if (crores) {
    parts.push(`${threeDigits(crores)} Crore`);
    n %= 10000000;
  }
  const lakhs = Math.floor(n / 100000);
  if (lakhs) {
    parts.push(`${twoDigits(lakhs)} Lakh`);
    n %= 100000;
  }
  const thousands = Math.floor(n / 1000);
  if (thousands) {
    parts.push(`${twoDigits(thousands)} Thousand`);
    n %= 1000;
  }
  if (n) {
    parts.push(threeDigits(n));
  }
  return `INR ${parts.join(' ').trim()} Only`;
}

function showToast(msg: string): void {
  const w = hostWin();
  if (typeof w.showAnkeToast === 'function') {
    w.showAnkeToast(msg);
    return;
  }
  const toastEl = document.getElementById('sv-mod-toast');
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  window.setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2800);
}

// ---------------------------------------------------------------------------
// Shared ERP State & Google Drive Sync Bridge
// ---------------------------------------------------------------------------

function getActiveCompanyId(): string {
  const w = hostWin();
  const fromGw = w.AnkeEntryGateway?.getActiveCompanyId?.();
  if (fromGw) return String(fromGw);
  const fromLs = localStorage.getItem('ANKE_ACTIVE_COMPANY_ID');
  if (fromLs) return fromLs;
  const st = w.ERP_STATE;
  if (st?.company?.id) return String(st.company.id);
  return '';
}

function readErpState(): ErpState {
  const w = hostWin();
  let state: ErpState | undefined = w.ERP_STATE;

  if (!state || typeof state !== 'object') {
    try {
      const raw = localStorage.getItem('ANKE_ERP_STATE_V1');
      if (raw) {
        state = JSON.parse(raw) as ErpState;
        w.ERP_STATE = state;
      }
    } catch {
      // Ignore corrupt storage
    }
  }

  if (!state || typeof state !== 'object') {
    state = { company: {}, ledgers: [], inventory: [], vouchers: [] };
    w.ERP_STATE = state;
  }

  if (!Array.isArray(state.ledgers)) state.ledgers = [];
  if (!Array.isArray(state.vouchers)) state.vouchers = [];
  if (!Array.isArray(state.inventory)) {
    state.inventory = Array.isArray(state.stockItems) ? state.stockItems : [];
  }

  // Normalize stock items into Smart StockItemMaster shape
  state.inventory = state.inventory.map((rawItem) =>
    normalizeStockItemMaster(rawItem as Partial<StockItemMaster> & { name: string })
  );

  // Hydrate company metadata from ANKE_COMPANIES_V1 if missing
  const activeId = getActiveCompanyId();
  if (activeId && (!state.company || !state.company.name)) {
    try {
      const listRaw = localStorage.getItem('ANKE_COMPANIES_V1');
      if (listRaw) {
        const list = JSON.parse(listRaw) as CompanyRecord[];
        const found = list.find((c) => String(c.id || '') === activeId);
        if (found) {
          state.company = { ...(state.company || {}), ...found };
        }
      }
    } catch {
      // ignore
    }
  }

  return state;
}

function persistAndSyncDrive(state: ErpState): void {
  const w = hostWin();
  w.ERP_STATE = state;
  if (Array.isArray(state.stockItems)) {
    state.stockItems = state.inventory;
  }

  try {
    localStorage.setItem('ANKE_ERP_STATE_V1', JSON.stringify(state));
    const cid = getActiveCompanyId() || String(state.company?.id || '');
    if (cid) {
      localStorage.setItem(`ANKE_COMPANY_VAULT_${cid}`, JSON.stringify(state));
    }
  } catch {
    // Storage quota guard
  }

  try {
    if (typeof w.persistState === 'function') w.persistState();
  } catch {
    // ignore host errors
  }

  try {
    if (typeof w.renderDashboard === 'function') w.renderDashboard();
    if (typeof w.refreshAllViews === 'function') w.refreshAllViews();
    if (typeof w.AnkeEntryGateway?.refreshCompanyViews === 'function') {
      w.AnkeEntryGateway.refreshCompanyViews();
    }
  } catch {
    // ignore host refresh errors
  }

  try {
    if (typeof w.AnkeDriveSync?.scheduleAutoSync === 'function') {
      w.AnkeDriveSync.scheduleAutoSync();
    } else if (typeof w.AnkeDriveSync?.syncNow === 'function') {
      void w.AnkeDriveSync.syncNow();
    }
  } catch {
    // ignore Drive sync errors when disconnected
  }
}

function computeLedgerClosingBalance(
  state: ErpState,
  ledger: LedgerRecord
): { amount: number; side: 'Dr' | 'Cr' } {
  const openAmt = Math.abs(Number(ledger.openingBalance) || 0);
  const openIsCr =
    ledger.openingType === 'Cr' ||
    /sales|income|duties|creditor|liability|capital/i.test(String(ledger.group || ''));
  let netDr = openIsCr ? -openAmt : openAmt;

  for (const v of state.vouchers || []) {
    const entries = (v as { entries?: Array<{ ledgerId?: string; ledgerName?: string; type?: string; amount?: number; dr?: number; cr?: number }> }).entries;
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      if (e.ledgerId === ledger.id || (!e.ledgerId && e.ledgerName === ledger.name)) {
        const dr = Number(e.dr) || (e.type === 'Dr' ? Number(e.amount) || 0 : 0);
        const cr = Number(e.cr) || (e.type === 'Cr' ? Number(e.amount) || 0 : 0);
        netDr += dr - cr;
      }
    }
  }

  return {
    amount: round2(Math.abs(netDr)),
    side: netDr >= 0 ? 'Dr' : 'Cr',
  };
}

function ensureSystemDutyLedger(
  state: ErpState,
  name: string,
  group: string,
  taxType: 'CGST' | 'SGST' | 'IGST' | '' = ''
): LedgerRecord {
  const existing = state.ledgers.find(
    (l) => String(l.name || '').trim().toLowerCase() === name.toLowerCase()
  );
  if (existing) return existing;

  const created: LedgerRecord = {
    id: `led-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`,
    name,
    group,
    openingBalance: 0,
    openingType: group === 'Duties & Taxes' ? 'Cr' : 'Dr',
    taxType,
  };
  state.ledgers.push(created);
  return created;
}

// ---------------------------------------------------------------------------
// Standalone Sales Voucher Controller Class
// ---------------------------------------------------------------------------

class StandaloneSalesVoucherScreen {
  private rootEl: HTMLElement | null = null;
  private isOpenFlag = false;
  private editingVoucherId: string | null = null;

  // Header & Draft State
  private invoiceMode: SalesInvoiceMode = 'ITEM_INVOICE';
  private invoiceNo = '';
  private voucherDate = todayIso();
  private partyLedgerId = '';
  private partyQuery = '';
  private placeOfSupplyCode = '24';
  private salesLedgerId = '';
  private salesLedgerQuery = '';
  private narration = '';
  private lines: DraftLineRow[] = [];
  private bottomLedgers: BottomTaxLedgerLine[] = [];
  private bottomLedgersUserModified = false;

  // Lookup / Selection Panel State
  private activeLookup: ActiveLookup = {
    kind: 'PARTY',
    rowIndex: -1,
    query: '',
    highlightIndex: 0,
  };

  // In-place Modal State
  private ledgerModalMode: { editingId: string | null; defaultGroup: string; callbackTarget: LookupKind; rowIndex: number } | null = null;
  private stockModalMode: { editingId: string | null; rowIndex: number } | null = null;
  private acceptPromptOpen = false;
  private printModalOpen = false;

  private uid(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  private createBlankLine(): DraftLineRow {
    return {
      id: this.uid('svl'),
      itemId: '',
      ledgerId: '',
      ledgerName: '',
      description: '',
      hsn: '',
      enableQuantity: true,
      enableGst: true,
      qty: 1,
      unit: 'NOS',
      rate: 0,
      discountPct: 0,
      gstRate: 0,
    };
  }

  public init(): void {
    this.injectStyles();
    this.ensureMount();
    this.attachGlobalInterceptors();
    this.exposeGlobalApi();
  }

  private injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${ROOT_ID} {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      #${ROOT_ID} .sv-num {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
      }
      #${ROOT_ID} input:focus,
      #${ROOT_ID} select:focus,
      #${ROOT_ID} textarea:focus {
        outline: none;
        box-shadow: 0 0 0 2px rgba(128, 0, 0, 0.22);
        border-color: #800000 !important;
        background-color: #FFFDF8;
      }
      #${ROOT_ID} .sv-list-row-active {
        background-color: #800000 !important;
        color: #FDFBF7 !important;
      }
      #${ROOT_ID} .sv-list-row-active .sv-muted {
        color: #F3E4C2 !important;
      }
      #${ROOT_ID} .sv-list-row-active .sv-edit-chip {
        background-color: rgba(253, 251, 247, 0.16) !important;
        border-color: rgba(212, 175, 55, 0.65) !important;
        color: #FDFBF7 !important;
      }
      @media print {
        body > *:not(#${ROOT_ID}) {
          display: none !important;
        }
        #${ROOT_ID} .sv-no-print {
          display: none !important;
        }
        #${ROOT_ID},
        #${ROOT_ID} #svm-print-modal,
        #${ROOT_ID} #svm-print-sheet {
          position: static !important;
          inset: auto !important;
          width: 100% !important;
          max-width: none !important;
          max-height: none !important;
          overflow: visible !important;
          background: #FFFFFF !important;
          box-shadow: none !important;
          border: none !important;
          margin: 0 !important;
          padding: 0 !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  private ensureMount(): void {
    let el = document.getElementById(ROOT_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = ROOT_ID;
      el.className = 'hidden fixed inset-0 z-[1200] bg-[#FDFBF7] text-[#333333] flex flex-col overflow-hidden';
      document.body.appendChild(el);
    }
    this.rootEl = el;
  }

  private isWorkspaceActive(): boolean {
    const w = hostWin();
    // Do not hijack F8 when on public website landing screen or no company is selected
    const websiteEl = document.getElementById('anke-website-root') || document.getElementById('website-landing');
    if (websiteEl && !websiteEl.classList.contains('hidden')) return false;

    const appShell =
      document.getElementById('workspace-shell') ||
      document.getElementById('anke-app-shell') ||
      document.getElementById('erp-workspace');
    if (appShell && appShell.classList.contains('hidden')) return false;

    if (typeof w.AnkeEntryGateway?.hasActiveCompany === 'function') {
      return Boolean(w.AnkeEntryGateway.hasActiveCompany());
    }
    return true;
  }

  private attachGlobalInterceptors(): void {
    // Capture-phase keyboard interceptor for F8 + internal Sales shortcuts
    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (this.isOpenFlag) {
          this.handleOpenKeydown(e);
          return;
        }

        if (e.key === 'F8' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          if (!this.isWorkspaceActive()) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          this.open();
        }
      },
      true
    );

    // Capture-phase click interceptor for F8: Sales shortcut buttons anywhere in the app
    document.addEventListener(
      'click',
      (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;

        // Ignore clicks inside our own standalone root (handled internally)
        if (this.rootEl && this.rootEl.contains(target)) return;

        const btn = target.closest(
          '[data-key="F8"], [data-action="f8-sales"], [data-voucher="SALES"], #sv-rail-f8, button, [role="button"]'
        ) as HTMLElement | null;
        if (!btn) return;

        const keyAttr = (btn.getAttribute('data-key') || '').toUpperCase();
        const actionAttr = (btn.getAttribute('data-action') || '').toLowerCase();
        const voucherAttr = (btn.getAttribute('data-voucher') || '').toUpperCase();
        const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();

        const isF8Button =
          keyAttr === 'F8' ||
          actionAttr === 'f8-sales' ||
          voucherAttr === 'SALES' ||
          /^F8\s*:?\s*Sales$/i.test(text) ||
          (/\bF8\b/.test(text) && /\bSales\b/i.test(text) && text.length <= 24);

        if (!isF8Button) return;
        if (!this.isWorkspaceActive()) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        this.open();
      },
      true
    );
  }

  private exposeGlobalApi(): void {
    const api = {
      open: (opts?: OpenSalesVoucherOptions) => this.open(opts),
      close: () => this.close(),
      isOpen: () => this.isOpenFlag,
      syncDateDisplay: (isoDate?: string) => {
        if (isoDate) {
          this.voucherDate = isoDate;
          if (this.isOpenFlag) this.render();
        }
      },
      toggleInvoiceMode: () => this.toggleInvoiceMode(),
      openPrintPreview: () => this.openPrintPreview(),
      handleEscape: () => this.handleEscape(),
      handleContextAltC: () => this.handleContextAltC(),
      saveVoucher: () => this.saveVoucher(),
    };

    hostWin().AnkeSalesVoucher = api;
    // Re-bind once DOMContentLoaded completes in case legacy inline script ran after initial parse
    window.addEventListener('DOMContentLoaded', () => {
      hostWin().AnkeSalesVoucher = api;
    });
  }

  // -------------------------------------------------------------------------
  // Open / Close Lifecycle
  // -------------------------------------------------------------------------

  public open(opts?: OpenSalesVoucherOptions): void {
    this.ensureMount();
    const state = readErpState();

    // Hide legacy sales screen if it happened to be open
    const legacyEl = document.getElementById('anke-sales-voucher-screen');
    if (legacyEl) legacyEl.classList.add('hidden');
    try {
      if (hostWin().AnkeAccountingVouchers?.isOpen?.()) {
        hostWin().AnkeAccountingVouchers?.close?.();
      }
    } catch {
      // ignore
    }

    const companyStateCode = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const fy = state.company?.fy || '26-27';

    this.editingVoucherId = null;
    this.acceptPromptOpen = false;
    this.printModalOpen = false;
    this.ledgerModalMode = null;
    this.stockModalMode = null;
    this.bottomLedgersUserModified = false;

    if (opts?.voucherId) {
      const existing = state.vouchers.find((v) => String(v.id || '') === String(opts.voucherId));
      if (existing) {
        this.loadVoucherIntoDraft(existing, companyStateCode);
      } else {
        this.resetBlankDraft(state, companyStateCode, fy, opts);
      }
    } else {
      this.resetBlankDraft(state, companyStateCode, fy, opts);
    }

    this.isOpenFlag = true;
    this.activeLookup = { kind: 'PARTY', rowIndex: -1, query: this.partyQuery, highlightIndex: 0 };

    if (this.rootEl) {
      this.rootEl.classList.remove('hidden');
    }

    this.recalculateBottomLedgers(state);
    this.render();
    this.focusField('#svm-party-input');
  }

  private resetBlankDraft(
    state: ErpState,
    companyStateCode: string,
    fy: string,
    opts?: OpenSalesVoucherOptions
  ): void {
    this.invoiceMode = opts?.mode || 'ITEM_INVOICE';
    this.invoiceNo = getNextSalesInvoiceNumber(
      state.vouchers as Array<{ type?: string; number?: string }>,
      fy
    );
    this.voucherDate = opts?.date || state.currentDate || todayIso();
    this.partyLedgerId = '';
    this.partyQuery = '';
    this.placeOfSupplyCode = companyStateCode;

    // Pre-select first Sales Account if one exists (never locked — full list available)
    const salesLedgers = this.getSalesAccountLedgers(state);
    if (salesLedgers.length > 0) {
      this.salesLedgerId = salesLedgers[0].id;
      this.salesLedgerQuery = salesLedgers[0].name;
    } else {
      this.salesLedgerId = '';
      this.salesLedgerQuery = '';
    }

    this.narration = '';
    this.lines = [this.createBlankLine()];
    this.bottomLedgers = [];
  }

  private loadVoucherIntoDraft(v: Record<string, unknown>, fallbackStateCode: string): void {
    this.editingVoucherId = String(v.id || '');
    this.invoiceMode =
      v.invoiceMode === 'ACCOUNTING_INVOICE' ? 'ACCOUNTING_INVOICE' : 'ITEM_INVOICE';
    this.invoiceNo = String(v.number || v.voucherNo || '');
    this.voucherDate = String(v.date || todayIso());
    this.partyLedgerId = String(v.partyLedgerId || '');
    this.partyQuery = String(v.partyName || '');
    this.placeOfSupplyCode = stateCodeFromString(String(v.placeOfSupply || fallbackStateCode));
    this.salesLedgerId = String(v.salesLedgerId || '');
    this.salesLedgerQuery = String(v.salesLedgerName || '');
    this.narration = String(v.narration || '');

    const rawItems = Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : [];
    this.lines =
      rawItems.length > 0
        ? rawItems.map((it) => ({
            id: this.uid('svl'),
            itemId: String(it.itemId || ''),
            ledgerId: String(it.ledgerId || ''),
            ledgerName: String(it.ledgerName || ''),
            description: String(it.description || ''),
            hsn: String(it.hsn || ''),
            enableQuantity: it.enableQuantity !== false,
            enableGst: it.enableGst !== false,
            qty: Number(it.qty) || 1,
            unit: String(it.unit || 'NOS'),
            rate: Number(it.rate) || 0,
            discountPct: Number(it.discountPct) || 0,
            gstRate: normalizeGstRate(Number(it.gstRate) || 0),
          }))
        : [this.createBlankLine()];

    const rawTax = Array.isArray(v.taxLedgers) ? (v.taxLedgers as BottomTaxLedgerLine[]) : [];
    if (rawTax.length > 0) {
      this.bottomLedgers = rawTax.map((t) => ({ ...t }));
      this.bottomLedgersUserModified = true;
    } else {
      this.bottomLedgers = [];
      this.bottomLedgersUserModified = false;
    }
  }

  public close(): void {
    this.isOpenFlag = false;
    this.acceptPromptOpen = false;
    this.printModalOpen = false;
    this.ledgerModalMode = null;
    this.stockModalMode = null;
    if (this.rootEl) {
      this.rootEl.classList.add('hidden');
    }
  }

  private switchToOtherVoucher(key: 'F4' | 'F5' | 'F6' | 'F7' | 'F9'): void {
    this.close();
    const w = hostWin();
    const map: Record<string, string> = {
      F4: 'CONTRA',
      F5: 'PAYMENT',
      F6: 'RECEIPT',
      F7: 'JOURNAL',
      F9: 'PURCHASE',
    };
    if (key !== 'F9' && typeof w.AnkeAccountingVouchers?.open === 'function') {
      w.AnkeAccountingVouchers.open(map[key]);
      return;
    }
    if (key === 'F9' && typeof w.AnkeVoucherController?.openVoucherScreen === 'function') {
      w.AnkeVoucherController.openVoucherScreen('PURCHASE', 'item-invoice');
      return;
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  // -------------------------------------------------------------------------
  // Master Lists & Filtering
  // -------------------------------------------------------------------------

  private getPartyLedgers(state: ErpState): LedgerRecord[] {
    return state.ledgers.filter((l) => {
      const g = String(l.group || '').toLowerCase();
      return (
        g.includes('debtor') ||
        g.includes('creditor') ||
        g.includes('cash') ||
        g.includes('bank') ||
        g.includes('branch')
      );
    });
  }

  private getSalesAccountLedgers(state: ErpState): LedgerRecord[] {
    return state.ledgers.filter((l) =>
      String(l.group || '').toLowerCase().includes('sales')
    );
  }

  private getIncomeLedgers(state: ErpState): LedgerRecord[] {
    return state.ledgers.filter((l) => {
      const g = String(l.group || '').toLowerCase();
      return g.includes('sales') || g.includes('income');
    });
  }

  private getTaxAndAdditionalLedgers(state: ErpState): LedgerRecord[] {
    return state.ledgers.filter((l) => {
      const g = String(l.group || '').toLowerCase();
      return (
        g.includes('duties') ||
        g.includes('tax') ||
        g.includes('income') ||
        g.includes('expense')
      );
    });
  }

  private getSelectionOptions(state: ErpState): { title: string; subtitle: string; options: SelectionOption[] } {
    const q = String(this.activeLookup.query || '').trim().toLowerCase();
    const kind = this.activeLookup.kind;

    if (kind === 'STOCK_ITEM') {
      const filtered = state.inventory.filter((it) => {
        if (!q) return true;
        return (
          it.name.toLowerCase().includes(q) ||
          it.hsn.toLowerCase().includes(q)
        );
      });
      return {
        title: 'List of Stock Items',
        subtitle: 'Select item or press Alt+C to create',
        options: filtered.map((it) => ({
          id: it.id,
          label: it.name,
          subtitle: it.enableGst
            ? `HSN: ${it.hsn || '—'} · GST ${it.gstRate}%`
            : 'Non-GST / Exempt',
          rightText: it.enableQuantity ? `${it.qty} ${it.unit}` : 'Service / No Qty',
          badge: it.enableGst ? `${it.gstRate}%` : 'Exempt',
          entityType: 'STOCK_ITEM',
        })),
      };
    }

    let pool: LedgerRecord[] = [];
    let title = 'List of Ledger Accounts';
    let subtitle = 'Filter by name or press Alt+C to create';

    if (kind === 'PARTY') {
      pool = this.getPartyLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      title = 'List of Ledger Accounts';
      subtitle = 'Sundry Debtors, Cash & Bank Parties';
    } else if (kind === 'SALES_LEDGER') {
      pool = this.getSalesAccountLedgers(state);
      title = 'List of Sales Ledgers';
      subtitle = 'All Ledgers under Sales Accounts';
    } else if (kind === 'INCOME_LEDGER') {
      pool = this.getIncomeLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      title = 'List of Income Ledgers';
      subtitle = 'Sales, Direct & Indirect Incomes';
    } else {
      pool = this.getTaxAndAdditionalLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      title = 'List of Tax & Additional Ledgers';
      subtitle = 'Duties & Taxes, Round Off, Freight, Discount';
    }

    const filtered = pool.filter((l) => {
      if (!q) return true;
      return (
        String(l.name || '').toLowerCase().includes(q) ||
        String(l.group || '').toLowerCase().includes(q) ||
        String(l.gstin || '').toLowerCase().includes(q)
      );
    });

    return {
      title,
      subtitle,
      options: filtered.map((l) => {
        const bal = computeLedgerClosingBalance(state, l);
        return {
          id: l.id,
          label: l.name,
          subtitle: l.gstin ? `${l.group} · ${l.gstin}` : l.group,
          rightText: `₹${formatINR(bal.amount)} ${bal.side}`,
          entityType: 'LEDGER',
        };
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Calculation & Dynamic Outer Column Visibility
  // -------------------------------------------------------------------------

  private computeDynamicColumnVisibility(state: ErpState): {
    showHsnColumn: boolean;
    showQtyUnitColumns: boolean;
  } {
    const activeLines = this.lines.filter(
      (l) => l.description.trim() !== '' || l.rate > 0 || l.itemId !== '' || l.ledgerId !== ''
    );

    if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
      const anyGstOrHsn =
        activeLines.length === 0
          ? true
          : activeLines.some((l) => l.enableGst || l.hsn.trim() !== '');
      return { showHsnColumn: anyGstOrHsn, showQtyUnitColumns: false };
    }

    // Item Invoice Mode: reflect configured items dynamically
    if (activeLines.length > 0) {
      const anyGstOrHsn = activeLines.some((l) => l.enableGst && (l.gstRate > 0 || l.hsn.trim() !== ''));
      const anyQty = activeLines.some((l) => l.enableQuantity && normalizeStockUnit(l.unit) !== 'None');
      return {
        showHsnColumn: anyGstOrHsn,
        showQtyUnitColumns: anyQty,
      };
    }

    // When no item selected yet, inspect configured inventory items (default visible if none exist yet)
    if (state.inventory.length > 0) {
      const anyInvGst = state.inventory.some((i) => i.enableGst);
      const anyInvQty = state.inventory.some((i) => i.enableQuantity);
      return { showHsnColumn: anyInvGst, showQtyUnitColumns: anyInvQty };
    }

    return { showHsnColumn: true, showQtyUnitColumns: true };
  }

  private getComputedTotals(state: ErpState) {
    const compState = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const lineInputs: SalesLineInput[] = this.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId || undefined,
      ledgerId: l.ledgerId || undefined,
      ledgerName: l.ledgerName || undefined,
      description: l.description,
      hsn: l.hsn,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      discountPct: l.discountPct,
      gstRate: l.gstRate,
      enableQuantity: l.enableQuantity,
      enableGst: l.enableGst,
    }));

    const baseTotals = calculateSalesVoucherTotals(
      lineInputs,
      compState,
      this.placeOfSupplyCode,
      this.invoiceMode
    );

    const activeBottom = this.bottomLedgers.filter(
      (b) => b.ledgerName.trim() !== '' && Math.abs(Number(b.amount) || 0) >= 0.005
    );
    const bottomNet = round2(activeBottom.reduce((s, b) => s + round2(Number(b.amount) || 0), 0));
    const grandTotal = round2(Math.max(0, baseTotals.taxableSubtotal + bottomNet));

    const hasTaxLedgerAmt = activeBottom.some(
      (b) =>
        (b.role === 'OUTPUT_CGST' || b.role === 'OUTPUT_SGST' || b.role === 'OUTPUT_IGST') &&
        Math.abs(b.amount) >= 0.005
    );

    const documentTitle: SalesDocumentTitle =
      baseTotals.hasGstApplied || hasTaxLedgerAmt ? 'TAX INVOICE' : 'BILL OF SUPPLY';

    return {
      ...baseTotals,
      documentTitle,
      hasGstApplied: documentTitle === 'TAX INVOICE',
      bottomNet,
      grandTotal,
    };
  }

  private recalculateBottomLedgers(state: ErpState): void {
    const compState = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const supplyType = determineSupplyType(compState, this.placeOfSupplyCode);
    const base = calculateSalesVoucherTotals(
      this.lines.map((l) => ({
        id: l.id,
        itemId: l.itemId || undefined,
        ledgerId: l.ledgerId || undefined,
        ledgerName: l.ledgerName || undefined,
        description: l.description,
        hsn: l.hsn,
        qty: l.qty,
        unit: l.unit,
        rate: l.rate,
        discountPct: l.discountPct,
        gstRate: l.gstRate,
        enableQuantity: l.enableQuantity,
        enableGst: l.enableGst,
      })),
      compState,
      this.placeOfSupplyCode,
      this.invoiceMode
    );

    // Keep any user-added ADDITIONAL rows (Freight, Packing, Discount, etc.)
    const customRows = this.bottomLedgers.filter((r) => r.role === 'ADDITIONAL' || !r.autoCalculated);
    const nextRows: BottomTaxLedgerLine[] = [];

    if (!this.bottomLedgersUserModified) {
      if (supplyType === 'INTRA_STATE') {
        if (base.cgstTotal > 0) {
          const cgstL = state.ledgers.find((l) => /output\s*cgst|^cgst$/i.test(l.name.trim()));
          nextRows.push({
            id: 'auto-cgst',
            ledgerId: cgstL?.id || '__AUTO_OUTPUT_CGST__',
            ledgerName: cgstL?.name || 'Output CGST',
            role: 'OUTPUT_CGST',
            amount: base.cgstTotal,
            autoCalculated: true,
          });
        }
        if (base.sgstTotal > 0) {
          const sgstL = state.ledgers.find((l) => /output\s*sgst|^sgst$/i.test(l.name.trim()));
          nextRows.push({
            id: 'auto-sgst',
            ledgerId: sgstL?.id || '__AUTO_OUTPUT_SGST__',
            ledgerName: sgstL?.name || 'Output SGST',
            role: 'OUTPUT_SGST',
            amount: base.sgstTotal,
            autoCalculated: true,
          });
        }
      } else if (base.igstTotal > 0) {
        const igstL = state.ledgers.find((l) => /output\s*igst|^igst$/i.test(l.name.trim()));
        nextRows.push({
          id: 'auto-igst',
          ledgerId: igstL?.id || '__AUTO_OUTPUT_IGST__',
          ledgerName: igstL?.name || 'Output IGST',
          role: 'OUTPUT_IGST',
          amount: base.igstTotal,
          autoCalculated: true,
        });
      }

      // Append user custom rows before computing auto round-off
      for (const c of customRows) {
        nextRows.push(c);
      }

      const preRoundSum = round2(
        base.taxableSubtotal + nextRows.reduce((s, r) => s + round2(Number(r.amount) || 0), 0)
      );
      const rounded = Math.round(preRoundSum);
      const diff = round2(rounded - preRoundSum);
      if (Math.abs(diff) >= 0.005) {
        const roL = state.ledgers.find((l) => /round\s*off/i.test(l.name.trim()));
        nextRows.push({
          id: 'auto-roundoff',
          ledgerId: roL?.id || '__AUTO_ROUND_OFF__',
          ledgerName: roL?.name || 'Round Off',
          role: 'ROUND_OFF',
          amount: diff,
          autoCalculated: true,
        });
      }

      this.bottomLedgers = nextRows;
    } else {
      // Update only autoCalculated rows in place
      this.bottomLedgers = this.bottomLedgers.map((r) => {
        if (!r.autoCalculated) return r;
        if (r.role === 'OUTPUT_CGST') return { ...r, amount: supplyType === 'INTRA_STATE' ? base.cgstTotal : 0 };
        if (r.role === 'OUTPUT_SGST') return { ...r, amount: supplyType === 'INTRA_STATE' ? base.sgstTotal : 0 };
        if (r.role === 'OUTPUT_IGST') return { ...r, amount: supplyType === 'INTER_STATE' ? base.igstTotal : 0 };
        return r;
      });
    }
  }

  // -------------------------------------------------------------------------
  // Actions: Selection, Mode Toggle, Alteration, Save, Print
  // -------------------------------------------------------------------------

  public toggleInvoiceMode(): void {
    const state = readErpState();
    this.invoiceMode =
      this.invoiceMode === 'ITEM_INVOICE' ? 'ACCOUNTING_INVOICE' : 'ITEM_INVOICE';
    this.bottomLedgersUserModified = false;
    this.lines = [this.createBlankLine()];
    this.recalculateBottomLedgers(state);
    this.render();
    showToast(
      this.invoiceMode === 'ITEM_INVOICE'
        ? 'Switched to Item Invoice Mode'
        : 'Switched to Accounting Invoice Mode'
    );
    this.focusField(
      this.invoiceMode === 'ITEM_INVOICE' ? '#svm-party-input' : '#svm-party-input'
    );
  }

  private selectOption(optionId: string): void {
    const state = readErpState();
    const { kind, rowIndex } = this.activeLookup;

    if (kind === 'PARTY') {
      const ledger = state.ledgers.find((l) => l.id === optionId);
      if (!ledger) return;
      this.partyLedgerId = ledger.id;
      this.partyQuery = ledger.name;
      if (ledger.stateCode || ledger.state) {
        this.placeOfSupplyCode = stateCodeFromString(ledger.stateCode || ledger.state);
      } else if (ledger.gstin && /^\d{2}/.test(ledger.gstin)) {
        this.placeOfSupplyCode = ledger.gstin.slice(0, 2);
      }
      this.bottomLedgersUserModified = false;
      this.recalculateBottomLedgers(state);
      this.render();
      this.focusField('#svm-pos-select');
      return;
    }

    if (kind === 'SALES_LEDGER') {
      const ledger = state.ledgers.find((l) => l.id === optionId);
      if (!ledger) return;
      this.salesLedgerId = ledger.id;
      this.salesLedgerQuery = ledger.name;
      this.render();
      this.focusField('[data-sv-row="0"][data-sv-col="desc"]');
      return;
    }

    if (kind === 'STOCK_ITEM') {
      const item = state.inventory.find((i) => i.id === optionId);
      const row = this.lines[rowIndex];
      if (!item || !row) return;
      row.itemId = item.id;
      row.description = item.name;
      row.enableQuantity = item.enableQuantity;
      row.unit = item.unit;
      row.enableGst = item.enableGst;
      row.hsn = item.enableGst ? item.hsn : '';
      row.gstRate = item.enableGst ? item.gstRate : 0;
      row.rate = item.rate || row.rate;
      if (!row.enableQuantity) row.qty = 1;

      this.recalculateBottomLedgers(state);
      this.render();
      // Advance focus intelligently based on item's enabled fields
      const nextCol = row.enableQuantity ? 'qty' : 'rate';
      this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${nextCol}"]`);
      return;
    }

    if (kind === 'INCOME_LEDGER') {
      const ledger = state.ledgers.find((l) => l.id === optionId);
      const row = this.lines[rowIndex];
      if (!ledger || !row) return;
      row.ledgerId = ledger.id;
      row.ledgerName = ledger.name;
      row.description = ledger.name;
      row.enableQuantity = false;
      row.unit = 'None';
      if (typeof ledger.taxRate === 'number' && ledger.taxRate > 0) {
        row.enableGst = true;
        row.gstRate = normalizeGstRate(ledger.taxRate);
      }
      this.recalculateBottomLedgers(state);
      this.render();
      this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="rate"]`);
      return;
    }

    if (kind === 'TAX_LEDGER') {
      const ledger = state.ledgers.find((l) => l.id === optionId);
      const tRow = this.bottomLedgers[rowIndex];
      if (!ledger || !tRow) return;
      tRow.ledgerId = ledger.id;
      tRow.ledgerName = ledger.name;
      tRow.autoCalculated = false;
      const lower = ledger.name.toLowerCase();
      if (lower.includes('cgst')) tRow.role = 'OUTPUT_CGST';
      else if (lower.includes('sgst')) tRow.role = 'OUTPUT_SGST';
      else if (lower.includes('igst')) tRow.role = 'OUTPUT_IGST';
      else if (lower.includes('round')) tRow.role = 'ROUND_OFF';
      else tRow.role = 'ADDITIONAL';
      this.bottomLedgersUserModified = true;
      this.render();
      this.focusField(`[data-sv-tax-row="${rowIndex}"][data-sv-tax-col="amount"]`);
    }
  }

  public handleContextAltC(): void {
    const kind = this.activeLookup.kind;
    if (kind === 'STOCK_ITEM') {
      this.openStockItemModal(null, Math.max(0, this.activeLookup.rowIndex));
      return;
    }
    const defaultGroup =
      kind === 'SALES_LEDGER'
        ? 'Sales Accounts'
        : kind === 'INCOME_LEDGER'
          ? 'Direct Incomes'
          : kind === 'TAX_LEDGER'
            ? 'Duties & Taxes'
            : 'Sundry Debtors';
    this.openLedgerModal(null, defaultGroup, kind, this.activeLookup.rowIndex);
  }

  private openAlterForCurrentContext(): void {
    const state = readErpState();
    const { kind, rowIndex, highlightIndex } = this.activeLookup;

    if (kind === 'STOCK_ITEM') {
      const row = this.lines[rowIndex];
      if (row?.itemId) {
        this.openStockItemModal(row.itemId, rowIndex);
        return;
      }
      const opts = this.getSelectionOptions(state).options;
      const picked = opts[highlightIndex];
      if (picked) this.openStockItemModal(picked.id, rowIndex);
      return;
    }

    let targetLedgerId = '';
    if (kind === 'PARTY') targetLedgerId = this.partyLedgerId;
    else if (kind === 'SALES_LEDGER') targetLedgerId = this.salesLedgerId;
    else if (kind === 'INCOME_LEDGER') targetLedgerId = this.lines[rowIndex]?.ledgerId || '';
    else if (kind === 'TAX_LEDGER') targetLedgerId = this.bottomLedgers[rowIndex]?.ledgerId || '';

    if (targetLedgerId && !targetLedgerId.startsWith('__AUTO_')) {
      const found = state.ledgers.find((l) => l.id === targetLedgerId);
      if (found) {
        this.openLedgerModal(found.id, found.group, kind, rowIndex);
        return;
      }
    }

    const opts = this.getSelectionOptions(state).options;
    const picked = opts[highlightIndex];
    if (picked) {
      const found = state.ledgers.find((l) => l.id === picked.id);
      if (found) {
        this.openLedgerModal(found.id, found.group, kind, rowIndex);
      }
    }
  }

  private openLedgerModal(
    editingId: string | null,
    defaultGroup: string,
    callbackTarget: LookupKind,
    rowIndex: number
  ): void {
    this.ledgerModalMode = { editingId, defaultGroup, callbackTarget, rowIndex };
    this.render();
    this.focusField('#svm-lm-name');
  }

  private openStockItemModal(editingId: string | null, rowIndex: number): void {
    this.stockModalMode = { editingId, rowIndex };
    this.render();
    this.focusField('#svm-sm-name');
  }

  private saveLedgerModal(): void {
    if (!this.ledgerModalMode) return;
    const state = readErpState();

    const name = (document.getElementById('svm-lm-name') as HTMLInputElement | null)?.value.trim() || '';
    const group = (document.getElementById('svm-lm-group') as HTMLSelectElement | null)?.value || this.ledgerModalMode.defaultGroup;
    const gstin = ((document.getElementById('svm-lm-gstin') as HTMLInputElement | null)?.value || '').trim().toUpperCase();
    const stateCode = (document.getElementById('svm-lm-state') as HTMLSelectElement | null)?.value || '24';
    const openBal = round2(Math.abs(Number((document.getElementById('svm-lm-open') as HTMLInputElement | null)?.value) || 0));
    const openType = ((document.getElementById('svm-lm-open-type') as HTMLSelectElement | null)?.value === 'Cr' ? 'Cr' : 'Dr') as 'Dr' | 'Cr';
    const taxRate = normalizeGstRate(Number((document.getElementById('svm-lm-taxrate') as HTMLSelectElement | null)?.value) || 0);

    if (!name) {
      showToast('Ledger Name is required');
      this.focusField('#svm-lm-name');
      return;
    }

    let savedId = this.ledgerModalMode.editingId;
    if (savedId) {
      const existing = state.ledgers.find((l) => l.id === savedId);
      if (existing) {
        existing.name = name;
        existing.group = group;
        existing.gstin = gstin;
        existing.stateCode = stateCode;
        existing.state = stateLabelFromCode(stateCode);
        existing.openingBalance = openBal;
        existing.openingType = openType;
        existing.taxRate = taxRate;
      }
    } else {
      savedId = this.uid('led');
      state.ledgers.push({
        id: savedId,
        name,
        group,
        gstin,
        stateCode,
        state: stateLabelFromCode(stateCode),
        openingBalance: openBal,
        openingType: openType,
        taxRate,
      });
    }

    // Update active voucher references if altered in place
    if (this.partyLedgerId === savedId) {
      this.partyQuery = name;
      this.placeOfSupplyCode = stateCode;
    }
    if (this.salesLedgerId === savedId) {
      this.salesLedgerQuery = name;
    }
    for (const ln of this.lines) {
      if (ln.ledgerId === savedId) {
        ln.ledgerName = name;
        ln.description = name;
      }
    }
    for (const b of this.bottomLedgers) {
      if (b.ledgerId === savedId) {
        b.ledgerName = name;
      }
    }

    const { callbackTarget, rowIndex, editingId } = this.ledgerModalMode;
    this.ledgerModalMode = null;
    persistAndSyncDrive(state);

    if (!editingId && savedId) {
      this.activeLookup = { kind: callbackTarget, rowIndex, query: name, highlightIndex: 0 };
      this.selectOption(savedId);
    } else {
      this.recalculateBottomLedgers(state);
      this.render();
    }
    showToast(editingId ? `Ledger "${name}" altered & synced` : `Ledger "${name}" created & synced`);
  }

  private saveStockItemModal(): void {
    if (!this.stockModalMode) return;
    const state = readErpState();

    const name = (document.getElementById('svm-sm-name') as HTMLInputElement | null)?.value.trim() || '';
    const enableQuantity = (document.getElementById('svm-sm-enqty') as HTMLSelectElement | null)?.value !== 'No';
    const unitRaw = (document.getElementById('svm-sm-unit') as HTMLSelectElement | null)?.value || 'NOS';
    const enableGst = (document.getElementById('svm-sm-engst') as HTMLSelectElement | null)?.value !== 'No';
    const hsn = ((document.getElementById('svm-sm-hsn') as HTMLInputElement | null)?.value || '').trim();
    const gstRate = normalizeGstRate(Number((document.getElementById('svm-sm-gstrate') as HTMLSelectElement | null)?.value) || 0);
    const rate = round2(Math.max(0, Number((document.getElementById('svm-sm-rate') as HTMLInputElement | null)?.value) || 0));
    const qty = round2(Math.max(0, Number((document.getElementById('svm-sm-qty') as HTMLInputElement | null)?.value) || 0));

    if (!name) {
      showToast('Stock Item Name is required');
      this.focusField('#svm-sm-name');
      return;
    }

    const { editingId, rowIndex } = this.stockModalMode;
    const normalized = normalizeStockItemMaster({
      id: editingId || this.uid('item'),
      name,
      enableQuantity,
      unit: normalizeStockUnit(unitRaw),
      enableGst,
      hsn,
      gstRate,
      rate,
      qty,
    });

    if (editingId) {
      const idx = state.inventory.findIndex((i) => i.id === editingId);
      if (idx >= 0) state.inventory[idx] = normalized;
      else state.inventory.push(normalized);
    } else {
      state.inventory.push(normalized);
    }

    // Propagate altered master rules to any open lines using this item
    for (const ln of this.lines) {
      if (ln.itemId === normalized.id) {
        ln.description = normalized.name;
        ln.enableQuantity = normalized.enableQuantity;
        ln.unit = normalized.unit;
        ln.enableGst = normalized.enableGst;
        ln.hsn = normalized.enableGst ? normalized.hsn : '';
        ln.gstRate = normalized.enableGst ? normalized.gstRate : 0;
        if (!ln.enableQuantity) ln.qty = 1;
      }
    }

    this.stockModalMode = null;
    persistAndSyncDrive(state);

    if (!editingId) {
      this.activeLookup = { kind: 'STOCK_ITEM', rowIndex, query: normalized.name, highlightIndex: 0 };
      this.selectOption(normalized.id);
    } else {
      this.recalculateBottomLedgers(state);
      this.render();
    }
    showToast(editingId ? `Stock Item "${normalized.name}" altered & synced` : `Stock Item "${normalized.name}" created & synced`);
  }

  public openPrintPreview(): void {
    this.printModalOpen = true;
    this.render();
  }

  public saveVoucher(): boolean {
    const state = readErpState();
    const party = state.ledgers.find((l) => l.id === this.partyLedgerId);
    if (!party) {
      showToast('Select a valid Party A/c Name before saving');
      this.focusField('#svm-party-input');
      return false;
    }

    const salesLedger = state.ledgers.find((l) => l.id === this.salesLedgerId);
    if (this.invoiceMode === 'ITEM_INVOICE' && !salesLedger) {
      showToast('Select or create (Alt+C) a Sales Ledger before saving');
      this.focusField('#svm-sales-input');
      return false;
    }

    const activeLines = this.lines.filter(
      (l) => l.description.trim() !== '' && round2(l.rate) > 0
    );
    if (activeLines.length === 0) {
      showToast('Add at least one item or particulars row with a positive rate/amount');
      this.focusField('[data-sv-row="0"][data-sv-col="desc"]');
      return false;
    }

    if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
      const missingLedger = activeLines.find((l) => !l.ledgerId);
      if (missingLedger) {
        showToast('Select an Income / Sales ledger for every Accounting Invoice row');
        return false;
      }
    }

    // Materialize any __AUTO_* bottom tax / round-off ledgers into state.ledgers cleanly
    const resolvedBottom: BottomTaxLedgerLine[] = [];
    for (const row of this.bottomLedgers) {
      if (Math.abs(round2(row.amount)) < 0.005) continue;
      let ledgerId = row.ledgerId;
      let ledgerName = row.ledgerName;

      if (!ledgerId || ledgerId === '__AUTO_OUTPUT_CGST__') {
        const l = ensureSystemDutyLedger(state, 'Output CGST', 'Duties & Taxes', 'CGST');
        ledgerId = l.id;
        ledgerName = l.name;
      } else if (ledgerId === '__AUTO_OUTPUT_SGST__') {
        const l = ensureSystemDutyLedger(state, 'Output SGST', 'Duties & Taxes', 'SGST');
        ledgerId = l.id;
        ledgerName = l.name;
      } else if (ledgerId === '__AUTO_OUTPUT_IGST__') {
        const l = ensureSystemDutyLedger(state, 'Output IGST', 'Duties & Taxes', 'IGST');
        ledgerId = l.id;
        ledgerName = l.name;
      } else if (ledgerId === '__AUTO_ROUND_OFF__') {
        const l = ensureSystemDutyLedger(state, 'Round Off', 'Indirect Expenses', '');
        ledgerId = l.id;
        ledgerName = l.name;
      }

      resolvedBottom.push({
        ...row,
        ledgerId,
        ledgerName,
        amount: round2(row.amount),
      });
    }

    const totals = this.getComputedTotals(state);
    const postings = buildSalesPostingsWithLedgers({
      partyLedgerId: party.id,
      partyLedgerName: party.name,
      salesLedgerId: salesLedger?.id || activeLines[0].ledgerId || '',
      salesLedgerName: salesLedger?.name || activeLines[0].ledgerName || 'Sales Account',
      invoiceMode: this.invoiceMode,
      lines: totals.lines.filter((l) => l.taxableValue > 0),
      taxableSubtotal: totals.taxableSubtotal,
      bottomLedgers: resolvedBottom,
    });

    if (!postings.isBalanced || postings.totalDebit <= 0) {
      showToast('Double-Entry validation failed: Total Debit must equal Total Credit');
      return false;
    }

    const cgstAmt = round2(
      resolvedBottom.filter((b) => b.role === 'OUTPUT_CGST').reduce((s, b) => s + b.amount, 0)
    );
    const sgstAmt = round2(
      resolvedBottom.filter((b) => b.role === 'OUTPUT_SGST').reduce((s, b) => s + b.amount, 0)
    );
    const igstAmt = round2(
      resolvedBottom.filter((b) => b.role === 'OUTPUT_IGST').reduce((s, b) => s + b.amount, 0)
    );
    const roundOffAmt = round2(
      resolvedBottom.filter((b) => b.role === 'ROUND_OFF').reduce((s, b) => s + b.amount, 0)
    );

    // If editing an existing voucher, restore previous inventory deduction first
    if (this.editingVoucherId) {
      const prev = state.vouchers.find((v) => String(v.id || '') === this.editingVoucherId);
      const prevItems = prev && Array.isArray(prev.items) ? (prev.items as Array<{ itemId?: string; enableQuantity?: boolean; qty?: number }>) : [];
      for (const oldLine of prevItems) {
        if (oldLine.itemId && oldLine.enableQuantity !== false) {
          const stock = state.inventory.find((i) => i.id === oldLine.itemId);
          if (stock && stock.enableQuantity) {
            stock.qty = round2(stock.qty + (Number(oldLine.qty) || 0));
          }
        }
      }
    }

    // Deduct sold quantities for Item Invoice rows with Enable Quantity = Yes
    if (this.invoiceMode === 'ITEM_INVOICE') {
      for (const ln of totals.lines) {
        if (ln.itemId && ln.enableQuantity && ln.qty > 0) {
          const stock = state.inventory.find((i) => i.id === ln.itemId);
          if (stock && stock.enableQuantity) {
            stock.qty = round2(stock.qty - ln.qty);
          }
        }
      }
    }

    const nowIso = new Date().toISOString();
    const voucherId = this.editingVoucherId || this.uid('vch-sales');
    const voucherPayload: Record<string, unknown> = {
      id: voucherId,
      type: 'SALES',
      voucherType: 'Sales',
      number: this.invoiceNo.trim() || getNextSalesInvoiceNumber(state.vouchers as Array<{ type?: string; number?: string }>),
      voucherNo: this.invoiceNo.trim(),
      date: this.voucherDate,
      partyLedgerId: party.id,
      partyName: party.name,
      partyGstin: party.gstin || '',
      placeOfSupply: stateLabelFromCode(this.placeOfSupplyCode),
      placeOfSupplyCode: this.placeOfSupplyCode,
      supplyType: totals.supplyType,
      invoiceMode: this.invoiceMode,
      documentTitle: totals.documentTitle,
      salesLedgerId: salesLedger?.id || activeLines[0].ledgerId || '',
      salesLedgerName: salesLedger?.name || activeLines[0].ledgerName || '',
      narration: this.narration.trim(),
      items: totals.lines.filter((l) => l.description.trim() !== '' || l.taxableValue > 0),
      taxLedgers: resolvedBottom,
      taxableValue: totals.taxableSubtotal,
      cgst: cgstAmt,
      sgst: sgstAmt,
      igst: igstAmt,
      roundOff: roundOffAmt,
      total: totals.grandTotal,
      amount: totals.grandTotal,
      totalDebit: postings.totalDebit,
      totalCredit: postings.totalCredit,
      entries: postings.entries.map((e) => ({
        ledgerId: e.ledgerId,
        ledgerName: e.ledgerName,
        type: e.type,
        dr: e.type === 'Dr' ? e.amount : 0,
        cr: e.type === 'Cr' ? e.amount : 0,
        amount: e.amount,
        role: e.role,
      })),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (this.editingVoucherId) {
      const idx = state.vouchers.findIndex((v) => String(v.id || '') === this.editingVoucherId);
      if (idx >= 0) state.vouchers[idx] = voucherPayload;
      else state.vouchers.push(voucherPayload);
    } else {
      state.vouchers.push(voucherPayload);
    }

    persistAndSyncDrive(state);

    const savedNo = String(voucherPayload.number || '');
    showToast(
      this.editingVoucherId
        ? `Sales Voucher ${savedNo} updated (₹${formatINR(totals.grandTotal)}) & synced to Drive`
        : `Sales Voucher ${savedNo} saved (₹${formatINR(totals.grandTotal)}) & synced to Drive`
    );

    // Prepare next blank invoice (TallyPrime fast continuous entry)
    const compState = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const fy = state.company?.fy || '26-27';
    this.editingVoucherId = null;
    this.acceptPromptOpen = false;
    this.bottomLedgersUserModified = false;
    this.resetBlankDraft(state, compState, fy, { mode: this.invoiceMode, date: this.voucherDate });
    this.activeLookup = { kind: 'PARTY', rowIndex: -1, query: '', highlightIndex: 0 };
    this.render();
    this.focusField('#svm-party-input');
    return true;
  }

  public handleEscape(): boolean {
    if (!this.isOpenFlag) return false;
    if (this.printModalOpen) {
      this.printModalOpen = false;
      this.render();
      return true;
    }
    if (this.ledgerModalMode) {
      this.ledgerModalMode = null;
      this.render();
      return true;
    }
    if (this.stockModalMode) {
      this.stockModalMode = null;
      this.render();
      return true;
    }
    if (this.acceptPromptOpen) {
      this.acceptPromptOpen = false;
      this.render();
      return true;
    }
    this.close();
    return true;
  }

  // -------------------------------------------------------------------------
  // Keyboard Navigation (Natural Backspace + 4-Way Arrows + Tally Shortcuts)
  // -------------------------------------------------------------------------

  private handleOpenKeydown(e: KeyboardEvent): void {
    const key = e.key;
    const isMod = e.ctrlKey || e.metaKey;

    if (key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.handleEscape();
      return;
    }

    // Shortcuts inside sub-modals
    if (this.ledgerModalMode) {
      if (isMod && (key === 'a' || key === 'A')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.saveLedgerModal();
      }
      return;
    }
    if (this.stockModalMode) {
      if (isMod && (key === 'a' || key === 'A')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.saveStockItemModal();
      }
      return;
    }
    if (this.printModalOpen) {
      if (isMod && (key === 'p' || key === 'P')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.print();
      }
      return;
    }

    // Accept prompt Y/Enter/N
    if (this.acceptPromptOpen) {
      if (key === 'Enter' || key === 'y' || key === 'Y') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.saveVoucher();
        return;
      }
      if (key === 'n' || key === 'N') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.acceptPromptOpen = false;
        this.render();
        return;
      }
    }

    // Ctrl+A -> Save immediately
    if (isMod && (key === 'a' || key === 'A')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.saveVoucher();
      return;
    }

    // Ctrl+H -> Toggle Item Invoice vs Accounting Invoice
    if (isMod && (key === 'h' || key === 'H')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggleInvoiceMode();
      return;
    }

    // Ctrl+P or Alt+P -> Corporate Print Preview
    if ((isMod || e.altKey) && (key === 'p' || key === 'P')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.openPrintPreview();
      return;
    }

    // Alt+C -> Context-aware Create Ledger / Stock Item
    if (e.altKey && (key === 'c' || key === 'C')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.handleContextAltC();
      return;
    }

    // Ctrl+Enter -> In-place Alteration
    if (isMod && key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.openAlterForCurrentContext();
      return;
    }

    // F2 -> Focus Date
    if (key === 'F2' && !e.altKey && !isMod) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.focusField('#svm-date-input');
      return;
    }

    // F4/F5/F6/F7/F9 -> Switch voucher cleanly
    if (!e.altKey && !isMod && (key === 'F4' || key === 'F5' || key === 'F6' || key === 'F7' || key === 'F9')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.switchToOtherVoucher(key);
      return;
    }

    // Never hijack Backspace — keep natural text editing inside inputs!
    if (key === 'Backspace') return;

    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.rootEl?.contains(active)) return;

    const isLookupInput = active.hasAttribute('data-sv-lookup');

    // ArrowUp / ArrowDown inside lookup inputs navigate the Right-Hand Selection Panel
    if (isLookupInput && (key === 'ArrowDown' || key === 'ArrowUp')) {
      const state = readErpState();
      const opts = this.getSelectionOptions(state).options;
      if (opts.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (key === 'ArrowDown') {
          this.activeLookup.highlightIndex = (this.activeLookup.highlightIndex + 1) % opts.length;
        } else {
          this.activeLookup.highlightIndex = (this.activeLookup.highlightIndex - 1 + opts.length) % opts.length;
        }
        this.renderRightPanelOnly(state);
        return;
      }
    }

    // Enter inside lookup inputs selects highlighted item (or advances if blank line ends item section)
    if (isLookupInput && key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const state = readErpState();
      const opts = this.getSelectionOptions(state).options;
      const inputVal = (active as HTMLInputElement).value.trim();

      // Pressing Enter on an empty item row after at least one filled row jumps to Bottom Tax / Narration
      if (
        (this.activeLookup.kind === 'STOCK_ITEM' || this.activeLookup.kind === 'INCOME_LEDGER') &&
        inputVal === '' &&
        this.activeLookup.rowIndex > 0
      ) {
        if (this.bottomLedgers.length > 0) {
          this.focusField('[data-sv-tax-row="0"][data-sv-tax-col="ledger"]');
        } else {
          this.focusField('#svm-narration');
        }
        return;
      }

      if (this.activeLookup.kind === 'TAX_LEDGER' && inputVal === '') {
        this.focusField('#svm-narration');
        return;
      }

      const picked = opts[this.activeLookup.highlightIndex];
      if (picked) {
        this.selectOption(picked.id);
      } else {
        this.advanceFocusLinear(active, 1);
      }
      return;
    }

    // Enter on normal fields advances forward (and opens Accept prompt on Narration)
    if (key === 'Enter' && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (active.id === 'svm-narration') {
        this.acceptPromptOpen = true;
        this.render();
        return;
      }

      // If on last numeric editable cell of the last item row, append a blank line cleanly
      const rowAttr = active.getAttribute('data-sv-row');
      const colAttr = active.getAttribute('data-sv-col');
      if (rowAttr !== null && (colAttr === 'disc' || (this.invoiceMode === 'ACCOUNTING_INVOICE' && colAttr === 'rate'))) {
        const rIdx = parseInt(rowAttr, 10);
        if (rIdx === this.lines.length - 1 && this.lines[rIdx]?.description.trim() !== '') {
          this.lines.push(this.createBlankLine());
          this.render();
          this.focusField(`[data-sv-row="${rIdx + 1}"][data-sv-col="desc"]`);
          return;
        }
      }

      this.advanceFocusLinear(active, 1);
      return;
    }

    // 4-Way Arrow Navigation (Up / Down vertically across rows/sections; Left / Right across cells at text edges)
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (active.tagName === 'INPUT') {
        const inp = active as HTMLInputElement;
        const valLen = inp.value.length;
        const canSelect = inp.type === 'text' || inp.type === 'search';
        const posStart = canSelect ? (inp.selectionStart ?? 0) : 0;
        const posEnd = canSelect ? (inp.selectionEnd ?? valLen) : valLen;

        if (key === 'ArrowLeft' && (!canSelect || (posStart === 0 && posEnd === 0))) {
          e.preventDefault();
          this.advanceFocusLinear(active, -1);
        } else if (key === 'ArrowRight' && (!canSelect || (posStart === valLen && posEnd === valLen))) {
          e.preventDefault();
          this.advanceFocusLinear(active, 1);
        }
      } else if (active.tagName === 'SELECT') {
        e.preventDefault();
        this.advanceFocusLinear(active, key === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }

    if ((key === 'ArrowUp' || key === 'ArrowDown') && !isLookupInput) {
      if (active.tagName === 'SELECT') return; // let native select browse options
      e.preventDefault();
      this.moveFocusVertically(active, key === 'ArrowDown' ? 1 : -1);
    }
  }

  private getNavigableFields(): HTMLElement[] {
    if (!this.rootEl) return [];
    const nodes = Array.from(
      this.rootEl.querySelectorAll<HTMLElement>(
        '[data-sv-nav="1"]:not([disabled]):not(.hidden)'
      )
    );
    return nodes.filter((el) => el.offsetParent !== null);
  }

  private advanceFocusLinear(current: HTMLElement, dir: 1 | -1): void {
    const list = this.getNavigableFields();
    const idx = list.indexOf(current);
    if (idx < 0) return;
    const next = list[idx + dir];
    if (next) {
      next.focus();
      if (next instanceof HTMLInputElement && next.type !== 'date') {
        next.select();
      }
    }
  }

  private moveFocusVertically(current: HTMLElement, dir: 1 | -1): void {
    const rowAttr = current.getAttribute('data-sv-row');
    const colAttr = current.getAttribute('data-sv-col');
    if (rowAttr !== null && colAttr) {
      const targetRow = parseInt(rowAttr, 10) + dir;
      if (targetRow >= 0 && targetRow < this.lines.length) {
        const sameCol = this.rootEl?.querySelector<HTMLElement>(
          `[data-sv-row="${targetRow}"][data-sv-col="${colAttr}"]`
        );
        if (sameCol && sameCol.offsetParent !== null && !(sameCol as HTMLInputElement).disabled) {
          sameCol.focus();
          return;
        }
      }
      if (targetRow < 0) {
        this.focusField(this.invoiceMode === 'ITEM_INVOICE' ? '#svm-sales-input' : '#svm-pos-select');
        return;
      }
      if (targetRow >= this.lines.length) {
        if (this.bottomLedgers.length > 0) {
          this.focusField('[data-sv-tax-row="0"][data-sv-tax-col="amount"]');
        } else {
          this.focusField('#svm-narration');
        }
        return;
      }
    }

    const taxRowAttr = current.getAttribute('data-sv-tax-row');
    const taxColAttr = current.getAttribute('data-sv-tax-col');
    if (taxRowAttr !== null && taxColAttr) {
      const nextTaxRow = parseInt(taxRowAttr, 10) + dir;
      if (nextTaxRow >= 0 && nextTaxRow < this.bottomLedgers.length) {
        this.focusField(`[data-sv-tax-row="${nextTaxRow}"][data-sv-tax-col="${taxColAttr}"]`);
        return;
      }
      if (nextTaxRow < 0) {
        this.focusField(`[data-sv-row="${Math.max(0, this.lines.length - 1)}"][data-sv-col="rate"]`);
        return;
      }
      this.focusField('#svm-narration');
      return;
    }

    this.advanceFocusLinear(current, dir);
  }

  private focusField(selector: string): void {
    window.requestAnimationFrame(() => {
      const el = this.rootEl?.querySelector<HTMLElement>(selector);
      if (el) {
        el.focus();
        if (el instanceof HTMLInputElement && el.type !== 'date') {
          el.select();
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // Rendering (Clean TallyPrime 60-30-10 Matte Corporate Entry Screen)
  // -------------------------------------------------------------------------

  private renderRightPanelOnly(state: ErpState): void {
    const container = this.rootEl?.querySelector('#svm-right-list-body');
    const titleEl = this.rootEl?.querySelector('#svm-right-list-title');
    const subEl = this.rootEl?.querySelector('#svm-right-list-sub');
    if (!container || !titleEl || !subEl) return;

    const { title, subtitle, options } = this.getSelectionOptions(state);
    if (this.activeLookup.highlightIndex >= options.length) {
      this.activeLookup.highlightIndex = Math.max(0, options.length - 1);
    }

    titleEl.textContent = title;
    subEl.textContent = subtitle;
    container.innerHTML = this.renderRightOptionsHtml(options);
    this.bindRightListEvents();

    const activeRow = container.querySelector('.sv-list-row-active');
    if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
  }

  private renderRightOptionsHtml(options: SelectionOption[]): string {
    if (options.length === 0) {
      return `
        <div class="px-3.5 py-6 text-center text-xs text-[#666666]">
          <p class="font-semibold text-[#333333]">No matching records</p>
          <p class="mt-1 text-[11px]">Press <span class="font-mono font-bold text-[#800000]">Alt+C</span> or click <span class="font-semibold text-[#800000]">+ Create</span> above.</p>
        </div>
      `;
    }

    return options
      .map((opt, idx) => {
        const isActive = idx === this.activeLookup.highlightIndex;
        return `
          <div
            data-sv-opt-id="${escapeHtml(opt.id)}"
            data-sv-opt-idx="${idx}"
            class="${isActive ? 'sv-list-row-active' : 'hover:bg-[#F3ECE0] text-[#333333]'} px-3 py-2 border-b border-[#EFEAE0] cursor-pointer flex items-center justify-between gap-2 transition-colors"
          >
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold truncate">${escapeHtml(opt.label)}</div>
              <div class="sv-muted text-[10px] text-[#666666] truncate mt-0.5">${escapeHtml(opt.subtitle)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="sv-num sv-muted text-[10px] font-medium text-[#555555]">${escapeHtml(opt.rightText)}</span>
              <button
                type="button"
                data-sv-edit-entity="${opt.entityType}"
                data-sv-edit-id="${escapeHtml(opt.id)}"
                title="Alter in place (Ctrl+Enter)"
                class="sv-edit-chip px-1.5 py-0.5 rounded border border-[#DFD8C8] bg-[#FFFFFF] text-[10px] font-semibold text-[#333333] hover:border-[#800000] hover:text-[#800000] cursor-pointer"
              >Edit</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private render(): void {
    if (!this.rootEl) return;
    const state = readErpState();
    const totals = this.getComputedTotals(state);
    const colVis = this.computeDynamicColumnVisibility(state);
    const { title: listTitle, subtitle: listSub, options } = this.getSelectionOptions(state);
    const partyLedger = state.ledgers.find((l) => l.id === this.partyLedgerId);
    const partyBal = partyLedger ? computeLedgerClosingBalance(state, partyLedger) : null;
    const companyName = state.company?.name || 'Anke Cloud OS Company';
    const totalQty = round2(
      totals.lines.reduce((s, l) => s + (l.enableQuantity ? l.qty : 0), 0)
    );

    const stateOptionsHtml = INDIAN_STATES.map(
      (s) =>
        `<option value="${s.code}" ${s.code === this.placeOfSupplyCode ? 'selected' : ''}>${s.code} - ${escapeHtml(s.name)}</option>`
    ).join('');

    const itemRowsHtml = this.lines
      .map((line, idx) => {
        const calc = totals.lines[idx];
        const rowAmt = calc ? calc.taxableValue : 0;

        if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
          return `
            <tr class="border-b border-[#EFEAE0] hover:bg-[#FAF6EE]">
              <td class="px-2.5 py-1.5 text-center text-[11px] sv-num text-[#777777] w-9">${idx + 1}</td>
              <td class="px-2 py-1.5">
                <input
                  type="text"
                  data-sv-nav="1"
                  data-sv-lookup="INCOME_LEDGER"
                  data-sv-row="${idx}"
                  data-sv-col="desc"
                  value="${escapeHtml(line.description)}"
                  placeholder="Select Income / Sales Ledger (Alt+C to create)..."
                  class="w-full px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
                />
              </td>
              ${
                colVis.showHsnColumn
                  ? `<td class="px-2 py-1.5 w-28">
                      <input
                        type="text"
                        data-sv-nav="1"
                        data-sv-row="${idx}"
                        data-sv-col="hsn"
                        value="${escapeHtml(line.enableGst ? line.hsn : '')}"
                        placeholder="${line.enableGst ? 'SAC' : 'N/A'}"
                        ${line.enableGst ? '' : 'disabled'}
                        class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-[#333333] disabled:bg-[#F5F1E8] disabled:text-[#999999]"
                      />
                    </td>`
                  : ''
              }
              <td class="px-2 py-1.5 w-40">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  data-sv-nav="1"
                  data-sv-row="${idx}"
                  data-sv-col="rate"
                  value="${line.rate || ''}"
                  placeholder="0.00"
                  class="w-full px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right font-semibold text-[#333333]"
                />
              </td>
              <td class="px-2 py-1.5 text-center w-9">
                <button
                  type="button"
                  data-sv-del-row="${idx}"
                  title="Remove row"
                  class="w-6 h-6 rounded hover:bg-[#F7E8E8] text-[#888888] hover:text-[#800000] text-xs font-bold cursor-pointer"
                >×</button>
              </td>
            </tr>
          `;
        }

        // Item Invoice Mode: NO GST % column inside item rows!
        const rowQtyEnabled = line.enableQuantity && normalizeStockUnit(line.unit) !== 'None';
        const rowHsnEnabled = line.enableGst;

        return `
          <tr class="border-b border-[#EFEAE0] hover:bg-[#FAF6EE]">
            <td class="px-2.5 py-1.5 text-center text-[11px] sv-num text-[#777777] w-9">${idx + 1}</td>
            <td class="px-2 py-1.5 min-w-[210px]">
              <input
                type="text"
                data-sv-nav="1"
                data-sv-lookup="STOCK_ITEM"
                data-sv-row="${idx}"
                data-sv-col="desc"
                value="${escapeHtml(line.description)}"
                placeholder="Type Stock Item name (Alt+C to create)..."
                class="w-full px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
              />
            </td>
            ${
              colVis.showHsnColumn
                ? `<td class="px-2 py-1.5 w-24">
                    ${
                      rowHsnEnabled
                        ? `<input
                            type="text"
                            data-sv-nav="1"
                            data-sv-row="${idx}"
                            data-sv-col="hsn"
                            value="${escapeHtml(line.hsn)}"
                            placeholder="HSN/SAC"
                            class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-[#333333]"
                          />`
                        : `<div class="px-2 py-1.5 text-center text-[11px] sv-num text-[#999999]">—</div>`
                    }
                  </td>`
                : ''
            }
            ${
              colVis.showQtyUnitColumns
                ? `<td class="px-2 py-1.5 w-20">
                    ${
                      rowQtyEnabled
                        ? `<input
                            type="number"
                            step="any"
                            min="0"
                            data-sv-nav="1"
                            data-sv-row="${idx}"
                            data-sv-col="qty"
                            value="${line.qty}"
                            class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right text-[#333333]"
                          />`
                        : `<div class="px-2 py-1.5 text-center text-[11px] sv-num text-[#999999]">—</div>`
                    }
                  </td>
                  <td class="px-2 py-1.5 w-20">
                    ${
                      rowQtyEnabled
                        ? `<select
                            data-sv-nav="1"
                            data-sv-row="${idx}"
                            data-sv-col="unit"
                            class="w-full px-1.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-[11px] font-medium text-[#333333]"
                          >
                            ${ALLOWED_STOCK_UNITS.filter((u) => u !== 'None')
                              .map((u) => `<option value="${u}" ${normalizeStockUnit(line.unit) === u ? 'selected' : ''}>${u}</option>`)
                              .join('')}
                          </select>`
                        : `<div class="px-2 py-1.5 text-center text-[11px] sv-num text-[#999999]">—</div>`
                    }
                  </td>`
                : ''
            }
            <td class="px-2 py-1.5 w-28">
              <input
                type="number"
                step="0.01"
                min="0"
                data-sv-nav="1"
                data-sv-row="${idx}"
                data-sv-col="rate"
                value="${line.rate || ''}"
                placeholder="0.00"
                class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right text-[#333333]"
              />
            </td>
            <td class="px-2 py-1.5 w-20">
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                data-sv-nav="1"
                data-sv-row="${idx}"
                data-sv-col="disc"
                value="${line.discountPct || ''}"
                placeholder="0"
                class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right text-[#333333]"
              />
            </td>
            <td class="px-2.5 py-1.5 w-32 text-right sv-num text-xs font-semibold text-[#333333]">
              ${formatINR(rowAmt)}
            </td>
            <td class="px-2 py-1.5 text-center w-9">
              <button
                type="button"
                data-sv-del-row="${idx}"
                title="Remove row"
                class="w-6 h-6 rounded hover:bg-[#F7E8E8] text-[#888888] hover:text-[#800000] text-xs font-bold cursor-pointer"
              >×</button>
            </td>
          </tr>
        `;
      })
      .join('');

    const bottomTaxRowsHtml = this.bottomLedgers
      .map(
        (b, idx) => `
          <tr class="border-b border-[#EFEAE0] hover:bg-[#FAF6EE]">
            <td class="px-3 py-1.5 w-9 text-center text-[11px] font-mono text-[#800000]">${b.amount < 0 ? '−' : '+'}</td>
            <td class="px-2 py-1.5">
              <input
                type="text"
                data-sv-nav="1"
                data-sv-lookup="TAX_LEDGER"
                data-sv-tax-row="${idx}"
                data-sv-tax-col="ledger"
                value="${escapeHtml(b.ledgerName)}"
                placeholder="Select Tax / Additional Ledger (Output CGST, Freight, Discount)..."
                class="w-full px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
              />
            </td>
            <td class="px-2 py-1.5 w-28 text-right text-[10px] font-semibold uppercase tracking-wide text-[#777777]">
              ${b.autoCalculated ? 'Auto GST' : 'Manual'}
            </td>
            <td class="px-2 py-1.5 w-36">
              <input
                type="number"
                step="0.01"
                data-sv-nav="1"
                data-sv-tax-row="${idx}"
                data-sv-tax-col="amount"
                value="${b.amount}"
                class="w-full px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right font-semibold text-[#333333]"
              />
            </td>
            <td class="px-2 py-1.5 text-center w-9">
              <button
                type="button"
                data-sv-del-tax="${idx}"
                title="Remove tax/charge line"
                class="w-6 h-6 rounded hover:bg-[#F7E8E8] text-[#888888] hover:text-[#800000] text-xs font-bold cursor-pointer"
              >×</button>
            </td>
          </tr>
        `
      )
      .join('');

    this.rootEl.innerHTML = `
      <!-- Subtle fallback toast -->
      <div id="sv-mod-toast" class="hidden sv-no-print fixed bottom-5 left-1/2 -translate-x-1/2 z-[1500] px-4 py-2 rounded bg-[#333333] text-[#FDFBF7] border border-[#D4AF37] text-xs font-semibold shadow-lg"></div>

      <!-- Top TallyPrime Dark-Slate Header Bar -->
      <header class="sv-no-print h-11 shrink-0 bg-[#333333] text-[#FDFBF7] border-b border-[#4A4A4A] px-4 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="px-2.5 py-0.5 rounded bg-[#800000] text-[#FDFBF7] text-xs font-bold tracking-wide uppercase">Sales</span>
          <span class="text-xs font-semibold text-[#D4AF37] truncate">${escapeHtml(companyName)}</span>
          <span class="text-[#777777]">|</span>
          <span class="px-2 py-0.5 rounded border border-[#D4AF37]/60 text-[10px] font-bold tracking-wider uppercase text-[#FDFBF7]">
            ${escapeHtml(totals.documentTitle)}
          </span>
          <span class="px-2 py-0.5 rounded bg-[#444444] text-[10px] font-medium text-[#EFEAE0]">
            ${this.invoiceMode === 'ITEM_INVOICE' ? 'Item Invoice' : 'Accounting Invoice'}
          </span>
          <span class="hidden sm:inline-block px-2 py-0.5 rounded bg-[#444444] text-[10px] font-medium text-[#D4AF37]">
            ${totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}
          </span>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <div class="flex items-center gap-1.5 text-xs">
            <span class="text-[#CCCCCC] text-[11px]">No.</span>
            <input
              id="svm-inv-no"
              type="text"
              data-sv-nav="1"
              value="${escapeHtml(this.invoiceNo)}"
              class="w-36 px-2 py-0.5 rounded bg-[#262626] border border-[#555555] text-xs sv-num font-bold text-[#FDFBF7]"
            />
          </div>
          <div class="flex items-center gap-1.5 text-xs">
            <span class="text-[#CCCCCC] text-[11px]">Date [F2]</span>
            <input
              id="svm-date-input"
              type="date"
              data-sv-nav="1"
              value="${escapeHtml(this.voucherDate)}"
              class="px-2 py-0.5 rounded bg-[#262626] border border-[#555555] text-xs sv-num text-[#FDFBF7]"
            />
            <span class="hidden lg:inline text-[11px] text-[#D4AF37]">${escapeHtml(getWeekday(this.voucherDate))}</span>
          </div>
          <button
            type="button"
            id="svm-close-x"
            title="Close Sales Voucher (Esc)"
            class="px-2 py-1 rounded hover:bg-[#4A4A4A] text-xs font-bold text-[#FDFBF7] cursor-pointer"
          >✕</button>
        </div>
      </header>

      <!-- Main 3-Zone TallyPrime Data-Entry Body -->
      <div class="sv-no-print flex-1 min-h-0 flex overflow-hidden">
        <!-- ZONE A: Left Voucher Types Rail -->
        <aside class="hidden xl:flex w-[164px] shrink-0 bg-[#F5F1E8] border-r border-[#DFD8C8] flex-col p-2.5 gap-1">
          <div class="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#777777]">Vouchers</div>
          ${(['F4', 'F5', 'F6', 'F7', 'F8', 'F9'] as const)
            .map((k) => {
              const names: Record<string, string> = {
                F4: 'Contra',
                F5: 'Payment',
                F6: 'Receipt',
                F7: 'Journal',
                F8: 'Sales',
                F9: 'Purchase',
              };
              const isCurrent = k === 'F8';
              return `
                <button
                  type="button"
                  data-sv-rail="${k}"
                  class="${
                    isCurrent
                      ? 'bg-[#800000] text-[#FDFBF7] font-bold shadow-xs'
                      : 'bg-transparent hover:bg-[#EAE3D5] text-[#333333] font-medium'
                  } w-full px-2.5 py-2 rounded text-left text-xs flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span>${names[k]}</span>
                  <span class="font-mono text-[10px] ${isCurrent ? 'text-[#D4AF37]' : 'text-[#777777]'}">${k}</span>
                </button>
              `;
            })
            .join('')}
        </aside>

        <!-- ZONE B: Center Clean TallyPrime Data-Entry Canvas (NO Printed-Bill Cards!) -->
        <main class="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#FDFBF7]">
          <div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <!-- Compact Tally Header Fields -->
            <section class="grid grid-cols-1 md:grid-cols-12 gap-3 pb-3 border-b border-[#DFD8C8]">
              <div class="md:col-span-5">
                <label for="svm-party-input" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555] mb-1">
                  Party A/c Name
                </label>
                <input
                  id="svm-party-input"
                  type="text"
                  data-sv-nav="1"
                  data-sv-lookup="PARTY"
                  value="${escapeHtml(this.partyQuery)}"
                  placeholder="Select Sundry Debtor / Cash / Bank (Alt+C to create)..."
                  autocomplete="off"
                  class="w-full px-3 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold text-[#333333]"
                />
                <div class="mt-1 flex items-center justify-between text-[11px] text-[#666666] min-h-[16px]">
                  <span>${partyLedger?.gstin ? `GSTIN: <span class="sv-num font-semibold text-[#333333]">${escapeHtml(partyLedger.gstin)}</span>` : partyLedger ? 'Unregistered / Consumer' : 'Press Alt+C to create new party'}</span>
                  ${partyBal ? `<span class="sv-num font-semibold text-[#800000]">Cur Bal: ₹${formatINR(partyBal.amount)} ${partyBal.side}</span>` : ''}
                </div>
              </div>

              <div class="md:col-span-3">
                <label for="svm-pos-select" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555] mb-1">
                  Place of Supply
                </label>
                <select
                  id="svm-pos-select"
                  data-sv-nav="1"
                  class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
                >
                  ${stateOptionsHtml}
                </select>
                <div class="mt-1 text-[11px] text-[#666666]">
                  ${totals.isInterState ? 'Inter-State Supply' : 'Intra-State Supply'}
                </div>
              </div>

              ${
                this.invoiceMode === 'ITEM_INVOICE'
                  ? `<div class="md:col-span-4">
                      <label for="svm-sales-input" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555] mb-1">
                        Sales Ledger
                      </label>
                      <input
                        id="svm-sales-input"
                        type="text"
                        data-sv-nav="1"
                        data-sv-lookup="SALES_LEDGER"
                        value="${escapeHtml(this.salesLedgerQuery)}"
                        placeholder="Select Sales Account (Alt+C to create)..."
                        autocomplete="off"
                        class="w-full px-3 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold text-[#333333]"
                      />
                      <div class="mt-1 text-[11px] text-[#666666]">All ledgers under Sales Accounts</div>
                    </div>`
                  : `<div class="md:col-span-4 flex items-end pb-6">
                      <div class="text-xs text-[#666666] bg-[#F5F1E8] border border-[#DFD8C8] rounded px-3 py-2 w-full">
                        <span class="font-bold text-[#333333]">Accounting Mode:</span> Select individual Income/Sales ledgers in the rows below.
                      </div>
                    </div>`
              }
            </section>

            <!-- Line-Item / Particulars Entry Grid -->
            <section class="rounded border border-[#DFD8C8] bg-[#FFFFFF] overflow-hidden">
              <div class="overflow-x-auto">
                <table class="w-full border-collapse">
                  <thead>
                    <tr class="bg-[#F5F1E8] border-b border-[#DFD8C8] text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                      <th class="px-2.5 py-2 text-center w-9">#</th>
                      <th class="px-2 py-2 text-left">${this.invoiceMode === 'ITEM_INVOICE' ? 'Name of Item' : 'Particulars (Ledger)'}</th>
                      ${colVis.showHsnColumn ? `<th class="px-2 py-2 text-left w-24">${this.invoiceMode === 'ITEM_INVOICE' ? 'HSN/SAC' : 'SAC'}</th>` : ''}
                      ${
                        colVis.showQtyUnitColumns
                          ? `<th class="px-2 py-2 text-right w-20">Qty</th>
                             <th class="px-2 py-2 text-left w-20">Unit</th>`
                          : ''
                      }
                      ${
                        this.invoiceMode === 'ITEM_INVOICE'
                          ? `<th class="px-2 py-2 text-right w-28">Rate (₹)</th>
                             <th class="px-2 py-2 text-right w-20">Disc %</th>
                             <th class="px-2.5 py-2 text-right w-32">Amount (₹)</th>`
                          : `<th class="px-2 py-2 text-right w-40">Amount (₹)</th>`
                      }
                      <th class="px-2 py-2 w-9"></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${itemRowsHtml}
                  </tbody>
                </table>
              </div>

              <!-- Sub-Total & Add Line Strip -->
              <div class="px-3 py-2 bg-[#FAF7F0] border-t border-[#DFD8C8] flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  id="svm-add-line-btn"
                  class="px-2.5 py-1 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] cursor-pointer"
                >+ Add ${this.invoiceMode === 'ITEM_INVOICE' ? 'Item Row' : 'Particulars Row'}</button>
                <div class="flex items-center gap-4">
                  ${colVis.showQtyUnitColumns ? `<span class="text-[11px] text-[#666666]">Total Qty: <strong class="sv-num text-[#333333]">${totalQty}</strong></span>` : ''}
                  <span class="text-xs text-[#555555]">Sub-Total: <strong class="sv-num text-[#333333] ml-1">₹ ${formatINR(totals.taxableSubtotal)}</strong></span>
                </div>
              </div>
            </section>

            <!-- TallyPrime Bottom Tax & Additional Ledgers Allocation Table -->
            <section class="rounded border border-[#DFD8C8] bg-[#FFFFFF] overflow-hidden">
              <div class="px-3 py-1.5 bg-[#F5F1E8] border-b border-[#DFD8C8] flex items-center justify-between">
                <span class="text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                  Tax &amp; Additional Ledgers <span class="font-normal normal-case text-[#777777]">(Output CGST / SGST / IGST, Round Off, Freight, Discount)</span>
                </span>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    id="svm-recalc-tax-btn"
                    class="px-2 py-0.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-[10px] font-semibold text-[#333333] cursor-pointer"
                  >Auto-Recalc GST</button>
                  <button
                    type="button"
                    id="svm-add-tax-btn"
                    class="px-2 py-0.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-[10px] font-semibold text-[#800000] cursor-pointer"
                  >+ Add Ledger</button>
                </div>
              </div>
              <table class="w-full border-collapse">
                <tbody>
                  ${
                    bottomTaxRowsHtml ||
                    `<tr><td colspan="5" class="px-3 py-2.5 text-xs text-[#777777] italic">No tax or additional ledgers applied (${escapeHtml(totals.documentTitle)}). Click "+ Add Ledger" to allocate duties, freight, or discount.</td></tr>`
                  }
                </tbody>
              </table>
              <!-- Clean Tally Voucher Grand Total Row -->
              <div class="px-4 py-2.5 bg-[#333333] text-[#FDFBF7] flex items-center justify-between">
                <span class="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
                  Total (${escapeHtml(totals.documentTitle)})
                </span>
                <span class="sv-num text-base font-bold text-[#FDFBF7]">
                  ₹ ${formatINR(totals.grandTotal)}
                </span>
              </div>
            </section>

            <!-- Narration -->
            <section>
              <label for="svm-narration" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555] mb-1">
                Narration
              </label>
              <input
                id="svm-narration"
                type="text"
                data-sv-nav="1"
                value="${escapeHtml(this.narration)}"
                placeholder="Being goods/services sold as per invoice..."
                class="w-full px-3 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs text-[#333333]"
              />
            </section>
          </div>

          <!-- Footer Action Strip -->
          <footer class="px-5 py-2.5 bg-[#F5F1E8] border-t border-[#DFD8C8] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div class="flex flex-wrap items-center gap-3 text-[11px] text-[#666666] font-mono">
              <span>Enter: Next</span>
              <span>↑↓←→: Navigate</span>
              <span>Alt+C: Create</span>
              <span>Ctrl+↵: Alter</span>
              <span>Ctrl+H: Mode</span>
            </div>

            <div class="flex items-center gap-2">
              ${
                this.acceptPromptOpen
                  ? `<div class="flex items-center gap-2 px-3 py-1 rounded bg-[#FFFFFF] border border-[#800000] text-xs">
                      <span class="font-bold text-[#333333]">Accept?</span>
                      <button type="button" id="svm-accept-yes" class="px-2.5 py-1 rounded bg-[#800000] text-[#FDFBF7] font-mono font-bold text-[11px] cursor-pointer">Yes [Enter]</button>
                      <button type="button" id="svm-accept-no" class="px-2.5 py-1 rounded bg-[#F5F1E8] border border-[#DFD8C8] text-[#333333] font-mono font-semibold text-[11px] cursor-pointer">No [Esc]</button>
                    </div>`
                  : ''
              }
              <button type="button" id="svm-print-btn" class="px-3 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer">
                Print [Ctrl+P]
              </button>
              <button type="button" id="svm-cancel-btn" class="px-3 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer">
                Cancel [Esc]
              </button>
              <button type="button" id="svm-save-btn" class="px-4 py-1.5 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer">
                Save [Ctrl+A]
              </button>
            </div>
          </footer>
        </main>

        <!-- ZONE C: Right-Hand Docked Tally Selection Panel + Quick Actions (Exact F5/F6 Pattern) -->
        <aside class="hidden md:flex w-[276px] lg:w-[296px] shrink-0 bg-[#FFFFFF] border-l border-[#DFD8C8] flex-col overflow-hidden">
          <div class="flex-1 min-h-0 flex flex-col bg-[#FDFBF7]">
            <div class="px-3.5 py-2.5 bg-[#333333] text-[#FDFBF7] border-b border-[#4A4A4A] flex items-center justify-between gap-2 shrink-0">
              <div class="min-w-0">
                <div id="svm-right-list-title" class="text-xs font-bold truncate">${escapeHtml(listTitle)}</div>
                <div id="svm-right-list-sub" class="text-[10px] text-[#D4AF37] truncate">${escapeHtml(listSub)}</div>
              </div>
              <button
                type="button"
                id="svm-right-create-btn"
                class="px-2 py-1 rounded bg-[#800000] hover:bg-[#660000] border border-[#D4AF37]/50 text-[10px] font-bold text-[#FDFBF7] shrink-0 cursor-pointer"
              >+ Create [Alt+C]</button>
            </div>

            <div id="svm-right-list-body" class="flex-1 overflow-y-auto">
              ${this.renderRightOptionsHtml(options)}
            </div>
          </div>

          <!-- Pinned Quick Actions -->
          <div class="p-2.5 bg-[#F5F1E8] border-t border-[#DFD8C8] shrink-0 space-y-1.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666] px-1">Quick Actions</div>
            <div class="grid grid-cols-2 gap-1.5">
              <button type="button" id="svm-qa-mode" class="px-2 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EAE3D5] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] text-left cursor-pointer">
                <span class="font-mono text-[#800000] font-bold">Ctrl+H</span> Mode
              </button>
              <button type="button" id="svm-qa-date" class="px-2 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EAE3D5] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] text-left cursor-pointer">
                <span class="font-mono text-[#800000] font-bold">F2</span> Date
              </button>
              <button type="button" id="svm-qa-create" class="px-2 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EAE3D5] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] text-left cursor-pointer">
                <span class="font-mono text-[#800000] font-bold">Alt+C</span> Create
              </button>
              <button type="button" id="svm-qa-alter" class="px-2 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EAE3D5] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] text-left cursor-pointer">
                <span class="font-mono text-[#800000] font-bold">Ctrl+↵</span> Alter
              </button>
              <button type="button" id="svm-qa-print" class="px-2 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EAE3D5] border border-[#DFD8C8] text-[11px] font-semibold text-[#333333] text-left cursor-pointer">
                <span class="font-mono text-[#800000] font-bold">Ctrl+P</span> Print
              </button>
              <button type="button" id="svm-qa-save" class="px-2 py-1.5 rounded bg-[#800000] hover:bg-[#660000] text-[11px] font-bold text-[#FDFBF7] text-left cursor-pointer">
                <span class="font-mono text-[#D4AF37] font-bold">Ctrl+A</span> Save
              </button>
            </div>
          </div>
        </aside>
      </div>

      ${this.renderLedgerModalHtml(state)}
      ${this.renderStockItemModalHtml(state)}
      ${this.renderPrintModalHtml(state, totals)}
    `;

    this.bindDomEvents();
  }

  private renderLedgerModalHtml(state: ErpState): string {
    if (!this.ledgerModalMode) return '';
    const editing = this.ledgerModalMode.editingId
      ? state.ledgers.find((l) => l.id === this.ledgerModalMode?.editingId)
      : null;

    const grp = editing?.group || this.ledgerModalMode.defaultGroup;
    const stCode = stateCodeFromString(editing?.stateCode || editing?.state || state.company?.stateCode || '24');

    return `
      <div class="sv-no-print fixed inset-0 z-[1300] bg-black/50 flex items-center justify-center p-4">
        <div class="w-full max-w-md rounded-md bg-[#FDFBF7] border border-[#333333] shadow-2xl overflow-hidden">
          <div class="px-4 py-2.5 bg-[#333333] text-[#FDFBF7] flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-wider">
              ${editing ? 'Alter Ledger (In-Place)' : 'Create Ledger (Quick Master)'}
            </span>
            <button type="button" id="svm-lm-close" class="text-xs font-bold hover:text-[#D4AF37] cursor-pointer">✕</button>
          </div>
          <div class="p-4 space-y-3 text-xs">
            <div>
              <label class="block text-[11px] font-bold text-[#555555] mb-1">Ledger Name *</label>
              <input id="svm-lm-name" type="text" value="${escapeHtml(editing?.name || '')}" placeholder="e.g. Patidar Exports / Sales GST @ 18%" class="w-full px-3 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Under Group</label>
                <select id="svm-lm-group" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs">
                  ${LEDGER_GROUPS.map((g) => `<option value="${escapeHtml(g)}" ${g === grp ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">State</label>
                <select id="svm-lm-state" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs">
                  ${INDIAN_STATES.map((s) => `<option value="${s.code}" ${s.code === stCode ? 'selected' : ''}>${s.code} - ${escapeHtml(s.name)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">GSTIN / UIN</label>
                <input id="svm-lm-gstin" type="text" maxlength="15" value="${escapeHtml(editing?.gstin || '')}" placeholder="24ABCDE1234F1Z5" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num uppercase" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Default GST Rate</label>
                <select id="svm-lm-taxrate" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num">
                  ${ALLOWED_SALES_GST_RATES.map((r) => `<option value="${r}" ${(editing?.taxRate || 0) === r ? 'selected' : ''}>${r}%</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <div class="col-span-2">
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Opening Balance (₹)</label>
                <input id="svm-lm-open" type="number" step="0.01" min="0" value="${editing?.openingBalance || 0}" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Dr / Cr</label>
                <select id="svm-lm-open-type" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-bold">
                  <option value="Dr" ${editing?.openingType !== 'Cr' ? 'selected' : ''}>Dr</option>
                  <option value="Cr" ${editing?.openingType === 'Cr' ? 'selected' : ''}>Cr</option>
                </select>
              </div>
            </div>
          </div>
          <div class="px-4 py-2.5 bg-[#F5F1E8] border-t border-[#DFD8C8] flex justify-end gap-2">
            <button type="button" id="svm-lm-cancel" class="px-3 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer">Cancel [Esc]</button>
            <button type="button" id="svm-lm-save" class="px-4 py-1.5 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer">Save [Ctrl+A]</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderStockItemModalHtml(state: ErpState): string {
    if (!this.stockModalMode) return '';
    const editing = this.stockModalMode.editingId
      ? state.inventory.find((i) => i.id === this.stockModalMode?.editingId)
      : null;

    const enQty = editing ? editing.enableQuantity : true;
    const enGst = editing ? editing.enableGst : true;
    const unit = editing ? editing.unit : 'NOS';
    const gstRate = editing ? editing.gstRate : 18;

    return `
      <div class="sv-no-print fixed inset-0 z-[1300] bg-black/50 flex items-center justify-center p-4">
        <div class="w-full max-w-md rounded-md bg-[#FDFBF7] border border-[#333333] shadow-2xl overflow-hidden">
          <div class="px-4 py-2.5 bg-[#333333] text-[#FDFBF7] flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-wider">
              ${editing ? 'Alter Stock Item (In-Place)' : 'Create Stock Item (Smart Master)'}
            </span>
            <button type="button" id="svm-sm-close" class="text-xs font-bold hover:text-[#D4AF37] cursor-pointer">✕</button>
          </div>
          <div class="p-4 space-y-3 text-xs">
            <div>
              <label class="block text-[11px] font-bold text-[#555555] mb-1">Item / Service Name *</label>
              <input id="svm-sm-name" type="text" value="${escapeHtml(editing?.name || '')}" placeholder="e.g. Steel Pipes / Advisory Retainer" class="w-full px-3 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Enable Quantity</label>
                <select id="svm-sm-enqty" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold">
                  <option value="Yes" ${enQty ? 'selected' : ''}>Yes</option>
                  <option value="No" ${!enQty ? 'selected' : ''}>No (Hide Qty/Unit)</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Unit / UQC</label>
                <select id="svm-sm-unit" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs">
                  ${ALLOWED_STOCK_UNITS.map((u) => `<option value="${u}" ${u === unit ? 'selected' : ''}>${u}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Enable GST</label>
                <select id="svm-sm-engst" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold">
                  <option value="Yes" ${enGst ? 'selected' : ''}>Yes</option>
                  <option value="No" ${!enGst ? 'selected' : ''}>No (Exempt)</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">HSN / SAC</label>
                <input id="svm-sm-hsn" type="text" value="${escapeHtml(editing?.hsn || '')}" placeholder="8471" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">GST Rate</label>
                <select id="svm-sm-gstrate" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num font-semibold">
                  ${ALLOWED_SALES_GST_RATES.map((r) => `<option value="${r}" ${r === gstRate ? 'selected' : ''}>${r}%</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Standard Selling Rate (₹)</label>
                <input id="svm-sm-rate" type="number" step="0.01" min="0" value="${editing?.rate || 0}" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">Opening Stock Qty</label>
                <input id="svm-sm-qty" type="number" step="any" min="0" value="${editing?.qty || 0}" class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right" />
              </div>
            </div>
          </div>
          <div class="px-4 py-2.5 bg-[#F5F1E8] border-t border-[#DFD8C8] flex justify-end gap-2">
            <button type="button" id="svm-sm-cancel" class="px-3 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer">Cancel [Esc]</button>
            <button type="button" id="svm-sm-save" class="px-4 py-1.5 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer">Save [Ctrl+A]</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderPrintModalHtml(
    state: ErpState,
    totals: ReturnType<StandaloneSalesVoucherScreen['getComputedTotals']>
  ): string {
    if (!this.printModalOpen) return '';
    const comp = state.company || {};
    const party = state.ledgers.find((l) => l.id === this.partyLedgerId);
    const isTaxInvoice = totals.documentTitle === 'TAX INVOICE';
    const activeLines = totals.lines.filter((l) => l.description.trim() !== '' || l.taxableValue > 0);
    const showQty = this.invoiceMode === 'ITEM_INVOICE' && activeLines.some((l) => l.enableQuantity);

    return `
      <div id="svm-print-modal" class="fixed inset-0 z-[1400] bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
        <div class="w-full max-w-3xl bg-[#FFFFFF] rounded-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
          <div class="sv-no-print px-4 py-2.5 bg-[#333333] text-[#FDFBF7] flex items-center justify-between shrink-0">
            <span class="text-xs font-bold uppercase tracking-wider">Print Preview — ${escapeHtml(totals.documentTitle)}</span>
            <div class="flex items-center gap-2">
              <button type="button" id="svm-print-now" class="px-3 py-1 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer">Print [Ctrl+P]</button>
              <button type="button" id="svm-print-close" class="px-2.5 py-1 rounded bg-[#4A4A4A] text-xs font-semibold text-[#FDFBF7] cursor-pointer">Close [Esc]</button>
            </div>
          </div>

          <div id="svm-print-sheet" class="p-6 overflow-y-auto text-[#111111] text-xs space-y-4">
            <div class="border-b-2 border-[#333333] pb-3 flex items-start justify-between gap-4">
              <div>
                <h2 class="text-lg font-bold text-[#333333]">${escapeHtml(comp.name || 'Company Name')}</h2>
                ${comp.address ? `<p class="text-[11px] text-[#555555] mt-0.5">${escapeHtml(comp.address)}</p>` : ''}
                ${comp.gstin ? `<p class="text-[11px] sv-num mt-0.5"><strong>GSTIN:</strong> ${escapeHtml(comp.gstin)}</p>` : ''}
                <p class="text-[11px] mt-0.5"><strong>State:</strong> ${escapeHtml(stateLabelFromCode(comp.stateCode || comp.state))}</p>
              </div>
              <div class="text-right">
                <div class="inline-block px-3 py-1 rounded bg-[#800000] text-[#FDFBF7] text-xs font-bold tracking-wider uppercase">
                  ${escapeHtml(totals.documentTitle)}
                </div>
                <p class="sv-num font-bold mt-2">Invoice No: ${escapeHtml(this.invoiceNo)}</p>
                <p class="sv-num text-[11px]">Date: ${escapeHtml(formatDisplayDate(this.voucherDate))}</p>
                <p class="text-[11px]">Place of Supply: ${escapeHtml(stateLabelFromCode(this.placeOfSupplyCode))}</p>
              </div>
            </div>

            <div class="p-3 rounded bg-[#FAF7F0] border border-[#DFD8C8]">
              <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666]">Bill To / Buyer</div>
              <div class="text-sm font-bold text-[#333333] mt-0.5">${escapeHtml(party?.name || this.partyQuery || '—')}</div>
              ${party?.gstin ? `<div class="text-[11px] sv-num">GSTIN: ${escapeHtml(party.gstin)}</div>` : ''}
              <div class="text-[11px]">State: ${escapeHtml(stateLabelFromCode(party?.stateCode || this.placeOfSupplyCode))}</div>
            </div>

            <table class="w-full border-collapse border border-[#CCCCCC]">
              <thead>
                <tr class="bg-[#F5F1E8] text-[11px] font-bold">
                  <th class="border border-[#CCCCCC] px-2 py-1.5 text-center w-9">#</th>
                  <th class="border border-[#CCCCCC] px-2 py-1.5 text-left">Description</th>
                  ${isTaxInvoice ? `<th class="border border-[#CCCCCC] px-2 py-1.5 text-center w-20">HSN/SAC</th>` : ''}
                  ${showQty ? `<th class="border border-[#CCCCCC] px-2 py-1.5 text-right w-20">Qty</th>` : ''}
                  <th class="border border-[#CCCCCC] px-2 py-1.5 text-right w-24">Rate</th>
                  ${isTaxInvoice ? `<th class="border border-[#CCCCCC] px-2 py-1.5 text-right w-16">GST %</th>` : ''}
                  <th class="border border-[#CCCCCC] px-2 py-1.5 text-right w-28">Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                ${activeLines
                  .map(
                    (ln, i) => `
                    <tr>
                      <td class="border border-[#CCCCCC] px-2 py-1.5 text-center sv-num">${i + 1}</td>
                      <td class="border border-[#CCCCCC] px-2 py-1.5 font-medium">${escapeHtml(ln.description)}</td>
                      ${isTaxInvoice ? `<td class="border border-[#CCCCCC] px-2 py-1.5 text-center sv-num">${escapeHtml(ln.hsn || '—')}</td>` : ''}
                      ${showQty ? `<td class="border border-[#CCCCCC] px-2 py-1.5 text-right sv-num">${ln.enableQuantity ? `${ln.qty} ${escapeHtml(ln.unit)}` : '—'}</td>` : ''}
                      <td class="border border-[#CCCCCC] px-2 py-1.5 text-right sv-num">${formatINR(ln.rate)}</td>
                      ${isTaxInvoice ? `<td class="border border-[#CCCCCC] px-2 py-1.5 text-right sv-num">${ln.enableGst ? `${ln.gstRate}%` : '0%'}</td>` : ''}
                      <td class="border border-[#CCCCCC] px-2 py-1.5 text-right sv-num font-semibold">${formatINR(ln.taxableValue)}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>

            <div class="flex flex-col sm:flex-row justify-between gap-4 pt-2">
              <div class="flex-1">
                <div class="text-[10px] font-bold uppercase text-[#666666]">Amount Chargeable (in words)</div>
                <div class="text-xs font-bold text-[#333333] mt-0.5">${escapeHtml(amountToIndianWords(totals.grandTotal))}</div>
                ${this.narration ? `<p class="mt-2 text-[11px] text-[#555555]"><strong>Narration:</strong> ${escapeHtml(this.narration)}</p>` : ''}
              </div>
              <div class="w-full sm:w-72 border border-[#CCCCCC] rounded overflow-hidden">
                <div class="px-3 py-1.5 flex justify-between border-b border-[#E5E5E5]">
                  <span>Taxable Sub-Total</span>
                  <span class="sv-num font-semibold">₹ ${formatINR(totals.taxableSubtotal)}</span>
                </div>
                ${this.bottomLedgers
                  .filter((b) => Math.abs(b.amount) >= 0.005)
                  .filter((b) => isTaxInvoice || (b.role !== 'OUTPUT_CGST' && b.role !== 'OUTPUT_SGST' && b.role !== 'OUTPUT_IGST'))
                  .map(
                    (b) => `
                    <div class="px-3 py-1 flex justify-between border-b border-[#E5E5E5] text-[11px]">
                      <span>${escapeHtml(b.ledgerName)}</span>
                      <span class="sv-num">${b.amount < 0 ? '− ' : ''}₹ ${formatINR(Math.abs(b.amount))}</span>
                    </div>
                  `
                  )
                  .join('')}
                <div class="px-3 py-2 bg-[#333333] text-[#FDFBF7] flex justify-between font-bold">
                  <span>Grand Total</span>
                  <span class="sv-num">₹ ${formatINR(totals.grandTotal)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  private bindRightListEvents(): void {
    const container = this.rootEl?.querySelector('#svm-right-list-body');
    if (!container) return;

    container.querySelectorAll<HTMLElement>('[data-sv-opt-id]').forEach((row) => {
      row.addEventListener('mousedown', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-sv-edit-id]')) return;
        e.preventDefault();
        const id = row.getAttribute('data-sv-opt-id');
        if (id) this.selectOption(id);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-sv-edit-id]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = btn.getAttribute('data-sv-edit-id') || '';
        const type = btn.getAttribute('data-sv-edit-entity');
        if (type === 'STOCK_ITEM') {
          this.openStockItemModal(id, Math.max(0, this.activeLookup.rowIndex));
        } else {
          const state = readErpState();
          const l = state.ledgers.find((x) => x.id === id);
          if (l) this.openLedgerModal(l.id, l.group, this.activeLookup.kind, this.activeLookup.rowIndex);
        }
      });
    });
  }

  private bindDomEvents(): void {
    if (!this.rootEl) return;
    const root = this.rootEl;

    // Close / Rail switches
    root.querySelector('#svm-close-x')?.addEventListener('click', () => this.close());
    root.querySelector('#svm-cancel-btn')?.addEventListener('click', () => this.close());
    root.querySelectorAll<HTMLElement>('[data-sv-rail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.getAttribute('data-sv-rail');
        if (k && k !== 'F8') {
          this.switchToOtherVoucher(k as 'F4' | 'F5' | 'F6' | 'F7' | 'F9');
        }
      });
    });

    // Header fields
    root.querySelector<HTMLInputElement>('#svm-inv-no')?.addEventListener('input', (e) => {
      this.invoiceNo = (e.target as HTMLInputElement).value;
    });
    root.querySelector<HTMLInputElement>('#svm-date-input')?.addEventListener('change', (e) => {
      this.voucherDate = (e.target as HTMLInputElement).value || todayIso();
      this.render();
    });
    root.querySelector<HTMLSelectElement>('#svm-pos-select')?.addEventListener('change', (e) => {
      this.placeOfSupplyCode = (e.target as HTMLSelectElement).value;
      this.bottomLedgersUserModified = false;
      const state = readErpState();
      this.recalculateBottomLedgers(state);
      this.render();
    });

    // Party lookup
    const partyInp = root.querySelector<HTMLInputElement>('#svm-party-input');
    partyInp?.addEventListener('focus', () => {
      this.activeLookup = { kind: 'PARTY', rowIndex: -1, query: this.partyQuery, highlightIndex: 0 };
      this.renderRightPanelOnly(readErpState());
    });
    partyInp?.addEventListener('input', (e) => {
      this.partyQuery = (e.target as HTMLInputElement).value;
      this.partyLedgerId = '';
      this.activeLookup = { kind: 'PARTY', rowIndex: -1, query: this.partyQuery, highlightIndex: 0 };
      this.renderRightPanelOnly(readErpState());
    });

    // Sales Ledger lookup
    const salesInp = root.querySelector<HTMLInputElement>('#svm-sales-input');
    salesInp?.addEventListener('focus', () => {
      this.activeLookup = { kind: 'SALES_LEDGER', rowIndex: -1, query: this.salesLedgerQuery, highlightIndex: 0 };
      this.renderRightPanelOnly(readErpState());
    });
    salesInp?.addEventListener('input', (e) => {
      this.salesLedgerQuery = (e.target as HTMLInputElement).value;
      this.salesLedgerId = '';
      this.activeLookup = { kind: 'SALES_LEDGER', rowIndex: -1, query: this.salesLedgerQuery, highlightIndex: 0 };
      this.renderRightPanelOnly(readErpState());
    });

    // Item / Particulars rows
    root.querySelectorAll<HTMLElement>('[data-sv-row]').forEach((el) => {
      const idx = parseInt(el.getAttribute('data-sv-row') || '0', 10);
      const col = el.getAttribute('data-sv-col') || '';

      if (col === 'desc') {
        const lookupKind: LookupKind =
          this.invoiceMode === 'ITEM_INVOICE' ? 'STOCK_ITEM' : 'INCOME_LEDGER';
        el.addEventListener('focus', () => {
          this.activeLookup = {
            kind: lookupKind,
            rowIndex: idx,
            query: this.lines[idx]?.description || '',
            highlightIndex: 0,
          };
          this.renderRightPanelOnly(readErpState());
        });
        el.addEventListener('input', (e) => {
          const val = (e.target as HTMLInputElement).value;
          if (!this.lines[idx]) return;
          this.lines[idx].description = val;
          if (this.invoiceMode === 'ITEM_INVOICE') this.lines[idx].itemId = '';
          else this.lines[idx].ledgerId = '';
          this.activeLookup = { kind: lookupKind, rowIndex: idx, query: val, highlightIndex: 0 };
          this.renderRightPanelOnly(readErpState());
        });
      } else {
        const evt = el.tagName === 'SELECT' ? 'change' : 'input';
        el.addEventListener(evt, (e) => {
          const line = this.lines[idx];
          if (!line) return;
          const val = (e.target as HTMLInputElement | HTMLSelectElement).value;
          if (col === 'hsn') line.hsn = val;
          else if (col === 'qty') line.qty = Math.max(0, Number(val) || 0);
          else if (col === 'unit') line.unit = normalizeStockUnit(val);
          else if (col === 'rate') line.rate = Math.max(0, Number(val) || 0);
          else if (col === 'disc') line.discountPct = Math.min(100, Math.max(0, Number(val) || 0));

          const state = readErpState();
          this.recalculateBottomLedgers(state);
          // Re-render only numeric summaries cleanly or full render on change
          if (col === 'unit') {
            this.render();
          } else {
            this.patchTotalsWithoutLosingFocus(state, idx);
          }
        });
      }
    });

    root.querySelectorAll<HTMLElement>('[data-sv-del-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-sv-del-row') || '0', 10);
        if (this.lines.length <= 1) {
          this.lines = [this.createBlankLine()];
        } else {
          this.lines.splice(idx, 1);
        }
        this.recalculateBottomLedgers(readErpState());
        this.render();
      });
    });

    root.querySelector('#svm-add-line-btn')?.addEventListener('click', () => {
      this.lines.push(this.createBlankLine());
      this.render();
      this.focusField(`[data-sv-row="${this.lines.length - 1}"][data-sv-col="desc"]`);
    });

    // Bottom Tax & Additional Ledgers
    root.querySelectorAll<HTMLElement>('[data-sv-tax-row]').forEach((el) => {
      const idx = parseInt(el.getAttribute('data-sv-tax-row') || '0', 10);
      const col = el.getAttribute('data-sv-tax-col') || '';

      if (col === 'ledger') {
        el.addEventListener('focus', () => {
          this.activeLookup = {
            kind: 'TAX_LEDGER',
            rowIndex: idx,
            query: this.bottomLedgers[idx]?.ledgerName || '',
            highlightIndex: 0,
          };
          this.renderRightPanelOnly(readErpState());
        });
        el.addEventListener('input', (e) => {
          const val = (e.target as HTMLInputElement).value;
          if (!this.bottomLedgers[idx]) return;
          this.bottomLedgers[idx].ledgerName = val;
          this.bottomLedgers[idx].ledgerId = '';
          this.bottomLedgers[idx].autoCalculated = false;
          this.bottomLedgersUserModified = true;
          this.activeLookup = { kind: 'TAX_LEDGER', rowIndex: idx, query: val, highlightIndex: 0 };
          this.renderRightPanelOnly(readErpState());
        });
      } else if (col === 'amount') {
        el.addEventListener('input', (e) => {
          if (!this.bottomLedgers[idx]) return;
          this.bottomLedgers[idx].amount = round2(Number((e.target as HTMLInputElement).value) || 0);
          this.bottomLedgers[idx].autoCalculated = false;
          this.bottomLedgersUserModified = true;
          this.patchTotalsWithoutLosingFocus(readErpState(), -1);
        });
      }
    });

    root.querySelectorAll<HTMLElement>('[data-sv-del-tax]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-sv-del-tax') || '0', 10);
        this.bottomLedgers.splice(idx, 1);
        this.bottomLedgersUserModified = true;
        this.render();
      });
    });

    root.querySelector('#svm-add-tax-btn')?.addEventListener('click', () => {
      this.bottomLedgersUserModified = true;
      this.bottomLedgers.push({
        id: this.uid('tax'),
        ledgerId: '',
        ledgerName: '',
        role: 'ADDITIONAL',
        amount: 0,
        autoCalculated: false,
      });
      this.render();
      this.focusField(`[data-sv-tax-row="${this.bottomLedgers.length - 1}"][data-sv-tax-col="ledger"]`);
    });

    root.querySelector('#svm-recalc-tax-btn')?.addEventListener('click', () => {
      this.bottomLedgersUserModified = false;
      this.recalculateBottomLedgers(readErpState());
      this.render();
      showToast('GST & Round Off recalculated');
    });

    // Narration & Footer
    root.querySelector<HTMLInputElement>('#svm-narration')?.addEventListener('input', (e) => {
      this.narration = (e.target as HTMLInputElement).value;
    });
    root.querySelector('#svm-save-btn')?.addEventListener('click', () => this.saveVoucher());
    root.querySelector('#svm-print-btn')?.addEventListener('click', () => this.openPrintPreview());
    root.querySelector('#svm-accept-yes')?.addEventListener('click', () => this.saveVoucher());
    root.querySelector('#svm-accept-no')?.addEventListener('click', () => {
      this.acceptPromptOpen = false;
      this.render();
    });

    // Right Panel & Quick Actions
    this.bindRightListEvents();
    root.querySelector('#svm-right-create-btn')?.addEventListener('click', () => this.handleContextAltC());
    root.querySelector('#svm-qa-mode')?.addEventListener('click', () => this.toggleInvoiceMode());
    root.querySelector('#svm-qa-date')?.addEventListener('click', () => this.focusField('#svm-date-input'));
    root.querySelector('#svm-qa-create')?.addEventListener('click', () => this.handleContextAltC());
    root.querySelector('#svm-qa-alter')?.addEventListener('click', () => this.openAlterForCurrentContext());
    root.querySelector('#svm-qa-print')?.addEventListener('click', () => this.openPrintPreview());
    root.querySelector('#svm-qa-save')?.addEventListener('click', () => this.saveVoucher());

    // Ledger Modal buttons
    root.querySelector('#svm-lm-close')?.addEventListener('click', () => {
      this.ledgerModalMode = null;
      this.render();
    });
    root.querySelector('#svm-lm-cancel')?.addEventListener('click', () => {
      this.ledgerModalMode = null;
      this.render();
    });
    root.querySelector('#svm-lm-save')?.addEventListener('click', () => this.saveLedgerModal());

    // Stock Item Modal buttons
    root.querySelector('#svm-sm-close')?.addEventListener('click', () => {
      this.stockModalMode = null;
      this.render();
    });
    root.querySelector('#svm-sm-cancel')?.addEventListener('click', () => {
      this.stockModalMode = null;
      this.render();
    });
    root.querySelector('#svm-sm-save')?.addEventListener('click', () => this.saveStockItemModal());

    // Print Modal buttons
    root.querySelector('#svm-print-close')?.addEventListener('click', () => {
      this.printModalOpen = false;
      this.render();
    });
    root.querySelector('#svm-print-now')?.addEventListener('click', () => window.print());
  }

  private patchTotalsWithoutLosingFocus(state: ErpState, editedRowIdx: number): void {
    // Re-render while preserving the currently focused input & caret position smoothly
    const active = document.activeElement as HTMLInputElement | null;
    const rowAttr = active?.getAttribute('data-sv-row');
    const colAttr = active?.getAttribute('data-sv-col');
    const taxRowAttr = active?.getAttribute('data-sv-tax-row');
    const taxColAttr = active?.getAttribute('data-sv-tax-col');
    const selStart = active?.selectionStart ?? null;

    void state;
    void editedRowIdx;
    this.render();

    let selector = '';
    if (rowAttr !== null && colAttr) {
      selector = `[data-sv-row="${rowAttr}"][data-sv-col="${colAttr}"]`;
    } else if (taxRowAttr !== null && taxColAttr) {
      selector = `[data-sv-tax-row="${taxRowAttr}"][data-sv-tax-col="${taxColAttr}"]`;
    }

    if (selector && this.rootEl) {
      const next = this.rootEl.querySelector<HTMLInputElement>(selector);
      if (next) {
        next.focus();
        if (selStart !== null && (next.type === 'text' || next.type === 'search')) {
          try {
            next.setSelectionRange(selStart, selStart);
          } catch {
            // ignore
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton Export & Auto-Bootstrap
// ---------------------------------------------------------------------------

const controller = new StandaloneSalesVoucherScreen();

export function initSalesVoucherModule(): void {
  controller.init();
}

export function openSalesVoucherScreen(opts?: OpenSalesVoucherOptions): void {
  controller.open(opts);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initSalesVoucherModule());
  } else {
    initSalesVoucherModule();
  }
}
