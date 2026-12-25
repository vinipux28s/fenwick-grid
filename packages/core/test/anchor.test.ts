import { describe, expect, it } from 'vitest';
import { FenwickTree } from '../src/fenwick.js';
import { applyHeightUpdates } from '../src/anchor.js';

describe('applyHeightUpdates (scroll anchoring)', () => {
  it('compensates exactly for rows above the anchor', () => {
    const tree = new FenwickTree(1_000_000, 36);
    const v = 36 * 500_000 + 10; // 10px into row 500,000
    const next = applyHeightUpdates(tree, v, [10, 499_999], [236, 100]);
    expect(next).toBe(v + 200 + 64);
    // Same row, same intra-row offset as before.
    expect(tree.findIndexByOffset(next)).toBe(500_000);
    expect(next - tree.prefixSum(500_000)).toBe(10);
  });

  it('does not shift for the anchor row itself or rows below', () => {
    const tree = new FenwickTree(1000, 40);
    const v = 40 * 100 + 5;
    expect(applyHeightUpdates(tree, v, [100, 101, 999], [80, 200, 10])).toBe(v);
  });

  it('handles shrinking rows (negative deltas) and mixed updates', () => {
    const tree = new FenwickTree(1000, 40);
    tree.update(3, 300);
    const v = tree.prefixSum(50);
    const next = applyHeightUpdates(tree, v, [3, 60], [40, 90]);
    expect(next).toBe(v - 260);
    expect(tree.findIndexByOffset(next)).toBe(50);
  });

  it('never shifts at the very top', () => {
    const tree = new FenwickTree(10, 40);
    expect(applyHeightUpdates(tree, 0, [0], [400])).toBe(0);
  });

  it('ignores out-of-range, non-integer, NaN, negative, and short-array entries safely', () => {
    const tree = new FenwickTree(10, 40);
    const idx = new Int32Array([-1, 20, 1, 2]);
    const h = new Float64Array([1, 1, 50, 60]);
    expect(applyHeightUpdates(tree, 200, idx, h, 3)).toBe(210);
    expect(tree.get(2)).toBe(40);
    expect(applyHeightUpdates(tree, 210, [1.5, Number.NaN, 0], [80, 80, -10], 10)).toBe(210);
    expect(applyHeightUpdates(tree, 210, [0, 1, 2], [60], 3)).toBe(230);
    expect(tree.totalHeight()).toBe(430);
  });

  it('anchors accurately at exact prefixSum(i) boundaries under subpixel DPI heights', () => {
    const tree = new FenwickTree(200, 0);
    tree.reset(200, (i) => 36.3 + (i % 7) * 0.1);
    const virtualTop = tree.prefixSum(5);
    const next = applyHeightUpdates(tree, virtualTop, [4], [120.7]);
    expect(next).toBeCloseTo(tree.prefixSum(5), 10);
    expect(tree.findIndexByOffset(next)).toBe(5);
  });
});
