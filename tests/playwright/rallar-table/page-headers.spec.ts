import { expect, test } from '@playwright/test';

import { play, startTable } from '../../../apps/rallar-table/browser/players.ts';
import { expectPageHeaders, failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';
test('the page headers refuse nothing in a computer match, a scan or a match with a friend', async ({ browser }) => {
    test.setTimeout(120_000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    failOnPagePolicyRefusal(host);
    failOnPagePolicyRefusal(guest);

    await expectPageHeaders(await host.goto('/'));
    await host.getByRole('button', { name: 'Scan QR code' }).click();
    await expect.poll(() => host.getByLabel('Camera preview').evaluate((video: HTMLVideoElement) => video.videoWidth))
        .toBeGreaterThan(0);
    await host.getByRole('button', { name: 'Cancel' }).click();

    await host.getByRole('button', { name: /Reversi/ }).click();
    await host.getByRole('button', { name: 'White' }).click();
    await host.getByRole('button', { name: /Start game/ }).click();
    await expect(host.getByText('Black 4 · White 1')).toBeVisible();

    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await expect(guest.getByRole('listitem')).toHaveCount(1);
});
