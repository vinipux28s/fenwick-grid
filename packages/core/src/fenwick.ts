const MAX_TREE_SIZE = 0x7fffffff;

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
  private totalDirty: boolean;
  private topBit: number;

  /**
   * Create a new Fenwick tree indexed over `size` rows.
   *
   * @param size - Initial number of rows.
   * @param defaultHeight - Uniform initial height in pixels for every row. Defaults to `0`.
   */
  constructor(size: number, defaultHeight = 0) {
    this.n = 0;
    this.total = 0;
    this.totalDirty = false;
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
   *
   * @param size - New number of rows.
   * @param heights - Uniform height in pixels or per-row height callback.
   */
  reset(size: number, heights: number | ((index: number) => number)): void {
    if (!Number.isInteger(size) || size < 0 || size > MAX_TREE_SIZE) {
      throw new RangeError(`FenwickTree size must be an integer in [0, ${MAX_TREE_SIZE}], got ${size}`);
    }
    if (typeof heights === 'number' && (!Number.isFinite(heights) || heights < 0)) {
      throw new RangeError(`FenwickTree height must be a finite non-negative number, got ${heights}`);
    }
    if (size + 1 > this.tree.length || size * 4 < this.tree.length) {
      this.tree = new Float64Array(size + 1);
      this.values = new Float64Array(size);
    } else {
      this.tree[0] = 0;
    }
    this.n = size;
    const tree = this.tree;
    const values = this.values;
    if (typeof heights === 'number') {
      if (heights === 0) {
        values.fill(0, 0, size);
        tree.fill(0, 1, size + 1);
      } else {
        values.fill(heights, 0, size);
        for (let i = 1; i <= size; i++) tree[i] = heights * (i & -i);
      }
    } else {
      for (let i = 0; i < size; i++) {
        const h = heights(i);
        if (!Number.isFinite(h) || h < 0) {
          throw new RangeError(
            `FenwickTree height at index ${i} must be a finite non-negative number, got ${h}`,
          );
        }
        values[i] = h;
        tree[i + 1] = h;
      }
      for (let i = 1; i <= size; i++) {
        const parent = i + (i & -i);
        if (parent <= size) tree[parent] += tree[i];
      }
    }
    let bit = 1;
    while (bit * 2 <= size) bit *= 2;
    this.topBit = size === 0 ? 0 : bit;
    this.total = heights === 0 ? 0 : this.rawPrefixSum(size);
    this.totalDirty = false;
  }

  /**
   * Height of row `index`. O(1).
   *
   * @param index - Zero-based row index.
   * @returns The row height in pixels, or `0` if out of range.
   */
  get(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.n) return 0;
    return this.values[index] as number;
  }

  /**
   * Set row `index` to `height`; returns the applied delta. O(log N).
   *
   * @param index - Zero-based row index.
   * @param height - New row height in pixels.
   * @returns The height delta (`height - previousHeight`).
   */
  update(index: number, height: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.n) {
      throw new RangeError(`FenwickTree index ${index} out of range [0, ${this.n})`);
    }
    if (!Number.isFinite(height) || height < 0) {
      throw new RangeError(`FenwickTree height must be a finite non-negative number, got ${height}`);
    }
    const delta = height - (this.values[index] as number);
    if (delta !== 0) this.applyUpdate(index, height, delta);
    return delta;
  }

  /**
   * Add `delta` to row `index`. O(log N).
   *
   * @param index - Zero-based row index.
   * @param delta - Pixel height delta to add.
   */
  add(index: number, delta: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.n) {
      throw new RangeError(`FenwickTree index ${index} out of range [0, ${this.n})`);
    }
    if (!Number.isFinite(delta)) {
      throw new RangeError(`FenwickTree delta must be a finite number, got ${delta}`);
    }
    const next = (this.values[index] as number) + delta;
    if (!Number.isFinite(next) || next < 0) {
      throw new RangeError(`FenwickTree resulting height must be a finite non-negative number, got ${next}`);
    }
    if (delta !== 0) this.applyUpdate(index, next, delta);
  }

  /**
   * Sum of heights of rows [0, index) — i.e. the top pixel offset of row `index`. O(log N).
   *
   * @param index - Exclusive end row index.
   * @returns Cumulative pixel offset before row `index`.
   */
  prefixSum(index: number): number {
    if (!(index > 0) || this.n === 0) return 0;
    if (index >= this.n) return this.totalDirty ? this.totalHeight() : this.total;
    return this.rawPrefixSum(index | 0);
  }

  /**
   * Total height of all rows. O(1).
   *
   * @returns Cached sum of all row heights in pixels.
   */
  totalHeight(): number {
    if (this.totalDirty) {
      this.total = this.rawPrefixSum(this.n);
      this.totalDirty = false;
    }
    return this.total;
  }

  /**
   * Index of the row containing pixel `offset`: the largest `i` with
   * `prefixSum(i) <= offset`, clamped to `[0, size - 1]`.
   *
   * Binary lifting: one top-down descent over the implicit tree, O(log N).
   * Assumes non-negative heights.
   *
   * @param offset - Virtual pixel offset from the top of the grid.
   * @returns Zero-based row index containing `offset`.
   */
  findIndexByOffset(offset: number): number {
    const n = this.n;
    if (n === 0 || !(offset > 0)) return 0;
    const total = this.totalDirty ? this.totalHeight() : this.total;
    if (offset >= total) return n - 1;
    const tree = this.tree;
    let pos = 0;
    let remaining = offset;
    for (let step = this.topBit; step > 0; step >>>= 1) {
      const next = pos + step;
      if (next <= n) {
        const t = tree[next] as number;
        if (t <= remaining) {
          pos = next;
          remaining -= t;
        }
      }
    }
    if (pos >= n) return n - 1;
    const eps = 64 * Number.EPSILON * offset;
    if (remaining <= eps && pos > 0 && this.rawPrefixSum(pos) > offset) {
      let lo = 0;
      let hi = pos - 1;
      while (lo < hi) {
        const mid = lo + ((hi - lo + 1) >>> 1);
        if (this.rawPrefixSum(mid) <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    }
    if (remaining + eps >= (this.values[pos] as number) && this.rawPrefixSum(pos + 1) <= offset) {
      pos++;
      if (pos >= n) return n - 1;
      if ((this.values[pos] as number) === 0) {
        let lo = pos;
        let hi = n;
        while (lo < hi) {
          const mid = lo + ((hi - lo + 1) >>> 1);
          if (this.rawPrefixSum(mid) <= offset) lo = mid;
          else hi = mid - 1;
        }
        return lo >= n ? n - 1 : lo;
      }
    }
    return pos;
  }

  private applyUpdate(index: number, nextHeight: number, delta: number): void {
    this.values[index] = nextHeight;
    const tree = this.tree;
    const n = this.n;
    for (let i = index + 1; i <= n; i += i & -i) tree[i] = (tree[i] as number) + delta;
    this.totalDirty = true;
  }

  private rawPrefixSum(index: number): number {
    let i = index;
    let sum = 0;
    const tree = this.tree;
    while (i > 0) {
      sum += tree[i] as number;
      i -= i & -i;
    }
    return sum;
  }

  /**
   * Approximate retained bytes of the index (both flat arrays).
   *
   * @returns Total byte length of the backing `Float64Array` buffers.
   */
  byteLength(): number {
    return this.tree.byteLength + this.values.byteLength;
  }
}
