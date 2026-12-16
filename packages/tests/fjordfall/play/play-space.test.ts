import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { sweep } from '../../../../apps/fjordfall/src/play/physics/sweep.ts';
import { resolveExit } from '../../../../apps/fjordfall/src/play/physics/walking-position.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('keeps a raised driver above its support without letting it fly over the water', () => {
    const source = { ...createWorld('bank'), sketch: createTrout() };
    const base = new PlayObject(createObject(source, 'platform', { x: 9, z: -4 }));
    const driver = new PlayObject({ ...base.item, id: 'car', height: 1.6, material: 'Metal' });
    const result = sweep({
        from: driver.box,
        to: { ...driver.box, z: -12 },
        driver,
        space: { objects: [base], walkers: [], occupied: new Set() }
    });
    expect(result.box.z).toBeLessThan(-5);
    expect(result.box.z).toBeGreaterThan(-6);
    expect(result.stopped).toBe(true);
});

it('lets the walker cross both bridge seams while blocking a parallel path over water', () => {
    function cross(x: number) {
        return sweep({
            from: walkingFootprint({ x, z: 0 }),
            to: walkingFootprint({ x, z: -25 }),
            space: { objects: [], walkers: [], occupied: new Set() },
            driver: undefined
        });
    }
    expect(cross(2.6).box.z).toBe(-25);
    const shore = cross(2.8);
    expect(shore.stopped).toBe(true);
    expect(shore.box.z).toBeGreaterThan(-6);
});

it('allows a vehicle exit on a high plateau', () => {
    const terrain = createTerrain('Highlands', 512, 1);
    const car = new PlayObject(instantiate(createWorld('hills'), 'Race').objects[0]);
    car.box = { ...car.box, x: 100, z: 100 };
    car.floor = 21;
    const exit = resolveExit(car, { terrain, objects: [car], walkers: [], occupied: new Set([car]) });
    expect(exit?.floor).toBeGreaterThan(18);
});

it('does not trigger a floor switch when a pilot flies over it', () => {
    const [plane, pad] = instantiate(createWorld('air'), 'Race').objects.map((item) => new PlayObject(item));
    plane.altitude = 10;
    const result = sweep({
        from: plane.box,
        to: pad.box,
        driver: plane,
        space: { objects: [pad], walkers: [], occupied: new Set() }
    });
    expect(result.contacts.has(pad)).toBe(false);
});
