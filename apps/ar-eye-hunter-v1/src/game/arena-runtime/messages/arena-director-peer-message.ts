import type { Dispatch, RefObject, SetStateAction } from 'react';

import type { AuthSession } from '@shared/api/api-config.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { hydrateArenaSnapshot, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import type {
    ArenaDirectorPoseFrame,
    GameRealtimeMessage,
    RemotePlayer,
    RemoteShot
} from '../../arena-contracts.ts';
import { isCurrentArenaPlayerSession } from '../arena-participation.ts';
import { isNewerThanHeld, toRemotePlayersWithNewerPoses } from '../state/to-remote-players-with-newer-poses.ts';
import { toValidatedPlayerPose } from '../state/to-validated-player-pose.ts';

interface ArenaShotProjectionInput {
    readonly nowMs: () => number;
    readonly sessionRef: RefObject<AuthSession | undefined>;
    readonly setRemoteShots: Dispatch<SetStateAction<readonly RemoteShot[]>>;
}

export interface ArenaDirectorPeerMessageInput extends ArenaShotProjectionInput {
    readonly arenaSnapshotRef: RefObject<ArenaSnapshot | undefined>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setArenaSnapshot: Dispatch<SetStateAction<ArenaSnapshot | undefined>>;
    readonly setRemotePlayers: Dispatch<SetStateAction<ReadonlyMap<string, RemotePlayer>>>;
}

export function acceptArenaDirectorPeerMessage(
    input: ArenaDirectorPeerMessageInput,
    message: GameRealtimeMessage,
    isCurrent: () => boolean
): boolean {
    if (!isCurrent()) {
        return false;
    }
    if (message.kind === 'director-pose-frame') {
        acceptArenaDirectorPoseFrame(input, message, isCurrent);
        return true;
    }
    return acceptArenaDirectorShot(input, message, isCurrent);
}

export function acceptArenaDirectorShot(
    input: ArenaShotProjectionInput,
    message: GameRealtimeMessage,
    isCurrent: () => boolean
): boolean {
    const nowEpochMs = input.nowMs();
    const currentSessionId = input.sessionRef.current?.sessionId;
    if (message.kind === 'director-shot-event') {
        const shot = message.shot;
        if (shot.sessionId !== currentSessionId) {
            input.setRemoteShots((previous) =>
                !isCurrent() ? previous : [
                    ...previous.slice(-24),
                    {
                        id: `${shot.sessionId}:${shot.seq}`,
                        shot,
                        receivedAtEpochMs: nowEpochMs
                    }
                ]
            );
        }
        return true;
    }
    if (message.kind === 'director-shot-accepted') {
        const accepted = message.accepted;
        if (accepted.shot.sessionId !== currentSessionId) {
            input.setRemoteShots((previous) =>
                !isCurrent() ? previous : [
                    ...previous.slice(-32),
                    {
                        id: `${accepted.shot.sessionId}:${accepted.shot.seq}:${accepted.revision}`,
                        shot: accepted.shot,
                        accepted,
                        receivedAtEpochMs: nowEpochMs
                    }
                ]
            );
        }
        return true;
    }
    return false;
}

/** Applies each other current player's pose that is newer than the one this page holds. */
function acceptArenaDirectorPoseFrame(
    input: ArenaDirectorPeerMessageInput,
    frame: ArenaDirectorPoseFrame,
    isCurrent: () => boolean
): void {
    const nowEpochMs = input.nowMs();
    const currentSessionId = input.sessionRef.current?.sessionId;
    const poses = frame.poses
        .filter((pose) =>
            pose.sessionId !== currentSessionId && isCurrentArenaPlayerSession(pose.sessionId, nowEpochMs)
        )
        .map((pose) => toValidatedPlayerPose(pose));
    if (poses.length === 0) {
        return;
    }
    input.setRemotePlayers((previous) =>
        isCurrent() ? toRemotePlayersWithNewerPoses(previous, poses, nowEpochMs) : previous
    );
    input.setArenaSnapshot((previous) => {
        if (!isCurrent() || !previous) {
            return previous;
        }
        const newer = poses.filter((pose) =>
            isNewerThanHeld(previous.players.find((player) => player.sessionId === pose.sessionId)?.seq, pose.seq)
        );
        if (newer.length === 0) {
            return previous;
        }
        const next = toArenaSnapshot(
            newer.reduce((state, pose) => upsertPlayerPose(state, pose, nowEpochMs), hydrateArenaSnapshot(previous)),
            previous.roomId ?? input.roomIdRef.current,
            nowEpochMs
        );
        input.arenaSnapshotRef.current = next;
        return next;
    });
}
