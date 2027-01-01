import type { GroupRef } from '@shared/api/group-types.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';

/** A whole document of one room, under the revision it was read at. */
export interface RoomDocument {
    readonly documentKey: string;
    readonly documentRevision: number;
}

export class PSqlRoomDocumentRepository {
    private readonly sql: PSqlSql;

    constructor(sql: PSqlSql) {
        this.sql = sql;
    }

    /** A document may leave out its workspace; the room it names always has one. */
    async readRoomDocuments(roomRef: GroupRef, limit: number): Promise<readonly RoomDocument[]> {
        const storedRoomRef = JSON.stringify({
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            groupId: roomRef.groupId
        });
        const rows = await this.sql<{ document_key: string; document_revision: number | string; }[]>`
            select document_key, document_revision
            from crdt_documents
            where application_id = ${roomRef.applicationId}
              and (workspace_id = ${roomRef.workspaceId} or workspace_id is null)
              and document_scope = 'room'
              and document_ref::jsonb -> 'roomRef' = ${storedRoomRef}::text::jsonb
            order by document_key
            limit ${limit}`;
        return rows.map((row) => ({
            documentKey: row.document_key,
            documentRevision: Number(row.document_revision)
        }));
    }
}

/** The updates and snapshots of a document go with its row. A document that changed since its read is a conflict. */
export async function deleteRoomDocuments(transaction: PSqlSql, documents: readonly RoomDocument[]): Promise<void> {
    for (const { documentKey, documentRevision } of documents) {
        const deleted = await transaction<{ document_key: string; }[]>`
            delete from crdt_documents
            where document_key = ${documentKey} and document_revision = ${documentRevision}
            returning document_key`;
        if (deleted.length !== 1) {
            throw new RuntimeStateWriteConflictError();
        }
    }
}
