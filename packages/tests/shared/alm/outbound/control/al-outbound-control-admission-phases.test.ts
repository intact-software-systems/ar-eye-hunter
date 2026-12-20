import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained,
    type OutboundTestStores
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';

/** What each store operation costs on the admission's clock, apart enough that every phase's sum names its operations. */
const READ_MS = 1;
const WRITE_MS = 100;
const RETAIN_MS = 1_000;
const REPAIR_PLAN_MS = 10_000;

const PHASE_FIELDS = [
    'authorityReadDurationMs',
    'decisionReadDurationMs',
    'recipientProofDurationMs',
    'commitDurationMs',
    'retainDurationMs',
    'otherDurationMs'
] as const;

interface MeasuredAdmission {
    readonly event: Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'control-admission'; }>;
    /** The admission store's own count of its round trips from the control's arrival to its verdict, its commits' aside. */
    readonly readOperationsOutsideCommits: number;
}

interface AdmissionScenario {
    /** The messages the origin sends first; the control names one of them. */
    readonly sent: readonly ALMessage[];
    readonly control: ALMessage;
    /** How many of the admission's commits lose their write race before one wins. */
    readonly lostWrites: number;
}

function toPlan(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
        admittedAudience: ['peer-1'],
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 3 }
    };
}

function toOrderedMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`track-seq-${seq}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

function toGapNackScenario(lostWrites: number): AdmissionScenario {
    const sent = [1, 2, 3].map(toOrderedMessage);
    const control = newALNackControlMessage(
        { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-control-admission-phases' },
        toTestALNackPayload({
            msgId: sent[2]!.id.msgId,
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(sent[0]!)!,
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }]
        })
    );
    return { sent, control, lostWrites };
}

/** A repair control about a room send, whose authority read plans the repair the control asks for. */
function toRoomRepairScenario(): AdmissionScenario {
    const unicast = createOutboundMessage('room-send', { ttlMs: 600_000 });
    const roomSend: ALMessage = { ...unicast, route: { ...unicast.route, topicId: 'room.chat' } };
    const control = newALRepairControlMessage(
        { v: 4, msgId: 'control-repair', ts: 1, senderId: 'peer-1', traceId: 'trace-control-admission-phases' },
        { msgId: roomSend.id.msgId, fromPeerId: 'peer-1', toPeerId: 'self', reason: 'retransmit', observedAtEpochMs: 1 }
    );
    return { sent: [roomSend], control, lostWrites: 0 };
}

/**
 * Admits the scenario's control on arrival at an idle lane, while every read, write and retained row of the store, and
 * every repair plan, advances the admission's clock by its own cost.
 */
async function measureAdmission(scenario: AdmissionScenario): Promise<MeasuredAdmission> {
    let nowMs = Date.now();
    let measuring = false;
    const advance = (ms: number) => {
        if (measuring) {
            nowMs += ms;
        }
    };
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        nowMs: () => nowMs,
        planOutgoingMessage: toPlan,
        planRepairMessage: async (msg) => {
            advance(REPAIR_PLAN_MS);
            return toPlan(msg);
        },
        diagnostics: (event) => {
            if (event.kind === 'control-admission') {
                measuring = false;
            }
            events.push(event);
        },
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    for (const message of scenario.sent) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    const readOperationsInCommits = advanceOnStoreOperations(stores, advance, scenario.lostWrites);

    measuring = true;
    const readOperationsBefore = stores.admissionStore.getReadOperationCount();
    await runtime.acceptControlMessage(scenario.control, 'peer');
    const readOperationsOutsideCommits = stores.admissionStore.getReadOperationCount() - readOperationsBefore -
        readOperationsInCommits();
    const event = events.find((candidate) => candidate.kind === 'control-admission');
    if (event?.kind !== 'control-admission') {
        throw new Error('The admission stated no control-admission event');
    }
    return { event, readOperationsOutsideCommits };
}

/**
 * Each store operation advances the clock by its cost; the first `lostWrites` writes lose their race after it. Returns
 * how many of the store's counted round trips its writes made.
 */
function advanceOnStoreOperations(
    stores: OutboundTestStores,
    advance: (ms: number) => void,
    lostWrites: number
): () => number {
    const { backend, workQueue } = stores;
    const readWithin = backend.readWithin.bind(backend);
    const write = backend.write.bind(backend);
    const enqueueIfAbsent = workQueue.enqueueIfAbsent.bind(workQueue);
    let lost = 0;
    let readOperationsInWrites = 0;
    vi.spyOn(backend, 'readWithin').mockImplementation(async (read) => {
        advance(READ_MS);
        return await readWithin(read);
    });
    vi.spyOn(backend, 'write').mockImplementation(async (transaction) => {
        advance(WRITE_MS);
        if (lost < lostWrites) {
            lost += 1;
            throw new ALAdmissionBackendConflictError('Another commit won the message fence first');
        }
        const readOperationsBefore = stores.admissionStore.getReadOperationCount();
        try {
            return await write(transaction);
        }
        finally {
            readOperationsInWrites += stores.admissionStore.getReadOperationCount() - readOperationsBefore;
        }
    });
    vi.spyOn(workQueue, 'enqueueIfAbsent').mockImplementation(async (entry) => {
        advance(RETAIN_MS);
        return await enqueueIfAbsent(entry);
    });
    return () => readOperationsInWrites;
}

function sumPhases(event: MeasuredAdmission['event']): number {
    return PHASE_FIELDS.reduce((sum, field) => sum + event[field]!, 0);
}

describe('the phases of one control admission', () => {
    it('splits a committed gap NACK into its authority read, its decision reads and its one commit', async () => {
        const { event, readOperationsOutsideCommits } = await measureAdmission(toGapNackScenario(0));

        expect(event).toMatchObject({
            outcome: 'committed',
            authorityReadDurationMs: 1 * READ_MS,
            // The request's hint row first (D1125), then the decision surface and the effect slots.
            decisionReadDurationMs: 3 * READ_MS,
            recipientProofDurationMs: 0,
            commitDurationMs: WRITE_MS,
            retainDurationMs: 0,
            otherDurationMs: 0,
            readOperationCount: readOperationsOutsideCommits,
            commitAttemptCount: 1
        });
        expect(readOperationsOutsideCommits).toBeGreaterThan(0);
        expect(sumPhases(event)).toBe(event.durationMs);
    });

    it('counts every commit a lost write race retries, and the decision reads each retry makes again', async () => {
        const { event } = await measureAdmission(toGapNackScenario(1));

        expect(event).toMatchObject({
            outcome: 'committed',
            authorityReadDurationMs: 1 * READ_MS,
            decisionReadDurationMs: 5 * READ_MS,
            commitDurationMs: 2 * WRITE_MS,
            retainDurationMs: 0,
            otherDurationMs: 0,
            commitAttemptCount: 2
        });
        expect(sumPhases(event)).toBe(event.durationMs);
    });

    it('states the retained row of a control whose every commit lost', async () => {
        const { event } = await measureAdmission(toGapNackScenario(3));

        expect(event).toMatchObject({
            outcome: 'pending-control',
            authorityReadDurationMs: 1 * READ_MS,
            decisionReadDurationMs: 7 * READ_MS,
            commitDurationMs: 3 * WRITE_MS,
            retainDurationMs: RETAIN_MS,
            otherDurationMs: 0,
            commitAttemptCount: 3
        });
        expect(sumPhases(event)).toBe(event.durationMs);
    });

    it('counts a room send\'s repair plan in the authority read of a repair control', async () => {
        const { event } = await measureAdmission(toRoomRepairScenario());

        expect(event).toMatchObject({
            outcome: 'committed',
            authorityReadDurationMs: 1 * READ_MS + REPAIR_PLAN_MS,
            commitDurationMs: WRITE_MS,
            retainDurationMs: 0,
            otherDurationMs: 0,
            commitAttemptCount: 1
        });
        expect(sumPhases(event)).toBe(event.durationMs);
    });

    it('appends the phases after the admission\'s duration and its turn\'s wait', async () => {
        const { event } = await measureAdmission(toGapNackScenario(0));

        expect(Object.keys(event).slice(-10)).toEqual([
            'durationMs',
            'turnWaitMs',
            ...PHASE_FIELDS,
            'readOperationCount',
            'commitAttemptCount'
        ]);
    });
});
