import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register CSS stub hook so modules importing anke-ui-kit (which imports anke-theme.css) run under Node tsx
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

// Polyfill localStorage for Node.js vault tests
const lsStore = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => (lsStore.has(key) ? lsStore.get(key)! : null),
    setItem: (key: string, val: string) => {
      lsStore.set(key, String(val));
    },
    removeItem: (key: string) => {
      lsStore.delete(key);
    },
    clear: () => lsStore.clear(),
    key: (i: number) => Array.from(lsStore.keys())[i] ?? null,
    get length() {
      return lsStore.size;
    },
  },
});

const vaultMod = await import('../core/anke-vault-engine');
const engineMod = await import('../core/anke-accounting-engine');
const govMod = await import('./governance-maker-checker-and-editlog');
const coaMod = await import('./chart-of-accounts');

const { AnkeVaultEngine, ANKE_VAULT_SCHEMA_VERSION } = vaultMod;
const { AnkeAccountingEngine } = engineMod;
const { loadTamperProofEditLog, verifyEditLogHashChain } = govMod;
const {
  STANDARD_INDIAN_ACCOUNT_GROUPS,
  wouldCreateGroupCycle,
  computeOpeningBalanceSummary,
  renderOpeningBalanceDifferenceBannerHtml,
  buildFlattenedChartOfAccountsRows,
  initializeDefaultChartOfAccounts,
  loadChartOfAccountsData,
  createOrAlterAccountGroup,
  deleteAccountGroup,
  renderCoaSearchDrawerHtml,
  renderCoaGroupFormHtml,
  renderChartOfAccountsShellHtml,
} = coaMod;

const PASS = 'AnkeCoaTestPass#2026';

test('initializeDefaultChartOfAccounts seeds exact 28 Indian accounting groups (15 Primary + 13 Sub-Groups) idempotently & syncs Map index', async () => {
  lsStore.clear();
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_68001';

  const first = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  assert.equal(STANDARD_INDIAN_ACCOUNT_GROUPS.length, 28);
  assert.equal(first.groups.length, 28);
  assert.equal(first.seededCount, 28);
  assert.equal(first.alreadyInitialized, false);

  const primaries = first.groups.filter((g) => g.parentGroupId === null);
  const subGroups = first.groups.filter((g) => g.parentGroupId !== null);
  assert.equal(primaries.length, 15);
  assert.equal(subGroups.length, 13);
  assert.ok(first.groups.every((g) => g.isSystemDefault === true));

  // Verify exact parent assignments per Rule 68
  const byName = new Map(first.groups.map((g) => [g.name, g]));
  assert.equal(byName.get('Reserves & Surplus')?.parentGroupId, byName.get('Capital Account')?.id);
  for (const name of [
    'Bank Accounts',
    'Bank OD A/c',
    'Cash-in-Hand',
    'Deposits (Asset)',
    'Loans & Advances (Asset)',
    'Stock-in-Hand',
    'Sundry Debtors',
  ]) {
    assert.equal(byName.get(name)?.parentGroupId, byName.get('Current Assets')?.id);
    assert.equal(byName.get(name)?.nature, 'ASSETS');
  }
  for (const name of ['Sundry Creditors', 'Duties & Taxes', 'Provisions']) {
    assert.equal(byName.get(name)?.parentGroupId, byName.get('Current Liabilities')?.id);
    assert.equal(byName.get(name)?.nature, 'LIABILITIES');
  }
  for (const name of ['Secured Loans', 'Unsecured Loans']) {
    assert.equal(byName.get(name)?.parentGroupId, byName.get('Loans (Liability)')?.id);
    assert.equal(byName.get(name)?.nature, 'LIABILITIES');
  }

  // Trading / Gross Profit flags
  assert.equal(byName.get('Sales Accounts')?.affectsGrossProfit, true);
  assert.equal(byName.get('Purchase Accounts')?.affectsGrossProfit, true);
  assert.equal(byName.get('Direct Incomes')?.affectsGrossProfit, true);
  assert.equal(byName.get('Direct Expenses')?.affectsGrossProfit, true);
  assert.equal(byName.get('Indirect Expenses')?.affectsGrossProfit, false);

  // Verify O(1) Map index sync in AnkeAccountingEngine (Rule 92)
  assert.equal(engine.getStats().groupCount, 28);
  assert.equal(engine.getGroupByName('Sundry Debtors')?.id, 'GRP_SUNDRY_DEBTORS');
  assert.equal(engine.getGroupById('GRP_CASH_IN_HAND')?.name, 'Cash-in-Hand');
  assert.equal(engine.getChildGroups('GRP_CURRENT_ASSETS').length, 7);

  // Idempotent re-initialization preserves data and does not duplicate
  const second = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });
  assert.equal(second.seededCount, 0);
  assert.equal(second.alreadyInitialized, true);
  assert.equal(second.groups.length, 28);
});

test('createOrAlterAccountGroup & deleteAccountGroup enforce hierarchy cycle prevention, system group lock, ledger guard, role permissions & edit log', async () => {
  lsStore.clear();
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_68002';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  // JuniorTrainee cannot alter masters (Rule 32)
  const blockedRole = await createOrAlterAccountGroup(
    companyId,
    { name: 'Unauthorized Group', parentGroupId: 'GRP_SUNDRY_DEBTORS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'JuniorTrainee' }
  );
  assert.equal(blockedRole.success, false);

  // Owner creates custom sub-group under Sundry Debtors
  const created1 = await createOrAlterAccountGroup(
    companyId,
    { name: 'Export Debtors', alias: 'EXP-DR', parentGroupId: 'GRP_SUNDRY_DEBTORS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner', userName: 'Ananya' }
  );
  assert.equal(created1.success, true);
  assert.ok(created1.group);
  assert.equal(created1.group.nature, 'ASSETS');
  assert.equal(created1.group.affectsGrossProfit, false);
  assert.equal(created1.group.isSystemDefault, false);
  assert.equal(engine.getStats().groupCount, 29);
  assert.equal(engine.getGroupByName('Export Debtors')?.id, created1.group.id);

  // Duplicate name blocked (case-insensitive)
  const dup = await createOrAlterAccountGroup(
    companyId,
    { name: '  export   debtors ', parentGroupId: 'GRP_CURRENT_ASSETS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(dup.success, false);

  // Create grandchild sub-group under Export Debtors
  const created2 = await createOrAlterAccountGroup(
    companyId,
    { name: 'EU Export Debtors', parentGroupId: created1.group.id },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(created2.success, true);
  assert.ok(created2.group);
  assert.equal(engine.getStats().groupCount, 30);

  // Circular hierarchy check: cannot move Export Debtors under itself or its grandchild EU Export Debtors
  assert.equal(wouldCreateGroupCycle(created2.groups!, created1.group.id, created1.group.id), true);
  assert.equal(wouldCreateGroupCycle(created2.groups!, created1.group.id, created2.group.id), true);
  const cyclicAlter = await createOrAlterAccountGroup(
    companyId,
    { id: created1.group.id, name: 'Export Debtors', parentGroupId: created2.group.id },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(cyclicAlter.success, false);
  assert.match(cyclicAlter.error || '', /Circular/i);

  // System default group cannot be reparented or deleted (Rule 11)
  const reparentSys = await createOrAlterAccountGroup(
    companyId,
    { id: 'GRP_SUNDRY_DEBTORS', name: 'Sundry Debtors', parentGroupId: 'GRP_FIXED_ASSETS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(reparentSys.success, false);

  const deleteSys = await deleteAccountGroup(companyId, 'GRP_CASH_IN_HAND', {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(deleteSys.success, false);
  assert.match(deleteSys.error || '', /System default/i);

  // Cannot delete custom group while child sub-group exists
  const deleteParentWithChild = await deleteAccountGroup(companyId, created1.group.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(deleteParentWithChild.success, false);
  assert.match(deleteParentWithChild.error || '', /child sub-groups/i);

  // Attach a ledger to EU Export Debtors and verify deletion is blocked (Rule 11)
  const masters = await vault.loadVaultPartition<Record<string, unknown>>(companyId, 'masters', {
    passphraseOrCompanyKey: PASS,
  });
  await vault.saveVaultPartition(
    companyId,
    'masters',
    {
      ...masters,
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      ledgers: [
        {
          id: 'LED_EU_01',
          name: 'Berlin Solar GmbH',
          group: 'EU Export Debtors',
          groupId: created2.group.id,
          openingBalance: 45000,
          openingType: 'Dr',
        },
      ],
    },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  const deleteWithLedger = await deleteAccountGroup(companyId, created2.group.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(deleteWithLedger.success, false);
  assert.match(deleteWithLedger.error || '', /ledgers belong/i);

  // Remove linked ledger and delete unused custom child cleanly
  const mastersAfter = await vault.loadVaultPartition<Record<string, unknown>>(companyId, 'masters', {
    passphraseOrCompanyKey: PASS,
  });
  await vault.saveVaultPartition(
    companyId,
    'masters',
    { ...mastersAfter, ledgers: [] },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  const deletedLeaf = await deleteAccountGroup(companyId, created2.group.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(deletedLeaf.success, true);
  assert.equal(engine.getStats().groupCount, 29);
  assert.equal(engine.getGroupById(created2.group.id), null);

  // Verify tamper-proof hash-chained edit log captured CREATE + CREATE + DELETE
  const logs = await loadTamperProofEditLog(companyId, { vault, passphraseOrCompanyKey: PASS });
  assert.equal(logs.length, 3);
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
  assert.equal(chain.chainedEntries, 3);
});

test('computeOpeningBalanceSummary & renderOpeningBalanceDifferenceBannerHtml enforce 1-paisa precision (Rule 69)', () => {
  const groups = STANDARD_INDIAN_ACCOUNT_GROUPS.map((g) => ({
    ...g,
    isSystemDefault: true,
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z',
  }));

  // 1. Tallied Opening Balances -> no banner
  const balanced = computeOpeningBalanceSummary(
    [
      { id: 'L1', name: 'Cash', group: 'Cash-in-Hand', openingBalance: 125000.5, openingType: 'Dr' },
      { id: 'L2', name: 'HDFC Bank', group: 'Bank Accounts', openingBalance: 74999.5, openingType: 'Dr' },
      { id: 'L3', name: 'Proprietor Capital', group: 'Capital Account', openingBalance: 200000, openingType: 'Cr' },
    ],
    groups
  );
  assert.equal(balanced.totalOpeningDebit, 200000);
  assert.equal(balanced.totalOpeningCredit, 200000);
  assert.equal(balanced.differenceAmount, 0);
  assert.equal(balanced.hasDifference, false);
  assert.equal(balanced.differenceSide, 'BALANCED');
  assert.equal(balanced.balancingSide, 'BALANCED');
  assert.equal(renderOpeningBalanceDifferenceBannerHtml(balanced), '');

  // 2. Exact 1-paisa Dr excess -> prominent Maroon banner
  const onePaisaDiff = computeOpeningBalanceSummary(
    [
      { id: 'L1', name: 'Cash', group: 'Cash-in-Hand', openingBalance: 1000.01, openingType: 'Dr' },
      { id: 'L2', name: 'Capital', group: 'Capital Account', openingBalance: 1000.0, openingType: 'Cr' },
    ],
    groups
  );
  assert.equal(onePaisaDiff.hasDifference, true);
  assert.equal(onePaisaDiff.differenceAmount, 0.01);
  assert.equal(onePaisaDiff.differencePaise, 1);
  assert.equal(onePaisaDiff.differenceSide, 'Dr');
  assert.equal(onePaisaDiff.balancingSide, 'Cr');
  assert.equal(onePaisaDiff.bannerText, 'Difference in Opening Balances: ₹ 0.01 Dr');
  const bannerHtml = renderOpeningBalanceDifferenceBannerHtml(onePaisaDiff, 'Inspect Ledgers');
  assert.match(bannerHtml, /class="anke-coa-diff-banner"/);
  assert.match(bannerHtml, /role="alert"/);
  assert.match(bannerHtml, /Difference in Opening Balances: ₹ 0\.01 Dr/);
  assert.match(bannerHtml, /Requires ₹ 0\.01 Cr to balance/);

  // 3. Cr excess with inferred side from group nature & negative balance flip
  const crExcess = computeOpeningBalanceSummary(
    [
      { id: 'L1', name: 'Creditor A', group: 'Sundry Creditors', openingBalance: 50000 }, // Cr inferred from LIABILITIES
      { id: 'L2', name: 'Bank OD', group: 'Bank Accounts', openingBalance: -12000, openingType: 'Dr' }, // Flips to Cr
      { id: 'L3', name: 'Debtor B', group: 'Sundry Debtors', openingBalance: 20000 }, // Dr inferred from ASSETS
    ],
    groups
  );
  assert.equal(crExcess.totalOpeningDebit, 20000);
  assert.equal(crExcess.totalOpeningCredit, 62000);
  assert.equal(crExcess.hasDifference, true);
  assert.equal(crExcess.differenceAmount, 42000);
  assert.equal(crExcess.differenceSide, 'Cr');
  assert.equal(crExcess.balancingSide, 'Dr');
  assert.equal(crExcess.bannerText, 'Difference in Opening Balances: ₹ 42,000.00 Cr');
});

test('buildFlattenedChartOfAccountsRows aggregates subtree balances/counts and handles expand/collapse & XSS escaping', async () => {
  lsStore.clear();
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_68003';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  const masters = await vault.loadVaultPartition<Record<string, unknown>>(companyId, 'masters', {
    passphraseOrCompanyKey: PASS,
  });
  await vault.saveVaultPartition(
    companyId,
    'masters',
    {
      ...masters,
      ledgers: [
        { id: 'L_CASH', name: 'Petty Cash', group: 'Cash-in-Hand', openingBalance: 15000, openingType: 'Dr' },
        { id: 'L_DEB', name: 'Acme Traders', group: 'Sundry Debtors', openingBalance: 35000, openingType: 'Dr' },
        { id: 'L_CAP', name: 'Capital A/c', group: 'Capital Account', openingBalance: 40000, openingType: 'Cr' },
      ],
    },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  const data = await loadChartOfAccountsData(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  assert.equal(data.openingSummary.hasDifference, true);
  assert.equal(data.openingSummary.differenceAmount, 10000);
  assert.equal(data.openingSummary.differenceSide, 'Dr');

  // Collapsed: only 15 primary rows visible, with Current Assets rolling up Cash + Debtors = 50,000 Dr
  const collapsed = buildFlattenedChartOfAccountsRows(data.groups, data.ledgers, new Set());
  assert.equal(collapsed.length, 15);
  const currentAssetsRow = collapsed.find((r) => r.group.id === 'GRP_CURRENT_ASSETS');
  assert.ok(currentAssetsRow);
  assert.equal(currentAssetsRow.depth, 0);
  assert.equal(currentAssetsRow.hasChildren, true);
  assert.equal(currentAssetsRow.isExpanded, false);
  assert.equal(currentAssetsRow.subtreeLedgerCount, 2);
  assert.equal(currentAssetsRow.openingNetDr, 50000);

  // Expanded Current Assets: 15 + 7 = 22 rows, children at depth 1
  const expanded = buildFlattenedChartOfAccountsRows(
    data.groups,
    data.ledgers,
    new Set(['GRP_CURRENT_ASSETS'])
  );
  assert.equal(expanded.length, 22);
  const debtorsRow = expanded.find((r) => r.group.id === 'GRP_SUNDRY_DEBTORS');
  assert.ok(debtorsRow);
  assert.equal(debtorsRow.depth, 1);
  assert.equal(debtorsRow.directLedgerCount, 1);
  assert.equal(debtorsRow.openingNetDr, 35000);

  // XSS escaping across HTML renderers
  const xssPayload = '<img src=x onerror=alert(1)>';
  const shellHtml = renderChartOfAccountsShellHtml({
    companyId,
    companyName: xssPayload,
    groups: data.groups,
    openingSummary: data.openingSummary,
  });
  assert.ok(!shellHtml.includes('<img src=x'));
  assert.ok(shellHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(shellHtml.includes('Difference in Opening Balances: ₹ 10,000.00 Dr'));

  const searchHtml = renderCoaSearchDrawerHtml(xssPayload, data.groups);
  assert.ok(!searchHtml.includes('<img src=x'));

  const formHtml = renderCoaGroupFormHtml({
    mode: 'ALTER',
    editingGroup: { ...data.groups[0], name: xssPayload, alias: xssPayload },
    defaultParentId: 'GRP_CURRENT_ASSETS',
    groups: data.groups,
  });
  assert.ok(!formHtml.includes('<img src=x'));
});
