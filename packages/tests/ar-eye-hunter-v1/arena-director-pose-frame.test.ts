import { describe, expect, it } from 'vitest';

import type { PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    toArenaDirectorPoseFrame,
    type ArenaAcceptedPose
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/to-arena-director-pose-frame.ts';

const NOW_EPOCH_MS = 50_000;

describe('the director pose frame', () => {
    it('holds every pose accepted in the last second, the director\'s own included, ordered by session', () => {
        const accepted = toAcceptedPoses([
            { pose: toPose('peer-c', 9), acceptedAtEpochMs: NOW_EPOCH_MS },
            { pose: toPose('director', 4), acceptedAtEpochMs: NOW_EPOCH_MS - 400 },
            { pose: toPose('peer-a', 7), acceptedAtEpochMs: NOW_EPOCH_MS - 1_000 }
        ]);

        expect(toArenaDirectorPoseFrame(accepted, NOW_EPOCH_MS)).toEqual({
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-pose-frame',
            poses: [toPose('director', 4), toPose('peer-a', 7), toPose('peer-c', 9)]
        });
    });

    it('leaves out a pose accepted more than a second ago', () => {
        const accepted = toAcceptedPoses([
            { pose: toPose('peer-a', 7), acceptedAtEpochMs: NOW_EPOCH_MS - 1_001 },
            { pose: toPose('peer-b', 3), acceptedAtEpochMs: NOW_EPOCH_MS - 20 }
        ]);

        expect(toArenaDirectorPoseFrame(accepted, NOW_EPOCH_MS).poses).toEqual([toPose('peer-b', 3)]);
    });
});

function toAcceptedPoses(entries: readonly ArenaAcceptedPose[]): ReadonlyMap<string, ArenaAcceptedPose> {
    return new Map(entries.map((entry) => [entry.pose.sessionId, entry]));
}

function toPose(sessionId: string, seq: number): PlayerPose {
    return {
        sessionId,
        username: sessionId,
        color: '#00ffaa',
        position: [seq, 1.72, 0],
        rotation: [0, 0, 0],
        score: 0,
        seq,
        sentAtEpochMs: NOW_EPOCH_MS - 50
    };
}
