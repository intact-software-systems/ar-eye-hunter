import { describe, expect, it } from 'vitest';

import {
    createDefaultIndexedDbALInboundRuntimeStores,
    createDefaultIndexedDbALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';

import '../../setup-browser-indexeddb.ts';
import { decodeOutboundTestPayload } from './outbound-test-payload.ts';

function toIndexedDbQueueBox(workQueue: QueueBoxResourceEntryRepository): IndexedDbQueueBox {
    if (!(workQueue instanceof IndexedDbQueueBox)) {
        throw new Error('Expected an IndexedDB work queue');
    }
    return workQueue;
}

describe('the IndexedDB transactions of an AL store pair', () => {
    it('are recorded by the page\'s recorder, which the outbound pair carries, over both pairs of one database', async () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 64 });
        const dbName = `al-runtime-transaction-timings-${crypto.randomUUID()}`;
        const outbound = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            decodePrepared: decodeOutboundTestPayload,
            transactionTimings: timings
        });
        const inbound = createDefaultIndexedDbALInboundRuntimeStores({ dbName, transactionTimings: timings });
        await toIndexedDbQueueBox(outbound.workQueue).getAllKeys();
        await toIndexedDbQueueBox(inbound.workQueue).getAllKeys();

        const mark = timings.mark();
        await toIndexedDbQueueBox(outbound.workQueue).getAllKeys();
        await toIndexedDbQueueBox(inbound.workQueue).getAllKeys();

        expect(outbound.transactionTimings).toBe(timings);
        expect(timings.summarize(mark).scopes).toMatchObject([
            { storeNames: ['alm-work'], mode: 'readonly', transactionCount: 2 }
        ]);
    });

    it('carry no recorder when the page records none', () => {
        const outbound = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName: `al-runtime-no-transaction-timings-${crypto.randomUUID()}`,
            decodePrepared: decodeOutboundTestPayload,
            transactionTimings: undefined
        });

        expect(outbound.transactionTimings).toBeUndefined();
    });
});
