import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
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

    it.each([
        { carrierGap: 'hand-over' as const, copiesToRelay: 2, endsAfterMs: 4_000 },
        { carrierGap: 'hold' as const, copiesToRelay: 4, endsAfterMs: 8_000 }
    ])(
        'ends a leg admitted to $carrierGap after $copiesToRelay copies that reach nobody new',
        async ({ carrierGap, copiesToRelay, endsAfterMs }) => {
            const leg = await sendPastFinishedRelay(carrierGap);

            expect(leg.copiesToRelay).toBe(copiesToRelay);
            expect(leg.edges).toEqual(['a>b', 'a>d', 'b>c']);
            expect(leg.endedAtMs - leg.sentAtMs).toBeGreaterThanOrEqual(endsAfterMs);
            expect(leg.endedAtMs - leg.sentAtMs).toBeLessThanOrEqual(endsAfterMs + copiesToRelay * STEP_MS);
        },
        60_000
    );

    it('keeps a budget of no resends that the application asks for', async () => {
        const leg = await sendPastFinishedRelay('hand-over', { retry: { algo: 'exp-backoff', opts: { maxAttempts: 0 } } });

        expect(leg.copiesToRelay).toBe(1);
        expect(leg.endedAtMs - leg.sentAtMs).toBeLessThanOrEqual(2_000 + 2 * STEP_MS);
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
async function sendPastFinishedRelay(carrierGap: RtcCarrierGapAdmission, qos: ALQosPolicyRequest = {}): Promise<EndedLeg> {
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4),
        initialTree: C_BELOW_B,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [C_BELOW_B, U_BELOW_C]),
        copyBudget: 400
    });
    const carried: TransportCopy[] = [];
    const sentAtMs = Date.now();
    const { message, verdict, reason } = await mesh.origin.manager.enqueueLegIfAbsent(createRoomSend(qos), carrierGap);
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

function createRoomSend(qos: ALQosPolicyRequest): ALMessage {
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
            qos,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: ['b', 'c', 'd', 'u']
        }
    });
}
