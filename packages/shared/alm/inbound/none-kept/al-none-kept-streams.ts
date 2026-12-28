import type { ALNackRefusedChannel, ALNackRefusedOrigin } from '../../../al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { isSameGroupRef } from '../../../api/api-type-utils.ts';
import { RateLimiter } from '../../../resilience/rate-limiter.ts';

/** How long copies are refused with none kept before the first report; a longer silence between two starts over. */
const LOSS_MS = 3_000;
const LOSS_REFUSED_COPIES = 3;
const REPEAT_MS = 30_000;
/** A random part of this is added to each repeat: receivers that lost one origin at once do not all repeat at once. */
const REPEAT_SPREAD_MS = 30_000;
/** The time between two reports, whatever the number of streams. */
const TURN_MS = 1_000;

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
}

/** An unbroken run of refused copies: a kept value ends it, and so does a longer silence than `LOSS_MS`. */
interface ALNoneKeptLoss {
    readonly stream: ALNoneKeptStreams.Stream;
    readonly firstRefusedAtMs: number;
    readonly refusedCopies: number;
    readonly newest: ALNoneKeptStreams.RefusedCopy;
    /** Its origin was told, and is told again from this time on; 0 while it was not told. */
    readonly againAtMs: number;
}

/**
 * The streams of which this page refuses every copy as expired and keeps none, and when their origins are told. A
 * stream is held from its first refused copy until a value of it is kept, or until a refused copy of any stream comes
 * more than `LOSS_MS` after its last: a page that refuses nothing holds nothing here.
 */
export class ALNoneKeptStreams {
    /** From 0 up to but not including 1. */
    private readonly random: () => number;
    /** The stream whose last refused copy is the oldest comes first. */
    private readonly losses = new Map<string, ALNoneKeptLoss>();
    private readonly turns = RateLimiter.initWithTs(TURN_MS, 1, 0);

    constructor(random: () => number) {
        this.random = random;
    }

    hasLosses(): boolean {
        return this.losses.size > 0;
    }

    recordKept(stream: ALNoneKeptStreams.Stream): void {
        this.losses.delete(toStreamKey(stream));
    }

    /**
     * The report to send now: present when this copy's origin is due and the turn is free. It names every due origin of
     * the copy's channel, uses the turn, and leaves them due until `recordTold`.
     */
    recordRefused(
        stream: ALNoneKeptStreams.Stream,
        copy: ALNoneKeptStreams.RefusedCopy
    ): ALNackRefusedChannel | undefined {
        const nowMs = copy.refusedAtMs;
        this.deleteEndedLosses(nowMs);
        const key = toStreamKey(stream);
        const held = this.losses.get(key);
        const loss: ALNoneKeptLoss = {
            stream,
            firstRefusedAtMs: held?.firstRefusedAtMs ?? nowMs,
            refusedCopies: (held?.refusedCopies ?? 0) + 1,
            newest: copy,
            againAtMs: held?.againAtMs ?? 0
        };
        // Deleted first, so it goes to the end of the order that `deleteEndedLosses` stops by.
        this.losses.delete(key);
        this.losses.set(key, loss);
        if (!isDue(loss, nowMs) || !this.turns.allowAt(nowMs)) {
            return undefined;
        }
        const others = [...this.losses.values()].filter((other) =>
            other !== loss && isDue(other, nowMs) && isSameChannel(other.stream.channel, stream.channel)
        ).slice(0, AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1);
        return { ...stream.channel, origins: [toRefusedOrigin(loss), ...others.map(toRefusedOrigin)] };
    }

    /** All named in one report are told again at one time. */
    recordTold({ origins, ...channel }: ALNackRefusedChannel, nowMs: number): void {
        const againAtMs = nowMs + REPEAT_MS + this.random() * REPEAT_SPREAD_MS;
        for (const { peerId } of origins) {
            const key = toStreamKey({ originPeerId: peerId, channel });
            const loss = this.losses.get(key);
            if (loss !== undefined) {
                this.losses.set(key, { ...loss, againAtMs });
            }
        }
    }

    private deleteEndedLosses(nowMs: number): void {
        for (const [key, { newest }] of this.losses) {
            if (nowMs - newest.refusedAtMs <= LOSS_MS) {
                return;
            }
            this.losses.delete(key);
        }
    }
}

/** The refused copies themselves span the loss, so a burst that a stall let through at once is none. */
function isDue({ firstRefusedAtMs, refusedCopies, newest, againAtMs }: ALNoneKeptLoss, nowMs: number): boolean {
    return refusedCopies >= LOSS_REFUSED_COPIES && newest.refusedAtMs - firstRefusedAtMs >= LOSS_MS &&
        nowMs >= againAtMs;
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
