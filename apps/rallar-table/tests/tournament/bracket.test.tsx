import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';
import { fourInARow } from '../../src/four-in-a-row/four-in-a-row.ts';
import { createMatch } from '../../src/table-match.ts';
import { Bracket } from '../../src/tournament/bracket.tsx';
import type { CupState } from '../../src/tournament/cup.ts';
import type { TournamentView } from '../../src/tournament/roster.ts';
import { Television } from '../../src/tournament/television.tsx';

const entrants = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    label: 'Player ' + (index + 1),
    personal: index < 4,
    mine: false,
    publicName: false,
    present: true,
    claim: null,
    requestedByMe: false
}));
const preview: CupState = {
    mixedGames: false,
    game: 'four-in-a-row',
    tableCount: 2,
    draw: createDraw(entrants.map((player) => player.id)).right!
};
const view: TournamentView = {
    format: 'knockout',
    mixedGames: false,
    revision: 1,
    title: 'Friday cup',
    mode: 'auto',
    showingInvitation: false,
    stations: [1],
    preview,
    cup: null,
    entrants
};

function render(tournament: TournamentView) {
    return renderToStaticMarkup(<Bracket view={tournament} organizer={true} submit={async () => true} />);
}

test('names that look like entrant codes cannot impersonate seats on the phone or TV', () => {
    const labels = ['Alex', '#1 · Alex', 'Alex', 'Cam', 'Alexandra Johnson', '#5 · Alexandra…', 'Bo', 'Ari'];
    const roster = entrants.map((entry, i) => ({ ...entry, label: labels[i], publicName: true }));
    const tournament = { ...view, entrants: roster, preview: null, cup: { ...preview, assignments: [], finishes: [] } };
    expect.soft(render(tournament)).toContain('#1 · Alex vs #2 · #1 · Alex');
    const tv = renderToStaticMarkup(<Television screen={{ view: tournament, mode: 'bracket', invitation: null }} />);
    expect.soft(tv).toContain('#2 · #1');
    expect.soft(tv).toContain('#5 · Alexandra…');
    expect(tv).toContain('#6 · #5');
});

test('shortened TV names retain their full entrant numbers', () => {
    const roster = entrants.slice(0, 2).map((entry, index) => ({
        ...entry,
        id: 123456781 + index,
        label: 'Alexandra Johnson',
        publicName: true
    }));
    const tournament = { ...view, entrants: roster, preview: null, cup: null };
    const tv = renderToStaticMarkup(<Television screen={{ view: tournament, mode: 'auto', invitation: null }} />);
    expect(tv).toContain('#123456781');
    expect(tv).toContain('#123456782');
});

test('a phone-only half of the draw can play its semifinal alongside the shared station', () => {
    expect(render(view)).toContain('about 20 minutes');
    const mixed = createDraw([1, 2, 5, 6, 3, 4, 7, 8]).right!;
    expect(render({ ...view, preview: { ...preview, draw: mixed } })).toContain('about 25 minutes');
});

test('the draw list follows the board through a pause and reconnection', () => {
    function liveMatch(paused: boolean) {
        return render({
            ...view,
            preview: null,
            cup: {
                ...preview,
                finishes: [],
                assignments: [{
                    slot: 1,
                    attempt: 1,
                    table: 1,
                    station: null,
                    players: [1, 2],
                    physical: null,
                    ready: [0, 1],
                    allowed: [],
                    view: {
                        game: 'four-in-a-row',
                        seat: null,
                        match: createMatch(fourInARow, 'match'),
                        ready: 2,
                        interrupted: false,
                        paused
                    }
                }]
            }
        });
    }
    expect(liveMatch(true)).toContain('Table 1 · Phones · Paused');
    expect(liveMatch(false)).toContain('Table 1 · Phones · Live');
});

test('the TV calls a known semifinal before a placeholder and keeps out-of-order results visible', () => {
    let draw = preview.draw;
    function finish(slot: number, outcome: number) {
        draw = computeDraw(draw, { slot, attempt: 1, outcome }).right!;
    }
    function broadcast(slot: number, players: readonly [number, number]) {
        const tournament: TournamentView = {
            ...view,
            preview: null,
            cup: {
                ...preview,
                draw,
                finishes: [],
                assignments: [{
                    slot,
                    attempt: 1,
                    table: 1,
                    station: null,
                    players,
                    physical: null,
                    ready: [],
                    allowed: [],
                    view: { game: 'four-in-a-row', seat: null, ready: 0, interrupted: false, paused: false }
                }]
            }
        };
        return renderToStaticMarkup(<Television screen={{ view: tournament, mode: 'auto', invitation: null }} />);
    }
    finish(2, 3);
    finish(3, 5);
    finish(4, 7);
    expect.soft(broadcast(1, [1, 2])).toContain('Next · Player 5 vs Player 7');
    finish(6, 7);
    finish(1, 2);
    expect(broadcast(5, [2, 3])).toContain('Player 2 won #1');
});
