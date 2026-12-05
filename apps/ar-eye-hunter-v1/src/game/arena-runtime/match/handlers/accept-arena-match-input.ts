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
import { toArenaDirectorPoseFrame, type ArenaAcceptedPose } from '../to-arena-director-pose-frame.ts';

export interface ArenaMatchInputOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    /** The latest pose this match accepted from each player, keyed by session; it lives as long as the match. */
    readonly acceptedPoses: Map<string, ArenaAcceptedPose>;
}

export async function acceptArenaMatchInput(
    owner: ArenaMatchInputOwner,
    envelope: RallarGameEnvelope<GameRealtimeMessage>
): Promise<void> {
    const { input, acceptedPoses } = owner;
    if (
        !input.isCurrentNetworkGeneration(owner.generation) ||
        !isCurrentArenaPlayerSession(envelope.senderId, input.nowMs())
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
            upsertPlayerPose(hydrateArenaSnapshot(previous), pose, nowEpochMs),
            previous.roomId ?? input.roomIdRef.current,
            nowEpochMs
        );
        input.arenaSnapshotRef.current = next;
        input.setArenaSnapshot(next);
    }

    const recorded = acceptedPoses.get(pose.sessionId);
    if (!recorded || recorded.pose.seq <= pose.seq) {
        acceptedPoses.set(pose.sessionId, { pose, acceptedAtEpochMs: nowEpochMs });
    }
    await input.arenaMatchRef.current?.publishLive(toArenaDirectorPoseFrame(acceptedPoses, nowEpochMs));
}
