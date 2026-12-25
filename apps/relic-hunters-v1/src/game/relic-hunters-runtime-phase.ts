import type { RelicDisconnectedPhase } from './runtime/relic-tab-return.ts';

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
