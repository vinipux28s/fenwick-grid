# Browser measurements

[Method and caveats](README.md)

[Run 52378740528](https://github.com/vinipux28s/fenwick-grid/actions/runs/52378740528) · [Raw samples](results/52378740528/)

The run called 0.1.7 `candidate`. Its core source matches the release. Version 0.1.6 provides the paired baseline on the same runners.

Source commit `c05e2322fd444d48d27058db22615da69e338efb`. Node v22.22.0, Chromium 161.0.8219.4.

- Runner 0 · Intel(R) Xeon(R) 6975P-C · image 20261129.29.1 · Linux 7.0.0-1018-aws
- Runner 1 · Intel(R) Xeon(R) 6975P-C · image 20261129.29.1 · Linux 7.0.0-1018-aws
- Runner 2 · INTEL(R) XEON(R) PLATINUM 8573C · image 20261129.29.1 · Linux 7.0.0-1020-azure

## Fixed heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.7 | 11.37 | 0.507 | 0.468 / 0.507 / 0.794 | 0 | 0 | 0 | 0 | 0 |
| Fenwick Grid 0.1.6 | 12.61 | 0.535 | 0.535 / 0.527 / 0.855 | 0 | 0 | 0 | 0 | 0 |
| TanStack Virtual | 17.21 | 0.628 | 0.596 / 0.628 / 0.867 | 0 | 0 | 0 | 0 | 0 |
| react-window | 14.66 | 0.776 | 0.726 / 0.776 / 1.065 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 17.62 | 0.651 | 0.612 / 0.651 / 1.001 | 0 | 0 | 0 | 0 | 0 |

## Variable heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.7 | 11.73 | 0.590 | 0.576 / 0.590 / 0.794 | 0 | 0 | 0 | 0 | 0 |
| Fenwick Grid 0.1.6 | 12.91 | 0.648 | 0.618 / 0.648 / 0.883 | 0 | 0 | 0 | 0 | 0 |
| TanStack Virtual | 20.95 | 0.939 | 0.939 / 0.922 / 1.248 | 0 | 0 | 0 | 0 | 0 |
| react-window | 16.18 | 1.127 | 1.079 / 1.127 / 1.448 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 19.30 | 0.762 | 0.726 / 0.762 / 1.119 | 0 | 0 | 0 | 0 | 0 |

## Variable-height position checks

In the repeating eight-row pattern, the first two rows span 80 px. At 13,200 px the expected zero-based index is 330, and at 24,000 px it is 600. Estimates for unseen rows can affect absolute position even when adjacent rows line up.

| Implementation | First index at 13,200 px (min–max) | First index at 24,000 px (min–max) |
| --- | ---: | ---: |
| Fenwick Grid 0.1.7 | 330–330 (15/15) | 600–600 (15/15) |
| Fenwick Grid 0.1.6 | 330–330 (15/15) | 600–600 (15/15) |
| TanStack Virtual | 330–330 (15/15) | 600–600 (15/15) |
| react-window | 330–330 (15/15) | 600–600 (15/15) |
| React Virtuoso | 330–330 (15/15) | 600–600 (15/15) |

## One million fixed rows

| Implementation | Final row visible and contiguous | Last visible row, one-based (0 / 1 / 2) | Scroll heights in px (0 / 1 / 2) |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.7 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| Fenwick Grid 0.1.6 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| TanStack Virtual | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| react-window | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| React Virtuoso | 0/3 | 838867 / 838867 / 838867 | 33554432 / 33554432 / 33554432 |
