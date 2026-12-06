import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import type { PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';

/** A whole player pose whose x position is its seq, so poses of one player differ by seq alone. */
export function createPlayerPoseFixture(sessionId: string, seq: number, sentAtEpochMs: number): PlayerPose {
    return {
        sessionId,
        username: sessionId,
        color: '#00ffaa',
        position: [seq, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: createInitialVitalsState(),
        score: 0,
        seq,
        sentAtEpochMs
    };
}
