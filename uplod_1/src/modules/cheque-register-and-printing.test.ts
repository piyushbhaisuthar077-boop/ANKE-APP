/**
 * ANKE CLOUD OS — CHEQUE REGISTER, PDC MATURITY TRACKER,
 * CHEQUE BOUNCE REVERSAL & CTS-2010 CHEQUE PRINTING TEST SUITE
 *
 * Verifies PROJECT_ARCHITECTURE.md Rules 4, 10, 18, 28, 32, 33, 56, 62, 67, 91, and 100.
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

async function seedChequeCompanyFixtures(companyId: string, pass: string) {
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

  // Seed Bank Accounts ledger with an initial legacy cheque book 000101–000105
  const hdfcRes = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 250000,
      openingType: 'Dr',
      bankName: 'HDFC Bank',
      bankAccountNo: '50200099887766',
      bankIfsc: 'HDFC0000240',
      chequeFrom: '000101',
      chequeTo: '000105',
    },
    vaultOpts
  );
  assert.equal(hdfcRes.success, true, hdfcRes.error);

  // Seed Sundry Debtor with Bill-by-Bill enabled
  const debtorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Kiran Fabrics Pvt Ltd',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
    },
    vaultOpts
  );
  assert.equal(debtorRes.success, true, debtorRes.error);

  // Seed Sundry Creditor with Bill-by-Bill enabled
  const creditorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Surat Yarn Mills',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 150000,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
    },
    vaultOpts
  );
  assert.equal(creditorRes.success, true, creditorRes.error);

  const formulaVendorRes = await saveLedgerMaster(
    companyId,
    {
      name: '=HYPERLINK("http://evil.test","Malicious Vendor")',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 90000,
      openingType: 'Cr',
    },
    vaultOpts
  );
  assert.equal(formulaVendorRes.success, true, formulaVendorRes.error);

  const bankChargesRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Bank Charges',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(bankChargesRes.success, true, bankChargesRes.error);

  return {
    vault,
    engine,
    vaultOpts,
    hdfc: hdfcRes.ledger!,
    debtor: debtorRes.ledger!,
    creditor: creditorRes.ledger!,
    formulaVendor: formulaVendorRes.ledger!,
    bankCharges: bankChargesRes.ledger!,
  };
}

// ============================================================================
// TEST 1: Cheque Book Registration, Leaf Lifecycle, Next Leaf & Validation
// ============================================================================
test('Cheque Register tracks multi-book leaves, next available leaf, duplicate/out-of-range checks & cancellation', async () => {
  const companyId = 'CMP_CHQ_TEST_01';
  const pass = 'anke-chq-pass-01';
  const { vault, vaultOpts, hdfc, creditor } = await seedChequeCompanyFixtures(companyId, pass);

  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const { saveBrsBankDateUpdates } = await import('./bank-reconciliation-brs');
  const {
    buildChequeLeavesForBank,
    getNextAvailableChequeLeaf,
    markChequeLeafCancelled,
    registerChequeBookRange,
    validateChequeNumberForBank,
  } = await import('./cheque-register-and-printing');
  const { loadAllLedgers } = await import('./ledger-master');

  // 1. Register a second cheque book 000201–000205 and verify overlap rejection
  const overlapRes = await registerChequeBookRange(
    companyId,
    hdfc.id,
    { bookName: 'Overlapping Book', chequeFrom: '000104', chequeTo: '000110' },
    vaultOpts
  );
  assert.equal(overlapRes.success, false);
  assert.match(overlapRes.error || '', /overlaps/i);

  const book2Res = await registerChequeBookRange(
    companyId,
    hdfc.id,
    { bookName: 'HDFC Book #2', chequeFrom: '000201', chequeTo: '000205' },
    vaultOpts
  );
  assert.equal(book2Res.success, true, book2Res.error);
  assert.equal(book2Res.book?.totalLeaves, 5);

  // 2. Issue cheque 000101 (₹65,000 F5_PAYMENT)
  const pmt1 = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-05');
  pmt1.accountLedgerId = hdfc.id;
  pmt1.accountLedgerName = hdfc.name;
  pmt1.instrumentType = 'Cheque';
  pmt1.instrumentNo = '000101';
  pmt1.instrumentDate = '2026-12-05';
  pmt1.narration = 'Paid Surat Yarn Mills via cheque 000101';
  const pmt1Line = createEmptyAccountingVoucherLine('Dr');
  pmt1Line.ledgerId = creditor.id;
  pmt1Line.ledgerName = creditor.name;
  pmt1Line.amount = 65000;
  pmt1Line.paymentMode = 'Cheque';
  pmt1Line.instrumentNo = '000101';
  pmt1Line.instrumentDate = '2026-12-05';
  pmt1.lines = [pmt1Line];
  const savedPmt1 = await saveAccountingVoucher(companyId, pmt1, vaultOpts);
  assert.equal(savedPmt1.success, true, savedPmt1.errors?.join('; ') || savedPmt1.error);

  // Reconcile cheque 000101 via BRS so its leaf transitions to RECONCILED
  const brsRes = await saveBrsBankDateUpdates(
    companyId,
    hdfc.id,
    [{ voucherId: savedPmt1.voucher!.id, bankDate: '2026-12-07' }],
    { ...vaultOpts, fyKey: '2026_27' }
  );
  assert.equal(brsRes.success, true, brsRes.errors?.join('; '));

  // 3. Mark cheque 000102 Cancelled / Spoiled
  const cancelRes = await markChequeLeafCancelled(
    companyId,
    hdfc.id,
    '000102',
    'Printing smudge on payee line',
    vaultOpts
  );
  assert.equal(cancelRes.success, true, cancelRes.error);

  // Reconciled leaf 000101 cannot be marked Cancelled
  const cancelReconciled = await markChequeLeafCancelled(
    companyId,
    hdfc.id,
    '000101',
    'Should fail',
    vaultOpts
  );
  assert.equal(cancelReconciled.success, false);
  assert.match(cancelReconciled.error || '', /reconciled/i);

  // 4. Issue cheque 000103 as a Post-Dated Cheque (PDC) maturing 2026-12-20
  const pmtPdc = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-10');
  pmtPdc.accountLedgerId = hdfc.id;
  pmtPdc.accountLedgerName = hdfc.name;
  pmtPdc.instrumentType = 'Cheque';
  pmtPdc.instrumentNo = '000103';
  pmtPdc.instrumentDate = '2026-12-20';
  pmtPdc.isPostDated = true;
  pmtPdc.pdcDate = '2026-12-20';
  pmtPdc.narration = 'PDC cheque 000103 for yarn batch';
  const pdcLine = createEmptyAccountingVoucherLine('Dr');
  pdcLine.ledgerId = creditor.id;
  pdcLine.ledgerName = creditor.name;
  pdcLine.amount = 55000;
  pdcLine.paymentMode = 'Cheque';
  pdcLine.instrumentNo = '000103';
  pdcLine.instrumentDate = '2026-12-20';
  pmtPdc.lines = [pdcLine];
  const savedPdc = await saveAccountingVoucher(companyId, pmtPdc, vaultOpts);
  assert.equal(savedPdc.success, true, savedPdc.errors?.join('; ') || savedPdc.error);

  // 5. Verify getNextAvailableChequeLeaf skips 000101 (Reconciled), 000102 (Cancelled), 000103 (PDC) → 000104
  const nextLeaf = await getNextAvailableChequeLeaf(companyId, hdfc.id, {
    ...vaultOpts,
    fyKey: '2026_27',
  });
  assert.equal(nextLeaf.available, true);
  assert.equal(nextLeaf.chequeNo, '000104');
  // 10 total leaves across 2 books minus 3 used/cancelled = 7 remaining
  assert.equal(nextLeaf.remainingCount, 7);

  // 6. Verify duplicate & out-of-range validation
  const dupCheck = await validateChequeNumberForBank(companyId, hdfc.id, '000101', {
    ...vaultOpts,
    fyKey: '2026_27',
  });
  assert.equal(dupCheck.valid, false);
  assert.equal(dupCheck.isDuplicate, true);
  assert.equal(dupCheck.existingStatus, 'RECONCILED');

  const cancelledCheck = await validateChequeNumberForBank(companyId, hdfc.id, '000102', {
    ...vaultOpts,
    fyKey: '2026_27',
  });
  assert.equal(cancelledCheck.valid, false);
  assert.equal(cancelledCheck.isDuplicate, true);
  assert.equal(cancelledCheck.existingStatus, 'CANCELLED');

  const outOfRangeCheck = await validateChequeNumberForBank(companyId, hdfc.id, '999999', {
    ...vaultOpts,
    fyKey: '2026_27',
  });
  assert.equal(outOfRangeCheck.valid, false);
  assert.equal(outOfRangeCheck.isOutOfRange, true);

  const okCheck = await validateChequeNumberForBank(companyId, hdfc.id, '000104', {
    ...vaultOpts,
    fyKey: '2026_27',
  });
  assert.equal(okCheck.valid, true);
  assert.equal(okCheck.isDuplicate, false);
  assert.equal(okCheck.isOutOfRange, false);

  // 7. Verify buildChequeLeavesForBank categorizes every leaf and computes PDC countdown
  const { ledgers } = await loadAllLedgers(companyId, vaultOpts);
  const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
    fy: '2026_27',
    passphraseOrCompanyKey: pass,
  });
  const mFile = await vault.loadVaultPartition<Record<string, any>>(companyId, 'masters', {
    passphraseOrCompanyKey: pass,
  });
  const ledgerMap = new Map(ledgers.map((l) => [l.id, l]));
  const { leaves, summary } = buildChequeLeavesForBank({
    bankLedger: hdfc,
    vouchers: (vFile?.vouchers || []) as unknown as AnkeVoucherRecord[],
    ledgerMap,
    registry: mFile?.chequeRegistry || {
      chequeBooks: [],
      leafOverrides: {},
      printConfigs: {},
    },
    referenceTodayIso: '2026-12-10',
  });

  assert.equal(summary.totalLeaves, 10);
  assert.equal(summary.reconciledCount, 1);
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.pdcCount, 1);
  assert.equal(summary.availableCount, 7);
  const pdcLeaf = leaves.find((l) => l.chequeNo === '000103');
  assert.ok(pdcLeaf);
  assert.equal(pdcLeaf.status, 'PDC');
  assert.equal(pdcLeaf.daysUntilMaturity, 10); // 2026-12-20 minus 2026-12-10
  assert.equal(pdcLeaf.maturityLabel, 'Due in 10d');
});

// ============================================================================
// TEST 2: PDC Regularization, Bounce Reversal, Bill-by-Bill Restoration & Rule 32
// ============================================================================
test('PDC regularization and Cheque Bounce reversal enforce Rule 32 lock, restore Bill-by-Bill balances & hash-chain edit_log', async () => {
  const companyId = 'CMP_CHQ_TEST_02';
  const pass = 'anke-chq-pass-02';
  const { vault, vaultOpts, hdfc, debtor, creditor, bankCharges } =
    await seedChequeCompanyFixtures(companyId, pass);

  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const { getPartyPendingBills } = await import('./bill-by-bill-engine');
  const { saveCompanySecurityConfig } = await import('./security-roles-and-lock');
  const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
    './governance-maker-checker-and-editlog'
  );
  const { processChequeBounceReversal, regularizePdcVoucher } = await import(
    './cheque-register-and-printing'
  );
  const { saveLedgerMaster } = await import('./ledger-master');

  // 1. Seed a pending sales bill INV/26-27/001 (₹40,000 Dr) via Journal (simulating invoice)
  const salesLedgerRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Local Sales A/c',
      groupId: 'GRP_SALES_ACCOUNTS',
      openingBalance: 0,
      openingType: 'Cr',
    },
    vaultOpts
  );
  assert.equal(salesLedgerRes.success, true);

  const invJournal = createInitialAccountingVoucherDraft('F7_JOURNAL', '2026-12-01');
  const drDebtor = createEmptyAccountingVoucherLine('Dr');
  drDebtor.ledgerId = debtor.id;
  drDebtor.ledgerName = debtor.name;
  drDebtor.amount = 40000;
  drDebtor.billAllocations = [
    {
      refType: 'New Ref',
      refName: 'INV/26-27/001',
      amount: 40000,
      dueDate: '2026-12-31',
      creditDays: 30,
    },
  ];
  const crSales = createEmptyAccountingVoucherLine('Cr');
  crSales.ledgerId = salesLedgerRes.ledger!.id;
  crSales.ledgerName = salesLedgerRes.ledger!.name;
  crSales.amount = 40000;
  invJournal.lines = [drDebtor, crSales];
  const savedInv = await saveAccountingVoucher(companyId, invJournal, vaultOpts);
  assert.equal(savedInv.success, true, savedInv.errors?.join('; ') || savedInv.error);

  // Verify INV/26-27/001 is pending ₹40,000
  const pendingBeforeReceipt = await getPartyPendingBills(companyId, debtor.id, {
    vault,
    fyKey: '2026_27',
    passphraseOrCompanyKey: pass,
    asOfIsoDate: '2026-12-10',
  });
  const invBillBefore = pendingBeforeReceipt.find((b) => b.refName === 'INV/26-27/001');
  assert.ok(invBillBefore, 'Expected INV/26-27/001 to exist in pending bills');
  assert.equal(invBillBefore.pendingAmount, 40000);

  // 2. Receive customer cheque CHQ889900 (₹40,000) settling INV/26-27/001 via Agst Ref
  const rcpt = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-05');
  rcpt.accountLedgerId = hdfc.id;
  rcpt.accountLedgerName = hdfc.name;
  rcpt.instrumentType = 'Cheque';
  rcpt.instrumentNo = 'CHQ889900';
  rcpt.instrumentDate = '2026-12-05';
  rcpt.narration = 'Cheque CHQ889900 received from Kiran Fabrics against INV/26-27/001';
  const rcptLine = createEmptyAccountingVoucherLine('Cr');
  rcptLine.ledgerId = debtor.id;
  rcptLine.ledgerName = debtor.name;
  rcptLine.amount = 40000;
  rcptLine.paymentMode = 'Cheque';
  rcptLine.instrumentNo = 'CHQ889900';
  rcptLine.instrumentDate = '2026-12-05';
  rcptLine.billAllocations = [
    {
      refType: 'Agst Ref',
      refName: 'INV/26-27/001',
      amount: 40000,
    },
  ];
  rcpt.lines = [rcptLine];
  const savedRcpt = await saveAccountingVoucher(companyId, rcpt, vaultOpts);
  assert.equal(savedRcpt.success, true, savedRcpt.errors?.join('; ') || savedRcpt.error);

  // Confirm INV/26-27/001 is now fully settled (0 pending)
  const pendingAfterReceipt = await getPartyPendingBills(companyId, debtor.id, {
    vault,
    fyKey: '2026_27',
    passphraseOrCompanyKey: pass,
    asOfIsoDate: '2026-12-10',
  });
  assert.equal(
    pendingAfterReceipt.find((b) => b.refName === 'INV/26-27/001'),
    undefined,
    'INV/26-27/001 should be settled after receipt'
  );

  // 3. Also create a vendor PDC payment (cheque 000105, ₹30,000, maturing 2026-12-12)
  const pdcPmt = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-08');
  pdcPmt.accountLedgerId = hdfc.id;
  pdcPmt.accountLedgerName = hdfc.name;
  pdcPmt.instrumentType = 'Cheque';
  pdcPmt.instrumentNo = '000105';
  pdcPmt.instrumentDate = '2026-12-12';
  pdcPmt.isPostDated = true;
  pdcPmt.pdcDate = '2026-12-12';
  const pdcLine = createEmptyAccountingVoucherLine('Dr');
  pdcLine.ledgerId = creditor.id;
  pdcLine.ledgerName = creditor.name;
  pdcLine.amount = 30000;
  pdcLine.paymentMode = 'Cheque';
  pdcLine.instrumentNo = '000105';
  pdcLine.instrumentDate = '2026-12-12';
  pdcPmt.lines = [pdcLine];
  const savedPdc = await saveAccountingVoucher(companyId, pdcPmt, vaultOpts);
  assert.equal(savedPdc.success, true, savedPdc.errors?.join('; ') || savedPdc.error);

  // 4. Enable Rule 32 Lock Date = 2026-12-10 and test lock blocking on locked dates
  await saveCompanySecurityConfig(
    companyId,
    {
      booksLockDate: '2026-12-10',
    },
    { vault, passphraseOrCompanyKey: pass, skipCloudSync: true }
  );

  const lockedPdcReg = await regularizePdcVoucher(companyId, savedPdc.voucher!.id, {
    ...vaultOpts,
    fyKey: '2026_27',
    regularizeDate: '2026-12-09',
  });
  assert.equal(lockedPdcReg.success, false);
  assert.equal(lockedPdcReg.lockBlocked, true);
  assert.equal(lockedPdcReg.requiresOwnerPinOverride, true);

  const lockedBounce = await processChequeBounceReversal(companyId, savedRcpt.voucher!.id, {
    ...vaultOpts,
    fyKey: '2026_27',
    bounceDate: '2026-12-09',
    bounceReason: 'Insufficient Funds',
  });
  assert.equal(lockedBounce.success, false);
  assert.equal(lockedBounce.lockBlocked, true);
  assert.equal(lockedBounce.requiresOwnerPinOverride, true);

  // 5. Regularize PDC on unlocked maturity date 2026-12-12
  const okPdcReg = await regularizePdcVoucher(companyId, savedPdc.voucher!.id, {
    ...vaultOpts,
    fyKey: '2026_27',
    regularizeDate: '2026-12-12',
  });
  assert.equal(okPdcReg.success, true, okPdcReg.error);
  assert.equal(okPdcReg.regularizedDate, '2026-12-12');
  assert.equal((okPdcReg.voucher as Record<string, unknown>)?.isPostDated, false);

  // 6. Execute Cheque Bounce Reversal on CHQ889900 on unlocked date 2026-12-12 with ₹590 Return Charges
  const bounceRes = await processChequeBounceReversal(companyId, savedRcpt.voucher!.id, {
    ...vaultOpts,
    fyKey: '2026_27',
    bounceDate: '2026-12-12',
    bounceReason: 'Funds Insufficient (CTS Return Code 01)',
    returnChargesAmount: 590,
    returnChargesLedgerId: bankCharges.id,
  });
  assert.equal(bounceRes.success, true, bounceRes.error);
  assert.equal(bounceRes.bouncedChequeNo, 'CHQ889900');
  assert.deepEqual(bounceRes.restoredBillRefs, ['INV/26-27/001']);
  assert.ok(bounceRes.reversalVoucher);
  assert.equal(bounceRes.reversalVoucher.voucherType, 'F5_PAYMENT');
  const revDr = bounceRes.reversalVoucher.entries
    .filter((e) => e.side === 'Dr')
    .reduce((sum, e) => sum + e.amount, 0);
  const revCr = bounceRes.reversalVoucher.entries
    .filter((e) => e.side === 'Cr')
    .reduce((sum, e) => sum + e.amount, 0);
  assert.equal(revDr, 40000);
  assert.equal(revCr, 40000);

  assert.ok(bounceRes.returnChargesVoucher);
  const chgDr = bounceRes.returnChargesVoucher.entries
    .filter((e) => e.side === 'Dr')
    .reduce((sum, e) => sum + e.amount, 0);
  const chgCr = bounceRes.returnChargesVoucher.entries
    .filter((e) => e.side === 'Cr')
    .reduce((sum, e) => sum + e.amount, 0);
  assert.equal(chgDr, 590);
  assert.equal(chgCr, 590);

  // Confirm Bill-by-Bill pending balance of INV/26-27/001 is restored to EXACTLY ₹40,000!
  const pendingAfterBounce = await getPartyPendingBills(companyId, debtor.id, {
    vault,
    fyKey: '2026_27',
    passphraseOrCompanyKey: pass,
    asOfIsoDate: '2026-12-15',
  });
  const restoredInv = pendingAfterBounce.find((b) => b.refName === 'INV/26-27/001');
  assert.ok(restoredInv, 'Expected INV/26-27/001 to be restored in pending bills after bounce');
  assert.equal(restoredInv.pendingAmount, 40000);

  // Confirm double-bounce is prevented
  const doubleBounce = await processChequeBounceReversal(companyId, savedRcpt.voucher!.id, {
    ...vaultOpts,
    fyKey: '2026_27',
    bounceDate: '2026-12-13',
  });
  assert.equal(doubleBounce.success, false);
  assert.match(doubleBounce.error || '', /already been bounced and reversed/i);

  // Confirm tamper-proof edit_log.anke hash chain passes verification
  const auditEntries = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: pass,
  });
  assert.ok(
    auditEntries.some((e) => e.entityType === 'PDC_REGULARIZATION'),
    'Expected PDC_REGULARIZATION entry in edit_log.anke'
  );
  assert.ok(
    auditEntries.some((e) => e.entityType === 'CHEQUE_BOUNCE_REVERSAL'),
    'Expected CHEQUE_BOUNCE_REVERSAL entry in edit_log.anke'
  );
  const chainCheck = await verifyEditLogHashChain(companyId, auditEntries);
  assert.equal(chainCheck.valid, true, chainCheck.brokenEntryIds.join(', '));
});

// ============================================================================
// TEST 3: CTS-2010 Print Calibration, Indian Words, Positive Pay CSV & XSS Safety
// ============================================================================
test('CTS-2010 cheque layout, Indian Lakhs/Crores wording, Positive Pay PPS CSV (>= ₹50,000 & Rule 91) & XSS escaping work cleanly', async () => {
  const companyId = 'CMP_CHQ_TEST_03';
  const pass = 'anke-chq-pass-03';
  const { vault, vaultOpts, hdfc, creditor, formulaVendor } = await seedChequeCompanyFixtures(
    companyId,
    pass
  );

  const {
    convertAmountToIndianWords,
    createDefaultCtsPrintConfig,
    exportPositivePayCsv,
    renderChequeRegisterScreenHtml,
    renderCts2010ChequeHtml,
    saveBankCtsPrintConfig,
    buildChequeLeavesForBank,
  } = await import('./cheque-register-and-printing');
  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');
  const { loadAllLedgers } = await import('./ledger-master');

  // 1. Verify Indian Lakhs & Crores currency wording
  assert.equal(
    convertAmountToIndianWords(125450.75),
    'Rupees One Lakh Twenty Five Thousand Four Hundred Fifty and Seventy Five Paise Only'
  );
  assert.equal(convertAmountToIndianWords(10500000), 'Rupees One Crore Five Lakh Only');
  assert.equal(convertAmountToIndianWords(0), 'Rupees Zero Only');

  // 2. Save custom mm offsets to encrypted masters.anke and render CTS-2010 cheque HTML
  const customCfg = {
    ...createDefaultCtsPrintConfig(hdfc.id),
    payeeXMm: 22.5,
    payeeYMm: 26,
    dateXMm: 158,
    dateYMm: 10.5,
    figuresXMm: 155,
    figuresYMm: 44,
  };
  const savedCfg = await saveBankCtsPrintConfig(companyId, customCfg, vaultOpts);
  assert.equal(savedCfg, true);

  const ctsHtml = renderCts2010ChequeHtml(
    {
      bankLedgerId: hdfc.id,
      bankLedgerName: hdfc.name,
      chequeNo: '000101',
      payeeName: 'Mehta <script>alert(1)</script> Exports',
      chequeDateIso: '2026-12-09',
      amount: 125450.75,
      acPayeeOnly: true,
    },
    customCfg
  );

  // Verify exact spaced DDMMYYYY boxes (0,9,1,2,2,0,2,6)
  assert.equal((ctsHtml.match(/class="anke-cts-date-digit"/g) || []).length, 8);
  assert.ok(ctsHtml.includes('A/c Payee Only'));
  assert.ok(ctsHtml.includes('left:22.5mm;top:26mm;'));
  assert.ok(ctsHtml.includes('** 1,25,450.75'));
  assert.ok(ctsHtml.includes('One Lakh Twenty Five Thousand'));
  assert.ok(!ctsHtml.includes('<script>'), 'XSS tag in payeeName must be escaped');
  assert.ok(ctsHtml.includes('&lt;script&gt;'));

  // 3. Issue 3 cheques for Positive Pay CSV test:
  //    - 000101: ₹49,999 (below ₹50,000 threshold -> EXCLUDED)
  //    - 000102: ₹75,000 to formulaVendor (`=HYPERLINK(...)` -> INCLUDED & sanitized!)
  //    - 000103: ₹1,20,000 PDC to creditor -> INCLUDED
  const makePmt = async (
    chqNo: string,
    ledgerId: string,
    ledgerName: string,
    amount: number,
    isPdc = false
  ) => {
    const d = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-10');
    d.accountLedgerId = hdfc.id;
    d.accountLedgerName = hdfc.name;
    d.instrumentType = 'Cheque';
    d.instrumentNo = chqNo;
    d.instrumentDate = isPdc ? '2026-12-25' : '2026-12-10';
    d.isPostDated = isPdc;
    if (isPdc) d.pdcDate = '2026-12-25';
    const ln = createEmptyAccountingVoucherLine('Dr');
    ln.ledgerId = ledgerId;
    ln.ledgerName = ledgerName;
    ln.amount = amount;
    ln.paymentMode = 'Cheque';
    ln.instrumentNo = chqNo;
    ln.instrumentDate = isPdc ? '2026-12-25' : '2026-12-10';
    d.lines = [ln];
    const r = await saveAccountingVoucher(companyId, d, vaultOpts);
    assert.equal(r.success, true, r.errors?.join('; ') || r.error);
  };

  await makePmt('000101', creditor.id, creditor.name, 49999, false);
  await makePmt('000102', formulaVendor.id, formulaVendor.name, 75000, false);
  await makePmt('000103', creditor.id, creditor.name, 120000, true);

  const { ledgers } = await loadAllLedgers(companyId, vaultOpts);
  const vFile = await vault.loadVaultPartition<AnkeVouchersFile>(companyId, 'vouchers', {
    fy: '2026_27',
    passphraseOrCompanyKey: pass,
  });

  const ledgerMap = new Map(ledgers.map((l) => [l.id, l]));
  const { leaves, summary } = buildChequeLeavesForBank({
    bankLedger: hdfc,
    vouchers: (vFile?.vouchers || []) as unknown as AnkeVoucherRecord[],
    ledgerMap,
    registry: { chequeBooks: [], leafOverrides: {}, printConfigs: {} },
    referenceTodayIso: '2026-12-10',
  });

  const pps = exportPositivePayCsv(hdfc, leaves);
  assert.equal(pps.rowCount, 2, 'Only cheques >= ₹50,000 should be exported');
  assert.equal(pps.totalAmount, 195000);
  assert.ok(!pps.csv.includes('49999.00'));
  assert.ok(pps.csv.includes('75000.00'));
  assert.ok(pps.csv.includes('120000.00'));
  // Rule 91 CSV formula-injection neutralization (`=` prefixed with `'`)
  assert.ok(
    pps.csv.includes("'=HYPERLINK("),
    `Expected formula payload to be neutralized with leading apostrophe, got:\n${pps.csv}`
  );

  // 4. Verify renderChequeRegisterScreenHtml escapes XSS in bank name cleanly
  const xssHtml = renderChequeRegisterScreenHtml({
    bankLedger: { ...hdfc, name: 'Bank <img src=x onerror=alert(1)>' },
    books: [],
    summary,
    statusFilter: 'ALL',
    visibleCount: leaves.length,
    activeLeaf: leaves[0] || null,
  });
  assert.ok(!xssHtml.includes('<img src=x'));
  assert.ok(xssHtml.includes('&lt;img src=x'));
});
