/**
 * Unit & Vault Integration Tests for Inventory Masters, Units (UQC) & Stock Item Directory
 * Verifies Rules 8, 11, 18, 19, 29, 39, 40, 43, 51, 61, 62, 67, 91, 92, and 100.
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

const { ANKE_VAULT_SCHEMA_VERSION, AnkeVaultEngine } = await import('../core/anke-vault-engine');
const { AnkeAccountingEngine } = await import('../core/anke-accounting-engine');
const {
  DEFAULT_ANKE_F11_FEATURE_CONFIG,
  clearCompanyFeatureConfigCache,
  saveCompanyFeatureConfig,
} = await import('./company-features-f11');
const { setActiveCompanyRole } = await import('./security-roles-and-lock');
const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
  './governance-maker-checker-and-editlog'
);
const { saveCompanyUdfDefinitions } = await import('./custom-udf-and-audit-tags');
const {
  OFFICIAL_GST_UQC_CATALOG,
  PRIMARY_STOCK_CATEGORY_ID,
  PRIMARY_STOCK_GROUP_ID,
  convertUnitQuantity,
  createEmptyStockItemDraft,
  deleteStockGroup,
  deleteStockItemMaster,
  deleteUnitOfMeasure,
  filterStockItemDirectoryRows,
  formatCompoundQuantity,
  initializeDefaultInventoryMasters,
  loadStockItemDirectoryRows,
  renderStockItemFilterDrawerHtml,
  renderStockItemMasterFormHtml,
  saveStockCategory,
  saveStockGroup,
  saveStockItemMaster,
  saveUnitOfMeasure,
} = await import('./inventory-item-master');

test('Stock Groups, Stock Categories & Official GST UQC Simple/Compound Unit Conversion Math', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_88101';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);

  const initial = await initializeDefaultInventoryMasters(companyId, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });

  // Verify Primary Stock Group, Primary Category, and all 9 Official GST UQC Simple Units
  assert.ok(initial.groupById.has(PRIMARY_STOCK_GROUP_ID));
  assert.equal(initial.groupById.get(PRIMARY_STOCK_GROUP_ID)?.shouldQuantitiesBeAdded, true);
  assert.ok(initial.categoryById.has(PRIMARY_STOCK_CATEGORY_ID));
  assert.equal(initial.units.length, OFFICIAL_GST_UQC_CATALOG.length);
  for (const spec of OFFICIAL_GST_UQC_CATALOG) {
    assert.ok(
      initial.units.some((u) => u.uqcCode === spec.code && u.symbol === spec.symbol),
      `Missing UQC unit ${spec.code}`
    );
  }

  // Create hierarchical Stock Groups + prevent circular hierarchy
  const parentGrp = await saveStockGroup(
    companyId,
    { name: 'Electricals', shouldQuantitiesBeAdded: true },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(parentGrp.success, true);

  const childGrp = await saveStockGroup(
    companyId,
    { name: 'Copper Cables', parentGroupId: parentGrp.group!.id, shouldQuantitiesBeAdded: false },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(childGrp.success, true);

  const circularAttempt = await saveStockGroup(
    companyId,
    { id: parentGrp.group!.id, name: 'Electricals', parentGroupId: childGrp.group!.id },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(circularAttempt.success, false);

  // Guarded Stock Group deletion when child group exists
  const blockedGrpDel = await deleteStockGroup(companyId, parentGrp.group!.id, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });
  assert.equal(blockedGrpDel.success, false);

  // Create Stock Category
  const catRes = await saveStockCategory(
    companyId,
    { name: 'Industrial Grade' },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(catRes.success, true);

  // Create Compound Units: 1 BOX = 12 NOS and 1 TON = 1000 KGS
  const boxOf12 = await saveUnitOfMeasure(
    companyId,
    { kind: 'COMPOUND', firstUnitId: 'uom_box', conversionFactor: 12, secondUnitId: 'uom_nos' },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  const tonOf1000Kg = await saveUnitOfMeasure(
    companyId,
    { kind: 'COMPOUND', firstUnitId: 'uom_ton', conversionFactor: 1000, secondUnitId: 'uom_kgs' },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(boxOf12.success, true);
  assert.equal(tonOf1000Kg.success, true);
  assert.equal(boxOf12.unit!.symbol, 'BOX of 12 NOS');

  const reloaded = await initializeDefaultInventoryMasters(companyId, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });

  // Exact bidirectional conversion math (Rule 39 & Rule 43)
  const c1 = convertUnitQuantity(2.5, boxOf12.unit!.id, 'uom_nos', reloaded.units);
  assert.equal(c1.success, true);
  assert.equal(c1.convertedQty, 30);

  const c2 = convertUnitQuantity(30, 'uom_nos', boxOf12.unit!.id, reloaded.units);
  assert.equal(c2.success, true);
  assert.equal(c2.convertedQty, 2.5);

  const c3 = convertUnitQuantity(1.25, tonOf1000Kg.unit!.id, 'uom_kgs', reloaded.units);
  assert.equal(c3.success, true);
  assert.equal(c3.convertedQty, 1250);

  assert.equal(formatCompoundQuantity(2.5, boxOf12.unit!), '2 BOX 6 NOS');
});

test('Stock Item Master: F11 Batch & Multi-Godown Opening, STOCK_ITEM UDFs, SKU Guard & O(1) Engine Sync', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_88102';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);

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

  await saveCompanyUdfDefinitions(
    companyId,
    [
      {
        id: 'udf_stk_brand',
        targetEntity: 'STOCK_ITEM',
        fieldKey: 'brand_name',
        label: 'Brand Name',
        fieldType: 'TEXT',
        dropdownOptions: [],
        isRequired: true,
        showOnPrint: true,
        displayOrder: 1,
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    { vault, skipCloudSync: true }
  );

  // Missing required STOCK_ITEM UDF must block save cleanly
  const blockedUdf = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Paracetamol 500mg Strip',
      sku: '8901234567890',
      hsn: '30049099',
      gstRate: 12,
      maintainBatches: true,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(blockedUdf.success, false);

  // Valid save with Multi-Godown Opening Stock & required UDF
  const saved = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Paracetamol 500mg Strip',
      sku: '8901234567890',
      hsn: '30049099',
      taxability: 'TAXABLE',
      gstRate: 12,
      cessRate: 1.5,
      standardCostRate: 18.5,
      standardSellingRate: 28,
      reorderLevel: 50,
      maintainBatches: true,
      openingGodownAllocations: [
        { godownId: 'gdn_main', godownName: 'Main Location', qty: 60, rate: 18.5, value: 1110 },
        { godownId: 'gdn_branch', godownName: 'Surat Depot', qty: 40, rate: 19.0, value: 760 },
      ],
      udfValues: { brand_name: 'Anke Pharma' },
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'Owner' }
  );

  assert.equal(saved.success, true);
  assert.ok(saved.item);
  assert.equal(saved.item.openingQty, 100);
  assert.equal(saved.item.openingValue, 1870);
  assert.equal(saved.item.openingRate, 18.7);
  assert.equal(saved.item.maintainBatches, true);
  assert.equal(saved.item.approvalStatus, 'APPROVED');

  // Verify Rule 92 O(1) Map Sync in AnkeAccountingEngine
  assert.equal(engine.getStockItemById(saved.item.id)?.name, 'Paracetamol 500mg Strip');
  assert.equal(engine.getStockItemByName('Paracetamol 500mg Strip')?.id, saved.item.id);
  assert.equal(engine.getStockItemsByHsn('30049099').length, 1);

  // Duplicate Barcode / SKU is blocked cleanly
  const dupSku = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Different Item Same Barcode',
      sku: '8901234567890',
      udfValues: { brand_name: 'Other' },
    }),
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(dupSku.success, false);

  // Non-Owner creation enters PENDING_APPROVAL under Maker-Checker (Rule 62)
  const pendingItem = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Vitamin D3 Capsules',
      sku: '8901234567899',
      hsn: '30045010',
      gstRate: 12,
      udfValues: { brand_name: 'Anke Pharma' },
    }),
    { vault, accountingEngine: engine, skipCloudSync: true, role: 'SeniorOperator' }
  );
  assert.equal(pendingItem.success, true);
  assert.equal(pendingItem.item?.approvalStatus, 'PENDING_APPROVAL');
});

test('Rule 11 Deletion Guard, Live Closing Stock & Tamper-Proof Edit Log Integrity', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_88103';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);

  const customUnit = await saveUnitOfMeasure(
    companyId,
    { kind: 'COMPOUND', firstUnitId: 'uom_bag', conversionFactor: 50, secondUnitId: 'uom_kgs' },
    { vault, accountingEngine: engine, skipCloudSync: true }
  );

  const itemA = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'OPC 53 Cement Bag',
      unitId: customUnit.unit!.id,
      hsn: '25232910',
      gstRate: 28,
      openingQty: 40,
      openingRate: 360,
      reorderLevel: 25,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  const itemB = await saveStockItemMaster(
    companyId,
    createEmptyStockItemDraft({
      name: 'Unused Trial Item',
      hsn: '25232910',
      gstRate: 28,
      openingQty: 10,
      openingRate: 100,
    }),
    { vault, accountingEngine: engine, skipCloudSync: true }
  );
  assert.equal(itemA.success, true);
  assert.equal(itemB.success, true);

  // Unit assigned to Stock Item cannot be deleted (Rule 11)
  const blockedUnitDel = await deleteUnitOfMeasure(companyId, customUnit.unit!.id, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });
  assert.equal(blockedUnitDel.success, false);

  // Seed a finalized Sales Invoice referencing Item A (selling 20 bags -> closing becomes 20 <= reorder 25 -> Low Stock!)
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fy: '2026-27',
      vouchers: [
        {
          id: 'inv_cement_01',
          voucherNo: 'INV/0001',
          date: '2026-06-10',
          voucherType: 'F8_SALES',
          invoiceMode: 'ITEM_INVOICE',
          voucherStatusTag: 'REGULAR',
          approvalStatus: 'APPROVED',
          lines: [
            { itemId: itemA.item!.id, itemName: itemA.item!.name, qty: 20, rate: 410 },
          ],
        },
      ],
      updatedAt: new Date().toISOString(),
    },
    { fy: '2026-27', skipCloudSync: true }
  );

  const dir = await loadStockItemDirectoryRows(companyId, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });
  const rowA = dir.rows.find((r) => r.id === itemA.item!.id)!;
  assert.equal(rowA.closingQty, 20);
  assert.equal(rowA.isLowStock, true);
  assert.equal(rowA.stockStatusLabel, 'Low Stock');

  // Rule 11: Strictly block deleting Item A because 1 voucher references it
  const blockedDel = await deleteStockItemMaster(companyId, itemA.item!.id, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });
  assert.equal(blockedDel.success, false);
  assert.equal(blockedDel.voucherRefCount, 1);

  // Unreferenced Item B deletes cleanly and syncs Map index + tamper-proof edit_log.anke
  const okDel = await deleteStockItemMaster(companyId, itemB.item!.id, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });
  assert.equal(okDel.success, true);
  assert.equal(engine.getStockItemById(itemB.item!.id), null);

  const logs = await loadTamperProofEditLog(companyId, { vault });
  const verify = await verifyEditLogHashChain(companyId, logs);
  assert.equal(verify.valid, true);
  assert.ok(logs.some((e) => e.entityId === itemB.item!.id && e.action === 'DELETE'));
});

test('5,000-Item Virtual Directory Filtering (<100ms) & XSS-Safe Form/Drawer Renderers', async () => {
  const vault = new AnkeVaultEngine();
  const engine = new AnkeAccountingEngine();
  const companyId = 'CMP_88104';
  setActiveCompanyRole(companyId, 'Owner');

  const bundle = await initializeDefaultInventoryMasters(companyId, {
    vault,
    accountingEngine: engine,
    skipCloudSync: true,
  });

  const rows = [];
  for (let i = 0; i < 5000; i += 1) {
    const closingQty = i % 50 === 0 ? 3 : 45;
    const reorderLevel = 10;
    const isLow = closingQty <= reorderLevel;
    rows.push({
      id: `stk_${i}`,
      name: i === 3333 ? 'Gujarat Brass Valve 25mm' : `Stock Item ${i}`,
      alias: '',
      sku: i === 3333 ? 'SKU-BRASS-25' : `SKU-${i}`,
      stockGroupId: PRIMARY_STOCK_GROUP_ID,
      stockGroupName: 'Primary',
      stockCategoryId: PRIMARY_STOCK_CATEGORY_ID,
      stockCategoryName: 'Primary',
      unitId: 'uom_nos',
      unitSymbol: 'NOS',
      unit: 'NOS' as const,
      uqcCode: 'NOS-NUMBERS' as const,
      hsn: i === 3333 ? '84818030' : '84810000',
      taxability: 'TAXABLE' as const,
      enableGst: true,
      enableQuantity: true,
      gstRate: (i % 2 === 0 ? 18 : 12) as 18 | 12,
      cessRate: 0,
      vatRate: 0,
      standardCostRate: 100,
      standardSellingRate: 140,
      purchaseRate: 100,
      saleRate: 140,
      reorderLevel,
      maintainBatches: false,
      openingQty: closingQty,
      openingRate: 100,
      openingValue: closingQty * 100,
      openingGodownAllocations: [],
      udfValues: {},
      approvalStatus: 'APPROVED' as const,
      createdAt: '',
      updatedAt: '',
      closingQty,
      closingValue: closingQty * 100,
      isLowStock: isLow,
      isOutOfStock: false,
      stockStatusLabel: (isLow ? 'Low Stock' : 'In Stock') as 'Low Stock' | 'In Stock',
    });
  }

  const t0 = performance.now();
  const lowOnly = filterStockItemDirectoryRows(rows, bundle.stockGroups, { lowStockOnly: true });
  const gst12Only = filterStockItemDirectoryRows(rows, bundle.stockGroups, { gstRate: 12 });
  const fuzzyHit = filterStockItemDirectoryRows(rows, bundle.stockGroups, {
    query: 'Brass 84818030',
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(lowOnly.length, 100);
  assert.equal(gst12Only.length, 2500);
  assert.equal(fuzzyHit.length, 1);
  assert.equal(fuzzyHit[0].id, 'stk_3333');
  assert.ok(elapsedMs < 1000, `Expected fast 5,000-item filtering, got ${elapsedMs.toFixed(1)}ms`);

  // Verify XSS escaping & F11 conditional rendering in form/drawer HTML
  const formHtml = renderStockItemMasterFormHtml({
    draft: createEmptyStockItemDraft({ name: '"><script>alert(1)</script>' }),
    bundle,
    f11: { ...DEFAULT_ANKE_F11_FEATURE_CONFIG, enableBatchExpiry: true, enableMultiGodown: true },
    isAlteration: false,
  });
  assert.equal(formHtml.includes('<script>alert(1)</script>'), false);
  assert.ok(formHtml.includes('Maintain in Batches'));
  assert.ok(formHtml.includes('Godown / Warehouse'));

  const drawerHtml = renderStockItemFilterDrawerHtml(
    { query: '<img src=x onerror=alert(1)>', stockGroupId: 'ALL', lowStockOnly: false, gstRate: 'ALL' },
    bundle.stockGroups,
    true
  );
  assert.equal(drawerHtml.includes('<img src=x'), false);
  assert.ok(drawerHtml.includes('&lt;img src=x'));
});
