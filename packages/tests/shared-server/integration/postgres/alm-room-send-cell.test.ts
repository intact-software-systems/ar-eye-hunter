import { readFileSync } from 'node:fs';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createPSqlALReceiptRecordStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { toRoomSendStoreNamespace } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/instance/create-room-send-ws-server.ts';
import type { RoomSendReceiptEnd } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/receipt-end/room-send-receipt-end.ts';
import type { RoomSendDatabaseFigures } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/report/compute-room-send-database-figures.ts';
import { computeRoomSendReport } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/report/compute-room-send-report.ts';
import { ROOM_SEND_CELL_CONSTANTS } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-cell-constants.ts';
import type {
    RoomSendCellControl,
    RoomSendCellObservations
} from '../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-cell-observations.ts';
import {
    createDefaultRoomSendCellRunDependencies,
    runRoomSendCell
} from '../../../../../apps/api-v1/scripts/perf/alm-room-send/run-room-send-cell.ts';
import type { RoomSendShape } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/validate-room-send-shape.ts';
import { toPostgresJsConnectionUrl } from '../../../../../apps/api-v1/src/db/api-v1-database-lifecycle.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

/** The API's own defaults: each run here gives its instances the application pool an API instance starts with. */
const API_V1_DEFAULTS = JSON.parse(
    readFileSync(
        new URL('../../../../../apps/api-v1/resources/configuration/defaults-config.json', import.meta.url),
        'utf8'
    )
);

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** Two publishers offer two sends a second for two seconds; each send has the room's other fourteen sessions to reach. */
const PUBLISHERS = 2;
const SENDS = 8;
const COPIES = 112;

/**
 * How long a run observes after its last offer. A reference run observes for the send's lifetime and the receipt's
 * grace, 75 s, so that a receipt that times out is still read. On an idle machine the median send here completes its
 * receipt a few hundred milliseconds after its offer, and 4 s is about ten times that median. It is no such margin
 * over the slow sends: on the build before the receipt record, at the reference load, five publishers and no added
 * latency, the 99th percentile from offer to complete receipt reached about 2 s, so the tail is a small multiple of
 * a slow receipt, and twice the 2 s first-hop wait. Each run of a 2 s window and this tail takes about 6 s.
 */
const OBSERVATION_TAIL_MS = 4_000;

const RUN_BUDGET_MS = 30_000;

/** The tables an instance's stores and queues write, and the AppInbox results table the run's row census reads. */
const RUN_TABLES = ['resource_inbox', 'resource_inbox_results', 'runtime_state_store'];

/**
 * What every run here must show whatever the machine's timing: nothing asserted depends on how fast an answer came
 * or on whether a publisher offered a send again for a slow receipt. Of sends on a track nothing depends on whether
 * the server reported a gap either. Of unordered sends the absence of a gap control is itself what the run proves: a
 * send that names no ordering key is on no track, so the server has no gap to report and the stand-in no repair to
 * offer. Which of the two a run offered is read off the frames its sockets read, never off its shape: every copy of
 * a run on the ordering key names one, and no copy of an unordered run does.
 */
describe('ALM room-send cell on PostgreSQL', () => {
    postgresIt(
        'writes every copy of two publishers\' ordered sends in order and completes each receipt across three instances',
        async () => {
            const { observations: run, record, database } = await runSmallCell({
                ordering: 'ordering-key',
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 0
            });

            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expectEveryCopyWrittenInTrackOrder(run);
            // Each ended receipt leaves its terminal WS outbox row.
            expect(database.rowCensus.some(({ table, kind }) => table === 'resource_inbox' && kind.startsWith('WS_OUTBOX ')))
                .toBe(true);
            expect(run.resends).toEqual([]);
            expect(run.sendEnds).toEqual([]);
        },
        RUN_BUDGET_MS
    );

    // At 1 ms the shape stays far inside its 500 ms period; at 5 ms an answer already takes most of one.
    postgresIt(
        'writes and receipts the same sends when every delayed round trip to the database waits 1 ms first',
        async () => {
            const { observations: run, record } = await runSmallCell({
                ordering: 'ordering-key',
                delayMs: 1,
                senderRecovery: 'none',
                silentRecipients: 0
            });

            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expectEveryCopyWrittenInTrackOrder(run);
        },
        RUN_BUDGET_MS
    );

    // A publisher that stands in for a client may offer a send again: when its receipt is slow, by which time the
    // server has usually admitted the send and answers `duplicate`; or for a repair the server asked for while the
    // first offer was still on its way, which the entry may answer `admitted` or `pending-admission` in its place.
    // The entry refuses no such offer, and the send's complete receipt ends it at the stand-in.
    postgresIt(
        'writes and receipts the same sends when its publishers stand in for a client, and ends each on its complete receipt',
        async () => {
            const { observations: run, record } = await runSmallCell({
                ordering: 'ordering-key',
                delayMs: 0,
                senderRecovery: 'client-stand-in',
                silentRecipients: 0
            });

            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expectEveryCopyWrittenInTrackOrder(run);
            expect(run.resends.filter((resend) => ['rejected', 'threw', 'not-admitted'].includes(resend.acceptance)))
                .toEqual([]);
            expect(run.sendEnds.map((end) => end.cause)).toEqual(Array.from({ length: SENDS }, () => 'terminal-receipt'));
            expect(run.declinedRepairs.filter((declined) => declined.reason !== 'send-ended')).toEqual([]);
        },
        RUN_BUDGET_MS
    );

    // The order the copies of two unordered sends of one publisher reach a socket in is the machine's, and nothing
    // puts it back, so it is no part of what the run must show. A first-hop resend for a slow receipt is not either.
    postgresIt(
        'writes every copy of two publishers\' unordered sends, completes each receipt, and draws no gap control',
        async () => {
            const { observations: run, record } = await runSmallCell({
                ordering: 'unordered',
                delayMs: 0,
                senderRecovery: 'client-stand-in',
                silentRecipients: 0
            });

            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expect(computeRoomSendReport(run).delivery.copiesNamingAnOrderingKey).toBe(0);
            expect(computeRoomSendReport(run).tracks).toEqual({ kind: 'not-applicable' });
            expect(run.controls.filter(isGapControl)).toEqual([]);
            expect(run.resends.filter((resend) => resend.cause === 'repair')).toEqual([]);
            expect(run.sendEnds.map((end) => end.cause)).toEqual(Array.from({ length: SENDS }, () => 'terminal-receipt'));
        },
        RUN_BUDGET_MS
    );

    // The silent recipient's receipt stays open past the tail, so no receipt completes, and the WS server's live
    // resend writes it its copy again 2 s after the first publication: the first sends are 5.75 s from the end of
    // observation. How many copies each send is written again is timing, and no part of what the run must show.
    postgresIt(
        'writes a silent recipient every copy, takes no ACK of it, leaves every receipt open and resends to it',
        async () => {
            const { observations: run } = await runSmallCell({
                ordering: 'unordered',
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 1
            });
            const report = computeRoomSendReport(run);

            expect(run.silentRecipientPeerIds).toEqual(['session-15-c']);
            expect(report.delivery).toMatchObject({ copiesExpected: COPIES, copiesRead: COPIES });
            expect(run.acks.filter((ack) => ack.recipientPeerId === 'session-15-c')).toEqual([]);
            expect(report.acks).toMatchObject({ offered: COPIES - SENDS, byAcceptance: { control: COPIES - SENDS } });
            expect(report.receipts).toMatchObject({ expected: SENDS, complete: 0, timedOut: 0 });
            expect(report.silentRecipients).toMatchObject({ kind: 'silent', copiesExpected: SENDS });
            expect(run.liveResendByInstance.map(({ instanceIndex }) => instanceIndex)).toEqual([0, 1, 2]);
            expect(run.liveResendByInstance.every(({ republishedSamples }) => republishedSamples.length > 0)).toBe(true);
            expect(run.capacityByInstance.map(({ instanceIndex }) => instanceIndex)).toEqual([0, 1, 2]);
            expect(run.capacityByInstance.every(({ almCapacity }) => almCapacity.held.connections === 0)).toBe(true);
            expect(run.capacityByInstance.reduce((total, { almCapacity }) => total + almCapacity.peaks.liveMessages, 0))
                .toBeGreaterThan(0);
            expect(report.liveResend.reduce((total, instance) => total + instance.wsLiveResend.republished, 0))
                .toBeGreaterThan(0);
        },
        RUN_BUDGET_MS
    );

    // VARIANT ONLY: every head ends through one AppInbox command, whose entry the census finds completed.
    postgresIt(
        'writes and receipts the same sends when each receipt ends through AppInbox',
        async () => {
            const { observations: run, record, database } = await runSmallCell({
                ordering: 'ordering-key',
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 0
            }, 'app-inbox');

            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expect(database.rowCensus.find(({ table, kind }) => table === 'resource_inbox' && kind === 'APP_INBOX app:alm:receipt-end COMPLETED')?.rows)
                .toBe(SENDS);
        },
        RUN_BUDGET_MS
    );

    // VARIANT ONLY: the control arm runs both queue readers on each instance's engine and ends every head directly.
    postgresIt(
        'runs the AppInbox and APP_OUTBOX readers on every instance and no end command under the control arm',
        async () => {
            const includeTask = vi.spyOn(InboxOutboxEngine.prototype, 'includeTask');
            onTestFinished(() => includeTask.mockRestore());

            const { observations: run, record, database } = await runSmallCell({
                ordering: 'ordering-key',
                delayMs: 0,
                senderRecovery: 'none',
                silentRecipients: 0
            }, 'direct-with-app-inbox-readers');

            const taskIds = includeTask.mock.calls.map(([taskId]) => taskId);
            expect(taskIds.filter((taskId) => taskId === InboxQueueReader.INBOX_ENQUEUE_TYPE)).toHaveLength(ROOM_SEND_CELL_CONSTANTS.instanceCount);
            expect(taskIds.filter((taskId) => taskId === OutboxQueueReader.OUTBOX_ENQUEUE_TYPE)).toHaveLength(ROOM_SEND_CELL_CONSTANTS.instanceCount);
            expectEverySendWrittenAndReceipted(run);
            await expectEveryReceiptEndedCompleteInTheSharedRecord(run, record);
            expect(database.rowCensus.filter(({ kind }) => kind.includes('app:alm:receipt-end'))).toEqual([]);
        },
        RUN_BUDGET_MS
    );
});

/** What a small run observed, and the receipt record its three instances share, read on the run's own schema. */
interface SmallCellRun {
    readonly observations: RoomSendCellObservations;
    readonly record: ALReceiptRecord;
    readonly database: RoomSendDatabaseFigures;
}

async function runSmallCell(
    shape: Pick<RoomSendShape, 'ordering' | 'delayMs' | 'senderRecovery' | 'silentRecipients'>,
    receiptEnd: RoomSendReceiptEnd = 'direct'
): Promise<SmallCellRun> {
    const runId = crypto.randomUUID();
    const databaseUrl = await createRunSchema(runId);

    const run = await runRoomSendCell({
        shape: {
            purpose: 'notification',
            sessions: 15,
            publishers: PUBLISHERS,
            sendsPerSecond: 2,
            durationS: 2,
            applicationPoolMaxConnections: API_V1_DEFAULTS.database.applicationPool.maxConnections,
            ...shape
        },
        receiptEnd,
        databaseUrl,
        runId,
        observationTailMs: OBSERVATION_TAIL_MS
    }, createDefaultRoomSendCellRunDependencies());

    expect(run.left).toBeUndefined();
    // The process is read from the window's opening to its last offer, which is due 1,750 ms in and never early,
    // and then over the tail.
    const { sendWindow, tail } = run.right!.runtime;
    expect(sendWindow.wallMs).toBeGreaterThanOrEqual(1_750);
    expect(sendWindow.loopLag.ticks).toBeGreaterThan(0);
    expect(sendWindow.cpu.coresBusy).toBeGreaterThan(0);
    expect(tail.loopLag.ticks).toBeGreaterThan(0);
    expect(run.right!.runtime.applicationPoolMaxConnections).toBe(API_V1_DEFAULTS.database.applicationPool.maxConnections);
    expectTheDatabaseFiguresOfTheRun(run.right!.runtime.database);
    return {
        observations: run.right!.observations,
        record: await openRunReceiptRecord(databaseUrl, runId),
        database: run.right!.runtime.database
    };
}

/**
 * Pins that the run reads what its database did through a connection of its own: each instance's handle counted
 * statements, the run committed transactions and wrote WAL, and it left rows of its store namespace in its schema.
 * The database-wide counts are no exact figure here: the tests share one database.
 */
function expectTheDatabaseFiguresOfTheRun(database: RoomSendDatabaseFigures): void {
    expect(database.executorByInstance.map(({ instanceIndex }) => instanceIndex)).toEqual([0, 1, 2]);
    expect(database.executorByInstance.every(({ statements }) => (statements ?? 0) > 0)).toBe(true);
    expect(database.statements).toBe(
        database.executorByInstance.reduce((sum, { statements }) => sum + (statements ?? 0), 0)
    );
    expect(database.commitsIncludingAutocommit).toBeGreaterThan(0);
    expect(database.walBytes).toBeGreaterThan(0);
    expect(database.rowCensus.some(({ table, kind }) => table === 'runtime_state_store' && kind.startsWith('server-ws-qbox:'))).toBe(true);
}

function expectEverySendWrittenAndReceipted(observations: RoomSendCellObservations): void {
    const lastOfferAtMs = Math.max(...observations.sends.map((send) => send.sentAtMs));
    expect(observations.observationEndedAtMs).toBeGreaterThanOrEqual(lastOfferAtMs + OBSERVATION_TAIL_MS);
    expect(observations.sends.filter((send) => send.sentAtMs < send.dueAtMs)).toEqual([]);
    const report = computeRoomSendReport(observations);
    expect(report.unmatched).toEqual({
        sendsWithARepeatedMsgId: 0,
        arrivalsOfUnknownMessage: 0,
        arrivalsAtUnexpectedRecipient: 0,
        handOffsOfUnknownMessage: 0,
        receiptsOfUnknownMessage: 0,
        receiptsOfASendNotAccepted: 0,
        controlsOfUnknownMessage: 0,
        unclassifiedControls: 0,
        resendsOfUnknownMessage: 0,
        sendEndsOfUnknownMessage: 0,
        declinedRepairsOfUnknownMessage: 0,
        acksOfUnknownMessage: 0
    });
    expect(report.sends.attempted).toBe(SENDS);
    expect(report.sends.byAcceptance.admitted + report.sends.byAcceptance['pending-admission']).toBe(SENDS);
    expect([report.sends, report.resends, report.acks].map((offers) => offers.threwByErrorName)).toEqual([{}, {}, {}]);
    // Exactly-once is no part of what a run must show. The server hands a send to its application before the
    // compare-and-set that completes the delivery, hands it off again when that write lost, and its router then
    // publishes the copies again; a client drops the repeat. So neither `handedMoreThanOnce` nor
    // `copiesReadMoreThanOnce` is asserted: each depends on which write wins.
    expect(report.delivery).toMatchObject({ copiesExpected: COPIES, copiesRead: COPIES });
    expect(report.recipientDelays.copiesReadBeforeTheirOffer).toBe(0);
    // A receipt may be read again: an instance without the origin's socket announces a receipt row to the cluster and
    // leaves it to be taken again until an instance holding that socket takes it or the row expires, so
    // `moreThanOneTerminal` is no part of what a run must show.
    expect(report.receipts).toMatchObject({
        expected: SENDS,
        complete: SENDS,
        timedOut: 0,
        admittedWithoutTerminal: 0,
        noReceipt: 0
    });
    // One ACK for each copy, each answered as a control by the instance its recipient's socket is on, whichever
    // instance admitted the send.
    expect(report.acks).toMatchObject({ offered: COPIES, byAcceptance: { control: COPIES } });
}

/**
 * Of sends that name the room's ordering key: the envelope of every copy a socket read named one, no copy reached a
 * socket ahead of an earlier send of its publisher, and none past a predecessor never written. The absence of a NACK
 * or a repair request is no part of it: the server reports a gap whenever a later send of a track is admitted first.
 */
function expectEveryCopyWrittenInTrackOrder(observations: RoomSendCellObservations): void {
    const report = computeRoomSendReport(observations);
    expect(report.delivery.copiesNamingAnOrderingKey).toBe(COPIES);
    expect(report.delivery.copiesReadOutOfOfferOrder).toBe(0);
    expect(report.tracks).toMatchObject({ kind: 'ordering-key', copiesReadPastAnUnreadPredecessor: 0 });
}

/**
 * Pins that the three instances count in one record on PostgreSQL: every send's head there ended `complete`, naming
 * each of its fourteen recipients confirmed, though they ACKed on three instances, four, five and five. A record an
 * instance kept in its own memory would leave no head on PostgreSQL, and one instance's count would never complete a
 * send.
 */
async function expectEveryReceiptEndedCompleteInTheSharedRecord(
    observations: RoomSendCellObservations,
    record: ALReceiptRecord
): Promise<void> {
    const ended = await Promise.all(observations.sends.map(async (send) => {
        const read = await record.read({ originPeerId: send.publisherPeerId, msgId: send.msgId });
        const head = read.right?.head;
        return {
            msgId: send.msgId,
            phase: head?.phase,
            confirmed: head?.phase === 'complete' ? [...head.confirmedRecipientPeerIds].sort() : undefined
        };
    }));
    expect(ended).toEqual(observations.sends.map((send) => ({
        msgId: send.msgId,
        phase: 'complete',
        confirmed: [...send.expectedRecipientPeerIds].sort()
    })));
}

/** The receipt record of the run's store namespace, read through a client of its own on the run's schema. */
async function openRunReceiptRecord(databaseUrl: string, runId: string): Promise<ALReceiptRecord> {
    const client = await createRuntimeStatePostgresSql(toPostgresJsConnectionUrl(databaseUrl));
    onTestFinished(async () => await client.end());
    const stores = createPSqlALReceiptRecordStores({
        repository: new PSqlRuntimeStateRepository(client),
        namespace: toRoomSendStoreNamespace(runId),
        nowMs: Date.now
    });
    return new ALReceiptRecord({ ...stores, nowMs: Date.now });
}

/** The two things the server tells a sender of a gap in a track: a `gap` NACK and a `missing-seq` repair request. */
function isGapControl(control: RoomSendCellControl): boolean {
    return control.type === 'nack' ? control.reason === 'gap' : control.reason === 'missing-seq';
}

/**
 * A schema of the run's own with empty copies of the tables its instances write, dropped when the test ends, and the
 * database URL that names it. An instance's outbox worker takes every WS outbox row it can see, whatever store
 * namespace wrote it, so a run shares its tables with no other test's rows.
 */
async function createRunSchema(runId: string): Promise<string> {
    const databaseUrl = new URL(requirePostgresDatabaseUrl());
    const postgres = await import('postgres');
    const sql = postgres.default(databaseUrl.toString(), { max: 1, idle_timeout: 1, onnotice: () => undefined });
    const schema = `alm_cell_${runId.replaceAll('-', '_')}`;
    onTestFinished(async () => {
        try {
            await sql`drop schema if exists ${sql(schema)} cascade`;
        }
        finally {
            await sql.end();
        }
    });
    const [{ sourceSchema }] = await sql<{ sourceSchema: string; }[]>`select current_schema() as "sourceSchema"`;
    await sql`create schema ${sql(schema)}`;
    for (const table of RUN_TABLES) {
        await sql`
            create table ${sql(schema)}.${sql(table)} (like ${sql(sourceSchema)}.${sql(table)} including all)
        `;
    }
    databaseUrl.searchParams.set('schema', schema);
    return databaseUrl.toString();
}
