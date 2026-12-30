import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { APP_INBOX_RESERVATION_LEASE_MS } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import {
    GROUPS_NAMESPACE,
    IDEMPOTENT_NAMESPACE,
    MEMBERS_NAMESPACE
} from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES } from '../../rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type TerminablePostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresSqlCall } from './test-support/create-postgres-sql-call.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace
} from './test-support/postgres-app-inbox-worker-runtime.ts';
import { createPostgresAppInboxWorkerServices } from './test-support/postgres-app-inbox-worker-services.ts';
import { unwrapAppInboxResult } from './test-support/postgres-group-app-inbox-mutation.ts';
import {
    enqueueGroupFormationCommand,
    readAppInboxRowState,
    seedGroupFormation,
    toJoinCommand,
    type GroupFormationCommand,
    type QueuedGroupFormationCommand
} from './test-support/postgres-group-formation-fixture.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

const JOINER = 'bob';
const LEASE_MARGIN_MS = 10_000;

type LossMoment = 'before-commit' | 'after-commit';

/** What one connection sees of the rows the join writes. */
interface JoinRows {
    readonly members: number;
    readonly groupRevision: number;
    readonly events: number;
    readonly receipts: number;
    readonly appOutboxRows: number;
    readonly wsOutboxRows: number;
    readonly results: number;
}

const NOT_JOINED: JoinRows = { members: 0, groupRevision: 0, events: 0, receipts: 0, appOutboxRows: 0, wsOutboxRows: 0, results: 0 };
const JOINED_ONCE: JoinRows = { members: 1, groupRevision: 1, events: 1, receipts: 1, appOutboxRows: 1, wsOutboxRows: 1, results: 1 };

/** What a server saw of its own transaction before it was lost. */
interface LostTransaction {
    readonly backendPid: number;
    readonly rowsInTransaction: JoinRows;
}

interface JoinCluster {
    /** A connection of neither server. */
    readonly observer: PSqlSql;
    readonly command: GroupFormationCommand;
    /** The queued join, whose caller waits for its result outside both servers. */
    readonly queued: QueuedGroupFormationCommand;
    /** Repeats the caller's request. */
    readonly repeat: () => Promise<QueuedGroupFormationCommand>;
    readonly createServerSql: () => Promise<TerminablePostgresSql>;
}

describe('An AppInbox command whose server is lost', () => {
    postgresIt('leaves no write of the lost server before its commit and is run once by another server after the lease', async () => {
        const cluster = await createJoinCluster();
        const { observer, command, queued } = cluster;
        expect(await readJoinRows(observer)).toEqual(NOT_JOINED);

        const lost = await loseServerWhileItRunsTheCommand(cluster, 'before-commit');

        expect(lost.rowsInTransaction).toEqual(JOINED_ONCE);
        expect(await readJoinRows(observer)).toEqual(NOT_JOINED);
        expect(await readAppInboxRowState(observer, command.queueKey)).toEqual({ status: EntityStatus.RESERVED, attempts: 1, hasResult: false });

        const successor = createServer(await cluster.createServerSql(), 'successor');
        await ageReservation(observer, APP_INBOX_RESERVATION_LEASE_MS - LEASE_MARGIN_MS);
        expect(await successor.runPass()).toBe(0);
        expect(await readAppInboxRowState(observer, command.queueKey)).toEqual({ status: EntityStatus.RESERVED, attempts: 1, hasResult: false });
        expect(await readJoinRows(observer)).toEqual(NOT_JOINED);

        await ageReservation(observer, LEASE_MARGIN_MS);
        expect(await successor.runPass()).toBe(1);

        expect(await readAppInboxRowState(observer, command.queueKey)).toEqual({ status: EntityStatus.COMPLETED, attempts: 2, hasResult: true });
        expect(await readJoinRows(observer)).toEqual(JOINED_ONCE);
        const answer = unwrapAppInboxResult(await queued.result);
        expect(unwrapAppInboxResult(await (await cluster.repeat()).result)).toEqual(answer);
        expect(await successor.runPass()).toBe(0);
        expect(await readJoinRows(observer)).toEqual(JOINED_ONCE);
    }, 30_000);

    postgresIt('is not run again when its server is lost after the commit, before that server learns of it', async () => {
        const cluster = await createJoinCluster();
        const { observer, command, queued } = cluster;

        await loseServerWhileItRunsTheCommand(cluster, 'after-commit');
        expect(await readJoinRows(observer)).toEqual(JOINED_ONCE);

        const successor = createServer(await cluster.createServerSql(), 'successor');
        await ageReservation(observer, APP_INBOX_RESERVATION_LEASE_MS + LEASE_MARGIN_MS);
        expect(await successor.runPass()).toBe(0);
        expect(await readAppInboxRowState(observer, command.queueKey)).toEqual({ status: EntityStatus.COMPLETED, attempts: 1, hasResult: true });
        expect(await readJoinRows(observer)).toEqual(JOINED_ONCE);
        const answer = unwrapAppInboxResult(await queued.result);
        expect(unwrapAppInboxResult(await (await cluster.repeat()).result)).toEqual(answer);
        expect(await readJoinRows(observer)).toEqual(JOINED_ONCE);
    }, 30_000);
});

/** A group of its own schema with one queued join that no server has claimed. */
async function createJoinCluster(): Promise<JoinCluster> {
    const storage = await createResourceInboxTestStorage('app_inbox_lost_server', 4);
    onTestFinished(storage.close);
    const observer = storage.sql;
    const [{ schema }] = await observer<{ schema: string; }[]>`select current_schema() as schema`;
    const fixture = await seedGroupFormation({
        sql: observer,
        scope: { applicationId: 'lost-server-test', workspaceId: crypto.randomUUID() },
        activeMemberIds: [],
        atEpochMs: Date.now(),
        requestIdFor: (semanticId) => semanticId
    });
    const ingress = createPostgresAppInboxWorkerRuntime({
        sql: observer,
        serviceId: 'ingress',
        atEpochMs: Date.now(),
        newLaneHeldRows: undefined,
        trace: createPostgresAppInboxWorkerTrace()
    });
    const command = toJoinCommand({ runtime: ingress, fixture, principalId: JOINER, requestId: 'join-bob' });
    const repeat = async () => await enqueueGroupFormationCommand(observer, command);
    return {
        observer,
        command,
        queued: await repeat(),
        repeat,
        createServerSql: async () => {
            const url = new URL(requirePostgresDatabaseUrl());
            url.searchParams.set('search_path', schema);
            const sql = await createRuntimeStatePostgresSql(url.href, 4);
            onTestFinished(sql.terminate);
            return sql;
        }
    };
}

/** One API server's AppInbox on its own connections; `transactionSql` opens its command transactions. */
function createServer(sql: PSqlSql, serviceId: string, transactionSql: PSqlSql = sql) {
    const { inbox } = createPostgresAppInboxWorkerServices({
        sql,
        transactionSql,
        serviceId,
        atEpochMs: Date.now(),
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        newLaneConcurrency: 1,
        newLaneHeldRows: undefined,
        flightEntryListener: undefined,
        holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES,
        completionWaitMs: 10_000,
        trace: createPostgresAppInboxWorkerTrace()
    });
    const resilience = createAppInboxTestResilience();
    /** Resolves with how many rows the pass claimed. */
    const runPass = async (): Promise<number> => await inbox.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, resilience);
    return { runPass };
}

/** Lets a server claim and run the command up to the moment, then closes its connections for good, as its exit does. */
async function loseServerWhileItRunsTheCommand(cluster: JoinCluster, moment: LossMoment): Promise<LostTransaction> {
    const sql = await cluster.createServerSql();
    const reached = Promise.withResolvers<LostTransaction>();
    const server = createServer(sql, 'lost', stopAtCommit(sql, moment, reached.resolve));
    const ended = server.runPass().then((): never => {
        throw new Error('The server finished its pass before it was lost');
    });
    const lost = await Promise.race([reached.promise, ended]);
    await sql.terminate();
    await waitForBackendEnd(cluster.observer, lost.backendPid);
    return lost;
}

/** Runs each transaction to the moment and never returns to its caller: an exited process runs nothing afterwards. */
function stopAtCommit(source: PSqlSql, moment: LossMoment, reach: (lost: LostTransaction) => void): PSqlSql {
    const exited = new Promise<never>(() => undefined);
    return Object.assign(createPostgresSqlCall(source, source), {
        begin: async <T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T> => {
            const written = Promise.withResolvers<LostTransaction>();
            const transaction = source.begin(async (open) => {
                await write(open);
                const [{ pid }] = await open<{ pid: number; }[]>`select pg_backend_pid() as pid`;
                written.resolve({ backendPid: pid, rowsInTransaction: await readJoinRows(open) });
                if (moment === 'before-commit') {
                    await exited;
                }
            });
            transaction.catch(written.reject);
            const lost = await written.promise;
            if (moment === 'after-commit') {
                await transaction;
            }
            reach(lost);
            return await exited;
        }
    });
}

async function waitForBackendEnd(sql: PSqlSql, backendPid: number): Promise<void> {
    await expect.poll(
        async () => await sql<object[]>`select pid from pg_stat_activity where pid = ${backendPid}`,
        { timeout: 10_000, interval: 5 }
    ).toEqual([]);
}

/** Moves the claim of the reserved or finished command back on the database clock, by which its lease ends. */
async function ageReservation(sql: PSqlSql, elapsedMs: number): Promise<void> {
    await sql`
        update resource_inbox set start_ts = start_ts - ${elapsedMs}::int * interval '1 millisecond'
        where ri_type_id = ${EnqueuedType.APP_INBOX}
    `;
}

async function readJoinRows(sql: PSqlSql): Promise<JoinRows> {
    const [rows] = await sql<JoinRows[]>`
        select
            (select count(*) from runtime_state_store
             where store_namespace = ${MEMBERS_NAMESPACE} and store_key like ${`%${JOINER}%`})::int as "members",
            (select revision from runtime_state_store where store_namespace = ${GROUPS_NAMESPACE})::int as "groupRevision",
            (select count(*) from group_state_events where event_json like ${`%${JOINER}%`})::int as "events",
            (select count(*) from runtime_state_store
             where store_namespace = ${IDEMPOTENT_NAMESPACE} and store_key like '%:request=group-app-inbox%')::int as "receipts",
            (select count(*) from resource_inbox where ri_type_id = ${EnqueuedType.APP_OUTBOX})::int as "appOutboxRows",
            (select count(*) from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX})::int as "wsOutboxRows",
            (select count(*) from resource_inbox_results)::int as "results"
    `;
    return rows;
}
