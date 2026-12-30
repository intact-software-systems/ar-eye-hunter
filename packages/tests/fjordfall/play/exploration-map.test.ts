import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { littleFjordVillage } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import {
    distanceLabel,
    landmarks,
    mapArea,
    mapPosition,
    mapSurface,
    navigate,
    Navigation,
    observer,
    placementLandmarks,
    pointOnMap
} from '../../../../apps/fjordfall/src/play/exploration-map.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { cabinPineAt } from '../../../../apps/fjordfall/src/terrain/archipelago-shore.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { shellBank } from '../../../../apps/fjordfall/src/terrain/shell-bank.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const home = createWorld('home');
const origin = { x: 0, z: 10, yaw: 0 };
it('keeps the cove crossing centred and maps north to smaller z', () => {
    const area = mapArea(home, origin, false);
    expect(pointOnMap(area, { u: .5, v: .5 })).toEqual({ x: 0, z: -12 });
    expect(mapPosition(area, origin).v).toBeGreaterThan(.5);
    expect(mapSurface(home, { x: 0, z: -12 })).toBe('Wood');
    expect(mapSurface(home, { x: 10, z: -12 })).toBe('Water');
    expect(landmarks(home, [])).toContainEqual({ name: 'Bridge', x: 0, z: -14 });
});
it('projects a 2 km world and zooms near an edge without placing pins outside', () => {
    const world = { ...home, terrain: createTerrain('Grasslands', 2000, 2) };
    const corner = { x: 993, z: -991 };
    const whole = mapArea(world, corner, false);
    expect(mapPosition(whole, corner)).toEqual({ u: .9965, v: .0045 });
    const near = mapArea(world, corner, true);
    expect(pointOnMap(near, mapPosition(near, corner))).toEqual(corner);
    const edge = pointOnMap(near, { u: 1.1, v: -.1 });
    expect(edge.x).toBeLessThan(1000);
    expect(edge.x).toBeGreaterThan(999);
    expect(edge.z).toBeGreaterThanOrEqual(-1000);
});
it('marks a real island dock and omits it after replacement', () => {
    const world = { ...home, terrain: starterTerrain('Archipelago') };
    const dock = landmarks(world, []).find((p) => p.name === 'Dock')!;
    expect(mapSurface(world, dock)).toBe('Wood');
    expect(landmarks({ ...home, terrain: createTerrain('Archipelago', 256, 715) }, []).some((p) => p.name === 'Dock')).toBe(false);
});
it('lets a swimmer find the big rock by the shell only while the landmark is present', () => {
    const world = { ...home, terrain: starterTerrain('Archipelago') };
    const play = new SoloPlay(world);
    const map = new Navigation();
    function rock() {
        map.update(play.advance(1 / 60, idleInput), play.walkingPosition(), undefined);
        return map.snapshot(world)?.places.find((place) => place.name === 'Big rock by the shell');
    }
    expect(rock()).toBeUndefined();
    play.exploreShore();
    expect(rock()).toMatchObject(shellBank);
});
it('uses the avatar in third person and the camera in free flight', () => {
    const play = new SoloPlay(home);
    const frame = play.advance(.05, { ...idleInput, camera: true });
    expect(frame.camera.z).toBeGreaterThan(10);
    expect(observer(frame, play.walkingPosition(), undefined)).toEqual({ ...origin, y: 0 });
    expect(observer(frame, play.walkingPosition(), 'Fly').z).toBe(frame.camera.z);
});
const trout = {
    sketch: createTrout(),
    speed: 2,
    solid: false,
    swim: { mode: 'Free swim', radius: 6, personality: 'Lazy', route: [] }
} as const;
it('recognises the last reachable water beside a pin between grid points', () => {
    const fish = { ...createObject(home, 'fish', { x: 11, z: -14 }), ...trout };
    const play = new SoloPlay({ ...home, objects: [fish] });
    const view = { mode: 'Become', id: fish.id } as const;
    const map = new Navigation();
    const pin = { name: 'Pin', x: 11, z: 1.7 };
    expect(play.swimNear(view, pin).right).toEqual({ x: 11, z: -10.5 });
    const frame = play.advance(0, idleInput, view);
    map.target = { ...pin, swamNearby: true };
    expect(map.update(frame, undefined, view)).toBe('Pin · Arrived nearby · 12 m');
    map.target = { ...map.target, z: 1.8 };
    expect(map.update(frame, undefined, view)).toBe('Pin · Ahead · 12 m');
    map.target = pin;
    expect(map.update(frame, undefined, view)).toBe('Pin · Nearby · Ahead · 12 m');
});
it.each(['Left', 'Right'] as const)('guides a %s-facing swimmer along its actual forward path', (heading) => {
    const fish = {
        ...createObject(home, 'fish', { x: 22.5, z: 28.5 }),
        ...trout,
        swimDesign: { version: 1, heading }
    } as const;
    const play = new SoloPlay({ ...home, terrain: starterTerrain('Archipelago'), objects: [fish] });
    play.exploreShore();
    const view = { mode: 'Become', id: fish.id } as const;
    const map = new Navigation();
    map.target = { name: 'Rock', ...shellBank };
    const frame = play.advance(0, idleInput, view);
    const direction = heading === 'Left' ? 'Ahead right' : 'Behind left';
    expect(map.update(frame, undefined, view)).toBe('Rock · ' + direction + ' · 27 m');
    const next = play.advance(.1, { ...idleInput, move: 1 }, view).poses[0];
    const dx = next.x - fish.x;
    const dz = next.z - fish.z;
    const distance = Math.hypot(dx, dz);
    expect(distance).toBeGreaterThan(0);
    map.target = { name: 'Pin', x: fish.x + 10 * dx / distance, z: fish.z + 10 * dz / distance };
    expect(map.update(frame, undefined, view)).toBe('Pin · Nearby · Ahead · 10 m');
    const guided = play.advance(0, idleInput, { ...view, landmark: { x: fish.x, z: fish.z - 10 } });
    expect(map.update(guided, undefined, view)).toBe('Pin · Nearby · Ahead · 10 m');
    const watching = { ...view, mode: 'Follow' } as const;
    const follow = play.advance(0, idleInput, watching);
    expect(observer(follow, undefined, watching).yaw).toBe(follow.camera.yaw);
});
it('distinguishes swimming near a fixed waypoint from reaching it', () => {
    const view = { id: 'fish', mode: 'Become' } as const;
    const dock = { name: 'Dock', x: 0, z: -2 };
    expect(navigate({ from: origin, target: dock, poses: [], view })).toBe('Dock · Nearby · Ahead · 12 m');
    expect(navigate({ from: { ...origin, z: 11 }, target: dock, poses: [], view })).toBe('Dock · Ahead · 13 m');
    expect(navigate({ from: { ...origin, z: -1 }, target: dock, poses: [], view })).toBe('Dock · Arrived');
    expect(navigate({ from: origin, target: dock, poses: [], view: { ...view, ashore: true } })).toBe('Dock · Ahead · 12 m');
    expect(navigate({ from: origin, target: dock, poses: [], view: { ...view, mode: 'Follow' } })).toBe('Dock · Ahead · 12 m');
    const boat = { name: 'Boat', object: 'boat', x: 0, z: 1 };
    expect(navigate({ from: origin, target: boat, poses: [{ ...boat, id: 'boat' }], view })).toBe('Boat · Ahead · 9 m');
});
it('measures distance and direction relative to the current heading and handles arrival', () => {
    const target = { name: 'Hill', x: 10, z: 10 };
    expect(navigate({ from: origin, target, poses: [] })).toBe('Hill · Right · 10 m');
    expect(navigate({ from: { ...origin, yaw: -Math.PI / 2 }, target, poses: [] })).toBe('Hill · Ahead · 10 m');
    expect(navigate({ from: { ...origin, x: 9 }, target, poses: [] })).toBe('Hill · Arrived');
});
it('follows a moving creation and reports its disappearance without using the old position', () => {
    const world = { ...home, objects: [createObject(home, 'boat', origin)] };
    const poses = [{ x: 0, z: 1, id: 'boat' }];
    const target = landmarks(world, poses).find((p) => p.object === 'boat')!;
    expect(target.z).toBe(1);
    expect(navigate({ from: origin, target, poses: [{ ...poses[0], z: 23 }] })).toBe('Creation 1 · Behind · 13 m');
    expect(navigate({ from: origin, target, poses: [] })).toBe('Creation 1 · Unavailable');
});

it('shows the walking avatar in the chase view and hides it on returning to first person', () => {
    const play = new SoloPlay(home);
    play.advance(.04, idleInput);
    const toggle = { ...idleInput, camera: true };
    const chase = play.advance(.05, toggle);
    expect(chase.players).toEqual([{ id: 'solo', x: 0, z: 10, y: 0, yaw: 0 }]);
    expect(play.advance(.05, toggle).players).toEqual([]);
});
it('keeps both the bridge and the walking avatar inside the default chase view', () => {
    const play = new SoloPlay(home);
    play.advance(.04, idleInput);
    const { camera } = play.advance(.05, { ...idleInput, camera: true });
    const planes = frustum({ ...camera, aspect: 390 / 844 });
    for (const point of [{ z: -14, y: 2 }, { z: 10, y: 2 }, { z: 10, y: 0 }]) {
        expect(planes.every((test) => test({ x: 0, z: point.z - camera.z, y: point.y - camera.y }) >= 0)).toBe(true);
    }
});
it('disambiguates creation names including a name shared with a landmark', () => {
    const one = { ...createObject(home, 'a', origin), name: 'Bridge' };
    const two = { ...one, id: 'b' };
    const places = landmarks({ ...home, objects: [one, two] }, [{ ...one, z: 2 }, { ...two, z: 3 }]);
    expect(new Set(places.map((p) => p.name)).size).toBe(places.length);
});

it('uses the resolved swimmer shore for Spawn even when a solid creation blocks the first landing', () => {
    const terrain = starterTerrain('Archipelago');
    const grid = Array(4096).fill(0);
    grid.fill(2, 0, 32);
    const fish = {
        ...createObject(home, 'fish', { x: 17.5, z: 27.5 }),
        solid: false,
        sketch: { ...home.sketch, grid },
        swim: { mode: 'Stay nearby', personality: 'Playful', radius: 4, route: [] } as const
    };
    const wall = { ...createObject(home, 'wall', { x: 17.5, z: 37.5 }), sketch: { ...home.sketch, grid: Array(4096).fill(1), depth: 16 } };
    for (const objects of [[fish], [wall, fish]]) {
        const world = { ...home, terrain, objects };
        const play = new SoloPlay(world);
        const map = new Navigation();
        map.spawn = play.resetPoint();
        const frame = play.advance(0, idleInput);
        expect(play.resetPoint()).toEqual(map.spawn);
        const walk = play.walkingPosition()!;
        expect(walk.z).toBeGreaterThan(30);
        if (objects.length === 2) {
            expect(walk.x).not.toBe(17.5);
        }
        map.update(frame, walk, undefined);
        expect(map.snapshot(world)?.places[0]).toEqual({ name: 'Spawn', x: walk.x, z: walk.z });
        map.update(frame, { ...walk, x: 0, z: 10 }, undefined);
        expect(map.snapshot(world)?.places[0]).toEqual({ name: 'Spawn', x: walk.x, z: walk.z });
    }
});

it('looks up at a flyer, follows height changes and waits to announce arrival', () => {
    const play = new SoloPlay(home);
    const frame = play.advance(.05, idleInput);
    const navigation = new Navigation();
    navigation.target = { name: 'Kite', object: 'kite', x: 0, z: 0 };
    const { x, y, z } = frame.camera;
    const pose = { id: 'kite', x, y: y + 5, z: z - 6, rx: 0, rz: 0, yaw: 0, lit: false, animations: [] };
    function guide(height: number, depth: number) {
        return navigation.update({ ...frame, poses: [{ ...pose, y: height, z: depth }] }, undefined, 'Fly');
    }
    expect(guide(y + 5, z - 6)).toBe('Kite · Ahead · 6 m · ↑ 5 m above');
    expect(guide(y + 4, z)).toBe('Kite · ↑ 4 m above');
    expect(guide(y - 3, z)).toBe('Kite · ↓ 3 m below');
    expect(guide(y + .2, z)).toBe('Kite · Arrived');
    expect(navigation.update(frame, undefined, 'Fly')).toBe('Kite · Unavailable');
});

it('does not mistake the bank camera or another player for elevated feet', () => {
    const village = littleFjordVillage('guest');
    const play = new SoloPlay(village);
    const frame = play.advance(1 / 30, { ...idleInput, aspect: 390 / 844 });
    expect(frame.camera.y).toBeGreaterThan(3.6);
    const map = new Navigation();
    map.target = { name: 'Market', object: 'market', x: 0, z: 0 };
    const direction = map.update({ ...frame, players: [{ id: 'other', x: 0, y: 20, z: 0, yaw: 0 }] }, play.walkingPosition(), undefined);
    expect(direction).toContain('Ahead');
    expect(direction).not.toMatch(/below|above/);
});

it('shows only fixed landmarks during placement and omits the rock after a shore edit', () => {
    const terrain = starterTerrain('Archipelago');
    const world = { ...home, terrain };
    const places = placementLandmarks(world);
    expect(places.map((place) => place.name)).toContain('Dock');
    expect(places.some((place) => place.name === 'Spawn')).toBe(false);
    expect(places.find((place) => place.name === 'Big rock by the shell')).toMatchObject(shellBank);
    const edits = { ...terrain.edits, '-3,-1,17': 'Water' as const };
    const edited = placementLandmarks({ ...world, terrain: { ...terrain, edits } });
    expect(edited.some((place) => place.name === 'Big rock by the shell')).toBe(false);
});

it('does not understate a landmark distance just over ten metres', () => {
    expect(distanceLabel({ x: -8.3, z: 25.7 }, shellBank)).toBe('10.1 m');
    expect(distanceLabel({ x: -2.5, z: 27.5 }, shellBank)).toBe('10 m');
});

it('distinguishes neighbouring pines only while the tree and cabin still stand', () => {
    const terrain = starterTerrain('Archipelago');
    const perch = { x: 5.5, z: 8.5 };
    expect(cabinPineAt(terrain, perch)).toBe('Pine northwest of cabin');
    expect(cabinPineAt(terrain, { x: 3.5, z: 14.5 })).toBe('Pine west of cabin');
    expect(cabinPineAt(terrain, { x: 12.5, z: 7.5 })).toBe('Pine northeast of cabin');
    expect(cabinPineAt(terrain, { x: 3.5, z: 10.5 })).toBeUndefined();
    for (const removed of ['5,0,8', '5,6,8', '9,6,14']) {
        const edits = { ...terrain.edits };
        delete edits[removed];
        expect(cabinPineAt({ ...terrain, edits }, perch)).toBeUndefined();
    }
});
