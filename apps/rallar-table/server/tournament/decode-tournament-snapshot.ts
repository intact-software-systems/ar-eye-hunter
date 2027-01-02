import {
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../../../../packages/shared/api/exact-object-decoding.ts';
import { jsonEquals } from '../../../../packages/shared/repository/state-utils.ts';

import { entrantLimit } from '../../src/tournament/roster.ts';
import type { Roster } from './compute-roster.ts';
import { createCup, type Assignment, type Cup } from './cup.ts';
import { decodeAssignment } from './decode-assignment.ts';
import { decodeDraw } from './decode-draw.ts';
import { isTournamentCommand } from './is-tournament-command.ts';
import type { TournamentSnapshot, TournamentStorage } from './tournament-journal.ts';

export function decodeTournamentSnapshot(value: unknown, storage: TournamentStorage): TournamentSnapshot {
    const snapshot = requireRecord(value, 'Tournament');
    requireExactKeys(snapshot, ['roster', 'cup'], 'Tournament');
    const roster = decodeRoster(snapshot.roster);
    if (snapshot.cup === null) {
        return { roster, cup: null };
    }
    const raw = requireRecord(snapshot.cup, 'Cup');
    const initial = createCup(roster, storage.game, storage.tableCount).right;
    if (!initial || !Array.isArray(raw.assignments) || raw.assignments.length > initial.tableCount) {
        throw new TypeError('Invalid cup configuration');
    }
    const draw = decodeDraw(raw.draw, initial.draw, roster.revision);
    const cup: Cup = { ...initial, draw, assignments: [] };
    const assignments: Assignment[] = [];
    for (const row of raw.assignments) {
        const previous = assignments.at(-1);
        const assignment = decodeAssignment(row, cup, roster);
        if (
            (previous && previous.table >= assignment.table) ||
            assignments.some((entry) =>
                entry.players.some((id) => assignment.players.includes(id)) ||
                (entry.station !== null && entry.station === assignment.station)
            )
        ) {
            throw new TypeError('Conflicting table assignments');
        }
        assignments.push(assignment);
    }
    const recovered = { ...cup, assignments };
    if (!jsonEquals(raw, recovered)) {
        throw new TypeError('Inconsistent tournament settings or game state');
    }
    return { roster, cup: recovered };
}

function decodeRoster(value: unknown): Roster {
    const roster = requireRecord(value, 'Roster');
    requireExactKeys(roster, ['revision', 'title', 'nextId', 'entrants', 'format', 'mixedGames'], 'Roster');
    requirePositiveInteger(roster.revision, 'Roster revision');
    requirePositiveInteger(roster.nextId, 'Next entrant');
    if (
        !isTournamentCommand({ type: 'format', format: roster.format, mixedGames: roster.mixedGames }) ||
        !isTournamentCommand({ type: 'create', title: roster.title }) || !Array.isArray(roster.entrants) ||
        roster.entrants.length > entrantLimit || roster.nextId > roster.revision
    ) {
        throw new TypeError('Invalid tournament roster');
    }
    let lastId = 0;
    const phones = new Set<string>();
    for (const entrant of roster.entrants) {
        const player = requireRecord(entrant, 'Entrant');
        requireExactKeys(player, ['id', 'name', 'publicName', 'present', 'owner', 'claimant'], 'Entrant');
        const { id, name, publicName, owner, claimant } = player;
        requirePositiveInteger(id, 'Entrant number');
        if (
            id <= lastId || id >= roster.nextId || !isTournamentCommand({ type: 'add', name, publicName }) ||
            typeof player.present !== 'boolean' || (owner !== null && claimant !== null)
        ) {
            throw new TypeError('Invalid tournament entrant');
        }
        lastId = id;
        const phone = owner ?? claimant;
        if (phone !== null) {
            requireString(phone, 'Phone owner');
            if (phones.has(phone)) {
                throw new TypeError('Duplicate phone owner');
            }
            phones.add(phone);
        }
    }
    return value as Roster;
}
