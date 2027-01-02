import { Temporal } from '@js-temporal/polyfill';
import {
    expect,
    onTestFinished,
    vi
} from 'vitest';

import {
    AL_WS_CLIENT_CAPABILITIES,
    toALCarrierQosInputProvider
} from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    newALAckControlMessage,
    newALServerControlMessage,
    type ALReceiptPayload
} from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import {
    createDefaultIndexedDbALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID, type ALStorageResetListeners } from '@shared/alm/open-indexed-db-admission-database.ts';
import type {
    ALOutboundCommitBundle,
    ALOutboundEffectSnapshot,
    ALOutboundPlanner,
    ALOutboundPreparedMessageDecoder
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { toALOutboundMintingPlan } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundAckTrackingPlan,
    ALOutboundRuntimeDiagnosticsSink,
    ALOutboundRuntimeStores,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    AL_OUTBOUND_WORK_LEASE_MS,
    readALOutboundWorkReadyAt,
    toALOutboundWorkType
} from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch, type ALOutboundComputeIntent } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { createDefaultALOutboundRuntimeResources } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { createLimitedALWorkLeaseRecovery } from '@shared/alm/work/al-work-lease-recovery.ts';
import { AL_WORK_READINESS_MEMORY_MS } from '@shared/alm/work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    type ALWorkOutcome,
    type ALWorkQueuePort
} from '@shared/alm/work/al-work-queue-port.ts';
import {
    ALOutboundMessageRuntime,
    createALOutboundAdmissionStore,
    createInMemoryALAdmissionState,
    EntityStatus,
    InMemoryQueueBox,
    newALUnicastMessage,
    QueueBoxUtilities,
    type ALMessage,
    type ALOutboundAdmissionStore,
    type ResourceEntry
} from '@shared/mod.ts';
import {
    createPassThroughIndexedDbOperationObserver,
    type IndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import {
    INBOX_OUTBOX_ENGINE_MAX_IDLE_MS,
    INBOX_OUTBOX_ENGINE_SCHEDULE_JITTER_RATIO,
    InboxOutboxEngine
} from '@shared/services/inbox-outbox-engine.ts';
import { toWsQueueBoxClientDispatchPlan } from '@shared/services/ws-queue-box-client/to-ws-queue-box-client-dispatch-plan.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { createOutboundTestDequeueDependencies } from './create-outbound-test-dequeue-dependencies.ts';
import { createWorkerHold, type WorkerHold } from './create-worker-hold.ts';
import { toCompetingOutboundMessageCommit } from './outbound-competing-message-commit.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

/**
 * How long after its lease end an outbound lane recovers a crashed lease or an exhausted row at worst, a
 * backlog larger than one sweep included: a sweep that comes back with fewer rows than it read for closes its
 * window for one lease, while a sweep that fills its read keeps it open, so a backlog drains on consecutive
 * batches once the window reopens. Then the remembered readiness answer ages and the idle engine waits
 * at most one jittered idle pass.
 */
export const OUTBOUND_LEASE_RECOVERY_BOUND_MS = AL_OUTBOUND_WORK_LEASE_MS +
    AL_WORK_READINESS_MEMORY_MS + INBOX_OUTBOX_ENGINE_MAX_IDLE_MS * (1 + INBOX_OUTBOX_ENGINE_SCHEDULE_JITTER_RATIO);

interface OutboundTestRuntimeInput<TPrepared> {
    readonly queueEngine?: InboxOutboxEngine;
    readonly outbox?: InMemoryQueueBox;
    readonly stores?: ALOutboundRuntimeStores<TPrepared>;
    /** The memory pair a volatile plan is admitted to; absent, every admission uses `stores`. */
    readonly volatileStores?: ALVolatileOutboundRuntimeStores<TPrepared>;
    /** The memory pair a checkpointed plan is admitted to; absent, such a plan stays in the volatile pair. */
    readonly checkpointStores?: ALCheckpointOutboundRuntimeStores<TPrepared>;
    /** The session's per-track rate a browser carrier charges its own ordered sends to; absent, nothing is charged. */
    readonly orderedTrackRate?: ALOrderedTrackRate;
    readonly dequeue?: ALOutboundMessageRuntime.DequeueSource;
    readonly diagnostics?: ALOutboundRuntimeDiagnosticsSink;
    /** The carrier every settlement this runtime states is stamped with; `ws` unless a test says otherwise. */
    readonly carrier?: ALDeliveryCarrier;
    /** How the owner knows who spoke a recipient's control; the carrier authenticates it unless a test says otherwise. */
    readonly recipientAuthentication?: ALOutboundMessageRuntime.Dependencies<TPrepared>['recipientAuthentication'];
    readonly settlements?: ALDeliverySettlementSink;
    readonly nowMs?: () => number;
    readonly workNowMs?: () => number;
    /**
     * Where the runtime's end is registered. A concurrent case passes its own context's: the global one, the default,
     * registers with whichever case runs at that moment, whose end then disposes this runtime.
     */
    readonly onTestFinished?: typeof onTestFinished;
    /** Whether another process drains the durable pair too, as on the WS server; absent, this runtime alone does. */
    readonly sharesDurableWork?: boolean;
    readonly planOutgoingMessage: ALOutboundMessageRuntime.Dependencies<TPrepared>['planOutgoingMessage'];
    readonly planRepairMessage?: ALOutboundMessageRuntime.Dependencies<TPrepared>['planRepairMessage'];
    /** The hops the composition sends every frame through; absent, as for every carrier but the WS client. */
    readonly hopPeerIds?: ALOutboundMessageRuntime.Dependencies<TPrepared>['hopPeerIds'];
    readonly afterDequeueAdmission?: ALOutboundMessageRuntime.Dependencies<TPrepared>['afterDequeueAdmission'];
    readonly readDequeueAuthority?: ALOutboundMessageRuntime.Dependencies<TPrepared>['readDequeueAuthority'];
    /** The authority a dequeued row's admission reads first; absent, no dequeued row waits for one. */
    readonly readDequeuedAdmissionAuthority?: ALOutboundMessageRuntime.Dependencies<TPrepared>['readDequeuedAdmissionAuthority'];
    readonly dequeueTiming?: ALOutboundMessageRuntime.Dependencies<TPrepared>['dequeueTiming'];
    /** The signer of a first admission's frame; absent, as for every carrier but RTC, the frame is committed as read. */
    readonly signAdmittedMessage?: ALOutboundMessageRuntime.Dependencies<TPrepared>['signAdmittedMessage'];
    /** The authority a retained admission's replay reads; absent, every replay is authorized. */
    readonly readPendingAdmissionAuthority?: ALOutboundMessageRuntime.Dependencies<TPrepared>['readPendingAdmissionAuthority'];
    /** How the owner relays others' copies; absent, as for every carrier but RTC, it never relays. */
    readonly relayForward?: ALOutboundMessageRuntime.Dependencies<TPrepared>['relayForward'];
    /** How a page's carrier sends a live value itself; absent, as on the WS server, one takes its lane. */
    readonly liveValueCarrier?: ALOutboundMessageRuntime.Dependencies<TPrepared>['liveValueCarrier'];
    readonly sendPreparedMessage: ALOutboundMessageRuntime.Dependencies<TPrepared>['sendPreparedMessage'];
}

interface OutboundTestRuntimeInputFor<TPrepared> extends OutboundTestRuntimeInput<TPrepared> {
    readonly decodePreparedMessage: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly stores: ALOutboundRuntimeStores<TPrepared>;
}

/** Wakes a caller-supplied engine and runs one pass, forcing a registered task's due work now. */
export async function drainEngine(engine: InboxOutboxEngine): Promise<void> {
    engine.wake();
    await engine.runOnce();
}

/**
 * Spies on a caller-supplied, not-yet-constructed engine and returns a function that invokes the
 * outbound runtime's own registered task exactly once. `InboxOutboxEngine.runOnce` instead loops a task's `runnable` while its
 * own `isWork()` stays true, which can drive extra attempts a single-attempt assertion does not
 * expect; call this before constructing the runtime so the `includeTask` registration is observed.
 */
export function captureOutboundWorkRunnable(engine: InboxOutboxEngine): () => Promise<void> {
    const includeTask = vi.spyOn(engine, 'includeTask');
    return async () => {
        const registrations = includeTask.mock.calls.filter(([name]) => name.startsWith('al-outbound:'));
        if (registrations.length === 0) {
            throw new Error('Expected the outbound runtime to have registered its own work task');
        }
        for (const [, registration] of registrations) {
            await registration.runnable();
        }
    };
}

/**
 * The outbound work task each fixture-built runtime registered, so a test can run one batch of that
 * runtime's own work directly. The runtime owns no drain method: the engine task is the only entry.
 */
interface OutboundTestWorkOwner {
    readonly engines: ReadonlySet<InboxOutboxEngine>;
    runBatch(): Promise<void>;
}

const outboundWorkBatches = new WeakMap<object, OutboundTestWorkOwner>();

/** Runs one batch of this runtime's registered work task, the way an engine tick would. */
export async function runOutboundWorkTask(runtime: object): Promise<void> {
    const owner = outboundWorkBatches.get(runtime);
    if (owner === undefined) {
        throw new Error('Expected a fixture-built outbound runtime with a registered work task');
    }
    await owner.runBatch();
}

/**
 * Holds the first repair read, or the first of `msgId` when one is named: the ACK-timeout claim's
 * own read, so its timer row stays leased while the test acts. Every other read passes through.
 */
export function holdOutboundRepairRead<TPrepared>(
    admissionStore: ALOutboundAdmissionStore<TPrepared>,
    msgId?: string
): WorkerHold {
    const readRepairMessage = admissionStore.readRepairMessage.bind(admissionStore);
    const hold = createWorkerHold();
    let held = false;
    vi.spyOn(admissionStore, 'readRepairMessage').mockImplementation(async (readMsgId, planner) => {
        if (!held && (msgId === undefined || readMsgId === msgId)) {
            held = true;
            await hold.arrive();
        }
        return await readRepairMessage(readMsgId, planner);
    });
    return hold;
}

/** Admits a message and runs the one batch its owner owes for the work the admission committed. */
export async function enqueueOutboundOrThrow(
    runtime: Pick<ALOutboundMessageRuntime<OutboundTestPayload>, 'enqueueIfAbsent'>,
    msg: ALMessage
): Promise<readonly ResourceEntry[]> {
    const enqueued = await runtime.enqueueIfAbsent(msg);
    const { verdict } = enqueued;
    if (verdict.kind === 'failed' || (verdict.kind === 'refused' && verdict.reason !== 'unauthorized')) {
        throw new Error(enqueued.reason);
    }
    await runOutboundWorkTask(runtime);

    return enqueued.entries;
}

export async function reserveOutbox(outbox: InMemoryQueueBox): Promise<readonly ResourceEntry[]> {
    return [
        ...(
            await outbox.reserveEntries({ typeIds: new Set(['outbox']), statusIds: new Set([EntityStatus.NEW]), reservationInput: 10 })
        ).values()
    ];
}

export function createDefaultOutboundTestRuntime(
    options: OutboundTestRuntimeInput<OutboundTestPayload>
): ALOutboundMessageRuntime<OutboundTestPayload> {
    const outbox = options.outbox ?? new InMemoryQueueBox(new Map());
    return createOutboundTestRuntimeFor({
        ...options,
        outbox,
        stores: options.stores ?? createDefaultOutboundTestStores(outbox),
        decodePreparedMessage: decodeOutboundTestPayload
    });
}

/** The same runtime for a caller whose stores carry another prepared contract (browser transport copies). */
export function createOutboundTestRuntimeFor<TPrepared>(
    options: OutboundTestRuntimeInputFor<TPrepared>
): ALOutboundMessageRuntime<TPrepared> {
    const runtime = createOutboundRuntimeWithWorkTask(() =>
        new ALOutboundMessageRuntime<TPrepared>({
            ...createDefaultALOutboundRuntimeResources({
                decodePrepared: options.decodePreparedMessage,
                queueEngine: options.queueEngine,
                canonicalQueue: options.outbox ?? new InMemoryQueueBox(new Map()),
                stores: options.stores,
                volatileStores: options.volatileStores,
                checkpointStores: options.checkpointStores,
                orderedTrackRate: options.orderedTrackRate,
                nowMs: options.nowMs ?? Date.now,
                workNowMs: options.workNowMs,
                sharesDurableWork: options.sharesDurableWork
            }),
            decodePreparedMessage: options.decodePreparedMessage,
            dequeue: options.dequeue ?? createOutboundTestDequeueDependencies(options.planOutgoingMessage).dequeue,
            diagnostics: options.diagnostics,
            carrier: options.carrier ?? 'ws',
            recipientAuthentication: options.recipientAuthentication ?? { kind: 'carrier' },
            settlements: options.settlements,
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
            planOutgoingMessage: options.planOutgoingMessage,
            planDequeuedMessage: options.planOutgoingMessage,
            planRepairMessage: options.planRepairMessage,
            hopPeerIds: options.hopPeerIds,
            afterDequeueAdmission: options.afterDequeueAdmission,
            readDequeueAuthority: options.readDequeueAuthority,
            readDequeuedAdmissionAuthority: options.readDequeuedAdmissionAuthority,
            dequeueTiming: options.dequeueTiming,
            signAdmittedMessage: options.signAdmittedMessage,
            readPendingAdmissionAuthority: options.readPendingAdmissionAuthority,
            relayForward: options.relayForward,
            liveValueCarrier: options.liveValueCarrier,
            sendPreparedMessage: options.sendPreparedMessage
        })
    );
    (options.onTestFinished ?? onTestFinished)(() => runtime.dispose());
    return runtime;
}

/**
 * Builds a runtime whose registered work task `runOutboundWorkTask` can run. Spying on the prototype
 * keeps the runtime's own engine ownership intact, which supplying an engine would not; a test that
 * constructs its runtime directly wraps that construction in this.
 */
export function createOutboundRuntimeWithWorkTask<TOwner extends object>(
    create: () => TOwner
): TOwner {
    const runnables: (() => void | Promise<void>)[] = [];
    const engines = new Set<InboxOutboxEngine>();
    const includeTask = InboxOutboxEngine.prototype.includeTask;
    const spy = vi.spyOn(InboxOutboxEngine.prototype, 'includeTask').mockImplementation(function (
        this: InboxOutboxEngine,
        id,
        task
    ) {
        if (id.startsWith('al-outbound:')) {
            runnables.push(task.runnable);
            engines.add(this);
        }
        return includeTask.call(this, id, task);
    });
    let runtime: TOwner;
    try {
        runtime = create();
    }
    finally {
        spy.mockRestore();
    }
    if (runnables.length === 0) {
        throw new Error('Expected the outbound runtime to register its own work task');
    }
    // Every lane in registration order: the durable lane first, then the volatile one.
    outboundWorkBatches.set(runtime, {
        engines,
        runBatch: async () => {
            for (const runnable of runnables) {
                await runnable();
            }
        }
    });
    return runtime;
}

/** The work port an outbound owner builds for one admission scope, for tests that drive work directly. */
export function createOutboundWorkPort(
    workQueue: QueueBoxResourceEntryRepository,
    namespace: string,
    dequeueTypes: ReadonlySet<string> = new Set<string>()
): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: workQueue,
        workTypes: new Set([toALOutboundWorkType(namespace), ...dequeueTypes]),
        leaseMs: AL_OUTBOUND_WORK_LEASE_MS,
        nowMs: Date.now,
        random: Math.random,
        leaseRecovery: createLimitedALWorkLeaseRecovery(AL_OUTBOUND_WORK_LEASE_MS, Date.now())
    });
}

/** The readiness the outbound owner advertises with every gate open: undefined once work is drained. */
export async function peekOutboundWorkReadyAt(
    workQueue: QueueBoxResourceEntryRepository,
    namespace: string
): Promise<number | undefined> {
    return await readALOutboundWorkReadyAt(
        createOutboundWorkPort(workQueue, namespace),
        Date.now(),
        {
            dequeue: { types: new Set<string>(), readyAtMs: undefined },
            leaseSweeps: { isTimeoutOpen: true, isFinalizationOpen: true }
        }
    );
}

/** Runs the owner's batches until it advertises nothing due now, as the engine's wakes would. */
export async function drainOutboundWorkDueNow<TPrepared>(
    runtime: object,
    stores: ALOutboundRuntimeStores<TPrepared>,
    nowMs = Date.now
): Promise<void> {
    for (let batch = 0; batch < 20; batch += 1) {
        await runOutboundWorkTask(runtime);
        const readyAtMs = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (readyAtMs === undefined || readyAtMs > nowMs()) {
            return;
        }
    }
}

/**
 * Resolves once the owner advertises no work at all: nothing new, nothing retried and nothing claimed
 * in flight, so every effect the runtime's own engine owed has run and committed whatever followed it.
 */
export async function waitForOutboundWorkDrained(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>
): Promise<void> {
    await expect.poll(
        () => peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace),
        { timeout: 5_000, interval: 10 }
    ).toBeUndefined();
}

/** Claims and decodes work the way the owner's batch does. */
export async function claimOutboundTestWork<TPrepared>(
    stores: ALOutboundRuntimeStores<TPrepared>,
    maxCount: number
): Promise<readonly ALOutboundEffectSnapshot<TPrepared>[]> {
    const port = createOutboundWorkPort(stores.workQueue, stores.admissionStore.namespace);
    const claims = await port.claim({ maxCount, observedEntries: undefined, heldTypes: new Set() });
    return await Promise.all(claims.map((claim) => stores.admissionStore.readWorkSnapshot(claim.entry, undefined)));
}

/** Releases one claimed row the way the owner's attempt does. */
export async function releaseOutboundTestWork<TPrepared>(
    stores: ALOutboundRuntimeStores<TPrepared>,
    entry: ResourceEntry,
    outcome: ALWorkOutcome
): Promise<void> {
    const port = createOutboundWorkPort(stores.workQueue, stores.admissionStore.namespace);
    await port.releaseAll([{ claim: { entry, attempts: entry.dequeueAudit.attempts, leaseUntilMs: Date.now(), recovered: false }, outcome: outcome }]);
}

export async function waitUntil(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 20; i += 1) {
        if (predicate()) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(predicate()).toBe(true);
}

/** The store bundle plus the backend it was built over, so a test can fail one commit at its source. */
export interface OutboundTestStores extends ALOutboundRuntimeStores<OutboundTestPayload> {
    readonly backend: InMemoryAdmissionBackend;
}

/** The memory pair a runtime routes its volatile admissions to. */
export function createVolatileOutboundTestStores(nowMs = Date.now): ALVolatileOutboundRuntimeStores<OutboundTestPayload> {
    return createVolatileALOutboundRuntimeStores(
        { nowMs, workNowMs: nowMs, decodePrepared: decodeOutboundTestPayload },
        createVolatileALOutboundMemory({ nowMs, workNowMs: nowMs }, undefined)
    );
}

export function createDefaultOutboundTestStores(outbox?: InMemoryQueueBox): OutboundTestStores {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), Date.now);
    return {
        admissionStore: createALOutboundAdmissionStore({
            decodePrepared: decodeOutboundTestPayload,
            nowMs: Date.now,
            namespace: 'outbound-test',
            canonicalScope: 'outbound-test',
            supersedenceTrackTtlMs: 5 * 60_000,
            backend,
            retention: normalizeALRuntimeStoreRetention()
        }),
        workQueue: backend.workQueue,
        backend
    };
}

/** Both carriers' durable pairs of one browser session over one backend, and the namespace their track heads share. */
export interface SharedHeadCarrierStores {
    readonly ws: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly rtc: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly headNamespace: string;
}

/**
 * Each carrier pair in its own namespace, as the browser composition keys them, minting on the session's one head; the
 * WS pair reads the RTC pair's sent positions.
 */
export function createSharedHeadCarrierStores(
    sessionId: string,
    backend: ALAdmissionWorkBackend,
    nowMs = Date.now
): SharedHeadCarrierStores {
    const headNamespace = `browser:session-${sessionId}-ordering`;
    const rtcNamespace = `browser:rtc-overlay:${sessionId}`;
    const createCarrierStores = (namespace: string, recordingCarrierNamespace: string | undefined) =>
        createDefaultInMemoryALOutboundRuntimeStores({
            nowMs,
            outboundBackend: backend,
            namespace,
            canonicalScope: `browser-session:${sessionId}`,
            orderingHeadNamespace: headNamespace,
            recordingCarrierNamespace,
            decodePrepared: decodeALOutboundTransportMessage
        });
    return {
        ws: createCarrierStores(`browser:ws-client:${sessionId}`, rtcNamespace),
        rtc: createCarrierStores(rtcNamespace, undefined),
        headNamespace
    };
}

/** Where a WS client pair keeps its rows: a memory backend, or the session's IndexedDB database. */
export type WsClientCarrierStoreKind = 'memory' | 'indexeddb';

/** A WS client pair, and the backend it was built over, so a test can write a row the way another build did. */
export interface WsClientCarrierStores extends ALOutboundRuntimeStores<ALOutboundTransportMessage> {
    readonly backend: ALAdmissionWorkBackend;
    readonly sessionId: string;
}

/** The WS client pair of one browser session as the browser keys it, each IndexedDB pair in a database of its own. */
export function createWsClientCarrierStores(sessionId: string, store: WsClientCarrierStoreKind): WsClientCarrierStores {
    const backend = store === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now)
        : createIndexedDbTestAdmissionBackend(
            `ws-client-${sessionId}-${crypto.randomUUID()}`,
            createPassThroughIndexedDbOperationObserver()
        );
    const input = {
        namespace: `browser:ws-client:${sessionId}`,
        canonicalScope: `browser-session:${sessionId}`,
        orderingHeadNamespace: `browser:session-${sessionId}-ordering`,
        decodePrepared: decodeALOutboundTransportMessage,
        outboundBackend: backend
    };
    const stores = store === 'memory'
        ? createDefaultInMemoryALOutboundRuntimeStores(input)
        : createDefaultIndexedDbALOutboundRuntimeStores(input);
    return { ...stores, backend, sessionId };
}

/** What a test gives the WS client's sender: its rows, what it observes, and its socket; a planner only to change it. */
export interface WsClientSenderInput extends Pick<OutboundTestRuntimeInput<ALOutboundTransportMessage>, 'settlements' | 'diagnostics' | 'sendPreparedMessage'> {
    readonly stores: WsClientCarrierStores;
    /** Absent, the session's own minting planner. */
    readonly planOutgoingMessage?: ALOutboundPlanner<ALOutboundTransportMessage>;
}

/** The WS client's sender as `WsQueueBoxClientService` composes it: its own planner, the server as its one hop. */
export function createWsClientSender(input: WsClientSenderInput): ALOutboundMessageRuntime<ALOutboundTransportMessage> {
    return createOutboundTestRuntimeFor({
        ...input,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: input.planOutgoingMessage ?? createWsClientMintingPlanner(input.stores.sessionId),
        planRepairMessage: undefined,
        hopPeerIds: ['server']
    });
}

/**
 * A carrier runtime's planner as the WS client plans: its dispatch plan, then the minting plan at a first admission. A
 * msgId in `handedOver` is planned at stage `hand-over`, as `enqueueHandedOverIfAbsent` marks it.
 */
export function createWsClientMintingPlanner(
    sessionId: string,
    handedOver: ReadonlySet<string> = new Set(),
    nowMs = Date.now
): ALOutboundPlanner<ALOutboundTransportMessage> {
    const qosProvider = toALCarrierQosInputProvider(AL_WS_CLIENT_CAPABILITIES, undefined);
    return (msg, authority) =>
        toALOutboundMintingPlan(
            toWsQueueBoxClientDispatchPlan(msg, {
                sessionId,
                serverPeerId: 'server',
                socketOpen: true,
                nowMs: nowMs(),
                backpressured: false,
                qosProvider
            }),
            authority !== undefined ? 'replan' : handedOver.has(msg.id.msgId) ? 'hand-over' : 'admission',
            sessionId
        );
}

/** The control id a WS server receipt is sent under, and the recipients it confirms. */
interface ServerReceiptAnswer {
    readonly controlMsgId: string;
    readonly confirmedRecipientPeerIds: readonly string[];
}

interface CreateServerReceiptInput {
    readonly message: ALMessage;
    readonly phase: ALReceiptPayload['phase'];
    readonly expectedRecipientPeerIds: readonly string[];
    readonly answer: ServerReceiptAnswer;
}

/** The WS server's receipt to the origin of `message` under its phase's own control id `receipt-<phase>-<msgId>`, confirming nobody. */
export function createFirstServerReceipt(input: Omit<CreateServerReceiptInput, 'answer'>): ALMessage {
    return createServerReceipt({
        ...input,
        answer: { controlMsgId: `receipt-${input.phase}-${input.message.id.msgId}`, confirmedRecipientPeerIds: [] }
    });
}

/** The WS server's receipt to the origin of `message` under a stated control id, naming the audience it routed and whom it counted. */
export function createServerReceipt(input: CreateServerReceiptInput): ALMessage {
    const { message, phase, expectedRecipientPeerIds, answer } = input;
    return newALServerControlMessage({ v: 4, msgId: answer.controlMsgId, senderId: 'server', ts: Date.now(), traceId: 'trace-server-receipt' }, {
        type: 'receipt',
        payload: {
            msgId: message.id.msgId,
            originPeerId: message.id.senderId,
            expectedRecipientPeerIds,
            confirmedRecipientPeerIds: answer.confirmedRecipientPeerIds,
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 1,
            phase,
            observedAtEpochMs: Date.now()
        }
    });
}

/** The WS server's ordering report of a WS-leg send: whom it routed the sequence to, and whom its dequeue dropped. */
export function createServerOrderingReport(
    message: ALMessage,
    audiencePeerIds: readonly string[],
    droppedPeerIds: readonly string[] = []
): ALMessage {
    return newALServerControlMessage({ v: 4, msgId: `report-${message.id.msgId}`, senderId: 'server', ts: Date.now(), traceId: 'trace-server-report' }, {
        type: 'ordering-report',
        payload: {
            msgId: message.id.msgId,
            originPeerId: message.id.senderId,
            orderingKey: message.ordering!.orderingKey!,
            seq: message.ordering!.seq!,
            audiencePeerIds,
            droppedPeerIds,
            observedAtEpochMs: Date.now()
        }
    });
}

/** Holds claims until the supplied real fixture owners have completed all work they started. */
export function holdOutboundClaims<TPrepared>(
    stores: ALOutboundRuntimeStores<TPrepared>
): { release(runtime: object, ...additionalRuntimes: readonly object[]): Promise<void>; } {
    const reserved = vi.spyOn(stores.workQueue, 'reserveEntries').mockResolvedValue(new Map());
    const recovered = vi.spyOn(stores.workQueue, 'reserveTimeoutEntries').mockResolvedValue(new Map());
    return {
        release: async (runtime, ...additionalRuntimes) => {
            const runtimes = [runtime, ...additionalRuntimes];
            const owners = runtimes.map((runtime) => {
                const owner = outboundWorkBatches.get(runtime);
                if (owner === undefined) {
                    throw new Error('Expected a fixture-built outbound runtime with owned work');
                }
                return owner;
            });
            const engines = new Set(owners.flatMap((owner) => [...owner.engines]));
            // Stop scheduling immediately, but keep denial until directly committed work also settles.
            const outcomes = await Promise.allSettled([
                ...[...engines].map((engine) => engine.stop()),
                ...owners.map((owner) => owner.runBatch())
            ]);
            reserved.mockRestore();
            recovered.mockRestore();
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw toError(failure.reason);
            }
        }
    };
}

export function createOutboundMessage(
    resourceId: string,
    options?: { ttlMs?: number; traceId?: string; }
) {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: {
                topicId: 'chat',
                resourceId,
                contextId: 'conversation-1'
            },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: {
                text: resourceId
            },
            options: { ttlMs: options?.ttlMs ?? 30_000, traceId: options?.traceId }
        }
    );
}

export function firstValue<K, V>(map: Map<K, V>): V {
    const first = map.values().next().value;
    if (first === undefined) {
        throw new Error('Expected at least one map value');
    }
    return first;
}

export function createOutboundCanonicalEntry<TPrepared>(
    store: ALOutboundAdmissionStore<TPrepared>,
    msg: ALMessage,
    createdAt: Temporal.Instant
): ResourceEntry {
    return { ...QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', createdAt), key: toALOutboundCanonicalKey(store.canonicalScope, msg) };
}

export interface ReadOutboundTestAdmissionInput<TPrepared> {
    readonly store: ALOutboundAdmissionStore<TPrepared>;
    readonly message: ALMessage;
    readonly creationNow: QueueBoxUtilities.CreationClock;
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly planner?: ALOutboundPlanner<TPrepared>;
}

export async function readOutboundTestAdmission<TPrepared>(
    input: ReadOutboundTestAdmissionInput<TPrepared>
): Promise<ALOutboundCommitBundle<TPrepared>> {
    const read = await input.store.readOutgoingMessage({
        msg: input.message,
        planner: input.planner ??
            ((msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
    const computed = computeALOutboundDispatch({
        read,
        outboxEntry: createOutboundCanonicalEntry(input.store, read.msg, input.creationNow()),
        dispatchAtMs: input.clock.nowMs(),
        intent: 'enqueue',
        phase: 'immediate',
        options: {}
    });
    if (!computed.bundle) {
        throw new Error(`Expected outbound admission, received ${computed.verdict.kind}`);
    }
    return computed.bundle;
}

/**
 * Lets another commit of the same message land right before each of the store's next `AL_OUTBOUND_COMMIT_ATTEMPTS`
 * single commits, so each finds its message's version moved, whatever fence it takes, and a commit that makes all its
 * attempts retains its request. `first` is the competing commit before the first of them, handed the bundle that
 * loses; another commit of that bundle's message competes before the rest. Returns how many commits it has made lose.
 */
export function loseOutboundCommitAttempts<TPrepared>(
    store: ALOutboundAdmissionStore<TPrepared>,
    first?: (
        commitBundle: ALOutboundAdmissionStore<TPrepared>['commitBundle'],
        losing: ALOutboundCommitBundle<TPrepared>
    ) => Promise<void>
): () => number {
    const commitBundle = store.commitBundle.bind(store);
    let lost = 0;
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, observation) => {
        if (lost < AL_OUTBOUND_COMMIT_ATTEMPTS) {
            lost += 1;
            await (lost === 1 && first !== undefined
                ? first(commitBundle, bundle)
                : commitCompetingOutboundMessageCommit(commitBundle, bundle));
        }
        return await commitBundle(bundle, observation);
    });
    return () => lost;
}

/**
 * Answers every attempt of the store's next `commits` single commits `conflict`, as a fence that moved before each
 * attempt's write would: each such commit makes all its attempts and settles as a lost fence.
 */
export function conflictOutboundCommitAttempts<TPrepared>(store: ALOutboundAdmissionStore<TPrepared>, commits = 1): void {
    const spy = vi.spyOn(store, 'commitBundle');
    for (let attempt = 0; attempt < commits * AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
        spy.mockResolvedValueOnce('conflict');
    }
}

/**
 * Commits another commit of the same message as `losing` through `commitBundle`, so `losing` finds its version moved.
 * For an unadmitted message it stands in for "some commit won the message fence"; `toCompetingOutboundMessageCommit`
 * says what it stands for in each case.
 */
export async function commitCompetingOutboundMessageCommit<TPrepared>(
    commitBundle: ALOutboundAdmissionStore<TPrepared>['commitBundle'],
    losing: Pick<ALOutboundCommitBundle<TPrepared>, 'senderId' | 'expectedVersion' | 'message'>
): Promise<void> {
    expect(await commitBundle(toCompetingOutboundMessageCommit(losing))).toBe('committed');
}

/** A `hop` receipt expecting these peers, each its own next hop. */
export function trackOutboundTestAcks(expectedPeerIds: readonly string[]): ALOutboundAckTrackingPlan {
    return { enabled: true, timeoutMs: 60_000, maxAttempts: 3, expectedPeerIds, nextHopPeerIds: expectedPeerIds, mode: 'hop' };
}

/** A v2 ACK one peer states for a message `self` originated over WS. */
export function toOutboundTestAck(message: ALMessage, fromPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `control-${fromPeerId}`, ts: 1, senderId: fromPeerId, traceId: 'trace-outbound-runtime-test-fixture' },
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
    );
}

export interface IndexedDbOutboundTestStoresInput {
    readonly observer: IndexedDbOperationObserver;
    /** The admission namespace and canonical scope of the pair. */
    readonly namespace: string;
    /** A database another pair shares, as a second tab would; absent, the pair opens one of its own. */
    readonly dbName?: string;
    readonly storageResets?: ALStorageResetListeners;
}

/** A durable outbound pair over fake-indexeddb, reporting every logical operation to `observer`. */
export function createIndexedDbOutboundTestStores(
    input: IndexedDbOutboundTestStoresInput
): ALOutboundRuntimeStores<OutboundTestPayload> {
    const backend = createIndexedDbTestAdmissionBackend(
        input.dbName ?? `${input.namespace}-${crypto.randomUUID()}`,
        input.observer
    );
    return {
        admissionStore: createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: input.namespace,
            decodePrepared: decodeOutboundTestPayload,
            namespace: input.namespace,
            backend,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        }),
        workQueue: backend.workQueue,
        storageResets: input.storageResets
    };
}

/** An admission backend over fake-indexeddb that reports every logical operation to `observer`. */
function createIndexedDbTestAdmissionBackend(dbName: string, observer: IndexedDbOperationObserver): IndexedDbAdmissionBackend {
    return new IndexedDbAdmissionBackend({
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer
    });
}

/** One durable copy to a single peer, with no ack, retry or supersedence tracking. */
export const OUTBOUND_TEST_SEND_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ peer: 'receiver' }]
});

/** One durable copy whose `hop` receipt expects the receiver. */
export const OUTBOUND_TEST_RECEIPTED_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ text: msg.id.msgId }],
    ackTracking: trackOutboundTestAcks(['receiver'])
});

/**
 * A runtime that sends with `OUTBOUND_TEST_SEND_PLANNER` and records each canonical message its
 * carrier ran; like every fixture-built runtime it is disposed when the test finishes.
 */
export function createRecordingOutboundTestRuntime(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    sent: ALMessage[]
): ALOutboundMessageRuntime<OutboundTestPayload> {
    return createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: OUTBOUND_TEST_SEND_PLANNER,
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            sent.push(lifecycle.canonicalMessage);
            return { status: 'sent', submissionAttempted: true };
        }
    });
}
