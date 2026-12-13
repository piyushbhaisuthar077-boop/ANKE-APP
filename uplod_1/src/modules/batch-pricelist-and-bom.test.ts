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

import {
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeMastersFile,
  AnkeVaultEngine,
} from '../core/anke-vault-engine';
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
  getItemGodownStock,
} = await import('./godown-and-stock-journal');

const {
  calculateManufacturingCost,
  createEmptyManufacturingDraft,
  explodeBomForQuantity,
  getAvailableItemBatches,
  loadPriceListsBundle,
  renderBatchSelectorDrawerHtml,
  renderBomRecipeBuilderHtml,
  renderManufacturingJournalHtml,
  renderPriceListManagerHtml,
  resolveApplicableItemPrice,
  saveBomRecipe,
  saveItemPriceListEntry,
  saveManufacturingJournalVoucher,
  saveOpeningItemBatch,
  savePriceLevel,
} = await import('./batch-pricelist-and-bom');

test('Batch & Expiry Tracking: respects F11 gate, tracks inward/outward batches, sorts FEFO/FIFO & flags ≤30d Gold / Expired Maroon', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89301';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  clearSecurityConfigCache(companyId);

  // 1. Enable Batch & Expiry in F11
  await saveCompanyFeatureConfig(
    companyId,
    { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableBatchExpiry: true },
    { vault, skipCloudSync: true }
  );

  const pharmaItemRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Amoxicillin 500mg Box',
      sku: 'AMX-500',
      hsn: '30041020',
      standardCostRate: 95,
      maintainBatches: true,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(pharmaItemRes.success, true);
  const item = pharmaItemRes.item!;

  // Seed 3 batches: one expired, one expiring in 15 days, one valid long-term
  await saveOpeningItemBatch(
    companyId,
    {
      batchNo: 'LOT-LONG',
      itemId: item.id,
      godownId: DEFAULT_MAIN_GODOWN_ID,
      mfgDate: '2026-02-01',
      expiryDate: '2027-02-01',
      openingQty: 50,
      costRate: 96,
    },
    { vault, skipCloudSync: true }
  );
  await saveOpeningItemBatch(
    companyId,
    {
      batchNo: 'LOT-EXPIRED',
      itemId: item.id,
      godownId: DEFAULT_MAIN_GODOWN_ID,
      mfgDate: '2025-01-01',
      expiryDate: '2026-05-01',
      openingQty: 12,
      costRate: 90,
    },
    { vault, skipCloudSync: true }
  );
  await saveOpeningItemBatch(
    companyId,
    {
      batchNo: 'LOT-SOON',
      itemId: item.id,
      godownId: DEFAULT_MAIN_GODOWN_ID,
      mfgDate: '2025-06-01',
      expiryDate: '2026-05-30',
      openingQty: 25,
      costRate: 94,
    },
    { vault, skipCloudSync: true }
  );

  // Post a sales voucher deducting 5 units from LOT-SOON and a purchase adding 10 units to LOT-LONG
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fyKey: '2026_27',
      vouchers: [
        {
          id: 'v_sal_bat_1',
          voucherType: 'F8_SALES',
          date: '2026-05-10',
          approvalStatus: 'APPROVED',
          lines: [
            {
              itemId: item.id,
              itemName: item.name,
              godownId: DEFAULT_MAIN_GODOWN_ID,
              batchNo: 'LOT-SOON',
              qty: 5,
              rate: 120,
            },
          ],
        },
        {
          id: 'v_pur_bat_1',
          voucherType: 'F9_PURCHASE',
          date: '2026-05-12',
          approvalStatus: 'APPROVED',
          lines: [
            {
              itemId: item.id,
              itemName: item.name,
              godownId: DEFAULT_MAIN_GODOWN_ID,
              batchNo: 'LOT-LONG',
              mfgDate: '2026-02-01',
              expiryDate: '2027-02-01',
              qty: 10,
              rate: 102,
            },
          ],
        },
      ],
      billReferences: [],
      updatedAt: new Date().toISOString(),
    },
    { fy: '2026_27', skipCloudSync: true }
  );

  // Query as of 2026-05-15 -> FEFO order must be LOT-EXPIRED, LOT-SOON (15d), LOT-LONG
  const res = await getAvailableItemBatches(
    companyId,
    item.id,
    DEFAULT_MAIN_GODOWN_ID,
    '2026-05-15',
    { vault, accountingEngine: engine }
  );
  assert.equal(res.batchFeatureEnabled, true);
  assert.equal(res.itemMaintainsBatches, true);
  assert.equal(res.batches.length, 3);

  assert.equal(res.batches[0].batchNo, 'LOT-EXPIRED');
  assert.equal(res.batches[0].isExpired, true);
  assert.equal(res.batches[0].expiryStatus, 'EXPIRED');

  assert.equal(res.batches[1].batchNo, 'LOT-SOON');
  assert.equal(res.batches[1].availableQty, 20); // 25 - 5 sold
  assert.equal(res.batches[1].isExpired, false);
  assert.equal(res.batches[1].isExpiringWithin30Days, true);
  assert.equal(res.batches[1].daysToExpiry, 15);
  assert.equal(res.batches[1].expiryStatus, 'EXPIRING_SOON');

  assert.equal(res.batches[2].batchNo, 'LOT-LONG');
  assert.equal(res.batches[2].availableQty, 60); // 50 + 10 purchased
  assert.equal(res.batches[2].costRate, 97); // (50*96 + 10*102) / 60 = 5820 / 60 = 97.00
  assert.equal(res.batches[2].expiryStatus, 'VALID');

  // Verify F11 disabled gate suppresses batch listing cleanly
  const disabledRes = await getAvailableItemBatches(
    companyId,
    item.id,
    DEFAULT_MAIN_GODOWN_ID,
    '2026-05-15',
    { vault, accountingEngine: engine, f11Override: { enableBatchExpiry: false } }
  );
  assert.equal(disabledRes.batchFeatureEnabled, false);
  assert.equal(disabledRes.batches.length, 0);
});

test('Party-Category Slab Price Lists: seeds default Price Levels, resolves effective-date quantity slabs & discount % for F8 Sales', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89302';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);

  const bundle = await loadPriceListsBundle(companyId, { vault, skipCloudSync: true });
  const levelNames = bundle.priceLevels.map((l) => l.name);
  assert.ok(levelNames.includes('Wholesale'));
  assert.ok(levelNames.includes('Retail'));
  assert.ok(levelNames.includes('Dealer'));
  assert.ok(levelNames.includes('Distributor'));

  // Create a custom VIP Price Level
  const vipRes = await savePriceLevel(
    companyId,
    { name: 'Super Stockist', description: 'State-level stockists' },
    { vault, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(vipRes.success, true);

  const itemRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'LED Panel Light 18W',
      sku: 'LED-18W',
      hsn: '94054090',
      standardSellingRate: 500,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  const item = itemRes.item!;

  // Overlapping slab validation
  const badSlabs = await saveItemPriceListEntry(
    companyId,
    {
      priceLevelId: 'pl_wholesale',
      itemId: item.id,
      applicableFrom: '2026-04-01',
      slabs: [
        { fromQty: 0, lessThanQty: 20, rate: 450, discountPercent: 0 },
        { fromQty: 15, lessThanQty: null, rate: 420, discountPercent: 5 },
      ],
    },
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(badSlabs.success, false);

  // Save April revision
  const aprSave = await saveItemPriceListEntry(
    companyId,
    {
      priceLevelId: 'pl_wholesale',
      itemId: item.id,
      applicableFrom: '2026-04-01',
      slabs: [
        { fromQty: 0, lessThanQty: 10, rate: 460, discountPercent: 2 },
        { fromQty: 10, lessThanQty: 50, rate: 430, discountPercent: 5 },
        { fromQty: 50, lessThanQty: null, rate: 400, discountPercent: 7.5 },
      ],
    },
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(aprSave.success, true);

  // Save June revision (price update effective 2026-06-01)
  const junSave = await saveItemPriceListEntry(
    companyId,
    {
      priceLevelId: 'pl_wholesale',
      itemId: item.id,
      applicableFrom: '2026-06-01',
      slabs: [
        { fromQty: 0, lessThanQty: 10, rate: 480, discountPercent: 0 },
        { fromQty: 10, lessThanQty: null, rate: 440, discountPercent: 10 },
      ],
    },
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(junSave.success, true);

  // May invoice -> picks April revision, qty 25 falls in [10, 50) => 430 - 5% = 408.50
  const mayPrice = await resolveApplicableItemPrice(
    companyId,
    'pl_wholesale',
    item.id,
    25,
    '2026-05-15',
    { vault, accountingEngine: engine }
  );
  assert.equal(mayPrice.matched, true);
  assert.equal(mayPrice.applicableFrom, '2026-04-01');
  assert.equal(mayPrice.rate, 430);
  assert.equal(mayPrice.discountPercent, 5);
  assert.equal(mayPrice.effectiveNetRate, 408.5);

  // May bulk qty 60 -> [50, ∞) => 400 - 7.5% = 370.00
  const mayBulk = await resolveApplicableItemPrice(
    companyId,
    'Wholesale', // also resolves by level name
    item.id,
    60,
    '2026-05-15',
    { vault, accountingEngine: engine }
  );
  assert.equal(mayBulk.matched, true);
  assert.equal(mayBulk.rate, 400);
  assert.equal(mayBulk.effectiveNetRate, 370);

  // June invoice -> picks June revision, qty 15 => 440 - 10% = 396.00
  const junPrice = await resolveApplicableItemPrice(
    companyId,
    'pl_wholesale',
    item.id,
    15,
    '2026-06-10',
    { vault, accountingEngine: engine }
  );
  assert.equal(junPrice.matched, true);
  assert.equal(junPrice.applicableFrom, '2026-06-01');
  assert.equal(junPrice.rate, 440);
  assert.equal(junPrice.discountPercent, 10);
  assert.equal(junPrice.effectiveNetRate, 396);

  // Unconfigured Retail level falls back gracefully to standardSellingRate (₹500)
  const retailFallback = await resolveApplicableItemPrice(
    companyId,
    'pl_retail',
    item.id,
    5,
    '2026-06-10',
    { vault, accountingEngine: engine }
  );
  assert.equal(retailFallback.matched, false);
  assert.equal(retailFallback.fallbackUsed, true);
  assert.equal(retailFallback.rate, 500);

  // Verify stored in masters.anke
  const rawMasters = await vault.loadVaultPartition<AnkeMastersFile>(companyId, 'masters');
  assert.ok(Array.isArray(rawMasters?.priceLists) && rawMasters.priceLists.length === 2);
});

test('Manufacturing BOM & Production Journal: proportional explosion with scrap %, exact 0.01 Unit Cost, Date Lock, Godown & Batch sync', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_89303';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);
  clearSecurityConfigCache(companyId);

  await saveCompanyFeatureConfig(
    companyId,
    {
      ...DEFAULT_ANKE_F11_FEATURE_CONFIG,
      enableBatchExpiry: true,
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

  // Create 2 Raw Materials + 1 Finished Good
  const steelRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'SS Sheet 304 Grade',
      sku: 'RM-SS304',
      hsn: '72193290',
      standardCostRate: 250,
      openingQty: 200,
      openingRate: 250,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  const paintRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Industrial Powder Coat',
      sku: 'RM-COAT',
      hsn: '32089090',
      standardCostRate: 180,
      openingQty: 100,
      openingRate: 180,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  const fgRes = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Control Panel Enclosure',
      sku: 'FG-CPE01',
      hsn: '85371000',
      standardCostRate: 0,
      maintainBatches: true,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  const steel = steelRes.item!;
  const paint = paintRes.item!;
  const fg = fgRes.item!;

  // Save BOM Recipe: Target 10 Finished Enclosures require 20 Steel (+5% scrap = 21) & 5 Paint (0% scrap)
  const bomSave = await saveBomRecipe(
    companyId,
    {
      bomName: 'Standard Enclosure BOM',
      finishedItemId: fg.id,
      targetOutputQty: 10,
      defaultGodownId: DEFAULT_MAIN_GODOWN_ID,
      components: [
        { rawItemId: steel.id, godownId: DEFAULT_MAIN_GODOWN_ID, requiredQty: 20, scrapPercent: 5 },
        { rawItemId: paint.id, godownId: DEFAULT_MAIN_GODOWN_ID, requiredQty: 5, scrapPercent: 0 },
      ],
    },
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(bomSave.success, true);
  const bom = bomSave.bom!;

  // Explode BOM for 25 manufactured units (scale = 2.5x):
  // Steel: base 50 + 5% scrap (2.5) = 52.5 @ ₹250 = ₹13,125.00
  // Paint: base 12.5 + 0% scrap = 12.5 @ ₹180 = ₹2,250.00
  // Raw Material Cost = ₹15,375.00
  const exploded = explodeBomForQuantity(
    bom,
    25,
    new Map([
      [steel.id, 250],
      [paint.id, 180],
    ])
  );
  assert.equal(exploded.length, 2);
  assert.equal(exploded[0].baseQty, 50);
  assert.equal(exploded[0].scrapQty, 2.5);
  assert.equal(exploded[0].consumedQty, 52.5);
  assert.equal(exploded[0].amount, 13125);
  assert.equal(exploded[1].consumedQty, 12.5);
  assert.equal(exploded[1].amount, 2250);

  // Direct overheads: Labor ₹1,800 + Power ₹450 + Freight ₹250 = ₹2,500
  // Total Production Cost = 15,375 + 2,500 = ₹17,875.00
  // Effective Unit Cost = 17,875 / 25 = ₹715.00 exactly!
  const overheads = [
    { id: 'ov1', label: 'Direct Labor', amount: 1800 },
    { id: 'ov2', label: 'Power & Fuel', amount: 450 },
    { id: 'ov3', label: 'Factory Freight', amount: 250 },
  ];
  const cost = calculateManufacturingCost(exploded, overheads, 25);
  assert.equal(cost.rawMaterialCost, 15375);
  assert.equal(cost.additionalOverheadsCost, 2500);
  assert.equal(cost.totalProductionCost, 17875);
  assert.equal(cost.effectiveUnitCost, 715);

  // Date Lock guard (Rule 32)
  const lockedMfg = await saveManufacturingJournalVoucher(
    companyId,
    createEmptyManufacturingDraft({
      date: '2026-04-20',
      bomId: bom.id,
      bomName: bom.bomName,
      finishedItemId: fg.id,
      finishedItemName: fg.name,
      manufacturedQty: 25,
      rawMaterialLines: exploded,
      overheads,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(lockedMfg.success, false);
  assert.equal(lockedMfg.requiresOwnerPinOverride, true);

  // Post Manufacturing Journal on open date with Batch/Expiry output
  const savedMfg = await saveManufacturingJournalVoucher(
    companyId,
    createEmptyManufacturingDraft({
      date: '2026-05-20',
      bomId: bom.id,
      bomName: bom.bomName,
      finishedItemId: fg.id,
      finishedItemName: fg.name,
      destinationGodownId: DEFAULT_MAIN_GODOWN_ID,
      manufacturedQty: 25,
      batchNo: 'MFG-2605A',
      mfgDate: '2026-05-20',
      expiryDate: '2026-06-10',
      rawMaterialLines: exploded,
      overheads,
      narration: 'Work Order #WO-88',
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );
  assert.equal(savedMfg.success, true);
  assert.ok(savedMfg.voucher?.voucherNo.startsWith('MFG/'));
  assert.equal(savedMfg.voucher?.effectiveUnitCost, 715);
  assert.equal(savedMfg.voucher?.totalProductionCost, 17875);

  // Verify live godown stock automatically updated for both raw materials & finished good!
  const steelAfter = await getItemGodownStock(companyId, steel.id, DEFAULT_MAIN_GODOWN_ID, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  const paintAfter = await getItemGodownStock(companyId, paint.id, DEFAULT_MAIN_GODOWN_ID, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  const fgAfter = await getItemGodownStock(companyId, fg.id, DEFAULT_MAIN_GODOWN_ID, '2026-05-31', {
    vault,
    accountingEngine: engine,
  });
  assert.equal(steelAfter.quantity, 147.5); // 200 - 52.5
  assert.equal(paintAfter.quantity, 87.5); // 100 - 12.5
  assert.equal(fgAfter.quantity, 25);
  assert.equal(fgAfter.avgRate, 715);
  assert.equal(fgAfter.value, 17875);

  // Verify produced Finished Good batch appears in FEFO Batch Selector as Expiring Soon (21d)
  const fgBatches = await getAvailableItemBatches(
    companyId,
    fg.id,
    DEFAULT_MAIN_GODOWN_ID,
    '2026-05-20',
    { vault, accountingEngine: engine }
  );
  assert.equal(fgBatches.batches.length, 1);
  assert.equal(fgBatches.batches[0].batchNo, 'MFG-2605A');
  assert.equal(fgBatches.batches[0].costRate, 715);
  assert.equal(fgBatches.batches[0].isExpiringWithin30Days, true);

  // Verify edit_log.anke hash-chain integrity
  const logs = await loadTamperProofEditLog(companyId, { vault });
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
  assert.ok(logs.some((l) => l.entityType === 'BOM_RECIPE'));
  assert.ok(logs.some((l) => l.entityType === 'MANUFACTURING_JOURNAL'));
});

test('XSS-Safe Matte Ivory HTML Renderers for Batch Drawer, Price Lists, BOM Builder & Manufacturing Journal', () => {
  const xss = '<script>alert("xss")</script>';

  const batchHtml = renderBatchSelectorDrawerHtml({
    itemName: xss,
    godownLabel: 'Main Location',
    voucherIsoDate: '2026-05-15',
    query: '',
    activeIndex: 0,
    batches: [
      {
        batchNo: 'B-EXP',
        itemId: 'i1',
        itemName: xss,
        unitSymbol: 'NOS',
        godownId: DEFAULT_MAIN_GODOWN_ID,
        godownName: 'Main Location',
        mfgDate: '2025-01-01',
        expiryDate: '2026-05-01',
        availableQty: 10,
        costRate: 100,
        availableValue: 1000,
        daysToExpiry: -14,
        expiryStatus: 'EXPIRED',
        isExpired: true,
        isExpiringWithin30Days: false,
        firstInwardDate: '2025-01-01',
      },
      {
        batchNo: 'B-GOLD',
        itemId: 'i1',
        itemName: xss,
        unitSymbol: 'NOS',
        godownId: DEFAULT_MAIN_GODOWN_ID,
        godownName: 'Main Location',
        mfgDate: '2025-06-01',
        expiryDate: '2026-05-25',
        availableQty: 20,
        costRate: 105,
        availableValue: 2100,
        daysToExpiry: 10,
        expiryStatus: 'EXPIRING_SOON',
        isExpired: false,
        isExpiringWithin30Days: true,
        firstInwardDate: '2025-06-01',
      },
    ],
  });
  assert.ok(!batchHtml.includes('<script>'));
  assert.ok(batchHtml.includes('is-expired'));
  assert.ok(batchHtml.includes('is-expiring-soon'));
  assert.ok(batchHtml.includes('EXPIRED (14d ago)'));
  assert.ok(batchHtml.includes('Expiring in 10d'));

  const plHtml = renderPriceListManagerHtml({
    priceLevels: [
      { id: 'pl_wholesale', name: 'Wholesale', description: '', isSystemDefault: true, createdAt: '', updatedAt: '' },
    ],
    selectedLevelId: 'pl_wholesale',
    selectedItemName: xss,
    applicableFrom: '2026-04-01',
    slabs: [{ id: 's1', fromQty: 0, lessThanQty: 10, rate: 100, discountPercent: 5 }],
    savedEntries: [],
  });
  assert.ok(!plHtml.includes('<script>'));
  assert.ok(plHtml.includes('Wholesale'));

  const bomHtml = renderBomRecipeBuilderHtml({
    bomName: xss,
    finishedItemName: xss,
    targetOutputQty: 10,
    defaultGodownName: 'Main Location',
    components: [],
    savedBoms: [],
  });
  assert.ok(!bomHtml.includes('<script>'));

  const mfgHtml = renderManufacturingJournalHtml({
    draft: createEmptyManufacturingDraft({
      voucherNo: 'MFG/26-27/0001',
      finishedItemName: xss,
      narration: xss,
      manufacturedQty: 10,
    }),
    cost: {
      manufacturedQty: 10,
      rawMaterialCost: 5000,
      additionalOverheadsCost: 500,
      totalProductionCost: 5500,
      effectiveUnitCost: 550,
    },
    isAlteration: false,
  });
  assert.ok(!mfgHtml.includes('<script>'));
  assert.ok(mfgHtml.includes('Effective Unit Cost'));
});
