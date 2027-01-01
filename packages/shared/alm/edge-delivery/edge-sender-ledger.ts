import { LatestRepository } from '../../cache/LatestRepository.ts';
import { Either } from '../../resilience/Either.ts';
import type { EdgeDeliverySenderPolicy } from './edge-delivery-policy.ts';
import {
    acceptEdgeCopyDeparture,
    acceptEdgeCopyRefusal,
    computeEarliestEdgeDueAtMs,
    getEdgeEndsAtMs,
    passOverEdgeStandstill,
    replaceEdgeFrames,
    toEdgeReceipt,
    waitAsEdgeMeasured,
    type EdgeOpenSend
} from './edge-open-send.ts';
import { EdgeRoundTrips } from './edge-round-trips.ts';
import { EdgeSendStreams } from './edge-send-streams.ts';
import { isPositionInRanges, type PositionRange } from './position-ranges.ts';

/** A page that sends ten messages a second remembers those of almost seven minutes. */
const MAX_ENDED_SENDS = 4_096;

/**
 * The copy of a recipient that takes every way there is, its second resend: two that took one way brought no confirmation,
 * so a link on that way, or on the one back, may be open and lose everything.
 */
const EVERY_WAY_COPY = 3;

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
        readonly isSaved: boolean;
    }

    /** One frame to offer to the carrier. */
    export interface Copy<Message> {
        readonly msgId: string;
        readonly message: Message;
        readonly frameId: string;
        /** The frames of earlier copies that nobody waits for any more, wherever the carrier still holds them. */
        readonly replacedFrameIds: readonly string[];
        /** Counts this message's copies from 1, so a refusal and a confirmation each name the copy they answer. */
        readonly number: number;
        readonly stream: string;
        readonly position: number;
        /** Nobody waits for a position below it any more, so a receiver forgets what lies there. */
        readonly lowestOpenPosition: number;
        readonly recipients: readonly string[];
        /** One of the recipients got nothing on the one way, so this copy takes every way, and the answers to it another one. */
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
        readonly isSaved: boolean;
        /** Undefined while no copy has left the page. */
        readonly endsAtMs: number | undefined;
        /** How long it waits for its confirmations once a copy has left. */
        readonly endAfterMs: number;
    }

    /** A send of the page before this one. */
    export interface ResumedSend<Message> extends Send<Message> {
        readonly confirmed: readonly string[];
        /** Whether its time for confirmations goes on at once, and not when this page's first copy has left. */
        readonly isTimeRunning: boolean;
    }

    export interface DepartedCopy {
        readonly msgId: string;
        readonly number: number;
    }

    export interface Statement {
        readonly stream: string;
        readonly ranges: readonly PositionRange[];
        /** The copy that came last, and how long the recipient held its confirmation. */
        readonly latest: { readonly position: number; readonly copyNumber: number; readonly heldMs: number; };
        /** The recipient wants the positions it misses up to here now; undefined when it asks for none. */
        readonly asksThrough: number | undefined;
    }

    export interface DueWork<Message> {
        readonly copies: readonly Copy<Message>[];
        /** The sends whose times moved, each once: due for somebody, also for one who is not in the room, or passed over a standstill. */
        readonly movedMsgIds: readonly string[];
        /** The sends whose time over this carrier is over, with who still owes a confirmation. */
        readonly unconfirmed: readonly Receipt<Message>[];
        /** The sends past their own deadline, which every observer reads by itself. */
        readonly expired: readonly Receipt<Message>[];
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
    private readonly newFrameId: () => string;
    private readonly roundTrips: EdgeRoundTrips;
    private readonly streams: EdgeSendStreams;
    private readonly open = new Map<string, EdgeOpenSend<Message>>();
    /** One that awaits its hand-over had its time over this carrier, and no other has taken it yet. */
    private readonly ends = new LatestRepository<string, 'ended' | 'awaits-hand-over'>({ maxEntries: MAX_ENDED_SENDS });
    private openBytes = 0;
    /** No work is due before it. A confirmation may have taken that work away, so there may be none at it either. */
    private earliestDueAtMs = Infinity;

    constructor({ policy, newStreamId, newFrameId }: EdgeSenderLedger.Dependencies) {
        this.policy = policy;
        this.newFrameId = newFrameId;
        this.roundTrips = new EdgeRoundTrips(policy.resendWait);
        this.streams = new EdgeSendStreams({ maxStreams: policy.maxStreams, newStreamId });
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
        return Either.ofRight(this.sendCopy(this.takeSend(send, 'admitting'), send.audience, nowMs));
    }

    /**
     * Opens a send of the page before this one, as a new one that this page owes to those alone who had not confirmed. It
     * passes no bound: it was within that page's.
     */
    resumeSend(send: EdgeSenderLedger.ResumedSend<Message>, nowMs: number): EdgeSenderLedger.Copy<Message> {
        const opened = this.takeSend(send, 'admitted');
        if (send.isTimeRunning) {
            this.startTime(opened, nowMs);
        }
        return this.sendCopy(opened, send.audience.filter((recipient) => !send.confirmed.includes(recipient)), nowMs);
    }

    private takeSend(
        send: EdgeSenderLedger.Send<Message>,
        state: 'admitting' | 'admitted'
    ): EdgeOpenSend<Message> {
        const opened: EdgeOpenSend<Message> = {
            send,
            ...this.streams.takePosition(send.streamKey, send.msgId),
            endsAtMs: undefined,
            // The page before this one may have stood still already, which its saved row does not say.
            standstillCounts: state === 'admitted' && send.hasFallback,
            isAdmitting: state === 'admitting',
            copies: [],
            openFrameIds: new Map(),
            owed: new Map()
        };
        this.open.set(send.msgId, opened);
        this.openBytes += send.byteLength;
        return opened;
    }

    /** The carrier took the first copy, or will be offered another: from now on copies go again. */
    acceptAdmission(msgId: string): void {
        const opened = this.open.get(msgId);
        if (opened !== undefined) {
            opened.isAdmitting = false;
            this.earliestDueAtMs = Math.min(this.earliestDueAtMs, computeEarliestEdgeDueAtMs([opened]));
        }
    }

    /**
     * A copy left the page, and the wait for its answer starts: until then it may have waited for an open channel. With the
     * first one of a send its time for confirmations starts too. Answers whether this is news: a copy leaves for each of
     * its neighbours.
     */
    acceptDeparture({ msgId, number }: EdgeSenderLedger.DepartedCopy, nowMs: number): boolean {
        const opened = this.open.get(msgId);
        if (opened === undefined || opened.copies[number - 1]!.hasLeft) {
            return false;
        }
        acceptEdgeCopyDeparture(opened, number, {
            leftAtMs: nowMs,
            confirmationHoldMs: this.policy.confirmationHoldMs
        });
        if (opened.endsAtMs === undefined) {
            this.startTime(opened, nowMs);
        }
        return true;
    }

    private startTime(opened: EdgeOpenSend<Message>, nowMs: number): void {
        opened.endsAtMs = Math.min(nowMs + opened.send.endAfterMs, opened.send.expiresAtMs);
        this.earliestDueAtMs = Math.min(this.earliestDueAtMs, opened.endsAtMs);
    }

    /** Whether the send is open or has ended, so that it goes no second time. */
    isKnown(msgId: string): boolean {
        return this.open.has(msgId) || this.ends.read(msgId) !== undefined;
    }

    /** Whether nobody goes on with the send: not one that still waits for the carrier that takes it over. */
    hasEnded(msgId: string): boolean {
        return this.ends.read(msgId) === 'ended';
    }

    readReceipt(msgId: string): EdgeSenderLedger.Receipt<Message> | undefined {
        const opened = this.open.get(msgId);
        return opened && toEdgeReceipt(opened);
    }

    /** Ends the send without a word to anybody, also one that is not open yet: it was cancelled, or is another carrier's. */
    closeSend(msgId: string): void {
        this.endSend(msgId, 'ended');
    }

    private endSend(msgId: string, end: 'ended' | 'awaits-hand-over'): void {
        this.ends.set(msgId, end);
        const opened = this.open.get(msgId);
        if (opened !== undefined) {
            this.forgetSend(opened);
        }
    }

    private forgetSend({ send, stream, position }: EdgeOpenSend<Message>): void {
        this.open.delete(send.msgId);
        stream.openMsgIds.delete(position);
        this.openBytes -= send.byteLength;
        if (this.open.size === 0) {
            this.earliestDueAtMs = Infinity;
        }
    }

    /** Forgets a send that the carrier did not take, and that nobody has. */
    withdrawSend(msgId: string): void {
        const opened = this.open.get(msgId);
        if (opened !== undefined) {
            this.forgetSend(opened);
            this.streams.takeBackPosition(opened.stream, opened.position);
        }
    }

    /** Takes what `recipient` states it has, and answers the sends it confirmed, each with who is missing now. */
    acceptStatement(
        recipient: string,
        statement: EdgeSenderLedger.Statement,
        nowMs: number
    ): readonly EdgeSenderLedger.Receipt<Message>[] {
        const receipts: EdgeSenderLedger.Receipt<Message>[] = [];
        for (const msgId of this.streams.getOpenMsgIds(statement.stream)) {
            const opened = this.open.get(msgId)!;
            const owed = opened.owed.get(recipient);
            if (owed === undefined) {
                continue;
            }
            if (isPositionInRanges(statement.ranges, opened.position)) {
                this.measureRoundTrip(opened, { recipient, latest: statement.latest, nowMs });
                opened.owed.delete(recipient);
                receipts.push(toEdgeReceipt(opened));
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
        if (opened !== undefined) {
            acceptEdgeCopyRefusal(opened, copyNumber, nowMs + this.policy.refusedRetryMs);
            this.earliestDueAtMs = Math.min(this.earliestDueAtMs, computeEarliestEdgeDueAtMs([opened]));
        }
    }

    getEarliestDueAtMs(): number | undefined {
        return this.earliestDueAtMs === Infinity ? undefined : this.earliestDueAtMs;
    }

    /** Takes the work due by `nowMs`. `readRoomSessionIds` answers undefined while the page does not know who is in the room. */
    takeDueWork(
        readRoomSessionIds: (send: Message) => ReadonlySet<string> | undefined,
        nowMs: number
    ): EdgeSenderLedger.DueWork<Message> {
        if (nowMs < this.earliestDueAtMs) {
            return { copies: [], movedMsgIds: [], unconfirmed: [], expired: [] };
        }
        const passedOver = [...this.open.values()]
            .filter((opened) => passOverEdgeStandstill(opened, this.policy.resendWait.maxMs, nowMs))
            .map(({ send }) => send.msgId);
        const ends = this.takeEnds(nowMs);
        const { copies, dueMsgIds } = this.takeResends(readRoomSessionIds, nowMs);
        this.earliestDueAtMs = computeEarliestEdgeDueAtMs(this.open.values());
        return { copies, movedMsgIds: [...new Set([...passedOver, ...dueMsgIds])], ...ends };
    }

    private takeEnds(nowMs: number): Pick<EdgeSenderLedger.DueWork<Message>, 'unconfirmed' | 'expired'> {
        const ending = [...this.open.values()].filter((opened) => getEdgeEndsAtMs(opened) <= nowMs);
        const expired = ending.filter(({ send }) => send.expiresAtMs <= nowMs);
        const unconfirmed = ending.filter(({ send }) => send.expiresAtMs > nowMs);
        expired.forEach(({ send }) => this.closeSend(send.msgId));
        unconfirmed.forEach(({ send }) => this.endSend(send.msgId, send.hasFallback ? 'awaits-hand-over' : 'ended'));
        return { unconfirmed: unconfirmed.map(toEdgeReceipt), expired: expired.map(toEdgeReceipt) };
    }

    /**
     * A copy names nobody that left the room, as far as the page knows who is in it: there is no route to them, and its
     * refusal would only ask for the next try.
     */
    private takeResends(
        readRoomSessionIds: (send: Message) => ReadonlySet<string> | undefined,
        nowMs: number
    ): { readonly copies: readonly EdgeSenderLedger.Copy<Message>[]; readonly dueMsgIds: readonly string[]; } {
        const copies: EdgeSenderLedger.Copy<Message>[] = [];
        const dueMsgIds: string[] = [];
        for (const opened of this.open.values()) {
            const due = this.takeDueRecipients(opened, nowMs);
            if (due.length === 0) {
                continue;
            }
            dueMsgIds.push(opened.send.msgId);
            const roomSessionIds = readRoomSessionIds(opened.send.message);
            const present = due.filter((recipient) => roomSessionIds?.has(recipient) ?? true);
            if (present.length > 0) {
                copies.push(this.sendCopy(opened, present, nowMs));
            }
        }
        return { copies, dueMsgIds };
    }

    /** Moves each due recipient to its next wait, also one that is not in the room now and gets no copy. */
    private takeDueRecipients(opened: EdgeOpenSend<Message>, nowMs: number): readonly string[] {
        if (opened.isAdmitting || ![...opened.owed.values()].some(({ dueAtMs }) => dueAtMs <= nowMs)) {
            return [];
        }
        waitAsEdgeMeasured(opened, this.roundTrips, 'longer');
        const due = [...opened.owed].filter(([, { dueAtMs }]) => dueAtMs <= nowMs + this.policy.shareResendMs);
        if (!due.some(([, { dueAtMs }]) => dueAtMs <= nowMs)) {
            return [];
        }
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
        opened: EdgeOpenSend<Message>,
        recipients: readonly string[],
        nowMs: number
    ): EdgeSenderLedger.Copy<Message> {
        const number = opened.copies.push({ atMs: nowMs, hasLeft: false });
        for (const recipient of recipients) {
            const waitMs = this.roundTrips.getWaitMs(recipient);
            opened.owed.set(recipient, {
                lastCopy: number,
                isLastCopyRefused: false,
                sentCopies: (opened.owed.get(recipient)?.sentCopies ?? 0) + 1,
                waitMs,
                dueAtMs: nowMs + this.policy.confirmationHoldMs + waitMs,
                dueFor: 'timeout'
            });
        }
        this.earliestDueAtMs = Math.min(this.earliestDueAtMs, computeEarliestEdgeDueAtMs([opened]));
        const { send: { msgId, message }, stream, position } = opened;
        const frameId = this.newFrameId();
        return {
            msgId,
            message,
            frameId,
            replacedFrameIds: replaceEdgeFrames(opened, frameId),
            number,
            stream: stream.id,
            position,
            lowestOpenPosition: this.streams.getLowestOpenPosition(stream),
            recipients,
            takesEveryWay: recipients.some((recipient) => opened.owed.get(recipient)!.sentCopies === EVERY_WAY_COPY)
        };
    }

    /** A held confirmation names its last arrival alone. What it says is a stranger's word, so an impossible time is none. */
    private measureRoundTrip(opened: EdgeOpenSend<Message>, { recipient, latest, nowMs }: EdgeMeasurement): void {
        const copyAtMs = latest.position === opened.position ? opened.copies[latest.copyNumber - 1]?.atMs : undefined;
        if (copyAtMs !== undefined && copyAtMs + latest.heldMs <= nowMs) {
            const isFirst = this.roundTrips.getMeasuredWaitMs(recipient) === undefined;
            this.roundTrips.acceptRoundTrip(recipient, nowMs - copyAtMs - latest.heldMs);
            if (isFirst) {
                this.open.forEach((send) => waitAsEdgeMeasured(send, this.roundTrips, 'shorter'));
                this.earliestDueAtMs = computeEarliestEdgeDueAtMs(this.open.values());
            }
        }
    }
}

interface EdgeMeasurement {
    readonly recipient: string;
    readonly latest: EdgeSenderLedger.Statement['latest'];
    readonly nowMs: number;
}
