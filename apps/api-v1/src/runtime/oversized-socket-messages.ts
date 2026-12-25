import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { validateJsonMessageSize } from '@shared/api/json-message-validation.ts';
import { SlidingWindowLog } from '@shared/resilience/timing/sliding-window-log.ts';
import type { WSMessageReceive } from 'hono/ws';

const CLOSING_RUN: SlidingWindowLog.Config = { windowMs: 10_000, threshold: 10 };

/**
 * Counts one connection's messages over the envelope limit. Such a message is dropped unread, but a small compressed
 * frame has by then made the server unpack up to 1 MiB, so a client that keeps sending them loses its connection.
 * Rallar Web never sends one.
 */
export class OversizedSocketMessages {
    private readonly arrivals = new SlidingWindowLog(CLOSING_RUN);

    /** Whether this message is the one that closes the connection. */
    recordAt(message: WSMessageReceive, nowEpochMs: number): boolean {
        const { left: rejection } = validateJsonMessageSize(message, AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes);
        return rejection?.code === 'oversized' && this.arrivals.recordAt(nowEpochMs);
    }
}
