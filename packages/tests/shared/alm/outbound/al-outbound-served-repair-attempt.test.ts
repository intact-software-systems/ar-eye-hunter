import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey, type ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundRepairRequesterKey } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../setup-browser-indexeddb.ts';
import { createOrderedRoomBroadcast } from '../lost-repair-frame-link.ts';
import {
    createDefaultOutboundTestRuntime,
    createIndexedDbOutboundTestStores,
    drainOutboundWorkDueNow,
    enqueueOutboundOrThrow,
    trackOutboundTestAcks
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const REQUESTER = 'peer-1';
/** Six missing sequences of one ordering track, reported by every frame that arrives above them. */
const GAP: readonly ALSeqRange[] = [{ from: 2, to: 2 }, { from: 4, to: 6 }, { from: 8, to: 9 }];
const GAP_SEQS = [2, 4, 5, 6, 8, 9];

interface RepairFrame {
    readonly toPeerId: string;
    readonly seq: number | undefined;
}

interface GapReport {
    readonly revealing: ALMessage;
    readonly missingRanges: readonly ALSeqRange[];
    readonly requester?: string;
    readonly gapRequestNumber?: number;
    /** Peers the repair plan addresses beside the requester while this report's work runs. */
    readonly relayPeerIds?: readonly string[];
}

/** What a send asks its sender to track beside the repair. */
type RepairedSendTracking = Pick<ALOutboundDispatchPlan<OutboundTestPayload>, 'ackTracking' | 'supersedenceTracking'>;

interface ServedRepairSender {
    readonly repairFrames: readonly RepairFrame[];
    /** The message of every repair dispatch that committed, as the lane's `commit-phases` diagnostic names it. */
    readonly repairCommits: readonly string[];
    /** Admits the messages in order and runs the work they leave. */
    send(messages: readonly ALMessage[]): Promise<void>;
    /** Admits one gap NACK and runs the work it leaves. */
    report(report: GapReport): Promise<void>;
}

// Breaks when a hint that names only attempts already served reads and commits each of them again. A receiver reports a
// standing gap at every later frame under one request number, so a long queue of such hints holds back the sends behind
// it (48 rows in an ALM conformance run held three sends past their deadline).
describe('a repair hint whose attempts are already served', () => {
    it('commits no dispatch and writes no frame for seven later reports of one gap', async () => {
        const { sender, sent } = await createSenderOfTrack(17);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });
        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual(GAP_SEQS);

        for (const revealing of sent.slice(10)) {
            await sender.report({ revealing, missingRanges: GAP });
        }

        expect(sender.repairCommits).toHaveLength(GAP_SEQS.length);
        expect(sender.repairFrames).toHaveLength(GAP_SEQS.length);
    });

    it('is recognised by a sender that starts again over the same rows', async () => {
        const { stores, sender, sent } = await createSenderOfTrack(12);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        const reloaded = createServedRepairSender(stores);
        await reloaded.report({ revealing: sent[10]!, missingRanges: GAP });

        expect(reloaded.repairCommits).toEqual([]);
        expect(reloaded.repairFrames).toEqual([]);
    });

    it('writes and charges every sequence again for the next request number', async () => {
        const { stores, sender, sent } = await createSenderOfTrack(10);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[9]!, missingRanges: GAP, gapRequestNumber: 2 });

        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual([...GAP_SEQS, ...GAP_SEQS]);
        expect(await readRepairAttempts(stores, sent[1]!)).toEqual({
            [toALOutboundRepairRequesterKey({ requestedByPeerId: REQUESTER })]: 2
        });
    });

    it('writes the one sequence of a wider report that no attempt served', async () => {
        const { sender, sent } = await createSenderOfTrack(12);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[11]!, missingRanges: [...GAP, { from: 11, to: 11 }] });

        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual([...GAP_SEQS, 11]);
    });

    it('writes another requester its own copies', async () => {
        const { sender, sent } = await createSenderOfTrack(10);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[9]!, missingRanges: GAP, requester: 'peer-2' });

        expect(sender.repairFrames.slice(GAP_SEQS.length))
            .toEqual(GAP_SEQS.map((seq) => ({ toPeerId: 'peer-2', seq })));
    });

    it('writes the copy a later report\'s plan adds to a served attempt', async () => {
        const { sender, sent } = await createSenderOfTrack(3);
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });

        await sender.report({ revealing: sent[2]!, missingRanges, relayPeerIds: ['relay'] });

        expect(sender.repairFrames.map((frame) => frame.toPeerId)).toEqual([REQUESTER, 'relay']);
    });

    it('still moves the deadline of a receipt the repair tracks', async () => {
        useFakeDate();
        const { stores, sender, sent } = await createSenderOfTrack(3, () => ({
            ackTracking: trackOutboundTestAcks([REQUESTER])
        }));
        const readDeadlineAtMs = async () =>
            (await stores.admissionStore.readPendingAck({ originPeerId: sent[0]!.id.senderId, msgId: sent[0]!.id.msgId }))!.deadlineAtMs;
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        const servedDeadlineAtMs = await readDeadlineAtMs();

        vi.setSystemTime(Date.now() + 5_000);
        await sender.report({ revealing: sent[2]!, missingRanges });

        expect(await readDeadlineAtMs() - servedDeadlineAtMs).toBe(5_000);
        expect(sender.repairFrames).toHaveLength(1);
    });

    it('still renews the last use of the repaired message\'s supersedence key', async () => {
        useFakeDate();
        const toTracking = (msg: ALMessage): RepairedSendTracking => ({
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: `key-${msg.id.msgId}` }
        });
        const { stores, sender, sent } = await createSenderOfTrack(3, toTracking);
        const readLastUseAtMs = async () => (await readOutgoing(stores, sent[0]!, toTracking(sent[0]!))).supersedence.latest!.updatedAtMs;
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        const servedUseAtMs = await readLastUseAtMs();

        vi.setSystemTime(Date.now() + 5_000);
        await sender.report({ revealing: sent[2]!, missingRanges });

        expect(await readLastUseAtMs() - servedUseAtMs).toBe(5_000);
        expect(sender.repairFrames).toHaveLength(1);
    });
});

function useFakeDate(): void {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
}

/** A sender whose track of `length` sequences left once, each frame ahead of any report. */
async function createSenderOfTrack(length: number, toTracking: (msg: ALMessage) => RepairedSendTracking = () => ({})) {
    const stores = createIndexedDbOutboundTestStores({
        observer: createPassThroughIndexedDbOperationObserver(),
        namespace: 'served-repair-attempt'
    });
    const sender = createServedRepairSender(stores, toTracking);
    const sent = Array.from({ length }, (_, index): ALMessage => ({
        ...createOrderedRoomBroadcast(`track-${index + 1}`, 'none'),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq: index + 1 }
    }));
    await sender.send(sent);
    return { stores, sender, sent };
}

function createServedRepairSender(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    toTracking: (msg: ALMessage) => RepairedSendTracking = () => ({})
): ServedRepairSender {
    const repairFrames: RepairFrame[] = [];
    const repairCommits: string[] = [];
    let relayPeerIds: readonly string[] = [];
    const planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send' }],
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 4 },
        ...toTracking(msg)
    });
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage,
        planRepairMessage: async (msg, request) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [request.requestedByPeerId!, ...relayPeerIds].map((toPeerId) => ({ kind: 'repair', toPeerId })),
            ...toTracking(msg)
        }),
        diagnostics: (event) => {
            if (event.kind === 'commit-phases' && event.origin === 'repair' && event.commitOutcome === 'committed') {
                repairCommits.push(event.msgId);
            }
        },
        sendPreparedMessage: async (prepared, _phase, lifecycle) => {
            if (prepared['kind'] === 'repair') {
                repairFrames.push({ toPeerId: prepared['toPeerId']!, seq: lifecycle.canonicalMessage.ordering?.seq });
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return {
        repairFrames,
        repairCommits,
        send: async (messages) => {
            for (const message of messages) {
                await enqueueOutboundOrThrow(runtime, message);
            }
            await drainOutboundWorkDueNow(runtime, stores);
        },
        report: async (report) => {
            relayPeerIds = report.relayPeerIds ?? [];
            const admitted = await runtime.acceptControlMessage(toGapNack(report), 'peer');
            expect(admitted.kind).toBe('committed');
            await drainOutboundWorkDueNow(runtime, stores);
        }
    };
}

function toGapNack({ revealing, missingRanges, requester = REQUESTER, gapRequestNumber = 1 }: GapReport): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `gap-${requester}-${revealing.id.msgId}-${gapRequestNumber}`,
            ts: 1,
            senderId: requester,
            traceId: 'trace-served-repair-attempt'
        },
        toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId: requester,
            logicalRecipientPeerId: requester,
            toPeerId: revealing.id.senderId,
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(revealing)!,
            expectedSeq: missingRanges[0]!.from,
            missingRanges,
            gapRequestNumber
        })
    );
}

/** How many of each requester's attempts the message's repair budget has charged. */
async function readRepairAttempts(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msg: ALMessage
): Promise<Readonly<Record<string, number>> | undefined> {
    return (await readOutgoing(stores, msg, {})).repairAttempt?.attemptsByRequester;
}

async function readOutgoing(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msg: ALMessage,
    tracking: RepairedSendTracking
) {
    return await stores.admissionStore.readOutgoingMessage({
        msg,
        planner: (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            ...tracking
        }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: false
    });
}
