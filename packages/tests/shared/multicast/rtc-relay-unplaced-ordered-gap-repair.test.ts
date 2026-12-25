import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    acceptMeshLayout,
    createLatePlacedUMesh,
    exchangeInto,
    LATE_PLACED_U_SESSION_IDS,
    readCarryingEdges,
    readCopyCountTo,
    toPromotedLayout,
    U_BELOW_B,
    type LayoutMesh,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * D1118 (F1) at a relay: `b` forwards only toward the frozen recipients its layout places. `u` is in the room but the
 * first layout has no row for it, so `b` sends seq 1 and 2 to `c` alone. Once a layout puts `u` below `b`, seq 3 shows
 * `u` the gap, and its gap repair is answered, since `u` is in each sequence's frozen audience.
 */

/** Well past the gap repair, and inside each send's 30 s deadline. */
const SETTLE_MS = 15_000;

describe('an ordered recipient a relay did not forward to while its layout left it unplaced', () => {
    useFakeClock();

    it('sees the gap at the next sequence once a layout places it below the relay, and gets the missed sequences repaired in order', async () => {
        const mesh = createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4));
        const startedAtMs = Date.now();
        const sent: TransportCopy[] = [];
        const first = await send(mesh, 1, sent);
        const second = await send(mesh, 2, sent);

        for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
            acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_B));
        }
        await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
        const thirdSentAtMs = Date.now();
        const third = await send(mesh, 3, sent);
        const delivered = await exchangeUntilDelivered(mesh, sent);

        const beforeThird = { fromMs: startedAtMs, untilMs: thirdSentAtMs };
        expect(readCarryingEdges(sent, first, beforeThird)).toEqual(['a>b', 'b>c']);
        expect(readCarryingEdges(sent, second, beforeThird)).toEqual(['a>b', 'b>c']);
        expect(readCarryingEdges(sent, third, { fromMs: thirdSentAtMs, untilMs: Number.POSITIVE_INFINITY })).toEqual(['a>b', 'b>c', 'b>u']);
        expect(delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readCopyCountTo(sent, 'd', [first, second, third])).toBe(0);
        // Measured on this fixture: 600 ms from seq 3's send to the delivery of seq 1 to 3, through one NACK.
        expect(Date.now() - thirdSentAtMs).toBeLessThanOrEqual(1_000);
    }, 60_000);
});

async function send(mesh: LayoutMesh, seq: number, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(createOrderedSend(seq), 'hold');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
    return admitted.message;
}

/** Exchanges until `u` delivered three messages, or the settle window ends. */
async function exchangeUntilDelivered(mesh: LayoutMesh, sent: TransportCopy[]): Promise<readonly ALMessage[]> {
    const u = mesh.peers.get('u')!;
    for (let elapsedMs = 0; elapsedMs < SETTLE_MS && u.delivered.length < 3; elapsedMs += 50) {
        await exchangeInto(mesh, { totalMs: 50, stepMs: 50, carried: sent });
    }
    return u.delivered;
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
