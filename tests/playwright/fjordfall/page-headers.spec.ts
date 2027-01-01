import { expect, test } from '@playwright/test';

import { expectPageHeaders, failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';
import { share, startPlayer, together } from './room-session.ts';
import { button } from './studio-controls.ts';

test('the page headers refuse nothing in an adventure or while building with a friend', async ({ page, browser }) => {
    const solo = await browser.newPage();
    const friendPage = await browser.newPage();
    for (const player of [solo, page, friendPage]) {
        failOnPagePolicyRefusal(player);
    }

    await expectPageHeaders(await solo.goto('/'));
    // The lighthouse is the model that brings textures of its own.
    const texture = solo.waitForEvent('requestfinished', (request) => request.url().startsWith('blob:'));
    for (
        const step of ['Choose world', 'Adventures', 'The Lost Lighthouse', 'Use starter', 'Boat', 'Start adventure']
    ) {
        await button(solo, step).click();
    }
    await expect(solo.getByText(/Quest 0 \/ 3 · Collect Sunstone/)).toBeVisible();
    await texture;
    await solo.close();

    const host = await startPlayer(page);
    const code = await share(host);
    await together(await startPlayer(friendPage), code);
    await expect(button(friendPage, 'Guest · 1')).toBeVisible();
    await page.getByLabel('Drawing canvas').click();
    await expect(button(friendPage, 'Guest · 2')).toBeVisible();
});
