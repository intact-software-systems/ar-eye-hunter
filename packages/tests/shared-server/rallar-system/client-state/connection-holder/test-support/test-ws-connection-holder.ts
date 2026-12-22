import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type {
    WsConnectionHolderLease,
    WsConnectionHolderLeaseReader
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import {
    computeWsConnectionHolderRecorded,
    type WsConnectionHolderRecord,
    type WsConnectionHolderRecordRef
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { computeRuntimeStateGuardedBatchWrite } from '@shared-server/runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import { writeRuntimeStateGuardedBatch } from '@shared-server/runtime-state/postgres/write-runtime-state-guarded-batch.ts';

/** The holder a test's connects name when the test is not about which process holds a socket. */
export const TEST_WS_CONNECTION_HOLDER_ID = '00000000-0000-4000-8000-00000000c0de';

/** The lapse instant of a test's lapsed holder, when the test is not about when it lapsed. */
export const TEST_WS_CONNECTION_HOLDER_LAPSED_AT_EPOCH_MS = 1_700_000_000_000;

/** The version of a test record's generation when the test is not about the order of generations. */
export const TEST_WS_CONNECTION_GENERATION_VERSION = 11;

/** Every holder reads live: a test that does not name the fence keeps the meaning it had before the fence. */
export const LIVE_WS_CONNECTION_HOLDER_LEASES: WsConnectionHolderLeaseReader = {
    readHolderLeases: async (holderIds) => holderIds.map((holderId) => toTestWsConnectionHolderLease(holderId, 'live'))
};

/** The lease a test names by its state alone. */
export function toTestWsConnectionHolderLease(
    holderId: string,
    state: WsConnectionHolderLease['state']
): WsConnectionHolderLease {
    return state === 'lapsed'
        ? { holderId, state, lapsedAtEpochMs: TEST_WS_CONNECTION_HOLDER_LAPSED_AT_EPOCH_MS }
        : { holderId, state };
}

/** The record a connect of the given generation writes for its holder, its connection otherwise fixed. */
export function toTestWsConnectionHolderRecord(
    ref: WsConnectionHolderRecordRef,
    expireAtEpochMs: number
): WsConnectionHolderRecord {
    return {
        version: 2,
        holderId: ref.holderId,
        connection: toTestConnection(ref),
        generationVersion: TEST_WS_CONNECTION_GENERATION_VERSION,
        expireAtEpochMs
    };
}

/** Writes the row a connect writes: the computed insert, here as the guard of its own guarded batch statement. */
export async function writeTestWsConnectionHolderRecord(sql: PSqlSql, stored: WsConnectionHolderRecord): Promise<void> {
    const insert = computeWsConnectionHolderRecorded({ ...stored, current: null });
    if (insert === null) {
        throw new Error('Expected an insert of an absent record');
    }
    const result = await writeRuntimeStateGuardedBatch(
        sql,
        computeRuntimeStateGuardedBatchWrite({ guard: insert, effects: [] })
    );
    if (result.guard.status !== 'applied') {
        throw new Error(`Expected the record insert to apply, not ${result.guard.status}`);
    }
}

function toTestConnection(ref: WsConnectionHolderRecordRef): ClientAuthorisedWsSessionConnectAppInboxPayload {
    return {
        authSession: {
            clientId: 'alice',
            username: 'alice',
            sessionId: ref.sessionId,
            issuedAtEpochMs: 1_700_000_000_000,
            expiresAtEpochMs: 1_700_000_060_000
        },
        generationId: ref.generationId,
        generationStartedAtEpochMs: 1_700_000_001_000,
        scope: { applicationId: 'app', workspaceId: 'default' },
        principalId: 'alice',
        clientInstanceId: 'alice-browser',
        displayName: 'Alice',
        userAgent: null,
        platform: 'web',
        capabilities: [],
        expiresAtEpochMs: 1_700_000_060_000
    };
}
