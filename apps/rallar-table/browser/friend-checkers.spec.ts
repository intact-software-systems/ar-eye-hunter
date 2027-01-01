import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { checkersTitle, createInvitation, openPrivateLobby, play, startTable, takePrivateSeat } from './players.ts';

const friendAway = 'Your friend is away. The game waits for them, and your own move still counts.';
const friendEnded = 'Your friend ended the game. The table has closed.';
const continueButton = (page: Page) => page.getByRole('button', { name: 'Continue Checkers' });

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

async function endGame(page: Page) {
    await page.getByRole('button', { name: 'End game' }).click();
    await page.getByRole('button', { name: 'End for both' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible({ timeout: 30000 });
}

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
    const invitation = await openPrivateLobby(hosting, checkersTitle);
    await takePrivateSeat(visiting, invitation);
    for (const page of [visiting, hosting]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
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
