import { describe, expect, it } from 'vitest';

import {
    createWsQueueBoxServerRateLimiter,
    validateWsQueueBoxServerCapacityLimits,
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

const KIB = 1024;
const MIB = 1024 * KIB;
const T0 = 1_791_883_286_000;

describe('the WS server capacity limits', () => {
    // Ruling 3, the NACK ruling's 10 a second (its burst of 10 is D4, to be confirmed), the id ruling of 2026-11-28,
    // the stream figures ruled on 2026-12-08 (item 38, Q3) and the track rate of R1's ruling 4 (2026-11-29, "default 2
    // a second") with the server's headroom ruled on 2026-12-09 ("Server headroom (Recommended)", a burst of 4),
    // copied from the rulings, not from the constant.
    it('defaults to the ruled figures, which validate without an issue', () => {
        expect(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS).toEqual({
            connection: {
                frameRate: { perSecond: 200, burst: 400 },
                frameBytes: { perSecond: MIB, burst: 2 * MIB },
                framesInFlight: 400,
                bytesInFlight: 4 * MIB,
                refusalNackRate: { perSecond: 10, burst: 10 }
            },
            sender: {
                idCharacters: 128,
                dataHorizonMs: 30 * 60_000 + 30_000,
                signalHorizonMs: 60_000,
                sendRate: { perSecond: 20, burst: 40 },
                sendBytes: { perSecond: 256 * KIB, burst: 512 * KIB },
                streamSendRate: { perSecond: 2, burst: 4 },
                streamSendBytes: { perSecond: 16 * KIB, burst: 32 * KIB },
                streams: 16,
                trackSendRate: { perSecond: 2, burst: 4 },
                liveMessages: 1_000,
                liveBytes: 4 * MIB,
                tracks: 256
            }
        });
        expect(validateWsQueueBoxServerCapacityLimits(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS)).toEqual([]);
    });

    it('returns every issue at once, and throws for none', () => {
        const defaults = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const limits: WsQueueBoxServerCapacityLimits = {
            connection: {
                ...defaults.connection,
                frameRate: { perSecond: 200, burst: 100 },
                framesInFlight: 50,
                refusalNackRate: { perSecond: 10, burst: 0 }
            },
            sender: {
                ...defaults.sender,
                idCharacters: 0,
                signalHorizonMs: Number.NaN,
                sendRate: { perSecond: 3, burst: 40 },
                trackSendRate: { perSecond: 4, burst: 2 },
                liveBytes: 64 * KIB
            }
        };

        expect(validateWsQueueBoxServerCapacityLimits(limits).map(({ code, figure }) => ({ code, figure }))).toEqual([
            { code: 'burst-below-rate', figure: 'connection.frameRate' },
            { code: 'in-flight-below-frame-burst', figure: 'connection.framesInFlight' },
            { code: 'not-a-positive-integer', figure: 'connection.refusalNackRate.burst' },
            { code: 'not-a-positive-integer', figure: 'sender.idCharacters' },
            { code: 'not-a-positive-integer', figure: 'sender.signalHorizonMs' },
            { code: 'refill-not-whole-milliseconds', figure: 'sender.sendRate' },
            { code: 'burst-below-rate', figure: 'sender.trackSendRate' },
            { code: 'below-one-envelope', figure: 'sender.liveBytes' }
        ]);
    });

    it('refuses a byte figure that cannot hold one largest envelope, wherever it is', () => {
        const defaults = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const belowOneEnvelope = 128 * KIB - 1;
        const limits: WsQueueBoxServerCapacityLimits = {
            connection: {
                ...defaults.connection,
                frameBytes: { perSecond: belowOneEnvelope, burst: belowOneEnvelope },
                bytesInFlight: belowOneEnvelope
            },
            sender: { ...defaults.sender, sendBytes: { perSecond: belowOneEnvelope, burst: belowOneEnvelope } }
        };

        expect(validateWsQueueBoxServerCapacityLimits(limits).map(({ code, figure }) => ({ code, figure }))).toEqual([
            { code: 'below-one-envelope', figure: 'connection.frameBytes' },
            { code: 'below-one-envelope', figure: 'connection.bytesInFlight' },
            { code: 'below-one-envelope', figure: 'sender.sendBytes' }
        ]);
    });

    it('returns every independent issue of one figure together', () => {
        const defaults = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const limits: WsQueueBoxServerCapacityLimits = {
            connection: {
                ...defaults.connection,
                frameBytes: { perSecond: 7_000, burst: 3_000 },
                refusalNackRate: { perSecond: 7, burst: 3 }
            },
            sender: { ...defaults.sender, sendRate: { perSecond: 7, burst: 3 } }
        };

        expect(validateWsQueueBoxServerCapacityLimits(limits).map(({ code, figure }) => ({ code, figure }))).toEqual([
            { code: 'burst-below-rate', figure: 'connection.frameBytes' },
            { code: 'refill-not-whole-milliseconds', figure: 'connection.frameBytes' },
            { code: 'below-one-envelope', figure: 'connection.frameBytes' },
            { code: 'burst-below-rate', figure: 'connection.refusalNackRate' },
            { code: 'refill-not-whole-milliseconds', figure: 'connection.refusalNackRate' },
            { code: 'burst-below-rate', figure: 'sender.sendRate' },
            { code: 'refill-not-whole-milliseconds', figure: 'sender.sendRate' }
        ]);
    });

    it('refuses a stream figure above the session figure of its kind, and a count of streams that is no positive integer', () => {
        const defaults = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const limits: WsQueueBoxServerCapacityLimits = {
            ...defaults,
            sender: {
                ...defaults.sender,
                streamSendRate: { perSecond: 25, burst: 50 },
                streamSendBytes: { perSecond: 256 * KIB, burst: MIB },
                streams: 0
            }
        };

        expect(validateWsQueueBoxServerCapacityLimits(limits).map(({ code, figure }) => ({ code, figure }))).toEqual([
            { code: 'stream-above-session', figure: 'sender.streamSendRate' },
            { code: 'stream-above-session', figure: 'sender.streamSendBytes' },
            { code: 'not-a-positive-integer', figure: 'sender.streams' }
        ]);
    });

    it('judges a stream rate by the rate rule, and accepts a stream byte burst below one envelope', () => {
        const defaults = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const limits: WsQueueBoxServerCapacityLimits = {
            ...defaults,
            sender: {
                ...defaults.sender,
                streamSendRate: { perSecond: 3, burst: 2 },
                streamSendBytes: { perSecond: 1 * KIB, burst: 2 * KIB }
            }
        };

        expect(validateWsQueueBoxServerCapacityLimits(limits).map(({ code, figure }) => ({ code, figure }))).toEqual([
            { code: 'burst-below-rate', figure: 'sender.streamSendRate' },
            { code: 'refill-not-whole-milliseconds', figure: 'sender.streamSendRate' }
        ]);
    });

    it('gives a figure a bucket that holds its burst and refills at its rate', () => {
        const bucket = createWsQueueBoxServerRateLimiter({ perSecond: 200, burst: 400 }, T0);

        expect(Array.from({ length: 401 }, () => bucket.allowAt(T0)).filter(Boolean)).toHaveLength(400);
        expect(bucket.allowAt(T0 + 4)).toBe(false);
        expect(bucket.allowAt(T0 + 5)).toBe(true);
        expect(Array.from({ length: 201 }, () => bucket.allowAt(T0 + 1_005)).filter(Boolean)).toHaveLength(200);
    });
});
