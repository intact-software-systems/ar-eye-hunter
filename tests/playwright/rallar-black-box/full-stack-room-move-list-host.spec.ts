import { expect, test, type JSHandle, type Page } from '@playwright/test';
import type { RallarRoomMoveList } from '@shared-web/browser/rooms/move-list/rallar-room-move-list.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { fileURLToPath } from 'node:url';

import { readFullStackConfig } from './full-stack-helpers.ts';

type Rallar = typeof import('@shared-web/browser/rallar.ts').rallar;

type Carrier = 'rtc' | 'ws' | 'ws-stored';

interface PlayerState {
    readonly rallar: Rallar;
    readonly list: RallarRoomMoveList;
    readonly updates: RoomMoveListPlace.Update[];
    /** The way of each frame of the list that reached this page. The server keeps only a `ws-stored` one. */
    readonly carriers: Carrier[];
}

interface Player {
    readonly page: Page;
    readonly state: JSHandle<PlayerState>;
    readonly principalId: string;
    /** Requests this page made for a list on the server. */
    readonly serverListRequests: string[];
}

const config = readFullStackConfig();
const sharedWeb = `/@fs${fileURLToPath(new URL('../../../packages/shared-web/browser/', import.meta.url))}`;
const shared = `/@fs${fileURLToPath(new URL('../../../packages/shared/', import.meta.url))}`;
const pageUrl = `/@fs${fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url))}`;

test.describe('a move list that a player hosts', () => {
    test.skip(!config.enabled, config.skipReason);

    test('runs over RTC in a guest’s browser and survives its resignation, without the server', async ({ page, browser, baseURL }) => {
        test.setTimeout(120_000);
        const contexts = await Promise.all([browser.newContext({ baseURL }), browser.newContext({ baseURL })]);
        try {
            const room = createRoomRef();
            const owner = await enterRoom(page, room, null);
            const invitation = await inviteGuests(owner, room);
            const guest = await enterRoom(await contexts[0]!.newPage(), room, invitation);
            const other = await enterRoom(await contexts[1]!.newPage(), room, invitation);
            const players = [owner, guest, other];
            await expectDirectWays(players);
            await expectHandOver(owner, guest.principalId);
            await open(owner);
            // A browser that asks before its host is ready asks again over the server, so the first moves settle that.
            await play(players, { from: 1, to: 3 });
            await expectMoves(players, 3);
            await forgetCarriers(players);
            await play(players, { from: 4, to: 9 });
            await expectMoves(players, 9);
            for (const player of players) {
                await expectMainCarrier(player, 'rtc');
            }

            await expectHandOver(guest, other.principalId);
            await contexts[0]!.close();
            const remaining = [owner, other];
            await play(remaining, { from: 10, to: 13 });
            await expectMoves(remaining, 13);

            expect(players.flatMap((player) => player.serverListRequests)).toEqual([]);
            expect(await readServerList(owner, room)).toEqual({ list: null, moves: [] });
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    });

    test('runs over the WebSocket when no direct way opens, and the server keeps only the result', async ({ page, browser, baseURL }) => {
        test.setTimeout(120_000);
        const context = await browser.newContext({ baseURL });
        try {
            await context.addInitScript(closeDirectWays);
            const room = createRoomRef();
            const owner = await enterRoom(page, room, null);
            const guest = await enterRoom(await context.newPage(), room, await inviteGuests(owner, room));
            await expectHandOver(owner, guest.principalId);
            await open(owner);
            await openRecord(owner, room);
            owner.serverListRequests.splice(0);
            await play([owner, guest], { from: 1, to: 2 });
            await forgetCarriers([owner, guest]);
            await play([owner, guest], { from: 3, to: 8 });
            await expectMoves([owner, guest], 8);
            for (const player of [owner, guest]) {
                await expectMainCarrier(player, 'ws');
                expect(await player.state.evaluate(({ carriers }) => carriers)).not.toContain('rtc');
            }
            expect([owner, guest].flatMap((player) => player.serverListRequests)).toEqual([]);
            expect(await readServerList(owner, room)).toMatchObject({
                list: { lastNumber: 0, result: null },
                moves: []
            });
            expect(await reportOnRecord(owner, room)).toMatchObject({ result: { status: 'unconfirmed' } });
            expect(await reportOnRecord(guest, room)).toMatchObject({
                result: { status: 'agreed', trust: 'player-agreed' }
            });
            expect(await readServerList(owner, room)).toMatchObject({
                list: { lastNumber: 0, result: { status: 'agreed' } },
                moves: []
            });
        }
        finally {
            await context.close();
        }
    });
});

function createRoomRef(): GroupRef {
    return { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'table' };
}

/** Runs in the page: its connections may use a relay only, and there is none. */
function closeDirectWays(): void {
    const Connection = RTCPeerConnection;
    window.RTCPeerConnection = new Proxy(Connection, {
        construct: (target, [configuration]) =>
            new target({ ...configuration, iceServers: [], iceTransportPolicy: 'relay' })
    });
}

/** Without an invitation the page signs in and creates the room. */
async function enterRoom(page: Page, room: GroupRef, invitationSecret: string | null): Promise<Player> {
    const serverListRequests: string[] = [];
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.includes('/move-list') && !request.url().includes('/@fs')) {
            serverListRequests.push(request.url());
        }
    });
    await page.goto(pageUrl);
    const state = await page.evaluateHandle(async ({ room, invitationSecret, sharedWeb, apiBaseUrl }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(`${sharedWeb}rallar.ts`);
        const { RallarRoomMoveList }: typeof import('@shared-web/browser/rooms/move-list/rallar-room-move-list.ts') =
            await import(`${sharedWeb}rooms/move-list/rallar-room-move-list.ts`);
        const { createHostedRoomMoveList }:
            typeof import('@shared-web/browser/rooms/move-list/host/create-hosted-room-move-list.ts') = await import(
                `${sharedWeb}rooms/move-list/host/create-hosted-room-move-list.ts`
            );
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: room.applicationId, workspaceId: room.workspaceId });
        if (invitationSecret === null) {
            await rallar.auth.login({ username: 'admin', password: 'admin' });
            await rallar.connect();
            await rallar.rooms.createAndSwitch({ ...room, displayName: 'Table', joinMode: 'invite-only' });
        }
        else {
            const { createRoomGuestSecret, redeemRoomGuestInvitation }:
                typeof import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts') = await import(
                    `${sharedWeb}rooms/entry/redeem-guest-invitation.ts`
                );
            const access = await redeemRoomGuestInvitation(
                room,
                { guestSecret: createRoomGuestSecret(), invitationSecret },
                { requestId: crypto.randomUUID() }
            );
            await rallar.auth.activateGuest({ room, access, username: 'Guest' });
            await rallar.connect();
            await rallar.rooms.join(room, { presenceOnly: true, preserveCurrentMembership: true });
        }
        const carriers: Carrier[] = [];
        const channel = { topicId: 'room.move-list-host', typeId: 'room.move-list-host' };
        rallar.messages.rtc.onMessage(channel, () => void carriers.push('rtc'));
        rallar.messages.ws.onMessage(
            channel,
            (message) => void carriers.push(message.raw.delivery?.reliability === 'fast' ? 'ws' : 'ws-stored')
        );
        const updates: RoomMoveListPlace.Update[] = [];
        const list = new RallarRoomMoveList(rallar, room, { place: createHostedRoomMoveList });
        list.watch((update) => void updates.push(update));
        return { rallar, list, updates, carriers };
    }, { room, invitationSecret, sharedWeb, apiBaseUrl: config.apiBaseUrl });
    const principalId = await state.evaluate(({ rallar }) => rallar.session()!.clientId);
    return { page, state, principalId, serverListRequests };
}

async function inviteGuests({ state }: Player, room: GroupRef): Promise<string> {
    return await state.evaluate(async ({ rallar }, { room, shared, sharedWeb }) => {
        const { createRoomGuestSecret }: typeof import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts') =
            await import(`${sharedWeb}rooms/entry/redeem-guest-invitation.ts`);
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(
            `${shared}api/room-guests/invitation.ts`
        );
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: room, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        return secret;
    }, { room, shared, sharedWeb });
}

async function expectDirectWays(players: readonly Player[]): Promise<void> {
    for (const { state } of players) {
        await expect.poll(() => state.evaluate(({ rallar }) => rallar.rtc.readyPeerIds().length), { timeout: 30_000 })
            .toBe(players.length - 1);
    }
}

/** A browser that just entered or became the host cannot hand over yet, so the host asks until it can. */
async function expectHandOver({ state }: Player, principalId: string): Promise<void> {
    await expect.poll(
        () => state.evaluate(async ({ list }, principalId) => await list.handOver({ principalId }), principalId),
        { timeout: 40_000 }
    ).toEqual({ status: 'handed-over', principalId });
}

async function open({ state }: Player): Promise<void> {
    await expect.poll(
        () =>
            state.evaluate(async ({ list }) =>
                (await list.open({ listId: 'list-1', rulesId: 'rules@1', requestId: 'open-the-first-list-01' })).status
            ),
        { timeout: 40_000 }
    ).toBe('opened');
}

async function forgetCarriers(players: readonly Player[]): Promise<void> {
    await Promise.all(players.map(({ state }) => state.evaluate(({ carriers }) => void carriers.splice(0))));
}

/** A lost frame may take another way once, so the way of most frames counts. */
async function expectMainCarrier({ state }: Player, carrier: Carrier): Promise<void> {
    const carriers = await state.evaluate(({ carriers }) => carriers);
    expect(carriers.filter((used) => used === carrier).length, carriers.join(' ')).toBeGreaterThan(carriers.length / 2);
}

async function play(
    players: readonly Player[],
    { from, to }: { readonly from: number; readonly to: number; }
): Promise<void> {
    for (let number = from; number <= to; number += 1) {
        const requestId = crypto.randomUUID();
        await expect.poll(
            () =>
                players[number % players.length]!.state.evaluate(async ({ list }, { number, requestId }) => {
                    const answer = await list.append({
                        listId: 'list-1',
                        expectedNumber: number,
                        value: { step: number },
                        requestId
                    });
                    return answer.status === 'appended' ? answer.move.number : answer;
                }, { number, requestId }),
            { timeout: 40_000 }
        ).toBe(number);
    }
}

async function expectMoves(players: readonly Player[], count: number): Promise<void> {
    const steps = Array.from({ length: count }, (_, index) => ({ step: index + 1 }));
    for (const { state } of players) {
        await expect.poll(() =>
            state.evaluate(({ updates }) =>
                updates.flatMap((update) => update.status === 'current' ? update.moves.map((move) => move.value) : [])
            )
        ).toEqual(steps);
    }
}

async function readServerList({ state }: Player, room: GroupRef) {
    return await state.evaluate(async ({ rallar }, { room, sharedWeb }) => {
        const { RallarRoomMoveList }: typeof import('@shared-web/browser/rooms/move-list/rallar-room-move-list.ts') =
            await import(`${sharedWeb}rooms/move-list/rallar-room-move-list.ts`);
        return await new RallarRoomMoveList(rallar, room, { place: 'server' }).read();
    }, { room, sharedWeb });
}

/** A list on the server that gets no move, opened while every player is present, so that each has a seat in it. */
async function openRecord({ state }: Player, room: GroupRef): Promise<void> {
    const opened = await state.evaluate(async ({ rallar }, { room, sharedWeb }) => {
        const { RallarRoomMoveList }: typeof import('@shared-web/browser/rooms/move-list/rallar-room-move-list.ts') =
            await import(`${sharedWeb}rooms/move-list/rallar-room-move-list.ts`);
        return await new RallarRoomMoveList(rallar, room, { place: 'server' })
            .open({ listId: 'list-1', rulesId: 'rules@1', requestId: crypto.randomUUID() });
    }, { room, sharedWeb });
    expect(opened).toMatchObject({ status: 'opened', list: { seats: [{ seat: 1 }, { seat: 2 }] } });
}

async function reportOnRecord({ state }: Player, room: GroupRef) {
    return await state.evaluate(async ({ rallar }, { room, sharedWeb }) => {
        const { RallarRoomMoveList }: typeof import('@shared-web/browser/rooms/move-list/rallar-room-move-list.ts') =
            await import(`${sharedWeb}rooms/move-list/rallar-room-move-list.ts`);
        return await new RallarRoomMoveList(rallar, room, { place: 'server' })
            .report({
                listId: 'list-1',
                lastNumber: 0,
                value: { winner: 1, moves: 8 },
                requestId: crypto.randomUUID()
            });
    }, { room, sharedWeb });
}
