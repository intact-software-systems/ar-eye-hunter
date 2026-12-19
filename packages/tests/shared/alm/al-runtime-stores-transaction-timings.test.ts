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
    it('are recorded by the page\'s recorder, which the outbound pair carries, over both pairs of one database by pair', async () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 64, mainThreadDelay: undefined });
        const dbName = `al-runtime-transaction-timings-${crypto.randomUUID()}`;
        const outbound = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            decodePrepared: decodeOutboundTestPayload,
            transactionTimings: timings
        });
        const inbound = createDefaultIndexedDbALInboundRuntimeStores({ dbName, transactionTimings: timings });
        await toIndexedDbQueueBox(outbound.workQueue).getAllKeys();
        await toIndexedDbQueueBox(inbound.workQueue).getAllKeys();

        await toIndexedDbQueueBox(outbound.workQueue).getAllKeys();
        await toIndexedDbQueueBox(inbound.workQueue).getAllKeys();

        expect(outbound.transactionTimings).toBe(timings);
        // Each pair names itself as its transactions' owner: a label, never a key of its namespace.
        expect(timings.summarize({ startMs: 0, endMs: 0, clockNowMs: 0 }).scopes).toMatchObject([
            { owner: 'outbound', storeNames: ['alm-work'], mode: 'readonly', transactionCount: 2 },
            { owner: 'inbound', storeNames: ['alm-work'], mode: 'readonly', transactionCount: 2 }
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
