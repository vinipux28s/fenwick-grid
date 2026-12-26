# fenwick-grid

A TypeScript grid with variable row heights, DOM recycling and keyboard navigation. The demo uses a worker to sort and filter one million records.

- **0 runtime dependencies**
- ESM + `.d.ts` (`"sideEffects": false`)
- **O(log N)** Fenwick tree height index with single-descent **binary lifting** lookup
- **Cross-browser scroll scaling** clamped at `15,000,000 px` to stay within browser layout limits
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
| `applyHeightUpdates` | Applies batched height changes and returns the scroll-anchored virtual offset to compensate for changes above the viewport. |
| `LatestQueryChannel` | Uses sequence numbers to discard stale worker responses. Supports transferable `Uint32Array` indices. |

## Browser benchmarks

**Fenwick Grid 0.1.6 passed all variable-height checks.** In [GitHub Actions run 51923877686](https://github.com/vinipux28s/fenwick-grid/actions/runs/51923877686), the browser recorded 0 gaps and 0 overlaps in 1,350 samples. All 30 endpoints settled. The first visible zero-based indices were 330 at 13,200 px and 600 at 24,000 px in all 15 trials. All three runners displayed row 1,000,000 in the separate fixed-height test.

The fix restarts size observation when a recycled slot’s last measured height differs from the incoming row’s indexed height. In 0.1.5, reusing a slot for a row of the same DOM height could leave the estimate in place. That caused gaps in 1,245 samples and failed all 30 endpoint checks.

| Implementation | Fixed ms/step | Variable ms/step | Millionth row visible |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.6 | 0.612 | 0.756 | 3/3 |
| Fenwick Grid 0.1.5 (historical) | 0.619 | 0.695 | 3/3 |
| TanStack Virtual 3.15.4 | 0.693 | 1.052 | 0/3 |
| react-window 2.5.7 | 0.837 | 1.230 | 0/3 |
| React Virtuoso 4.18.27 | 0.711 | 0.905 | 0/3 |

The 100,000-row Chromium test measured main-thread time per 120 px step, including React costs where applicable. Each runner ran five trials. The 0.1.6 runner medians were 0.531 / 0.612 / 0.638 ms for fixed rows and 0.626 / 0.756 / 0.814 ms for variable rows. The table uses the median of those medians.

The 1.11% decrease for fixed rows fell within run-to-run variation. For variable rows, the corrected build took 8.64% longer overall. Individual runners measured increases ranging from 0.46% to 17.10%. Percentages use unrounded timings. The million-row test used native scrolling. Chromium capped the unscaled adapters at 33,554,432 px. Fenwick Grid used a 15,000,000 px spacer.

[Method and limitations](https://github.com/vinipux28s/fenwick-grid/blob/v0.1.6/benchmarks/browser/README.md) · [Full results](https://github.com/vinipux28s/fenwick-grid/blob/v0.1.6/benchmarks/browser/RESULTS.md)

## Height cache and worker lifecycle

The grid retains up to `maxHeightCacheSize` measurements per expansion state (default 65,536). Set it to zero to disable caching. If the first measurement batch contains at least eight identical unexpanded heights and no other unexpanded height, subsequent rebuilds use that height as the estimate. Call `grid.clearHeightCache(true)` to restore the configured estimate and rebuild immediately.

Use one `LatestQueryChannel` per worker or port. Superseded, disposed and faulted requests resolve to `null`. Synchronous posting failures reject the promise. The worker can still finish an earlier query.

## License

MIT © Oleksandr Vinichenko
