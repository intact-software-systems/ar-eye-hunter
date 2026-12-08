import { readALTargetGroupRef, toALGroupTargetKey, type ALMessage } from '../../../../al-contracts/al-contract.ts';
import { LatestRepository } from '../../../../cache/LatestRepository.ts';
import { retainNewest } from '../../../../cache/retain-newest.ts';
import { Either } from '../../../../resilience/Either.ts';
import { RateLimiter } from '../../../../resilience/rate-limiter.ts';

export type ALOrderedTrackRateLimit = 'ordered-track-rate';

export interface ALOrderedTrackRateLimits {
    readonly sendsPerSecond: number;
    readonly burst: number;
}

/** Frozen: every session's ledger shares it, and each usage report returns it to the facade's readers. */
export const AL_ORDERED_TRACK_RATE_LIMITS: ALOrderedTrackRateLimits = Object.freeze({ sendsPerSecond: 2, burst: 2 });

interface ALOrderedTrackRateTrack {
    readonly bucket: RateLimiter;
    /** Oldest first. */
    readonly chargedMsgIds: readonly string[];
}

/**
 * The track a session's own send that names an ordering key is charged to: its sender, the room it names (none for a
 * world broadcast) and its key; `undefined` for a send that names no key.
 */
export function toALOrderedTrackRateTrackId(msg: ALMessage): string | undefined {
    const orderingKey = msg.ordering?.orderingKey;
    if (orderingKey === undefined) {
        return undefined;
    }
    const groupRef = readALTargetGroupRef(msg);
    return JSON.stringify([msg.id.senderId, groupRef === undefined ? null : toALGroupTargetKey(groupRef), orderingKey]);
}

export namespace ALOrderedTrackRate {
    export interface Charge {
        readonly msgId: string;
        readonly trackKey: string;
        readonly nowMs: number;
    }

    export interface Refusal {
        readonly limit: ALOrderedTrackRateLimit;
        readonly limits: ALOrderedTrackRateLimits;
        /** How long until the track holds its next token. */
        readonly waitMs: number;
    }

    /** `already-charged`: the track charged this msgId before, so this admission spent nothing. */
    export type Charged = 'spent' | 'already-charged';
}

/**
 * One session's token bucket per hop-ordered track, shared by its carriers' outbounds, in memory. A track is held from
 * its first spend until its bucket has refilled, and then dropped, so the ledger holds only the tracks that spent
 * within the last `burst / sendsPerSecond` seconds; a dropped track starts full again.
 *
 * Each held track remembers the newest `2 × burst` msgIds it charged and forgets them with its bucket. That count
 * covers every charge a track can take within one refill window (`burst` at once, then `sendsPerSecond` a second for
 * `burst / sendsPerSecond` seconds), the time within which a repeat first admission of one msgId (the WS leg after an
 * RTC leg refused at admission) follows its first. A repeat after its track was dropped meets a full bucket.
 */
export class ALOrderedTrackRate {
    /** The figures every track's bucket is filled to; a session's usage report reads them here. */
    readonly limits: ALOrderedTrackRateLimits;
    private readonly tracks = new LatestRepository<string, ALOrderedTrackRateTrack>({ evictsPerWindow: 0 });

    /** First admissions still running, including their admission-time fallback after a bucket has refilled. */
    readonly #offeredTracksByMsgId = new Map<string, string>();

    constructor(limits: ALOrderedTrackRateLimits) {
        assertALOrderedTrackRateLimits(limits);
        this.limits = limits;
    }

    /** Reserve a token until the sender's carrier admission and any immediate fallback finish. */
    beginOffer(input: ALOrderedTrackRate.Charge): ALOrderedTrackRate.Refusal | undefined {
        const refusal = this.charge(input).left;
        if (refusal === undefined) {
            this.#offeredTracksByMsgId.set(input.msgId, input.trackKey);
        }
        return refusal;
    }

    endOffer(msgId: string): void {
        this.#offeredTracksByMsgId.delete(msgId);
    }

    charge(input: ALOrderedTrackRate.Charge): Either<ALOrderedTrackRate.Refusal, ALOrderedTrackRate.Charged> {
        if (this.#offeredTracksByMsgId.get(input.msgId) === input.trackKey) {
            return Either.ofRight('already-charged');
        }
        this.tracks.deleteExpiredAt(input.nowMs);
        const track = this.tracks.readAt(input.trackKey, input.nowMs) ?? this.createTrack(input.nowMs);
        if (track.chargedMsgIds.includes(input.msgId)) {
            return Either.ofRight('already-charged');
        }
        if (!track.bucket.allowAt(input.nowMs)) {
            return Either.ofLeft({
                limit: 'ordered-track-rate',
                limits: this.limits,
                waitMs: track.bucket.computeWaitMsAt(input.nowMs, 1)
            });
        }
        this.tracks.acceptAt({
            key: input.trackKey,
            value: {
                bucket: track.bucket,
                chargedMsgIds: retainNewest([...track.chargedMsgIds, input.msgId], 2 * this.limits.burst).retained
            },
            nowEpochMs: input.nowMs,
            expireAtEpochMs: input.nowMs + track.bucket.computeWaitMsAt(input.nowMs, this.limits.burst)
        });
        return Either.ofRight('spent');
    }

    private createTrack(nowMs: number): ALOrderedTrackRateTrack {
        const refillWindowMs = this.limits.burst * 1_000 / this.limits.sendsPerSecond;
        return { bucket: RateLimiter.initWithTs(refillWindowMs, this.limits.burst, nowMs), chargedMsgIds: [] };
    }
}

/**
 * A seam passes the default or figures `decodeALOrderedTrackRateLimits` accepted, so one that is not a positive integer
 * is a wiring error, and it fails here rather than at a track's first charge.
 */
function assertALOrderedTrackRateLimits(limits: ALOrderedTrackRateLimits): void {
    if (!isPositiveSafeInteger(limits.sendsPerSecond) || !isPositiveSafeInteger(limits.burst)) {
        throw new TypeError(
            `The ordered track rate requires positive integer figures, not ${limits.sendsPerSecond} a second with a burst of ${limits.burst}`
        );
    }
}

function isPositiveSafeInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 1;
}
