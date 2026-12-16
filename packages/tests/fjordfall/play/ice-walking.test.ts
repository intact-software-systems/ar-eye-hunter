import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { editTerrain } from '../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const valley = createTerrain('Grasslands', 256, 1);
const lake = editTerrain(valley, { x: 0, y: 0, z: 4 }, { mode: 'Lake', radius: 4, material: 'Water' });
const winter = { ...lake, season: 'Winter' } as const;
const frozen = { ...winter, iceWalking: true };
const world = { ...createWorld('lake'), terrain: frozen };
const drawing = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
const forward = { ...idleInput, move: 1 };

function walk(play: SoloPlay, ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
        play.advance(1 / 60, forward);
    }
    return play.advance(0, idleInput).camera;
}

it('keeps ordinary surface walking across a painted lake unless both winter and skating are chosen', () => {
    for (const terrain of [lake, winter, { ...winter, iceWalking: false }, { ...frozen, season: 'Spring' as const }]) {
        const camera = walk(new SoloPlay({ ...world, terrain }), 90);
        expect(camera.z).toBeCloseTo(4);
        expect(camera.y).toBeCloseTo(1.6);
    }
});

it('glides faster only on the ice, stops on release and leaves swimmable water intact', () => {
    const original = structuredClone(world);
    const play = new SoloPlay(world);
    const onLake = walk(play, 90);
    expect(onLake.z).toBeCloseTo(1.5, 1);
    expect(onLake.y).toBeCloseTo(1.6);
    expect(play.advance(.1, idleInput).camera.z).toBe(onLake.z);
    const beyond = walk(play, 30);
    expect(beyond.z).toBeLessThan(0);
    expect(walk(play, 30).z).toBeCloseTo(beyond.z - 2);
    expect(swimmingWater(frozen, { x: .5, z: 4.5 }, { radius: 1, height: 2 })).toBe(true);
    expect(world).toEqual(original);
});

it('crosses the Sky Islands swimming pond from its dry bank without turning the pond into land', () => {
    const terrain = { ...swimStarter('Sky Islands'), season: 'Winter' as const, iceWalking: true };
    const play = new SoloPlay({ ...world, terrain });
    expect(walk(play, 90).z).toBeCloseTo(2, 1);
    expect(swimmingWater(terrain, { x: 0, z: 2 }, { radius: 1, height: 4 })).toBe(true);
    expect(walk(play, 100).z).toBeLessThan(-7);
});

it('keeps room and game pace unchanged and lets divers reach the lakebed', () => {
    const room = new SoloPlay(world);
    const inputs = new Map([['guest', forward]]);
    for (let tick = 0; tick < 90; tick++) {
        room.advanceRoom(1 / 60, inputs);
    }
    expect(room.advanceRoom(0, inputs).get('guest')?.camera.z).toBeCloseTo(4);

    const race = instantiate(world, 'Race');
    const game = { ...race.game!, spawn: { x: 0, z: 10 }, objectives: [] };
    expect(walk(new SoloPlay({ ...world, game }), 90).z).toBeCloseTo(4);
    const dive = walk(new SoloPlay({ ...world, game: { ...game, diving: true } }), 90);
    expect(dive.z).toBeCloseTo(4);
    expect(dive.y).toBeCloseTo(-.4);
});

it('walks at the ordinary pace while carrying a creation and drops it on the surface', () => {
    const play = new SoloPlay({ ...world, objects: [setAbility(drawing, 'Pick up', true)] });
    const interact = { ...idleInput, interact: true };
    expect(play.advance(1 / 60, interact).prompt).toContain('Drop');
    expect(walk(play, 90).z).toBeCloseTo(4);
    expect(play.advance(1 / 60, interact).poses[0].y).toBe(0);
});

it('still requires flotation to drive onto the frozen lake', () => {
    const car = setAbility({ ...drawing, z: 9 }, 'Drive', true);
    for (const vehicle of [car, setAbility(car, 'Float', true)]) {
        const play = new SoloPlay({ ...world, objects: [vehicle] });
        play.startAtCreation(vehicle.id);
        const frame = play.advance(.08, forward);
        expect(frame.occupied).toBe(vehicle.id);
        expect(frame.speed > 0).toBe(vehicle !== car);
    }
});
