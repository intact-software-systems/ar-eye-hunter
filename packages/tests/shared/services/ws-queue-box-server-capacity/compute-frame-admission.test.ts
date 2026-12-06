import { describe, expect, it } from 'vitest';

import type { RateLimiter } from '@shared/resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerFrameAdmission,
    type WsQueueBoxServerFrame,
    type WsQueueBoxServerFrameCapacityReading
} from '@shared/services/ws-queue-box-server/capacity/compute-ws-queue-box-server-frame-admission.ts';
import {
    createWsQueueBoxServerRateLimiter,
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

const LIMITS = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection;
const T0 = 1_791_883_286_000;
const MIB = 1024 * 1024;
/** 200 frames a second refill one frame every 5 ms; 1 MiB a second refills 1,048.576 bytes every millisecond. */
const FRAME_REFILL_MS = 5;

/** The connection's buckets as the gate's owner holds them: the test spends on them, as the owner does. */
interface ConnectionBuckets extends WsQueueBoxServerFrameCapacityReading {
    readonly frameRate: RateLimiter;
    readonly frameBytes: RateLimiter;
}

interface ReadingCounters {
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
}

describe('the WS server connection gate', () => {
    it('admits a frame within every limit, measuring text in UTF-16 units and a binary frame by its byte length', () => {
        const reading = toReading();

        expect(computeAt({ frame: 'é'.repeat(10), reading }).right).toEqual({ frameBytes: 10 });
        expect(computeAt({ frame: new ArrayBuffer(24), reading }).right).toEqual({ frameBytes: 24 });
    });

    it('refuses a frame past the frame rate with the wait for its refill, which then admits it', () => {
        const reading = toReading();
        drain(reading.frameRate, 400, T0);

        expect(computeAt({ frame: '{}', reading }).left).toEqual({
            code: 'capacity',
            limit: 'frame-rate',
            message: `The frame-rate limit does not hold a cost of 1 now; it does in ${FRAME_REFILL_MS} ms.`
        });
        expect(computeAt({ frame: '{}', reading, nowEpochMs: T0 + FRAME_REFILL_MS - 1 }).left?.limit).toBe('frame-rate');
        expect(computeAt({ frame: '{}', reading, nowEpochMs: T0 + FRAME_REFILL_MS }).right).toEqual({ frameBytes: 2 });
    });

    it('refuses a frame past the byte rate, and one larger than the byte burst for good', () => {
        const reading = toReading();
        expect(reading.frameBytes.allowAt(T0, 2 * MIB - 100)).toBe(true);

        expect(computeAt({ frame: 'x'.repeat(100), reading }).right).toEqual({ frameBytes: 100 });
        const refillMs = Math.ceil((1_150 - 100) / (MIB / 1_000));
        expect(computeAt({ frame: 'x'.repeat(1_150), reading }).left).toEqual({
            code: 'capacity',
            limit: 'frame-bytes',
            message: `The frame-bytes limit does not hold a cost of 1150 now; it does in ${refillMs} ms.`
        });
        expect(computeAt({ frame: 'x'.repeat(2 * MIB + 1), reading: toReading() }).left).toEqual({
            code: 'capacity',
            limit: 'frame-bytes',
            message: `The frame-bytes limit does not hold a cost of ${2 * MIB + 1} now; ` +
                'it does never, since the cost exceeds its burst.'
        });
    });

    it('refuses the frame past the frames and the bytes in flight', () => {
        expect(computeAt({ frame: '{}', reading: toReading({ framesInFlight: 399, bytesInFlight: 0 }) }).right)
            .toEqual({ frameBytes: 2 });
        expect(computeAt({ frame: '{}', reading: toReading({ framesInFlight: 400, bytesInFlight: 0 }) }).left)
            .toMatchObject({ code: 'capacity', limit: 'frames-in-flight' });
        expect(computeAt({ frame: '{}', reading: toReading({ framesInFlight: 1, bytesInFlight: 4 * MIB - 2 }) }).right)
            .toEqual({ frameBytes: 2 });
        expect(computeAt({ frame: '{}', reading: toReading({ framesInFlight: 1, bytesInFlight: 4 * MIB - 1 }) }).left)
            .toMatchObject({ code: 'capacity', limit: 'bytes-in-flight' });
    });

    it('spends nothing of either bucket on a frame it refuses', () => {
        const reading = toReading({ framesInFlight: 400, bytesInFlight: 0 });

        for (let frame = 0; frame < 1_000; frame++) {
            expect(computeAt({ frame: 'x'.repeat(4_096), reading }).left?.limit).toBe('frames-in-flight');
        }

        expect(drain(reading.frameRate, 401, T0)).toBe(400);
        expect(reading.frameBytes.allowAt(T0, 2 * MIB)).toBe(true);
    });

    it('refills nothing on a clock that steps back behind the last spend', () => {
        const reading = toReading();
        drain(reading.frameRate, 400, T0 + 1_000);

        expect(computeAt({ frame: '{}', reading, nowEpochMs: T0 + 500 }).left?.message)
            .toBe(`The frame-rate limit does not hold a cost of 1 now; it does in ${500 + FRAME_REFILL_MS} ms.`);
    });
});

interface ComputeAtInput {
    readonly frame: WsQueueBoxServerFrame;
    readonly reading: ConnectionBuckets;
    readonly nowEpochMs?: number;
}

function computeAt(input: ComputeAtInput): ReturnType<typeof computeWsQueueBoxServerFrameAdmission> {
    return computeWsQueueBoxServerFrameAdmission({
        limits: LIMITS,
        frame: input.frame,
        reading: input.reading,
        nowEpochMs: input.nowEpochMs ?? T0
    });
}

function toReading(counters: ReadingCounters = { framesInFlight: 0, bytesInFlight: 0 }): ConnectionBuckets {
    return {
        frameRate: createWsQueueBoxServerRateLimiter(LIMITS.frameRate, T0),
        frameBytes: createWsQueueBoxServerRateLimiter(LIMITS.frameBytes, T0),
        ...counters
    };
}

/** Spends one token `count` times at `atMs`, as the gate's owner spends an admitted frame; answers how many it spent. */
function drain(bucket: RateLimiter, count: number, atMs: number): number {
    return Array.from({ length: count }, () => bucket.allowAt(atMs)).filter(Boolean).length;
}
