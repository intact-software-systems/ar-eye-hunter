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
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * D1118 (F1) at a relay: `b` forwards only toward the frozen recipients its layout places. `u` is in the room but the
 * first layout has no row for it, so `b` sends seq 1 and 2 to `c` alone. Once a layout puts `u` below `b`, seq 3 shows
 * `u` the gap, and its gap repair is answered, since `u` is in each sequence's frozen audience.
 */
const UNPLACING_U: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };
const U_BELOW_B: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd', 'u'], c: ['b'], d: ['b'], u: ['b'] };
const SESSIONS = ['a', 'b', 'c', 'd', 'u'];

/** Well past the gap repair, and inside each send's 30 s deadline. */
const SETTLE_MS = 15_000;

describe('an ordered recipient a relay did not forward to while its layout left it unplaced', () => {
    useFakeClock();

    it('sees the gap at the next sequence once a layout places it below the relay, and gets the missed sequences repaired in order', async () => {
        const mesh = createMesh();
        const startedAtMs = Date.now();
        const sent: TransportCopy[] = [];
        const first = await send(mesh, 1, sent);
        const second = await send(mesh, 2, sent);

        for (const sessionId of SESSIONS) {
            acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_B));
        }
        await exchangeFor(mesh, 200, sent);
        const thirdSentAtMs = Date.now();
        const third = await send(mesh, 3, sent);
        const delivered = await exchangeUntilDelivered(mesh, sent);

        expect(readEdges(sent, first, startedAtMs, thirdSentAtMs)).toEqual(['a>b', 'b>c']);
        expect(readEdges(sent, second, startedAtMs, thirdSentAtMs)).toEqual(['a>b', 'b>c']);
        expect(readEdges(sent, third, thirdSentAtMs, Number.POSITIVE_INFINITY)).toEqual(['a>b', 'b>c', 'b>u']);
        expect(delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readCopiesTo(sent, 'd', [first, second, third])).toBe(0);
        // Measured on this fixture: 600 ms from seq 3's send to the delivery of seq 1 to 3, through one NACK.
        expect(Date.now() - thirdSentAtMs).toBeLessThanOrEqual(1_000);
    }, 60_000);
});

function createMesh(): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSIONS, 4),
        initialTree: UNPLACING_U,
        sessionIds: SESSIONS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [UNPLACING_U, U_BELOW_B]),
        copyBudget: 400
    });
}

async function send(mesh: LayoutMesh, seq: number, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(createOrderedSend(seq), 'hold');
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

/** Exchanges until `u` delivered three messages, or the settle window ends. */
async function exchangeUntilDelivered(mesh: LayoutMesh, sent: TransportCopy[]): Promise<readonly ALMessage[]> {
    const u = mesh.peers.get('u')!;
    for (let elapsedMs = 0; elapsedMs < SETTLE_MS && u.delivered.length < 3; elapsedMs += 50) {
        await exchangeFor(mesh, 50, sent);
    }
    return u.delivered;
}

/** The edges that carried `message`'s first copies between `fromMs` and `untilMs`, each once, in carrying order. */
function readEdges(
    sent: readonly TransportCopy[],
    message: ALMessage,
    fromMs: number,
    untilMs: number
): readonly string[] {
    const edges = sent
        .filter((copy) => copy.message.id.msgId === message.id.msgId && copy.carriedAtMs >= fromMs && copy.carriedAtMs < untilMs)
        .map((copy) => `${copy.fromPeerId}>${copy.toPeerId}`);
    return [...new Set(edges)];
}

function readCopiesTo(sent: readonly TransportCopy[], peerId: string, messages: readonly ALMessage[]): number {
    const msgIds = new Set(messages.map((message) => message.id.msgId));
    return sent.filter((copy) => copy.toPeerId === peerId && msgIds.has(copy.message.id.msgId)).length;
}

function createOrderedSend(seq: number): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `feed-${seq}`, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: `trace-feed-${seq}`,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: ['c', 'u'],
            ordering: { orderingKey: 'feed', seq }
        }
    });
}
