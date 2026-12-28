import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { withGait } from '../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { companionModel } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { stripedFin } from '../../../../apps/fjordfall/src/scene/creations/striped-fin.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = { ...createWorld('home'), sketch: createTrout() };
const source = withGait(setAbility(createObject(base, 'fish', { x: 0, z: -4 }), 'Drive', true), { kind: 'Walk', tint: 0xff1234 });
const home = { ...base, objects: [source] };

function walk(play: SoloPlay, ticks: number) {
    for (let i = 0; i < ticks; i++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    return play.advance(0, idleInput);
}

it('lets the chosen drawing follow on its own legs and rest at its saved position without resetting the player', () => {
    const saved = structuredClone(home);
    const play = new SoloPlay(home);
    expect(play.setCompanion({ home: source, travelling: true, here: true })?.sketch).toEqual(source.sketch);
    const frame = walk(play, 60);
    expect(frame.poses).toHaveLength(1);
    expect(frame.poses[0].z).toBeGreaterThan(source.z);
    expect(frame.poses[0].travel?.metres).toBeGreaterThan(0);
    const player = play.walkingView();
    play.setCompanion({ home: source, travelling: false, here: true });
    expect(walk(play, 0).poses[0]).toMatchObject({ x: source.x, z: source.z });
    expect(play.walkingView()).toEqual(player);
    expect(walk(play, 45).poses[0].z).toBe(source.z);
    const cleared = new SoloPlay(home);
    cleared.setCompanion({ home: source, travelling: true, here: true });
    cleared.setCompanion({ home: undefined, travelling: false, here: false });
    cleared.startAtCreation(source.id);
    expect(walk(cleared, 0).occupied).toBe(source.id);
    expect(home).toEqual(saved);
});

it('visits a world with a matching local id without copying links, persists only while invited and follows the player', () => {
    const local = { ...source, z: 6 };
    const away = { ...createWorld('away'), objects: [local] };
    const saved = structuredClone(away);
    const play = new SoloPlay(away);
    const visitor = play.setCompanion({ home: { ...source, libraryVersion: 'old', group: 'fish' }, travelling: true, here: false });
    expect(visitor).toBeDefined();
    expect(visitor!.id).not.toBe(local.id);
    expect(visitor!.abilities?.enabled).toEqual(['Follow']);
    expect(visitor!.rules).toEqual([]);
    expect(visitor!.libraryVersion).toBeUndefined();
    expect(visitor!.group).toBeUndefined();
    expect(visitor!.sketch).toEqual(source.sketch);
    expect(walk(play, 0).poses).toHaveLength(2);
    expect(play.setCompanion({ home: source, travelling: true, here: false })?.id).toBe(visitor!.id);
    const moved = walk(play, 150);
    expect(moved.poses).toHaveLength(2);
    expect(moved.poses.find((item) => item.id === visitor!.id)?.travel?.metres).toBeGreaterThan(0);
    play.setCompanion({ home: source, travelling: false, here: false });
    expect(walk(play, 0).poses.map((item) => item.id)).toEqual([local.id]);
    expect(away).toEqual(saved);
});

it('leaves the drawing home when the destination has no clear ground near the player', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = -11; x < 11; x++) {
        for (let z = -3; z < 17; z++) {
            if (x < -1 || x >= 1 || z < 9 || z >= 11) {
                edits[[x, -1, z].join(',')] = 'Water';
            }
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 7), edits };
    const play = new SoloPlay({ ...base, terrain });
    expect(play.setCompanion({ home: source, travelling: true, here: false })).toBeUndefined();
    expect(walk(play, 0).poses).toEqual([]);
});

it('shrinks an oversized drawing to the supported scale and keeps both sides in portrait after it approaches', () => {
    const wide = { ...source, sketch: { ...source.sketch, grid: source.sketch.grid.map(() => 1) }, scale: 2 };
    const item = companionModel(wide);
    expect(item.scale).toBe(.5);
    const aspect = (390 - 90) / 844; // Leave room for the touch controls.
    const play = new SoloPlay({ ...base, objects: [item] });
    play.startAtCreation(item.id, 390 / 844);
    play.setCompanion({ home: item, travelling: true, here: true });
    let frame = play.advance(0, idleInput);
    for (let tick = 0; tick < 180; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, aspect });
    }
    const { camera, poses: [pose] } = frame;
    for (const dx of [-1.6, 1.6]) {
        const point = { x: pose.x + dx - camera.x, y: pose.y - camera.y, z: pose.z - camera.z };
        expect(frustum({ ...camera, aspect }).every((plane) => plane(point) >= 0)).toBe(true);
    }
    expect(wide.scale).toBe(2);
});

it('meets an edited companion on foot even when the home drawing has vehicle controls', () => {
    const play = new SoloPlay(home);
    play.startAtCreation(source.id, 1, { travelling: true });
    expect(play.walkingView()).toBeDefined();
    const frame = walk(play, 60);
    expect(frame.occupied).toBeFalsy();
    expect(frame.poses[0].travel?.metres).toBeGreaterThan(0);
});

it('meets a resting companion on foot instead of watching a swimmer release', () => {
    const swimmer = { ...source, abilities: undefined, swim: { personality: 'Playful', mode: 'Free swim', radius: 6, route: [] } } as const;
    const project = { ...home, objects: [swimmer] };
    const play = new SoloPlay(project);
    play.startAtCreation(swimmer.id, 1, { travelling: false });
    expect(play.watchingRelease).toBe(false);
    expect(play.walkingView()).toBeDefined();
    const ordinary = new SoloPlay(project);
    ordinary.startAtCreation(swimmer.id);
    expect(ordinary.watchingRelease).toBe(true);
});

it('leaves the portal landing unchanged and gives a nearby home follower room without moving its resting spot', () => {
    const near = { ...source, x: 0, z: 8 };
    const project = { ...home, objects: [near] };
    const play = new SoloPlay(project);
    const landing = new SoloPlay(project).resetPoint();
    const follower = play.setCompanion({ home: near, travelling: true, here: true })!;
    const { camera, poses: [pose] } = walk(play, 0);
    expect(camera).toMatchObject(landing);
    expect(Math.hypot(pose.x - camera.x, pose.z - camera.z)).toBeGreaterThanOrEqual(follower.behavior!.spacing - .25);
    play.setCompanion({ home: near, travelling: false, here: true });
    expect(walk(play, 0).poses[0]).toMatchObject({ x: 0, z: 8 });
    const meet = new SoloPlay(project);
    meet.startAtCreation(near.id, 1, { travelling: true });
    expect(walk(meet, 0).poses[0]).toMatchObject({ x: 0, z: 8 });
});

it('flies alongside the free camera over open sky and lands at the unchanged saved home', () => {
    const play = new SoloPlay(home);
    play.startAtCreation(source.id, .46, { travelling: true, movement: 'Fly' });
    const item = play.setCompanion({ home: source, travelling: true, here: true, movement: 'Fly' });
    expect(item?.travelDesign?.wings).toBeDefined();
    expect(item?.abilities?.enabled ?? []).not.toContain('Fly');
    let frame = play.advance(0, idleInput);
    for (let tick = 0; tick < 180; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, lift: 1 }, 'Fly');
    }
    const { camera, poses: [bird] } = frame;
    expect(bird.travel?.flying).toBe(true);
    expect(camera.y).toBeGreaterThan(20);
    expect(Math.abs(bird.y - camera.y)).toBeLessThan(2);
    expect(bird.z).toBeLessThan(camera.z);
    expect(Math.abs(bird.x - camera.x)).toBeGreaterThan(.2);
    play.setCompanion({ home: source, travelling: false, here: true, movement: 'Fly' });
    expect(walk(play, 0).poses[0]).toMatchObject({ z: source.z, y: 0 });
    expect(source.travelDesign?.wings).toBeUndefined();
});

it('tracks an occupied aircraft while remaining a passenger-free visitor', () => {
    const ride = setAbility(source, 'Fly', true);
    const play = new SoloPlay({ ...home, objects: [ride] });
    play.startAtCreation(ride.id);
    const bird = play.setCompanion({ home: source, travelling: true, here: false, movement: 'Fly' })!;
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.occupied).toBe(ride.id);
    expect(frame.poses.find(({ id }) => id === bird.id)?.y).toBeGreaterThan(10);
});

it('leaves room for both wingtips on the very first portrait frame', () => {
    const play = new SoloPlay(home);
    play.startAtCreation(source.id, .46, { travelling: true, movement: 'Fly' });
    const { camera, poses: [bird] } = play.advance(0, idleInput);
    expect(bird.y).toBeGreaterThan(.5);
    expect(Math.hypot(camera.x - bird.x, camera.z - bird.z)).toBeGreaterThan(6);
});

function channel() {
    const edits: Record<string, 'Water'> = {};
    for (let x = -6; x < 6; x++) {
        for (let z = -50; z < -9; z++) {
            for (let y = -1; y >= -7; y--) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    return { ...base, terrain: { ...createTerrain('Blank world', 256, 7), edits } };
}

it('waits on dry land, joins the player in deep water, follows a dive and never swims ashore', () => {
    const play = new SoloPlay(channel());
    const fish = play.setCompanion({ home: source, travelling: true, here: false, movement: 'Swim' })!;
    expect(play.waitingForWater).toBe(true);
    expect(play.advance(0, idleInput).poses).toHaveLength(0);
    for (let tick = 0; tick < 200; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 }, 'Fly');
    }
    expect(play.waitingForWater).toBe(false);
    const first = play.advance(0, idleInput, 'Fly').poses[0];
    expect(first.id).toBe(fish.id);
    expect(first.z).toBeLessThan(-9);
    for (let tick = 0; tick < 50; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1, lift: -1 }, 'Fly');
    }
    const diving = play.advance(0, idleInput, 'Fly').poses[0];
    expect(diving.z).toBeLessThan(first.z - 2);
    expect(diving.y).toBeLessThan(-3);
    for (let tick = 0; tick < 210; tick++) {
        const { poses } = play.advance(1 / 60, { ...idleInput, strafe: 1 }, 'Fly');
        if (poses.length) {
            expect(Math.abs(poses[0].x)).toBeLessThan(6);
        }
    }
    expect(play.waitingForWater).toBe(true);
});

it('follows the swimmer I become while my pedestrian stays on shore', () => {
    const swim = { mode: 'Free swim', personality: 'Friendly', radius: 6, route: [] } as const;
    const player = { ...createObject(base, 'player', { x: 0, z: -18 }), scale: .5, swim };
    const play = new SoloPlay({ ...channel(), objects: [player] });
    const fish = play.setCompanion({ home: source, travelling: true, here: false, movement: 'Swim' })!;
    const view = { id: player.id, mode: 'Become' } as const;
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 }, view);
    }
    const frame = play.advance(0, idleInput, view);
    const leader = frame.poses.find((pose) => pose.id === player.id)!;
    const visitor = frame.poses.find((pose) => pose.id === fish.id)!;
    expect(Math.hypot(leader.x - visitor.x, leader.z - visitor.z)).toBeLessThan(6);
    expect(visitor.y).toBeLessThan(0);
});

it('shows the full fish at a shore meeting and keeps the same water spot when React reattaches it', () => {
    const near = { ...source, z: -13 };
    const play = new SoloPlay({ ...channel(), objects: [near] });
    play.startAtCreation(near.id, .46, { travelling: true, movement: 'Swim' });
    const first = play.advance(0, idleInput);
    const fish = first.poses[0];
    expect(Math.hypot(fish.x - first.camera.x, fish.z - first.camera.z)).toBeGreaterThanOrEqual(4.8);
    play.setCompanion({ home: near, travelling: true, here: true, movement: 'Swim' });
    expect(play.advance(0, idleInput).poses[0]).toEqual(fish);
    expect(play.watchingRelease).toBe(false);
});

it('chooses a deep enough view beyond the bank for the whole companion in landscape', () => {
    const near = { ...source, z: -6 };
    const play = new SoloPlay({ ...channel(), objects: [near] });
    play.startAtCreation(near.id, 1.78, { travelling: true, movement: 'Swim' });
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const { camera, poses: [fish] } = play.advance(0, idleInput);
    const lineAtWater = camera.y / (camera.y - fish.y);
    expect(camera.z + (fish.z - camera.z) * lineAtWater).toBeLessThan(-9.4);
});

it('presents the drawing side-on while waiting at the bank', () => {
    const near = { ...source, z: -10 };
    const play = new SoloPlay({ ...channel(), objects: [near] });
    play.startAtCreation(near.id, 1.78, { travelling: true, movement: 'Swim' });
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const { camera, poses: [fish] } = play.advance(0, idleInput);
    expect(Math.abs(Math.cos(fish.yaw - camera.yaw))).toBeGreaterThan(.9);
});

it.each(['Ground', 'Swim', 'Fly'] as const)('scouts Rescue with %s without collecting, obstructing or changing the ride', (movement) => {
    const course = createAdventure({ world: base, source, power: 'Drive', adventure: 'Rescue' }).right!;
    const play = new SoloPlay(course);
    const alone = new SoloPlay(course);
    play.startAtCreation('ride');
    alone.startAtCreation('ride');
    const scout = play.setCompanion({ home: source, here: false, travelling: true, movement });
    expect(scout?.sketch).toEqual(source.sketch);
    const launch = play.advance(0, idleInput);
    expect(play.companionTarget).toBe('marker-0');
    const first = launch.poses.find((p) => p.id === scout!.id)!;
    expect(first.z).toBeLessThan(launch.poses.find((p) => p.id === 'ride')!.z);
    expect(first.y > 0).toBe(movement === 'Fly');
    const targets = new Set<string>();
    for (let tick = 0; tick < 480; tick++) {
        const input = { ...idleInput, move: tick < 60 ? 0 : 1 };
        const frame = play.advance(1 / 60, input);
        const baseline = alone.advance(1 / 60, input);
        if (play.companionTarget) {
            targets.add(play.companionTarget);
        }
        if (tick % 30 === 0) {
            expect({ ...frame, poses: frame.poses.filter((p) => p.id !== scout!.id) }).toEqual(baseline);
        }
    }
    expect([...targets]).toEqual(['marker-0', 'marker-1', 'marker-3']);
    expect(play.advance(0, idleInput).game?.result).toBe('solo won');
    play.setCompanion({ home: source, here: false, travelling: false });
    expect(play.companionTarget).toBeUndefined();
    expect(play.advance(0, idleInput)).toEqual(alone.advance(0, idleInput));
});

it('excludes rooms, previews, the plain Rescue template and local course objects from adventure scouting', () => {
    const course = createAdventure({ world: base, source, power: 'Drive', adventure: 'Rescue' }).right!;
    const room = new SoloPlay(course);
    room.access = new HostPermissions('host', 2, (id) => id);
    const invitation = { home: source, here: false, travelling: true };
    expect(room.setCompanion(invitation)).toBeUndefined();
    expect(new SoloPlay(course, 'ride').setCompanion(invitation)).toBeUndefined();
    expect(new SoloPlay(instantiate(base, 'Rescue')).setCompanion(invitation)).toBeUndefined();
    expect(new SoloPlay(course).setCompanion({ ...invitation, home: course.objects[0], here: true })).toBeUndefined();
});

it.each(['Ground', 'Swim', 'Fly'] as const)('guides the Lighthouse crossing with %s while the player earns every step', (movement) => {
    const course = createAdventure({ world: base, source, power: 'Boat', adventure: 'The Lost Lighthouse' }).right!;
    const play = new SoloPlay(course);
    const alone = new SoloPlay(course);
    play.startAtCreation('ride');
    alone.startAtCreation('ride');
    const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement });
    expect(visitor?.sketch).toEqual(source.sketch);
    const launch = play.advance(0, idleInput);
    const first = launch.poses.find((p) => p.id === visitor!.id)!;
    expect(first.z).toBeLessThan(7);
    if (movement === 'Swim') {
        expect(Math.abs(first.x)).toBeGreaterThan(1.75);
    }
    expect(first.y < 0).toBe(movement === 'Swim');
    expect(!!first.travel?.flying).toBe(movement !== 'Swim');
    const targets = new Set<string>();
    let frame = launch;
    for (let tick = 0; tick < 600 && !frame.game?.result; tick++) {
        const input = { ...idleInput, move: tick < 60 ? 0 : 1 };
        frame = play.advance(1 / 60, input);
        const baseline = alone.advance(1 / 60, input);
        if (play.companionTarget) {
            targets.add(play.companionTarget);
        }
        if (tick % 30 === 0) {
            expect({ ...frame, poses: frame.poses.filter((p) => p.id !== visitor!.id) }).toEqual(baseline);
        }
    }
    expect([...targets]).toEqual(['sunstone', 'sea-gate', 'lighthouse']);
    expect(frame.game?.result).toBe('solo won');
    expect(play.companionTarget).toBeUndefined();
    expect(frame.poses.find((p) => p.id === visitor!.id)!.z).toBeLessThan(first.z - 8);
});

it.each(['The Lost Lighthouse', 'The Flooded Village'] as const)(
    'keeps a walking friend alongside an airborne rider over the water in %s',
    (adventure) => {
        const course = createAdventure({ world: base, source, power: 'Fly', adventure }).right!;
        const play = new SoloPlay(course);
        play.startAtCreation('ride');
        const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement: 'Ground' })!;
        for (let tick = 0; tick < 150; tick++) {
            play.advance(1 / 60, { ...idleInput, lift: 1 });
        }
        const { poses } = play.advance(0, idleInput);
        const ride = poses.find((pose) => pose.id === 'ride')!;
        const scout = poses.find((pose) => pose.id === visitor.id)!;
        expect(ride.y).toBeGreaterThan(10);
        expect(Math.abs(scout.y - ride.y)).toBeLessThan(1);
        expect(scout.travel?.flying).toBe(true);
    }
);

it('keeps a winged scout below the quest strip and inside a phone at the trout', () => {
    const ride = { ...source, sketch: starter(starterPatterns.Car) };
    const course = createAdventure({ world: base, source: ride, power: 'Drive', adventure: 'Rescue' }).right!;
    const play = new SoloPlay(course);
    play.startAtCreation('ride');
    const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement: 'Fly' })!;
    const aspect = 390 / 844;
    const frame = play.advance(0, { ...idleInput, aspect });
    const scout = frame.poses.find((p) => p.id === visitor.id)!;
    const camera = frame.camera;
    const distance = camera.z - scout.z;
    const angle = Math.atan2(scout.y + 0.65 - camera.y, distance) - camera.pitch;
    expect(Math.tan(angle) / Math.tan(29 * Math.PI / 180)).toBeLessThan(.57);
    expect(Math.abs(scout.x) + .8).toBeLessThan(distance * aspect * Math.tan(29 * Math.PI / 180));
});

it('fits both a single pixel and a full canvas beside the boat without changing the home artwork', () => {
    const course = createAdventure({ world: base, source, power: 'Boat', adventure: 'The Lost Lighthouse' }).right!;
    const play = new SoloPlay(course);
    play.startAtCreation('ride');
    for (const width of [1, 64]) {
        const sketch = { ...source.sketch, depth: 1, grid: source.sketch.grid.map((_, index) => index < width ? 1 : 0) };
        const drawing = { ...source, sketch };
        const visit = play.setCompanion({ home: drawing, here: false, travelling: true, movement: 'Swim' })!;
        const metres = width * .1 * visit.scale!;
        expect(metres).toBeGreaterThan(.6);
        expect(metres).toBeLessThan(1.5);
        expect(visit.sketch).toEqual(sketch);
        const pose = play.advance(0, idleInput).poses.find((p) => p.id === visit.id)!;
        expect(pose.y).toBeLessThan(0);
        expect(pose.lit).toBe(true);
    }
});

it.each(['Fly', 'Swim'] as const)('keeps the %s companion level on arrival, turns with the player and settles', (movement) => {
    const play = new SoloPlay(channel());
    const face = computeVolume(source.sketch).cells.findIndex(Boolean) * 6;
    const fin = { ...stripedFin, face, flip: false, tint: 0xf022ac };
    const swimmer = { ...source, swimDesign: { version: 1, heading: 'Right', fin } } as const;
    play.setCompanion({
        home: movement === 'Fly' ? source : swimmer,
        movement,
        here: false,
        travelling: true,
        entry: 'arrival'
    });
    const fly = (turn: number, move: number) => play.advance(1 / 60, { ...idleInput, move, lookX: turn * .04 }, 'Fly').poses[0];
    let first;
    for (let tick = 0; tick < 200; tick++) {
        const pose = fly(0, 1);
        first ??= pose;
    }
    expect(first?.turnDegrees).toBe(0);
    const curve = Array.from({ length: 22 }, () => fly(1, 0));
    expect(Math.abs(curve.at(-1)!.turnDegrees!)).toBeGreaterThan(20);
    for (let tick = 0; tick < 90; tick++) {
        fly(0, 0);
    }
    expect(fly(0, 0).turnDegrees).toBe(0);
});

it('lets a drawing fly on its own fins both at home and in a different world', () => {
    for (const here of [true, false]) {
        const play = new SoloPlay(here ? home : createWorld('away'));
        const item = play.setCompanion({ home: source, travelling: true, here, movement: 'Fly', withoutWings: true });
        expect(item).toBeDefined();
        expect(item?.travelDesign).toBeUndefined();
        expect(play.advance(1 / 60, idleInput).poses.find((pose) => pose.id === item?.id)?.y).toBeGreaterThan(0);
    }
});
