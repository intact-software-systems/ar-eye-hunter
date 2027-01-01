import {
    expect,
    test
} from '@playwright/test';

import {
    clickSquare,
    play,
    readBoard
} from '../players.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    releaseTable,
    takeSeat
} from './guest-lobby.ts';
import {
    expectPublicFinish,
    movesList,
    toMoveButtons,
    wonRounds
} from './won-rounds.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (const { game, title, cells, opening, winner, winnerSeat, moves } of wonRounds) {
    test(
        title + ' spectators see a recovered round finish and rotate into a fresh game',
        async ({ page: host, browser }) => {
            const timed = game === 'mancala' || game === 'nine-mens-morris' || game === 'hnefatafl';
            test.setTimeout(timed ? 180000 : 120000);
            const guest = await browser.newPage();
            const watcher = await browser.newPage({ viewport: { width: 375, height: 745 } });
            try {
                await createGameNight(host, timed ? 'timed' : 1, game);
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
                await expect(watcher.getByText(opening + ' to move')).toBeVisible();
                await expect(watcher.getByRole('group', { name: board }).getByRole('button', { disabled: true }))
                    .toHaveCount(cells);
                if (timed) {
                    await expect(watcher.getByRole('timer', { name: 'Turn clock' })).toHaveText(/^\d+s to move$/);
                }
                if (game === 'mancala') {
                    await expect(watcher.getByText(/Your store|Choose a pit/)).toBeHidden();
                }
                await watcher.getByRole('button', { name: 'Play next' }).click();
                await expect(watcher.getByRole('button', { name: 'Leave queue' })).toBeEnabled();

                const clock = host.getByRole('timer', { name: 'Turn clock' });
                if (game === 'mancala') {
                    await expect(clock).toHaveText(/^2[0-5]s to move$/);
                }
                for (const [index, { move, seat }] of moves.entries()) {
                    const player = seat === 1 ? host : guest;
                    if (game === 'nine-mens-morris' && move === 'd6×a7') {
                        await play(player, ['d6']);
                        await expect(player.getByText('Mill! Remove a stone')).toBeVisible();
                        await expect(movesList(watcher)).toHaveCount(index);
                        await expect(watcher.getByRole('button', { name: 'd6 empty' })).toBeDisabled();
                        await expect(watcher.getByRole('button', { name: 'a7 Ivory' })).toBeDisabled();
                        await clickSquare(player, 'a7');
                        await expect(movesList(watcher).last()).toHaveText(move);
                    }
                    else {
                        await play(player, toMoveButtons(game, move));
                    }
                    if (seat === moves[index + 1]?.seat) {
                        await expect(movesList(player)).toHaveCount(index + 1);
                    }
                    if (index === 0) {
                        await expect(movesList(guest)).toHaveText([move]);
                        if (game === 'mancala') {
                            await expect(host.getByText('Your turn')).toBeVisible();
                            await expect(clock).toHaveText(/^(?:30|2[6-9])s to move$/);
                        }
                        await guest.reload();
                        await guest.getByRole('button', { name: 'Resume seat' }).click();
                        await expect(guest.getByText(moves[1].seat === 2 ? 'Your turn' : 'Opponent’s turn'))
                            .toBeVisible();
                        expect(await readBoard(guest, board, cells)).toEqual(await readBoard(host, board, cells));
                    }
                }
                await expect(host.getByText(winnerSeat === 1 ? 'You won' : 'You lost')).toBeVisible();
                await expect(guest.getByText(winnerSeat === 2 ? 'You won' : 'You lost')).toBeVisible();
                await expect(watcher.getByText(winner + ' won')).toBeVisible();
                await expect(movesList(watcher)).toHaveText(moves.map(({ move }) => move));
                if (timed) {
                    await expectPublicFinish(watcher, game);
                }
                expect(await readBoard(watcher, board, cells)).toEqual(await readBoard(host, board, cells));
                expect(await watcher.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
                await releaseTable(host);
                await watcher.getByRole('button', { name: 'Take seat' }).click();
                await expect(watcher.getByText('Waiting for opponent')).toBeVisible();
                await takeSeat(guest);
                await expect(watcher.getByText('Your turn')).toBeVisible();
                await expect(watcher.getByText('No moves yet')).toBeVisible();
                expect(await readBoard(watcher, board, cells)).toEqual(initial);
            }
            finally {
                await Promise.all([guest.close(), watcher.close()]);
            }
        }
    );
}
