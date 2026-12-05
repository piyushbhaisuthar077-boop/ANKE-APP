import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANKE_DEMO_BADGE_LABEL,
  ANKE_DEMO_COMPANY_ID,
  buildDemoSandboxDataset,
  exitDemoSandboxCompany,
  isDemoSandboxActive,
  launchDemoSandboxCompany,
  mountDemoSandboxBadge,
  mountWithAnkeErrorBoundary,
  renderDemoSandboxBadgeHtml,
  resetDemoSandboxCompany,
} from './anke-sandbox-and-guard';
import {
  AnkeAccountingEngine,
  validateDateWithinFinancialYear,
  validateDoubleEntry,
} from './anke-accounting-engine';
import { AnkeVaultEngine } from './anke-vault-engine';

class MockBoundaryElement {
  public _innerHTML = '';
  public listeners = new Map<string, Array<(e: unknown) => void>>();
  public childrenMap = new Map<string, MockBoundaryElement>();

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(val: string) {
    this._innerHTML = val;
    this.childrenMap.clear();
    if (val.includes('data-anke-boundary-reload="1"')) {
      this.childrenMap.set('[data-anke-boundary-reload="1"]', new MockBoundaryElement());
    }
    if (val.includes('data-anke-boundary-secondary="1"')) {
      this.childrenMap.set('[data-anke-boundary-secondary="1"]', new MockBoundaryElement());
    }
    if (val.includes('data-anke-sandbox-reset="1"')) {
      this.childrenMap.set('[data-anke-sandbox-reset="1"]', new MockBoundaryElement());
    }
    if (val.includes('data-anke-sandbox-exit="1"')) {
      this.childrenMap.set('[data-anke-sandbox-exit="1"]', new MockBoundaryElement());
    }
  }

  querySelector<T = MockBoundaryElement>(selector: string): T | null {
    return (this.childrenMap.get(selector) as unknown as T) || null;
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    const arr = this.listeners.get(type) || [];
    this.listeners.set(
      type,
      arr.filter((f) => f !== fn)
    );
  }

  click(): void {
    const evt = { preventDefault() {}, stopPropagation() {} };
    for (const fn of this.listeners.get('click') || []) {
      fn(evt);
    }
  }
}

describe('Anke Cloud OS — Module Error Boundary & Demo Sandbox (Rules 90 & 93)', () => {
  it('Rule 90: catches synchronous & async module crashes, escapes error text, and recovers via Reset & Reload Module', async () => {
    const container = new MockBoundaryElement();
    let shouldCrash = true;
    let resetHookCalls = 0;
    const reportedErrors: string[] = [];

    const handle = mountWithAnkeErrorBoundary(
      container as unknown as HTMLElement,
      'F8: Sales Register',
      (el) => {
        if (shouldCrash) {
          throw new Error('Malformed row <script>alert(1)</script> in voucher list');
        }
        el.innerHTML = '<div data-healthy="1">Sales Register Healthy</div>';
      },
      {
        onBeforeReset: () => {
          resetHookCalls += 1;
          shouldCrash = false;
        },
        onError: (err) => {
          reportedErrors.push(err.message);
        },
      }
    );

    // 1. Synchronous crash caught cleanly without throwing; matte recovery card rendered
    assert.equal(handle.hasError(), true);
    assert.equal(handle.getAttemptCount(), 1);
    assert.equal(reportedErrors.length, 1);
    assert.ok(container.innerHTML.includes('class="anke-error-boundary"'));
    assert.ok(container.innerHTML.includes('F8: Sales Register'));
    assert.ok(container.innerHTML.includes('Reset &amp; Reload Module'));
    assert.ok(container.innerHTML.includes('anke-btn anke-btn-primary'));
    assert.ok(!container.innerHTML.includes('<script>'));
    assert.ok(container.innerHTML.includes('&lt;script&gt;'));

    // 2. Clicking "Reset & Reload Module" runs onBeforeReset and heals the module cleanly
    const reloadBtn = container.querySelector<MockBoundaryElement>('[data-anke-boundary-reload="1"]')!;
    reloadBtn.click();

    assert.equal(resetHookCalls, 1);
    assert.equal(handle.hasError(), false);
    assert.equal(handle.getAttemptCount(), 2);
    assert.ok(container.innerHTML.includes('Sales Register Healthy'));
    handle.destroy();

    // 3. Async rejected render is also safely caught by the boundary
    const asyncContainer = new MockBoundaryElement();
    const asyncHandle = mountWithAnkeErrorBoundary(
      asyncContainer as unknown as HTMLElement,
      'GST Reconciliation',
      async () => {
        throw new Error('Async vault decode interrupted');
      }
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(asyncHandle.hasError(), true);
    assert.ok(asyncContainer.innerHTML.includes('Async vault decode interrupted'));
    asyncHandle.destroy();
  });

  it('Rule 93: seeds balanced Indian GST Demo Sandbox (CMP_DEMO), isolates it from real vaults, and resets cleanly', async () => {
    const vault = new AnkeVaultEngine();
    const engine = new AnkeAccountingEngine();

    // 1. Seed a real business company vault (CMP_10001) to prove zero cross-contamination
    const liveCompanyState = {
      company: {
        id: 'CMP_10001',
        name: 'Real Business Live Corp',
        fyStart: '2026-04-01',
        fyEnd: '2027-03-31',
      },
      ledgers: [
        { id: 'LIVE_CASH', name: 'Cash', group: 'Cash-in-Hand', openingBalance: 99000, openingType: 'Dr' },
        { id: 'LIVE_CAP', name: 'Capital', group: 'Capital Account', openingBalance: 99000, openingType: 'Cr' },
      ],
      stockItems: [],
      vouchers: [],
    };
    await engine.persistStateToEncryptedVault('CMP_10001', liveCompanyState, {
      vault,
      skipCloudSync: true,
    });

    // 2. Verify seed dataset contents & accounting integrity
    const seed = buildDemoSandboxDataset('2026-06-15');
    assert.equal(seed.company?.companyId, ANKE_DEMO_COMPANY_ID);
    assert.equal(seed.stockItems?.length, 5);
    assert.ok(seed.stockItems!.every((item) => Boolean(item.hsn) && Number(item.gstRate) > 0));

    const ledgerNames = new Set((seed.ledgers || []).map((l) => l.name));
    for (const requiredLedger of [
      'Cash',
      'HDFC Bank Current A/c',
      'Sales Account',
      'Purchase Account',
      'Output CGST',
      'Output SGST',
      'Output IGST',
      'Input CGST',
      'Input SGST',
      'Input IGST',
    ]) {
      assert.ok(ledgerNames.has(requiredLedger), `Missing demo ledger: ${requiredLedger}`);
    }

    const voucherTypes = new Set((seed.vouchers || []).map((v) => v.type));
    for (const requiredType of ['SALES', 'PURCHASE', 'RECEIPT', 'PAYMENT', 'JOURNAL']) {
      assert.ok(voucherTypes.has(requiredType), `Missing demo voucher type: ${requiredType}`);
    }

    // Every single demo voucher must pass strict Dr === Cr (₹0.01) & active FY date validation
    for (const vch of seed.vouchers || []) {
      const deCheck = validateDoubleEntry(vch.entries);
      assert.equal(deCheck.valid, true, `Voucher ${vch.voucherNo} failed double-entry: ${deCheck.errors.join(', ')}`);
      const dateCheck = validateDateWithinFinancialYear(String(vch.date || ''), seed.company);
      assert.equal(dateCheck.valid, true, `Voucher ${vch.voucherNo} date failed FY check: ${dateCheck.reason}`);
    }

    // 3. Launch Demo Sandbox into isolated CMP_DEMO encrypted vault
    const badgeContainer = new MockBoundaryElement();
    const session = await launchDemoSandboxCompany({
      vault,
      accountingEngine: engine,
      referenceIsoDate: '2026-06-15',
      previousCompanyId: 'CMP_10001',
      badgeContainer: badgeContainer as unknown as HTMLElement,
    });

    assert.equal(session.companyId, ANKE_DEMO_COMPANY_ID);
    assert.equal(session.isDemoMode, true);
    assert.equal(session.badgeLabel, ANKE_DEMO_BADGE_LABEL);
    assert.equal(session.previousCompanyId, 'CMP_10001');
    assert.equal(isDemoSandboxActive(), true);
    assert.ok(badgeContainer.innerHTML.includes(ANKE_DEMO_BADGE_LABEL));
    assert.ok(badgeContainer.innerHTML.includes('Reset Sandbox'));

    // Verify exact Trial Balance Dr === Cr equilibrium across all CMP_DEMO ledgers
    let totalDr = 0;
    let totalCr = 0;
    for (const led of session.state.ledgers || []) {
      const bal = engine.getLedgerClosingBalance(led.id);
      if (bal.side === 'Dr') totalDr += bal.amount;
      else totalCr += bal.amount;
    }
    assert.equal(Math.round(totalDr * 100), Math.round(totalCr * 100));

    // Verify sandbox never enqueued cloud sync items for live Drive vault
    assert.equal(vault.getSyncStatus().pendingCount, 0);

    // 4. Mutate CMP_DEMO with practice voucher + auto-draft, then run one-click resetDemoSandboxCompany()
    const mutatedState = {
      ...session.state,
      vouchers: [
        ...(session.state.vouchers || []),
        {
          id: 'DEMO_PRACTICE_TEMP',
          voucherNo: 'JRN/DEMO/9999',
          type: 'JOURNAL',
          date: '2026-05-01',
          entries: [
            { ledgerId: 'DEMO_LED_CASH', side: 'Dr' as const, amount: 500 },
            { ledgerId: 'DEMO_LED_BANK', side: 'Cr' as const, amount: 500 },
          ],
        },
      ],
    };
    await engine.persistStateToEncryptedVault(ANKE_DEMO_COMPANY_ID, mutatedState, {
      vault,
      skipCloudSync: true,
    });
    await vault.saveEncryptedAutoDraft(ANKE_DEMO_COMPANY_ID, 'SALES', { party: 'Temp Practice' });

    const resetSession = await resetDemoSandboxCompany({
      vault,
      accountingEngine: engine,
      referenceIsoDate: '2026-06-15',
    });

    assert.equal(resetSession.state.vouchers?.length, seed.vouchers?.length);
    assert.equal(engine.getVoucherById('DEMO_PRACTICE_TEMP'), null);
    assert.equal(await vault.recoverAutoDraft(ANKE_DEMO_COMPANY_ID, 'SALES'), null);

    // 5. Real live business vault CMP_10001 must remain 100% intact
    const liveReloaded = await engine.loadStateFromEncryptedVault('CMP_10001', {
      vault,
      fy: '2026_27',
    });
    assert.equal(liveReloaded?.company?.name, 'Real Business Live Corp');
    assert.equal(liveReloaded?.ledgers?.length, 2);
    assert.equal(engine.getLedgerClosingBalance('LIVE_CASH').amount, 99000);

    // 6. Badge HTML & Exit Sandbox restore previousCompanyId cleanly
    const badgeHtml = renderDemoSandboxBadgeHtml({ showExitButton: true });
    assert.ok(badgeHtml.includes('DEMO SANDBOX MODE'));
    assert.ok(badgeHtml.includes('Exit Sandbox'));

    let exitedTo: string | null = null;
    const badgeHandle = mountDemoSandboxBadge(badgeContainer as unknown as HTMLElement, {
      vault,
      accountingEngine: engine,
      onExit: (prevId) => {
        exitedTo = prevId;
      },
    });
    badgeContainer.querySelector<MockBoundaryElement>('[data-anke-sandbox-exit="1"]')!.click();
    assert.equal(exitedTo, 'CMP_10001');
    assert.equal(isDemoSandboxActive(), false);
    assert.equal(exitDemoSandboxCompany(), null);

    badgeHandle.destroy();
    vault.cancelPendingTimers();
  });
});
