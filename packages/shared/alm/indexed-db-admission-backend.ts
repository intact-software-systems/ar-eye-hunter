import { Temporal } from '@js-temporal/polyfill';

import type { IndexedDbOperationObserver } from '../persistence/indexed-db-operation-observer.ts';
import {
    indexedDbTransactionTimings,
    type IndexedDbTransactionLane
} from '../persistence/indexed-db-transaction-timings.ts';
import { KeyedWriteSet } from '../persistence/keyed-write-set.ts';
import { IndexedDbConnection } from '../persistence/open-indexed-db.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '../persistence/PersistenceProvider.ts';
import type { StoredResourceEntry } from '../queuebox/indexed-db-queue-box-entry-codec.ts';
import { decodeStoredResourceEntry } from '../queuebox/indexed-db-queue-box-entry-codec.ts';
import type { ComputedIndexedDbQueueMutation } from '../queuebox/indexed-db-queue-box-entry.ts';
import {
    computeIndexedDbQueueGuard,
    computeIndexedDbQueuePut,
    isStoredQueueEntryExpired,
    type ComputedIndexedDbQueuePut
} from '../queuebox/indexed-db-queue-box-entry.ts';
import { IndexedDbQueueBox } from '../queuebox/indexed-db-queue-box.ts';
import { toKeyAsString, type Key, type ResourceEntry } from '../queuebox/ResourceEntry.ts';
import { writeComputedIndexedDbQueueMutations } from '../queuebox/write-computed-indexed-db-queue-mutations.ts';
import type { ALAdmissionBackendEntry } from './al-admission-backend.ts';
import type { ALAdmissionDecoder } from './al-admission-decoder.ts';
import { decodeALAdmissionNumber } from './al-admission-value-validation.ts';
import {
    AL_ADMISSION_WORK_COMPLETED_RETENTION,
    type ALAdmissionReadSession,
    type ALAdmissionWorkBackend,
    type ALAdmissionWorkWriteContext
} from './al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from './ALAdmissionBackendConflictError.ts';
import {
    computeIndexedDbAdmissionWriteRevision,
    EMPTY_INDEXED_DB_ADMISSION_FENCE,
    toIndexedDbAdmissionObservedRow,
    type IndexedDbAdmissionFence,
    type IndexedDbAdmissionObservedRow
} from './indexed-db-admission-fence.ts';
import { IndexedDbAdmissionReadSession } from './indexed-db-admission-read-session.ts';
import {
    decodeIndexedDbAdmissionValue,
    type IndexedDbAdmissionStoredRow
} from './indexed-db-admission-row.ts';
import {
    AL_ADMISSION_WORK_STORE_NAME,
    openIndexedDbAdmissionStorage,
    type ALStorageOpening,
    type ALStorageResetEvent
} from './open-indexed-db-admission-database.ts';
import { readIndexedDbAdmissionSnapshot } from './read-indexed-db-admission-snapshot.ts';
import type { ALStorageConnectStoreOpening } from './storage/al-storage-connect-openings.ts';
import { readALWorkRowsInRanges, type ALWorkKeyRangesInput } from './storage/read-al-work-rows-in-ranges.ts';
import {
    writeIndexedDbAdmissionMutations,
    type IndexedDbAdmissionMutation
} from './write-indexed-db-admission-mutations.ts';

export namespace IndexedDbAdmissionBackend {
    /** Every row one store namespace owns: its admission rows under one key prefix and its work rows in ranges. */
    export interface NamespaceSelection {
        readonly keyPrefix: string;
        readonly workRanges: ALWorkKeyRangesInput;
    }

    export interface NamespaceRows {
        readonly rows: readonly IndexedDbAdmissionStoredRow[];
        readonly workRows: readonly StoredResourceEntry[];
    }

    /** Row mutations a sole writer applies over whatever the rows hold: no fence, one readwrite. */
    export interface UnfencedMutations {
        readonly mutations: readonly IndexedDbAdmissionMutation[];
        readonly queueMutations: readonly ComputedIndexedDbQueueMutation[];
    }

    export interface Input {
        readonly dbName: string;
        readonly storeName: string;
        readonly nowMs: () => number;
        readonly workNowMs: () => number;
        readonly newWriteToken: () => string;
        readonly observer: IndexedDbOperationObserver;
        readonly schemaId: string;
        readonly onStorageReset: (event: ALStorageResetEvent) => void;
        /** Absent for a backend that serves no store of a connect. */
        readonly connectOpening?: ALStorageConnectStoreOpening;
        /** Measurement build: the lane this backend's transactions are timed under; `other` when absent. */
        readonly transactionLane?: IndexedDbTransactionLane;
    }
}

export class IndexedDbAdmissionBackend implements ALAdmissionWorkBackend {
    readonly workQueue: IndexedDbQueueBox;
    readonly #connection: IndexedDbConnection;
    readonly #storeName: string;
    readonly #nowMs: () => number;
    readonly #newWriteToken: () => string;
    readonly #observer: IndexedDbOperationObserver;
    #opening: ALStorageOpening | undefined;

    constructor(input: IndexedDbAdmissionBackend.Input) {
        this.#storeName = input.storeName;
        this.#nowMs = input.nowMs;
        this.#newWriteToken = input.newWriteToken;
        this.#observer = input.observer;
        this.#connection = new IndexedDbConnection(async () => {
            const opened = await openIndexedDbAdmissionStorage({
                dbName: input.dbName,
                storeName: input.storeName,
                schemaId: input.schemaId,
                onStorageReset: input.onStorageReset,
                connectOpening: input.connectOpening
            });
            this.#opening = opened.opening;
            indexedDbTransactionTimings.observe(opened.db, input.transactionLane ?? 'other');
            return opened.db;
        });
        this.workQueue = new IndexedDbQueueBox({
            now: () => Temporal.Instant.fromEpochMilliseconds(input.workNowMs()),
            connection: this.#connection,
            storeName: AL_ADMISSION_WORK_STORE_NAME,
            completedRetention: AL_ADMISSION_WORK_COMPLETED_RETENTION,
            observer: input.observer
        });
    }

    async ready(): Promise<void> {
        const operation = this.#connection.beginOperation();
        try {
            await operation.open();
        }
        finally {
            operation.release();
        }
    }

    getStorageOpening(): ALStorageOpening | undefined {
        return this.#opening;
    }

    async readWithin<T>(read: (session: ALAdmissionReadSession) => Promise<T>): Promise<T> {
        const operation = this.#connection.beginOperation();
        try {
            const db = await operation.open();
            const session = this.#createReadSession(db);
            try {
                const result = await read(session);
                session.close();
                // A chain that read past an expiry evicts what it saw, once, after it has read
                // everything: by the time its caller is answered the row is gone, or another writer
                // has moved it.
                const expired = session.takeExpiredRows();
                if (expired !== undefined) {
                    await removeExpiredIndexedDbAdmissionValues({
                        db,
                        storeName: this.#storeName,
                        removals: expired.removals
                    });
                }
                return result;
            }
            finally {
                session.close();
            }
        }
        finally {
            operation.release();
        }
    }

    async read<V>(key: string, decode: ALAdmissionDecoder<V>): Promise<V | undefined> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-admission', kind: 'read' });
            if (decision !== undefined) {
                await decision;
            }
            const db = await operation.open();
            const stored = (await readIndexedDbAdmissionSnapshot(db, this.#storeName, { kind: 'key', key }))[0];
            if (stored === undefined) {
                return undefined;
            }
            const [value, expired] = decodeIndexedDbAdmissionValue({ stored, key, decode, nowMs: this.#nowMs() });
            if (!expired) {
                return value;
            }
            await removeExpiredIndexedDbAdmissionValues({
                db,
                storeName: this.#storeName,
                removals: [{
                    kind: 'remove-if-write-token',
                    key,
                    expectedWriteToken: stored.writeToken
                }]
            });
            return undefined;
        }
        finally {
            operation.release();
        }
    }

    async list<V>(prefix: string, decode: ALAdmissionDecoder<V>): Promise<readonly ALAdmissionBackendEntry<V>[]> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-admission', kind: 'list' });
            if (decision !== undefined) {
                await decision;
            }
            const db = await operation.open();
            const rows = await readIndexedDbAdmissionSnapshot(
                db,
                this.#storeName,
                { kind: 'prefixes', prefixes: [prefix] }
            );
            const entries: ALAdmissionBackendEntry<V>[] = [];
            const expiredRemovals: IndexedDbAdmissionMutation[] = [];
            const nowMs = this.#nowMs();
            for (const row of rows) {
                const [value, expired] = decodeIndexedDbAdmissionValue({ stored: row, key: row.key, decode, nowMs });
                if (expired) {
                    expiredRemovals.push({
                        kind: 'remove-if-write-token',
                        key: row.key,
                        expectedWriteToken: row.writeToken
                    });
                    continue;
                }
                entries.push({ key: row.key, value });
            }
            if (expiredRemovals.length > 0) {
                await removeExpiredIndexedDbAdmissionValues({
                    db,
                    storeName: this.#storeName,
                    removals: expiredRemovals
                });
            }
            return entries;
        }
        finally {
            operation.release();
        }
    }

    async write<T>(
        fn: (tx: ALAdmissionWorkWriteContext) => Promise<T>,
        executionExpiresAtMs: number | null = null
    ): Promise<T> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-admission', kind: 'write' });
            if (decision !== undefined) {
                await decision;
            }
            const db = await operation.open();
            const fenced = await this.#readFencedWrite(db, fn);
            const deadline = executionExpiresAtMs === null
                ? undefined
                : { expiresAtMs: executionExpiresAtMs, nowMs: this.#nowMs };
            let conflictKey: string | undefined;
            const committed = fenced.buffer.usedMetadata
                ? await writeIndexedDbAdmissionMutations({
                    deadline,
                    queueMutations: fenced.buffer.queueMutations(),
                    db,
                    storeName: this.#storeName,
                    fence: fenced.buffer.fence(),
                    mutations: fenced.buffer.mutations(),
                    onConflict: (key) => {
                        conflictKey ??= key;
                    }
                })
                : await writeComputedIndexedDbQueueMutations({
                    db,
                    storeName: AL_ADMISSION_WORK_STORE_NAME,
                    mutations: fenced.buffer.queueMutations(),
                    deadline
                });
            if (!committed) {
                throw new ALAdmissionBackendConflictError('IndexedDB AL admission write conflicted', {
                    conflictKey
                });
            }
            return fenced.result;
        }
        finally {
            operation.release();
        }
    }

    /** One list operation, read as stored: every row with its expiry, the expired ones too. */
    async readNamespaceRows(
        selection: IndexedDbAdmissionBackend.NamespaceSelection
    ): Promise<IndexedDbAdmissionBackend.NamespaceRows> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-admission', kind: 'list' });
            if (decision !== undefined) {
                await decision;
            }
            const db = await operation.open();
            const rows = await readIndexedDbAdmissionSnapshot(
                db,
                this.#storeName,
                { kind: 'prefixes', prefixes: [selection.keyPrefix] }
            );
            return { rows, workRows: await readALWorkRowsInRanges(db, selection.workRanges) };
        }
        finally {
            operation.release();
        }
    }

    /** One write operation: a single readwrite over both stores, which lands every mutation or none. */
    async writeUnfencedMutations(input: IndexedDbAdmissionBackend.UnfencedMutations): Promise<boolean> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-admission', kind: 'write' });
            if (decision !== undefined) {
                await decision;
            }
            const db = await operation.open();
            return await writeIndexedDbAdmissionMutations({
                db,
                storeName: this.#storeName,
                fence: EMPTY_INDEXED_DB_ADMISSION_FENCE,
                mutations: input.mutations,
                queueMutations: input.queueMutations
            });
        }
        finally {
            operation.release();
        }
    }

    /**
     * One snapshot serves the whole write phase, which records every key and prefix it observed as
     * it goes. The snapshot is closed before the caller creates its readwrite -- a readwrite queues
     * behind an idle two-store readonly -- and a callback that throws its own conflict is the
     * normal path, so the close belongs in a finally. Re-reading exactly that fence inside the
     * readwrite is what keeps a commit that lands in between from being missed.
     */
    async #readFencedWrite<T>(
        db: IDBDatabase,
        fn: (tx: ALAdmissionWorkWriteContext) => Promise<T>
    ): Promise<IndexedDbAdmissionFencedWrite<T>> {
        const session = this.#createReadSession(db);
        try {
            const buffer = new IndexedDbAdmissionWriteBuffer({
                session,
                nowMs: this.#nowMs,
                newWriteToken: this.#newWriteToken
            });
            return { buffer, result: await fn(buffer) };
        }
        finally {
            session.close();
        }
    }

    #createReadSession(db: IDBDatabase): IndexedDbAdmissionReadSession {
        return new IndexedDbAdmissionReadSession({
            db,
            storeName: this.#storeName,
            nowMs: this.#nowMs,
            observer: this.#observer
        });
    }

    close(): Promise<void> {
        return this.#connection.close();
    }
}

/** What one write phase's fence snapshot produced, ready for the conditional write that follows it. */
interface IndexedDbAdmissionFencedWrite<T> {
    readonly buffer: IndexedDbAdmissionWriteBuffer;
    readonly result: T;
}

interface RemoveExpiredIndexedDbAdmissionValuesInput {
    readonly db: IDBDatabase;
    readonly removals: readonly IndexedDbAdmissionMutation[];
    readonly storeName: string;
}

/**
 * Every removal is write-token guarded, so a row another writer replaced or removed since the read
 * belongs to that writer: the guard rolls this eviction back, and the next chain that reads a row
 * past its expiry evicts it. The reader already answered from a snapshot in which the row was
 * absent, so a row that moved is never the reader's conflict and never reaches its caller.
 */
async function removeExpiredIndexedDbAdmissionValues(
    input: RemoveExpiredIndexedDbAdmissionValuesInput
): Promise<void> {
    await writeIndexedDbAdmissionMutations({
        queueMutations: [],
        db: input.db,
        storeName: input.storeName,
        fence: EMPTY_INDEXED_DB_ADMISSION_FENCE,
        mutations: input.removals
    });
}
namespace IndexedDbAdmissionWriteBuffer {
    export interface Input {
        readonly session: IndexedDbAdmissionReadSession;
        readonly nowMs: () => number;
        readonly newWriteToken: () => string;
    }
}
class IndexedDbAdmissionWriteBuffer implements ALAdmissionWorkWriteContext {
    #usedMetadata = false;
    readonly #pending = new KeyedWriteSet<string, IndexedDbAdmissionStoredRow>();
    readonly #observedRows = new Map<string, IndexedDbAdmissionObservedRow>();
    readonly #observedPrefixes = new Map<string, readonly string[]>();
    readonly #workObservations = new Map<string, StoredResourceEntry | undefined>();
    readonly #pendingWork = new Map<string, ComputedIndexedDbQueuePut>();
    readonly #session: IndexedDbAdmissionReadSession;
    readonly #nowMs: () => number;
    readonly #newWriteToken: () => string;

    constructor(input: IndexedDbAdmissionWriteBuffer.Input) {
        this.#session = input.session;
        this.#nowMs = input.nowMs;
        this.#newWriteToken = input.newWriteToken;
    }

    get usedMetadata(): boolean {
        return this.#usedMetadata;
    }

    async read<V>(key: string, decode: ALAdmissionDecoder<V>): Promise<V | undefined> {
        this.#usedMetadata = true;
        const pending = this.#pending.lookup(key);
        let stored = pending.kind === 'value' ? pending.value : undefined;
        if (pending.kind === 'untouched') {
            stored = await this.#session.readRow(key);
            this.#recordObservedRow(key, stored);
        }
        if (stored === undefined) {
            return undefined;
        }
        const [value, expired] = decodeIndexedDbAdmissionValue({ stored, key, decode, nowMs: this.#nowMs() });
        return expired ? undefined : value;
    }

    async list<V>(prefix: string, decode: ALAdmissionDecoder<V>): Promise<readonly ALAdmissionBackendEntry<V>[]> {
        this.#usedMetadata = true;
        const values: ALAdmissionBackendEntry<V>[] = [];
        const storedEntries = await this.#session.readRows(prefix);
        if (!this.#observedPrefixes.has(prefix)) {
            this.#observedPrefixes.set(prefix, storedEntries.map((row) => row.key));
        }
        for (const row of storedEntries) {
            this.#recordObservedRow(row.key, row);
        }
        const nowMs = this.#nowMs();
        const stored = storedEntries.map((row) => ({ key: row.key, value: row }));
        for (const entry of this.#pending.overlay(stored)) {
            if (!entry.key.startsWith(prefix)) {
                continue;
            }
            const [value, expired] = decodeIndexedDbAdmissionValue({
                stored: entry.value,
                key: entry.key,
                decode,
                nowMs
            });
            if (!expired) {
                values.push({ key: entry.key, value });
            }
        }
        return values;
    }

    async set<V>(key: string, value: V, expireAtTimestamp = NEVER_EXPIRE_AT_TIMESTAMP): Promise<void> {
        this.#usedMetadata = true;
        const observed = await this.#observeRevision(key);
        this.#pending.set(key, {
            key,
            value,
            expireAtTimestamp: decodeALAdmissionNumber(expireAtTimestamp),
            writeToken: this.#newWriteToken(),
            revision: computeIndexedDbAdmissionWriteRevision(observed)
        });
    }

    /** One IndexedDB transaction fences every observed row at once, so each of its fences is a row like any other. */
    async setFence<V>(key: string, value: V, expireAtTimestamp = NEVER_EXPIRE_AT_TIMESTAMP): Promise<void> {
        await this.set(key, value, expireAtTimestamp);
    }

    async remove(key: string): Promise<void> {
        this.#usedMetadata = true;
        await this.#observeRevision(key);
        this.#pending.remove(key);
    }

    /** What this write phase read, wrote and listed, for the conditional write that fences on it. */
    fence(): IndexedDbAdmissionFence {
        return { rows: this.#observedRows, prefixes: this.#observedPrefixes };
    }

    /** First observation of a key wins, so a key read twice or written twice keeps one baseline. */
    #recordObservedRow(
        key: string,
        stored: IndexedDbAdmissionStoredRow | undefined
    ): IndexedDbAdmissionObservedRow {
        const observed = this.#observedRows.get(key) ?? toIndexedDbAdmissionObservedRow(stored);
        this.#observedRows.set(key, observed);
        return observed;
    }

    /** A key written without being read costs one unobserved request inside the fence snapshot. */
    async #observeRevision(key: string): Promise<IndexedDbAdmissionObservedRow> {
        return this.#observedRows.get(key) ??
            this.#recordObservedRow(key, await this.#session.readRow(key));
    }

    async readWork(key: Key): Promise<ResourceEntry | undefined> {
        const keyString = toKeyAsString(key);
        const stored = this.#pendingWork.get(keyString)?.value ?? await this.readStoredWork(keyString);
        return stored === undefined ||
                isStoredQueueEntryExpired(stored, Temporal.Instant.fromEpochMilliseconds(this.#nowMs()))
            ? undefined
            : decodeStoredResourceEntry(stored);
    }

    async readClaimedWork(claimed: ResourceEntry): Promise<ResourceEntry | undefined> {
        return await this.readWork(claimed.key);
    }

    writeWork(entry: ResourceEntry): void {
        const keyString = toKeyAsString(entry.key);
        if (!this.#workObservations.has(keyString) || this.#pendingWork.has(keyString)) {
            throw new TypeError('Admission work requires one write after its slot has been read');
        }
        const stored = this.#workObservations.get(keyString);
        this.#pendingWork.set(keyString, computeIndexedDbQueuePut(stored, entry));
    }

    queueMutations(): readonly ComputedIndexedDbQueueMutation[] {
        return [...this.#workObservations].map(([key, stored]) =>
            this.#pendingWork.get(key) ?? computeIndexedDbQueueGuard(key, stored)
        );
    }

    private async readStoredWork(keyString: string): Promise<StoredResourceEntry | undefined> {
        if (!this.#workObservations.has(keyString)) {
            this.#workObservations.set(keyString, await this.#session.readStoredWork(keyString));
        }
        return this.#workObservations.get(keyString);
    }

    mutations(): readonly IndexedDbAdmissionMutation[] {
        return this.#pending.mutations().map(([key, mutation]) =>
            mutation.kind === 'removed' ? { kind: 'remove', key } : { kind: 'set', stored: mutation.value }
        );
    }
}
