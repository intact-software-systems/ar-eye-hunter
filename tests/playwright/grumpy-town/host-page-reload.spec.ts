import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/** Until the reloaded page is back in its town, somebody hosts and both show the round without a pause. */
const ROUND_GOES_ON_WITHIN_MS = 25_000;

interface GuestTown {
    readonly contexts: readonly BrowserContext[];
    readonly host: Page;
    readonly guest: Page;
}

/** Both players are guests, whose ids are random. The lower one is asked first when a town loses its host. */
async function openTown(browser: Browser, firstInLine: 'host' | 'guest'): Promise<GuestTown> {
    for (;;) {
        const contexts = [await browser.newContext(), await browser.newContext()];
        const [host, guest] = [await contexts[0].newPage(), await contexts[1].newPage()];
        const hostId = readPlayerId(host);
        const guestId = readPlayerId(guest);
        await host.goto('/');
        await host.getByRole('button', { name: 'Start a game', exact: true }).click();
        const invitation = host.getByLabel('Guest invitation link');
        await expect(invitation).toHaveValue(/guest#/, { timeout: 20_000 });
        await guest.goto(await invitation.inputValue());
        await guest.getByRole('button', { name: 'Join this town', exact: true }).click();
        await expect(host.getByText('2 players')).toBeVisible({ timeout: 20_000 });
        if ((await hostId < await guestId) === (firstInLine === 'host')) {
            return { contexts, host, guest };
        }
        await Promise.all(contexts.map((context) => context.close()));
    }
}

async function readPlayerId(page: Page): Promise<string> {
    const request = await page.waitForRequest(/\/clients\/guest-[0-9a-f]+/, { timeout: 40_000 });
    return /\/clients\/(guest-[0-9a-f]+)/.exec(request.url())![1];
}

async function startRound({ host, guest }: GuestTown): Promise<string> {
    await host.getByRole('button', { name: 'Host match', exact: true }).click();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready', exact: true }).click({ timeout: 20_000 });
    }
    await host.getByRole('button', { name: 'Start round', exact: true }).click();
    for (const page of [host, guest]) {
        await expect(page.locator('#online-game')).toHaveAttribute('data-phase', 'playing', { timeout: 20_000 });
    }
    return await guest.locator('#online-game').getAttribute('data-match-id') ?? '';
}

for (const firstInLine of ['host', 'guest'] as const) {
    test(`the round goes on after the host loads its page again, with the ${firstInLine} first in line to host`, async ({ browser }) => {
        test.setTimeout(240_000);
        const town = await openTown(browser, firstInLine);
        try {
            const matchId = await startRound(town);

            await town.host.reload();

            for (const page of [town.host, town.guest]) {
                const game = page.locator('#online-game');
                await expect(game).toHaveAttribute('data-match-id', matchId, { timeout: ROUND_GOES_ON_WITHIN_MS });
                await expect(game).toHaveAttribute('data-phase', 'playing');
                await expect(page.locator('#round-status')).not.toContainText('Connection paused', {
                    timeout: ROUND_GOES_ON_WITHIN_MS
                });
            }
        }
        finally {
            await Promise.all(town.contexts.map((context) => context.close()));
        }
    });
}
