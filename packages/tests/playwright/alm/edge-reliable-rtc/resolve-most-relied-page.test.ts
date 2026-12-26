import { describe, expect, it } from 'vitest';

import { resolveMostReliedPage } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/resolve-most-relied-page.ts';

describe('the page the most others rely on', () => {
    it('is the middle of a chain, for the pairs on either side of it', () => {
        const links = { p1: ['p2'], p2: ['p1', 'p3'], p3: ['p2', 'p4'], p4: ['p3', 'p5'], p5: ['p4'] };

        // Of the six pairs of the others, four have one end on each side.
        expect(resolveMostReliedPage(links)).toEqual({ name: 'p3', shareOfPairs: 4 / 6 });
    });

    it('is the middle of a star, which every pair of the others needs', () => {
        expect(resolveMostReliedPage({ p1: ['p3'], p2: ['p3'], p3: ['p1', 'p2', 'p4'], p4: ['p3'] }))
            .toEqual({ name: 'p3', shareOfPairs: 1 });
    });
});
