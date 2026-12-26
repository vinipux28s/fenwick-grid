import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { build } from 'vite';
import { chromium } from '@playwright/test';

process.chdir(new URL('.', import.meta.url).pathname);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
// The release tag includes documentation and tests added after the hosted run.
assert.equal(git('rev-parse', 'v0.1.6:packages/core/src'), '92097204b3331a5239e96d435d6c833f89404e19');
const refs = {
  '0.1.5': '553a4f9d9fa804d2ecddb2a2d28d8ffc05aed6b5',
  '0.1.6': git('rev-parse', 'v0.1.6^{}')
};
for (const [v, sha] of Object.entries(refs)) {
  if (git('rev-parse', 'v' + v + '^{}') !== sha) throw Error('Unexpected release ' + v);
  mkdirSync('dist/' + v, { recursive: true });
  for (const file of ['grid', 'anchor', 'fenwick', 'scroll-scale']) {
    const source = execFileSync('git', ['show', sha + ':packages/core/src/' + file + '.ts']);
    writeFileSync('dist/' + v + '/' + file + '.ts', source);
  }
}
await build({
  configFile: false, define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir: 'dist/app', lib: { entry: 'adapters.mjs', formats: ['iife'], name: 'Comparison', fileName: () => 'app.js' } }
});
const browser = await chromium.launch();
const names = [...Object.keys(refs), 'tanstack', 'window', 'virtuoso'];
const quick = process.argv.includes('--quick');
const steps = quick ? 12 : 90;
const runner = Number(process.env.REPLICA ?? 0);
const data = {
  commit: git('rev-parse', 'HEAD'), refs, runner, steps, cpu: cpus()[0].model, vcpus: cpus().length, kernel: release(),
  node: process.version, browser: browser.version(), image: process.env.ImageVersion,
  dependencies: JSON.parse(readFileSync('package.json')).dependencies, trials: [], tails: []
};

async function trial(name, dynamic, count, round) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  async function measure() {
    await page.setContent('<!doctype html><style>body{margin:0;font:14px/20px Arial}#host{width:800px;height:600px}.fg-header{display:none}</style><div id="host"></div>');
    await page.addScriptTag({ path: 'dist/app/app.js' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    async function taskMs() {
      const { metrics } = await cdp.send('Performance.getMetrics');
      return metrics.find(m => m.name === 'TaskDuration').value * 1000;
    }
    const before = await taskMs();
    await page.evaluate(opts => globalThis.mount(opts), { name, count, dynamic });
    const mountMs = await taskMs() - before;
    if (count === 1_000_000) {
      const end = await page.evaluate(() => globalThis.endpoint(true));
      return { name, ...end, reached: end.full && end.last === count - 1 };
    }
    const trace = opts => page.evaluate(o => globalThis.scrollTrace(o), opts);
    await trace({ start: 0, steps: 20, check: false });
    const start = await taskMs();
    const { intervals } = await trace({ start: 2400, steps, check: false });
    const scrollMs = await taskMs() - start;
    const end = await page.evaluate(() => globalThis.endpoint(false));
    if (end.offset < 2400 || (!dynamic && end.first !== (2400 + steps * 120) / 40)) {
      throw Error('Scroll failed ' + name + JSON.stringify(end));
    }
    const { samples } = await trace({ start: end.offset, steps, check: true });
    const settled = await page.evaluate(() => globalThis.endpoint(false));
    return { name, dynamic, round, mountMs, scrollMs, intervals, end, samples, settled };
  }
  try {
    const result = await measure();
    if (errors.length) throw Error(errors.join('\n'));
    return result;
  } finally {
    await page.close();
  }
}

try {
  for (let round = 0; round < (quick ? 1 : 5); round++) {
    for (const dynamic of [false, true]) {
      for (let k = 0; k < names.length; k++) {
        const name = names[(k + round + runner + Number(dynamic)) % names.length];
        const result = await trial(name, dynamic, 100_000, round);
        console.log(name, dynamic, round, result.scrollMs, result.end, result.samples.filter(s => !s.full).length);
        data.trials.push(result);
      }
    }
  }
  for (const name of names) {
    const result = await trial(name, false, 1_000_000);
    console.log(result);
    data.tails.push(result);
  }
  writeFileSync('dist/runner-' + runner + '.json', JSON.stringify(data));
  assert.ok(data.tails.find(t => t.name === '0.1.6').reached, '0.1.6 missed row one million');
  for (const t of data.trials.filter(t => t.name === '0.1.6')) {
    assert.ok(t.samples.every(s => s.full), '0.1.6 lost contiguous viewport coverage');
    assert.ok(t.end.full && t.settled.full, '0.1.6 failed to settle');
    // Both endpoints are exact boundaries in the eight-row pattern.
    assert.deepEqual([t.end.offset, t.end.first], quick ? [3840, 96] : [13200, 330]);
    assert.deepEqual([t.settled.offset, t.settled.first], quick ? [5280, 132] : [24000, 600]);
  }
} finally {
  await browser.close();
}
