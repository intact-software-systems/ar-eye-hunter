import {
    expect,
    test,
    type Page
} from '@playwright/test';
import {
    createHash,
    randomBytes,
    randomUUID
} from 'node:crypto';

import { isTemporaryRoomAdmission } from '../../../packages/shared/api/room-guests/temporary-room.ts';
import { installPageVisibility, setPageVisibility } from '../page-visibility.ts';
import { readBoundingBox } from './board-browser.ts';
import { expectSharedPoses } from './expect-shared-poses.ts';
import { installLiveRtcFault } from './live-rtc-trial.ts';
import { workshopTest } from './workshop-test.ts';
import {
    decodeWorkshopFrame,
    readCheckpointUpdate,
    readSavedDrawing
} from './workshop-wire.ts';

async function tapShape(page: Page, index = 0): Promise<void> {
    const canvas = page.locator('#drawing');
    const board = await readBoundingBox(canvas);
    await canvas.click({ position: { x: board.width * (.2 + index * .035), y: board.height * .3 } });
}

workshopTest(
    'four players compete for the last slot, release it, and keep a departing player’s finished ink',
    async ({ player }) => {
        test.setTimeout(150000);
        const host = await player('/', async (page) => {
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
            const board = await readBoundingBox(page.locator('#drawing'));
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

async function disconnectTransportsWhenOffline(page: Page): Promise<void> {
    // Chromium keeps existing sockets open during network emulation.
    await page.evaluate(() => {
        const sockets = new Set<WebSocket>();
        const peers = new Set<RTCPeerConnection>();
        const NativeWebSocket = window.WebSocket;
        const NativePeerConnection = window.RTCPeerConnection;
        window.WebSocket = class extends NativeWebSocket {
            constructor(url: string | URL, protocols?: string | string[]) {
                super(url, protocols);
                sockets.add(this);
                this.addEventListener('close', () => sockets.delete(this), { once: true });
            }
        };
        window.RTCPeerConnection = class extends NativePeerConnection {
            constructor(configuration?: RTCConfiguration) {
                super(configuration);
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

async function electedHost(players: readonly Page[]): Promise<Page> {
    const status = () => Promise.all(players.map((page) => page.locator('#room-status').innerText()));
    await expect.poll(async () => (await status()).filter((value) => value.includes('You host')).length, {
        timeout: 90000
    }).toBe(1);
    return players[(await status()).findIndex((value) => value.includes('You host'))];
}

workshopTest(
    'four browsers finish a frozen drop after host loss and the returning owner sees the agreed poses',
    async ({ player }) => {
        test.setTimeout(230000);
        const host = await player('/', async (page) => {
            await disconnectTransportsWhenOffline(page);
            await tapShape(page);
        });
        const invite = await host.locator('#invite').inputValue();
        const guests: Page[] = [];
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
    async ({ player }) => {
        test.setTimeout(145000);
        const host = await player('/');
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
    async ({ player }) => {
        const host = await player('/');
        const guest = await player(await host.locator('#invite').inputValue());
        await expect(guest.locator('#room-status')).toContainText('2/4');
        const durable = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const accepted = new Set<string>();
        await host.route('**/groups/*/requests/*', async (route) => {
            const drawing = readSavedDrawing(route.request());
            if (drawing?.strokes.length !== 1) {
                return route.continue();
            }
            const response = await route.fetch();
            if (response.ok()) {
                accepted.add(drawing.strokes[0].strokeId);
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
    const admission = await created.json();
    if (!isTemporaryRoomAdmission(admission)) {
        throw new Error('The server answered the room request without an admission.');
    }
    const { room } = admission;

    await page.goto('/#' + new URLSearchParams({ room: room.groupId, invite }));
    await page.getByRole('button', { name: 'Join game' }).click();
    await expect(page.locator('#room-status')).toContainText(/waiting/i);
    await page.getByRole('button', { name: 'Back to solo' }).click();
    await page.getByRole('button', { name: 'Play with friends' }).click();
    await page.getByRole('button', { name: 'Create room' }).click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 25000 });
});

async function readSeat(page: Page) {
    const heartbeat = await page.waitForRequest((request) => request.url().includes('/heartbeat/requests/'));
    const headers = await heartbeat.allHeaders();
    return {
        room: heartbeat.url().replace(/\/sessions\/.*$/, ''),
        authorization: headers.authorization,
        clientId: headers['x-client-id']
    };
}

/** The board has no control that ends a player's seat or renews the invitation, so the host asks the server itself. */
async function endSeatAndInviteAgain(host: Page, endedClientId: string): Promise<string> {
    const owner = await readSeat(host);
    const headers = { authorization: owner.authorization, 'x-client-id': owner.clientId };
    const removed = await host.request.post(
        `${owner.room}/members/${endedClientId}/remove/requests/${randomUUID()}`,
        { headers, data: {} }
    );
    expect(removed.status()).toBe(200);
    const invite = randomBytes(32).toString('hex');
    const invited = await host.request.put(`${owner.room}/requests/${randomUUID()}`, {
        headers,
        data: { guestInvitationVerifier: createHash('sha256').update(invite).digest('hex') }
    });
    expect(invited.status()).toBe(200);
    const link = new URL(await host.locator('#invite').inputValue());
    const invitation = new URLSearchParams(link.hash.slice(1));
    invitation.set('invite', invite);
    link.hash = invitation.toString();
    return link.href;
}

workshopTest(
    'a player whose seat has ended is told so and joins the same workshop with a fresh invitation',
    async ({ player }) => {
        test.setTimeout(60000);
        const host = await player('/');
        const guest = await player(await host.locator('#invite').inputValue());
        await tapShape(guest);
        await expect(host.locator('#count')).toHaveText('1 shape');
        const invitation = await endSeatAndInviteAgain(host, (await readSeat(guest)).clientId);
        await expect(guest.locator('#room-status')).toHaveText('Your seat in this workshop has ended.');
        await expect(guest.locator('#status')).toContainText('open a new invitation to join again');
        await expect(guest.locator('#drop')).toBeDisabled();
        await expect(host.locator('#room-status')).toContainText('1/4');
        await guest.goto(invitation);
        await guest.getByRole('button', { name: 'Join game' }).click();
        await expect(guest.locator('#room-status')).toContainText('2/4 players', { timeout: 25000 });
        await tapShape(guest, 4);
        for (const page of [host, guest]) {
            await expect(page.locator('#count')).toHaveText('2 shapes');
        }
    }
);

workshopTest(
    'a player whose seat ended while the board was closed joins at once with a fresh invitation',
    async ({ player }) => {
        test.setTimeout(60000);
        const host = await player('/');
        const guest = await player(await host.locator('#invite').inputValue());
        const { clientId } = await readSeat(guest);
        await guest.goto('about:blank');
        await guest.goto(await endSeatAndInviteAgain(host, clientId));
        await guest.getByRole('button', { name: 'Join game' }).click();
        await expect(guest.locator('#room-status')).toContainText('2/4 players', { timeout: 25000 });
    }
);

workshopTest('a connected artist resends an unconfirmed stroke after the host leaves', async ({ player }) => {
    test.setTimeout(120000);
    const host = await player('/');
    const invite = await host.locator('#invite').inputValue();
    const artist = await player(invite);
    const observer = await player(invite);
    await expect(host.locator('#room-status')).toContainText('3/4');
    const attempted = Promise.withResolvers<void>();
    await host.route('**/groups/*/requests/*', async (route) => {
        if (readSavedDrawing(route.request())?.strokes.length === 1) {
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

workshopTest('a guest reload resends the stroke it saved but never delivered', async ({ player }) => {
    const host = await player('/');
    let withholding = true;
    const withheld = Promise.withResolvers<void>();
    const guest = await player(await host.locator('#invite').inputValue(), async (page) => {
        await page.evaluate(installLiveRtcFault, true);
        await page.routeWebSocket(/.*/, (ws) => {
            const server = ws.connectToServer();
            ws.onMessage((frame) => {
                const packet = decodeWorkshopFrame(frame);
                if (withholding && packet?.type === 'action' && packet.command.kind === 'contribution') {
                    withheld.resolve();
                    return;
                }
                server.send(frame);
            });
        });
    });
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
    const saving = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/groups/*/requests/*', async (route) => {
        if (readCheckpointUpdate(route.request()) !== undefined) {
            saving.resolve();
            await release.promise;
        }
        await route.continue();
    });
    try {
        await page.getByRole('button', { name: 'Play with friends' }).click();
        await page.getByRole('button', { name: 'Create room' }).click();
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
    async ({ player }) => {
        test.setTimeout(120000);
        const host = await player('/');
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
    async ({ player }) => {
        test.setTimeout(90000);
        const host = await player('/');
        const invite = await host.locator('#invite').inputValue();
        const artist = await player(invite);
        const observer = await player(invite);
        await expect(host.locator('#room-status')).toContainText('3/4');
        const attempted = Promise.withResolvers<void>();
        await host.route('**/groups/*/requests/*', async (route) => {
            if (readSavedDrawing(route.request())?.strokes.length === 1) {
                attempted.resolve();
                await route.abort();
            }
            else {
                await route.continue();
            }
        });
        await tapShape(artist);
        await attempted.promise;
        const resending = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        for (const page of [artist, observer]) {
            await page.route('**/groups/*/requests/*', async (route) => {
                const saved = readSavedDrawing(route.request());
                if (saved?.reservations.length === 1 && saved.strokes.length === 0) {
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
    async ({ browser, player }) => {
        const host = await player('/');
        const invitation = new URL(await host.locator('#invite').inputValue());
        const wrongInvitation = new URLSearchParams(invitation.hash.slice(1));
        wrongInvitation.set('invite', 'ab'.repeat(32));
        const wrong = new URL(invitation);
        wrong.hash = wrongInvitation.toString();
        const context = await browser.newContext();
        try {
            const refused = await context.newPage();
            await refused.goto(wrong.href);
            await refused.getByRole('button', { name: 'Join game' }).click();
            await expect(refused.locator('#room-status')).toHaveText(
                'This workshop is full or the invitation has ended.'
            );
            await refused.close();
            const guest = await context.newPage();
            await guest.goto(invitation.href);
            await guest.getByRole('button', { name: 'Join game' }).click();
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
    async ({ player }) => {
        const host = await player('/');
        const stored = Promise.withResolvers<void>();
        // Stands in for a director on another build that saved a board this build's catalog lacks.
        await host.route('**/groups/*/requests/*', async (route) => {
            const update = readCheckpointUpdate(route.request());
            if (update === undefined) {
                return route.continue();
            }
            const { body, save } = update;
            const unknownBoard = {
                ...body,
                roomCheckpoint: { ...save, value: { ...save.value, board: 'postcard2-harbor-0' } }
            };
            const response = await route.fetch({ postData: JSON.stringify(unknownBoard) });
            // The tap reserves a stroke, then releases it: only after the release is stored does the page have no
            // save left that would carry its own board once the route is gone.
            if (response.ok() && readSavedDrawing(route.request())?.reservations.length === 0) {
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

workshopTest(
    'a guest who hides the page again while it reads its board on the way back returns to the room by itself',
    async ({ player }) => {
        const host = await player('/');
        const guest = await player(await host.locator('#invite').inputValue(), async (page) => {
            await page.addInitScript(installPageVisibility);
            await page.reload();
        });
        await expect(guest.locator('#room-status')).toContainText('2/4');
        await setPageVisibility(guest, 'hidden');
        await expect(guest.locator('#room-status')).toContainText('Still trying to connect you');

        const reading = Promise.withResolvers<void>();
        const answer = Promise.withResolvers<void>();
        await guest.route(/\/checkpoint(\?|$)/, async (route) => {
            reading.resolve();
            await answer.promise;
            await route.continue();
        });
        await setPageVisibility(guest, 'visible');
        await reading.promise;
        await setPageVisibility(guest, 'hidden');
        const answered = guest.waitForResponse((response) => response.url().includes('/checkpoint'));
        answer.resolve();
        await answered;
        await expect(guest.locator('#room-status')).toContainText('Still trying to connect you');
        await setPageVisibility(guest, 'visible');
        await expect(guest.locator('#room-status')).toContainText('2/4', { timeout: 15000 });
        await tapShape(guest);
        await expect(host.locator('#count')).toHaveText('1 shape');
    }
);

workshopTest(
    'a guest that pauses after the host counted its ready vote keeps the vote when it joins again',
    async ({ player }) => {
        let silent = false;
        const host = await player('/', async (page) => {
            await page.evaluate(installLiveRtcFault, true);
            await page.routeWebSocket(/.*/, (ws) => {
                const server = ws.connectToServer();
                ws.onMessage((frame) => {
                    const type = decodeWorkshopFrame(frame)?.type;
                    if (silent && (type === 'state' || type === 'pulse')) {
                        return;
                    }
                    server.send(frame);
                });
            });
        });
        const guest = await player(await host.locator('#invite').inputValue());
        await tapShape(guest);
        await expect(host.locator('#count')).toHaveText('1 shape');
        silent = true;
        await guest.getByRole('button', { name: 'Ready to drop' }).click();
        await expect(host.locator('#room-status')).toContainText('1 ready');
        // The guest hears nothing from its host past the silence limit, pauses, and joins again once it does.
        await expect(guest.locator('#room-status')).toHaveText('Waiting for the host to reconnect…', {
            timeout: 10000
        });
        silent = false;
        await expect(guest.locator('#drop')).toHaveText('Keep drawing', { timeout: 10000 });
        await expect(guest.locator('#room-status')).toContainText('1 ready');
        await expect(host.locator('#room-status')).toContainText('1 ready');
    }
);

workshopTest(
    'a guest’s ready vote is confirmed after the host’s state broadcasts are lost',
    async ({ player }) => {
        let losing = false;
        let lost = 0;
        const host = await player('/', async (page) => {
            await page.evaluate(installLiveRtcFault, true);
            await page.routeWebSocket(/.*/, (ws) => {
                const server = ws.connectToServer();
                ws.onMessage((frame) => {
                    if (losing && decodeWorkshopFrame(frame)?.type === 'state') {
                        lost++;
                        return;
                    }
                    server.send(frame);
                });
            });
        });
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
