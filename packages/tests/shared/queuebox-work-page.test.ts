import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { PSqlResourceInboxReservationRepository } from '@shared-server/queuebox/postgres/p-sql-resource-inbox-reservation-repository.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import {
    readIndexedDbRequest,
    readIndexedDbTransaction
} from '@shared/persistence/indexed-db-request.ts';
import {
    IndexedDbConnection,
    openIndexedDbWithStores
} from '@shared/persistence/open-indexed-db.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toIndexedDbQueueStoreDefinition } from '@shared/queuebox/indexed-db-queue-box-store.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '@shared/queuebox/queue-box-types.ts';
import {
    EntityStatus,
    NEVER_EXPIRE_TS,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';

import '../setup-browser-indexeddb.ts';
import { createPSqlAdmissionTestStorage } from '../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';

interface QueueWorkQueryPlan {
    readonly 'Node Type': string;
    readonly 'Actual Rows': number;
    readonly 'Actual Loops': number;
    readonly 'Rows Removed by Filter'?: number;
    readonly 'Rows Removed by Index Recheck'?: number;
    readonly Plans?: readonly QueueWorkQueryPlan[];
}

const FINISHED_ATTEMPT = {
    attempts: 1,
    startTs: Temporal.Instant.from('2026-01-01T12:00:01Z'),
    endTs: Temporal.Instant.from('2026-01-01T12:00:02Z')
};

const DUE_RETRY = { ...FINISHED_ATTEMPT, nextTs: Temporal.Instant.from('2026-01-01T12:00:03Z') };

it.each(['ascending', 'descending', 'shuffled'] as const)('drains memory work pages after %s insertion and unrelated status changes', async (order) => {
    const queue = new InMemoryQueueBox();
    const count = 4_096;
    const entries = Array.from({ length: count }, (_, index) => createEntry(String(index).padStart(4, '0')));
    for (let index = 0; index < count; index += 1) {
        const position = order === 'ascending' ? index : order === 'descending' ? count - 1 - index : (index * 37) % count;
        await queue.enqueue(entries[position]);
    }
    for (let index = 1; index < count; index += 2) {
        await queue.enqueue({ ...entries[index], status: EntityStatus.RETRY, dequeueAudit: DUE_RETRY });
    }
    const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 31, order: 'key', cursor: null } as const;
    let page = await queue.readWorkPage(request);
    const drained: string[] = [];
    while (page.entries.length > 0) {
        for (const entry of page.entries) {
            drained.push(entry.resource);
            await queue.removeItem(entry.key);
        }
        if (page.nextCursor === null) {
            break;
        }
        page = await queue.readWorkPage({ ...request, cursor: page.nextCursor });
    }

    expect(drained).toEqual(entries.filter((_, index) => index % 2 === 0).map((entry) => entry.resource));
    expect((await queue.readWorkPage(request)).entries).toEqual([]);
    expect((await queue.readWorkPage({ ...request, status: EntityStatus.RETRY })).entries.map((entry) => entry.resource))
        .toEqual(entries.filter((_, index) => index % 2 === 1).slice(0, 31).map((entry) => entry.resource));
});

describe.each(['memory', 'indexeddb', 'pglite'] as const)('%s QueueBox work pages', (storage) => {
    it('reads bounded independent observations before claiming eligible work', async () => {
        const queue = await createQueue(storage);
        const first = createEntry('first');
        const second = createEntry('second');
        const third = createEntry('third');
        for (
            const entry of [
                first,
                { ...createEntry('other-type'), typeId: 'another-work-type' },
                { ...createEntry('completed'), status: EntityStatus.COMPLETED, dequeueAudit: FINISHED_ATTEMPT },
                { ...createEntry('malformed-terminal'), status: EntityStatus.NON_RETRYABLE, dequeueAudit: FINISHED_ATTEMPT },
                second,
                third
            ]
        ) {
            await queue.enqueue(entry);
        }
        const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null } as const;

        const page = await queue.readWorkPage(request);

        expect(page.entries.map((entry) => entry.resource)).toEqual(['first', 'second']);
        expect(page.entries.map((entry) => entry.dequeueAudit.attempts)).toEqual([0, 0]);
        expect(page.nextCursor).not.toBeNull();
        expect(await queue.readWorkPage(request)).toEqual(page);
        const next = await queue.readWorkPage({ ...request, cursor: page.nextCursor });
        expect(next.entries.map((entry) => entry.resource)).toEqual(['third']);
        expect(next.nextCursor).toBeNull();

        const changed = await queue.replaceIfObserved(page.entries[0], { ...page.entries[0], resource: 'newer-value' });
        expect(changed).not.toBeNull();
        const claimed = await queue.reserveEntries({
            typeIds: new Set(['ordered-work']),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 2,
            observedEntries: page.entries
        });
        expect([...claimed.values()]).toMatchObject([{ key: second.key, dequeueAudit: { attempts: 1 } }]);
        expect(await queue.getItem(first.key)).toMatchObject({ resource: 'newer-value', dequeueAudit: { attempts: 0 } });
        expect(await queue.getItem(third.key)).toMatchObject({ status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
    });

    it('answers a batch of work-page requests exactly as the same requests read one at a time', async () => {
        const queue = await createQueue(storage);
        for (
            const entry of [
                createEntry('first'),
                createEntry('second'),
                createEntry('third'),
                { ...createEntry('other-type'), typeId: 'another-work-type' },
                { ...createEntry('retried'), status: EntityStatus.RETRY, dequeueAudit: DUE_RETRY }
            ]
        ) {
            await queue.enqueue(entry);
        }
        const requests = [
            { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null },
            { typeId: 'ordered-work', status: EntityStatus.RETRY, maxToRead: 2, order: 'key', cursor: null },
            { typeId: 'another-work-type', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null },
            { typeId: 'ordered-work', status: EntityStatus.RESERVED, maxToRead: 2, order: 'key', cursor: null }
        ] as const;

        const batched = await queue.readWorkPages(requests);

        const separate = [];
        for (const request of requests) {
            separate.push(await queue.readWorkPage(request));
        }
        expect(batched).toEqual(separate);
        expect(batched[0].nextCursor).not.toBeNull();
        expect(await queue.readWorkPages([{ ...requests[0], cursor: batched[0].nextCursor }]))
            .toEqual([await queue.readWorkPage({ ...requests[0], cursor: batched[0].nextCursor })]);
        expect(await queue.readWorkPages([])).toEqual([]);
    });

    it('reflects replacement, reservation and release without retaining work in an old status', async () => {
        const queue = await createQueue(storage);
        const entry = createEntry('transition');
        await queue.enqueue(entry);
        const pending = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null } as const;
        const retry = { ...entry, status: EntityStatus.RETRY, dequeueAudit: DUE_RETRY };
        await queue.enqueue(retry);
        expect((await queue.readWorkPage(pending)).entries).toEqual([]);
        const page = await queue.readWorkPage({ ...pending, status: EntityStatus.RETRY });
        expect(page.entries).toMatchObject([{ key: entry.key, status: EntityStatus.RETRY }]);
        const claimed = await queue.reserveEntries({
            typeIds: new Set(['ordered-work']),
            statusIds: new Set([EntityStatus.RETRY]),
            reservationInput: 1,
            observedEntries: page.entries
        });
        expect((await queue.readWorkPage({ ...pending, status: EntityStatus.RETRY })).entries).toEqual([]);
        expect((await queue.readWorkPage({ ...pending, status: EntityStatus.RESERVED })).entries)
            .toMatchObject([{ key: entry.key, dequeueAudit: { attempts: 2 } }]);
        await queue.releaseEntries([...claimed.values()].map((entry) => ({ entry, disposition: { status: EntityStatus.NON_RETRYABLE, delayMs: null } })));
        expect((await queue.readWorkPage({ ...pending, status: EntityStatus.RESERVED })).entries).toEqual([]);
        expect((await queue.readWorkPage({ ...pending, status: EntityStatus.NON_RETRYABLE })).entries)
            .toMatchObject([{ key: entry.key, dequeueAudit: { attempts: 2 } }]);
        await queue.removeItem(entry.key);
        expect((await queue.readWorkPage({ ...pending, status: EntityStatus.NON_RETRYABLE })).entries).toEqual([]);
    });

    it('keeps expiry reads observational and returns independently owned values', async () => {
        const queue = await createQueue(storage);
        const entry = createEntry('expired');
        await queue.enqueue({
            ...entry,
            audit: {
                ...entry.audit,
                date: Temporal.PlainTime.from('00:00:00'),
                createdTs: Temporal.PlainDateTime.from('2019-01-01T00:00:00'),
                expiryTs: Temporal.Instant.from('2020-01-01T00:00:00Z')
            }
        });
        const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null } as const;
        const observed = await queue.readWorkPage(request);
        expect(observed.entries).toMatchObject([{ resource: 'expired', status: EntityStatus.NEW }]);
        observed.entries[0].status = EntityStatus.NON_RETRYABLE;
        observed.entries[0].dequeueAudit = { attempts: 99 };
        expect((await queue.readWorkPage(request)).entries)
            .toMatchObject([{ resource: 'expired', status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } }]);
    });

    it('rejects invalid bounds and cursor reuse in another scope before changing work', async () => {
        const queue = await createQueue(storage);
        const entry = createEntry('unchanged');
        await queue.enqueue(entry);
        const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 1, order: 'key', cursor: null } as const;
        const observed = await queue.readWorkPage(request);
        for (const maxToRead of [0, -1, 257, Number.MAX_SAFE_INTEGER, Number.NaN]) {
            await expect(queue.readWorkPage({ ...request, maxToRead })).rejects.toBeInstanceOf(TypeError);
        }
        await expect(queue.readWorkPage({ ...request, typeId: 'other', cursor: observed.nextCursor }))
            .rejects.toBeInstanceOf(TypeError);
        await expect(queue.readWorkPage({ ...request, status: EntityStatus.RETRY, cursor: observed.nextCursor }))
            .rejects.toBeInstanceOf(TypeError);
        expect(await queue.readWorkPage(request)).toEqual(observed);
    });

    it('continues after the cursor row disappears and rediscovers new work on the next scan', async () => {
        const queue = await createQueue(storage);
        const first = createEntry('first');
        const second = createEntry('second');
        await queue.enqueue(first);
        await queue.enqueue(second);
        const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 1, order: 'key', cursor: null } as const;
        const page = await queue.readWorkPage(request);
        await queue.removeItem(first.key);
        const next = await queue.readWorkPage({ ...request, cursor: page.nextCursor });
        expect(next.entries).toMatchObject([{ key: second.key, dequeueAudit: { attempts: 0 } }]);
        expect((await queue.readWorkPage({ ...request, cursor: next.nextCursor })).entries).toEqual([]);

        const predecessor = createEntry('earlier');
        await queue.enqueue(predecessor);
        const restarted = await queue.readWorkPage({ ...request, maxToRead: 2 });
        expect(restarted.entries.map((entry) => entry.key)).toEqual(expect.arrayContaining([predecessor.key, second.key]));
        expect(restarted.entries.map((entry) => entry.dequeueAudit.attempts)).toEqual([0, 0]);
    });
});

describe.each(['memory', 'indexeddb', 'pglite'] as const)('%s QueueBox due pages read by cursor', (storage) => {
    const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 3, order: 'due', cursor: null } as const;

    it('pages a status in due order, each row once, whatever order its keys sort or its rows were written in', async () => {
        const queue = await createQueue(storage);
        // Due second by key: neither key order (a..g) nor write order (g..a) follows it.
        const dueSecondByKey = { a: 4, b: 1, c: 6, d: 0, e: 5, f: 2, g: 3 };
        for (const [resourceId, dueSecond] of Object.entries(dueSecondByKey).reverse()) {
            await queue.enqueue(createDueEntry(resourceId, dueSecond));
        }

        const pages = await readDuePages(queue, request);

        expect(pages.map((page) => page.entries.map((entry) => entry.resource))).toEqual([['d', 'b', 'f'], ['g', 'a', 'e'], ['c']]);
    });

    it('pages rows due at one instant in the store\'s own tie order, each row once', async () => {
        const queue = await createQueue(storage);
        const written = ['e', 'd', 'c', 'b', 'a'];
        for (const resourceId of written) {
            await queue.enqueue(createDueEntry(resourceId, 1));
        }

        const pages = await readDuePages(queue, { ...request, maxToRead: 2 });

        // Memory and PostgreSQL number their rows as they are written; IndexedDB keeps no such number and ties by key.
        expect(pages.flatMap((page) => page.entries.map((entry) => entry.resource)))
            .toEqual(storage === 'indexeddb' ? written.toSorted() : written);
    });

    it('pages rows with and without a next time, each row once', async () => {
        const queue = await createQueue(storage);
        for (const resourceId of ['a', 'b', 'c', 'd', 'e']) {
            await queue.enqueue(resourceId === 'b' || resourceId === 'd' ? createEntry(resourceId) : createDueEntry(resourceId, 1));
        }

        const pages = await readDuePages(queue, { ...request, maxToRead: 2 });

        expect(pages.flatMap((page) => page.entries.map((entry) => entry.resource)).toSorted()).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('pages reserved rows by reservation start, each row once', async () => {
        const queue = await createQueue(storage);
        const startSecondByKey = { a: 3, b: 0, c: 4, d: 1, e: 2 };
        for (const [resourceId, startSecond] of Object.entries(startSecondByKey)) {
            await queue.enqueue({
                ...createEntry(resourceId),
                status: EntityStatus.RESERVED,
                dequeueAudit: { attempts: 1, startTs: DUE_BASE.add({ seconds: startSecond }) }
            });
        }

        const pages = await readDuePages(queue, { ...request, status: EntityStatus.RESERVED, maxToRead: 2 });

        expect(pages.map((page) => page.entries.map((entry) => entry.resource))).toEqual([['b', 'd'], ['e', 'a'], ['c']]);
    });

    it('reads on after its cursor row is gone, reads a row written after the cursor, and leaves one written before it to the next scan', async () => {
        const queue = await createQueue(storage);
        for (const [resourceId, dueSecond] of [['a', 10], ['b', 20], ['c', 30], ['d', 40]] as const) {
            await queue.enqueue(createDueEntry(resourceId, dueSecond));
        }
        const first = await queue.readWorkPage({ ...request, maxToRead: 2 });
        // The cursor names a place in due order, not the row it was read at.
        await queue.removeItem(first.entries[1].key);
        await queue.enqueue(createDueEntry('behind-cursor', 15));
        await queue.enqueue(createDueEntry('ahead-of-cursor', 35));

        const rest = await readDuePages(queue, { ...request, maxToRead: 2, cursor: first.nextCursor });
        const rescanned = await readDuePages(queue, { ...request, maxToRead: 2 });

        expect({
            first: first.entries.map((entry) => entry.resource),
            rest: rest.flatMap((page) => page.entries.map((entry) => entry.resource)),
            rescanned: rescanned.flatMap((page) => page.entries.map((entry) => entry.resource))
        }).toEqual({
            first: ['a', 'b'],
            rest: ['c', 'ahead-of-cursor', 'd'],
            rescanned: ['a', 'behind-cursor', 'c', 'ahead-of-cursor', 'd']
        });
    });

    it('refuses a cursor of another order or another scope', async () => {
        const queue = await createQueue(storage);
        for (const resourceId of ['a', 'b']) {
            await queue.enqueue(createDueEntry(resourceId, 1));
        }
        const keyPage = await queue.readWorkPage({ ...request, order: 'key', maxToRead: 1 });
        const duePage = await queue.readWorkPage({ ...request, maxToRead: 1 });

        await expect(queue.readWorkPage({ ...request, cursor: keyPage.nextCursor })).rejects.toBeInstanceOf(TypeError);
        await expect(queue.readWorkPage({ ...request, status: EntityStatus.RETRY, cursor: duePage.nextCursor }))
            .rejects.toBeInstanceOf(TypeError);
    });
});

/** Every page from the request's cursor on, until one names no next cursor. */
async function readDuePages(
    queue: QueueBoxResourceEntryRepository,
    request: ResourceInboxWorkPage.Request
): Promise<ResourceInboxWorkPage[]> {
    const pages: ResourceInboxWorkPage[] = [];
    let cursor = request.cursor;
    do {
        const page = await queue.readWorkPage({ ...request, cursor });
        pages.push(page);
        cursor = page.nextCursor;
    }
    while (cursor !== null && pages.length < 64);
    // A full last page costs one final empty read to discover the end.
    return pages.at(-1)?.entries.length === 0 ? pages.slice(0, -1) : pages;
}

it('keeps IndexedDB page reads readonly and leaves corruption outside the requested page untouched', async () => {
    const { queue, db } = await createIndexedDbQueue();
    await queue.enqueue(createEntry('first'));
    await queue.enqueue(createEntry('second'));
    const corrupt = {
        keyString: 'ordered-work/third/test',
        typeId: 'ordered-work',
        status: EntityStatus.NEW,
        resource: 'malformed outer storage'
    };
    const write = db.transaction('entries', 'readwrite');
    await readIndexedDbTransaction(write, async () => await readIndexedDbRequest(write.objectStore('entries').put(corrupt)));
    const transactionModes = new Set<IDBTransactionMode>();
    const openTransaction = db.transaction.bind(db);
    const transactions = vi.spyOn(db, 'transaction').mockImplementation((...args) => {
        const transaction = openTransaction(...args);
        transactionModes.add(transaction.mode);
        return transaction;
    });
    const request = { typeId: 'ordered-work', status: EntityStatus.NEW, maxToRead: 2, order: 'key', cursor: null } as const;
    try {
        const page = await queue.readWorkPage(request);
        expect(page.entries.map((entry) => entry.resource)).toEqual(['first', 'second']);
        await expect(queue.readWorkPage({ ...request, cursor: page.nextCursor })).rejects.toBeInstanceOf(TypeError);
        expect(transactionModes).toEqual(new Set(['readonly']));
    }
    finally {
        transactions.mockRestore();
    }
    const read = db.transaction('entries', 'readonly');
    expect(await readIndexedDbTransaction(read, async () => await readIndexedDbRequest(read.objectStore('entries').get(corrupt.keyString))))
        .toEqual(corrupt);
});

it('bounds SQL rows visited across a large unrelated gap on both the first and subsequent work page', async () => {
    const { sql } = await createPSqlAdmissionTestStorage();
    await sql`
        insert into resource_inbox
            (ri_row_id, ri_resource_id, ri_topic_id, ri_resource, ri_type_id, ri_status,
             fk_ext_bank_id, system_date, created_by, created_ts, ri_attempts, expire_ts)
        select g, g::text, 'page-work', 'payload',
            case when g between 50001 and 50016 or g > 100000 then 'page-work' else 'unrelated' end,
            'NEW', 'page-test', date '2026-01-01', 'test',
            timestamp '2026-01-01 12:00:00.123456', 0, timestamp '2027-01-01 12:00:00'
        from generate_series(1, 110000) as g
    `;
    await sql`analyze resource_inbox`;
    const plans: QueueWorkQueryPlan[] = [];
    const explainedSql = new Proxy(sql, {
        apply: async (target, receiver, arguments_) => {
            const [strings, ...parameters] = arguments_;
            if (!Array.isArray(strings) || !('raw' in strings)) {
                throw new TypeError('Page query instrumentation requires a tagged SQL statement');
            }
            const chunks = ['explain (analyze, format json) ' + strings[0], ...strings.slice(1)];
            const query = Object.assign(chunks, { raw: chunks.slice() });
            const result: readonly { readonly 'QUERY PLAN': readonly { readonly Plan: QueueWorkQueryPlan; }[]; }[] = await Reflect.apply(target, receiver, [
                query,
                ...parameters
            ]);
            plans.push(result[0]['QUERY PLAN'][0].Plan);
            return await Reflect.apply(target, receiver, arguments_);
        }
    });
    const repository = new PSqlResourceInboxReservationRepository(explainedSql);
    const request = { typeId: 'page-work', status: EntityStatus.NEW, maxToRead: 16, order: 'key', cursor: null } as const;

    const first = await repository.readWorkPage(request);
    const next = await repository.readWorkPage({ ...request, cursor: first.nextCursor });

    expect(first.entries.map((entry) => entry.db?.id)).toEqual(Array.from({ length: 16 }, (_, index) => String(50001 + index)));
    expect(next.entries.map((entry) => entry.db?.id)).toEqual(Array.from({ length: 16 }, (_, index) => String(100001 + index)));
    expect(plans.map(computeVisitedQueueRows)).toEqual([16, 16]);
}, 15_000);

function computeVisitedQueueRows(plan: QueueWorkQueryPlan): number {
    const scanRows = ['Index Scan', 'Index Only Scan', 'Seq Scan', 'Bitmap Heap Scan'].includes(plan['Node Type'])
        ? (plan['Actual Rows'] + (plan['Rows Removed by Filter'] ?? 0) + (plan['Rows Removed by Index Recheck'] ?? 0)) *
            plan['Actual Loops']
        : 0;
    return scanRows + (plan.Plans ?? []).reduce((sum, child) => sum + computeVisitedQueueRows(child), 0);
}

async function createQueue(storage: 'memory' | 'indexeddb' | 'pglite'): Promise<QueueBoxResourceEntryRepository> {
    switch (storage) {
        case 'memory':
            return new InMemoryQueueBox();
        case 'indexeddb':
            return (await createIndexedDbQueue()).queue;
        case 'pglite': {
            const { sql } = await createPSqlAdmissionTestStorage();
            return new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
        }
    }
}

interface IndexedDbQueueFixture {
    readonly db: IDBDatabase;
    readonly queue: IndexedDbQueueBox;
}

async function createIndexedDbQueue(): Promise<IndexedDbQueueFixture> {
    const dbName = `queuebox-work-page-${crypto.randomUUID()}`;
    const connection = new IndexedDbConnection(() => openIndexedDbWithStores(dbName, [toIndexedDbQueueStoreDefinition('entries')]));
    const db = await connection.open();
    onTestFinished(async () => {
        db.close();
        await readIndexedDbRequest(indexedDB.deleteDatabase(dbName));
    });
    return { db, queue: new IndexedDbQueueBox({ connection, storeName: 'entries', observer: createPassThroughIndexedDbOperationObserver() }) };
}

const DUE_BASE = Temporal.Instant.from('2026-01-01T12:00:10Z');

/** A new row due `dueSecond` seconds after `DUE_BASE`, created with every other row of the file. */
function createDueEntry(resourceId: string, dueSecond: number): ResourceEntry {
    const entry = createEntry(resourceId);
    return { ...entry, dequeueAudit: { attempts: 0, nextTs: DUE_BASE.add({ seconds: dueSecond }) } };
}

function createEntry(resourceId: string): ResourceEntry {
    return {
        key: { topicId: 'ordered-work', resourceId, contextId: 'test' },
        typeId: 'ordered-work',
        resource: resourceId,
        status: EntityStatus.NEW,
        audit: {
            date: Temporal.PlainTime.from('12:00:00.123456'),
            createdBy: 'sender',
            createdTs: Temporal.PlainDateTime.from('2026-01-01T12:00:00.123456'),
            expiryTs: NEVER_EXPIRE_TS
        },
        dequeueAudit: { attempts: 0 },
        db: undefined
    };
}
