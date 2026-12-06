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

const { AnkeVaultEngine, ANKE_VAULT_SCHEMA_VERSION } = await import('../core/anke-vault-engine');
const { clearCompanyFeatureConfigCache, saveCompanyFeatureConfig } = await import(
  './company-features-f11'
);
const { createOrAlterAccountGroup, initializeDefaultChartOfAccounts } = await import(
  './chart-of-accounts'
);
const { setActiveCompanyRole } = await import('./security-roles-and-lock');
const {
  ANKE_VOUCHER_TYPES,
  PRIMARY_COST_CATEGORY_ID,
  checkBudgetVariance,
  commitVoucherNumber,
  computeAllocationRowValues,
  deleteBudget,
  deleteCostCategory,
  deleteCostCenter,
  deleteVoucherNumberingSeries,
  formatVoucherNumberPreview,
  generateNextVoucherNumber,
  handleVoucherDeletionNumbering,
  isCostCentersFeatureActive,
  loadBudgets,
  loadCostCategoriesAndCenters,
  loadVoucherNumberingSeries,
  openCostCenterAllocationModal,
  renderBudgetsTabHtml,
  renderCostCentersTabHtml,
  renderNumberingTabHtml,
  resolveBudgetPeriodWindow,
  resolveNumberingBucketKey,
  saveBudget,
  saveCostCategory,
  saveCostCenter,
  saveVoucherNumberingSeries,
  validateCostCenterAllocations,
} = await import('./voucher-numbering-costcenters-budgets');

test('Voucher Numbering: defaults all 8 voucher types to AUTOMATIC and supports custom sub-series in company.anke', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_NCB_01';
  setActiveCompanyRole(companyId, 'Owner');

  try {
    const initialSeries = await loadVoucherNumberingSeries(companyId, { vault });
    assert.equal(initialSeries.length, ANKE_VOUCHER_TYPES.length);
    for (const desc of ANKE_VOUCHER_TYPES) {
      const found = initialSeries.find((s) => s.voucherType === desc.code && s.isDefault);
      assert.ok(found, `Expected default series for ${desc.code}`);
      assert.equal(found?.method, 'AUTOMATIC');
      assert.equal(found?.deletionBehavior, 'RETAIN_ORIGINAL');
    }

    // Create custom sub-series for F8_SALES: B2B Tax Invoice & Retail Cash Bill
    const b2b = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F8_SALES',
        name: 'B2B Tax Invoice',
        method: 'AUTOMATIC',
        startingNumber: 1,
        zeroPaddingWidth: 3,
        prefix: 'B2B/{FY}/',
        suffix: '',
        restartFrequency: 'YEARLY',
        deletionBehavior: 'RETAIN_ORIGINAL',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(b2b.success, true);
    assert.ok(b2b.series);

    const retail = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F8_SALES',
        name: 'Retail Cash Bill',
        method: 'AUTOMATIC',
        startingNumber: 101,
        zeroPaddingWidth: 4,
        prefix: 'POS-',
        suffix: '/GJ',
        restartFrequency: 'MONTHLY',
        deletionBehavior: 'RENUMBER_VOUCHERS',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(retail.success, true);
    assert.ok(retail.series);

    // Preview does not increment counters
    const gen1 = await generateNextVoucherNumber(companyId, 'F8_SALES', '2026-04-15', {
      seriesId: b2b.series.id,
      vault,
    });
    assert.equal(gen1.voucherNumber, 'B2B/26-27/001');
    assert.equal(gen1.sequenceNumber, 1);

    const gen1Again = await generateNextVoucherNumber(companyId, 'F8_SALES', '2026-04-15', {
      seriesId: b2b.series.id,
      vault,
    });
    assert.equal(gen1Again.voucherNumber, 'B2B/26-27/001');

    // Commit advances counter sequentially within FY 2026-27
    const c1 = await commitVoucherNumber(companyId, 'F8_SALES', '2026-04-15', {
      seriesId: b2b.series.id,
      voucherId: 'VCH_1',
      vault,
      skipCloudSync: true,
    });
    assert.equal(c1.committed, true);
    assert.equal(c1.voucherNumber, 'B2B/26-27/001');

    const c2 = await commitVoucherNumber(companyId, 'F8_SALES', '2027-03-31', {
      seriesId: b2b.series.id,
      voucherId: 'VCH_2',
      vault,
      skipCloudSync: true,
    });
    assert.equal(c2.committed, true);
    assert.equal(c2.voucherNumber, 'B2B/26-27/002');

    // Next Indian FY (2027-04-01) restarts automatically at 001
    const c3NextFy = await commitVoucherNumber(companyId, 'F8_SALES', '2027-04-01', {
      seriesId: b2b.series.id,
      voucherId: 'VCH_3',
      vault,
      skipCloudSync: true,
    });
    assert.equal(c3NextFy.committed, true);
    assert.equal(c3NextFy.voucherNumber, 'B2B/27-28/001');

    // Monthly restart on Retail Cash Bill
    const r1 = await commitVoucherNumber(companyId, 'F8_SALES', '2026-04-29', {
      seriesId: retail.series.id,
      vault,
      skipCloudSync: true,
    });
    assert.equal(r1.voucherNumber, 'POS-0101/GJ');

    const r2NextMonth = await commitVoucherNumber(companyId, 'F8_SALES', '2026-05-01', {
      seriesId: retail.series.id,
      vault,
      skipCloudSync: true,
    });
    assert.equal(r2NextMonth.voucherNumber, 'POS-0101/GJ');
    assert.notEqual(r1.bucketKey, r2NextMonth.bucketKey);

    // Protecting issued custom series & default series from deletion (Rule 11)
    const delIssued = await deleteVoucherNumberingSeries(companyId, b2b.series.id, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delIssued.success, false);
    assert.match(delIssued.error || '', /Rule 11/);
  } finally {
    vault.cancelPendingTimers();
  }
});

test('Voucher Numbering: supports all 5 methods, restart buckets, and RETAIN_ORIGINAL vs RENUMBER_VOUCHERS', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_NCB_02';
  setActiveCompanyRole(companyId, 'Owner');

  try {
    // Restart frequency buckets
    assert.equal(resolveNumberingBucketKey('YEARLY', '2026-04-01'), 'FY_2026_27');
    assert.equal(resolveNumberingBucketKey('YEARLY', '2027-02-10'), 'FY_2026_27');
    assert.equal(resolveNumberingBucketKey('MONTHLY', '2026-11-18'), 'M_2026_11');
    assert.equal(resolveNumberingBucketKey('DAILY', '2026-11-18'), 'D_2026-11-18');
    assert.equal(resolveNumberingBucketKey('NEVER', '2026-11-18'), 'GLOBAL');

    // 1) AUTOMATIC_MANUAL_OVERRIDE
    const ov = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F5_PAYMENT',
        name: 'Bank Payment Override',
        method: 'AUTOMATIC_MANUAL_OVERRIDE',
        prefix: 'BP/',
        zeroPaddingWidth: 3,
        startingNumber: 1,
        restartFrequency: 'YEARLY',
        deletionBehavior: 'RETAIN_ORIGINAL',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(ov.success, true);
    const ov1 = await commitVoucherNumber(companyId, 'F5_PAYMENT', '2026-06-10', {
      seriesId: ov.series!.id,
      voucherNumber: 'BP/005',
      vault,
      skipCloudSync: true,
    });
    assert.equal(ov1.committed, true);
    assert.equal(ov1.wasOverridden, true);
    assert.equal(ov1.voucherNumber, 'BP/005');

    // Next auto jumps past overridden sequence to BP/006
    const ov2 = await commitVoucherNumber(companyId, 'F5_PAYMENT', '2026-06-11', {
      seriesId: ov.series!.id,
      vault,
      skipCloudSync: true,
    });
    assert.equal(ov2.voucherNumber, 'BP/006');

    // Duplicate manual override rejected
    const ovDup = await commitVoucherNumber(companyId, 'F5_PAYMENT', '2026-06-12', {
      seriesId: ov.series!.id,
      voucherNumber: 'BP/005',
      vault,
      skipCloudSync: true,
    });
    assert.equal(ovDup.committed, false);

    // 2) MANUAL
    const man = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F9_PURCHASE',
        name: 'Manual Vendor Bill',
        method: 'MANUAL',
        restartFrequency: 'NEVER',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    const manEmpty = await commitVoucherNumber(companyId, 'F9_PURCHASE', '2026-06-12', {
      seriesId: man.series!.id,
      voucherNumber: '',
      vault,
      skipCloudSync: true,
    });
    assert.equal(manEmpty.committed, false);

    const manOk = await commitVoucherNumber(companyId, 'F9_PURCHASE', '2026-06-12', {
      seriesId: man.series!.id,
      voucherNumber: 'SUP-991/26',
      vault,
      skipCloudSync: true,
    });
    assert.equal(manOk.committed, true);
    assert.equal(manOk.voucherNumber, 'SUP-991/26');

    const manDup = await commitVoucherNumber(companyId, 'F9_PURCHASE', '2026-06-15', {
      seriesId: man.series!.id,
      voucherNumber: 'SUP-991/26',
      vault,
      skipCloudSync: true,
    });
    assert.equal(manDup.committed, false);

    // 3) MULTI_USER_AUTO (concurrent preview -> sequential collision-free commit)
    const multi = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F6_RECEIPT',
        name: 'Branch Multi-User',
        method: 'MULTI_USER_AUTO',
        prefix: 'MU/',
        zeroPaddingWidth: 3,
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    const previewA = await generateNextVoucherNumber(companyId, 'F6_RECEIPT', '2026-06-15', {
      seriesId: multi.series!.id,
      vault,
    });
    const previewB = await generateNextVoucherNumber(companyId, 'F6_RECEIPT', '2026-06-15', {
      seriesId: multi.series!.id,
      vault,
    });
    assert.equal(previewA.voucherNumber, 'MU/001');
    assert.equal(previewB.voucherNumber, 'MU/001');

    const commitA = await commitVoucherNumber(companyId, 'F6_RECEIPT', '2026-06-15', {
      seriesId: multi.series!.id,
      voucherNumber: previewA.voucherNumber,
      vault,
      skipCloudSync: true,
    });
    const commitB = await commitVoucherNumber(companyId, 'F6_RECEIPT', '2026-06-15', {
      seriesId: multi.series!.id,
      voucherNumber: previewB.voucherNumber,
      vault,
      skipCloudSync: true,
    });
    assert.equal(commitA.voucherNumber, 'MU/001');
    assert.equal(commitB.voucherNumber, 'MU/002');

    // 4) NONE
    const noneSer = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'F7_JOURNAL',
        name: 'Unnumbered Memo',
        method: 'NONE',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    const noneGen = await generateNextVoucherNumber(companyId, 'F7_JOURNAL', '2026-06-15', {
      seriesId: noneSer.series!.id,
      vault,
    });
    assert.equal(noneGen.isNone, true);
    assert.equal(noneGen.voucherNumber, '');
    assert.equal(formatVoucherNumberPreview(noneSer.series!, 1, '2026-06-15'), '');

    // 5) Deletion Behavior: RETAIN_ORIGINAL vs RENUMBER_VOUCHERS
    const retainSer = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'CREDIT_NOTE',
        name: 'GST Credit Retain',
        method: 'AUTOMATIC',
        prefix: 'CN/',
        zeroPaddingWidth: 3,
        deletionBehavior: 'RETAIN_ORIGINAL',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    await commitVoucherNumber(companyId, 'CREDIT_NOTE', '2026-06-10', {
      seriesId: retainSer.series!.id,
      voucherId: 'CN1',
      vault,
      skipCloudSync: true,
    });
    await commitVoucherNumber(companyId, 'CREDIT_NOTE', '2026-06-11', {
      seriesId: retainSer.series!.id,
      voucherId: 'CN2',
      vault,
      skipCloudSync: true,
    });
    const retainDel = await handleVoucherDeletionNumbering(
      companyId,
      'CREDIT_NOTE',
      '2026-06-10',
      'CN/001',
      { seriesId: retainSer.series!.id, vault, skipCloudSync: true }
    );
    assert.equal(retainDel.deletionBehavior, 'RETAIN_ORIGINAL');
    assert.equal(retainDel.renumberMap.length, 0);
    const nextAfterRetain = await generateNextVoucherNumber(companyId, 'CREDIT_NOTE', '2026-06-12', {
      seriesId: retainSer.series!.id,
      vault,
    });
    assert.equal(nextAfterRetain.voucherNumber, 'CN/003');

    const renumSer = await saveVoucherNumberingSeries(
      companyId,
      {
        voucherType: 'DEBIT_NOTE',
        name: 'Internal Debit Renumber',
        method: 'AUTOMATIC',
        prefix: 'DN/',
        zeroPaddingWidth: 3,
        deletionBehavior: 'RENUMBER_VOUCHERS',
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    await commitVoucherNumber(companyId, 'DEBIT_NOTE', '2026-06-10', {
      seriesId: renumSer.series!.id,
      voucherId: 'DN1',
      vault,
      skipCloudSync: true,
    });
    await commitVoucherNumber(companyId, 'DEBIT_NOTE', '2026-06-11', {
      seriesId: renumSer.series!.id,
      voucherId: 'DN2',
      vault,
      skipCloudSync: true,
    });
    await commitVoucherNumber(companyId, 'DEBIT_NOTE', '2026-06-12', {
      seriesId: renumSer.series!.id,
      voucherId: 'DN3',
      vault,
      skipCloudSync: true,
    });
    const renumDel = await handleVoucherDeletionNumbering(
      companyId,
      'DEBIT_NOTE',
      '2026-06-11',
      'DN/002',
      { seriesId: renumSer.series!.id, vault, skipCloudSync: true }
    );
    assert.equal(renumDel.deletionBehavior, 'RENUMBER_VOUCHERS');
    assert.equal(renumDel.renumberMap.length, 1);
    assert.equal(renumDel.renumberMap[0].voucherId, 'DN3');
    assert.equal(renumDel.renumberMap[0].oldVoucherNo, 'DN/003');
    assert.equal(renumDel.renumberMap[0].newVoucherNo, 'DN/002');
    assert.equal(renumDel.nextSequence, 3);
  } finally {
    vault.cancelPendingTimers();
  }
});

test('Cost Categories, Cost Centers, F11 gating, Rule 11 deletion guard & 0.01 reconciliation split', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_NCB_03';
  setActiveCompanyRole(companyId, 'Owner');
  clearCompanyFeatureConfigCache(companyId);

  try {
    // Default F11 has enableCostCenters = false
    assert.equal(isCostCentersFeatureActive(companyId), false);
    const blockedModal = openCostCenterAllocationModal(
      1000,
      [],
      () => {},
      { companyId, enforceFeatureFlag: true }
    );
    assert.equal(blockedModal.backdropEl, null);

    // Enable in F11
    await saveCompanyFeatureConfig(
      companyId,
      { enableCostCenters: true },
      { vault, skipCloudSync: true }
    );
    assert.equal(isCostCentersFeatureActive(companyId), true);

    // Create Cost Category & Cost Centers in masters.anke
    const catRes = await saveCostCategory(
      companyId,
      { name: 'Branches', allocateRevenueItems: true, allocateNonRevenueItems: false },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(catRes.success, true);

    const ahmedabad = await saveCostCenter(
      companyId,
      { name: 'Ahmedabad Branch', categoryId: catRes.category!.id, defaultPercent: 60 },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(ahmedabad.success, true);

    const surat = await saveCostCenter(
      companyId,
      { name: 'Surat Branch', categoryId: catRes.category!.id, defaultPercent: 40 },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(surat.success, true);

    // Cycle check: cannot set center under itself
    const selfCycle = await saveCostCenter(
      companyId,
      {
        id: ahmedabad.costCenter!.id,
        name: 'Ahmedabad Branch',
        categoryId: catRes.category!.id,
        parentCenterId: ahmedabad.costCenter!.id,
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(selfCycle.success, false);

    // Rule 11: cannot delete Primary category or category with centers
    const delPrimary = await deleteCostCategory(companyId, PRIMARY_COST_CATEGORY_ID, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delPrimary.success, false);

    const delNonEmptyCat = await deleteCostCategory(companyId, catRes.category!.id, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delNonEmptyCat.success, false);

    // Rule 11: cannot delete Cost Center referenced by a voucher
    await vault.saveVaultPartition(
      companyId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId,
        fyKey: '2026_27',
        vouchers: [
          {
            id: 'VCH_CC_1',
            date: '2026-05-10',
            entries: [
              {
                ledgerId: 'LED_RENT',
                side: 'Dr',
                amount: 10000,
                costCenterAllocations: [{ costCenterId: ahmedabad.costCenter!.id, amount: 10000 }],
              },
            ],
          },
        ],
        billReferences: [],
        updatedAt: new Date().toISOString(),
      },
      { fy: '2026_27', skipCloudSync: true }
    );

    const delUsedCenter = await deleteCostCenter(companyId, ahmedabad.costCenter!.id, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delUsedCenter.success, false);
    assert.match(delUsedCenter.error || '', /Rule 11/);

    // Unused center deletes cleanly
    const delUnused = await deleteCostCenter(companyId, surat.costCenter!.id, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delUnused.success, true);

    const reloaded = await loadCostCategoriesAndCenters(companyId, { vault });
    assert.equal(reloaded.costCenters.length, 1);

    // Strict 0.01 percentage & amount split reconciliation
    const splitA = computeAllocationRowValues(1000.01, 'PERCENT', 60);
    const splitB = computeAllocationRowValues(1000.01, 'AMOUNT', 400.0);
    assert.equal(splitA.amount, 600.01);
    assert.equal(splitB.amount, 400.0);

    const validCheck = validateCostCenterAllocations(1000.01, [
      {
        categoryId: catRes.category!.id,
        costCenterId: ahmedabad.costCenter!.id,
        costCenterName: 'Ahmedabad Branch',
        percentage: splitA.percentage,
        amount: splitA.amount,
      },
      {
        categoryId: catRes.category!.id,
        costCenterId: 'CC_SURAT',
        costCenterName: 'Surat Branch',
        percentage: splitB.percentage,
        amount: splitB.amount,
      },
    ]);
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.differencePaise, 0);

    // Off by 1 paisa (0.01) MUST fail strict reconciliation
    const offByOnePaisa = validateCostCenterAllocations(1000.01, [
      {
        categoryId: catRes.category!.id,
        costCenterId: ahmedabad.costCenter!.id,
        costCenterName: 'Ahmedabad Branch',
        percentage: 60,
        amount: 600.0,
      },
      {
        categoryId: catRes.category!.id,
        costCenterId: 'CC_SURAT',
        costCenterName: 'Surat Branch',
        percentage: 40,
        amount: 400.0,
      },
    ]);
    assert.equal(offByOnePaisa.valid, false);
    assert.equal(offByOnePaisa.differencePaise, 1);

    // Headless modal confirm callback receives validated allocations
    let confirmedCount = 0;
    const modalHandle = openCostCenterAllocationModal(
      1000.01,
      [
        {
          categoryId: catRes.category!.id,
          costCenterId: ahmedabad.costCenter!.id,
          costCenterName: 'Ahmedabad Branch',
          percentage: 100,
          amount: 1000.01,
        },
      ],
      (allocs) => {
        confirmedCount = allocs.length;
      },
      { companyId, enforceFeatureFlag: true }
    );
    assert.equal(modalHandle.confirm(), true);
    assert.equal(confirmedCount, 1);
  } finally {
    clearCompanyFeatureConfigCache(companyId);
    vault.cancelPendingTimers();
  }
});

test('Budgets & Variance Guard: Ledger-wise & Group-wise Monthly/Quarterly/Annual overspend detection', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_NCB_04';
  setActiveCompanyRole(companyId, 'Owner');

  try {
    // Seed Chart of Accounts + custom sub-group under Indirect Expenses
    await initializeDefaultChartOfAccounts(companyId, { vault, skipCloudSync: true, role: 'Owner' });
    const subGrp = await createOrAlterAccountGroup(
      companyId,
      { name: 'Marketing & Travel', parentGroupId: 'GRP_INDIRECT_EXPENSES' },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(subGrp.success, true);

    // Save two expense ledgers under Indirect Expenses / Marketing & Travel
    const masters = await vault.loadVaultPartition(companyId, 'masters');
    await vault.saveVaultPartition(
      companyId,
      'masters',
      {
        ...(masters as Record<string, unknown>),
        ledgers: [
          { id: 'LED_FUEL', name: 'Fuel Expense', groupId: subGrp.group!.id, group: 'Marketing & Travel' },
          { id: 'LED_ADS', name: 'Digital Ads', groupId: subGrp.group!.id, group: 'Marketing & Travel' },
        ],
      },
      { skipCloudSync: true }
    );

    // Indian FY quarterly windows check
    assert.equal(resolveBudgetPeriodWindow('QUARTERLY', '2026-05-12').periodKey, '2026_27_Q1');
    assert.equal(resolveBudgetPeriodWindow('QUARTERLY', '2026-08-20').periodKey, '2026_27_Q2');
    assert.equal(resolveBudgetPeriodWindow('QUARTERLY', '2026-11-05').periodKey, '2026_27_Q3');
    assert.equal(resolveBudgetPeriodWindow('QUARTERLY', '2027-02-14').periodKey, '2026_27_Q4');

    // Create Ledger-wise Monthly budget & Group-wise Quarterly budget
    const ledBdg = await saveBudget(
      companyId,
      {
        name: 'Monthly Fuel Limit',
        targetType: 'LEDGER',
        targetId: 'LED_FUEL',
        targetName: 'Fuel Expense',
        periodType: 'MONTHLY',
        fyKey: '2026_27',
        limitAmount: 15000,
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(ledBdg.success, true);

    const grpBdg = await saveBudget(
      companyId,
      {
        name: 'Indirect Expenses Q1 Cap',
        targetType: 'GROUP',
        targetId: 'GRP_INDIRECT_EXPENSES',
        targetName: 'Indirect Expenses',
        periodType: 'QUARTERLY',
        fyKey: '2026_27',
        limitAmount: 50000,
        includeSubGroups: true,
      },
      { vault, skipCloudSync: true, role: 'Owner' }
    );
    assert.equal(grpBdg.success, true);

    // Seed FY vouchers in Q1 (Apr–Jun 2026)
    await vault.saveVaultPartition(
      companyId,
      'vouchers',
      {
        schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
        companyId,
        fyKey: '2026_27',
        vouchers: [
          {
            id: 'V1',
            date: '2026-05-05',
            status: 'POSTED',
            entries: [
              { ledgerId: 'LED_FUEL', side: 'Dr', amount: 12000 },
              { ledgerId: 'LED_CASH', side: 'Cr', amount: 12000 },
            ],
          },
          {
            id: 'V2',
            date: '2026-04-20',
            status: 'POSTED',
            entries: [
              { ledgerId: 'LED_ADS', side: 'Dr', amount: 35000 },
              { ledgerId: 'LED_BANK', side: 'Cr', amount: 35000 },
            ],
          },
          // Cancelled voucher MUST be ignored
          {
            id: 'V3_CANCELLED',
            date: '2026-05-06',
            cancelled: true,
            entries: [{ ledgerId: 'LED_FUEL', side: 'Dr', amount: 99999 }],
          },
        ],
        billReferences: [],
        updatedAt: new Date().toISOString(),
      },
      { fy: '2026_27', skipCloudSync: true }
    );

    // Adding ₹2,000 fuel in May: Ledger = ₹14,000 <= ₹15,000, Group Q1 = ₹49,000 <= ₹50,000
    const okVar = await checkBudgetVariance(companyId, 'LED_FUEL', '2026-05-18', 2000, {
      vault,
      silentToast: true,
    });
    assert.equal(okVar.hasBudget, true);
    assert.equal(okVar.isExceeded, false);
    assert.equal(okVar.evaluations.length, 2);

    // Adding ₹5,000 fuel in May: Ledger = ₹17,000 > ₹15,000 (+₹2,000), Group Q1 = ₹52,000 > ₹50,000 (+₹2,000)
    const overVar = await checkBudgetVariance(companyId, 'LED_FUEL', '2026-05-18', 5000, {
      vault,
      silentToast: true,
    });
    assert.equal(overVar.isExceeded, true);
    assert.equal(overVar.warnings.length, 2);
    const ledEval = overVar.evaluations.find((e) => e.budgetId === ledBdg.budget!.id)!;
    const grpEval = overVar.evaluations.find((e) => e.budgetId === grpBdg.budget!.id)!;
    assert.equal(ledEval.actualBefore, 12000);
    assert.equal(ledEval.overspendAmount, 2000);
    assert.equal(grpEval.actualBefore, 47000);
    assert.equal(grpEval.overspendAmount, 2000);

    // Delete budget cleanly
    const delBdg = await deleteBudget(companyId, ledBdg.budget!.id, {
      vault,
      skipCloudSync: true,
      role: 'Owner',
    });
    assert.equal(delBdg.success, true);
    const remaining = await loadBudgets(companyId, { vault });
    assert.equal(remaining.length, 1);
  } finally {
    vault.cancelPendingTimers();
  }
});

test('UI HTML renderers escape XSS payloads and render F11 disabled banner cleanly', () => {
  const numberingHtml = renderNumberingTabHtml(
    [],
    {
      voucherType: 'F8_SALES',
      name: '<script>alert(1)</script>Series',
      method: 'AUTOMATIC',
      prefix: 'INV/',
      suffix: '',
      startingNumber: 1,
      zeroPaddingWidth: 3,
      restartFrequency: 'YEARLY',
      deletionBehavior: 'RETAIN_ORIGINAL',
    },
    'F8_SALES',
    '2026-04-01'
  );
  assert.equal(numberingHtml.includes('<script>'), false);
  assert.equal(numberingHtml.includes('&lt;script&gt;'), true);

  const disabledCcHtml = renderCostCentersTabHtml(
    false,
    [],
    [],
    { name: '', allocateRevenueItems: true, allocateNonRevenueItems: false },
    { name: '', categoryId: PRIMARY_COST_CATEGORY_ID, parentCenterId: null }
  );
  assert.equal(disabledCcHtml.includes('data-ncb-cc-disabled="1"'), true);

  const budgetsHtml = renderBudgetsTabHtml([], new Map(), {
    name: '<img src=x onerror=alert(1)>',
    targetType: 'LEDGER',
    targetId: '',
    targetName: '',
    periodType: 'MONTHLY',
    limitAmount: 10000,
  });
  assert.equal(budgetsHtml.includes('<img '), false);
  assert.equal(budgetsHtml.includes('&lt;img '), true);
});
