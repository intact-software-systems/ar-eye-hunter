import type { Timers } from '@shared/resilience/timers.ts';
import 'fake-indexeddb/auto';
import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { decodeALAdmissionString } from '@shared/alm/al-admission-value-validation.ts';
import {
    createCheckpointALOutboundRuntimeStores,
    createVolatileALInboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import {
    AL_OUTBOUND_WORK_LEASE_MS,
    AL_OUTBOUND_WORK_PAGE_SIZE,
    readALOutboundWorkReadyAt,
    type ALOutboundWorkDeferral
} from '@shared/alm/outbound/al-outbound-work-entry.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import { createLimitedALWorkLeaseRecovery } from '@shared/alm/work/al-work-lease-recovery.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import type {
    IndexedDbOperationCounts,
    IndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbStringPersistenceProvider } from '@shared/persistence/indexed-db-string-persistence-provider.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import { createManualTimers } from '../resilience/manual-timers.ts';
import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestAdmission,
    type InboundTestRuntime
} from './inbound-runtime-test-fixture.ts';
import {
    createDefaultOutboundTestRuntime,
    createIndexedDbOutboundTestStores,
    createOutboundMessage,
    runOutboundWorkTask
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from './outbound-test-payload.ts';
import { ALWorkBatchTestObserver } from './work/al-work-batch-test-observer.ts';
import { toTestALWorkReadySelection } from './work/al-work-test-entries.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

const NOW_MS = 1_700_000_000_000;
const INBOUND_NAMESPACE = 'al-inbound-counts';
const INBOUND_WORKER_ID = 'al-inbound:counts';
/** Rounds a drain needs at worst: the rotation walks three statuses before it scans NEW again. */
const INBOUND_ROTATION_ROUND_LIMIT = 16;
/** A hundred engine passes over a rotation with nothing to claim: each one walks the rotation once while it holds a row. */
const INBOUND_IDLE_ROUNDS = 100;
/** The pages of one idle rotation: one each of NEW, RETRY and RESERVED. */
const INBOUND_ROTATION_PAGES = 3;
const WORK_TYPES = ['AL_OUTBOUND:counts', 'WS_OUTBOX'] as const;
/** The resource inbox's timeout-claim and fairness rate-limit window, so the pin crosses at least one of each. */
const IDLE_OWNER_RATE_WINDOW_MS = 60_000;
const CHECKPOINT_INTERVAL_MS = 1_000;
const CHECKPOINT_LAG_BOUND_MS = 10_000;
const NO_DEFERRAL: ALOutboundWorkDeferral = {
    dequeue: { types: new Set<string>(), readyAtMs: undefined },
    leaseSweeps: { isTimeoutOpen: true, isFinalizationOpen: true }
};

describe('AL-owned IndexedDB operation counts', () => {
    it('counts admission reads, writes, and work operations through the backend', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const backend = new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `al-counts-${crypto.randomUUID()}`,
            storeName: IndexedDbStringPersistenceProvider.DEFAULT_STORE_NAME,
            nowMs: () => 1_000,
            workNowMs: () => 1_000,
            newWriteToken: () => crypto.randomUUID(),
            observer
        });
        await backend.ready();

        await backend.read('missing', decodeALAdmissionString);
        await backend.write(async (tx) => {
            await tx.set('present', 'value');
        });
        await backend.workQueue.readWorkPage({
            typeId: 'AL_OUTBOUND:test',
            status: 'NEW',
            maxToRead: 4,
            order: 'key',
            cursor: null
        });

        const counts = observer.getCounts();
        expect(counts.byOwner['al-admission']).toBe(2);
        expect(counts.byKind.read).toBe(1);
        expect(counts.byKind.write).toBe(1);
        expect(counts.byKind['work-page']).toBe(1);
        expect(counts.byOwner['al-work']).toBe(1);
    });
});

describe('outbound work owner IndexedDB scan volume', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('spends one work-page operation, in one readonly transaction, on one readiness probe', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const port = createOutboundWorkPort(observer);
        await port.retainIfAbsent(newOutboundWorkEntry(WORK_TYPES[0], 'due-now'));
        const opened = countReadonlyTransactions();
        const before = observer.getCounts().byKind['work-page'] ?? 0;

        const readyAtMs = await readALOutboundWorkReadyAt(port, NOW_MS, NO_DEFERRAL);

        expect(readyAtMs).toBe(NOW_MS);
        expect((observer.getCounts().byKind['work-page'] ?? 0) - before).toBe(1);
        expect(opened.count()).toBe(1);
    });

    it('answers from every scanned status and every work type, exactly as the status-by-status scan did', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const port = createOutboundWorkPort(observer);

        expect(await readALOutboundWorkReadyAt(port, NOW_MS, NO_DEFERRAL)).toBeUndefined();

        // Only the second work type holds a row: a probe that stopped at the first type would miss it.
        await port.retainIfAbsent(newOutboundWorkEntry(WORK_TYPES[1], 'second-type'));
        expect(await readALOutboundWorkReadyAt(port, NOW_MS, NO_DEFERRAL)).toBe(NOW_MS);
        expect(
            await readALOutboundWorkReadyAt(port, NOW_MS, {
                ...NO_DEFERRAL,
                dequeue: { types: new Set(WORK_TYPES), readyAtMs: NOW_MS + 60_000 }
            })
        )
            .toBe(NOW_MS + 60_000);

        // Claiming moves the row to RESERVED, which the scan still reads: it now answers at the lease end.
        expect(await port.claim({ maxCount: AL_OUTBOUND_WORK_PAGE_SIZE, observedEntries: undefined, heldTypes: new Set() })).toHaveLength(1);
        expect(await readALOutboundWorkReadyAt(port, NOW_MS, NO_DEFERRAL)).toBe(NOW_MS + AL_OUTBOUND_WORK_LEASE_MS);
    });

    it('costs four work-page operations over ten idle seconds of engine passes', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const port = createOutboundWorkPort(observer);
        let nowMs = NOW_MS;
        const engine = new InboxOutboxEngine();
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'al-outbound:counts',
            port,
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: () => nowMs },
            pageSize: AL_OUTBOUND_WORK_PAGE_SIZE,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: (probed) => readALOutboundWorkReadyAt(probed, nowMs, NO_DEFERRAL),
            selectReady: async (claimed, size) =>
                toTestALWorkReadySelection(await claimed.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
            claimSuccessor: undefined,
            runClaim: async () => ({ status: 'completed' }),
            diagnostics: undefined
        });

        await workLoop.ready();
        const before = observer.getCounts().byKind['work-page'] ?? 0;

        // A hundred engine passes at the engine's fixed 100 ms delay: ten idle seconds of an owner
        // with nothing to do, which is the shape the hosted runner spent 61 % of its storage on.
        for (let pass = 0; pass < 100; pass += 1) {
            await engine.runOnce();
            nowMs += 100;
        }

        expect((observer.getCounts().byKind['work-page'] ?? 0) - before).toBe(4);
        await workLoop.dispose();
    });
    it('claims a row an external writer enqueued once a wake announces it', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const port = createOutboundWorkPort(observer);
        const claimed: string[] = [];
        const engine = new InboxOutboxEngine();
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'al-outbound:external-wake',
            port,
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: () => NOW_MS },
            pageSize: AL_OUTBOUND_WORK_PAGE_SIZE,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: (probed) => readALOutboundWorkReadyAt(probed, NOW_MS, NO_DEFERRAL),
            selectReady: async (claimable, size) =>
                toTestALWorkReadySelection(await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
            claimSuccessor: undefined,
            runClaim: async (claim) => {
                claimed.push(claim.entry.key.contextId);
                return { status: 'completed' };
            },
            diagnostics: undefined
        });

        await workLoop.ready();
        await engine.runOnce();

        // The row reaches the queue without this runtime's admission: only the external-write wake
        // announces it.
        await port.retainIfAbsent(newOutboundWorkEntry(WORK_TYPES[1], 'external-write'));
        engine.wakeAfterExternalWrite(new Set([WORK_TYPES[1]]));
        await engine.runOnce();

        await vi.waitFor(() => expect(claimed).toEqual(['external-write']));
        await workLoop.dispose();
    });
});

describe('outbound default send IndexedDB volume', () => {
    it('sends one durable message in 10 al-admission and 9 al-work operations', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        // The lane clock stands still, so the send's batch finds the sweep windows the bootstrap spent still closed.
        const laneNowMs = Date.now();
        const runtime = createDefaultOutboundTestRuntime({
            stores: createIndexedDbOutboundTestStores({ observer, namespace: 'outbound-default-send' }),
            nowMs: () => laneNowMs,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });

        const enqueued = await runtime.enqueueIfAbsent(createOutboundMessage('msg-default-send'));
        expect(enqueued.verdict).toMatchObject({ kind: 'admitted', durable: true });
        await runOutboundWorkTask(runtime);

        const counts = observer.getCounts();
        // These figures protect the default send's admission and work I/O budget.
        expect(
            counts.byOwner['al-admission'],
            'one default send spends 10 al-admission operations: its decision read reads its message version too, and ' +
                'no NACK history'
        ).toBe(10);
        expect(
            counts.byOwner['al-work'],
            'one default send spends 9 al-work operations: its decision read holds the effect row ' +
                'and canonical pair its commit fences, so the commit re-reads neither, its claim ' +
                'takes the committed canonical pair in memory instead of two work reads, and only the ' +
                'bootstrap batch sweeps for exhausted rows and lapsed leases'
        ).toBe(9);
        await runtime.dispose();
    });
});

describe('outbound volatile send IndexedDB volume', () => {
    it('sends one volatile message beside a durable pair in 0 al-admission and 0 non-probe al-work operations', async () => {
        const budget = createDefaultSessionBudget();
        const observer = createCountingIndexedDbOperationObserver();
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: createIndexedDbOutboundTestStores({ observer, namespace: 'outbound-volatile-send' }),
            volatileStores: createVolatileALOutboundRuntimeStores({
                decodePrepared: decodeOutboundTestPayload
            }, createVolatileALOutboundMemory({}, budget)),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => {
                sent.push('send');
                return { status: 'sent' as const, submissionAttempted: true };
            }
        });
        await runtime.ready();
        observer.reset();

        const enqueued = await runtime.enqueueIfAbsent(createOutboundMessage('msg-volatile-send'));
        expect(enqueued.verdict).toMatchObject({ kind: 'admitted', durable: false });
        // The volatile lane's own commit runs its batch, as in production. `runOutboundWorkTask` would
        // also run the idle durable lane's batch directly, a claim the engine never makes without a
        // due probe answer.
        await vi.waitFor(() => expect(sent).toEqual(['send']));

        const counts = observer.getCounts();
        // A volatile default leaves nothing in IndexedDB; only the idle durable owner's probes
        // (work-page, work-probe) may read it.
        expect(counts.byOwner['al-admission'], 'a volatile send commits nothing to IndexedDB').toBe(
            0
        );
        expect(computeNonProbeWorkOperations(counts), 'no non-probe al-work operation').toBe(0);
        // S3c-ii (D74): the session budget counts the send in memory and moves no IndexedDB counter.
        expect(budget.readReport(Date.now()).usage.admissions, 'the bounded send is counted once').toBe(1);
        await runtime.dispose();
    });
});

describe('outbound local-checkpoint send IndexedDB volume', () => {
    // The send path is the volatile zero; the checkpoint is counted on its own, one write per interval and none while clean.
    it('sends local-checkpoint messages beside a durable pair in 0 al-admission and 0 non-probe al-work operations, and checkpoints them in one write', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const timers = createManualCheckpointTimers();
        const sent: string[] = [];
        const checkpointStores = createCheckpointALOutboundRuntimeStores({
            decodePrepared: decodeOutboundTestPayload,
            namespace: 'outbound-checkpoint-send',
            dbName: `outbound-checkpoint-send-${crypto.randomUUID()}`,
            observer,
            ownership: ALWAYS_OWNED_AL_DURABLE_WORK,
            intervalMs: CHECKPOINT_INTERVAL_MS,
            lagBoundMs: CHECKPOINT_LAG_BOUND_MS,
            timers
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores: createIndexedDbOutboundTestStores({ observer, namespace: 'outbound-checkpoint-durable' }),
            checkpointStores,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'checkpoint',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => {
                sent.push('send');
                return { status: 'sent' as const, submissionAttempted: true };
            }
        });
        await runtime.ready();
        observer.reset();

        for (const msgId of ['msg-checkpoint-1', 'msg-checkpoint-2', 'msg-checkpoint-3']) {
            const enqueued = await runtime.enqueueIfAbsent(createOutboundMessage(msgId));
            expect(enqueued.verdict).toMatchObject({ kind: 'admitted', durable: true });
        }
        await vi.waitFor(() => expect(sent).toEqual(['send', 'send', 'send']));
        await vi.waitFor(async () => expect(await readSettledInboundWork(checkpointStores.workQueue)).toBe(true));
        const sends = observer.getCounts();
        const armedBySends = timers.armed();
        observer.reset();
        timers.fire();
        await vi.waitFor(() => expect(observer.getCounts().byKind.write).toBe(1));
        const checkpoint = observer.getCounts();
        observer.reset();

        expect(sends.byOwner['al-admission'], 'a local-checkpoint send commits nothing to IndexedDB').toBe(0);
        expect(computeNonProbeWorkOperations(sends), 'no non-probe al-work operation').toBe(0);
        expect(armedBySends, 'the first change arms the one interval timer and later ones never postpone it').toBe(1);
        expect(checkpoint.total, 'one checkpoint is one IndexedDB write, whatever the sends changed').toBe(1);
        expect(timers.armed(), 'nothing is armed while the lane is clean').toBe(0);
        expect(observer.getCounts().total, 'nothing runs while the lane is clean').toBe(0);
        await runtime.dispose();
    });
});

// The first use runs the durable owner's lazy bootstrap batch (`enqueueIfAbsent` awaits
// `ready()`); empty finalize, claim, and timeout-claim reads are probes.
describe('an idle durable outbound owner beside a volatile send', () => {
    // The cold runtime pays its durable bootstrap once, beside the first sends, which do not wait for it: the bootstrap's
    // one follow-up read runs on the next engine wake. It never pays again.
    it('spends only probes on a cold runtime\'s bootstrap beside its first volatile sends and nothing once warm', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: createIndexedDbOutboundTestStores({ observer, namespace: 'outbound-cold-durable-owner' }),
            volatileStores: createVolatileALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload }, createVolatileALOutboundMemory({}, undefined)),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => {
                sent.push('send');
                return { status: 'sent' as const, submissionAttempted: true };
            }
        });

        await runtime.enqueueIfAbsent(createOutboundMessage('msg-cold-volatile-first'));
        await vi.waitFor(() => expect(sent).toHaveLength(1));
        await runtime.ready();
        await runtime.enqueueIfAbsent(createOutboundMessage('msg-cold-volatile-second'));
        await vi.waitFor(() => expect(sent).toHaveLength(2));
        const cold = observer.getCounts();
        observer.reset();
        await runtime.enqueueIfAbsent(createOutboundMessage('msg-warm-volatile'));
        await vi.waitFor(() => expect(sent).toHaveLength(3));
        const warm = observer.getCounts();

        expect(cold.byOwner['al-admission'], 'the bootstrap reads no admission row').toBe(0);
        expect(cold.byKind['work-probe'] ?? 0, 'the bootstrap inspects the empty queue').toBeGreaterThan(0);
        expect(computeNonProbeWorkOperations(cold), 'the bootstrap changes nothing').toBe(0);
        expect(warm.total, 'a warm runtime spends nothing on a volatile send').toBe(0);
        await runtime.dispose();
    });

    it('spends only probes on batches over an empty queue across the readiness memory and the rate window', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const observer = createCountingIndexedDbOperationObserver();
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: createIndexedDbOutboundTestStores({ observer, namespace: 'outbound-idle-durable-owner' }),
            volatileStores: createVolatileALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload }, createVolatileALOutboundMemory({}, undefined)),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send' }]
            }),
            sendPreparedMessage: async () => {
                sent.push('send');
                return { status: 'sent' as const, submissionAttempted: true };
            }
        });
        await runtime.ready();
        observer.reset();

        await runtime.enqueueIfAbsent(createOutboundMessage('msg-volatile-beside-idle-owner'));
        await vi.waitFor(() => expect(sent).toEqual(['send']));
        const startedAtMs = Date.now();
        while (Date.now() - startedAtMs <= AL_WORK_READINESS_MEMORY_MS + IDLE_OWNER_RATE_WINDOW_MS) {
            vi.setSystemTime(Date.now() + 5_000);
            await runOutboundWorkTask(runtime);
        }

        const counts = observer.getCounts();
        expect(counts.byOwner['al-admission']).toBe(0);
        expect(counts.byKind['work-probe'] ?? 0, 'the idle owner still inspects its queue').toBeGreaterThan(0);
        expect(computeNonProbeWorkOperations(counts), 'a reservation that changed nothing is not work').toBe(0);
        await runtime.dispose();
    });
});

describe('inbound work owner IndexedDB scan volume', () => {
    it('drains the dispatch-local row its rotation finds', async () => {
        const drained = await readDrainedInboundRotation();

        expect(drained.committed).toBe('committed');
        expect(drained.delivered).toEqual(['dispatched']);
    });

    it('drains one dispatch-local row in 2 admission operations', async () => {
        expect(
            (await readDrainedInboundRotation()).admissionOperations,
            'inbound rotation over one dispatch-local row: the readiness read takes the message and its ' +
                'planning state, and the dispatch that read cleared reads neither of them again'
        ).toBe(2);
    });

    it('admits one unordered message through the real ingress and dispatches it', async () => {
        const admitted = await readAdmittedInboundDelivery({ volatile: false, durability: undefined });

        expect(admitted.acceptance).toEqual({ kind: 'admitted' });
        expect(admitted.delivered).toEqual(['dispatched']);
    });

    it('admits and delivers one unordered message over a single durable pair in 8 admission operations', async () => {
        expect(
            (await readAdmittedInboundDelivery({ volatile: false, durability: undefined })).admissionOperations,
            'inbound admit to deliver: 6 operations for the admission, and 2 for the drain that dispatches it'
        ).toBe(8);
    });

    it('admits and delivers one volatile message beside an empty durable pair in 0 IndexedDB operations', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const admitted = await readAdmittedInboundDelivery({ volatile: true, durability: undefined });

        expect(admitted.acceptance).toEqual({ kind: 'admitted' });
        expect(admitted.delivered).toEqual(['dispatched']);
        // The volatile default admits to the memory pair, and the durable lane remembers that it holds no row.
        expect(admitted.operations).toBe(0);
        expect(admitted.budgetAdmissions, 'the bounded arrival is counted in memory').toBe(1);
    });

    it('still admits a local-inbox message beside a volatile pair in 8 admission operations', async () => {
        expect(
            (await readAdmittedInboundDelivery({ volatile: true, durability: 'local-inbox' }))
                .admissionOperations
        ).toBe(8);
    });

    it('answers an acknowledgement of its own message without reading any store', async () => {
        const observer = createCountingIndexedDbOperationObserver();
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores: createInboundTestStores({
                namespace: INBOUND_NAMESPACE,
                storage: 'indexeddb',
                observer
            }),
            effectWorkerId: INBOUND_WORKER_ID
        });
        await fixture.runtime.ready();
        observer.reset();

        const admitted = await fixture.runtime.admitIncomingMessage(
            newALAckControlMessage(
                {
                    v: 4,
                    msgId: 'ack-own-message',
                    senderId: INBOUND_TEST_SENDER_PEER_ID,
                    ts: Date.now(),
                    traceId: 'trace-al-indexeddb-operation-counts'
                },
                toTestALAckPayload({
                    ackedMsgId: 'own-message',
                    fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
                    toPeerId: INBOUND_TEST_SELF_PEER_ID,
                    originPeerId: INBOUND_TEST_SELF_PEER_ID,
                    logicalRecipientPeerId: INBOUND_TEST_SENDER_PEER_ID,
                    carrier: 'ws',
                    status: 'delivered',
                    observedAtEpochMs: Date.now()
                })
            ),
            INBOUND_TEST_SOURCE
        );

        expect(admitted.right).toEqual({ kind: 'control', handled: false });
        expect(observer.getCounts().byOwner['al-admission']).toBe(0);
    });

    // The first round first finishes, at RETRY and RESERVED, the rotation the bootstrap batch began at NEW.
    // A held row turns eligible without a commit of this lane, so every round walks NEW, RETRY and RESERVED once.
    // An empty queue is walked once, and again only at the answer's age bound, which this clock never reaches.
    it.each(
        [
            ['deferred-row', INBOUND_IDLE_ROUNDS * INBOUND_ROTATION_PAGES + 2],
            ['empty-queue', INBOUND_ROTATION_PAGES + 2]
        ] as const
    )('scans the %s in %i page reads over the idle rounds and relays nothing for it', async (scanned, workPages) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const idle = await readIdleInboundRotation(scanned);

        expect(idle.workPages).toBe(workPages);
        // The runtime relays no `readiness-probe`: one event per engine round is a round trip out of the page in the
        // conformance lane, which doubled its per-operation cost and failed the RTC cell. `rotation-alive` is the one
        // thing an idle rotation may say, at most once per window.
        expect(idle.relayedKinds.filter((kind) => kind !== 'rotation-alive')).toEqual([]);
    });

    it('spends only page reads on an idle rotation over an empty queue', async () => {
        const idle = await readIdleInboundRotation('empty-queue');

        // No page holds work to claim, so no batch runs: neither a reservation nor the exhausted-retry
        // finalization a batch's claim sweeps with reaches storage.
        expect(idle.nonProbeWorkOperations).toBe(0);
        expect(idle.workProbes).toBe(0);
    });
});

describe('work batch release volume', () => {
    it('releases one batch of completed claims in 1 work-release operation', async () => {
        expect(await readCompletedBatchReleaseOperations(4)).toBe(1);
    });
});

/**
 * One batch of `claimCount` retained rows run to completion, counted by `work-release` alone.
 *
 * The engine's own task pump starts a batch and returns without awaiting it (`ComputeAsyncTask`
 * tracks the runnable rather than blocking the pump on it), so `engine.runOnce()` resolves
 * before the batch's own releases land. The `work-batch` diagnostic fires only once every claim in
 * the batch released, so waiting on it -- rather than on `runOnce()` alone -- is what makes
 * this measurement observe the batch's completed cost instead of a mid-flight snapshot.
 */
async function readCompletedBatchReleaseOperations(claimCount: number): Promise<number> {
    const observer = createCountingIndexedDbOperationObserver();
    const port = createOutboundWorkPort(observer);
    const engine = new InboxOutboxEngine();
    let onBatchSettled: () => void;
    const batchSettled = new Promise<void>((resolve) => {
        onBatchSettled = resolve;
    });
    const workLoop = new ALWorkLoop({
        timers: createManualTimers(0),
        workerId: 'al-outbound:batched-release',
        port,
        queueEngine: engine,
        ownsQueueEngine: false,
        clock: { nowMs: () => NOW_MS },
        pageSize: AL_OUTBOUND_WORK_PAGE_SIZE,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: (probed) => readALOutboundWorkReadyAt(probed, NOW_MS, NO_DEFERRAL),
        selectReady: async (claimable, size) =>
            toTestALWorkReadySelection(
                await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })
            ),
        claimSuccessor: undefined,
        runClaim: async () => ({ status: 'completed' }),
        diagnostics: (event) => {
            if (event.kind === 'work-batch' && event.completedCount === claimCount) {
                onBatchSettled();
            }
        }
    });
    await workLoop.ready();
    for (let index = 0; index < claimCount; index += 1) {
        await port.retainIfAbsent(newOutboundWorkEntry(WORK_TYPES[0], `batched-${index}`));
    }
    // The rows reach the queue behind the work loop's back, so only this wake announces them.
    engine.wakeAfterExternalWrite(new Set([WORK_TYPES[0]]));
    const before = observer.getCounts().byKind['work-release'] ?? 0;
    await engine.runOnce();
    await batchSettled;
    const released = (observer.getCounts().byKind['work-release'] ?? 0) - before;
    await workLoop.dispose();
    await engine.stop();
    return released;
}

interface IdleInboundRotation {
    readonly workPages: number;
    readonly workProbes: number;
    /** Every `al-work` operation but the probes (`work-page`, `work-probe`). */
    readonly nonProbeWorkOperations: number;
    readonly relayedKinds: readonly ALInboundRuntimeDiagnosticsEvent['kind'][];
}

/** An owner with an empty queue, driven for ten idle seconds of engine passes and nothing else. */
async function readIdleInboundRotation(scanned: 'empty-queue' | 'deferred-row'): Promise<IdleInboundRotation> {
    const observer = createCountingIndexedDbOperationObserver();
    const batches = new ALWorkBatchTestObserver();
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({ namespace: INBOUND_NAMESPACE, storage: 'indexeddb', observer }),
        effectWorkerId: INBOUND_WORKER_ID,
        canDispatchMessage: () => false,
        acknowledgementCapture: { evidence: ALInboundAcknowledgementEvidence, batchObservations: batches.batchObservations }
    });
    await fixture.runtime.ready();
    if (scanned === 'deferred-row') {
        await fixture.runtime.admitIncomingMessage(
            createInboundTestMessage({ msgId: 'idle-rotation' }),
            INBOUND_TEST_SOURCE
        );
    }
    // Commit-started batches publish only after their real owned operations finish.
    await batches.waitForPublishedBatches();
    observer.reset();
    const eventsBefore = fixture.diagnostics.length;

    for (let round = 0; round < INBOUND_IDLE_ROUNDS; round += 1) {
        await runInboundPass(fixture);
    }

    const counts = observer.getCounts();
    return {
        workPages: counts.byKind['work-page'] ?? 0,
        workProbes: counts.byKind['work-probe'] ?? 0,
        nonProbeWorkOperations: computeNonProbeWorkOperations(counts),
        relayedKinds: fixture.diagnostics.slice(eventsBefore).map((event) => event.kind)
    };
}

/** One engine pass and the batches it started: a fixture never starts its engine, and stop joins them. */
async function runInboundPass(fixture: InboundTestRuntime): Promise<void> {
    await fixture.queueEngine.runOnce();
    await fixture.queueEngine.stop();
}

interface DrainedInboundRotation {
    readonly committed: 'committed' | 'conflict' | 'expired';
    readonly delivered: readonly string[];
    readonly admissionOperations: number;
}

/**
 * A row committed outside the owner's own drain, so the rotation that finds it is the only thing
 * inside the measured window. Rounds that scan an empty status cost no admission operation at all,
 * which is what makes this count one rotation's and not the whole walk's.
 */
async function readDrainedInboundRotation(): Promise<DrainedInboundRotation> {
    const observer = createCountingIndexedDbOperationObserver();
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({ namespace: INBOUND_NAMESPACE, storage: 'indexeddb', observer }),
        effectWorkerId: INBOUND_WORKER_ID
    });
    await fixture.runtime.ready();
    const admissionStore = fixture.stores.admissionStore;
    const message = createInboundTestMessage({ msgId: 'rotation-drain' });
    const committed = await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, message));
    observer.reset();

    await runInboundRotationUntilSettled(fixture, fixture.stores.workQueue);

    return {
        committed,
        delivered: fixture.delivered,
        admissionOperations: observer.getCounts().byOwner['al-admission']
    };
}

interface AdmittedInboundDelivery {
    readonly acceptance: ALInboundMessageRuntime.Acceptance | undefined;
    readonly delivered: readonly string[];
    readonly admissionOperations: number;
    /** Every IndexedDB operation, the idle durable lane's probes among them. */
    readonly operations: number;
    /** What the session budget over the memory pair counted: zero when no memory pair admitted it. */
    readonly budgetAdmissions: number;
}

/** The whole path one unordered message walks: its ingress admission, then the drain that dispatches it. */
async function readAdmittedInboundDelivery(
    input: Readonly<{ volatile: boolean; durability: ALDurabilityAlgo | undefined; }>
): Promise<AdmittedInboundDelivery> {
    const observer = createCountingIndexedDbOperationObserver();
    const budget = createDefaultSessionBudget();
    const volatileStores = input.volatile
        ? createVolatileALInboundRuntimeStores({ namespace: `${INBOUND_NAMESPACE}-volatile` }, budget)
        : undefined;
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({ namespace: INBOUND_NAMESPACE, storage: 'indexeddb', observer }),
        volatileStores,
        effectWorkerId: INBOUND_WORKER_ID
    });
    await fixture.runtime.ready();
    if (volatileStores !== undefined) {
        // The durable lane's first walk, which finds no row.
        await runInboundPass(fixture);
    }
    observer.reset();

    const admitted = await fixture.runtime.admitIncomingMessage(
        createInboundTestMessage({ msgId: 'admit-to-deliver', durability: input.durability }),
        INBOUND_TEST_SOURCE
    );
    if (volatileStores === undefined || input.durability === 'local-inbox') {
        await runInboundRotationUntilSettled(fixture, fixture.stores.workQueue);
    }
    else {
        // The memory lane's own commit runs the batch that delivers, and wakes the engine: its pass asks both lanes.
        await vi.waitFor(async () => expect(await readSettledInboundWork(volatileStores.workQueue)).toBe(true));
        await runInboundPass(fixture);
    }

    const counts = observer.getCounts();
    return {
        acceptance: admitted.right,
        delivered: fixture.delivered,
        admissionOperations: counts.byOwner['al-admission'],
        operations: counts.total,
        budgetAdmissions: budget.readReport(Date.now()).usage.admissions
    };
}

/**
 * Stops on the settled work row rather than on the dispatch: a claimed row is RESERVED, and a
 * rotation that scanned it there would read its readiness a second time inside the measured window.
 */
async function runInboundRotationUntilSettled(
    fixture: InboundTestRuntime,
    workQueue: QueueBoxResourceEntryRepository
): Promise<void> {
    for (let round = 0; round < INBOUND_ROTATION_ROUND_LIMIT; round += 1) {
        if (await readSettledInboundWork(workQueue)) {
            return;
        }
        await fixture.queueEngine.runOnce();
        // A batch a commit scheduled for itself is not awaited by its caller: let it reach storage.
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

async function readSettledInboundWork(workQueue: QueueBoxResourceEntryRepository): Promise<boolean> {
    const keys = await workQueue.getAllKeys();
    const rows = await Promise.all(keys.map(async (key) => await workQueue.getItem(key)));
    return rows.length > 0 && rows.every((row) => row?.status === EntityStatus.COMPLETED);
}

/** Holds the checkpoint writer's interval timers, so the test fires the one it armed instead of waiting a second. */
function createManualCheckpointTimers(): Pick<Timers, 'schedule'> & { armed(): number; fire(): void; } {
    const pending = new Set<() => void>();
    return {
        schedule: (run) => {
            pending.add(run);
            return () => pending.delete(run);
        },
        armed: () => pending.size,
        fire: () => {
            const due = [...pending];
            pending.clear();
            due.forEach((callback) => callback());
        }
    };
}

/** The production bound over one session's memory pairs (D74). */
function createDefaultSessionBudget(): ALVolatileSessionBudget {
    return new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS);
}

/** The durable owners' idle probes (`work-page`, `work-probe`) are reported beside the zero, never in it. */
function computeNonProbeWorkOperations(counts: IndexedDbOperationCounts): number {
    return counts.byOwner['al-work'] - (counts.byKind['work-page'] ?? 0) - (counts.byKind['work-probe'] ?? 0);
}

function createOutboundWorkPort(observer: IndexedDbOperationObserver): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: new IndexedDbQueueBox({
            dbName: `al-work-counts-${crypto.randomUUID()}`,
            storeName: IndexedDbQueueBox.DEFAULT_STORE_NAME,
            observer,
            now: () => Temporal.Instant.fromEpochMilliseconds(NOW_MS)
        }),
        workTypes: new Set(WORK_TYPES),
        leaseMs: AL_OUTBOUND_WORK_LEASE_MS,
        nowMs: () => NOW_MS,
        random: () => 0.5,
        leaseRecovery: createLimitedALWorkLeaseRecovery(AL_OUTBOUND_WORK_LEASE_MS, NOW_MS)
    });
}

/** A retained row whose readiness the frozen clock owns, so a probe's answer is a fixed timestamp. */
function newOutboundWorkEntry(typeId: string, effectId: string): ResourceEntry {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND', resourceId: 'ns', contextId: effectId },
        typeId,
        { effectId },
        Temporal.Instant.fromEpochMilliseconds(NOW_MS + 600_000)
    );
    const createdAt = Temporal.Instant.fromEpochMilliseconds(NOW_MS).toZonedDateTimeISO('UTC');
    return {
        ...entry,
        audit: { ...entry.audit, createdTs: createdAt.toPlainDateTime(), date: createdAt.toPlainTime() },
        dequeueAudit: { ...entry.dequeueAudit, nextTs: Temporal.Instant.fromEpochMilliseconds(NOW_MS) }
    };
}

/** Counts the readonly transactions one probe opens; one per probe is the contract. */
function countReadonlyTransactions(): { count(): number; } {
    let opened = 0;
    const openTransaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
        this: IDBDatabase,
        storeNames: string | Iterable<string>,
        mode?: IDBTransactionMode,
        options?: IDBTransactionOptions
    ) {
        if (mode === undefined || mode === 'readonly') {
            opened += 1;
        }
        return openTransaction.call(this, storeNames, mode, options);
    });
    return { count: () => opened };
}
