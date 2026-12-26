import { expect, it } from 'vitest';

import { paintMotion } from '../../../../apps/fjordfall/src/abilities/travel/painted-motion.ts';
import { proposeTravel } from '../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import {
    canTransform,
    faceVehicle,
    wingsAndWheels
} from '../../../../apps/fjordfall/src/abilities/travel/vehicle-form.ts';
import { wheelCentres } from '../../../../apps/fjordfall/src/abilities/travel/wheel-pixels.ts';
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

it('offers aligned wheel centres without selecting the body or a single spot', () => {
    expect(wheelCentres(item)).toEqual(joints);
    const one = { ...item, sketch: { ...item.sketch, grid: grid.map((ink, i) => i % 64 < 32 ? ink : 0) } };
    expect(wheelCentres(one)).toBeUndefined();
});

it('can still take flight after replacing the fitted wheels with the two painted ones', () => {
    const car = paintMotion({ ...input, item: wingsAndWheels(item), name: 'Drive' });
    if (typeof car === 'string') {
        throw Error(car);
    }
    expect(car.travelDesign?.wheels).toBeUndefined();
    expect(canTransform(car)).toBe(true);
});

it('keeps a one-cell diagonal rim joined to each lower tyre', () => {
    const tyre = ['  aaa  ', ' a   a ', 'a     a', 'aaaaaaa', 'aaaaaaa', ' aaaaa ', '  aaa  '];
    const grid = source.sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        return tyre[y - 33]?.[(x - 13) % 31] === 'a' ? 14 : y >= 24 && y <= 35 ? 3 : 0;
    });
    const drawing = { ...item, sketch: { ...item.sketch, grid } };
    const centres = wheelCentres(drawing);
    expect(centres).toEqual([36 * 64 + 16, 36 * 64 + 47]);
    const motion = paintMotion({ ...input, item: drawing, name: 'Drive', joints: centres! });
    if (typeof motion === 'string') {
        throw Error(motion);
    }
    expect(motion.parts![0].blocks).toContain(33 * 64 + 16);
});

it.each([20, 35, 44])('keeps a diagonal bumper through column %i fixed when marking wheels', (end) => {
    const grid = source.sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        if (y === 37 && x >= 19 && x <= end) {
            return 15;
        }
        if (y >= 20 && y <= 37) {
            return 4;
        }
        return Math.abs(y - 40) <= 2 && [16, 47].some((cx) => Math.abs(x - cx) <= 2) ? 15 : 0;
    });
    const drawing = { ...item, sketch: { ...item.sketch, grid } };
    const car = paintMotion({ ...input, item: drawing, name: 'Drive' });
    if (typeof car === 'string') {
        throw Error(car);
    }
    expect(car.parts!.map((part) => part.blocks.length)).toEqual([25, 25]);
    expect(wheelCentres(drawing)).toEqual(joints);
});

it('does not turn automatic fans into wheels', () => {
    const car = paintMotion({ ...input, item: wingsAndWheels(item), name: 'Drive' });
    if (typeof car === 'string') {
        throw Error(car);
    }
    const fans = { ...car, parts: car.parts!.map((part) => ({ ...part, name: part.name.replace('wheel', 'fan') })) };
    expect(canTransform(fans)).toBe(false);
    expect(faceVehicle(fans, 1).parts).toEqual(fans.parts);
});

it('changes the direction of both saved wheels without changing other spinning parts', () => {
    const car = paintMotion({ ...input, item: wingsAndWheels(item), name: 'Drive' });
    if (typeof car === 'string') {
        throw Error(car);
    }
    const saved = JSON.parse(JSON.stringify(car));
    const fan = { ...car.parts![0], name: 'Fan', id: 'fan', pivot: 1281, blocks: [1281] };
    const model = { ...saved, parts: [...saved.parts, fan] };
    const left = faceVehicle(model, 1);
    expect(left.forward).toBe(1);
    expect(left.parts!.map((part) => part.clip!.reverse)).toEqual([false, false, true]);
    expect(canTransform(left)).toBe(true);
    expect(faceVehicle(left, 3)).toEqual(model);
});

it('adds wings without fitting a second wheel set after reopening a painted car', () => {
    const world = createWorld('Garage');
    const fitted = proposeTravel(world, item, 'Drive');
    if (typeof fitted === 'string') {
        throw Error(fitted);
    }
    const painted = paintMotion({ ...input, item: fitted, name: 'Drive' });
    if (typeof painted === 'string') {
        throw Error(painted);
    }
    const reopened = proposeTravel(world, painted, 'Drive');
    if (typeof reopened === 'string') {
        throw Error(reopened);
    }
    const hybrid = wingsAndWheels(reopened);
    expect(hybrid.parts).toEqual(painted.parts);
    expect(hybrid.travelDesign?.wheels).toBeUndefined();
    expect(canTransform(hybrid)).toBe(true);
});

it('leaves the chassis fixed when an open tyre surrounds a hub painted through to the roof', () => {
    const open = grid.map((ink, i) => {
        const x = i % 64;
        const y = Math.floor(i / 64);
        return (x === 16 || x === 47) && y >= 34 && y <= 40 || ink === 12 ? 4 : ink;
    });
    const model = { ...item, sketch: { ...item.sketch, grid: open } };
    const car = paintMotion({ ...input, item: model, name: 'Drive' });
    if (typeof car === 'string') {
        throw Error(car);
    }
    const wheels = car.parts!.flatMap((part) => part.blocks);
    expect(wheels).not.toContain(20 * 64 + 16);
    expect(wheels).toContain(46 * 64 + 16);
});
