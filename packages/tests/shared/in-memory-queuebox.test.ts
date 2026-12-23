import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    EntityStatus,
    NEVER_EXPIRE_TS,
    toKeyAsString,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';

import { HANDLER_FINALIZED_SUMMARY_SCENARIOS } from './handler-finalized-summary-test-support.ts';

/** Completed rows a retaining owner keeps until they expire: far more than the live rows a sweep looks for. */
const RETAINED_COMPLETED_ROWS = 64;

interface QueueEntryTestOptions {
    readonly status?: EntityStatus;
    readonly attempts?: number;
    readonly resource?: string;
    readonly expiryTs?: Temporal.Instant;
    readonly startTs?: Temporal.Instant;
    readonly endTs?: Temporal.Instant;
    readonly nextTs?: Temporal.Instant;
    readonly createdTs?: Temporal.PlainDateTime;
}

/** The queue numbers its rows as the inbox does, so the first row an empty queue stores answers with number 1. */
const FIRST_ROW = { id: '1' };
const SECOND_ROW = { id: '2' };
const THIRD_ROW = { id: '3' };

/**
 * The queue numbers its rows itself and stores no number a caller sends, so it never holds a row whose identity is
 * invalid: that scenario belongs to the summary contract and to PostgreSQL.
 */
const STORABLE_SUMMARY_SCENARIOS = HANDLER_FINALIZED_SUMMARY_SCENARIOS.filter(({ entries }) => entries().current.db === undefined);

describe('InMemoryQueueBox', () => {
    it.each(STORABLE_SUMMARY_SCENARIOS)(
        'fences handler-finalized summary release: $name',
        async ({ accepted, entries }) => {
            const queue = new InMemoryQueueBox();
            const { reserved, current } = entries();
            await queue.enqueue(current);

            const release = queue.releaseEntries([{
                entry: { ...reserved, db: FIRST_ROW },
                disposition: {
                    status: EntityStatus.COMPLETED,
                    delayMs: null
                }
            }]);

            if (accepted) {
                expect(firstValue(await release)).toEqual({ ...current, db: FIRST_ROW });
            }
            else {
                await expect(release).rejects.toMatchObject({
                    code: 'resource-inbox-lost-reservation'
                });
            }
        }
    );
    it('returns the existing entry from enqueueIfAbsent without overwriting it', async () => {
        const queue = new InMemoryQueueBox();
        const original = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 1 })
        });
        const replacement = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 2 })
        });

        expect(await queue.enqueueIfAbsent(original)).toEqual({ ...original, db: FIRST_ROW });
        expect(await queue.enqueueIfAbsent(replacement)).toEqual({ ...original, db: FIRST_ROW });

        const reserved = await queue.reserveEntries({ typeIds: new Set([original.typeId]), statusIds: new Set([EntityStatus.NEW]), reservationInput: 1 });

        expect(firstValue(reserved).resource).toBe(original.resource);
    });

    it('claims NEW in creation order, then insertion order, though a younger row was inserted first', async () => {
        const queue = new InMemoryQueueBox();
        const createdTs = Temporal.Now.plainDateTimeISO();
        await queue.enqueue(createEntry('presence.state.v1', 'younger', { createdTs }));
        await queue.enqueue(createEntry('presence.state.v1', 'older', { createdTs: createdTs.subtract({ seconds: 10 }) }));
        await queue.enqueue(createEntry('presence.state.v1', 'older-tie', { createdTs: createdTs.subtract({ seconds: 10 }) }));
        const claim = { typeIds: new Set(['presence.state.v1']), statusIds: new Set([EntityStatus.NEW]) };

        const first = await queue.reserveEntries({ ...claim, reservationInput: 1 });
        const rest = await queue.reserveEntries({ ...claim, reservationInput: 2 });

        expect([...first.values()].map((entry) => entry.key.resourceId)).toEqual(['older']);
        expect([...rest.values()].map((entry) => entry.key.resourceId)).toEqual(['older-tie', 'younger']);
    });

    it('names the oldest NEW row its context head, though a younger row of that context was inserted first', async () => {
        const queue = new InMemoryQueueBox();
        const createdTs = Temporal.Now.plainDateTimeISO();
        await queue.enqueue(createEntry('presence.state.v1', 'younger', { createdTs }));
        await queue.enqueue(createEntry('presence.state.v1', 'older', { createdTs: createdTs.subtract({ seconds: 10 }) }));

        const claimed = await queue.reserveEntries({
            typeIds: new Set(['presence.state.v1']),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 2,
            contextClaim: { excludedContextIds: new Set() }
        });

        expect([...claimed.values()].map((entry) => entry.key.resourceId)).toEqual(['older']);
    });

    it('replaces an entry only while its complete observed value is current', async () => {
        const queue = new InMemoryQueueBox();
        const original = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 1 })
        });
        const replacement = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 2 })
        });
        const staleReplacement = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 3 })
        });

        await queue.enqueueIfAbsent(original);
        const observed = await queue.getItem(original.key);
        if (observed === undefined) {
            throw new Error('Expected the queue entry to be observable');
        }

        expect(
            await queue.replaceIfObserved({
                ...observed,
                audit: { ...observed.audit },
                dequeueAudit: { ...observed.dequeueAudit }
            }, replacement)
        ).toEqual({ ...replacement, db: FIRST_ROW });
        expect((await queue.getItem(original.key))?.resource).toBe(replacement.resource);

        expect(await queue.replaceIfObserved(observed, staleReplacement)).toBeNull();
        expect((await queue.getItem(original.key))?.resource).toBe(replacement.resource);
    });

    it('does not replace an expired observation', async () => {
        const queue = new InMemoryQueueBox();
        const expired = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 1 }),
            expiryTs: Temporal.Now.instant().subtract({ seconds: 1 })
        });
        const replacement = createEntry('presence.state.v1', 'resource-1', {
            resource: JSON.stringify({ version: 2 })
        });

        await queue.enqueue(expired);

        expect(await queue.replaceIfObserved({ ...expired, db: FIRST_ROW }, replacement)).toBeNull();
        expect(await queue.getItem(expired.key)).toBeUndefined();
    });

    it('removes completed entries during cleanup while keeping active work', async () => {
        const queue = new InMemoryQueueBox();

        await queue.enqueue(
            createEntry('chat.message.v1', 'completed-1', {
                status: EntityStatus.COMPLETED
            })
        );
        await queue.enqueue(createEntry('chat.message.v1', 'active-1'));

        expect(queue.cleanup()).toBe(true);

        const completed = await queue.reserveEntries({
            typeIds: new Set(['chat.message.v1']),
            statusIds: new Set([EntityStatus.COMPLETED]),
            reservationInput: 10
        });
        const active = await queue.reserveEntries({ typeIds: new Set(['chat.message.v1']), statusIds: new Set([EntityStatus.NEW]), reservationInput: 10 });

        expect(completed.size).toBe(0);
        expect(active.size).toBe(1);
    });

    it('treats expired entries as absent work and removes them during cleanup', async () => {
        const queue = new InMemoryQueueBox();
        const expiresAt = Temporal.Now.instant().subtract({ seconds: 1 });

        await queue.enqueue(
            createEntry('chat.message.v1', 'expired-1', {
                expiryTs: expiresAt
            })
        );
        await queue.enqueue(createEntry('chat.message.v1', 'active-1'));

        expect(
            await queue.getItem({
                topicId: 'chat.message.v1',
                resourceId: 'expired-1',
                contextId: 'ctx-1'
            })
        ).toBeUndefined();
        expect(await queue.deleteExpired()).toBe(0);

        const active = await queue.reserveEntries({ typeIds: new Set(['chat.message.v1']), statusIds: new Set([EntityStatus.NEW]), reservationInput: 10 });

        expect(active.size).toBe(1);
    });

    it('applies the exact millisecond delay when retry entries are released', async () => {
        const queue = new InMemoryQueueBox();
        const entry = createEntry('chat.private-text.v1', 'retry-1', {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        await queue.enqueue(entry);

        const released = firstValue(
            await queue.releaseEntries([{ entry: { ...entry, db: FIRST_ROW }, disposition: { status: EntityStatus.RETRY, delayMs: 37 } }])
        );

        expect(released.status).toBe(EntityStatus.RETRY);
        expect(released.dequeueAudit.endTs).toBeDefined();
        expect(released.dequeueAudit.nextTs).toBeDefined();

        const delayMs = released.dequeueAudit
            .endTs!.until(released.dequeueAudit.nextTs!)
            .total({ unit: 'milliseconds' });
        expect(delayMs).toBe(37);
        expect((await queue.getItem(entry.key))?.dequeueAudit.endTs?.toString())
            .toBe(released.dequeueAudit.endTs?.toString());
        expect((await queue.getItem(entry.key))?.dequeueAudit.nextTs?.toString())
            .toBe(released.dequeueAudit.nextTs?.toString());
    });

    it('commits one batch whose three entries each carry their own disposition', async () => {
        const queue = new InMemoryQueueBox();
        const completed = createEntry('chat.private-text.v1', 'mixed-completed', {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        const retried = createEntry('chat.private-text.v1', 'mixed-retry', {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        const deferred = createEntry('chat.private-text.v1', 'mixed-not-ready', {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        await queue.enqueue(completed);
        await queue.enqueue(retried);
        await queue.enqueue(deferred);

        const released = byResourceId(
            await queue.releaseEntries([
                { entry: { ...completed, db: FIRST_ROW }, disposition: { status: EntityStatus.COMPLETED, delayMs: null } },
                { entry: { ...retried, db: SECOND_ROW }, disposition: { status: EntityStatus.RETRY, delayMs: 37 } },
                {
                    entry: { ...deferred, db: THIRD_ROW },
                    disposition: { status: EntityStatus.RETRY, delayMs: 5_000, reason: 'not-ready' }
                }
            ])
        );

        expect(released.get('mixed-completed')).toMatchObject({ status: EntityStatus.COMPLETED });
        expect(released.get('mixed-retry')).toMatchObject({ status: EntityStatus.RETRY });
        expect(released.get('mixed-not-ready')).toMatchObject({ status: EntityStatus.RETRY });
        expect(toReleaseDelayMs(released.get('mixed-retry')!)).toBe(37);
        expect(toReleaseDelayMs(released.get('mixed-not-ready')!)).toBe(5_000);
        // A terminal release leaves no next attempt at all, so the batch cannot have shared one disposition.
        expect(released.get('mixed-completed')!.dequeueAudit.nextTs).toBeUndefined();
        expect((await queue.getItem(retried.key))?.dequeueAudit.nextTs?.toString())
            .toBe(released.get('mixed-retry')!.dequeueAudit.nextTs?.toString());
        expect((await queue.getItem(deferred.key))?.dequeueAudit.nextTs?.toString())
            .toBe(released.get('mixed-not-ready')!.dequeueAudit.nextTs?.toString());
    });

    it('rejects a stale release without overwriting a newer reservation', async () => {
        const queue = new InMemoryQueueBox();
        const current = createEntry('chat.private-text.v1', 'stale-release', {
            status: EntityStatus.RESERVED,
            attempts: 2
        });
        const stale = {
            ...current,
            db: FIRST_ROW,
            dequeueAudit: {
                ...current.dequeueAudit,
                attempts: 1
            }
        };
        await queue.enqueue(current);

        await expect(queue.releaseEntries([{ entry: stale, disposition: { status: EntityStatus.RETRY, delayMs: 1 } }]))
            .rejects.toMatchObject({ code: 'resource-inbox-lost-reservation' });

        expect(await queue.getItem(current.key)).toMatchObject({
            status: EntityStatus.RESERVED,
            dequeueAudit: { attempts: 2 }
        });
    });

    it('rejects releasing an AppInbox reservation its handler already finalized', async () => {
        const queue = new InMemoryQueueBox();
        const reserved = createEntry(EnqueuedType.APP_INBOX, 'atomic-success', {
            status: EntityStatus.RESERVED,
            attempts: 7
        });
        await queue.enqueue({ ...reserved, status: EntityStatus.COMPLETED });

        await expect(
            queue.releaseEntries([{
                entry: { ...reserved, db: FIRST_ROW },
                disposition: { status: EntityStatus.COMPLETED, delayMs: null }
            }])
        ).rejects.toMatchObject({ code: 'resource-inbox-lost-reservation' });
        expect(await queue.getItem(reserved.key)).toMatchObject({
            status: EntityStatus.COMPLETED,
            dequeueAudit: { attempts: 7 }
        });
    });

    it('reclaims only live stale exhausted AppInbox reservations for finalization', async () => {
        const queue = new InMemoryQueueBox();
        const staleStart = Temporal.Now.instant().subtract({ minutes: 6 });
        const exhausted = createEntry(EnqueuedType.APP_INBOX, 'recover-exhaustion', {
            status: EntityStatus.RESERVED,
            attempts: 20,
            startTs: staleStart
        });
        await queue.enqueue(exhausted);
        await queue.enqueue(createEntry(EnqueuedType.APP_OUTBOX, 'wrong-type', {
            status: EntityStatus.RESERVED,
            attempts: 20,
            startTs: staleStart
        }));
        await queue.enqueue(createEntry(EnqueuedType.APP_INBOX, 'expired', {
            status: EntityStatus.RESERVED,
            attempts: 20,
            startTs: staleStart,
            expiryTs: Temporal.Now.instant().subtract({ seconds: 1 })
        }));

        const recovered = await queue.reserveRetryExhaustionFinalizations(
            new Set([EnqueuedType.APP_INBOX]),
            {
                maxAttempts: 20,
                maxToReserve: 10,
                staleAfterMs: 5 * 60 * 1000
            }
        );

        expect([...recovered.values()]).toEqual([
            expect.objectContaining({
                entry: expect.objectContaining({
                    key: exhausted.key,
                    status: EntityStatus.RESERVED,
                    dequeueAudit: expect.objectContaining({ attempts: 21 })
                }),
                selectedDueTs: staleStart
            })
        ]);
        expect(
            (await queue.reserveRetryExhaustionFinalizations(
                new Set([EnqueuedType.APP_INBOX]),
                {
                    maxAttempts: 20,
                    maxToReserve: 10,
                    staleAfterMs: 5 * 60 * 1000
                }
            )).size
        ).toBe(0);
    });

    it('finalizes only the exhausted reservation among completed rows it retains, which stay retained', async () => {
        const queue = new InMemoryQueueBox();
        queue.retainCompletedUntilExpiry({ typeIds: [EnqueuedType.APP_INBOX], topicIds: [] });
        const staleStart = Temporal.Now.instant().subtract({ minutes: 6 });
        const completed = Array.from({ length: RETAINED_COMPLETED_ROWS }, (_, index) =>
            createEntry(EnqueuedType.APP_INBOX, `completed-${index}`, {
                status: EntityStatus.COMPLETED,
                attempts: 20,
                startTs: staleStart
            }));
        for (const entry of completed) {
            await queue.enqueue(entry);
        }
        const exhausted = createEntry(EnqueuedType.APP_INBOX, 'exhausted', {
            status: EntityStatus.RESERVED,
            attempts: 20,
            startTs: staleStart
        });
        await queue.enqueue(exhausted);

        const recovered = await queue.reserveRetryExhaustionFinalizations(
            new Set([EnqueuedType.APP_INBOX]),
            { maxAttempts: 20, maxToReserve: 10, staleAfterMs: 5 * 60 * 1000 }
        );

        expect([...recovered.values()].map(({ entry }) => entry.key)).toEqual([exhausted.key]);
        expect(completed.map((entry) => queue.peek(toKeyAsString(entry.key))?.status))
            .toEqual(completed.map(() => EntityStatus.COMPLETED));
    });

    it('skips poison finalization generations without consuming a valid bounded batch', async () => {
        const queue = new InMemoryQueueBox();
        const poison = createEntry(EnqueuedType.APP_INBOX, '000-overflow', {
            status: EntityStatus.RESERVED,
            attempts: Number.MAX_SAFE_INTEGER,
            startTs: Temporal.Now.instant().subtract({ minutes: 6 })
        });
        const valid = createEntry(EnqueuedType.APP_INBOX, 'zzz-valid', {
            status: EntityStatus.RESERVED,
            attempts: 20,
            startTs: Temporal.Now.instant().subtract({ minutes: 6 })
        });
        await queue.enqueue(poison);
        await queue.enqueue(valid);

        const selected = await queue.reserveRetryExhaustionFinalizations(
            new Set([EnqueuedType.APP_INBOX]),
            {
                maxAttempts: 20,
                maxToReserve: 1,
                staleAfterMs: 5 * 60 * 1000
            }
        );

        expect(firstValue(selected).entry).toMatchObject({
            key: valid.key,
            dequeueAudit: { attempts: 21 }
        });
        expect((await queue.getItem(poison.key))?.dequeueAudit.attempts)
            .toBe(Number.MAX_SAFE_INTEGER);
    });

    it('does not advertise finalization work when only poison generations remain', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry(EnqueuedType.APP_INBOX, 'overflow-only', {
            status: EntityStatus.RESERVED,
            attempts: Number.MAX_SAFE_INTEGER,
            startTs: Temporal.Now.instant().subtract({ minutes: 6 })
        }));

        await expect(queue.isAnyEntryToLock(
            new Set([EnqueuedType.APP_INBOX]),
            {
                maxAttempts: 20,
                finalizationStaleAfterMs: 5 * 60 * 1000,
                reservationLeaseMs: 5 * 60 * 1000,
                staleDueThresholdMs: 30_000
            }
        )).resolves.toBe(false);
    });

    it('rolls back the whole memory release batch when one reservation is stale', async () => {
        const queue = new InMemoryQueueBox();
        const first = createEntry('chat.private-text.v1', 'batch-current', {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        const second = createEntry('chat.private-text.v1', 'batch-stale', {
            status: EntityStatus.RESERVED,
            attempts: 2
        });
        await queue.enqueue(first);
        await queue.enqueue(second);

        await expect(queue.releaseEntries([{ entry: { ...first, db: FIRST_ROW }, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }, {
            entry: {
                ...second,
                db: SECOND_ROW,
                dequeueAudit: { ...second.dequeueAudit, attempts: 1 }
            },
            disposition: { status: EntityStatus.COMPLETED, delayMs: null }
        }])).rejects.toMatchObject({
            code: 'resource-inbox-lost-reservation'
        });

        expect((await queue.getItem(first.key))?.status).toBe(EntityStatus.RESERVED);
        expect((await queue.getItem(second.key))?.dequeueAudit.attempts).toBe(2);
    });

    it.each(
        [
            ['retry without delay', { status: EntityStatus.RETRY, delayMs: null }],
            ['retry with zero delay', { status: EntityStatus.RETRY, delayMs: 0 }],
            ['retry with fractional delay', { status: EntityStatus.RETRY, delayMs: 1.5 }],
            ['terminal with delay', { status: EntityStatus.COMPLETED, delayMs: 1 }],
            ['unsupported status', { status: EntityStatus.RESERVED, delayMs: null }]
        ] as const
    )('atomically rejects invalid memory release disposition: %s', async (
        _scenario,
        disposition
    ) => {
        const queue = new InMemoryQueueBox();
        const first = createEntry('chat.private-text.v1', `invalid-first-${_scenario}`, {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        const second = createEntry('chat.private-text.v1', `invalid-second-${_scenario}`, {
            status: EntityStatus.RESERVED,
            attempts: 1
        });
        await queue.enqueue(first);
        await queue.enqueue(second);

        await expect(queue.releaseEntries([{ entry: first, disposition: disposition as never }, { entry: second, disposition: disposition as never }]))
            .rejects.toMatchObject({ code: 'resource-inbox-invalid-release-disposition' });

        expect((await queue.getItem(first.key))?.status).toBe(EntityStatus.RESERVED);
        expect((await queue.getItem(second.key))?.status).toBe(EntityStatus.RESERVED);
    });

    it('uses a custom two-attempt reservation budget', async () => {
        const queue = new InMemoryQueueBox();
        const exhausted = createEntry('chat.private-text.v1', 'attempt-3', {
            status: EntityStatus.RETRY,
            attempts: 2,
            nextTs: Temporal.Now.instant().subtract({ seconds: 1 })
        });
        await queue.enqueue(exhausted);

        const reserved = await queue.reserveEntries({
            typeIds: new Set([exhausted.typeId]),
            statusIds: new Set([EntityStatus.RETRY]),
            reservationInput: { maxToReserve: 1, maxAttempts: 2 }
        });

        expect(reserved.size).toBe(0);
        expect((await queue.getItem(exhausted.key))?.dequeueAudit.attempts).toBe(2);
    });

    it.each(
        [
            ['ordinary retry', {
                status: EntityStatus.RETRY,
                nextTs: Temporal.Now.instant().subtract({ seconds: 1 })
            }],
            ['timed out reservation', {
                status: EntityStatus.RESERVED,
                startTs: Temporal.Now.instant().subtract({ minutes: 10 })
            }]
        ] as const
    )('does not advertise exhausted %s work', async (_lane, entryOptions) => {
        const queue = new InMemoryQueueBox();
        const exhausted = createEntry('chat.private-text.v1', `advertise-${_lane}`, {
            ...entryOptions,
            attempts: 2
        });
        await queue.enqueue(exhausted);

        const advertised = await queue.isAnyEntryToLock(
            new Set([exhausted.typeId]),
            {
                maxAttempts: 2,
                finalizationStaleAfterMs: 5 * 60 * 1000,
                reservationLeaseMs: 5 * 60 * 1000,
                staleDueThresholdMs: 30_000
            }
        );
        const reserved = entryOptions.status === EntityStatus.RETRY
            ? await queue.reserveEntries({
                typeIds: new Set([exhausted.typeId]),
                statusIds: new Set([EntityStatus.RETRY]),
                reservationInput: { maxToReserve: 1, maxAttempts: 2 }
            })
            : await queue.reserveTimeoutEntries({
                typeIds: new Set([exhausted.typeId]),
                reservationInput: { maxToReserve: 1, maxAttempts: 2 },
                timeSinceStartTs: Temporal.Duration.from({ minutes: 5 })
            });

        expect(advertised).toBe(false);
        expect(reserved.size).toBe(0);
    });

    it('increments memory timeout recovery attempts and enforces its budget', async () => {
        const queue = new InMemoryQueueBox();
        const oldStartTs = Temporal.Now.instant().subtract({ minutes: 10 });
        const recoverable = createEntry('chat.private-text.v1', 'timeout-2', {
            status: EntityStatus.RESERVED,
            attempts: 1,
            startTs: oldStartTs
        });
        await queue.enqueue(recoverable);

        const reclaimed = await queue.reserveTimeoutEntries({
            typeIds: new Set([recoverable.typeId]),
            reservationInput: { maxToReserve: 1, maxAttempts: 2 },
            timeSinceStartTs: Temporal.Duration.from({ minutes: 5 })
        });

        expect(firstValue(reclaimed).dequeueAudit.attempts).toBe(2);
        expect(firstValue(reclaimed).dequeueAudit.startTs?.toString())
            .not.toBe(oldStartTs.toString());
        expect(firstValue(reclaimed).dequeueAudit.endTs).toBeUndefined();

        expect(
            (await queue.reserveTimeoutEntries({
                typeIds: new Set([recoverable.typeId]),
                reservationInput: { maxToReserve: 1, maxAttempts: 2 },
                timeSinceStartTs: Temporal.Duration.from({ milliseconds: 0 })
            })).size
        ).toBe(0);
    });

    it('returns fairness metadata separately from the canonical reserved entry', async () => {
        const queue = new InMemoryQueueBox();
        const selectedDueTs = Temporal.Now.instant().subtract({ seconds: 31 });
        const overdue = createEntry('chat.private-text.v1', 'fairness-contract', {
            status: EntityStatus.RETRY,
            attempts: 1,
            startTs: Temporal.Now.instant().subtract({ minutes: 1 }),
            endTs: Temporal.Now.instant().subtract({ seconds: 40 }),
            nextTs: selectedDueTs
        });
        await queue.enqueue(overdue);

        const selected = firstValue(
            await queue.reserveOverdueRetryEntries(
                new Set([overdue.typeId]),
                30_000,
                1
            )
        );

        expect(selected.selectedDueTs.toString()).toBe(selectedDueTs.toString());
        expect(selected.entry.status).toBe(EntityStatus.RESERVED);
        expect(selected.entry.dequeueAudit.nextTs).toBeUndefined();
        expect((await queue.getItem(overdue.key))?.dequeueAudit.nextTs).toBeUndefined();
    });

    it('claims a retry as overdue only its threshold after its due time on the queue\'s own clock', async () => {
        const thresholdMs = 30_000;
        const storeNow = Temporal.Instant.fromEpochMilliseconds(Date.now() + 3_600_000);
        const queue = new InMemoryQueueBox(new Map(), () => storeNow);
        for (const [resourceId, dueAgoMs] of [['short-of-threshold', thresholdMs - 1], ['at-threshold', thresholdMs]] as const) {
            await queue.enqueue(createEntry('chat.private-text.v1', resourceId, {
                status: EntityStatus.RETRY,
                attempts: 1,
                nextTs: storeNow.subtract({ milliseconds: dueAgoMs })
            }));
        }

        const selected = await queue.reserveOverdueRetryEntries(
            new Set(['chat.private-text.v1']),
            thresholdMs,
            { maxToReserve: 2, maxAttempts: 20, maxToScan: 2 }
        );

        expect([...selected.values()].map(({ entry }) => entry.key.resourceId)).toEqual(['at-threshold']);
    });

    it('reclaims no lapsed reservation of an excluded context', async () => {
        const queue = new InMemoryQueueBox();
        const lapsed = createEntry('chat.private-text.v1', 'held-context', {
            status: EntityStatus.RESERVED,
            attempts: 1,
            startTs: Temporal.Now.instant().subtract({ minutes: 10 })
        });
        await queue.enqueue(lapsed);
        const request = {
            typeIds: new Set([lapsed.typeId]),
            reservationInput: { maxToReserve: 1, maxAttempts: 20 },
            timeSinceStartTs: Temporal.Duration.from({ minutes: 5 })
        };

        expect((await queue.reserveTimeoutEntries({ ...request, excludedContextIds: new Set([lapsed.key.contextId]) })).size).toBe(0);
        expect((await queue.reserveTimeoutEntries(request)).size).toBe(1);
    });

    it('claims no overdue retry of an excluded context', async () => {
        const queue = new InMemoryQueueBox();
        const overdue = createEntry('chat.private-text.v1', 'held-context', {
            status: EntityStatus.RETRY,
            attempts: 1,
            startTs: Temporal.Now.instant().subtract({ minutes: 1 }),
            endTs: Temporal.Now.instant().subtract({ seconds: 40 }),
            nextTs: Temporal.Now.instant().subtract({ seconds: 31 })
        });
        await queue.enqueue(overdue);
        const options = { maxToReserve: 1, maxAttempts: 20, maxToScan: 1 };

        expect(
            (await queue.reserveOverdueRetryEntries(
                new Set([overdue.typeId]),
                30_000,
                { ...options, excludedContextIds: new Set([overdue.key.contextId]) }
            )).size
        ).toBe(0);
        expect((await queue.reserveOverdueRetryEntries(new Set([overdue.typeId]), 30_000, options)).size).toBe(1);
    });
});

function createEntry(
    typeId: string,
    resourceId: string,
    options: QueueEntryTestOptions = {}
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
            createdTs: options.createdTs ?? Temporal.Now.plainDateTimeISO(),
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

function byResourceId(released: Map<Key, ResourceEntry>): Map<string, ResourceEntry> {
    return new Map([...released.values()].map((entry) => [entry.key.resourceId, entry]));
}

function toReleaseDelayMs(released: ResourceEntry): number {
    return released.dequeueAudit.endTs!.until(released.dequeueAudit.nextTs!).total({ unit: 'milliseconds' });
}

function firstValue<K, V>(map: Map<K, V>): V {
    const first = map.values().next().value;
    if (first === undefined) {
        throw new Error('Expected at least one map value');
    }
    return first;
}
