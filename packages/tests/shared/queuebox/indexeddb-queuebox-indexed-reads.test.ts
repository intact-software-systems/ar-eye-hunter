// @vitest-environment happy-dom

import 'fake-indexeddb/auto';

import { Temporal } from '@js-temporal/polyfill';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import {
    encodeStoredResourceEntry,
    type StoredResourceEntry
} from '@shared/queuebox/indexed-db-queue-box-entry-codec.ts';
import * as indexedDbQueueBoxStoreModule from '@shared/queuebox/indexed-db-queue-box-store.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import {
    EntityStatus,
    NEVER_EXPIRE_TS,
    ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { toDueIds, toResourceIds } from './queue-due-order-contract.ts';
import {
    createDueEntry,
    describeQueueDueOrderExpiredReadBoundCases,
    describeQueueDueOrderInjectedClockAndSpentAttemptCases,
    describeQueueDueOrderStoreCases,
    describeQueueReservedDueOrderCases,
    DUE_CREATED_AT,
    DUE_NOW,
    DUE_TYPE_ID
} from './queue-due-order-store-cases.ts';

const SEEDED_TYPES = ['seeded.type-a.v1', 'seeded.type-b.v1', 'seeded.type-c.v1'];
const SEEDED_STATUSES = [
    EntityStatus.NEW,
    EntityStatus.RETRY,
    EntityStatus.RESERVED,
    EntityStatus.FAILED,
    EntityStatus.COMPLETED
] as const;
const SEEDED_ENTRIES_PER_TYPE = 100;
// The sweep's own page size and per-run page budget; both are internal to the store module.
const CLEANUP_SWEEP_PAGE_SIZE = 256;
const CLEANUP_MAX_PAGES_PER_RUN = 8;

afterEach(() => {
    vi.restoreAllMocks();
});

describe('IndexedDbQueueBox indexed reads', () => {
    it('reserveEntries for one type never returns another type and stays within the requested bound', async () => {
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-reserve-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await seedMixedTypeAndStatusEntries(queue);
        const maxToReserve = 5;

        const getAllSpy = vi.spyOn(IDBIndex.prototype, 'getAll');
        const storeGetAllSpy = vi.spyOn(IDBObjectStore.prototype, 'getAll');
        const reserved = await queue.reserveEntries({
            typeIds: new Set([SEEDED_TYPES[0]]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: maxToReserve
        });

        expect(reserved.size).toBe(maxToReserve);
        for (const entry of reserved.values()) {
            expect(entry.typeId).toBe(SEEDED_TYPES[0]);
        }
        expect(getAllSpy.mock.calls.length).toBeGreaterThan(0);
        for (const call of getAllSpy.mock.calls) {
            expect(call[1]).toBeLessThanOrEqual(maxToReserve);
        }
        // Any whole-store read would bypass the index range entirely.
        expect(storeGetAllSpy).not.toHaveBeenCalled();
    });

    it('reads every claimed type and status of one reservation from one readonly transaction', async () => {
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-one-tx-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await seedMixedTypeAndStatusEntries(queue);
        // The shape a WS outbound owner claims: its own work type plus the foreign outbox type.
        const typeIds = new Set([SEEDED_TYPES[0], SEEDED_TYPES[1]]);

        const readonlyTransactions = countReadonlyTransactions();
        const reserved = await queue.reserveEntries({
            typeIds,
            statusIds: new Set([EntityStatus.NEW, EntityStatus.RETRY]),
            reservationInput: { maxToReserve: 4, maxAttempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts }
        });
        await queue.reserveTimeoutEntries({
            typeIds,
            reservationInput: { maxToReserve: 4, maxAttempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts },
            timeSinceStartTs: Temporal.Duration.from({ seconds: 30 })
        });

        expect(reserved.size).toBe(4);
        // Two: the reserve calls are awaited separately, so neither can join the other's
        // transaction, and the readwrite one each opens to commit is not counted here.
        expect(readonlyTransactions.count()).toBeLessThanOrEqual(2);
    });

    it('cleanupAsync removes only expired rows and completed rows past retention', async () => {
        const now = Temporal.Now.instant();
        const sweptTypeId = 'cleanup.swept.v1';
        const retainedTypeId = 'cleanup.retained.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-cleanup-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver(),
            completedRetention: { typeIds: [retainedTypeId], topicIds: [] }
        });

        const expiredActive = createEntry(sweptTypeId, 'expired-active', {
            expiryTs: now.subtract({ seconds: 1 })
        });
        // Both expired and completed-and-unretained: proves cleanup does not double-delete it.
        const expiredCompleted = createEntry(sweptTypeId, 'expired-completed', {
            status: EntityStatus.COMPLETED,
            endTs: now.subtract({ minutes: 10 }),
            expiryTs: now.subtract({ seconds: 1 })
        });
        const completedNotRetained = createEntry(sweptTypeId, 'completed-not-retained', {
            status: EntityStatus.COMPLETED,
            endTs: now.subtract({ minutes: 10 })
        });
        const completedRetained = createEntry(retainedTypeId, 'completed-retained', {
            status: EntityStatus.COMPLETED,
            endTs: now.subtract({ minutes: 10 })
        });
        const activeNew = createEntry(sweptTypeId, 'active-new');
        const activeRetry = createEntry(sweptTypeId, 'active-retry', { status: EntityStatus.RETRY });

        for (
            const entry of [
                expiredActive,
                expiredCompleted,
                completedNotRetained,
                completedRetained,
                activeNew,
                activeRetry
            ]
        ) {
            await queue.enqueue(entry);
        }

        await expect(queue.cleanupAsync()).resolves.toMatchObject({ saturated: false });

        expect(await queue.getItem(expiredActive.key)).toBeUndefined();
        expect(await queue.getItem(expiredCompleted.key)).toBeUndefined();
        expect(await queue.getItem(completedNotRetained.key)).toBeUndefined();
        expect((await queue.getItem(completedRetained.key))?.status).toBe(EntityStatus.COMPLETED);
        expect((await queue.getItem(activeNew.key))?.status).toBe(EntityStatus.NEW);
        expect((await queue.getItem(activeRetry.key))?.status).toBe(EntityStatus.RETRY);
    });

    it('deletes a row that is both expired and terminal without rejecting the write', async () => {
        const now = Temporal.Now.instant();
        const typeId = 'cleanup.duplicate.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-duplicate-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const expiredCompleted = createEntry(typeId, 'expired-completed', {
            status: EntityStatus.COMPLETED,
            endTs: now.subtract({ minutes: 10 }),
            expiryTs: now.subtract({ seconds: 1 })
        });
        await queue.enqueue(expiredCompleted);

        // The row is on both sweep lists; a second mutation for its key would reject the write.
        await expect(queue.cleanupAsync()).resolves.toMatchObject({ saturated: false });

        expect(await queue.getItem(expiredCompleted.key)).toBeUndefined();
    });

    it('pages past retained terminal rows so an unretained row still reaches the deletion budget', async () => {
        const now = Temporal.Now.instant();
        const retainedTopicId = 'retention.retained.v1';
        const sweptTypeId = 'retention.swept.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-starvation-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver(),
            completedRetention: { typeIds: [], topicIds: [retainedTopicId] }
        });
        const retained = createCompletedEntries(retainedTopicId, 300, {});
        const swept = createCompletedEntries(sweptTypeId, 10, {
            endTs: now.subtract({ minutes: 10 })
        });
        for (const entry of [...retained, ...swept]) {
            await queue.enqueue(entry);
        }

        await expect(queue.cleanupAsync()).resolves.toMatchObject({ saturated: false });

        const survivingKeys = await queue.getAllKeys();
        expect(survivingKeys).toHaveLength(retained.length);
        expect(survivingKeys.every((key) => key.topicId === retainedTopicId)).toBe(true);
    });

    it('bounds one cleanup run by its page budget', async () => {
        const now = Temporal.Now.instant();
        const retainedTopicId = 'page-budget.retained.v1';
        const sweptTypeId = 'page-budget.swept.v1';
        const storeName = IndexedDbQueueBox.DEFAULT_STORE_NAME;
        const connection = new IndexedDbConnection(async () =>
            await openIndexedDbWithStores(
                `indexeddb-indexed-reads-page-budget-${crypto.randomUUID()}`,
                [indexedDbQueueBoxStoreModule.toIndexedDbQueueStoreDefinition(storeName)]
            )
        );
        const queue = new IndexedDbQueueBox({
            connection,
            storeName,
            observer: createPassThroughIndexedDbOperationObserver(),
            completedRetention: { typeIds: [], topicIds: [retainedTopicId] }
        });
        // One row past the pages a single run may read, so only a ninth page would reach the sweepable row.
        const retained = createCompletedEntries(
            retainedTopicId,
            CLEANUP_SWEEP_PAGE_SIZE * CLEANUP_MAX_PAGES_PER_RUN + 1,
            {}
        );
        const swept = createCompletedEntries(sweptTypeId, 1, { endTs: now.subtract({ minutes: 10 }) });
        await writeRawQueueEntries(
            await connection.open(),
            storeName,
            [...retained, ...swept].map((entry) => encodeStoredResourceEntry(entry, 0))
        );

        const getAllSpy = vi.spyOn(IDBIndex.prototype, 'getAll');
        // A run that exhausts its page budget without deleting is not saturated: re-running it would
        // page from the same start and make no progress, so the bound is the sweep's own, not a loop's.
        await expect(queue.cleanupAsync()).resolves.toEqual({ deleted: 0, saturated: false });

        expect(await queue.getItem(swept[0].key)).toBeDefined();
        expect(getAllSpy.mock.calls.length).toBeLessThanOrEqual(CLEANUP_MAX_PAGES_PER_RUN + 1);
    });

    it('reserves a timed-out row that sorts after a live reservation', async () => {
        const now = Temporal.Now.instant();
        const typeId = 'timeout.lookahead.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-timeout-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const live = createEntry(typeId, 'a-live', {
            status: EntityStatus.RESERVED,
            startTs: now,
            attempts: 1
        });
        const timedOut = createEntry(typeId, 'z-timed-out', {
            status: EntityStatus.RESERVED,
            startTs: now.subtract({ seconds: 30 }),
            attempts: 1
        });
        await queue.enqueue(live);
        await queue.enqueue(timedOut);

        const reclaimed = await queue.reserveTimeoutEntries({
            typeIds: new Set([typeId]),
            reservationInput: 1,
            timeSinceStartTs: Temporal.Duration.from({ seconds: 1 })
        });

        expect(reclaimed.size).toBe(1);
        expect(firstValue(reclaimed).key.resourceId).toBe('z-timed-out');
    });

    it('reserves a timed-out row that sorts after 65 live reservations', async () => {
        // Pins a lapsed lease the sweep never reached: it read 64 reserved rows of the type in key order and asked only
        // those whether they had timed out, so a lease that ended behind 64 live ones waited until rows ahead of it
        // settled. 65 live rows put the lapsed one past that read.
        const now = Temporal.Now.instant();
        const typeId = 'timeout.behind-live.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-timeout-behind-live-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await enqueueLiveReservations(queue, typeId, { count: 65, startTs: now });
        await queue.enqueue(createEntry(typeId, 'z-timed-out', {
            status: EntityStatus.RESERVED,
            startTs: now.subtract({ seconds: 30 }),
            attempts: 1
        }));

        const reclaimed = await queue.reserveTimeoutEntries({
            typeIds: new Set([typeId]),
            reservationInput: 1,
            timeSinceStartTs: Temporal.Duration.from({ seconds: 10 })
        });

        expect(toResourceIds([...reclaimed.values()])).toEqual(['z-timed-out']);
    });

    it('finalizes a stale spent reservation that sorts after 65 live reservations', async () => {
        // The finalization sweep made the same 64-row read, so a spent reservation behind 64 live ones was never ended.
        const now = Temporal.Now.instant();
        const typeId = 'finalization.behind-live.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-finalization-behind-live-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await enqueueLiveReservations(queue, typeId, { count: 65, startTs: now });
        await queue.enqueue(createEntry(typeId, 'z-spent', {
            status: EntityStatus.RESERVED,
            startTs: now.subtract({ seconds: 30 }),
            attempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts
        }));

        const finalized = await queue.reserveRetryExhaustionFinalizations(new Set([typeId]), {
            maxAttempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts,
            maxToReserve: 1,
            staleAfterMs: 10_000
        });

        expect(toResourceIds([...finalized.values()].map((selection) => selection.entry))).toEqual(['z-spent']);
    });

    it('reads each lease sweep of a type holding fewer than 64 reservations in one index read', async () => {
        // The common case keeps the read the sweeps made before they paged: one page of 64 rows, not one page per row
        // the sweep may take. Ten live reservations sit ahead of the one row each sweep takes.
        const now = Temporal.Now.instant();
        const typeId = 'sweep.one-read.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-sweep-one-read-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await enqueueLiveReservations(queue, typeId, { count: 10, startTs: now });
        for (const [resourceId, attempts] of [['z-timed-out', 1], ['z-spent', DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts]] as const) {
            await queue.enqueue(createEntry(typeId, resourceId, {
                status: EntityStatus.RESERVED,
                startTs: now.subtract({ seconds: 30 }),
                attempts
            }));
        }
        const getAllSpy = vi.spyOn(IDBIndex.prototype, 'getAll');

        const reclaimed = await queue.reserveTimeoutEntries({
            typeIds: new Set([typeId]),
            reservationInput: 4,
            timeSinceStartTs: Temporal.Duration.from({ seconds: 10 })
        });
        const timeoutReads = getAllSpy.mock.calls.map(([, count]) => count);
        getAllSpy.mockClear();
        const finalized = await queue.reserveRetryExhaustionFinalizations(new Set([typeId]), {
            maxAttempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts,
            maxToReserve: 4,
            staleAfterMs: 10_000
        });
        const finalizationReads = getAllSpy.mock.calls.map(([, count]) => count);

        expect(toResourceIds([...reclaimed.values()])).toEqual(['z-timed-out']);
        expect(toResourceIds([...finalized.values()].map((selection) => selection.entry))).toEqual(['z-spent']);
        expect({ timeoutReads, finalizationReads }).toEqual({ timeoutReads: [64], finalizationReads: [64] });
    });

    it('isAnyEntryToLock returns true when one RETRY row is due and false when none is', async () => {
        const typeId = 'probe.type.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-probe-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const now = Temporal.Now.instant();
        const dueRetry = createEntry(typeId, 'due-retry', {
            status: EntityStatus.RETRY,
            attempts: 1,
            nextTs: now.subtract({ seconds: 5 })
        });
        await queue.enqueue(dueRetry);

        await expect(
            queue.isAnyEntryToLock(new Set([typeId]), createWorkAdvertisementOptions())
        ).resolves.toBe(true);

        const reserved = await queue.reserveEntries({
            typeIds: new Set([typeId]),
            statusIds: new Set([EntityStatus.RETRY]),
            reservationInput: 1
        });
        await queue.releaseEntries([{ entry: firstValue(reserved), disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);

        await expect(
            queue.isAnyEntryToLock(new Set([typeId]), createWorkAdvertisementOptions())
        ).resolves.toBe(false);
    });

    it('isAnyEntryToLock returns false for a RETRY row that is not yet due', async () => {
        const typeId = 'probe.not-due.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-not-due-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await queue.enqueue(createEntry(typeId, 'pending-retry', {
            status: EntityStatus.RETRY,
            attempts: 1,
            nextTs: Temporal.Now.instant().add({ minutes: 5 })
        }));

        await expect(
            queue.isAnyEntryToLock(new Set([typeId]), createWorkAdvertisementOptions())
        ).resolves.toBe(false);
    });

    it('readWorkAdvertisement names the lanes holding a claimable row and isAnyEntryToLock folds them', async () => {
        const typeId = 'probe.lanes.v1';
        const queue = new IndexedDbQueueBox({
            dbName: `indexeddb-indexed-reads-lanes-${crypto.randomUUID()}`,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const now = Temporal.Now.instant();
        const nothingAdvertised = { FINALIZATION: false, NEW: false, RETRY: false, FAIRNESS: false, TIMEOUT: false };

        expect(await queue.readWorkAdvertisement(new Set([typeId]), createWorkAdvertisementOptions())).toEqual(nothingAdvertised);
        await queue.enqueue(createEntry(typeId, 'due-retry', { status: EntityStatus.RETRY, attempts: 1, nextTs: now.subtract({ seconds: 5 }) }));
        expect(await queue.readWorkAdvertisement(new Set([typeId]), createWorkAdvertisementOptions()))
            .toEqual({ ...nothingAdvertised, RETRY: true });
        await queue.enqueue(createEntry(typeId, 'overdue-retry', { status: EntityStatus.RETRY, attempts: 1, nextTs: now.subtract({ seconds: 31 }) }));
        await queue.enqueue(createEntry(typeId, 'abandoned', { status: EntityStatus.RESERVED, attempts: 1, startTs: now.subtract({ minutes: 6 }) }));
        const options = createWorkAdvertisementOptions();
        expect(await queue.readWorkAdvertisement(new Set([typeId]), options))
            .toEqual({ ...nothingAdvertised, RETRY: true, FAIRNESS: true, TIMEOUT: true });
        expect(await queue.readWorkAdvertisement(new Set([typeId]), options))
            .toEqual({ ...nothingAdvertised, RETRY: true, FAIRNESS: true, TIMEOUT: true });
        expect(await queue.isAnyEntryToLock(new Set([typeId]), options)).toBe(true);
    });

    it('deletes the whole-store reader from the store module', () => {
        expect('readAllStoredQueueEntries' in indexedDbQueueBoxStoreModule).toBe(false);
    });
});

describeQueueDueOrderInjectedClockAndSpentAttemptCases('IndexedDB', async (queueName) => createQueueAt(queueName));
describeQueueDueOrderStoreCases('IndexedDB', async (queueName) => createQueueAt(queueName));
describeQueueReservedDueOrderCases('IndexedDB', async (queueName) => createQueueAt(queueName));
describeQueueDueOrderExpiredReadBoundCases('IndexedDB', async (queueName, now) => createQueueAt(queueName, now));

describe('IndexedDbQueueBox due order', () => {
    it('a fairness reservation of an undated RETRY row selects it at its creation instant', async () => {
        const queue = createQueueAt('fairness-undated');
        await queue.enqueue(createDueEntry('undated-retry', { nextTs: undefined, status: EntityStatus.RETRY }));

        const selected = await queue.reserveOverdueRetryEntries(new Set([DUE_TYPE_ID]), 0, 1);

        expect([...selected.values()].map((selection) => selection.selectedDueTs?.toString())).toEqual([DUE_CREATED_AT.toString()]);
    });

    it('a NEW-only claim reads its first sixteen rows by key', async () => {
        // The recorded gap (plans/backlog.md, the IndexedDB creation-order claim): this asserts today's behaviour.
        const queue = createQueueAt('creation-gap');
        for (const id of toDueIds(20, 'a')) {
            await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.add({ seconds: 2 }) }));
        }
        await queue.enqueue(createDueEntry('z-due', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));

        const claimed = await queue.reserveEntries({
            typeIds: new Set([DUE_TYPE_ID]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 16
        });

        expect(claimed.size).toBe(0);
    });

    it.each([
        ['expired rows first', 0],
        ['fifteen live rows first', 15]
    ])('a due page and a due claim reach their bound of 256 expired rows in two index reads: %s', async (_label, liveFirst) => {
        // Pins the read's cost at its bound: the first step asks for the sixteen rows a page or claim wants, and a read
        // that goes on is passing rows it does not count, so its next step asks for 256. Reading on sixteen at a
        // time took seventeen index reads to pass 256 expired rows. 320 expired rows leave 64 behind the bound.
        const queue = createQueueAt('read-past-pages');
        for (const [index, id] of toDueIds(liveFirst, 'a-live').entries()) {
            await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.subtract({ seconds: 600 - index }) }));
        }
        for (let index = 0; index < 320; index += 1) {
            await queue.enqueue(createDueEntry(`b-expired-${String(index).padStart(3, '0')}`, {
                nextTs: DUE_NOW.subtract({ seconds: 400 - index }),
                expiryTs: DUE_NOW.subtract({ seconds: 1 })
            }));
        }
        await queue.enqueue(createDueEntry('c-live', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));
        const getAllSpy = vi.spyOn(IDBIndex.prototype, 'getAll');
        const claimDueRows = async () =>
            await queue.reserveEntries({
                typeIds: new Set([DUE_TYPE_ID]),
                statusIds: new Set([EntityStatus.NEW, EntityStatus.RETRY]),
                reservationInput: 16
            });

        const page = await queue.readWorkPage({ typeId: DUE_TYPE_ID, status: EntityStatus.NEW, maxToRead: 16, order: 'due', cursor: null });
        const pageReads = getAllSpy.mock.calls.map(([, count]) => count);
        getAllSpy.mockClear();
        const claimed = await claimDueRows();
        const claimReads = getAllSpy.mock.calls.map(([, count]) => count);
        const removed = queue.getReservationExpiredDeleteCount(DUE_TYPE_ID);
        const claimedBehindBound = await claimDueRows();

        // The claim reads its NEW rows as the page does, and one page of its RETRY rows, of which there are none.
        expect({
            page: toResourceIds(page.entries),
            pageBound: page.expiredBoundDueTs?.toString(),
            pageReads,
            claimed: toResourceIds(claimed.values()),
            claimReads: claimReads.toSorted((left, right) => Number(left) - Number(right)),
            removed,
            claimedBehindBound: toResourceIds(claimedBehindBound.values())
        }).toEqual({
            page: toDueIds(liveFirst, 'a-live'),
            pageBound: DUE_NOW.subtract({ seconds: 400 - 255 }).toString(),
            pageReads: [16, 256],
            claimed: toDueIds(liveFirst, 'a-live'),
            claimReads: [16, 16, 256],
            removed: 256,
            claimedBehindBound: ['c-live']
        });
    });

    it('a due page of reserved rows with no reservation start holds them at their creation instant, a tie in key order', async () => {
        const queue = createQueueAt('due-page-reserved');
        for (const id of ['b', 'a']) {
            await queue.enqueue(createDueEntry(id, { nextTs: undefined, status: EntityStatus.RESERVED }));
        }

        const page = await queue.readWorkPage({ typeId: DUE_TYPE_ID, status: EntityStatus.RESERVED, maxToRead: 16, order: 'due', cursor: null });

        expect(toResourceIds(page.entries)).toEqual(['a', 'b']);
    });
});

function createQueueAt(name: string, now: () => Temporal.Instant = () => DUE_NOW): IndexedDbQueueBox {
    return new IndexedDbQueueBox({
        dbName: `indexeddb-due-order-${name}-${crypto.randomUUID()}`,
        observer: createPassThroughIndexedDbOperationObserver(),
        now
    });
}

async function seedMixedTypeAndStatusEntries(queue: IndexedDbQueueBox): Promise<void> {
    const now = Temporal.Now.instant();
    const entries: ResourceEntry[] = [];
    for (const typeId of SEEDED_TYPES) {
        for (let index = 0; index < SEEDED_ENTRIES_PER_TYPE; index += 1) {
            const status = SEEDED_STATUSES[index % SEEDED_STATUSES.length];
            entries.push(createEntry(typeId, `${typeId}-${String(index).padStart(3, '0')}`, {
                status,
                nextTs: status === EntityStatus.RETRY ? now.subtract({ seconds: 60 }) : undefined,
                startTs: status === EntityStatus.RESERVED ? now.subtract({ seconds: 5 }) : undefined,
                endTs: status === EntityStatus.COMPLETED ? now.subtract({ seconds: 5 }) : undefined
            }));
        }
    }
    await Promise.all(entries.map((entry) => queue.enqueue(entry)));
}

/** Reservations taken at `startTs` after one attempt, whose keys sort ahead of any `z-` row of the type. */
async function enqueueLiveReservations(
    queue: IndexedDbQueueBox,
    typeId: string,
    input: { count: number; startTs: Temporal.Instant; }
): Promise<void> {
    await Promise.all(Array.from({ length: input.count }, (_unused, index) =>
        queue.enqueue(createEntry(typeId, `a-live-${String(index).padStart(3, '0')}`, {
            status: EntityStatus.RESERVED,
            startTs: input.startTs,
            attempts: 1
        }))));
}

/**
 * Completed rows for retention sweeps. Leaving endTs unset stamps endEpochMs 0, which is where the
 * ALM retention topics sit: at the very front of the terminal index range.
 */
function createCompletedEntries(
    typeId: string,
    count: number,
    options: { endTs?: Temporal.Instant; }
): ResourceEntry[] {
    return Array.from({ length: count }, (_unused, index) =>
        createEntry(typeId, `${typeId}-${String(index).padStart(5, '0')}`, {
            status: EntityStatus.COMPLETED,
            endTs: options.endTs
        }));
}

async function writeRawQueueEntries(
    database: IDBDatabase,
    storeName: string,
    stored: readonly StoredResourceEntry[]
): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB raw queue write aborted'));
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB raw queue write failed'));
        const store = transaction.objectStore(storeName);
        for (const row of stored) {
            store.put(row);
        }
    });
}

/** Counts the readonly transactions a claim opens: one per reserve call is the contract. */
function countReadonlyTransactions(): { count(): number; } {
    const opened: string[] = [];
    const openTransaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
        this: IDBDatabase,
        storeNames: string | Iterable<string>,
        mode?: IDBTransactionMode,
        options?: IDBTransactionOptions
    ) {
        if (mode === undefined || mode === 'readonly') {
            opened.push(String(storeNames));
        }
        return openTransaction.call(this, storeNames, mode, options);
    });
    return { count: () => opened.length };
}

function createEntry(
    typeId: string,
    resourceId: string,
    options: Partial<{
        status: EntityStatus;
        startTs: Temporal.Instant;
        endTs: Temporal.Instant;
        nextTs: Temporal.Instant;
        attempts: number;
        resource: string;
        expiryTs: Temporal.Instant;
    }> = {}
): ResourceEntry {
    return {
        key: {
            topicId: typeId,
            resourceId,
            contextId: 'ctx-1'
        },
        resource: options.resource ?? JSON.stringify({ typeId, resourceId }),
        typeId,
        audit: {
            date: Temporal.Now.plainTimeISO(),
            createdBy: 'test',
            createdTs: Temporal.Now.plainDateTimeISO(),
            expiryTs: options.expiryTs ?? NEVER_EXPIRE_TS
        },
        status: options.status ?? EntityStatus.NEW,
        dequeueAudit: {
            startTs: options.startTs,
            endTs: options.endTs,
            nextTs: options.nextTs,
            attempts: options.attempts ?? 0
        },
        db: undefined
    };
}

function firstValue<K, V>(map: Map<K, V>): V {
    const first = map.values().next().value;
    if (first === undefined) {
        throw new Error('Expected at least one map value');
    }
    return first;
}

function createWorkAdvertisementOptions() {
    return {
        maxAttempts: DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts,
        finalizationStaleAfterMs: 5 * 60 * 1000,
        reservationLeaseMs: 5 * 60 * 1000,
        staleDueThresholdMs: 30_000
    };
}
