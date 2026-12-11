import { afterAll, beforeAll, describe, expect } from 'vitest';

import { describeALInboundDeliveryCompletionGuardContract } from '../../../shared/alm/inbound/al-inbound-delivery-completion-guard-contract.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresInboundBackendStores } from './test-support/create-postgres-inbound-admission-store.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const RUN_ID = `al-inbound-delivery-completion-guard-${crypto.randomUUID()}`;

// The completion's write reads the stored slot inside its own transaction, so another writer's rewrite reaches it.
describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL inbound delivery completion guard', () => {
    let sql: PostgresSql | undefined;

    beforeAll(async () => {
        sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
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

    describeALInboundDeliveryCompletionGuardContract({
        label: 'PostgreSQL',
        createStores: async (caseNamespace) => {
            const namespace = `${RUN_ID}-${caseNamespace}`;
            return { ...createPostgresInboundBackendStores(sql!, namespace), namespace };
        }
    });
});
