import { expect, test } from '@playwright/test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
                if (setup) {
                    await setup(page);
                }
                await page.locator('#multiplayer').click();
                await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: 25000 });
                return page;
            });
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    }
});

async function tapShape(page, i = 0) {
    const canvas = page.locator('#drawing');
    const board = await canvas.boundingBox();
    await canvas.click({ position: { x: board.width * (.2 + i * .035), y: board.height * .3 } });
}

workshopTest(
    'four players compete for the last slot, release it, and keep a departing player’s finished ink',
    async ({ baseURL, player }) => {
        test.setTimeout(150000);
        const host = await player(baseURL, async (page) => {
            for (let i = 0; i < 15; i++) {
                await tapShape(page, i);
            }
            await expect(page.locator('#count')).toHaveText('15 shapes');
        });
        const invite = await host.locator('#invite').inputValue();
        const first = await player(invite);
        const second = await player(invite);
        const fourth = await player(invite);
        const players = [host, first, second, fourth];
        await expect(host.locator('#room-status')).toContainText('4/4');
        for (const page of players) {
            await expect(page.locator('#count')).toHaveText('15 shapes');
        }
        for (const page of [first, second]) {
            const board = await page.locator('#drawing').boundingBox();
            await page.mouse.move(board.x + board.width * .5, board.y + board.height * .35);
            await page.mouse.down();
        }
        const whoLost = () =>
            Promise.all([first, second].map((page) => page.locator('#status').innerText()))
                .then((statuses) => statuses.findIndex((status) => /board full/i.test(status)));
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
        for (const page of players.filter((page) => page !== loser)) {
            await page.getByRole('button', { name: 'Ready to drop' }).click();
        }
        await expect(host.locator('#room-status')).toContainText('3 ready');
        await loser.context().close();
        await expect(host.locator('#outcome')).toBeVisible({ timeout: 60000 });
        for (const page of players.filter((page) => page !== loser)) {
            await expect(page.locator('#count')).toHaveText('16 shapes');
            await expect(page.locator('#outcome')).toHaveText(await host.locator('#outcome').innerText());
        }
    }
);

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
            constructor(...args) {
                super(...args);
                peers.add(this);
            }
        };
        window.addEventListener('offline', () => {
            for (const socket of sockets) {
                socket.close();
            }
            for (const peer of peers) {
                peer.close();
            }
            peers.clear();
        });
    });
}

async function electedHost(players) {
    const status = () => Promise.all(players.map((page) => page.locator('#room-status').innerText()));
    await expect.poll(async () => (await status()).filter((value) => value.includes('You host')).length, {
        timeout: 90000
    }).toBe(1);
    return players[(await status()).findIndex((value) => value.includes('You host'))];
}

workshopTest(
    'four browsers finish a frozen drop after host loss and the returning owner sees the agreed poses',
    async ({ baseURL, player }) => {
        test.setTimeout(230000);
        const host = await player(baseURL, async (page) => {
            await disconnectTransportsWhenOffline(page);
            await tapShape(page);
        });
        const invite = await host.locator('#invite').inputValue();
        const guests = [];
        for (let i = 0; i < 3; i++) {
            guests.push(await player(invite));
        }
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
        await expectSharedPoses(successor, [host, ...guests.filter((page) => page !== successor)]);
        // A second handoff after the result has been committed must keep that result.
        await successor.context().close();
        const remaining = [host, ...guests.filter((page) => page !== successor)];
        const next = await electedHost(remaining);
        await expect(next.locator('#phase')).toHaveText('Drop finished');
        await expect(next.locator('#outcome')).toHaveText(result);
        await next.getByRole('button', { name: 'Edit & retry' }).click();
        for (const page of remaining) {
            await expect(page.locator('#phase')).toHaveText('Drawing');
            await expect(page.locator('#count')).toHaveText('1 shape');
        }
    }
);

workshopTest(
    'a successor preserves confirmed ink and clears ready votes before drawing resumes',
    async ({ baseURL, player }) => {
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
        for (const page of [first, second]) {
            await expect(page.locator('#count')).toHaveText('0 shapes');
        }
    }
);

workshopTest(
    'host reload recovers a guest finish committed before its notification and accepts it once',
    async ({ baseURL, player }) => {
        const host = await player(baseURL);
        const guest = await player(await host.locator('#invite').inputValue());
        await expect(guest.locator('#room-status')).toContainText('2/4');
        const durable = Promise.withResolvers();
        const release = Promise.withResolvers();
        const accepted = new Set();
        await host.route('**/groups/*/requests/*', async (route) => {
            const save = route.request().postDataJSON()?.roomCheckpoint;
            if (save?.value.seed.length !== 1) {
                return route.continue();
            }
            const response = await route.fetch();
            if (response.ok()) {
                accepted.add(save.value.seed[0].strokeId);
                durable.resolve();
                await release.promise;
            }
            await route.fulfill({ response }).catch(() => {});
        });
        try {
            await tapShape(guest);
            await durable.promise;
            await expect(host.locator('#count')).toHaveText('0 shapes');
            await host.reload();
            await host.locator('#multiplayer').click();
            await expect(host.locator('#count')).toHaveText('1 shape', { timeout: 20000 });
        }
        finally {
            release.resolve();
            await host.unrouteAll({ behavior: 'wait' });
        }
        await expect(guest.locator('#drawing')).toHaveAttribute('aria-busy', 'false', { timeout: 20000 });
        await expect(guest.locator('#count')).toHaveText('1 shape');
        await expect(guest.locator('#undo')).toBeEnabled();
        expect(accepted.size).toBe(1);
    }
);

test('a player invited before the first host arrives can return to solo and start a fresh room', async ({ page, request }) => {
    const scope = '/api/state/apps/dropworks/workspaces/default';
    const invite = randomBytes(32).toString('hex');
    const created = await request.post(scope + '/temporary-rooms/requests/' + randomUUID(), {
        data: {
            capacity: 4,
            guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: createHash('sha256').update(invite).digest('hex')
        }
    });
    expect(created.status()).toBe(200);
    const { room } = await created.json();

    await page.goto('/#' + new URLSearchParams({ room: room.groupId, invite }));
    await page.getByRole('button', { name: 'Join shared workshop' }).click();
    await expect(page.locator('#room-status')).toContainText(/waiting/i);
    await page.getByRole('button', { name: 'Back to solo' }).click();
    await page.getByRole('button', { name: 'Start shared workshop' }).click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 25000 });
});

workshopTest('a connected artist resends an unconfirmed stroke after the host leaves', async ({ baseURL, player }) => {
    test.setTimeout(120000);
    const host = await player(baseURL);
    const invite = await host.locator('#invite').inputValue();
    const artist = await player(invite);
    const observer = await player(invite);
    await expect(host.locator('#room-status')).toContainText('3/4');
    const attempted = Promise.withResolvers();
    await host.route('**/groups/*/requests/*', async (route) => {
        if (route.request().postDataJSON()?.roomCheckpoint?.value.seed.length === 1) {
            attempted.resolve();
            await route.abort();
        }
        else {
            await route.continue();
        }
    });
    await tapShape(artist);
    await attempted.promise;
    await expect(observer.locator('#count')).toHaveText('0 shapes');
    await host.context().close();
    await electedHost([artist, observer]);
    for (const page of [artist, observer]) {
        await expect(page.locator('#count')).toHaveText('1 shape', { timeout: 15000 });
    }
});

function readRoomCommandKind(frame) {
    if (typeof frame !== 'string' || !frame.startsWith('{')) {
        return undefined;
    }
    const envelope = JSON.parse(frame);
    if (envelope.route?.topicId !== 'room.dropworks') {
        return undefined;
    }
    const packet = JSON.parse(envelope.payload.resource);
    return packet?.type === 'action' ? packet.command?.kind : undefined;
}

workshopTest('a guest reload resends the stroke it saved but never delivered', async ({ baseURL, player }) => {
    const host = await player(baseURL);
    let withholding = true;
    const withheld = Promise.withResolvers();
    const guest = await player(await host.locator('#invite').inputValue(), (page) =>
        page.routeWebSocket(/.*/, (ws) => {
            const server = ws.connectToServer();
            ws.onMessage((frame) => {
                if (withholding && readRoomCommandKind(frame) === 'contribution') {
                    withheld.resolve();
                    return;
                }
                server.send(frame);
            });
        }));
    await tapShape(guest);
    await withheld.promise;
    await expect(host.locator('#count')).toHaveText('0 shapes');
    withholding = false;
    await guest.reload();
    await guest.locator('#multiplayer').click();
    for (const page of [host, guest]) {
        await expect(page.locator('#count')).toHaveText('1 shape', { timeout: 20000 });
    }
});

test('the invitation is available only after the host saves the first board', async ({ page }) => {
    await page.goto('/');
    const saving = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route('**/groups/*/requests/*', async (route) => {
        if (route.request().postDataJSON()?.roomCheckpoint) {
            saving.resolve();
            await release.promise;
        }
        await route.continue();
    });
    try {
        await page.locator('#multiplayer').click();
        await saving.promise;
        await expect(page.locator('#sharing')).toBeHidden({ timeout: 1000 });
    }
    finally {
        release.resolve();
    }
    await expect(page.locator('#sharing')).toBeVisible();
});

workshopTest(
    'a third player recovers confirmed ink after both its author and the host leave',
    async ({ baseURL, player }) => {
        test.setTimeout(120000);
        const host = await player(baseURL);
        const invitation = await host.locator('#invite').inputValue();
        const artist = await player(invitation);
        const successor = await player(invitation);
        await tapShape(artist);
        await expect(artist.locator('#count')).toHaveText('1 shape');
        await artist.context().close();
        await host.context().close();
        await successor.reload();
        await successor.locator('#multiplayer').click();
        await electedHost([successor]);
        await expect(successor.locator('#count')).toHaveText('1 shape');
    }
);

// B2: a stroke begun while an unconfirmed stroke is resent queues behind the resend, as the host admits one
// reservation per principal.
workshopTest(
    'an artist draws again while its unconfirmed stroke is resent to the successor',
    async ({ baseURL, player }) => {
        test.setTimeout(90000);
        const host = await player(baseURL);
        const invite = await host.locator('#invite').inputValue();
        const artist = await player(invite);
        const observer = await player(invite);
        await expect(host.locator('#room-status')).toContainText('3/4');
        const attempted = Promise.withResolvers();
        await host.route('**/groups/*/requests/*', async (route) => {
            if (route.request().postDataJSON()?.roomCheckpoint?.value.seed.length === 1) {
                attempted.resolve();
                await route.abort();
            }
            else {
                await route.continue();
            }
        });
        await tapShape(artist);
        await attempted.promise;
        const resending = Promise.withResolvers();
        const release = Promise.withResolvers();
        for (const page of [artist, observer]) {
            await page.route('**/groups/*/requests/*', async (route) => {
                const saved = route.request().postDataJSON()?.roomCheckpoint?.value;
                if (saved?.reservations.length === 1 && saved.seed.length === 0) {
                    resending.resolve();
                    await release.promise;
                }
                await route.continue();
            });
        }
        await host.context().close();
        await resending.promise;
        await tapShape(artist, 4);
        release.resolve();
        await expect(observer.locator('#count')).toHaveText('2 shapes', { timeout: 10000 });
    }
);

// B7: a redemption is retried only with the invitation it was made for, so another invitation gets a new request id.
workshopTest(
    'a player refused by a wrong invitation joins with the host invitation',
    async ({ baseURL, browser, player }) => {
        const host = await player(baseURL);
        const invitation = new URL(await host.locator('#invite').inputValue());
        const wrong = new URL(invitation);
        wrong.hash = new URLSearchParams({
            room: new URLSearchParams(invitation.hash.slice(1)).get('room'),
            invite: 'ab'.repeat(32)
        }).toString();
        const context = await browser.newContext();
        try {
            const refused = await context.newPage();
            await refused.goto(wrong.href);
            await refused.getByRole('button', { name: 'Join shared workshop' }).click();
            await expect(refused.locator('#room-status')).toHaveText(
                'This workshop is full or the invitation has ended.'
            );
            await refused.close();
            const guest = await context.newPage();
            await guest.goto(invitation.href);
            await guest.getByRole('button', { name: 'Join shared workshop' }).click();
            await expect(guest.locator('#room-status')).toContainText('2/4 players', { timeout: 10000 });
        }
        finally {
            await context.close();
        }
    }
);

// B9: the checkpoint decoder refuses a board this build does not know.
workshopTest(
    'a host whose build does not know the stored board is told the checkpoint cannot be restored',
    async ({ baseURL, player }) => {
        const host = await player(baseURL);
        const stored = Promise.withResolvers();
        // Stands in for a director on another build that saved a board this build's catalog lacks.
        await host.route('**/groups/*/requests/*', async (route) => {
            const request = route.request().postDataJSON();
            if (!request?.roomCheckpoint) {
                return route.continue();
            }
            request.roomCheckpoint.value.board = 'postcard2-harbor-0';
            const response = await route.fetch({ postData: JSON.stringify(request) });
            if (response.ok()) {
                stored.resolve();
            }
            await route.fulfill({ response });
        });
        await tapShape(host);
        await stored.promise;
        await host.unrouteAll({ behavior: 'wait' });
        await host.reload();
        await host.locator('#multiplayer').click();
        await expect(host.locator('#status')).toHaveText('Invalid workshop checkpoint.', { timeout: 10000 });
    }
);

function readRoomPacketType(frame) {
    if (typeof frame !== 'string' || !frame.startsWith('{')) {
        return undefined;
    }
    const envelope = JSON.parse(frame);
    return envelope.route?.topicId === 'room.dropworks' ? JSON.parse(envelope.payload.resource)?.type : undefined;
}

workshopTest(
    'a guest’s ready vote is confirmed after the host’s state broadcasts are lost',
    async ({ baseURL, player }) => {
        let losing = false;
        let lost = 0;
        const host = await player(baseURL, (page) =>
            page.routeWebSocket(/.*/, (ws) => {
                const server = ws.connectToServer();
                ws.onMessage((frame) => {
                    if (losing && readRoomPacketType(frame) === 'state') {
                        lost++;
                        return;
                    }
                    server.send(frame);
                });
            }));
        const guest = await player(await host.locator('#invite').inputValue());
        await tapShape(guest);
        await expect(host.locator('#count')).toHaveText('1 shape');
        losing = true;
        await guest.getByRole('button', { name: 'Ready to drop' }).click();
        await expect(host.locator('#room-status')).toContainText('1 ready');
        // The broadcast and the reply to the guest's next hello are both lost.
        await expect.poll(() => lost).toBeGreaterThan(1);
        await expect(guest.locator('#drop')).toHaveText('Ready to drop');
        await expect(guest.locator('#drop')).toBeDisabled();
        losing = false;
        await expect(guest.locator('#drop')).toHaveText('Keep drawing', { timeout: 5000 });
        await expect(guest.locator('#room-status')).toContainText('1 ready');
    }
);
