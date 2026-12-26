import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    computeProfile,
    profileGuide,
    profileStencil,
    profileStroke,
    roofProfile
} from '../../../../apps/fjordfall/src/drawing/sculpt/profile.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { projectBlocks, resolveDrawingSide } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { assemble } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const sketch = createSketch();
const grid = sketch.grid.map((_, i) => {
    const x = i % 64, y = Math.floor(i / 64);
    if (y >= 22 && y < 30 && x > 20 && x < 43) {
        return 4;
    }
    if (y >= 30 && y < 40 && x > 11 && x < 52) {
        return 3;
    }
    return y >= 40 && y < 44 && [17, 41].some((left) => x >= left && x < left + 6) ? 9 : 0;
});
const car = { ...createObject(createWorld('cove'), 'Car', { x: 0, z: 0 }), sketch: { ...sketch, grid } };
const roof = 22 * 64 + 21;

it.each([
    { extra: false, hidden: false },
    { extra: true, hidden: false },
    { extra: false, hidden: true }
])('flags the exact hinge support with extra contact $extra and hidden $hidden', ({ extra, hidden }) => {
    const overrides = { 2080: 3, 6176: 3, 2144: extra ? 3 : 0, 6240: extra ? 3 : 0 };
    const base = { ...car, sketch: { ...sketch, depth: 2, overrides } };
    const donor = {
        ...car,
        name: 'Wing',
        sketch: { ...sketch, depth: 1, overrides: { 0: 2, 64: extra ? 2 : 0 } }
    };
    const attached = assemble({ base, donor, side: 'Front', divisor: 1, id: 'wing' });
    if (typeof attached === 'string') {
        throw Error(attached);
    }
    const item = { ...attached, parts: [{ ...attached.parts![0], hidden }] };
    const guide = profileGuide(item);
    const support = item.parts[0].pivot - AREA;
    expect(support).toBe(6176);
    const points = [guide.at(support)];
    const result = computeProfile(guide, profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points }).mask);
    expect(result.error).toMatch(/Wing/);
    expect(result.conflicts).toEqual(points);
    expect(result.item).toBe(item);
});

it('checks each joined wheel independently and allows existing floating blocks and an empty hub', () => {
    const wheels = createPart({ name: 'Wheels', id: 'w', blocks: [10272, 10400], light: '' });
    for (const mounted of [false, true]) {
        const overrides = { 2080: 3, 10272: 2, 2208: 3, 6304: 3, 10400: 2, 2088: 3, 6184: 3, 6176: mounted ? 3 : 0 };
        const item = { ...car, sketch: { ...sketch, depth: 3, overrides }, parts: [{ ...wheels, pivot: 10336 }] };
        const guide = profileGuide(item);
        const points = [guide.at(6176)];
        const result = computeProfile(guide, profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points }).mask);
        expect(result.conflicts).toEqual(mounted ? points : []);
        expect(!!result.error).toBe(mounted);
    }
});

it('narrows a six-deep cab without losing a side stripe or filling the wheel gap', () => {
    const guide = profileGuide(car);
    expect([guide.width, guide.height]).toEqual([8, 24]);
    expect(computeProfile(guide, guide.mask).item).toBe(car);
    const result = computeProfile(guide, roofProfile(guide));
    expect(result.error).toBe('');
    expect(result.item.sketch.grid).toBe(grid);
    expect(computeVolume(result.item.sketch).count).toBe(3216);
    const side = resolveDrawingSide(car.forward);
    expect(projectBlocks(result.item)[side].inks).toEqual(projectBlocks(car)[side].inks);
    const front = profileGuide(result.item);
    expect(front.mask.slice(8, 16).reduce((a, b) => a + b)).toBeLessThan(6);
    expect(front.mask.slice(88, 96)).toEqual([0, 1, 1, 1, 1, 1, 1, 0]);
});
it('uses drawing coordinates after changing forward and mirrors opposite ends', () => {
    const item = { ...car, forward: 1 };
    for (const side of ['Right', 'Left'] as const) {
        const guide = profileGuide(item, side);
        const stencil = profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [9, 25] });
        const result = computeProfile(guide, stencil.mask);
        expect(result.error).toBe('');
        const volume = computeVolume(result.item.sketch);
        expect(volume.count).toBe(3744 - 3 * 22);
        expect(volume.cells[roof + (side === 'Right' ? 5 : 0) * AREA]).toBe(0);
    }
});
it('flags unsupported additions and a single disappearing side pixel in an uneven row', () => {
    const item = { ...car, sketch: { ...car.sketch, overrides: Object.fromEntries([0, 1, 2, 3, 4].map((z) => [roof + AREA * z, 0])) } };
    const guide = profileGuide(item);
    const outside = computeProfile(guide, profileStroke(guide, profileStencil(guide.mask), { tool: 'Draw', points: [8] }).mask);
    expect(outside.error).toMatch(/outside/i);
    expect(outside.conflicts).toEqual([8]);
    const result = computeProfile(guide, profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [9] }).mask);
    expect(result.item).toBe(item);
    expect(result.error).toMatch(/side/i);
    expect(result.lost).toEqual([roof]);
    expect(result.conflicts).toEqual([9]);
});
it('protects paint and locked layers and catches a side colour change', () => {
    const block = roof + 5 * AREA;
    const painted = { ...car, sketch: { ...car.sketch, faceInks: { [block * 6 + 5]: 9 } } };
    const source = composeDrawing([{ ...drawingLayer('a', 1), grid, locked: true }]);
    const changed = { ...car, sketch: { ...car.sketch, overrides: { [block]: 9 } } };
    for (
        const [guide, error] of [[profileGuide(painted), /paint/i], [profileGuide(car, 'Right', source), /locked/i], [profileGuide(changed), /side/i]] as const
    ) {
        const result = computeProfile(guide, profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [9] }).mask);
        expect(result.item).toBe(guide.item);
        expect(result.error).toMatch(error);
        expect(result.conflicts).toEqual([9]);
    }
});
it('fills a closed outline on a full-height one-block sheet', () => {
    const item = { ...car, sketch: { ...car.sketch, grid: grid.map((_, i) => Number(i % 64 === 0)), depth: 1 } };
    const guide = profileGuide(item);
    expect(guide.height).toBe(64);
    const blank = guide.mask.map(() => 0);
    const outline = profileStroke(guide, profileStencil(blank), { tool: 'Draw', points: [0, 2, 191, 189, 0] });
    expect(profileStroke(guide, outline, { tool: 'Fill', points: [4] }).mask).toEqual(blank.fill(1));
    expect(computeProfile(guide, roofProfile(guide)).item).toBe(item);
});
it('keeps mounts, joints and hidden blocks on a tapered cab', () => {
    const block = roof + 5 * AREA;
    const part = createPart({ name: 'Door', id: 'a', blocks: [block], light: '' });
    const mount = { face: block * 6 + 5, tint: 1, flip: false };
    for (
        const item of [
            { ...car, camera: { block, yaw: 0, pitch: 0 } },
            { ...car, parts: [part] },
            { ...car, parts: [{ ...part, blocks: [roof + 3 * AREA] }] },
            { ...car, faceDesign: { ...mount, version: 1, style: 'Eye', personality: 'Curious' } },
            { ...car, swimDesign: { version: 1, heading: 'Right', fin: { ...mount, asset: 'fin', revision: '1' } } }
        ] as const
    ) {
        const guide = profileGuide(item);
        const result = computeProfile(guide, roofProfile(guide));
        expect(result.item).toBe(item);
        expect(result.conflicts).toEqual([9]);
    }
    const hidden = profileGuide({ ...car, parts: [{ ...part, hidden: true }] });
    const kept = computeProfile(hidden, profileStroke(hidden, profileStencil(hidden.mask), { tool: 'Erase', points: [hidden.at(block)] }).mask);
    expect(kept.error).toBe('');
    const { cells } = computeVolume(kept.item.sketch);
    expect(cells[block]).toBe(4);
    expect(cells[block - AREA]).toBe(4);
    expect(cells[block + 1]).toBe(0);
});
it('requires a nonempty guide and a complete binary mask', () => {
    const empty = profileGuide({ ...car, sketch });
    expect(computeProfile(empty, empty.mask).error).toMatch(/side/i);
    const guide = profileGuide(car);
    for (const mask of [[], Array(guide.mask.length).fill(2), Object.assign(Array<number>(guide.mask.length), guide.mask.slice(0, -1))]) {
        expect(computeProfile(guide, mask).error).toMatch(/restore/i);
    }
});
