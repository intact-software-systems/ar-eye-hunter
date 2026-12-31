import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import {
    gameFor,
    isCupGame,
    type AssignmentView,
    type CupAssignment,
    type CupCommand,
    type CupState,
    type CupView
} from '../../src/tournament/cup.ts';
import {
    computeRoundTurn,
    toVisibleMatch,
    type RoundMatch
} from '../round-match.ts';
import {
    callMatch,
    finishes,
    isPaused,
    resolveAllowed,
    tables
} from './call-match.ts';
import type { Roster } from './compute-roster.ts';
import { computeDraw, createDraw } from './draw.ts';
import { computePhysicalReport } from './physical.ts';

export interface Cup extends CupState {
    readonly assignments: readonly Assignment[];
    readonly [finishes]?: readonly AssignmentView[];
}

export interface Assignment extends CupAssignment {
    readonly play: RoundMatch | null;
}

export interface CupActor {
    readonly principalId: string | null;
    readonly organizer: boolean;
    readonly station: 1 | 2 | null;
}

export interface CupAccess {
    readonly actor: CupActor;
    readonly roster: Roster;
    readonly stations: readonly (1 | 2)[];
    online(id: string | number): boolean;
}

interface DigitalAction {
    readonly cup: Cup;
    readonly assignment: Assignment;
    readonly command: Extract<CupCommand, { type: 'ready' | 'turn'; }>;
    readonly access: CupAccess;
}

const gamesWithFinalBoards: readonly NightGame[] = [
    'mist-patrol',
    'signal-runs',
    'harbor-tiles',
    'sugoroku',
    'black-hole',
    'stigespill',
    'stigespill-tactical'
];

export function createCup(roster: Roster, game: NightGame, tableCount: number): Either<string, Cup> {
    if (!isCupGame(game)) {
        return Either.ofLeft(
            'Choose Mist Patrol, Signal Runs, Harbor Tiles, Sugoroku, Black Hole, Stigespill Classic, Stigespill Tactical, Four in a Row or Checkers.'
        );
    }
    if (!tables.includes(tableCount)) {
        return Either.ofLeft('Choose one or two tables.');
    }
    if (roster.mixedGames && roster.entrants.length < 3) {
        return Either.ofLeft('Alternating games requires at least three players.');
    }
    if (roster.entrants.some((player) => !player.present || player.claimant !== null)) {
        return Either.ofLeft('Check attendance and resolve outstanding phone requests first.');
    }
    return createDraw(roster.entrants.map((player) => player.id), roster.format).mapRight((draw) => ({
        game,
        tableCount,
        draw,
        mixedGames: roster.mixedGames,
        assignments: []
    }));
}

export function computeCup(cup: Cup, command: CupCommand, access: CupAccess): Either<string, Cup> {
    if (['call', 'physical', 'witness', 'reschedule'].includes(command.type) && !access.actor.organizer) {
        return Either.ofLeft('Only the organizer can call, witness or reschedule a match.');
    }
    if (command.type === 'call' || command.type === 'physical') {
        return callMatch(cup, command, access);
    }
    const assignment = cup.assignments.find((entry) =>
        entry.slot === command.slot && entry.attempt === command.attempt
    );
    if (!assignment) {
        return Either.ofLeft('This assignment has ended.');
    }
    if (command.type === 'reschedule') {
        return releaseAssignment(cup, assignment, 'replay');
    }
    if (command.type !== 'witness' && !resolveAllowed(assignment, access).includes(command.seat)) {
        return Either.ofLeft('You do not control this seat.');
    }
    if (command.type === 'report' && assignment.physical?.reports[command.seat] === command.outcome) {
        return Either.ofRight(cup);
    }
    if (command.type === 'report' || command.type === 'witness') {
        const result = computePhysicalReport(assignment, command);
        if (result.right === undefined) {
            return Either.ofLeft(result.left!);
        }
        return typeof result.right === 'object'
            ? updateAssignment(cup, { ...assignment, physical: result.right })
            : releaseAssignment(cup, assignment, result.right);
    }
    return playDigital({ cup, assignment, command, access });
}

function playDigital({ cup, assignment, command, access }: DigitalAction): Either<string, Cup> {
    const { ready, play, players } = assignment;
    if (!play) {
        return Either.ofLeft('Report this result at the physical table.');
    }
    if (command.type === 'ready') {
        if (ready.includes(command.seat)) {
            return Either.ofRight(cup);
        }
        return updateAssignment(cup, { ...assignment, ready: [...ready, command.seat].sort() });
    }
    if (ready.length < 2 || isPaused(assignment, access)) {
        return Either.ofLeft('Wait for both players to be ready and connected.');
    }
    const next = computeRoundTurn(play, command);
    if (next.match === play.match) {
        return Either.ofLeft('That move is no longer available.');
    }
    if (next.match.result) {
        const { winner } = next.match.result;
        const outcome = winner === 'draw' ? winner : players[winner];
        const released = releaseAssignment(cup, assignment, outcome);
        if (!gamesWithFinalBoards.includes(next.game)) {
            return released;
        }
        const { play: _play, ...details } = assignment;
        const finish: AssignmentView = {
            ...details,
            allowed: [],
            view: { ...toVisibleMatch(next.game, next, null), seat: null, ready: 2, paused: false, interrupted: false }
        };
        return released.mapRight((updated) => ({
            ...updated,
            [finishes]: [...(cup[finishes] ?? []), finish].sort((a, b) => a.table - b.table)
        }));
    }
    return updateAssignment(cup, { ...assignment, play: next });
}

function updateAssignment(cup: Cup, updated: Assignment): Either<string, Cup> {
    const assignments = cup.assignments.map((entry) => entry.slot === updated.slot ? updated : entry);
    return Either.ofRight({ ...cup, assignments });
}

function releaseAssignment(cup: Cup, assignment: Assignment, outcome: number | 'draw' | 'replay'): Either<string, Cup> {
    const { slot, attempt } = assignment;
    const evidence = assignment.physical ? 'physical' : 'digital';
    return computeDraw(cup.draw, { slot, attempt, outcome }, evidence).mapRight((draw) => ({
        ...cup,
        draw,
        assignments: cup.assignments.filter((entry) => entry !== assignment)
    }));
}

export function toCupView(cup: Cup, access: CupAccess): CupView {
    const { game, tableCount, draw } = cup;
    const assignments = cup.assignments.map((assignment): AssignmentView => {
        const { play, ...publicAssignment } = assignment;
        const allowed = resolveAllowed(assignment, access);
        const seat = play && allowed.length === 2 ? play.match.position.side : allowed[0] ?? null;
        const ready = assignment.ready.length;
        const started = play && ready === 2;
        const view = {
            ...toVisibleMatch(
                play?.game ?? gameFor(cup, draw.matches[assignment.slot - 1]),
                started ? play : undefined,
                seat
            ),
            seat,
            ready,
            paused: !!started && isPaused(assignment, access),
            interrupted: false
        };
        return { ...publicAssignment, allowed, view };
    });
    return { game, tableCount, draw, assignments, finishes: cup[finishes] ?? [], mixedGames: cup.mixedGames };
}
