import { expect, test, type Page } from '@playwright/test';

import { dealAndCheck, playTrick, selectPass } from '../../../apps/rallar-cards/browser/hand.ts';
import { finishUninterruptedHand } from '../../../apps/rallar-cards/browser/recovery.ts';
import { host, join, playCheckers, takeSeat } from '../../../apps/rallar-game-night/browser/evening.ts';

test('both game routes require guest authorization on the shared API', async ({ request }) => {
    for (const application of ['rallar-table', 'rallar-cards']) {
        const response = await request.get('/api/games/' + application + '/default/unassigned');
        expect(response.status()).toBe(401);
    }
});

test('six players finish parallel Checkers and Hearts matches and retain both scores', async ({ browser, page }) => {
    await host(page);
    await page.getByText('Invite players').click();
    const invitation = await page.getByLabel('Private link').inputValue();
    const guests: Page[] = [];
    try {
        for (const name of ['Bea', 'Cam', 'Dan', 'Eli', 'Finn']) {
            const guest = await browser.newPage({ viewport: { width: 390, height: 800 } });
            guests.push(guest);
            await join(guest, invitation, name);
        }
        const [opponent, ...players] = guests;
        await takeSeat(page, 'Checkers');
        await takeSeat(opponent, 'Checkers');
        for (const player of players) {
            await takeSeat(player, 'Hearts');
            await player.getByRole('button', { name: 'Open Hearts' }).click();
            await expect(player.getByText(/players connected/)).toBeVisible();
            expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5381');
            expect(new URL(player.url()).hash).toBe('');
        }
        await dealAndCheck(players);
        await Promise.all(players.map(selectPass));
        await Promise.all(players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
        await playTrick(players);
        await players[0].reload();
        await expect(players[0].getByText('Last trick')).toBeVisible();

        const { winner, loser } = await playCheckers(page, opponent);
        await page.getByRole('button', { name: 'Collect Checkers result' }).click();
        await expect(page.getByText('Checkers result accepted')).toBeVisible();
        await expect(page.getByText('4 of 4 seats taken')).toBeVisible();
        await finishUninterruptedHand(players);
        const points = await Promise.all(players.map(returnFromHearts));
        expect(points.toSorted()).toEqual([0, 1, 2, 3]);
        await page.getByRole('button', { name: 'Collect Hearts result' }).click();
        await expect(page.getByText('Hearts result accepted')).toBeVisible();
        await page.getByRole('button', { name: 'Release Hearts' }).click();
        await expect(page.getByText('0 of 4 seats taken')).toBeVisible();
        await page.getByRole('button', { name: 'Release Checkers' }).click();
        await expect(page.getByText('0 of 2 seats taken')).toBeVisible();

        await page.reload();
        await expect(winner.getByText('Evening points · 1')).toBeVisible();
        await expect(loser.getByText('Evening points · 0')).toBeVisible();
        for (const [index, player] of players.entries()) {
            await expect(player.getByText('Evening points · ' + points[index])).toBeVisible();
        }
    }
    finally {
        await Promise.all(guests.map((guest) => guest.close()));
    }
});

async function returnFromHearts(player: Page) {
    await expect(player.getByText(/South wins/)).toBeVisible();
    const seat = await player.getByText(/You are /).innerText();
    // South shoots the moon. The threshold deal finishes at 0, 101, 102 and 103 penalties.
    const points = ['East', 'North', 'West', 'South'].findIndex((name) => seat.endsWith(name));
    await player.getByRole('link', { name: 'Return to Game Night' }).click();
    await expect(player.getByText('4 of 4 seats taken')).toBeVisible();
    expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5481');
    expect(new URL(player.url()).hash).toBe('');
    return points;
}
