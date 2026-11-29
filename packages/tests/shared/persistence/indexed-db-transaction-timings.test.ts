// @vitest-environment happy-dom

import 'fake-indexeddb/auto';

import { indexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import { describe, expect, it } from 'vitest';

async function openDatabase(name: string): Promise<IDBDatabase> {
    return await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.result.createObjectStore('entries', { keyPath: 'key' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function settle(transaction: IDBTransaction): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
    });
}

describe('IndexedDB transaction timings (measurement build)', () => {
    it('counts each lane\'s transactions and their answered requests in a window', async () => {
        const outbound = await openDatabase(`timings-outbound-${crypto.randomUUID()}`);
        const inbound = await openDatabase(`timings-inbound-${crypto.randomUUID()}`);
        indexedDbTransactionTimings.observe(outbound, 'outbound');
        indexedDbTransactionTimings.observe(inbound, 'inbound');
        // A database observed again keeps the lane it was first observed under.
        indexedDbTransactionTimings.observe(outbound, 'other');
        const mark = indexedDbTransactionTimings.mark();

        const write = outbound.transaction('entries', 'readwrite');
        write.objectStore('entries').put({ key: 'a', value: 1 });
        write.objectStore('entries').put({ key: 'b', value: 2 });
        const read = inbound.transaction('entries', 'readonly');
        read.objectStore('entries').get('a');
        await Promise.all([settle(write), settle(read)]);

        const window = indexedDbTransactionTimings.summarize(mark);
        expect(window.outbound).toMatchObject({ txCount: 1, readwriteTxCount: 1, requestCount: 2 });
        expect(window.inbound).toMatchObject({ txCount: 1, readwriteTxCount: 0, requestCount: 1 });
        expect(window.other.txCount).toBe(0);
        expect(window.truncated).toBe(false);
        outbound.close();
        inbound.close();
    });
});
