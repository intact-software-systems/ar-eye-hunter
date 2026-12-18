import { expect, it } from 'vitest';

import { decodeExplorer, defaultExplorer, explorerLooks } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { fitDrawing } from '../../../../../apps/fjordfall/src/controls/explorer/wearable.ts';
import { AREA, GRID_SIZE } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createPart } from '../../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const source = createObject(createWorld('home'), 'secret', { x: 0, z: 0 });
const badge = { width: 2, height: 1, inks: [1, 16] };

it('wears even one isolated pixel and leaves a blank page alone', () => {
    expect(fitDrawing(source)).toBeUndefined();
    const sketch = { ...source.sketch, overrides: { [AREA - 1]: 64 } };
    expect(fitDrawing({ ...source, sketch })).toEqual({ width: 1, height: 1, inks: [16] });
});

it('keeps the original drawing orientation, transparent spaces and front paint regardless of driving direction', () => {
    const first = 12 * GRID_SIZE + 22;
    const front = first + AREA;
    const sketch = { ...source.sketch, overrides: { [first]: 2, [front]: 4, [first + 1]: 17, [first + GRID_SIZE + 1]: 38 }, faceInks: { [front * 6 + 5]: 31 } };
    for (const forward of [0, 1, 2, 3]) {
        expect(fitDrawing({ ...source, sketch, forward })).toEqual({ width: 2, height: 2, inks: [15, 1, 0, 6] });
    }
});

it('crops invisible parts before fitting and refuses fully hidden drawings', () => {
    const sketch = { ...source.sketch, overrides: { 0: 1, 1: 16, [AREA - 1]: 3 } };
    const part = { ...createPart({ id: 'roof', name: 'Roof', blocks: [AREA - 1], light: '#fff' }), hidden: true };
    expect(fitDrawing({ ...source, sketch, parts: [part] })).toEqual(badge);
    expect(fitDrawing({ ...source, sketch, parts: [{ ...part, blocks: [0, 1, AREA - 1] }] })).toBeUndefined();
});

it('fits wide ink without dropping a single-pixel stroke or blending colours', () => {
    const grid = source.sketch.grid.map((_, i) => i < GRID_SIZE ? 2 : i === 16 * GRID_SIZE - 1 ? 4 : 0);
    const art = fitDrawing({ ...source, sketch: { ...source.sketch, grid } })!;
    expect([art.width, art.height]).toEqual([16, 4]);
    expect(art.inks.slice(0, 16)).toEqual(Array(16).fill(2));
    expect(art.inks.at(-1)).toBe(4);
    expect(art.inks.filter(Boolean)).toHaveLength(17);
});

it('restores independent wearable copies with no source identity', () => {
    const outfit = { Badge: badge, Helmet: badge, Face: badge, Boots: badge, Wings: badge };
    for (const wear of [{}, { Boots: badge, Face: badge }, { ...outfit, Cape: badge }, { ...outfit, Backpack: badge }]) {
        const saved = { ...explorerLooks.Fox, wear };
        expect(decodeExplorer(structuredClone(saved))).toEqual(saved);
    }
});

it('rejects saved outfits that place a cape and backpack on the same back', () => {
    const pixel = { width: 1, height: 1, inks: [1] };
    const wear = { Cape: pixel, Backpack: pixel };
    expect(decodeExplorer({ ...explorerLooks.Fox, wear })).toEqual(defaultExplorer);
});

it('rejects unsupported slots, malformed artwork, foreign fields and unknown inks', () => {
    const invalid = [
        undefined,
        null,
        [],
        false,
        {},
        { ...badge, name: 'source' },
        { ...badge, inks: Object.assign([, 3], { source: 'original' }) },
        { ...badge, width: 0 },
        { ...badge, width: 17, inks: Array(17).fill(2) },
        { ...badge, width: 1.5, height: 2, inks: [1, 2, 3] },
        { ...badge, height: 17, inks: Array(34).fill(2) },
        ...[[], [1], [0, 0], [1, 17], [1, -1], [3, 1.5], [1, '1'], [, 3], '12'].map((inks) => ({ ...badge, inks }))
    ];
    for (const wear of [undefined, null, [], true, { Pet: badge }, ...invalid.map((Face) => ({ Badge: badge, Face }))]) {
        expect(decodeExplorer({ ...explorerLooks.Fox, wear })).toEqual(defaultExplorer);
    }
});

it('rejects inherited copies outside the saved explorer fields', () => {
    const inherited = Object.assign(Object.create({ wear: { Badge: badge } }), explorerLooks.Fox);
    expect(decodeExplorer(inherited)).toEqual(defaultExplorer);
});

it('keeps fitted drawings on my silhouette but rejects hidden or oversized fits', () => {
    const fitted = { ...badge, fit: 'Small' };
    const look = { ...explorerLooks.Robot, wear: { Hair: fitted, Tail: badge, Jacket: badge } };
    expect(decodeExplorer(look)).toEqual(look);
    for (const fit of ['Huge', null, undefined]) {
        expect(decodeExplorer({ ...look, wear: { Tail: { ...badge, fit } } })).toEqual(defaultExplorer);
    }
});
