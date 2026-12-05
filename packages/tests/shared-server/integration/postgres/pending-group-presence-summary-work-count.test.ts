import { Temporal } from '@js-temporal/polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
    createPSqlResourceInboxRepository,
    type PSqlResourceInboxRepository
} from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { readPendingGroupPresenceSummaryWorkCount } from '@shared-server/rallar-system/group-state/presence/read-pending-group-presence-summary-work-count.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    computeGroupPresenceSummaryEntry,
    type GroupPresenceSummaryWorkData
} from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createPostgresSql, type PostgresSql } from '../../rallar-system/topology/concurrency/postgres-topology-concurrency-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const RUN_ID = `pending-summary-count-${crypto.randomUUID()}`;

describe('Postgres pending presence-summary work count', () => {
    let sql: PostgresSql | undefined;

    beforeAll(async () => {
        if (process.env.RALLAR_POSTGRES_INTEGRATION === '1') {
            sql = await createPostgresSql(requireDatabaseUrl());
        }
    });

    afterAll(async () => {
        if (sql !== undefined) {
            try {
                await deletePostgresRunRows(sql, RUN_ID);
                expect(await readPostgresRunRowCounts(sql, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await sql.end();
            }
        }
    });

    postgresIt('counts a due row of the group while it waits and executes, and none once it completed', async () => {
        const repository = requireRepository();
        const ref = toRunGroupRef('settles');
        const due = await repository.entries.write(computeSummaryEntry(ref, 'due-summary'));
        await repository.entries.write(computeSummaryEntry(toRunGroupRef('other-room'), 'other-summary'));

        expect(await readPendingGroupPresenceSummaryWorkCount(repository.entries, ref)).toBe(1);

        const reserved = (await repository.reservations.startProcessingEntity(due)).right!;
        expect(await readPendingGroupPresenceSummaryWorkCount(repository.entries, ref)).toBe(1);

        expect(
            await repository.finalization.finishReserved(
                reserved.key,
                reserved.dequeueAudit.attempts,
                EntityStatus.COMPLETED,
                new Date()
            )
        ).toBe(true);
        expect(await readPendingGroupPresenceSummaryWorkCount(repository.entries, ref)).toBe(0);
    });

    postgresIt('counts a retry in its backoff, and no failed, expired or other-topic row of the context', async () => {
        const repository = requireRepository();
        const ref = toRunGroupRef('mixed');
        const nowEpochMs = Date.now();
        const failedAt = Temporal.Instant.fromEpochMilliseconds(nowEpochMs);
        await repository.entries.write({
            ...computeSummaryEntry(ref, 'retry-summary'),
            status: EntityStatus.RETRY,
            dequeueAudit: {
                attempts: 1,
                startTs: failedAt,
                endTs: failedAt,
                nextTs: failedAt.add({ seconds: 60 })
            }
        });
        const failing = await repository.entries.write(computeSummaryEntry(ref, 'failed-summary'));
        const reserved = (await repository.reservations.startProcessingEntity(failing)).right!;
        expect(
            await repository.finalization.finishReserved(
                reserved.key,
                reserved.dequeueAudit.attempts,
                EntityStatus.FAILED,
                new Date()
            )
        ).toBe(true);
        await repository.entries.write(computeSummaryEntry(ref, 'expired-summary', nowEpochMs - 120_000));
        const otherTopic = computeSummaryEntry(ref, 'other-topic-summary');
        await repository.entries.write({ ...otherTopic, key: { ...otherTopic.key, topicId: 'app-outbox.other-topic' } });

        expect(await readPendingGroupPresenceSummaryWorkCount(repository.entries, ref)).toBe(1);
    });

    postgresIt('counts nothing for a group that never queued summary work', async () => {
        expect(await readPendingGroupPresenceSummaryWorkCount(requireRepository().entries, toRunGroupRef('idle'))).toBe(0);
    });

    function requireRepository(): PSqlResourceInboxRepository {
        if (sql === undefined) {
            throw new Error('Postgres integration is not enabled');
        }
        return createPSqlResourceInboxRepository(sql, () => new Date());
    }
});

function toRunGroupRef(groupId: string): GroupRef {
    return { applicationId: RUN_ID, workspaceId: 'main', groupId };
}

/** A NEW summary row created at `createdAtEpochMs` that expires a minute later. */
function computeSummaryEntry(ref: GroupRef, commandId: string, createdAtEpochMs = Date.now()): ResourceEntry {
    const work: GroupPresenceSummaryWorkData = {
        effectKind: 'group-presence-summary',
        aggregateRef: ref,
        commandId,
        createdAtEpochMs,
        expireAtEpochMs: createdAtEpochMs + 60_000,
        acceptedCausalRevision: { groupRevision: 2, presenceRevision: 1 },
        event: {
            ...ref,
            eventId: `${commandId}-event`,
            eventType: 'session-connected',
            snapshotVersion: 2,
            causalRevision: { groupRevision: 2, presenceRevision: 1 },
            occurredAtEpochMs: createdAtEpochMs,
            actor: { kind: 'service', serviceId: 'pending-summary-count' },
            reason: null,
            traceId: null,
            requestId: commandId,
            payload: {}
        }
    };
    return computeGroupPresenceSummaryEntry(work, 'pending-summary-count', 'trace-pending-summary-count');
}

function requireDatabaseUrl(): string {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
        throw new Error('DATABASE_URL is required when Postgres integration is enabled');
    }
    return databaseUrl;
}
