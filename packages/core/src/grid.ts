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
 *  3. write   — patch recycled row nodes + `translate3d` transforms in one pass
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
  private readonly minRow: number;
  private readonly overscan: number;
  private readonly getKey: (rowIndex: number) => number;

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
  private hasMeasure = new Uint8Array(0);
  private measureIdx = new Int32Array(0);
  private measureH = new Float64Array(0);
  private rangeStart = 0;
  private rangeCount = 0;

  // --- frame state ---
  private frameScheduled = false;
  private rafId = 0;
  private scrollPending = false;
  private viewportDirty = true;
  private measurePending = false;
  private forceResync = false;
  private idleResync = false;
  private idleTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private lastScrollEvent = 0;
  private lastInput = 0;
  private draggingThumb = false;
  private viewportH = 0;
  private viewportW = 0;
  private scrollLeft = 0;
  private appliedScrollLeft = -1;
  private appliedSpacer = -1;
  private pendingPhysicalWrite = -1;

  // --- a11y / interaction state ---
  private activeRow = 0;
  private activeCol = 0;
  private focusPending = false;
  private focusedSlot = -1;
  private readonly expanded = new Set<number>();
  private readonly heightCache = new Map<number, number>();
  private readonly ro: ResizeObserver;
  private readonly stats: FrameStats = {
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
  };

  /**
   * Create and mount a new {@link VirtualGrid} inside `options.container`.
   *
   * @param options - Grid configuration and rendering callbacks.
   */
  constructor(options: VirtualGridOptions) {
    this.opts = options;
    this.columns = options.columns.slice();
    if (this.columns.length === 0) throw new Error('VirtualGrid needs at least one column');
    this.estimated = options.estimatedRowHeight ?? 36;
    this.minRow = Math.max(1, options.minRowHeight ?? this.estimated);
    this.overscan =
      options.overscan !== undefined && Number.isFinite(options.overscan)
        ? Math.max(0, Math.trunc(options.overscan))
        : 6;
    this.getKey = options.getRowKey ?? identity;
    this.rowCount = sanitizeRowCount(options.rowCount);
    this.heights = new FenwickTree(this.rowCount, this.estimated);
    this.scaler = new ScrollScaler(options.maxPhysicalHeight ?? MAX_PHYSICAL_HEIGHT);

    const doc = options.container.ownerDocument;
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
    Object.assign(spacer.style, { width: '1px', height: '0px', minWidth: 'var(--fg-min-width, 0px)' });
    const layer = doc.createElement('div');
    layer.className = 'fg-layer';
    layer.setAttribute('role', 'rowgroup');
    Object.assign(layer.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      minWidth: 'var(--fg-min-width, 0px)',
      height: '0',
    });
    viewport.append(spacer, layer);
    root.append(headerGroup, viewport);
    options.container.appendChild(root);

    this.root = root;
    this.viewport = viewport;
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
    doc.defaultView?.addEventListener('pointerup', this.onPointerUp);
    doc.defaultView?.addEventListener('pointercancel', this.onPointerUp);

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
    this.rowCount = sanitizeRowCount(rowCount);
    this.rebuildHeights();
    if (this.activeRow >= this.rowCount) this.activeRow = Math.max(0, this.rowCount - 1);
    this.syncAriaRowCount();
    this.refresh();
  }

  /** Re-render every visible row on the next frame (data or ordering changed). */
  refresh(): void {
    this.dataVersion++;
    this.measurePending = false;
    this.hasMeasure.fill(0);
    this.requestFrame();
  }

  /** Re-render a single row if it is on screen. */
  refreshRow(rowIndex: number): void {
    for (let s = 0; s < this.slotIndex.length; s++) {
      if (this.slotIndex[s] === rowIndex) this.slotVersion[s] = 0;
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
    return this.expanded.has(this.getKey(rowIndex));
  }

  /** Toggle (or force) the expanded state of a row. Heights are re-measured and anchored. */
  toggleExpanded(rowIndex: number, force?: boolean): boolean {
    if (rowIndex < 0 || rowIndex >= this.rowCount) return false;
    const key = this.getKey(rowIndex);
    const next = force ?? !this.expanded.has(key);
    if (next) this.expanded.add(key);
    else this.expanded.delete(key);
    this.refreshRow(rowIndex);
    return next;
  }

  /** Collapse all rows. */
  collapseAll(): void {
    this.expanded.clear();
    this.refresh();
  }

  /** Scroll so `rowIndex` is visible. */
  scrollToIndex(rowIndex: number, align: ScrollAlign = 'start'): void {
    if (this.rowCount === 0) return;
    const i = clampInt(rowIndex, 0, this.rowCount - 1);
    const top = this.heights.prefixSum(i);
    const h = this.heights.get(i);
    const vh = this.viewportH;
    const cur = this.scaler.virtualTop;
    let target = top;
    if (align === 'center') target = top - (vh - h) / 2;
    else if (align === 'end') target = top + h - vh;
    else if (align === 'nearest') {
      if (top >= cur && top + h <= cur + vh) return;
      target = top < cur ? top : top + h - vh;
    }
    this.scrollToOffset(target);
  }

  /** Scroll to a virtual pixel offset. */
  scrollToOffset(virtualTop: number): void {
    this.scaler.setMetrics(this.heights.totalHeight(), this.viewportH);
    this.scaler.setVirtualTop(virtualTop);
    this.forceResync = true;
    this.requestFrame();
  }

  /** Return the coordinates of the currently active (roving focus) cell. */
  getActiveCell(): { row: number; col: number } {
    return { row: this.activeRow, col: this.activeCol };
  }

  /** Move the roving focus; scrolls the row into view and focuses its cell when `focus` is true. */
  setActiveCell(rowIndex: number, colIndex: number, focus = true): void {
    if (this.rowCount === 0) return;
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
    const cell = this.headerCells[colIndex];
    if (cell && this.columns[colIndex]?.sortable) cell.setAttribute('aria-sort', direction);
  }

  /** Return the latest frame rendering statistics snapshot. */
  getStats(): Readonly<FrameStats> {
    return this.stats;
  }

  /** Cancel pending frames, disconnect observers, detach listeners, and remove DOM. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.ro.disconnect();
    const win = this.root.ownerDocument.defaultView;
    win?.removeEventListener('pointerup', this.onPointerUp);
    win?.removeEventListener('pointercancel', this.onPointerUp);
    this.root.remove();
  }

  // ------------------------------------------------------------------ events (no layout reads)

  private readonly onScroll = (): void => {
    this.lastScrollEvent = now();
    this.scrollPending = true;
    this.requestFrame();
  };

  private readonly onWheel = (e: WheelEvent): void => {
    this.lastInput = now();
    if (!this.scaler.scaled) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= this.viewportH;
    if (this.scaler.wheelAtEdge(dy)) {
      this.lastScrollEvent = this.lastInput;
      this.requestFrame();
    }
  };

  private readonly onTouch = (): void => {
    this.lastInput = now();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    // Pointer on the vertical scrollbar gutter → absolute (thumb) mapping.
    if (e.target === this.viewport && e.offsetX >= this.viewportW) this.draggingThumb = true;
  };

  private readonly onPointerUp = (): void => {
    this.draggingThumb = false;
  };

  private readonly onResize = (entries: ResizeObserverEntry[]): void => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] as ResizeObserverEntry;
      if (entry.target === this.viewport) {
        this.viewportDirty = true;
        continue;
      }
      const slot = this.slotOf.get(entry.target);
      if (slot === undefined) continue;
      const row = this.slotIndex[slot] as number;
      if (row < 0 || this.slotHidden[slot]) continue;
      const box = entry.borderBoxSize;
      const h = box && box.length > 0 ? (box[0] as ResizeObserverSize).blockSize : entry.contentRect.height;
      if (h <= 0) continue;
      this.measured[slot] = h;
      this.measuredRow[slot] = row;
      this.hasMeasure[slot] = 1;
      this.measurePending = true;
    }
    this.requestFrame();
  };

  private readonly onClick = (e: MouseEvent): void => {
    const target = e.target as Element | null;
    if (!target) return;
    const sortBtn = target.closest('.fg-sort') as HTMLElement | null;
    if (sortBtn && this.root.contains(sortBtn)) {
      this.opts.onSort?.(Number(sortBtn.dataset.col), e);
      return;
    }
    const cell = target.closest('[role="gridcell"]') as HTMLElement | null;
    const rowEl = cell?.parentElement;
    if (!cell || !rowEl) return;
    const slot = this.slotOf.get(rowEl);
    if (slot === undefined) return;
    const row = this.slotIndex[slot] as number;
    if (row < 0) return;
    const col = Number(cell.dataset.col ?? this.activeCol);
    this.setActiveCell(row, col, true);
    this.opts.onCellClick?.(row, col, e);
  };

  private readonly onFocusIn = (e: FocusEvent): void => {
    const rowEl = (e.target as Element | null)?.closest('.fg-row');
    this.focusedSlot = rowEl ? (this.slotOf.get(rowEl) ?? -1) : -1;
  };

  private readonly onRootFocus = (): void => {
    // Root holds focus while the active row is scrolled out; the write phase
    // hands focus back to the active cell once it is rendered again. Never
    // scrolls here (mouse users would be yanked back).
    this.focusPending = true;
    this.requestFrame();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.lastInput = now();
    const target = e.target as Element | null;
    if (target && target.closest('.fg-header')) return;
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
    const quiet = now() - this.lastScrollEvent;
    if (quiet >= IDLE_RESYNC_MS) {
      this.idleResync = true;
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
    if (this.viewportDirty) {
      this.viewportH = vp.clientHeight;
      this.viewportW = vp.clientWidth;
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

    if (this.scrollPending) {
      this.scrollPending = false;
      const t = now();
      const mode: ScrollMode =
        !this.draggingThumb &&
        t - this.lastInput < RELATIVE_INPUT_WINDOW_MS &&
        Math.abs(physical - scaler.physicalTop) < this.viewportH * 3
          ? 'relative'
          : 'absolute';
      scaler.onScroll(physical, mode);
    }

    if (this.measurePending) {
      this.measurePending = false;
      let count = 0;
      const slots = this.hasMeasure.length;
      for (let s = 0; s < slots; s++) {
        if (!this.hasMeasure[s]) continue;
        this.hasMeasure[s] = 0;
        const row = this.measuredRow[s] as number;
        if (row < 0 || row >= this.rowCount) continue;
        const h = this.measured[s] as number;
        this.measureIdx[count] = row;
        this.measureH[count] = h;
        count++;
        const key = this.getKey(row);
        if (Math.abs(h - this.estimated) > 0.5) this.heightCache.set(key, h);
        else if (this.heightCache.size > 0) this.heightCache.delete(key);
      }
      if (count > 0) {
        const anchored = applyHeightUpdates(tree, scaler.virtualTop, this.measureIdx, this.measureH, count);
        scaler.setMetrics(tree.totalHeight(), this.viewportH);
        scaler.setVirtualTop(anchored);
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
    this.write(physicalUsed, virtualTop);

    const st = this.stats;
    st.firstIndex = this.rangeCount > 0 ? this.rangeStart : -1;
    st.lastIndex = this.rangeCount > 0 ? this.rangeStart + this.rangeCount - 1 : -1;
    st.renderedRows = this.rangeCount;
    st.poolSize = this.slots.length;
    st.rowCount = this.rowCount;
    st.virtualHeight = tree.totalHeight();
    st.physicalHeight = scaler.physicalHeight;
    st.virtualTop = virtualTop;
    st.physicalTop = physicalUsed;
    st.scaled = scaler.scaled;
    st.frameWorkMs = now() - t0;
    this.opts.onFrame?.(st);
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

  private write(physicalTop: number, virtualTop: number): void {
    const scaler = this.scaler;
    const tree = this.heights;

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
        this.slotHidden[s] = 1;
        this.slotVersion[s] = 0;
        this.slotY[s] = Number.NaN;
      }
    }

    // Patch rows in index order; y accumulates from one prefix sum (O(log N) + O(rows)).
    const start = this.rangeStart;
    const count = this.rangeCount;
    let y = physicalTop + tree.prefixSum(start) - virtualTop;
    const version = this.dataVersion;
    const activeRow = this.activeRow;
    let activeRendered = false;
    for (let k = 0; k < count; k++) {
      const s = this.rangeSlot[k] as number;
      const index = start + k;
      const slot = this.slots[s] as Slot;
      if (this.slotVersion[s] !== version) {
        if (s === this.focusedSlot && slot.row.contains(active) && index !== activeRow) focusLost = true;
        this.renderSlot(s, slot, index);
        this.slotVersion[s] = version;
      }
      if (this.slotHidden[s]) {
        slot.row.hidden = false;
        this.slotHidden[s] = 0;
      }
      const tabCol = index === activeRow ? this.activeCol : -1;
      if (this.slotTabCol[s] !== tabCol) this.applyTabIndex(s, slot, tabCol);
      if (this.slotY[s] !== y) {
        this.slotY[s] = y;
        slot.row.style.transform = `translate3d(0,${y}px,0)`;
      }
      if (index === activeRow) activeRendered = true;
      y += tree.get(index);
    }

    this.root.tabIndex = activeRendered ? -1 : 0;

    const write = this.pendingPhysicalWrite;
    if (write >= 0) {
      this.pendingPhysicalWrite = -1;
      scaler.notePhysicalWrite(write);
      this.viewport.scrollTop = write;
    }

    if (focusLost && !this.focusPending) {
      this.root.focus({ preventScroll: true });
      this.focusedSlot = -1;
    }
    if ((this.focusPending || doc.activeElement === this.root) && activeRendered) {
      const s = this.slotForRow(activeRow);
      const cell = s >= 0 ? (this.slots[s] as Slot).cells[this.activeCol] : undefined;
      if (cell) {
        this.focusPending = false;
        if (doc.activeElement !== cell) cell.focus({ preventScroll: true });
      }
    }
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
        display: 'grid',
        gridTemplateColumns: 'var(--fg-columns)',
        willChange: 'transform',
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
        detail.setAttribute('aria-colindex', '1');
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
    this.hasMeasure = growUint8(this.hasMeasure, needed, 0);
    this.measureIdx = new Int32Array(needed);
    this.measureH = new Float64Array(needed);
  }

  private rebuildHeights(): void {
    const est = this.estimated;
    const cache = this.heightCache;
    if (cache.size === 0) {
      this.heights.reset(this.rowCount, est);
    } else {
      const getKey = this.getKey;
      this.heights.reset(this.rowCount, (i) => cache.get(getKey(i)) ?? est);
    }
    this.scaler.setMetrics(this.heights.totalHeight(), this.viewportH);
  }

  private syncAriaRowCount(): void {
    this.root.setAttribute('aria-rowcount', String(this.rowCount + 1));
  }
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
