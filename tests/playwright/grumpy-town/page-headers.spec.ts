import { expect, test } from '@playwright/test';

import { expectPageHeaders, failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';
import { joinGuestTown, openGuestTown, startGuestRound } from './guest-town.ts';

test('the page headers refuse nothing in practice or a round with a friend', async ({ browser }) => {
    test.setTimeout(120_000);
    const director = await browser.newPage();
    const friend = await browser.newPage();
    failOnPagePolicyRefusal(director);
    failOnPagePolicyRefusal(friend);

    await expectPageHeaders(await director.goto('/'));
    await director.getByRole('button', { name: 'Dash and drop' }).click();
    await expect(director.locator('#app')).toHaveAttribute('data-pranks', '1');

    const invitation = await openGuestTown(director);
    await expect.poll(() =>
        director.getByRole('img', { name: 'Scan to join this town' }).evaluate((image: HTMLImageElement) =>
            image.naturalWidth
        )
    ).toBeGreaterThan(0);
    await director.getByRole('button', { name: 'Host match', exact: true }).click();
    await joinGuestTown(friend, invitation);
    await startGuestRound(director, [director, friend]);
});
