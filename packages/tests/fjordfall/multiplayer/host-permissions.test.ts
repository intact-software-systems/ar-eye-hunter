import { expect, it } from 'vitest';

import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';

it('enforces owner, builder, player and spectator roles and locked objects at acceptance', () => {
    const access = new HostPermissions('host', 4, (id) => id);
    expect(access.admit('b', false)).toBe(true);
    access.assign('b', { role: 'Builder', team: 'Blue' });
    expect(access.canEdit('b')).toBe(true);
    access.assign('b', { role: 'Player', team: 'Blue' });
    expect(access.canEdit('b')).toBe(false);
    access.lock('boat', { owner: '', team: 'Red', drive: true });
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
    access.lock('boat', { owner: 'account', team: '', drive: true });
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

it('leaves the active seat intact when refusing a replacement during a closed round', () => {
    const access = new HostPermissions('host', 2, () => 'account');
    access.admit('first', false);
    access.lateJoin = false;
    expect(access.admit('second', true)).toBe(false);
    expect(access.canDrive('first', 'boat')).toBe(true);
});
