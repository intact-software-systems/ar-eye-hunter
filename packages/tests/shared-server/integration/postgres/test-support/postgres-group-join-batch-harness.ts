import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { GroupEvent } from '@shared/api/group-types.ts';
import type { Key } from '@shared/queuebox/ResourceEntry.ts';

import { createWorkerHold, type WorkerHold } from '../../../../shared/alm/create-worker-hold.ts';
import { createTestGroupStateRuntime, type GroupStateTestService } from '../../../rallar-system/group-state/group-state-test-runtime.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { cleanupRuntimeState } from '../presence/presence-expiry-concurrency-test-runtime.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace,
    type PostgresAppInboxWorkerRuntime,
    type PostgresAppInboxWorkerTrace
} from './postgres-app-inbox-worker-runtime.ts';
import {
    deleteGroupFormationQueueRows,
    enqueueGroupFormationCommand,
    requireFormationValue,
    seedGroup,
    type GroupFormationCommand,
    type GroupFormationCommandResult,
    type GroupFormationFixture
} from './postgres-group-formation-fixture.ts';

export interface JoinBatchServer {
    readonly runtime: PostgresAppInboxWorkerRuntime;
    readonly trace: PostgresAppInboxWorkerTrace;
    /** Holds the server's first transaction after `runtime.armBarrier()`, once its compute is done. */
    readonly hold: WorkerHold;
}

export interface JoinBatchCluster {
    readonly setupSql: PostgresSql;
    readonly rooms: readonly GroupFormationFixture[];
    readonly servers: readonly JoinBatchServer[];
}

export interface JoinBatchClusterInput {
    readonly serverCount: number;
    readonly roomCount: number;
    readonly maxMembers: number | null;
    readonly requestIdFor: (semanticId: string) => string;
    readonly run: (cluster: JoinBatchCluster) => Promise<void>;
}

export interface QueuedCommand {
    readonly command: GroupFormationCommand;
    readonly result: Promise<GroupFormationCommandResult>;
}

/** What an API server claims per pass and holds at once. */
const NEW_LANE_CONCURRENCY = 4;
const NEW_LANE_HELD_ROWS = 16;

/** Servers over one database and rooms owned by alice, in which bob is a member. */
export async function withJoinBatchCluster(input: JoinBatchClusterInput): Promise<void> {
    const databaseUrl = requirePostgresDatabaseUrl();
    const setupSql = await createRuntimeStatePostgresSql(databaseUrl, 2);
    const serverSqls = await Promise.all(
        Array.from({ length: input.serverCount }, async () => await createRuntimeStatePostgresSql(databaseUrl, 6))
    );
    const scope = { applicationId: `join-batch-${crypto.randomUUID()}`, workspaceId: 'workspace-1' };
    const holds = serverSqls.map(() => createWorkerHold());
    try {
        const atEpochMs = Date.now();
        const rooms: GroupFormationFixture[] = [];
        for (let index = 1; index <= input.roomCount; index++) {
            rooms.push(
                await seedGroup({
                    sql: setupSql,
                    groupRef: { ...scope, groupId: `room-${index}` },
                    maxMembers: input.maxMembers,
                    activeMemberIds: ['bob'],
                    atEpochMs,
                    requestIdFor: (semanticId) => input.requestIdFor(`${semanticId}-${index}`)
                })
            );
        }
        const servers = serverSqls.map((sql, index): JoinBatchServer => {
            const hold = requireFormationValue(holds[index], 'server hold');
            const trace = createPostgresAppInboxWorkerTrace();
            const runtime = createPostgresAppInboxWorkerRuntime({
                sql,
                serviceId: `join-batch-server-${index}`,
                newLaneConcurrency: NEW_LANE_CONCURRENCY,
                newLaneHeldRows: NEW_LANE_HELD_ROWS,
                atEpochMs: atEpochMs + 1_000,
                beforeMutationTransaction: hold.arrive,
                trace
            });
            return { runtime, trace, hold };
        });
        await input.run({ setupSql, rooms, servers });
    }
    finally {
        holds.forEach((hold) => hold.release());
        await cleanupRuntimeState(setupSql, scope.applicationId);
        await deleteGroupFormationQueueRows(setupSql, scope.applicationId);
        await Promise.all([setupSql.end(), ...serverSqls.map((sql) => sql.end())]);
    }
}

/** Makes the room one that needs a code, with a banned member. */
export async function requireJoinCode(
    sql: PSqlSql,
    room: GroupFormationFixture,
    input: { readonly joinCode: string; readonly bannedPrincipalId: string; readonly requestIdFor: (semanticId: string) => string; }
): Promise<void> {
    const service = createSetupService(sql, room);
    const { groupId, ...scope } = room.groupRef;
    const owner = { actorPrincipalId: 'alice', actorSessionId: 'alice-session' };
    await service.updateGroup(scope, groupId, { ...owner, joinMode: 'code', requestId: input.requestIdFor(`${groupId}-mode`) });
    await service.rotateGroupJoinCode(scope, groupId, {
        ...owner,
        joinCode: input.joinCode,
        expiresAtEpochMs: room.atEpochMs + 3_600_000,
        requestId: input.requestIdFor(`${groupId}-code`)
    });
    await service.banGroupMember(scope, groupId, input.bannedPrincipalId, { ...owner, requestId: input.requestIdFor(`${groupId}-ban`) });
}

/** Another server's join, written without a pass of the servers under test. */
export async function joinElsewhere(sql: PSqlSql, room: GroupFormationFixture, principalId: string, requestId: string): Promise<void> {
    const { groupId, ...scope } = room.groupRef;
    await createSetupService(sql, room)
        .joinGroup(scope, groupId, { actorPrincipalId: principalId, actorSessionId: `${principalId}-session`, requestId });
}

function createSetupService(sql: PSqlSql, room: GroupFormationFixture): GroupStateTestService {
    return createTestGroupStateRuntime({
        runtimeRepository: new PSqlRuntimeStateRepository(sql),
        groupStateEventStoreFor: () => new PSqlGroupStateEventRepository(sql),
        now: () => room.atEpochMs,
        serviceId: 'join-batch-setup'
    }).service;
}

/** Queues the commands one after another, so their rows are claimed in this order. */
export async function enqueueCommandsInOrder(
    sql: PostgresSql,
    commands: readonly GroupFormationCommand[]
): Promise<readonly QueuedCommand[]> {
    const queued: QueuedCommand[] = [];
    for (const command of commands) {
        queued.push({ command, result: (await enqueueGroupFormationCommand(sql, command)).result });
    }
    return queued;
}

export interface JoinAnswer {
    readonly eventOf: string;
    readonly snapshotVersion: number;
    readonly activeMemberCount: number;
}

/** What tells one caller's answer from another's: whose event it carries and the room as of it, or the refusal. */
export function toJoinAnswer(result: GroupFormationCommandResult): JoinAnswer | string {
    return result.fold<JoinAnswer | string>(
        (failure) => `${failure.status} ${failure.denial?.code ?? failure.code}: ${failure.message}`,
        (durable) => {
            if (!('result' in durable) || !('event' in durable.result)) {
                throw new TypeError('A join answers with its room');
            }
            const { event, snapshot } = durable.result;
            return {
                eventOf: event === null ? 'nobody' : String(event.payload?.principalId),
                snapshotVersion: snapshot.group.snapshotVersion,
                activeMemberCount: snapshot.group.activeMemberCount
            };
        }
    );
}

export async function readResults(queued: readonly QueuedCommand[]): Promise<readonly GroupFormationCommandResult[]> {
    return await Promise.all(queued.map(({ result }) => result));
}

/** The transactions that stored the commands' results, in the commands' order; rows of one transaction share its id. */
export async function readResultTransactionIds(
    sql: PSqlSql,
    keys: readonly Key[]
): Promise<readonly string[]> {
    const ids: string[] = [];
    for (const key of keys) {
        const [row] = await sql<{ transaction_id: string; }[]>`
            select xmin::text as transaction_id from resource_inbox_results
            where ris_topic_id = ${key.topicId} and ris_resource_id = ${key.resourceId} and fk_ext_bank_id = ${key.contextId}
        `;
        ids.push(requireFormationValue(row, `stored result of ${key.resourceId}`).transaction_id);
    }
    return ids;
}

/** Moves the claims' start past the lease, as if the server that holds them had stopped that long ago. */
export async function lapseLeases(sql: PSqlSql, keys: readonly Key[]): Promise<void> {
    for (const key of keys) {
        await sql`
            update resource_inbox set start_ts = start_ts - interval '1 hour'
            where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId} and fk_ext_bank_id = ${key.contextId}
              and ri_status = 'RESERVED'
        `;
    }
}

/** Leaves the row as another server's claim of it does, made this long ago. */
export async function claimElsewhere(sql: PSqlSql, key: Key, secondsAgo: number): Promise<void> {
    await sql`
        update resource_inbox set ri_attempts = ri_attempts + 1,
            start_ts = (now() at time zone 'UTC') - ${secondsAgo}::float8 * interval '1 second'
        where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId} and fk_ext_bank_id = ${key.contextId}
    `;
}

/** Resolves once this many of the commands are claimed and unfinished. */
export async function waitForClaimed(sql: PSqlSql, keys: readonly Key[], count: number): Promise<void> {
    const resourceIds = keys.map((key) => key.resourceId);
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
        const [row] = await sql<{ claimed: number; }[]>`
            select count(*)::int as claimed from resource_inbox
            where ri_status = 'RESERVED' and ri_resource_id = any(${resourceIds}::varchar[])
        `;
        if (row !== undefined && row.claimed >= count) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Fewer than ${count} commands were claimed`);
}

/** The room's joins as its event readers meet them, oldest first. */
export async function readJoinEvents(room: GroupFormationFixture, afterSnapshotVersion: number): Promise<readonly GroupEvent[]> {
    return (await room.repository.listEvents(room.groupRef))
        .filter((event) => event.eventType === 'member-joined' && event.snapshotVersion > afterSnapshotVersion);
}
