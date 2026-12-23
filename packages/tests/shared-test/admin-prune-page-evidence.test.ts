import type { AdminPruneCommand } from '@shared-server/rallar-system/admin-operations/inbox/admin-prune-command-codec.ts';
import { toAdminPruneOutbox } from '@shared-server/rallar-system/admin-operations/prune/admin-prune-page-codec.ts';
import type { InboxRow, OutboxRow } from '@shared-test/black-box-runner/state-write-evidence/api-v1-state-write-evidence-contracts.ts';
import { deriveApiV1StateWriteEvidence } from '@shared-test/black-box-runner/state-write-evidence/api-v1-state-write-evidence-derivation.ts';
import { describe, expect, it } from 'vitest';

type Category = AdminPruneCommand['categories'][number];

const COMMAND: AdminPruneCommand = {
    version: 1,
    jobId: 'admin-job-1',
    commandHash: 'admin-command-hash-1',
    requestedBy: 'admin-1',
    requestedSessionId: 'session-1',
    capturedAtEpochMs: 1,
    expireAtEpochMs: 60_001,
    dryRun: false,
    categories: ['runtime-state', 'app-data'],
    appData: { namespace: 'prune-test', storeName: null },
    pageSize: 100
};

const INBOX_ROW: InboxRow = {
    ri_row_id: 1,
    ri_resource_id: 'admin-inbox-1',
    ri_topic_id: 'app-inbox.admin',
    fk_ext_bank_id: COMMAND.jobId,
    ri_resource: JSON.stringify({ payload: { typeId: 'ADMIN_PRUNE_EXPIRED' } }),
    ri_status: 'COMPLETED',
    ri_attempts: 1,
    start_ts: null,
    end_ts: null,
    next_ts: null,
    result_status: 'COMPLETED',
    result_resource: null
};

describe('admin prune page evidence', () => {
    it.each([
        { deletedRows: 0, pageCount: 1 },
        { deletedRows: 1, pageCount: 1 },
        { deletedRows: 100, pageCount: 1 },
        { deletedRows: 101, pageCount: 2 },
        { deletedRows: 859, pageCount: 9 }
    ])('accepts $pageCount pages for $deletedRows deleted rows', ({ deletedRows, pageCount }) => {
        expect(deriveEvidence({ deletedRows, pageCount })).toMatchObject({
            adminPrunePages: [
                { category: 'runtime-state', deletedRows, pageCount },
                { category: 'app-data', deletedRows: 0, pageCount: 1 }
            ],
            adminPrunePageFailureCount: 0,
            resourceOutboxCount: pageCount + 1,
            expectedAdminPrunePageCount: pageCount + 1
        });
    });

    it.each([
        { deletedRows: 0, pageCount: 0 },
        { deletedRows: 0, pageCount: 2 },
        { deletedRows: 100, pageCount: 2 },
        { deletedRows: 101, pageCount: 1 },
        { deletedRows: 859, pageCount: 8 },
        { deletedRows: 859, pageCount: 10 }
    ])('refuses $pageCount pages for $deletedRows deleted rows', ({ deletedRows, pageCount }) => {
        expect(deriveEvidence({ deletedRows, pageCount }).adminPrunePageFailureCount).toBe(1);
    });

    it('refuses pages of a job that has not completed', () => {
        expect(deriveEvidence({ deletedRows: null, pageCount: 1 }).adminPrunePageFailureCount).toBe(2);
    });

    it('leaves out the pages of another job', () => {
        const foreignPage = toPage({ ...COMMAND, jobId: 'admin-job-2' }, 'app-data', 0);

        expect(deriveEvidence({ deletedRows: 0, pageCount: 1 }, [foreignPage]).adminPrunePageFailureCount).toBe(0);
    });
});

interface RuntimeStatePrune {
    /** Null while the job has not completed. */
    readonly deletedRows: number | null;
    readonly pageCount: number;
}

function deriveEvidence({ deletedRows, pageCount }: RuntimeStatePrune, foreignPages: readonly OutboxRow[] = []) {
    return deriveApiV1StateWriteEvidence({
        spec: { match: COMMAND.jobId, commandTypes: ['ADMIN_PRUNE_EXPIRED'] },
        rawRows: [INBOX_ROW],
        rawOutboxRows: [
            ...Array.from({ length: pageCount }, (_, pageIndex) => toPage(COMMAND, 'runtime-state', pageIndex)),
            toPage(COMMAND, 'app-data', 0),
            ...foreignPages
        ],
        commandEvidence: [{
            appInboxResourceId: INBOX_ROW.ri_resource_id,
            appInboxTopicId: INBOX_ROW.ri_topic_id,
            appInboxContextId: INBOX_ROW.fk_ext_bank_id,
            valid: true,
            commandType: 'ADMIN_PRUNE_EXPIRED',
            commandIds: [COMMAND.jobId],
            adminPruneCommand: COMMAND,
            ...(deletedRows === null ? {} : {
                adminPruneResults: [
                    { category: 'runtime-state', expiredRows: deletedRows, deletedRows, dryRun: false },
                    { category: 'app-data', expiredRows: 0, deletedRows: 0, dryRun: false }
                ]
            })
        }]
    });
}

function toPage(command: AdminPruneCommand, category: Category, pageIndex: number): OutboxRow {
    const entry = toAdminPruneOutbox(
        {
            kind: 'page',
            jobId: command.jobId,
            category,
            requestedBy: command.requestedBy,
            requestedSessionId: command.requestedSessionId,
            capturedAtEpochMs: command.capturedAtEpochMs,
            expireAtEpochMs: command.expireAtEpochMs,
            pageSize: command.pageSize,
            afterCursor: pageIndex === 0 ? null : JSON.stringify(['namespace', `key-${pageIndex}`]),
            pageIndex,
            appData: category === 'app-data' ? command.appData : null
        },
        'server-1',
        'trace-1'
    );
    return {
        ri_resource_id: entry.key.resourceId,
        ri_topic_id: entry.key.topicId,
        fk_ext_bank_id: entry.key.contextId,
        ri_type_id: entry.typeId,
        ri_status: entry.status,
        ri_resource: entry.resource
    };
}
