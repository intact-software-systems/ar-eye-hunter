import { expect, it } from 'vitest';

import { computeDrawingIdeas } from '../../../../apps/fjordfall/src/drawing/compute-drawing-ideas.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { floodPixels } from '../../../../apps/fjordfall/src/drawing/outline-regions.ts';

const blank = createSketch().grid;
const oval = blank.map((_, i) => {
    const x = i % 64 - 31.5;
    const y = Math.floor(i / 64) - 31.5;
    return (x / 11) ** 2 + (y / 9) ** 2 <= 1 ? (x < -5 ? 52 : 5) : 0;
});
const dot = blank.with(32 * 64 + 32, 1);
const diamond = blank.map((_, i) => Number(Math.abs(i % 64 - 32) + Math.abs(Math.floor(i / 64) - 32) < 9));

for (const [name, original] of [['oval', oval], ['dot', dot], ['diamond', diamond]] as const) {
    it('offers ten different connected silhouettes around the ' + name + ' and preserves all inks', () => {
        const ideas = computeDrawingIdeas(Object.freeze(original));
        const silhouettes = new Set<string>();
        for (const idea of ideas) {
            expect(idea.grid.filter((_, index) => original[index]), idea.name).toEqual(original.filter(Boolean));
            const ink = idea.grid.filter(Boolean);
            expect(ink.length).toBeGreaterThan(original.filter(Boolean).length);
            const connected = floodPixels([32 * 64 + 32], (pixel) => Boolean(idea.grid[pixel]));
            expect(connected.size, idea.name).toBe(ink.length);
            silhouettes.add(idea.grid.map(Math.sign).join(''));
        }
        expect(silhouettes.size).toBe(10);
    });
}
it('omits ideas that would spill off the page without moving the player’s marks', () => {
    expect(computeDrawingIdeas(blank)).toEqual([]);
    expect(computeDrawingIdeas(blank.map(() => 1))).toEqual([]);
    const border = oval.map((_, index) => oval[index + 23 * 64] ?? 0);
    const ideas = computeDrawingIdeas(border);
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas.length).toBeLessThan(10);
    for (const idea of ideas) {
        expect(idea.grid).toHaveLength(4096);
        expect(idea.grid.slice(-64)).toEqual(blank.slice(-64));
    }
});
