import type {
    WsConnectionHolderLease,
    WsConnectionHolderLeaseReader
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';

/** The holder a test's connects name when the test is not about which process holds a socket. */
export const TEST_WS_CONNECTION_HOLDER_ID = '00000000-0000-4000-8000-00000000c0de';

/** The lapse instant of a test's lapsed holder, when the test is not about when it lapsed. */
export const TEST_WS_CONNECTION_HOLDER_LAPSED_AT_EPOCH_MS = 1_700_000_000_000;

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
