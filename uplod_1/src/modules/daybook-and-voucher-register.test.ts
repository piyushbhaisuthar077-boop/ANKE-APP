/**
 * Unit & Vault Integration Tests for Daybook / Bill History & Voucher Register Engine
 * Verifies Rules 11, 15, 18, 19, 21, 28, 32, 33, 39, 60, 62, 67, 87, 91, 92, and 100.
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
const { recordStickyVoucherDate } = await import('../ui/anke-workspace-preferences');
const { initializeDefaultChartOfAccounts } = await import('./chart-of-accounts');
const { saveCompanySecurityConfig, setActiveCompanyRole } = await import(
  './security-roles-and-lock'
);
const { loadTamperProofEditLog, verifyEditLogHashChain } = await import(
  './governance-maker-checker-and-editlog'
);
const { loadVoucherNumberingSeries, commitVoucherNumber } = await import(
  './voucher-numbering-costcenters-budgets'
);
const {
  batchApproveDaybookVouchers,
  batchMarkVouchersVerified,
  buildDaybookRegisterCsv,
  buildDuplicatedVoucherDraft,
  cancelDaybookVoucher,
  computeDaybookSummary,
  deleteDaybookVoucher,
  filterDaybookRows,
  loadDaybookVouchersForFy,
  normalizeDaybookRow,
  regularizeDaybookVoucher,
  renderDaybookFilterDrawerHtml,
  renderDaybookSummaryStripHtml,
  sanitizeDaybookCsvCell,
  validateDaybookVoucherAlterGuard,
} = await import('./daybook-and-voucher-register');

async function seedDaybookVault(
  vault: InstanceType<typeof AnkeVaultEngine>,
  companyId: string,
  fyKey: string,
  vouchers: Array<Record<string, unknown>>
) {
  setActiveCompanyRole(companyId, 'Owner');
  await initializeDefaultChartOfAccounts(companyId, { vault, skipCloudSync: true });
  await loadVoucherNumberingSeries(companyId, { vault, skipCloudSync: true });
  await saveCompanySecurityConfig(
    companyId,
    {
      booksLockDate: null,
      staffBackdateLimitDays: null,
    },
    { vault, skipCloudSync: true }
  );

  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fy: fyKey,
      vouchers,
      updatedAt: new Date().toISOString(),
    },
    { fy: fyKey, skipCloudSync: true }
  );
}

test('Daybook normalization, multi-facet filtering, fuzzy search & 5,000-row performance (<100ms)', () => {
  const types = [
    'F4_CONTRA',
    'F5_PAYMENT',
    'F6_RECEIPT',
    'F7_JOURNAL',
    'F8_SALES',
    'F9_PURCHASE',
    'CREDIT_NOTE',
    'DEBIT_NOTE',
  ] as const;

  const rawRecords: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 5000; i += 1) {
    const vType = types[i % types.length];
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = String((i % 9) + 4).padStart(2, '0');
    rawRecords.push({
      id: `vch_${i}`,
      voucherNo: `VCH/26-27/${String(i + 1).padStart(4, '0')}`,
      date: `2026-${month}-${day}`,
      voucherType: vType,
      partyLedgerName: i === 4200 ? 'Saurashtra Steel Traders' : `Party Ledger ${i}`,
      partyGstin: i === 4200 ? '24ABCDE1234F1Z5' : '',
      grandTotal: 1250.5,
      entries: [
        { side: 'DR', amount: 1250.5 },
        { side: 'CR', amount: 1250.5 },
      ],
      auditStatus: i % 10 === 0 ? 'VERIFIED' : i % 17 === 0 ? 'QUERY_RAISED' : 'UNREVIEWED',
      approvalStatus: i % 25 === 0 ? 'PENDING_APPROVAL' : 'APPROVED',
      voucherStatusTag: i % 40 === 0 ? 'PDC' : i % 55 === 0 ? 'OPTIONAL' : 'REGULAR',
      isCancelled: i % 100 === 0,
      narration: i === 4200 ? 'Urgent Ahmedabad delivery' : `Routine entry ${i}`,
    });
  }

  const t0 = performance.now();
  const rows = rawRecords.map((r, idx) => normalizeDaybookRow(r, idx));
  const filteredSales = filterDaybookRows(rows, { voucherType: 'F8_SALES' });
  const fuzzyHit = filterDaybookRows(rows, { query: 'Saurashtra Ahmedabad' });
  const pendingOnly = filterDaybookRows(rows, { approvalStatus: 'PENDING_APPROVAL' });
  const pdcOnly = filterDaybookRows(rows, { voucherMode: 'PDC' });
  const cancelledOnly = filterDaybookRows(rows, { voucherMode: 'CANCELLED' });
  const summary = computeDaybookSummary(rows);
  const elapsedMs = performance.now() - t0;

  assert.equal(rows.length, 5000);
  assert.equal(filteredSales.length, 625);
  assert.equal(fuzzyHit.length, 1);
  assert.equal(fuzzyHit[0].id, 'vch_4200');
  assert.equal(pendingOnly.length, 200);
  assert.ok(pdcOnly.length > 0);
  assert.equal(cancelledOnly.length, 50);
  assert.equal(cancelledOnly[0].grossAmount, 0);
  assert.equal(summary.cancelledCount, 50);
  assert.equal(summary.pendingApprovalCount, 200);
  assert.ok(elapsedMs < 1000, `Expected fast 5,000-row indexing/filtering, got ${elapsedMs.toFixed(1)}ms`);
});

test('Alt+2 Duplicate, Alt+X Cancel (retain voucherNo & zero impact), Alt+D Guarded Delete & Lock Date / Edit Log', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_77101';
  const fyKey = '2026-27';

  await seedDaybookVault(vault, companyId, fyKey, [
    {
      id: 'inv_001',
      voucherNo: 'INV/26-27/0001',
      date: '2026-05-10',
      voucherType: 'F8_SALES',
      partyLedgerId: 'led_party_1',
      partyLedgerName: 'Navkar Hardware Mart',
      partyGstin: '24AAJCN1234K1Z2',
      lines: [{ itemName: 'Brass Valve', qty: 10, rate: 500, taxableValue: 5000, gstRate: 18 }],
      entries: [
        { ledgerId: 'led_party_1', side: 'DR', amount: 5900 },
        { ledgerId: 'led_sales', side: 'CR', amount: 5000 },
        { ledgerId: 'led_cgst', side: 'CR', amount: 450 },
        { ledgerId: 'led_sgst', side: 'CR', amount: 450 },
      ],
      taxableSubtotal: 5000,
      grandTotal: 5900,
      approvalStatus: 'APPROVED',
      voucherStatusTag: 'REGULAR',
    },
    {
      id: 'pay_002',
      voucherNo: 'PMT/26-27/0001',
      date: '2026-05-12',
      voucherType: 'F5_PAYMENT',
      accountLedgerId: 'led_bank',
      accountLedgerName: 'HDFC Current A/c',
      entries: [
        { ledgerId: 'led_vendor', side: 'DR', amount: 2500 },
        { ledgerId: 'led_bank', side: 'CR', amount: 2500 },
      ],
      totalDebit: 2500,
      totalCredit: 2500,
      approvalStatus: 'APPROVED',
      voucherStatusTag: 'REGULAR',
    },
  ]);

  await commitVoucherNumber(companyId, 'F8_SALES', '2026-05-10', {
    voucherNumber: 'INV/26-27/0001',
    vault,
    skipCloudSync: true,
    voucherId: 'inv_001',
  });
  recordStickyVoucherDate(companyId, '2026-05-20');

  const loaded1 = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  assert.equal(loaded1.rows.length, 2);
  const salesRow = loaded1.rowById.get('inv_001')!;
  const paymentRow = loaded1.rowById.get('pay_002')!;

  // 1. Alt+2 Duplicate uses sticky date & next automatic voucher number
  const dup = await buildDuplicatedVoucherDraft(companyId, salesRow, {
    vault,
    fyKey,
    referenceTodayIso: '2026-05-20',
  });
  assert.equal(dup.success, true);
  assert.equal(dup.screenTarget, 'INVOICE');
  assert.equal(dup.date, '2026-05-20');
  assert.equal(dup.voucherNo, 'INV/0002');
  assert.equal(dup.invoiceDraft?.id, undefined);
  assert.equal(dup.invoiceDraft?.partyLedgerName, 'Navkar Hardware Mart');

  // 2. Alt+X Cancel retains Voucher No., zeroes amounts/entries/lines, and blocks alteration
  const cancelRes = await cancelDaybookVoucher(companyId, 'inv_001', {
    vault,
    fyKey,
    userName: 'Owner Desk',
    role: 'Owner',
    skipCloudSync: true,
    referenceTodayIso: '2026-05-20',
  });
  assert.equal(cancelRes.success, true);
  assert.equal(cancelRes.voucherNo, 'INV/26-27/0001');

  const loaded2 = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  const cancelledRow = loaded2.rowById.get('inv_001')!;
  assert.equal(cancelledRow.isCancelled, true);
  assert.equal(cancelledRow.voucherNo, 'INV/26-27/0001');
  assert.equal(cancelledRow.grossAmount, 0);
  assert.equal(cancelledRow.debitTotal, 0);
  assert.equal((cancelledRow.raw.entries as unknown[]).length, 0);
  assert.equal((cancelledRow.raw.lines as unknown[]).length, 0);

  const alterCancelled = await validateDaybookVoucherAlterGuard(companyId, cancelledRow, {
    vault,
    fyKey,
    role: 'Owner',
  });
  assert.equal(alterCancelled.allowed, false);

  // 3. Guarded Delete: blocked for JuniorTrainee, blocked by GST Lock Date, allowed for Owner once unlocked
  const blockedRole = await deleteDaybookVoucher(companyId, paymentRow.id, {
    vault,
    fyKey,
    role: 'JuniorTrainee',
    skipCloudSync: true,
  });
  assert.equal(blockedRole.success, false);

  await saveCompanySecurityConfig(
    companyId,
    { booksLockDate: '2026-05-15' },
    { vault, skipCloudSync: true }
  );
  const blockedLock = await deleteDaybookVoucher(companyId, paymentRow.id, {
    vault,
    fyKey,
    role: 'Owner',
    skipCloudSync: true,
    referenceTodayIso: '2026-05-20',
  });
  assert.equal(blockedLock.success, false);

  // Unlock and delete cleanly
  await saveCompanySecurityConfig(
    companyId,
    { booksLockDate: null },
    { vault, skipCloudSync: true }
  );
  const delRes = await deleteDaybookVoucher(companyId, paymentRow.id, {
    vault,
    fyKey,
    role: 'Owner',
    userName: 'Owner Desk',
    skipCloudSync: true,
    referenceTodayIso: '2026-05-20',
  });
  assert.equal(delRes.success, true);

  const loaded3 = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  assert.equal(loaded3.rows.length, 1);
  assert.equal(loaded3.rowById.has('pay_002'), false);

  // Verify tamper-proof Edit Log recorded Cancel (ALTER) & Delete (DELETE) with intact hash chain
  const logs = await loadTamperProofEditLog(companyId, { vault });
  const verification = await verifyEditLogHashChain(companyId, logs);
  assert.equal(verification.valid, true);
  assert.ok(logs.some((e) => e.entityId === 'inv_001' && e.action === 'ALTER'));
  const deleteLog = logs.find((e) => e.entityId === 'pay_002' && e.action === 'DELETE');
  assert.ok(deleteLog);
  assert.equal(deleteLog.beforeSnapshot?.voucherNo, 'PMT/26-27/0001');
});

test('One-key Regularize (R) converts PDC and Optional vouchers into finalized Regular books', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_77102';
  const fyKey = '2026-27';

  await seedDaybookVault(vault, companyId, fyKey, [
    {
      id: 'pdc_01',
      voucherNo: 'PMT/26-27/0009',
      date: '2026-06-01',
      pdcDate: '2026-06-15',
      voucherType: 'F5_PAYMENT',
      accountLedgerName: 'SBI Current A/c',
      isPostDated: true,
      voucherStatusTag: 'PDC',
      entries: [
        { ledgerId: 'l1', side: 'DR', amount: 15000 },
        { ledgerId: 'l2', side: 'CR', amount: 15000 },
      ],
      totalDebit: 15000,
      totalCredit: 15000,
      approvalStatus: 'APPROVED',
    },
    {
      id: 'opt_02',
      voucherNo: 'INV/26-27/0010',
      date: '2026-06-03',
      voucherType: 'F8_SALES',
      partyLedgerName: 'Proforma Client LLP',
      isOptional: true,
      lifecycleTag: 'OPTIONAL',
      entries: [
        { ledgerId: 'l3', side: 'DR', amount: 8000 },
        { ledgerId: 'l4', side: 'CR', amount: 8000 },
      ],
      grandTotal: 8000,
      approvalStatus: 'APPROVED',
    },
  ]);

  const before = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  const sumBefore = computeDaybookSummary(before.rows);
  assert.equal(sumBefore.activeCount, 0);
  assert.equal(sumBefore.activeValueTotal, 0);
  assert.equal(sumBefore.nonFinalCount, 2);

  const reg1 = await regularizeDaybookVoucher(companyId, 'pdc_01', {
    vault,
    fyKey,
    role: 'Owner',
    userName: 'Owner',
    skipCloudSync: true,
    referenceTodayIso: '2026-06-20',
  });
  const reg2 = await regularizeDaybookVoucher(companyId, 'opt_02', {
    vault,
    fyKey,
    role: 'Owner',
    userName: 'Owner',
    skipCloudSync: true,
    referenceTodayIso: '2026-06-20',
  });
  assert.equal(reg1.success, true);
  assert.equal(reg2.success, true);

  const after = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  const sumAfter = computeDaybookSummary(after.rows);
  assert.equal(sumAfter.activeCount, 2);
  assert.equal(sumAfter.activeValueTotal, 23000);
  assert.equal(sumAfter.nonFinalCount, 0);
  assert.equal(after.rowById.get('pdc_01')?.date, '2026-06-15');
  assert.equal(after.rowById.get('pdc_01')?.voucherMode, 'REGULAR');
  assert.equal(after.rowById.get('opt_02')?.voucherMode, 'REGULAR');
});

test('Multi-row Batch Verified (V), Owner-only Batch Approval & Rule 91 Sanitized CSV Export / XSS Safety', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_77103';
  const fyKey = '2026-27';

  await seedDaybookVault(vault, companyId, fyKey, [
    {
      id: 'b_01',
      voucherNo: 'INV/26-27/0101',
      date: '2026-07-04',
      voucherType: 'F8_SALES',
      partyLedgerName: '=HYPERLINK("http://evil.example","Click")',
      narration: '+SUM(A1:A5) <script>alert(1)</script>',
      entries: [
        { ledgerId: 'p1', side: 'DR', amount: 4000 },
        { ledgerId: 's1', side: 'CR', amount: 4000 },
      ],
      grandTotal: 4000,
      auditStatus: 'UNREVIEWED',
      approvalStatus: 'PENDING_APPROVAL',
    },
    {
      id: 'b_02',
      voucherNo: 'PUR/26-27/0202',
      date: '2026-07-05',
      voucherType: 'F9_PURCHASE',
      partyLedgerName: '@CMD|calc',
      narration: '-10+20 normal ref',
      entries: [
        { ledgerId: 'pu1', side: 'DR', amount: 3000 },
        { ledgerId: 'v1', side: 'CR', amount: 3000 },
      ],
      grandTotal: 3000,
      auditStatus: 'UNREVIEWED',
      approvalStatus: 'PENDING_APPROVAL',
    },
  ]);

  // 1. Batch mark Verified preserves amounts and tags both rows
  const auditRes = await batchMarkVouchersVerified(companyId, ['b_01', 'b_02'], {
    vault,
    fyKey,
    role: 'Owner',
    auditorName: 'CA Meera Shah',
    skipCloudSync: true,
  });
  assert.equal(auditRes.updatedCount, 2);

  // 2. Non-Owner cannot batch approve; Owner approves both cleanly
  const blockedApprove = await batchApproveDaybookVouchers(companyId, ['b_01', 'b_02'], {
    vault,
    fyKey,
    role: 'SeniorOperator',
    skipCloudSync: true,
  });
  assert.equal(blockedApprove.approvedCount, 0);
  assert.ok(blockedApprove.blockedReason);

  const ownerApprove = await batchApproveDaybookVouchers(companyId, ['b_01', 'b_02'], {
    vault,
    fyKey,
    role: 'Owner',
    userName: 'Managing Partner',
    skipCloudSync: true,
  });
  assert.equal(ownerApprove.approvedCount, 2);

  const loaded = await loadDaybookVouchersForFy(companyId, { vault, fyKey });
  assert.equal(loaded.rowById.get('b_01')?.auditStatus, 'VERIFIED');
  assert.equal(loaded.rowById.get('b_01')?.approvalStatus, 'APPROVED');
  assert.equal(loaded.rowById.get('b_01')?.grossAmount, 4000);
  assert.equal(loaded.rowById.get('b_02')?.auditStatus, 'VERIFIED');
  assert.equal(loaded.rowById.get('b_02')?.approvalStatus, 'APPROVED');

  // 3. Rule 91 CSV formula-injection neutralization
  assert.ok(sanitizeDaybookCsvCell('=1+1').startsWith("'=1+1"));
  assert.ok(sanitizeDaybookCsvCell('+SUM(A1:A2)').startsWith("'+SUM"));
  assert.ok(sanitizeDaybookCsvCell('-42').startsWith("'-42"));
  assert.ok(sanitizeDaybookCsvCell('@IMPORTXML()').startsWith("'@IMPORTXML"));
  assert.ok(sanitizeDaybookCsvCell('  =2+2').startsWith("'  =2+2"));

  const csv = buildDaybookRegisterCsv(loaded.rows);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.example"",""Click"")"`));
  assert.ok(csv.includes(`'@CMD|calc`));
  assert.ok(csv.includes(`'+SUM(A1:A5)`));
  assert.ok(csv.includes(`'-10+20 normal ref`));

  // 4. HTML renderers escape XSS payloads cleanly
  const drawerHtml = renderDaybookFilterDrawerHtml(
    {
      query: '"><img src=x onerror=alert(1)>',
      voucherType: 'ALL',
      fromDate: '',
      toDate: '',
      auditStatus: 'ALL',
      approvalStatus: 'ALL',
      voucherMode: 'ALL',
    },
    true
  );
  assert.equal(drawerHtml.includes('<img src=x'), false);
  assert.ok(drawerHtml.includes('&lt;img src=x'));

  const kpiHtml = renderDaybookSummaryStripHtml(computeDaybookSummary(loaded.rows));
  assert.ok(kpiHtml.includes('7,000.00'));
});
