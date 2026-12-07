import { expect, test } from '@playwright/test';
import { expectSharedPoses } from './expect-shared-poses.js';

const workshopTest = test.extend({
    player: async ({ browser }, use) => {
        const contexts = [];
        try {
            await use(async (url, setup) => {
                const context = await browser.newContext({
                    viewport: { width: 830, height: 700 },
                    ignoreHTTPSErrors: process.env.DROPWORKS_TEST_SELF_SIGNED === '1'
                });
                contexts.push(context);
                const page = await context.newPage();
                expect((await page.goto(url)).ok()).toBe(true);
                if (setup) await setup(page);
                await page.locator('#multiplayer').click();
                await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: 25000 });
                return page;
            });
        } finally {
            await Promise.all(contexts.map(context => context.close()));
        }
    }
});

async function tapShape(page, i = 0) {
    const canvas = page.locator('#drawing');
    const board = await canvas.boundingBox();
    await canvas.click({ position: { x: board.width * (.2 + i * .035), y: board.height * .3 } });
}

workshopTest('four players compete for the last slot, release it, and keep a departing player’s finished ink', async ({ baseURL, player }) => {
    test.setTimeout(150000);
    const host = await player(baseURL, async page => {
        for (let i = 0; i < 15; i++) await tapShape(page, i);
        await expect(page.locator('#count')).toHaveText('15 shapes');
    });
    const invite = await host.locator('#invite').inputValue();
    const first = await player(invite);
    const second = await player(invite);
    const fourth = await player(invite);
    const players = [host, first, second, fourth];
    await expect(host.locator('#room-status')).toContainText('4/4');
    for (const page of players) await expect(page.locator('#count')).toHaveText('15 shapes');
    for (const page of [first, second]) {
        const board = await page.locator('#drawing').boundingBox();
        await page.mouse.move(board.x + board.width * .5, board.y + board.height * .35);
        await page.mouse.down();
    }
    const whoLost = () => Promise.all([first, second].map(page => page.locator('#status').innerText()))
        .then(statuses => statuses.findIndex(status => /board full/i.test(status)));
    await expect.poll(whoLost).not.toBe(-1);
    const [loser, winner] = await whoLost() === 0 ? [first, second] : [second, first];
    await loser.mouse.up();
    await winner.locator('#drawing').dispatchEvent('pointercancel', { pointerId: 1 });
    await winner.mouse.up();
    await expect(async () => {
        await tapShape(loser);
        await expect(host.locator('#count')).toHaveText('16 shapes', { timeout: 1000 });
    }).toPass({ timeout: 12000 });
    await loser.getByRole('button', { name: 'Ready to drop' }).click();
    await loser.getByRole('button', { name: 'Keep drawing' }).click();
    for (const page of players.filter(page => page !== loser)) {
        await page.getByRole('button', { name: 'Ready to drop' }).click();
    }
    await expect(host.locator('#room-status')).toContainText('3 ready');
    await loser.context().close();
    await expect(host.locator('#outcome')).toBeVisible({ timeout: 60000 });
    for (const page of players.filter(page => page !== loser)) {
        await expect(page.locator('#count')).toHaveText('16 shapes');
        await expect(page.locator('#outcome')).toHaveText(await host.locator('#outcome').innerText());
    }
});

workshopTest('the host finishes a frozen drop offline and a mid-drop reload reopens the original drawing', async ({ baseURL, player }) => {
    test.setTimeout(150000);
    const host = await player(baseURL, async page => {
        // Chromium's offline emulation leaves established sockets open. Cut both
        // live carriers when the device goes offline, as a lost Wi-Fi link would.
        await page.evaluate(() => {
            const sockets = new Set();
            const peers = new Set();
            window.WebSocket = class extends WebSocket {
                constructor(...args) {
                    super(...args);
                    sockets.add(this);
                    this.addEventListener('close', () => sockets.delete(this), { once: true });
                }
            };
            window.RTCPeerConnection = class extends RTCPeerConnection {
                constructor(...args) { super(...args); peers.add(this); }
            };
            window.addEventListener('offline', () => {
                for (const socket of sockets) socket.close();
                for (const peer of peers) peer.close();
                peers.clear();
            }, { once: true });
        });
        await tapShape(page);
    });
    const guest = await player(await host.locator('#invite').inputValue());
    const ready = async () => {
        await host.getByRole('button', { name: 'Ready to drop' }).click();
        await guest.getByRole('button', { name: 'Ready to drop' }).click();
        await expect(guest.locator('#phase')).toHaveText('Under way', { timeout: 20000 });
    };
    await ready();
    const frozenAttempt = () => host.evaluate(() => {
        const room = new URLSearchParams(location.hash.slice(1)).get('room');
        const { state } = JSON.parse(localStorage.getItem('dropworks.v3.' + room));
        return { epoch: state.epoch, sequence: state.frozenSequence };
    });
    const original = await frozenAttempt();
    await host.context().setOffline(true);
    await expect(guest.locator('#room-status')).toContainText(/waiting for.*host/i, { timeout: 20000 });
    await expect(host.locator('#outcome')).toBeVisible({ timeout: 60000 });
    const finished = await host.locator('#outcome').innerText();
    await host.context().setOffline(false);
    await expect(guest.locator('#outcome')).toHaveText(finished, { timeout: 25000 });
    await expectSharedPoses(host, [guest]);
    expect(await frozenAttempt()).toEqual(original);
    await host.getByRole('button', { name: 'Edit & retry' }).click();
    await expect(guest.locator('#phase')).toHaveText('Drawing');
    await ready();
    await host.reload();
    await host.locator('#multiplayer').click();
    for (const page of [host, guest]) {
        await expect(page.locator('#phase')).toHaveText('Drawing', { timeout: 25000 });
        await expect(page.locator('#count')).toHaveText('1 shape');
    }
});

workshopTest('host reload recovers a guest finish committed before its notification and accepts it once', async ({ baseURL, player }) => {
    const host = await player(baseURL);
    const guest = await player(await host.locator('#invite').inputValue());
    await expect(guest.locator('#room-status')).toContainText('2/4');
    const durable = Promise.withResolvers();
    const release = Promise.withResolvers();
    const accepted = new Set();
    host.on('response', async response => {
        if (!response.url().endsWith('/api/crdt/catch-up') || !response.ok()) return;
        const body = await response.json().catch(() => null);
        for (const record of body?.result?.page?.records ?? []) {
            const entry = record.update.payload.operations[0]?.value;
            if (record.document.documentType === 'dropworks-board-v1' && entry.kind === 'accepted') {
                accepted.add(record.append.appendSequence);
            }
        }
    });
    await guest.route('**/api/crdt/catch-up', async route => {
        const response = await route.fetch();
        const body = await response.json();
        if (body.result?.page?.records.some(record => record.document.documentType === 'dropworks-contribution-v1' &&
            record.update.payload.operations[0]?.value?.kind === 'finish')) {
            durable.resolve();
            await release.promise;
        }
        await route.fulfill({ response });
    });
    try {
        await tapShape(guest);
        await durable.promise;
        await expect(host.locator('#count')).toHaveText('0 shapes');
        await host.reload();
        await host.locator('#multiplayer').click();
        await expect(host.locator('#count')).toHaveText('1 shape', { timeout: 20000 });
    } finally {
        release.resolve();
        await guest.unrouteAll({ behavior: 'wait' });
    }
    await expect(guest.locator('#drawing')).toHaveAttribute('aria-busy', 'false', { timeout: 20000 });
    await expect(guest.locator('#count')).toHaveText('1 shape');
    await expect(guest.locator('#undo')).toBeEnabled();
    expect(accepted.size).toBe(1);
});
