import { expect, test } from '@playwright/test';

import { wonCheckersGame } from '../../tests/checkers/won-checkers-game.ts';
import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { clickSquare } from '../players.ts';
import {
    addPlayers,
    connectTablet,
    playAtStation,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('an eight-player league previews all 28 fixtures and publishes scoring before locking', async ({ page }) => {
    await createGameNight(page, 2, 'four-in-a-row');
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('round-robin', { timeout: 3000 });
    await page.getByLabel('Alternate games').click();
    await expect(page.getByLabel('Alternate games')).toBeChecked();
    await addPlayers(page, ['Ari', 'Bea']);
    await expect(page.getByRole('button', { name: 'Lock draw' })).toHaveCount(0);
    await expect(page.getByText(/three.*players/i)).toBeVisible();
    await addPlayers(page, ['Cam', 'Dan', 'Eli', 'Fran', 'Gio', 'Hal']);
    await expect(page.getByText(/28 matches/)).toBeVisible();
    await expect(page.getByText(/3 points.*draw.*share/i)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Fixtures' }).getByRole('listitem')).toHaveCount(28);
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await expect(page.getByRole('table', { name: 'Championship points' })).toBeVisible();
    await expect(page.getByText(/Checkers results/)).toBeVisible();
});

test('winner stays brings the challenger to the same tablet', async ({ page, browser }) => {
    await createGameNight(page, 1, 'four-in-a-row');
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('winner-stays', { timeout: 3000 });
    await addPlayers(page, ['Ari', 'Bea', 'Cam']);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await playAtStation(page, tablet, { slot: 1, winner: 2 });
    await expect(page.getByText('Bea vs Cam')).toBeVisible();
    await playAtStation(page, tablet, { slot: 2, winner: 1 });
    await expect(page.getByText('Champion · Bea')).toBeVisible();
    await tablet.close();
});

test('a three-player league alternates Four in a Row and Checkers and closes with joint champions', async ({ page, browser }) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width: 360, height: 800 });
    await createGameNight(page, 1, 'four-in-a-row');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('round-robin');
    await page.getByLabel('Alternate games').click();
    await expect(page.getByLabel('Alternate games')).toBeChecked();
    await addPlayers(page, ['Ari', 'Bea', 'Cam']);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await playAtStation(page, tablet, { slot: 1, winner: 1 });
    await expect(tv.getByRole('button', { name: 'Column 4 Red', exact: true })).toBeDisabled();

    await page.getByRole('button', { name: 'Call match 2 · Station 1' }).click();
    await readyTablet(tablet);
    await expect(tablet.getByRole('group', { name: 'Checkers board' })).toBeVisible();
    await expect(tablet.getByRole('group', { name: 'Four in a Row board' })).toHaveCount(0);
    for (const [index, path] of wonCheckersGame.entries()) {
        await expect(tablet.getByText('to move · Seat ' + (index % 2 + 1))).toBeVisible();
        for (const square of path) {
            await clickSquare(tablet, square);
        }
    }
    for (const screen of [tablet, page, tv]) {
        const board = screen.getByRole('group', { name: 'Checkers board' });
        await expect(board.getByRole('button', { name: 'h8 red king' })).toBeDisabled();
        await expect(board.getByRole('button', { disabled: true })).toHaveCount(64);
        await expect(screen.getByText('Red won', { exact: true })).toBeVisible();
        await expect(screen.getByRole('group', { name: 'Four in a Row board' })).toHaveCount(0);
    }
    await expect(tv.getByRole('group', { name: 'Checkers board' })).toBeInViewport({ ratio: 1 });
    await expect(tv.getByText('Round robin · 2 of 3 matches')).toBeVisible({ timeout: 20000 });
    await expect(tablet.getByRole('group', { name: 'Checkers board' })).toBeVisible();

    await playAtStation(page, tablet, { slot: 3, winner: 1 });
    for (const screen of [tablet, page, tv]) {
        await expect(screen.getByRole('button', { name: 'Column 4 Red', exact: true })).toBeDisabled();
        await expect(screen.getByRole('group', { name: 'Checkers board' })).toHaveCount(0);
    }
    await expect(page.getByText(/Joint champions/)).toBeVisible();
    const scores = page.getByRole('table', { name: 'Championship points' });
    await expect(scores.getByRole('cell', { name: '3', exact: true })).toHaveCount(3);
    await expect(page.getByRole('button', { name: /Call match/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await Promise.all([tablet.close(), tv.close()]);
});
