import { expect, test } from '@playwright/test';

test.describe('fenwick-grid 1M-row live demo', () => {
  test('renders 1,000,000 rows with constant DOM cap (< 120) and zero console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.locator('#worker-badge')).toContainText(/Worker idle|Worker ready/);
    await expect(page.locator('#match-count')).toHaveText('1,000,000 rows');
    await expect(page.locator('[role="grid"]')).toHaveAttribute('aria-rowcount', '1000001');

    const activeDomRows = await page.locator('.fg-row:not([hidden])').count();
    expect(activeDomRows).toBeGreaterThan(10);
    expect(activeDomRows).toBeLessThan(120);

    // Physical CSS spacer is clamped at 15,000,000 px while virtual height is 40,000,000 px.
    await expect(page.locator('#hud-height')).toContainText('15,000,000 px');
    await expect(page.locator('#hud-height')).toContainText('(scaled)');

    expect(errors).toEqual([]);
  });

  test('Ctrl+End and Row #1M jump reach row 1,000,000 cleanly without clipping', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#worker-badge')).toContainText('Worker idle');

    await page.locator('#btn-jump-end').click();
    const lastRow = page.locator('.fg-row[data-index="999999"]');
    await expect(lastRow).toBeVisible();
    await expect(lastRow).toHaveAttribute('aria-rowindex', '1000001');
    await expect(lastRow).toContainText('1,000,000');

    // Verify last row is inside the viewport bounds (not clipped off-screen).
    const box = await lastRow.boundingBox();
    const vpBox = await page.locator('.fg-viewport').boundingBox();
    expect(box).not.toBeNull();
    expect(vpBox).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(vpBox!.y + vpBox!.height + 2);
    expect(box!.y).toBeGreaterThanOrEqual(vpBox!.y - 2);

    // Keyboard Ctrl+Home jumps cleanly back to row #1.
    await page.locator('.fg-row[data-index="999999"] .fg-cell').first().click();
    await page.keyboard.press('Control+Home');
    await expect(page.locator('.fg-row[data-index="0"]')).toBeVisible();
    await expect(page.locator('.fg-row[data-index="0"] .fg-cell').first()).toBeFocused();
    await expect(page.locator('.fg-row[data-index="0"]')).toHaveAttribute('aria-rowindex', '2');

    // Ctrl+End via keyboard returns to row #1,000,000.
    await page.keyboard.press('Control+End');
    await expect(page.locator('.fg-row[data-index="999999"]')).toBeVisible();
  });

  test('expanding a visible row updates height and shifts subsequent rows without overlap', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#worker-badge')).toContainText('Worker idle');

    const row0 = page.locator('.fg-row[data-index="0"]');
    const row1 = page.locator('.fg-row[data-index="1"]');
    await expect(row0).toBeVisible();
    await expect(row1).toBeVisible();

    const row1Before = await row1.boundingBox();
    // Click ID cell of row 0 to expand its JSON payload.
    await row0.locator('.fg-cell').first().click();
    await expect(row0).toHaveAttribute('aria-expanded', 'true');
    await expect(row0.locator('.fg-detail')).toBeVisible();

    await page.waitForTimeout(120);
    const row0After = await row0.boundingBox();
    const row1After = await row1.boundingBox();
    expect(row0After!.height).toBeGreaterThan(80);
    expect(row1After!.y).toBeGreaterThan(row1Before!.y + 40);
    // Zero overlap: row 1 top >= row 0 bottom - 1px rounding tolerance.
    expect(row1After!.y).toBeGreaterThanOrEqual(row0After!.y + row0After!.height - 1);

    // Clicking inside the expanded detail payload (e.g. to copy JSON text) must NOT collapse the row.
    await row0.locator('.fg-detail').click();
    await expect(row0).toHaveAttribute('aria-expanded', 'true');
    await expect(row0.locator('.fg-detail')).toBeVisible();

    // Jumping off-screen and clicking Collapse All must drop the ~300px expanded delta cleanly.
    const expandedHud = await page.locator('#hud-height').innerText();
    const expandedVirtualPx = Number(expandedHud.split('/')[0]!.replace(/[^\d]/g, ''));
    expect(expandedVirtualPx).toBeGreaterThan(40_000_200);

    await page.locator('#btn-jump-end').click();
    await expect(page.locator('.fg-row[data-index="999999"]')).toBeVisible();
    await page.locator('#btn-collapse-all').click();

    await expect
      .poll(async () => {
        const txt = await page.locator('#hud-height').innerText();
        return Number(txt.split('/')[0]!.replace(/[^\d]/g, ''));
      })
      .toBeLessThan(40_000_100);
  });

  test('Web Worker search filters 1M rows and updates count without console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.locator('#worker-badge')).toContainText('Worker idle');

    const input = page.locator('#search-input');
    await input.fill('FATAL auth-svc');
    await expect(page.locator('#match-count')).not.toHaveText('1,000,000 rows');
    const countText = await page.locator('#match-count').innerText();
    const matched = Number(countText.replace(/[^\d]/g, ''));
    expect(matched).toBeGreaterThan(0);
    expect(matched).toBeLessThan(10_000);
    await expect(page.locator('[role="grid"]')).toHaveAttribute('aria-rowcount', String(matched + 1));

    // Clicking a sortable column header updates aria-sort via worker.
    await page.locator('.fg-sort[data-col="5"]').click();
    await expect(page.locator('.fg-colheader[data-col="5"]')).toHaveAttribute('aria-sort', 'descending');

    await input.fill('zzzzzzzzzzzzzz');
    await expect(page.locator('#match-count')).toHaveText('0 rows');
    await expect(page.locator('.fg-row:visible')).toHaveCount(0);
    await input.fill('/[/');
    await expect(page.locator('#match-count')).toHaveText('Invalid regex');
    await expect(page.locator('.fg-row:visible')).toHaveCount(0);
    await input.clear();
    await expect(page.locator('#match-count')).toHaveText('1,000,000 rows');
    await expect(page.locator('.fg-row:visible').first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('ARIA keyboard navigation updates focus and aria-rowindex; Break Optimizations toggle stays responsive', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#worker-badge')).toContainText('Worker idle');

    const firstCell = page.locator('.fg-row[data-index="0"] .fg-cell').first();
    await firstCell.click();
    await expect(firstCell).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#active-cell-readout')).toHaveText('Active: R3 C2');
    const focusedRow = page.locator('.fg-row:has(.fg-cell:focus)');
    await expect(focusedRow).toHaveAttribute('aria-rowindex', '4');

    // Space toggles row expansion on the active row.
    await page.keyboard.press('Space');
    await expect(focusedRow).toHaveAttribute('aria-expanded', 'true');

    // Toggle Break Optimizations ON and back OFF safely.
    const toggle = page.locator('#btn-chaos-toggle');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#chaos-banner')).toBeVisible();
    await expect(page.locator('.naive-row')).toHaveCount(600);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#chaos-banner')).toBeHidden();
    const domAfter = await page.locator('.fg-row:not([hidden])').count();
    expect(domAfter).toBeLessThan(120);
  });
});
