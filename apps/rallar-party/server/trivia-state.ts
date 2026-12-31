import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { createRallarGameRematch, isRallarGameRematch, type RallarGameRematch } from '@shared/rallar-game/rematch.ts';
import type { RallarServerValidatedMatchResult } from '@shared/rallar-match/types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { capacity, letters, triviaProtocol, type Letter, type TriviaStanding } from '../trivia.ts';
import { computeTriviaStandings } from './compute-trivia-standings.ts';
import { pilotPack } from './pilot-pack.ts';

export const names = ['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'] as const;

interface TriviaPlayer {
    readonly sessionId: string;
    readonly principalId?: string;
    readonly alias: string;
    readonly answers: readonly (Letter | null)[];
}

export interface TriviaState {
    readonly roomRef: GroupRef;
    readonly matchId: string;
    readonly courtOccurrence?: number;
    readonly pack: string;
    readonly started: number;
    readonly position: number;
    readonly opens: number;
    readonly closes: number;
    readonly players: readonly TriviaPlayer[];
    readonly closed: boolean;
    readonly standings: readonly TriviaStanding[];
    readonly result: RallarServerValidatedMatchResult<string> | null;
    readonly rematch: RallarGameRematch | null;
}

const stateFields = [
    'roomRef',
    'matchId',
    'pack',
    'started',
    'position',
    'opens',
    'closes',
    'players',
    'closed',
    'standings',
    'result',
    'rematch'
];

export function closeQuestion(state: TriviaState): TriviaState {
    const players = state.players.map((player) =>
        player.answers.length === state.position
            ? player
            : { ...player, answers: [...player.answers, null] }
    );
    const { ranked, standings } = computeTriviaStandings(pilotPack.questions.slice(0, state.position), players);
    const closed = { ...state, players, closed: true, standings };
    if (state.position < pilotPack.questions.length) {
        return closed;
    }
    const result = createRallarServerValidatedMatchResult({
        authority: { kind: 'server', id: 'trivia', epoch: 1 },
        protocol: triviaProtocol,
        matchId: state.matchId,
        resultId: state.matchId,
        roomRef: state.roomRef,
        startedAtEpochMs: state.started,
        finishedAtEpochMs: state.closes,
        summary: state.pack,
        standings: ranked.map(({ participantId, sessionIds, metrics, rank, tieGroup }) => {
            const player = players.find((row) => row.alias === participantId)!;
            return player.principalId
                ? {
                    participantId: player.sessionId,
                    principalId: player.principalId,
                    sessionIds: [player.sessionId],
                    metrics,
                    rank,
                    tieGroup
                }
                : { participantId, sessionIds, metrics, rank, tieGroup };
        })
    });
    if (state.courtOccurrence) {
        return { ...closed, result };
    }
    const rematch = createRallarGameRematch({
        completedGameId: state.matchId,
        settingsKey: state.pack,
        participantSessionIds: players.map((player) => player.sessionId),
        capacity
    });
    if (!rematch.right) {
        throw new Error('Invalid completed roster');
    }
    return { ...closed, result, rematch: rematch.right };
}

export function decodeTriviaState(raw: JsonWireValue, expectedRoom: GroupRef): TriviaState {
    const value = requireRecord(raw, 'Trivia');
    const { courtOccurrence } = value;
    if (courtOccurrence !== undefined) {
        requirePositiveInteger(courtOccurrence, 'Court occurrence');
    }
    requireExactKeys(value, [
        ...stateFields,
        ...(courtOccurrence ? ['courtOccurrence'] : [])
    ], 'Trivia');
    const { matchId, started, position, opens, closes, closed, pack } = value;
    requireString(matchId, 'Match');
    requirePositiveInteger(position, 'Question');
    requireEpoch(started, 'Start');
    requireEpoch(opens, 'Opening');
    requireEpoch(closes, 'Deadline');
    const roomRef = decodeExactGroupRef(value.roomRef, 'Room');
    if (
        !isSameGroupRef(roomRef, expectedRoom) || pack !== pilotPack.version ||
        position > pilotPack.questions.length ||
        typeof closed !== 'boolean' || !Array.isArray(value.players) || value.players.length < 2 ||
        value.players.length > capacity || (courtOccurrence && value.players.length !== capacity) ||
        opens < started || closes !== opens + 20000
    ) {
        throw new TypeError('Invalid Trivia game');
    }
    const players = decodeRoster(value.players, { position, closed, court: !!courtOccurrence });
    const base: TriviaState = {
        ...(courtOccurrence && { courtOccurrence }),
        roomRef,
        matchId,
        pack,
        position,
        started,
        opens,
        closes,
        players,
        closed,
        result: null,
        rematch: null,
        standings: []
    };
    const { rematch } = value;
    const expected = base.closed ? closeQuestion(base) : base;
    if (
        !jsonEquals(expected.standings, value.standings) || !jsonEquals(expected.result, value.result) ||
        (expected.rematch
            ? !isRallarGameRematch(rematch, capacity) || rematch.completedGameId !== matchId ||
                rematch.settingsKey !== pack
            : rematch !== null)
    ) {
        throw new TypeError('Invalid Trivia result');
    }
    return { ...expected, rematch: rematch as RallarGameRematch | null };
}

interface TriviaProgress {
    readonly position: number;
    readonly closed: boolean;
    readonly court: boolean;
}

function decodeRoster(roster: readonly JsonWireValue[], progress: TriviaProgress): readonly TriviaPlayer[] {
    const players = roster.map((player) => decodePlayer(player, progress));
    if (
        new Set(players.map((player) => player.sessionId)).size !== players.length ||
        (progress.court && new Set(players.map((player) => player.principalId)).size !== capacity) ||
        players.some((player, index) => player.alias !== names[index])
    ) {
        throw new TypeError('Duplicate Trivia player');
    }
    return players;
}

function decodePlayer(raw: unknown, { position, closed, court }: TriviaProgress): TriviaPlayer {
    const player = requireRecord(raw, 'Trivia player');
    requireExactKeys(player, ['alias', 'sessionId', 'answers', ...(court ? ['principalId'] : [])], 'Trivia player');
    const { alias, sessionId, answers } = player;
    requireString(alias, 'Alias');
    requireString(sessionId, 'Session');
    if (
        !Array.isArray(answers) || answers.length > position || answers.length < position - Number(!closed) ||
        !closed && answers[position - 1] === null
    ) {
        throw new TypeError('Invalid answer count');
    }
    const { principalId } = player;
    if (court) {
        requireString(principalId, 'Court player');
    }
    return {
        ...(typeof principalId === 'string' && { principalId }),
        alias,
        sessionId,
        answers: answers.map((value) => value === null ? null : requireOneOf(value, letters, 'Answer'))
    };
}
