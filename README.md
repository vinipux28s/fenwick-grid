# fenwick-grid

Framework-free, **zero-dependency TypeScript virtual grid engine** that renders, scrolls, resizes, sorts, and filters **1,000,000 variable-height rows at 60–120 fps** with constant DOM size.

- **Live Demo:** [fenwick-grid.oleksandr-vinichenko.com](https://fenwick-grid.oleksandr-vinichenko.com)
- **GitLab (primary):** [gitlab.com/vinipux28/fenwick-grid](https://gitlab.com/vinipux28/fenwick-grid)
- **GitHub (mirror):** [github.com/vinipux28s/fenwick-grid](https://github.com/vinipux28s/fenwick-grid)
- **npm package:** `fenwick-grid` (`packages/core`, zero runtime deps, 18.1 kB packed)

## Architecture

```mermaid
flowchart LR
  subgraph Main["Main Thread (rAF Pipeline)"]
    direction TB
    E["Scroll / Wheel / ResizeObserver"] --> R["1. READ\nscrollTop, clientHeight, entries"]
    R --> C["2. COMPUTE\nFenwick update, ScrollScaler,\nanchoring, window & pool"]
    C --> W["3. WRITE\nrecycled DOM rows +\ntranslate3d(0, y, 0)"]
    F["FenwickTree\n(Float64Array BIT)"] <--> C
    P["Fixed DOM Pool\n(visible + 2 × overscan)"] <--> W
  end

  subgraph Worker["Web Worker"]
    direction TB
    D["Columnar TypedArrays\n(21 MB for 1M rows)"] --> Q["Filter (text / regex)\n& Counting/TypedArray Sort"]
    Q --> T["postMessage(msg, [indices.buffer])\nzero-copy Uint32Array (4 MB)"]
  end

  Main -- "QueryRequest { seq }" --> Worker
  T -- "LatestQueryChannel\n(discards stale seq)" --> C
```

### Why Naive Virtualizers Break Past ~17.8M px

Browsers cap CSS box heights at roughly **17.8M px in Firefox** and **33.5M px in Chromium**. At 40 px per row, 1,000,000 rows require **40,000,000 px**, so naive spacer elements silently clip the tail and make rows past the cap unreachable.

`fenwick-grid` clamps the physical spacer to `MAX_PHYSICAL_HEIGHT = 15,000,000 px` and maps between physical and virtual space in `ScrollScaler`:

- **Absolute navigation (thumb drag, `Ctrl+End`, programmatic jumps):**
  `virtualTop = (physicalTop / maxPhysicalTop) * maxVirtualTop`
  Endpoints map **exactly**, guaranteeing row `#1,000,000` sits flush at the bottom of the viewport with no blank tail.
- **Relative input (wheel, touch):** deltas apply **1:1** for native fine scrolling. If thumb drift reaches a physical edge before the virtual edge, remaining wheel deltas flow through `wheelAtEdge(deltaY)`, and on scroll-idle the thumb resyncs seamlessly.
- **Scroll anchoring:** when a row *above* `virtualTop` changes height (via `ResizeObserver` or expansion), `applyHeightUpdates` shifts `virtualTop` by the exact delta so visible rows stay pixel-locked:
  `y_after = physicalTop + (prefixSum(r) + Δ) - (virtualTop + Δ) = y_before`.

## Verified Benchmarks

Measured locally on Node `v26.13.0` / V8 `14.6.202.34-node.40` (`npm run bench`):

| Rows | Build (ms) | Index Mem (MB) | `prefixSum` Fenwick (µs) | `prefixSum` Linear (µs) | `findIndex` Fenwick (µs) | `findIndex` Linear (µs) | `update` Fenwick (µs) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 0.38 | 0.15 | 0.079 | 18.377 | 0.227 | 18.880 | 0.230 |
| 100,000 | 3.01 | 1.53 | 0.038 | 180.632 | 0.180 | 179.829 | 0.061 |
| 1,000,000 | 4.83 | 15.26 | 0.140 | 1886.836 | 0.390 | 1950.425 | 0.142 |

**Worker Transferable handoff** (1,000,000-row `Uint32Array`, 4.00 MB):
- Zero-copy Transferable: **0.025 ms**
- Structured clone (copy): **1.418 ms**
- Speedup: **57.8×**

**Honest trade-offs:**
- Storing two flat `Float64Array`s (`tree` + `values`) costs **~15.26 MB** for 1M rows (vs 8 MB for a single array). Keeping raw heights avoids an extra `prefixSum(i + 1) - prefixSum(i)` lookup inside `update` and `write`.
- In scaled mode (`> 15M px`), the scrollbar thumb position briefly drifts during long continuous wheel scrolls until scroll-idle resyncs it; this is intentional so wheel momentum is never interrupted.
- Demo column sorting uses O(N) counting sort for categorical/integer fields and native `Uint32Array.sort` for float latencies.

## Install (`packages/core`)

```bash
npm install fenwick-grid
```

```ts
import { VirtualGrid } from 'fenwick-grid';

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
├── packages/core/   # Zero-dependency TypeScript engine (npm: fenwick-grid)
├── apps/demo/       # 1M-row telemetry demo, Web Worker, Performance HUD, Naive toggle
├── benchmarks/      # Node/V8 Fenwick vs linear scan & Transferable handoff
├── tests/e2e/       # Playwright E2E suite
├── scripts/         # Clean-room npm pack consumer smoke test
├── Dockerfile       # Multi-stage node:22-alpine → nginx:alpine (non-root, port 3000)
└── .gitlab-ci.yml   # Verify, pack smoke, E2E, deploy, and tag-based npm publish
```

## Local Development

```bash
npm install
npm run dev          # Build core + start Vite demo on http://localhost:5173
npm run verify       # build:core, typecheck, lint, unit tests, build, pack smoke, E2E
npm run bench        # Run Fenwick vs linear & Transferable benchmarks
```

## Deployment & Release Notes

`.gitlab-ci.yml` and `Dockerfile` follow the exact conventions of `personal-website` (host Docker socket `docker:27`, `nginx:alpine` non-root on port `3000`, `shared-network` external network, Caddy Docker Proxy labels, `~/apps/fenwick-grid/main`).

One-time steps to flip live on the server and npm:
1. **DNS:** Add an `A` / `CNAME` record for `fenwick-grid.oleksandr-vinichenko.com` pointing at the VPS (Caddy Docker Proxy auto-provisions TLS from container labels).
2. **GitLab Runner & CI Variables:** Assign `oci-arm-instance` (or enable project runner) and copy `SERVER_HOST`, `SERVER_USER`, and `SSH_PRIVATE_KEY` (File) from `personal-website`.
3. **npm Release:** Add a masked `NPM_TOKEN` variable (or enable npm Trusted Publishing / OIDC for `vinipux28/fenwick-grid`), then push a semver tag: `git tag v0.1.0 && git push origin v0.1.0`.

## License

MIT © Oleksandr Vinichenko
