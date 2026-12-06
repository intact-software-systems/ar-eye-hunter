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
            .filter((accepted) => isInArenaPoseFrameWindow(accepted, nowEpochMs))
            .map((accepted) => accepted.pose)
            .sort((left, right) => left.sessionId < right.sessionId ? -1 : 1)
    };
}

/**
 * A lower seq replaces a record only once that record has left the frame window: a player's seq restarts at 0 with
 * each new scene (spectate and back, or a rejoin), and a record kept by seq alone would hold that player out of every
 * frame until the new seq passed the old one.
 */
export function isReplacingAcceptedPose(
    recorded: ArenaAcceptedPose | undefined,
    pose: PlayerPose,
    nowEpochMs: number
): boolean {
    return !recorded || recorded.pose.seq <= pose.seq || !isInArenaPoseFrameWindow(recorded, nowEpochMs);
}

function isInArenaPoseFrameWindow(accepted: ArenaAcceptedPose, nowEpochMs: number): boolean {
    return accepted.acceptedAtEpochMs >= nowEpochMs - ARENA_POSE_FRAME_WINDOW_MS;
}
