import type { ClientAuthorisedWsSessionDisconnectAppInboxPayload } from '../inbox/app-client-inbox-contracts.ts';
import type { WsConnectionHolderLease } from './ws-connection-holder-lease.ts';
import type { WsConnectionHolderRecordEntry } from './ws-connection-holder-record.ts';

export interface ComputeLostWsConnectionHolderClosesInput {
    readonly lease: WsConnectionHolderLease;
    /** Records the lease's holder holds, as one page of them read. */
    readonly records: readonly WsConnectionHolderRecordEntry[];
}

const LOST_WS_CONNECTION_HOLDER_CLOSE_REASON = 'server-lost';

/**
 * The closes a holder whose lease has lapsed could not write: one per generation it holds, dated at the lapse, or at
 * the generation's start where a process clock ahead of the database's put that start after the lapse, as a clean
 * close never dates before its generation's start. A lease that is live, lapsing or absent gives none.
 */
export function computeLostWsConnectionHolderCloses(
    input: ComputeLostWsConnectionHolderClosesInput
): readonly ClientAuthorisedWsSessionDisconnectAppInboxPayload[] {
    const lease = input.lease;
    if (lease.state !== 'lapsed') {
        return [];
    }
    return input.records.map(({ key, record }) => {
        if (record.holderId !== lease.holderId) {
            throw new TypeError(`WebSocket connection holder record ${key} is not held by ${lease.holderId}`);
        }
        return {
            connection: record.connection,
            generationVersion: record.generationVersion,
            disconnectedAtEpochMs: Math.max(lease.lapsedAtEpochMs, record.connection.generationStartedAtEpochMs),
            reason: LOST_WS_CONNECTION_HOLDER_CLOSE_REASON
        };
    });
}
