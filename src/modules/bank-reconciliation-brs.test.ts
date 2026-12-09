/**
 * ANKE CLOUD OS — BANK RECONCILIATION STATEMENT (BRS) & AUTO STATEMENT MATCHING TEST SUITE
 * Verifies Rules 4, 15, 22, 29, 32, 33, 39, 56, 62, 67, 91, and 100.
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

import { AnkeVaultEngine } from '../core/anke-vault-engine';
import { AnkeAccountingEngine } from '../core/anke-accounting-engine';

async function seedBrsCompanyFixtures(companyId: string, pass: string) {
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster } = await import('./ledger-master');
  const {
    createEmptyAccountingVoucherLine,
    createInitialAccountingVoucherDraft,
    saveAccountingVoucher,
  } = await import('./accounting-vouchers');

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
  };

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: pass,
    skipCloudSync: true,
  });

  // Seed Bank Accounts, Bank OD A/c, Cash, Customer, Vendor
  const hdfcRes = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 100000,
      openingType: 'Dr',
      bankName: 'HDFC Bank',
      bankAccountNo: '50200012345678',
      bankIfsc: 'HDFC0001234',
    },
    vaultOpts
  );
  assert.equal(hdfcRes.success, true, hdfcRes.error);

  const odRes = await saveLedgerMaster(
    companyId,
    {
      name: 'SBI Working Capital OD',
      groupId: 'GRP_BANK_OD_AC',
      openingBalance: 50000,
      openingType: 'Cr',
      bankName: 'State Bank of India',
      bankIfsc: 'SBIN0004321',
    },
    vaultOpts
  );
  assert.equal(odRes.success, true, odRes.error);

  const cashRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Petty Cash',
      groupId: 'GRP_CASH_IN_HAND',
      openingBalance: 20000,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(cashRes.success, true, cashRes.error);

  const custRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Mehta Textiles Pvt Ltd',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
    },
    vaultOpts
  );
  assert.equal(custRes.success, true, custRes.error);

  const vendRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Surat Yarn Mills',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 0,
      openingType: 'Cr',
    },
    vaultOpts
  );
  assert.equal(vendRes.success, true, vendRes.error);

  const hdfc = hdfcRes.ledger!;
  const od = odRes.ledger!;
  const cash = cashRes.ledger!;
  const cust = custRes.ledger!;
  const vend = vendRes.ledger!;

  // 1. F6 Receipt into HDFC (Cheque Deposit ₹25,450.75 on 2026-12-02)
  const rcptDraft = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-12-02');
  rcptDraft.accountLedgerId = hdfc.id;
  rcptDraft.accountLedgerName = hdfc.name;
  rcptDraft.instrumentType = 'Cheque';
  rcptDraft.instrumentNo = 'CHQ445566';
  rcptDraft.instrumentDate = '2026-12-02';
  const rcptLine = createEmptyAccountingVoucherLine('Cr');
  rcptLine.ledgerId = cust.id;
  rcptLine.ledgerName = cust.name;
  rcptLine.paymentMode = 'Cheque';
  rcptLine.instrumentNo = 'CHQ445566';
  rcptLine.instrumentDate = '2026-12-02';
  rcptLine.amount = 25450.75;
  rcptDraft.lines = [rcptLine];
  rcptDraft.narration = 'Cheque received from Mehta Textiles';
  const rcptSaved = await saveAccountingVoucher(companyId, rcptDraft, {
    ...vaultOpts,
    enableMakerCheckerOverride: false,
  });
  assert.equal(rcptSaved.success, true, rcptSaved.error);

  // 2. F5 Payment from HDFC (NEFT Payment ₹14,120.25 on 2026-12-04)
  const payDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-04');
  payDraft.accountLedgerId = hdfc.id;
  payDraft.accountLedgerName = hdfc.name;
  payDraft.instrumentType = 'NEFT';
  payDraft.instrumentNo = 'UTR99887766';
  payDraft.instrumentDate = '2026-12-04';
  const payLine = createEmptyAccountingVoucherLine('Dr');
  payLine.ledgerId = vend.id;
  payLine.ledgerName = vend.name;
  payLine.paymentMode = 'NEFT';
  payLine.instrumentNo = 'UTR99887766';
  payLine.instrumentDate = '2026-12-04';
  payLine.amount = 14120.25;
  payDraft.lines = [payLine];
  payDraft.narration = 'NEFT paid to Surat Yarn Mills';
  const paySaved = await saveAccountingVoucher(companyId, payDraft, {
    ...vaultOpts,
    enableMakerCheckerOverride: false,
  });
  assert.equal(paySaved.success, true, paySaved.error);

  // 3. F4 Contra Cash Deposit into HDFC (₹5,000.00 on 2026-12-05, no cheque/UTR)
  const contraDraft = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-12-05');
  contraDraft.accountLedgerId = hdfc.id;
  contraDraft.accountLedgerName = hdfc.name;
  contraDraft.instrumentType = 'Cash';
  const contraLine = createEmptyAccountingVoucherLine('Cr');
  contraLine.ledgerId = cash.id;
  contraLine.ledgerName = cash.name;
  contraLine.paymentMode = 'Cash';
  contraLine.amount = 5000;
  contraDraft.lines = [contraLine];
  contraDraft.narration = 'Cash deposited into HDFC branch';
  const contraSaved = await saveAccountingVoucher(companyId, contraDraft, {
    ...vaultOpts,
    enableMakerCheckerOverride: false,
  });
  assert.equal(contraSaved.success, true, contraSaved.error);

  // 4. Optional & PDC vouchers MUST be excluded from official BRS calculations
  const optDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-06');
  optDraft.accountLedgerId = hdfc.id;
  optDraft.accountLedgerName = hdfc.name;
  optDraft.voucherStatusTag = 'OPTIONAL';
  const optLine = createEmptyAccountingVoucherLine('Dr');
  optLine.ledgerId = vend.id;
  optLine.ledgerName = vend.name;
  optLine.amount = 99999;
  optDraft.lines = [optLine];
  const optSaved = await saveAccountingVoucher(companyId, optDraft, {
    ...vaultOpts,
    enableMakerCheckerOverride: false,
  });
  assert.equal(optSaved.success, true, optSaved.error);

  const pdcDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-12-06');
  pdcDraft.accountLedgerId = hdfc.id;
  pdcDraft.accountLedgerName = hdfc.name;
  pdcDraft.isPostDated = true;
  pdcDraft.pdcDate = '2026-12-25';
  const pdcLine = createEmptyAccountingVoucherLine('Dr');
  pdcLine.ledgerId = vend.id;
  pdcLine.ledgerName = vend.name;
  pdcLine.amount = 77777;
  pdcDraft.lines = [pdcLine];
  const pdcSaved = await saveAccountingVoucher(companyId, pdcDraft, {
    ...vaultOpts,
    enableMakerCheckerOverride: false,
  });
  assert.equal(pdcSaved.success, true, pdcSaved.error);

  return {
    vault,
    engine,
    vaultOpts,
    hdfc,
    od,
    cash,
    cust,
    vend,
    rcptVoucher: rcptSaved.voucher!,
    payVoucher: paySaved.voucher!,
    contraVoucher: contraSaved.voucher!,
  };
}

test('BRS Core: filters Bank & Bank OD ledgers, computes exact 0.01 reconciliation balances, persists Bank Dates & edit_log.anke', async () => {
  const { loadAllLedgers } = await import('./ledger-master');
  const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
    './governance-maker-checker-and-editlog'
  );
  const {
    computeBankReconciliationSummary,
    getEligibleBankLedgers,
    loadBankReconciliationData,
    saveBrsBankDateUpdates,
  } = await import('./bank-reconciliation-brs');

  const companyId = 'CMP_70001';
  const pass = 'AnkeBrsVaultKey#2026';
  const fx = await seedBrsCompanyFixtures(companyId, pass);

  const { groups, ledgers } = await loadAllLedgers(companyId, fx.vaultOpts);
  const eligibleBanks = getEligibleBankLedgers(ledgers, groups);
  assert.equal(eligibleBanks.length, 2);
  assert.ok(eligibleBanks.some((b) => b.id === fx.hdfc.id));
  assert.ok(eligibleBanks.some((b) => b.id === fx.od.id));
  assert.ok(!eligibleBanks.some((b) => b.id === fx.cash.id));

  // Initial load: all 3 finalized entries unreconciled, Optional & PDC excluded
  const initialData = await loadBankReconciliationData(companyId, fx.hdfc.id, {
    ...fx.vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });

  assert.equal(initialData.allRows.length, 3);
  assert.ok(initialData.summary);
  // 100000 + 25450.75 + 5000 - 14120.25 = 116330.50 Dr
  assert.equal(initialData.summary.balanceAsPerCompanyBooks.amount, 116330.5);
  assert.equal(initialData.summary.balanceAsPerCompanyBooks.side, 'Dr');
  // Add Issued (Cr not cleared) = 14120.25; Less Deposited (Dr not cleared) = 30450.75
  assert.equal(initialData.summary.amountsNotReflectedInBank.addChequesIssuedNotCleared, 14120.25);
  assert.equal(initialData.summary.amountsNotReflectedInBank.lessChequesDepositedNotCleared, 30450.75);
  assert.equal(initialData.summary.amountsNotReflectedInBank.unreconciledCount, 3);
  // Balance as per Bank = 116330.50 + 14120.25 - 30450.75 = 100000.00 Dr
  assert.equal(initialData.summary.balanceAsPerBank.amount, 100000);
  assert.equal(initialData.summary.balanceAsPerBank.side, 'Dr');

  // Guard: Bank Date earlier than Voucher Date is rejected cleanly
  const badDateRes = await saveBrsBankDateUpdates(
    companyId,
    fx.hdfc.id,
    [{ voucherId: fx.rcptVoucher.id, bankDate: '2026-12-01' }],
    { ...fx.vaultOpts, fyKey: '2026_27' }
  );
  assert.equal(badDateRes.success, false);
  assert.ok(badDateRes.errors[0].includes('cannot precede Voucher Date'));

  // Reconcile F6 Receipt on 2026-12-03
  const saveRes = await saveBrsBankDateUpdates(
    companyId,
    fx.hdfc.id,
    [{ voucherId: fx.rcptVoucher.id, bankDate: '2026-12-03' }],
    { ...fx.vaultOpts, fyKey: '2026_27' }
  );
  assert.equal(saveRes.success, true);
  assert.equal(saveRes.reconciledCount, 1);

  const afterData = await loadBankReconciliationData(companyId, fx.hdfc.id, {
    ...fx.vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });
  assert.ok(afterData.summary);
  assert.equal(afterData.summary.amountsNotReflectedInBank.reconciledCount, 1);
  assert.equal(afterData.summary.amountsNotReflectedInBank.unreconciledCount, 2);
  // Now Bank reflects the ₹25,450.75 cheque deposit -> 125,450.75 Dr
  assert.equal(afterData.summary.balanceAsPerBank.amount, 125450.75);
  assert.equal(afterData.summary.balanceAsPerBank.side, 'Dr');

  // Verify Bank OD Cr-side math works symmetrically
  const odSummary = computeBankReconciliationSummary(fx.od, [], '2026-12-31');
  assert.equal(odSummary.balanceAsPerCompanyBooks.amount, 50000);
  assert.equal(odSummary.balanceAsPerCompanyBooks.side, 'Cr');
  assert.equal(odSummary.balanceAsPerBank.amount, 50000);
  assert.equal(odSummary.balanceAsPerBank.side, 'Cr');

  // Verify tamper-proof edit_log.anke integrity
  const editLog = await loadTamperProofEditLog(companyId, {
    vault: fx.vault,
    passphraseOrCompanyKey: pass,
  });
  assert.ok(editLog.some((e) => e.entityType === 'BANK_RECONCILIATION'));
  const chain = await verifyEditLogHashChain(companyId, editLog);
  assert.equal(chain.valid, true);
});

test('Bank Statement CSV/Excel Parser & Auto-Matcher: sanitizes XSS/CSV injection, matches exact 0.01/UTR/±3d, and applies Bank Dates', async () => {
  const {
    applyConfirmedStatementMatches,
    autoMatchBankStatementRows,
    loadBankReconciliationData,
    parseBankStatementText,
  } = await import('./bank-reconciliation-brs');

  const companyId = 'CMP_70002';
  const pass = 'AnkeBrsMatchKey#2026';
  const fx = await seedBrsCompanyFixtures(companyId, pass);

  // Mix of CSV quoted currency, DD-MMM-YYYY dates, XSS payload, and CSV formula injection (=, +, @)
  const maliciousCsv = [
    'Txn Date,Narration / Ref,Cheque / UTR No.,Withdrawal (Dr),Deposit (Cr),Balance',
    '03-Dec-2026,=HYPERLINK("http://evil") Clg Cheque Mehta,CHQ445566,,"25,450.75","1,25,450.75"',
    '05/12/2026,<script>alert(1)</script>NEFT Surat Yarn,+UTR99887766,"14,120.25",,"1,11,330.50"',
    '07-12-2026,@SUM(1+1) Cash Deposit Branch,,,5000.00,"1,16,330.50"',
    '08-12-2026,SMS Alert Charges Q3,,17.70,,"1,16,312.80"',
    '09-12-2026,SB Bank Interest Credit,,,425.50,"1,16,738.30"',
  ].join('\n');

  const parsed = parseBankStatementText(maliciousCsv, {
    referenceIsoDate: '2026-12-10',
    fyKey: '2026_27',
  });

  assert.equal(parsed.detectedHeader, true);
  assert.equal(parsed.rows.length, 5);
  assert.ok(parsed.sanitizedCellCount >= 4);

  // Confirm XSS and formula prefixes were neutralized cleanly
  assert.ok(!parsed.rows[0].narration.startsWith('='));
  assert.ok(!parsed.rows[1].narration.includes('<script>'));
  assert.equal(parsed.rows[1].chequeOrUtrNo, 'UTR99887766');
  assert.ok(!parsed.rows[2].narration.startsWith('@'));
  assert.equal(parsed.rows[0].depositAmount, 25450.75);
  assert.equal(parsed.rows[1].withdrawalAmount, 14120.25);
  assert.equal(parsed.rows[2].txnDate, '2026-12-07');

  // Also test pasted tabular Excel (TSV) without header row
  const tsvNoHeader = '08-12-2026\tBank Folio Fee\t\t118.00\t\t116194.80';
  const tsvParsed = parseBankStatementText(tsvNoHeader, { referenceIsoDate: '2026-12-10' });
  assert.equal(tsvParsed.delimiter, '\t');
  assert.equal(tsvParsed.detectedHeader, false);
  assert.equal(tsvParsed.rows.length, 1);
  assert.equal(tsvParsed.rows[0].withdrawalAmount, 118);

  // Load book rows and run Auto-Matcher
  const brsData = await loadBankReconciliationData(companyId, fx.hdfc.id, {
    ...fx.vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });
  const matchRes = autoMatchBankStatementRows(parsed.rows, brsData.allRows);

  assert.equal(matchRes.summary.totalStatementRows, 5);
  assert.equal(matchRes.summary.matchedCount, 3);
  assert.equal(matchRes.summary.exactInstrumentCount, 2);
  assert.equal(matchRes.summary.amountDateCount, 1);
  assert.equal(matchRes.summary.unmatchedCount, 2);

  assert.equal(matchRes.matches[0].status, 'MATCHED_EXACT_INSTRUMENT_DATE');
  assert.equal(matchRes.matches[0].matchedBookRow?.voucherId, fx.rcptVoucher.id);
  assert.equal(matchRes.matches[0].suggestedBankDate, '2026-12-03');

  assert.equal(matchRes.matches[1].status, 'MATCHED_EXACT_INSTRUMENT_DATE');
  assert.equal(matchRes.matches[1].matchedBookRow?.voucherId, fx.payVoucher.id);
  assert.equal(matchRes.matches[1].suggestedBankDate, '2026-12-05');

  assert.equal(matchRes.matches[2].status, 'MATCHED_AMOUNT_DATE');
  assert.equal(matchRes.matches[2].matchedBookRow?.voucherId, fx.contraVoucher.id);
  assert.equal(matchRes.matches[2].suggestedBankDate, '2026-12-07');

  assert.equal(matchRes.matches[3].status, 'UNMATCHED');
  assert.equal(matchRes.matches[4].status, 'UNMATCHED');

  // Apply all 3 confirmed matches to encrypted vault
  const applyRes = await applyConfirmedStatementMatches(
    companyId,
    fx.hdfc.id,
    matchRes.matches,
    { ...fx.vaultOpts, fyKey: '2026_27' }
  );
  assert.equal(applyRes.success, true);
  assert.equal(applyRes.reconciledCount, 3);

  const afterApply = await loadBankReconciliationData(companyId, fx.hdfc.id, {
    ...fx.vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });
  assert.equal(afterApply.summary?.amountsNotReflectedInBank.unreconciledCount, 0);
  assert.equal(
    afterApply.summary?.balanceAsPerBank.amount,
    afterApply.summary?.balanceAsPerCompanyBooks.amount
  );
  assert.equal(afterApply.summary?.balanceAsPerBank.amount, 116330.5);
});

test('Quick Voucher [C] from Unmatched Statement Lines: enforces Rule 32 Lock Date, posts balanced F5/F6 pre-reconciled, and renders XSS-safe HTML & CSV', async () => {
  const { saveCompanySecurityConfig } = await import('./security-roles-and-lock');
  const {
    autoMatchBankStatementRows,
    createQuickVoucherFromStatementRow,
    exportBrsToCsv,
    loadBankReconciliationData,
    parseBankStatementText,
    renderBankReconciliationScreenHtml,
    renderBankStatementImportDrawerHtml,
  } = await import('./bank-reconciliation-brs');

  const companyId = 'CMP_70003';
  const pass = 'AnkeBrsQuickVch#2026';
  const fx = await seedBrsCompanyFixtures(companyId, pass);

  // Set statutory GST/ITR Lock Date to 2026-12-08
  await saveCompanySecurityConfig(
    companyId,
    {
      booksLockDate: '2026-12-08',
    },
    {
      vault: fx.vault,
      passphraseOrCompanyKey: pass,
      skipCloudSync: true,
    }
  );

  const parsed = parseBankStatementText(
    [
      'Txn Date,Narration / Ref,Cheque / UTR No.,Withdrawal (Dr),Deposit (Cr),Balance',
      '08-12-2026,SMS Alert Charges Q3,,17.70,,116312.80',
      '09-12-2026,Bank Interest Received,,0,425.50,116738.30',
    ].join('\n'),
    { referenceIsoDate: '2026-12-10', fyKey: '2026_27' }
  );

  // 1. Blocked by Rule 32 Lock Date (08-12-2026 <= lock date 08-12-2026) without Owner PIN override
  const blockedRes = await createQuickVoucherFromStatementRow(
    companyId,
    fx.hdfc.id,
    parsed.rows[0],
    {
      ...fx.vaultOpts,
      ownerPinOverrideVerified: false,
    }
  );
  assert.equal(blockedRes.success, false);
  assert.equal(blockedRes.lockBlocked, true);
  assert.equal(blockedRes.requiresOwnerPinOverride, true);

  // 2. With Owner PIN override verified, SMS Alert Charges posts as pre-reconciled F5 Payment
  const chargeRes = await createQuickVoucherFromStatementRow(
    companyId,
    fx.hdfc.id,
    parsed.rows[0],
    {
      ...fx.vaultOpts,
      ownerPinOverrideVerified: true,
    }
  );
  assert.equal(chargeRes.success, true, chargeRes.error);
  assert.equal(chargeRes.voucher?.voucherType, 'F5_PAYMENT');
  assert.equal(chargeRes.voucher?.totalAmount, 17.7);
  assert.equal(chargeRes.bankDate, '2026-12-08');
  assert.equal(chargeRes.counterLedger?.name, 'Bank Charges');

  // 3. Unlocked date (09-12-2026 > lock date) posts Bank Interest as pre-reconciled F6 Receipt
  const intRes = await createQuickVoucherFromStatementRow(
    companyId,
    fx.hdfc.id,
    parsed.rows[1],
    {
      ...fx.vaultOpts,
      ownerPinOverrideVerified: false,
    }
  );
  assert.equal(intRes.success, true, intRes.error);
  assert.equal(intRes.voucher?.voucherType, 'F6_RECEIPT');
  assert.equal(intRes.voucher?.totalAmount, 425.5);
  assert.equal(intRes.bankDate, '2026-12-09');
  assert.equal(intRes.counterLedger?.name, 'Bank Interest Received');

  // Verify both newly created Quick Vouchers appear in BRS already reconciled
  const finalBrs = await loadBankReconciliationData(companyId, fx.hdfc.id, {
    ...fx.vaultOpts,
    fyKey: '2026_27',
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });
  const chargeRow = finalBrs.allRows.find((r) => r.voucherId === chargeRes.voucher?.id);
  const intRow = finalBrs.allRows.find((r) => r.voucherId === intRes.voucher?.id);
  assert.equal(chargeRow?.bankDate, '2026-12-08');
  assert.equal(chargeRow?.reconciledSource, 'QUICK_VOUCHER');
  assert.equal(intRow?.bankDate, '2026-12-09');
  assert.equal(intRow?.reconciledSource, 'QUICK_VOUCHER');

  // Verify Rule 91 CSV Export & XSS-safe HTML renderers
  const csv = exportBrsToCsv(fx.hdfc, finalBrs.allRows, finalBrs.summary!, {
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
  });
  assert.ok(csv.includes('Balance as per Company Books'));
  assert.ok(csv.includes('Amounts not reflected in Bank'));
  assert.ok(csv.includes('Balance as per Bank'));

  const screenHtml = renderBankReconciliationScreenHtml({
    bankLedger: { ...fx.hdfc, name: '<img src=x onerror=alert(1)> HDFC' },
    summary: finalBrs.summary!,
    fromDate: '2026-04-01',
    toDate: '2026-12-31',
    showReconciled: false,
    visibleCount: 3,
    dirtyCount: 0,
    statementPanelOpen: true,
  });
  assert.ok(!screenHtml.includes('<img src=x'));
  assert.ok(screenHtml.includes('&lt;img src=x onerror=alert(1)&gt; HDFC'));
  assert.ok(screenHtml.includes('Balance as per Company Books'));
  assert.ok(screenHtml.includes('Balance as per Bank'));

  const stmtHtml = renderBankStatementImportDrawerHtml({
    bankLedgerName: '<b>HDFC</b>',
    rawText: '<script>x</script>',
    parseResult: parsed,
    matchResult: autoMatchBankStatementRows(parsed.rows, finalBrs.allRows),
    activeStmtIndex: 0,
  });
  assert.ok(!stmtHtml.includes('<script>x</script>'));
  assert.ok(!stmtHtml.includes('<b>HDFC</b>'));
});
