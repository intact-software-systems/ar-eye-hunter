import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeInto,
    LATE_PLACED_U_SESSION_IDS,
    readCarryingEdges,
    toOpenEdgePeerIds,
    toPromotedLayout,
    WHOLE_EXCHANGE,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/** `u` has no place yet; the relay `b` completes its row for the message with its child `c`. */
const C_BELOW_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a'] };
/** `u` two steps below the relay `b`, whose child `c` has confirmed (D1161, D1215). */
const U_BELOW_C: SessionNextHops = { ...C_BELOW_B, c: ['b', 'u'], u: ['c'] };

/** Past the end of every receipt, inside the message's 30 s lifetime. */
const SETTLE_MS = 12_000;
/** The exchange carries frames and moves the clock in steps of this. */
const STEP_MS = 50;

describe('when the RTC leg of a send ends for a page placed two steps below a relay that has finished', () => {
    useFakeClock();

    it('ends after three resends that reach nobody new, whether or not a fallback waits for it', async () => {
        for (const carrierGap of ['hand-over', 'hold'] as const) {
            const { sentAtMs, endedAtMs, copiesToRelay, edges } = await sendPastFinishedRelay(carrierGap);

            expect(copiesToRelay, carrierGap).toBe(4);
            expect(edges, carrierGap).toEqual(['a>b', 'a>d', 'b>c']);
            expect(endedAtMs - sentAtMs, carrierGap).toBeGreaterThanOrEqual(8_000);
            expect(endedAtMs - sentAtMs, carrierGap).toBeLessThanOrEqual(8_000 + 4 * STEP_MS);
        }
    }, 60_000);
});

interface EndedLeg {
    readonly sentAtMs: number;
    readonly endedAtMs: number;
    /** How often the origin gave the relay above `u` the message, the first copy among them. */
    readonly copiesToRelay: number;
    /** Every link that carried the message, each once: none of them leads to `u`. */
    readonly edges: readonly string[];
}

/** The origin sends, `u` is placed below `c` a moment later, and the RTC leg runs to its end with `u` unconfirmed. */
async function sendPastFinishedRelay(carrierGap: RtcCarrierGapAdmission): Promise<EndedLeg> {
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4),
        initialTree: C_BELOW_B,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [C_BELOW_B, U_BELOW_C]),
        copyBudget: 400
    });
    const carried: TransportCopy[] = [];
    const sentAtMs = Date.now();
    const { message, verdict, reason } = await mesh.origin.manager.enqueueLegIfAbsent(createRoomSend(), carrierGap);
    expect(verdict.kind, reason).toBe('admitted');
    await exchangeInto(mesh, { totalMs: 200, stepMs: STEP_MS, carried });
    for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_C));
    }
    await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: STEP_MS, carried });

    const ends = mesh.origin.settlements.filter(({ kind }) => kind === 'receipt-exhausted');
    expect(ends).toEqual([expect.objectContaining({ msgId: message.id.msgId, unconfirmedPeerIds: ['u'] })]);
    return {
        sentAtMs,
        endedAtMs: ends[0]!.atMs,
        copiesToRelay: carried.filter((copy) => copy.fromPeerId === 'a' && copy.toPeerId === 'b' && copy.message.id.msgId === message.id.msgId).length,
        edges: readCarryingEdges(carried, message, WHOLE_EXCHANGE)
    };
}

function createRoomSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'late-placed', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: ['b', 'c', 'd', 'u']
        }
    });
}
