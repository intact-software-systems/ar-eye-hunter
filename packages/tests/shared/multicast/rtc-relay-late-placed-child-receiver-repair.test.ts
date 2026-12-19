import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeUntilQuiet,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, toOriginDirectedSnapshot, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * D1118 under a logical (`receiver` or `leader`) receipt at a relay: `b` forwarded a copy to `c` alone while its layout left the frozen
 * recipient `u` unplaced, and its relay row completed with `c`. Once a layout places `u` below `b`, the origin's resend
 * of that message (an ordered gap repair, or the receipt's ack-timeout retry) reaches `b` again, and `b` must pass it
 * down to `u`, since `u` is in the message's frozen audience.
 */
const UNPLACING_U: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };
const U_BELOW_B: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd', 'u'], c: ['b'], d: ['b'], u: ['b'] };
const SESSIONS = ['a', 'b', 'c', 'd', 'u'];

/** Inside each send's 30 s deadline, and past the receipt's retry budget. */
const SETTLE_MS = 15_000;

describe('a logically receipted recipient a newer layout places below a relay that already forwarded the message', () => {
    useFakeClock();

    it('gets the ordered sequences it missed while unplaced repaired in order through the relay', async () => {
        const mesh = createMesh();
        const sent: TransportCopy[] = [];
        const first = await send(mesh, createReceiverSend(1, true), sent);
        const second = await send(mesh, createReceiverSend(2, true), sent);

        await placeU(mesh, sent);
        const thirdSentAtMs = Date.now();
        const third = await send(mesh, createReceiverSend(3, true), sent);
        const deliveredAtMs = await exchangeUntilDelivered(mesh, 3, sent);

        expect(mesh.peers.get('u')!.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readCopiesTo(sent, 'd', [first, second, third])).toBe(0);
        // Under `none` the same repair takes 600 ms through one NACK; `receiver` adds the origin's resend hop at most.
        expect(deliveredAtMs - thirdSentAtMs).toBeLessThanOrEqual(1_000);
    }, 60_000);

    it('gets the origin\'s ack-timeout retry through the relay, and the receipt completes with it confirmed', async () => {
        const mesh = createMesh();
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false), sent);

        expect(readEdges(sent, message)).toEqual(['a>b', 'b>c']);
        await placeU(mesh, sent);
        await exchangeUntilDelivered(mesh, 1, sent);

        expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
        expect(readEdges(sent, message)).toEqual(['a>b', 'b>c', 'b>u']);
        expect(readCopiesTo(sent, 'd', [message])).toBe(0);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
            .toMatchObject({ complete: true, confirmedRecipientPeerIds: ['c', 'u'], unconfirmedRecipientPeerIds: [] });
    }, 60_000);

    it(
        'gets a group-leader room send the relay admitted before its own layout placed it, the leader, below it, and the receipt completes with it confirmed',
        async () => {
            const mesh = createMesh(toOriginDirectedSnapshot(createOriginSnapshot(SESSIONS, 4), 'u', Date.now()));
            const sent: TransportCopy[] = [];
            await placeU(mesh, sent, ['a', 'c', 'd', 'u']);
            const message = await send(mesh, createLeaderSend(), sent);

            expect(readEdges(sent, message)).toEqual(['a>b']);
            await placeU(mesh, sent, ['b']);
            await exchangeUntilDelivered(mesh, 1, sent);

            expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
            expect(['b', 'c', 'd'].flatMap((peerId) => mesh.peers.get(peerId)!.delivered)).toEqual([]);
            expect(readCopiesTo(sent, 'd', [message])).toBe(0);
            expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
            expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
                .toMatchObject({ complete: true, confirmedRecipientPeerIds: ['u'], unconfirmedRecipientPeerIds: [] });
        },
        60_000
    );
});

function createMesh(snapshot = createOriginSnapshot(SESSIONS, 4)): LayoutMesh {
    return createLayoutMesh({
        snapshot,
        initialTree: UNPLACING_U,
        sessionIds: SESSIONS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [UNPLACING_U, U_BELOW_B]),
        copyBudget: 400
    });
}

async function placeU(mesh: LayoutMesh, sent: TransportCopy[], sessionIds = SESSIONS): Promise<void> {
    for (const sessionId of sessionIds) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_B));
    }
    await exchangeFor(mesh, 200, sent);
}

async function send(mesh: LayoutMesh, message: ALMessage, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(message, 'hold');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await exchangeFor(mesh, 200, sent);
    return admitted.message;
}

async function exchangeFor(mesh: LayoutMesh, totalMs: number, sent: TransportCopy[]): Promise<void> {
    sent.push(...await exchangeUntilQuiet(mesh));
    for (let elapsedMs = 0; elapsedMs < totalMs; elapsedMs += 50) {
        await vi.advanceTimersByTimeAsync(50);
        sent.push(...await exchangeUntilQuiet(mesh));
    }
}

/**
 * Exchanges until `u` delivered `count` messages, then on to the end of the settle window so every receipt settles;
 * returns the clock when `u` delivered the last of them.
 */
async function exchangeUntilDelivered(mesh: LayoutMesh, count: number, sent: TransportCopy[]): Promise<number> {
    const u = mesh.peers.get('u')!;
    const settleUntilMs = Date.now() + SETTLE_MS;
    let deliveredAtMs = Number.POSITIVE_INFINITY;
    while (Date.now() < settleUntilMs) {
        await exchangeFor(mesh, 50, sent);
        if (u.delivered.length >= count && deliveredAtMs === Number.POSITIVE_INFINITY) {
            deliveredAtMs = Date.now();
        }
    }
    return deliveredAtMs;
}

/** The edges that carried `message`, each once, in carrying order. */
function readEdges(sent: readonly TransportCopy[], message: ALMessage): readonly string[] {
    const edges = sent
        .filter((copy) => copy.message.id.msgId === message.id.msgId)
        .map((copy) => `${copy.fromPeerId}>${copy.toPeerId}`);
    return [...new Set(edges)];
}

function readCopiesTo(sent: readonly TransportCopy[], peerId: string, messages: readonly ALMessage[]): number {
    const msgIds = new Set(messages.map((message) => message.id.msgId));
    return sent.filter((copy) => copy.toPeerId === peerId && msgIds.has(copy.message.id.msgId)).length;
}

function createReceiverSend(seq: number, ordered: boolean): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `feed-${seq}`, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: `trace-feed-${seq}`,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: ['c', 'u'],
            ...(ordered ? { ordering: { orderingKey: 'feed', seq } } : {})
        }
    });
}

function createLeaderSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'leader-1', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack: 'group-leader',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-leader-1',
            groupRef: ORIGIN_ROOM
        }
    });
}
