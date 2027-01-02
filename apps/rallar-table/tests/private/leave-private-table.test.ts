import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { leavePrivateTable } from '../../src/private/leave-private-table.ts';
import type { TableRoom } from '../../src/table-room.ts';

/** What happened to the guest who closes the table, in its order. */
const steps = vi.hoisted((): string[] => []);
vi.mock('../../src/kept-table/turn-alerts/withdraw-turn-alerts.ts', () => ({
    withdrawTurnAlerts: async () => {
        steps.push('silent');
    }
}));

beforeEach(() => {
    steps.length = 0;
});

afterEach(() => vi.restoreAllMocks());

it('takes the way back from a browser whose player closed the table', async () => {
    const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'private' };
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host'] });
    vi.spyOn(rallar.rooms, 'update').mockResolvedValue(snapshot);
    vi.spyOn(rallar, 'disconnect').mockResolvedValue(undefined as Awaited<ReturnType<typeof rallar.disconnect>>);
    let hasSeat = true;
    vi.spyOn(GuestEventTransfer.prototype, 'forget').mockImplementation(async () => {
        hasSeat = false;
    });
    const room: Partial<TableRoom['room']> = { roomRef };
    await leavePrivateTable({ game: catalogue[0], room: room as TableRoom['room'], count: 2, creator: true });
    expect(hasSeat).toBe(false);
});

it('turns the notifications of the guest who closes a table off once the friend’s seat has ended', async () => {
    const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'private' };
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host', 'friend'] });
    vi.spyOn(rallar.rooms, 'update').mockResolvedValue(snapshot);
    vi.spyOn(rallar.rooms, 'removeMember').mockRejectedValueOnce(new Error('Unavailable')).mockImplementation(async () => {
        steps.push('friend out');
        return snapshot;
    });
    vi.spyOn(GuestEventTransfer.prototype, 'forget').mockResolvedValue();
    vi.spyOn(rallar, 'disconnect').mockImplementation(async () => {
        steps.push('signed out');
    });
    const room: Partial<TableRoom['room']> = { roomRef };
    const table = { game: catalogue[0], room: room as TableRoom['room'], count: 2, creator: true };
    await expect(leavePrivateTable(table)).rejects.toThrow('Unavailable');
    expect(steps).toEqual(['signed out']);
    steps.length = 0;
    await leavePrivateTable(table);
    expect(steps).toEqual(['friend out', 'silent', 'signed out']);
});

it('ends the seats of all friends although one removal fails', async () => {
    const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'private' };
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host', 'a', 'b', 'c'] });
    const guests = snapshot.members.map((member) => member.principalId).filter((id) => id !== snapshot.group.ownerPrincipalId);
    const removed: string[] = [];
    vi.spyOn(rallar.rooms, 'update').mockResolvedValue(snapshot);
    vi.spyOn(rallar.rooms, 'removeMember').mockImplementation(async (_room, principalId) => {
        if (principalId === guests[0]) {
            throw new Error('Unavailable');
        }
        removed.push(principalId);
        return snapshot;
    });
    let signedIn = true;
    vi.spyOn(rallar, 'disconnect').mockImplementation(async () => {
        signedIn = false;
    });
    const room: Partial<TableRoom['room']> = { roomRef };
    await leavePrivateTable({ game: catalogue[0], room: room as TableRoom['room'], count: 4, creator: true }).catch(() => {});
    expect(removed).toEqual(guests.slice(1));
    expect(signedIn).toBe(false);
});
