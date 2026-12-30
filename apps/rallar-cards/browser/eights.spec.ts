import { expect, test, type Page } from '@playwright/test';

test('a private Crazy Eights invitation plays to a result and returns to Cards', async ({ browser, page }) => {
    test.setTimeout(300000);
    await page.goto('/');
    await page.getByRole('link', { name: 'Crazy Eights' }).click();
    await expect(page.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Host Crazy Eights' }).click();
    await page.getByText('Invite players').click();
    const link = await page.getByLabel('Private link').inputValue();
    const guests = await Promise.all(
        [1, 2, 3].map(() => browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }))
    );
    try {
        for (const guest of guests) {
            await guest.goto(link);
            await guest.getByRole('button', { name: 'Join game' }).tap();
            await expect(guest.getByText(/players connected/)).toBeVisible({ timeout: 35000 });
        }
        await page.getByRole('button', { name: 'Deal cards' }).click();
        const players = [page, ...guests];
        const clockwise = new Map<string, Page>();
        for (const player of players) {
            await expect(player.getByRole('group', { name: 'Your hand' }).getByRole('button')).toHaveCount(5);
            const seat = await player.getByText(/^You are /).innerText();
            clockwise.set(seat.slice(8), player);
        }
        expect(clockwise.size).toBe(4);
        const order = ['South', 'West', 'North', 'East'];
        for (let turn = 0; turn < 240; turn++) {
            const player = clockwise.get(order[turn % 4])!;
            await player.getByText(/Your turn|Game over/).waitFor();
            if (await player.getByText(/Game over/).isVisible()) {
                break;
            }
            await playTurn(player);
        }
        for (const player of players) {
            await expect(player.getByRole('list', { name: 'Penalty points' })).toBeVisible();
            await expect(player.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
        }
        await page.getByRole('link', { name: 'Exit game' }).click();
        await expect(page.getByRole('button', { name: 'Host Crazy Eights' })).toBeVisible();
        await expect(page).toHaveURL('/eights');
        await page.getByRole('link', { name: 'Hearts' }).click();
        await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible();
    }
    finally {
        await Promise.all(guests.map((guest) => guest.close()));
    }
});

async function playTurn(player: Page) {
    const draw = player.getByRole('button', { name: /Draw one|Pass turn/ });
    if (await draw.isVisible()) {
        await draw.click();
        return;
    }
    const hand = player.getByRole('group', { name: 'Your hand' });
    const card = hand.getByRole('button', { disabled: false }).first();
    const wild = (await card.getAttribute('aria-label'))?.startsWith('8 of ');
    await card.click();
    if (wild) {
        await player.getByRole('button', { name: 'clubs', exact: true }).click();
    }
    else {
        await player.getByRole('button', { name: 'Play card' }).click();
    }
}
