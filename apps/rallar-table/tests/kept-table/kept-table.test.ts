// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { endKeptTable } from '../../src/kept-table/end-kept-table.ts';
import type { TableEnding } from '../../src/kept-table/end-table.tsx';
import { toRunningTables } from '../../src/kept-table/running-tables.ts';
import type { TableRoom } from '../../src/table-room.ts';
import { checkers, chess, scope, tableOf, withStatus } from './table-fixture.ts';

afterEach(() => vi.restoreAllMocks());

const noNames = new Map<string, string>();
const idsOf = (snapshots: readonly GroupSnapshot[]) => toRunningTables(snapshots, 'ada', noNames).map(({ visit }) => visit.groupId);

it('offers the account its running tables, newest first, each with its friend when the device knows the name', () => {
    const older = tableOf({ groupId: 'older', sessionIds: ['ada', 'cleo'] });
    const newer = tableOf({ groupId: 'newer', createdAtEpochMs: 2 });
    expect(toRunningTables([older, newer], 'ada', new Map([['ben', 'Ben'], ['ada', 'Me']]))).toEqual([
        { visit: { groupId: 'newer', principalId: 'ada', series: '' }, openedAtEpochMs: 2, friend: 'Ben' },
        { visit: { groupId: 'older', principalId: 'ada', series: '' }, openedAtEpochMs: 1, friend: undefined }
    ]);
});

it('offers no table that the page cannot continue', () => {
    const archived = tableOf();
    expect(idsOf([
        tableOf({ game: chess }),
        tableOf({ game: { id: checkers.id, version: 3 } }),
        withStatus(tableOf(), 'ada', 'left'),
        { ...archived, group: { ...archived.group, status: 'archived' } } as GroupSnapshot
    ])).toEqual([]);
});

it('offers a table that still waits for its friend, and one that a friend left', () => {
    expect(idsOf([tableOf({ sessionIds: ['ada'] })])).toEqual(['table']);
    expect(idsOf([withStatus(tableOf(), 'ben', 'left')])).toEqual(['table']);
});

it('offers a direct invitation only once its friend came', () => {
    const invited = (joined: boolean): GroupSnapshot => {
        const table = tableOf();
        return {
            ...table,
            group: { ...table.group, joinMode: 'invite-only' },
            members: table.members.map((member) =>
                member.principalId === 'ben' && !joined
                    ? { ...member, status: 'invited', joined: null } as GroupMember
                    : member
            )
        } as GroupSnapshot;
    };
    expect(idsOf([invited(false)])).toEqual([]);
    expect(idsOf([invited(true)])).toEqual(['table']);
});

interface EndOptions {
    readonly ending?: TableEnding;
    /** What the page still knows of the room. */
    readonly known?: GroupSnapshot | undefined;
}

/** What the page asks the server when this player ends the table. */
async function endAs(me: string, snapshot: GroupSnapshot, options: EndOptions = {}): Promise<readonly string[]> {
    const asked: string[] = [];
    let known = 'known' in options ? options.known : snapshot;
    const { ending = 'game' } = options;
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: me } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.rooms, 'transferOwnership').mockImplementation(async (_room, principalId) => {
        asked.push('hand over to ' + principalId);
        return snapshot;
    });
    vi.spyOn(rallar.rooms, 'archive').mockImplementation(async () => {
        asked.push('archive');
        return snapshot;
    });
    const room = {
        roomRef: { ...scope, groupId: 'table' },
        snapshot: () => known,
        async refresh() {
            known = snapshot;
            return room;
        },
        async leave() {
            if (snapshot.group.ownerPrincipalId === me && !asked.length) {
                throw new ApiHttpError('POST', '/leave', 409, '');
            }
            asked.push('leave');
        }
    };
    await endKeptTable(
        { game: checkers, room: room as Partial<TableRoom['room']> as TableRoom['room'], count: 2, creator: me === 'ada' },
        ending
    );
    return asked;
}

it('leaves the friend an open room to return to, and the last player closes it', async () => {
    expect(await endAs('ada', tableOf())).toEqual(['hand over to ben', 'leave']);
    expect(await endAs('ben', tableOf())).toEqual(['leave']);
    expect(await endAs('ada', withStatus(tableOf(), 'ben', 'left'))).toEqual(['archive']);
});

it('closes a waiting table for both, and frees only the seat of a friend', async () => {
    expect(await endAs('ada', tableOf(), { ending: 'table' })).toEqual(['archive']);
    expect(await endAs('ben', tableOf(), { ending: 'table' })).toEqual(['leave']);
});

it('ends the table of its creator also when the page forgot the room', async () => {
    expect(await endAs('ada', tableOf(), { known: undefined, ending: 'table' })).toEqual(['archive']);
    expect(await endAs('ada', tableOf(), { known: undefined })).toEqual(['hand over to ben', 'leave']);
});

it('asks nothing more once the end was given up', async () => {
    const giveUp = new AbortController();
    const asked: string[] = [];
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.rooms, 'transferOwnership').mockImplementation(async (_room, _principalId, options) => {
        giveUp.abort();
        asked.push('hand over, given up: ' + options?.signal?.aborted);
        return tableOf();
    });
    const room: Partial<TableRoom['room']> = {
        roomRef: { ...scope, groupId: 'table' },
        snapshot: () => tableOf(),
        // As the room itself: it starts nothing under a signal that was aborted.
        async leave(options) {
            options?.signal?.throwIfAborted();
            asked.push('leave');
            return undefined;
        }
    };
    const table = { game: checkers, room: room as TableRoom['room'], count: 2, creator: true };
    await expect(endKeptTable(table, 'game', giveUp.signal)).rejects.toThrow();
    expect(asked).toEqual(['hand over, given up: true']);
});
