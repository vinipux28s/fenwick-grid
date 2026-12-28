# fenwick-grid

A TypeScript grid that recycles DOM rows and indexes variable heights with a Fenwick tree. The demo uses a worker to sort and filter one million records. The grid has no runtime dependencies.

- **Live Demo:** [fenwick-grid.oleksandr-vinichenko.com](https://fenwick-grid.oleksandr-vinichenko.com)
- **GitLab (primary):** [gitlab.com/vinipux28/fenwick-grid](https://gitlab.com/vinipux28/fenwick-grid)
- **GitHub (mirror):** [github.com/vinipux28s/fenwick-grid](https://github.com/vinipux28s/fenwick-grid)
- **JSR package:** [@vinipux28/fenwick-grid](https://jsr.io/@vinipux28/fenwick-grid) (zero runtime dependencies)
- **Roadmap:** [ROADMAP.md](./ROADMAP.md)

## Architecture

```mermaid
flowchart LR
  subgraph Main["Main Thread (rAF Pipeline)"]
    direction TB
    E["Scroll / Wheel / ResizeObserver"] --> R["1. READ\nscrollTop, clientHeight, entries"]
    R --> C["2. COMPUTE\nFenwick update, ScrollScaler,\nanchoring, window & pool"]
    C --> W["3. WRITE\nrecycled DOM rows +\ntranslateY(y)"]
    F["FenwickTree\n(Float64Array BIT)"] <--> C
    P["Recycled DOM pool\n(visible + 2 × overscan)"] <--> W
  end

  subgraph Worker["Web Worker"]
    direction TB
    D["Columnar TypedArrays\n(21 MB for 1M rows)"] --> Q["Filter (text / regex)\n& Counting/TypedArray Sort"]
    Q --> T["postMessage(msg, [indices.buffer])\nzero-copy Uint32Array (4 MB)"]
  end

  Main -- "QueryRequest { seq }" --> Worker
  T -- "LatestQueryChannel\n(discards stale seq)" --> C
```

### Scrolling past browser layout limits

One million 40 px rows require 40,000,000 CSS pixels. A browser can clamp the height of a spacer below that value. The [endpoint test](benchmarks/browser/README.md) checks which rows are actually visible at the bottom.

`fenwick-grid` clamps the physical spacer to `MAX_PHYSICAL_HEIGHT = 15,000,000 px` and maps between physical and virtual space in `ScrollScaler`:

- **Absolute navigation (thumb drag, `Ctrl+End`, programmatic jumps):**
  `virtualTop = (physicalTop / maxPhysicalTop) * maxVirtualTop`
  Endpoints map **exactly**, guaranteeing row `#1,000,000` sits flush at the bottom of the viewport with no blank tail.
- **Relative input (wheel, touch):** deltas apply **1:1** for native fine scrolling. If thumb drift reaches a physical edge before the virtual edge, remaining wheel deltas flow through `wheelAtEdge(deltaY)`, and on scroll-idle the thumb resyncs.
- **Scroll anchoring:** when a row *above* `virtualTop` changes height (via `ResizeObserver` or expansion), `applyHeightUpdates` shifts `virtualTop` by the exact delta so visible rows stay pixel-locked:
  `y_after = physicalTop + (prefixSum(r) + Δ) - (virtualTop + Δ) = y_before`.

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

[Method and limitations](benchmarks/browser/README.md) · [Full results](benchmarks/browser/RESULTS.md)

## Height cache and worker lifecycle

The grid retains up to `maxHeightCacheSize` measurements per expansion state (default 65,536). Set it to zero to disable caching. If the first measurement batch contains at least eight identical unexpanded heights and no other unexpanded height, subsequent rebuilds use that height as the estimate. Call `grid.clearHeightCache(true)` to restore the configured estimate and rebuild immediately.

Use one `LatestQueryChannel` per worker or port. Superseded, disposed and faulted requests resolve to `null`. Synchronous posting failures reject the promise. The worker can still finish an earlier query.

### Memory and scrolling trade-offs
- Storing two flat `Float64Array`s (`tree` + `values`) costs **about 15.26 MiB** for 1M rows (vs 7.63 MiB for one array). Keeping raw heights avoids an extra `prefixSum(i + 1) - prefixSum(i)` lookup inside `update` and `write`.
- In scaled mode (`> 15M px`), the scrollbar thumb position briefly drifts during long continuous wheel scrolls until scroll-idle resyncs it; this is intentional so wheel momentum is never interrupted.
- Demo column sorting uses O(N) counting sort for categorical/integer fields and native `Uint32Array.sort` for float latencies.

## Install (`packages/core`)

```bash
npx jsr add @vinipux28/fenwick-grid
```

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
});
```

## Monorepo Layout

```text
fenwick-grid/
├── packages/core/   # Zero-dependency TypeScript engine
├── apps/demo/       # 1M-row telemetry demo, Web Worker, Performance HUD, Naive toggle
├── benchmarks/      # Browser comparisons and Node microbenchmarks
├── tests/e2e/       # Playwright E2E suite
├── scripts/         # Clean-room npm pack consumer smoke test
├── Dockerfile       # Multi-stage node:22-alpine → nginx:alpine (non-root, port 3000)
├── .github/workflows/publish-jsr.yml  # Publish tagged releases to JSR
└── .gitlab-ci.yml   # Verification, deployment, and a separate npm publish job
```

## Local Development

```bash
npm install
npm run dev          # Build core + start Vite demo on http://localhost:5173
npm run verify       # build:core, typecheck, lint, unit tests, build, pack smoke, E2E
npm run bench        # Local Node microbenchmarks only
```

## Deployment & Release Notes

`.gitlab-ci.yml` and `Dockerfile` follow the exact conventions of `personal-website` (host Docker socket `docker:27`, `nginx:alpine` non-root on port `3000`, `shared-network` external network, Caddy Docker Proxy labels, `~/apps/fenwick-grid/main`).

### Server setup

1. **DNS:** Add an `A` / `CNAME` record for `fenwick-grid.oleksandr-vinichenko.com` pointing at the VPS (Caddy Docker Proxy auto-provisions TLS from container labels).
2. **GitLab Runner & CI Variables:** Assign `oci-arm-instance` (or enable project runner) and copy `SERVER_HOST`, `SERVER_USER`, and `SSH_PRIVATE_KEY` (File) from `personal-website`.

### JSR releases

Match the version in `packages/core/jsr.json` and `packages/core/package.json`, then push the corresponding `vX.Y.Z` tag. On tag pushes to GitHub, [GitHub Actions](.github/workflows/publish-jsr.yml) checks both versions and publishes to JSR using OIDC.

GitLab also runs `publish-npm` on release tags. That job can fail independently of the JSR release.

## License

MIT © Oleksandr Vinichenko
