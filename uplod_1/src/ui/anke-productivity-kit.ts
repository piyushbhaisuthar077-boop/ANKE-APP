/**
 * ANKE CLOUD OS — PRODUCTIVITY KIT (PART 2, DOMAIN 1)
 * Implements:
 * - Rule 95: Split-Screen / Multi-Pane Compare Mode
 * - Rules 21, 22 & 96: Smart Narration Auto-Complete Dictionary & Repeat Helpers
 * - Rule 97: Zero-Dead-End Actionable Empty States
 *
 * Strictly adheres to the fixed 60-30-10 Matte Corporate Palette (#FDFBF7, #333333,
 * #800000, #D4AF37), Rule 3 universal keyboard semantics, Rule 66 original brand
 * identity, and Rule 91 HTML escaping.
 */

// ============================================================================
// Shared Escaping Utility (Rule 91)
// ============================================================================

function escapeProductivityHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// 1. Split-Screen / Multi-Pane Compare Mode (Rule 95)
// ============================================================================

export type AnkeSecondaryPaneCleanup = void | string | (() => void) | { destroy: () => void };

export type AnkeSecondaryPaneRenderer = (container: HTMLElement) => AnkeSecondaryPaneCleanup;

export interface AnkeSplitCompareOptions {
  /** Subtitle displayed under the compare pane title (e.g., Party name or Date range). */
  subtitle?: string;
  /** Optional footer hint text shown at the bottom of the secondary pane. */
  footerHint?: string;
  /** Close on Escape key when no higher-level modal is open. Defaults to true. */
  closeOnEscape?: boolean;
  /** Callback fired whenever the split pane is closed back to single-pane full width. */
  onClose?: () => void;
}

export interface AnkeSplitCompareHandle {
  isOpen: () => boolean;
  getTitle: () => string;
  setTitle: (nextTitle: string, nextSubtitle?: string) => void;
  refresh: (nextRenderer?: AnkeSecondaryPaneRenderer) => void;
  close: () => void;
  primaryPaneEl: HTMLElement | null;
  secondaryPaneEl: HTMLElement | null;
  secondaryBodyEl: HTMLElement | null;
}

interface ActiveSplitSession {
  primaryContainer: HTMLElement;
  gridEl: HTMLElement;
  primaryPaneEl: HTMLElement;
  secondaryPaneEl: HTMLElement;
  secondaryBodyEl: HTMLElement;
  titleEl: HTMLElement | null;
  subtitleEl: HTMLElement | null;
  title: string;
  subtitle: string;
  renderer: AnkeSecondaryPaneRenderer;
  rendererCleanup: (() => void) | null;
  onClose?: () => void;
  keydownListener: ((e: KeyboardEvent) => void) | null;
  closeBtnEl: HTMLElement | null;
  closeBtnListener: ((e: Event) => void) | null;
  isOpen: boolean;
  handle: AnkeSplitCompareHandle;
}

const activeSplitSessions = new WeakMap<HTMLElement, ActiveSplitSession>();

function runSecondaryRenderer(
  bodyEl: HTMLElement,
  renderer: AnkeSecondaryPaneRenderer
): (() => void) | null {
  bodyEl.innerHTML = '';
  const result = renderer(bodyEl);
  if (typeof result === 'string') {
    bodyEl.innerHTML = result;
    return null;
  }
  if (typeof result === 'function') {
    return result;
  }
  if (result && typeof result === 'object' && typeof result.destroy === 'function') {
    return () => result.destroy();
  }
  return null;
}

function hasHigherPriorityOverlayOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector(
      '.anke-goto-backdrop, .anke-help-backdrop, .anke-modal-backdrop, .anke-narration-popover:not(.is-hidden)'
    )
  );
}

function teardownSplitSession(session: ActiveSplitSession): void {
  if (!session.isOpen) return;
  session.isOpen = false;

  if (session.rendererCleanup) {
    try {
      session.rendererCleanup();
    } catch {
      // Defensive cleanup per Rule 90
    }
    session.rendererCleanup = null;
  }

  if (session.keydownListener && typeof window !== 'undefined') {
    window.removeEventListener('keydown', session.keydownListener);
    session.keydownListener = null;
  }

  if (session.closeBtnEl && session.closeBtnListener) {
    session.closeBtnEl.removeEventListener('click', session.closeBtnListener);
    session.closeBtnListener = null;
  }

  // Restore original primary children intact (preserving all live DOM nodes & event listeners)
  const { primaryContainer, primaryPaneEl, gridEl } = session;
  const restoredNodes = Array.from(primaryPaneEl.childNodes);

  if (typeof gridEl.remove === 'function') {
    gridEl.remove();
  } else if (primaryContainer.contains(gridEl)) {
    primaryContainer.removeChild(gridEl);
  }

  for (const node of restoredNodes) {
    primaryContainer.appendChild(node);
  }

  primaryContainer.classList.remove('anke-split-host');
  primaryContainer.removeAttribute('data-anke-split-open');
  activeSplitSessions.delete(primaryContainer);
  session.onClose?.();
}

export function isSplitCompareOpen(primaryContainer: HTMLElement | null | undefined): boolean {
  if (!primaryContainer) return false;
  return Boolean(activeSplitSessions.get(primaryContainer)?.isOpen);
}

export function closeSplitCompareWorkspace(primaryContainer: HTMLElement | null | undefined): boolean {
  if (!primaryContainer) return false;
  const session = activeSplitSessions.get(primaryContainer);
  if (!session || !session.isOpen) return false;
  teardownSplitSession(session);
  return true;
}

/**
 * Toggles Split-Screen / Multi-Pane Compare Mode (Rule 95) alongside an active workspace.
 * - When closed: wraps live primary children without destroying their event listeners and
 *   mounts a matte Ivory/Charcoal/Maroon secondary compare pane beside them.
 * - When already open with the same title (or no renderer): closes back to 100% full-width mode.
 * - When already open with a different title & renderer: swaps the secondary pane in-place.
 */
export function toggleSplitCompareWorkspace(
  primaryContainer: HTMLElement,
  secondaryRenderer?: AnkeSecondaryPaneRenderer,
  title = 'Compare Reference',
  options: AnkeSplitCompareOptions = {}
): AnkeSplitCompareHandle {
  const normalizedTitle = String(title || 'Compare Reference').trim();
  const existing = activeSplitSessions.get(primaryContainer);

  // Toggle OFF when called again with the same title or without a secondary renderer
  if (existing && existing.isOpen) {
    if (!secondaryRenderer || existing.title === normalizedTitle) {
      teardownSplitSession(existing);
      return existing.handle;
    }

    // Swap secondary content seamlessly while preserving the active primary voucher/form
    if (existing.rendererCleanup) {
      try {
        existing.rendererCleanup();
      } catch {
        // Ignore cleanup errors
      }
      existing.rendererCleanup = null;
    }
    existing.title = normalizedTitle;
    existing.subtitle = options.subtitle ?? 'Live Side-by-Side Reconciliation';
    existing.renderer = secondaryRenderer;
    if (options.onClose) existing.onClose = options.onClose;
    if (existing.titleEl) existing.titleEl.textContent = existing.title;
    if (existing.subtitleEl) existing.subtitleEl.textContent = existing.subtitle;
    existing.rendererCleanup = runSecondaryRenderer(existing.secondaryBodyEl, secondaryRenderer);
    return existing.handle;
  }

  if (!secondaryRenderer) {
    return {
      isOpen: () => false,
      getTitle: () => normalizedTitle,
      setTitle: () => {},
      refresh: () => {},
      close: () => {},
      primaryPaneEl: null,
      secondaryPaneEl: null,
      secondaryBodyEl: null,
    };
  }

  const doc = primaryContainer.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) {
    return {
      isOpen: () => false,
      getTitle: () => normalizedTitle,
      setTitle: () => {},
      refresh: () => {},
      close: () => {},
      primaryPaneEl: null,
      secondaryPaneEl: null,
      secondaryBodyEl: null,
    };
  }

  const subtitle = options.subtitle || 'Live Side-by-Side Reconciliation';
  const footerHint =
    options.footerHint || 'Verify balances while entering vouchers · Press Esc to return full-width';

  const gridEl = doc.createElement('div');
  gridEl.className = 'anke-split-grid';
  gridEl.setAttribute('data-anke-split-grid', '1');

  const primaryPaneEl = doc.createElement('div');
  primaryPaneEl.className = 'anke-split-primary';
  primaryPaneEl.setAttribute('data-anke-split-primary', '1');

  // Preserve every live child node inside primaryContainer without serializing innerHTML
  const existingChildren = Array.from(primaryContainer.childNodes);
  for (const child of existingChildren) {
    primaryPaneEl.appendChild(child);
  }

  const secondaryPaneEl = doc.createElement('aside');
  secondaryPaneEl.className = 'anke-split-secondary anke-no-print';
  secondaryPaneEl.setAttribute('data-anke-split-secondary', '1');
  secondaryPaneEl.setAttribute('aria-label', normalizedTitle);
  secondaryPaneEl.innerHTML = `
    <div class="anke-split-secondary-header">
      <div class="anke-split-secondary-heading">
        <div class="anke-split-secondary-title" data-anke-split-title="1">${escapeProductivityHtml(normalizedTitle)}</div>
        <div class="anke-split-secondary-sub" data-anke-split-sub="1">${escapeProductivityHtml(subtitle)}</div>
      </div>
      <div class="anke-split-secondary-actions">
        <span class="anke-kbd">Esc</span>
        <button
          type="button"
          class="anke-fuzzy-close-btn"
          data-anke-split-close="1"
          title="Close Split Compare (Esc)"
          aria-label="Close Split Compare"
        >&times;</button>
      </div>
    </div>
    <div class="anke-split-secondary-body" data-anke-split-body="1"></div>
    <div class="anke-split-secondary-footer">
      <span>${escapeProductivityHtml(footerHint)}</span>
    </div>
  `;

  gridEl.appendChild(primaryPaneEl);
  gridEl.appendChild(secondaryPaneEl);
  primaryContainer.appendChild(gridEl);
  primaryContainer.classList.add('anke-split-host');
  primaryContainer.setAttribute('data-anke-split-open', '1');

  const titleEl = secondaryPaneEl.querySelector<HTMLElement>('[data-anke-split-title="1"]');
  const subtitleEl = secondaryPaneEl.querySelector<HTMLElement>('[data-anke-split-sub="1"]');
  const secondaryBodyEl =
    secondaryPaneEl.querySelector<HTMLElement>('[data-anke-split-body="1"]') || secondaryPaneEl;
  const closeBtnEl = secondaryPaneEl.querySelector<HTMLElement>('[data-anke-split-close="1"]');

  const session: ActiveSplitSession = {
    primaryContainer,
    gridEl,
    primaryPaneEl,
    secondaryPaneEl,
    secondaryBodyEl,
    titleEl,
    subtitleEl,
    title: normalizedTitle,
    subtitle,
    renderer: secondaryRenderer,
    rendererCleanup: null,
    onClose: options.onClose,
    keydownListener: null,
    closeBtnEl,
    closeBtnListener: null,
    isOpen: true,
    handle: null as unknown as AnkeSplitCompareHandle,
  };

  const handle: AnkeSplitCompareHandle = {
    isOpen: () => session.isOpen,
    getTitle: () => session.title,
    setTitle: (nextTitle: string, nextSubtitle?: string) => {
      session.title = String(nextTitle || '').trim() || session.title;
      if (session.titleEl) session.titleEl.textContent = session.title;
      if (nextSubtitle !== undefined) {
        session.subtitle = nextSubtitle;
        if (session.subtitleEl) session.subtitleEl.textContent = nextSubtitle;
      }
    },
    refresh: (nextRenderer?: AnkeSecondaryPaneRenderer) => {
      if (!session.isOpen) return;
      if (nextRenderer) session.renderer = nextRenderer;
      if (session.rendererCleanup) {
        try {
          session.rendererCleanup();
        } catch {
          // Ignore cleanup errors
        }
        session.rendererCleanup = null;
      }
      session.rendererCleanup = runSecondaryRenderer(session.secondaryBodyEl, session.renderer);
    },
    close: () => teardownSplitSession(session),
    primaryPaneEl,
    secondaryPaneEl,
    secondaryBodyEl,
  };

  session.handle = handle;
  activeSplitSessions.set(primaryContainer, session);

  session.rendererCleanup = runSecondaryRenderer(secondaryBodyEl, secondaryRenderer);

  if (closeBtnEl) {
    const onCloseClick = (e: Event): void => {
      e.preventDefault();
      teardownSplitSession(session);
    };
    closeBtnEl.addEventListener('click', onCloseClick);
    session.closeBtnListener = onCloseClick;
  }

  if (options.closeOnEscape !== false && typeof window !== 'undefined') {
    const onKeydown = (e: KeyboardEvent): void => {
      if (!session.isOpen || e.key !== 'Escape' || e.defaultPrevented) return;
      if (hasHigherPriorityOverlayOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      teardownSplitSession(session);
    };
    window.addEventListener('keydown', onKeydown);
    session.keydownListener = onKeydown;
  }

  return handle;
}

// ============================================================================
// 2. Smart Narration Auto-Complete Dictionary & Repeat Helpers (Rules 21, 22 & 96)
// ============================================================================

export const DEFAULT_ANKE_NARRATION_PHRASES: readonly string[] = [
  'NEFT Ref ',
  'UPI Ref ',
  'RTGS Ref ',
  'Cheque No. ',
  'Cash Received',
  'Goods sold on credit',
];

export type AnkeNarrationSuggestionSource = 'party' | 'recent' | 'dictionary';

export interface AnkeNarrationSuggestion {
  text: string;
  source: AnkeNarrationSuggestionSource;
  sourceLabel: string;
}

export interface AnkeSmartNarrationContext {
  /** Previous saved voucher narration (filled on Ctrl+R). */
  lastVoucherNarration?: string;
  /** Dynamic getter for previous saved voucher narration (filled on Ctrl+R). */
  getLastVoucherNarration?: () => string | null | undefined;
  /** Active Party/Ledger name for contextual labeling & lookup. */
  partyName?: string;
  /** Dynamic getter for active Party/Ledger name. */
  getPartyName?: () => string | null | undefined;
  /** Last narration used for the currently selected Party/Ledger (filled on Alt+R). */
  lastPartyNarration?: string;
  /** Dynamic getter for last narration used for the currently selected Party/Ledger (filled on Alt+R). */
  getLastPartyNarration?: (partyName?: string) => string | null | undefined;
  /** Party-specific recent narrations shown in autocomplete suggestions. */
  partyNarrations?: readonly string[];
  /** Dynamic getter for party-specific recent narrations. */
  getPartyNarrations?: (partyName?: string) => readonly string[];
  /** General recent voucher narrations shown in autocomplete suggestions. */
  recentNarrations?: readonly string[];
  /** Dynamic getter for general recent voucher narrations. */
  getRecentNarrations?: () => readonly string[];
  /** Override or extend the default accounting phrase dictionary. */
  phrases?: readonly string[];
  /** Maximum number of inline suggestions displayed. Defaults to 8. */
  maxSuggestions?: number;
  /** Optional host element for the autocomplete popover (defaults to inputElement.parentElement). */
  popoverHost?: HTMLElement | null;
  /** Optional callback triggered when narration is inserted via Ctrl+R, Alt+R, or autocomplete. */
  onApply?: (value: string, source: 'ctrl-r' | 'alt-r' | 'autocomplete') => void;
}

export interface AnkeSmartNarrationHandle {
  getSuggestions: (query?: string) => AnkeNarrationSuggestion[];
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  applyLastVoucher: () => string | null;
  applyLastParty: () => string | null;
  destroy: () => void;
}

function resolvePartyName(context: AnkeSmartNarrationContext): string {
  return String(context.getPartyName ? context.getPartyName() || '' : context.partyName || '').trim();
}

export function resolveLastVoucherNarration(context: AnkeSmartNarrationContext): string {
  const direct = context.getLastVoucherNarration
    ? context.getLastVoucherNarration()
    : context.lastVoucherNarration;
  if (direct && String(direct).trim()) return String(direct);

  const recents = context.getRecentNarrations
    ? context.getRecentNarrations()
    : context.recentNarrations || [];
  const firstRecent = recents.find((r) => String(r || '').trim().length > 0);
  return firstRecent ? String(firstRecent) : '';
}

export function resolveLastPartyNarration(context: AnkeSmartNarrationContext): string {
  const partyName = resolvePartyName(context);
  const direct = context.getLastPartyNarration
    ? context.getLastPartyNarration(partyName || undefined)
    : context.lastPartyNarration;
  if (direct && String(direct).trim()) return String(direct);

  const partyList = context.getPartyNarrations
    ? context.getPartyNarrations(partyName || undefined)
    : context.partyNarrations || [];
  const firstParty = partyList.find((r) => String(r || '').trim().length > 0);
  return firstParty ? String(firstParty) : '';
}

/**
 * Pure, deterministic suggestion ranker combining party-specific narrations,
 * recent voucher narrations, and standard accounting phrases.
 */
export function getNarrationSuggestions(
  query: string,
  context: AnkeSmartNarrationContext = {}
): AnkeNarrationSuggestion[] {
  const maxSuggestions = Math.max(1, Math.floor(context.maxSuggestions ?? 8));
  const partyName = resolvePartyName(context);

  const partyList = context.getPartyNarrations
    ? context.getPartyNarrations(partyName || undefined)
    : context.partyNarrations || [];
  const lastParty = resolveLastPartyNarration(context);
  const recentList = context.getRecentNarrations
    ? context.getRecentNarrations()
    : context.recentNarrations || [];
  const lastVoucher = resolveLastVoucherNarration(context);
  const dictionaryPhrases =
    context.phrases && context.phrases.length > 0
      ? context.phrases
      : DEFAULT_ANKE_NARRATION_PHRASES;

  const seen = new Set<string>();
  const pool: Array<AnkeNarrationSuggestion & { priority: number }> = [];

  const pushCandidate = (
    rawText: string | null | undefined,
    source: AnkeNarrationSuggestionSource,
    sourceLabel: string,
    priority: number
  ): void => {
    const text = String(rawText ?? '');
    const normalizedKey = text.trim().toLowerCase();
    if (!normalizedKey || seen.has(normalizedKey)) return;
    seen.add(normalizedKey);
    pool.push({ text, source, sourceLabel, priority });
  };

  const partyLabel = partyName ? `Party · ${partyName}` : 'Party Recent';
  if (lastParty) pushCandidate(lastParty, 'party', partyLabel, 0);
  for (const item of partyList) {
    pushCandidate(item, 'party', partyLabel, 1);
  }

  if (lastVoucher) pushCandidate(lastVoucher, 'recent', 'Previous Voucher', 2);
  for (const item of recentList) {
    pushCandidate(item, 'recent', 'Recent', 3);
  }

  for (const phrase of dictionaryPhrases) {
    pushCandidate(phrase, 'dictionary', 'Phrase', 4);
  }

  const trimmedQuery = String(query ?? '').trim().toLowerCase();
  if (!trimmedQuery) {
    return pool.slice(0, maxSuggestions).map(({ text, source, sourceLabel }) => ({
      text,
      source,
      sourceLabel,
    }));
  }

  const tokens = trimmedQuery.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: AnkeNarrationSuggestion; score: number; priority: number }> = [];

  for (const entry of pool) {
    const hay = entry.text.toLowerCase();
    const hayTrim = hay.trim();

    // Hide exact already-completed suggestion unless user still has partial trailing prefix
    if (hayTrim === trimmedQuery && entry.text === query) {
      continue;
    }

    let score = 0;
    if (hay.startsWith(trimmedQuery)) {
      score = 120;
    } else if (hay.includes(trimmedQuery)) {
      score = 90;
    } else if (tokens.every((t) => hay.includes(t))) {
      score = 72;
    } else {
      // Ordered subsequence fallback for fast shorthand typing (e.g. "gsc" -> "Goods sold on credit")
      let pos = 0;
      let matchedAll = true;
      for (const ch of trimmedQuery.replace(/\s+/g, '')) {
        const found = hay.indexOf(ch, pos);
        if (found < 0) {
          matchedAll = false;
          break;
        }
        pos = found + 1;
      }
      if (!matchedAll) continue;
      score = 45;
    }

    scored.push({
      item: {
        text: entry.text,
        source: entry.source,
        sourceLabel: entry.sourceLabel,
      },
      score,
      priority: entry.priority,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.priority - b.priority;
  });

  return scored.slice(0, maxSuggestions).map((s) => s.item);
}

function renderNarrationPopoverHtml(
  suggestions: readonly AnkeNarrationSuggestion[],
  activeIndex: number
): string {
  const rowsHtml = suggestions
    .map((item, idx) => {
      const active = idx === activeIndex;
      return `
        <div
          class="anke-narration-item ${active ? 'is-active' : ''}"
          data-anke-narration-idx="${idx}"
          role="option"
          aria-selected="${active ? 'true' : 'false'}"
        >
          <span class="anke-narration-item-text">${escapeProductivityHtml(item.text)}</span>
          <span class="anke-narration-item-source">${escapeProductivityHtml(item.sourceLabel)}</span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="anke-narration-list" role="listbox">${rowsHtml}</div>
    <div class="anke-narration-footer">
      <span><strong class="anke-kbd">↓</strong> Highlight · <strong class="anke-kbd">Enter</strong> Insert · <strong class="anke-kbd">Esc</strong> Hide</span>
      <span><strong class="anke-kbd">Ctrl+R</strong> Last · <strong class="anke-kbd">Alt+R</strong> Party</span>
    </div>
  `;
}

function setInputValueAndDispatch(
  inputEl: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string
): void {
  inputEl.value = nextValue;
  if (typeof inputEl.setSelectionRange === 'function') {
    try {
      const len = nextValue.length;
      inputEl.setSelectionRange(len, len);
    } catch {
      // Ignore selection range errors on unsupported input types
    }
  }
  if (typeof Event !== 'undefined') {
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * Attaches Smart Narration Auto-Complete & Repeat Helpers (Rules 21, 22 & 96) to an input/textarea:
 * - `Ctrl+R`: Immediately fills narration from the previous saved voucher.
 * - `Alt+R`: Immediately fills the last narration used for the currently selected Party/Ledger.
 * - Inline autocomplete suggestions for standard accounting phrases & party-specific recent narrations,
 *   selectable via `ArrowDown` + `Enter` without blocking normal typing or `Backspace`.
 */
export function attachSmartNarrationInput(
  inputElement: HTMLInputElement | HTMLTextAreaElement,
  context: AnkeSmartNarrationContext = {}
): AnkeSmartNarrationHandle {
  const doc = inputElement.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const hostEl = context.popoverHost ?? inputElement.parentElement;

  let popoverEl: HTMLElement | null = null;
  let openState = false;
  let activeIndex = -1;
  let currentSuggestions: AnkeNarrationSuggestion[] = [];
  let blurTimer: ReturnType<typeof setTimeout> | null = null;

  if (doc && hostEl) {
    hostEl.classList?.add('anke-narration-anchor');
    popoverEl = doc.createElement('div');
    popoverEl.className = 'anke-narration-popover is-hidden anke-no-print';
    popoverEl.setAttribute('data-anke-narration-popover', '1');
    hostEl.appendChild(popoverEl);
  }

  const syncPopover = (): void => {
    if (!popoverEl) return;
    if (!openState || currentSuggestions.length === 0) {
      popoverEl.classList?.add('is-hidden');
      popoverEl.innerHTML = '';
      return;
    }
    popoverEl.classList?.remove('is-hidden');
    popoverEl.innerHTML = renderNarrationPopoverHtml(currentSuggestions, activeIndex);
  };

  const close = (): void => {
    openState = false;
    activeIndex = -1;
    syncPopover();
  };

  const refreshSuggestions = (shouldOpen: boolean): void => {
    currentSuggestions = getNarrationSuggestions(inputElement.value || '', context);
    if (currentSuggestions.length === 0) {
      openState = false;
      activeIndex = -1;
    } else if (shouldOpen) {
      openState = true;
      if (activeIndex >= currentSuggestions.length) {
        activeIndex = 0;
      }
    }
    syncPopover();
  };

  const open = (): void => {
    refreshSuggestions(true);
  };

  const applyValue = (
    val: string,
    source: 'ctrl-r' | 'alt-r' | 'autocomplete'
  ): string | null => {
    if (!val) return null;
    setInputValueAndDispatch(inputElement, val);
    close();
    context.onApply?.(val, source);
    return val;
  };

  const applyLastVoucher = (): string | null => {
    const prev = resolveLastVoucherNarration(context);
    return prev ? applyValue(prev, 'ctrl-r') : null;
  };

  const applyLastParty = (): string | null => {
    const partyPrev = resolveLastPartyNarration(context);
    return partyPrev ? applyValue(partyPrev, 'alt-r') : null;
  };

  const onInput = (): void => {
    // Reset highlight so Enter never hijacks free-form typing unless ArrowDown explicitly picked a suggestion
    activeIndex = -1;
    refreshSuggestions(true);
  };

  const onFocus = (): void => {
    if (blurTimer) {
      clearTimeout(blurTimer);
      blurTimer = null;
    }
    // Only open automatically on focus when suggestions exist and input is being actively edited
    if ((inputElement.value || '').trim().length > 0) {
      refreshSuggestions(true);
    }
  };

  const onBlur = (): void => {
    blurTimer = setTimeout(() => {
      close();
    }, 120);
  };

  const onKeydown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    const key = e.key;
    const isMod = e.ctrlKey || e.metaKey;

    // Natural Backspace (Rule 3): never interfere with text deletion
    if (key === 'Backspace') {
      return;
    }

    // Ctrl+R -> Fill narration from previous saved voucher (Rule 22)
    if (isMod && !e.altKey && (key === 'r' || key === 'R')) {
      e.preventDefault();
      e.stopPropagation();
      applyLastVoucher();
      return;
    }

    // Alt+R -> Fill last narration used for currently selected Party/Ledger (Rule 22 / Rule 96)
    if (e.altKey && !isMod && (key === 'r' || key === 'R')) {
      e.preventDefault();
      e.stopPropagation();
      applyLastParty();
      return;
    }

    // ArrowDown -> Open suggestions or move highlight down
    if (key === 'ArrowDown' && !e.altKey && !isMod) {
      currentSuggestions = getNarrationSuggestions(inputElement.value || '', context);
      if (currentSuggestions.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (!openState) {
        openState = true;
        activeIndex = 0;
      } else {
        activeIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % currentSuggestions.length;
      }
      syncPopover();
      return;
    }

    // ArrowUp -> Move highlight up when popover is open
    if (key === 'ArrowUp' && !e.altKey && !isMod && openState && currentSuggestions.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      activeIndex = activeIndex <= 0 ? currentSuggestions.length - 1 : activeIndex - 1;
      syncPopover();
      return;
    }

    // Enter -> Apply ONLY when a suggestion is explicitly highlighted (never blocks normal typing/Enter)
    if (key === 'Enter' && !isMod && !e.altKey && !e.shiftKey && openState && activeIndex >= 0) {
      const picked = currentSuggestions[activeIndex];
      if (picked) {
        e.preventDefault();
        e.stopPropagation();
        applyValue(picked.text, 'autocomplete');
      }
      return;
    }

    // Escape -> Close suggestion popover cleanly without erasing typed narration
    if (key === 'Escape' && openState) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const onPopoverMouseDown = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const row = target?.closest?.<HTMLElement>('[data-anke-narration-idx]');
    if (!row) return;
    e.preventDefault();
    const idx = Number(row.getAttribute('data-anke-narration-idx'));
    if (Number.isInteger(idx) && currentSuggestions[idx]) {
      applyValue(currentSuggestions[idx].text, 'autocomplete');
      inputElement.focus?.();
    }
  };

  inputElement.addEventListener('input', onInput);
  inputElement.addEventListener('focus', onFocus);
  inputElement.addEventListener('blur', onBlur);
  inputElement.addEventListener('keydown', onKeydown);
  popoverEl?.addEventListener('mousedown', onPopoverMouseDown);

  const destroy = (): void => {
    if (blurTimer) {
      clearTimeout(blurTimer);
      blurTimer = null;
    }
    inputElement.removeEventListener('input', onInput);
    inputElement.removeEventListener('focus', onFocus);
    inputElement.removeEventListener('blur', onBlur);
    inputElement.removeEventListener('keydown', onKeydown);
    popoverEl?.removeEventListener('mousedown', onPopoverMouseDown);
    if (popoverEl) {
      if (typeof popoverEl.remove === 'function') {
        popoverEl.remove();
      } else if (hostEl && hostEl.contains?.(popoverEl)) {
        hostEl.removeChild(popoverEl);
      }
      popoverEl = null;
    }
    openState = false;
    activeIndex = -1;
  };

  return {
    getSuggestions: (query?: string) =>
      getNarrationSuggestions(query !== undefined ? query : inputElement.value || '', context),
    isOpen: () => openState,
    open,
    close,
    applyLastVoucher,
    applyLastParty,
    destroy,
  };
}

// ============================================================================
// 3. Zero-Dead-End Actionable Empty States (Rule 97)
// ============================================================================

export interface AnkeEmptyStateOptions {
  /** Clear headline explaining what is currently empty. */
  title: string;
  /** Plain-language guidance describing what appears here once created. */
  message: string;
  /** Primary Rich Maroon CTA label. Defaults to '+ Create First Entry'. */
  ctaLabel?: string;
  /** Keyboard shortcut badge shown inside the primary CTA. Defaults to 'Alt+C'. */
  shortcut?: string;
  /** Primary CTA click / shortcut handler. */
  onAction?: () => void;
  /** Optional secondary matte button label (e.g., 'Import CSV' or 'Load Demo Sandbox'). */
  secondaryLabel?: string;
  /** Optional shortcut label for the secondary button. */
  secondaryShortcut?: string;
  /** Secondary button click handler. */
  onSecondaryAction?: () => void;
  /** Compact spacing variant for nested drawers or split panes. */
  compact?: boolean;
  /** Optional custom ARIA label for the empty state card. */
  ariaLabel?: string;
}

export interface AnkeEmptyStateHandle {
  html: string;
  element: HTMLElement | null;
  triggerAction: () => void;
  destroy: () => void;
}

/**
 * Pure HTML renderer for Rule 97 Zero-Dead-End Actionable Empty States.
 * Uses the matte Ivory (#FDFBF7) card surface, Charcoal (#333333) typography,
 * Rich Maroon (#800000) primary CTA, and Soft Gold (#D4AF37) shortcut badge.
 */
export function renderActionableEmptyStateHtml(options: AnkeEmptyStateOptions): string {
  const title = options.title || 'No Entries Recorded Yet';
  const message =
    options.message ||
    'Create your first record to populate this register with live Anke Cloud OS balances.';
  const ctaLabel = options.ctaLabel || '+ Create First Entry';
  const shortcut = options.shortcut !== undefined ? options.shortcut : 'Alt+C';
  const ariaLabel = options.ariaLabel || title;

  return `
    <section
      class="anke-empty-state ${options.compact ? 'is-compact' : ''}"
      data-anke-empty-state="1"
      role="region"
      aria-label="${escapeProductivityHtml(ariaLabel)}"
    >
      <div class="anke-empty-state-emblem" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="12" y1="12" x2="12" y2="18"></line>
          <line x1="9" y1="15" x2="15" y2="15"></line>
        </svg>
      </div>
      <h3 class="anke-empty-state-title">${escapeProductivityHtml(title)}</h3>
      <p class="anke-empty-state-message">${escapeProductivityHtml(message)}</p>
      <div class="anke-empty-state-actions">
        <button
          type="button"
          class="anke-btn anke-btn-primary"
          data-anke-empty-cta="1"
        >
          <span>${escapeProductivityHtml(ctaLabel)}</span>
          ${shortcut ? `<span class="anke-empty-state-cta-key">${escapeProductivityHtml(shortcut)}</span>` : ''}
        </button>
        ${
          options.secondaryLabel
            ? `<button type="button" class="anke-btn" data-anke-empty-secondary="1">
                <span>${escapeProductivityHtml(options.secondaryLabel)}</span>
                ${
                  options.secondaryShortcut
                    ? `<span class="anke-kbd">${escapeProductivityHtml(options.secondaryShortcut)}</span>`
                    : ''
                }
              </button>`
            : ''
        }
      </div>
    </section>
  `;
}

/**
 * Mounts a Zero-Dead-End Actionable Empty State card inside `container` (Rule 97).
 * Wires primary and optional secondary button actions cleanly and returns a teardown handle.
 */
export function renderActionableEmptyState(
  container: HTMLElement | null | undefined,
  options: AnkeEmptyStateOptions
): AnkeEmptyStateHandle {
  const html = renderActionableEmptyStateHtml(options);
  const cleanups: Array<() => void> = [];
  let element: HTMLElement | null = null;

  if (container) {
    container.innerHTML = html;
    element = container.querySelector<HTMLElement>('[data-anke-empty-state="1"]');

    const primaryBtn = container.querySelector<HTMLElement>('[data-anke-empty-cta="1"]');
    if (primaryBtn && options.onAction) {
      const onPrimaryClick = (e: Event): void => {
        e.preventDefault();
        options.onAction?.();
      };
      primaryBtn.addEventListener('click', onPrimaryClick);
      cleanups.push(() => primaryBtn.removeEventListener('click', onPrimaryClick));
    }

    const secondaryBtn = container.querySelector<HTMLElement>('[data-anke-empty-secondary="1"]');
    if (secondaryBtn && options.onSecondaryAction) {
      const onSecondaryClick = (e: Event): void => {
        e.preventDefault();
        options.onSecondaryAction?.();
      };
      secondaryBtn.addEventListener('click', onSecondaryClick);
      cleanups.push(() => secondaryBtn.removeEventListener('click', onSecondaryClick));
    }
  }

  return {
    html,
    element,
    triggerAction: () => {
      options.onAction?.();
    },
    destroy: () => {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    },
  };
}
