import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { createGroupSnapshotFixture } from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../src/catalogue.ts';
import { accept } from '../src/opponents/direct-invitation.ts';
import { admitPlayer, type TableRoom } from '../src/table-room.ts';

afterEach(() => vi.restoreAllMocks());

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'table' };
const game = catalogue.find((entry) => entry.id === 'chess')!;

function accountTable() {
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['owner', 'guest'] });
    const group = {
        ...snapshot.group,
        maxMembers: 2,
        maxSessionsPerMember: 1,
        joinMode: 'invite-only' as const,
        metadata: { gameId: 'chess', rulesVersion: 'server-v1', playerCount: 2 }
    };
    let left = false;
    const room: Partial<TableRoom['room']> = {
        roomRef,
        leave: async () => {
            left = true;
        }
    };
    vi.spyOn(rallar.rooms, 'session').mockReturnValue(room as TableRoom['room']);
    return { snapshot: { ...snapshot, group }, left: () => left };
}

it('recognises the server option from the joined account room', async () => {
    const { snapshot, left } = accountTable();
    const admitted = await admitPlayer(snapshot.group, game);
    expect(admitted.right).toMatchObject({ authority: 'server', count: 2, creator: false });
    expect(left()).toBe(false);
});

it('releases the seat if the invited referee differs from the one admitted', async () => {
    const { snapshot, left } = accountTable();
    vi.spyOn(rallar.rooms, 'join').mockResolvedValue(snapshot);
    const offer = {
        groupId: 'table',
        gameId: 'chess',
        version: 1,
        owner: snapshot.group.ownerPrincipalId,
        expires: Date.now() + 30000,
        authority: 'host' as const
    };
    const result = await accept(offer)(new AbortController().signal);
    expect(result.left).toBe('Invitation is no longer available.');
    expect(left()).toBe(true);
});
