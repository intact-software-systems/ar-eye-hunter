import {
    createRallarCrdtAdminDocumentStatus,
    createRallarCrdtBackupBundle,
    createRallarCrdtDebugBundle,
    evaluateRallarCrdtFeaturePolicy,
    fromRallarCrdtAppendCursor,
    toRallarCrdtDocumentKey,
    verifyRallarCrdtDebugBundle,
    type RallarCrdtAdminReadRepository,
    type RallarCrdtAuditEventKind,
    type RallarCrdtAuditSink,
    type RallarCrdtBackupBundle,
    type RallarCrdtBackupBundleExportOptions,
    type RallarCrdtDebugBundle,
    type RallarCrdtDebugBundleExportOptions,
    type RallarCrdtDocumentAdminPage,
    type RallarCrdtDocumentMetadata,
    type RallarCrdtDocumentRef,
    type RallarCrdtDocumentTypePolicy,
    type RallarCrdtDurableUpdateRecord,
    type RallarCrdtIntegrityReport,
    type RallarCrdtListDocumentsInput,
    type RallarCrdtListUpdatesInput,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtUpdatePage
} from '@shared/crdt/mod.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import {
    decodeCrdtDocumentRow,
    decodeStoredCrdtDocumentRow,
    type CrdtDocumentRow
} from './row-decoding/decode-crdt-document-row.ts';
import { decodeCrdtSnapshotRow, type CrdtSnapshotRow } from './row-decoding/decode-crdt-snapshot-row.ts';
import { decodeCrdtUpdateRow, type CrdtUpdateRow } from './row-decoding/decode-crdt-update-row.ts';
import { toRallarCrdtUpdatePage } from './to-rallar-crdt-update-page.ts';

export interface PSqlCrdtLogRepositoryOptions {
    readonly now?: () => number;
    readonly policies?: readonly RallarCrdtDocumentTypePolicy[];
    readonly audit?: RallarCrdtAuditSink;
}

interface DocumentNumbers {
    readonly document_snapshot_count: number | string;
    readonly document_append_sequence: number | string;
}

/** The newest snapshot beside its document's numbers; a document without a snapshot has only the numbers. */
type DocumentSnapshotRow =
    & DocumentNumbers
    & (CrdtSnapshotRow | { readonly snapshot_id: null; readonly snapshot_count: number | string; });

export class PSqlCrdtLogRepository implements RallarCrdtAdminReadRepository {
    private readonly now: () => number;
    private readonly policies: readonly RallarCrdtDocumentTypePolicy[];
    private readonly audit?: RallarCrdtAuditSink;

    private readonly sql: PSqlSql;

    constructor(sql: PSqlSql, options: PSqlCrdtLogRepositoryOptions = {}) {
        this.sql = sql;
        this.now = options.now ?? Date.now;
        this.policies = options.policies?.length
            ? options.policies
            : [{ documentType: '*', rollout: 'disabled' }];
        this.audit = options.audit;
    }

    async listAfter(input: RallarCrdtListUpdatesInput): Promise<RallarCrdtUpdatePage> {
        const documentKey = toRallarCrdtDocumentKey(input.document);
        const metadata = await this.readDocumentMetadata(input.document);
        const afterSequence = input.afterSequence ?? fromRallarCrdtAppendCursor(input.afterCursor) ?? 0;
        const limit = Math.max(0, input.limit ?? 100);
        const rows = await this.sql<CrdtUpdateRow[]>`
            select document_key,
                   append_sequence,
                   update_id,
                   update_envelope,
                   accepted_update_hash,
                   actor_id,
                   principal_id,
                   session_id,
                   server_id,
                   authorization_scope,
                   accepted_at_ts
            from crdt_updates
            where document_key = ${documentKey}
              and append_sequence > ${afterSequence}
            order by append_sequence
            limit ${limit + 1}
        `;
        if (!metadata && rows.length > 0) {
            throw new TypeError('CRDT persisted update has no document');
        }
        const selected = rows.slice(0, limit);
        const records = selected.map((row) => decodeCrdtUpdateRow({ row, document: input.document }));
        return toRallarCrdtUpdatePage({
            document: input.document,
            records,
            hasMore: rows.length > selected.length
        });
    }

    async readSnapshot(
        document: RallarCrdtDocumentRef
    ): Promise<RallarCrdtSnapshotEnvelope | undefined> {
        const documentKey = toRallarCrdtDocumentKey(document);
        if (!await this.readDocumentMetadata(document)) {
            return undefined;
        }
        // One statement reads the newest snapshot and the document's own numbers, so both are of one moment.
        const [row] = await this.sql<DocumentSnapshotRow[]>`
            select document_key, snapshot.snapshot_id, snapshot.append_sequence, snapshot.snapshot_envelope,
                   snapshot.created_at_ts, snapshot.reason,
                   sum(octet_length(snapshot.snapshot_envelope)) over () as snapshot_bytes,
                   count(snapshot.snapshot_id) over () as snapshot_count,
                   document.snapshot_count as document_snapshot_count,
                   document.last_append_sequence as document_append_sequence
            from crdt_documents as document
            left join crdt_snapshots as snapshot using (document_key)
            where document_key = ${documentKey}
            order by snapshot.append_sequence desc nulls last, snapshot.created_at_ts desc
            limit 1
        `;
        if (Number(row?.snapshot_count ?? 0) !== Number(row?.document_snapshot_count ?? 0)) {
            throw new TypeError('CRDT persisted snapshot count differs from document');
        }
        return row && row.snapshot_id !== null
            ? decodeCrdtSnapshotRow({
                row,
                expectedDocumentKey: documentKey,
                expectedDocument: document,
                lastAppendSequence: Number(row.document_append_sequence)
            })
            : undefined;
    }

    async readDocumentMetadata(
        document: RallarCrdtDocumentRef
    ): Promise<RallarCrdtDocumentMetadata | undefined> {
        return await readDocumentMetadataByKey(this.sql, toRallarCrdtDocumentKey(document), document);
    }

    async listDocuments(
        input: RallarCrdtListDocumentsInput = {}
    ): Promise<RallarCrdtDocumentAdminPage> {
        const rows = await this.sql<CrdtDocumentRow[]>`
            select document_key,
                   application_id,
                   workspace_id,
                   document_scope,
                   document_type,
                   document_id,
                   document_ref,
                   document_revision,
                   lifecycle,
                   created_at_ts,
                   updated_at_ts,
                   archived_at_ts,
                   destroyed_at_ts,
                   last_append_sequence,
                   update_count,
                   snapshot_count,
                   stored_update_bytes,
                   retention_policy,
                   quota_policy,
                   projection_ids
            from crdt_documents
            order by document_key
        `;
        const limit = Math.max(0, input.limit ?? 100);
        const documents = rows
            .map(decodeStoredCrdtDocumentRow)
            .filter((metadata) => matchesDocumentListInput(metadata, input));
        const startIndex = input.cursor
            ? documents.findIndex((metadata) => metadata.documentKey > input.cursor!)
            : 0;
        const safeStartIndex = startIndex < 0 ? documents.length : startIndex;
        const selected = documents.slice(safeStartIndex, safeStartIndex + limit);

        return {
            documents: selected.map((metadata) =>
                createRallarCrdtAdminDocumentStatus({
                    metadata,
                    rollout: this.rolloutFor(metadata.document),
                    quarantineReason: metadata.lifecycle === 'quarantined'
                        ? 'document lifecycle is quarantined'
                        : undefined
                })
            ),
            nextCursor: selected.at(-1)?.documentKey,
            hasMore: safeStartIndex + selected.length < documents.length
        };
    }

    async exportDebugBundle(
        document: RallarCrdtDocumentRef,
        options: RallarCrdtDebugBundleExportOptions = {}
    ): Promise<RallarCrdtDebugBundle> {
        const [metadata, snapshot, records] = await Promise.all([
            this.readDocumentMetadata(document),
            this.readSnapshot(document),
            this.readAllRecords(document)
        ]);
        this.recordAudit('export', toRallarCrdtDocumentKey(document), {
            reason: options.reason ?? 'operator-export',
            redacted: options.redaction?.payloadsRedacted ?? false
        });

        return createRallarCrdtDebugBundle({
            exportedAtEpochMs: options.exportedAtEpochMs ?? this.now(),
            reason: options.reason ?? 'operator-export',
            document,
            metadata,
            snapshot,
            records,
            redaction: options.redaction
        });
    }

    async exportBackupBundle(
        document: RallarCrdtDocumentRef,
        options: RallarCrdtBackupBundleExportOptions = {}
    ): Promise<RallarCrdtBackupBundle | undefined> {
        const [metadata, snapshot, records] = await Promise.all([
            this.readDocumentMetadata(document),
            this.readSnapshot(document),
            this.readAllRecords(document)
        ]);
        if (!metadata) {
            return undefined;
        }

        this.recordAudit('backup', metadata.documentKey);
        return createRallarCrdtBackupBundle({
            exportedAtEpochMs: options.exportedAtEpochMs ?? this.now(),
            document,
            metadata,
            snapshot,
            records
        });
    }

    async verifyIntegrity(document: RallarCrdtDocumentRef): Promise<RallarCrdtIntegrityReport> {
        return verifyRallarCrdtDebugBundle(
            await this.exportDebugBundle(document, {
                reason: 'integrity-check'
            })
        );
    }

    private async readAllRecords(
        document: RallarCrdtDocumentRef
    ): Promise<RallarCrdtDurableUpdateRecord[]> {
        const records: RallarCrdtDurableUpdateRecord[] = [];
        let cursor: string | undefined;

        do {
            const page = await this.listAfter({
                document,
                afterCursor: cursor,
                limit: 500
            });
            records.push(...page.records);
            cursor = page.nextCursor;
            if (!page.hasMore) {
                break;
            }
        }
        while (cursor);

        return records;
    }

    private rolloutFor(document: RallarCrdtDocumentRef) {
        return evaluateRallarCrdtFeaturePolicy({
            document,
            operation: 'durable-append',
            policies: this.policies
        }).rollout;
    }

    private recordAudit(
        kind: RallarCrdtAuditEventKind,
        documentKey: string | undefined,
        metadata?: Readonly<Record<string, string | number | boolean>>
    ): void {
        void this.audit?.record({
            kind,
            atEpochMs: this.now(),
            documentKey,
            metadata
        });
    }
}

function matchesDocumentListInput(
    metadata: RallarCrdtDocumentMetadata,
    input: RallarCrdtListDocumentsInput
): boolean {
    return (
        (input.applicationId === undefined ||
            metadata.document.applicationId === input.applicationId) &&
        (input.workspaceId === undefined || metadata.document.workspaceId === input.workspaceId) &&
        (input.scope === undefined || metadata.document.scope === input.scope) &&
        (input.documentType === undefined || metadata.document.documentType === input.documentType) &&
        (input.lifecycle === undefined || metadata.lifecycle === input.lifecycle)
    );
}

async function readDocumentMetadataByKey(
    sql: PSqlSql,
    documentKey: string,
    document: RallarCrdtDocumentRef
): Promise<RallarCrdtDocumentMetadata | undefined> {
    const rows = await sql<CrdtDocumentRow[]>`
            select document_key,
                   application_id,
                   workspace_id,
                   document_scope,
                   document_type,
                   document_id,
                   document_ref,
                   document_revision,
                   lifecycle,
                   created_at_ts,
                   updated_at_ts,
                   archived_at_ts,
                   destroyed_at_ts,
                   last_append_sequence,
                   update_count,
                   snapshot_count,
                   stored_update_bytes,
                   retention_policy,
                   quota_policy,
                   projection_ids
            from crdt_documents
            where document_key = ${documentKey}
            limit 1
        `;

    return rows[0]
        ? decodeCrdtDocumentRow({
            row: rows[0],
            expectedDocumentKey: documentKey,
            expectedDocument: document
        })
        : undefined;
}
