import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/api-config.ts';
import type { Invitation } from '../../src/table-room.ts';
import { openPrivateLobby } from '../invitations/private-lobby.ts';
import { checkersTitle, createInvitation, play, register, startTable } from '../players.ts';
import { continueButton, signIn, waitsForFriend } from './continue-game.ts';
import { closeTable, endGame } from './end-game.ts';

const friendAway = 'Your friend is away. The game waits for them, and your own move still counts.';
const friendEnded = 'Your friend ended the game. The table has closed.';

/** A new page in the player's browser, as after the earlier one was closed. */
async function continueGame(player: BrowserContext): Promise<Page> {
    const page = await player.newPage();
    await page.goto('/');
    await continueButton(page).click({ timeout: 30000 });
    await expect(page.getByRole('group', { name: 'Checkers board' })).toBeVisible({ timeout: 30000 });
    return page;
}

/** Opens the game alone, plays one turn and closes the page. */
async function takeTurnAlone(player: BrowserContext, path: string[], movesBefore: number): Promise<void> {
    const page = await continueGame(player);
    await expect(page.getByRole('listitem')).toHaveCount(movesBefore);
    await expect(page.getByText(friendAway)).toBeVisible({ timeout: 15000 });
    await play(page, path);
    await expect(page.getByRole('listitem')).toHaveCount(movesBefore + 1);
    await page.close();
}

/** From both pages on the opening board to the end of a second game, with never more than one page open at a time. */
async function playApart(first: BrowserContext, second: BrowserContext) {
    await play(first.pages()[0], ['a3', 'b4']);
    await expect(second.pages()[0].getByRole('listitem')).toHaveCount(1);
    await second.pages()[0].close();
    await expect(first.pages()[0].getByText(friendAway)).toBeVisible({ timeout: 15000 });
    await first.pages()[0].close();
    await takeTurnAlone(second, ['b6', 'a5'], 1);
    await takeTurnAlone(first, ['b2', 'a3'], 2);
    await takeTurnAlone(second, ['a7', 'b6'], 3);
    await takeTurnAlone(first, ['b4', 'c5'], 4);
}

async function resignAndOfferRematch(player: BrowserContext) {
    const page = await continueGame(player);
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByText('Confirm resignation').click();
    await expect(page.getByText('You lost')).toBeVisible();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('You asked for a rematch. It starts when your friend agrees.')).toBeVisible();
    await page.close();
}

/** The friend who lost the first game with Red plays Ivory now. */
async function takeRematch(player: BrowserContext) {
    const page = await continueGame(player);
    await expect(page.getByText('You won')).toBeVisible();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('You · Red')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    await play(page, ['c3', 'd4']);
    await expect(page.getByRole('listitem')).toHaveText(['c3–d4']);
    await page.close();
}

const board = (page: Page) => page.getByRole('group', { name: 'Checkers board' });
const waitsForCreator = 'Ask your friend to open the game. It starts when you are both here.';

/** A page of the player at the table that waits for its friend. */
async function returnToWaitingTable(player: BrowserContext): Promise<Page> {
    const page = await player.newPage();
    await page.goto('/');
    await continueButton(page).click({ timeout: 30000 });
    await expect(page.getByText(waitsForFriend)).toBeVisible({ timeout: 30000 });
    return page;
}

async function joinWithCode(page: Page, { link, code }: Invitation) {
    await page.goto(link);
    await page.getByLabel('Join code').fill(code, { timeout: 30000 });
    await page.getByRole('button', { name: 'Join table' }).click();
    await expect(page.getByText(waitsForCreator)).toBeVisible({ timeout: 30000 });
}

test('an account leaves the waiting table, and its friend can come, go and come again before the game', async ({ browser }) => {
    test.setTimeout(180000);
    const host = await browser.newContext();
    const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const creating = await host.newPage();
    const invitation = await createInvitation(creating, checkersTitle);
    await creating.getByRole('button', { name: 'Game library' }).click();
    await expect(continueButton(creating)).toBeVisible({ timeout: 15000 });
    await creating.close();

    const visiting = await guest.newPage();
    await visiting.goto(invitation.link);
    await register(visiting);
    await joinWithCode(visiting, invitation);
    await closeTable(visiting);
    await expect(continueButton(visiting)).toHaveCount(0);

    const waiting = await returnToWaitingTable(host);
    await expect(waiting.getByText(/Your friend can use the invitation you sent/)).toBeVisible();
    await waiting.close();
    await joinWithCode(visiting, invitation);
    await visiting.close();

    await returnToWaitingTable(host);
    await continueGame(guest);
    await expect(board(host.pages()[0])).toBeVisible({ timeout: 30000 });
    await host.close();
    await guest.close();
});

test('a guest closes the page of the waiting table, returns for the friend and can close the table', async ({ browser }) => {
    test.setTimeout(180000);
    const host = await browser.newContext();
    const guest = await browser.newContext();
    const creating = await host.newPage();
    const link = await openPrivateLobby(creating, checkersTitle);
    await creating.close();

    const visiting = await guest.newPage();
    await visiting.goto(link);
    await visiting.getByRole('button', { name: 'Join private table' }).click();
    await expect(visiting.getByText(waitsForCreator)).toBeVisible({ timeout: 30000 });
    const opening = await host.newPage();
    await opening.goto('/');
    await continueButton(opening).click({ timeout: 30000 });
    await expect(board(opening)).toBeVisible({ timeout: 30000 });
    await expect(board(visiting)).toBeVisible({ timeout: 30000 });
    await endGame(visiting);

    const other = await browser.newPage();
    await openPrivateLobby(other, checkersTitle);
    await closeTable(other);
    await expect(continueButton(other)).toHaveCount(0);
    await Promise.all([host.close(), guest.close(), other.close()]);
});

test('a second device learns that the game is open elsewhere, and continues it once it is not', async ({ browser }) => {
    test.setTimeout(120000);
    const phone = await browser.newPage();
    await phone.goto('/');
    await phone.getByRole('button', { name: 'Join with code' }).click();
    const account = await register(phone);
    await phone.getByRole('button', { name: 'Game library' }).click();
    await phone.getByRole('button', { name: checkersTitle }).first().click();
    await phone.getByRole('button', { name: 'Friend' }).click();
    await phone.getByRole('button', { name: 'Create table' }).click();
    await expect(phone.getByText(waitsForFriend)).toBeVisible({ timeout: 30000 });

    const laptop = await browser.newPage();
    await laptop.goto('/');
    await laptop.getByRole('button', { name: 'Join with code' }).click();
    await signIn(laptop, account);
    await continueButton(laptop).click({ timeout: 30000 });
    await expect(laptop.getByRole('alert')).toHaveText(
        'This game is open on another device. Close it there, or try again in two minutes.',
        { timeout: 30000 }
    );
    await phone.getByRole('button', { name: 'Game library' }).click();
    await expect(continueButton(phone)).toBeVisible({ timeout: 15000 });
    await expect(async () => {
        await continueButton(laptop).click();
        await expect(laptop.getByText(waitsForFriend)).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 30000 });
    await laptop.close();

    // The server no longer accepts the login that the browser kept.
    await phone.evaluate((key) => {
        const session = JSON.parse(localStorage.getItem(key)!);
        localStorage.setItem(key, JSON.stringify({ ...session, accessToken: 'ended' }));
    }, AUTH_SESSION_STORAGE_KEY);
    await phone.reload();
    await phone.getByRole('button', { name: 'Sign in to continue your games' }).click();
    await signIn(phone, account);
    await expect(continueButton(phone)).toBeVisible({ timeout: 15000 });
    await phone.close();
});

test('two accounts play, rematch and end without both pages open, and return through the library', async ({ browser }) => {
    test.setTimeout(240000);
    const host = await browser.newContext();
    const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await startTable(await host.newPage(), await guest.newPage());
    await playApart(host, guest);

    // Back to the library is no end either, also in the same page.
    const visitor = await continueGame(guest);
    await visitor.getByRole('button', { name: 'Game library' }).click();
    await expect(continueButton(visitor)).toBeVisible();
    await continueButton(visitor).click();
    await expect(visitor.getByRole('listitem')).toHaveCount(5);
    await visitor.reload();
    await expect(visitor.getByRole('listitem')).toHaveCount(5, { timeout: 30000 });
    await visitor.close();

    await resignAndOfferRematch(host);
    await takeRematch(guest);

    const ending = await continueGame(host);
    await expect(ending.getByText('You · Ivory')).toBeVisible();
    await expect(ending.getByText('Your turn', { exact: true })).toBeVisible();
    await endGame(ending);
    await ending.reload();
    await expect(ending.getByRole('button', { name: 'Play with friends' })).toBeVisible();
    await expect(continueButton(ending)).toHaveCount(0);

    const told = await guest.newPage();
    await told.goto('/');
    await continueButton(told).click({ timeout: 30000 });
    await expect(told.getByText(friendEnded)).toBeVisible({ timeout: 30000 });
    await told.getByRole('button', { name: 'Game library' }).click();
    await expect(told.getByRole('button', { name: 'Play with friends' })).toBeVisible();
    await told.waitForTimeout(1000);
    await told.reload();
    await told.waitForTimeout(1000);
    await expect(continueButton(told)).toHaveCount(0);
    await host.close();
    await guest.close();
});

test('two guests play, rematch and end without both pages open, and return through the library', async ({ browser }) => {
    test.setTimeout(240000);
    const host = await browser.newContext();
    const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const hosting = await host.newPage();
    const visiting = await guest.newPage();
    await visiting.goto(await openPrivateLobby(hosting, checkersTitle));
    await visiting.getByRole('button', { name: 'Join private table' }).click();
    await playApart(host, guest);
    await resignAndOfferRematch(host);
    await takeRematch(guest);

    const ending = await continueGame(host);
    await endGame(ending);
    await expect(continueButton(ending)).toHaveCount(0);

    const told = await guest.newPage();
    await told.goto('/');
    await continueButton(told).click({ timeout: 30000 });
    await expect(told.getByRole('alert')).toHaveText('Cannot resume this table. It was ended, or its time is over.', {
        timeout: 30000
    });
    await told.goto('/');
    await expect(told.getByRole('button', { name: 'Play with friends' })).toBeVisible();
    await told.waitForTimeout(1000);
    await expect(continueButton(told)).toHaveCount(0);
    await host.close();
    await guest.close();
});

test('a friend who has the game open sees at once that it was ended', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
    await endGame(guest);
    await expect(host.getByText(friendEnded)).toBeVisible({ timeout: 15000 });
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.getByRole('button', { name: 'Join with code' }).click();
    await expect(host.getByText(/Signed in as/)).toBeVisible();
    await expect(continueButton(host)).toHaveCount(0);
    await Promise.all([host.close(), guest.close()]);
});

/** The host asks for the end of the game and presses the way back before the answer, which waits for `release`. */
async function leaveDuringEnd(host: Page, answer: (transfer: Route, release: Promise<void>) => Promise<void>) {
    const asked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await host.route('**/owner/transfer/**', async (route) => {
        asked.resolve();
        await answer(route, release.promise);
    });
    await host.getByRole('button', { name: 'End game' }).click();
    await host.getByRole('button', { name: 'End for both' }).click();
    await asked.promise;
    await host.getByRole('button', { name: 'Game library' }).click();
    await expect(host.getByText('Leaving the table…')).toBeVisible();
    return release;
}

const unconfirmed =
    'The server did not confirm that the table ended. If it did not end, you find it under Continue in the library.';

test('a player who leaves while the game ends goes on once the server answered', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    const release = await leaveDuringEnd(host, async (route, released) => {
        await released;
        await route.continue();
    });
    release.resolve();
    await expect(guest.getByText(friendEnded)).toBeVisible({ timeout: 15000 });
    await host.getByRole('button', { name: 'Join with code' }).click();
    await expect(host.getByText(/Signed in as/)).toBeVisible();
    await expect(host.getByText('already open in another tab', { exact: false })).toHaveCount(0);
    await Promise.all([host.close(), guest.close()]);
});

test('a player whose end failed while leaving reads so, and is away from the game in another lobby', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    const release = await leaveDuringEnd(host, async (route, released) => {
        await released;
        await route.fulfill({ status: 403, json: { error: 'refused' } });
    });
    release.resolve();
    await expect(host.getByText(unconfirmed)).toBeVisible();
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.getByRole('button', { name: 'Play with friends' }).click();
    await expect(host.getByText(/Signed in as/)).toBeVisible();
    await expect(guest.getByText(friendAway)).toBeVisible({ timeout: 15000 });
    await continueButton(host).click();
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    await Promise.all([host.close(), guest.close()]);
});

test('a silent server holds the player for three seconds, and a sign-out after that keeps the way back', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const { host: account } = await startTable(host, guest);
    // The server hands the game over, and only its answer is late.
    const release = await leaveDuringEnd(host, async (route, released) => {
        const response = await route.fetch();
        await released;
        await route.fulfill({ response });
    });
    await expect(host.getByText(unconfirmed)).toBeVisible();
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.getByRole('button', { name: 'Join with code' }).click();
    await host.getByRole('button', { name: 'Sign out' }).click();
    await expect(host.getByLabel('Username')).toBeVisible();
    release.resolve();
    await signIn(host, account);
    await continueButton(host).click({ timeout: 30000 });
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    await host.unroute('**/owner/transfer/**');
    await endGame(host);
    await expect(guest.getByText(friendEnded)).toBeVisible({ timeout: 15000 });
    await Promise.all([host.close(), guest.close()]);
});

test('another table leaves the running game alone', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.getByRole('button', { name: /^Choose game: Chess|Chess/ }).first().click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await host.getByRole('button', { name: 'Create table' }).click();
    await expect(host.getByRole('heading', { name: 'Share with one friend' })).toBeVisible({ timeout: 15000 });
    await host.getByRole('button', { name: 'Game library' }).click();
    await play(guest, ['b6', 'a5']);
    await continueButton(host).click();
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5'], { timeout: 20000 });
    await expect(guest.getByText('● Your friend is here')).toBeVisible({ timeout: 15000 });
    await Promise.all([host.close(), guest.close()]);
});
