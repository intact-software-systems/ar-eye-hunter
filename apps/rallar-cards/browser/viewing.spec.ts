import { expect, test } from '@playwright/test';

import {
    agreeToViewing,
    expectViewingEnded,
    openViewer,
    stopViewing
} from '../../../tests/playwright/public-viewing.ts';
import { dealAndCheck, handButtons, passCards, playCard, waitForTurn } from './hand.ts';
import { LocalApi } from './local-api.ts';
import { seatPlayers } from './seat-players.ts';

const phone = { viewport: { width: 390, height: 800 } };

// A failed match can leave private links and hands behind.
test.use({ ...phone, trace: 'off', video: 'off', screenshot: 'off' });

let api: LocalApi;
test.beforeEach(async () => {
    test.setTimeout(240_000);
    api = new LocalApi();
    await api.start();
});
test.afterEach(async () => {
    await api.dispose();
});

test('somebody without an account sees the table of Hearts when all four agreed, until one of them stops it', async ({ browser, page }) => {
    const guests = [await browser.newPage(phone), await browser.newPage(phone), await browser.newPage(phone)];
    const players = [page, ...guests];
    await seatPlayers(page, guests);
    await dealAndCheck(players);
    const viewer = await openViewer(browser, await agreeToViewing(players), phone);
    try {
        await expect(viewer.page.getByText('Hand 1 · Watching')).toBeVisible();
        await expect(viewer.page.getByText('Pass left')).toBeVisible();
        await passCards(players, 1);
        await expect(viewer.page.getByText('Whoever has the 2 of clubs starts')).toBeVisible();

        await playCard(await waitForTurn(players));
        await expect(viewer.page.getByRole('group', { name: 'Current trick' })).toContainText('2 of clubs');
        for (let play = 1; play < 4; play++) {
            await playCard(await waitForTurn(players));
        }
        await expect(viewer.page.getByText('Last trick')).toBeVisible();
        await expect(handButtons(viewer.page)).toHaveCount(0);

        await stopViewing(guests[1]);
        await expectViewingEnded(viewer.page);
        await expect(page.getByText('Let people watch · 3 of 4 agreed')).toBeVisible();
        expect(viewer.apiRequests).toEqual([]);
    }
    finally {
        await Promise.all([viewer.page, ...guests].map((opened) => opened.close()));
    }
});
