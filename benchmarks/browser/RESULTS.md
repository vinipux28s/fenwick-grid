# Browser measurements

[Method and caveats](README.md)

[Run 51923877686](https://github.com/vinipux28s/fenwick-grid/actions/runs/51923877686) · [Raw samples](results/51923877686/)

The run called 0.1.6 `candidate`. Its core source matches the release. Version 0.1.5 provides historical context for the recycled-row fix.

Source commit `29368c6fc53874a656d85e4342f8d86a1f534c35`. Node v22.22.0, Chromium 161.0.8219.4.

- Runner 0 · AMD EPYC 9V74 80-Core Processor · image 20261129.29.1 · Linux 7.0.0-1020-azure
- Runner 1 · Intel(R) Xeon(R) 6973P-C · image 20261129.29.1 · Linux 7.0.0-1020-azure
- Runner 2 · AMD EPYC 9V74 80-Core Processor · image 20261129.29.1 · Linux 7.0.0-1020-azure

## Fixed heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.6 | 12.85 | 0.612 | 0.531 / 0.612 / 0.638 | 0 | 0 | 0 | 0 | 0 |
| Fenwick Grid 0.1.5 | 13.71 | 0.619 | 0.529 / 0.619 / 0.624 | 0 | 0 | 0 | 0 | 0 |
| TanStack Virtual | 18.60 | 0.693 | 0.609 / 0.693 / 0.715 | 0 | 0 | 0 | 0 | 0 |
| react-window | 11.99 | 0.837 | 0.750 / 0.837 / 0.848 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 17.85 | 0.711 | 0.654 / 0.745 / 0.711 | 0 | 0 | 0 | 0 | 0 |

## Variable heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.6 | 13.22 | 0.756 | 0.626 / 0.756 / 0.814 | 0 | 0 | 0 | 0 | 0 |
| Fenwick Grid 0.1.5 | 11.02 | 0.695 | 0.623 / 0.737 / 0.695 | 0 | 1245 | 0 | 1245 | 30 |
| TanStack Virtual | 19.49 | 1.052 | 0.859 / 1.052 / 1.162 | 0 | 0 | 0 | 0 | 0 |
| react-window | 16.84 | 1.230 | 1.090 / 1.230 / 1.458 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 19.84 | 0.905 | 0.767 / 0.905 / 1.138 | 0 | 0 | 0 | 0 | 0 |

## Variable-height position checks

In the repeating eight-row pattern, the first two rows span 80 px. At 13,200 px the expected zero-based index is 330, and at 24,000 px it is 600. Estimates for unseen rows can affect absolute position even when adjacent rows line up.

| Implementation | First index at 13,200 px (min–max) | First index at 24,000 px (min–max) |
| --- | ---: | ---: |
| Fenwick Grid 0.1.6 | 330–330 (15/15) | 600–600 (15/15) |
| Fenwick Grid 0.1.5 | 326–326 (15/15) | 590–590 (15/15) |
| TanStack Virtual | 330–330 (15/15) | 600–600 (15/15) |
| react-window | 330–330 (15/15) | 600–600 (15/15) |
| React Virtuoso | 330–330 (15/15) | 600–600 (15/15) |

## One million fixed rows

| Implementation | Final row visible and contiguous | Last visible row, one-based (0 / 1 / 2) | Scroll heights in px (0 / 1 / 2) |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.6 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| Fenwick Grid 0.1.5 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| TanStack Virtual | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| react-window | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| React Virtuoso | 0/3 | 838867 / 838867 / 838867 | 33554432 / 33554432 / 33554432 |
