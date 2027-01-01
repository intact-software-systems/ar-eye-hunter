import { expect, test, type Page } from '@playwright/test';

import { checkersTitle } from './players.ts';

/** Without accounts: a guest hosts the table and another one takes the seat. */
async function openPrivateLobby(host: Page, title: RegExp) {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await host.getByRole('button', { name: 'Host private table' }).click();
    await host.getByText('Invite players').click({ timeout: 30000 });
    return host.getByLabel('Private link').inputValue();
}

async function takeSeat(guest: Page, invitation: string) {
    await guest.goto(invitation);
    await expect(guest.getByText(/Open seats: 1/)).toBeVisible({ timeout: 15000 });
    await guest.getByRole('button', { name: 'Join private table' }).click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled({ timeout: 30000 });
}

async function leaveForLibrary(page: Page) {
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Game library' }).click()]);
    await expect(page.getByRole('button', { name: 'Play with friends' })).toBeVisible({ timeout: 30000 });
}

test('a host who leaves before the game starts closes the private table for the friend', async ({ browser }) => {
    test.setTimeout(240000);
    for (const [title, ready] of [[checkersTitle, false], [checkersTitle, true], [/Mist Patrol/, true]] as const) {
        const host = await browser.newPage();
        const guest = await browser.newPage();
        const invitation = await openPrivateLobby(host, title);
        await takeSeat(guest, invitation);
        if (ready) {
            await guest.getByRole('button', { name: 'Ready' }).click();
            await expect(guest.getByText(/Waiting for/)).toBeVisible();
        }
        await leaveForLibrary(host);
        await expect(guest.getByRole('status')).toContainText('closed', { timeout: 15000 });
        await leaveForLibrary(guest);

        // The link no longer leads anyone to a table without a host.
        await guest.goto(invitation);
        await expect(guest.getByText('Preview unavailable')).toBeVisible();
        await host.close();
        await guest.close();
    }
});

test('a friend who leaves before the game starts frees the seat, also for a later return', async ({ browser }) => {
    test.setTimeout(150000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const invitation = await openPrivateLobby(host, checkersTitle);
    await host.getByRole('button', { name: 'Ready' }).click();
    await takeSeat(guest, invitation);
    await leaveForLibrary(guest);

    const other = await browser.newPage();
    await takeSeat(other, invitation);
    await leaveForLibrary(other);

    await takeSeat(guest, invitation);
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible({ timeout: 30000 });
    for (const page of [host, guest, other]) {
        await page.close();
    }
});
