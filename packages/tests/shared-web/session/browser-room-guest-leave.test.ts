import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthSession } from '@shared/api/api-config.ts';

import { createAuthSessionApiHttpError, createAuthSessionGroupSnapshot } from '../auth-session-contract-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from './browser-auth-session-contract-fixture.ts';

const mocks = readAuthSessionContractMocks();
installFakeBroadcastChannelPerTest();
beforeEach(resetAuthSessionContractMocks);
afterEach(() => vi.restoreAllMocks());

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'town' };

/** A connected player, what its app hears about its session, and the leave its server is asked for. */
async function seatedPlayer(session: Partial<AuthSession>) {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const pointReads = await import('@shared-web/browser/state-read/point-read.ts');
    const player = { ...mocks.ctx.session, expiresAtEpochMs: Date.now() + 60_000, ...session };
    mocks.readSession.mockReturnValue(player);
    vi.spyOn(pointReads, 'readStateGroupSnapshot').mockRejectedValue(createAuthSessionApiHttpError(403, 'Guest access to this room has ended.'));
    const facade = createRallarFacade();
    const heard: string[] = [];
    facade.auth.onChange(({ reason }) => void heard.push(reason), { emitCurrent: false });
    await facade.connect();
    const leave = Promise.withResolvers<ReturnType<typeof createAuthSessionGroupSnapshot>>();
    mocks.leaveStateGroup.mockReturnValue(leave.promise);
    return {
        facade,
        heard,
        endSeatAtServer: async () => {
            for (const [, callbacks] of mocks.webSocket.onWebsocketCallbacksDo.mock.calls) {
                callbacks.onClose?.(new CloseEvent('close', { code: 1008, reason: 'Guest membership ended' }));
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
        },
        confirmLeave: () => leave.resolve(createAuthSessionGroupSnapshot(ROOM.groupId, [])),
        refuseLeave: () => leave.reject(createAuthSessionApiHttpError(503, 'Restarting'))
    };
}

describe('a guest who leaves the room is not told that the seat has ended', () => {
    it.each(['after', 'before'])('and is signed out, when the server ends the seat %s it confirms the leave', async (order) => {
        const { facade, heard, endSeatAtServer, confirmLeave } = await seatedPlayer({ guestRoom: ROOM });
        const leaving = facade.rooms.leave({ roomRef: ROOM });
        if (order === 'before') {
            await endSeatAtServer();
        }
        expect(heard).toEqual([]);
        confirmLeave();
        await leaving;
        await endSeatAtServer();

        expect(heard).toEqual(['logout']);
        expect(facade.auth.isLoggedIn()).toBe(false);
        expect(facade.isConnected()).toBe(false);
        expect(mocks.logoutFromApi).not.toHaveBeenCalled();
    });

    it('nor when the leave goes through the room\'s own session', async () => {
        const { facade, heard, confirmLeave } = await seatedPlayer({ guestRoom: ROOM });
        confirmLeave();
        await facade.rooms.session(ROOM).leave();
        expect(heard).toEqual(['logout']);
    });
});

describe('a guest whose leave failed', () => {
    it('stays signed in, and is told that the seat has ended when it ends later', async () => {
        const { facade, heard, endSeatAtServer, refuseLeave } = await seatedPlayer({ guestRoom: ROOM });
        const leaving = facade.rooms.leave({ roomRef: ROOM });
        refuseLeave();
        await expect(leaving).rejects.toThrow('Restarting');
        expect(heard).toEqual([]);
        expect(facade.auth.isLoggedIn()).toBe(true);

        await endSeatAtServer();
        expect(heard).toEqual(['expired']);
    });

    it('is told that the seat has ended when it ended meanwhile', async () => {
        const { facade, heard, endSeatAtServer, refuseLeave } = await seatedPlayer({ guestRoom: ROOM });
        const leaving = facade.rooms.leave({ roomRef: ROOM });
        await endSeatAtServer();
        refuseLeave();
        await expect(leaving).rejects.toThrow('Restarting');
        await vi.waitFor(() => expect(heard).toEqual(['expired']));
    });
});

it.each([
    ['the guest of an event court', { guestRoom: ROOM, eventLobby: { ...ROOM, groupId: 'lounge' } }],
    ['a guest who leaves another room than its own', { guestRoom: { ...ROOM, groupId: 'market' } }],
    ['a registered player', {}]
])('%s stays signed in after a leave', async (_player, session) => {
    const { facade, heard, confirmLeave } = await seatedPlayer(session);
    confirmLeave();
    await facade.rooms.leave({ roomRef: ROOM });
    expect(heard).toEqual([]);
    expect(facade.auth.isLoggedIn()).toBe(true);
});
