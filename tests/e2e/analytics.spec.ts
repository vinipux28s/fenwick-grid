import { expect, test } from '@playwright/test';

test('analytics counts deliberate controls and caps sanitized errors', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const events: unknown[][] = [];
    Object.assign(window, { events, umami: { track: (...args: unknown[]) => events.push(args) } });
  });
  await page.addScriptTag({ url: '/analytics-events.js' });
  await page.locator('#btn-jump-end').click();
  await page.locator('#btn-expand-random').click();
  await page.locator('#btn-collapse-all').click();
  await page.locator('#btn-chaos-toggle').click();
  const events = await page.evaluate(() => {
    for (const ctor of [TypeError, TypeError, RangeError, SyntaxError, ReferenceError]) {
      window.dispatchEvent(new ErrorEvent('error', { error: new ctor('?secret=private') }));
    }
    return Reflect.get(window, 'events');
  });
  expect(events).toEqual([
    ['grid_jump'], ['grid_expand'], ['grid_collapse'], ['engine_toggle'],
    ...['TypeError', 'RangeError', 'SyntaxError'].map(type => ['client_error', { kind: 'exception', type }]),
  ]);
});
