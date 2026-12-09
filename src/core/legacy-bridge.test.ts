import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

// Stub static CSS imports when running in Node test runner (tsx)
const regHooks = (Module as unknown as {
  registerHooks?: (hooks: {
    load?: (
      url: string,
      context: Record<string, unknown>,
      nextLoad: (u: string, c: Record<string, unknown>) => unknown
    ) => unknown;
  }) => void;
}).registerHooks;

if (typeof regHooks === 'function') {
  regHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default "";' };
      }
      return nextLoad(url, context);
    },
  });
}



test('F-series & modifier keyboard shortcuts map to all Prompts 1–40 modules', async () => {
  const { resolveShortcutToBridgeRoute } = await import('./legacy-bridge');

  // Plain F-series
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F1' }), 'SHORTCUT_GUIDE');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F3' }), 'company-switch');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F4' }), 'contra');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F5' }), 'payment');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F6' }), 'receipt');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F7' }), 'journal');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F8' }), 'sales');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F9' }), 'purchase');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F11' }), 'f11-features');

  // Alt + F-series & Alt+G
  assert.equal(resolveShortcutToBridgeRoute({ key: 'g', altKey: true }), 'GOTO_PALETTE');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'G', altKey: true }), 'GOTO_PALETTE');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F2', altKey: true }), 'period-switch');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F5', altKey: true }), 'debit-note');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F6', altKey: true }), 'credit-note');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F7', altKey: true }), 'stock-journal');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F8', altKey: true }), 'delivery-note');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F9', altKey: true }), 'receipt-note');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F10', altKey: true }), 'physical-stock');

  // Ctrl + F-series
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F7', ctrlKey: true }), 'physical-stock');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F8', ctrlKey: true }), 'sales-order');
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F9', ctrlKey: true }), 'purchase-order');

  // Non-mapped keys remain untouched
  assert.equal(resolveShortcutToBridgeRoute({ key: 'F2' }), null);
  assert.equal(resolveShortcutToBridgeRoute({ key: 'Escape' }), null);
  assert.equal(resolveShortcutToBridgeRoute({ key: 'Enter' }), null);
});

test('Gateway, Menubar, Hub Modal & Right-Sidebar actions resolve cleanly without breaking legacy actions', async () => {
  const { resolveMenuActionToBridgeRoute } = await import('./legacy-bridge');

  // Masters
  assert.equal(resolveMenuActionToBridgeRoute('chart-of-accounts'), 'chart-of-accounts');
  assert.equal(resolveMenuActionToBridgeRoute('ledgers'), 'ledgers');
  assert.equal(resolveMenuActionToBridgeRoute('stock-items'), 'stock-items');
  assert.equal(resolveMenuActionToBridgeRoute('godowns'), 'godowns');
  assert.equal(resolveMenuActionToBridgeRoute('price-lists'), 'price-lists');
  assert.equal(resolveMenuActionToBridgeRoute('bom-recipes'), 'bom-recipes');
  assert.equal(
    resolveMenuActionToBridgeRoute('numbering-costcenters-budgets'),
    'numbering-costcenters-budgets'
  );

  // Transactions, Registers & Banking
  assert.equal(resolveMenuActionToBridgeRoute('daybook'), 'daybook');
  assert.equal(resolveMenuActionToBridgeRoute('quotations'), 'quotations');
  assert.equal(resolveMenuActionToBridgeRoute('pending-orders'), 'pending-orders');
  assert.equal(resolveMenuActionToBridgeRoute('pending-challans'), 'pending-challans');
  assert.equal(resolveMenuActionToBridgeRoute('bank-reconciliation'), 'bank-reconciliation');
  assert.equal(resolveMenuActionToBridgeRoute('cheque-register'), 'cheque-register');
  assert.equal(resolveMenuActionToBridgeRoute('cash-bank-book'), 'cash-bank-book');
  assert.equal(resolveMenuActionToBridgeRoute('cash-flow'), 'cash-flow');

  // Financial Statements
  assert.equal(resolveMenuActionToBridgeRoute('trial-balance'), 'trial-balance');
  assert.equal(resolveMenuActionToBridgeRoute('profit-and-loss'), 'profit-loss');
  assert.equal(resolveMenuActionToBridgeRoute('balance-sheet'), 'balance-sheet');
  assert.equal(resolveMenuActionToBridgeRoute('ratio-analysis'), 'ratio-analysis');

  // Security, Governance & Utilities
  assert.equal(resolveMenuActionToBridgeRoute('security-roles-lock'), 'security-roles-lock');
  assert.equal(resolveMenuActionToBridgeRoute('maker-checker'), 'maker-checker');
  assert.equal(resolveMenuActionToBridgeRoute('edit-log'), 'edit-log');
  assert.equal(resolveMenuActionToBridgeRoute('bulk-import'), 'bulk-import');
  assert.equal(resolveMenuActionToBridgeRoute('duplicate-ledger-merge'), 'duplicate-ledger-merge');
  assert.equal(resolveMenuActionToBridgeRoute('backup-vault-manager'), 'backup-vault-manager');

  // Company & Period & Features
  assert.equal(resolveMenuActionToBridgeRoute('f11-features'), 'f11-features');
  assert.equal(resolveMenuActionToBridgeRoute('switch-company'), 'company-switch');
  assert.equal(resolveMenuActionToBridgeRoute('change-period'), 'period-switch');

  // Legacy actions owned by index.html auth/OAuth/vault shell must NOT be hijacked
  assert.equal(resolveMenuActionToBridgeRoute('shut-company'), null);
  assert.equal(resolveMenuActionToBridgeRoute('back-to-website'), null);
  assert.equal(resolveMenuActionToBridgeRoute('export-json'), null);
  assert.equal(resolveMenuActionToBridgeRoute('change-date'), null);
  assert.equal(resolveMenuActionToBridgeRoute('gst-computation'), null);
});

test('Alt+G Go-To Command Palette includes all Masters, Registers, Financial Statements & Utilities', async () => {
  const { DEFAULT_ANKE_GOTO_ITEMS } = await import('../ui/anke-ui-kit');
  const routes = new Set(DEFAULT_ANKE_GOTO_ITEMS.map((item) => item.route));

  const requiredRoutes = [
    // Masters
    'chart-of-accounts',
    'ledgers',
    'stock-items',
    'godowns',
    'price-lists',
    'bom-recipes',
    'numbering-costcenters-budgets',
    // Vouchers
    'contra',
    'payment',
    'receipt',
    'journal',
    'sales',
    'purchase',
    'credit-note',
    'debit-note',
    'stock-journal',
    'physical-stock',
    'sales-order',
    'purchase-order',
    'delivery-note',
    'receipt-note',
    // Registers & Banking
    'daybook',
    'quotations',
    'pending-orders',
    'pending-challans',
    'bank-reconciliation',
    'cheque-register',
    'cash-bank-book',
    // Financial Statements
    'trial-balance',
    'profit-loss',
    'balance-sheet',
    'ratio-analysis',
    // Security & Utilities
    'f11-features',
    'company-switch',
    'period-switch',
    'security-roles-lock',
    'maker-checker',
    'edit-log',
    'bulk-import',
    'duplicate-ledger-merge',
    'backup-vault-manager',
  ];

  for (const r of requiredRoutes) {
    assert.ok(routes.has(r), `Expected Alt+G Go-To palette to include route "${r}"`);
  }
});
