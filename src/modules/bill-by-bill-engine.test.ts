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
const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
const { saveLedgerMaster } = await import('./ledger-master');
const {
  saveCompanyFeatureConfig,
  clearCompanyFeatureConfigCache,
} = await import('./company-features-f11');
const { setActiveCompanyRole } = await import('./security-roles-and-lock');
const {
  autoSettleOldestBillsFifo,
  calculateDueDateFromCreditDays,
  computePartyPendingBillsFromData,
  diffCalendarDays,
  evaluatePartyCreditLimit,
  getPartyPendingBills,
  renderBillWiseAllocationHtml,
  shouldTriggerBillByBill,
  summarizeBillAllocations,
  validateBillAllocations,
} = await import('./bill-by-bill-engine');
const {
  createEmptyAccountingVoucherLine,
  createInitialAccountingVoucherDraft,
  saveAccountingVoucher,
} = await import('./accounting-vouchers');

async function seedBillTestCompany(
  vault: InstanceType<typeof AnkeVaultEngine>,
  companyId: string
) {
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  await initializeDefaultChartOfAccounts(companyId, { vault });

  // Enable Bill-by-Bill in F11
  await saveCompanyFeatureConfig(
    companyId,
    { enableBillWiseDetails: true },
    { vault }
  );

  const bankRes = await saveLedgerMaster(
    companyId,
    {
      name: 'HDFC Bank Current A/c',
      groupId: 'GRP_BANK_ACCOUNTS',
      openingBalance: 500000,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );

  const debtorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Vardhman Distributors',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 120000,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      creditLimitAmount: 150000,
      creditLimitAction: 'Block',
    },
    { vault, role: 'Owner' }
  );

  const warnDebtorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Kaveri Retail Mart',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 80000,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 15,
      creditLimitAmount: 100000,
      creditLimitAction: 'Warn',
    },
    { vault, role: 'Owner' }
  );

  const microSupplierNoAgreementRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Shree Ganesh Micro Components',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 50000,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      msmeCategory: 'Micro',
      msmeHasWrittenAgreement: false,
    },
    { vault, role: 'Owner' }
  );

  const smallSupplierWithAgreementRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Narmada Small Packaging Works',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 60000,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 45,
      msmeCategory: 'Small',
      msmeHasWrittenAgreement: true,
    },
    { vault, role: 'Owner' }
  );

  const mediumSupplierRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Deccan Medium Alloys Ltd',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 90000,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 60,
      msmeCategory: 'Medium',
      msmeHasWrittenAgreement: false,
    },
    { vault, role: 'Owner' }
  );

  const nonBillLedgerRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Office Electricity Expense',
      groupId: 'GRP_INDIRECT_EXPENSES',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: false,
    },
    { vault, role: 'Owner' }
  );

  assert.ok(
    bankRes.ledger &&
      debtorRes.ledger &&
      warnDebtorRes.ledger &&
      microSupplierNoAgreementRes.ledger &&
      smallSupplierWithAgreementRes.ledger &&
      mediumSupplierRes.ledger &&
      nonBillLedgerRes.ledger
  );

  return {
    bank: bankRes.ledger,
    debtor: debtorRes.ledger,
    warnDebtor: warnDebtorRes.ledger,
    microSupplier: microSupplierNoAgreementRes.ledger,
    smallSupplier: smallSupplierWithAgreementRes.ledger,
    mediumSupplier: mediumSupplierRes.ledger,
    nonBillLedger: nonBillLedgerRes.ledger,
  };
}

test('shouldTriggerBillByBill enforces both F11 enableBillWiseDetails and ledger maintainBillByBill', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_GATE_01';
  const { debtor, nonBillLedger } = await seedBillTestCompany(vault, companyId);

  assert.equal(shouldTriggerBillByBill(companyId, debtor), true);
  assert.equal(shouldTriggerBillByBill(companyId, nonBillLedger), false);

  await saveCompanyFeatureConfig(
    companyId,
    { enableBillWiseDetails: false },
    { vault }
  );
  assert.equal(shouldTriggerBillByBill(companyId, debtor), false);
});

test('calculateDueDateFromCreditDays and diffCalendarDays compute exact UTC dates', () => {
  assert.equal(calculateDueDateFromCreditDays('2025-04-01', 30), '2025-05-01');
  assert.equal(calculateDueDateFromCreditDays('2025-04-10', 15), '2025-04-25');
  assert.equal(calculateDueDateFromCreditDays('2025-04-10', 0), '2025-04-10');
  assert.equal(diffCalendarDays('2025-04-01', '2025-04-16'), 15);
  assert.equal(diffCalendarDays('2025-04-20', '2025-04-16'), -4);
});

test('getPartyPendingBills scans carried-forward opening bills & finalized vouchers while excluding PENDING_APPROVAL, Optional, Memorandum, and Cancelled vouchers', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_PENDING_01';
  const { debtor, bank } = await seedBillTestCompany(vault, companyId);

  // Persist carried-forward opening bill references + active and non-finalized vouchers
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      fyKey: '2025_26',
      billReferences: [
        {
          ledgerId: debtor.id,
          ledgerName: debtor.name,
          billNo: 'INV/24-25/0091',
          billDate: '2025-03-10',
          dueDate: '2025-04-09',
          pendingAmount: 40000.55,
          side: 'Dr',
        },
      ],
      vouchers: [
        // Active finalized New Ref sale bill
        {
          id: 'VCH_SAL_001',
          voucherType: 'F8_SALES',
          voucherNumber: 'INV/25-26/0001',
          date: '2025-04-15',
          approvalStatus: 'APPROVED',
          entries: [
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Dr',
              amount: 25000.25,
              billAllocations: [
                {
                  refType: 'New Ref',
                  refName: 'INV/25-26/0001',
                  billDate: '2025-04-15',
                  dueDate: '2025-05-15',
                  amount: 25000.25,
                },
              ],
            },
          ],
        },
        // Partial settlement of opening bill (finalized)
        {
          id: 'VCH_RCT_001',
          voucherType: 'F6_RECEIPT',
          voucherNumber: 'RCT/25-26/0001',
          date: '2025-04-20',
          approvalStatus: 'APPROVED',
          entries: [
            {
              ledgerId: bank.id,
              ledgerName: bank.name,
              side: 'Dr',
              amount: 15000.20,
            },
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Cr',
              amount: 15000.20,
              billAllocations: [
                {
                  refType: 'Agst Ref',
                  refName: 'INV/24-25/0091',
                  amount: 15000.20,
                },
              ],
            },
          ],
        },
        // Advance received from customer (must surface in future Agst Ref lists!)
        {
          id: 'VCH_RCT_ADV',
          voucherType: 'F6_RECEIPT',
          voucherNumber: 'ADV/25-26/0007',
          date: '2025-04-22',
          approvalStatus: 'APPROVED',
          entries: [
            {
              ledgerId: bank.id,
              ledgerName: bank.name,
              side: 'Dr',
              amount: 10000,
            },
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Cr',
              amount: 10000,
              billAllocations: [
                {
                  refType: 'Advance',
                  refName: 'ADV/25-26/0007',
                  billDate: '2025-04-22',
                  dueDate: '2025-04-22',
                  amount: 10000,
                },
              ],
            },
          ],
        },
        // Excluded: PENDING_APPROVAL settlement must NOT reduce pending balance
        {
          id: 'VCH_PENDING_01',
          voucherType: 'F6_RECEIPT',
          voucherNumber: 'RCT/25-26/0002',
          date: '2025-04-25',
          approvalStatus: 'PENDING_APPROVAL',
          entries: [
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Cr',
              amount: 25000.35,
              billAllocations: [
                {
                  refType: 'Agst Ref',
                  refName: 'INV/24-25/0091',
                  amount: 25000.35,
                },
              ],
            },
          ],
        },
        // Excluded: Optional voucher must NOT add a bill
        {
          id: 'VCH_OPT_01',
          voucherType: 'F8_SALES',
          voucherNumber: 'OPT/25-26/0001',
          date: '2025-04-26',
          isOptional: true,
          entries: [
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Dr',
              amount: 99999,
              billAllocations: [
                {
                  refType: 'New Ref',
                  refName: 'OPT/25-26/0001',
                  amount: 99999,
                },
              ],
            },
          ],
        },
        // Excluded: Memorandum voucher
        {
          id: 'VCH_MEMO_01',
          voucherType: 'MEMORANDUM',
          voucherNumber: 'MEMO/25-26/0001',
          date: '2025-04-27',
          isMemorandum: true,
          entries: [
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Dr',
              amount: 55000,
              billAllocations: [
                {
                  refType: 'New Ref',
                  refName: 'MEMO/25-26/0001',
                  amount: 55000,
                },
              ],
            },
          ],
        },
        // Excluded: Cancelled voucher
        {
          id: 'VCH_CANCEL_01',
          voucherType: 'F8_SALES',
          voucherNumber: 'CAN/25-26/0001',
          date: '2025-04-28',
          status: 'CANCELLED',
          entries: [
            {
              ledgerId: debtor.id,
              ledgerName: debtor.name,
              side: 'Dr',
              amount: 44000,
              billAllocations: [
                {
                  refType: 'New Ref',
                  refName: 'CAN/25-26/0001',
                  amount: 44000,
                },
              ],
            },
          ],
        },
      ],
    },
    { fy: '2025_26' }
  );

  const pending = await getPartyPendingBills(companyId, debtor.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-05-20',
    vault,
  });

  assert.equal(pending.length, 3);

  // Chronological oldest first
  const opening = pending[0];
  assert.equal(opening.refName, 'INV/24-25/0091');
  assert.equal(opening.carriedForward, true);
  assert.equal(opening.originalAmount, 40000.55);
  assert.equal(opening.settledAmount, 15000.20);
  assert.equal(opening.pendingAmount, 25000.35);
  assert.equal(opening.overdueDays, 41); // 2025-04-09 to 2025-05-20

  const newSale = pending[1];
  assert.equal(newSale.refName, 'INV/25-26/0001');
  assert.equal(newSale.pendingAmount, 25000.25);
  assert.equal(newSale.overdueDays, 5); // 2025-05-15 to 2025-05-20

  const advance = pending[2];
  assert.equal(advance.refName, 'ADV/25-26/0007');
  assert.equal(advance.refType, 'Advance');
  assert.equal(advance.side, 'Cr');
  assert.equal(advance.pendingAmount, 10000);
});

test('Rule 77 MSME Section 43B(h) highlights 15-day (no agreement) and 45-day (written agreement) deadlines for Micro/Small suppliers only', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_MSME_01';
  const { microSupplier, smallSupplier, mediumSupplier } = await seedBillTestCompany(
    vault,
    companyId
  );

  // Micro supplier without written agreement: bill on 2025-04-01 -> statutory due 2025-04-16 (15 days)
  const microBills = computePartyPendingBillsFromData({
    ledgerId: microSupplier.id,
    ledger: microSupplier,
    asOfIsoDate: '2025-04-13', // 3 days remaining (within 5-day warning window)
    openingBillReferences: [
      {
        ledgerId: microSupplier.id,
        billNo: 'SUP/MICRO/01',
        billDate: '2025-04-01',
        dueDate: '2025-05-01', // commercial credit is 30d, but statutory 43B(h) is 15d!
        pendingAmount: 20000,
        side: 'Cr',
      },
    ],
    vouchers: [],
  });

  assert.equal(microBills.length, 1);
  assert.equal(microBills[0].msmeStatutoryLimitDays, 15);
  assert.equal(microBills[0].msmeStatutoryDueDate, '2025-04-16');
  assert.equal(microBills[0].msmeDaysRemaining, 3);
  assert.equal(microBills[0].isMsme43BhAtRisk, true);

  // Small supplier WITH written agreement: bill on 2025-04-01 -> statutory due 2025-05-16 (45 days)
  // On 2025-04-20 (26 days remaining), NOT yet at risk; on 2025-05-13 (3 days remaining), IS at risk
  const smallSafe = computePartyPendingBillsFromData({
    ledgerId: smallSupplier.id,
    ledger: smallSupplier,
    asOfIsoDate: '2025-04-20',
    openingBillReferences: [
      {
        ledgerId: smallSupplier.id,
        billNo: 'SUP/SMALL/01',
        billDate: '2025-04-01',
        dueDate: '2025-05-16',
        pendingAmount: 35000,
        side: 'Cr',
      },
    ],
    vouchers: [],
  });
  assert.equal(smallSafe[0].msmeStatutoryLimitDays, 45);
  assert.equal(smallSafe[0].isMsme43BhAtRisk, false);

  const smallAtRisk = computePartyPendingBillsFromData({
    ledgerId: smallSupplier.id,
    ledger: smallSupplier,
    asOfIsoDate: '2025-05-13',
    openingBillReferences: [
      {
        ledgerId: smallSupplier.id,
        billNo: 'SUP/SMALL/01',
        billDate: '2025-04-01',
        dueDate: '2025-05-16',
        pendingAmount: 35000,
        side: 'Cr',
      },
    ],
    vouchers: [],
  });
  assert.equal(smallAtRisk[0].msmeStatutoryDueDate, '2025-05-16');
  assert.equal(smallAtRisk[0].msmeDaysRemaining, 3);
  assert.equal(smallAtRisk[0].isMsme43BhAtRisk, true);

  // Medium enterprise is excluded from Section 43B(h)
  const mediumBills = computePartyPendingBillsFromData({
    ledgerId: mediumSupplier.id,
    ledger: mediumSupplier,
    asOfIsoDate: '2025-06-30',
    openingBillReferences: [
      {
        ledgerId: mediumSupplier.id,
        billNo: 'SUP/MED/01',
        billDate: '2025-04-01',
        dueDate: '2025-05-31',
        pendingAmount: 50000,
        side: 'Cr',
      },
    ],
    vouchers: [],
  });
  assert.equal(mediumBills[0].msmeStatutoryLimitDays, null);
  assert.equal(mediumBills[0].isMsme43BhAtRisk, false);
});

test('autoSettleOldestBillsFifo ([Alt+F]) settles chronologically down to ₹0.01 and places excess in On Account', () => {
  const pendingBills = [
    {
      refName: 'INV-003',
      refType: 'New Ref' as const,
      ledgerId: 'LED_1',
      ledgerName: 'Vardhman Distributors',
      billDate: '2025-04-20',
      dueDate: '2025-05-20',
      side: 'Dr' as const,
      originalAmount: 15000,
      settledAmount: 0,
      pendingAmount: 15000,
      overdueDays: 0,
      isMsme43BhAtRisk: false,
      msmeStatutoryLimitDays: null,
      msmeStatutoryDueDate: null,
      msmeDaysRemaining: null,
    },
    {
      refName: 'INV-001',
      refType: 'New Ref' as const,
      ledgerId: 'LED_1',
      ledgerName: 'Vardhman Distributors',
      billDate: '2025-04-01',
      dueDate: '2025-05-01',
      side: 'Dr' as const,
      originalAmount: 10000.45,
      settledAmount: 0,
      pendingAmount: 10000.45,
      overdueDays: 15,
      isMsme43BhAtRisk: false,
      msmeStatutoryLimitDays: null,
      msmeStatutoryDueDate: null,
      msmeDaysRemaining: null,
    },
    {
      refName: 'INV-002',
      refType: 'New Ref' as const,
      ledgerId: 'LED_1',
      ledgerName: 'Vardhman Distributors',
      billDate: '2025-04-10',
      dueDate: '2025-05-10',
      side: 'Dr' as const,
      originalAmount: 12000.30,
      settledAmount: 0,
      pendingAmount: 12000.30,
      overdueDays: 6,
      isMsme43BhAtRisk: false,
      msmeStatutoryLimitDays: null,
      msmeStatutoryDueDate: null,
      msmeDaysRemaining: null,
    },
  ];

  // Partial across oldest 2 bills
  const partialAlloc = autoSettleOldestBillsFifo(18000.50, pendingBills, {
    settlementSide: 'Cr',
  });
  assert.equal(partialAlloc.length, 2);
  assert.equal(partialAlloc[0].refType, 'Agst Ref');
  assert.equal(partialAlloc[0].refName, 'INV-001');
  assert.equal(partialAlloc[0].amount, 10000.45);
  assert.equal(partialAlloc[1].refType, 'Agst Ref');
  assert.equal(partialAlloc[1].refName, 'INV-002');
  assert.equal(partialAlloc[1].amount, 8000.05);

  // Excess over all 3 bills goes to On Account
  const excessAlloc = autoSettleOldestBillsFifo(40000.75, pendingBills, {
    settlementSide: 'Cr',
    voucherDate: '2025-05-16',
  });
  assert.equal(excessAlloc.length, 4);
  assert.equal(excessAlloc[0].refName, 'INV-001');
  assert.equal(excessAlloc[1].refName, 'INV-002');
  assert.equal(excessAlloc[2].refName, 'INV-003');
  assert.equal(excessAlloc[3].refType, 'On Account');
  assert.equal(excessAlloc[3].amount, 3000);
  assert.equal(summarizeBillAllocations(partialAlloc), '2 Bills (Agst Ref)');
});

test('Rule 30 evaluatePartyCreditLimit & validateBillAllocations enforce Warn vs Block and ₹0.01 reconciliation', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_CREDIT_01';
  const { debtor, warnDebtor } = await seedBillTestCompany(vault, companyId);

  // Debtor has creditLimitAmount = 150,000 (Block), current Dr = 120,000 -> +40,000 New Ref => 160,000 -> BLOCKED
  const blockEval = evaluatePartyCreditLimit(
    debtor,
    120000,
    [{ refType: 'New Ref', refName: 'INV-901', amount: 40000 }],
    'Dr',
    { silent: true }
  );
  assert.equal(blockEval.exceeded, true);
  assert.equal(blockEval.action, 'Block');
  assert.equal(blockEval.projectedExposure, 160000);
  assert.equal(blockEval.excessAmount, 10000);

  const blockValidation = validateBillAllocations(
    40000,
    [{ refType: 'New Ref', refName: 'INV-901', amount: 40000 }],
    {
      ledger: debtor,
      currentPartyNetDr: 120000,
      lineSide: 'Dr',
      silentCreditToast: true,
    }
  );
  assert.equal(blockValidation.valid, false);
  assert.ok(blockValidation.errors.some((e) => e.includes('Credit Limit Blocked')));

  // Warn debtor has creditLimitAmount = 100,000 (Warn), current Dr = 80,000 -> +30,000 New Ref => 110,000 -> WARNED but VALID
  const warnValidation = validateBillAllocations(
    30000,
    [{ refType: 'New Ref', refName: 'INV-902', amount: 30000 }],
    {
      ledger: warnDebtor,
      currentPartyNetDr: 80000,
      lineSide: 'Dr',
      silentCreditToast: true,
    }
  );
  assert.equal(warnValidation.valid, true);
  assert.ok(warnValidation.warnings.some((w) => w.includes('Credit Limit Warning')));

  // Reconciliation mismatch check (₹0.01 precision)
  const mismatch = validateBillAllocations(
    1000,
    [{ refType: 'New Ref', refName: 'INV-903', amount: 999.98 }],
    { silentCreditToast: true }
  );
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.differenceAmount, 0.02);
});

test('Integration with saveAccountingVoucher: settles carried-forward bills, preserves opening billReferences, and blocks Credit Limit breach', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_INTEG_01';
  const { bank, debtor } = await seedBillTestCompany(vault, companyId);

  // Seed carried-forward opening bills in vouchers_2025_26.anke
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      fyKey: '2025_26',
      billReferences: [
        {
          ledgerId: debtor.id,
          ledgerName: debtor.name,
          billNo: 'OB-INV-101',
          billDate: '2025-03-05',
          dueDate: '2025-04-04',
          pendingAmount: 50000,
          side: 'Dr',
        },
        {
          ledgerId: debtor.id,
          ledgerName: debtor.name,
          billNo: 'OB-INV-102',
          billDate: '2025-03-20',
          dueDate: '2025-04-19',
          pendingAmount: 70000,
          side: 'Dr',
        },
      ],
      vouchers: [],
    },
    { fy: '2025_26' }
  );

  // Step 1: Receive ₹65,000 via F6 Receipt using FIFO Auto-Settle
  const beforePending = await getPartyPendingBills(companyId, debtor.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-04-25',
    vault,
  });
  assert.equal(beforePending.length, 2);

  const fifoAllocs = autoSettleOldestBillsFifo(65000, beforePending, {
    settlementSide: 'Cr',
  });
  assert.equal(fifoAllocs.length, 2);
  assert.equal(fifoAllocs[0].refName, 'OB-INV-101');
  assert.equal(fifoAllocs[0].amount, 50000);
  assert.equal(fifoAllocs[1].refName, 'OB-INV-102');
  assert.equal(fifoAllocs[1].amount, 15000);

  const receiptDraft = createInitialAccountingVoucherDraft(
    'F6_RECEIPT',
    '2025-04-25',
    'RCT/25-26/0001'
  );
  receiptDraft.accountLedgerId = bank.id;
  receiptDraft.accountLedgerName = bank.name;
  receiptDraft.lines = [
    {
      ...createEmptyAccountingVoucherLine('Cr', 'NEFT'),
      ledgerId: debtor.id,
      ledgerName: debtor.name,
      amount: 65000,
      billAllocations: fifoAllocs,
    },
  ];
  receiptDraft.narration = 'FIFO settlement received via NEFT';

  const savedReceipt = await saveAccountingVoucher(companyId, receiptDraft, {
    vault,
    role: 'Owner',
  });
  assert.equal(savedReceipt.success, true);

  // Verify carried-forward billReferences were preserved & OB-INV-101 is now fully settled!
  const afterPending = await getPartyPendingBills(companyId, debtor.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-04-25',
    vault,
  });
  assert.equal(afterPending.length, 1);
  assert.equal(afterPending[0].refName, 'OB-INV-102');
  assert.equal(afterPending[0].settledAmount, 15000);
  assert.equal(afterPending[0].pendingAmount, 55000);

  // Step 2: Journal (F7) creating a New Ref that breaches debtor's Block Credit Limit (current Dr = 55k, limit = 150k -> +120k = 175k -> BLOCKED)
  const journalDraft = createInitialAccountingVoucherDraft(
    'F7_JOURNAL',
    '2025-04-26',
    'JRN/25-26/0001'
  );
  journalDraft.lines = [
    {
      ...createEmptyAccountingVoucherLine('Dr', 'NEFT'),
      ledgerId: debtor.id,
      ledgerName: debtor.name,
      amount: 120000,
      billAllocations: [
        {
          refType: 'New Ref',
          refName: 'JRN-BILL-99',
          billDate: '2025-04-26',
          dueDate: '2025-05-26',
          amount: 120000,
        },
      ],
    },
    {
      ...createEmptyAccountingVoucherLine('Cr', 'NEFT'),
      ledgerId: bank.id,
      ledgerName: bank.name,
      amount: 120000,
    },
  ];
  journalDraft.narration = 'Debit note adjustment breaching credit limit';

  const blockedSave = await saveAccountingVoucher(companyId, journalDraft, {
    vault,
    role: 'Owner',
  });
  assert.equal(blockedSave.success, false);
  assert.match(blockedSave.error ?? '', /Credit Limit Blocked/i);
});

test('renderBillWiseAllocationHtml renders Matte Ivory layout, [Alt+F] FIFO button, MSME 43B(h) badge, and escapes XSS (Rule 91)', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_BB_HTML_01';
  const { microSupplier } = await seedBillTestCompany(vault, companyId);

  const xssLedger = {
    ...microSupplier,
    name: 'Malicious <img src=x onerror=alert(1)> Supplier',
  };
  const pendingBills = computePartyPendingBillsFromData({
    ledgerId: xssLedger.id,
    ledger: xssLedger,
    asOfIsoDate: '2025-04-14',
    openingBillReferences: [
      {
        ledgerId: xssLedger.id,
        billNo: 'BILL/<script>alert(1)</script>',
        billDate: '2025-04-01',
        dueDate: '2025-05-01',
        pendingAmount: 18000,
        side: 'Cr',
      },
    ],
    vouchers: [],
  });

  const rows = [
    {
      refType: 'Agst Ref' as const,
      refName: 'BILL/<script>alert(1)</script>',
      billDate: '2025-04-01',
      dueDate: '2025-05-01',
      amount: 18000,
    },
  ];
  const validation = validateBillAllocations(18000, rows, {
    ledger: xssLedger,
    pendingBills,
    lineSide: 'Dr',
    silentCreditToast: true,
  });

  const html = renderBillWiseAllocationHtml({
    ledger: xssLedger,
    voucherType: 'F5_PAYMENT',
    voucherDate: '2025-04-14',
    lineSide: 'Dr',
    lineAmount: 18000,
    rows,
    pendingBills,
    activeRowIndex: 0,
    validation,
  });

  assert.ok(html.includes('data-bb-fifo="1"'));
  assert.ok(html.includes('Auto-Settle Oldest Bills (FIFO)'));
  assert.ok(html.includes('43B(h)'));
  assert.equal(html.includes('<img src=x onerror=alert(1)>'), false);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
