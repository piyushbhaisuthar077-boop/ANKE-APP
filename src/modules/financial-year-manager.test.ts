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

const {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeVaultEngine,
  createDefaultVoucherNumbering,
} = await import('../core/anke-vault-engine.ts');
const { persistCompanyProfile } = await import('./company-manager.ts');
const { saveCompanyFeatureConfig, clearCompanyFeatureConfigCache } = await import(
  './company-features-f11.ts'
);
const {
  applyWorkingPeriodRange,
  clearActivePeriodCache,
  computeClosingStockValuation,
  computeFinancialYearRolloverPreview,
  executeFinancialYearRollover,
  getActivePeriodContext,
  getFinancialYearBoundsFromKey,
  getNextFinancialYearBounds,
  listAvailableFinancialYears,
  renderAltF2PeriodDrawerHtml,
  renderFinancialYearRolloverHtml,
  switchActiveFinancialYear,
} = await import('./financial-year-manager.ts');

describe('Anke Cloud OS — Financial Year Rollover & Alt+F2 Period Switcher (Rules 10, 12, 23, 28, 31, 67, 100)', () => {
  it('computes accurate closing stock valuation under both FIFO and WEIGHTED_AVERAGE methods', () => {
    const stockItems = [
      {
        id: 'ITM_STEEL',
        name: 'MS Steel Rod',
        unit: 'KGS',
        openingQty: 10,
        openingRate: 100, // Opening value = ₹1,000
      },
    ];

    const vouchers = [
      {
        id: 'V_PUR_1',
        type: 'Purchase',
        date: '2025-05-10',
        items: [{ itemId: 'ITM_STEEL', qty: 10, rate: 160 }], // Purchase = ₹1,600 -> Total 20 @ avg ₹130
      },
      {
        id: 'V_SAL_1',
        type: 'Sales',
        date: '2025-06-15',
        items: [{ itemId: 'ITM_STEEL', qty: 12, rate: 220 }], // Remaining = 8 KGS
      },
    ];

    // FIFO: 10 @ 100 + 2 @ 160 consumed -> remaining 8 @ 160 = ₹1,280.00
    const fifo = computeClosingStockValuation(stockItems, vouchers, 'FIFO');
    assert.equal(fifo.items.length, 1);
    assert.equal(fifo.items[0].closingQty, 8);
    assert.equal(fifo.items[0].closingRate, 160);
    assert.equal(fifo.totalClosingStockValue, 1280);

    // WEIGHTED_AVERAGE: (1000 + 1600) / 20 = 130 -> remaining 8 @ 130 = ₹1,040.00
    const avg = computeClosingStockValuation(stockItems, vouchers, 'WEIGHTED_AVERAGE');
    assert.equal(avg.items[0].closingQty, 8);
    assert.equal(avg.items[0].closingRate, 130);
    assert.equal(avg.totalClosingStockValue, 1040);
  });

  it('executes full Financial Year Rollover, preserves prior vouchers_YYYY_YY.anke, carries BS ledgers, open bills, stock & net P&L, and resets Yearly counters', async () => {
    clearActivePeriodCache();
    clearCompanyFeatureConfigCache();
    const vault = new AnkeVaultEngine();

    // 1. Create isolated company starting FY 2025-26
    const created = await persistCompanyProfile(
      {
        name: 'Horizon Precision Castings Pvt Ltd',
        mailingName: 'Horizon Castings',
        address: 'GIDC Rajkot',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '360002',
        mobile: '9825099887',
        email: 'accounts@horizoncastings.in',
        gstin: '',
        pan: 'AABCH1234K',
        fyStart: '2025-04-01',
        passcode: '4821',
      },
      { vault, skipCloudSync: true }
    );
    const companyId = created.companyId;

    // Configure F11 stock valuation method as WEIGHTED_AVERAGE
    await saveCompanyFeatureConfig(
      companyId,
      { stockValuationMethod: 'WEIGHTED_AVERAGE' },
      { vault, skipCloudSync: true }
    );

    // Customize voucher numbering so JOURNAL is 'Never' restart at #42 while SALES/PURCHASE are 'Yearly'
    const compFile = await vault.loadVaultPartition(companyId, 'company');
    const numbering = createDefaultVoucherNumbering();
    numbering.JOURNAL = { ...numbering.JOURNAL, restartFrequency: 'Never', startingNumber: 1 };
    await vault.saveVaultPartition(
      companyId,
      'company',
      {
        ...compFile!,
        voucherNumbering: numbering,
        voucherCounters: {
          '2025_26': { SALES: 145, PURCHASE: 89, JOURNAL: 42 },
        },
      },
      { skipCloudSync: true }
    );

    // 2. Seed balanced Opening Trial Balance in masters.anke
    // Opening Dr: Cash ₹50,000 + Stock-in-Hand ₹10,000 = ₹60,000
    // Opening Cr: Capital ₹60,000
    await vault.saveVaultPartition(
      companyId,
      'masters',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId,
        groups: [],
        ledgers: [
          {
            id: 'LED_CAPITAL',
            name: 'Owner Capital A/c',
            group: 'Capital Account',
            openingBalance: 60000,
            openingType: 'Cr',
          },
          {
            id: 'LED_PL',
            name: 'Profit & Loss A/c',
            group: 'Reserves & Surplus',
            openingBalance: 0,
            openingType: 'Cr',
          },
          {
            id: 'LED_CASH',
            name: 'Cash-in-Hand',
            group: 'Cash-in-Hand',
            openingBalance: 50000,
            openingType: 'Dr',
          },
          {
            id: 'LED_STOCK',
            name: 'Stock-in-Hand',
            group: 'Stock-in-Hand',
            openingBalance: 10000,
            openingType: 'Dr',
          },
          {
            id: 'LED_DEBTOR_A',
            name: 'Mehta Engineering Works',
            group: 'Sundry Debtors',
            openingBalance: 0,
            openingType: 'Dr',
          },
          {
            id: 'LED_CREDITOR_B',
            name: 'Bharat Alloy Suppliers',
            group: 'Sundry Creditors',
            openingBalance: 0,
            openingType: 'Cr',
          },
          {
            id: 'LED_SALES',
            name: 'Local Sales',
            group: 'Sales Accounts',
            openingBalance: 0,
            openingType: 'Cr',
          },
          {
            id: 'LED_PURCHASE',
            name: 'Local Purchases',
            group: 'Purchase Accounts',
            openingBalance: 0,
            openingType: 'Dr',
          },
          {
            id: 'LED_RENT',
            name: 'Factory Rent',
            group: 'Indirect Expenses',
            openingBalance: 0,
            openingType: 'Dr',
          },
        ],
        costCenters: [],
        taxSlabs: [],
        priceLists: [],
        updatedAt: new Date().toISOString(),
      },
      { skipCloudSync: true }
    );

    // 3. Seed opening inventory: 100 PCS @ ₹100 = ₹10,000
    await vault.saveVaultPartition(
      companyId,
      'inventory',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId,
        stockItems: [
          {
            id: 'ITM_VALVE',
            name: 'Brass Valve 1-Inch',
            unit: 'PCS',
            openingQty: 100,
            openingRate: 100,
          },
        ],
        godowns: [],
        batches: [],
        boms: [],
        units: [],
        updatedAt: new Date().toISOString(),
      },
      { skipCloudSync: true }
    );

    // 4. Seed FY 2025-26 vouchers_2025_26.anke (strictly balanced Dr === Cr)
    const fy2526Vouchers = [
      // Purchase 100 PCS @ ₹140 = ₹14,000 from Bharat Alloy Suppliers (New Ref PUR/001)
      // Total stock = 200 PCS @ Weighted Avg ₹120
      {
        id: 'V1',
        voucherNo: 'PUR/001',
        type: 'Purchase',
        date: '2025-05-05',
        entries: [
          { ledgerId: 'LED_PURCHASE', side: 'Dr', amount: 14000 },
          {
            ledgerId: 'LED_CREDITOR_B',
            side: 'Cr',
            amount: 14000,
            billAllocations: [
              { refType: 'New Ref', billNo: 'PUR/001', amount: 14000, side: 'Cr', dueDate: '2025-06-04' },
            ],
          },
        ],
        items: [{ itemId: 'ITM_VALVE', qty: 100, rate: 140 }],
      },
      // Full payment of PUR/001 (must settle bill completely so it does NOT carry forward!)
      {
        id: 'V2',
        voucherNo: 'PMT/001',
        type: 'Payment',
        date: '2025-05-20',
        entries: [
          {
            ledgerId: 'LED_CREDITOR_B',
            side: 'Dr',
            amount: 14000,
            billAllocations: [{ refType: 'Agst Ref', billNo: 'PUR/001', amount: 14000, side: 'Dr' }],
          },
          { ledgerId: 'LED_CASH', side: 'Cr', amount: 14000 },
        ],
      },
      // Sales 120 PCS @ ₹200 = ₹24,000 to Mehta Engineering Works (New Ref INV/001)
      // Remaining stock = 80 PCS @ Weighted Avg ₹120 = ₹9,600
      {
        id: 'V3',
        voucherNo: 'INV/001',
        type: 'Sales',
        date: '2025-08-10',
        entries: [
          {
            ledgerId: 'LED_DEBTOR_A',
            side: 'Dr',
            amount: 24000,
            billAllocations: [
              { refType: 'New Ref', billNo: 'INV/001', amount: 24000, side: 'Dr', dueDate: '2025-09-09' },
            ],
          },
          { ledgerId: 'LED_SALES', side: 'Cr', amount: 24000 },
        ],
        items: [{ itemId: 'ITM_VALVE', qty: 120, rate: 200 }],
      },
      // Partial Receipt ₹15,000 against INV/001 -> ₹9,000 pending must carry forward!
      {
        id: 'V4',
        voucherNo: 'RCT/001',
        type: 'Receipt',
        date: '2025-09-01',
        entries: [
          { ledgerId: 'LED_CASH', side: 'Dr', amount: 15000 },
          {
            ledgerId: 'LED_DEBTOR_A',
            side: 'Cr',
            amount: 15000,
            billAllocations: [{ refType: 'Agst Ref', billNo: 'INV/001', amount: 15000, side: 'Cr' }],
          },
        ],
      },
      // Factory Rent paid in Cash ₹3,000
      {
        id: 'V5',
        voucherNo: 'PMT/002',
        type: 'Payment',
        date: '2025-11-01',
        entries: [
          { ledgerId: 'LED_RENT', side: 'Dr', amount: 3000 },
          { ledgerId: 'LED_CASH', side: 'Cr', amount: 3000 },
        ],
      },
    ];

    await vault.saveVaultPartition(
      companyId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId,
        fyKey: '2025_26',
        vouchers: fy2526Vouchers,
        billReferences: [],
        updatedAt: new Date().toISOString(),
      },
      { fy: '2025_26', skipCloudSync: true }
    );

    // 5. Preview & Execute Financial Year Rollover (FY 2025-26 -> FY 2026-27)
    const preview = await computeFinancialYearRolloverPreview(companyId, { vault });
    assert.equal(preview.sourceFy.fyKey, '2025_26');
    assert.equal(preview.targetFy.fyKey, '2026_27');
    assert.equal(preview.valuationMethod, 'WEIGHTED_AVERAGE');
    assert.equal(preview.stockValuation.totalClosingStockValue, 9600);
    // Net Profit = Sales (24,000) - Purchase (14,000) - Rent (3,000) + Stock Adj (9,600 - 10,000 = -400) = ₹6,600 Cr
    assert.equal(preview.netProfitOrLoss, 6600);
    // Exact 1-paisa Opening Trial Balance reconciliation!
    assert.equal(preview.openingDifference, 0);
    assert.equal(preview.openingTrialBalanceDebit, 66600); // Cash 48,000 + Debtor 9,000 + Stock 9,600 = 66,600
    assert.equal(preview.openingTrialBalanceCredit, 66600); // Capital 60,000 + P&L 6,600 = 66,600

    // Verify Rollover HTML rendering & XSS safety
    const rolloverHtml = renderFinancialYearRolloverHtml(preview);
    assert.ok(rolloverHtml.includes('Financial Year Rollover'));
    assert.ok(rolloverHtml.includes('FY 2025-26'));
    assert.ok(rolloverHtml.includes('FY 2026-27'));
    assert.ok(rolloverHtml.includes('INV/001'));

    const result = await executeFinancialYearRollover(companyId, {
      vault,
      skipCloudSync: true,
      userId: 'CA_ADMIN',
    });

    assert.equal(result.success, true);
    assert.equal(result.targetVoucherFileName, 'vouchers_2026_27.anke');
    assert.equal(result.sourceVoucherFileName, 'vouchers_2025_26.anke');
    assert.equal(result.carriedOpenBills, 1);
    assert.equal(result.closingStockValue, 9600);
    assert.equal(result.netProfitOrLoss, 6600);
    assert.equal(result.openingDifference, 0);
    assert.ok(result.resetVoucherTypes.includes('SALES'));
    assert.ok(result.resetVoucherTypes.includes('PURCHASE'));
    assert.ok(!result.resetVoucherTypes.includes('JOURNAL'));

    // 6. Verify prior year's vouchers_2025_26.anke remained 100% intact!
    const priorVouchers = await vault.loadVaultPartition(companyId, 'vouchers', { fy: '2025_26' });
    assert.equal((priorVouchers?.vouchers as unknown[]).length, 5);

    // 7. Verify new vouchers_2026_27.anke carries ONLY the ₹9,000 open bill INV/001
    const nextVouchers = await vault.loadVaultPartition(companyId, 'vouchers', { fy: '2026_27' });
    assert.equal((nextVouchers?.vouchers as unknown[]).length, 0);
    const carriedBills = nextVouchers?.billReferences as Array<Record<string, unknown>>;
    assert.equal(carriedBills.length, 1);
    assert.equal(carriedBills[0].billNo, 'INV/001');
    assert.equal(carriedBills[0].pendingAmount, 9000);
    assert.equal(carriedBills[0].side, 'Dr');
    assert.equal(carriedBills[0].carriedFromFy, '2025_26');

    // 8. Verify masters.anke openings updated cleanly while preserving FY 2025-26 snapshots
    const mastersAfter = await vault.loadVaultPartition(companyId, 'masters');
    const ledgersAfter = mastersAfter?.ledgers as Array<Record<string, unknown>>;
    const cashAfter = ledgersAfter.find((l) => l.id === 'LED_CASH');
    const debtorAfter = ledgersAfter.find((l) => l.id === 'LED_DEBTOR_A');
    const stockAfter = ledgersAfter.find((l) => l.id === 'LED_STOCK');
    const plAfter = ledgersAfter.find((l) => l.id === 'LED_PL');
    const salesAfter = ledgersAfter.find((l) => l.id === 'LED_SALES');

    assert.equal(cashAfter?.openingBalance, 48000); // 50,000 - 14,000 + 15,000 - 3,000
    assert.equal(debtorAfter?.openingBalance, 9000); // 24,000 - 15,000
    assert.equal(stockAfter?.openingBalance, 9600);
    assert.equal(plAfter?.openingBalance, 6600);
    assert.equal(plAfter?.openingType, 'Cr');
    assert.equal(salesAfter?.openingBalance, 0);

    // 9. Verify inventory.anke carried closing qty=80, rate=120, value=9600
    const invAfter = await vault.loadVaultPartition(companyId, 'inventory');
    const valveAfter = (invAfter?.stockItems as Array<Record<string, unknown>>)[0];
    assert.equal(valveAfter.openingQty, 80);
    assert.equal(valveAfter.openingRate, 120);
    assert.equal(valveAfter.openingValue, 9600);

    // 10. Verify company.anke FY updated, Yearly counters reset to 1, Never counter retained at 42
    const compAfter = await vault.loadVaultPartition(companyId, 'company');
    assert.equal(compAfter?.fyStart, '2026-04-01');
    assert.equal(compAfter?.fyEnd, '2027-03-31');
    const counters = (compAfter?.voucherCounters as Record<string, Record<string, number>>)['2026_27'];
    assert.equal(counters.SALES, 1);
    assert.equal(counters.PURCHASE, 1);
    assert.equal(counters.JOURNAL, 42);

    // 11. Verify edit_log.anke captured the immutable rollover audit entry
    const editLog = await vault.loadVaultPartition(companyId, 'edit_log');
    const entries = editLog?.entries as Array<Record<string, unknown>>;
    assert.ok(entries.some((e) => e.entityType === 'FINANCIAL_YEAR_ROLLOVER'));

    // 12. Alt+F2 Period Switcher discovers both FY partitions and switches cleanly
    const availableFys = await listAvailableFinancialYears(companyId, { vault });
    assert.deepEqual(
      availableFys.map((p) => p.fyKey),
      ['2026_27', '2025_26']
    );
    assert.equal(availableFys[1].voucherCount, 5);

    const switchedBack = await switchActiveFinancialYear(companyId, '2025_26', {
      vault,
      skipCloudSync: true,
    });
    assert.equal(switchedBack.fyKey, '2025_26');
    assert.equal(switchedBack.fromDate, '2025-04-01');
    assert.equal(switchedBack.toDate, '2026-03-31');
    assert.equal(getActivePeriodContext(companyId).fyKey, '2025_26');
  });

  it('supports Alt+F2 smart date shorthand (5, 5-12, +, -) and renders XSS-safe Left-Overlay Drawer HTML', () => {
    const base = {
      companyId: 'CMP_10001',
      fyKey: '2026_27',
      fyLabel: 'FY 2026-27',
      fyStart: '2026-04-01',
      fyEnd: '2027-03-31',
      fromDate: '2026-05-01',
      toDate: '2026-05-10',
    };

    // Smart shorthand: "5" -> 2026-05-05, "5-12" -> 2026-12-05
    const range1 = applyWorkingPeriodRange('CMP_10001', '5', '5-12', { basePeriod: base });
    assert.equal(range1.fromDate, '2026-05-05');
    assert.equal(range1.toDate, '2026-12-05');
    assert.equal(range1.fyKey, '2026_27');

    // Relative shorthand: "+" and "-"
    const range2 = applyWorkingPeriodRange('CMP_10001', '-', '+', { basePeriod: range1 });
    assert.equal(range2.fromDate, '2026-05-04');
    assert.equal(range2.toDate, '2026-12-06');

    // Inverted range throws clear validation error
    assert.throws(() => {
      applyWorkingPeriodRange('CMP_10001', '2026-12-10', '2026-05-01', { basePeriod: base });
    }, /cannot be after To Date/);

    // Helper bounds checks
    assert.equal(getFinancialYearBoundsFromKey('2025_26').fyStart, '2025-04-01');
    assert.equal(getNextFinancialYearBounds('2025_26').fyKey, '2026_27');

    // Drawer HTML rendering & XSS protection
    const drawerHtml = renderAltF2PeriodDrawerHtml(
      range2,
      [
        {
          fyKey: '2026_27',
          fyLabel: 'FY 2026-27',
          fyStart: '2026-04-01',
          fyEnd: '2027-03-31',
          fileName: 'vouchers_2026_27.anke',
          voucherCount: 12,
          isCurrent: true,
          hasVaultPartition: true,
        },
      ],
      'Zenith <img src=x onerror=alert(1)> Traders'
    );
    assert.ok(drawerHtml.includes('Alt+F2: Change Period &amp; Financial Year'));
    assert.ok(drawerHtml.includes('vouchers_2026_27.anke'));
    assert.ok(drawerHtml.includes('Zenith &lt;img src=x onerror=alert(1)&gt; Traders'));
    assert.ok(!drawerHtml.includes('<img src=x onerror=alert(1)>'));
  });
});
