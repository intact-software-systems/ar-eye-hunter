import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import { toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';

/** A hop receipt on `peer-1` that times out after two seconds, three attempts in all. */
function toTimedPlan(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        ackTracking: {
            enabled: true,
            timeoutMs: 2_000,
            maxAttempts: 3,
            expectedPeerIds: ['peer-1'],
            nextHopPeerIds: ['peer-1'],
            mode: 'hop'
        }
    };
}

/**
 * Sends one message whose receipt times out, through a relay forward row when `relayForward` is set, and lets its
 * receipt window's ack-timeout hint run: what the carrier sent, and every row named to a running batch meanwhile.
 */
async function runAckTimeoutRetry(relayForward: boolean): Promise<{ sends: number; expedited: readonly (readonly string[])[]; }> {
    const expedite = vi.spyOn(ALWorkLoop.prototype, 'expedite');
    let sends = 0;
    const runtime = createDefaultOutboundTestRuntime({
        recipientAuthentication: { kind: 'carrier' },
        sendPreparedMessage: async () => {
            sends += 1;
            return { status: 'sent' as const, submissionAttempted: true };
        },
        planOutgoingMessage: toTimedPlan,
        // The relay `self` forwarded the copy; its re-send plans through the relay forward alone.
        ...(relayForward ? { relayForward: { peerId: 'self', planRetry: async (msg: ALMessage) => toTimedPlan(msg) } } : {})
    });
    await enqueueOutboundOrThrow(runtime, createOutboundMessage(relayForward ? 'relay-forward-retry' : 'ack-timeout-retry'));
    const firstSends = sends;

    await vi.advanceTimersByTimeAsync(2_500);

    return { sends: sends - firstSends, expedited: expedite.mock.calls.map(([keys]) => keys.map(toKeyAsString)) };
}

describe('the rows a repair hint\'s run names to the running batch (D1125)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('names no send of an ack-timeout retry: it waits for its place as any committed send does', async () => {
        const { sends, expedited } = await runAckTimeoutRetry(false);

        expect(sends).toBe(1);
        expect(expedited).toEqual([]);
    });

    it('names no send of a relay forward\'s re-send at its receipt window', async () => {
        const { sends, expedited } = await runAckTimeoutRetry(true);

        expect(sends).toBe(1);
        expect(expedited).toEqual([]);
    });

    it('names no hint for a gap NACK whose commit wrote none: its message\'s deadline passed', async () => {
        vi.useRealTimers();
        let nowMs = Date.now();
        const stores = createDefaultOutboundTestStores();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            nowMs: () => nowMs,
            workNowMs: () => nowMs,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
                repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 3 }
            }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const track = [1, 2, 3].map((seq): ALMessage => ({
            ...createOutboundMessage(`expired-track-seq-${seq}`, { ttlMs: 60_000 }),
            ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
        }));
        for (const message of track) {
            await enqueueOutboundOrThrow(runtime, message);
        }
        await waitForOutboundWorkDrained(stores);
        const expedite = vi.spyOn(ALWorkLoop.prototype, 'expedite');
        nowMs += 120_000;

        const admitted = await runtime.acceptControlMessage(
            newALNackControlMessage(
                { v: 4, msgId: 'control-gap-expired', ts: 1, senderId: 'peer-1', traceId: 'trace-expired-gap' },
                toTestALNackPayload({
                    msgId: track[2]!.id.msgId,
                    fromPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-1',
                    toPeerId: 'self',
                    reason: 'gap',
                    observedAtEpochMs: 1,
                    orderingKey: toALOrderingTrackKey(track[0]!)!,
                    expectedSeq: 2,
                    missingRanges: [{ from: 2, to: 2 }]
                })
            ),
            'peer'
        );
        await runtime.dispose();

        expect(admitted).toEqual({ kind: 'committed' });
        expect(expedite.mock.calls.flatMap(([keys]) => keys.map(toKeyAsString))).toEqual([]);
    });
});
