/**
 * Zero-dependency TypeScript virtual grid engine for 1,000,000+ variable-height rows.
 *
 * Uses a flat `Float64Array` Fenwick tree height index with O(log N) binary-lifting
 * lookup, cross-browser scroll scaling (`MAX_PHYSICAL_HEIGHT = 15,000,000 px`),
 * a fixed DOM recycling pool positioned with GPU `translate3d`, and scroll anchoring.
 *
 * @module
 */
export { FenwickTree } from './fenwick.js';
export { MAX_PHYSICAL_HEIGHT, ScrollScaler, type ScrollMode } from './scroll-scale.js';
export { applyHeightUpdates } from './anchor.js';
export {
  VirtualGrid,
  type ColumnDef,
  type FrameStats,
  type ScrollAlign,
  type SortDirection,
  type VirtualGridOptions,
} from './grid.js';
export { LatestQueryChannel, type Sequenced, type WorkerLike } from './query-channel.js';
