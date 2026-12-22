import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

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

describe('an in-memory queue row restored with its number', () => {
    it('keeps every later row above it', async () => {
        const queue = new InMemoryQueueBox();
        await queue.enqueue({ ...createEntry('restored'), db: { id: '40' } });

        await queue.enqueue(createEntry('later'));

        expect((await queue.getItem(createEntry('later').key))?.db?.id).toBe('41');
    });
});
