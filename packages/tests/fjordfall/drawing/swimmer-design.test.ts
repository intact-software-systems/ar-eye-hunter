import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { exposedFaces } from '../../../../apps/fjordfall/src/drawing/exposed-faces.ts';
import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE,
    type Sketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { designSwimmer, suggestSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { validateParts } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const source = { ...createObject(createWorld('bay'), 'original', { x: 0, z: 0 }), sketch: createTrout() };
const options = { flip: false, rounded: false, tail: true, fin: true, eye: true };
function mirrored(sketch: Sketch) {
    return { ...sketch, grid: sketch.grid.map((_, i) => sketch.grid[i + GRID_SIZE - 1 - 2 * (i % GRID_SIZE)]) };
}
it('locates a flared tail, a dorsal fin and the contrasting eye without changing the sketch', () => {
    const original = structuredClone(source);
    expect(suggestSwimmer(source)?.head).toBe('Left');
    const result = designSwimmer(source, options);
    expect(validateParts(result)).toEqual([]);
    expect(result.parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin', 'Eye']);
    const [tail, fin, eye] = result.parts!;
    expect(tail.blocks).toContain(25 * GRID_SIZE + 52);
    expect(fin.blocks).toContain(24 * GRID_SIZE + 32);
    expect(eye.blocks).toContain(33 * GRID_SIZE + 14);
    for (const part of [tail, fin]) {
        expect(part.blocks).toContain(part.pivot);
        expect(part.ability).toBe('Automatic');
        expect(part.clip?.loop).toBe(true);
        expect(part.blocks).toContain(part.blocks[0] + 5 * AREA);
    }
    expect(tail.pivot % GRID_SIZE).toBe(Math.min(...tail.blocks.map((i) => i % GRID_SIZE)));
    expect(eye.clip).toBeUndefined();
    expect(source).toEqual(original);
});
it('recognises the other direction and flips only the requested copy', () => {
    const right = { ...source, sketch: mirrored(source.sketch) };
    expect(suggestSwimmer(right)?.head).toBe('Right');
    const model = designSwimmer(right, { ...options, flip: true, fin: false, eye: false });
    expect(model.sketch).toEqual(source.sketch);
    expect(model.parts?.map((p) => p.name)).toEqual(['Tail']);
    expect(right.sketch.grid).not.toEqual(source.sketch.grid);
});
it('keeps unfamiliar shapes and authored parts intact', () => {
    const grid = createSketch().grid.map((_, i) => i % GRID_SIZE < 30 && i < GRID_SIZE * 12 ? 1 : 0);
    const box = { ...source, sketch: { ...source.sketch, grid } };
    expect(suggestSwimmer(box)).toBeUndefined();
    expect(designSwimmer(box, options)).toEqual(box);
    const authored = designSwimmer(source, options);
    expect(suggestSwimmer(authored)).toBeUndefined();
    expect(designSwimmer(authored, { ...options, flip: true, rounded: true })).toEqual(authored);
});
it('rounds the edges of a fresh extrusion without erasing any colour or custom voxel', () => {
    const rounded = designSwimmer(source, { ...options, rounded: true });
    const volume = computeVolume(rounded.sketch);
    expect(volume.count).toBeLessThan(computeVolume(source.sketch).count);
    expect([...volume.cells.slice(2 * AREA, 3 * AREA)]).toEqual(source.sketch.grid);
    expect(validateParts(rounded)).toEqual([]);
    const sculpted = { ...source, sketch: { ...source.sketch, overrides: { [AREA * 7 + 6]: 4, [33 * GRID_SIZE + 14]: 0 } } };
    expect(designSwimmer(sculpted, { ...options, rounded: true }).sketch).toEqual(sculpted.sketch);
});

it('uses visible light contrast for eyes even with a custom palette', () => {
    function eyeWith(pupil: string, border: string) {
        const palette = source.sketch.palette.map((ink, i) => ({ ...ink, colour: i === 0 ? pupil : i === 14 ? border : ink.colour }));
        return suggestSwimmer({ ...source, sketch: { ...source.sketch, palette } })?.eye;
    }
    expect(eyeWith('#808080', '#7f7f7f')).toBeUndefined();
    expect(eyeWith('#ffdd00', '#161616')).toBe(33 * GRID_SIZE + 14);
});

it('recognises a charcoal eye border across Paint and Steel only while their colours match', () => {
    const pupil = 33 * GRID_SIZE + 14;
    const faceInks = { [(5 * AREA + pupil + 1) * 6 + 5]: 47 };
    const sketch = { ...source.sketch, faceInks };
    expect(suggestSwimmer({ ...source, sketch })?.eye).toBe(pupil);

    const palette = sketch.palette.slice();
    palette[46] = { ...palette[46], colour: '#12151d' };
    expect(suggestSwimmer({ ...source, sketch: { ...sketch, palette } })?.eye).toBeUndefined();
});

it('drops a painted-over pupil without borrowing the eye on the reverse side', () => {
    const pupil = 33 * GRID_SIZE + 14;
    const faceInks = { [(5 * AREA + pupil) * 6 + 5]: 15 };
    const covered = { ...source, sketch: { ...source.sketch, faceInks } };
    expect(suggestSwimmer(covered)).toMatchObject({ head: 'Left', eye: undefined });
    expect(designSwimmer(covered, options).parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin']);
});

it('finds a face-painted pupil in a carved recess and mirrors it with the copy', () => {
    const pupil = 33 * GRID_SIZE + 14;
    const overrides = { [5 * AREA + pupil]: 0, [4 * AREA + pupil]: 15 };
    const faceInks = { [(4 * AREA + pupil) * 6 + 5]: 1 };
    const painted = { ...source, sketch: { ...source.sketch, overrides, faceInks } };
    expect(suggestSwimmer(painted)?.eye).toBe(pupil);
    const copy = designSwimmer(painted, { ...options, flip: true });
    expect(copy.parts?.find((part) => part.name === 'Eye')?.blocks).toContain(4 * AREA + 33 * GRID_SIZE + 49);
    expect(validateParts(copy)).toEqual([]);
});

it('mirrors custom layers including carved cells and hidden edits without rounding them', () => {
    const sketch = { ...source.sketch, overrides: { [7 * AREA + 8]: 3, [33 * GRID_SIZE + 14]: 0 } };
    const flipped = designSwimmer({ ...source, sketch }, { ...options, flip: true, rounded: true });
    expect(flipped.sketch.overrides).toEqual({ [7 * AREA + 55]: 3, [33 * GRID_SIZE + 49]: 0 });
    expect(flipped.sketch.grid).toEqual(mirrored(sketch).grid);
    expect(validateParts(flipped)).toEqual([]);
});

it('suggests only a tail on a small hand-drawn swimmer without an eye or top fin', () => {
    const sketch = createSketch();
    const grid = sketch.grid.slice();
    const rows = ['         #', '  ##### ##', '##########', '  ##### ##', '         #'];
    rows.forEach((row, y) =>
        [...row].forEach((cell, x) => {
            if (cell === '#') {
                grid[y * GRID_SIZE + x] = 3;
            }
        })
    );
    const model = designSwimmer({ ...source, sketch: { ...sketch, grid } }, options);
    expect(model.parts?.map((p) => p.name)).toEqual(['Tail']);
    expect(validateParts(model)).toEqual([]);
});

it('offers light wood for a painted fish and uses it only on request', () => {
    expect(suggestSwimmer(source)?.material).toBe('Wood');
    expect(designSwimmer(source, options).material).toBeUndefined();
    const model = designSwimmer(source, { ...options, useMaterial: true });
    expect(model.material).toBe('Wood');
    expect(model.sketch).toEqual(source.sketch);
    expect(source.material).toBeUndefined();
});
it('suggests the steel finish covering the exposed faces while leaving the underlying paint intact', () => {
    const faceInks: Record<number, number> = {};
    for (const { i, face } of exposedFaces(computeVolume(source.sketch).cells)) {
        faceInks[i * 6 + face] = 35;
    }
    const coated = { ...source, sketch: { ...source.sketch, faceInks } };
    expect(suggestSwimmer(coated)?.material).toBe('Metal');
    expect(designSwimmer(coated, options).material).toBeUndefined();
    const model = designSwimmer(coated, { ...options, useMaterial: true });
    expect(model.material).toBe('Metal');
    expect(model.sketch.grid).toEqual(source.sketch.grid);
});

it('matches the dominant visible finish and respects explicit physics or material', () => {
    const steel = { ...source, sketch: { ...source.sketch, grid: source.sketch.grid.map((ink, i) => ink && i >= 26 * GRID_SIZE ? ink + 32 : ink) } };
    expect(suggestSwimmer(steel)?.material).toBe('Metal');
    expect(designSwimmer(steel, { ...options, useMaterial: true }).material).toBe('Metal');
    const chosen = { ...steel, material: 'Rubber' as const };
    expect(suggestSwimmer(chosen)?.material).toBeUndefined();
    expect(designSwimmer(chosen, { ...options, useMaterial: true }).material).toBe('Rubber');
    expect(suggestSwimmer({ ...steel, physics: { weight: 1, grip: 1, restitution: 0, gravity: 9 } })?.material).toBeUndefined();
});

it('keeps the fin on its source face and still offers suggested animated parts', () => {
    const fin = { face: (25 * 64 + 52) * 6 + 4, asset: 'striped-fin', revision: '1', flip: false, tint: 0xff3399 };
    const item = { ...source, swimDesign: { version: 1, heading: 'Right', fin } as const };
    const copy = designSwimmer(item, { ...options, flip: true, rounded: true });
    expect(copy.sketch.grid).toEqual(source.sketch.grid);
    expect(copy.sketch.overrides).toEqual({});
    expect(copy.parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin', 'Eye']);
    expect(copy.swimDesign).toEqual(item.swimDesign);
});
