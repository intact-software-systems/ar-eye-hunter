import type { RelicDisconnectedPhase } from './relic-tab-return.ts';

export type RelicHuntersRuntimePhase =
    | RelicDisconnectedPhase
    | 'signed-out'
    | 'authenticating'
    | 'connecting'
    | 'connected'
    | 'joining-room'
    | 'ready'
    | 'degraded'
    | 'error';

/** The platform ended the page's connection, and what is on screen is what the page last knew. */
export function isRelicDisconnected(phase: RelicHuntersRuntimePhase): boolean {
    return phase === 'rejoining' || phase === 'replaced' || phase === 'rejoin-failed';
}
