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

**Both Fenwick releases left gaps in the variable-height test, even after scrolling stopped.** At 24,000 px, v0.1.5 showed zero-based row 590 where the known heights put row 600. All three React integrations showed row 600. The lower Fenwick timings for this workload include incorrect layouts.

[GitHub Actions run 51854992113](https://github.com/vinipux28s/fenwick-grid/actions/runs/51854992113) used three Ubuntu runners, five trials per runner and 100,000 rows in headless Chromium. Times are median main-thread milliseconds per 120 px scroll step, aggregated from the three runner medians. React costs are included. The final column measures a separate jump to the bottom of one million fixed 40 px rows.

| Implementation | Fixed ms/step | Variable ms/step | Incomplete variable viewports after settling | Reached row 1,000,000 |
| --- | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.0 | 0.908 | 0.988 | 30/30 | 3/3 |
| Fenwick Grid 0.1.5 | 0.913 | 1.033 | 30/30 | 3/3 |
| TanStack Virtual 3.15.4 | 1.041 | 1.340 | 0/30 | 0/3 |
| react-window 2.5.7 | 1.109 | 1.643 | 0/30 | 0/3 |
| React Virtuoso 4.18.27 | 1.100 | 1.252 | 0/30 | 0/3 |

All fixed-height trials passed the coverage checks. Fenwick Grid 0.1.0 and 0.1.5 differed by 0.005 ms per fixed-height step. In the million-row test, Chromium capped the unscaled adapters at 33,554,432 px. Fenwick Grid mapped the full range onto a 15,000,000 px spacer. The test used the native scrollbar and excluded library-specific jump APIs.

See the [method and limitations](https://github.com/vinipux28s/fenwick-grid/blob/main/benchmarks/browser/README.md) and [per-runner results](https://github.com/vinipux28s/fenwick-grid/blob/main/benchmarks/browser/RESULTS.md) for mounting costs, geometry checks and raw measurements. The browser recorded work on the main thread without measuring displayed FPS.

## Height cache and worker lifecycle

The grid retains up to `maxHeightCacheSize` measurements per expansion state (default 65,536). Set it to zero to disable caching. If the first measurement batch contains at least eight identical unexpanded heights and no other unexpanded height, subsequent rebuilds use that height as the estimate. Call `grid.clearHeightCache(true)` to restore the configured estimate and rebuild immediately.

Use one `LatestQueryChannel` per worker or port. Superseded, disposed and faulted requests resolve to `null`. Synchronous posting failures reject the promise. The worker can still finish an earlier query.

## License

MIT © Oleksandr Vinichenko
