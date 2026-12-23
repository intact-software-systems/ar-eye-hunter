/** Reads which processes hold sockets of a session, outside any mutation's transaction. */
export interface WsSessionHolderReader {
    /**
     * Every process that has a live holder record of the session and a lease row, lapsed or not, in no order. Read after
     * a connect of the session committed, it names every process that can still serve an older connection of it: a
     * connection's record stays until its own disconnect, and an older connect that commits later records none.
     */
    readSessionHolderIds(sessionId: string): Promise<readonly string[]>;
}
