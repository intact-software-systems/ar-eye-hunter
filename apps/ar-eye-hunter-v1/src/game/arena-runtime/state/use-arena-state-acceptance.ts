import { applyArenaRematchCommand, type ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { startScheduledGameplay } from '@shared-web/browser/rooms/sessions/start-scheduled-gameplay.ts';
import { readRallarGameRoomParticipants } from '@shared-web/game/match/rallar-game-participation.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import { useMemo } from 'react';

import {
    GAME_PROTOCOL,
    type ArenaEvent,
    type ArenaSimulationState,
    type ArenaSnapshot,
    type EyeAttackAccepted,
    type MatchStartIntent,
    type PickupAccepted,
    type PlayerHitAccepted
} from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    applyEyeAttackAccepted,
    applyPickupAccepted,
    applyPlayerHitAccepted,
    createInitialArenaState,
    hydrateArenaSnapshot,
    toArenaSnapshot
} from '@ar-eye-hunter/simulation.ts';
import type { GameRealtimeMessage } from '../../arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaMatchDelivery } from '../match/use-arena-match-delivery.ts';
import { resolveArenaActiveEvent } from './resolve-arena-active-event.ts';
import type { ArenaMatchStartRefusal, ArenaMatchStartState } from './use-arena-match-start-state.ts';

/** Twice the longest wait of a start on a page that stayed awake (`readArenaMatchStartRefusal`). */
const START_AGE_BOUND_MS = 30_000;

export interface ArenaStateAcceptance {
    readonly acceptPlayerHit: (accepted: PlayerHitAccepted, isCurrent: () => boolean) => void;
    readonly acceptPickup: (accepted: PickupAccepted, isCurrent: () => boolean) => void;
    readonly acceptEyeAttack: (accepted: EyeAttackAccepted, isCurrent: () => boolean) => void;
    readonly acceptRematchIntent: (command: ArenaRematchCommand, isCurrent: () => boolean) => Promise<void>;
    readonly acceptMatchStartIntent: (intent: MatchStartIntent, isCurrent: () => boolean) => Promise<void>;
}

interface ArenaStateAcceptanceInput
    extends
        Pick<ArenaMatchDelivery, 'publishMatchLifecycleOutput'>,
        Pick<ArenaMatchStartState, 'completeMatchStart' | 'refuseMatchStart'> {
    readonly nowMs: () => number;
    readonly nowDeviceEpochMs: () => number;
    readonly arenaMatchRef: RefObject<
        Pick<ArenaRallarGameMatchHandle, 'publishEvent' | 'publishSnapshot' | 'status'> | undefined
    >;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setActiveEvent: Dispatch<SetStateAction<ArenaEvent | undefined>>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
    readonly setPickupAcceptances: Dispatch<SetStateAction<readonly PickupAccepted[]>>;
    readonly setRemoteEvents: Dispatch<SetStateAction<readonly ArenaEvent[]>>;
    readonly setRemotePlayerHits: Dispatch<SetStateAction<readonly PlayerHitAccepted[]>>;
}

interface ArenaAcceptedStateProjection {
    readonly isCurrent: () => boolean;
    readonly roomId: string | undefined;
    readonly nowEpochMs: number;
    readonly apply: (state: ArenaSimulationState) => ArenaSimulationState;
}

export function useArenaStateAcceptance(input: ArenaStateAcceptanceInput): ArenaStateAcceptance {
    return useMemo(() => ({
        acceptPlayerHit: (accepted: PlayerHitAccepted, isCurrent: () => boolean) =>
            acceptArenaPlayerHit(input, accepted, isCurrent),
        acceptPickup: (accepted: PickupAccepted, isCurrent: () => boolean) =>
            acceptArenaPickup(input, accepted, isCurrent),
        acceptEyeAttack: (accepted: EyeAttackAccepted, isCurrent: () => boolean) => {
            if (!isCurrent()) {
                return;
            }
            projectAcceptedArenaState(input, {
                isCurrent,
                roomId: input.roomIdRef.current,
                nowEpochMs: input.nowMs(),
                apply: (state) => applyEyeAttackAccepted(state, accepted)
            });
        },
        acceptRematchIntent: (command, isCurrent) => acceptArenaRematch(input, command, isCurrent),
        acceptMatchStartIntent: (intent: MatchStartIntent, isCurrent: () => boolean) =>
            acceptArenaMatchStart(input, intent, isCurrent)
    }), [
        input.completeMatchStart,
        input.refuseMatchStart,
        input.nowMs,
        input.nowDeviceEpochMs,
        input.publishMatchLifecycleOutput,
        input.arenaMatchRef,
        input.arenaSnapshotRef,
        input.roomIdRef,
        input.setActiveEvent,
        input.setArenaSnapshot,
        input.setPickupAcceptances,
        input.setRemoteEvents,
        input.setRemotePlayerHits
    ]);
}

/** Two of the largest ticks can come before one frame: sixteen players, two hits each. */
const KEPT_PLAYER_HITS = 64;

function acceptArenaPlayerHit(
    input: ArenaStateAcceptanceInput,
    accepted: PlayerHitAccepted,
    isCurrent: () => boolean
): void {
    if (!isCurrent()) {
        return;
    }
    input.setRemotePlayerHits((previous) =>
        isCurrent()
            ? [
                ...previous.filter((item) =>
                    item.revision !== accepted.revision ||
                    item.target.sessionId !== accepted.target.sessionId ||
                    item.intent.shot.seq !== accepted.intent.shot.seq
                ).slice(1 - KEPT_PLAYER_HITS),
                accepted
            ]
            : previous
    );
    projectAcceptedArenaState(input, {
        isCurrent,
        roomId: input.roomIdRef.current,
        nowEpochMs: input.nowMs(),
        apply: (state) => applyPlayerHitAccepted(state, accepted)
    });
}

function acceptArenaPickup(input: ArenaStateAcceptanceInput, accepted: PickupAccepted, isCurrent: () => boolean): void {
    if (!isCurrent()) {
        return;
    }
    input.setPickupAcceptances((previous) =>
        isCurrent()
            ? [
                ...previous.filter((item) =>
                    item.revision !== accepted.revision || item.pickup.id !== accepted.pickup.id
                ).slice(-24),
                accepted
            ]
            : previous
    );
    projectAcceptedArenaState(input, {
        isCurrent,
        roomId: input.roomIdRef.current,
        nowEpochMs: input.nowMs(),
        apply: (state) => applyPickupAccepted(state, accepted)
    });
}

async function acceptArenaMatchStart(
    input: ArenaStateAcceptanceInput,
    intent: MatchStartIntent,
    isCurrent: () => boolean
): Promise<void> {
    const match = input.arenaMatchRef.current;
    const roomId = input.roomIdRef.current;
    if (!match || !roomId) {
        return;
    }
    const readRefusal = () => readArenaMatchStartRefusal(input, { intent, roomId, isCurrent });
    const refusal = readRefusal() ?? await readScheduledArenaStartRefusal(readRefusal) ?? readRefusal();
    if (refusal) {
        input.refuseMatchStart(intent.matchId, refusal);
        return;
    }
    // Movement continues while permission is read; start from the latest state in this same match owner.
    const current = input.arenaSnapshotRef.current;
    const nowEpochMs = input.nowMs();
    const state = current ? hydrateArenaSnapshot(current) : createInitialArenaState(undefined, nowEpochMs);
    const result = startArenaMatch(state, intent, nowEpochMs);
    if (!result.accepted) {
        input.refuseMatchStart(intent.matchId, { reason: result.reason });
        return;
    }
    const snapshot = toArenaSnapshot(result.state, roomId, nowEpochMs);
    input.setArenaSnapshot(snapshot);
    input.completeMatchStart(intent.matchId);
    publishAcceptedArenaEvents(input, snapshot, isCurrent);
    await input.publishMatchLifecycleOutput(match, {
        protocol: GAME_PROTOCOL,
        kind: 'director-match-started',
        accepted: result.acceptedMatch
    });
    if (isCurrent()) {
        await publishHeldArenaSnapshot(input, match, { reliable: false });
    }
}

interface ArenaMatchStartAttempt {
    readonly intent: MatchStartIntent;
    readonly roomId: string;
    /** Whether the page still has the room, match and connection of the click, and directs in the same epoch. */
    readonly isCurrent: () => boolean;
}

/**
 * What stops a start, read again after each wait. The waits end within 15 s (one reconnect window of
 * `ArenaDirectorStateRecovery`, then 10 s of `startScheduledGameplay`), so a start older than the bound belongs to a
 * page that slept, whose host no longer expects it, or to a device whose clock was put forward. The device's own date
 * tells it: this page dated the start by it, and the match clock can stand still while the page sleeps.
 */
function readArenaMatchStartRefusal(
    input: ArenaStateAcceptanceInput,
    { intent, roomId, isCurrent }: ArenaMatchStartAttempt
): ArenaMatchStartRefusal | undefined {
    const current = input.arenaSnapshotRef.current;
    if (!isCurrent() || (current?.roomId !== undefined && current.roomId !== roomId)) {
        return { reason: 'interrupted' };
    }
    if (current?.match !== undefined) {
        return { reason: 'match-active' };
    }
    return input.nowDeviceEpochMs() - intent.sentAtEpochMs > START_AGE_BOUND_MS
        ? { reason: 'not-in-time' }
        : undefined;
}

/** A scheduled room's session starts on the server before its match does. */
async function readScheduledArenaStartRefusal(
    readRefusal: () => ArenaMatchStartRefusal | undefined
): Promise<ArenaMatchStartRefusal | undefined> {
    const room = rallar.rooms.state().currentRoom;
    if (!room) {
        return { reason: 'interrupted' };
    }
    if (readGroupSessionSchedule(room.group.metadata) === null) {
        return undefined;
    }
    const session = rallar.session();
    if (!session) {
        return { reason: 'interrupted' };
    }
    try {
        const refusal = await startScheduledGameplay({
            room: room.group,
            session,
            isCurrent: () => readRefusal() === undefined
        });
        return refusal && { reason: 'session-refused', message: refusal.message };
    }
    catch (error) {
        const refusal = readRefusal() ?? toServerStartRefusal(toError(error));
        if (refusal) {
            return refusal;
        }
        console.error(`The server did not confirm the session start of room ${room.group.groupId}:`, error);
        return { reason: 'server-unconfirmed' };
    }
}

/** The server's own answer that the session does not start; undefined when it may have started. */
function toServerStartRefusal(error: Error): ArenaMatchStartRefusal | undefined {
    if (!(error instanceof ApiHttpError) || !isDefinitiveApiMutationFailure(error)) {
        return undefined;
    }
    const message = error.mutationFailure?.message;
    return message === undefined ? { reason: 'server-refused' } : { reason: 'session-refused', message };
}

async function acceptArenaRematch(
    input: ArenaStateAcceptanceInput,
    command: ArenaRematchCommand,
    isCurrent: () => boolean
): Promise<void> {
    const previous = input.arenaSnapshotRef.current;
    const roomId = input.roomIdRef.current;
    const match = input.arenaMatchRef.current;
    if (!isCurrent() || !previous || !roomId || !match || previous.roomId !== roomId) {
        return;
    }
    const participants = readRallarGameRoomParticipants(rallar.rooms.state().currentRoom, rallar);
    if (!participants) {
        // A director without a server time is disconnected: it judges no consent, and its player confirms again.
        return;
    }
    const nowEpochMs = input.nowMs();
    const result = applyArenaRematchCommand(hydrateArenaSnapshot(previous), command, {
        nowEpochMs,
        leaderSessionId: match.status().directorPeerId,
        participants
    });
    if (result.left) {
        await match.publishEvent(toArenaRematchRefusedMessage(command, result.left.message));
        return;
    }
    const accepted = result.right;
    if (!accepted) {
        return;
    }
    const isCurrentOwner = () =>
        isCurrent() && input.arenaMatchRef.current === match && input.roomIdRef.current === roomId;
    const snapshot = toArenaSnapshot(accepted.state, roomId, nowEpochMs);
    input.setArenaSnapshot(snapshot);
    if (accepted.acceptedMatch) {
        publishAcceptedArenaEvents(input, snapshot, isCurrentOwner);
        await input.publishMatchLifecycleOutput(match, {
            protocol: GAME_PROTOCOL,
            kind: 'director-match-started',
            accepted: accepted.acceptedMatch
        });
    }
    if (isCurrentOwner()) {
        await publishHeldArenaSnapshot(input, match, { reliable: true });
    }
}

/** A hit or pickup can move the arena on while a match's start is sent, so what follows is the arena held then. */
async function publishHeldArenaSnapshot(
    input: ArenaStateAcceptanceInput,
    match: Pick<ArenaRallarGameMatchHandle, 'publishSnapshot'>,
    options: Readonly<{ reliable: boolean; }>
): Promise<void> {
    const held = input.arenaSnapshotRef.current;
    if (held) {
        await match.publishSnapshot(held, options);
    }
}

function projectAcceptedArenaState(input: ArenaStateAcceptanceInput, projection: ArenaAcceptedStateProjection): void {
    const previous = input.arenaSnapshotRef.current;
    if (
        !previous ||
        (previous.roomId !== undefined && previous.roomId !== projection.roomId)
    ) {
        return;
    }
    const next = toArenaSnapshot(
        projection.apply(hydrateArenaSnapshot(previous)),
        previous.roomId ?? projection.roomId,
        projection.nowEpochMs
    );
    input.setArenaSnapshot(next);
    publishAcceptedArenaEvents(input, next, projection.isCurrent);
}

function publishAcceptedArenaEvents(
    input: ArenaStateAcceptanceInput,
    snapshot: ArenaSnapshot,
    isCurrent: () => boolean
): void {
    const nowEpochMs = input.nowMs();
    input.setActiveEvent((previous) =>
        isCurrent() ? resolveArenaActiveEvent(previous, snapshot.activeEvent, nowEpochMs) : previous
    );
    input.setRemoteEvents((previous) => isCurrent() ? snapshot.events : previous);
}

/** The director's refusal of a player's rematch command, which that player's rematch controls show. */
function toArenaRematchRefusedMessage(command: ArenaRematchCommand, message: string): GameRealtimeMessage {
    return {
        protocol: GAME_PROTOCOL,
        kind: 'director-rematch-refused',
        sessionId: command.sessionId,
        completedGameId: command.completedGameId,
        message
    };
}
