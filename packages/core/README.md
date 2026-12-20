# fenwick-grid

Zero-dependency TypeScript virtual grid engine capable of rendering, scrolling, resizing, sorting, and filtering **1,000,000 variable-height rows at 60–120 fps** with constant DOM size and WAI-ARIA keyboard navigation.

- **0 runtime dependencies**
- **18.1 kB** packed ESM + `.d.ts` (`"sideEffects": false`)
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
| `LatestQueryChannel` | Sequence-ID Web Worker request channel that cancels/discards stale responses from earlier keystrokes; pairs with Transferable `Uint32Array` indices. |

## Benchmarks

Measured on Node `v26.13.0` / V8 `14.6.202.34-node.40` (`node benchmarks/run.mjs`):

| Rows | Build (ms) | Index Mem (MB) | `prefixSum` Fenwick (µs) | `prefixSum` Linear (µs) | `findIndex` Fenwick (µs) | `findIndex` Linear (µs) | `update` Fenwick (µs) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 0.38 | 0.15 | 0.079 | 18.377 | 0.227 | 18.880 | 0.230 |
| 100,000 | 3.01 | 1.53 | 0.038 | 180.632 | 0.180 | 179.829 | 0.061 |
| 1,000,000 | 4.83 | 15.26 | 0.140 | 1886.836 | 0.390 | 1950.425 | 0.142 |

Worker handoff for 1,000,000-row `Uint32Array` (4.00 MB): **0.025 ms** Transferable vs **1.418 ms** structured clone (**57.8× faster**).

## License

MIT © Oleksandr Vinichenko
