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

