import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { validateJsonMessageSize } from '@shared/api/json-message-validation.ts';
import type { WSMessageReceive } from 'hono/ws';

const MESSAGES_TO_CLOSE = 10;
const WINDOW_MS = 10_000;

/**
 * Counts one connection's messages over the envelope limit. Such a message is dropped unread, but a small compressed
 * frame has by then made the server unpack up to 1 MiB, so a client that keeps sending them loses its connection.
 * Rallar Web never sends one.
 */
export class OversizedSocketMessages {
    private arrivedAtEpochMs: readonly number[] = [];

    /** Whether this message is the one that closes the connection. */
    recordAt(message: WSMessageReceive, nowEpochMs: number): boolean {
        if (validateJsonMessageSize(message, AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes).left?.code !== 'oversized') {
            return false;
        }
        const recent = this.arrivedAtEpochMs.filter((arrivedAt) => nowEpochMs - arrivedAt < WINDOW_MS);
        this.arrivedAtEpochMs = [...recent, nowEpochMs].slice(-MESSAGES_TO_CLOSE);
        return this.arrivedAtEpochMs.length === MESSAGES_TO_CLOSE;
    }
}
