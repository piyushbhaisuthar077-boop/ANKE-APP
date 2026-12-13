import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Stub CSS imports in Node tsx runner before loading UI-linked modules
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default "";' };
      }
      return nextLoad(url, context);
    },
  });
}

import type { AnkeVoucherRecord } from '../core/anke-accounting-engine';
import type { AnkeAccountGroup } from './chart-of-accounts';
import type { AnkeLedgerMasterRecord } from './ledger-master';
import type { AnkeBudgetRecord } from './voucher-numbering-costcenters-budgets';

function buildPlFixtureGroups(): AnkeAccountGroup[] {
  const ts = '2025-04-01T00:00:00.000Z';
  return [
    {
      id: 'grp_sales_accounts',
      name: 'Sales Accounts',
      parentGroupId: null,
      nature: 'INCOME',
      affectsGrossProfit: true,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_purchase_accounts',
      name: 'Purchase Accounts',
      parentGroupId: null,
      nature: 'EXPENSES',
      affectsGrossProfit: true,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_direct_expenses',
      name: 'Direct Expenses',
      parentGroupId: null,
      nature: 'EXPENSES',
      affectsGrossProfit: true,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_direct_incomes',
      name: 'Direct Incomes',
      parentGroupId: null,
      nature: 'INCOME',
      affectsGrossProfit: true,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_indirect_expenses',
      name: 'Indirect Expenses',
      parentGroupId: null,
      nature: 'EXPENSES',
      affectsGrossProfit: false,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_admin_expenses',
      name: 'Admin Overheads',
      parentGroupId: 'grp_indirect_expenses',
      nature: 'EXPENSES',
      affectsGrossProfit: false,
      isSystemDefault: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_indirect_incomes',
      name: 'Indirect Incomes',
      parentGroupId: null,
      nature: 'INCOME',
      affectsGrossProfit: false,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_stock_in_hand',
      name: 'Stock-in-Hand',
      parentGroupId: null,
      nature: 'ASSETS',
      affectsGrossProfit: false,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_bank_accounts',
      name: 'Bank Accounts',
      parentGroupId: null,
      nature: 'ASSETS',
      affectsGrossProfit: false,
      isSystemDefault: true,
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}

function makeLedger(
  id: string,
  name: string,
  groupId: string,
  openingBalance = 0,
  openingType: 'Dr' | 'Cr' = 'Dr',
): AnkeLedgerMasterRecord {
  return {
    id,
    name,
    groupId,
    group: groupId,
    parent: groupId,
    openingBalance,
    openingType,
    maintainBillByBill: false,
    creditLimit: 0,
    creditPeriodDays: 0,
    gstRegistrationType: 'UNREGISTERED',
    gstin: '',
    pan: '',
    state: 'Gujarat',
    stateCode: '24',
    address: '',
    email: '',
    mobile: '',
    bankName: '',
    bankAccountNo: '',
    ifscCode: '',
    createdAt: '2025-04-01T00:00:00.000Z',
    updatedAt: '2025-04-01T00:00:00.000Z',
  } as unknown as AnkeLedgerMasterRecord;
}

test('Profit & Loss: two-tier Trading & P&L accuracy, Debit/Credit Note netting, Rule 33 exclusions & Gross/Net Loss', async () => {
  const pl = await import('./profit-and-loss-report');

  const groups = buildPlFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_bank', 'SBI Current A/c', 'grp_bank_accounts', 500000, 'Dr'),
    makeLedger('led_stock', 'Opening Inventory Ledger', 'grp_stock_in_hand', 20000, 'Dr'),
    makeLedger('led_sales', 'Local GST Sales', 'grp_sales_accounts', 0, 'Cr'),
    makeLedger('led_purchases', 'Raw Material Purchases', 'grp_purchase_accounts', 0, 'Dr'),
    makeLedger('led_freight', 'Freight Inward', 'grp_direct_expenses', 0, 'Dr'),
    makeLedger('led_jobwork', 'Direct Jobwork Income', 'grp_direct_incomes', 0, 'Cr'),
    makeLedger('led_rent', 'Office Rent', 'grp_admin_expenses', 0, 'Dr'),
    makeLedger('led_interest', 'FD Interest Income', 'grp_indirect_incomes', 0, 'Cr'),
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // Sales: 210,000.00
    {
      id: 'v_s1',
      voucherType: 'Sales',
      date: '2025-05-10',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 210000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 210000 },
      ],
    },
    // Credit Note (Sales Return): 10,000.00 -> Net Sales = 200,000.00
    {
      id: 'v_cn1',
      voucherType: 'Credit Note',
      date: '2025-05-15',
      entries: [
        { ledgerId: 'led_sales', side: 'Dr', amount: 10000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 10000 },
      ],
    },
    // Purchases: 105,000.00
    {
      id: 'v_p1',
      voucherType: 'Purchase',
      date: '2025-05-05',
      entries: [
        { ledgerId: 'led_purchases', side: 'Dr', amount: 105000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 105000 },
      ],
    },
    // Debit Note (Purchase Return): 5,000.00 -> Net Purchases = 100,000.00
    {
      id: 'v_dn1',
      voucherType: 'Debit Note',
      date: '2025-05-08',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 5000 },
        { ledgerId: 'led_purchases', side: 'Cr', amount: 5000 },
      ],
    },
    // Direct Expense: 15,000.00
    {
      id: 'v_de1',
      voucherType: 'Payment',
      date: '2025-05-12',
      entries: [
        { ledgerId: 'led_freight', side: 'Dr', amount: 15000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 15000 },
      ],
    },
    // Direct Income: 5,000.00
    {
      id: 'v_di1',
      voucherType: 'Receipt',
      date: '2025-05-18',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 5000 },
        { ledgerId: 'led_jobwork', side: 'Cr', amount: 5000 },
      ],
    },
    // Indirect Expense: 32,500.50
    {
      id: 'v_ie1',
      voucherType: 'Payment',
      date: '2025-05-25',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 32500.5 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 32500.5 },
      ],
    },
    // Indirect Income: 7,500.50
    {
      id: 'v_ii1',
      voucherType: 'Receipt',
      date: '2025-05-28',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 7500.5 },
        { ledgerId: 'led_interest', side: 'Cr', amount: 7500.5 },
      ],
    },
    // EXCLUDED: PENDING_APPROVAL, Optional, Memorandum, Cancelled
    {
      id: 'v_excl_1',
      voucherType: 'Payment',
      date: '2025-05-29',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 99999 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 99999 },
      ],
    },
    {
      id: 'v_excl_2',
      voucherType: 'Journal',
      date: '2025-05-29',
      isOptional: true,
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 55555 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 55555 },
      ],
    },
    {
      id: 'v_excl_3',
      voucherType: 'Sales',
      date: '2025-05-29',
      cancelled: true,
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 77777 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 77777 },
      ],
    },
  ];

  // Accounts-only entity with Opening Stock 20,000 (from Stock-in-Hand ledger) & F12 Manual Closing Stock = 30,000
  const report = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    manualClosingStockOverride: 30000,
  });

  assert.equal(report.eligibleVoucherCount, 8);
  assert.equal(report.excludedVoucherCount, 3);

  // Trading Account Verification:
  // Debit side: Opening Stock (20,000) + Net Purchases (100,000) + Direct Exp (15,000) = 135,000
  // Credit side: Net Sales (200,000) + Direct Inc (5,000) + Closing Stock (30,000) = 235,000
  // Gross Profit c/d = 235,000 - 135,000 = 100,000 (50.00% of Net Sales)
  assert.equal(report.grossSales, 210000);
  assert.equal(report.salesReturnsCreditNotes, 10000);
  assert.equal(report.netSales, 200000);
  assert.equal(report.grossPurchases, 105000);
  assert.equal(report.purchaseReturnsDebitNotes, 5000);
  assert.equal(report.netPurchases, 100000);
  assert.equal(report.openingStock, 20000);
  assert.equal(report.closingStock, 30000);
  assert.equal(report.stockValuation.isManualOverride, true);
  assert.equal(report.costOfGoodsSold, 105000); // 20k + 100k + 15k - 30k
  assert.equal(report.grossProfitCd, 100000);
  assert.equal(report.grossLossCd, 0);
  assert.equal(report.grossProfitPercent, 50);
  assert.equal(report.tradingAccountTotal, 235000);

  // Profit & Loss Account Verification:
  // Credit: Gross Profit b/d (100,000) + Indirect Inc (7,500.50) = 107,500.50
  // Debit: Indirect Exp (32,500.50)
  // Net Profit = 107,500.50 - 32,500.50 = 75,000.00 (37.50% of Net Sales)
  assert.equal(report.netProfit, 75000);
  assert.equal(report.netLoss, 0);
  assert.equal(report.netProfitPercent, 37.5);
  assert.equal(report.profitAndLossTotal, 107500.5);
});

test('Profit & Loss: Rule 31 Automated Stock Valuation (FIFO vs WEIGHTED_AVERAGE) shifts COGS & Gross Profit accurately', async () => {
  const pl = await import('./profit-and-loss-report');

  const groups = buildPlFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_bank', 'HDFC Bank', 'grp_bank_accounts'),
    makeLedger('led_sales', 'Product Sales', 'grp_sales_accounts'),
    makeLedger('led_purchases', 'Product Purchases', 'grp_purchase_accounts'),
  ];

  // Opening Stock: 10 NOS @ ₹100 = ₹1,000.00
  const stockItems = [
    {
      id: 'item_bolt',
      name: 'Precision Steel Bolt',
      openingQty: 10,
      openingRate: 100,
      openingValue: 1000,
    },
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // Purchase 10 NOS @ ₹150 = ₹1,500.00 on May 2
    {
      id: 'v_buy',
      voucherType: 'Purchase',
      date: '2025-05-02',
      entries: [
        { ledgerId: 'led_purchases', side: 'Dr', amount: 1500 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 1500 },
      ],
      items: [{ itemId: 'item_bolt', itemName: 'Precision Steel Bolt', qty: 10, rate: 150 }],
    },
    // Sale 12 NOS @ ₹200 = ₹2,400.00 on May 10
    {
      id: 'v_sell',
      voucherType: 'Sales',
      date: '2025-05-10',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 2400 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 2400 },
      ],
      items: [{ itemId: 'item_bolt', itemName: 'Precision Steel Bolt', qty: 12, rate: 200 }],
    },
  ];

  // Under FIFO: 10 @ ₹100 + 2 @ ₹150 sold -> 8 NOS left @ ₹150 = ₹1,200.00 Closing Stock
  const fifoReport = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    stockItems,
    stockValuationMethod: 'FIFO',
    fyKey: '2025_26',
  });
  assert.equal(fifoReport.openingStock, 1000);
  assert.equal(fifoReport.closingStock, 1200);
  assert.equal(fifoReport.costOfGoodsSold, 1300); // 1000 + 1500 - 1200
  assert.equal(fifoReport.grossProfitCd, 1100); // 2400 - 1300

  // Under WEIGHTED_AVERAGE: avg cost = (1000 + 1500) / 20 = ₹125 -> 8 NOS left @ ₹125 = ₹1,000.00
  const wavgReport = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    stockItems,
    stockValuationMethod: 'WEIGHTED_AVERAGE',
    fyKey: '2025_26',
  });
  assert.equal(wavgReport.openingStock, 1000);
  assert.equal(wavgReport.closingStock, 1000);
  assert.equal(wavgReport.costOfGoodsSold, 1500); // 1000 + 1500 - 1000
  assert.equal(wavgReport.grossProfitCd, 900); // 2400 - 1500
});

test('Profit & Loss: Alt+C Q1 vs Q2 Columnar Comparison, Rule 49 Budget Variance, Rule 91 CSV sanitization & Print XSS safety', async () => {
  const pl = await import('./profit-and-loss-report');

  const groups = buildPlFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_bank', 'Bank A/c', 'grp_bank_accounts'),
    makeLedger('led_sales', '=SUM(1,2) Sales', 'grp_sales_accounts'),
    makeLedger('led_rent', '<script>xss()</script> +Rent', 'grp_admin_expenses'),
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // Q1 (Apr-Jun 2025): Sales 100,000, Rent 20,000 -> Net Profit 80,000
    {
      id: 'v_q1_s',
      voucherType: 'Sales',
      date: '2025-05-10',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 100000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 100000 },
      ],
    },
    {
      id: 'v_q1_e',
      voucherType: 'Payment',
      date: '2025-05-15',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 20000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 20000 },
      ],
    },
    // Q2 (Jul-Sep 2025): Sales 150,000, Rent 25,000 -> Net Profit 125,000
    {
      id: 'v_q2_s',
      voucherType: 'Sales',
      date: '2025-08-10',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 150000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 150000 },
      ],
    },
    {
      id: 'v_q2_e',
      voucherType: 'Payment',
      date: '2025-08-15',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 25000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 25000 },
      ],
    },
  ];

  const q1 = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    fromDate: '2025-04-01',
    toDate: '2025-06-30',
  });
  const q2 = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    fromDate: '2025-07-01',
    toDate: '2025-09-30',
  });
  const fullFy = pl.computeProfitAndLossReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
  });

  // Alt+C Columnar Comparison: Q2 vs Q1
  const cmp = pl.computeColumnarPeriodComparison({
    mode: 'Q1_VS_Q2',
    title: 'Q2 vs Q1',
    baseLabel: 'Q2',
    compareLabel: 'Q1',
    baseReport: q2,
    compareReport: q1,
  });

  const salesRow = cmp.rows.find((r) => r.rowKey === 'sales')!;
  assert.equal(salesRow.baseAmount, 150000);
  assert.equal(salesRow.compareAmount, 100000);
  assert.equal(salesRow.varianceAmount, 50000);
  assert.equal(salesRow.variancePercent, 50);
  assert.equal(salesRow.isFavorable, true);

  const indExpRow = cmp.rows.find((r) => r.rowKey === 'indirect_exp')!;
  assert.equal(indExpRow.varianceAmount, 5000);
  assert.equal(indExpRow.variancePercent, 25);
  assert.equal(indExpRow.isFavorable, false); // Higher expense is adverse

  const npRow = cmp.rows.find((r) => r.rowKey === 'net_profit')!;
  assert.equal(npRow.baseAmount, 125000);
  assert.equal(npRow.compareAmount, 80000);
  assert.equal(npRow.varianceAmount, 45000);
  assert.equal(npRow.variancePercent, 56.25);
  assert.equal(npRow.isFavorable, true);

  // Rule 49 Actual vs Budget Variance
  const budgets: AnkeBudgetRecord[] = [
    {
      id: 'bdg_sales',
      name: 'Annual Sales Target',
      targetType: 'GROUP',
      targetId: 'grp_sales_accounts',
      targetName: 'Sales Accounts',
      periodType: 'ANNUAL',
      fyKey: '2025_26',
      limitAmount: 200000,
      includeSubGroups: true,
      alertThresholdPercent: 80,
      active: true,
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2025-04-01T00:00:00.000Z',
    },
    {
      id: 'bdg_ind_exp',
      name: 'Indirect Expense Cap',
      targetType: 'GROUP',
      targetId: 'grp_indirect_expenses',
      targetName: 'Indirect Expenses',
      periodType: 'ANNUAL',
      fyKey: '2025_26',
      limitAmount: 40000,
      includeSubGroups: true,
      alertThresholdPercent: 80,
      active: true,
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2025-04-01T00:00:00.000Z',
    },
  ];

  const budgetVar = pl.computeBudgetVarianceComparison({
    report: fullFy,
    budgets,
    groups,
  });

  assert.equal(budgetVar.rows.length, 2);
  const bSales = budgetVar.rows.find((r) => r.targetId === 'grp_sales_accounts')!;
  assert.equal(bSales.actualAmount, 250000);
  assert.equal(bSales.varianceAmount, 50000); // Actual > Budget => Favourable
  assert.equal(bSales.status, 'FAVOURABLE');

  const bExp = budgetVar.rows.find((r) => r.targetId === 'grp_indirect_expenses')!;
  assert.equal(bExp.actualAmount, 45000); // Rolled up from child grp_admin_expenses!
  assert.equal(bExp.varianceAmount, -5000); // Over budget => Unfavourable
  assert.equal(bExp.status, 'UNFAVOURABLE');

  // Rule 91 CSV Formula Injection Sanitization & Print HTML XSS Escaping
  const csv = pl.exportProfitAndLossToCsv({
    report: fullFy,
    detailMode: 'DETAILED',
    showPercentOfSales: true,
    companyName: '@AnkeEvilCorp',
  });
  assert.ok(csv.includes("'@AnkeEvilCorp"));
  assert.ok(csv.includes("'=SUM(1,2) Sales"));

  const printHtml = pl.renderProfitAndLossPrintSheetHtml({
    companyName: '<b>Anke Corp</b>',
    report: fullFy,
    detailMode: 'DETAILED',
    showPercentOfSales: true,
  });
  assert.ok(!printHtml.includes('<script>xss()</script>'));
  assert.ok(printHtml.includes('&lt;script&gt;xss()&lt;/script&gt;'));
  assert.ok(printHtml.includes('&lt;b&gt;Anke Corp&lt;/b&gt;'));
});
