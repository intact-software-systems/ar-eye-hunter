import { PSqlFragment } from '../../../../postgres/p-sql-fragment.ts';
import type { PSqlSql } from '../../../../postgres/p-sql-sql.ts';
import { toReversedKeySuffixBounds } from '../../../../runtime-state/postgres/runtime-state-sql-values.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '../../persistence/client-state-runtime-namespaces.ts';
import { clientStateSessionStorageKeySuffix } from '../../persistence/client-state-session-storage-key.ts';
import type {
    HeldWsConnectionVersion,
    NewerWsConnection,
    NewerWsConnectionReader
} from '../newer-ws-connection-reader.ts';

interface NewerWsConnectionRow {
    readonly position: number;
    readonly generation_version: string;
    readonly is_counted_open: boolean;
}

/** One statement a page: per session one range of the reversed-key index, which every scope of the session id shares. */
export function createPSqlNewerWsConnectionReader(sql: PSqlSql): NewerWsConnectionReader {
    return {
        readNewerConnections: async (held) => {
            const rows = await sql<NewerWsConnectionRow[]>(...toNewerWsConnectionStatement(held).toStatement());
            return rows.map((row) => toNewerWsConnection(held, row));
        }
    };
}

/**
 * A client session row's key ends with its session, so reversed it starts with it.
 * A row names a WebSocket where its connection is its generation; an HTTP connect stores the caller's own values.
 */
function toNewerWsConnectionStatement(
    held: readonly HeldWsConnectionVersion[]
): PSqlFragment<string | readonly string[]> {
    const bounds = held.map((version) =>
        toReversedKeySuffixBounds(clientStateSessionStorageKeySuffix(version.sessionId))
    );
    return PSqlFragment.of`
      select requested.position::integer as position,
             newest.generation_version::text as generation_version,
             newest.is_counted_open
      from unnest(
             ${bounds.map((bound) => bound.reversedSuffix)}::text[],
             ${bounds.map((bound) => bound.reversedSuffixEnd)}::text[],
             ${held.map((version) => String(version.generationVersion))}::bigint[]
           ) with ordinality as requested(reversed_suffix, reversed_suffix_end, generation_version, position)
      cross join lateral (
             select (stored.session ->> 'generationVersion')::bigint as generation_version,
                    stored.session ->> 'status' = 'active' as is_counted_open
             from (
                    select entry.store_value::jsonb as session
                    from runtime_state_store as entry
                    where entry.store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE}
                      and reverse(entry.store_key) collate "C" >= requested.reversed_suffix
                      and reverse(entry.store_key) collate "C" < requested.reversed_suffix_end
                    offset 0
                  ) as stored
             where stored.session ->> 'transport' = 'ws'
               and stored.session ->> 'connectionId' = stored.session ->> 'generationId'
             order by generation_version desc nulls last
             limit 1
           ) as newest
      where newest.generation_version > requested.generation_version
    `.toPlannedPerExecution();
}

function toNewerWsConnection(held: readonly HeldWsConnectionVersion[], row: NewerWsConnectionRow): NewerWsConnection {
    const requested = held[row.position - 1];
    if (requested === undefined) {
        throw new Error('A newer WebSocket connection was read for a session that was not asked for');
    }
    return {
        sessionId: requested.sessionId,
        generationVersion: Number(row.generation_version),
        isCountedOpen: row.is_counted_open
    };
}
