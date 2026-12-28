import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import {
    hydrateArenaSnapshot,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../arena-contracts.ts';
import { isArenaPoseIntentFromSender } from '../../../rallar-game-match-adapter.ts';
import { isCurrentArenaPlayerSession } from '../../arena-participation.ts';
import { toValidatedPlayerPose } from '../../state/to-validated-player-pose.ts';
import type { ArenaHeldPlaces } from '../arena-held-places.ts';
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';
import {
    isReplacingAcceptedPose,
    toArenaDirectorPoseFrame,
    type ArenaAcceptedPose
} from '../to-arena-director-pose-frame.ts';
import { sendHeldArenaSnapshot } from './send-held-arena-snapshot.ts';

/** One answer reaches the whole room, so all players share it: no more often than the director's scheduled snapshots. */
const MISSED_ELIMINATION_ANSWER_MIN_INTERVAL_MS = 1_000;

export interface ArenaMatchInputOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    readonly acceptedPoses: Map<string, ArenaAcceptedPose>;
    readonly heldPlaces: ArenaHeldPlaces;
    /** When the director last answered a page that had not heard of an elimination. */
    readonly missedEliminationAnswer: { sentAtMonotonicMs?: number; };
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
    const nowMonotonicMs = input.nowMonotonicMs();
    if (!isReplacingAcceptedPose(acceptedPoses.get(envelope.senderId), message.pose, nowMonotonicMs)) {
        return;
    }
    const pose = toValidatedPlayerPose(message.pose);
    const previous = input.arenaSnapshotRef.current;
    if (previous) {
        const next = toArenaSnapshot(
            upsertPlayerPose(
                hydrateArenaSnapshot(previous),
                { ...pose, vitals: toVitalsWithHeldKills(previous, pose), recentTotals: message.recentTotals },
                nowEpochMs
            ),
            previous.roomId ?? input.roomIdRef.current,
            nowEpochMs
        );
        input.setArenaSnapshot(next);
        recordHeldPlace(owner, { held: next, pose, nowMonotonicMs });
    }

    if (isMissingElimination(previous, pose)) {
        answerMissedElimination(owner, nowMonotonicMs);
    }

    acceptedPoses.set(pose.sessionId, { pose, acceptedAtMonotonicMs: nowMonotonicMs });
    await input.arenaMatchRef.current?.publishLive(toArenaDirectorPoseFrame(acceptedPoses, nowMonotonicMs));
}

/** A pose from before the player's return is dropped, so only one the arena now holds is a place of the player. */
function recordHeldPlace(
    { input, heldPlaces }: ArenaMatchInputOwner,
    { held, pose, nowMonotonicMs }: Readonly<{ held: ArenaSnapshot; pose: PlayerPose; nowMonotonicMs: number; }>
): void {
    const player = held.players.find((candidate) => candidate.sessionId === pose.sessionId);
    if (player?.seq === pose.seq) {
        heldPlaces.record({
            player,
            players: held.players,
            directorEpoch: input.arenaMatchRef.current?.status().directorEpoch,
            nowMonotonicMs
        });
    }
}

/** The director counts the kills it accepts. A pose can be from before one, also the director's own from that frame. */
function toVitalsWithHeldKills(held: ArenaSnapshot, { sessionId, vitals }: PlayerPose): PlayerPose['vitals'] {
    const player = held.players.find((candidate) => candidate.sessionId === sessionId);
    return player && vitals ? { ...vitals, kills: player.vitals.kills } : vitals;
}

/** While a player's page is open it only counts eliminations up, so a lower count is from before it heard of one. */
function isMissingElimination(held: ArenaSnapshot | undefined, pose: PlayerPose): boolean {
    const player = held?.players.find((candidate) => candidate.sessionId === pose.sessionId);
    return player !== undefined && pose.vitals !== undefined && pose.vitals.deaths < player.vitals.deaths;
}

function answerMissedElimination(owner: ArenaMatchInputOwner, nowMonotonicMs: number): void {
    const { input, generation, missedEliminationAnswer } = owner;
    const { sentAtMonotonicMs } = missedEliminationAnswer;
    const match = input.arenaMatchRef.current;
    if (
        !match || (sentAtMonotonicMs !== undefined &&
            nowMonotonicMs - sentAtMonotonicMs < MISSED_ELIMINATION_ANSWER_MIN_INTERVAL_MS)
    ) {
        return;
    }
    if (sendHeldArenaSnapshot({ input, generation, match })) {
        missedEliminationAnswer.sentAtMonotonicMs = nowMonotonicMs;
    }
}

/** A position that came through other players' links: only the page that directs the room takes it. */
export async function acceptArenaRelayedPose(
    owner: ArenaMatchInputOwner,
    envelope: ArenaMatchInputEnvelope
): Promise<void> {
    const status = owner.input.arenaMatchRef.current?.status();
    if (!status?.directorIsFresh || status.directorPeerId !== rallar.session()?.sessionId) {
        return;
    }
    await acceptArenaMatchInput(owner, envelope);
}
