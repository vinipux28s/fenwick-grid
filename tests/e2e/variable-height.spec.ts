import { expect, test } from '@playwright/test';
import type * as GridModule from '../../packages/core/src/grid.js';

test('recycled variable-height rows stay contiguous through 120px scroll steps', async ({ page }) => {
  await page.route('**/variable-height', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><style>body{margin:0}.fg-header{display:none}</style><div id="host" style="width:800px;height:600px"></div>',
  }));
  await page.route('**/core/*.js', route => route.fulfill({
    path: 'packages/core/dist/' + new URL(route.request().url()).pathname.split('/').pop(),
  }));
  await page.goto('/variable-height');
  const results = await page.evaluate(async () => {
    const source = '/core/grid.js';
    const { VirtualGrid }: typeof GridModule = await import(source);
    const heights = [32, 48, 36, 44, 56, 32, 40, 32];
    const grid = new VirtualGrid({
      container: document.getElementById('host')!,
      columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      rowCount: 100_000, estimatedRowHeight: 40, minRowHeight: 32, overscan: 6,
      renderCell(cell, index) {
        cell.style.height = heights[index % heights.length] + 'px';
        cell.textContent = String(index);
      },
    });
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const viewport = grid.viewport;
    let gaps = 0;
    let overlaps = 0;
    let unsettled = 0;
    function inspect() {
      const rows = [...viewport.querySelectorAll<HTMLElement>('.fg-cell')]
        .map(cell => ({ box: cell.getBoundingClientRect(), index: Number(cell.textContent) }))
        .filter(({ box }) => box.height && box.bottom > 0 && box.top < 600)
        .sort((a, b) => a.box.top - b.box.top);
      const gap = !rows.length || rows[0]!.box.top > 0 || rows.at(-1)!.box.bottom < 600 ||
        rows.some(({ box }, i) => i && rows[i - 1]!.box.bottom < box.top);
      const overlap = rows.some(({ box }, i) => i && rows[i - 1]!.box.bottom > box.top);
      if (gap) gaps++;
      if (overlap) overlaps++;
      return { first: rows[0]?.index, full: !gap && !overlap &&
        rows.every(({ index }, i) => index === rows[0]!.index + i) };
    }
    const indices = [];
    for (let i = 0; i < 10; i++) await frame();
    for (let step = 1; step <= 200; step++) {
      viewport.scrollTop = step * 120;
      await frame();
      inspect();
      if (step === 110 || step === 200) {
        for (let i = 0; i < 12; i++) await frame();
        const end = inspect();
        if (!end.full) unsettled++;
        indices.push([viewport.scrollTop, end.first]);
      }
    }
    grid.destroy();
    return { gaps, overlaps, unsettled, indices };
  });
  expect(results).toEqual({ gaps: 0, overlaps: 0, unsettled: 0, indices: [[13200, 330], [24000, 600]] });
});
