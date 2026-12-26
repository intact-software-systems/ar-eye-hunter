import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function room(height = 0) {
    const world = createWorld('bay');
    const pickup: ObjectRule = { id: 'collect', trigger: 'Interact', actions: [{ kind: 'Pick up', target: SELF }] };
    const box = { ...createObject(world, 'box', { x: 0, z: 8 }), height, sketch: createTrout(), rules: [pickup] };
    const play = new SoloPlay({ ...world, objects: [box] });
    const access = new HostPermissions('host', 2, () => 'visitor', 'Play together');
    play.access = access;
    access.admit('guest', false);
    function step(interact = false) {
        return play.advanceRoom(1 / 60, new Map([['guest', { ...idleInput, interact }]])).get('guest')!;
    }
    return { access, step, box };
}

it('respects personal, team and carrying locks independently of driving', () => {
    const { access, step, box } = room();
    for (
        const lock of [
            { owner: 'host', team: '', drive: true, carry: true },
            { owner: '', team: 'Blue', drive: true, carry: true },
            { owner: '', team: '', drive: true, carry: false }
        ]
    ) {
        access.lock(box.id, lock);
        expect(step(true).prompt).not.toMatch(/Drop/);
        expect(step().poses[0].y).toBe(0);
    }
    access.lock(box.id, { owner: 'visitor', team: '', drive: false, carry: true });
    expect(access.canDrive('guest', box.id)).toBe(false);
    expect(step(true).prompt).toMatch(/Drop/);
    expect(step().poses[0].y).toBe(1);
    access.lock(box.id, { owner: 'host', team: '', drive: true, carry: true });
    const revoked = step();
    expect(revoked.prompt).not.toMatch(/Drop/);
    expect(revoked.poses[0].y).toBe(0);
});

it('revokes possession for one player and remembers that limit on reconnect', () => {
    const { access, step, box } = room();
    expect(step(true).prompt).toMatch(/Drop/);
    access.allowPossession('guest', false);
    expect(step().prompt).not.toMatch(/Drop/);
    expect(access.canDrive('guest', box.id)).toBe(false);
    expect(access.canDrive('host', box.id)).toBe(true);
    access.depart('guest');
    access.admit('new', true);
    expect(access.canDrive('new', box.id)).toBe(false);
    expect(access.canCarry('new', box.id)).toBe(false);
    access.allowPossession('new', true);
    expect(access.canCarry('new', box.id)).toBe(true);
    access.assign('new', { role: 'Spectator', team: '' });
    expect(access.canCarry('new', box.id)).toBe(false);
});

it('returns a raised object to its pickup pose when carrying is interrupted', () => {
    const { access, step } = room(0.5);
    const initial = step().poses[0];
    step(true);
    expect(step().poses[0].z).not.toBe(initial.z);
    access.allowPossession('guest', false);
    expect(step().poses[0]).toMatchObject({ x: initial.x, y: initial.y, z: initial.z });
});
