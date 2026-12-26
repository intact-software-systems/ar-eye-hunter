import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/lagoon-sites.ts';
import { createTerrain, type Terrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = createTerrain('Archipelago', 256, 715);
const { water } = lagoonSites(terrain, { height: 2, radius: 2.3 })[0];
const bay = { ...createWorld('bay'), terrain };
const fish: WorldObject = {
    ...createObject(bay, 'fish', water),
    sketch: createTrout(),
    speed: 2,
    solid: false,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const control = { id: fish.id, mode: 'Become' as const };
function drift(item: WorldObject, hz: number, weather: Terrain['weather'] = 'Clear') {
    const session = new SoloPlay({ ...bay, terrain: { ...terrain, weather }, objects: [item] });
    const trace = [];
    for (let tick = 1; tick <= hz * 2; tick++) {
        const p = session.advance(1 / hz, idleInput, control).poses[0];
        if (tick % (hz / 10) === 0) {
            trace.push(p);
        }
    }
    return trace;
}
it('carries an idle swimmer with a deterministic current, stronger in rain', () => {
    const clear = drift(fish, 60);
    expect(clear).toEqual(drift(fish, 30));
    const distance = (p: typeof clear[number]) => Math.hypot(p.x - water.x, p.z - water.z);
    expect(distance(clear.at(-1)!)).toBeGreaterThan(.12);
    expect(distance(drift(fish, 60, 'Rain').at(-1)!)).toBeGreaterThan(distance(clear.at(-1)!));
});
it('uses buoyancy to settle a diver at a material-dependent depth', () => {
    function rise(material: 'Wood' | 'Metal') {
        const play = new SoloPlay({ ...bay, objects: [{ ...fish, material }] });
        let p = play.advance(0, idleInput, control).poses[0];
        for (let tick = 0; tick < 22; tick++) {
            p = play.advance(1 / 60, { ...idleInput, lift: -1 }, control).poses[0];
        }
        const deep = p.y;
        for (let tick = 0; tick < 120; tick++) {
            p = play.advance(1 / 60, idleInput, control).poses[0];
        }
        expect(p.y).toBeGreaterThan(deep + .04);
        expect(p.y).toBeLessThan(-1.6);
        return p.y;
    }
    expect(rise('Wood')).toBeGreaterThan(rise('Metal') + .05);
});
it('never drifts over the home radius or into shallow water and holds an authored route', () => {
    const near = { ...fish, swim: { ...fish.swim!, mode: 'Stay nearby' as const, radius: 1 } };
    const play = new SoloPlay({ ...bay, objects: [near] });
    for (let tick = 0; tick < 600; tick++) {
        const p = play.advance(1 / 60, idleInput, control).poses[0];
        expect(Math.hypot(p.x - water.x, p.z - water.z)).toBeLessThanOrEqual(1);
        expect(swimmingWater(terrain, p, { height: -p.y, radius: Math.hypot(4.4, .6) / 2 })).toBe(true);
    }
    const guided = { ...fish, swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ ...water, depth: .25 }] } };
    const path = new SoloPlay({ ...bay, objects: [guided] });
    for (let tick = 0; tick < 180; tick++) {
        expect(path.advance(1 / 60, idleInput).poses[0]).toMatchObject(water);
    }
});

it('keeps the whole swimmer clear when a turn or current would clip a neighbouring creation', () => {
    const edge = { ...fish, id: 'wall', solid: true, swim: undefined, z: water.z + .66 };
    const play = new SoloPlay({ ...bay, objects: [fish, edge] });
    for (let tick = 0; tick < 240; tick++) {
        const p = play.advance(1 / 60, { ...idleInput, strafe: tick < 60 ? 1 : 0 }, control).poses.find((p) => p.id === fish.id)!;
        const extent = 2.2 * Math.abs(Math.sin(p.yaw)) + .3 * Math.abs(Math.cos(p.yaw));
        expect(p.z + extent).toBeLessThanOrEqual(edge.z - .3 + .00001);
    }
});

it('lets a roaming swimmer escape a narrow gap when turning would hit a neighbour', () => {
    const roaming = { ...fish, swim: { ...fish.swim!, personality: 'Territorial' as const } };
    const edge = { ...fish, id: 'wall', solid: true, swim: undefined, z: water.z + .61 };
    const play = new SoloPlay({ ...bay, objects: [roaming, edge] });
    let distance = 0;
    for (let tick = 0; tick < 60; tick++) {
        const p = play.advance(1 / 60, idleInput).poses.find((p) => p.id === fish.id)!;
        distance = Math.max(distance, Math.hypot(p.x - water.x, p.z - water.z));
    }
    expect(distance).toBeGreaterThan(.3);
});
