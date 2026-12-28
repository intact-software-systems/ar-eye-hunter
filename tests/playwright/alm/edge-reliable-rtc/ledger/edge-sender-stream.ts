import type { SessionId } from '@shared/api/group-types.ts';

import { EdgeRoundTrips, type EdgeWaitPolicy } from './edge-round-trips.ts';
import { isPositionInRanges, type PositionRange } from './position-ranges.ts';

/** Each session in the room with its stay, which a page loaded again has anew (`toRoomStays`). */
export type EdgeRoomStays = ReadonlyMap<SessionId, string>;

export interface EdgeSenderPolicy {
    /** How long a copy waits for the confirmations before the next step. */
    readonly wait: EdgeWaitPolicy;
    readonly maxResends: number;
    readonly maxOpenMessages: number;
    /** A copy that its carrier refused goes again after this; undefined lets it wait like one that was sent. */
    readonly refusedRetryMs: number | undefined;
    /**
     * The server gets the message for those still missing once the last resend went unanswered, and at the latest this
     * long after the send; undefined for the two ends alone, whose message then fails.
     */
    readonly handOverAfterMs: number | undefined;
}

export interface EdgeOpenMessage<TPayload> {
    readonly position: number;
    readonly payload: TPayload;
    readonly sentAtMs: number;
    readonly expiresAtMs: number;
    readonly audience: readonly string[];
    readonly staysAtSend: EdgeRoomStays;
    /** The recipients of the frozen audience that have not confirmed. */
    readonly owed: ReadonlySet<string>;
    readonly resends: number;
    /** Every copy offered to a carrier, refused ones too: it tells a late refusal from that of the copy now under way. */
    readonly copies: number;
    /** `refused` waits for its copy to go again; `handed-over` is with the server, and RTC sends it no more. */
    readonly stage: 'on-rtc' | 'refused' | 'handed-over';
    readonly waitMs: number;
    readonly nextDueAtMs: number;
}

export type EdgeSendEndState = 'acknowledged' | 'expired' | 'failed';

export interface EdgeSendEnd {
    readonly position: number;
    readonly state: EdgeSendEndState;
    readonly missing: readonly string[];
}

export interface EdgeDueWork<TPayload> {
    readonly resends: readonly EdgeOpenMessage<TPayload>[];
    readonly handOvers: readonly EdgeOpenMessage<TPayload>[];
    readonly ends: readonly EdgeSendEnd[];
}

export interface EdgeSendRequest<TPayload> {
    readonly payload: TPayload;
    readonly audience: readonly string[];
    readonly ttlMs: number;
}

/** One page's stream in one room: its open messages, each with the recipients that still owe a confirmation. */
export class EdgeSenderStream<TPayload> {
    private readonly policy: EdgeSenderPolicy;
    private readonly roundTrips: EdgeRoundTrips;
    private readonly open = new Map<number, EdgeOpenMessage<TPayload>>();
    private nextPosition = 1;

    constructor(policy: EdgeSenderPolicy) {
        this.policy = policy;
        this.roundTrips = new EdgeRoundTrips(policy.wait);
    }

    /** Opens a message at the next position, or answers undefined when the ledger is full: nothing is dropped. */
    openMessage(
        request: EdgeSendRequest<TPayload>,
        stays: EdgeRoomStays,
        nowMs: number
    ): EdgeOpenMessage<TPayload> | undefined {
        if (this.open.size >= this.policy.maxOpenMessages) {
            return undefined;
        }
        this.roundTrips.keepOnly(new Set([...stays.keys(), ...request.audience]));
        const message = this.toWaiting({
            position: this.nextPosition,
            payload: request.payload,
            sentAtMs: nowMs,
            expiresAtMs: nowMs + request.ttlMs,
            audience: request.audience,
            staysAtSend: stays,
            owed: new Set(request.audience),
            resends: 0,
            copies: 1,
            stage: 'on-rtc',
            waitMs: 0,
            nextDueAtMs: nowMs
        }, nowMs);
        this.nextPosition += 1;
        this.open.set(message.position, message);
        return message;
    }

    /** The lowest position still open, which each frame states so a receiver can forget what lies below it. */
    readLowestOpenPosition(): number {
        return this.open.keys().next().value ?? this.nextPosition;
    }

    readEarliestDueAtMs(): number | undefined {
        const dueAtMs = [...this.open.values()].map((message) => message.nextDueAtMs);
        return dueAtMs.length === 0 ? undefined : Math.min(...dueAtMs);
    }

    /** Closes what `recipient` states it has, and answers the messages nobody owes any more. */
    acceptConfirmation(recipient: string, ranges: readonly PositionRange[], nowMs: number): readonly EdgeSendEnd[] {
        const confirmed = [...this.open.values()].filter(({ owed, position }) =>
            owed.has(recipient) && isPositionInRanges(ranges, position)
        );
        // Of a message sent twice nobody knows which copy was confirmed (Karn).
        confirmed.filter(({ copies }) => copies === 1)
            .forEach(({ sentAtMs }) => this.roundTrips.acceptRoundTrip(recipient, nowMs - sentAtMs));
        return confirmed.flatMap((message) => this.settle(message, [recipient]));
    }

    /** The server's receipt for a handed-over message. */
    acceptServerReceipt(position: number, recipients: readonly string[]): readonly EdgeSendEnd[] {
        const message = this.open.get(position);
        return message === undefined ? [] : this.settle(message, recipients);
    }

    /**
     * The carrier did not take a copy. A first copy goes to the server at once, as today's fallback does, any other
     * soon again to the same carrier, which counts as no resend.
     */
    acceptRefusal(position: number, copy: number, nowMs: number): void {
        const message = this.open.get(position);
        const { refusedRetryMs, handOverAfterMs } = this.policy;
        if (message === undefined || message.copies !== copy || refusedRetryMs === undefined) {
            return;
        }
        const goesToServerNow = message.copies === 1 && handOverAfterMs !== undefined;
        this.open.set(position, {
            ...message,
            stage: message.stage === 'handed-over' || goesToServerNow ? 'handed-over' : 'refused',
            nextDueAtMs: this.toBoundedDueAtMs(message, goesToServerNow ? nowMs : nowMs + refusedRetryMs)
        });
    }

    /** Takes the work due by `nowMs`: each due message is sent again, handed over, or ended. */
    takeDueWork(stays: EdgeRoomStays, nowMs: number): EdgeDueWork<TPayload> {
        const work = {
            resends: [] as EdgeOpenMessage<TPayload>[],
            handOvers: [] as EdgeOpenMessage<TPayload>[],
            ends: [] as EdgeSendEnd[]
        };
        for (const message of [...this.open.values()].filter((held) => held.nextDueAtMs <= nowMs)) {
            if (message.owed.size === 0) {
                work.ends.push(this.end(message, 'acknowledged'));
            }
            else if (message.expiresAtMs <= nowMs) {
                work.ends.push(this.end(message, 'expired'));
            }
            else if (!this.isRtcDone(message, nowMs)) {
                work.resends.push(this.resend(message, nowMs));
            }
            else if (this.policy.handOverAfterMs === undefined) {
                work.ends.push(this.end(message, 'failed'));
            }
            else {
                work.handOvers.push(this.handOver(message, stays));
            }
        }
        return work;
    }

    private isRtcDone(message: EdgeOpenMessage<TPayload>, nowMs: number): boolean {
        const { maxResends, handOverAfterMs = Infinity } = this.policy;
        return message.stage === 'handed-over' || nowMs >= message.sentAtMs + handOverAfterMs ||
            (message.stage === 'on-rtc' && message.resends >= maxResends);
    }

    private resend(message: EdgeOpenMessage<TPayload>, nowMs: number): EdgeOpenMessage<TPayload> {
        const wasSent = message.stage === 'on-rtc';
        if (wasSent) {
            this.roundTrips.acceptMiss(message.owed, message.waitMs);
        }
        const resent = this.toWaiting({
            ...message,
            stage: 'on-rtc',
            copies: message.copies + 1,
            resends: message.resends + (wasSent ? 1 : 0)
        }, nowMs);
        this.open.set(message.position, resent);
        return resent;
    }

    /**
     * Names those still missing, and whoever confirmed and is in the room under another stay: its page may be a new one
     * that lost the message (D1440).
     */
    private handOver(message: EdgeOpenMessage<TPayload>, stays: EdgeRoomStays): EdgeOpenMessage<TPayload> {
        const owed = new Set(message.audience.filter((recipient) =>
            message.owed.has(recipient) ||
            (stays.has(recipient) && stays.get(recipient) !== message.staysAtSend.get(recipient))
        ));
        const handedOver: EdgeOpenMessage<TPayload> = {
            ...message,
            owed,
            stage: 'handed-over',
            copies: message.copies + 1,
            nextDueAtMs: message.expiresAtMs
        };
        this.open.set(message.position, handedOver);
        return handedOver;
    }

    private toWaiting(message: EdgeOpenMessage<TPayload>, nowMs: number): EdgeOpenMessage<TPayload> {
        const waitMs = this.roundTrips.readWaitMs(message.owed);
        return { ...message, waitMs, nextDueAtMs: this.toBoundedDueAtMs(message, nowMs + waitMs) };
    }

    private toBoundedDueAtMs(message: EdgeOpenMessage<TPayload>, dueAtMs: number): number {
        const handOverAtMs = message.stage === 'handed-over'
            ? Infinity
            : message.sentAtMs + (this.policy.handOverAfterMs ?? Infinity);
        return Math.min(dueAtMs, handOverAtMs, message.expiresAtMs);
    }

    private settle(message: EdgeOpenMessage<TPayload>, recipients: readonly string[]): readonly EdgeSendEnd[] {
        const settled = { ...message, owed: new Set([...message.owed].filter((owing) => !recipients.includes(owing))) };
        if (settled.owed.size === 0) {
            return [this.end(settled, 'acknowledged')];
        }
        this.open.set(message.position, settled);
        return [];
    }

    private end(message: EdgeOpenMessage<TPayload>, state: EdgeSendEndState): EdgeSendEnd {
        this.open.delete(message.position);
        return { position: message.position, state, missing: [...message.owed] };
    }
}
