import './styles.css';
import {
  LatestQueryChannel,
  VirtualGrid,
  type ColumnDef,
} from 'fenwick-grid';
import { PerformanceHud } from './hud.js';
import { NaiveGrid } from './naive-grid.js';
import {
  LEVELS,
  MESSAGES,
  SERVICES,
  TOTAL_ROWS,
  formatRowPayload,
  formatTimestamp,
  getRow,
  type QueryRequest,
  type QueryResponseMsg,
  type ReadyMsg,
  type SortColumn,
  type SortDir,
} from './protocol.js';

const COLUMNS: ColumnDef[] = [
  { id: 'id', header: '#', width: '88px', sortable: true },
  { id: 'timestamp', header: 'Time (UTC)', width: '116px', sortable: true },
  { id: 'level', header: 'Level', width: '84px', sortable: true },
  { id: 'service', header: 'Service', width: '132px', sortable: true },
  { id: 'status', header: 'Status', width: '74px', sortable: true },
  { id: 'latency', header: 'Latency', width: '98px', sortable: true },
  { id: 'message', header: 'Message', width: 'minmax(280px, 1fr)', sortable: true },
];

const SORT_COLS: SortColumn[] = ['id', 'timestamp', 'level', 'service', 'status', 'latency', 'message'];
const numFmt = new Intl.NumberFormat('en-US');

// State
let viewIndices: Uint32Array | null = null;
let matchedCount = TOTAL_ROWS;
let queryText = '';
let sortCol: SortColumn = 'id';
let sortDir: SortDir = 'asc';
let workerElapsedMs: number | null = null;
let mode: 'optimized' | 'naive' = 'optimized';
let grid: VirtualGrid | null = null;
let naiveGrid: NaiveGrid | null = null;
let naiveTimer: ReturnType<typeof setInterval> | 0 = 0;
let searchTimer: ReturnType<typeof setTimeout> | 0 = 0;

// DOM refs
const host = mustEl('grid-host');
const searchInput = mustEl<HTMLInputElement>('search-input');
const matchCountEl = mustEl('match-count');
const queryTimeEl = mustEl('query-time');
const discardedBadgeEl = mustEl('discarded-badge');
const workerBadgeEl = mustEl('worker-badge');
const chaosBtn = mustEl<HTMLButtonElement>('btn-chaos-toggle');
const chaosLabelEl = mustEl('chaos-label');
const chaosBannerEl = mustEl('chaos-banner');
const activeCellEl = mustEl('active-cell-readout');

function rowIdAt(rowIndex: number): number {
  if (viewIndices && rowIndex >= 0 && rowIndex < viewIndices.length) {
    return viewIndices[rowIndex]!;
  }
  return rowIndex;
}

function updateQueryMeta(count: number, elapsedMs: number | null, regexError: string | null): void {
  if (regexError) {
    matchCountEl.textContent = `Invalid regex`;
    matchCountEl.title = regexError;
    matchCountEl.classList.add('text-bad');
  } else {
    matchCountEl.textContent = `${numFmt.format(count)} rows`;
    matchCountEl.title = '';
    matchCountEl.classList.remove('text-bad');
  }
  queryTimeEl.textContent = elapsedMs !== null ? `worker ${elapsedMs.toFixed(1)} ms` : '—';
  const dropped = channel.discarded;
  if (dropped > 0) {
    discardedBadgeEl.hidden = false;
    discardedBadgeEl.textContent = `${dropped} stale dropped`;
  } else {
    discardedBadgeEl.hidden = true;
  }
}

function syncSortIndicators(): void {
  if (!grid) return;
  for (let c = 0; c < SORT_COLS.length; c++) {
    const col = SORT_COLS[c]!;
    if (col === sortCol) {
      grid.setSortIndicator(c, sortDir === 'asc' ? 'ascending' : 'descending');
    } else {
      grid.setSortIndicator(c, 'none');
    }
  }
}

function createOptimizedGrid(): VirtualGrid {
  const g = new VirtualGrid({
    container: host,
    columns: COLUMNS,
    rowCount: matchedCount,
    estimatedRowHeight: 40,
    minRowHeight: 36,
    overscan: 6,
    ariaLabel: '1,000,000 telemetry log rows',
    getRowKey: (rowIndex) => rowIdAt(rowIndex),
    renderCell: (cell, rowIndex, colIndex, instance) => {
      const id = rowIdAt(rowIndex);
      const rec = getRow(id);
      cell.className = 'fg-cell';
      switch (colIndex) {
        case 0: {
          const exp = instance.isExpanded(rowIndex);
          cell.classList.add('cell-mono', 'cell-id');
          cell.textContent = `${exp ? '▾' : '▸'} ${numFmt.format(id + 1)}`;
          break;
        }
        case 1:
          cell.classList.add('cell-mono', 'cell-muted');
          cell.textContent = formatTimestamp(rec.timestampMs);
          break;
        case 2: {
          const lvl = LEVELS[rec.levelId] as string;
          cell.classList.add('cell-level');
          let badge = cell.firstElementChild as HTMLElement | null;
          if (!badge) {
            badge = document.createElement('span');
            cell.textContent = '';
            cell.appendChild(badge);
          }
          badge.className = `level-badge level-${lvl.toLowerCase()}`;
          badge.textContent = lvl;
          break;
        }
        case 3:
          cell.classList.add('cell-mono');
          cell.textContent = SERVICES[rec.serviceId] as string;
          break;
        case 4:
          cell.classList.add('cell-mono', 'cell-num', rec.status >= 500 ? 'status-5xx' : rec.status >= 400 ? 'status-4xx' : 'status-2xx');
          cell.textContent = String(rec.status);
          break;
        case 5:
          cell.classList.add('cell-mono', 'cell-num', rec.latencyMs >= 500 ? 'lat-slow' : rec.latencyMs >= 100 ? 'lat-mid' : 'lat-fast');
          cell.textContent = `${rec.latencyMs.toFixed(1)} ms`;
          break;
        case 6:
          cell.classList.add('cell-msg');
          cell.textContent = MESSAGES[rec.messageId] as string;
          break;
      }
    },
    renderDetail: (detail, rowIndex) => {
      const rec = getRow(rowIdAt(rowIndex));
      let pre = detail.firstElementChild as HTMLElement | null;
      if (!pre) {
        pre = document.createElement('pre');
        pre.className = 'payload-pre';
        detail.textContent = '';
        detail.appendChild(pre);
      }
      pre.textContent = formatRowPayload(rec);
    },
    onSort: (colIndex) => {
      const clicked = SORT_COLS[colIndex];
      if (!clicked) return;
      if (sortCol === clicked) {
        sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        sortCol = clicked;
        sortDir = clicked === 'latency' ? 'desc' : 'asc';
      }
      syncSortIndicators();
      void runQuery();
    },
    onCellClick: (rowIndex, colIndex) => {
      // Toggle expand on the ID column or double-click-free single click on message/level row.
      if (colIndex === 0) {
        grid?.toggleExpanded(rowIndex);
      }
    },
    onActiveCellChange: (row, col) => {
      activeCellEl.textContent = `Active: R${numFmt.format(row + 1)} C${col + 1}`;
    },
  });
  return g;
}

// Mount optimized grid immediately (zero blank flash while worker warms up).
grid = createOptimizedGrid();
syncSortIndicators();

// Web Worker setup with sequence-ID cancellation & zero-copy Uint32Array transfers.
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const channel = new LatestQueryChannel<QueryRequest, QueryResponseMsg>(worker);

worker.addEventListener('message', (event: MessageEvent<ReadyMsg | QueryResponseMsg>) => {
  const data = event.data;
  if (data && 'type' in data && data.type === 'ready') {
    const mb = (data.indexBytes / (1024 * 1024)).toFixed(1);
    workerBadgeEl.textContent = `Worker ready · ${mb} MB index (${data.initMs.toFixed(0)} ms)`;
    workerBadgeEl.className = 'status-pill status-ready';
    void runQuery();
  }
});

async function runQuery(): Promise<void> {
  workerBadgeEl.textContent = 'Worker querying…';
  workerBadgeEl.className = 'status-pill status-loading';
  const res = await channel.request({ query: queryText, sortCol, sortDir });
  if (!res) return; // superseded by a newer keystroke/sort

  viewIndices = res.indices;
  matchedCount = res.matchedCount;
  workerElapsedMs = res.elapsedMs;

  if (mode === 'optimized' && grid) {
    grid.setRowCount(matchedCount);
    grid.scrollToOffset(0);
  } else if (mode === 'naive' && naiveGrid) {
    naiveGrid.setIndices(res.indices);
  }

  updateQueryMeta(matchedCount, workerElapsedMs, res.regexError);
  workerBadgeEl.textContent = `Worker idle · ${res.elapsedMs.toFixed(1)} ms`;
  workerBadgeEl.className = 'status-pill status-ready';
}

// Controls
searchInput.addEventListener('input', () => {
  queryText = searchInput.value;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    void runQuery();
  }, 55);
});

window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== searchInput && !(e.ctrlKey || e.metaKey || e.altKey)) {
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
      e.preventDefault();
      searchInput.focus();
    }
  } else if (e.key === 'Escape' && document.activeElement === searchInput) {
    searchInput.blur();
  }
});

mustEl('btn-jump-start').addEventListener('click', () => {
  if (mode === 'optimized' && grid) {
    grid.setActiveCell(0, 0, false);
    grid.scrollToIndex(0, 'start');
  } else if (naiveGrid) {
    naiveGrid.viewport.scrollTop = 0;
  }
});

mustEl('btn-jump-mid').addEventListener('click', () => {
  const target = Math.floor(matchedCount / 2);
  if (mode === 'optimized' && grid && matchedCount > 0) {
    grid.setActiveCell(target, 0, false);
    grid.scrollToIndex(target, 'center');
  } else if (naiveGrid) {
    naiveGrid.viewport.scrollTop = naiveGrid.getPhysicalHeight() / 2;
  }
});

mustEl('btn-jump-end').addEventListener('click', () => {
  if (matchedCount === 0) return;
  const last = matchedCount - 1;
  if (mode === 'optimized' && grid) {
    grid.setActiveCell(last, 0, false);
    grid.scrollToOffset(Number.MAX_VALUE);
  } else if (naiveGrid) {
    naiveGrid.viewport.scrollTop = naiveGrid.getPhysicalHeight();
  }
});

mustEl('btn-expand-random').addEventListener('click', () => {
  if (mode !== 'optimized' || !grid || matchedCount === 0) return;
  const stats = grid.getStats();
  const first = Math.max(0, stats.firstIndex);
  const last = Math.min(matchedCount - 1, stats.lastIndex >= 0 ? stats.lastIndex : Math.min(matchedCount - 1, 20));
  const span = Math.max(1, last - first + 1);
  const picks = Math.min(3, span);
  for (let p = 0; p < picks; p++) {
    const idx = first + Math.floor(Math.random() * span);
    grid.toggleExpanded(idx, true);
  }
});

mustEl('btn-collapse-all').addEventListener('click', () => {
  if (mode === 'optimized' && grid) grid.collapseAll();
});

function setMode(next: 'optimized' | 'naive'): void {
  if (next === mode) return;
  mode = next;
  if (naiveTimer) {
    clearInterval(naiveTimer);
    naiveTimer = 0;
  }
  if (mode === 'naive') {
    grid?.destroy();
    grid = null;
    const indices = viewIndices ?? buildIdentity(matchedCount);
    naiveGrid = new NaiveGrid(host, indices);
    hud.reset();
    // Drive periodic layout thrashing via macrotask so clicks on the toggle stay responsive
    // while the HUD shows the real FPS collapse from unrecycled DOM + offsetHeight reads.
    naiveTimer = setInterval(() => {
      naiveGrid?.forceThrashTick();
    }, 32);
    chaosBtn.setAttribute('aria-pressed', 'true');
    chaosBtn.classList.add('is-naive');
    chaosLabelEl.textContent = 'Engine: Naive';
    chaosBannerEl.hidden = false;
  } else {
    naiveGrid?.destroy();
    naiveGrid = null;
    grid = createOptimizedGrid();
    syncSortIndicators();
    hud.reset();
    chaosBtn.setAttribute('aria-pressed', 'false');
    chaosBtn.classList.remove('is-naive');
    chaosLabelEl.textContent = 'Engine: Optimized';
    chaosBannerEl.hidden = true;
  }
}

chaosBtn.addEventListener('click', () => {
  setMode(mode === 'optimized' ? 'naive' : 'optimized');
});

// Live Performance HUD
const hud = new PerformanceHud({
  mode: () => mode,
  domRowCount: () => {
    if (mode === 'optimized') {
      return host.querySelectorAll('.fg-row:not([hidden])').length;
    }
    return naiveGrid?.getActiveRowCount() ?? 0;
  },
  totalRowCount: () => matchedCount,
  fenwickTree: () => grid?.heights ?? null,
  workerElapsedMs: () => workerElapsedMs,
  virtualHeight: () => (mode === 'optimized' ? (grid?.getStats().virtualHeight ?? 0) : (naiveGrid?.getVirtualHeight() ?? 0)),
  physicalHeight: () => (mode === 'optimized' ? (grid?.getStats().physicalHeight ?? 0) : (naiveGrid?.getPhysicalHeight() ?? 0)),
  scaled: () => (mode === 'optimized' ? (grid?.getStats().scaled ?? false) : true),
});

function buildIdentity(count: number): Uint32Array {
  const arr = new Uint32Array(count);
  for (let i = 0; i < count; i++) arr[i] = i;
  return arr;
}

function mustEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

window.addEventListener('beforeunload', () => {
  hud.destroy();
  channel.dispose();
  worker.terminate();
  if (naiveTimer) clearInterval(naiveTimer);
  grid?.destroy();
  naiveGrid?.destroy();
});
