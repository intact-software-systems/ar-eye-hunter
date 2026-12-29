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

import { capacity, letters, type Letter, type TriviaStanding } from '../trivia.ts';
import { computeTriviaStandings } from './compute-trivia-standings.ts';
import { pilotPack } from './pilot-pack.ts';

export const names = ['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'] as const;

interface TriviaPlayer {
    readonly sessionId: string;
    readonly alias: string;
    readonly answers: readonly (Letter | null)[];
}

export interface TriviaState {
    readonly roomRef: GroupRef;
    readonly matchId: string;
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
        protocol: 'trivia',
        matchId: state.matchId,
        resultId: state.matchId,
        roomRef: state.roomRef,
        startedAtEpochMs: state.started,
        finishedAtEpochMs: state.closes,
        summary: state.pack,
        standings: ranked.map(({ participantId, sessionIds, metrics, rank, tieGroup }) => ({
            participantId,
            sessionIds,
            metrics,
            rank,
            tieGroup
        }))
    });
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
    requireExactKeys(value, [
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
    ], 'Trivia');
    const { matchId, started, position, opens, closes, closed, pack, rematch } = value;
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
        value.players.length > capacity ||
        opens < started || closes !== opens + 20000
    ) {
        throw new TypeError('Invalid Trivia game');
    }
    const players = value.players.map((player) => decodePlayer(player, position, closed));
    if (
        new Set(players.map((player) => player.sessionId)).size !== players.length ||
        players.some((player, index) => player.alias !== names[index])
    ) {
        throw new TypeError('Duplicate Trivia player');
    }
    const base: TriviaState = {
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
    const expected = closed ? closeQuestion(base) : base;
    if (
        !jsonEquals(expected.standings, value.standings) || !jsonEquals(expected.result, value.result) ||
        (expected.result
            ? !isRallarGameRematch(rematch, capacity) || rematch.completedGameId !== matchId ||
                rematch.settingsKey !== pack
            : rematch !== null)
    ) {
        throw new TypeError('Invalid Trivia result');
    }
    return { ...expected, rematch: rematch as RallarGameRematch | null };
}

function decodePlayer(raw: unknown, position: number, closed: boolean): TriviaPlayer {
    const player = requireRecord(raw, 'Trivia player');
    requireExactKeys(player, ['alias', 'sessionId', 'answers'], 'Trivia player');
    const { alias, sessionId, answers } = player;
    requireString(alias, 'Alias');
    requireString(sessionId, 'Session');
    if (
        !Array.isArray(answers) || answers.length > position || answers.length < position - Number(!closed) ||
        !closed && answers[position - 1] === null
    ) {
        throw new TypeError('Invalid answer count');
    }
    return {
        alias,
        sessionId,
        answers: answers.map((value) => value === null ? null : requireOneOf(value, letters, 'Answer'))
    };
}
