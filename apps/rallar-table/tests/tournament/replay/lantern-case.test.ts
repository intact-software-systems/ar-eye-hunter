import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { solution } from '../../../src/lantern-case/evidence.ts';
import { observer, phones, play, restart, startMatch } from './phone-match.ts';

test('recovers sealed conclusions and private notes and rewards the first correct investigator with fewer leads', () => {
    let cup = startMatch('lantern-case');
    const assigned = cup.assignments[0].play;
    assert(assigned?.game === 'lantern-case');
    const { deal } = assigned.match.position;
    const [answer] = solution(deal);
    cup = restart(play(play(cup, 0, answer), 1, 0));
    expect(toCupView(cup, phones[1]).assignments[0].view.match?.position).toMatchObject({ notes: [{ lead: 0, values: deal[0] }] });
    expect(toCupView(cup, phones[0]).assignments[0].view.match?.position).toMatchObject({ notes: [], correct: [] });
    const saved = cup.assignments[0].play!;
    const match = { ...saved.match, position: { ...saved.match.position, orders: [answer, 99] } };
    const bad = { ...cup.assignments[0], play: { ...saved, match } };
    expect(() => restart(cup, { ...cup, assignments: [bad] })).toThrow(TypeError);
    cup = play(cup, 1, answer);
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 0 }, position: { answer, notes: [], correct: [true, true] } });
    expect(JSON.stringify(view)).not.toMatch(/"deal"|"orders"|"seals"|"inspections"/);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain('Red solved the case');
});
