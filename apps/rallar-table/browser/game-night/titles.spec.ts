import { expect, test, type Page } from '@playwright/test';

import { play, readBoard } from '../players.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    releaseTable,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const games = [
    {
        game: 'hex',
        title: 'Hex',
        cells: 121,
        colour: 'Red',
        moves: 'A1 K1 A2 K2 A3 K3 A4 K4 A5 K5 A6 K6 A7 K7 A8 K8 A9 K9 A10 K10 A11'
    },
    {
        game: 'reversi',
        title: 'Reversi',
        cells: 64,
        colour: 'Black',
        moves: 'e6 f6 g6 e7 e8 g7 g8 d8 c3 g5 c8 e3 e2 d6 c6 h4'
    },
    { game: 'four-in-a-row', title: 'Four in a Row', cells: 7, colour: 'Red', moves: '1 5 2 5 3 5 4' }
] as const;

for (const { game, title, cells, colour, moves } of games) {
    test(
        title + ' spectators see a recovered round finish and rotate into a fresh game',
        async ({ page: host, browser }) => {
            test.setTimeout(120000);
            const guest = await browser.newPage();
            const watcher = await browser.newPage({ viewport: { width: 375, height: 745 } });
            await createGameNight(host, 1, game);
            const invitation = await copyInvitation(host);
            for (const [page, name] of [[guest, 'Bea'], [watcher, 'Cam']] as const) {
                await openInvitation(page, invitation);
                await join(page, name);
                await expectVisitor(page, title);
            }
            await takeSeat(host);
            await expect(host.getByText('Waiting for opponent')).toBeVisible();
            await takeSeat(guest);
            await expect(host.getByText('Your turn')).toBeVisible();
            const board = title + ' board';
            const initial = await readBoard(host, board, cells);
            await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
            await expect(watcher.getByText(colour + ' to move')).toBeVisible();
            await expect(watcher.getByRole('group', { name: board }).getByRole('button', { disabled: true }))
                .toHaveCount(cells);
            await watcher.getByRole('button', { name: 'Play next' }).click();
            await expect(watcher.getByRole('button', { name: 'Leave queue' })).toBeEnabled();

            const history = moves.split(' ');
            for (const [index, move] of history.entries()) {
                // In this Reversi finish White must pass after c6.
                const player = index % 2 && move !== 'h4' ? guest : host;
                await play(player, [game === 'four-in-a-row' ? 'Column ' + move : move]);
                if (index === 0) {
                    await expect(movesList(guest)).toHaveText([move]);
                    await guest.reload();
                    await guest.getByRole('button', { name: 'Resume seat' }).click();
                    await expect(guest.getByText('Your turn')).toBeVisible();
                    expect(await readBoard(guest, board, cells)).toEqual(await readBoard(host, board, cells));
                }
            }
            await expect(host.getByText('You won')).toBeVisible();
            await expect(guest.getByText('You lost')).toBeVisible();
            await expect(watcher.getByText(colour + ' won')).toBeVisible();
            await expect(movesList(watcher)).toHaveText(history);
            expect(await readBoard(watcher, board, cells)).toEqual(await readBoard(host, board, cells));
            expect(await watcher.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
            await releaseTable(host);
            await watcher.getByRole('button', { name: 'Take seat' }).click();
            await expect(watcher.getByText('Waiting for opponent')).toBeVisible();
            await takeSeat(guest);
            await expect(watcher.getByText('Your turn')).toBeVisible();
            await expect(watcher.getByText('No moves yet')).toBeVisible();
            expect(await readBoard(watcher, board, cells)).toEqual(initial);
            await Promise.all([guest.close(), watcher.close()]);
        }
    );
}

function movesList(page: Page) {
    return page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
}
