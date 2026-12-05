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
import {
  AnkeKeyboardController,
  AnkeToastType,
  attachUniversalAnkeKeyboard,
  evaluateMathInput,
  parseSmartDate,
  showToast as uiShowToast,
} from '../ui/anke-ui-kit';
import {
  clearAutoDraft,
  recoverAutoDraft,
  saveEncryptedAutoDraft,
} from '../core/anke-vault-engine';
import {
  AnkeErpStateLike,
  AnkePostingEntry,
  ankeAccountingEngine,
  checkNegativeCashAndStockWarnings,
  getActiveFinancialYearBounds,
  migrateLegacyLocalStorageToVault,
  persistStateToEncryptedVault,
  sanitizeTextInput,
  validateDateWithinFinancialYear,
  validateDoubleEntry,
} from '../core/anke-accounting-engine';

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
  hsnEnabled: boolean;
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
  isEndOfList?: boolean;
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
    editVoucher?: (voucherId: string) => unknown;
    openVoucherForEdit?: (voucherId: string) => unknown;
  };
  AnkeVoucherController?: {
    openVoucherScreen?: (type: string, mode?: string) => void;
    isOpen?: () => boolean;
    close?: () => void;
    editVoucher?: (voucherId: string) => unknown;
    openVoucherForEdit?: (voucherId: string) => unknown;
  };
  editVoucher?: (voucherId: string) => unknown;
  openVoucherForEdit?: (voucherId: string) => unknown;
  openSalesVoucherForEdit?: (voucherId: string) => boolean;
  AnkeSalesVoucher?: {
    open: (opts?: OpenSalesVoucherOptions) => void;
    openForEdit: (voucherId: string) => boolean;
    openSalesVoucherForEdit: (voucherId: string) => boolean;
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

function showToast(msg: string, type: AnkeToastType = 'info'): void {
  uiShowToast(msg, type, 2000);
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

  // Keep sub-second O(1) lookup index synchronized with active state (Rule 92)
  const indexCompanyId = activeId || String(state.company?.id || 'CMP_10001');
  const idxStats = ankeAccountingEngine.getStats();
  if (
    idxStats.ledgerCount !== state.ledgers.length ||
    idxStats.voucherCount !== state.vouchers.length ||
    idxStats.stockItemCount !== state.inventory.length
  ) {
    ankeAccountingEngine.rebuildIndexes(
      {
        ...state,
        stockItems: state.inventory,
      } as unknown as AnkeErpStateLike,
      indexCompanyId
    );
  }

  return state;
}

function persistAndSyncDrive(
  state: ErpState,
  auditEntry?: {
    userId: string;
    action: 'CREATE' | 'ALTER' | 'CANCEL' | 'DELETE' | 'IMPORT' | 'BACKUP';
    entityType: string;
    entityId: string;
    summary: string;
  }
): void {
  const w = hostWin();
  w.ERP_STATE = state;
  state.stockItems = state.inventory;

  const cid = getActiveCompanyId() || String(state.company?.id || 'CMP_10001');

  // 1. Synchronously update O(1) accounting lookup index (Rule 92)
  ankeAccountingEngine.rebuildIndexes(
    {
      ...state,
      stockItems: state.inventory,
    } as unknown as AnkeErpStateLike,
    cid
  );

  // 2. Persist to AES-256 encrypted `.anke` company vault & trigger 2s debounced Drive sync (Rules 5 & 67)
  void persistStateToEncryptedVault(
    cid,
    {
      ...state,
      stockItems: state.inventory,
    } as unknown as AnkeErpStateLike,
    { auditEntry }
  ).catch(() => {
    // Vault handles offline queueing silently
  });

  // 3. Invoke host workspace refresh & legacy hooks for live Daybook/Dashboard interoperability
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
  if (!ankeAccountingEngine.getLedgerById(ledger.id)) {
    const cid = getActiveCompanyId() || String(state.company?.id || 'CMP_10001');
    ankeAccountingEngine.rebuildIndexes(
      {
        ...state,
        stockItems: state.inventory,
      } as unknown as AnkeErpStateLike,
      cid
    );
  }
  const bal = ankeAccountingEngine.getLedgerClosingBalance(ledger.id);
  return {
    amount: round2(bal.amount),
    side: bal.side,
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
// Unified Anke Cloud OS Sales Voucher Controller Class
// ---------------------------------------------------------------------------

interface UnifiedVoucherShell {
  shellEl: HTMLElement;
  sidebarEl: HTMLElement;
  centerEl: HTMLElement;
  topBarEl: HTMLElement | null;
}

class StandaloneSalesVoucherScreen {
  private rootEl: HTMLElement | null = null;
  private isOpenFlag = false;
  private editingVoucherId: string | null = null;
  private isOpeningHostShell = false;
  private activeShellSidebar: HTMLElement | null = null;
  private activeShellTopBar: HTMLElement | null = null;
  private activeShellCenter: HTMLElement | null = null;
  private mountedInHostShell = false;
  private keyboardController: AnkeKeyboardController | null = null;
  private draftSaveTimer: number | null = null;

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

  // Context-Aware Right-Hand Selection List State
  private lookupPanelOpen = false;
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
      hsnEnabled: true,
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
    this.hookHostVoucherControllers();
    window.addEventListener('DOMContentLoaded', () => this.hookHostVoucherControllers());

    // Silent one-time Legacy localStorage -> AES-256 Encrypted `.anke` Vault Auto-Migration (Rule 38)
    const initialState = readErpState();
    const cid = getActiveCompanyId() || String(initialState.company?.id || 'CMP_10001');
    void migrateLegacyLocalStorageToVault(
      cid,
      {
        ...initialState,
        stockItems: initialState.inventory,
      } as unknown as AnkeErpStateLike
    ).catch(() => {
      // Non-fatal in restricted storage contexts
    });
  }

  private scheduleEncryptedDraftSave(): void {
    if (this.editingVoucherId) return;
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
    }
    this.draftSaveTimer = window.setTimeout(() => {
      this.draftSaveTimer = null;
      const hasData =
        Boolean(this.partyLedgerId || this.partyQuery.trim()) ||
        this.lines.some((l) => l.description.trim() !== '' || l.rate > 0);
      const state = readErpState();
      const cid = getActiveCompanyId() || String(state.company?.id || 'CMP_10001');
      if (!hasData) {
        void clearAutoDraft(cid, 'SALES').catch(() => {});
        return;
      }
      void saveEncryptedAutoDraft(cid, 'SALES', {
        invoiceMode: this.invoiceMode,
        invoiceNo: this.invoiceNo,
        voucherDate: this.voucherDate,
        partyLedgerId: this.partyLedgerId,
        partyQuery: this.partyQuery,
        placeOfSupplyCode: this.placeOfSupplyCode,
        salesLedgerId: this.salesLedgerId,
        salesLedgerQuery: this.salesLedgerQuery,
        narration: this.narration,
        lines: this.lines,
        bottomLedgers: this.bottomLedgers,
      }).catch(() => {});
    }, 600);
  }

  private clearSalesAutoDraft(): void {
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    const state = readErpState();
    const cid = getActiveCompanyId() || String(state.company?.id || 'CMP_10001');
    void clearAutoDraft(cid, 'SALES').catch(() => {});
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
      [data-sv-hidden-by-sales="1"] {
        display: none !important;
      }
      [data-sv-sidebar-active="1"] {
        background-color: #800000 !important;
        color: #FDFBF7 !important;
        border-color: #800000 !important;
        font-weight: 700 !important;
      }
      [data-sv-sidebar-active="1"] * {
        color: #FDFBF7 !important;
      }
      [data-sv-sidebar-inactive="1"] {
        background-color: transparent !important;
        color: #333333 !important;
        border-color: transparent !important;
        font-weight: 500 !important;
      }
      [data-sv-sidebar-inactive="1"]:hover {
        background-color: #EAE3D5 !important;
      }
      @media print {
        @page {
          size: A4;
          margin: 12mm;
        }
        body * {
          visibility: hidden !important;
        }
        #${ROOT_ID} #svm-print-sheet,
        #${ROOT_ID} #svm-print-sheet * {
          visibility: visible !important;
        }
        #${ROOT_ID} .sv-no-print {
          display: none !important;
        }
        #${ROOT_ID} #svm-print-modal {
          position: fixed !important;
          inset: 0 !important;
          background: #FFFFFF !important;
          padding: 0 !important;
          margin: 0 !important;
          overflow: visible !important;
          display: block !important;
        }
        #${ROOT_ID} #svm-print-sheet {
          position: static !important;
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
      el.className = 'hidden flex-1 w-full h-full min-h-0 min-w-0 bg-[#FDFBF7] text-[#333333] flex flex-col overflow-hidden relative';
      document.body.appendChild(el);
    }
    if (!el.dataset.svFocusinBound) {
      el.dataset.svFocusinBound = '1';
      el.addEventListener('focusin', (e: FocusEvent) => {
        if (!this.isOpenFlag) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.closest('#svm-right-panel')) return;
        if (target.hasAttribute('data-sv-lookup')) return;
        this.closeRightPanel();
      });
    }
    if (!this.keyboardController) {
      this.keyboardController = attachUniversalAnkeKeyboard(el, {
        isRightDockOpen: () => this.lookupPanelOpen,
        moveDockHighlight: (delta) => {
          const state = readErpState();
          const { options } = this.getSelectionOptions(state);
          if (options.length === 0) return false;
          this.activeLookup.highlightIndex =
            (this.activeLookup.highlightIndex + delta + options.length) % options.length;
          this.renderRightPanelOnly(state);
          return true;
        },
        selectDockHighlight: () => {
          const { options } = this.getSelectionOptions(readErpState());
          const picked = options[this.activeLookup.highlightIndex];
          if (!picked) return false;
          this.selectOption(picked.id);
          return true;
        },
        onSave: () => {
          this.saveVoucher();
        },
        onAlter: () => {
          this.openAlterForCurrentContext();
        },
        onCreateMaster: () => {
          this.handleContextAltC();
        },
        onEscape: () => {
          this.handleEscape();
        },
        onDateShortcut: () => {
          this.focusDateField();
        },
        onChangeMode: () => {
          this.toggleInvoiceMode();
        },
        onPrint: () => {
          this.openPrintPreview();
        },
        getCurrentIsoDate: () => this.voucherDate,
        getFyStart: () => getActiveFinancialYearBounds(readErpState().company).fyStart,
      });
    }
    this.rootEl = el;
  }

  private isTopShortcutStrip(el: Element): boolean {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length === 0 || text.length > 420) return false;
    const hasF2 = /\bF2\s*:?\s*Date\b/i.test(text);
    const hasGateway = /\bGateway\b/i.test(text) && /\bEsc\b/i.test(text);
    const hasCtrlA = /\bCtrl\+A\b/i.test(text);
    return (hasF2 && (hasGateway || hasCtrlA)) || (hasGateway && hasCtrlA);
  }

  private findUnifiedVoucherShell(): UnifiedVoucherShell | null {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('aside, nav, div'));
    const sidebarMatches: HTMLElement[] = [];

    for (const el of candidates) {
      if (this.rootEl && (el === this.rootEl || this.rootEl.contains(el))) continue;
      const text = (el.textContent || '').replace(/\s+/g, ' ');
      if (text.length < 30 || text.length > 1800) continue;

      const hasTypesAndSettings =
        /Voucher\s*Types/i.test(text) && /Voucher\s*Settings/i.test(text);
      const hasVoucherKeys =
        /Voucher\s*Types/i.test(text) &&
        /\bF5\b/.test(text) &&
        /\bF6\b/.test(text) &&
        /\bF8\b/.test(text);

      if (!hasTypesAndSettings && !hasVoucherKeys) continue;

      // Ensure this is the deepest (innermost) sidebar element
      const hasMatchingChild = Array.from(el.querySelectorAll<HTMLElement>('aside, nav, div')).some(
        (child) => {
          const ct = (child.textContent || '').replace(/\s+/g, ' ');
          return hasTypesAndSettings
            ? /Voucher\s*Types/i.test(ct) && /Voucher\s*Settings/i.test(ct)
            : /Voucher\s*Types/i.test(ct) && /\bF5\b/.test(ct) && /\bF6\b/.test(ct) && /\bF8\b/.test(ct);
        }
      );
      if (!hasMatchingChild) {
        sidebarMatches.push(el);
      }
    }

    if (sidebarMatches.length === 0) return null;

    // Prefer a currently visible sidebar if multiple exist
    const sidebarEl =
      sidebarMatches.find((el) => el.offsetParent !== null) || sidebarMatches[0];

    // Walk up at most 2 levels from sidebarEl to locate the flex/grid row holding sidebar + center pane
    let sidebarBranch: HTMLElement = sidebarEl;
    let rowContainer: HTMLElement | null = sidebarEl.parentElement;
    let contentSibling: HTMLElement | null = null;

    for (let depth = 0; depth < 3 && rowContainer && rowContainer !== document.body; depth++) {
      const siblingElements = Array.from(rowContainer.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          child !== sidebarBranch &&
          child !== this.rootEl &&
          child.tagName !== 'SCRIPT' &&
          child.tagName !== 'STYLE' &&
          !this.isTopShortcutStrip(child)
      );
      if (siblingElements.length > 0) {
        contentSibling =
          siblingElements.find((el) => el.tagName === 'MAIN') ||
          siblingElements.find((el) => el.classList.contains('flex-1')) ||
          siblingElements[0];
        break;
      }
      sidebarBranch = rowContainer;
      rowContainer = rowContainer.parentElement;
    }

    if (!rowContainer || !contentSibling) return null;

    let topBarEl: HTMLElement | null = null;
    let centerEl: HTMLElement = contentSibling;

    // Case A: Top Shortcut Strip is a direct child inside contentSibling (stacked above central workspace)
    const directChildren = Array.from(contentSibling.children).filter(
      (c): c is HTMLElement =>
        c instanceof HTMLElement && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE' && c !== this.rootEl
    );
    const innerTopBar = directChildren.find((c) => this.isTopShortcutStrip(c));
    if (innerTopBar) {
      topBarEl = innerTopBar;
      const nonTopChildren = directChildren.filter((c) => c !== innerTopBar);
      if (nonTopChildren.length === 1) {
        centerEl = nonTopChildren[0];
      } else {
        centerEl = contentSibling;
      }
    } else {
      // Case B: Top Shortcut Strip is above rowContainer in a shared shell ancestor
      let ancestor: HTMLElement | null = rowContainer.parentElement;
      for (let d = 0; d < 3 && ancestor && ancestor !== document.body; d++) {
        const directTop = Array.from(ancestor.children).find(
          (c): c is HTMLElement => c instanceof HTMLElement && c !== rowContainer && this.isTopShortcutStrip(c)
        );
        if (directTop) {
          topBarEl = directTop;
          break;
        }
        ancestor = ancestor.parentElement;
      }
    }

    const shellEl =
      (topBarEl && topBarEl.parentElement && topBarEl.parentElement !== document.body
        ? topBarEl.parentElement
        : rowContainer.parentElement && rowContainer.parentElement !== document.body
          ? rowContainer.parentElement
          : rowContainer) || rowContainer;

    return { shellEl, sidebarEl, centerEl, topBarEl };
  }

  private syncLeftSidebarHighlight(sidebarEl: HTMLElement | null): void {
    document
      .querySelectorAll('[data-sv-sidebar-active], [data-sv-sidebar-inactive]')
      .forEach((el) => {
        el.removeAttribute('data-sv-sidebar-active');
        el.removeAttribute('data-sv-sidebar-inactive');
      });

    if (!sidebarEl) return;

    const buttons = Array.from(
      sidebarEl.querySelectorAll<HTMLElement>('button, [role="button"], a')
    );
    for (const btn of buttons) {
      const keyAttr = (btn.getAttribute('data-key') || '').toUpperCase();
      const vchAttr = (btn.getAttribute('data-voucher') || '').toUpperCase();
      const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();

      const isVoucherTypeBtn =
        /^F(4|5|6|7|8|9|10)$/.test(keyAttr) ||
        /^(CONTRA|PAYMENT|RECEIPT|JOURNAL|SALES|PURCHASE|CREDIT_NOTE|DEBIT_NOTE)$/.test(vchAttr) ||
        /\bF(4|5|6|7|8|9|10)\b/.test(text);

      if (!isVoucherTypeBtn) continue;

      const isF8 =
        keyAttr === 'F8' ||
        vchAttr === 'SALES' ||
        /\bF8\b/.test(text) ||
        /^Sales$/i.test(text);

      if (isF8) {
        btn.setAttribute('data-sv-sidebar-active', '1');
      } else {
        btn.setAttribute('data-sv-sidebar-inactive', '1');
      }
    }
  }

  private clearHostShellOverrides(): void {
    document.querySelectorAll('[data-sv-hidden-by-sales="1"]').forEach((el) => {
      el.removeAttribute('data-sv-hidden-by-sales');
    });
    document
      .querySelectorAll('[data-sv-sidebar-active], [data-sv-sidebar-inactive]')
      .forEach((el) => {
        el.removeAttribute('data-sv-sidebar-active');
        el.removeAttribute('data-sv-sidebar-inactive');
      });
  }

  private mountIntoWorkspaceCenter(): void {
    this.ensureMount();
    if (!this.rootEl) return;

    this.clearHostShellOverrides();

    let shell = this.findUnifiedVoucherShell();

    // If the unified Anke Cloud OS voucher shell is not currently open/visible (e.g. user pressed F8 from Gateway),
    // open the unified shell cleanly via AnkeAccountingVouchers so the exact Left Sidebar + Top Shortcut Strip appear.
    if (!shell || shell.sidebarEl.offsetParent === null) {
      const w = hostWin();
      if (typeof w.AnkeAccountingVouchers?.open === 'function' && !this.isOpeningHostShell) {
        try {
          this.isOpeningHostShell = true;
          w.AnkeAccountingVouchers.open('PAYMENT');
        } catch {
          // ignore
        } finally {
          this.isOpeningHostShell = false;
        }
        shell = this.findUnifiedVoucherShell();
      }
    }

    if (shell && shell.centerEl) {
      this.mountedInHostShell = true;
      this.activeShellSidebar = shell.sidebarEl;
      this.activeShellTopBar = shell.topBarEl;
      this.activeShellCenter = shell.centerEl;

      // Hide only sibling voucher views inside the central workspace container (never the sidebar or top shortcut strip)
      Array.from(shell.centerEl.children).forEach((child) => {
        if (
          child === this.rootEl ||
          child === shell?.topBarEl ||
          child.tagName === 'SCRIPT' ||
          child.tagName === 'STYLE'
        ) {
          return;
        }
        child.setAttribute('data-sv-hidden-by-sales', '1');
      });

      if (this.rootEl.parentElement !== shell.centerEl) {
        shell.centerEl.appendChild(this.rootEl);
      }
      this.rootEl.className =
        'flex-1 w-full h-full min-h-0 min-w-0 bg-[#FDFBF7] text-[#333333] flex flex-col overflow-hidden relative';
      this.syncLeftSidebarHighlight(shell.sidebarEl);
    } else {
      // Defensive standalone fallback when no host workspace shell exists in DOM
      this.mountedInHostShell = false;
      this.activeShellSidebar = null;
      this.activeShellTopBar = null;
      this.activeShellCenter = null;

      if (this.rootEl.parentElement !== document.body) {
        document.body.appendChild(this.rootEl);
      }
      this.rootEl.className =
        'fixed inset-0 z-[1200] bg-[#FDFBF7] text-[#333333] flex flex-col overflow-hidden';
    }
  }

  private hookHostVoucherControllers(): void {
    const w = hostWin();

    if (w.AnkeAccountingVouchers && typeof w.AnkeAccountingVouchers.open === 'function') {
      const av = w.AnkeAccountingVouchers as unknown as Record<string, unknown>;
      if (!av.__svSalesHooked) {
        const origOpen = w.AnkeAccountingVouchers.open.bind(w.AnkeAccountingVouchers);
        w.AnkeAccountingVouchers.open = (type: string) => {
          if (!this.isOpeningHostShell && this.isOpenFlag) {
            this.close(false);
          }
          return origOpen(type);
        };
        if (typeof w.AnkeAccountingVouchers.close === 'function') {
          const origClose = w.AnkeAccountingVouchers.close.bind(w.AnkeAccountingVouchers);
          w.AnkeAccountingVouchers.close = () => {
            if (!this.isOpeningHostShell && this.isOpenFlag) {
              this.close(false);
            }
            return origClose();
          };
        }
        if (typeof w.AnkeAccountingVouchers.editVoucher === 'function') {
          const origEdit = w.AnkeAccountingVouchers.editVoucher.bind(w.AnkeAccountingVouchers);
          w.AnkeAccountingVouchers.editVoucher = (voucherId: string) => {
            if (this.isSavedSalesVoucherId(voucherId)) {
              return this.openForEdit(voucherId);
            }
            return origEdit(voucherId);
          };
        }
        if (typeof w.AnkeAccountingVouchers.openVoucherForEdit === 'function') {
          const origEdit = w.AnkeAccountingVouchers.openVoucherForEdit.bind(w.AnkeAccountingVouchers);
          w.AnkeAccountingVouchers.openVoucherForEdit = (voucherId: string) => {
            if (this.isSavedSalesVoucherId(voucherId)) {
              return this.openForEdit(voucherId);
            }
            return origEdit(voucherId);
          };
        }
        av.__svSalesHooked = true;
      }
    }

    if (w.AnkeVoucherController && typeof w.AnkeVoucherController.openVoucherScreen === 'function') {
      const vc = w.AnkeVoucherController as unknown as Record<string, unknown>;
      if (!vc.__svSalesHooked) {
        const origOpenScreen = w.AnkeVoucherController.openVoucherScreen.bind(w.AnkeVoucherController);
        w.AnkeVoucherController.openVoucherScreen = (type: string, mode?: string) => {
          if (String(type || '').toUpperCase() === 'SALES') {
            this.open({
              mode:
                String(mode || '').toLowerCase().includes('accounting')
                  ? 'ACCOUNTING_INVOICE'
                  : 'ITEM_INVOICE',
            });
            return;
          }
          if (!this.isOpeningHostShell && this.isOpenFlag) {
            this.close(false);
          }
          return origOpenScreen(type, mode);
        };
        if (typeof w.AnkeVoucherController.editVoucher === 'function') {
          const origEdit = w.AnkeVoucherController.editVoucher.bind(w.AnkeVoucherController);
          w.AnkeVoucherController.editVoucher = (voucherId: string) => {
            if (this.isSavedSalesVoucherId(voucherId)) {
              return this.openForEdit(voucherId);
            }
            return origEdit(voucherId);
          };
        }
        if (typeof w.AnkeVoucherController.openVoucherForEdit === 'function') {
          const origEdit = w.AnkeVoucherController.openVoucherForEdit.bind(w.AnkeVoucherController);
          w.AnkeVoucherController.openVoucherForEdit = (voucherId: string) => {
            if (this.isSavedSalesVoucherId(voucherId)) {
              return this.openForEdit(voucherId);
            }
            return origEdit(voucherId);
          };
        }
        vc.__svSalesHooked = true;
      }
    }

    const winRec = w as unknown as Record<string, unknown>;
    if (typeof w.editVoucher === 'function' && !winRec.__svEditVoucherHooked) {
      const origWinEdit = w.editVoucher.bind(w);
      w.editVoucher = (voucherId: string) => {
        if (this.isSavedSalesVoucherId(voucherId)) {
          return this.openForEdit(voucherId);
        }
        return origWinEdit(voucherId);
      };
      winRec.__svEditVoucherHooked = true;
    }
    if (typeof w.openVoucherForEdit === 'function' && !winRec.__svOpenVoucherEditHooked) {
      const origWinOpenEdit = w.openVoucherForEdit.bind(w);
      w.openVoucherForEdit = (voucherId: string) => {
        if (this.isSavedSalesVoucherId(voucherId)) {
          return this.openForEdit(voucherId);
        }
        return origWinOpenEdit(voucherId);
      };
      winRec.__svOpenVoucherEditHooked = true;
    }
  }

  private findSavedSalesVoucher(voucherId: string): Record<string, unknown> | null {
    const id = String(voucherId || '').trim();
    if (!id) return null;
    const state = readErpState();
    const match = state.vouchers.find((v) => {
      const vId = String(v.id || '').trim();
      const vNo = String(v.number || v.voucherNo || '').trim();
      return vId === id || (vNo !== '' && vNo === id);
    });
    if (!match) return null;
    const t = String(match.type || match.voucherType || '').trim().toUpperCase();
    if (t && t !== 'SALES' && !t.includes('SALE')) return null;
    return match;
  }

  private isSavedSalesVoucherId(voucherId: string): boolean {
    return this.findSavedSalesVoucher(voucherId) !== null;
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

    // Capture-phase click interceptor for F8: Sales shortcut buttons & unified shell sidebar/top-bar controls
    document.addEventListener(
      'click',
      (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;

        // Ignore clicks inside our own sales root (handled internally)
        if (this.rootEl && this.rootEl.contains(target)) return;

        const btn = target.closest(
          '[data-key], [data-action], [data-voucher], #sv-rail-f8, button, [role="button"], a'
        ) as HTMLElement | null;
        if (!btn) return;

        const keyAttr = (btn.getAttribute('data-key') || '').toUpperCase();
        const actionAttr = (btn.getAttribute('data-action') || '').toLowerCase();
        const voucherAttr = (btn.getAttribute('data-voucher') || '').toUpperCase();
        const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();

        // While F8 Sales is open inside the unified shell, route top-bar & left-sidebar clicks cleanly
        if (this.isOpenFlag) {
          const inShellChrome =
            Boolean(this.activeShellSidebar?.contains(btn)) ||
            Boolean(this.activeShellTopBar?.contains(btn)) ||
            this.isTopShortcutStrip(btn.parentElement || btn);

          if (inShellChrome) {
            // Voucher Type switches F4..F10
            if (keyAttr === 'F4' || voucherAttr === 'CONTRA' || (/\bF4\b/.test(text) && /Contra/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F4');
              return;
            }
            if (keyAttr === 'F5' || voucherAttr === 'PAYMENT' || (/\bF5\b/.test(text) && /Payment/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F5');
              return;
            }
            if (keyAttr === 'F6' || voucherAttr === 'RECEIPT' || (/\bF6\b/.test(text) && /Receipt/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F6');
              return;
            }
            if (keyAttr === 'F7' || voucherAttr === 'JOURNAL' || (/\bF7\b/.test(text) && /Journal/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F7');
              return;
            }
            if (keyAttr === 'F8' || voucherAttr === 'SALES' || (/\bF8\b/.test(text) && /Sales/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              return;
            }
            if (keyAttr === 'F9' || voucherAttr === 'PURCHASE' || (/\bF9\b/.test(text) && /Purchase/i.test(text))) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F9');
              return;
            }
            if (keyAttr === 'F10' || /\bF10\b/.test(text)) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.switchToOtherVoucher('F10');
              return;
            }

            // Top Shortcut Strip & Voucher Settings actions
            if (keyAttr === 'F2' || /\bF2\b/.test(text)) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.focusDateField();
              return;
            }
            if (keyAttr === 'CTRL+H' || /\bCtrl\+H\b/i.test(text) || /Change\s*Mode/i.test(text)) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.toggleInvoiceMode();
              return;
            }
            if (keyAttr === 'ALT+C' || /\bAlt\+C\b/i.test(text)) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.handleContextAltC();
              return;
            }
            if (keyAttr === 'CTRL+A' || /\bCtrl\+A\b/i.test(text)) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.saveVoucher();
              return;
            }
            if (
              keyAttr === 'ESCAPE' ||
              keyAttr === 'ESC' ||
              /\bGateway\b/i.test(text) ||
              (/\bEsc\b/i.test(text) && text.length <= 28)
            ) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.close(true);
              return;
            }
          }
          return;
        }

        // Intercept clicks on saved F8: Sales voucher rows / edit actions in Daybook or Ledger reports
        const voucherEl = target.closest(
          '[data-edit-voucher], [data-sales-voucher-id], [data-voucher-id], [data-vch-id]'
        ) as HTMLElement | null;
        if (voucherEl) {
          const isDeleteClick =
            Boolean(target.closest('[data-delete-voucher], [data-action*="delete"], [data-action*="remove"]')) ||
            /^(delete|remove|×|✕|trash)$/i.test(text);
          const isPrintClick =
            Boolean(target.closest('[data-print-voucher], [data-action*="print"]')) ||
            /^print$/i.test(text);
          if (!isDeleteClick && !isPrintClick) {
            const candidateId =
              voucherEl.getAttribute('data-edit-voucher') ||
              voucherEl.getAttribute('data-sales-voucher-id') ||
              voucherEl.getAttribute('data-voucher-id') ||
              voucherEl.getAttribute('data-vch-id') ||
              '';
            if (candidateId && this.isSavedSalesVoucherId(candidateId) && this.isWorkspaceActive()) {
              e.preventDefault();
              e.stopImmediatePropagation();
              this.openForEdit(candidateId);
              return;
            }
          }
        }

        const isF8Button =
          keyAttr === 'F8' ||
          actionAttr === 'f8-sales' ||
          voucherAttr === 'SALES' ||
          /^F8\s*:?\s*Sales$/i.test(text) ||
          (/\bF8\b/.test(text) && /\bSales\b/i.test(text) && text.length <= 28);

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
    const openForEditFn = (voucherId: string) => this.openForEdit(voucherId);
    const api = {
      open: (opts?: OpenSalesVoucherOptions) => this.open(opts),
      openForEdit: openForEditFn,
      openSalesVoucherForEdit: openForEditFn,
      close: () => this.close(true),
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
    hostWin().openSalesVoucherForEdit = openForEditFn;
    // Re-bind once DOMContentLoaded completes in case legacy inline script ran after initial parse
    window.addEventListener('DOMContentLoaded', () => {
      hostWin().AnkeSalesVoucher = api;
      hostWin().openSalesVoucherForEdit = openForEditFn;
      this.hookHostVoucherControllers();
    });
  }

  public openForEdit(voucherId: string): boolean {
    const existing = this.findSavedSalesVoucher(voucherId);
    if (!existing) {
      showToast('Saved Sales voucher not found');
      return false;
    }
    this.open({ voucherId: String(existing.id || voucherId) });
    return true;
  }

  // -------------------------------------------------------------------------
  // Open / Close Lifecycle
  // -------------------------------------------------------------------------

  public open(opts?: OpenSalesVoucherOptions): void {
    this.hookHostVoucherControllers();
    const state = readErpState();

    // Hide legacy sales screen if present
    const legacyEl = document.getElementById('anke-sales-voucher-screen');
    if (legacyEl) legacyEl.classList.add('hidden');

    // Mount strictly inside the Unified Anke Cloud OS Workspace central container
    this.mountIntoWorkspaceCenter();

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
        this.loadVoucherIntoDraft(existing, companyStateCode, state);
      } else {
        this.resetBlankDraft(state, companyStateCode, fy, opts);
      }
    } else {
      this.resetBlankDraft(state, companyStateCode, fy, opts);
      // Crash-Recovery Encrypted Auto-Draft Check (Rule 37)
      const cid = getActiveCompanyId() || String(state.company?.id || 'CMP_10001');
      void recoverAutoDraft<{
        invoiceMode?: SalesInvoiceMode;
        invoiceNo?: string;
        voucherDate?: string;
        partyLedgerId?: string;
        partyQuery?: string;
        placeOfSupplyCode?: string;
        salesLedgerId?: string;
        salesLedgerQuery?: string;
        narration?: string;
        lines?: DraftLineRow[];
        bottomLedgers?: BottomTaxLedgerLine[];
      }>(cid, 'SALES')
        .then((env) => {
          if (!env?.data || !this.isOpenFlag || this.editingVoucherId) return;
          const isStillBlank =
            !this.partyLedgerId &&
            !this.partyQuery.trim() &&
            this.lines.every((l) => !l.description.trim() && l.rate === 0);
          if (!isStillBlank) return;
          const d = env.data;
          if (!d.partyQuery && !(Array.isArray(d.lines) && d.lines.some((l) => l.description || l.rate > 0))) {
            return;
          }
          if (d.invoiceMode) this.invoiceMode = d.invoiceMode;
          if (d.invoiceNo) this.invoiceNo = d.invoiceNo;
          if (d.voucherDate) this.voucherDate = d.voucherDate;
          if (d.partyLedgerId) this.partyLedgerId = d.partyLedgerId;
          if (d.partyQuery) this.partyQuery = d.partyQuery;
          if (d.placeOfSupplyCode) this.placeOfSupplyCode = d.placeOfSupplyCode;
          if (d.salesLedgerId) this.salesLedgerId = d.salesLedgerId;
          if (d.salesLedgerQuery) this.salesLedgerQuery = d.salesLedgerQuery;
          if (d.narration) this.narration = d.narration;
          if (Array.isArray(d.lines) && d.lines.length > 0) this.lines = d.lines;
          if (Array.isArray(d.bottomLedgers)) this.bottomLedgers = d.bottomLedgers;
          this.recalculateBottomLedgers(readErpState());
          this.render();
          showToast('Recovered unsaved Sales voucher draft', 'info');
        })
        .catch(() => {});
    }

    this.isOpenFlag = true;
    this.lookupPanelOpen = true;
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

  private loadVoucherIntoDraft(
    v: Record<string, unknown>,
    fallbackStateCode: string,
    state: ErpState
  ): void {
    this.editingVoucherId = String(v.id || '');
    this.invoiceMode =
      v.invoiceMode === 'ACCOUNTING_INVOICE' ? 'ACCOUNTING_INVOICE' : 'ITEM_INVOICE';
    this.invoiceNo = String(v.number || v.voucherNo || '');
    this.voucherDate = String(v.date || todayIso());

    const rawPartyId = String(v.partyLedgerId || '');
    const rawPartyName = String(v.partyName || '');
    const matchedParty =
      state.ledgers.find((l) => l.id === rawPartyId) ||
      (rawPartyName
        ? state.ledgers.find(
            (l) => String(l.name || '').trim().toLowerCase() === rawPartyName.trim().toLowerCase()
          )
        : undefined);
    this.partyLedgerId = matchedParty?.id || rawPartyId;
    this.partyQuery = matchedParty?.name || rawPartyName;

    this.placeOfSupplyCode = stateCodeFromString(
      String(v.placeOfSupplyCode || v.placeOfSupply || matchedParty?.stateCode || fallbackStateCode)
    );

    const rawSalesId = String(v.salesLedgerId || '');
    const rawSalesName = String(v.salesLedgerName || '');
    const matchedSales =
      state.ledgers.find((l) => l.id === rawSalesId) ||
      (rawSalesName
        ? state.ledgers.find(
            (l) => String(l.name || '').trim().toLowerCase() === rawSalesName.trim().toLowerCase()
          )
        : undefined);
    this.salesLedgerId = matchedSales?.id || rawSalesId;
    this.salesLedgerQuery = matchedSales?.name || rawSalesName;
    this.narration = String(v.narration || '');

    const rawItems = Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : [];
    this.lines =
      rawItems.length > 0
        ? rawItems.map((it) => {
            const unitNorm = normalizeStockUnit(String(it.unit || 'NOS'));
            const enQty = it.enableQuantity !== false && unitNorm !== 'None';
            const enGst = it.enableGst !== false;
            const hsnVal = enGst ? String(it.hsn || '') : '';
            const hasItemId = String(it.itemId || '') !== '';
            return {
              id: this.uid('svl'),
              itemId: String(it.itemId || ''),
              ledgerId: String(it.ledgerId || ''),
              ledgerName: String(it.ledgerName || ''),
              description: String(it.description || it.name || ''),
              hsn: hsnVal,
              hsnEnabled: enGst && (!hasItemId || hsnVal.trim() !== ''),
              enableQuantity: enQty,
              enableGst: enGst,
              qty: enQty ? Number(it.qty) || 1 : 1,
              unit: enQty ? unitNorm : 'None',
              rate: Number(it.rate ?? it.amount ?? 0) || 0,
              discountPct: Number(it.discountPct) || 0,
              gstRate: enGst ? normalizeGstRate(Number(it.gstRate) || 0) : 0,
            };
          })
        : [this.createBlankLine()];

    const rawTax = Array.isArray(v.taxLedgers) ? (v.taxLedgers as BottomTaxLedgerLine[]) : [];
    if (rawTax.length > 0) {
      this.bottomLedgers = rawTax.map((t) => ({
        ...t,
        id: t.id || this.uid('tax'),
        amount: round2(Number(t.amount) || 0),
      }));
      this.bottomLedgersUserModified = true;
    } else {
      // Fallback reconstruction for legacy saved vouchers that stored cgst/sgst/igst/roundOff directly
      const synthesized: BottomTaxLedgerLine[] = [];
      const addLegacyTax = (
        amountVal: unknown,
        role: BottomTaxLedgerLine['role'],
        fallbackName: string,
        autoId: string,
        subType: string
      ) => {
        const amt = round2(Number(amountVal) || 0);
        if (Math.abs(amt) < 0.005) return;
        const matched = state.ledgers.find(
          (l) =>
            (subType && String(l.taxType || '').toUpperCase() === subType) ||
            String(l.name || '').trim().toLowerCase() === fallbackName.toLowerCase()
        );
        synthesized.push({
          id: this.uid('tax'),
          ledgerId: matched?.id || autoId,
          ledgerName: matched?.name || fallbackName,
          role,
          amount: amt,
          autoCalculated: true,
        });
      };
      addLegacyTax(v.cgst, 'OUTPUT_CGST', 'Output CGST', '__AUTO_OUTPUT_CGST__', 'CGST');
      addLegacyTax(v.sgst, 'OUTPUT_SGST', 'Output SGST', '__AUTO_OUTPUT_SGST__', 'SGST');
      addLegacyTax(v.igst, 'OUTPUT_IGST', 'Output IGST', '__AUTO_OUTPUT_IGST__', 'IGST');
      addLegacyTax(v.roundOff, 'ROUND_OFF', 'Round Off', '__AUTO_ROUND_OFF__', '');
      this.bottomLedgers = synthesized;
      this.bottomLedgersUserModified = synthesized.length > 0;
    }
  }

  public close(closeHostShell = false): void {
    this.isOpenFlag = false;
    this.acceptPromptOpen = false;
    this.printModalOpen = false;
    this.ledgerModalMode = null;
    this.stockModalMode = null;
    this.lookupPanelOpen = false;

    this.clearHostShellOverrides();

    if (this.rootEl) {
      this.rootEl.classList.add('hidden');
    }

    const wasInHostShell = this.mountedInHostShell;
    this.mountedInHostShell = false;
    this.activeShellSidebar = null;
    this.activeShellTopBar = null;
    this.activeShellCenter = null;

    if (closeHostShell && wasInHostShell) {
      const w = hostWin();
      try {
        this.isOpeningHostShell = true;
        if (w.AnkeAccountingVouchers?.isOpen?.()) {
          w.AnkeAccountingVouchers.close?.();
        }
        if (w.AnkeVoucherController?.isOpen?.()) {
          w.AnkeVoucherController.close?.();
        }
      } catch {
        // ignore
      } finally {
        this.isOpeningHostShell = false;
      }
    }
  }

  private clearDraft(): void {
    const state = readErpState();
    const companyStateCode = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const fy = state.company?.fy || '26-27';
    this.editingVoucherId = null;
    this.acceptPromptOpen = false;
    this.bottomLedgersUserModified = false;
    this.resetBlankDraft(state, companyStateCode, fy, { mode: this.invoiceMode, date: this.voucherDate });
    this.lookupPanelOpen = true;
    this.activeLookup = { kind: 'PARTY', rowIndex: -1, query: '', highlightIndex: 0 };
    this.clearSalesAutoDraft();
    this.recalculateBottomLedgers(state);
    this.render();
    this.focusField('#svm-party-input');
    showToast('Sales voucher cleared', 'info');
  }

  private focusDateField(): void {
    this.closeRightPanel();
    window.requestAnimationFrame(() => {
      const el = this.rootEl?.querySelector<HTMLInputElement>('#svm-date-input');
      if (el) {
        el.focus();
        try {
          (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
        } catch {
          // ignore if browser blocks showPicker
        }
      }
    });
  }

  private switchToOtherVoucher(key: 'F4' | 'F5' | 'F6' | 'F7' | 'F9' | 'F10'): void {
    this.close(false);
    const w = hostWin();
    const map: Record<string, string> = {
      F4: 'CONTRA',
      F5: 'PAYMENT',
      F6: 'RECEIPT',
      F7: 'JOURNAL',
      F9: 'PURCHASE',
    };
    if ((key === 'F4' || key === 'F5' || key === 'F6' || key === 'F7') && typeof w.AnkeAccountingVouchers?.open === 'function') {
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
        g.includes('cash') ||
        g.includes('bank')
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

  private getSelectionOptions(state: ErpState): {
    title: string;
    subtitle: string;
    createLabel: string;
    options: SelectionOption[];
  } {
    const q = String(this.activeLookup.query || '').trim().toLowerCase();
    const kind = this.activeLookup.kind;
    const rowIdx = this.activeLookup.rowIndex;

    if (kind === 'STOCK_ITEM') {
      const filtered = state.inventory.filter((it) => {
        if (!q) return true;
        return (
          it.name.toLowerCase().includes(q) ||
          it.hsn.toLowerCase().includes(q) ||
          it.unit.toLowerCase().includes(q)
        );
      });

      const options: SelectionOption[] = [];
      const hasFilledRowAbove = this.lines.some(
        (ln, i) => i !== rowIdx && (ln.description.trim() !== '' || ln.rate > 0)
      );
      if (!q && (rowIdx > 0 || hasFilledRowAbove)) {
        options.push({
          id: '__END_OF_LIST__',
          label: '♦ End of List',
          subtitle: 'Jump to Tax Ledgers / Narration [Enter]',
          rightText: 'Next ↵',
          isEndOfList: true,
          entityType: 'STOCK_ITEM',
        });
      }

      for (const it of filtered) {
        const unitLabel = it.enableQuantity ? it.unit : 'None';
        const gstLabel = it.enableGst ? `GST ${it.gstRate}%` : 'Exempt (0%)';
        const hsnPart = it.enableGst && it.hsn ? ` · HSN ${it.hsn}` : '';
        options.push({
          id: it.id,
          label: it.name,
          subtitle: `Unit: ${unitLabel} · ${gstLabel}${hsnPart}`,
          rightText: it.enableQuantity ? `Qty: ${it.qty} ${it.unit}` : 'Service / No Qty',
          badge: it.enableGst ? `${it.gstRate}%` : '0%',
          entityType: 'STOCK_ITEM',
        });
      }

      return {
        title: 'List of Stock Items',
        subtitle: 'Stock Name · Unit · GST% · Stock Qty',
        createLabel: 'Alt+C: Create Stock Item',
        options,
      };
    }

    let pool: LedgerRecord[] = [];
    const title = 'List of Ledger Accounts';
    let subtitle = 'Filter by name or press Alt+C to create';

    if (kind === 'PARTY') {
      pool = this.getPartyLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      subtitle = 'Sundry Debtors · Cash · Bank Accounts';
    } else if (kind === 'SALES_LEDGER') {
      pool = this.getSalesAccountLedgers(state);
      subtitle = 'Filtered: Sales Accounts';
    } else if (kind === 'INCOME_LEDGER') {
      pool = this.getIncomeLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      subtitle = 'Sales · Direct & Indirect Incomes';
    } else {
      pool = this.getTaxAndAdditionalLedgers(state);
      if (pool.length === 0) pool = state.ledgers;
      subtitle = 'Duties & Taxes · Direct/Indirect Incomes & Expenses';
    }

    const filtered = pool.filter((l) => {
      if (!q) return true;
      return (
        String(l.name || '').toLowerCase().includes(q) ||
        String(l.group || '').toLowerCase().includes(q) ||
        String(l.gstin || '').toLowerCase().includes(q)
      );
    });

    const options: SelectionOption[] = [];
    if (kind === 'INCOME_LEDGER') {
      const hasFilledRowAbove = this.lines.some(
        (ln, i) => i !== rowIdx && (ln.description.trim() !== '' || ln.rate > 0)
      );
      if (!q && (rowIdx > 0 || hasFilledRowAbove)) {
        options.push({
          id: '__END_OF_LIST__',
          label: '♦ End of List',
          subtitle: 'Jump to Tax Ledgers / Narration [Enter]',
          rightText: 'Next ↵',
          isEndOfList: true,
          entityType: 'LEDGER',
        });
      }
    } else if (kind === 'TAX_LEDGER' && !q) {
      options.push({
        id: '__END_OF_LIST__',
        label: '♦ End of List',
        subtitle: 'Jump to Narration [Enter]',
        rightText: 'Next ↵',
        isEndOfList: true,
        entityType: 'LEDGER',
      });
    }

    for (const l of filtered) {
      const bal = computeLedgerClosingBalance(state, l);
      const ledgerGstRate = typeof l.taxRate === 'number' ? normalizeGstRate(l.taxRate) : 0;
      const ledgerSubtitle =
        kind === 'INCOME_LEDGER'
          ? `${l.group} · ${ledgerGstRate > 0 ? `GST ${ledgerGstRate}%` : 'Exempt (0%)'}`
          : l.gstin
            ? `${l.group} · ${l.gstin}`
            : l.group;
      options.push({
        id: l.id,
        label: l.name,
        subtitle: ledgerSubtitle,
        rightText: `₹${formatINR(bal.amount)} ${bal.side}`,
        badge: kind === 'INCOME_LEDGER' ? `${ledgerGstRate}%` : undefined,
        entityType: 'LEDGER',
      });
    }

    // Ensure standard GST & Round Off ledgers are always selectable in the Bottom Tax Ledger list
    if (kind === 'TAX_LEDGER') {
      const systemDefaults: Array<{ id: string; name: string; group: string; pattern: RegExp }> = [
        { id: '__AUTO_OUTPUT_CGST__', name: 'Output CGST', group: 'Duties & Taxes', pattern: /output\s*cgst|^cgst$/i },
        { id: '__AUTO_OUTPUT_SGST__', name: 'Output SGST', group: 'Duties & Taxes', pattern: /output\s*sgst|^sgst$/i },
        { id: '__AUTO_OUTPUT_IGST__', name: 'Output IGST', group: 'Duties & Taxes', pattern: /output\s*igst|^igst$/i },
        { id: '__AUTO_ROUND_OFF__', name: 'Round Off', group: 'Indirect Expenses', pattern: /round\s*off/i },
      ];
      for (const def of systemDefaults) {
        const existsInState = state.ledgers.some((l) => def.pattern.test(String(l.name || '').trim()));
        if (existsInState) continue;
        if (q && !def.name.toLowerCase().includes(q) && !def.group.toLowerCase().includes(q)) continue;
        options.push({
          id: def.id,
          label: def.name,
          subtitle: `${def.group} · Auto-create on save`,
          rightText: 'Auto',
          entityType: 'LEDGER',
        });
      }
    }

    return {
      title,
      subtitle,
      createLabel: 'Alt+C: Create Ledger',
      options,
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
          : activeLines.some((l) => l.enableGst && (l.hsnEnabled || l.hsn.trim() !== ''));
      return { showHsnColumn: anyGstOrHsn, showQtyUnitColumns: false };
    }

    // Item Invoice Mode: Dynamically hide HSN/SAC when no items have Enable GST = Yes (with HSN),
    // and hide Qty & Unit columns when no items have Enable Quantity = Yes (and Unit != None).
    if (activeLines.length > 0) {
      const showHsnColumn = activeLines.some((l) => l.enableGst && l.hsnEnabled);
      const showQtyUnitColumns = activeLines.some(
        (l) => l.enableQuantity && normalizeStockUnit(l.unit) !== 'None'
      );
      return { showHsnColumn, showQtyUnitColumns };
    }

    // Before any item is selected, reflect configured inventory masters (default visible if none yet)
    if (state.inventory.length > 0) {
      const anyInvHsn = state.inventory.some((i) => i.enableGst && i.hsn.trim() !== '');
      const anyInvQty = state.inventory.some(
        (i) => i.enableQuantity && normalizeStockUnit(i.unit) !== 'None'
      );
      return { showHsnColumn: anyInvHsn, showQtyUnitColumns: anyInvQty };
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

    const anyLineGstEnabled = this.lines.some(
      (l) =>
        (l.description.trim() !== '' || l.rate > 0 || l.itemId !== '' || l.ledgerId !== '') &&
        l.enableGst &&
        normalizeGstRate(l.gstRate) > 0
    );

    const hasTaxLedgerAmt = activeBottom.some(
      (b) =>
        (b.role === 'OUTPUT_CGST' || b.role === 'OUTPUT_SGST' || b.role === 'OUTPUT_IGST') &&
        Math.abs(b.amount) >= 0.005
    );

    const documentTitle: SalesDocumentTitle =
      anyLineGstEnabled || baseTotals.hasGstApplied || hasTaxLedgerAmt
        ? 'TAX INVOICE'
        : 'BILL OF SUPPLY';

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

    const activeLines = this.lines.filter(
      (l) => l.description.trim() !== '' || l.rate > 0 || l.itemId !== '' || l.ledgerId !== ''
    );
    const anyItemGstEnabled = activeLines.some((l) => l.enableGst);

    // If NO items in the current voucher have Enable GST = Yes, omit GST tax ledger rows completely
    if (!anyItemGstEnabled) {
      const additionalRows = this.bottomLedgers.filter((r) => r.role === 'ADDITIONAL');
      const manualRoundOff = this.bottomLedgers.find((r) => !r.autoCalculated && r.role === 'ROUND_OFF');
      const nextRows: BottomTaxLedgerLine[] = [...additionalRows];
      if (manualRoundOff) {
        nextRows.push(manualRoundOff);
      } else {
        const preRoundSum = round2(
          base.taxableSubtotal + nextRows.reduce((s, r) => s + round2(Number(r.amount) || 0), 0)
        );
        const diff = round2(Math.round(preRoundSum) - preRoundSum);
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
      }
      this.bottomLedgers = nextRows;
      return;
    }

    if (!this.bottomLedgersUserModified) {
      // Preserve any user-added ADDITIONAL rows (Freight, Packing, Discount) and manually overridden rows
      const manualTaxOverrides = this.bottomLedgers.filter(
        (r) =>
          !r.autoCalculated &&
          (r.role === 'OUTPUT_CGST' || r.role === 'OUTPUT_SGST' || r.role === 'OUTPUT_IGST')
      );
      const manualRoundOff = this.bottomLedgers.find(
        (r) => !r.autoCalculated && r.role === 'ROUND_OFF'
      );
      const additionalRows = this.bottomLedgers.filter((r) => r.role === 'ADDITIONAL');

      const nextRows: BottomTaxLedgerLine[] = [];

      if (supplyType === 'INTRA_STATE') {
        const manualCgst = manualTaxOverrides.find((r) => r.role === 'OUTPUT_CGST');
        const manualSgst = manualTaxOverrides.find((r) => r.role === 'OUTPUT_SGST');
        if (manualCgst) {
          nextRows.push(manualCgst);
        } else if (base.cgstTotal > 0) {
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
        if (manualSgst) {
          nextRows.push(manualSgst);
        } else if (base.sgstTotal > 0) {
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
      } else {
        const manualIgst = manualTaxOverrides.find((r) => r.role === 'OUTPUT_IGST');
        if (manualIgst) {
          nextRows.push(manualIgst);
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
      }

      // Append user-added additional ledgers (Freight, Packing, Discount, etc.) before Round Off
      for (const addRow of additionalRows) {
        nextRows.push(addRow);
      }

      if (manualRoundOff) {
        nextRows.push(manualRoundOff);
      } else {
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
      }

      this.bottomLedgers = nextRows;
    } else {
      // Update any autoCalculated tax rows in place, then refresh auto Round Off if present
      const updated = this.bottomLedgers.map((r) => {
        if (!r.autoCalculated) return r;
        if (r.role === 'OUTPUT_CGST') return { ...r, amount: supplyType === 'INTRA_STATE' ? base.cgstTotal : 0 };
        if (r.role === 'OUTPUT_SGST') return { ...r, amount: supplyType === 'INTRA_STATE' ? base.sgstTotal : 0 };
        if (r.role === 'OUTPUT_IGST') return { ...r, amount: supplyType === 'INTER_STATE' ? base.igstTotal : 0 };
        return r;
      });

      const autoRoundIdx = updated.findIndex((r) => r.autoCalculated && r.role === 'ROUND_OFF');
      if (autoRoundIdx >= 0) {
        const preRoundSum = round2(
          base.taxableSubtotal +
            updated.reduce((s, r, i) => (i === autoRoundIdx ? s : s + round2(Number(r.amount) || 0)), 0)
        );
        const diff = round2(Math.round(preRoundSum) - preRoundSum);
        updated[autoRoundIdx] = { ...updated[autoRoundIdx], amount: diff };
      }

      this.bottomLedgers = updated;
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
    const blank = this.createBlankLine();
    if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
      blank.enableQuantity = false;
      blank.unit = 'None';
    }
    this.lines = [blank];
    this.recalculateBottomLedgers(state);
    this.render();
    showToast(
      this.invoiceMode === 'ITEM_INVOICE'
        ? 'Switched to Item Invoice Mode [Ctrl+H]'
        : 'Switched to Accounting Invoice Mode [Ctrl+H]'
    );
    if (this.partyLedgerId) {
      this.focusField('[data-sv-row="0"][data-sv-col="desc"]');
    } else {
      this.focusField('#svm-party-input');
    }
  }

  private selectOption(optionId: string): void {
    const state = readErpState();
    const { kind, rowIndex } = this.activeLookup;

    if (optionId === '__END_OF_LIST__') {
      if (kind === 'STOCK_ITEM' || kind === 'INCOME_LEDGER') {
        if (this.bottomLedgers.length > 0) {
          this.focusField('[data-sv-tax-row="0"][data-sv-tax-col="ledger"]');
        } else {
          this.closeRightPanel();
          this.focusField('#svm-narration');
        }
      } else {
        this.closeRightPanel();
        this.focusField('#svm-narration');
      }
      return;
    }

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
      this.lookupPanelOpen = false;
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
      const itemQtyEnabled = item.enableQuantity && normalizeStockUnit(item.unit) !== 'None';
      const itemHsnEnabled = item.enableGst && item.hsn.trim() !== '';

      row.itemId = item.id;
      row.description = item.name;
      row.enableQuantity = itemQtyEnabled;
      row.unit = itemQtyEnabled ? item.unit : 'None';
      row.enableGst = item.enableGst;
      row.hsn = item.enableGst ? item.hsn : '';
      row.hsnEnabled = itemHsnEnabled;
      row.gstRate = item.enableGst ? item.gstRate : 0;
      row.rate = item.rate || row.rate;
      if (!row.enableQuantity) row.qty = 1;

      this.lookupPanelOpen = false;
      this.recalculateBottomLedgers(state);
      const colVis = this.computeDynamicColumnVisibility(state);
      this.render();

      // Accounting entry sequence: Item Name -> HSN/SAC (if Enable GST = Yes & non-blank HSN) -> Qty (if Enable Quantity = Yes) -> Rate
      let nextCol: 'hsn' | 'qty' | 'rate' = 'rate';
      if (row.hsnEnabled && colVis.showHsnColumn) {
        nextCol = 'hsn';
      } else if (row.enableQuantity && normalizeStockUnit(row.unit) !== 'None' && colVis.showQtyUnitColumns) {
        nextCol = 'qty';
      }
      this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${nextCol}"]`);
      return;
    }

    if (kind === 'INCOME_LEDGER') {
      const ledger = state.ledgers.find((l) => l.id === optionId);
      const row = this.lines[rowIndex];
      if (!ledger || !row) return;
      const rateFromLedger =
        typeof ledger.taxRate === 'number' ? normalizeGstRate(ledger.taxRate) : 0;
      const gstOn = rateFromLedger > 0;

      row.ledgerId = ledger.id;
      row.ledgerName = ledger.name;
      row.description = ledger.name;
      row.enableQuantity = false;
      row.unit = 'None';
      row.qty = 1;
      row.enableGst = gstOn;
      row.hsnEnabled = gstOn;
      row.gstRate = gstOn ? rateFromLedger : 0;
      if (!gstOn) row.hsn = '';

      this.lookupPanelOpen = false;
      this.recalculateBottomLedgers(state);
      const colVis = this.computeDynamicColumnVisibility(state);
      this.render();
      const nextCol = row.enableGst && colVis.showHsnColumn ? 'hsn' : 'rate';
      this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${nextCol}"]`);
      return;
    }

    if (kind === 'TAX_LEDGER') {
      const tRow = this.bottomLedgers[rowIndex];
      if (!tRow) return;

      const virtualMap: Record<string, { name: string; role: BottomTaxLedgerLine['role'] }> = {
        __AUTO_OUTPUT_CGST__: { name: 'Output CGST', role: 'OUTPUT_CGST' },
        __AUTO_OUTPUT_SGST__: { name: 'Output SGST', role: 'OUTPUT_SGST' },
        __AUTO_OUTPUT_IGST__: { name: 'Output IGST', role: 'OUTPUT_IGST' },
        __AUTO_ROUND_OFF__: { name: 'Round Off', role: 'ROUND_OFF' },
      };

      const ledger = state.ledgers.find((l) => l.id === optionId);
      const virtual = virtualMap[optionId];
      if (!ledger && !virtual) return;

      tRow.ledgerId = ledger ? ledger.id : optionId;
      tRow.ledgerName = ledger ? ledger.name : virtual.name;

      const lower = tRow.ledgerName.toLowerCase();
      if (lower.includes('cgst')) tRow.role = 'OUTPUT_CGST';
      else if (lower.includes('sgst')) tRow.role = 'OUTPUT_SGST';
      else if (lower.includes('igst')) tRow.role = 'OUTPUT_IGST';
      else if (lower.includes('round')) tRow.role = 'ROUND_OFF';
      else tRow.role = 'ADDITIONAL';

      // Auto-fill calculated tax or round-off amount when a GST / Round Off ledger is selected
      const compState = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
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

      if (tRow.role === 'OUTPUT_CGST') {
        tRow.amount = base.cgstTotal;
        tRow.autoCalculated = true;
      } else if (tRow.role === 'OUTPUT_SGST') {
        tRow.amount = base.sgstTotal;
        tRow.autoCalculated = true;
      } else if (tRow.role === 'OUTPUT_IGST') {
        tRow.amount = base.igstTotal;
        tRow.autoCalculated = true;
      } else if (tRow.role === 'ROUND_OFF') {
        const preRound = round2(
          base.taxableSubtotal +
            this.bottomLedgers.reduce((s, r, i) => (i === rowIndex ? s : s + round2(Number(r.amount) || 0)), 0)
        );
        tRow.amount = round2(Math.round(preRound) - preRound);
        tRow.autoCalculated = true;
      } else {
        tRow.autoCalculated = false;
      }

      this.lookupPanelOpen = false;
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

  private materializeAutoTaxLedgerForAlter(state: ErpState, rowIndex: number): LedgerRecord | null {
    const row = this.bottomLedgers[rowIndex];
    if (!row) return null;
    let ledger: LedgerRecord | null = null;
    if (row.ledgerId === '__AUTO_OUTPUT_CGST__') {
      ledger = ensureSystemDutyLedger(state, 'Output CGST', 'Duties & Taxes', 'CGST');
    } else if (row.ledgerId === '__AUTO_OUTPUT_SGST__') {
      ledger = ensureSystemDutyLedger(state, 'Output SGST', 'Duties & Taxes', 'SGST');
    } else if (row.ledgerId === '__AUTO_OUTPUT_IGST__') {
      ledger = ensureSystemDutyLedger(state, 'Output IGST', 'Duties & Taxes', 'IGST');
    } else if (row.ledgerId === '__AUTO_ROUND_OFF__') {
      ledger = ensureSystemDutyLedger(state, 'Round Off', 'Indirect Expenses', '');
    } else if (row.ledgerId) {
      ledger = state.ledgers.find((l) => l.id === row.ledgerId) || null;
    } else if (row.ledgerName.trim()) {
      const q = row.ledgerName.trim().toLowerCase();
      ledger = state.ledgers.find((l) => String(l.name || '').trim().toLowerCase() === q) || null;
    }
    if (ledger) {
      row.ledgerId = ledger.id;
      row.ledgerName = ledger.name;
    }
    return ledger;
  }

  private openAlterByTarget(kind: LookupKind, rowIndex: number): void {
    const state = readErpState();
    if (kind === 'STOCK_ITEM') {
      const row = this.lines[rowIndex];
      if (row?.itemId) {
        this.openStockItemModal(row.itemId, rowIndex);
        return;
      }
      if (row?.description.trim()) {
        const matched = state.inventory.find(
          (i) => i.name.trim().toLowerCase() === row.description.trim().toLowerCase()
        );
        if (matched) {
          row.itemId = matched.id;
          this.openStockItemModal(matched.id, rowIndex);
          return;
        }
      }
      showToast('Select a Stock Item first or press Alt+C to create one');
      return;
    }

    if (kind === 'TAX_LEDGER') {
      const taxLedger = this.materializeAutoTaxLedgerForAlter(state, rowIndex);
      if (taxLedger) {
        this.openLedgerModal(taxLedger.id, taxLedger.group, 'TAX_LEDGER', rowIndex);
        return;
      }
      showToast('Select a Tax / Additional Ledger first or press Alt+C to create one');
      return;
    }

    let targetLedgerId = '';
    if (kind === 'PARTY') targetLedgerId = this.partyLedgerId;
    else if (kind === 'SALES_LEDGER') targetLedgerId = this.salesLedgerId;
    else if (kind === 'INCOME_LEDGER') targetLedgerId = this.lines[rowIndex]?.ledgerId || '';

    if (targetLedgerId) {
      const found = state.ledgers.find((l) => l.id === targetLedgerId);
      if (found) {
        this.openLedgerModal(found.id, found.group, kind, rowIndex);
        return;
      }
    }
    showToast('Select a Ledger first or press Alt+C to create one');
  }

  private openAlterForCurrentContext(): void {
    const state = readErpState();
    const active = document.activeElement as HTMLElement | null;

    // 1. Resolve live context directly from the currently focused field first
    let kind: LookupKind = this.activeLookup.kind;
    let rowIndex: number = this.activeLookup.rowIndex;

    if (active && this.rootEl?.contains(active)) {
      if (active.id === 'svm-party-input') {
        kind = 'PARTY';
        rowIndex = -1;
      } else if (active.id === 'svm-sales-input') {
        kind = 'SALES_LEDGER';
        rowIndex = -1;
      } else if (active.hasAttribute('data-sv-row')) {
        kind = this.invoiceMode === 'ITEM_INVOICE' ? 'STOCK_ITEM' : 'INCOME_LEDGER';
        rowIndex = parseInt(active.getAttribute('data-sv-row') || '0', 10);
      } else if (active.hasAttribute('data-sv-tax-row')) {
        kind = 'TAX_LEDGER';
        rowIndex = parseInt(active.getAttribute('data-sv-tax-row') || '0', 10);
      }
    }

    const useRightListHighlight =
      this.lookupPanelOpen &&
      this.activeLookup.kind === kind &&
      this.activeLookup.rowIndex === rowIndex;
    const highlightIndex = useRightListHighlight ? this.activeLookup.highlightIndex : -1;

    if (kind === 'STOCK_ITEM') {
      const row = this.lines[rowIndex];
      if (useRightListHighlight) {
        const opts = this.getSelectionOptions(state).options;
        const picked = opts[highlightIndex];
        if (picked && !picked.isEndOfList && (!row?.itemId || picked.id !== row.itemId)) {
          this.openStockItemModal(picked.id, rowIndex);
          return;
        }
      }
      if (row?.itemId) {
        this.openStockItemModal(row.itemId, rowIndex);
        return;
      }
      const opts = this.getSelectionOptions(state).options;
      const picked = opts[Math.max(0, highlightIndex)];
      if (picked && !picked.isEndOfList) this.openStockItemModal(picked.id, rowIndex);
      else showToast('Select a Stock Item to alter with Ctrl+Enter');
      return;
    }

    if (kind === 'TAX_LEDGER') {
      const row = this.bottomLedgers[rowIndex];
      if (useRightListHighlight) {
        const opts = this.getSelectionOptions(state).options;
        const picked = opts[highlightIndex];
        if (picked && !picked.isEndOfList && picked.id !== row?.ledgerId) {
          const found = state.ledgers.find((l) => l.id === picked.id);
          if (found) {
            this.openLedgerModal(found.id, found.group, kind, rowIndex);
            return;
          }
        }
      }
      const taxLedger = this.materializeAutoTaxLedgerForAlter(state, rowIndex);
      if (taxLedger) {
        this.openLedgerModal(taxLedger.id, taxLedger.group, kind, rowIndex);
        return;
      }
    }

    let targetLedgerId = '';
    if (kind === 'PARTY') targetLedgerId = this.partyLedgerId;
    else if (kind === 'SALES_LEDGER') targetLedgerId = this.salesLedgerId;
    else if (kind === 'INCOME_LEDGER') targetLedgerId = this.lines[rowIndex]?.ledgerId || '';

    // If right-hand selection list is open and user highlighted a specific ledger row, allow altering it directly
    if (useRightListHighlight) {
      const opts = this.getSelectionOptions(state).options;
      const picked = opts[highlightIndex];
      if (picked && !picked.isEndOfList && (!targetLedgerId || picked.id !== targetLedgerId)) {
        const found = state.ledgers.find((l) => l.id === picked.id);
        if (found) {
          this.openLedgerModal(found.id, found.group, kind, rowIndex);
          return;
        }
      }
    }

    if (targetLedgerId && !targetLedgerId.startsWith('__AUTO_')) {
      const found = state.ledgers.find((l) => l.id === targetLedgerId);
      if (found) {
        this.openLedgerModal(found.id, found.group, kind, rowIndex);
        return;
      }
    }

    const opts = this.getSelectionOptions(state).options;
    const picked = opts[Math.max(0, highlightIndex)];
    if (picked && !picked.isEndOfList) {
      const found = state.ledgers.find((l) => l.id === picked.id);
      if (found) {
        this.openLedgerModal(found.id, found.group, kind, rowIndex);
        return;
      }
    }

    showToast('Focus Party, Sales Ledger, Stock Item, or Tax Ledger and press Ctrl+Enter to alter');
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

  private restoreFocusAfterMasterModal(target: LookupKind, rowIndex: number): void {
    if (target === 'PARTY') {
      this.focusField('#svm-party-input');
    } else if (target === 'SALES_LEDGER') {
      this.focusField('#svm-sales-input');
    } else if (target === 'TAX_LEDGER') {
      this.focusField(`[data-sv-tax-row="${Math.max(0, rowIndex)}"][data-sv-tax-col="ledger"]`);
    } else {
      this.focusField(`[data-sv-row="${Math.max(0, rowIndex)}"][data-sv-col="desc"]`);
    }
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

    // Propagate altered ledger master immediately to active voucher header, rows, and bottom tax ledgers
    if (this.partyLedgerId === savedId) {
      this.partyQuery = name;
      if (this.placeOfSupplyCode !== stateCode) {
        this.placeOfSupplyCode = stateCode;
        this.bottomLedgersUserModified = false;
      }
    }
    if (this.salesLedgerId === savedId) {
      this.salesLedgerQuery = name;
    }
    for (const ln of this.lines) {
      if (ln.ledgerId === savedId) {
        ln.ledgerName = name;
        ln.description = name;
        if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
          ln.gstRate = taxRate;
          ln.enableGst = taxRate > 0;
          ln.hsnEnabled = taxRate > 0;
          if (!ln.enableGst) ln.hsn = '';
        }
      }
    }
    for (const b of this.bottomLedgers) {
      if (b.ledgerId === savedId) {
        b.ledgerName = name;
        const lower = name.toLowerCase();
        if (lower.includes('cgst')) b.role = 'OUTPUT_CGST';
        else if (lower.includes('sgst') || lower.includes('utgst')) b.role = 'OUTPUT_SGST';
        else if (lower.includes('igst')) b.role = 'OUTPUT_IGST';
        else if (lower.includes('round')) b.role = 'ROUND_OFF';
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
      this.restoreFocusAfterMasterModal(callbackTarget, rowIndex);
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
    const prevMaster = editingId ? state.inventory.find((i) => i.id === editingId) : null;
    const prevMasterRate = prevMaster ? round2(prevMaster.rate) : null;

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

    // Propagate altered Stock Item master rules & default rate to any open voucher rows using this item
    for (const ln of this.lines) {
      if (ln.itemId === normalized.id) {
        const qtyOn = normalized.enableQuantity && normalizeStockUnit(normalized.unit) !== 'None';
        ln.description = normalized.name;
        ln.enableQuantity = qtyOn;
        ln.unit = qtyOn ? normalized.unit : 'None';
        ln.enableGst = normalized.enableGst;
        ln.hsn = normalized.enableGst ? normalized.hsn : '';
        ln.hsnEnabled = normalized.enableGst && normalized.hsn.trim() !== '';
        ln.gstRate = normalized.enableGst ? normalized.gstRate : 0;
        if (!ln.enableQuantity) ln.qty = 1;
        if (ln.rate === 0 || (prevMasterRate !== null && round2(ln.rate) === prevMasterRate)) {
          ln.rate = normalized.rate;
        }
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
      this.restoreFocusAfterMasterModal('STOCK_ITEM', rowIndex);
    }
    showToast(editingId ? `Stock Item "${normalized.name}" altered & synced` : `Stock Item "${normalized.name}" created & synced`);
  }

  public openPrintPreview(): void {
    this.printModalOpen = true;
    this.render();
  }

  public saveVoucher(): boolean {
    const state = readErpState();

    // 1. Financial Year (1 April – 31 March) & Lock Date Guard (Rules 12 & 28)
    const fyCheck = validateDateWithinFinancialYear(this.voucherDate, state.company);
    if (!fyCheck.valid) {
      showToast(fyCheck.reason || 'Voucher date is outside the active Financial Year', 'error');
      this.focusField('#svm-date-input');
      return false;
    }

    const party = state.ledgers.find((l) => l.id === this.partyLedgerId);
    if (!party) {
      showToast('Select a valid Party A/c Name before saving', 'warning');
      this.focusField('#svm-party-input');
      return false;
    }

    const salesLedger = state.ledgers.find((l) => l.id === this.salesLedgerId);
    if (this.invoiceMode === 'ITEM_INVOICE' && !salesLedger) {
      showToast('Select or create (Alt+C) a Sales Ledger before saving', 'warning');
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

    // Materialize any __AUTO_* or typed bottom tax / additional ledgers into state.ledgers cleanly
    const resolvedBottom: BottomTaxLedgerLine[] = [];
    for (const row of this.bottomLedgers) {
      if (Math.abs(round2(row.amount)) < 0.005) continue;
      let ledgerId = row.ledgerId;
      let ledgerName = row.ledgerName.trim();

      if (ledgerId === '__AUTO_OUTPUT_CGST__') {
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
      } else if (!ledgerId) {
        if (!ledgerName) continue;
        const matched = state.ledgers.find(
          (l) => String(l.name || '').trim().toLowerCase() === ledgerName.toLowerCase()
        );
        if (matched) {
          ledgerId = matched.id;
          ledgerName = matched.name;
        } else {
          const fallbackGroup =
            row.role === 'OUTPUT_CGST' || row.role === 'OUTPUT_SGST' || row.role === 'OUTPUT_IGST'
              ? 'Duties & Taxes'
              : row.role === 'ROUND_OFF' || row.amount < 0
                ? 'Indirect Expenses'
                : 'Indirect Incomes';
          const taxSub =
            row.role === 'OUTPUT_CGST'
              ? 'CGST'
              : row.role === 'OUTPUT_SGST'
                ? 'SGST'
                : row.role === 'OUTPUT_IGST'
                  ? 'IGST'
                  : '';
          const created = ensureSystemDutyLedger(state, ledgerName, fallbackGroup, taxSub);
          ledgerId = created.id;
          ledgerName = created.name;
        }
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

    // 2. Strict Double-Entry & 1-Paisa Reconciliation Guard (Rules 4 & 39)
    const enginePostings: AnkePostingEntry[] = postings.entries.map((e) => ({
      ledgerId: e.ledgerId,
      ledgerName: e.ledgerName,
      side: e.type === 'Dr' ? 'Dr' : 'Cr',
      amount: e.amount,
    }));
    const deValidation = validateDoubleEntry(enginePostings);
    if (!postings.isBalanced || !deValidation.valid) {
      showToast(
        deValidation.errors[0] ||
          'Double-Entry validation failed: Total Debit must equal Total Credit',
        'error'
      );
      return false;
    }

    // 3. Non-blocking Negative Cash / Stock Warnings (Rule 14)
    const negWarnings = checkNegativeCashAndStockWarnings(ankeAccountingEngine, {
      entries: enginePostings,
      outwardItems:
        this.invoiceMode === 'ITEM_INVOICE'
          ? totals.lines
              .filter((l) => l.itemId && l.enableQuantity && l.qty > 0)
              .map((l) => ({ itemId: l.itemId, itemName: l.description, qty: l.qty }))
          : [],
    });
    if (negWarnings.length > 0) {
      showToast(negWarnings[0].message, 'warning');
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

    const existingVoucher = this.editingVoucherId
      ? state.vouchers.find((v) => String(v.id || '') === this.editingVoucherId)
      : null;
    const nowIso = new Date().toISOString();
    const wasEditing = Boolean(this.editingVoucherId);
    const voucherId = this.editingVoucherId || this.uid('vch-sales');
    const safeInvoiceNo = sanitizeTextInput(
      this.invoiceNo.trim() ||
        getNextSalesInvoiceNumber(state.vouchers as Array<{ type?: string; number?: string }>),
      64
    );
    const safeNarration = sanitizeTextInput(this.narration, 500);
    const voucherPayload: Record<string, unknown> = {
      id: voucherId,
      type: 'SALES',
      voucherType: 'Sales',
      number: safeInvoiceNo,
      voucherNo: safeInvoiceNo,
      date: this.voucherDate,
      partyLedgerId: party.id,
      partyName: sanitizeTextInput(party.name, 180),
      partyGstin: sanitizeTextInput(party.gstin || '', 20),
      placeOfSupply: stateLabelFromCode(this.placeOfSupplyCode),
      placeOfSupplyCode: this.placeOfSupplyCode,
      supplyType: totals.supplyType,
      invoiceMode: this.invoiceMode,
      documentTitle: totals.documentTitle,
      salesLedgerId: salesLedger?.id || activeLines[0].ledgerId || '',
      salesLedgerName: sanitizeTextInput(salesLedger?.name || activeLines[0].ledgerName || '', 180),
      narration: safeNarration,
      items: totals.lines
        .filter((l) => l.description.trim() !== '' || l.taxableValue > 0)
        .map((l) => ({
          ...l,
          description: sanitizeTextInput(l.description, 240),
          hsn: sanitizeTextInput(l.hsn, 20),
        })),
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
        side: e.type,
        dr: e.type === 'Dr' ? e.amount : 0,
        cr: e.type === 'Cr' ? e.amount : 0,
        amount: e.amount,
        role: e.role,
      })),
      createdAt: String(existingVoucher?.createdAt || nowIso),
      updatedAt: nowIso,
    };

    if (wasEditing) {
      const idx = state.vouchers.findIndex((v) => String(v.id || '') === voucherId);
      if (idx >= 0) {
        state.vouchers[idx] = voucherPayload;
      } else {
        state.vouchers.push(voucherPayload);
      }
      // Guarantee zero duplicate voucher records with the same ID
      let seen = false;
      state.vouchers = state.vouchers.filter((v) => {
        if (String(v.id || '') !== voucherId) return true;
        if (!seen) {
          seen = true;
          return true;
        }
        return false;
      });
    } else {
      state.vouchers.push(voucherPayload);
    }

    persistAndSyncDrive(state, {
      userId: 'ACTIVE_USER',
      action: wasEditing ? 'ALTER' : 'CREATE',
      entityType: 'SALES_VOUCHER',
      entityId: voucherId,
      summary: `${wasEditing ? 'Altered' : 'Created'} Sales Voucher ${safeInvoiceNo} for ${party.name} (₹${formatINR(totals.grandTotal)})`,
    });
    this.clearSalesAutoDraft();

    const savedNo = String(voucherPayload.number || '');
    showToast(
      wasEditing
        ? `Sales Voucher ${savedNo} updated (₹${formatINR(totals.grandTotal)}) & synced to Vault`
        : `Sales Voucher ${savedNo} saved (₹${formatINR(totals.grandTotal)}) & synced to Vault`,
      'success'
    );

    if (wasEditing) {
      // Alteration flow: save updates cleanly and return to Daybook / Ledger report
      this.editingVoucherId = null;
      this.acceptPromptOpen = false;
      this.bottomLedgersUserModified = false;
      this.close(true);
      return true;
    }

    // Prepare next blank invoice (fast continuous entry)
    const compState = stateCodeFromString(state.company?.stateCode || state.company?.state || '24');
    const fy = state.company?.fy || '26-27';
    this.editingVoucherId = null;
    this.acceptPromptOpen = false;
    this.bottomLedgersUserModified = false;
    this.resetBlankDraft(state, compState, fy, { mode: this.invoiceMode, date: this.voucherDate });
    this.lookupPanelOpen = true;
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
    this.close(true);
    return true;
  }

  // -------------------------------------------------------------------------
  // Keyboard Navigation (Natural Backspace + 4-Way Arrows + Anke Shortcuts)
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
      this.focusDateField();
      return;
    }

    // F4/F5/F6/F7/F9/F10 -> Switch voucher cleanly
    if (
      !e.altKey &&
      !isMod &&
      (key === 'F4' || key === 'F5' || key === 'F6' || key === 'F7' || key === 'F9' || key === 'F10')
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.switchToOtherVoucher(key);
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.rootEl?.contains(active)) return;

    // 1. Natural Backspace: NEVER jump fields; strictly delete characters inside the focused input
    if (key === 'Backspace') {
      e.stopImmediatePropagation();
      return;
    }

    const isLookupInput = active.hasAttribute('data-sv-lookup');

    // 2A. Vertical Arrows (ArrowUp / ArrowDown)
    // Capture inside the Right-Hand Selection List ONLY when it is open and has options to navigate;
    // otherwise navigate cleanly upward/downward across voucher rows & sections.
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (isLookupInput && this.lookupPanelOpen) {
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

      // Allow Alt+ArrowDown/Up to open native <select> dropdowns; plain ArrowUp/Down navigates rows/sections
      if (active.tagName === 'SELECT' && e.altKey) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      this.moveFocusVertically(active, key === 'ArrowDown' ? 1 : -1);
      return;
    }

    // 2B. Horizontal Arrows (ArrowLeft / ArrowRight) within the same row at text edges or when all text is selected
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (active.tagName === 'INPUT') {
        const inp = active as HTMLInputElement;
        const valLen = inp.value.length;
        const canSelect = inp.type === 'text' || inp.type === 'search';
        const posStart = canSelect ? (inp.selectionStart ?? 0) : 0;
        const posEnd = canSelect ? (inp.selectionEnd ?? valLen) : valLen;
        const allSelected = canSelect && valLen > 0 && posStart === 0 && posEnd === valLen;

        if (key === 'ArrowLeft' && (!canSelect || (posStart === 0 && posEnd === 0) || allSelected)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.moveFocusHorizontally(active, -1);
          return;
        }
        if (key === 'ArrowRight' && (!canSelect || (posStart === valLen && posEnd === valLen) || allSelected)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.moveFocusHorizontally(active, 1);
          return;
        }
      } else if (active.tagName === 'SELECT') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.moveFocusHorizontally(active, key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      return;
    }

    // 3A. Enter inside lookup inputs selects highlighted option (or jumps cleanly when empty / End of List)
    if (isLookupInput && key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const state = readErpState();
      const opts = this.getSelectionOptions(state).options;
      const inputVal = (active as HTMLInputElement).value.trim();
      const picked = opts[this.activeLookup.highlightIndex];

      // Pressing Enter on an empty Name of Item / Particulars row (or End of List) jumps down to Bottom Tax Ledgers -> Narration
      if (this.activeLookup.kind === 'STOCK_ITEM' || this.activeLookup.kind === 'INCOME_LEDGER') {
        const rIdx = this.activeLookup.rowIndex;
        const currentRow = this.lines[rIdx];
        const hasFilledRow = this.lines.some((ln) => ln.description.trim() !== '' || ln.rate > 0);

        if ((inputVal === '' && (rIdx > 0 || hasFilledRow)) || picked?.isEndOfList) {
          if (this.bottomLedgers.length > 0) {
            this.focusField('[data-sv-tax-row="0"][data-sv-tax-col="ledger"]');
          } else {
            this.closeRightPanel();
            this.focusField('#svm-narration');
          }
          return;
        }

        // If the row already has a selected item/ledger unchanged, advance cleanly to the next visible cell in this row
        if (
          currentRow &&
          (currentRow.itemId || currentRow.ledgerId) &&
          inputVal.toLowerCase() === currentRow.description.trim().toLowerCase() &&
          (!picked || picked.label.toLowerCase() === inputVal.toLowerCase())
        ) {
          this.closeRightPanel();
          this.focusNextVisibleItemCell(rIdx, 'desc');
          return;
        }
      }

      if (this.activeLookup.kind === 'TAX_LEDGER') {
        if (inputVal === '' || picked?.isEndOfList) {
          this.closeRightPanel();
          this.focusField('#svm-narration');
          return;
        }
        const tRow = this.bottomLedgers[this.activeLookup.rowIndex];
        // If auto-populated or already selected tax ledger is unchanged, confirm & move to Amount
        if (tRow && tRow.ledgerId && (!picked || picked.label.toLowerCase() === inputVal.toLowerCase())) {
          this.closeRightPanel();
          this.focusField(`[data-sv-tax-row="${this.activeLookup.rowIndex}"][data-sv-tax-col="amount"]`);
          return;
        }
      }

      if (picked) {
        this.selectOption(picked.id);
      } else {
        this.advanceFocusLinear(active, 1);
      }
      return;
    }

    // 3B. Enter on normal fields follows exact Anke Cloud OS progression sequence (skipping hidden HSN/Qty/Unit columns)
    if (key === 'Enter' && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      e.preventDefault();
      e.stopImmediatePropagation();

      if (active instanceof HTMLInputElement && active.hasAttribute('data-anke-math')) {
        this.commitInlineMathInput(active);
      }

      if (active.id === 'svm-inv-no') {
        this.focusField('#svm-date-input');
        return;
      }

      if (active.id === 'svm-date-input') {
        this.focusField('#svm-party-input');
        return;
      }

      if (active.id === 'svm-narration') {
        this.closeRightPanel();
        this.acceptPromptOpen = true;
        this.render();
        return;
      }

      if (active.id === 'svm-pos-select') {
        if (this.invoiceMode === 'ITEM_INVOICE') {
          this.focusField('#svm-sales-input');
        } else {
          this.focusField('[data-sv-row="0"][data-sv-col="desc"]');
        }
        return;
      }

      const rowAttr = active.getAttribute('data-sv-row');
      const colAttr = active.getAttribute('data-sv-col');
      if (rowAttr !== null && colAttr) {
        const rIdx = parseInt(rowAttr, 10);
        const row = this.lines[rIdx];

        if (colAttr === 'hsn' || colAttr === 'qty' || colAttr === 'unit') {
          this.focusNextVisibleItemCell(rIdx, colAttr);
          return;
        }

        if (colAttr === 'rate' && this.invoiceMode === 'ITEM_INVOICE') {
          this.focusField(`[data-sv-row="${rIdx}"][data-sv-col="disc"]`);
          return;
        }

        if (colAttr === 'disc' || (this.invoiceMode === 'ACCOUNTING_INVOICE' && colAttr === 'rate')) {
          if (rIdx === this.lines.length - 1 && row && (row.description.trim() !== '' || row.rate > 0)) {
            const nextBlank = this.createBlankLine();
            if (this.invoiceMode === 'ACCOUNTING_INVOICE') {
              nextBlank.enableQuantity = false;
              nextBlank.unit = 'None';
            }
            this.lines.push(nextBlank);
            this.render();
            this.focusField(`[data-sv-row="${rIdx + 1}"][data-sv-col="desc"]`);
            return;
          }
          if (rIdx + 1 < this.lines.length) {
            this.focusField(`[data-sv-row="${rIdx + 1}"][data-sv-col="desc"]`);
            return;
          }
          if (this.bottomLedgers.length > 0) {
            this.focusField('[data-sv-tax-row="0"][data-sv-tax-col="ledger"]');
          } else {
            this.focusField('#svm-narration');
          }
          return;
        }
      }

      const taxRowAttr = active.getAttribute('data-sv-tax-row');
      const taxColAttr = active.getAttribute('data-sv-tax-col');
      if (taxRowAttr !== null && taxColAttr === 'amount') {
        const tIdx = parseInt(taxRowAttr, 10);
        if (tIdx + 1 < this.bottomLedgers.length) {
          this.focusField(`[data-sv-tax-row="${tIdx + 1}"][data-sv-tax-col="ledger"]`);
        } else {
          this.focusField('#svm-narration');
        }
        return;
      }

      this.advanceFocusLinear(active, 1);
      return;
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

  private isElementFocusable(el: HTMLElement | null | undefined): el is HTMLElement {
    return Boolean(el && el.offsetParent !== null && !(el as HTMLInputElement).disabled);
  }

  private focusNextVisibleItemCell(rowIndex: number, fromCol: string): void {
    const order =
      this.invoiceMode === 'ACCOUNTING_INVOICE'
        ? ['desc', 'hsn', 'rate']
        : ['desc', 'hsn', 'qty', 'rate', 'disc'];
    const startIdx = fromCol === 'unit' ? order.indexOf('qty') + 1 : order.indexOf(fromCol) + 1;
    for (let i = Math.max(0, startIdx); i < order.length; i++) {
      const candidate = this.rootEl?.querySelector<HTMLElement>(
        `[data-sv-row="${rowIndex}"][data-sv-col="${order[i]}"]`
      );
      if (this.isElementFocusable(candidate)) {
        this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${order[i]}"]`);
        return;
      }
    }
    this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="rate"]`);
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

  private moveFocusHorizontally(current: HTMLElement, dir: 1 | -1): void {
    if (!this.rootEl) return;

    const focusFromRowList = (fields: HTMLElement[]) => {
      const visible = fields.filter((el) => this.isElementFocusable(el));
      const idx = visible.indexOf(current);
      if (idx < 0) return;
      const target = visible[idx + dir];
      if (target) {
        target.focus();
        if (target instanceof HTMLInputElement && target.type !== 'date') {
          target.select();
        }
      }
    };

    const rowAttr = current.getAttribute('data-sv-row');
    if (rowAttr !== null) {
      const fields = Array.from(
        this.rootEl.querySelectorAll<HTMLElement>(`[data-sv-nav="1"][data-sv-row="${rowAttr}"]`)
      );
      focusFromRowList(fields);
      return;
    }

    const taxRowAttr = current.getAttribute('data-sv-tax-row');
    if (taxRowAttr !== null) {
      const fields = Array.from(
        this.rootEl.querySelectorAll<HTMLElement>(`[data-sv-nav="1"][data-sv-tax-row="${taxRowAttr}"]`)
      );
      focusFromRowList(fields);
      return;
    }

    if (current.id === 'svm-inv-no' || current.id === 'svm-date-input') {
      const fields = ['#svm-inv-no', '#svm-date-input']
        .map((sel) => this.rootEl?.querySelector<HTMLElement>(sel))
        .filter((el): el is HTMLElement => Boolean(el));
      focusFromRowList(fields);
      return;
    }

    if (
      current.id === 'svm-party-input' ||
      current.id === 'svm-pos-select' ||
      current.id === 'svm-sales-input'
    ) {
      const fields = ['#svm-party-input', '#svm-pos-select', '#svm-sales-input']
        .map((sel) => this.rootEl?.querySelector<HTMLElement>(sel))
        .filter((el): el is HTMLElement => Boolean(el));
      focusFromRowList(fields);
      return;
    }
  }

  private focusItemRowCell(rowIndex: number, preferredCol: string): boolean {
    if (!this.rootEl || rowIndex < 0 || rowIndex >= this.lines.length) return false;
    const exact = this.rootEl.querySelector<HTMLElement>(
      `[data-sv-row="${rowIndex}"][data-sv-col="${preferredCol}"]`
    );
    if (this.isElementFocusable(exact)) {
      this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${preferredCol}"]`);
      return true;
    }
    const fallbackOrder =
      preferredCol === 'desc'
        ? ['desc', 'rate', 'hsn', 'qty', 'disc']
        : ['rate', 'disc', 'qty', 'hsn', 'desc'];
    for (const col of fallbackOrder) {
      const el = this.rootEl.querySelector<HTMLElement>(
        `[data-sv-row="${rowIndex}"][data-sv-col="${col}"]`
      );
      if (this.isElementFocusable(el)) {
        this.focusField(`[data-sv-row="${rowIndex}"][data-sv-col="${col}"]`);
        return true;
      }
    }
    return false;
  }

  private moveFocusVertically(current: HTMLElement, dir: 1 | -1): void {
    // Header section chain: Invoice No <-> Date <-> Party A/c Name <-> Place of Supply <-> Sales Ledger <-> Item Rows
    if (current.id === 'svm-inv-no') {
      if (dir > 0) this.focusField('#svm-date-input');
      return;
    }

    if (current.id === 'svm-date-input') {
      if (dir < 0) this.focusField('#svm-inv-no');
      else this.focusField('#svm-party-input');
      return;
    }

    if (current.id === 'svm-party-input') {
      if (dir < 0) this.focusField('#svm-date-input');
      else this.focusField('#svm-pos-select');
      return;
    }

    if (current.id === 'svm-pos-select') {
      if (dir < 0) {
        this.focusField('#svm-party-input');
      } else if (this.invoiceMode === 'ITEM_INVOICE') {
        this.focusField('#svm-sales-input');
      } else {
        this.focusItemRowCell(0, 'desc');
      }
      return;
    }

    if (current.id === 'svm-sales-input') {
      if (dir < 0) this.focusField('#svm-pos-select');
      else this.focusItemRowCell(0, 'desc');
      return;
    }

    // Item / Particulars Rows
    const rowAttr = current.getAttribute('data-sv-row');
    const colAttr = current.getAttribute('data-sv-col');
    if (rowAttr !== null && colAttr) {
      const targetRow = parseInt(rowAttr, 10) + dir;
      if (targetRow >= 0 && targetRow < this.lines.length) {
        if (this.focusItemRowCell(targetRow, colAttr)) return;
      }
      if (targetRow < 0) {
        this.focusField(this.invoiceMode === 'ITEM_INVOICE' ? '#svm-sales-input' : '#svm-pos-select');
        return;
      }
      if (targetRow >= this.lines.length) {
        if (this.bottomLedgers.length > 0) {
          const targetTaxCol = colAttr === 'desc' ? 'ledger' : 'amount';
          this.focusField(`[data-sv-tax-row="0"][data-sv-tax-col="${targetTaxCol}"]`);
        } else {
          this.focusField('#svm-narration');
        }
        return;
      }
    }

    // Bottom Tax & Additional Ledgers Rows
    const taxRowAttr = current.getAttribute('data-sv-tax-row');
    const taxColAttr = current.getAttribute('data-sv-tax-col');
    if (taxRowAttr !== null && taxColAttr) {
      const nextTaxRow = parseInt(taxRowAttr, 10) + dir;
      if (nextTaxRow >= 0 && nextTaxRow < this.bottomLedgers.length) {
        this.focusField(`[data-sv-tax-row="${nextTaxRow}"][data-sv-tax-col="${taxColAttr}"]`);
        return;
      }
      if (nextTaxRow < 0) {
        const lastItemIdx = Math.max(0, this.lines.length - 1);
        const targetItemCol =
          taxColAttr === 'ledger'
            ? 'desc'
            : this.invoiceMode === 'ITEM_INVOICE'
              ? 'disc'
              : 'rate';
        this.focusItemRowCell(lastItemIdx, targetItemCol);
        return;
      }
      this.focusField('#svm-narration');
      return;
    }

    // Footer Narration -> Up to Bottom Tax Ledgers (or last Item Row)
    if (current.id === 'svm-narration') {
      if (dir < 0) {
        if (this.bottomLedgers.length > 0) {
          this.focusField(`[data-sv-tax-row="${this.bottomLedgers.length - 1}"][data-sv-tax-col="ledger"]`);
        } else {
          this.focusItemRowCell(Math.max(0, this.lines.length - 1), 'desc');
        }
      }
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
  // Rendering (Clean Anke Cloud OS 60-30-10 Matte Corporate Entry Screen)
  // -------------------------------------------------------------------------

  private openRightPanel(kind: LookupKind, rowIndex: number, query: string): void {
    this.activeLookup = { kind, rowIndex, query, highlightIndex: 0 };
    this.lookupPanelOpen = true;
    const panel = this.rootEl?.querySelector<HTMLElement>('#svm-right-panel');
    if (panel) {
      panel.classList.remove('hidden');
      panel.classList.add('flex');
    }
    this.renderRightPanelOnly(readErpState());
  }

  private closeRightPanel(): void {
    this.lookupPanelOpen = false;
    const panel = this.rootEl?.querySelector<HTMLElement>('#svm-right-panel');
    if (panel) {
      panel.classList.add('hidden');
      panel.classList.remove('flex');
    }
  }

  private renderRightPanelOnly(state: ErpState): void {
    const panel = this.rootEl?.querySelector<HTMLElement>('#svm-right-panel');
    const container = this.rootEl?.querySelector('#svm-right-list-body');
    const titleEl = this.rootEl?.querySelector('#svm-right-list-title');
    const subEl = this.rootEl?.querySelector('#svm-right-list-sub');
    const createBtn = this.rootEl?.querySelector('#svm-right-create-btn');
    if (!container || !titleEl || !subEl) return;

    if (panel) {
      if (this.lookupPanelOpen) {
        panel.classList.remove('hidden');
        panel.classList.add('flex');
      } else {
        panel.classList.add('hidden');
        panel.classList.remove('flex');
        return;
      }
    }

    const { title, subtitle, createLabel, options } = this.getSelectionOptions(state);
    if (this.activeLookup.highlightIndex >= options.length) {
      this.activeLookup.highlightIndex = Math.max(0, options.length - 1);
    }

    titleEl.textContent = title;
    subEl.textContent = subtitle;
    if (createBtn) createBtn.textContent = createLabel;
    container.innerHTML = this.renderRightOptionsHtml(options);
    this.bindRightListEvents();

    const activeRow = container.querySelector('.sv-list-row-active');
    if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
  }

  private renderRightOptionsHtml(options: SelectionOption[]): string {
    if (options.length === 0) {
      const createText =
        this.activeLookup.kind === 'STOCK_ITEM' ? 'Create Stock Item' : 'Create Ledger';
      return `
        <div class="px-3.5 py-6 text-center text-xs text-[#666666]">
          <p class="font-semibold text-[#333333]">No matching records</p>
          <p class="mt-1 text-[11px]">Press <span class="font-mono font-bold text-[#800000]">Alt+C</span> to ${createText}.</p>
        </div>
      `;
    }

    return options
      .map((opt, idx) => {
        const isActive = idx === this.activeLookup.highlightIndex;
        const editBtnHtml = opt.isEndOfList
          ? ''
          : `<button
              type="button"
              tabindex="-1"
              data-sv-edit-entity="${opt.entityType}"
              data-sv-edit-id="${escapeHtml(opt.id)}"
              title="Alter in place (Ctrl+Enter)"
              class="sv-edit-chip px-1.5 py-0.5 rounded border ${
                isActive
                  ? 'border-[#D4AF37]/80 bg-[#660000] text-[#FDFBF7] hover:bg-[#520000]'
                  : 'border-[#DFD8C8] bg-[#FFFFFF] text-[#555555] hover:border-[#800000] hover:text-[#800000]'
              } text-[10px] font-semibold cursor-pointer whitespace-nowrap"
            >${isActive ? 'Edit [Ctrl+Enter]' : 'Edit'}</button>`;
        return `
          <div
            data-sv-opt-id="${escapeHtml(opt.id)}"
            data-sv-opt-idx="${idx}"
            class="${isActive ? 'sv-list-row-active' : 'hover:bg-[#F3ECE0] text-[#333333]'} px-3 py-2 border-b border-[#EFEAE0] cursor-pointer flex items-center justify-between gap-2 transition-colors"
          >
            <div class="min-w-0 flex-1">
              <div class="text-xs ${opt.isEndOfList ? 'font-bold italic' : 'font-semibold'} truncate">${escapeHtml(opt.label)}</div>
              <div class="sv-muted text-[10px] text-[#666666] truncate mt-0.5">${escapeHtml(opt.subtitle)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="sv-num sv-muted text-[10px] font-medium text-[#555555]">${escapeHtml(opt.rightText)}</span>
              ${editBtnHtml}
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
    const { title: listTitle, subtitle: listSub, createLabel: listCreateLabel, options } = this.getSelectionOptions(state);
    const partyLedger = state.ledgers.find((l) => l.id === this.partyLedgerId);
    const partyBal = partyLedger ? computeLedgerClosingBalance(state, partyLedger) : null;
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
                <div class="flex items-center gap-1">
                  <input
                    type="text"
                    data-sv-nav="1"
                    data-sv-lookup="INCOME_LEDGER"
                    data-sv-row="${idx}"
                    data-sv-col="desc"
                    value="${escapeHtml(line.description)}"
                    placeholder="Select Income / Sales Ledger (Alt+C to create)..."
                    class="w-full min-w-0 px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
                  />
                  ${
                    line.ledgerId
                      ? `<button
                          type="button"
                          tabindex="-1"
                          data-sv-inline-alter="INCOME_LEDGER"
                          data-sv-alter-row="${idx}"
                          title="Alter Ledger in place (Ctrl+Enter)"
                          class="px-1.5 py-1 rounded border border-[#DFD8C8] bg-[#FAF7F0] hover:border-[#800000] hover:text-[#800000] text-[10px] font-semibold text-[#666666] cursor-pointer shrink-0"
                        >Edit</button>`
                      : ''
                  }
                </div>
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
                  type="text"
                  inputmode="decimal"
                  data-anke-math="1"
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

        // Item Invoice Mode: Dynamic Anke Cloud OS item columns (NO GST % column in item rows)
        // Shows only active columns from: Name of Item, HSN/SAC, Qty, Unit, Rate, Disc %, Amount
        const rowQtyEnabled = line.enableQuantity && normalizeStockUnit(line.unit) !== 'None';
        const rowHsnEnabled = line.enableGst && line.hsnEnabled;

        return `
          <tr class="border-b border-[#EFEAE0] hover:bg-[#FAF6EE]">
            <td class="px-2.5 py-1.5 min-w-[220px]">
              <div class="flex items-center gap-1">
                <input
                  type="text"
                  data-sv-nav="1"
                  data-sv-lookup="STOCK_ITEM"
                  data-sv-row="${idx}"
                  data-sv-col="desc"
                  value="${escapeHtml(line.description)}"
                  placeholder="Type Stock Item name (Alt+C to create)..."
                  class="w-full min-w-0 px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
                />
                ${
                  line.itemId
                    ? `<button
                        type="button"
                        tabindex="-1"
                        data-sv-inline-alter="STOCK_ITEM"
                        data-sv-alter-row="${idx}"
                        title="Alter Stock Item in place (Ctrl+Enter)"
                        class="px-1.5 py-1 rounded border border-[#DFD8C8] bg-[#FAF7F0] hover:border-[#800000] hover:text-[#800000] text-[10px] font-semibold text-[#666666] cursor-pointer shrink-0"
                      >Edit</button>`
                    : ''
                }
              </div>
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
                            type="text"
                            inputmode="decimal"
                            data-anke-math="1"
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
                type="text"
                inputmode="decimal"
                data-anke-math="1"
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
                type="text"
                inputmode="decimal"
                data-anke-math="1"
                data-sv-nav="1"
                data-sv-row="${idx}"
                data-sv-col="disc"
                value="${line.discountPct || ''}"
                placeholder="0"
                class="w-full px-2 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right text-[#333333]"
              />
            </td>
            <td class="px-2.5 py-1.5 w-36 text-right">
              <div class="flex items-center justify-end gap-1.5">
                <span class="sv-num text-xs font-semibold text-[#333333]">${formatINR(rowAmt)}</span>
                <button
                  type="button"
                  data-sv-del-row="${idx}"
                  title="Remove row"
                  class="w-5 h-5 rounded hover:bg-[#F7E8E8] text-[#999999] hover:text-[#800000] text-xs font-bold cursor-pointer shrink-0"
                >×</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    const bottomTaxRowsHtml = this.bottomLedgers
      .map((b, idx) => {
        const tagLabel =
          b.role === 'OUTPUT_CGST'
            ? b.autoCalculated ? 'Auto CGST' : 'CGST · Manual'
            : b.role === 'OUTPUT_SGST'
              ? b.autoCalculated ? 'Auto SGST' : 'SGST · Manual'
              : b.role === 'OUTPUT_IGST'
                ? b.autoCalculated ? 'Auto IGST' : 'IGST · Manual'
                : b.role === 'ROUND_OFF'
                  ? b.autoCalculated ? 'Auto Round Off' : 'Round Off'
                  : 'Additional';

        return `
          <tr class="border-b border-[#EFEAE0] hover:bg-[#FAF6EE]">
            <td class="px-2.5 py-1.5 w-8 text-center text-xs font-mono font-bold text-[#800000]">${b.amount < 0 ? '−' : '+'}</td>
            <td class="px-2 py-1.5">
              <div class="flex items-center gap-1">
                <input
                  type="text"
                  data-sv-nav="1"
                  data-sv-lookup="TAX_LEDGER"
                  data-sv-tax-row="${idx}"
                  data-sv-tax-col="ledger"
                  value="${escapeHtml(b.ledgerName)}"
                  placeholder="Select Output CGST / SGST / IGST / Round Off / Freight..."
                  autocomplete="off"
                  class="w-full min-w-0 px-2.5 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs font-medium text-[#333333]"
                />
                ${
                  b.ledgerId || b.ledgerName.trim()
                    ? `<button
                        type="button"
                        tabindex="-1"
                        data-sv-inline-alter="TAX_LEDGER"
                        data-sv-alter-row="${idx}"
                        title="Alter Tax / Additional Ledger in place (Ctrl+Enter)"
                        class="px-1.5 py-1 rounded border border-[#DFD8C8] bg-[#FAF7F0] hover:border-[#800000] hover:text-[#800000] text-[10px] font-semibold text-[#666666] cursor-pointer shrink-0"
                      >Edit</button>`
                    : ''
                }
              </div>
            </td>
            <td class="px-2 py-1.5 w-32 text-right text-[10px] font-semibold uppercase tracking-wide ${b.autoCalculated ? 'text-[#800000]' : 'text-[#777777]'}">
              ${tagLabel}
            </td>
            <td class="px-2 py-1.5 w-36">
              <input
                type="text"
                inputmode="decimal"
                data-anke-math="1"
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
                title="Remove ledger line"
                class="w-6 h-6 rounded hover:bg-[#F7E8E8] text-[#888888] hover:text-[#800000] text-xs font-bold cursor-pointer"
              >×</button>
            </td>
          </tr>
        `;
      })
      .join('');

    const totalTaxLedgersAmt = round2(
      this.bottomLedgers
        .filter((b) => b.role === 'OUTPUT_CGST' || b.role === 'OUTPUT_SGST' || b.role === 'OUTPUT_IGST')
        .reduce((s, b) => s + round2(Number(b.amount) || 0), 0)
    );
    const totalRoundOffAmt = round2(
      this.bottomLedgers
        .filter((b) => b.role === 'ROUND_OFF')
        .reduce((s, b) => s + round2(Number(b.amount) || 0), 0)
    );

    this.rootEl.innerHTML = `
      <!-- Subtle fallback toast -->
      <div id="sv-mod-toast" class="hidden sv-no-print fixed bottom-5 left-1/2 -translate-x-1/2 z-[1500] px-4 py-2 rounded bg-[#333333] text-[#FDFBF7] border border-[#D4AF37] text-xs font-semibold shadow-lg"></div>

      <!-- Exact F5/F6 Dark-Slate Voucher Header Bar -->
      <header class="sv-no-print h-11 shrink-0 bg-[#2C2C2C] text-[#FDFBF7] border-b border-[#444444] px-4 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-2.5 py-0.5 rounded bg-[#800000] text-[#FDFBF7] text-xs font-bold tracking-wider uppercase">SALES</span>
          ${
            this.editingVoucherId
              ? `<span class="px-2 py-0.5 rounded bg-[#D4AF37] text-[#1F1F1F] text-[10px] font-extrabold tracking-wider uppercase">[Alteration]</span>`
              : ''
          }
          <span class="px-2 py-0.5 rounded border ${totals.documentTitle === 'TAX INVOICE' ? 'border-[#D4AF37]/80 text-[#FDFBF7]' : 'border-[#777777] text-[#E0DCD2]'} text-[10px] font-bold tracking-wider uppercase">
            ${escapeHtml(totals.documentTitle)}
          </span>
          <button
            type="button"
            id="svm-mode-toggle-btn"
            title="Change Mode (Ctrl+H): Toggle Item Invoice / Accounting Invoice"
            class="px-2 py-0.5 rounded bg-[#3D3D3D] hover:bg-[#4F4F4F] border border-[#555555] text-[10px] font-semibold text-[#EFEAE0] cursor-pointer"
          >
            ${this.invoiceMode === 'ITEM_INVOICE' ? 'Item Invoice' : 'Accounting Invoice'} [Ctrl+H]
          </button>
          <span class="hidden sm:inline-block px-2 py-0.5 rounded bg-[#3D3D3D] text-[10px] font-medium text-[#D4AF37]">
            ${totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}
          </span>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <div class="flex items-center gap-1.5 text-xs">
            <span class="text-[#CCCCCC] text-[11px] font-medium">No.</span>
            <input
              id="svm-inv-no"
              type="text"
              data-sv-nav="1"
              value="${escapeHtml(this.invoiceNo)}"
              class="w-36 px-2 py-0.5 rounded bg-[#1F1F1F] border border-[#525252] text-xs sv-num font-bold text-[#FDFBF7]"
            />
          </div>
          <div class="flex items-center gap-1.5 text-xs">
            <span class="text-[#CCCCCC] text-[11px] font-medium">Date</span>
            <input
              id="svm-date-input"
              type="date"
              data-anke-date="1"
              data-sv-nav="1"
              value="${escapeHtml(this.voucherDate)}"
              title="Voucher Date (Press + or - to step days)"
              class="px-2 py-0.5 rounded bg-[#1F1F1F] border border-[#525252] text-xs sv-num text-[#FDFBF7]"
            />
            <span class="hidden lg:inline text-[11px] text-[#D4AF37]">${escapeHtml(getWeekday(this.voucherDate))}</span>
          </div>
        </div>
      </header>

      <!-- Main Central Entry Body + Dynamic Context-Aware Right Selection List -->
      <div class="sv-no-print flex-1 min-h-0 flex overflow-hidden">
        <!-- Center Clean Anke Cloud OS Data-Entry Canvas -->
        <main class="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#FDFBF7]">
          <div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <!-- Compact Voucher Header Fields -->
            <section class="grid grid-cols-1 md:grid-cols-12 gap-3 pb-3 border-b border-[#DFD8C8]">
              <div class="md:col-span-5">
                <div class="flex items-center justify-between mb-1">
                  <label for="svm-party-input" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                    Party A/c Name
                  </label>
                  ${
                    partyLedger
                      ? `<button
                          type="button"
                          tabindex="-1"
                          data-sv-inline-alter="PARTY"
                          data-sv-alter-row="-1"
                          title="Alter Party Ledger in place (Ctrl+Enter)"
                          class="px-1.5 py-0.5 rounded border border-[#DFD8C8] bg-[#FFFFFF] hover:border-[#800000] hover:text-[#800000] text-[10px] font-semibold text-[#666666] cursor-pointer"
                        >Edit [Ctrl+Enter]</button>`
                      : ''
                  }
                </div>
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
                      <div class="flex items-center justify-between mb-1">
                        <label for="svm-sales-input" class="block text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                          Sales Ledger
                        </label>
                        ${
                          this.salesLedgerId
                            ? `<button
                                type="button"
                                tabindex="-1"
                                data-sv-inline-alter="SALES_LEDGER"
                                data-sv-alter-row="-1"
                                title="Alter Sales Ledger in place (Ctrl+Enter)"
                                class="px-1.5 py-0.5 rounded border border-[#DFD8C8] bg-[#FFFFFF] hover:border-[#800000] hover:text-[#800000] text-[10px] font-semibold text-[#666666] cursor-pointer"
                              >Edit [Ctrl+Enter]</button>`
                            : ''
                        }
                      </div>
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

            <!-- Unified Anke Cloud OS Item Grid + Directly Adjoined Bottom Tax & Additional Ledgers -->
            <section class="rounded border border-[#DFD8C8] bg-[#FFFFFF] overflow-hidden">
              <div class="overflow-x-auto">
                <table class="w-full border-collapse">
                  <thead>
                    <tr class="bg-[#F5F1E8] border-b border-[#DFD8C8] text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                      ${
                        this.invoiceMode === 'ITEM_INVOICE'
                          ? `<th class="px-2.5 py-2 text-left">Name of Item</th>
                             ${colVis.showHsnColumn ? `<th class="px-2 py-2 text-left w-24">HSN/SAC</th>` : ''}
                             ${
                               colVis.showQtyUnitColumns
                                 ? `<th class="px-2 py-2 text-right w-20">Qty</th>
                                    <th class="px-2 py-2 text-left w-20">Unit</th>`
                                 : ''
                             }
                             <th class="px-2 py-2 text-right w-28">Rate</th>
                             <th class="px-2 py-2 text-right w-20">Disc %</th>
                             <th class="px-2.5 py-2 text-right w-36">Amount</th>`
                          : `<th class="px-2.5 py-2 text-center w-9">#</th>
                             <th class="px-2 py-2 text-left">Particulars (Ledger)</th>
                             ${colVis.showHsnColumn ? `<th class="px-2 py-2 text-left w-28">SAC</th>` : ''}
                             <th class="px-2 py-2 text-right w-40">Amount (₹)</th>
                             <th class="px-2 py-2 w-9"></th>`
                      }
                    </tr>
                  </thead>
                  <tbody>
                    ${itemRowsHtml}
                  </tbody>
                </table>
              </div>

              <!-- Sub-Total & Add Item Strip -->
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

              <!-- Compact Anke Cloud OS Bottom Tax & Additional Ledgers Section (Directly Below Item Table, Above Grand Total) -->
              <div class="border-t-2 border-[#DFD8C8]">
                <div class="px-3 py-1.5 bg-[#F5F1E8] border-b border-[#DFD8C8] flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                      Tax &amp; Additional Ledgers
                    </span>
                    <span class="hidden sm:inline text-[10px] text-[#777777]">
                      (${totals.isInterState ? 'Inter-State · Output IGST 100%' : 'Intra-State · Output CGST 50% + SGST 50%'} · Round Off ±₹0.50)
                    </span>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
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
                      `<tr><td colspan="5" class="px-3 py-2 text-xs text-[#777777] italic">No tax or additional ledgers applied (${escapeHtml(totals.documentTitle)}). GST &amp; Round Off auto-populate here as items are added, or click "+ Add Ledger".</td></tr>`
                    }
                  </tbody>
                </table>

                <!-- Grand Total Row Directly Below Tax & Additional Ledgers -->
                <div class="px-3 py-2 bg-[#FAF7F0] border-t border-[#DFD8C8] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div class="flex flex-wrap items-center gap-3 text-[11px] text-[#666666]">
                    <span>Taxable: <strong class="sv-num text-[#333333]">₹ ${formatINR(totals.taxableSubtotal)}</strong></span>
                    <span>GST: <strong class="sv-num text-[#333333]">₹ ${formatINR(totalTaxLedgersAmt)}</strong></span>
                    ${
                      Math.abs(totalRoundOffAmt) >= 0.005
                        ? `<span>Round Off: <strong class="sv-num text-[#333333]">${totalRoundOffAmt > 0 ? '+' : ''}₹ ${formatINR(totalRoundOffAmt)}</strong></span>`
                        : ''
                    }
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-[#555555]">Grand Total</span>
                    <span class="sv-num text-sm font-extrabold text-[#800000]">₹ ${formatINR(totals.grandTotal)}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </main>

        <!-- Context-Aware Right-Hand Docked Selection List (Auto-Hides on Non-Lookup Focus; NO Quick Actions Card) -->
        <aside
          id="svm-right-panel"
          class="${this.lookupPanelOpen ? 'flex' : 'hidden'} w-[290px] lg:w-[310px] shrink-0 bg-[#FDFBF7] border-l border-[#DFD8C8] flex-col overflow-hidden"
        >
          <div class="px-3.5 py-2.5 bg-[#2C2C2C] text-[#FDFBF7] border-b border-[#444444] flex items-center justify-between gap-2 shrink-0">
            <div class="min-w-0">
              <div id="svm-right-list-title" class="text-xs font-bold truncate">${escapeHtml(listTitle)}</div>
              <div id="svm-right-list-sub" class="text-[10px] text-[#D4AF37] truncate">${escapeHtml(listSub)}</div>
            </div>
            <button
              type="button"
              id="svm-right-create-btn"
              class="px-2 py-1 rounded bg-[#800000] hover:bg-[#660000] border border-[#D4AF37]/60 text-[10px] font-bold text-[#FDFBF7] shrink-0 cursor-pointer"
            >${escapeHtml(listCreateLabel)}</button>
          </div>

          <div id="svm-right-list-body" class="flex-1 overflow-y-auto">
            ${this.renderRightOptionsHtml(options)}
          </div>
        </aside>
      </div>

      <!-- Single Clean Anke Cloud OS Bottom Footer Bar (Exact F5/F6 Pattern: Narration Left; Totals, Clear & Accept/Save Right) -->
      <footer class="sv-no-print px-4 py-2.5 bg-[#F5F1E8] border-t border-[#DFD8C8] flex flex-wrap lg:flex-nowrap items-center justify-between gap-3 shrink-0">
        <div class="flex items-center gap-2 flex-1 min-w-[240px]">
          <label for="svm-narration" class="text-[11px] font-bold uppercase tracking-wider text-[#555555] shrink-0">
            Narration
          </label>
          <input
            id="svm-narration"
            type="text"
            data-sv-nav="1"
            value="${escapeHtml(this.narration)}"
            placeholder="Being goods/services sold as per invoice..."
            class="w-full px-3 py-1.5 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs text-[#333333]"
          />
        </div>

        <div class="flex flex-wrap items-center gap-3 shrink-0">
          ${
            colVis.showQtyUnitColumns
              ? `<div class="text-right leading-tight">
                  <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666]">Total Qty</div>
                  <div class="sv-num text-xs font-bold text-[#333333]">${totalQty}</div>
                </div>`
              : ''
          }
          <div class="text-right leading-tight pr-2 border-r border-[#DFD8C8]">
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666]">Grand Total</div>
            <div class="sv-num text-sm font-bold text-[#800000]">₹ ${formatINR(totals.grandTotal)}</div>
          </div>

          ${
            this.acceptPromptOpen
              ? `<div class="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#800000] text-xs">
                  <span class="font-bold text-[#333333]">Accept?</span>
                  <button type="button" id="svm-accept-yes" class="px-2 py-0.5 rounded bg-[#800000] text-[#FDFBF7] font-mono font-bold text-[11px] cursor-pointer">Yes [Enter]</button>
                  <button type="button" id="svm-accept-no" class="px-2 py-0.5 rounded bg-[#F5F1E8] border border-[#DFD8C8] text-[#333333] font-mono font-semibold text-[11px] cursor-pointer">No [Esc]</button>
                </div>`
              : ''
          }

          <button
            type="button"
            id="svm-print-btn"
            title="Corporate A4 Print Preview (Ctrl+P)"
            class="px-3 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer"
          >Print [Ctrl+P]</button>
          <button
            type="button"
            id="svm-clear-btn"
            class="px-3 py-1.5 rounded bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#DFD8C8] text-xs font-semibold text-[#333333] cursor-pointer"
          >Clear [Esc]</button>
          <button
            type="button"
            id="svm-save-btn"
            class="px-4 py-1.5 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer"
          >${this.editingVoucherId ? 'Update &amp; Save [Ctrl+A]' : 'Accept &amp; Save [Ctrl+A]'}</button>
        </div>
      </footer>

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
                  ${(LEDGER_GROUPS.includes(grp) ? LEDGER_GROUPS : [grp, ...LEDGER_GROUPS])
                    .map((g) => `<option value="${escapeHtml(g)}" ${g === grp ? 'selected' : ''}>${escapeHtml(g)}</option>`)
                    .join('')}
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
                <select id="svm-sm-unit" ${!enQty ? 'disabled' : ''} class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs disabled:bg-[#F5F1E8] disabled:text-[#999999]">
                  ${ALLOWED_STOCK_UNITS.map((u) => `<option value="${u}" ${u === (enQty ? unit : 'None') ? 'selected' : ''}>${u}</option>`).join('')}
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
                <input id="svm-sm-hsn" type="text" value="${escapeHtml(enGst ? (editing?.hsn || '') : '')}" placeholder="${enGst ? '8471' : 'N/A'}" ${!enGst ? 'disabled' : ''} class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num disabled:bg-[#F5F1E8] disabled:text-[#999999]" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-[#555555] mb-1">GST Rate</label>
                <select id="svm-sm-gstrate" ${!enGst ? 'disabled' : ''} class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num font-semibold disabled:bg-[#F5F1E8] disabled:text-[#999999]">
                  ${ALLOWED_SALES_GST_RATES.map((r) => `<option value="${r}" ${r === (enGst ? gstRate : 0) ? 'selected' : ''}>${r}%</option>`).join('')}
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
                <input id="svm-sm-qty" type="number" step="any" min="0" value="${enQty ? (editing?.qty || 0) : 0}" ${!enQty ? 'disabled' : ''} class="w-full px-2.5 py-2 rounded bg-[#FFFFFF] border border-[#DFD8C8] text-xs sv-num text-right disabled:bg-[#F5F1E8] disabled:text-[#999999]" />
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
    const isAccounting = this.invoiceMode === 'ACCOUNTING_INVOICE';
    const activeLines = totals.lines.filter((l) => l.description.trim() !== '' || l.taxableValue > 0);
    const showQty = !isAccounting && activeLines.some((l) => l.enableQuantity);
    const showDisc = !isAccounting && activeLines.some((l) => l.discountPct > 0);
    const printableBottom = this.bottomLedgers
      .filter((b) => Math.abs(b.amount) >= 0.005)
      .filter(
        (b) =>
          isTaxInvoice ||
          (b.role !== 'OUTPUT_CGST' && b.role !== 'OUTPUT_SGST' && b.role !== 'OUTPUT_IGST')
      );

    return `
      <div id="svm-print-modal" class="fixed inset-0 z-[1400] bg-black/65 flex items-center justify-center p-4 overflow-y-auto">
        <div class="w-full max-w-[820px] bg-[#EFECE4] rounded-md shadow-2xl overflow-hidden flex flex-col max-h-[94vh] border border-[#333333]">
          <div class="sv-no-print px-4 py-2.5 bg-[#2C2C2C] text-[#FDFBF7] flex items-center justify-between gap-2 shrink-0 border-b border-[#444444]">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded bg-[#800000] text-[10px] font-bold uppercase tracking-wider">A4 Print Preview</span>
              <span class="text-xs font-bold uppercase tracking-wider">${escapeHtml(totals.documentTitle)}</span>
              <span class="hidden sm:inline text-[11px] text-[#D4AF37]">· ${isAccounting ? 'Accounting Invoice' : 'Item Invoice'}</span>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" id="svm-print-now" class="px-3.5 py-1 rounded bg-[#800000] hover:bg-[#660000] text-xs font-bold text-[#FDFBF7] cursor-pointer">Print / Save PDF [Ctrl+P]</button>
              <button type="button" id="svm-print-close" class="px-2.5 py-1 rounded bg-[#4A4A4A] hover:bg-[#5E5E5E] text-xs font-semibold text-[#FDFBF7] cursor-pointer">Close [Esc]</button>
            </div>
          </div>

          <div class="p-4 sm:p-6 overflow-y-auto flex-1">
            <div id="svm-print-sheet" class="max-w-[210mm] mx-auto bg-[#FFFFFF] border border-[#D4CFC4] shadow-sm p-6 sm:p-8 text-[#111111] text-xs space-y-5">
              <!-- Corporate A4 Header -->
              <div class="border-b-2 border-[#2C2C2C] pb-4 flex items-start justify-between gap-4">
                <div class="space-y-0.5 max-w-[58%]">
                  <h2 class="text-lg font-extrabold tracking-tight text-[#2C2C2C] uppercase">${escapeHtml(comp.name || 'Company Name')}</h2>
                  ${comp.address ? `<p class="text-[11px] text-[#444444] leading-snug">${escapeHtml(comp.address)}</p>` : ''}
                  <p class="text-[11px] sv-num pt-1">
                    <strong>GSTIN / UIN:</strong> ${comp.gstin ? escapeHtml(comp.gstin) : 'Unregistered'}
                  </p>
                  <p class="text-[11px]">
                    <strong>State:</strong> ${escapeHtml(stateLabelFromCode(comp.stateCode || comp.state))}
                  </p>
                </div>
                <div class="text-right space-y-1">
                  <div class="inline-block px-3.5 py-1 rounded bg-[#800000] text-[#FDFBF7] text-xs font-extrabold tracking-widest uppercase">
                    ${escapeHtml(totals.documentTitle)}
                  </div>
                  <div class="text-[10px] text-[#666666] uppercase tracking-wider">(Original for Recipient)</div>
                  <div class="pt-1 space-y-0.5">
                    <p class="sv-num font-bold text-xs">Invoice No: ${escapeHtml(this.invoiceNo || '—')}</p>
                    <p class="sv-num text-[11px]">Date: ${escapeHtml(formatDisplayDate(this.voucherDate))}</p>
                    <p class="text-[11px]">Place of Supply: <strong>${escapeHtml(stateLabelFromCode(this.placeOfSupplyCode))}</strong></p>
                    ${isTaxInvoice ? `<p class="text-[10px] text-[#555555]">${totals.isInterState ? 'Inter-State Supply (IGST)' : 'Intra-State Supply (CGST + SGST)'}</p>` : ''}
                  </div>
                </div>
              </div>

              <!-- Party / Buyer Details -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded bg-[#FAF7F0] border border-[#DFD8C8]">
                <div>
                  <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666]">Bill To / Buyer</div>
                  <div class="text-sm font-bold text-[#2C2C2C] mt-0.5">${escapeHtml(party?.name || this.partyQuery || '—')}</div>
                  <div class="text-[11px] sv-num mt-0.5">
                    <strong>GSTIN / UIN:</strong> ${party?.gstin ? escapeHtml(party.gstin) : 'Unregistered / Consumer'}
                  </div>
                </div>
                <div class="sm:text-right flex flex-col justify-end">
                  <div class="text-[11px]"><strong>Buyer State:</strong> ${escapeHtml(stateLabelFromCode(party?.stateCode || this.placeOfSupplyCode))}</div>
                  <div class="text-[11px]"><strong>Place of Supply:</strong> ${escapeHtml(stateLabelFromCode(this.placeOfSupplyCode))}</div>
                  <div class="text-[10px] text-[#666666] mt-0.5">Mode: ${isAccounting ? 'Accounting Invoice' : 'Item Invoice'}</div>
                </div>
              </div>

              <!-- Line Items / Particulars Table (GST Columns Strictly Omitted on BILL OF SUPPLY) -->
              <table class="w-full border-collapse border border-[#BDBDBD]">
                <thead>
                  <tr class="bg-[#F5F1E8] text-[11px] font-bold text-[#2C2C2C]">
                    <th class="border border-[#BDBDBD] px-2 py-1.5 text-center w-9">#</th>
                    <th class="border border-[#BDBDBD] px-2 py-1.5 text-left">${isAccounting ? 'Particulars' : 'Description of Goods / Services'}</th>
                    ${isTaxInvoice ? `<th class="border border-[#BDBDBD] px-2 py-1.5 text-center w-20">${isAccounting ? 'SAC' : 'HSN/SAC'}</th>` : ''}
                    ${showQty ? `<th class="border border-[#BDBDBD] px-2 py-1.5 text-right w-20">Qty</th>` : ''}
                    ${!isAccounting ? `<th class="border border-[#BDBDBD] px-2 py-1.5 text-right w-24">Rate (₹)</th>` : ''}
                    ${showDisc ? `<th class="border border-[#BDBDBD] px-2 py-1.5 text-right w-16">Disc %</th>` : ''}
                    ${isTaxInvoice ? `<th class="border border-[#BDBDBD] px-2 py-1.5 text-right w-16">GST %</th>` : ''}
                    <th class="border border-[#BDBDBD] px-2 py-1.5 text-right w-28">Amount (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    activeLines.length > 0
                      ? activeLines
                          .map(
                            (ln, i) => `
                            <tr>
                              <td class="border border-[#BDBDBD] px-2 py-1.5 text-center sv-num">${i + 1}</td>
                              <td class="border border-[#BDBDBD] px-2 py-1.5 font-medium">${escapeHtml(ln.description)}</td>
                              ${isTaxInvoice ? `<td class="border border-[#BDBDBD] px-2 py-1.5 text-center sv-num">${escapeHtml(ln.enableGst && ln.hsn ? ln.hsn : '—')}</td>` : ''}
                              ${showQty ? `<td class="border border-[#BDBDBD] px-2 py-1.5 text-right sv-num">${ln.enableQuantity ? `${ln.qty} ${escapeHtml(ln.unit)}` : '—'}</td>` : ''}
                              ${!isAccounting ? `<td class="border border-[#BDBDBD] px-2 py-1.5 text-right sv-num">${formatINR(ln.rate)}</td>` : ''}
                              ${showDisc ? `<td class="border border-[#BDBDBD] px-2 py-1.5 text-right sv-num">${ln.discountPct ? `${ln.discountPct}%` : '—'}</td>` : ''}
                              ${isTaxInvoice ? `<td class="border border-[#BDBDBD] px-2 py-1.5 text-right sv-num">${ln.enableGst ? `${ln.gstRate}%` : '0%'}</td>` : ''}
                              <td class="border border-[#BDBDBD] px-2 py-1.5 text-right sv-num font-semibold">${formatINR(ln.taxableValue)}</td>
                            </tr>
                          `
                          )
                          .join('')
                      : `<tr><td colspan="8" class="border border-[#BDBDBD] px-3 py-4 text-center text-[#777777] italic">No items or particulars entered yet.</td></tr>`
                  }
                </tbody>
              </table>

              <!-- Amount in Words & Bottom Tax Ledger Breakdown -->
              <div class="flex flex-col sm:flex-row justify-between gap-4 pt-1">
                <div class="flex-1 space-y-2">
                  <div>
                    <div class="text-[10px] font-bold uppercase tracking-wider text-[#666666]">Amount Chargeable (in words)</div>
                    <div class="text-xs font-bold text-[#2C2C2C] mt-0.5">${escapeHtml(amountToIndianWords(totals.grandTotal))}</div>
                  </div>
                  ${this.narration ? `<p class="text-[11px] text-[#444444]"><strong>Narration / Remarks:</strong> ${escapeHtml(this.narration)}</p>` : ''}
                </div>
                <div class="w-full sm:w-72 border border-[#BDBDBD] rounded overflow-hidden shrink-0">
                  <div class="px-3 py-1.5 flex justify-between border-b border-[#E5E5E5] bg-[#FAF7F0]">
                    <span class="font-medium">${isTaxInvoice ? 'Taxable Sub-Total' : 'Sub-Total'}</span>
                    <span class="sv-num font-semibold">₹ ${formatINR(totals.taxableSubtotal)}</span>
                  </div>
                  ${printableBottom
                    .map(
                      (b) => `
                      <div class="px-3 py-1 flex justify-between border-b border-[#E5E5E5] text-[11px]">
                        <span>${escapeHtml(b.ledgerName)}</span>
                        <span class="sv-num">${b.amount < 0 ? '− ' : ''}₹ ${formatINR(Math.abs(b.amount))}</span>
                      </div>
                    `
                    )
                    .join('')}
                  <div class="px-3 py-2 bg-[#2C2C2C] text-[#FDFBF7] flex justify-between font-bold text-xs">
                    <span>Grand Total</span>
                    <span class="sv-num">₹ ${formatINR(totals.grandTotal)}</span>
                  </div>
                </div>
              </div>

              <!-- Declaration & Authorized Signatory Block -->
              <div class="border-t border-[#CCCCCC] pt-4 mt-4 grid grid-cols-1 sm:grid-cols-2 gap-6 items-end">
                <div class="text-[10px] text-[#555555] leading-relaxed">
                  <div class="font-bold uppercase tracking-wider text-[#333333] mb-0.5">Declaration</div>
                  We declare that this ${escapeHtml(totals.documentTitle.toLowerCase())} shows the actual price of the goods/services described and that all particulars are true and correct.
                </div>
                <div class="sm:text-right border border-[#DFD8C8] rounded p-3 bg-[#FDFBF7]">
                  <div class="text-[11px] font-bold text-[#2C2C2C]">For ${escapeHtml(comp.name || 'Company Name')}</div>
                  <div class="h-10"></div>
                  <div class="border-t border-[#888888] inline-block pt-1 px-4 text-[11px] font-semibold text-[#333333]">
                    Authorised Signatory
                  </div>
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

    // Header fields (Invoice No, Date, Place of Supply) -> close right-hand list on focus
    const invNoInp = root.querySelector<HTMLInputElement>('#svm-inv-no');
    invNoInp?.addEventListener('focus', () => this.closeRightPanel());
    invNoInp?.addEventListener('input', (e) => {
      this.invoiceNo = (e.target as HTMLInputElement).value;
    });

    const dateInp = root.querySelector<HTMLInputElement>('#svm-date-input');
    dateInp?.addEventListener('focus', () => this.closeRightPanel());
    dateInp?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=' || e.key === '-') {
        e.preventDefault();
        const stepToken = e.key === '-' ? '-' : '+';
        const fyBounds = getActiveFinancialYearBounds(readErpState().company);
        const stepped = parseSmartDate(stepToken, this.voucherDate, fyBounds.fyStart);
        if (stepped) {
          this.voucherDate = stepped;
          this.scheduleEncryptedDraftSave();
          this.render();
          this.focusField('#svm-date-input');
        }
      }
    });
    dateInp?.addEventListener('change', (e) => {
      const raw = (e.target as HTMLInputElement).value;
      const fyBounds = getActiveFinancialYearBounds(readErpState().company);
      const parsed = parseSmartDate(raw, this.voucherDate, fyBounds.fyStart);
      this.voucherDate = parsed || raw || todayIso();
      this.scheduleEncryptedDraftSave();
      this.render();
    });

    const posSel = root.querySelector<HTMLSelectElement>('#svm-pos-select');
    posSel?.addEventListener('focus', () => this.closeRightPanel());
    posSel?.addEventListener('change', (e) => {
      this.placeOfSupplyCode = (e.target as HTMLSelectElement).value;
      this.bottomLedgersUserModified = false;
      this.lookupPanelOpen = false;
      const state = readErpState();
      this.recalculateBottomLedgers(state);
      this.scheduleEncryptedDraftSave();
      this.render();
      this.focusField('#svm-pos-select');
    });

    // Party lookup -> Open List of Ledger Accounts (Sundry Debtors / Cash / Bank)
    const partyInp = root.querySelector<HTMLInputElement>('#svm-party-input');
    partyInp?.addEventListener('focus', () => {
      this.openRightPanel('PARTY', -1, this.partyQuery);
    });
    partyInp?.addEventListener('input', (e) => {
      this.partyQuery = (e.target as HTMLInputElement).value;
      this.partyLedgerId = '';
      this.scheduleEncryptedDraftSave();
      this.openRightPanel('PARTY', -1, this.partyQuery);
    });

    // Sales Ledger lookup -> Open List of Ledger Accounts filtered to Sales Accounts
    const salesInp = root.querySelector<HTMLInputElement>('#svm-sales-input');
    salesInp?.addEventListener('focus', () => {
      this.openRightPanel('SALES_LEDGER', -1, this.salesLedgerQuery);
    });
    salesInp?.addEventListener('input', (e) => {
      this.salesLedgerQuery = (e.target as HTMLInputElement).value;
      this.salesLedgerId = '';
      this.scheduleEncryptedDraftSave();
      this.openRightPanel('SALES_LEDGER', -1, this.salesLedgerQuery);
    });

    // Item / Particulars rows
    root.querySelectorAll<HTMLElement>('[data-sv-row]').forEach((el) => {
      const idx = parseInt(el.getAttribute('data-sv-row') || '0', 10);
      const col = el.getAttribute('data-sv-col') || '';

      if (col === 'desc') {
        const lookupKind: LookupKind =
          this.invoiceMode === 'ITEM_INVOICE' ? 'STOCK_ITEM' : 'INCOME_LEDGER';
        el.addEventListener('focus', () => {
          this.openRightPanel(lookupKind, idx, this.lines[idx]?.description || '');
        });
        el.addEventListener('input', (e) => {
          const val = (e.target as HTMLInputElement).value;
          if (!this.lines[idx]) return;
          this.lines[idx].description = val;
          if (this.invoiceMode === 'ITEM_INVOICE') this.lines[idx].itemId = '';
          else this.lines[idx].ledgerId = '';
          this.scheduleEncryptedDraftSave();
          this.openRightPanel(lookupKind, idx, val);
        });
      } else {
        // Non-lookup item cells (HSN/SAC, Qty, Unit, Rate, Disc %) auto-close the right selection list
        el.addEventListener('focus', () => this.closeRightPanel());
        const evt = el.tagName === 'SELECT' ? 'change' : 'input';
        el.addEventListener(evt, (e) => {
          const line = this.lines[idx];
          if (!line) return;
          const val = (e.target as HTMLInputElement | HTMLSelectElement).value;
          const evalMath = (raw: string): number => {
            const parsed = evaluateMathInput(raw);
            return parsed !== null ? parsed : Number(raw) || 0;
          };
          if (col === 'hsn') line.hsn = val;
          else if (col === 'qty') line.qty = Math.max(0, evalMath(val));
          else if (col === 'unit') line.unit = normalizeStockUnit(val);
          else if (col === 'rate') line.rate = Math.max(0, evalMath(val));
          else if (col === 'disc') line.discountPct = Math.min(100, Math.max(0, evalMath(val)));

          const state = readErpState();
          this.recalculateBottomLedgers(state);
          this.scheduleEncryptedDraftSave();
          if (col === 'unit') {
            this.lookupPanelOpen = false;
            this.render();
            this.focusField(`[data-sv-row="${idx}"][data-sv-col="unit"]`);
          } else {
            this.patchTotalsWithoutLosingFocus(state, idx);
          }
        });
        if (el instanceof HTMLInputElement && el.hasAttribute('data-anke-math')) {
          el.addEventListener('blur', () => {
            this.commitInlineMathInput(el);
          });
        }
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
          this.openRightPanel('TAX_LEDGER', idx, this.bottomLedgers[idx]?.ledgerName || '');
        });
        el.addEventListener('input', (e) => {
          const val = (e.target as HTMLInputElement).value;
          const row = this.bottomLedgers[idx];
          if (!row) return;
          row.ledgerName = val;
          row.ledgerId = '';
          row.autoCalculated = false;
          if (row.role !== 'ADDITIONAL') {
            this.bottomLedgersUserModified = true;
          }
          this.openRightPanel('TAX_LEDGER', idx, val);
        });
      } else if (col === 'amount') {
        el.addEventListener('focus', () => this.closeRightPanel());
        el.addEventListener('input', (e) => {
          const row = this.bottomLedgers[idx];
          if (!row) return;
          const editedId = row.id;
          const rawVal = (e.target as HTMLInputElement).value;
          const evaluated = evaluateMathInput(rawVal);
          row.amount = round2(evaluated !== null ? evaluated : Number(rawVal) || 0);
          row.autoCalculated = false;
          const state = readErpState();
          // Recompute auto Round Off live when an additional or tax amount is manually edited
          if (row.role !== 'ROUND_OFF') {
            this.recalculateBottomLedgers(state);
          }
          this.scheduleEncryptedDraftSave();
          const nextIdx = this.bottomLedgers.findIndex((r) => r.id === editedId);
          this.patchTotalsWithoutLosingFocus(state, nextIdx >= 0 ? nextIdx : idx);
        });
        if (el instanceof HTMLInputElement && el.hasAttribute('data-anke-math')) {
          el.addEventListener('blur', () => {
            this.commitInlineMathInput(el);
          });
        }
      }
    });

    root.querySelectorAll<HTMLElement>('[data-sv-del-tax]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-sv-del-tax') || '0', 10);
        const removed = this.bottomLedgers[idx];
        this.bottomLedgers.splice(idx, 1);
        if (removed && removed.role !== 'ADDITIONAL') {
          this.bottomLedgersUserModified = true;
        } else {
          this.recalculateBottomLedgers(readErpState());
        }
        this.scheduleEncryptedDraftSave();
        this.render();
      });
    });

    root.querySelector('#svm-add-tax-btn')?.addEventListener('click', () => {
      const newRow: BottomTaxLedgerLine = {
        id: this.uid('tax'),
        ledgerId: '',
        ledgerName: '',
        role: 'ADDITIONAL',
        amount: 0,
        autoCalculated: false,
      };
      // Keep Round Off as the final row right above Grand Total (Anke Cloud OS convention)
      const roundOffIdx = this.bottomLedgers.findIndex((r) => r.role === 'ROUND_OFF');
      let insertIdx = this.bottomLedgers.length;
      if (roundOffIdx >= 0) {
        this.bottomLedgers.splice(roundOffIdx, 0, newRow);
        insertIdx = roundOffIdx;
      } else {
        this.bottomLedgers.push(newRow);
      }
      this.render();
      this.focusField(`[data-sv-tax-row="${insertIdx}"][data-sv-tax-col="ledger"]`);
    });

    root.querySelector('#svm-recalc-tax-btn')?.addEventListener('click', () => {
      this.bottomLedgersUserModified = false;
      // Clear manual tax/round-off overrides while preserving user-added additional ledgers
      this.bottomLedgers = this.bottomLedgers.filter((r) => r.role === 'ADDITIONAL');
      this.recalculateBottomLedgers(readErpState());
      this.render();
      showToast('GST & Round Off recalculated');
    });

    // Narration & Single Footer Actions
    const narrationInp = root.querySelector<HTMLInputElement>('#svm-narration');
    narrationInp?.addEventListener('focus', () => this.closeRightPanel());
    narrationInp?.addEventListener('input', (e) => {
      this.narration = (e.target as HTMLInputElement).value;
    });

    root.querySelector('#svm-mode-toggle-btn')?.addEventListener('click', () => this.toggleInvoiceMode());
    root.querySelector('#svm-clear-btn')?.addEventListener('click', () => this.clearDraft());
    root.querySelector('#svm-save-btn')?.addEventListener('click', () => this.saveVoucher());
    root.querySelector('#svm-print-btn')?.addEventListener('click', () => this.openPrintPreview());
    root.querySelector('#svm-accept-yes')?.addEventListener('click', () => this.saveVoucher());
    root.querySelector('#svm-accept-no')?.addEventListener('click', () => {
      this.acceptPromptOpen = false;
      this.render();
    });

    // Context-Aware Right Panel & Inline Field Alteration Events
    this.bindRightListEvents();
    root.querySelector('#svm-right-create-btn')?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.handleContextAltC();
    });
    root.querySelectorAll<HTMLElement>('[data-sv-inline-alter]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const kind = (btn.getAttribute('data-sv-inline-alter') || 'PARTY') as LookupKind;
        const rowIndex = parseInt(btn.getAttribute('data-sv-alter-row') || '-1', 10);
        this.openAlterByTarget(kind, rowIndex);
      });
    });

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

    // Stock Item Modal buttons & live Enable Quantity / Enable GST toggles
    const smEnQty = root.querySelector<HTMLSelectElement>('#svm-sm-enqty');
    const smUnit = root.querySelector<HTMLSelectElement>('#svm-sm-unit');
    const smQty = root.querySelector<HTMLInputElement>('#svm-sm-qty');
    const smEnGst = root.querySelector<HTMLSelectElement>('#svm-sm-engst');
    const smHsn = root.querySelector<HTMLInputElement>('#svm-sm-hsn');
    const smGstRate = root.querySelector<HTMLSelectElement>('#svm-sm-gstrate');

    smEnQty?.addEventListener('change', () => {
      const enabled = smEnQty.value !== 'No';
      if (smUnit) {
        smUnit.disabled = !enabled;
        if (!enabled) smUnit.value = 'None';
        else if (smUnit.value === 'None') smUnit.value = 'NOS';
      }
      if (smQty) {
        smQty.disabled = !enabled;
        if (!enabled) smQty.value = '0';
      }
    });

    smUnit?.addEventListener('change', () => {
      if (smUnit.value === 'None') {
        if (smEnQty) smEnQty.value = 'No';
        smUnit.disabled = true;
        if (smQty) {
          smQty.disabled = true;
          smQty.value = '0';
        }
      }
    });

    smEnGst?.addEventListener('change', () => {
      const enabled = smEnGst.value !== 'No';
      if (smHsn) {
        smHsn.disabled = !enabled;
        smHsn.placeholder = enabled ? '8471' : 'N/A';
        if (!enabled) smHsn.value = '';
      }
      if (smGstRate) {
        smGstRate.disabled = !enabled;
        if (!enabled) smGstRate.value = '0';
      }
    });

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

  private commitInlineMathInput(el: HTMLInputElement): void {
    const raw = el.value.trim();
    if (!raw || !/[+\-*/×÷%()]/.test(raw)) return;
    const evaluated = evaluateMathInput(raw);
    if (evaluated === null) return;

    const rowAttr = el.getAttribute('data-sv-row');
    const colAttr = el.getAttribute('data-sv-col');
    const taxRowAttr = el.getAttribute('data-sv-tax-row');
    const taxColAttr = el.getAttribute('data-sv-tax-col');

    let finalVal = evaluated;
    if (rowAttr !== null && colAttr) {
      const rIdx = parseInt(rowAttr, 10);
      const line = this.lines[rIdx];
      if (!line) return;
      if (colAttr === 'qty') {
        finalVal = Math.max(0, evaluated);
        line.qty = finalVal;
      } else if (colAttr === 'rate') {
        finalVal = Math.max(0, evaluated);
        line.rate = finalVal;
      } else if (colAttr === 'disc') {
        finalVal = Math.min(100, Math.max(0, evaluated));
        line.discountPct = finalVal;
      }
      el.value = String(finalVal);
      const state = readErpState();
      this.recalculateBottomLedgers(state);
      this.scheduleEncryptedDraftSave();
      this.render();
      return;
    }

    if (taxRowAttr !== null && taxColAttr === 'amount') {
      const tIdx = parseInt(taxRowAttr, 10);
      const row = this.bottomLedgers[tIdx];
      if (!row) return;
      row.amount = round2(evaluated);
      row.autoCalculated = false;
      el.value = String(row.amount);
      const state = readErpState();
      if (row.role !== 'ROUND_OFF') {
        this.recalculateBottomLedgers(state);
      }
      this.scheduleEncryptedDraftSave();
      this.render();
    }
  }

  private patchTotalsWithoutLosingFocus(state: ErpState, editedRowIdx: number): void {
    // Re-render while preserving the currently focused input, raw text (e.g. "-" or "12."), & caret position smoothly
    const active = document.activeElement as HTMLInputElement | null;
    const rowAttr = active?.getAttribute('data-sv-row');
    const colAttr = active?.getAttribute('data-sv-col');
    const taxRowAttr = active?.getAttribute('data-sv-tax-row');
    const taxColAttr = active?.getAttribute('data-sv-tax-col');
    const rawVal = active ? active.value : null;
    const selStart = active?.selectionStart ?? null;

    void state;
    this.lookupPanelOpen = false;
    this.render();

    let selector = '';
    if (rowAttr !== null && colAttr) {
      selector = `[data-sv-row="${rowAttr}"][data-sv-col="${colAttr}"]`;
    } else if (taxRowAttr !== null && taxColAttr) {
      const targetTaxRow = editedRowIdx >= 0 ? String(editedRowIdx) : taxRowAttr;
      selector = `[data-sv-tax-row="${targetTaxRow}"][data-sv-tax-col="${taxColAttr}"]`;
    }

    if (selector && this.rootEl) {
      const next = this.rootEl.querySelector<HTMLInputElement>(selector);
      if (next) {
        if (rawVal !== null && next.value !== rawVal) {
          next.value = rawVal;
        }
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

export function openSalesVoucherForEdit(voucherId: string): boolean {
  return controller.openForEdit(voucherId);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initSalesVoucherModule());
  } else {
    initSalesVoucherModule();
  }
}
