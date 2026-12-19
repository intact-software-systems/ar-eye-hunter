import { isArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import { GAME_PROTOCOL, type PickupIntent, type PlayerHitIntent } from '@ar-eye-hunter/arena-contracts.ts';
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
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';

interface ArenaIntentOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    readonly roomId: string;
    readonly match: ArenaRallarGameMatchHandle;
}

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
    const owner: ArenaIntentOwner = { input, generation, roomId, match };
    const message = envelope.payload;
    if (message.protocol === GAME_PROTOCOL && message.kind === 'player-hand-over-holding') {
        if (message.sessionId === envelope.senderId) {
            input.handOverHolders.record(message);
        }
        return;
    }
    if (message.protocol === GAME_PROTOCOL && message.kind === 'match-rematch-intent') {
        if (isArenaRematchCommand(message.command) && message.command.sessionId === envelope.senderId) {
            await input.acceptRematchIntent(message.command, () => isCurrentArenaIntentOwner(owner));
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
    if (isArenaPlayerHitIntentFromSender(message, envelope.senderId)) {
        await acceptArenaPlayerHitIntent(owner, message.intent);
        return;
    }
    if (isArenaPickupIntentFromSender(message, envelope.senderId)) {
        await acceptArenaPickupIntent(owner, message.intent);
        return;
    }
    if (isArenaMatchStartIntentFromSender(message, envelope.senderId)) {
        const status = match.status();
        if (status.directorIsFresh && status.directorPeerId === envelope.senderId) {
            await input.acceptMatchStartIntent(message.intent, () => {
                const current = match.status();
                return isCurrentArenaIntentOwner(owner) && current.directorIsFresh &&
                    current.directorPeerId === envelope.senderId && current.directorEpoch === status.directorEpoch;
            });
        }
        return;
    }
    if (isArenaAcceptedShotFromSender(message, envelope.senderId)) {
        await match.publishEvent(message);
    }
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
