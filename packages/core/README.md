# fenwick-grid

Zero-dependency TypeScript virtual grid engine capable of rendering, scrolling, resizing, sorting, and filtering **1,000,000 variable-height rows at 60–120 fps** with constant DOM size and WAI-ARIA keyboard navigation.

- **0 runtime dependencies**
- ESM + `.d.ts` (`"sideEffects": false`)
- **O(log N)** Fenwick tree height index with single-descent **binary lifting** lookup
- **Cross-browser scroll scaling** clamped at `15,000,000 px` (bypasses Firefox ~17.8M px and Chromium ~33.5M px caps)
- **Strict rAF Read → Compute → Write** scheduler with DOM node recycling & GPU `translate3d` positioning
- **Scroll anchoring** via exact height deltas when rows above the viewport resize

## Install

```bash
npx jsr add @vinipux28/fenwick-grid
```

## Quick Start

```ts
import { VirtualGrid } from '@vinipux28/fenwick-grid';

const grid = new VirtualGrid({
  container: document.getElementById('grid')!,
  columns: [
    { id: 'id', header: '#', width: '80px', sortable: true },
    { id: 'msg', header: 'Message', width: 'minmax(240px, 1fr)' },
  ],
  rowCount: 1_000_000,
  estimatedRowHeight: 40,
  renderCell: (cell, row, col) => {
    cell.textContent = col === 0 ? String(row + 1) : `Row ${row + 1}`;
  },
  renderDetail: (detail, row) => {
    detail.textContent = `Expanded details for row ${row + 1}`;
  },
});
```

## API Summary

| Export | Purpose |
| --- | --- |
| `VirtualGrid` | Full DOM-recycling virtual grid with `ResizeObserver`, rAF phase separation, WAI-ARIA semantics, and keyboard navigation (`Arrows`, `PageUp/Down`, `Home/End`, `Ctrl+Home/End`, `Enter/Space`). |
| `FenwickTree` | Flat `Float64Array` Binary Indexed Tree: `reset` (O(N)), `update`/`add` (O(log N)), `prefixSum` (O(log N)), `findIndexByOffset` (O(log N) binary lifting), `totalHeight` (O(1)). |
| `ScrollScaler` | Maps physical scroll space clamped at `MAX_PHYSICAL_HEIGHT` (`15_000_000 px`) to arbitrary virtual heights while preserving 1:1 wheel deltas and exact endpoint reachability. |
| `applyHeightUpdates` | Applies batched height changes and returns the scroll-anchored virtual offset so viewport content never jumps. |
| `LatestQueryChannel` | Uses sequence numbers to discard stale worker responses. Supports transferable `Uint32Array` indices. |

## Benchmarks

Measured on Node `v26.13.0` / V8 `14.6.202.34-node.40` (`node benchmarks/run.mjs`, median of 7 JIT-warmed trials over subpixel fractional + variable outlier heights):

| Rows | Build (ms) | Index Mem (MiB) | `prefixSum` Fenwick (µs) | `prefixSum` Linear (µs) | `findIndex` Fenwick (µs) | `findIndex` Linear (µs) | `update` Fenwick (µs) | `anchorUpdate` (µs) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 0.14 | 0.15 | 0.046 | 2.427 | 0.179 | 3.272 | 0.082 | 0.152 |
| 100,000 | 0.77 | 1.53 | 0.034 | 23.850 | 0.212 | 31.864 | 0.082 | 0.165 |
| 1,000,000 | 7.71 | 15.26 | 0.055 | 252.688 | 0.364 | 335.534 | 0.143 | 0.228 |

A Node worker returned a 4 MB array of one million indices. Across 25 warmed round trips per mode, the median was **0.013 ms** for transferring a reusable buffer. Allocating and copying the indices in the worker took **1.654 ms** including transfer or **2.641 ms** including structured cloning. These timings exclude search and sorting.

## Height cache and worker lifecycle

The grid retains up to `maxHeightCacheSize` measurements per expansion state (default 65,536). Set it to zero to disable caching. If the first measurement batch contains at least eight identical unexpanded heights and no other unexpanded height, subsequent rebuilds use that height as the estimate. Call `grid.clearHeightCache(true)` to restore the configured estimate and rebuild immediately.

Use one `LatestQueryChannel` per worker or port. Superseded, disposed and faulted requests resolve to `null`. Synchronous posting failures reject the promise. The worker can still finish an earlier query.

## License

MIT © Oleksandr Vinichenko
