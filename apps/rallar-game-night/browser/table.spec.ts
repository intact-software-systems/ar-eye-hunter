import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { ReplayedGame } from '../../rallar-table/public-description.ts';
import { activityNames } from '../night-activities.ts';
import {
    host,
    join,
    returnToNight,
    takeSeat
} from './evening.ts';

async function openTable(page: Page, guest: Page, game: ReplayedGame) {
    const name = activityNames[game];
    await host(page, game);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await takeSeat(page, name);
    await takeSeat(guest, name);
    for (const player of [page, guest]) {
        await player.getByRole('button', { name: 'Open ' + name }).click();
        await expect(player.getByRole('link', { name: 'Return to Game Night' })).toBeVisible();
        expect(new URL(player.url()).pathname).toBe('/table-court/' + game);
    }
    await Promise.race([page, guest].map((player) => player.getByText('Your turn', { exact: true }).waitFor()));
    return await page.getByText('Your turn', { exact: true }).isVisible() ? [page, guest] : [guest, page];
}

test('Four in a Row resumes at the same column and both pages collect one award', async ({ page, browser }) => {
    const guest = await browser.newPage();
    const [red, gold] = await openTable(page, guest, 'four-in-a-row');
    for (const player of [page, guest]) {
        await expect(player.getByText(/Your move did not count/)).toHaveCount(0);
    }
    for (const [index, column] of [1, 5, 2, 5, 3, 5, 4].entries()) {
        const player = index % 2 ? gold : red;
        await expect(player.getByText('Your turn', { exact: true })).toBeVisible();
        if (index === 1) {
            await gold.reload();
            await expect(gold.getByRole('button', { name: 'Column 1 Red available', exact: true })).toBeEnabled();
        }
        await player.getByRole('button', { name: 'Column ' + column }).click();
    }
    for (const player of [page, guest]) {
        await expect(player.getByText('Both players confirmed the result.')).toBeVisible();
    }
    await returnToNight([page, guest]);
    const collect = (player: Page) => player.getByRole('button', { name: 'Collect Four in a Row result' });
    await Promise.all([collect(page).click(), collect(guest).click()]);
    await expect(red.getByText('Evening points · 1', { exact: true })).toBeVisible();
    await expect(gold.getByText('Evening points · 0', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Four in a Row result agreed by the players')).toBeVisible();
    await expect(collect(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Release Four in a Row' }).click();
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await guest.close();
});

test('Mancala gives a bonus turn, loads no other board and asks no game server', async ({ page, browser }) => {
    const guest = await browser.newPage();
    const boards = new Set<string>();
    const sockets = new Set<string>();
    for (const player of [page, guest]) {
        player.on('request', (request) => {
            const board = /\/src\/([^/]+)\/[^/]+-(?:board|game)\.tsx/u.exec(request.url());
            if (board) {
                boards.add(board[1]);
            }
        });
        player.on('websocket', (socket) => sockets.add(new URL(socket.url()).pathname));
    }
    const [teal, amber] = await openTable(page, guest, 'mancala');
    const pit = (player: Page, number: number) =>
        player.getByRole('button', { name: new RegExp('pit ' + number + '\\b', 'iu') });
    // Four seeds from the third pit end in Teal's own store.
    await pit(teal, 3).click();
    await expect(amber.getByText('Teal 1 · Amber 0')).toBeVisible();
    await expect(teal.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(amber.getByText('Opponent’s turn')).toBeVisible();
    await teal.reload();
    await pit(teal, 1).click();
    await expect(amber.getByText('Your turn', { exact: true })).toBeVisible();
    await amber.getByRole('button', { name: 'Resign', exact: true }).click();
    await amber.getByRole('button', { name: 'Confirm resignation' }).click();
    for (const [player, label] of [[teal, 'You won'], [amber, 'You lost']] as const) {
        await expect(player.getByText(label)).toBeVisible();
        await expect(player.getByText('Both players confirmed the result.')).toBeVisible();
    }
    expect([...boards]).toEqual(['mancala']);
    expect([...sockets].filter((path) => path.includes('table'))).toEqual([]);
    await returnToNight([page, guest]);
    await page.getByRole('button', { name: 'Abandon Mancala' }).click();
    await page.getByRole('button', { name: 'Confirm abandonment' }).click();
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await expect(page.getByText(/Evening points/)).toHaveCount(0);
    await guest.close();
});
