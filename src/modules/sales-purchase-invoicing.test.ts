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
const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
const { saveLedgerMaster } = await import('./ledger-master');
const {
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  saveCompanyFeatureConfig,
  clearCompanyFeatureConfigCache,
} = await import('./company-features-f11');
const {
  DEFAULT_ANKE_WORKSPACE_PREFERENCES,
} = await import('../ui/anke-workspace-preferences');
const {
  setActiveCompanyRole,
  saveCompanySecurityConfig,
} = await import('./security-roles-and-lock');
const {
  loadTamperProofEditLog,
  verifyEditLogHashChain,
} = await import('./governance-maker-checker-and-editlog');
const { saveCompanyUdfDefinitions } = await import('./custom-udf-and-audit-tags');
const { getPartyPendingBills } = await import('./bill-by-bill-engine');
const {
  calculateInvoiceTotals,
  computeLiveStockBalances,
  createEmptyInvoiceLine,
  createInitialInvoiceDraft,
  evaluateInvoiceStatutoryAndStockAlerts,
  lookupLastRateForPartyItem,
  renderSalesOrPurchaseInvoiceHtml,
  saveSalesOrPurchaseInvoice,
  saveStockItemRecord,
  toggleInvoiceEntryMode,
} = await import('./sales-purchase-invoicing');

async function seedInvoicingCompany(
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
      openingBalance: 10000,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      creditLimitAmount: 250000,
      creditLimitAction: 'Block',
      gstRegistrationType: 'Regular',
      gstin: '24AAACC1206D1ZM',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, role: 'Owner' }
  );

  const maharashtraCustomer = await saveLedgerMaster(
    companyId,
    {
      name: 'Sahyadri Apparel Mumbai',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      maintainBillByBill: true,
      creditPeriodDays: 45,
      gstRegistrationType: 'Regular',
      gstin: '27AAACS1234F1ZS',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    { vault, role: 'Owner' }
  );

  const supplier = await saveLedgerMaster(
    companyId,
    {
      name: 'Aravalli Yarn Mills',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 0,
      openingType: 'Cr',
      maintainBillByBill: true,
      creditPeriodDays: 30,
      gstRegistrationType: 'Regular',
      gstin: '24AABCA9999K1Z0',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, role: 'Owner' }
  );

  const serviceIncome = await saveLedgerMaster(
    companyId,
    {
      name: 'Textile Design Consultancy',
      groupId: 'GRP_DIRECT_INCOMES',
      openingBalance: 0,
      openingType: 'Cr',
    },
    { vault, role: 'Owner' }
  );

  const yarnItem = await saveStockItemRecord(
    companyId,
    {
      name: 'Cotton Yarn 40s Combed',
      sku: 'CY-40',
      hsn: '5205',
      unit: 'KG',
      enableQuantity: true,
      enableGst: true,
      gstRate: 5,
      vatRate: 4,
      saleRate: 320,
      purchaseRate: 280,
      openingQty: 50,
    },
    { vault }
  );

  const machineOilItem = await saveStockItemRecord(
    companyId,
    {
      name: 'Industrial Loom Oil',
      sku: 'LO-18',
      hsn: '2710',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      vatRate: 15,
      saleRate: 1200,
      purchaseRate: 950,
      openingQty: 10,
    },
    { vault }
  );

  assert.ok(
    gujaratCustomer.ledger &&
      maharashtraCustomer.ledger &&
      supplier.ledger &&
      serviceIncome.ledger &&
      yarnItem.item &&
      machineOilItem.item
  );

  return {
    gujaratCustomer: gujaratCustomer.ledger,
    maharashtraCustomer: maharashtraCustomer.ledger,
    supplier: supplier.ledger,
    serviceIncome: serviceIncome.ledger,
    yarnItem: yarnItem.item,
    machineOilItem: machineOilItem.item,
  };
}

test('Auto GST Intra-State (CGST+SGST), Inter-State (IGST), Gujarat VAT, Composition BILL OF SUPPLY & Auto Round Off (+/- ₹0.50)', () => {
  const baseDraft = createInitialInvoiceDraft('F8_SALES', '2025-05-10', 'INV/25-26/0001', {
    placeOfSupplyCode: '24',
  });
  baseDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: 'STK_1',
      itemName: 'Cotton Fabric',
      hsnSac: '5208',
      qty: 3,
      unit: 'MTR',
      rate: 333.33,
      discountPct: 0,
      gstRate: 18,
      vatRate: 12.5,
    },
  ];

  // 1. Intra-State (24 vs 24): Taxable = 999.99, CGST 9% = 90.00, SGST 9% = 90.00 => Raw 1179.99 => Round Off +0.01 => Grand Total 1180.00
  const intra = calculateInvoiceTotals(baseDraft, {
    companyStateCode: '24',
    f11: { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableGST: true, gstRegistrationType: 'Regular' },
  });
  assert.equal(intra.taxRegime, 'GST_INTRA');
  assert.equal(intra.documentTitle, 'TAX INVOICE');
  assert.equal(intra.taxableSubtotal, 999.99);
  assert.equal(intra.cgstTotal, 90);
  assert.equal(intra.sgstTotal, 90);
  assert.equal(intra.igstTotal, 0);
  assert.equal(intra.roundOff, 0.01);
  assert.ok(Math.abs(intra.roundOff) <= 0.5);
  assert.equal(intra.grandTotal, 1180);
  assert.equal(intra.rateWiseSummary.length, 1);
  assert.equal(intra.hsnWiseSummary[0].hsnSac, '5208');

  // 2. Inter-State (24 vs 27): IGST 18% = 180.00
  const inter = calculateInvoiceTotals(
    { ...baseDraft, placeOfSupplyCode: '27' },
    {
      companyStateCode: '24',
      f11: { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableGST: true, gstRegistrationType: 'Regular' },
    }
  );
  assert.equal(inter.taxRegime, 'GST_INTER');
  assert.equal(inter.documentTitle, 'TAX INVOICE');
  assert.equal(inter.cgstTotal, 0);
  assert.equal(inter.sgstTotal, 0);
  assert.equal(inter.igstTotal, 180);
  assert.equal(inter.grandTotal, 1180);

  // 3. Composition Dealer (CMP-08 — Rule 73): strictly BILL OF SUPPLY with ₹0.00 GST
  const comp = calculateInvoiceTotals(baseDraft, {
    companyStateCode: '24',
    f11: {
      ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
      enableGST: true,
      gstRegistrationType: 'Composition',
    },
  });
  assert.equal(comp.documentTitle, 'BILL OF SUPPLY');
  assert.equal(comp.taxTotal, 0);
  assert.equal(comp.roundOff, 0.01);
  assert.equal(comp.grandTotal, 1000);

  // 4. Gujarat VAT Mode (when GST disabled & Gujarat VAT enabled)
  const vat = calculateInvoiceTotals(baseDraft, {
    companyStateCode: '24',
    f11: {
      ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
      enableGST: false,
      enableGujaratVAT: true,
    },
  });
  assert.equal(vat.taxRegime, 'GUJARAT_VAT');
  assert.equal(vat.documentTitle, 'TAX INVOICE');
  assert.equal(vat.vatTotal, 125); // 12.5% of 999.99 = 124.99875 -> 125.00
  assert.equal(vat.grandTotal, 1125);
});

test('F8 Sales end-to-end save: balanced double-entry, auto New Ref Bill-by-Bill, Last Rate to Party, E-Way Bill & Negative Stock warnings', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_INV_SALES_01';
  const { gujaratCustomer, yarnItem } = await seedInvoicingCompany(vault, companyId);

  // Seed carried-forward opening bill to prove vouchersFile.billReferences is preserved
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      fyKey: '2025_26',
      billReferences: [
        {
          ledgerId: gujaratCustomer.id,
          ledgerName: gujaratCustomer.name,
          billNo: 'OB/24-25/001',
          billDate: '2025-03-15',
          dueDate: '2025-04-14',
          pendingAmount: 10000,
          side: 'Dr',
        },
      ],
      vouchers: [],
    },
    { fy: '2025_26' }
  );

  // Sell 60 KG (exceeds opening 50 KG -> Negative Stock Warning!) at ₹1,000.05/KG (> ₹50,000 -> E-Way Bill Warning!)
  const draft = createInitialInvoiceDraft('F8_SALES', '2025-05-12', '', {
    placeOfSupplyCode: '24',
  });
  draft.partyLedgerId = gujaratCustomer.id;
  draft.partyLedgerName = gujaratCustomer.name;
  draft.partyGstin = gujaratCustomer.gstin || '';
  draft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: yarnItem.id,
      itemName: yarnItem.name,
      hsnSac: yarnItem.hsn,
      qty: 60,
      unit: 'KG',
      rate: 1000.05,
      gstRate: 5,
      vatRate: 0,
    },
  ];
  draft.narration = 'Sold Cotton Yarn 40s';

  const saved = await saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(saved.success, true);
  assert.ok(saved.voucher);
  assert.equal(saved.voucher.documentTitle, 'TAX INVOICE');
  assert.equal(saved.voucher.taxRegime, 'GST_INTRA');

  // Verify exact Dr === Cr balance (Rule 4 & Rule 39)
  const balCheck = validateDoubleEntry(saved.voucher.entries);
  assert.equal(balCheck.valid, true);

  // Verify both E-Way Bill & Negative Stock warnings fired (Rules 14 & 53)
  assert.ok(saved.alerts?.some((a) => a.code === 'EWAY_BILL_THRESHOLD'));
  assert.ok(saved.alerts?.some((a) => a.code === 'NEGATIVE_STOCK'));

  // Verify Auto New Ref created in Bill-by-Bill & carried-forward OB bill preserved!
  const pendingBills = await getPartyPendingBills(companyId, gujaratCustomer.id, {
    fyKey: '2025_26',
    asOfIsoDate: '2025-05-15',
    vault,
  });
  assert.equal(pendingBills.length, 2);
  assert.equal(pendingBills[0].refName, 'OB/24-25/001');
  assert.equal(pendingBills[1].refName, saved.voucher.voucherNo);
  assert.equal(pendingBills[1].dueDate, '2025-06-11'); // 2025-05-12 + 30 credit days
  assert.equal(pendingBills[1].pendingAmount, saved.voucher.totalAmount);

  // Verify Rule 24 Last Rate to Party lookup returns ₹1,000.05
  const lastRate = lookupLastRateForPartyItem(
    [saved.voucher],
    gujaratCustomer.id,
    yarnItem.id,
    'F8_SALES'
  );
  assert.ok(lastRate);
  assert.equal(lastRate.rate, 1000.05);
  assert.equal(lastRate.date, '2025-05-12');

  // Verify Tamper-Proof Edit Log chain (Rule 62)
  const logEntries = await loadTamperProofEditLog(companyId, { vault });
  assert.ok(logEntries.some((e) => e.entityId === saved.voucher?.id));
  const chainCheck = await verifyEditLogHashChain(companyId, logEntries);
  assert.equal(chainCheck.valid, true);
});

test('F9 Purchase: Reverse Charge (RCM) & Section 17(5) Blocked Credit produce exact balanced double-entry postings (Rule 52)', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_INV_PUR_01';
  const { supplier, machineOilItem } = await seedInvoicingCompany(vault, companyId);

  // Case A: Section 17(5) Blocked Credit Purchase (non-RCM) -> GST goes to Ineligible ITC (Sec 17(5)), NOT Input CGST/SGST
  const blockedDraft = createInitialInvoiceDraft('F9_PURCHASE', '2025-05-15', 'PUR/25-26/0001', {
    placeOfSupplyCode: '24',
  });
  blockedDraft.partyLedgerId = supplier.id;
  blockedDraft.partyLedgerName = supplier.name;
  blockedDraft.supplierInvoiceNo = 'SUP-INV-771';
  blockedDraft.supplierInvoiceDate = '2025-05-14';
  blockedDraft.isBlockedCredit17_5 = true;
  blockedDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: machineOilItem.id,
      itemName: machineOilItem.name,
      hsnSac: machineOilItem.hsn,
      qty: 5,
      unit: 'NOS',
      rate: 1000,
      gstRate: 18,
      vatRate: 0,
    },
  ];

  const savedBlocked = await saveSalesOrPurchaseInvoice(companyId, blockedDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedBlocked.success, true);
  assert.ok(savedBlocked.voucher);
  assert.equal(validateDoubleEntry(savedBlocked.voucher.entries).valid, true);
  assert.ok(
    savedBlocked.voucher.entries.some(
      (e) => e.ledgerName === 'Ineligible ITC (Sec 17(5))' && e.side === 'Dr' && e.amount === 900
    )
  );
  assert.equal(
    savedBlocked.voucher.entries.some((e) => e.ledgerName === 'Input CGST'),
    false
  );
  assert.ok(savedBlocked.alerts?.some((a) => a.code === 'BLOCKED_CREDIT_17_5'));

  // Case B: Reverse Charge (RCM) Purchase -> Supplier Cr = Taxable Only (₹10,000), Input CGST/SGST Dr = ₹900+₹900, RCM GST Payable Cr = ₹1,800
  const rcmDraft = createInitialInvoiceDraft('F9_PURCHASE', '2025-05-16', 'PUR/25-26/0002', {
    placeOfSupplyCode: '24',
  });
  rcmDraft.partyLedgerId = supplier.id;
  rcmDraft.partyLedgerName = supplier.name;
  rcmDraft.supplierInvoiceNo = 'GTA-BILL-404';
  rcmDraft.supplierInvoiceDate = '2025-05-16';
  rcmDraft.isReverseCharge = true;
  rcmDraft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      itemId: machineOilItem.id,
      itemName: machineOilItem.name,
      hsnSac: '9965',
      qty: 10,
      unit: 'NOS',
      rate: 1000,
      gstRate: 18,
      vatRate: 0,
    },
  ];

  const savedRcm = await saveSalesOrPurchaseInvoice(companyId, rcmDraft, {
    vault,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedRcm.success, true);
  assert.ok(savedRcm.voucher);
  assert.equal(validateDoubleEntry(savedRcm.voucher.entries).valid, true);
  assert.equal(savedRcm.voucher.partyPayableOrReceivable, 10000);
  assert.ok(
    savedRcm.voucher.entries.some(
      (e) => e.ledgerId === supplier.id && e.side === 'Cr' && e.amount === 10000
    )
  );
  assert.ok(
    savedRcm.voucher.entries.some(
      (e) => e.ledgerName === 'RCM GST Payable' && e.side === 'Cr' && e.amount === 1800
    )
  );
  assert.ok(savedRcm.alerts?.some((a) => a.code === 'RCM_LIABILITY'));

  // Live stock balance increased by 5 + 10 = 15 on top of opening 10 => 25 NOS
  const liveStock = computeLiveStockBalances([machineOilItem], [savedBlocked.voucher, savedRcm.voucher]);
  assert.equal(liveStock.get(machineOilItem.id), 25);
});

test('Accounting/Service Mode toggle (Ctrl+H), Lock Date Guard (Rule 32), UDF validation (Rule 61), Credit Limit Block (Rule 30) & Maker-Checker (Rule 62)', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_INV_GOV_01';
  const { gujaratCustomer, serviceIncome } = await seedInvoicingCompany(vault, companyId);

  // Add a required UDF on SALES ("Vehicle No.")
  const nowIso = new Date().toISOString();
  await saveCompanyUdfDefinitions(
    companyId,
    [
      {
        id: 'UDF_VEH',
        targetEntity: 'SALES',
        fieldKey: 'vehicle_no',
        label: 'Vehicle No.',
        fieldType: 'TEXT',
        dropdownOptions: [],
        isRequired: true,
        showOnPrint: true,
        displayOrder: 1,
        active: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    { vault }
  );

  // Set Lock Date to 2025-04-30
  await saveCompanySecurityConfig(
    companyId,
    { booksLockDate: '2025-04-30' },
    { vault }
  );

  // Start in Item Mode, toggle to Accounting/Service Invoice Mode via Ctrl+H helper
  let draft = createInitialInvoiceDraft('F8_SALES', '2025-04-20', 'SRV/25-26/0001', {
    placeOfSupplyCode: '24',
  });
  draft = toggleInvoiceEntryMode(draft);
  assert.equal(draft.invoiceMode, 'ACCOUNTING_INVOICE');

  draft.partyLedgerId = gujaratCustomer.id;
  draft.partyLedgerName = gujaratCustomer.name;
  draft.lines = [
    {
      ...createEmptyInvoiceLine(0),
      ledgerId: serviceIncome.id,
      ledgerName: serviceIncome.name,
      hsnSac: '9983',
      qty: 1,
      unit: 'None',
      rate: 25000,
      gstRate: 18,
      vatRate: 0,
    },
  ];

  // 1. Blocked by Lock Date (2025-04-20 <= 2025-04-30)
  const lockRes = await saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    role: 'JuniorTrainee',
    silentToast: true,
  });
  assert.equal(lockRes.success, false);
  assert.equal(lockRes.lockBlocked, true);

  // 2. Move past lock date -> blocked by missing required SALES UDF ("Vehicle No.")
  draft.date = '2025-05-18';
  const udfRes = await saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    role: 'JuniorTrainee',
    silentToast: true,
  });
  assert.equal(udfRes.success, false);
  assert.match(udfRes.error ?? '', /Vehicle No\./i);

  // 3. Fill UDF, but exceed party Credit Limit (250k Block) -> Blocked!
  draft.udfValues = { vehicle_no: 'GJ-05-AB-1234' };
  draft.lines[0].rate = 260000;
  const creditRes = await saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(creditRes.success, false);
  assert.match(creditRes.error ?? '', /Credit Limit Blocked/i);

  // 4. Bring within limit & enable Maker-Checker -> JuniorTrainee save enters PENDING_APPROVAL
  draft.lines[0].rate = 25000;
  await saveCompanyFeatureConfig(companyId, { enableMakerChecker: true }, { vault });
  const mcRes = await saveSalesOrPurchaseInvoice(companyId, draft, {
    vault,
    role: 'JuniorTrainee',
    silentToast: true,
  });
  assert.equal(mcRes.success, true);
  assert.equal(mcRes.voucher?.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(mcRes.voucher?.invoiceMode, 'ACCOUNTING_INVOICE');
  assert.ok(
    mcRes.voucher?.entries.some(
      (e) => e.ledgerId === serviceIncome.id && e.side === 'Cr' && e.amount === 25000
    )
  );
});

test('renderSalesOrPurchaseInvoiceHtml respects F11/F12 column visibility and escapes XSS payloads (Rules 8, 91)', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_INV_HTML_01';
  const { gujaratCustomer } = await seedInvoicingCompany(vault, companyId);

  const draft = createInitialInvoiceDraft('F8_SALES', '2025-05-20', 'INV/XSS/01', {
    placeOfSupplyCode: '24',
  });
  draft.partyLedgerId = gujaratCustomer.id;
  draft.partyLedgerName = 'Party <script>alert(1)</script>';
  draft.lines[0].itemName = 'Item <img src=x onerror=alert(2)>';
  draft.lines[0].rate = 500;

  // F11 GST OFF, Quantity OFF, F12 Disc % OFF
  const f11NoGst = {
    ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
    enableGST: false,
    enableGujaratVAT: false,
  };
  const calc = calculateInvoiceTotals(draft, {
    companyStateCode: '24',
    f11: f11NoGst,
    enableQuantityColumn: false,
  });
  const html = renderSalesOrPurchaseInvoiceHtml({
    draft,
    calc,
    f11: f11NoGst,
    prefs: { ...DEFAULT_ANKE_WORKSPACE_PREFERENCES, showLineDiscountPct: false },
    companyStateCode: '24',
    partyLedger: gujaratCustomer,
    partyBalance: { amount: 10000, side: 'Dr', signedNetDr: 10000 },
    stockBalances: new Map(),
    lastRateByRow: new Map(),
    alerts: evaluateInvoiceStatutoryAndStockAlerts({
      draft,
      calc,
      f11: f11NoGst,
      stockBalances: new Map(),
    }),
    activeRowIndex: 0,
    enableQuantityColumn: false,
    isAlteration: false,
  });

  // GST / HSN / Qty / Disc columns cleanly hidden
  assert.equal(html.includes('<th>HSN / SAC</th>'), false);
  assert.equal(html.includes('>GST %</th>'), false);
  assert.equal(html.includes('>Qty</th>'), false);
  assert.equal(html.includes('>Disc %</th>'), false);
  assert.ok(html.includes('BILL OF SUPPLY'));

  // XSS safely escaped
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('<img src=x onerror=alert(2)>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(2)&gt;'));
});
