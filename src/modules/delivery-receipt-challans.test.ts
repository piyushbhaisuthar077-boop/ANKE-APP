/**
 * ANKE CLOUD OS — ALT+F8: DELIVERY NOTE, ALT+F9: RECEIPT NOTE, REJECTION IN/OUT
 * & PENDING CHALLANS CONSOLIDATION TEST SUITE
 * Verifies Rules 12, 13, 15, 17, 18, 19, 28, 32, 33, 39, 40, 46, 47, 62, 67, 91, 99, and 100.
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

test('1. Delivery Note & Receipt Note (CHALLAN_STOCK_ONLY): Rule 28 numbering, Rule 32 lock date, encrypted vault, immediate stock & order update, zero ledger impact', async () => {
  const {
    createInitialChallanDraft,
    saveChallanOrRejectionVoucher,
    loadChallansForFy,
  } = await import('./delivery-receipt-challans');
  const { createInitialOrderDraft, saveOrderVoucher, loadOrdersForFy } = await import(
    './sales-purchase-orders'
  );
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
  const companyId = 'CMP_63001';
  const key = 'AnkeChallanSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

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
      name: 'Bhavnagar Marine Spares',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 15000,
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
      name: 'Thane Industrial Fasteners',
      groupId: 'GRP_SUNDRY_CREDITORS',
      openingBalance: 8000,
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
      name: 'SS316 Hex Bolt M16',
      sku: 'SS316-M16',
      hsn: '73181500',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 100,
      purchaseRate: 70,
      openingQty: 100,
      openingRate: 70,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  const bolt = itemRes.item!;

  // Rule 32 Lock Date block check for SeniorOperator on locked date 2026-04-20
  const lockedDn = createInitialChallanDraft('DELIVERY_NOTE', '2026-04-20', '', {
    placeOfSupplyCode: '24',
  });
  lockedDn.partyLedgerId = custRes.ledger!.id;
  lockedDn.partyLedgerName = custRes.ledger!.name;
  lockedDn.lines[0].itemId = bolt.id;
  lockedDn.lines[0].itemName = bolt.name;
  lockedDn.lines[0].qty = 5;
  lockedDn.lines[0].rate = 100;

  const lockBlocked = await saveChallanOrRejectionVoucher(companyId, lockedDn, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'SeniorOperator',
    silentToast: true,
  });
  assert.equal(lockBlocked.success, false);
  assert.equal(lockBlocked.lockBlocked, true);

  // Create a Sales Order for 40 NOS
  const soDraft = createInitialOrderDraft('SALES_ORDER', '2026-06-01', '', {
    placeOfSupplyCode: '24',
  });
  soDraft.partyLedgerId = custRes.ledger!.id;
  soDraft.partyLedgerName = custRes.ledger!.name;
  soDraft.lines = [
    {
      id: 'sol_bolt_1',
      itemId: bolt.id,
      itemName: bolt.name,
      hsnSac: bolt.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-06-15',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 40,
      unit: 'NOS',
      rate: 100,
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
    silentToast: true,
  });
  assert.equal(savedSo.success, true, savedSo.error);

  // Dispatch 25 NOS via Alt+F8 Delivery Note linked to the Sales Order
  const dnDraft = createInitialChallanDraft('DELIVERY_NOTE', '2026-06-03', '', {
    placeOfSupplyCode: '24',
  });
  dnDraft.partyLedgerId = custRes.ledger!.id;
  dnDraft.partyLedgerName = custRes.ledger!.name;
  dnDraft.partyGstin = custRes.ledger!.gstin || '';
  dnDraft.sourceOrderId = savedSo.order!.id;
  dnDraft.sourceOrderNo = savedSo.order!.voucherNo;
  dnDraft.transporterName = 'VRL Surface Express';
  dnDraft.vehicleNo = 'GJ04BW9912';
  dnDraft.lrBiltyNo = 'LR-2026-771';
  dnDraft.lines = [
    {
      id: 'dn_ln_1',
      itemId: bolt.id,
      itemName: bolt.name,
      hsnSac: bolt.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'B-2606-A',
      enableQuantity: true,
      enableGst: true,
      qty: 25,
      unit: 'NOS',
      rate: 100,
      discountPct: 0,
      gstRate: 18,
      sourceOrderLineId: 'sol_bolt_1',
    },
  ];
  const savedDn = await saveChallanOrRejectionVoucher(companyId, dnDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedDn.success, true, savedDn.error);
  assert.equal(savedDn.challan!.impactMode, 'CHALLAN_STOCK_ONLY');
  assert.equal(savedDn.challan!.affectsAccounts, false);
  assert.equal(savedDn.challan!.affectsStock, true);
  assert.deepEqual(savedDn.challan!.entries, []);
  assert.ok(savedDn.challan!.voucherNo.startsWith('DC/'));

  // Receive 15 NOS via Alt+F9 Receipt Note from vendor
  const rnDraft = createInitialChallanDraft('RECEIPT_NOTE', '2026-06-04', '', {
    placeOfSupplyCode: '27',
  });
  rnDraft.partyLedgerId = vendorRes.ledger!.id;
  rnDraft.partyLedgerName = vendorRes.ledger!.name;
  rnDraft.partyGstin = vendorRes.ledger!.gstin || '';
  rnDraft.transporterName = 'Gati KWE';
  rnDraft.vehicleNo = 'MH04CD1122';
  rnDraft.lrBiltyNo = 'LR-MUM-442';
  rnDraft.lines = [
    {
      id: 'rn_ln_1',
      itemId: bolt.id,
      itemName: bolt.name,
      hsnSac: bolt.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'B-2606-B',
      enableQuantity: true,
      enableGst: true,
      qty: 15,
      unit: 'NOS',
      rate: 70,
      discountPct: 0,
      gstRate: 18,
    },
  ];
  const savedRn = await saveChallanOrRejectionVoucher(companyId, rnDraft, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    companyStateCode: '24',
    silentToast: true,
  });
  assert.equal(savedRn.success, true, savedRn.error);
  assert.ok(savedRn.challan!.voucherNo.startsWith('RN/'));

  // Verify encrypted vault hides plain-text party, vehicle & LR details
  const rawCiphertext = await (await vault.exportFullCompanyVault(companyId, key)).text();
  assert.ok(rawCiphertext.length > 0);
  assert.equal(rawCiphertext.includes('Bhavnagar Marine Spares'), false);
  assert.equal(rawCiphertext.includes('GJ04BW9912'), false);
  assert.equal(rawCiphertext.includes('LR-2026-771'), false);

  // Verify IMMEDIATE stock update: 100 (opening) - 25 (Delivery Note) + 15 (Receipt Note) = 90
  const fyChallans = await loadChallansForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-06-05',
  });
  const { ledgers } = await loadAllLedgers(companyId, { vault, passphraseOrCompanyKey: key });
  const stockItems = await loadAllStockItems(companyId, { vault, passphraseOrCompanyKey: key });

  const stockMap = computeLiveStockBalances(stockItems, fyChallans.allVouchers);
  assert.equal(stockMap.get(bolt.id), 90);

  const engine = new AnkeAccountingEngine();
  engine.rebuildIndexes(
    {
      ledgers,
      stockItems: stockItems as unknown as AnkeEngineStockItemRecord[],
      vouchers: fyChallans.allVouchers,
    },
    companyId
  );
  assert.equal(engine.getStockClosingQty(bolt.id), 90);

  // Verify ZERO financial ledger balance change (Customer still 15000 Dr, Vendor still 8000 Cr)
  assert.equal(computeLivePartyBalance(custRes.ledger!, fyChallans.allVouchers).amount, 15000);
  assert.equal(engine.getLedgerClosingBalance(custRes.ledger!.id).amount, 15000);
  assert.equal(engine.getLedgerClosingBalance(vendorRes.ledger!.id).amount, 8000);

  // Verify linked Sales Order fulfillment updated automatically: ordered 40, fulfilled 25, pending 15
  const ordersReloaded = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-06-05',
  });
  const soRow = ordersReloaded.orders.find((o) => o.order.id === savedSo.order!.id)!;
  assert.equal(soRow.totalFulfilledQty, 25);
  assert.equal(soRow.totalPendingQty, 15);
  assert.equal(soRow.effectiveStatus, 'PARTIAL');
});

test('2. Rejection In/Out + Multi-Challan Consolidation into F8 Sales Invoice (zero double stock deduction, BILLED status & edit_log.anke)', async () => {
  const {
    createInitialChallanDraft,
    saveChallanOrRejectionVoucher,
    loadChallansForFy,
    consolidateChallansToInvoice,
  } = await import('./delivery-receipt-challans');
  const { createInitialOrderDraft, saveOrderVoucher, loadOrdersForFy } = await import(
    './sales-purchase-orders'
  );
  const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
  const { saveLedgerMaster, loadAllLedgers } = await import('./ledger-master');
  const {
    saveStockItemRecord,
    loadAllStockItems,
    computeLiveStockBalances,
    computeLivePartyBalance,
  } = await import('./sales-purchase-invoicing');
  const { loadTamperProofEditLog } = await import('./governance-maker-checker-and-editlog');

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_63002';
  const key = 'AnkeConsolidateSecret#2026';

  await initializeDefaultChartOfAccounts(companyId, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
  });

  const cust1 = await saveLedgerMaster(
    companyId,
    {
      name: 'Vadodara Petro Pumps',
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
  assert.equal(cust1.success, true);

  const cust2 = await saveLedgerMaster(
    companyId,
    {
      name: 'Surat Chemical Works',
      groupId: 'GRP_SUNDRY_DEBTORS',
      openingBalance: 0,
      openingType: 'Dr',
      gstRegistrationType: 'Regular',
      gstin: '24AABCU9603R1ZT',
      stateCode: '24',
      stateName: 'Gujarat',
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(cust2.success, true);

  const itemRes = await saveStockItemRecord(
    companyId,
    {
      name: 'Centrifugal Impeller 200mm',
      sku: 'IMP-200',
      hsn: '84139190',
      unit: 'NOS',
      enableQuantity: true,
      enableGst: true,
      gstRate: 18,
      saleRate: 1000,
      purchaseRate: 700,
      openingQty: 50,
      openingRate: 700,
    },
    { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
  );
  assert.equal(itemRes.success, true);
  const impeller = itemRes.item!;

  // Sales Order for 20 NOS to cust1
  const soDraft = createInitialOrderDraft('SALES_ORDER', '2026-07-01', '', {
    placeOfSupplyCode: '24',
  });
  soDraft.partyLedgerId = cust1.ledger!.id;
  soDraft.partyLedgerName = cust1.ledger!.name;
  soDraft.lines = [
    {
      id: 'sol_imp_1',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      dueDate: '2026-07-20',
      enableQuantity: true,
      enableGst: true,
      orderedQty: 20,
      unit: 'NOS',
      rate: 1000,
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
    silentToast: true,
  });
  assert.equal(savedSo.success, true);

  // Delivery Note #1: 10 NOS to cust1
  const dn1 = createInitialChallanDraft('DELIVERY_NOTE', '2026-07-02', '', {
    placeOfSupplyCode: '24',
  });
  dn1.partyLedgerId = cust1.ledger!.id;
  dn1.partyLedgerName = cust1.ledger!.name;
  dn1.partyGstin = cust1.ledger!.gstin || '';
  dn1.sourceOrderId = savedSo.order!.id;
  dn1.sourceOrderNo = savedSo.order!.voucherNo;
  dn1.lines = [
    {
      id: 'dn1_l1',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'LOT-01',
      enableQuantity: true,
      enableGst: true,
      qty: 10,
      unit: 'NOS',
      rate: 1000,
      discountPct: 0,
      gstRate: 18,
      sourceOrderLineId: 'sol_imp_1',
    },
  ];
  const savedDn1 = await saveChallanOrRejectionVoucher(companyId, dn1, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(savedDn1.success, true, savedDn1.error);

  // Delivery Note #2: 6 NOS to cust1
  const dn2 = createInitialChallanDraft('DELIVERY_NOTE', '2026-07-03', '', {
    placeOfSupplyCode: '24',
  });
  dn2.partyLedgerId = cust1.ledger!.id;
  dn2.partyLedgerName = cust1.ledger!.name;
  dn2.partyGstin = cust1.ledger!.gstin || '';
  dn2.sourceOrderId = savedSo.order!.id;
  dn2.sourceOrderNo = savedSo.order!.voucherNo;
  dn2.lines = [
    {
      id: 'dn2_l1',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'LOT-01',
      enableQuantity: true,
      enableGst: true,
      qty: 6,
      unit: 'NOS',
      rate: 1000,
      discountPct: 0,
      gstRate: 18,
      sourceOrderLineId: 'sol_imp_1',
    },
  ];
  const savedDn2 = await saveChallanOrRejectionVoucher(companyId, dn2, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(savedDn2.success, true, savedDn2.error);

  // Delivery Note #3: 2 NOS to cust2 (different party — must be rejected if mixed in consolidation)
  const dn3 = createInitialChallanDraft('DELIVERY_NOTE', '2026-07-03', '', {
    placeOfSupplyCode: '24',
  });
  dn3.partyLedgerId = cust2.ledger!.id;
  dn3.partyLedgerName = cust2.ledger!.name;
  dn3.lines = [
    {
      id: 'dn3_l1',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: '',
      enableQuantity: true,
      enableGst: true,
      qty: 2,
      unit: 'NOS',
      rate: 1000,
      discountPct: 0,
      gstRate: 18,
    },
  ];
  const savedDn3 = await saveChallanOrRejectionVoucher(companyId, dn3, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(savedDn3.success, true);

  // Over-rejection guard: trying to reject 12 NOS against DN #1 (only 10 NOS) MUST fail
  const overRej = createInitialChallanDraft('REJECTION_IN', '2026-07-04', '', {
    placeOfSupplyCode: '24',
  });
  overRej.partyLedgerId = cust1.ledger!.id;
  overRej.partyLedgerName = cust1.ledger!.name;
  overRej.originalChallanId = savedDn1.challan!.id;
  overRej.originalChallanNo = savedDn1.challan!.voucherNo;
  overRej.lines = [
    {
      id: 'rej_bad',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'LOT-01',
      enableQuantity: true,
      enableGst: true,
      qty: 12,
      unit: 'NOS',
      rate: 1000,
      discountPct: 0,
      gstRate: 18,
      originalChallanLineId: 'dn1_l1',
    },
  ];
  const overRejRes = await saveChallanOrRejectionVoucher(companyId, overRej, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(overRejRes.success, false);
  assert.match(overRejRes.error || '', /only 10 NOS remains unbilled/i);

  // Valid Rejection In: Customer returns 3 NOS from DN #1 (so DN #1 pending drops 10 -> 7)
  const validRej = createInitialChallanDraft('REJECTION_IN', '2026-07-04', '', {
    placeOfSupplyCode: '24',
  });
  validRej.partyLedgerId = cust1.ledger!.id;
  validRej.partyLedgerName = cust1.ledger!.name;
  validRej.originalChallanId = savedDn1.challan!.id;
  validRej.originalChallanNo = savedDn1.challan!.voucherNo;
  validRej.sourceOrderId = savedSo.order!.id;
  validRej.sourceOrderNo = savedSo.order!.voucherNo;
  validRej.rejectionReason = 'Transit scratch on housing';
  validRej.lines = [
    {
      id: 'rej_ok',
      itemId: impeller.id,
      itemName: impeller.name,
      hsnSac: impeller.hsn,
      godownId: 'GDN_MAIN',
      godownName: 'Main Location',
      batchNo: 'LOT-01',
      enableQuantity: true,
      enableGst: true,
      qty: 3,
      unit: 'NOS',
      rate: 1000,
      discountPct: 0,
      gstRate: 18,
      sourceOrderLineId: 'sol_imp_1',
      originalChallanLineId: 'dn1_l1',
    },
  ];
  const savedRej = await saveChallanOrRejectionVoucher(companyId, validRej, {
    vault,
    passphraseOrCompanyKey: key,
    skipCloudSync: true,
    role: 'Owner',
    silentToast: true,
  });
  assert.equal(savedRej.success, true, savedRej.error);
  assert.ok(savedRej.challan!.voucherNo.startsWith('RI/'));

  // Stock right now: 50 (opening) - 10 (DN1) - 6 (DN2) - 2 (DN3) + 3 (RI) = 35
  const preBillBundle = await loadChallansForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-05',
  });
  const stockItems = await loadAllStockItems(companyId, { vault, passphraseOrCompanyKey: key });
  assert.equal(computeLiveStockBalances(stockItems, preBillBundle.allVouchers).get(impeller.id), 35);

  // Verify DN #1 pendingBillableQty = 10 - 3 = 7, DN #2 = 6
  const dn1Row = preBillBundle.challans.find((c) => c.challan.id === savedDn1.challan!.id)!;
  assert.equal(dn1Row.totalChallanQty, 10);
  assert.equal(dn1Row.totalRejectedQty, 3);
  assert.equal(dn1Row.totalPendingBillableQty, 7);

  // Verify Sales Order fulfillment adjusted for Rejection In: 10 + 6 - 3 = 13 fulfilled, 7 pending
  const ordMid = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-05',
  });
  assert.equal(ordMid.orders[0].totalFulfilledQty, 13);
  assert.equal(ordMid.orders[0].totalPendingQty, 7);

  // Mixed-party consolidation MUST be blocked
  const mixedErr = await consolidateChallansToInvoice(
    companyId,
    [savedDn1.challan!.id, savedDn3.challan!.id],
    {
      vault,
      fyKey: '2026-27',
      targetDateIso: '2026-07-06',
      persistInvoiceDirectly: true,
      passphraseOrCompanyKey: key,
      skipCloudSync: true,
      role: 'Owner',
      silentToast: true,
    }
  );
  assert.equal(mixedErr.success, false);
  assert.match(mixedErr.error || '', /same Party/i);

  // Consolidate DN #1 (7 pending) + DN #2 (6 pending) = 13 NOS into ONE F8: Sales Tax Invoice!
  const consolidated = await consolidateChallansToInvoice(
    companyId,
    [savedDn1.challan!.id, savedDn2.challan!.id],
    {
      vault,
      fyKey: '2026-27',
      targetDateIso: '2026-07-06',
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
  assert.equal(consolidated.success, true, consolidated.error);
  assert.equal(consolidated.targetType, 'F8_SALES');
  assert.ok(consolidated.createdInvoice);
  // 13 NOS * ₹1,000 = ₹13,000 taxable + 18% GST (₹1,170 CGST + ₹1,170 SGST) = ₹15,340
  assert.equal(consolidated.createdInvoice!.taxableSubtotal, 13000);
  assert.equal(consolidated.createdInvoice!.cgstTotal, 1170);
  assert.equal(consolidated.createdInvoice!.sgstTotal, 1170);
  assert.equal(consolidated.createdInvoice!.totalAmount, 15340);
  assert.equal(consolidated.createdInvoice!.stockAlreadyMovedByChallan, true);
  assert.deepEqual(consolidated.billedChallanIds, [savedDn1.challan!.id, savedDn2.challan!.id]);

  // Verify POST-BILLING invariants:
  // 1. Stock MUST STILL BE 35 (zero double deduction!)
  const postBundle = await loadChallansForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-07',
  });
  assert.equal(computeLiveStockBalances(stockItems, postBundle.allVouchers).get(impeller.id), 35);

  const { ledgers } = await loadAllLedgers(companyId, { vault, passphraseOrCompanyKey: key });
  const engine = new AnkeAccountingEngine();
  engine.rebuildIndexes(
    {
      ledgers,
      stockItems: stockItems as unknown as AnkeEngineStockItemRecord[],
      vouchers: postBundle.allVouchers,
    },
    companyId
  );
  assert.equal(engine.getStockClosingQty(impeller.id), 35);

  // 2. Customer ledger balance NOW reflects ₹15,340 Dr!
  const custBal = computeLivePartyBalance(cust1.ledger!, postBundle.allVouchers);
  assert.equal(custBal.amount, 15340);
  assert.equal(custBal.side, 'Dr');
  assert.equal(engine.getLedgerClosingBalance(cust1.ledger!.id).amount, 15340);

  // 3. Both source Delivery Notes are marked BILLED with 0 pendingBillableQty
  const dn1Post = postBundle.challans.find((c) => c.challan.id === savedDn1.challan!.id)!;
  const dn2Post = postBundle.challans.find((c) => c.challan.id === savedDn2.challan!.id)!;
  assert.equal(dn1Post.effectiveStatus, 'BILLED');
  assert.equal(dn1Post.totalPendingBillableQty, 0);
  assert.equal(dn2Post.effectiveStatus, 'BILLED');
  assert.equal(dn2Post.totalPendingBillableQty, 0);
  assert.ok(dn1Post.linkedInvoiceNos.includes(consolidated.createdInvoice!.voucherNo));

  // 4. Sales Order fulfillment did NOT double-count the invoice (still 13 fulfilled, 7 pending)
  const ordPost = await loadOrdersForFy(companyId, '2026-27', {
    vault,
    passphraseOrCompanyKey: key,
    referenceTodayIso: '2026-07-07',
  });
  assert.equal(ordPost.orders[0].totalFulfilledQty, 13);
  assert.equal(ordPost.orders[0].totalPendingQty, 7);

  // 5. Audit trail in edit_log.anke recorded both challans marked BILLED
  const editLog = await loadTamperProofEditLog(companyId, {
    vault,
    passphraseOrCompanyKey: key,
  });
  assert.ok(
    editLog.some(
      (e) =>
        e.entityId === savedDn1.challan!.id &&
        (e.note || '').includes('Consolidated DELIVERY_NOTE') &&
        (e.note || '').includes('BILLED')
    )
  );
  assert.ok(
    editLog.some(
      (e) =>
        e.entityId === savedDn2.challan!.id &&
        (e.note || '').includes('Consolidated DELIVERY_NOTE') &&
        (e.note || '').includes('BILLED')
    )
  );
});

test('3. Pending Challans Register: Left-Overlay facets, fuzzy search, KPI summary, Rule 91 CSV neutralization & XSS-safe HTML renderers', async () => {
  const {
    computeChallanPendingStatus,
    computeChallanRegisterSummary,
    filterChallansForRegister,
    exportChallansRegisterToCsv,
    createInitialChallanDraft,
    calculateChallanTotals,
    renderChallanScreenHtml,
    renderPendingChallansRegisterHtml,
  } = await import('./delivery-receipt-challans');

  const makeChallan = (
    overrides: Partial<import('./delivery-receipt-challans').AnkePersistedChallanOrRejectionVoucher>
  ): import('./delivery-receipt-challans').AnkePersistedChallanOrRejectionVoucher => ({
    id: overrides.id || 'DN_1',
    voucherNo: overrides.voucherNo || 'DC/26-27/0001',
    voucherType: overrides.docType || 'DELIVERY_NOTE',
    type: overrides.docType || 'DELIVERY_NOTE',
    docType: overrides.docType || 'DELIVERY_NOTE',
    documentTitle:
      overrides.docType === 'RECEIPT_NOTE'
        ? 'RECEIPT NOTE'
        : overrides.docType === 'REJECTION_IN'
        ? 'REJECTION IN'
        : overrides.docType === 'REJECTION_OUT'
        ? 'REJECTION OUT'
        : 'DELIVERY NOTE',
    impactMode: 'CHALLAN_STOCK_ONLY',
    affectsAccounts: false,
    affectsStock: true,
    isOptional: false,
    voucherStatusTag: 'REGULAR',
    status: 'active',
    date: overrides.date || '2026-08-10',
    fyKey: '2026-27',
    partyLedgerId: overrides.partyLedgerId || 'P1',
    partyLedgerName: overrides.partyLedgerName || 'Rajkot Foundry',
    partyGstin: '24AAACC1206D1ZM',
    placeOfSupplyCode: '24',
    taxRegime: 'GST_INTRA',
    isInterState: false,
    challanStatus: overrides.challanStatus || 'UNBILLED',
    lines: overrides.lines || [
      {
        id: 'CL_1',
        itemId: 'ITM_1',
        itemName: 'Cast Iron Flanges',
        hsnSac: '73071190',
        godownId: 'GDN_MAIN',
        godownName: 'Main Location',
        batchNo: 'B1',
        enableQuantity: true,
        enableGst: true,
        qty: 10,
        unit: 'NOS',
        rate: 500,
        discountPct: 0,
        gstRate: 18,
        grossAmount: 5000,
        discountAmount: 0,
        taxableValue: 5000,
        cgstAmount: 450,
        sgstAmount: 450,
        igstAmount: 0,
        taxAmount: 900,
        lineTotal: 5900,
      },
    ],
    taxableSubtotal: 5000,
    cgstTotal: 450,
    sgstTotal: 450,
    igstTotal: 0,
    taxTotal: 900,
    roundOff: 0,
    totalAmount: 5900,
    narration: '',
    entries: [],
    createdBy: 'Owner',
    createdRole: 'Owner',
    createdAt: '2026-08-10T00:00:00.000Z',
    updatedAt: '2026-08-10T00:00:00.000Z',
    ...overrides,
  });

  const dnPending = computeChallanPendingStatus(
    makeChallan({
      id: 'DN_PEND',
      voucherNo: 'DC/26-27/0001',
      docType: 'DELIVERY_NOTE',
      partyLedgerName: 'Rajkot Foundry',
    }),
    []
  );
  const rnPending = computeChallanPendingStatus(
    makeChallan({
      id: 'RN_PEND',
      voucherNo: 'RN/26-27/0001',
      docType: 'RECEIPT_NOTE',
      partyLedgerName: 'Ahmedabad Alloy Supply',
    }),
    []
  );
  const rejRow = computeChallanPendingStatus(
    makeChallan({
      id: 'RI_1',
      voucherNo: 'RI/26-27/0001',
      docType: 'REJECTION_IN',
      partyLedgerName: '=HYPERLINK("http://evil") BadParty',
    }),
    []
  );
  const billedInvMock = {
    id: 'INV_99',
    voucherNo: 'INV/26-27/0099',
    voucherType: 'F8_SALES',
    type: 'SALES',
    status: 'active',
    date: '2026-08-12',
    sourceChallanIds: ['DN_DONE'],
    lines: [{ id: 'il1', itemId: 'ITM_1', itemName: 'Cast Iron Flanges', qty: 10, sourceChallanId: 'DN_DONE', sourceChallanLineId: 'CL_1' }],
  };
  const dnBilled = computeChallanPendingStatus(
    makeChallan({
      id: 'DN_DONE',
      voucherNo: 'DC/26-27/0002',
      docType: 'DELIVERY_NOTE',
      challanStatus: 'BILLED',
      partyLedgerName: 'Jamnagar Valves',
    }),
    [billedInvMock]
  );

  const list = [dnPending, rnPending, rejRow, dnBilled];

  assert.equal(filterChallansForRegister(list, { statusFilter: 'ALL' }).length, 4);
  assert.equal(filterChallansForRegister(list, { statusFilter: 'DELIVERY_PENDING' }).length, 1);
  assert.equal(filterChallansForRegister(list, { statusFilter: 'RECEIPT_PENDING' }).length, 1);
  assert.equal(filterChallansForRegister(list, { statusFilter: 'REJECTIONS' }).length, 1);
  assert.equal(filterChallansForRegister(list, { statusFilter: 'FULLY_BILLED' }).length, 1);

  // Fuzzy search match
  const fuzzy = filterChallansForRegister(list, { searchQuery: 'ahmdaly' });
  assert.equal(fuzzy.length, 1);
  assert.equal(fuzzy[0].challan.id, 'RN_PEND');

  // KPI summary
  const summary = computeChallanRegisterSummary(list);
  assert.equal(summary.totalCount, 4);
  assert.equal(summary.deliveryPendingCount, 1);
  assert.equal(summary.receiptPendingCount, 1);
  assert.equal(summary.rejectionsCount, 1);
  assert.equal(summary.fullyBilledCount, 1);
  assert.equal(summary.salesBillsPendingValue, 5000);
  assert.equal(summary.purchaseBillsPendingValue, 5000);

  // Rule 91 CSV formula-injection neutralization
  const csv = exportChallansRegisterToCsv(list);
  assert.ok(csv.includes("'=HYPERLINK("));

  // XSS-safe Pure HTML Renderers
  const draft = createInitialChallanDraft('DELIVERY_NOTE', '2026-08-15', 'DC/26-27/0010');
  draft.partyLedgerName = '<script>alert("xss")</script> Patel Pumps';
  draft.transporterName = 'BlueDart Surface';
  draft.vehicleNo = 'GJ03XX1234';
  draft.lrBiltyNo = 'LR-100';
  draft.lines[0].itemName = 'Impeller Shaft';
  draft.lines[0].qty = 4;
  draft.lines[0].rate = 1000;

  const calc = calculateChallanTotals(draft, { companyStateCode: '24' });
  const screenHtml = renderChallanScreenHtml({
    draft,
    calc,
    activeRowIndex: 0,
    isAlteration: false,
  });
  assert.equal(screenHtml.includes('<script>alert("xss")</script>'), false);
  assert.ok(screenHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(screenHtml.includes('Stock Outward (-Qty Immediate · Ledger Unbilled)'));
  assert.ok(screenHtml.includes('LR / Bilty No.'));

  const regHtml = renderPendingChallansRegisterHtml({
    summary,
    filter: { statusFilter: 'ALL', searchQuery: '' },
    visibleCount: 4,
    selectedRows: [dnPending],
    activeRow: dnPending,
  });
  assert.ok(regHtml.includes('Pending Challans &amp; Bills-Pending Register'));
  assert.ok(regHtml.includes('Consolidate into F8: Sales (1)'));
});
