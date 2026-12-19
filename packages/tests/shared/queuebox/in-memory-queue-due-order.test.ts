import { expect, it } from 'vitest';

import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { claimDue, toResourceIds } from './queue-due-order-contract.ts';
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

function createQueueAt(): InMemoryQueueBox {
    return new InMemoryQueueBox(new Map(), () => DUE_NOW);
}

describeQueueDueOrderInjectedClockAndSpentAttemptCases('memory', async () => createQueueAt());
describeQueueDueOrderStoreCases('memory', async () => createQueueAt());
describeQueueReservedDueOrderCases('memory', async () => createQueueAt());
describeQueueDueOrderExpiredReadBoundCases('memory', async (_name, now) => new InMemoryQueueBox(new Map(), now));

it('places an undated row among dated rows by its creation instant, ties in arrival order', async () => {
    const queue = createQueueAt();
    await queue.enqueue(createDueEntry('b-tie', { nextTs: DUE_CREATED_AT }));
    await queue.enqueue(createDueEntry('c-later', { nextTs: DUE_CREATED_AT.add({ seconds: 1 }) }));
    await queue.enqueue(createDueEntry('a-undated', { nextTs: undefined }));
    await queue.enqueue(createDueEntry('d-earlier', { nextTs: DUE_CREATED_AT.subtract({ seconds: 1 }) }));

    const page = await queue.readWorkPage({
        typeId: DUE_TYPE_ID,
        status: EntityStatus.NEW,
        maxToRead: 16,
        order: 'due',
        cursor: null
    });
    const claimed = await claimDue(queue, { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 16 });

    const expected = ['d-earlier', 'b-tie', 'a-undated', 'c-later'];
    expect({ page: toResourceIds(page.entries), claimed: toResourceIds(claimed) })
        .toEqual({ page: expected, claimed: expected });
});

it('a claim that names no RETRY still takes its rows in creation order', async () => {
    const queue = createQueueAt();
    await queue.enqueue(createDueEntry('young', { nextTs: DUE_NOW.subtract({ seconds: 30 }) }));
    await queue.enqueue(createDueEntry('old', {
        nextTs: DUE_NOW.subtract({ seconds: 10 }),
        createdAt: DUE_CREATED_AT.subtract({ seconds: 5 })
    }));

    const claimed = await queue.reserveEntries({
        typeIds: new Set([DUE_TYPE_ID]),
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: 1
    });

    expect(toResourceIds(claimed.values())).toEqual(['old']);
});

it('a release batch that names one reservation twice leaves the row once in the due order', async () => {
    // The index is told the type and status a key is held under. A batch's second write of one key, told the
    // status the row had before the batch, found no place to remove and placed the row a second time.
    const queue = createQueueAt();
    await queue.enqueue(createDueEntry('a', { nextTs: undefined }));
    const [reserved] = await claimDue(queue, { typeIds: new Set([DUE_TYPE_ID]), maxToReserve: 1 });
    const release = { entry: reserved, disposition: { status: EntityStatus.RETRY, delayMs: 1 } } as const;

    await queue.releaseEntries([release, release]);
    const page = await queue.readWorkPage({ typeId: DUE_TYPE_ID, status: EntityStatus.RETRY, maxToRead: 16, order: 'due', cursor: null });

    expect(toResourceIds(page.entries)).toEqual(['a']);
});
