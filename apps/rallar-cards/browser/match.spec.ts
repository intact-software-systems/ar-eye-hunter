import { expect, test, type Page } from '@playwright/test';

import { installPageVisibility, setPageVisibility } from '../../../tests/playwright/page-visibility.ts';
import { CardPlayers } from './card-players.ts';
import {
    dealAndCheck,
    handButtons,
    playCard,
    playTrick,
    readHand,
    selectPass,
    waitForTurn
} from './hand.ts';
import { LocalApi } from './local-api.ts';
import { checkWatcher, leaveAndHost, removeWatcher } from './privacy.ts';

const lockedPhoneMs = 90_000;

// A failed match can leave private links and hands behind.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

let api: LocalApi;
test.beforeEach(async () => {
    test.setTimeout(900_000);
    api = new LocalApi();
    await api.start();
});
test.afterEach(async () => {
    await api.dispose();
});

test('four guests play Hearts from the deal to another match, through a locked phone, a restart and a reload', async ({ browser, page }) => {
    const gameRequests: string[] = [];
    const openPage = async () => {
        const opened = await browser.newPage({ viewport: { width: 390, height: 800 } });
        await opened.addInitScript(installPageVisibility);
        return opened;
    };
    const guests = [await openPage(), await openPage(), await openPage()];
    const players = [page, ...guests];
    const watcher = await openPage();
    for (const player of [...players, watcher]) {
        player.on('request', (request) => {
            if (request.url().includes('/api/games/')) {
                gameRequests.push(request.url());
            }
        });
    }
    try {
        const watchLink = await seatPlayers(page, guests);
        await dealAndCheck(players);
        await watcher.goto(watchLink);
        await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
        await checkWatcher(watcher);

        await passThroughRestart(players);
        await playThroughLostAnswer(players);
        await playBesideLockedPhone(players);

        const hands = await Promise.all(players.map(readHand));
        const table = await CardPlayers.reload(players);
        for (const [index, player] of players.entries()) {
            await expect(handButtons(player)).toHaveCount(hands[index].length);
            expect(await readHand(player)).toEqual(hands[index]);
        }
        await table.finishMatch();
        await expect(watcher.getByText(/(South|West|North|East) wins/)).toBeVisible();
        await expect(watcher.getByRole('button', { name: 'Play again' })).toHaveCount(0);

        await page.getByRole('button', { name: 'Play again' }).click();
        await dealAndCheck(players);
        for (const player of [...players, watcher]) {
            await expect(player.getByText('0 / 0', { exact: false })).toHaveCount(4);
        }
        await removeWatcher(page, watcher);
        await leaveAndHost(guests[0]);
        expect(gameRequests).toEqual([]);
    }
    finally {
        await Promise.all([watcher, ...guests].map((guest) => guest.close()));
    }
});

/** Hosts a room, lets the guests in by the private link and returns the watch link. */
async function seatPlayers(host: Page, guests: readonly Page[]): Promise<string> {
    await host.goto('/');
    await expect(host.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(host.locator('input[type="password"]')).toHaveCount(0);
    await host.getByRole('button', { name: 'Host Hearts' }).click();
    await host.getByText('Invite players').click();
    const link = await host.getByLabel('Private link').inputValue();
    await host.getByText('Invite one watcher').click();
    const watchLink = await host.getByLabel('Watch link').inputValue();
    for (const guest of guests) {
        await expect(host.getByText('Waiting for four players')).toBeVisible();
        await guest.goto(link);
        await guest.getByRole('button', { name: 'Join game' }).click();
        await expect(guest.getByRole('link', { name: 'Exit game' })).toBeVisible();
        await expect(guest.getByText('Connecting…')).toHaveCount(0);
    }
    return watchLink;
}

/** One player passed when the API restarts. Every page comes back to its seat, and the pass still counts. */
async function passThroughRestart(players: readonly Page[]) {
    const [first, ...others] = players;
    await selectPass(first);
    await first.getByRole('button', { name: 'Confirm pass' }).click();
    await expect(first.getByText(/Pass confirmed/)).toBeVisible();
    const urls = players.map((player) => player.url());
    await Promise.all(players.map((player) => player.goto('about:blank')));
    await api.restart();
    await Promise.all(players.map((player, index) => player.goto(urls[index])));
    await expect(first.getByText(/Pass confirmed/)).toBeVisible({ timeout: 25000 });
    await Promise.all(others.map(selectPass));
    await Promise.all(others.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
    for (const player of players) {
        await expect(player.getByText('Whoever has the 2 of clubs starts')).toBeVisible();
    }
}

/** The answer to the opening card gets lost on its way. The page asks again, and the card counts once. */
async function playThroughLostAnswer(players: readonly Page[]) {
    const opener = await waitForTurn(players);
    await opener.route('**/move-list/requests/*', async (route) => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
    }, { times: 1 });
    await playCard(opener);
    for (const player of players) {
        await expect(player.getByRole('group', { name: 'Current trick' })).toContainText('2 of clubs');
    }
    for (let play = 1; play < 4; play++) {
        await playCard(await waitForTurn(players));
    }
    await expect(opener.getByText('Last trick')).toBeVisible();
    await expect(opener.getByRole('alert')).toHaveCount(0);
}

/** A phone is locked for longer than its connection lasts. The others play on until it is that player's turn. */
async function playBesideLockedPhone(players: readonly Page[]) {
    const onTurn = await waitForTurn(players);
    const phone = players.findLast((player) => player !== onTurn)!;
    const others = players.filter((player) => player !== phone);
    await setPageVisibility(phone, 'hidden');
    const lockedAtMs = Date.now();
    await expect(others[0].getByText(/Another player is away/)).toBeVisible({ timeout: 30000 });
    let cardsPlayed = 0;
    for (let player = await waitForOther(others); player; player = await waitForOther(others)) {
        await playCard(player);
        cardsPlayed++;
    }
    expect(cardsPlayed).toBeGreaterThan(0);
    await phone.waitForTimeout(lockedPhoneMs - (Date.now() - lockedAtMs));
    await setPageVisibility(phone, 'visible');
    await expect(phone.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(others[0].getByText(/Another player is away/)).toHaveCount(0);
    await playCard(phone);
    await playTrick(players);
    await expect(phone.getByText(/Connection lost|is away/)).toHaveCount(0);
}

function waitForOther(others: readonly Page[]): Promise<Page | undefined> {
    return waitForTurn(others).catch(() => undefined);
}
