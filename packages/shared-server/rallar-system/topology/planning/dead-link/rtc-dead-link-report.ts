/** One player's word that its link to another is dead. While it counts, the reported player passes no messages on. */
export interface RtcDeadLinkReport {
    readonly reporterSessionId: string;
    /** The reporter's user, whose other sessions are the last to be given the reported player. */
    readonly reporterPrincipalId: string;
    readonly reportedSessionId: string;
    readonly acceptedAtEpochMs: number;
}
