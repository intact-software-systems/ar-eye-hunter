import { expect, it } from 'vitest';

import { resolveHandover } from '../../src/local/handover.ts';

it.each(['Tabletop', 'Pass and play', 'Couch'] as const)('%s respects initial privacy, forced jumps and draws', (layout) => {
    const initial = { layout, previous: undefined, next: 0, privateTurn: false, result: undefined };
    expect(resolveHandover(initial)).toBe('play');
    expect(resolveHandover({ ...initial, privateTurn: true })).toBe('ready');
    expect(resolveHandover({ ...initial, previous: 0 })).toBe('play');
    const changed = { ...initial, previous: 1 };
    expect(resolveHandover(changed)).toBe(layout === 'Pass and play' ? 'ready' : 'play');
    expect(resolveHandover({ ...changed, privateTurn: true })).toBe('ready');
    expect(resolveHandover({ ...changed, privateTurn: true, result: { winner: 'draw', reason: 'Full board' } })).toBe('finished');
});
