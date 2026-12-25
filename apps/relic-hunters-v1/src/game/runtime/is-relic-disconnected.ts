import type { RelicHuntersRuntimePhase } from '../relic-hunters-runtime-phase.ts';

/** The platform ended the page's connection, and what is on screen is what the page last knew. */
export function isRelicDisconnected(phase: RelicHuntersRuntimePhase): boolean {
    return phase === 'rejoining' || phase === 'replaced' || phase === 'rejoin-failed';
}
