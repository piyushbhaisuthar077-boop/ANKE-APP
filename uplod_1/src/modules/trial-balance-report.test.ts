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

function buildFixtureGroups(): AnkeAccountGroup[] {
  const ts = '2025-04-01T00:00:00.000Z';
  return [
    {
      id: 'grp_capital_account',
      name: 'Capital Account',
      parentGroupId: null,
      nature: 'LIABILITIES',
      isSystemDefault: true,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_current_assets',
      name: 'Current Assets',
      parentGroupId: null,
      nature: 'ASSETS',
      isSystemDefault: true,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_bank_accounts',
      name: 'Bank Accounts',
      parentGroupId: 'grp_current_assets',
      nature: 'ASSETS',
      isSystemDefault: true,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_sundry_debtors',
      name: 'Sundry Debtors',
      parentGroupId: 'grp_current_assets',
      nature: 'ASSETS',
      isSystemDefault: true,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_debtors_west',
      name: 'West Zone Debtors',
      parentGroupId: 'grp_sundry_debtors',
      nature: 'ASSETS',
      isSystemDefault: false,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_sales_accounts',
      name: 'Sales Accounts',
      parentGroupId: null,
      nature: 'INCOME',
      isSystemDefault: true,
      affectsGrossProfit: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'grp_indirect_expenses',
      name: 'Indirect Expenses',
      parentGroupId: null,
      nature: 'EXPENSES',
      isSystemDefault: true,
      affectsGrossProfit: false,
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}

function makeLedger(
  id: string,
  name: string,
  groupId: string,
  openingBalance: number,
  openingType: 'Dr' | 'Cr',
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

test('Trial Balance: hierarchical group rollup, exact 0.01 precision, Rule 33 exclusions, F5 & Alt+F1 views', async () => {
  const tb = await import('./trial-balance-report');

  const groups = buildFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', 'Anke Founders Capital', 'grp_capital_account', 500000.0, 'Cr'),
    makeLedger('led_hdfc', 'HDFC Main Current A/c', 'grp_bank_accounts', 450000.55, 'Dr'),
    makeLedger('led_debtor_a', 'Orion Traders Pvt Ltd', 'grp_debtors_west', 49999.45, 'Dr'),
    makeLedger('led_sales', 'Local GST Sales', 'grp_sales_accounts', 0, 'Cr'),
    makeLedger('led_rent', 'Office Rent', 'grp_indirect_expenses', 0, 'Dr'),
    makeLedger('led_dormant', 'Dormant Zero Ledger', 'grp_indirect_expenses', 0, 'Dr'),
  ];

  // Opening Balances: Dr = 450000.55 + 49999.45 = 500000.00; Cr = 500000.00 (Balanced!)
  const vouchers: AnkeVoucherRecord[] = [
    // Finalized Sales Voucher (May 2025)
    {
      id: 'vch_001',
      voucherNo: 'SL/25-26/001',
      voucherType: 'Sales',
      date: '2025-05-12',
      status: 'POSTED',
      entries: [
        { ledgerId: 'led_debtor_a', side: 'Dr', amount: 11800.37 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 11800.37 },
      ],
    },
    // Finalized Payment Voucher (June 2025)
    {
      id: 'vch_002',
      voucherNo: 'PY/25-26/001',
      voucherType: 'Payment',
      date: '2025-06-05',
      status: 'POSTED',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 25000.13 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 25000.13 },
      ],
    },
    // MUST BE EXCLUDED: Maker-Checker PENDING_APPROVAL
    {
      id: 'vch_pending',
      voucherNo: 'PY/25-26/002',
      voucherType: 'Payment',
      date: '2025-06-10',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 99999 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 99999 },
      ],
    },
    // MUST BE EXCLUDED: Optional voucher
    {
      id: 'vch_optional',
      voucherNo: 'OPT/001',
      voucherType: 'Journal',
      date: '2025-06-15',
      isOptional: true,
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 12345 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 12345 },
      ],
    },
    // MUST BE EXCLUDED: Memorandum voucher
    {
      id: 'vch_memo',
      voucherNo: 'MEM/001',
      voucherType: 'Memorandum',
      date: '2025-06-18',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 4444 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 4444 },
      ],
    },
    // MUST BE EXCLUDED: Cancelled voucher
    {
      id: 'vch_cancelled',
      voucherNo: 'SL/25-26/002',
      voucherType: 'Sales',
      date: '2025-06-20',
      cancelled: true,
      entries: [
        { ledgerId: 'led_debtor_a', side: 'Dr', amount: 50000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 50000 },
      ],
    },
    // MUST BE EXCLUDED: Unregularized PDC
    {
      id: 'vch_pdc',
      voucherNo: 'PY/25-26/003',
      voucherType: 'Payment',
      date: '2025-06-25',
      isPdc: true,
      pdcRegularized: false,
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 7777 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 7777 },
      ],
    },
    // MUST BE EXCLUDED: Non-accounting Sales Order
    {
      id: 'vch_so',
      voucherNo: 'SO/25-26/001',
      voucherType: 'Sales Order',
      date: '2025-06-28',
      entries: [
        { ledgerId: 'led_debtor_a', side: 'Dr', amount: 88000 },
        { ledgerId: 'led_sales', side: 'Cr', amount: 88000 },
      ],
    },
  ];

  const report = tb.computeTrialBalanceReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });

  // Only 2 finalized accounting vouchers should be counted
  assert.equal(report.eligibleVoucherCount, 2);
  assert.equal(report.excludedVoucherCount, 6);

  // Opening balances naturally balanced
  assert.equal(report.openingBalanceSummary.hasDifference, false);
  assert.equal(report.openingDiffRow, null);

  // Hierarchical 3-level rollup: West Zone Debtors -> Sundry Debtors -> Current Assets
  const currentAssets = report.groupsById.get('grp_current_assets')!;
  const debtors = report.groupsById.get('grp_sundry_debtors')!;
  const westDebtors = report.groupsById.get('grp_debtors_west')!;
  assert.equal(westDebtors.closingDebit, 61799.82); // 49999.45 + 11800.37
  assert.equal(debtors.closingDebit, 61799.82);
  // Current Assets = HDFC (450000.55 - 25000.13 = 425000.42) + Orion (61799.82) = 486800.24
  assert.equal(currentAssets.closingDebit, 486800.24);

  // Grand Totals: Total Debit === Total Credit in BOTH Group-wise and Ledger-wise modes
  // Closing Dr = Current Assets (486800.24) + Indirect Expenses (25000.13) = 511800.37
  // Closing Cr = Capital (500000.00) + Sales (11800.37) = 511800.37
  assert.equal(report.groupModeTotals.closingDebit, 511800.37);
  assert.equal(report.groupModeTotals.closingCredit, 511800.37);
  assert.equal(report.groupModeTotals.isBalanced, true);
  assert.equal(report.ledgerModeTotals.closingDebit, 511800.37);
  assert.equal(report.ledgerModeTotals.closingCredit, 511800.37);
  assert.equal(report.ledgerModeTotals.isBalanced, true);
  assert.equal(report.groupModeTotals.periodDebit, 36800.5); // 11800.37 + 25000.13
  assert.equal(report.groupModeTotals.periodCredit, 36800.5);

  // Default Group-wise collapsed view shows only 4 active Primary Groups
  const collapsedRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'GROUP',
    includeZeroBalanceLedgers: false,
  });
  assert.equal(collapsedRows.length, 4);
  assert.ok(collapsedRows.every((r) => r.kind === 'GROUP' && r.depth === 0));

  // Alt+F1 Expand All reveals nested sub-groups & active ledgers (excluding Dormant Zero Ledger)
  const allGroupIds = new Set(Array.from(report.groupsById.keys()));
  const expandedRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'GROUP',
    expandedGroupIds: allGroupIds,
    includeZeroBalanceLedgers: false,
  });
  assert.ok(expandedRows.some((r) => r.id === 'grp_debtors_west' && r.depth === 2));
  assert.ok(expandedRows.some((r) => r.id === 'led_debtor_a' && r.depth === 3));
  assert.ok(!expandedRows.some((r) => r.id === 'led_dormant'));

  // Include Zero-Balance Ledgers toggle reveals Dormant Zero Ledger
  const withZeroLedgerRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'LEDGER',
    includeZeroBalanceLedgers: true,
  });
  assert.equal(withZeroLedgerRows.length, 6);
  assert.ok(withZeroLedgerRows.some((r) => r.id === 'led_dormant'));

  // F5 Flat Ledger-wise view hides zero-balance ledgers when toggle is off
  const flatActiveRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'LEDGER',
    includeZeroBalanceLedgers: false,
  });
  assert.equal(flatActiveRows.length, 5);
  assert.ok(flatActiveRows.every((r) => r.kind === 'LEDGER'));
});

test('Trial Balance: Rule 69 Opening Balance Difference alert banner & Diff. in Opening Balances row', async () => {
  const tb = await import('./trial-balance-report');
  const coa = await import('./chart-of-accounts');

  const groups = buildFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', 'Founder Capital', 'grp_capital_account', 100000, 'Cr'),
    makeLedger('led_hdfc', 'HDFC Bank', 'grp_bank_accounts', 142500.75, 'Dr'),
  ];

  const report = tb.computeTrialBalanceReport({
    ledgers,
    groups,
    vouchers: [],
    fyKey: '2025_26',
  });

  // Opening Dr (142500.75) > Opening Cr (100000.00) -> Diff = 42500.75 Cr balancing row
  assert.equal(report.openingBalanceSummary.hasDifference, true);
  assert.equal(report.openingBalanceSummary.differenceAmount, 42500.75);
  assert.equal(report.openingBalanceSummary.balancingSide, 'Cr');
  assert.ok(report.openingDiffRow !== null);
  assert.equal(report.openingDiffRow.label, 'Diff. in Opening Balances');
  assert.equal(report.openingDiffRow.closingCredit, 42500.75);

  // Totals reconcile cleanly to exact paisa with the balancing row included
  assert.equal(report.groupModeTotals.closingDebit, 142500.75);
  assert.equal(report.groupModeTotals.closingCredit, 142500.75);
  assert.equal(report.groupModeTotals.isBalanced, true);
  assert.equal(report.groupModeTotals.isNaturallyBalanced, false);

  // Display rows contain the explicit Diff. in Opening Balances row
  const rows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'GROUP',
  });
  const diffRow = rows.find((r) => r.kind === 'OPENING_DIFF');
  assert.ok(diffRow);
  assert.equal(diffRow.closingCredit, 42500.75);

  // Rule 69 Rich Maroon alert banner HTML renders properly
  const bannerHtml = coa.renderOpeningBalanceDifferenceBannerHtml(
    report.openingBalanceSummary,
    'Review Opening Balances',
  );
  assert.ok(bannerHtml.includes('Difference in Opening Balances'));
  assert.ok(bannerHtml.includes('42,500.75'));
});

test('Trial Balance: 4-level drill-down (Group -> 12-Month Apr-Mar Summary -> Month Vouchers), A4 Print XSS & Rule 91 CSV sanitization', async () => {
  const tb = await import('./trial-balance-report');

  const groups = buildFixtureGroups();
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger('led_capital', '=SUM(A1:A5) Capital', 'grp_capital_account', 200000, 'Cr'),
    makeLedger('led_hdfc', '<script>alert(1)</script> Bank', 'grp_bank_accounts', 200000, 'Dr'),
    makeLedger('led_rent', '+Office Rent @HQ', 'grp_indirect_expenses', 0, 'Dr'),
  ];

  const vouchers: AnkeVoucherRecord[] = [
    {
      id: 'vch_apr',
      voucherNo: 'PY/001',
      voucherType: 'Payment',
      date: '2025-04-15',
      narration: '=CMD|calc Rent April',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 15000 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 15000 },
      ],
    },
    {
      id: 'vch_may_1',
      voucherNo: 'PY/002',
      voucherType: 'Payment',
      date: '2025-05-05',
      narration: 'Rent May Installment 1',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 10000.25 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 10000.25 },
      ],
    },
    {
      id: 'vch_may_2',
      voucherNo: 'PY/003',
      voucherType: 'Payment',
      date: '2025-05-20',
      narration: 'Rent May Installment 2',
      entries: [
        { ledgerId: 'led_rent', side: 'Dr', amount: 4999.75 },
        { ledgerId: 'led_hdfc', side: 'Cr', amount: 4999.75 },
      ],
    },
  ];

  const report = tb.computeTrialBalanceReport({
    ledgers,
    groups,
    vouchers,
    fyKey: '2025_26',
  });

  // Level 1 -> Scope drill-down into Current Assets -> Bank Accounts
  const scopedRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'GROUP',
    scopeGroupId: 'grp_current_assets',
  });
  assert.equal(scopedRows.length, 1);
  assert.equal(scopedRows[0].id, 'grp_bank_accounts');

  // Level 2 -> 12-Month Summary (April – March) for Bank Ledger
  const hdfcLedger = ledgers[1];
  const monthly = tb.computeLedgerMonthlySummary({
    ledger: hdfcLedger,
    groupName: 'Bank Accounts',
    nature: 'ASSETS',
    vouchers,
    fyKey: '2025_26',
  });

  assert.equal(monthly.months.length, 12);
  assert.equal(monthly.months[0].monthLabel, 'Apr 2025');
  assert.equal(monthly.months[11].monthLabel, 'Mar 2026');
  // April: Opening 200000 Dr, Credit 15000 -> Closing 185000 Dr
  assert.equal(monthly.months[0].openingBalance, 200000);
  assert.equal(monthly.months[0].credit, 15000);
  assert.equal(monthly.months[0].closingBalance, 185000);
  // May: Opening 185000 Dr, Credit 15000 (10000.25 + 4999.75) -> Closing 170000 Dr
  assert.equal(monthly.months[1].openingBalance, 185000);
  assert.equal(monthly.months[1].credit, 15000);
  assert.equal(monthly.months[1].closingBalance, 170000);
  assert.equal(monthly.months[1].voucherCount, 2);
  assert.equal(monthly.closingBalance, 170000);
  assert.equal(monthly.closingSide, 'Dr');

  // Level 3 -> May 2025 Month Vouchers Register with progressive running balance
  const ledgersById = new Map(ledgers.map((l) => [l.id, l]));
  const mayVouchers = tb.computeLedgerMonthVouchers({
    ledger: hdfcLedger,
    groupName: 'Bank Accounts',
    nature: 'ASSETS',
    ledgersById,
    vouchers,
    fromDate: '2025-05-01',
    toDate: '2025-05-31',
    monthLabel: 'May 2025',
    fyStart: '2025-04-01',
  });

  assert.equal(mayVouchers.openingBalance, 185000);
  assert.equal(mayVouchers.rows.length, 2);
  assert.equal(mayVouchers.rows[0].voucherId, 'vch_may_1');
  assert.equal(mayVouchers.rows[0].runningBalance, 174999.75);
  assert.equal(mayVouchers.rows[1].voucherId, 'vch_may_2');
  assert.equal(mayVouchers.rows[1].runningBalance, 170000);
  assert.equal(mayVouchers.closingBalance, 170000);

  // Rule 91: CSV Export neutralizes formula-injection prefixes (=, +, -, @)
  const flatRows = tb.buildTrialBalanceDisplayRows({
    report,
    viewMode: 'LEDGER',
  });
  const csv = tb.exportTrialBalanceToCsv({
    report,
    rows: flatRows,
    viewMode: 'LEDGER',
    showOpeningBalance: true,
    showTransactions: true,
    companyName: '=EVIL_CO()',
  });
  assert.ok(csv.includes("'=EVIL_CO()"));
  assert.ok(csv.includes("'=SUM(A1:A5) Capital"));
  assert.ok(csv.includes("'+Office Rent @HQ"));

  // Rule 91: A4 Print Sheet escapes <script> XSS payloads
  const printHtml = tb.renderTrialBalancePrintSheetHtml({
    companyName: '<b>Anke Corp</b>',
    title: 'Trial Balance',
    subtitle: 'FY 2025-26',
    report,
    rows: flatRows,
    totals: report.ledgerModeTotals,
    showOpeningBalance: true,
    showTransactions: true,
  });
  assert.ok(!printHtml.includes('<script>alert(1)</script>'));
  assert.ok(printHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(printHtml.includes('&lt;b&gt;Anke Corp&lt;/b&gt;'));
});
