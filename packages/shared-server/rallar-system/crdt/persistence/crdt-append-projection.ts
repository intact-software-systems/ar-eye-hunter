import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { CrdtAppendProjectionRead, CrdtAppendSelection } from '../mutation/crdt-append-policy.ts';

export const CRDT_APPEND_PROJECTIONS = 'crdt:append-projection';
export const CRDT_APPEND_CLAIMS = 'crdt:append-claims';

export async function readAppendProjection(sql: PSqlSql, documentKey: string, selection: CrdtAppendSelection): Promise<CrdtAppendProjectionRead> {
    const claimKeysJson = JSON.stringify(selection.claims.map(claim => JSON.stringify([documentKey, claim])));
    const [row] = await sql<{ previous: string | null; claimed: boolean }[]>`
        select (select store_value from runtime_state_store where store_namespace = ${CRDT_APPEND_PROJECTIONS} and store_key = ${documentKey}) as previous,
            exists(select 1 from jsonb_array_elements_text(${claimKeysJson}::text::jsonb) key
                join runtime_state_store claim on claim.store_namespace = ${CRDT_APPEND_CLAIMS} and claim.store_key = key.value) as claimed
    `;
    return { selection, previous: row.previous, claimed: row.claimed, claimKeysJson };
}
