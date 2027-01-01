/** Bounds of a wait that follows the round trip, in place of the receipt's fixed timeout. */
export interface NarrowResendWaitPolicy {
    /** Before the first measurement of a recipient. */
    readonly initialMs: number;
    readonly minMs: number;
    readonly maxMs: number;
    /** The message's last resend is given up and its receipt ends at the latest this long after the send. */
    readonly endsAfterMs: number;
}

export interface NarrowResendSetting {
    /** Undefined: the receipt's own timeout between the resends. */
    readonly wait: NarrowResendWaitPolicy | undefined;
}

/**
 * Whether a sender resends a room message as a new message to the recipients it still misses, which every relay passes
 * on as new. Undefined, as shipped: the same message goes out again. Only the page of a trial arm is built with a value.
 */
export const NARROW_RESEND: NarrowResendSetting | undefined = undefined;
