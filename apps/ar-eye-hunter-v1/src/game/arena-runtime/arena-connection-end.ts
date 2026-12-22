import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import type { ArenaConnectionEnd, ArenaConnectionState } from './arena-connection-contracts.ts';

const SERVER_CLOCK_ENDED_REASON = 'server-clock-ended:';

/**
 * The end a socket event reports, which only a new connect repairs; undefined for a drop the platform repairs itself
 * and for the app's own disconnect.
 */
export function toArenaConnectionEnd(
    event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>
): ArenaConnectionEnd | undefined {
    if (event.kind !== 'disconnected') {
        return undefined;
    }
    if (event.reason === CONNECTION_REPLACED_CLOSE.reason) {
        return 'replaced';
    }
    return event.reason?.startsWith(SERVER_CLOCK_ENDED_REASON) ? 'lost' : undefined;
}

export function resolveArenaConnectionEnd(state: ArenaConnectionState): ArenaConnectionEnd | undefined {
    return state === 'replaced' || state === 'lost' ? state : undefined;
}
