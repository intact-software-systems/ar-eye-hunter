import { expect, it } from 'vitest';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
it('enforces owner, builder, player and spectator roles and locked objects at acceptance', () => {
    const access = new HostPermissions('host', 4);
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
    const access = new HostPermissions('owner', 16);
    for (let i = 0; i < 15; i++) {
        expect(access.admit('member' + i, false)).toBe(true);
    }
    expect(access.admit('member16', false)).toBe(false);
    access.remove('member2');
    expect(access.admit('member16', false)).toBe(true);
});

it('keeps assigned restrictions when the same sender departs and sends again', () => {
    const access = new HostPermissions('host', 2);
    access.admit('guest', false);
    access.assign('guest', { role: 'Spectator', team: 'Blue' });
    access.remove('guest');
    access.admit('guest', false);
    expect(access.canEdit('guest')).toBe(false);
    expect(access.canDrive('guest', 'boat')).toBe(false);
});
