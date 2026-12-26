// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarFacade, RallarRoomState, RallarWsLifecycleListener } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import type { TownConnection } from '../../../apps/grumpy-town/src/online/connection/town-connection.ts';
import { trackAccountTownRecovery } from '../../../apps/grumpy-town/src/online/connection/track-account-town-recovery.ts';
import { SwitchableWsStatus, WS_STATUS } from '../shared-react/disconnection/switchable-ws-status.ts';

const ANNA: AuthSession = { clientId: 'anna', accessToken: 'token', username: 'anna', sessionId: 'first', expiresAtEpochMs: Infinity };
const MARKET: GroupRef = { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'market' };

/** A registered player's page, with what it asks of the platform in order. */
function openAccountPage() {
    const lifetime = new AbortController();
    onTestFinished(() => lifetime.abort());
    const asked: string[] = [];
    const lifecycle = new Set<RallarWsLifecycleListener>();
    const roomListeners = new Set<(state: RallarRoomState) => void>();
    const ws = new SwitchableWsStatus(WS_STATUS.open);
    const page = {
        session: ANNA as AuthSession | undefined,
        room: undefined as GroupRef | undefined,
        socket: WS_STATUS.open,
        connect: async (): Promise<void> => {},
        join: async (): Promise<void> => {},
        told: [] as TownConnection.State['kind'][]
    };
    const browser = {
        session: () => page.session,
        start: async () => {
            asked.push('connect');
            await page.connect();
        },
        rooms: {
            selected: () => page.room,
            onChange: (listener: (state: RallarRoomState) => void) => {
                roomListeners.add(listener);
                return () => roomListeners.delete(listener);
            },
            join: async (room: GroupRef, { signal }: { readonly signal: AbortSignal; }) => {
                signal.throwIfAborted();
                asked.push(`enter ${room.groupId}`);
                signal.addEventListener('abort', () => asked.push(`give up ${room.groupId}`), { once: true });
                await page.join();
            }
        },
        ws: {
            status: () => page.socket,
            onStatus: ws.onStatus.bind(ws),
            onLifecycle: (listener: RallarWsLifecycleListener) => {
                lifecycle.add(listener);
                return () => lifecycle.delete(listener);
            }
        }
    };
    // The recovery uses this much of the facade; a full fake would hide which part.
    const recovery = trackAccountTownRecovery(browser as object as RallarFacade, lifetime.signal, () => page.told.push(recovery.getState().kind));
    return {
        page,
        asked,
        recovery,
        enter: (room: GroupRef) => {
            page.room = room;
            roomListeners.forEach((listener) => listener({ rooms: [], shownRoom: undefined, members: [] }));
        },
        loseConnection: () =>
            lifecycle.forEach((listener) => void listener({ kind: 'disconnected', reason: 'reconnect-exhausted', atEpochMs: 0, status: WS_STATUS.open }))
    };
}

it('brings a registered player back to the town', async () => {
    const { page, asked, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    loseConnection();
    await vi.waitFor(() => expect(asked).toEqual(['connect', 'enter market']));
    expect(page.told.at(-1)).toBe('steady');
});

it('connects a registered player again who is in no town', async () => {
    const { page, asked, loseConnection } = openAccountPage();
    loseConnection();
    await vi.waitFor(() => expect(asked).toEqual(['connect']));
    expect(page.told.at(-1)).toBe('steady');
});

it('enters the town chosen during the way back and not the one before it', async () => {
    const { page, asked, recovery, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    const connected = Promise.withResolvers<void>();
    page.connect = () => connected.promise;
    loseConnection();
    await vi.waitFor(() => expect(asked).toEqual(['connect']));
    recovery.forgetTown();
    enter({ ...MARKET, groupId: 'harbour' });
    connected.resolve();
    await vi.waitFor(() => expect(asked).toEqual(['connect', 'enter harbour']));
});

it.each(['leaves the town', 'enters another town'])('gives up a running entry when the player %s', async (choice) => {
    const { page, asked, recovery, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    const joined = Promise.withResolvers<void>();
    page.join = () => joined.promise;
    loseConnection();
    await vi.waitFor(() => expect(asked).toEqual(['connect', 'enter market']));
    if (choice === 'leaves the town') {
        recovery.forgetTown();
    }
    else {
        enter({ ...MARKET, groupId: 'harbour' });
    }
    expect(asked).toEqual(['connect', 'enter market', 'give up market']);
    joined.resolve();
});

it('says nothing about a town that is gone once its player leaves it or enters another one', async () => {
    const { page, recovery, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    page.connect = async () => {
        throw new ApiHttpError('POST', '/presence', 404, 'Refused');
    };
    loseConnection();
    await vi.waitFor(() => expect(page.told.at(-1)).toBe('lost'));
    enter({ ...MARKET, groupId: 'harbour' });
    expect(page.told.at(-1)).toBe('steady');

    loseConnection();
    await vi.waitFor(() => expect(page.told.at(-1)).toBe('lost'));
    recovery.forgetTown();
    expect(page.told.at(-1)).toBe('steady');
});

it('does not enter the town of an account that signed out, nor connect without one', async () => {
    const { page, asked, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    page.session = undefined;
    loseConnection();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual([]);

    page.session = { ...ANNA, clientId: 'bert', sessionId: 'second' };
    loseConnection();
    await vi.waitFor(() => expect(asked).toEqual(['connect']));
});

it('goes on saying that the connection is lost to a player who leaves the town without one', async () => {
    const { page, recovery, enter, loseConnection } = openAccountPage();
    enter(MARKET);
    page.connect = async () => {
        throw new ApiHttpError('POST', '/presence', 403, 'Refused');
    };
    page.socket = WS_STATUS.notConnected;
    loseConnection();
    await vi.waitFor(() => expect(page.told.at(-1)).toBe('lost'));
    recovery.forgetTown();
    expect(recovery.connection.getState().kind).toBe('lost');
});
