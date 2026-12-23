import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import type { RtcDeadLinkReportResult } from '@shared-server/rallar-system/topology/dead-link-report/compute-rtc-dead-link-report.ts';
import { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import {
    decodeStoredRtcDeadLinkReport,
    RTC_DEAD_LINK_REPORTS_NAMESPACE,
    toRtcDeadLinkReportPlacesKeyPrefix,
    type StoredRtcDeadLinkReport
} from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { evictExpiredRuntimeStateRows } from '@shared-server/runtime-state/postgres/runtime-state-expiry-worker.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createLayout,
    createReportRepository,
    seedDeadLinkRoom,
    seedLayouts,
    toReportId
} from '../../rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deletePostgresRunRows } from './test-support/delete-postgres-run-rows.ts';
import {
    recordPostgresStatements,
    type PostgresStatementLog,
    type RecordedPostgresStatement
} from './test-support/record-postgres-statements.ts';
import { toPostgresRunAuthSession } from './test-support/to-postgres-run-auth-session.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres dead-link reports', () => {
    postgresIt('give the last place to one of two reports of one user that two servers judge at the same moment', async () => {
        await withRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.report({ device: 'phone', reportId: toReportId(2) });

            const firstHold = first.holdAfterNextRead();
            const firstReport = first.report({ device: 'phone', reportId: toReportId(3) });
            await firstHold.reached;
            const secondHold = second.holdAfterNextRead();
            const secondReport = second.report({ device: 'laptop', reportId: toReportId(1) });
            await secondHold.reached;
            firstHold.release();
            secondHold.release();
            const results = await Promise.all([firstReport, secondReport]);

            expect(results.map((result) => result.status).toSorted()).toEqual(['accepted', 'refused']);
            expect(results.find((result) => result.status === 'refused')).toMatchObject({ reason: 'no-free-place' });
            expect((await room.readReports()).map((report) => report.place)).toEqual([1, 2, 3]);
        });
    }, 60_000);

    postgresIt('write their row, the finished command and its result in one transaction, after five reads', async () => {
        await withRoom(Date.now(), async (room) => {
            const [server] = room.servers;
            room.log.statements.length = 0;

            await server.report({ device: 'phone', reportId: toReportId(1) });

            const { statements } = room.log;
            const lastWrite = statements.findIndex((statement) => statement.text.startsWith('insert into resource_inbox_results'));
            const accepted = statements.slice(0, lastWrite + 1);
            expect(accepted.filter((statement) => statement.transaction === null).map(toVerb)).toEqual(Array(5).fill('select'));
            expect(accepted.filter((statement) => statement.transaction !== null).map(toWrittenTable)).toEqual([
                'resource_inbox',
                'resource_inbox',
                'runtime_state_store',
                'resource_inbox',
                'resource_inbox_results'
            ]);
            expect(new Set(accepted.slice(-3).map((statement) => statement.transaction)).size).toBe(1);
            expect(accepted.at(-3)?.values).toContain(RTC_DEAD_LINK_REPORTS_NAMESPACE);
        });
    }, 60_000);

    postgresIt('are accepted for a link that only the layout just before the stored one has', async () => {
        await withRoom(Date.now(), async (room) => {
            await room.storeNextLayout([['bob', 'laptop'], ['laptop', 'phone']]);

            expect(await room.servers[0].report({ device: 'phone', reportId: toReportId(1) })).toMatchObject({ status: 'accepted' });
        });
    }, 60_000);

    postgresIt('are refused without a read of any layout when the session or a place alone decides', async () => {
        await withRoom(Date.now(), async (room) => {
            const [server] = room.servers;
            const isLayoutRead = (statement: RecordedPostgresStatement) => /rtc-topology:(?:snapshots|publications)/u.test(JSON.stringify(statement.values));

            room.log.statements.length = 0;
            expect(await server.report({ device: 'phone', reportId: toReportId(1), reportedSessionId: 'nobody' }))
                .toMatchObject({ reason: 'not-live-in-room' });
            expect(room.log.statements.filter(isLayoutRead)).toEqual([]);

            for (const ordinal of [2, 3, 4]) {
                expect(await server.report({ device: 'phone', reportId: toReportId(ordinal) })).toMatchObject({ status: 'accepted' });
            }
            room.log.statements.length = 0;
            expect(await server.report({ device: 'phone', reportId: toReportId(5) })).toMatchObject({ reason: 'no-free-place' });
            expect(room.log.statements.filter(isLayoutRead)).toEqual([]);
        });
    }, 60_000);

    postgresIt('free their place at their end and are deleted by the sweep of expired runtime state', async () => {
        await withRoom(Date.now() - 151_000, async (room) => {
            const [server] = room.servers;
            for (const ordinal of [1, 2, 3]) {
                await server.report({ device: 'phone', reportId: toReportId(ordinal) });
            }
            expect(await room.readReports()).toHaveLength(3);

            room.clock.nowEpochMs = Date.now();
            expect(await server.report({ device: 'laptop', reportId: toReportId(4) })).toMatchObject({ status: 'accepted' });
            expect((await room.readReports()).map((report) => report.reportId)).toEqual([4, 2, 3].map(toReportId));

            await evictExpiredRuntimeStateRows({ repository: new PSqlRuntimeStateRepository(room.sql) });
            expect((await room.readReports()).map((report) => report.reportId)).toEqual([toReportId(4)]);
        });
    }, 60_000);
});

function toVerb(statement: RecordedPostgresStatement): string | undefined {
    return statement.text.split(' ', 1)[0];
}

function toWrittenTable(statement: RecordedPostgresStatement): string | undefined {
    return /(?:insert into|update) (\w+)/u.exec(statement.text)?.[1];
}

interface AliceReport {
    readonly device: 'phone' | 'laptop';
    readonly reportId: string;
    /** Bob when absent. */
    readonly reportedSessionId?: string;
}

interface Hold {
    /** Settles when the next report was read and is about to be judged. */
    readonly reached: Promise<void>;
    release(): void;
}

interface ReportServer {
    report(input: AliceReport): Promise<RtcDeadLinkReportResult>;
    holdAfterNextRead(): Hold;
}

interface Room {
    readonly sql: PSqlSql;
    readonly log: PostgresStatementLog;
    readonly clock: { nowEpochMs: number; };
    readonly servers: readonly [ReportServer, ReportServer];
    storeNextLayout(pairs: readonly (readonly [string, string])[]): Promise<void>;
    readReports(): Promise<readonly StoredRtcDeadLinkReport[]>;
}

interface CreateReportServerInput {
    readonly sql: PSqlSql;
    readonly groupRef: GroupRef;
    readonly runId: string;
    readonly clock: Room['clock'];
}

/** Two servers, each with its own connections, over a room where Bob is the neighbour of both of Alice's devices. */
async function withRoom(nowEpochMs: number, run: (room: Room) => Promise<void>): Promise<void> {
    const databaseUrl = requirePostgresDatabaseUrl();
    await withPostgresClients({
        namespace: null,
        clientCount: 2,
        createClient: () => createRuntimeStatePostgresSql(databaseUrl, 4)
    }, async (clients) => {
        const runId = `dead-link-${crypto.randomUUID()}`;
        const groupRef = { applicationId: runId, workspaceId: 'workspace', groupId: 'room' };
        const log: PostgresStatementLog = { statements: [], transactions: 0 };
        const sql = recordPostgresStatements(requirePostgresClient(clients, 0), log, null);
        const clock = { nowEpochMs };
        const runtimeState = new PSqlRuntimeStateRepository(sql);
        const sessions = new AuthSessionRepository(runtimeState);
        try {
            await seedDeadLinkRoom({
                groups: createTestGroupStateRepository(runtimeState, new PSqlGroupStateEventRepository(sql)),
                groupRef,
                nowEpochMs,
                players: [
                    { principalId: 'alice', sessionId: `phone-${runId}` },
                    { principalId: 'alice', sessionId: `laptop-${runId}` },
                    { principalId: 'bob', sessionId: `bob-${runId}` }
                ]
            });
            for (const device of ['phone', 'laptop']) {
                await sessions.putSession({
                    ...toPostgresRunAuthSession(device, runId, nowEpochMs),
                    clientId: 'alice',
                    username: 'alice'
                });
            }
            await seedLayouts(runtimeState, [
                createLayout(groupRef, 7, [[`bob-${runId}`, `phone-${runId}`], [`bob-${runId}`, `laptop-${runId}`]])
            ]);
            await run({
                sql,
                log,
                clock,
                servers: [
                    createReportServer({ sql, groupRef, runId, clock }),
                    createReportServer({ sql: requirePostgresClient(clients, 1), groupRef, runId, clock })
                ],
                storeNextLayout: async (pairs) =>
                    await seedLayouts(runtimeState, [
                        createLayout(groupRef, 8, pairs.map(([left, right]) => [`${left}-${runId}`, `${right}-${runId}`]))
                    ]),
                readReports: async () =>
                    (await runtimeState.findEntriesByPrefix(
                        RTC_DEAD_LINK_REPORTS_NAMESPACE,
                        toRtcDeadLinkReportPlacesKeyPrefix(groupRef, 'alice')
                    )).map(decodeStoredRtcDeadLinkReport)
            });
        }
        finally {
            await deletePostgresRunRows(sql, runId);
        }
    });
}

function createReportServer({ sql, groupRef, runId, clock }: CreateReportServerInput): ReportServer {
    const queue = createPSqlResourceInboxRepository(sql, () => new Date());
    const results = new ResourceInboxResultsRepository(sql);
    const reader = new InboxQueueReader(new PSqlQueueBox(queue, Temporal.Now.instant), { newLaneConcurrency: 1 });
    const runtimeState = new PSqlRuntimeStateRepository(sql);
    const sessions = new AuthSessionRepository(runtimeState);
    const reports = createReportRepository(
        runtimeState,
        createTestGroupStateRepository(runtimeState, new PSqlGroupStateEventRepository(sql))
    );
    let hold: { readonly reached: () => void; readonly released: Promise<void>; } | undefined;
    const service = new RtcDeadLinkReportInboxService({
        inboxQueueReader: reader,
        resourceInboxRepository: queue.entries,
        resourceInboxResultsRepository: results,
        database: sql,
        groupStateService: {
            readIssuedAuthSession: async (sessionId) => await sessions.findBySessionId(sessionId)
        },
        reports: {
            readReport: async (command, atEpochMs) => {
                const read = await reports.readReport(command, atEpochMs);
                const held = hold;
                hold = undefined;
                held?.reached();
                await held?.released;
                return read;
            },
            writeReport: async (transaction, write) => await reports.writeReport(transaction, write)
        },
        nowEpochMs: () => clock.nowEpochMs
    }, {
        serviceId: runId,
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        timing: undefined,
        options: { nowEpochMs: () => clock.nowEpochMs },
        wakeOwningQueue: () => undefined
    });
    return {
        report: async ({ device, reportId, reportedSessionId = `bob-${runId}` }) => {
            const reporterSessionId = `${device}-${runId}`;
            const { key } = await service.enqueue({
                request: { groupRef, reporterSessionId, reportedSessionId, reportId },
                alSenderId: reporterSessionId,
                traceId: `${runId}-trace`
            });
            for (;;) {
                await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(10));
                const result = await results.findByKey(key);
                if (result !== undefined) {
                    return JSON.parse(result.resource);
                }
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
        },
        holdAfterNextRead: () => {
            const reached = Promise.withResolvers<void>();
            const released = Promise.withResolvers<void>();
            hold = { reached: reached.resolve, released: released.promise };
            return { reached: reached.promise, release: released.resolve };
        }
    };
}
