import { expect, test } from '@playwright/test';

test('four guest phones exchange privately and reload the same hand', async ({ browser, page }) => {
    test.setTimeout(180000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Hearts' }).click();
    await page.getByText('Invite players').click();
    const link = await page.getByLabel('Private link').inputValue();
    await page.getByText('Invite one watcher').click();
    const watchLink = await page.getByLabel('Watch link').inputValue();
    const watcher = await browser.newPage();
    const guests = await Promise.all([1, 2, 3].map(() => browser.newPage({ viewport: { width: 390, height: 800 } })));
    try {
        for (const guest of guests) {
            await guest.goto(link);
            await guest.getByRole('button', { name: 'Join game' }).click();
            await expect(guest.getByText(/players connected/)).toBeVisible({ timeout: 18000 });
        }
        const players = [page, ...guests];
        await page.getByRole('button', { name: 'Deal cards' }).click();
        const hands = players.map((player) => player.getByRole('group', { name: 'Your hand' }).getByRole('button'));
        for (const hand of hands) {
            await expect(hand).toHaveCount(13, { timeout: 15000 });
        }
        const deck = await Promise.all(
            hands.map((hand) => hand.evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label'))))
        );
        expect(new Set(deck.flat()).size).toBe(52);
        await watcher.goto(watchLink);
        await watcher.getByRole('button', { name: 'Join game' }).click();
        await expect(watcher.getByText(/Watching/)).toBeVisible({ timeout: 20000 });
        await expect(watcher.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
        for (const hand of hands) {
            if(hand!==hands[0]){continue;}
            for (const index of [0, 1, 2]) {
                await hand.nth(index).click();
            }
        }
        await page.getByRole('button', { name: 'Confirm pass' }).click();
        await expect(page.getByText(/Pass confirmed/)).toBeVisible();
        await page.reload();
        await expect(page.getByText(/Pass confirmed/)).toBeVisible({ timeout: 15000 });
        for(const hand of hands.slice(1)){for(const index of [0,1,2]){await hand.nth(index).click();}}
        await Promise.all(guests.map((guest) => guest.getByRole('button', { name: 'Confirm pass' }).click()));
        for (const player of players) {
            await expect(player.getByText(/(North|East|South|West) to play/)).toBeVisible({ timeout: 15000 });
        }
        for (let play = 0; play < 4; play++) {
            const leader = await Promise.any(players.map(async (player) => {
                await player.getByText('Your turn', { exact: true }).waitFor({ timeout: 12000 });
                return player;
            }));
            const cards = leader.getByRole('group', { name: 'Your hand' });
            const clubs = cards.getByRole('button', { name: /of clubs/ });
            if (play === 0) {
                await cards.getByRole('button', { name: '2 of clubs', exact: true }).click();
            }
            else if (await clubs.count()) {
                await clubs.first().click();
            }
            else {
                await cards.getByRole('button', { name: /diamonds|spades/ }).first().click();
            }
            await leader.getByRole('button', { name: 'Play card' }).click();
            await expect(cards.getByRole('button')).toHaveCount(12);
        }
        await expect(page.getByText('Last trick')).toBeVisible();
    }
    finally {
        await watcher.close();
        await Promise.all(guests.map((guest) => guest.close()));
    }
});
