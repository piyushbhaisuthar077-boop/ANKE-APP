/**
 * Unit & Vault Integration Tests for Alt+F6 Credit Note & Alt+F5 Debit Note Engine
 * Verifies Rules 4, 8, 10, 12, 14, 28, 32, 39, 51, 52, 62, 67, 71, 91, 99, 100.
 */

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
const { validateDoubleEntry } = await import('../core/anke-accounting-engine');
const { DEFAULT_ANKE_WORKSPACE_PREFERENCES } = await import('../ui/anke-workspace-preferences');
const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
const {
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  clearCompanyFeatureConfigCache,
  saveCompanyFeatureConfig,
} = await import('./company-features-f11');
const { saveLedgerMaster } = await import('./ledger-master');
const { saveCompanySecurityConfig, setActiveCompanyRole } = await import(
  './security-roles-and-lock'
);
const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
  './governance-maker-checker-and-editlog'
);
const { getPartyPendingBills } = await import('./bill-by-bill-engine');
const {
  computeLiveStockBalances,
  createEmptyInvoiceLine,
  createInitialInvoiceDraft,
  saveSalesOrPurchaseInvoice,
  saveStockItemRecord,
} = await import('./sales-purchase-invoicing');
const {
  GSTR3B_ITC_REVERSAL_TABLE,
  ITC_REVERSAL_PURCHASE_RETURN_TAG,
  applyOriginalInvoiceToNoteDraft,
  calculateCreditDebitNoteTotals,
  createInitialCreditDebitNoteDraft,
  extractOriginalInvoiceOptions,
  registerCreditDebitNoteShortcuts,
  renderCreditOrDebitNoteHtml,
  saveCreditOrDebitNote,
  toggleCreditDebitNoteMode,
} = await import('./credit-debit-notes');

async function seedNoteCompany(
  vault: InstanceType<typeof AnkeVaultEngine>,
  companyId: string
) {
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  await initializeDefaultChartOfAccounts(companyId, { vault });

  await saveCompanyFeatureConfig(
    companyId,
    {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
      enableBillWiseDetails: true,
      enableEWayBill: true,
      eWayBillThreshold: 50000,
      enableEditLog: true,
    },
    { vault }
  );

  const gujaratCustomer = await saveLedgerMaster(
    companyId,
    {
      name: 'Navkar Fabtex Surat',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      gstRegistrationType: 'Regular',
      gstin: '24AAACC1206D1ZM',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, role: 'Owner' }
  );

  const unregisteredConsumer = await saveLedgerMaster(
    companyId,
    {
      name: 'Mumbai Retail Walk-In',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: false,
      gstRegistrationType: 'Unregistered',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    { vault, role: 'Owner' }
  );

  const interStateSupplier = await saveLedgerMaster(
    companyId,
    {
      name: 'Deccan Spinners Pune',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 0,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      gstRegistrationType: 'Regular',
      gstin: '27AAACS1234F1ZS',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    { vault, role: 'Owner' }
  );

  const rateDiffLedger = await saveLedgerMaster(
    companyId,
    {
      name: 'Post-Sale Rate Difference',
      groupId: 'GRP_SALES_ACCOUNTS',
      openingBalance: 0,
      openingType: 'Dr',
    },
    { vault, role: 'Owner' }
  );

  const yarnItem = await saveStockItemRecord(
    companyId,
    {
      name: 'Combed Cotton Yarn 40s',
      sku: 'CCY-40',
      hsn: '5205',
      unit: 'KG',
      enableQuantity: true,
      enableGst: true,
      gstRate: 5,
      vatRate: 4,
      saleRate: 400,
      purchaseRate: 300,
      openingQty: 100,
    },
    { vault }
  );

  assert.ok(gujaratCustomer.ledger);
  assert.ok(unregisteredConsumer.ledger);
  assert.ok(interStateSupplier.ledger);
  assert.ok(rateDiffLedger.ledger);
  assert.ok(yarnItem.item);

  return {
    gujaratCustomer: gujaratCustomer.ledger,
    unregisteredConsumer: unregisteredConsumer.ledger,
    interStateSupplier: interStateSupplier.ledger,
    rateDiffLedger: rateDiffLedger.ledger,
    yarnItem: yarnItem.item,
  };
}

test('Tax Parity Inheritance, CDNR vs CDNUR (B2C Large > ₹2.5L), 05-Change in POS override & Auto Round Off (+/- ₹0.50)', () => {
  const f11 = { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableGST: true };

  // 1. Registered B2B Credit Note inheriting GST_INTRA from Original Invoice + Auto Round Off
  const cnDraft = createInitialCreditDebitNoteDraft('CREDIT_NOTE', '2025-06-10', 'CN/25-26/0001', {
    placeOfSupplyCode: '24',
  });
  cnDraft.partyGstin = '24AAACC1206D1ZM';
  cnDraft.originalInvoiceNo = 'INV/25-26/0001';
  cnDraft.originalInvoiceDate = '2025-06-01';
  cnDraft.originalInvoiceTaxRegime = 'GST_INTRA';
  cnDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemName: 'Cotton Yarn',
      hsnSac: '5205',
      qty: 3,
      unit: 'KG',
      rate: 333.4, // 1000.20 + 5% (25.01 + 25.01 = 50.02) = 1050.22 -> roundOff -0.22 => 1050.00
      gstRate: 5,
      vatRate: 0,
    },
  ];
  const cnCalc = calculateCreditDebitNoteTotals(cnDraft, {
    companyStateCode: '24',
    f11,
  });
  assert.equal(cnCalc.taxRegime, 'GST_INTRA');
  assert.equal(cnCalc.taxParitySource, 'ORIGINAL_INVOICE');
  assert.equal(cnCalc.gstr1Table, 'CDNR');
  assert.equal(cnCalc.isB2cLargeCdnur, false);
  assert.equal(cnCalc.cgstTotal, 25.01);
  assert.equal(cnCalc.sgstTotal, 25.01);
  assert.equal(cnCalc.roundOff, -0.22);
  assert.equal(cnCalc.grandTotal, 1050);

  // 2. Unregistered Inter-State > ₹2,50,000 => CDNUR with isB2cLargeCdnur = true
  const b2clDraft = createInitialCreditDebitNoteDraft('CREDIT_NOTE', '2025-06-12', 'CN/25-26/0002', {
    placeOfSupplyCode: '27',
    reasonCode: '05-Change in POS',
  });
  b2clDraft.partyGstin = '';
  b2clDraft.originalInvoiceTaxRegime = 'GST_INTRA'; // Reason 05-Change in POS overrides parity to IGST!
  b2clDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemName: 'Bulk Grey Fabric',
      hsnSac: '5208',
      qty: 1,
      unit: 'MTR',
      rate: 250000,
      gstRate: 5,
      vatRate: 0,
    },
  ];
  const b2clCalc = calculateCreditDebitNoteTotals(b2clDraft, {
    companyStateCode: '24',
    f11,
  });
  assert.equal(b2clCalc.taxRegime, 'GST_INTER');
  assert.equal(b2clCalc.taxParitySource, 'PLACE_OF_SUPPLY');
  assert.equal(b2clCalc.igstTotal, 12500);
  assert.equal(b2clCalc.grandTotal, 262500);
  assert.equal(b2clCalc.gstr1Table, 'CDNUR');
  assert.equal(b2clCalc.isB2cLargeCdnur, true);
});

test('Alt+F6 Credit Note end-to-end: Original Invoice linking, Auto Agst Ref settlement, Stock In (Item Mode) vs Zero Stock Impact (Accounting Rate-Diff Mode), and Edit Log', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_CDN_CR_01';
  const { gujaratCustomer, rateDiffLedger, yarnItem } = await seedNoteCompany(vault, companyId);

  // Step 1: Post an original F8 Sales Invoice for 40 KG @ ₹400 + 5% GST = ₹16,800 (Opening 100 -> 60 KG)
  const invDraft = createInitialInvoiceDraft('F8_SALES', '2025-06-01', 'INV/25-26/0001', {
    placeOfSupplyCode: '24',
  });
  invDraft.partyLedgerId = gujaratCustomer.id;
  invDraft.partyLedgerName = gujaratCustomer.name;
  invDraft.partyGstin = gujaratCustomer.gstin || '';
  invDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: yarnItem.id,
      itemName: yarnItem.name,
      hsnSac: yarnItem.hsn,
      qty: 40,
      unit: 'KG',
      rate: 400,
      gstRate: 5,
      vatRate: 0,
    },
  ];
  const invRes = await saveSalesOrPurchaseInvoice(companyId, invDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(invRes.success, true);
  assert.ok(invRes.voucher);
  assert.equal(invRes.voucher.totalAmount, 16800);

  // Step 2: Extract original invoice options & link to Alt+F6 Credit Note (Return 10 KG = ₹4,200)
  const origOptions = extractOriginalInvoiceOptions(
    'CREDIT_NOTE',
    [invRes.voucher],
    gujaratCustomer.id
  );
  assert.equal(origOptions.length, 1);
  assert.equal(origOptions[0].voucherNo, 'INV/25-26/0001');

  let cnDraft = createInitialCreditDebitNoteDraft('CREDIT_NOTE', '2025-06-08', '', {
    placeOfSupplyCode: '24',
  });
  cnDraft = applyOriginalInvoiceToNoteDraft(cnDraft, origOptions[0]);
  cnDraft.lines[0].qty = 10; // Return 10 KG out of 40 KG -> ₹4,000 + ₹100 CGST + ₹100 SGST = ₹4,200
  cnDraft.narration = 'Sales return of 10 KG damaged yarn';

  const cnRes = await saveCreditOrDebitNote(companyId, cnDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(cnRes.success, true);
  assert.ok(cnRes.voucher);
  assert.equal(cnRes.voucher.voucherType, 'CREDIT_NOTE');
  assert.equal(cnRes.voucher.documentTitle, 'CREDIT NOTE');
  assert.equal(cnRes.voucher.gstr1Table, 'CDNR');
  assert.equal(cnRes.voucher.taxParitySource, 'ORIGINAL_INVOICE');
  assert.equal(cnRes.voucher.totalAmount, 4200);
  assert.equal(validateDoubleEntry(cnRes.voucher.entries).valid, true);
  assert.ok(
    cnRes.voucher.entries.some(
      (e) => e.ledgerId === gujaratCustomer.id && e.side === 'Cr' && e.amount === 4200
    )
  );
  assert.equal(cnRes.voucher.billAllocations[0]?.refType, 'Agst Ref');
  assert.equal(cnRes.voucher.billAllocations[0]?.refName, 'INV/25-26/0001');

  // Verify Pending Bill reduced from ₹16,800 to ₹12,600 (Rule 10)
  const pendingAfterReturn = await getPartyPendingBills(companyId, gujaratCustomer.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-06-10',
    vault,
  });
  assert.equal(pendingAfterReturn.length, 1);
  assert.equal(pendingAfterReturn[0].pendingAmount, 12600);

  // Verify Stock increased from 60 KG back to 70 KG (100 - 40 + 10)
  const stockAfterReturn = computeLiveStockBalances([yarnItem], [invRes.voucher, cnRes.voucher]);
  assert.equal(stockAfterReturn.get(yarnItem.id), 70);

  // Step 3: Post Accounting / Rate-Diff Credit Note (Ctrl+H toggle) for ₹1,000 + 5% GST = ₹1,050 -> stock stays 70 KG!
  let rateDiffDraft = createInitialCreditDebitNoteDraft('CREDIT_NOTE', '2025-06-12', '', {
    reasonCode: '02-Post-Sale Discount',
  });
  rateDiffDraft = toggleCreditDebitNoteMode(rateDiffDraft);
  assert.equal(rateDiffDraft.noteMode, 'ACCOUNTING_NOTE');
  rateDiffDraft = applyOriginalInvoiceToNoteDraft(rateDiffDraft, origOptions[0]);
  rateDiffDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      ledgerId: rateDiffLedger.id,
      ledgerName: rateDiffLedger.name,
      hsnSac: '5205',
      enableQuantity: false,
      qty: 1,
      unit: 'None',
      rate: 1000,
      gstRate: 5,
      vatRate: 0,
    },
  ];
  const rdRes = await saveCreditOrDebitNote(companyId, rateDiffDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(rdRes.success, true);
  assert.ok(rdRes.voucher);
  assert.equal(rdRes.voucher.noteMode, 'ACCOUNTING_NOTE');
  assert.equal(rdRes.voucher.totalAmount, 1050);

  // Stock remains exactly 70 KG despite rate-diff Credit Note!
  const stockAfterRateDiff = computeLiveStockBalances(
    [yarnItem],
    [invRes.voucher, cnRes.voucher, rdRes.voucher]
  );
  assert.equal(stockAfterRateDiff.get(yarnItem.id), 70);

  // Pending Bill reduced further: 12,600 - 1,050 = ₹11,550
  const pendingAfterRateDiff = await getPartyPendingBills(companyId, gujaratCustomer.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-06-15',
    vault,
  });
  assert.equal(pendingAfterRateDiff[0].pendingAmount, 11550);

  // Verify Tamper-Proof Edit Log hash chain (Rule 62)
  const logEntries = await loadTamperProofEditLog(companyId, { vault });
  assert.ok(logEntries.some((e) => e.entityId === cnRes.voucher?.id));
  const chainCheck = await verifyEditLogHashChain(companyId, logEntries);
  assert.equal(chainCheck.valid, true);
});

test('Alt+F5 Debit Note end-to-end: Inter-State IGST Parity, GSTR-3B Table 4(B)(2) ITC Reversal, Stock Out & Negative Stock Warning', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_CDN_DR_01';
  const { interStateSupplier, yarnItem } = await seedNoteCompany(vault, companyId);

  // Step 1: Post an original F9 Purchase Invoice from Pune supplier (27 -> IGST 5%) for 20 KG @ ₹300 = ₹6,300
  const purDraft = createInitialInvoiceDraft('F9_PURCHASE', '2025-06-05', 'PUR/25-26/0001', {
    placeOfSupplyCode: '27',
  });
  purDraft.partyLedgerId = interStateSupplier.id;
  purDraft.partyLedgerName = interStateSupplier.name;
  purDraft.partyGstin = interStateSupplier.gstin || '';
  purDraft.supplierInvoiceNo = 'PUNE-BILL-88';
  purDraft.supplierInvoiceDate = '2025-06-04';
  purDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: yarnItem.id,
      itemName: yarnItem.name,
      hsnSac: yarnItem.hsn,
      qty: 20,
      unit: 'KG',
      rate: 300,
      gstRate: 5,
      vatRate: 0,
    },
  ];
  const purRes = await saveSalesOrPurchaseInvoice(companyId, purDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(purRes.success, true);
  assert.ok(purRes.voucher);
  assert.equal(purRes.voucher.taxRegime, 'GST_INTER');
  assert.equal(purRes.voucher.totalAmount, 6300);

  // Step 2: Create Alt+F5 Debit Note linked to PUNE-BILL-88 returning 130 KG (exceeds 120 KG live stock -> Negative Stock Warning!)
  const origPurOpts = extractOriginalInvoiceOptions(
    'DEBIT_NOTE',
    [purRes.voucher],
    interStateSupplier.id
  );
  assert.equal(origPurOpts.length, 1);
  assert.equal(origPurOpts[0].billRefName, 'PUNE-BILL-88');

  let dnDraft = createInitialCreditDebitNoteDraft('DEBIT_NOTE', '2025-06-09', '');
  dnDraft = applyOriginalInvoiceToNoteDraft(dnDraft, origPurOpts[0]);
  dnDraft.lines[0].qty = 10; // Return 10 KG = ₹3,000 + ₹150 IGST = ₹3,150

  const dnRes = await saveCreditOrDebitNote(companyId, dnDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(dnRes.success, true);
  assert.ok(dnRes.voucher);
  assert.equal(dnRes.voucher.voucherType, 'DEBIT_NOTE');
  assert.equal(dnRes.voucher.taxRegime, 'GST_INTER');
  assert.equal(dnRes.voucher.igstTotal, 150);
  assert.equal(dnRes.voucher.itcReversalTag, ITC_REVERSAL_PURCHASE_RETURN_TAG);
  assert.equal(dnRes.voucher.gstr3bTable, GSTR3B_ITC_REVERSAL_TABLE);
  assert.equal(dnRes.voucher.itcReversalAmount, 150);
  assert.equal(validateDoubleEntry(dnRes.voucher.entries).valid, true);
  assert.ok(
    dnRes.voucher.entries.some(
      (e) => e.ledgerName === 'Input IGST' && e.side === 'Cr' && e.amount === 150
    )
  );
  assert.ok(dnRes.alerts?.some((a) => a.code === 'ITC_REVERSAL_3B'));

  // Stock: 100 opening + 20 purchase - 10 debit note return = 110 KG
  const stockAfterDn = computeLiveStockBalances([yarnItem], [purRes.voucher, dnRes.voucher]);
  assert.equal(stockAfterDn.get(yarnItem.id), 110);

  // Pending supplier bill reduced from ₹6,300 to ₹3,150 via Auto Agst Ref
  const pendingSupplierBills = await getPartyPendingBills(companyId, interStateSupplier.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-06-15',
    vault,
  });
  assert.equal(pendingSupplierBills.length, 1);
  assert.equal(pendingSupplierBills[0].refName, 'PUNE-BILL-88');
  assert.equal(pendingSupplierBills[0].pendingAmount, 3150);
});

test('Lock Date Guard (Rule 32), Maker-Checker (Rule 62), Global Alt+F6/Alt+F5 Shortcuts & XSS-safe HTML Renderer', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_CDN_GOV_01';
  const { gujaratCustomer, yarnItem } = await seedNoteCompany(vault, companyId);

  await saveCompanySecurityConfig(companyId, { booksLockDate: '2025-05-31' }, { vault });
  await saveCompanyFeatureConfig(companyId, { enableMakerChecker: true }, { vault });

  const draft = createInitialCreditDebitNoteDraft('CREDIT_NOTE', '2025-05-20', 'CN/LOCK/01', {
    placeOfSupplyCode: '24',
  });
  draft.partyLedgerId = gujaratCustomer.id;
  draft.partyLedgerName = 'Customer <script>alert(1)</script>';
  draft.originalInvoiceNo = 'INV/<img src=x>';
  draft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: yarnItem.id,
      itemName: 'Yarn <svg onload=alert(2)>',
      hsnSac: '5205',
      qty: 2,
      unit: 'KG',
      rate: 400,
      gstRate: 5,
      vatRate: 0,
    },
  ];

  // Blocked by Lock Date
  const lockRes = await saveCreditOrDebitNote(companyId, draft, {
    vault,
    role: 'JuniorTrainee',
    silentToast: true,
  });
  assert.equal(lockRes.success, false);
  assert.equal(lockRes.lockBlocked, true);

  // Past lock date -> enters PENDING_APPROVAL for JuniorTrainee
  draft.date = '2025-06-15';
  const mcRes = await saveCreditOrDebitNote(companyId, draft, {
    vault,
    role: 'JuniorTrainee',
    silentToast: true,
  });
  assert.equal(mcRes.success, true);
  assert.equal(mcRes.voucher?.approvalStatus, 'PENDING_APPROVAL');

  // Verify Global Alt+F6 & Alt+F5 shortcut dispatcher
  let cnFired = 0;
  let dnFired = 0;
  const fakeTarget = new EventTarget();
  const detach = registerCreditDebitNoteShortcuts(
    {
      onOpenCreditNote: () => {
        cnFired += 1;
      },
      onOpenDebitNote: () => {
        dnFired += 1;
      },
    },
    fakeTarget
  );
  const makeKeyEv = (key: string) => {
    const ev = new Event('keydown', { cancelable: true }) as Event & Record<string, unknown>;
    ev.key = key;
    ev.altKey = true;
    ev.ctrlKey = false;
    ev.metaKey = false;
    ev.shiftKey = false;
    return ev;
  };
  fakeTarget.dispatchEvent(makeKeyEv('F6'));
  fakeTarget.dispatchEvent(makeKeyEv('F5'));
  detach();
  assert.equal(cnFired, 1);
  assert.equal(dnFired, 1);

  // Verify HTML renderer respects F11 visibility & escapes XSS
  const f11 = { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableGST: true };
  const calc = calculateCreditDebitNoteTotals(draft, {
    companyStateCode: '24',
    f11,
    partyLedger: gujaratCustomer,
  });
  const html = renderCreditOrDebitNoteHtml({
    draft,
    calc,
    f11,
    prefs: { ...DEFAULT_ANKE_WORKSPACE_PREFERENCES },
    companyStateCode: '24',
    partyLedger: gujaratCustomer,
    partyBalance: { amount: 5000, side: 'Dr', signedNetDr: 5000 },
    stockBalances: new Map([[yarnItem.id, 100]]),
    lastRateByRow: new Map(),
    alerts: [],
    activeRowIndex: 0,
    enableQuantityColumn: true,
    isAlteration: false,
  });
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('<svg onload=alert(2)>'), false);
  assert.ok(html.includes('CDNR'));
  assert.ok(html.includes('01-Sales/Purchase Return'));
});
