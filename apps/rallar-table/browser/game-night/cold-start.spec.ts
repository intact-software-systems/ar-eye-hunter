import {
    expect,
    test,
    type BrowserContext
} from '@playwright/test';

import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    openInvitation,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('installation guidance can be dismissed before joining without submitting the guest form', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await page.setViewportSize({ width: 360, height: 740 });
    await openInvitation(page, await copyInvitation(host));
    await page.getByLabel('Display name').fill('Bea');
    await page.getByRole('button', { name: 'Install Rallar Table' }).click();
    await page.getByRole('button', { name: 'Continue in browser' }).click();
    await expect(page.getByLabel('Display name')).toHaveValue('Bea');
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeEnabled();
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(1);
    await host.close();
});

test('a paused guest and a host who closed the app recover the same table without an invitation', async ({ browser, page }) => {
    test.setTimeout(60000);
    const host = await browser.newContext();
    const alex = await host.newPage();
    await createGameNight(alex);
    await page.setViewportSize({ width: 360, height: 740 });
    await admit(page, await copyInvitation(alex), 'Bea');
    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    const guest = page.context();
    await page.close();

    const returning = await launchLibrary(guest);
    const presence = '**/groups/*/sessions/*/requests/*';
    await returning.route(presence, (route) => route.abort('failed'));
    await returning.getByRole('button', { name: 'Resume Game Night' }).click();
    await expect(returning.getByRole('alert')).toContainText(/connection/i);
    await returning.unroute(presence);
    await returning.getByRole('button', { name: 'Retry' }).click();
    await expectVisitor(returning);
    await expect(returning.getByText('Bea', { exact: true })).toBeVisible();
    await returning.getByRole('button', { name: 'Resume seat' }).click();
    await expect(returning.getByText('Waiting for opponent')).toBeVisible();

    await alex.close();
    const organizer = await launchLibrary(host);
    await organizer.getByRole('button', { name: 'Resume Game Night' }).click();
    const participants = organizer.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(participants).toHaveCount(2);
    await expect(participants.filter({ hasText: 'Bea' })).toHaveCount(1);
    await expect(organizer.getByText('1 of 2 seats taken')).toBeVisible();
    await takeSeat(organizer);
    await expect(returning.getByText('Your turn')).toBeVisible();
    await host.close();
});

test('a host can retry a failed private event read after reopening without losing the evening', async ({ page, context }) => {
    await createGameNight(page);
    const invitation = await copyInvitation(page);
    await page.close();

    const returning = await launchLibrary(context);
    await returning.route('**/event', (route) => route.abort('failed'));
    await returning.getByRole('button', { name: 'Resume Game Night' }).click();
    const retry = returning.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeEnabled();
    await expect(returning.getByRole('alert')).not.toContainText(/closed|access has ended/i);
    await returning.unroute('**/event');
    await retry.click();
    await expect(returning.getByText(/You are hosting/)).toBeVisible();
    expect(await copyInvitation(returning) === invitation).toBe(true);
});

async function launchLibrary(context: BrowserContext) {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    return page;
}
