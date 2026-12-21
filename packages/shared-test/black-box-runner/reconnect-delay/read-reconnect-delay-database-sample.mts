import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { decodeWsConnectionHolderRecordEntry } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';

import { createApiV1WsConnectionHolderLeases } from '../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import type { ReconnectDelayDatabaseSample } from './compute-reconnect-delay-instants.ts';

export interface ReconnectDelayDatabaseSampleInput {
    readonly sessionId: string;
    /** Unknown until the session's first holder record names it. */
    readonly oldHolderId: string | null;
}

interface ClockAndExpiryRow {
    readonly database_epoch_ms: number;
    readonly lease_expires_at_epoch_ms: number | null;
}

/**
 * One sample by the API's own readers: holder records as the lost-holder poll decodes them, and the old holder's lease
 * as the API's holder-lease query judges it, margin included. The clocks are read last, so whatever a sample found had
 * happened by its instant: a database-observed instant is an upper bound, late by at most one poll interval.
 */
export async function readReconnectDelayDatabaseSample(
    sql: PSqlSql,
    input: ReconnectDelayDatabaseSampleInput
): Promise<ReconnectDelayDatabaseSample> {
    const entries = await new PSqlRuntimeStateRepository(sql).findAllEntries(
        CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE
    );
    const holderGenerations = entries
        .map((entry) => decodeWsConnectionHolderRecordEntry(entry).record)
        .filter((record) => record.connection.authSession.sessionId === input.sessionId)
        .map((record) => ({ holderId: record.holderId, generationId: record.connection.generationId }));
    const [lease] = input.oldHolderId === null
        ? []
        : await createApiV1WsConnectionHolderLeases(sql).readHolderLeases([input.oldHolderId]);
    const [clock] = await sql<ClockAndExpiryRow[]>`
        select
          floor(extract(epoch from clock_timestamp()) * 1000)::double precision as database_epoch_ms,
          (select floor(extract(epoch from lease_expires_at) * 1000)::double precision
             from rtc_topology_delivery_stream where stream_id::text = ${input.oldHolderId}) as lease_expires_at_epoch_ms
    `;
    const harnessEpochMs = Date.now();
    if (clock === undefined) {
        throw new Error('The database clock read returned no row');
    }
    return {
        databaseEpochMs: Number(clock.database_epoch_ms),
        harnessEpochMs,
        holderGenerations,
        oldHolderLease: lease?.state ?? 'absent',
        oldHolderLeaseExpiresAtEpochMs: clock.lease_expires_at_epoch_ms === null
            ? null
            : Number(clock.lease_expires_at_epoch_ms)
    };
}
