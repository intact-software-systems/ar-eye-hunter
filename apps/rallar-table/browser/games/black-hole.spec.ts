import { expect, test } from '@playwright/test';

import { play, reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

const game = [
    'A1',
    'B1',
    'B2',
    'C1',
    'E1',
    'C2',
    'C3',
    'D1',
    'D2',
    'D3',
    'D4',
    'F3',
    'E3',
    'E2',
    'F1',
    'E4',
    'E5',
    'F4',
    'F5',
    'F6'
];

test('Black Hole highlights the four neighbours and rotates named seats on an offline phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: /Black Hole/ }).click();
    await page.getByText('How to play').click();
    await expect(page.getByText(/Blue’s 7 and 6/)).toBeVisible();
    await page.getByText('How to play').click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bea');
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.context().setOffline(true);
    const board = page.getByRole('group', { name: 'Black Hole board' });
    await expect(board.getByRole('button', { disabled: false })).toHaveCount(21);
    await board.getByRole('button', { name: /^A1 / }).press('Space');
    for (const cell of game.slice(1)) {
        await board.getByRole('button', { name: new RegExp('^' + cell + ' ') }).click();
    }
    await expect(page.getByRole('status')).toContainText('Ada won');
    await expect(page.getByRole('status')).toContainText('Red 11 · Blue 13');
    await expect(board.getByRole('button', { name: 'F2 black hole' })).toBeVisible();
    await expect(board.getByRole('button', { name: /counted/ })).toHaveCount(4);
    await expect(page.getByRole('listitem')).toHaveCount(20);
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
});

test('Black Hole friends reconnect, finish with the same score and vote for a fresh game', async ({ browser }) => {
    test.setTimeout(150000);
    const players = await startParty(browser, /Black Hole/, 2);
    try {
        for (const [index, cell] of game.entries()) {
            if (index === 4) {
                await expect(players[0].getByRole('listitem')).toHaveCount(4);
                await reconnect(players[0]);
            }
            await play(players[index % 2], [cell]);
        }
        for (const [seat, page] of players.entries()) {
            await expect(page.getByRole('status')).toContainText(seat === 0 ? 'You won' : 'You lost');
            await expect(page.getByRole('status')).toContainText('Red 11 · Blue 13');
            await page.getByRole('button', { name: 'Rematch' }).click();
        }
        await expect(players[1].getByText('Your turn', { exact: true })).toBeVisible();
        await expect(players[0].getByText('No moves yet')).toBeVisible();
    }
    finally {
        await Promise.all(players.map((page) => page.close()));
    }
});
