import { describe, expect, it } from 'vitest';
import { FenwickTree } from '../src/fenwick.js';
import { MAX_PHYSICAL_HEIGHT, ScrollScaler } from '../src/scroll-scale.js';

const ROWS = 1_000_000;
const ROW_H = 40;
const VIEWPORT = 800;

function scaler1M(): ScrollScaler {
  const s = new ScrollScaler();
  s.setMetrics(ROWS * ROW_H, VIEWPORT);
  return s;
}

describe('ScrollScaler at 1,000,000 rows x 40px (40M px virtual)', () => {
  it('clamps the physical spacer to MAX_PHYSICAL_HEIGHT', () => {
    const s = scaler1M();
    expect(MAX_PHYSICAL_HEIGHT).toBe(15_000_000);
    expect(s.scaled).toBe(true);
    expect(s.physicalHeight).toBe(15_000_000);
    expect(s.maxVirtualTop).toBe(40_000_000 - VIEWPORT);
    expect(s.maxPhysicalTop).toBe(15_000_000 - VIEWPORT);
    expect(s.ratio).toBeCloseTo((40_000_000 - VIEWPORT) / (15_000_000 - VIEWPORT), 9);
  });

  it('maps physical endpoints exactly to virtual endpoints (row 1,000,000 reachable)', () => {
    const s = scaler1M();
    expect(s.virtualFor(0)).toBe(0);
    expect(s.virtualFor(s.maxPhysicalTop)).toBe(s.maxVirtualTop);
    expect(s.virtualFor(s.maxPhysicalTop + 1000)).toBe(s.maxVirtualTop);
    s.onScroll(s.maxPhysicalTop, 'absolute');
    expect(s.virtualTop).toBe(s.maxVirtualTop);
    const tree = new FenwickTree(ROWS, ROW_H);
    // Last row fully inside the viewport, no blank tail.
    expect(tree.findIndexByOffset(s.virtualTop + VIEWPORT - 1)).toBe(ROWS - 1);
    expect(tree.prefixSum(ROWS - 1) + ROW_H).toBe(s.virtualTop + VIEWPORT);
  });

  it('linear map is monotonic and invertible', () => {
    const s = scaler1M();
    let prev = -1;
    for (let p = 0; p <= s.maxPhysicalTop; p += 123_457) {
      const v = s.virtualFor(p);
      expect(v).toBeGreaterThan(prev);
      prev = v;
      expect(s.physicalFor(v)).toBeCloseTo(p, 6);
    }
  });

  it('applies wheel/touch deltas 1:1 in relative mode', () => {
    const s = scaler1M();
    s.onScroll(5_000_000, 'absolute');
    const v0 = s.virtualTop;
    s.onScroll(5_000_100, 'relative');
    expect(s.virtualTop - v0).toBeCloseTo(100, 9);
    s.onScroll(5_000_040, 'relative');
    expect(s.virtualTop - v0).toBeCloseTo(40, 9);
  });

  it('keeps the tail reachable via wheel when the thumb is pinned at the bottom edge', () => {
    const s = scaler1M();
    s.onScroll(s.maxPhysicalTop - 2000, 'absolute');
    // Relative scroll to the physical edge leaves virtual behind (drift).
    s.onScroll(s.maxPhysicalTop, 'relative');
    expect(s.virtualTop).toBeLessThan(s.maxVirtualTop);
    let guard = 0;
    while (s.virtualTop < s.maxVirtualTop && guard++ < 100_000) s.wheelAtEdge(120);
    expect(s.virtualTop).toBe(s.maxVirtualTop);
    // And back to 0 from the top edge.
    s.onScroll(0, 'absolute');
    expect(s.virtualTop).toBe(0);
    expect(s.wheelAtEdge(-120)).toBe(false);
  });

  it('resyncs the thumb only when idle or forced and swallows the echo', () => {
    const s = scaler1M();
    s.onScroll(1_000_000, 'absolute');
    s.onScroll(1_000_500, 'relative');
    expect(s.resyncTarget(false)).toBe(-1);
    const target = s.resyncTarget(true);
    expect(target).toBeCloseTo(s.physicalFor(s.virtualTop), 6);
    const v = s.virtualTop;
    s.notePhysicalWrite(Math.round(target));
    s.onScroll(Math.round(target), 'absolute');
    expect(s.virtualTop).toBe(v);
  });

  it('is the identity below the cap', () => {
    const s = new ScrollScaler();
    s.setMetrics(10_000 * 40, VIEWPORT);
    expect(s.scaled).toBe(false);
    expect(s.physicalHeight).toBe(400_000);
    s.onScroll(1234, 'relative');
    expect(s.virtualTop).toBe(1234);
    s.setVirtualTop(2000);
    expect(s.resyncTarget(false)).toBe(2000);
    expect(s.virtualFor(399_999)).toBe(400_000 - VIEWPORT);
  });

  it('clamps virtual top when content shrinks', () => {
    const s = scaler1M();
    s.setVirtualTop(30_000_000);
    s.setMetrics(1000 * 40, VIEWPORT);
    expect(s.virtualTop).toBe(40_000 - VIEWPORT);
    s.setMetrics(100, VIEWPORT);
    expect(s.virtualTop).toBe(0);
  });

  it('works for Firefox-cap-sized totals (17.8M) and Chromium (33.5M)', () => {
    for (const total of [17_895_697, 33_554_428, 1_000_000 * 120]) {
      const s = new ScrollScaler();
      s.setMetrics(total, VIEWPORT);
      expect(s.physicalHeight).toBeLessThanOrEqual(15_000_000);
      expect(s.virtualFor(s.maxPhysicalTop)).toBe(total - VIEWPORT);
    }
  });

  it('syncPhysicalTop clears stale pendingPhysical so clamped writes do not swallow user scrolls', () => {
    const s = scaler1M();
    s.notePhysicalWrite(500);
    s.syncPhysicalTop(500);
    const v0 = s.virtualTop;
    s.onScroll(501, 'relative');
    expect(s.virtualTop).toBe(v0 + 1);
  });
});
