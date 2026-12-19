/** Allow a short observation window after expiry. A locked renewal must independently defer loss. */
export const WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS = 1_000;

/**
 * The liveness lease of the process a socket generation's record names as its holder, judged on the database clock by
 * the statement that read it: `live` while it can still renew, `lapsing` during the margin or while expiry cannot be confirmed,
 * `lapsed` once the unchanged expiry is confirmed after the margin, `absent` when the process has no lease row.
 */
export type WsConnectionHolderLease =
    | Readonly<{ holderId: string; state: 'live' | 'lapsing' | 'absent'; }>
    | Readonly<{ holderId: string; state: 'lapsed'; lapsedAtEpochMs: number; }>;

/** Reads holders' leases outside any mutation's transaction, in a read phase. */
export interface WsConnectionHolderLeaseReader {
    /** One lease per id, in the order of the ids, by one read. */
    readHolderLeases(holderIds: readonly string[]): Promise<readonly WsConnectionHolderLease[]>;
}
