import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { installPageVisibility, setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import {
    host,
    join,
    moveChecker,
    openCheckers,
    resignCheckers,
    returnToNight,
    takeSeat
} from './evening.ts';

const quietMoves = [['c3', 'b4'], ['h6', 'g5'], ['b2', 'c3'], ['g7', 'h6']] as const;

interface ClosedPage {
    readonly context: BrowserContext;
    readonly url: string;
}

test('a short game of Checkers asks the server only for its moves and its result', async ({ browser, page }) => {
    const guest = await seatBoth(page, await browser.newPage({ viewport: { width: 375, height: 700 } }));
    const addresses: string[] = [];
    [page, guest].forEach((player) => watchApiRequests(player, addresses));
    const { red, ivory } = await openCheckers(page, guest);
    console.log('Requests to enter', countEach(addresses));
    const entering = addresses.length;
    const startedAtMs = Date.now();
    for (const [index, [from, to]] of quietMoves.entries()) {
        const [player, opponent] = index % 2 === 0 ? [red, ivory] : [ivory, red];
        await moveChecker(player, from, to);
        await expect(opponent.getByText('Your turn', { exact: true })).toBeVisible();
        // A player thinks.
        await page.waitForTimeout(10_000);
    }
    await resignCheckers(ivory, red);
    console.log('Requests of the game in', Date.now() - startedAtMs, 'ms', countEach(addresses.slice(entering)));
    expect(addresses.filter((address) => address.includes('/api/games/'))).toEqual([]);
    // The opening, which both pages may send at the same moment, four moves, the resignation and two reports.
    expect([8, 9]).toContain(addresses.filter((address) => /^POST .*\/move-list\//u.test(address)).length);
    // Each page reads once on arrival, and at most once for each of those eight changes.
    expect(addresses.filter((address) => /^GET .*\/move-list$/u.test(address)).length).toBeLessThanOrEqual(18);

    await returnToNight([red, ivory]);
    await page.getByRole('button', { name: 'Collect Checkers result' }).click();
    for (const [player, points] of [[ivory, 1], [red, 0]] as const) {
        await expect(player.getByText('Checkers result agreed by the players')).toBeVisible();
        await expect(player.getByText('Evening points · ' + points, { exact: true })).toBeVisible();
    }
    await guest.close();
});

test('one page or both may close during a game and come back to the whole board', async ({ browser, page }) => {
    const guest = await seatBoth(page, await (await browser.newContext()).newPage());
    let { red, ivory } = await openCheckers(page, guest);

    const closedIvory = await closePage(ivory);
    await expect(red.getByText(/Your opponent is away/)).toBeVisible();
    await moveChecker(red, 'c3', 'b4');
    await expect(red.getByText('Opponent’s turn')).toBeVisible();
    ivory = await reopenPage(closedIvory);
    await expect(ivory.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(red.getByText(/Your opponent is away/)).toHaveCount(0);

    const closed = [await closePage(red), await closePage(ivory)];
    [red, ivory] = [await reopenPage(closed[0]), await reopenPage(closed[1])];
    for (const player of [red, ivory]) {
        await expect(player.getByRole('button', { name: /^b4 red/ })).toBeVisible();
    }
    await moveChecker(ivory, 'h6', 'g5');
    await expect(red.getByText('Your turn', { exact: true })).toBeVisible();
    await resignCheckers(ivory, red);
});

test('a player who locks the phone finds the opponent’s move without touching the page', async ({ browser, page }) => {
    await page.addInitScript(installPageVisibility);
    const guest = await browser.newPage();
    await guest.addInitScript(installPageVisibility);
    await seatBoth(page, guest);
    const { red, ivory } = await openCheckers(page, guest);

    await setPageVisibility(ivory, 'hidden');
    await expect(red.getByText(/Your opponent is away/)).toBeVisible();
    await moveChecker(red, 'c3', 'b4');
    await expect(red.getByText('Opponent’s turn')).toBeVisible();
    await setPageVisibility(red, 'hidden');
    await setPageVisibility(ivory, 'visible');
    await expect(ivory.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(ivory.getByText(/Your opponent is away/)).toBeVisible();
    await moveChecker(ivory, 'h6', 'g5');
    await expect(ivory.getByText('Opponent’s turn')).toBeVisible();
    await setPageVisibility(red, 'visible');
    await expect(red.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(red.getByText(/Connection lost|is away/)).toHaveCount(0);
    await resignCheckers(ivory, red);
});

async function seatBoth(page: Page, guest: Page): Promise<Page> {
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await takeSeat(page, 'Checkers');
    await takeSeat(guest, 'Checkers');
    return guest;
}

/** The browser keeps the player's seat, as it does when a phone closes the tab. */
async function closePage(player: Page): Promise<ClosedPage> {
    const closed = { context: player.context(), url: player.url() };
    await player.close();
    return closed;
}

async function reopenPage({ context, url }: ClosedPage): Promise<Page> {
    const player = await context.newPage();
    await player.goto(url);
    return player;
}

function watchApiRequests(player: Page, addresses: string[]): void {
    player.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/api/')) {
            addresses.push(request.method() + ' ' + pathname);
        }
    });
}

/** How often each address was asked, without the ids in it. */
function countEach(addresses: readonly string[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const address of addresses) {
        const kind = address.replace(/[0-9a-f-]{20,}/gu, '*');
        counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return counts;
}
