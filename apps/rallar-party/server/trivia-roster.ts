import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { Group } from '@shared/api/group-types.ts';
import type { CourtDestination } from '@shared/api/room-events/court-destination.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { evaluateRallarGameRematchStart, type RallarGameParticipant } from '@shared/rallar-game/rematch.ts';

import { publicDescription } from '../public-description.ts';
import { capacity } from '../trivia.ts';
import { pilotPack } from './pilot-pack.ts';
import type { TriviaState } from './trivia-state.ts';

export interface TriviaRoster {
    readonly participants: readonly RallarGameParticipant[];
    readonly host: boolean;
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
    const host = players.get(group.ownerPrincipalId) === sessionId;
    const seats = [...players.values()].sort();
    const roster = { participants, host, seats, destination };
    if (destination) {
        return { ...roster, canStart: !state && seats.length === capacity && seats.includes(sessionId) };
    }
    if (!host || seats.length < 2 || seats.length > capacity || state && !state.rematch) {
        return { ...roster, canStart: false };
    }
    if (!state?.rematch) {
        return { ...roster, canStart: true };
    }
    const eligible = evaluateRallarGameRematchStart(state.rematch, {
        completedGameId: state.matchId,
        settingsKey: pilotPack.version,
        actorSessionId: sessionId,
        leaderSessionId: sessionId,
        participants
    }).right;
    return { ...roster, canStart: !!eligible && seats.every((seat) => eligible.includes(seat)) };
}
