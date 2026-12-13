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
const udfMod = await import('./custom-udf-and-audit-tags');
const govMod = await import('./governance-maker-checker-and-editlog');
const lmMod = await import('./ledger-master');

const { AnkeVaultEngine, ANKE_VAULT_SCHEMA_VERSION } = vaultMod;
const { AnkeAccountingEngine } = engineMod;
const { computeGstinChecksumChar } = cmMod;
const { setCompanyFeatureConfigCache, clearCompanyFeatureConfigCache } = f11Mod;
const { initializeDefaultChartOfAccounts, createOrAlterAccountGroup } = coaMod;
const { setCompanyUdfDefinitionsCache, clearUdfDefinitionsCache } = udfMod;
const { loadTamperProofEditLog, verifyEditLogHashChain } = govMod;
const {
  getDefaultOpeningSideForGroup,
  resolveLedgerSectionVisibility,
  validateMsmeUdyamNumber,
  validateBankIfsc,
  validateChequeBookRange,
  validateLedgerMasterDraft,
  computeProjectedOpeningSummary,
  loadAllLedgers,
  saveLedgerMaster,
  deleteLedgerMaster,
  findLinkedVoucherCountForLedger,
  renderLedgerGroupDrawerHtml,
  renderLedgerStateDrawerHtml,
  renderLedgerMasterFormHtml,
} = lmMod;

const PASS = 'AnkeLedgerTestPass#2026';

function makeValidGstin(stateCode: string, pan: string, entity = '1'): string {
  const first14 = `${stateCode}${pan}${entity}Z`;
  const check = computeGstinChecksumChar(first14);
  assert.ok(check, 'Expected valid GSTIN checksum char');
  return `${first14}${check}`;
}

test('resolveLedgerSectionVisibility adapts to nested custom sub-groups and F11 toggles (Rules 8, 68)', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_71001';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  // Create custom sub-group under Sundry Debtors to verify ancestor inheritance
  const sub = await createOrAlterAccountGroup(
    companyId,
    { name: 'Gujarat Distributors', parentGroupId: 'GRP_SUNDRY_DEBTORS' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(sub.success, true);
  const groups = sub.groups!;

  // Turn off GST and Bill-Wise in F11, turn on Gujarat VAT + TDS
  setCompanyFeatureConfigCache(companyId, {
    enableGST: false,
    enableGujaratVAT: true,
    enableTDS: true,
    enableTCS: false,
    enableBillWiseDetails: false,
  });

  const debtorVis = resolveLedgerSectionVisibility(sub.group!, groups, companyId);
  assert.equal(debtorVis.category, 'PARTY');
  assert.equal(debtorVis.isDebtor, true);
  assert.equal(debtorVis.showPartySection, true);
  assert.equal(debtorVis.showGstPartyFields, false);
  assert.equal(debtorVis.showBillByBillField, false);
  assert.equal(debtorVis.showBankSection, false);
  assert.equal(debtorVis.showDutiesTaxesSection, false);

  const bankGroup = groups.find((g) => g.id === 'GRP_BANK_OD_AC')!;
  const bankVis = resolveLedgerSectionVisibility(bankGroup, groups, companyId);
  assert.equal(bankVis.category, 'BANK');
  assert.equal(bankVis.showBankSection, true);
  assert.equal(bankVis.showPartySection, false);

  const taxGroup = groups.find((g) => g.id === 'GRP_DUTIES_TAXES')!;
  const taxVis = resolveLedgerSectionVisibility(taxGroup, groups, companyId);
  assert.equal(taxVis.category, 'DUTIES_TAXES');
  assert.equal(taxVis.showDutiesTaxesSection, true);
  assert.deepEqual(taxVis.availableTaxTypes, ['Gujarat VAT', 'TDS']);

  // Default Dr/Cr side by group nature
  assert.equal(getDefaultOpeningSideForGroup(groups.find((g) => g.id === 'GRP_SUNDRY_DEBTORS')), 'Dr');
  assert.equal(getDefaultOpeningSideForGroup(groups.find((g) => g.id === 'GRP_SUNDRY_CREDITORS')), 'Cr');
  assert.equal(getDefaultOpeningSideForGroup(groups.find((g) => g.id === 'GRP_SALES_ACCOUNTS')), 'Cr');
  assert.equal(getDefaultOpeningSideForGroup(groups.find((g) => g.id === 'GRP_INDIRECT_EXPENSES')), 'Dr');
});

test('validateLedgerMasterDraft enforces GSTIN checksum/state/PAN match, MSME Udyam, IFSC, Cheque Range & required LEDGER UDFs', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();
  clearUdfDefinitionsCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_71002';

  const { groups } = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  setCompanyFeatureConfigCache(companyId, {
    enableGST: true,
    enableBillWiseDetails: true,
  });

  setCompanyUdfDefinitionsCache(companyId, [
    {
      id: 'UDF_LED_BROKER',
      targetEntity: 'LEDGER',
      fieldKey: 'broker_name',
      label: 'Broker Name',
      fieldType: 'TEXT',
      dropdownOptions: [],
      isRequired: true,
      showOnPrint: true,
      displayOrder: 0,
      active: true,
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
    },
  ]);

  const validGstin24 = makeValidGstin('24', 'ABCDE1234F');
  const badChecksumGstin = `${validGstin24.slice(0, 14)}${validGstin24[14] === '0' ? '1' : '0'}`;

  // 1. Invalid GSTIN checksum, wrong MSME Udyam format, missing required LEDGER UDF
  const invalidParty = validateLedgerMasterDraft(
    {
      name: 'Shreeji Textiles',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 10000,
      openingType: 'Cr',
      stateCode: '24',
      stateName: 'Gujarat',
      gstRegistrationType: 'Regular',
      gstin: badChecksumGstin,
      msmeUdyamNo: 'INVALID-UDYAM',
      customUdfValues: {},
    },
    { companyId, groups, existingLedgers: [] }
  );
  assert.equal(invalidParty.valid, false);
  assert.ok(invalidParty.errors.gstin);
  assert.ok(invalidParty.errors.msmeUdyamNo);
  assert.ok(invalidParty.errors.udf_broker_name);

  // 2. Valid GSTIN (24) mismatched with State (27 Maharashtra)
  const stateMismatch = validateLedgerMasterDraft(
    {
      name: 'Shreeji Textiles',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 10000,
      openingType: 'Cr',
      stateCode: '27',
      stateName: 'Maharashtra',
      gstRegistrationType: 'Regular',
      gstin: validGstin24,
      msmeUdyamNo: 'UDYAM-GJ-01-0012345',
      msmeCategory: 'Micro',
      customUdfValues: { broker_name: 'Kiran Patel' },
    },
    { companyId, groups, existingLedgers: [] }
  );
  assert.equal(stateMismatch.valid, false);
  assert.match(stateMismatch.errors.gstin || '', /state code/i);

  // 3. Fully valid Party draft
  const validParty = validateLedgerMasterDraft(
    {
      name: 'Shreeji Textiles',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 25000,
      openingType: 'Cr',
      stateCode: '24',
      stateName: 'Gujarat',
      pinCode: '380009',
      mobile: '+91 9825012345',
      email: 'billing@shreeji.in',
      gstRegistrationType: 'Regular',
      gstin: validGstin24,
      pan: 'ABCDE1234F',
      msmeUdyamNo: 'UDYAM-GJ-01-0012345',
      msmeCategory: 'Small',
      maintainBillByBill: true,
      creditPeriodDays: 45,
      creditLimitAmount: 500000,
      creditLimitAction: 'Block',
      defaultTaxRate: 18,
      customUdfValues: { broker_name: 'Kiran Patel' },
    },
    { companyId, groups, existingLedgers: [] }
  );
  assert.equal(validParty.valid, true);

  // 4. Bank IFSC & Cheque range validation
  assert.equal(validateBankIfsc('HDFC0001234').valid, true);
  assert.equal(validateBankIfsc('HDFC1001234').valid, false);
  assert.equal(validateChequeBookRange('000101', '000200').valid, true);
  assert.equal(validateChequeBookRange('000200', '000100').valid, false);
  assert.equal(validateMsmeUdyamNumber('UDYAM-GJ-01-0012345').valid, true);
});

test('saveLedgerMaster persists encrypted masters.anke, syncs Map index, updates Opening Balance preview & logs edit_log.anke', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();
  clearUdfDefinitionsCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_71003';

  setCompanyFeatureConfigCache(companyId, {
    enableGST: true,
    enableBillWiseDetails: true,
  });

  // JuniorTrainee blocked (Rule 32)
  const blocked = await saveLedgerMaster(
    companyId,
    { name: 'Unauthorized Party', groupId: 'GRP_SUNDRY_DEBTORS', openingBalance: 0, openingType: 'Dr' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'JuniorTrainee' }
  );
  assert.equal(blocked.success, false);

  // Create Debtor with ₹1,00,000 Dr opening -> creates ₹1,00,000 Dr opening difference
  const gstin = makeValidGstin('24', 'AAACR5055K');
  const savedParty = await saveLedgerMaster(
    companyId,
    {
      name: 'Reliance Industries Ltd.',
      alias: 'RIL',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 100000,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin,
      msmeUdyamNo: 'UDYAM-GJ-01-0098765',
      msmeCategory: 'Micro',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      creditLimitAmount: 250000,
      creditLimitAction: 'Warn',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner', userName: 'Piyush' }
  );

  assert.equal(savedParty.success, true);
  assert.ok(savedParty.ledger);
  assert.equal(savedParty.ledger.stateCode, '24');
  assert.equal(savedParty.ledger.stateName, 'Gujarat');
  assert.equal(savedParty.ledger.pan, 'AAACR5055K');
  assert.equal(savedParty.openingSummary?.hasDifference, true);
  assert.equal(savedParty.openingSummary?.differenceAmount, 100000);
  assert.equal(savedParty.openingSummary?.differenceSide, 'Dr');

  // Verify O(1) Map lookup by ID, name, and alias in AnkeAccountingEngine (Rule 92)
  assert.equal(engine.getStats().ledgerCount, 1);
  assert.equal(engine.getLedgerById(savedParty.ledger.id)?.name, 'Reliance Industries Ltd.');
  assert.equal(engine.getLedgerByName('Reliance Industries Ltd.')?.id, savedParty.ledger.id);
  assert.equal(engine.getLedgerByName('RIL')?.id, savedParty.ledger.id);

  // Duplicate ledger name blocked (case-insensitive)
  const dup = await saveLedgerMaster(
    companyId,
    { name: '  reliance   industries ltd. ', groupId: 'GRP_SUNDRY_DEBTORS', openingBalance: 0, openingType: 'Dr' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(dup.success, false);

  // Create Bank Account + Duties & Taxes + Capital balancing ledger (₹1,00,000 Cr)
  const savedBank = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Bank Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 50000,
      openingType: 'Dr',
      bankName: 'HDFC Bank Ltd.',
      bankAccountHolderName: 'Anke Traders',
      bankAccountNo: '50200012345678',
      bankIfsc: 'HDFC0000123',
      bankBranch: 'Navrangpura Ahmedabad',
      chequeFrom: '000001',
      chequeTo: '000100',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(savedBank.success, true);
  assert.equal(savedBank.ledger?.chequeFrom, '000001');
  assert.equal(savedBank.ledger?.chequeTo, '000100');

  const savedTax = await saveLedgerMaster(
    companyId,
    {
      name: 'Output CGST 9%',
      groupId: 'GRP_DUTIES_TAXES',
      openingBalance: 0,
      openingType: 'Cr',
      taxType: 'GST',
      taxHead: 'CGST',
      taxRate: 9,
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(savedTax.success, true);
  assert.equal(savedTax.ledger?.taxHead, 'CGST');
  assert.equal(savedTax.ledger?.taxRate, 9);

  // Live Opening Balance projection balances cleanly when Capital A/c has ₹1,50,000 Cr
  const { groups, ledgers } = await loadAllLedgers(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });
  const projected = computeProjectedOpeningSummary(
    ledgers,
    { name: 'Proprietor Capital', groupId: 'GRP_CAPITAL_ACCOUNT', openingBalance: 150000, openingType: 'Cr' },
    groups
  );
  assert.equal(projected.hasDifference, false);
  assert.equal(projected.differenceAmount, 0);

  // Alter HDFC Bank and verify tamper-proof SHA-256 edit_log.anke chain
  const alteredBank = await saveLedgerMaster(
    companyId,
    {
      ...savedBank.ledger!,
      bankBranch: 'SG Highway Ahmedabad',
    },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(alteredBank.success, true);
  assert.equal(alteredBank.ledger?.bankBranch, 'SG Highway Ahmedabad');

  const logs = await loadTamperProofEditLog(companyId, { vault, passphraseOrCompanyKey: PASS });
  assert.equal(logs.length, 4);
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
  assert.equal(chain.chainedEntries, 4);
});

test('deleteLedgerMaster strictly blocks deletion when linked vouchers exist across FY partitions & allows deleting unused ledgers (Rule 11)', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();
  clearUdfDefinitionsCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_71004';

  const partyRes = await saveLedgerMaster(
    companyId,
    { name: 'Active Buyer Corp', groupId: 'GRP_SUNDRY_DEBTORS', openingBalance: 0, openingType: 'Dr' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  const unusedRes = await saveLedgerMaster(
    companyId,
    { name: 'Unused Expense Ledger', groupId: 'GRP_INDIRECT_EXPENSES', openingBalance: 0, openingType: 'Dr' },
    { vault, accountingEngine: engine, passphraseOrCompanyKey: PASS, skipCloudSync: true, role: 'Owner' }
  );
  assert.ok(partyRes.ledger && unusedRes.ledger);

  // Write an encrypted FY voucher referencing Active Buyer Corp
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fy: '2026_27',
      vouchers: [
        {
          id: 'VCH_SAL_001',
          type: 'SALES',
          voucherNo: 'INV/26-27/0001',
          date: '2026-04-15',
          entries: [
            { ledgerId: partyRes.ledger.id, ledgerName: partyRes.ledger.name, side: 'Dr', amount: 11800 },
            { ledgerId: 'LED_SALES', ledgerName: 'Sales Account', side: 'Cr', amount: 11800 },
          ],
        },
      ],
      updatedAt: '2026-04-15T10:00:00.000Z',
    },
    { fy: '2026_27', passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // Verify linked voucher count & strict deletion block
  const linkedCount = await findLinkedVoucherCountForLedger(companyId, partyRes.ledger, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(linkedCount, 1);

  const blockedDelete = await deleteLedgerMaster(companyId, partyRes.ledger.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(blockedDelete.success, false);
  assert.equal(blockedDelete.linkedVoucherCount, 1);
  assert.match(blockedDelete.error || '', /linked voucher/i);
  assert.ok(engine.getLedgerById(partyRes.ledger.id));

  // Deleting unreferenced ledger succeeds cleanly and removes it from Map index
  const okDelete = await deleteLedgerMaster(companyId, unusedRes.ledger.id, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(okDelete.success, true);
  assert.equal(engine.getLedgerById(unusedRes.ledger.id), null);
  assert.equal(engine.getStats().ledgerCount, 1);
});

test('renderLedgerMasterFormHtml & Left-Overlay drawers escape XSS payloads and render context-adaptive sections cleanly', async () => {
  lsStore.clear();
  clearCompanyFeatureConfigCache();

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_71005';
  const { groups } = await initializeDefaultChartOfAccounts(companyId, {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
  });

  setCompanyFeatureConfigCache(companyId, {
    enableGST: true,
    enableBillWiseDetails: true,
    enableTDS: true,
  });

  const xss = '<script>alert("xss")</script>';
  const summary = computeProjectedOpeningSummary(
    [],
    { name: xss, groupId: 'GRP_SUNDRY_DEBTORS', openingBalance: 5000, openingType: 'Dr' },
    groups
  );

  const partyHtml = renderLedgerMasterFormHtml({
    companyId,
    companyName: xss,
    mode: 'CREATE',
    draft: {
      name: xss,
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 5000,
      openingType: 'Dr',
      mailingName: xss,
    },
    groups,
    existingLedgers: [],
    openingSummary: summary,
  });

  assert.ok(!partyHtml.includes('<script>alert'));
  assert.ok(partyHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(partyHtml.includes('data-lm-section="PARTY"'));
  assert.ok(!partyHtml.includes('data-lm-section="BANK"'));
  assert.ok(!partyHtml.includes('data-lm-section="DUTIES_TAXES"'));
  assert.ok(partyHtml.includes('Difference in Opening Balances: ₹ 5,000.00 Dr'));

  const bankHtml = renderLedgerMasterFormHtml({
    companyId,
    companyName: 'Anke Demo',
    mode: 'CREATE',
    draft: { name: 'ICICI Current', groupId: 'GRP_BANK_ACCOUNTS', openingBalance: 0, openingType: 'Dr' },
    groups,
    existingLedgers: [],
    openingSummary: summary,
  });
  assert.ok(bankHtml.includes('data-lm-section="BANK"'));
  assert.ok(!bankHtml.includes('data-lm-section="PARTY"'));

  const dutiesHtml = renderLedgerMasterFormHtml({
    companyId,
    companyName: 'Anke Demo',
    mode: 'CREATE',
    draft: { name: 'Output IGST 18%', groupId: 'GRP_DUTIES_TAXES', openingBalance: 0, openingType: 'Cr' },
    groups,
    existingLedgers: [],
    openingSummary: summary,
  });
  assert.ok(dutiesHtml.includes('data-lm-section="DUTIES_TAXES"'));
  assert.ok(!dutiesHtml.includes('data-lm-section="PARTY"'));

  assert.ok(!renderLedgerGroupDrawerHtml(xss, groups, 'GRP_SUNDRY_DEBTORS').includes('<script>'));
  assert.ok(!renderLedgerStateDrawerHtml(xss, '24').includes('<script>'));
});
