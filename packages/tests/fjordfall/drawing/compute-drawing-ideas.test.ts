import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';

import { computeDrawingIdeas, computeDrawingMix } from '../../../../apps/fjordfall/src/drawing/compute-drawing-ideas.ts';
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

const none = { top: 'None', sides: 'None', feet: 'None' };
const tidal = { top: 'Coral antlers', sides: 'Flippers', feet: 'Rain boots' };

it('carries the bright bat membrane to the body on both sides against dark paper', () => {
    const box = blank.map((_, i) => i % 64 >= 24 && i % 64 <= 40 && i >= 26 * 64 && i < 39 * 64 ? 7 : 0);
    const bat = computeDrawingMix(box, { ...none, sides: 'Bat wings' })!;
    const { palette } = createSketch();
    for (const x of [22, 23, 41, 42]) {
        expect(['#ab74ce', '#5d83da']).toContain(palette[bat.grid[32 * 64 + x] - 1]?.colour);
    }
});

it('can take apart a gallery idea and rebuild a different one with every mark intact', () => {
    const dragon = computeDrawingIdeas(oval).find((idea) => idea.name === 'Dragon')!;
    expect(computeDrawingMix(oval, dragon.mix)?.grid).toEqual(dragon.grid);
    const mix = { ...dragon.mix, feet: 'Wheels' };
    const changed = computeDrawingMix(oval, mix)!;
    const aboveFeet = 41 * 64;
    expect(changed.grid.slice(0, aboveFeet)).toEqual(dragon.grid.slice(0, aboveFeet));
    expect(changed.grid.slice(aboveFeet)).not.toEqual(dragon.grid.slice(aboveFeet));
    expect(computeDrawingMix(oval, { ...mix, feet: 'None' })!.grid.slice(aboveFeet)).toEqual(oval.slice(aboveFeet));
    expect(computeDrawingMix(oval, none)).toBeUndefined();
});

const fox = { top: 'Moon crown', sides: 'Fox tail', feet: 'Rain boots' };

it('puts the dark nose on the left and a larger white-tipped orange tail on the right', () => {
    const idea = computeDrawingMix(oval, { ...none, sides: fox.sides })!;
    const { palette } = createSketch();
    const snout = idea.grid.filter((ink, index) => ink && index % 64 < 21);
    const tail = idea.grid.filter((ink, index) => ink && index % 64 > 42);
    expect(snout.map((ink) => palette[ink - 1].colour)).toContain('#202737');
    expect(tail.length).toBeGreaterThan(snout.length);
    expect(tail.map((ink) => palette[ink - 1].colour)).toEqual(expect.arrayContaining(['#ffffff', '#f56726']));
});

for (const mix of [tidal, { top: 'Moon crown', sides: 'Star sails', feet: 'Rollers' }, { top: 'Sprout', sides: 'Petal fins', feet: 'Curled roots' }, fox]) {
    it('keeps each part attached without covering the others, even on a dot with ' + mix.sides, () => {
        for (const source of [oval, dot]) {
            const parts = [
                computeDrawingMix(source, { ...none, top: mix.top })!,
                computeDrawingMix(source, { ...none, sides: mix.sides })!,
                computeDrawingMix(source, { ...none, feet: mix.feet })!
            ];
            const mixed = computeDrawingMix(source, mix)!;
            const expected = [...source];
            for (const part of parts) {
                part.grid.forEach((ink, index) => {
                    if (ink && !source[index]) {
                        expect(expected[index]).toBe(0);
                        expected[index] = ink;
                    }
                });
            }
            expect(mixed.grid).toEqual(expected);
            expect(floodPixels([32 * 64 + 32], (pixel) => !!mixed.grid[pixel]).size).toBe(expected.filter(Boolean).length);
        }
    });
}
it('refuses a whole pair when one side would clip, without resizing other parts to make it fit', () => {
    const leftEdge = oval.map((_, index) => index % 64 < 43 ? oval[index + 21] : 0);
    expect(computeDrawingMix(leftEdge, tidal)).toBeUndefined();
    expect(computeDrawingMix(leftEdge, { ...tidal, sides: 'None' })).toBeDefined();
});

it('keeps the dragon neck visible above the black rim of the trout', () => {
    const { grid, palette } = createTrout();
    const dragon = computeDrawingIdeas(grid).find((idea) => idea.name === 'Dragon')!;
    const neck = dragon.grid[23 * 64 + 31];
    expect(['#398776', '#aec263']).toContain(palette[neck - 1]?.colour);
    const moved = computeDrawingMix(grid, dragon.mix, { top: 24 })!;
    expect(moved.grid[23 * 64 + 24]).toBe(neck);
    expect(moved.grid[23 * 64 + 31]).toBe(0);
    expect(moved.grid.filter((_, i) => grid[i])).toEqual(grid.filter(Boolean));
});

it('moves the left wing to the nearest painted row on a hollow body without jumping back to the middle', () => {
    const ring = blank.map((_, i) => Number(Math.abs(i % 64 - 32) + Math.abs(Math.floor(i / 64) - 32) === 8));
    const bat = computeDrawingMix(ring, { ...none, sides: 'Bat wings' }, { left: 16 })!;
    expect(bat.joints.find(({ edge }) => edge === 'left')?.anchor).toBe(24 * 64 + 32);
    expect(bat.grid[32 * 64 + 32]).toBe(0);
});
