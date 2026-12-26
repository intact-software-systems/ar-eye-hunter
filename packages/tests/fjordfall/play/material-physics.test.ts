import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { BLOCK_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { materials, physicsFor } from '../../../../apps/fjordfall/src/play/physics/material-physics.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('fjord');
const fish = { ...createObject(world, 'trout', { x: 0, z: 7 }), sketch: createTrout() };
it('derives material properties and validates explicit settings', () => {
    expect(physicsFor({ ...fish, material: 'Ice' }).grip).toBeLessThan(physicsFor({ ...fish, material: 'Stone' }).grip);
    expect(materials.Rubber.restitution).toBeGreaterThan(materials.Metal.restitution);
    expect(physicsFor({ ...fish, material: 'Metal', physics: materials.Wood })).toEqual(materials.Wood);
    expect(validateWorld({ ...world, objects: [{ ...fish, physics: { ...materials.Metal, weight: -1 } }] })).not.toEqual([]);
});

it('ignores a timed pickup of a shattered vehicle and continues the rule', () => {
    const car = setAbility({ ...fish, z: 8, material: 'Glass' }, 'Drive', true);
    const pickup: ObjectRule = {
        id: 'collect',
        trigger: 'Timer',
        seconds: 2,
        actions: [{ kind: 'Pick up', target: car.id }, { kind: 'Play sound', target: SELF, sound: 'Bell' }]
    };
    const dock = { ...fish, id: 'dock', z: 0, rules: [pickup] };
    const scene = { ...world, objects: [car, dock] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(car.id);
    for (let tick = 2; tick < 120; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.message).toContain('Glass broke');
    expect(frame.poses.map((pose) => pose.id)).toEqual([dock.id]);
    expect(frame.sounds).toEqual(['Bell']);
    expect(frame.prompt).toBe('');
});

it('rejects a camera on empty air', () => {
    const camera = { block: 0, yaw: 0, pitch: 0 };
    expect(validateWorld({ ...world, objects: [{ ...fish, camera }] })).toContain('Choose a solid block for the camera.');
    expect(validateWorld({ ...world, objects: [{ ...fish, camera: { ...camera, block: fish.sketch.grid.findIndex(Boolean) } }] })).toEqual([]);
});

it('requires lift before a flight-only object can travel and stops on touchdown', () => {
    const plane = setAbility(fish, 'Fly', true);
    const play = new SoloPlay({ ...world, objects: [plane] }, plane.id);
    const forward = { ...idleInput, move: 1 };
    expect(play.advance(0.1, forward).speed).toBe(0);
    expect(play.advance(0.1, { ...forward, lift: 1 }).speed).toBeGreaterThan(0);
    expect(play.advance(0.2, { ...forward, lift: -1 }).speed).toBe(0);
});
it('continues across a lake only when buoyant', () => {
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '0,-1,6': 'Water' } } as const;
    const car = setAbility(fish, 'Drive', true);
    for (const object of [car, setAbility(car, 'Float', true), { ...car, material: 'Wood' as const }]) {
        const play = new SoloPlay({ ...world, terrain, objects: [object] }, object.id);
        const frame = play.advance(.1, { ...idleInput, move: 1 });
        expect(frame.speed > 0).toBe(object !== car);
    }
});

it('moves the camera with its animated block and falls back when the part is hidden', () => {
    const block = fish.sketch.grid.findIndex(Boolean);
    const part = {
        id: 'mast',
        name: 'Mast',
        blocks: [block],
        locked: false,
        hidden: false,
        pivot: block,
        axis: 'y',
        travel: 4,
        light: '#123456',
        ability: 'Automatic',
        clip: createClip('Bounce', 'y', 4)
    } as const;
    const object = { ...fish, camera: { block, yaw: 0, pitch: 0 }, parts: [part] };
    const mounted = new SoloPlay({ ...world, objects: [object] }, object.id, { mode: 'camera' });
    const start = mounted.advance(0, idleInput).camera;
    let current = start;
    for (let frame = 0; frame < 30; frame++) {
        current = mounted.advance(1 / 60, idleInput).camera;
    }
    expect(current.y - start.y).toBeCloseTo(4 * BLOCK_SIZE);
    const hidden = new SoloPlay({ ...world, objects: [{ ...object, parts: [{ ...part, hidden: true }] }] }, object.id, { mode: 'camera' });
    expect(hidden.advance(0, idleInput).camera.y).not.toBe(start.y);
});

it('shows the same nearby driving prompt on a raised platform', () => {
    const edits: Record<string, 'Rock'> = {};
    for (let z = 6; z <= 11; z++) {
        edits['10,15,' + z] = 'Rock';
    }
    const terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const car = setAbility({ ...fish, x: 10 }, 'Drive', true);
    const game = { ...instantiate(world, 'Race').game!, spawn: { x: 10, z: 10 }, objectives: [] };
    const scene = { ...world, terrain, game, objects: [car] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(0, idleInput).camera.y).toBe(17.6);
    expect(play.advance(1 / 60, idleInput).prompt).toContain('Drive');
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(car.id);
});

it('positions a remote avatar at the same elevation as its player', () => {
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '10,15,10': 'Rock' as const } };
    const game = { ...instantiate(world, 'Race').game!, spawn: { x: 10, z: 10 }, objectives: [] };
    const scene = { ...world, terrain, game };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    const frames = play.advanceRoom(0, new Map([['a', idleInput], ['b', idleInput]]));
    expect(frames.get('a')!.camera.y).toBe(17.6);
    expect(frames.get('b')!.players[0]).toMatchObject({ id: 'a', y: 16 });
});

it('moves an autonomous creation up a single voxel step', () => {
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '1,0,7': 'Rock' as const } };
    const item = setAbility(fish, 'Move', true);
    const agent = { ...item, abilities: { ...item.abilities!, route: [{ x: 3, z: 7 }] } };
    const scene = { ...world, terrain, objects: [agent] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    for (let i = 0; i < 11; i++) {
        play.advance(1 / 60, idleInput);
    }
    const pose = play.advance(0, idleInput).poses[0];
    expect(Math.floor(pose.x)).toBe(1);
    expect(pose.y).toBe(1);
});

it('keeps the chase camera clear of an obstacle far below the aircraft', () => {
    const plane = setAbility(fish, 'Fly', true);
    const wall = {
        ...fish,
        id: 'wall',
        z: 11.5,
        sketch: { ...fish.sketch, depth: 1, grid: Array<number>(4096).fill(1) }
    };
    function fly(objects: typeof plane[]) {
        const scene = { ...world, objects };
        expect(validateWorld(scene)).toEqual([]);
        const play = new SoloPlay(scene, plane.id);
        for (let tick = 0; tick < 120; tick++) {
            play.advance(1 / 60, { ...idleInput, lift: 1 });
        }
        return play.advance(0, idleInput).camera;
    }
    expect(fly([plane, wall])).toEqual(fly([plane]));
});
