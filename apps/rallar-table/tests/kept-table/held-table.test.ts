// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { gameNightNavigation } from '../../src/game-night/game-night-navigation.ts';
import { HeldTable } from '../../src/kept-table/held-table.ts';
import { holdFriendPlay } from '../../src/online/hold-friend-play.ts';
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

it.each([['that a friend left behind', true], ['that is gone already', false]])('forgets the notifications of a room %s', async (_, exists) => {
    held.hold(openTable(), true);
    held.close();
    isReachable = exists;
    await held.leave().catch(() => {});
    expect(forgotten).toEqual(['table']);
});

describe('an account that leaves before the server answered its end', () => {
    let answer: PromiseWithResolvers<void>;
    let ending: Promise<void>;

    beforeEach(async () => {
        answer = Promise.withResolvers();
        vi.mocked(rallar.rooms.archive).mockImplementation(async () => {
            await answer.promise;
            return tableOf();
        });
        held.hold(openTable(), true);
        ending = held.end('table').catch(() => {});
        await held.leave();
    });

    it('keeps the connection for the rest of the end', async () => {
        answer.resolve();
        await ending;
        expect([told, forgotten]).toEqual([[], ['table']]);
    });

    // The game goes on, and the server tells only a player about a move who has no open session in the room.
    it('ends the connection when the end failed', async () => {
        answer.reject(new Error('offline'));
        await ending;
        expect([told, forgotten]).toEqual([['disconnected'], []]);
    });

    it('leaves the connection to the next lobby when the end failed', async () => {
        await holdFriendPlay(async () => {
            answer.reject(new Error('offline'));
            await ending;
        });
        expect(told).toEqual([]);
    });

    it('leaves the connection to the guest whom the page runs as when the end failed', async () => {
        vi.mocked(rallar.session).mockReturnValue({ clientId: 'guest' } as ReturnType<typeof rallar.session>);
        answer.reject(new Error('offline'));
        await ending;
        expect(told).toEqual([]);
    });
});
