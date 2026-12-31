import { expect, type Page } from '@playwright/test';

import { reconnectWithReport } from '../diagnostics/clipboard.ts';
import { test } from '../install/library-test.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });

async function order(page: Page, site: RegExp) {
    const board = page.getByRole('group', { name: 'Ridge Lines board' });
    const target = board.getByRole('button', { name: site });
    await expect(target).toBeEnabled();
    await target.press('Space');
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await board.getByRole('button', { name: 'Send order' }).click();
}

test('Ridge Lines rotates the opener through eight rounds with offline computer replies', async ({ installedPhone: page }) => {
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Ridge Lines' }).tap();
    await page.getByRole('button', { name: 'Expert' }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    for (const count of [3, 4, 7, 8, 11, 12, 15, 16]) {
        await order(page, /^Red camp/);
        await expect(page.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(count);
    }
    await expect(page.getByRole('status')).toContainText(/You won|You lost|Draw/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('Ridge Lines lets the returning last player open the next round', async ({ browser }) => {
    test.setTimeout(120000);
    const pages = await startParty(browser, /Ridge Lines/, 2);
    const [first, second] = pages;
    try {
        await order(first, /^Pine pass/);
        await order(second, /^Lake pass/);
        await expect(first.getByRole('listitem')).toHaveCount(2);
        await reconnectWithReport(second);
        await order(second, /^Blue camp/);
        await expect(first.getByText('Your turn', { exact: true })).toBeVisible();
        await expect(first.getByRole('listitem')).toHaveCount(3);
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});

test('two players rotate the Ridge Lines map only after Ready', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Ridge Lines' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByRole('button', { name: 'Pass and play' }).click();
    const rotate = page.getByLabel('Face the active player');
    await rotate.check();
    await page.getByRole('button', { name: '3 players' }).click();
    await expect(rotate).toHaveCount(0);
    await page.getByRole('button', { name: '2 players' }).click();
    await rotate.check();
    await page.getByRole('button', { name: /Start game/ }).click();
    const pine = page.getByRole('button', { name: /^Pine pass/ });
    const start = await pine.boundingBox();
    await order(page, /^Pine pass/);
    const ready = page.getByRole('button', { name: /^Ready/ });
    await expect(ready).toBeVisible();
    expect((await pine.boundingBox())!.x).toBeCloseTo(start!.x, 0);
    await ready.click();
    await expect(page.getByRole('button', { name: /^Lake pass/ })).toBeEnabled();
    expect((await pine.boundingBox())!.x).toBeGreaterThan(start!.x);
    await page.getByRole('button', { name: 'Site list' }).click();
    await page.getByRole('button', { name: /^Lake pass/ }).click();
    await expect(page.getByText(/Preview · Lake pass/)).toBeVisible();
});
