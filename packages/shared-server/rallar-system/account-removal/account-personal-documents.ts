import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';

/** A document that belongs to one account alone, under the revision it was read at. */
export interface AccountPersonalDocument {
    readonly documentKey: string;
    readonly revision: number;
}

export async function readAccountPersonalDocuments(
    sql: PSqlSql,
    clientId: string,
    limit: number
): Promise<readonly AccountPersonalDocument[]> {
    const rows = await sql<readonly { document_key: string; document_revision: string; }[]>`
        select document_key, document_revision::text
        from crdt_documents
        where document_scope = 'principal' and document_ref::jsonb ->> 'principalId' = ${clientId}
        order by document_key
        limit ${limit}`;
    return rows.map((row) => ({ documentKey: row.document_key, revision: Number(row.document_revision) }));
}

/** The edits and snapshots of a document go with its row. A document that changed since the read is a conflict. */
export async function deleteAccountPersonalDocuments(
    transaction: PSqlSql,
    documents: readonly AccountPersonalDocument[]
): Promise<void> {
    for (const { documentKey, revision } of documents) {
        const deleted = await transaction<readonly { document_key: string; }[]>`
            delete from crdt_documents
            where document_key = ${documentKey} and document_revision = ${revision}
            returning document_key`;
        if (deleted.length !== 1) {
            throw new RuntimeStateWriteConflictError();
        }
    }
}
