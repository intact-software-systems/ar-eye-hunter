import { describe, expect, it } from 'vitest';

import {
    computeClosedLinkEffect,
    computeNarrowSendPath,
    selectLinkToClose
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/closed-link/narrow-send-path.ts';

/** `end` hangs on `x` and `far`; the short way from `o` to it leads over `x`, and `far` is only reached the long way. */
const LAYOUT = {
    o: ['a', 'b'],
    a: ['o', 'x'],
    b: ['o', 'c'],
    c: ['b', 'far'],
    far: ['c', 'end'],
    x: ['a', 'end'],
    end: ['x', 'far']
};

describe('the one path of a send to one recipient', () => {
    it('names each link the copy crosses, in order', () => {
        expect(computeNarrowSendPath({ layout: LAYOUT, from: 'o', to: 'end', closedLink: undefined })).toEqual({
            arrives: true,
            hops: [['o', 'a'], ['a', 'x'], ['x', 'end']]
        });
    });

    it('ends at the closed link when the page before it has no other way on', () => {
        expect(computeNarrowSendPath({ layout: LAYOUT, from: 'o', to: 'end', closedLink: ['x', 'end'] })).toEqual({
            arrives: false,
            hops: [['o', 'a'], ['a', 'x']]
        });
    });

    it('goes another way when the sender itself knows the closed link', () => {
        expect(computeNarrowSendPath({ layout: LAYOUT, from: 'o', to: 'x', closedLink: ['o', 'a'] })).toMatchObject({
            arrives: true,
            hops: [['o', 'b'], ['b', 'c'], ['c', 'far'], ['far', 'end'], ['end', 'x']]
        });
    });
});

describe('what a closed link does to the sends that use it', () => {
    it('tells the pairs that find another way from those that meet a dead end', () => {
        const effect = computeClosedLinkEffect(LAYOUT, ['x', 'end']);

        expect(effect.pathPairs).toContainEqual({ from: 'x', to: 'end' });
        expect(effect.pathPairs).not.toContainEqual({ from: 'o', to: 'b' });
        expect(effect.deadEndPairs).toContainEqual({ from: 'o', to: 'end' });
        expect(effect.deadEndPairs).not.toContainEqual({ from: 'x', to: 'end' });
    });

    it('closes the link with the most dead ends, or the one the most paths use', () => {
        const byDeadEnds = selectLinkToClose(LAYOUT, 'dead-end');
        const byPaths = selectLinkToClose(LAYOUT, 'busiest');
        const effects = Object.entries(LAYOUT).flatMap(([left, rights]) => rights.map((right) => computeClosedLinkEffect(LAYOUT, [left, right])));

        expect(byDeadEnds!.deadEndPairs).toHaveLength(Math.max(...effects.map(({ deadEndPairs }) => deadEndPairs.length)));
        expect(byPaths!.pathPairs).toHaveLength(Math.max(...effects.map(({ pathPairs }) => pathPairs.length)));
    });

    it('closes nothing when no link of the layout gives a dead end', () => {
        const ring = { a: ['b', 'c'], b: ['a', 'c'], c: ['a', 'b'] };

        expect(selectLinkToClose(ring, 'dead-end')).toBeUndefined();
    });
});
