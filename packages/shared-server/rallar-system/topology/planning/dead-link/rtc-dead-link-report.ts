/** One player's word that its link to another is dead. While it counts, the reported player passes no messages on. */
export interface RtcDeadLinkReport {
    readonly reporterSessionId: string;
    /** The reporter's user, whose other sessions are the last to be given the reported player. */
    readonly reporterPrincipalId: string;
    readonly reportedSessionId: string;
    readonly acceptedAtEpochMs: number;
}

/** A report that a plan follows. */
export interface RtcDeadLinkReportInForce extends RtcDeadLinkReport {
    /**
     * Whether the reported player is known to have been there after its link died: it reported the same link, or another
     * one later. A player who vanished does neither.
     */
    readonly answered: boolean;
    /**
     * Whether the report has ended, so recently that the next one about its link may not have arrived yet. Only a mesh
     * still follows it.
     */
    readonly ended: boolean;
}
