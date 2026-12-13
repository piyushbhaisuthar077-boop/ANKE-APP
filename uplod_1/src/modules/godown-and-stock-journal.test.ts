import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Stub CSS imports in Node 22 ESM/tsx test environment
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default "";' };
      }
      return nextLoad(url, context);
    },
  });
}

import { AnkeVaultEngine, AnkeMastersFile } from '../core/anke-vault-engine';
import { AnkeAccountingEngine } from '../core/anke-accounting-engine';

const {
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  clearCompanyFeatureConfigCache,
  saveCompanyFeatureConfig,
} = await import('./company-features-f11');
const {
  clearSecurityConfigCache,
  saveCompanySecurityConfig,
  setActiveCompanyRole,
} = await import('./security-roles-and-lock');
const {
  loadTamperProofEditLog,
  verifyEditLogHashChain,
} = await import('./governance-maker-checker-and-editlog');
const {
  createEmptyStockItemDraft,
  saveStockItemMaster,
} = await import('./inventory-item-master');

const {
  DEFAULT_MAIN_GODOWN_ID,
  DEFAULT_MAIN_GODOWN_NAME,
  applyInterGodownTransferSync,
  computePhysicalStockVariance,
  createEmptyGodownDraft,
  createEmptyPhysicalStockDraft,
  createEmptyPhysicalStockLine,
  createEmptyStockJournalDraft,
  createEmptyStockJournalLine,
  deleteGodownMaster,
  ensureDefaultMainLocationGodown,
  getItemGodownStock,
  registerInventoryVoucherGlobalShortcuts,
  renderGodownMasterFormHtml,
  renderPhysicalStockScreenHtml,
  renderStockJournalScreenHtml,
  saveGodownMaster,
  savePhysicalStockVoucher,
  saveStockJournalVoucher,
} = await import('./godown-and-stock-journal');

test('Multi-Godown Master: auto-seeds Main Location in masters.anke, enforces F11 gate, hierarchy & Rule 11 deletion guard', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89201';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  clearSecurityConfigCache(companyId);

  // 1. Default Main Location auto-seeded into encrypted masters.anke
  const seeded = await ensureDefaultMainLocationGodown(companyId, { vault, skipCloudSync: true });
  assert.equal(seeded.mainGodown.id, DEFAULT_MAIN_GODOWN_ID);
  assert.equal(seeded.mainGodown.name, DEFAULT_MAIN_GODOWN_NAME);
  const rawMasters = await vault.loadVaultPartition<AnkeMastersFile>(companyId, 'masters');
  assert.ok(Array.isArray(rawMasters?.godowns));
  assert.equal((rawMasters?.godowns as Array<Record<string, unknown>>).length, 1);

  // 2. Creating additional godown is blocked when F11 enableMultiGodown is false
  await saveCompanyFeatureConfig(
    companyId,
    { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableMultiGodown: false },
    { vault, skipCloudSync: true }
  );
  const blockedF11 = await saveGodownMaster(
    companyId,
    createEmptyGodownDraft({ name: 'Surat GIDC Depot', siteCode: 'SRT-01' }),
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(blockedF11.success, false);

  // 3. Enable Multi-Godown in F11 and create hierarchical Warehouse + Sub-Site
  await saveCompanyFeatureConfig(
    companyId,
    { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableMultiGodown: true },
    { vault, skipCloudSync: true }
  );

  const hubRes = await saveGodownMaster(
    companyId,
    createEmptyGodownDraft({
      name: 'Gujarat Regional Hub',
      siteCode: 'GJ-HUB',
      address: 'Naroda GIDC, Ahmedabad',
      allowStorageOfMaterials: true,
    }),
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(hubRes.success, true);
  assert.ok(hubRes.godown);

  const siteRes = await saveGodownMaster(
    companyId,
    createEmptyGodownDraft({
      name: 'Surat Ring Road Site',
      parentGodownId: hubRes.godown.id,
      siteCode: 'SRT-SITE',
      address: 'Ring Road, Surat',
      allowStorageOfMaterials: true,
    }),
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(siteRes.success, true);
  assert.equal(siteRes.godown?.parentGodownId, hubRes.godown.id);
  assert.equal(siteRes.godown?.parentGodownName, 'Gujarat Regional Hub');

  // Circular hierarchy guard
  const circular = await saveGodownMaster(
    companyId,
    {
      id: hubRes.godown.id,
      name: hubRes.godown.name,
      alias: '',
      parentGodownId: siteRes.godown!.id,
      address: hubRes.godown.address,
      siteCode: hubRes.godown.siteCode,
      allowStorageOfMaterials: true,
    },
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(circular.success, false);

  // Default Main Location cannot be deleted
  const delMain = await deleteGodownMaster(companyId, DEFAULT_MAIN_GODOWN_ID, {
    vault,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(delMain.success, false);

  // Parent godown with child sub-godown cannot be deleted
  const delParent = await deleteGodownMaster(companyId, hubRes.godown.id, {
    vault,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(delParent.success, false);

  // Assign opening stock to Surat Site -> Rule 11 blocks deletion
  const itemSave = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Copper Cable 2.5mm',
      sku: 'COP-25MM',
      hsn: '85444999',
      standardCostRate: 450,
      openingGodownAllocations: [
        {
          godownId: siteRes.godown!.id,
          godownName: siteRes.godown!.name,
          qty: 20,
          rate: 450,
          value: 9000,
        },
      ],
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(itemSave.success, true);

  const delUsed = await deleteGodownMaster(companyId, siteRes.godown!.id, {
    vault,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(delUsed.success, false);
  assert.ok((delUsed.blockedReferenceCount ?? 0) >= 1);

  // Unused godown deletes cleanly
  const tempRes = await saveGodownMaster(
    companyId,
    createEmptyGodownDraft({ name: 'Temporary Yard', siteCode: 'TMP-99' }),
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(tempRes.success, true);
  const delTemp = await deleteGodownMaster(companyId, tempRes.godown!.id, {
    vault,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(delTemp.success, true);
});

test('Alt+F7 Stock Journal: Inter-Godown Transfer Mode, Wastage Adjustment, Negative Warning, Date Lock & Maker-Checker', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89202';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  clearSecurityConfigCache(companyId);

  await saveCompanyFeatureConfig(
    companyId,
    {
      ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
      enableMultiGodown: true,
      enableMakerChecker: true,
    },
    { vault, skipCloudSync: true }
  );

  await saveCompanySecurityConfig(
    companyId,
    { booksLockDate: '2026-04-30' },
    { vault, skipCloudSync: true }
  );

  const destGdn = await saveGodownMaster(
    companyId,
    createEmptyGodownDraft({ name: 'Vadodara Depot', siteCode: 'BRC-01' }),
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(destGdn.success, true);

  const itemRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'PVC Conduit Pipe 25mm',
      sku: 'PVC-25',
      hsn: '39172390',
      standardCostRate: 120.5,
      openingGodownAllocations: [
        {
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          qty: 100,
          rate: 120.5,
          value: 12050,
        },
      ],
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(itemRes.success, true);
  const item = itemRes.item!;

  // 1. Date Lock blocks locked period entry (Rule 32)
  const lockedAttempt = await saveStockJournalVoucher(
    companyId,
    createEmptyStockJournalDraft({
      date: '2026-04-15',
      mode: 'TRANSFER',
      destinationGodownId: destGdn.godown!.id,
      destinationGodownName: destGdn.godown!.name,
      sourceLines: [
        createEmptyStockJournalLine({
          itemId: item.id,
          itemName: item.name,
          unitSymbol: item.unitSymbol,
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          qty: 10,
          rate: 120.5,
        }),
      ],
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(lockedAttempt.success, false);
  assert.equal(lockedAttempt.requiresOwnerPinOverride, true);

  // 2. [T] Inter-Godown Transfer Mode auto-copies Source -> Destination cleanly (zero net stock distortion)
  const transferDraft = applyInterGodownTransferSync(
    createEmptyStockJournalDraft({
      date: '2026-05-10',
      mode: 'TRANSFER',
      destinationGodownId: destGdn.godown!.id,
      destinationGodownName: destGdn.godown!.name,
      sourceLines: [
        createEmptyStockJournalLine({
          itemId: item.id,
          itemName: item.name,
          unitSymbol: item.unitSymbol,
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          qty: 35,
          rate: 120.5,
        }),
      ],
      narration: 'Transfer slip #TR-401',
    }),
    { id: destGdn.godown!.id, name: destGdn.godown!.name }
  );

  assert.equal(transferDraft.destinationLines.length, 1);
  assert.equal(transferDraft.destinationLines[0].godownId, destGdn.godown!.id);
  assert.equal(transferDraft.destinationLines[0].qty, 35);
  assert.equal(transferDraft.destinationLines[0].rate, 120.5);

  const savedTransfer = await saveStockJournalVoucher(companyId, transferDraft, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(savedTransfer.success, true);
  assert.ok(savedTransfer.voucher?.voucherNo.startsWith('SJ/'));
  assert.equal(savedTransfer.voucher?.netVarianceQty, 0);
  assert.equal(savedTransfer.voucher?.netVarianceValue, 0);
  assert.equal(savedTransfer.shortageWarnings?.length, 0);

  // Verify live godown stock: Main Location = 65, Vadodara = 35, Total = 100 (₹12,050.00)
  const mainBal = await getItemGodownStock(companyId, item.id, DEFAULT_MAIN_GODOWN_ID, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  const brcBal = await getItemGodownStock(companyId, item.id, destGdn.godown!.id, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  const totalBal = await getItemGodownStock(companyId, item.id, undefined, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  assert.equal(mainBal.quantity, 65);
  assert.equal(mainBal.value, 7832.5);
  assert.equal(brcBal.quantity, 35);
  assert.equal(brcBal.value, 4217.5);
  assert.equal(totalBal.quantity, 100);
  assert.equal(totalBal.value, 12050);

  // 3. Unbalanced Wastage / Damage Adjustment exceeding Vadodara stock triggers non-blocking shortage warning
  const wastageRes = await saveStockJournalVoucher(
    companyId,
    createEmptyStockJournalDraft({
      date: '2026-05-12',
      mode: 'CONSUMPTION_PRODUCTION',
      sourceLines: [
        createEmptyStockJournalLine({
          itemId: item.id,
          itemName: item.name,
          unitSymbol: item.unitSymbol,
          godownId: destGdn.godown!.id,
          godownName: destGdn.godown!.name,
          qty: 40, // Available is 35 -> 5 short
          rate: 120.5,
        }),
      ],
      destinationLines: [],
      narration: 'Transit breakage write-off',
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(wastageRes.success, true);
  assert.equal(wastageRes.shortageWarnings?.length, 1);
  assert.equal(wastageRes.shortageWarnings?.[0].shortfallQty, 5);
  assert.equal(wastageRes.voucher?.netVarianceQty, -40);

  // 4. Non-Owner Maker-Checker creates PENDING_APPROVAL (excluded from live stock until approved)
  const pendingSj = await saveStockJournalVoucher(
    companyId,
    createEmptyStockJournalDraft({
      date: '2026-05-15',
      mode: 'CONSUMPTION_PRODUCTION',
      sourceLines: [
        createEmptyStockJournalLine({
          itemId: item.id,
          itemName: item.name,
          unitSymbol: item.unitSymbol,
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          qty: 10,
          rate: 120.5,
        }),
      ],
      destinationLines: [],
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'SeniorOperator' }
  );
  assert.equal(pendingSj.success, true);
  assert.equal(pendingSj.voucher?.approvalStatus, 'PENDING_APPROVAL');

  const mainAfterPending = await getItemGodownStock(companyId, item.id, DEFAULT_MAIN_GODOWN_ID, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  assert.equal(mainAfterPending.quantity, 65);

  // Verify edit_log.anke hash-chain integrity
  const logs = await loadTamperProofEditLog(companyId, { vault });
  const chainCheck = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chainCheck.valid, true);
  assert.ok(logs.some((l) => l.entityType === 'STOCK_JOURNAL'));
});

test('Alt+F10 Physical Stock Verification: exact variance math, valuation impact & chronological reconciliation', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89203';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  clearSecurityConfigCache(companyId);

  // Pure variance calculation checks
  const shortage = computePhysicalStockVariance(50, 44.5, 210.25);
  assert.equal(shortage.varianceQty, -5.5);
  assert.equal(shortage.varianceType, 'SHORTAGE');
  assert.equal(shortage.bookValue, 10512.5);
  assert.equal(shortage.physicalValue, 9356.13);
  assert.equal(shortage.varianceValue, -1156.37);

  const surplus = computePhysicalStockVariance(20, 23, 100);
  assert.equal(surplus.varianceQty, 3);
  assert.equal(surplus.varianceType, 'SURPLUS');
  assert.equal(surplus.varianceValue, 300);

  const matched = computePhysicalStockVariance(15, 15, 99.99);
  assert.equal(matched.varianceQty, 0);
  assert.equal(matched.varianceType, 'MATCHED');
  assert.equal(matched.varianceValue, 0);

  // End-to-end vault reconciliation
  const itemRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Brass Valve 1-Inch',
      sku: 'BRV-01',
      hsn: '84818030',
      standardCostRate: 350,
      openingQty: 80,
      openingRate: 350,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(itemRes.success, true);
  const item = itemRes.item!;

  const physRes = await savePhysicalStockVoucher(
    companyId,
    createEmptyPhysicalStockDraft({
      date: '2026-06-30',
      defaultGodownId: DEFAULT_MAIN_GODOWN_ID,
      defaultGodownName: DEFAULT_MAIN_GODOWN_NAME,
      verificationLines: [
        createEmptyPhysicalStockLine({
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          itemId: item.id,
          itemName: item.name,
          unitSymbol: item.unitSymbol,
          physicalCountedQty: 74,
        }),
      ],
      narration: 'Q1 Physical Inventory Audit',
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );

  assert.equal(physRes.success, true);
  assert.ok(physRes.voucher?.voucherNo.startsWith('PS/'));
  assert.equal(physRes.voucher?.totalBookQty, 80);
  assert.equal(physRes.voucher?.totalPhysicalQty, 74);
  assert.equal(physRes.voucher?.netVarianceQty, -6);
  assert.equal(physRes.voucher?.netVarianceValue, -2100);

  // Before verification date -> original book stock 80; On/After verification date -> reconciled 74
  const beforeStock = await getItemGodownStock(companyId, item.id, DEFAULT_MAIN_GODOWN_ID, '2026-06-29', {
    vault,
    accountingEngine: engine,
  });
  const afterStock = await getItemGodownStock(companyId, item.id, DEFAULT_MAIN_GODOWN_ID, '2026-06-30', {
    vault,
    accountingEngine: engine,
  });
  assert.equal(beforeStock.quantity, 80);
  assert.equal(beforeStock.value, 28000);
  assert.equal(afterStock.quantity, 74);
  assert.equal(afterStock.value, 25900);

  // Audit log recorded & hash chain verified
  const logs = await loadTamperProofEditLog(companyId, { vault });
  const chainCheck = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chainCheck.valid, true);
  assert.ok(logs.some((l) => l.entityType === 'PHYSICAL_STOCK' && l.entityId === physRes.voucher?.id));
});

test('Global Alt+F7 / Alt+F10 Shortcuts & XSS-Safe Matte Ivory HTML Renderers', () => {
  // 1. Global Alt+F7 & Alt+F10 registration
  const listeners = new Map<string, Array<(ev: Event) => void>>();
  const fakeTarget = {
    addEventListener(type: string, fn: (ev: Event) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: (ev: Event) => void) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((f) => f !== fn)
      );
    },
    dispatchEvent(ev: Event) {
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
      return true;
    },
  } as unknown as EventTarget;

  let sjCount = 0;
  let psCount = 0;
  const detach = registerInventoryVoucherGlobalShortcuts(
    {
      onOpenStockJournal: () => {
        sjCount += 1;
      },
      onOpenPhysicalStock: () => {
        psCount += 1;
      },
    },
    fakeTarget
  );

  const mkKey = (key: string) =>
    ({
      type: 'keydown',
      key,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      preventDefault() {},
      stopPropagation() {},
    }) as unknown as Event;

  fakeTarget.dispatchEvent(mkKey('F7'));
  fakeTarget.dispatchEvent(mkKey('F10'));
  assert.equal(sjCount, 1);
  assert.equal(psCount, 1);
  detach();
  fakeTarget.dispatchEvent(mkKey('F7'));
  assert.equal(sjCount, 1);

  // 2. XSS escaping in all 3 renderers
  const xss = '<script>alert("xss")</script>';
  const gdnHtml = renderGodownMasterFormHtml({
    draft: createEmptyGodownDraft({ name: xss, address: xss }),
    godowns: [],
    multiGodownEnabled: false,
    isAlteration: false,
  });
  assert.ok(!gdnHtml.includes('<script>'));
  assert.ok(gdnHtml.includes('Multi-Godown is currently disabled'));

  const sjDraft = createEmptyStockJournalDraft({
    voucherNo: 'SJ/26-27/0001',
    narration: xss,
    sourceLines: [
      createEmptyStockJournalLine({
        itemId: 'i1',
        itemName: xss,
        qty: 10,
        rate: 50,
        availableQtyHint: 4,
        exceedsAvailableStock: true,
      }),
    ],
  });
  const sjHtml = renderStockJournalScreenHtml({
    draft: sjDraft,
    summary: {
      totalOutwardQty: 10,
      totalOutwardValue: 500,
      totalInwardQty: 0,
      totalInwardValue: 0,
      netVarianceQty: -10,
      netVarianceValue: -500,
      isBalancedTransfer: false,
      shortageWarnings: [
        {
          lineId: sjDraft.sourceLines[0].id,
          itemId: 'i1',
          itemName: xss,
          godownId: DEFAULT_MAIN_GODOWN_ID,
          godownName: DEFAULT_MAIN_GODOWN_NAME,
          requestedQty: 10,
          availableQty: 4,
          shortfallQty: 6,
          message: `Shortage on ${xss}`,
        },
      ],
    },
    isAlteration: false,
  });
  assert.ok(!sjHtml.includes('<script>'));
  assert.ok(sjHtml.includes('[T] Inter-Godown Transfer Mode'));
  assert.ok(sjHtml.includes('Source / Consumption (Outward)'));
  assert.ok(sjHtml.includes('Destination / Production (Inward)'));

  const psHtml = renderPhysicalStockScreenHtml({
    draft: createEmptyPhysicalStockDraft({
      voucherNo: 'PS/26-27/0001',
      narration: xss,
      verificationLines: [
        createEmptyPhysicalStockLine({
          itemId: 'i1',
          itemName: xss,
          bookQty: 25,
          physicalCountedQty: 22,
          unitRate: 100,
        }),
      ],
    }),
    isAlteration: false,
  });
  assert.ok(!psHtml.includes('<script>'));
  assert.ok(psHtml.includes('Book Stock Qty'));
  assert.ok(psHtml.includes('Physical Counted Qty'));
  assert.ok(psHtml.includes('Shortage -3'));
});
