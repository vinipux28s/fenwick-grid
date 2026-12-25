# Version Roadmap (`fenwick-grid`)

This roadmap organizes findings from the systems security, concurrency, allocation, API ergonomics, and benchmark integrity audit into SemVer-aligned releases.

- **Pre-`v0.2.0` (`v0.1.3` – `v0.1.5`):** 100% backwards-compatible bug fixes, numerical/memory-safety hardening, event-loop race fixes, bounded caching, and honest benchmark/telemetry overhauls.
- **`v0.2.0`:** Breaking worker-cancellation protocol & public TypeScript API improvements (`RowKey = string | number`, strict `RangeError` option contracts, multiplexed `channelId` envelopes, and `SharedArrayBuffer` / chunked mid-query cancellation).
- **`v0.3.0`:** Virtualization engine expansion (intra-anchor collapse clamping, dynamic DOM pool downsizing, and horizontal column virtualization).

---

## Release Schedule & Issue Mapping

| Version | Focus | GitLab Issues | Breaking Changes |
| :--- | :--- | :--- | :--- |
| **`v0.1.3`** | `FenwickTree` & `applyHeightUpdates` numerical, memory & input safety | [#1](https://gitlab.com/vinipux28/fenwick-grid/-/issues/1), [#2](https://gitlab.com/vinipux28/fenwick-grid/-/issues/2), [#3](https://gitlab.com/vinipux28/fenwick-grid/-/issues/3) | None |
| **`v0.1.4`** | `VirtualGrid` concurrency, DOM/ARIA semantics, scroll scaling & teardown | [#4](https://gitlab.com/vinipux28/fenwick-grid/-/issues/4), [#5](https://gitlab.com/vinipux28/fenwick-grid/-/issues/5), [#6](https://gitlab.com/vinipux28/fenwick-grid/-/issues/6), [#7](https://gitlab.com/vinipux28/fenwick-grid/-/issues/7), [#8](https://gitlab.com/vinipux28/fenwick-grid/-/issues/8) | None |
| **`v0.1.5`** | `LatestQueryChannel` reliability, bounded `heightCache` & benchmark overhaul | [#9](https://gitlab.com/vinipux28/fenwick-grid/-/issues/9), [#10](https://gitlab.com/vinipux28/fenwick-grid/-/issues/10), [#11](https://gitlab.com/vinipux28/fenwick-grid/-/issues/11) | None (additive `maxHeightCacheSize` & `clearHeightCache()`) |
| **`v0.2.0`** | Mid-query Worker cancellation protocol & `RowKey` / option validation API | [#12](https://gitlab.com/vinipux28/fenwick-grid/-/issues/12), [#13](https://gitlab.com/vinipux28/fenwick-grid/-/issues/13) | Yes (minor SemVer bump) |
| **`v0.3.0`** | Intra-anchor clamping, dynamic DOM pool compaction & column virtualization | [#14](https://gitlab.com/vinipux28/fenwick-grid/-/issues/14) | Additive / Minor |

---

## Detailed Release Scope

### `v0.1.3` — Core Numerical, Memory & Input Safety
- **[#1](https://gitlab.com/vinipux28/fenwick-grid/-/issues/1) (Critical):** Eliminate main-thread infinite loop in `FenwickTree.prefixSum` on non-integer indices (`0.5 & -0.5 === 0`), enforce integer truncation & `NaN` guards in `VirtualGrid`'s `clampInt` / `overscan` / `rowCount`, and validate index/height finiteness in `FenwickTree` and `applyHeightUpdates`.
- **[#2](https://gitlab.com/vinipux28/fenwick-grid/-/issues/2) (High):** Fix IEEE-754 floating-point subtraction rounding in `FenwickTree.findIndexByOffset` (which returned `i - 1` on ~47% of subpixel DPI rows for `offset = prefixSum(i)` and broke scroll anchoring) and keep `totalHeight()` bit-identical to `prefixSum(size)`.
- **[#3](https://gitlab.com/vinipux28/fenwick-grid/-/issues/3) (Medium):** Prevent stale tail reads in `FenwickTree.get()` and silent out-of-bounds `FenwickTree.update()` returns after shrinking `reset()`, and remove the redundant `O(N)` 8 MB `tree.fill(0)` pass during buffer reuse.

### `v0.1.4` — `VirtualGrid` Concurrency, DOM/ARIA, Scroll Scaling & Lifecycle
- **[#4](https://gitlab.com/vinipux28/fenwick-grid/-/issues/4) (High):** Reject stale-`dataVersion` `ResizeObserver` callbacks before `write()` refreshes recycled DOM slots, preserve re-entrant `refreshRow()` invalidations inside `renderCell` / `renderDetail`, and short-circuit `write()` if `destroy()` is called mid-render.
- **[#5](https://gitlab.com/vinipux28/fenwick-grid/-/issues/5) (High):** Restore unexpanded row heights in `FenwickTree` and `heightCache` when `collapseAll()` or `toggleExpanded(..., false)` collapses off-screen rows; lazily measure viewport height when `scrollToIndex` / `setActiveCell` runs before the first `requestAnimationFrame`; prevent `'nearest'` scroll oscillation when an expanded row exceeds viewport height.
- **[#6](https://gitlab.com/vinipux28/fenwick-grid/-/issues/6) (High):** Prevent `.fg-detail` clicks from impersonating `activeCol` cell clicks and violating WAI-ARIA `aria-colindex` / `aria-colcount`; stop `onKeyDown` from hijacking interactive child elements (`input`, `textarea`, `select`, `button`, `a`, `.fg-detail`) or phantom-expanding when `renderDetail` is omitted; dynamically grow the DOM pool if `ResizeObserver` measures rows shorter than `minRowHeight`; align header track widths with the vertical scrollbar gutter and horizontal scroll width.
- **[#7](https://gitlab.com/vinipux28/fenwick-grid/-/issues/7) (Medium):** Maintain `'relative'` scroll mode across >600 ms inertial touch flings until scroll-idle; guard `draggingThumb` against right-click context menus, window blur, and RTL scrollbars; initialize input timestamps to `-Infinity`; ignore `ctrlKey` pinch-zoom wheel events; clear `pendingPhysical` when browser clamping suppresses a `scroll` echo.
- **[#8](https://gitlab.com/vinipux28/fenwick-grid/-/issues/8) (Medium):** Complete `VirtualGrid.destroy()` listener/cache cleanup using the construction-time `Window`, block post-destroy `setRowCount` allocations, and return isolated `FrameStats` snapshots from `getStats()` and `onFrame()`.

### `v0.1.5` — `LatestQueryChannel` Reliability, Bounded Height Cache & Honest Benchmarks
- **[#9](https://gitlab.com/vinipux28/fenwick-grid/-/issues/9) (High):** Call `port.start?.()` in `LatestQueryChannel` so browser `MessagePort` / `SharedWorker.port` transports do not deadlock; handle post-`dispose()` calls, synchronous `postMessage` throws, and `error` / `messageerror` events without leaking unresolved promises; count each superseded request once in `discarded`.
- **[#10](https://gitlab.com/vinipux28/fenwick-grid/-/issues/10) (High):** Bound `heightCache` capacity (configurable via `maxHeightCacheSize`, default `65,536`) with FIFO/LRU eviction, auto-handle uniform baseline height drift without boxing 1M entries (+55 MB V8 heap / 60 ms `setRowCount` stall), and expose `clearHeightCache()`.
- **[#11](https://gitlab.com/vinipux28/fenwick-grid/-/issues/11) (High):** Add V8 JIT warmup, multi-round median statistics, subpixel height distributions, `applyHeightUpdates` timings, and real `Worker` thread + per-query buffer allocation transferable benchmarks in `benchmarks/run.mjs`; batch HUD Fenwick probes above browser Spectre timer coarsening thresholds; remove synthetic idle-time `setInterval` bias in Naive mode; update README benchmark tables.

### `v0.2.0` — Worker Cancellation Protocol & Public API Overhaul *(Planned Minor Release)*
- **[#12](https://gitlab.com/vinipux28/fenwick-grid/-/issues/12) (High / Breaking Protocol):** True mid-query Web Worker cancellation via `SharedArrayBuffer` + `Atomics` sequence counter (with chunked macrotask fallback when `!crossOriginIsolated`) and `channelId`-namespaced message envelopes for safe multi-channel worker multiplexing.
- **[#13](https://gitlab.com/vinipux28/fenwick-grid/-/issues/13) (Medium / Breaking API):** Widen `getRowKey` to `string | number`, separate positional vs stable-key cache persistence across dataset replacements, and throw consistent `RangeError`s on invalid `VirtualGridOptions` (`rowCount`, `estimatedRowHeight`, `minRowHeight`, `overscan`).

### `v0.3.0` — Virtualization Architecture Expansion *(Planned Minor Release)*
- **[#14](https://gitlab.com/vinipux28/fenwick-grid/-/issues/14) (Medium):** Intra-anchor offset clamping when tall active anchor rows collapse, hysteresis-based DOM pool downsizing after viewport shrinkage, and horizontal column virtualization with sticky pinned columns.
