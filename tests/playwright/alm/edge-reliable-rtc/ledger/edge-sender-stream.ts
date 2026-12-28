import { isPositionInRanges, type PositionRange } from './position-ranges.ts';

export interface EdgeSenderPolicy {
    /** How long the sender waits for a confirmation before each resend, and after the last one before it gives up. */
    readonly ackTimeoutMs: number;
    readonly maxResends: number;
    readonly maxOpenMessages: number;
}

export interface EdgeOpenMessage<TPayload> {
    readonly position: number;
    readonly payload: TPayload;
    readonly sentAtMs: number;
    readonly expiresAtMs: number;
    /** The recipients of the frozen audience that have not confirmed. */
    readonly owed: ReadonlySet<string>;
    readonly resends: number;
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
    private readonly open = new Map<number, EdgeOpenMessage<TPayload>>();
    private nextPosition = 1;

    constructor(policy: EdgeSenderPolicy) {
        this.policy = policy;
    }

    /** Opens a message at the next position, or answers undefined when the ledger is full: nothing is dropped. */
    openMessage(request: EdgeSendRequest<TPayload>, nowMs: number): EdgeOpenMessage<TPayload> | undefined {
        if (this.open.size >= this.policy.maxOpenMessages) {
            return undefined;
        }
        const message: EdgeOpenMessage<TPayload> = {
            position: this.nextPosition,
            payload: request.payload,
            sentAtMs: nowMs,
            expiresAtMs: nowMs + request.ttlMs,
            owed: new Set(request.audience),
            resends: 0,
            nextDueAtMs: Math.min(nowMs + this.policy.ackTimeoutMs, nowMs + request.ttlMs)
        };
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
    acceptConfirmation(recipient: string, ranges: readonly PositionRange[]): readonly EdgeSendEnd[] {
        const ends: EdgeSendEnd[] = [];
        for (const message of [...this.open.values()]) {
            if (!message.owed.has(recipient) || !isPositionInRanges(ranges, message.position)) {
                continue;
            }
            const owed = new Set(message.owed);
            owed.delete(recipient);
            if (owed.size === 0) {
                ends.push(this.end({ ...message, owed }, 'acknowledged'));
            }
            else {
                this.open.set(message.position, { ...message, owed });
            }
        }
        return ends;
    }

    /** Takes the work due by `nowMs`: each due message is resent, or ended past its deadline or its last resend. */
    takeDueWork(nowMs: number): EdgeDueWork<TPayload> {
        const resends: EdgeOpenMessage<TPayload>[] = [];
        const ends: EdgeSendEnd[] = [];
        for (const message of [...this.open.values()].filter((held) => held.nextDueAtMs <= nowMs)) {
            if (message.owed.size === 0) {
                ends.push(this.end(message, 'acknowledged'));
            }
            else if (message.expiresAtMs <= nowMs) {
                ends.push(this.end(message, 'expired'));
            }
            else if (message.resends >= this.policy.maxResends) {
                ends.push(this.end(message, 'failed'));
            }
            else {
                const resent = {
                    ...message,
                    resends: message.resends + 1,
                    nextDueAtMs: Math.min(nowMs + this.policy.ackTimeoutMs, message.expiresAtMs)
                };
                this.open.set(message.position, resent);
                resends.push(resent);
            }
        }
        return { resends, ends };
    }

    private end(message: EdgeOpenMessage<TPayload>, state: EdgeSendEndState): EdgeSendEnd {
        this.open.delete(message.position);
        return { position: message.position, state, missing: [...message.owed] };
    }
}
