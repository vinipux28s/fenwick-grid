import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { FenwickTree, applyHeightUpdates } from '../packages/core/dist/index.js';

const SIZES = [10_000, 100_000, 1_000_000];
const QUERIES = 20_000;
const UPDATES = 5_000;
const TRIALS = 7;

/** Realistic variable row heights with subpixel fractional DPI offsets and multi-line outliers. */
function makeHeights(n) {
  const arr = new Float64Array(n);
  let seed = 42;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const subpixel = (seed & 3) * 0.25;
    const outlier = seed % 64 === 0 ? 140 + (seed % 120) : 0;
    arr[i] = 28 + (seed % 48) + subpixel + outlier;
  }
  return arr;
}

function linearPrefixSum(arr, index) {
  let sum = 0;
  for (let i = 0; i < index; i++) sum += arr[i];
  return sum;
}

function linearFindByOffset(arr, offset) {
  if (arr.length === 0 || !(offset > 0)) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (sum > offset) return i;
  }
  return arr.length - 1;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function fmtUs(ms, ops) {
  return ((ms * 1000) / ops).toFixed(3);
}

/** Dedicated JIT warmup so V8 compiles all hot paths before any timed trial begins. */
function warmupJit() {
  const n = 16_384;
  const raw = makeHeights(n);
  const tree = new FenwickTree(n, 36);
  const reader = (i) => raw[i];
  let sink = 0;
  const batchIdx = new Int32Array([10, 500, 4000, 12000]);
  const batchH = new Float64Array([44.25, 92.5, 36.75, 180.25]);
  for (let r = 0; r < 4; r++) {
    tree.reset(n, reader);
    const total = tree.totalHeight();
    for (let i = 1; i <= 4_000; i++) {
      const idx = (i * 2654435761 >>> 0) % n;
      const off = (((i * 2246822519) >>> 0) / 4294967296) * total;
      sink += tree.prefixSum(idx);
      sink += tree.findIndexByOffset(off);
      tree.update(idx, 32.25 + (i & 31));
    }
    sink += applyHeightUpdates(tree, total * 0.5, batchIdx, batchH, 4);
    for (let i = 1; i <= 200; i++) {
      sink += linearPrefixSum(raw, (i * 73) % n);
      sink += linearFindByOffset(raw, (i / 201) * total);
    }
  }
  if (sink === -1) console.log(sink);
}

/**
 * Benchmarks cross-thread Worker handoff over a real `node:worker_threads` Worker:
 *  1. Zero-copy Transferable IPC wire handoff (ping-pong existing buffer across threads)
 *  2. Realistic per-query Transferable pipeline (allocate + fill fresh 4 MB Uint32Array in Worker + transfer)
 *  3. Per-query Structured Clone pipeline (allocate + fill fresh 4 MB Uint32Array in Worker + structured clone copy)
 */
async function benchWorkerHandoff(n) {
  const workerCode = `
    const { parentPort } = require('node:worker_threads');
    const scratch = new Uint32Array(${n});
    for (let i = 0; i < ${n}; i++) scratch[i] = i;

    parentPort.on('message', (msg) => {
      if (msg.mode === 'wire-transfer') {
        const buf = msg.payload;
        parentPort.postMessage({ seq: msg.seq, payload: buf }, [buf.buffer]);
      } else if (msg.mode === 'query-transfer') {
        const out = new Uint32Array(${n});
        out.set(scratch);
        parentPort.postMessage({ seq: msg.seq, payload: out }, [out.buffer]);
      } else if (msg.mode === 'query-clone') {
        const out = new Uint32Array(${n});
        out.set(scratch);
        parentPort.postMessage({ seq: msg.seq, payload: out });
      }
    });
  `;
  const worker = new Worker(workerCode, { eval: true });
  const callWorker = (message, transfer = []) =>
    new Promise((resolve, reject) => {
      const onMsg = (res) => {
        worker.off('error', onErr);
        resolve(res);
      };
      const onErr = (err) => {
        worker.off('message', onMsg);
        reject(err);
      };
      worker.once('message', onMsg);
      worker.once('error', onErr);
      worker.postMessage(message, transfer);
    });

  try {
    // Warm up Worker isolate & message loop
    let reusable = new Uint32Array(n);
    for (let i = 0; i < n; i++) reusable[i] = i;
    for (let w = 0; w < 5; w++) {
      const r = await callWorker({ seq: w, mode: 'wire-transfer', payload: reusable }, [reusable.buffer]);
      reusable = r.payload;
      await callWorker({ seq: w, mode: 'query-transfer' });
      await callWorker({ seq: w, mode: 'query-clone' });
    }

    const rounds = 25;
    const wireSamples = [];
    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      const res = await callWorker({ seq: r, mode: 'wire-transfer', payload: reusable }, [reusable.buffer]);
      wireSamples.push(performance.now() - t0);
      reusable = res.payload;
    }

    const queryTransferSamples = [];
    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      await callWorker({ seq: r, mode: 'query-transfer' });
      queryTransferSamples.push(performance.now() - t0);
    }

    const queryCloneSamples = [];
    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      await callWorker({ seq: r, mode: 'query-clone' });
      queryCloneSamples.push(performance.now() - t0);
    }

    return {
      bytes: n * 4,
      wireTransferMs: median(wireSamples),
      queryTransferMs: median(queryTransferSamples),
      queryCloneMs: median(queryCloneSamples),
    };
  } finally {
    await worker.terminate();
  }
}

console.log(`Node ${process.version} | V8 ${process.versions.v8} (median of ${TRIALS} warmed trials)\n`);
warmupJit();

const rows = [];
let globalSink = 0;

for (const n of SIZES) {
  const raw = makeHeights(n);
  const tree = new FenwickTree(n, 0);
  const readRaw = (i) => raw[i];

  const buildSamples = [];
  for (let t = 0; t < TRIALS; t++) {
    const t0 = performance.now();
    tree.reset(n, readRaw);
    buildSamples.push(performance.now() - t0);
  }
  const total = tree.totalHeight();

  // Deterministic interior + exact-boundary probe offsets (never 0 early-return).
  const probeIdx = new Int32Array(QUERIES);
  const probeOff = new Float64Array(QUERIES);
  for (let i = 0; i < QUERIES; i++) {
    const frac = (((i + 1) * 2654435761) >>> 0) / 4294967296;
    const clampedFrac = Math.min(0.999999, Math.max(0.000001, frac));
    const idx = Math.max(1, Math.min(n - 1, Math.floor(clampedFrac * n)));
    probeIdx[i] = idx;
    probeOff[i] = i % 4 === 0 ? tree.prefixSum(idx) : clampedFrac * total;
  }

  // Run linear baselines BEFORE mutating `tree` so both structures hold identical data.
  const linOps = n >= 1_000_000 ? 160 : n >= 100_000 ? 600 : 4_000;
  const linPrefixSamples = [];
  const linFindSamples = [];
  for (let t = 0; t < TRIALS; t++) {
    let t0 = performance.now();
    for (let i = 0; i < linOps; i++) globalSink += linearPrefixSum(raw, probeIdx[i]);
    linPrefixSamples.push(performance.now() - t0);

    t0 = performance.now();
    for (let i = 0; i < linOps; i++) globalSink += linearFindByOffset(raw, probeOff[i]);
    linFindSamples.push(performance.now() - t0);
  }

  const fwPrefixSamples = [];
  const fwFindSamples = [];
  const fwUpdateSamples = [];
  const fwAnchorSamples = [];
  const singleIdx = new Int32Array(1);
  const singleH = new Float64Array(1);

  for (let t = 0; t < TRIALS; t++) {
    tree.reset(n, readRaw);

    let t0 = performance.now();
    for (let i = 0; i < QUERIES; i++) globalSink += tree.prefixSum(probeIdx[i]);
    fwPrefixSamples.push(performance.now() - t0);

    t0 = performance.now();
    for (let i = 0; i < QUERIES; i++) globalSink += tree.findIndexByOffset(probeOff[i]);
    fwFindSamples.push(performance.now() - t0);

    t0 = performance.now();
    for (let i = 0; i < UPDATES; i++) tree.update(probeIdx[i], 36.25 + (i % 64));
    fwUpdateSamples.push(performance.now() - t0);

    let vTop = tree.totalHeight() * 0.5;
    t0 = performance.now();
    for (let i = 0; i < UPDATES; i++) {
      singleIdx[0] = probeIdx[i];
      singleH[0] = 36.5 + (i % 64);
      vTop = applyHeightUpdates(tree, vTop, singleIdx, singleH, 1);
    }
    fwAnchorSamples.push(performance.now() - t0);
    globalSink += vTop;
  }

  rows.push({
    n,
    buildMs: median(buildSamples).toFixed(2),
    memMb: (tree.byteLength() / (1024 * 1024)).toFixed(2),
    fwPrefixUs: fmtUs(median(fwPrefixSamples), QUERIES),
    linPrefixUs: fmtUs(median(linPrefixSamples), linOps),
    fwFindUs: fmtUs(median(fwFindSamples), QUERIES),
    linFindUs: fmtUs(median(linFindSamples), linOps),
    fwUpdateUs: fmtUs(median(fwUpdateSamples), UPDATES),
    fwAnchorUs: fmtUs(median(fwAnchorSamples), UPDATES),
  });
}

if (globalSink === -1) console.log(globalSink);

console.log(
  '| Rows | Build (ms) | Index Mem (MiB) | `prefixSum` Fenwick (µs) | `prefixSum` Linear (µs) | `findIndex` Fenwick (µs) | `findIndex` Linear (µs) | `update` Fenwick (µs) | `anchorUpdate` (µs) |',
);
console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of rows) {
  console.log(
    `| ${r.n.toLocaleString('en-US')} | ${r.buildMs} | ${r.memMb} | ${r.fwPrefixUs} | ${r.linPrefixUs} | ${r.fwFindUs} | ${r.linFindUs} | ${r.fwUpdateUs} | ${r.fwAnchorUs} |`,
  );
}

const xfer = await benchWorkerHandoff(1_000_000);
console.log('\nCross-thread Worker handoff (real worker_threads Worker, 1,000,000-row Uint32Array, 4.00 MB):');
console.log(`- Wire-only Transferable (pre-allocated buffer):     ${xfer.wireTransferMs.toFixed(3)} ms`);
console.log(`- 4 MB allocate + copy + Transferable:      ${xfer.queryTransferMs.toFixed(3)} ms`);
console.log(`- 4 MB allocate + copy + Structured clone:  ${xfer.queryCloneMs.toFixed(3)} ms`);
console.log(
  `- Handoff speedup (alloc + transfer vs clone):    ${(xfer.queryCloneMs / Math.max(0.001, xfer.queryTransferMs)).toFixed(2)}x`,
);
