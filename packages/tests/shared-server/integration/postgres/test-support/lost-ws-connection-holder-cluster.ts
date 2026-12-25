import { expect } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { startLostWsConnectionHolderReconciliation } from '@shared-server/rallar-system/client-state/connection-holder/start-lost-ws-connection-holder-reconciliation.ts';
import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';

import { createApiV1WsConnectionHolderLeases } from '../../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresTestRequestIdFactory } from './create-postgres-test-request-id-factory.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './delete-postgres-run-rows.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace,
    type PostgresAppInboxWorkerRuntime
} from './postgres-app-inbox-worker-runtime.ts';
import { tallyPostgresStateWork, type PostgresStateWork } from './record-postgres-statements.ts';

/** Each instance's poll runs every 200 ms, as the API's runs every 5 s. */
export const POLL_INTERVAL_MS = 200;

/** One API process: its holder id is its stream, and its connects read holder leases as the API reads them. */
/**
 * The run's connects have to happen, not to be fast: a machine that stalls past the product's 10 s wait would
 * otherwise end the run with a 503 before any instance is lost.
 */
export const CONNECT_COMPLETION_WAIT_MS = 90_000;

export interface LostHolderInstance {
    readonly holderId: string;
    readonly sql: PostgresSql;
    readonly runtime: PostgresAppInboxWorkerRuntime;
    /** The state work of the runtime's commands; the instance's poll and the run's own reads are not in it. */
    readonly stateWork: PostgresStateWork;
}

/** What every row of one run shares, whichever instance writes it. */
export interface LostHolderRun {
    /** Carried by every scope, session and request id the run writes, so its rows can be found and removed. */
    readonly runId: string;
    readonly setupSql: PostgresSql;
    readonly scope: StateScope;
    /** The database's clock when the run began: every socket and presence of the run is dated from it. */
    readonly atEpochMs: number;
    readonly requestIdFor: (semanticId: string) => string;
}

export interface LostHolderCluster<Name extends string> extends LostHolderRun {
    /** No instance has a stream until the run registers one. */
    readonly instances: Readonly<Record<Name, LostHolderInstance>>;
}

export interface LostHolderClusterInput<Name extends string> {
    readonly applicationId: string;
    readonly instanceNames: readonly Name[];
}

/** An instance's poll failures and the holders it found absent, which no instance of a run may report. */
export interface LostHolderPollObservations {
    readonly failures: Error[];
    readonly absentHolderIds: string[];
}

/** Instances' polls, which a phase stops while it needs a lost holder's records to stay as they are. */
export interface LostHolderPolls {
    start(): void;
    /** Resolves once each poll's pass in flight has settled; a stopped poll can be started again. */
    stop(): Promise<void>;
}

/** A lost instance's last renewal leaves it this lease, and it renews no more: it is lost there. */
const LOST_LEASE_MS = 2_000;
/** Long enough that no lease lapses while the sessions connect; a live instance keeps it to the end. */
const LIVE_LEASE_MS = 10 * 60 * 1_000;

export async function withLostHolderCluster<Name extends string>(
    input: LostHolderClusterInput<Name>,
    test: (cluster: LostHolderCluster<Name>) => Promise<void>
): Promise<void> {
    const databaseUrl = requirePostgresDatabaseUrl();
    const setupSql = await createRuntimeStatePostgresSql(databaseUrl, 4);
    const runId = crypto.randomUUID();
    // Each instance has its own pool, as each API process has.
    const holders = await Promise.all(input.instanceNames.map(async (name) => ({
        name,
        holderId: crypto.randomUUID(),
        sql: await createRuntimeStatePostgresSql(databaseUrl, 8)
    })));
    const holderIds = holders.map((holder) => holder.holderId);
    try {
        const atEpochMs = await readDatabaseEpochMs(setupSql);
        const instances = Object.fromEntries(holders.map((holder) => [holder.name, createInstance({ ...holder, atEpochMs })]));
        await test({
            runId,
            setupSql,
            scope: { applicationId: input.applicationId, workspaceId: runId },
            atEpochMs,
            instances: instances as Record<Name, LostHolderInstance>,
            requestIdFor: createPostgresTestRequestIdFactory(runId)
        });
    }
    finally {
        await deletePostgresRunRows(setupSql, runId);
        await setupSql`delete from rtc_topology_delivery_stream where stream_id = any(${holderIds}::uuid[])`;
        expect(await readPostgresRunRowCounts(setupSql, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
        await Promise.all([setupSql, ...holders.map((holder) => holder.sql)].map(async (sql) => await sql.end()));
    }
}

/** The instance's process starts: its stream is registered with a lease it keeps to the end of the run. */
export async function registerHolderStream(run: LostHolderRun, instance: LostHolderInstance): Promise<void> {
    const registered = await new PSqlRtcTopologyDeliveryRepository(run.setupSql).registerStream({
        streamId: instance.holderId,
        leaseDurationMs: LIVE_LEASE_MS
    });
    expect(registered.status).toBe('registered');
}

/** The instance's last renewal: it is lost here, and its lease lapses 2 s later, never renewed again. */
export async function loseHolder(run: LostHolderRun, instance: LostHolderInstance): Promise<void> {
    await new PSqlRtcTopologyDeliveryRepository(run.setupSql).renewStreamLease({ streamId: instance.holderId, leaseDurationMs: LOST_LEASE_MS });
}

/** The instant the lost instance lapsed at, from the first lease read that finds it lapsed. */
export async function readFirstLapse(run: LostHolderRun, lost: LostHolderInstance): Promise<number> {
    const leases = createApiV1WsConnectionHolderLeases(run.setupSql);
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const [lease] = await leases.readHolderLeases([lost.holderId]);
        if (lease?.state === 'lapsed') {
            return lease.lapsedAtEpochMs;
        }
        await waitMs(25);
    }
    throw new Error('The lost instance never lapsed');
}

/** The state work of the instances' commands so far, added up. */
export function sumStateWork(instances: readonly LostHolderInstance[]): PostgresStateWork {
    return instances.reduce<PostgresStateWork>((sum, { stateWork }) => ({
        statements: sum.statements + stateWork.statements,
        rows: sum.rows + stateWork.rows,
        storedValues: sum.storedValues + stateWork.storedValues
    }), { statements: 0, rows: 0, storedValues: 0 });
}

export function createLostHolderPolls(instances: readonly LostHolderInstance[], observations: LostHolderPollObservations): LostHolderPolls {
    let running: readonly (() => Promise<void>)[] = [];
    return {
        start: () => {
            running = instances.map((instance) => startLostHolderPoll(instance, observations));
        },
        stop: async () => {
            const stopping = running;
            running = [];
            await Promise.all(stopping.map(async (stop) => await stop()));
        }
    };
}

export async function readDatabaseEpochMs(sql: PSqlSql): Promise<number> {
    const [row] = await sql<{ epoch_ms: number; }[]>`select floor(extract(epoch from clock_timestamp()) * 1000)::double precision as epoch_ms`;
    if (row === undefined) {
        throw new Error('The database clock read returned no row');
    }
    return row.epoch_ms;
}

export async function waitForDatabaseClock(sql: PSqlSql, epochMs: number): Promise<void> {
    while (await readDatabaseEpochMs(sql) <= epochMs) {
        await waitMs(50);
    }
}

export function waitMs(delayMs: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function createInstance(input: Readonly<{ holderId: string; sql: PostgresSql; atEpochMs: number; }>): LostHolderInstance {
    const stateWork: PostgresStateWork = { statements: 0, rows: 0, storedValues: 0 };
    return {
        holderId: input.holderId,
        sql: input.sql,
        stateWork,
        runtime: createPostgresAppInboxWorkerRuntime({
            sql: tallyPostgresStateWork(input.sql, stateWork),
            serviceId: `lost-holder-${input.holderId}`,
            atEpochMs: input.atEpochMs,
            newLaneConcurrency: 8,
            newLaneHeldRows: undefined,
            holderLeases: createApiV1WsConnectionHolderLeases(input.sql),
            completionWaitMs: CONNECT_COMPLETION_WAIT_MS,
            trace: createPostgresAppInboxWorkerTrace()
        })
    };
}

/** An instance's poll, wired as the API wires it but polling every 200 ms. */
function startLostHolderPoll(instance: LostHolderInstance, observations: LostHolderPollObservations): () => Promise<void> {
    return startLostWsConnectionHolderReconciliation({
        records: createWsConnectionHolderRecordReader({ repository: new PSqlRuntimeStateRepository(instance.sql), nowMs: Date.now }),
        leases: createApiV1WsConnectionHolderLeases(instance.sql),
        ownHolderId: instance.holderId,
        closes: { groupStateInboxService: instance.runtime.group, appClientInboxService: instance.runtime.client },
        timers: createDefaultBackgroundTimers(),
        intervalMs: POLL_INTERVAL_MS,
        onAbsentHolder: (holderId) => observations.absentHolderIds.push(holderId),
        onFailure: (error) => observations.failures.push(error)
    });
}
