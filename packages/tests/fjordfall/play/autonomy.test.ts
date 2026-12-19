import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { behaviors, defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { computeDistance, walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'agent', { x: 0, z: 5 }), sketch: createTrout() };
const box = { ...fish, id: 'box', z: 3 };
const dock = { ...fish, id: 'dock', z: 0 };
for (const kind of behaviors) {
    it('replays ' + kind + ' deterministically', () => {
        const behavior = { ...defaultBehavior(fish), kind, target: 'box', destination: 'dock', home: { x: 4, z: 5 }, route: [{ x: 3, z: 5 }], range: 8 };
        const scene = { ...world, objects: [{ ...fish, behavior }, box, dock] };
        expect(validateWorld(scene)).toEqual([]);
        function replay(hz: number) {
            const play = new SoloPlay(scene);
            for (let i = 0; i < hz; i++) {
                play.advance(1 / hz, idleInput);
            }
            return play.advance(0, idleInput).poses;
        }
        const poses = replay(60);
        expect(replay(30)).toEqual(poses);
        expect(replay(144)).toEqual(poses);
        const agent = poses.find((p) => p.id === 'agent')!;
        if (kind === 'React') {
            expect(agent.lit).toBe(true);
        }
        else {
            expect(Math.hypot(agent.x, agent.z - 5)).toBeGreaterThan(0.1);
        }
    });
}

it('rejects dangling and cyclic movement targets while allowing an unfinished selection', () => {
    const seek = { ...defaultBehavior(fish), kind: 'Seek' as const };
    const agent = { ...fish, behavior: { ...seek, target: box.id } };
    expect(validateWorld({ ...world, objects: [{ ...fish, behavior: seek }] })).toEqual([]);
    expect(validateWorld({ ...world, objects: [agent] })).not.toEqual([]);
    const other = { ...box, behavior: { ...seek, kind: 'Carry' as const, target: agent.id, destination: dock.id } };
    expect(validateWorld({ ...world, objects: [agent, other, dock] })).not.toEqual([]);
    expect(validateWorld({ ...world, objects: [agent, box] })).toEqual([]);
});

function delivery(x: number, z: number) {
    const behavior = { ...defaultBehavior(fish), kind: 'Carry' as const, target: box.id, destination: dock.id };
    const carrier = { ...fish, x, z, behavior };
    const cargo = { ...box, x: x / 2, z: z / 2 };
    const scene = { ...world, objects: [carrier, cargo, dock] };
    expect(validateWorld(scene)).toEqual([]);
    return scene;
}

it('keeps a timed pickup from taking cargo mid-delivery', () => {
    const [carrier, cargo] = delivery(0, 8).objects;
    const pickup: ObjectRule = {
        id: 'collect',
        trigger: 'Timer',
        seconds: 1,
        actions: [{ kind: 'Pick up', target: cargo.id }, { kind: 'Play sound', target: SELF, sound: 'Bell' }]
    };
    const scene = {
        ...world,
        objects: [{ ...carrier, speed: 4 }, { ...cargo, name: 'Parcel' }, { ...dock, rules: [pickup] }]
    };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    for (let tick = 1; tick < 60; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.sounds).toEqual(['Bell']);
    expect(frame.poses.find((pose) => pose.id === cargo.id)!.y).toBeGreaterThan(0);
    expect(frame.prompt).toBe('');
});

const ride: ObjectRule = { id: 'ride', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] };
const parcel = { ...box, name: 'Parcel', z: 7, rules: [ride] };

it('lands cargo clear of the driver when a glass carrier shatters and lets the player collect it', () => {
    const [carrier] = delivery(0, 8).objects;
    const vehicle = { ...carrier, material: 'Glass' as const, rules: [ride] };
    const cargo = { ...box, z: 7.35, name: 'Parcel' };
    const pickup: ObjectRule = { id: 'collect', trigger: 'Timer', seconds: 3, actions: [{ kind: 'Pick up', target: cargo.id }] };
    const scene = { ...world, objects: [vehicle, cargo, { ...dock, z: -3, rules: [pickup] }] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    const lifted = play.advance(2 / 60, idleInput);
    expect(lifted.poses.find((pose) => pose.id === cargo.id)!.y).toBeGreaterThan(0);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(vehicle.id);
    for (let tick = 4; tick <= 130; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const crash = play.advance(0, idleInput);
    expect(crash.message).toContain('Glass broke');
    expect(crash.occupied).toBeUndefined();
    const landed = crash.poses.find((pose) => pose.id === cargo.id)!;
    expect(landed.y).toBe(0);
    expect(computeDistance(crash.camera, { ...computeFootprint(cargo), ...landed })).toBeGreaterThan(0.32);
    for (let tick = 131; tick <= 180; tick++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.advance(0, idleInput).prompt).toBe('Drop Parcel');
});

it.each([0, 4])('retries a blocked drop after player %i moves away from the crash', (index) => {
    const [carrier, cargo] = delivery(0, 8).objects.map((item) => new PlayObject(item));
    carrier.broken = true;
    cargo.carrier = carrier;
    const objects = [carrier, cargo];
    const players = [{ x: 0, z: 8 }, { x: 0, z: 7.3 }, { x: 0, z: 8.7 }, { x: 4.5, z: 8 }, { x: -4.5, z: 8 }].map((point, id) =>
        new Participant(String(id), { point: walkingFootprint(point), floor: 0 })
    );
    moveObjects(players, computePlaySpace(objects, players), 1);
    expect(cargo.carrier).toBe(carrier);
    players.splice(index, 1);
    moveObjects(players, computePlaySpace(objects, players), 2);
    expect(cargo.carrier).toBeUndefined();
    expect(cargo.box.x).toBeCloseTo(index === 0 ? 0 : -4.41);
    expect(cargo.elevation).toBe(0);
});

it('does not offer or allow driving cargo in transit', () => {
    const [carrier] = delivery(0, 8).objects;
    const scene = { ...world, objects: [{ ...carrier, speed: 1 }, parcel, dock] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    for (let tick = 1; tick <= 30; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.poses.find((pose) => pose.id === parcel.id)!.y).toBeGreaterThan(0);
    expect.soft(frame.prompt).toBe('');
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBeUndefined();
});

it('cannot enter a parcel collected by a carrier on the interaction tick', () => {
    const [carrier] = delivery(0, 7).objects;
    const scene = { ...world, objects: [carrier, { ...parcel, z: 7.61 }, dock] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(0, idleInput).prompt).toBe('Drive Parcel');
    const frame = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.poses.find((pose) => pose.id === parcel.id)!.y).toBeGreaterThan(0);
    expect(frame.occupied).toBeUndefined();
});

it.each([SELF, dock.id])('cannot drive after picking up %s earlier in the same rule', (target) => {
    const collect: ObjectRule = { ...ride, actions: [{ kind: 'Pick up', target }, ...ride.actions] };
    const scene = { ...world, objects: [{ ...parcel, rules: [collect] }, { ...dock, name: 'Crate' }] };
    expect(validateWorld(scene)).toEqual([]);
    const frame = new SoloPlay(scene).advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.prompt).toBe(target === SELF ? 'Drop Parcel' : 'Drop Crate');
    expect(frame.occupied).toBeUndefined();
});

it('picks up wide solid cargo at its edge and delivers it beside the wide dock', () => {
    const play = new SoloPlay(delivery(12, 0));
    let lifted = false;
    for (let tick = 0; tick < 180; tick++) {
        const frame = play.advance(1 / 60, idleInput);
        lifted ||= frame.poses.find((pose) => pose.id === box.id)!.y > 0;
    }
    expect(lifted).toBe(true);
    const delivered = play.advance(0, idleInput).poses.find((pose) => pose.id === box.id)!;
    expect(delivered.y).toBe(0);
    expect(Math.hypot(delivered.x, delivered.z)).toBeLessThan(5);
});

it('replaces an elevated starting position when a carrier picks up and unloads cargo', () => {
    const objects = delivery(0, 8).objects.map((item) => new PlayObject({ ...item, height: item.id === box.id ? 1 : 0 }));
    const [carrier, cargo] = objects;
    const space = computePlaySpace(objects, []);
    for (let tick = 1; tick <= 42; tick++) {
        moveObjects([], space, tick);
    }
    expect(cargo.elevation).toBeCloseTo(carrier.bounds.height);
    for (let tick = 43; tick <= 120; tick++) {
        moveObjects([], space, tick);
    }
    expect(cargo.elevation).toBe(0);
});

it('moves a raised parcel to hand height and then drops it at ground level', () => {
    const pickup: ObjectRule = { id: 'collect', trigger: 'Interact', actions: [{ kind: 'Pick up', target: SELF }] };
    const parcel = { ...box, height: 1, z: 8, rules: [pickup] };
    const play = new SoloPlay({ ...world, objects: [parcel] });
    const interact = { ...idleInput, interact: true };
    expect(play.advance(1 / 60, interact).prompt).toMatch(/Drop/);
    expect(play.advance(1 / 60, idleInput).poses[0].y).toBe(1);
    expect(play.advance(1 / 60, interact).poses[0].y).toBe(0);
});

it('carries a box directly above the moving carrier on raised ground', () => {
    const objects = delivery(0, 8).objects.map((item) => new PlayObject(item));
    const [carrier, cargo] = objects;
    const terrain = { ...createTerrain('Blank world', 512, 1), edits: { '0,0,2': 'Rock' as const } };
    const space = { ...computePlaySpace(objects, []), terrain };
    for (let tick = 1; tick <= 42; tick++) {
        moveObjects([], space, tick);
    }
    expect(carrier.floor).toBe(1);
    expect(cargo.elevation).toBeCloseTo(1 + carrier.bounds.height);
    expect(cargo.box.z).toBeCloseTo(carrier.box.z);
});

it('unloads clear of both the carrier and dock and leaves the cargo there', () => {
    const objects = delivery(0, 8).objects.map((item) => new PlayObject(item));
    const [carrier, cargo, destination] = objects;
    const space = computePlaySpace(objects, []);
    for (let tick = 1; tick <= 120; tick++) {
        moveObjects([], space, tick);
    }
    expect(cargo.carrier).toBeUndefined();
    expect(cargo.elevation).toBe(0);
    expect(overlaps(cargo.box, carrier.box)).toBe(false);
    expect(overlaps(cargo.box, destination.box)).toBe(false);
    const delivered = cargo.box;
    moveObjects([], space, 121);
    expect(cargo.box).toEqual(delivered);
});

it('waits for a clear unloading spot instead of dropping into another player', () => {
    const objects = delivery(0, 8).objects.map((item) => new PlayObject(item));
    const [carrier, cargo] = objects;
    const players = [{ x: 0, z: -0.8 }, { x: 4.5, z: 0 }, { x: -4.5, z: 0 }].map((point, index) =>
        new Participant(String(index), { point: walkingFootprint(point), floor: 0 })
    );
    const space = computePlaySpace(objects, players);
    for (let tick = 1; tick <= 120; tick++) {
        moveObjects(players, space, tick);
    }
    expect(cargo.carrier).toBe(carrier);
    players.shift();
    moveObjects(players, computePlaySpace(objects, players), 121);
    expect(cargo.carrier).toBeUndefined();
    expect(cargo.box.z).toBeLessThan(-0.59);
});
