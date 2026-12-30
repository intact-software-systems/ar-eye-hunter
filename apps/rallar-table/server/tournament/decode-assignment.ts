import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import {
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../../../../packages/shared/api/exact-object-decoding.ts';

import { labels } from '../../src/black-hole/black-hole.ts';
import { roll } from '../../src/stigespill/stigespill.ts';
import {
    gameFor,
    physicalStatus,
    type PhysicalReport
} from '../../src/tournament/cup.ts';
import { isComplete } from '../../src/tournament/draw.ts';
import { computeRoundTurn, createRoundMatch } from '../round-match.ts';
import type { Roster } from './compute-roster.ts';
import type { Assignment, Cup } from './cup.ts';
import { createPhysicalReport } from './physical.ts';

export function decodeAssignment(value: unknown, cup: Cup, roster: Roster): Assignment {
    const { slot, attempt, table, station, ready, play, physical } = requireRecord(value, 'Assignment');
    requirePositiveInteger(slot, 'Slot');
    requirePositiveInteger(table, 'Table');
    const match = cup.draw.matches[slot - 1];
    if (
        !match || isComplete(match) || attempt !== match.attempt ||
        table > cup.tableCount ||
        (station !== null && station !== 1 && station !== 2)
    ) {
        throw new TypeError('Invalid table assignment');
    }
    const [first, second] = match.players;
    if (
        first === null || second === null ||
        (play !== null && station === null &&
            !match.players.every((id) => roster.entrants.find((player) => player.id === id)?.owner))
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
    if (play === null) {
        if (station !== null || ready.length) {
            throw new TypeError('Unexpected device assignment');
        }
        const players: readonly [number, number] = [first, second];
        const report = decodeReport(physical, players, roster);
        return { slot, attempt: match.attempt, table, station, players, ready, physical: report, play: null };
    }
    if (!isApiJsonObject(play)) {
        throw new TypeError('Missing match');
    }
    return {
        physical: null,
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
        const action = toAction(game, move);
        play = computeRoundTurn(
            play,
            { seat: play.match.position.side, id, revision, action },
            () => toRecordedDie(move)
        );
        if (play.match.result || play.match.revision !== revision + 1) {
            throw new TypeError('Invalid active match history');
        }
    }
    return play;
}

function toAction(game: Cup['game'], move: string) {
    switch (game) {
        case 'harbor-tiles':
            return move.split(' · ')[1];
        case 'sugoroku': {
            const [, verb, route] = move.split(' ');
            if (verb === 'rolled') {
                return 'roll';
            }
            if (verb === 'took' && (route === 'River' || route === 'Ridge')) {
                return route.toLowerCase();
            }
            throw new TypeError('Invalid Sugoroku move');
        }
        case 'stigespill':
        case 'stigespill-tactical': {
            const [, verb, number] = move.split(' ');
            if (verb === 'rolled') {
                return roll;
            }
            if (verb === 'pawn' && (number === '1' || number === '2')) {
                return Number(number) - 1;
            }
            throw new TypeError('Invalid Stigespill move');
        }
        case 'black-hole':
            return labels.indexOf(move.split(' · ')[1]);
        case 'checkers':
            return move.split('–');
        case 'four-in-a-row':
            return Number(move) - 1;
    }
}

function toRecordedDie(move: string) {
    const face = move.split(' ')[2];
    if (!/^[1-6]$/.test(face)) {
        throw new TypeError('Invalid recorded die');
    }
    return Number(face);
}

function decodeReport(value: unknown, players: readonly [number, number], roster: Roster): PhysicalReport {
    const { reports } = requireRecord(value, 'Physical report');
    if (
        !Array.isArray(reports) || reports.length !== 2 ||
        reports.some((entry) => entry !== null && entry !== 'draw' && !players.includes(entry))
    ) {
        throw new TypeError('Invalid physical report');
    }
    const result: PhysicalReport = { ...createPhysicalReport(players, roster), reports: [reports[0], reports[1]] };
    if (!result.needsWitness && physicalStatus(result) === 'agreed') {
        throw new TypeError('Already agreed');
    }
    return result;
}
