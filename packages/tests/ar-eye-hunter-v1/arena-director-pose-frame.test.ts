import { describe, expect, it } from 'vitest';

import {
    isReplacingAcceptedPose,
    toArenaDirectorPoseFrame,
    type ArenaAcceptedPose
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/to-arena-director-pose-frame.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const NOW_MONOTONIC_MS = 50_000;
const POSE_SENT_AT_EPOCH_MS = 1_800_000_000_000;

describe('the director pose frame', () => {
    it('holds every pose accepted in the last second, the director\'s own included, ordered by session', () => {
        const accepted = toAcceptedPoses([
            { pose: createPlayerPoseFixture('peer-c', 9, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS },
            { pose: createPlayerPoseFixture('director', 4, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 400 },
            { pose: createPlayerPoseFixture('peer-a', 7, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 1_000 }
        ]);

        expect(toArenaDirectorPoseFrame(accepted, NOW_MONOTONIC_MS)).toEqual({
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-pose-frame',
            poses: [
                createPlayerPoseFixture('director', 4, POSE_SENT_AT_EPOCH_MS),
                createPlayerPoseFixture('peer-a', 7, POSE_SENT_AT_EPOCH_MS),
                createPlayerPoseFixture('peer-c', 9, POSE_SENT_AT_EPOCH_MS)
            ]
        });
    });

    it('leaves out a pose accepted more than a second ago', () => {
        const accepted = toAcceptedPoses([
            { pose: createPlayerPoseFixture('peer-a', 7, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 1_001 },
            { pose: createPlayerPoseFixture('peer-b', 3, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 20 }
        ]);

        expect(toArenaDirectorPoseFrame(accepted, NOW_MONOTONIC_MS).poses).toEqual([createPlayerPoseFixture('peer-b', 3, POSE_SENT_AT_EPOCH_MS)]);
    });
});

describe('which accepted pose the director keeps for its frames', () => {
    const recent: ArenaAcceptedPose = { pose: createPlayerPoseFixture('peer-a', 6, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 20 };

    it.each([
        { label: 'nothing is recorded yet', recorded: undefined, seq: 1, replaces: true },
        { label: 'the pose is newer', recorded: recent, seq: 7, replaces: true },
        { label: 'the pose repeats the recorded seq', recorded: recent, seq: 6, replaces: false },
        { label: 'an older pose arrives late', recorded: recent, seq: 5, replaces: false },
        {
            label: 'a lower seq arrives while the recorded pose is on the window edge',
            recorded: { pose: createPlayerPoseFixture('peer-a', 6_000, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 1_000 },
            seq: 1,
            replaces: false
        },
        {
            label: 'a restarted seq arrives after the recorded pose left the window',
            recorded: { pose: createPlayerPoseFixture('peer-a', 6_000, POSE_SENT_AT_EPOCH_MS), acceptedAtMonotonicMs: NOW_MONOTONIC_MS - 1_001 },
            seq: 1,
            replaces: true
        }
    ])('replaces the record when $label: $replaces', ({ recorded, seq, replaces }) => {
        expect(isReplacingAcceptedPose(recorded, createPlayerPoseFixture('peer-a', seq, POSE_SENT_AT_EPOCH_MS), NOW_MONOTONIC_MS)).toBe(replaces);
    });
});

function toAcceptedPoses(entries: readonly ArenaAcceptedPose[]): ReadonlyMap<string, ArenaAcceptedPose> {
    return new Map(entries.map((entry) => [entry.pose.sessionId, entry]));
}
