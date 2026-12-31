import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { encodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import {
    hasExactKeys,
    requireEpoch,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { checkers, type CourtView, type Position } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import {
    createMatch,
    playTurn,
    resign,
    type Match,
    type Outcome,
    type Seat
} from '../src/table-match.ts';
import { scope } from '../src/table-participants.ts';

export const protocol = checkers.id + '.v' + checkers.version;

interface ActiveCourt {
    readonly match: Match<Position>;
    readonly seat: Seat | null;
    readonly ready: boolean;
    readonly roster: readonly Player[];
}

interface Player extends RallarGameParticipant {
    readonly principalId: string;
}

interface CourtSave {
    readonly id: string;
    readonly groupId: string;
    readonly roster: readonly Player[];
    readonly started: number;
    readonly paths: readonly (readonly string[])[];
    readonly resigned: Seat | null;
    readonly finished: number | null;
    readonly results: readonly JsonWireValue[];
}

export const checkersCourt: TemporaryGame<CourtSave> = {
    binding: { ...scope, namespace: scope.applicationId, storeName: checkers.id },
    materialize: () => null,
    decode: decodeSave,
    compute: computeTurn,
    view: toView
};

function computeCourt({ snapshot, state, now, sessionId, revision }: TemporaryGameTurn<CourtSave>): ActiveCourt {
    const { group, members, activeSessions } = snapshot;
    const destination = group.eventRoom?.destination;
    if (
        !destination || destination.activity !== checkers.id || !isSameGroupScope(scope, group) ||
        !isSameGroupRef(group, destination.room) || state && (state.id !== destination.matchId ||
                state.groupId !== group.groupId || revision !== state.paths.length + Number(state.resigned !== null))
    ) {
        throw new TypeError('Invalid Checkers assignment.');
    }
    const active = readRallarGameParticipants(snapshot, now).flatMap((player) => {
        const session = activeSessions.find((s) => s.sessionId === player.sessionId);
        const member = members.find((m) => m.principalId === session?.principalId);
        return member && member.guestLease?.courtSessionId === player.sessionId &&
                roomGuestAccessMode(group, member, now) === 'room'
            ? [{ ...player, principalId: member.principalId }]
            : [];
    }).sort((a, b) => a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0);
    const roster = state?.roster ?? active;
    const ready = active.length === 2 && active[0].principalId !== active[1].principalId && jsonEquals(roster, active);
    const seat = roster.findIndex((player) =>
        player.sessionId === sessionId && active.some((current) => jsonEquals(player, current))
    );
    const match = state ? replay(state) : createMatch(checkers, destination.matchId);
    return { ready, seat: seat === 0 || seat === 1 ? seat : null, roster, match };
}

function computeTurn(turn: TemporaryGameTurn<CourtSave>, action: JsonWireValue): Either<string, CourtSave> {
    const { ready, seat, roster, match } = computeCourt(turn);
    if (!ready || seat === null || match.result || !isApiJsonObject(action)) {
        return Either.ofLeft('Both assigned players must be present in an unfinished match.');
    }
    const paths = turn.state?.paths ?? [];
    const base = {
        id: match.id,
        groupId: turn.snapshot.group.groupId,
        roster,
        started: turn.state?.started ?? turn.now
    };
    if (hasExactKeys(action, ['resign']) && action.resign === true) {
        const resigned = resign(match, seat);
        return Either.ofRight(toSave({ ...base, paths, resigned: seat, finished: turn.now }, resigned.result));
    }
    if (!hasExactKeys(action, ['path']) || !isPath(action.path)) {
        return Either.ofLeft('Choose a legal move.');
    }
    const next = playTurn(checkers, match, { seat, action: action.path, id: match.id, revision: turn.revision });
    if (next === match) {
        return Either.ofLeft('Choose a legal move on your turn.');
    }
    return Either.ofRight(
        toSave(
            { ...base, paths: [...paths, action.path], resigned: null, finished: next.result ? turn.now : null },
            next.result
        )
    );
}

function toView(turn: TemporaryGameTurn<CourtSave>): CourtView {
    const { ready, seat, match } = computeCourt(turn);
    return { ready, seat, position: match.result ? { ...match.position, result: match.result } : match.position };
}

function toSave(game: Omit<CourtSave, 'results'>, outcome: Outcome | undefined): CourtSave {
    if (!outcome) {
        if (game.finished !== null) {
            throw new TypeError('Unexpected Checkers finish.');
        }
        return { ...game, results: [] };
    }
    if (game.finished === null || game.finished < game.started) {
        throw new TypeError('Invalid Checkers finish.');
    }
    const rows = game.roster.map(({ sessionId, principalId }, seat) => ({
        participantId: sessionId,
        principalId,
        sessionIds: [sessionId],
        metrics: { points: outcome.winner === seat ? 1 : 0 }
    }));
    const result = createRallarServerValidatedMatchResult({
        roomRef: { ...scope, groupId: game.groupId },
        protocol,
        matchId: game.id,
        resultId: game.id,
        authority: { kind: 'server', id: scope.applicationId, epoch: 1 },
        startedAtEpochMs: game.started,
        finishedAtEpochMs: game.finished,
        standings: deriveRallarMatchStandings({ rows }),
        summary: outcome
    });
    return { ...game, results: [encodeJsonWireValue(result)] };
}

function replay(game: Omit<CourtSave, 'results'>): Match<Position> {
    let match = createMatch(checkers, game.id);
    for (const action of game.paths) {
        const next = playTurn(checkers, match, {
            action,
            seat: match.position.side,
            id: game.id,
            revision: match.revision
        });
        if (next === match) {
            throw new TypeError('Invalid Checkers history.');
        }
        match = next;
    }
    if (game.resigned !== null && match.result) {
        throw new TypeError('Resignation after Checkers finish.');
    }
    return game.resigned === null ? match : resign(match, game.resigned);
}

function decodePlayer(raw: unknown): Player {
    const { sessionId, participationKey, principalId } = requireRecord(raw, 'Checkers player');
    requireString(sessionId, 'Session');
    requireString(principalId, 'Player');
    requireString(participationKey, 'Membership');
    return { sessionId, participationKey, principalId };
}

function decodeSave(raw: JsonWireValue, room: GroupRef): CourtSave {
    const { id, groupId, roster, started, paths, resigned, finished } = requireRecord(raw, 'Checkers save');
    requireString(id, 'Checkers match');
    requireEpoch(started, 'Checkers start');
    if (finished !== null) {
        requireEpoch(finished, 'Checkers finish');
    }
    if (
        !isSameGroupScope(scope, room) || groupId !== room.groupId || !Array.isArray(roster) || roster.length !== 2 ||
        !Array.isArray(paths) || !paths.every(isPath) || !(resigned === null || resigned === 0 || resigned === 1)
    ) {
        throw new TypeError('Invalid Checkers save.');
    }
    const players = roster.map(decodePlayer);
    const game: Omit<CourtSave, 'results'> = { id, groupId, roster: players, started, paths, resigned, finished };
    const saved = toSave(game, replay(game).result);
    if (
        players[0].sessionId >= players[1].sessionId || players[0].principalId === players[1].principalId ||
        !jsonEquals(saved, raw)
    ) {
        throw new TypeError('Inconsistent Checkers save.');
    }
    return saved;
}
