// @vitest-environment happy-dom

import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionBackend
} from '@shared/alm/al-admission-backend.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import {
    EMPTY_INDEXED_DB_ADMISSION_FENCE,
    INDEXED_DB_ADMISSION_FIRST_REVISION
} from '@shared/alm/indexed-db-admission-fence.ts';
import type { IndexedDbAdmissionStoredRow } from '@shared/alm/indexed-db-admission-row.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    openIndexedDbAdmissionDatabase
} from '@shared/alm/open-indexed-db-admission-database.ts';
import { readIndexedDbAdmissionSnapshot } from '@shared/alm/read-indexed-db-admission-snapshot.ts';
import { writeIndexedDbAdmissionMutations } from '@shared/alm/write-indexed-db-admission-mutations.ts';

import '../../setup-browser-indexeddb.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { setNextAdmissionWritePhaseInterleaved } from './inbound-runtime-test-fixture.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

interface BackendCase {
    readonly name: string;
    readonly create: () => ALAdmissionBackend;
}

const backends: readonly BackendCase[] = [
    { name: 'memory', create: () => new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now) },
    {
        name: 'IndexedDB',
        create: () =>
            new IndexedDbAdmissionBackend({
                transactionTimings: undefined,
                schemaId: AL_ADMISSION_SCHEMA_ID,
                onStorageReset: () => {},
                dbName: `admission-decode-${crypto.randomUUID()}`,
                storeName: 'entries',
                nowMs: Date.now,
                workNowMs: Date.now,
                newWriteToken: crypto.randomUUID.bind(crypto),
                observer: createPassThroughIndexedDbOperationObserver()
            })
    }
];

describe.each(backends)('$name admission reads', ({ create }) => {
    it('decodes values at direct, listed, and transactional read boundaries', async () => {
        const backend = create();
        await backend.write(async (transaction) => {
            await transaction.set('version:peer-a', '7');
        });

        expect(await backend.read('version:peer-a', decodeVersion)).toBe(7);
        expect(await backend.list('version:', decodeVersion)).toEqual([{ key: 'version:peer-a', value: 7 }]);
        expect(
            await backend.write(async (transaction) => ({
                direct: await transaction.read('version:peer-a', decodeVersion),
                listed: await transaction.list('version:', decodeVersion)
            }))
        ).toEqual({ direct: 7, listed: [{ key: 'version:peer-a', value: 7 }] });
    });

    it('rejects corrupt values instead of returning a typed assertion or partial list', async () => {
        const backend = create();
        await backend.write(async (transaction) => {
            await transaction.set('version:good', '7');
            await transaction.set('version:bad', { invalid: true });
        });
        const corruption = { name: 'ALAdmissionCorruptionError', key: 'version:bad' };

        await expect(backend.read('version:bad', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.list('version:', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.write((transaction) => transaction.read('version:bad', decodeVersion)))
            .rejects.toMatchObject(corruption);
        await expect(backend.write((transaction) => transaction.list('version:', decodeVersion)))
            .rejects.toMatchObject(corruption);
    });

    it('does not commit writes made before a corrupt transactional read', async () => {
        const backend = create();
        await backend.write((transaction) => transaction.set('version:bad', false));

        await expect(backend.write(async (transaction) => {
            await transaction.set('version:new', '8');
            await transaction.read('version:bad', decodeVersion);
        })).rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key: 'version:bad' });

        expect(await backend.read('version:new', decodeVersion)).toBeUndefined();
        await backend.write((transaction) => transaction.set('version:recovered', '9'));
        expect(await backend.read('version:recovered', decodeVersion)).toBe(9);
    });

    it('reads pending replacements and removals rather than the shadowed stored value', async () => {
        const backend = create();
        await backend.write((tx) => tx.set('version:bad', false));
        await backend.write(async (tx) => {
            await tx.set('version:bad', '7');
            expect(await tx.read('version:bad', decodeVersion)).toBe(7);
            expect(await tx.list('version:', decodeVersion)).toEqual([{ key: 'version:bad', value: 7 }]);
            await tx.remove('version:bad');
            expect(await tx.read('version:bad', decodeVersion)).toBeUndefined();
            expect(await tx.list('version:', decodeVersion)).toEqual([]);
        });
        expect(await backend.read('version:bad', decodeVersion)).toBeUndefined();
    });
});

describe('admission storage envelopes', () => {
    it('persists a write token on every IndexedDB admission data row', async () => {
        const databaseName = `admission-write-token-${crypto.randomUUID()}`;
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((transaction) => transaction.set('version:peer-a', '7'));
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            const rows = await readIndexedDbAdmissionSnapshot(
                database,
                'entries',
                { kind: 'key', key: 'version:peer-a' }
            );
            expect(rows[0]?.writeToken).toEqual(expect.any(String));
            expect(await backend.read('version:peer-a', decodeVersion)).toBe(7);
        }
        finally {
            database.close();
        }
    });

    it('persists a per-row revision that increments on every replace', async () => {
        const databaseName = `admission-row-revision-${crypto.randomUUID()}`;
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((transaction) => transaction.set('version:first', '7'));
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            expect(await readStoredAdmissionRow(database, 'version:first')).toMatchObject({
                revision: INDEXED_DB_ADMISSION_FIRST_REVISION
            });

            await backend.write((transaction) => transaction.set('version:first', '8'));

            expect(await readStoredAdmissionRow(database, 'version:first')).toMatchObject({
                value: '8',
                revision: INDEXED_DB_ADMISSION_FIRST_REVISION + 1
            });
        }
        finally {
            database.close();
        }
    });

    it('rejects a persisted data row without the required write token', async () => {
        const databaseName = `admission-missing-write-token-${crypto.randomUUID()}`;
        const seeded = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            await putIndexedDbRows(seeded, 'entries', [{
                key: 'version:missing-token',
                value: '7',
                expireAtTimestamp: Number.MAX_SAFE_INTEGER
            }]);
        }
        finally {
            seeded.close();
        }

        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await expect(backend.read('version:missing-token', decodeVersion)).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            key: 'version:missing-token'
        });
    });

    it('uses the supplied clock for memory and IndexedDB expiry decisions', async () => {
        let nowMs = 10;
        const clock = () => nowMs;
        const stores = [
            new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), clock),
            new IndexedDbAdmissionBackend({
                transactionTimings: undefined,
                schemaId: AL_ADMISSION_SCHEMA_ID,
                onStorageReset: () => {},
                dbName: `admission-clock-${crypto.randomUUID()}`,
                storeName: 'entries',
                nowMs: clock,
                workNowMs: clock,
                newWriteToken: crypto.randomUUID.bind(crypto),
                observer: createPassThroughIndexedDbOperationObserver()
            })
        ];
        for (const backend of stores) {
            await backend.write((tx) => tx.set('version:timed', '7', 20));
            expect(await backend.read('version:timed', decodeVersion)).toBe(7);
        }
        nowMs = 20;
        for (const backend of stores) {
            expect(await backend.read('version:timed', decodeVersion)).toBeUndefined();
        }
    });

    it('rejects a mismatched memory row key on direct, listed, and transactional reads', async () => {
        const state = createInMemoryALAdmissionState();
        const backend = new InMemoryAdmissionBackend(state, Date.now);
        state.data.set('version:bad', { key: 'version:other', value: '7', expireAtTimestamp: Number.MAX_SAFE_INTEGER });
        const corruption = { name: 'ALAdmissionCorruptionError', key: 'version:bad' };
        await expect(backend.read('version:bad', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.list('version:', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.write((transaction) => transaction.read('version:bad', decodeVersion)))
            .rejects.toMatchObject(corruption);
    });

    it('rejects malformed memory expiry instead of silently deleting the row as expired', async () => {
        const state = createInMemoryALAdmissionState();
        const backend = new InMemoryAdmissionBackend(state, Date.now);
        state.data.set('version:bad', { key: 'version:bad', value: '7', expireAtTimestamp: NaN });
        await expect(backend.read('version:bad', decodeVersion))
            .rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key: 'version:bad' });
        expect(state.data.has('version:bad')).toBe(true);
    });

    it('validates expired memory payloads before cleanup, including transactional lists', async () => {
        const state = createInMemoryALAdmissionState();
        const backend = new InMemoryAdmissionBackend(state, Date.now);
        state.data.set('version:bad', { key: 'version:bad', value: false, expireAtTimestamp: 1 });
        const corruption = { name: 'ALAdmissionCorruptionError', key: 'version:bad' };
        await expect(backend.read('version:bad', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.write((tx) => tx.list('version:', decodeVersion))).rejects.toMatchObject(corruption);
        expect(state.data.has('version:bad')).toBe(true);
    });

    it('keeps IndexedDB writes uncommitted while an asynchronous callback can still fail', async () => {
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `admission-async-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((tx) => tx.set('version:bad', false));
        await expect(backend.write(async (tx) => {
            await tx.set('version:new', '8');
            // Deliberately cross a macrotask boundary, where IndexedDB would otherwise auto-commit.
            await new Promise<void>((resolve) => setTimeout(resolve, 20));
            await tx.read('version:bad', decodeVersion);
        })).rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key: 'version:bad' });
        expect(await backend.read('version:new', decodeVersion)).toBeUndefined();
    });

    it('commits IndexedDB writes after an asynchronous callback succeeds', async () => {
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `admission-async-success-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const result = await backend.write(async (tx) => {
            await tx.set('version:new', '8');
            await new Promise<void>((resolve) => setTimeout(resolve, 20));
            return await tx.read('version:new', decodeVersion);
        });
        expect(result).toBe(8);
        expect(await backend.read('version:new', decodeVersion)).toBe(8);
    });

    it('validates expired IndexedDB payloads before cleanup', async () => {
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `admission-expired-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((tx) => tx.set('version:bad', false, 1));
        const corruption = { name: 'ALAdmissionCorruptionError', key: 'version:bad' };
        await expect(backend.read('version:bad', decodeVersion)).rejects.toMatchObject(corruption);
        await expect(backend.list('version:', decodeVersion)).rejects.toMatchObject(corruption);
    });

    it.each(['read', 'list', 'readWithin'] as const)(
        'answers a %s from its snapshot and leaves a concurrently refreshed row to its writer',
        async (operation) => {
            const databaseName = `admission-expiry-race-${operation}-${crypto.randomUUID()}`;
            const backend = new IndexedDbAdmissionBackend({
                transactionTimings: undefined,
                schemaId: AL_ADMISSION_SCHEMA_ID,
                onStorageReset: () => {},
                dbName: databaseName,
                storeName: 'entries',
                nowMs: () => 10,
                workNowMs: () => 10,
                newWriteToken: crypto.randomUUID.bind(crypto),
                observer: createPassThroughIndexedDbOperationObserver()
            });
            await backend.write((transaction) => transaction.set('version:refreshed', '7', 1));
            const transactionImplementation = IDBDatabase.prototype.transaction;
            let refreshWritten = false;
            vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
                this: IDBDatabase,
                ...args: Parameters<IDBDatabase['transaction']>
            ) {
                if (args[1] === 'readwrite' && !refreshWritten) {
                    refreshWritten = true;
                    const refresh = Reflect.apply(transactionImplementation, this, args);
                    refresh.objectStore('entries').put({
                        key: 'version:refreshed',
                        value: '8',
                        expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                        writeToken: 'replacement',
                        revision: INDEXED_DB_ADMISSION_FIRST_REVISION + 1
                    });
                }
                return Reflect.apply(transactionImplementation, this, args);
            });

            const answers = {
                read: () => backend.read('version:refreshed', decodeVersion),
                list: () => backend.list('version:', decodeVersion),
                readWithin: () => backend.readWithin((session) => session.read('version:refreshed', decodeVersion))
            };
            const expected = { read: undefined, list: [], readWithin: undefined };

            await expect(answers[operation]()).resolves.toEqual(expected[operation]);
            expect(refreshWritten).toBe(true);
            const database = await openIndexedDbAdmissionDatabase({
                dbName: databaseName,
                storeName: 'entries',
                schemaId: AL_ADMISSION_SCHEMA_ID,
                onStorageReset: () => {}
            });
            try {
                const rows = await readIndexedDbAdmissionSnapshot(
                    database,
                    'entries',
                    { kind: 'key', key: 'version:refreshed' }
                );
                expect(rows).toEqual([{
                    key: 'version:refreshed',
                    value: '8',
                    expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                    writeToken: 'replacement',
                    revision: INDEXED_DB_ADMISSION_FIRST_REVISION + 1
                }]);
            }
            finally {
                database.close();
            }
        }
    );

    it('rejects malformed IndexedDB envelopes on direct and listed reads', async () => {
        const databaseName = `admission-corrupt-${crypto.randomUUID()}`;
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            await putIndexedDbRows(database, 'entries', [{
                key: 'version:bad',
                value: '7',
                expireAtTimestamp: NaN,
                writeToken: 'write-token'
            }]);
            const corruption = { name: 'ALAdmissionCorruptionError', key: 'version:bad' };
            await expect(backend.read('version:bad', decodeVersion)).rejects.toMatchObject(corruption);
            await expect(backend.list('version:', decodeVersion)).rejects.toMatchObject(corruption);
            await expect(backend.write(async (tx) => {
                await tx.set('version:new', '8');
                await tx.list('version:', decodeVersion);
            })).rejects.toMatchObject(corruption);
            expect(await backend.read('version:new', decodeVersion)).toBeUndefined();
        }
        finally {
            database.close();
        }
    });

    it('rejects malformed IndexedDB metadata when reading cleanup rows', async () => {
        const databaseName = `admission-custom-read-corrupt-${crypto.randomUUID()}`;
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            await putIndexedDbRows(database, 'entries', [{
                key: 'version:bad',
                value: '7',
                expireAtTimestamp: NaN,
                writeToken: 'write-token'
            }]);

            await expect(readIndexedDbAdmissionSnapshot(
                database,
                'entries',
                { kind: 'key', key: 'version:bad' }
            )).rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key: 'version:bad' });
        }
        finally {
            database.close();
        }
    });

    it('rejects a malformed guarded-removal row instead of reporting a write conflict', async () => {
        const databaseName = `admission-guarded-remove-corrupt-${crypto.randomUUID()}`;
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            await putIndexedDbRows(database, 'entries', [{
                key: 'version:bad',
                value: '7',
                expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                writeToken: 7
            }]);

            await expect(writeIndexedDbAdmissionMutations({
                queueMutations: [],
                db: database,
                storeName: 'entries',
                fence: EMPTY_INDEXED_DB_ADMISSION_FENCE,
                mutations: [{
                    kind: 'remove-if-write-token',
                    key: 'version:bad',
                    expectedWriteToken: 'write-token'
                }]
            })).rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key: 'version:bad' });
        }
        finally {
            database.close();
        }
    });

    it('rejects a fenced row whose stored revision is not a number', async () => {
        const databaseName = `admission-invalid-revision-${crypto.randomUUID()}`;
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            await putIndexedDbRows(database, 'entries', [{
                key: 'version:bad',
                value: '7',
                expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                writeToken: 'write-token',
                revision: 'not-a-number'
            }]);

            await expect(writeIndexedDbAdmissionMutations({
                queueMutations: [],
                db: database,
                storeName: 'entries',
                fence: {
                    rows: new Map([[
                        'version:bad',
                        { revision: INDEXED_DB_ADMISSION_FIRST_REVISION, writeToken: 'write-token' }
                    ]]),
                    prefixes: new Map()
                },
                mutations: []
            })).rejects.toMatchObject({
                name: 'ALAdmissionCorruptionError',
                key: 'version:bad'
            });
        }
        finally {
            database.close();
        }
    });

    it('conflicts when a fenced row is deleted and recreated at the same revision', async () => {
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `admission-recreated-row-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((transaction) => transaction.set('version:recreated', '7'));
        // A recreated row restarts at the first revision, so the revision alone reads as unmoved.
        setNextAdmissionWritePhaseInterleaved(backend, async () => {
            await backend.write((transaction) => transaction.remove('version:recreated'));
            await backend.write((transaction) => transaction.set('version:recreated', '9'));
        });

        await expect(backend.write(async (transaction) => {
            expect(await transaction.read('version:recreated', decodeVersion)).toBe(7);
            await transaction.set('version:dependent', '8');
        })).rejects.toMatchObject({ name: 'ALAdmissionBackendConflictError' });

        expect(await backend.read('version:recreated', decodeVersion)).toBe(9);
        expect(await backend.read('version:dependent', decodeVersion)).toBeUndefined();
    });

    it('conflicts when a row is removed from a prefix the write phase listed', async () => {
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `admission-listed-removal-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((transaction) => transaction.set('version:listed', '7'));
        setNextAdmissionWritePhaseInterleaved(backend, async () => {
            await backend.write((transaction) => transaction.remove('version:listed'));
        });

        await expect(backend.write(async (transaction) => {
            expect(await transaction.list('version:', decodeVersion)).toEqual([
                { key: 'version:listed', value: 7 }
            ]);
            await transaction.set('other:dependent', '8');
        })).rejects.toMatchObject({ name: 'ALAdmissionBackendConflictError' });

        expect(await backend.read('other:dependent', decodeVersion)).toBeUndefined();
    });

    it('lists a matching key whose suffix starts with the maximum UTF-16 code unit', async () => {
        const databaseName = `admission-prefix-bound-${crypto.randomUUID()}`;
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const key = `version:\ufffftail`;
        await backend.write((transaction) => transaction.set(key, '7'));

        await expect(backend.list('version:', decodeVersion)).resolves.toEqual([
            { key, value: 7 }
        ]);
    });

    it('returns one row when requested prefixes overlap', async () => {
        const databaseName = `admission-overlapping-prefixes-${crypto.randomUUID()}`;
        const backend = new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: databaseName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await backend.write((transaction) => transaction.set('version:peer-a', '7'));
        const database = await openIndexedDbAdmissionDatabase({
            dbName: databaseName,
            storeName: 'entries',
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {}
        });
        try {
            const rows = await readIndexedDbAdmissionSnapshot(
                database,
                'entries',
                { kind: 'prefixes', prefixes: ['version:', 'version:peer'] }
            );
            expect(rows).toHaveLength(1);
            expect(rows[0]?.key).toBe('version:peer-a');
        }
        finally {
            database.close();
        }
    });
});

async function readStoredAdmissionRow(
    database: IDBDatabase,
    key: string
): Promise<IndexedDbAdmissionStoredRow | undefined> {
    return (await readIndexedDbAdmissionSnapshot(database, 'entries', { kind: 'key', key }))[0];
}

async function putIndexedDbRows(
    database: IDBDatabase,
    storeName: string,
    rows: readonly object[]
): Promise<void> {
    const transaction = database.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    for (const row of rows) {
        store.put(row);
    }
    await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
    });
}

function decodeVersion(value: unknown): number {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw new TypeError('Version must contain decimal digits');
    }
    return Number(value);
}

describe('memory pair eviction (S3a, ruling 5)', () => {
    it('removes every expired admission row from the map at once and keeps the live ones', async () => {
        let nowMs = 1_000;
        const state = createInMemoryALAdmissionState();
        const backend = new InMemoryAdmissionBackend(state, () => nowMs);
        await backend.write(async (tx) => {
            await tx.set('expiring-1', 'a', 2_000);
            await tx.set('expiring-2', 'b', 3_000);
            await tx.set('live', 'c', 10_000);
        });
        nowMs = 5_000;

        // `read` and `list` expire lazily, one key at a time, so only the map says what the sweep removed.
        backend.evictExpired();

        expect([...state.data.keys()]).toEqual(['live']);
    });
});

describe('memory pair change notification', () => {
    it('names every key a write sets or removes, and nothing for a write whose callback throws', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), () => 1_000);
        const changed: string[] = [];
        backend.onChangeDo((key) => changed.push(key));

        await backend.write(async (tx) => {
            await tx.set('row-a', '1', 5_000);
            await tx.set('row-b', '2', 5_000);
        });
        await backend.write(async (tx) => {
            await tx.remove('row-a');
        });
        await expect(backend.write(async (tx) => {
            await tx.set('row-c', '3', 5_000);
            throw new Error('the callback failed');
        })).rejects.toThrow('the callback failed');

        expect(changed).toEqual(['row-a', 'row-b', 'row-a']);
        expect(backend.peek('row-b')).toEqual({ key: 'row-b', value: '2', expireAtTimestamp: 5_000 });
        expect(backend.peek('row-a')).toBeUndefined();
    });

    it('names the rows a read, a list and an eviction expire; a peek expires nothing', async () => {
        let nowMs = 1_000;
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), () => nowMs);
        await backend.write(async (tx) => {
            await tx.set('read:a', '1', 2_000);
            await tx.set('list:b', '2', 2_000);
            await tx.set('evict:c', '3', 2_000);
        });
        const changed: string[] = [];
        backend.onChangeDo((key) => changed.push(key));
        nowMs = 3_000;

        expect(backend.peek('read:a')).toEqual({ key: 'read:a', value: '1', expireAtTimestamp: 2_000 });
        expect(await backend.read('read:a', decodeVersion)).toBeUndefined();
        expect(await backend.list('list:', decodeVersion)).toEqual([]);
        backend.evictExpired();

        expect(changed).toEqual(['read:a', 'list:b', 'evict:c']);
    });

    it('stops naming keys once unsubscribed', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), () => 1_000);
        const changed: string[] = [];
        backend.onChangeDo((key) => changed.push(key)).unsubscribe();

        await backend.write(async (tx) => {
            await tx.set('row', '1', 5_000);
        });

        expect(changed).toEqual([]);
    });
});
