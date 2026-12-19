import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALOutboundControlAdmissionResult,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained,
    waitUntil
} from '../outbound-runtime-test-fixture.ts';

/** What each ordinary send costs on the faked clock: the carrier's time to take one copy. */
const SEND_MS = 1_000;

/** One durable batch after the NACK arrived: the effects it claimed, in run order. */
interface ObservedBatch {
    readonly startedAtMs: number;
    readonly claims: readonly string[];
}

/** When, after the NACK reached the lane, its admission settled, its hint was claimed and its repair reached the carrier. */
interface ObservedRepair {
    readonly admissionSettledMs: number;
    readonly hintClaimedMs: number;
    readonly repairSentMs: number;
    readonly ordinarySendsBeforeRepair: number;
    readonly batches: readonly ObservedBatch[];
}

interface MeasureInput {
    /** How many unrelated sends the batch the NACK arrives in claims. */
    readonly claimsInBatch: number;
    /** Whether each of those sends admits one more unrelated send, so the following batches are not empty. */
    readonly stream: boolean;
}

/** An unrelated send the carrier holds until the test has done what arrives during it. */
interface HeldSend {
    readonly label: string;
    readonly release: () => void;
}

/** The carrier's held sends, handed to the test one at a time in the order the carrier took them. */
function createHeldSends(): { hold: (label: string) => Promise<void>; next: () => Promise<HeldSend>; } {
    const handed = [Promise.withResolvers<HeldSend>()];
    let taken = 0;
    return {
        hold: async (label) => {
            const released = Promise.withResolvers<void>();
            handed.at(-1)!.resolve({ label, release: () => released.resolve() });
            handed.push(Promise.withResolvers<HeldSend>());
            await released.promise;
        },
        next: async () => await handed[taken++]!.promise
    };
}

afterEach(() => {
    vi.useRealTimers();
});

function toOrderedMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`track-seq-${seq}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

function toGapNack(track: readonly ALMessage[]): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-repair-batch-crossings' },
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
    );
}

/**
 * Sends a three-message ordered track, then holds one batch on a gate send while `claimsInBatch` unrelated sends
 * commit, so the next batch claims them all. A gap NACK for sequence 2 arrives during that batch's first send. Each
 * ordinary send advances the faked clock by `SEND_MS`; nothing else does, so every time below counts sends.
 */
async function measureRepairAfterMidBatchNack(input: MeasureInput): Promise<ObservedRepair> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000_000_000);
    let measuring = false;
    // One object the carrier and the sink read, set once the NACK arrives.
    const nackArrival: { atMs: number | undefined; } = { atMs: undefined };
    let nackAdmission: Promise<ALOutboundControlAdmissionResult> | undefined;
    let admissionSettledAtMs: number | undefined;
    let repairSentAtMs: number | undefined;
    let ordinarySendsAfterNack = 0;
    let ordinarySendsBeforeRepair: number | undefined;
    let gateSending = false;
    let heldCount = 0;
    const heldSends = createHeldSends();
    const batches: { startedAtMs: number; claims: readonly { payloadKind: string; startedAtMs: number; }[]; }[] = [];
    const gate = Promise.withResolvers<ALOutboundPreparedSendResult>();
    const stores = createDefaultOutboundTestStores();
    const track = [1, 2, 3].map(toOrderedMessage);
    const nack = toGapNack(track);

    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 1 }
        }),
        planRepairMessage: async (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'repair', label: msg.route.resourceId, seq: String(msg.ordering?.seq) }]
        }),
        diagnostics: (event: ALOutboundRuntimeDiagnosticsEvent) => {
            if (!measuring) {
                return;
            }
            if (event.kind === 'control-admission') {
                admissionSettledAtMs = Date.now();
            }
            else if (event.kind === 'effect-drain' && event.lane === 'durable' && nackArrival.atMs !== undefined) {
                batches.push({ startedAtMs: event.startedAtMs, claims: event.claims });
            }
        },
        sendPreparedMessage: async (prepared) => {
            if (!measuring) {
                return { status: 'sent', submissionAttempted: true };
            }
            if (prepared.kind === 'repair') {
                repairSentAtMs ??= Date.now();
                ordinarySendsBeforeRepair ??= ordinarySendsAfterNack;
                return { status: 'sent', submissionAttempted: true };
            }
            if (prepared.label === 'gate') {
                gateSending = true;
                return await gate.promise;
            }
            if (nackArrival.atMs !== undefined) {
                ordinarySendsAfterNack += 1;
            }
            if (prepared.label!.startsWith('unrelated-') && (input.stream || heldCount === 0)) {
                heldCount += 1;
                await heldSends.hold(prepared.label!);
            }
            vi.setSystemTime(Date.now() + SEND_MS);
            return { status: 'sent', submissionAttempted: true };
        }
    });

    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);

    measuring = true;
    expect((await runtime.enqueueIfAbsent(createOutboundMessage('gate', { ttlMs: 600_000 }))).verdict)
        .toMatchObject({ kind: 'admitted' });
    await waitUntil(() => gateSending);
    for (let index = 0; index < input.claimsInBatch; index += 1) {
        expect((await runtime.enqueueIfAbsent(createOutboundMessage(`unrelated-${index}`, { ttlMs: 600_000 }))).verdict)
            .toMatchObject({ kind: 'admitted' });
    }
    gate.resolve({ status: 'sent', submissionAttempted: true });
    // The NACK arrives during the batch's first send; on a stream, each of the batch's sends first admits one more send.
    for (let index = 0; index < (input.stream ? input.claimsInBatch : 1); index += 1) {
        const send = await heldSends.next();
        if (input.stream) {
            // Committed before the NACK arrives, so the stream send's row is always ahead of the hint's.
            expect((await runtime.enqueueIfAbsent(createOutboundMessage(`stream-${send.label}`, { ttlMs: 600_000 }))).verdict)
                .toMatchObject({ kind: 'admitted' });
        }
        if (index === 0) {
            nackArrival.atMs = Date.now();
            nackAdmission = runtime.acceptControlMessage(nack, 'peer');
        }
        send.release();
    }

    // Real-time turns: `expect.poll` would advance the faked Date on each of its intervals.
    for (let tries = 0; repairSentAtMs === undefined && tries < 500; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(await nackAdmission).toEqual({ kind: 'committed' });
    vi.useRealTimers();
    await waitForOutboundWorkDrained(stores);
    await runtime.dispose();

    const arrivedAtMs = nackArrival.atMs!;
    const hintClaim = batches.flatMap((batch) => batch.claims).find((claim) => claim.payloadKind === 'repair-hint');
    return {
        admissionSettledMs: admissionSettledAtMs! - arrivedAtMs,
        hintClaimedMs: hintClaim!.startedAtMs - arrivedAtMs,
        repairSentMs: repairSentAtMs! - arrivedAtMs,
        ordinarySendsBeforeRepair: ordinarySendsBeforeRepair!,
        batches: batches.map((batch) => ({
            startedAtMs: batch.startedAtMs - arrivedAtMs,
            claims: batch.claims.map((claim) => claim.payloadKind)
        }))
    };
}

describe('a gap NACK that arrives during a durable batch', () => {
    it.each([4, 8])(
        'with %i sends in the batch, its repair waits for every remaining send and crosses two more batches',
        async (claimsInBatch) => {
            const observed = await measureRepairAfterMidBatchNack({ claimsInBatch, stream: false });

            const sends = Array.from({ length: claimsInBatch }, () => 'send-prepared');
            expect(observed).toEqual({
                // The admission runs in the batch's turn once the send in flight settles.
                admissionSettledMs: SEND_MS,
                // The hint waits for the batch's other sends, the one in flight included.
                hintClaimedMs: claimsInBatch * SEND_MS,
                repairSentMs: claimsInBatch * SEND_MS,
                ordinarySendsBeforeRepair: claimsInBatch - 1,
                batches: [
                    { startedAtMs: 0, claims: sends },
                    { startedAtMs: claimsInBatch * SEND_MS, claims: ['repair-hint'] },
                    { startedAtMs: claimsInBatch * SEND_MS, claims: ['send-prepared'] }
                ]
            });
        }
    );

    it('with a steady stream of sends, each crossing also waits for stream sends claimed ahead of the repair', async () => {
        const observed = await measureRepairAfterMidBatchNack({ claimsInBatch: 4, stream: true });

        expect(observed).toEqual({
            admissionSettledMs: SEND_MS,
            // Batch 2 runs the stream send admitted before the NACK ahead of the hint, and three after it.
            hintClaimedMs: 5 * SEND_MS,
            // Batch 3 runs the repair's send alone, after all four of batch 2's sends.
            repairSentMs: 8 * SEND_MS,
            ordinarySendsBeforeRepair: 7,
            batches: [
                { startedAtMs: 0, claims: ['send-prepared', 'send-prepared', 'send-prepared', 'send-prepared'] },
                {
                    startedAtMs: 4 * SEND_MS,
                    claims: ['send-prepared', 'repair-hint', 'send-prepared', 'send-prepared', 'send-prepared']
                },
                { startedAtMs: 8 * SEND_MS, claims: ['send-prepared'] }
            ]
        });
    });
});
