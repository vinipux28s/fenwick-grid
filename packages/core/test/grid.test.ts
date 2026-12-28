import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VirtualGrid, type FrameStats } from '../src/grid.js';

type Listener = (event: unknown) => void;

class FakeClassList {
  private readonly set = new Set<string>();
  constructor(private readonly owner: FakeElement) {}
  syncFromString(cls: string): void {
    this.set.clear();
    for (const part of cls.split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
  add(...tokens: string[]): void {
    for (const t of tokens) this.set.add(t);
    this.owner.syncClassName([...this.set].join(' '));
  }
}

class FakeStyle {
  private readonly props = new Map<string, string>();
  display = '';
  flexDirection = '';
  position = '';
  overflow = '';
  height = '';
  width = '';
  minWidth = '';
  minHeight = '';
  outline = '';
  flex = '';
  top = '';
  left = '';
  overflowAnchor = '';
  contain = '';
  gridTemplateColumns = '';
  gridColumn = '';
  willChange = '';
  transform = '';
  paddingRight = '';
  setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }
  getPropertyValue(name: string): string {
    return this.props.get(name) ?? '';
  }
}

class FakeElement {
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  readonly classList = new FakeClassList(this);
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  hidden = false;
  isConnected = true;
  tabIndex = -1;
  scrollTop = 0;
  scrollLeft = 0;
  clientHeight = 0;
  clientWidth = 0;
  offsetWidth = 0;
  clientLeft = 0;
  private _className = '';
  private _textContent = '';
  private readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {}

  get className(): string {
    return this._className;
  }
  set className(val: string) {
    this._className = val;
    this.classList.syncFromString(val);
  }
  syncClassName(val: string): void {
    this._className = val;
  }
  get textContent(): string {
    return this._textContent;
  }
  set textContent(val: string) {
    this._textContent = val;
    if (val === '') this.children.length = 0;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name.startsWith('data-')) {
      this.dataset[name.slice(5)] = value;
    }
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  appendChild(child: FakeElement | FakeFragment): FakeElement | FakeFragment {
    if (child instanceof FakeFragment) {
      for (const c of child.children.splice(0)) {
        c.parentElement = this;
        this.children.push(c);
      }
      return child;
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: FakeElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }
  contains(other: unknown): boolean {
    return isAncestorOf(this, other as FakeElement | null);
  }
  closest(selector: string): FakeElement | null {
    const selectors = selector.split(',').map((s) => s.trim());
    return findClosest(this, selectors);
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  listenerCount(): number {
    let total = 0;
    for (const s of this.listeners.values()) total += s.size;
    return total;
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const payload = { type, target: this, preventDefault() { payload.defaultPrevented = true; }, defaultPrevented: false, ...event };
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(payload);
  }
}

function isAncestorOf(ancestor: FakeElement, node: FakeElement | null): boolean {
  let cur = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parentElement;
  }
  return false;
}

function findClosest(start: FakeElement | null, selectors: string[]): FakeElement | null {
  let cur = start;
  while (cur) {
    const el = cur;
    if (selectors.some((sel) => matchesSelector(el, sel))) return el;
    cur = el.parentElement;
  }
  return null;
}

function matchesSelector(el: FakeElement, sel: string): boolean {
  if (sel === '.fg-cell[data-col]') {
    return el.classList.contains('fg-cell') && el.dataset.col !== undefined;
  }
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
  if (sel === 'a[href]') return el.tagName === 'A' && el.getAttribute('href') !== null;
  if (sel.startsWith('[contenteditable')) return el.getAttribute('contenteditable') !== null;
  return el.tagName === sel.toUpperCase();
}

class FakeFragment {
  readonly children: FakeElement[] = [];
  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }
}

class FakeWindow {
  private readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  listenerCount(): number {
    let total = 0;
    for (const s of this.listeners.values()) total += s.size;
    return total;
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type, ...event });
  }
}

class FakeDocument {
  readonly defaultView = new FakeWindow();
  activeElement: FakeElement | null = null;
  createElement(tag: string): FakeElement {
    return new FakeElement(tag.toUpperCase(), this);
  }
  createDocumentFragment(): FakeFragment {
    return new FakeFragment();
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed = new Set<unknown>();
  observeCalls = 0;
  unobserveCalls = 0;
  disconnected = false;
  constructor(readonly cb: (entries: ResizeObserverEntry[]) => void) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: unknown): void {
    this.observeCalls++;
    this.observed.add(target);
  }
  private readonly lastSize = new Map<unknown, number>();
  unobserve(target: unknown): void {
    this.unobserveCalls++;
    this.observed.delete(target);
    this.lastSize.delete(target);
  }
  deliverIfResized(target: unknown, height: number): void {
    if (!this.observed.has(target) || this.lastSize.get(target) === height) return;
    this.lastSize.set(target, height);
    this.emit(target, height);
  }
  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }
  emit(target: unknown, height: number): void {
    this.cb([
      {
        target: target as Element,
        borderBoxSize: [{ blockSize: height, inlineSize: 800 }],
        contentRect: { height } as DOMRectReadOnly,
      } as unknown as ResizeObserverEntry,
    ]);
  }
}

describe('VirtualGrid concurrency, lifecycle, and DOM invariants', () => {
  const rafQueue: Map<number, FrameRequestCallback> = new Map();
  let nextRafId = 1;
  const origRO = globalThis.ResizeObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;

  function flushRaf(): void {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(performance.now());
  }

  beforeEach(() => {
    rafQueue.clear();
    nextRafId = 1;
    FakeResizeObserver.instances = [];
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      rafQueue.delete(id);
    }) as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    globalThis.ResizeObserver = origRO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
  });

  it('rejects stale-dataVersion ResizeObserver observations across sort/filter refreshes', () => {
    const doc = new FakeDocument();
    const container = doc.createElement('div');
    let order = [0, 1, 2, 3, 4];
    const grid = new VirtualGrid({
      container: container as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '120px' }],
      rowCount: 5,
      estimatedRowHeight: 40,
      getRowKey: (i) => order[i]!,
      renderCell: (cell, r) => {
        cell.textContent = `row-${order[r]}`;
      },
      renderDetail: (d, r) => {
        d.textContent = `detail-${order[r]}`;
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 200;
    vp.clientWidth = 800;
    vp.offsetWidth = 815;
    flushRaf();

    const ro = FakeResizeObserver.instances[0]!;
    const layer = vp.children[1]!;
    const firstRowEl = layer.children[0]!;

    // Reverse sort order and refresh BEFORE ResizeObserver delivers old row 0's 240px observation.
    order = [4, 3, 2, 1, 0];
    grid.refresh();
    ro.emit(firstRowEl, 240);
    flushRaf();

    // Key 4 (now at index 0) must NOT inherit old key 0's stale 240px measurement.
    expect(grid.heights.get(0)).toBe(40);
    grid.destroy();
  });

  it('preserves re-entrant refreshRow() inside renderCell and isolates immutable FrameStats snapshots', () => {
    const doc = new FakeDocument();
    const container = doc.createElement('div');
    const snapshots: FrameStats[] = [];
    let row0Calls = 0;

    const grid = new VirtualGrid({
      container: container as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 20,
      estimatedRowHeight: 40,
      renderCell: (cell, r, _c, instance) => {
        if (r === 0) {
          row0Calls++;
          if (row0Calls === 1) instance.refreshRow(0);
        }
        cell.textContent = `${r}:${row0Calls}`;
      },
      onFrame: (st) => snapshots.push(st),
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 160;
    vp.clientWidth = 600;

    flushRaf();
    expect(row0Calls).toBe(1);
    // Second frame scheduled by re-entrant refreshRow(0) must re-render row 0!
    flushRaf();
    expect(row0Calls).toBe(2);

    grid.setRowCount(10);
    flushRaf();
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots[0]).not.toBe(snapshots[snapshots.length - 1]);
    expect(snapshots[0]!.rowCount).toBe(20);
    expect(snapshots[snapshots.length - 1]!.rowCount).toBe(10);
    expect(Object.isFrozen(grid.getStats())).toBe(true);
    grid.destroy();
  });

  it('restores off-screen expanded heights on collapseAll() and toggleExpanded(i, false)', () => {
    const doc = new FakeDocument();
    const container = doc.createElement('div');
    const grid = new VirtualGrid({
      container: container as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 1000,
      estimatedRowHeight: 40,
      renderCell: (cell, r) => {
        cell.textContent = String(r);
      },
      renderDetail: (detail, r) => {
        detail.textContent = `expanded-${r}`;
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 200;
    vp.clientWidth = 600;
    flushRaf();

    grid.toggleExpanded(0, true);
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const layer = vp.children[1]!;
    const row0Slot = layer.children.find((el) => el.dataset.index === '0')!;
    ro.emit(row0Slot, 260);
    flushRaf();
    expect(grid.heights.get(0)).toBe(260);

    // Scroll far away so row 0 is recycled out of the DOM pool.
    grid.scrollToIndex(500, 'start');
    flushRaf();
    expect(layer.children.some((el) => el.dataset.index === '0' && !el.hidden)).toBe(false);

    // Collapsing off-screen must immediately restore row 0's height to 40px and anchor virtualTop.
    const topBefore = grid.scaler.virtualTop;
    grid.collapseAll();
    flushRaf();
    expect(grid.isExpanded(0)).toBe(false);
    expect(grid.heights.get(0)).toBe(40);
    expect(grid.heights.totalHeight()).toBe(40_000);
    expect(grid.scaler.virtualTop).toBe(topBefore - 220);
    grid.destroy();
  });

  it('handles pre-first-frame setActiveCell/scrollToIndex, adaptive pool growth, and clean destroy()', () => {
    const doc = new FakeDocument();
    const container = doc.createElement('div');
    const grid = new VirtualGrid({
      container: container as unknown as HTMLElement,
      columns: [
        { id: 'a', header: 'A', width: '80px' },
        { id: 'b', header: 'B', width: 'minmax(240px, 1fr)' },
      ],
      rowCount: 101,
      estimatedRowHeight: 50,
      overscan: 2,
      renderCell: (cell, r) => {
        cell.textContent = String(r);
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    // Call setActiveCell(5, 0) while viewport clientHeight is still 0 (pre-layout), then lay out at 400px.
    grid.setActiveCell(5, 0);
    // Fractional scrollToIndex must not hang in FenwickTree.prefixSum.
    grid.scrollToIndex(grid.getRowCount() / 2, 'nearest');
    grid.setActiveCell(5, 0);

    vp.clientHeight = 400;
    vp.clientWidth = 785;
    vp.offsetWidth = 800;
    flushRaf();

    // Row 5 (250..300) fits inside [0, 400), so virtualTop must remain 0 rather than scrolling row 5 off-screen!
    expect(grid.scaler.virtualTop).toBe(0);
    const poolBefore = grid.getStats().poolSize;

    // ResizeObserver discovers rows are actually 20px (< 50px estimated); pool must grow dynamically.
    const ro = FakeResizeObserver.instances[0]!;
    const layer = vp.children[1]!;
    for (const rowEl of layer.children) {
      if (!rowEl.hidden) ro.emit(rowEl, 20);
    }
    flushRaf();
    expect(grid.getStats().poolSize).toBeGreaterThan(poolBefore);

    // Complete listener and resource teardown on destroy().
    const rootEl = grid.root as unknown as FakeElement;
    grid.destroy();
    expect(vp.listenerCount()).toBe(0);
    expect(rootEl.listenerCount()).toBe(0);
    expect(doc.defaultView.listenerCount()).toBe(0);
    expect(ro.disconnected).toBe(true);
    // Post-destroy setRowCount must be a safe no-op.
    grid.setRowCount(1_000_000);
    expect(grid.heights.size).toBe(101);
  });

  it('enforces maxHeightCacheSize eviction bound and supports clearHeightCache()', () => {
    const doc = new FakeDocument();
    const container = doc.createElement('div');
    const grid = new VirtualGrid({
      container: container as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 20,
      estimatedRowHeight: 40,
      maxHeightCacheSize: 3,
      overscan: 0,
      renderCell: (cell, r) => {
        cell.textContent = String(r);
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 200;
    vp.clientWidth = 600;
    flushRaf();

    const ro = FakeResizeObserver.instances[0]!;
    const layer = vp.children[1]!;
    // Measure 5 distinct rows (0..4) at 55px with maxHeightCacheSize = 3 -> oldest 2 (0, 1) are evicted.
    for (let r = 0; r < 5; r++) {
      const el = layer.children.find((node) => node.dataset.index === String(r))!;
      ro.emit(el, 55);
    }
    flushRaf();

    // Trigger rebuild via setRowCount: only the 3 most recent keys (2, 3, 4) retain 55px; 0 & 1 revert to 40px.
    grid.setRowCount(20);
    expect(grid.heights.get(0)).toBe(40);
    expect(grid.heights.get(1)).toBe(40);
    expect(grid.heights.get(2)).toBe(55);
    expect(grid.heights.get(3)).toBe(55);
    expect(grid.heights.get(4)).toBe(55);

    grid.clearHeightCache(true);
    expect(grid.heights.get(4)).toBe(40);
    grid.destroy();
  });

  it('rebuilds uniform rows without scanning keys and forgets the learned height on clear', () => {
    const doc = new FakeDocument();
    let lookups = 0;
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 1000,
      estimatedRowHeight: 36,
      getRowKey: (i) => { lookups++; return i; },
      renderCell: (cell, row) => { cell.textContent = String(row); },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 500;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    for (const row of vp.children[1]!.children) {
      if (!row.hidden) ro.emit(row, 40);
    }
    flushRaf();
    lookups = 0;
    grid.setRowCount(999);
    expect(lookups).toBe(0);
    expect(grid.heights.totalHeight()).toBe(999 * 40);
    grid.clearHeightCache(true);
    expect(grid.heights.totalHeight()).toBe(999 * 36);
    grid.destroy();
  });

  it('measures a recycled 32px box even when the new row still has a 40px estimate', () => {
    const doc = new FakeDocument();
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      rowCount: 100, estimatedRowHeight: 40, minRowHeight: 32, overscan: 0,
      renderCell: cell => { cell.style.height = '32px'; },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 96;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const slots = vp.children[1]!.children.filter(row => !row.hidden);
    for (const row of slots) ro.deliverIfResized(row, 32);
    flushRaf();
    grid.scrollToIndex(20);
    flushRaf();
    const recycled = slots.find(row => !row.hidden && Number(row.dataset.index) >= 20)!;
    const index = Number(recycled.dataset.index);
    expect(grid.heights.get(index)).toBe(40);
    ro.deliverIfResized(recycled, 32);
    flushRaf();
    expect(grid.heights.get(index)).toBe(32);
    grid.destroy();
  });

  it.each(['refresh', 'setRowCount', 'hide and show'])(
    'retains the last measured box across %s when the next row has an estimate',
    operation => {
      const doc = new FakeDocument();
      let key = 0;
      const grid = new VirtualGrid({
        container: doc.createElement('div') as unknown as HTMLElement,
        columns: [{ id: 'value', header: 'Value', width: '1fr' }],
        rowCount: 1, estimatedRowHeight: 40, minRowHeight: 32, overscan: 0,
        getRowKey: () => key,
        renderCell: cell => { cell.style.height = '32px'; },
      });
      const vp = grid.viewport as unknown as FakeElement;
      vp.clientHeight = 96;
      flushRaf();
      const ro = FakeResizeObserver.instances[0]!;
      const slot = vp.children[1]!.children.find(row => !row.hidden)!;
      ro.deliverIfResized(slot, 32);
      if (operation === 'refresh') {
        // Invalidate the pending delivery before the compute phase consumes it.
        key++;
        grid.refresh();
      } else {
        flushRaf();
        expect(grid.heights.get(0)).toBe(32);
        if (operation === 'hide and show') {
          grid.setRowCount(0);
          flushRaf();
          expect(slot.hidden).toBe(true);
        }
        key++;
        grid.setRowCount(1);
      }
      flushRaf();
      expect(slot.hidden).toBe(false);
      expect(grid.heights.get(0)).toBe(40);
      ro.deliverIfResized(slot, 32);
      flushRaf();
      expect(grid.heights.get(0)).toBe(32);
      grid.destroy();
    },
  );

  it('positions rows with translateY without per-row willChange while keeping willChange on the header row', () => {
    const doc = new FakeDocument();
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 10,
      estimatedRowHeight: 40,
      overscan: 0,
      renderCell: (cell, r) => {
        cell.textContent = String(r);
      },
    });
    const rootEl = grid.root as unknown as FakeElement;
    const headerRow = rootEl.children[0]!.children[0]!;
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 120;
    flushRaf();

    expect(headerRow.style.willChange).toBe('transform');
    const visibleRows = vp.children[1]!.children.filter((row) => !row.hidden);
    expect(visibleRows.length).toBeGreaterThan(0);
    for (const row of visibleRows) {
      expect(row.style.willChange).toBe('');
      expect(row.style.transform).toMatch(/^translateY\(-?\d+(?:\.\d+)?px\)$/);
    }
    grid.destroy();
  });

  it('does not read viewport.scrollTop after renderCell on normal scroll frames and disables overflow-anchor', () => {
    const doc = new FakeDocument();
    let renderedInFrame = false;
    let readsAfterRender = 0;
    let readsInFrame = 0;
    let backingScrollTop = 0;

    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '100px' }],
      rowCount: 200,
      estimatedRowHeight: 40,
      overscan: 0,
      renderCell: (cell, r) => {
        renderedInFrame = true;
        cell.textContent = String(r);
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    expect(vp.style.overflowAnchor).toBe('none');
    vp.clientHeight = 160;
    vp.clientWidth = 600;
    flushRaf();

    Object.defineProperty(vp, 'scrollTop', {
      configurable: true,
      get() {
        readsInFrame++;
        if (renderedInFrame) readsAfterRender++;
        return backingScrollTop;
      },
      set(v: number) {
        backingScrollTop = v;
      },
    });

    renderedInFrame = false;
    readsAfterRender = 0;
    readsInFrame = 0;
    backingScrollTop = 200;
    vp.dispatch('scroll');
    flushRaf();

    expect(renderedInFrame).toBe(true);
    expect(readsInFrame).toBe(1);
    expect(readsAfterRender).toBe(0);
    expect(grid.getStats().physicalTop).toBe(200);

    // Programmatic jump sets pendingPhysicalWrite >= 0 and updates physicalTop accurately.
    grid.scrollToIndex(50, 'start');
    flushRaf();
    expect(grid.getStats().physicalTop).toBe(2000);
    expect(backingScrollTop).toBe(2000);
    grid.destroy();
  });

  it('reconciles recycled same-height slots without unobserve/observe churn and stops scheduling rAF once drained', () => {
    const doc = new FakeDocument();
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      rowCount: 100,
      estimatedRowHeight: 40,
      minRowHeight: 32,
      overscan: 0,
      renderCell: (cell) => {
        cell.style.height = '32px';
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 96;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const initialObserveCalls = ro.observeCalls;
    const slots = vp.children[1]!.children.filter((row) => !row.hidden);
    for (const row of slots) ro.deliverIfResized(row, 32);
    flushRaf();
    expect(rafQueue.size).toBe(0);

    grid.scrollToIndex(20);
    flushRaf();
    const recycled = slots.find((row) => !row.hidden && Number(row.dataset.index) >= 20)!;
    const index = Number(recycled.dataset.index);
    expect(grid.heights.get(index)).toBe(40);
    expect(ro.unobserveCalls).toBe(0);
    expect(ro.observeCalls).toBe(initialObserveCalls);
    expect(rafQueue.size).toBe(1);

    ro.deliverIfResized(recycled, 32);
    flushRaf();
    expect(grid.heights.get(index)).toBe(32);
    expect(ro.unobserveCalls).toBe(0);
    expect(ro.observeCalls).toBe(initialObserveCalls);
    expect(rafQueue.size).toBe(0);
    grid.destroy();
  });

  it('skips deferred same-height reconciliation while detached and does not loop rAF', () => {
    const doc = new FakeDocument();
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      rowCount: 100,
      estimatedRowHeight: 40,
      minRowHeight: 32,
      overscan: 0,
      renderCell: (cell) => {
        cell.style.height = '32px';
      },
    });
    const rootEl = grid.root as unknown as FakeElement;
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 96;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const slots = vp.children[1]!.children.filter((row) => !row.hidden);
    for (const row of slots) ro.deliverIfResized(row, 32);
    flushRaf();

    // Detach AFTER frame 1 queues verifyList, before frame 2 drains it.
    grid.scrollToIndex(20);
    flushRaf();
    const recycled = slots.find((row) => !row.hidden && Number(row.dataset.index) >= 20)!;
    const index = Number(recycled.dataset.index);
    expect(rafQueue.size).toBe(1);
    rootEl.isConnected = false;
    flushRaf();
    expect(grid.heights.get(index)).toBe(40);
    expect(rafQueue.size).toBe(0);

    // Refresh while already detached must also skip queueing and never loop rAF.
    grid.refresh();
    flushRaf();
    expect(grid.heights.get(index)).toBe(40);
    expect(rafQueue.size).toBe(0);
    grid.destroy();
  });

  it('clears observedHeight when ResizeObserver reports zero height (e.g. display: none)', () => {
    const doc = new FakeDocument();
    let key = 0;
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      rowCount: 1,
      estimatedRowHeight: 40,
      minRowHeight: 32,
      overscan: 0,
      getRowKey: () => key,
      renderCell: (cell) => {
        cell.style.height = '32px';
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 96;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const slot = vp.children[1]!.children.find((row) => !row.hidden)!;
    ro.deliverIfResized(slot, 32);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);

    // Ancestor display: none reports 0 height -> clears observedHeight and verify state.
    ro.deliverIfResized(slot, 0);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);

    key++;
    grid.setRowCount(1);
    flushRaf();
    expect(grid.heights.get(0)).toBe(40);
    expect(rafQueue.size).toBe(0);
    flushRaf();
    expect(grid.heights.get(0)).toBe(40);
    grid.destroy();
  });

  it('tracks observedHeight on stale-dataVersion ResizeObserver deliveries for subsequent same-height reconciliation', () => {
    const doc = new FakeDocument();
    let order = [0, 1];
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '120px' }],
      rowCount: 2,
      estimatedRowHeight: 40,
      overscan: 0,
      getRowKey: (i) => order[i]!,
      renderCell: (cell, r) => {
        cell.textContent = `row-${order[r]}`;
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 120;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const firstRowEl = vp.children[1]!.children.find((el) => el.dataset.index === '0')!;

    // Refresh bumps dataVersion before old row 0's 64px ResizeObserver arrives.
    order = [1, 0];
    grid.refresh();
    ro.deliverIfResized(firstRowEl, 64);

    // Frame 1 must reject the stale pending measurement (row 0 stays at estimate 40px)
    // while retaining observedHeight = 64px so same-height key 1 reconciles on frame 2.
    flushRaf();
    expect(grid.heights.get(0)).toBe(40);
    expect(rafQueue.size).toBe(1);

    ro.deliverIfResized(firstRowEl, 64);
    flushRaf();
    expect(grid.heights.get(0)).toBe(64);
    expect(rafQueue.size).toBe(0);
    grid.destroy();
  });

  it('reconciles same-height refreshRow() without corrupting toggleExpanded() collapse state', () => {
    const doc = new FakeDocument();
    const grid = new VirtualGrid({
      container: doc.createElement('div') as unknown as HTMLElement,
      columns: [{ id: 'a', header: 'A', width: '120px' }],
      rowCount: 5,
      estimatedRowHeight: 40,
      minRowHeight: 32,
      overscan: 0,
      renderCell: (cell, r) => {
        cell.textContent = String(r);
      },
      renderDetail: (detail, r) => {
        detail.textContent = `detail-${r}`;
      },
    });
    const vp = grid.viewport as unknown as FakeElement;
    vp.clientHeight = 160;
    flushRaf();
    const ro = FakeResizeObserver.instances[0]!;
    const row0 = vp.children[1]!.children.find((el) => el.dataset.index === '0')!;
    ro.deliverIfResized(row0, 32);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);

    // Case 1: refreshRow when indexed height differs from unchanged observed box height (32px).
    grid.heights.update(0, 40);
    grid.refreshRow(0);
    flushRaf();
    expect(rafQueue.size).toBe(1);
    ro.deliverIfResized(row0, 32);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);
    expect(rafQueue.size).toBe(0);

    // Case 2: refreshRow called while slot is already queued in verifyList.
    grid.heights.update(0, 40);
    grid.refresh();
    flushRaf();
    expect(rafQueue.size).toBe(1);
    grid.refreshRow(0);
    flushRaf();
    expect(rafQueue.size).toBe(1);
    ro.deliverIfResized(row0, 32);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);
    expect(rafQueue.size).toBe(0);

    // Case 3: collapsing an expanded row (260px -> 32px) must not revert height to 260px on frame 1.
    grid.toggleExpanded(0, true);
    flushRaf();
    ro.deliverIfResized(row0, 260);
    flushRaf();
    expect(grid.heights.get(0)).toBe(260);

    grid.toggleExpanded(0, false);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);
    ro.deliverIfResized(row0, 32);
    flushRaf();
    expect(grid.heights.get(0)).toBe(32);
    expect(rafQueue.size).toBe(0);
    grid.destroy();
  });
});
