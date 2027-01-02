import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ResourceInboxTopicPrecedence } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type Key } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

const PRECEDENCE: ResourceInboxTopicPrecedence = {
    precedingTopicId: 'enter',
    waitingTopicId: 'attend',
    contextFamilyDelimiter: ':caller=',
    maxWaitMs: 15_000,
    precedingHoldMs: 10_000
};

describe('a claim with a topic precedence', () => {
    postgresIt.each([EntityStatus.NEW, EntityStatus.RETRY, EntityStatus.RESERVED])(
        'leaves a row queued while its family has a %s row of the preceding topic, and claims every other row',
        async (status) => {
            const queue = await createQueue();
            await queue.add({ topicId: 'enter', contextId: 'room-1:caller=alice' }, 0);
            await queue.setStatus('enter', status);
            await queue.add({ topicId: 'attend', contextId: 'room-1:caller=bob' }, 0);
            await queue.add({ topicId: 'attend', contextId: 'room-10:caller=bob' }, 0);
            await queue.add({ topicId: 'leave', contextId: 'room-1:caller=carol' }, 0);

            expect(await queue.claim(PRECEDENCE)).not.toContain('attend room-1:caller=bob');
            expect(await queue.claim(undefined)).toContain('attend room-1:caller=bob');
            expect(await queue.readUnclaimed()).toEqual(status === EntityStatus.RETRY ? ['enter room-1:caller=alice'] : []);
        }
    );

    postgresIt('claims the row once no preceding row is unfinished', async () => {
        const queue = await createQueue();
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=alice' }, 0);
        await queue.setStatus('enter', EntityStatus.COMPLETED);
        await queue.add({ topicId: 'attend', contextId: 'room-1:caller=bob' }, 0);

        expect(await queue.claim(PRECEDENCE)).toEqual(['attend room-1:caller=bob']);
    });

    postgresIt('claims the row once it has waited the bound, whatever still precedes it', async () => {
        const queue = await createQueue();
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=alice' }, 20);
        await queue.setStatus('enter', EntityStatus.RESERVED);
        await queue.add({ topicId: 'attend', contextId: 'room-1:caller=bob' }, 14);
        await queue.add({ topicId: 'attend', contextId: 'room-1:caller=carol' }, 16);

        expect(await queue.claim(PRECEDENCE)).toEqual(['attend room-1:caller=carol']);
    });

    postgresIt('leaves the preceding rows of a family to the claimer that holds one, which claims more of them', async () => {
        const queue = await createQueue();
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=alice' }, 0);
        expect(await queue.claim(PRECEDENCE)).toEqual(['enter room-1:caller=alice']);
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=bob' }, 0);
        await queue.add({ topicId: 'enter', contextId: 'room-2:caller=bob' }, 0);

        expect(await queue.claim(PRECEDENCE)).toEqual(['enter room-2:caller=bob']);
        expect(await queue.claim(PRECEDENCE, ['room-1:caller=alice'])).toEqual(['enter room-1:caller=bob']);
    });

    postgresIt('claims the preceding rows of a family once another claimer has held one for the bound', async () => {
        const queue = await createQueue();
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=alice' }, 0);
        await queue.claim(PRECEDENCE);
        await queue.add({ topicId: 'enter', contextId: 'room-1:caller=bob' }, 0);

        await queue.setHeldFor('enter', 9);
        expect(await queue.claim(PRECEDENCE)).toEqual([]);
        await queue.setHeldFor('enter', 11);
        expect(await queue.claim(PRECEDENCE)).toEqual(['enter room-1:caller=bob']);
    });
});

interface PrecedenceQueue {
    add(key: Pick<Key, 'topicId' | 'contextId'>, ageSeconds: number): Promise<void>;
    setStatus(topicId: string, status: string): Promise<void>;
    /** Dates the claim of each claimed row of the topic back. */
    setHeldFor(topicId: string, seconds: number): Promise<void>;
    /** Claims up to sixteen NEW context heads for a claimer that holds these contexts, and names each by topic and context. */
    claim(topicPrecedence: ResourceInboxTopicPrecedence | undefined, heldContextIds?: readonly string[]): Promise<readonly string[]>;
    readUnclaimed(): Promise<readonly string[]>;
}

async function createQueue(): Promise<PrecedenceQueue> {
    const storage: ResourceInboxTestStorage = await createResourceInboxTestStorage('resource_inbox_precedence', 1);
    onTestFinished(() => storage.close());
    const { sql } = storage;
    const queue = new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
    return {
        add: async ({ topicId, contextId }, ageSeconds) => {
            const message = newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: { topicId, resourceId: crypto.randomUUID(), contextId },
                toPeerId: 'server-1',
                typeId: 'precedence.test.v1',
                resource: {},
                options: { ttlMs: 60_000 }
            });
            await queue.enqueue(
                QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.APP_INBOX, Temporal.Now.instant().subtract({ seconds: ageSeconds }))
            );
        },
        setStatus: async (topicId, status) => {
            await sql`update resource_inbox set ri_status = ${status} where ri_topic_id = ${topicId}`;
        },
        setHeldFor: async (topicId, seconds) => {
            await sql`
                update resource_inbox set start_ts = (now() at time zone 'UTC') - ${seconds}::float8 * interval '1 second'
                where ri_topic_id = ${topicId} and ri_status = 'RESERVED'
            `;
        },
        claim: async (topicPrecedence, heldContextIds = []) => {
            const claimed = await queue.reserveEntries({
                typeIds: new Set([EnqueuedType.APP_INBOX]),
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: 16,
                contextClaim: { excludedContextIds: new Set(heldContextIds), topicPrecedence }
            });
            return [...claimed.values()].map(({ key }) => `${key.topicId} ${key.contextId}`);
        },
        readUnclaimed: async () => {
            const rows = await sql<{ topic_id: string; context_id: string; }[]>`
                select ri_topic_id as topic_id, fk_ext_bank_id as context_id from resource_inbox
                where ri_status in ('NEW', 'RETRY')
            `;
            return rows.map((row) => `${row.topic_id} ${row.context_id}`);
        }
    };
}
