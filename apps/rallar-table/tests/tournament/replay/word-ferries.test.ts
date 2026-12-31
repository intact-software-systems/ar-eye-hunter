import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { chooseTurn } from '../../../src/word-ferries/choose-turn.ts';
import { observer, phones, play, restart, startMatch } from './phone-match.ts';

test('replays a shipment from the dealt rack and shows completed words without future cargo', () => {
    let cup = startMatch('word-ferries');
    const opening = toCupView(cup, phones[0]).assignments[0].view;
    assert(opening.game === 'word-ferries' && opening.match);
    const word = chooseTurn(opening.match.position, 'Expert', 0);
    assert(word && word.length === 6);
    cup = play(cup, 0, word);
    const next = toCupView(cup, phones[1]).assignments[0].view;
    expect(next.match?.position).toMatchObject({ scores: [6, 0], deliveries: [word], rack: expect.stringMatching(/^[A-Z]{8}$/) });
    cup = restart(cup);
    expect(toCupView(cup, phones[1]).assignments[0].view).toEqual(next);
    const spectator = toCupView(cup, observer).assignments[0].view;
    expect(spectator.match?.position).toMatchObject({ rack: '', deliveries: [word] });
    expect(JSON.stringify(spectator)).not.toContain('"deal"');
    const saved = cup.assignments[0].play!;
    const match = { ...saved.match, position: { ...saved.match.position, deal: [] } };
    const invalid = { ...cup.assignments[0], play: { ...saved, match } };
    expect(() => restart(cup, { ...cup, assignments: [invalid] })).toThrow(TypeError);
    for (let turn = 1; turn < 12; turn++) {
        cup = play(cup, turn % 2 ? 1 : 0, 'pass');
    }
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 0 }, position: { rack: '', scores: [6, 0] } });
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain(word);
    expect(tv).not.toContain('Your cargo');
});
