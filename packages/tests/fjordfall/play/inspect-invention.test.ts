import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { restingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const start = new SoloPlay(world).resetPoint();
const guest = createObject(world, 'guest', { x: start.x, z: start.z - 1.5 });
const toy = { ...createObject(world, 'toy', { x: start.x + 4.5, z: guest.z }), scale: .3 };
const wall = createObject(world, 'wall', { x: start.x + 2.25, z: guest.z });
function approach(blocked = false, exhibit = toy) {
    const play = new SoloPlay({ ...world, objects: blocked ? [guest, exhibit, wall] : [guest, exhibit] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting' });
    const read = () => play.advance(1 / 60, idleInput).poses.find((p) => p.id === 'guest')!.x;
    const before = read();
    play.inspectInvention('toy', 'Curious');
    for (let t = 0; t < 60; t++) {
        read();
    }
    return read() - before;
}
it('approaches a clear exhibit without touching it', () => {
    expect(approach()).toBeGreaterThan(.2);
    expect(approach()).toBeLessThan(2);
});
it('stays put behind a fence', () => expect(approach(true)).toBe(0));
it('does not enter a proximity trigger to inspect a machine', () => {
    expect(approach(false, { ...toy, rules: [{ id: 'light', trigger: 'Proximity', radius: 4, actions: [{ kind: 'Flash lights', target: 'toy' }] }] })).toBe(0);
});

it('lets an idle neighbour use a separate viewing spot, then return home', () => {
    const peer = { ...guest, id: 'peer', x: toy.x, z: toy.z - 4.5 };
    const play = new SoloPlay({ ...world, objects: [guest, toy, peer] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting', resting: [restingCompanion(peer)] });
    play.inspectInvention('toy', 'Curious', 'peer');
    const next = () => play.advance(1 / 60, idleInput).poses.find((p) => p.id === 'peer')!.z;
    for (let i = 0; i < 65; i++) {
        next();
    }
    expect(next()).toBeGreaterThan(peer.z);
    for (let i = 0; i < 110; i++) {
        next();
    }
    expect(next()).toBeCloseTo(peer.z);
});

it('a shy neighbour steps back as a visitor approaches, then returns', () => {
    const peer = { ...toy, id: 'peer', x: start.x + 3.7 };
    const play = new SoloPlay({ ...world, objects: [guest, peer] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting', resting: [restingCompanion(peer)] });
    play.greetNeighbour(peer.id, 'Curious', 'Shy');
    const run = (n: number) => {
        for (let i = 0; i < n; i++) {
            play.advance(1 / 60, idleInput);
        }
        return play.advance(0, idleInput).poses;
    };
    const poses = run(76);
    expect(poses.find((p) => p.id === peer.id)!.x).toBeGreaterThan(peer.x + .1);
    expect(poses.find((p) => p.id === guest.id)!.x).toBeGreaterThan(guest.x + .15);
    expect(run(100).find((p) => p.id === peer.id)!.x).toBeCloseTo(peer.x);
});

it('steps to the side of a small parked car to see the invention', () => {
    const car = { ...wall, scale: .18, x: guest.x + 2.05 };
    const play = new SoloPlay({ ...world, objects: [guest, toy, car] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting' });
    const next = () => play.advance(1 / 60, idleInput).poses.find((p) => p.id === guest.id)!;
    const origin = next();
    play.inspectInvention(toy.id, 'Curious');
    for (let t = 0; t < 65; t++) {
        next();
    }
    const step = next();
    expect(Math.abs(step.z - origin.z)).toBeGreaterThan(.2);
    expect(Math.hypot(toy.x - step.x, toy.z - step.z)).toBeLessThan(Math.hypot(toy.x - origin.x, toy.z - origin.z));
});
