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
import type { ArenaMatchRuntimeInput } from '../create-arena-match-runtime.ts';

interface ArenaIntentOwner {
    readonly input: ArenaMatchRuntimeInput;
    readonly generation: number;
    readonly roomId: string;
    readonly match: ArenaRallarGameMatchHandle;
}

type ArenaShotEvent = Extract<GameRealtimeMessage, { kind: 'director-shot-event' | 'director-shot-accepted'; }>;

export async function acceptArenaMatchIntent(
    input: ArenaMatchRuntimeInput,
    generation: number,
    envelope: RallarGameEnvelope<GameRealtimeMessage>
): Promise<void> {
    if (
        !input.isCurrentNetworkGeneration(generation) || !isCurrentArenaPlayerSession(envelope.senderId)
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
    if (message.protocol === GAME_PROTOCOL && message.kind === 'player-hand-over-answer') {
        if (message.sessionId === envelope.senderId) {
            input.offerAnswers.record(message);
        }
        return;
    }
    if (isArenaShotIntentFromSender(message, envelope.senderId)) {
        await acceptArenaShotIntent(owner, {
            protocol: GAME_PROTOCOL,
            kind: 'director-shot-event',
            shot: message.shot
        });
        return;
    }
    if (isArenaAcceptedShotFromSender(message, envelope.senderId)) {
        await acceptArenaShotIntent(owner, message);
        return;
    }
    await acceptArenaStateIntent(owner, envelope);
}

/** The director's own page shows the shot here: a published event reaches only the other pages. */
async function acceptArenaShotIntent(owner: ArenaIntentOwner, shot: ArenaShotEvent): Promise<void> {
    owner.input.acceptDirectorOutput(shot, () => isCurrentArenaIntentOwner(owner));
    await owner.match.publishEvent(shot);
}

/**
 * The intents that move the room's arena on: a rematch command, a player hit, a pickup and the director's match start,
 * which waits for the hold in its own delivery (`acceptArenaMatchStartIntent`).
 * A new director that holds its arena back while it asks its players for theirs (`ArenaDirectorStateRecovery`) judges
 * them once the hold ends, against the arena it then holds (D1116 Q9): one judged earlier would move the arena it held
 * past the newer one its players answer with, and one dropped would be lost to its player, since a page does not send a
 * pickup again while the pickup stays in the arena (`detectLocalPickup`). Each keeps its own rules, so a hit that waited
 * past 1.5 s is refused as stale (`resolvePlayerHitIntent`), and its player fires again.
 */
async function acceptArenaStateIntent(
    owner: ArenaIntentOwner,
    envelope: RallarGameEnvelope<GameRealtimeMessage>
): Promise<void> {
    const message = envelope.payload;
    const senderId = envelope.senderId;
    if (!isArenaStateIntentFromSender(message, senderId)) {
        return;
    }
    if (message.kind === 'match-start-intent') {
        await acceptArenaMatchStartIntent(owner, message.intent, senderId);
        return;
    }
    if (!owner.input.stateRecovery.holds()) {
        await judgeArenaStateIntent(owner, message);
        return;
    }
    // The intent's delivery does not wait for the hold: the players' answers that end it can arrive behind it.
    void judgeArenaStateIntentAfterHold(owner, message).catch((error) => {
        console.error(`Failed to judge an intent the director of room ${owner.roomId} held back:`, error);
    });
}

async function judgeArenaStateIntentAfterHold(owner: ArenaIntentOwner, message: ArenaPlayerIntent): Promise<void> {
    if (await owner.input.stateRecovery.waitForRelease() && isCurrentArenaIntentOwner(owner)) {
        await judgeArenaStateIntent(owner, message);
    }
}

async function judgeArenaStateIntent(owner: ArenaIntentOwner, message: ArenaPlayerIntent): Promise<void> {
    if (message.kind === 'match-rematch-intent') {
        await owner.input.acceptRematchIntent(message.command, () => isCurrentArenaIntentOwner(owner));
        return;
    }
    if (message.kind === 'player-hit-intent') {
        await acceptArenaPlayerHitIntent(owner, message.intent);
        return;
    }
    await acceptArenaPickupIntent(owner, message.intent);
}

/**
 * The director's own match start, accepted only while its appointment, which the epoch names, is still in force. It is
 * delivered on the director's page alone, so it can wait for the hold, and its delivery ends once the start is settled.
 */
async function acceptArenaMatchStartIntent(
    owner: ArenaIntentOwner,
    intent: MatchStartIntent,
    senderId: string
): Promise<void> {
    const { input, match } = owner;
    const status = match.status();
    if (status.directorPeerId !== senderId) {
        return;
    }
    if (input.stateRecovery.holds()) {
        await input.stateRecovery.waitForRelease();
    }
    await input.acceptMatchStartIntent(intent, () => {
        const current = match.status();
        return isCurrentArenaIntentOwner(owner) && current.directorIsFresh &&
            current.directorEpoch === status.directorEpoch;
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
        input.countPlayerHitRefusal(result.reason);
        return;
    }
    const snapshot = toArenaSnapshot(
        result.state,
        previous.roomId ?? roomId,
        nowEpochMs
    );
    input.setArenaSnapshot(snapshot);
    input.acceptPlayerHit(result.acceptedHit, () => isCurrentArenaIntentOwner(owner));
    await match.publishEvent({
        protocol: GAME_PROTOCOL,
        kind: 'director-player-hit-accepted',
        accepted: result.acceptedHit
    });
    if (isCurrentArenaIntentOwner(owner)) {
        sendHeldArenaSnapshot(owner);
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
    input.setArenaSnapshot(snapshot);
    input.acceptPickup(result.acceptedPickup, () => isCurrentArenaIntentOwner(owner));
    await match.publishEvent({
        protocol: GAME_PROTOCOL,
        kind: 'director-pickup-accepted',
        accepted: result.acceptedPickup
    });
    if (isCurrentArenaIntentOwner(owner)) {
        sendHeldArenaSnapshot(owner);
    }
}

type ArenaStateIntent = Extract<
    GameRealtimeMessage,
    { kind: 'match-rematch-intent' | 'player-hit-intent' | 'pickup-intent' | 'match-start-intent'; }
>;

type ArenaPlayerIntent = Exclude<ArenaStateIntent, { kind: 'match-start-intent'; }>;

function isArenaStateIntentFromSender(message: GameRealtimeMessage, senderId: string): message is ArenaStateIntent {
    if (message.protocol === GAME_PROTOCOL && message.kind === 'match-rematch-intent') {
        return isArenaRematchCommand(message.command) && message.command.sessionId === senderId;
    }
    return isArenaPlayerHitIntentFromSender(message, senderId) || isArenaPickupIntentFromSender(message, senderId) ||
        isArenaMatchStartIntentFromSender(message, senderId);
}

function isCurrentArenaIntentOwner(owner: ArenaIntentOwner): boolean {
    return owner.input.isCurrentNetworkGeneration(owner.generation) &&
        owner.input.arenaMatchRef.current === owner.match && owner.input.roomIdRef.current === owner.roomId;
}

/**
 * Nothing waits for this send, so the page judges the next message meanwhile (D1299). It carries the arena held as it
 * starts; of those that wait for a lane, the shared realtime send keeps the newest (`BrowserRealtimeWaitingSends`).
 */
function sendHeldArenaSnapshot({ input, generation, match }: ArenaIntentOwner): void {
    const held = input.arenaSnapshotRef.current;
    if (held && !input.stateRecovery.holds()) {
        input.runBestEffortNetworkTask(() => match.publishSnapshot(held, { reliable: false }), generation);
    }
}
