export const GROUP_FORMATION_OPERATION_KINDS = [
    'join',
    'presenceConnect',
    'heartbeat',
    'disconnect',
    'membership',
    /** The seven lifecycle transitions, whichever authority commanded them. */
    'stageTransition',
    /**
     * Reserved for the observed-status writer. The bucket lands before that
     * writer so the burst artifacts keep one shape across the change it makes
     * (Slice 13's ordering note); nothing counts here until then.
     */
    'activationStatus',
    'other'
] as const;

export type GroupFormationOperationKind = (typeof GROUP_FORMATION_OPERATION_KINDS)[number];

export const GROUP_FORMATION_MUTATION_OUTCOMES = ['write', 'noOp', 'rejected'] as const;

export type GroupFormationMutationOutcome = (typeof GROUP_FORMATION_MUTATION_OUTCOMES)[number];

export type GroupFormationMutationOutcomeCounts = Readonly<Record<GroupFormationMutationOutcome, number>>;

/** The first publications the WS server's live-resend schedule refused, by reason; `not-covered` is ordinary. */
export interface GroupFormationWsLiveResendNotScheduledCounts {
    readonly full: number;
    readonly ownerFull: number;
    readonly referenceTooLong: number;
    readonly memberIdTooLong: number;
    readonly failed: number;
}

/** What the WS server's live resend did on this process, for both entry kinds, `unconfirmed` and `unpublished`. */
export interface GroupFormationWsLiveResendCounts {
    /**
     * Republications that published a copy. A resend refused at authorization or owed to nobody live counts in none of
     * these counters.
     */
    readonly republished: number;
    /** The recipients the router published those copies to, the owed ones still live in the room; 0 for no room. */
    readonly recipientsResent: number;
    /** Ticks whose receipt read, stored-send read or republication threw, or whose republication's transport threw again. */
    readonly failed: number;
    /** Passes that found a due entry and stopped for want of a rate-limiter token. */
    readonly heldPasses: number;
    /** Ticks taken more than 1,000 ms after their due time, counted besides whatever the tick then did. */
    readonly lateResends: number;
    /** Ticks dropped because the entry's own deadline had passed. */
    readonly droppedAtDeadline: number;
    readonly notScheduled: GroupFormationWsLiveResendNotScheduledCounts;
}

export interface RallarGroupFormationMetrics {
    readonly groupMutationCount: Readonly<Record<GroupFormationOperationKind, GroupFormationMutationOutcomeCounts>>;
    readonly presenceSummaryExpansionCount: number;
    readonly presenceSummaryWsRowCount: {
        readonly event: number;
        readonly snapshot: number;
        readonly directory: number;
    };
    readonly presenceSummaryTopologyEntryCount: number;
    readonly topologyRecomputeTriggeredCount: number;
    readonly wsOutboxSendCountByTopicId: Readonly<Record<string, number>>;
    readonly wsOutboxRecipientCountByTopicId: Readonly<Record<string, number>>;
    /**
     * The UTF-8 bytes of every frame this process's session WebSockets took, before compression and without frame
     * headers. A clock reply names no topic and counts under `rallar.clock.reply.v1`.
     */
    readonly wsEgressBytesByTopicId: Readonly<Record<string, number>>;
    readonly wsOutboxNoLocalRecipientCount: number;
    /**
     * Room publications sent live-only (fanout `live-only`, not through the outbox) whose audience, when read, named no
     * session but the sender's own, so they reached nobody else. Non-zero in normal use: a member alone in a room sends
     * to nobody else.
     */
    readonly wsRoomPublicationNoRecipientCount: number;
    /**
     * Unicasts for a session whose connection this process held and did not write to it, because the process's own
     * lease was not valid when one was to be written (D1254). Where this process was to publish the unicast too, it
     * published none. Zero in normal use: a process past its lease closes its sockets before it reads another frame.
     */
    readonly wsUnicastRefusedLeaseLapsedCount: number;
    /** Outbound work the server's own owner rejected as non-retryable, across every batch. */
    readonly wsOutboundRejectedWorkCount: number;
    readonly rttAcceptedWriteCount: number;
    readonly rttTopologyEffectCount: number;
    readonly wsLiveResend: GroupFormationWsLiveResendCounts;
}
