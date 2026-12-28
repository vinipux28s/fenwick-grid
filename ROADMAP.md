# Version Roadmap (`fenwick-grid`)

Versions 0.1.3 through 0.1.7 are on [JSR](https://jsr.io/@vinipux28/fenwick-grid). The next planned release changes the worker protocol and public API.

## Release Schedule & Issue Mapping

| Version | Focus | GitLab Issues | Breaking Changes |
| :--- | :--- | :--- | :--- |
| **`v0.1.3`** | `FenwickTree` & `applyHeightUpdates` numerical, memory & input safety | [#1](https://gitlab.com/vinipux28/fenwick-grid/-/issues/1), [#2](https://gitlab.com/vinipux28/fenwick-grid/-/issues/2), [#3](https://gitlab.com/vinipux28/fenwick-grid/-/issues/3) | None |
| **`v0.1.4`** | `VirtualGrid` concurrency, DOM/ARIA semantics, scroll scaling & teardown | [#4](https://gitlab.com/vinipux28/fenwick-grid/-/issues/4), [#5](https://gitlab.com/vinipux28/fenwick-grid/-/issues/5), [#6](https://gitlab.com/vinipux28/fenwick-grid/-/issues/6), [#7](https://gitlab.com/vinipux28/fenwick-grid/-/issues/7), [#8](https://gitlab.com/vinipux28/fenwick-grid/-/issues/8) | None |
| **`v0.1.5`** | `LatestQueryChannel` reliability, bounded `heightCache` & benchmark overhaul | [#9](https://gitlab.com/vinipux28/fenwick-grid/-/issues/9), [#10](https://gitlab.com/vinipux28/fenwick-grid/-/issues/10), [#11](https://gitlab.com/vinipux28/fenwick-grid/-/issues/11) | None (additive `maxHeightCacheSize` & `clearHeightCache()`) |
| **`v0.1.6`** | Reobserve recycled slots to correct row heights and index drift | [Browser results (51923877686)](benchmarks/browser/results/51923877686/) | None |
| **`v0.1.7`** | `FenwickTree` hot-path speedups, per-row compositing, frame FSL & deferred `ResizeObserver` reconciliation | [#15](https://gitlab.com/vinipux28/fenwick-grid/-/issues/15), [#16](https://gitlab.com/vinipux28/fenwick-grid/-/issues/16), [#17](https://gitlab.com/vinipux28/fenwick-grid/-/issues/17), [#18](https://gitlab.com/vinipux28/fenwick-grid/-/issues/18) | None |
| **`v0.2.0`** | Mid-query Worker cancellation protocol & `RowKey` / option validation API | [#12](https://gitlab.com/vinipux28/fenwick-grid/-/issues/12), [#13](https://gitlab.com/vinipux28/fenwick-grid/-/issues/13) | Yes (minor SemVer bump) |
| **`v0.3.0`** | Intra-anchor clamping, DOM pool compaction & column virtualization | [#14](https://gitlab.com/vinipux28/fenwick-grid/-/issues/14) | Additive / Minor |

---

## Browser comparison for v0.1.7

The [browser report](benchmarks/browser/README.md) ([run 52378740528](https://github.com/vinipux28s/fenwick-grid/actions/runs/52378740528)) confirms paired gains over `v0.1.6` on the same hosted runners: `-5.10%` fixed scroll (`14/15` rounds faster), `-9.01%` variable scroll (`13/15` rounds faster), `-9.82%` fixed mount, and `-9.13%` variable mount, with `0` gaps, `0` overlaps, `0` unsettled endpoints, exact `330`/`600` first-visible indices (`15/15`), and `3/3` 1M-row reach. Local `npm run bench` microbenchmarks also improved uniform `reset(1M)` by `-61.5%`, `findIndex` by `-12.0%..-29.4%`, and `update` by `-6.5%..-18.8%`.

Raw `ms/step` should not be cross-compared against run `51923877686` because baseline `v0.1.6` timings shifted across runner hardware (`0.648` vs `0.756 ms/step`). Deferred `ResizeObserver` reconciliation (`#18`) is verified in Chromium; Firefox/WebKit follow standard HTML rendering-pipeline ordering and should be checked if non-Chromium browsers are targeted.

## Detailed Release Scope

### `v0.1.3` — Core Numerical, Memory & Input Safety
- **[#1](https://gitlab.com/vinipux28/fenwick-grid/-/issues/1) (Critical):** Eliminate main-thread infinite loop in `FenwickTree.prefixSum` on non-integer indices (`0.5 & -0.5 === 0`), enforce integer truncation & `NaN` guards in `VirtualGrid`'s `clampInt` / `overscan` / `rowCount`, and validate index/height finiteness in `FenwickTree` and `applyHeightUpdates`.
- **[#2](https://gitlab.com/vinipux28/fenwick-grid/-/issues/2) (High):** Fix IEEE-754 floating-point subtraction rounding in `FenwickTree.findIndexByOffset` (which could return `i - 1` at fractional row boundaries for `offset = prefixSum(i)` and broke scroll anchoring) and keep `totalHeight()` bit-identical to `prefixSum(size)`.
- **[#3](https://gitlab.com/vinipux28/fenwick-grid/-/issues/3) (Medium):** Prevent stale tail reads in `FenwickTree.get()` and silent out-of-bounds `FenwickTree.update()` returns after shrinking `reset()`, and remove the redundant `O(N)` 8 MB `tree.fill(0)` pass during buffer reuse.

### `v0.1.4` — `VirtualGrid` Concurrency, DOM/ARIA, Scroll Scaling & Lifecycle
- **[#4](https://gitlab.com/vinipux28/fenwick-grid/-/issues/4) (High):** Reject stale-`dataVersion` `ResizeObserver` callbacks before `write()` refreshes recycled DOM slots. Preserve re-entrant `refreshRow()` invalidations inside `renderCell` / `renderDetail`. Short-circuit `write()` if `destroy()` is called mid-render.
- **[#5](https://gitlab.com/vinipux28/fenwick-grid/-/issues/5) (High):** Restore unexpanded row heights in `FenwickTree` and `heightCache` when `collapseAll()` or `toggleExpanded(..., false)` collapses off-screen rows; lazily measure viewport height when `scrollToIndex` / `setActiveCell` runs before the first `requestAnimationFrame`; prevent `'nearest'` scroll oscillation when an expanded row exceeds viewport height.
- **[#6](https://gitlab.com/vinipux28/fenwick-grid/-/issues/6) (High):** Prevent `.fg-detail` clicks from impersonating `activeCol` cell clicks and violating WAI-ARIA `aria-colindex` / `aria-colcount`; stop `onKeyDown` from hijacking interactive child elements (`input`, `textarea`, `select`, `button`, `a`, `.fg-detail`) or phantom-expanding when `renderDetail` is omitted; grow the DOM pool if `ResizeObserver` measures rows shorter than `minRowHeight`; align header track widths with the vertical scrollbar gutter and horizontal scroll width.
- **[#7](https://gitlab.com/vinipux28/fenwick-grid/-/issues/7) (Medium):** Maintain `'relative'` scroll mode across >600 ms inertial touch flings until scroll-idle. Guard `draggingThumb` against right-click context menus, window blur, and RTL scrollbars. Initialize input timestamps to `-Infinity`. Ignore `ctrlKey` pinch-zoom wheel events. Clear `pendingPhysical` when browser clamping suppresses a `scroll` echo.
- **[#8](https://gitlab.com/vinipux28/fenwick-grid/-/issues/8) (Medium):** Complete `VirtualGrid.destroy()` listener/cache cleanup using the construction-time `Window`. Block post-destroy `setRowCount` allocations. Return isolated `FrameStats` snapshots from `getStats()` and `onFrame()`.

### `v0.1.5` — `LatestQueryChannel` Reliability, Bounded Height Cache & Benchmarks
- **[#9](https://gitlab.com/vinipux28/fenwick-grid/-/issues/9) (High):** Call `port.start?.()` in `LatestQueryChannel` so browser `MessagePort` / `SharedWorker.port` transports do not deadlock. Handle post-`dispose()` calls, synchronous `postMessage` throws, and `error` / `messageerror` events without leaking unresolved promises. Count each superseded request once in `discarded`.
- **[#10](https://gitlab.com/vinipux28/fenwick-grid/-/issues/10) (High):** Bound `heightCache` capacity (configurable via `maxHeightCacheSize`, default `65,536`) with oldest-measurement-first eviction. Learn a uniform baseline from the first measurement batch. Expose `clearHeightCache()`.
- **[#11](https://gitlab.com/vinipux28/fenwick-grid/-/issues/11) (High):** Add V8 JIT warmup, multi-round median statistics, subpixel height distributions, `applyHeightUpdates` timings, and real `Worker` thread + per-query buffer allocation transferable benchmarks in `benchmarks/run.mjs`; batch HUD Fenwick probes above browser Spectre timer coarsening thresholds; remove synthetic idle-time `setInterval` bias in Naive mode; update README benchmark tables.

### `v0.1.7` — Hot-Path Engine, Compositor, Layout & `ResizeObserver` Optimizations
- **[#15](https://gitlab.com/vinipux28/fenwick-grid/-/issues/15) (High):** Remove `will-change: transform` from `.fg-row` (retained on `.fg-header-row`) and switch row positioning from `translate3d` to `translateY` to eliminate per-row GPU compositor layer churn.
- **[#16](https://gitlab.com/vinipux28/fenwick-grid/-/issues/16) (High):** Pass Phase 1 `scrollTop` into `VirtualGrid.write()` and return `actualTop` to eliminate the post-write forced synchronous layout read at the end of `VirtualGrid.frame()` on normal scroll frames.
- **[#17](https://gitlab.com/vinipux28/fenwick-grid/-/issues/17) (Medium):** Optimize `FenwickTree` and `applyHeightUpdates` with lazy `totalHeight()`, bit-shift binary lifting (`>>>= 1`, `| 0`), single-pass uniform `reset()`, explicit 32-bit size bounds, and hoisted `tree.size`.
- **[#18](https://gitlab.com/vinipux28/fenwick-grid/-/issues/18) (High):** Replace per-recycle `ResizeObserver.unobserve`/`observe` churn with deferred typed-array same-height reconciliation (`observedHeight`, `verifyList`), with detached-DOM, `display: none`, stale-`dataVersion`, and `refreshRow` safety.

### `v0.2.0` — Worker Cancellation Protocol & Public API Overhaul *(Planned Minor Release)*
- **[#12](https://gitlab.com/vinipux28/fenwick-grid/-/issues/12) (High / Breaking Protocol):** True mid-query Web Worker cancellation via `SharedArrayBuffer` + `Atomics` sequence counter (with chunked macrotask fallback when `!crossOriginIsolated`) and `channelId`-namespaced message envelopes for safe multi-channel worker multiplexing.
- **[#13](https://gitlab.com/vinipux28/fenwick-grid/-/issues/13) (Medium / Breaking API):** Widen `getRowKey` to `string | number`. Separate positional vs stable-key cache persistence across dataset replacements. Throw consistent `RangeError`s on invalid `VirtualGridOptions` (`rowCount`, `estimatedRowHeight`, `minRowHeight`, `overscan`).

### `v0.3.0` — Virtualization Architecture Expansion *(Planned Minor Release)*
- **[#14](https://gitlab.com/vinipux28/fenwick-grid/-/issues/14) (Medium):** Intra-anchor offset clamping when tall active anchor rows collapse, hysteresis-based DOM pool downsizing after viewport shrinkage, and horizontal column virtualization with sticky pinned columns.
