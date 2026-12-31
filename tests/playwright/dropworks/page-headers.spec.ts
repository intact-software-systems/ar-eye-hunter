import { expect } from '@playwright/test';

import { expectPageHeaders, failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';
import { drawBoardPath } from './board-browser.ts';
import { workshopTest } from './workshop-test.ts';

workshopTest.use({ playerViewport: ({ viewport }, use) => use(viewport ?? { width: 830, height: 700 }) });

workshopTest('the page headers refuse nothing on a solo board or in a shared workshop', async ({ page, player }) => {
    workshopTest.setTimeout(120_000);
    failOnPagePolicyRefusal(page);

    await expectPageHeaders(await page.goto('/'));
    await drawBoardPath(page, [[2.6, 5.4], [3.3, 5.8], [3.4, 5.35], [2.7, 5.35]], 5);
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.getByText('The tug made it to the buoy!')).toBeVisible({ timeout: 28_000 });

    // Watched from the loaded page on: the solo board above covers the loading.
    const watch = async (joining: typeof page) => {
        failOnPagePolicyRefusal(joining);
    };
    const host = await player('/', watch);
    await expect.poll(() => host.locator('#invite-qr').evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0);
    const invitation = await host.locator('#invite').inputValue();
    await player(invitation, watch);
    await expect(host.locator('#room-status')).toContainText('2/4 players');
});
