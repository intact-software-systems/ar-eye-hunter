// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { gameNightNavigation } from '../../src/game-night/game-night-navigation.ts';
import { HeldTable } from '../../src/kept-table/held-table.ts';
import type { TableRoom } from '../../src/table-room.ts';
import { checkers, chess, scope, tableOf } from './table-fixture.ts';

/** The tables whose notifications this page no longer counts as on. */
const forgotten = vi.hoisted((): string[] => []);
vi.mock('../../src/kept-table/turn-alerts/withdraw-turn-alerts.ts', () => ({
    forgetTurnAlerts: async (groupId: string) => {
        forgotten.push(groupId);
    }
}));

/** What the server learned, in its order. */
let told: string[];
let isReachable: boolean;
let held: HeldTable;

beforeEach(() => {
    told = [];
    forgotten.length = 0;
    isReachable = true;
    held = new HeldTable();
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar, 'disconnect').mockImplementation(async () => {
        told.push('disconnected');
    });
    vi.spyOn(rallar.rooms, 'archive').mockImplementation(async () => {
        if (!isReachable) {
            throw new Error('offline');
        }
        told.push('archived');
        return tableOf();
    });
});

afterEach(() => {
    gameNightNavigation.rememberFriendTable(undefined);
    vi.restoreAllMocks();
});

function openTable(options: Partial<TableRoom> = {}): TableRoom {
    const room: Partial<TableRoom['room']> = {
        roomRef: { ...scope, groupId: 'table' },
        snapshot: () => tableOf({ sessionIds: ['ada'] })
    };
    return { game: checkers, room: room as TableRoom['room'], count: 2, creator: true, ...options };
}

it('keeps a game from the moment its table is open, and a reload leads back to it', async () => {
    held.hold(openTable(), true);
    expect(gameNightNavigation.friendTable).toEqual({ groupId: 'table', series: '', principalId: 'ada' });
    await held.leave();
    expect(told).toEqual(['disconnected']);
});

it('leads a guest back to a waiting game', () => {
    held.hold(openTable({ temporary: {} }), true);
    expect(gameNightNavigation.friendTable).toEqual({ groupId: 'table', series: '', privateSeat: 'playing' });
});

it('closes a table whose game lives in the pages', async () => {
    held.hold(openTable({ game: chess }), true);
    expect(gameNightNavigation.friendTable).toBeUndefined();
    await held.leave();
    expect(told).toEqual(['archived']);
});

it('closes a new table that opened after the player left, and keeps a continued one', async () => {
    held.hold(openTable(), false);
    expect(gameNightNavigation.friendTable).toBeUndefined();
    await held.leave();
    held.hold(openTable({ resuming: { series: '' } }), false);
    await held.leave();
    expect(told).toEqual(['archived', 'disconnected']);
});

it('ends a table once, and the news of it is no end by the friend', async () => {
    held.hold(openTable(), true);
    await held.end('table');
    expect(held.close()).toBe(false);
    await held.leave();
    expect(told).toEqual(['archived']);
});

it('keeps a table that it could not end', async () => {
    held.hold(openTable(), true);
    isReachable = false;
    await expect(held.end('table')).rejects.toThrow('offline');
    await held.leave();
    expect(told).toEqual(['disconnected']);
});

it('closes the room that a friend left behind', async () => {
    held.hold(openTable(), true);
    expect(held.close()).toBe(true);
    await held.leave();
    expect(told).toEqual(['archived']);
});

it('counts the notifications as on until the table has ended', async () => {
    held.hold(openTable(), true);
    isReachable = false;
    await expect(held.end('table')).rejects.toThrow('offline');
    expect(forgotten).toEqual([]);
    isReachable = true;
    await held.end('table');
    expect(forgotten).toEqual(['table']);
});

it('forgets the notifications of a room that a friend left behind', async () => {
    held.hold(openTable(), true);
    held.close();
    await held.leave();
    expect(forgotten).toEqual(['table']);
});

it.each(['the end arrives', 'the end fails'])('lets go of a table only after its end, when %s', async (outcome) => {
    const answer = Promise.withResolvers<void>();
    vi.mocked(rallar.rooms.archive).mockImplementation(async () => {
        await answer.promise;
        told.push('archived');
        return tableOf();
    });
    held.hold(openTable(), true);
    const ending = held.end('table').catch(() => {});
    let hasLeft = false;
    const leaving = held.leave().then(() => {
        hasLeft = true;
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect([hasLeft, told]).toEqual([false, []]);
    if (outcome === 'the end arrives') {
        answer.resolve();
    }
    else {
        answer.reject(new Error('offline'));
    }
    await Promise.all([ending, leaving]);
    expect(told).toEqual([outcome === 'the end arrives' ? 'archived' : 'disconnected']);
});
