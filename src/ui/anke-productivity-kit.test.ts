import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ANKE_NARRATION_PHRASES,
  attachSmartNarrationInput,
  closeSplitCompareWorkspace,
  getNarrationSuggestions,
  isSplitCompareOpen,
  renderActionableEmptyState,
  renderActionableEmptyStateHtml,
  toggleSplitCompareWorkspace,
} from './anke-productivity-kit';

// Lightweight DOM harness for fast, hermetic Node unit tests (no browser required)
class MockNode {
  public tagName: string;
  public parentElement: MockNode | null = null;
  public childNodes: MockNode[] = [];
  public _innerHTML = '';
  public textContent = '';
  public value = '';
  public className = '';
  public attributes = new Map<string, string>();
  public listeners = new Map<string, Array<(e: unknown) => void>>();
  public ownerDocument: MockDocument;
  public _classes = new Set<string>();
  public focused = false;

  public classList = {
    add: (...classes: string[]) => {
      for (const c of classes) this._classes.add(c);
      this.className = Array.from(this._classes).join(' ');
    },
    remove: (...classes: string[]) => {
      for (const c of classes) this._classes.delete(c);
      this.className = Array.from(this._classes).join(' ');
    },
    contains: (c: string) => this._classes.has(c),
  };

  constructor(tagName: string, ownerDocument: MockDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(val: string) {
    this._innerHTML = val;
    this.childNodes = [];
    // Hydrate key queried elements when HTML templates are assigned
    if (val.includes('data-anke-split-title="1"')) {
      const titleEl = new MockNode('DIV', this.ownerDocument);
      titleEl.setAttribute('data-anke-split-title', '1');
      const subEl = new MockNode('DIV', this.ownerDocument);
      subEl.setAttribute('data-anke-split-sub', '1');
      const closeBtn = new MockNode('BUTTON', this.ownerDocument);
      closeBtn.setAttribute('data-anke-split-close', '1');
      const bodyEl = new MockNode('DIV', this.ownerDocument);
      bodyEl.setAttribute('data-anke-split-body', '1');
      this.appendChild(titleEl);
      this.appendChild(subEl);
      this.appendChild(closeBtn);
      this.appendChild(bodyEl);
    }
    if (val.includes('data-anke-empty-state="1"')) {
      const section = new MockNode('SECTION', this.ownerDocument);
      section.setAttribute('data-anke-empty-state', '1');
      const cta = new MockNode('BUTTON', this.ownerDocument);
      cta.setAttribute('data-anke-empty-cta', '1');
      section.appendChild(cta);
      if (val.includes('data-anke-empty-secondary="1"')) {
        const secBtn = new MockNode('BUTTON', this.ownerDocument);
        secBtn.setAttribute('data-anke-empty-secondary', '1');
        section.appendChild(secBtn);
      }
      this.appendChild(section);
    }
  }

  appendChild(node: MockNode): MockNode {
    if (node.parentElement) {
      node.parentElement.removeChild(node);
    }
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  removeChild(node: MockNode): MockNode {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentElement = null;
    }
    return node;
  }

  remove(): void {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  contains(node: MockNode): boolean {
    if (this === node) return true;
    return this.childNodes.some((c) => c.contains(node));
  }

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  removeAttribute(k: string): void {
    this.attributes.delete(k);
  }

  querySelector<T = MockNode>(selector: string): T | null {
    const attrMatch = /^\[([^=\]]+)="([^"]+)"\]$/.exec(selector.trim());
    if (!attrMatch) return null;
    const [, attrName, attrVal] = attrMatch;
    const walk = (node: MockNode): MockNode | null => {
      for (const child of node.childNodes) {
        if (child.getAttribute(attrName) === attrVal) return child;
        const nested = walk(child);
        if (nested) return nested;
      }
      return null;
    };
    return walk(this) as unknown as T | null;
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

  dispatchEvent(evt: Record<string, unknown>): boolean {
    const type = String(evt.type || '');
    for (const fn of this.listeners.get(type) || []) {
      fn(evt);
    }
    return !evt.defaultPrevented;
  }

  dispatch(type: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const evt: Record<string, unknown> = {
      type,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
      target: this,
      ...extra,
    };
    this.dispatchEvent(evt);
    return evt;
  }

  focus(): void {
    this.focused = true;
  }

  setSelectionRange(_start: number, _end: number): void {
    // No-op in mock input
  }
}

class MockDocument {
  createElement(tag: string): MockNode {
    return new MockNode(tag, this);
  }
  querySelector(): null {
    return null;
  }
}

describe('Anke Cloud OS — Productivity Kit (Rules 21, 22, 95, 96 & 97)', () => {
  it('Split-Screen Compare Mode (Rule 95): preserves live primary nodes, swaps secondary view, and closes cleanly on Esc or toggle', () => {
    const doc = new MockDocument();
    const winListeners = new Map<string, Array<(e: unknown) => void>>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;

    (globalThis as Record<string, unknown>).document = doc;
    (globalThis as Record<string, unknown>).window = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        const arr = winListeners.get(type) || [];
        arr.push(fn);
        winListeners.set(type, arr);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        const arr = winListeners.get(type) || [];
        winListeners.set(
          type,
          arr.filter((f) => f !== fn)
        );
      },
    };

    try {
      const primaryContainer = doc.createElement('div');
      const liveVoucherForm = doc.createElement('form');
      liveVoucherForm.setAttribute('data-live-voucher', '1');
      primaryContainer.appendChild(liveVoucherForm);

      let firstCleanupCalled = 0;
      let closedCount = 0;

      // 1. Open Split Compare Mode with Party Ledger
      const handle = toggleSplitCompareWorkspace(
        primaryContainer as unknown as HTMLElement,
        (body) => {
          body.innerHTML = '<table><tr><td>Opening Bal: ₹24,500 Dr</td></tr></table>';
          return () => {
            firstCleanupCalled += 1;
          };
        },
        'Party Ledger <Patel Hardware>',
        {
          subtitle: 'Sundry Debtors · FY 26-27',
          onClose: () => {
            closedCount += 1;
          },
        }
      );

      assert.equal(handle.isOpen(), true);
      assert.equal(isSplitCompareOpen(primaryContainer as unknown as HTMLElement), true);
      assert.equal(primaryContainer.classList.contains('anke-split-host'), true);
      // Primary live form node must remain intact (moved, never recreated)
      assert.equal(
        (handle.primaryPaneEl as unknown as MockNode).childNodes[0],
        liveVoucherForm
      );
      // Title must be XSS-escaped
      assert.ok(
        (handle.secondaryPaneEl as unknown as MockNode).innerHTML.includes(
          'Party Ledger &lt;Patel Hardware&gt;'
        )
      );
      assert.ok(
        !(handle.secondaryPaneEl as unknown as MockNode).innerHTML.includes('<Patel Hardware>')
      );
      assert.ok(
        (handle.secondaryBodyEl as unknown as MockNode).innerHTML.includes('Opening Bal: ₹24,500 Dr')
      );

      // 2. Switch secondary pane to Pending Bills without closing primary form
      toggleSplitCompareWorkspace(
        primaryContainer as unknown as HTMLElement,
        () => '<div>Pending Bills: INV/26-27/0014</div>',
        'Pending Bills'
      );
      assert.equal(firstCleanupCalled, 1);
      assert.equal(handle.getTitle(), 'Pending Bills');
      assert.ok(
        (handle.secondaryBodyEl as unknown as MockNode).innerHTML.includes('INV/26-27/0014')
      );

      // 3. Pressing Escape closes Split Compare cleanly and restores live primary node
      const escEvt = {
        key: 'Escape',
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      };
      for (const fn of winListeners.get('keydown') || []) fn(escEvt);

      assert.equal(handle.isOpen(), false);
      assert.equal(isSplitCompareOpen(primaryContainer as unknown as HTMLElement), false);
      assert.equal(closedCount, 1);
      assert.equal(primaryContainer.childNodes.length, 1);
      assert.equal(primaryContainer.childNodes[0], liveVoucherForm);

      // 4. Re-open and close via second toggle with same title
      const second = toggleSplitCompareWorkspace(
        primaryContainer as unknown as HTMLElement,
        () => '<div>Daybook Snapshot</div>',
        'Daybook'
      );
      assert.equal(second.isOpen(), true);
      toggleSplitCompareWorkspace(
        primaryContainer as unknown as HTMLElement,
        () => '<div>Daybook Snapshot</div>',
        'Daybook'
      );
      assert.equal(second.isOpen(), false);
      assert.equal(closeSplitCompareWorkspace(primaryContainer as unknown as HTMLElement), false);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });

  it('Smart Narration Dictionary & Repeat Helpers (Rules 21, 22 & 96): supports Ctrl+R, Alt+R, ArrowDown+Enter, and non-blocking typing', () => {
    const doc = new MockDocument();
    const wrapper = doc.createElement('div');
    const input = doc.createElement('input');
    wrapper.appendChild(input);

    let activeParty = 'Patel Hardware';
    const partyHistory: Record<string, string[]> = {
      'Patel Hardware': ['NEFT Ref HDFC998120 against Inv 0041', 'Goods sold on credit (30 days)'],
      'Mehta Steel': ['RTGS Ref ICIC772201 steel coil lot'],
    };
    const appliedEvents: Array<{ value: string; source: string }> = [];

    // Verify all required core dictionary phrases exist
    for (const phrase of [
      'NEFT Ref ',
      'UPI Ref ',
      'RTGS Ref ',
      'Cheque No. ',
      'Cash Received',
      'Goods sold on credit',
    ]) {
      assert.ok(
        DEFAULT_ANKE_NARRATION_PHRASES.includes(phrase),
        `Missing required dictionary phrase: ${phrase}`
      );
    }

    const narrationHandle = attachSmartNarrationInput(
      input as unknown as HTMLInputElement,
      {
        lastVoucherNarration: 'Being GST sales billed for August dispatch',
        getPartyName: () => activeParty,
        getPartyNarrations: (p) => (p ? partyHistory[p] || [] : []),
        onApply: (value, source) => appliedEvents.push({ value, source }),
      }
    );

    // 1. Ctrl+R immediately fills previous saved voucher narration
    const ctrlREvt = input.dispatch('keydown', { key: 'r', ctrlKey: true, altKey: false });
    assert.equal(ctrlREvt.defaultPrevented, true);
    assert.equal(input.value, 'Being GST sales billed for August dispatch');
    assert.equal(appliedEvents.at(-1)?.source, 'ctrl-r');

    // 2. Alt+R immediately fills last narration for currently selected Party/Ledger
    const altREvt = input.dispatch('keydown', { key: 'r', altKey: true, ctrlKey: false });
    assert.equal(altREvt.defaultPrevented, true);
    assert.equal(input.value, 'NEFT Ref HDFC998120 against Inv 0041');
    assert.equal(appliedEvents.at(-1)?.source, 'alt-r');

    // Switching party dynamically updates Alt+R target
    activeParty = 'Mehta Steel';
    input.dispatch('keydown', { key: 'r', altKey: true, ctrlKey: false });
    assert.equal(input.value, 'RTGS Ref ICIC772201 steel coil lot');

    // 3. Typing "upi" surfaces dictionary match without blocking normal typing or Enter
    input.value = 'upi';
    input.dispatch('input');
    assert.equal(narrationHandle.isOpen(), true);
    const upiMatches = narrationHandle.getSuggestions();
    assert.equal(upiMatches[0]?.text, 'UPI Ref ');

    // Plain Enter BEFORE ArrowDown must NOT hijack normal typing/form flow
    const plainEnter = input.dispatch('keydown', { key: 'Enter' });
    assert.equal(plainEnter.defaultPrevented, false);
    assert.equal(input.value, 'upi');

    // Backspace is never intercepted
    const bsEvt = input.dispatch('keydown', { key: 'Backspace' });
    assert.equal(bsEvt.defaultPrevented, false);

    // 4. ArrowDown + Enter selects the highlighted suggestion cleanly
    const downEvt = input.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(downEvt.defaultPrevented, true);
    const selectEnter = input.dispatch('keydown', { key: 'Enter' });
    assert.equal(selectEnter.defaultPrevented, true);
    assert.equal(input.value, 'UPI Ref ');
    assert.equal(narrationHandle.isOpen(), false);
    assert.equal(appliedEvents.at(-1)?.source, 'autocomplete');

    // 5. Escape hides open suggestions without erasing typed text
    input.value = 'neft';
    input.dispatch('input');
    assert.equal(narrationHandle.isOpen(), true);
    const escEvt = input.dispatch('keydown', { key: 'Escape' });
    assert.equal(escEvt.defaultPrevented, true);
    assert.equal(narrationHandle.isOpen(), false);
    assert.equal(input.value, 'neft');

    // Pure ranker check for party + XSS-safe dictionary suggestions
    const creditMatches = getNarrationSuggestions('credit', {
      partyNarrations: ['<script>alert(1)</script> credit note'],
    });
    assert.ok(creditMatches.some((s) => s.text === 'Goods sold on credit'));

    narrationHandle.destroy();
  });

  it('Zero-Dead-End Actionable Empty States (Rule 97): renders matte Ivory card, Maroon CTA, Alt+C badge, wires clicks, and escapes HTML', () => {
    const doc = new MockDocument();
    const container = doc.createElement('div');
    let primaryClicks = 0;
    let secondaryClicks = 0;

    const handle = renderActionableEmptyState(container as unknown as HTMLElement, {
      title: 'No <Sales> Invoices Yet',
      message: 'Start billing customers with automatic GST & round-off.',
      onAction: () => {
        primaryClicks += 1;
      },
      secondaryLabel: 'Load Demo Sandbox',
      secondaryShortcut: 'F3',
      onSecondaryAction: () => {
        secondaryClicks += 1;
      },
    });

    assert.ok(handle.html.includes('class="anke-empty-state '));
    assert.ok(handle.html.includes('class="anke-btn anke-btn-primary"'));
    assert.ok(handle.html.includes('+ Create First Entry'));
    assert.ok(handle.html.includes('Alt+C'));
    assert.ok(handle.html.includes('No &lt;Sales&gt; Invoices Yet'));
    assert.ok(!handle.html.includes('No <Sales> Invoices Yet'));

    const ctaBtn = container.querySelector<MockNode>('[data-anke-empty-cta="1"]')!;
    const secondaryBtn = container.querySelector<MockNode>('[data-anke-empty-secondary="1"]')!;
    ctaBtn.dispatch('click');
    secondaryBtn.dispatch('click');

    assert.equal(primaryClicks, 1);
    assert.equal(secondaryClicks, 1);

    // Pure HTML renderer works standalone without a container
    const standalone = renderActionableEmptyStateHtml({
      title: 'Empty Daybook',
      message: 'No vouchers posted for the selected period.',
      compact: true,
    });
    assert.ok(standalone.includes('is-compact'));
    assert.ok(standalone.includes('+ Create First Entry'));
    assert.ok(standalone.includes('Alt+C'));

    handle.destroy();
  });
});
