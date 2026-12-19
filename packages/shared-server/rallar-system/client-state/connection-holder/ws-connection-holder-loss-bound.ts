import { DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS } from './start-lost-ws-connection-holder-reconciliation.ts';
import { WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS } from './ws-connection-holder-lease.ts';

/** Configured time to the first eligible survivor poll. Database stalls and close processing add latency. */
export function computeWsConnectionHolderLossBoundMs(holderLeaseMs: number): number {
    return holderLeaseMs + WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS + DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS;
}

interface WsConnectionHolderRetirement {
    readonly streamRetireAfterLapseMs: number;
    readonly reservationLeaseMs: number;
}

interface WsConnectionHolderRetirementIssue {
    readonly code: 'ws-connection-holder-stream-retirement-within-reservation-lease';
    readonly message: string;
}

/** A connect accepted before loss can still record this holder until its reservation lease ends. */
export function validateWsConnectionHolderRetirement(
    input: WsConnectionHolderRetirement
): readonly WsConnectionHolderRetirementIssue[] {
    if (input.streamRetireAfterLapseMs > input.reservationLeaseMs) {
        return [];
    }
    return [{
        code: 'ws-connection-holder-stream-retirement-within-reservation-lease',
        message:
            `A lapsed stream retired ${input.streamRetireAfterLapseMs} ms after its lapse must wait longer ` +
            `than the ${input.reservationLeaseMs} ms reservation lease`
    }];
}
