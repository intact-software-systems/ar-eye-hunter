import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { leavePrivateTable } from '../../src/private/leave-private-table.ts';
import type { TableRoom } from '../../src/table-room.ts';

afterEach(() => vi.restoreAllMocks());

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
    await leavePrivateTable({
        game: catalogue.find((game) => game.id === 'ludo')!,
        authority: 'server',
        room: room as TableRoom['room'],
        count: 4,
        creator: true
    }).catch(() => {});
    expect(removed).toEqual(guests.slice(1));
    expect(signedIn).toBe(false);
});
