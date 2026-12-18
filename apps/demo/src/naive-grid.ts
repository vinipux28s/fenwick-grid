import {
  LEVELS,
  MESSAGES,
  SERVICES,
  formatTimestamp,
  getRow,
} from './protocol.js';

const NAIVE_ROW_HEIGHT = 36;
/** Bounded subset so Naive Mode visibly tanks FPS via layout thrashing without crashing the tab. */
const NAIVE_DOM_WINDOW = 600;
const NAIVE_MAX_HEIGHT = 3_600_000;

/**
 * Intentionally unoptimized grid for the "Break Optimizations" toggle:
 *  - No DOM recycling: wipes and re-creates every visible row on every scroll frame.
 *  - Uses `style.top` instead of compositor-only `transform: translate3d(...)`.
 *  - Forces synchronous layout reads (`row.offsetHeight`) inside the write loop
 *    (classic read/write interleaving / layout thrashing).
 */
export class NaiveGrid {
  readonly root: HTMLElement;
  readonly viewport: HTMLElement;
  private readonly spacer: HTMLElement;
  private readonly layer: HTMLElement;
  private indices: Uint32Array;
  private destroyed = false;
  private lastRenderMs = 0;

  constructor(container: HTMLElement, indices: Uint32Array) {
    this.indices = indices;

    const root = document.createElement('div');
    root.className = 'fg-root naive-root';
    root.setAttribute('role', 'grid');
    root.setAttribute('aria-label', 'Telemetry logs (Naive mode)');
    Object.assign(root.style, {
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      overflow: 'hidden',
      height: '100%',
    });

    const header = document.createElement('div');
    header.className = 'fg-header naive-header';
    Object.assign(header.style, { overflow: 'hidden', flex: '0 0 auto' });
    const hrow = document.createElement('div');
    hrow.className = 'fg-header-row';
    Object.assign(hrow.style, {
      display: 'grid',
      gridTemplateColumns: 'var(--fg-columns)',
    });
    for (const label of ['#', 'Time (UTC)', 'Level', 'Service', 'Status', 'Latency', 'Message']) {
      const h = document.createElement('div');
      h.className = 'fg-colheader';
      h.textContent = label;
      hrow.appendChild(h);
    }
    header.appendChild(hrow);

    const viewport = document.createElement('div');
    viewport.className = 'fg-viewport naive-viewport';
    Object.assign(viewport.style, {
      position: 'relative',
      flex: '1 1 auto',
      minHeight: '0',
      overflow: 'auto',
    });

    const spacer = document.createElement('div');
    spacer.style.width = '1px';
    spacer.style.height = `${Math.min(indices.length * NAIVE_ROW_HEIGHT, NAIVE_MAX_HEIGHT)}px`;

    const layer = document.createElement('div');
    Object.assign(layer.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
    });

    viewport.append(spacer, layer);
    root.append(header, viewport);
    container.appendChild(root);

    this.root = root;
    this.viewport = viewport;
    this.spacer = spacer;
    this.layer = layer;

    viewport.addEventListener('scroll', this.onScroll, { passive: true });
    this.render();
  }

  setIndices(indices: Uint32Array): void {
    this.indices = indices;
    this.spacer.style.height = `${Math.min(indices.length * NAIVE_ROW_HEIGHT, NAIVE_MAX_HEIGHT)}px`;
    this.render();
  }

  getActiveRowCount(): number {
    return this.layer.childElementCount;
  }

  getVirtualHeight(): number {
    return this.indices.length * NAIVE_ROW_HEIGHT;
  }

  getPhysicalHeight(): number {
    return Math.min(this.getVirtualHeight(), NAIVE_MAX_HEIGHT);
  }

  getLastRenderMs(): number {
    return this.lastRenderMs;
  }

  /** Used by the stress loop while Naive Mode is active to visibly show thrashing cost in the HUD. */
  forceThrashTick(): void {
    if (this.destroyed) return;
    this.render();
  }

  destroy(): void {
    this.destroyed = true;
    this.viewport.removeEventListener('scroll', this.onScroll);
    this.root.remove();
  }

  private readonly onScroll = (): void => {
    this.render();
  };

  private render(): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const total = this.indices.length;
    const scrollTop = this.viewport.scrollTop;
    const maxPhys = Math.max(1, this.getPhysicalHeight() - this.viewport.clientHeight);
    const maxVirt = Math.max(0, total * NAIVE_ROW_HEIGHT - this.viewport.clientHeight);
    const virtTop = (scrollTop / maxPhys) * maxVirt;
    const start = Math.max(0, Math.min(total - 1, Math.floor(virtTop / NAIVE_ROW_HEIGHT)));
    const end = Math.min(total, start + NAIVE_DOM_WINDOW);

    // Anti-pattern 1: destroy and rebuild all DOM nodes every frame.
    this.layer.textContent = '';

    let y = scrollTop;
    for (let i = start; i < end; i++) {
      const id = this.indices[i] ?? i;
      const rec = getRow(id);
      const row = document.createElement('div');
      row.className = 'fg-row naive-row';
      // Anti-pattern 2: mutate `top` (layout property) instead of `transform: translate3d`.
      row.style.position = 'absolute';
      row.style.left = '0';
      row.style.width = '100%';
      row.style.top = `${y}px`;
      row.style.display = 'grid';
      row.style.gridTemplateColumns = 'var(--fg-columns)';

      const values = [
        String(id + 1),
        formatTimestamp(rec.timestampMs),
        LEVELS[rec.levelId] as string,
        SERVICES[rec.serviceId] as string,
        String(rec.status),
        `${rec.latencyMs.toFixed(1)} ms`,
        MESSAGES[rec.messageId] as string,
      ];
      for (const v of values) {
        const cell = document.createElement('div');
        cell.className = 'fg-cell';
        cell.textContent = v;
        row.appendChild(cell);
      }
      this.layer.appendChild(row);
      // Anti-pattern 3: forced synchronous layout reads inside write loop.
      const measured = row.offsetHeight;
      row.dataset.h = String(row.getBoundingClientRect().height || measured);
      y += measured || NAIVE_ROW_HEIGHT;
    }

    this.lastRenderMs = performance.now() - t0;
  }
}
