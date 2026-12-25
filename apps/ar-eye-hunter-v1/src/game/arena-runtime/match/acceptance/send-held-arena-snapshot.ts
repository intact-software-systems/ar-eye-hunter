import type { ArenaRallarGameMatchHandle } from '../../../rallar-game-match-adapter.ts';
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';

export interface HeldArenaSnapshotOwner {
    readonly input: Pick<ArenaMatchRuntimeInput, 'arenaSnapshotRef' | 'runBestEffortNetworkTask' | 'stateRecovery'>;
    readonly generation: number;
    readonly match: Pick<ArenaRallarGameMatchHandle, 'publishSnapshot'>;
}

/**
 * Nothing waits for this send, so the page judges the next message meanwhile (D1299). It carries the arena held as it
 * starts; of those that wait for a lane, the shared realtime send keeps the newest (`BrowserRealtimeWaitingSends`).
 */
export function sendHeldArenaSnapshot({ input, generation, match }: HeldArenaSnapshotOwner): void {
    const held = input.arenaSnapshotRef.current;
    if (held && !input.stateRecovery.holds()) {
        input.runBestEffortNetworkTask(() => match.publishSnapshot(held, { reliable: false }), generation);
    }
}
