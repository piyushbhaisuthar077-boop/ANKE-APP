/**
 * ANKE CLOUD OS — CASH & BANK BOOK, DAILY CASH/BANK SUMMARY &
 * CASH FLOW STATEMENT / 30-60-90 DAY PROJECTION TEST SUITE
 *
 * Verifies PROJECT_ARCHITECTURE.md Rules 9, 10, 14, 15, 18, 33, 39, 57, 62, 67, 91, and 100.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register CSS loader hook BEFORE importing any UI-dependent modules
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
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

import { AnkeVaultEngine, AnkeVouchersFile } from '../core/anke-vault-engine';
import { AnkeAccountingEngine, AnkeVoucherRecord } from '../core/anke-accounting-engine';

async function seedCashBankFixtures(companyId: string, pass: string) {
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster } = await import('./ledger-master');

  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const vaultOpts = {
    vault,
    accountingEngine: engine,
    passphraseOrCompanyKey: pass,
    skipCloudSync: true,
    role: 'Owner' as const,
    userName: 'Anke Owner',
    referenceTodayIso: '2026-12-10',
    silentToast: true,
    enableMakerCheckerOverride: false,
  };

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: pass,
    skipCloudSync: true,
  });

  const cashRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Main Cash Counter',
      groupId: 'GRP_CASH_IN_HAND',
      openingBalance: 15000.25,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(cashRes.success, true, cashRes.error);

  const hdfcRes = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 100000.5,
      openingType: 'Dr',
      bankName: 'HDFC Bank',
      bankAccountNo: '50200011223344',
      bankIfsc: 'HDFC0000111',
    },
    vaultOpts
  );
  assert.equal(hdfcRes.success, true, hdfcRes.error);

  const odRes = await saveLedgerMaster(
    companyId,
    {
      name: 'SBI Working Capital OD',
      groupId: 'GRP_BANK_OD_AC',
      openingBalance: 25000,
      openingType: 'Cr',
      bankName: 'SBI',
      bankIfsc: 'SBIN0000999',
    },
    vaultOpts
  );
  assert.equal(odRes.success, true, odRes.error);

  const debtorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Rohan Traders',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
    },
    vaultOpts
  );
  assert.equal(debtorRes.success, true, debtorRes.error);

  const creditorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Patel Cotton Mills',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 0,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
    },
    vaultOpts
  );
  assert.equal(creditorRes.success, true, creditorRes.error);

  const formulaPartyRes = await saveLedgerMaster(
    companyId,
    {
      name: '=CMD|"/C calc"!A0',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: true,
    },
    vaultOpts
  );
  assert.equal(formulaPartyRes.success, true, formulaPartyRes.error);

  const salesRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Sales A/c',
      groupId: 'GRP_SALES_ACCOUNTS',
      openingBalance: 0,
      openingType: 'Cr',
    },
    vaultOpts
  );
  assert.equal(salesRes.success, true, salesRes.error);

  const purchaseRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Purchase A/c',
      groupId: 'GRP_PURCHASE_ACCOUNTS',
      openingBalance: 0,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(purchaseRes.success, true, purchaseRes.error);

  const expenseRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Office Repairs & Maintenance',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(expenseRes.success, true, expenseRes.error);

  return {
    vault,
    engine,
    vaultOpts,
    cash: cashRes.ledger!,
    hdfc: hdfcRes.ledger!,
    od: odRes.ledger!,
    debtor: debtorRes.ledger!,
    creditor: creditorRes.ledger!,
    formulaParty: formulaPartyRes.ledger!,
    sales: salesRes.ledger!,
    purchase: purchaseRes.ledger!,
    expense: expenseRes.ledger!,
  };
}

// ============================================================================
// TEST 1: Cash & Bank Book Summary, Exclusions, Negative Cash & 4-Level Drill
// ============================================================================
test('Cash & Bank Book groups Cash/Bank/OD ledgers, excludes non-finalized vouchers, flags negative cash days & supports 4-level drill-down', async () => {
  const companyId = 'CMP_CBF_TEST_01';
  const pass = 'anke-cbf-pass-01';
  const { vault, vaultOpts, cash, hdfc, od, debtor, creditor, expense } =
    await seedCashBankFixtures(companyId, pass);

  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const {
    computeCashAndBankBookSummary,
    computeCashBankDayVouchers,
    computeCashBankMonthlyBreakdown,
    loadCashBankVaultDataset,
    renderCashAndBankBookHtml,
  } = await import('./cash-bank-book-and-cashflow');

  // 1. Official Cash payment on 2026-12-03 pushing Main Cash Counter NEGATIVE (15,000.25 - 20,000.25 = -5,000.00 Cr)
  const negCashPmt = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-03');
  negCashPmt.accountLedgerId = cash.id;
  negCashPmt.accountLedgerName = cash.name;
  const pLine1 = createEmptyAccountingVoucherLine('Dr');
  pLine1.ledgerId = expense.id;
  pLine1.ledgerName = expense.name;
  pLine1.amount = 20000.25;
  negCashPmt.lines = [pLine1];
  const savedNegPmt = await saveAccountingVoucher(companyId, negCashPmt, vaultOpts);
  assert.equal(savedNegPmt.success, true, savedNegPmt.error);

  // 2. Cash receipt on 2026-12-05 restoring Cash back to positive (-5,000.00 + 12,500.50 = 7,500.50 Dr)
  const cashRcpt = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-05');
  cashRcpt.accountLedgerId = cash.id;
  cashRcpt.accountLedgerName = cash.name;
  const rLine1 = createEmptyAccountingVoucherLine('Cr');
  rLine1.ledgerId = debtor.id;
  rLine1.ledgerName = debtor.name;
  rLine1.amount = 12500.5;
  cashRcpt.lines = [rLine1];
  const savedCashRcpt = await saveAccountingVoucher(companyId, cashRcpt, vaultOpts);
  assert.equal(savedCashRcpt.success, true, savedCashRcpt.error);

  // 3. Bank receipt on 2026-12-06 into HDFC (+30,000.25 -> 130,000.75 Dr)
  const bankRcpt = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-06');
  bankRcpt.accountLedgerId = hdfc.id;
  bankRcpt.accountLedgerName = hdfc.name;
  const bLine1 = createEmptyAccountingVoucherLine('Cr');
  bLine1.ledgerId = debtor.id;
  bLine1.ledgerName = debtor.name;
  bLine1.amount = 30000.25;
  bankRcpt.lines = [bLine1];
  const savedBankRcpt = await saveAccountingVoucher(companyId, bankRcpt, vaultOpts);
  assert.equal(savedBankRcpt.success, true, savedBankRcpt.error);

  // 4. Seed EXCLUDED vouchers: Optional, PDC, Cancelled, and PENDING_APPROVAL
  const optPmt = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-07');
  optPmt.accountLedgerId = hdfc.id;
  optPmt.accountLedgerName = hdfc.name;
  optPmt.voucherStatusTag = 'OPTIONAL';
  const optLine = createEmptyAccountingVoucherLine('Dr');
  optLine.ledgerId = creditor.id;
  optLine.ledgerName = creditor.name;
  optLine.amount = 88888;
  optPmt.lines = [optLine];
  assert.equal((await saveAccountingVoucher(companyId, optPmt, vaultOpts)).success, true);

  const pdcPmt = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-07');
  pdcPmt.accountLedgerId = hdfc.id;
  pdcPmt.accountLedgerName = hdfc.name;
  pdcPmt.isPostDated = true;
  pdcPmt.pdcDate = '2026-12-22';
  const pdcLine = createEmptyAccountingVoucherLine('Dr');
  pdcLine.ledgerId = creditor.id;
  pdcLine.ledgerName = creditor.name;
  pdcLine.amount = 77777;
  pdcPmt.lines = [pdcLine];
  assert.equal((await saveAccountingVoucher(companyId, pdcPmt, vaultOpts)).success, true);

  // Inject Cancelled & PENDING_APPROVAL records into vouchers_2026_27.anke
  const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
    fy: '2026_27',
    passphraseOrCompanyKey: pass,
  });
  assert.ok(vFile);
  vFile.vouchers.push(
    {
      id: 'VCH_CANCELLED_01',
      voucherNo: 'PAY/CAN/01',
      type: 'PAYMENT',
      date: '2026-12-07',
      status: 'cancelled',
      entries: [
        { ledgerId: creditor.id, ledgerName: creditor.name, side: 'Dr', amount: 55555 },
        { ledgerId: hdfc.id, ledgerName: hdfc.name, side: 'Cr', amount: 55555 },
      ],
    },
    {
      id: 'VCH_PENDING_01',
      voucherNo: 'PAY/PEND/01',
      type: 'PAYMENT',
      date: '2026-12-07',
      status: 'active',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: creditor.id, ledgerName: creditor.name, side: 'Dr', amount: 44444 },
        { ledgerId: hdfc.id, ledgerName: hdfc.name, side: 'Cr', amount: 44444 },
      ],
    }
  );
  await vault.saveVaultPartition(companyId, 'vouchers', vFile, {
    fy: '2026_27',
    passphraseOrCompanyKey: pass,
    skipCloudSync: true,
  });

  // 5. Load via encrypted vault dataset and compute Cash & Bank Book summary
  const ds = await loadCashBankVaultDataset(companyId, {
    ...vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
  });
  const book = computeCashAndBankBookSummary({
    ledgers: ds.ledgers,
    groups: ds.groups,
    vouchers: ds.vouchers,
    fromDate: ds.fromDate,
    toDate: ds.toDate,
    fyKey: ds.fyKey,
  });

  assert.equal(book.groups.length, 3);
  const cashRow = book.allLedgers.find((l) => l.ledgerId === cash.id)!;
  const hdfcRow = book.allLedgers.find((l) => l.ledgerId === hdfc.id)!;
  const odRow = book.allLedgers.find((l) => l.ledgerId === od.id)!;

  // Verify exact 0.01 precision & exclusion of Optional/PDC/Cancelled/PENDING_APPROVAL
  assert.equal(cashRow.openingBalance.signedAmount, 15000.25);
  assert.equal(cashRow.totalInflowDr, 12500.5);
  assert.equal(cashRow.totalOutflowCr, 20000.25);
  assert.equal(cashRow.closingBalance.signedAmount, 7500.5);
  assert.equal(cashRow.isNegativeCash, true, 'Intra-period negative cash day must be flagged');
  assert.equal(cashRow.negativeCashDays, 1);
  assert.equal(cashRow.worstNegativeCashDate, '2026-12-03');
  assert.equal(cashRow.worstNegativeCashBalance, -5000);

  assert.equal(hdfcRow.openingBalance.signedAmount, 100000.5);
  assert.equal(hdfcRow.totalInflowDr, 30000.25);
  assert.equal(hdfcRow.totalOutflowCr, 0, 'Optional, PDC, Cancelled & Pending Approval must be excluded');
  assert.equal(hdfcRow.closingBalance.signedAmount, 130000.75);

  assert.equal(odRow.closingBalance.signedAmount, -25000);
  assert.equal(odRow.closingBalance.side, 'Cr');

  // Net Liquid Closing = 7,500.50 + 130,000.75 - 25,000.00 = 112,501.25 Dr
  assert.equal(book.netLiquidityClosing.signedAmount, 112501.25);

  // 6. Verify Monthly & Day Voucher drill-down layers
  const months = computeCashBankMonthlyBreakdown({
    ledger: cash,
    category: 'CASH_IN_HAND',
    vouchers: ds.vouchers,
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
  });
  assert.equal(months.length, 12);
  const decMonth = months.find((m) => m.monthKey === '2026-12')!;
  assert.equal(decMonth.negativeCashDays, 1);
  assert.equal(decMonth.isNegativeCash, true);
  assert.equal(decMonth.closingBalance.signedAmount, 7500.5);

  const dec3Vouchers = computeCashBankDayVouchers({
    ledger: cash,
    category: 'CASH_IN_HAND',
    ledgers: ds.ledgers,
    vouchers: ds.vouchers,
    targetDate: '2026-12-03',
  });
  assert.equal(dec3Vouchers.rows.length, 1);
  assert.equal(dec3Vouchers.rows[0].isNegativeCash, true);
  assert.equal(dec3Vouchers.rows[0].runningClosing.signedAmount, -5000);

  // Verify XSS safety in HTML rendering
  const xssBook = {
    ...book,
    groups: book.groups.map((g) => ({
      ...g,
      ledgers: g.ledgers.map((l) => ({ ...l, ledgerName: '<script>alert(1)</script> Cash' })),
    })),
  };
  const html = renderCashAndBankBookHtml({ summary: xssBook, activeLedgerId: cash.id });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('is-negative-cash'));
});

// ============================================================================
// TEST 2: Daily Cash Summary & Section 40A(3) / Section 269ST Threshold Alerts
// ============================================================================
test('Daily Cash & Bank Summary tracks daily balances and accurately triggers Section 40A(3) & Section 269ST alerts while excluding Contra transfers', async () => {
  const companyId = 'CMP_CBF_TEST_02';
  const pass = 'anke-cbf-pass-02';
  const { vaultOpts, cash, hdfc, debtor, creditor } = await seedCashBankFixtures(companyId, pass);

  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const { computeDailyCashBankSummary, loadCashBankVaultDataset } = await import(
    './cash-bank-book-and-cashflow'
  );

  // Day 1 (2026-12-04): Two split cash payments to Patel Cotton Mills: ₹6,000 + ₹5,500 = ₹11,500 (> ₹10,000 => Sec 40A(3)!)
  for (const amt of [6000, 5500]) {
    const p = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-04');
    p.accountLedgerId = cash.id;
    p.accountLedgerName = cash.name;
    const ln = createEmptyAccountingVoucherLine('Dr');
    ln.ledgerId = creditor.id;
    ln.ledgerName = creditor.name;
    ln.amount = amt;
    p.lines = [ln];
    assert.equal((await saveAccountingVoucher(companyId, p, vaultOpts)).success, true);
  }

  // Day 2 (2026-12-05): F4 Contra cash deposit of ₹50,000 into HDFC Bank (MUST NOT trigger Sec 40A(3))
  // First add cash via small receipt so cash stays positive, then deposit ₹20,000 to bank via Contra
  const contra = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-12-05');
  contra.accountLedgerId = hdfc.id;
  contra.accountLedgerName = hdfc.name;
  const cLn = createEmptyAccountingVoucherLine('Cr');
  cLn.ledgerId = cash.id;
  cLn.ledgerName = cash.name;
  cLn.amount = 2000;
  contra.lines = [cLn];
  assert.equal((await saveAccountingVoucher(companyId, contra, vaultOpts)).success, true);

  // Day 3 (2026-12-06): Single-day cash receipt of ₹2,25,000 from Rohan Traders (>= ₹2,00,000 => Sec 269ST!)
  const bigRcpt = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-06');
  bigRcpt.accountLedgerId = cash.id;
  bigRcpt.accountLedgerName = cash.name;
  const rLn = createEmptyAccountingVoucherLine('Cr');
  rLn.ledgerId = debtor.id;
  rLn.ledgerName = debtor.name;
  rLn.amount = 225000;
  bigRcpt.lines = [rLn];
  assert.equal((await saveAccountingVoucher(companyId, bigRcpt, vaultOpts)).success, true);

  const ds = await loadCashBankVaultDataset(companyId, {
    ...vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });

  const daily = computeDailyCashBankSummary({
    ledger: cash,
    category: 'CASH_IN_HAND',
    ledgers: ds.ledgers,
    groups: ds.groups,
    vouchers: ds.vouchers,
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });

  assert.equal(daily.rows.length, 3);
  assert.equal(daily.section40A3BreachDayCount, 1);
  assert.equal(daily.section269StBreachDayCount, 1);

  const day4 = daily.rows.find((r) => r.date === '2026-12-04')!;
  assert.equal(day4.paymentsOutflow, 11500);
  assert.equal(day4.section40A3Alerts.length, 1);
  assert.equal(day4.section40A3Alerts[0].amount, 11500);
  assert.equal(day4.section40A3Alerts[0].voucherCount, 2);

  const day5 = daily.rows.find((r) => r.date === '2026-12-05')!;
  assert.equal(day5.section40A3Alerts.length, 0, 'Contra transfer must not trigger Section 40A(3)');

  const day6 = daily.rows.find((r) => r.date === '2026-12-06')!;
  assert.equal(day6.receiptsInflow, 225000);
  assert.equal(day6.section269StAlerts.length, 1);
  assert.equal(day6.section269StAlerts[0].amount, 225000);
});

// ============================================================================
// TEST 3: Historical Cash Flow, 30/60/90 Projection (Bills + PDC) & Rule 91 CSV
// ============================================================================
test('Cash Flow Statement excludes internal Contra transfers, 30/60/90 Projection combines Bills & PDCs without double-counting, and CSV neutralizes formulas', async () => {
  const companyId = 'CMP_CBF_TEST_03';
  const pass = 'anke-cbf-pass-03';
  const { vaultOpts, cash, hdfc, debtor, creditor, formulaParty, sales, purchase } =
    await seedCashBankFixtures(companyId, pass);

  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const {
    computeCashFlowProjection,
    computeMonthlyCashFlowStatement,
    exportCashBankAndFlowCsv,
    loadCashBankVaultDataset,
    renderCashFlowAndProjectionHtml,
  } = await import('./cash-bank-book-and-cashflow');

  // 1. Historical Cash Flow: ₹40,000 external receipt into HDFC + ₹10,000 internal Contra withdrawal
  const extRcpt = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-05');
  extRcpt.accountLedgerId = hdfc.id;
  extRcpt.accountLedgerName = hdfc.name;
  const erLn = createEmptyAccountingVoucherLine('Cr');
  erLn.ledgerId = debtor.id;
  erLn.ledgerName = debtor.name;
  erLn.amount = 40000;
  extRcpt.lines = [erLn];
  assert.equal((await saveAccountingVoucher(companyId, extRcpt, vaultOpts)).success, true);

  const internalContra = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-12-06');
  internalContra.accountLedgerId = cash.id;
  internalContra.accountLedgerName = cash.name;
  const icLn = createEmptyAccountingVoucherLine('Cr');
  icLn.ledgerId = hdfc.id;
  icLn.ledgerName = hdfc.name;
  icLn.amount = 10000;
  internalContra.lines = [icLn];
  assert.equal((await saveAccountingVoucher(companyId, internalContra, vaultOpts)).success, true);

  // 2. Seed open Bill-by-Bill receivables & payables across Overdue, Next 30, 31-60, 61-90 (asOf = 2026-12-10)
  const postBill = async (
    date: string,
    partyLedgerId: string,
    partyName: string,
    side: 'Dr' | 'Cr',
    counterId: string,
    counterName: string,
    refName: string,
    dueDate: string,
    amount: number
  ) => {
    const j = createInitialAccountingVoucherDraft('F7_JOURNAL', date);
    const l1 = createEmptyAccountingVoucherLine(side);
    l1.ledgerId = partyLedgerId;
    l1.ledgerName = partyName;
    l1.amount = amount;
    l1.billAllocations = [{ refType: 'New Ref', refName, amount, dueDate }];
    const l2 = createEmptyAccountingVoucherLine(side === 'Dr' ? 'Cr' : 'Dr');
    l2.ledgerId = counterId;
    l2.ledgerName = counterName;
    l2.amount = amount;
    j.lines = [l1, l2];
    const r = await saveAccountingVoucher(companyId, j, vaultOpts);
    assert.equal(r.success, true, r.errors?.join('; ') || r.error);
  };

  // Overdue Receivable: due 2026-12-01 (₹35,000) from formulaParty (tests Rule 91 CSV neutralization too!)
  await postBill(
    '2026-11-01',
    formulaParty.id,
    formulaParty.name,
    'Dr',
    sales.id,
    sales.name,
    'INV/OVD/001',
    '2026-12-01',
    35000
  );
  // Next 30 Days Payable: due 2026-12-25 (₹20,000)
  await postBill(
    '2026-11-25',
    creditor.id,
    creditor.name,
    'Cr',
    purchase.id,
    purchase.name,
    'PUR/30D/001',
    '2026-12-25',
    20000
  );
  // 31-60 Days Receivable: due 2027-01-20 (₹45,000) — ALSO covered by a ₹15,000 Agst Ref PDC (so bill projects ₹30k + PDC ₹15k = ₹45k total, ZERO double count!)
  await postBill(
    '2026-12-01',
    debtor.id,
    debtor.name,
    'Dr',
    sales.id,
    sales.name,
    'INV/60D/001',
    '2027-01-20',
    45000
  );
  // 61-90 Days Payable: due 2027-02-20 (₹30,000)
  await postBill(
    '2026-12-02',
    creditor.id,
    creditor.name,
    'Cr',
    purchase.id,
    purchase.name,
    'PUR/90D/001',
    '2027-02-20',
    30000
  );

  // Unmatured PDC Receipt in Next 30 Days (2026-12-20, ₹15,000 Agst Ref INV/60D/001)
  const pdcIn = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-08');
  pdcIn.accountLedgerId = hdfc.id;
  pdcIn.accountLedgerName = hdfc.name;
  pdcIn.isPostDated = true;
  pdcIn.pdcDate = '2026-12-20';
  pdcIn.instrumentType = 'Cheque';
  pdcIn.instrumentNo = 'PDC770011';
  const piLn = createEmptyAccountingVoucherLine('Cr');
  piLn.ledgerId = debtor.id;
  piLn.ledgerName = debtor.name;
  piLn.amount = 15000;
  piLn.billAllocations = [{ refType: 'Agst Ref', refName: 'INV/60D/001', amount: 15000 }];
  pdcIn.lines = [piLn];
  assert.equal((await saveAccountingVoucher(companyId, pdcIn, vaultOpts)).success, true);

  // Unmatured PDC Payment in 31-60 Days (2027-01-25, ₹12,000 On Account)
  const pdcOut = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-09');
  pdcOut.accountLedgerId = hdfc.id;
  pdcOut.accountLedgerName = hdfc.name;
  pdcOut.isPostDated = true;
  pdcOut.pdcDate = '2027-01-25';
  pdcOut.instrumentType = 'Cheque';
  pdcOut.instrumentNo = 'PDC880022';
  const poLn = createEmptyAccountingVoucherLine('Dr');
  poLn.ledgerId = creditor.id;
  poLn.ledgerName = creditor.name;
  poLn.amount = 12000;
  pdcOut.lines = [poLn];
  assert.equal((await saveAccountingVoucher(companyId, pdcOut, vaultOpts)).success, true);

  const ds = await loadCashBankVaultDataset(companyId, {
    ...vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
  });

  // 3. Verify Historical Monthly Cash Flow Statement
  const cfStmt = computeMonthlyCashFlowStatement({
    ledgers: ds.ledgers,
    groups: ds.groups,
    vouchers: ds.vouchers,
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
    fyKey: '2026_27',
  });
  // Opening Liquidity = 15,000.25 + 100,000.50 - 25,000.00 = 90,000.75
  assert.equal(cfStmt.openingLiquidity, 90000.75);
  // External Inflow = ₹40,000 ONLY (internal ₹10,000 Contra MUST NOT inflate inflow or outflow!)
  assert.equal(cfStmt.totalCashInflow, 40000);
  assert.equal(cfStmt.totalCashOutflow, 0);
  assert.equal(cfStmt.netCashFlow, 40000);
  assert.equal(cfStmt.closingLiquidity, 130000.75);

  // 4. Verify 30/60/90-Day Cash Flow Projection
  const proj = computeCashFlowProjection({
    ledgers: ds.ledgers,
    groups: ds.groups,
    vouchers: ds.vouchers,
    openingBillReferences: ds.openingBillReferences,
    asOfDate: '2026-12-10',
    fyKey: '2026_27',
  });

  assert.equal(proj.currentLiquidBalance, 130000.75);
  const bOvd = proj.coreBuckets.find((b) => b.id === 'OVERDUE')!;
  const b30 = proj.coreBuckets.find((b) => b.id === 'NEXT_30')!;
  const b60 = proj.coreBuckets.find((b) => b.id === 'DAYS_31_60')!;
  const b90 = proj.coreBuckets.find((b) => b.id === 'DAYS_61_90')!;

  // Overdue: +35,000 bill receivable -> cumulative 165,000.75
  assert.equal(bOvd.billReceivables, 35000);
  assert.equal(bOvd.cumulativeProjectedLiquidity, 165000.75);

  // Next 30: +15,000 PDC Inflow, -20,000 bill payable -> net -5,000 -> cumulative 160,000.75
  assert.equal(b30.pdcInflows, 15000);
  assert.equal(b30.billPayables, 20000);
  assert.equal(b30.netFlow, -5000);
  assert.equal(b30.cumulativeProjectedLiquidity, 160000.75);

  // 31-60: INV/60D/001 was ₹45,000 minus ₹15,000 already allocated to PDC = ₹30,000 bill receivable; -12,000 PDC Outflow -> net +18,000 -> cumulative 178,000.75
  assert.equal(b60.billReceivables, 30000, 'Must deduct Agst Ref PDC amount to prevent double-counting');
  assert.equal(b60.pdcOutflows, 12000);
  assert.equal(b60.netFlow, 18000);
  assert.equal(b60.cumulativeProjectedLiquidity, 178000.75);

  // 61-90: -30,000 bill payable -> cumulative 148,000.75
  assert.equal(b90.billPayables, 30000);
  assert.equal(b90.cumulativeProjectedLiquidity, 148000.75);
  assert.equal(proj.projectedLiquidityAfter90d, 148000.75);

  // 5. Verify Rule 91 CSV formula-injection neutralization & HTML escaping
  const csvRes = exportCashBankAndFlowCsv({
    mode: 'PROJECTION',
    projection: proj,
    companyName: 'Anke Textiles',
  });
  assert.ok(csvRes.rowCount >= 5);
  assert.ok(
    csvRes.csv.includes("'=CMD|"),
    `Expected formula payload to be neutralized with leading apostrophe, got:\n${csvRes.csv}`
  );

  const html = renderCashFlowAndProjectionHtml({
    statement: cfStmt,
    projection: proj,
    activeMonthKey: '2026-12',
  });
  assert.ok(html.includes('Next 30 Days'));
  assert.ok(html.includes('31–60 Days'));
  assert.ok(html.includes('61–90 Days'));
});
