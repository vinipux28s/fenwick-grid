# Browser measurements

[Method and caveats](README.md) · [Raw samples](results/)

Source commit `cc5dd160460db407eedf09a9a620518e31295167`. Node v22.22.0, Chromium 161.0.8219.4.

- Runner 0 · AMD EPYC 7763 64-Core Processor · image 20261129.29.1 · Linux 7.0.0-1020-azure
- Runner 1 · AMD EPYC 9V74 80-Core Processor · image 20261129.29.1 · Linux 7.0.0-1020-azure
- Runner 2 · Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz · image 20261129.29.1 · Linux 7.0.0-1020-azure

## Fixed heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.0 | 12.79 | 0.908 | 0.695 / 0.927 / 0.908 | 0 | 0 | 0 | 0 | 0 |
| Fenwick Grid 0.1.5 | 13.06 | 0.913 | 0.713 / 0.935 / 0.913 | 0 | 0 | 0 | 0 | 0 |
| TanStack Virtual | 21.22 | 1.041 | 0.773 / 1.079 / 1.041 | 0 | 0 | 0 | 0 | 0 |
| react-window | 17.57 | 1.109 | 1.023 / 1.289 / 1.109 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 19.98 | 1.100 | 0.835 / 1.161 / 1.100 | 0 | 0 | 0 | 0 | 0 |

## Variable heights

| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fenwick Grid 0.1.0 | 15.78 | 0.988 | 0.754 / 1.002 / 0.988 | 0 | 1320 | 270 | 1320 | 30 |
| Fenwick Grid 0.1.5 | 13.74 | 1.033 | 0.925 / 1.077 / 1.033 | 0 | 1245 | 0 | 1245 | 30 |
| TanStack Virtual | 24.06 | 1.340 | 1.079 / 1.340 / 1.421 | 0 | 0 | 0 | 0 | 0 |
| react-window | 17.66 | 1.643 | 1.499 / 1.664 / 1.643 | 0 | 0 | 0 | 0 | 0 |
| React Virtuoso | 22.73 | 1.252 | 0.975 / 1.321 / 1.252 | 0 | 0 | 0 | 0 | 0 |

## Variable-height position checks

In the repeating eight-row pattern, the first two rows span 80 px. At 13,200 px the expected zero-based index is 330, and at 24,000 px it is 600. Estimates for unseen rows can affect absolute position even when adjacent rows line up.

| Implementation | First index at 13,200 px (min–max) | First index at 24,000 px (min–max) |
| --- | ---: | ---: |
| Fenwick Grid 0.1.0 | 324–324 (15/15) | 587–587 (15/15) |
| Fenwick Grid 0.1.5 | 326–326 (15/15) | 590–590 (15/15) |
| TanStack Virtual | 330–330 (15/15) | 600–600 (15/15) |
| react-window | 330–330 (15/15) | 600–600 (15/15) |
| React Virtuoso | 330–330 (15/15) | 600–600 (15/15) |

## One million fixed rows

| Implementation | Final row visible and contiguous | Last visible row, one-based (0 / 1 / 2) | Scroll heights in px (0 / 1 / 2) |
| --- | ---: | ---: | ---: |
| Fenwick Grid 0.1.0 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| Fenwick Grid 0.1.5 | 3/3 | 1000000 / 1000000 / 1000000 | 15000000 / 15000000 / 15000000 |
| TanStack Virtual | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| react-window | 0/3 | 838861 / 838861 / 838861 | 33554432 / 33554432 / 33554432 |
| React Virtuoso | 0/3 | 838867 / 838867 / 838867 | 33554432 / 33554432 / 33554432 |
