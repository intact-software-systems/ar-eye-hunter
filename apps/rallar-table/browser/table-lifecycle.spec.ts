import { expect, test, type Page } from '@playwright/test';

import {
    checkersTitle,
    createInvitation,
    play,
    register,
    startTable
} from './players.ts';

test('a host two minutes ahead of the server can start Checkers and exchange turns', async ({ browser, page: host }) => {
    await host.addInitScript(() => {
        const now = Date.now;
        Date.now = () => now() + 120_000;
    });
    const guest = await browser.newPage();
    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await play(guest, ['b6', 'a5']);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5']);
    await guest.close();
});

test('A ready guest learns when the host closes a table before taking a seat', async ({ browser }) => {
    const host = await browser.newPage();
    const { link, code } = await createInvitation(host, /Ludo/);
    const guest = await browser.newPage();
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(guest.getByText(/1 of 2 ready/)).toBeVisible();
    await host.getByRole('button', { name: /Game library/ }).click();
    await expect(guest.getByText('The table has closed.')).toBeVisible();
    await guest.getByRole('button', { name: /Game library/ }).click();
    await expect(guest.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await Promise.all([guest.close(), host.close()]);
});

/** Without accounts: a guest hosts the table and another one takes the seat. */
async function openPrivateLobby(host: Page, title: RegExp, count = 2) {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    if (count > 2) {
        await host.getByRole('button', { name: count + ' players' }).click();
    }
    await host.getByRole('button', { name: 'Host private table' }).click();
    await host.getByText('Invite players').click({ timeout: 30000 });
    return host.getByLabel('Private link').inputValue();
}

async function takeSeat(guest: Page, invitation: string, open = 1) {
    await guest.goto(invitation);
    await expect(guest.getByText('Open seats: ' + open)).toBeVisible({ timeout: 15000 });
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

test('a host who leaves a table for four tells all three friends', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const invitation = await openPrivateLobby(host, /Ludo/, 4);
    const friends: Page[] = [];
    for (const open of [3, 2, 1]) {
        const friend = await browser.newPage();
        await takeSeat(friend, invitation, open);
        friends.push(friend);
    }
    await leaveForLibrary(host);
    for (const friend of friends) {
        await expect(friend.getByText('The table has closed.')).toBeVisible({ timeout: 15000 });
    }
    await Promise.all([host, ...friends].map((page) => page.close()));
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

test('a friend who was offline while the host left sees that the table has closed', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await takeSeat(guest, await openPrivateLobby(host, /Mist Patrol/));
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
    await expect(guest.getByRole('button', { name: 'Resign', exact: true })).toBeVisible({ timeout: 30000 });
    await guest.context().setOffline(true);
    await expect(guest.getByText(/Reconnecting/).first()).toBeVisible();
    await leaveForLibrary(host);
    await guest.context().setOffline(false);
    await expect(guest.getByText('The table has closed.')).toBeVisible({ timeout: 30000 });
    await leaveForLibrary(guest);
    await Promise.all([guest.close(), host.close()]);
});
