/**
 * How long after a holder's lease expires it still reads `lapsing` rather than `lapsed`: a renewal racing the expiry
 * commits within its one statement, well inside this margin, so a lease read `lapsed` was not renewed.
 */
export const WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS = 1_000;

/**
 * The liveness lease of the process a socket generation's record names as its holder, judged on the database clock by
 * the statement that read it: `live` while it can still renew, `lapsing` within the lapse margin after it expired,
 * `lapsed` at the instant it expired once the margin has passed, `absent` when the process has no lease row.
 */
export type WsConnectionHolderLease =
    | Readonly<{ holderId: string; state: 'live' | 'lapsing' | 'absent'; }>
    | Readonly<{ holderId: string; state: 'lapsed'; lapsedAtEpochMs: number; }>;

/** Reads holders' leases outside any mutation's transaction, in a read phase. */
export interface WsConnectionHolderLeaseReader {
    /** One lease per id, in the order of the ids, by one read. */
    readHolderLeases(holderIds: readonly string[]): Promise<readonly WsConnectionHolderLease[]>;
}
