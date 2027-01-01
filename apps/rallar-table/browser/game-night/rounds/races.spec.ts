import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { raceGames } from '../../../tests/game-night/event-games.ts';
import { oceanWin } from '../../../tests/tournament/replay/race-finishes.ts';
import { takeMatchedSeats } from '../gathering/take-matched-seats.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    takeSeat
} from '../guest-lobby.ts';
import {
    moveMarble,
    playDiceTurn,
    readOpeningRoll,
    readRoll,
    type RaceGame
} from '../race-turns.ts';
import { movesList } from '../won-rounds.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (const [game, title] of raceGames) {
    test(title + ' restores the timed choice and separates the computer result', async ({ page: host, browser }) => {
        test.setTimeout(240000);
        const guest = await browser.newPage({ viewport: { width: 375, height: 745 } });
        const solo = await browser.newPage();
        try {
            await createGameNight(host, 'timed-mixed', game);
            const invitation = await copyInvitation(host);
            for (const [page, name] of [[guest, 'Bea'], [solo, 'Cam']] as const) {
                await openInvitation(page, invitation);
                await join(page, name);
                await expectVisitor(page, title);
            }
            await takeSeat(host);
            await expect(host.getByText('Waiting for opponent')).toBeVisible();
            await takeSeat(guest);
            await playOpening(host, guest, game);
            const pending = game === 'chinese-checkers' ? undefined : await readRoll(guest);
            const guestToMove = await guest.getByText('Your turn', { exact: true }).isVisible();
            await guest.reload();
            await guest.getByRole('button', { name: 'Resume seat' }).click();
            await expect(guest.getByText(guestToMove ? 'Your turn' : 'Opponent’s turn')).toBeVisible();
            await expect(guest.getByRole('timer', { name: 'Turn clock' })).toHaveText(/^\d+s to move$/);
            await expect(movesList(guest)).toHaveText(await movesList(host).allTextContents());
            if (pending) {
                await expect(guest.getByRole('img', { name: pending })).toBeVisible();
            }
            else {
                await expect(guest.getByRole('button', { name: 'Coral M5' })).toBeDisabled();
            }
            expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

            await solo.getByRole('button', { name: 'Play next' }).click();
            await solo.getByRole('button', { name: 'Play against computer' }).click();
            await finishAgainstComputer(solo, game);
            await expect(guest.getByText('Time expired', { exact: true })).toBeVisible({ timeout: 40000 });
            await expect(guest.getByText(guestToMove ? 'You lost' : 'You won')).toBeVisible();
            await expect(host.getByText(guestToMove ? 'You won' : 'You lost')).toBeVisible();
            const won = await solo.getByText('You won', { exact: true }).isVisible();
            await solo.getByRole('button', { name: 'Back to lobby' }).click();
            await solo.getByRole('button', { name: 'Evening standings' }).click();
            const computer = solo.getByRole('table', { name: 'Computer games' });
            await expect(computer.getByRole('cell')).toHaveText(won ? ['1', '0', '0'] : ['0', '0', '1']);
            const human = solo.getByRole('table', { name: 'Human games' });
            await expect(human.getByRole('cell')).toHaveText(['1', '0', '0', '0', '0', '1']);
        }
        finally {
            await Promise.all([guest.close(), solo.close()]);
        }
    });

    test(title + ' matched parties play an untimed turn and leave without a winner', async ({ page, browser }) => {
        test.skip(
            process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false',
            'Requires matching'
        );
        test.setTimeout(120000);
        const other = await browser.newPage();
        try {
            await takeMatchedSeats(page, other, { game, title });
            await playOpening(page, other, game);
            await expect(other.getByRole('timer', { name: 'Turn clock' })).toBeHidden();
            await other.getByRole('button', { name: 'Leave round' }).click();
            await other.getByRole('button', { name: 'Confirm leave' }).click();
            await expect(page.getByText('Round interrupted · no winner')).toBeVisible();
            await other.getByRole('button', { name: 'Back to lobby' }).click();
            await expectVisitor(other, title);
        }
        finally {
            await other.close();
        }
    });
}

async function playOpening(host: Page, guest: Page, game: RaceGame) {
    if (game === 'chinese-checkers') {
        await moveMarble(host, oceanWin[0]);
        await expect(movesList(guest)).toHaveText(['Coral · N1 → M5']);
        await expect(guest.getByText('Your turn')).toBeVisible();
        return;
    }
    const opening = await readOpeningRoll(host);
    const player = opening.guestStarts ? guest : host;
    await expect(player.getByText('Your turn', { exact: true })).toBeVisible();
    if (game === 'backgammon') {
        const available = player.getByRole('button', { name: / available$/ }).first();
        await available.click();
        await available.click();
        await expect(movesList(player)).toHaveCount(0);
        await player.getByRole('button', { name: 'Reset turn' }).click();
        await expect(player.getByRole('img', { name: opening.label })).toBeVisible();
    }
    await playDiceTurn(player, game);
    for (const page of [host, guest]) {
        await expect(movesList(page).first()).toContainText(opening.historyPrefix);
    }
}

async function finishAgainstComputer(solo: Page, game: RaceGame) {
    const result = solo.getByText(/^You (won|lost)$/);
    const moves = movesList(solo);
    for (let turn = 0; turn < 400; turn++) {
        await expect(solo.getByText('Your turn', { exact: true }).or(result)).toBeVisible();
        if (await result.isVisible()) {
            break;
        }
        const revision = await moves.count();
        if (game === 'chinese-checkers') {
            await solo.getByRole('button', { name: /^Select / }).first().press('Enter');
            await solo.getByRole('button', { name: /^Move to / }).first().press('Enter');
        }
        else {
            await playDiceTurn(solo, game);
        }
        await expect(moves.nth(revision)).toBeAttached();
    }
    await expect(result).toBeVisible();
    await expect(solo.getByText('Time expired', { exact: true })).toBeHidden();
}
