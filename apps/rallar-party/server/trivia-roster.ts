import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { Group } from '@shared/api/group-types.ts';
import type { CourtDestination } from '@shared/api/room-events/court-destination.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { evaluateRallarGameRematchStart, type RallarGameParticipant } from '@shared/rallar-game/rematch.ts';

import { publicDescription } from '../public-description.ts';
import { triviaPack } from '../src/trivia-pack.ts';
import { capacity, minimumPlayers } from '../trivia.ts';
import type { TriviaState } from './trivia-state.ts';

export interface TriviaRoster {
    readonly participants: readonly RallarGameParticipant[];
    /** The host, or any seated player while the host cannot act. */
    readonly host: boolean;
    /** No match is under way, or nobody who played the closed question is here to go on. */
    readonly lobby: boolean;
    readonly destination: CourtDestination | undefined;
    readonly seats: readonly string[];
    readonly canStart: boolean;
}

export function matchesTriviaAssignment(group: Group, state: TriviaState | null) {
    if (!group.eventRoom) {
        return state?.courtOccurrence === undefined;
    }
    const { destination } = group.eventRoom;
    return !!destination && destination.activity === publicDescription.id &&
        isSameGroupRef(destination.room, group) && destination.lobby.groupId === group.eventRoom.lobbyGroupId &&
        (!state || state.matchId === destination.matchId && state.courtOccurrence === destination.occurrence);
}

export function computeTriviaRoster({ snapshot, state, sessionId, now }: TemporaryGameTurn<TriviaState>): TriviaRoster {
    const { group, activeSessions } = snapshot;
    if (!matchesTriviaAssignment(group, state)) {
        throw new TypeError('This court no longer belongs to this Trivia match.');
    }
    const destination = group.eventRoom?.destination;
    const participants = readRallarGameParticipants(snapshot, now);
    const players = new Map<string, string>();
    for (const player of participants) {
        const session = activeSessions.find((row) => row.sessionId === player.sessionId);
        if (!session || players.has(session.principalId)) {
            continue;
        }
        if (
            destination && (session.principalId === group.ownerPrincipalId ||
                state &&
                    !state.players.some((seat) =>
                        seat.sessionId === session.sessionId && seat.principalId === session.principalId
                    ))
        ) {
            continue;
        }
        players.set(session.principalId, session.sessionId);
    }
    const seats = [...players.values()].sort();
    const playing = state ? seats.filter((seat) => state.players.some((player) => player.sessionId === seat)) : [];
    const lobby = !state || !destination && state.closed && playing.length === 0;
    const deciders = lobby || state.result ? seats : playing;
    const hostSession = players.get(group.ownerPrincipalId);
    const host = !destination && deciders.includes(sessionId) &&
        (sessionId === hostSession || !deciders.some((seat) => seat === hostSession));
    const roster = { participants, host, lobby, seats, destination };
    const playable = seats.length >= minimumPlayers && seats.length <= capacity;
    if (destination) {
        return { ...roster, canStart: !state && playable && seats.includes(sessionId) };
    }
    if (!host || !playable) {
        return { ...roster, canStart: false };
    }
    if (lobby || !state.rematch) {
        return { ...roster, canStart: lobby };
    }
    const eligible = evaluateRallarGameRematchStart(state.rematch, {
        completedGameId: state.matchId,
        settingsKey: triviaPack.version,
        actorSessionId: sessionId,
        leaderSessionId: sessionId,
        participants
    }).right;
    return { ...roster, canStart: !!eligible && seats.every((seat) => eligible.includes(seat)) };
}
