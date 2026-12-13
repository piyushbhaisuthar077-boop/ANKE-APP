/**
 * ANKE CLOUD OS — STANDALONE DESKTOP APPLICATION SHELL & GLOBAL SHORTCUT SHIELD
 *
 * Enforces Rules 1, 2, 3, 26, and 100:
 * 1. Standalone Desktop App detection (`display-mode: standalone`, `window-controls-overlay`,
 *    dedicated popup app window via `window.opener` or `?anke_app_window=1`).
 * 2. Top-header compact action controls (`Install Desktop App` + `App Window Mode`), visible
 *    ONLY inside a regular browser tab and automatically hidden once in standalone app mode.
 * 3. Top-level capture-phase Global Browser Shortcut Shield (`installGlobalShortcutShield`)
 *    that prevents browser-default actions (`F1`, `F3`, `F5`, `F6`, `F7`, `F10`, `Ctrl+P`,
 *    `Ctrl+S`, `Ctrl+H`, `Ctrl+G`, `Ctrl+F`, `Ctrl+D`, `Ctrl+N`, `Ctrl+U`, `Ctrl+Shift+I`,
 *    `Alt+ArrowLeft`, `Alt+ArrowRight`) while routing cleanly to Anke Cloud OS handlers and
 *    preserving native `Ctrl+C`, `Ctrl+V`, `Ctrl+X`, `Ctrl+Z`, and `Backspace` inside inputs.
 * 4. Chromium Keyboard Lock API integration (`navigator.keyboard.lock`) locking `F1`–`F12`
 *    in fullscreen / standalone desktop mode so OS/browser shortcuts never hijack accounting keys.
 * 5. Safe Service Worker registration (`/sw.js`) with zero interference to Google OAuth/Drive.
 */

import { escapeAnkeHtml, showToast } from '../ui/anke-ui-kit';

// ============================================================================
// 1. Types & Constants
// ============================================================================

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

interface NavigatorKeyboardLock {
  lock?: (keyCodes?: string[]) => Promise<void>;
  unlock?: () => void;
}

interface NavigatorWithPwaExtensions extends Navigator {
  standalone?: boolean;
  keyboard?: NavigatorKeyboardLock;
}

interface WindowWithDeferredPwa extends Window {
  deferredPWAInstallPrompt?: BeforeInstallPromptEvent | null;
}

export interface StandaloneShellModeInfo {
  isStandalonePwa: boolean;
  isWindowControlsOverlay: boolean;
  isPopupAppWindow: boolean;
  isStandaloneAppWindow: boolean;
  isRegularBrowserTab: boolean;
}

export interface KeyboardEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}

export interface ShortcutShieldDecision {
  shield: boolean;
  shortcutId: string | null;
  reason?: string;
}

export interface GlobalShortcutShieldOptions {
  /** Optional fallback handler invoked if a shielded shortcut is not already handled by an inner screen */
  onUnhandledShortcut?: (shortcutId: string, ev: KeyboardEvent) => void;
  /** Optional custom event target (defaults to `window`) */
  targetWindow?: Window;
}

export interface GlobalShortcutShieldHandle {
  destroy: () => void;
  isActive: () => boolean;
}

export interface StandaloneAppShellOptions {
  /** Optional callback for unhandled browser-shielded shortcuts (e.g., Ctrl+G, F1) */
  onUnhandledShortcut?: (shortcutId: string, ev: KeyboardEvent) => void;
  /** Skip registering `/sw.js` (useful in isolated tests) */
  skipServiceWorker?: boolean;
}

export interface StandaloneAppShellHandle {
  getMode: () => StandaloneShellModeInfo;
  isInstallPromptReady: () => boolean;
  triggerInstall: () => Promise<'prompted' | 'guide' | 'standalone'>;
  launchAppWindow: () => boolean;
  lockFunctionKeys: () => Promise<boolean>;
  unlockFunctionKeys: () => void;
  refreshHeaderControls: () => void;
  destroy: () => void;
}

export const ANKE_LOCKED_FUNCTION_KEYS: readonly string[] = Object.freeze([
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

const SHIELDED_FUNCTION_KEYS = new Set<string>(['F1', 'F3', 'F5', 'F6', 'F7', 'F10']);
const SHIELDED_CTRL_LETTERS = new Set<string>(['p', 's', 'h', 'g', 'f', 'd', 'n', 'u']);
const NATIVE_EDITING_CTRL_LETTERS = new Set<string>(['c', 'v', 'x', 'z', 'y']);

const EDITABLE_INPUT_TYPES = new Set<string>([
  '',
  'text',
  'number',
  'search',
  'email',
  'tel',
  'url',
  'password',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
]);

// ============================================================================
// 2. Display-Mode & Standalone Window Detection
// ============================================================================

export function detectStandaloneShellMode(
  winLike: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined
): StandaloneShellModeInfo {
  if (!winLike) {
    return {
      isStandalonePwa: false,
      isWindowControlsOverlay: false,
      isPopupAppWindow: false,
      isStandaloneAppWindow: false,
      isRegularBrowserTab: true,
    };
  }

  let isStandaloneMedia = false;
  let isWcoMedia = false;
  try {
    if (typeof winLike.matchMedia === 'function') {
      isStandaloneMedia = Boolean(winLike.matchMedia('(display-mode: standalone)')?.matches);
      isWcoMedia = Boolean(
        winLike.matchMedia('(display-mode: window-controls-overlay)')?.matches
      );
    }
  } catch {
    // Ignore matchMedia errors in headless environments
  }

  const navExt = (winLike.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined)) as
    | NavigatorWithPwaExtensions
    | undefined;
  const isIosStandalone = navExt?.standalone === true;
  const isStandalonePwa = isStandaloneMedia || isWcoMedia || isIosStandalone;

  let hasOpener = false;
  try {
    hasOpener = Boolean(winLike.opener);
  } catch {
    hasOpener = false;
  }

  let hasAppWindowFlag = false;
  try {
    const search = winLike.location?.search ?? '';
    if (search && search.includes('anke_app_window=1')) {
      hasAppWindowFlag = true;
    }
  } catch {
    hasAppWindowFlag = false;
  }

  const isPopupAppWindow = hasOpener || hasAppWindowFlag;
  const isStandaloneAppWindow = isStandalonePwa || isPopupAppWindow;
  const isRegularBrowserTab = !isStandaloneAppWindow;

  return {
    isStandalonePwa,
    isWindowControlsOverlay: isWcoMedia,
    isPopupAppWindow,
    isStandaloneAppWindow,
    isRegularBrowserTab,
  };
}

export function isRunningInRegularBrowserTab(
  winLike: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined
): boolean {
  return detectStandaloneShellMode(winLike).isRegularBrowserTab;
}

export function isStandaloneAppWindow(
  winLike: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined
): boolean {
  return detectStandaloneShellMode(winLike).isStandaloneAppWindow;
}

// ============================================================================
// 3. Pure Global Browser Shortcut Shield Classifier
// ============================================================================

export function isEditableInputTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  if (el.isContentEditable === true) return true;
  const tag = String(el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = String(el.type ?? 'text').toLowerCase();
    return EDITABLE_INPUT_TYPES.has(type);
  }
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true') return true;
  }
  return false;
}

/**
 * Pure classifier determining whether a keydown event should have its browser default
 * prevented by the Global Browser Shortcut Shield.
 *
 * Guarantees:
 * - Intercepts `F1`, `F3`, `F5`, `F6`, `F7`, `F10`.
 * - Intercepts `Ctrl/Meta + P, S, H, G, F, D, N, U` and `Ctrl+Shift+I`.
 * - Intercepts `Alt+ArrowLeft` and `Alt+ArrowRight`.
 * - NEVER breaks native `Ctrl+C`, `Ctrl+V`, `Ctrl+X`, `Ctrl+Z`, `Ctrl+Y`, or `Backspace`
 *   inside editable text/number inputs.
 */
export function shouldShieldKeyboardEvent(ev: KeyboardEventLike): ShortcutShieldDecision {
  const key = String(ev.key || '');
  const keyLower = key.toLowerCase();
  const ctrlOrMeta = Boolean(ev.ctrlKey || ev.metaKey);
  const alt = Boolean(ev.altKey);
  const shift = Boolean(ev.shiftKey);
  const editable = isEditableInputTarget(ev.target);

  // 1. Always preserve Backspace and native clipboard/undo inside editable inputs
  if (key === 'Backspace') {
    return { shield: false, shortcutId: null, reason: 'native-backspace' };
  }
  if (editable && ctrlOrMeta && !alt && NATIVE_EDITING_CTRL_LETTERS.has(keyLower)) {
    return { shield: false, shortcutId: null, reason: 'native-input-editing' };
  }

  // 2. Function keys that browsers hijack (Help, Find, Reload, Address Bar, Caret, Menu)
  if (SHIELDED_FUNCTION_KEYS.has(key)) {
    return { shield: true, shortcutId: key };
  }

  // 3. Alt+ArrowLeft / Alt+ArrowRight (browser Back / Forward navigation)
  if (alt && !ctrlOrMeta && !shift && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    return { shield: true, shortcutId: `Alt+${key}` };
  }

  // 4. Ctrl+Shift+I (DevTools shortcut)
  if (ctrlOrMeta && shift && !alt && keyLower === 'i') {
    return { shield: true, shortcutId: 'Ctrl+Shift+I' };
  }

  // 5. Ctrl/Meta + P, S, H, G, F, D, N, U (Browser Print, Save Page, History, Find, Bookmark, New Window, View Source)
  if (ctrlOrMeta && !alt && !shift && SHIELDED_CTRL_LETTERS.has(keyLower)) {
    return { shield: true, shortcutId: `Ctrl+${keyLower.toUpperCase()}` };
  }

  return { shield: false, shortcutId: null };
}

/**
 * Installs the top-level capture-phase keyboard listener on `window` so browser-default
 * shortcuts are neutralized immediately while still propagating down to Anke Cloud OS
 * module and gateway listeners.
 */
export function installGlobalShortcutShield(
  options: GlobalShortcutShieldOptions = {}
): GlobalShortcutShieldHandle {
  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  if (!win) {
    return { destroy: () => undefined, isActive: () => false };
  }

  let active = true;

  const captureHandler = (ev: KeyboardEvent): void => {
    if (!active) return;
    const decision = shouldShieldKeyboardEvent(ev);
    if (!decision.shield) return;

    // Prevent browser-default behavior without stopping propagation to Anke Cloud OS handlers
    ev.preventDefault();
  };

  const bubbleFallbackHandler = (ev: KeyboardEvent): void => {
    if (!active || !options.onUnhandledShortcut) return;
    const decision = shouldShieldKeyboardEvent(ev);
    if (!decision.shield || !decision.shortcutId) return;
    options.onUnhandledShortcut(decision.shortcutId, ev);
  };

  win.addEventListener('keydown', captureHandler, { capture: true });
  if (options.onUnhandledShortcut) {
    win.addEventListener('keydown', bubbleFallbackHandler, { capture: false });
  }

  return {
    destroy: () => {
      active = false;
      win.removeEventListener('keydown', captureHandler, { capture: true });
      if (options.onUnhandledShortcut) {
        win.removeEventListener('keydown', bubbleFallbackHandler, { capture: false });
      }
    },
    isActive: () => active,
  };
}

// ============================================================================
// 4. Chromium Keyboard Lock API (`navigator.keyboard.lock`)
// ============================================================================

export async function lockDesktopFunctionKeys(
  navLike: NavigatorWithPwaExtensions | undefined = typeof navigator !== 'undefined'
    ? (navigator as NavigatorWithPwaExtensions)
    : undefined
): Promise<boolean> {
  try {
    if (navLike?.keyboard && typeof navLike.keyboard.lock === 'function') {
      await navLike.keyboard.lock([...ANKE_LOCKED_FUNCTION_KEYS]);
      return true;
    }
  } catch {
    // Keyboard Lock requires top-level fullscreen / user-granted context; fail gracefully
  }
  return false;
}

export function unlockDesktopFunctionKeys(
  navLike: NavigatorWithPwaExtensions | undefined = typeof navigator !== 'undefined'
    ? (navigator as NavigatorWithPwaExtensions)
    : undefined
): void {
  try {
    if (navLike?.keyboard && typeof navLike.keyboard.unlock === 'function') {
      navLike.keyboard.unlock();
    }
  } catch {
    // Ignore unlock errors
  }
}

// ============================================================================
// 5. Frameless Standalone App Window Launcher & Service Worker Registration
// ============================================================================

export function buildStandaloneAppWindowFeatures(
  screenLike: { availWidth?: number; availHeight?: number } | undefined = typeof screen !==
  'undefined'
    ? screen
    : undefined
): string {
  const width = Math.max(960, Number(screenLike?.availWidth) || 1366);
  const height = Math.max(640, Number(screenLike?.availHeight) || 768);
  return `popup=yes,menubar=no,toolbar=no,location=no,status=no,width=${width},height=${height},left=0,top=0`;
}

export function buildAppWindowTargetUrl(currentHref: string): string {
  try {
    const parsed = new URL(currentHref);
    parsed.searchParams.set('anke_app_window', '1');
    return parsed.toString();
  } catch {
    return currentHref;
  }
}

export async function registerAnkeServiceWorker(
  navLike: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined
): Promise<ServiceWorkerRegistration | null> {
  if (!navLike || !('serviceWorker' in navLike) || !navLike.serviceWorker) {
    return null;
  }
  try {
    const registration = await navLike.serviceWorker.register('/sw.js', { scope: '/' });
    if (registration && typeof registration.update === 'function') {
      void registration.update().catch(() => undefined);
    }
    return registration;
  } catch {
    return null;
  }
}

/**
 * Unregisters any previously installed Service Workers and deletes all Cache Storage
 * entries on startup so production deployments on ankeapp.in immediately serve fresh
 * HTML/JS/CSS bundles without stale cache mixing.
 */
export function purgeStaleServiceWorkersAndCaches(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((reg) => {
            void reg.unregister().catch(() => undefined);
          });
        })
        .catch(() => undefined);
    }
  } catch {
    // Ignore Service Worker cleanup errors in restricted contexts
  }

  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      void caches
        .keys()
        .then((keys) => {
          keys.forEach((key) => {
            void caches.delete(key).catch(() => undefined);
          });
        })
        .catch(() => undefined);
    }
  } catch {
    // Ignore Cache Storage cleanup errors in restricted contexts
  }
}

// ============================================================================
// 6. Top Header Action Pills & 1-Step Install Popover UI
// ============================================================================

let activeShellHandle: StandaloneAppShellHandle | null = null;

function isIosSafariBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(ua);
}

function buildInstallGuidePopoverHtml(alreadyInstalledHint: boolean): string {
  const isIos = isIosSafariBrowser();
  const title = alreadyInstalledHint
    ? 'Launch Anke Cloud OS Desktop App'
    : isIos
    ? 'Install Anke Cloud OS on iOS'
    : 'Install Anke Cloud OS Desktop App';

  const bodyHtml = isIos
    ? `
      <ol class="anke-standalone-guide-steps">
        <li>Tap the <strong>Share</strong> icon in Safari's toolbar.</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
        <li>Open <strong>Anke OS</strong> from your Home Screen for full standalone mode.</li>
      </ol>`
    : `
      <ol class="anke-standalone-guide-steps">
        <li>Click the <strong>Install / App</strong> icon at the right edge of your browser's address bar (or browser menu <strong>⋮ → Cast, save, and share → Install page as app</strong>).</li>
        <li>Confirm <strong>Install</strong> to pin <strong>Anke Cloud OS</strong> to your Desktop / Taskbar with zero browser chrome and full shortcut isolation.</li>
      </ol>`;

  return `
    <div class="anke-standalone-popover-head">
      <div>
        <div class="anke-standalone-popover-kicker">STANDALONE DESKTOP APP</div>
        <h4 class="anke-standalone-popover-title">${escapeAnkeHtml(title)}</h4>
      </div>
      <button type="button" class="anke-standalone-popover-close" data-anke-popover-close="1" aria-label="Close install instructions">✕</button>
    </div>
    ${bodyHtml}
    <div class="anke-standalone-popover-foot">
      <button type="button" class="anke-standalone-popover-action" data-anke-popover-launch="1">Open App Window Now</button>
      <button type="button" class="anke-standalone-popover-dismiss" data-anke-popover-close="1">Got It</button>
    </div>
  `;
}

/**
 * Initializes the complete Anke Cloud OS Standalone Desktop Application Shell:
 * - Service Worker (`/sw.js`)
 * - `beforeinstallprompt` & `appinstalled` lifecycle
 * - Header pills (`Install Desktop App` + `App Window Mode`, hidden in standalone mode)
 * - Top-level capture-phase Global Browser Shortcut Shield
 * - Chromium `navigator.keyboard.lock` for `F1`–`F12` in fullscreen/standalone mode
 */
export function initStandaloneAppShell(
  options: StandaloneAppShellOptions = {}
): StandaloneAppShellHandle {
  if (activeShellHandle) {
    activeShellHandle.refreshHeaderControls();
    return activeShellHandle;
  }

  const win = typeof window !== 'undefined' ? (window as WindowWithDeferredPwa) : undefined;
  const doc = typeof document !== 'undefined' ? document : undefined;

  let deferredPrompt: BeforeInstallPromptEvent | null = win?.deferredPWAInstallPrompt ?? null;
  let installedDuringSession = false;
  let popoverEl: HTMLElement | null = null;
  let controlsWrapEl: HTMLElement | null = null;
  let installBtnEl: HTMLButtonElement | null = null;
  let appWindowBtnEl: HTMLButtonElement | null = null;
  let destroyed = false;

  const getMode = (): StandaloneShellModeInfo => detectStandaloneShellMode(win);

  const syncDesktopViewportClass = (): void => {
    if (!doc?.documentElement) return;
    const mode = getMode();
    const isFullscreen = Boolean(doc.fullscreenElement);
    doc.documentElement.classList.toggle(
      'anke-standalone-desktop-mode',
      mode.isStandaloneAppWindow || isFullscreen
    );
  };

  const closeInstallPopover = (): void => {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
  };

  const showInstallPopover = (anchorEl?: HTMLElement | null): void => {
    if (!doc?.body) return;
    if (popoverEl) {
      closeInstallPopover();
      return;
    }

    const pop = doc.createElement('div');
    pop.id = 'anke-install-guide-popover';
    pop.className = 'anke-standalone-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Install Anke Cloud OS Desktop App');
    pop.innerHTML = buildInstallGuidePopoverHtml(installedDuringSession);

    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      pop.style.top = `${Math.max(46, Math.round(rect.bottom + 8))}px`;
      pop.style.right = `${Math.max(12, Math.round((win?.innerWidth ?? 1280) - rect.right))}px`;
    }

    pop.addEventListener('click', (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (!target) return;
      if (target.closest('[data-anke-popover-close]')) {
        closeInstallPopover();
      } else if (target.closest('[data-anke-popover-launch]')) {
        closeInstallPopover();
        launchAppWindow();
      }
    });

    doc.body.appendChild(pop);
    popoverEl = pop;
  };

  const launchAppWindow = (): boolean => {
    if (!win) return false;
    closeInstallPopover();

    const targetUrl = buildAppWindowTargetUrl(win.location.href);
    const features = buildStandaloneAppWindowFeatures(win.screen);
    let popupWin: Window | null = null;
    try {
      popupWin = win.open(targetUrl, 'AnkeCloudOSAppWindow', features);
    } catch {
      popupWin = null;
    }

    if (doc?.documentElement) {
      doc.documentElement.classList.add('anke-standalone-desktop-mode');
    }

    if (popupWin) {
      try {
        popupWin.focus();
      } catch {
        // Ignore cross-window focus error
      }
      void lockDesktopFunctionKeys();
      showToast('Anke Cloud OS opened in Standalone App Window Mode.', 'success', 2000);
      return true;
    }

    // Graceful fallback if popups are blocked: enter Fullscreen + Keyboard Lock
    if (doc?.documentElement && typeof doc.documentElement.requestFullscreen === 'function') {
      void doc.documentElement
        .requestFullscreen()
        .then(() => lockDesktopFunctionKeys())
        .catch(() => undefined);
    }
    showToast(
      'Popup blocked — switched to Fullscreen Desktop Mode. Allow popups for a frameless window.',
      'warning',
      2000
    );
    return false;
  };

  const triggerInstall = async (): Promise<'prompted' | 'guide' | 'standalone'> => {
    const mode = getMode();
    if (mode.isStandaloneAppWindow) {
      return 'standalone';
    }

    const activePrompt = deferredPrompt ?? win?.deferredPWAInstallPrompt ?? null;
    if (activePrompt) {
      closeInstallPopover();
      try {
        await activePrompt.prompt();
        const choice = await activePrompt.userChoice;
        if (choice.outcome === 'accepted') {
          installedDuringSession = true;
          deferredPrompt = null;
          if (win) win.deferredPWAInstallPrompt = null;
          refreshHeaderControls();
          showToast('Anke Cloud OS installed as a standalone desktop app.', 'success', 2000);
        }
        return 'prompted';
      } catch {
        // Fall through to 1-step instruction popover
      }
    }

    showInstallPopover(installBtnEl);
    return 'guide';
  };

  const ensureHeaderControlsMounted = (): void => {
    if (!doc) return;

    controlsWrapEl = doc.getElementById('anke-standalone-shell-controls');
    installBtnEl = doc.getElementById('anke-install-desktop-btn') as HTMLButtonElement | null;
    appWindowBtnEl = doc.getElementById('anke-app-window-btn') as HTMLButtonElement | null;

    // Fallback dynamic mount before #anke-header-drive-pill if header markup was not pre-seeded
    if (!controlsWrapEl) {
      const drivePill = doc.getElementById('anke-header-drive-pill');
      if (drivePill?.parentElement) {
        const wrap = doc.createElement('div');
        wrap.id = 'anke-standalone-shell-controls';
        wrap.className = 'anke-standalone-header-controls';
        wrap.innerHTML = `
          <button type="button" id="anke-install-desktop-btn" class="anke-standalone-pill anke-standalone-pill-install" title="Install Anke Cloud OS as a dedicated Standalone Desktop Application">
            <span>Install Desktop App</span>
          </button>
          <button type="button" id="anke-app-window-btn" class="anke-standalone-pill anke-standalone-pill-window" title="Launch Anke Cloud OS in a frameless Standalone App Window">
            <span>App Window Mode</span>
          </button>
        `;
        drivePill.parentElement.insertBefore(wrap, drivePill);
        controlsWrapEl = wrap;
        installBtnEl = wrap.querySelector('#anke-install-desktop-btn');
        appWindowBtnEl = wrap.querySelector('#anke-app-window-btn');
      }
    }

    if (installBtnEl && !installBtnEl.dataset.ankeStandaloneBound) {
      installBtnEl.dataset.ankeStandaloneBound = '1';
      installBtnEl.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void triggerInstall();
      });
    }

    if (appWindowBtnEl && !appWindowBtnEl.dataset.ankeStandaloneBound) {
      appWindowBtnEl.dataset.ankeStandaloneBound = '1';
      appWindowBtnEl.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        launchAppWindow();
      });
    }
  };

  const refreshHeaderControls = (): void => {
    syncDesktopViewportClass();
    ensureHeaderControlsMounted();
    if (!controlsWrapEl) return;

    const showInBrowserTab = isRunningInRegularBrowserTab(win);
    controlsWrapEl.classList.toggle('hidden', !showInBrowserTab);
    controlsWrapEl.setAttribute('aria-hidden', showInBrowserTab ? 'false' : 'true');

    if (installBtnEl) {
      const hasPrompt = Boolean(deferredPrompt ?? win?.deferredPWAInstallPrompt);
      installBtnEl.classList.toggle('is-install-ready', hasPrompt);
    }

    if (!showInBrowserTab) {
      closeInstallPopover();
    }
  };

  // Lifecycle listeners
  const onBeforeInstallPrompt = (ev: Event): void => {
    ev.preventDefault();
    deferredPrompt = ev as BeforeInstallPromptEvent;
    if (win) win.deferredPWAInstallPrompt = deferredPrompt;
    refreshHeaderControls();
  };

  const onAppInstalled = (): void => {
    installedDuringSession = true;
    deferredPrompt = null;
    if (win) win.deferredPWAInstallPrompt = null;
    closeInstallPopover();
    refreshHeaderControls();
    showToast('Anke Cloud OS installed as a standalone desktop application.', 'success', 2000);
  };

  const onFullscreenChange = (): void => {
    syncDesktopViewportClass();
    if (doc?.fullscreenElement) {
      void lockDesktopFunctionKeys();
    } else if (!getMode().isStandaloneAppWindow) {
      unlockDesktopFunctionKeys();
    }
  };

  const onDocumentClickOutside = (ev: MouseEvent): void => {
    if (!popoverEl) return;
    const target = ev.target instanceof Node ? ev.target : null;
    if (!target) return;
    if (popoverEl.contains(target) || installBtnEl?.contains(target)) return;
    closeInstallPopover();
  };

  const onPopoverEscape = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && popoverEl) {
      ev.preventDefault();
      closeInstallPopover();
    }
  };

  const onOffline = (): void => {
    showToast('Offline Mode — Encrypted local vault remains active.', 'warning', 2000);
  };

  const onOnline = (): void => {
    showToast('Back online — Background vault sync ready.', 'success', 2000);
  };

  let displayModeMql: MediaQueryList | null = null;
  const onDisplayModeChange = (): void => {
    refreshHeaderControls();
    if (getMode().isStandaloneAppWindow) {
      void lockDesktopFunctionKeys();
    }
  };

  if (win) {
    win.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    win.addEventListener('appinstalled', onAppInstalled);
    win.addEventListener('offline', onOffline);
    win.addEventListener('online', onOnline);
    try {
      if (typeof win.matchMedia === 'function') {
        displayModeMql = win.matchMedia('(display-mode: standalone)');
        displayModeMql?.addEventListener?.('change', onDisplayModeChange);
      }
    } catch {
      displayModeMql = null;
    }
  }

  if (doc) {
    doc.addEventListener('fullscreenchange', onFullscreenChange);
    doc.addEventListener('click', onDocumentClickOutside, true);
    doc.addEventListener('keydown', onPopoverEscape, true);
  }

  // Install Global Browser Shortcut Shield in capture phase on window
  const shieldHandle = installGlobalShortcutShield({
    onUnhandledShortcut: options.onUnhandledShortcut,
    targetWindow: win,
  });

  // Register lightweight offline-ready Service Worker (never touching Google OAuth/Drive)
  if (!options.skipServiceWorker) {
    void registerAnkeServiceWorker();
  }

  // Lock function keys immediately if already launched inside standalone / app window mode
  refreshHeaderControls();
  if (getMode().isStandaloneAppWindow) {
    void lockDesktopFunctionKeys();
  }

  const handle: StandaloneAppShellHandle = {
    getMode,
    isInstallPromptReady: () => Boolean(deferredPrompt ?? win?.deferredPWAInstallPrompt),
    triggerInstall,
    launchAppWindow,
    lockFunctionKeys: () => lockDesktopFunctionKeys(),
    unlockFunctionKeys: () => unlockDesktopFunctionKeys(),
    refreshHeaderControls,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      closeInstallPopover();
      shieldHandle.destroy();
      unlockDesktopFunctionKeys();
      if (win) {
        win.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
        win.removeEventListener('appinstalled', onAppInstalled);
        win.removeEventListener('offline', onOffline);
        win.removeEventListener('online', onOnline);
        displayModeMql?.removeEventListener?.('change', onDisplayModeChange);
      }
      if (doc) {
        doc.removeEventListener('fullscreenchange', onFullscreenChange);
        doc.removeEventListener('click', onDocumentClickOutside, true);
        doc.removeEventListener('keydown', onPopoverEscape, true);
      }
      if (activeShellHandle === handle) {
        activeShellHandle = null;
      }
    },
  };

  activeShellHandle = handle;
  return handle;
}
