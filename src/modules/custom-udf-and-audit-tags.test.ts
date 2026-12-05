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
const govMod = await import('./governance-maker-checker-and-editlog');
const udfAuditMod = await import('./custom-udf-and-audit-tags');

const {
  AnkeVaultEngine,
  ANKE_VAULT_SCHEMA_VERSION,
  DEFAULT_COMPANY_FEATURES,
  createDefaultVoucherNumbering,
} = vaultMod;
const { loadTamperProofEditLog, verifyEditLogHashChain } = govMod;
const {
  ANKE_UDF_TARGET_ENTITIES,
  ANKE_UDF_FIELD_TYPES,
  ANKE_UDF_COMMON_PRESETS,
  ANKE_AUDIT_STATUS_OPTIONS,
  slugifyUdfFieldKey,
  parseDropdownOptionsString,
  normalizeUdfDefinition,
  validateUdfDefinitionsList,
  validateUdfFieldValues,
  getPrintableUdfPairs,
  clearUdfDefinitionsCache,
  getCompanyUdfDefinitions,
  loadCompanyUdfDefinitions,
  saveCompanyUdfDefinitions,
  renderDynamicUdfFieldsHtml,
  renderCustomUdfBuilderHtml,
  computeAuditSummaryCounts,
  loadAuditReviewRegister,
  filterAuditReviewRows,
  setVoucherAuditTag,
  renderAuditFilterDrawerHtml,
  renderAuditReviewTrackerShellHtml,
} = udfAuditMod;

const PASS = 'AnkeVaultTestPass#2026';

test('Custom UDF normalization, validation, encrypted company.anke persistence & printable pairs', async () => {
  lsStore.clear();
  clearUdfDefinitionsCache();

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_61001';

  assert.deepEqual(ANKE_UDF_TARGET_ENTITIES, [
    'SALES',
    'PURCHASE',
    'PAYMENT_RECEIPT',
    'LEDGER',
    'STOCK_ITEM',
  ]);
  assert.deepEqual(ANKE_UDF_FIELD_TYPES, ['TEXT', 'NUMBER', 'DATE', 'DROPDOWN']);
  assert.ok(ANKE_UDF_COMMON_PRESETS.some((p) => p.label === 'Vehicle No.'));
  assert.equal(slugifyUdfFieldKey('LR / Bilty No.'), 'lrBiltyNo');
  assert.deepEqual(parseDropdownOptionsString('Team A, Team B, team a, \n Team C'), [
    'Team A',
    'Team B',
    'Team C',
  ]);

  // Seed company.anke first
  await vault.saveVaultPartition(
    companyId,
    'company',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      name: 'Shree Anke Logistics Pvt Ltd',
      fyStart: '2026-04-01',
      fyEnd: '2027-03-31',
      lockDate: null,
      features: { ...DEFAULT_COMPANY_FEATURES },
      voucherNumbering: createDefaultVoucherNumbering(),
      updatedAt: '2026-04-01T09:00:00.000Z',
    },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // Reject duplicate keys on same target entity and empty dropdown options
  const badDup = validateUdfDefinitionsList([
    normalizeUdfDefinition({ targetEntity: 'SALES', label: 'Vehicle No.', fieldType: 'TEXT' }, 0)!,
    normalizeUdfDefinition({ targetEntity: 'SALES', label: 'Vehicle No', fieldType: 'TEXT' }, 1)!,
  ]);
  assert.equal(badDup.valid, false);
  assert.ok(badDup.errors[0].includes('Duplicate'));

  const badDropdown = validateUdfDefinitionsList([
    normalizeUdfDefinition({ targetEntity: 'SALES', label: 'Salesman', fieldType: 'DROPDOWN', dropdownOptions: [] }, 0)!,
  ]);
  assert.equal(badDropdown.valid, false);
  assert.ok(badDropdown.errors[0].includes('at least one option'));

  // Save valid custom fields across all 5 target entities and all 4 field types
  const defsToSave = [
    normalizeUdfDefinition(
      {
        targetEntity: 'SALES',
        label: 'Vehicle No.',
        fieldType: 'TEXT',
        isRequired: true,
        showOnPrint: true,
        placeholder: 'GJ-01-AB-1234',
      },
      0
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'SALES',
        label: 'Salesman',
        fieldType: 'DROPDOWN',
        dropdownOptions: ['Direct Office', 'Rohan Mehta', 'Priya Shah'],
        isRequired: true,
        showOnPrint: false,
      },
      1
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'SALES',
        label: 'Dispatch Date',
        fieldType: 'DATE',
        isRequired: false,
        showOnPrint: true,
      },
      2
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'PURCHASE',
        label: 'Site Weight (Kg)',
        fieldType: 'NUMBER',
        isRequired: true,
        showOnPrint: true,
      },
      3
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'PAYMENT_RECEIPT',
        label: 'UTR / Ref Note',
        fieldType: 'TEXT',
        isRequired: false,
        showOnPrint: true,
      },
      4
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'LEDGER',
        label: 'Credit Manager',
        fieldType: 'TEXT',
        isRequired: false,
        showOnPrint: false,
      },
      5
    )!,
    normalizeUdfDefinition(
      {
        targetEntity: 'STOCK_ITEM',
        label: 'Rack Bin Code',
        fieldType: 'TEXT',
        isRequired: false,
        showOnPrint: true,
      },
      6
    )!,
  ];

  const saved = await saveCompanyUdfDefinitions(companyId, defsToSave, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    userName: 'Ananya Patel',
    role: 'Owner',
  });
  assert.equal(saved.length, 7);

  // Clear memory cache and verify encrypted vault reload
  clearUdfDefinitionsCache(companyId);
  assert.equal(getCompanyUdfDefinitions(companyId).length, 0);

  const reloaded = await loadCompanyUdfDefinitions(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(reloaded.length, 7);
  const salesDefs = getCompanyUdfDefinitions(companyId, 'SALES');
  assert.equal(salesDefs.length, 3);

  // Validate values (missing required, invalid dropdown, invalid calendar date, invalid number)
  const invalidSales = validateUdfFieldValues(salesDefs, {
    vehicleNo: '',
    salesman: 'Unknown Rep',
    dispatchDate: '2026-02-30',
  });
  assert.equal(invalidSales.valid, false);
  assert.ok(invalidSales.errors.vehicleNo);
  assert.ok(invalidSales.errors.salesman);
  assert.ok(invalidSales.errors.dispatchDate);

  const validSales = validateUdfFieldValues(salesDefs, {
    vehicleNo: 'GJ-01-XY-9090',
    salesman: 'Rohan Mehta',
    dispatchDate: '2026-05-12',
  });
  assert.equal(validSales.valid, true);
  assert.deepEqual(validSales.errors, {});

  const purchaseDefs = getCompanyUdfDefinitions(companyId, 'PURCHASE');
  const badNum = validateUdfFieldValues(purchaseDefs, { siteWeightKg: 'not-a-number' });
  assert.equal(badNum.valid, false);
  assert.ok(badNum.errors.siteWeightKg);
  assert.equal(validateUdfFieldValues(purchaseDefs, { siteWeightKg: 425.5 }).valid, true);

  // Printable pairs only include showOnPrint === true with non-empty values
  const printable = getPrintableUdfPairs(salesDefs, {
    vehicleNo: 'GJ-01-XY-9090',
    salesman: 'Rohan Mehta', // showOnPrint: false
    dispatchDate: '2026-05-12',
  });
  assert.deepEqual(
    printable.map((p) => p.label),
    ['Vehicle No.', 'Dispatch Date']
  );

  // Confirm edit_log.anke recorded the UDF config change with valid SHA-256 chain
  const logs = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].entityType, 'CUSTOM_UDF_CONFIG');
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
  assert.equal(chain.chainedEntries, 1);
});

test('Auditor Verified / Query review tags preserve financial amounts, log hash chain, and filter cleanly', async () => {
  lsStore.clear();

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_87001';
  const fyKey = '2026_27';

  assert.deepEqual(ANKE_AUDIT_STATUS_OPTIONS, [
    'UNREVIEWED',
    'VERIFIED',
    'QUERY_RAISED',
    'RESOLVED',
  ]);

  const originalEntries = [
    { ledgerId: 'LDG_DEBTOR_1', ledgerName: 'Apex Traders', side: 'Dr', amount: 118000 },
    { ledgerId: 'LDG_SALES_1', ledgerName: 'Local Sales 18%', side: 'Cr', amount: 100000 },
    { ledgerId: 'LDG_CGST', ledgerName: 'Output CGST 9%', side: 'Cr', amount: 9000 },
    { ledgerId: 'LDG_SGST', ledgerName: 'Output SGST 9%', side: 'Cr', amount: 9000 },
  ];

  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fyKey,
      vouchers: [
        {
          id: 'VCH_SAL_001',
          voucherNo: 'INV/26-27/001',
          type: 'Sales',
          date: '2026-04-12',
          partyName: 'Apex Traders',
          totalAmount: 118000,
          entries: originalEntries,
        },
        {
          id: 'VCH_PUR_002',
          voucherNo: 'PUR/26-27/014',
          type: 'Purchase',
          date: '2026-04-18',
          partyName: 'Mehta Steel Corp',
          totalAmount: 59000,
          entries: [
            { ledgerId: 'LDG_PUR', side: 'Dr', amount: 50000 },
            { ledgerId: 'LDG_IGST', side: 'Dr', amount: 9000 },
            { ledgerId: 'LDG_CRED', side: 'Cr', amount: 59000 },
          ],
        },
        {
          id: 'VCH_PAY_003',
          voucherNo: 'PAY/26-27/009',
          type: 'Payment',
          date: '2026-05-02',
          partyName: 'City Transport Logistics',
          amount: 14500,
        },
      ],
      billReferences: [],
      updatedAt: '2026-05-02T10:00:00.000Z',
    },
    { fy: fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // 1. Reject QUERY_RAISED without remark
  const emptyQueryRes = await setVoucherAuditTag(
    companyId,
    'VCH_PUR_002',
    { auditStatus: 'QUERY_RAISED', auditRemark: '   ', auditorName: 'CA Vikram Joshi' },
    { vault, fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(emptyQueryRes.success, false);
  assert.ok(emptyQueryRes.error?.includes('audit query remark'));

  // 2. Mark VCH_SAL_001 as VERIFIED
  const verifyRes = await setVoucherAuditTag(
    companyId,
    'VCH_SAL_001',
    {
      auditStatus: 'VERIFIED',
      auditRemark: 'E-Invoice IRN and GSTR-1 matched',
      auditorName: 'CA Vikram Joshi',
      reviewedAt: '2026-05-10T11:15:00.000Z',
    },
    { vault, fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(verifyRes.success, true);
  assert.equal(verifyRes.updatedRow?.auditStatus, 'VERIFIED');
  assert.equal(verifyRes.updatedRow?.amount, 118000);

  // 3. Raise query on VCH_PUR_002
  const queryRes = await setVoucherAuditTag(
    companyId,
    'VCH_PUR_002',
    {
      auditStatus: 'QUERY_RAISED',
      auditRemark: 'Invoice missing in April GSTR-2B; request supplier copy',
      auditorName: 'CA Vikram Joshi',
      reviewedAt: '2026-05-10T11:20:00.000Z',
    },
    { vault, fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(queryRes.success, true);
  assert.equal(queryRes.updatedRow?.auditStatus, 'QUERY_RAISED');

  // 4. Mark VCH_PAY_003 as RESOLVED after clarification
  const resolvedRes = await setVoucherAuditTag(
    companyId,
    'VCH_PAY_003',
    {
      auditStatus: 'RESOLVED',
      auditRemark: 'TDS 194C declaration obtained and verified',
      auditorName: 'CA Vikram Joshi',
      reviewedAt: '2026-05-10T11:25:00.000Z',
    },
    { vault, fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(resolvedRes.success, true);

  // 5. Verify financial figures & entries in vouchers_2026_27.anke are 100% untouched (Rule 87)
  const rawVouchersFile = (await vault.loadVaultPartition(companyId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: PASS,
  })) as { vouchers: Record<string, unknown>[] };
  const salVoucher = rawVouchersFile.vouchers.find((v) => v.id === 'VCH_SAL_001')!;
  assert.equal(salVoucher.totalAmount, 118000);
  assert.deepEqual(salVoucher.entries, originalEntries);
  assert.equal(salVoucher.auditStatus, 'VERIFIED');
  assert.equal(salVoucher.auditorName, 'CA Vikram Joshi');

  // 6. Verify tamper-proof edit_log.anke hash chain recorded all 3 audit review actions
  const auditLogs = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(auditLogs.length, 3);
  assert.ok(auditLogs.every((l) => l.entityType === 'AUDIT_REVIEW_TAG'));
  const integrity = await verifyEditLogHashChain(companyId, auditLogs);
  assert.equal(integrity.valid, true);
  assert.equal(integrity.chainedEntries, 3);

  // 7. Verify register load, summary counts, and multi-criteria filtering
  const register = await loadAuditReviewRegister(companyId, {
    vault,
    fyKey,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(register.length, 3);

  const summary = computeAuditSummaryCounts(register);
  assert.deepEqual(summary, {
    total: 3,
    unreviewed: 0,
    verified: 1,
    queryRaised: 1,
    resolved: 1,
  });

  const onlyQueries = filterAuditReviewRows(register, { status: 'QUERY_RAISED' });
  assert.equal(onlyQueries.length, 1);
  assert.equal(onlyQueries[0].voucherId, 'VCH_PUR_002');

  const partyFuzzy = filterAuditReviewRows(register, { partyQuery: 'Mehta GSTR-2B' });
  assert.equal(partyFuzzy.length, 1);
  assert.equal(partyFuzzy[0].voucherNo, 'PUR/26-27/014');

  const dateWindow = filterAuditReviewRows(register, {
    fromDate: '2026-04-15',
    toDate: '2026-05-05',
    voucherType: 'Payment',
  });
  assert.equal(dateWindow.length, 1);
  assert.equal(dateWindow[0].voucherId, 'VCH_PAY_003');
});

test('HTML renderers escape untrusted input and render 60-30-10 Matte controls', () => {
  const xssDef = normalizeUdfDefinition(
    {
      targetEntity: 'SALES',
      label: '<script>alert(1)</script> Vehicle No.',
      fieldType: 'DROPDOWN',
      dropdownOptions: ['<img src=x onerror=alert(2)>', 'Truck A'],
      isRequired: true,
      showOnPrint: true,
    },
    0
  )!;

  const dynHtml = renderDynamicUdfFieldsHtml('SALES', [xssDef], {});
  assert.ok(!dynHtml.includes('<script>'));
  assert.ok(!dynHtml.includes('<img src=x'));
  assert.ok(dynHtml.includes('&lt;script&gt;'));
  assert.ok(dynHtml.includes('data-anke-udf-container="SALES"'));

  const builderHtml = renderCustomUdfBuilderHtml({
    companyId: 'CMP_10001',
    companyName: 'Anke <b>Corp</b>',
    activeEntity: 'SALES',
    definitions: [xssDef],
    draftType: 'DROPDOWN',
    draftRequired: true,
    draftShowOnPrint: true,
  });
  assert.ok(!builderHtml.includes('<b>Corp</b>'));
  assert.ok(builderHtml.includes('data-udf-new-options="1"'));
  assert.ok(builderHtml.includes('Custom User-Defined Fields (UDF) Builder'));

  const trackerHtml = renderAuditReviewTrackerShellHtml({
    companyId: 'CMP_10001',
    companyName: 'Anke Traders',
    auditorName: 'CA <script>x</script>',
    counts: { total: 4, unreviewed: 1, verified: 2, queryRaised: 1, resolved: 0 },
    filteredCount: 4,
    editingQueryRow: {
      voucherId: 'V1',
      voucherNo: 'INV-1',
      voucherType: 'Sales',
      date: '2026-04-10',
      partyName: 'Party <em>A</em>',
      amount: 5000,
      fyKey: '2026_27',
      auditStatus: 'QUERY_RAISED',
      auditRemark: 'Check <script>tag</script>',
      auditorName: 'CA Test',
      reviewedAt: '2026-04-11T00:00:00.000Z',
    },
  });
  assert.ok(!trackerHtml.includes('<script>'));
  assert.ok(trackerHtml.includes('Audit Review &amp; Query Register'));
  assert.ok(trackerHtml.includes('data-audit-query-panel="1"'));

  const filterHtml = renderAuditFilterDrawerHtml(
    { status: 'QUERY_RAISED', partyQuery: 'Apex <img src=x>' },
    ['Sales', 'Purchase']
  );
  assert.ok(!filterHtml.includes('<img src=x>'));
  assert.ok(filterHtml.includes('data-audit-filter-form="1"'));
});
