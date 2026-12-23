import type { Temporal } from '@js-temporal/polyfill';
import { onTestFinished } from 'vitest';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toIndexedDbQueueStoreDefinition } from '@shared/queuebox/indexed-db-queue-box-store.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';

import '../../../setup-browser-indexeddb.ts';

export type ALTestQueueStorage = 'memory' | 'indexeddb';

/** A new, empty work queue on the store named, stamping from `now`; an IndexedDB one closes when the case finishes. */
export async function createALWorkTestQueue(
    storage: ALTestQueueStorage,
    now: () => Temporal.Instant
): Promise<QueueBoxResourceEntryRepository> {
    if (storage === 'memory') {
        return new InMemoryQueueBox(undefined, now);
    }
    const connection = new IndexedDbConnection(() =>
        openIndexedDbWithStores(`al-work-test-queue-${crypto.randomUUID()}`, [toIndexedDbQueueStoreDefinition('entries')])
    );
    const db = await connection.open();
    onTestFinished(() => db.close());
    return new IndexedDbQueueBox({ connection, storeName: 'entries', now, observer: createPassThroughIndexedDbOperationObserver() });
}
