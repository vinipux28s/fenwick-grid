import { describe, expect, it } from 'vitest';
import { FenwickTree } from '../src/fenwick.js';

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** O(N) oracle. */
class NaiveHeights {
  constructor(public h: number[]) {}
  prefix(i: number): number {
    let s = 0;
    for (let k = 0; k < i && k < this.h.length; k++) s += this.h[k]!;
    return s;
  }
  find(offset: number): number {
    if (this.h.length === 0 || offset <= 0) return 0;
    let s = 0;
    for (let k = 0; k < this.h.length; k++) {
      if (s + this.h[k]! > offset) return k;
      s += this.h[k]!;
    }
    return this.h.length - 1;
  }
}

describe('FenwickTree', () => {
  it('matches the naive oracle on random updates and queries', () => {
    for (const n of [1, 2, 3, 7, 64, 65, 1000, 4097]) {
      const rand = rng(n);
      const init = Array.from({ length: n }, () => 1 + Math.floor(rand() * 80));
      const tree = new FenwickTree(n, 0);
      tree.reset(n, (i) => init[i]!);
      const oracle = new NaiveHeights(init.slice());
      for (let step = 0; step < 600; step++) {
        const op = rand();
        if (op < 0.4) {
          const i = Math.floor(rand() * n);
          const h = Math.floor(rand() * 200);
          tree.update(i, h);
          oracle.h[i] = h;
        } else if (op < 0.7) {
          const i = Math.floor(rand() * (n + 1));
          expect(tree.prefixSum(i)).toBe(oracle.prefix(i));
        } else {
          const total = oracle.prefix(n);
          const off = Math.floor(rand() * (total + 50)) - 10;
          expect(tree.findIndexByOffset(off)).toBe(oracle.find(off));
        }
      }
      expect(tree.totalHeight()).toBe(oracle.prefix(n));
      for (let i = 0; i < n; i++) expect(tree.get(i)).toBe(oracle.h[i]);
    }
  });

  it('findIndexByOffset returns the row starting exactly at an offset', () => {
    const tree = new FenwickTree(5, 10);
    expect(tree.findIndexByOffset(0)).toBe(0);
    expect(tree.findIndexByOffset(9.99)).toBe(0);
    expect(tree.findIndexByOffset(10)).toBe(1);
    expect(tree.findIndexByOffset(49)).toBe(4);
    expect(tree.findIndexByOffset(1e9)).toBe(4);
    expect(tree.findIndexByOffset(-5)).toBe(0);
  });

  it('skips zero-height rows consistently with the oracle', () => {
    const h = [10, 0, 0, 10, 0, 10];
    const tree = new FenwickTree(h.length);
    tree.reset(h.length, (i) => h[i]!);
    const oracle = new NaiveHeights(h);
    for (let off = -1; off <= 35; off += 0.5) expect(tree.findIndexByOffset(off)).toBe(oracle.find(off));
  });

  it('handles 1,000,000 rows with exact offsets', () => {
    const n = 1_000_000;
    const tree = new FenwickTree(n, 36);
    expect(tree.totalHeight()).toBe(36_000_000);
    expect(tree.prefixSum(n - 1)).toBe(35_999_964);
    expect(tree.findIndexByOffset(35_999_964)).toBe(n - 1);
    expect(tree.findIndexByOffset(35_999_963)).toBe(n - 2);
    tree.update(10, 236);
    expect(tree.totalHeight()).toBe(36_000_200);
    expect(tree.prefixSum(11)).toBe(36 * 10 + 236);
    expect(tree.findIndexByOffset(36 * 10 + 235)).toBe(10);
    expect(tree.findIndexByOffset(36 * 10 + 236)).toBe(11);
    expect(tree.prefixSum(n)).toBe(36_000_200);
  });

  it('rejects bad input and empty trees are safe', () => {
    expect(() => new FenwickTree(-1)).toThrow(RangeError);
    const empty = new FenwickTree(0, 40);
    expect(empty.totalHeight()).toBe(0);
    expect(empty.findIndexByOffset(100)).toBe(0);
    expect(empty.prefixSum(10)).toBe(0);
    expect(() => empty.add(0, 1)).toThrow(RangeError);
  });

  it('reset reuses storage and rebuilds correctly', () => {
    const tree = new FenwickTree(100, 5);
    tree.reset(50, (i) => i);
    const oracle = new NaiveHeights(Array.from({ length: 50 }, (_, i) => i));
    for (let i = 0; i <= 50; i++) expect(tree.prefixSum(i)).toBe(oracle.prefix(i));
    expect(tree.size).toBe(50);
    expect(tree.byteLength()).toBeGreaterThan(0);
  });
});
