# Virtualized list comparison

[GitHub Actions run 51854992113](https://github.com/vinipux28s/fenwick-grid/actions/runs/51854992113) · [Full tables](RESULTS.md) · [Raw samples](results/) · [Browser adapters](adapters.mjs)

## Findings

- **Fixed rows** passed coverage checks in all five integrations. Fenwick Grid 0.1.5 used 0.913 ms per step against 0.908 ms for 0.1.0. On 0.1.5 the runner medians ranged from 0.713 to 0.935 ms, so the 0.005 ms version difference offers little evidence of a speed improvement.
- **Variable rows** exposed persistent errors. Fenwick Grid 0.1.5 had gaps in 1,245 of 1,350 diagnostic samples. Version 0.1.0 had gaps in 1,320 and overlaps in 270. Both failed all 30 checks after scrolling stopped. At 24,000 px, the first visible zero-based index was 590 for 0.1.5 and 587 for 0.1.0. The expected index was 600. All three React adapters passed the coverage checks and showed the expected row. React Virtuoso had the lowest median scroll time among those three at 1.252 ms per step.
- **One million rows** required a 40,000,000 px range. Chromium reported 33,554,432 px for the unscaled adapters. TanStack Virtual and react-window ended at row 838,861. React Virtuoso showed overlapping rows near the limit. Both Fenwick versions displayed the last row on every runner.
- **Frame intervals** never exceeded 25 ms during the timed traces, even in trials with incorrect geometry. Callback timing alone missed the rendering errors.

## What ran

Each of three GitHub-hosted Ubuntu 24.04 jobs ran every implementation in headless Chromium. Each job used five rounds per workload and rotated the starting implementation across rounds. Every trial opened a new page in the same browser. All adapters used the same production Vite bundle. Download, bundle evaluation and browser startup happened before timing.

| Implementation | Sizing and rendering |
| --- | --- |
| Fenwick Grid [0.1.0](https://github.com/vinipux28s/fenwick-grid/tree/v0.1.0) and [0.1.5](https://github.com/vinipux28s/fenwick-grid/tree/v0.1.5) | Original TypeScript from the tagged commits, one column, header hidden, native DOM recycling. Minimum row size 40 or 32 px. |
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

Run the [Browser comparison workflow](https://github.com/vinipux28s/fenwick-grid/actions/workflows/compare.yml) manually. For a local check, start in a full clone with release tags, use Node 22.22.0 and run these commands from the repository root.

```sh
npm ci
npm ci --prefix benchmarks/browser --ignore-scripts
npx playwright install --with-deps chromium
node benchmarks/browser/run.mjs --quick
```

Omit `--quick` for five rounds. A local run writes `benchmarks/browser/dist/runner-0.json`. The report requires three complete replicas and rejects quick runs. To rebuild the published tables or process downloaded workflow artifacts, run:

```sh
node benchmarks/browser/report.mjs benchmarks/browser/results/*.json.gz
gh run download 51854992113 -R vinipux28s/fenwick-grid --dir benchmarks/browser/dist/actions
node benchmarks/browser/report.mjs benchmarks/browser/dist/actions/comparison-*/runner-*.json
```

GitHub artifacts expire. The compressed samples in this repository preserve the original output. The separate `npm run bench` command measures Node tree operations and worker handoffs without a browser.
