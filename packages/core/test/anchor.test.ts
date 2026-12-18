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

  it('ignores out-of-range indices and honours count', () => {
    const tree = new FenwickTree(10, 40);
    const idx = new Int32Array([-1, 20, 1, 2]);
    const h = new Float64Array([1, 1, 50, 60]);
    expect(applyHeightUpdates(tree, 200, idx, h, 3)).toBe(210);
    expect(tree.get(2)).toBe(40);
  });
});
