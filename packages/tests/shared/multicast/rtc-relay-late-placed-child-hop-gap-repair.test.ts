import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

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
 * A stated limit (D706, kept by D1126): under a `hop` or `subtree` receipt a recipient behind a relay gets no gap
 * repair. `u` is in each sequence's frozen audience but the first layout (`UNPLACED_U`) has no row for it, so `b`
 * sends seq 1 and 2 to `c` alone. Once a layout puts `u` below `b`, seq 3 shows `u` the gap; `b` relays a rowless gap
 * NACK only under `none`, so `u` holds seq 3 to its bounded give-up and never gets seq 1 or 2. The `none` case repairs
 * in 600 ms (`rtc-relay-unplaced-ordered-gap-repair.test.ts`).
 */

/** Past the receiver's bounded hold of 7 to 10.5 s, and inside each send's 30 s deadline. */
const SETTLE_MS = 15_000;

type HopReceipt = 'hop' | 'subtree';

describe('an ordered hop- or subtree-receipted recipient a relay did not forward to while its layout left it unplaced', () => {
    useFakeClock();

    it.each(['hop', 'subtree'] as const satisfies readonly HopReceipt[])(
        'gets only the next %s-receipted sequence once a layout places it below the relay, after its bounded hold, and never the missed ones (D706)',
        async (ack) => {
            const mesh = createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4));
            const startedAtMs = Date.now();
            const sent: TransportCopy[] = [];
            const first = await send(mesh, createHopOrderedSend(1, ack), sent);
            const second = await send(mesh, createHopOrderedSend(2, ack), sent);

            for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
                acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_B));
            }
            await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
            const thirdSentAtMs = Date.now();
            const third = await send(mesh, createHopOrderedSend(3, ack), sent);
            const deliveredAfterMs = await exchangeUntilDelivered(mesh, sent) - thirdSentAtMs;
            await exchangeInto(mesh, { totalMs: thirdSentAtMs + SETTLE_MS - Date.now(), stepMs: 50, carried: sent });

            const beforeThird = { fromMs: startedAtMs, untilMs: thirdSentAtMs };
            expect(readCarryingEdges(sent, first, beforeThird)).toEqual(['a>b', 'b>c']);
            expect(readCarryingEdges(sent, second, beforeThird)).toEqual(['a>b', 'b>c']);
            expect(mesh.peers.get('u')!.delivered.map((message) => message.ordering?.seq)).toEqual([3]);
            // The receiver's bounded hold of 7 to 10.5 s runs from the gap it sees, which trails seq 3's send by the send's
            // exchange; measured 7.3 to 10.65 s from the send over 14 runs.
            expect(deliveredAfterMs).toBeGreaterThanOrEqual(7_000);
            expect(deliveredAfterMs).toBeLessThanOrEqual(11_000);
            // Under `none` the relay commits the same NACK and relays it up.
            const nackOutcomes = readGapNackOutcomesAtRelay(mesh, 'u');
            expect(nackOutcomes.length).toBeGreaterThan(0);
            expect(nackOutcomes.filter((outcome) => outcome !== 'not-handled')).toEqual([]);
            expect(readCopyCountTo(sent, 'd', [first, second, third])).toBe(0);
        },
        60_000
    );
});

async function send(mesh: LayoutMesh, message: ALMessage, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(message, 'hold');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
    return admitted.message;
}

/** Exchanges until `u` delivered a message, or the settle window ends; returns the clock then. */
async function exchangeUntilDelivered(mesh: LayoutMesh, sent: TransportCopy[]): Promise<number> {
    const u = mesh.peers.get('u')!;
    for (let elapsedMs = 0; elapsedMs < SETTLE_MS && u.delivered.length === 0; elapsedMs += 50) {
        await exchangeInto(mesh, { totalMs: 50, stepMs: 50, carried: sent });
    }
    return Date.now();
}

/** The relay `b`'s admission outcomes of the NACKs `fromPeerId` sent it. */
function readGapNackOutcomesAtRelay(mesh: LayoutMesh, fromPeerId: string): readonly string[] {
    return mesh.peers.get('b')!.diagnostics.flatMap((event) =>
        event.kind === 'admission-outcome' && event.typeId === AL_CONTROL_NACK_TYPE_ID && event.fromPeerId === fromPeerId
            ? [event.outcome]
            : []
    );
}

function createHopOrderedSend(seq: number, ack: HopReceipt): ALMessage {
    const message = newALBroadcastMessage({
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
            ordering: { orderingKey: 'feed', seq }
        }
    });
    return { ...message, qos: { ...message.qos, ack: { algo: ack } } };
}
