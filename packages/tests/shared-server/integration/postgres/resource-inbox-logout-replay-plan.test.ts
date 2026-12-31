import { describe, expect, it } from 'vitest';

import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlResourceInboxEntryRepository } from '@shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { toAuthSessionContextId } from '@shared-server/rallar-system/auth/inbox/auth-app-inbox-routing.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';

import {
    createResourceInboxTestStorage,
    type ResourceInboxTestStorage
} from '../../queuebox/resource-inbox-test-storage.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

// The logout replay (replayLogoutSessionWithCredentialProof) names the recorded logout by its whole key —
// topic, request id and the session's context id — so it reads the one row through resource_inbox_unique_k.
// This proves the keyed read uses the index.
describe('Postgres logout replay lookup', () => {
    postgresIt('reads the recorded logout by its whole key through the unique index', async () => {
        await withStorage(async (storage) => {
            await storage.sql`
                insert into resource_inbox (ri_resource_id, ri_topic_id, ri_resource, ri_type_id, ri_status,
                    fk_ext_bank_id, system_date, created_by, created_ts, expire_ts, ri_attempts)
                select 'logout-request-' || series, ${AppInboxType.AUTH_SESSION_LOGOUT}, '{}', 'APP_INBOX', 'COMPLETED',
                    'client=client-' || (series % 50) || ':session=session-' || series,
                    '2026-10-21', 'server-1', (now() at time zone 'UTC'), (now() at time zone 'UTC') + interval '1 day', 0
                from generate_series(1, 5000) as series`;
            await storage.sql`analyze resource_inbox`;
            const explained: string[] = [];
            const entries = new PSqlResourceInboxEntryRepository(toExplainingSql(storage.sql, explained), () => new Date());

            await entries.findByKey(toAppQueueKey({
                topicId: AppInboxType.AUTH_SESSION_LOGOUT,
                resourceId: 'logout-request-1',
                contextId: toAuthSessionContextId('client-1', 'session-1')
            }));

            expect(explained).toHaveLength(1);
            expect(explained[0]).toContain('resource_inbox_unique_k');
        });
    });
});

async function withStorage(verify: (storage: ResourceInboxTestStorage) => Promise<void>): Promise<void> {
    const storage = await createResourceInboxTestStorage('resource_inbox_logout_replay_plan');
    try {
        await verify(storage);
    }
    finally {
        await storage.close();
    }
}

/** Runs each statement under `explain` instead, keeps the plan text, and answers no rows. */
function toExplainingSql(source: PSqlSql, explained: string[]): PSqlSql {
    function explaining<Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    function explaining(values: readonly PSqlParameter[]): object;
    function explaining<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): Promise<Result> | object {
        if (!Object.hasOwn(stringsOrValues, 'raw')) {
            return source(stringsOrValues as readonly PSqlParameter[]);
        }
        const strings = stringsOrValues as TemplateStringsArray;
        const explainStrings = [`explain ${strings[0]}`, ...strings.slice(1)];
        const template = Object.assign(explainStrings, { raw: explainStrings });
        return source<{ 'QUERY PLAN': string; }[]>(template, ...values).then((plan) => {
            explained.push(plan.map((row) => row['QUERY PLAN']).join('\n'));
            return [] as Result;
        });
    }
    return Object.assign(explaining, { begin: source.begin.bind(source) });
}
