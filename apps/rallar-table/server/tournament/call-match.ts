import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Seat } from '../../src/table-match.ts';
import { gameFor, type CupCommand } from '../../src/tournament/cup.ts';
import { isComplete } from '../../src/tournament/draw.ts';
import { createRoundMatch, isRoundPaused } from '../round-match.ts';
import type { Roster } from './compute-roster.ts';
import type { Assignment, Cup, CupAccess } from './cup.ts';
import { createPhysicalReport } from './physical.ts';

// Symbols travel with immutable cup updates but stay out of the journal’s JSON snapshot.
export const finishes = Symbol('released boards');
export const tables: readonly number[] = [1, 2];
const seats: readonly Seat[] = [0, 1];

export function callMatch(
    cup: Cup,
    command: Extract<CupCommand, { type: 'call' | 'physical'; }>,
    access: CupAccess
): Either<string, Cup> {
    const { slot, attempt } = command;
    const station = command.type === 'call' ? command.station : null;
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
    if (
        command.type === 'call' && station === null && ![first, second].every((id) => resolveOwner(id, access.roster))
    ) {
        return Either.ofLeft('This pairing needs a shared station.');
    }
    if (
        station !== null &&
        (!access.stations.includes(station) || cup.assignments.some((entry) => entry.station === station))
    ) {
        return Either.ofLeft('This station is unavailable.');
    }
    const players: readonly [number, number] = [first, second];
    const physical = command.type === 'physical' ? createPhysicalReport(players, access.roster) : null;
    const play = physical
        ? null
        : createRoundMatch(gameFor(cup, match), [access.roster.revision, slot, attempt].join('/'));
    const assignment: Assignment = { slot, attempt, table, station, players, ready: [], play, physical };
    const assignments = [...cup.assignments, assignment].sort((a, b) => a.table - b.table);
    const { [finishes]: released, ...state } = cup;
    const remaining = released?.filter((finish) =>
        finish.table !== table && finish.slot !== slot && (station === null || finish.station !== station)
    );
    return Either.ofRight(
        remaining?.length ? { ...cup, assignments, [finishes]: remaining } : { ...state, assignments }
    );
}

function resolveOwner(id: number, roster: Roster) {
    return roster.entrants.find((player) => player.id === id)?.owner;
}

export function resolveAllowed(
    { station, players, physical }: Assignment,
    { stations, actor, roster }: CupAccess
): readonly Seat[] {
    if (station !== null) {
        return actor.station === station && stations.includes(station) ? seats : [];
    }
    return actor.principalId === null
        ? []
        : seats.filter((seat) => {
            const owner = resolveOwner(players[seat], roster);
            return owner === actor.principalId || (physical !== null && owner === null && actor.organizer);
        });
}

export function isPaused({ station, players, play }: Assignment, access: CupAccess) {
    if (station !== null) {
        return !access.stations.includes(station) || !access.online(station);
    }
    const connected = seats.filter((seat) => {
        const owner = resolveOwner(players[seat], access.roster);
        return owner && access.online(owner);
    });
    return isRoundPaused(play ?? undefined, connected, false);
}
