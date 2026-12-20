import { Temporal } from '@js-temporal/polyfill';
import { expect, onTestFinished, vi } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { createCheckpointALOutboundRuntimeStores, createDefaultIndexedDbALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import {
    ALOutboundMessageRuntime,
    type ALCheckpointOutboundRuntimeStores,
    type ALOutboundAckTrackingPlan,
    type ALOutboundRuntimeDiagnosticsEvent,
    type ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultALOutboundRuntimeResources } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import type { ALDurableWorkCommit, ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { ALWorkCommittedRows } from '@shared/alm/work/al-work-readiness-memory.ts';
import { ObservableLatestValue } from '@shared/cache/observable/observable-latest-value.ts';
import {
    createCountingIndexedDbOperationObserver,
    type CountingIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { waitForIndexedDbTransaction } from '@shared/persistence/indexed-db-request.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../setup-browser-indexeddb.ts';
import { GLOBAL_CHECKPOINT_TIMERS, TEST_CHECKPOINT_SETTINGS } from './checkpoint/al-checkpoint-test-support.ts';
import { createOutboundTestDequeueDependencies } from './create-outbound-test-dequeue-dependencies.ts';
import {
    createOutboundRuntimeWithWorkTask,
    createVolatileOutboundTestStores,
    holdOutboundClaims
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

/** One browser session's IndexedDB outbound store, which every runtime of the session opens, as tabs do. */
export interface OutboundTestSession {
    readonly dbName: string;
    readonly namespace: string;
    /** The storage events every runtime's store stated, in the order they were stated. */
    readonly storage: ALStorageEvent[];
    /** The storage events of every runtime's checkpoint store, kept apart from the durable store's. */
    readonly checkpointStorage: ALStorageEvent[];
    /** Counts the checkpoint stores' IndexedDB operations, every runtime's together. */
    readonly checkpointObserver: CountingIndexedDbOperationObserver;
    /** Counts the durable stores' IndexedDB operations, every runtime's together. */
    readonly durableObserver: CountingIndexedDbOperationObserver;
}

export interface SessionOutboundTestRuntime<TOwnership extends ALDurableWorkOwnership> {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly engine: InboxOutboxEngine;
    readonly ownership: TOwnership;
    readonly checkpointStores: ALCheckpointOutboundRuntimeStores<OutboundTestPayload>;
    /** The session's IndexedDB pair as this runtime opened it. */
    readonly stores: ALOutboundRuntimeStores<OutboundTestPayload>;
    /** The resource id of every message this runtime's carrier sent, in send order. */
    readonly sent: readonly string[];
    /** The admission namespace whose work type the session's runtimes share. */
    readonly namespace: string;
    readDurableProbes(): readonly ALOutboundRuntimeDiagnosticsEvent[];
    /** Every outbound diagnostic this runtime stated, in order. */
    readDiagnostics(): readonly ALOutboundRuntimeDiagnosticsEvent[];
}

export function createOutboundTestSession(): OutboundTestSession {
    return {
        dbName: `session-outbound-${crypto.randomUUID()}`,
        namespace: 'session-outbound',
        storage: [],
        checkpointStorage: [],
        checkpointObserver: createCountingIndexedDbOperationObserver(),
        durableObserver: createCountingIndexedDbOperationObserver()
    };
}

/** How one session runtime sends; each is absent in the plain runtime most tests open. */
export interface SessionOutboundTestRuntimeOptions {
    /** Each carrier send answers once it settles, so a test can hold the batch that sends it; absent, at once. */
    readonly sendGate?: Promise<void>;
    /** The durable lane's first claim waits for `watchResumedFallbacks`, as a browser RTC runtime's does. */
    readonly holdsResumedFallbacks?: boolean;
}

/**
 * One runtime of the session on an engine of its own: a message whose resource id starts with
 * `durable` goes to the IndexedDB lane, one starting with `checkpoint` to the checkpoint lane, any
 * other to the runtime's memory lane. A message whose resource id ends with `receipted` waits 100 ms for each of three
 * receipts from `peer-1`. A carrier send records its message, then answers once `options.sendGate` settles.
 */
export function createSessionOutboundTestRuntime<TOwnership extends ALDurableWorkOwnership>(
    session: OutboundTestSession,
    ownership: TOwnership,
    options: SessionOutboundTestRuntimeOptions = {}
): SessionOutboundTestRuntime<TOwnership> {
    const sendGate = options.sendGate ?? Promise.resolve();
    const engine = new InboxOutboxEngine();
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const sent: string[] = [];
    const stores = createDefaultIndexedDbALOutboundRuntimeStores<OutboundTestPayload>({
        dbName: session.dbName,
        namespace: session.namespace,
        decodePrepared: decodeOutboundTestPayload,
        observer: session.durableObserver,
        storageHealth: new ALStorageHealth({ storeId: session.namespace, storage: (event) => session.storage.push(event) })
    });
    const checkpointStores = createSessionCheckpointTestStores(session, ownership);
    const runtime = createSessionRuntime({
        engine,
        stores,
        checkpointStores,
        ownership,
        holdsResumedFallbacks: options.holdsResumedFallbacks ?? false,
        sendGate,
        sent,
        diagnostics
    });
    stopOnTestFinished(runtime, engine);
    return {
        runtime,
        engine,
        ownership,
        checkpointStores,
        stores,
        sent,
        namespace: stores.admissionStore.namespace,
        readDurableProbes: () => diagnostics.filter((event) => event.kind === 'readiness-probe' && event.lane === 'durable'),
        readDiagnostics: () => [...diagnostics]
    };
}

/**
 * The page before a reload owns the session's work, admits `messages` to its checkpoint lane before its work runs them,
 * completes one checkpoint and is disposed. Each message's resource id starts with `checkpoint`.
 */
export async function checkpointOutboundTestSendsBeforeReload(
    session: OutboundTestSession,
    messages: readonly ALMessage[],
    fallbackCarrier: 'ws' | null
): Promise<void> {
    const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
    await page.runtime.ready();
    const held = holdOutboundClaims(page.checkpointStores);
    const results = await page.runtime.enqueueAllIfAbsent(messages, fallbackCarrier);
    expect(results.map((result) => result.verdict.kind)).toEqual(messages.map(() => 'admitted'));
    const writes = session.checkpointObserver.getCounts().byKind.write ?? 0;
    page.runtime.flushCheckpoint();
    await vi.waitFor(() => expect(session.checkpointObserver.getCounts().byKind.write).toBe(writes + 1));
    await page.runtime.dispose();
    await held.release(page.runtime);
}

/**
 * Rewrites one sent row of the session's IndexedDB as a build before P4 stored it: its policy names no fallback carrier.
 * `admissionNamespace` names the pair: the durable store's, or the checkpoint store's saved rows.
 */
export async function writeOutboundTestSentRowWithoutFallbackCarrier(
    session: OutboundTestSession,
    admissionNamespace: string,
    msgId: string
): Promise<void> {
    const key = toALOutboundSentMessageKey(admissionNamespace, msgId);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(session.dbName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        const transaction = db.transaction('entries', 'readwrite');
        const entries = transaction.objectStore('entries');
        const read = entries.get(key);
        read.onsuccess = () => {
            const { fallbackCarrier: _dropped, ...policy } = read.result.value.policy;
            entries.put({ ...read.result, value: { ...read.result.value, policy } });
        };
        await waitForIndexedDbTransaction(transaction);
    }
    finally {
        db.close();
    }
}

/** A send that asks for no receipt, as a lane send and a best-effort send do by default. */
export function createReceiptlessOutboundTestMessage(resourceId: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'chat', resourceId, contextId: 'conversation-1' },
        toPeerId: 'peer-1',
        typeId: 'chat.private-text.v1',
        resource: { text: resourceId },
        options: { ttlMs: 30_000, ack: 'none' }
    });
}

/** What one session runtime is built from: its engine, its stores and the lists its carrier and diagnostics fill. */
interface SessionRuntimeInput {
    readonly engine: InboxOutboxEngine;
    readonly stores: ALOutboundRuntimeStores<OutboundTestPayload>;
    readonly checkpointStores: ALCheckpointOutboundRuntimeStores<OutboundTestPayload>;
    readonly ownership: ALDurableWorkOwnership;
    readonly holdsResumedFallbacks: boolean;
    readonly sendGate: Promise<void>;
    readonly sent: string[];
    readonly diagnostics: ALOutboundRuntimeDiagnosticsEvent[];
}

function createSessionRuntime(input: SessionRuntimeInput): ALOutboundMessageRuntime<OutboundTestPayload> {
    const { engine, stores, checkpointStores, ownership, sendGate, sent, diagnostics } = input;
    const planOutgoingMessage: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['planOutgoingMessage'] = (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane: toSessionTestLane(msg.route.resourceId),
        preparedMessages: [{ peer: 'receiver' }],
        ackTracking: msg.route.resourceId.endsWith('receipted') ? SESSION_TEST_RECEIPT : undefined
    });
    return createOutboundRuntimeWithWorkTask(() =>
        new ALOutboundMessageRuntime<OutboundTestPayload>({
            ...createDefaultALOutboundRuntimeResources({
                queueEngine: engine,
                stores,
                volatileStores: createVolatileOutboundTestStores(),
                checkpointStores,
                durableWorkOwnership: ownership,
                holdsResumedFallbacks: input.holdsResumedFallbacks,
                decodePrepared: decodeOutboundTestPayload
            }),
            ...createOutboundTestDequeueDependencies(planOutgoingMessage),
            decodePreparedMessage: decodeOutboundTestPayload,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
            planOutgoingMessage,
            sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
                sent.push(lifecycle.canonicalMessage.route.resourceId);
                await sendGate;
                return { status: 'sent', submissionAttempted: true };
            },
            diagnostics: (event) => diagnostics.push(event)
        })
    );
}

/** The receipt a `receipted` message waits for: one from `peer-1`, 100 ms per attempt, three attempts. */
const SESSION_TEST_RECEIPT: ALOutboundAckTrackingPlan = {
    enabled: true,
    timeoutMs: 100,
    maxAttempts: 3,
    expectedPeerIds: ['peer-1'],
    nextHopPeerIds: ['peer-1'],
    mode: 'hop'
};

function stopOnTestFinished(runtime: ALOutboundMessageRuntime<OutboundTestPayload>, engine: InboxOutboxEngine): void {
    onTestFinished(async () => {
        const outcomes = await Promise.allSettled([runtime.dispose(), engine.stop()]);
        const failure = outcomes.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
}

/** A session's work ownership a test hands over and whose announced commits it relays itself. */
export interface TestDurableWorkOwnership extends ALDurableWorkOwnership {
    readonly owned: ObservableLatestValue<boolean>;
    readonly announced: readonly ALDurableWorkCommit[];
    take(): void;
    /** Hands an announced commit to the lanes listening for its work type, as the session channel does for an owner. */
    deliver(commit: ALDurableWorkCommit): void;
}

export function createTestDurableWorkOwnership(owned: boolean): TestDurableWorkOwnership {
    const value = new ObservableLatestValue<boolean>().set(owned);
    const announced: ALDurableWorkCommit[] = [];
    const listeners = new Map<string, Set<(rows: ALWorkCommittedRows) => void>>();
    return {
        owned: value,
        announced,
        isOwned: () => value.peek() === true,
        ownsAlone: () => value.peek() === true,
        take: () => value.accept(true),
        announceCommit: (commit) => announced.push(commit),
        onForeignCommit: (workType, listener) => {
            const forType = listeners.get(workType) ?? new Set();
            listeners.set(workType, forType.add(listener));
            return () => forType.delete(listener);
        },
        deliver: (commit) => {
            if (value.peek() === true) {
                listeners.get(commit.workType)?.forEach((listener) => listener(commit.rows));
            }
        }
    };
}

function createSessionCheckpointTestStores(
    session: OutboundTestSession,
    ownership: ALDurableWorkOwnership
): ALCheckpointOutboundRuntimeStores<OutboundTestPayload> {
    const storeId = `${session.namespace}-checkpoint`;
    return createCheckpointALOutboundRuntimeStores({
        dbName: session.dbName,
        namespace: storeId,
        decodePrepared: decodeOutboundTestPayload,
        observer: session.checkpointObserver,
        storageHealth: new ALStorageHealth({ storeId, storage: (event) => session.checkpointStorage.push(event) }),
        ownership,
        ...TEST_CHECKPOINT_SETTINGS,
        timers: GLOBAL_CHECKPOINT_TIMERS
    });
}

function toSessionTestLane(resourceId: string): ALStoreDurability {
    if (resourceId.startsWith('durable')) {
        return 'durable';
    }
    return resourceId.startsWith('checkpoint') ? 'checkpoint' : 'volatile';
}
