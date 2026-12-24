import { expect, test } from '@playwright/test';

import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation
} from '../guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

function alertLink(invitation: string, workspaceId: string) {
    const target = new URL(invitation);
    const groupId = new URLSearchParams(target.hash.split('?')[1]).get('groupId');
    const alert = {
        type: 'rallar-court-ready',
        lobby: { applicationId: 'rallar-table', workspaceId, groupId },
        tag: crypto.randomUUID().replaceAll('-', ''),
        offerRevision: 1
    };
    target.hash = new URLSearchParams({ courtAlert: JSON.stringify(alert) }).toString();
    return target.href;
}

test('malformed and foreign alert fragments are scrubbed without opening an existing lobby', async ({ page }) => {
    await createGameNight(page);
    const link = await copyInvitation(page);
    const foreign = alertLink(link, 'other');
    const malformed = new URL('/#courtAlert=%7B', link);
    for (const launch of [foreign, malformed.href]) {
        await openInvitation(page, launch);
        await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Resume Game Night' })).toBeVisible();
        await expect(page.getByRole('button', { name: /Open table alert/ })).toHaveCount(0);
    }
});

test('an alert cannot finish a pending admission on behalf of the guest', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    const link = await copyInvitation(host);
    await openInvitation(page, link);
    await page.route('**/guests/requests/*', (route) => route.abort('failed'), { times: 1 });
    await join(page, 'Bea');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await openInvitation(page, alertLink(link, 'default'));
    await expect(page.getByRole('alert')).toContainText(/resume Game Night to finish joining/);
    const participants = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(participants).toHaveCount(1);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await page.getByRole('button', { name: 'Resume Game Night' }).click();
    await expectVisitor(page);
    await expect(participants).toHaveCount(2);
    await host.close();
});
