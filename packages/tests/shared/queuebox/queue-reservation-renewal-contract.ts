import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { computeALWorkLeaseUntilMs, computeALWorkRenewalOutliveMs } from '@shared/alm/work/al-work-queue-port.ts';
import { resolveALWorkEntryReadyAt } from '@shared/alm/work/read-al-work-ready-at.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const RENEWAL_TYPE_ID = 'renewal.v1';
const LEASE_MS = 10_000;
const LEASE_TS = Temporal.Duration.from({ milliseconds: LEASE_MS });
/** How long past a renewal's start a row must live to be renewed, as the ALM work port asks: a lease and a half. */
export const RENEWAL_OUTLIVE_TS = Temporal.Duration.from({ milliseconds: computeALWorkRenewalOutliveMs(LEASE_MS) });

/** A queue and the clock it keeps for itself: the one its reservations stamp and its lease sweep compares against. */
export interface RenewalQueue {
    readonly queue: QueueBoxResourceEntryRepository;
    readClock(): Promise<Temporal.Instant>;
    /** Lets at least `milliseconds` pass on the queue's own clock. */
    passTime(milliseconds: number): Promise<void>;
    /** Makes every stored reservation `milliseconds` older without waiting; a snapshot read before no longer matches. */
    ageReservations(milliseconds: number): Promise<void>;
}

/** Temporal values compare by their text: `toEqual` sees no own fields on them and would call any two equal. */
function toRecord(entry: ResourceEntry | undefined): object | undefined {
    return entry === undefined ? undefined : JSON.parse(JSON.stringify(entry)) as object;
}

function toResourceIds(entries: Iterable<ResourceEntry>): string[] {
    return [...entries].map((entry) => entry.key.resourceId).toSorted();
}

function createRenewalEntry(resourceId: string, expiryTs: Temporal.Instant): ResourceEntry {
    const createdAt = Temporal.Now.zonedDateTimeISO('UTC').round({ smallestUnit: 'millisecond' });
    return {
        key: { topicId: RENEWAL_TYPE_ID, resourceId, contextId: 'renewal-context' },
        typeId: RENEWAL_TYPE_ID,
        resource: resourceId,
        status: EntityStatus.NEW,
        audit: {
            date: createdAt.toPlainTime(),
            createdBy: 'renewal',
            createdTs: createdAt.toPlainDateTime(),
            expiryTs
        },
        dequeueAudit: { attempts: 0 },
        db: undefined
    };
}

/** Each row written NEW and reserved by the queue itself, one reservation after another, in the order given. */
async function reserveEach(
    queue: QueueBoxResourceEntryRepository,
    entries: readonly ResourceEntry[]
): Promise<ResourceEntry[]> {
    const reserved: ResourceEntry[] = [];
    for (const entry of entries) {
        await queue.enqueue(entry);
        const claimed = await queue.reserveEntries({
            typeIds: new Set([RENEWAL_TYPE_ID]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 1,
            observedEntries: [(await queue.getItem(entry.key))!]
        });
        reserved.push(...claimed.values());
    }
    expect(toResourceIds(reserved)).toEqual(toResourceIds(entries));
    return reserved;
}

async function reserveLive(queue: QueueBoxResourceEntryRepository, ...resourceIds: string[]): Promise<ResourceEntry[]> {
    return await reserveEach(queue, resourceIds.map((id) => createRenewalEntry(id, NEVER_EXPIRE_TS)));
}

/** `createQueue` answers a new, empty queue for every case; its own clock must differ from the test's wall clock. */
export function describeQueueReservationRenewalContract(
    storeName: string,
    createQueue: () => Promise<RenewalQueue>
): void {
    describe(`renewing reservations on the ${storeName} queue`, () => {
        it('renews the caller\'s own reservation to the queue\'s own clock and moves nothing else', async () => {
            const { queue, readClock, passTime } = await createQueue();
            const [observed] = await reserveLive(queue, 'own');
            await passTime(5);

            const before = await readClock();
            const renewed = await queue.renewReservations([observed], RENEWAL_OUTLIVE_TS);
            const after = await readClock();

            const [entry] = [...renewed.values()];
            const startTs = entry?.dequeueAudit.startTs;
            expect(toResourceIds(renewed.values())).toEqual(['own']);
            expect({
                atOrAfterBefore: startTs !== undefined && Temporal.Instant.compare(startTs, before) >= 0,
                atOrBeforeAfter: startTs !== undefined && Temporal.Instant.compare(startTs, after) <= 0,
                afterObserved: startTs !== undefined && Temporal.Instant.compare(startTs, observed.dequeueAudit.startTs!) > 0
            }).toEqual({ atOrAfterBefore: true, atOrBeforeAfter: true, afterObserved: true });
            expect(toRecord(entry)).toEqual(toRecord({ ...observed, dequeueAudit: { ...observed.dequeueAudit, startTs } }));
            expect(toRecord(await queue.getItem(observed.key))).toEqual(toRecord(entry));
        });

        it('renews the renewed snapshot again, and refuses the snapshot it replaced', async () => {
            const { queue, passTime } = await createQueue();
            const [observed] = await reserveLive(queue, 'twice');
            await passTime(5);
            const [first] = [...(await queue.renewReservations([observed], RENEWAL_OUTLIVE_TS)).values()];
            await passTime(5);

            const stale = await queue.renewReservations([observed], RENEWAL_OUTLIVE_TS);
            const [second] = [...(await queue.renewReservations([first], RENEWAL_OUTLIVE_TS)).values()];

            expect({
                stale: stale.size,
                renewedLater: Temporal.Instant.compare(second.dequeueAudit.startTs!, first.dequeueAudit.startTs!) > 0
            }).toEqual({ stale: 0, renewedLater: true });
        });

        it('leaves out a reservation a lease sweep took over, and leaves the sweep\'s row as it was', async () => {
            const { queue, passTime } = await createQueue();
            const [observed] = await reserveLive(queue, 'swept');
            await passTime(5);
            const swept = await queue.reserveTimeoutEntries({
                typeIds: new Set([RENEWAL_TYPE_ID]),
                reservationInput: 16,
                timeSinceStartTs: Temporal.Duration.from({ milliseconds: 1 })
            });

            const renewed = await queue.renewReservations([observed], RENEWAL_OUTLIVE_TS);

            expect({ swept: toResourceIds(swept.values()), renewed: renewed.size }).toEqual({ swept: ['swept'], renewed: 0 });
            expect(toRecord(await queue.getItem(observed.key))).toEqual(toRecord([...swept.values()][0]));
        });

        it('leaves out a released reservation, and leaves the released row as it was', async () => {
            const { queue } = await createQueue();
            const [observed] = await reserveLive(queue, 'released');
            const released = await queue.releaseEntries([
                { entry: observed, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }
            ]);

            const renewed = await queue.renewReservations([observed], RENEWAL_OUTLIVE_TS);

            expect(renewed.size).toBe(0);
            expect(toRecord(await queue.getItem(observed.key))).toEqual(toRecord([...released.values()][0]));
        });

        it('leaves out a reservation whose row expired, and one whose row is gone', async () => {
            const { queue, readClock, passTime } = await createQueue();
            const expiring = createRenewalEntry('expired', (await readClock()).add({ milliseconds: 300 }));
            const observed = [
                ...await reserveEach(queue, [expiring]),
                ...await reserveLive(queue, 'removed')
            ];
            await queue.removeItem(observed[1].key);
            await passTime(400);

            const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

            expect(renewed.size).toBe(0);
        });

        it('leaves out a live reservation whose row ends by the bound it must outlive, and renews one that outlives it', async () => {
            const { queue, readClock } = await createQueue();
            const clock = await readClock();
            const observed = await reserveEach(queue, [
                createRenewalEntry('ends-after-lease-end', clock.add(LEASE_TS).add({ seconds: 2 })),
                createRenewalEntry('ends-at-bound', clock.add(RENEWAL_OUTLIVE_TS)),
                createRenewalEntry('outlives-bound', clock.add(RENEWAL_OUTLIVE_TS).add({ seconds: 2 }))
            ]);

            const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

            expect(toResourceIds(renewed.values())).toEqual(['outlives-bound']);
            expect(await Promise.all(observed.slice(0, 2).map(async (entry) => toRecord(await queue.getItem(entry.key)))))
                .toEqual(observed.slice(0, 2).map(toRecord));
        });

        it('renews in one call the reservations still held and leaves out the rest', async () => {
            const { queue, passTime } = await createQueue();
            const observed = await reserveLive(queue, 'a-held', 'b-released', 'c-held');
            await queue.releaseEntries([
                { entry: observed[1], disposition: { status: EntityStatus.COMPLETED, delayMs: null } }
            ]);
            await passTime(5);

            const renewed = await queue.renewReservations(observed, RENEWAL_OUTLIVE_TS);

            expect(toResourceIds(renewed.values())).toEqual(['a-held', 'c-held']);
        });

        it('refuses a renewal that names one row twice, and renews nothing', async () => {
            const { queue } = await createQueue();
            const [observed] = await reserveLive(queue, 'twice-named');

            await expect(queue.renewReservations([observed, observed], RENEWAL_OUTLIVE_TS)).rejects.toThrow(TypeError);
            expect(toRecord(await queue.getItem(observed.key))).toEqual(toRecord(observed));
        });

        it('answers nothing for no reservations', async () => {
            const { queue } = await createQueue();

            const renewed = await queue.renewReservations([], RENEWAL_OUTLIVE_TS);

            expect(renewed.size).toBe(0);
        });

        it('places a renewed reservation by its new lease end in the due order, the readiness rule and the lease sweep', async () => {
            // Without renewal `a` was reserved first, so its lease ends first: the due page, the readiness answer and
            // the sweep would all take `a` before `b` (D1110 orders reserved rows by their lease end).
            // An hour old against a sweep of half an hour: no real pause between the renewal and the sweep matters.
            const { queue, passTime, ageReservations } = await createQueue();
            const [reservedA] = await reserveLive(queue, 'a');
            await passTime(5);
            const [reservedB] = await reserveLive(queue, 'b');
            await ageReservations(60 * 60_000);
            const [a, b] = await Promise.all([reservedA, reservedB].map(async (entry) => (await queue.getItem(entry.key))!));
            const [renewedA] = [...(await queue.renewReservations([a], RENEWAL_OUTLIVE_TS)).values()];

            const page = await queue.readWorkPage({
                typeId: RENEWAL_TYPE_ID,
                status: EntityStatus.RESERVED,
                maxToRead: 16,
                order: 'due',
                cursor: null
            });
            const readyAtMs = Math.min(...page.entries.map((entry) => resolveALWorkEntryReadyAt(entry, LEASE_MS)));
            const swept = await queue.reserveTimeoutEntries({
                typeIds: new Set([RENEWAL_TYPE_ID]),
                reservationInput: 16,
                timeSinceStartTs: Temporal.Duration.from({ minutes: 30 })
            });

            expect({
                page: page.entries.map((entry) => entry.key.resourceId),
                readyAtMs,
                swept: toResourceIds(swept.values())
            }).toEqual({
                page: ['b', 'a'],
                readyAtMs: computeALWorkLeaseUntilMs(b, LEASE_MS),
                swept: ['b']
            });
            expect(computeALWorkLeaseUntilMs(renewedA, LEASE_MS)).toBeGreaterThan(computeALWorkLeaseUntilMs(b, LEASE_MS));
        });
    });
}
