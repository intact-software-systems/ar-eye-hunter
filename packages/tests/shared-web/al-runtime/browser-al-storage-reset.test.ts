import 'fake-indexeddb/auto';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    AL_ADMISSION_SCHEMA_ID,
    AL_ADMISSION_SCHEMA_KEY,
    ALStorageSchemaMismatchError,
    openIndexedDbAdmissionDatabase,
    openIndexedDbAdmissionStorage,
    type ALStorageResetEvent,
    type OpenIndexedDbAdmissionDatabaseInput
} from '@shared/alm/open-indexed-db-admission-database.ts';
import { ALStorageConnectOpenings } from '@shared/alm/storage/al-storage-connect-openings.ts';
import { ALStorageUnavailableError } from '@shared/alm/storage/al-storage-unavailable.ts';
import { readIndexedDbRequest } from '@shared/persistence/indexed-db-request.ts';

import { startWebKitClosingConnectionBlocks } from '../../shared/persistence/webkit-closing-connection-blocks.ts';
import { importAdmissionOpenerOfAnotherDocument, openAdmissionDatabaseInAnotherDocument } from './open-admission-database-in-another-document.ts';

const STORE_NAME = 'entries';

function createDefaultAdmissionStorageInput(dbName: string, events: ALStorageResetEvent[]): OpenIndexedDbAdmissionDatabaseInput {
    return { dbName, storeName: STORE_NAME, schemaId: AL_ADMISSION_SCHEMA_ID, onStorageReset: (event: ALStorageResetEvent) => events.push(event) };
}

describe('browser ALM observed storage lifecycle', () => {
    it('creates absent storage and reopens current storage without a reset event', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-created-${crypto.randomUUID()}`, events);
        const first = await openIndexedDbAdmissionStorage(input);
        expect(first.opening).toEqual({ kind: 'created' });
        first.db.close();
        const second = await openIndexedDbAdmissionStorage(input);
        expect(second.opening).toEqual({ kind: 'existing' });
        expect(events).toEqual([]);
        second.db.close();
    });

    it('observes an independent external deletion after versionchange and reports recreation', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-external-reset-${crypto.randomUUID()}`, events);
        const first = await openIndexedDbAdmissionStorage(input);
        await readIndexedDbRequest(indexedDB.deleteDatabase(input.dbName));
        expect(() => first.db.transaction(STORE_NAME)).toThrow();
        const recreated = await openIndexedDbAdmissionStorage(input);
        expect(recreated.opening).toEqual({ kind: 'reset', reason: 'other-context' });
        expect(events).toEqual([{ dbName: input.dbName, schemaId: AL_ADMISSION_SCHEMA_ID, reason: 'other-context' }]);
        expect(await readIndexedDbRequest(recreated.db.transaction(STORE_NAME).objectStore(STORE_NAME).get(AL_ADMISSION_SCHEMA_KEY)))
            .toMatchObject({ value: 'rallar-alm-2026-12-lease-order' });
        recreated.db.close();
    });

    it('observes eviction without versionchange without claiming a schema reset', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-external-eviction-${crypto.randomUUID()}`, events);
        (await openIndexedDbAdmissionDatabase(input)).close();
        await readIndexedDbRequest(indexedDB.deleteDatabase(input.dbName));
        const recreated = await openIndexedDbAdmissionStorage(input);
        expect(recreated.opening).toEqual({ kind: 'evicted' });
        expect(events).toEqual([]);
        recreated.db.close();
    });

    it('two concurrent opens of an incompatible database reclaim it once', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-concurrent-reclaim-${crypto.randomUUID()}`, events);
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();

        const opened = await Promise.all([openIndexedDbAdmissionStorage(input), openIndexedDbAdmissionStorage(input)]);

        expect(opened.map(({ opening }) => opening.kind).sort()).toEqual(['existing', 'reset']);
        expect(events).toEqual([{
            dbName: input.dbName,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            reason: 'schema-mismatch',
            foundSchemaId: 'older-schema',
            deletedRecords: 1
        }]);
        expect(await readSchemaId(opened[0].db)).toBe(AL_ADMISSION_SCHEMA_ID);
        for (const { db } of opened) {
            db.close();
        }
    });

    // An older build meets a newer schema id as a newer build meets an older one: the id is a label, not an order.
    it('reclaims at another document\'s first open in either direction, and a document that opened it before refuses and keeps it', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-other-build-reclaim-${crypto.randomUUID()}`, events);
        (await openIndexedDbAdmissionDatabase(input)).close();
        const otherBuildEvents: ALStorageResetEvent[] = [];

        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema', onStorageReset: (event) => otherBuildEvents.push(event) }))
            .close();
        const reopened = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);

        expect(otherBuildEvents).toEqual([{
            dbName: input.dbName,
            schemaId: 'older-schema',
            reason: 'schema-mismatch',
            foundSchemaId: AL_ADMISSION_SCHEMA_ID,
            deletedRecords: 1
        }]);
        expect(reopened).toBeInstanceOf(ALStorageSchemaMismatchError);
        expect(events).toEqual([]);
        const db = await readIndexedDbRequest(indexedDB.open(input.dbName));
        expect(await readSchemaId(db)).toBe('older-schema');
        db.close();
    });

    it('closes a handle this document keeps open when another build reclaims, reports no reset to it, and refuses at its reopen', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-live-handle-reclaim-${crypto.randomUUID()}`, events);
        const live = await openIndexedDbAdmissionStorage(input);
        const otherBuildEvents: ALStorageResetEvent[] = [];

        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'newer-schema', onStorageReset: (event) => otherBuildEvents.push(event) }))
            .close();
        const reopened = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);

        expect(() => live.db.transaction(STORE_NAME)).toThrow();
        expect(otherBuildEvents).toEqual([{
            dbName: input.dbName,
            schemaId: 'newer-schema',
            reason: 'schema-mismatch',
            foundSchemaId: AL_ADMISSION_SCHEMA_ID,
            deletedRecords: 1
        }]);
        expect(reopened).toBeInstanceOf(ALStorageSchemaMismatchError);
        expect(events).toEqual([]);
        const db = await readIndexedDbRequest(indexedDB.open(input.dbName));
        expect(await readSchemaId(db)).toBe('newer-schema');
        db.close();
    });

    it('fails the open when another build reclaims first to the same version, and reclaims at the retry of its first open', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-lost-reclaim-race-${crypto.randomUUID()}`, events);
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();
        const newerBuild = await importAdmissionOpenerOfAnotherDocument();

        const newerOpening = newerBuild.openIndexedDbAdmissionStorage({ ...input, schemaId: 'newer-schema', onStorageReset: () => {} });
        const lost = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);
        const newer = await newerOpening;
        const retried = await openIndexedDbAdmissionStorage(input);

        expect(newer.opening).toEqual({ kind: 'reset', reason: 'schema-mismatch' });
        expect(lost instanceof ALStorageUnavailableError && lost.unavailable.cause).toBe('open-failed');
        expect(retried.opening).toEqual({ kind: 'reset', reason: 'schema-mismatch' });
        expect(events).toEqual([{
            dbName: input.dbName,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            reason: 'schema-mismatch',
            foundSchemaId: 'newer-schema',
            deletedRecords: 1
        }]);
        expect(await readSchemaId(retried.db)).toBe(AL_ADMISSION_SCHEMA_ID);
        retried.db.close();
    });

    it.each(['sweep', 'connect'] as const)(
        'reports a reclaim to a connect whose open races a sweep\'s, %s first, and not again to the next connect',
        async (first) => {
            const input = createDefaultAdmissionStorageInput(`al-concurrent-sweep-${crypto.randomUUID()}`, []);
            (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();
            const document = await importAdmissionOpenerOfAnotherDocument();
            const openConnectStore = () =>
                document.openIndexedDbAdmissionStorage({
                    ...input,
                    connectOpening: { openings: new ALStorageConnectOpenings(), storeNamespace: 'session' }
                });
            const sweep = () => document.openIndexedDbAdmissionStorage(input);

            const [swept, connected] = first === 'sweep'
                ? await Promise.all([sweep(), openConnectStore()])
                : (await Promise.all([openConnectStore(), sweep()])).reverse();
            swept.db.close();
            connected.db.close();
            const next = await openConnectStore();

            expect({ connected: connected.opening, next: next.opening }).toEqual({
                connected: { kind: 'reset', reason: 'schema-mismatch' },
                next: { kind: 'existing' }
            });
            next.db.close();
        }
    );

    it('keeps the database while a connection that stays open blocks the reclaim, and reclaims at the next open', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-blocked-reclaim-${crypto.randomUUID()}`, events);
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();
        const blocker = await readIndexedDbRequest(indexedDB.open(input.dbName));

        const blocked = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);
        const keptWhileBlocked = await readSchemaId(blocker);
        blocker.close();
        const reclaimed = await openIndexedDbAdmissionStorage(input);

        expect(blocked).toBeInstanceOf(ALStorageUnavailableError);
        expect(blocked instanceof ALStorageUnavailableError && blocked.unavailable.cause).toBe('open-failed');
        expect(keptWhileBlocked).toBe('older-schema');
        expect(reclaimed.opening).toEqual({ kind: 'reset', reason: 'schema-mismatch' });
        expect(events).toEqual([{
            dbName: input.dbName,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            reason: 'schema-mismatch',
            foundSchemaId: 'older-schema',
            deletedRecords: 1
        }]);
        expect(await readSchemaId(reclaimed.db)).toBe(AL_ADMISSION_SCHEMA_ID);
        reclaimed.db.close();
    });

    // The opener closes its first handle before its reclaim opens the next version; WebKit reported that handle as
    // blocking the reclaim when its schema reads were still finishing.
    it('reclaims at the only page\'s first open where a connection closing with a transaction in flight blocks a version change', async () => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-only-page-reclaim-${crypto.randomUUID()}`, events);
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();
        startWebKitClosingConnectionBlocks();
        onTestFinished(() => {
            vi.restoreAllMocks();
        });

        const reclaimed = await openIndexedDbAdmissionStorage(input);

        expect(reclaimed.opening).toEqual({ kind: 'reset', reason: 'schema-mismatch' });
        expect(events).toEqual([{
            dbName: input.dbName,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            reason: 'schema-mismatch',
            foundSchemaId: 'older-schema',
            deletedRecords: 1
        }]);
        reclaimed.db.close();
    });

    it.each([
        {
            failure: 'a count of the records it deletes',
            fail: () =>
                vi.spyOn(IDBObjectStore.prototype, 'count').mockImplementation(() => {
                    throw new DOMException('count failed', 'UnknownError');
                })
        },
        {
            failure: 'a creation of a required store',
            fail: () =>
                vi.spyOn(IDBDatabase.prototype, 'createObjectStore').mockImplementation(() => {
                    throw new DOMException('create failed', 'UnknownError');
                })
        }
    ])('keeps the database exactly as it was when $failure fails inside the reclaim', async ({ fail }) => {
        const events: ALStorageResetEvent[] = [];
        const input = createDefaultAdmissionStorageInput(`al-failed-reclaim-${crypto.randomUUID()}`, events);
        const older = await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' });
        await readIndexedDbRequest(older.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put({ key: 'unsent', value: 'kept' }));
        older.close();
        const before = await readDatabaseSnapshot(input.dbName);
        fail();

        const failed = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);
        vi.restoreAllMocks();

        expect(failed instanceof ALStorageUnavailableError && failed.unavailable.cause).toBe('open-failed');
        expect(events).toEqual([]);
        expect(await readDatabaseSnapshot(input.dbName)).toEqual(before);
    });
});

/** The version, every store with its key path and indexes, and every record with its key. */
async function readDatabaseSnapshot(dbName: string): Promise<object> {
    const db = await readIndexedDbRequest(indexedDB.open(dbName));
    try {
        const stores = await Promise.all([...db.objectStoreNames].map(async (name) => {
            const store = db.transaction(name).objectStore(name);
            return {
                name,
                keyPath: store.keyPath,
                indexes: [...store.indexNames],
                keys: await readIndexedDbRequest(store.getAllKeys()),
                records: await readIndexedDbRequest(store.getAll())
            };
        }));
        return { version: db.version, stores };
    }
    finally {
        db.close();
    }
}

async function readSchemaId(db: IDBDatabase): Promise<string | undefined> {
    const row: { value: string; } | undefined = await readIndexedDbRequest(db.transaction(STORE_NAME).objectStore(STORE_NAME).get(AL_ADMISSION_SCHEMA_KEY));
    return row?.value;
}
