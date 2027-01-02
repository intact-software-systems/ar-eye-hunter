// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar, type RallarRoomSession } from '@shared-web/browser/rallar.ts';

import { createApiMutationDenial } from '../../../../packages/tests/shared-web/api/create-api-mutation-denial.ts';

import { gameNightNavigation, type FriendVisit } from '../../src/game-night/game-night-navigation.ts';
import { resumeTable } from '../../src/kept-table/resume-table.ts';
import { scope, tableOf } from './table-fixture.ts';

const visit: FriendVisit = { groupId: 'table', principalId: 'ada', series: '' };
let lifetime: AbortController;
let isConnected: boolean;
let enter: () => Promise<void>;

beforeEach(() => {
    lifetime = new AbortController();
    isConnected = true;
    enter = async () => {};
    gameNightNavigation.rememberFriendTable(visit);
    const room = {
        roomRef: { ...scope, groupId: 'table' },
        refresh: async () => room,
        snapshot: () => tableOf()
    } as Partial<RallarRoomSession> as RallarRoomSession;
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar, 'disconnect').mockImplementation(async () => {
        isConnected = false;
    });
    vi.spyOn(rallar.rooms, 'session').mockReturnValue(room);
    vi.spyOn(rallar.rooms, 'enter').mockImplementation(async () => {
        await enter();
        return room;
    });
});

afterEach(() => {
    gameNightNavigation.rememberFriendTable(undefined);
    vi.restoreAllMocks();
});

function refuseWith(code: string) {
    enter = async () => {
        throw new Error('Joined the room, but entering it failed.', {
            cause: new ApiHttpError('PUT', '/sessions', 403, JSON.stringify(createApiMutationDenial(code, 403)))
        });
    };
}

it('says that the game is open on another device, and keeps the way back', async () => {
    refuseWith('member-session-limit-reached');
    const { left } = await resumeTable(visit, lifetime.signal);
    expect(left).toBe('This game is open on another device. Close it there, or try again in two minutes.');
    expect(gameNightNavigation.friendTable).toEqual(visit);
});

it('forgets a table that the server refuses for good', async () => {
    refuseWith('group-member-required');
    const { left } = await resumeTable(visit, lifetime.signal);
    expect(left).toBe('Cannot resume this table. It was ended, or its time is over.');
    expect(gameNightNavigation.friendTable).toBeUndefined();
});

it('ends the connection when the player leaves while the page enters the room', async () => {
    enter = async () => {
        lifetime.abort();
        lifetime.signal.throwIfAborted();
    };
    await expect(resumeTable(visit, lifetime.signal)).rejects.toThrow();
    expect(isConnected).toBe(false);
});

it('tells another account whose table it is, and keeps the way back', async () => {
    vi.mocked(rallar.session).mockReturnValue({ clientId: 'ben' } as ReturnType<typeof rallar.session>);
    const { left } = await resumeTable(visit, lifetime.signal);
    expect(left).toBe('This table belongs to another account. Sign out, then sign in with that account to continue.');
    expect(gameNightNavigation.friendTable).toEqual(visit);
});
