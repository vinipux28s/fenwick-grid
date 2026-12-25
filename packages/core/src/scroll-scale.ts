/**
 * Browser element-height caps: ~17.8M px (Firefox), ~33.5M px (Chromium).
 * The physical scroll spacer is never taller than this.
 */
export const MAX_PHYSICAL_HEIGHT = 15_000_000;

/** How the latest physical scroll movement should be interpreted. */
export type ScrollMode = 'relative' | 'absolute';

/**
 * Maps a clamped physical scroll range onto an arbitrarily large virtual range.
 *
 * - **absolute** (scrollbar thumb drag, programmatic, middle-click autoscroll):
 *   `virtual = physical * maxVirtualTop / maxPhysicalTop`. Endpoints map exactly,
 *   so physical bottom is always the last virtual pixel (row N is reachable).
 * - **relative** (wheel / touch / keyboard): deltas are applied 1:1, so fine
 *   scrolling feels native. The thumb drifts slightly from the linear map; the
 *   owner resyncs it on scroll-idle (`resyncTarget`) and feeds wheel deltas that
 *   arrive while the thumb is pinned at an edge through `wheelAtEdge`.
 *
 * When `virtualHeight <= maxPhysicalHeight` the mapping is the identity.
 * No allocations; every method is O(1).
 */
export class ScrollScaler {
  /** Maximum CSS height allowed for the physical scroll spacer (px). */
  readonly maxPhysicalHeight: number;
  private _virtualTop = 0;
  private _virtualHeight = 0;
  private _viewportHeight = 0;
  private _physicalHeight = 0;
  private lastPhysical = 0;
  private pendingPhysical = Number.NaN;

  /**
   * Create a new scroll scaler.
   *
   * @param maxPhysicalHeight - Physical spacer height cap in pixels. Defaults to {@link MAX_PHYSICAL_HEIGHT}.
   */
  constructor(maxPhysicalHeight = MAX_PHYSICAL_HEIGHT) {
    if (!(maxPhysicalHeight > 0)) throw new RangeError('maxPhysicalHeight must be > 0');
    this.maxPhysicalHeight = maxPhysicalHeight;
  }

  /** Current virtual scroll offset in pixels. */
  get virtualTop(): number {
    return this._virtualTop;
  }
  /** Total virtual content height in pixels. */
  get virtualHeight(): number {
    return this._virtualHeight;
  }
  /** Visible viewport height in pixels. */
  get viewportHeight(): number {
    return this._viewportHeight;
  }
  /** Height to give the physical spacer element. */
  get physicalHeight(): number {
    return this._physicalHeight;
  }
  /** Last physical scrollTop observed. */
  get physicalTop(): number {
    return this.lastPhysical;
  }
  /** Whether virtual height exceeds `maxPhysicalHeight` and scaling is active. */
  get scaled(): boolean {
    return this._virtualHeight > this.maxPhysicalHeight;
  }
  /** Maximum scrollable virtual offset (`max(0, virtualHeight - viewportHeight)`). */
  get maxVirtualTop(): number {
    const m = this._virtualHeight - this._viewportHeight;
    return m > 0 ? m : 0;
  }
  /** Maximum scrollable physical offset (`max(0, physicalHeight - viewportHeight)`). */
  get maxPhysicalTop(): number {
    const m = this._physicalHeight - this._viewportHeight;
    return m > 0 ? m : 0;
  }
  /** Virtual pixels per physical pixel on the linear (absolute) map; 1 when unscaled. */
  get ratio(): number {
    const mp = this.maxPhysicalTop;
    return this.scaled && mp > 0 ? this.maxVirtualTop / mp : 1;
  }

  /**
   * Update virtual content height and viewport height, clamping `virtualTop` if needed.
   *
   * @param virtualHeight - Total virtual content height in pixels.
   * @param viewportHeight - Current visible viewport height in pixels.
   */
  setMetrics(virtualHeight: number, viewportHeight: number): void {
    this._virtualHeight = virtualHeight > 0 ? virtualHeight : 0;
    this._viewportHeight = viewportHeight > 0 ? viewportHeight : 0;
    this._physicalHeight = Math.min(this._virtualHeight, this.maxPhysicalHeight);
    this._virtualTop = this.clampVirtual(this._virtualTop);
  }

  /** Linear map virtual → physical. */
  physicalFor(virtualTop: number): number {
    if (!this.scaled) return this.clamp(virtualTop, this.maxPhysicalTop);
    const mv = this.maxVirtualTop;
    return mv > 0 ? (this.clampVirtual(virtualTop) / mv) * this.maxPhysicalTop : 0;
  }

  /** Linear map physical → virtual. */
  virtualFor(physicalTop: number): number {
    if (!this.scaled) return this.clampVirtual(physicalTop);
    const mp = this.maxPhysicalTop;
    if (mp <= 0) return 0;
    const p = this.clamp(physicalTop, mp);
    // Exact endpoints regardless of floating point.
    if (p >= mp) return this.maxVirtualTop;
    return (p / mp) * this.maxVirtualTop;
  }

  /** Feed a native scroll position. Returns the resulting virtual top. */
  onScroll(physicalTop: number, mode: ScrollMode): number {
    const prev = this.lastPhysical;
    this.lastPhysical = physicalTop;
    if (this.pendingPhysical === this.pendingPhysical) {
      const expected = this.pendingPhysical;
      this.pendingPhysical = Number.NaN;
      // Echo of our own programmatic write: virtual position is already correct.
      if (Math.abs(physicalTop - expected) <= 1) return this._virtualTop;
    }
    if (!this.scaled) {
      this._virtualTop = this.clampVirtual(physicalTop);
      return this._virtualTop;
    }
    if (mode === 'absolute') {
      this._virtualTop = this.virtualFor(physicalTop);
    } else {
      this._virtualTop = this.clampVirtual(this._virtualTop + (physicalTop - prev));
    }
    return this._virtualTop;
  }

  /**
   * Wheel delta received while the physical thumb is pinned at an edge
   * (relative drift exhausted the physical range). Applied 1:1 so the
   * remaining virtual range — including the last row — stays reachable.
   * Returns true if the virtual top changed.
   */
  wheelAtEdge(deltaY: number): boolean {
    if (!this.scaled || deltaY === 0) return false;
    const mp = this.maxPhysicalTop;
    const atTop = this.lastPhysical <= 0.5 && deltaY < 0;
    const atBottom = this.lastPhysical >= mp - 1 && deltaY > 0;
    if (!atTop && !atBottom) return false;
    const before = this._virtualTop;
    this._virtualTop = this.clampVirtual(before + deltaY);
    return this._virtualTop !== before;
  }

  /** Set the virtual top directly (anchoring, programmatic jumps). Returns the clamped value. */
  setVirtualTop(virtualTop: number): number {
    this._virtualTop = this.clampVirtual(virtualTop);
    return this._virtualTop;
  }

  /**
   * Physical scrollTop that should be written to keep the thumb consistent,
   * or -1 if no write is needed. Unscaled: physical must equal virtual.
   * Scaled: physical should sit on the linear map (only written when
   * `idle` or `force`, so wheel momentum is never interrupted).
   */
  resyncTarget(idle: boolean, force = false): number {
    if (!this.scaled) {
      const target = this.clamp(this._virtualTop, this.maxPhysicalTop);
      return Math.abs(target - this.lastPhysical) > 0.5 ? target : -1;
    }
    if (!idle && !force) return -1;
    const target = this.physicalFor(this._virtualTop);
    return force || Math.abs(target - this.lastPhysical) > 1 ? target : -1;
  }

  /** Record that `physicalTop` was written so its scroll echo is ignored. */
  notePhysicalWrite(physicalTop: number): void {
    this.pendingPhysical = physicalTop;
    this.lastPhysical = physicalTop;
  }

  /**
   * Synchronize `physicalTop` without arming echo suppression (used when the browser
   * clamps or ignores a `scrollTop` write and therefore will not fire a `scroll` event).
   *
   * @param physicalTop - Actual `scrollTop` reported by the viewport element.
   */
  syncPhysicalTop(physicalTop: number): void {
    this.pendingPhysical = Number.NaN;
    this.lastPhysical = physicalTop;
  }

  private clampVirtual(v: number): number {
    return this.clamp(v, this.maxVirtualTop);
  }

  private clamp(v: number, max: number): number {
    if (!(v > 0)) return 0;
    return v > max ? max : v;
  }
}
