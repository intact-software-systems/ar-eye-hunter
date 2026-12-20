import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { secretIslands } from '../../../../apps/fjordfall/src/home/secret-islands.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { COVE_GROUND } from '../../../../apps/fjordfall/src/world/cove.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const phone = { ...idleInput, aspect: 390 / 844 };
function garage(scale: number, x = 0) {
    const base = createWorld('garage');
    const grid = Array.from({ length: 4096 }, (_, i) => i % 64 < 52 && i < 38 * 64 ? 4 : 0);
    const car = createObject({ ...base, sketch: { ...base.sketch, grid } }, 'car', { x, z: 7.5 });
    return { ...base, objects: [{ ...car, scale, abilities: { ...defaults, enabled: ['Drive' as const] } }] };
}

it.each([-2, 0, 2])('fits a parked car across a phone without moving the start or losing Drive at x=%i', (x) => {
    const world = garage(1, x);
    const play = new SoloPlay(world);
    for (const time of [0, .1]) {
        const { camera, prompt } = play.advance(time, phone);
        expect(prompt).toMatch(/^Drive/);
        expect(play.walkingView()).toMatchObject({ x: 0, z: 10 });
        expectCarFits(camera, x, phone.aspect);
    }
    const near = play.advance(.05, { ...phone, camera: true });
    expect(near.camera.z).toBe(10);
    expect(play.advance(.05, { ...phone, interact: true }).occupied).toBe('car');
});

it('keeps a small parked car in first person', () => {
    expect(new SoloPlay(garage(.2)).advance(0, phone).camera.z).toBe(10);
});

it('frames the whale before boarding and releases the arrival camera inside', () => {
    const play = new SoloPlay(secretIslands('trip'));
    const outside = play.advance(.05, phone);
    const lens = project(outside.camera, phone.aspect);
    const hull = new Vector3(0, 0, 7.5).project(lens);
    const head = new Vector3(0, 1.8, 10).project(lens);
    expect(hull.y).toBeGreaterThan(head.y);
    for (let i = 0; i < 120 && play.walkingView()!.x > -5; i++) {
        play.advance(1 / 60, { ...phone, move: 1 });
    }
    expect(play.walkingView()!.x).toBeLessThan(-5);
    expect(play.advance(.05, phone).camera.z).toBeCloseTo(play.walkingView()!.z);
});

function project(camera: PlayFrame['camera'], aspect: number) {
    const lens = new PerspectiveCamera(58, aspect, .025, 500);
    lens.position.set(camera.x, camera.y, camera.z);
    lens.rotation.set(camera.pitch, camera.yaw, 0, 'YXZ');
    lens.updateMatrixWorld();
    return lens;
}

function expectCarFits(camera: PlayFrame['camera'], x: number, aspect: number) {
    const lens = project(camera, aspect);
    for (const side of [x - 2.6, x + 2.6]) {
        for (const y of [0, 3.8]) {
            for (const z of [7.2, 7.8]) {
                const corner = new Vector3(side, y, z).project(lens);
                expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThan(.97);
                expect(Math.abs(corner.z)).toBeLessThan(1);
            }
        }
    }
}
it('reframes after rotating the screen and taking a small step', () => {
    const play = new SoloPlay(garage(1, 2));
    play.advance(0, phone);
    for (const aspect of [1.7, 320 / 568, phone.aspect]) {
        expectCarFits(play.advance(.05, { ...phone, aspect, strafe: -1 }).camera, 2, aspect);
    }
});

it('stops at the wall behind the player', () => {
    const world = garage(1);
    const wall = { ...world.objects[0], id: 'wall', z: 12 };
    const frame = new SoloPlay({ ...world, objects: [...world.objects, wall] }).advance(0, phone);
    expect(frame.camera.z).toBeLessThan(11.7);
});

it('returns to walking after leaving the parked ride behind', () => {
    const play = new SoloPlay(garage(1));
    play.advance(.05, phone);
    for (let i = 0; i < 120; i++) {
        play.advance(1 / 60, { ...phone, strafe: 1 });
    }
    const away = play.advance(.05, phone);
    expect(away.prompt).toBe('');
    expect(away.camera.z).toBeCloseTo(play.walkingView()!.z);
});

it('includes the fitted wings beyond the painted body', () => {
    const world = garage(1);
    const car = { ...world.objects[0], travelDesign: { version: 1 as const, ...travelParts } };
    const frame = new SoloPlay({ ...world, objects: [car] }).advance(0, phone);
    const lens = project(frame.camera, phone.aspect);
    for (const x of [-4.4, 4.4]) {
        expect(Math.abs(new Vector3(x, 2.6, 7.5).project(lens).x)).toBeLessThan(.97);
    }
});

it.each([phone.aspect, 320 / 568, 414 / 736, .75, 1.6])('shows the bridge beyond a parked winged car at aspect %f', (aspect) => {
    const world = garage(1);
    for (const forward of [1, 3]) {
        const car = { ...world.objects[0], forward, travelDesign: { version: 1 as const, wings: travelParts.wings } };
        const frame = new SoloPlay({ ...world, objects: [car] }).advance(0, { ...phone, aspect });
        const lens = project(frame.camera, aspect);
        const approach = new Vector3(0, 0, COVE_GROUND[1].maxZ).project(lens);
        // Leave the top eighth for the HUD and the rails above the bridge deck.
        expect(approach.y).toBeLessThan(.75);
        expect(approach.y).toBeGreaterThan(new Vector3(0, 3.8, car.z).project(lens).y);
        expect(frame.prompt).toMatch(/^Drive/);
    }
});

it('shows the whole first sculpture on entry without offering a ride', () => {
    const base = garage(1);
    const { abilities, ...statue } = base.objects[0];
    const play = new SoloPlay({ ...base, objects: [statue] });
    for (const time of [0, .1]) {
        const frame = play.advance(time, phone);
        expect(frame.prompt).toBe('');
        expectCarFits(frame.camera, 0, phone.aspect);
    }
    expect(play.advance(.05, { ...phone, camera: true }).camera.z).toBe(10);
});

it('fits a flying creation without wheels when returning on foot', () => {
    const base = garage(1);
    const flyer = { ...base.objects[0], abilities: { ...defaults, enabled: ['Fly' as const] } };
    const play = new SoloPlay({ ...base, objects: [flyer] });
    const frame = play.advance(.05, phone);
    expectCarFits(frame.camera, 0, phone.aspect);
    expect(frame.prompt).toMatch(/^Drive/);
});
