import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { AdventureScore } from '../../../../apps/fjordfall/src/controls/play-session.tsx';

const game = {
    scores: [{ name: 'solo', points: 0 }],
    seconds: 90,
    result: '',
    instruction: 'Come straight ahead and pick me up!',
    place: 1,
    progress: 'Quest 0 / 3 · Collect Stranded trout',
    inventory: []
};

it('keeps the next objective and remaining time visible without multiplayer standings', () => {
    const score = renderToStaticMarkup(createElement(AdventureScore, { adventure: 'Rescue', game, replay() {} }));
    expect(score).toContain(game.progress);
    expect(score).toContain(game.instruction);
    expect(score).toContain('90s');
    expect(score).not.toContain('Leaderboard');
    expect(score).not.toContain('Replay');
});

it.each(
    [
        { adventure: 'Rescue', result: 'solo won', message: 'Trout rescued!' },
        { adventure: 'The Lost Lighthouse', result: 'solo won', message: 'Lighthouse lit!' },
        { adventure: 'Rescue', result: 'Time is up', message: 'Time is up' }
    ] as const
)('offers replay after $adventure ends with $result', ({ adventure, result, message }) => {
    const score = renderToStaticMarkup(createElement(AdventureScore, {
        adventure,
        game: { ...game, result, seconds: 0 },
        replay() {}
    }));
    expect(score).toContain(message);
    expect(score).toContain(result);
    expect(score).toContain('Replay');
    expect(score).not.toContain('0s');
});

it.each(['', 'Time is up', 'solo won'])('offers to keep only the completed crossing (%s)', (result) => {
    const score = renderToStaticMarkup(createElement(AdventureScore, {
        adventure: 'The Broken Bridge',
        game: { ...game, result },
        replay() {},
        keepCrossing: 'Keep crossing'
    }));
    expect(score.includes('Keep crossing')).toBe(result === 'solo won');
});
