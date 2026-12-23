/** The version of the connection a process still acts for in one session. */
export interface HeldWsConnectionVersion {
    readonly sessionId: string;
    readonly generationVersion: number;
}

/** A session's newest WebSocket connection, as the session's own client-state row names it. */
export interface NewerWsConnection extends HeldWsConnectionVersion {
    /**
     * Whether the row still counts the connection as open. A connection whose process died counts as open until that
     * process's lease lapses, and one that is between its commit and its socket does too.
     */
    readonly isCountedOpen: boolean;
}

export interface NewerWsConnectionReader {
    /**
     * The newest WebSocket connection of each session that has one newer than the version held; no more than
     * `HELD_WS_CONNECTION_PAGE_LIMIT` sessions a call. A session that has no row, that ended, or whose row an HTTP
     * connect replaced is not among them: none of those says that a newer socket took its place.
     */
    readNewerConnections(held: readonly HeldWsConnectionVersion[]): Promise<readonly NewerWsConnection[]>;
}

export const HELD_WS_CONNECTION_PAGE_LIMIT = 500;
