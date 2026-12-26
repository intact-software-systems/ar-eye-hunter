import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createTestCourse } from '../../../../apps/fjordfall/src/play/create-test-course.ts';
import {
    idleInput,
    SoloPlay,
    type PlayInput
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('cove');
const boot: WorldObject = {
    ...createObject(world, 'boot', { x: 0, z: 8 }),
    sketch: {
        ...world.sketch,
        depth: 3,
        grid: world.sketch.grid.map((_, i) => Number(i < 640 && (i % 64 < 3 || (i >= 512 && i % 64 < 17))))
    },
    abilities: { ...defaults, enabled: ['Drive', 'Fly'] }
};
const decorated: WorldObject = { ...boot, travelDesign: { version: 1, ...travelParts } };
const ahead = { ...idleInput, move: 1 };

function advance(play: SoloPlay, ticks: number, input: PlayInput) {
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < ticks; i++) {
        frame = play.advance(1 / 60, input);
    }
    expect(frame.occupied).toBe(boot.id);
    return frame.poses.find((pose) => pose.id === boot.id)!;
}

it('rolls only the accepted distance through impact, waiting and reversing without changing collisions', () => {
    const barrier = { ...boot, id: 'wall', z: 6 };
    function drive(item: WorldObject) {
        const play = new SoloPlay({ ...world, objects: [item, barrier] }, item.id, { mode: 'workshop' });
        const impact = advance(play, 60, ahead);
        const blocked = advance(play, 30, ahead);
        const reverse = advance(play, 45, { ...idleInput, move: -1 });
        const idle = advance(play, 60, idleInput);
        const parked = advance(play, 30, idleInput);
        return [impact, blocked, reverse, idle, parked];
    }
    const plain = drive(boot);
    const poses = drive(decorated);
    const [impact, blocked, reverse, idle, parked] = poses;
    expect(impact.z).toBeCloseTo(6.3, 1);
    expect(blocked.z).toBe(impact.z);
    expect(reverse.z).toBeGreaterThan(impact.z);
    expect(parked.z).toBe(idle.z);
    for (const [index, { travel, springs, turnDegrees, ...pose }] of poses.entries()) {
        expect(turnDegrees).toBe(0);
        expect(springs).toEqual({ Firm: 0, Soft: 0 });
        expect(pose).toEqual(plain[index]);
        expect(travel?.metres).toBeCloseTo(8 - pose.z);
    }
});

it('holds the last wheel angle while flying and settles the wings on elevated ground', () => {
    const play = new SoloPlay(createTestCourse(world, decorated), boot.id, { mode: 'workshop' });
    const ramp = advance(play, 120, ahead);
    expect(ramp.y).toBeGreaterThan(0);
    expect(ramp.travel?.flying).toBe(false);
    const lifted = advance(play, 30, { ...ahead, lift: 1 });
    expect(lifted.z).toBeLessThan(ramp.z);
    expect(lifted.travel).toEqual({ flying: true, metres: ramp.travel?.metres });
    const landed = advance(play, 120, { ...idleInput, lift: -1 });
    expect(landed.y).toBeGreaterThan(0);
    expect(landed.travel?.flying).toBe(false);
});

it('does not send presentation fields in room frames', () => {
    const room = new SoloPlay({ ...world, objects: [decorated] });
    const frame = room.advanceRoom(1 / 60, new Map([['guest', idleInput]])).get('guest');
    expect(frame?.poses[0]).toBeDefined();
    expect(frame?.poses[0]).not.toHaveProperty('travel');
    expect(frame?.poses[0]).not.toHaveProperty('springs');
    expect(frame?.poses[0]).not.toHaveProperty('turnDegrees');
});

it('changes form on command, keeping the same vehicle and yielding to manual lift', () => {
    const play = new SoloPlay({ ...world, objects: [decorated] }, boot.id, { mode: 'workshop' });
    advance(play, 1, idleInput);
    expect(play.transformation?.form).toBe('Wheels');
    play.transform('other', 'Wings');
    expect(advance(play, 30, idleInput).travel?.flying).toBe(false);
    play.transform(boot.id, 'Wings');
    const sky = advance(play, 90, ahead);
    expect(play.transformation?.form).toBe('Wings');
    expect(sky.y).toBeCloseTo(4);
    expect(sky.z).toBeLessThan(8);
    play.transform(boot.id, 'Wheels');
    advance(play, 12, idleInput);
    const manual = advance(play, 2, { ...idleInput, lift: 1 });
    expect(advance(play, 30, idleInput).y).toBeCloseTo(manual.y);
    play.transform(boot.id, 'Wheels');
    const road = advance(play, 90, idleInput);
    expect(road.y).toBeCloseTo(0);
    expect(play.transformation?.form).toBe('Wheels');
    expect(road.travel?.flying).toBe(false);
});

it('does not offer a transformation on a plain driver or a flyer without wheels', () => {
    for (const item of [boot, { ...decorated, abilities: { ...defaults, enabled: ['Fly'] as const } }]) {
        const play = new SoloPlay({ ...world, objects: [item] }, boot.id, { mode: 'workshop' });
        advance(play, 1, idleInput);
        expect(play.transformation?.form).toBeUndefined();
        play.transform(boot.id, 'Wings');
        expect(advance(play, 40, idleInput).y).toBeCloseTo(0);
    }
});

it('keeps a nonfloating hybrid airborne over open water', () => {
    const vehicle: WorldObject = { ...decorated, x: 8, z: -12, material: 'Metal' };
    const play = new SoloPlay({ ...world, objects: [vehicle] }, boot.id, { mode: 'workshop' });
    advance(play, 1, idleInput);
    play.transform(boot.id, 'Wings');
    expect(advance(play, 90, idleInput).y).toBeCloseTo(4);
    play.transform(boot.id, 'Wheels');
    expect(advance(play, 90, idleInput).travel?.flying).toBe(true);
});
