import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import {
    RECONNECT_EXHAUSTED_REASON,
    SERVER_CLOCK_ENDED_REASON_PREFIX
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';

/**
 * Whether the page lost its connection and may return by itself. It may not after its own disconnect or a logout, nor
 * once another page of the session took the connection.
 */
export function isLostConnectionEnd({ kind, reason }: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>): boolean {
    return kind === 'disconnected' && reason !== undefined &&
        (reason === RECONNECT_EXHAUSTED_REASON || reason.startsWith(SERVER_CLOCK_ENDED_REASON_PREFIX));
}
