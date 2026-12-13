import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register minimal no-op CSS loader so Node unit tests can import modules referencing anke-ui-kit.ts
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

const { AnkeVaultEngine } = await import('../core/anke-vault-engine.ts');
const { computeGstinChecksumChar, persistCompanyProfile } = await import('./company-manager.ts');
const {
  ALL_ANKE_FEATURE_KEYS,
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  DEFAULT_EWAY_BILL_THRESHOLD,
  clearCompanyFeatureConfigCache,
  getActiveCompanyFeatureFlags,
  getCompanyFeatureConfig,
  getStockValuationMethod,
  isFeatureEnabled,
  loadCompanyFeatureConfig,
  normalizeF11FeatureConfig,
  renderF11CompanyFeaturesHtml,
  saveCompanyFeatureConfig,
  validateF11FeatureConfig,
  validateTanFormat,
} = await import('./company-features-f11.ts');

describe('Anke Cloud OS — F11: Company Features Master Control (Operational, Inventory, Statutory & Governance)', () => {
  it('renders all 4 keyboard-navigable sections, all 12 toggles, stock valuation method, and escapes XSS safely', () => {
    const config = normalizeF11FeatureConfig({
      enableBillWiseDetails: true,
      enableCostCenters: true,
      enableMultiGodown: true,
      enableBatchExpiry: true,
      stockValuationMethod: 'WEIGHTED_AVERAGE',
      enableGST: true,
      gstRegistrationType: 'Composition',
      primaryGstin: '24AABCM1234F1Z2',
      enableGujaratVAT: true,
      enableTDS: true,
      companyTan: 'AHMA12345B',
      defaultTdsSection: '194J',
      enableTCS: true,
      enableEWayBill: true,
      eWayBillThreshold: 100000,
      enableEInvoice: true,
      enableMakerChecker: true,
      enableEditLog: true,
    });

    const html = renderF11CompanyFeaturesHtml(config, {
      companyId: 'CMP_10001',
      companyName: 'Apex <script>alert(1)</script> Corp',
    });

    // All 4 organized section headers
    assert.ok(html.includes('1. Accounting &amp; Operations'));
    assert.ok(html.includes('2. Inventory &amp; Valuation'));
    assert.ok(html.includes('3. Taxation &amp; Statutory'));
    assert.ok(html.includes('4. Security &amp; Audit Governance'));

    // All 6 operational, inventory & governance toggles + stock valuation method
    assert.ok(html.includes('Enable Bill-Wise Details'));
    assert.ok(html.includes('Enable Cost Centers &amp; Cost Categories'));
    assert.ok(html.includes('Enable Multi-Godown / Multi-Warehouse Tracking'));
    assert.ok(html.includes('Enable Batch-Wise &amp; Expiry Date Tracking'));
    assert.ok(html.includes('Default Stock Valuation Method'));
    assert.ok(html.includes('value="WEIGHTED_AVERAGE" selected'));
    assert.ok(html.includes('Enable Maker-Checker Approval Workflow'));
    assert.ok(html.includes('Enable Tamper-Proof Audit Trail &amp; Edit Log'));

    // All 6 statutory & taxation toggles + sub-options
    assert.ok(html.includes('Enable Goods and Services Tax (GST)'));
    assert.ok(html.includes('Enable Gujarat VAT &amp; Form 201 Tracking'));
    assert.ok(html.includes('Enable Tax Deducted at Source (TDS)'));
    assert.ok(html.includes('Enable Tax Collected at Source (TCS — Section 206C)'));
    assert.ok(html.includes('Enable E-Way Bill Compliance'));
    assert.ok(html.includes('Enable E-Invoice (IRN &amp; Signed QR Readiness)'));
    assert.ok(html.includes('Multi-State GSTIN Branches'));
    assert.ok(html.includes('value="Composition" selected'));
    assert.ok(html.includes('value="194J" selected'));
    assert.ok(html.includes('value="100000"'));

    // XSS protection
    assert.ok(html.includes('Apex &lt;script&gt;alert(1)&lt;/script&gt; Corp'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
  });

  it('normalizes defaults for all 12 boolean flags and falls back invalid valuation methods to FIFO', () => {
    assert.equal(ALL_ANKE_FEATURE_KEYS.length, 12);

    const defaults = normalizeF11FeatureConfig(null);
    assert.deepEqual(defaults, DEFAULT_ANKE_F11_FEATURE_CONFIG);
    assert.equal(defaults.enableBillWiseDetails, true);
    assert.equal(defaults.enableCostCenters, false);
    assert.equal(defaults.enableMultiGodown, false);
    assert.equal(defaults.enableBatchExpiry, false);
    assert.equal(defaults.stockValuationMethod, 'FIFO');
    assert.equal(defaults.enableMakerChecker, false);
    assert.equal(defaults.enableEditLog, true);

    const invalidValuation = normalizeF11FeatureConfig({
      stockValuationMethod: 'LIFO_UNSUPPORTED' as unknown as 'FIFO',
    });
    assert.equal(invalidValuation.stockValuationMethod, 'FIFO');

    const weighted = normalizeF11FeatureConfig({
      stockValuationMethod: 'weighted_average' as unknown as 'WEIGHTED_AVERAGE',
    });
    assert.equal(weighted.stockValuationMethod, 'WEIGHTED_AVERAGE');
  });

  it('validates TAN, Primary GSTIN, Multi-State GSTIN branches, and default E-Way Bill threshold', () => {
    assert.equal(DEFAULT_EWAY_BILL_THRESHOLD, 50000);
    assert.equal(validateTanFormat('AHMA12345B'), true);
    assert.equal(validateTanFormat('BADTAN12'), false);

    const gjGstin = `24AABCM1234F1Z${computeGstinChecksumChar('24AABCM1234F1Z')}`;
    const mhGstin = `27AABCM1234F1Z${computeGstinChecksumChar('27AABCM1234F1Z')}`;

    const validCfg = normalizeF11FeatureConfig({
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: gjGstin,
      multiStateGstins: [
        {
          id: 'BR_1',
          stateCode: '27',
          stateName: 'Maharashtra',
          gstin: mhGstin,
          branchName: 'Mumbai Branch',
          invoicePrefix: 'MH/',
        },
      ],
      enableTDS: true,
      companyTan: 'AHMA12345B',
      defaultTdsSection: '194C',
      enableEWayBill: true,
      eWayBillThreshold: 50000,
    });
    assert.equal(validateF11FeatureConfig(validCfg).valid, true);

    // Duplicate GSTIN across primary + multi-state branch must fail validation
    const dupCfg = normalizeF11FeatureConfig({
      ...validCfg,
      multiStateGstins: [
        {
          id: 'BR_DUP',
          stateCode: '24',
          stateName: 'Gujarat',
          gstin: gjGstin,
          branchName: 'Duplicate HQ',
        },
      ],
    });
    const dupRes = validateF11FeatureConfig(dupCfg);
    assert.equal(dupRes.valid, false);
    assert.ok(Object.values(dupRes.errors).some((msg) => msg.includes('Duplicate GSTIN')));

    // Invalid TAN when TDS is enabled must fail validation
    const badTan = validateF11FeatureConfig(
      normalizeF11FeatureConfig({ enableTDS: true, companyTan: '12345INVALID' })
    );
    assert.equal(badTan.valid, false);
    assert.ok(badTan.errors.companyTan);
  });

  it('persists all 12 F11 toggles + stockValuationMethod inside encrypted company.anke and powers O(1) feature-gate helpers', async () => {
    clearCompanyFeatureConfigCache();
    const vault = new AnkeVaultEngine();

    const gjGstin = `24AABCV9988D1Z${computeGstinChecksumChar('24AABCV9988D1Z')}`;
    const kaGstin = `29AABCV9988D1Z${computeGstinChecksumChar('29AABCV9988D1Z')}`;

    const created = await persistCompanyProfile(
      {
        name: 'Vanguard Petrochem & Energy Pvt Ltd',
        mailingName: 'Vanguard Petrochem',
        address: 'GIDC Ankleshwar',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '393002',
        mobile: '9825012345',
        email: 'tax@vanguardpetro.in',
        gstin: gjGstin,
        pan: 'AABCV9988D',
        fyStart: '2026-04-01',
        passcode: '6420',
      },
      { vault, skipCloudSync: true }
    );

    const saved = await saveCompanyFeatureConfig(
      created.companyId,
      {
        enableBillWiseDetails: true,
        enableCostCenters: true,
        enableMultiGodown: true,
        enableBatchExpiry: true,
        stockValuationMethod: 'WEIGHTED_AVERAGE',
        enableGST: true,
        gstRegistrationType: 'Regular',
        primaryGstin: gjGstin,
        multiStateGstins: [
          {
            id: 'BR_KA',
            stateCode: '29',
            stateName: 'Karnataka',
            gstin: kaGstin,
            branchName: 'Bengaluru Warehouse',
            invoicePrefix: 'KA/',
          },
        ],
        enableGujaratVAT: true,
        enableTDS: true,
        companyTan: 'AHMV54321K',
        defaultTdsSection: '194J',
        enableTCS: false,
        enableEWayBill: true,
        eWayBillThreshold: 75000,
        enableEInvoice: true,
        enableMakerChecker: true,
        enableEditLog: true,
      },
      { vault, skipCloudSync: true }
    );

    // Central O(1) feature-gate checks immediately reflect saved state across all 12 flags
    assert.equal(isFeatureEnabled(created.companyId, 'enableBillWiseDetails'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableCostCenters'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableMultiGodown'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableBatchExpiry'), true);
    assert.equal(getStockValuationMethod(created.companyId), 'WEIGHTED_AVERAGE');
    assert.equal(isFeatureEnabled(created.companyId, 'enableGST'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableGujaratVAT'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableTDS'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableTCS'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableEWayBill'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableEInvoice'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableMakerChecker'), true);
    assert.equal(isFeatureEnabled(created.companyId, 'enableEditLog'), true);
    assert.equal(getCompanyFeatureConfig(created.companyId).eWayBillThreshold, 75000);
    assert.equal(getActiveCompanyFeatureFlags().defaultTdsSection, '194J');

    // Clear in-memory cache and reload directly from AES-256 encrypted company.anke
    clearCompanyFeatureConfigCache(created.companyId);
    const reloaded = await loadCompanyFeatureConfig(created.companyId, { vault });
    assert.deepEqual(reloaded, saved);
    assert.equal(reloaded.stockValuationMethod, 'WEIGHTED_AVERAGE');
    assert.equal(reloaded.enableMakerChecker, true);
    assert.equal(reloaded.enableEditLog, true);
    assert.equal(reloaded.multiStateGstins.length, 1);
    assert.equal(reloaded.multiStateGstins[0].gstin, kaGstin);

    // Verify company.anke retained original metadata and synced top-level feature flags
    const rawCompany = await vault.loadVaultPartition(created.companyId, 'company');
    assert.equal(rawCompany?.name, 'Vanguard Petrochem & Energy Pvt Ltd');
    const topFeatures = rawCompany?.features as Record<string, unknown>;
    assert.equal(topFeatures?.enableBillByBill, true);
    assert.equal(topFeatures?.enableCostCenters, true);
    assert.equal(topFeatures?.enableMultiGodown, true);
    assert.equal(topFeatures?.enableBatchExpiry, true);
    assert.equal(topFeatures?.enableGst, true);
    assert.equal(topFeatures?.enableTdsTcs, true);

    // Toggle operational, inventory, statutory & governance features off -> gates flip immediately
    await saveCompanyFeatureConfig(
      created.companyId,
      {
        enableBillWiseDetails: false,
        enableCostCenters: false,
        enableMultiGodown: false,
        enableBatchExpiry: false,
        stockValuationMethod: 'FIFO',
        enableGST: false,
        enableEWayBill: false,
        enableTDS: false,
        enableTCS: false,
        enableMakerChecker: false,
        enableEditLog: false,
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(isFeatureEnabled(created.companyId, 'enableBillWiseDetails'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableCostCenters'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableMultiGodown'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableBatchExpiry'), false);
    assert.equal(getStockValuationMethod(created.companyId), 'FIFO');
    assert.equal(isFeatureEnabled(created.companyId, 'enableGST'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableEWayBill'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableMakerChecker'), false);
    assert.equal(isFeatureEnabled(created.companyId, 'enableEditLog'), false);

    const rawAfter = await vault.loadVaultPartition(created.companyId, 'company');
    const topAfter = rawAfter?.features as Record<string, unknown>;
    assert.equal(topAfter?.enableBillByBill, false);
    assert.equal(topAfter?.enableCostCenters, false);
    assert.equal(topAfter?.enableMultiGodown, false);
    assert.equal(topAfter?.enableBatchExpiry, false);
    assert.equal(topAfter?.enableGst, false);
    assert.equal(topAfter?.enableTdsTcs, false);
  });
});
