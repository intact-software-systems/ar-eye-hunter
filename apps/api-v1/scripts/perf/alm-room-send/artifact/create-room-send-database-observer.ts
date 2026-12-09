import postgres, { type Sql } from 'postgres';

import { toPostgresJsConnectionUrl } from '../../../../src/db/api-v1-database-lifecycle.ts';
import {
    readStateWritePostgresCounters,
    readStateWriteWalDifference
} from '../../read-state-write-postgres-counters.ts';
import type { RoomSendInstance } from '../instance/create-room-send-instance.ts';
import {
    computeRoomSendDatabaseFigures,
    type RoomSendDatabaseFigures,
    type RoomSendDatabaseReading,
    type RoomSendRowCensusEntry
} from '../report/compute-room-send-database-figures.ts';

/** The instances as the observer reads them: their executor counters, in memory. */
export type RoomSendObservedInstance = Pick<RoomSendInstance, 'instanceIndex' | 'readExecutorCounters'>;

/** What the observer read at the opening of the send window. */
export interface RoomSendDatabaseOpening {
    readonly reading: RoomSendDatabaseReading;
    readonly executorByInstance: readonly (ReturnType<RoomSendInstance['readExecutorCounters']>)[];
}

/** What a run reads of its database beside its instances, over one connection of its own. */
export interface RoomSendDatabaseObserver {
    readOpening(instances: readonly RoomSendObservedInstance[]): Promise<RoomSendDatabaseOpening>;
    /**
     * What the database did since the opening, read once the instances' pools have closed: each of their backends
     * adds its counts to the statistics as it exits, so the observer waits `STATISTICS_SETTLE_MS` first.
     */
    readFiguresSince(
        opening: RoomSendDatabaseOpening,
        instances: readonly RoomSendObservedInstance[]
    ): Promise<RoomSendDatabaseFigures>;
    close(): Promise<void>;
}

/**
 * How long the observer waits for the statistics of the instances' closed backends: a backend reports its counts at
 * most once a second while it lives, and once more as it exits.
 */
const STATISTICS_SETTLE_MS = 1_100;

interface RoomSendDatabaseCountRow {
    readonly commits_including_autocommit: number | string;
    readonly rollbacks_including_autocommit: number | string;
    readonly rows_inserted: number | string;
    readonly rows_updated: number | string;
    readonly rows_deleted: number | string;
}

interface RoomSendRowCensusRow {
    readonly table_name: RoomSendRowCensusEntry['table'];
    readonly kind: string;
    readonly row_count: number;
}

/**
 * One connection to the run's database, which reads nothing of the instances' own and writes nothing. Its own
 * statements are in the database's counts it reads, the same few in every run. The URL is a credential and no part of
 * what it returns.
 */
export function createRoomSendDatabaseObserver(
    databaseUrl: string,
    sleep: (delayMs: number) => Promise<void>
): RoomSendDatabaseObserver {
    const sql = postgres(toPostgresJsConnectionUrl(databaseUrl), {
        max: 1,
        idle_timeout: 0,
        onnotice: () => undefined
    });
    return {
        readOpening: async (instances) => ({
            reading: await readRoomSendDatabaseReading(sql),
            executorByInstance: instances.map((instance) => instance.readExecutorCounters())
        }),
        readFiguresSince: async (opening, instances) => {
            await sleep(STATISTICS_SETTLE_MS);
            const after = await readRoomSendDatabaseReading(sql);
            return computeRoomSendDatabaseFigures({
                before: opening.reading,
                after,
                walBytes: await readStateWriteWalDifference({
                    sql,
                    before: opening.reading.walLsn,
                    after: after.walLsn
                }),
                executorByInstance: instances.map((instance, index) => ({
                    instanceIndex: instance.instanceIndex,
                    before: opening.executorByInstance[index],
                    after: instance.readExecutorCounters()
                })),
                rowCensus: await readRoomSendRowCensus(sql)
            });
        },
        close: () => sql.end()
    };
}

async function readRoomSendDatabaseReading(sql: Sql): Promise<RoomSendDatabaseReading> {
    const counters = await readStateWritePostgresCounters(sql);
    const [row] = await sql<RoomSendDatabaseCountRow[]>`
        select xact_commit as commits_including_autocommit,
               xact_rollback as rollbacks_including_autocommit,
               tup_inserted as rows_inserted,
               tup_updated as rows_updated,
               tup_deleted as rows_deleted
        from pg_stat_database
        where datname = current_database()
    `;
    if (row === undefined) {
        throw new Error('pg_stat_database did not return the current database');
    }
    return {
        ...counters,
        commitsIncludingAutocommit: Number(row.commits_including_autocommit),
        rollbacksIncludingAutocommit: Number(row.rollbacks_including_autocommit),
        rowsInserted: Number(row.rows_inserted),
        rowsUpdated: Number(row.rows_updated),
        rowsDeleted: Number(row.rows_deleted)
    };
}

/**
 * The rows of the tables a run writes: a queue row by its type, topic and status; a state row by its namespace,
 * with the run's id in it written `<run>`, and the first part of its key after that namespace.
 */
async function readRoomSendRowCensus(sql: Sql): Promise<readonly RoomSendRowCensusEntry[]> {
    const rows = await sql<RoomSendRowCensusRow[]>`
        select 'resource_inbox' as table_name,
               ri_type_id || ' ' || ri_topic_id || ' ' || ri_status as kind,
               count(*)::int as row_count
        from resource_inbox
        group by 2
        union all
        select 'resource_inbox_results', 'all', count(*)::int
        from resource_inbox_results
        union all
        select 'runtime_state_store',
               regexp_replace(store_namespace, '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '<run>') || ' ' ||
                   split_part(
                       case
                           when starts_with(store_key, store_namespace || ':')
                               then substr(store_key, length(store_namespace) + 2)
                           else store_key
                       end,
                       ':',
                       1
                   ),
               count(*)::int
        from runtime_state_store
        group by 2
    `;
    return rows.map((row) => ({ table: row.table_name, kind: row.kind, rows: row.row_count }));
}
