/** From its start up to, and not including, its end: an instant that is both belongs to the later span. */
export interface AlmSevereTimeSpan {
    readonly startsAtEpochMs: number;
    readonly endsAtEpochMs: number;
}

export type AlmSevereMessageKind = 'live' | 'command';

/** The phases a figure is stated for. The judging tail is none: it only gives the last commands their lifetime. */
export type AlmSevereJudgedPhaseName = 'settled' | 'bad' | 'recovery';

/**
 * What one run left, decoded: every time is epoch milliseconds on the one wall clock of the machine. The decoder holds
 * the run to this: the phases follow each other without a gap, a message id names one message of the run, and every
 * arrival, refusal and copy names an admitted message of another player.
 */
export interface AlmSevereRunRecord {
    /** As the relays applied them. The record ends where its tail does. */
    readonly phases: Readonly<Record<AlmSevereJudgedPhaseName | 'tail', AlmSevereTimeSpan>>;
    /** When the last relay stopped impairing; the start of the recovery phase on a run that impaired nothing. */
    readonly networkReturnedAtEpochMs: number;
    /** As the relays applied them, in order: from the first relay's stall to the last one's end of it. */
    readonly stalls: readonly AlmSevereTimeSpan[];
    /** One entry per publisher and kind. */
    readonly streams: readonly AlmSevereStream[];
    readonly players: readonly AlmSeverePlayerRecord[];
}

export interface AlmSevereStream {
    readonly sender: string;
    readonly kind: AlmSevereMessageKind;
    readonly schedule: AlmSevereSchedule;
    readonly offered: readonly AlmSevereOfferedMessage[];
}

/** A message is due at the start of the span and every interval after it, as long as the span lasts. */
export interface AlmSevereSchedule extends AlmSevereTimeSpan {
    readonly intervalMs: number;
}

/** One send of the stream's loop, whatever became of it. */
export interface AlmSevereOfferedMessage {
    readonly sequence: number;
    /**
     * When the application offered the message: its loop began the send, which may then have waited for a connection or
     * for the page to admit it. Every delivered age and every phase and slot of a message is counted from here, never from
     * its admission.
     */
    readonly sentAtEpochMs: number;
    readonly outcome: AlmSevereSendOutcome;
}

export type AlmSevereSendOutcome =
    | Readonly<{
        kind: 'admitted';
        messageId: string;
        /**
         * When the sender's page took the message in. A send whose command gave up, or whose wait for the admission
         * ended without one, can be admitted long after it was offered, and its receivers get it all the same.
         */
        admittedAtEpochMs: number;
        /** The deadline the message itself carries; absent for a message that never expires. */
        deadlineAtEpochMs: number | undefined;
        /** After an ended receipt wait, whether or not a copy left the page; one attempt to several peers counts once. */
        retriesCharged: number;
    }>
    /** The send never became a message, so no player can receive it. */
    | Readonly<{ kind: 'not-admitted'; reason: string; }>;

export interface AlmSeverePlayerRecord {
    readonly playerId: string;
    /** Socket and clock both. An interval still open when the record ended ends there. */
    readonly connected: readonly AlmSevereTimeSpan[];
    /** In the order they were read. */
    readonly listedReadings: readonly AlmSevereListedReading[];
    readonly arrivals: readonly AlmSevereArrival[];
    /** Copies the page refused because it had the message. */
    readonly refusedDuplicates: readonly AlmSevereReceivedCopy[];
    readonly refusals: readonly AlmSevereRefusal[];
    /** Messages the page's inbound admission took in and the page did not hand over before the record ended. */
    readonly keptBack: readonly AlmSevereReceivedCopy[];
    /** In the order they happened. */
    readonly disconnections: readonly AlmSevereDisconnection[];
}

export interface AlmSevereListedReading {
    readonly atEpochMs: number;
    /** `failed` is a read that gave no answer, which says nothing of the player. */
    readonly answer: 'listed' | 'not-listed' | 'failed';
}

/** A message the page handed over. */
export interface AlmSevereArrival {
    readonly messageId: string;
    readonly sender: string;
    readonly kind: AlmSevereMessageKind;
    readonly sequence: number;
    readonly atEpochMs: number;
}

/** A copy of a message that reached the page, by when its inbound admission decided on it. */
export interface AlmSevereReceivedCopy {
    readonly messageId: string;
    readonly atEpochMs: number;
}

/** A copy the page's inbound admission refused for another reason than having the message. */
export interface AlmSevereRefusal extends AlmSevereReceivedCopy {
    /** The page's own word, as `expired`. */
    readonly reason: string;
}

/** From the loss of a connection to the next one, or to the end of the record. */
export interface AlmSevereDisconnection {
    readonly atEpochMs: number;
    readonly reason: string;
    /** Of the page's own way back. */
    readonly attempts: number;
    /** Absent while the page had attempts left. */
    readonly gaveUpAtEpochMs: number | undefined;
    /** When the profile called the way back, as a player who presses reconnect; absent when it did not. */
    readonly triggeredAtEpochMs: number | undefined;
    /** Absent when the page was still away at the end. */
    readonly back: AlmSevereReturn | undefined;
}

export interface AlmSevereReturn {
    readonly atEpochMs: number;
    /** `itself` is the page's own way back, `send` a send that connected first, `trigger` the profile's call. */
    readonly by: 'itself' | 'send' | 'trigger';
}
