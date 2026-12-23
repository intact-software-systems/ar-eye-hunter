import 'fake-indexeddb/auto';

import { Temporal } from '@js-temporal/polyfill';
import { expect, it, onTestFinished } from 'vitest';

import {
    createCountingIndexedDbOperationObserver,
    createPassThroughIndexedDbOperationObserver,
    type IndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { encodeStoredResourceEntry } from '@shared/queuebox/indexed-db-queue-box-entry-codec.ts';
import { toIndexedDbQueueStoreDefinition } from '@shared/queuebox/indexed-db-queue-box-store.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, NEVER_EXPIRE_TS, toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { describeQueueReservationRenewalContract, RENEWAL_OUTLIVE_TS, type RenewalQueue } from './queue-reservation-renewal-contract.ts';

/** Hours ahead of the wall clock, so a renewal stamped from any clock but the queue's own shows. */
function createStoreClock(): { readonly now: () => Temporal.Instant; passTime(milliseconds: number): void; } {
    let now = Temporal.Now.instant().add({ hours: 3 });
    return {
        now: () => now,
        passTime: (milliseconds) => {
            now = now.add({ milliseconds });
        }
    };
}

function toRenewalQueue(
    createQueue: (now: () => Temporal.Instant) => QueueBoxResourceEntryRepository
): () => Promise<RenewalQueue> {
    return async () => {
        const clock = createStoreClock();
        return {
            queue: createQueue(clock.now),
            readClock: async () => clock.now(),
            passTime: async (milliseconds) => clock.passTime(milliseconds),
            ageReservations: async (milliseconds) => clock.passTime(milliseconds)
        };
    };
}

function createIndexedDbQueue(now: () => Temporal.Instant, observer: IndexedDbOperationObserver): IndexedDbQueueBox {
    return new IndexedDbQueueBox({
        dbName: `queue-reservation-renewal-${crypto.randomUUID()}`,
        storeName: IndexedDbQueueBox.DEFAULT_STORE_NAME,
        now,
        observer
    });
}

describeQueueReservationRenewalContract('memory', toRenewalQueue((now) => new InMemoryQueueBox(new Map(), now)));

describeQueueReservationRenewalContract(
    'IndexedDB',
    toRenewalQueue((now) => createIndexedDbQueue(now, createPassThroughIndexedDbOperationObserver()))
);

it('an IndexedDB renewal of no reservations opens no operation', async () => {
    const observer = createCountingIndexedDbOperationObserver();
    const queue = createIndexedDbQueue(Temporal.Now.instant, observer);

    await queue.renewReservations([], RENEWAL_OUTLIVE_TS);

    expect(observer.getCounts().total).toBe(0);
});

it('an IndexedDB renewal of several reservations is one write operation', async () => {
    const observer = createCountingIndexedDbOperationObserver();
    const queue = createIndexedDbQueue(Temporal.Now.instant, observer);
    const entries = ['a', 'b', 'c'].map((resourceId) => createReservedEntry(resourceId));
    for (const entry of entries) {
        await queue.enqueue(entry);
    }
    const observed = await Promise.all(entries.map(async (entry) => (await queue.getItem(entry.key))!));
    observer.reset();

    const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

    expect({ renewed: renewed.size, counts: observer.getCounts().byKind }).toEqual({ renewed: 3, counts: { 'work-write': 1 } });
});

it('an IndexedDB renewal loses only the row another writer changed between its read and its write', async () => {
    const db = await openIndexedDbWithStores(
        `queue-reservation-renewal-${crypto.randomUUID()}`,
        [toIndexedDbQueueStoreDefinition(IndexedDbQueueBox.DEFAULT_STORE_NAME)]
    );
    onTestFinished(() => db.close());
    const queue = new IndexedDbQueueBox({
        connection: new IndexedDbConnection(async () => db),
        storeName: IndexedDbQueueBox.DEFAULT_STORE_NAME,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const swept = createReservedEntry('swept');
    const kept = createReservedEntry('kept');
    await writeRows(db, [swept, kept]);
    const observed = await Promise.all([swept, kept].map(async (entry) => (await queue.getItem(entry.key))!));
    let otherWriterRan = false;
    // Another writer's sweep is issued as the renewal opens its first write, so it commits after the renewal read.
    runBeforeFirstWrite(db, (open) => {
        writeSweptRow(open, swept);
        otherWriterRan = true;
    });

    const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

    expect({
        renewed: [...renewed.values()].map((entry) => entry.key.resourceId),
        sweptAttempts: (await queue.getItem(swept.key))?.dequeueAudit.attempts,
        otherWriterRan
    }).toEqual({ renewed: ['kept'], sweptAttempts: 2, otherWriterRan: true });
});

it('an IndexedDB renewal that falls back to row by row keeps the rows it renewed when another row then fails', async () => {
    const db = await openIndexedDbWithStores(
        `queue-reservation-renewal-${crypto.randomUUID()}`,
        [toIndexedDbQueueStoreDefinition(IndexedDbQueueBox.DEFAULT_STORE_NAME)]
    );
    onTestFinished(() => db.close());
    const queue = new IndexedDbQueueBox({
        connection: new IndexedDbConnection(async () => db),
        storeName: IndexedDbQueueBox.DEFAULT_STORE_NAME,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const kept = createReservedEntry('kept');
    const swept = createReservedEntry('swept');
    const broken = createReservedEntry('broken');
    await writeRows(db, [kept, swept, broken]);
    const observed = await Promise.all([kept, swept, broken].map(async (entry) => (await queue.getItem(entry.key))!));
    // The other writer's sweep conflicts the whole write; the row it also leaves undecodable then fails on its own.
    runBeforeFirstWrite(db, (open) => {
        writeSweptRow(open, swept);
        open(IndexedDbQueueBox.DEFAULT_STORE_NAME, 'readwrite')
            .objectStore(IndexedDbQueueBox.DEFAULT_STORE_NAME)
            .put({ keyString: toKeyAsString(broken.key), resource: 'malformed' });
    });

    const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

    expect([...renewed.values()].map((entry) => entry.key.resourceId)).toEqual(['kept']);
});

it('an IndexedDB renewal that falls back to row by row fails when no row is renewed and another row fails', async () => {
    const db = await openIndexedDbWithStores(
        `queue-reservation-renewal-${crypto.randomUUID()}`,
        [toIndexedDbQueueStoreDefinition(IndexedDbQueueBox.DEFAULT_STORE_NAME)]
    );
    onTestFinished(() => db.close());
    const queue = new IndexedDbQueueBox({
        connection: new IndexedDbConnection(async () => db),
        storeName: IndexedDbQueueBox.DEFAULT_STORE_NAME,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const swept = createReservedEntry('swept');
    const broken = createReservedEntry('broken');
    await writeRows(db, [swept, broken]);
    const observed = await Promise.all([swept, broken].map(async (entry) => (await queue.getItem(entry.key))!));
    runBeforeFirstWrite(db, (open) => {
        writeSweptRow(open, swept);
        open(IndexedDbQueueBox.DEFAULT_STORE_NAME, 'readwrite')
            .objectStore(IndexedDbQueueBox.DEFAULT_STORE_NAME)
            .put({ keyString: toKeyAsString(broken.key), resource: 'malformed' });
    });

    await expect(queue.renewReservations(observed, RENEWAL_OUTLIVE_TS)).rejects.toThrow('IndexedDB queue row fields are invalid');
});

/** Runs `beforeFirstWrite` once, as the next readwrite transaction on `db` is opened and before it is. */
function runBeforeFirstWrite(db: IDBDatabase, beforeFirstWrite: (open: IDBDatabase['transaction']) => void): void {
    const open: IDBDatabase['transaction'] = db.transaction.bind(db);
    db.transaction = (storeNames, mode, options) => {
        if (mode === 'readwrite') {
            db.transaction = open;
            beforeFirstWrite(open);
        }
        return open(storeNames, mode, options);
    };
}

async function writeRows(db: IDBDatabase, entries: readonly ResourceEntry[]): Promise<void> {
    const transaction = db.transaction(IndexedDbQueueBox.DEFAULT_STORE_NAME, 'readwrite');
    for (const entry of entries) {
        transaction.objectStore(IndexedDbQueueBox.DEFAULT_STORE_NAME).put(encodeStoredResourceEntry(entry, 0));
    }
    await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
    });
}

/** A timeout sweep's re-reservation of the row at its next revision, issued without waiting for it to commit. */
function writeSweptRow(open: IDBDatabase['transaction'], entry: ResourceEntry): void {
    const swept: ResourceEntry = {
        ...entry,
        dequeueAudit: { ...entry.dequeueAudit, startTs: Temporal.Now.instant(), attempts: entry.dequeueAudit.attempts + 1 }
    };
    open(IndexedDbQueueBox.DEFAULT_STORE_NAME, 'readwrite')
        .objectStore(IndexedDbQueueBox.DEFAULT_STORE_NAME)
        .put(encodeStoredResourceEntry(swept, 1));
}

it('a memory renewal renews a row whose expiry falls 1 ms after the bound it must outlive, and not one whose expiry is that bound', async () => {
    const clock = createStoreClock();
    const queue = new InMemoryQueueBox(new Map(), clock.now);
    const bound = clock.now().add(RENEWAL_OUTLIVE_TS);
    const entries = [
        createReservedEntry('expires-at-bound', bound),
        createReservedEntry('expires-after-bound', bound.add({ milliseconds: 1 }))
    ];
    for (const entry of entries) {
        await queue.enqueue(entry);
    }
    const observed = await Promise.all(entries.map(async (entry) => (await queue.getItem(entry.key))!));

    const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

    expect([...renewed.values()].map((entry) => entry.key.resourceId)).toEqual(['expires-after-bound']);
});

function createReservedEntry(resourceId: string, expiryTs: Temporal.Instant = NEVER_EXPIRE_TS): ResourceEntry {
    const createdAt = Temporal.Now.zonedDateTimeISO('UTC');
    return {
        key: { topicId: 'renewal.v1', resourceId, contextId: 'renewal-context' },
        typeId: 'renewal.v1',
        resource: resourceId,
        status: EntityStatus.RESERVED,
        audit: {
            date: createdAt.toPlainTime(),
            createdBy: 'renewal',
            createdTs: createdAt.toPlainDateTime(),
            expiryTs
        },
        dequeueAudit: { startTs: Temporal.Now.instant().subtract({ seconds: 1 }), attempts: 1 },
        db: undefined
    };
}
