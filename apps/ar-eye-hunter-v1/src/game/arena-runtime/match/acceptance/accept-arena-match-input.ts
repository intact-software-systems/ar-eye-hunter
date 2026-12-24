import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import {
    hydrateArenaSnapshot,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { type GameRealtimeMessage } from '../../../arena-contracts.ts';
import { isArenaPoseIntentFromSender } from '../../../rallar-game-match-adapter.ts';
import { isCurrentArenaPlayerSession } from '../../arena-participation.ts';
import { toValidatedPlayerPose } from '../../state/to-validated-player-pose.ts';
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';
import {
    isReplacingAcceptedPose,
    toArenaDirectorPoseFrame,
    type ArenaAcceptedPose
} from '../to-arena-director-pose-frame.ts';

export interface ArenaMatchInputOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    readonly acceptedPoses: Map<string, ArenaAcceptedPose>;
}

export type ArenaMatchInputEnvelope = Pick<RallarGameEnvelope<GameRealtimeMessage>, 'senderId' | 'roomRef' | 'payload'>;

export async function acceptArenaMatchInput(
    owner: ArenaMatchInputOwner,
    envelope: ArenaMatchInputEnvelope
): Promise<void> {
    const { input, acceptedPoses } = owner;
    if (
        !input.isCurrentNetworkGeneration(owner.generation) ||
        !isCurrentArenaPlayerSession(envelope.senderId)
    ) {
        return;
    }
    const roomRef = rallar.rooms.state().currentRoomRef;
    if (!roomRef || !isSameGroupRef(envelope.roomRef, roomRef)) {
        return;
    }
    const message = envelope.payload;
    if (!isArenaPoseIntentFromSender(message, envelope.senderId)) {
        return;
    }
    const nowEpochMs = input.nowMs();
    const pose = toValidatedPlayerPose(message.pose);
    const previous = input.arenaSnapshotRef.current;
    if (previous) {
        const next = toArenaSnapshot(
            upsertPlayerPose(
                hydrateArenaSnapshot(previous),
                { ...pose, recentTotals: message.recentTotals },
                nowEpochMs
            ),
            previous.roomId ?? input.roomIdRef.current,
            nowEpochMs
        );
        input.setArenaSnapshot(next);
    }

    const nowMonotonicMs = input.nowMonotonicMs();
    if (isReplacingAcceptedPose(acceptedPoses.get(pose.sessionId), pose, nowMonotonicMs)) {
        acceptedPoses.set(pose.sessionId, { pose, acceptedAtMonotonicMs: nowMonotonicMs });
    }
    await input.arenaMatchRef.current?.publishLive(toArenaDirectorPoseFrame(acceptedPoses, nowMonotonicMs));
}

/**
 * A position that came through other players' links. It may repeat one that also arrived directly, or arrive after a
 * newer one, and then it is dropped.
 */
export async function acceptArenaRelayedPose(
    owner: ArenaMatchInputOwner,
    envelope: ArenaMatchInputEnvelope
): Promise<void> {
    const status = owner.input.arenaMatchRef.current?.status();
    if (!status?.directorIsFresh || status.directorPeerId !== rallar.session()?.sessionId) {
        return;
    }
    const recorded = owner.acceptedPoses.get(envelope.senderId);
    if (
        !isArenaPoseIntentFromSender(envelope.payload, envelope.senderId) ||
        recorded?.pose.seq === envelope.payload.pose.seq ||
        !isReplacingAcceptedPose(recorded, envelope.payload.pose, owner.input.nowMonotonicMs())
    ) {
        return;
    }
    await acceptArenaMatchInput(owner, envelope);
}
