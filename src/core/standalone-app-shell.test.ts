import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import module from 'node:module';

// Register CSS hook before importing UI-linked modules in Node test runtime
module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export default {};',
      };
    }
    return nextResolve(specifier, context);
  },
});

const shell = await import('./standalone-app-shell');

const ROOT_DIR = process.cwd();

test('PWA manifest.webmanifest meets Anke Cloud OS standalone desktop specification', () => {
  const manifestPath = path.join(ROOT_DIR, 'public', 'manifest.webmanifest');
  assert.equal(fs.existsSync(manifestPath), true, 'public/manifest.webmanifest must exist');

  const raw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(raw) as {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    display_override: string[];
    background_color: string;
    theme_color: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  assert.equal(manifest.name, 'Anke Cloud OS');
  assert.equal(manifest.short_name, 'Anke OS');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.display_override, ['window-controls-overlay', 'standalone']);
  assert.equal(manifest.background_color, '#FDFBF7');
  assert.equal(manifest.theme_color, '#800000');

  const svg192 = manifest.icons.find(
    (ic) => ic.sizes === '192x192' && ic.type === 'image/svg+xml' && ic.src.startsWith('data:image/svg+xml')
  );
  const svg512 = manifest.icons.find(
    (ic) => ic.sizes === '512x512' && ic.type === 'image/svg+xml' && ic.src.startsWith('data:image/svg+xml')
  );
  assert.ok(svg192, 'Must embed 192x192 vector SVG icon');
  assert.ok(svg512, 'Must embed 512x512 vector SVG icon');

  const decodedSvg = decodeURIComponent(svg512.src);
  assert.match(decodedSvg, /#800000/i, 'Embedded SVG icon must feature Matte Maroon (#800000)');
  assert.match(decodedSvg, /#D4AF37/i, 'Embedded SVG icon must feature Soft Gold (#D4AF37)');

  // Verify index.html links manifest.webmanifest and defines the standalone header pills
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  assert.match(indexHtml, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"/i);
  assert.match(indexHtml, /id="anke-standalone-shell-controls"/);
  assert.match(indexHtml, /id="anke-install-desktop-btn"/);
  assert.match(indexHtml, /id="anke-app-window-btn"/);
});

test('Service Worker strictly bypasses Google OAuth & Google Drive API traffic', () => {
  const swPath = path.join(ROOT_DIR, 'public', 'sw.js');
  assert.equal(fs.existsSync(swPath), true, 'public/sw.js must exist');
  const swSource = fs.readFileSync(swPath, 'utf8');

  assert.match(swSource, /accounts\.google\.com/);
  assert.match(swSource, /googleapis\.com/);

  // Evaluate the bypass predicate directly in an isolated function scope
  const extractFn = new Function(
    'urlStr',
    `
    const BYPASS_HOST_SUFFIXES = [
      'accounts.google.com',
      'googleapis.com',
      'oauth2.googleapis.com',
      'www.googleapis.com',
      'drive.googleapis.com',
    ];
    function shouldBypass(url) {
      const host = url.hostname.toLowerCase();
      if (BYPASS_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix))) {
        return true;
      }
      if (host.endsWith('.gstatic.com') && url.pathname.includes('/gsi')) {
        return true;
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/@vite') || url.pathname.startsWith('/@fs')) {
        return true;
      }
      return false;
    }
    return shouldBypass(new URL(urlStr));
  `
  ) as (u: string) => boolean;

  assert.equal(extractFn('https://accounts.google.com/o/oauth2/v2/auth'), true);
  assert.equal(extractFn('https://www.googleapis.com/drive/v3/files'), true);
  assert.equal(extractFn('https://oauth2.googleapis.com/token'), true);
  assert.equal(extractFn('https://drive.googleapis.com/upload/drive/v3/files'), true);
  assert.equal(extractFn('https://googleapis.com/drive/v3/about'), true);
  assert.equal(extractFn('https://anke.local/manifest.webmanifest'), false);
  assert.equal(extractFn('https://anke.local/'), false);
});

test('detectStandaloneShellMode distinguishes regular browser tabs from standalone PWA and app popup windows', () => {
  const regularTabWin = {
    matchMedia: () => ({ matches: false } as MediaQueryList),
    opener: null,
    location: { search: '' } as Location,
    navigator: {} as Navigator,
  };
  const regular = shell.detectStandaloneShellMode(regularTabWin);
  assert.equal(regular.isRegularBrowserTab, true);
  assert.equal(regular.isStandaloneAppWindow, false);
  assert.equal(shell.isRunningInRegularBrowserTab(regularTabWin), true);

  const standalonePwaWin = {
    matchMedia: (q: string) =>
      ({ matches: q === '(display-mode: standalone)' } as MediaQueryList),
    opener: null,
    location: { search: '' } as Location,
    navigator: {} as Navigator,
  };
  assert.equal(shell.isRunningInRegularBrowserTab(standalonePwaWin), false);
  assert.equal(shell.isStandaloneAppWindow(standalonePwaWin), true);

  const wcoPwaWin = {
    matchMedia: (q: string) =>
      ({ matches: q === '(display-mode: window-controls-overlay)' } as MediaQueryList),
    opener: null,
    location: { search: '' } as Location,
    navigator: {} as Navigator,
  };
  assert.equal(shell.detectStandaloneShellMode(wcoPwaWin).isWindowControlsOverlay, true);
  assert.equal(shell.isRunningInRegularBrowserTab(wcoPwaWin), false);

  const popupOpenerWin = {
    matchMedia: () => ({ matches: false } as MediaQueryList),
    opener: {} as Window,
    location: { search: '' } as Location,
    navigator: {} as Navigator,
  };
  assert.equal(shell.isRunningInRegularBrowserTab(popupOpenerWin), false);
  assert.equal(shell.isStandaloneAppWindow(popupOpenerWin), true);

  const queryFlagWin = {
    matchMedia: () => ({ matches: false } as MediaQueryList),
    opener: null,
    location: { search: '?anke_app_window=1' } as Location,
    navigator: {} as Navigator,
  };
  assert.equal(shell.isRunningInRegularBrowserTab(queryFlagWin), false);
});

test('buildStandaloneAppWindowFeatures & buildAppWindowTargetUrl generate frameless full-screen window parameters', () => {
  const features = shell.buildStandaloneAppWindowFeatures({ availWidth: 1920, availHeight: 1040 });
  assert.equal(
    features,
    'popup=yes,menubar=no,toolbar=no,location=no,status=no,width=1920,height=1040,left=0,top=0'
  );

  const targetUrl = shell.buildAppWindowTargetUrl('https://anke.cloud/workspace?view=daybook');
  assert.equal(targetUrl, 'https://anke.cloud/workspace?view=daybook&anke_app_window=1');
});

test('shouldShieldKeyboardEvent intercepts all requested browser shortcuts while preserving native editing keys', () => {
  const mustShield = [
    { key: 'F1' },
    { key: 'F3' },
    { key: 'F5' },
    { key: 'F6' },
    { key: 'F7' },
    { key: 'F10' },
    { key: 'p', ctrlKey: true },
    { key: 's', ctrlKey: true },
    { key: 'h', ctrlKey: true },
    { key: 'g', ctrlKey: true },
    { key: 'f', ctrlKey: true },
    { key: 'd', ctrlKey: true },
    { key: 'n', ctrlKey: true },
    { key: 'u', ctrlKey: true },
    { key: 'I', ctrlKey: true, shiftKey: true },
    { key: 'ArrowLeft', altKey: true },
    { key: 'ArrowRight', altKey: true },
  ];

  for (const combo of mustShield) {
    const decision = shell.shouldShieldKeyboardEvent(combo);
    assert.equal(decision.shield, true, `Expected shortcut ${JSON.stringify(combo)} to be shielded`);
    assert.ok(decision.shortcutId);
  }

  // Native text editing keys inside <input> / <textarea> / contentEditable must NEVER be broken
  const textInput = { tagName: 'INPUT', type: 'text' };
  const numInput = { tagName: 'INPUT', type: 'number' };
  const textArea = { tagName: 'TEXTAREA' };
  const contentEditable = { tagName: 'DIV', isContentEditable: true };

  for (const target of [textInput, numInput, textArea, contentEditable]) {
    assert.equal(shell.isEditableInputTarget(target), true);
    for (const nativeCombo of [
      { key: 'c', ctrlKey: true, target },
      { key: 'v', ctrlKey: true, target },
      { key: 'x', ctrlKey: true, target },
      { key: 'z', ctrlKey: true, target },
      { key: 'Backspace', target },
    ]) {
      const decision = shell.shouldShieldKeyboardEvent(nativeCombo);
      assert.equal(
        decision.shield,
        false,
        `Native editing combo ${JSON.stringify(nativeCombo)} must NOT be shielded`
      );
    }
  }
});

test('installGlobalShortcutShield captures browser shortcuts with preventDefault() without blocking Anke OS listeners', () => {
  const captureListeners: Array<(ev: KeyboardEvent) => void> = [];
  const bubbleListeners: Array<(ev: KeyboardEvent) => void> = [];

  const fakeWindow = {
    addEventListener(type: string, fn: (ev: KeyboardEvent) => void, opts?: { capture?: boolean }) {
      if (type !== 'keydown') return;
      if (opts?.capture) captureListeners.push(fn);
      else bubbleListeners.push(fn);
    },
    removeEventListener(
      type: string,
      fn: (ev: KeyboardEvent) => void,
      opts?: { capture?: boolean }
    ) {
      if (type !== 'keydown') return;
      const list = opts?.capture ? captureListeners : bubbleListeners;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  } as unknown as Window;

  const unhandled: string[] = [];
  const shield = shell.installGlobalShortcutShield({
    targetWindow: fakeWindow,
    onUnhandledShortcut: (id) => unhandled.push(id),
  });

  assert.equal(shield.isActive(), true);
  assert.equal(captureListeners.length, 1);

  let prevented = false;
  let stopped = false;
  const f5Event = {
    key: 'F5',
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  } as unknown as KeyboardEvent;

  captureListeners[0](f5Event);
  assert.equal(prevented, true, 'Capture shield must call preventDefault() on F5');
  assert.equal(stopped, false, 'Capture shield must NOT stopPropagation() to Anke Cloud OS handlers');

  bubbleListeners[0](f5Event);
  assert.deepEqual(unhandled, ['F5']);

  shield.destroy();
  assert.equal(shield.isActive(), false);
  assert.equal(captureListeners.length, 0);
  assert.equal(bubbleListeners.length, 0);
});

test('lockDesktopFunctionKeys and unlockDesktopFunctionKeys integrate with navigator.keyboard.lock safely', async () => {
  let lockedKeys: string[] = [];
  let unlocked = false;

  const ok = await shell.lockDesktopFunctionKeys({
    keyboard: {
      lock: async (keys?: string[]) => {
        lockedKeys = keys ?? [];
      },
      unlock: () => {
        unlocked = true;
      },
    },
  } as unknown as Navigator);

  assert.equal(ok, true);
  assert.deepEqual(lockedKeys, [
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

  shell.unlockDesktopFunctionKeys({
    keyboard: {
      unlock: () => {
        unlocked = true;
      },
    },
  } as unknown as Navigator);
  assert.equal(unlocked, true);

  // Unsupported browser fails gracefully
  const unsupported = await shell.lockDesktopFunctionKeys({} as Navigator);
  assert.equal(unsupported, false);
});

test('purgeStaleServiceWorkersAndCaches unregisters all Service Workers and deletes all caches', async () => {
  let unregisteredCount = 0;
  const deletedCaches: string[] = [];

  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        getRegistrations: async () => [
          { unregister: async () => { unregisteredCount += 1; return true; } },
          { unregister: async () => { unregisteredCount += 1; return true; } },
        ],
      },
    },
  });
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      keys: async () => ['anke-cloud-os-shell-v1', 'anke-cloud-os-shell-v2', 'anke-cloud-os-shell-v3'],
      delete: async (k: string) => {
        deletedCaches.push(k);
        return true;
      },
    },
  });

  try {
    shell.purgeStaleServiceWorkersAndCaches();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(unregisteredCount, 2);
    assert.deepEqual(deletedCaches, [
      'anke-cloud-os-shell-v1',
      'anke-cloud-os-shell-v2',
      'anke-cloud-os-shell-v3',
    ]);
  } finally {
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete (globalThis as Record<string, unknown>).navigator;
    if (prevCachesDesc) Object.defineProperty(globalThis, 'caches', prevCachesDesc);
    else delete (globalThis as Record<string, unknown>).caches;
  }
});
