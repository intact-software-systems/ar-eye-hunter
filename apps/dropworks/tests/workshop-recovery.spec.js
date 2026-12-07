import { createHash, randomBytes, randomUUID } from 'node:crypto';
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

async function disconnectTransportsWhenOffline(page) {
    // Chromium keeps existing sockets open during network emulation.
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
        });
    });
}

async function electedHost(players) {
    const status = () => Promise.all(players.map(page => page.locator('#room-status').innerText()));
    await expect.poll(async () => (await status()).filter(value => value.includes('You host')).length,
        { timeout: 90000 }).toBe(1);
    return players[(await status()).findIndex(value => value.includes('You host'))];
}

workshopTest('four browsers finish a frozen drop after host loss and the returning owner sees the agreed poses', async ({ baseURL, player }) => {
    test.setTimeout(230000);
    const host = await player(baseURL, async page => {
        await disconnectTransportsWhenOffline(page);
        await tapShape(page);
    });
    const invite = await host.locator('#invite').inputValue();
    const guests = [];
    for (let i = 0; i < 3; i++) guests.push(await player(invite));
    for (const page of [host, ...guests]) {
        await expect(page.locator('#room-status')).toContainText('4/4');
        await page.getByRole('button', { name: 'Ready to drop' }).click();
    }
    await expect(guests[0].locator('#phase')).toHaveText('Under way', { timeout: 20000 });
    await host.context().setOffline(true);
    const successor = await electedHost(guests);
    await expect(successor.locator('#outcome')).toBeVisible({ timeout: 60000 });
    const result = await successor.locator('#outcome').innerText();
    await host.context().setOffline(false);
    for (const page of [host, ...guests]) {
        await expect(page.locator('#room-status')).toContainText('4/4', { timeout: 35000 });
        await expect(page.locator('#phase')).toHaveText('Drop finished');
        await expect(page.locator('#outcome')).toHaveText(result);
        await expect(page.locator('#count')).toHaveText('1 shape');
    }
    await expect(host.locator('#surprise')).toBeDisabled();
    await expectSharedPoses(successor, [host, ...guests.filter(page => page !== successor)]);
    // A second handoff after the result has been committed must keep that result.
    await successor.context().close();
    const remaining = [host, ...guests.filter(page => page !== successor)];
    const next = await electedHost(remaining);
    await expect(next.locator('#phase')).toHaveText('Drop finished');
    await expect(next.locator('#outcome')).toHaveText(result);
    await next.getByRole('button', { name: 'Edit & retry' }).click();
    for (const page of remaining) {
        await expect(page.locator('#phase')).toHaveText('Drawing');
        await expect(page.locator('#count')).toHaveText('1 shape');
    }
});

workshopTest('a successor preserves confirmed ink and clears ready votes before drawing resumes', async ({ baseURL, player }) => {
    test.setTimeout(145000);
    const host = await player(baseURL);
    const invite = await host.locator('#invite').inputValue();
    const first = await player(invite);
    const second = await player(invite);
    await tapShape(first);
    await expect(host.locator('#count')).toHaveText('1 shape');
    await first.getByRole('button', { name: 'Ready to drop' }).click();
    await expect(host.locator('#room-status')).toContainText('1 ready');
    await host.context().close();
    const successor = await electedHost([first, second]);
    for (const page of [first, second]) {
        await expect(page.locator('#room-status')).toContainText('2/4 players · 0 ready');
        await expect(page.locator('#count')).toHaveText('1 shape');
    }
    await tapShape(second, 4);
    await expect(first.locator('#count')).toHaveText('2 shapes');
    await successor.locator('#surprise').click();
    for (const page of [first, second]) await expect(page.locator('#count')).toHaveText('0 shapes');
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

test('a player invited to a pre-checkpoint workshop can return to solo and start a fresh room', async ({ page, request }) => {
    const scope = '/api/state/apps/dropworks/workspaces/default';
    const invite = randomBytes(32).toString('hex');
    const created = await request.post(scope + '/temporary-rooms/requests/' + randomUUID(), {
        data: { capacity: 4, guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: createHash('sha256').update(invite).digest('hex') }
    });
    expect(created.status()).toBe(200);
    const { room, access } = await created.json();
    const bound = await request.put(scope + '/groups/' + room.groupId + '/requests/' + randomUUID(), {
        headers: { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId },
        data: { metadata: { roomDocumentGeneration: 1 } }
    });
    expect(bound.status()).toBe(200);

    await page.goto('/#' + new URLSearchParams({ room: room.groupId, invite }));
    await page.getByRole('button', { name: 'Join shared workshop' }).click();
    await expect(page.locator('#room-status')).toContainText(/older drawing format/i);
    await page.getByRole('button', { name: 'Back to solo' }).click();
    await page.getByRole('button', { name: 'Start shared workshop' }).click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 25000 });
});
