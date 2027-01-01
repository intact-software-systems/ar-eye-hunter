import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { playDominoesTurn } from '../../dominoes-turn.ts';
import { takeMatchedSeats } from '../gathering/take-matched-seats.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    takeSeat
} from '../guest-lobby.ts';
import { movesList } from '../won-rounds.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('Dominoes restores a timed hand and scores the computer table separately', async ({ page: host, browser }) => {
    test.setTimeout(120000);
    const guest = await browser.newPage({ viewport: { width: 375, height: 745 } });
    const solo = await browser.newPage();
    try {
        await createGameNight(host, 'timed-mixed', 'dominoes');
        const invitation = await copyInvitation(host);
        for (const [page, name] of [[guest, 'Bea'], [solo, 'Cam']] as const) {
            await openInvitation(page, invitation);
            await join(page, name);
            await expectVisitor(page, 'Dominoes');
        }
        await takeSeat(host);
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(guest);
        const hand = guest.getByRole('group', { name: 'Your hand' });
        await expect(hand.getByRole('button', { disabled: true })).toHaveCount(7);
        await playDominoesTurn(host);
        await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
        const before = await hand.ariaSnapshot();
        await guest.reload();
        await guest.getByRole('button', { name: 'Resume seat' }).click();
        await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
        await expect(guest.getByRole('timer', { name: 'Turn clock' })).toHaveText(/^\d+s to move$/);
        expect(await hand.ariaSnapshot() === before).toBe(true);
        expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

        const table = solo.getByRole('region', { name: 'Table 1', exact: true });
        await table.getByRole('button', { name: 'Watch' }).click();
        const board = solo.getByRole('group', { name: 'Dominoes board' });
        await expect(board.getByRole('img')).toHaveCount(1);
        await expect(board).toContainText(/Ruby · 6.*Ivory · 7.*Stock · 14/);
        await expect(board.getByRole('button', { includeHidden: true })).toHaveCount(0);
        await solo.getByRole('button', { name: 'Back to lobby' }).click();
        await solo.getByRole('button', { name: 'Play next' }).click();
        await solo.getByRole('button', { name: 'Play against computer' }).click();
        const outcome = await finishDominoes([solo]);
        const score = ['You won', 'Draw', 'You lost'].map((label) => label === outcome ? '1' : '0');
        await expect(guest.getByText('Time expired', { exact: true })).toBeVisible({ timeout: 40000 });
        await expect(guest.getByText('You lost')).toBeVisible();
        await expect(host.getByText('You won')).toBeVisible();
        await solo.getByRole('button', { name: 'Back to lobby' }).click();
        await solo.getByRole('button', { name: 'Evening standings' }).click();
        const computer = solo.getByRole('table', { name: 'Computer games' });
        await expect(computer.getByRole('cell')).toHaveText(score);
        const human = solo.getByRole('table', { name: 'Human games' });
        await expect(human.getByRole('cell')).toHaveText(['1', '0', '0', '0', '0', '1']);
    }
    finally {
        await Promise.all([guest.close(), solo.close()]);
    }
});

test('matched Dominoes parties play an untimed round through the same finish', async ({ page, browser }) => {
    test.skip(
        process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false',
        'Requires matching'
    );
    test.setTimeout(120000);
    const other = await browser.newPage();
    try {
        await takeMatchedSeats(page, other, { game: 'dominoes', title: 'Dominoes' });
        await playDominoesTurn(page);
        await expect(movesList(other)).toHaveText([/^Ruby · [0-6]–[0-6] right$/]);
        await expect(other.getByRole('timer', { name: 'Turn clock' })).toHaveCount(0);
        const outcome = await finishDominoes([other, page]);
        const opponent = outcome === 'Draw' ? 'Draw' : outcome === 'You won' ? 'You lost' : 'You won';
        await expect(page.getByText(opponent, { exact: true })).toBeVisible();
        await expect(movesList(page)).toHaveText(await movesList(other).allTextContents());
        await other.getByRole('button', { name: 'Back to lobby' }).click();
        await expectVisitor(other, 'Dominoes');
    }
    finally {
        await other.close();
    }
});

async function finishDominoes(players: readonly [Page] | readonly [Page, Page]) {
    const [first, second] = players;
    const result = first.getByText(/^(You won|You lost|Draw)$/);
    const turn = first.getByText('Your turn', { exact: true });
    const next = second ? turn.or(first.getByText('Opponent’s turn', { exact: true })) : turn;
    for (let action = 0; action < 60; action++) {
        await expect(next.or(result)).toBeVisible();
        if (await result.isVisible()) {
            break;
        }
        const actor = second && !await turn.isVisible() ? second : first;
        const revision = await movesList(first).count();
        await playDominoesTurn(actor);
        for (const player of players) {
            await expect(movesList(player).nth(revision)).toBeAttached();
        }
    }
    await expect(result).toBeVisible();
    await expect(first.getByText('Time expired', { exact: true })).toBeHidden();
    return result.innerText();
}
