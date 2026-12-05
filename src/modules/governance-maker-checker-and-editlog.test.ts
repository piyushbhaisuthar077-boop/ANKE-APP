import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register minimal no-op CSS loader so Node unit tests can import modules referencing anke-ui-kit.ts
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

// Polyfill minimal localStorage for Node.js test execution
const memoryStore = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => memoryStore.get(k) ?? null,
      setItem: (k: string, v: string) => memoryStore.set(k, String(v)),
      removeItem: (k: string) => memoryStore.delete(k),
      clear: () => memoryStore.clear(),
      key: (idx: number) => Array.from(memoryStore.keys())[idx] ?? null,
      get length() {
        return memoryStore.size;
      },
    },
    configurable: true,
  });
}

const { AnkeVaultEngine } = await import('../core/anke-vault-engine.ts');
const { persistCompanyProfile } = await import('./company-manager.ts');
const { saveCompanyFeatureConfig, clearCompanyFeatureConfigCache } = await import(
  './company-features-f11.ts'
);
const {
  ANKE_EDIT_LOG_GENESIS_HASH,
  appendTamperProofEditLog,
  approvePendingItems,
  computeSnapshotFieldDiffs,
  filterEditLogEntries,
  filterFinalizedRecords,
  loadPendingApprovalQueue,
  loadTamperProofEditLog,
  rejectPendingItem,
  renderBeforeAfterDiffHtml,
  renderEditLogFilterDrawerHtml,
  renderEditLogViewerShellHtml,
  renderMakerCheckerQueueHtml,
  submitForMakerCheckerApproval,
  verifyEditLogHashChain,
} = await import('./governance-maker-checker-and-editlog.ts');

describe('Anke Cloud OS — Maker-Checker Approval Workflow & Tamper-Proof Edit Log (Rules 11, 62, 67)', () => {
  it('tags non-Owner mutations PENDING_APPROVAL when F11 enableMakerChecker is true, excludes them from finalized summaries, and enforces Owner approve/reject with mandatory note', async () => {
    clearCompanyFeatureConfigCache();
    const vault = new AnkeVaultEngine();

    const created = await persistCompanyProfile(
      {
        name: 'Aarav Industrial Valves Pvt Ltd',
        mailingName: 'Aarav Valves',
        address: 'Makarpura GIDC, Vadodara',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '390010',
        mobile: '9825077889',
        email: 'books@aaravvalves.in',
        gstin: '',
        pan: 'AABCA4321K',
        fyStart: '2026-04-01',
        passcode: '6204',
      },
      { vault, skipCloudSync: true }
    );
    const companyId = created.companyId;
    const fyKey = '2026_27';

    // Enable Maker-Checker in F11 Company Features
    await saveCompanyFeatureConfig(
      companyId,
      { enableMakerChecker: true, enableEditLog: true },
      { vault, skipCloudSync: true }
    );

    // 1. SeniorOperator creates a Sales voucher -> must become PENDING_APPROVAL
    const pendingSales = await submitForMakerCheckerApproval(
      companyId,
      {
        kind: 'VOUCHER',
        entityType: 'Sales',
        entityId: 'VCH_101',
        action: 'CREATE',
        userName: 'Kiran Patel',
        role: 'SeniorOperator',
        beforeSnapshot: null,
        record: {
          id: 'VCH_101',
          voucherNo: 'INV/26-27/0001',
          type: 'Sales',
          date: '2026-05-10',
          partyName: 'Mehta Infra Projects',
          totalAmount: 59000,
          gstRate: 18,
        },
      },
      { vault, fyKey, skipCloudSync: true }
    );
    assert.equal(pendingSales.approvalStatus, 'PENDING_APPROVAL');

    // 2. JuniorTrainee creates a Ledger master -> must become PENDING_APPROVAL
    const pendingLedger = await submitForMakerCheckerApproval(
      companyId,
      {
        kind: 'MASTER',
        entityType: 'Ledger',
        entityId: 'LED_NEW_1',
        action: 'CREATE',
        userName: 'Riya Shah',
        role: 'JuniorTrainee',
        masterBucket: 'ledgers',
        beforeSnapshot: null,
        record: {
          id: 'LED_NEW_1',
          name: 'Mehta Infra Projects',
          group: 'Sundry Debtors',
          openingBalance: 12000,
          openingType: 'Dr',
        },
      },
      { vault, fyKey, skipCloudSync: true }
    );
    assert.equal(pendingLedger.approvalStatus, 'PENDING_APPROVAL');

    // 3. Owner creates a Receipt voucher -> immediately APPROVED
    const ownerReceipt = await submitForMakerCheckerApproval(
      companyId,
      {
        kind: 'VOUCHER',
        entityType: 'Receipt',
        entityId: 'VCH_102',
        action: 'CREATE',
        userName: 'Vikram Desai',
        role: 'Owner',
        beforeSnapshot: null,
        record: {
          id: 'VCH_102',
          voucherNo: 'REC/26-27/0001',
          type: 'Receipt',
          date: '2026-05-11',
          partyName: 'Mehta Infra Projects',
          totalAmount: 25000,
        },
      },
      { vault, fyKey, skipCloudSync: true }
    );
    assert.equal(ownerReceipt.approvalStatus, 'APPROVED');

    // 4. Finalized financial summaries must exclude PENDING_APPROVAL vouchers
    const vouchersRaw = await vault.loadVaultPartition(companyId, 'vouchers', { fy: fyKey });
    const allVouchers = (vouchersRaw?.vouchers ?? []) as Array<Record<string, unknown>>;
    assert.equal(allVouchers.length, 2);
    const finalizedBefore = filterFinalizedRecords(allVouchers);
    assert.equal(finalizedBefore.length, 1);
    assert.equal(finalizedBefore[0].id, 'VCH_102');

    // 5. Approval Queue lists both pending items
    const queue = await loadPendingApprovalQueue(companyId, { vault, fyKey });
    assert.equal(queue.length, 2);

    // 6. Non-Owner cannot approve or reject
    const staffApproveAttempt = await approvePendingItems(companyId, [queue[0].id], {
      vault,
      fyKey,
      reviewerName: 'Kiran Patel',
      reviewerRole: 'SeniorOperator',
      skipCloudSync: true,
    });
    assert.equal(staffApproveAttempt.approvedCount, 0);
    assert.ok(staffApproveAttempt.blockedReason);

    // 7. Rejecting without a mandatory rejection note is blocked
    const emptyReject = await rejectPendingItem(companyId, 'LED_NEW_1', '   ', {
      vault,
      fyKey,
      reviewerName: 'Vikram Desai',
      reviewerRole: 'Owner',
      skipCloudSync: true,
    });
    assert.equal(emptyReject.rejected, false);
    assert.ok(emptyReject.blockedReason?.includes('mandatory'));

    // 8. Owner rejects pending Ledger with mandatory note
    const rejectedLedger = await rejectPendingItem(
      companyId,
      'LED_NEW_1',
      'Missing GSTIN and state code on party ledger',
      {
        vault,
        fyKey,
        reviewerName: 'Vikram Desai',
        reviewerRole: 'Owner',
        skipCloudSync: true,
      }
    );
    assert.equal(rejectedLedger.rejected, true);
    assert.equal(rejectedLedger.rejectionNote, 'Missing GSTIN and state code on party ledger');

    // Verify rejected ledger stays excluded from finalized records
    const mastersAfterReject = await vault.loadVaultPartition(companyId, 'masters');
    const ledgersAfterReject = (mastersAfterReject?.ledgers ?? []) as Array<Record<string, unknown>>;
    assert.equal(filterFinalizedRecords(ledgersAfterReject).length, 0);
    assert.equal(ledgersAfterReject[0].approvalStatus, 'REJECTED');

    // 9. Owner batch-approves pending Sales voucher
    const approved = await approvePendingItems(companyId, ['VCH_101'], {
      vault,
      fyKey,
      reviewerName: 'Vikram Desai',
      reviewerRole: 'Owner',
      skipCloudSync: true,
    });
    assert.equal(approved.approvedCount, 1);

    // Queue is now completely empty and VCH_101 enters finalized summaries
    const queueAfter = await loadPendingApprovalQueue(companyId, { vault, fyKey });
    assert.equal(queueAfter.length, 0);

    const vouchersAfter = await vault.loadVaultPartition(companyId, 'vouchers', { fy: fyKey });
    const finalizedAfter = filterFinalizedRecords(
      (vouchersAfter?.vouchers ?? []) as Array<Record<string, unknown>>
    );
    assert.equal(finalizedAfter.length, 2);

    // 10. All 5 lifecycle actions (3 creates + 1 reject + 1 approve) form a valid SHA-256 hash chain
    const chain = await loadTamperProofEditLog(companyId, { vault });
    assert.equal(chain.length, 5);
    const verification = await verifyEditLogHashChain(companyId, chain);
    assert.equal(verification.valid, true);
    assert.equal(verification.chainedEntries, 5);
  });

  it('maintains monotonic per-entity versions and SHA-256 hash chaining, detecting any retroactive snapshot tampering', async () => {
    const vault = new AnkeVaultEngine();
    const companyId = 'CMP_10099';

    const v1 = await appendTamperProofEditLog(
      companyId,
      {
        userName: 'Kiran Patel',
        role: 'SeniorOperator',
        entityType: 'Sales',
        entityId: 'INV_9001',
        action: 'CREATE',
        beforeSnapshot: null,
        afterSnapshot: { voucherNo: 'INV/001', amount: 10000, party: 'Surya Traders' },
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(v1.versionNo, 1);
    assert.equal(v1.prevHash, ANKE_EDIT_LOG_GENESIS_HASH);
    assert.equal(v1.entryHash.length, 64);

    const v2 = await appendTamperProofEditLog(
      companyId,
      {
        userName: 'Vikram Desai',
        role: 'Owner',
        entityType: 'Sales',
        entityId: 'INV_9001',
        action: 'ALTER',
        beforeSnapshot: { voucherNo: 'INV/001', amount: 10000, party: 'Surya Traders' },
        afterSnapshot: { voucherNo: 'INV/001', amount: 11800, party: 'Surya Traders', gstRate: 18 },
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.prevHash, v1.entryHash);

    const v3 = await appendTamperProofEditLog(
      companyId,
      {
        userName: 'Vikram Desai',
        role: 'Owner',
        entityType: 'Sales',
        entityId: 'INV_9001',
        action: 'DELETE',
        beforeSnapshot: { voucherNo: 'INV/001', amount: 11800, party: 'Surya Traders', gstRate: 18 },
        afterSnapshot: null,
        note: 'Cancelled duplicate entry',
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(v3.versionNo, 3);
    assert.equal(v3.prevHash, v2.entryHash);

    const loaded = await loadTamperProofEditLog(companyId, { vault });
    const intact = await verifyEditLogHashChain(companyId, loaded);
    assert.equal(intact.valid, true);
    assert.equal(intact.latestHash, v3.entryHash);

    // Simulate tampering on v2 snapshot amount (11800 -> 11801)
    const tampered = loaded.map((rec, idx) =>
      idx === 1
        ? {
            ...rec,
            afterSnapshot: { ...(rec.afterSnapshot ?? {}), amount: 11801 },
          }
        : rec
    );
    const checkTampered = await verifyEditLogHashChain(companyId, tampered);
    assert.equal(checkTampered.valid, false);
    assert.deepEqual(checkTampered.tamperedIndices, [1]);
    assert.deepEqual(checkTampered.brokenEntryIds, [v2.id]);
  });

  it('computes accurate Before vs After diffs, filters Edit Log entries, and escapes HTML against XSS', async () => {
    const diffs = computeSnapshotFieldDiffs(
      { voucherNo: 'INV/001', amount: 10000, narration: 'Old note', removedField: 'Legacy' },
      { voucherNo: 'INV/001', amount: 12500, narration: 'Updated note', gstin: '24AABCA4321K1Z5' }
    );

    const byField = new Map(diffs.map((d) => [d.field, d]));
    assert.equal(byField.get('amount')?.status, 'CHANGED');
    assert.equal(byField.get('gstin')?.status, 'ADDED');
    assert.equal(byField.get('removedField')?.status, 'REMOVED');
    assert.equal(byField.get('voucherNo')?.status, 'UNCHANGED');
    // Changed items sort before Unchanged items
    assert.equal(diffs[0].status, 'CHANGED');
    assert.equal(diffs[diffs.length - 1].status, 'UNCHANGED');

    // Filter checks
    const vault = new AnkeVaultEngine();
    const companyId = 'CMP_10100';
    const e1 = await appendTamperProofEditLog(
      companyId,
      {
        userName: 'Kiran Patel',
        role: 'SeniorOperator',
        entityType: 'Sales',
        entityId: 'INV_55',
        action: 'CREATE',
        beforeSnapshot: null,
        afterSnapshot: { party: 'Surya Metals', amount: 45000 },
        timestamp: '2026-05-05T10:00:00.000Z',
      },
      { vault, skipCloudSync: true }
    );
    const e2 = await appendTamperProofEditLog(
      companyId,
      {
        userName: 'Vikram Desai',
        role: 'Owner',
        entityType: 'Purchase',
        entityId: 'PUR_88',
        action: 'APPROVE',
        beforeSnapshot: { approvalStatus: 'PENDING_APPROVAL' },
        afterSnapshot: { approvalStatus: 'APPROVED' },
        timestamp: '2026-06-12T10:00:00.000Z',
      },
      { vault, skipCloudSync: true }
    );

    const all = [e1, e2];
    assert.equal(filterEditLogEntries(all, { action: 'APPROVE' }).length, 1);
    assert.equal(filterEditLogEntries(all, { role: 'SeniorOperator' }).length, 1);
    assert.equal(filterEditLogEntries(all, { fromDate: '2026-06-01' }).length, 1);
    assert.equal(filterEditLogEntries(all, { query: 'INV_55' }).length, 1);

    // XSS escaping verification across all renderers
    const xssPayload = '<script>alert("xss")</script>';
    const diffHtml = renderBeforeAfterDiffHtml(
      computeSnapshotFieldDiffs({ party: xssPayload }, { party: 'Clean Party' }),
      { title: xssPayload, note: xssPayload }
    );
    assert.ok(!diffHtml.includes(xssPayload));
    assert.ok(diffHtml.includes('&lt;script&gt;'));

    const queueHtml = renderMakerCheckerQueueHtml({
      companyId,
      companyName: xssPayload,
      items: [],
      selectedIds: new Set(),
      activeIndex: -1,
      inspectedItem: null,
      rejectingItemId: null,
    });
    assert.ok(!queueHtml.includes(xssPayload));
    assert.ok(queueHtml.includes('Approval Queue is Clear'));

    const viewerHtml = renderEditLogViewerShellHtml({
      companyId,
      companyName: xssPayload,
      verification: await verifyEditLogHashChain(companyId, all),
      filteredCount: 2,
      selectedRecord: e1,
    });
    assert.ok(!viewerHtml.includes(xssPayload));
    assert.ok(viewerHtml.includes('SHA-256 Chain Verified'));

    const drawerHtml = renderEditLogFilterDrawerHtml({ query: xssPayload }, ['Sales', 'Purchase']);
    assert.ok(!drawerHtml.includes(xssPayload));
  });
});
