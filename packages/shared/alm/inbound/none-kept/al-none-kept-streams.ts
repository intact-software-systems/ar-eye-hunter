import type { ALNackRefusedChannel, ALNackRefusedOrigin } from '../../../al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { isSameGroupRef } from '../../../api/api-type-utils.ts';
import { RateLimiter } from '../../../resilience/rate-limiter.ts';

export namespace ALNoneKeptStreams {
    /** One origin's values on one channel in one room. */
    export interface Stream {
        readonly originPeerId: string;
        readonly channel: Omit<ALNackRefusedChannel, 'origins'>;
    }

    export interface RefusedCopy {
        readonly refusedAtMs: number;
        readonly lateByMs: number;
    }

    export interface Look {
        readonly report: ALNackRefusedChannel | undefined;
        /** When the next turn is, while a report waits for one. */
        readonly lookAgainAtMs: number | undefined;
    }

    export interface Limits {
        /** How long copies are refused with none kept before the first report; a longer silence between two starts over. */
        readonly lossMs: number;
        readonly refusedCopies: number;
        readonly repeatMs: number;
        /** A random part of this is added to each repeat: receivers that lost one origin at once do not all repeat at once. */
        readonly repeatSpreadMs: number;
        /** The time between two reports, whatever the number of streams. */
        readonly turnMs: number;
        readonly originsPerReport: number;
        readonly maxStreams: number;
    }

    export interface Input {
        readonly limits: Limits;
        /** The turns go by peer id and begin after the page's own, so a room's pages do not all begin at one origin. */
        readonly selfPeerId: string;
        /** From 0 up to but not including 1. */
        readonly random: () => number;
    }
}

export const AL_NONE_KEPT_DEFAULT_LIMITS: ALNoneKeptStreams.Limits = Object.freeze({
    lossMs: 3_000,
    refusedCopies: 3,
    repeatMs: 30_000,
    repeatSpreadMs: 30_000,
    turnMs: 1_000,
    originsPerReport: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries,
    maxStreams: 1_024
});

/** An unbroken run of refused copies: a kept value ends it, and so does a longer silence than `lossMs`. */
interface ALNoneKeptLoss {
    readonly stream: ALNoneKeptStreams.Stream;
    readonly firstRefusedAtMs: number;
    readonly refusedCopies: number;
    readonly newest: ALNoneKeptStreams.RefusedCopy;
    readonly told: { readonly atMs: number; readonly againAtMs: number; } | undefined;
}

/**
 * The streams of which this page refuses every copy as expired and keeps none, and whose origin is told next. A stream
 * is held from its first refused copy until a value of it is kept, or until a refused copy of any stream comes more than
 * `lossMs` after its last: a page that refuses nothing holds nothing here.
 */
export class ALNoneKeptStreams {
    private readonly limits: ALNoneKeptStreams.Limits;
    private readonly selfPeerId: string;
    private readonly random: () => number;
    private readonly losses = new Map<string, ALNoneKeptLoss>();
    private turns: RateLimiter | undefined;

    constructor(input: ALNoneKeptStreams.Input) {
        this.limits = input.limits;
        this.selfPeerId = input.selfPeerId;
        this.random = input.random;
    }

    size(): number {
        return this.losses.size;
    }

    recordKept(stream: ALNoneKeptStreams.Stream): void {
        this.losses.delete(toStreamKey(stream));
    }

    /**
     * Whether the stream's origin is to be told now, as far as this stream goes: a turn may still have to come. A stream
     * for which there is no room among those that last is not taken.
     */
    recordRefused(stream: ALNoneKeptStreams.Stream, newest: ALNoneKeptStreams.RefusedCopy): boolean {
        this.deleteEndedLosses(newest.refusedAtMs);
        const key = toStreamKey(stream);
        const held = this.losses.get(key);
        if (held === undefined && this.losses.size >= this.limits.maxStreams) {
            return false;
        }
        const loss: ALNoneKeptLoss = {
            stream,
            firstRefusedAtMs: held?.firstRefusedAtMs ?? newest.refusedAtMs,
            refusedCopies: (held?.refusedCopies ?? 0) + 1,
            newest,
            told: held?.told
        };
        this.losses.delete(key);
        this.losses.set(key, loss);
        return this.isDue(loss, newest.refusedAtMs);
    }

    /**
     * The one report whose turn it is, if any: the channel that is due first, with its due origins. It uses the turn, and
     * they stay due until `recordTold`.
     */
    takeDueReport(nowMs: number): ALNoneKeptStreams.Look {
        const waitMs = this.turns?.computeWaitMsAt(nowMs, 1) ?? 0;
        if (waitMs > 0) {
            return { report: undefined, lookAgainAtMs: nowMs + waitMs };
        }
        const due = [...this.losses].filter(([, loss]) => this.isDue(loss, nowMs))
            .sort((left, right) => this.isBefore(left, right) ? -1 : 1)
            .map(([, loss]) => loss);
        const [first, ...others] = due;
        if (first === undefined) {
            return { report: undefined, lookAgainAtMs: undefined };
        }
        this.turns ??= RateLimiter.initWithTs(this.limits.turnMs, 1, nowMs);
        this.turns.allowAt(nowMs);
        const { channel } = first.stream;
        const origins: ALNackRefusedChannel['origins'] = [
            toRefusedOrigin(first),
            ...others.filter(({ stream }) => isSameChannel(stream.channel, channel))
                .slice(0, this.limits.originsPerReport - 1).map(toRefusedOrigin)
        ];
        return {
            report: { ...channel, origins },
            lookAgainAtMs: due.length === origins.length ? undefined : nowMs + this.turns.computeWaitMsAt(nowMs, 1)
        };
    }

    /** All named in one report are repeated at one time. */
    recordTold({ origins, ...channel }: ALNackRefusedChannel, nowMs: number): void {
        const { repeatMs, repeatSpreadMs } = this.limits;
        const told = { atMs: nowMs, againAtMs: nowMs + repeatMs + this.random() * repeatSpreadMs };
        for (const { peerId } of origins) {
            const key = toStreamKey({ originPeerId: peerId, channel });
            const loss = this.losses.get(key);
            if (loss !== undefined) {
                this.losses.set(key, { ...loss, told });
            }
        }
    }

    /** The map holds the longest silent stream first, so the first that lasts ends the look. */
    private deleteEndedLosses(nowMs: number): void {
        for (const [key, loss] of this.losses) {
            if (this.isLasting(loss, nowMs)) {
                return;
            }
            this.losses.delete(key);
        }
    }

    private isLasting(loss: ALNoneKeptLoss, nowMs: number): boolean {
        return nowMs - loss.newest.refusedAtMs <= this.limits.lossMs;
    }

    /** The refused copies themselves span the loss, so a burst that a stall let through at once is none. */
    private isDue(loss: ALNoneKeptLoss, nowMs: number): boolean {
        return this.isLasting(loss, nowMs) && loss.refusedCopies >= this.limits.refusedCopies &&
            loss.newest.refusedAtMs - loss.firstRefusedAtMs >= this.limits.lossMs &&
            (loss.told === undefined || nowMs >= loss.told.againAtMs);
    }

    /** Whoever was told longest ago goes first, those never told before all others, and among those the fixed order. */
    private isBefore(left: readonly [string, ALNoneKeptLoss], right: readonly [string, ALNoneKeptLoss]): boolean {
        const [leftKey, { stream: leftStream, told: leftTold }] = left;
        const [rightKey, { stream: rightStream, told: rightTold }] = right;
        const leftToldAtMs = leftTold?.atMs ?? Number.NEGATIVE_INFINITY;
        const rightToldAtMs = rightTold?.atMs ?? Number.NEGATIVE_INFINITY;
        if (leftToldAtMs !== rightToldAtMs) {
            return leftToldAtMs < rightToldAtMs;
        }
        const leftIsPastSelf = leftStream.originPeerId > this.selfPeerId;
        const rightIsPastSelf = rightStream.originPeerId > this.selfPeerId;
        return leftIsPastSelf === rightIsPastSelf ? leftKey < rightKey : leftIsPastSelf;
    }
}

function toRefusedOrigin({ stream, newest }: ALNoneKeptLoss): ALNackRefusedOrigin {
    return { peerId: stream.originPeerId, lateByMs: newest.lateByMs };
}

function isSameChannel(left: ALNoneKeptStreams.Stream['channel'], right: ALNoneKeptStreams.Stream['channel']): boolean {
    return left.topicId === right.topicId && left.typeId === right.typeId &&
        isSameGroupRef(left.groupRef, right.groupRef);
}

function toStreamKey({ originPeerId, channel: { groupRef, topicId, typeId } }: ALNoneKeptStreams.Stream): string {
    return JSON.stringify([
        originPeerId,
        groupRef.applicationId,
        groupRef.workspaceId,
        groupRef.groupId,
        topicId,
        typeId
    ]);
}
