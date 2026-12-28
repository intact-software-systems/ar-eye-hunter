import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import { useCallback } from 'react';

import { rallar, type RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import { readRallarGameRoomParticipants } from '@shared-web/game/match/rallar-game-participation.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import {
    GAME_PROTOCOL,
    type ArenaEvent,
    type ArenaMatchDurationMs,
    type ArenaPickupState,
    type ArenaSnapshot,
    type EyeAttackAccepted,
    type MatchStartIntent,
    type PickupIntent
} from '@ar-eye-hunter/arena-contracts.ts';
import { ARENA_EVENT_HEADLINE_MS } from '@ar-eye-hunter/arena-events.ts';
import { createArenaRematch, type ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { PICKUP_CLAIM_TTL_MS } from '@ar-eye-hunter/simulation.ts';
import { type ArenaMatchLifecycleMessage } from '../../arena-contracts.ts';
import type { ArenaSceneState } from '../../scene/arena-scene-state.ts';
import type { ArenaConnection } from '../arena-connection-contracts.ts';
import { isCurrentArenaSpectator } from '../arena-participation.ts';
import type { ArenaDirectorStateRecovery } from '../match/arena-director-state-recovery.ts';
import type { ArenaMatchHandle } from '../match/create-arena-match-handle.ts';
import type { ArenaMatchDelivery } from '../match/use-arena-match-delivery.ts';
import type { ArenaMatchStartState } from '../state/use-arena-match-start-state.ts';

interface ArenaWorldActionsInput
    extends
        Pick<ArenaMatchDelivery, 'publishMatchLifecycleOutput'>,
        Pick<ArenaMatchStartState, 'beginMatchStart' | 'refuseMatchStart'> {
    readonly nowMs: () => number;
    /** Dates a start, whose age must show that the page slept (`readArenaMatchStartRefusal`). */
    readonly nowDeviceEpochMs: () => number;
    readonly arenaMatchRef: RefObject<ArenaMatchHandle | undefined>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly holdsOwnArenaRef: RefObject<boolean>;
    readonly directorStatusRef: RefObject<RallarDirectorStatus>;
    readonly isNetworkEnabled: () => boolean;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly networkGenerationRef: RefObject<number>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly runBestEffortNetworkTask: <T>(task: () => Promise<T> | undefined, generation?: number) => void;
    readonly scheduleReliableArenaSnapshot: (snapshot: ArenaSnapshot, generation: number) => void;
    readonly sessionRef: RefObject<AuthSession | undefined>;
    readonly stateRecovery: Pick<ArenaDirectorStateRecovery, 'holds'>;
    readonly setActiveEvent: Dispatch<SetStateAction<ArenaEvent | undefined>>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
}

export function useArenaWorldActions(
    input: ArenaWorldActionsInput
): Pick<
    ArenaConnection,
    | 'sendPickupIntent'
    | 'startArenaMatch'
    | 'publishArenaSnapshot'
    | 'setRematchReady'
    | 'startRematch'
    | 'setRematchDuration'
> {
    const sendPickupIntent = useCallback((intent: PickupIntent) => sendArenaPickupIntent(input, intent), [
        input.isNetworkEnabled,
        input.isCurrentNetworkGeneration,
        input.runBestEffortNetworkTask,
        input.nowMs
    ]);
    const startArenaMatch = useCallback(
        (durationMs: ArenaMatchDurationMs) => startArenaMatchFromIntent(input, durationMs),
        [
            input.beginMatchStart,
            input.refuseMatchStart,
            input.nowDeviceEpochMs
        ]
    );
    const publishArenaSnapshot: ArenaSceneState.PublishSnapshot = useCallback(
        (snapshot, expected, eyeHits = []) => publishCurrentArenaSnapshot(input, { snapshot, expected, eyeHits }),
        [
            input.isNetworkEnabled,
            input.publishMatchLifecycleOutput,
            input.runBestEffortNetworkTask,
            input.scheduleReliableArenaSnapshot,
            input.stateRecovery
        ]
    );
    return {
        sendPickupIntent,
        startArenaMatch,
        publishArenaSnapshot,
        setRematchReady: (ready) => sendArenaRematchCommand(input, { kind: 'ready', ready }),
        startRematch: () => sendArenaRematchCommand(input, { kind: 'start' }),
        setRematchDuration: (durationMs) => sendArenaRematchCommand(input, { kind: 'settings', durationMs })
    };
}

/** The intent claims its pickup, so a pickup another session claimed first comes back `held-by-other`. */
function sendArenaPickupIntent(input: ArenaWorldActionsInput, intent: PickupIntent): void {
    const session = input.sessionRef.current;
    const match = input.arenaMatchRef.current;
    if (!session || !input.isNetworkEnabled() || isCurrentArenaSpectator() || !match?.status().directorIsFresh) {
        return;
    }
    const generation = input.networkGenerationRef.current;
    const fullIntent: PickupIntent = { ...intent, sessionId: session.sessionId, sentAtEpochMs: input.nowMs() };
    input.runBestEffortNetworkTask(async () => {
        const result = await match.sendIntent(
            { protocol: GAME_PROTOCOL, kind: 'pickup-intent', intent: fullIntent },
            { resourceId: intent.pickupId, ttlMs: PICKUP_CLAIM_TTL_MS }
        );
        if (result.status === 'held-by-other') {
            setPickupTakenEvent(input, intent.pickupId, generation);
        }
    }, generation);
}

/** The loss is the local session's alone: it holds the activity headline until it expires. */
function setPickupTakenEvent(input: ArenaWorldActionsInput, pickupId: string, generation: number): void {
    const snapshot = input.arenaSnapshotRef.current;
    const pickup = snapshot?.pickups.find((item) => item.id === pickupId);
    if (!snapshot || !pickup) {
        return;
    }
    const event = toPickupTakenEvent(pickup, snapshot.revision, input.nowMs());
    input.setActiveEvent((previous) => input.isCurrentNetworkGeneration(generation) ? event : previous);
}

async function startArenaMatchFromIntent(
    input: ArenaWorldActionsInput,
    durationMs: ArenaMatchDurationMs
): Promise<void> {
    const session = input.sessionRef.current;
    const roomId = input.roomIdRef.current;
    const match = input.arenaMatchRef.current;
    if (!session || !roomId || !match || isCurrentArenaSpectator()) {
        return;
    }
    const sentAtEpochMs = input.nowDeviceEpochMs();
    const intent: MatchStartIntent = {
        matchId: `match:${roomId}:${sentAtEpochMs}:${durationMs}`,
        directorSessionId: session.sessionId,
        durationMs,
        sentAtEpochMs
    };
    if (!input.beginMatchStart(intent.matchId)) {
        return;
    }
    try {
        await match.sendIntent({ protocol: GAME_PROTOCOL, kind: 'match-start-intent', intent });
    }
    finally {
        // The director's page settles its own start before the send ends; one it did not judge lost its director.
        input.refuseMatchStart(intent.matchId, { reason: 'interrupted' });
    }
}

export type ArenaRematchDraft =
    | Readonly<{ kind: 'ready'; ready: boolean; }>
    | Readonly<{ kind: 'start'; }>
    | Readonly<{ kind: 'settings'; durationMs: ArenaMatchDurationMs; }>;

async function sendArenaRematchCommand(input: ArenaWorldActionsInput, draft: ArenaRematchDraft): Promise<void> {
    const session = input.sessionRef.current;
    const match = input.arenaMatchRef.current;
    const completed = input.arenaSnapshotRef.current?.match;
    if (!session || !input.isNetworkEnabled()) {
        throw new Error('Reconnect to the arena, then try Play again.');
    }
    if (!match?.status().directorIsFresh) {
        throw new Error('The director is unavailable. Wait for the director to reconnect, then try Play again.');
    }
    if (isCurrentArenaSpectator()) {
        throw new Error('Join as a player before confirming the next match.');
    }
    if (completed?.status !== 'complete') {
        throw new Error('The match has changed. Check the current match before confirming again.');
    }
    const rematch = completed.rematch ?? createArenaRematch(completed).right;
    if (!rematch) {
        throw new Error('The completed match cannot prepare another game. Return to the arena and try again.');
    }
    const participants = readRallarGameRoomParticipants(rallar.rooms.state().currentRoom, rallar);
    if (!participants) {
        throw new Error('Reconnect to the arena, then try Play again.');
    }
    const participant = participants.find((entry) => entry.sessionId === session.sessionId);
    if (!participant) {
        throw new Error('Your room presence is not current. Refresh the arena, then try Play again.');
    }
    const identity = {
        sessionId: session.sessionId,
        completedGameId: rematch.preparation.completedGameId,
        settingsKey: rematch.preparation.settingsKey
    };
    const command: ArenaRematchCommand = draft.kind === 'ready'
        ? { ...draft, ...identity, participationKey: participant.participationKey }
        : { ...draft, ...identity };
    const delivery = await match.sendIntent({ protocol: GAME_PROTOCOL, kind: 'match-rematch-intent', command });
    if (delivery.status !== 'sent') {
        throw new Error(
            delivery.reason ?? `Rematch delivery ${delivery.status}. Confirm again after the director is ready.`
        );
    }
}

interface ArenaPublication {
    readonly snapshot: ArenaSnapshot;
    readonly expected: ArenaSnapshot | undefined;
    readonly eyeHits: readonly EyeAttackAccepted[];
}

function publishCurrentArenaSnapshot(
    input: ArenaWorldActionsInput,
    { snapshot, expected, eyeHits }: ArenaPublication
): boolean {
    const director = input.directorStatusRef.current;
    if (!input.isNetworkEnabled() || isCurrentArenaSpectator() || !director.isDirector || !director.isFresh) {
        return false;
    }
    // A new director publishes nothing of its scene until it has asked its players for the room's arena; the scene
    // publishes again on its next frame.
    if (input.stateRecovery.holds()) {
        return false;
    }
    const generation = input.networkGenerationRef.current;
    const previous = input.arenaSnapshotRef.current;
    if (
        previous !== expected || snapshot.roomId !== input.roomIdRef.current ||
        previous && snapshot.revision < previous.revision
    ) {
        return false;
    }
    input.setArenaSnapshot(snapshot);
    input.holdsOwnArenaRef.current = false;
    if (input.roomIdRef.current) {
        input.scheduleReliableArenaSnapshot(snapshot, generation);
        // A page would otherwise hear of the hit only with the next snapshot, up to a second later.
        eyeHits.forEach((accepted) => input.arenaMatchRef.current?.combatTick.addEyeHit(accepted));
        publishArenaMatchEnd(input, toArenaMatchEndedMessage(previous, snapshot), generation);
    }
    return true;
}

function publishArenaMatchEnd(
    input: ArenaWorldActionsInput,
    message: ArenaMatchLifecycleMessage | undefined,
    generation: number
): void {
    const match = input.arenaMatchRef.current;
    if (message && match) {
        input.runBestEffortNetworkTask(() => input.publishMatchLifecycleOutput(match, message), generation);
    }
}

function toPickupTakenEvent(pickup: ArenaPickupState, revision: number, nowEpochMs: number): ArenaEvent {
    return {
        id: `pickup-taken:${pickup.id}`,
        kind: 'pickup-taken',
        position: pickup.position,
        durationMs: ARENA_EVENT_HEADLINE_MS,
        startsAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + ARENA_EVENT_HEADLINE_MS,
        revision,
        source: 'local',
        headline: `${pickup.label} was taken first`
    };
}

function toArenaMatchEndedMessage(
    previous: ArenaSnapshot | undefined,
    snapshot: ArenaSnapshot
): ArenaMatchLifecycleMessage | undefined {
    const match = snapshot.match;
    if (
        previous?.match?.status !== 'active' || match?.status !== 'complete' ||
        match.matchId !== previous.match.matchId
    ) {
        return undefined;
    }
    return {
        protocol: GAME_PROTOCOL,
        kind: 'director-match-ended',
        accepted: {
            match,
            revision: snapshot.revision,
            acceptedAtEpochMs: match.completedAtEpochMs ?? snapshot.sentAtEpochMs
        }
    };
}
