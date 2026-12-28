import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const runs = process.argv.slice(2).map(path => {
  const bytes = readFileSync(path);
  return JSON.parse(path.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}).sort((a, b) => a.runner - b.runner);
const releaseRuns = {
  '29368c6fc53874a656d85e4342f8d86a1f534c35': {
    version: '0.1.6',
    runId: '51923877686',
    note: 'The run called 0.1.6 `candidate`. Its core source matches the release. Version 0.1.5 provides historical context for the recycled-row fix.',
  },
  'c05e2322fd444d48d27058db22615da69e338efb': {
    version: '0.1.7',
    runId: '52378740528',
    note: 'The run called 0.1.7 `candidate`. Its core source matches the release. Version 0.1.6 provides the paired baseline on the same runners.',
  },
};
const releaseRun = releaseRuns[runs[0]?.commit];
const labels = {
  ...(runs[0]?.trials.some(t => t.name === 'candidate')
    ? { candidate: releaseRun ? 'Fenwick Grid ' + releaseRun.version : 'Fenwick Grid candidate' }
    : {}),
  ...(runs[0]?.refs['0.1.7'] ? { '0.1.7': 'Fenwick Grid 0.1.7' } : {}),
  ...(runs[0]?.refs['0.1.6'] ? { '0.1.6': 'Fenwick Grid 0.1.6' } : {}),
  ...(runs[0]?.refs['0.1.5'] ? { '0.1.5': 'Fenwick Grid 0.1.5' } : {}),
  ...(runs[0]?.refs['0.1.0'] ? { '0.1.0': 'Fenwick Grid 0.1.0' } : {}),
  tanstack: 'TanStack Virtual', window: 'react-window', virtuoso: 'React Virtuoso'
};
const names = Object.keys(labels);
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const count = (values, predicate) => values.filter(predicate).length;
const group = (run, name, dynamic) => run.trials.filter(t => t.name === name && t.dynamic === dynamic);

assert.deepEqual(runs.map(r => r.runner).sort(), [0, 1, 2]);
for (const run of runs) {
  for (const key of ['commit', 'refs', 'dependencies', 'node', 'browser']) {
    assert.deepEqual(run[key], runs[0][key]);
  }
  assert.equal(run.steps, 90);
  assert.equal(run.trials.length, 50);
  assert.deepEqual(run.tails.map(t => t.name).sort(), names.toSorted());
  for (const name of names) {
    for (const dynamic of [false, true]) {
      const trials = group(run, name, dynamic);
      assert.deepEqual(trials.map(t => t.round), [0, 1, 2, 3, 4]);
      for (const t of trials) {
        assert.ok(t.scrollMs > 0 && t.mountMs > 0);
        assert.equal(t.samples.length, run.steps);
        assert.equal(t.intervals.length, run.steps);
        assert.ok(t.intervals.every(ms => ms >= 0));
      }
    }
  }
}

console.log('# Browser measurements\n');
console.log('[Method and caveats](README.md)\n');
if (releaseRun) {
  console.log('[Run ' + releaseRun.runId + '](https://github.com/vinipux28s/fenwick-grid/actions/runs/' + releaseRun.runId + ') · [Raw samples](results/' + releaseRun.runId + '/)\n');
  console.log(releaseRun.note + '\n');
}
console.log('Source commit `' + runs[0].commit + '`. Node ' + runs[0].node + ', Chromium ' + runs[0].browser + '.\n');
for (const r of runs) console.log('- Runner ' + r.runner + ' · ' + r.cpu + ' · image ' + r.image + ' · Linux ' + r.kernel);

for (const dynamic of [false, true]) {
  console.log(dynamic ? '\n## Variable heights\n' : '\n## Fixed heights\n');
  console.log('| Implementation | Mount ms | Scroll ms/step | Runner medians (0 / 1 / 2) | Intervals >25 ms | Gaps | Overlaps | Incomplete | Unsettled endpoints |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const name of names) {
    const groups = runs.map(run => group(run, name, dynamic));
    const trials = groups.flat();
    const samples = trials.flatMap(t => t.samples);
    const intervals = trials.flatMap(t => t.intervals);
    const endpoints = trials.flatMap(t => [t.end, t.settled]);
    const scroll = groups.map(g => median(g.map(t => t.scrollMs / runs[0].steps)));
    const mount = groups.map(g => median(g.map(t => t.mountMs)));
    console.log('| ' + [
      labels[name], median(mount).toFixed(2), median(scroll).toFixed(3),
      scroll.map(ms => ms.toFixed(3)).join(' / '), count(intervals, ms => ms > 25),
      count(samples, s => s.gap), count(samples, s => s.overlap), count(samples, s => !s.full),
      count(endpoints, e => !e.full)
    ].join(' | ') + ' |');
  }
}
console.log('\n## Variable-height position checks\n');
console.log('In the repeating eight-row pattern, the first two rows span 80 px. At 13,200 px the expected zero-based index is 330, and at 24,000 px it is 600. Estimates for unseen rows can affect absolute position even when adjacent rows line up.\n');
console.log('| Implementation | First index at 13,200 px (min–max) | First index at 24,000 px (min–max) |');
console.log('| --- | ---: | ---: |');
for (const name of names) {
  const trials = runs.flatMap(r => group(r, name, true));
  const indices = (key, offset) => {
    const values = trials.map(t => t[key]).filter(e => e.offset === offset && Number.isInteger(e.first)).map(e => e.first);
    return values.length ? Math.min(...values) + '–' + Math.max(...values) + ' (' + values.length + '/15)' : 'no matches';
  };
  console.log('| ' + [labels[name], indices('end', 13200), indices('settled', 24000)].join(' | ') + ' |');
}
console.log('\n## One million fixed rows\n');
console.log('| Implementation | Final row visible and contiguous | Last visible row, one-based (0 / 1 / 2) | Scroll heights in px (0 / 1 / 2) |');
console.log('| --- | ---: | ---: | ---: |');
for (const name of names) {
  const tails = runs.map(r => r.tails.find(t => t.name === name));
  console.log('| ' + [
    labels[name], count(tails, t => t.reached) + '/3',
    tails.map(t => t.last === undefined ? 'none' : t.last + 1).join(' / '),
    tails.map(t => t.extent).join(' / ')
  ].join(' | ') + ' |');
}
