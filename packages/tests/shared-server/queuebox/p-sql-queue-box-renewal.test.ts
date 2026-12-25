import { Temporal } from '@js-temporal/polyfill';
import { afterEach, expect, it } from 'vitest';

import { PSqlFragment } from '@shared-server/postgres/p-sql-fragment.ts';
import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { describeALWorkClaimLapseReleaseContract } from '../../shared/alm/work/al-work-claim-lapse-release-contract.ts';
import { describeQueueReservationRenewalContract, type RenewalQueue } from '../../shared/queuebox/queue-reservation-renewal-contract.ts';
import { createPSqlRenewalQueue } from './p-sql-renewal-queue.ts';
import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from './resource-inbox-test-storage.ts';

const openStorages: ResourceInboxTestStorage[] = [];

afterEach(async () => {
    await Promise.all(openStorages.splice(0).map(async (storage) => await storage.close()));
});

async function createPGliteRenewalQueue(): Promise<RenewalQueue> {
    const storage = await createResourceInboxTestStorage('queuebox_renewal', 1, 'memory');
    openStorages.push(storage);
    return createPSqlRenewalQueue(storage.sql);
}

describeQueueReservationRenewalContract('PGlite', createPGliteRenewalQueue);

describeALWorkClaimLapseReleaseContract('PGlite', createPGliteRenewalQueue);

interface CapturedStatement {
    readonly text: string;
    readonly plannedPerExecution: boolean;
}

/** Records every statement and every transaction opened, and answers each statement with no rows. */
function createStatementCapture(): { readonly statements: CapturedStatement[]; readonly sql: PSqlSql; } {
    const statements: CapturedStatement[] = [];
    function sql<Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    function sql(values: readonly PSqlParameter[]): object;
    function sql<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[]
    ): Promise<Result> | object {
        if (!('raw' in stringsOrValues)) {
            return stringsOrValues;
        }
        statements.push({
            text: stringsOrValues.join('?').replace(/\s+/g, ' ').trim(),
            plannedPerExecution: PSqlFragment.getPlannedPerExecutionText(stringsOrValues) !== undefined
        });
        return Promise.resolve([] as Result);
    }
    sql.begin = async <Result>(write: (transaction: PSqlSql) => Promise<Result>): Promise<Result> => {
        statements.push({ text: 'begin', plannedPerExecution: false });
        return await write(sql);
    };
    return { statements, sql };
}

function createReservedEntry(resourceId: string, rowId: string): ResourceEntry {
    const createdAt = Temporal.Now.zonedDateTimeISO('UTC');
    return {
        key: { topicId: 'renewal.v1', resourceId, contextId: 'renewal-context' },
        typeId: 'renewal.v1',
        resource: resourceId,
        status: EntityStatus.RESERVED,
        audit: {
            date: createdAt.toPlainTime(),
            createdBy: 'renewal',
            createdTs: createdAt.toPlainDateTime(),
            expiryTs: NEVER_EXPIRE_TS
        },
        dequeueAudit: { startTs: Temporal.Now.instant(), attempts: 1 },
        db: { id: rowId }
    };
}

function createCapturedQueue(): { readonly statements: CapturedStatement[]; readonly queue: PSqlQueueBox; } {
    const { statements, sql } = createStatementCapture();
    return { statements, queue: new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant) };
}

it('a PostgreSQL renewal of no reservations sends no statement', async () => {
    const { statements, queue } = createCapturedQueue();

    await queue.renewReservations([], Temporal.Duration.from({ milliseconds: 10_000 }));

    expect(statements).toEqual([]);
});

it('a PostgreSQL renewal of several reservations is one autocommit statement, planned on every execution', async () => {
    const { statements, queue } = createCapturedQueue();

    await queue.renewReservations(
        [createReservedEntry('a', '1'), createReservedEntry('b', '2'), createReservedEntry('c', '3')],
        Temporal.Duration.from({ milliseconds: 10_000 })
    );

    expect(statements.map(({ text, plannedPerExecution }) => ({
        renewsStart: text.startsWith('update resource_inbox set start_ts = now() at time zone \'UTC\''),
        outlivesBound: text.includes('and resource_inbox.expire_ts > (now() at time zone \'UTC\') + ? * interval \'1 millisecond\''),
        plannedPerExecution
    }))).toEqual([{ renewsStart: true, outlivesBound: true, plannedPerExecution: true }]);
});
