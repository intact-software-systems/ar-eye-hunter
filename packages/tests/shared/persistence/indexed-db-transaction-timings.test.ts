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

    fail(): void {
        this.dispatchEvent(new Event('error'));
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

/** A scope's window with nothing in it, so each case states only the fields its transactions set. */
function toEmptyScopeWindow(scope: IndexedDbTransactionTimings.Scope): IndexedDbTransactionTimings.ScopeWindow {
    return {
        ...scope,
        transactionCount: 0,
        answeredRequestCount: 0,
        waitDurationMs: 0,
        maxWaitDurationMs: 0,
        runDurationMs: 0,
        openAtStartCount: 0,
        openAtStartAgeDurationMs: 0,
        maxOpenAtStartAgeDurationMs: 0,
        openAtStartRunDurationMs: 0
    };
}

/** An interval read on the recorder's own clock. */
function toInterval(startMs: number, endMs: number): IndexedDbTransactionTimings.Interval {
    return { startMs, endMs, clockNowMs: endMs };
}

describe('IndexedDB transaction timings', () => {
    it('splits each transaction into its wait for a first answer and its run to its end, by owner, stores and mode', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16, mainThreadDelay: undefined });
        const { db } = createFakeDatabase();
        timings.observe(db, 'outbound');

        const commit = openFake(db, ['work', 'entries'], 'readwrite');
        nowMs = 1;
        const list = openFake(db, 'entries', 'readonly');
        nowMs = 5;
        commit.answer();
        nowMs = 6;
        commit.fail();
        nowMs = 12;
        commit.complete();
        nowMs = 20;

        expect(timings.summarize(toInterval(0, 20))).toEqual({
            truncated: false,
            scopes: [
                {
                    ...toEmptyScopeWindow({ owner: 'outbound', storeNames: ['entries', 'work'], mode: 'readwrite' }),
                    transactionCount: 1,
                    answeredRequestCount: 2,
                    waitDurationMs: 5,
                    maxWaitDurationMs: 5,
                    runDurationMs: 7
                },
                {
                    ...toEmptyScopeWindow({ owner: 'outbound', storeNames: ['entries'], mode: 'readonly' }),
                    transactionCount: 1,
                    waitDurationMs: 19,
                    maxWaitDurationMs: 19
                }
            ]
        });
        list.abort();
    });

    it('sums the waits of one scope and keeps the longest, and counts an aborted transaction\'s wait to its end', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16, mainThreadDelay: undefined });
        const { db } = createFakeDatabase();
        timings.observe(db, 'inbound');

        const first = openFake(db, 'entries', 'readonly');
        const second = openFake(db, 'entries', 'readonly');
        nowMs = 2;
        first.answer();
        nowMs = 3;
        first.complete();
        nowMs = 10;
        second.abort();

        expect(timings.summarize(toInterval(0, 10)).scopes).toEqual([{
            ...toEmptyScopeWindow({ owner: 'inbound', storeNames: ['entries'], mode: 'readonly' }),
            transactionCount: 2,
            answeredRequestCount: 1,
            waitDurationMs: 12,
            maxWaitDurationMs: 10,
            runDurationMs: 1
        }]);
    });

    it('states the transactions already open at the start by scope: their ages then and their run inside the window', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16, mainThreadDelay: undefined });
        const { db } = createFakeDatabase();
        timings.observe(db, 'inbound');
        const ended = openFake(db, 'work', 'readwrite');
        nowMs = 1;
        ended.complete();
        const old = openFake(db, 'entries', 'readonly');
        nowMs = 4;
        const young = openFake(db, 'entries', 'readonly');
        nowMs = 6;
        // The window runs from 6 to 9: `old` ends inside it, `young` outlives it.
        nowMs = 8;
        old.complete();
        nowMs = 12;

        expect(timings.summarize({ startMs: 6, endMs: 9, clockNowMs: 12 })).toEqual({
            truncated: false,
            scopes: [{
                ...toEmptyScopeWindow({ owner: 'inbound', storeNames: ['entries'], mode: 'readonly' }),
                openAtStartCount: 2,
                openAtStartAgeDurationMs: 5 + 2,
                maxOpenAtStartAgeDurationMs: 5,
                openAtStartRunDurationMs: 2 + 3
            }]
        });
        young.complete();
    });

    it('reads an interval on the caller\'s clock by its offset from the recorder\'s, and counts only what it created', () => {
        let nowMs = 100;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 16, mainThreadDelay: undefined });
        const { db } = createFakeDatabase();
        timings.observe(db, 'outbound');
        openFake(db, 'before', 'readonly').complete();
        nowMs = 110;
        openFake(db, 'inside', 'readonly').complete();
        nowMs = 120;
        openFake(db, 'after', 'readonly').complete();
        nowMs = 130;

        // The caller's clock reads 1_030 when the recorder's reads 130: its interval 1_005 to 1_015 is 105 to 115.
        const window = timings.summarize({ startMs: 1_005, endMs: 1_015, clockNowMs: 1_030 });

        expect(window.scopes.map((scope) => [scope.storeNames, scope.transactionCount])).toEqual([[['inside'], 1]]);
    });

    it('keeps the transactions of each owner of one database apart', () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16, mainThreadDelay: undefined });
        const inbound = createFakeDatabase();
        const outbound = createFakeDatabase();
        timings.observe(inbound.db, 'inbound');
        timings.observe(outbound.db, 'outbound');

        openFake(inbound.db, 'alm-work', 'readonly');
        openFake(outbound.db, 'alm-work', 'readonly');

        expect(timings.summarize(toInterval(0, 0)).scopes.map((scope) => [scope.owner, scope.transactionCount])).toEqual([
            ['inbound', 1],
            ['outbound', 1]
        ]);
    });

    it('keeps a bounded number of transactions and states that a window older than the oldest kept is truncated', () => {
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => nowMs, capacity: 2, mainThreadDelay: undefined });
        const { db } = createFakeDatabase();
        timings.observe(db, 'outbound');

        for (let index = 0; index < 6; index += 1) {
            nowMs = index;
            openFake(db, 'entries', 'readonly').complete();
        }
        nowMs = 10;
        openFake(db, 'entries', 'readonly').complete();

        const truncated = timings.summarize(toInterval(0, 10));
        expect(truncated.truncated).toBe(true);
        expect(truncated.scopes[0]!.transactionCount).toBeLessThanOrEqual(4);
        expect(timings.summarize(toInterval(10, 10))).toMatchObject({
            truncated: false,
            scopes: [{ transactionCount: 1 }]
        });
    });

    it('returns each transaction the database created, unchanged, and times a database observed twice once', () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16, mainThreadDelay: undefined });
        const { db, created } = createFakeDatabase();
        timings.observe(db, 'outbound');
        timings.observe(db, 'outbound');

        const transaction = db.transaction('entries', 'readwrite');

        expect(transaction).toBe(created[0]);
        expect(timings.summarize(toInterval(0, 0)).scopes).toMatchObject([{ transactionCount: 1 }]);
    });

    it('returns a transaction it cannot time to its caller, untimed', () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16, mainThreadDelay: undefined });
        const unreadable = new FakeTransaction('entries', 'readonly');
        Object.defineProperty(unreadable, 'objectStoreNames', {
            get: () => {
                throw new Error('objectStoreNames unreadable');
            }
        });
        const db = { transaction: () => unreadable };
        timings.observe(db, 'outbound');

        expect(db.transaction()).toBe(unreadable);
        expect(timings.summarize(toInterval(0, 0)).scopes).toEqual([]);
    });

    it('states the main thread\'s delay over the window on its own clock, beside the window\'s transactions', () => {
        const asked: (readonly [number, number])[] = [];
        const timings = new IndexedDbTransactionTimings({
            nowMs: () => 1_000,
            capacity: 16,
            mainThreadDelay: {
                summarizeDurationMs: (startMs, endMs) => {
                    asked.push([startMs, endMs]);
                    return 25;
                }
            }
        });

        // The caller's clock reads 5_000 where the recorder's reads 1_000.
        const window = timings.summarize({ startMs: 4_900, endMs: 4_950, clockNowMs: 5_000 });

        expect(window.mainThreadDelayDurationMs).toBe(25);
        expect(asked).toEqual([[900, 950]]);
        expect(
            new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16, mainThreadDelay: undefined })
                .summarize(toInterval(0, 0)).mainThreadDelayDurationMs
        ).toBeUndefined();
    });

    it('refuses a capacity that is not a positive integer', () => {
        expect(() => new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 0, mainThreadDelay: undefined })).toThrow('capacity');
    });
});

describe('an IndexedDB connection with transaction timings', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('wraps the transactions of the database it opens only when it is given an observation', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        const open = () => openIndexedDbWithStores('transaction-timings-hook', [{ name: 'entries', keyPath: 'id' }]);
        const unobserved = new IndexedDbConnection(open, undefined);
        const plain = await unobserved.open();

        // The database's own method creates every transaction: nothing wraps it, so nothing listens to one.
        expect(Object.hasOwn(plain, 'transaction')).toBe(false);
        await unobserved.close();

        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 16, mainThreadDelay: undefined });
        const observed = new IndexedDbConnection(open, { timings, owner: 'outbound' });
        const db = await observed.open();
        const transaction = db.transaction('entries', 'readonly');

        expect(Object.hasOwn(db, 'transaction')).toBe(true);
        expect(transaction).toBeInstanceOf(FakeIndexedDb.IDBTransaction);
        expect(timings.summarize(toInterval(0, 0)).scopes).toMatchObject([
            { owner: 'outbound', storeNames: ['entries'], transactionCount: 1 }
        ]);
        await observed.close();
    });

    it('times real transactions\' waits, requests and runs, and records no key or value they read or wrote', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        // Each reading advances the clock, so every wait and run spans at least one reading.
        let nowMs = 0;
        const timings = new IndexedDbTransactionTimings({ nowMs: () => (nowMs += 1), capacity: 16, mainThreadDelay: undefined });
        const connection = new IndexedDbConnection(
            () =>
                openIndexedDbWithStores('transaction-timings', [
                    { name: 'entries', keyPath: 'id' },
                    { name: 'work', keyPath: 'id' }
                ]),
            { timings, owner: 'outbound' }
        );
        const db = await connection.open();
        const startMs = nowMs;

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
        const window = timings.summarize({ startMs, endMs: nowMs, clockNowMs: nowMs });

        expect(stored).toEqual({ id: 'secret-key-2', value: 'secret-value' });
        expect(window).toMatchObject({
            truncated: false,
            scopes: [
                {
                    owner: 'outbound',
                    storeNames: ['entries', 'work'],
                    mode: 'readwrite',
                    transactionCount: 2,
                    answeredRequestCount: 4,
                    openAtStartCount: 0
                },
                {
                    owner: 'outbound',
                    storeNames: ['entries'],
                    mode: 'readonly',
                    transactionCount: 1,
                    answeredRequestCount: 1,
                    openAtStartCount: 0
                }
            ]
        });
        for (const scope of window.scopes) {
            expect(scope.waitDurationMs).toBeGreaterThan(0);
            expect(scope.runDurationMs).toBeGreaterThan(0);
        }
        expect(JSON.stringify(window)).not.toMatch(/secret/);
        await connection.close();
    });
});
