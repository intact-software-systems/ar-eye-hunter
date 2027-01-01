import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { endKeptTable } from '../../src/kept-table/end-kept-table.ts';
import { hasFriendLeft } from '../../src/kept-table/kept-table.ts';
import { toRunningTables } from '../../src/kept-table/running-tables.ts';
import type { TableRoom } from '../../src/table-room.ts';

const [checkers] = catalogue;
const chess = catalogue.find(({ id }) => id === 'chess')!;
const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

afterEach(() => vi.restoreAllMocks());

interface Seats {
    readonly groupId?: string;
    readonly game?: Pick<TableRoom['game'], 'id'> & { readonly version: number; };
    readonly sessionIds?: readonly string[];
    readonly createdAtEpochMs?: number;
}

/** The first player owns the room. */
function tableOf({ groupId = 'table', game = checkers, sessionIds = ['ada', 'ben'], createdAtEpochMs = 1 }: Seats = {}): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...scope, groupId, sessionIds });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            created: { ...snapshot.group.created, atEpochMs: createdAtEpochMs },
            maxMembers: 2,
            metadata: { gameId: game.id, rulesVersion: game.version, playerCount: 2 }
        }
    };
}

function withStatus(snapshot: GroupSnapshot, principalId: string, status: 'left' | 'removed'): GroupSnapshot {
    const members = snapshot.members.map((member) => member.principalId === principalId ? { ...member, status } as GroupMember : member);
    return { ...snapshot, members };
}

const idsOf = (snapshots: readonly GroupSnapshot[]) => toRunningTables(snapshots, 'ada').map(({ groupId }) => groupId);

it('offers the account its running tables, newest first', () => {
    const older = tableOf({ groupId: 'older' });
    const newer = tableOf({ groupId: 'newer', createdAtEpochMs: 2 });
    expect(toRunningTables([older, newer], 'ada')).toEqual([
        { groupId: 'newer', principalId: 'ada', series: '' },
        { groupId: 'older', principalId: 'ada', series: '' }
    ]);
});

it('offers no table that the page cannot continue', () => {
    const archived = tableOf();
    expect(idsOf([
        tableOf({ game: chess }),
        tableOf({ game: { id: checkers.id, version: 3 } }),
        tableOf({ sessionIds: ['ada'] }),
        withStatus(tableOf(), 'ada', 'left'),
        { ...archived, group: { ...archived.group, status: 'archived' } } as GroupSnapshot
    ])).toEqual([]);
});

it('still offers the table that a friend left, so its player learns of the end', () => {
    const table = withStatus(tableOf(), 'ben', 'left');
    expect(idsOf([table])).toEqual(['table']);
    expect(hasFriendLeft(table, 'ada')).toBe(true);
    expect(hasFriendLeft(tableOf(), 'ada')).toBe(false);
    expect(hasFriendLeft(tableOf({ sessionIds: ['ada'] }), 'ada')).toBe(false);
});

/** What the page asks the server when this player ends the table. */
async function endAs(me: string, snapshot: GroupSnapshot): Promise<readonly string[]> {
    const asked: string[] = [];
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: me } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.rooms, 'transferOwnership').mockImplementation(async (_room, principalId) => {
        asked.push('hand over to ' + principalId);
        return snapshot;
    });
    vi.spyOn(rallar.rooms, 'archive').mockImplementation(async () => {
        asked.push('archive');
        return snapshot;
    });
    const room: Partial<TableRoom['room']> = {
        roomRef: { ...scope, groupId: 'table' },
        snapshot: () => snapshot,
        leave: async () => {
            asked.push('leave');
            return undefined;
        }
    };
    await endKeptTable({ game: checkers, room: room as TableRoom['room'], count: 2, creator: me === 'ada' });
    return asked;
}

it('leaves the friend an open room to return to, and the last player closes it', async () => {
    expect(await endAs('ada', tableOf())).toEqual(['hand over to ben', 'leave']);
    expect(await endAs('ben', tableOf())).toEqual(['leave']);
    expect(await endAs('ada', withStatus(tableOf(), 'ben', 'left'))).toEqual(['archive']);
    expect(await endAs('ada', tableOf({ sessionIds: ['ada'] }))).toEqual(['archive']);
});
