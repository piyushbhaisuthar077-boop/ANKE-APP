import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVirtualWindow,
  createVirtualScrollTable,
  fuzzyFilterRecords,
  renderFuzzySelectionList,
} from './anke-list-engine';

// Minimal lightweight DOM element harness for fast Node testing without browser dependencies
class MockElement {
  public tagName: string;
  public _innerHTML = '';
  public textContent = '';
  public value = '';
  public scrollTop = 0;
  public clientHeight = 400;
  public style: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public listeners = new Map<string, Array<(e: unknown) => void>>();
  public childrenMap = new Map<string, MockElement>();
  public focused = false;
  public _classes = new Set<string>();
  public classList = {
    add: (cls: string) => {
      this._classes.add(cls);
    },
    remove: (cls: string) => {
      this._classes.delete(cls);
    },
    toggle: (cls: string, force?: boolean) => {
      if (force === undefined) {
        if (this._classes.has(cls)) {
          this._classes.delete(cls);
          return false;
        }
        this._classes.add(cls);
        return true;
      }
      if (force) this._classes.add(cls);
      else this._classes.delete(cls);
      return force;
    },
    contains: (cls: string) => this._classes.has(cls),
  };

  constructor(tagName = 'DIV') {
    this.tagName = tagName;
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(val: string) {
    this._innerHTML = val;
    if (val.includes('data-anke-vtable-viewport="1"')) {
      const vp = new MockElement('DIV');
      vp.clientHeight = 374; // 34px header + 340px body (10 visible rows at 34px)
      const tbody = new MockElement('TBODY');
      const thead = new MockElement('THEAD');
      vp.childrenMap.set('thead', thead);
      this.childrenMap.set('[data-anke-vtable-viewport="1"]', vp);
      this.childrenMap.set('[data-anke-vtable-body="1"]', tbody);
    }
    if (val.includes('data-anke-fuzzy-list="1"')) {
      const panel = new MockElement('ASIDE');
      if (val.includes('anke-left-drawer')) panel.classList.add('anke-left-drawer');
      if (val.includes('is-hidden')) panel.classList.add('is-hidden');
      const list = new MockElement('DIV');
      list.clientHeight = 360;
      const input = new MockElement('INPUT');
      const count = new MockElement('SPAN');
      const createBtn = new MockElement('BUTTON');
      const closeBtn = new MockElement('BUTTON');
      const contextEl = new MockElement('DIV');
      this.childrenMap.set('[data-anke-fuzzy-panel="1"]', panel);
      this.childrenMap.set('[data-anke-fuzzy-list="1"]', list);
      if (val.includes('data-anke-fuzzy-input="1"')) {
        this.childrenMap.set('[data-anke-fuzzy-input="1"]', input);
      }
      if (val.includes('data-anke-fuzzy-count="1"')) {
        this.childrenMap.set('[data-anke-fuzzy-count="1"]', count);
      }
      if (val.includes('data-anke-fuzzy-create="1"')) {
        this.childrenMap.set('[data-anke-fuzzy-create="1"]', createBtn);
      }
      if (val.includes('data-anke-fuzzy-close="1"')) {
        this.childrenMap.set('[data-anke-fuzzy-close="1"]', closeBtn);
      }
      if (val.includes('data-anke-fuzzy-context="1"')) {
        this.childrenMap.set('[data-anke-fuzzy-context="1"]', contextEl);
      }
    }
  }

  querySelector<T = MockElement>(selector: string): T | null {
    return (this.childrenMap.get(selector) as unknown as T) || null;
  }

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  getBoundingClientRect(): { height: number; width: number; top: number; left: number } {
    return { height: this.tagName === 'THEAD' ? 34 : this.clientHeight, width: 600, top: 0, left: 0 };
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

  dispatch(type: string, eventObj: Record<string, unknown> = {}): void {
    const evt = {
      preventDefault: () => {},
      stopPropagation: () => {},
      target: this,
      ...eventObj,
    };
    for (const fn of this.listeners.get(type) || []) {
      fn(evt);
    }
  }

  focus(): void {
    this.focused = true;
  }
}

describe('Anke Cloud OS — Virtual Scrolling & Smart Fuzzy Search Engine', () => {
  it('computes exact virtual window and spacer geometry for 5,000+ rows', () => {
    const winStart = computeVirtualWindow({
      totalItems: 6000,
      rowHeight: 34,
      viewportHeight: 340,
      scrollTop: 0,
      overscan: 6,
    });
    assert.equal(winStart.startIndex, 0);
    assert.equal(winStart.endIndex, 15);
    assert.equal(winStart.renderedCount, 16);
    assert.equal(winStart.topSpacerHeight, 0);
    assert.equal(winStart.totalHeight, 6000 * 34);

    const winMid = computeVirtualWindow({
      totalItems: 6000,
      rowHeight: 34,
      viewportHeight: 340,
      scrollTop: 2500 * 34,
      overscan: 6,
    });
    assert.equal(winMid.startIndex, 2494);
    assert.equal(winMid.endIndex, 2515);
    assert.equal(winMid.renderedCount, 22);
    assert.equal(winMid.topSpacerHeight, 2494 * 34);
    assert.equal(winMid.bottomSpacerHeight, (6000 - 1 - 2515) * 34);
  });

  it('renders 6,000 rows in <100ms and synchronizes ArrowUp, ArrowDown, PageUp, PageDown, and auto-scroll', () => {
    const rows = Array.from({ length: 6000 }, (_, i) => ({
      id: `VCH-${i + 1}`,
      voucherNo: `INV/26-27/${String(i + 1).padStart(4, '0')}`,
      party: `Party Account ${i + 1}`,
      amount: (i + 1) * 100,
    }));

    const container = new MockElement('DIV');
    const selected: string[] = [];

    const t0 = performance.now();
    const table = createVirtualScrollTable(container as unknown as HTMLElement, {
      items: rows,
      rowHeight: 34,
      viewportHeight: 374,
      overscan: 5,
      columns: [
        { key: 'voucherNo', label: 'Voucher No' },
        { key: 'party', label: 'Party' },
        { key: 'amount', label: 'Amount', align: 'right', numeric: true },
      ],
      onSelectRow: (item) => selected.push(item.id),
    });
    const renderMs = performance.now() - t0;

    assert.ok(renderMs < 100, `Expected <100ms render for 6,000 rows, got ${renderMs.toFixed(2)}ms`);

    const range = table.getVisibleRange();
    assert.ok(range.renderedCount <= 25, `Expected small virtualized DOM window, got ${range.renderedCount}`);
    assert.equal(table.getActiveIndex(), 0);

    const vp = container.querySelector<MockElement>('[data-anke-vtable-viewport="1"]')!;
    const tbody = container.querySelector<MockElement>('[data-anke-vtable-body="1"]')!;
    assert.ok(tbody.innerHTML.includes('INV/26-27/0001'));
    assert.ok(!tbody.innerHTML.includes('INV/26-27/6000'));

    // ArrowDown -> moves highlight to row 1
    vp.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(table.getActiveIndex(), 1);

    // PageDown -> jumps a full viewport page and advances scrollTop automatically
    vp.dispatch('keydown', { key: 'PageDown' });
    const afterPgDn = table.getActiveIndex();
    assert.ok(afterPgDn >= 9, `Expected PageDown jump, got index ${afterPgDn}`);
    assert.ok(vp.scrollTop > 0, 'Expected viewport scrollTop to advance with PageDown');

    // PageUp -> returns upward cleanly
    vp.dispatch('keydown', { key: 'PageUp' });
    assert.equal(table.getActiveIndex(), 1);

    // ArrowUp -> returns to row 0
    vp.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(table.getActiveIndex(), 0);

    // Enter selects focused row
    vp.dispatch('keydown', { key: 'Enter' });
    assert.deepEqual(selected, ['VCH-1']);

    table.destroy();
  });

  it('supports multi-token order-independent fuzzy matching across name, alias, code, phone, GSTIN, and tax rate', () => {
    const records = [
      {
        id: '1',
        name: 'Patel Hardware Distributors',
        alias: 'PHD-GUJ',
        itemCode: 'SKU-401',
        phone: '9825036241',
        gstin: '24AABCP1111F1Z5',
        gstRate: 18,
      },
      {
        id: '2',
        name: 'Patel Agro Foods',
        alias: 'PAF-05',
        itemCode: 'SKU-402',
        phone: '9879100001',
        gstin: '24AABCP2222F1Z8',
        gstRate: 5,
      },
      {
        id: '3',
        name: 'Output CGST',
        alias: 'CGST-OUT',
        itemCode: 'TAX-01',
        phone: '',
        gstin: '',
        gstRate: 9,
      },
      {
        id: '4',
        name: 'Mehta Steel Corp',
        alias: 'MSC',
        itemCode: 'MSC-990',
        phone: '9825099999',
        gstin: '27AABCM3624F1Z2',
        gstRate: 18,
      },
    ];

    const fields = ['name', 'alias', 'itemCode', 'phone', 'gstin', 'gstRate'] as const;

    // Multi-token regardless of word order: "patel 18" and "18 patel"
    const m1 = fuzzyFilterRecords(records, 'patel 18', fields);
    assert.equal(m1.length, 1);
    assert.equal(m1[0].id, '1');

    const m2 = fuzzyFilterRecords(records, '18 patel', fields);
    assert.equal(m2.length, 1);
    assert.equal(m2[0].id, '1');

    // Partial phone / GSTIN match: "3624" matches both Patel (phone) & Mehta (GSTIN)
    const m3 = fuzzyFilterRecords(records, '3624', fields);
    assert.equal(m3.length, 2);
    assert.deepEqual(
      m3.map((r) => r.id).sort(),
      ['1', '4']
    );

    // Acronym match: "ocg" -> "Output CGST"
    const m4 = fuzzyFilterRecords(records, 'ocg', fields);
    assert.equal(m4.length, 1);
    assert.equal(m4[0].name, 'Output CGST');

    // Alias / code match
    const m5 = fuzzyFilterRecords(records, 'msc-990', fields);
    assert.equal(m5.length, 1);
    assert.equal(m5[0].id, '4');
  });

  it('renders Left-Overlay Selection Drawer with contextual hints, auto-highlights top match, and closes cleanly on Enter or Esc', () => {
    const items = [
      {
        id: 'L1',
        name: 'Alpha <script>alert(1)</script> Supplies',
        gstRate: 12,
        phone: '9000011111',
        liveBalance: '₹12,500 Dr',
        pendingBills: '2 bills (₹12,500)',
      },
      {
        id: 'L2',
        name: 'Patel Enterprises',
        gstRate: 18,
        phone: '9825036241',
        liveBalance: '₹84,200 Dr',
        lastRate: '₹420 / NOS',
        pendingBills: '3 bills (₹84,200)',
      },
      {
        id: 'L3',
        name: 'Patel Textiles',
        gstRate: 5,
        phone: '9825077777',
        liveBalance: '₹18,000 Cr',
      },
    ];

    const container = new MockElement('DIV');
    const picked: string[] = [];
    let closedCount = 0;

    const listHandle = renderFuzzySelectionList(container as unknown as HTMLElement, items, {
      title: 'List of Ledger Accounts',
      searchFields: ['name', 'gstRate', 'phone'],
      getLabel: (it) => it.name,
      getSubtitle: (it) => `GST ${it.gstRate}% · ${it.phone}`,
      onSelect: (it) => picked.push(it.id),
      onClose: () => {
        closedCount += 1;
      },
    });

    const panelEl = container.querySelector<MockElement>('[data-anke-fuzzy-panel="1"]')!;
    const listEl = container.querySelector<MockElement>('[data-anke-fuzzy-list="1"]')!;
    const inputEl = container.querySelector<MockElement>('[data-anke-fuzzy-input="1"]')!;
    const contextEl = container.querySelector<MockElement>('[data-anke-fuzzy-context="1"]')!;

    // Verify Rule 100 Left-Overlay Drawer markup & XSS escaping
    assert.ok(container.innerHTML.includes('anke-left-drawer'));
    assert.ok(container.innerHTML.includes('+ Alt+C'));
    assert.equal(listHandle.isOpen(), true);
    assert.ok(!listEl.innerHTML.includes('<script>'));
    assert.ok(listEl.innerHTML.includes('&lt;script&gt;'));
    assert.ok(contextEl.innerHTML.includes('Live Balance'));
    assert.ok(contextEl.innerHTML.includes('₹12,500 Dr'));

    // Move highlight down to index 1 -> contextual hint updates to Patel Enterprises
    listHandle.moveHighlight(1);
    assert.equal(listHandle.getActiveIndex(), 1);
    assert.ok(contextEl.innerHTML.includes('₹84,200 Dr'));
    assert.ok(contextEl.innerHTML.includes('Last Rate to Party'));
    assert.ok(contextEl.innerHTML.includes('Pending Bills'));

    // Type "patel 18" -> must auto-reset highlight to top match (index 0)
    inputEl.value = 'patel 18';
    inputEl.dispatch('input', { target: inputEl });

    assert.equal(listHandle.getFilteredItems().length, 1);
    assert.equal(listHandle.getActiveIndex(), 0);
    assert.equal(listHandle.getActiveItem()?.id, 'L2');

    // Pressing Enter selects top match and closes Left-Overlay Drawer cleanly
    inputEl.dispatch('keydown', { key: 'Enter' });
    assert.deepEqual(picked, ['L2']);
    assert.equal(listHandle.isOpen(), false);
    assert.equal(panelEl.classList.contains('is-hidden'), true);
    assert.equal(closedCount, 1);

    // Re-open drawer, press Escape -> closes cleanly without selecting
    listHandle.open();
    assert.equal(listHandle.isOpen(), true);
    assert.equal(panelEl.classList.contains('is-hidden'), false);
    inputEl.dispatch('keydown', { key: 'Escape' });
    assert.equal(listHandle.isOpen(), false);
    assert.equal(closedCount, 2);

    listHandle.destroy();
  });

  it('virtualizes 5,000+ records inside the Left-Overlay Selection Drawer with zero DOM lag', () => {
    const items = Array.from({ length: 5500 }, (_, i) => ({
      id: `STK-${i + 1}`,
      name: `Stock Master Item ${i + 1}`,
      sku: `SKU-${String(i + 1).padStart(5, '0')}`,
    }));

    const container = new MockElement('DIV');
    const t0 = performance.now();
    const listHandle = renderFuzzySelectionList(container as unknown as HTMLElement, items, {
      title: 'List of Stock Items',
      searchFields: ['name', 'sku'],
      getLabel: (it) => it.name,
      getSubtitle: (it) => it.sku,
      onSelect: () => {},
    });
    const elapsed = performance.now() - t0;

    assert.ok(elapsed < 100, `Expected <100ms drawer mount for 5,500 items, got ${elapsed.toFixed(2)}ms`);
    const range = listHandle.getVisibleRange();
    assert.ok(range.renderedCount <= 30, `Expected virtualized drawer window, got ${range.renderedCount}`);

    listHandle.destroy();
  });
});

