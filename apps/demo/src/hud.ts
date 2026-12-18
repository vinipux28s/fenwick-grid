import type { FenwickTree } from 'fenwick-grid';

export interface HudSnapshotProvider {
  mode: () => 'optimized' | 'naive';
  domRowCount: () => number;
  totalRowCount: () => number;
  fenwickTree: () => FenwickTree | null;
  workerElapsedMs: () => number | null;
  virtualHeight: () => number;
  physicalHeight: () => number;
  scaled: () => boolean;
}

const SAMPLE_COUNT = 90;
const HUD_INTERVAL_MS = 180;
const FENWICK_PROBE_OPS = 256;

const compactPx = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compactInt = new Intl.NumberFormat('en-US');

/**
 * Real-time Performance HUD backed exclusively by live measurements:
 *  - FPS & P95 frame time from actual requestAnimationFrame deltas
 *  - Active DOM row elements vs total virtual rows
 *  - Fenwick binary-lifting lookup latency (µs) probed on the live tree
 *  - Worker query execution time (ms)
 *  - Virtual scroll height vs clamped physical CSS height
 */
export class PerformanceHud {
  private readonly fpsEl: HTMLElement;
  private readonly p95El: HTMLElement;
  private readonly domEl: HTMLElement;
  private readonly fenwickEl: HTMLElement;
  private readonly workerEl: HTMLElement;
  private readonly heightEl: HTMLElement;
  private readonly provider: HudSnapshotProvider;

  private readonly deltas = new Float64Array(SAMPLE_COUNT);
  private deltaIdx = 0;
  private deltaFilled = 0;
  private lastTs = 0;
  private lastPaint = 0;
  private lastFenwickUs = 0;
  private rafId = 0;
  private destroyed = false;

  constructor(provider: HudSnapshotProvider) {
    this.provider = provider;
    this.fpsEl = mustGet('hud-fps');
    this.p95El = mustGet('hud-p95');
    this.domEl = mustGet('hud-dom');
    this.fenwickEl = mustGet('hud-fenwick');
    this.workerEl = mustGet('hud-worker');
    this.heightEl = mustGet('hud-height');

    this.rafId = requestAnimationFrame(this.tick);
  }

  reset(): void {
    this.deltaIdx = 0;
    this.deltaFilled = 0;
    this.lastTs = 0;
    this.lastPaint = 0;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  private readonly tick = (ts: number): void => {
    if (this.destroyed) return;
    if (this.lastTs > 0) {
      const dt = ts - this.lastTs;
      if (dt > 0 && dt < 2000) {
        this.deltas[this.deltaIdx] = dt;
        this.deltaIdx = (this.deltaIdx + 1) % SAMPLE_COUNT;
        if (this.deltaFilled < SAMPLE_COUNT) this.deltaFilled++;
      }
    }
    this.lastTs = ts;

    if (ts - this.lastPaint >= HUD_INTERVAL_MS && this.deltaFilled > 0) {
      this.lastPaint = ts;
      this.paint();
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private paint(): void {
    const n = this.deltaFilled;
    let sum = 0;
    const sorted = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = this.deltas[i]!;
      sum += v;
      sorted[i] = v;
    }
    sorted.sort();
    const avg = sum / n;
    const fps = avg > 0 ? Math.min(240, 1000 / avg) : 0;
    const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? 0;

    this.fpsEl.textContent = `${Math.round(fps)}`;
    this.fpsEl.className = `hud-value ${fps >= 50 ? 'hud-good' : fps >= 25 ? 'hud-warn' : 'hud-bad'}`;

    this.p95El.textContent = `${p95.toFixed(1)} ms`;
    this.p95El.className = `hud-value ${p95 <= 20 ? 'hud-good' : p95 <= 40 ? 'hud-warn' : 'hud-bad'}`;

    const domRows = this.provider.domRowCount();
    const totalRows = this.provider.totalRowCount();
    this.domEl.textContent = `${compactInt.format(domRows)} / ${compactInt.format(totalRows)}`;
    this.domEl.className = `hud-value ${domRows <= 120 ? 'hud-good' : 'hud-bad'}`;

    const mode = this.provider.mode();
    const tree = this.provider.fenwickTree();
    if (mode === 'optimized' && tree && tree.size > 0) {
      const totalH = Math.max(1, tree.totalHeight());
      const step = totalH / FENWICK_PROBE_OPS;
      let sink = 0;
      const t0 = performance.now();
      for (let i = 0; i < FENWICK_PROBE_OPS; i++) {
        sink += tree.findIndexByOffset((i * step + 13) % totalH);
      }
      const elapsedMs = performance.now() - t0;
      // Keep sink observable to prevent dead-code elimination.
      if (sink === -1) console.debug(sink);
      this.lastFenwickUs = (elapsedMs * 1000) / FENWICK_PROBE_OPS;
      this.fenwickEl.textContent = `${this.lastFenwickUs.toFixed(2)} µs`;
      this.fenwickEl.className = 'hud-value hud-good';
    } else {
      this.fenwickEl.textContent = mode === 'naive' ? 'disabled' : '—';
      this.fenwickEl.className = `hud-value ${mode === 'naive' ? 'hud-bad' : ''}`;
    }

    const wMs = this.provider.workerElapsedMs();
    this.workerEl.textContent = wMs !== null ? `${wMs.toFixed(1)} ms` : '—';

    const vh = this.provider.virtualHeight();
    const ph = this.provider.physicalHeight();
    const badge = this.provider.scaled() ? ' (scaled)' : '';
    this.heightEl.textContent = `${compactPx.format(vh)} / ${compactPx.format(ph)} px${badge}`;
    this.heightEl.className = `hud-value ${this.provider.scaled() ? 'hud-accent' : ''}`;
  }
}

function mustGet(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing HUD element #${id}`);
  return el;
}
