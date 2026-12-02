import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRepairRequest
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundRepairRequesterKey } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    drainOutboundWorkDueNow,
    enqueueOutboundOrThrow,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

const MEMBER = 'member';
const RELAY = 'relay';
const MAX_REPAIRS = 4;
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } as const;

/** A `receiver` receipt that expects `member`, sent through `relay` as a next hop, under a budget of four repairs. */
const planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
    ackTracking: {
        enabled: true,
        timeoutMs: 60_000,
        maxAttempts: 3,
        expectedPeerIds: [MEMBER],
        nextHopPeerIds: [RELAY],
        mode: 'receiver'
    },
    repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: MAX_REPAIRS }
});

/** As the RTC planner does, one repair copy addressed to the peer that asked. */
async function planRepairMessage(
    msg: ALMessage,
    request: ALOutboundRepairRequest
): Promise<ALOutboundDispatchPlan<OutboundTestPayload>> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'repair', msgId: msg.id.msgId, peer: request.requestedByPeerId ?? '-' }]
    };
}

function createOrderedRoomMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`msg-seq-${seq}`),
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [MEMBER], snapshotVersion: 1 },
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

interface GapReport {
    readonly route: 'direct' | 'relayed';
    readonly gapRequestNumber: number;
}

/** `member`'s gap NACK for seq 1, revealed by seq 2: sent by `member` itself, or forwarded by `relay` for it. */
function toGapNack(revealing: ALMessage, trackKey: string, { route, gapRequestNumber }: GapReport): ALMessage {
    const fromPeerId = route === 'direct' ? MEMBER : RELAY;
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `control-${route}-${gapRequestNumber}`,
            ts: 1,
            senderId: fromPeerId,
            traceId: 'trace-al-outbound-two-route-repair-charge'
        },
        {
            msgId: revealing.id.msgId,
            fromPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId: MEMBER,
            originPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: trackKey,
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }],
            gapRequestNumber,
            relayHopsLeft: AL_GAP_NACK_RELAY_HOP_LIMIT,
            proof: null
        }
    );
}

async function readMemberRepairAttempts(stores: OutboundTestStores, message: ALMessage): Promise<number> {
    const read = await stores.admissionStore.readOutgoingMessage({
        msg: message,
        planner: planOutgoingMessage,
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
    return read.repairAttempt?.attemptsByRequester[toALOutboundRepairRequesterKey({ requestedByPeerId: MEMBER })] ?? 0;
}

interface TwoRouteFixture {
    readonly stores: OutboundTestStores;
    readonly first: ALMessage;
    readonly repairs: string[];
    readonly settlements: ALDeliverySettlement[];
    report(gap: GapReport): Promise<string>;
}

async function createTwoRouteFixture(): Promise<TwoRouteFixture> {
    const repairs: string[] = [];
    const settlements: ALDeliverySettlement[] = [];
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        settlements: (settlement) => settlements.push(settlement),
        planOutgoingMessage,
        planRepairMessage,
        sendPreparedMessage: async (prepared) => {
            if (prepared.kind === 'repair') {
                repairs.push(`${prepared.msgId} to ${prepared.peer}`);
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const [first, second] = [1, 2].map(createOrderedRoomMessage) as [ALMessage, ALMessage];
    for (const message of [first, second]) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    const trackKey = toALOrderingTrackKey(first)!;
    return {
        stores,
        first,
        repairs,
        settlements,
        report: async (gap) => {
            const accepted = await runtime.acceptControlMessage(toGapNack(second, trackKey, gap), 'peer');
            await drainOutboundWorkDueNow(runtime, stores);
            return accepted.kind;
        }
    };
}

function toSkippedVerdicts(settlements: readonly ALDeliverySettlement[], msgId: string): readonly unknown[] {
    return settlements.flatMap((settlement) =>
        settlement.kind === 'admission' && settlement.msgId === msgId && settlement.verdict.kind === 'skipped'
            ? [settlement.verdict]
            : []
    );
}

describe('a receiver whose one gap request reaches the origin directly and through a relay', () => {
    it('charges a receiver twice for one request reported directly and through a relay, and writes a repair frame to each', async () => {
        const fixture = await createTwoRouteFixture();

        expect(await fixture.report({ route: 'direct', gapRequestNumber: 1 })).toBe('committed');
        expect(await fixture.report({ route: 'relayed', gapRequestNumber: 1 })).toBe('committed');

        expect(await readMemberRepairAttempts(fixture.stores, fixture.first)).toBe(2);
        expect(fixture.repairs).toEqual([`${fixture.first.id.msgId} to ${MEMBER}`, `${fixture.first.id.msgId} to ${RELAY}`]);
        expect(toSkippedVerdicts(fixture.settlements, fixture.first.id.msgId)).toEqual([]);
    });

    it('spends a budget of four on two requests reported on both routes, and settles the third request skipped as exhausted and ends the message', async () => {
        const fixture = await createTwoRouteFixture();
        const served: readonly GapReport[] = [
            { route: 'direct', gapRequestNumber: 1 },
            { route: 'relayed', gapRequestNumber: 1 },
            { route: 'direct', gapRequestNumber: 2 },
            { route: 'relayed', gapRequestNumber: 2 }
        ];
        const attemptsAfterEach: number[] = [];
        for (const gap of served) {
            await fixture.report(gap);
            attemptsAfterEach.push(await readMemberRepairAttempts(fixture.stores, fixture.first));
        }
        expect(attemptsAfterEach).toEqual([1, 2, 3, 4]);
        expect(fixture.repairs).toHaveLength(4);
        expect(toSkippedVerdicts(fixture.settlements, fixture.first.id.msgId)).toEqual([]);

        await fixture.report({ route: 'direct', gapRequestNumber: 3 });

        expect(fixture.repairs).toHaveLength(4);
        expect(toSkippedVerdicts(fixture.settlements, fixture.first.id.msgId)).toEqual([{
            kind: 'skipped',
            reason: 'repair-exhausted',
            detail: `The repair of ${fixture.first.id.msgId} ran out of retransmits after 4 of 4.`
        }]);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.first.id.msgId))?.ended).toBe(true);

        expect(await fixture.report({ route: 'relayed', gapRequestNumber: 3 })).toBe('committed');
        expect(fixture.repairs).toHaveLength(4);
        expect(toSkippedVerdicts(fixture.settlements, fixture.first.id.msgId)).toHaveLength(1);
    });
});
