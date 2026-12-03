import { describe, expect, it } from 'vitest';

import { isLayoutRelay } from '@shared/api/overlay-topology.ts';

// Ruling 8 of 2026-12-02: only a relay may drain, and a relay is a session the layout forwards frames through.
describe('a layout relay', () => {
    it.each(
        [
            ['the middle of a chain', { a: ['b'], b: ['a', 'c'], c: ['b'] }, 'b', true],
            ['the root of a tree with two children', { a: ['b', 'c'], b: ['a'], c: ['a'] }, 'a', true],
            [
                'a member of a ring of four, whose neighbours do not meet',
                {
                    a: ['b', 'd'],
                    b: ['a', 'c'],
                    c: ['b', 'd'],
                    d: ['c', 'a']
                },
                'a',
                true
            ],
            [
                'a member of a full mesh of three, whose neighbours are neighbours',
                {
                    a: ['b', 'c'],
                    b: ['a', 'c'],
                    c: ['a', 'b']
                },
                'a',
                false
            ],
            ['the end of a chain, with one neighbour', { a: ['b'], b: ['a', 'c'], c: ['b'] }, 'a', false],
            ['a session the layout does not name', { b: ['c'], c: ['b'] }, 'a', false]
        ] as const
    )('%s relays: %s', (name, nextHopsBySessionId, sessionId, relays) => {
        expect(isLayoutRelay(nextHopsBySessionId, sessionId), name).toBe(relays);
    });
});
