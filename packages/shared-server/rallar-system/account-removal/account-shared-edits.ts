import type { PSqlSql } from '../../postgres/p-sql-sql.ts';

/** Stands for the username and for the account id. The space keeps it apart from every username. */
const REMOVED_ACCOUNT_NAME = 'removed account';

/** One stored edit in a document that other people share. */
export interface AccountSharedEdit {
    readonly documentKey: string;
    readonly updateId: string;
    readonly clientId: string;
}

export async function readAccountSharedEdits(
    sql: PSqlSql,
    clientId: string,
    limit: number
): Promise<readonly AccountSharedEdit[]> {
    const rows = await sql<readonly { document_key: string; update_id: string; }[]>`
        select document_key, update_id
        from crdt_updates
        where actor_id = ${clientId}
        limit ${limit}`;
    return rows.map((row) => ({ documentKey: row.document_key, updateId: row.update_id, clientId }));
}

/**
 * The edit itself stays as it was written, because later edits build on it and its hash covers it. An edit that went
 * with its document since the read needs no name taken off, so it is no conflict. Another person's edit can have taken its
 * place by then, and keeps its name.
 */
export async function removeNameFromSharedEdits(
    transaction: PSqlSql,
    edits: readonly AccountSharedEdit[]
): Promise<void> {
    if (edits.length === 0) {
        return;
    }
    await transaction`
        update crdt_updates
        set actor_id = ${REMOVED_ACCOUNT_NAME}, principal_id = ${REMOVED_ACCOUNT_NAME}
        from unnest(${edits.map(({ documentKey }) => documentKey)}::text[],
                    ${edits.map(({ updateId }) => updateId)}::text[],
                    ${edits.map(({ clientId }) => clientId)}::text[]) as named(document_key, update_id, actor_id)
        where crdt_updates.document_key = named.document_key and crdt_updates.update_id = named.update_id
            and crdt_updates.actor_id = named.actor_id`;
}
