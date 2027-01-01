import { expect, type Page } from '@playwright/test';

const open = (page: Page) => page.getByRole('button', { name: 'Open Trivia' });
const start = (page: Page) => page.getByRole('button', { name: 'Start game' });
const origin = 'http://127.0.0.1:5581';

export async function seatFriends(players: readonly Page[], tv: Page) {
    const [first] = players;
    for (const [index, player] of players.entries()) {
        await player.getByRole('button', { name: 'Play Trivia' }).click();
        if (index === 5) {
            await player.getByRole('button', { name: 'Decline' }).click();
            await expect(open(first)).toBeDisabled();
            await player.getByRole('button', { name: 'Play Trivia' }).click();
            await expect(player.getByRole('button', { name: 'Take seat' })).toBeEnabled();
            await expect(open(first)).toBeDisabled();
        }
        await player.getByRole('button', { name: 'Take seat' }).click();
        await expect(open(player)).toBeVisible();
    }
    await expect(tv.getByText('6 of 6 seats taken')).toBeVisible();
    await expect(open(first)).toBeEnabled();
    await first.route('**/event/launch/issue', async (route) => {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(200);
        await route.abort();
    }, { times: 1 });
    await open(first).click();
    await expect(first.getByText(/Could not open Party/)).toBeVisible();
    for (const [index, player] of players.entries()) {
        if (index === 5) {
            await expect(start(first)).toBeDisabled();
        }
        const [redemption] = await Promise.all([
            player.waitForResponse('**/event/launch/redeem'),
            open(player).click()
        ]);
        expect(redemption.status()).toBe(200);
        await expect(player.getByText('Game Night · All six players must join')).toBeVisible();
        expect(new URL(player.url()).origin).toBe(origin);
        expect(new URL(player.url()).hash === '').toBe(true);
        await expect(player.getByText(/Invite players|Arena audience/)).toHaveCount(0);
    }
    await start(first).click();
    await expect(first.getByText('Question 1 of 5')).toBeVisible();
}

export async function playReunion(players: readonly Page[], tv: Page, totals: Map<Page, number>) {
    await seatFriends(players, tv);
    const [first, peer] = players;
    const oldRoom = first.url();
    await first.getByRole('radio', { name: 'B Octopus' }).click();
    await first.getByText('Confirm answer').click();
    await expect(first.getByText('Answer received · B Octopus', { exact: true })).toBeVisible();
    await first.reload();
    // The server can close the question while the player reloads.
    const savedAnswer = /^(Answer received|Your answer) · B Octopus$/;
    await expect(first.getByText(savedAnswer)).toBeVisible();
    await expect(peer.getByText(/^(Answer received|Your answer) ·/)).toHaveCount(0);
    for (let question = 1; question <= 5; question++) {
        await expect(first.getByText('Question ' + question + ' of 5')).toBeVisible();
        await expect(first.getByRole('heading', { name: 'Standings' })).toBeVisible();
        await expect(tv.getByText(/Octopus|Question |Answer received|Standings/)).toHaveCount(0);
        if (question < 5) {
            await first.getByText('Next question').click();
        }
    }
    for (const player of players) {
        await expect(player.getByRole('list', { name: 'Standings' }).getByRole('listitem')).toHaveCount(6);
        await expect(player.getByText('Play again')).toHaveCount(0);
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByText('6 of 6 seats taken')).toBeVisible();
        expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5481');
        totals.set(player, totals.get(player)! + (player === first ? 5 : 4));
    }
    const replayed = Promise.withResolvers<number>();
    await first.route('**/event/launch/collect', async (route) => {
        const original = await route.fetch();
        expect(original.status()).toBe(200);
        const replay = await route.fetch();
        replayed.resolve(replay.status());
        await route.abort();
    }, { times: 1 });
    await first.getByRole('button', { name: 'Collect Trivia result' }).click();
    expect(await replayed.promise).toBe(200);
    await expect(first.getByText('Trivia result accepted')).toBeVisible();
    await expect(tv.getByText('Result confirmed')).toHaveCount(1);
    await first.getByRole('button', { name: 'Release Trivia' }).click();
    await expect(tv.locator('[data-game=trivia]').getByText('0 of 6 seats taken')).toBeVisible();
    await first.goto(oldRoom);
    await expect(first.getByRole('alert')).toContainText('Could not enter');
    await expect(first.getByText(/Question |Standings/)).toHaveCount(0);
    await first.goBack();
    await expect(first.getByRole('region', { name: 'Table 3' }).getByText('0 of 6 seats taken')).toBeVisible();
}
