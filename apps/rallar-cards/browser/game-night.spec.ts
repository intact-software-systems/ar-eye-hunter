import { expect, test, type Page, type Request } from '@playwright/test';

import { dealAndCheck, playTrick, selectPass } from './hand.ts';
import { Recovery } from './recovery.ts';

const hostOrigin = 'http://127.0.0.1:5281';
const cardsOrigin = 'http://127.0.0.1:5381';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 30000 });

test('a Table evening accepts one Hearts result across origins and rejects an old launch after release', async ({ page: host, browser }) => {
    test.setTimeout(720000);
    const server = new Recovery();
    const guests: Page[] = [];
    try {
        await server.start();
        const invitation = await createEvening(host);
        for (const name of ['Bea', 'Cam', 'Dan', 'Eli', 'Finn']) {
            const guest = await browser.newPage();
            guests.push(guest);
            await guest.goto(invitation);
            await guest.getByLabel('Display name').fill(name);
            await guest.getByRole('button', { name: 'Join', exact: true }).click();
            await expectLobby(guest);
        }
        const [opponent, ...players] = guests;
        await choose(host, 'Checkers');
        await choose(opponent, 'Checkers');
        await host.getByRole('button', { name: /^c3 / }).click();
        await host.getByRole('button', { name: /^d4 / }).click();
        await expect(opponent.getByText('Your turn', { exact: true })).toBeVisible();
        const launch = await enterCards(players);
        await dealAndCheck(players);
        await Promise.all(players.map(selectPass));
        await Promise.all(players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
        await playTrick(players);
        await players[0].reload();
        await expect(players[0].getByText('Last trick')).toBeVisible();
        await server.finish(players);
        await players[0].getByRole('link', { name: 'Return to Game Night' }).click();
        await expectLobby(players[0]);
        await acceptResult(host, server);
        await expect(players[0].getByText(/Evening points/)).toBeVisible();
        await host.getByRole('button', { name: 'Release Hearts' }).click();
        await expect(players[1].getByText('Last trick')).toHaveCount(0);
        const replay = await players[1].request.fetch(launch);
        expect(replay.ok()).toBe(false);
        expect(await replay.text()).not.toContain('accessToken');
    }
    finally {
        await Promise.all(guests.map((guest) => guest.close()));
        await server.dispose();
    }
});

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
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible({ timeout: 45000 });
    expect(new URL(page.url()).origin).toBe(hostOrigin);
}

async function choose(page: Page, game: string) {
    await page.getByRole('button', { name: 'Play ' + game, exact: true }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

async function enterCards(players: readonly Page[]) {
    const [first] = players;
    for (const player of players) {
        await choose(player, 'Hearts');
    }
    const launch = first.waitForRequest((request) => request.url().includes('/event/launch/redeem'));
    for (const player of players) {
        await player.getByRole('button', { name: 'Open Hearts' }).click();
        await expect(player.getByText(/players connected/)).toBeVisible({ timeout: 40000 });
        const url = new URL(player.url());
        expect(url.origin).toBe(cardsOrigin);
        expect(url.hash).toBe('');
    }
    const request = await launch;
    expect(await request.headerValue('authorization')).toBeNull();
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
    await expect(host.getByText('Hearts result accepted')).toBeVisible({ timeout: 45000 });
}
