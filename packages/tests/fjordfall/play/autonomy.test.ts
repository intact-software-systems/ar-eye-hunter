import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { behaviors, defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import {
    computePlaySpace,
    PlayObject,
    walkingFootprint
} from '../../../../apps/fjordfall/src/play/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { overlaps } from '../../../../apps/fjordfall/src/world/footprint.ts';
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
