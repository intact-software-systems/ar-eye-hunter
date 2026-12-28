import { isArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import {
    GAME_PROTOCOL,
    type ArenaSnapshot,
    type MatchStartIntent,
    type PickupIntent,
    type PlayerHitIntent,
    type ShotAccepted,
    type Vec3Tuple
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
    isArenaPlayerHitIntentFromSender
} from '../../../rallar-game-match-adapter.ts';
import { isCurrentArenaPlayerSession } from '../../arena-participation.ts';
import type { ArenaMatchHandle } from '../create-arena-match-handle.ts';
import type { ArenaMatchInputOwner } from './accept-arena-match-input.ts';
import { sendHeldArenaSnapshot } from './send-held-arena-snapshot.ts';

type ArenaMatchIntentOwner = Pick<ArenaMatchInputOwner, 'input' | 'generation' | 'heldPlaces'>;

interface ArenaIntentOwner extends ArenaMatchIntentOwner {
    readonly roomId: string;
    readonly match: ArenaMatchHandle;
}

export async function acceptArenaMatchIntent(
    { input, generation, heldPlaces }: ArenaMatchIntentOwner,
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
    const owner: ArenaIntentOwner = { input, generation, heldPlaces, roomId, match };
    const message = envelope.payload;
    if (message.protocol === GAME_PROTOCOL && message.kind === 'player-hand-over-answer') {
        if (message.sessionId === envelope.senderId) {
            input.offerAnswers.record(message);
        }
        return;
    }
    if (isArenaAcceptedShotFromSender(message, envelope.senderId)) {
        acceptArenaShot(owner, message.accepted);
        return;
    }
    await acceptArenaStateIntent(owner, envelope);
}

/** The director's own page shows the shot here: a published tick reaches only the other pages. */
function acceptArenaShot(owner: ArenaIntentOwner, accepted: ShotAccepted): void {
    owner.input.acceptDirectorOutput(
        { protocol: GAME_PROTOCOL, kind: 'director-combat-tick', shots: [accepted], hits: [] },
        () => isCurrentArenaIntentOwner(owner)
    );
    owner.match.combatTick.addShot(accepted);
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
        acceptArenaPlayerHitIntent(owner, message.intent);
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

/** The arena held goes out at once and the hit with its tick, whatever arena went out before it. */
function acceptArenaPlayerHitIntent(owner: ArenaIntentOwner, intent: PlayerHitIntent): void {
    const { input, match, roomId } = owner;
    const nowEpochMs = input.nowMs();
    const previous = input.arenaSnapshotRef.current;
    if (!previous || (previous.roomId !== undefined && previous.roomId !== roomId)) {
        return;
    }
    const result = resolvePlayerHitIntent({
        state: hydrateArenaSnapshot(previous),
        intent,
        nowEpochMs,
        shownTargetPosition: getShownTargetPosition(owner, previous, intent)
    });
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
    match.combatTick.addHit(result.acceptedHit);
    sendHeldArenaSnapshot(owner);
}

/** The director's own page fires at the arena it holds itself, so its shots name no other place. */
function getShownTargetPosition(
    { input, match, heldPlaces }: ArenaIntentOwner,
    held: ArenaSnapshot,
    { shot, targetSessionId, targetSeq }: PlayerHitIntent
): Vec3Tuple | undefined {
    const target = held.players.find((player) => player.sessionId === targetSessionId);
    return !target || shot.sessionId === rallar.session()?.sessionId ? undefined : heldPlaces.getShown({
        target,
        shownSeq: targetSeq,
        directorEpoch: match.status().directorEpoch,
        nowMonotonicMs: input.nowMonotonicMs()
    });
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
