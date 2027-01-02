import {
    assert,
    expect,
    test
} from 'vitest';

import { chessFinishes } from '../../../fixtures/chess-finishes.ts';
import { toCupView } from '../../../server/tournament/cup.ts';
import {
    observer,
    play,
    restart,
    startMatch
} from './phone-match.ts';

test.each(chessFinishes)('$game resumes a phone match before mate and refuses changed notation or position', ({ game, actions, winner, reason }) => {
    let cup = startMatch(game);
    for (const [revision, action] of actions.slice(0, -1).entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, action);
    }
    const [assignment] = cup.assignments;
    const active = assignment.play;
    assert(active);
    const { match } = active;
    const changed = game === 'xiangqi' ? { adjudication: {} } : { repetitions: [] };
    for (
        const fields of [
            { history: [actions[0] + '!', ...match.history.slice(1)] },
            { position: { ...match.position, ...changed } }
        ]
    ) {
        const altered = { ...active, match: { ...match, ...fields } };
        expect(() => restart(cup, { ...cup, assignments: [{ ...assignment, play: altered }] })).toThrow(TypeError);
    }
    const restored = restart(cup);
    expect(restored.assignments).toEqual(cup.assignments);
    const finished = play(restored, winner, actions.at(-1)!);
    expect(toCupView(finished, observer).finishes[0].view.match).toMatchObject({
        history: actions,
        result: { winner, reason }
    });
});

test.each(
    [
        { game: 'chess', cycle: 'Nf3 Nf6 Ng1 Ng8', repeats: 2, reason: 'Threefold repetition' },
        { game: 'shogi', cycle: '5i5h 5a5b 5h5i 5b5a', repeats: 3, reason: 'Fourfold repetition' },
        { game: 'xiangqi', cycle: 'b0c2 b9c7 c2b0 c7b9', repeats: 15, reason: 'No progress' }
    ] as const
)('$game restores its draw counters before ordering a swapped replay', ({ game, cycle, repeats, reason }) => {
    let cup = startMatch(game);
    const moves = Array<string>(repeats).fill(cycle).join(' ').split(' ');
    for (const [revision, action] of moves.entries()) {
        if (revision === moves.length - 1) {
            cup = restart(cup);
        }
        cup = play(cup, revision % 2 ? 1 : 0, action);
    }
    expect(toCupView(cup, observer).finishes[0].view.match?.result).toEqual({ winner: 'draw', reason });
    expect(restart(cup).draw.matches[0]).toMatchObject({ attempt: 2, players: [2, 1] });
});
