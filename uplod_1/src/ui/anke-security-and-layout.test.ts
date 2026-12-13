import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ANKE_IDLE_LOCK_OPTIONS,
  ANKE_MASKED_CURRENCY_TEXT,
  attachAdaptiveViewportGuard,
  detectViewportTier,
  formatMaskedCurrency,
  initAnkeScreenLock,
  isPrivacyMaskEnabled,
  normalizeIdleLockMinutes,
  renderPrivacyMaskToggleHtml,
  renderScreenLockOverlayHtml,
  subscribePrivacyMask,
  togglePrivacyMask,
} from './anke-security-and-layout';

function createMockElement(initialClasses: string[] = []): HTMLElement & {
  _classes: Set<string>;
  _attrs: Map<string, string>;
} {
  const classes = new Set<string>(initialClasses);
  const attrs = new Map<string, string>();
  return {
    _classes: classes,
    _attrs: attrs,
    clientWidth: 1440,
    classList: {
      add: (...items: string[]) => items.forEach((c) => classes.add(c)),
      remove: (...items: string[]) => items.forEach((c) => classes.delete(c)),
      toggle: (item: string, force?: boolean) => {
        const shouldAdd = typeof force === 'boolean' ? force : !classes.has(item);
        if (shouldAdd) classes.add(item);
        else classes.delete(item);
        return shouldAdd;
      },
      contains: (item: string) => classes.has(item),
    },
    setAttribute: (key: string, val: string) => {
      attrs.set(key, val);
    },
    getAttribute: (key: string) => attrs.get(key) ?? null,
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLElement & {
    _classes: Set<string>;
    _attrs: Map<string, string>;
  };
}

describe('Anke Cloud OS — Security, Privacy Mask & Adaptive Layout (Rules 64 & 89)', () => {
  it('masks sensitive Indian currency figures cleanly without mutating underlying numbers', () => {
    togglePrivacyMask(false);
    assert.equal(isPrivacyMaskEnabled(), false);

    const netProfit = 125450.5;
    const bankOverdraft = -42300.75;

    assert.equal(formatMaskedCurrency(netProfit, false), '₹ 1,25,450.50');
    assert.equal(formatMaskedCurrency(bankOverdraft, false), '-₹ 42,300.75');
    assert.equal(formatMaskedCurrency(bankOverdraft, false, { showDrCr: true }), '₹ 42,300.75 Cr');

    assert.equal(formatMaskedCurrency(netProfit, true), ANKE_MASKED_CURRENCY_TEXT);
    assert.equal(formatMaskedCurrency(bankOverdraft, true), '₹ ••••••');
    assert.equal(netProfit, 125450.5);

    const mockShell = createMockElement(['anke-shell']);
    const events: boolean[] = [];
    const unsub = subscribePrivacyMask((val) => events.push(val));

    assert.equal(togglePrivacyMask(true, { shellEl: mockShell }), true);
    assert.equal(mockShell._classes.has('anke-privacy-masked'), true);
    assert.equal(mockShell._attrs.get('data-anke-privacy-masked'), 'true');
    assert.equal(formatMaskedCurrency(9999), '₹ ••••••');

    const pillOnHtml = renderPrivacyMaskToggleHtml(true);
    assert.ok(pillOnHtml.includes('Privacy Mask: ON'));
    assert.ok(pillOnHtml.includes('aria-pressed="true"'));

    assert.equal(togglePrivacyMask(undefined, { shellEl: mockShell }), false);
    assert.equal(mockShell._classes.has('anke-privacy-masked'), false);
    assert.equal(mockShell._attrs.get('data-anke-privacy-masked'), 'false');
    assert.deepEqual(events, [true, false]);

    unsub();
  });

  it('supports Ctrl+L instant screen lock, PIN verification, and configurable idle auto-lock (0/5/10/15/30 min)', async () => {
    assert.deepEqual([...ANKE_IDLE_LOCK_OPTIONS], [0, 5, 10, 15, 30]);
    assert.equal(normalizeIdleLockMinutes(15), 15);
    assert.equal(normalizeIdleLockMinutes(99), 0);

    const lockHtml = renderScreenLockOverlayHtml('Meridian Traders <img src=x>', {
      idleMinutes: 10,
    });
    assert.ok(lockHtml.includes('Meridian Traders &lt;img src=x&gt;'));
    assert.ok(!lockHtml.includes('<img src=x>'));
    assert.ok(lockHtml.includes('Idle Auto-Lock: 10 min'));
    assert.ok(lockHtml.includes('All unsaved drafts remain intact'));

    const fakeTarget = new EventTarget();
    const lockReasons: string[] = [];
    let unlockCount = 0;

    const controller = initAnkeScreenLock({
      companyName: 'Meridian Traders Pvt Ltd',
      companyPin: '4829',
      idleMinutes: 5,
      minuteDurationMs: 12, // 5 * 12ms = 60ms deterministic idle window in unit test
      activityTarget: fakeTarget,
      onLock: (reason) => lockReasons.push(reason),
      onUnlock: () => {
        unlockCount += 1;
      },
    });

    assert.equal(controller.isLocked(), false);
    assert.equal(controller.getIdleMinutes(), 5);

    // Trigger Ctrl+L manual lock via synthetic KeyboardEvent on activityTarget
    const ctrlL = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'l',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
    });
    fakeTarget.dispatchEvent(ctrlL);
    assert.equal(controller.isLocked(), true);
    assert.deepEqual(lockReasons, ['manual']);

    // Wrong PIN must keep workspace locked
    assert.equal(await controller.unlockWithPin('0000'), false);
    assert.equal(controller.isLocked(), true);

    // Correct PIN unlocks cleanly and resumes idle timer
    assert.equal(await controller.unlockWithPin('4829'), true);
    assert.equal(controller.isLocked(), false);
    assert.equal(unlockCount, 1);

    // Wait for deterministic idle timeout (60ms -> wait 110ms)
    await new Promise((resolve) => setTimeout(resolve, 110));
    assert.equal(controller.isLocked(), true);
    assert.deepEqual(lockReasons, ['manual', 'idle']);

    // Setting idleMinutes to 0 (Off) disables auto-lock after unlock
    assert.equal(await controller.unlockWithPin('4829'), true);
    assert.equal(controller.setIdleMinutes(0), 0);
    await new Promise((resolve) => setTimeout(resolve, 110));
    assert.equal(controller.isLocked(), false);

    controller.destroy();
  });

  it('classifies Desktop, Tablet, and Mobile tiers accurately and manages collapsible mobile navigation', () => {
    assert.equal(detectViewportTier(1440), 'desktop');
    assert.equal(detectViewportTier(1025), 'desktop');
    assert.equal(detectViewportTier(1024), 'tablet');
    assert.equal(detectViewportTier(768), 'tablet');
    assert.equal(detectViewportTier(767), 'mobile');
    assert.equal(detectViewportTier(390), 'mobile');

    const mockShell = createMockElement(['anke-shell']);
    const transitions: string[] = [];

    const guard = attachAdaptiveViewportGuard(mockShell, {
      initialWidth: 1440,
      onTierChange: (state) => transitions.push(`${state.tier}:${state.navExpanded}`),
    });

    assert.equal(guard.getState().tier, 'desktop');
    assert.equal(guard.getState().isTouchLayout, false);
    assert.equal(mockShell._classes.has('anke-vp-desktop'), true);
    // Desktop ignores mobile nav drawer toggle
    assert.equal(guard.toggleMobileNav(true), false);

    // Switch to tablet
    const tabletState = guard.refresh(900);
    assert.equal(tabletState.tier, 'tablet');
    assert.equal(tabletState.isTouchLayout, true);
    assert.equal(mockShell._classes.has('anke-vp-tablet'), true);
    assert.equal(mockShell._classes.has('anke-vp-desktop'), false);

    // Switch to mobile and expand collapsible navigation
    const mobileState = guard.refresh(390);
    assert.equal(mobileState.tier, 'mobile');
    assert.equal(mockShell._classes.has('anke-vp-mobile'), true);
    assert.equal(guard.toggleMobileNav(true), true);
    assert.equal(mockShell._classes.has('anke-nav-open'), true);

    // Returning to desktop automatically collapses mobile nav and restores full-width desktop layout
    const backToDesktop = guard.refresh(1366);
    assert.equal(backToDesktop.tier, 'desktop');
    assert.equal(backToDesktop.navExpanded, false);
    assert.equal(mockShell._classes.has('anke-nav-open'), false);
    assert.equal(mockShell._classes.has('anke-vp-desktop'), true);
    assert.ok(transitions.includes('mobile:true'));

    guard.destroy();
    assert.equal(mockShell._classes.has('anke-vp-desktop'), false);
  });
});
