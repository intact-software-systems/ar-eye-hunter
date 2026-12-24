import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement, ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsSink
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundSendEffectId,
    toALOutboundQueueClaimIdentity
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import {
    AL_LINK_ESTIMATE_GAINS,
    ALOutboundLinkEstimates
} from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import { toALOutboundAttemptIdentity } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createReceiptTrackingFixture,
    receiptMessage,
    roomMessage
} from '../../../services/receipt-tracking-test-fixture.ts';
import { TestWebSocket } from '../../../websocket/test-web-socket.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    createVolatileOutboundTestStores,
    enqueueOutboundOrThrow,
    runOutboundWorkTask,
    toOutboundTestAck,
    trackOutboundTestAcks
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';
import {
    advanceOutboundClockTo,
    toOutboundTimelineReceiptTracking,
    toOutboundTimelineRepairPlan
} from '../outbound-timeline-test-fixture.ts';

import { toTestALAckPayload } from '../../../../al-control-test-payloads.ts';

const CONFIG: ALOutboundLinkEstimates.Config = {
    maxOpenMessages: 64,
    openMessageMaxAgeMs: 60_000,
    maxRtcPaths: 16,
    idleAfterMs: 60_000,
    gains: AL_LINK_ESTIMATE_GAINS
};
const DEQUEUE_TYPE = 'WS_OUTBOX';
const SENT = { status: 'sent', submissionAttempted: true } as const;
const TIMELINE_START_MS = Date.UTC(2026, 11, 23, 12);
/** A `receiver` receipt on two peers with a two-second window, as an RTC fan-out to two recipients tracks it. */
const TWO_PEER_RECEIPT = toOutboundTimelineReceiptTracking(['peer-1', 'peer-2']);
const NOT_READY = { status: 'not-ready', submissionAttempted: false, reason: 'no lane yet', retryAfterMs: 1 } as const;

/**
 * One connect's estimates measured as the browser sink measures them: in front of the sinks a real outbound runtime
 * states to, each observation stamped with the instant the test last set.
 */
interface MeasuredSinks {
    readonly estimates: ALOutboundLinkEstimates;
    /** Every settlement the runtime stated, in order. */
    readonly stated: ALDeliverySettlement[];
    readonly settlements: ALDeliverySettlementSink;
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink;
    setMonotonicMs(monotonicMs: number): void;
    readFigures(): ALOutboundLinkEstimates.Figures;
}

function createMeasuredSinks(config: ALOutboundLinkEstimates.Config = CONFIG): MeasuredSinks {
    const estimates = new ALOutboundLinkEstimates(config);
    const stated: ALDeliverySettlement[] = [];
    let nowMonotonicMs = 0;
    return {
        estimates,
        stated,
        settlements: (settlement) => {
            stated.push(settlement);
            estimates.recordSettlement(settlement, nowMonotonicMs);
        },
        diagnostics: (event) => estimates.recordDiagnostic(event),
        setMonotonicMs: (monotonicMs) => {
            nowMonotonicMs = monotonicMs;
        },
        readFigures: () => estimates.readFigures(nowMonotonicMs)
    };
}

/** One copy per next hop, as an RTC fan-out plans them; a message whose resource id starts `receipted` waits on each. */
function planCopiesTo(
    peerIds: readonly string[],
    lane: 'durable' | 'volatile' = 'durable'
): (msg: ALMessage) => ALOutboundDispatchPlan<OutboundTestPayload> {
    return (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane,
        preparedMessages: peerIds.map((peer) => ({ peer })),
        ackTracking: msg.route.resourceId.startsWith('receipted') ? trackOutboundTestAcks(peerIds) : undefined
    });
}

function hasSentCopies(sinks: MeasuredSinks, msgId: string, copies: number): boolean {
    const sent = sinks.stated.filter((settlement) => settlement.msgId === msgId && settlement.kind === 'attempt-settled' && settlement.outcome === 'sent');
    return sent.length === copies;
}

/** Runs the owner's batches, as its engine would, until every planned copy of the message has left. */
async function runWorkUntilSent(
    sinks: MeasuredSinks,
    runtime: object,
    sent: Readonly<{ msgId: string; copies: number; }>
): Promise<void> {
    await expect.poll(async () => {
        await runOutboundWorkTask(runtime);
        return hasSentCopies(sinks, sent.msgId, sent.copies);
    }, { timeout: 5_000, interval: 5 }).toBe(true);
}

function readAttemptIdentities(sinks: MeasuredSinks, msgId: string): readonly (string | undefined)[] {
    return sinks.stated.flatMap((settlement) =>
        settlement.msgId === msgId && settlement.kind === 'attempt-started'
            ? [decodeALOutboundSendEffectId(settlement.attemptId).right?.attemptIdentity]
            : []
    );
}

function createDequeueSource() {
    const open = Temporal.Duration.from({ milliseconds: 500 });
    return {
        types: new Set([DEQUEUE_TYPE]),
        resilience: ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, open, open, open))
    };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

describe('ALOutboundLinkEstimates in front of a real outbound runtime\'s sinks', () => {
    it('times no peer of an RTC message one of whose copies did not leave at its first run', async () => {
        const sinks = createMeasuredSinks();
        let heldRuns = 0;
        const runtime = createDefaultOutboundTestRuntime({
            carrier: 'rtc',
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: planCopiesTo(['peer-1', 'peer-2']),
            sendPreparedMessage: async (prepared) => {
                heldRuns += prepared.peer === 'peer-2' ? 1 : 0;
                return prepared.peer === 'peer-2' && heldRuns <= 2 ? NOT_READY : SENT;
            }
        });
        const message = createOutboundMessage('receipted-held-copy');

        // The copy to peer-1 leaves at 0 and is answered at 5; the copy to peer-2 leaves at 205 and is answered at 210.
        await enqueueOutboundOrThrow(runtime, message);
        sinks.setMonotonicMs(5);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');
        sinks.setMonotonicMs(205);
        await runWorkUntilSent(sinks, runtime, { msgId: message.id.msgId, copies: 2 });
        sinks.setMonotonicMs(210);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-2'), 'peer');

        // Both copies ran under the first dispatch's identity, so no settlement says which of them a peer answers.
        expect(new Set(readAttemptIdentities(sinks, message.id.msgId))).toEqual(new Set([toALOutboundAttemptIdentity({})]));
        const figures = sinks.readFigures();
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.rtc.loss).toMatchObject({ firstAttemptCompletions: 1, retransmittedMessages: 0 });
        expect(figures.rtc.backpressure.firstSends).toBe(1);
        expect(figures.openMessages).toBe(0);
    });

    it('takes one share sample, a 1, from a message part of whose receipt came before its ACK-timeout resend', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(TIMELINE_START_MS);
        const sinks = createMeasuredSinks();
        const stores = createDefaultOutboundTestStores();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            carrier: 'rtc',
            settlements: (settlement) => {
                sinks.setMonotonicMs(Date.now() - TIMELINE_START_MS);
                sinks.settlements(settlement);
            },
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: (msg) => ({ ...planCopiesTo(['peer-1', 'peer-2'])(msg), ackTracking: TWO_PEER_RECEIPT }),
            planRepairMessage: async (msg, request) => toOutboundTimelineRepairPlan({ msg, request, tracking: TWO_PEER_RECEIPT, copy: { peer: 'peer-2' } }),
            sendPreparedMessage: async () => SENT
        });
        const message = createOutboundMessage('partly-confirmed-then-resent', { ttlMs: 60_000 });
        const page = { runtime, stores };

        // peer-1 answers at 100 ms, the window ends at 2,000 ms and resends, and peer-2 completes it at 2,500 ms.
        await enqueueOutboundOrThrow(runtime, message);
        await advanceOutboundClockTo(page, TIMELINE_START_MS + 100);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');
        await advanceOutboundClockTo(page, TIMELINE_START_MS + 2_500);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-2'), 'peer');

        expect(readAttemptIdentities(sinks, message.id.msgId).filter((identity) => identity !== toALOutboundAttemptIdentity({})))
            .toHaveLength(1);
        expect(sinks.stated.at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
        expect(sinks.readFigures().rtc.loss).toEqual({
            firstAttemptCompletions: 0,
            retransmittedMessages: 1,
            receiptExhaustedMessages: 0,
            retransmittedShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 500 }
        });
    });

    it('times a WS message from the send that follows a `not-ready` attempt of its one copy', async () => {
        const sinks = createMeasuredSinks();
        let runs = 0;
        const runtime = createDefaultOutboundTestRuntime({
            carrier: 'ws',
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: planCopiesTo(['peer-1']),
            sendPreparedMessage: async () => (runs += 1) <= 2 ? NOT_READY : SENT
        });
        const message = createOutboundMessage('receipted-late-send');

        await enqueueOutboundOrThrow(runtime, message);
        sinks.setMonotonicMs(205);
        await runWorkUntilSent(sinks, runtime, { msgId: message.id.msgId, copies: 1 });
        sinks.setMonotonicMs(210);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');

        expect(sinks.readFigures().ws.receiptLatency.hop).toMatchObject({ meanMs: 5, sampleCount: 1 });
    });

    it('times a dequeued message whose only send ran on its queue row\'s second claim', async () => {
        const sinks = createMeasuredSinks();
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        let authorityReads = 0;
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            dequeue: createDequeueSource(),
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            readDequeueAuthority: async () => {
                authorityReads += 1;
                if (authorityReads === 1) {
                    throw new Error('authority unavailable');
                }
                return undefined;
            },
            planOutgoingMessage: planCopiesTo(['peer-1']),
            sendPreparedMessage: async () => SENT
        });
        const message = createOutboundMessage('receipted-second-claim');
        await runtime.ready();

        await outbox.enqueueIfAbsent(QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant()));
        await runWorkUntilSent(sinks, runtime, { msgId: message.id.msgId, copies: 1 });
        sinks.setMonotonicMs(40);
        await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');

        const [attemptIdentity, ...others] = readAttemptIdentities(sinks, message.id.msgId);
        expect(others).toEqual([]);
        expect(attemptIdentity?.startsWith(toALOutboundQueueClaimIdentity(2, '').slice(0, -3))).toBe(true);
        const figures = sinks.readFigures();
        expect(figures.ws.receiptLatency.hop).toMatchObject({ meanMs: 40, sampleCount: 1 });
        expect(figures.ws.loss).toMatchObject({ firstAttemptCompletions: 1, retransmittedMessages: 0 });
        expect(figures.ws.backpressure.firstSends).toBe(1);
    });

    it.each(['durable', 'volatile'] as const)(
        'is told nothing but the attempt of an immediate send that tracks no receipt, and lets it go by age (%s lane)',
        async (lane) => {
            const sinks = createMeasuredSinks();
            const runtime = createDefaultOutboundTestRuntime({
                carrier: 'rtc',
                volatileStores: createVolatileOutboundTestStores(),
                settlements: sinks.settlements,
                diagnostics: sinks.diagnostics,
                planOutgoingMessage: planCopiesTo(['peer-1'], lane),
                sendPreparedMessage: async () => SENT
            });

            const enqueued = await runtime.enqueueIfAbsent(createOutboundMessage('best-effort'));
            await runOutboundWorkTask(runtime);

            // The receipt the carrier tracks is in the enqueue result alone: no settlement states it, and none follows.
            expect(enqueued.trackedReceiptAlgo).toBe('none');
            expect(sinks.stated.map((settlement) => settlement.kind)).toEqual(['attempt-started', 'attempt-settled']);
            expect(sinks.readFigures().openMessages).toBe(1);
            sinks.setMonotonicMs(CONFIG.openMessageMaxAgeMs);
            expect(sinks.readFigures().openMessages).toBe(1);
            sinks.setMonotonicMs(CONFIG.openMessageMaxAgeMs + 1);
            expect(sinks.readFigures()).toMatchObject({ openMessages: 0, evictedOpenMessages: 0 });
        }
    );

    it('is told nothing but the attempt of a dequeued send that tracks no receipt', async () => {
        const sinks = createMeasuredSinks();
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            dequeue: createDequeueSource(),
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: planCopiesTo(['peer-1']),
            sendPreparedMessage: async () => SENT
        });
        const message = createOutboundMessage('best-effort-dequeued');
        await runtime.ready();

        await outbox.enqueueIfAbsent(QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant()));
        await runWorkUntilSent(sinks, runtime, { msgId: message.id.msgId, copies: 1 });
        await runOutboundWorkTask(runtime);

        expect(sinks.stated.map((settlement) => settlement.kind)).toEqual(['attempt-started', 'attempt-settled']);
    });

    it('counts the open message its cap let go, whose receipt then gives no sample', async () => {
        const sinks = createMeasuredSinks({ ...CONFIG, maxOpenMessages: 4 });
        const runtime = createDefaultOutboundTestRuntime({
            carrier: 'rtc',
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: planCopiesTo(['peer-1']),
            sendPreparedMessage: async () => SENT
        });
        const receipted = createOutboundMessage('receipted-under-load');

        await enqueueOutboundOrThrow(runtime, receipted);
        for (let index = 0; index < 4; index += 1) {
            sinks.setMonotonicMs(index + 1);
            await enqueueOutboundOrThrow(runtime, createOutboundMessage(`best-effort-${index}`));
        }
        sinks.setMonotonicMs(20);
        await runtime.acceptControlMessage(toOutboundTestAck(receipted, 'peer-1'), 'peer');

        const figures = sinks.readFigures();
        expect(figures).toMatchObject({ openMessages: 4, evictedOpenMessages: 1 });
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.rtc.loss.firstAttemptCompletions).toBe(0);
    });

    it('samples a relay forward\'s acknowledgement on its child\'s path, as the relay\'s own send would be', async () => {
        const sinks = createMeasuredSinks();
        const relay = createDefaultOutboundTestRuntime({
            carrier: 'rtc',
            settlements: sinks.settlements,
            diagnostics: sinks.diagnostics,
            planOutgoingMessage: planCopiesTo(['d']),
            relayForward: { peerId: 'c', planRetry: async () => undefined },
            sendPreparedMessage: async () => SENT
        });
        // `self` originated it; the relay `c` holds the row as its forward to its child `d`.
        const forwarded = createOutboundMessage('receipted-forward');

        await enqueueOutboundOrThrow(relay, forwarded);
        sinks.setMonotonicMs(25);
        const admitted = await relay.acceptControlMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'ack-from-d', ts: 1, senderId: 'd', traceId: 'trace-relay-forward' },
                toTestALAckPayload({
                    ackedMsgId: forwarded.id.msgId,
                    originPeerId: 'self',
                    fromPeerId: 'd',
                    toPeerId: 'c',
                    status: 'accepted'
                })
            ),
            'peer'
        );

        expect(admitted.kind).toBe('committed');
        expect(sinks.readFigures().rtc.receiptLatency).toMatchObject([
            { mode: 'hop', peerId: 'd', meanMs: 25, sampleCount: 1 }
        ]);
        expect(sinks.readFigures().rtc.loss.firstAttemptCompletions).toBe(1);
    });

    it('samples a WS `hop` receipt, which the server itself confirms, as the hop\'s receipt and the first answer', async () => {
        const sinks = createMeasuredSinks();
        const fixture = await createReceiptTrackingFixture({
            serverPeerId: 'server',
            settlementSink: sinks.settlements,
            diagnosticsSink: sinks.diagnostics
        });
        const message: ALMessage = {
            ...roomMessage(),
            delivery: { reliability: 'at-least-once', ack: 'none' },
            qos: { ack: { algo: 'hop' } }
        };

        await fixture.service.enqueueOutboxIfAbsent(message);
        await expect.poll(() => hasSentCopies(sinks, message.id.msgId, 1)).toBe(true);
        sinks.setMonotonicMs(12);
        await fixture.service.acceptIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'ack-from-server', ts: 1, senderId: 'server', traceId: 'trace-ws-hop' },
                toTestALAckPayload({
                    ackedMsgId: message.id.msgId,
                    fromPeerId: 'server',
                    toPeerId: 'self',
                    status: 'accepted',
                    carrier: 'ws'
                })
            )
        );

        // The row counts its next hop, the server, and states it as its recipient list too.
        expect(sinks.stated.at(-1)).toMatchObject({
            kind: 'acknowledgement',
            mode: 'hop',
            confirmedHopPeerIds: ['server'],
            confirmedRecipientPeerIds: ['server']
        });
        expect(sinks.readFigures().ws).toMatchObject({
            firstAnswerLatency: { meanMs: 12, sampleCount: 1 },
            receiptLatency: { hop: { meanMs: 12, sampleCount: 1 }, receiver: undefined }
        });
    });

    it('times a WS client\'s first answer from the server apart from the receipt its recipients complete', async () => {
        const sinks = createMeasuredSinks();
        const fixture = await createReceiptTrackingFixture({
            serverPeerId: 'server',
            settlementSink: sinks.settlements,
            diagnosticsSink: sinks.diagnostics
        });
        const message = roomMessage();

        await fixture.service.enqueueOutboxIfAbsent(message);
        await expect.poll(() => hasSentCopies(sinks, message.id.msgId, 1)).toBe(true);
        sinks.setMonotonicMs(30);
        await fixture.service.acceptIncomingMessage(receiptMessage('admitted', []));

        // The server's first answer confirms nobody: it is the first-hop round trip and no recipient's receipt.
        expect(sinks.stated.at(-1)).toMatchObject({ kind: 'acknowledgement', confirmedRecipientPeerIds: [], complete: false });
        expect(sinks.readFigures().ws).toMatchObject({
            firstAnswerLatency: { meanMs: 30, sampleCount: 1 },
            receiptLatency: { receiver: undefined }
        });

        sinks.setMonotonicMs(400);
        await fixture.service.acceptIncomingMessage(receiptMessage('complete', ['b', 'c']));

        expect(sinks.readFigures().ws).toMatchObject({
            firstAnswerLatency: { meanMs: 30, sampleCount: 1, lastSampleAgeMs: 370 },
            receiptLatency: { receiver: { meanMs: 400, sampleCount: 1 } }
        });
    });
});
