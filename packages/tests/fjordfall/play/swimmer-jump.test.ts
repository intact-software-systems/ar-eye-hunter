import { expect, it } from 'vitest';

import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { createPlayObjects } from '../../../../apps/fjordfall/src/play/session/create-play-objects.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = {
    ...createTerrain('Blank world', 256, 3),
    edits: Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => i - 10).flatMap((x) =>
            Array.from({ length: 18 }, (_, j) => j - 9).flatMap((z) => (x < -5 ? [-1] : [-1, -2]).map((y) => [[x, y, z].join(','), 'Water' as const]))
        )
    )
};
const pond = { ...createWorld('pond'), terrain };
const fish: WorldObject = {
    ...createObject(pond, 'swimmer', { x: 1, z: 0 }),
    solid: false,
    speed: 2,
    sketch: createTrout(),
    swim: { personality: 'Playful', mode: 'Free swim', radius: 6, route: [] }
};
const bay = { ...pond, objects: [fish] };

it('breaches on a gravity arc and lands over deep water even when a bank stops forward travel', () => {
    function run(hz: number) {
        const play = new SoloPlay(bay);
        const trace = [];
        for (let i = 1; i <= 6 * hz; i++) {
            const p = play.advance(1 / hz, idleInput).poses[0];
            if (i % (hz / 30) === 0) {
                trace.push(p);
            }
        }
        return trace;
    }
    const trace = run(60);
    expect(trace).toEqual(run(30));
    const top = trace.reduce((best, p, i) => p.y > trace[best].y ? i : best, 0);
    expect(trace[top].y).toBeGreaterThan(0);
    expect(trace[top - 8].rz).toBeLessThan(-.1);
    expect(trace[top + 8].rz).toBeGreaterThan(.1);
    expect(trace.at(-1)!.rz).toBe(0);
    expect((trace[top - 1].y - 2 * trace[top].y + trace[top + 1].y) * 900).toBeCloseTo(-9.81, 4);
    expect(trace.at(-1)!.y).toBeLessThan(-1.6);
    for (const point of trace) {
        expect(swimmingWater(terrain, point, { height: 1.92, radius: Math.hypot(4.4, .6) / 2 })).toBe(true);
    }
});

it('keeps paths and manual dives underwater and lets an airborne swimmer land before taking control', () => {
    const route = [{ x: 2, z: 0, depth: .26 }];
    const guided = new SoloPlay({ ...bay, objects: [{ ...fish, swim: { ...fish.swim!, mode: 'Follow path', route } }] });
    const manual = new SoloPlay(bay);
    const playful = new SoloPlay(bay);
    const control = { id: fish.id, mode: 'Become' as const };
    let jumped = false;
    let finalHeight = 0;
    for (let i = 0; i < 330; i++) {
        expect(guided.advance(1 / 60, idleInput).poses[0].y).toBeLessThan(-1.59);
        expect(manual.advance(1 / 60, idleInput, control).poses[0].y).toBeLessThan(-1.59);
        const p = playful.advance(1 / 60, idleInput, jumped ? control : undefined).poses[0];
        if (p.y > 0) {
            expect(playful.feed(fish.id)).toBe(false);
            jumped = true;
        }
        if (jumped) {
            expect(Math.abs(p.y - finalHeight)).toBeLessThan(.14);
        }
        finalHeight = p.y;
    }
    expect(jumped).toBe(true);
    expect(finalHeight).toBeLessThan(-1.59);
});

it('keeps a jumper inside Stay nearby even when it reaches the boundary in flight', () => {
    const confined = { ...fish, swim: { ...fish.swim!, mode: 'Stay nearby' as const, radius: 1 } };
    const play = new SoloPlay({ ...bay, objects: [confined] });
    const trace = Array.from({ length: 300 }, () => play.advance(1 / 60, idleInput).poses[0]);
    expect(trace.some((p) => p.y > 0)).toBe(true);
    for (const p of trace) {
        expect(Math.hypot(p.x - fish.x, p.z - fish.z)).toBeLessThanOrEqual(1);
    }
    expect(trace.at(-1)!.y).toBeLessThan(-1.6);
});

it('stops over deep water before a solid creation blocks the landing', () => {
    const wall = { ...fish, id: 'wall', solid: true, swim: undefined, x: -4.4 };
    const objects = createPlayObjects({ ...pond, objects: [fish, wall] });
    const swimmer = objects.find((body) => body.item.id === fish.id)!;
    const space = { objects, terrain, walkers: [], occupied: new Set<typeof swimmer>() };
    for (let tick = 180; tick <= 260; tick++) {
        moveObjects([], space, tick);
        expect(swimmer.box.x).toBeGreaterThanOrEqual(wall.x + 4.4 - 1e-6);
    }
    expect(swimmer.box.x).toBeLessThan(.05);
    expect(swimmer.altitude).toBeCloseTo(-1.72);
    expect(swimmer.breach).toBeUndefined();
});

it('keeps winged fish over safe water during manual flight and returns to the same route', () => {
    const hybrid = {
        ...fish,
        travelDesign: { version: 1 as const, wings: travelParts.wings },
        swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ x: 2, z: 0, depth: .1 }] }
    };
    const control = { id: fish.id, mode: 'Become' as const };
    const play = new SoloPlay({ ...bay, objects: [hybrid] });
    let high = 0;
    for (let i = 0; i < 360; i++) {
        const pose = play.advance(1 / 60, { ...idleInput, lift: 1, move: 1 }, control).poses[0];
        high = Math.max(high, pose.y);
        expect(pose.x).toBeGreaterThan(-5);
    }
    expect(high).toBeGreaterThan(1);
    let returned = high;
    for (let i = 0; i < 420; i++) {
        returned = play.advance(1 / 60, idleInput).poses[0].y;
    }
    expect(returned).toBeLessThan(-1);
    expect(hybrid.swim.route).toEqual([{ x: 2, z: 0, depth: .1 }]);
});
