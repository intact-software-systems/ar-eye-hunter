import type { Dispatch, RefObject, SetStateAction } from 'react';

import type { AuthSession } from '@shared/api/api-config.ts';

import type { ArenaSnapshot, ShotAccepted } from '@ar-eye-hunter/arena-contracts.ts';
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
    readonly nowMonotonicMs: () => number;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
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
    return false;
}

/** Shows other players' shots; a player's own shot is drawn as it is fired. */
export function acceptArenaRemoteShots(
    input: ArenaShotProjectionInput,
    shots: readonly ShotAccepted[],
    isCurrent: () => boolean
): void {
    const receivedAtEpochMs = input.nowMs();
    const currentSessionId = input.sessionRef.current?.sessionId;
    const received = shots
        .filter(({ shot }) => shot.sessionId !== currentSessionId)
        .map((accepted) => ({
            id: `${accepted.shot.sessionId}:${accepted.shot.seq}:${accepted.revision}`,
            accepted,
            receivedAtEpochMs
        }));
    if (received.length > 0) {
        input.setRemoteShots((previous) => isCurrent() ? [...previous.slice(-32), ...received] : previous);
    }
}

function acceptArenaDirectorPoseFrame(
    input: ArenaDirectorPeerMessageInput,
    frame: ArenaDirectorPoseFrame,
    isCurrent: () => boolean
): void {
    const nowEpochMs = input.nowMs();
    const nowMonotonicMs = input.nowMonotonicMs();
    const currentSessionId = input.sessionRef.current?.sessionId;
    const poses = frame.poses
        .filter((pose) => pose.sessionId !== currentSessionId && isCurrentArenaPlayerSession(pose.sessionId))
        .map((pose) => toValidatedPlayerPose(pose));
    if (poses.length === 0) {
        return;
    }
    input.setRemotePlayers((previous) =>
        isCurrent() ? toRemotePlayersWithNewerPoses(previous, poses, nowMonotonicMs) : previous
    );
    const previous = input.arenaSnapshotRef.current;
    if (!previous) {
        return;
    }
    const newer = poses.filter((pose) =>
        isNewerThanHeld(previous.players.find((player) => player.sessionId === pose.sessionId)?.seq, pose.seq)
    );
    if (newer.length === 0) {
        return;
    }
    input.setArenaSnapshot(toArenaSnapshot(
        newer.reduce((state, pose) => upsertPlayerPose(state, pose, nowEpochMs), hydrateArenaSnapshot(previous)),
        previous.roomId ?? input.roomIdRef.current,
        nowEpochMs
    ));
}
