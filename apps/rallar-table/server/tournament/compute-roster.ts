import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { TournamentFormat } from '../../src/tournament/draw.ts';
import { entrantLimit, type RosterCommand } from '../../src/tournament/roster.ts';

interface Entrant {
    readonly id: number;
    readonly name: string;
    readonly publicName: boolean;
    readonly present: boolean;
    readonly owner: string | null;
    readonly claimant: string | null;
}

export interface Roster {
    readonly format: TournamentFormat;
    readonly mixedGames: boolean;
    readonly revision: number;
    readonly title: string;
    readonly nextId: number;
    readonly entrants: readonly Entrant[];
}

const restricted = 'Only the organizer can do that.';

export function computeRoster(
    roster: Roster | undefined,
    event: RoomEvent.View,
    command: Exclude<RosterCommand, { type: 'read'; }>
): Either<string, Roster> {
    const { principalId, isOrganizer } = event;
    if (
        !isOrganizer &&
        (command.type === 'format' || command.type === 'create' || command.type === 'add' ||
            command.type === 'attendance' ||
            command.type === 'approve' || command.type === 'reject')
    ) {
        return Either.ofLeft(restricted);
    }
    if (command.type === 'create') {
        return roster
            ? Either.ofLeft('Registration is already open.')
            : Either.ofRight({
                format: 'knockout',
                mixedGames: false,
                title: command.title,
                revision: 1,
                nextId: 1,
                entrants: []
            });
    }
    if (!roster) {
        return Either.ofLeft('Registration has not opened.');
    }
    if (command.type === 'format') {
        return Either.ofRight({
            ...roster,
            format: command.format,
            mixedGames: command.mixedGames,
            revision: roster.revision + 1
        });
    }
    const { entrants } = roster;
    const revision = roster.revision + 1;
    if (
        (command.type === 'claim' || command.type === 'register') &&
        entrants.some((player) => player.owner === principalId || player.claimant === principalId)
    ) {
        return Either.ofLeft('This phone already has an entry or a pending request.');
    }
    return 'id' in command
        ? computeEntrantChange({ ...roster, revision }, event, command)
        : addEntrant({ ...roster, revision }, principalId, command);
}

function addEntrant(
    roster: Roster,
    principalId: string,
    command: Extract<RosterCommand, { type: 'add' | 'register'; }>
): Either<string, Roster> {
    const { entrants, nextId } = roster;
    if (entrants.length >= entrantLimit) {
        return Either.ofLeft('Registration is full.');
    }
    const player = {
        id: nextId,
        name: command.name,
        publicName: command.publicName,
        present: true,
        owner: command.type === 'register' ? principalId : null,
        claimant: null
    };
    return Either.ofRight({ ...roster, nextId: nextId + 1, entrants: [...entrants, player] });
}

function computeEntrantChange(
    roster: Roster,
    { principalId, isOrganizer }: RoomEvent.View,
    command: Extract<RosterCommand, { id: number; }>
): Either<string, Roster> {
    const { entrants } = roster;
    const player = entrants.find((entry) => entry.id === command.id);
    if (!player) {
        return Either.ofLeft('This entry no longer exists.');
    }
    const mine = player.owner === principalId;
    let updated: Entrant;
    switch (command.type) {
        case 'withdraw':
            if (!isOrganizer && !mine) {
                return Either.ofLeft(restricted);
            }
            return Either.ofRight({ ...roster, entrants: entrants.filter((entry) => entry !== player) });
        case 'rename':
            if (!mine && (!isOrganizer || player.owner)) {
                return Either.ofLeft('Only the player can change this name.');
            }
            updated = { ...player, name: command.name, publicName: command.publicName };
            break;
        case 'attendance':
            updated = { ...player, present: command.present };
            break;
        case 'claim':
            if (player.owner || player.claimant) {
                return Either.ofLeft('Another phone already requested this entry.');
            }
            updated = { ...player, claimant: principalId };
            break;
        case 'approve':
        case 'reject':
            if (!player.claimant) {
                return Either.ofLeft('There is no pending phone request.');
            }
            updated = { ...player, owner: command.type === 'approve' ? player.claimant : null, claimant: null };
            break;
    }
    return Either.ofRight({
        ...roster,
        entrants: entrants.map((entry) => entry === player ? updated : entry)
    });
}
