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

function buildBsFixtureGroups(): AnkeAccountGroup[] {
  const ts = '2025-04-01T00:00:00.000Z';
  const make = (
    id: string,
    name: string,
    nature: AnkeAccountGroup['nature'],
    parentGroupId: string | null = null,
    affectsGrossProfit = false,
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
    make('GRP_CAPITAL_ACCOUNT', 'Capital Account', 'LIABILITIES'),
    make('GRP_RESERVES_SURPLUS', 'Reserves & Surplus', 'LIABILITIES', 'GRP_CAPITAL_ACCOUNT'),
    make('GRP_LOANS_LIABILITY', 'Loans (Liability)', 'LIABILITIES'),
    make('GRP_SECURED_LOANS', 'Secured Loans', 'LIABILITIES', 'GRP_LOANS_LIABILITY'),
    make('GRP_CURRENT_LIABILITIES', 'Current Liabilities', 'LIABILITIES'),
    make('GRP_SUNDRY_CREDITORS', 'Sundry Creditors', 'LIABILITIES', 'GRP_CURRENT_LIABILITIES'),
    make('GRP_DUTIES_TAXES', 'Duties & Taxes', 'LIABILITIES', 'GRP_CURRENT_LIABILITIES'),
    make('GRP_FIXED_ASSETS', 'Fixed Assets', 'ASSETS'),
    make('GRP_INVESTMENTS', 'Investments', 'ASSETS'),
    make('GRP_CURRENT_ASSETS', 'Current Assets', 'ASSETS'),
    make('GRP_STOCK_IN_HAND', 'Stock-in-Hand', 'ASSETS', 'GRP_CURRENT_ASSETS'),
    make('GRP_SUNDRY_DEBTORS', 'Sundry Debtors', 'ASSETS', 'GRP_CURRENT_ASSETS'),
    make('GRP_CASH_IN_HAND', 'Cash-in-Hand', 'ASSETS', 'GRP_CURRENT_ASSETS'),
    make('GRP_BANK_ACCOUNTS', 'Bank Accounts', 'ASSETS', 'GRP_CURRENT_ASSETS'),
    make('GRP_LOANS_ADVANCES_ASSET', 'Loans & Advances (Asset)', 'ASSETS', 'GRP_CURRENT_ASSETS'),
    make('GRP_MISC_EXPENSES_ASSET', 'Misc. Expenses (ASSET)', 'ASSETS'),
    make('GRP_SALES_ACCOUNTS', 'Sales Accounts', 'INCOME', null, true),
    make('GRP_PURCHASE_ACCOUNTS', 'Purchase Accounts', 'EXPENSES', null, true),
    make('GRP_INDIRECT_EXPENSES', 'Indirect Expenses', 'EXPENSES', null, false),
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
    state: 'Maharashtra',
    stateCode: '27',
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

test('Balance Sheet: exact Assets === Liabilities reconciliation with P&L Net Profit, FIFO Closing Stock, Duties & Taxes split, Staff Salary Advance & Net Working Capital', async () => {
  const bs = await import('./balance-sheet-report');

  const groups = buildBsFixtureGroups();
  // Opening Balances:
  // Liabilities (Cr): Capital 500,000 + General Reserve 50,000 + Opening P&L 25,000 + Term Loan 100,000 + Creditors 25,000 = 700,000
  // Assets (Dr): Plant & Machinery 300,000 + Mutual Fund Inv 50,000 + Bank 250,000 + Cash 20,000 + Stock-in-Hand 50,000 + Staff Salary Advance 10,000 + Misc Exp 20,000 = 700,000
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', 'Anke Equity Capital', 'GRP_CAPITAL_ACCOUNT', 500000, 'Cr'),
    makeLedger('led_reserve', 'General Reserve', 'GRP_RESERVES_SURPLUS', 50000, 'Cr'),
    makeLedger('led_pl_open', 'Profit & Loss A/c', 'GRP_RESERVES_SURPLUS', 25000, 'Cr'),
    makeLedger('led_loan', 'HDFC Term Loan', 'GRP_SECURED_LOANS', 100000, 'Cr'),
    makeLedger('led_creditor', 'Apex Steel Suppliers', 'GRP_SUNDRY_CREDITORS', 25000, 'Cr'),
    makeLedger('led_out_gst', 'Output IGST 18%', 'GRP_DUTIES_TAXES', 0, 'Cr'),
    makeLedger('led_in_gst', 'Input IGST 18%', 'GRP_DUTIES_TAXES', 0, 'Dr'),
    makeLedger('led_fixed', 'CNC Plant & Machinery', 'GRP_FIXED_ASSETS', 300000, 'Dr'),
    makeLedger('led_invest', 'Treasury Liquid Fund', 'GRP_INVESTMENTS', 50000, 'Dr'),
    makeLedger('led_bank', 'ICICI Main Bank', 'GRP_BANK_ACCOUNTS', 250000, 'Dr'),
    makeLedger('led_cash', 'Petty Cash', 'GRP_CASH_IN_HAND', 20000, 'Dr'),
    makeLedger('led_stock', 'Inventory Stock-in-Hand', 'GRP_STOCK_IN_HAND', 50000, 'Dr'),
    makeLedger('led_debtor', 'Zenith Retail Mart', 'GRP_SUNDRY_DEBTORS', 0, 'Dr'),
    makeLedger('led_staff_adv', 'Staff Salary Advance (Ramesh)', 'GRP_LOANS_ADVANCES_ASSET', 10000, 'Dr'),
    makeLedger('led_misc', 'Preliminary Expenses', 'GRP_MISC_EXPENSES_ASSET', 20000, 'Dr'),
    makeLedger('led_sales', 'Product Sales', 'GRP_SALES_ACCOUNTS', 0, 'Cr'),
    makeLedger('led_purchases', 'Material Purchases', 'GRP_PURCHASE_ACCOUNTS', 0, 'Dr'),
    makeLedger('led_rent', 'Office Rent', 'GRP_INDIRECT_EXPENSES', 0, 'Dr'),
  ];

  // Stock item matching Stock-in-Hand opening: 50 units @ ₹1,000 = ₹50,000
  const stockItems = [
    {
      id: 'item_motor',
      name: 'Servo Motor Unit',
      openingQty: 50,
      openingRate: 1000,
      openingValue: 50000,
    },
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // Purchase 20 units @ ₹1,200 = ₹24,000 + Input IGST ₹4,320 = ₹28,320 from Creditor
    {
      id: 'v_pur',
      voucherType: 'Purchase',
      date: '2025-05-05',
      entries: [
        { ledgerId: 'led_purchases', side: 'Dr', amount: 24000 },
        { ledgerId: 'led_in_gst', side: 'Dr', amount: 4320 },
        { ledgerId: 'led_creditor', side: 'Cr', amount: 28320 },
      ],
      items: [{ itemId: 'item_motor', itemName: 'Servo Motor Unit', qty: 20, rate: 1200 }],
    },
    // Sale 60 units @ ₹1,600 = ₹96,000 + Output IGST ₹17,280 = ₹113,280 to Debtor
    // Under FIFO: 50 @ 1000 + 10 @ 1200 sold -> 10 units left @ ₹1,200 = ₹12,000 Closing Stock!
    {
      id: 'v_sal',
      voucherType: 'Sales',
      date: '2025-06-10',
      entries: [
        { ledgerId: 'led_debtor', side: 'Dr', amount: 113280 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 96000 },
        { ledgerId: 'led_out_gst', side: 'Cr', amount: 17280 },
      ],
      items: [{ itemId: 'item_motor', itemName: 'Servo Motor Unit', qty: 60, rate: 1600 }],
    },
    // Indirect Expense: Rent ₹15,000 paid via Bank
    {
      id: 'v_rent',
      voucherType: 'Payment',
      date: '2025-06-20',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 15000 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 15000 },
      ],
    },
    // EXCLUDED: PENDING_APPROVAL & Cancelled vouchers must never pollute Balance Sheet
    {
      id: 'v_pending',
      voucherType: 'Payment',
      date: '2025-06-22',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 88888 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 88888 },
      ],
    },
    {
      id: 'v_cancel',
      voucherType: 'Sales',
      date: '2025-06-25',
      cancelled: true,
      entries: [
        { ledgerId: 'led_debtor', side: 'Dr', amount: 77777 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 77777 },
      ],
    },
  ];

  const report = bs.computeBalanceSheetReport({
    ledgers,
    groups,
    vouchers,
    stockItems,
    stockValuationMethod: 'FIFO',
    fyKey: '2025_26',
    asOfDate: '2025-06-30',
  });

  // Exact Reconciliation Check: Total Liabilities === Total Assets to 0.01 paisa!
  assert.equal(report.isBalanced, true);
  assert.equal(report.differencePaise, 0);
  assert.equal(report.totalLiabilities, report.totalAssets);
  assert.equal(report.openingDiffLine, null);

  // Verify FIFO Closing Stock embedded in Current Assets
  assert.equal(report.closingStockValue, 12000);

  // Verify Linked Profit & Loss A/c:
  // COGS = 50,000 + 24,000 - 12,000 = 62,000 -> GP = 96,000 - 62,000 = 34,000
  // Net Profit = 34,000 - 15,000 = 19,000
  // Total P&L = Opening 25,000 + Current 19,000 = 44,000 (Liability side)
  assert.equal(report.profitAndLossLink.openingPlBalance, 25000);
  assert.equal(report.profitAndLossLink.currentPeriodNetProfit, 19000);
  assert.equal(report.profitAndLossLink.totalPlBalance, 44000);
  assert.equal(report.profitAndLossLink.side, 'LIABILITY');

  // Verify Duties & Taxes Net Payable Split: Output 17,280 - Input 4,320 = 12,960 Net Payable
  assert.equal(report.dutiesAndTaxesSplit.grossPayable, 17280);
  assert.equal(report.dutiesAndTaxesSplit.grossReceivable, 4320);
  assert.equal(report.dutiesAndTaxesSplit.netSide, 'PAYABLE');
  assert.equal(report.dutiesAndTaxesSplit.netAmount, 12960);

  // Verify Staff Salary Advance (Rule 55) & Working Capital (Rule 58)
  assert.equal(report.staffSalaryAdvanceTotal, 10000);
  // Current Assets = Bank (235,000) + Cash (20,000) + Debtor (113,280) + Closing Stock (12,000) + Staff Advance (10,000) = 390,280
  // Current Liabilities = Creditor (53,320) + Duties Net Payable (12,960) = 66,280
  assert.equal(report.currentAssetsTotal, 390280);
  assert.equal(report.currentLiabilitiesTotal, 66280);
  assert.equal(report.netWorkingCapital, 324000);
  assert.ok(report.currentRatio !== null && report.currentRatio > 5.8);
});

test('Balance Sheet: Rule 69 Opening Balance Difference Guard, Net ITC Receivable Asset split & Net Loss placement', async () => {
  const bs = await import('./balance-sheet-report');

  const groups = buildBsFixtureGroups();
  // Unbalanced opening: Capital 100,000 Cr vs Bank 140,000 Dr -> Diff in Opening Balances = 40,000 Cr (Liability side)
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', 'Founder Capital', 'GRP_CAPITAL_ACCOUNT', 100000, 'Cr'),
    makeLedger('led_bank', 'HDFC Bank', 'GRP_BANK_ACCOUNTS', 140000, 'Dr'),
    makeLedger('led_in_gst', 'Input CGST', 'GRP_DUTIES_TAXES', 0, 'Dr'),
    makeLedger('led_rent', 'Studio Rent', 'GRP_INDIRECT_EXPENSES', 0, 'Dr'),
  ];

  // Expense 10,000 + Input CGST 1,800 paid from Bank -> Net Loss = 10,000 (Asset side) & Net ITC Receivable = 1,800 (Current Assets)
  const vouchers: AnkeVoucherRecord[] = [
    {
      id: 'v_exp',
      voucherType: 'Payment',
      date: '2025-05-01',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 10000 },
        { ledgerId: 'led_in_gst', side: 'Dr', amount: 1800 },
        { ledgerId: 'led_bank', side: 'Cr', amount: 11800 },
      ],
    },
  ];

  const report = bs.computeBalanceSheetReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
  });

  // Rule 69 Opening Balance Difference surfaced transparently on Liability side
  assert.equal(report.openingBalanceSummary.hasDifference, true);
  assert.ok(report.openingDiffLine !== null);
  assert.equal(report.openingDiffLine.side, 'LIABILITY');
  assert.equal(report.openingDiffLine.amount, 40000);

  // Net Loss lands on Asset side
  assert.equal(report.profitAndLossLink.side, 'ASSET');
  assert.equal(report.profitAndLossLink.displayAmount, 10000);

  // Net ITC Receivable lands in Current Assets
  assert.equal(report.dutiesAndTaxesSplit.netSide, 'RECEIVABLE');
  assert.equal(report.dutiesAndTaxesSplit.netAmount, 1800);

  // Total Liabilities (100k + 40k = 140k) === Total Assets (Bank 128.2k + ITC 1.8k + Net Loss 10k = 140k)
  assert.equal(report.totalLiabilities, 140000);
  assert.equal(report.totalAssets, 140000);
  assert.equal(report.isBalanced, true);
});

test('Balance Sheet: Alt+C Comparative Change (₹ / %), Rule 91 CSV formula sanitization & A4 Print XSS escaping', async () => {
  const bs = await import('./balance-sheet-report');

  const groups = buildBsFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', '=SUM(A1:A9) Capital', 'GRP_CAPITAL_ACCOUNT', 200000, 'Cr'),
    makeLedger('led_bank', '<script>alert(9)</script> +Bank', 'GRP_BANK_ACCOUNTS', 200000, 'Dr'),
    makeLedger('led_sales', 'Consultancy Sales', 'GRP_SALES_ACCOUNTS', 0, 'Cr'),
  ];

  const vouchers: AnkeVoucherRecord[] = [
    {
      id: 'v_q1',
      voucherType: 'Sales',
      date: '2025-05-15',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 50000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 50000 },
      ],
    },
    {
      id: 'v_q2',
      voucherType: 'Sales',
      date: '2025-08-20',
      entries: [
        { ledgerId: 'led_bank', side: 'Dr', amount: 100000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 100000 },
      ],
    },
  ];

  const q1End = bs.computeBalanceSheetReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    asOfDate: '2025-06-30',
  });
  const q2End = bs.computeBalanceSheetReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    asOfDate: '2025-09-30',
  });

  const cmp = bs.computeComparativeBalanceSheet({
    mode: 'Q2_VS_Q1_END',
    title: '30 Sep 2025 vs 30 Jun 2025',
    baseLabel: '30-Sep-2025',
    compareLabel: '30-Jun-2025',
    baseReport: q2End,
    compareReport: q1End,
  });

  const totalAssetRow = cmp.rows.find((r) => r.rowKey === 'total_assets')!;
  assert.equal(totalAssetRow.compareAmount, 250000);
  assert.equal(totalAssetRow.baseAmount, 350000);
  assert.equal(totalAssetRow.changeAmount, 100000);
  assert.equal(totalAssetRow.changePercent, 40);

  // Rule 91 CSV formula sanitization
  const csv = bs.exportBalanceSheetToCsv({
    report: q2End,
    detailMode: 'DETAILED',
    showPercentOfTotal: true,
    companyName: '@MaliciousCorp',
  });
  assert.ok(csv.includes("'@MaliciousCorp"));
  assert.ok(csv.includes("'=SUM(A1:A9) Capital"));

  // Rule 91 Print HTML XSS escaping
  const printHtml = bs.renderBalanceSheetPrintSheetHtml({
    companyName: '<b>Anke Holdings</b>',
    report: q2End,
    detailMode: 'DETAILED',
    showPercentOfTotal: true,
  });
  assert.ok(!printHtml.includes('<script>alert(9)</script>'));
  assert.ok(printHtml.includes('&lt;script&gt;alert(9)&lt;/script&gt;'));
  assert.ok(printHtml.includes('&lt;b&gt;Anke Holdings&lt;/b&gt;'));
});
