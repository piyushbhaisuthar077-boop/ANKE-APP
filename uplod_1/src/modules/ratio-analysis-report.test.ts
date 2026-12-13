import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

// Register CSS stub hook before dynamically importing UI-backed modules
if (typeof Module.registerHooks === 'function') {
  Module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export default "";',
        };
      }
      return nextLoad(url, context);
    },
  });
}

import type { AnkeAccountGroup } from './chart-of-accounts';
import type { AnkeLedgerRecord, AnkeVoucherRecord } from '../core/anke-accounting-engine';

function buildRatioFixtureGroups(): AnkeAccountGroup[] {
  const ts = '2025-04-01T00:00:00.000Z';
  const make = (
    id: string,
    name: string,
    nature: AnkeAccountGroup['nature'],
    parentGroupId: string | null = null,
    affectsGrossProfit = false
  ): AnkeAccountGroup => ({
    id,
    name,
    nature,
    parentGroupId,
    affectsGrossProfit,
    isSystemDefault: true,
    createdAt: ts,
    updatedAt: ts,
  });

  return [
    make('capital_account', 'Capital Account', 'LIABILITIES'),
    make('reserves_and_surplus', 'Reserves & Surplus', 'LIABILITIES', 'capital_account'),
    make('loans_liability', 'Loans (Liability)', 'LIABILITIES'),
    make('secured_loans', 'Secured Loans', 'LIABILITIES', 'loans_liability'),
    make('current_liabilities', 'Current Liabilities', 'LIABILITIES'),
    make('sundry_creditors', 'Sundry Creditors', 'LIABILITIES', 'current_liabilities'),
    make('fixed_assets', 'Fixed Assets', 'ASSETS'),
    make('current_assets', 'Current Assets', 'ASSETS'),
    make('bank_accounts', 'Bank Accounts', 'ASSETS', 'current_assets'),
    make('sundry_debtors', 'Sundry Debtors', 'ASSETS', 'current_assets'),
    make('sales_accounts', 'Sales Accounts', 'INCOME', null, true),
    make('purchase_accounts', 'Purchase Accounts', 'EXPENSES', null, true),
    make('indirect_expenses', 'Indirect Expenses', 'EXPENSES', null, false),
  ];
}

test('Domain 8 Ratio Analysis: exact 0.01 Liquidity, Profitability, Solvency & Cash Conversion Cycle from live BS & P&L', async () => {
  const { computeCompanyFinancialRatios, filterRatiosByCategory } = await import(
    './ratio-analysis-report'
  );

  const groups = buildRatioFixtureGroups();

  // Balanced Opening Books (Total Dr = 20,00,000; Total Cr = 20,00,000)
  // Capital: 14,00,000 Cr | Reserves: 2,00,000 Cr | Secured Loan: 4,00,000 Cr
  // Fixed Assets (Machinery): 10,00,000 Dr | Cash/Bank: 10,00,000 Dr
  const ledgers: AnkeLedgerRecord[] = [
    {
      id: 'L_CAP',
      name: 'Proprietor Capital',
      groupId: 'capital_account',
      openingBalance: 1_400_000,
      openingType: 'Cr',
    },
    {
      id: 'L_RES',
      name: 'General Reserve',
      groupId: 'reserves_and_surplus',
      openingBalance: 200_000,
      openingType: 'Cr',
    },
    {
      id: 'L_LOAN',
      name: 'HDFC Term Loan',
      groupId: 'secured_loans',
      openingBalance: 400_000,
      openingType: 'Cr',
    },
    {
      id: 'L_FA',
      name: 'Plant & Machinery',
      groupId: 'fixed_assets',
      openingBalance: 1_000_000,
      openingType: 'Dr',
    },
    {
      id: 'L_BANK',
      name: 'State Bank Current A/c',
      groupId: 'bank_accounts',
      openingBalance: 1_000_000,
      openingType: 'Dr',
    },
    {
      id: 'L_DEBTOR',
      name: 'Apex Distributors',
      groupId: 'sundry_debtors',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'L_CREDITOR',
      name: 'Bharat Steel Suppliers',
      groupId: 'sundry_creditors',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'L_SALES',
      name: 'Local Sales',
      groupId: 'sales_accounts',
      openingBalance: 0,
      openingType: 'Cr',
    },
    {
      id: 'L_PURCH',
      name: 'Raw Material Purchases',
      groupId: 'purchase_accounts',
      openingBalance: 0,
      openingType: 'Dr',
    },
    {
      id: 'L_RENT',
      name: 'Office Rent & Salaries',
      groupId: 'indirect_expenses',
      openingBalance: 0,
      openingType: 'Dr',
    },
  ];

  // Finalized FY 2025-26 Vouchers (365 days: 2025-04-01 to 2026-03-31)
  // 1. Purchase on credit: ₹12,00,000 -> Purchases Dr 12L, Creditor Cr 12L
  // 2. Partial Vendor Payment: ₹9,00,000 -> Creditor Dr 9L, Bank Cr 9L (Closing Creditor = 3L)
  // 3. Sales on credit: ₹20,00,000 -> Debtor Dr 20L, Sales Cr 20L
  // 4. Partial Customer Receipt: ₹17,50,000 -> Bank Dr 17.5L, Debtor Cr 17.5L (Closing Debtor = 2.5L)
  // 5. Indirect Expenses paid by Bank: ₹3,00,000 -> Rent Dr 3L, Bank Cr 3L
  // 6. Pending Approval voucher (MUST BE EXCLUDED per Rule 33)
  const vouchers: AnkeVoucherRecord[] = [
    {
      id: 'V1',
      voucherNo: 'PUR/001',
      voucherType: 'Purchase',
      date: '2025-05-10',
      entries: [
        { ledgerId: 'L_PURCH', side: 'Dr', amount: 1_200_000 },
        { ledgerId: 'L_CREDITOR', side: 'Cr', amount: 1_200_000 },
      ],
    },
    {
      id: 'V2',
      voucherNo: 'PAY/001',
      voucherType: 'Payment',
      date: '2025-06-15',
      entries: [
        { ledgerId: 'L_CREDITOR', side: 'Dr', amount: 900_000 },
        { ledgerId: 'L_BANK', side: 'Cr', amount: 900_000 },
      ],
    },
    {
      id: 'V3',
      voucherNo: 'SAL/001',
      voucherType: 'Sales',
      date: '2025-08-20',
      entries: [
        { ledgerId: 'L_DEBTOR', side: 'Dr', amount: 2_000_000 },
        { ledgerId: 'L_SALES', side: 'Cr', amount: 2_000_000 },
      ],
    },
    {
      id: 'V4',
      voucherNo: 'REC/001',
      voucherType: 'Receipt',
      date: '2025-10-05',
      entries: [
        { ledgerId: 'L_BANK', side: 'Dr', amount: 1_750_000 },
        { ledgerId: 'L_DEBTOR', side: 'Cr', amount: 1_750_000 },
      ],
    },
    {
      id: 'V5',
      voucherNo: 'PAY/002',
      voucherType: 'Payment',
      date: '2026-01-12',
      entries: [
        { ledgerId: 'L_RENT', side: 'Dr', amount: 300_000 },
        { ledgerId: 'L_BANK', side: 'Cr', amount: 300_000 },
      ],
    },
    {
      id: 'V_EXCLUDED',
      voucherNo: 'SAL/999',
      voucherType: 'Sales',
      date: '2026-02-01',
      status: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: 'L_DEBTOR', side: 'Dr', amount: 5_000_000 },
        { ledgerId: 'L_SALES', side: 'Cr', amount: 5_000_000 },
      ],
    },
  ];

  // Closing Stock override = ₹2,00,000 (Opening Stock = 0 -> Average Inventory = ₹2,00,000)
  // Expected Core Figures:
  //   Bank Closing = 10L - 9L + 17.5L - 3L = 15.5L
  //   Debtors Closing = 2.5L
  //   Closing Stock = 2.0L
  //   Current Assets = 15.5L + 2.5L + 2.0L = 20.0L
  //   Current Liabilities (Creditors) = 3.0L
  //   Quick Assets = 20.0L - 2.0L = 18.0L
  //   Net Working Capital = 20.0L - 3.0L = 17.0L
  //   Net Sales = 20.0L | Net Purchases = 12.0L | COGS = 0 + 12L - 2L = 10.0L
  //   Gross Profit = 20L - 10L = 10.0L (50.00%)
  //   Indirect Expenses = 3.0L (15.00% of Net Sales)
  //   Net Profit = 10L - 3L = 7.0L (35.00% of Net Sales)
  //   Capital + Reserves = 16.0L -> ROE = (7L / 16L) * 100 = 43.75%
  //   Owner's Equity = 16L + 7L = 23.0L
  //   Outside Liabilities = Loans (4L) + Current Liabilities (3L) = 7.0L
  //   Total Assets = Fixed Assets (10L) + Current Assets (20L) = 30.0L
  //   Debt-to-Equity = 7L / 23L = 0.30 : 1
  //   Proprietary Ratio = (23L / 30L) * 100 = 76.67%
  //   Inventory Turnover = 10L / 2L = 5.00x -> DIO = 365 / 5 = 73.00 Days (WATCH)
  //   Debtor Turnover = 20L / 2.5L = 8.00x -> DSO = 365 / 8 = 45.63 Days (WATCH)
  //   Creditor Turnover = 12L / 3L = 4.00x -> DPO = 365 / 4 = 91.25 Days (WATCH)
  //   Cash Conversion Cycle = 73.00 + 45.63 - 91.25 = 27.38 Days (HEALTHY)
  const report = computeCompanyFinancialRatios({
    ledgers,
    groups,
    vouchers,
    manualClosingStockOverride: 200_000,
    fyKey: '2025_26',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });

  assert.equal(report.eligibleVoucherCount, 5);
  assert.equal(report.excludedVoucherCount, 1);
  assert.equal(report.periodDays, 365);

  const get = (id: string) => {
    const item = report.ratiosById.get(id);
    assert.ok(item, `Expected ratio ${id} to exist`);
    return item;
  };

  // Liquidity
  assert.equal(get('current_ratio').value, 6.67);
  assert.equal(get('current_ratio').displayValue, '6.67 : 1');
  assert.equal(get('current_ratio').status, 'HEALTHY');

  assert.equal(get('quick_ratio').value, 6.0);
  assert.equal(get('quick_ratio').displayValue, '6.00 : 1');
  assert.equal(get('quick_ratio').status, 'HEALTHY');

  assert.equal(get('net_working_capital').value, 1_700_000);
  assert.equal(get('net_working_capital').status, 'HEALTHY');

  // Profitability
  assert.equal(get('gross_profit_margin').value, 50);
  assert.equal(get('gross_profit_margin').status, 'HEALTHY');
  assert.equal(get('net_profit_margin').value, 35);
  assert.equal(get('net_profit_margin').status, 'HEALTHY');
  assert.equal(get('operating_expense_ratio').value, 15);
  assert.equal(get('operating_expense_ratio').status, 'HEALTHY');
  assert.equal(get('return_on_equity').value, 43.75);
  assert.equal(get('return_on_equity').status, 'HEALTHY');

  // Solvency
  assert.equal(get('debt_to_equity').value, 0.3);
  assert.equal(get('debt_to_equity').status, 'HEALTHY');
  assert.equal(get('proprietary_ratio').value, 76.67);
  assert.equal(get('proprietary_ratio').status, 'HEALTHY');

  // Working Capital & Cash Conversion Cycle
  assert.equal(get('inventory_turnover').value, 5);
  assert.equal(get('inventory_holding_days').value, 73);
  assert.equal(get('inventory_holding_days').status, 'WATCH');

  assert.equal(get('debtor_turnover').value, 8);
  assert.equal(get('average_collection_period').value, 45.63);
  assert.equal(get('average_collection_period').status, 'WATCH');

  assert.equal(get('creditor_turnover').value, 4);
  assert.equal(get('average_payment_period').value, 91.25);
  assert.equal(get('average_payment_period').status, 'WATCH');

  assert.equal(get('cash_conversion_cycle').value, 27.38);
  assert.equal(get('cash_conversion_cycle').status, 'HEALTHY');
  assert.equal(report.cashConversionCycleDays, 27.38);

  // Filter Health Warnings returns the 3 WATCH items
  const warnings = filterRatiosByCategory(report.ratios, 'HEALTH_WARNINGS');
  assert.equal(warnings.length, 3);
  assert.equal(report.watchCount, 3);
  assert.equal(report.criticalCount, 0);
  assert.equal(report.healthyCount, 13);
});

test('Domain 8 Ratio Analysis: strict division-by-zero N/A guard with zero NaN or Infinity', async () => {
  const { computeCompanyFinancialRatios, safeDivideRatio } = await import(
    './ratio-analysis-report'
  );

  assert.equal(safeDivideRatio(100, 0), null);
  assert.equal(safeDivideRatio(100, -50), null);
  assert.equal(safeDivideRatio(Number.NaN, 10), null);
  assert.equal(safeDivideRatio(10, Number.POSITIVE_INFINITY), null);

  const report = computeCompanyFinancialRatios({
    ledgers: [],
    groups: buildRatioFixtureGroups(),
    vouchers: [],
    fyKey: '2025_26',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });

  assert.equal(report.ratios.length, 16);
  for (const r of report.ratios) {
    assert.equal(r.value, null, `Ratio ${r.id} should be null when books are empty`);
    assert.equal(r.displayValue, 'N/A', `Ratio ${r.id} displayValue must be N/A`);
    assert.equal(r.status, 'NA', `Ratio ${r.id} status must be NA`);
    assert.equal(r.statusLabel, 'N/A');
    assert.ok(!r.displayValue.includes('NaN'));
    assert.ok(!r.displayValue.includes('Infinity'));
  }
  assert.equal(report.naCount, 16);
  assert.equal(report.cashConversionCycleDays, null);
});

test('Domain 8 Ratio Analysis: formula component drill-down links, Rule 91 CSV neutralization & A4 Print XSS escaping', async () => {
  const {
    computeCompanyFinancialRatios,
    exportRatioAnalysisToCsv,
    renderRatioAnalysisPrintSheetHtml,
  } = await import('./ratio-analysis-report');

  const report = computeCompanyFinancialRatios({
    ledgers: [
      {
        id: 'L_CAP',
        name: 'Capital',
        groupId: 'capital_account',
        openingBalance: 100_000,
        openingType: 'Cr',
      },
      {
        id: 'L_BANK',
        name: 'Bank',
        groupId: 'bank_accounts',
        openingBalance: 100_000,
        openingType: 'Dr',
      },
    ],
    groups: buildRatioFixtureGroups(),
    vouchers: [],
    fyKey: '2025_26',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });

  // Verify drill-down component links across Balance Sheet & Profit & Loss
  const currentRatio = report.ratiosById.get('current_ratio')!;
  assert.equal(currentRatio.components.length, 2);
  assert.equal(currentRatio.components[0].targetReport, 'BALANCE_SHEET');
  assert.equal(currentRatio.components[0].headKey, 'CURRENT_ASSETS');
  assert.equal(currentRatio.components[1].headKey, 'CURRENT_LIABILITIES');

  const roe = report.ratiosById.get('return_on_equity')!;
  assert.equal(roe.components[0].targetReport, 'PROFIT_AND_LOSS');
  assert.equal(roe.components[1].targetReport, 'BALANCE_SHEET');

  // Rule 91: CSV formula injection protection (`=`, `+`, `-`, `@`)
  const csv = exportRatioAnalysisToCsv({
    companyName: '=HYPERLINK("https://evil.example","Click")',
    report,
    activeCategory: 'ALL',
  });
  assert.ok(csv.includes("'=HYPERLINK"), 'Leading = must be neutralized with leading single quote');
  assert.ok(!csv.includes(',=HYPERLINK'), 'Raw formula must never appear unescaped in CSV');

  // Rule 91: Print HTML XSS escaping
  const printHtml = renderRatioAnalysisPrintSheetHtml({
    companyName: '<script>alert("xss")</script> & Co.',
    report,
    activeCategory: 'ALL',
  });
  assert.ok(!printHtml.includes('<script>'), 'Raw <script> tag must be escaped in print HTML');
  assert.ok(printHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Co.'));
});
