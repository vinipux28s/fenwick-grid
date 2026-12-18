import { performance } from 'node:perf_hooks';
import { MessageChannel } from 'node:worker_threads';
import { FenwickTree } from '../packages/core/dist/index.js';

const SIZES = [10_000, 100_000, 1_000_000];
const QUERIES = 5_000;
const UPDATES = 2_000;

function makeHeights(n) {
  const arr = new Float64Array(n);
  let seed = 42;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    arr[i] = 28 + (seed % 48);
  }
  return arr;
}

function linearPrefixSum(arr, index) {
  let sum = 0;
  for (let i = 0; i < index; i++) sum += arr[i];
  return sum;
}

function linearFindByOffset(arr, offset) {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (sum > offset) return i;
  }
  return arr.length - 1;
}

function fmtUs(ms, ops) {
  return ((ms * 1000) / ops).toFixed(3);
}

async function benchTransferable(n) {
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  const bytes = indices.byteLength;
  const { port1, port2 } = new MessageChannel();

  const rounds = 20;
  let cur = indices;
  const t0 = performance.now();
  for (let r = 0; r < rounds; r++) {
    const received = await new Promise((resolve) => {
      port2.once('message', resolve);
      port1.postMessage(cur, [cur.buffer]);
    });
    cur = received;
  }
  const transferMs = (performance.now() - t0) / rounds;

  // Baseline: structured clone (copy)
  const t1 = performance.now();
  for (let r = 0; r < rounds; r++) {
    await new Promise((resolve) => {
      port2.once('message', resolve);
      port1.postMessage(cur);
    });
  }
  const cloneMs = (performance.now() - t1) / rounds;

  port1.close();
  port2.close();
  return { bytes, transferMs, cloneMs };
}

console.log(`Node ${process.version} | V8 ${process.versions.v8}\n`);

const rows = [];
for (const n of SIZES) {
  const raw = makeHeights(n);
  const tree = new FenwickTree(n, 0);
  const tBuild0 = performance.now();
  tree.reset(n, (i) => raw[i]);
  const buildMs = performance.now() - tBuild0;
  const total = tree.totalHeight();

  // Deterministic probe indices/offsets spread across the full range.
  const probeIdx = new Int32Array(QUERIES);
  const probeOff = new Float64Array(QUERIES);
  for (let i = 0; i < QUERIES; i++) {
    const frac = ((i * 2654435761) >>> 0) / 4294967296;
    probeIdx[i] = Math.floor(frac * n);
    probeOff[i] = frac * total;
  }

  // Fenwick prefixSum
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < QUERIES; i++) sink += tree.prefixSum(probeIdx[i]);
  const fwPrefixMs = performance.now() - t0;

  // Fenwick findIndexByOffset (binary lifting)
  t0 = performance.now();
  for (let i = 0; i < QUERIES; i++) sink += tree.findIndexByOffset(probeOff[i]);
  const fwFindMs = performance.now() - t0;

  // Fenwick update
  t0 = performance.now();
  for (let i = 0; i < UPDATES; i++) tree.update(probeIdx[i], 36 + (i % 64));
  const fwUpdateMs = performance.now() - t0;

  // Linear scan (bounded samples at 1M so the script finishes in < 2s)
  const linOps = n >= 1_000_000 ? 120 : n >= 100_000 ? 500 : QUERIES;
  t0 = performance.now();
  for (let i = 0; i < linOps; i++) sink += linearPrefixSum(raw, probeIdx[i]);
  const linPrefixMs = performance.now() - t0;

  t0 = performance.now();
  for (let i = 0; i < linOps; i++) sink += linearFindByOffset(raw, probeOff[i]);
  const linFindMs = performance.now() - t0;

  // Keep sink observable
  if (sink === -1) console.log(sink);

  rows.push({
    n,
    buildMs: buildMs.toFixed(2),
    memMb: (tree.byteLength() / (1024 * 1024)).toFixed(2),
    fwPrefixUs: fmtUs(fwPrefixMs, QUERIES),
    linPrefixUs: fmtUs(linPrefixMs, linOps),
    fwFindUs: fmtUs(fwFindMs, QUERIES),
    linFindUs: fmtUs(linFindMs, linOps),
    fwUpdateUs: fmtUs(fwUpdateMs, UPDATES),
  });
}

console.log('| Rows | Build (ms) | Index Mem (MB) | `prefixSum` Fenwick (µs) | `prefixSum` Linear (µs) | `findIndex` Fenwick (µs) | `findIndex` Linear (µs) | `update` Fenwick (µs) |');
console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of rows) {
  console.log(
    `| ${r.n.toLocaleString('en-US')} | ${r.buildMs} | ${r.memMb} | ${r.fwPrefixUs} | ${r.linPrefixUs} | ${r.fwFindUs} | ${r.linFindUs} | ${r.fwUpdateUs} |`,
  );
}

const xfer = await benchTransferable(1_000_000);
console.log('\nWorker handoff (1,000,000-row Uint32Array, 4.00 MB):');
console.log(`- Transferable (zero-copy): ${xfer.transferMs.toFixed(3)} ms`);
console.log(`- Structured clone (copy):  ${xfer.cloneMs.toFixed(3)} ms`);
console.log(`- Speedup:                  ${(xfer.cloneMs / Math.max(0.001, xfer.transferMs)).toFixed(1)}x`);
