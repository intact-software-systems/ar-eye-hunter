import { GAME_PROTOCOL } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaDirectorPoseFrame, PlayerPose } from '../../arena-contracts.ts';

export interface ArenaAcceptedPose {
    readonly pose: PlayerPose;
    readonly acceptedAtEpochMs: number;
}

const ARENA_POSE_FRAME_WINDOW_MS = 1_000;

export function toArenaDirectorPoseFrame(
    acceptedPoses: ReadonlyMap<string, ArenaAcceptedPose>,
    nowEpochMs: number
): ArenaDirectorPoseFrame {
    return {
        protocol: GAME_PROTOCOL,
        kind: 'director-pose-frame',
        poses: [...acceptedPoses.values()]
            .filter((accepted) => accepted.acceptedAtEpochMs >= nowEpochMs - ARENA_POSE_FRAME_WINDOW_MS)
            .map((accepted) => accepted.pose)
            .sort((left, right) => left.sessionId < right.sessionId ? -1 : 1)
    };
}
