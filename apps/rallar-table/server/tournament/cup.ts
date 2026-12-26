import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import type { Seat } from '../../src/table-match.ts';
import {
    gameFor,
    isCupGame,
    type AssignmentView,
    type CupAssignment,
    type CupCommand,
    type CupState,
    type CupView
} from '../../src/tournament/cup.ts';
import { isComplete } from '../../src/tournament/draw.ts';
import {
    computeRoundTurn,
    createRoundMatch,
    isRoundPaused,
    toVisibleMatch,
    type RoundMatch
} from '../round-match.ts';
import type { Roster } from './compute-roster.ts';
import { computeDraw, createDraw } from './draw.ts';

export interface Cup extends CupState {
    readonly assignments: readonly Assignment[];
}

export interface Assignment extends CupAssignment {
    readonly play: RoundMatch;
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

const seats: readonly Seat[] = [0, 1];
const tables = [1, 2];

export function createCup(roster: Roster, game: NightGame, tableCount: number): Either<string, Cup> {
    if (!isCupGame(game)) {
        return Either.ofLeft('Choose Four in a Row or Checkers.');
    }
    if (!tables.includes(tableCount)) {
        return Either.ofLeft('Choose one or two tables.');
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
    if (['call', 'reschedule'].includes(command.type) && !access.actor.organizer) {
        return Either.ofLeft('Only the organizer can call or reschedule a match.');
    }
    if (command.type === 'call') {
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
    if (!resolveAllowed(assignment, access).includes(command.seat)) {
        return Either.ofLeft('You do not control this seat.');
    }
    const { ready, play, players } = assignment;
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
        return releaseAssignment(cup, assignment, winner === 'draw' ? winner : players[winner]);
    }
    return updateAssignment(cup, { ...assignment, play: next });
}

function callMatch(
    cup: Cup,
    { slot, attempt, station }: Extract<CupCommand, { type: 'call'; }>,
    access: CupAccess
): Either<string, Cup> {
    const match = cup.draw.matches.find((entry) => entry.slot === slot && entry.attempt === attempt);
    if (!match || isComplete(match)) {
        return Either.ofLeft('This match is no longer available.');
    }
    const [first, second] = match.players;
    if (first === null || second === null) {
        return Either.ofLeft('Wait for both players to advance.');
    }
    if (cup.assignments.some((entry) => entry.players.includes(first) || entry.players.includes(second))) {
        return Either.ofLeft('A player is already at a table.');
    }
    const table = tables.slice(0, cup.tableCount).find((id) => !cup.assignments.some((entry) => entry.table === id));
    if (!table) {
        return Either.ofLeft('Wait for a free table.');
    }
    if (station === null && ![first, second].every((id) => resolveOwner(id, access.roster))) {
        return Either.ofLeft('This pairing needs a shared station.');
    }
    if (
        station !== null &&
        (!access.stations.includes(station) || cup.assignments.some((entry) => entry.station === station))
    ) {
        return Either.ofLeft('This station is unavailable.');
    }
    const play = createRoundMatch(gameFor(cup, match), [access.roster.revision, slot, attempt].join('/'));
    const assignment: Assignment = { slot, attempt, table, station, players: [first, second], ready: [], play };
    return Either.ofRight({ ...cup, assignments: [...cup.assignments, assignment].sort((a, b) => a.table - b.table) });
}

function resolveOwner(id: number, roster: Roster) {
    return roster.entrants.find((player) => player.id === id)?.owner;
}

function resolveAllowed({ station, players }: Assignment, { stations, actor, roster }: CupAccess): readonly Seat[] {
    if (station !== null) {
        return actor.station === station && stations.includes(station) ? seats : [];
    }
    return actor.principalId === null
        ? []
        : seats.filter((seat) => resolveOwner(players[seat], roster) === actor.principalId);
}

function isPaused({ station, players, play }: Assignment, access: CupAccess) {
    if (station !== null) {
        return !access.stations.includes(station) || !access.online(station);
    }
    const connected = seats.filter((seat) => {
        const owner = resolveOwner(players[seat], access.roster);
        return owner && access.online(owner);
    });
    return isRoundPaused(play, connected, false);
}

function updateAssignment(cup: Cup, updated: Assignment): Either<string, Cup> {
    const assignments = cup.assignments.map((entry) => entry.slot === updated.slot ? updated : entry);
    return Either.ofRight({ ...cup, assignments });
}

function releaseAssignment(cup: Cup, assignment: Assignment, outcome: number | 'draw' | 'replay'): Either<string, Cup> {
    const { slot, attempt } = assignment;
    return computeDraw(cup.draw, { slot, attempt, outcome }).mapRight((draw) => ({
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
        const seat = allowed.length === 2 ? play.match.position.side : allowed[0] ?? null;
        const ready = assignment.ready.length;
        const started = ready === 2;
        const view = {
            ...toVisibleMatch(play.game, started ? play : undefined, seat),
            seat,
            ready,
            paused: started && isPaused(assignment, access),
            interrupted: false
        };
        return { ...publicAssignment, allowed, view };
    });
    return { game, tableCount, draw, assignments, mixedGames: cup.mixedGames };
}
