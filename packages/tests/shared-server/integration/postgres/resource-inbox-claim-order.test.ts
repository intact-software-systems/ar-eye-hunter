import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ResourceInboxContextClaim } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

interface InvertedRows {
    readonly olderRowId: bigint;
    readonly youngerRowId: bigint;
}

describe('Postgres resource inbox NEW claim order', () => {
    // The row-id sequence caches a block per session, so an older row can hold a higher id than a younger one.
    postgresIt('claims the older NEW row first when a younger row drew a lower id from another session', async () => {
        await withInvertedRows(async (storage, rows) => {
            expect(rows.youngerRowId).toBeLessThan(rows.olderRowId);

            const claimed = await createQueue(storage.sql).reserveEntries({
                typeIds: new Set([EnqueuedType.APP_INBOX]),
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: 1
            });

            expect([...claimed.values()].map((entry) => entry.key.resourceId)).toEqual(['older']);
        });
    });

    postgresIt('names the older NEW row its context head when a younger row drew a lower id from another session', async () => {
        await withInvertedRows(async (storage) => {
            const contextClaim: ResourceInboxContextClaim = { excludedContextIds: new Set() };

            const claimed = await createQueue(storage.sql).reserveEntries({
                typeIds: new Set([EnqueuedType.APP_INBOX]),
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: 2,
                contextClaim
            });

            expect([...claimed.values()].map((entry) => entry.key.resourceId)).toEqual(['older']);
        });
    });

    // The creation clock's sub-millisecond digits are not monotonic, so the second row may read earlier within the ms.
    postgresIt('claims two NEW rows created in one millisecond in row-id order', async () => {
        const storage = await createResourceInboxTestStorage('resource_inbox_claim_order', 1);
        try {
            const queue = createQueue(storage.sql);
            const millisecond = Temporal.Instant.fromEpochMilliseconds(Date.now());
            await queue.enqueue(toAppInboxEntry('first', millisecond.add({ microseconds: 900 })));
            await queue.enqueue(toAppInboxEntry('second', millisecond.add({ microseconds: 100 })));

            const claimed = await queue.reserveEntries({
                typeIds: new Set([EnqueuedType.APP_INBOX]),
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: 1
            });

            expect([...claimed.values()].map((entry) => entry.key.resourceId)).toEqual(['first']);
        }
        finally {
            await storage.close();
        }
    });
});

function toAppInboxEntry(resourceId: string, createdAt: Temporal.Instant): ResourceEntry {
    const route = { topicId: 'app-inbox.test', resourceId, contextId: 'context-1' };
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-1',
        route,
        toPeerId: 'server-1',
        typeId: 'app-inbox.test.v1',
        resource: { resourceId },
        options: {
            ttlMs: 60_000
        }
    });
    return QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.APP_INBOX, createdAt);
}

/**
 * The inbox sequence hands out one id at a time, so two sessions no longer hold interleaved id blocks. The younger row
 * is given the lower of two drawn ids outright: an id order that disagrees with the rows' ages.
 */
async function withInvertedRows(
    verify: (storage: ResourceInboxTestStorage, rows: InvertedRows) => Promise<void>
): Promise<void> {
    const storage = await createResourceInboxTestStorage('resource_inbox_claim_order', 2);
    try {
        const [lower, higher] = await storage.sql<{ id: string; }[]>`
            select nextval('trans_inbox_seq')::text as id from generate_series(1, 2)`;
        const older = await insertNewRow(storage.sql, { resourceId: 'older', createdAgoSeconds: 10, rowId: BigInt(higher!.id) });
        const younger = await insertNewRow(storage.sql, { resourceId: 'younger', createdAgoSeconds: 5, rowId: BigInt(lower!.id) });
        await verify(storage, { olderRowId: older, youngerRowId: younger });
    }
    finally {
        await storage.close();
    }
}

interface NewRow {
    readonly resourceId: string;
    readonly createdAgoSeconds: number;
    readonly rowId: bigint;
}

async function insertNewRow(
    sql: PSqlSql,
    { resourceId, createdAgoSeconds, rowId }: NewRow
): Promise<bigint> {
    const rows = await sql<{ ri_row_id: bigint; }[]>`
        insert into resource_inbox (ri_row_id, ri_resource_id, ri_topic_id, ri_resource, ri_type_id, ri_status,
            fk_ext_bank_id, system_date, created_by, created_ts, expire_ts, ri_attempts)
        values (${rowId.toString()}::bigint, ${resourceId}, 'app-inbox.test', ${JSON.stringify({ resourceId })}, ${EnqueuedType.APP_INBOX},
            ${EntityStatus.NEW}, 'context-1', '2026-10-21', 'server-1',
            (now() at time zone 'UTC') - (${createdAgoSeconds}::int * interval '1 second'),
            (now() at time zone 'UTC') + interval '1 day', 0)
        returning ri_row_id`;
    return BigInt(rows[0].ri_row_id);
}

function createQueue(sql: PSqlSql): PSqlQueueBox {
    return new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
}
