import { expect, test, type Page, type Request } from '@playwright/test';

import { checkPublicEntry } from './check-public-entry.ts';
import { dealAndCheck, playTrick, selectPass } from './hand.ts';
import { finishUninterruptedHand, Recovery } from './recovery.ts';

const hostOrigin = 'http://127.0.0.1:5281';
const cardsOrigin = 'http://127.0.0.1:5381';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 60000 });

test('a Table evening accepts one Hearts result across origins and rejects an old launch after release', async ({ page: host, browser }) => {
    test.setTimeout(1100000);
    const server = new Recovery();
    const guests: Page[] = [];
    try {
        await server.start();
        const invitation = await createEvening(host);
        const join = async (name: string) => {
            const context = await browser.newContext({ baseURL: cardsOrigin });
            const guest = await context.newPage();
            guests.push(guest);
            await guest.goto(invitation);
            await guest.getByLabel('Display name').fill(name);
            await guest.getByRole('button', { name: 'Join', exact: true }).click();
            await expectLobby(guest);
            return guest;
        };
        const { players, launch } = await admitPlayers(join);
        const opponent = await join('Bea');
        await chooseCheckers(host);
        await chooseCheckers(opponent);
        const points = await playBothGames(players, host, opponent);
        await finishUninterruptedHand(players);
        await players[0].getByRole('link', { name: 'Return to Game Night' }).click();
        await expectLobby(players[0]);
        await acceptResult(host, server);
        const score = players[0].getByText('Evening points · ' + points, { exact: true });
        await expect(score).toBeVisible({ timeout: 45000 });
        await expect(host.getByText('Evening points · 0', { exact: true })).toBeVisible();
        await host.getByRole('button', { name: 'Release Hearts' }).click();
        await expect(players[1].getByText('Last trick')).toHaveCount(0);
        await expect(host.getByText('Hearts result accepted')).toHaveCount(0);
        await expect(score).toBeVisible();
        const replay = await players[0].request.fetch(launch);
        expect(replay.ok()).toBe(false);
        expect((await replay.text()).includes('accessToken')).toBe(false);
    }
    finally {
        await Promise.all(guests.map((guest) => guest.context().close()));
        await server.dispose();
    }
});

async function admitPlayers(join: (name: string) => Promise<Page>) {
    const players: Page[] = [];
    let launch: Request | undefined;
    for (const name of ['Cam', 'Dan', 'Eli', 'Finn']) {
        const player = await join(name);
        await player.getByRole('button', { name: 'Play Hearts', exact: true }).click();
        const claim = player.getByRole('button', { name: 'Take seat' });
        await expect(claim).toBeVisible({ timeout: 45000 });
        if (!launch) {
            const landing = await player.context().newPage();
            try {
                await checkPublicEntry(landing);
            }
            finally {
                await landing.close();
            }
        }
        await claim.click();
        const request = await enterCards(player);
        launch ??= request;
        players.push(player);
    }
    if (!launch) {
        throw new Error('Missing Hearts launch.');
    }
    return { players, launch };
}

async function playBothGames(players: Page[], host: Page, opponent: Page) {
    await dealAndCheck(players);
    await Promise.all(players.map(selectPass));
    await Promise.all(players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
    await playTrick(players);
    await players[0].reload();
    await expect(players[0].getByText('Last trick')).toBeVisible({ timeout: 45000 });
    for (const page of [host, opponent]) {
        const reconnect = page.getByRole('button', { name: 'Reconnect', exact: true });
        if (await reconnect.isVisible()) {
            await reconnect.click();
        }
    }
    await host.getByRole('button', { name: /^c3 / }).click();
    await host.getByRole('button', { name: /^d4 / }).click();
    await expect(opponent.getByText('Your turn', { exact: true })).toBeVisible();
    // With the fixed deal South shoots the moon. Final totals are 0, 101, 102 and 103.
    const seat = await players[0].getByText(/You are /).innerText();
    const points = ['East', 'North', 'West', 'South'].findIndex((name) => seat.endsWith(name));
    expect(points).toBeGreaterThanOrEqual(0);
    return points;
}

async function createEvening(host: Page) {
    await host.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: hostOrigin });
    await host.goto(hostOrigin);
    await host.getByRole('button', { name: 'Host Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    await host.getByLabel('Two tables').check();
    await host.getByLabel('Game at Table 2').selectOption('hearts');
    await host.getByRole('button', { name: /^Create/ }).click();
    await host.getByRole('button', { name: 'Copy link' }).click();
    await expect.poll(() =>
        host.evaluate(async () =>
            (await navigator.clipboard.readText()).startsWith(location.origin + '/#rallar-event?')
        )
    ).toBe(true);
    return host.evaluate(() => navigator.clipboard.readText());
}

async function expectLobby(page: Page) {
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible({ timeout: 75000 });
    expect(new URL(page.url()).origin).toBe(hostOrigin);
}

async function chooseCheckers(page: Page) {
    await page.getByRole('button', { name: 'Play Checkers', exact: true }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

async function enterCards(player: Page) {
    const launch = player.waitForRequest((request) => request.url().includes('/event/launch/redeem'), {
        timeout: 75000
    });
    await player.getByRole('button', { name: 'Open Hearts' }).click();
    await expect(player.getByText(/players connected/)).toBeVisible({ timeout: 70000 });
    const url = new URL(player.url());
    expect(url.origin).toBe(cardsOrigin);
    expect(url.hash === '').toBe(true);
    const request = await launch;
    expect((await request.headerValue('authorization')) === null).toBe(true);
    return request;
}

async function acceptResult(host: Page, server: Recovery) {
    const lost = Promise.withResolvers<{ request: Request; revision: number; }>();
    await host.route('**/event/launch/collect', async (route) => {
        try {
            const response = await route.fetch();
            const { revision } = await response.json();
            expect(typeof revision).toBe('number');
            await route.abort();
            lost.resolve({ request: route.request(), revision });
        }
        catch (error) {
            lost.reject(error);
        }
    }, { times: 1 });
    await host.getByRole('button', { name: 'Collect Hearts result' }).click();
    const { request, revision } = await lost.promise;
    await server.restartServer();
    const repeated = await host.request.fetch(request);
    expect(await repeated.json()).toMatchObject({ revision });
    await host.reload();
    await expect(host.getByText('Hearts result accepted')).toBeVisible({ timeout: 75000 });
}
