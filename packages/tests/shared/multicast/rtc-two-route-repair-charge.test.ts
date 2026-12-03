import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toALOutboundRepairRequesterKey } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import { drainUntil } from '../advance-until.ts';
import { ORIGIN_ROOM, type RtcOriginOverlayFixture } from './rtc-origin-overlay-fixture.ts';
import { createOriginRelayChain, type OriginRelayChain } from './rtc-relay-chain-test-support.ts';
import { GRANTS } from './rtc-relay-gap-chain-fixture.ts';

import { signTestALReceiptControl, toTestALNackPayload } from '../../al-control-test-payloads.ts';

/** The origin `a` linked to the member `c` directly and through the relay `r`, which is linked to `c` as well. */
const MEMBER_ON_TWO_ROUTES = { a: ['r', 'c'], r: ['a', 'c'], c: ['a', 'r'] } as const;

type Route = 'direct' | 'relayed';

interface GapReport {
    readonly route: Route;
    readonly gapRequestNumber: number;
}

describe('an RTC origin whose member reports one gap directly and through a relay', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('charges the member once for one request reported on both routes, and sends a repair copy to each requester', async () => {
        const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const repairsBefore = readRepairCopies(origin, missing);

        const outcomes = [
            await reportGap(chain, revealing, { route: 'direct', gapRequestNumber: 1 }),
            await reportGap(chain, revealing, { route: 'relayed', gapRequestNumber: 1 })
        ];
        await drainUntil(() => readRepairCopies(origin, missing).r > repairsBefore.r);

        expect(outcomes).toEqual(['committed', 'committed']);
        expect(await readMemberRepairAttempts(origin, missing)).toBe(1);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 1, r: repairsBefore.r + 1 });
    });

    it('settles the member\'s fifth request skipped as exhausted after four requests on both routes spent the budget of four', async () => {
        const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const repairsBefore = readRepairCopies(origin, missing);
        const served = [1, 2, 3, 4].flatMap((gapRequestNumber): readonly GapReport[] => [
            { route: 'direct', gapRequestNumber },
            { route: 'relayed', gapRequestNumber }
        ]);
        const attemptsAfterEach: number[] = [];
        for (const gap of served) {
            const peerId = gap.route === 'direct' ? 'c' : 'r';
            const copiesBefore = readRepairCopies(origin, missing)[peerId];
            await reportGap(chain, revealing, gap);
            await drainUntil(() => readRepairCopies(origin, missing)[peerId] > copiesBefore);
            attemptsAfterEach.push(await readMemberRepairAttempts(origin, missing));
        }
        expect(attemptsAfterEach).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 4, r: repairsBefore.r + 4 });
        expect(readSkippedVerdicts(origin, missing)).toEqual([]);

        await reportGap(chain, revealing, { route: 'direct', gapRequestNumber: 5 });
        await drainUntil(() => readSkippedVerdicts(origin, missing).length > 0);

        expect(readSkippedVerdicts(origin, missing)).toEqual([{
            kind: 'skipped',
            reason: 'repair-exhausted',
            detail: `The repair of ${missing.id.msgId} ran out of retransmits after 4 of 4.`
        }]);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 4, r: repairsBefore.r + 4 });
        expect(await readMessageEnded(origin, missing)).toBe(true);
    });
});

/** The member's gap NACK for seq 2 revealed by seq 3: its own, or the relay's copy carrying the member's signature. */
async function reportGap(chain: OriginRelayChain, revealing: ALMessage, { route, gapRequestNumber }: GapReport): Promise<string> {
    const fromPeerId = route === 'direct' ? 'c' : 'r';
    const nack = {
        type: 'nack',
        payload: toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: 'c',
            reason: 'gap',
            orderingKey: toALOrderingTrackKey(revealing),
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber,
            observedAtEpochMs: Date.now()
        })
    } as const;
    const payload = route === 'direct' ? nack.payload : (await signTestALReceiptControl(chain.keys.c!, nack)).payload;
    const result = await chain.origin.manager.acceptControlMessage(newALNackControlMessage(
        { v: 4, msgId: `gap-${route}-${gapRequestNumber}`, ts: Date.now(), senderId: fromPeerId, traceId: revealing.id.traceId },
        payload
    ));
    return result.kind;
}

/** The origin's seq 2 and 3 of a room broadcast that asks for no receipt and froze no audience. */
async function publishUnfrozenFrames(origin: RtcOriginOverlayFixture): Promise<readonly [ALMessage, ALMessage]> {
    const frames = [toUnfrozenFrame(2), toUnfrozenFrame(3)] as const;
    for (const frame of frames) {
        const sentBeforeFrame = origin.channels.r!.sent.length;
        expect((await origin.manager.enqueueLegIfAbsent(frame, 'hold')).verdict.kind).toBe('admitted');
        await drainUntil(() => origin.channels.r!.sent.length > sentBeforeFrame);
    }
    return frames;
}

function toUnfrozenFrame(seq: number): ALMessage {
    return newALBroadcastMessage({
        scope: 'room',
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: `two-route-${seq}`, contextId: ORIGIN_ROOM.groupId },
        typeId: 'room.chat.v1',
        resource: { text: `two route ${seq}` },
        options: {
            groupRef: ORIGIN_ROOM,
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            ordering: { orderingKey: 'chat', epoch: 1, seq }
        }
    });
}

function readRepairCopies(origin: RtcOriginOverlayFixture, message: ALMessage): { readonly c: number; readonly r: number; } {
    const count = (peerId: string) => origin.channels[peerId]!.sent.filter((copy) => copy.id.msgId === message.id.msgId).length;
    return { c: count('c'), r: count('r') };
}

function readSkippedVerdicts(
    origin: RtcOriginOverlayFixture,
    message: ALMessage
): readonly ALDeliveryAdmissionVerdict[] {
    return origin.settlements.flatMap((settlement) =>
        settlement.kind === 'admission' && settlement.msgId === message.id.msgId && settlement.verdict.kind === 'skipped'
            ? [settlement.verdict]
            : []
    );
}

/** The attempts the origin's repair-attempt row charges the member `c`, from whichever pair holds the send. */
async function readMemberRepairAttempts(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<number> {
    const read = {
        msg: message,
        planner: (planned: ALMessage) => ({ msg: planned, dropReasonCode: undefined, lane: 'volatile' as const, preparedMessages: [] }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue' as const,
        stampsAppliedSupersedence: false
    };
    const requesterKey = toALOutboundRepairRequesterKey({ requestedByPeerId: 'c' });
    for (const store of [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore]) {
        const attempt = store === undefined ? undefined : (await store.readOutgoingMessage(read)).repairAttempt;
        if (attempt !== undefined) {
            return attempt.attemptsByRequester[requesterKey] ?? 0;
        }
    }
    return 0;
}

/** Whether the origin ended the message, in whichever pair holds it. */
async function readMessageEnded(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<boolean> {
    for (const store of [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore]) {
        const stored = store === undefined ? undefined : await store.readStoredMessage(message.id.msgId);
        if (stored !== undefined) {
            return stored.ended;
        }
    }
    return false;
}
