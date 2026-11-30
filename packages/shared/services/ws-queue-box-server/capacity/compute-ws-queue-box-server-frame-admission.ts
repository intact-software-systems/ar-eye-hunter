import { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerRateRefusal,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerConnectionCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';

/** A frame as the socket delivered it: the gate measures its raw size, whatever the socket parsed of it since. */
export type WsQueueBoxServerFrame = string | ArrayBufferLike;

/** The connection gate's state at an instant: its two buckets and the frames whose handling has not settled. */
export interface WsQueueBoxServerFrameCapacityReading {
    readonly frameRate: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly frameBytes: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
}

export interface WsQueueBoxServerFrameAdmissionInput {
    readonly limits: WsQueueBoxServerConnectionCapacityLimits;
    readonly frame: WsQueueBoxServerFrame;
    readonly reading: WsQueueBoxServerFrameCapacityReading;
    readonly nowEpochMs: number;
}

/** What the gate's owner spends and holds in flight for an admitted frame. */
export interface WsQueueBoxServerFrameAdmission {
    readonly frameBytes: number;
}

/**
 * The connection gate's decision on one frame, spending nothing: the frame rate, the frame bytes, then the frames and
 * bytes in flight. Its owner spends one frame token and the frame's bytes, and holds both in flight, only when admitted.
 */
export function computeWsQueueBoxServerFrameAdmission(
    input: WsQueueBoxServerFrameAdmissionInput
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerFrameAdmission> {
    const { limits, reading, nowEpochMs } = input;
    const frameBytes = toWsQueueBoxServerFrameBytes(input.frame);
    const refusal =
        computeWsQueueBoxServerRateRefusal({ limit: 'frame-rate', bucket: reading.frameRate, tokens: 1, nowEpochMs }) ??
            computeWsQueueBoxServerRateRefusal({
                limit: 'frame-bytes',
                bucket: reading.frameBytes,
                tokens: frameBytes,
                nowEpochMs
            }) ??
            computeInFlightRefusal(limits, reading, frameBytes);
    return refusal === undefined ? Either.ofRight({ frameBytes }) : Either.ofLeft(refusal);
}

/** A text frame's UTF-16 length, a lower bound of its bytes that costs no scan; a binary frame's byte length. */
function toWsQueueBoxServerFrameBytes(frame: WsQueueBoxServerFrame): number {
    return typeof frame === 'string' ? frame.length : frame.byteLength;
}

function computeInFlightRefusal(
    limits: WsQueueBoxServerConnectionCapacityLimits,
    reading: WsQueueBoxServerFrameCapacityReading,
    frameBytes: number
): WsQueueBoxServerCapacityRefusal | undefined {
    if (reading.framesInFlight + 1 > limits.framesInFlight) {
        return {
            code: 'capacity',
            limit: 'frames-in-flight',
            message: `The connection has ${reading.framesInFlight} frames in flight, its limit.`
        };
    }
    return reading.bytesInFlight + frameBytes > limits.bytesInFlight
        ? {
            code: 'capacity',
            limit: 'bytes-in-flight',
            message: `A frame of ${frameBytes} bytes passes the ${limits.bytesInFlight} bytes in flight, ` +
                `of which ${reading.bytesInFlight} are held.`
        }
        : undefined;
}
