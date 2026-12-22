import type { ArenaConnectionState, ArenaDisconnection } from './arena-connection-contracts.ts';

export function resolveArenaDisconnection(state: ArenaConnectionState): ArenaDisconnection | undefined {
    return state === 'replaced' || state === 'rejoin-failed' ? state : undefined;
}
