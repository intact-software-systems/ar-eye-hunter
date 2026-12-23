import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type Db, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

describe('InMemoryQueueBox row numbers', () => {
    it('gives every inserted row a strictly increasing row number in insert order', async () => {
        const queue = new InMemoryQueueBox();

        await queue.enqueue(createEntry('first'));
        const second = await queue.writeIfAbsent(createEntry('second'));
        queue.writeIfAllObserved([{ expected: undefined, entry: createEntry('third') }]);
        queue.loadIfAbsent([createEntry('fourth')]).publish();

        const numbers = await Promise.all(
            ['first', 'second', 'third', 'fourth'].map(async (resourceId) => Number((await queue.getItem(createEntry(resourceId).key))?.db?.id))
        );
        expect(numbers.every((number) => Number.isSafeInteger(number) && number >= 1)).toBe(true);
        expect(numbers).toEqual([...numbers].sort((left, right) => left - right));
        expect(new Set(numbers).size).toBe(4);
        expect(Number(second.entry.db?.id)).toBe(numbers[1]);
    });

    it('keeps a row\'s number when the row is reserved, released or replaced', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry('kept'));
        const stored = (await queue.getItem(createEntry('kept').key))!;

        const [reserved] = (await queue.reserveEntries({
            typeIds: new Set([stored.typeId]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 1
        })).values();
        const replaced = await queue.replaceIfObserved(reserved!, { ...reserved!, resource: 'replaced' });

        expect(reserved?.db).toEqual(stored.db);
        expect(replaced?.db).toEqual(stored.db);
        expect((await queue.getItem(stored.key))?.db).toEqual(stored.db);
    });

    it('answers a lost insert-if-absent with the stored row and its number', async () => {
        const queue = new InMemoryQueueBox();
        const winner = await queue.writeIfAbsent(createEntry('same'));

        const loser = await queue.writeIfAbsent({ ...createEntry('same'), resource: 'loser' });

        expect(loser).toEqual({ entry: winner.entry, created: false });
    });
});

function createEntry(resourceId: string): ResourceEntry {
    return {
        key: { topicId: 'app-inbox.test', resourceId, contextId: 'context-1' },
        resource: '{}',
        typeId: EnqueuedType.APP_INBOX,
        audit: {
            date: Temporal.PlainTime.from('12:00:00'),
            createdBy: 'sender-1',
            createdTs: Temporal.PlainDateTime.from('2020-01-01T12:00:00'),
            expiryTs: Temporal.Instant.from('9999-12-31T23:59:59Z')
        },
        status: EntityStatus.NEW,
        dequeueAudit: { attempts: 0 }
    };
}

describe('InMemoryQueueBox row numbers and a caller-supplied number', () => {
    it('numbers a new key itself, whatever number the caller sends with it', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry('first'));
        await queue.enqueue(createEntry('second'));

        await queue.enqueue({ ...createEntry('third'), db: { id: '2' } });
        await queue.writeIfAbsent({ ...createEntry('fourth'), db: { id: 'abc' } });
        queue.loadIfAbsent([{ ...createEntry('fifth'), db: { id: '40' } }]).publish();
        await queue.enqueue(createEntry('sixth'));

        expect(await readRowNumbers(queue, ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']))
            .toEqual(['1', '2', '3', '4', '5', '6']);
    });

    it('keeps the stored number when a replacement carries another one', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry('kept'));
        const stored = (await queue.getItem(createEntry('kept').key))!;

        const replaced = await queue.replaceIfObserved(stored, { ...stored, resource: 'replaced', db: { id: '77' } });
        await queue.enqueue({ ...createEntry('kept'), db: { id: '78' } });
        await queue.setItem(stored.key, { ...createEntry('kept'), db: { id: '79' } }, { expireAtTimestamp: Date.now() + 60_000 });

        expect(replaced?.db).toEqual({ id: '1' });
        expect(await readRowNumbers(queue, ['kept'])).toEqual(['1']);
    });
});

describe('InMemoryQueueBox observation of a stored row', () => {
    it.each<[string, Db | undefined]>([
        ['without a number', undefined],
        ['with a number that is not a row number', { id: 'abc' }]
    ])('refuses an observation %s wherever PostgreSQL refuses it', async (_name, db) => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry('observed'));
        const reserved = await reserveOnly(queue);
        const unnumbered = { ...reserved, db };

        await expect(queue.replaceIfObserved(unnumbered, { ...reserved, resource: 'replaced' })).rejects.toThrow(TypeError);
        await expect(queue.renewReservations([unnumbered], Temporal.Duration.from({ seconds: 1 }))).rejects.toThrow(TypeError);
        await expect(
            queue.releaseEntries([{ entry: unnumbered, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }])
        ).rejects.toThrow(TypeError);
        expect(await queue.getItem(reserved.key)).toEqual(reserved);
    });

    it('claims nothing for an observation without a number, as PostgreSQL does', async () => {
        const clock = createClock();
        const queue = new InMemoryQueueBox(undefined, clock.now);
        await queue.enqueue(createEntry('observed'));
        const stored = (await queue.getItem(createEntry('observed').key))!;
        const unnumbered = { ...stored, db: undefined };

        const claimed = await queue.reserveEntries({
            typeIds: new Set([stored.typeId]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 1,
            observedEntries: [unnumbered]
        });
        const reserved = await reserveOnly(queue);
        clock.advance(10);
        const timedOut = await queue.reserveTimeoutEntries({
            typeIds: new Set([stored.typeId]),
            reservationInput: 1,
            timeSinceStartTs: Temporal.Duration.from({ milliseconds: 1 }),
            observedEntries: [{ ...reserved, db: undefined }]
        });

        expect(claimed.size).toBe(0);
        expect(timedOut.size).toBe(0);
    });

    it('matches an observation that carries the stored number at every compare', async () => {
        const clock = createClock();
        const queue = new InMemoryQueueBox(undefined, clock.now);
        await queue.enqueue(createEntry('observed'));
        const reserved = await reserveOnly(queue);

        const renewed = await queue.renewReservations([reserved], Temporal.Duration.from({ seconds: 1 }));
        const [renewedEntry] = renewed.values();
        clock.advance(10);
        const timedOut = await queue.reserveTimeoutEntries({
            typeIds: new Set([reserved.typeId]),
            reservationInput: 1,
            timeSinceStartTs: Temporal.Duration.from({ milliseconds: 1 }),
            observedEntries: [renewedEntry!]
        });
        const [reclaimed] = timedOut.values();
        const released = await queue.releaseEntries([
            { entry: reclaimed!, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }
        ]);

        expect(renewed.size).toBe(1);
        expect(timedOut.size).toBe(1);
        expect([...released.values()].map((entry) => [entry.status, entry.db])).toEqual([[EntityStatus.COMPLETED, { id: '1' }]]);
    });

    it('refuses an observation that carries another row\'s number', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue(createEntry('observed'));
        const reserved = await reserveOnly(queue);
        const other = { ...reserved, db: { id: '2' } };

        expect(await queue.replaceIfObserved(other, { ...reserved, resource: 'replaced' })).toBeNull();
        expect((await queue.renewReservations([other], Temporal.Duration.from({ seconds: 1 }))).size).toBe(0);
        await expect(
            queue.releaseEntries([{ entry: other, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }])
        ).rejects.toMatchObject({ code: 'resource-inbox-lost-reservation' });
    });
});

function createClock(): { now: () => Temporal.Instant; advance: (milliseconds: number) => void; } {
    let nowEpochMs = Temporal.Instant.from('2020-01-01T12:00:00Z').epochMilliseconds;
    return {
        now: () => Temporal.Instant.fromEpochMilliseconds(nowEpochMs),
        advance: (milliseconds) => {
            nowEpochMs += milliseconds;
        }
    };
}

async function reserveOnly(queue: InMemoryQueueBox): Promise<ResourceEntry> {
    const [reserved] = (await queue.reserveEntries({
        typeIds: new Set([EnqueuedType.APP_INBOX]),
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: 1
    })).values();
    if (reserved === undefined) {
        throw new Error('Expected one reserved entry');
    }
    return reserved;
}

async function readRowNumbers(queue: InMemoryQueueBox, resourceIds: readonly string[]): Promise<(string | undefined)[]> {
    return await Promise.all(resourceIds.map(async (resourceId) => (await queue.getItem(createEntry(resourceId).key))?.db?.id));
}
