import { expect } from '@playwright/test';

import type { View } from '../../../src/festival-faces/festival-faces.ts';
import { reconnectWithReport } from '../../diagnostics/clipboard.ts';
import { test } from '../../install/library-test.ts';
import { observeViews } from '../../private-views.ts';
import { startParty } from '../../start-party.ts';
import { placeMask } from './place-mask.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });

test('Festival Faces finishes three rounds offline with three computer players', async ({ installedPhone: page }) => {
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Festival Faces' }).tap();
    await page.getByRole('button', { name: '4 players' }).tap();
    await page.getByRole('button', { name: 'Expert' }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    for (const round of [1, 2, 3]) {
        await page.getByRole('button', { name: 'Hide mask' }).tap();
        await placeMask(page);
        await expect(page.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(8 * round);
    }
    await expect(page.getByRole('status')).toContainText(/You won|You lost|Draw/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('returning to a hidden mask restores placement without replaying the preview', async ({ browser }) => {
    test.setTimeout(120000);
    const { updates, watch } = observeViews<View>();
    const pages = await startParty(browser, /Festival Faces/, { watch });
    const [first, second] = pages;
    try {
        await first.getByRole('button', { name: 'Hide mask' }).click();
        await expect(second.getByRole('listitem')).toHaveText('Red hid the mask');
        await expect(second.getByRole('button', { name: 'Hide mask' })).toHaveCount(0);
        await reconnectWithReport(first);
        await expect(first.getByRole('button', { name: 'Hide mask' })).toHaveCount(0);
        await placeMask(first);
        await second.getByRole('button', { name: 'Hide mask' }).click();
        await placeMask(second);
        await expect(first.getByRole('button', { name: 'Hide mask' })).toBeVisible();
        await expect(first.getByRole('listitem')).toHaveText([
            'Red hid the mask',
            'Red submitted a mask',
            'Blue hid the mask',
            'Blue submitted a mask'
        ]);
        for (const [seat, frames] of updates.entries()) {
            expect(frames.some(({ match }) => match?.revision === 1)).toBe(true);
            for (const { match } of frames) {
                if (match) {
                    const { position, revision } = match;
                    expect(position).not.toHaveProperty('deal');
                    expect(position).not.toHaveProperty('orders');
                    expect(position.comparisons).toHaveLength(Math.floor(revision / 4));
                    expect(!!position.preview).toBe(seat === position.side && revision % 2 === 0);
                }
            }
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});

test('four players share only completed mask comparisons and cover each handover', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Festival Faces' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByRole('button', { name: '4 players' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Festival Faces board' });
    for (let turn = 0; turn < 12; turn++) {
        await expect(board).toHaveCount(0);
        await page.getByRole('button', { name: /^Ready/ }).click();
        await page.getByRole('button', { name: 'Hide mask' }).click();
        await placeMask(page);
    }
    await expect(page.getByRole('status')).toContainText('Draw');
    await expect(board).toBeVisible();
    await expect(board.getByRole('table')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide mask' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(board).toHaveCount(0);
    await page.getByRole('button', { name: /^Ready/ }).click();
    await expect(page.getByRole('group', { name: 'Mask preview' })).toBeVisible();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByRole('button', { name: 'Rematch' })).toBeVisible();
    await expect(board).toHaveCount(0);
});
