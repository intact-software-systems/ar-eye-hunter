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
    /**
     * No copy goes out again later than this after the send, the retry of a refused one among them; the wait that runs
     * then is the last. Undefined: as long as resends are left. The answer to an ask does not read it.
     */
    readonly lastTryAfterMs: number | undefined;
    /** Undefined where receivers do not ask for what they miss. */
    readonly asking: EdgeSenderAskingPolicy | undefined;
}

export interface EdgeSenderAskingPolicy {
    /**
     * How long a receiver holds the confirmation of a first copy. The first wait counts it in, and a confirmation states
     * how long it was held, so the round trip is measured without it.
     */
    readonly slowConfirmationMs: number;
    /** How long an ask waits for those of other recipients, so one copy answers all who lost the same link. */
    readonly joinMs: number;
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
    /** Every copy offered to RTC, refused ones too: it tells a late refusal from that of the copy now under way. */
    readonly copies: number;
    /**
     * `refused` waits for its resend to go again, `refused-at-once` for the server, which gets a message once.
     * `handed-over` is with the server, and RTC sends it no more.
     */
    readonly stage: 'on-rtc' | 'refused' | 'refused-at-once' | 'handed-over';
    readonly waitMs: number;
    readonly nextDueAtMs: number;
    /** When each recipient that asked for the message was sent it again. */
    readonly answeredAtMs: ReadonlyMap<string, number>;
}

/** RTC refused the first copy; it refused a resend until the last moment for it; or the last wait ran out unanswered. */
export type EdgeHandOverReason = 'first-copy-refused' | 'resend-refused' | 'unanswered';

export interface EdgeHandOver<TPayload> extends EdgeOpenMessage<TPayload> {
    readonly handOverReason: EdgeHandOverReason;
}

export interface EdgeResend<TPayload> {
    readonly message: EdgeOpenMessage<TPayload>;
    readonly recipients: readonly string[];
    /** For an ask, and not the timer's own. The timer stays the net below an answer that is refused or lost. */
    readonly isAnswer: boolean;
}

/** What a recipient states it has. */
export interface EdgeRecipientStatement {
    readonly ranges: readonly PositionRange[];
    /** It misses positions between these and wants them now. */
    readonly asks?: boolean;
    /** The position that came last, and how long the recipient has held its confirmation. */
    readonly latest?: { readonly position: number; readonly heldMs: number; };
}

export type EdgeSendEndState = 'acknowledged' | 'expired' | 'failed';

export interface EdgeSendEnd {
    readonly position: number;
    readonly state: EdgeSendEndState;
    readonly missing: readonly string[];
}

export interface EdgeDueWork<TPayload> {
    readonly resends: readonly EdgeResend<TPayload>[];
    readonly handOvers: readonly EdgeHandOver<TPayload>[];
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
    private readonly askersByPosition = new Map<number, Set<string>>();
    private answerAtMs: number | undefined;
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
            nextDueAtMs: nowMs,
            answeredAtMs: new Map()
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
        if (this.answerAtMs !== undefined) {
            dueAtMs.push(this.answerAtMs);
        }
        return dueAtMs.length === 0 ? undefined : Math.min(...dueAtMs);
    }

    /** Closes what `recipient` states it has, and answers the messages nobody owes any more. */
    acceptConfirmation(recipient: string, statement: EdgeRecipientStatement, nowMs: number): readonly EdgeSendEnd[] {
        const { ranges, asks, latest } = statement;
        const confirmed = [...this.open.values()].filter(({ owed, position }) =>
            owed.has(recipient) && isPositionInRanges(ranges, position)
        );
        // Of a message sent twice nobody knows which copy was confirmed (Karn). A held confirmation measures its last
        // arrival alone, the only one whose time of arrival it states.
        confirmed.filter(({ copies, position }) => copies === 1 && (latest?.position ?? position) === position)
            .forEach(({ sentAtMs }) =>
                this.roundTrips.acceptRoundTrip(recipient, nowMs - sentAtMs - (latest?.heldMs ?? 0))
            );
        const ends = confirmed.flatMap((message) => this.settle(message, [recipient]));
        if (asks) {
            this.acceptAsk(recipient, ranges, nowMs);
        }
        return ends;
    }

    /**
     * The recipient cannot know which positions named it, so it may ask for one that did not: only what it still owes is
     * sent, and once. An ask that crosses the timer's copy is answered by that copy.
     */
    private acceptAsk(recipient: string, ranges: readonly PositionRange[], nowMs: number): void {
        const { asking } = this.policy;
        const lastPosition = ranges.at(-1)?.[1] ?? 0;
        const wanted = [...this.open.values()].filter(({ position, answeredAtMs }) =>
            position < lastPosition && !answeredAtMs.has(recipient)
        );
        if (asking === undefined || wanted.length === 0) {
            return;
        }
        for (const { position } of wanted) {
            const askers = this.askersByPosition.get(position) ?? new Set();
            this.askersByPosition.set(position, askers.add(recipient));
        }
        this.answerAtMs ??= nowMs + asking.joinMs;
    }

    /** The server's receipt for a handed-over message. */
    acceptServerReceipt(position: number, recipients: readonly string[]): readonly EdgeSendEnd[] {
        const message = this.open.get(position);
        return message === undefined ? [] : this.settle(message, recipients);
    }

    /**
     * RTC did not take a copy. A first copy goes to the server at once, as today's fallback does, any other soon again
     * over RTC, which counts as no resend.
     */
    acceptRefusal(position: number, copy: number, nowMs: number): void {
        const message = this.open.get(position);
        const { refusedRetryMs, handOverAfterMs } = this.policy;
        if (message?.stage !== 'on-rtc' || message.copies !== copy || refusedRetryMs === undefined) {
            return;
        }
        const goesToServerNow = message.copies === 1 && handOverAfterMs !== undefined;
        this.open.set(position, {
            ...message,
            stage: goesToServerNow ? 'refused-at-once' : 'refused',
            nextDueAtMs: this.toBoundedDueAtMs(message, goesToServerNow ? nowMs : nowMs + refusedRetryMs)
        });
    }

    /** RTC did not take an answer: the ask counts anew, and is answered soon. */
    acceptAnswerRefusal({ message: { position }, recipients }: EdgeResend<TPayload>, nowMs: number): void {
        const message = this.open.get(position);
        if (message === undefined) {
            return;
        }
        const answeredAtMs = new Map(
            [...message.answeredAtMs].filter(([recipient]) => !recipients.includes(recipient))
        );
        this.open.set(position, { ...message, answeredAtMs });
        this.askersByPosition.set(position, new Set([...this.askersByPosition.get(position) ?? [], ...recipients]));
        this.answerAtMs ??= nowMs + (this.policy.refusedRetryMs ?? 0);
    }

    /** Takes the work due by `nowMs`: each due message is sent again, handed over, or ended. */
    takeDueWork(stays: EdgeRoomStays, nowMs: number): EdgeDueWork<TPayload> {
        const work = {
            resends: this.takeDueAnswers(nowMs),
            handOvers: [] as EdgeHandOver<TPayload>[],
            ends: [] as EdgeSendEnd[]
        };
        for (const message of [...this.open.values()].filter((held) => held.nextDueAtMs <= nowMs)) {
            if (message.expiresAtMs <= nowMs) {
                work.ends.push(this.end(message, 'expired'));
            }
            else if (!this.isRtcDone(message, nowMs)) {
                work.resends.push(...this.resend(message, nowMs));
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
        const { maxResends, handOverAfterMs = Infinity, lastTryAfterMs = Infinity } = this.policy;
        return message.stage === 'refused-at-once' || nowMs >= message.sentAtMs + handOverAfterMs ||
            nowMs > message.sentAtMs + lastTryAfterMs ||
            (message.stage === 'on-rtc' && message.resends >= maxResends);
    }

    private takeDueAnswers(nowMs: number): EdgeResend<TPayload>[] {
        if (this.answerAtMs === undefined || nowMs < this.answerAtMs) {
            return [];
        }
        const answers = [...this.askersByPosition].flatMap(([position, askers]) => {
            const message = this.open.get(position);
            const recipients = [...askers].filter((recipient) => message?.owed.has(recipient));
            if (message?.stage !== 'on-rtc' || message.resends > 0 || recipients.length === 0) {
                return [];
            }
            const answered = {
                ...message,
                copies: message.copies + 1,
                answeredAtMs: new Map([...message.answeredAtMs, ...recipients.map((asker) => [asker, nowMs] as const)])
            };
            this.open.set(position, answered);
            return [{ message: answered, recipients, isAnswer: true }];
        });
        this.askersByPosition.clear();
        this.answerAtMs = undefined;
        return answers;
    }

    /** To everybody missing but those whose own answer is still under way. */
    private resend(message: EdgeOpenMessage<TPayload>, nowMs: number): readonly EdgeResend<TPayload>[] {
        const recipients = [...message.owed].filter((recipient) =>
            (message.answeredAtMs.get(recipient) ?? -Infinity) + this.roundTrips.readWaitMs([recipient]) <= nowMs
        );
        if (recipients.length === 0) {
            const answersAtMs = [...message.owed].map((recipient) =>
                message.answeredAtMs.get(recipient)! + this.roundTrips.readWaitMs([recipient])
            );
            const nextDueAtMs = this.toBoundedDueAtMs(message, Math.max(...answersAtMs));
            this.open.set(message.position, { ...message, nextDueAtMs });
            return [];
        }
        const wasSent = message.stage === 'on-rtc';
        if (wasSent) {
            this.roundTrips.acceptMiss(recipients, message.waitMs);
        }
        const resent = this.toWaiting({
            ...message,
            stage: 'on-rtc',
            copies: message.copies + 1,
            resends: message.resends + (wasSent ? 1 : 0)
        }, nowMs);
        this.open.set(message.position, resent);
        return [{ message: resent, recipients, isAnswer: false }];
    }

    /**
     * Names those still missing, and whoever confirmed and is in the room under another stay: its page may be a new one
     * that lost the message (D1440).
     */
    private handOver(message: EdgeOpenMessage<TPayload>, stays: EdgeRoomStays): EdgeHandOver<TPayload> {
        const owed = new Set(message.audience.filter((recipient) =>
            message.owed.has(recipient) ||
            (stays.has(recipient) && stays.get(recipient) !== message.staysAtSend.get(recipient))
        ));
        const handedOver: EdgeHandOver<TPayload> = {
            ...message,
            owed,
            stage: 'handed-over',
            handOverReason: toHandOverReason(message.stage),
            nextDueAtMs: message.expiresAtMs
        };
        this.open.set(message.position, handedOver);
        return handedOver;
    }

    private toWaiting(message: EdgeOpenMessage<TPayload>, nowMs: number): EdgeOpenMessage<TPayload> {
        const waitMs = this.roundTrips.readWaitMs(message.owed);
        // A receiver holds the confirmation of a first copy only.
        const heldMs = message.copies === 1 ? this.policy.asking?.slowConfirmationMs ?? 0 : 0;
        return { ...message, waitMs, nextDueAtMs: this.toBoundedDueAtMs(message, nowMs + heldMs + waitMs) };
    }

    private toBoundedDueAtMs(message: EdgeOpenMessage<TPayload>, dueAtMs: number): number {
        const handOverAtMs = message.sentAtMs + (this.policy.handOverAfterMs ?? Infinity);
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

function toHandOverReason(stage: EdgeOpenMessage<never>['stage']): EdgeHandOverReason {
    if (stage === 'refused-at-once') {
        return 'first-copy-refused';
    }
    return stage === 'refused' ? 'resend-refused' : 'unanswered';
}
