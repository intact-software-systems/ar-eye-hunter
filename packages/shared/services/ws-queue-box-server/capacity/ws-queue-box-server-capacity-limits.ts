import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { RateLimiter } from '../../../resilience/rate-limiter.ts';

/** A token bucket's figures: it holds `burst` and refills `perSecond`. */
export interface WsQueueBoxServerCapacityRate {
    readonly perSecond: number;
    readonly burst: number;
}

/**
 * What one socket may send, judged on each frame's raw size before anything parses it (README, "The sizes a frame
 * meets"). Two limits come first: Bun closes the connection past 1 MiB, and the socket
 * server silently drops a frame over `AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes`, of which the tenth within 10 seconds
 * makes API-v1 close the connection. The gate judges every other frame, including one the decoder would refuse.
 */
export interface WsQueueBoxServerConnectionCapacityLimits {
    readonly frameRate: WsQueueBoxServerCapacityRate;
    /** Also bounds, in a bucket of its own, the refused frames the server still reads; past it they are dropped unread. */
    readonly frameBytes: WsQueueBoxServerCapacityRate;
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
    /** How many refusal NACKs the server writes to one connection; a refusal past it is answered with none. */
    readonly refusalNackRate: WsQueueBoxServerCapacityRate;
}

/**
 * What one sender session may make the server hold, judged on a decoded message. Bytes are envelope UTF-8 bytes. A
 * send spends its stream's floor (`streamSendRate` and `streamSendBytes`) when the floor holds it, else the session's
 * shared `sendRate` and `sendBytes`; at most `streams` streams hold a floor at once. A send on an ordering track also
 * meets its track's rate, `trackSendRate`. Its default is the rate of the browser's own check
 * (`AL_ORDERED_TRACK_RATE_LIMITS`) with a larger burst: the browser charges a send at its offer and the server judges
 * it at its arrival, so the burst past the browser's absorbs `(burst - browser burst) / rate` of delay that bunches one
 * track's frames, 1 s at the defaults.
 */
export interface WsQueueBoxServerSenderCapacityLimits {
    readonly idCharacters: number;
    readonly dataHorizonMs: number;
    readonly signalHorizonMs: number;
    readonly sendRate: WsQueueBoxServerCapacityRate;
    readonly sendBytes: WsQueueBoxServerCapacityRate;
    readonly streamSendRate: WsQueueBoxServerCapacityRate;
    readonly streamSendBytes: WsQueueBoxServerCapacityRate;
    readonly streams: number;
    readonly trackSendRate: WsQueueBoxServerCapacityRate;
    readonly liveMessages: number;
    readonly liveBytes: number;
    readonly tracks: number;
}

/**
 * The limits are contract; their figures are configuration, and these defaults are the ruled ones, except the refusal NACK
 * budget's burst of 10, which no ruling names.
 */
export interface WsQueueBoxServerCapacityLimits {
    readonly connection: WsQueueBoxServerConnectionCapacityLimits;
    readonly sender: WsQueueBoxServerSenderCapacityLimits;
}

const KIB = 1024;
const MIB = 1024 * KIB;

export const WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS: WsQueueBoxServerCapacityLimits = Object.freeze({
    connection: Object.freeze({
        frameRate: Object.freeze({ perSecond: 200, burst: 400 }),
        frameBytes: Object.freeze({ perSecond: MIB, burst: 2 * MIB }),
        framesInFlight: 400,
        bytesInFlight: 4 * MIB,
        refusalNackRate: Object.freeze({ perSecond: 10, burst: 10 })
    }),
    sender: Object.freeze({
        idCharacters: 128,
        dataHorizonMs: 30 * 60_000 + 30_000,
        signalHorizonMs: 60_000,
        sendRate: Object.freeze({ perSecond: 20, burst: 40 }),
        sendBytes: Object.freeze({ perSecond: 256 * KIB, burst: 512 * KIB }),
        streamSendRate: Object.freeze({ perSecond: 2, burst: 4 }),
        streamSendBytes: Object.freeze({ perSecond: 16 * KIB, burst: 32 * KIB }),
        streams: 16,
        trackSendRate: Object.freeze({ perSecond: 2, burst: 4 }),
        liveMessages: 1_000,
        liveBytes: 4 * MIB,
        tracks: 256
    })
});

export type WsQueueBoxServerCapacityRateLimit =
    | 'frame-rate'
    | 'frame-bytes'
    | 'send-rate'
    | 'send-bytes'
    | 'track-rate';

export type WsQueueBoxServerCapacityCountLimit =
    | 'frames-in-flight'
    | 'bytes-in-flight'
    | 'live-messages'
    | 'live-bytes'
    | 'tracks';

/** The five keys a sender chooses and names that the id rule judges, each the stem of a row key the server keeps. */
export type WsQueueBoxServerCapacityKeyField =
    | 'message-id'
    | 'ordering-key'
    | 'semantic-key'
    | 'supersedence-key'
    | 'replaces-message-id';

/**
 * A capacity refusal is a value: the `code` and `message` its caller reads as an `ALMessageRejection`, and the `limit`
 * the counts record it under. Only its message states the figures.
 */
export interface WsQueueBoxServerCapacityRefusal {
    readonly code: 'capacity';
    readonly limit:
        | WsQueueBoxServerCapacityRateLimit
        | WsQueueBoxServerCapacityCountLimit
        | 'deadline-horizon'
        | 'id-length';
    readonly message: string;
}

/** One bucket of a gate, read at an instant for a cost; reading it spends nothing. */
export interface WsQueueBoxServerCapacityBucketReading {
    readonly limit: WsQueueBoxServerCapacityRateLimit;
    readonly bucket: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly tokens: number;
    readonly nowEpochMs: number;
}

/** A cost of `tokens` on the bucket of `limit`, and how long that bucket waits until it holds the cost. */
export interface WsQueueBoxServerCapacityWait {
    readonly limit: WsQueueBoxServerCapacityRateLimit;
    readonly tokens: number;
    readonly waitMs: number;
}

export type WsQueueBoxServerCapacityLimitsIssueCode =
    | 'not-a-positive-integer'
    | 'burst-below-rate'
    | 'refill-not-whole-milliseconds'
    | 'in-flight-below-frame-burst'
    | 'below-one-envelope'
    | 'stream-above-session';

export interface WsQueueBoxServerCapacityLimitsIssue {
    readonly code: WsQueueBoxServerCapacityLimitsIssueCode;
    /** The figure's path in the limits, such as `sender.sendRate`. */
    readonly figure: string;
    readonly message: string;
}

/** Every issue of the figures, in their order, each figure's independent issues together; the server refuses to start on any. */
export function validateWsQueueBoxServerCapacityLimits(
    limits: WsQueueBoxServerCapacityLimits
): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const { connection, sender } = limits;
    return [
        ...validateRate('connection.frameRate', connection.frameRate),
        ...validateByteRate('connection.frameBytes', connection.frameBytes),
        ...validateFramesInFlight(connection),
        ...validateByteFigure('connection.bytesInFlight', connection.bytesInFlight),
        ...validateRate('connection.refusalNackRate', connection.refusalNackRate),
        ...validateCount('sender.idCharacters', sender.idCharacters),
        ...validateCount('sender.dataHorizonMs', sender.dataHorizonMs),
        ...validateCount('sender.signalHorizonMs', sender.signalHorizonMs),
        ...validateRate('sender.sendRate', sender.sendRate),
        ...validateByteRate('sender.sendBytes', sender.sendBytes),
        ...validateStreamRate('sender.streamSendRate', sender.streamSendRate, sender.sendRate),
        ...validateStreamRate('sender.streamSendBytes', sender.streamSendBytes, sender.sendBytes),
        ...validateCount('sender.streams', sender.streams),
        ...validateRate('sender.trackSendRate', sender.trackSendRate),
        ...validateCount('sender.liveMessages', sender.liveMessages),
        ...validateByteFigure('sender.liveBytes', sender.liveBytes),
        ...validateCount('sender.tracks', sender.tracks)
    ];
}

/**
 * A new bucket for a figure: it holds `burst` and refills it over `burst / perSecond` seconds. The limiter refills
 * without drift only over a whole number of milliseconds, so `refill-not-whole-milliseconds` constrains what a
 * deployment may configure: a burst must be a multiple of `perSecond / gcd(perSecond, 1000)` (any burst at 20 a
 * second, multiples of 32 KiB at 256 KiB a second). The limits page states it.
 */
export function createWsQueueBoxServerRateLimiter(
    rate: WsQueueBoxServerCapacityRate,
    createdAtMs: number
): RateLimiter {
    return RateLimiter.initWithTs(toWsQueueBoxServerRefillWindowMs(rate), rate.burst, createdAtMs);
}

/** How long an empty bucket of a figure takes to refill its whole burst. */
export function toWsQueueBoxServerRefillWindowMs(rate: WsQueueBoxServerCapacityRate): number {
    return rate.burst * 1_000 / rate.perSecond;
}

/** The one horizon refusal, whether the gate's horizon for the message refuses it or the ledger's. */
export const WS_QUEUE_BOX_SERVER_HORIZON_REFUSAL: WsQueueBoxServerCapacityRefusal = Object.freeze({
    code: 'capacity',
    limit: 'deadline-horizon',
    message: 'The message names a deadline past the horizon the server keeps a message for.'
});

/** The refusal of a cost a bucket does not hold now, read without spending; `undefined` when it holds the cost. */
export function computeWsQueueBoxServerRateRefusal(
    reading: WsQueueBoxServerCapacityBucketReading
): WsQueueBoxServerCapacityRefusal | undefined {
    return toWsQueueBoxServerRateRefusal({
        limit: reading.limit,
        tokens: reading.tokens,
        waitMs: reading.bucket.computeWaitMsAt(reading.nowEpochMs, reading.tokens)
    });
}

/** The refusal of a cost that waits `waitMs` to be held; `undefined` when it waits nothing. */
export function toWsQueueBoxServerRateRefusal(
    wait: WsQueueBoxServerCapacityWait
): WsQueueBoxServerCapacityRefusal | undefined {
    if (wait.waitMs === 0) {
        return undefined;
    }
    const when = Number.isFinite(wait.waitMs) ? `in ${wait.waitMs} ms` : 'never, since the cost exceeds its burst';
    return {
        code: 'capacity',
        limit: wait.limit,
        message: `The ${wait.limit} limit does not hold a cost of ${wait.tokens} now; it does ${when}.`
    };
}

function validateCount(figure: string, value: number): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    return Number.isSafeInteger(value) && value > 0
        ? []
        : [{ code: 'not-a-positive-integer', figure, message: `${figure} must be a positive integer, not ${value}.` }];
}

function validateRate(
    figure: string,
    rate: WsQueueBoxServerCapacityRate
): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const figureIssues = [
        ...validateCount(`${figure}.perSecond`, rate.perSecond),
        ...validateCount(`${figure}.burst`, rate.burst)
    ];
    if (figureIssues.length > 0) {
        return figureIssues;
    }
    const belowRate: readonly WsQueueBoxServerCapacityLimitsIssue[] = rate.burst >= rate.perSecond ? [] : [{
        code: 'burst-below-rate',
        figure,
        message: `${figure} holds a burst of ${rate.burst}, below its rate of ${rate.perSecond} a second.`
    }];
    const notWholeMilliseconds: readonly WsQueueBoxServerCapacityLimitsIssue[] =
        (rate.burst * 1_000) % rate.perSecond === 0 ? [] : [{
            code: 'refill-not-whole-milliseconds',
            figure,
            message:
                `${figure} refills its burst of ${rate.burst} in no whole number of milliseconds at ${rate.perSecond} a second.`
        }];
    return [...belowRate, ...notWholeMilliseconds];
}

function validateByteRate(
    figure: string,
    rate: WsQueueBoxServerCapacityRate
): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const burstIsCount = validateCount(`${figure}.burst`, rate.burst).length === 0;
    return [...validateRate(figure, rate), ...(burstIsCount ? validateHoldsOneEnvelope(figure, rate.burst) : [])];
}

/**
 * A stream's floor is judged by the rate rule and held at or below the session's figure of its kind. It is not held to
 * one envelope: a send its floor cannot hold takes the session's buckets.
 */
function validateStreamRate(
    figure: string,
    rate: WsQueueBoxServerCapacityRate,
    sessionRate: WsQueueBoxServerCapacityRate
): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const rateIssues = validateRate(figure, rate);
    if (rateIssues.length > 0 || validateRate(figure, sessionRate).length > 0) {
        return rateIssues;
    }
    return rate.perSecond <= sessionRate.perSecond && rate.burst <= sessionRate.burst ? [] : [{
        code: 'stream-above-session',
        figure,
        message:
            `${figure} of ${rate.perSecond} a second with a burst of ${rate.burst} is above the session's ${sessionRate.perSecond} a second with a burst of ${sessionRate.burst}.`
    }];
}

function validateByteFigure(figure: string, bytes: number): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const countIssues = validateCount(figure, bytes);
    return countIssues.length > 0 ? countIssues : validateHoldsOneEnvelope(figure, bytes);
}

function validateHoldsOneEnvelope(figure: string, bytes: number): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const envelopeBytes = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
    return bytes >= envelopeBytes ? [] : [{
        code: 'below-one-envelope',
        figure,
        message: `${figure} of ${bytes} bytes cannot hold one envelope of ${envelopeBytes} bytes.`
    }];
}

/** Frames that arrive together are all in flight at once, so a count below the burst refuses what the bucket admitted. */
function validateFramesInFlight(
    connection: WsQueueBoxServerConnectionCapacityLimits
): readonly WsQueueBoxServerCapacityLimitsIssue[] {
    const countIssues = validateCount('connection.framesInFlight', connection.framesInFlight);
    const burst = connection.frameRate.burst;
    if (countIssues.length > 0 || !Number.isSafeInteger(burst) || connection.framesInFlight >= burst) {
        return countIssues;
    }
    return [{
        code: 'in-flight-below-frame-burst',
        figure: 'connection.framesInFlight',
        message: `connection.framesInFlight of ${connection.framesInFlight} is below the frame burst of ${burst}.`
    }];
}
