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
  if (count === 0 || tree.size === 0) return virtualTop;
  const anchor = virtualTop > 0 ? tree.findIndexByOffset(virtualTop) : 0;
  let shift = 0;
  for (let k = 0; k < count; k++) {
    const index = indices[k] as number;
    if (index < 0 || index >= tree.size) continue;
    const delta = tree.update(index, heights[k] as number);
    if (delta !== 0 && index < anchor) shift += delta;
  }
  return virtualTop + shift;
}
