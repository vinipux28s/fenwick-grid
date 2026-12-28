# fenwick-grid

A TypeScript grid with variable row heights, DOM recycling and keyboard navigation. The demo uses a worker to sort and filter one million records.

- **0 runtime dependencies**
- ESM + `.d.ts` (`"sideEffects": false`)
- **O(log N)** Fenwick tree height index with single-descent **binary lifting** lookup
- **Cross-browser scroll scaling** clamped at `15,000,000 px` to stay within browser layout limits
- **Strict rAF Read → Compute → Write** scheduler with DOM node recycling & `translateY` positioning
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

**Fenwick Grid 0.1.7 reduced scroll and mount main-thread time while preserving all 0.1.6 geometry invariants.** In [GitHub Actions run 52378740528](https://github.com/vinipux28s/fenwick-grid/actions/runs/52378740528), the browser recorded 0 gaps, 0 overlaps, and 0 incomplete frames in 1,350 samples per workload. All 30 endpoints settled. The first visible zero-based indices were 330 at 13,200 px and 600 at 24,000 px in all 15 trials, and all three runners displayed row 1,000,000 in the separate fixed-height test (`3/3`).

Against the paired 0.1.6 baseline on the same runners, 0.1.7 cut fixed-height scroll time by **5.10%** (`0.535 → 0.507 ms/step`, `14/15` rounds faster), variable-height scroll time by **9.01%** (`0.648 → 0.590 ms/step`, `13/15` rounds faster), fixed-height mount by **9.82%** (`12.61 → 11.37 ms`), and variable-height mount by **9.13%** (`12.91 → 11.73 ms`). Local `npm run bench` microbenchmarks (`#17`) also improved uniform `reset(1M)` by **61.5%**, `findIndex` by **12.0%–29.4%**, and `update` by **6.5%–18.8%**.

| Implementation | Fixed ms/step | Variable ms/step | Millionth row visible |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.7 | 0.507 | 0.590 | 3/3 |
| Fenwick Grid 0.1.6 | 0.535 | 0.648 | 3/3 |
| TanStack Virtual 3.15.4 | 0.628 | 0.939 | 0/3 |
| react-window 2.5.7 | 0.776 | 1.127 | 0/3 |
| React Virtuoso 4.18.27 | 0.651 | 0.762 | 0/3 |

The 100,000-row Chromium test measured main-thread time per 120 px step, including React costs where applicable. Each runner ran five trials. The 0.1.7 runner medians were 0.468 / 0.507 / 0.794 ms for fixed rows and 0.576 / 0.590 / 0.794 ms for variable rows. The table uses the median of those medians. Percentages use unrounded timings. The million-row test used native scrolling. Chromium capped the unscaled adapters at 33,554,432 px. Fenwick Grid used a 15,000,000 px spacer.

Raw `ms/step` should not be cross-compared against run [51923877686](https://github.com/vinipux28s/fenwick-grid/actions/runs/51923877686) because baseline `v0.1.6` timings shifted across runner hardware (`0.648` vs `0.756 ms/step`). Deferred `ResizeObserver` reconciliation (`#18`) is verified in Chromium; Firefox and WebKit follow standard HTML rendering-pipeline ordering and should be checked if non-Chromium browsers are targeted.

[Method and limitations](https://github.com/vinipux28s/fenwick-grid/blob/v0.1.7/benchmarks/browser/README.md) · [Full results](https://github.com/vinipux28s/fenwick-grid/blob/v0.1.7/benchmarks/browser/RESULTS.md)

## Height cache and worker lifecycle

The grid retains up to `maxHeightCacheSize` measurements per expansion state (default 65,536). Set it to zero to disable caching. If the first measurement batch contains at least eight identical unexpanded heights and no other unexpanded height, subsequent rebuilds use that height as the estimate. Call `grid.clearHeightCache(true)` to restore the configured estimate and rebuild immediately.

Use one `LatestQueryChannel` per worker or port. Superseded, disposed and faulted requests resolve to `null`. Synchronous posting failures reject the promise. The worker can still finish an earlier query.

## License

MIT © Oleksandr Vinichenko
