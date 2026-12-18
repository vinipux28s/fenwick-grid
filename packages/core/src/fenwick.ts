/**
 * Fenwick tree (binary indexed tree) over row heights.
 *
 * - `update` / `add`         O(log N) point update
 * - `prefixSum(i)`           O(log N) pixel offset of row `i` (sum of heights [0, i))
 * - `findIndexByOffset(px)`  O(log N) binary lifting (single descent, no nested search)
 * - `totalHeight()`          O(1), cached
 * - `get(i)`                 O(1), raw heights are mirrored in a flat array
 *
 * All storage is flat `Float64Array`s; queries allocate nothing.
 */
export class FenwickTree {
  private tree: Float64Array;
  private values: Float64Array;
  private n: number;
  private total: number;
  private topBit: number;

  constructor(size: number, defaultHeight = 0) {
    this.n = 0;
    this.total = 0;
    this.topBit = 0;
    this.tree = new Float64Array(1);
    this.values = new Float64Array(0);
    this.reset(size, defaultHeight);
  }

  /** Number of rows indexed. */
  get size(): number {
    return this.n;
  }

  /**
   * Re-initialise to `size` rows. `heights` may be a constant or a per-row
   * function. Runs the O(N) in-place build (no N log N inserts).
   */
  reset(size: number, heights: number | ((index: number) => number)): void {
    if (!Number.isInteger(size) || size < 0) {
      throw new RangeError(`FenwickTree size must be a non-negative integer, got ${size}`);
    }
    if (size + 1 > this.tree.length || size * 4 < this.tree.length) {
      this.tree = new Float64Array(size + 1);
      this.values = new Float64Array(size);
    } else {
      this.tree.fill(0, 0, size + 1);
    }
    this.n = size;
    const tree = this.tree;
    const values = this.values;
    let total = 0;
    if (typeof heights === 'number') {
      values.fill(heights, 0, size);
      for (let i = 1; i <= size; i++) tree[i] = heights;
      total = heights * size;
    } else {
      for (let i = 0; i < size; i++) {
        const h = heights(i);
        values[i] = h;
        tree[i + 1] = h;
        total += h;
      }
    }
    for (let i = 1; i <= size; i++) {
      const parent = i + (i & -i);
      if (parent <= size) tree[parent] += tree[i];
    }
    this.total = total;
    let bit = 1;
    while (bit * 2 <= size) bit *= 2;
    this.topBit = size === 0 ? 0 : bit;
  }

  /** Height of row `index`. O(1). */
  get(index: number): number {
    return this.values[index] ?? 0;
  }

  /** Set row `index` to `height`; returns the applied delta. O(log N). */
  update(index: number, height: number): number {
    const delta = height - (this.values[index] ?? 0);
    if (delta !== 0) this.add(index, delta);
    return delta;
  }

  /** Add `delta` to row `index`. O(log N). */
  add(index: number, delta: number): void {
    if (index < 0 || index >= this.n) {
      throw new RangeError(`FenwickTree index ${index} out of range [0, ${this.n})`);
    }
    this.values[index] = (this.values[index] ?? 0) + delta;
    this.total += delta;
    const tree = this.tree;
    const n = this.n;
    for (let i = index + 1; i <= n; i += i & -i) tree[i] = (tree[i] ?? 0) + delta;
  }

  /** Sum of heights of rows [0, index) — i.e. the top pixel offset of row `index`. O(log N). */
  prefixSum(index: number): number {
    let i = index > this.n ? this.n : index;
    let sum = 0;
    const tree = this.tree;
    while (i > 0) {
      sum += tree[i] ?? 0;
      i -= i & -i;
    }
    return sum;
  }

  /** Total height of all rows. O(1). */
  totalHeight(): number {
    return this.total;
  }

  /**
   * Index of the row containing pixel `offset`: the largest `i` with
   * `prefixSum(i) <= offset`, clamped to `[0, size - 1]`.
   *
   * Binary lifting: one top-down descent over the implicit tree, O(log N).
   * Assumes non-negative heights.
   */
  findIndexByOffset(offset: number): number {
    const n = this.n;
    if (n === 0) return 0;
    if (offset <= 0) return 0;
    const tree = this.tree;
    let pos = 0;
    let remaining = offset;
    for (let step = this.topBit; step > 0; step >>= 1) {
      const next = pos + step;
      if (next <= n) {
        const t = tree[next] ?? 0;
        if (t <= remaining) {
          pos = next;
          remaining -= t;
        }
      }
    }
    // `pos` rows fit entirely at or before `offset`; row `pos` contains it.
    return pos >= n ? n - 1 : pos;
  }

  /** Approximate retained bytes of the index (both flat arrays). */
  byteLength(): number {
    return this.tree.byteLength + this.values.byteLength;
  }
}
