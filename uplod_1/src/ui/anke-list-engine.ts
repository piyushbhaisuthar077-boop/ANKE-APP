/**
 * ANKE CLOUD OS — VIRTUAL SCROLLING & SMART FUZZY SEARCH ENGINE
 * Enforces Rules 2, 3, 18, 19, 65, 66, 91, 92, and 97 from PROJECT_ARCHITECTURE.md.
 *
 * High-speed UI utilities:
 * 1. `createVirtualScrollTable(container, options)` — Virtualized viewport table rendering
 *    only visible rows + overscan buffer for 5,000+ rows (<100ms) with synchronized
 *    ArrowUp / ArrowDown / PageUp / PageDown keyboard focus & auto-scroll.
 * 2. `fuzzyFilterRecords(items, query, searchFields)` — Multi-token order-independent
 *    fuzzy/partial/acronym search across name, alias, item code, phone, GSTIN, tax rate, etc.
 * 3. `renderFuzzySelectionList(container, items, config)` — 60-30-10 Matte Corporate Palette
 *    selection list that auto-highlights the top match on every keystroke for instant Enter selection.
 */

// ============================================================================
// Shared Escaping Helper (Rule 91)
// ============================================================================

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// 1. Virtual Scrolling Engine for 5,000+ Rows (Rule 18)
// ============================================================================

export interface AnkeVirtualWindowInput {
  totalItems: number;
  rowHeight: number;
  viewportHeight: number;
  scrollTop: number;
  overscan?: number;
}

export interface AnkeVirtualWindowRange {
  startIndex: number;
  endIndex: number;
  renderedCount: number;
  visibleCount: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  totalHeight: number;
}

/**
 * Pure O(1) virtual window calculator. Determines the exact visible slice plus
 * overscan buffer and spacer heights so DOM node count stays tiny even at 50,000+ rows.
 */
export function computeVirtualWindow(input: AnkeVirtualWindowInput): AnkeVirtualWindowRange {
  const totalItems = Math.max(0, Math.floor(input.totalItems || 0));
  const rowHeight = Math.max(16, Number(input.rowHeight) || 34);
  const viewportHeight = Math.max(rowHeight, Number(input.viewportHeight) || 420);
  const overscan = Math.max(0, Math.floor(input.overscan ?? 8));
  const totalHeight = totalItems * rowHeight;

  if (totalItems === 0) {
    return {
      startIndex: 0,
      endIndex: -1,
      renderedCount: 0,
      visibleCount: Math.max(1, Math.floor(viewportHeight / rowHeight)),
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
      totalHeight: 0,
    };
  }

  const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
  const clampedScrollTop = Math.max(0, Math.min(maxScrollTop, Number(input.scrollTop) || 0));
  const visibleCount = Math.max(1, Math.ceil(viewportHeight / rowHeight));
  const firstVisible = Math.floor(clampedScrollTop / rowHeight);
  const lastVisible = Math.min(totalItems - 1, firstVisible + visibleCount - 1);

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(totalItems - 1, lastVisible + overscan);
  const renderedCount = endIndex >= startIndex ? endIndex - startIndex + 1 : 0;

  const topSpacerHeight = startIndex * rowHeight;
  const bottomSpacerHeight = Math.max(0, (totalItems - 1 - endIndex) * rowHeight);

  return {
    startIndex,
    endIndex,
    renderedCount,
    visibleCount,
    topSpacerHeight,
    bottomSpacerHeight,
    totalHeight,
  };
}

export interface AnkeVirtualColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  numeric?: boolean;
  headerClass?: string;
  cellClass?: string;
  renderCell?: (item: T, index: number) => string;
}

export interface AnkeVirtualTableOptions<T> {
  items: readonly T[];
  columns: readonly AnkeVirtualColumn<T>[];
  rowHeight?: number;
  viewportHeight?: number;
  overscan?: number;
  initialActiveIndex?: number;
  ariaLabel?: string;
  getRowId?: (item: T, index: number) => string;
  renderRowCells?: (item: T, index: number) => string;
  emptyTitle?: string;
  emptySubtitle?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onActiveIndexChange?: (index: number, item: T | null) => void;
  onSelectRow?: (item: T, index: number) => void;
  onAlterRow?: (item: T, index: number) => void;
  onEscape?: () => void;
}

export interface AnkeVirtualTableHandle<T> {
  setItems: (nextItems: readonly T[], resetActive?: boolean) => void;
  setActiveIndex: (index: number, ensureVisible?: boolean) => void;
  getActiveIndex: () => number;
  getActiveItem: () => T | null;
  scrollToIndex: (index: number) => void;
  getVisibleRange: () => AnkeVirtualWindowRange;
  refresh: () => void;
  focus: () => void;
  destroy: () => void;
}

export function createVirtualScrollTable<T>(
  container: HTMLElement,
  options: AnkeVirtualTableOptions<T>
): AnkeVirtualTableHandle<T> {
  let items: readonly T[] = Array.isArray(options.items) ? options.items : [];
  const columns = options.columns || [];
  const rowHeight = Math.max(20, Number(options.rowHeight) || 34);
  const overscan = Math.max(2, Math.floor(options.overscan ?? 8));
  const fallbackViewportHeight = Math.max(rowHeight * 4, Number(options.viewportHeight) || 420);

  let activeIndex = items.length > 0
    ? Math.max(0, Math.min(items.length - 1, options.initialActiveIndex ?? 0))
    : -1;
  let lastWindow: AnkeVirtualWindowRange = computeVirtualWindow({
    totalItems: items.length,
    rowHeight,
    viewportHeight: fallbackViewportHeight,
    scrollTop: 0,
    overscan,
  });
  let scrollRafId: number | null = null;
  let destroyed = false;

  const colCount = Math.max(1, columns.length);
  const alignClass = (align?: 'left' | 'right' | 'center'): string => {
    if (align === 'right') return 'anke-vtable-align-right';
    if (align === 'center') return 'anke-vtable-align-center';
    return 'anke-vtable-align-left';
  };

  const theadCellsHtml = columns
    .map(
      (col) =>
        `<th scope="col" class="${alignClass(col.align)} ${col.headerClass ? escapeHtml(col.headerClass) : ''}">${escapeHtml(col.label)}</th>`
    )
    .join('');

  container.innerHTML = `
    <div
      class="anke-vtable-shell"
      data-anke-vtable="1"
    >
      <div
        class="anke-vtable-viewport"
        tabindex="0"
        role="grid"
        aria-label="${escapeHtml(options.ariaLabel || 'Anke Accounting Register')}"
        aria-rowcount="${items.length}"
        data-anke-vtable-viewport="1"
      >
        <table class="anke-table anke-vtable">
          <thead>
            <tr>${theadCellsHtml}</tr>
          </thead>
          <tbody data-anke-vtable-body="1"></tbody>
        </table>
      </div>
    </div>
  `;

  const viewportEl = container.querySelector<HTMLElement>('[data-anke-vtable-viewport="1"]')!;
  const tbodyEl = container.querySelector<HTMLElement>('[data-anke-vtable-body="1"]')!;

  if (options.viewportHeight && options.viewportHeight > 0) {
    viewportEl.style.maxHeight = `${options.viewportHeight}px`;
  }

  const getEffectiveViewportHeight = (): number => {
    const measured = viewportEl.clientHeight;
    if (measured > rowHeight) return measured;
    return fallbackViewportHeight;
  };

  const getHeaderOffset = (): number => {
    const thead = viewportEl.querySelector('thead');
    const h = thead ? thead.getBoundingClientRect().height : 0;
    return h > 0 ? h : 34;
  };

  const renderCellsForItem = (item: T, index: number): string => {
    if (options.renderRowCells) {
      return options.renderRowCells(item, index);
    }
    const rec = item as unknown as Record<string, unknown>;
    return columns
      .map((col) => {
        const content = col.renderCell
          ? col.renderCell(item, index)
          : escapeHtml(rec?.[col.key] ?? '');
        const classes = [
          alignClass(col.align),
          col.numeric ? 'anke-num' : '',
          col.cellClass || '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<td class="${classes}">${content}</td>`;
      })
      .join('');
  };

  const renderVisibleRows = (): void => {
    if (destroyed) return;
    viewportEl.setAttribute('aria-rowcount', String(items.length));

    if (items.length === 0) {
      lastWindow = computeVirtualWindow({
        totalItems: 0,
        rowHeight,
        viewportHeight: getEffectiveViewportHeight(),
        scrollTop: 0,
        overscan,
      });
      const actionBtnHtml =
        options.emptyActionLabel
          ? `<button type="button" class="anke-btn anke-btn-primary anke-btn-sm anke-vtable-empty-btn" data-anke-vtable-empty-action="1">${escapeHtml(options.emptyActionLabel)}</button>`
          : '';
      tbodyEl.innerHTML = `
        <tr class="anke-vtable-empty-row">
          <td colspan="${colCount}">
            <div class="anke-vtable-empty">
              <div class="anke-vtable-empty-title">${escapeHtml(options.emptyTitle || 'No records available')}</div>
              <div class="anke-vtable-empty-sub">${escapeHtml(options.emptySubtitle || 'Create a new entry or adjust your search filter to view records.')}</div>
              ${actionBtnHtml}
            </div>
          </td>
        </tr>
      `;
      return;
    }

    const bodyViewportHeight = Math.max(rowHeight, getEffectiveViewportHeight() - getHeaderOffset());
    const win = computeVirtualWindow({
      totalItems: items.length,
      rowHeight,
      viewportHeight: bodyViewportHeight,
      scrollTop: viewportEl.scrollTop,
      overscan,
    });
    lastWindow = win;

    const rowsHtml: string[] = [];

    if (win.topSpacerHeight > 0) {
      rowsHtml.push(
        `<tr class="anke-vtable-spacer" aria-hidden="true"><td colspan="${colCount}" style="height:${win.topSpacerHeight}px"></td></tr>`
      );
    }

    for (let idx = win.startIndex; idx <= win.endIndex; idx += 1) {
      const item = items[idx];
      const isActive = idx === activeIndex;
      const rowId = options.getRowId ? escapeHtml(options.getRowId(item, idx)) : String(idx);
      rowsHtml.push(
        `<tr
          class="anke-vtable-row ${isActive ? 'anke-row-active is-active' : ''}"
          role="row"
          aria-rowindex="${idx + 1}"
          aria-selected="${isActive ? 'true' : 'false'}"
          data-anke-vrow-index="${idx}"
          data-anke-vrow-id="${rowId}"
          style="height:${rowHeight}px"
        >${renderCellsForItem(item, idx)}</tr>`
      );
    }

    if (win.bottomSpacerHeight > 0) {
      rowsHtml.push(
        `<tr class="anke-vtable-spacer" aria-hidden="true"><td colspan="${colCount}" style="height:${win.bottomSpacerHeight}px"></td></tr>`
      );
    }

    tbodyEl.innerHTML = rowsHtml.join('');
  };

  const ensureIndexVisible = (index: number): void => {
    if (index < 0 || index >= items.length) return;
    const bodyViewportHeight = Math.max(rowHeight, getEffectiveViewportHeight() - getHeaderOffset());
    const rowTop = index * rowHeight;
    const rowBottom = rowTop + rowHeight;
    const currentTop = viewportEl.scrollTop;
    const currentBottom = currentTop + bodyViewportHeight;

    if (rowTop < currentTop) {
      viewportEl.scrollTop = rowTop;
    } else if (rowBottom > currentBottom) {
      viewportEl.scrollTop = Math.max(0, rowBottom - bodyViewportHeight);
    }
  };

  const setActiveIndex = (nextIndex: number, ensureVisible = true): void => {
    if (items.length === 0) {
      activeIndex = -1;
      renderVisibleRows();
      options.onActiveIndexChange?.(-1, null);
      return;
    }

    const clamped = Math.max(0, Math.min(items.length - 1, Math.floor(nextIndex)));
    const changed = clamped !== activeIndex;
    activeIndex = clamped;

    if (ensureVisible) {
      ensureIndexVisible(activeIndex);
    }
    renderVisibleRows();

    if (changed) {
      options.onActiveIndexChange?.(activeIndex, items[activeIndex] ?? null);
    }
  };

  const scrollToIndex = (index: number): void => {
    if (items.length === 0) return;
    const clamped = Math.max(0, Math.min(items.length - 1, Math.floor(index)));
    viewportEl.scrollTop = clamped * rowHeight;
    renderVisibleRows();
  };

  const onScroll = (): void => {
    if (destroyed) return;
    if (typeof requestAnimationFrame === 'function') {
      if (scrollRafId !== null) return;
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null;
        renderVisibleRows();
      });
    } else {
      renderVisibleRows();
    }
  };

  const onKeydown = (e: KeyboardEvent): void => {
    if (destroyed) return;
    const key = e.key;
    const isMod = e.ctrlKey || e.metaKey;

    if (key === 'Escape') {
      if (options.onEscape) {
        e.preventDefault();
        e.stopPropagation();
        options.onEscape();
      }
      return;
    }

    if (items.length === 0) return;

    const bodyViewportHeight = Math.max(rowHeight, getEffectiveViewportHeight() - getHeaderOffset());
    const pageStep = Math.max(1, Math.floor(bodyViewportHeight / rowHeight) - 1);

    if (key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex(activeIndex < 0 ? 0 : activeIndex + 1, true);
      return;
    }

    if (key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex(activeIndex <= 0 ? 0 : activeIndex - 1, true);
      return;
    }

    if (key === 'PageDown') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex((activeIndex < 0 ? 0 : activeIndex) + pageStep, true);
      return;
    }

    if (key === 'PageUp') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex((activeIndex < 0 ? 0 : activeIndex) - pageStep, true);
      return;
    }

    if (key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex(0, true);
      return;
    }

    if (key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex(items.length - 1, true);
      return;
    }

    if (isMod && key === 'Enter') {
      if (activeIndex >= 0 && items[activeIndex] !== undefined && options.onAlterRow) {
        e.preventDefault();
        e.stopPropagation();
        options.onAlterRow(items[activeIndex], activeIndex);
      }
      return;
    }

    if (key === 'Enter' && !isMod && !e.altKey && !e.shiftKey) {
      if (activeIndex >= 0 && items[activeIndex] !== undefined && options.onSelectRow) {
        e.preventDefault();
        e.stopPropagation();
        options.onSelectRow(items[activeIndex], activeIndex);
      }
    }
  };

  const onBodyClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (target.closest('[data-anke-vtable-empty-action="1"]')) {
      options.onEmptyAction?.();
      return;
    }

    const row = target.closest<HTMLElement>('[data-anke-vrow-index]');
    if (!row) return;
    const idx = Number(row.getAttribute('data-anke-vrow-index'));
    if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) return;
    setActiveIndex(idx, false);
    viewportEl.focus();
  };

  const onBodyDblClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>('[data-anke-vrow-index]');
    if (!row) return;
    const idx = Number(row.getAttribute('data-anke-vrow-index'));
    if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) return;
    setActiveIndex(idx, false);
    options.onSelectRow?.(items[idx], idx);
  };

  viewportEl.addEventListener('scroll', onScroll, { passive: true });
  viewportEl.addEventListener('keydown', onKeydown);
  tbodyEl.addEventListener('click', onBodyClick);
  tbodyEl.addEventListener('dblclick', onBodyDblClick);

  // Initial synchronous render
  renderVisibleRows();

  return {
    setItems: (nextItems: readonly T[], resetActive = true): void => {
      items = Array.isArray(nextItems) ? nextItems : [];
      if (items.length === 0) {
        activeIndex = -1;
        viewportEl.scrollTop = 0;
      } else if (resetActive) {
        activeIndex = 0;
        viewportEl.scrollTop = 0;
      } else {
        activeIndex = Math.max(0, Math.min(items.length - 1, activeIndex < 0 ? 0 : activeIndex));
      }
      renderVisibleRows();
      options.onActiveIndexChange?.(activeIndex, activeIndex >= 0 ? items[activeIndex] : null);
    },
    setActiveIndex,
    getActiveIndex: () => activeIndex,
    getActiveItem: () => (activeIndex >= 0 && activeIndex < items.length ? items[activeIndex] : null),
    scrollToIndex,
    getVisibleRange: () => ({ ...lastWindow }),
    refresh: () => renderVisibleRows(),
    focus: () => viewportEl.focus(),
    destroy: () => {
      destroyed = true;
      if (scrollRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
      viewportEl.removeEventListener('scroll', onScroll);
      viewportEl.removeEventListener('keydown', onKeydown);
      tbodyEl.removeEventListener('click', onBodyClick);
      tbodyEl.removeEventListener('dblclick', onBodyDblClick);
    },
  };
}

// ============================================================================
// 2. Smart Fuzzy Search & Auto-Highlight Filter (Rule 19)
// ============================================================================

export type AnkeFuzzySearchFields<T> =
  | ReadonlyArray<keyof T | string>
  | ((item: T) => ReadonlyArray<string | number | null | undefined>);

export interface AnkeFuzzyScoredRecord<T> {
  item: T;
  score: number;
  originalIndex: number;
}

const DEFAULT_FUZZY_FIELDS: ReadonlyArray<string> = [
  'name',
  'label',
  'alias',
  'code',
  'itemCode',
  'sku',
  'phone',
  'mobile',
  'gstin',
  'hsn',
  'sac',
  'gstRate',
  'taxRate',
  'group',
  'voucherNo',
  'number',
];

function extractSearchValues<T>(item: T, searchFields?: AnkeFuzzySearchFields<T>): string[] {
  if (item === null || item === undefined) return [];
  if (typeof item === 'string' || typeof item === 'number') {
    return [String(item)];
  }
  if (typeof searchFields === 'function') {
    const raw = searchFields(item);
    return raw
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
      .map((v) => String(v));
  }

  const record = item as unknown as Record<string, unknown>;
  const fields =
    Array.isArray(searchFields) && searchFields.length > 0
      ? searchFields
      : DEFAULT_FUZZY_FIELDS;

  const out: string[] = [];
  for (const field of fields) {
    const key = String(field);
    let val: unknown;
    if (key.includes('.')) {
      val = key.split('.').reduce<unknown>((acc, part) => {
        if (acc && typeof acc === 'object') {
          return (acc as Record<string, unknown>)[part];
        }
        return undefined;
      }, record);
    } else {
      val = record[key];
    }

    if (val === null || val === undefined) continue;
    if (Array.isArray(val)) {
      for (const entry of val) {
        if (entry !== null && entry !== undefined && String(entry).trim() !== '') {
          out.push(String(entry));
        }
      }
    } else {
      const str = String(val).trim();
      if (str) out.push(str);
    }
  }
  return out;
}

function normalizeTokenText(text: string): string {
  return text.toLowerCase().trim();
}

function compactAlphaNum(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Scores a single query token against a single candidate field string.
 * Returns `0` when the token does not match, or a positive relevance score (higher is better).
 */
function scoreTokenAgainstField(token: string, fieldRaw: string, isPrimaryField: boolean): number {
  const field = normalizeTokenText(fieldRaw);
  if (!field) return 0;

  const primaryBoost = isPrimaryField ? 12 : 0;

  // 1. Exact full-field match (e.g., "18" == "18", "cash" == "cash")
  if (field === token) {
    return 120 + primaryBoost;
  }

  // 2. Prefix match at start of field
  if (field.startsWith(token)) {
    return 95 + primaryBoost;
  }

  // 3. Word-boundary prefix match (e.g., "cgst" in "Output CGST", "traders" in "Patel Traders")
  const words = field.split(/[\s\-_/.,()]+/).filter(Boolean);
  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    const w = words[wIdx];
    if (w === token) return 90 + primaryBoost - Math.min(8, wIdx);
    if (w.startsWith(token)) return 80 + primaryBoost - Math.min(8, wIdx);
  }

  // 4. Direct contiguous substring match (e.g., "3624" inside phone/GSTIN, "18" inside "18%")
  const subIdx = field.indexOf(token);
  if (subIdx >= 0) {
    return Math.max(55, 72 - Math.min(15, subIdx)) + primaryBoost;
  }

  // 5. Separator-stripped match (e.g., "18%" vs "18", "9825-3624" vs "98253624")
  const compactTok = compactAlphaNum(token);
  const compactFld = compactAlphaNum(field);
  if (compactTok.length > 0 && compactFld.length > 0) {
    if (compactFld === compactTok) return 112 + primaryBoost;
    if (compactFld.startsWith(compactTok)) return 88 + primaryBoost;
    if (compactFld.includes(compactTok)) return 64 + primaryBoost;
  }

  // 6. Acronym / initial-letter match (e.g., "ocg" -> "Output CGST", "sd" -> "Sundry Debtors")
  if (words.length >= 2 && compactTok.length >= 2) {
    const initials = words.map((w) => w[0]).join('');
    if (initials.startsWith(compactTok)) {
      return 62 + primaryBoost;
    }
    // Mixed initials + word prefix (e.g., "ocg" matching "o" from "Output" + "cg" from "CGST")
    let tPos = 0;
    let matchedWords = 0;
    for (const w of words) {
      if (tPos >= compactTok.length) break;
      if (w[0] === compactTok[tPos]) {
        matchedWords += 1;
        let wi = 0;
        while (wi < w.length && tPos < compactTok.length && w[wi] === compactTok[tPos]) {
          wi += 1;
          tPos += 1;
        }
      }
    }
    if (tPos === compactTok.length && matchedWords >= 2) {
      return 58 + primaryBoost;
    }
  }

  // 7. Ordered fuzzy subsequence match for non-numeric text tokens (e.g., "ptl" -> "Patel")
  // Purely numeric tokens require contiguous match (above) so "18" doesn't randomly match "10080".
  const isPureNumeric = /^\d+$/.test(compactTok);
  if (!isPureNumeric && compactTok.length >= 2 && compactFld.length >= compactTok.length) {
    let ti = 0;
    let firstHit = -1;
    let lastHit = -1;
    let consecutive = 0;
    let maxConsecutive = 0;
    let prevHit = -2;

    for (let fi = 0; fi < compactFld.length && ti < compactTok.length; fi += 1) {
      if (compactFld[fi] === compactTok[ti]) {
        if (firstHit === -1) firstHit = fi;
        lastHit = fi;
        if (fi === prevHit + 1) {
          consecutive += 1;
        } else {
          consecutive = 1;
        }
        if (consecutive > maxConsecutive) maxConsecutive = consecutive;
        prevHit = fi;
        ti += 1;
      }
    }

    if (ti === compactTok.length) {
      const span = Math.max(1, lastHit - firstHit + 1);
      const densityBonus = Math.round((compactTok.length / span) * 18);
      return 28 + densityBonus + Math.min(10, maxConsecutive * 3) + primaryBoost;
    }
  }

  return 0;
}

/**
 * Scores and filters records using multi-token order-independent fuzzy/partial matching.
 * Every whitespace-separated token in `query` must match at least one searchable field.
 */
export function fuzzyScoreRecords<T>(
  items: readonly T[],
  query: string,
  searchFields?: AnkeFuzzySearchFields<T>
): AnkeFuzzyScoredRecord<T>[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const tokens = String(query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return items.map((item, originalIndex) => ({ item, score: 1, originalIndex }));
  }

  const scored: AnkeFuzzyScoredRecord<T>[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const values = extractSearchValues(item, searchFields);
    if (values.length === 0) continue;

    let totalScore = 0;
    let matchedAll = true;
    const matchedFields = new Set<number>();

    for (const token of tokens) {
      let bestTokenScore = 0;
      let bestFieldIdx = -1;

      for (let fIdx = 0; fIdx < values.length; fIdx += 1) {
        const s = scoreTokenAgainstField(token, values[fIdx], fIdx === 0);
        if (s > bestTokenScore) {
          bestTokenScore = s;
          bestFieldIdx = fIdx;
        }
      }

      if (bestTokenScore <= 0) {
        matchedAll = false;
        break;
      }

      totalScore += bestTokenScore;
      if (bestFieldIdx >= 0) matchedFields.add(bestFieldIdx);
    }

    if (!matchedAll) continue;

    // Slight bonus when multi-token queries match across distinct metadata fields (e.g. name + tax rate)
    if (tokens.length > 1 && matchedFields.size > 1) {
      totalScore += 8;
    }

    scored.push({
      item,
      score: totalScore,
      originalIndex: i,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.originalIndex - b.originalIndex;
  });

  return scored;
}

/**
 * Multi-token order-independent fuzzy search filter across name, alias, item code,
 * phone number, GSTIN, tax rate, or any custom `searchFields` (Rule 19).
 */
export function fuzzyFilterRecords<T>(
  items: readonly T[],
  query: string,
  searchFields?: AnkeFuzzySearchFields<T>
): T[] {
  return fuzzyScoreRecords(items, query, searchFields).map((entry) => entry.item);
}

/**
 * Safely highlights matched tokens in display text using `<mark class="anke-fuzzy-mark">`
 * while strictly escaping all raw HTML characters (Rule 91).
 */
function highlightMatchedText(text: string, query: string): string {
  const safeRaw = String(text ?? '');
  const tokens = String(query || '')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .sort((a, b) => b.length - a.length);

  if (!safeRaw || tokens.length === 0) {
    return escapeHtml(safeRaw);
  }

  const escapedTokens = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter(Boolean);
  if (escapedTokens.length === 0) return escapeHtml(safeRaw);

  const regex = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
  const parts = safeRaw.split(regex);
  if (parts.length <= 1) return escapeHtml(safeRaw);

  return parts
    .map((part, idx) =>
      idx % 2 === 1
        ? `<mark class="anke-fuzzy-mark">${escapeHtml(part)}</mark>`
        : escapeHtml(part)
    )
    .join('');
}

// ============================================================================
// 3. Matte 60-30-10 Left-Overlay Fuzzy Selection Drawer (Rules 2, 18, 19, 100)
// ============================================================================

export interface AnkeFuzzyContextLine {
  label: string;
  value: string;
  tone?: 'default' | 'maroon' | 'gold';
}

export interface AnkeFuzzyContextHint {
  title?: string;
  liveBalance?: string;
  lastRate?: string;
  pendingBills?: string;
  lines?: AnkeFuzzyContextLine[];
}

export interface AnkeFuzzySelectionConfig<T> {
  searchFields?: AnkeFuzzySearchFields<T>;
  query?: string;
  /** Defaults to `'drawer'` (Left-Overlay Drawer directly over the left F-series sidebar per Rule 100). */
  overlayMode?: 'drawer' | 'inline';
  /** CSS positioning for drawer mode: `'absolute'` (inside `.anke-shell`) or `'fixed'` (viewport-anchored). Defaults to `'fixed'`. */
  drawerPosition?: 'absolute' | 'fixed';
  /** Whether the drawer starts open. Defaults to `true`. */
  open?: boolean;
  /** Automatically close drawer after selection via Enter or click. Defaults to `true`. */
  closeOnSelect?: boolean;
  showSearchInput?: boolean;
  searchInputEl?: HTMLInputElement | null;
  placeholder?: string;
  title?: string;
  subtitle?: string;
  createLabel?: string;
  emptyMessage?: string;
  /** Fixed pixel height per virtualized list item. Defaults to `48`. */
  itemHeight?: number;
  overscan?: number;
  getId?: (item: T, index: number) => string;
  getLabel?: (item: T) => string;
  getSubtitle?: (item: T) => string;
  getRightText?: (item: T) => string;
  getBadge?: (item: T) => string;
  /** Contextual footer hints (Live Balance, Last Rate to Party, Pending Bills) for the highlighted item. */
  getContextHint?: (item: T) => AnkeFuzzyContextHint | null;
  onCreateClick?: () => void;
  onSelect?: (item: T, index: number) => void;
  onAlter?: (item: T, index: number) => void;
  onClose?: () => void;
  onHighlightChange?: (item: T | null, index: number, filtered: T[]) => void;
}

export interface AnkeFuzzySelectionHandle<T> {
  setQuery: (query: string) => T[];
  setItems: (nextItems: readonly T[]) => T[];
  getQuery: () => string;
  getFilteredItems: () => T[];
  getActiveIndex: () => number;
  getActiveItem: () => T | null;
  moveHighlight: (delta: 1 | -1) => T | null;
  selectActive: () => T | null;
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  getVisibleRange: () => AnkeVirtualWindowRange;
  focusInput: () => void;
  destroy: () => void;
}

function defaultGetLabel<T>(item: T): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string' || typeof item === 'number') return String(item);
  const rec = item as unknown as Record<string, unknown>;
  return String(rec.name ?? rec.label ?? rec.title ?? rec.id ?? '');
}

function extractAutoContextHint<T>(item: T): AnkeFuzzyContextHint | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as unknown as Record<string, unknown>;
  const liveBalance = rec.liveBalance ?? rec.closingBalance ?? rec.currentBalance;
  const lastRate = rec.lastRate ?? rec.lastRateToParty;
  const pendingBills = rec.pendingBills ?? rec.pendingBillsCount;
  if (liveBalance === undefined && lastRate === undefined && pendingBills === undefined) {
    return null;
  }
  return {
    title: 'Contextual Details',
    liveBalance: liveBalance !== undefined ? String(liveBalance) : undefined,
    lastRate: lastRate !== undefined ? String(lastRate) : undefined,
    pendingBills: pendingBills !== undefined ? String(pendingBills) : undefined,
  };
}

export function renderFuzzySelectionList<T>(
  container: HTMLElement,
  items: readonly T[],
  config: AnkeFuzzySelectionConfig<T> = {}
): AnkeFuzzySelectionHandle<T> {
  let sourceItems: readonly T[] = Array.isArray(items) ? items : [];
  let currentQuery = String(config.query ?? '');
  let filteredItems: T[] = fuzzyFilterRecords(sourceItems, currentQuery, config.searchFields);
  let activeIndex = filteredItems.length > 0 ? 0 : -1;
  let isOpenFlag = config.open !== false;
  let scrollRafId: number | null = null;
  let destroyed = false;

  const overlayMode = config.overlayMode || 'drawer';
  const drawerPosition = config.drawerPosition || 'fixed';
  const closeOnSelect = config.closeOnSelect !== false;
  const showSearchInput = config.showSearchInput !== false;
  const itemHeight = Math.max(32, Number(config.itemHeight) || 48);
  const overscan = Math.max(4, Math.floor(config.overscan ?? 8));
  const getLabel = config.getLabel || defaultGetLabel;
  const createLabel = config.createLabel ?? '+ Alt+C';

  let lastWindow: AnkeVirtualWindowRange = computeVirtualWindow({
    totalItems: filteredItems.length,
    rowHeight: itemHeight,
    viewportHeight: 360,
    scrollTop: 0,
    overscan,
  });

  const panelClasses =
    overlayMode === 'drawer'
      ? `anke-left-drawer anke-no-print ${drawerPosition === 'fixed' ? 'is-fixed' : ''} ${isOpenFlag ? '' : 'is-hidden'}`
      : `anke-fuzzy-panel is-inline ${isOpenFlag ? '' : 'is-hidden'}`;

  container.innerHTML = `
    <aside
      class="${panelClasses}"
      data-anke-fuzzy-panel="1"
      data-anke-left-drawer="${overlayMode === 'drawer' ? '1' : '0'}"
      aria-hidden="${isOpenFlag ? 'false' : 'true'}"
    >
      <div class="anke-fuzzy-header">
        <div class="anke-fuzzy-heading">
          <div class="anke-fuzzy-title">${escapeHtml(config.title || 'Selection List')}</div>
          ${
            config.subtitle
              ? `<div class="anke-fuzzy-sub">${escapeHtml(config.subtitle)}</div>`
              : ''
          }
        </div>
        <div class="anke-fuzzy-header-actions">
          ${
            createLabel
              ? `<button type="button" class="anke-right-dock-create" data-anke-fuzzy-create="1">${escapeHtml(createLabel)}</button>`
              : ''
          }
          ${
            overlayMode === 'drawer'
              ? `<button type="button" class="anke-fuzzy-close-btn" title="Close (Esc)" aria-label="Close selection drawer" data-anke-fuzzy-close="1">×</button>`
              : ''
          }
        </div>
      </div>
      ${
        showSearchInput
          ? `<div class="anke-fuzzy-search-bar">
              <input
                type="text"
                class="anke-input anke-fuzzy-input"
                data-anke-fuzzy-input="1"
                value="${escapeHtml(currentQuery)}"
                placeholder="${escapeHtml(config.placeholder || 'Type to search (name, code, GSTIN, rate)...')}"
                autocomplete="off"
                aria-label="${escapeHtml(config.title || 'Fuzzy search')}"
              />
              <span class="anke-fuzzy-count anke-num" data-anke-fuzzy-count="1">${filteredItems.length}</span>
            </div>`
          : ''
      }
      <div
        class="anke-fuzzy-list"
        role="listbox"
        aria-label="${escapeHtml(config.title || 'Filtered options')}"
        data-anke-fuzzy-list="1"
      ></div>
      <div class="anke-fuzzy-context" data-anke-fuzzy-context="1"></div>
    </aside>
  `;

  const panelEl = container.querySelector<HTMLElement>('[data-anke-fuzzy-panel="1"]')!;
  const listEl = container.querySelector<HTMLElement>('[data-anke-fuzzy-list="1"]')!;
  const contextEl = container.querySelector<HTMLElement>('[data-anke-fuzzy-context="1"]')!;
  const internalInputEl = container.querySelector<HTMLInputElement>('[data-anke-fuzzy-input="1"]');
  const countEl = container.querySelector<HTMLElement>('[data-anke-fuzzy-count="1"]');
  const createBtnEl = container.querySelector<HTMLButtonElement>('[data-anke-fuzzy-create="1"]');
  const closeBtnEl = container.querySelector<HTMLButtonElement>('[data-anke-fuzzy-close="1"]');
  const boundInputEl = config.searchInputEl || internalInputEl;

  const getListViewportHeight = (): number => {
    const measured = listEl.clientHeight;
    return measured > itemHeight ? measured : 360;
  };

  const renderContextCard = (): void => {
    if (destroyed || !contextEl) return;
    const activeItem =
      activeIndex >= 0 && activeIndex < filteredItems.length ? filteredItems[activeIndex] : null;
    const hint = activeItem
      ? config.getContextHint
        ? config.getContextHint(activeItem)
        : extractAutoContextHint(activeItem)
      : null;

    const rows: AnkeFuzzyContextLine[] = [];
    if (hint?.liveBalance) {
      rows.push({ label: 'Live Balance', value: hint.liveBalance, tone: 'maroon' });
    }
    if (hint?.lastRate) {
      rows.push({ label: 'Last Rate to Party', value: hint.lastRate, tone: 'gold' });
    }
    if (hint?.pendingBills) {
      rows.push({ label: 'Pending Bills', value: hint.pendingBills, tone: 'default' });
    }
    if (Array.isArray(hint?.lines)) {
      for (const ln of hint.lines) {
        rows.push(ln);
      }
    }

    const rowsHtml = rows
      .map((r) => {
        const toneClass =
          r.tone === 'maroon' ? 'is-maroon' : r.tone === 'gold' ? 'is-gold' : '';
        return `
          <div class="anke-fuzzy-context-row">
            <span class="anke-fuzzy-context-label">${escapeHtml(r.label)}</span>
            <span class="anke-fuzzy-context-val anke-num ${toneClass}">${escapeHtml(r.value)}</span>
          </div>
        `;
      })
      .join('');

    contextEl.innerHTML = `
      ${
        rows.length > 0
          ? `<div class="anke-fuzzy-context-title">${escapeHtml(hint?.title || 'Live Context')}</div>
             <div class="anke-fuzzy-context-grid">${rowsHtml}</div>`
          : ''
      }
      <div class="anke-fuzzy-footer-hint">
        <span>↑/↓ Navigate · Enter Select</span>
        <span>Ctrl+Enter Alter · Esc Close</span>
      </div>
    `;
  };

  const renderOptions = (): void => {
    if (destroyed) return;
    if (countEl) {
      countEl.textContent = String(filteredItems.length);
    }

    if (filteredItems.length === 0) {
      lastWindow = computeVirtualWindow({
        totalItems: 0,
        rowHeight: itemHeight,
        viewportHeight: getListViewportHeight(),
        scrollTop: 0,
        overscan,
      });
      listEl.innerHTML = `
        <div class="anke-fuzzy-empty">
          <div>${escapeHtml(config.emptyMessage || 'No matching records found.')}</div>
          ${
            createLabel
              ? `<button type="button" class="anke-btn anke-btn-primary anke-btn-sm anke-fuzzy-empty-create" data-anke-fuzzy-create="1">${escapeHtml(createLabel)}</button>`
              : ''
          }
        </div>
      `;
      renderContextCard();
      return;
    }

    const win = computeVirtualWindow({
      totalItems: filteredItems.length,
      rowHeight: itemHeight,
      viewportHeight: getListViewportHeight(),
      scrollTop: listEl.scrollTop,
      overscan,
    });
    lastWindow = win;

    const htmlParts: string[] = [];
    if (win.topSpacerHeight > 0) {
      htmlParts.push(
        `<div class="anke-fuzzy-spacer" aria-hidden="true" style="height:${win.topSpacerHeight}px"></div>`
      );
    }

    for (let idx = win.startIndex; idx <= win.endIndex; idx += 1) {
      const item = filteredItems[idx];
      const isActive = idx === activeIndex;
      const itemId = config.getId ? escapeHtml(config.getId(item, idx)) : String(idx);
      const labelHtml = highlightMatchedText(getLabel(item), currentQuery);
      const subText = config.getSubtitle ? config.getSubtitle(item) : '';
      const rightText = config.getRightText ? config.getRightText(item) : '';
      const badgeText = config.getBadge ? config.getBadge(item) : '';

      htmlParts.push(`
        <div
          class="anke-dock-option anke-fuzzy-option ${isActive ? 'is-active' : ''}"
          role="option"
          aria-selected="${isActive ? 'true' : 'false'}"
          data-anke-fuzzy-index="${idx}"
          data-anke-fuzzy-id="${itemId}"
          style="min-height:${itemHeight}px"
        >
          <div class="anke-fuzzy-option-main">
            <div class="anke-fuzzy-option-label">
              <span>${labelHtml}</span>
              ${badgeText ? `<span class="anke-fuzzy-badge">${escapeHtml(badgeText)}</span>` : ''}
            </div>
            ${
              subText
                ? `<div class="anke-dock-meta anke-fuzzy-option-sub">${highlightMatchedText(subText, currentQuery)}</div>`
                : ''
            }
          </div>
          ${
            rightText
              ? `<div class="anke-fuzzy-option-right anke-num">${escapeHtml(rightText)}</div>`
              : ''
          }
        </div>
      `);
    }

    if (win.bottomSpacerHeight > 0) {
      htmlParts.push(
        `<div class="anke-fuzzy-spacer" aria-hidden="true" style="height:${win.bottomSpacerHeight}px"></div>`
      );
    }

    listEl.innerHTML = htmlParts.join('');
    renderContextCard();
  };

  const ensureActiveVisible = (): void => {
    if (activeIndex < 0 || activeIndex >= filteredItems.length) return;
    const vpHeight = getListViewportHeight();
    const rowTop = activeIndex * itemHeight;
    const rowBottom = rowTop + itemHeight;
    const curTop = listEl.scrollTop;
    const curBottom = curTop + vpHeight;

    if (rowTop < curTop) {
      listEl.scrollTop = rowTop;
    } else if (rowBottom > curBottom) {
      listEl.scrollTop = Math.max(0, rowBottom - vpHeight);
    }
  };

  const setDrawerOpen = (open: boolean): void => {
    isOpenFlag = open;
    if (panelEl) {
      panelEl.classList?.toggle('is-hidden', !open);
      panelEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
    if (!open) {
      config.onClose?.();
    }
  };

  const notifyHighlight = (): void => {
    const activeItem =
      activeIndex >= 0 && activeIndex < filteredItems.length ? filteredItems[activeIndex] : null;
    config.onHighlightChange?.(activeItem, activeIndex, filteredItems);
  };

  const applyFilter = (nextQuery: string): T[] => {
    currentQuery = String(nextQuery ?? '');
    filteredItems = fuzzyFilterRecords(sourceItems, currentQuery, config.searchFields);
    // Rule 19: Automatically highlight the top matching record on every keystroke
    activeIndex = filteredItems.length > 0 ? 0 : -1;
    listEl.scrollTop = 0;
    renderOptions();
    notifyHighlight();
    return filteredItems;
  };

  const moveHighlight = (delta: 1 | -1): T | null => {
    if (filteredItems.length === 0) return null;
    if (activeIndex < 0) {
      activeIndex = 0;
    } else {
      activeIndex = (activeIndex + delta + filteredItems.length) % filteredItems.length;
    }
    ensureActiveVisible();
    renderOptions();
    notifyHighlight();
    return filteredItems[activeIndex] ?? null;
  };

  const selectActive = (): T | null => {
    if (activeIndex < 0 || activeIndex >= filteredItems.length) return null;
    const item = filteredItems[activeIndex];
    config.onSelect?.(item, activeIndex);
    if (overlayMode === 'drawer' && closeOnSelect) {
      setDrawerOpen(false);
    }
    return item;
  };

  const onListScroll = (): void => {
    if (destroyed) return;
    if (typeof requestAnimationFrame === 'function') {
      if (scrollRafId !== null) return;
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null;
        renderOptions();
      });
    } else {
      renderOptions();
    }
  };

  const onInput = (e: Event): void => {
    const val = (e.target as HTMLInputElement).value;
    if (!isOpenFlag) setDrawerOpen(true);
    applyFilter(val);
  };

  const onInputKeydown = (e: KeyboardEvent): void => {
    const key = e.key;
    const isMod = e.ctrlKey || e.metaKey;

    if (key === 'Escape') {
      if (overlayMode === 'drawer' && isOpenFlag) {
        e.preventDefault();
        e.stopPropagation();
        setDrawerOpen(false);
      }
      return;
    }

    // Rule 3: Backspace strictly deletes text inside focused input; never jumps fields
    if (key === 'Backspace') {
      e.stopPropagation();
      return;
    }

    if (key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      moveHighlight(1);
      return;
    }

    if (key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      moveHighlight(-1);
      return;
    }

    if (key === 'PageDown' && filteredItems.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const pageStep = Math.max(1, Math.floor(getListViewportHeight() / itemHeight) - 1);
      activeIndex = Math.min(filteredItems.length - 1, Math.max(0, activeIndex) + pageStep);
      ensureActiveVisible();
      renderOptions();
      notifyHighlight();
      return;
    }

    if (key === 'PageUp' && filteredItems.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const pageStep = Math.max(1, Math.floor(getListViewportHeight() / itemHeight) - 1);
      activeIndex = Math.max(0, (activeIndex < 0 ? 0 : activeIndex) - pageStep);
      ensureActiveVisible();
      renderOptions();
      notifyHighlight();
      return;
    }

    if (isMod && key === 'Enter') {
      if (activeIndex >= 0 && filteredItems[activeIndex] !== undefined && config.onAlter) {
        e.preventDefault();
        e.stopPropagation();
        config.onAlter(filteredItems[activeIndex], activeIndex);
      }
      return;
    }

    if (e.altKey && (key === 'c' || key === 'C')) {
      if (config.onCreateClick) {
        e.preventDefault();
        e.stopPropagation();
        config.onCreateClick();
      }
      return;
    }

    if (key === 'Enter' && !isMod && !e.altKey && !e.shiftKey) {
      if (filteredItems.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        selectActive();
      }
    }
  };

  const onListMouseDown = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (target.closest('[data-anke-fuzzy-create="1"]')) {
      e.preventDefault();
      config.onCreateClick?.();
      return;
    }

    const opt = target.closest<HTMLElement>('[data-anke-fuzzy-index]');
    if (!opt) return;
    e.preventDefault();
    const idx = Number(opt.getAttribute('data-anke-fuzzy-index'));
    if (!Number.isInteger(idx) || idx < 0 || idx >= filteredItems.length) return;
    activeIndex = idx;
    renderOptions();
    notifyHighlight();
    config.onSelect?.(filteredItems[idx], idx);
    if (overlayMode === 'drawer' && closeOnSelect) {
      setDrawerOpen(false);
    }
  };

  const onCreateMouseDown = (e: MouseEvent): void => {
    e.preventDefault();
    config.onCreateClick?.();
  };

  const onCloseMouseDown = (e: MouseEvent): void => {
    e.preventDefault();
    setDrawerOpen(false);
  };

  boundInputEl?.addEventListener('input', onInput);
  boundInputEl?.addEventListener('keydown', onInputKeydown);
  listEl.addEventListener('scroll', onListScroll, { passive: true });
  listEl.addEventListener('mousedown', onListMouseDown);
  createBtnEl?.addEventListener('mousedown', onCreateMouseDown);
  closeBtnEl?.addEventListener('mousedown', onCloseMouseDown);

  renderOptions();
  notifyHighlight();

  return {
    setQuery: (query: string): T[] => {
      if (internalInputEl && internalInputEl.value !== query) {
        internalInputEl.value = query;
      }
      return applyFilter(query);
    },
    setItems: (nextItems: readonly T[]): T[] => {
      sourceItems = Array.isArray(nextItems) ? nextItems : [];
      return applyFilter(currentQuery);
    },
    getQuery: () => currentQuery,
    getFilteredItems: () => [...filteredItems],
    getActiveIndex: () => activeIndex,
    getActiveItem: () =>
      activeIndex >= 0 && activeIndex < filteredItems.length ? filteredItems[activeIndex] : null,
    moveHighlight,
    selectActive,
    open: () => {
      setDrawerOpen(true);
      renderOptions();
    },
    close: () => setDrawerOpen(false),
    isOpen: () => isOpenFlag,
    getVisibleRange: () => ({ ...lastWindow }),
    focusInput: () => {
      boundInputEl?.focus();
    },
    destroy: () => {
      destroyed = true;
      if (scrollRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
      boundInputEl?.removeEventListener('input', onInput);
      boundInputEl?.removeEventListener('keydown', onInputKeydown);
      listEl.removeEventListener('scroll', onListScroll);
      listEl.removeEventListener('mousedown', onListMouseDown);
      createBtnEl?.removeEventListener('mousedown', onCreateMouseDown);
      closeBtnEl?.removeEventListener('mousedown', onCloseMouseDown);
    },
  };
}

