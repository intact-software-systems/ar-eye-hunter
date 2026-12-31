import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import {
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../../../../packages/shared/api/exact-object-decoding.ts';

import * as FestivalFaces from '../../src/festival-faces/festival-faces.ts';
import * as LanternCase from '../../src/lantern-case/lantern-case.ts';
import { tiles } from '../../src/signal-runs/routes.ts';
import { createSignalRuns } from '../../src/signal-runs/signal-runs.ts';
import { createMatch } from '../../src/table-match.ts';
import {
    gameFor,
    physicalStatus,
    type PhysicalReport
} from '../../src/tournament/cup.ts';
import { isComplete } from '../../src/tournament/draw.ts';
import * as Waypoints from '../../src/waypoints/waypoints.ts';
import * as WordFerries from '../../src/word-ferries/word-ferries.ts';
import {
    computeRoundTurn,
    createRoundMatch,
    type RoundMatch
} from '../round-match.ts';
import type { Roster } from './compute-roster.ts';
import type { Assignment, Cup } from './cup.ts';
import { createPhysicalReport } from './physical.ts';
import { toRecordedAction, toRecordedDie } from './to-recorded-action.ts';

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
    const match = requireRecord(value.match, 'Match');
    const { id, history } = match;
    requireString(id, 'Match ID');
    const revision = Number(id.split('/')[0]);
    requirePositiveInteger(revision, 'Match start');
    if (
        id !== [revision, binding.slot, binding.attempt].join('/') || !Array.isArray(history) ||
        revision + history.length >= binding.revision || (!binding.started && history.length > 0)
    ) {
        throw new TypeError('Invalid tournament match');
    }
    const privateMoves = game === 'lantern-case' || game === 'mist-patrol' || game === 'festival-faces';
    const orders = privateMoves ? requireRecord(match.position, 'Private position').orders : history;
    if (!Array.isArray(orders) || orders.length !== history.length) {
        throw new TypeError('Invalid order count');
    }
    let play = decodeOpening(game, match.position, id);
    for (const [revision, move] of history.entries()) {
        requireString(move, 'Move');
        const action = privateMoves
            ? orders[revision]
            : toRecordedAction(game, move);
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

function decodeOpening(game: Cup['game'], value: unknown, id: string): RoundMatch {
    const seats = [0, 1] as const;
    if (game === 'lantern-case') {
        const deal = decodeDeal(value, LanternCase.isDeal);
        return { game, match: createMatch(LanternCase.createLanternCase(seats, deal), id) };
    }
    if (game === 'word-ferries') {
        const deal = decodeDeal(value, WordFerries.isDeal);
        return { game, match: createMatch(WordFerries.createWordFerries(seats, deal), id) };
    }
    if (game === 'waypoints') {
        const deal = decodeDeal(value, Waypoints.isDeal);
        return { game, match: createMatch(Waypoints.createWaypoints(seats, deal), id) };
    }
    if (game === 'festival-faces') {
        const deal = decodeDeal(value, FestivalFaces.isDeal);
        return { game, match: createMatch(FestivalFaces.createFestivalFaces(seats, deal), id) };
    }
    if (game !== 'signal-runs') {
        return createRoundMatch(game, id);
    }
    const { deal } = requireRecord(value, 'Position');
    if (!Array.isArray(deal) || deal.length !== tiles.length || !tiles.every((tile) => deal.includes(tile))) {
        throw new TypeError('Invalid signal deal');
    }
    return { game: 'signal-runs', match: createMatch(createSignalRuns(seats, () => deal), id) };
}

function decodeDeal<Deal>(position: unknown, isDeal: (value: unknown) => value is Deal) {
    const { deal } = requireRecord(position, 'Position');
    if (!isDeal(deal)) {
        throw new TypeError('Invalid tournament deal');
    }
    return () => deal;
}
