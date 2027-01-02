import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { raceGames } from '../../../fixtures/event-games.ts';
import { oceanWin } from '../../../fixtures/race-finishes.ts';
import { createGameNight } from '../../game-night/guest-lobby.ts';
import {
    moveMarble,
    playDiceTurn,
    readOpeningRoll,
    readRoll
} from '../../game-night/race-turns.ts';
import { movesList } from '../../game-night/won-rounds.ts';
import { expectTextContrast } from '../expect-text-contrast.ts';
import { startStationFinal } from '../knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const colours = {
    ludo: ['Ruby', 'Gold'],
    'chinese-checkers': ['Coral', 'Ocean'],
    backgammon: ['Ivory', 'Onyx']
};

interface DiceRace {
    readonly tablet: Page;
    readonly game: 'ludo' | 'backgammon';
    readonly host: Page;
    readonly tv: Page;
}

for (const [game, title] of raceGames) {
    test(title + ' station recovers the turn and broadcasts the winning board', async ({ page: host, browser }) => {
        test.setTimeout(300000);
        await createGameNight(host, 1, game);
        const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        const tablet = await browser.newPage();
        try {
            await startStationFinal(host, tablet, tv);
            for (const viewer of [host, tv]) {
                const board = viewer.getByRole('group', { name: title + ' board' });
                await expect(board).toBeVisible();
                await expect(board.getByRole('button', { disabled: false })).toHaveCount(0);
                if (game === 'ludo') {
                    await expectTextContrast(board.getByText(/Ruby rolled/));
                }
                if (game === 'backgammon') {
                    await expectTextContrast(board.getByRole('button', { name: 'Bear off Ivory, 0' }));
                }
            }

            const seat = game === 'chinese-checkers'
                ? await finishChineseCheckers(tablet)
                : await finishDiceRace({ tablet, game, host, tv });
            const winner = colours[game][seat - 1];
            const champion = seat === 1 ? 'Ari' : 'Bo';
            await expect(host.getByText('Champion · ' + champion, { exact: true })).toBeVisible();
            await expect(tv.getByText('Champion · Player ' + seat, { exact: true })).toBeInViewport();
            for (const page of [tablet, host, tv]) {
                await expect(page.getByText(winner + ' won', { exact: true })).toBeVisible();
                const board = page.getByRole('group', { name: title + ' board' });
                await expect(board.getByRole('button', { disabled: false })).toHaveCount(0);
                if (game === 'ludo') {
                    await expect(board.getByRole('img', { name: winner + ' 1, 2, 3, 4' })).toBeVisible();
                }
                else if (game === 'backgammon') {
                    await expect(board.getByRole('button', { name: 'Bear off ' + winner + ', 15' })).toBeDisabled();
                }
                else {
                    await expect(board.getByRole('button', { name: 'Ocean O3' })).toBeDisabled();
                }
            }
        }
        finally {
            await Promise.all([tablet.close(), tv.close()]);
        }
    });
}

async function finishChineseCheckers(tablet: Page) {
    await expectTextContrast(tablet.getByText('Choose a marble'));
    const moves = movesList(tablet);
    for (const [index, turn] of oceanWin.entries()) {
        await moveMarble(tablet, turn);
        await expect(moves).toHaveCount(index + 1);
        if (index === 2) {
            await tablet.reload();
            await expect(moves.last()).toHaveText('Coral · P1 → L4');
        }
    }
    await expect(moves.last()).toHaveText('Ocean · M7 → O3');
    return 2;
}

async function finishDiceRace({ tablet, game, host, tv }: DiceRace) {
    const moves = movesList(tablet);
    const opening = await readOpeningRoll(tablet);
    for (const viewer of [host, tv]) {
        await expect(viewer.getByRole('img', { name: opening.label })).toBeVisible();
    }
    if (game === 'backgammon') {
        await expectTextContrast(tablet.getByText('Choose a checker'));
    }
    for (let ply = 1; ply <= 900; ply++) {
        await playDiceTurn(tablet, game);
        await expect(moves).toHaveCount(ply);
        // Keep the host in step with the station even when a single key completes a turn.
        if (ply % 6 === 0) {
            await expect(movesList(host)).toHaveCount(ply);
        }
        if (ply === 1) {
            await expect(moves.first()).toContainText(opening.historyPrefix);
            const pending = await readRoll(tablet);
            await tablet.reload();
            await expect(tablet.getByRole('img', { name: pending })).toBeVisible();
            await expect(moves).toHaveCount(1);
        }
        if (await tablet.getByText(/^(Ruby|Gold|Ivory|Onyx) won$/).isVisible()) {
            if (game === 'ludo') {
                await expect(moves.last()).toHaveText(/^(Ruby|Gold) [1-6] · Pawn [1-4] home$/);
                return (await moves.last().innerText()).startsWith('Ruby') ? 1 : 2;
            }
            return await tablet.getByRole('button', { name: 'Bear off Ivory, 15' }).isVisible() ? 1 : 2;
        }
    }
    throw new Error('Race did not finish');
}
