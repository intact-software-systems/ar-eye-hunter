// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar, type RallarWsLifecycleEvent } from '@shared-web/browser/rallar.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { resetAuthSessionStorage } from '@shared/api/auth.ts';

import { OnlineSession } from '../../../apps/grumpy-town/src/online/online-session.ts';
import { GRUMPY_TOWN_SCOPE } from '../../../apps/grumpy-town/src/online/town-server.ts';
import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createRefusedSignIn } from '../shared-web/auth/create-refused-sign-in.ts';

vi.hoisted(() => {
    // The page's tab session reads the runtime's Web Locks as its modules load; happy-dom's navigator has none.
    const { locks } = process.getBuiltinModule('node:worker_threads');
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => locks });
});
vi.mock(import('@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts'), () => ({
    deleteBrowserALRuntimeEntriesForSession: async () => ({
        dbNames: [],
        storeName: 'entries',
        keyPrefixes: [],
        scanned: 0,
        deleted: 0
    })
}));

const SESSION_ENDED = 'Your session has ended. Sign in to continue.';
const API_BASE_URL = 'https://api.example.test';
const ACCOUNT: Omit<AuthSession, 'sessionId'> = {
    clientId: 'account-client',
    accessToken: 'account-token',
    username: 'anna',
    expiresAtEpochMs: Date.now() + 60_000
};

function openOnlinePage(): OnlineSession {
    const online = new OnlineSession(rallar, API_BASE_URL);
    onTestFinished(() => online.stop());
    return online;
}

beforeEach(() => {
    configureTestCacheRepositories();
    rallar.configure({ apiBaseUrl: API_BASE_URL });
    localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ ...ACCOUNT, sessionId: crypto.randomUUID() }));
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }));
});
afterEach(async () => {
    vi.restoreAllMocks();
    await rallar.auth.endLocalSession();
    resetAuthSessionStorage();
    localStorage.clear();
    vi.unstubAllGlobals();
});

describe('a server that no longer accepts the session of an online page', () => {
    it('is told as the end of the session when the player creates a town', async () => {
        const online = openOnlinePage();
        await online.createTown();
        expect(online.getState()).toMatchObject({ username: undefined, busy: false, error: SESSION_ENDED });
    });

    it('is not told of it when the player signs out', async () => {
        const online = openOnlinePage();
        await online.logout();
        expect(online.getState()).toMatchObject({ username: undefined, busy: false, error: '' });
    });

    it('is not told of it when the player signs out in a town', async () => {
        const online = openOnlinePage();
        const idle = {
            scope: GRUMPY_TOWN_SCOPE,
            principalId: ACCOUNT.clientId,
            observedAtEpochMs: 100,
            state: { status: 'idle' }
        };
        vi.stubGlobal('fetch', async (url: string) =>
            url.includes('/matchmaking/')
                ? Response.json(idle)
                : Response.json({ error: 'Unauthorized' }, { status: 401 }));
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: rallar.session() });
        await online.start();
        await vi.waitFor(() => expect(online.getState().matchmaking.view).toEqual(idle));
        vi.spyOn(rallar.rooms, 'selected').mockReturnValue({ ...GRUMPY_TOWN_SCOPE, groupId: 'market' });
        const told: (string | null)[] = [];
        online.onChange(() => told.push(online.getState().error || online.getState().matchmaking.error));

        await online.logout();
        expect(online.getState()).toMatchObject({ username: undefined, busy: false });
        expect(told.filter(Boolean)).toEqual([]);
    });

    it.each([401, 503])('keeps the sign-in form after a sign-out answered with %d and a sign-in that does not connect', async (status) => {
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Refused' }, { status }));
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: rallar.session() });
        const online = openOnlinePage();
        await online.start();
        expect(online.getState().connected).toBe(true);

        await online.logout();
        vi.spyOn(rallar.auth, 'login').mockResolvedValue({ ...ACCOUNT, sessionId: 'next-session' });
        vi.spyOn(rallar, 'start').mockRejectedValue(new Error('No connection'));
        await online.authenticate({ username: 'anna', password: 'password' }, false);
        expect(online.getState()).toMatchObject({ connected: false, busy: false, error: 'No connection' });
    });

    it('takes the text of an earlier failure away with the session', async () => {
        const online = openOnlinePage();
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: undefined });
        await online.start();
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Conflict' }, { status: 409 }));
        await online.createTown();
        expect(online.getState().error).toContain('409');

        await rallar.auth.endLocalSession();
        expect(online.getState()).toMatchObject({ username: undefined, error: '' });
    });

    it('is told as the end of the session when the page loads with it', async () => {
        const online = openOnlinePage();
        await online.start();
        expect(online.getState()).toMatchObject({ busy: false, error: SESSION_ENDED });
    });

    it('is told as the end of the session when the device wakes up in a town', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const rooms = vi.spyOn(rallar.rooms, 'onChange');
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Busy' }, { status: 503 }));
        const online = openOnlinePage();
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: undefined });
        await online.start();
        vi.spyOn(rallar.rooms, 'selected').mockReturnValue({ ...GRUMPY_TOWN_SCOPE, groupId: 'market' });
        for (const [listener] of rooms.mock.calls) {
            listener({ rooms: [], shownRoom: undefined, members: [] });
        }
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }));

        const clockEnded: RallarWsLifecycleEvent = {
            kind: 'disconnected',
            atEpochMs: 100,
            reason: 'server-clock-ended: expired',
            status: rallar.ws.status()
        };
        for (const [listener] of lifecycle.mock.calls) {
            listener(clockEnded);
        }
        await vi.waitFor(() => expect(online.getState().error).toBe(SESSION_ENDED));
    });

    it('tries again when the player asks, and leaves no word about the connection beside the sign-in form', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const online = openOnlinePage();
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: undefined });
        await online.start();
        const connects = vi.spyOn(rallar, 'start').mockRejectedValue(new ApiHttpError('POST', '/presence', 403, 'Refused'));
        for (const [listener] of lifecycle.mock.calls) {
            listener({ kind: 'disconnected', atEpochMs: 100, reason: 'reconnect-exhausted', status: rallar.ws.status() });
        }
        await vi.waitFor(() => expect(online.getState().connection.kind).toBe('lost'));
        const second = new ApiHttpError('POST', '/presence', 404, 'Gone');
        connects.mockRejectedValue(second);
        online.reconnect();
        await vi.waitFor(() => expect(online.getState().connection).toEqual({ kind: 'lost', error: second }));

        const signedIn = rallar.session();
        await rallar.auth.endLocalSession();
        expect(online.getState().connection.kind).toBe('steady');
        vi.spyOn(rallar, 'session').mockReturnValue(signedIn);
        expect(online.getState().connection.kind, 'at the next sign-in').toBe('steady');
    });

    it.each(['signs out', 'signs out in another tab'])('leaves no word about the way back when the player %s during it', async (end) => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const online = openOnlinePage();
        const shown: string[] = [];
        online.onChange(() => shown.push(online.getState().connection.kind));
        vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: undefined });
        await online.start();
        vi.spyOn(rallar, 'start').mockRejectedValue(new TypeError('Failed to fetch'));
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        for (const [listener] of lifecycle.mock.calls) {
            listener({ kind: 'disconnected', atEpochMs: 100, reason: 'reconnect-exhausted', status: rallar.ws.status() });
        }
        await vi.advanceTimersByTimeAsync(7_000);
        expect(shown.at(-1)).toBe('returning');

        const signedIn = rallar.session();
        if (end === 'signs out') {
            await rallar.auth.endLocalSession();
        }
        else {
            // The page hears of it before its own connection ends.
            localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
            window.dispatchEvent(new StorageEvent('storage', { key: AUTH_SESSION_STORAGE_KEY, newValue: null, storageArea: localStorage }));
            expect(online.getState().username).toBeUndefined();
            for (const [listener] of lifecycle.mock.calls) {
                listener({ kind: 'disconnected', atEpochMs: 200, reason: 'rallar-disconnect', status: rallar.ws.status() });
            }
        }
        expect(shown.at(-1)).toBe('steady');
        vi.spyOn(rallar, 'session').mockReturnValue(signedIn);
        expect(online.getState().connection.kind, 'at the next sign-in').toBe('steady');
    });

    it.each(
        [
            { request: 'login', status: 401, told: 'Wrong username or password.' },
            { request: 'register', status: 409, told: 'This username is taken. Log in if it is yours, or choose another one.' }
        ] as const
    )('is told "$told" for a refused sign-in, though the browser still stores the session', async ({ request, status, told }) => {
        const refusal = createRefusedSignIn({ request, status, message: 'Refused', retryAfterMs: null });
        vi.stubGlobal('fetch', async () => new Response(refusal.bodyText, { status }));
        const online = openOnlinePage();
        await online.authenticate({ username: 'anna', password: 'wrong' }, request === 'register');
        expect(online.getState().error).toBe(told);
    });
});

it('shows a player who leaves without a connection outside the town at once, and tells the server before entering another', async () => {
    const market = { ...GRUMPY_TOWN_SCOPE, groupId: 'market' };
    const online = openOnlinePage();
    vi.spyOn(rallar, 'setup').mockResolvedValue({ connected: true, session: undefined });
    await online.start();
    vi.spyOn(rallar, 'session').mockReturnValue({ ...ACCOUNT, sessionId: 'online' });
    vi.spyOn(rallar, 'start').mockRejectedValue(new TypeError('Failed to fetch'));
    vi.spyOn(rallar.rooms, 'selected').mockReturnValue(market);
    const readTown = rallar.rooms.session(market);
    vi.spyOn(rallar.rooms, 'session').mockReturnValue(readTown);
    const requested: string[] = [];
    vi.spyOn(readTown, 'refresh').mockImplementation(async () => {
        requested.push('leave market');
        throw new ApiHttpError('GET', '/groups/market', 404, 'Gone');
    });
    vi.spyOn(rallar.rooms, 'join').mockImplementation(async (room) => {
        requested.push(`enter ${typeof room === 'string' ? room : room.groupId}`);
        throw new TypeError('Failed to fetch');
    });
    expect(online.selectedTown()).toEqual(market);

    await online.leaveTown();
    expect(online.selectedTown()).toBeUndefined();
    expect(online.getState()).toMatchObject({ busy: false, error: '', ownsTown: false });

    await online.joinTown('harbour');
    expect(requested).toEqual(['leave market', 'enter harbour']);
});
