import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { NightGame } from '../../src/game-night/round.ts';
import { eventGames } from '../../tests/game-night/event-games.ts';
import { deployFleet } from '../battleship/deploy-fleet.ts';
import { openPromotionChoices, playToPromotion } from '../chess-promotion.ts';
import { play, readBoard } from '../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    releaseTable,
    takeSeat
} from './guest-lobby.ts';
import { pairDisplay } from './pair-display.ts';
import {
    chessRounds,
    movesList,
    playRoundMove
} from './won-rounds.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function fillHumanTable(host: Page, guest: Page, solo: Page) {
    const invitation = await copyInvitation(host);
    for (const [page, name] of [[guest, 'Bea'], [solo, 'Cam']] as const) {
        await openInvitation(page, invitation);
        await join(page, name);
    }
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await expect(guest.getByRole('region', { name: 'Table 1', exact: true }).getByText('2 of 2 seats taken'))
        .toBeVisible();
    await solo.getByRole('button', { name: 'Play next' }).click();
    await expect(solo.getByRole('button', { name: 'Decline' })).toBeEnabled();
    await expect(solo.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await expect(solo.getByRole('button', { name: 'Play against computer' })).toBeEnabled();
    return invitation;
}

async function watchComputer(page: Page) {
    const table = page.getByRole('region', { name: 'Table 2', exact: true });
    await expect(table).toContainText(/computer/i);
    await table.getByRole('button', { name: 'Watch', exact: true }).click();
}

test('a guest chooses the computer after the human pair and keeps playing when a waiting watcher returns', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const guest = await browser.newPage();
    const solo = await browser.newPage();
    const watcher = await browser.newPage();
    await createGameNight(host, 'mixed', 'four-in-a-row');
    const invitation = await fillHumanTable(host, guest, solo);
    await solo.getByRole('button', { name: 'Decline' }).click();
    await solo.getByRole('button', { name: 'Play next' }).click();
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    await play(solo, ['Column 3']);
    await expect(movesList(solo)).toHaveCount(2);

    await openInvitation(watcher, invitation);
    await join(watcher, 'Dani');
    await watcher.getByRole('button', { name: 'Play next' }).click();
    await expect(watcher.getByText('Waiting for a seat')).toBeVisible();
    await watchComputer(watcher);
    await expect(movesList(watcher)).toHaveCount(2);
    await watcher.reload();
    await watchComputer(watcher);
    const board = 'Four in a Row board';
    await expect(watcher.getByRole('group', { name: board }).getByRole('button', { disabled: true })).toHaveCount(7);
    expect(await readBoard(watcher, board, 7)).toEqual(await readBoard(solo, board, 7));
    await play(solo, ['Column 5']);
    await expect(movesList(watcher)).toHaveCount(4);
    await expect(watcher.getByText('Waiting for a seat')).toBeVisible();
    await play(host, ['Column 1']);
    await play(guest, ['Column 4']);
    await expect(movesList(host)).toHaveText(['1', '4']);
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(4);
    await Promise.all([guest.close(), solo.close(), watcher.close()]);
});

test('a Battleship computer deploys and answers shots while the watcher sees only public waters', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const guest = await browser.newPage();
    const solo = await browser.newPage();
    const watcher = await browser.newPage();
    await createGameNight(host, 'mixed', 'battleship');
    const invitation = await fillHumanTable(host, guest, solo);
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    await openInvitation(watcher, invitation);
    await join(watcher, 'Dani');
    await watchComputer(watcher);
    await expect(watcher.getByText('Deploying fleets')).toBeVisible();
    await deployFleet(solo);
    await expect(movesList(watcher)).toHaveText(['Navy deployed', 'Gold deployed']);
    await solo.getByRole('button', { name: 'Fire A1', exact: true }).click();
    await expect(movesList(watcher)).toHaveCount(4);
    await expect(watcher.getByRole('button', { name: /Deploy|Shuffle|Fire |Your fleet/ })).toHaveCount(0);
    await expect(watcher.getByRole('group', { name: 'Navy shots' }).getByRole('button', { disabled: true }))
        .toHaveCount(100);
    await Promise.all([guest.close(), solo.close(), watcher.close()]);
});

async function claimSeat(page: Page, game: string, table: number) {
    await page.getByRole('button', { name: 'Play ' + game, exact: true }).click();
    await expect(page.getByText('Your seat is ready at Table ' + table + ' · ' + game)).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

async function choose(page: Page, game: string, table: number) {
    await claimSeat(page, game, table);
    await expect(page.getByRole('region', { name: game + ' round' })).toBeVisible();
}

async function openHostForm(page: Page) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Alex');
}

async function startTwoTables(page: Page, firstGame: NightGame, secondGame: NightGame | 'hearts') {
    await openHostForm(page);
    await page.getByRole('combobox', { name: 'Game', exact: true }).selectOption(firstGame);
    await page.getByLabel('Two tables').check();
    await page.getByLabel('Game at Table 2').selectOption(secondGame);
    await page.getByRole('button', { name: /^Create/ }).click();
}

// The queue, reconnect and TV scenarios below already seat both players for these five titles.
const remainingGames = eventGames.filter(([game]) =>
    !['checkers', 'hex', 'battleship', 'black-hole', 'mist-patrol'].includes(game)
);

for (let index = 0; index < remainingGames.length; index += 2) {
    const [firstGame, first] = remainingGames[index];
    const [secondGame, second] = remainingGames[(index + 1) % remainingGames.length];
    test(first + ' and ' + second + ' admit the same human pair without clocks', async ({ page: host, browser }) => {
        test.setTimeout(90000);
        await startTwoTables(host, firstGame, secondGame);
        const invitation = await copyInvitation(host);
        const guest = await browser.newPage();
        try {
            await openInvitation(guest, invitation);
            await join(guest, 'Bea');
            await expectVisitor(guest, first);

            for (const [title, table] of [[first, 1], [second, 2]] as const) {
                await choose(host, title, table);
                await expect(host.getByText('Waiting for opponent')).toBeVisible();
                await choose(guest, title, table);
                const court = host.getByRole('region', { name: 'Table ' + table, exact: true });
                await expect(court.getByText('2 of 2 seats taken')).toBeVisible();
                await expect(court).not.toContainText(/computer/i);
                const turns = [];
                for (const player of [host, guest]) {
                    const round = player.getByRole('region', { name: title + ' round', exact: true });
                    const turn = round.getByText(/^(Your turn|Opponent’s turn)$/);
                    await expect(turn).toBeVisible();
                    turns.push(await turn.innerText());
                    await expect(round.getByRole('timer', { name: 'Turn clock' })).toHaveCount(0);
                }
                expect(turns.sort()).toEqual(['Opponent’s turn', 'Your turn']);
                if (table === 1) {
                    await releaseTable(court);
                }
            }
        }
        finally {
            await guest.close();
        }
    });
}

test('a Checkers host can take a seat at the second table and open Hearts', async ({ page }) => {
    test.setTimeout(90000);
    await startTwoTables(page, 'checkers', 'hearts');
    await claimSeat(page, 'Hearts', 2);
    await expect(page.getByRole('button', { name: 'Open Hearts' })).toBeEnabled();
});

test('Four in a Row scores a win separately from the fixed Hearts table', async ({ page: host, browser }) => {
    test.setTimeout(90000);
    await startTwoTables(host, 'four-in-a-row', 'hearts');
    const guest = await browser.newPage();
    try {
        await openInvitation(guest, await copyInvitation(host));
        await expect(guest.getByText('Join the Four in a Row + Hearts evening started by Alex.')).toBeVisible();
        await join(guest, 'Bea');
        await expectVisitor(guest, 'Four in a Row');
        await choose(host, 'Four in a Row', 1);
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await choose(guest, 'Four in a Row', 1);
        for (const [index, column] of [1, 5, 2, 5, 3, 5, 4].entries()) {
            await play(index % 2 ? guest : host, ['Column ' + column]);
        }
        await expect(host.getByText('You won')).toBeVisible();
        await host.getByRole('button', { name: 'Evening standings' }).click();
        const human = host.getByRole('table', { name: 'Human games' });
        await expect(human.getByRole('cell')).toHaveText(['1', '0', '0', '0', '0', '1']);
        await expect(host.getByText(/Evening points/)).toHaveCount(0);

        const first = host.getByRole('region', { name: 'Table 1', exact: true });
        await first.getByRole('button', { name: 'Release table' }).click();
        await expect(first.getByLabel('Next game')).toHaveCount(0);
        await first.getByRole('button', { name: 'Confirm release' }).click();
        await expect(first.getByText('0 of 2 seats taken')).toBeVisible();
        await expect(first.getByRole('button', { name: 'Change game' })).toHaveCount(0);
        await claimSeat(host, 'Hearts', 2);
        await expect(host.getByRole('button', { name: 'Open Hearts' })).toBeEnabled();
        await expect(human.getByRole('row')).toHaveCount(3);
    }
    finally {
        await guest.close();
    }
});

test('the Battleship queue follows its game to the other table after release', async ({ page: host, browser }) => {
    test.setTimeout(120000);
    await startTwoTables(host, 'checkers', 'battleship');
    const invitation = await copyInvitation(host);
    const navy = await browser.newPage();
    const gold = await browser.newPage();
    try {
        await admit(navy, invitation, 'Bea');
        await admit(gold, invitation, 'Cam');
        await choose(navy, 'Battleship', 2);
        await expect(navy.getByText('Waiting for opponent')).toBeVisible();
        await choose(gold, 'Battleship', 2);
        await deployFleet(navy);
        await deployFleet(gold);
        await navy.getByRole('button', { name: 'Fire A1', exact: true }).click();
        await expect(gold.getByText('Your turn')).toBeVisible();
        await expect(gold.getByRole('timer', { name: 'Turn clock' })).toBeHidden();

        await host.getByRole('button', { name: 'Play Battleship' }).click();
        const waiting = host.getByText('Waiting for a seat · Battleship');
        await expect(waiting).toBeVisible();
        const second = host.getByRole('region', { name: 'Table 2', exact: true });
        await second.getByRole('button', { name: 'Release table' }).click();
        await second.getByLabel('Next game').selectOption('checkers');
        await second.getByRole('button', { name: 'Confirm release' }).click();
        await expect(second.getByText('Table 2 · Checkers')).toBeVisible();
        await expect(navy.getByRole('region', { name: 'Battleship round' })).toBeHidden();
        await expect(waiting).toBeVisible();

        const first = host.getByRole('region', { name: 'Table 1', exact: true });
        await first.getByRole('button', { name: 'Change game' }).click();
        await first.getByLabel('Next game').selectOption('battleship');
        await first.getByRole('button', { name: 'Confirm change' }).click();
        await expect(host.getByText('Your seat is ready at Table 1 · Battleship')).toBeVisible();
        await host.getByRole('button', { name: 'Take seat' }).click();
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await choose(gold, 'Battleship', 1);
        await expect(host.getByRole('button', { name: 'Deploy fleet' })).toBeEnabled();
        await expect(host.getByText('No moves yet')).toBeVisible();
    }
    finally {
        await Promise.all([navy.close(), gold.close()]);
    }
});

test('Hex fills before Checkers, both reconnect and only a released table changes games', async ({ page, browser }) => {
    test.setTimeout(300000);
    await startTwoTables(page, 'checkers', 'hex');
    const link = await copyInvitation(page);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage();
    await admit(bea, link, 'Bea');
    await admit(cam, link, 'Cam');
    await admit(dani, link, 'Dani');
    await choose(bea, 'Hex', 2);
    await expect(bea.getByText('Waiting for opponent')).toBeVisible();
    await choose(cam, 'Hex', 2);
    await expect(cam.getByText('Opponent’s turn')).toBeVisible();
    const waiting = await browser.newPage();
    await admit(waiting, link, 'Eli');
    await waiting.getByRole('button', { name: 'Play Hex' }).click();
    await expect(waiting.getByText('Waiting for a seat · Hex')).toBeVisible();
    await choose(page, 'Checkers', 1);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await choose(dani, 'Checkers', 1);
    await expect(dani.getByText('Opponent’s turn')).toBeVisible();
    await play(bea, ['A1']);
    await play(page, ['c3', 'd4']);
    for (const [player, game] of [[cam, 'Hex'], [dani, 'Checkers']] as const) {
        await expect(player.getByText('Your turn')).toBeVisible();
        await player.reload();
        await expect(player.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible({ timeout: 45000 });
        await player.getByRole('button', { name: 'Resume seat' }).click();
        await expect(player.getByRole('region', { name: game + ' round' })).toBeVisible();
        await expect(player.getByText('Your turn')).toBeVisible();
    }
    await play(cam, ['K1']);
    const second = page.getByRole('region', { name: 'Table 2' });
    await second.getByRole('button', { name: 'Release table' }).click();
    await second.getByLabel('Next game').selectOption('checkers');
    await second.getByRole('button', { name: 'Confirm release' }).click();
    await expect(second.getByText('Table 2 · Checkers')).toBeVisible();
    await expect(bea.getByRole('group', { name: 'Hex board' })).toBeHidden();
    await expect(waiting.getByText('Waiting for a seat · Hex')).toBeVisible();
    await expect(waiting.getByRole('button', { name: 'Change game' })).toHaveCount(0);
    await second.getByRole('button', { name: 'Change game' }).click();
    await second.getByLabel('Next game').selectOption('hex');
    await second.getByRole('button', { name: 'Confirm change' }).click();
    await expect(waiting.getByText('Your seat is ready at Table 2 · Hex')).toBeVisible();
    await waiting.close();
    await play(dani, ['f6', 'e5']);
    await expect(page.getByText('Your turn')).toBeVisible();
    await Promise.all([bea.close(), cam.close(), dani.close()]);
});

test('a mixed night keeps the game queue and restores clock choices only for a single game', async ({ page }) => {
    await openHostForm(page);
    await page.getByRole('combobox', { name: 'Game', exact: true }).selectOption('festival-faces');
    const clock = page.getByLabel('30 seconds per turn');
    await clock.check();
    const two = page.getByLabel('Two tables');
    await two.check();
    const other = page.getByLabel('Game at Table 2');
    await other.selectOption('ridge-lines');
    await expect(clock).toHaveCount(0);
    await two.uncheck();
    await expect(clock).not.toBeChecked();
    await two.check();
    await expect(other).toHaveValue('');
    await other.selectOption('ridge-lines');
    await page.getByRole('button', { name: /^Create/ }).click();
    await choose(page, 'Ridge Lines', 2);
    const first = page.getByRole('region', { name: 'Table 1', exact: true });
    await first.getByRole('button', { name: 'Change game' }).click();
    const next = first.getByLabel('Next game');
    await expect(next.locator('option')).toHaveText(['Festival Faces', 'Ridge Lines']);
    await next.selectOption('ridge-lines');
    await first.getByRole('button', { name: 'Confirm change' }).click();
    await expect(first.getByText('Table 1 · Ridge Lines')).toBeVisible();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
});

test('every Table game offers untimed human play with another Table game or Hearts', async ({ page }) => {
    test.setTimeout(90000);
    await openHostForm(page);
    await page.getByLabel('Two tables').check();
    const first = page.getByRole('combobox', { name: 'Game', exact: true });
    const second = page.getByLabel('Game at Table 2');
    const clock = page.getByLabel(/30 seconds per (turn|shot)/);
    const computer = page.getByLabel('Computer at Table 2');
    for (const [index, [game]] of eventGames.entries()) {
        await first.selectOption(game);
        await expect(second).toHaveValue('');
        await clock.check();
        await computer.check();
        await second.selectOption(eventGames[(index + 1) % eventGames.length][0]);
        await expect(clock).toHaveCount(0);
        await expect(computer).toHaveCount(0);
        await second.selectOption('hearts');
        await expect(page.getByLabel('Two tables · up to six playing at once')).toBeChecked();
        await expect(clock).toHaveCount(0);
        await expect(computer).toHaveCount(0);
    }
});

test('Black Hole continues as Mist Patrol players reconnect and their table rotates back to the queue', async ({ page: host, browser }) => {
    test.setTimeout(240000);
    await startTwoTables(host, 'black-hole', 'mist-patrol');
    const invitation = await copyInvitation(host);
    const tv = await browser.newPage();
    await pairDisplay(tv, host);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage();
    const eli = await browser.newPage();
    for (const [player, name] of [[bea, 'Bea'], [cam, 'Cam'], [dani, 'Dani'], [eli, 'Eli']] as const) {
        await openInvitation(player, invitation);
        await expect(player.getByText('Join the Black Hole + Mist Patrol evening started by Alex.', { exact: true }))
            .toBeVisible();
        await join(player, name);
        await expectVisitor(player, 'Black Hole');
    }

    await choose(bea, 'Mist Patrol', 2);
    await expect(bea.getByText('Waiting for opponent')).toBeVisible();
    await choose(cam, 'Mist Patrol', 2);
    await host.getByRole('button', { name: 'Play Mist Patrol' }).click();
    const waiting = host.getByText('Waiting for a seat · Mist Patrol');
    await expect(waiting).toBeVisible();
    const second = host.getByRole('region', { name: 'Table 2', exact: true });
    await second.getByRole('button', { name: 'Watch' }).click();
    await choose(dani, 'Black Hole', 1);
    await expect(dani.getByText('Waiting for opponent')).toBeVisible();
    await choose(eli, 'Black Hole', 1);
    await dani.getByRole('button', { name: 'A1 empty available' }).click();
    await bea.getByRole('button', { name: 'Deploy patrol' }).click();
    await cam.getByRole('button', { name: 'Change formation' }).click();
    await cam.getByRole('button', { name: 'Deploy patrol' }).click();
    await expect(movesList(bea)).toHaveText(['Red deployed', 'Blue deployed']);

    for (const spectator of [host, tv]) {
        const board = spectator.getByRole('group', { name: 'Mist Patrol board' });
        await expect(board.getByRole('button', { name: /Red hidden/, disabled: true })).toHaveCount(3);
        await expect(board.getByRole('button', { name: /Blue hidden/, disabled: true })).toHaveCount(3);
    }
    await expect(tv.getByRole('button', { name: /A1 Red 1/ })).toBeDisabled();
    await expect(host.getByRole('timer', { name: 'Turn clock' })).toHaveCount(0);
    await expect(tv.getByText(/\d+s to move/)).toHaveCount(0);

    for (const player of [bea, cam, eli]) {
        await player.reload();
        await player.getByRole('button', { name: 'Resume seat' }).click({ timeout: 45000 });
    }
    await expect(bea.getByRole('button', { name: /B1 Red Reed/ })).toBeVisible();
    await expect(bea.getByRole('button', { name: /Blue hidden/ })).toHaveCount(3);
    await expect(cam.getByRole('button', { name: /B5 Blue Tide/ })).toBeVisible();
    await expect(cam.getByRole('button', { name: /Red hidden/ })).toHaveCount(3);
    await bea.getByRole('button', { name: /A1 Red Lark/ }).click();
    await bea.getByRole('button', { name: /A2.*Step/ }).click();
    await expect(cam.getByText('Your turn')).toBeVisible();
    await expect(tv.getByRole('button', { name: /A2 Red hidden/ })).toBeDisabled();

    await second.getByRole('button', { name: 'Release table' }).click();
    await second.getByLabel('Next game').selectOption('black-hole');
    await second.getByRole('button', { name: 'Confirm release' }).click();
    await expect(second.getByText('Table 2 · Black Hole')).toBeVisible();
    await expect(tv.getByRole('group', { name: 'Mist Patrol board' })).toBeHidden();
    await host.reload();
    await expect(waiting).toBeVisible({ timeout: 45000 });
    await second.getByRole('button', { name: 'Change game' }).click();
    const next = second.getByLabel('Next game');
    await expect(next.locator('option')).toHaveText(['Black Hole', 'Mist Patrol']);
    await next.selectOption('mist-patrol');
    await second.getByRole('button', { name: 'Confirm change' }).click();
    await expect(host.getByText('Your seat is ready at Table 2 · Mist Patrol')).toBeVisible();
    await host.getByRole('button', { name: 'Take seat' }).click();
    await choose(cam, 'Mist Patrol', 2);
    await expect(host.getByRole('button', { name: 'Deploy patrol' })).toBeEnabled();
    await eli.getByRole('button', { name: 'B1 empty available' }).click();
    await expect(dani.getByText('Your turn')).toBeVisible();
    await expect(tv.getByRole('button', { name: /B1 Blue 1/ })).toBeDisabled();
    await Promise.all([bea, cam, dani, eli, tv].map((page) => page.close()));
});

for (const { game, title, moves } of chessRounds) {
    test(
        title + ' expires an unfinished move and scores the computer table separately',
        async ({ page: host, browser }) => {
            test.setTimeout(120000);
            const guest = await browser.newPage();
            const solo = await browser.newPage();
            try {
                await createGameNight(host, 'timed-mixed', game);
                await fillHumanTable(host, guest, solo);
                if (game === 'chess') {
                    await playToPromotion(host, guest);
                    await openPromotionChoices(host);
                }
                else if (game === 'shogi') {
                    for (const { move, seat } of moves.slice(0, 2)) {
                        await playRoundMove(seat === 1 ? host : guest, { game, move }, 'online');
                    }
                    await play(host, ['8h', '2b']);
                    await expect(host.getByRole('button', { name: 'Promote', exact: true })).toBeVisible();
                }
                else {
                    await play(host, ['b2']);
                    await expect(host.getByRole('button', { name: 'b7 Black cannon' })).toBeDisabled();
                    await expect(host.getByRole('button', { name: 'b9 Black horse available' })).toBeEnabled();
                }
                const committed = game === 'chess' ? 8 : game === 'shogi' ? 2 : 0;
                await expect(movesList(guest)).toHaveCount(committed);
                await expect(guest.getByText('Opponent’s turn')).toBeVisible();

                await solo.getByRole('button', { name: 'Play against computer' }).click();
                await playRoundMove(solo, { game, move: moves[0].move }, 'online');
                await expect(movesList(solo)).toHaveText([moves[0].move, /.+/]);
                for (const player of [host, solo]) {
                    const round = player.getByRole('region', { name: title + ' round' });
                    await expect(round.getByText('Time expired')).toBeVisible({ timeout: 40000 });
                    await expect(round.getByText('You lost')).toBeVisible();
                    await expect(round.getByRole('button', { name: /Promote| available$/ })).toHaveCount(0);
                }
                await expect(movesList(host)).toHaveCount(committed);
                await expect(guest.getByText('You won')).toBeVisible();
                await solo.getByRole('button', { name: 'Back to lobby' }).click();
                await solo.getByRole('button', { name: 'Evening standings' }).click();
                const computer = solo.getByRole('table', { name: 'Computer games' });
                await expect(computer.getByRole('cell')).toHaveText(['0', '0', '1']);
                const human = solo.getByRole('table', { name: 'Human games' });
                await expect(human.getByRole('cell')).toHaveText(['1', '0', '0', '0', '0', '1']);
            }
            finally {
                await Promise.all([guest.close(), solo.close()]);
            }
        }
    );
}
