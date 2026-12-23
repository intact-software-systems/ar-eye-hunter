/** Reads which processes hold sockets of a session, outside any mutation's transaction. */
export interface WsSessionHolderReader {
    /**
     * Every process that has a live holder record of the session and a lease row, lapsed or not, in no order. Read after
     * a connect of the session committed, it names every process that can still serve an older connection of it: a
     * connection's record stays until its own disconnect, and an older connect of the same scope that commits later
     * records none. One of another scope of the session id can still commit, unnamed.
     */
    readSessionHolderIds(sessionId: string): Promise<readonly string[]>;
}
