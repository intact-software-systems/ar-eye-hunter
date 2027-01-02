import { expect, test, type Page } from '@playwright/test';

import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/api-config.ts';
import { openPrivateLobby } from '../invitations/private-lobby.ts';
import { checkersTitle, play, readInvitationQr, register, startTable, type Account } from '../players.ts';
import { continueButton, signIn, waitsForFriend } from './continue-game.ts';
import { closeTable, endGame } from './end-game.ts';

async function signUp(page: Page): Promise<Account> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Join with code' }).click();
    const account = await register(page);
    await page.getByRole('button', { name: 'Game library' }).click();
    return account;
}

async function openFriendPage(page: Page) {
    await page.getByRole('button', { name: checkersTitle }).first().click();
    await page.getByRole('button', { name: 'Friend' }).click();
}

test('a creator returns with the link for the friend, and a second device learns who holds the seat', async ({ browser }) => {
    test.setTimeout(120000);
    const phone = await browser.newPage();
    const account = await signUp(phone);
    await openFriendPage(phone);
    await phone.getByRole('button', { name: 'Create table' }).click();
    await expect(phone.getByText(waitsForFriend)).toBeVisible({ timeout: 30000 });
    const link = await readInvitationQr(phone);
    await phone.getByRole('button', { name: 'Reveal code' }).click();
    const code = await phone.getByLabel('Join code').inputValue();

    const laptop = await browser.newPage();
    await laptop.goto(link);
    await signIn(laptop, account);
    await laptop.getByLabel('Join code').fill(code, { timeout: 30000 });
    await laptop.getByRole('button', { name: 'Join table' }).click();
    await expect(laptop.getByRole('alert')).toHaveText(
        'This game is open on another device. Close it there, or try again in two minutes.',
        { timeout: 30000 }
    );
    await laptop.close();

    await phone.getByRole('button', { name: 'Game library' }).click();
    await expect(continueButton(phone)).toBeVisible({ timeout: 15000 });
    await phone.goto(link);
    await phone.getByLabel('Join code').fill(code, { timeout: 30000 });
    await phone.getByRole('button', { name: 'Join table' }).click();
    await expect(phone.getByText(waitsForFriend)).toBeVisible({ timeout: 30000 });
    await phone.getByRole('button', { name: 'Game library' }).click();
    await expect(continueButton(phone)).toBeVisible({ timeout: 15000 });
    await phone.close();
});

test('a player whose sign-in ends at the board signs in there and plays on', async ({ browser }) => {
    test.setTimeout(120000);
    const player = await browser.newContext();
    const host = await player.newPage();
    const guest = await browser.newPage();
    const account = await signUp(host);
    await openFriendPage(host);
    await host.getByRole('button', { name: 'Create table' }).click();
    const link = await readInvitationQr(host);
    await host.getByRole('button', { name: 'Reveal code' }).click();
    const code = await host.getByLabel('Join code').inputValue();
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await play(host, ['a3', 'b4']);

    // Another tab of the browser signs out.
    const tab = await player.newPage();
    await tab.goto('/');
    await tab.evaluate((key) => localStorage.removeItem(key), AUTH_SESSION_STORAGE_KEY);
    await tab.close();
    await expect(host.getByRole('alert')).toHaveText('Your sign-in has ended. Sign in to continue this game.', {
        timeout: 30000
    });
    await signIn(host, account);
    await expect(async () => {
        if (await continueButton(host).isVisible()) {
            await continueButton(host).click();
        }
        await expect(host.getByRole('listitem')).toHaveText(['a3–b4'], { timeout: 5000 });
    }).toPass({ timeout: 60000 });
    await play(guest, ['b6', 'a5']);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5'], { timeout: 20000 });
    await Promise.all([player.close(), guest.close()]);
});

async function remember(page: Page) {
    await page.getByText('Remember opponent on this device').click();
    await page.getByLabel('Name on this device').fill('Robin');
    await page.getByRole('button', { name: 'Remember', exact: true }).click();
    await expect(page.getByText('Remembered Robin')).toBeVisible();
}

test('an invited friend who leaves before the game starts ends the table, which nobody else can enter', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByRole('button', { name: 'Confirm resignation' }).click();
    await remember(host);
    await endGame(host);
    await guest.getByRole('button', { name: 'Game library' }).click();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    // The server answers no opening, so the friend leaves while the table still waits for its game.
    for (const page of [host, guest]) {
        await page.route('**/move-list/requests/**', (route) => route.abort());
    }
    await host.getByLabel('Game to invite Robin to').selectOption({ label: 'Checkers' });
    await host.getByRole('button', { name: 'Invite Robin' }).click();
    await guest.getByRole('button', { name: 'Accept', exact: true }).click({ timeout: 30000 });
    await expect(host.getByRole('button', { name: 'Close table' })).toBeVisible({ timeout: 30000 });
    await closeTable(guest);
    await expect(host.getByText('Your friend left before the game started. The table has closed.')).toBeVisible({
        timeout: 20000
    });
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.waitForTimeout(1000);
    await host.reload();
    await host.waitForTimeout(1000);
    await expect(continueButton(host)).toHaveCount(0);
    await Promise.all([host.close(), guest.close()]);
});

test('the library hides a private table when the time of its seat is over by the clock of the device', async ({ browser }) => {
    test.setTimeout(60000);
    const host = await browser.newContext();
    const creating = await host.newPage();
    await openPrivateLobby(creating, checkersTitle);
    await creating.close();
    const early = await host.newPage();
    await early.goto('/');
    await expect(continueButton(early)).toBeVisible({ timeout: 15000 });
    await early.close();

    const late = await host.newPage();
    await late.clock.install({ time: Date.now() + 5 * 60 * 60_000 });
    await late.goto('/');
    await expect(late.getByRole('button', { name: 'Play with friends' })).toBeVisible();
    await late.waitForTimeout(1000);
    await expect(continueButton(late)).toHaveCount(0);
    await late.close();
    const corrected = await host.newPage();
    await corrected.goto('/');
    await expect(continueButton(corrected)).toBeVisible({ timeout: 15000 });
    await host.close();
});

test('a player who leaves while the table is created can play on at once, and leaves no table behind', async ({ page }) => {
    test.setTimeout(60000);
    await signUp(page);
    await openFriendPage(page);
    const created = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<void>();
    await page.route('**/groups/requests/**', async (route) => {
        const response = await route.fetch();
        created.resolve();
        await answered.promise;
        // The page can have given the request up.
        await route.fulfill({ response }).catch(() => {});
    });
    await page.getByRole('button', { name: 'Create table' }).click();
    await created.promise;
    await page.getByRole('button', { name: 'Game library' }).click();
    await openFriendPage(page);
    await expect(page.getByRole('button', { name: 'Create table' })).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    answered.resolve();
    await page.waitForTimeout(3000);
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(continueButton(page)).toHaveCount(0);
});
