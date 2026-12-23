/** One connection of a session, by its holder record: the process that holds it and the key that record is stored under. */
export interface WsSessionHolderRecord {
    readonly holderId: string;
    readonly recordKey: string;
}

/** Reads which processes hold sockets of a session, outside any mutation's transaction. */
export interface WsSessionHolderReader {
    /**
     * Every live holder record of the session whose process has a lease row, lapsed or not, in no order. Read after a
     * connect of the session committed, it names every connection that can still be served beside that one: a
     * connection's record stays until its own disconnect, and an older connect of the same scope that commits later
     * records none. One of another scope of the session id can still commit, unnamed.
     */
    readSessionHolderRecords(sessionId: string): Promise<readonly WsSessionHolderRecord[]>;
    /**
     * Those of the keys no record is stored under any more, live or expired. A record is written once, by its
     * connection's connect, so an absent one never comes back; and only that connection's own disconnect deletes it,
     * after its socket closed, or its holder's lease lapsed, or its login ended.
     */
    readDeletedRecordKeys(recordKeys: readonly string[]): Promise<readonly string[]>;
}
