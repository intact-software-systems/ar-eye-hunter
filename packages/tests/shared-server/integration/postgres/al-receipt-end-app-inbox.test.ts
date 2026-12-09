/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. What the end through AppInbox answers
 * without a command, what its one command leaves, and the statements one end of a complete head costs each way.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { AL_RECEIPT_END_APP_INBOX_TYPE } from '@shared-server/al-runtime/postgres/receipt-end-app-inbox/al-receipt-end-app-inbox-command.ts';
import type { ALReceiptRecordOpening } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';
import { createReceiptEndTestAppInbox } from './test-support/receipt-end-app-inbox-fixture.ts';
import {
    recordPostgresStatements,
    toRecordedPostgresStatementShape,
    type PostgresStatementLog
} from './test-support/record-postgres-statements.ts';

/** A record with the end port set and one without, on one namespace; each client's statements in a log of its own. */
interface EndScope {
    readonly runId: string;
    readonly throughAppInbox: ALReceiptRecord;
    readonly direct: ALReceiptRecord;
    /** The record's own statements, whichever end it takes. */
    readonly recordLog: PostgresStatementLog;
    /** The AppInbox's statements: its client's writer and waiter, its reader and its handler. */
    readonly appInboxLog: PostgresStatementLog;
    readonly reader: PostgresSql;
}

interface EndCommandRow {
    readonly ri_status: string;
    readonly fk_ext_bank_id: string;
}

describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL receipt end through AppInbox', () => {
    const opened: Array<{ readonly runId: string; readonly clients: PostgresSql[]; readonly engine: InboxOutboxEngine; }> = [];
    afterEach(async () => {
        for (const { runId, clients, engine } of opened.splice(0)) {
            try {
                await engine.stop();
                await deletePostgresRunRows(clients[0]!, runId);
                expect(await readPostgresRunRowCounts(clients[0]!, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await Promise.all(clients.map(async (client) => await client.end()));
            }
        }
    });

    async function createEndScope(): Promise<EndScope> {
        const runId = crypto.randomUUID();
        const namespace = `receipt-end:${runId}`;
        const clients = [
            await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10),
            await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10)
        ];
        const engine = new InboxOutboxEngine();
        opened.push({ runId, clients, engine });
        const recordLog: PostgresStatementLog = { statements: [], transactions: 0 };
        const appInboxLog: PostgresStatementLog = { statements: [], transactions: 0 };
        const recordSql = recordPostgresStatements(clients[0]!, recordLog, null);
        const appInbox = createReceiptEndTestAppInbox({
            sql: recordPostgresStatements(clients[1]!, appInboxLog, null),
            engine,
            serviceId: `receipt-end-${runId}`,
            endingNowMs: Date.now,
            bus: undefined
        });
        engine.start();
        const backend = new PSqlAdmissionWorkBackend({ sql: recordSql, namespace, nowMs: Date.now });
        return {
            runId,
            throughAppInbox: new ALReceiptRecord({ ...appInbox.withEndPort({ backend, namespace }), nowMs: Date.now }),
            direct: new ALReceiptRecord({ backend, namespace, nowMs: Date.now }),
            recordLog,
            appInboxLog,
            reader: clients[0]!
        };
    }

    it('answers a head never opened head-absent from its own read, and writes no command', async () => {
        const scope = await createEndScope();
        const opening = toOpening(['r1']);

        expect((await scope.throughAppInbox.end(opening)).left).toEqual({ kind: 'head-absent' });

        expect(await readEndCommands(scope)).toEqual([]);
    }, 60_000);

    it('answers a head whose set is not complete before its deadline not-due, and writes no command', async () => {
        const scope = await createEndScope();
        const opening = toOpening(['r1', 'r2']);
        expect((await scope.throughAppInbox.open(opening)).right).toBeDefined();
        expect((await scope.throughAppInbox.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right)
            .toBeDefined();

        expect((await scope.throughAppInbox.end(opening)).left?.kind).toBe('not-due');

        expect(await readEndCommands(scope)).toEqual([]);
    }, 60_000);

    it('ends a complete head through one command keyed on its deadline, and answers it ended without another', async () => {
        const scope = await createEndScope();
        const opening = toOpening(['r1']);
        expect((await scope.throughAppInbox.open(opening)).right).toBeDefined();
        expect((await scope.throughAppInbox.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right)
            .toBeDefined();

        expect((await scope.throughAppInbox.end(opening)).right?.phase).toBe('complete');
        expect((await scope.throughAppInbox.end(opening)).left).toEqual({ kind: 'conflict' });

        expect(await readEndCommands(scope)).toEqual([
            { ri_status: 'COMPLETED', fk_ext_bank_id: `deadline:${opening.deadlineAtMs}` }
        ]);
        expect((await scope.direct.read(opening)).right?.head).toMatchObject({
            phase: 'complete',
            confirmedRecipientPeerIds: ['r1']
        });
    }, 60_000);

    // The cost of one end of a complete head each way, as the C6 test pins one ACK's: the record's statements, and
    // through AppInbox the statements of the command's writer, waiter, reader and handler beside them. Per ended head,
    // in one idle single-process pass: direct 5 statements, 1 transaction, 7 round trips with BEGIN and COMMIT;
    // through AppInbox 15 statements (the record's 2 and the AppInbox's 13), 3 transactions, 21 round trips. The cell
    // adds one NOTIFY per head beside them, the completion notice, which this test's AppInbox does not send.
    it('ends a complete head directly and through AppInbox in the statements each way costs', async () => {
        const scope = await createEndScope();
        const [direct, throughAppInbox] = [toOpening(['r1']), toOpening(['r1'])];
        for (const opening of [direct, throughAppInbox]) {
            expect((await scope.direct.open(opening)).right).toBeDefined();
            expect((await scope.direct.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right)
                .toBeDefined();
        }

        const directShapes = await recordOneEnd(scope, () => scope.direct.end(direct));
        const appInboxShapes = await recordOneEnd(scope, () => scope.throughAppInbox.end(throughAppInbox));

        // Today: the head and the confirmations, then the ended work slot, read in autocommit; then one transaction,
        // the fenced head and the ended work row.
        expect(directShapes).toEqual({
            record: [
                { verb: 'select', transaction: null },
                { verb: 'select', transaction: null },
                { verb: 'select', transaction: null },
                { verb: 'update', transaction: 1 },
                { verb: 'insert', transaction: 1 }
            ],
            appInbox: []
        });
        // Through AppInbox the record reads its decision alone. The AppInbox writes its entry and claims it; the
        // handler reads the head, the confirmations and the ended work slot again, and its transaction writes the same
        // head and work row beside the entry's completion and result; the waiter reads the result. The reader's
        // work probe runs once on each engine pass the end wakes, three in every pass observed, and the third lands
        // before or inside the handler's transaction, so the probes are pinned by count and the rest in order.
        expect(appInboxShapes.record).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null }
        ]);
        expect(appInboxShapes.appInbox.filter((shape) => shape.verb !== READER_WORK_PROBE)).toEqual([
            { verb: 'insert', transaction: 1 },
            { verb: 'with', transaction: 2 },
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null },
            { verb: 'update', transaction: 3 },
            { verb: 'insert', transaction: 3 },
            { verb: 'update', transaction: 3 },
            { verb: 'insert', transaction: 3 },
            { verb: 'select', transaction: null }
        ]);
        expect(appInboxShapes.appInbox.filter((shape) => shape.verb === READER_WORK_PROBE)).toEqual([
            { verb: READER_WORK_PROBE, transaction: null },
            { verb: READER_WORK_PROBE, transaction: null },
            { verb: READER_WORK_PROBE, transaction: null }
        ]);
    }, 60_000);
});

/** The verb the AppInbox's statements record for the reader's work probe, an autocommit select of its lanes. */
const READER_WORK_PROBE = 'select (reader work probe)';

/** Clears both logs, runs one end that must end its head, and lets the AppInbox reader's settling statements land. */
async function recordOneEnd(
    scope: EndScope,
    end: () => ReturnType<ALReceiptRecord['end']>
): Promise<Readonly<Record<'record' | 'appInbox', ReturnType<typeof toRecordedPostgresStatementShape>[]>>> {
    for (const log of [scope.recordLog, scope.appInboxLog]) {
        log.statements.splice(0);
        log.transactions = 0;
    }
    expect((await end()).right?.phase).toBe('complete');
    return {
        record: scope.recordLog.statements.map(toRecordedPostgresStatementShape),
        appInbox: scope.appInboxLog.statements.map((statement) =>
            statement.text.includes('as read_ordinal')
                ? { verb: READER_WORK_PROBE, transaction: statement.transaction }
                : toRecordedPostgresStatementShape(statement)
        )
    };
}

async function readEndCommands(scope: EndScope): Promise<EndCommandRow[]> {
    return await scope.reader<EndCommandRow[]>`
        select ri_status, fk_ext_bank_id from resource_inbox
        where ri_type_id = 'APP_INBOX' and ri_topic_id = ${AL_RECEIPT_END_APP_INBOX_TYPE}
          and ri_resource like ${`%${scope.runId}%`}
    `;
}

/** A deadline 30 s out: far longer than any case here runs, so only a complete set makes a head due. */
function toOpening(expectedRecipientPeerIds: readonly string[]): ALReceiptRecordOpening {
    return {
        originPeerId: 'origin',
        msgId: `msg-${crypto.randomUUID()}`,
        traceId: 'trace',
        expectedRecipientPeerIds,
        neverSentRecipientPeerIds: [],
        snapshotVersion: 1,
        deadlineAtMs: Date.now() + 30_000
    };
}
