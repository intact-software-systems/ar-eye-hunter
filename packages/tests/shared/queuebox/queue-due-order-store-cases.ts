import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { claimDue, toDueIds, toResourceIds } from './queue-due-order-contract.ts';

export const DUE_TYPE_ID = 'due.order.v1';
/** Sub-millisecond, so a row one nanosecond later shares a millisecond index and only the instant decides. */
export const DUE_NOW = Temporal.Instant.from('2026-11-18T12:00:00.000000500Z');
export const DUE_CREATED_AT = DUE_NOW.subtract({ minutes: 1 }).round({
    smallestUnit: 'millisecond',
    roundingMode: 'floor'
});

export interface DueEntryOptions {
    readonly nextTs: Temporal.Instant | undefined;
    readonly contextId?: string;
    readonly status?: EntityStatus;
    readonly expiryTs?: Temporal.Instant;
    readonly createdAt?: Temporal.Instant;
    readonly attempts?: number;
    /** A reserved row's reservation start; `DUE_NOW` unless named. */
    readonly startTs?: Temporal.Instant;
}

export function createDueEntry(resourceId: string, options: DueEntryOptions): ResourceEntry {
    const createdAt = (options.createdAt ?? DUE_CREATED_AT).toZonedDateTimeISO('UTC');
    const status = options.status ?? EntityStatus.NEW;
    return {
        key: { topicId: DUE_TYPE_ID, resourceId, contextId: options.contextId ?? 'ctx-1' },
        resource: resourceId,
        typeId: DUE_TYPE_ID,
        audit: {
            date: createdAt.toPlainTime(),
            createdBy: 'test',
            createdTs: createdAt.toPlainDateTime(),
            expiryTs: options.expiryTs ?? NEVER_EXPIRE_TS
        },
        status,
        dequeueAudit: {
            startTs: status === EntityStatus.RESERVED ? options.startTs ?? DUE_NOW : undefined,
            endTs: undefined,
            nextTs: options.nextTs,
            attempts: options.attempts ?? (status === EntityStatus.RESERVED ? 1 : 0)
        },
        db: undefined
    };
}

/** `createQueueAt` answers a new, empty queue whose clock reads `DUE_NOW`. */
export type DueOrderQueueFactory = (name: string) => Promise<QueueBoxResourceEntryRepository>;

/**
 * Cases that need a claim clock the test sets and pending rows that carry spent attempts: a store that reads its
 * database's clock for a claim, or refuses a NEW row with attempts as corrupt, as PostgreSQL does, cannot run them.
 */
export function describeQueueDueOrderInjectedClockAndSpentAttemptCases(storeName: string, createQueueAt: DueOrderQueueFactory): void {
    describe(`the ${storeName} queue's due order at its own clock and with spent attempts`, () => {
        it('claims a row due exactly at the store\'s now past a full claim of rows due a millisecond later', async () => {
            const queue = await createQueueAt('boundary');
            for (const id of toDueIds(16, 'a')) {
                await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.add({ milliseconds: 1 }) }));
            }
            await queue.enqueue(createDueEntry('z-at-now', { nextTs: DUE_NOW }));
            await queue.enqueue(createDueEntry('z-after-now', { nextTs: DUE_NOW.add({ nanoseconds: 1 }) }));

            const claimed = await claimDue(queue, { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 });

            expect(toResourceIds(claimed)).toEqual(['z-at-now']);
        });

        it('reads past due rows whose attempts are spent, so they do not hide a reservable due row', async () => {
            const queue = await createQueueAt('exhausted');
            for (const [index, id] of toDueIds(16, 'a').entries()) {
                await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.subtract({ seconds: 60 - index }), attempts: 3 }));
            }
            await queue.enqueue(createDueEntry('z-reservable', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));

            const claimed = await queue.reserveEntries({
                typeIds: new Set([DUE_TYPE_ID]),
                statusIds: new Set([EntityStatus.NEW, EntityStatus.RETRY]),
                reservationInput: { maxToReserve: 16, maxAttempts: 3 }
            });

            expect(toResourceIds(claimed.values())).toEqual(['z-reservable']);
        });
    });
}

/** The due-order guarantees every store gives beyond the rule's contract; every row the cases claim is due by `DUE_NOW`. */
export function describeQueueDueOrderStoreCases(storeName: string, createQueueAt: DueOrderQueueFactory): void {
    describe(`the ${storeName} queue's due order beyond the contract`, () => {
        it('a context claim takes each admitted context\'s earliest due row', async () => {
            const queue = await createQueueAt('context-claim');
            await queue.enqueue(createDueEntry('a-later', { nextTs: DUE_NOW.subtract({ seconds: 10 }), contextId: 'ctx-1' }));
            await queue.enqueue(createDueEntry('b-earlier', { nextTs: DUE_NOW.subtract({ seconds: 30 }), contextId: 'ctx-1' }));
            await queue.enqueue(createDueEntry('c-only', { nextTs: DUE_NOW.subtract({ seconds: 20 }), contextId: 'ctx-2' }));
            await queue.enqueue(createDueEntry('d-excluded', { nextTs: DUE_NOW.subtract({ seconds: 40 }), contextId: 'ctx-3' }));

            const claimed = await claimDue(queue, { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16, excludedContextIds: new Set(['ctx-3']) });

            expect(toResourceIds(claimed)).toEqual(['b-earlier', 'c-only']);
        });

        it('an observed claim reserves exactly the rows it observed, wherever they fall in due order', async () => {
            const queue = await createQueueAt('observed');
            for (const [index, id] of toDueIds(20, 'a').entries()) {
                await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.subtract({ seconds: 60 - index }) }));
            }
            await queue.enqueue(createDueEntry('z-0', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));
            await queue.enqueue(createDueEntry('z-1', { nextTs: DUE_NOW.subtract({ seconds: 2 }) }));
            const observed = await Promise.all(
                ['z-0', 'z-1'].map((id) => queue.getItem(createDueEntry(id, { nextTs: DUE_NOW }).key))
            );

            const claimed = await queue.reserveEntries({
                typeIds: new Set([DUE_TYPE_ID]),
                statusIds: new Set([EntityStatus.NEW, EntityStatus.RETRY]),
                reservationInput: 16,
                observedEntries: observed.filter((entry) => entry !== undefined)
            });

            expect(toResourceIds(claimed.values()).toSorted()).toEqual(['z-0', 'z-1']);
        });

        it('claims an undated pending row as due and reads its next time back undated', async () => {
            const queue = await createQueueAt('undated');
            const undated = createDueEntry('undated', { nextTs: undefined });
            await queue.enqueue(undated);

            const pending = await queue.getItem(undated.key);
            const claimed = await claimDue(queue, { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 });

            expect([pending?.dequeueAudit.nextTs, toResourceIds(claimed)]).toEqual([undefined, ['undated']]);
        });

        it('a due page holds not-yet-due rows in due order and no expired row, with no next cursor', async () => {
            const queue = await createQueueAt('due-page');
            await queue.enqueue(createDueEntry('a-later', { nextTs: DUE_NOW.add({ seconds: 2 }) }));
            // Expired by every clock a store reads, its own and PostgreSQL's wall clock alike.
            await queue.enqueue(createDueEntry('b-expired', {
                nextTs: DUE_NOW.subtract({ seconds: 5 }),
                expiryTs: DUE_NOW.subtract({ hours: 24 })
            }));
            await queue.enqueue(createDueEntry('c-due', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));

            const page = await queue.readWorkPage({
                typeId: DUE_TYPE_ID,
                status: EntityStatus.NEW,
                maxToRead: 3,
                order: 'due',
                cursor: null
            });

            expect({ ids: toResourceIds(page.entries), nextCursor: page.nextCursor, expiredBoundDueTs: page.expiredBoundDueTs })
                .toEqual({ ids: ['c-due', 'a-later'], nextCursor: null, expiredBoundDueTs: null });
        });

        it('refuses a due cursor the store did not issue', async () => {
            const queue = await createQueueAt('due-page-cursor');

            await expect(queue.readWorkPage({
                typeId: DUE_TYPE_ID,
                status: EntityStatus.NEW,
                maxToRead: 16,
                order: 'due',
                cursor: { typeId: DUE_TYPE_ID, status: EntityStatus.NEW, position: 'a' }
            })).rejects.toThrow(TypeError);
        });
    });
}

/**
 * A browser store reads reserved rows by reservation start, which a renewal moves later (D1110): a page of renewed
 * reservations cannot hide one that was not renewed. The unrenewed row is created last and its key sorts last, so
 * neither creation order nor key order would put it first.
 */
export function describeQueueReservedDueOrderCases(storeName: string, createQueueAt: DueOrderQueueFactory): void {
    it(`a ${storeName} due page of reserved rows holds the oldest reservation start first, whatever its creation or key`, async () => {
        const queue = await createQueueAt('reserved-due-page');
        for (const id of ['a-renewed', 'b-renewed']) {
            await queue.enqueue(createDueEntry(id, { nextTs: undefined, status: EntityStatus.RESERVED }));
        }
        await queue.enqueue(createDueEntry('z-unrenewed', {
            nextTs: undefined,
            status: EntityStatus.RESERVED,
            createdAt: DUE_CREATED_AT.add({ seconds: 1 }),
            startTs: DUE_NOW.subtract({ seconds: 5 })
        }));

        const page = await queue.readWorkPage({
            typeId: DUE_TYPE_ID,
            status: EntityStatus.RESERVED,
            maxToRead: 1,
            order: 'due',
            cursor: null
        });

        expect(toResourceIds(page.entries)).toEqual(['z-unrenewed']);
    });
}

/** `createQueueWithClock` answers a new, empty queue that reads `now` for its clock on every call. */
export type DueOrderClockQueueFactory = (
    name: string,
    now: () => Temporal.Instant
) => Promise<QueueBoxResourceEntryRepository>;

const EXPIRED_AT = DUE_NOW.subtract({ seconds: 1 });

async function readDuePage(queue: QueueBoxResourceEntryRepository, status: EntityStatus): Promise<ResourceInboxWorkPage> {
    return await queue.readWorkPage({ typeId: DUE_TYPE_ID, status, maxToRead: 16, order: 'due', cursor: null });
}

/** Counted through `key` pages, which return expired rows and remove none; `getAllKeys` deletes the expired rows. */
async function countRows(queue: QueueBoxResourceEntryRepository, status: EntityStatus): Promise<number> {
    let count = 0;
    let cursor: ResourceInboxWorkPage.Cursor | null = null;
    do {
        const page: ResourceInboxWorkPage = await queue.readWorkPage({ typeId: DUE_TYPE_ID, status, maxToRead: 256, order: 'key', cursor });
        count += page.entries.length;
        cursor = page.nextCursor;
    }
    while (cursor !== null);
    return count;
}

/**
 * The bound on the expired rows a due claim and a `due` page read past (`resource-inbox-claim-order.ts`), on the
 * stores that keep it: PostgreSQL filters expired rows inside its statement and names no bound.
 */
export function describeQueueDueOrderExpiredReadBoundCases(storeName: string, createQueueWithClock: DueOrderClockQueueFactory): void {
    describe(`the ${storeName} queue's bound on the expired rows a due read passes`, () => {
        it('a claim stops at 256 expired rows, takes the due rows ahead of them and removes the rows it read', async () => {
            // Pins the unbounded read: one claim read past every expired row of the type, and a page read them all
            // again on every probe. Fifteen live rows come first so that the first claim, one short of full, reads on
            // into the expired rows; the live row behind all 600 is the work the bound must not lose.
            const queue = await createQueueWithClock('expired-due', () => DUE_NOW);
            for (const [index, id] of toDueIds(15, 'a-live').entries()) {
                await queue.enqueue(createDueEntry(id, { nextTs: DUE_NOW.subtract({ seconds: 2_000 - index }) }));
            }
            const expiredNextTs = (index: number) => DUE_NOW.subtract({ seconds: 1_000 - index });
            for (let index = 0; index < 600; index += 1) {
                await queue.enqueue(createDueEntry(`b-expired-${String(index).padStart(3, '0')}`, { nextTs: expiredNextTs(index), expiryTs: EXPIRED_AT }));
            }
            await queue.enqueue(createDueEntry('c-live', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));
            const claim = { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 };
            const readStep = async () => {
                const page = await readDuePage(queue, EntityStatus.NEW);
                const claimed = await claimDue(queue, claim);
                return {
                    pageBound: page.expiredBoundDueTs?.toString() ?? null,
                    claimed: toResourceIds(claimed),
                    left: await countRows(queue, EntityStatus.NEW)
                };
            };

            const steps = [await readStep(), await readStep(), await readStep()];

            expect(steps).toEqual([
                { pageBound: expiredNextTs(255).toString(), claimed: toDueIds(15, 'a-live'), left: 345 },
                { pageBound: expiredNextTs(511).toString(), claimed: [], left: 89 },
                { pageBound: null, claimed: ['c-live'], left: 0 }
            ]);
        });

        it('a page names the next time of the 256th expired row that is not yet due, and a claim removes those rows only once they are due', async () => {
            // A page reads rows due or not, a claim only rows due by now: a page that answered "more work now" at
            // its bound would have its reader claim again and again and remove nothing, since no row is due. The
            // instant it names is when a claim first reads all 256.
            let now = DUE_NOW;
            const queue = await createQueueWithClock('expired-later', () => now);
            const expiredNextTs = (index: number) => DUE_NOW.add({ seconds: 1 + index });
            for (let index = 0; index < 300; index += 1) {
                await queue.enqueue(createDueEntry(`a-expired-${String(index).padStart(3, '0')}`, {
                    nextTs: expiredNextTs(index),
                    status: EntityStatus.RETRY,
                    attempts: 1,
                    expiryTs: EXPIRED_AT
                }));
            }
            await queue.enqueue(createDueEntry('b-live', { nextTs: DUE_NOW.add({ seconds: 1_000 }), status: EntityStatus.RETRY, attempts: 1 }));
            const claim = { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 };

            const page = await readDuePage(queue, EntityStatus.RETRY);
            const claimedBefore = await claimDue(queue, claim);
            const leftBefore = await countRows(queue, EntityStatus.RETRY);
            now = expiredNextTs(255);
            const claimedAt = await claimDue(queue, claim);

            expect({
                page: { ids: toResourceIds(page.entries), bound: page.expiredBoundDueTs?.toString() },
                before: { claimed: toResourceIds(claimedBefore), left: leftBefore },
                atBound: { claimed: toResourceIds(claimedAt), left: await countRows(queue, EntityStatus.RETRY) }
            }).toEqual({
                page: { ids: [], bound: expiredNextTs(255).toString() },
                before: { claimed: [], left: 301 },
                atBound: { claimed: [], left: 45 }
            });
        });

        it('a page that stopped at its bound names a cursor, and the page read from it reads on past the expired rows', async () => {
            // An observed claim removes no expired row it did not observe, so a reader that pages by cursor (ALM's
            // inbound rotation, D1253) must be able to pass the bound itself, or the live row behind it stays hidden.
            const queue = await createQueueWithClock('expired-cursor', () => DUE_NOW);
            for (let index = 0; index < 300; index += 1) {
                await queue.enqueue(createDueEntry(`a-expired-${String(index).padStart(3, '0')}`, {
                    nextTs: DUE_NOW.subtract({ seconds: 1_000 - index }),
                    expiryTs: EXPIRED_AT
                }));
            }
            await queue.enqueue(createDueEntry('b-live', { nextTs: DUE_NOW.subtract({ seconds: 1 }) }));

            const stopped = await readDuePage(queue, EntityStatus.NEW);
            const readOn = await queue.readWorkPage({
                typeId: DUE_TYPE_ID,
                status: EntityStatus.NEW,
                maxToRead: 16,
                order: 'due',
                cursor: stopped.nextCursor
            });

            expect({
                stopped: { ids: toResourceIds(stopped.entries), bound: stopped.expiredBoundDueTs !== null, more: stopped.nextCursor !== null },
                readOn: { ids: toResourceIds(readOn.entries), bound: readOn.expiredBoundDueTs, nextCursor: readOn.nextCursor }
            }).toEqual({
                stopped: { ids: [], bound: true, more: true },
                readOn: { ids: ['b-live'], bound: null, nextCursor: null }
            });
        });

        it('a claim stopped at one status\'s bound takes no row of another status due after the row it stopped at', async () => {
            // Pins what a claim at its bound takes: only rows due at or before the earliest row it stopped at. The
            // NEW row behind the 300 expired rows is due before the RETRY row, so a claim that took the RETRY row
            // while the NEW rows were still unread would take a later row in place of an earlier one.
            const queue = await createQueueWithClock('expired-across-statuses', () => DUE_NOW);
            for (let index = 0; index < 300; index += 1) {
                await queue.enqueue(createDueEntry(`a-expired-${String(index).padStart(3, '0')}`, {
                    nextTs: DUE_NOW.subtract({ seconds: 1_000 - index }),
                    expiryTs: EXPIRED_AT
                }));
            }
            await queue.enqueue(createDueEntry('b-new-live', { nextTs: DUE_NOW.subtract({ seconds: 500 }) }));
            await queue.enqueue(createDueEntry('c-retry-live', { nextTs: DUE_NOW.subtract({ seconds: 1 }), status: EntityStatus.RETRY, attempts: 1 }));
            const claim = { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 };

            const claimedFirst = await claimDue(queue, claim);
            const claimedNext = await claimDue(queue, claim);

            expect({ first: toResourceIds(claimedFirst), next: toResourceIds(claimedNext) })
                .toEqual({ first: [], next: ['b-new-live', 'c-retry-live'] });
        });

        it('a due page of a status no claim reads keeps no bound: it reads past every expired row', async () => {
            // The bound's instant is when a claim removes the expired rows in the way. No claim reads a reserved
            // row, so a bound on this page would hide the live row behind it for good.
            const queue = await createQueueWithClock('expired-reserved', () => DUE_NOW);
            for (let index = 0; index < 300; index += 1) {
                await queue.enqueue(createDueEntry(`a-expired-${String(index).padStart(3, '0')}`, {
                    nextTs: undefined,
                    status: EntityStatus.RESERVED,
                    expiryTs: EXPIRED_AT
                }));
            }
            await queue.enqueue(createDueEntry('b-live', { nextTs: undefined, status: EntityStatus.RESERVED }));

            const page = await readDuePage(queue, EntityStatus.RESERVED);

            expect({ ids: toResourceIds(page.entries), bound: page.expiredBoundDueTs })
                .toEqual({ ids: ['b-live'], bound: null });
        });
    });
}
