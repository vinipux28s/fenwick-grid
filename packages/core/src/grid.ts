import { FenwickTree } from './fenwick.js';
import { MAX_PHYSICAL_HEIGHT, ScrollScaler, type ScrollMode } from './scroll-scale.js';
import { applyHeightUpdates } from './anchor.js';

/** Column definition passed to {@link VirtualGridOptions.columns}. */
export interface ColumnDef {
  /** Stable column id. */
  id: string;
  /** Header label. */
  header: string;
  /** CSS grid track size, e.g. `"120px"` or `"minmax(240px, 1fr)"`. */
  width: string;
  /** Render the header as a sort button and emit `onSort`. */
  sortable?: boolean;
}

/** ARIA sort direction reflected on column headers via `aria-sort`. */
export type SortDirection = 'ascending' | 'descending' | 'none';
/** Vertical alignment option for {@link VirtualGrid.scrollToIndex}. */
export type ScrollAlign = 'start' | 'center' | 'end' | 'nearest';

/** Snapshot of grid rendering metrics emitted after each frame write phase. */
export interface FrameStats {
  /** First row index currently assigned to a DOM node (-1 when empty). */
  firstIndex: number;
  /** Last row index currently assigned to a DOM node (-1 when empty). */
  lastIndex: number;
  /** Row elements currently showing a row. */
  renderedRows: number;
  /** Total row elements owned by the recycling pool. */
  poolSize: number;
  /** Total logical row count in the grid. */
  rowCount: number;
  /** Total virtual content height in pixels. */
  virtualHeight: number;
  /** Clamped physical spacer height in pixels. */
  physicalHeight: number;
  /** Current virtual scroll offset in pixels. */
  virtualTop: number;
  /** Current physical `scrollTop` in pixels. */
  physicalTop: number;
  /** Whether virtual-to-physical scroll scaling is active. */
  scaled: boolean;
  /** Wall time of the last read+compute+write pass, ms. */
  frameWorkMs: number;
}

/** Configuration options for constructing a {@link VirtualGrid}. */
export interface VirtualGridOptions {
  /** Host element where the grid DOM will be mounted. */
  container: HTMLElement;
  /** Column definitions describing layout and sortable headers. */
  columns: ColumnDef[];
  /** Initial total number of rows. */
  rowCount: number;
  /** Height assumed for unmeasured rows (px). Default 36. */
  estimatedRowHeight?: number;
  /** Smallest possible row height (px), used to size the pool. Default = estimatedRowHeight. */
  minRowHeight?: number;
  /** Extra rows rendered above and below the viewport. Default 6. */
  overscan?: number;
  /** Physical spacer cap (px). Default 15,000,000. */
  maxPhysicalHeight?: number;
  /** Maximum cached measurements per state (collapsed or expanded). Default 65,536. */
  maxHeightCacheSize?: number;
  /** Fill a cell for `rowIndex`. Called only when a row node is (re)assigned or refreshed. */
  renderCell: (cell: HTMLElement, rowIndex: number, colIndex: number, grid: VirtualGrid) => void;
  /** Fill the full-width detail area of an expanded row. */
  renderDetail?: (detail: HTMLElement, rowIndex: number, grid: VirtualGrid) => void;
  /** Stable identity of a row (expansion + measured heights follow it across sorts). Default: index. */
  getRowKey?: (rowIndex: number) => number;
  /** Accessible label applied as `aria-label` on the grid root. */
  ariaLabel?: string;
  /** Callback invoked when a sortable column header button is clicked. */
  onSort?: (colIndex: number, event: MouseEvent) => void;
  /** Callback invoked when a grid cell is clicked. */
  onCellClick?: (rowIndex: number, colIndex: number, event: MouseEvent) => void;
  /** Callback invoked when the active (roving focus) cell changes. */
  onActiveCellChange?: (rowIndex: number, colIndex: number) => void;
  /** Called after each write phase. */
  onFrame?: (stats: Readonly<FrameStats>) => void;
}

const IDLE_RESYNC_MS = 160;
const RELATIVE_INPUT_WINDOW_MS = 600;
const DEFAULT_MAX_HEIGHT_CACHE = 65_536;

const now: () => number =
  typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

interface Slot {
  row: HTMLElement;
  cells: HTMLElement[];
  detail: HTMLElement | null;
}

/**
 * Framework-free virtual grid.
 *
 * One rAF pipeline per frame with strict phases:
 *  1. read    — scrollTop/scrollLeft (+ viewport size when it changed)
 *  2. compute — ResizeObserver heights → Fenwick tree, scroll anchoring,
 *               visible window, recycle assignments
 *  3. write   — patch recycled row nodes + `translateY` transforms in one pass
 */
export class VirtualGrid {
  /** Fenwick tree storing per-row heights in pixels. */
  readonly heights: FenwickTree;
  /** Cross-browser scroll coordinate scaler clamping physical height. */
  readonly scaler: ScrollScaler;
  /** Root element with `role="grid"`. */
  readonly root: HTMLElement;
  /** Scrollable viewport element containing the spacer and row layer. */
  readonly viewport: HTMLElement;

  private readonly opts: VirtualGridOptions;
  private readonly columns: ColumnDef[];
  private readonly estimated: number;
  private baseline: number;
  private sampledBaseline = false;
  private minRow: number;
  private readonly overscan: number;
  private readonly maxCacheSize: number;
  private readonly getKey: (rowIndex: number) => number;
  private readonly autoMinWidth: number;
  private readonly win: Window | null;

  private readonly headerGroup: HTMLElement;
  private readonly headerRow: HTMLElement;
  private readonly headerCells: HTMLElement[] = [];
  private readonly spacer: HTMLElement;
  private readonly layer: HTMLElement;

  private rowCount: number;
  private dataVersion = 1;
  private destroyed = false;

  // --- recycling pool (typed arrays; grown only when the viewport grows) ---
  private slots: Slot[] = [];
  private slotOf = new Map<Element, number>();
  private slotIndex = new Int32Array(0);
  private slotVersion = new Int32Array(0);
  private slotY = new Float64Array(0);
  private slotTabCol = new Int32Array(0);
  private slotExpanded = new Uint8Array(0);
  private slotHidden = new Uint8Array(0);
  private freeStack = new Int32Array(0);
  private rangeSlot = new Int32Array(0);
  private measured = new Float64Array(0);
  private measuredRow = new Int32Array(0);
  private measuredVer = new Int32Array(0);
  private observedHeight = new Float64Array(0);
  private verifyVer = new Int32Array(0);
  private verifyRow = new Int32Array(0);
  private verifyList = new Int32Array(0);
  private verifyCount = 0;
  private readonly pendingSlots = new Set<number>();
  private measureIdx = new Int32Array(0);
  private measureH = new Float64Array(0);
  private rangeStart = 0;
  private rangeCount = 0;

  // --- frame state ---
  private frameScheduled = false;
  private rafId = 0;
  private scrollPending = false;
  private viewportDirty = true;
  private forceResync = false;
  private idleResync = false;
  private idleTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private lastScrollEvent = Number.NEGATIVE_INFINITY;
  private lastInput = Number.NEGATIVE_INFINITY;
  private lastRelativeScroll = Number.NEGATIVE_INFINITY;
  private draggingThumb = false;
  private viewportH = 0;
  private viewportW = 0;
  private scrollLeft = 0;
  private appliedScrollLeft = -1;
  private appliedSpacer = -1;
  private appliedGutter = -1;
  private pendingPhysicalWrite = -1;
  private pendingScroll: { rowIndex: number; align: ScrollAlign } | null = null;

  // --- a11y / interaction state ---
  private activeRow = 0;
  private activeCol = 0;
  private focusPending = false;
  private focusedSlot = -1;
  private readonly expanded = new Set<number>();
  private readonly heightCache = new Map<number, number>();
  private readonly expandedHeightCache = new Map<number, number>();
  private readonly ro: ResizeObserver;
  private statsSnapshot: Readonly<FrameStats> = Object.freeze({
    firstIndex: -1,
    lastIndex: -1,
    renderedRows: 0,
    poolSize: 0,
    rowCount: 0,
    virtualHeight: 0,
    physicalHeight: 0,
    virtualTop: 0,
    physicalTop: 0,
    scaled: false,
    frameWorkMs: 0,
  });

  /**
   * Create and mount a new {@link VirtualGrid} inside `options.container`.
   *
   * @param options - Grid configuration and rendering callbacks.
   */
  constructor(options: VirtualGridOptions) {
    this.opts = options;
    this.columns = options.columns.slice();
    if (this.columns.length === 0) throw new Error('VirtualGrid needs at least one column');
    this.estimated =
      options.estimatedRowHeight !== undefined &&
      Number.isFinite(options.estimatedRowHeight) &&
      options.estimatedRowHeight > 0
        ? options.estimatedRowHeight
        : 36;
    const initMin =
      options.minRowHeight !== undefined &&
      Number.isFinite(options.minRowHeight) &&
      options.minRowHeight > 0
        ? options.minRowHeight
        : this.estimated;
    this.baseline = this.estimated;
    this.minRow = Math.max(1, initMin);
    this.overscan =
      options.overscan !== undefined && Number.isFinite(options.overscan)
        ? Math.max(0, Math.trunc(options.overscan))
        : 6;
    this.maxCacheSize =
      options.maxHeightCacheSize !== undefined && Number.isFinite(options.maxHeightCacheSize)
        ? Math.max(0, Math.trunc(options.maxHeightCacheSize))
        : DEFAULT_MAX_HEIGHT_CACHE;
    this.getKey = options.getRowKey ?? identity;
    this.rowCount = sanitizeRowCount(options.rowCount);
    this.autoMinWidth = computeMinColumnsWidth(this.columns);
    this.heights = new FenwickTree(this.rowCount, this.estimated);
    this.scaler = new ScrollScaler(options.maxPhysicalHeight ?? MAX_PHYSICAL_HEIGHT);

    const doc = options.container.ownerDocument;
    this.win = doc.defaultView;
    const minWidthCss = `var(--fg-min-width, ${this.autoMinWidth}px)`;
    const root = doc.createElement('div');
    root.className = 'fg-root';
    root.setAttribute('role', 'grid');
    root.setAttribute('aria-label', options.ariaLabel ?? 'Data grid');
    root.setAttribute('aria-colcount', String(this.columns.length));
    root.tabIndex = -1;
    const template = this.columns.map((c) => c.width).join(' ');
    root.style.setProperty('--fg-columns', template);
    Object.assign(root.style, {
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      overflow: 'hidden',
      height: '100%',
      outline: 'none',
    });

    const headerGroup = doc.createElement('div');
    headerGroup.className = 'fg-header';
    headerGroup.setAttribute('role', 'rowgroup');
    Object.assign(headerGroup.style, { overflow: 'hidden', flex: '0 0 auto' });
    const headerRow = doc.createElement('div');
    headerRow.className = 'fg-header-row';
    headerRow.setAttribute('role', 'row');
    headerRow.setAttribute('aria-rowindex', '1');
    Object.assign(headerRow.style, {
      display: 'grid',
      gridTemplateColumns: 'var(--fg-columns)',
      minWidth: minWidthCss,
      willChange: 'transform',
    });
    this.columns.forEach((col, c) => {
      const cell = doc.createElement('div');
      cell.className = 'fg-colheader';
      cell.setAttribute('role', 'columnheader');
      cell.setAttribute('aria-colindex', String(c + 1));
      cell.dataset.col = String(c);
      if (col.sortable) {
        cell.setAttribute('aria-sort', 'none');
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'fg-sort';
        btn.textContent = col.header;
        btn.dataset.col = String(c);
        cell.appendChild(btn);
      } else {
        cell.textContent = col.header;
      }
      headerRow.appendChild(cell);
      this.headerCells.push(cell);
    });
    headerGroup.appendChild(headerRow);

    const viewport = doc.createElement('div');
    viewport.className = 'fg-viewport';
    viewport.setAttribute('role', 'presentation');
    Object.assign(viewport.style, {
      position: 'relative',
      flex: '1 1 auto',
      minHeight: '0',
      overflow: 'auto',
      overflowAnchor: 'none',
      contain: 'strict',
    });
    const spacer = doc.createElement('div');
    spacer.className = 'fg-spacer';
    spacer.setAttribute('role', 'presentation');
    Object.assign(spacer.style, { width: '1px', height: '0px', minWidth: minWidthCss });
    const layer = doc.createElement('div');
    layer.className = 'fg-layer';
    layer.setAttribute('role', 'rowgroup');
    Object.assign(layer.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      minWidth: minWidthCss,
      height: '0',
    });
    viewport.append(spacer, layer);
    root.append(headerGroup, viewport);
    options.container.appendChild(root);

    this.root = root;
    this.viewport = viewport;
    this.headerGroup = headerGroup;
    this.headerRow = headerRow;
    this.spacer = spacer;
    this.layer = layer;

    this.ro = new ResizeObserver(this.onResize);
    this.ro.observe(viewport);

    viewport.addEventListener('scroll', this.onScroll, { passive: true });
    viewport.addEventListener('wheel', this.onWheel, { passive: true });
    viewport.addEventListener('touchstart', this.onTouch, { passive: true });
    viewport.addEventListener('touchmove', this.onTouch, { passive: true });
    viewport.addEventListener('pointerdown', this.onPointerDown);
    root.addEventListener('keydown', this.onKeyDown);
    root.addEventListener('click', this.onClick);
    root.addEventListener('focusin', this.onFocusIn);
    root.addEventListener('focus', this.onRootFocus);
    this.win?.addEventListener('pointerup', this.onPointerUp);
    this.win?.addEventListener('pointercancel', this.onPointerUp);
    this.win?.addEventListener('blur', this.onPointerUp);

    this.syncAriaRowCount();
    this.requestFrame();
  }

  // ------------------------------------------------------------------ public API

  /** Return the current logical row count. */
  getRowCount(): number {
    return this.rowCount;
  }

  /** Replace the row count (e.g. after filtering). Rebuilds the height index in O(N). */
  setRowCount(rowCount: number): void {
    if (this.destroyed) return;
    this.rowCount = sanitizeRowCount(rowCount);
    this.rebuildHeights();
    if (this.activeRow >= this.rowCount) this.activeRow = Math.max(0, this.rowCount - 1);
    this.syncAriaRowCount();
    this.refresh();
  }

  /** Re-render every visible row on the next frame (data or ordering changed). */
  refresh(): void {
    if (this.destroyed) return;
    this.bumpDataVersion();
    this.pendingSlots.clear();
    this.verifyCount = 0;
    this.requestFrame();
  }

  /** Re-render a single row if it is on screen. */
  refreshRow(rowIndex: number): void {
    if (this.destroyed) return;
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= this.rowCount) return;
    for (let s = 0; s < this.slotIndex.length; s++) {
      if (this.slotIndex[s] === rowIndex) {
        this.slotVersion[s] = 0;
        this.pendingSlots.delete(s);
        this.verifyVer[s] = 0;
      }
    }
    this.requestFrame();
  }

  /**
   * Return whether `rowIndex` is currently expanded.
   *
   * @param rowIndex - Zero-based row index.
   * @returns `true` if the row is expanded.
   */
  isExpanded(rowIndex: number): boolean {
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= this.rowCount) return false;
    return this.expanded.has(this.getKey(rowIndex));
  }

  /** Toggle (or force) the expanded state of a row. Heights are re-measured and anchored. */
  toggleExpanded(rowIndex: number, force?: boolean): boolean {
    if (this.destroyed) return false;
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= this.rowCount) return false;
    const key = this.getKey(rowIndex);
    const was = this.expanded.has(key);
    const next = force ?? !was;
    if (next === was) return next;
    if (next) {
      this.expanded.add(key);
    } else {
      this.expanded.delete(key);
      this.expandedHeightCache.delete(key);
    }
    // Immediately apply known target height for off-screen rows (and as initial estimate before ResizeObserver fires).
    const targetHeight = this.expectedHeightForKey(key);
    if (this.heights.get(rowIndex) !== targetHeight) {
      this.syncViewportMetrics();
      const anchored = applyHeightUpdates(this.heights, this.scaler.virtualTop, [rowIndex], [targetHeight], 1);
      this.scaler.setMetrics(this.heights.totalHeight(), this.viewportH);
      this.scaler.setVirtualTop(anchored);
    }
    this.refreshRow(rowIndex);
    return next;
  }

  /** Collapse all rows. */
  collapseAll(): void {
    if (this.destroyed) return;
    if (this.expanded.size === 0) return;
    this.syncViewportMetrics();
    const prevTop = this.scaler.virtualTop;
    const anchor = this.rowCount > 0 && prevTop > 0 ? this.heights.findIndexByOffset(prevTop) : 0;
    const intra = this.rowCount > 0 ? Math.max(0, prevTop - this.heights.prefixSum(anchor)) : 0;
    this.expanded.clear();
    this.expandedHeightCache.clear();
    this.rebuildHeights();
    if (this.rowCount > 0 && prevTop > 0) {
      const clampedIntra = Math.min(intra, this.heights.get(anchor));
      this.scaler.setVirtualTop(this.heights.prefixSum(anchor) + clampedIntra);
      this.forceResync = true;
    }
    this.refresh();
  }

  /**
   * Purge cached row height measurements (e.g. when replacing the underlying dataset).
   *
   * @param rebuild - When `true`, immediately resets the Fenwick tree back to `estimatedRowHeight` and schedules a re-render.
   */
  clearHeightCache(rebuild = false): void {
    if (this.destroyed) return;
    this.heightCache.clear();
    this.expandedHeightCache.clear();
    this.baseline = this.estimated;
    this.sampledBaseline = false;
    if (rebuild) {
      this.rebuildHeights();
      this.refresh();
    }
  }

  /** Scroll so `rowIndex` is visible. */
  scrollToIndex(rowIndex: number, align: ScrollAlign = 'start'): void {
    if (this.destroyed || this.rowCount === 0) return;
    const i = clampInt(rowIndex, 0, this.rowCount - 1);
    this.syncViewportMetrics();
    const vh = this.viewportH;
    if (vh <= 0 && align !== 'start') {
      this.pendingScroll = { rowIndex: i, align };
      this.requestFrame();
      return;
    }
    this.pendingScroll = null;
    const target = this.computeScrollTarget(i, align, vh);
    if (target !== null) this.scrollToOffset(target);
  }

  /** Scroll to a virtual pixel offset. */
  scrollToOffset(virtualTop: number): void {
    if (this.destroyed) return;
    this.pendingScroll = null;
    this.syncViewportMetrics();
    const safeTop = Number.isFinite(virtualTop) ? virtualTop : virtualTop === Infinity ? Number.MAX_VALUE : 0;
    this.scaler.setMetrics(this.heights.totalHeight(), this.viewportH);
    this.scaler.setVirtualTop(safeTop);
    this.lastRelativeScroll = Number.NEGATIVE_INFINITY;
    this.forceResync = true;
    this.requestFrame();
  }

  /** Return the coordinates of the currently active (roving focus) cell. */
  getActiveCell(): { row: number; col: number } {
    return { row: this.activeRow, col: this.activeCol };
  }

  /** Move the roving focus; scrolls the row into view and focuses its cell when `focus` is true. */
  setActiveCell(rowIndex: number, colIndex: number, focus = true): void {
    if (this.destroyed || this.rowCount === 0) return;
    const row = clampInt(rowIndex, 0, this.rowCount - 1);
    const col = clampInt(colIndex, 0, this.columns.length - 1);
    const changed = row !== this.activeRow || col !== this.activeCol;
    this.activeRow = row;
    this.activeCol = col;
    this.scrollToIndex(row, 'nearest');
    if (focus) this.focusPending = true;
    if (changed) this.opts.onActiveCellChange?.(row, col);
    this.requestFrame();
  }

  /** Update `aria-sort` on a header. */
  setSortIndicator(colIndex: number, direction: SortDirection): void {
    if (this.destroyed) return;
    const cell = this.headerCells[colIndex];
    if (cell && this.columns[colIndex]?.sortable) cell.setAttribute('aria-sort', direction);
  }

  /** Return the latest immutable frame rendering statistics snapshot. */
  getStats(): Readonly<FrameStats> {
    return this.statsSnapshot;
  }

  /** Cancel pending frames, disconnect observers, detach listeners, and remove DOM. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = 0;
    }
    this.ro.disconnect();
    this.viewport.removeEventListener('scroll', this.onScroll);
    this.viewport.removeEventListener('wheel', this.onWheel);
    this.viewport.removeEventListener('touchstart', this.onTouch);
    this.viewport.removeEventListener('touchmove', this.onTouch);
    this.viewport.removeEventListener('pointerdown', this.onPointerDown);
    this.root.removeEventListener('keydown', this.onKeyDown);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('focusin', this.onFocusIn);
    this.root.removeEventListener('focus', this.onRootFocus);
    this.win?.removeEventListener('pointerup', this.onPointerUp);
    this.win?.removeEventListener('pointercancel', this.onPointerUp);
    this.win?.removeEventListener('blur', this.onPointerUp);
    this.slots.length = 0;
    this.slotOf.clear();
    this.pendingSlots.clear();
    this.verifyCount = 0;
    this.heightCache.clear();
    this.expandedHeightCache.clear();
    this.expanded.clear();
    this.pendingScroll = null;
    this.root.remove();
  }

  // ------------------------------------------------------------------ events (no layout reads)

  private readonly onScroll = (): void => {
    if (this.destroyed) return;
    this.lastScrollEvent = now();
    this.scrollPending = true;
    this.pendingScroll = null;
    this.requestFrame();
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.destroyed || e.ctrlKey) return;
    this.draggingThumb = false;
    this.lastInput = now();
    if (!this.scaler.scaled) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= this.viewportH;
    if (this.scaler.wheelAtEdge(dy)) {
      this.lastScrollEvent = this.lastInput;
      this.lastRelativeScroll = this.lastInput;
      this.requestFrame();
    }
  };

  private readonly onTouch = (): void => {
    if (this.destroyed) return;
    this.draggingThumb = false;
    this.lastInput = now();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.destroyed || e.button !== 0 || e.target !== this.viewport) return;
    // Pointer on the vertical scrollbar gutter (LTR right edge or RTL left edge) → absolute mapping.
    if (this.viewportW > 0 && (e.offsetX >= this.viewportW || e.offsetX < 0)) {
      this.draggingThumb = true;
      this.lastRelativeScroll = Number.NEGATIVE_INFINITY;
    }
  };

  private readonly onPointerUp = (): void => {
    this.draggingThumb = false;
  };

  private readonly onResize = (entries: ResizeObserverEntry[]): void => {
    if (this.destroyed) return;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] as ResizeObserverEntry;
      if (entry.target === this.viewport) {
        this.viewportDirty = true;
        continue;
      }
      const slot = this.slotOf.get(entry.target);
      if (slot === undefined) continue;
      const box = entry.borderBoxSize;
      const h = box && box.length > 0 ? (box[0] as ResizeObserverSize).blockSize : entry.contentRect.height;
      const valid = Number.isFinite(h) && h > 0;
      this.observedHeight[slot] = valid ? h : 0;
      this.verifyVer[slot] = 0;
      const row = this.slotIndex[slot] as number;
      const ver = this.slotVersion[slot] as number;
      if (row < 0 || this.slotHidden[slot] || ver !== this.dataVersion) continue;
      if (!valid) continue;
      this.measured[slot] = h;
      this.measuredRow[slot] = row;
      this.measuredVer[slot] = ver;
      this.pendingSlots.add(slot);
    }
    this.requestFrame();
  };

  private readonly onClick = (e: MouseEvent): void => {
    if (this.destroyed) return;
    const target = e.target as Element | null;
    if (!target) return;
    const sortBtn = target.closest('.fg-sort') as HTMLElement | null;
    if (sortBtn && this.root.contains(sortBtn)) {
      this.opts.onSort?.(Number(sortBtn.dataset.col), e);
      return;
    }
    if (target.closest('.fg-detail')) return;
    const cell = target.closest('.fg-cell[data-col]') as HTMLElement | null;
    const rowEl = cell?.parentElement;
    if (!cell || !rowEl) return;
    const slot = this.slotOf.get(rowEl);
    if (slot === undefined) return;
    const row = this.slotIndex[slot] as number;
    if (row < 0) return;
    const col = Number(cell.dataset.col);
    if (!Number.isInteger(col) || col < 0 || col >= this.columns.length) return;
    this.setActiveCell(row, col, true);
    this.opts.onCellClick?.(row, col, e);
  };

  private readonly onFocusIn = (e: FocusEvent): void => {
    if (this.destroyed) return;
    const rowEl = (e.target as Element | null)?.closest('.fg-row');
    this.focusedSlot = rowEl ? (this.slotOf.get(rowEl) ?? -1) : -1;
  };

  private readonly onRootFocus = (): void => {
    if (this.destroyed) return;
    // Root holds focus while the active row is scrolled out; the write phase
    // hands focus back to the active cell once it is rendered again. Never
    // scrolls here (mouse users would be yanked back).
    this.focusPending = true;
    this.requestFrame();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed || e.defaultPrevented) return;
    const target = e.target as Element | null;
    if (target) {
      if (target.closest('.fg-header') || target.closest('.fg-detail')) return;
      if (isInteractiveDescendant(target)) return;
    }
    this.draggingThumb = false;
    this.lastInput = now();
    if (this.rowCount === 0) return;
    const lastRow = this.rowCount - 1;
    const lastCol = this.columns.length - 1;
    let row = this.activeRow;
    let col = this.activeCol;
    const ctrl = e.ctrlKey || e.metaKey;
    switch (e.key) {
      case 'ArrowDown':
        row++;
        break;
      case 'ArrowUp':
        row--;
        break;
      case 'ArrowRight':
        col++;
        break;
      case 'ArrowLeft':
        col--;
        break;
      case 'PageDown':
        row = this.heights.findIndexByOffset(this.heights.prefixSum(row) + Math.max(this.viewportH, 1));
        if (row === this.activeRow) row++;
        break;
      case 'PageUp':
        row = this.heights.findIndexByOffset(this.heights.prefixSum(row) - Math.max(this.viewportH, 1));
        if (row === this.activeRow) row--;
        break;
      case 'Home':
        col = 0;
        if (ctrl) row = 0;
        break;
      case 'End':
        col = lastCol;
        if (ctrl) row = lastRow;
        break;
      case 'Enter':
      case ' ':
        if (typeof this.opts.renderDetail !== 'function') return;
        e.preventDefault();
        this.toggleExpanded(row);
        this.focusPending = true;
        return;
      default:
        return;
    }
    e.preventDefault();
    this.setActiveCell(clampInt(row, 0, lastRow), clampInt(col, 0, lastCol), true);
    if (e.key === 'End' && ctrl) this.scrollToOffset(Number.MAX_VALUE);
  };

  // ------------------------------------------------------------------ frame pipeline

  private requestFrame(): void {
    if (this.frameScheduled || this.destroyed) return;
    this.frameScheduled = true;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private readonly onIdleCheck = (): void => {
    this.idleTimer = 0;
    if (this.destroyed) return;
    const quiet = now() - this.lastScrollEvent;
    if (quiet >= IDLE_RESYNC_MS) {
      this.idleResync = true;
      this.lastRelativeScroll = Number.NEGATIVE_INFINITY;
      this.requestFrame();
    } else {
      this.idleTimer = setTimeout(this.onIdleCheck, IDLE_RESYNC_MS - quiet + 1);
    }
  };

  private readonly frame = (): void => {
    this.frameScheduled = false;
    this.rafId = 0;
    if (this.destroyed) return;
    const t0 = now();

    // ---------------- 1. READ ----------------
    const vp = this.viewport;
    let gutter = this.appliedGutter >= 0 ? this.appliedGutter : 0;
    if (this.viewportDirty) {
      this.viewportH = vp.clientHeight;
      this.viewportW = vp.clientWidth;
      gutter = Math.max(0, vp.offsetWidth - vp.clientWidth - vp.clientLeft * 2);
    }
    const physical = vp.scrollTop;
    this.scrollLeft = vp.scrollLeft;

    // ---------------- 2. COMPUTE ----------------
    if (this.viewportDirty) {
      this.viewportDirty = false;
      this.ensurePool();
    }
    const scaler = this.scaler;
    const tree = this.heights;
    scaler.setMetrics(tree.totalHeight(), this.viewportH);

    if (this.pendingScroll && this.viewportH > 0 && this.rowCount > 0) {
      const pending = this.pendingScroll;
      this.pendingScroll = null;
      const i = clampInt(pending.rowIndex, 0, this.rowCount - 1);
      const targetOffset = this.computeScrollTarget(i, pending.align, this.viewportH);
      if (targetOffset !== null) {
        scaler.setVirtualTop(targetOffset);
        this.forceResync = true;
      }
    }

    if (this.scrollPending) {
      this.scrollPending = false;
      const t = now();
      const withinInput =
        t - this.lastInput < RELATIVE_INPUT_WINDOW_MS || t - this.lastRelativeScroll < IDLE_RESYNC_MS;
      const mode: ScrollMode =
        !this.draggingThumb && withinInput && Math.abs(physical - scaler.physicalTop) < this.viewportH * 3
          ? 'relative'
          : 'absolute';
      if (mode === 'relative') this.lastRelativeScroll = t;
      else this.lastRelativeScroll = Number.NEGATIVE_INFINITY;
      scaler.onScroll(physical, mode);
    }

    if (this.verifyCount > 0) {
      const count = this.verifyCount;
      this.verifyCount = 0;
      const connected = this.root.isConnected !== false;
      for (let i = 0; i < count; i++) {
        const s = this.verifyList[i] as number;
        if (this.verifyVer[s] !== this.dataVersion) continue;
        this.verifyVer[s] = 0;
        if (!connected || this.slotHidden[s]) continue;
        const row = this.verifyRow[s] as number;
        if (row < 0 || row >= this.rowCount || this.slotIndex[s] !== row) continue;
        if (this.slotVersion[s] !== this.dataVersion) continue;
        const h = this.observedHeight[s] as number;
        if (!(h > 0) || this.pendingSlots.has(s)) continue;
        this.measured[s] = h;
        this.measuredRow[s] = row;
        this.measuredVer[s] = this.dataVersion;
        this.pendingSlots.add(s);
      }
    }

    if (this.pendingSlots.size > 0) {
      let count = 0;
      let minObserved = this.minRow;
      let uniformHeight = 0;
      let samples = 0;
      for (const s of this.pendingSlots) {
        if (this.measuredVer[s] !== this.dataVersion) continue;
        const row = this.measuredRow[s] as number;
        if (row < 0 || row >= this.rowCount || this.slotIndex[s] !== row) continue;
        const h = this.measured[s] as number;
        if (h < minObserved) minObserved = h;
        this.measureIdx[count] = row;
        this.measureH[count] = h;
        count++;
        const key = this.getKey(row);
        if (!this.slotExpanded[s] && !this.sampledBaseline) {
          if (samples++ === 0) uniformHeight = h;
          else if (uniformHeight !== h) uniformHeight = 0;
        }
        if (this.slotExpanded[s]) {
          setBoundedCache(this.expandedHeightCache, key, h, this.maxCacheSize);
        } else if (Math.abs(h - this.baseline) > 0.5) {
          setBoundedCache(this.heightCache, key, h, this.maxCacheSize);
        } else if (this.heightCache.size > 0) {
          this.heightCache.delete(key);
        }
      }
      this.pendingSlots.clear();
      if (samples > 0) {
        this.sampledBaseline = true;
        if (samples >= 8 && uniformHeight > 0 && this.maxCacheSize > 0) {
          this.baseline = uniformHeight;
          this.heightCache.clear();
        }
      }
      if (count > 0) {
        const anchored = applyHeightUpdates(tree, scaler.virtualTop, this.measureIdx, this.measureH, count);
        scaler.setMetrics(tree.totalHeight(), this.viewportH);
        scaler.setVirtualTop(anchored);
      }
      if (minObserved < this.minRow) {
        this.minRow = Math.max(1, Math.floor(minObserved));
        this.ensurePool();
      }
    }

    // Decide the physical scrollTop for this frame before positioning rows.
    const idle = this.idleResync;
    this.idleResync = false;
    let target = scaler.resyncTarget(idle, this.forceResync);
    this.forceResync = false;
    if (target >= 0) target = Math.round(target);
    if (target >= 0 && Math.abs(target - physical) < 0.5) target = -1;
    this.pendingPhysicalWrite = target;
    const physicalUsed = target >= 0 ? target : physical;
    const virtualTop = scaler.virtualTop;

    this.computeRange(virtualTop);
    this.assignSlots();

    if (scaler.scaled && target < 0 && Math.abs(scaler.physicalFor(virtualTop) - physical) > 1 && !this.idleTimer) {
      this.idleTimer = setTimeout(this.onIdleCheck, IDLE_RESYNC_MS);
    }

    // ---------------- 3. WRITE ----------------
    const finalPhysical = this.write(physicalUsed, virtualTop, gutter, physical);
    if (this.destroyed) return;
    if (this.verifyCount > 0) this.requestFrame();

    const snapshot = Object.freeze({
      firstIndex: this.rangeCount > 0 ? this.rangeStart : -1,
      lastIndex: this.rangeCount > 0 ? this.rangeStart + this.rangeCount - 1 : -1,
      renderedRows: this.rangeCount,
      poolSize: this.slots.length,
      rowCount: this.rowCount,
      virtualHeight: tree.totalHeight(),
      physicalHeight: scaler.physicalHeight,
      virtualTop,
      physicalTop: finalPhysical,
      scaled: scaler.scaled,
      frameWorkMs: now() - t0,
    });
    this.statsSnapshot = snapshot;
    this.opts.onFrame?.(snapshot);
  };

  /** Visible window + overscan, capped at the pool size. */
  private computeRange(virtualTop: number): void {
    const n = this.rowCount;
    const pool = this.slots.length;
    if (n === 0 || pool === 0) {
      this.rangeStart = 0;
      this.rangeCount = 0;
      return;
    }
    const tree = this.heights;
    const firstVisible = tree.findIndexByOffset(virtualTop);
    const lastVisible = tree.findIndexByOffset(virtualTop + Math.max(this.viewportH - 0.5, 0));
    let start = firstVisible - this.overscan;
    let end = lastVisible + this.overscan;
    if (start < 0) start = 0;
    if (end > n - 1) end = n - 1;
    if (end - start + 1 > pool) {
      // Rows shorter than minRowHeight: keep visible rows, trim overscan.
      start = Math.max(0, Math.min(start, firstVisible));
      end = Math.min(end, start + pool - 1);
    }
    this.rangeStart = start;
    this.rangeCount = end - start + 1;
  }

  /** Recycle: slots outside the window are freed and reused for newly visible rows. */
  private assignSlots(): void {
    const start = this.rangeStart;
    const count = this.rangeCount;
    const pool = this.slots.length;
    const slotIndex = this.slotIndex;
    const rangeSlot = this.rangeSlot;
    const free = this.freeStack;
    rangeSlot.fill(-1, 0, pool);
    let freeTop = 0;
    for (let s = 0; s < pool; s++) {
      const idx = slotIndex[s] as number;
      const k = idx - start;
      if (idx >= 0 && k >= 0 && k < count && rangeSlot[k] === -1) {
        rangeSlot[k] = s;
      } else {
        free[freeTop++] = s;
      }
    }
    for (let k = 0; k < count; k++) {
      if (rangeSlot[k] !== -1) continue;
      const s = free[--freeTop] as number;
      slotIndex[s] = start + k;
      this.slotVersion[s] = 0; // force render
      rangeSlot[k] = s;
    }
    // Remaining free slots become idle.
    for (let f = 0; f < freeTop; f++) slotIndex[free[f] as number] = -1;
  }

  private write(physicalTop: number, virtualTop: number, gutter: number, prevPhysical: number): number {
    const scaler = this.scaler;
    const tree = this.heights;

    if (gutter !== this.appliedGutter) {
      this.appliedGutter = gutter;
      this.headerGroup.style.paddingRight = `${gutter}px`;
    }
    const spacerH = scaler.physicalHeight;
    if (spacerH !== this.appliedSpacer) {
      this.appliedSpacer = spacerH;
      this.spacer.style.height = `${spacerH}px`;
    }
    if (this.scrollLeft !== this.appliedScrollLeft) {
      this.appliedScrollLeft = this.scrollLeft;
      this.headerRow.style.transform = `translate3d(${-this.scrollLeft}px,0,0)`;
    }

    const doc = this.root.ownerDocument;
    const active = doc.activeElement;
    let focusLost = false;

    // Hide idle slots.
    const pool = this.slots.length;
    for (let s = 0; s < pool; s++) {
      if ((this.slotIndex[s] as number) < 0 && !this.slotHidden[s]) {
        const slot = this.slots[s] as Slot;
        if (s === this.focusedSlot && slot.row.contains(active)) focusLost = true;
        slot.row.hidden = true;
        slot.row.style.display = 'none';
        this.slotHidden[s] = 1;
        this.slotVersion[s] = 0;
        this.slotY[s] = Number.NaN;
        this.verifyVer[s] = 0;
      }
    }

    // Patch rows in index order; y accumulates from one prefix sum (O(log N) + O(rows)).
    const start = this.rangeStart;
    const count = this.rangeCount;
    let y = physicalTop + tree.prefixSum(start) - virtualTop;
    let activeRendered = false;
    for (let k = 0; k < count; k++) {
      const s = this.rangeSlot[k] as number;
      const index = start + k;
      const slot = this.slots[s] as Slot;
      const height = tree.get(index);
      const currentVersion = this.dataVersion;
      if (this.slotVersion[s] !== currentVersion) {
        if (s === this.focusedSlot && slot.row.contains(active) && index !== this.activeRow) focusLost = true;
        this.slotVersion[s] = currentVersion;
        this.renderSlot(s, slot, index);
        if (this.destroyed) return prevPhysical;
        const observed = this.observedHeight[s] as number;
        if (
          this.root.isConnected !== false &&
          this.slotVersion[s] === currentVersion &&
          observed > 0 &&
          observed !== tree.get(index)
        ) {
          this.enqueueVerify(s, index, currentVersion);
        }
      }
      if (this.slotHidden[s]) {
        slot.row.hidden = false;
        slot.row.style.display = 'grid';
        this.slotHidden[s] = 0;
      }
      const tabCol = index === this.activeRow ? this.activeCol : -1;
      if (this.slotTabCol[s] !== tabCol) this.applyTabIndex(s, slot, tabCol);
      if (this.slotY[s] !== y) {
        this.slotY[s] = y;
        slot.row.style.transform = `translateY(${y}px)`;
      }
      if (index === this.activeRow) activeRendered = true;
      y += height;
    }

    this.root.tabIndex = activeRendered ? -1 : 0;

    let actualTop = prevPhysical;
    const write = this.pendingPhysicalWrite;
    if (write >= 0) {
      this.pendingPhysicalWrite = -1;
      const beforeTop = this.viewport.scrollTop;
      this.viewport.scrollTop = write;
      actualTop = this.viewport.scrollTop;
      if (Math.abs(actualTop - beforeTop) > 0) {
        scaler.notePhysicalWrite(actualTop);
      } else {
        scaler.syncPhysicalTop(actualTop);
      }
    }

    if (focusLost && !this.focusPending) {
      this.root.focus({ preventScroll: true });
      this.focusedSlot = -1;
    }
    if ((this.focusPending || doc.activeElement === this.root) && activeRendered) {
      const s = this.slotForRow(this.activeRow);
      const cell = s >= 0 ? (this.slots[s] as Slot).cells[this.activeCol] : undefined;
      if (cell) {
        this.focusPending = false;
        if (doc.activeElement !== cell) cell.focus({ preventScroll: true });
      }
    }

    return actualTop;
  }

  private renderSlot(s: number, slot: Slot, index: number): void {
    const row = slot.row;
    row.setAttribute('aria-rowindex', String(index + 2));
    row.dataset.index = String(index);
    const cells = slot.cells;
    for (let c = 0; c < cells.length; c++) this.opts.renderCell(cells[c] as HTMLElement, index, c, this);
    const expanded = this.isExpanded(index);
    if (slot.detail) {
      if (expanded) {
        this.opts.renderDetail?.(slot.detail, index, this);
        if (!this.slotExpanded[s]) slot.detail.hidden = false;
      } else if (this.slotExpanded[s]) {
        slot.detail.hidden = true;
        slot.detail.textContent = '';
      }
      row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }
    this.slotExpanded[s] = expanded ? 1 : 0;
    // Tab index depends on the row, force re-apply.
    this.slotTabCol[s] = -2;
  }

  private applyTabIndex(s: number, slot: Slot, tabCol: number): void {
    const cells = slot.cells;
    for (let c = 0; c < cells.length; c++) (cells[c] as HTMLElement).tabIndex = c === tabCol ? 0 : -1;
    this.slotTabCol[s] = tabCol;
  }

  private enqueueVerify(slot: number, row: number, version: number): void {
    if (this.verifyVer[slot] !== version) {
      this.verifyList[this.verifyCount++] = slot;
    }
    this.verifyVer[slot] = version;
    this.verifyRow[slot] = row;
  }

  private slotForRow(rowIndex: number): number {
    const k = rowIndex - this.rangeStart;
    return k >= 0 && k < this.rangeCount ? (this.rangeSlot[k] as number) : -1;
  }

  /** Size the pool to `visibleRows + 2 * overscan`. Grows only when the viewport grows. */
  private ensurePool(): void {
    const needed = Math.ceil(this.viewportH / this.minRow) + 1 + 2 * this.overscan;
    const have = this.slots.length;
    if (needed <= have) return;
    const doc = this.root.ownerDocument;
    const frag = doc.createDocumentFragment();
    const hasDetail = typeof this.opts.renderDetail === 'function';
    const minWidthCss = `var(--fg-min-width, ${this.autoMinWidth}px)`;
    for (let s = have; s < needed; s++) {
      const row = doc.createElement('div');
      row.className = 'fg-row';
      row.setAttribute('role', 'row');
      row.hidden = true;
      Object.assign(row.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '100%',
        minWidth: minWidthCss,
        display: 'none',
        gridTemplateColumns: 'var(--fg-columns)',
        contain: 'layout style',
      });
      const cells: HTMLElement[] = [];
      for (let c = 0; c < this.columns.length; c++) {
        const cell = doc.createElement('div');
        cell.className = 'fg-cell';
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-colindex', String(c + 1));
        cell.dataset.col = String(c);
        cell.tabIndex = -1;
        row.appendChild(cell);
        cells.push(cell);
      }
      let detail: HTMLElement | null = null;
      if (hasDetail) {
        detail = doc.createElement('div');
        detail.className = 'fg-detail';
        detail.setAttribute('role', 'gridcell');
        detail.setAttribute('aria-colspan', String(this.columns.length));
        detail.style.gridColumn = '1 / -1';
        detail.hidden = true;
        row.appendChild(detail);
      }
      this.slots.push({ row, cells, detail });
      this.slotOf.set(row, s);
      frag.appendChild(row);
      this.ro.observe(row, { box: 'border-box' });
    }
    this.layer.appendChild(frag);
    this.slotIndex = growInt32(this.slotIndex, needed, -1);
    this.slotVersion = growInt32(this.slotVersion, needed, 0);
    this.slotTabCol = growInt32(this.slotTabCol, needed, -2);
    this.slotY = growFloat64(this.slotY, needed, Number.NaN);
    this.slotExpanded = growUint8(this.slotExpanded, needed, 0);
    this.slotHidden = growUint8(this.slotHidden, needed, 1);
    this.freeStack = new Int32Array(needed);
    this.rangeSlot = new Int32Array(needed);
    this.measured = growFloat64(this.measured, needed, 0);
    this.measuredRow = growInt32(this.measuredRow, needed, -1);
    this.measuredVer = growInt32(this.measuredVer, needed, 0);
    this.observedHeight = growFloat64(this.observedHeight, needed, 0);
    this.verifyVer = growInt32(this.verifyVer, needed, 0);
    this.verifyRow = growInt32(this.verifyRow, needed, -1);
    this.verifyList = growInt32(this.verifyList, needed, 0);
    this.measureIdx = new Int32Array(needed);
    this.measureH = new Float64Array(needed);
  }

  private bumpDataVersion(): void {
    if (this.dataVersion >= 0x7ffffffe) {
      this.dataVersion = 1;
      this.slotVersion.fill(0);
      this.measuredVer.fill(0);
      this.verifyVer.fill(0);
    } else {
      this.dataVersion++;
    }
  }

  private syncViewportMetrics(): void {
    if (this.viewportDirty || this.viewportH <= 0) {
      const ch = this.viewport.clientHeight;
      const cw = this.viewport.clientWidth;
      if (ch > 0 || cw > 0) {
        this.viewportH = ch;
        this.viewportW = cw;
      }
    }
  }

  private computeScrollTarget(rowIndex: number, align: ScrollAlign, vh: number): number | null {
    const top = this.heights.prefixSum(rowIndex);
    const h = this.heights.get(rowIndex);
    const cur = this.scaler.virtualTop;
    if (align === 'center') return top - (vh - h) / 2;
    if (align === 'end') return top + h - vh;
    if (align === 'nearest') {
      if (h > vh) {
        if (top <= cur && top + h >= cur + vh) return null;
        return top;
      }
      if (top >= cur && top + h <= cur + vh) return null;
      return top < cur ? top : top + h - vh;
    }
    return top;
  }

  private expectedHeightForKey(key: number): number {
    if (this.expanded.has(key)) {
      return this.expandedHeightCache.get(key) ?? this.heightCache.get(key) ?? this.baseline;
    }
    return this.heightCache.get(key) ?? this.baseline;
  }

  private rebuildHeights(): void {
    // Learn once from a uniform first viewport. Use the new estimate only
    // on rebuild so a measurement never shifts unseen rows mid-scroll.
    const est = this.baseline;
    if (this.heightCache.size === 0 && (this.expanded.size === 0 || this.expandedHeightCache.size === 0)) {
      this.heights.reset(this.rowCount, est);
    } else {
      const getKey = this.getKey;
      this.heights.reset(this.rowCount, (i) => this.expectedHeightForKey(getKey(i)));
    }
    this.scaler.setMetrics(this.heights.totalHeight(), this.viewportH);
  }

  private syncAriaRowCount(): void {
    this.root.setAttribute('aria-rowcount', String(this.rowCount + 1));
  }
}

function setBoundedCache(cache: Map<number, number>, key: number, value: number, maxEntries: number): void {
  if (maxEntries <= 0) return;
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function computeMinColumnsWidth(columns: readonly ColumnDef[]): number {
  let total = 0;
  for (let i = 0; i < columns.length; i++) {
    const w = (columns[i] as ColumnDef).width.trim();
    const px = /^(\d+(?:\.\d+)?)px$/i.exec(w) ?? /^minmax\(\s*(\d+(?:\.\d+)?)px\s*,/i.exec(w);
    if (px) total += Number(px[1]);
  }
  return total;
}

function isInteractiveDescendant(el: Element): boolean {
  if (el.classList.contains('fg-cell') || el.classList.contains('fg-row') || el.classList.contains('fg-root')) {
    return false;
  }
  return (
    el.closest('input, textarea, select, button, a[href], [contenteditable="true"], [contenteditable=""]') !==
    null
  );
}

function identity(i: number): number {
  return i;
}

function sanitizeRowCount(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(0x7fffffff, Math.trunc(v));
}

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return v === Infinity ? max : min;
  const n = Math.trunc(v);
  return n < min ? min : n > max ? max : n;
}

function growInt32(src: Int32Array, size: number, fill: number): Int32Array<ArrayBuffer> {
  const out = new Int32Array(size).fill(fill);
  out.set(src.subarray(0, Math.min(src.length, size)));
  return out;
}

function growFloat64(src: Float64Array, size: number, fill: number): Float64Array<ArrayBuffer> {
  const out = new Float64Array(size).fill(fill);
  out.set(src.subarray(0, Math.min(src.length, size)));
  return out;
}

function growUint8(src: Uint8Array, size: number, fill: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size).fill(fill);
  out.set(src.subarray(0, Math.min(src.length, size)));
  return out;
}
