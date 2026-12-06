/**
 * ANKE CLOUD OS — CTRL+F8: SALES ORDER & CTRL+F9: PURCHASE ORDER TEST SUITE
 * Verifies Rules 12, 13, 15, 17, 18, 19, 28, 32, 33, 39, 40, 62, 67, 91, 99, and 100.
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

test('1. Sales & Purchase Orders: encrypted ORDER_BOOK isolation, Rule 28 numbering, Rule 32 lock date, exact CGST/SGST & IGST math, zero ledger/stock impact', async () => {
  const {
    createInitialOrderDraft,
    calculateOrderTotals,
    saveOrderVoucher,
    loadOrdersForFy,
  } = await import('./sales-purchase-orders');
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster, loadAllLedgers } = await import('./ledger-master');
  const { saveCompanySecurityConfig } = await import('./security-roles-and-lock');
  const {
    saveStockItemRecord,
    loadAllStockItems,
    computeLiveStockBalances,
    computeLivePartyBalance,
  } = await import('./sales-purchase-invoicing');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_62001';
  const key = 'AnkeOrderSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  // Configure Rule 32 statutory period lock on 2026-04-30
  await saveCompanySecurityConfig(
    companyId,
    {
      booksLockDate: '2026-04-30',
      requireOwnerPinForLockedPeriod: true,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );

  const custRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Rajkot Hydraulic Systems',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 10000,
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
      name: 'Pune Precision Forgings',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 25000,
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
      name: 'Hydraulic Piston Valve 25mm',
      sku: 'HYD-25MM',
      hsn: '84812000',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 333.33,
      purchaseRate: 210,
      openingQty: 100,
      openingRate: 200,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  assert.ok(itemRes.item);
  const stockItem = itemRes.item;

  // Rule 32 Lock Date check: Order dated 2026-04-20 (before lock date 2026-04-30) MUST be blocked for SeniorOperator
  const lockedDraft = createInitialOrderDraft('SALES_ORDER', '2026-04-20', '', {
    placeOfSupplyCode: '24',
  });
  lockedDraft.partyLedgerId = custRes.ledger!.id;
  lockedDraft.partyLedgerName = custRes.ledger!.name;
  lockedDraft.lines[0].itemId = stockItem.id;
  lockedDraft.lines[0].itemName = stockItem.name;
  lockedDraft.lines[0].orderedQty = 5;
  lockedDraft.lines[0].rate = 333.33;

  const blockedRes = await saveOrderVoucher(companyId, lockedDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'SeniorOperator',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(blockedRes.success, false);
  assert.equal(blockedRes.lockBlocked, true);

  // Intra-State Sales Order (Gujarat 24 -> Gujarat 24) with fractional paise triggering Round Off
  const soDraft = createInitialOrderDraft('SALES_ORDER', '2026-06-05', '', {
    placeOfSupplyCode: '24',
  });
  soDraft.expectedDeliveryDate = '2026-06-15';
  soDraft.referenceNo = 'CUST-PO-901';
  soDraft.partyLedgerId = custRes.ledger!.id;
  soDraft.partyLedgerName = custRes.ledger!.name;
  soDraft.partyGstin = custRes.ledger!.gstin || '';
  soDraft.paymentTerms = 'Net 30 Days';
  soDraft.deliveryTerms = 'Ex-Works Rajkot';
  soDraft.lines = [
    {
      id: 'sol_1',
      itemId: stockItem.id,
      itemName: stockItem.name,
      hsnSac: stockItem.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-06-15',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 3,
      unit: 'NOS',
      rate: 333.33,
      discountPct: 5,
      gstRate: 18,
      preClosedQty: 0,
    },
  ];

  const soCalc = calculateOrderTotals(soDraft, {
    companyStateCode: '24',
    f11: { enableGST: true, gstRegistrationType: 'Regular', primaryGstin: '24AABCU9603R1ZT' },
  });
  // Gross = 999.99; Disc 5% = 50.00; Taxable = 949.99; CGST 9% = 85.50; SGST 9% = 85.50; Raw = 1120.99; RoundOff = +0.01; Total = 1121.00
  assert.equal(soCalc.taxRegime, 'GST_INTRA');
  assert.equal(soCalc.taxableSubtotal, 949.99);
  assert.equal(soCalc.cgstTotal, 85.5);
  assert.equal(soCalc.sgstTotal, 85.5);
  assert.equal(soCalc.igstTotal, 0);
  assert.equal(soCalc.roundOff, 0.01);
  assert.equal(soCalc.grandTotal, 1121);

  const savedSo = await saveOrderVoucher(companyId, soDraft, {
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
  assert.equal(savedSo.success, true, savedSo.error);
  assert.equal(savedSo.order!.impactMode, 'ORDER_BOOK');
  assert.equal(savedSo.order!.affectsAccounts, false);
  assert.equal(savedSo.order!.affectsStock, false);
  assert.deepEqual(savedSo.order!.entries, []);
  assert.ok(savedSo.order!.voucherNo.startsWith('SO/'));

  // Inter-State Purchase Order (Gujarat 24 -> Maharashtra 27) => IGST
  const poDraft = createInitialOrderDraft('PURCHASE_ORDER', '2026-06-06', '', {
    placeOfSupplyCode: '27',
  });
  poDraft.expectedDeliveryDate = '2026-06-20';
  poDraft.partyLedgerId = vendorRes.ledger!.id;
  poDraft.partyLedgerName = vendorRes.ledger!.name;
  poDraft.partyGstin = vendorRes.ledger!.gstin || '';
  poDraft.lines = [
    {
      id: 'pol_1',
      itemId: stockItem.id,
      itemName: stockItem.name,
      hsnSac: stockItem.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-06-20',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 25,
      unit: 'NOS',
      rate: 210,
      discountPct: 0,
      gstRate: 18,
      preClosedQty: 0,
    },
  ];

  const savedPo = await saveOrderVoucher(companyId, poDraft, {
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
  assert.equal(savedPo.success, true, savedPo.error);
  assert.equal(savedPo.order!.impactMode, 'ORDER_BOOK');
  assert.equal(savedPo.order!.taxRegime, 'GST_INTER');
  assert.equal(savedPo.order!.igstTotal, 945);
  assert.equal(savedPo.order!.cgstTotal, 0);
  assert.equal(savedPo.order!.totalAmount, 6195);
  assert.ok(savedPo.order!.voucherNo.startsWith('PO/'));

  // Verify encrypted binary ciphertext hides plain-text party name & PO reference
  const encryptedBlob = await vault.exportFullCompanyVault(companyId, key);
  const rawCiphertext = await encryptedBlob.text();
  assert.ok(rawCiphertext.length > 0);
  assert.equal(rawCiphertext.includes('Rajkot Hydraulic Systems'), false);
  assert.equal(rawCiphertext.includes('CUST-PO-901'), false);

  // Verify ZERO impact on Financial Ledgers and ZERO impact on Physical Stock
  const { ledgers } = await loadAllLedgers(companyId, { vault, passphraseOrCompanyKey: key });
  const stockItems = await loadAllStockItems(companyId, { vault, passphraseOrCompanyKey: key });
  const fyBundle = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-06-10',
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
  assert.equal(custBal.amount, 10000);
  assert.equal(custBal.side, 'Dr');
  assert.equal(engine.getLedgerClosingBalance(custRes.ledger!.id).amount, 10000);

  const stockMap = computeLiveStockBalances(stockItems, fyBundle.allVouchers);
  assert.equal(stockMap.get(stockItem.id), 100);
  assert.equal(engine.getStockClosingQty(stockItem.id), 100);
});

test('2. Stock Reservation (Company-Wide & Per-Godown) & Partial Fulfillment via Delivery Challan + F8 Invoice', async () => {
  const {
    createInitialOrderDraft,
    saveOrderVoucher,
    getItemOrderStockReservation,
    convertPendingOrderToInvoiceOrChallan,
    loadOrdersForFy,
  } = await import('./sales-purchase-orders');
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster } = await import('./ledger-master');
  const { saveStockItemRecord } = await import('./sales-purchase-invoicing');
  const { saveCompanyFeatureConfig } = await import('./company-features-f11');
  const { ensureDefaultMainLocationGodown, saveGodownMaster } = await import(
    './godown-and-stock-journal'
  );

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_62002';
  const key = 'AnkeReserveSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  await saveCompanyFeatureConfig(
    companyId,
    { enableMultiGodown: true },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );

  await ensureDefaultMainLocationGodown(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  const westRes = await saveGodownMaster(
    companyId,
    {
      name: 'West Hub Warehouse',
      alias: 'WEST',
      parentGodownId: null,
      address: 'GIDC Phase 2, Surat',
      siteCode: 'WEST-01',
      allowStorageOfMaterials: true,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(westRes.success, true, westRes.error);
  const westGodownId = westRes.godown!.id;

  const custRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Baroda Automation Pvt Ltd',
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
  assert.equal(custRes.success, true, custRes.error);

  const vendorRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Nashik Bearings Corp',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 0,
      openingType: 'Cr',
      gstRegistrationType: 'Regular',
      gstin: '27AAACS1234F1ZS',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(vendorRes.success, true, vendorRes.error);

  // Stock Item with 50 NOS opening physical stock (defaults to Main Location)
  const itemRes = await saveStockItemRecord(
    companyId,
    {
      name: 'Ball Bearing 6205-2RS',
      sku: 'BRG-6205',
      hsn: '84821011',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 500,
      purchaseRate: 350,
      openingQty: 50,
      openingRate: 340,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  const bearing = itemRes.item!;

  // Sales Order: 20 NOS from Main Location + 10 NOS from West Hub
  const soDraft = createInitialOrderDraft('SALES_ORDER', '2026-07-01', '', {
    placeOfSupplyCode: '24',
  });
  soDraft.expectedDeliveryDate = '2026-07-10';
  soDraft.partyLedgerId = custRes.ledger!.id;
  soDraft.partyLedgerName = custRes.ledger!.name;
  soDraft.partyGstin = custRes.ledger!.gstin || '';
  soDraft.lines = [
    {
      id: 'ln_main',
      itemId: bearing.id,
      itemName: bearing.name,
      hsnSac: bearing.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-07-10',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 20,
      unit: 'NOS',
      rate: 500,
      discountPct: 0,
      gstRate: 18,
      preClosedQty: 0,
    },
    {
      id: 'ln_west',
      itemId: bearing.id,
      itemName: bearing.name,
      hsnSac: bearing.hsn,
      godownId: westGodownId,
      godownName: 'West Hub Warehouse',
      dueDate: '2026-07-12',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 10,
      unit: 'NOS',
      rate: 500,
      discountPct: 0,
      gstRate: 18,
      preClosedQty: 0,
    },
  ];
  const savedSo = await saveOrderVoucher(companyId, soDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedSo.success, true, savedSo.error);

  // Purchase Order: 15 NOS incoming into West Hub
  const poDraft = createInitialOrderDraft('PURCHASE_ORDER', '2026-07-02', '', {
    placeOfSupplyCode: '27',
  });
  poDraft.expectedDeliveryDate = '2026-07-14';
  poDraft.partyLedgerId = vendorRes.ledger!.id;
  poDraft.partyLedgerName = vendorRes.ledger!.name;
  poDraft.partyGstin = vendorRes.ledger!.gstin || '';
  poDraft.lines = [
    {
      id: 'po_west',
      itemId: bearing.id,
      itemName: bearing.name,
      hsnSac: bearing.hsn,
      godownId: westGodownId,
      godownName: 'West Hub Warehouse',
      dueDate: '2026-07-14',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 15,
      unit: 'NOS',
      rate: 350,
      discountPct: 0,
      gstRate: 18,
      preClosedQty: 0,
    },
  ];
  const savedPo = await saveOrderVoucher(companyId, poDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedPo.success, true, savedPo.error);

  // 1) Company-wide reservation: physical 50, reserved 30 (20+10), incoming 15 => net 35
  const totalRes = await getItemOrderStockReservation(companyId, bearing.id, undefined, {
    vault,
    fyKey: '2026-27',
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-05',
  });
  assert.equal(totalRes.physicalStock, 50);
  assert.equal(totalRes.reservedSalesOrderQty, 30);
  assert.equal(totalRes.incomingPurchaseOrderQty, 15);
  assert.equal(totalRes.netAvailableStock, 35);
  assert.equal(totalRes.openSalesOrderCount, 1);
  assert.equal(totalRes.openPurchaseOrderCount, 1);

  // 2) Per-Godown reservation (West Hub): physical 0, reserved 10, incoming 15 => net +5
  const westReserve = await getItemOrderStockReservation(companyId, bearing.id, westGodownId, {
    vault,
    fyKey: '2026-27',
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-05',
  });
  assert.equal(westReserve.physicalStock, 0);
  assert.equal(westReserve.reservedSalesOrderQty, 10);
  assert.equal(westReserve.incomingPurchaseOrderQty, 15);
  assert.equal(westReserve.netAvailableStock, 5);

  // 3) Partial Fulfillment Part A: Delivery Challan for 8 NOS on ln_main
  const challanConv = await convertPendingOrderToInvoiceOrChallan(
    companyId,
    savedSo.order!.id,
    'CHALLAN',
    {
      vault,
      fyKey: '2026-27',
      targetDateIso: '2026-07-06',
      lineQuantities: { ln_main: 8, ln_west: 0 },
      passphraseOrCompanyKey: key,
      skipCloudSync: true,
      role: 'Owner',
      silentToast: true,
    }
  );
  assert.equal(challanConv.success, true, challanConv.error);
  assert.equal(challanConv.targetType, 'DELIVERY_CHALLAN');
  assert.ok(challanConv.createdChallan!.voucherNo.startsWith('DC/'));

  // 4) Partial Fulfillment Part B: Direct F8 Sales Invoice for 7 NOS on ln_main + 4 NOS on ln_west
  const invConv = await convertPendingOrderToInvoiceOrChallan(
    companyId,
    savedSo.order!.id,
    'INVOICE',
    {
      vault,
      fyKey: '2026-27',
      targetDateIso: '2026-07-07',
      lineQuantities: { ln_main: 7, ln_west: 4 },
      persistInvoiceDirectly: true,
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
    }
  );
  assert.equal(invConv.success, true, invConv.error);
  assert.equal(invConv.targetType, 'F8_SALES');
  assert.ok(invConv.createdInvoice);

  // Verify live order fulfillment status:
  // Total Ordered = 30, Fulfilled = 8 (Challan) + 11 (Invoice) = 19, Pending = 11
  const reloaded = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-08',
  });
  const soStatus = reloaded.orders.find((o) => o.order.id === savedSo.order!.id)!;
  assert.equal(soStatus.totalOrderedQty, 30);
  assert.equal(soStatus.totalFulfilledQty, 19);
  assert.equal(soStatus.totalPendingQty, 11);
  assert.equal(soStatus.effectiveStatus, 'PARTIAL');
  assert.equal(soStatus.linkedDocumentNos.length, 2);

  // Verify reservation dropped from 30 -> 11 after partial fulfillment
  const postRes = await getItemOrderStockReservation(companyId, bearing.id, undefined, {
    vault,
    fyKey: '2026-27',
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-08',
  });
  assert.equal(postRes.reservedSalesOrderQty, 11);
  assert.equal(postRes.incomingPurchaseOrderQty, 15);
});

test('3. Audited Pre-Close / Short-Close of Backorders: zeros pending & reserved stock and logs to edit_log.anke', async () => {
  const {
    createInitialOrderDraft,
    saveOrderVoucher,
    preCloseOrderBackorder,
    loadOrdersForFy,
    getItemOrderStockReservation,
  } = await import('./sales-purchase-orders');
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster } = await import('./ledger-master');
  const { saveStockItemRecord } = await import('./sales-purchase-invoicing');
  const { loadTamperProofEditLog } = await import('./governance-maker-checker-and-editlog');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_62003';
  const key = 'AnkePreCloseSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  const custRes = await saveLedgerMaster(
    companyId,
    {
      name: 'Jamnagar Brass Exports',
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
  assert.equal(custRes.success, true);

  const itemRes = await saveStockItemRecord(
    companyId,
    {
      name: 'Brass Hex Connector 16mm',
      sku: 'BRS-16',
      hsn: '74122019',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 120,
      purchaseRate: 80,
      openingQty: 40,
      openingRate: 80,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  const item = itemRes.item!;

  const draft = createInitialOrderDraft('SALES_ORDER', '2026-08-01', '', {
    placeOfSupplyCode: '24',
  });
  draft.expectedDeliveryDate = '2026-08-10';
  draft.partyLedgerId = custRes.ledger!.id;
  draft.partyLedgerName = custRes.ledger!.name;
  draft.lines = [
    {
      id: 'pc_ln1',
      itemId: item.id,
      itemName: item.name,
      hsnSac: item.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-08-10',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 18,
      unit: 'NOS',
      rate: 120,
      discountPct: 0,
      gstRate: 18,
      preClosedQty: 0,
    },
  ];
  const saved = await saveOrderVoucher(companyId, draft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(saved.success, true, saved.error);

  // Pre-Close without audit reason MUST fail
  const missingReason = await preCloseOrderBackorder(
    companyId,
    saved.order!.id,
    { reason: '   ' },
    { vault, fyKey: '2026-27', passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner', silentToast: true }
  );
  assert.equal(missingReason.success, false);

  // Full Short-Close with audit reason
  const closed = await preCloseOrderBackorder(
    companyId,
    saved.order!.id,
    { reason: 'Customer cancelled balance dispatch due to revised spec' },
    {
      vault,
      fyKey: '2026-27',
      passphraseOrCompanyKey: key,
      skipCloudSync: true,
      role: 'Owner',
      referenceTodayIso: '2026-08-11',
      silentToast: true,
    }
  );
  assert.equal(closed.success, true, closed.error);
  assert.equal(closed.preClosedTotalQty, 18);

  const reloaded = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-08-12',
  });
  const row = reloaded.orders.find((o) => o.order.id === saved.order!.id)!;
  assert.equal(row.totalPendingQty, 0);
  assert.equal(row.totalPreClosedQty, 18);
  assert.equal(row.effectiveStatus, 'PRE_CLOSED');

  // Reserved Sales Order Qty must now be 0
  const postReserve = await getItemOrderStockReservation(companyId, item.id, undefined, {
    vault,
    fyKey: '2026-27',
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-08-12',
  });
  assert.equal(postReserve.reservedSalesOrderQty, 0);
  assert.equal(postReserve.netAvailableStock, 40);

  // Tamper-proof edit_log.anke must contain the Pre-Close audit entry
  const editLog = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: key,
  });
  assert.ok(
    editLog.some(
      (e) =>
        e.entityId === saved.order!.id &&
        (e.note || '').includes('Pre-Closed / Short-Closed') &&
        (e.note || '').includes('revised spec')
    )
  );
});

test('4. Pending Orders Register: Left-Overlay facets, fuzzy search, KPIs, Rule 91 CSV neutralization & XSS-safe HTML renderers', async () => {
  const {
    computeOrderFulfillmentStatus,
    computeOrderRegisterSummary,
    filterOrdersForRegister,
    exportOrdersRegisterToCsv,
    createInitialOrderDraft,
    calculateOrderTotals,
    renderOrderScreenHtml,
    renderPendingOrdersRegisterHtml,
  } = await import('./sales-purchase-orders');

  const today = '2026-09-15';
  const makeOrder = (
    overrides: Partial<import('./sales-purchase-orders').AnkePersistedOrderBookVoucher>
  ): import('./sales-purchase-orders').AnkePersistedOrderBookVoucher => ({
    id: overrides.id || 'SO_1',
    voucherNo: overrides.voucherNo || 'SO/26-27/0001',
    voucherType: overrides.orderType || 'SALES_ORDER',
    type: overrides.orderType || 'SALES_ORDER',
    orderType: overrides.orderType || 'SALES_ORDER',
    documentTitle: overrides.orderType === 'PURCHASE_ORDER' ? 'PURCHASE ORDER' : 'SALES ORDER',
    impactMode: 'ORDER_BOOK',
    affectsAccounts: false,
    affectsStock: false,
    isOptional: true,
    voucherStatusTag: 'OPTIONAL',
    status: 'optional',
    date: overrides.date || '2026-09-01',
    expectedDeliveryDate: overrides.expectedDeliveryDate || '2026-09-25',
    fyKey: '2026-27',
    referenceNo: '',
    partyLedgerId: 'L1',
    partyLedgerName: overrides.partyLedgerName || 'Morbi Ceramic Co.',
    partyGstin: '24AAACC1206D1ZM',
    placeOfSupplyCode: '24',
    paymentTerms: 'Net 30 Days',
    deliveryTerms: '',
    taxRegime: 'GST_INTRA',
    isInterState: false,
    orderStatus: overrides.orderStatus || 'OPEN',
    lines: overrides.lines || [
      {
        id: 'L_1',
        itemId: 'ITM_1',
        itemName: 'Ceramic Tile 600x600',
        hsnSac: '69072100',
        godownId: 'GDN_MAIN',
        godownName: 'Main Location',
        dueDate: overrides.expectedDeliveryDate || '2026-09-25',
        enableQuantity: true,
        enableGst: true,
        orderedQty: 10,
        qty: 10,
        unit: 'BOX',
        rate: 1000,
        discountPct: 0,
        gstRate: 18,
        preClosedQty: 0,
        grossAmount: 10000,
        discountAmount: 0,
        taxableValue: 10000,
        cgstAmount: 900,
        sgstAmount: 900,
        igstAmount: 0,
        taxAmount: 1800,
        lineTotal: 11800,
        fulfilledQty: 0,
        pendingQty: 10,
      },
    ],
    taxableSubtotal: 10000,
    cgstTotal: 900,
    sgstTotal: 900,
    igstTotal: 0,
    taxTotal: 1800,
    roundOff: 0,
    totalAmount: 11800,
    narration: '',
    entries: [],
    createdBy: 'Owner',
    createdRole: 'Owner',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  });

  const soPending = computeOrderFulfillmentStatus(
    makeOrder({
      id: 'SO_PEND',
      voucherNo: 'SO/26-27/0001',
      partyLedgerName: 'Morbi Ceramic Co.',
      expectedDeliveryDate: '2026-09-25',
    }),
    [],
    today
  );
  const soOverdue = computeOrderFulfillmentStatus(
    makeOrder({
      id: 'SO_OVER',
      voucherNo: 'SO/26-27/0002',
      partyLedgerName: 'Surat Diamond Tools',
      expectedDeliveryDate: '2026-09-10',
    }),
    [],
    today
  );
  const poClosed = computeOrderFulfillmentStatus(
    makeOrder({
      id: 'PO_CLOSED',
      orderType: 'PURCHASE_ORDER',
      voucherNo: 'PO/26-27/0001',
      partyLedgerName: '=SUM(A1:A5) Malicious Vendor',
      expectedDeliveryDate: '2026-09-12',
      orderStatus: 'PRE_CLOSED',
      lines: [
        {
          id: 'PL_1',
          itemId: 'ITM_1',
          itemName: 'Raw Glaze Powder',
          hsnSac: '32072010',
          godownId: 'GDN_MAIN',
          godownName: 'Main Location',
          dueDate: '2026-09-12',
          enableQuantity: true,
          enableGst: true,
          orderedQty: 5,
          qty: 5,
          unit: 'PCS',
          rate: 800,
          discountPct: 0,
          gstRate: 18,
          preClosedQty: 5,
          grossAmount: 4000,
          discountAmount: 0,
          taxableValue: 4000,
          cgstAmount: 360,
          sgstAmount: 360,
          igstAmount: 0,
          taxAmount: 720,
          lineTotal: 4720,
          fulfilledQty: 0,
          pendingQty: 0,
        },
      ],
    }),
    [],
    today
  );

  const list = [soPending, soOverdue, poClosed];

  assert.equal(filterOrdersForRegister(list, { statusFilter: 'ALL' }).length, 3);
  assert.equal(filterOrdersForRegister(list, { statusFilter: 'SALES_ORDERS' }).length, 2);
  assert.equal(filterOrdersForRegister(list, { statusFilter: 'PURCHASE_ORDERS' }).length, 1);
  assert.equal(filterOrdersForRegister(list, { statusFilter: 'PENDING_BACKORDER' }).length, 2);
  assert.equal(filterOrdersForRegister(list, { statusFilter: 'OVERDUE_DELIVERY' }).length, 1);
  assert.equal(filterOrdersForRegister(list, { statusFilter: 'FULFILLED_PRECLOSED' }).length, 1);

  // Fuzzy search
  const fuzzy = filterOrdersForRegister(list, { searchQuery: 'srtdmd' });
  assert.equal(fuzzy.length, 1);
  assert.equal(fuzzy[0].order.id, 'SO_OVER');

  // KPI summary
  const summary = computeOrderRegisterSummary(list);
  assert.equal(summary.totalOrders, 3);
  assert.equal(summary.pendingBackorderCount, 2);
  assert.equal(summary.overdueDeliveryCount, 1);
  assert.equal(summary.fulfilledPreClosedCount, 1);
  assert.equal(summary.openSalesBackorderValue, 20000);

  // Rule 91 CSV formula-injection neutralization
  const csv = exportOrdersRegisterToCsv(list);
  assert.ok(csv.includes("'=SUM(A1:A5) Malicious Vendor"));

  // XSS-safe Pure HTML Renderers
  const draft = createInitialOrderDraft('SALES_ORDER', '2026-09-15', 'SO/26-27/0010');
  draft.partyLedgerName = '<img src=x onerror=alert(1)> Patel Steel';
  draft.lines[0].itemName = 'TMT Bar 12mm';
  draft.lines[0].orderedQty = 5;
  draft.lines[0].rate = 1000;

  const calc = calculateOrderTotals(draft, { companyStateCode: '24' });
  const screenHtml = renderOrderScreenHtml({
    draft,
    calc,
    activeRowIndex: 0,
    activeItemReservation: {
      companyId: 'CMP_62001',
      itemId: 'ITM_1',
      godownId: null,
      physicalStock: 50,
      reservedSalesOrderQty: 12,
      incomingPurchaseOrderQty: 20,
      netAvailableStock: 58,
      openSalesOrderCount: 2,
      openPurchaseOrderCount: 1,
    },
    isAlteration: false,
  });
  assert.equal(screenHtml.includes('<img src=x onerror=alert(1)>'), false);
  assert.ok(screenHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(screenHtml.includes('Order Book Mode (No Financial Posting)'));
  assert.ok(screenHtml.includes('Net Available Stock: 58'));

  const regHtml = renderPendingOrdersRegisterHtml({
    summary,
    filter: { statusFilter: 'ALL', searchQuery: '' },
    visibleCount: 3,
    selectedRow: soOverdue,
  });
  assert.ok(regHtml.includes('Pending Sales &amp; Purchase Orders Register'));
  assert.ok(regHtml.includes('Pre-Close / Short-Close'));
  assert.ok(regHtml.includes('Bill Pending (F8 Sales)'));
});
