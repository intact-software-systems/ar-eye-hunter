import type { JsonMessageRejection } from '@shared/api/json-message-validation.ts';
import { SlidingWindowLog } from '@shared/resilience/timing/sliding-window-log.ts';

const CLOSING_RUN: SlidingWindowLog.Config = { windowMs: 10_000, threshold: 10 };

/**
 * Counts one connection's messages over the envelope limit. Such a message is dropped unread, but a small compressed
 * frame has by then made the server unpack up to 1 MiB, so a client that keeps sending them loses its connection.
 * Rallar Web never sends one.
 */
export class OversizedSocketMessages {
    private readonly arrivals = new SlidingWindowLog(CLOSING_RUN);

    /** Whether the message the socket server rejected, if it did, is the one that closes the connection. */
    recordAt(rejection: JsonMessageRejection | undefined, nowEpochMs: number): boolean {
        return rejection?.code === 'oversized' && this.arrivals.recordAt(nowEpochMs);
    }
}
