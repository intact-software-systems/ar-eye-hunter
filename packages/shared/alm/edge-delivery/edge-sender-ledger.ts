import { LatestRepository } from '../../cache/LatestRepository.ts';
import { Either } from '../../resilience/Either.ts';
import type { EdgeDeliverySenderPolicy } from './edge-delivery-policy.ts';
import { EdgeRoundTrips } from './edge-round-trips.ts';
import { isPositionInRanges, type PositionRange } from './position-ranges.ts';

/** A page that sends ten messages a second remembers those of almost seven minutes. */
const MAX_ENDED_SENDS = 4_096;

/**
 * The copy of a recipient that takes every way there is, its second resend: two that took one way brought no confirmation,
 * so a link on that way, or on the one back, may be open and lose everything.
 */
const EVERY_WAY_COPY = 3;

/** What the sender waits for from one recipient that has not confirmed. */
interface OwedConfirmation {
    /** The number of the message's last copy that named the recipient. */
    readonly lastCopy: number;
    /** Each next hop may refuse the copy, which counts as one refusal. */
    readonly isLastCopyRefused: boolean;
    readonly lastCopyAtMs: number;
    /** The copies that left for the recipient; one that the carrier refused does not count. */
    readonly sentCopies: number;
    readonly waitMs: number;
    readonly dueAtMs: number;
    /** Why the next copy goes: only a wait that ran out says something about the recipient's round trip. */
    readonly dueFor: 'timeout' | 'refusal' | 'ask';
}

interface SendStream {
    readonly id: string;
    nextPosition: number;
    /** Ascending, as positions are given out in order. */
    readonly openMsgIds: Map<number, string>;
}

interface OpenSend<Message> {
    readonly send: EdgeSenderLedger.Send<Message>;
    readonly stream: SendStream;
    readonly position: number;
    readonly endsAtMs: number;
    /** The carrier still decides on the first copy, and may refuse it: no second one goes before that. */
    isAdmitting: boolean;
    /** Every copy offered to the carrier, refused ones too. */
    copies: number;
    /** The frame of each copy, by its number, that is the last one of a recipient that still owes a confirmation. */
    readonly openFrameIds: Map<number, string>;
    readonly owed: Map<string, OwedConfirmation>;
}

export namespace EdgeSenderLedger {
    export interface Send<Message> {
        readonly msgId: string;
        readonly message: Message;
        /** Sends with the same key share a stream, so a gap in it is a loss to everybody who receives the stream. */
        readonly streamKey: string;
        readonly audience: readonly string[];
        readonly byteLength: number;
        /** How long this carrier waits for the confirmations: then the fallback takes over, or the send has failed. */
        readonly endAfterMs: number;
        readonly expiresAtMs: number;
        /** Another carrier takes the message over when its time over this one ends. */
        readonly hasFallback: boolean;
    }

    /** One frame to offer to the carrier. */
    export interface Copy<Message> {
        readonly msgId: string;
        readonly message: Message;
        readonly frameId: string;
        /** The frames of earlier copies that nobody waits for any more, wherever the carrier still holds them. */
        readonly replacedFrameIds: readonly string[];
        /** Counts this message's copies from 1, so a late refusal is not taken for that of a newer copy. */
        readonly number: number;
        readonly stream: string;
        readonly position: number;
        /** Nobody waits for a position below it any more, so a receiver forgets what lies there. */
        readonly lowestOpenPosition: number;
        readonly recipients: readonly string[];
        /** One of the recipients got nothing on the one way, so this copy and the answers to it take every way. */
        readonly takesEveryWay: boolean;
    }

    /** Who of a message's frozen audience has confirmed it, in the audience's order. */
    export interface Receipt<Message> {
        readonly msgId: string;
        readonly message: Message;
        readonly confirmed: readonly string[];
        readonly missing: readonly string[];
        /** The frames that the carrier may still hold for somebody who is missing. */
        readonly openFrameIds: readonly string[];
        readonly hasFallback: boolean;
    }

    export interface Statement {
        readonly stream: string;
        readonly ranges: readonly PositionRange[];
        /** The position that came last, and how long the recipient held its confirmation. */
        readonly latest: { readonly position: number; readonly heldMs: number; };
        /** The recipient wants the positions it misses up to here now; undefined when it asks for none. */
        readonly asksThrough: number | undefined;
    }

    export interface DueWork<Message> {
        readonly copies: readonly Copy<Message>[];
        /** The sends whose time over this carrier is over, with who still owes a confirmation. */
        readonly unconfirmed: readonly Receipt<Message>[];
    }

    export type Limit = 'admissions' | 'bytes';

    export interface Dependencies {
        readonly policy: EdgeDeliverySenderPolicy;
        readonly newStreamId: () => string;
        readonly newFrameId: () => string;
    }
}

/**
 * The receipted sends of one page whose delivery its two ends own: each open message with its frozen audience and the
 * recipients that still owe a confirmation. It decides when a copy goes again and to whom. In memory only (D1340).
 */
export class EdgeSenderLedger<Message> {
    private readonly policy: EdgeDeliverySenderPolicy;
    private readonly newStreamId: () => string;
    private readonly newFrameId: () => string;
    private readonly roundTrips: EdgeRoundTrips;
    private readonly streamsByKey = new Map<string, SendStream>();
    private readonly open = new Map<string, OpenSend<Message>>();
    private readonly endedMsgIds = new LatestRepository<string, true>({ maxEntries: MAX_ENDED_SENDS });
    private openBytes = 0;
    /** No work is due before it. A confirmation may have taken that work away, so there may be none at it either. */
    private earliestDueAtMs = Infinity;

    constructor({ policy, newStreamId, newFrameId }: EdgeSenderLedger.Dependencies) {
        this.policy = policy;
        this.newStreamId = newStreamId;
        this.newFrameId = newFrameId;
        this.roundTrips = new EdgeRoundTrips(policy.resendWait);
    }

    /** Opens the send at the next position of its stream and answers its first copy, or the bound that it passes. */
    openSend(
        send: EdgeSenderLedger.Send<Message>,
        nowMs: number
    ): Either<EdgeSenderLedger.Limit, EdgeSenderLedger.Copy<Message>> {
        if (this.open.size >= this.policy.maxOpenMessages) {
            return Either.ofLeft('admissions');
        }
        if (this.openBytes + send.byteLength > this.policy.maxOpenBytes) {
            return Either.ofLeft('bytes');
        }
        const stream = this.openStream(send.streamKey);
        const opened: OpenSend<Message> = {
            send,
            stream,
            position: stream.nextPosition,
            endsAtMs: Math.min(nowMs + send.endAfterMs, send.expiresAtMs),
            isAdmitting: true,
            copies: 0,
            openFrameIds: new Map(),
            owed: new Map()
        };
        stream.nextPosition += 1;
        stream.openMsgIds.set(opened.position, send.msgId);
        this.open.set(send.msgId, opened);
        this.openBytes += send.byteLength;
        return Either.ofRight(this.sendCopy(opened, send.audience, nowMs));
    }

    /** The carrier took the first copy, or will be offered another: from now on copies go again. */
    acceptAdmission(msgId: string): void {
        const opened = this.open.get(msgId);
        if (opened !== undefined) {
            opened.isAdmitting = false;
            this.earliestDueAtMs = Math.min(this.earliestDueAtMs, computeEarliestDueAtMs([opened]));
        }
    }

    /** Whether the send is open or has ended, so that it goes no second time. */
    isKnown(msgId: string): boolean {
        return this.open.has(msgId) || this.endedMsgIds.read(msgId) !== undefined;
    }

    readReceipt(msgId: string): EdgeSenderLedger.Receipt<Message> | undefined {
        const opened = this.open.get(msgId);
        return opened && toReceipt(opened);
    }

    /** Ends the send without a word to anybody, also one that is not open yet: it was cancelled, or is another carrier's. */
    closeSend(msgId: string): void {
        this.endedMsgIds.set(msgId, true);
        this.forgetSend(msgId);
    }

    private forgetSend(msgId: string): void {
        const opened = this.open.get(msgId);
        if (opened === undefined) {
            return;
        }
        this.open.delete(msgId);
        opened.stream.openMsgIds.delete(opened.position);
        this.openBytes -= opened.send.byteLength;
        if (this.open.size === 0) {
            this.earliestDueAtMs = Infinity;
        }
    }

    /**
     * Forgets a send that the carrier did not take. Nobody has its position, so the next send gets it, unless a later
     * position is out already.
     */
    withdrawSend(msgId: string): void {
        const opened = this.open.get(msgId);
        this.forgetSend(msgId);
        if (opened !== undefined && opened.stream.nextPosition === opened.position + 1) {
            opened.stream.nextPosition = opened.position;
        }
    }

    /** Takes what `recipient` states it has, and answers the sends it confirmed, each with who is missing now. */
    acceptStatement(
        recipient: string,
        statement: EdgeSenderLedger.Statement,
        nowMs: number
    ): readonly EdgeSenderLedger.Receipt<Message>[] {
        const stream = [...this.streamsByKey.values()].find(({ id }) => id === statement.stream);
        const receipts: EdgeSenderLedger.Receipt<Message>[] = [];
        for (const msgId of stream?.openMsgIds.values() ?? []) {
            const opened = this.open.get(msgId)!;
            const owed = opened.owed.get(recipient);
            if (owed === undefined) {
                continue;
            }
            if (isPositionInRanges(statement.ranges, opened.position)) {
                this.measureRoundTrip(opened, { recipient, owed, statement, nowMs });
                opened.owed.delete(recipient);
                receipts.push(toReceipt(opened));
            }
            else if (owed.sentCopies === 1 && opened.position <= (statement.asksThrough ?? 0)) {
                // A later ask for it waits for the timer: the answer may still be under way.
                const dueAtMs = Math.min(owed.dueAtMs, nowMs + this.policy.shareResendMs);
                opened.owed.set(recipient, { ...owed, dueAtMs, dueFor: 'ask' });
                this.earliestDueAtMs = Math.min(this.earliestDueAtMs, dueAtMs);
            }
        }
        receipts.filter(({ missing }) => missing.length === 0).forEach(({ msgId }) => this.closeSend(msgId));
        return receipts;
    }

    /** The carrier did not take a copy: it goes again soon to whoever no newer copy names. */
    acceptRefusal(msgId: string, copyNumber: number, nowMs: number): void {
        const opened = this.open.get(msgId);
        const dueAtMs = nowMs + this.policy.refusedRetryMs;
        for (const [recipient, owed] of opened?.owed ?? []) {
            if (owed.lastCopy === copyNumber && !owed.isLastCopyRefused) {
                opened!.owed.set(recipient, {
                    ...owed,
                    isLastCopyRefused: true,
                    sentCopies: owed.sentCopies - 1,
                    dueAtMs,
                    dueFor: 'refusal'
                });
                this.earliestDueAtMs = Math.min(this.earliestDueAtMs, dueAtMs);
            }
        }
    }

    getEarliestDueAtMs(): number | undefined {
        return this.earliestDueAtMs === Infinity ? undefined : this.earliestDueAtMs;
    }

    /**
     * Takes the work due by `nowMs`. A copy names nobody that left the room, as far as the page knows who is in it: there
     * is no route to them, and its refusal would only ask for the next try.
     */
    takeDueWork(
        readRoomSessionIds: (send: Message) => ReadonlySet<string> | undefined,
        nowMs: number
    ): EdgeSenderLedger.DueWork<Message> {
        const copies: EdgeSenderLedger.Copy<Message>[] = [];
        const unconfirmed: EdgeSenderLedger.Receipt<Message>[] = [];
        if (nowMs < this.earliestDueAtMs) {
            return { copies, unconfirmed };
        }
        for (const opened of [...this.open.values()]) {
            if (opened.endsAtMs <= nowMs) {
                this.closeSend(opened.send.msgId);
                if (opened.send.expiresAtMs > nowMs) {
                    unconfirmed.push(toReceipt(opened));
                }
                continue;
            }
            const due = opened.isAdmitting ? [] : this.takeDueRecipients(opened, nowMs);
            if (due.length === 0) {
                continue;
            }
            const roomSessionIds = readRoomSessionIds(opened.send.message);
            const present = due.filter((recipient) => roomSessionIds?.has(recipient) ?? true);
            if (present.length > 0) {
                copies.push(this.sendCopy(opened, present, nowMs));
            }
        }
        this.earliestDueAtMs = computeEarliestDueAtMs(this.open.values());
        return { copies, unconfirmed };
    }

    /** Moves each due recipient to its next wait, also one that is not in the room now and gets no copy. */
    private takeDueRecipients(opened: OpenSend<Message>, nowMs: number): readonly string[] {
        if (![...opened.owed.values()].some(({ dueAtMs }) => dueAtMs <= nowMs)) {
            return [];
        }
        const due = [...opened.owed].filter(([, { dueAtMs }]) => dueAtMs <= nowMs + this.policy.shareResendMs);
        for (const [recipient, owed] of due) {
            if (owed.dueFor === 'timeout') {
                this.roundTrips.acceptMiss(recipient, owed.waitMs);
            }
            const waitMs = this.roundTrips.getWaitMs(recipient);
            opened.owed.set(recipient, { ...owed, waitMs, dueAtMs: nowMs + waitMs, dueFor: 'timeout' });
        }
        return due.map(([recipient]) => recipient);
    }

    private sendCopy(
        opened: OpenSend<Message>,
        recipients: readonly string[],
        nowMs: number
    ): EdgeSenderLedger.Copy<Message> {
        opened.copies += 1;
        for (const recipient of recipients) {
            const waitMs = this.roundTrips.getWaitMs(recipient);
            opened.owed.set(recipient, {
                lastCopy: opened.copies,
                isLastCopyRefused: false,
                lastCopyAtMs: nowMs,
                sentCopies: (opened.owed.get(recipient)?.sentCopies ?? 0) + 1,
                waitMs,
                dueAtMs: nowMs + this.policy.confirmationHoldMs + waitMs,
                dueFor: 'timeout'
            });
        }
        this.earliestDueAtMs = Math.min(this.earliestDueAtMs, computeEarliestDueAtMs([opened]));
        const { send: { msgId, message }, stream, position } = opened;
        const frameId = this.newFrameId();
        return {
            msgId,
            message,
            frameId,
            replacedFrameIds: replaceFrames(opened, frameId),
            number: opened.copies,
            stream: stream.id,
            position,
            lowestOpenPosition: stream.openMsgIds.keys().next().value ?? position,
            recipients,
            takesEveryWay: recipients.some((recipient) => opened.owed.get(recipient)!.sentCopies === EVERY_WAY_COPY)
        };
    }

    /**
     * Of two copies to one recipient nobody knows which was confirmed (Karn), and a held confirmation states the time of
     * its last arrival alone.
     */
    private measureRoundTrip(opened: OpenSend<Message>, confirmation: EdgeConfirmedPosition): void {
        const { recipient, owed, statement: { latest }, nowMs } = confirmation;
        if (owed.sentCopies === 1 && latest.position === opened.position) {
            this.roundTrips.acceptRoundTrip(recipient, nowMs - owed.lastCopyAtMs - latest.heldMs);
        }
    }

    private openStream(key: string): SendStream {
        const known = this.streamsByKey.get(key);
        const stream = known ?? { id: this.newStreamId(), nextPosition: 1, openMsgIds: new Map() };
        this.streamsByKey.delete(key);
        this.streamsByKey.set(key, stream);
        if (this.streamsByKey.size > this.policy.maxStreams) {
            const idle = [...this.streamsByKey].find(([, { openMsgIds }]) => openMsgIds.size === 0);
            if (idle !== undefined && idle[0] !== key) {
                this.streamsByKey.delete(idle[0]);
            }
        }
        return stream;
    }
}

interface EdgeConfirmedPosition {
    readonly recipient: string;
    readonly owed: OwedConfirmation;
    readonly statement: EdgeSenderLedger.Statement;
    readonly nowMs: number;
}

/** Notes the frame of the newest copy, and answers those that no recipient waits for since. */
function replaceFrames<Message>({ openFrameIds, owed, copies }: OpenSend<Message>, frameId: string): readonly string[] {
    const owedCopies = new Set([...owed.values()].map(({ lastCopy }) => lastCopy));
    const replaced = [...openFrameIds].filter(([copyNumber]) => !owedCopies.has(copyNumber));
    replaced.forEach(([copyNumber]) => openFrameIds.delete(copyNumber));
    openFrameIds.set(copies, frameId);
    return replaced.map(([, replacedFrameId]) => replacedFrameId);
}

function computeEarliestDueAtMs<Message>(sends: Iterable<OpenSend<Message>>): number {
    let earliestMs = Infinity;
    for (const { owed, endsAtMs, isAdmitting } of sends) {
        earliestMs = Math.min(earliestMs, endsAtMs);
        for (const { dueAtMs } of isAdmitting ? [] : owed.values()) {
            earliestMs = Math.min(earliestMs, dueAtMs);
        }
    }
    return earliestMs;
}

function toReceipt<Message>({ send, owed, openFrameIds }: OpenSend<Message>): EdgeSenderLedger.Receipt<Message> {
    return {
        msgId: send.msgId,
        message: send.message,
        confirmed: send.audience.filter((recipient) => !owed.has(recipient)),
        missing: send.audience.filter((recipient) => owed.has(recipient)),
        openFrameIds: [...openFrameIds.values()],
        hasFallback: send.hasFallback
    };
}
