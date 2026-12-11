import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EdgeOrderStamp } from '@shared-web/browser/messages/edge-order/edge-order-stamp.ts';
import type {
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageChannel,
    RallarTypedMessageSendOptions
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    createEdgeOrderPage,
    EDGE_ORDER_TEST_GRANTED_MOVES,
    EDGE_ORDER_TEST_MOVES,
    EDGE_ORDER_TEST_ROOM,
    type EdgeOrderPage,
    type EdgeOrderTestMove
} from './edge-order-page-fixture.ts';

type SendOptions = RallarTypedMessageSendOptions<EdgeOrderTestMove>;

const SERVER_SORTS_NO_STREAM = 'An edge-ordered send addresses a browser session: the server sorts no stream.';

interface AudiencePages {
    readonly alice: EdgeOrderPage;
    readonly bob: EdgeOrderPage;
    readonly send: RallarTypedMessageChannel<EdgeOrderTestMove>;
    /** The moves Bob's application saw, in the order it saw them, whichever carrier each came over. */
    readonly seen: number[];
}

/** A narrowed audience as a send names it, and the carrier the fixture's page hands that send to. */
const NARROWED: ReadonlyArray<[string, SendOptions, 'ws' | 'rtc']> = [
    ['a fixed list', { strategy: 'ws', recipientPeerIds: ['bob-session'] }, 'ws'],
    ['one principal', { strategy: 'ws', scope: 'principal', principalId: 'bob' }, 'ws'],
    ['everyone but one session', { strategy: 'ws', exceptPeerIds: ['carol-session'] }, 'ws'],
    ['one peer over WS', { strategy: 'ws', peerId: 'bob-session' }, 'ws'],
    ['one peer over RTC', { strategy: 'rtc', peerId: 'bob-session' }, 'rtc']
];

/** Every audience a send can name: the whole room over each carrier, and each narrowed one. */
const EVERY_AUDIENCE: ReadonlyArray<[string, SendOptions, 'ws' | 'rtc']> = [
    ['the whole room over WS', { strategy: 'ws' }, 'ws'],
    ['the whole room over RTC', { strategy: 'rtc' }, 'rtc'],
    ...NARROWED
];

function createAudiencePages(): AudiencePages {
    const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
    const bob = createEdgeOrderPage({ sessionId: 'bob-session' });
    const seen: number[] = [];
    const receive = bob.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
    receive.onWs((payload) => {
        seen.push(payload.n);
    });
    receive.onRtc((payload) => {
        seen.push(payload.n);
    });
    return { alice, bob, send: alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES), seen };
}

function readStamp(message: ALMessage): EdgeOrderStamp {
    return JSON.parse(message.payload.resource).edgeOrder;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('an edge-ordered room channel: narrowed audiences', () => {
    it.each(NARROWED)('gives a send to %s a stream of its own, so the room\'s stream has no hole for it', async (_audience, options, carrier) => {
        const pages = createAudiencePages();
        await pages.send.send({ n: 1 }, { strategy: 'ws' });
        await pages.send.send({ n: 10 }, options);
        await pages.send.send({ n: 2 }, { strategy: 'ws' });
        const narrowed = pages.alice.sent[carrier].find((message) => JSON.parse(message.payload.resource).payload.n === 10)!;
        const room = pages.alice.sent.ws.filter((message) => message !== narrowed);

        expect(room.map((message) => readStamp(message).position)).toEqual([1, 2]);
        expect(readStamp(room[1]).holes).toBeUndefined();
        expect(readStamp(narrowed)).toMatchObject({ position: 1, lowestOpenPosition: 1 });
        expect(readStamp(narrowed).stream).not.toBe(readStamp(room[0]).stream);
        expect(pages.alice.messages.readUsage().edgeOrder).toMatchObject({ sendStreams: 2 });
    });

    it.each(EVERY_AUDIENCE)('names the room in the envelope of a send to %s', async (_audience, options, carrier) => {
        const pages = createAudiencePages();

        await pages.send.send({ n: 1 }, options);

        expect(pages.alice.sent[carrier]).toHaveLength(1);
        expect(readALTargetGroupRef(pages.alice.sent[carrier][0])).toEqual(EDGE_ORDER_TEST_ROOM);
    });

    it.each<['ws' | 'rtc']>([['ws'], ['rtc']])('names the room in the envelope of a granted channel\'s send over %s', async (carrier) => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const granted = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_GRANTED_MOVES);

        await (carrier === 'rtc' ? granted.sendRtc({ n: 1 }) : granted.sendWs({ n: 1 }));

        expect(alice.sent[carrier]).toHaveLength(1);
        expect(readALTargetGroupRef(alice.sent[carrier][0])).toEqual(EDGE_ORDER_TEST_ROOM);
    });

    it.each(NARROWED)('sorts a stream sent to %s at its receiver like any other', async (_audience, options, carrier) => {
        const pages = createAudiencePages();
        for (const n of [1, 2, 3]) {
            await pages.send.send({ n }, options);
        }
        const [first, second, third] = pages.alice.sent[carrier];

        await pages.bob.deliver(carrier, first);
        await pages.bob.deliver(carrier, third);
        expect(pages.seen).toEqual([1]);

        await pages.bob.deliver(carrier, second);
        expect(pages.seen).toEqual([1, 2, 3]);
    });

    // The stream leaves the strategy out: a default send that must wait for the connect to choose its route still
    // takes its position at the call, ahead of a later send to the same peer on a path that waits for nothing.
    it.each<['ws' | 'rtc']>([['ws'], ['rtc']])(
        'positions a default send to one peer ahead of a later %s send to that peer, in call order',
        async (laterStrategy) => {
            const pages = createAudiencePages();

            const first = pages.send.send({ n: 1 }, { peerId: 'bob-session' });
            const second = pages.send.send({ n: 2 }, { strategy: laterStrategy, peerId: 'bob-session' });
            await Promise.all([first, second]);

            const sent = [...pages.alice.sent.rtc, ...pages.alice.sent.ws]
                .map((message) => ({ n: JSON.parse(message.payload.resource).payload.n, stamp: readStamp(message) }))
                .sort((left, right) => left.n - right.n);
            expect(sent[1].stamp.stream).toBe(sent[0].stamp.stream);
            expect(sent.map(({ stamp }) => stamp.position)).toEqual([1, 2]);
        }
    );

    it('keeps one stream for one audience, in whatever order a send lists its sessions', async () => {
        const pages = createAudiencePages();

        await pages.send.sendWs({ n: 1 }, { recipientPeerIds: ['bob-session', 'carol-session'] });
        await pages.send.sendWs({ n: 2 }, { recipientPeerIds: ['carol-session', 'bob-session'] });
        await pages.send.sendWs({ n: 3 }, { recipientPeerIds: ['bob-session'] });

        const stamps = pages.alice.sent.ws.map(readStamp);
        expect(stamps.map((stamp) => stamp.position)).toEqual([1, 2, 1]);
        expect(stamps[1].stream).toBe(stamps[0].stream);
        expect(stamps[2].stream).not.toBe(stamps[0].stream);
    });

    it('does not let a session left out of a listed send wait for it', async () => {
        const pages = createAudiencePages();
        await pages.send.sendWs({ n: 1 });
        await pages.send.sendWs({ n: 10 }, { recipientPeerIds: ['carol-session'] });
        await pages.send.sendWs({ n: 2 });
        const [first, , second] = pages.alice.sent.ws;

        await pages.bob.deliver('ws', first);
        await pages.bob.deliver('ws', second);

        expect(pages.seen).toEqual([1, 2]);
        expect(pages.bob.messages.readUsage().edgeOrder).toMatchObject({ gaps: 0, heldMessages: 0 });
    });
});

/** A room channel that names no room: a send takes the page's current room. */
const UNROOMED_MOVES = { ...EDGE_ORDER_TEST_MOVES, roomRef: undefined };
const ROOM_A = { ...EDGE_ORDER_TEST_ROOM, groupId: 'room-a' };
const ROOM_B = { ...EDGE_ORDER_TEST_ROOM, groupId: 'room-b' };

/** Alice's channel, by default one that names no room, with her next connect held until the test releases it. */
function createHeldConnectSend(
    alice: EdgeOrderPage,
    definition: RallarRoomMessageChannelDefinition = UNROOMED_MOVES
): { send: RallarTypedMessageChannel<EdgeOrderTestMove>; release(): void; } {
    let release = (): void => {};
    alice.heldConnects.push(
        new Promise<void>((resolve) => {
            release = resolve;
        })
    );
    return { send: alice.messages.room<EdgeOrderTestMove>(definition), release: () => release() };
}

describe('an edge-ordered room channel: a default send to one peer keeps the room of its call', () => {
    it('sends to the room current at the call, on that room\'s stream, when the current room changes during the connect', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        alice.currentRoom.ref = ROOM_A;
        const held = createHeldConnectSend(alice);

        const first = held.send.send({ n: 1 }, { peerId: 'bob-session' });
        alice.currentRoom.ref = ROOM_B;
        held.release();
        await first;
        alice.currentRoom.ref = ROOM_A;
        await held.send.send({ n: 2 }, { peerId: 'bob-session' });

        const [one, two] = alice.sent.rtc;
        expect([readALTargetGroupRef(one), readALTargetGroupRef(two)]).toEqual([ROOM_A, ROOM_A]);
        expect(readStamp(two).stream).toBe(readStamp(one).stream);
        expect([readStamp(one).position, readStamp(two).position]).toEqual([1, 2]);
    });

    it('refuses a send called in no room even when the connect finds one, and sends nothing unstamped', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const held = createHeldConnectSend(alice);

        const first = held.send.send({ n: 1 }, { peerId: 'bob-session' });
        alice.currentRoom.ref = ROOM_B;
        held.release();

        await expect(first).rejects.toThrow(
            expect.objectContaining({ issues: expect.arrayContaining([expect.objectContaining({ code: 'missing-room' })]) })
        );
        expect(alice.sent.rtc).toEqual([]);
        expect(alice.sent.ws).toEqual([]);
        expect(alice.messages.readUsage().edgeOrder).toMatchObject({ openSends: 0 });
    });

    it('refuses a send whose room had no reference at its call even when the connect finds one, and sends nothing unstamped', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        alice.unresolvedRoomIds.add('room-c');
        const held = createHeldConnectSend(alice, { ...UNROOMED_MOVES, roomId: 'room-c' });

        const first = held.send.send({ n: 1 }, { peerId: 'bob-session' });
        alice.unresolvedRoomIds.delete('room-c');
        held.release();

        await expect(first).rejects.toThrow(
            expect.objectContaining({ issues: expect.arrayContaining([expect.objectContaining({ code: 'missing-room-ref' })]) })
        );
        expect(alice.sent.rtc).toEqual([]);
        expect(alice.sent.ws).toEqual([]);
        expect(alice.messages.readUsage().edgeOrder).toMatchObject({ openSends: 0 });
    });

    it('addresses a default send to the server in the default room of its call when that room changes during the connect', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        alice.defaultRoom.ref = 'room-a';
        const held = createHeldConnectSend(alice, { ...UNROOMED_MOVES, order: undefined });

        const first = held.send.send({ n: 1 }, { peerId: 'server' });
        alice.defaultRoom.ref = 'room-b';
        held.release();
        await first;

        expect(alice.sent.ws.map((message) => readALTargetGroupRef(message))).toEqual([ROOM_A]);
    });
});

describe('an edge-ordered room channel: audiences it still refuses', () => {
    it.each<[string, SendOptions]>([
        ['ws', { strategy: 'ws', peerId: 'server' }],
        ['rtc-with-ws-fallback, which routes it to WS', { strategy: 'rtc-with-ws-fallback', peerId: 'server' }]
    ])(
        'refuses a send addressed to the server on %s once the connect names it, and keeps no open send for it',
        async (_strategy, options) => {
            const pages = createAudiencePages();

            await expect(pages.send.send({ n: 1 }, options)).rejects.toThrow(
                expect.objectContaining({ issues: [{ path: '$.peerId', code: 'unsupported', message: SERVER_SORTS_NO_STREAM }] })
            );

            expect(pages.alice.sent.ws).toEqual([]);
            expect(pages.alice.sent.rtc).toEqual([]);
            expect(pages.alice.messages.readUsage().edgeOrder).toMatchObject({ openSends: 0 });
        }
    );

    it('does not let a peer wait for a default send to it that a check after the connect refuses, when a later send already took the next position', async () => {
        const pages = createAudiencePages();

        const refused = pages.send.send({ n: 1 }, { peerId: 'bob-session', overlayId: 'overlay-1' });
        const later = pages.send.send({ n: 2 }, { strategy: 'ws', peerId: 'bob-session' });
        await expect(refused).rejects.toThrow(
            expect.objectContaining({ issues: expect.arrayContaining([expect.objectContaining({ path: '$.peerId', code: 'unsupported' })]) })
        );
        await later;
        await pages.bob.deliver('ws', pages.alice.sent.ws[0]);

        expect(readStamp(pages.alice.sent.ws[0]).position).toBe(2);
        expect(pages.seen).toEqual([2]);
        expect(pages.bob.messages.readUsage().edgeOrder).toMatchObject({ gaps: 0, heldMessages: 0 });
    });

    it('refuses a world send, which names no room', async () => {
        const pages = createAudiencePages();

        await expect(pages.send.sendWs({ n: 1 }, { scope: 'world' })).rejects.toThrow(
            expect.objectContaining({ issues: expect.arrayContaining([expect.objectContaining({ path: '$.scope', code: 'unsupported' })]) })
        );
    });
});
