# Virtualized list comparison

[GitHub Actions run 52378740528](https://github.com/vinipux28s/fenwick-grid/actions/runs/52378740528) · [Full tables](RESULTS.md) · [Raw samples](results/52378740528/) · [Browser adapters](adapters.mjs)

## Findings

**Fenwick Grid 0.1.7 improved both scroll and mount timings while preserving all 0.1.6 invariants.** In [GitHub Actions run 52378740528](https://github.com/vinipux28s/fenwick-grid/actions/runs/52378740528), the browser recorded 0 gaps, 0 overlaps, and 0 incomplete frames in 1,350 samples per workload. All 30 endpoints settled. The first visible zero-based indices were 330 at 13,200 px and 600 at 24,000 px in all 15 trials, and all three runners displayed row 1,000,000 in the separate fixed-height test (`3/3`).

Compared to the paired 0.1.6 baseline on the same runners, 0.1.7 reduced fixed-height scroll time by **5.10%** (`0.535 → 0.507 ms/step`, `14/15` paired rounds faster, paired round median `-6.29%`), variable-height scroll time by **9.01%** (`0.648 → 0.590 ms/step`, `13/15` paired rounds faster, paired round median `-9.26%`), fixed-height mount by **9.82%** (`12.61 → 11.37 ms`), and variable-height mount by **9.13%** (`12.91 → 11.73 ms`). In local `npm run bench` microbenchmarks (`#17`), uniform `reset(1M)` dropped by **61.5%**, `findIndex` by **12.0%–29.4%**, and `update` by **6.5%–18.8%**.

| Implementation | Fixed ms/step | Variable ms/step | Millionth row visible |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.7 | 0.507 | 0.590 | 3/3 |
| Fenwick Grid 0.1.6 | 0.535 | 0.648 | 3/3 |
| TanStack Virtual 3.15.4 | 0.628 | 0.939 | 0/3 |
| react-window 2.5.7 | 0.776 | 1.127 | 0/3 |
| React Virtuoso 4.18.27 | 0.651 | 0.762 | 0/3 |

The 100,000-row Chromium test measured main-thread time per 120 px step, including React costs where applicable. Each runner ran five trials. The 0.1.7 runner medians were 0.468 / 0.507 / 0.794 ms for fixed rows (vs 0.535 / 0.527 / 0.855 ms for 0.1.6) and 0.576 / 0.590 / 0.794 ms for variable rows (vs 0.618 / 0.648 / 0.883 ms for 0.1.6). The table uses the median of those medians. Percentages use unrounded timings. The million-row test used native scrolling. Chromium capped the unscaled adapters at 33,554,432 px. Fenwick Grid used a 15,000,000 px spacer.

> **Notes:**
> - Raw `ms/step` values should not be cross-compared against run [51923877686](https://github.com/vinipux28s/fenwick-grid/actions/runs/51923877686) because baseline `v0.1.6` timings shifted across hosted runner hardware (`0.648` vs `0.756 ms/step`).
> - Deferred `ResizeObserver` reconciliation (`#18`) is verified in Chromium; Firefox and WebKit follow the same standard HTML rendering-pipeline ordering (`rAF → Layout → ResizeObserver → next rAF`) and should be checked explicitly if non-Chromium browsers are targeted.

## What ran

Each of three GitHub-hosted Ubuntu 24.04 jobs ran every implementation in headless Chromium. Each job used five rounds per workload and rotated the starting implementation across rounds. Every trial opened a new page in the same browser. All adapters used the same production Vite bundle. Download, bundle evaluation and browser startup happened before timing.

| Implementation | Sizing and rendering |
| --- | --- |
| Fenwick Grid 0.1.7 and 0.1.6 | The hosted run used [c05e232](https://github.com/vinipux28s/fenwick-grid/commit/c05e232) for the 0.1.7 candidate and the 0.1.6 tag for the baseline. Both used one column, a hidden header and native DOM recycling. Minimum row size was 40 or 32 px. |
| TanStack Virtual | `@tanstack/react-virtual` 3.15.4 with `@tanstack/virtual-core` 3.22.2. Uses absolute positioning and `measureElement` for variable heights. |
| react-window 2.5.7 | `List` with a constant row height or `useDynamicRowHeight`. |
| React Virtuoso 4.18.27 | `Virtuoso` with `fixedItemHeight` or `defaultItemHeight`. |

The npm adapters include React and React DOM 19.3.1. This compares the cost of the integrations, including their different DOM structures. It cannot isolate algorithm speed or the cost of React. All five render one text label per row in an 800 × 600 px scroll area. Overscan is six rows per side or, for Virtuoso, a 240 px viewport extension per side. The libraries decide exactly how many elements to retain.

## Reading the tables

- **Mount** measures time spent on tasks by Chromium’s main thread in milliseconds from before mounting through ten animation frames and an initial geometry check. It includes framework initialization and the check itself.
- **Scroll** measures the change in Chromium DevTools `Performance.getMetrics` → `TaskDuration` over 90 scroll steps and three trailing frames, divided by 90. Lower values mean less main-thread time in this workload. They include the driver running inside the page. GPU work, presentation latency and physical display FPS are outside this metric.
- **Runner medians** come from five trials on each runner. The headline value is the median of those three medians. Hosted machines can differ in CPU and contention. Small differences with overlapping ranges are inconclusive.
- **Intervals >25 ms** counts long intervals between animation callbacks during timed scrolling, out of 1,350 per implementation and workload. The 25 ms threshold describes callback timing and cannot identify dropped display frames.
- **Gaps and overlaps** count samples with any vertical gap or overlap in a separate, untimed continuation of 90 more scroll steps per trial. **Incomplete** counts samples failing any coverage, adjacency or consecutive-index check. A sample can fail several checks. Each column has 1,350 opportunities. Geometry reads occur on the next animation callback, which may precede the library's own callback or a resize notification. A transient mismatch may resolve before paint. Geometry reads can force layout, so they stay outside timing.
- **Unsettled endpoints** counts incomplete viewports after waiting another 12 frames at the end of each timed and diagnostic segment, out of 30 per implementation and workload. The check verifies continuity. With variable heights, estimation can shift the first visible index.

## Workloads and limits

Both scrolling cases use 100,000 rows. Fixed rows are 40 px. Variable rows repeat 32, 48, 36, 44, 56, 32, 40 and 32 px, averaging 40 px. The initial estimate is 40 px. Each step assigns an absolute `scrollTop` 120 px farther down, once per animation callback. Twenty warmup steps precede timing. This covers a short forward scroll near the top. It excludes wheel and touch input, arbitrary jumps, heavy cells, sorting, filtering, network work and memory measurements.

The separate **one-million-row endpoint** test sets `scrollTop` to the browser's scroll height once, waits 12 frames and checks for a contiguous viewport ending at record 1,000,000. It uses fixed 40 px rows and no custom scaling for the npm adapters. This probes native scrollbar reach in these configurations. It does not time scrolling or exercise library-specific jump APIs.

## Reproduce

The harness now loads both tags (`v0.1.6` and `v0.1.7`) and verifies that the 0.1.7 source tree matches the tested candidate. The archived samples retain their original `candidate` label. The report maps that label to 0.1.7 for this commit only.

Run the [Browser comparison workflow](https://github.com/vinipux28s/fenwick-grid/actions/workflows/compare.yml) manually. For a local check, start in a full clone with release tags, use Node 22.22.0 and run these commands from the repository root.

```sh
npm ci
npm ci --prefix benchmarks/browser --ignore-scripts
npx playwright install --with-deps chromium
node benchmarks/browser/run.mjs --quick
```

Omit `--quick` for five rounds. A local run writes `benchmarks/browser/dist/runner-0.json`. The report requires three complete replicas and rejects quick runs. To rebuild the published tables or process downloaded workflow artifacts, run:

```sh
node benchmarks/browser/report.mjs benchmarks/browser/results/52378740528/*.json.gz
gh run download 52378740528 -R vinipux28s/fenwick-grid --dir benchmarks/browser/dist/actions
node benchmarks/browser/report.mjs benchmarks/browser/dist/actions/comparison-*/runner-*.json
```

GitHub artifacts expire. The compressed samples in this repository preserve the original output. The separate `npm run bench` command measures Node tree operations and worker handoffs without a browser.
