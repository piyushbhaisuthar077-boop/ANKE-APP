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
const cmMod = await import('./company-manager');
const f11Mod = await import('./company-features-f11');
const coaMod = await import('./chart-of-accounts');
const lmMod = await import('./ledger-master');
const govMod = await import('./governance-maker-checker-and-editlog');
const ldiMod = await import('./ledger-directory-and-import');

const { AnkeVaultEngine, ANKE_VAULT_SCHEMA_VERSION } = vaultMod;
const { AnkeAccountingEngine } = engineMod;
const { computeGstinChecksumChar } = cmMod;
const { setCompanyFeatureConfigCache, clearCompanyFeatureConfigCache } = f11Mod;
const { initializeDefaultChartOfAccounts, createOrAlterAccountGroup } = coaMod;
const { saveLedgerMaster, loadAllLedgers } = lmMod;
const { loadTamperProofEditLog, verifyEditLogHashChain } = govMod;
const {
  DEFAULT_LEDGER_DIRECTORY_FILTERS,
  filterLedgerDirectoryRecords,
  renderLedgerDirectoryFilterDrawerHtml,
  renderLedgerDirectoryShellHtml,
  validateDuplicateLedgerMerge,
  consolidateOpeningBalances,
  executeDuplicateLedgerMerge,
  renderDuplicateLedgerMergeHtml,
  sanitizeImportedCell,
  parseBulkLedgerImportText,
  validateBulkImportRows,
  commitBulkLedgerImport,
  renderBulkImportWizardHtml,
} = ldiMod;

const PASS = 'AnkeLdiTestPass#2026';

function makeValidGstin(stateCode: string, pan: string, entity = '1'): string {
  const first14 = `${stateCode}${pan}${entity}Z`;
  const check = computeGstinChecksumChar(first14);
  assert.ok(check);
  return `${first14}${check}`;
}

test('filterLedgerDirectoryRecords filters by Account Group subtree, GST Registration Type, MSME status & fuzzy query', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_73001';

  setCompanyFeatureConfigCache(companyId, { enableGST: true, enableBillWiseDetails: true });
  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  const subRes = await createOrAlterAccountGroup(
    companyId,
    { name: 'Export Debtors', parentGroupId: 'GRP_SUNDRY_DEBTORS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.ok(subRes.group);

  await saveLedgerMaster(
    companyId,
    {
      name: 'Apex Solar Exports',
      alias: 'ASE',
      groupId: subRes.group.id,
      openingBalance: 45000,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: makeValidGstin('24', 'AABCA1234B'),
      msmeUdyamNo: 'UDYAM-GJ-01-0011223',
      msmeCategory: 'Micro',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );

  await saveLedgerMaster(
    companyId,
    {
      name: 'Kutch Packaging Traders',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 18000,
      openingType: 'Cr',
      gstRegistrationType: 'Composition',
      gstin: makeValidGstin('24', 'AABCK9876M'),
      msmeUdyamNo: 'UDYAM-GJ-02-0044556',
      msmeCategory: 'Small',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );

  await saveLedgerMaster(
    companyId,
    {
      name: 'Office Electricity Expense',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );

  const { groups, ledgers } = await loadAllLedgers(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  // Group subtree filter: Current Assets includes Sundry Debtors -> Export Debtors
  const byAssets = filterLedgerDirectoryRecords(ledgers, groups, { groupId: 'GRP_CURRENT_ASSETS' });
  assert.equal(byAssets.length, 1);
  assert.equal(byAssets[0].name, 'Apex Solar Exports');

  // GST registration filter
  const byComp = filterLedgerDirectoryRecords(ledgers, groups, { gstRegistrationType: 'Composition' });
  assert.equal(byComp.length, 1);
  assert.equal(byComp[0].name, 'Kutch Packaging Traders');

  // MSME filters
  assert.equal(filterLedgerDirectoryRecords(ledgers, groups, { msmeFilter: 'MSME_ONLY' }).length, 2);
  assert.equal(filterLedgerDirectoryRecords(ledgers, groups, { msmeFilter: 'Micro' }).length, 1);
  assert.equal(filterLedgerDirectoryRecords(ledgers, groups, { msmeFilter: 'NON_MSME' }).length, 1);

  // Fuzzy search by alias
  const byFuzzy = filterLedgerDirectoryRecords(ledgers, groups, { query: 'ASE' });
  assert.equal(byFuzzy.length, 1);
  assert.equal(byFuzzy[0].name, 'Apex Solar Exports');
});

test('executeDuplicateLedgerMerge atomically re-links multi-FY vouchers, line items & bill refs, consolidates openings, updates Map index & logs edit_log.anke', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_73002';

  setCompanyFeatureConfigCache(companyId, { enableGST: true, enableBillWiseDetails: true });

  const dupRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Mehta Steels (Dup)',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 12000.4,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: makeValidGstin('24', 'AABCM5544K'),
      mobile: '9825099887',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  const targetRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Mehta Steels Pvt Ltd',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 25000.6,
      openingType: 'Dr',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  const creditorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Steel Mills Vendor',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 10000,
      openingType: 'Cr',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );

  assert.ok(dupRes.ledger && targetRes.ledger && creditorRes.ledger);
  const { groups } = await loadAllLedgers(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  // Self-merge & incompatible nature blocked
  assert.equal(validateDuplicateLedgerMerge(dupRes.ledger, dupRes.ledger, groups).valid, false);
  const crossNature = validateDuplicateLedgerMerge(dupRes.ledger, creditorRes.ledger, groups);
  assert.equal(crossNature.valid, false);
  assert.match(crossNature.reason || '', /Incompatible group nature/i);

  // Opening balance consolidation exact 1-paisa precision
  const netOpp = consolidateOpeningBalances(
    { openingBalance: 100.25, openingType: 'Cr' },
    { openingBalance: 40.1, openingType: 'Dr' }
  );
  assert.equal(netOpp.openingBalance, 60.15);
  assert.equal(netOpp.openingType, 'Cr');

  // Seed historical vouchers across TWO FY partitions with entries, line items & Bill-by-Bill refs
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fy: '2025_26',
      vouchers: [
        {
          id: 'VCH_2526_01',
          type: 'SALES',
          voucherNo: 'INV/25-26/001',
          date: '2026-03-20',
          partyLedgerId: dupRes.ledger.id,
          partyName: dupRes.ledger.name,
          entries: [
            {
              ledgerId: dupRes.ledger.id,
              ledgerName: dupRes.ledger.name,
              side: 'Dr',
              amount: 15000,
              billAllocations: [
                {
                  refType: 'New Ref',
                  billName: 'INV/25-26/001',
                  amount: 15000,
                  ledgerId: dupRes.ledger.id,
                },
              ],
            },
            { ledgerId: 'LED_SAL', ledgerName: 'Sales Accounts', side: 'Cr', amount: 15000 },
          ],
          items: [
            { itemName: 'MS Beam', qty: 10, rate: 1500, ledgerId: dupRes.ledger.id },
          ],
        },
      ],
      updatedAt: '2026-03-20T10:00:00.000Z',
    },
    { fy: '2025_26', passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fy: '2026_27',
      vouchers: [
        {
          id: 'VCH_2627_01',
          type: 'RECEIPT',
          voucherNo: 'RCPT/26-27/001',
          date: '2026-04-05',
          partyLedgerId: dupRes.ledger.id,
          partyName: dupRes.ledger.name,
          entries: [
            { ledgerId: 'LED_BANK', ledgerName: 'HDFC Bank', side: 'Dr', amount: 5000 },
            {
              ledgerId: dupRes.ledger.id,
              ledgerName: dupRes.ledger.name,
              side: 'Cr',
              amount: 5000,
              billAllocations: [
                {
                  refType: 'Agst Ref',
                  billName: 'INV/25-26/001',
                  amount: 5000,
                  ledgerId: dupRes.ledger.id,
                },
              ],
            },
          ],
        },
      ],
      updatedAt: '2026-04-05T10:00:00.000Z',
    },
    { fy: '2026_27', passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // JuniorTrainee blocked (Rule 32)
  const denied = await executeDuplicateLedgerMerge(companyId, dupRes.ledger.id, targetRes.ledger.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'JuniorTrainee',
  });
  assert.equal(denied.success, false);

  // Owner executes atomic merge
  const merged = await executeDuplicateLedgerMerge(companyId, dupRes.ledger.id, targetRes.ledger.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
    userName: 'Piyush',
  });

  assert.equal(merged.success, true);
  assert.equal(merged.relinkedVouchersCount, 2);
  assert.equal(merged.relinkedEntriesCount, 2);
  assert.equal(merged.relinkedItemsCount, 1);
  assert.equal(merged.relinkedBillsCount, 2);
  assert.deepEqual(merged.updatedFyPartitions, ['2025_26', '2026_27']);
  assert.equal(merged.mergedTarget?.openingBalance, 37001); // 12000.40 + 25000.60
  assert.equal(merged.mergedTarget?.openingType, 'Dr');
  // Missing GSTIN & mobile inherited cleanly from duplicate source
  assert.equal(merged.mergedTarget?.gstin, dupRes.ledger.gstin);
  assert.equal(merged.mergedTarget?.mobile, '9825099887');

  // Verify duplicate removed from masters & engine Map index refreshed with combined closing balance:
  // Opening 37,001 Dr + Sales 15,000 Dr - Receipt 5,000 Cr = 47,001 Dr
  assert.equal(engine.getLedgerById(dupRes.ledger.id), null);
  assert.equal(engine.getLedgerById(targetRes.ledger.id)?.name, 'Mehta Steels Pvt Ltd');
  const closing = engine.getLedgerClosingBalance(targetRes.ledger.id);
  assert.equal(closing.amount, 47001);
  assert.equal(closing.side, 'Dr');

  // Verify decrypted FY partitions point strictly to target ledger ID & bill allocations
  const v2526 = await vault.loadVaultPartition<Record<string, unknown>>(companyId, 'vouchers', {
    fy: '2025_26',
    passphraseOrCompanyKey: PASS,
  });
  const salVch = (v2526?.vouchers as Array<Record<string, unknown>>)[0];
  assert.equal(salVch.partyLedgerId, targetRes.ledger.id);
  assert.equal(salVch.partyName, targetRes.ledger.name);
  const salEntries = salVch.entries as Array<Record<string, unknown>>;
  assert.equal(salEntries[0].ledgerId, targetRes.ledger.id);
  const salBills = salEntries[0].billAllocations as Array<Record<string, unknown>>;
  assert.equal(salBills[0].ledgerId, targetRes.ledger.id);

  // Verify tamper-proof SHA-256 edit_log.anke recorded the merge snapshot
  const logs = await loadTamperProofEditLog(companyId, { vault, passphraseOrCompanyKey: PASS });
  assert.equal(logs[logs.length - 1].entityType, 'LEDGER_MERGE');
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
});

test('Bulk CSV/Excel Import Wizard sanitizes XSS & formula injection (Rule 91), validates GSTIN (Rule 73), maps 28 groups & commits valid rows', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_73003';

  const { groups } = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  // Direct cell sanitization unit checks (Rule 91)
  assert.equal(sanitizeImportedCell('=HYPERLINK("http://evil","Click")', 'TEXT').wasSanitized, true);
  assert.ok(!sanitizeImportedCell('=SUM(A1:A5)', 'TEXT').value.startsWith('='));
  assert.ok(!sanitizeImportedCell('+CMD|\' /C calc\'!A0', 'TEXT').value.startsWith('+'));
  assert.ok(!sanitizeImportedCell('@SUM(1,2)', 'TEXT').value.startsWith('@'));
  assert.equal(sanitizeImportedCell('+91 9825012345', 'MOBILE').value, '+91 9825012345');
  assert.equal(sanitizeImportedCell('<script>alert(1)</script>Clean Party', 'TEXT').value, 'Clean Party');

  const validGstin = makeValidGstin('24', 'AABCS1429B');
  const invalidChecksumGstin = `${validGstin.slice(0, 14)}${validGstin[14] === '0' ? '1' : '0'}`;

  // Test CSV with quoted comma, XSS/formula injection row, valid GSTIN row, invalid GSTIN row, unknown group row & duplicate batch row
  const csvInput = [
    'Ledger Name,Under Group,Opening Balance,Dr/Cr,GSTIN,PAN,State,Mobile,Address',
    `=HYPERLINK("x") Surya Solar,Debtors,50000,Dr,${validGstin},,Gujarat,+91 9825011223,"Plot 14, GIDC, Ahmedabad"`,
    'Valid Bank Account,Bank,75000,Dr,,,,,SG Highway',
    `Bad GSTIN Party,Sundry Creditors,10000,Cr,${invalidChecksumGstin},,Gujarat,9879012345,Surat`,
    'Unknown Group Party,NonExistentGroup,5000,Dr,,,,,Rajkot',
    'Valid Bank Account,Bank Accounts,1000,Dr,,,,,Duplicate In Batch',
  ].join('\n');

  const parsed = parseBulkLedgerImportText(csvInput);
  assert.equal(parsed.length, 5);
  assert.ok(!parsed[0].name.startsWith('='));
  assert.equal(parsed[0].address, 'Plot 14, GIDC, Ahmedabad');
  assert.equal(parsed[0].mobile, '+91 9825011223');
  assert.ok(parsed[0].sanitizedWarnings.length > 0);

  const validated = validateBulkImportRows(parsed, { groups, existingLedgers: [] });
  assert.equal(validated.totalRows, 5);
  assert.equal(validated.validCount, 2);
  assert.equal(validated.flaggedCount, 3);
  assert.equal(validated.sanitizedCount, 1);

  assert.equal(validated.rows[0].status, 'VALID');
  assert.equal(validated.rows[0].matchedGroup?.id, 'GRP_SUNDRY_DEBTORS');
  assert.equal(validated.rows[0].draft?.pan, 'AABCS1429B');
  assert.equal(validated.rows[0].draft?.gstRegistrationType, 'Regular');

  assert.equal(validated.rows[1].status, 'VALID');
  assert.equal(validated.rows[1].matchedGroup?.id, 'GRP_BANK_ACCOUNTS');

  assert.equal(validated.rows[2].status, 'FLAGGED');
  assert.match(validated.rows[2].issues.join(' '), /checksum/i);

  assert.equal(validated.rows[3].status, 'FLAGGED');
  assert.match(validated.rows[3].issues.join(' '), /Unknown Account Group/i);

  assert.equal(validated.rows[4].status, 'FLAGGED');
  assert.match(validated.rows[4].issues.join(' '), /Duplicate ledger/i);

  // Also verify pasted tab-separated Excel rows
  const tsvInput = [
    'Ledger Name\tUnder Group\tOpening Balance\tDr/Cr\tGSTIN\tPAN\tState\tMobile\tAddress',
    'Excel Paste Supplier\tCreditors\t125000\tCr\t\tAABCE4455F\tMaharashtra\t9820011223\tMumbai',
  ].join('\n');
  const parsedTsv = parseBulkLedgerImportText(tsvInput);
  assert.equal(parsedTsv.length, 1);
  assert.equal(parsedTsv[0].name, 'Excel Paste Supplier');
  const valTsv = validateBulkImportRows(parsedTsv, { groups, existingLedgers: [] });
  assert.equal(valTsv.validCount, 1);
  assert.equal(valTsv.rows[0].matchedGroup?.id, 'GRP_SUNDRY_CREDITORS');
  assert.equal(valTsv.rows[0].draft?.stateCode, '27');

  // Commit valid CSV rows + valid TSV row into encrypted masters.anke
  const commitRes = await commitBulkLedgerImport(companyId, [...validated.rows, ...valTsv.rows], {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(commitRes.success, true);
  assert.equal(commitRes.importedCount, 3);
  assert.equal(commitRes.skippedCount, 3);
  assert.equal(engine.getStats().ledgerCount, 3);
  // Opening balances: 50,000 Dr + 75,000 Dr vs 125,000 Cr -> Balanced!
  assert.equal(commitRes.openingSummary?.hasDifference, false);
  assert.equal(commitRes.openingSummary?.totalOpeningDebit, 125000);
  assert.equal(commitRes.openingSummary?.totalOpeningCredit, 125000);

  // Verify edit_log.anke captured LEDGER_BULK_IMPORT
  const logs = await loadTamperProofEditLog(companyId, { vault, passphraseOrCompanyKey: PASS });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].entityType, 'LEDGER_BULK_IMPORT');
  assert.equal((await verifyEditLogHashChain(companyId, logs)).valid, true);

  // Verify XSS escaping across all three UI HTML renderers
  const xss = '<img src=x onerror=alert(1)>';
  assert.ok(
    !renderLedgerDirectoryShellHtml({
      companyId,
      companyName: xss,
      totalLedgers: 3,
      filteredCount: 3,
      openingSummary: commitRes.openingSummary!,
    }).includes('<img src=x')
  );
  assert.ok(
    !renderLedgerDirectoryFilterDrawerHtml({ ...DEFAULT_LEDGER_DIRECTORY_FILTERS, query: xss }, groups).includes('<img src=x')
  );
  assert.ok(
    !renderDuplicateLedgerMergeHtml({
      companyName: xss,
      ledgers: commitRes.importedLedgers,
      groups,
      sourceId: '',
      targetId: '',
      sourceVoucherCount: 0,
    }).includes('<img src=x')
  );
  assert.ok(
    !renderBulkImportWizardHtml({
      companyName: xss,
      rawText: xss,
      summary: validated,
      activeTab: 'ALL',
    }).includes('<img src=x')
  );
});
