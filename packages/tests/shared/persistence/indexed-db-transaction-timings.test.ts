import * as FakeIndexedDb from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readIndexedDbRequest, readIndexedDbTransaction } from '@shared/persistence/indexed-db-request.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';

/** A transaction as an observed database hands it out: an event target over its stores, in one mode. */
class FakeTransaction extends EventTarget {
    readonly objectStoreNames: readonly string[];
    readonly mode: IDBTransactionMode;

    constructor(storeNames: string | readonly string[], mode: IDBTransactionMode) {
        super();
        this.objectStoreNames = typeof storeNames === 'string' ? [storeNames] : [...storeNames];
        this.mode = mode;
    }

    answer(): void {
        this.dispatchEvent(new Event('success'));
    }

    complete(): void {
        this.dispatchEvent(new Event('complete'));
    }

    abort(): void {
        this.dispatchEvent(new Event('abort'));
    }
}

interface FakeDatabase {
    readonly db: IndexedDbTransactionTimings.Database<FakeTransaction>;
    readonly created: FakeTransaction[];
}

function createFakeDatabase(): FakeDatabase {
    const created: FakeTransaction[] = [];
    const db = {
        transaction: (storeNames: string | string[], mode: IDBTransactionMode = 'readonly') => {
            const transaction = new FakeTransaction(storeNames, mode);
            created.push(transaction);
            return transaction;
        }
    };
    return { db, created };
}

function openFake(
    db: IndexedDbTransactionTimings.Database<FakeTransaction>,
    storeNames: string | string[],
    mode: IDBTransactionMode
): FakeTransaction {
    return db.transaction(storeNames, mode);
}

describe('IndexedDB transaction timings', () => {
    it('splits each transaction into its wait for a first answer and its run to its end, by its stores and mode', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16 });
        const { db } = createFakeDatabase();
        timings.observe(db);

        const mark = timings.mark();
        const commit = openFake(db, ['work', 'entries'], 'readwrite');
        nowMs = 1;
        const list = openFake(db, 'entries', 'readonly');
        nowMs = 5;
        commit.answer();
        nowMs = 6;
        commit.answer();
        nowMs = 12;
        commit.complete();
        nowMs = 20;

        expect(timings.summarize(mark)).toEqual({
            truncated: false,
            scopes: [
                {
                    storeNames: ['entries', 'work'],
                    mode: 'readwrite',
                    transactionCount: 1,
                    waitDurationMs: 5,
                    maxWaitDurationMs: 5,
                    runDurationMs: 7,
                    openAtStartCount: 0
                },
                {
                    storeNames: ['entries'],
                    mode: 'readonly',
                    transactionCount: 1,
                    waitDurationMs: 19,
                    maxWaitDurationMs: 19,
                    runDurationMs: 0,
                    openAtStartCount: 0
                }
            ]
        });
        list.abort();
    });

    it('sums the waits of one scope and keeps the longest, and counts an aborted transaction\'s wait to its end', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16 });
        const { db } = createFakeDatabase();
        timings.observe(db);

        const mark = timings.mark();
        const first = openFake(db, 'entries', 'readonly');
        const second = openFake(db, 'entries', 'readonly');
        nowMs = 2;
        first.answer();
        nowMs = 3;
        first.complete();
        nowMs = 10;
        second.abort();

        expect(timings.summarize(mark).scopes).toEqual([{
            storeNames: ['entries'],
            mode: 'readonly',
            transactionCount: 2,
            waitDurationMs: 12,
            maxWaitDurationMs: 10,
            runDurationMs: 1,
            openAtStartCount: 0
        }]);
    });

    it('counts the transactions already open at the mark by scope, and none that ended before it', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16 });
        const { db } = createFakeDatabase();
        timings.observe(db);
        const ended = openFake(db, 'work', 'readwrite');
        ended.complete();
        const held = openFake(db, 'entries', 'readonly');
        openFake(db, 'entries', 'readonly');

        const mark = timings.mark();
        nowMs = 4;
        held.complete();

        expect(timings.summarize(mark)).toEqual({
            truncated: false,
            scopes: [{
                storeNames: ['entries'],
                mode: 'readonly',
                transactionCount: 0,
                waitDurationMs: 0,
                maxWaitDurationMs: 0,
                runDurationMs: 0,
                openAtStartCount: 2
            }]
        });
    });

    it('keeps a bounded number of transactions and states that a window older than the oldest kept is truncated', () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 2 });
        const { db } = createFakeDatabase();
        timings.observe(db);

        const early = timings.mark();
        for (let index = 0; index < 6; index += 1) {
            openFake(db, 'entries', 'readonly').complete();
        }
        const late = timings.mark();
        openFake(db, 'entries', 'readonly').complete();

        const truncated = timings.summarize(early);
        expect(truncated.truncated).toBe(true);
        expect(truncated.scopes[0]!.transactionCount).toBeLessThanOrEqual(4);
        expect(timings.summarize(late)).toMatchObject({ truncated: false, scopes: [{ transactionCount: 1 }] });
    });

    it('returns each transaction the database created, unchanged, and times a database observed twice once', () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16 });
        const { db, created } = createFakeDatabase();
        timings.observe(db);
        timings.observe(db);

        const mark = timings.mark();
        const transaction = db.transaction('entries', 'readwrite');

        expect(transaction).toBe(created[0]);
        expect(timings.summarize(mark).scopes).toMatchObject([{ transactionCount: 1 }]);
    });

    it('refuses a capacity that is not a positive integer', () => {
        expect(() => new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 0 })).toThrow('capacity');
    });
});

describe('an IndexedDB connection with transaction timings', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('wraps the transactions of the database it opens only when it is given a recorder', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        const open = () => openIndexedDbWithStores('transaction-timings-hook', [{ name: 'entries', keyPath: 'id' }]);
        const unobserved = new IndexedDbConnection(open, undefined);
        const plain = await unobserved.open();

        // The database's own method creates every transaction: nothing wraps it, so nothing listens to one.
        expect(Object.hasOwn(plain, 'transaction')).toBe(false);
        await unobserved.close();

        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16 });
        const observed = new IndexedDbConnection(open, timings);
        const db = await observed.open();
        const mark = timings.mark();
        const transaction = db.transaction('entries', 'readonly');

        expect(Object.hasOwn(db, 'transaction')).toBe(true);
        expect(transaction).toBeInstanceOf(FakeIndexedDb.IDBTransaction);
        expect(timings.summarize(mark).scopes).toMatchObject([{ storeNames: ['entries'], transactionCount: 1 }]);
        await observed.close();
    });

    it('times real transactions by their stores and mode, and records no key or value they read or wrote', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        const timings = new IndexedDbTransactionTimings({ nowMs: () => performance.now(), capacity: 16 });
        const connection = new IndexedDbConnection(
            () =>
                openIndexedDbWithStores('transaction-timings', [
                    { name: 'entries', keyPath: 'id' },
                    { name: 'work', keyPath: 'id' }
                ]),
            timings
        );
        const db = await connection.open();
        const mark = timings.mark();

        const writes = [1, 2].map((index) => {
            const transaction = db.transaction(['entries', 'work'], 'readwrite');
            return readIndexedDbTransaction(transaction, async () => {
                transaction.objectStore('entries').put({ id: `secret-key-${index}`, value: 'secret-value' });
                transaction.objectStore('work').put({ id: `secret-work-${index}` });
            });
        });
        await Promise.all(writes);
        const read = db.transaction('entries', 'readonly');
        const stored = await readIndexedDbTransaction(
            read,
            async () => await readIndexedDbRequest(read.objectStore('entries').get('secret-key-2'))
        );
        const window = timings.summarize(mark);

        expect(stored).toEqual({ id: 'secret-key-2', value: 'secret-value' });
        expect(window).toMatchObject({
            truncated: false,
            scopes: [
                { storeNames: ['entries', 'work'], mode: 'readwrite', transactionCount: 2, openAtStartCount: 0 },
                { storeNames: ['entries'], mode: 'readonly', transactionCount: 1, openAtStartCount: 0 }
            ]
        });
        for (const scope of window.scopes) {
            expect(scope.waitDurationMs).toBeGreaterThanOrEqual(0);
            expect(scope.runDurationMs).toBeGreaterThanOrEqual(0);
        }
        expect(JSON.stringify(window)).not.toMatch(/secret/);
        await connection.close();
    });
});
