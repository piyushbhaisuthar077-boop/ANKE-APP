import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register a minimal no-op loader for CSS imports so Node unit tests can import anke-ui-kit.ts directly
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', source: 'export default {};', shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const uiKit = await import('./anke-ui-kit.ts');
const {
  evaluateMathInput,
  parseSmartDate,
  renderAnkeShell,
  escapeAnkeHtml,
  DEFAULT_ANKE_GOTO_ITEMS,
  filterAnkeGoToItems,
  renderGoToPaletteHtml,
  DEFAULT_ANKE_SHORTCUT_GROUPS,
  renderShortcutGuideHtml,
  getAnkeMagicRailModifierShortcuts,
  setAnkeMagicRailState,
  setAnkeMagicRailReportActions,
  setAnkeMagicRailModifier,
  resetRailModifierState,
  initAnkeMagicRailController,
  ensureAnkeMagicRailStyles,
  ANKE_MAGIC_RAIL_STYLE_ID,
  mountAnkeMagicRailDrawer,
  syncAnkeMagicRailDrawerState,
} = uiKit;

test('evaluateMathInput: computes standard inline arithmetic safely without eval', () => {
  assert.equal(evaluateMathInput('500*12'), 6000);
  assert.equal(evaluateMathInput('15000/1.18'), 12711.86);
  assert.equal(evaluateMathInput('1,25,000 + 2500'), 127500);
  assert.equal(evaluateMathInput('₹1000 + 18%'), 1180);
  assert.equal(evaluateMathInput('1000 - 10%'), 900);
  assert.equal(evaluateMathInput('(45 * 20) - 100'), 800);
  assert.equal(evaluateMathInput('500 * 18%'), 90);
  assert.equal(evaluateMathInput('120 / 0'), null);
  assert.equal(evaluateMathInput('alert(1)'), null);
  assert.equal(evaluateMathInput(''), null);
});

test('parseSmartDate: parses day, day-month in active FY, and relative +/- shorthand', () => {
  assert.equal(parseSmartDate('5', '2026-08-19', '2026-04-01'), '2026-08-05');
  assert.equal(parseSmartDate('5-12', '2026-08-19', '2026-04-01'), '2026-12-05');
  assert.equal(parseSmartDate('15-02', '2026-08-19', '2026-04-01'), '2027-02-15');
  assert.equal(parseSmartDate('5 dec', '2026-08-19', '2026-04-01'), '2026-12-05');
  assert.equal(parseSmartDate('+', '2026-08-31', '2026-04-01'), '2026-09-01');
  assert.equal(parseSmartDate('-', '2026-04-01', '2026-04-01'), '2026-03-31');
  assert.equal(parseSmartDate('+7', '2026-08-10', '2026-04-01'), '2026-08-17');
  assert.equal(parseSmartDate('05/12/26', '2026-08-19', '2026-04-01'), '2026-12-05');
  assert.equal(parseSmartDate('31-02', '2026-08-19', '2026-04-01'), null);
  assert.equal(parseSmartDate('invalid', '2026-08-19', '2026-04-01'), null);
});

test('renderAnkeShell: renders Rule 100 full-width canvas with Left-Overlay Drawer and zero right dock', () => {
  const handles = renderAnkeShell({
    screenBadge: 'SALES',
    screenTitle: 'TAX INVOICE',
    alterationBadge: true,
    sidebarSections: [
      {
        title: 'Vouchers',
        items: [{ id: 'f8', label: 'Sales', shortcut: 'F8', active: true }],
      },
    ],
    topbarShortcuts: [{ id: 'date', label: 'Date', shortcut: 'F2' }],
    leftDrawer: {
      open: true,
      title: 'List of <Ledgers>',
      subtitle: 'Sundry Debtors',
      createLabel: '+ Alt+C',
      contextHintHtml: '<div>Live Balance: ₹45,000 Dr</div>',
    },
    footerActions: [{ id: 'save', label: 'Accept & Save', shortcut: 'Ctrl+A', variant: 'primary' }],
  });

  assert.ok(handles.html.includes('class="anke-shell"'));
  assert.ok(handles.html.includes('class="anke-sidebar anke-no-print"'));
  assert.ok(handles.html.includes('class="anke-topbar anke-no-print"'));
  assert.ok(handles.html.includes('class="anke-main"'));
  assert.ok(handles.html.includes('class="anke-left-drawer anke-no-print "'));
  assert.ok(!handles.html.includes('anke-right-dock'), 'Permanent right dock must be removed under Rule 100');
  assert.ok(handles.html.includes('class="anke-footer anke-no-print"'));
  assert.ok(handles.html.includes('Live Balance: ₹45,000 Dr'));
  assert.ok(handles.html.includes('[Alteration]'));
  assert.ok(handles.html.includes(escapeAnkeHtml('List of <Ledgers>')));
  assert.ok(!handles.html.includes('List of <Ledgers>'));
});

test('Alt+G Go-To palette: exposes all core destinations and fuzzy filters accurately', () => {
  const labels = DEFAULT_ANKE_GOTO_ITEMS.map((item) => item.label);
  for (const required of [
    'Create Voucher',
    'Daybook / Bill History',
    'Ledger Vouchers',
    'Trial Balance',
    'Profit & Loss',
    'Balance Sheet',
    'GST Reports',
    'F11 Features',
  ]) {
    assert.ok(labels.includes(required), `Missing required Go-To destination: ${required}`);
  }

  const gstMatches = filterAnkeGoToItems('gstr1');
  assert.equal(gstMatches.length, 1);
  assert.equal(gstMatches[0].id, 'gst-reports');

  const tbMatches = filterAnkeGoToItems('tb');
  assert.ok(tbMatches.some((item) => item.id === 'trial-balance'));

  const html = renderGoToPaletteHtml(DEFAULT_ANKE_GOTO_ITEMS, 'balance', 0);
  assert.ok(html.includes('class="anke-goto-modal"'));
  assert.ok(html.includes('Trial Balance'));
  assert.ok(html.includes('Balance Sheet'));
  assert.ok(html.includes('Alt+G'));
});

test('F1 Shortcut Pocket-Guide: renders all required shortcuts and escapes screen-specific metadata', () => {
  assert.ok(DEFAULT_ANKE_SHORTCUT_GROUPS.length >= 2);
  const html = renderShortcutGuideHtml({
    screenName: 'F8: Sales <Invoice>',
    extraShortcuts: [{ keys: 'Alt+I', label: 'Item Invoice Toggle', detail: 'Switch to inventory view' }],
  });

  for (const keyLabel of [
    'Ctrl+A',
    'Alt+C',
    'Ctrl+Enter',
    'Alt+2',
    'Ctrl+R / Alt+R',
    'Ctrl+H',
    'F2',
    'Alt+G',
    'Ctrl+P',
    'Enter',
    'Esc',
    'Backspace',
  ]) {
    assert.ok(html.includes(keyLabel), `Missing shortcut in F1 guide: ${keyLabel}`);
  }

  assert.ok(html.includes('Alt+I'));
  assert.ok(html.includes(escapeAnkeHtml('F8: Sales <Invoice>')));
  assert.ok(!html.includes('F8: Sales <Invoice>'));
});

test('Anke Magic Right Rail (State B): resolves page-specific Alt & Ctrl shortcut sheets for Gateway, Voucher, and Report', () => {
  const gwAlt = getAnkeMagicRailModifierShortcuts('gateway', 'alt').map((a) => a.shortcut);
  assert.ok(gwAlt.includes('Alt+G'));
  assert.ok(gwAlt.includes('Alt+F2'));
  assert.ok(gwAlt.includes('Alt+F3'));

  const vchAlt = getAnkeMagicRailModifierShortcuts('voucher', 'alt').map((a) => a.shortcut);
  assert.ok(vchAlt.includes('Alt+C'));
  assert.ok(vchAlt.includes('Alt+2'));
  assert.ok(vchAlt.includes('Alt+R'));

  const vchCtrl = getAnkeMagicRailModifierShortcuts('voucher', 'ctrl').map((a) => a.shortcut);
  assert.ok(vchCtrl.includes('Ctrl+H'));
  assert.ok(vchCtrl.includes('Ctrl+A'));
  assert.ok(vchCtrl.includes('Ctrl+P'));

  let compareCalled = false;
  const repAlt = getAnkeMagicRailModifierShortcuts('report', 'alt', [
    { id: 'cmp', shortcut: 'Alt+C', label: 'Compare Periods', onClick: () => { compareCalled = true; } },
  ]);
  const cmpItem = repAlt.find((a) => a.shortcut === 'Alt+C');
  assert.ok(cmpItem);
  assert.equal(cmpItem?.label, 'Compare Periods');
  cmpItem?.onClick?.();
  assert.equal(compareCalled, true);

  const repCtrl = getAnkeMagicRailModifierShortcuts('report', 'ctrl').map((a) => a.shortcut);
  assert.ok(repCtrl.includes('Ctrl+F'));
  assert.ok(repCtrl.includes('Ctrl+H'));
  assert.ok(repCtrl.includes('Ctrl+P'));
});

test('Anke Magic Right Rail (States A, C, D): portals selection & report drawers strictly inside 260px rail and toggles blur state cleanly', () => {
  // Minimal mock DOM environment for rail slot & classList/attribute verification
  type MockEl = {
    id: string;
    tagName: string;
    className: string;
    textContent: string;
    innerHTML: string;
    parentElement: MockEl | null;
    children: MockEl[];
    attrs: Map<string, string>;
    classes: Set<string>;
    classList: {
      add: (...c: string[]) => void;
      remove: (...c: string[]) => void;
      toggle: (c: string, force?: boolean) => boolean;
      contains: (c: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    appendChild: (child: MockEl) => MockEl;
    remove: () => void;
    querySelector: (sel: string) => MockEl | null;
    querySelectorAll: (sel: string) => MockEl[];
    addEventListener: () => void;
    removeEventListener: () => void;
  };

  const makeEl = (tagName: string, id = '', initialClasses: string[] = []): MockEl => {
    const classes = new Set<string>(initialClasses);
    const attrs = new Map<string, string>();
    const el: MockEl = {
      id,
      tagName,
      className: initialClasses.join(' '),
      textContent: '',
      innerHTML: '',
      parentElement: null,
      children: [],
      attrs,
      classes,
      classList: {
        add: (...cs: string[]) => {
          for (const c of cs) classes.add(c);
          el.className = Array.from(classes).join(' ');
        },
        remove: (...cs: string[]) => {
          for (const c of cs) classes.delete(c);
          el.className = Array.from(classes).join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const next = force === undefined ? !classes.has(c) : force;
          if (next) classes.add(c);
          else classes.delete(c);
          el.className = Array.from(classes).join(' ');
          return next;
        },
        contains: (c: string) => classes.has(c),
      },
      setAttribute: (k, v) => {
        attrs.set(k, v);
      },
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild: (child) => {
        if (child.parentElement) {
          child.parentElement.children = child.parentElement.children.filter((x) => x !== child);
        }
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      remove: () => {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((x) => x !== el);
          el.parentElement = null;
        }
      },
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel === '.anke-rail-btn') return el.children.filter((c) => c.classes.has('anke-rail-btn'));
        return [];
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    return el;
  };

  const rail = makeEl('ASIDE', 'anke-right-shortcut-sidebar', ['anke-magic-rail']);
  const slot = makeEl('DIV', 'anke-magic-rail-drawer-slot');
  const modPanel = makeEl('DIV', 'anke-magic-rail-modifier');
  const modBadge = makeEl('SPAN', 'anke-magic-rail-mod-badge');
  const modContext = makeEl('SPAN', 'anke-magic-rail-mod-context');
  const modList = makeEl('DIV', 'anke-magic-rail-mod-list');
  const titleEl = makeEl('SPAN', 'anke-magic-rail-title');
  const reportBanner = makeEl('DIV', 'anke-magic-rail-report-banner', ['is-hidden']);
  const reportName = makeEl('SPAN', 'anke-magic-rail-report-name');
  const reportActionsEl = makeEl('DIV', 'anke-magic-rail-report-actions', ['is-hidden']);
  const btnF5 = makeEl('BUTTON', 'btn-f5', ['anke-rail-btn']);
  btnF5.setAttribute('data-rail-key', 'F5');
  const btnF8 = makeEl('BUTTON', 'btn-f8', ['anke-rail-btn']);
  btnF8.setAttribute('data-rail-key', 'F8');
  rail.appendChild(btnF5);
  rail.appendChild(btnF8);

  const byId = new Map<string, MockEl>([
    ['anke-right-shortcut-sidebar', rail],
    ['anke-magic-rail-drawer-slot', slot],
    ['anke-magic-rail-modifier', modPanel],
    ['anke-magic-rail-mod-badge', modBadge],
    ['anke-magic-rail-mod-context', modContext],
    ['anke-magic-rail-mod-list', modList],
    ['anke-magic-rail-title', titleEl],
    ['anke-magic-rail-report-banner', reportBanner],
    ['anke-magic-rail-report-name', reportName],
    ['anke-magic-rail-report-actions', reportActionsEl],
  ]);

  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: (tag: string) => makeEl(tag.toUpperCase()),
  };

  try {
    // State A: Gateway minimal
    setAnkeMagicRailState({ screenKind: 'gateway', screenTitle: 'GATEWAY' });
    assert.equal(rail.getAttribute('data-rail-state'), 'gateway');
    assert.equal(titleEl.textContent, 'GATEWAY');
    assert.equal(reportBanner.classList.contains('is-hidden'), true);

    // State C: Active Voucher F5 standout
    setAnkeMagicRailState({ screenKind: 'voucher', activeKey: 'F5', screenTitle: 'F5 : Payment' });
    assert.equal(rail.getAttribute('data-rail-state'), 'voucher');
    assert.equal(btnF5.classList.contains('is-rail-active'), true);
    assert.equal(btnF8.classList.contains('is-rail-active'), false);

    // State C: Active Report + report actions in rail
    setAnkeMagicRailReportActions('Balance Sheet', [
      { id: 'bs-cmp', shortcut: 'Alt+C', label: 'Compare' },
    ]);
    assert.equal(rail.getAttribute('data-rail-state'), 'report');
    assert.equal(reportBanner.classList.contains('is-hidden'), false);
    assert.equal(reportName.textContent, 'Balance Sheet');
    assert.equal(reportActionsEl.children.length, 1);

    // State B: Modifier hold overlay
    setAnkeMagicRailModifier('alt');
    assert.equal(rail.getAttribute('data-rail-modifier'), 'alt');
    assert.equal(modBadge.textContent, 'ALT SHORTCUTS');
    assert.ok(modList.children.length >= 4);
    setAnkeMagicRailModifier('none');
    assert.equal(rail.getAttribute('data-rail-modifier'), 'none');

    // State D: In-rail frosted blur drawer
    const overlay = makeEl('DIV');
    const unmount = mountAnkeMagicRailDrawer(overlay as unknown as HTMLElement);
    assert.equal(slot.children.length, 1);
    assert.equal(overlay.classList.contains('anke-in-rail-overlay'), true);
    assert.equal(rail.classList.contains('is-drawer-open'), true);
    assert.equal(syncAnkeMagicRailDrawerState(), true);

    unmount();
    assert.equal(slot.children.length, 0);
    assert.equal(rail.classList.contains('is-drawer-open'), false);
    assert.equal(syncAnkeMagicRailDrawerState(), false);
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  }
});

test('Anke Magic Right Rail: auto-resets Alt/Ctrl overlay on blur, visibilitychange, focus, and Alt+Tab', () => {
  const attrs = new Map<string, string>();
  const modAttrs = new Map<string, string>();
  const makeEl = (attrMap: Map<string, string>) => ({
    children: [] as unknown[],
    innerHTML: '',
    textContent: '',
    classList: {
      contains: () => false,
      toggle: () => false,
      add: () => {},
      remove: () => {},
    },
    setAttribute(k: string, v: string) { attrMap.set(k, v); },
    getAttribute(k: string) { return attrMap.get(k) ?? null; },
    querySelectorAll: () => [],
    appendChild() {},
  });

  const rail = makeEl(attrs);
  const modPanel = makeEl(modAttrs);
  const modBadge = makeEl(new Map());
  const modContext = makeEl(new Map());
  const modList = makeEl(new Map());
  const slot = makeEl(new Map());

  const byId = new Map<string, unknown>([
    ['anke-right-shortcut-sidebar', rail],
    ['anke-magic-rail-modifier', modPanel],
    ['anke-magic-rail-mod-badge', modBadge],
    ['anke-magic-rail-mod-context', modContext],
    ['anke-magic-rail-mod-list', modList],
    ['anke-magic-rail-drawer-slot', slot],
  ]);

  const winListeners = new Map<string, Set<(ev?: unknown) => void>>();
  const docListeners = new Map<string, Set<(ev?: unknown) => void>>();

  const addL = (map: Map<string, Set<(ev?: unknown) => void>>, type: string, fn: (ev?: unknown) => void) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type)!.add(fn);
  };
  const remL = (map: Map<string, Set<(ev?: unknown) => void>>, type: string, fn: (ev?: unknown) => void) => {
    map.get(type)?.delete(fn);
  };
  const emit = (map: Map<string, Set<(ev?: unknown) => void>>, type: string, ev?: unknown) => {
    for (const fn of map.get(type) ?? []) fn(ev);
  };

  const prevWin = (globalThis as Record<string, unknown>).window;
  const prevDoc = (globalThis as Record<string, unknown>).document;

  (globalThis as Record<string, unknown>).window = {
    addEventListener: (t: string, fn: (ev?: unknown) => void) => addL(winListeners, t, fn),
    removeEventListener: (t: string, fn: (ev?: unknown) => void) => remL(winListeners, t, fn),
  };
  (globalThis as Record<string, unknown>).document = {
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: () => ({ ...makeEl(new Map()), addEventListener: () => {} }),
    addEventListener: (t: string, fn: (ev?: unknown) => void) => addL(docListeners, t, fn),
    removeEventListener: (t: string, fn: (ev?: unknown) => void) => remL(docListeners, t, fn),
  };

  const ctrl = initAnkeMagicRailController();
  try {
    // 1. Hold Alt -> State B activates; window blur -> resets cleanly
    emit(winListeners, 'keydown', { key: 'Alt', altKey: true, ctrlKey: false, metaKey: false });
    assert.equal(attrs.get('data-rail-modifier'), 'alt');
    assert.equal(modAttrs.get('aria-hidden'), 'false');

    emit(winListeners, 'blur');
    assert.equal(attrs.get('data-rail-modifier'), 'none');
    assert.equal(modAttrs.get('aria-hidden'), 'true');

    // 2. Hold Ctrl -> document visibilitychange -> resets cleanly
    emit(winListeners, 'keydown', { key: 'Control', altKey: false, ctrlKey: true, metaKey: false });
    assert.equal(attrs.get('data-rail-modifier'), 'ctrl');

    emit(docListeners, 'visibilitychange');
    assert.equal(attrs.get('data-rail-modifier'), 'none');
    assert.equal(modAttrs.get('aria-hidden'), 'true');

    // 3. Alt+Tab keydown sequence -> immediately resets without getting stuck
    emit(winListeners, 'keydown', { key: 'Alt', altKey: true, ctrlKey: false, metaKey: false });
    assert.equal(attrs.get('data-rail-modifier'), 'alt');
    emit(winListeners, 'keydown', { key: 'Tab', altKey: true, ctrlKey: false, metaKey: false });
    assert.equal(attrs.get('data-rail-modifier'), 'none');

    // 4. Direct resetRailModifierState() recovers even if DOM drifted
    attrs.set('data-rail-modifier', 'alt');
    modAttrs.set('aria-hidden', 'false');
    resetRailModifierState();
    assert.equal(attrs.get('data-rail-modifier'), 'none');
    assert.equal(modAttrs.get('aria-hidden'), 'true');
  } finally {
    ctrl.destroy();
    if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  }
});

test('Anke Magic Right Rail: self-injects <style id="anke-magic-rail-styles"> into document.head with all 4 states', () => {
  const headChildren: Array<{ id: string; textContent: string }> = [];
  const head = {
    get lastElementChild() {
      return headChildren[headChildren.length - 1] ?? null;
    },
    appendChild(el: { id: string; textContent: string }) {
      const idx = headChildren.indexOf(el);
      if (idx >= 0) headChildren.splice(idx, 1);
      headChildren.push(el);
      return el;
    },
  };

  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    head,
    getElementById: (id: string) => headChildren.find((c) => c.id === id) ?? null,
    createElement: () => ({ id: '', textContent: '' }),
  };

  try {
    const styleEl = ensureAnkeMagicRailStyles();
    assert.ok(styleEl, 'Should create and inject <style id="anke-magic-rail-styles">');
    assert.equal(styleEl!.id, ANKE_MAGIC_RAIL_STYLE_ID);
    assert.equal(headChildren.length, 1);
    assert.match(styleEl!.textContent || '', /width:\s*calc\(100vw - 260px\)\s*!important/);
    assert.match(styleEl!.textContent || '', /data-rail-state="gateway"/);
    assert.match(styleEl!.textContent || '', /data-rail-modifier="alt"/);
    assert.match(styleEl!.textContent || '', /data-rail-state="voucher"/);
    assert.match(styleEl!.textContent || '', /filter:\s*blur\(3px\)\s*!important/);
    assert.match(styleEl!.textContent || '', /opacity:\s*0\.3\s*!important/);

    // Simulate Tailwind CDN appending a style tag after ours -> re-calling keeps ours last
    head.appendChild({ id: 'tailwind-cdn-runtime', textContent: '' });
    assert.equal(head.lastElementChild?.id, 'tailwind-cdn-runtime');
    ensureAnkeMagicRailStyles();
    assert.equal(head.lastElementChild?.id, ANKE_MAGIC_RAIL_STYLE_ID);
    assert.equal(headChildren.length, 2);
  } finally {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  }
});

test('Anke Magic Right Rail: applies direct inline styles across all 4 states without relying on utility classes', () => {
  type StyleMockEl = {
    id: string;
    style: Record<string, string>;
    attrs: Map<string, string>;
    classes: Set<string>;
    children: StyleMockEl[];
    parentElement: StyleMockEl | null;
    listeners: Map<string, Array<(ev?: unknown) => void>>;
    innerHTML: string;
    textContent: string;
    classList: {
      add: (...cls: string[]) => void;
      remove: (...cls: string[]) => void;
      contains: (cls: string) => boolean;
      toggle: (cls: string, force?: boolean) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    appendChild: (child: StyleMockEl) => StyleMockEl;
    remove: () => void;
    querySelector: () => null;
    querySelectorAll: (sel: string) => StyleMockEl[];
    addEventListener: (type: string, fn: (ev?: unknown) => void) => void;
    emit: (type: string) => void;
  };

  const makeStyledEl = (id = '', initialClasses: string[] = []): StyleMockEl => {
    const classes = new Set(initialClasses);
    const attrs = new Map<string, string>();
    const listeners = new Map<string, Array<(ev?: unknown) => void>>();
    const el: StyleMockEl = {
      id,
      style: {},
      attrs,
      classes,
      children: [],
      parentElement: null,
      listeners,
      innerHTML: '',
      textContent: '',
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (cls) => classes.has(cls),
        toggle: (cls, force) => {
          const next = force !== undefined ? force : !classes.has(cls);
          if (next) classes.add(cls);
          else classes.delete(cls);
          return next;
        },
      },
      setAttribute: (k, v) => { attrs.set(k, v); },
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild: (child) => {
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      remove: () => {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        return el.children.filter((c) => c.classes.has(cls));
      },
      addEventListener: (type, fn) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      emit: (type) => {
        for (const fn of listeners.get(type) ?? []) fn();
      },
    };
    return el;
  };

  const split = makeStyledEl('anke-workspace-split');
  const stage = makeStyledEl('anke-main-stage');
  const rail = makeStyledEl('anke-right-shortcut-sidebar', ['anke-magic-rail']);
  const basePanel = makeStyledEl('anke-magic-rail-base');
  const modPanel = makeStyledEl('anke-magic-rail-modifier');
  const modBadge = makeStyledEl('anke-magic-rail-mod-badge');
  const modContext = makeStyledEl('anke-magic-rail-mod-context');
  const modList = makeStyledEl('anke-magic-rail-mod-list');
  const slot = makeStyledEl('anke-magic-rail-drawer-slot');
  const titleEl = makeStyledEl('anke-magic-rail-title');
  const reportBanner = makeStyledEl('anke-magic-rail-report-banner', ['is-hidden']);
  const reportName = makeStyledEl('anke-magic-rail-report-name');
  const reportActionsEl = makeStyledEl('anke-magic-rail-report-actions', ['is-hidden']);

  const btnF3 = makeStyledEl('btn-f3', ['anke-rail-btn']);
  btnF3.setAttribute('data-rail-role', 'gateway-primary');
  btnF3.setAttribute('data-rail-key', 'F3');
  const btnF5 = makeStyledEl('btn-f5', ['anke-rail-btn']);
  btnF5.setAttribute('data-rail-role', 'voucher');
  btnF5.setAttribute('data-rail-key', 'F5');
  const btnF8 = makeStyledEl('btn-f8', ['anke-rail-btn']);
  btnF8.setAttribute('data-rail-role', 'voucher');
  btnF8.setAttribute('data-rail-key', 'F8');
  const btnF12 = makeStyledEl('btn-f12', ['anke-rail-btn']);
  btnF12.setAttribute('data-rail-role', 'gateway-peek');
  btnF12.setAttribute('data-rail-key', 'F12');
  const divider = makeStyledEl('div-1', ['anke-rail-divider']);
  const footer = makeStyledEl('foot-1', ['anke-magic-rail-footer']);

  rail.appendChild(btnF3);
  rail.appendChild(btnF5);
  rail.appendChild(btnF8);
  rail.appendChild(btnF12);
  rail.appendChild(divider);
  rail.appendChild(footer);

  const byId = new Map<string, StyleMockEl>([
    ['anke-workspace-split', split],
    ['anke-main-stage', stage],
    ['anke-right-shortcut-sidebar', rail],
    ['anke-magic-rail-base', basePanel],
    ['anke-magic-rail-modifier', modPanel],
    ['anke-magic-rail-mod-badge', modBadge],
    ['anke-magic-rail-mod-context', modContext],
    ['anke-magic-rail-mod-list', modList],
    ['anke-magic-rail-drawer-slot', slot],
    ['anke-magic-rail-title', titleEl],
    ['anke-magic-rail-report-banner', reportBanner],
    ['anke-magic-rail-report-name', reportName],
    ['anke-magic-rail-report-actions', reportActionsEl],
  ]);

  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: () => makeStyledEl(),
  };

  try {
    // State A: Gateway -> ONLY F3 full-width & F12 fixed right-edge peek; rest display:none
    setAnkeMagicRailState({ screenKind: 'gateway', screenTitle: 'GATEWAY' });
    assert.equal(rail.style.width, '260px');
    assert.equal(stage.style.width, 'calc(100vw - 260px)');
    assert.equal(btnF3.style.display, 'flex');
    assert.equal(btnF12.style.display, 'flex');
    assert.equal(btnF12.style.position, 'fixed');
    assert.equal(btnF12.style.right, '0');
    assert.equal(btnF5.style.display, 'none');
    assert.equal(btnF8.style.display, 'none');
    assert.equal(divider.style.display, 'none');
    assert.equal(footer.style.display, 'none');
    assert.equal(modPanel.style.display, 'none');

    // Hover F12 expands smoothly from 64px to 176px
    btnF12.emit('mouseenter');
    assert.equal(btnF12.style.width, '176px');
    btnF12.emit('mouseleave');
    assert.equal(btnF12.style.width, '64px');

    // State C: Active Voucher F5 stands out (#800000 / #FDFBF7 / 4px solid #D4AF37); F8 peeks
    setAnkeMagicRailState({ screenKind: 'voucher', activeKey: 'F5', screenTitle: 'F5 : Payment' });
    assert.equal(btnF5.style.display, 'flex');
    assert.equal(btnF5.style.background, '#800000');
    assert.equal(btnF5.style.color, '#FDFBF7');
    assert.equal(btnF5.style.borderLeft, '4px solid #D4AF37');
    assert.equal(btnF8.style.display, 'flex');
    assert.equal(btnF8.style.transform, 'translateX(calc(100% - 68px))');
    btnF8.emit('mouseenter');
    assert.equal(btnF8.style.transform, 'translateX(0)');
    assert.equal(btnF8.style.background, '#800000');
    btnF8.emit('mouseleave');
    assert.equal(btnF8.style.transform, 'translateX(calc(100% - 68px))');

    // State B: Modifier hold -> display:flex while held, display:none on release
    setAnkeMagicRailModifier('alt');
    assert.equal(modPanel.style.display, 'flex');
    assert.equal(basePanel.style.opacity, '0');
    resetRailModifierState();
    assert.equal(modPanel.style.display, 'none');
    assert.equal(basePanel.style.opacity, '1');

    // State D: In-Rail Frosted Blur Drawer -> blur(3px), opacity:0.3, pointerEvents:none
    const drawer = makeStyledEl('list-of-ledgers');
    const unmount = mountAnkeMagicRailDrawer(drawer as unknown as HTMLElement);
    assert.equal(slot.style.display, 'flex');
    assert.equal(basePanel.style.filter, 'blur(3px)');
    assert.equal(basePanel.style.opacity, '0.3');
    assert.equal(basePanel.style.pointerEvents, 'none');

    unmount();
    assert.equal(slot.style.display, 'none');
    assert.equal(basePanel.style.filter, 'none');
    assert.equal(basePanel.style.opacity, '1');
    assert.equal(basePanel.style.pointerEvents, 'auto');
  } finally {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  }
});



