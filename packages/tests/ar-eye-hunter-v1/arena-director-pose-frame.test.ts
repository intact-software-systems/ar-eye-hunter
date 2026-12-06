import { describe, expect, it } from 'vitest';

import type { PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    isReplacingAcceptedPose,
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

describe('which accepted pose the director keeps for its frames', () => {
    const recent: ArenaAcceptedPose = { pose: toPose('peer-a', 6), acceptedAtEpochMs: NOW_EPOCH_MS - 20 };

    it.each([
        { label: 'nothing is recorded yet', recorded: undefined, seq: 1, replaces: true },
        { label: 'the pose is newer', recorded: recent, seq: 7, replaces: true },
        { label: 'the pose repeats the recorded seq', recorded: recent, seq: 6, replaces: true },
        { label: 'an older pose arrives late', recorded: recent, seq: 5, replaces: false },
        {
            label: 'a lower seq arrives while the recorded pose is on the window edge',
            recorded: { pose: toPose('peer-a', 6_000), acceptedAtEpochMs: NOW_EPOCH_MS - 1_000 },
            seq: 1,
            replaces: false
        },
        {
            label: 'a restarted seq arrives after the recorded pose left the window',
            recorded: { pose: toPose('peer-a', 6_000), acceptedAtEpochMs: NOW_EPOCH_MS - 1_001 },
            seq: 1,
            replaces: true
        }
    ])('replaces the record when $label: $replaces', ({ recorded, seq, replaces }) => {
        expect(isReplacingAcceptedPose(recorded, toPose('peer-a', seq), NOW_EPOCH_MS)).toBe(replaces);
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
