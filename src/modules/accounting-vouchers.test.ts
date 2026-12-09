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

const { AnkeVaultEngine } = await import('../core/anke-vault-engine');
const {
  AnkeAccountingEngine,
  getCachedCompanyWorkspace,
  invalidateCompanyWorkspaceCache,
  updateCachedCompanyWorkspace,
} = await import('../core/anke-accounting-engine');
const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
const { saveLedgerMaster, loadAllLedgers } = await import('./ledger-master');
const {
  saveCompanyFeatureConfig,
  clearCompanyFeatureConfigCache,
} = await import('./company-features-f11');
const {
  setActiveCompanyRole,
  saveCompanySecurityConfig,
} = await import('./security-roles-and-lock');
const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
  './governance-maker-checker-and-editlog'
);
const { saveBudget } = await import('./voucher-numbering-costcenters-budgets');
const {
  STAFF_SALARY_ADVANCE_GROUP_ID,
  STAFF_SALARY_ADVANCE_LEDGER_NAME,
  applyStaffSalaryAdvanceToDraft,
  buildDoubleEntryPostingsFromDraft,
  computeCashDenominationTotal,
  computeLiveLedgerBalance,
  createInitialAccountingVoucherDraft,
  duplicateAccountingVoucherDraft,
  ensureStaffSalaryAdvanceLedger,
  evaluateAccountingStatutoryAlerts,
  filterLedgersForAccountingVoucher,
  getDefaultEntryModeForVoucherType,
  loadAccountingVouchersForFy,
  renderAccountingVoucherHtml,
  saveAccountingVoucher,
  toggleAccountingVoucherMode,
} = await import('./accounting-vouchers');

async function seedCompanyLedgers(
  vault: InstanceType<typeof AnkeVaultEngine>,
  companyId: string
) {
  setActiveCompanyRole(companyId, 'Owner');
  const { groups } = await initializeDefaultChartOfAccounts(companyId, { vault });

  const cashRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Cash-in-Hand Main',
      groupId: 'GRP_CASH_IN_HAND',
      openingBalance: 15000,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );
  const bankRes = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 250000,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );
  const odRes = await saveLedgerMaster(
    companyId,
    {
      name: 'SBI Bank OD A/c',
      groupId: 'GRP_BANK_OD_AC',
      openingBalance: 50000,
      openingType: 'Cr',
    },
    { vault, role: 'Owner' }
  );
  const rentRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Office Rent Expense',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );
  const salaryRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Staff Salary Expense',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );
  const debtorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Patel Textiles Pvt Ltd',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 300000,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );

  assert.ok(cashRes.ledger && bankRes.ledger && odRes.ledger && rentRes.ledger && salaryRes.ledger && debtorRes.ledger);
  const { ledgers } = await loadAllLedgers(companyId, { vault });

  return {
    groups,
    ledgers,
    cash: cashRes.ledger,
    bank: bankRes.ledger,
    od: odRes.ledger,
    rent: rentRes.ledger,
    salary: salaryRes.ledger,
    debtor: debtorRes.ledger,
  };
}

test('Rule 99 Default Entry Modes & Ctrl+H lossless Single <-> Double mode toggle', async () => {
  assert.equal(getDefaultEntryModeForVoucherType('F4_CONTRA'), 'SINGLE_ENTRY');
  assert.equal(getDefaultEntryModeForVoucherType('F5_PAYMENT'), 'SINGLE_ENTRY');
  assert.equal(getDefaultEntryModeForVoucherType('F6_RECEIPT'), 'SINGLE_ENTRY');
  assert.equal(getDefaultEntryModeForVoucherType('F7_JOURNAL'), 'DOUBLE_ENTRY');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_AV_01';
  const { groups, ledgers, bank, rent } = await seedCompanyLedgers(vault, companyId);

  const single = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-15', 'PAY/0001');
  single.accountLedgerId = bank.id;
  single.accountLedgerName = bank.name;
  single.instrumentType = 'NEFT';
  single.instrumentNo = 'UTR987654';
  single.lines[0].ledgerId = rent.id;
  single.lines[0].ledgerName = rent.name;
  single.lines[0].billRef = 'RENT-APR';
  single.lines[0].amount = 18500.5;

  // Toggle Single -> Double (Ctrl+H) without losing lines or amounts
  const doubled = toggleAccountingVoucherMode(single, ledgers, groups);
  assert.equal(doubled.entryMode, 'DOUBLE_ENTRY');
  assert.equal(doubled.lines.length, 2);
  assert.equal(doubled.lines[0].side, 'Dr');
  assert.equal(doubled.lines[0].ledgerId, rent.id);
  assert.equal(doubled.lines[0].amount, 18500.5);
  assert.equal(doubled.lines[0].billRef, 'RENT-APR');
  assert.equal(doubled.lines[1].side, 'Cr');
  assert.equal(doubled.lines[1].ledgerId, bank.id);
  assert.equal(doubled.lines[1].amount, 18500.5);

  const builtDouble = buildDoubleEntryPostingsFromDraft(doubled, ledgers, groups);
  assert.equal(builtDouble.valid, true);
  assert.equal(builtDouble.totalDebit, 18500.5);
  assert.equal(builtDouble.totalCredit, 18500.5);

  // Toggle Double -> Single (Ctrl+H) preserves header bank account and Particulars row
  const backToSingle = toggleAccountingVoucherMode(doubled, ledgers, groups);
  assert.equal(backToSingle.entryMode, 'SINGLE_ENTRY');
  assert.equal(backToSingle.accountLedgerId, bank.id);
  assert.equal(backToSingle.lines.length, 1);
  assert.equal(backToSingle.lines[0].ledgerId, rent.id);
  assert.equal(backToSingle.lines[0].amount, 18500.5);
  assert.equal(backToSingle.lines[0].billRef, 'RENT-APR');
});

test('Rule 70 F4 Contra: restricts ledgers to Cash/Bank/OD, blocks self-transfer, validates cash denominations', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_AV_02';
  const { groups, ledgers, cash, bank, od, rent } = await seedCompanyLedgers(vault, companyId);

  const contraEligible = filterLedgersForAccountingVoucher(ledgers, groups, 'F4_CONTRA', 'PARTICULARS');
  const eligibleIds = new Set(contraEligible.map((l) => l.id));
  assert.equal(eligibleIds.has(cash.id), true);
  assert.equal(eligibleIds.has(bank.id), true);
  assert.equal(eligibleIds.has(od.id), true);
  assert.equal(eligibleIds.has(rent.id), false);

  // Reject non-Cash/Bank ledger in F4 Contra
  const invalidExpenseContra = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-04-16');
  invalidExpenseContra.accountLedgerId = bank.id;
  invalidExpenseContra.accountLedgerName = bank.name;
  invalidExpenseContra.lines[0].ledgerId = rent.id;
  invalidExpenseContra.lines[0].ledgerName = rent.name;
  invalidExpenseContra.lines[0].amount = 5000;
  const invalidCheck = buildDoubleEntryPostingsFromDraft(invalidExpenseContra, ledgers, groups);
  assert.equal(invalidCheck.valid, false);
  assert.ok(invalidCheck.errors.some((e) => e.includes('Cash-in-Hand, Bank Accounts, or Bank OD')));

  // Reject same-account self-transfer in F4 Contra
  const selfTransfer = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-04-16');
  selfTransfer.accountLedgerId = bank.id;
  selfTransfer.accountLedgerName = bank.name;
  selfTransfer.lines[0].ledgerId = bank.id;
  selfTransfer.lines[0].ledgerName = bank.name;
  selfTransfer.lines[0].amount = 5000;
  const selfCheck = buildDoubleEntryPostingsFromDraft(selfTransfer, ledgers, groups);
  assert.equal(selfCheck.valid, false);
  assert.ok(selfCheck.errors.some((e) => e.includes('same Cash/Bank account')));

  // Cash denomination breakdown mismatch is caught; exact breakdown saves cleanly
  const cashDeposit = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-04-16');
  cashDeposit.accountLedgerId = bank.id;
  cashDeposit.accountLedgerName = bank.name;
  cashDeposit.instrumentType = 'Cash';
  cashDeposit.instrumentNo = 'SLIP-401';
  cashDeposit.lines[0].ledgerId = cash.id;
  cashDeposit.lines[0].ledgerName = cash.name;
  cashDeposit.lines[0].amount = 10000;
  cashDeposit.cashDenominations = { d500: 10, d200: 10, d100: 10, d50: 0, d20: 0, d10: 0 }; // 8000 != 10000
  assert.equal(computeCashDenominationTotal(cashDeposit.cashDenominations), 8000);
  const mismatchCheck = buildDoubleEntryPostingsFromDraft(cashDeposit, ledgers, groups);
  assert.equal(mismatchCheck.valid, false);

  cashDeposit.cashDenominations = { d500: 15, d200: 10, d100: 5, d50: 0, d20: 0, d10: 0 }; // 7500 + 2000 + 500 = 10000
  assert.equal(computeCashDenominationTotal(cashDeposit.cashDenominations), 10000);

  const saved = await saveAccountingVoucher(companyId, cashDeposit, {
    vault,
    accountingEngine: engine,
    role: 'Owner',
    userName: 'Owner',
  });
  assert.equal(saved.success, true);
  assert.ok(saved.voucher);
  assert.equal(saved.voucher.voucherType, 'F4_CONTRA');
  assert.equal(saved.voucher.cashDenominations?.d500, 15);
  assert.equal(engine.getLedgerClosingBalance(cash.id).amount, 5000);
  assert.equal(engine.getLedgerClosingBalance(bank.id).amount, 260000);
});

test('Rule 55 F5 Payment Staff Salary Advance (ઉપાડ): routes to Loans & Advances (Asset) and blocks Salary Expense', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_AV_03';
  const { groups, ledgers: initialLedgers, bank, salary } = await seedCompanyLedgers(vault, companyId);

  const advLedger = await ensureStaffSalaryAdvanceLedger(companyId, { vault });
  assert.ok(advLedger);
  assert.equal(advLedger.name, STAFF_SALARY_ADVANCE_LEDGER_NAME);
  assert.equal(advLedger.groupId, STAFF_SALARY_ADVANCE_GROUP_ID);

  const { ledgers } = await loadAllLedgers(companyId, { vault });

  // Blocking accidental routing into Salary Expense when Staff Advance toggle is enabled
  const wrongDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-18');
  wrongDraft.accountLedgerId = bank.id;
  wrongDraft.accountLedgerName = bank.name;
  wrongDraft.isStaffSalaryAdvance = true;
  wrongDraft.lines[0].ledgerId = salary.id;
  wrongDraft.lines[0].ledgerName = salary.name;
  wrongDraft.lines[0].amount = 8000;

  const wrongCheck = buildDoubleEntryPostingsFromDraft(wrongDraft, ledgers, groups);
  assert.equal(wrongCheck.valid, false);
  assert.ok(wrongCheck.errors.some((e) => e.includes('Staff Salary Advance')));

  // Clean routing via applyStaffSalaryAdvanceToDraft
  const routed = applyStaffSalaryAdvanceToDraft(wrongDraft, advLedger, 'Ramesh Bhai');
  assert.equal(routed.lines[0].ledgerId, advLedger.id);
  assert.equal(routed.lines[0].billRef, 'UPAD-Ramesh Bhai');
  assert.ok(routed.narration.includes('ઉપાડ'));

  const saved = await saveAccountingVoucher(companyId, routed, {
    vault,
    accountingEngine: engine,
    role: 'Owner',
  });
  assert.equal(saved.success, true);
  assert.equal(saved.voucher?.isStaffSalaryAdvance, true);
  assert.equal(saved.voucher?.staffEmployeeName, 'Ramesh Bhai');
  assert.equal(engine.getLedgerClosingBalance(advLedger.id).amount, 8000);
  assert.equal(engine.getLedgerClosingBalance(salary.id).amount, 0);
});

test('Rules 14, 15, 57 Statutory Alerts: Section 40A(3) (>₹10,000/day), Section 269ST (>=₹2,00,000), and Negative Cash', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_AV_04';
  const { groups, ledgers, cash, rent, debtor } = await seedCompanyLedgers(vault, companyId);

  // 1) First cash payment of ₹6,000 -> under ₹10,000 limit and positive cash (15,000 - 6,000 = 9,000)
  const pay1 = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-20');
  pay1.accountLedgerId = cash.id;
  pay1.accountLedgerName = cash.name;
  pay1.lines[0].ledgerId = rent.id;
  pay1.lines[0].ledgerName = rent.name;
  pay1.lines[0].amount = 6000;

  const save1 = await saveAccountingVoucher(companyId, pay1, { vault, accountingEngine: engine, role: 'Owner' });
  assert.equal(save1.success, true);
  assert.equal(save1.statutoryAlerts?.length, 0);

  // 2) Second same-day cash payment of ₹10,000 to same Rent ledger:
  //    Aggregate = ₹16,000 (> ₹10,000 => Section 40A(3)) AND Cash becomes 9,000 - 10,000 = -1,000 Cr (Negative Cash)!
  const pay2 = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-20');
  pay2.accountLedgerId = cash.id;
  pay2.accountLedgerName = cash.name;
  pay2.lines[0].ledgerId = rent.id;
  pay2.lines[0].ledgerName = rent.name;
  pay2.lines[0].amount = 10000;

  const existingAfter1 = await loadAccountingVouchersForFy(companyId, '2026-27', { vault });
  const alerts2 = evaluateAccountingStatutoryAlerts(pay2, {
    ledgers,
    groups,
    existingVouchers: existingAfter1,
  });

  const codes = new Set(alerts2.map((a) => a.code));
  assert.equal(codes.has('SECTION_40A3_CASH_PAYMENT'), true);
  assert.equal(codes.has('NEGATIVE_CASH_BALANCE'), true);

  // 3) Cash receipt of ₹2,00,000 from Sundry Debtor -> Section 269ST alert
  const rec269 = createInitialAccountingVoucherDraft('F6_RECEIPT', '2026-04-21');
  rec269.accountLedgerId = cash.id;
  rec269.accountLedgerName = cash.name;
  rec269.lines[0].ledgerId = debtor.id;
  rec269.lines[0].ledgerName = debtor.name;
  rec269.lines[0].amount = 200000;

  const alerts269 = evaluateAccountingStatutoryAlerts(rec269, {
    ledgers,
    groups,
    existingVouchers: existingAfter1,
  });
  assert.ok(alerts269.some((a) => a.code === 'SECTION_269ST_CASH_RECEIPT'));
});

test('Rule 39 F7 Journal: strict 1-paisa Dr === Cr validation + encrypted vault & Edit Log persistence', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_AV_05';
  const { rent, debtor } = await seedCompanyLedgers(vault, companyId);

  const jrn = createInitialAccountingVoucherDraft('F7_JOURNAL', '2026-05-05');
  assert.equal(jrn.entryMode, 'DOUBLE_ENTRY');
  jrn.lines[0].side = 'Dr';
  jrn.lines[0].ledgerId = rent.id;
  jrn.lines[0].ledgerName = rent.name;
  jrn.lines[0].amount = 12345.67;
  jrn.lines[1].side = 'Cr';
  jrn.lines[1].ledgerId = debtor.id;
  jrn.lines[1].ledgerName = debtor.name;
  jrn.lines[1].amount = 12345.66; // 1-paisa mismatch must fail!

  const failed = await saveAccountingVoucher(companyId, jrn, {
    vault,
    accountingEngine: engine,
    role: 'Owner',
  });
  assert.equal(failed.success, false);
  assert.ok(failed.error?.includes('Double-entry mismatch'));

  // Fix 1-paisa mismatch -> saves cleanly + writes tamper-proof Edit Log
  jrn.lines[1].amount = 12345.67;
  jrn.narration = 'Being journal adjustment for rent credit note';
  const saved = await saveAccountingVoucher(companyId, jrn, {
    vault,
    accountingEngine: engine,
    role: 'Owner',
    userName: 'CA Harsh',
  });
  assert.equal(saved.success, true);
  assert.ok(saved.voucher?.voucherNo.startsWith('JRN/'));

  const stored = await loadAccountingVouchersForFy(companyId, '2026-27', { vault });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, saved.voucher?.id);

  const editLogs = await loadTamperProofEditLog(companyId, { vault });
  assert.ok(editLogs.some((e) => e.entityId === saved.voucher?.id && e.entityType === 'F7_JOURNAL'));
  const chain = await verifyEditLogHashChain(companyId, editLogs);
  assert.equal(chain.valid, true);
});

test('Rules 32, 33, 49, 62 & Alt+2: Lock Date blocks, PDC/Optional excluded from balance, Maker-Checker PENDING_APPROVAL, Budget Warning & Duplication', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_AV_06';
  clearCompanyFeatureConfigCache();

  try {
    const { ledgers, bank, rent } = await seedCompanyLedgers(vault, companyId);

    // Enable Maker-Checker in F11 & set Lock Date to 2026-03-31
    await saveCompanyFeatureConfig(
      companyId,
      { enableMakerChecker: true, enableCostCenters: true },
      { vault }
    );
    await saveCompanySecurityConfig(
      companyId,
      { booksLockDate: '2026-03-31', staffBackdateLimitDays: 30 },
      { vault }
    );

    // Create a Monthly Budget of ₹5,000 for Office Rent Expense (FY 2026-27)
    const budgetRes = await saveBudget(
      companyId,
      {
        name: 'Office Rent Monthly Cap',
        targetType: 'LEDGER',
        targetId: rent.id,
        targetName: rent.name,
        periodType: 'MONTHLY',
        fyKey: '2026-27',
        limitAmount: 5000,
      },
      { vault, role: 'Owner' }
    );
    assert.equal(budgetRes.success, true);

    // 1) Locked date must be blocked even for Owner unless PIN override is verified
    const lockedDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-03-25');
    lockedDraft.accountLedgerId = bank.id;
    lockedDraft.accountLedgerName = bank.name;
    lockedDraft.lines[0].ledgerId = rent.id;
    lockedDraft.lines[0].ledgerName = rent.name;
    lockedDraft.lines[0].amount = 4000;

    const lockedResult = await saveAccountingVoucher(companyId, lockedDraft, {
      vault,
      accountingEngine: engine,
      role: 'Owner',
      referenceTodayIso: '2026-04-20',
    });
    assert.equal(lockedResult.success, false);
    assert.equal(lockedResult.lockBlocked, true);

    // 2) JuniorTrainee saving an overspend Regular payment -> PENDING_APPROVAL + Budget Variance warning
    const traineeDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-15');
    traineeDraft.accountLedgerId = bank.id;
    traineeDraft.accountLedgerName = bank.name;
    traineeDraft.lines[0].ledgerId = rent.id;
    traineeDraft.lines[0].ledgerName = rent.name;
    traineeDraft.lines[0].amount = 7500; // Exceeds ₹5,000 monthly budget

    const traineeSave = await saveAccountingVoucher(companyId, traineeDraft, {
      vault,
      accountingEngine: engine,
      role: 'JuniorTrainee',
      userName: 'Trainee Kajal',
      referenceTodayIso: '2026-04-20',
    });
    assert.equal(traineeSave.success, true);
    assert.equal(traineeSave.voucher?.approvalStatus, 'PENDING_APPROVAL');
    assert.ok((traineeSave.budgetWarnings?.length ?? 0) > 0);

    // Pending approval voucher is excluded from finalized live balance calculation
    const storedAfterTrainee = await loadAccountingVouchersForFy(companyId, '2026-27', { vault });
    const liveRent = computeLiveLedgerBalance(rent, storedAfterTrainee);
    assert.equal(liveRent.amount, 0);

    // 3) Owner saves an OPTIONAL + PDC voucher -> excluded from finalized balances
    const pdcOptDraft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-19');
    pdcOptDraft.accountLedgerId = bank.id;
    pdcOptDraft.accountLedgerName = bank.name;
    pdcOptDraft.isPostDated = true;
    pdcOptDraft.pdcDate = '2026-05-15';
    pdcOptDraft.voucherStatusTag = 'OPTIONAL';
    pdcOptDraft.lines[0].ledgerId = rent.id;
    pdcOptDraft.lines[0].ledgerName = rent.name;
    pdcOptDraft.lines[0].amount = 9000;

    const pdcSave = await saveAccountingVoucher(companyId, pdcOptDraft, {
      vault,
      accountingEngine: engine,
      role: 'Owner',
      referenceTodayIso: '2026-04-20',
    });
    assert.equal(pdcSave.success, true);
    assert.equal(pdcSave.voucher?.isPostDated, true);
    assert.equal(pdcSave.voucher?.pdcDate, '2026-05-15');
    assert.equal(pdcSave.voucher?.status, 'optional');
    assert.equal(engine.getLedgerClosingBalance(rent.id).amount, 0);

    // 4) Alt+2 Duplicate creates fresh draft with cleared ID and next auto voucher number
    const dup = await duplicateAccountingVoucherDraft(companyId, pdcOptDraft, { vault });
    assert.equal(dup.id, undefined);
    assert.notEqual(dup.voucherNo, pdcSave.voucher?.voucherNo);
    assert.equal(dup.lines[0].amount, 9000);
    assert.ok(ledgers.length > 0);
  } finally {
    clearCompanyFeatureConfigCache();
  }
});

test('Rule 91 XSS Sanitization: HTML renderer escapes malicious narration, voucher numbers, and ledger names', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_AV_07';
  const { groups, ledgers, bank } = await seedCompanyLedgers(vault, companyId);

  const draft = createInitialAccountingVoucherDraft('F5_PAYMENT', '2026-04-22', '<script>alert(1)</script>');
  draft.accountLedgerId = bank.id;
  draft.accountLedgerName = bank.name;
  draft.narration = '<img src=x onerror="evil()">';
  draft.lines[0].ledgerName = '"><svg onload=alert(2)>';

  const html = renderAccountingVoucherHtml({
    draft,
    ledgers,
    groups,
    existingVouchers: [],
    activeRowIndex: 0,
    costCentersEnabled: false,
    udfDefinitions: [],
  });

  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('<svg onload'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('UI & Voucher Overhaul: F7 Journal uses 4-column Double-Entry table with tfoot totals, F4-F6 hide clutter & rule numbers, and workspace cache works', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_AV_08';
  const { groups, ledgers, cash, rent } = await seedCompanyLedgers(vault, companyId);

  // 1) F7 Journal renders true 4-column Double-Entry table (Dr/Cr, Particulars, Debit, Credit) + tfoot totals
  const jvDraft = createInitialAccountingVoucherDraft('F7_JOURNAL', '2026-04-25', 'JV-001');
  jvDraft.lines[0].side = 'Dr';
  jvDraft.lines[0].ledgerId = rent.id;
  jvDraft.lines[0].ledgerName = rent.name;
  jvDraft.lines[0].amount = 15000;
  jvDraft.lines[1].side = 'Cr';
  jvDraft.lines[1].ledgerId = cash.id;
  jvDraft.lines[1].ledgerName = cash.name;
  jvDraft.lines[1].amount = 15000;

  const jvHtml = renderAccountingVoucherHtml({
    draft: jvDraft,
    ledgers,
    groups,
    existingVouchers: [],
    activeRowIndex: 0,
    costCentersEnabled: false,
    udfDefinitions: [],
  });

  assert.ok(jvHtml.includes('Dr / Cr</th>'));
  assert.ok(jvHtml.includes('Particulars</th>'));
  assert.ok(jvHtml.includes('Debit (₹)'));
  assert.ok(jvHtml.includes('Credit (₹)'));
  assert.ok(jvHtml.includes('<tfoot>'));
  assert.ok(jvHtml.includes('data-anke-lookup="1"'));
  assert.ok(jvHtml.includes('data-anke-enter-submit="1"'));
  assert.equal(/Rule \d+/i.test(jvHtml), false, 'No developer rule numbers in Journal HTML');
  assert.equal(jvHtml.includes('Custom Voucher Fields'), false, 'Empty UDF box must be hidden');

  // 2) F4 Contra defaults to clean Single-Entry without Cash Denomination panel unless revealed
  const contraDraft = createInitialAccountingVoucherDraft('F4_CONTRA', '2026-04-25', 'CNT-001');
  contraDraft.accountLedgerId = cash.id;
  contraDraft.accountLedgerName = cash.name;

  const contraHtml = renderAccountingVoucherHtml({
    draft: contraDraft,
    ledgers,
    groups,
    existingVouchers: [],
    activeRowIndex: 0,
    costCentersEnabled: false,
    udfDefinitions: [],
  });

  assert.ok(contraHtml.includes('Particulars</th>'));
  assert.ok(contraHtml.includes('Amount (₹)'));
  assert.equal(contraHtml.includes('Banking Instrument &amp; Cash Denomination'), false);
  assert.equal(/Rule \d+/i.test(contraHtml), false, 'No developer rule numbers in Contra HTML');

  // 3) In-memory workspace cache round-trips and invalidates cleanly
  invalidateCompanyWorkspaceCache(companyId);
  assert.equal(getCachedCompanyWorkspace(companyId), null);
  updateCachedCompanyWorkspace(companyId, {
    groups,
    ledgers,
    fyKey: '2026-27',
    vouchers: [],
  });
  const cached = getCachedCompanyWorkspace(companyId);
  assert.ok(cached !== null);
  assert.equal(cached?.ledgers?.length, ledgers.length);
  assert.ok(cached?.vouchersByFy.get('2026_27'));
  invalidateCompanyWorkspaceCache(companyId);
  assert.equal(getCachedCompanyWorkspace(companyId), null);
});

