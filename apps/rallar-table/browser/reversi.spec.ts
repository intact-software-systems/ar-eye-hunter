import { expect, test } from '@playwright/test';

import { wonReversiGame } from '../tests/reversi/won-reversi-game.ts';
import {
    checkersTitle,
    play,
    readBoard,
    reconnect,
    startTable
} from './players.ts';

test('White can play by keyboard after the computer opens and take Black on rematch', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Reversi/ }).click();
    await page.getByRole('button', { name: 'White' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Black 4 · White 1')).toBeVisible();
    await page.getByRole('button', { name: /available$/ }).first().press('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByText('Confirm resignation').click();
    await page.getByText('Rematch').click();
    await expect(page.getByText('You · Black')).toBeVisible();
    await expect(page.getByText('Black 2 · White 2')).toBeVisible();
});

test('Reversi friends recover, pass, score with empty squares and swap seats', async ({ browser }) => {
    test.setTimeout(150000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await startTable(host, guest, /Reversi/);
    const moves = wonReversiGame.map(({ square }) => square);
    for (const [index, { square, seat }] of wonReversiGame.entries()) {
        await play(seat === 1 ? host : guest, [square]);
        if (index === 2) {
            await reconnect(guest);
            await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
            await expect(guest.getByText('Black 5 · White 2')).toBeVisible();
            expect(await readBoard(guest, 'Reversi board')).toEqual(await readBoard(host, 'Reversi board'));
            await expect(guest.getByRole('listitem')).toHaveText(moves.slice(0, 3));
        }
        if (square === 'c6') {
            await expect(guest.getByText(/White passes/)).toBeVisible();
        }
    }
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByText('Black 20 · White 0')).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveText(moves);
        await page.getByText('Rematch', { exact: true }).click();
    }
    await play(guest, ['d3']);
    await expect(host.getByRole('listitem')).toHaveText(['d3']);
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.getByRole('button', { name: checkersTitle }).click();
    await host.getByRole('button', { name: /Start game/ }).click();
    await expect(host.getByRole('group', { name: 'Checkers board' })).toBeVisible();
    await guest.close();
    await host.close();
});
