import { expect, it } from 'vitest';

import { abilities, defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createTestCourse } from '../../../../apps/fjordfall/src/play/create-test-course.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };

it('drives the edited creation over the raised road and floats across the water without changing the world', () => {
    const original = { ...world, objects: [fish, { ...fish, id: 'other', x: 9 }] };
    const before = structuredClone(original);
    const course = createTestCourse(original, {
        ...fish,
        forward: 1,
        abilities: { ...defaults, enabled: ['Drive', 'Float'] }
    });
    expect(validateWorld(course)).toEqual([]);
    expect(course.objects.some((item) => item.id === 'other')).toBe(false);
    const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
    const path = Array.from({ length: 450 }, () => {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        return frame.poses.find((pose) => pose.id === fish.id)!;
    });
    expect(Math.max(...path.map((point) => point.y))).toBeGreaterThanOrEqual(2);
    const end = path.at(-1)!;
    expect(end.z).toBeLessThan(-35);
    expect(terrainCell(course.terrain!, { x: Math.floor(end.x), z: Math.floor(end.z), y: -1 })).toBe('Water');
    expect(original).toEqual(before);
});

it('starts a boat on water so it can move without Drive', () => {
    const course = createTestCourse(world, { ...fish, abilities: { ...defaults, enabled: ['Float'] } });
    expect(validateWorld(course)).toEqual([]);
    const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
    const start = play.advance(0, idleInput).poses.find((pose) => pose.id === fish.id)!;
    for (let i = 0; i < 120; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const end = play.advance(0, idleInput).poses.find((pose) => pose.id === fish.id)!;
    expect(end.z).toBeLessThan(start.z - 5);
});

it('signals three ring crossings in flight and none while driving below them', () => {
    const course = createTestCourse(world, { ...fish, abilities: { ...defaults, enabled: ['Drive', 'Fly', 'Float'] } });
    for (const fly of [false, true]) {
        const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
        const sounds: string[] = [];
        for (let i = 0; i < 610; i++) {
            const input = { ...idleInput, lift: i < 72 && fly ? 1 : 0, move: i < 72 ? 0 : 1 };
            sounds.push(...play.advance(1 / 60, input).sounds);
        }
        expect(sounds).toEqual(fly ? ['Chime', 'Chime', 'Chime'] : []);
    }
});

it('leaves room for a follower to walk to the bounce platforms with the player', () => {
    const course = createTestCourse(world, { ...fish, abilities: { ...defaults, enabled: ['Follow'] } });
    const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
    const start = play.advance(0, idleInput);
    const frames = Array.from({ length: 160 }, () => play.advance(1 / 60, { ...idleInput, strafe: 1 }));
    expect(Math.max(...frames.map((frame) => frame.camera.y))).toBeGreaterThan(start.camera.y + 1);
    expect(frames.at(-1)!.poses.find((pose) => pose.id === fish.id)!.x).toBeGreaterThan(4);
});

it('moves along a route relative to the new starting point when testing a distant creation', () => {
    const course = createTestCourse(world, {
        ...fish,
        x: -80,
        z: 50,
        abilities: { ...defaults, enabled: ['Move'], route: [{ x: -76, z: 50 }] }
    });
    const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
    const start = play.advance(0, idleInput).poses.find((pose) => pose.id === fish.id)!;
    for (let i = 0; i < 25; i++) {
        play.advance(1 / 60, idleInput);
    }
    const end = play.advance(0, idleInput).poses.find((pose) => pose.id === fish.id)!;
    expect(end.x).toBeGreaterThan(start.x);
    expect(end.z).toBeCloseTo(start.z);
});

it('includes linked targets so a portal can be tried on the course', () => {
    const dock = { ...fish, id: 'dock', x: 10 };
    const course = createTestCourse({ ...world, objects: [dock] }, {
        ...fish,
        abilities: { ...defaults, enabled: ['Teleport'], destination: dock.id }
    });
    expect(validateWorld(course)).toEqual([]);
    const play = new SoloPlay(course, fish.id, { mode: 'workshop' });
    for (let i = 0; i < 40; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    const destination = frame.poses.find((pose) => pose.id === dock.id)!;
    expect(Math.abs(frame.camera.x - destination.x)).toBeLessThan(4);
    expect(Math.abs(frame.camera.z - destination.z)).toBeLessThan(4);
});

it('previews lights and the chosen sound once per workshop restart while leaving Follow on foot', () => {
    const source: WorldObject = {
        ...fish,
        abilities: { ...defaults, enabled: ['Follow', 'Light up', 'Play sound'], sound: 'Horn' }
    };
    const trial = { ...world, objects: [source] };
    for (let run = 0; run < 2; run++) {
        const play = new SoloPlay(trial, source.id, { mode: 'workshop' });
        const first = play.advance(0, idleInput);
        expect(first.sounds).toEqual(['Horn']);
        expect(first.poses[0].lit).toBe(true);
        expect(first.occupied).toBeUndefined();
        expect(play.advance(1 / 60, idleInput).sounds).toEqual([]);
    }
    const build = new SoloPlay(trial, source.id).advance(0, idleInput);
    expect(build.sounds).toEqual([]);
    expect(build.poses[0].lit).toBe(false);
});

for (const name of abilities) {
    it('records actual ' + name + ' results in private trials only', () => {
        const destination = { ...fish, id: 'other', x: 7 };
        const source = { ...fish, abilities: { ...defaults, enabled: [name], destination: destination.id, route: [{ x: 4, z: fish.z }] } };
        const course = createTestCourse({ ...world, objects: [destination] }, source);
        const play = new SoloPlay(course, source.id, { mode: 'workshop', test: name });
        play.advance(0, idleInput);
        expect(play.trialSuccess).toBeUndefined();
        for (let i = 0; i < 120 && !play.trialSuccess; i++) {
            play.advance(1 / 60, {
                ...idleInput,
                move: name === 'Follow' ? -1 : 1,
                lift: 1,
                interact: i === 0 && ['Light up', 'Play sound', 'Pick up', 'Open and close'].includes(name)
            });
        }
        expect(play.trialSuccess).toBe(name);
        play.advance(1 / 60, idleInput);
        expect(play.trialSuccess).toBe(name);
        const normal = new SoloPlay(course, source.id, { mode: 'workshop' });
        normal.advance(1 / 60, { ...idleInput, interact: true });
        expect(normal.trialSuccess).toBeUndefined();
    });
}
it('never credits automatic previews, unrelated sounds, stopped spin or reaching a dry road in Float', () => {
    const source = { ...fish, abilities: { ...defaults, enabled: ['Play sound', 'Light up', 'Spin'] as const, spin: 0 } };
    const other = {
        ...source,
        id: 'speaker',
        x: 8,
        rules: [{ id: 'bell', trigger: 'Timer', seconds: 0.5, actions: [{ kind: 'Play sound', target: 'self', sound: 'Bell' }] }]
    } as const;
    for (const name of source.abilities.enabled) {
        const play = new SoloPlay({ ...world, objects: [source, other] }, source.id, { mode: 'workshop', test: name });
        for (let i = 0; i < 60; i++) {
            play.advance(1 / 60, idleInput);
        }
        expect(play.trialSuccess).toBeUndefined();
    }
    const car = { ...fish, abilities: { ...defaults, enabled: ['Drive', 'Float'] as const } };
    const drive = new SoloPlay(createTestCourse(world, car), car.id, { mode: 'workshop', test: 'Float' });
    for (let i = 0; i < 60; i++) {
        drive.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(drive.trialSuccess).toBeUndefined();
});

it('does not count a vehicle horn as an interaction even when both use the same sound', () => {
    const source = { ...fish, abilities: { ...defaults, enabled: ['Drive', 'Play sound'] as const, sound: 'Horn' as const } };
    const play = new SoloPlay({ ...world, objects: [source] }, source.id, { mode: 'trial', test: 'Play sound' });
    const result = play.advance(1 / 60, { ...idleInput, honk: true });
    expect(result.sounds).toEqual(['Horn']);
    expect(play.trialSuccess).toBeUndefined();
});
