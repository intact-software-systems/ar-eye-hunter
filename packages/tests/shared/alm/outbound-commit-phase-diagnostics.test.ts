import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundRuntimeDiagnosticsEvent, ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import '../../setup-browser-indexeddb.ts';
import {
    commitCompetingOutboundMessageCommit,
    createDefaultOutboundTestRuntime,
    createOutboundMessage,
    createVolatileOutboundTestStores,
    loseOutboundCommitAttempts
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

type CommitPhasesEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'commit-phases'; }>;
type ControlAdmissionEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'control-admission'; }>;
type DrainEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'effect-drain' | 'effect-drain-started'; }>;

/**
 * The admission read chain a first send walks: client record, message version, stored message, canonical pair, control.
 * Its control tracking reads the receipt row and the ACKs, not the NACK history, which only a repair read returns.
 */
const FIRST_SEND_READ_OPERATIONS = 9;

afterEach(() => {
    vi.restoreAllMocks();
});

function createStores(kind: 'memory' | 'indexeddb'): ALOutboundRuntimeStores<OutboundTestPayload> {
    const backend = kind === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `outbound-commit-phases-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
    const admissionStore = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'outbound-commit-phases',
        decodePrepared: decodeOutboundTestPayload,
        namespace: 'outbound-commit-phases',
        backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    return { admissionStore, workQueue: backend.workQueue };
}

function commitPhasesOf(
    diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[]
): readonly CommitPhasesEvent[] {
    return diagnostics.filter((event): event is CommitPhasesEvent => event.kind === 'commit-phases');
}

function controlAdmissionsOf(
    diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[]
): readonly ControlAdmissionEvent[] {
    return diagnostics.filter((event): event is ControlAdmissionEvent => event.kind === 'control-admission');
}

it.each(['memory', 'indexeddb'] as const)(
    'splits a send admission into its read chain and its write transaction over %s',
    async (kind) => {
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: createStores(kind),
            diagnostics: (event) => diagnostics.push(event),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });

        const message = createOutboundMessage('msg-commit-phases', { traceId: 'trace-commit-phases' });
        const enqueued = await runtime.enqueueIfAbsent(message);

        expect(enqueued.verdict).toMatchObject({ kind: 'admitted', durable: true });
        const [phases] = commitPhasesOf(diagnostics);
        expect(phases).toMatchObject({
            kind: 'commit-phases',
            senderId: 'self',
            // The message and its lane, so a readiness timeout can name which send stalled.
            msgId: message.id.msgId,
            typeId: 'chat.private-text.v1',
            origin: 'send',
            readOperationCount: FIRST_SEND_READ_OPERATIONS,
            commitOutcome: 'committed',
            commitAttemptCount: 1,
            traceId: 'trace-commit-phases',
            corrId: message.id.msgId
        });
        // A recipe matches the serialized prefix after the sender's peer id; the trace only appends.
        const keys = Object.keys(phases!);
        expect(keys.slice(0, 6)).toEqual(['kind', 'lane', 'senderId', 'msgId', 'typeId', 'origin']);
        expect(keys.slice(-2)).toEqual(['traceId', 'corrId']);
        expect(phases?.readDurationMs).toBeGreaterThanOrEqual(0);
        expect(phases?.commitDurationMs).toBeGreaterThanOrEqual(0);
        await runtime.dispose();
    }
);

it('charges the drain its own commit rather than leaving it on the next send', async () => {
    const stores = createStores('memory');
    // Another commit of the message wins its version fence inside each of the send's attempts, so the send below
    // retains a pending admission the drain must admit on its own.
    loseOutboundCommitAttempts(stores.admissionStore);
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const engine = new InboxOutboxEngine();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: engine,
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ kind: 'send' }]
        }),
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });

    const pending = await runtime.enqueueIfAbsent(createOutboundMessage('msg-drain-origin', { ttlMs: 30_000 }));

    expect(pending.verdict).toEqual({ kind: 'pending' });
    await expect.poll(async () => {
        await engine.runOnce();
        return commitPhasesOf(diagnostics).filter((event) => event.origin === 'drain').length;
    }).toBeGreaterThan(0);
    const [drained] = commitPhasesOf(diagnostics).filter((event) => event.origin === 'drain');
    expect(drained).toMatchObject({
        origin: 'drain',
        commitOutcome: 'committed',
        msgId: pending.message.id.msgId,
        typeId: 'chat.private-text.v1'
    });
    expect(drained?.readOperationCount).toBeGreaterThan(0);
    await runtime.dispose();
});

it('states a drain claim whose commit lost every attempt as a conflict retry, and runs its work again', async () => {
    const stores = createStores('memory');
    // The send and then the drain's first replay of its retained admission lose every attempt to another commit of
    // the message, so the replay throws its conflict; the next replay commits.
    const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
    let lost = 0;
    vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
        if (lost < 2 * AL_OUTBOUND_COMMIT_ATTEMPTS) {
            lost += 1;
            await commitCompetingOutboundMessageCommit(commitBundle, bundle);
        }
        return await commitBundle(bundle, observation);
    });
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const engine = new InboxOutboxEngine();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: engine,
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ kind: 'send' }]
        }),
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });
    const pending = await runtime.enqueueIfAbsent(createOutboundMessage('msg-thrown-claim', { ttlMs: 30_000 }));
    expect(pending.verdict).toEqual({ kind: 'pending' });

    const claimsOf = () => diagnostics.flatMap((event) => event.kind === 'effect-drain' ? event.claims : []);
    await expect.poll(async () => {
        await engine.runOnce();
        return commitPhasesOf(diagnostics).filter((event) => event.origin === 'drain' && event.commitOutcome === 'committed').length;
    }).toBe(1);

    const [thrown, ...rest] = claimsOf().filter((claim) => claim.payloadKind === 'admit-message');
    expect(thrown).toMatchObject({
        outcome: 'retry',
        retryReason: 'conflict',
        thrownMessage: 'Outbound pending admission commit conflict',
        commitConflicts: [{ write: 'bundle', fence: 'message-version', count: AL_OUTBOUND_COMMIT_ATTEMPTS }],
        readyAtMs: null
    });
    // The work loop retried the claim it threw rather than dropping it: the same effect ran again and completed.
    expect(rest.at(-1)).toMatchObject({ effectId: thrown!.effectId, outcome: 'completed', retryReason: 'none' });
    expect(lost).toBe(2 * AL_OUTBOUND_COMMIT_ATTEMPTS);
    await runtime.dispose();
});

it.each(['memory', 'indexeddb'] as const)(
    'records the control admission verdict every carrier discards, with a rejection\'s reason, over %s',
    async (kind) => {
        // A still clock makes what each admission cost exact: neither waited for a turn nor ran on a moving clock.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000_000);
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: createStores(kind),
            diagnostics: (event) => diagnostics.push(event),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send' }],
                ackTracking: { enabled: true, timeoutMs: 60_000, maxAttempts: 3, expectedPeerIds: ['peer-1'], nextHopPeerIds: ['peer-1'], mode: 'hop' }
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        const message = createOutboundMessage('msg-control-verdict');
        await runtime.enqueueIfAbsent(message);

        for (const fromPeerId of ['peer-1', 'peer-2']) {
            await runtime.acceptControlMessage(
                newALAckControlMessage(
                    { v: 4, msgId: `control-${fromPeerId}`, ts: 1, senderId: fromPeerId, traceId: 'trace-outbound-commit-phase-diagnostics' },
                    toTestALAckPayload({
                        ackedMsgId: message.id.msgId,
                        originPeerId: 'self',
                        logicalRecipientPeerId: fromPeerId,
                        fromPeerId,
                        toPeerId: 'self',
                        status: 'accepted',
                        observedAtEpochMs: 1,
                        carrier: 'ws'
                    })
                ),
                'peer'
            );
        }

        const verdict = { kind: 'control-admission', typeId: AL_CONTROL_ACK_TYPE_ID, targetMsgId: message.id.msgId };
        const trace = {
            admission: 'direct',
            traceId: 'trace-outbound-commit-phase-diagnostics',
            durationMs: 0,
            turnWaitMs: 0
        };
        // An ACK's admission reads no repair authority; on a still clock every phase it ran cost nothing.
        const phases = {
            authorityReadDurationMs: 0,
            decisionReadDurationMs: 0,
            recipientProofDurationMs: 0,
            commitDurationMs: 0,
            retainDurationMs: 0,
            otherDurationMs: 0,
            readOperationCount: 4
        };
        expect(controlAdmissionsOf(diagnostics)).toEqual([
            {
                ...verdict,
                msgId: 'control-peer-1',
                outcome: 'committed',
                reason: 'none',
                ...trace,
                ...phases,
                commitAttemptCount: 1,
                corrId: 'control-peer-1'
            },
            {
                ...verdict,
                msgId: 'control-peer-2',
                outcome: 'rejected',
                reason: 'AL acknowledgement confirms no peer of the pending outbound receipt',
                ...trace,
                // Refused by its validation, before any commit.
                ...phases,
                commitAttemptCount: 0,
                corrId: 'control-peer-2'
            }
        ]);
        // Only a receipt has a phase: an ACK's verdict states none (R-S3a-9) and ends with its trace, its cost and that
        // cost's split.
        for (const admission of controlAdmissionsOf(diagnostics)) {
            expect(admission).not.toHaveProperty('phase');
            expect(Object.keys(admission).slice(-12, -8)).toEqual(['traceId', 'corrId', 'durationMs', 'turnWaitMs']);
        }
        await runtime.dispose();
    }
);

it('states the time a control waited for the running batch\'s turn apart from what admitting it cost', async () => {
    const TURN_WAIT_MS = 40;
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    let nowMs = Date.now();
    const sendEntered = Promise.withResolvers<void>();
    const finishSend = Promise.withResolvers<void>();
    onTestFinished(() => finishSend.resolve());
    const runtime = createDefaultOutboundTestRuntime({
        stores: createStores('memory'),
        nowMs: () => nowMs,
        workNowMs: () => nowMs,
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send' }],
            ackTracking: { enabled: true, timeoutMs: 60_000, maxAttempts: 3, expectedPeerIds: ['peer-1'], nextHopPeerIds: ['peer-1'], mode: 'hop' }
        }),
        sendPreparedMessage: async () => {
            sendEntered.resolve();
            await finishSend.promise;
            return { status: 'sent' as const, submissionAttempted: true };
        }
    });
    await runtime.ready();
    const message = createOutboundMessage('msg-turn-wait');
    await runtime.enqueueIfAbsent(message);
    await sendEntered.promise;

    // The batch's send holds the lane's turn: the control arrives, the clock moves, then the batch lets the turn go.
    const accepted = runtime.acceptControlMessage(
        newALAckControlMessage(
            { v: 4, msgId: 'control-turn-wait', ts: 1, senderId: 'peer-1', traceId: 'trace-turn-wait' },
            toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                originPeerId: 'self',
                logicalRecipientPeerId: 'peer-1',
                fromPeerId: 'peer-1',
                toPeerId: 'self',
                status: 'accepted',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        ),
        'peer'
    );
    // The control reaches its lane, which reads its arrival, within one task while the send holds the turn; only
    // then does the clock move. A clock moved before that read would state no wait, so this cannot pass vacuously.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    nowMs += TURN_WAIT_MS;
    finishSend.resolve();
    await accepted;

    expect(controlAdmissionsOf(diagnostics)).toEqual([expect.objectContaining({
        msgId: 'control-turn-wait',
        outcome: 'committed',
        admission: 'direct',
        durationMs: 0,
        turnWaitMs: TURN_WAIT_MS
    })]);
    await runtime.dispose();
});

// R-S3a-15: the runner regime reads the IndexedDB lane only, so every event a lane states names the lane.
it('names the lane on the commit, readiness and drain events each store lane states', async () => {
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const sent: string[] = [];
    const durable = createOutboundMessage('lane-durable');
    const volatile = createOutboundMessage('lane-volatile');
    const runtime = createDefaultOutboundTestRuntime({
        stores: createStores('memory'),
        volatileStores: createVolatileOutboundTestStores(),
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: msg.id.msgId === durable.id.msgId ? 'durable' : 'volatile',
            preparedMessages: [{ kind: 'send' }]
        }),
        sendPreparedMessage: async () => {
            sent.push('send');
            return { status: 'sent' as const, submissionAttempted: true };
        }
    });
    await runtime.ready();

    await runtime.enqueueIfAbsent(durable);
    await runtime.enqueueIfAbsent(volatile);
    await vi.waitFor(() => expect(sent).toHaveLength(2));

    expect(commitPhasesOf(diagnostics).map(({ msgId, lane }) => ({ msgId, lane }))).toEqual([
        { msgId: durable.id.msgId, lane: 'durable' },
        { msgId: volatile.id.msgId, lane: 'volatile' }
    ]);
    const laneOf = (workerId: string) => workerId.endsWith('/volatile') ? 'volatile' : 'durable';
    const workEvents = diagnostics.filter((event) => event.kind === 'readiness-probe' || event.kind === 'effect-drain');
    expect(workEvents.map((event) => event.kind)).toEqual(expect.arrayContaining(['readiness-probe', 'effect-drain']));
    for (const event of workEvents) {
        expect(event, event.workerId).toMatchObject({ lane: laneOf(event.workerId) });
    }
    expect(new Set(workEvents.map((event) => laneOf(event.workerId)))).toEqual(new Set(['durable', 'volatile']));
    await runtime.dispose();
});

it('states an outbound drain\'s start before its first claim, and hands only drained batches to recovery and dequeue timing', async () => {
    const drains: DrainEvent[] = [];
    const order: string[] = [];
    const firstBatches: number[] = [];
    const timedBatchEnds: string[] = [];
    const sendEntered = Promise.withResolvers<void>();
    const finishSend = Promise.withResolvers<void>();
    onTestFinished(() => finishSend.resolve());
    const runtime = createDefaultOutboundTestRuntime({
        stores: { ...createStores('memory'), storageRecovery: { reportFirstBatch: (count) => firstBatches.push(count) } },
        diagnostics: (event) => {
            if (event.kind === 'effect-drain' || event.kind === 'effect-drain-started') {
                drains.push(event);
                order.push(event.kind);
            }
        },
        dequeueTiming: (observation) => {
            if (observation.kind === 'work-batch') {
                timedBatchEnds.push(observation.batch.end);
            }
        },
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{}] }),
        sendPreparedMessage: async () => {
            order.push('send');
            sendEntered.resolve();
            await finishSend.promise;
            return { status: 'sent' as const, submissionAttempted: true };
        }
    });
    await runtime.ready();

    await runtime.enqueueIfAbsent(createOutboundMessage('aborted-drain'));
    await sendEntered.promise;
    const disposing = runtime.dispose();
    finishSend.resolve();
    await disposing;

    expect(order.slice(-3)).toEqual(['effect-drain-started', 'send', 'effect-drain']);
    expect(drains.at(-2)).toMatchObject({ kind: 'effect-drain-started', lane: 'durable', claimedCount: 1 });
    const aborted = drains.at(-1)!;
    expect(aborted).toMatchObject({ kind: 'effect-drain', lane: 'durable', claimedCount: 1, end: 'aborted' });
    expect(Object.keys(aborted).slice(-7)).toEqual([
        'claims',
        'expeditedCount',
        'end',
        'commitConflicts',
        'batchStartedAtMs',
        'selectionDurationMs',
        'queueWaitMs'
    ]);
    const drainedCount = drains.filter((event) => event.kind === 'effect-drain' && event.end === 'drained').length;
    expect(drainedCount).toBeGreaterThan(0);
    expect(firstBatches).toHaveLength(drainedCount);
    expect(timedBatchEnds).toEqual(timedBatchEnds.map(() => 'drained'));
});

it('states each claim of an outbound drain with the effect its row held and what running it cost', async () => {
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    let nowMs = Date.now();
    const drainStartedAtMs = nowMs;
    const sendCostMs: Readonly<Record<string, number>> = { first: 7, second: 30 };
    const runtime = createDefaultOutboundTestRuntime({
        stores: createStores('memory'),
        nowMs: () => nowMs,
        workNowMs: () => nowMs,
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ copy: 'first' }, { copy: 'second' }]
        }),
        sendPreparedMessage: async (prepared) => {
            nowMs += sendCostMs[prepared.copy!]!;
            return { status: 'sent' as const, submissionAttempted: true };
        }
    });
    await runtime.ready();

    await runtime.enqueueIfAbsent(createOutboundMessage('drain-claims'));

    await vi.waitFor(() =>
        expect(diagnostics).toContainEqual(expect.objectContaining({
            kind: 'effect-drain',
            lane: 'durable',
            claimedCount: 2,
            runDurationMs: 37,
            claims: [
                {
                    payloadKind: 'send-prepared',
                    effectId: expect.any(String),
                    expedited: false,
                    run: 1,
                    startedAtMs: drainStartedAtMs,
                    durationMs: 7,
                    outcome: 'completed',
                    retryReason: 'none',
                    thrownMessage: 'none',
                    commitConflicts: [],
                    readyAtMs: null
                },
                {
                    payloadKind: 'send-prepared',
                    effectId: expect.any(String),
                    expedited: false,
                    run: 1,
                    startedAtMs: drainStartedAtMs + 7,
                    durationMs: 30,
                    outcome: 'completed',
                    retryReason: 'none',
                    thrownMessage: 'none',
                    commitConflicts: [],
                    readyAtMs: null
                }
            ]
        }))
    );
    // The outbound owner reads no page before it reserves, so it has no selection read and no due time to state.
    for (const drain of diagnostics.filter((event) => event.kind === 'effect-drain')) {
        expect(drain).not.toHaveProperty('selectionDurationMs');
        expect(drain).not.toHaveProperty('queueWaitMs');
    }
    await runtime.dispose();
});
