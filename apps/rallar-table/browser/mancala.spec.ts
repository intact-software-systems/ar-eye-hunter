import { expect, test } from '@playwright/test';

import { amberWin } from './game-night/won-rounds.ts';
import {
    play,
    reconnect,
    startTable
} from './players.ts';

test('Mancala gives a store bonus and finishes against a worker on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: /Mancala/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await play(page, ['Pit 3,']);
    const history = page.getByRole('listitem');
    await expect(history).toHaveCount(1);
    const rematch = page.getByRole('button', { name: 'Rematch' });
    const turn = page.getByText('Your turn', { exact: true });
    for (let move = 0; move < 150; move++) {
        await expect(turn.or(rematch)).toBeVisible();
        if (await rematch.isVisible()) {
            break;
        }
        await page.getByRole('group', { name: 'Mancala board' }).locator('button:enabled').first().press('Enter');
    }
    await rematch.click();
    await expect(page.getByText('You · Amber')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Mancala friends recover a bonus turn and finish with a sweep', async ({ browser }) => {
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Mancala/);
    for (const [index, pit] of amberWin.entries()) {
        await play(pit <= 6 ? host : guest, ['Pit ' + pit + ',']);
        for (const page of [host, guest]) {
            await expect(page.getByRole('listitem')).toHaveCount(index + 1);
        }
        if (index === 0) {
            await reconnect(guest);
            await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
            await expect(guest.getByRole('listitem')).toHaveText(/Pit 3/);
        }
    }
    for (const page of [host, guest]) {
        await expect(page.getByRole('status')).toContainText('Teal 13 · Amber 35');
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await expect(guest.getByText('You · Teal')).toBeVisible();
    await host.close();
    await guest.close();
});
