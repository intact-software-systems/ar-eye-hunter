import type { PlayerPose, RemotePlayer } from '../../arena-contracts.ts';

/**
 * Holds each pose whose seq is newer than the held one, seen now. A pose no newer is a copy the page already holds,
 * by another path or in a repeated frame, so it leaves `lastSeenMonotonicMs` alone.
 */
export function toRemotePlayersWithNewerPoses(
    remotePlayers: ReadonlyMap<string, RemotePlayer>,
    poses: readonly PlayerPose[],
    nowMonotonicMs: number
): ReadonlyMap<string, RemotePlayer> {
    const newer = poses.filter((pose) => isNewerThanHeld(remotePlayers.get(pose.sessionId)?.pose.seq, pose.seq));
    if (newer.length === 0) {
        return remotePlayers;
    }
    const next = new Map(remotePlayers);
    for (const pose of newer) {
        next.set(pose.sessionId, { pose, lastSeenMonotonicMs: nowMonotonicMs });
    }
    return next;
}

export function isNewerThanHeld(heldSeq: number | undefined, seq: number): boolean {
    return heldSeq === undefined || seq > heldSeq;
}
