import { isArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import {
    GAME_PROTOCOL,
    type MatchStartIntent,
    type PickupIntent,
    type PlayerHitIntent
} from '@ar-eye-hunter/arena-contracts.ts';
import {
    hydrateArenaSnapshot,
    resolvePickupIntent,
    resolvePlayerHitIntent,
    toArenaSnapshot
} from '@ar-eye-hunter/simulation.ts';
import { type GameRealtimeMessage } from '../../../arena-contracts.ts';
import {
    isArenaAcceptedShotFromSender,
    isArenaMatchStartIntentFromSender,
    isArenaPickupIntentFromSender,
    isArenaPlayerHitIntentFromSender,
    isArenaShotIntentFromSender,
    type ArenaRallarGameMatchHandle
} from '../../../rallar-game-match-adapter.ts';
import { isCurrentArenaPlayerSession } from '../../arena-participation.ts';
import { toArenaRematchRefusedMessage } from '../../state/use-arena-state-acceptance.ts';
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';

interface ArenaIntentOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    readonly roomId: string;
    readonly match: ArenaRallarGameMatchHandle;
}

/** The refusal a player's rematch controls show while the room's new director recovers its arena; the player confirms again. */
const RECOVERING_REMATCH_REFUSAL = 'The room\'s new director is gathering the match. Confirm again in a moment.';

export async function acceptArenaMatchIntent(
    input: ArenaMatchRuntimeInput,
    generation: number,
    envelope: RallarGameEnvelope<GameRealtimeMessage>
): Promise<void> {
    if (
        !input.isCurrentNetworkGeneration(generation) || !isCurrentArenaPlayerSession(envelope.senderId, input.nowMs())
    ) {
        return;
    }
    const match = input.arenaMatchRef.current;
    const roomId = input.roomIdRef.current;
    const roomRef = rallar.rooms.state().currentRoomRef;
    if (!match || !roomId || !roomRef || !isSameGroupRef(envelope.roomRef, roomRef)) {
        return;
    }
    const message = envelope.payload;
    if (message.protocol === GAME_PROTOCOL && message.kind === 'player-hand-over-answer') {
        if (message.sessionId === envelope.senderId) {
            input.offerAnswers.record(message);
        }
        return;
    }
    if (isArenaShotIntentFromSender(message, envelope.senderId)) {
        await match.publishEvent({
            protocol: GAME_PROTOCOL,
            kind: 'director-shot-event',
            shot: message.shot
        });
        return;
    }
    if (isArenaAcceptedShotFromSender(message, envelope.senderId)) {
        await match.publishEvent(message);
        return;
    }
    await acceptArenaStateIntent({ input, generation, roomId, match }, envelope);
}

/**
 * The intents that move the room's arena on: a rematch command, a player hit, a pickup and the director's match start.
 * A new director that holds its arena back while it asks its players for theirs (`ArenaDirectorStateRecovery`)
 * refuses them, since an arena it moved on could then win over the newer one its players answer with (D1116 Q9). The
 * rematch command is answered with a refusal its sender's controls show, and its player confirms again. A hit is
 * dropped as one that went stale is (`resolvePlayerHitIntent` refuses a hit 1.5 s after it was sent); its player
 * fires again. A pickup is dropped, and its page does not send it again while the pickup stays in the arena
 * (`detectLocalPickup`). A dropped match start leaves the director's own start control to be used again.
 */
async function acceptArenaStateIntent(
    owner: ArenaIntentOwner,
    envelope: RallarGameEnvelope<GameRealtimeMessage>
): Promise<void> {
    const { input, match } = owner;
    const message = envelope.payload;
    const recovering = input.stateRecovery.holds();
    if (message.protocol === GAME_PROTOCOL && message.kind === 'match-rematch-intent') {
        if (!isArenaRematchCommand(message.command) || message.command.sessionId !== envelope.senderId) {
            return;
        }
        if (recovering) {
            await match.publishEvent(toArenaRematchRefusedMessage(message.command, RECOVERING_REMATCH_REFUSAL));
            return;
        }
        await input.acceptRematchIntent(message.command, () => isCurrentArenaIntentOwner(owner));
        return;
    }
    if (recovering) {
        return;
    }
    if (isArenaPlayerHitIntentFromSender(message, envelope.senderId)) {
        await acceptArenaPlayerHitIntent(owner, message.intent);
        return;
    }
    if (isArenaPickupIntentFromSender(message, envelope.senderId)) {
        await acceptArenaPickupIntent(owner, message.intent);
        return;
    }
    if (isArenaMatchStartIntentFromSender(message, envelope.senderId)) {
        await acceptArenaMatchStartIntent(owner, message.intent, envelope.senderId);
    }
}

/** The director's own match start, accepted only while the director that sent it still directs the room. */
async function acceptArenaMatchStartIntent(
    owner: ArenaIntentOwner,
    intent: MatchStartIntent,
    senderId: string
): Promise<void> {
    const { input, match } = owner;
    const status = match.status();
    if (!status.directorIsFresh || status.directorPeerId !== senderId) {
        return;
    }
    await input.acceptMatchStartIntent(intent, () => {
        const current = match.status();
        return isCurrentArenaIntentOwner(owner) && current.directorIsFresh &&
            current.directorPeerId === senderId && current.directorEpoch === status.directorEpoch;
    });
}

async function acceptArenaPlayerHitIntent(owner: ArenaIntentOwner, intent: PlayerHitIntent): Promise<void> {
    const { input, match, roomId } = owner;
    const nowEpochMs = input.nowMs();
    const previous = input.arenaSnapshotRef.current;
    if (!previous || (previous.roomId !== undefined && previous.roomId !== roomId)) {
        return;
    }
    const result = resolvePlayerHitIntent(
        hydrateArenaSnapshot(previous),
        intent,
        nowEpochMs
    );
    if (!result.accepted) {
        return;
    }
    const snapshot = toArenaSnapshot(
        result.state,
        previous.roomId ?? roomId,
        nowEpochMs
    );
    input.arenaSnapshotRef.current = snapshot;
    input.setArenaSnapshot((current) => isCurrentArenaIntentOwner(owner) ? snapshot : current);
    input.acceptPlayerHit(result.acceptedHit, () => isCurrentArenaIntentOwner(owner));
    await match.publishEvent({
        protocol: GAME_PROTOCOL,
        kind: 'director-player-hit-accepted',
        accepted: result.acceptedHit
    });
    if (isCurrentArenaIntentOwner(owner)) {
        await match.publishSnapshot(snapshot, { reliable: false });
    }
}

async function acceptArenaPickupIntent(owner: ArenaIntentOwner, intent: PickupIntent): Promise<void> {
    const { input, match, roomId } = owner;
    const nowEpochMs = input.nowMs();
    const previous = input.arenaSnapshotRef.current;
    if (!previous || (previous.roomId !== undefined && previous.roomId !== roomId)) {
        return;
    }
    const result = resolvePickupIntent(
        hydrateArenaSnapshot(previous),
        intent,
        nowEpochMs
    );
    if (!result.accepted) {
        return;
    }
    const snapshot = toArenaSnapshot(
        result.state,
        previous.roomId ?? roomId,
        nowEpochMs
    );
    input.arenaSnapshotRef.current = snapshot;
    input.setArenaSnapshot((current) => isCurrentArenaIntentOwner(owner) ? snapshot : current);
    input.acceptPickup(result.acceptedPickup, () => isCurrentArenaIntentOwner(owner));
    await match.publishEvent({
        protocol: GAME_PROTOCOL,
        kind: 'director-pickup-accepted',
        accepted: result.acceptedPickup
    });
    if (isCurrentArenaIntentOwner(owner)) {
        await match.publishSnapshot(snapshot, { reliable: false });
    }
}

function isCurrentArenaIntentOwner(owner: ArenaIntentOwner): boolean {
    return owner.input.isCurrentNetworkGeneration(owner.generation) &&
        owner.input.arenaMatchRef.current === owner.match && owner.input.roomIdRef.current === owner.roomId;
}
