import { expect, it } from 'vitest';
import { paintMotion } from '../../../../apps/fjordfall/src/abilities/painted-motion.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const source = createObject(createWorld('Test'), 'car', { x: 0, z: 0 });
const joints = [16, 47].map((x) => 40 * 64 + x);
const grid = source.sketch.grid.map((_, pixel) => {
    const x = pixel % 64;
    const y = Math.floor(pixel / 64);
    const distance = Math.hypot(Math.min(Math.abs(16 - x), Math.abs(47 - x)), y - 40);
    return distance <= 1 ? 12 : distance <= 6 ? 15 : y >= 20 && y <= 37 ? 4 : 0;
});
const item = { ...source, sketch: { ...source.sketch, grid, depth: 1 } };
const input = { item, joints, ids: ['left', 'right'], forward: 3 };

it('includes the tyre around a painted hub while leaving the body fixed', () => {
    const car = paintMotion({ ...input, name: 'Drive' });
    if (typeof car === 'string') {
        throw new Error(car);
    }
    const wheels = car.parts!.flatMap((part) => part.blocks);
    expect(wheels.sort((a, b) => a - b)).toEqual(grid.flatMap((ink, i) => ink === 15 || ink === 12 ? [i] : []));
    expect(paintMotion({ ...input, name: 'Drive', item: car })).toEqual(expect.any(String));
});

it.each(['Fly', 'Walk', 'Crawl'] as const)('moves opposite painted sides in counterpoint for %s', (name) => {
    const model = paintMotion({ ...input, name });
    if (typeof model === 'string') {
        throw new Error(model);
    }
    const [a, b] = model.parts!;
    expect(a.blocks).toContain(joints[0]);
    expect(b.blocks).toContain(joints[1]);
    expect(a.clip!.reverse).not.toEqual(b.clip!.reverse);
    if (name === 'Fly') {
        expect(model.travelDesign?.wings).toBeUndefined();
    }
    else {
        expect(model.travelDesign?.gait?.kind).toBe(name);
    }
});

it('separates sideways crab legs when the belly joins both hips', () => {
    const joined = grid.map((ink, i) => Math.floor(i / 64) === 40 && i % 64 > 22 && i % 64 < 41 ? 4 : ink);
    const crab = { ...item, sketch: { ...item.sketch, grid: joined } };
    const model = paintMotion({ ...input, item: crab, joints: [40 * 64 + 22, 40 * 64 + 41], name: 'Crawl' });
    if (typeof model === 'string') {
        throw new Error(model);
    }
    const legs = model.parts!.flatMap((part) => part.blocks);
    expect(legs).toContain(40 * 64 + 20);
    expect(legs).toContain(40 * 64 + 44);
    expect(legs).not.toContain(40 * 64 + 32);
});
