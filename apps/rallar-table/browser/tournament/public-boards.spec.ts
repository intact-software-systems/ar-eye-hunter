import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { wonReversiGame } from '../../tests/reversi/won-reversi-game.ts';
import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import {
    expectPublicFinish,
    movesList,
    publicBoardRounds,
    toMoveButtons
} from '../game-night/won-rounds.ts';
import { clickSquare } from '../players.ts';
import { expectTextContrast } from './expect-text-contrast.ts';
import {
    addPlayers,
    connectTablet,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const games = [
    { game: 'hex', title: 'Hex', cells: 121, winner: 'Blue', winnerSeat: 2 },
    { game: 'reversi', title: 'Reversi', cells: 64, winner: 'Black', winnerSeat: 1 },
    ...publicBoardRounds
] as const;

const openingLabels = {
    hex: 'Red ↕ Top to bottom',
    reversi: 'Black 2 · White 2',
    'nine-mens-morris': 'In hand',
    mancala: 'Teal 0 · Amber 0',
    hnefatafl: 'Attackers 24 · Defenders 12 + king'
};

for (const round of games) {
    const { game, title, cells, winner, winnerSeat } = round;
    const champion = winnerSeat === 1 ? 'Ari' : 'Bo';
    test(
        title + ' awards the station winner and shows a read-only finish on every screen',
        async ({ page: host, browser }) => {
            test.setTimeout(180000);
            await createGameNight(host, 1, game);
            const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
            const tablet = await browser.newPage();
            try {
                await pairDisplay(tv, host);
                await host.getByRole('button', { name: 'Tournament Night' }).click();
                await host.getByRole('button', { name: 'Open registration' }).click();
                await host.getByLabel('Tournament format').selectOption('winner-stays');
                await addPlayers(host, ['Ari', 'Bo']);
                await connectTablet(host, tablet);
                await host.getByRole('button', { name: 'Lock draw' }).click();
                await host.getByLabel('TV view').selectOption('1');
                await host.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
                await readyTablet(tablet);
                for (const screen of [tablet, host, tv]) {
                    await expectTextContrast(screen.getByText(openingLabels[game], { exact: true }));
                }

                if (round.game === 'hex') {
                    await finishHexAfterSwap(tablet, host, tv);
                }
                else if (round.game === 'reversi') {
                    await finishReversiAfterPass(tablet, host, tv);
                }
                else {
                    for (const screen of [host, tv]) {
                        const board = screen.getByRole('group', { name: title + ' board' });
                        await expect(board.getByRole('button', { disabled: true })).toHaveCount(cells);
                        await expect(screen.getByText(/Your store|Choose a pit|Place a stone/)).toBeHidden();
                    }
                    await finishAtStation(tablet, round);
                }

                await expect(host.getByText('Champion · ' + champion, { exact: true })).toBeVisible();
                await expect(tv.getByText('Champion · Player ' + winnerSeat, { exact: true })).toBeInViewport();
                for (const screen of [tablet, host, tv]) {
                    await expect(screen.getByText(winner + ' won', { exact: true })).toBeVisible();
                    const board = screen.getByRole('group', { name: title + ' board' });
                    await expect(board.getByRole('button', { disabled: true })).toHaveCount(cells);
                    if (game === 'hex' || game === 'reversi') {
                        const finish = game === 'hex'
                            ? 'Winning chain · A4 → B4 → C4 → D4 → E4 → F4 → G4 → H4 → I4 → J4 → K4'
                            : 'Black 20 · White 0';
                        await expect(screen.getByText(finish, { exact: true })).toBeVisible();
                    }
                    else {
                        await expectPublicFinish(screen, game);
                    }
                }
            }
            finally {
                await Promise.all([tablet.close(), tv.close()]);
            }
        }
    );
}

async function finishAtStation(tablet: Page, { game, moves, reloadAfter }: typeof publicBoardRounds[number]) {
    const history = movesList(tablet);
    for (const [index, { move, seat }] of moves.entries()) {
        await expect(tablet.getByText('to move · Seat ' + seat)).toBeVisible();
        for (const square of toMoveButtons(game, move)) {
            await clickSquare(tablet, square);
        }
        await expect(history).toHaveCount(index + 1);
        if (index + 1 === reloadAfter) {
            await tablet.reload();
            await expect(history.last()).toHaveText(move);
        }
    }
    await expect(history).toHaveText(moves.map(({ move }) => move));
}

async function finishHexAfterSwap(tablet: Page, host: Page, tv: Page) {
    await clickSquare(tablet, 'D6');
    await expect(tablet.getByText('to move · Seat 2')).toBeVisible();
    for (const screen of [host, tv]) {
        await expect(screen.getByRole('button', { name: 'D6 Red' })).toBeVisible();
        await expect(screen.getByRole('button', { name: 'Swap opening' })).toHaveCount(0);
        await expect(screen.getByRole('button', { name: 'F4 empty' })).toBeDisabled();
    }
    await tablet.getByRole('button', { name: 'Swap opening' }).click();
    await expect(tablet.getByText('Swap D6 → F4', { exact: true })).toBeVisible();
    await tablet.reload();
    await expect(tablet.getByRole('button', { name: 'F4 Blue' })).toBeDisabled();
    await expect(tablet.getByRole('button', { name: 'D6 empty available' })).toBeEnabled();

    const moves = 'A1 A4 B1 B4 C1 C4 D1 D4 E1 E4 F1 G4 G1 H4 H1 I4 I1 J4 J1 K4';
    for (const [index, cell] of moves.split(' ').entries()) {
        await expect(tablet.getByText('to move · Seat ' + (index % 2 + 1))).toBeVisible();
        await clickSquare(tablet, cell);
    }
}

async function finishReversiAfterPass(tablet: Page, host: Page, tv: Page) {
    for (const { square, seat } of wonReversiGame) {
        await expect(tablet.getByText('to move · Seat ' + seat)).toBeVisible();
        await clickSquare(tablet, square);
        if (square === 'c6') {
            await expect(tablet.getByText(/White passes/)).toBeVisible();
            await tablet.reload();
            for (const screen of [tablet, host, tv]) {
                await expect(screen.getByText(/White passes/)).toBeVisible();
            }
            for (const screen of [host, tv]) {
                await expect(screen.getByRole('button', { name: 'h4 empty' })).toBeDisabled();
            }
            await expect(tablet.getByRole('button', { name: 'h4 empty available' })).toBeEnabled();
        }
    }
}
