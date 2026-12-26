import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import {
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../../../../packages/shared/api/exact-object-decoding.ts';

import { gameFor } from '../../src/tournament/cup.ts';
import { isComplete } from '../../src/tournament/draw.ts';
import { computeRoundTurn, createRoundMatch } from '../round-match.ts';
import type { Roster } from './compute-roster.ts';
import type { Assignment, Cup } from './cup.ts';

export function decodeAssignment(value: unknown, cup: Cup, roster: Roster): Assignment {
    const { slot, attempt, table, station, ready, play } = requireRecord(value, 'Assignment');
    requirePositiveInteger(slot, 'Slot');
    requirePositiveInteger(table, 'Table');
    const match = cup.draw.matches[slot - 1];
    if (
        !isApiJsonObject(play) || !match || isComplete(match) || attempt !== match.attempt ||
        table > cup.tableCount ||
        (station !== null && station !== 1 && station !== 2)
    ) {
        throw new TypeError('Invalid table assignment');
    }
    const [first, second] = match.players;
    if (
        first === null || second === null ||
        (station === null && !match.players.every((id) => roster.entrants.find((player) => player.id === id)?.owner))
    ) {
        throw new TypeError('Invalid assigned players');
    }
    if (
        !Array.isArray(ready) || ready.length > 2 ||
        !ready.every((seat, index) => seat === 1 || (seat === 0 && index === 0)) ||
        (ready.length === 2 && ready[0] !== 0)
    ) {
        throw new TypeError('Invalid ready seats');
    }
    return {
        slot,
        attempt: match.attempt,
        table,
        station,
        players: [first, second],
        ready,
        play: decodePlay(play, gameFor(cup, match), {
            slot,
            attempt: match.attempt,
            revision: roster.revision,
            started: ready.length === 2
        })
    };
}

interface MatchBinding {
    readonly slot: number;
    readonly attempt: number;
    readonly revision: number;
    readonly started: boolean;
}

function decodePlay(value: ApiJsonObject, game: Cup['game'], binding: MatchBinding) {
    const { match } = value;
    const { id, history } = requireRecord(match, 'Match');
    requireString(id, 'Match ID');
    const revision = Number(id.split('/')[0]);
    requirePositiveInteger(revision, 'Match start');
    if (
        id !== [revision, binding.slot, binding.attempt].join('/') || !Array.isArray(history) ||
        revision + history.length >= binding.revision || (!binding.started && history.length > 0)
    ) {
        throw new TypeError('Invalid tournament match');
    }
    let play = createRoundMatch(game, id);
    for (const [revision, move] of history.entries()) {
        requireString(move, 'Move');
        const action = game === 'checkers' ? move.split('–') : Number(move) - 1;
        play = computeRoundTurn(play, { seat: play.match.position.side, id, revision, action });
        if (play.match.result || play.match.revision !== revision + 1) {
            throw new TypeError('Invalid active match history');
        }
    }
    return play;
}
