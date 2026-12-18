import 'fake-indexeddb/auto';

import { Temporal } from '@js-temporal/polyfill';
import { expect, it } from 'vitest';

import {
    createCountingIndexedDbOperationObserver,
    createPassThroughIndexedDbOperationObserver,
    type IndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { describeQueueReservationRenewalContract, type RenewalQueue } from './queue-reservation-renewal-contract.ts';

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
            passTime: async (milliseconds) => clock.passTime(milliseconds)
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

    await queue.renewReservations([]);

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

    const renewed = await queue.renewReservations(observed);

    expect({ renewed: renewed.size, counts: observer.getCounts().byKind }).toEqual({ renewed: 3, counts: { 'work-write': 1 } });
});

function createReservedEntry(resourceId: string): ResourceEntry {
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
            expiryTs: NEVER_EXPIRE_TS
        },
        dequeueAudit: { startTs: Temporal.Now.instant().subtract({ seconds: 1 }), attempts: 1 },
        db: undefined
    };
}
