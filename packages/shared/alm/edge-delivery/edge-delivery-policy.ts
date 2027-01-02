/** How a page delivers its receipted room sends when the two ends own the delivery. Every time is in milliseconds. */
export interface EdgeDeliveryPolicy {
    readonly sender: EdgeDeliverySenderPolicy;
    readonly receiver: EdgeDeliveryReceiverPolicy;
    /**
     * A page with more than one open link sends the confirmations for one neighbour together, its own among them, at the
     * marks of this step on the clock. Undefined sends each at once.
     */
    readonly joinConfirmationsMs: number | undefined;
}

/** How long a copy waits for a recipient's confirmation before it goes again. */
export interface EdgeResendWaitPolicy {
    /** Before the page has measured a round trip to anybody, and the longest that misses alone make a wait. */
    readonly initialMs: number;
    readonly minMs: number;
    /**
     * The longest that measured round trips make it, as long as a message's time over RTC: a relay that is behind answers
     * late, and with more copies meanwhile it would never catch up.
     */
    readonly maxMs: number;
}

export interface EdgeDeliverySenderPolicy {
    readonly resendWait: EdgeResendWaitPolicy;
    /** A page that is later than this for a send stood still. Once it runs again, whoever did not confirm gets a copy after this at the latest. */
    readonly standstillMs: number;
    /** A copy that the carrier refused goes again after this. */
    readonly refusedRetryMs: number;
    /** Recipients of one message whose copies fall due within this time of each other share one frame. */
    readonly shareResendMs: number;
    /** The longest a receiver holds a confirmation, which the wait for it counts in. */
    readonly confirmationHoldMs: number;
    readonly maxOpenMessages: number;
    readonly maxOpenBytes: number;
    readonly maxStreams: number;
}

export interface EdgeDeliveryReceiverPolicy {
    /**
     * The least time between two confirmations in one room, whoever they answer. The first does not wait here, and what
     * arrives before the time is over shares the next.
     */
    readonly confirmationHoldMs: number;
    /** Undefined for a receiver that leaves every gap to the sender's timer. */
    readonly gapAsk: EdgeGapAskPolicy | undefined;
    readonly maxStreams: number;
}

export interface EdgeGapAskPolicy {
    /** How long a missing position may be mere reordering. */
    readonly waitMs: number;
    /** The longest random part of that wait, so the pages behind one lost link do not ask at one moment. */
    readonly randomMs: number;
}

const CONFIRMATION_HOLD_MS = 25;

export const EDGE_DELIVERY_DEFAULT_POLICY: EdgeDeliveryPolicy = Object.freeze({
    sender: Object.freeze({
        resendWait: Object.freeze({ initialMs: 2_000, minMs: 500, maxMs: 8_000 }),
        standstillMs: 2_000,
        refusedRetryMs: 250,
        shareResendMs: 50,
        confirmationHoldMs: CONFIRMATION_HOLD_MS,
        maxOpenMessages: 500,
        maxOpenBytes: 2 * 1024 * 1024,
        maxStreams: 64
    }),
    receiver: Object.freeze({
        confirmationHoldMs: CONFIRMATION_HOLD_MS,
        gapAsk: Object.freeze({ waitMs: 100, randomMs: 50 }),
        maxStreams: 4_096
    }),
    joinConfirmationsMs: 25
});
