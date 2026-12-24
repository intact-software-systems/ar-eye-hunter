import { Temporal } from '@js-temporal/polyfill';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import {
    toRtcRttMutationReceiptId,
    toRtcRttTopologyOutboxId
} from '@shared-server/rallar-system/rtc-rtt/mutation/rtc-rtt-mutation-identifiers.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { GroupTopologyConfigRepository } from '@shared-server/rallar-system/topology/config/persistence/group-topology-config-repository.ts';
import type { RtcDeadLinkReportResult } from '@shared-server/rallar-system/topology/dead-link-report/compute-rtc-dead-link-report.ts';
import { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import { readRtcDeadLinkReportsOfRoom } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-repository.ts';
import type { StoredRtcDeadLinkReport } from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { computeRtcTopologyOutboxInsert } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-entry.ts';
import { RtcTopologyExecutionRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import { RtcTopologySnapshotRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { computeNoRttTopologyNextHops } from '@shared-server/rallar-system/topology/planning/compute-no-rtt-topology-next-hops.ts';
import { createRtcTopologyWorkHandler } from '@shared-server/rallar-system/topology/replay/work/create-rtc-topology-work-handler.ts';
import { computeCoalescedRtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import { createGroupTopologyRuntimeOwners } from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { StoredGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';
import { toCanonicalGroupTopologyConfigPatch } from '@shared/api/group-topology-config-canonical.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { RTC_TOPOLOGY_OUTBOX_TOPIC } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../../../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    appointDeadLinkRoomLeader,
    createLayout,
    createReportRepository,
    seedDeadLinkRoom,
    seedLayouts,
    toTreeLayout
} from '../../../rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { createRtcTopologyRttMeasurement } from '../../../rallar-system/topology/rtc-topology-test-fixtures.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresSqlCall } from './create-postgres-sql-call.ts';
import { deletePostgresRunRows } from './delete-postgres-run-rows.ts';
import { recordPostgresStatements, type PostgresStatementLog } from './record-postgres-statements.ts';
import { toPostgresRunAuthSession } from './to-postgres-run-auth-session.ts';

export interface PlayerReport {
    readonly device: 'phone' | 'laptop' | 'bob';
    readonly reportId: string;
    /** Bob when absent. */
    readonly reportedSessionId?: string;
}

export interface Hold {
    /** Settles when the held work has read. */
    readonly reached: Promise<void>;
    release(): void;
}

export interface DeadLinkServer {
    report(input: PlayerReport): Promise<RtcDeadLinkReportResult>;
    holdAfterNextRead(): Hold;
    /** Runs the room's due plan work until none is left. */
    plan(): Promise<void>;
    /** Settles when the next plan has read either the room's reports or the inputs of its stored layout, not both. */
    holdBetweenNextPlanReads(): Hold;
    /** Settles when the next plan was computed from what it read and is about to be written. */
    holdBeforeNextPlanWrite(): Hold;
}

export interface DeadLinkPostgresRoom {
    readonly sql: PSqlSql;
    readonly log: PostgresStatementLog;
    readonly clock: { nowEpochMs: number; };
    readonly servers: readonly [DeadLinkServer, DeadLinkServer];
    storeNextLayout(pairs: readonly (readonly [string, string])[]): Promise<void>;
    readReports(): Promise<readonly StoredRtcDeadLinkReport[]>;
    readLayout(): Promise<RallarOverlayTopologySnapshot>;
    /** Moves the servers' clocks on. The queue reads the database's clock, so what is due by theirs is made due by it. */
    letTimePass(durationMs: number): Promise<void>;
    /** Queues the plan work that a change of the room's players or configuration queues. */
    enqueueMembershipPlan(): Promise<void>;
    /** Queues the plan work of a round-trip time measured between Carol and Bob. */
    enqueueRttRefresh(): Promise<void>;
    /** Changes a threshold that no layout of so small a room depends on. */
    changeUnusedThreshold(): Promise<void>;
    session(name: 'phone' | 'laptop' | 'bob' | 'carol'): string;
}

interface CreateDeadLinkServerInput {
    readonly sql: PSqlSql;
    readonly groupRef: GroupRef;
    readonly runId: string;
    readonly clock: DeadLinkPostgresRoom['clock'];
}

/** Two servers, each with its own connections, over a room whose tree is led by Bob, who is the neighbour of both of Alice's devices and of Carol. */
export async function withDeadLinkPostgresRoom(nowEpochMs: number, run: (room: DeadLinkPostgresRoom) => Promise<void>): Promise<void> {
    const databaseUrl = requirePostgresDatabaseUrl();
    await withPostgresClients({
        namespace: null,
        clientCount: 2,
        createClient: () => createRuntimeStatePostgresSql(databaseUrl, 4)
    }, async (clients) => {
        const runId = createRunIdOfTreeAroundBob();
        const groupRef = { applicationId: runId, workspaceId: 'workspace', groupId: 'room' };
        const log: PostgresStatementLog = { statements: [], transactions: 0 };
        const sql = recordPostgresStatements(requirePostgresClient(clients, 0), log, null);
        const clock = { nowEpochMs };
        const runtimeState = new PSqlRuntimeStateRepository(sql);
        const sessions = new AuthSessionRepository(runtimeState);
        try {
            const groups = createTestGroupStateRepository(runtimeState, new PSqlGroupStateEventRepository(sql));
            await seedDeadLinkRoom({
                groups,
                groupRef,
                nowEpochMs,
                players: [
                    { principalId: 'alice', sessionId: `phone-${runId}` },
                    { principalId: 'alice', sessionId: `laptop-${runId}` },
                    { principalId: 'bob', sessionId: `bob-${runId}` },
                    { principalId: 'carol', sessionId: `carol-${runId}` }
                ]
            });
            await appointDeadLinkRoomLeader(groups, groupRef, { principalId: 'bob', sessionId: `bob-${runId}` });
            const configs = new GroupTopologyConfigRepository(runtimeState);
            const treeConfig: StoredGroupTopologyConfig = {
                groupRef,
                config: { topologyKind: 'tree', degreeLimit: 5, treeMinSize: 6, meshMinSize: 16, meshParamK: 2 },
                version: 1,
                createdAtEpochMs: nowEpochMs,
                updatedAtEpochMs: nowEpochMs,
                updatedByPrincipalId: 'alice',
                requestId: `${runId}-config`
            };
            const committedConfig = await configs.commitConfig(treeConfig, null);
            for (const device of ['phone', 'laptop', 'bob']) {
                const username = device === 'bob' ? 'bob' : 'alice';
                await sessions.putSession({
                    ...toPostgresRunAuthSession(device, runId, nowEpochMs),
                    clientId: username,
                    username
                });
            }
            await seedLayouts(runtimeState, [
                toTreeLayout(createLayout(groupRef, 7, ['phone', 'laptop', 'carol'].map((name) => [`bob-${runId}`, `${name}-${runId}`])), 5)
            ]);
            const readLayout = async (): Promise<RallarOverlayTopologySnapshot> => {
                const layout = await new RtcTopologySnapshotRepository(runtimeState).findSnapshot(groupRef);
                if (layout === undefined) {
                    throw new Error('Expected the room to have a layout');
                }
                return layout;
            };
            await run({
                sql,
                log,
                clock,
                servers: [
                    createDeadLinkServer({ sql, groupRef, runId, clock }),
                    createDeadLinkServer({ sql: requirePostgresClient(clients, 1), groupRef, runId, clock })
                ],
                storeNextLayout: async (pairs) => {
                    const { version } = await readLayout();
                    await seedLayouts(runtimeState, [
                        toTreeLayout(createLayout(groupRef, version + 1, pairs.map(([left, right]) => [`${left}-${runId}`, `${right}-${runId}`])), 5)
                    ]);
                },
                readReports: async () => await readRtcDeadLinkReportsOfRoom(runtimeState, groupRef),
                letTimePass: async (durationMs) => {
                    clock.nowEpochMs += durationMs;
                    await sql`
                        update resource_inbox
                        set next_ts = now() at time zone 'utc'
                        where ri_resource like ${`%${runId}%`}
                          and next_ts <= ${new Date(clock.nowEpochMs).toISOString()}::timestamptz at time zone 'utc'
                    `;
                },
                readLayout,
                enqueueMembershipPlan: async () => await enqueueMembershipPlan({ sql, groupRef, runId, clock }),
                enqueueRttRefresh: async () => await enqueueRttRefresh({ sql, groupRef, runId, clock }),
                changeUnusedThreshold: async () => {
                    if (committedConfig.status !== 'accepted') {
                        throw new Error('Expected the room to have a stored topology config');
                    }
                    await configs.commitConfig({
                        ...treeConfig,
                        config: { ...treeConfig.config, meshMinSize: 17 },
                        version: 2,
                        requestId: `${runId}-config-threshold`
                    }, committedConfig.storageRevision);
                },
                session: (name) => `${name}-${runId}`
            });
        }
        finally {
            await deletePostgresRunRows(sql, runId);
        }
    });
}

/** A tree without round-trip times follows the session ids, so ids are drawn until the one led by Bob has him beside everybody. */
function createRunIdOfTreeAroundBob(): string {
    for (;;) {
        const runId = `dead-link-${crypto.randomUUID()}`;
        const nextHopsBySessionId = computeNoRttTopologyNextHops({
            topology: 'tree',
            activeSessionIds: ['bob', 'carol', 'laptop', 'phone'].map((name) => `${name}-${runId}`),
            preferredSourceSessionId: `bob-${runId}`,
            degreeLimit: 5,
            meshParamK: 2
        });
        if (nextHopsBySessionId[`bob-${runId}`].length === 3) {
            return runId;
        }
    }
}

function createDeadLinkServer({ sql, groupRef, runId, clock }: CreateDeadLinkServerInput): DeadLinkServer {
    const queue = createPSqlResourceInboxRepository(sql, () => new Date());
    const results = new ResourceInboxResultsRepository(sql);
    const reader = new InboxQueueReader(new PSqlQueueBox(queue, Temporal.Now.instant), { newLaneConcurrency: 1 });
    const runtimeState = new PSqlRuntimeStateRepository(sql);
    const sessions = new AuthSessionRepository(runtimeState);
    const reports = createReportRepository(
        runtimeState,
        createTestGroupStateRepository(runtimeState, new PSqlGroupStateEventRepository(sql))
    );
    const hold = createHoldPoint();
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
                await hold.pass();
                return read;
            },
            writeAcceptance: async (transaction, acceptance) => await reports.writeAcceptance(transaction, acceptance)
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
        holdAfterNextRead: hold.holdNext,
        ...createPlanServer({ sql, groupRef, runId, clock })
    };
}

function createPlanServer(
    { sql, groupRef, runId, clock }: CreateDeadLinkServerInput
): Pick<DeadLinkServer, 'plan' | 'holdBeforeNextPlanWrite' | 'holdBetweenNextPlanReads'> {
    const now = () => clock.nowEpochMs;
    const reader = new OutboxQueueReader(
        new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date(now())), () => Temporal.Instant.fromEpochMilliseconds(now()))
    );
    const runtimeState = new PSqlRuntimeStateRepository(sql);
    const groups = createTestGroupStateRepository(runtimeState, new PSqlGroupStateEventRepository(sql));
    const hold = createHoldPoint();
    const readHold = createHoldPoint();
    const executions = new RtcTopologyExecutionRepository(runtimeState, undefined, now);
    const readPlanInputs = executions.readTopologyInputFingerprint.bind(executions);
    const { planning } = createGroupTopologyRuntimeOwners({
        findGroupSnapshotByRef: async (ref) => await groups.readSnapshot(ref),
        readCurrentGroupSnapshot: async (ref) => await groups.readSnapshot(ref),
        readRttMeasurements: () => [],
        readDeadLinkReports: async (ref) => {
            const reports = await readRtcDeadLinkReportsOfRoom(runtimeState, ref);
            await readHold.pass();
            return reports;
        },
        readLifecyclePolicy: async (ref) => await groups.readLifecyclePolicy(ref),
        configRepository: new GroupTopologyConfigRepository(runtimeState),
        topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeState),
        topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now })
    });
    const database = Object.assign(createPostgresSqlCall(sql, sql), {
        begin: async <T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T> => {
            await hold.pass();
            return await sql.begin(write);
        }
    });
    reader.onOutboxMessageDo(
        AppOutboxType.RTC_TOPOLOGY_RECOMPUTE,
        createRtcTopologyWorkHandler({
            nowEpochMs: now,
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            outboxQueueReader: reader,
            database,
            topologyPlanning: planning,
            executionRepository: Object.assign(executions, {
                readTopologyInputFingerprint: async (ref: GroupRef) => {
                    const planInputs = await readPlanInputs(ref);
                    await readHold.pass();
                    return planInputs;
                }
            }),
            serviceId: runId
        }),
        [RTC_TOPOLOGY_OUTBOX_TOPIC]
    );
    return {
        plan: async () => {
            while (await countDuePlanWork(sql, runId) > 0) {
                await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createAppInboxTestResilience(10));
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
        },
        holdBeforeNextPlanWrite: hold.holdNext,
        holdBetweenNextPlanReads: readHold.holdNext
    };
}

async function countDuePlanWork(sql: PSqlSql, runId: string): Promise<number> {
    const [row] = await sql<{ count: number; }[]>`
        select count(*)::int as count from resource_inbox
        where ri_topic_id = ${RTC_TOPOLOGY_OUTBOX_TOPIC}
          and ri_resource like ${`%${runId}%`}
          and ri_status in ('NEW', 'RETRY')
          and (next_ts is null or next_ts <= now() at time zone 'utc')
    `;
    return row.count;
}

async function enqueueMembershipPlan({ sql, groupRef, runId, clock }: CreateDeadLinkServerInput): Promise<void> {
    const group = await readSeededRoom(sql, groupRef);
    const { entries } = createPSqlResourceInboxRepository(sql, () => new Date(clock.nowEpochMs));
    const { entry } = computeCoalescedRtcTopologyGroupRevisionWork({
        traceId: `${runId}-trace`,
        aggregateRef: groupRef,
        groupSnapshot: group,
        origin: 'automatic',
        requestedAtEpochMs: clock.nowEpochMs - 10_000,
        expireAtEpochMs: clock.nowEpochMs + 600_000,
        timing: { window: { debounceMs: 500, maxWaitMs: 5_000 }, replanNotBeforeEpochMs: null, expectedMembersArrived: false, sessionDrainStarted: false },
        senderId: runId,
        previousEntry: null
    }).entryWrite;
    await sql`delete from resource_inbox where ri_resource_id = ${entry.key.resourceId} and fk_ext_bank_id = ${entry.key.contextId}`;
    await entries.writeIfAbsentOrMatch(entry);
}

async function enqueueRttRefresh({ sql, groupRef, runId, clock }: CreateDeadLinkServerInput): Promise<void> {
    const group = await readSeededRoom(sql, groupRef);
    const rtt = createRtcTopologyRttMeasurement({ sessionIdFrom: `carol-${runId}`, sessionIdTo: `bob-${runId}`, rttMs: 40, version: 1 });
    const receiptId = toRtcRttMutationReceiptId(rtt);
    const resourceId = toRtcRttTopologyOutboxId(receiptId, groupRef, `sha256:${'a'.repeat(64)}`);
    const { entry } = computeRtcTopologyOutboxInsert({
        traceId: `${runId}-trace`,
        commandId: resourceId,
        aggregateRef: groupRef,
        acceptedCausalRevision: group.causalRevision,
        groupSnapshot: group,
        effectKind: 'rtc-topology-recompute',
        createdAtEpochMs: clock.nowEpochMs,
        expireAtEpochMs: clock.nowEpochMs + 600_000,
        senderId: runId,
        resourceId,
        requestOptions: toCanonicalGroupTopologyConfigPatch({}),
        publish: true,
        payloadKind: 'rtt-refresh',
        rtt,
        refinementObservationId: receiptId
    });
    await createPSqlResourceInboxRepository(sql, () => new Date(clock.nowEpochMs)).entries.writeIfAbsentOrMatch(entry);
}

async function readSeededRoom(sql: PSqlSql, groupRef: GroupRef): Promise<GroupSnapshot> {
    const groups = createTestGroupStateRepository(new PSqlRuntimeStateRepository(sql), new PSqlGroupStateEventRepository(sql));
    const group = await groups.readSnapshot(groupRef);
    if (group === undefined) {
        throw new Error('Expected the seeded room');
    }
    return group;
}

interface HoldPoint {
    /** Waits here when the pass is held; every other pass goes on at once. */
    pass(): Promise<void>;
    holdNext(): Hold;
}

function createHoldPoint(): HoldPoint {
    let hold: { readonly reached: () => void; readonly released: Promise<void>; } | undefined;
    return {
        pass: async () => {
            const held = hold;
            hold = undefined;
            held?.reached();
            await held?.released;
        },
        holdNext: () => {
            const reached = Promise.withResolvers<void>();
            const released = Promise.withResolvers<void>();
            hold = { reached: reached.resolve, released: released.promise };
            return { reached: reached.promise, release: released.resolve };
        }
    };
}
