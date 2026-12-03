import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

export interface WaitForPostgresRunRowStatusInput {
    readonly sql: PSqlSql;
    readonly namespace: string;
    /** The run's one row in the namespace is the one whose key carries the run id. */
    readonly runId: string;
    readonly status: string;
}

/** Polls until the run's row in the namespace stores the status, for work another worker commits. */
export async function waitForPostgresRunRowStatus(input: WaitForPostgresRunRowStatusInput): Promise<void> {
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
        const [row] = await input.sql<Array<{ status: string | null; }>>`
            select store_value::jsonb ->> 'status' as status
            from runtime_state_store
            where store_namespace = ${input.namespace} and store_key like ${`%${input.runId}%`}
        `;
        if (row?.status === input.status) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`The run's ${input.namespace} row never stored status ${input.status}`);
}
