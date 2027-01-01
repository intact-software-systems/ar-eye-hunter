/** How a page delivers its receipted room sends when the two ends own the delivery. Every time is in milliseconds. */
export interface EdgeDeliveryPolicy {
    readonly sender: EdgeDeliverySenderPolicy;
    readonly receiver: EdgeDeliveryReceiverPolicy;
    /**
     * A page that passes confirmations on sends those for one neighbour together, at the marks of this step on the clock.
     * Undefined sends each at once.
     */
    readonly joinConfirmationsMs: number | undefined;
}

/** How long a copy waits for a recipient's confirmation before it goes again. */
export interface EdgeResendWaitPolicy {
    /** Before the first measured round trip to the recipient. */
    readonly initialMs: number;
    readonly minMs: number;
    readonly maxMs: number;
}

export interface EdgeDeliverySenderPolicy {
    readonly resendWait: EdgeResendWaitPolicy;
    /** When the RTC part ends, counted from the send: the fallback carrier takes over then, or the send has failed. */
    readonly endAfterMs: number;
    /** A copy that the carrier refused goes again after this. */
    readonly refusedRetryMs: number;
    /** Recipients of one message whose copies fall due within this time of each other share one frame. */
    readonly shareResendMs: number;
    /** The longest a receiver holds the confirmation of a first copy, which the wait for it counts in. */
    readonly confirmationHoldMs: number;
    readonly maxOpenMessages: number;
    readonly maxOpenBytes: number;
    readonly maxStreams: number;
}

export interface EdgeDeliveryReceiverPolicy {
    /**
     * The least time between two confirmations of first copies in one room, whoever sent them. The first goes at once, and what arrives
     * before the time is over shares the next.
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

/** The server takes over as late as it does for a receipt that the relays keep: after four waits of 2 s. */
const END_AFTER_MS = 8_000;
const CONFIRMATION_HOLD_MS = 25;

export const EDGE_DELIVERY_DEFAULT_POLICY: EdgeDeliveryPolicy = Object.freeze({
    sender: Object.freeze({
        resendWait: Object.freeze({ initialMs: 500, minMs: 500, maxMs: 2_000 }),
        endAfterMs: END_AFTER_MS,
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
