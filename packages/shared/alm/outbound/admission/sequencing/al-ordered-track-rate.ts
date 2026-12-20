import { readALTargetGroupRef, toALGroupTargetKey, type ALMessage } from '../../../../al-contracts/al-contract.ts';
import { toALSequenceTrackKey } from '../../../../al-contracts/al-runtime.ts';
import { LatestRepository } from '../../../../cache/LatestRepository.ts';
import { retainNewest } from '../../../../cache/retain-newest.ts';
import { Either } from '../../../../resilience/Either.ts';
import { RateLimiter } from '../../../../resilience/rate-limiter.ts';
import { isALOutboundSequencedRoomSend } from './to-al-outbound-minting-plan.ts';

export type ALOrderedTrackRateLimit = 'ordered-track-rate' | 'room-tracks';

export interface ALOrderedTrackRateLimits {
    readonly sendsPerSecond: number;
    readonly burst: number;
    /** The most room tracks the page holds at once; the WS server's sender gate counts the same figure (`tracks`). */
    readonly roomTracks: number;
}

/** The figures the ledger judges by, and the room tracks it holds at the reading. */
export interface ALOrderedTrackRateReport extends ALOrderedTrackRateLimits {
    readonly roomTracksHeld: number;
}

/** Frozen: every session's ledger shares it, and each usage report returns it to the facade's readers. */
export const AL_ORDERED_TRACK_RATE_LIMITS: ALOrderedTrackRateLimits = Object.freeze({
    sendsPerSecond: 2,
    burst: 2,
    roomTracks: 256
});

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

/**
 * What a session's own send that names an ordering key charges: its rate track and, for a room send whose sender's
 * outbound owns the sequence, the room track it holds; `undefined` for a send that names no key. Both first-charge
 * points (the facade's offer and a carrier's first admission) derive it here, so they judge one send alike.
 */
export function toALOrderedTrackRateCharge(msg: ALMessage, nowMs: number): ALOrderedTrackRate.Charge | undefined {
    const trackKey = toALOrderedTrackRateTrackId(msg);
    if (trackKey === undefined) {
        return undefined;
    }
    const sequenceTrackKey = toALSequenceTrackKey(msg);
    const roomTrack = isALOutboundSequencedRoomSend(msg) && sequenceTrackKey !== undefined
        ? { trackKey: sequenceTrackKey, expiresAtMs: msg.constraints?.expiresAtMs }
        : undefined;
    return { msgId: msg.id.msgId, trackKey, nowMs, roomTrack };
}

export namespace ALOrderedTrackRate {
    export interface Input {
        readonly limits: ALOrderedTrackRateLimits;
        /** How long a room track stays held after its last send: the hold of its sender's head rows. */
        readonly roomTrackHoldMs: number;
        /**
         * The room tracks the page holds, by sequence track, until each one's hold ends. The page owns it, so it
         * outlives this ledger: each connect's ledger judges and holds in the one set.
         */
        readonly heldRoomTracks: LatestRepository<string, true>;
    }

    /** The sequence track (`toALSequenceTrackKey`) a room send holds, and the send's deadline, if it names one. */
    export interface RoomTrack {
        readonly trackKey: string;
        readonly expiresAtMs: number | undefined;
    }

    export interface Charge {
        readonly msgId: string;
        /** The rate track (`toALOrderedTrackRateTrackId`). */
        readonly trackKey: string;
        readonly nowMs: number;
        /** Undefined for a send no room track counts: a world broadcast. */
        readonly roomTrack: RoomTrack | undefined;
    }

    export interface RateRefusal {
        readonly limit: 'ordered-track-rate';
        readonly limits: ALOrderedTrackRateLimits;
        /** How long until the track holds its next token. */
        readonly waitMs: number;
    }

    export interface RoomTracksRefusal {
        readonly limit: 'room-tracks';
        readonly limits: ALOrderedTrackRateLimits;
        /** The room tracks the page held when it refused one more. */
        readonly heldTracks: number;
    }

    export type Refusal = RateRefusal | RoomTracksRefusal;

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
 *
 * Beside the rate, the page holds at most `roomTracks` room tracks: a room send's spend holds its track until
 * `roomTrackHoldMs` after it, or the send's deadline if later. A send that would open one more is refused before the
 * rate is judged; a send the rate refuses takes no hold. A repeat of a charged msgId is judged by neither. The held
 * tracks are the page's (`heldRoomTracks`), so a reconnect keeps them; the buckets are this connect's.
 */
export class ALOrderedTrackRate {
    readonly #limits: ALOrderedTrackRateLimits;
    readonly #roomTrackHoldMs: number;
    private readonly tracks = new LatestRepository<string, ALOrderedTrackRateTrack>({ evictsPerWindow: 0 });
    readonly #heldRoomTracks: LatestRepository<string, true>;

    /** First admissions still running, including their admission-time fallback after a bucket has refilled. */
    readonly #offeredTracksByMsgId = new Map<string, string>();

    constructor(input: ALOrderedTrackRate.Input) {
        assertALOrderedTrackRateInput(input);
        this.#limits = input.limits;
        this.#roomTrackHoldMs = input.roomTrackHoldMs;
        this.#heldRoomTracks = input.heldRoomTracks;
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
        const roomTracksRefusal = this.readRoomTracksRefusal(input);
        if (roomTracksRefusal !== undefined) {
            return Either.ofLeft(roomTracksRefusal);
        }
        if (!track.bucket.allowAt(input.nowMs)) {
            return Either.ofLeft({
                limit: 'ordered-track-rate',
                limits: this.#limits,
                waitMs: track.bucket.computeWaitMsAt(input.nowMs, 1)
            });
        }
        this.holdRoomTrack(input);
        this.tracks.acceptAt({
            key: input.trackKey,
            value: {
                bucket: track.bucket,
                chargedMsgIds: retainNewest([...track.chargedMsgIds, input.msgId], 2 * this.#limits.burst).retained
            },
            nowEpochMs: input.nowMs,
            expireAtEpochMs: input.nowMs + track.bucket.computeWaitMsAt(input.nowMs, this.#limits.burst)
        });
        return Either.ofRight('spent');
    }

    readReport(nowMs: number): ALOrderedTrackRateReport {
        this.#heldRoomTracks.deleteExpiredAt(nowMs);
        return { ...this.#limits, roomTracksHeld: this.#heldRoomTracks.size() };
    }

    /** A held room track always passes; any other refuses once the page holds `roomTracks`. */
    private readRoomTracksRefusal(input: ALOrderedTrackRate.Charge): ALOrderedTrackRate.RoomTracksRefusal | undefined {
        if (input.roomTrack === undefined) {
            return undefined;
        }
        this.#heldRoomTracks.deleteExpiredAt(input.nowMs);
        const heldTracks = this.#heldRoomTracks.size();
        if (this.#heldRoomTracks.has(input.roomTrack.trackKey) || heldTracks < this.#limits.roomTracks) {
            return undefined;
        }
        return { limit: 'room-tracks', limits: this.#limits, heldTracks };
    }

    private holdRoomTrack(input: ALOrderedTrackRate.Charge): void {
        const { roomTrack } = input;
        if (roomTrack === undefined) {
            return;
        }
        this.#heldRoomTracks.acceptAt({
            key: roomTrack.trackKey,
            value: true,
            nowEpochMs: input.nowMs,
            expireAtEpochMs: Math.max(input.nowMs + this.#roomTrackHoldMs, roomTrack.expiresAtMs ?? 0)
        });
    }

    private createTrack(nowMs: number): ALOrderedTrackRateTrack {
        const refillWindowMs = this.#limits.burst * 1_000 / this.#limits.sendsPerSecond;
        return { bucket: RateLimiter.initWithTs(refillWindowMs, this.#limits.burst, nowMs), chargedMsgIds: [] };
    }
}

/**
 * A seam passes the default or figures `decodeALOrderedTrackRateLimits` accepted, and a hold computed from normalized
 * retention, so a figure outside those is a wiring error, and it fails here rather than at a track's first charge.
 */
function assertALOrderedTrackRateInput(input: ALOrderedTrackRate.Input): void {
    const { limits, roomTrackHoldMs } = input;
    if (![limits.sendsPerSecond, limits.burst, limits.roomTracks].every(isPositiveSafeInteger)) {
        throw new TypeError(
            `The ordered track rate requires positive integer figures, not ${limits.sendsPerSecond} a second with a burst of ${limits.burst} and ${limits.roomTracks} room tracks`
        );
    }
    // A hold of 0 is accepted, and then the bound refuses nothing: a track's rows live no longer than its hold either.
    if (!Number.isFinite(roomTrackHoldMs) || roomTrackHoldMs < 0) {
        throw new TypeError(
            `The ordered track rate requires a finite room track hold of 0 ms or more, not ${roomTrackHoldMs}`
        );
    }
}

function isPositiveSafeInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 1;
}
