import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { drivingPreset } from '../rules/driving-preset.ts';

import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';

it('enforces owner, builder, player and spectator roles and locked objects at acceptance', () => {
    const access = new HostPermissions('host', 4, (id) => id);
    expect(access.admit('b', false)).toBe(true);
    access.assign('b', { role: 'Builder', team: 'Blue' });
    expect(access.canEdit('b')).toBe(true);
    access.assign('b', { role: 'Player', team: 'Blue' });
    expect(access.canEdit('b')).toBe(false);
    access.lock('boat', { owner: '', team: 'Red', drive: true, carry: true });
    expect(access.canDrive('b', 'boat')).toBe(false);
    access.assign('b', { role: 'Player', team: 'Red' });
    expect(access.canDrive('b', 'boat')).toBe(true);
    access.assign('b', { role: 'Spectator', team: 'Red' });
    expect(access.canDrive('b', 'boat')).toBe(false);
    expect(access.canDrive('host', 'boat')).toBe(true);
    access.lateJoin = false;
    expect(access.admit('late', true)).toBe(false);
    expect(access.admit('b', true)).toBe(true);
});
it('counts the owner in the configured cap', () => {
    const access = new HostPermissions('owner', 16, (id) => id);
    for (let i = 0; i < 15; i++) {
        expect(access.admit('member' + i, false)).toBe(true);
    }
    expect(access.admit('member16', false)).toBe(false);
    access.remove('member2');
    expect(access.admit('member16', false)).toBe(true);
});

it('keeps assigned restrictions when the same sender departs and sends again', () => {
    const access = new HostPermissions('host', 2, (id) => id);
    access.admit('guest', false);
    access.assign('guest', { role: 'Spectator', team: 'Blue' });
    access.remove('guest');
    access.admit('guest', false);
    expect(access.canEdit('guest')).toBe(false);
    expect(access.canDrive('guest', 'boat')).toBe(false);
});

it('waits for trusted membership and restores assignments and ownership across sign-ins', () => {
    const sessions = new Map([['guest', 'account']]);
    const access = new HostPermissions('host', 2, (id) => sessions.get(id));
    access.admit('guest', false);
    access.assign('guest', { role: 'Spectator', team: 'Blue' });
    access.lock('boat', { owner: 'account', team: '', drive: true, carry: true });
    access.remove('guest');
    expect(access.admit('new', false)).toBeUndefined();
    expect(access.canEdit('new')).toBe(false);
    sessions.set('new', 'account');
    expect(access.admit('new', false)).toBe(true);
    expect(access.canEdit('new')).toBe(false);
    expect(access.members.get('new')).toMatchObject({ role: 'Spectator', team: 'Blue' });
    access.assign('new', { role: 'Player', team: '' });
    expect(access.canDrive('new', 'boat')).toBe(true);
    sessions.delete('new');
    sessions.set('next', 'account');
    expect(access.admit('next', false)).toBe(true);
    expect(access.canDrive('new', 'boat')).toBe(false);
    expect(access.canDrive('next', 'boat')).toBe(true);
});

it('gives the seat of someone who left away at once, and still counts what they sent before', () => {
    const present = new Set(['first', 'second']);
    const access = new HostPermissions('host', 2, (id) => present.has(id) ? id : undefined);
    const world = createWorld('room');
    access.admit('first', false);
    expect(access.admit('second', false)).toBe(false);
    present.delete('first');
    access.depart('first');
    access.depart('first');
    expect(access.admit('second', false)).toBe(true);
    expect(access.allows('first', world, { ...world, name: 'Sent before' })).toBe(true);
    expect(access.admit('first', false)).toBeUndefined();
    access.locked = true;
    expect(access.allows('first', world, { ...world, name: 'Sent before' })).toBe(false);
});

it('counts the host\'s newest decision on a role for the waiting edits of someone who left and came back', () => {
    const access = new HostPermissions('host', 3, (id) => id.split('@')[0]);
    const world = createWorld('room');
    const named = { ...world, name: 'Sent before' };
    access.admit('guest', false);
    access.depart('guest');
    access.admit('guest@2', false);
    expect(access.allows('guest', world, named)).toBe(true);
    access.assign('guest@2', { role: 'Spectator', team: '' });
    expect(access.allows('guest', world, named)).toBe(false);
    access.depart('guest@2');
    expect(access.allows('guest', world, named)).toBe(false);
    access.admit('guest@3', false);
    access.assign('guest@3', { role: 'Builder', team: '' });
    expect(access.allows('guest', world, named)).toBe(true);
});

it('leaves the active seat intact when refusing a replacement during a closed round', () => {
    const access = new HostPermissions('host', 2, () => 'account');
    access.admit('first', false);
    access.lateJoin = false;
    expect(access.admit('second', true)).toBe(false);
    expect(access.canDrive('first', 'boat')).toBe(true);
});

it.each(
    [
        ['Build together', 'Builder', true, true],
        ['Play together', 'Player', false, true],
        ['View only', 'Spectator', false, false]
    ] as const
)('applies %s before the first guest command and keeps individual changes after rejoining', (preset, role, edit, drive) => {
    const access = new HostPermissions('host', 3, () => 'visitor', preset);
    expect.soft(access.members.get('host')?.role).toBe('Owner');
    expect(access.canEdit('host')).toBe(true);
    expect(access.admit('first', false)).toBe(true);
    expect(access.members.get('first')?.role).toBe(role);
    expect(access.canEdit('first')).toBe(edit);
    expect(access.canDrive('first', 'car')).toBe(drive);
    access.assign('first', { role: 'Spectator', team: 'Red' });
    access.remove('first');
    expect(access.admit('again', true)).toBe(true);
    expect(access.members.get('again')).toMatchObject({ role: 'Spectator', team: 'Red' });
    expect(access.canDrive('again', 'car')).toBe(false);
});

it('a designer can draw and resculpt existing creations but cannot change world logic or placement', () => {
    const access = new HostPermissions('host', 3, (id) => id, 'Play together');
    access.admit('artist', false);
    access.assign('artist', { role: 'Designer', team: 'Blue' });
    const base = createWorld('room');
    const item = createObject(base, 'trout', { x: 0, z: 6 });
    const world = { ...base, objects: [item] };
    const painted = { ...item, sketch: createTrout(), light: '#112233' };
    expect(access.canEditObject('artist', item)).toBe(true);
    expect(access.allows('artist', world, { ...world, sketch: createTrout(), objects: [painted] })).toBe(true);
    for (
        const next of [
            { ...world, name: 'Other' },
            { ...world, objects: [] },
            { ...world, objects: [item, { ...item, id: 'new' }] },
            { ...world, objects: [{ ...painted, id: 'new' }] },
            { ...world, objects: [{ ...painted, x: 1 }] },
            { ...world, objects: [{ ...painted, rules: drivingPreset }] },
            { ...world, objects: [{ ...painted, solid: false }] },
            { ...world, terrain: createTerrain('Highlands', 256, 8) }
        ]
    ) {
        expect(access.allows('artist', world, next)).toBe(false);
    }
    access.lock(item.id, { team: 'Red', owner: '', drive: false, carry: true });
    expect(access.allows('artist', world, { ...world, objects: [painted] })).toBe(false);
    expect(access.canEditObject('artist', item)).toBe(false);
    access.locked = true;
    expect(access.allows('artist', world, { ...world, sketch: createTrout() })).toBe(false);
});
