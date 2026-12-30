import { expect, test } from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off', hasTouch: true });

test('Harbor Tiles rotates and flips a preview at 320px and plays the first worker turn offline', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Harbor Tiles' }).tap();
    await page.getByText('How to play').click();
    await expect(page.getByText(/lighthouses/i)).toBeVisible();
    await page.getByRole('button', { name: '4 players' }).tap();
    await page.getByRole('button', { name: 'Expert' }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    const board = page.getByRole('group', { name: 'Harbor Tiles board' });
    for (const [cell, colour] of [['A1', 'Red'], ['G7', 'Blue'], ['G1', 'Green'], ['A7', 'Amber']]) {
        await expect(board.getByRole('button', { name: cell + ' ' + colour + ' dock' })).toContainText(colour[0]);
    }
    await board.getByRole('button', { name: 'Zoom in' }).tap();
    await board.getByRole('button', { name: 'Fit board' }).tap();
    await board.getByRole('button', { name: 'Hook', exact: true }).tap();
    await board.getByRole('button', { name: 'Flip' }).tap();
    for (let turn = 0; turn < 3; turn++) {
        await board.getByRole('button', { name: 'Rotate' }).press('Enter');
    }
    await board.getByRole('button', { name: /^A2 available/ }).press('Space');
    await expect(board.getByRole('button', { name: /^B4 preview/ })).toBeVisible();
    await expect(page.getByText('No moves yet')).toBeVisible();
    await page.context().setOffline(true);
    await board.getByRole('button', { name: /Place Hook/ }).tap();
    await expect(page.getByRole('listitem')).toHaveCount(4);
    await expect(page.getByRole('listitem').first()).toHaveText('Red · Hook flip-270° A2');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.context().setOffline(false);
    await page.reload();
    await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name: 'Harbor Tiles' }).click();
    await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '4 players', pressed: true })).toBeVisible();
});

test('Harbor Tiles hands over after a placement and rotates the named seats for a rematch', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Harbor Tiles' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bea');
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: /^B1 available/ }).click();
    await page.getByRole('button', { name: /Place Pier/ }).click();
    await expect(page.getByRole('status')).toContainText('Pass to Bea');
    await page.getByRole('button', { name: /Ready · Bea/ }).click();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByText('No moves yet')).toBeVisible();
});

test('Harbor Tiles Friend restores a placement and supports a unanimous switch', async ({ browser }) => {
    test.setTimeout(180000);
    const pages = await startParty(browser, /Harbor Tiles/, 2);
    const [host, guest] = pages;
    try {
        await host.getByRole('button', { name: /^B1 available/ }).click();
        await host.getByRole('button', { name: /Place Pier/ }).click();
        await expect(guest.getByRole('listitem')).toHaveText('Red · Pier 0° B1');
        await reconnect(guest);
        await expect(guest.getByRole('button', { name: /^D1 Red port last move/ })).toBeVisible();
        await guest.getByRole('button', { name: 'Resign' }).click();
        await guest.getByRole('button', { name: 'Confirm resignation' }).click();
        await host.getByRole('button', { name: 'Choose another game' }).click();
        await host.getByRole('button', { name: 'Suggest Sugoroku' }).click();
        await guest.getByRole('button', { name: 'Play Sugoroku' }).click();
        for (const page of pages) {
            await expect(page.getByRole('heading', { name: 'Sugoroku' })).toBeVisible();
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});
