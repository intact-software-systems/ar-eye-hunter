import { expect, it } from 'vitest';

import { computeSize, computeVolume } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter, starterPatterns } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { storyHarbour } from '../../../../../apps/fjordfall/src/games/story/story-harbour.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { defaultRoom, roomPlan } from '../../../../../apps/fjordfall/src/terrain/authoring/room-plan.ts';
import { shuttle } from '../../../../../apps/fjordfall/src/terrain/authoring/shuttle.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';
const world = { ...createWorld('rail'), sketch: starter(starterPatterns.Car), terrain: createTerrain('Grasslands', 256, 715) };
const center = { x: 0, y: 0, z: 7 };
it.each(['Rail', 'Cable'] as const)('takes a passenger and a post parcel on the %s car', (kind) => {
    const route = shuttle(world, center, kind);
    expect(route.issue).toBe('');
    expect(validateWorld(route.world)).toEqual([]);
    const play = new SoloPlay(route.world);
    expect(play.advance(0, idleInput).prompt).toContain('Ride');
    const frame = play.advance(1 / 30, { ...idleInput, interact: true });
    expect(frame.occupied).toBeTruthy();
    let delivered = false;
    for (let i = 0; i < 400; i++) {
        const f = play.advance(1 / 60, idleInput);
        const car = f.poses.find((item) => item.id === frame.occupied)!;
        if (car.z < 0 && car.parcel === 'Carrying') {
            expect(f.occupied).toBe(car.id);
        }
        if (f.poses.some((p) => p.parcel === 'Delivered')) {
            expect(car.z).toBeLessThan(-2);
            delivered = true;
            break;
        }
    }
    expect(delivered).toBe(true);
    const arrived = play.advance(1 / 30, { ...idleInput, interact: true });
    expect(arrived.occupied).toBeUndefined();
    expect(arrived.camera.z).toBeLessThan(0);
});
it('returns the car without unloading when the far station is gone', () => {
    const local = shuttle(world, center, 'Rail').world;
    const play = new SoloPlay({ ...local, objects: local.objects.filter((o) => o.name !== 'Far stop') });
    let nearest = -100;
    for (let i = 0; i < 730; i++) {
        const frame = play.advance(1 / 60, idleInput);
        expect(frame.poses.some((p) => p.parcel === 'Delivered')).toBe(false);
        if (i > 470) {
            nearest = Math.max(nearest, frame.poses.find((p) => p.parcel === 'Carrying')?.z ?? -100);
        }
    }
    expect(nearest).toBeGreaterThan(6);
});

it('still runs the railway when the mail boat is waiting for its light', () => {
    const local = shuttle(world, center, 'Rail').world;
    const harbour = storyHarbour('quay').objects.filter((o) => o.id.startsWith('mail-') || o.id === 'port-light');
    const together = { ...local, objects: [...local.objects, ...harbour] };
    expect(validateWorld(together)).toEqual([]);
    const play = new SoloPlay(together);
    for (let i = 0; i < 100; i++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.advance(0, idleInput).poses.find((p) => p.id === local.objects[0].id)?.z).toBeLessThan(6);
});
it('leaves empty if the near stop is missing', () => {
    const local = shuttle(world, center, 'Rail').world;
    const play = new SoloPlay({ ...local, objects: local.objects.filter((o) => o.name !== 'Near stop') });
    for (let i = 0; i < 400; i++) {
        expect(play.advance(1 / 60, idleInput).poses.some((o) => o.parcel)).toBe(false);
    }
});
it('rests the cable on the drawn roof and keeps the spawn clear', () => {
    const [car, , wire] = shuttle(world, center, 'Cable').world.objects;
    expect(wire.height).toBeCloseTo(car.height! + computeSize(computeVolume(car.sketch), car.scale).height);
    expect(shuttle(world, { x: 0, z: 10 }, 'Cable').world).toBe(world);
});
it('leaves rail-side clearance for a full-width train', () => {
    const wide = { ...world, sketch: { ...world.sketch, grid: world.sketch.grid.map(() => 1) } };
    const result = shuttle(wide, center, 'Rail');
    expect(result.issue).toBe('');
    const [car, stop] = result.world.objects;
    expect(stop.x - car.x).toBeGreaterThan(2.1);
});
it('pulses the arrival rule and lets the passenger walk into the raised home', () => {
    const local = shuttle({ ...world, terrain: createTerrain('Blank world', 256, 715) }, center, 'Cable').world;
    const home = roomPlan(local, { x: 0, z: -9, y: 0 }, { ...defaultRoom, width: 12, door: 4, style: 'Treehouse' });
    expect(home.issue).toBe('');
    const play = new SoloPlay(home.world);
    play.advance(1 / 60, { ...idleInput, interact: true });
    let flash = false;
    for (let i = 0; i < 320; i++) {
        const frame = play.advance(1 / 60, idleInput);
        if (frame.poses.some((o) => o.parcel === 'Delivered' && o.lit)) {
            flash = true;
        }
    }
    expect(flash).toBe(true);
    let walk = play.advance(1 / 60, { ...idleInput, interact: true });
    for (let i = 0; i < 150; i++) {
        walk = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(walk.camera.z).toBeLessThan(-9);
    expect(walk.camera.y).toBeCloseTo(4.6, 0);
});
it('returns a boarded passenger and parcel if a stop retracts mid-trip', () => {
    const local = shuttle(world, center, 'Rail').world;
    const objects = local.objects.map((o) =>
        o.name === 'Far stop'
            ? { ...o, rules: [{ trigger: 'Timer' as const, id: 'retract', seconds: 2, actions: [{ target: 'self', kind: 'Open' as const }] }] }
            : o
    );
    const play = new SoloPlay({ ...local, objects });
    const boarded = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(boarded.occupied).toBeTruthy();
    for (let i = 0; i < 710; i++) {
        const frame = play.advance(1 / 60, idleInput);
        expect(frame.occupied).toBe(boarded.occupied);
        expect(frame.poses.find((o) => o.id === boarded.occupied)?.parcel).toBe('Carrying');
    }
    const exit = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(exit.occupied).toBeUndefined();
    expect(exit.camera.z).toBeGreaterThan(5);
});
