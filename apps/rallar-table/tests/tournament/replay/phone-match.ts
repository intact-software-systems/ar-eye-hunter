import { assert } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { Roster } from '../../../server/tournament/compute-roster.ts';
import {
    computeCup,
    createCup,
    type Cup,
    type CupAccess
} from '../../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../../server/tournament/decode-tournament-snapshot.ts';
import type { Seat } from '../../../src/table-match.ts';

const roster: Roster = {
    format: 'winner-stays',
    mixedGames: false,
    title: 'Cup',
    revision: 100,
    nextId: 3,
    entrants: [1, 2].map((id) => ({
        id,
        name: 'Player ' + id,
        owner: 'phone-' + id,
        present: true,
        publicName: false,
        claimant: null
    }))
};
const pair = { slot: 1, attempt: 1 };
export const observer: CupAccess = {
    roster,
    actor: { principalId: null, organizer: true, station: null },
    stations: [1],
    online: () => true
};
export const station: CupAccess = { ...observer, actor: { organizer: false, principalId: null, station: 1 } };
export const phones = roster.entrants.map(({ owner }) => ({
    ...observer,
    actor: { principalId: owner, organizer: false, station: null }
}));

export function startMatch(game: Cup['game'], shared = false) {
    const created = createCup(roster, game, 1);
    assert(created.right, created.left);
    const called = computeCup(created.right, { ...pair, type: 'call', station: shared ? 1 : null }, observer);
    assert(called.right, called.left);
    const first = computeCup(called.right, { ...pair, type: 'ready', seat: 0 }, shared ? station : phones[0]);
    assert(first.right, first.left);
    const second = computeCup(first.right, { ...pair, type: 'ready', seat: 1 }, shared ? station : phones[1]);
    assert(second.right, second.left);
    return second.right;
}

export function play(cup: Cup, seat: Seat, action: ApiJsonValue) {
    const { match } = cup.assignments[0].play!;
    const next = computeCup(
        cup,
        { ...pair, type: 'turn', seat, action, revision: match.revision, id: match.id },
        phones[seat]
    );
    assert(next.right, next.left);
    return next.right;
}

export function restart(cup: Cup, recorded: unknown = cup) {
    const saved = JSON.parse(JSON.stringify({ roster: { ...roster, revision: 200 }, cup: recorded }));
    const storage = { game: cup.game, lobbyId: 'cup', closesAt: 100000, tableCount: 1 };
    const recovered = decodeTournamentSnapshot(saved, storage);
    assert(recovered.cup);
    return recovered.cup;
}
