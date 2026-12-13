/**
 * ANKE CLOUD OS — SHARED UI KIT & UNIVERSAL KEYBOARD ENGINE
 * Enforces Rules 1, 2, 3, 16, 22, 23, 24, 25, 26, 27, 65, 66, 91, 94, 99, and 100
 * from PROJECT_ARCHITECTURE.md.
 */

import './anke-theme.css';
import { fuzzyFilterRecords } from './anke-list-engine';
import {
  AnkeWorkspacePreferences,
  closeF12ConfigDrawer,
  isF12ConfigDrawerOpen,
  openF12ConfigDrawer,
} from './anke-workspace-preferences';
import {
  attachAdaptiveViewportGuard,
  getActiveScreenLock,
  isPrivacyMaskEnabled,
  renderPrivacyMaskToggleHtml,
  togglePrivacyMask,
} from './anke-security-and-layout';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type AnkeToastType = 'info' | 'success' | 'warning' | 'error';

export interface AnkeShortcutAction {
  id: string;
  label: string;
  shortcut?: string;
  variant?: 'primary' | 'secondary' | 'topbar';
  title?: string;
  disabled?: boolean;
  onClick?: () => void;
}

export interface AnkeSidebarItem {
  id: string;
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

export interface AnkeSidebarSection {
  title: string;
  items: AnkeSidebarItem[];
}

export interface AnkeLeftDrawerConfig {
  open: boolean;
  title: string;
  subtitle?: string;
  createLabel?: string;
  optionsHtml?: string;
  contextHintHtml?: string;
  emptyMessage?: string;
  onCreateClick?: () => void;
  onCloseClick?: () => void;
}

export interface AnkeGoToItem {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  description?: string;
  keywords?: string;
  route?: string;
}

export interface AnkeGoToOptions {
  items?: readonly AnkeGoToItem[];
  title?: string;
  placeholder?: string;
  onNavigate?: (item: AnkeGoToItem) => void;
  onClose?: () => void;
}

export interface AnkeGoToHandle {
  close: () => void;
  isOpen: () => boolean;
}

export interface AnkeShortcutItem {
  keys: string;
  label: string;
  detail?: string;
}

export interface AnkeShortcutGroup {
  title: string;
  items: readonly AnkeShortcutItem[];
}

export interface AnkeShortcutGuideOptions {
  screenName?: string;
  groups?: readonly AnkeShortcutGroup[];
  extraShortcuts?: readonly AnkeShortcutItem[];
  onClose?: () => void;
}

export interface AnkeShortcutGuideHandle {
  close: () => void;
  isOpen: () => boolean;
}

export interface AnkeShellConfig {
  container?: HTMLElement | null;
  brandTitle?: string;
  screenBadge: string;
  screenTitle?: string;
  alterationBadge?: boolean;
  topbarMetaHtml?: string;
  topbarShortcuts?: AnkeShortcutAction[];
  sidebarSections?: AnkeSidebarSection[];
  mainHtml?: string;
  /** Rule 100: Left-Overlay Selection Drawer positioned over the left sidebar. */
  leftDrawer?: AnkeLeftDrawerConfig;
  footerLeftHtml?: string;
  footerSummaryHtml?: string;
  footerActions?: AnkeShortcutAction[];
  /** Rule 64: Show Privacy Mask toggle pill in the top command strip (default: true). */
  showPrivacyToggle?: boolean;
  /** Optional callback fired when the top command strip Privacy Mask pill is toggled. */
  onPrivacyToggle?: (isMasked: boolean) => void;
}

export interface AnkeShellHandles {
  html: string;
  rootEl: HTMLElement | null;
  sidebarEl: HTMLElement | null;
  topbarEl: HTMLElement | null;
  mainEl: HTMLElement | null;
  leftDrawerEl: HTMLElement | null;
  leftDrawerBodyEl: HTMLElement | null;
  leftDrawerContextEl: HTMLElement | null;
  footerEl: HTMLElement | null;
  setLeftDrawerOpen: (open: boolean) => void;
  updateLeftDrawer: (update: Partial<AnkeLeftDrawerConfig>) => void;
  destroy: () => void;
}

export interface AnkeKeyboardHandlers {
  /** Return true when the Left-Overlay Selection Drawer is open and active (Rule 100). */
  isLeftDrawerOpen?: () => boolean;
  /** Move highlight up (-1) or down (+1) in the Left-Overlay Selection Drawer. Return true if handled. */
  moveDrawerHighlight?: (delta: 1 | -1) => boolean;
  /** Select the currently highlighted item in the Left-Overlay Selection Drawer. Return true if handled. */
  selectDrawerHighlight?: () => boolean;
  /** Backward-compatible alias for isLeftDrawerOpen. */
  isRightDockOpen?: () => boolean;
  /** Backward-compatible alias for moveDrawerHighlight. */
  moveDockHighlight?: (delta: 1 | -1) => boolean;
  /** Backward-compatible alias for selectDrawerHighlight. */
  selectDockHighlight?: () => boolean;
  /** Ctrl+A — Accept & Save active form/voucher. */
  onSave?: () => void;
  /** Ctrl+Enter — In-place alteration of selected master/voucher. */
  onAlter?: (activeEl: HTMLElement | null) => void;
  /** Alt+C — Context-aware quick master creation. */
  onCreateMaster?: (activeEl: HTMLElement | null) => void;
  /** Esc — Step back one level or close active panel/modal. */
  onEscape?: () => void;
  /** F2 — Focus date / period selector. */
  onDateShortcut?: () => void;
  /** Alt+F2 — Open Left-Overlay Financial Year & Working Period Switcher (Rules 12, 100). */
  onPeriodShortcut?: () => void;
  /** F3 — Open Left-Overlay Switch Company drawer (Rule 34). */
  onSwitchCompany?: () => void;
  /** Ctrl+H — Switch voucher/view mode. */
  onChangeMode?: () => void;
  /** Ctrl+P — Open print preview. */
  onPrint?: () => void;
  /** Alt+G — Open global Go-To jump bar (falls back to built-in openAnkeGoToPalette if omitted). */
  onGoTo?: () => void;
  /** Optional custom Go-To destinations when using built-in Alt+G overlay. */
  goToItems?: readonly AnkeGoToItem[];
  /** Optional navigation handler when selecting an item in the built-in Alt+G overlay. */
  onGoToNavigate?: (item: AnkeGoToItem) => void;
  /** Ctrl+R (false) / Alt+R (true) — Repeat narration. */
  onRepeatNarration?: (sameVoucherTypeOnly: boolean) => void;
  /** Alt+2 — Duplicate selected voucher. */
  onDuplicate?: () => void;
  /** Ctrl+F — Multi-criteria register/report filter. */
  onFilter?: () => void;
  /** F1 — Open shortcut pocket guide (falls back to built-in openAnkeShortcutGuide if omitted). */
  onHelp?: () => void;
  /** F11 — Open Company Features Master Control Screen (Rule 8). */
  onCompanyFeatures?: () => void;
  /** F12 — Open Optional Fields & Workspace Configuration drawer (falls back to built-in openF12ConfigDrawer if omitted). */
  onConfigure?: () => void;
  /** Ctrl+L — Lock active workspace screen immediately (Rule 64). */
  onLockScreen?: () => void;
  /** Alt+M — Toggle Privacy Masking Mode across monetary figures (Rule 64). */
  onTogglePrivacyMask?: () => void;
  /** Screen type label displayed in the built-in F12 Configuration drawer. */
  f12ScreenType?: string;
  /** Supplies current workspace preferences to the built-in F12 Configuration drawer. */
  getWorkspacePreferences?: () => Partial<AnkeWorkspacePreferences>;
  /** Receives updated workspace preferences when the built-in F12 drawer is saved. */
  onSaveWorkspacePreferences?: (prefs: AnkeWorkspacePreferences) => void | Promise<void>;
  /** Active company ID for persisting F12 preferences to encrypted `company.anke`. */
  companyId?: string;
  /** Active screen title shown in the built-in F1 shortcut pocket guide. */
  screenName?: string;
  /** Screen-specific shortcuts appended to the built-in F1 shortcut pocket guide. */
  extraShortcuts?: readonly AnkeShortcutItem[];
  /** Enter on a drillable report row ([data-anke-drill]). Return true if handled. */
  onDrillDown?: (activeEl: HTMLElement) => boolean;
  /** Enter pressed on the final visible navigable input (e.g. open Accept? prompt). */
  onEnterLastField?: (activeEl: HTMLElement) => void;
  /** Supply active working ISO date (YYYY-MM-DD) for smart date shorthand. */
  getCurrentIsoDate?: () => string;
  /** Supply FY start date (YYYY-MM-DD or YYYY-YY) for smart date shorthand. */
  getFyStart?: () => string;
  /** Callback after inline arithmetic evaluation updates a numeric field. */
  onMathEvaluated?: (input: HTMLInputElement, value: number) => void;
  /** Callback after smart date parsing updates a date field. */
  onDateParsed?: (input: HTMLInputElement, isoDate: string) => void;
}

export interface AnkeKeyboardController {
  destroy: () => void;
  focusFirst: () => boolean;
  focusNext: (fromEl?: HTMLElement | null) => boolean;
  focusPrev: (fromEl?: HTMLElement | null) => boolean;
}

// ============================================================================
// Escaping & Precision Helpers (Rules 39 & 91)
// ============================================================================

export function escapeAnkeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function roundToPaise(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function todayIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

// ============================================================================
// 1. Safe Inline Arithmetic Evaluator (Rule 24 / Rule 25 — Zero eval())
// ============================================================================

type MathToken =
  | { type: 'NUM'; value: number }
  | { type: 'OP'; value: '+' | '-' | '*' | '/' }
  | { type: 'PCT' }
  | { type: 'LPAREN' }
  | { type: 'RPAREN' };

function tokenizeMathExpression(expr: string): MathToken[] | null {
  const cleaned = expr
    .replace(/[₹,\s]/g, '')
    .replace(/[×xX]/g, '*')
    .replace(/÷/g, '/');

  if (!cleaned) return null;

  const tokens: MathToken[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dotCount = 0;
      while (i < cleaned.length && ((cleaned[i] >= '0' && cleaned[i] <= '9') || cleaned[i] === '.')) {
        if (cleaned[i] === '.') {
          dotCount += 1;
          if (dotCount > 1) return null;
        }
        numStr += cleaned[i];
        i += 1;
      }
      if (numStr === '.') return null;
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) return null;
      tokens.push({ type: 'NUM', value: parsed });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'OP', value: ch });
      i += 1;
      continue;
    }

    if (ch === '%') {
      tokens.push({ type: 'PCT' });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i += 1;
      continue;
    }

    // Disallow any non-arithmetic characters for strict safety
    return null;
  }

  return tokens;
}

/**
 * Safely evaluates inline arithmetic expressions without using `eval()` or `Function()`.
 * Supports `+`, `-`, `*`, `/`, parentheses, unary signs, comma-formatted numbers,
 * and percentage shorthand (e.g. `"1000+18%"` -> `1180`, `"500*12"` -> `6000`, `"15000/1.18"` -> `12711.86`).
 * Returns a 2-decimal rounded number (1-paisa accuracy) or `null` if invalid.
 */
export function evaluateMathInput(rawValue: string): number | null {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const tokens = tokenizeMathExpression(trimmed);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;

  const peek = (): MathToken | undefined => tokens[pos];
  const consume = (): MathToken => tokens[pos++];

  const parsePrimary = (): { value: number; isPercent: boolean } | null => {
    const tok = peek();
    if (!tok) return null;

    if (tok.type === 'NUM') {
      consume();
      let isPercent = false;
      if (peek()?.type === 'PCT') {
        consume();
        isPercent = true;
      }
      return { value: tok.value, isPercent };
    }

    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseAddSub();
      if (inner === null) return null;
      if (peek()?.type !== 'RPAREN') return null;
      consume();
      let isPercent = false;
      if (peek()?.type === 'PCT') {
        consume();
        isPercent = true;
      }
      return { value: inner, isPercent };
    }

    return null;
  };

  const parseUnary = (): { value: number; isPercent: boolean } | null => {
    const tok = peek();
    if (tok && tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const operand = parseUnary();
      if (!operand) return null;
      return {
        value: tok.value === '-' ? -operand.value : operand.value,
        isPercent: operand.isPercent,
      };
    }
    return parsePrimary();
  };

  const parseMulDiv = (): { value: number; isPercent: boolean } | null => {
    const leftNode = parseUnary();
    if (!leftNode) return null;

    let leftVal = leftNode.isPercent ? leftNode.value / 100 : leftNode.value;
    let leftWasStandalonePercent = leftNode.isPercent;

    while (true) {
      const tok = peek();
      if (!tok || tok.type !== 'OP' || (tok.value !== '*' && tok.value !== '/')) {
        break;
      }
      consume();
      const rightNode = parseUnary();
      if (!rightNode) return null;

      const rightVal = rightNode.isPercent ? rightNode.value / 100 : rightNode.value;
      if (tok.value === '*') {
        leftVal = leftVal * rightVal;
      } else {
        if (rightVal === 0) return null;
        leftVal = leftVal / rightVal;
      }
      leftWasStandalonePercent = false;
    }

    return {
      value: leftWasStandalonePercent ? leftNode.value : leftVal,
      isPercent: leftWasStandalonePercent,
    };
  };

  const parseAddSub = (): number | null => {
    const leftNode = parseMulDiv();
    if (!leftNode) return null;

    let total = leftNode.isPercent ? leftNode.value / 100 : leftNode.value;

    while (true) {
      const tok = peek();
      if (!tok || tok.type !== 'OP' || (tok.value !== '+' && tok.value !== '-')) {
        break;
      }
      consume();
      const rightNode = parseMulDiv();
      if (!rightNode) return null;

      // In additive expressions, "1000+18%" adds 18% of 1000 (= 180)
      const rhs = rightNode.isPercent ? (total * rightNode.value) / 100 : rightNode.value;
      total = tok.value === '+' ? total + rhs : total - rhs;
    }

    return total;
  };

  const result = parseAddSub();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }

  const rounded = roundToPaise(result);
  return Object.is(rounded, -0) ? 0 : rounded;
}

// ============================================================================
// 2. Smart Date Shorthand Parser (Rule 22 / Rule 23)
// ============================================================================

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIsoCalendar(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return isValidCalendarDate(year, month, day) ? { year, month, day } : null;
}

function resolveFyStart(
  current: { year: number; month: number; day: number },
  fyStart?: string
): { year: number; month: number } {
  if (fyStart) {
    const iso = parseIsoParts(fyStart);
    if (iso) return { year: iso.year, month: iso.month };
    const fyShort = /^(\d{2,4})[-/](\d{2,4})$/.exec(fyStart.trim());
    if (fyShort) {
      const y = Number(fyShort[1]);
      return { year: y < 100 ? 2000 + y : y, month: 4 };
    }
  }
  // Default Indian Financial Year: 1 Apr – 31 Mar (Rule 12)
  const startYear = current.month >= 4 ? current.year : current.year - 1;
  return { year: startYear, month: 4 };
}

function parseMonthToken(token: string): number | null {
  const trimmed = token.trim().toLowerCase();
  if (/^\d{1,2}$/.test(trimmed)) {
    const m = Number(trimmed);
    return m >= 1 && m <= 12 ? m : null;
  }
  return MONTH_NAME_MAP[trimmed] ?? null;
}

function expandYearToken(token: string): number | null {
  const trimmed = token.trim();
  if (/^\d{4}$/.test(trimmed)) return Number(trimmed);
  if (/^\d{2}$/.test(trimmed)) return 2000 + Number(trimmed);
  return null;
}

/**
 * Parses high-speed accounting date shorthand into `YYYY-MM-DD`:
 * - `"+"` / `"-"` / `"+3"` / `"-7"` -> offset days from `currentIsoDate`
 * - `"t"` / `"today"` -> today's ISO date
 * - `"5"` -> 5th day of active month in `currentIsoDate`
 * - `"5-12"`, `"5/12"`, `"5.12"`, `"5 dec"` -> resolves year cleanly inside active FY (`fyStart`)
 * - `"5-12-26"`, `"05/12/2026"`, `"2026-12-05"` -> explicit full date
 * Returns `null` if invalid or non-existent calendar date (e.g. `"31-02"`).
 */
export function parseSmartDate(
  input: string,
  currentIsoDate?: string,
  fyStart?: string
): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  const baseIso = currentIsoDate && parseIsoParts(currentIsoDate) ? currentIsoDate : todayIsoDate();
  const base = parseIsoParts(baseIso);
  if (!base) return null;

  const lower = raw.toLowerCase();
  if (lower === 't' || lower === 'today') {
    return todayIsoDate();
  }

  // Relative day step: "+", "-", "+5", "-3"
  const relMatch = /^([+-])(\d*)$/.exec(raw);
  if (relMatch) {
    const sign = relMatch[1] === '+' ? 1 : -1;
    const step = relMatch[2] ? Number(relMatch[2]) : 1;
    if (!Number.isFinite(step) || step > 36500) return null;
    const dt = new Date(Date.UTC(base.year, base.month - 1, base.day + sign * step));
    return formatIsoCalendar(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  // Already ISO YYYY-MM-DD
  const isoParts = parseIsoParts(raw);
  if (isoParts) {
    return formatIsoCalendar(isoParts.year, isoParts.month, isoParts.day);
  }

  // Day-only shorthand: "5" -> 5th of active month
  if (/^\d{1,2}$/.test(raw)) {
    const day = Number(raw);
    return isValidCalendarDate(base.year, base.month, day)
      ? formatIsoCalendar(base.year, base.month, day)
      : null;
  }

  // Split by "-", "/", ".", or whitespace
  const parts = raw.split(/[-/.\s]+/).filter(Boolean);

  if (parts.length === 2) {
    const day = Number(parts[0]);
    const month = parseMonthToken(parts[1]);
    if (!Number.isInteger(day) || month === null) return null;
    const fy = resolveFyStart(base, fyStart);
    const resolvedYear = month >= fy.month ? fy.year : fy.year + 1;
    return isValidCalendarDate(resolvedYear, month, day)
      ? formatIsoCalendar(resolvedYear, month, day)
      : null;
  }

  if (parts.length === 3) {
    // Support YYYY/MM/DD as well as DD-MM-YYYY or DD-Mon-YY
    if (/^\d{4}$/.test(parts[0])) {
      const year = Number(parts[0]);
      const month = parseMonthToken(parts[1]);
      const day = Number(parts[2]);
      if (month === null || !Number.isInteger(day)) return null;
      return isValidCalendarDate(year, month, day)
        ? formatIsoCalendar(year, month, day)
        : null;
    }

    const day = Number(parts[0]);
    const month = parseMonthToken(parts[1]);
    const year = expandYearToken(parts[2]);
    if (!Number.isInteger(day) || month === null || year === null) return null;
    return isValidCalendarDate(year, month, day)
      ? formatIsoCalendar(year, month, day)
      : null;
  }

  return null;
}

// ============================================================================
// 3. Non-Blocking 2-Second Corner Toast Notifications (Rule 25 / Rule 26)
// ============================================================================

const TOAST_CONTAINER_ID = 'anke-ui-toast-container';
const MAX_ACTIVE_TOASTS = 4;

export function showToast(
  message: string,
  type: AnkeToastType = 'info',
  durationMs = 2000
): void {
  if (typeof document === 'undefined' || !document.body) return;
  const text = String(message || '').trim();
  if (!text) return;

  let container = document.getElementById(TOAST_CONTAINER_ID);
  if (!container) {
    container = document.createElement('div');
    container.id = TOAST_CONTAINER_ID;
    container.className = 'anke-toast-container anke-no-print';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }

  // Cap stack cleanly so rapid keyboard actions never flood the viewport
  while (container.children.length >= MAX_ACTIVE_TOASTS && container.firstElementChild) {
    container.firstElementChild.remove();
  }

  const toast = document.createElement('div');
  toast.className = `anke-toast anke-toast-${type}`;
  toast.textContent = text;
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add('is-visible');
  });

  const safeDuration = Math.max(800, Number(durationMs) || 2000);
  window.setTimeout(() => {
    toast.classList.remove('is-visible');
    toast.classList.add('is-leaving');
    window.setTimeout(() => {
      toast.remove();
    }, 180);
  }, safeDuration);
}

export interface AnkeSavePromptOptions {
  title?: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel?: () => void;
}

/**
 * Keyboard-first inline Accept? [Yes (Enter) / No (Esc)] save confirmation prompt.
 * Never uses browser window.confirm() (Rule 26).
 */
export function openInlineSaveConfirmPrompt(options: AnkeSavePromptOptions): { close: () => void } {
  if (typeof document === 'undefined' || !document.body) {
    options.onConfirm();
    return { close: () => {} };
  }

  document.querySelectorAll('.anke-save-prompt-backdrop').forEach((el) => el.remove());

  const prevFocused = document.activeElement as HTMLElement | null;
  const backdrop = document.createElement('div');
  backdrop.className = 'anke-save-prompt-backdrop anke-no-print';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="anke-save-prompt">
      <div class="anke-save-prompt-head">
        <span>${escapeAnkeHtml(options.title || 'Accept Voucher?')}</span>
        <span style="font-size: 10px; color: #D4AF37;">Enter = Yes · Esc = No</span>
      </div>
      <div class="anke-save-prompt-body">
        ${escapeAnkeHtml(options.message || 'Save this voucher to the encrypted company vault?')}
      </div>
      <div class="anke-save-prompt-actions">
        <button type="button" class="anke-btn" data-save-prompt-no="1">${escapeAnkeHtml(options.cancelLabel || 'No (Esc)')}</button>
        <button type="button" class="anke-btn anke-btn-primary" data-save-prompt-yes="1">${escapeAnkeHtml(options.confirmLabel || 'Yes, Save (Enter)')}</button>
      </div>
    </div>
  `;

  let closed = false;
  const cleanup = (restoreFocus: boolean) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (restoreFocus && prevFocused && typeof prevFocused.focus === 'function') {
      prevFocused.focus();
    }
  };

  const confirm = () => {
    cleanup(false);
    options.onConfirm();
  };

  const cancel = () => {
    cleanup(true);
    options.onCancel?.();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (!ev || typeof ev.key !== 'string') return;
    const k = ev.key.toLowerCase();
    if (ev.key === 'Enter' || k === 'y') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      confirm();
    } else if (ev.key === 'Escape' || k === 'n') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      cancel();
    }
  };

  backdrop.querySelector('[data-save-prompt-yes="1"]')?.addEventListener('click', confirm);
  backdrop.querySelector('[data-save-prompt-no="1"]')?.addEventListener('click', cancel);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) cancel();
  });

  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onKey, true);
  backdrop.querySelector<HTMLButtonElement>('[data-save-prompt-yes="1"]')?.focus();

  return { close: () => cleanup(false) };
}

// ============================================================================
// 4. Unified Workspace Shell Renderer (Rule 1 & Rule 2)
// ============================================================================

function renderSidebarHtml(
  brandTitle: string,
  sections: AnkeSidebarSection[]
): string {
  const sectionsHtml = sections
    .map((sec) => {
      const itemsHtml = sec.items
        .map(
          (item) => `
          <button
            type="button"
            data-anke-sidebar-id="${escapeAnkeHtml(item.id)}"
            ${item.disabled ? 'disabled' : ''}
            class="anke-nav-item ${item.active ? 'is-active' : ''}"
          >
            <span>${escapeAnkeHtml(item.label)}</span>
            ${item.shortcut ? `<span class="anke-kbd">${escapeAnkeHtml(item.shortcut)}</span>` : ''}
          </button>`
        )
        .join('');

      return `
        <div class="anke-sidebar-section">
          <div class="anke-sidebar-heading">${escapeAnkeHtml(sec.title)}</div>
          ${itemsHtml}
        </div>
      `;
    })
    .join('');

  return `
    <aside class="anke-sidebar anke-no-print" data-anke-region="sidebar">
      <div class="anke-sidebar-brand">
        <span class="anke-sidebar-brand-title">${escapeAnkeHtml(brandTitle)}</span>
        <span class="anke-badge anke-badge-gold">OS</span>
      </div>
      ${sectionsHtml}
    </aside>
  `;
}

function renderTopbarShortcutsHtml(actions: AnkeShortcutAction[]): string {
  return actions
    .map(
      (act) => `
      <button
        type="button"
        data-anke-topbar-id="${escapeAnkeHtml(act.id)}"
        ${act.title ? `title="${escapeAnkeHtml(act.title)}"` : ''}
        ${act.disabled ? 'disabled' : ''}
        class="anke-topbar-btn"
      >
        ${act.shortcut ? `<span class="anke-topbar-btn-key">${escapeAnkeHtml(act.shortcut)}</span>` : ''}
        <span>${escapeAnkeHtml(act.label)}</span>
      </button>`
    )
    .join('');
}

function renderFooterActionsHtml(actions: AnkeShortcutAction[]): string {
  return actions
    .map((act) => {
      const variantClass = act.variant === 'primary' ? 'anke-btn anke-btn-primary' : 'anke-btn';
      const shortcutText = act.shortcut ? ` [${escapeAnkeHtml(act.shortcut)}]` : '';
      return `
        <button
          type="button"
          data-anke-footer-id="${escapeAnkeHtml(act.id)}"
          ${act.title ? `title="${escapeAnkeHtml(act.title)}"` : ''}
          ${act.disabled ? 'disabled' : ''}
          class="${variantClass}"
        >${escapeAnkeHtml(act.label)}${shortcutText}</button>
      `;
    })
    .join('');
}

export function renderAnkeShell(config: AnkeShellConfig): AnkeShellHandles {
  const brandTitle = config.brandTitle || 'Anke Cloud OS';
  const sidebarSections = config.sidebarSections || [];
  const topbarShortcuts = config.topbarShortcuts || [];
  const footerActions = config.footerActions || [];
  const drawer = config.leftDrawer || {
    open: false,
    title: 'Selection List',
    subtitle: '',
    createLabel: '+ Alt+C',
    optionsHtml: '',
    contextHintHtml: '',
  };

  const privacyActive = isPrivacyMaskEnabled();
  const html = `
    <div class="anke-shell${privacyActive ? ' anke-privacy-masked' : ''}" data-anke-shell="1" data-anke-privacy-masked="${privacyActive ? 'true' : 'false'}">
      ${sidebarSections.length > 0 ? renderSidebarHtml(brandTitle, sidebarSections) : ''}

      <aside
        class="anke-left-drawer anke-no-print ${drawer.open ? '' : 'is-hidden'}"
        data-anke-region="left-drawer"
        aria-label="${escapeAnkeHtml(drawer.title)}"
      >
        <div class="anke-left-drawer-header">
          <div class="anke-left-drawer-heading">
            <div class="anke-left-drawer-title" data-anke-drawer-title="1">${escapeAnkeHtml(drawer.title)}</div>
            <div class="anke-left-drawer-sub" data-anke-drawer-sub="1">${escapeAnkeHtml(drawer.subtitle || '')}</div>
          </div>
          <div class="anke-fuzzy-header-actions">
            ${
              drawer.createLabel
                ? `<button type="button" class="anke-left-drawer-create" data-anke-drawer-create="1">${escapeAnkeHtml(drawer.createLabel)}</button>`
                : ''
            }
            <button type="button" class="anke-fuzzy-close-btn" data-anke-drawer-close="1" title="Close (Esc)" aria-label="Close selection drawer">&times;</button>
          </div>
        </div>
        <div class="anke-left-drawer-body" data-anke-drawer-body="1">
          ${
            drawer.optionsHtml ||
            (drawer.emptyMessage
              ? `<div class="anke-left-drawer-empty">${escapeAnkeHtml(drawer.emptyMessage)}</div>`
              : '')
          }
        </div>
        <div class="anke-fuzzy-context ${drawer.contextHintHtml ? '' : 'is-hidden'}" data-anke-drawer-context="1">
          ${drawer.contextHintHtml || ''}
        </div>
      </aside>

      <div class="anke-workspace">
        <header class="anke-topbar anke-no-print" data-anke-region="topbar">
          <div class="anke-topbar-left">
            <span class="anke-badge anke-badge-maroon">${escapeAnkeHtml(config.screenBadge)}</span>
            ${config.alterationBadge ? `<span class="anke-badge anke-badge-gold">[Alteration]</span>` : ''}
            ${config.screenTitle ? `<span class="anke-badge anke-badge-outline">${escapeAnkeHtml(config.screenTitle)}</span>` : ''}
            ${
              topbarShortcuts.length > 0
                ? `<div class="anke-topbar-shortcuts">${renderTopbarShortcutsHtml(topbarShortcuts)}</div>`
                : ''
            }
          </div>
          <div class="anke-topbar-right">
            ${config.showPrivacyToggle !== false ? renderPrivacyMaskToggleHtml(privacyActive) : ''}
            ${config.topbarMetaHtml || ''}
          </div>
        </header>

        <div class="anke-body">
          <main class="anke-main" data-anke-region="main">
            ${config.mainHtml || ''}
          </main>
        </div>

        <footer class="anke-footer anke-no-print" data-anke-region="footer">
          <div class="anke-footer-left">
            ${config.footerLeftHtml || ''}
          </div>
          <div class="anke-footer-right">
            ${config.footerSummaryHtml || ''}
            ${renderFooterActionsHtml(footerActions)}
          </div>
        </footer>
      </div>
    </div>
  `;

  let rootEl: HTMLElement | null = null;
  let sidebarEl: HTMLElement | null = null;
  let topbarEl: HTMLElement | null = null;
  let mainEl: HTMLElement | null = null;
  let leftDrawerEl: HTMLElement | null = null;
  let leftDrawerBodyEl: HTMLElement | null = null;
  let leftDrawerContextEl: HTMLElement | null = null;
  let footerEl: HTMLElement | null = null;

  const cleanups: Array<() => void> = [];

  if (config.container) {
    config.container.innerHTML = html;
    rootEl = config.container.querySelector<HTMLElement>('[data-anke-shell="1"]');
    sidebarEl = rootEl?.querySelector<HTMLElement>('[data-anke-region="sidebar"]') || null;
    topbarEl = rootEl?.querySelector<HTMLElement>('[data-anke-region="topbar"]') || null;
    mainEl = rootEl?.querySelector<HTMLElement>('[data-anke-region="main"]') || null;
    leftDrawerEl = rootEl?.querySelector<HTMLElement>('[data-anke-region="left-drawer"]') || null;
    leftDrawerBodyEl = rootEl?.querySelector<HTMLElement>('[data-anke-drawer-body="1"]') || null;
    leftDrawerContextEl = rootEl?.querySelector<HTMLElement>('[data-anke-drawer-context="1"]') || null;
    footerEl = rootEl?.querySelector<HTMLElement>('[data-anke-region="footer"]') || null;

    // Bind sidebar clicks
    const sidebarMap = new Map<string, AnkeSidebarItem>();
    for (const sec of sidebarSections) {
      for (const item of sec.items) sidebarMap.set(item.id, item);
    }
    sidebarEl?.querySelectorAll<HTMLElement>('[data-anke-sidebar-id]').forEach((btn) => {
      const id = btn.getAttribute('data-anke-sidebar-id') || '';
      const item = sidebarMap.get(id);
      if (!item?.onClick) return;
      const listener = () => item.onClick?.();
      btn.addEventListener('click', listener);
      cleanups.push(() => btn.removeEventListener('click', listener));
    });

    // Bind topbar clicks
    const topbarMap = new Map<string, AnkeShortcutAction>(topbarShortcuts.map((a) => [a.id, a]));
    topbarEl?.querySelectorAll<HTMLElement>('[data-anke-topbar-id]').forEach((btn) => {
      const id = btn.getAttribute('data-anke-topbar-id') || '';
      const act = topbarMap.get(id);
      if (!act?.onClick) return;
      const listener = () => act.onClick?.();
      btn.addEventListener('click', listener);
      cleanups.push(() => btn.removeEventListener('click', listener));
    });

    // Bind footer clicks
    const footerMap = new Map<string, AnkeShortcutAction>(footerActions.map((a) => [a.id, a]));
    footerEl?.querySelectorAll<HTMLElement>('[data-anke-footer-id]').forEach((btn) => {
      const id = btn.getAttribute('data-anke-footer-id') || '';
      const act = footerMap.get(id);
      if (!act?.onClick) return;
      const listener = () => act.onClick?.();
      btn.addEventListener('click', listener);
      cleanups.push(() => btn.removeEventListener('click', listener));
    });

    // Bind left-drawer Create button
    const createBtn = leftDrawerEl?.querySelector<HTMLElement>('[data-anke-drawer-create="1"]');
    if (createBtn && drawer.onCreateClick) {
      const listener = (e: MouseEvent) => {
        e.preventDefault();
        drawer.onCreateClick?.();
      };
      createBtn.addEventListener('mousedown', listener);
      cleanups.push(() => createBtn.removeEventListener('mousedown', listener));
    }

    // Bind left-drawer Close button
    const closeBtn = leftDrawerEl?.querySelector<HTMLElement>('[data-anke-drawer-close="1"]');
    if (closeBtn) {
      const listener = (e: MouseEvent) => {
        e.preventDefault();
        setLeftDrawerOpen(false);
        drawer.onCloseClick?.();
      };
      closeBtn.addEventListener('mousedown', listener);
      cleanups.push(() => closeBtn.removeEventListener('mousedown', listener));
    }

    // Bind Privacy Mask topbar toggle (Rule 64)
    const privacyBtn = topbarEl?.querySelector<HTMLElement>('[data-anke-privacy-toggle="1"]');
    if (privacyBtn) {
      const listener = () => {
        const next = togglePrivacyMask(undefined, { shellEl: rootEl });
        config.onPrivacyToggle?.(next);
      };
      privacyBtn.addEventListener('click', listener);
      cleanups.push(() => privacyBtn.removeEventListener('click', listener));
    }

    // Portal selection drawer into the 260px Anke Magic Right Rail (State D: Zero Workspace Overlap)
    const railSlot =
      typeof document !== 'undefined'
        ? document.getElementById('anke-magic-rail-drawer-slot')
        : null;
    if (leftDrawerEl && railSlot) {
      leftDrawerEl.classList.add('is-in-rail');
      railSlot.appendChild(leftDrawerEl);
      syncAnkeMagicRailDrawerState();
      cleanups.push(() => {
        if (leftDrawerEl && leftDrawerEl.parentElement === railSlot) {
          leftDrawerEl.remove();
        }
        syncAnkeMagicRailDrawerState();
      });
    }

    // Attach Adaptive Desktop + Tablet/Mobile Viewport Guard (Rule 89)
    if (rootEl) {
      const viewportHandle = attachAdaptiveViewportGuard(rootEl);
      cleanups.push(() => viewportHandle.destroy());
    }
  }

  const setLeftDrawerOpen = (open: boolean): void => {
    if (!leftDrawerEl) return;
    leftDrawerEl.classList.toggle('is-hidden', !open);
    syncAnkeMagicRailDrawerState();
  };

  const updateLeftDrawer = (update: Partial<AnkeLeftDrawerConfig>): void => {
    if (!leftDrawerEl) return;
    if (typeof update.open === 'boolean') {
      setLeftDrawerOpen(update.open);
    }
    if (update.title !== undefined) {
      const titleEl = leftDrawerEl.querySelector<HTMLElement>('[data-anke-drawer-title="1"]');
      if (titleEl) titleEl.textContent = update.title;
    }
    if (update.subtitle !== undefined) {
      const subEl = leftDrawerEl.querySelector<HTMLElement>('[data-anke-drawer-sub="1"]');
      if (subEl) subEl.textContent = update.subtitle;
    }
    if (update.createLabel !== undefined) {
      const createBtn = leftDrawerEl.querySelector<HTMLElement>('[data-anke-drawer-create="1"]');
      if (createBtn) createBtn.textContent = update.createLabel;
    }
    if (update.optionsHtml !== undefined && leftDrawerBodyEl) {
      leftDrawerBodyEl.innerHTML = update.optionsHtml;
    }
    if (update.contextHintHtml !== undefined && leftDrawerContextEl) {
      leftDrawerContextEl.innerHTML = update.contextHintHtml;
      leftDrawerContextEl.classList.toggle('is-hidden', !update.contextHintHtml.trim());
    }
  };

  const destroy = (): void => {
    for (const fn of cleanups) fn();
    cleanups.length = 0;
  };

  return {
    html,
    rootEl,
    sidebarEl,
    topbarEl,
    mainEl,
    leftDrawerEl,
    leftDrawerBodyEl,
    leftDrawerContextEl,
    footerEl,
    setLeftDrawerOpen,
    updateLeftDrawer,
    destroy,
  };
}

// ============================================================================
// 5. Universal 4-Way Keyboard Engine (Rule 3 & Rule 16)
// ============================================================================

const NAV_SELECTOR =
  '[data-anke-nav="1"], [data-anke-drill="1"], input.anke-input, select.anke-select, textarea.anke-textarea';

function isElementVisibleAndEnabled(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.getAttribute('tabindex') === '-1') return false;
  if (el instanceof HTMLInputElement && el.type === 'hidden') return false;
  if (el.classList.contains('is-hidden') || el.classList.contains('hidden')) return false;

  // Check computed visibility (handles JSDOM gracefully when getBoundingClientRect is zeroed)
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    let curr: HTMLElement | null = el;
    while (curr) {
      const style = window.getComputedStyle(curr);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      curr = curr.parentElement;
    }
  }
  return true;
}

function getNavigableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(NAV_SELECTOR));
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];
  for (const el of nodes) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (isElementVisibleAndEnabled(el)) {
      result.push(el);
    }
  }
  return result;
}

function focusElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  el.focus();
  if (el instanceof HTMLInputElement && el.type !== 'date' && el.type !== 'checkbox' && el.type !== 'radio') {
    try {
      el.select();
    } catch {
      // Ignore input types that reject select()
    }
  }
  return true;
}

function isAtHorizontalBoundary(el: HTMLElement, direction: 'left' | 'right'): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    return true;
  }

  // Native date/number inputs often return null for selectionStart; allow smooth navigation
  if (el instanceof HTMLInputElement && (el.type === 'date' || el.type === 'number')) {
    return true;
  }

  const start = el.selectionStart;
  const end = el.selectionEnd;
  const len = el.value.length;

  if (start === null || end === null) return true;

  // When whole text is highlighted (after auto-select on focus), let horizontal arrows move immediately
  if (start === 0 && end === len) return true;

  if (direction === 'left') return start === 0 && end === 0;
  return start === len && end === len;
}

function findVerticalTarget(
  all: HTMLElement[],
  current: HTMLElement,
  delta: 1 | -1
): HTMLElement | null {
  const currIdx = all.indexOf(current);
  if (currIdx < 0) return null;

  // 1. Explicit grid coordinates (data-anke-row + data-anke-col)
  const rowAttr = current.getAttribute('data-anke-row');
  const colAttr = current.getAttribute('data-anke-col');
  if (rowAttr !== null && colAttr !== null) {
    const currRow = Number(rowAttr);
    if (Number.isFinite(currRow)) {
      const targetRow = currRow + delta;
      const sameCol = all.find(
        (el) =>
          el.getAttribute('data-anke-row') === String(targetRow) &&
          el.getAttribute('data-anke-col') === colAttr
      );
      if (sameCol) return sameCol;

      // Fallback: first visible cell on targetRow if exact column is hidden on that row
      const anyOnTargetRow = all.find(
        (el) => el.getAttribute('data-anke-row') === String(targetRow)
      );
      if (anyOnTargetRow) return anyOnTargetRow;
    }
  }

  // 2. Geometric vertical nearest-column fallback (works across mixed sections & report rows)
  const currRect = current.getBoundingClientRect();
  const hasLayout = currRect.width > 0 || currRect.height > 0;
  if (hasLayout) {
    const currCenterX = currRect.left + currRect.width / 2;
    const currCenterY = currRect.top + currRect.height / 2;
    const candidates = all.filter((el) => {
      if (el === current) return false;
      const r = el.getBoundingClientRect();
      const cy = r.top + r.height / 2;
      return delta > 0 ? cy > currCenterY + 6 : cy < currCenterY - 6;
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const dyA = Math.abs(ra.top + ra.height / 2 - currCenterY);
        const dyB = Math.abs(rb.top + rb.height / 2 - currCenterY);
        // Prefer closest visual row band first, then closest horizontal column alignment
        if (Math.abs(dyA - dyB) > 12) return dyA - dyB;
        const dxA = Math.abs(ra.left + ra.width / 2 - currCenterX);
        const dxB = Math.abs(rb.left + rb.width / 2 - currCenterX);
        return dxA - dxB;
      });
      return candidates[0];
    }
  }

  // 3. Linear DOM fallback
  const nextIdx = currIdx + delta;
  return nextIdx >= 0 && nextIdx < all.length ? all[nextIdx] : null;
}

function findHorizontalTarget(
  all: HTMLElement[],
  current: HTMLElement,
  delta: 1 | -1
): HTMLElement | null {
  const currIdx = all.indexOf(current);
  if (currIdx < 0) return null;

  const rowAttr = current.getAttribute('data-anke-row');
  if (rowAttr !== null) {
    const sameRow = all.filter((el) => el.getAttribute('data-anke-row') === rowAttr);
    const idxInRow = sameRow.indexOf(current);
    const nextInRow = idxInRow + delta;
    if (nextInRow >= 0 && nextInRow < sameRow.length) {
      return sameRow[nextInRow];
    }
    return null;
  }

  const nextIdx = currIdx + delta;
  return nextIdx >= 0 && nextIdx < all.length ? all[nextIdx] : null;
}

function applyInlineEvaluators(
  activeEl: HTMLElement,
  handlers: AnkeKeyboardHandlers
): void {
  if (!(activeEl instanceof HTMLInputElement)) return;

  // Inline Arithmetic Evaluator (Rule 24 / Rule 25)
  const wantsMath =
    activeEl.hasAttribute('data-anke-math') ||
    (activeEl.type === 'text' && activeEl.inputMode === 'decimal');
  if (wantsMath && /[+\-*/×÷%()]/.test(activeEl.value)) {
    const evaluated = evaluateMathInput(activeEl.value);
    if (evaluated !== null) {
      activeEl.value = String(evaluated);
      activeEl.dispatchEvent(new Event('input', { bubbles: true }));
      activeEl.dispatchEvent(new Event('change', { bubbles: true }));
      handlers.onMathEvaluated?.(activeEl, evaluated);
    }
  }

  // Smart Date Shorthand Parser (Rule 22 / Rule 23)
  if (activeEl.hasAttribute('data-anke-date') && activeEl.value.trim()) {
    const currentIso = handlers.getCurrentIsoDate?.();
    const fyStart = handlers.getFyStart?.();
    const parsed = parseSmartDate(activeEl.value, currentIso, fyStart);
    if (parsed) {
      activeEl.value = parsed;
      activeEl.dispatchEvent(new Event('input', { bubbles: true }));
      activeEl.dispatchEvent(new Event('change', { bubbles: true }));
      handlers.onDateParsed?.(activeEl, parsed);
    }
  }
}

export function attachUniversalAnkeKeyboard(
  container: HTMLElement,
  handlers: AnkeKeyboardHandlers = {}
): AnkeKeyboardController {
  const focusFirst = (): boolean => {
    const list = getNavigableElements(container);
    return focusElement(list[0] || null);
  };

  const focusNext = (fromEl?: HTMLElement | null): boolean => {
    const list = getNavigableElements(container);
    if (list.length === 0) return false;
    const base = fromEl || (document.activeElement as HTMLElement | null);
    const idx = base ? list.indexOf(base) : -1;
    if (idx >= 0 && idx + 1 < list.length) {
      return focusElement(list[idx + 1]);
    }
    return false;
  };

  const focusPrev = (fromEl?: HTMLElement | null): boolean => {
    const list = getNavigableElements(container);
    if (list.length === 0) return false;
    const base = fromEl || (document.activeElement as HTMLElement | null);
    const idx = base ? list.indexOf(base) : -1;
    if (idx > 0) {
      return focusElement(list[idx - 1]);
    }
    return false;
  };

  const onKeydown = (e: KeyboardEvent): void => {
    if (!e || typeof e.key !== 'string') return;
    const key = e.key;
    const isMod = e.ctrlKey || e.metaKey;
    const activeEl = document.activeElement as HTMLElement | null;

    // 1. Escape -> Step back cleanly
    if (key === 'Escape') {
      if (handlers.onEscape) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onEscape();
      }
      return;
    }

    // 2. Global Accounting Shortcuts (Rule 3)
    if (isMod && (key === 'a' || key === 'A')) {
      if (handlers.onSave) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onSave();
      }
      return;
    }

    if (isMod && key === 'Enter') {
      if (handlers.onAlter) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onAlter(activeEl);
      }
      return;
    }

    if (e.altKey && (key === 'c' || key === 'C')) {
      if (handlers.onCreateMaster) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onCreateMaster(activeEl);
      }
      return;
    }

    if (key === 'F2' && !isMod && !e.altKey) {
      if (handlers.onDateShortcut) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onDateShortcut();
      }
      return;
    }

    if (key === 'F2' && e.altKey && !isMod) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onPeriodShortcut) {
        handlers.onPeriodShortcut();
      } else if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('anke:open-alt-f2-period'));
      }
      return;
    }

    if (key === 'F3' && !isMod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onSwitchCompany) {
        handlers.onSwitchCompany();
      } else if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('anke:open-f3-switcher'));
      }
      return;
    }

    if (isMod && (key === 'h' || key === 'H')) {
      if (handlers.onChangeMode) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onChangeMode();
      }
      return;
    }

    if ((isMod || e.altKey) && (key === 'p' || key === 'P')) {
      if (handlers.onPrint) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onPrint();
      }
      return;
    }

    if (e.altKey && (key === 'g' || key === 'G')) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onGoTo) {
        handlers.onGoTo();
      } else if (activeGoToHandle?.isOpen()) {
        closeAnkeGoToPalette();
      } else {
        openAnkeGoToPalette({
          items: handlers.goToItems,
          onNavigate: handlers.onGoToNavigate,
        });
      }
      return;
    }

    if ((isMod || e.altKey) && (key === 'r' || key === 'R')) {
      if (handlers.onRepeatNarration) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onRepeatNarration(e.altKey && !isMod);
      }
      return;
    }

    if (e.altKey && key === '2') {
      if (handlers.onDuplicate) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onDuplicate();
      }
      return;
    }

    if (isMod && (key === 'f' || key === 'F')) {
      if (handlers.onFilter) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onFilter();
      }
      return;
    }

    if (key === 'F1' && !isMod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onHelp) {
        handlers.onHelp();
      } else if (activeShortcutGuideHandle?.isOpen()) {
        closeAnkeShortcutGuide();
      } else {
        openAnkeShortcutGuide({
          screenName: handlers.screenName,
          extraShortcuts: handlers.extraShortcuts,
        });
      }
      return;
    }

    if (key === 'F11' && !isMod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onCompanyFeatures) {
        handlers.onCompanyFeatures();
      } else if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('anke:open-f11-features'));
      }
      return;
    }

    if (key === 'F12' && !isMod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onConfigure) {
        handlers.onConfigure();
      } else if (isF12ConfigDrawerOpen()) {
        closeF12ConfigDrawer();
      } else {
        openF12ConfigDrawer(
          handlers.f12ScreenType || handlers.screenName || 'Voucher',
          handlers.getWorkspacePreferences?.() || {},
          (nextPrefs) => {
            handlers.onSaveWorkspacePreferences?.(nextPrefs);
          },
          {
            companyId: handlers.companyId,
            shellEl:
              container.closest<HTMLElement>('.anke-shell') ||
              container.querySelector<HTMLElement>('.anke-shell'),
          }
        );
      }
      return;
    }

    if (isMod && !e.altKey && (key === 'l' || key === 'L')) {
      const activeLock = getActiveScreenLock();
      if (handlers.onLockScreen || activeLock) {
        e.preventDefault();
        e.stopPropagation();
        if (handlers.onLockScreen) {
          handlers.onLockScreen();
        } else {
          activeLock?.lock('manual');
        }
      }
      return;
    }

    if (e.altKey && !isMod && (key === 'm' || key === 'M')) {
      e.preventDefault();
      e.stopPropagation();
      if (handlers.onTogglePrivacyMask) {
        handlers.onTogglePrivacyMask();
      } else {
        const shellEl =
          container.closest<HTMLElement>('.anke-shell') ||
          container.querySelector<HTMLElement>('.anke-shell');
        togglePrivacyMask(undefined, { shellEl });
      }
      return;
    }

    if (!activeEl || !container.contains(activeEl)) return;

    // 3. Natural Backspace (Rule 3): Strictly deletes text inside focused field; NEVER jumps backward
    if (key === 'Backspace') {
      if (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) {
        e.stopPropagation();
      }
      return;
    }

    const isLookupField = activeEl.hasAttribute('data-anke-lookup');
    const drawerOpen = Boolean(
      handlers.isLeftDrawerOpen ? handlers.isLeftDrawerOpen() : handlers.isRightDockOpen?.()
    );
    const moveDrawer = handlers.moveDrawerHighlight || handlers.moveDockHighlight;
    const selectDrawer = handlers.selectDrawerHighlight || handlers.selectDockHighlight;

    // 4. Vertical Arrows (ArrowUp / ArrowDown)
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const delta: 1 | -1 = key === 'ArrowDown' ? 1 : -1;

      if (isLookupField && drawerOpen && moveDrawer?.(delta)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Allow native <select> option browsing only when Alt is held; otherwise traverse rows cleanly
      if (activeEl instanceof HTMLSelectElement && e.altKey) {
        return;
      }

      const list = getNavigableElements(container);
      const target = findVerticalTarget(list, activeEl, delta);
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        focusElement(target);
      }
      return;
    }

    // 5. Horizontal Arrows (ArrowLeft / ArrowRight)
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowLeft' ? 'left' : 'right';
      if (!isAtHorizontalBoundary(activeEl, dir)) {
        return;
      }
      const list = getNavigableElements(container);
      const target = findHorizontalTarget(list, activeEl, dir === 'right' ? 1 : -1);
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        focusElement(target);
      }
      return;
    }

    // 6. Enter -> Select drawer highlight, evaluate math/date, drill-down, or advance focus
    if (key === 'Enter' && !isMod && !e.altKey && !e.shiftKey) {
      if (
        activeEl instanceof HTMLTextAreaElement &&
        !activeEl.hasAttribute('data-anke-enter-submit')
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      if (isLookupField && drawerOpen && selectDrawer?.()) {
        return;
      }

      applyInlineEvaluators(activeEl, handlers);

      if (activeEl.hasAttribute('data-anke-drill') && handlers.onDrillDown?.(activeEl)) {
        return;
      }

      if (activeEl.hasAttribute('data-anke-enter-submit')) {
        handlers.onEnterLastField?.(activeEl);
        return;
      }

      if (!focusNext(activeEl)) {
        handlers.onEnterLastField?.(activeEl);
      }
    }
  };

  container.addEventListener('keydown', onKeydown);

  return {
    destroy: () => {
      container.removeEventListener('keydown', onKeydown);
    },
    focusFirst,
    focusNext,
    focusPrev,
  };
}

// ============================================================================
// 6. Universal Alt+G Go-To Quick Jump Bar (Rules 26 & 27)
// ============================================================================

export const DEFAULT_ANKE_GOTO_ITEMS: readonly AnkeGoToItem[] = [
  // Core Vouchers & Orders
  {
    id: 'create-voucher',
    label: 'Create Voucher',
    category: 'Vouchers',
    shortcut: 'F4–F9',
    description: 'Open voucher entry workspace (Sales, Purchase, Payment, Receipt, Contra, Journal)',
    keywords: 'voucher sales purchase payment receipt contra journal invoice entry create',
    route: 'sales',
  },
  {
    id: 'voucher-contra',
    label: 'Contra Voucher',
    category: 'Vouchers',
    shortcut: 'F4',
    description: 'Cash deposit, withdrawal, and inter-bank fund transfers with denomination slip',
    keywords: 'f4 contra cash bank deposit withdrawal transfer',
    route: 'contra',
  },
  {
    id: 'voucher-payment',
    label: 'Payment Voucher',
    category: 'Vouchers',
    shortcut: 'F5',
    description: 'Single/double-entry supplier, expense, and cheque/NEFT/UPI payments',
    keywords: 'f5 payment pay vendor supplier expense cheque neft upi',
    route: 'payment',
  },
  {
    id: 'voucher-receipt',
    label: 'Receipt Voucher',
    category: 'Vouchers',
    shortcut: 'F6',
    description: 'Customer collections with bill-by-bill allocation and 269ST check',
    keywords: 'f6 receipt receive customer collection cash bank',
    route: 'receipt',
  },
  {
    id: 'voucher-journal',
    label: 'Journal Voucher',
    category: 'Vouchers',
    shortcut: 'F7',
    description: 'Double-entry adjustment, depreciation, accrual, and statutory journals',
    keywords: 'f7 journal adjustment dr cr double entry',
    route: 'journal',
  },
  {
    id: 'voucher-sales',
    label: 'Sales Invoice',
    category: 'Vouchers',
    shortcut: 'F8',
    description: 'GST Tax Invoice / Bill of Supply with item billing, auto tax, and UPI QR',
    keywords: 'f8 sales invoice billing tax invoice bill of supply',
    route: 'sales',
  },
  {
    id: 'voucher-purchase',
    label: 'Purchase Invoice',
    category: 'Vouchers',
    shortcut: 'F9',
    description: 'Inward purchase billing with ITC, landed cost, and supplier bill tracking',
    keywords: 'f9 purchase inward vendor bill itc',
    route: 'purchase',
  },
  {
    id: 'voucher-credit-note',
    label: 'Credit Note',
    category: 'Vouchers',
    shortcut: 'Alt+F6',
    description: 'GST Credit Note linked to original sales invoice and statutory reason code',
    keywords: 'alt+f6 credit note sales return discount cdnr',
    route: 'credit-note',
  },
  {
    id: 'voucher-debit-note',
    label: 'Debit Note',
    category: 'Vouchers',
    shortcut: 'Alt+F5',
    description: 'GST Debit Note linked to original purchase invoice and rate/return reason',
    keywords: 'alt+f5 debit note purchase return rate difference',
    route: 'debit-note',
  },
  {
    id: 'voucher-stock-journal',
    label: 'Stock Journal / Godown Transfer',
    category: 'Vouchers',
    shortcut: 'Alt+F7',
    description: 'Inter-godown stock transfers, consumption, and production entries',
    keywords: 'alt+f7 stock journal godown transfer warehouse movement',
    route: 'stock-journal',
  },
  {
    id: 'voucher-physical-stock',
    label: 'Physical Stock Verification',
    category: 'Vouchers',
    shortcut: 'Alt+F10',
    description: 'Physical inventory audit and automatic shortage/excess reconciliation',
    keywords: 'alt+f10 ctrl+f7 physical stock verification audit inventory count',
    route: 'physical-stock',
  },
  {
    id: 'voucher-sales-order',
    label: 'Sales Order',
    category: 'Vouchers',
    shortcut: 'Ctrl+F8',
    description: 'Customer sales order with stock reservation and due date tracking',
    keywords: 'ctrl+f8 sales order so customer booking reserve',
    route: 'sales-order',
  },
  {
    id: 'voucher-purchase-order',
    label: 'Purchase Order',
    category: 'Vouchers',
    shortcut: 'Ctrl+F9',
    description: 'Supplier purchase order with expected delivery tracking',
    keywords: 'ctrl+f9 purchase order po vendor procurement',
    route: 'purchase-order',
  },
  {
    id: 'voucher-delivery-note',
    label: 'Delivery Note / Challan',
    category: 'Vouchers',
    shortcut: 'Alt+F8',
    description: 'Outward delivery challan and customer Rejection In tracking',
    keywords: 'alt+f8 delivery note challan dispatch rejection in',
    route: 'delivery-note',
  },
  {
    id: 'voucher-receipt-note',
    label: 'Receipt Note / GRN',
    category: 'Vouchers',
    shortcut: 'Alt+F9',
    description: 'Inward goods receipt note and vendor Rejection Out tracking',
    keywords: 'alt+f9 receipt note grn inward challan rejection out',
    route: 'receipt-note',
  },
  {
    id: 'quotation-entry',
    label: 'New Quotation / Proforma Estimate',
    category: 'Vouchers',
    description: 'Create Sales or Purchase Quotation with 1-click Order/Invoice conversion',
    keywords: 'quotation estimate proforma quote proposal',
    route: 'quotation-entry',
  },

  // Masters
  {
    id: 'chart-of-accounts',
    label: 'Chart of Accounts',
    category: 'Masters',
    description: '28-group canonical accounting hierarchy and custom sub-group tree',
    keywords: 'chart of accounts coa groups hierarchy opening balance',
    route: 'chart-of-accounts',
  },
  {
    id: 'ledgers-directory',
    label: 'Ledgers Directory',
    category: 'Masters',
    description: 'Search, create, alter, and inspect all party, bank, tax, and expense ledgers',
    keywords: 'ledgers directory accounts parties debtors creditors',
    route: 'ledgers',
  },
  {
    id: 'stock-items-directory',
    label: 'Stock Items Directory',
    category: 'Masters',
    description: 'Manage inventory SKUs, HSN codes, GST slabs, compound units, and reorder levels',
    keywords: 'stock items inventory products sku hsn units',
    route: 'stock-items',
  },
  {
    id: 'godowns-master',
    label: 'Godowns / Warehouses',
    category: 'Masters',
    description: 'Create and manage multi-godown storage locations and stock distribution',
    keywords: 'godowns warehouses storage locations bins',
    route: 'godowns',
  },
  {
    id: 'price-lists',
    label: 'Price Lists & Slab Pricing',
    category: 'Masters',
    description: 'Dated party-tier and quantity-slab price lists with trade discounts',
    keywords: 'price lists slab wholesale retail distributor rates',
    route: 'price-lists',
  },
  {
    id: 'bom-recipes',
    label: 'BOM Recipes & Manufacturing',
    category: 'Masters',
    description: 'Bill of Materials recipes and manufacturing journal costing',
    keywords: 'bom bill of materials recipe manufacturing production',
    route: 'bom-recipes',
  },
  {
    id: 'numbering-costcenters-budgets',
    label: 'Voucher Numbering, Cost Centers & Budgets',
    category: 'Masters',
    description: 'Custom voucher numbering series, departmental cost centers, and budgets',
    keywords: 'voucher numbering series cost centers budgets variance',
    route: 'numbering-costcenters-budgets',
  },

  // Transactions, Registers & Banking
  {
    id: 'daybook',
    label: 'Daybook / Bill History',
    category: 'Registers',
    shortcut: 'D',
    description: 'Chronological voucher register with instant alteration & duplication',
    keywords: 'daybook bill history register vouchers list transactions saved',
    route: 'daybook',
  },
  {
    id: 'ledger-vouchers',
    label: 'Ledger Vouchers',
    category: 'Registers',
    shortcut: 'L',
    description: 'Party or account-wise running ledger statement and bill-by-bill view',
    keywords: 'ledger vouchers statement account party debtor creditor running balance',
    route: 'ledgers',
  },
  {
    id: 'quotations-register',
    label: 'Quotations & Estimates Register',
    category: 'Registers',
    description: 'Track open, accepted, expired, and converted quotations/proforma estimates',
    keywords: 'quotations register estimates proforma convert',
    route: 'quotations',
  },
  {
    id: 'pending-orders',
    label: 'Pending Orders Register',
    category: 'Registers',
    description: 'Track pending Sales & Purchase Orders with stock reservation and instant conversion',
    keywords: 'pending orders sales order purchase order backlog fulfill',
    route: 'pending-orders',
  },
  {
    id: 'pending-challans',
    label: 'Pending Challans Register',
    category: 'Registers',
    description: 'Unbilled Delivery Notes & Receipt Notes ready for invoice conversion',
    keywords: 'pending challans delivery note receipt note unbilled',
    route: 'pending-challans',
  },
  {
    id: 'bank-reconciliation',
    label: 'Bank Reconciliation (BRS)',
    category: 'Banking',
    description: 'Voucher Date vs Bank Date clearing and auto bank statement matching',
    keywords: 'bank reconciliation brs statement matching uncleared cheques',
    route: 'bank-reconciliation',
  },
  {
    id: 'cheque-register',
    label: 'Cheque Register & Printing',
    category: 'Banking',
    description: 'Cheque books, PDC maturity tracker, bounce reversal, and CTS cheque printing',
    keywords: 'cheque register pdc bounce cts leaf printing',
    route: 'cheque-register',
  },
  {
    id: 'cash-bank-book',
    label: 'Cash & Bank Book',
    category: 'Banking',
    description: 'Cash-in-Hand, Bank & OD summary with daily drill-down and Cash Flow projection',
    keywords: 'cash bank book daily summary cashflow liquidity',
    route: 'cash-bank-book',
  },

  // Financial Reports
  {
    id: 'trial-balance',
    label: 'Trial Balance',
    category: 'Financial Reports',
    shortcut: 'T',
    description: 'Group-wise opening, transaction, and closing debit/credit summary',
    keywords: 'trial balance tb closing debit credit groups',
    route: 'trial-balance',
  },
  {
    id: 'profit-loss',
    label: 'Profit & Loss',
    category: 'Financial Reports',
    shortcut: 'P',
    description: 'Trading and Profit & Loss statement with direct and indirect breakdown',
    keywords: 'profit loss p&l pnl trading income expense gross net margin',
    route: 'profit-loss',
  },
  {
    id: 'balance-sheet',
    label: 'Balance Sheet',
    category: 'Financial Reports',
    shortcut: 'B',
    description: 'Sources of funds, capital, liabilities, fixed and current assets',
    keywords: 'balance sheet bs assets liabilities capital equity schedule iii',
    route: 'balance-sheet',
  },
  {
    id: 'ratio-analysis',
    label: 'Ratio Analysis',
    category: 'Financial Reports',
    description: 'Liquidity, profitability, solvency, turnover ratios, and Cash Conversion Cycle',
    keywords: 'ratio analysis current quick roe debt equity working capital ccc health',
    route: 'ratio-analysis',
  },
  {
    id: 'bills-receivable',
    label: 'Bills Receivable (Aging)',
    category: 'Financial Reports',
    description: 'Unsettled customer receivables register with multi-bucket aging and settlement trail',
    keywords: 'bills receivable outstanding debtors aging overdue interest trail',
    route: 'bills-receivable',
  },
  {
    id: 'bills-payable',
    label: 'Bills Payable (Aging)',
    category: 'Financial Reports',
    description: 'Unsettled supplier payables register with multi-bucket aging and MSME 43B(h) alerts',
    keywords: 'bills payable outstanding creditors aging overdue msme 43bh trail',
    route: 'bills-payable',
  },
  {
    id: 'msme-43bh-compliance',
    label: 'MSME Section 43B(h) Compliance',
    category: 'Statutory',
    description: 'MSME Udyam 15/45-day payment deadline tracker and 31st March disallowance calculator',
    keywords: 'msme udyam section 43bh 43b(h) 15 45 day micro small disallowance statutory compliance',
    route: 'msme-43bh-compliance',
  },
  {
    id: 'credit-interest-reminders',
    label: 'Credit Limits, Interest & Reminders',
    category: 'Financial Reports',
    description: 'Party credit limit guard, overdue interest calculation register, 1-click Debit Note, and A4 payment reminders / year-end balance confirmation',
    keywords: 'credit limit interest overdue reminder balance confirmation statement debit note receivables',
    route: 'credit-interest-reminders',
  },
  {
    id: 'gstr-1',
    label: 'GSTR-1 Return (Outward Supplies & Portal JSON)',
    category: 'Statutory',
    description: 'Table-wise GSTR-1 classification (4A-13), pre-filing mismatch validator, HSN/Doc summaries & Portal JSON export',
    keywords: 'gstr1 gstr-1 gst outward b2b b2cl b2cs cdnr cdnur exports hsn json return statutory',
    route: 'gstr-1',
  },
  {
    id: 'gstr-2b-ims',
    label: 'GSTR-2B & IMS Purchase Reconciliation (ITC)',
    category: 'Statutory',
    description: '4-way GSTR-2B & IMS purchase reconciliation, Accept/Reject/Pending workflow, Section 16(2)(aa) holds & GSTR-3B Table 4 ITC',
    keywords: 'gstr2b gstr-2b ims invoice management system itc reconciliation accept reject pending purchase statutory 3b',
    route: 'gstr-2b-ims',
  },
  {
    id: 'gst-reports',
    label: 'GST Reports',
    category: 'Statutory',
    shortcut: 'G',
    description: 'GSTR-1, GSTR-2B reconciliation, GSTR-3B summary, and HSN/SAC audit',
    keywords: 'gst gstr1 gstr2b gstr3b tax statutory hsn sac return invoice',
    route: 'gst-reports',
  },

  // Security, Configuration & Utilities
  {
    id: 'f11-features',
    label: 'F11 Features',
    category: 'Configuration',
    shortcut: 'F11',
    description: 'Toggle company GST, inventory, bill-wise, TDS, and vault preferences',
    keywords: 'f11 features company settings configuration gst inventory vault preferences',
    route: 'f11-features',
  },
  {
    id: 'company-switch',
    label: 'Switch / Manage Company',
    category: 'Configuration',
    shortcut: 'F3',
    description: 'Switch between encrypted company vaults or create/alter company profile',
    keywords: 'f3 company switch select create alter profile',
    route: 'company-switch',
  },
  {
    id: 'period-switch',
    label: 'Change Period / Financial Year',
    category: 'Configuration',
    shortcut: 'Alt+F2',
    description: 'Switch Financial Year or run Year-End Rollover & Balance Carry-Forward',
    keywords: 'alt+f2 period financial year fy rollover switch',
    route: 'period-switch',
  },
  {
    id: 'security-roles-lock',
    label: 'Company Security, Roles & Period Lock',
    category: 'Security & Utilities',
    description: 'Role-based access control, owner PIN, idle auto-lock, and GST/ITR lock date',
    keywords: 'security roles rbac lock date pin audit access',
    route: 'security-roles-lock',
  },
  {
    id: 'maker-checker-queue',
    label: 'Maker-Checker Approval Queue',
    category: 'Security & Utilities',
    description: 'Approve or reject pending Operator vouchers before final posting',
    keywords: 'maker checker approval queue pending vouchers governance',
    route: 'maker-checker',
  },
  {
    id: 'edit-log-viewer',
    label: 'Tamper-Proof Edit Log',
    category: 'Security & Utilities',
    description: 'Chronological audit trail with before/after field diffs from edit_log.anke',
    keywords: 'edit log audit trail history changes diffs',
    route: 'edit-log',
  },
  {
    id: 'bulk-csv-import',
    label: 'Bulk CSV / Excel Import Wizard',
    category: 'Security & Utilities',
    description: 'Import Ledgers and Masters cleanly from CSV/Excel templates with validation',
    keywords: 'bulk import csv excel masters upload migrate',
    route: 'bulk-import',
  },
  {
    id: 'duplicate-ledger-merge',
    label: 'Duplicate Ledger Merge',
    category: 'Security & Utilities',
    description: 'Atomically merge duplicate party ledgers without breaking Dr/Cr balances',
    keywords: 'duplicate ledger merge deduplicate consolidate party',
    route: 'duplicate-ledger-merge',
  },
  {
    id: 'backup-vault-manager',
    label: 'Backup & Vault Manager',
    category: 'Security & Utilities',
    description: 'Encrypted .anke daily snapshots, point-in-time restore, and Drive sync',
    keywords: 'backup restore vault snapshot anke drive archive',
    route: 'backup-vault-manager',
  },
];

const GOTO_SEARCH_FIELDS = ['label', 'category', 'shortcut', 'description', 'keywords'] as const;

export function filterAnkeGoToItems(
  query: string,
  items: readonly AnkeGoToItem[] = DEFAULT_ANKE_GOTO_ITEMS
): AnkeGoToItem[] {
  return fuzzyFilterRecords(items, query, GOTO_SEARCH_FIELDS);
}

export function renderGoToPaletteListHtml(
  items: readonly AnkeGoToItem[],
  activeIndex: number
): string {
  if (items.length === 0) {
    return `<div class="anke-left-drawer-empty">No matching destination found. Try "Sales", "Daybook", "Trial Balance", or "GST".</div>`;
  }

  return items
    .map((item, idx) => {
      const active = idx === activeIndex;
      return `
        <div
          class="anke-goto-item ${active ? 'is-active' : ''}"
          data-anke-goto-idx="${idx}"
          data-anke-goto-id="${escapeAnkeHtml(item.id)}"
          role="option"
          aria-selected="${active ? 'true' : 'false'}"
        >
          <div class="anke-goto-item-main">
            <span class="anke-goto-item-title">${escapeAnkeHtml(item.label)}</span>
            ${
              item.description
                ? `<span class="anke-goto-item-desc">${escapeAnkeHtml(item.description)}</span>`
                : ''
            }
          </div>
          <div class="anke-goto-item-meta">
            <span class="anke-goto-category">${escapeAnkeHtml(item.category)}</span>
            ${item.shortcut ? `<span class="anke-kbd">${escapeAnkeHtml(item.shortcut)}</span>` : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderGoToPaletteHtml(
  items: readonly AnkeGoToItem[] = DEFAULT_ANKE_GOTO_ITEMS,
  query = '',
  activeIndex = 0,
  title = 'Go To — Quick Jump',
  placeholder = 'Jump to Voucher, Daybook, Ledger, Trial Balance, P&L, Balance Sheet, GST, F11...'
): string {
  const filtered = filterAnkeGoToItems(query, items);
  const clampedIdx = filtered.length > 0 ? Math.max(0, Math.min(activeIndex, filtered.length - 1)) : 0;

  return `
    <div class="anke-goto-modal" role="dialog" aria-modal="true" aria-label="${escapeAnkeHtml(title)}">
      <div class="anke-goto-header">
        <div>
          <div class="anke-goto-title">${escapeAnkeHtml(title)}</div>
          <div class="anke-goto-sub">Anke Cloud OS · Preserves active voucher context until selection</div>
        </div>
        <div class="anke-fuzzy-header-actions">
          <span class="anke-kbd">Alt+G</span>
          <button type="button" class="anke-fuzzy-close-btn" data-anke-goto-close="1" title="Close (Esc)" aria-label="Close Go To">&times;</button>
        </div>
      </div>
      <div class="anke-goto-search-wrap">
        <input
          type="text"
          class="anke-goto-search"
          data-anke-goto-input="1"
          value="${escapeAnkeHtml(query)}"
          placeholder="${escapeAnkeHtml(placeholder)}"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <div class="anke-goto-list" data-anke-goto-list="1" role="listbox">
        ${renderGoToPaletteListHtml(filtered, clampedIdx)}
      </div>
      <div class="anke-goto-footer">
        <span><strong class="anke-kbd">↑ ↓</strong> Navigate · <strong class="anke-kbd">Enter</strong> Jump · <strong class="anke-kbd">Esc</strong> Return to Field</span>
        <span data-anke-goto-count="1">${filtered.length} destinations</span>
      </div>
    </div>
  `;
}

let activeGoToHandle: AnkeGoToHandle | null = null;

export function closeAnkeGoToPalette(): void {
  if (activeGoToHandle) {
    activeGoToHandle.close();
  }
}

export function openAnkeGoToPalette(options: AnkeGoToOptions = {}): AnkeGoToHandle {
  // Close any existing overlay cleanly first so overlays never stack awkwardly
  closeAnkeGoToPalette();
  closeAnkeShortcutGuide();

  if (typeof document === 'undefined' || !document.body) {
    return { close: () => {}, isOpen: () => false };
  }

  const allItems = options.items && options.items.length > 0 ? options.items : DEFAULT_ANKE_GOTO_ITEMS;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let isOpenState = true;
  let query = '';
  let filtered: AnkeGoToItem[] = [...allItems];
  let activeIndex = 0;

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-goto-backdrop anke-no-print';
  backdrop.setAttribute('data-anke-goto-backdrop', '1');
  backdrop.innerHTML = renderGoToPaletteHtml(allItems, '', 0, options.title, options.placeholder);
  document.body.appendChild(backdrop);

  const inputEl = backdrop.querySelector<HTMLInputElement>('[data-anke-goto-input="1"]');
  const listEl = backdrop.querySelector<HTMLElement>('[data-anke-goto-list="1"]');
  const countEl = backdrop.querySelector<HTMLElement>('[data-anke-goto-count="1"]');
  const closeBtn = backdrop.querySelector<HTMLElement>('[data-anke-goto-close="1"]');

  const syncList = (): void => {
    if (listEl) {
      listEl.innerHTML = renderGoToPaletteListHtml(filtered, activeIndex);
      const activeRow = listEl.querySelector<HTMLElement>(`[data-anke-goto-idx="${activeIndex}"]`);
      if (activeRow && typeof activeRow.scrollIntoView === 'function') {
        activeRow.scrollIntoView({ block: 'nearest' });
      }
    }
    if (countEl) {
      countEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'destination' : 'destinations'}`;
    }
  };

  const cleanupAndClose = (restoreFocus: boolean): void => {
    if (!isOpenState) return;
    isOpenState = false;
    window.removeEventListener('keydown', onGlobalKeydown, true);
    backdrop.remove();
    if (activeGoToHandle === handle) {
      activeGoToHandle = null;
    }
    if (restoreFocus && previousFocus && document.body.contains(previousFocus)) {
      previousFocus.focus();
    }
    options.onClose?.();
  };

  const selectItem = (item: AnkeGoToItem | undefined): void => {
    if (!item) return;
    cleanupAndClose(false);
    if (options.onNavigate) {
      options.onNavigate(item);
    } else {
      window.dispatchEvent(new CustomEvent('anke:goto', { detail: item }));
      showToast(`Go To: ${item.label}`, 'info', 2000);
    }
  };

  const onInput = (): void => {
    query = inputEl?.value || '';
    filtered = filterAnkeGoToItems(query, allItems);
    activeIndex = 0; // Always auto-highlight top match on every keystroke (Rule 19)
    syncList();
  };

  const onGlobalKeydown = (e: KeyboardEvent): void => {
    if (!isOpenState) return;

    if (e.key === 'Escape' || (e.altKey && (e.key === 'g' || e.key === 'G'))) {
      e.preventDefault();
      e.stopPropagation();
      cleanupAndClose(true);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex + 1) % filtered.length;
        syncList();
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        syncList();
      }
      return;
    }

    if (e.key === 'PageDown') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = Math.min(filtered.length - 1, activeIndex + 5);
        syncList();
      }
      return;
    }

    if (e.key === 'PageUp') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length > 0) {
        activeIndex = Math.max(0, activeIndex - 5);
        syncList();
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      selectItem(filtered[activeIndex]);
    }
  };

  inputEl?.addEventListener('input', onInput);

  backdrop.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.target === backdrop) {
      e.preventDefault();
      cleanupAndClose(true);
    }
  });

  closeBtn?.addEventListener('mousedown', (e: MouseEvent) => {
    e.preventDefault();
    cleanupAndClose(true);
  });

  listEl?.addEventListener('mousedown', (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>('[data-anke-goto-idx]');
    if (!row) return;
    e.preventDefault();
    const idx = Number(row.getAttribute('data-anke-goto-idx'));
    if (Number.isInteger(idx) && filtered[idx]) {
      activeIndex = idx;
      selectItem(filtered[idx]);
    }
  });

  listEl?.addEventListener('mouseover', (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>('[data-anke-goto-idx]');
    if (!row) return;
    const idx = Number(row.getAttribute('data-anke-goto-idx'));
    if (Number.isInteger(idx) && idx !== activeIndex && idx >= 0 && idx < filtered.length) {
      activeIndex = idx;
      syncList();
    }
  });

  window.addEventListener('keydown', onGlobalKeydown, true);

  if (inputEl) {
    inputEl.focus();
  }

  const handle: AnkeGoToHandle = {
    close: () => cleanupAndClose(true),
    isOpen: () => isOpenState,
  };

  activeGoToHandle = handle;
  return handle;
}

// ============================================================================
// 7. F1 Contextual Shortcut Pocket-Guide (Rule 94)
// ============================================================================

export const DEFAULT_ANKE_SHORTCUT_GROUPS: readonly AnkeShortcutGroup[] = [
  {
    title: 'Voucher & Master Actions',
    items: [
      { keys: 'Ctrl+A', label: 'Accept & Save', detail: 'Save active voucher or master form' },
      { keys: 'Alt+C', label: 'Create Master', detail: 'Create Ledger or Stock Item in-place' },
      { keys: 'Ctrl+Enter', label: 'Alter Master', detail: 'Edit highlighted Ledger or Stock Item' },
      { keys: 'Alt+2', label: 'Duplicate', detail: 'Clone selected voucher for quick re-entry' },
      { keys: 'Ctrl+R / Alt+R', label: 'Repeat Narration', detail: 'Pull previous voucher narration' },
      { keys: 'Ctrl+H', label: 'Change Mode', detail: 'Switch Item / Accounting / Single / Double Entry' },
    ],
  },
  {
    title: 'Navigation & Quick Access',
    items: [
      { keys: 'F2', label: 'Change Date', detail: 'Supports +, -, 5, 5-12 smart shorthand' },
      { keys: 'F3', label: 'Switch Company', detail: 'Open Left-Overlay encrypted vault company switcher' },
      { keys: 'F11', label: 'Company Features', detail: 'Configure Statutory & Taxation master toggles' },
      { keys: 'F12', label: 'Configure', detail: 'Toggle optional fields, Sticky Date, density & auto-save' },
      { keys: 'Alt+M', label: 'Privacy Mask', detail: 'Hide or reveal sensitive monetary figures (₹ ••••••)' },
      { keys: 'Ctrl+L', label: 'Lock Screen', detail: 'Lock workspace immediately without losing drafts' },
      { keys: 'Alt+G', label: 'Go To', detail: 'Jump to any report or voucher without losing context' },
      { keys: 'Ctrl+P', label: 'Print Preview', detail: 'Generate clean A4 / Thermal invoice print' },
      { keys: '↑ ↓ ← →', label: '4-Way Move', detail: 'Move across rows, columns & left selection drawer' },
      { keys: 'Enter', label: 'Select / Advance', detail: 'Commit highlight, evaluate math, or move next' },
      { keys: 'Esc', label: 'Step Back', detail: 'Close overlay/drawer or return one level' },
      { keys: 'Backspace', label: 'Delete Text', detail: 'Strictly deletes text inside focused input' },
    ],
  },
];

export function renderShortcutGuideHtml(options: AnkeShortcutGuideOptions = {}): string {
  const screenName = options.screenName || 'Active Workspace';
  const baseGroups =
    options.groups && options.groups.length > 0 ? [...options.groups] : [...DEFAULT_ANKE_SHORTCUT_GROUPS];

  if (options.extraShortcuts && options.extraShortcuts.length > 0) {
    baseGroups.push({
      title: `${screenName} Shortcuts`,
      items: options.extraShortcuts,
    });
  }

  const groupsHtml = baseGroups
    .map(
      (group) => `
        <section class="anke-help-group">
          <div class="anke-help-group-title">${escapeAnkeHtml(group.title)}</div>
          ${group.items
            .map(
              (item) => `
                <div class="anke-help-row">
                  <div class="anke-help-row-label">
                    <span>${escapeAnkeHtml(item.label)}</span>
                    ${item.detail ? `<span class="anke-help-row-detail">${escapeAnkeHtml(item.detail)}</span>` : ''}
                  </div>
                  <span class="anke-kbd">${escapeAnkeHtml(item.keys)}</span>
                </div>
              `
            )
            .join('')}
        </section>
      `
    )
    .join('');

  return `
    <div class="anke-help-card" role="dialog" aria-modal="true" aria-label="Anke Cloud OS Shortcut Guide">
      <div class="anke-help-header">
        <div>
          <div class="anke-help-title">Keyboard Shortcut Pocket-Guide</div>
          <div class="anke-help-sub">Anke Cloud OS · ${escapeAnkeHtml(screenName)}</div>
        </div>
        <div class="anke-fuzzy-header-actions">
          <span class="anke-kbd">F1</span>
          <button type="button" class="anke-fuzzy-close-btn" data-anke-help-close="1" title="Close (Esc)" aria-label="Close Shortcut Guide">&times;</button>
        </div>
      </div>
      <div class="anke-help-grid">
        ${groupsHtml}
      </div>
      <div class="anke-help-footer">
        <span>Inline Math: type <strong class="anke-kbd">500*12</strong> or <strong class="anke-kbd">1000+18%</strong> in numeric fields</span>
        <span>Press <strong class="anke-kbd">F1</strong> or <strong class="anke-kbd">Esc</strong> to close</span>
      </div>
    </div>
  `;
}

let activeShortcutGuideHandle: AnkeShortcutGuideHandle | null = null;

export function closeAnkeShortcutGuide(): void {
  if (activeShortcutGuideHandle) {
    activeShortcutGuideHandle.close();
  }
}

export function openAnkeShortcutGuide(
  options: AnkeShortcutGuideOptions = {}
): AnkeShortcutGuideHandle {
  closeAnkeShortcutGuide();
  closeAnkeGoToPalette();

  if (typeof document === 'undefined' || !document.body) {
    return { close: () => {}, isOpen: () => false };
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let isOpenState = true;

  const backdrop = document.createElement('div');
  backdrop.className = 'anke-help-backdrop anke-no-print';
  backdrop.setAttribute('data-anke-help-backdrop', '1');
  backdrop.innerHTML = renderShortcutGuideHtml(options);
  document.body.appendChild(backdrop);

  const closeBtn = backdrop.querySelector<HTMLElement>('[data-anke-help-close="1"]');

  const cleanupAndClose = (): void => {
    if (!isOpenState) return;
    isOpenState = false;
    window.removeEventListener('keydown', onGlobalKeydown, true);
    backdrop.remove();
    if (activeShortcutGuideHandle === handle) {
      activeShortcutGuideHandle = null;
    }
    if (previousFocus && document.body.contains(previousFocus)) {
      previousFocus.focus();
    }
    options.onClose?.();
  };

  const onGlobalKeydown = (e: KeyboardEvent): void => {
    if (!isOpenState) return;
    if (e.key === 'Escape' || (e.key === 'F1' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      cleanupAndClose();
    }
  };

  backdrop.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.target === backdrop) {
      e.preventDefault();
      cleanupAndClose();
    }
  });

  closeBtn?.addEventListener('mousedown', (e: MouseEvent) => {
    e.preventDefault();
    cleanupAndClose();
  });

  window.addEventListener('keydown', onGlobalKeydown, true);

  const handle: AnkeShortcutGuideHandle = {
    close: cleanupAndClose,
    isOpen: () => isOpenState,
  };

  activeShortcutGuideHandle = handle;
  return handle;
}

// ============================================================================
// 8. Re-Export Virtual Scrolling & Smart Fuzzy Search Engine (Rules 18, 19 & 100)
// ============================================================================

export {
  computeVirtualWindow,
  createVirtualScrollTable,
  fuzzyFilterRecords,
  fuzzyScoreRecords,
  renderFuzzySelectionList,
} from './anke-list-engine';

export type {
  AnkeFuzzyContextHint,
  AnkeFuzzyContextLine,
  AnkeFuzzyScoredRecord,
  AnkeFuzzySearchFields,
  AnkeFuzzySelectionConfig,
  AnkeFuzzySelectionHandle,
  AnkeVirtualColumn,
  AnkeVirtualTableHandle,
  AnkeVirtualTableOptions,
  AnkeVirtualWindowInput,
  AnkeVirtualWindowRange,
} from './anke-list-engine';

// ============================================================================
// 9. Re-Export Productivity Kit (Rules 21, 22, 95, 96 & 97)
// ============================================================================

export {
  DEFAULT_ANKE_NARRATION_PHRASES,
  attachSmartNarrationInput,
  closeSplitCompareWorkspace,
  getNarrationSuggestions,
  isSplitCompareOpen,
  renderActionableEmptyState,
  renderActionableEmptyStateHtml,
  resolveLastPartyNarration,
  resolveLastVoucherNarration,
  toggleSplitCompareWorkspace,
} from './anke-productivity-kit';

export type {
  AnkeEmptyStateHandle,
  AnkeEmptyStateOptions,
  AnkeNarrationSuggestion,
  AnkeNarrationSuggestionSource,
  AnkeSecondaryPaneCleanup,
  AnkeSecondaryPaneRenderer,
  AnkeSmartNarrationContext,
  AnkeSmartNarrationHandle,
  AnkeSplitCompareHandle,
  AnkeSplitCompareOptions,
} from './anke-productivity-kit';

// ============================================================================
// 10. Re-Export Workspace Preferences, F12 Drawer & Sticky Date Engine
//     (Rules 1, 22, 27, 67 & 88)
// ============================================================================

export {
  ANKE_AUTO_SAVE_INTERVAL_OPTIONS,
  DEFAULT_ANKE_WORKSPACE_PREFERENCES,
  F12_OPTIONAL_FIELD_DEFINITIONS,
  applyTableDensityToShell,
  clearStickyVoucherDate,
  closeF12ConfigDrawer,
  getEffectiveVoucherDate,
  isF12ConfigDrawerOpen,
  isStickyDateEnabled,
  loadCompanyWorkspacePreferences,
  normalizeIsoDateString,
  normalizeWorkspacePreferences,
  openF12ConfigDrawer,
  recordStickyVoucherDate,
  renderF12ConfigDrawerHtml,
  saveCompanyWorkspacePreferences,
  setStickyDateEnabled,
} from './anke-workspace-preferences';

export type {
  AnkeAutoSaveDebounceMs,
  AnkeF12DrawerHandle,
  AnkeF12FieldDefinition,
  AnkeOptionalFieldKey,
  AnkeTableDensity,
  AnkeWorkspacePreferences,
  OpenF12ConfigDrawerOptions,
  StickyDateOptions,
  WorkspacePreferencesStorageOptions,
} from './anke-workspace-preferences';

// ============================================================================
// 11. Re-Export Security, Privacy Mask & Adaptive Viewport Layout (Rules 64 & 89)
// ============================================================================

export {
  ANKE_IDLE_LOCK_OPTIONS,
  ANKE_MASKED_CURRENCY_TEXT,
  ANKE_VIEWPORT_BREAKPOINTS,
  attachAdaptiveViewportGuard,
  detectViewportTier,
  formatMaskedCurrency,
  getActiveScreenLock,
  initAnkeScreenLock,
  isPrivacyMaskEnabled,
  normalizeIdleLockMinutes,
  renderPrivacyMaskToggleHtml,
  renderScreenLockOverlayHtml,
  subscribePrivacyMask,
  togglePrivacyMask,
} from './anke-security-and-layout';

export type {
  AnkeAdaptiveViewportHandle,
  AnkeAdaptiveViewportOptions,
  AnkeAdaptiveViewportState,
  AnkeIdleLockMinutes,
  AnkePrivacyMaskListener,
  AnkeScreenLockController,
  AnkeScreenLockOptions,
  AnkeViewportTier,
  FormatMaskedCurrencyOptions,
  PrivacyMaskToggleOptions,
} from './anke-security-and-layout';

// ============================================================================
// 12. Anke Magic Right Rail Controller (260px, 4 Animated States — Clean UI v3)
// ============================================================================

export type AnkeMagicRailScreenKind = 'gateway' | 'voucher' | 'report';
export type AnkeMagicRailModifier = 'none' | 'alt' | 'ctrl';

export interface AnkeMagicRailAction {
  id: string;
  shortcut: string;
  label: string;
  active?: boolean;
  onClick?: () => void;
}

export interface AnkeMagicRailContext {
  screenKind: AnkeMagicRailScreenKind;
  activeKey?: string;
  screenTitle?: string;
  reportActions?: AnkeMagicRailAction[];
}

export interface AnkeMagicRailControllerHandle {
  setContext: (ctx: AnkeMagicRailContext) => void;
  setModifier: (mod: AnkeMagicRailModifier) => void;
  getState: () => {
    context: AnkeMagicRailContext;
    modifier: AnkeMagicRailModifier;
    drawerOpen: boolean;
  };
  destroy: () => void;
}

let magicRailContext: AnkeMagicRailContext = {
  screenKind: 'gateway',
  screenTitle: 'GATEWAY',
  reportActions: [],
};
let magicRailModifier: AnkeMagicRailModifier = 'none';
let magicRailControllerCleanup: (() => void) | null = null;

function normalizeShortcutToken(token: string): string {
  return String(token || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

/**
 * Pure resolver returning page-specific Alt+ or Ctrl+ shortcut sheets (State B)
 * for the currently active screen (Gateway, Voucher, or Financial Report).
 */
export function getAnkeMagicRailModifierShortcuts(
  screenKind: AnkeMagicRailScreenKind,
  modifier: 'alt' | 'ctrl',
  reportActions: AnkeMagicRailAction[] = []
): AnkeMagicRailAction[] {
  const reportByShortcut = new Map<string, AnkeMagicRailAction>();
  for (const act of reportActions) {
    if (act.shortcut) {
      reportByShortcut.set(normalizeShortcutToken(act.shortcut), act);
    }
  }

  const withReportHandler = (
    id: string,
    shortcut: string,
    fallbackLabel: string
  ): AnkeMagicRailAction => {
    const matched = reportByShortcut.get(normalizeShortcutToken(shortcut));
    return {
      id,
      shortcut,
      label: matched?.label || fallbackLabel,
      active: matched?.active,
      onClick: matched?.onClick,
    };
  };

  if (screenKind === 'gateway') {
    if (modifier === 'alt') {
      return [
        { id: 'gw-alt-g', shortcut: 'Alt+G', label: 'Go-To' },
        { id: 'gw-alt-f2', shortcut: 'Alt+F2', label: 'Period' },
        { id: 'gw-alt-f3', shortcut: 'Alt+F3', label: 'Company' },
        { id: 'gw-alt-m', shortcut: 'Alt+M', label: 'Privacy Mask' },
        { id: 'gw-alt-p', shortcut: 'Alt+P', label: 'Print Styles' },
      ];
    }
    return [
      { id: 'gw-ctrl-l', shortcut: 'Ctrl+L', label: 'Lock Screen' },
      { id: 'gw-ctrl-f3', shortcut: 'Ctrl+F3', label: 'Shut Company' },
      { id: 'gw-ctrl-p', shortcut: 'Ctrl+P', label: 'Print' },
    ];
  }

  if (screenKind === 'voucher') {
    if (modifier === 'alt') {
      return [
        { id: 'vch-alt-c', shortcut: 'Alt+C', label: 'New Master' },
        { id: 'vch-alt-2', shortcut: 'Alt+2', label: 'Duplicate' },
        { id: 'vch-alt-r', shortcut: 'Alt+R', label: 'Party Narr' },
        { id: 'vch-alt-f6', shortcut: 'Alt+F6', label: 'Credit Note' },
        { id: 'vch-alt-f5', shortcut: 'Alt+F5', label: 'Debit Note' },
        { id: 'vch-alt-g', shortcut: 'Alt+G', label: 'Go-To' },
      ];
    }
    return [
      { id: 'vch-ctrl-h', shortcut: 'Ctrl+H', label: 'Mode' },
      { id: 'vch-ctrl-a', shortcut: 'Ctrl+A', label: 'Save' },
      { id: 'vch-ctrl-p', shortcut: 'Ctrl+P', label: 'Print' },
      { id: 'vch-ctrl-l', shortcut: 'Ctrl+L', label: 'Lock Screen' },
    ];
  }

  // Financial Report screen
  if (modifier === 'alt') {
    return [
      withReportHandler('rep-alt-f1', 'Alt+F1', 'Detailed'),
      withReportHandler('rep-alt-c', 'Alt+C', 'Compare'),
      withReportHandler('rep-alt-e', 'Alt+E', 'Export CSV'),
      withReportHandler('rep-alt-f2', 'Alt+F2', 'Period'),
      { id: 'rep-alt-g', shortcut: 'Alt+G', label: 'Go-To' },
    ];
  }
  return [
    withReportHandler('rep-ctrl-f', 'Ctrl+F', 'Filter'),
    withReportHandler('rep-ctrl-h', 'Ctrl+H', 'Schedule III'),
    withReportHandler('rep-ctrl-p', 'Ctrl+P', 'Print'),
    { id: 'rep-ctrl-l', shortcut: 'Ctrl+L', label: 'Lock Screen' },
  ];
}

function dispatchSyntheticShortcut(shortcut: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const parts = String(shortcut || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return;

  let altKey = false;
  let ctrlKey = false;
  let shiftKey = false;
  let key = parts[parts.length - 1];

  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i].toLowerCase();
    if (mod === 'alt') altKey = true;
    else if (mod === 'ctrl' || mod === 'control') ctrlKey = true;
    else if (mod === 'shift') shiftKey = true;
  }

  // Map Alt+F3 on Gateway to F3 company switch
  if (altKey && key.toUpperCase() === 'F3') {
    altKey = false;
    key = 'F3';
  }

  const target = (document.activeElement as HTMLElement | null) || document.body || window;
  try {
    const ev = new KeyboardEvent('keydown', {
      key,
      altKey,
      ctrlKey,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(ev);
  } catch {
    // Ignore environments without KeyboardEvent constructor
  }
}

export const ANKE_MAGIC_RAIL_STYLE_ID = 'anke-magic-rail-styles';

export const ANKE_MAGIC_RAIL_CSS = `
/* Anke Cloud OS — Runtime Self-Injected Magic Right Rail & Full-Width Canvas Styles */
#anke-workspace-split {
  display: flex !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
}
#anke-main-stage {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  background-color: #FDFBF7 !important;
}
@media (min-width: 1024px) {
  #anke-main-stage {
    width: calc(100vw - 260px) !important;
    max-width: calc(100vw - 260px) !important;
  }
}
#vch-left-sidebar,
#av-left-sidebar,
#sv-left-sidebar {
  display: none !important;
}
.anke-shell-host {
  width: 100% !important;
  min-width: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail,
.anke-magic-rail {
  box-sizing: border-box !important;
  width: 260px !important;
  min-width: 260px !important;
  max-width: 260px !important;
  flex: 0 0 260px !important;
  position: relative !important;
  overflow: hidden !important;
  background-color: #333333 !important;
  color: #FDFBF7 !important;
  border-left: 1px solid #262626 !important;
  font-family: 'Plus Jakarta Sans', 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
  line-height: 1.35 !important;
  user-select: none !important;
}
@media (min-width: 1024px) {
  #anke-right-shortcut-sidebar.anke-magic-rail {
    display: flex !important;
    flex-direction: column !important;
  }
}
#anke-right-shortcut-sidebar.anke-magic-rail *,
#anke-right-shortcut-sidebar.anke-magic-rail *::before,
#anke-right-shortcut-sidebar.anke-magic-rail *::after {
  box-sizing: border-box !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-base,
.anke-magic-rail .anke-magic-rail-base {
  position: relative !important;
  z-index: 10 !important;
  display: flex !important;
  flex-direction: column !important;
  width: 100% !important;
  height: 100% !important;
  padding: 10px 0 10px 10px !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-header,
.anke-magic-rail .anke-magic-rail-header {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 8px !important;
  padding: 0 12px 8px 2px !important;
  margin: 0 10px 8px 0 !important;
  border-bottom: 1px solid #4A4A4A !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-title,
.anke-magic-rail .anke-magic-rail-title {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 10px !important;
  font-weight: 800 !important;
  letter-spacing: 0.14em !important;
  text-transform: uppercase !important;
  color: #D4AF37 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-hint,
.anke-magic-rail .anke-magic-rail-hint {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 9.5px !important;
  font-weight: 600 !important;
  color: #C8C2B8 !important;
  background-color: #262626 !important;
  border: 1px solid #4A4A4A !important;
  border-radius: 3px !important;
  padding: 1px 5px !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-report-banner,
.anke-magic-rail .anke-magic-rail-report-banner {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  margin: 0 10px 8px 0 !important;
  padding: 9px 11px !important;
  border-radius: 5px !important;
  background-color: #800000 !important;
  border: 1px solid #D4AF37 !important;
  color: #FDFBF7 !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22) !important;
  flex-shrink: 0 !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-report-banner.is-hidden,
.anke-magic-rail .anke-magic-rail-report-banner.is-hidden {
  display: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-rail-active-dot,
.anke-magic-rail .anke-rail-active-dot {
  width: 7px !important;
  height: 7px !important;
  border-radius: 9999px !important;
  background-color: #D4AF37 !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-report-name,
.anke-magic-rail .anke-magic-rail-report-name {
  font-size: 12px !important;
  font-weight: 700 !important;
  color: #FDFBF7 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-report-actions,
.anke-magic-rail .anke-magic-rail-report-actions {
  display: flex !important;
  flex-direction: column !important;
  gap: 5px !important;
  margin: 0 10px 10px 0 !important;
  padding-bottom: 10px !important;
  border-bottom: 1px solid #4A4A4A !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-report-actions.is-hidden,
.anke-magic-rail .anke-magic-rail-report-actions.is-hidden {
  display: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-report-btn,
.anke-magic-rail button.anke-rail-report-btn {
  appearance: none !important;
  -webkit-appearance: none !important;
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 8px !important;
  padding: 7px 10px !important;
  border-radius: 4px !important;
  background-color: #2B2B2B !important;
  color: #FDFBF7 !important;
  border: 1px solid #4A4A4A !important;
  font-size: 11.5px !important;
  font-weight: 600 !important;
  text-align: left !important;
  cursor: pointer !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-report-btn:hover,
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-report-btn:focus-visible,
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-report-btn.is-active,
.anke-magic-rail button.anke-rail-report-btn:hover,
.anke-magic-rail button.anke-rail-report-btn.is-active {
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
  color: #FDFBF7 !important;
  outline: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-list,
.anke-magic-rail .anke-magic-rail-list {
  display: flex !important;
  flex-direction: column !important;
  flex: 1 1 auto !important;
  gap: 5px !important;
  padding-right: 10px !important;
  min-height: 0 !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-rail-divider,
.anke-magic-rail .anke-rail-divider {
  height: 1px !important;
  background-color: #4A4A4A !important;
  margin: 4px 0 !important;
  flex-shrink: 0 !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-btn,
.anke-magic-rail button.anke-rail-btn {
  appearance: none !important;
  -webkit-appearance: none !important;
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 8px !important;
  padding: 8px 11px !important;
  border-radius: 5px !important;
  background-color: #2B2B2B !important;
  color: #FDFBF7 !important;
  border: 1px solid #444444 !important;
  text-align: left !important;
  cursor: pointer !important;
  flex-shrink: 0 !important;
  transform: translateX(0) !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-btn:hover,
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-btn:focus-visible,
.anke-magic-rail button.anke-rail-btn:hover,
.anke-magic-rail button.anke-rail-btn:focus-visible {
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
  color: #FDFBF7 !important;
  outline: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-rail-key,
.anke-magic-rail .anke-rail-key {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 11px !important;
  font-weight: 800 !important;
  color: #D4AF37 !important;
  min-width: 44px !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-rail-label,
.anke-magic-rail .anke-rail-label {
  font-family: 'Plus Jakarta Sans', 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  color: #FDFBF7 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  transition: opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-footer,
.anke-magic-rail .anke-magic-rail-footer {
  padding: 8px 10px 0 0 !important;
  margin-top: 8px !important;
  border-top: 1px solid #4A4A4A !important;
  flex-shrink: 0 !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-back-btn,
.anke-magic-rail button.anke-rail-back-btn {
  background-color: #262626 !important;
  border-color: #5A5A5A !important;
}
/* STATE A: Gateway Screen (F3 full-width + F12 peeking tab; all other F-keys hidden) */
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] .anke-magic-rail-list,
.anke-magic-rail[data-rail-state="gateway"] .anke-magic-rail-list {
  padding-right: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-primary"],
.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-primary"] {
  width: calc(100% - 10px) !important;
  margin-right: 10px !important;
  background-color: #262626 !important;
  border: 1px solid #D4AF37 !important;
  padding: 10px 12px !important;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-primary"]:hover,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-primary"]:focus-visible {
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-peek"],
.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-peek"] {
  margin-top: auto !important;
  border-radius: 6px 0 0 6px !important;
  border-right: none !important;
  background-color: #262626 !important;
  border-color: #5A5A5A !important;
  transform: translateX(calc(100% - 64px)) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-peek"]:hover,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="gateway-peek"]:focus-visible {
  transform: translateX(0) !important;
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="voucher"],
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="aux"],
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] .anke-rail-divider,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="gateway"] .anke-magic-rail-footer,
.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="voucher"],
.anke-magic-rail[data-rail-state="gateway"] button.anke-rail-btn[data-rail-role="aux"],
.anke-magic-rail[data-rail-state="gateway"] .anke-rail-divider,
.anke-magic-rail[data-rail-state="gateway"] .anke-magic-rail-footer {
  display: none !important;
  max-height: 0 !important;
  opacity: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border-width: 0 !important;
  overflow: hidden !important;
  pointer-events: none !important;
}
/* STATE C: Active Voucher / Report (Active full-width Maroon/Gold + peeking key-chips) */
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] .anke-magic-rail-list,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] .anke-magic-rail-list,
.anke-magic-rail[data-rail-state="voucher"] .anke-magic-rail-list,
.anke-magic-rail[data-rail-state="report"] .anke-magic-rail-list {
  padding-right: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn.is-rail-active,
.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn.is-rail-active {
  width: calc(100% - 10px) !important;
  margin-right: 10px !important;
  background-color: #800000 !important;
  border: 1px solid #D4AF37 !important;
  color: #FDFBF7 !important;
  padding: 10px 12px !important;
  transform: translateX(0) !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25) !important;
  order: -1 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn.is-rail-active .anke-rail-key {
  color: #D4AF37 !important;
  background-color: rgba(0, 0, 0, 0.22) !important;
  padding: 2px 6px !important;
  border-radius: 3px !important;
  min-width: auto !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]),
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]),
.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]),
.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]) {
  border-radius: 6px 0 0 6px !important;
  border-right: none !important;
  background-color: #292929 !important;
  border-color: #4A4A4A !important;
  padding: 6px 10px !important;
  transform: translateX(calc(100% - 68px)) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]) .anke-rail-label,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]) .anke-rail-label {
  opacity: 0.45 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):hover,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):focus-visible,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):hover,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):focus-visible {
  transform: translateX(0) !important;
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):hover .anke-rail-label,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="voucher"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):focus-visible .anke-rail-label,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):hover .anke-rail-label,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-state="report"] button.anke-rail-btn:not(.is-rail-active):not([data-rail-role="back"]):focus-visible .anke-rail-label {
  opacity: 1 !important;
}
/* STATE B: Alt / Ctrl Hold Context Shortcut Overlay (Strictly hidden unless held) */
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-modifier,
.anke-magic-rail .anke-magic-rail-modifier {
  position: absolute !important;
  inset: 0 !important;
  z-index: 25 !important;
  display: flex !important;
  flex-direction: column !important;
  padding: 10px !important;
  background-color: #2B2B2B !important;
  color: #FDFBF7 !important;
  transform: translateX(100%) !important;
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-modifier="alt"] .anke-magic-rail-base,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-modifier="ctrl"] .anke-magic-rail-base,
.anke-magic-rail[data-rail-modifier="alt"] .anke-magic-rail-base,
.anke-magic-rail[data-rail-modifier="ctrl"] .anke-magic-rail-base {
  transform: translateX(100%) !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-modifier="alt"] .anke-magic-rail-modifier,
#anke-right-shortcut-sidebar.anke-magic-rail[data-rail-modifier="ctrl"] .anke-magic-rail-modifier,
.anke-magic-rail[data-rail-modifier="alt"] .anke-magic-rail-modifier,
.anke-magic-rail[data-rail-modifier="ctrl"] .anke-magic-rail-modifier {
  transform: translateX(0) !important;
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: auto !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-mod-header,
.anke-magic-rail .anke-magic-rail-mod-header {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 8px !important;
  padding-bottom: 8px !important;
  margin-bottom: 8px !important;
  border-bottom: 1px solid #D4AF37 !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-mod-badge,
.anke-magic-rail .anke-magic-rail-mod-badge {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 10px !important;
  font-weight: 800 !important;
  letter-spacing: 0.12em !important;
  text-transform: uppercase !important;
  color: #FDFBF7 !important;
  background-color: #800000 !important;
  border: 1px solid #D4AF37 !important;
  border-radius: 3px !important;
  padding: 2px 6px !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-mod-context,
.anke-magic-rail .anke-magic-rail-mod-context {
  font-size: 11px !important;
  font-weight: 600 !important;
  color: #D4AF37 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-mod-list,
.anke-magic-rail .anke-magic-rail-mod-list {
  flex: 1 1 auto !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 6px !important;
  overflow-y: auto !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-mod-btn,
.anke-magic-rail button.anke-rail-mod-btn {
  appearance: none !important;
  -webkit-appearance: none !important;
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 8px !important;
  padding: 8px 10px !important;
  border-radius: 5px !important;
  background-color: #333333 !important;
  border: 1px solid #525252 !important;
  color: #FDFBF7 !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  text-align: left !important;
  cursor: pointer !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-mod-btn:hover,
#anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-mod-btn:focus-visible {
  background-color: #800000 !important;
  border-color: #D4AF37 !important;
  outline: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-rail-mod-key,
.anke-magic-rail .anke-rail-mod-key {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 10.5px !important;
  font-weight: 800 !important;
  color: #D4AF37 !important;
  background-color: #222222 !important;
  border: 1px solid rgba(212, 175, 55, 0.45) !important;
  border-radius: 3px !important;
  padding: 2px 6px !important;
  flex-shrink: 0 !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-mod-foot,
.anke-magic-rail .anke-magic-rail-mod-foot {
  margin-top: 8px !important;
  padding-top: 8px !important;
  border-top: 1px solid #444444 !important;
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-size: 10px !important;
  color: #C8C2B8 !important;
  text-align: center !important;
  flex-shrink: 0 !important;
}
/* STATE D: In-Rail Frosted Blur Selection & Filter Drawer (Zero Canvas Overlap) */
#anke-right-shortcut-sidebar.anke-magic-rail.is-drawer-open .anke-magic-rail-base,
#anke-right-shortcut-sidebar.anke-magic-rail.is-drawer-open .anke-magic-rail-modifier,
.anke-magic-rail.is-drawer-open .anke-magic-rail-base,
.anke-magic-rail.is-drawer-open .anke-magic-rail-modifier {
  filter: blur(3px) !important;
  opacity: 0.3 !important;
  pointer-events: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot,
.anke-magic-rail .anke-magic-rail-drawer-slot {
  position: absolute !important;
  inset: 0 !important;
  z-index: 40 !important;
  width: 100% !important;
  height: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  background: rgba(253, 251, 247, 0.95) !important;
  backdrop-filter: blur(8px) !important;
  -webkit-backdrop-filter: blur(8px) !important;
  color: #333333 !important;
  border-left: 2px solid #D4AF37 !important;
  transform: translateX(100%) !important;
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
  overflow: hidden !important;
  transition: all 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail.is-drawer-open .anke-magic-rail-drawer-slot,
.anke-magic-rail.is-drawer-open .anke-magic-rail-drawer-slot {
  transform: translateX(0) !important;
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: auto !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot > .anke-left-drawer.is-in-rail,
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot .anke-in-rail-overlay,
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot .anke-db-filter-drawer {
  position: relative !important;
  inset: auto !important;
  top: auto !important;
  right: auto !important;
  bottom: auto !important;
  left: auto !important;
  width: 100% !important;
  max-width: 100% !important;
  height: 100% !important;
  transform: none !important;
  border: none !important;
  border-top: 3px solid #800000 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot > .anke-left-drawer.is-in-rail.is-hidden,
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot .anke-db-filter-drawer:not(.is-open) {
  display: none !important;
}
#anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot .anke-in-rail-overlay {
  padding: 10px !important;
  overflow-y: auto !important;
}
@media (prefers-reduced-motion: reduce) {
  #anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-base,
  #anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-modifier,
  #anke-right-shortcut-sidebar.anke-magic-rail .anke-magic-rail-drawer-slot,
  #anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-btn,
  #anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-report-btn,
  #anke-right-shortcut-sidebar.anke-magic-rail button.anke-rail-mod-btn {
    transition: none !important;
  }
}
`;

/**
 * Self-injects and updates `<style id="anke-magic-rail-styles">` directly at the end of
 * `document.head` at runtime so production builds never depend on external CSS load order
 * or get overridden by utility frameworks.
 */
export function ensureAnkeMagicRailStyles(): HTMLStyleElement | null {
  if (typeof document === 'undefined' || !document.head) return null;
  let styleEl = document.getElementById(ANKE_MAGIC_RAIL_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = ANKE_MAGIC_RAIL_STYLE_ID;
    styleEl.textContent = ANKE_MAGIC_RAIL_CSS;
    document.head.appendChild(styleEl);
    return styleEl;
  }
  if (styleEl.textContent !== ANKE_MAGIC_RAIL_CSS) {
    styleEl.textContent = ANKE_MAGIC_RAIL_CSS;
  }
  if (document.head.lastElementChild !== styleEl && typeof document.head.appendChild === 'function') {
    document.head.appendChild(styleEl);
  }
  return styleEl;
}

// Immediately inject runtime Magic Right Rail styles when loaded in a browser document
if (typeof document !== 'undefined' && document.head) {
  ensureAnkeMagicRailStyles();
}

const ANKE_RAIL_TRANSITION = 'all 0.24s cubic-bezier(0.22, 1, 0.36, 1)';

function applyInlineStyles(
  el: HTMLElement | null | undefined,
  styles: Record<string, string>
): void {
  if (!el || !el.style) return;
  const styleObj = el.style as unknown as Record<string, string>;
  for (const [prop, value] of Object.entries(styles)) {
    styleObj[prop] = value;
  }
}

function applyRailWorkspaceLayoutStyles(): void {
  if (typeof document === 'undefined') return;
  const split = document.getElementById('anke-workspace-split');
  const stage = document.getElementById('anke-main-stage');
  const rail = document.getElementById('anke-right-shortcut-sidebar');
  const base = document.getElementById('anke-magic-rail-base');
  const header = document.getElementById('anke-magic-rail-header');
  const list = document.getElementById('anke-magic-rail-list');

  applyInlineStyles(split, {
    display: 'flex',
    flex: '1 1 auto',
    minHeight: '0',
    width: '100%',
    overflow: 'hidden',
  });
  applyInlineStyles(stage, {
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minWidth: '0',
    width: 'calc(100vw - 260px)',
    background: '#FDFBF7',
    overflowY: 'auto',
  });
  applyInlineStyles(rail, {
    display: 'flex',
    flexDirection: 'column',
    position: 'relative',
    width: '260px',
    minWidth: '260px',
    maxWidth: '260px',
    flex: '0 0 260px',
    background: '#333333',
    color: '#FDFBF7',
    borderLeft: '1px solid #262626',
    overflow: 'hidden',
    boxSizing: 'border-box',
    transition: ANKE_RAIL_TRANSITION,
  });
  applyInlineStyles(base, {
    position: 'relative',
    zIndex: '10',
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    height: '100%',
    padding: '10px 0 10px 10px',
    overflowY: 'auto',
    overflowX: 'hidden',
    boxSizing: 'border-box',
    transition: ANKE_RAIL_TRANSITION,
  });
  applyInlineStyles(header, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '0 12px 8px 2px',
    margin: '0 10px 8px 0',
    borderBottom: '1px solid #4A4A4A',
    flexShrink: '0',
  });
  applyInlineStyles(list, {
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    gap: '5px',
    minHeight: '0',
    overflowY: 'auto',
    overflowX: 'hidden',
  });
}

function applyRailButtonInlineStyle(
  btn: HTMLElement,
  mode: 'gateway-primary' | 'gateway-peek' | 'active' | 'peek-chip' | 'back' | 'hidden',
  hovered = false
): void {
  if (mode === 'hidden') {
    applyInlineStyles(btn, {
      display: 'none',
      position: 'relative',
      right: 'auto',
      bottom: 'auto',
      zIndex: 'auto',
      transform: 'translateX(0)',
      order: '0',
    });
    return;
  }

  if (mode === 'gateway-primary') {
    applyInlineStyles(btn, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      position: 'relative',
      right: 'auto',
      bottom: 'auto',
      zIndex: 'auto',
      width: 'calc(100% - 10px)',
      marginRight: '10px',
      padding: '10px 12px',
      borderRadius: '5px',
      background: hovered ? '#800000' : '#262626',
      color: '#FDFBF7',
      border: '1px solid #D4AF37',
      borderLeft: hovered ? '4px solid #D4AF37' : '1px solid #D4AF37',
      textAlign: 'left',
      cursor: 'pointer',
      transform: 'translateX(0)',
      order: '0',
      flexShrink: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      transition: ANKE_RAIL_TRANSITION,
    });
    return;
  }

  if (mode === 'gateway-peek') {
    applyInlineStyles(btn, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      position: 'fixed',
      right: '0',
      bottom: '52px',
      zIndex: '35',
      width: hovered ? '176px' : '64px',
      marginRight: '0',
      padding: '8px 10px',
      borderRadius: '6px 0 0 6px',
      background: hovered ? '#800000' : '#262626',
      color: '#FDFBF7',
      border: hovered ? '1px solid #D4AF37' : '1px solid #5A5A5A',
      borderRight: 'none',
      borderLeft: hovered ? '4px solid #D4AF37' : '1px solid #5A5A5A',
      textAlign: 'left',
      cursor: 'pointer',
      transform: 'translateX(0)',
      order: '0',
      flexShrink: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      transition: ANKE_RAIL_TRANSITION,
    });
    return;
  }

  if (mode === 'active') {
    applyInlineStyles(btn, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      position: 'relative',
      right: 'auto',
      bottom: 'auto',
      zIndex: 'auto',
      width: 'calc(100% - 10px)',
      marginRight: '10px',
      padding: '10px 12px',
      borderRadius: '5px',
      background: '#800000',
      color: '#FDFBF7',
      border: '1px solid #D4AF37',
      borderLeft: '4px solid #D4AF37',
      textAlign: 'left',
      cursor: 'pointer',
      transform: 'translateX(0)',
      order: '-1',
      flexShrink: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      transition: ANKE_RAIL_TRANSITION,
    });
    return;
  }

  if (mode === 'back') {
    applyInlineStyles(btn, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      position: 'relative',
      right: 'auto',
      bottom: 'auto',
      zIndex: 'auto',
      width: '100%',
      marginRight: '0',
      padding: '8px 11px',
      borderRadius: '5px',
      background: hovered ? '#800000' : '#262626',
      color: '#FDFBF7',
      border: hovered ? '1px solid #D4AF37' : '1px solid #5A5A5A',
      borderLeft: hovered ? '4px solid #D4AF37' : '1px solid #5A5A5A',
      textAlign: 'left',
      cursor: 'pointer',
      transform: 'translateX(0)',
      order: '0',
      flexShrink: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      transition: ANKE_RAIL_TRANSITION,
    });
    return;
  }

  // mode === 'peek-chip' (State C non-active F-key buttons peeking from right edge)
  applyInlineStyles(btn, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: '8px',
    position: 'relative',
    right: 'auto',
    bottom: 'auto',
    zIndex: 'auto',
    width: '100%',
    marginRight: '0',
    padding: '6px 10px',
    borderRadius: '6px 0 0 6px',
    background: hovered ? '#800000' : '#292929',
    color: '#FDFBF7',
    border: hovered ? '1px solid #D4AF37' : '1px solid #4A4A4A',
    borderRight: 'none',
    borderLeft: hovered ? '4px solid #D4AF37' : '1px solid #4A4A4A',
    textAlign: 'left',
    cursor: 'pointer',
    transform: hovered ? 'translateX(0)' : 'translateX(calc(100% - 68px))',
    order: '0',
    flexShrink: '0',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    transition: ANKE_RAIL_TRANSITION,
  });
}

function resolveRailButtonMode(
  btn: HTMLElement,
  screenKind: AnkeMagicRailScreenKind,
  isActive: boolean
): 'gateway-primary' | 'gateway-peek' | 'active' | 'peek-chip' | 'back' | 'hidden' {
  const role = btn.getAttribute('data-rail-role') || '';
  if (role === 'back') {
    return screenKind === 'gateway' ? 'hidden' : 'back';
  }
  if (screenKind === 'gateway') {
    if (role === 'gateway-primary') return 'gateway-primary';
    if (role === 'gateway-peek') return 'gateway-peek';
    return 'hidden';
  }
  if (isActive) return 'active';
  return 'peek-chip';
}

function bindRailButtonHoverListeners(btn: HTMLElement): void {
  if (
    !btn ||
    typeof btn.addEventListener !== 'function' ||
    btn.getAttribute('data-anke-rail-hover-bound') === '1'
  ) {
    return;
  }
  btn.setAttribute('data-anke-rail-hover-bound', '1');
  const setHover = (hovered: boolean): void => {
    const isActive = btn.classList.contains('is-rail-active');
    const mode = resolveRailButtonMode(btn, magicRailContext.screenKind, isActive);
    if (mode !== 'hidden') {
      applyRailButtonInlineStyle(btn, mode, hovered);
    }
  };
  btn.addEventListener('mouseenter', () => setHover(true));
  btn.addEventListener('mouseleave', () => setHover(false));
  btn.addEventListener('focus', () => setHover(true));
  btn.addEventListener('blur', () => setHover(false));
}

function renderMagicRailModifierDom(): void {
  if (typeof document === 'undefined') return;
  ensureAnkeMagicRailStyles();
  const rail = document.getElementById('anke-right-shortcut-sidebar');
  if (!rail) return;

  rail.setAttribute('data-rail-modifier', magicRailModifier);
  const basePanel = document.getElementById('anke-magic-rail-base');
  const modPanel = document.getElementById('anke-magic-rail-modifier');
  const modBadge = document.getElementById('anke-magic-rail-mod-badge');
  const modContext = document.getElementById('anke-magic-rail-mod-context');
  const modList = document.getElementById('anke-magic-rail-mod-list');
  const isDrawerOpen = rail.classList.contains('is-drawer-open');

  if (!modPanel || !modList) return;

  if (magicRailModifier === 'none') {
    modPanel.setAttribute('aria-hidden', 'true');
    applyInlineStyles(modPanel, {
      display: 'none',
      opacity: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    applyInlineStyles(basePanel, {
      filter: isDrawerOpen ? 'blur(3px)' : 'none',
      opacity: isDrawerOpen ? '0.3' : '1',
      pointerEvents: isDrawerOpen ? 'none' : 'auto',
      transition: ANKE_RAIL_TRANSITION,
    });
    return;
  }

  modPanel.setAttribute('aria-hidden', 'false');
  applyInlineStyles(modPanel, {
    display: 'flex',
    position: 'absolute',
    inset: '0',
    zIndex: '25',
    flexDirection: 'column',
    padding: '10px',
    background: '#2B2B2B',
    color: '#FDFBF7',
    filter: isDrawerOpen ? 'blur(3px)' : 'none',
    opacity: isDrawerOpen ? '0.3' : '1',
    visibility: 'visible',
    transform: 'translateX(0)',
    pointerEvents: isDrawerOpen ? 'none' : 'auto',
    boxSizing: 'border-box',
    transition: ANKE_RAIL_TRANSITION,
  });
  applyInlineStyles(basePanel, {
    filter: isDrawerOpen ? 'blur(3px)' : 'none',
    opacity: '0',
    pointerEvents: 'none',
    transition: ANKE_RAIL_TRANSITION,
  });

  if (modBadge) {
    modBadge.textContent = magicRailModifier === 'alt' ? 'ALT SHORTCUTS' : 'CTRL SHORTCUTS';
    applyInlineStyles(modBadge, {
      fontSize: '10px',
      fontWeight: '800',
      letterSpacing: '0.12em',
      textTransform: 'uppercase',
      color: '#FDFBF7',
      background: '#800000',
      border: '1px solid #D4AF37',
      borderRadius: '3px',
      padding: '2px 6px',
    });
  }
  if (modContext) {
    modContext.textContent =
      magicRailContext.screenTitle ||
      (magicRailContext.screenKind === 'gateway'
        ? 'Gateway'
        : magicRailContext.screenKind === 'voucher'
          ? 'Voucher'
          : 'Report');
    applyInlineStyles(modContext, {
      fontSize: '11px',
      fontWeight: '600',
      color: '#D4AF37',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
  }

  const actions = getAnkeMagicRailModifierShortcuts(
    magicRailContext.screenKind,
    magicRailModifier,
    magicRailContext.reportActions || []
  );

  modList.innerHTML = '';
  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'anke-rail-mod-btn';
    btn.setAttribute('data-rail-mod-shortcut', act.shortcut);
    applyInlineStyles(btn, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      width: '100%',
      padding: '7px 10px',
      borderRadius: '4px',
      background: '#383838',
      color: '#FDFBF7',
      border: '1px solid #525252',
      fontSize: '11.5px',
      fontWeight: '600',
      textAlign: 'left',
      cursor: 'pointer',
      transition: ANKE_RAIL_TRANSITION,
    });
    btn.innerHTML = `<span class="anke-rail-mod-key" style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;font-weight:800;color:#D4AF37;min-width:58px;flex-shrink:0;">${escapeAnkeHtml(act.shortcut)}</span><span style="color:#FDFBF7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeAnkeHtml(act.label)}</span>`;
    if (typeof btn.addEventListener === 'function') {
      btn.addEventListener('mouseenter', () => {
        applyInlineStyles(btn, { background: '#800000', borderColor: '#D4AF37' });
      });
      btn.addEventListener('mouseleave', () => {
        applyInlineStyles(btn, { background: '#383838', borderColor: '#525252' });
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        setAnkeMagicRailModifier('none');
        if (act.onClick) {
          act.onClick();
        } else {
          dispatchSyntheticShortcut(act.shortcut);
        }
      });
    }
    modList.appendChild(btn);
  }
}

function renderMagicRailBaseDom(): void {
  if (typeof document === 'undefined') return;
  ensureAnkeMagicRailStyles();
  applyRailWorkspaceLayoutStyles();
  const rail = document.getElementById('anke-right-shortcut-sidebar');
  if (!rail) return;

  const screenKind = magicRailContext.screenKind;
  rail.setAttribute('data-rail-state', screenKind);

  const titleEl = document.getElementById('anke-magic-rail-title');
  if (titleEl) {
    if (screenKind === 'gateway') {
      titleEl.textContent = 'GATEWAY';
    } else if (screenKind === 'voucher') {
      titleEl.textContent = (magicRailContext.screenTitle || 'VOUCHER').toUpperCase();
    } else {
      titleEl.textContent = 'REPORT RAIL';
    }
    applyInlineStyles(titleEl, {
      fontSize: '10px',
      fontWeight: '800',
      letterSpacing: '0.14em',
      textTransform: 'uppercase',
      color: '#D4AF37',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
  }

  // Dividers & Back footer visibility (hidden on Gateway State A, visible on State C)
  if (typeof rail.querySelectorAll === 'function') {
    rail.querySelectorAll<HTMLElement>('.anke-rail-divider').forEach((div) => {
      applyInlineStyles(div, {
        display: screenKind === 'gateway' ? 'none' : 'block',
        height: '1px',
        background: '#4A4A4A',
        margin: '4px 10px 4px 0',
        flexShrink: '0',
      });
    });

    rail.querySelectorAll<HTMLElement>('.anke-magic-rail-footer').forEach((footer) => {
      applyInlineStyles(footer, {
        display: screenKind === 'gateway' ? 'none' : 'block',
        padding: '8px 10px 0 0',
        marginTop: '8px',
        borderTop: '1px solid #4A4A4A',
        flexShrink: '0',
      });
    });

    // Active voucher standout button + State A / State C inline styles
    const activeKeyNorm = normalizeShortcutToken(magicRailContext.activeKey || '');
    rail.querySelectorAll<HTMLElement>('.anke-rail-btn').forEach((btn) => {
      const keyAttr = normalizeShortcutToken(
        btn.getAttribute('data-rail-key') || btn.getAttribute('data-key') || ''
      );
      const isActive =
        screenKind === 'voucher' &&
        Boolean(activeKeyNorm) &&
        keyAttr === activeKeyNorm;
      btn.classList.toggle('is-rail-active', isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');

      const mode = resolveRailButtonMode(btn, screenKind, isActive);
      applyRailButtonInlineStyle(btn, mode, false);
      bindRailButtonHoverListeners(btn);
    });
  }

  // Report standout banner + report-specific actions
  const reportBanner = document.getElementById('anke-magic-rail-report-banner');
  const reportName = document.getElementById('anke-magic-rail-report-name');
  const reportActionsEl = document.getElementById('anke-magic-rail-report-actions');

  const isReport = screenKind === 'report';
  if (reportBanner) {
    reportBanner.classList.toggle('is-hidden', !isReport);
    applyInlineStyles(reportBanner, isReport
      ? {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          margin: '0 10px 8px 0',
          padding: '9px 11px',
          borderRadius: '5px',
          background: '#800000',
          color: '#FDFBF7',
          border: '1px solid #D4AF37',
          borderLeft: '4px solid #D4AF37',
          flexShrink: '0',
          transition: ANKE_RAIL_TRANSITION,
        }
      : { display: 'none' });
  }
  if (reportName && isReport) {
    reportName.textContent = magicRailContext.screenTitle || 'Financial Report';
  }
  if (reportActionsEl) {
    const actions = isReport ? magicRailContext.reportActions || [] : [];
    const showActions = isReport && actions.length > 0;
    reportActionsEl.classList.toggle('is-hidden', !showActions);
    applyInlineStyles(reportActionsEl, showActions
      ? {
          display: 'flex',
          flexDirection: 'column',
          gap: '5px',
          margin: '0 10px 10px 0',
          paddingBottom: '10px',
          borderBottom: '1px solid #4A4A4A',
          flexShrink: '0',
        }
      : { display: 'none' });
    reportActionsEl.innerHTML = '';
    for (const act of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `anke-rail-report-btn${act.active ? ' is-active' : ''}`;
      btn.setAttribute('data-rail-report-action', act.id);
      const baseBg = act.active ? '#800000' : '#262626';
      const baseBorder = act.active ? '1px solid #D4AF37' : '1px solid #4E4E4E';
      const baseBorderLeft = act.active ? '4px solid #D4AF37' : '1px solid #4E4E4E';
      applyInlineStyles(btn, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        width: '100%',
        padding: '7px 10px',
        borderRadius: '4px',
        background: baseBg,
        color: '#FDFBF7',
        border: baseBorder,
        borderLeft: baseBorderLeft,
        fontSize: '11.5px',
        fontWeight: '600',
        textAlign: 'left',
        cursor: 'pointer',
        transition: ANKE_RAIL_TRANSITION,
      });
      btn.innerHTML = `<span class="anke-rail-key" style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;font-weight:800;color:#D4AF37;min-width:44px;flex-shrink:0;">${escapeAnkeHtml(act.shortcut)}</span><span class="anke-rail-label" style="color:#FDFBF7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeAnkeHtml(act.label)}</span>`;
      if (typeof btn.addEventListener === 'function') {
        btn.addEventListener('mouseenter', () => {
          applyInlineStyles(btn, {
            background: '#800000',
            border: '1px solid #D4AF37',
            borderLeft: '4px solid #D4AF37',
          });
        });
        btn.addEventListener('mouseleave', () => {
          applyInlineStyles(btn, {
            background: baseBg,
            border: baseBorder,
            borderLeft: baseBorderLeft,
          });
        });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          act.onClick?.();
        });
      }
      reportActionsEl.appendChild(btn);
    }
  }
}

export function resetRailModifierState(): void {
  magicRailModifier = 'none';
  renderMagicRailModifierDom();
}

export function setAnkeMagicRailModifier(modifier: AnkeMagicRailModifier): void {
  if (modifier === 'none') {
    resetRailModifierState();
    return;
  }
  if (magicRailModifier === modifier) return;
  magicRailModifier = modifier;
  renderMagicRailModifierDom();
}

export function setAnkeMagicRailState(context: AnkeMagicRailContext): void {
  magicRailContext = {
    screenKind: context.screenKind,
    activeKey: context.activeKey,
    screenTitle: context.screenTitle,
    reportActions: context.reportActions ?? (context.screenKind === 'report' ? magicRailContext.reportActions : []),
  };
  renderMagicRailBaseDom();
  renderMagicRailModifierDom();
}

export function setAnkeMagicRailReportActions(
  screenTitle: string,
  actions: AnkeMagicRailAction[]
): void {
  magicRailContext = {
    screenKind: 'report',
    screenTitle,
    reportActions: actions,
  };
  renderMagicRailBaseDom();
  renderMagicRailModifierDom();
}

export function clearAnkeMagicRailReportActions(): void {
  magicRailContext = {
    ...magicRailContext,
    reportActions: [],
  };
  renderMagicRailBaseDom();
}

/**
 * Syncs State D (.is-drawer-open) on `#anke-right-shortcut-sidebar` based on whether
 * any visible selection/filter/compare drawer is currently open inside the 260px rail slot.
 */
export function syncAnkeMagicRailDrawerState(): boolean {
  if (typeof document === 'undefined') return false;
  ensureAnkeMagicRailStyles();
  const rail = document.getElementById('anke-right-shortcut-sidebar');
  const slot = document.getElementById('anke-magic-rail-drawer-slot');
  if (!rail || !slot) return false;

  let hasOpen = false;
  for (const child of Array.from(slot.children)) {
    const el = child as HTMLElement;
    if (el.classList.contains('is-hidden')) continue;
    // Daybook filter host wraps an inner <aside class="anke-db-filter-drawer">
    const dbDrawer = typeof el.querySelector === 'function'
      ? el.querySelector<HTMLElement>('.anke-db-filter-drawer')
      : null;
    if (dbDrawer) {
      if (dbDrawer.classList.contains('is-open')) {
        hasOpen = true;
        break;
      }
      continue;
    }
    if (el.getAttribute('aria-hidden') === 'true') continue;
    hasOpen = true;
    break;
  }

  rail.classList.toggle('is-drawer-open', hasOpen);
  slot.setAttribute('aria-hidden', hasOpen ? 'false' : 'true');

  const basePanel = document.getElementById('anke-magic-rail-base');
  const modPanel = document.getElementById('anke-magic-rail-modifier');

  if (hasOpen) {
    applyInlineStyles(basePanel, {
      filter: 'blur(3px)',
      opacity: '0.3',
      pointerEvents: 'none',
      transition: ANKE_RAIL_TRANSITION,
    });
    if (magicRailModifier !== 'none') {
      applyInlineStyles(modPanel, {
        filter: 'blur(3px)',
        opacity: '0.3',
        pointerEvents: 'none',
        transition: ANKE_RAIL_TRANSITION,
      });
    }
    applyInlineStyles(slot, {
      display: 'flex',
      position: 'absolute',
      inset: '0',
      zIndex: '40',
      width: '100%',
      height: '100%',
      flexDirection: 'column',
      background: 'rgba(253, 251, 247, 0.95)',
      backdropFilter: 'blur(8px)',
      color: '#333333',
      borderLeft: '2px solid #D4AF37',
      opacity: '1',
      visibility: 'visible',
      transform: 'translateX(0)',
      pointerEvents: 'auto',
      overflow: 'hidden',
      boxSizing: 'border-box',
      transition: ANKE_RAIL_TRANSITION,
    });
  } else {
    applyInlineStyles(slot, {
      display: 'none',
      opacity: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    applyInlineStyles(basePanel, {
      filter: 'none',
      opacity: magicRailModifier === 'none' ? '1' : '0',
      pointerEvents: magicRailModifier === 'none' ? 'auto' : 'none',
      transition: ANKE_RAIL_TRANSITION,
    });
    applyInlineStyles(modPanel, {
      filter: 'none',
      opacity: magicRailModifier === 'none' ? '0' : '1',
      pointerEvents: magicRailModifier === 'none' ? 'none' : 'auto',
      transition: ANKE_RAIL_TRANSITION,
    });
  }

  return hasOpen;
}

/**
 * Mounts any custom selection/filter/compare drawer strictly inside the 260px
 * Anke Magic Right Rail slot (State D frosted blur, zero workspace overlap),
 * falling back cleanly to `fallbackParent` in headless/standalone test setups.
 */
export function mountAnkeMagicRailDrawer(
  drawerEl: HTMLElement,
  fallbackParent?: HTMLElement | null
): () => void {
  if (typeof document === 'undefined') return () => {};
  const slot = document.getElementById('anke-magic-rail-drawer-slot');
  if (slot) {
    drawerEl.classList.add('anke-in-rail-overlay');
    slot.appendChild(drawerEl);
    syncAnkeMagicRailDrawerState();
    return () => {
      if (drawerEl.parentElement === slot) {
        drawerEl.remove();
      }
      syncAnkeMagicRailDrawerState();
    };
  }
  const host = fallbackParent || document.body;
  if (host) {
    host.appendChild(drawerEl);
  }
  return () => {
    drawerEl.remove();
  };
}

/**
 * Initializes the global Alt / Ctrl hold listener (State B) and syncs the
 * Anke Magic Right Rail DOM state. Safe to call multiple times (idempotent).
 */
export function initAnkeMagicRailController(): AnkeMagicRailControllerHandle {
  ensureAnkeMagicRailStyles();
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !magicRailControllerCleanup) {
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (!ev || typeof ev.key !== 'string') return;
      const rail = document.getElementById('anke-right-shortcut-sidebar');
      if (!rail || rail.classList.contains('is-drawer-open')) return;

      // Immediately release on Alt+Tab / Ctrl+Tab window or tab switching
      if (ev.key === 'Tab') {
        if (magicRailModifier !== 'none') resetRailModifierState();
        return;
      }

      if (ev.key === 'Alt' && !ev.ctrlKey && !ev.metaKey) {
        setAnkeMagicRailModifier('alt');
      } else if ((ev.key === 'Control' || ev.key === 'Meta') && !ev.altKey) {
        setAnkeMagicRailModifier('ctrl');
      } else if (magicRailModifier !== 'none') {
        // User pressed a shortcut combo (e.g. Alt+C or Ctrl+A) — release overlay cleanly
        resetRailModifierState();
      }
    };

    const onKeyUp = (ev: KeyboardEvent): void => {
      if (!ev || typeof ev.key !== 'string') return;
      if (
        (ev.key === 'Alt' && magicRailModifier === 'alt') ||
        ((ev.key === 'Control' || ev.key === 'Meta') && magicRailModifier === 'ctrl') ||
        (!ev.altKey && !ev.ctrlKey && !ev.metaKey && magicRailModifier !== 'none')
      ) {
        resetRailModifierState();
      }
    };

    const onPointerGuard = (ev: MouseEvent): void => {
      if (magicRailModifier !== 'none' && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        resetRailModifierState();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', resetRailModifierState);
    window.addEventListener('focus', resetRailModifierState);
    window.addEventListener('pagehide', resetRailModifierState);
    document.addEventListener('visibilitychange', resetRailModifierState);
    window.addEventListener('pointerdown', onPointerGuard, true);

    magicRailControllerCleanup = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', resetRailModifierState);
      window.removeEventListener('focus', resetRailModifierState);
      window.removeEventListener('pagehide', resetRailModifierState);
      document.removeEventListener('visibilitychange', resetRailModifierState);
      window.removeEventListener('pointerdown', onPointerGuard, true);
      magicRailControllerCleanup = null;
    };

    renderMagicRailBaseDom();
    resetRailModifierState();
    syncAnkeMagicRailDrawerState();
  }

  return {
    setContext: (ctx) => setAnkeMagicRailState(ctx),
    setModifier: (mod) => setAnkeMagicRailModifier(mod),
    getState: () => ({
      context: { ...magicRailContext },
      modifier: magicRailModifier,
      drawerOpen: syncAnkeMagicRailDrawerState(),
    }),
    destroy: () => {
      magicRailControllerCleanup?.();
      magicRailModifier = 'none';
      magicRailContext = { screenKind: 'gateway', screenTitle: 'GATEWAY', reportActions: [] };
      renderMagicRailBaseDom();
      renderMagicRailModifierDom();
      syncAnkeMagicRailDrawerState();
    },
  };
}




