import { GAME_PROTOCOL } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaDirectorPoseFrame, PlayerPose } from '../../arena-contracts.ts';

export interface ArenaAcceptedPose {
    readonly pose: PlayerPose;
    readonly acceptedAtMonotonicMs: number;
}

const ARENA_POSE_FRAME_WINDOW_MS = 1_000;

export function toArenaDirectorPoseFrame(
    acceptedPoses: ReadonlyMap<string, ArenaAcceptedPose>,
    nowMonotonicMs: number
): ArenaDirectorPoseFrame {
    return {
        protocol: GAME_PROTOCOL,
        kind: 'director-pose-frame',
        poses: [...acceptedPoses.values()]
            .filter((accepted) => isInArenaPoseFrameWindow(accepted, nowMonotonicMs))
            .map((accepted) => accepted.pose)
            .sort((left, right) => left.sessionId < right.sessionId ? -1 : 1)
    };
}

/**
 * Around the moment a direct link opens, a position can arrive twice: directly and through other players' links. Only
 * a higher seq replaces the record, so the second arrival, or a late older one, changes nothing.
 *
 * A lower seq replaces a record only once that record has left the frame window: a player's seq restarts at 0 with
 * each new scene (spectate and back, or a rejoin), and a record kept by seq alone would hold that player out of every
 * frame until the new seq passed the old one.
 */
export function isReplacingAcceptedPose(
    recorded: ArenaAcceptedPose | undefined,
    pose: PlayerPose,
    nowMonotonicMs: number
): boolean {
    return !recorded || recorded.pose.seq < pose.seq || !isInArenaPoseFrameWindow(recorded, nowMonotonicMs);
}

function isInArenaPoseFrameWindow(accepted: ArenaAcceptedPose, nowMonotonicMs: number): boolean {
    return accepted.acceptedAtMonotonicMs >= nowMonotonicMs - ARENA_POSE_FRAME_WINDOW_MS;
}
