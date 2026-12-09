import type { PSqlExecutorCounters } from '@shared-server/postgres/p-sql-sql.ts';

/**
 * PostgreSQL's cumulative counts of the run's database at one instant, as `pg_stat_database` and the WAL position
 * give them. A backend adds its counts to the statistics at most once a second, so a reading is late by up to that.
 */
export interface RoomSendDatabaseReading {
    readonly walLsn: string;
    readonly sharedBufferHits: number;
    readonly sharedBufferReads: number;
    readonly commitsIncludingAutocommit: number;
    readonly rollbacksIncludingAutocommit: number;
    readonly rowsInserted: number;
    readonly rowsUpdated: number;
    readonly rowsDeleted: number;
}

/** One kind of row the run left in one table, read once observation ended. */
export interface RoomSendRowCensusEntry {
    readonly table: 'resource_inbox' | 'resource_inbox_results' | 'runtime_state_store';
    /** For `resource_inbox` its type, topic and status; for `runtime_state_store` the first part of its key. */
    readonly kind: string;
    readonly rows: number;
}

/** One instance's executor counters at the opening of the send window and at the end of observation. */
export interface RoomSendExecutorReadings {
    readonly instanceIndex: number;
    /** Undefined when the instance's handle counts nothing. */
    readonly before: Pick<PSqlExecutorCounters, 'statements' | 'executorWaitMs'> | undefined;
    readonly after: Pick<PSqlExecutorCounters, 'statements' | 'executorWaitMs'> | undefined;
}

export interface ComputeRoomSendDatabaseFiguresInput {
    readonly before: RoomSendDatabaseReading;
    readonly after: RoomSendDatabaseReading;
    /** The WAL written between the two readings, as PostgreSQL measured the distance between their positions. */
    readonly walBytes: number;
    readonly executorByInstance: readonly RoomSendExecutorReadings[];
    readonly rowCensus: readonly RoomSendRowCensusEntry[];
}

export interface RoomSendExecutorFigures {
    readonly instanceIndex: number;
    /** Null when the instance's handle counts nothing. */
    readonly statements: number | null;
    readonly executorWaitMs: number | null;
}

/**
 * What the database did from the opening of the send window to the end of observation. Every count but the
 * executors' is the whole database's, so a run on a database of its own counts its own work and the readings'.
 */
export interface RoomSendDatabaseFigures {
    /** The cluster's WAL position moved, not the database's: a checkpoint in the window adds full-page images. */
    readonly walBytes: number;
    readonly sharedBufferHits: number;
    readonly sharedBufferReads: number;
    /** `xact_commit`: each autocommit statement is one, so this is no count of transactions. */
    readonly commitsIncludingAutocommit: number;
    readonly rollbacksIncludingAutocommit: number;
    readonly rowsInserted: number;
    readonly rowsUpdated: number;
    readonly rowsDeleted: number;
    /** The statements each instance sent through its handle, in the order of the instances. */
    readonly executorByInstance: readonly RoomSendExecutorFigures[];
    /** The instances' statements together; null when one instance's handle counts none. */
    readonly statements: number | null;
    /** In the order of their table, then of their kind. */
    readonly rowCensus: readonly RoomSendRowCensusEntry[];
}

export function computeRoomSendDatabaseFigures(input: ComputeRoomSendDatabaseFiguresInput): RoomSendDatabaseFigures {
    const { before, after } = input;
    const executorByInstance = input.executorByInstance.map(computeExecutorFigures);
    return {
        walBytes: input.walBytes,
        sharedBufferHits: after.sharedBufferHits - before.sharedBufferHits,
        sharedBufferReads: after.sharedBufferReads - before.sharedBufferReads,
        commitsIncludingAutocommit: after.commitsIncludingAutocommit - before.commitsIncludingAutocommit,
        rollbacksIncludingAutocommit: after.rollbacksIncludingAutocommit - before.rollbacksIncludingAutocommit,
        rowsInserted: after.rowsInserted - before.rowsInserted,
        rowsUpdated: after.rowsUpdated - before.rowsUpdated,
        rowsDeleted: after.rowsDeleted - before.rowsDeleted,
        executorByInstance,
        statements: executorByInstance.some(({ statements }) => statements === null)
            ? null
            : executorByInstance.reduce((sum, { statements }) => sum + (statements ?? 0), 0),
        rowCensus: [...input.rowCensus].sort((left, right) =>
            left.table.localeCompare(right.table) || left.kind.localeCompare(right.kind)
        )
    };
}

function computeExecutorFigures(readings: RoomSendExecutorReadings): RoomSendExecutorFigures {
    const { instanceIndex, before, after } = readings;
    if (before === undefined || after === undefined) {
        return { instanceIndex, statements: null, executorWaitMs: null };
    }
    return {
        instanceIndex,
        statements: after.statements - before.statements,
        executorWaitMs: after.executorWaitMs - before.executorWaitMs
    };
}
