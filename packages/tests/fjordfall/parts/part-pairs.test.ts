import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    bakedSketch,
    composeDrawing,
    drawingLayer
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { createClip, sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import {
    computePair,
    findPairs,
    type PartPair
} from '../../../../apps/fjordfall/src/parts/pairs/part-pairs.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

import { butterfly } from '../drawing/butterfly.ts';

const base = createObject(createWorld('sample'), 'parts', { x: 0, z: 0 });
const p = (x: number, y: number) => 64 * y + x;
function drawing(ink: (x: number, y: number) => number) {
    const sketch = createSketch();
    return { ...base, sketch: { ...sketch, grid: sketch.grid.map((_, i) => ink(i % 64, Math.floor(i / 64))) } };
}
const car = drawing((x, y) => {
    if (x >= 12 && x <= 51 && y >= 24 && y <= 35) {
        return 3;
    }
    return y >= 36 && y <= 41 && ((x >= 16 && x <= 21) || (x >= 42 && x <= 47)) ? 6 : 0;
});
function group(item: WorldObject, pair: PartPair) {
    const result = computePair({ item, ids: ['a', 'b'] }, pair);
    if (typeof result === 'string') {
        throw Error(result);
    }
    return result;
}
it('allows grouping locked wheels but refuses moving them off the drawing layer', () => {
    const source = composeDrawing([{ ...drawingLayer('a', 1), locked: true, grid: car.sketch.grid }]);
    const item = { ...car, sketch: bakedSketch(source) };
    const [pair] = findPairs(item);
    const moved = { ...pair, left: { ...pair.left, dx: 1 } };
    const draft = { item, ids: ['a', 'b'] as const, source };
    expect(computePair(draft, moved)).toMatch(/lock/i);
    expect(computePair(draft, pair)).toMatchObject({ sketch: item.sketch });
});

it('pairs wheels by their actual ink and size, and leaves stray marks and checkerboards alone', () => {
    const [pair] = findPairs(car);
    expect(pair.left.name).toBe('Left wheel');
    expect(pair.right.name).toBe('Right wheel');
    expect(pair.left.blocks).toHaveLength(216);
    expect(pair.right.blocks).toContain(p(42, 36) + 5 * AREA);
    expect(findPairs(drawing(() => 0))).toEqual([]);
    expect(findPairs(drawing((x, y) => y === 2 && [3, 60].includes(x) ? 3 : 0))).toEqual([]);
    expect(findPairs(drawing((x, y) => 1 + (x + y) % 2))).toEqual([]);
});
it('finds the uneven ears above a single-colour body without taking its head', () => {
    const pig = drawing((x, y) => {
        if (x >= 14 && x <= 49 && y >= 24 && y <= 46) {
            return 5;
        }
        if (x >= 17 && x <= 23 && y >= 16 && y <= 23) {
            return 5;
        }
        return x >= 40 && x <= 46 && y >= 17 && y <= 23 ? 5 : 0;
    });
    const [pair] = findPairs(pig);
    expect(pair.name).toBe('Ears');
    expect(pair.left.blocks).toHaveLength(7 * 8 * 6);
    expect(pair.right.blocks).toHaveLength(7 * 7 * 6);
});
it('preserves split, joined, and left-out choices with editable names and no sketch writes', () => {
    const [pair] = findPairs(car);
    const both = group(car, pair);
    expect(both.parts?.map((part) => part.name)).toEqual(['Left wheel', 'Right wheel']);
    const joined = group(car, { ...pair, joined: true, name: 'Rollers' });
    expect(joined.parts).toHaveLength(1);
    expect(joined.parts?.[0].name).toBe('Rollers');
    expect(joined.parts?.[0].blocks).toHaveLength(432);
    expect(joined.sketch).toBe(car.sketch);
    const right = group(car, { ...pair, left: { ...pair.left, include: false } });
    expect(right.parts?.[0].name).toBe('Right wheel');
    expect(findPairs(right)).toEqual([]);
    expect(computePair({ item: right, ids: ['c', 'd'] }, pair)).toMatch(/part|owned/i);
});
it('translates the chosen wheel, its camera, marks, optics and pivot, retaining other edits', () => {
    const [pair] = findPairs(car);
    const block = p(16, 36);
    const properties = { reflection: 20, gloss: 20, transparency: 1 };
    const custom = {
        ...car,
        camera: { block, yaw: 0, pitch: 0 },
        sketch: {
            ...car.sketch,
            overrides: { [0]: 7 },
            faceInks: { [block * 6 + 4]: 4 },
            faceFinishes: { [block * 6 + 4]: { effect: 'None' as const, properties } }
        }
    };
    const next = group(custom, { ...pair, left: { ...pair.left, dx: -2 } });
    const volume = computeVolume(next.sketch);
    expect(volume.cells[block - 2]).toBe(6);
    expect(volume.cells[block + 5]).toBe(0);
    expect(volume.cells[0]).toBe(7);
    expect(next.camera?.block).toBe(block - 2);
    expect(next.sketch.faceInks).toEqual({ [(block - 2) * 6 + 4]: 4 });
    expect(next.sketch.faceFinishes?.[(block - 2) * 6 + 4].properties).toEqual(properties);
    expect(next.parts?.[0].pivot).toBe(group(custom, pair).parts![0].pivot - 2);
    expect(next.sketch.grid).toBe(car.sketch.grid);
});
it('rejects blocked, overlapping and out-of-grid moves atomically', () => {
    const [pair] = findPairs(car);
    for (const shift of [{ dy: -1 }, { dx: 26 }, { dx: -17 }]) {
        expect(typeof computePair({ item: car, ids: ['a', 'b'] }, { ...pair, left: { ...pair.left, ...shift } })).toBe('string');
    }
    expect(car.sketch.overrides).toEqual({});
});

it('does not mistake trout stripes or belly highlights for paired limbs', () => {
    expect(findPairs({ ...base, sketch: createTrout() })).toHaveLength(0);
});

it('does not pick arbitrary ears out of repeated dots', () => {
    const dots = drawing((x, y) => x % 3 < 2 && y % 3 < 2 ? 1 : 0);
    expect(findPairs(dots)).toHaveLength(0);
});

it('recognises whole butterfly wings without offering their edges separately', () => {
    const sketch = createSketch();
    let grid = sketch.grid;
    for (const { ink, tool, points } of butterfly) {
        grid = computeStroke(grid, { ink, tool, points: points.map(([x, y]) => p(x, y)) });
    }
    const pairs = findPairs({ ...base, sketch: { ...sketch, grid } });
    expect(pairs.map((pair) => pair.name)).toEqual(['Wings']);
    expect(pairs[0].left.blocks).toContain(p(16, 22));
    expect(pairs[0].right.blocks).toContain(p(47, 40));
});

it('keeps uneven rounded tips together as ears above a curved head', () => {
    const pig = drawing((x, y) => Math.hypot(x - 32, y - 34) < 17 || Math.hypot(x - 21, y - 18) < 6 || Math.hypot(x - 43, y - 18) < 5 ? 7 : 0);
    expect(findPairs(pig).map((pair) => pair.name)).toEqual(['Ears']);
});

it('leaves matching interior patches unnamed by anatomy', () => {
    const patterned = drawing((x, y) => {
        if (x < 10 || x > 53 || y < 10 || y > 53) {
            return 0;
        }
        return y >= 12 && y <= 17 && (Math.abs(x - 18) <= 3 || Math.abs(x - 45) <= 3) ? 4 : 1;
    });
    expect(findPairs(patterned).map((pair) => pair.name)).toEqual(['Parts']);
});

it('does not label isolated matching shapes as wings without a body between them', () => {
    const shapes = drawing((x, y) => y >= 16 && y < 32 && (Math.abs(x - 12) <= 5 || Math.abs(x - 51) <= 5) ? 2 : 0);
    expect(findPairs(shapes).some((pair) => pair.name === 'Wings')).toBe(false);
});

it.each(['both', 'right only'])('spins renamed wheels in the drawing plane around their nudged centres (%s)', (selection) => {
    const [pair] = findPairs(car);
    const result = group(car, {
        ...pair,
        left: { ...pair.left, name: 'Front', dx: 1, include: selection === 'both' },
        right: { ...pair.right, name: 'Rear', dx: -1 }
    });
    const wheels = result.parts!;
    expect(wheels.map((part) => part.name)).toEqual(selection === 'both' ? ['Front', 'Rear'] : ['Rear']);
    for (const wheel of wheels) {
        const pose = sampleAnimation(createClip('Spin', wheel.axis, wheel.travel), .5);
        const x = wheel.name === 'Front' ? 19.5 : 43.5;
        expect.soft(pose.rotation).toEqual([0, 0, 180]);
        expect(wheel.blocks).toContain(wheel.pivot);
        expect.soft(Math.abs(wheel.pivot % 64 - x)).toBe(.5);
        expect.soft(Math.abs(Math.floor(wheel.pivot / 64) % 64 - 38.5)).toBe(.5);
        expect.soft(Math.abs(Math.floor(wheel.pivot / AREA) - 2.5)).toBe(.5);
    }
});

it('keeps the spin axis through the empty hub of a ring wheel', () => {
    const car = drawing((x, y) => {
        if (x > 10 && x < 53 && y > 22 && y < 36) {
            return 2;
        }
        const radius = Math.hypot(Math.min(Math.abs(x - 18), Math.abs(x - 45)), y - 40);
        return radius >= 4 && radius <= 5 ? 3 : 0;
    });
    const thin = { ...car, sketch: { ...car.sketch, depth: 1 } };
    const [pair] = findPairs(thin);
    const [left, right] = group(thin, pair).parts!;
    expect(left.pivot).toBe(p(18, 40));
    expect(right.pivot).toBe(p(45, 40));
    expect(left.blocks).not.toContain(left.pivot);
    expect(right.blocks).not.toContain(right.pivot);
});
