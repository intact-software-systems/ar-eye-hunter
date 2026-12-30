import { expect, test, type Page } from '@playwright/test';

import { dealAndCheck, playTrick, selectPass } from './hand.ts';
import { replaceGuest, revokeWatcher } from './privacy.ts';
import { Recovery } from './recovery.ts';

let recovery: Recovery | undefined;
test.beforeEach(async ({}, info) => {
    if (process.env.CARDS_RECOVERY) {
        info.setTimeout(600000);
        recovery = new Recovery();
        await recovery.start();
    }
});
test.afterEach(async () => {
    await recovery?.dispose();
});

test('four guest phones exchange privately and reload the same hand', async ({ browser, page }) => {
    test.setTimeout(recovery ? 600000 : 270000);
    await page.goto('/');
    await expect(page.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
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
            await expect(guest.getByText(/players connected/)).toBeVisible({ timeout: 35000 });
        }
        const players = [page, ...guests];
        await dealAndCheck(players);
        await watcher.goto(watchLink);
        await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
        await expect(watcher.getByText(/Watching/)).toBeVisible({ timeout: 20000 });
        await expect(watcher.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
        await checkWatcher(watcher);
        await selectPass(page);
        await page.getByRole('button', { name: 'Confirm pass' }).click();
        await expect(page.getByText(/Pass confirmed/)).toBeVisible();
        if (recovery) {
            await recovery.restart([...players, watcher]);
        }
        else {
            await page.reload();
        }
        await expect(page.getByText(/Pass confirmed/)).toBeVisible({ timeout: 25000 });
        await Promise.all(guests.map(selectPass));
        await Promise.all(guests.map((guest) => guest.getByRole('button', { name: 'Confirm pass' }).click()));
        for (const player of players) {
            await expect(player.getByText(/(North|East|South|West) to play/)).toBeVisible({ timeout: 25000 });
        }
        await playTrick(players);
        await expect(page.getByText('Last trick')).toBeVisible();
        if (recovery) {
            await recovery.finish(players, watcher);
        }
        else {
            await revokeWatcher(page, watcher);
            await replaceGuest(guests[0]);
        }
    }
    finally {
        await watcher.close();
        await Promise.all(guests.map((guest) => guest.close()));
    }
});

async function checkWatcher(watcher: Page) {
    const response = await watcher.waitForResponse((r) =>
        r.url().includes('/api/games/') && r.request().method() === 'GET' && r.ok()
    );
    expect(response.headers()['cache-control']).toContain('no-store');
    const body = await response.text();
    expect(body).not.toMatch(/[♣♦♠♥]|"order"|"roster"|"moves"|"results"/);
    expect(JSON.parse(body)).toMatchObject({ view: { seat: null, hand: null, canDeal: false, match: '' } });
    const unauthorized = await watcher.request.get(response.url());
    expect(unauthorized.status()).toBe(401);
    const other = await watcher.request.get(response.url().replace(/[^/]+$/, 'unrelated'), {
        headers: response.request().headers()
    });
    expect(other.status()).toBe(403);
}
