import type { FenwickTree } from './fenwick.js';

/**
 * Apply measured row heights and return the scroll-anchored virtual top.
 *
 * Every height delta of a row strictly above the anchor row (the row that
 * contains `virtualTop`) is added to the returned offset, so content in the
 * viewport stays exactly where it was. Rows at or below the anchor shift
 * naturally. O(k log N) for k updates, no allocations.
 *
 * @param tree - Fenwick tree storing row heights.
 * @param virtualTop - Current virtual scroll offset in pixels.
 * @param indices - Row indices to update.
 * @param heights - Measured pixel heights corresponding to `indices`.
 * @param count - Number of entries from `indices`/`heights` to apply. Defaults to `indices.length`.
 * @returns The scroll-anchored virtual top offset in pixels.
 */
export function applyHeightUpdates(
  tree: FenwickTree,
  virtualTop: number,
  indices: ArrayLike<number>,
  heights: ArrayLike<number>,
  count: number = indices.length,
): number {
  const baseTop = Number.isFinite(virtualTop) ? virtualTop : 0;
  const limit = Number.isFinite(count)
    ? Math.min(Math.max(0, Math.trunc(count)), indices.length, heights.length)
    : 0;
  const size = tree.size;
  if (limit === 0 || size === 0) return baseTop;
  const anchor = baseTop > 0 ? tree.findIndexByOffset(baseTop) : 0;
  let shift = 0;
  for (let k = 0; k < limit; k++) {
    const index = indices[k] as number;
    const height = heights[k] as number;
    if (!Number.isInteger(index) || index < 0 || index >= size) continue;
    if (!Number.isFinite(height) || height < 0) continue;
    const delta = tree.update(index, height);
    if (delta !== 0 && index < anchor) shift += delta;
  }
  return baseTop + shift;
}
