/**
 * Anke Cloud OS — Privacy Masking, Instant Screen Lock & Adaptive Viewport Layout
 * Strictly enforces Rules 1, 2, 3, 39, 64, 65, 66, 89, 91, and 100.
 *
 * Capabilities:
 * 1. Privacy Masking Mode (`Privacy Mask` — Rule 64): instant currency masking (`₹ ••••••`)
 *    without altering underlying `.anke` financial values or calculations.
 * 2. Instant Screen Lock (`Ctrl+L`) & Configurable Idle Auto-Lock (Rule 64):
 *    0 (Off), 5, 10, 15, or 30 minutes with Matte Ivory PIN unlock overlay preserving all drafts.
 * 3. Responsive Desktop + Mobile/Tablet Adaptive Layout Guard (Rule 89):
 *    preserves full-width keyboard-first desktop grids while adapting mobile/tablet touch targets,
 *    collapsible navigation, and compact card-rows cleanly.
 */

// ────────────────────────────────────────────────────────────────────────────
// Types & Constants
// ────────────────────────────────────────────────────────────────────────────

export const ANKE_MASKED_CURRENCY_TEXT = '₹ ••••••';

export type AnkeIdleLockMinutes = 0 | 5 | 10 | 15 | 30;

export const ANKE_IDLE_LOCK_OPTIONS: readonly AnkeIdleLockMinutes[] = [
  0,
  5,
  10,
  15,
  30,
];

export type AnkeViewportTier = 'desktop' | 'tablet' | 'mobile';

export const ANKE_VIEWPORT_BREAKPOINTS = {
  mobileMax: 767,
  tabletMax: 1024,
} as const;

export interface FormatMaskedCurrencyOptions {
  /** Currency prefix symbol (default: `₹`). */
  symbol?: string;
  /** Append `Dr` for positive and `Cr` for negative balances when unmasked. */
  showDrCr?: boolean;
}

export interface PrivacyMaskToggleOptions {
  /** Optional specific `.anke-shell` root; applies to all `.anke-shell` nodes if omitted. */
  shellEl?: HTMLElement | null;
}

export type AnkePrivacyMaskListener = (isMasked: boolean) => void;

export interface AnkeScreenLockOptions {
  /** Active company display name shown on the lock screen (never exposes financial data). */
  companyName: string;
  /** Expected company PIN/passcode for simple local verification. */
  companyPin?: string;
  /** Custom sync/async verifier for company PIN/passcode (takes precedence over `companyPin`). */
  verifyPin?: (enteredPin: string) => boolean | Promise<boolean>;
  /** Idle auto-lock timeout in minutes (`0` disables idle lock). */
  idleMinutes?: AnkeIdleLockMinutes;
  /** Optional custom multiplier for idle timer duration (defaults to `60_000` ms/min; injectable for tests). */
  minuteDurationMs?: number;
  /** Attach global `Ctrl+L` / `Cmd+L` shortcut listener (default: `true`). */
  attachGlobalShortcut?: boolean;
  /** Optional activity listener target (defaults to `window` in browser environments). */
  activityTarget?: EventTarget | null;
  /** Fired whenever the workspace transitions to locked state. */
  onLock?: (reason: 'manual' | 'idle') => void;
  /** Fired whenever the workspace unlocks with a valid PIN. */
  onUnlock?: () => void;
}

export interface AnkeScreenLockController {
  lock: (reason?: 'manual' | 'idle') => void;
  unlockWithPin: (enteredPin: string) => Promise<boolean>;
  isLocked: () => boolean;
  getIdleMinutes: () => AnkeIdleLockMinutes;
  setIdleMinutes: (minutes: AnkeIdleLockMinutes) => AnkeIdleLockMinutes;
  setCompanyName: (companyName: string) => void;
  recordActivity: () => void;
  destroy: () => void;
}

export interface AnkeAdaptiveViewportState {
  tier: AnkeViewportTier;
  width: number;
  isTouchLayout: boolean;
  navExpanded: boolean;
}

export interface AnkeAdaptiveViewportOptions {
  /** Optional explicit width override (useful for deterministic SSR/Node tests). */
  initialWidth?: number;
  /** Fired whenever the viewport tier or mobile navigation state changes. */
  onTierChange?: (state: AnkeAdaptiveViewportState) => void;
}

export interface AnkeAdaptiveViewportHandle {
  getState: () => AnkeAdaptiveViewportState;
  toggleMobileNav: (open?: boolean) => boolean;
  refresh: (overrideWidth?: number) => AnkeAdaptiveViewportState;
  destroy: () => void;
}

// ────────────────────────────────────────────────────────────────────────────
// Safe Escaping & Constant-Time PIN Comparison Helpers (Rule 91)
// ────────────────────────────────────────────────────────────────────────────

function escapeSecHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < a.length ? a.charCodeAt(i) : 0;
    const codeB = i < b.length ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

function roundToPaise(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// ────────────────────────────────────────────────────────────────────────────
// 1. Privacy Masking Mode (`Privacy Mask` — Rule 64)
// ────────────────────────────────────────────────────────────────────────────

const PRIVACY_MASK_CLASS = 'anke-privacy-masked';
let privacyMaskEnabled = false;
const privacyMaskListeners = new Set<AnkePrivacyMaskListener>();

/**
 * Returns whether Privacy Masking Mode is currently enabled.
 */
export function isPrivacyMaskEnabled(): boolean {
  return privacyMaskEnabled;
}

/**
 * Subscribes to Privacy Masking Mode state changes. Returns an unsubscribe cleanup callback.
 */
export function subscribePrivacyMask(listener: AnkePrivacyMaskListener): () => void {
  privacyMaskListeners.add(listener);
  return () => {
    privacyMaskListeners.delete(listener);
  };
}

/**
 * Formats a monetary figure in Indian currency notation (exact 2-decimal paise precision),
 * or masks it cleanly as `₹ ••••••` when Privacy Masking Mode is active.
 * Underlying numeric values and `.anke` calculations remain completely unaltered.
 */
export function formatMaskedCurrency(
  amount: number | string | null | undefined,
  isMasked?: boolean,
  options: FormatMaskedCurrencyOptions = {}
): string {
  const symbol = options.symbol ?? '₹';
  const masked = typeof isMasked === 'boolean' ? isMasked : privacyMaskEnabled;

  if (masked) {
    return `${symbol} ••••••`;
  }

  const parsed = typeof amount === 'number' ? amount : Number(String(amount ?? '').replace(/,/g, ''));
  const safeNum = Number.isFinite(parsed) ? roundToPaise(parsed) : 0;
  const absVal = Math.abs(safeNum);

  const formattedAbs = absVal.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (options.showDrCr) {
    const suffix = safeNum < 0 ? ' Cr' : ' Dr';
    return `${symbol} ${formattedAbs}${suffix}`;
  }

  return safeNum < 0 ? `-${symbol} ${formattedAbs}` : `${symbol} ${formattedAbs}`;
}

/**
 * Renders the top command strip Privacy Mask interactive toggle control.
 */
export function renderPrivacyMaskToggleHtml(isMasked?: boolean): string {
  const active = typeof isMasked === 'boolean' ? isMasked : privacyMaskEnabled;
  const label = active ? 'Privacy Mask: ON' : 'Privacy Mask';
  return `
    <button
      type="button"
      class="anke-privacy-toggle${active ? ' is-active' : ''}"
      data-anke-privacy-toggle="1"
      aria-pressed="${active ? 'true' : 'false'}"
      title="Hide or show sensitive financial figures (Alt+M)"
    >
      <span data-anke-privacy-label="1">${escapeSecHtml(label)}</span>
      <span class="anke-privacy-toggle-key">Alt+M</span>
    </button>
  `;
}

function syncPrivacyMaskDom(masked: boolean, shellEl?: HTMLElement | null): void {
  const shells: HTMLElement[] = [];

  if (shellEl) {
    shells.push(shellEl);
  } else if (typeof document !== 'undefined') {
    document.querySelectorAll<HTMLElement>('.anke-shell').forEach((el) => shells.push(el));
  }

  for (const shell of shells) {
    shell.classList.toggle(PRIVACY_MASK_CLASS, masked);
    shell.setAttribute('data-anke-privacy-masked', masked ? 'true' : 'false');

    shell.querySelectorAll<HTMLElement>('[data-anke-privacy-toggle="1"]').forEach((btn) => {
      btn.classList.toggle('is-active', masked);
      btn.setAttribute('aria-pressed', masked ? 'true' : 'false');
      const labelEl = btn.querySelector<HTMLElement>('[data-anke-privacy-label="1"]');
      if (labelEl) {
        labelEl.textContent = masked ? 'Privacy Mask: ON' : 'Privacy Mask';
      }
    });

    shell.querySelectorAll<HTMLElement>('[data-anke-amount]').forEach((node) => {
      const rawAmount = node.getAttribute('data-anke-amount');
      const showDrCr = node.getAttribute('data-anke-drcr') === '1';
      const symbol = node.getAttribute('data-anke-symbol') || '₹';
      node.textContent = formatMaskedCurrency(rawAmount, masked, { symbol, showDrCr });
    });
  }
}

/**
 * Toggles (or explicitly sets) Privacy Masking Mode across `.anke-shell` surfaces,
 * updating `.anke-privacy-masked`, top command strip toggle buttons, and tagged amount nodes.
 */
export function togglePrivacyMask(
  enabled?: boolean,
  options: PrivacyMaskToggleOptions = {}
): boolean {
  privacyMaskEnabled = typeof enabled === 'boolean' ? enabled : !privacyMaskEnabled;
  syncPrivacyMaskDom(privacyMaskEnabled, options.shellEl);

  for (const listener of privacyMaskListeners) {
    listener(privacyMaskEnabled);
  }
  return privacyMaskEnabled;
}

// ────────────────────────────────────────────────────────────────────────────
// 2. Instant Screen Lock (`Ctrl+L`) & Configurable Idle Auto-Lock (Rule 64)
// ────────────────────────────────────────────────────────────────────────────

const LOCK_BACKDROP_ID = 'anke-screen-lock-backdrop';
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'mousemove', 'touchstart', 'wheel'] as const;

let activeScreenLockController: AnkeScreenLockController | null = null;

/**
 * Normalizes any idle auto-lock minutes value strictly to `0 | 5 | 10 | 15 | 30`.
 */
export function normalizeIdleLockMinutes(value: unknown): AnkeIdleLockMinutes {
  const num = Number(value);
  if (num === 0 || num === 5 || num === 10 || num === 15 || num === 30) {
    return num;
  }
  return 0;
}

/**
 * Pure HTML renderer for the 60-30-10 Matte Ivory Screen Lock Overlay (Rule 64).
 * Displays ONLY the active company name and PIN prompt — never exposes figures or drafts.
 */
export function renderScreenLockOverlayHtml(
  companyName: string,
  options: { errorMessage?: string; idleMinutes?: AnkeIdleLockMinutes } = {}
): string {
  const safeCompany = escapeSecHtml((companyName || 'Active Company').trim() || 'Active Company');
  const safeError = options.errorMessage ? escapeSecHtml(options.errorMessage) : '';
  const idleNote =
    options.idleMinutes && options.idleMinutes > 0
      ? `Idle Auto-Lock: ${options.idleMinutes} min`
      : 'Manual Lock (Ctrl+L)';

  return `
    <div
      class="anke-lock-card"
      role="dialog"
      aria-modal="true"
      aria-labelledby="anke-lock-company-title"
      data-anke-lock-card="1"
    >
      <div class="anke-lock-header">
        <span class="anke-lock-brand">Anke Cloud OS · Vault Locked</span>
        <span class="anke-lock-status">${escapeSecHtml(idleNote)}</span>
      </div>

      <form class="anke-lock-body" data-anke-lock-form="1" autocomplete="off">
        <div>
          <div class="anke-lock-company-label">Active Company</div>
          <div id="anke-lock-company-title" class="anke-lock-company-name">${safeCompany}</div>
        </div>

        <div class="anke-lock-sub">
          Workspace is locked to protect your accounting records. All unsaved drafts remain intact.
        </div>

        <div class="anke-lock-field">
          <label class="anke-lock-label" for="anke-lock-pin-input">Company PIN / Passcode</label>
          <input
            id="anke-lock-pin-input"
            type="password"
            class="anke-lock-input"
            data-anke-lock-pin="1"
            placeholder="Enter PIN to unlock"
            autocomplete="current-password"
            required
          />
        </div>

        <div class="anke-lock-error" data-anke-lock-error="1" role="alert" aria-live="assertive">
          ${safeError}
        </div>

        <div class="anke-lock-actions">
          <span class="anke-lock-hint">Press Enter to unlock</span>
          <button
            type="submit"
            class="anke-btn anke-btn-primary"
            data-anke-lock-submit="1"
          >
            Unlock Workspace
          </button>
        </div>
      </form>
    </div>
  `;
}

/**
 * Returns the currently active Screen Lock controller, if initialized.
 */
export function getActiveScreenLock(): AnkeScreenLockController | null {
  return activeScreenLockController;
}

/**
 * Initializes Instant Screen Lock (`Ctrl+L`) and Configurable Idle Auto-Lock (`0 | 5 | 10 | 15 | 30` min).
 * Locking overlays the viewport cleanly without unmounting or resetting any active voucher drafts.
 */
export function initAnkeScreenLock(options: AnkeScreenLockOptions): AnkeScreenLockController {
  if (activeScreenLockController) {
    activeScreenLockController.destroy();
  }

  let companyName = (options.companyName || 'Active Company').trim() || 'Active Company';
  let idleMinutes = normalizeIdleLockMinutes(options.idleMinutes ?? 0);
  const minuteDurationMs = Math.max(10, Number(options.minuteDurationMs) || 60_000);
  const attachGlobalShortcut = options.attachGlobalShortcut !== false;

  let locked = false;
  let destroyed = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastActivityResetAt = 0;
  let backdropEl: HTMLElement | null = null;
  let previousFocusEl: HTMLElement | null = null;

  const activityTarget: EventTarget | null =
    options.activityTarget !== undefined
      ? options.activityTarget
      : typeof window !== 'undefined'
        ? window
        : null;

  const clearIdleTimer = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const scheduleIdleTimer = (): void => {
    clearIdleTimer();
    if (destroyed || locked || idleMinutes <= 0) return;
    const delayMs = idleMinutes * minuteDurationMs;
    idleTimer = setTimeout(() => {
      if (!destroyed && !locked) {
        lock('idle');
      }
    }, delayMs);
  };

  const setOverlayError = (message: string): void => {
    const errEl = backdropEl?.querySelector<HTMLElement>('[data-anke-lock-error="1"]');
    if (errEl) {
      errEl.textContent = message;
    }
  };

  const unmountOverlay = (): void => {
    if (backdropEl) {
      backdropEl.remove();
      backdropEl = null;
    }
    if (typeof document !== 'undefined') {
      document.getElementById(LOCK_BACKDROP_ID)?.remove();
    }
    if (previousFocusEl && typeof document !== 'undefined' && document.contains(previousFocusEl)) {
      previousFocusEl.focus();
    }
    previousFocusEl = null;
  };

  const verifyEnteredPin = async (enteredPin: string): Promise<boolean> => {
    const trimmed = String(enteredPin ?? '').trim();
    if (!trimmed) return false;
    if (options.verifyPin) {
      return Boolean(await options.verifyPin(trimmed));
    }
    if (typeof options.companyPin === 'string' && options.companyPin.length > 0) {
      return constantTimeEqual(trimmed, options.companyPin);
    }
    // If no PIN was configured on the company, require non-empty confirmation passcode
    return trimmed.length > 0;
  };

  const unlockWithPin = async (enteredPin: string): Promise<boolean> => {
    if (!locked) return true;
    const ok = await verifyEnteredPin(enteredPin);
    if (!ok) {
      setOverlayError('Incorrect PIN / Passcode. Please try again.');
      const pinInput = backdropEl?.querySelector<HTMLInputElement>('[data-anke-lock-pin="1"]');
      if (pinInput) {
        pinInput.select();
        pinInput.focus();
      }
      return false;
    }

    locked = false;
    unmountOverlay();
    scheduleIdleTimer();
    options.onUnlock?.();
    return true;
  };

  const mountOverlay = (): void => {
    if (typeof document === 'undefined' || !document.body) return;
    document.getElementById(LOCK_BACKDROP_ID)?.remove();

    previousFocusEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const backdrop = document.createElement('div');
    backdrop.id = LOCK_BACKDROP_ID;
    backdrop.className = 'anke-lock-backdrop anke-no-print';
    backdrop.setAttribute('data-anke-lock-backdrop', '1');
    backdrop.innerHTML = renderScreenLockOverlayHtml(companyName, { idleMinutes });
    document.body.appendChild(backdrop);
    backdropEl = backdrop;

    const form = backdrop.querySelector<HTMLFormElement>('[data-anke-lock-form="1"]');
    const pinInput = backdrop.querySelector<HTMLInputElement>('[data-anke-lock-pin="1"]');

    form?.addEventListener('submit', (rawEvent: Event) => {
      rawEvent.preventDefault();
      rawEvent.stopPropagation();
      const val = pinInput?.value ?? '';
      void unlockWithPin(val);
    });

    pinInput?.addEventListener('input', () => {
      setOverlayError('');
    });

    pinInput?.focus();
  };

  const lock = (reason: 'manual' | 'idle' = 'manual'): void => {
    if (destroyed || locked) return;
    locked = true;
    clearIdleTimer();
    mountOverlay();
    options.onLock?.(reason);
  };

  const recordActivity = (): void => {
    if (destroyed || locked || idleMinutes <= 0) return;
    const now = Date.now();
    if (now - lastActivityResetAt < 250 && idleTimer !== null) {
      return;
    }
    lastActivityResetAt = now;
    scheduleIdleTimer();
  };

  const onActivityEvent = (): void => {
    recordActivity();
  };

  const onKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    const isMod = e.ctrlKey || e.metaKey;
    const keyLower = (e.key || '').toLowerCase();

    if (locked) {
      const target = e.target as Node | null;
      const insideLock = Boolean(backdropEl && target && backdropEl.contains(target));
      // Prevent any global app shortcuts or Esc from bypassing the lock screen
      if (!insideLock || e.key === 'Escape' || isMod || e.altKey) {
        if (!(insideLock && e.key === 'Enter')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
      return;
    }

    if (attachGlobalShortcut && isMod && !e.altKey && keyLower === 'l') {
      e.preventDefault();
      e.stopPropagation();
      lock('manual');
      return;
    }

    recordActivity();
  };

  if (activityTarget) {
    for (const evtName of ACTIVITY_EVENTS) {
      activityTarget.addEventListener(evtName, onActivityEvent, true);
    }
    activityTarget.addEventListener('keydown', onKeyDown, true);
  }

  scheduleIdleTimer();

  const controller: AnkeScreenLockController = {
    lock,
    unlockWithPin,
    isLocked: () => locked,
    getIdleMinutes: () => idleMinutes,
    setIdleMinutes: (minutes: AnkeIdleLockMinutes): AnkeIdleLockMinutes => {
      idleMinutes = normalizeIdleLockMinutes(minutes);
      if (!locked) {
        scheduleIdleTimer();
      }
      return idleMinutes;
    },
    setCompanyName: (nextName: string): void => {
      companyName = (nextName || 'Active Company').trim() || 'Active Company';
      const titleEl = backdropEl?.querySelector<HTMLElement>('#anke-lock-company-title');
      if (titleEl) {
        titleEl.textContent = companyName;
      }
    },
    recordActivity,
    destroy: (): void => {
      if (destroyed) return;
      destroyed = true;
      clearIdleTimer();
      if (activityTarget) {
        for (const evtName of ACTIVITY_EVENTS) {
          activityTarget.removeEventListener(evtName, onActivityEvent, true);
        }
        activityTarget.removeEventListener('keydown', onKeyDown, true);
      }
      locked = false;
      unmountOverlay();
      if (activeScreenLockController === controller) {
        activeScreenLockController = null;
      }
    },
  };

  activeScreenLockController = controller;
  return controller;
}

// ────────────────────────────────────────────────────────────────────────────
// 3. Responsive Desktop + Mobile/Tablet Adaptive Layout Guard (Rule 89)
// ────────────────────────────────────────────────────────────────────────────

const VP_CLASSES: Record<AnkeViewportTier, string> = {
  desktop: 'anke-vp-desktop',
  tablet: 'anke-vp-tablet',
  mobile: 'anke-vp-mobile',
};

const NAV_OPEN_CLASS = 'anke-nav-open';

/**
 * Classifies a viewport width into `desktop`, `tablet`, or `mobile` tier per Rule 89.
 */
export function detectViewportTier(widthPx: number): AnkeViewportTier {
  const safeWidth = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 1440;
  if (safeWidth <= ANKE_VIEWPORT_BREAKPOINTS.mobileMax) return 'mobile';
  if (safeWidth <= ANKE_VIEWPORT_BREAKPOINTS.tabletMax) return 'tablet';
  return 'desktop';
}

function resolveViewportWidth(shellElement: HTMLElement, overrideWidth?: number): number {
  if (typeof overrideWidth === 'number' && Number.isFinite(overrideWidth) && overrideWidth > 0) {
    return overrideWidth;
  }
  if (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) {
    return window.innerWidth;
  }
  const elWidth = shellElement.clientWidth || 1440;
  return elWidth > 0 ? elWidth : 1440;
}

/**
 * Attaches an adaptive desktop + tablet/mobile viewport guard to an `.anke-shell` root:
 * - Desktop (>1024px): full-width keyboard-first dense grids & Left-Overlay drawers.
 * - Tablet (768–1024px) & Mobile (<=767px): touch-ready targets, collapsible navigation drawer,
 *   and compact card-row tables with identical accounting rules and zero horizontal overflow.
 */
export function attachAdaptiveViewportGuard(
  shellElement: HTMLElement,
  options: AnkeAdaptiveViewportOptions = {}
): AnkeAdaptiveViewportHandle {
  let navExpanded = false;
  let currentWidth = resolveViewportWidth(shellElement, options.initialWidth);
  let currentTier = detectViewportTier(currentWidth);
  let injectedToggleBtn: HTMLButtonElement | null = null;
  let destroyed = false;

  const getState = (): AnkeAdaptiveViewportState => ({
    tier: currentTier,
    width: currentWidth,
    isTouchLayout: currentTier !== 'desktop',
    navExpanded,
  });

  const syncToggleButtons = (): void => {
    if (typeof shellElement.querySelectorAll !== 'function') return;
    shellElement.querySelectorAll<HTMLElement>('[data-anke-nav-toggle="1"]').forEach((btn) => {
      btn.setAttribute('aria-expanded', navExpanded ? 'true' : 'false');
    });
  };

  const applyClasses = (): void => {
    shellElement.classList.remove(VP_CLASSES.desktop, VP_CLASSES.tablet, VP_CLASSES.mobile);
    shellElement.classList.add(VP_CLASSES[currentTier]);
    shellElement.setAttribute('data-anke-viewport', currentTier);

    if (currentTier === 'desktop' && navExpanded) {
      navExpanded = false;
    }
    shellElement.classList.toggle(NAV_OPEN_CLASS, navExpanded);
    syncToggleButtons();
  };

  const toggleMobileNav = (open?: boolean): boolean => {
    if (currentTier === 'desktop') {
      navExpanded = false;
      applyClasses();
      return false;
    }
    navExpanded = typeof open === 'boolean' ? open : !navExpanded;
    applyClasses();
    options.onTierChange?.(getState());
    return navExpanded;
  };

  const refresh = (overrideWidth?: number): AnkeAdaptiveViewportState => {
    const nextWidth = resolveViewportWidth(shellElement, overrideWidth);
    const nextTier = detectViewportTier(nextWidth);
    const changed = nextTier !== currentTier || nextWidth !== currentWidth;
    currentWidth = nextWidth;
    currentTier = nextTier;
    applyClasses();
    if (changed) {
      options.onTierChange?.(getState());
    }
    return getState();
  };

  // Auto-inject collapsible navigation toggle button into topbar if sidebar exists
  if (
    typeof document !== 'undefined' &&
    typeof shellElement.querySelector === 'function' &&
    shellElement.querySelector('[data-anke-region="sidebar"]') &&
    !shellElement.querySelector('[data-anke-nav-toggle="1"]')
  ) {
    const topbarLeft = shellElement.querySelector<HTMLElement>('.anke-topbar-left');
    if (topbarLeft) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'anke-nav-toggle-btn';
      btn.setAttribute('data-anke-nav-toggle', '1');
      btn.setAttribute('aria-label', 'Toggle navigation menu');
      btn.setAttribute('aria-expanded', 'false');
      btn.textContent = 'Menu';
      topbarLeft.insertBefore(btn, topbarLeft.firstChild);
      injectedToggleBtn = btn;
    }
  }

  const onShellClick = (rawEvent: Event): void => {
    const target = rawEvent.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;

    if (target.closest('[data-anke-nav-toggle="1"]')) {
      toggleMobileNav();
      return;
    }

    if (navExpanded && target.closest('.anke-nav-item')) {
      toggleMobileNav(false);
    }
  };

  const onWindowResize = (): void => {
    if (destroyed) return;
    refresh();
  };

  const onWindowKeyDown = (rawEvent: Event): void => {
    const e = rawEvent as KeyboardEvent;
    if (e.key === 'Escape' && navExpanded) {
      toggleMobileNav(false);
    }
  };

  if (typeof shellElement.addEventListener === 'function') {
    shellElement.addEventListener('click', onShellClick);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize);
    window.addEventListener('keydown', onWindowKeyDown);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    try {
      resizeObserver = new ResizeObserver(() => {
        if (!destroyed) refresh();
      });
      resizeObserver.observe(shellElement);
    } catch {
      resizeObserver = null;
    }
  }

  applyClasses();

  return {
    getState,
    toggleMobileNav,
    refresh,
    destroy: (): void => {
      if (destroyed) return;
      destroyed = true;
      if (typeof shellElement.removeEventListener === 'function') {
        shellElement.removeEventListener('click', onShellClick);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onWindowResize);
        window.removeEventListener('keydown', onWindowKeyDown);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (injectedToggleBtn) {
        injectedToggleBtn.remove();
        injectedToggleBtn = null;
      }
      shellElement.classList.remove(
        VP_CLASSES.desktop,
        VP_CLASSES.tablet,
        VP_CLASSES.mobile,
        NAV_OPEN_CLASS
      );
    },
  };
}
