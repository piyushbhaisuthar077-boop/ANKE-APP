/**
 * ANKE CLOUD OS — UNIT & INTEGRATION TESTS FOR PARTY CREDIT LIMIT GUARD,
 *                 OVERDUE INTEREST CALCULATOR, 1-CLICK DEBIT NOTE & A4 STATEMENTS
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import moduleApi from 'node:module';

// Register CSS import stub BEFORE dynamically importing UI-linked modules
if (typeof moduleApi.registerHooks === 'function') {
  moduleApi.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default "";' };
      }
      return nextLoad(url, context);
    },
  });
}

const vaultMod = await import('../core/anke-vault-engine');
const coaMod = await import('./chart-of-accounts');
const ledgerMod = await import('./ledger-master');
const f11Mod = await import('./company-features-f11');
const secMod = await import('./security-roles-and-lock');
const govMod = await import('./governance-maker-checker-and-editlog');
const clirMod = await import('./credit-limit-interest-and-reminders');
const invMod = await import('./sales-purchase-invoicing');
const ordMod = await import('./sales-purchase-orders');
const uiKitMod = await import('../ui/anke-ui-kit');
const bridgeMod = await import('../core/legacy-bridge');

const TEST_PASS = 'AnkeTestKey#2026!';

function createMemoryVault() {
  return new vaultMod.AnkeVaultEngine();
}

async function seedCompanyAndDebtor(
  vault: InstanceType<typeof vaultMod.AnkeVaultEngine>,
  companyId: string,
  debtorOverrides: Partial<import('./ledger-master').LedgerMasterDraft>
) {
  await coaMod.initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
  });

  await f11Mod.saveCompanyFeatureConfig(
    companyId,
    {
      ...f11Mod.getCompanyFeatureConfig(companyId),
      enableGST: true,
      primaryGstin: '24AAACA1234A1ZQ',
      enableBillWiseDetails: true,
      enableEditLog: true,
    },
    {
      vault,
      passphraseOrCompanyKey: TEST_PASS,
      skipCloudSync: true,
    }
  );

  const saved = await ledgerMod.saveLedgerMaster(
    companyId,
    {
      name: 'Apex Distributors Pvt Ltd',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 40000,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: '24AAACA1234A1ZQ',
      stateCode: '24',
      stateName: 'Gujarat',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      creditLimitAmount: 100000,
      creditLimitMode: 'HARD_BLOCK',
      blockOnOverdueBills: false,
      interestRatePercent: 18,
      interestCalculationBasis: 'SIMPLE',
      interestGraceDays: 5,
      ...debtorOverrides,
    },
    {
      vault,
      passphraseOrCompanyKey: TEST_PASS,
      skipCloudSync: true,
      role: 'Owner',
    }
  );
  assert.equal(saved.success, true);
  assert.ok(saved.ledger);
  return saved.ledger!;
}

test('1. Ledger metadata backward compatibility for creditLimitMode, overdue block & interest policy', async () => {
  const vault = createMemoryVault();
  const { groups } = await coaMod.initializeDefaultChartOfAccounts('CMP_99000', {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
  });

  const legacyBlock = ledgerMod.normalizeLedgerMasterRecord(
    {
      id: 'LED_LEGACY_1',
      name: 'Legacy Block Party',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      creditLimitAmount: 50000,
      creditLimitAction: 'Block',
    },
    groups
  );
  assert.ok(legacyBlock);
  assert.equal(legacyBlock.creditLimitMode, 'HARD_BLOCK');
  assert.equal(legacyBlock.blockOnOverdueBills, false);
  assert.equal(legacyBlock.interestRatePercent, 0);
  assert.equal(legacyBlock.interestCalculationBasis, 'SIMPLE');
  assert.equal(legacyBlock.interestGraceDays, 0);

  const legacyNoLimit = ledgerMod.normalizeLedgerMasterRecord(
    {
      id: 'LED_LEGACY_2',
      name: 'Legacy Open Party',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      creditLimitAmount: 0,
    },
    groups
  );
  assert.ok(legacyNoLimit);
  assert.equal(legacyNoLimit.creditLimitMode, 'OFF');
});

test('2. evaluatePartyCreditExposure combines receivable + unfulfilled Sales Orders + proposed amount to 0.01 precision', async () => {
  const vault = createMemoryVault();
  const companyId = 'CMP_99001';
  const party = await seedCompanyAndDebtor(vault, companyId, {
    openingBalance: 40000.25,
    creditLimitAmount: 100000.0,
    creditLimitMode: 'HARD_BLOCK',
  });

  // Seed 1 finalized Sales voucher (25,000.50), 1 PENDING_APPROVAL voucher (excluded),
  // and 1 open Sales Order (30,000.30) partially fulfilled by 1 of 3 units -> net pending order = 20,000.20
  const vouchers: import('../core/anke-accounting-engine').AnkeVoucherRecord[] = [
    {
      id: 'VCH_S1',
      voucherNo: 'INV/25-26/0001',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2025-04-10',
      status: 'active',
      approvalStatus: 'APPROVED',
      entries: [
        {
          ledgerId: party.id,
          ledgerName: party.name,
          side: 'Dr',
          type: 'Dr',
          amount: 25000.5,
          billAllocations: [
            {
              refType: 'New Ref',
              refName: 'INV/25-26/0001',
              billDate: '2025-04-10',
              dueDate: '2025-05-10',
              amount: 25000.5,
              side: 'Dr',
            },
          ],
        },
        {
          ledgerId: 'LED_SALES',
          ledgerName: 'Sales Accounts',
          side: 'Cr',
          type: 'Cr',
          amount: 25000.5,
        },
      ],
    },
    {
      id: 'VCH_PENDING_EXCL',
      voucherNo: 'INV/25-26/0002',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2025-04-12',
      status: 'active',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        { ledgerId: party.id, ledgerName: party.name, side: 'Dr', type: 'Dr', amount: 90000 },
        { ledgerId: 'LED_SALES', ledgerName: 'Sales Accounts', side: 'Cr', type: 'Cr', amount: 90000 },
      ],
    },
    {
      id: 'SO_OPEN_1',
      voucherNo: 'SO/25-26/0001',
      voucherType: 'SALES_ORDER',
      type: 'SALES_ORDER',
      orderType: 'SALES_ORDER',
      impactMode: 'ORDER_BOOK',
      date: '2025-04-15',
      partyLedgerId: party.id,
      partyLedgerName: party.name,
      totalAmount: 30000.3,
      lines: [
        {
          id: 'SO_LN_1',
          itemId: 'ITM_1',
          itemName: 'Steel Rod',
          orderedQty: 3,
          rate: 10000.1,
          discountPct: 0,
          gstRate: 0,
          lineTotal: 30000.3,
        },
      ],
    },
    {
      id: 'DC_PARTIAL_1',
      voucherNo: 'DC/25-26/0001',
      voucherType: 'DELIVERY_CHALLAN',
      type: 'DELIVERY_CHALLAN',
      date: '2025-04-18',
      sourceOrderId: 'SO_OPEN_1',
      lines: [
        {
          sourceOrderLineId: 'SO_LN_1',
          itemId: 'ITM_1',
          itemName: 'Steel Rod',
          qty: 1,
        },
      ],
    },
  ];

  // Current Receivable = 40,000.25 + 25,000.50 = 65,000.75
  // Unfulfilled Sales Order = 2 of 3 units = 20,000.20
  // Proposed = 15,000.05 -> Projected = 100,001.00 > 100,000.00 -> HARD_BLOCK (excess = 1.00)
  const res = await clirMod.evaluatePartyCreditExposure(companyId, party.id, 15000.05, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    asOfDate: '2025-05-01',
    partyLedger: party,
    vouchers,
  });

  assert.equal(res.currentReceivableBalance, 65000.75);
  assert.equal(res.unfulfilledSalesOrdersAmount, 20000.2);
  assert.equal(res.totalProjectedExposure, 100001.0);
  assert.equal(res.excessAmount, 1.0);
  assert.equal(res.decision, 'HARD_BLOCK');
  assert.equal(res.blocked, true);
  assert.equal(res.requiresAdminOverride, true);

  // Within limit (proposed = 10,000.00 -> 95,000.95 <= 100,000.00) -> ALLOW
  const okRes = await clirMod.evaluatePartyCreditExposure(companyId, party.id, 10000.0, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    asOfDate: '2025-05-01',
    partyLedger: party,
    vouchers,
  });
  assert.equal(okRes.decision, 'ALLOW');
  assert.equal(okRes.blocked, false);
  assert.equal(okRes.remainingCreditHeadroom, 4999.05);

  // Overdue block test: asOfDate = 2025-05-20 (bill due 2025-05-10 is 10d overdue)
  const overdueParty = { ...party, creditLimitMode: 'OFF' as const, blockOnOverdueBills: true };
  const overdueRes = await clirMod.evaluatePartyCreditExposure(companyId, party.id, 500, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    asOfDate: '2025-05-20',
    partyLedger: overdueParty,
    vouchers,
  });
  assert.equal(overdueRes.overdueBillCount, 1);
  assert.equal(overdueRes.overdueBlocked, true);
  assert.equal(overdueRes.decision, 'HARD_BLOCK');
});

test('3. F8 Sales invoice enforces HARD_BLOCK and logs audited Admin override in edit_log.anke', async () => {
  const vault = createMemoryVault();
  const companyId = 'CMP_99002';
  const party = await seedCompanyAndDebtor(vault, companyId, {
    openingBalance: 80000,
    creditLimitAmount: 100000,
    creditLimitMode: 'HARD_BLOCK',
  });

  const baseDraft = invMod.createInitialInvoiceDraft('F8_SALES', '2025-05-15', '', {
    invoiceMode: 'ACCOUNTING_INVOICE',
    placeOfSupplyCode: '24',
  });
  const draft: import('./sales-purchase-invoicing').AnkeInvoiceDraft = {
    ...baseDraft,
    partyLedgerId: party.id,
    partyLedgerName: party.name,
    partyGstin: party.gstin || '',
    lines: [
      {
        ...invMod.createEmptyInvoiceLine(),
        itemName: 'Consulting Retainer',
        ledgerName: 'Sales Accounts',
        enableQuantity: false,
        enableGst: false,
        qty: 1,
        rate: 30000,
        gstRate: 0,
      },
    ],
  };

  // Without override: MUST block (80,000 + 30,000 = 110,000 > 100,000)
  const blocked = await invMod.saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(blocked.success, false);
  assert.equal(blocked.creditBlocked, true);
  assert.equal(blocked.requiresAdminOverride, true);
  assert.equal(blocked.creditExposure?.excessAmount, 10000);

  // With non-Admin override role: MUST still reject
  const rejectedRole = await invMod.saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
    creditLimitOverride: {
      approvedBy: 'Junior Clerk',
      role: 'SeniorOperator',
      reason: 'Customer promised cheque',
    },
  });
  assert.equal(rejectedRole.success, false);
  assert.equal(rejectedRole.creditBlocked, true);

  // With valid Owner/Admin override: MUST save AND log CREDIT_LIMIT_OVERRIDE in edit_log.anke
  const approved = await invMod.saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
    role: 'Owner',
    userName: 'Managing Director',
    silentToast: true,
    creditLimitOverride: {
      approvedBy: 'Managing Director',
      role: 'Owner',
      reason: 'Post-dated cheque #991240 received in office',
    },
  });
  assert.equal(approved.success, true);
  assert.ok(approved.voucher?.id);

  const editLog = await govMod.loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
  });
  const overrideEntry = editLog.find((e) => e.entityType === 'CREDIT_LIMIT_OVERRIDE');
  assert.ok(overrideEntry, 'Expected immutable CREDIT_LIMIT_OVERRIDE audit entry in edit_log.anke');
  assert.equal(overrideEntry?.action, 'APPROVE');
  assert.match(overrideEntry?.note || '', /991240/);
});

test('4. Ctrl+F8 Sales Order enforces HARD_BLOCK and logs audited Admin override in edit_log.anke', async () => {
  const vault = createMemoryVault();
  const companyId = 'CMP_99003';
  const party = await seedCompanyAndDebtor(vault, companyId, {
    openingBalance: 75000,
    creditLimitAmount: 100000,
    creditLimitMode: 'HARD_BLOCK',
  });

  const baseSo = ordMod.createInitialOrderDraft('SALES_ORDER', '2025-06-05', '', {
    placeOfSupplyCode: '24',
  });
  const soDraft: import('./sales-purchase-orders').AnkeOrderDraft = {
    ...baseSo,
    expectedDeliveryDate: '2025-06-15',
    partyLedgerId: party.id,
    partyLedgerName: party.name,
    partyGstin: party.gstin || '',
    lines: [
      {
        ...ordMod.createEmptyOrderLine(0, { dueDate: '2025-06-15' }),
        itemId: 'ITM_PUMP',
        itemName: 'Industrial Pump',
        orderedQty: 1,
        rate: 35000,
        enableGst: false,
        gstRate: 0,
      },
    ],
  };

  // Blocked without override (75,000 + 35,000 = 110,000 > 100,000)
  const blockedSo = await ordMod.saveOrderVoucher(companyId, soDraft, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(blockedSo.success, false);
  assert.equal(blockedSo.creditBlocked, true);
  assert.equal(blockedSo.requiresAdminOverride, true);

  // Approved with Admin override -> saves order & logs override
  const approvedSo = await ordMod.saveOrderVoucher(companyId, soDraft, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
    creditLimitOverride: {
      approvedBy: 'Finance Admin',
      role: 'Admin',
      reason: 'LC guarantee received from bank',
    },
  });
  assert.equal(approvedSo.success, true);
  assert.ok(approvedSo.order?.id);

  const editLog = await govMod.loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
  });
  const overrideEntry = editLog.find(
    (e) => e.entityType === 'CREDIT_LIMIT_OVERRIDE' && e.entityId.startsWith('SALES_ORDER:')
  );
  assert.ok(overrideEntry, 'Expected Sales Order CREDIT_LIMIT_OVERRIDE entry in edit_log.anke');
});

test('5. calculateBillAccruedInterest computes exact SIMPLE and COMPOUND_MONTHLY interest after grace days', () => {
  // Simple: 100,000 @ 18% p.a., 45 overdue days - 5 grace days = 40 chargeable days -> 100000 * 0.18 * 40 / 365 = 1972.60
  const simple = clirMod.calculateBillAccruedInterest({
    pendingAmount: 100000,
    overdueDays: 45,
    graceDays: 5,
    annualRatePercent: 18,
    basis: 'SIMPLE',
  });
  assert.equal(simple, 1972.6);

  // Within grace days -> 0.00
  const withinGrace = clirMod.calculateBillAccruedInterest({
    pendingAmount: 100000,
    overdueDays: 5,
    graceDays: 5,
    annualRatePercent: 18,
    basis: 'SIMPLE',
  });
  assert.equal(withinGrace, 0);

  // Compound Monthly: 100,000 @ 12% p.a. (1%/month), 65 overdue - 5 grace = 60 chargeable days (2 months) -> 100000 * (1.01^2 - 1) = 2010.00
  const compound = clirMod.calculateBillAccruedInterest({
    pendingAmount: 100000,
    overdueDays: 65,
    graceDays: 5,
    annualRatePercent: 12,
    basis: 'COMPOUND_MONTHLY',
  });
  assert.equal(compound, 2010.0);
});

test('6. postAccruedInterestDebitNote enforces validateVoucherDateLock and posts balanced Dr/Cr Debit Note', async () => {
  const vault = createMemoryVault();
  const companyId = 'CMP_99004';
  const party = await seedCompanyAndDebtor(vault, companyId, {
    openingBalance: 0,
    interestRatePercent: 18,
    interestGraceDays: 5,
    interestCalculationBasis: 'SIMPLE',
  });

  // Set books lock date up to 2025-05-31
  await secMod.saveCompanySecurityConfig(
    companyId,
    {
      ...secMod.createDefaultCompanySecurityConfig(),
      booksLockDate: '2025-05-31',
    },
    {
      vault,
      passphraseOrCompanyKey: TEST_PASS,
      skipCloudSync: true,
    }
  );

  // Attempt on locked date 2025-05-15 -> MUST block
  const lockedRes = await clirMod.postAccruedInterestDebitNote(
    companyId,
    {
      partyLedgerId: party.id,
      voucherDate: '2025-05-15',
      interestAmount: 1972.6,
    },
    {
      vault,
      passphraseOrCompanyKey: TEST_PASS,
      skipCloudSync: true,
      role: 'Owner',
      silentToast: true,
    }
  );
  assert.equal(lockedRes.posted, false);
  assert.equal(lockedRes.lockBlocked, true);

  // Attempt on unlocked date 2025-06-15 -> MUST post balanced Debit Note
  const postedRes = await clirMod.postAccruedInterestDebitNote(
    companyId,
    {
      partyLedgerId: party.id,
      voucherDate: '2025-06-15',
      interestAmount: 1972.6,
    },
    {
      vault,
      passphraseOrCompanyKey: TEST_PASS,
      skipCloudSync: true,
      role: 'Owner',
      silentToast: true,
    }
  );
  assert.equal(postedRes.posted, true);
  assert.ok(postedRes.voucher);
  assert.equal(postedRes.voucher?.totalDr, 1972.6);
  assert.equal(postedRes.voucher?.totalCr, 1972.6);
  assert.equal(postedRes.voucher?.voucherType, 'ALT_F5_DEBIT_NOTE');

  // Verify persisted into vouchers_2025_26.anke with Dr Party === Cr Interest Income
  const partition = await vault.loadVaultPartition<import('../core/anke-vault-engine').AnkeVouchersFile>(
    companyId,
    'vouchers',
    { fy: '2025_26', passphraseOrCompanyKey: TEST_PASS }
  );
  const savedVch = (partition?.vouchers || []).find((v) => v.id === postedRes.voucher?.id);
  assert.ok(savedVch);
  const entries = (savedVch?.entries || []) as Array<{ side: string; amount: number; ledgerId: string }>;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].side, 'Dr');
  assert.equal(entries[0].ledgerId, party.id);
  assert.equal(entries[0].amount, 1972.6);
  assert.equal(entries[1].side, 'Cr');
  assert.equal(entries[1].amount, 1972.6);
});

test('7. Formal A4 Statement HTML & sanitized CSV export prevent XSS and formula injection', async () => {
  const vault = createMemoryVault();
  const { groups } = await coaMod.initializeDefaultChartOfAccounts('CMP_99005', {
    vault,
    passphraseOrCompanyKey: TEST_PASS,
    skipCloudSync: true,
  });

  const debtor = ledgerMod.normalizeLedgerMasterRecord(
    {
      id: 'LED_XSS_1',
      name: '=HYPERLINK("http://evil") <script>alert(1)</script>',
      groupId: 'GRP_SUNDRY_DEBTORS',
      gstin: '24AAACA1234A1Z5',
      openingBalance: 0,
      openingType: 'Dr',
      creditPeriodDays: 30,
      interestRatePercent: 18,
      interestGraceDays: 5,
      interestCalculationBasis: 'SIMPLE',
    },
    groups
  );
  assert.ok(debtor);

  const reg = clirMod.computeOverdueInterestRegister({
    ledgers: [debtor],
    vouchers: [
      {
        id: 'VCH_1',
        voucherNo: '+CMD|INV-01',
        voucherType: 'F8_SALES',
        type: 'SALES',
        date: '2025-04-01',
        status: 'active',
        approvalStatus: 'APPROVED',
        entries: [
          {
            ledgerId: debtor.id,
            ledgerName: debtor.name,
            side: 'Dr',
            type: 'Dr',
            amount: 50000,
            billAllocations: [
              {
                refType: 'New Ref',
                refName: '+CMD|INV-01',
                billDate: '2025-04-01',
                dueDate: '2025-05-01',
                amount: 50000,
                side: 'Dr',
              },
            ],
          },
        ],
      },
    ],
    asOfDate: '2025-06-15',
    fyKey: '2025_26',
  });

  assert.equal(reg.rows.length, 1);
  assert.equal(reg.partySummaries.length, 1);

  // Formal A4 Balance Confirmation HTML must escape XSS and include Company GSTIN & Bank details
  const html = clirMod.buildPartyStatementHtml({
    companyHeader: {
      companyId: 'CMP_10001',
      companyName: 'Anke Precision Industries',
      gstin: '24AAACA1234A1Z5',
      address: 'GIDC Phase II, Ahmedabad',
      stateName: 'Gujarat',
      email: 'accounts@anke.example',
      phone: '079-22223333',
      bankName: 'HDFC Bank',
      bankAccountHolder: 'Anke Precision Industries',
      bankAccountNo: '50200012345678',
      bankIfsc: 'HDFC0000006',
      bankBranch: 'Navrangpura',
    },
    partySummary: reg.partySummaries[0],
    statementKind: 'BALANCE_CONFIRMATION',
    asOfDate: '2025-06-15',
    fyKey: '2025_26',
  });

  assert.ok(html.includes('YEAR-END ACCOUNT CONFIRMATION STATEMENT'));
  assert.ok(html.includes('24AAACA1234A1Z5'));
  assert.ok(html.includes('HDFC0000006'));
  assert.ok(html.includes('50200012345678'));
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Must escape raw script tags');

  // CSV formula-injection neutralization (Rule 91)
  const csv = clirMod.buildInterestRegisterCsv(reg);
  assert.ok(csv.includes("'=HYPERLINK"), 'Must prefix leading = with single quote');
  assert.ok(csv.includes("'+CMD|INV-01"), 'Must prefix leading + with single quote');
});

test('8. Alt+G Go-To catalog and legacy-bridge route resolution wire credit-interest-reminders cleanly', () => {
  const gotoItem = uiKitMod.DEFAULT_ANKE_GOTO_ITEMS.find(
    (item) => item.id === 'credit-interest-reminders'
  );
  assert.ok(gotoItem, 'Expected credit-interest-reminders in DEFAULT_ANKE_GOTO_ITEMS');
  assert.equal(gotoItem?.route, 'credit-interest-reminders');

  assert.equal(
    bridgeMod.resolveMenuActionToBridgeRoute('credit-interest-reminders'),
    'credit-interest-reminders'
  );
  assert.equal(
    bridgeMod.resolveMenuActionToBridgeRoute('interest-calculation'),
    'credit-interest-reminders'
  );
  assert.equal(
    bridgeMod.resolveMenuActionToBridgeRoute('payment-reminders'),
    'credit-interest-reminders'
  );
  assert.equal(
    bridgeMod.resolveMenuActionToBridgeRoute('balance-confirmation'),
    'credit-interest-reminders'
  );
});
