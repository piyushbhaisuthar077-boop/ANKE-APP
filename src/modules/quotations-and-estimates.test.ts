/**
 * ANKE CLOUD OS — QUOTATIONS, PROFORMA ESTIMATES & 1-CLICK CONVERSION TEST SUITE
 * Verifies Rules 12, 13, 15, 17, 18, 19, 28, 33, 39, 62, 67, 85, 91, and 100.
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
import {
  AnkeAccountingEngine,
  AnkeStockItemRecord as AnkeEngineStockItemRecord,
} from '../core/anke-accounting-engine';

test('1. Quotations: +15d validity, exact CGST/SGST & IGST math, encrypted non-accounting isolation (zero ledger/stock impact)', async () => {
  const {
    computeDefaultValidUntilIso,
    createInitialQuotationDraft,
    calculateQuotationTotals,
    saveQuotationVoucher,
    loadQuotationsForFy,
  } = await import('./quotations-and-estimates');
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster, loadAllLedgers } = await import('./ledger-master');
  const {
    saveStockItemRecord,
    loadAllStockItems,
    computeLiveStockBalances,
    computeLivePartyBalance,
  } = await import('./sales-purchase-invoicing');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_61001';
  const key = 'AnkeQuoteSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  const custRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Saurashtra Precision Tools',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 5000,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: '24AAACC1206D1ZM',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(custRes.success, true, custRes.error);

  const vendorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Mumbai Alloy Traders',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 12000,
      openingType: 'Cr',
      gstRegistrationType: 'Regular',
      gstin: '27AAACS1234F1ZS',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(vendorRes.success, true, vendorRes.error);

  const itemRes = await saveStockItemRecord(
    companyId,
    {
      name: 'CNC Carbide Insert 12mm',
      sku: 'CNC-12MM',
      hsn: '82090010',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 333.33,
      purchaseRate: 220,
      openingQty: 50,
      openingRate: 210,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  assert.ok(itemRes.item);
  const stockItem1 = itemRes.item;

  // Verify default +15 days validity
  assert.equal(computeDefaultValidUntilIso('2026-06-01'), '2026-06-16');

  // Intra-state Sales Quotation (Gujarat 24 -> Gujarat 24) with fractional paise triggering Round Off (+/- ₹0.50)
  const sqDraft = createInitialQuotationDraft('SALES_QUOTATION', '2026-06-01', '', {
    placeOfSupplyCode: '24',
  });
  assert.equal(sqDraft.validUntilDate, '2026-06-16');
  sqDraft.referenceNo = 'INQ-2026-88';
  sqDraft.partyLedgerId = custRes.ledger!.id;
  sqDraft.partyLedgerName = custRes.ledger!.name;
  sqDraft.partyGstin = custRes.ledger!.gstin || '';
  sqDraft.lines = [
    {
      id: 'l1',
      itemId: stockItem1.id,
      itemName: stockItem1.name,
      hsnSac: stockItem1.hsn,
      enableQuantity: true,
      enableGst: true,
      qty: 3,
      unit: 'NOS',
      rate: 333.33,
      discountPct: 5,
      gstRate: 18,
    },
  ];

  const sqCalc = calculateQuotationTotals(sqDraft, {
    companyStateCode: '24',
    f11: { enableGST: true, gstRegistrationType: 'Regular', primaryGstin: '24AABCU9603R1ZT' },
  });
  // Gross = 999.99; Disc 5% = 50.00; Taxable = 949.99; CGST 9% = 85.50; SGST 9% = 85.50; Raw = 1120.99; RoundOff = +0.01; Total = 1121.00
  assert.equal(sqCalc.taxRegime, 'GST_INTRA');
  assert.equal(sqCalc.taxableSubtotal, 949.99);
  assert.equal(sqCalc.cgstTotal, 85.5);
  assert.equal(sqCalc.sgstTotal, 85.5);
  assert.equal(sqCalc.igstTotal, 0);
  assert.equal(sqCalc.roundOff, 0.01);
  assert.equal(sqCalc.grandTotal, 1121);

  const savedSq = await saveQuotationVoucher(companyId, sqDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    f11Override: {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
    },
    silentToast: true,
  });
  assert.equal(savedSq.success, true, savedSq.error);
  assert.equal(savedSq.quotation!.impactMode, 'NON_ACCOUNTING');
  assert.equal(savedSq.quotation!.affectsAccounts, false);
  assert.equal(savedSq.quotation!.affectsStock, false);
  assert.deepEqual(savedSq.quotation!.entries, []);
  assert.ok(savedSq.quotation!.voucherNo.startsWith('SQ/'));

  // Inter-state Purchase Quotation (Gujarat 24 -> Maharashtra 27) => IGST
  const pqDraft = createInitialQuotationDraft('PURCHASE_QUOTATION', '2026-06-02', '', {
    placeOfSupplyCode: '27',
  });
  pqDraft.partyLedgerId = vendorRes.ledger!.id;
  pqDraft.partyLedgerName = vendorRes.ledger!.name;
  pqDraft.partyGstin = vendorRes.ledger!.gstin || '';
  pqDraft.lines = [
    {
      id: 'p1',
      itemId: stockItem1.id,
      itemName: stockItem1.name,
      hsnSac: stockItem1.hsn,
      enableQuantity: true,
      enableGst: true,
      qty: 20,
      unit: 'NOS',
      rate: 220,
      discountPct: 0,
      gstRate: 18,
    },
  ];
  const savedPq = await saveQuotationVoucher(companyId, pqDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    f11Override: {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
    },
    silentToast: true,
  });
  assert.equal(savedPq.success, true, savedPq.error);
  assert.equal(savedPq.quotation!.taxRegime, 'GST_INTER');
  assert.equal(savedPq.quotation!.igstTotal, 792);
  assert.equal(savedPq.quotation!.cgstTotal, 0);
  assert.equal(savedPq.quotation!.totalAmount, 5192);
  assert.ok(savedPq.quotation!.voucherNo.startsWith('PQ/'));

  // Verify encrypted binary ciphertext hides plain-text party name & reference
  const encryptedBlob = await vault.exportFullCompanyVault(companyId, key);
  const rawCiphertext = await encryptedBlob.text();
  assert.ok(rawCiphertext.length > 0);
  assert.equal(rawCiphertext.includes('Saurashtra Precision Tools'), false);
  assert.equal(rawCiphertext.includes('INQ-2026-88'), false);

  // Verify ZERO impact on Ledger balances and ZERO impact on Stock quantities
  const { ledgers } = await loadAllLedgers(companyId, { vault, passphraseOrCompanyKey: key });
  const stockItems = await loadAllStockItems(companyId, { vault, passphraseOrCompanyKey: key });
  const fyBundle = await loadQuotationsForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
  });

  const engine = new AnkeAccountingEngine();
  engine.rebuildIndexes(
    {
      ledgers,
      stockItems: stockItems as unknown as AnkeEngineStockItemRecord[],
      vouchers: fyBundle.allVouchers,
    },
    companyId
  );

  const custBal = computeLivePartyBalance(custRes.ledger!, fyBundle.allVouchers);
  assert.equal(custBal.amount, 5000);
  assert.equal(custBal.side, 'Dr');
  assert.equal(engine.getLedgerClosingBalance(custRes.ledger!.id).amount, 5000);

  const stockMap = computeLiveStockBalances(stockItems, fyBundle.allVouchers);
  assert.equal(stockMap.get(stockItem1.id), 50);
  assert.equal(engine.getStockClosingQty(stockItem1.id), 50);
});

test('2. 1-Click Conversion: Sales Quotation -> Sales Order & Approved Quotation -> F8 Tax Invoice with edit_log.anke audit', async () => {
  const {
    createInitialQuotationDraft,
    saveQuotationVoucher,
    updateQuotationLifecycleStatus,
    convertQuotationToTarget,
    loadQuotationsForFy,
    buildPrefilledInvoiceDraftFromQuotation,
  } = await import('./quotations-and-estimates');
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster } = await import('./ledger-master');
  const {
    saveStockItemRecord,
    loadAllStockItems,
    computeLiveStockBalances,
    computeLivePartyBalance,
  } = await import('./sales-purchase-invoicing');
  const { loadTamperProofEditLog } = await import('./governance-maker-checker-and-editlog');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_61002';
  const key = 'AnkeConvertSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  const partyRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Ahmedabad Textile Works',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: '24AAACC1206D1ZM',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(partyRes.success, true, partyRes.error);

  const itemRes = await saveStockItemRecord(
    companyId,
    {
      name: 'Industrial Servo Motor 2kW',
      sku: 'SRV-2KW',
      hsn: '85015210',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 10000,
      purchaseRate: 7500,
      openingQty: 10,
      openingRate: 7500,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  assert.ok(itemRes.item);
  const stockItem2 = itemRes.item;

  // Create Quote 1 -> convert to SALES_ORDER
  const q1Draft = createInitialQuotationDraft('SALES_QUOTATION', '2026-07-05', '', {
    placeOfSupplyCode: '24',
  });
  q1Draft.partyLedgerId = partyRes.ledger!.id;
  q1Draft.partyLedgerName = partyRes.ledger!.name;
  q1Draft.partyGstin = partyRes.ledger!.gstin || '';
  q1Draft.referenceNo = 'RFQ-101';
  q1Draft.lines = [
    {
      id: 'ln1',
      itemId: stockItem2.id,
      itemName: stockItem2.name,
      hsnSac: stockItem2.hsn,
      enableQuantity: true,
      enableGst: true,
      qty: 2,
      unit: 'NOS',
      rate: 10000,
      discountPct: 10,
      gstRate: 18,
    },
  ];
  const savedQ1 = await saveQuotationVoucher(companyId, q1Draft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    f11Override: {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
    },
    silentToast: true,
  });
  assert.equal(savedQ1.success, true, savedQ1.error);

  const orderConv = await convertQuotationToTarget(companyId, savedQ1.quotation!.id, 'ORDER', {
    vault,
    fyKey: '2026-27',
    targetDateIso: '2026-07-06',
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(orderConv.success, true, orderConv.error);
  assert.equal(orderConv.targetType, 'SALES_ORDER');
  assert.ok(orderConv.createdOrder);
  assert.equal(orderConv.createdOrder!.sourceQuotationId, savedQ1.quotation!.id);
  assert.equal(orderConv.createdOrder!.impactMode, 'NON_ACCOUNTING');
  assert.equal(orderConv.createdOrder!.lines[0].orderedQty, 2);
  assert.equal(orderConv.createdOrder!.lines[0].pendingQty, 2);
  assert.equal(orderConv.sourceQuotation!.quotationStatus, 'CONVERTED');
  assert.equal(orderConv.sourceQuotation!.convertedTargetVoucherId, orderConv.createdOrder!.id);

  // Double conversion MUST be blocked
  const duplicateConv = await convertQuotationToTarget(companyId, savedQ1.quotation!.id, 'INVOICE', {
    vault,
    fyKey: '2026-27',
    targetDateIso: '2026-07-06',
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(duplicateConv.success, false);
  assert.match(duplicateConv.error || '', /OPEN or APPROVED/i);

  // Create Quote 2 -> mark APPROVED -> 1-click convert directly to F8: Sales Invoice (balanced Dr === Cr)
  const q2Draft = createInitialQuotationDraft('SALES_QUOTATION', '2026-07-07', '', {
    placeOfSupplyCode: '24',
  });
  q2Draft.partyLedgerId = partyRes.ledger!.id;
  q2Draft.partyLedgerName = partyRes.ledger!.name;
  q2Draft.partyGstin = partyRes.ledger!.gstin || '';
  q2Draft.lines = [
    {
      id: 'ln2',
      itemId: stockItem2.id,
      itemName: stockItem2.name,
      hsnSac: stockItem2.hsn,
      enableQuantity: true,
      enableGst: true,
      qty: 3,
      unit: 'NOS',
      rate: 10000,
      discountPct: 0,
      gstRate: 18,
    },
  ];
  const savedQ2 = await saveQuotationVoucher(companyId, q2Draft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    f11Override: {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
    },
    silentToast: true,
  });
  assert.equal(savedQ2.success, true, savedQ2.error);

  const approvedQ2 = await updateQuotationLifecycleStatus(companyId, savedQ2.quotation!.id, 'APPROVED', {
    vault,
    fyKey: '2026-27',
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(approvedQ2.success, true, approvedQ2.error);
  assert.equal(approvedQ2.quotation!.quotationStatus, 'APPROVED');

  const prefilled = buildPrefilledInvoiceDraftFromQuotation(
    approvedQ2.quotation!,
    'INV/26-27/0001',
    '2026-07-08'
  );
  assert.equal(prefilled.voucherType, 'F8_SALES');
  assert.equal(prefilled.partyLedgerId, partyRes.ledger!.id);
  assert.equal(prefilled.lines?.length, 1);
  assert.equal(prefilled.lines?.[0].qty, 3);

  const invConv = await convertQuotationToTarget(companyId, approvedQ2.quotation!.id, 'INVOICE', {
    vault,
    fyKey: '2026-27',
    targetDateIso: '2026-07-08',
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    f11Override: {
      enableGST: true,
      gstRegistrationType: 'Regular',
      primaryGstin: '24AABCU9603R1ZT',
    },
    persistInvoiceDirectly: true,
    silentToast: true,
  });
  assert.equal(invConv.success, true, invConv.error);
  assert.equal(invConv.targetType, 'F8_SALES');
  assert.ok(invConv.createdInvoice);
  assert.equal(invConv.createdInvoice!.totalAmount, 35400);
  assert.equal(invConv.createdInvoice!.cgstTotal, 2700);
  assert.equal(invConv.createdInvoice!.sgstTotal, 2700);
  assert.equal(invConv.sourceQuotation!.quotationStatus, 'CONVERTED');
  assert.equal(invConv.sourceQuotation!.convertedTargetVoucherId, invConv.createdInvoice!.id);

  // NOW stock drops by 3 (10 -> 7) and party balance reflects ₹35,400 Dr (Order & Quotes still have 0 impact)
  const fyBundle = await loadQuotationsForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
  });
  const stockItems = await loadAllStockItems(companyId, { vault, passphraseOrCompanyKey: key });
  const stockMap = computeLiveStockBalances(stockItems, fyBundle.allVouchers);
  assert.equal(stockMap.get(stockItem2.id), 7);

  const partyBal = computeLivePartyBalance(partyRes.ledger!, fyBundle.allVouchers);
  assert.equal(partyBal.amount, 35400);
  assert.equal(partyBal.side, 'Dr');

  // Verify edit_log.anke recorded the conversion trail
  const editLog = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: key,
  });
  assert.ok(
    editLog.some(
      (e) =>
        (e.note || '').includes('Converted SALES_QUOTATION') &&
        e.entityId === savedQ1.quotation!.id
    )
  );
  assert.ok(
    editLog.some(
      (e) =>
        (e.note || '').includes('Converted SALES_QUOTATION') &&
        e.entityId === savedQ2.quotation!.id
    )
  );
});

test('3. Quotation Tracker & Follow-Up Register: status filters (Open, Expiring <=3d, Expired, Converted, Rejected), fuzzy search & CSV sanitization', async () => {
  const {
    resolveQuotationEffectiveStatus,
    filterQuotationsForRegister,
    computeQuotationRegisterSummary,
    exportQuotationsToCsv,
  } = await import('./quotations-and-estimates');

  const today = '2026-08-10';
  const makeQuote = (
    overrides: Partial<import('./quotations-and-estimates').AnkePersistedQuotationVoucher>
  ): import('./quotations-and-estimates').AnkePersistedQuotationVoucher => ({
    id: overrides.id || 'Q_1',
    voucherNo: overrides.voucherNo || 'SQ/26-27/0001',
    voucherType: overrides.quotationKind || 'SALES_QUOTATION',
    type: overrides.quotationKind || 'SALES_QUOTATION',
    quotationKind: overrides.quotationKind || 'SALES_QUOTATION',
    documentTitle: 'PROFORMA ESTIMATE / SALES QUOTATION',
    impactMode: 'NON_ACCOUNTING',
    affectsAccounts: false,
    affectsStock: false,
    isOptional: true,
    voucherStatusTag: 'OPTIONAL',
    status: 'optional',
    date: overrides.date || '2026-08-01',
    validUntilDate: overrides.validUntilDate || '2026-08-20',
    fyKey: '2026-27',
    referenceNo: overrides.referenceNo || '',
    partyLedgerId: 'L1',
    partyLedgerName: overrides.partyLedgerName || 'Apex Engineers',
    partyGstin: overrides.partyGstin || '24AAACC1206D1ZM',
    placeOfSupplyCode: '24',
    taxRegime: 'GST_INTRA',
    isInterState: false,
    quotationStatus: overrides.quotationStatus || 'OPEN',
    lines: [],
    taxableSubtotal: 10000,
    cgstTotal: 900,
    sgstTotal: 900,
    igstTotal: 0,
    taxTotal: 1800,
    roundOff: 0,
    totalAmount: overrides.totalAmount ?? 11800,
    termsAndConditions: '',
    narration: '',
    entries: [],
    createdBy: 'Owner',
    createdRole: 'Owner',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  });

  const quotes = [
    makeQuote({
      id: 'Q_OPEN',
      voucherNo: 'SQ/26-27/0001',
      partyLedgerName: 'Apex Engineers',
      validUntilDate: '2026-08-25',
      quotationStatus: 'OPEN',
      totalAmount: 10000,
    }),
    makeQuote({
      id: 'Q_EXP_SOON',
      voucherNo: 'SQ/26-27/0002',
      partyLedgerName: 'Rajkot Bearings',
      validUntilDate: '2026-08-12',
      quotationStatus: 'OPEN',
      totalAmount: 20000,
    }),
    makeQuote({
      id: 'Q_EXPIRED',
      voucherNo: 'SQ/26-27/0003',
      partyLedgerName: 'Surat Chemicals',
      validUntilDate: '2026-08-05',
      quotationStatus: 'OPEN',
      totalAmount: 15000,
    }),
    makeQuote({
      id: 'Q_CONV',
      voucherNo: 'SQ/26-27/0004',
      partyLedgerName: 'Vadodara Motors',
      validUntilDate: '2026-08-15',
      quotationStatus: 'CONVERTED',
      convertedTargetType: 'F8_SALES',
      convertedTargetVoucherNo: 'INV/26-27/0009',
      totalAmount: 50000,
    }),
    makeQuote({
      id: 'Q_REJ',
      voucherNo: 'PQ/26-27/0001',
      quotationKind: 'PURCHASE_QUOTATION',
      partyLedgerName: '=CMD|DangerVendor',
      validUntilDate: '2026-08-18',
      quotationStatus: 'REJECTED',
      totalAmount: 8000,
    }),
  ];

  assert.equal(resolveQuotationEffectiveStatus(quotes[1], today).status, 'EXPIRING_SOON');
  assert.equal(resolveQuotationEffectiveStatus(quotes[2], today).status, 'EXPIRED');

  assert.equal(filterQuotationsForRegister(quotes, { statusFilter: 'ALL' }, today).length, 5);
  assert.equal(filterQuotationsForRegister(quotes, { statusFilter: 'OPEN' }, today).length, 2);
  assert.equal(
    filterQuotationsForRegister(quotes, { statusFilter: 'EXPIRING_SOON' }, today).length,
    1
  );
  assert.equal(filterQuotationsForRegister(quotes, { statusFilter: 'EXPIRED' }, today).length, 1);
  assert.equal(filterQuotationsForRegister(quotes, { statusFilter: 'CONVERTED' }, today).length, 1);
  assert.equal(filterQuotationsForRegister(quotes, { statusFilter: 'REJECTED' }, today).length, 1);

  // Fuzzy search match
  const fuzzy = filterQuotationsForRegister(quotes, { searchQuery: 'rjkbrg' }, today);
  assert.equal(fuzzy.length, 1);
  assert.equal(fuzzy[0].id, 'Q_EXP_SOON');

  // KPI summary accuracy
  const summary = computeQuotationRegisterSummary(quotes, today);
  assert.equal(summary.totalCount, 5);
  assert.equal(summary.openCount, 2);
  assert.equal(summary.expiringSoonCount, 1);
  assert.equal(summary.expiredCount, 1);
  assert.equal(summary.convertedCount, 1);
  assert.equal(summary.rejectedCount, 1);
  assert.equal(summary.openPipelineValue, 30000);
  assert.equal(summary.conversionRatePct, 20);

  // Rule 91 CSV formula-injection neutralization
  const csv = exportQuotationsToCsv(quotes, today);
  assert.ok(csv.includes("'=CMD|DangerVendor"));
});

test('4. Pure HTML Renderers: XSS escaping, Non-Accounting badge text, and 1-click conversion controls', async () => {
  const {
    createInitialQuotationDraft,
    calculateQuotationTotals,
    renderQuotationScreenHtml,
    renderQuotationRegisterHtml,
  } = await import('./quotations-and-estimates');

  const draft = createInitialQuotationDraft('SALES_QUOTATION', '2026-08-01', 'SQ/26-27/0001', {
    placeOfSupplyCode: '24',
  });
  draft.partyLedgerName = '<script>alert(1)</script> Patel Metals';
  draft.lines[0].itemName = 'Steel Plate';
  draft.lines[0].qty = 4;
  draft.lines[0].rate = 1000;

  const calc = calculateQuotationTotals(draft, { companyStateCode: '24' });
  const screenHtml = renderQuotationScreenHtml({
    draft,
    calc,
    activeRowIndex: 0,
    companyName: 'Anke Demo',
    referenceTodayIso: '2026-08-02',
    isAlteration: false,
  });

  assert.equal(screenHtml.includes('<script>alert(1)</script>'), false);
  assert.ok(screenHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(screenHtml.includes('Non-Accounting &amp; Non-Stock Document'));

  const regHtml = renderQuotationRegisterHtml({
    summary: {
      totalCount: 1,
      openCount: 1,
      expiringSoonCount: 0,
      expiredCount: 0,
      convertedCount: 0,
      rejectedCount: 0,
      openPipelineValue: 4720,
      convertedValue: 0,
      conversionRatePct: 0,
    },
    filter: { searchQuery: '', statusFilter: 'ALL', kindFilter: 'ALL' },
    visibleCount: 1,
    selectedQuotation: null,
    referenceTodayIso: '2026-08-02',
  });
  assert.ok(regHtml.includes('Quotation Tracker &amp; Follow-Up Register'));
  assert.ok(regHtml.includes('Open Pipeline Value'));
});
