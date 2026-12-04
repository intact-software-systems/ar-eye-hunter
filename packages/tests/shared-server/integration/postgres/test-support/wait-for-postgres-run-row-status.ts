import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

export interface WaitForPostgresRunRowStatusInput {
    readonly sql: PSqlSql;
    readonly namespace: string;
    /** Names the one row of the namespace: a run id, or the row's own key when the run has several there. */
    readonly keyFragment: string;
    readonly status: string;
    /** The generation the row must name with that status, so an earlier generation's row cannot satisfy the wait. */
    readonly generationId: string;
}

/** Polls until the row stores the status for the generation, for work another worker commits. */
export async function waitForPostgresRunRowStatus(input: WaitForPostgresRunRowStatusInput): Promise<void> {
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
        const rows = await input.sql<Array<{ status: string | null; generation_id: string | null; }>>`
            select store_value::jsonb ->> 'status' as status, store_value::jsonb ->> 'generationId' as generation_id
            from runtime_state_store
            where store_namespace = ${input.namespace} and store_key like ${`%${input.keyFragment}%`}
        `;
        if (rows.length > 1) {
            throw new Error(`The fragment names ${rows.length} ${input.namespace} rows, not one`);
        }
        if (rows[0]?.status === input.status && rows[0].generation_id === input.generationId) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`The ${input.namespace} row never stored status ${input.status} for ${input.generationId}`);
}
