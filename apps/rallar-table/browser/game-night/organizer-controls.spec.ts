import { expect, test } from '@playwright/test';

import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('taking a seat cancels a pending removal until the host releases the table', async ({ page, browser }) => {
    test.setTimeout(60000);
    await createGameNight(page);
    const link = await copyInvitation(page);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    await openInvitation(bea, link);
    await join(bea, 'Bea');
    await expectVisitor(bea);
    await openInvitation(cam, link);
    await join(cam, 'Cam');
    await expectVisitor(cam);

    const remove = page.getByRole('button', { name: 'Remove Bea' });
    const confirm = page.getByRole('button', { name: 'Confirm remove' });
    await remove.click();
    await expect(confirm).toBeEnabled();
    for (const player of [bea, cam]) {
        await player.getByRole('button', { name: 'Play next' }).click();
        await player.getByRole('button', { name: 'Take seat' }).click();
    }
    await expect(bea.getByText('Your turn')).toBeVisible();
    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    const participants = page.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(participants.filter({ hasText: 'Bea' })).toContainText(/release the table/i);
    await expect(confirm).toBeHidden();
    await expect(remove).toBeHidden();

    await bea.route('**/groups/*/sessions/*/requests/*', (route) => route.abort('failed'));
    await page.getByRole('button', { name: 'Release table' }).click();
    await page.getByRole('button', { name: 'Confirm release' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(bea.getByRole('alert')).toContainText(/return to the lobby/i);
    await remove.click();
    await confirm.click();
    await expect(bea.getByRole('alert')).toContainText(/access|removed|closed/i);
    await Promise.all([bea.close(), cam.close()]);
});

test('recovering a lost removal preserves a newly claimed seat until release', async ({ page, browser }) => {
    test.setTimeout(60000);
    await createGameNight(page);
    const link = await copyInvitation(page);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    await openInvitation(bea, link);
    await join(bea, 'Bea');
    await expectVisitor(bea);
    await openInvitation(cam, link);
    await join(cam, 'Cam');
    await expectVisitor(cam);

    await page.route('**/event/requests/*', (route) => route.abort('failed'), { times: 1 });
    await page.getByRole('button', { name: 'Remove Bea' }).click();
    await page.getByRole('button', { name: 'Confirm remove' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    for (const player of [bea, cam]) {
        await player.getByRole('button', { name: 'Play next' }).click();
        await player.getByRole('button', { name: 'Take seat' }).click();
    }
    await expect(bea.getByText('Your turn')).toBeVisible();
    const participants = page.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    const seated = participants.filter({ hasText: 'Bea' });
    await expect(seated).toContainText(/release the table/i);

    await page.getByRole('button', { name: /retry removing|reopen lobby/i }).click();
    await expect(page.getByRole('button', { name: 'Release table' })).toBeEnabled();
    await expect(seated).toContainText(/release the table/i);
    await expect(bea.getByText('Your turn')).toBeVisible();
    await page.getByRole('button', { name: 'Release table' }).click();
    await page.getByRole('button', { name: 'Confirm release' }).click();
    await expect(bea.getByRole('button', { name: 'Play next' })).toBeEnabled();
    await Promise.all([bea.close(), cam.close()]);
});
