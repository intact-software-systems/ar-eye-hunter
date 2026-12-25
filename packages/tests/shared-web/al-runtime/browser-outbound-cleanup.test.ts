import { Temporal } from '@js-temporal/polyfill';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_ADMISSION_WORK_COMPLETED_RETENTION } from '@shared/alm/al-admission-work-backend.ts';
import { decodeALDeadlinedMessage } from '@shared/alm/inbound/al-inbound-message-deadline.ts';
import { toALInboundPendingAdmissionId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import { computeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import {
    decodeALOutboundTransportMessage,
    toALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
// @vitest-environment happy-dom

import '../../setup-browser-indexeddb.ts';

import { toBrowserWsClientALCheckpointRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-checkpoint-store-ids.ts';
import {
    deleteBrowserALRuntimeEntriesForSession,
    deleteExpiredBrowserALRuntimeEntries,
    deleteExpiredBrowserALRuntimeEntriesForSession,
    initBrowserALRuntimeExpiryEviction
} from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import { BROWSER_AL_RUNTIME_STORE_NAME, toBrowserALRuntimeDbName } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    resolveBrowserSessionALInboundRuntimeStores,
    resolveBrowserWsClientALOutboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { writeBrowserALWorkExpiryCleanup } from '@shared-web/browser/al-runtime/browser-al-work-cleanup.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import {
    createCheckpointALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    AL_ADMISSION_WORK_STORE_NAME,
    openIndexedDbAdmissionDatabase
} from '@shared/alm/open-indexed-db-admission-database.ts';
import { decodeALOutboundIdentityFact, toALOutboundIdentityKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { readIndexedDbAdmissionSnapshot } from '@shared/alm/read-indexed-db-admission-snapshot.ts';
import { readALWorkRowsInRanges } from '@shared/alm/storage/read-al-work-rows-in-ranges.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import {
    createCountingIndexedDbOperationObserver,
    createPassThroughIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { readIndexedDbRequest, readIndexedDbTransaction } from '@shared/persistence/indexed-db-request.ts';
import { IndexedDbConnection } from '@shared/persistence/open-indexed-db.ts';
import {
    INDEXED_DB_QUEUE_CLEANUP_MAX_EXPIRED_TO_DELETE,
    IndexedDbQueueBox
} from '@shared/queuebox/indexed-db-queue-box.ts';
import { toKeyAsString, toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import { GLOBAL_CHECKPOINT_TIMERS, TEST_CHECKPOINT_SETTINGS } from '../../shared/alm/checkpoint/al-checkpoint-test-support.ts';
import { createOutboundMessage, createOutboundTestRuntimeFor } from '../../shared/alm/outbound-runtime-test-fixture.ts';

interface RawWorkRow {
    readonly keyString: string;
    readonly resource: string;
    readonly typeId: string;
}

const diagnosticsPorts = toRallarDiagnosticsPorts(undefined);
const SCOPE = defaultStateScope();
const SCOPE_DB_NAME = toBrowserALRuntimeDbName(SCOPE);

describe('browser canonical outbound cleanup', () => {
    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('finds nothing to delete for an ended session within three answers of a slow browser', async () => {
        await retainPendingForSession(`slow-other-${crypto.randomUUID()}`, 60_000);
        const clock = createSlowIndexedDbClock();

        const result = await deleteBrowserALRuntimeEntriesForSession(`slow-ended-${crypto.randomUUID()}`, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });

        expect(result.deleted).toBe(0);
        // One for the schema, one for the admission rows and one for the work rows.
        expect(clock.elapsedTicks()).toBeLessThanOrEqual(3);
    });

    it('evicts expired and session-owned pending admission from the actual shared work store', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2031-08-01T00:00:00Z'));
        const targetSession = `pending-target-${crypto.randomUUID()}`;
        const expired = await retainPendingForSession(`pending-expired-${crypto.randomUUID()}`, 10);
        const target = await retainPendingForSession(targetSession, 60_000);
        const other = await retainPendingForSession(`pending-other-${crypto.randomUUID()}`, 60_000);
        const unrelated = toResourceEntryWithKey({ topicId: 'unrelated', contextId: 'test', resourceId: crypto.randomUUID() }, 'unrelated', {});
        await other.queue.enqueueIfAbsent(unrelated);
        vi.setSystemTime(Date.now() + 11);
        await deleteExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        let rows = await readRawWorkRows();
        expect(rows.some((row) => row.resource === expired.resource)).toBe(false);
        expect(rows.some((row) => row.resource === target.resource)).toBe(true);
        expect(rows.some((row) => row.resource === other.resource)).toBe(true);
        await deleteBrowserALRuntimeEntriesForSession(targetSession, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });
        rows = await readRawWorkRows();
        expect(rows.some((row) => row.resource === target.resource)).toBe(false);
        expect(rows.some((row) => row.resource === other.resource)).toBe(true);
        expect(rows.some((row) => row.keyString.includes(unrelated.key.resourceId))).toBe(true);
    });

    it('evicts expired canonical payload, identity and action rows through the owned cleanup', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-08-01T00:00:00Z'));
        const expired = await admitForSession(`expired-${crypto.randomUUID()}`, 10);
        const fresh = await admitForSession(`fresh-${crypto.randomUUID()}`, 60_000);
        const unrelated = toResourceEntryWithKey({ topicId: 'unrelated', contextId: 'test', resourceId: crypto.randomUUID() }, 'unrelated', {});
        await fresh.store.workQueue.enqueueIfAbsent(unrelated);
        await vi.advanceTimersByTimeAsync(11);

        await deleteExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        const remaining = await readRawWorkRows();

        expect(remaining.filter((row) => expired.keys.has(row.keyString))).toEqual([]);
        expect(remaining.filter((row) => fresh.keys.has(row.keyString))).toHaveLength(fresh.keys.size);
        expect(remaining.some((row) => row.keyString.includes(unrelated.key.resourceId))).toBe(true);
        await deleteExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        expect(await readRawWorkRows()).toEqual(remaining);
    });

    it('evicts an expired canonical payload after a getter has already evicted its identity fact', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-08-02T00:00:00Z'));
        const expired = await admitForSession(`orphan-${crypto.randomUUID()}`, 10);
        const identity = (await readRawWorkRows()).find((row) => expired.keys.has(row.keyString) && row.typeId === 'AL_OUTBOUND_IDENTITY')!;
        const reference = decodeALOutboundIdentityFact(JSON.parse(identity.resource)).reference;
        await vi.advanceTimersByTimeAsync(11);
        expect(await expired.store.workQueue.getItem(toALOutboundIdentityKey(reference.key))).toBeUndefined();
        expect((await readRawWorkRows()).filter((row) => expired.keys.has(row.keyString))).toHaveLength(2);

        await deleteExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });

        expect((await readRawWorkRows()).filter((row) => expired.keys.has(row.keyString))).toEqual([]);
    });

    it('excludes a namespace whose resource id is only a string prefix of the owned one', async () => {
        const db = await openIndexedDbAdmissionDatabase({
            dbName: SCOPE_DB_NAME,
            storeName: BROWSER_AL_RUNTIME_STORE_NAME,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            const ownerNamespace = `rngown${Math.random().toString(36).slice(2, 8)}`;
            const impostorNamespace = `${ownerNamespace}99`;
            const ownerKey = await retainPendingUnderNamespace(db, ownerNamespace, 'x');
            const impostorKey = await retainPendingUnderNamespace(db, impostorNamespace, 'y');

            const rows = await readALWorkRowsInRanges(db, {
                namespacePrefixes: [ownerNamespace],
                canonicalScopes: []
            });

            const foundKeys = new Set(rows.map((row) => row.keyString));
            expect(foundKeys.has(ownerKey)).toBe(true);
            expect(foundKeys.has(impostorKey)).toBe(false);
        }
        finally {
            db.close();
        }
    });

    it('sweeps another session\'s expired AL work rows too, because AL work-row expiry is store-wide', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2033-08-01T00:00:00Z'));
        const targetSession = `expiry-scope-target-${crypto.randomUUID()}`;
        const otherExpiredSession = `expiry-scope-other-expired-${crypto.randomUUID()}`;
        const otherLiveSession = `expiry-scope-other-live-${crypto.randomUUID()}`;
        const otherExpired = await admitForSession(otherExpiredSession, 10);
        await vi.advanceTimersByTimeAsync(11);
        const otherLive = await admitForSession(otherLiveSession, 60_000);

        await deleteExpiredBrowserALRuntimeEntriesForSession(targetSession, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });

        const remaining = await readRawWorkRows();
        expect(remaining.filter((row) => otherExpired.keys.has(row.keyString))).toEqual([]);
        expect(remaining.filter((row) => otherLive.keys.has(row.keyString))).toHaveLength(otherLive.keys.size);
    });

    it('runs repeated timer eviction against the shared outbound work store', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(new Date('2030-08-01T00:00:00Z'));
        const first = await admitForSession(`timer-first-${crypto.randomUUID()}`, 20);
        const stop = await initBrowserALRuntimeExpiryEviction({
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage,
            intervalMs: 10
        });
        try {
            await vi.advanceTimersByTimeAsync(25);
            await vi.waitFor(async () => expect((await readRawWorkRows()).filter((row) => first.keys.has(row.keyString))).toEqual([]));
            const second = await admitForSession(`timer-second-${crypto.randomUUID()}`, 20);
            await vi.advanceTimersByTimeAsync(25);
            await vi.waitFor(async () => expect((await readRawWorkRows()).filter((row) => second.keys.has(row.keyString))).toEqual([]));
        }
        finally {
            stop();
        }
    });

    it('removes one session canonical and action rows while keeping another session and unrelated work', async () => {
        const targetSession = `target-${crypto.randomUUID()}`;
        const target = await admitForSession(targetSession, 60_000);
        const other = await admitForSession(`other-${crypto.randomUUID()}`, 60_000);
        const unrelated = toResourceEntryWithKey({ topicId: 'unrelated', contextId: 'test', resourceId: crypto.randomUUID() }, 'unrelated', {});
        await other.store.workQueue.enqueueIfAbsent(unrelated);

        await deleteBrowserALRuntimeEntriesForSession(targetSession, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });
        const remaining = await readRawWorkRows();

        expect(remaining.filter((row) => target.keys.has(row.keyString))).toEqual([]);
        expect(remaining.filter((row) => other.keys.has(row.keyString))).toHaveLength(other.keys.size);
        expect(remaining.some((row) => row.keyString.includes(unrelated.key.resourceId))).toBe(true);
    });

    it('removes one session\'s checkpoint rows with its durable rows', async () => {
        const target = await saveCheckpointForSession(`checkpoint-target-${crypto.randomUUID()}`);
        const other = await saveCheckpointForSession(`checkpoint-other-${crypto.randomUUID()}`);

        await deleteBrowserALRuntimeEntriesForSession(target.sessionId, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });
        const remaining = await readRawWorkRows();

        expect(remaining.filter((row) => target.keys.has(row.keyString))).toEqual([]);
        expect(remaining.filter((row) => other.keys.has(row.keyString))).toHaveLength(other.keys.size);
        expect(await target.readAdmissionKeys()).toEqual([]);
        expect(await other.readAdmissionKeys()).not.toEqual([]);
    });

    it('re-arms the per-run deletion budget until every expired work row is drained', async () => {
        const nowMs = Date.now();
        const expiredCount = INDEXED_DB_QUEUE_CLEANUP_MAX_EXPIRED_TO_DELETE + 40;
        const session = `budget-${crypto.randomUUID()}`;
        configureBrowserALRuntimeStores(session, { scope: SCOPE, diagnosticsPorts });
        const stores = resolveBrowserSessionALInboundRuntimeStores(session);
        await stores.admissionStore.ready();
        const keyStrings = new Set<string>();
        for (let index = 0; index < expiredCount; index += 1) {
            const entry = computeALInboundWorkEntry({
                signsForRecipient: false,
                carrier: 'ws',
                namespace: stores.admissionStore.namespace,
                observedAtMs: nowMs - 120_000,
                effectId: `budget-${index}`,
                expireAtTimestamp: nowMs - 60_000,
                payload: { kind: 'release-buffered', trackKey: 'budget-track', seq: index }
            }).entry;
            keyStrings.add(toKeyAsString(entry.key));
            await stores.workQueue.enqueue(entry);
        }
        const db = await openIndexedDbAdmissionDatabase({
            dbName: SCOPE_DB_NAME,
            storeName: BROWSER_AL_RUNTIME_STORE_NAME,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            expect(await writeBrowserALWorkExpiryCleanup(db, nowMs)).toBe(true);
        }
        finally {
            db.close();
        }

        const remaining = await readRawWorkRows();
        expect(remaining.filter((row) => keyStrings.has(row.keyString))).toEqual([]);
    });

    it('deletes one session\'s AL work rows through bounded per-owner cursor ranges', async () => {
        const targetSession = `ranged-target-${crypto.randomUUID()}`;
        const otherSession = `ranged-other-${crypto.randomUUID()}`;
        const targetOutbound = await admitForSession(targetSession, 60_000);
        const targetInbound = await retainPendingForSession(targetSession, 60_000);
        const otherOutbound = await admitForSession(otherSession, 60_000);
        const otherInbound = await retainPendingForSession(otherSession, 60_000);

        const capturedRanges: IDBKeyRange[] = [];
        const originalOpenCursor = IDBObjectStore.prototype.openCursor;
        const openCursorSpy = vi.spyOn(IDBObjectStore.prototype, 'openCursor').mockImplementation(function (
            this: IDBObjectStore,
            range?: IDBValidKey | IDBKeyRange | null,
            direction?: IDBCursorDirection
        ) {
            if (this.name === AL_ADMISSION_WORK_STORE_NAME && range instanceof IDBKeyRange) {
                capturedRanges.push(range);
            }
            return originalOpenCursor.call(this, range ?? undefined, direction);
        });

        await deleteBrowserALRuntimeEntriesForSession(targetSession, {
            currentScope: SCOPE,
            storage: diagnosticsPorts.storage
        });
        openCursorSpy.mockRestore();

        expect(capturedRanges.length).toBeGreaterThan(0);
        for (const range of capturedRanges) {
            const lower = range.lower as string;
            expect(
                lower.startsWith('AL_INBOUND/') ||
                    lower.startsWith('AL_OUTBOUND/') ||
                    lower.startsWith('AL_OUTBOUND_MESSAGE/scope-') ||
                    lower.startsWith('AL_OUTBOUND_IDENTITY/scope-')
            ).toBe(true);
        }

        const remaining = await readRawWorkRows();
        expect(remaining.filter((row) => targetOutbound.keys.has(row.keyString))).toEqual([]);
        expect(remaining.some((row) => row.keyString === targetInbound.keyString)).toBe(false);
        expect(remaining.filter((row) => otherOutbound.keys.has(row.keyString))).toHaveLength(otherOutbound.keys.size);
        expect(remaining.some((row) => row.keyString === otherInbound.keyString)).toBe(true);
    });
});

/** Every read is answered one tick after it was asked for, however many are asked for in one tick. */
function createSlowIndexedDbClock(): { elapsedTicks(): number; } {
    let tick = 0;
    const answerAtNextTick = <Value>(request: IDBRequest<Value>): IDBRequest<Value> => {
        const answeredAt = tick + 1;
        request.addEventListener('success', () => tick = answeredAt, { once: true });
        return request;
    };
    const { get, getAll, getAllKeys, openCursor, openKeyCursor } = IDBObjectStore.prototype;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, query) {
        return answerAtNextTick(get.call(this, query));
    });
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, query, count) {
        return answerAtNextTick(getAll.call(this, query, count));
    });
    vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(function (this: IDBObjectStore, query, count) {
        return answerAtNextTick(getAllKeys.call(this, query, count));
    });
    vi.spyOn(IDBObjectStore.prototype, 'openKeyCursor').mockImplementation(function (this: IDBObjectStore, query) {
        return answerAtNextTick(openKeyCursor.call(this, query));
    });
    vi.spyOn(IDBObjectStore.prototype, 'openCursor').mockImplementation(function (this: IDBObjectStore, query) {
        return answerAtNextTick(openCursor.call(this, query));
    });
    return { elapsedTicks: () => tick };
}

async function admitForSession(sessionId: string, ttlMs: number) {
    configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
    const store = resolveBrowserWsClientALOutboundRuntimeStores(sessionId);
    const before = new Set((await readRawWorkRows()).map((row) => row.keyString));
    const runtime = createOutboundTestRuntimeFor({
        queueEngine: new InboxOutboxEngine(),
        stores: store,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [toALOutboundTransportMessage(msg)]
        }),
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 })
    });
    const result = await runtime.enqueueIfAbsent(createOutboundMessage(sessionId, { ttlMs }));
    expect(result.verdict).toMatchObject({ kind: 'admitted', durable: true });
    await runtime.dispose();
    const keys = new Set((await readRawWorkRows()).map((row) => row.keyString).filter((key) => !before.has(key)));
    expect(keys.size).toBe(3);
    return { store, keys };
}

/** A send on the session's WS checkpoint lane, saved by its owner: its canonical, identity and work rows. */
async function saveCheckpointForSession(sessionId: string) {
    const storeId = toBrowserWsClientALCheckpointRuntimeStoreId(sessionId);
    const observer = createCountingIndexedDbOperationObserver();
    const stores = createCheckpointALOutboundRuntimeStores({
        dbName: SCOPE_DB_NAME,
        namespace: `browser:${storeId}`,
        observer,
        decodePrepared: decodeALOutboundTransportMessage,
        ownership: ALWAYS_OWNED_AL_DURABLE_WORK,
        ...TEST_CHECKPOINT_SETTINGS,
        timers: GLOBAL_CHECKPOINT_TIMERS
    });
    const before = new Set((await readRawWorkRows()).map((row) => row.keyString));
    const runtime = createOutboundTestRuntimeFor({
        queueEngine: new InboxOutboxEngine(),
        stores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage }),
        checkpointStores: stores,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'checkpoint',
            preparedMessages: [toALOutboundTransportMessage(msg)]
        }),
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 })
    });
    await runtime.enqueueIfAbsent(createOutboundMessage(sessionId, { ttlMs: 60_000 }));
    runtime.flushCheckpoint();
    await vi.waitFor(() => expect(observer.getCounts().byKind.write).toBe(1));
    await runtime.dispose();
    const keys = new Set((await readRawWorkRows()).map((row) => row.keyString).filter((key) => !before.has(key)));
    expect(keys.size).toBe(3);
    const readAdmissionKeys = async () => await readRawAdmissionKeys(`browser:${storeId}:`);
    return { sessionId, keys, readAdmissionKeys };
}

async function readRawAdmissionKeys(prefix: string): Promise<readonly string[]> {
    const db = await openIndexedDbAdmissionDatabase({
        dbName: SCOPE_DB_NAME,
        storeName: BROWSER_AL_RUNTIME_STORE_NAME,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {}
    });
    try {
        const rows = await readIndexedDbAdmissionSnapshot(db, BROWSER_AL_RUNTIME_STORE_NAME, { kind: 'prefixes', prefixes: [prefix] });
        return rows.map((row) => row.key);
    }
    finally {
        db.close();
    }
}

async function readRawWorkRows(): Promise<readonly RawWorkRow[]> {
    const db = await openIndexedDbAdmissionDatabase({
        dbName: SCOPE_DB_NAME,
        storeName: BROWSER_AL_RUNTIME_STORE_NAME,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {}
    });
    try {
        const tx = db.transaction(AL_ADMISSION_WORK_STORE_NAME, 'readonly');
        return await readIndexedDbTransaction(tx, async () => await readIndexedDbRequest(tx.objectStore(AL_ADMISSION_WORK_STORE_NAME).getAll()));
    }
    finally {
        db.close();
    }
}

async function retainPendingForSession(sessionId: string, ttlMs: number) {
    configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
    const stores = resolveBrowserSessionALInboundRuntimeStores(sessionId);
    const store = stores.admissionStore;
    await store.ready();
    const msg = decodeALDeadlinedMessage(
        newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'pending', contextId: 'room' },
            toPeerId: sessionId,
            typeId: 'chat',
            resource: {},
            options: { ttlMs }
        })
    );
    const work = computeALInboundWorkEntry({
        signsForRecipient: false,
        carrier: 'ws',
        namespace: store.namespace,
        effectId: toALInboundPendingAdmissionId(msg),
        payload: { kind: 'admit-message', msg, source: { kind: 'trusted-server' } },
        observedAtMs: Date.now(),
        expireAtTimestamp: msg.constraints.expiresAtMs
    });
    await stores.workQueue.enqueueIfAbsent(work.entry);
    return { queue: stores.workQueue, resource: work.entry.resource, keyString: toKeyAsString(work.entry.key) };
}

/** Retains a pending AL_INBOUND row under a caller-chosen namespace, bypassing session wiring. */
async function retainPendingUnderNamespace(db: IDBDatabase, namespace: string, effectId: string): Promise<string> {
    const workQueue = new IndexedDbQueueBox({
        connection: new IndexedDbConnection(async () => db),
        storeName: AL_ADMISSION_WORK_STORE_NAME,
        completedRetention: AL_ADMISSION_WORK_COMPLETED_RETENTION,
        now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const msg = decodeALDeadlinedMessage(
        newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'pending', contextId: 'room' },
            toPeerId: 'recipient',
            typeId: 'chat',
            resource: {},
            options: { ttlMs: 60_000 }
        })
    );
    const work = computeALInboundWorkEntry({
        signsForRecipient: false,
        carrier: 'ws',
        namespace,
        effectId,
        payload: { kind: 'admit-message', msg, source: { kind: 'trusted-server' } },
        observedAtMs: Date.now(),
        expireAtTimestamp: msg.constraints.expiresAtMs
    });
    await workQueue.enqueueIfAbsent(work.entry);
    return toKeyAsString(work.entry.key);
}
