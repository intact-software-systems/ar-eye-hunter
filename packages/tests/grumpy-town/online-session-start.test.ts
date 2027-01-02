// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiTransportError } from '@shared-web/browser/api/api-transport-error.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar, type RallarStartResult } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { resetAuthSessionStorage } from '@shared/api/auth.ts';

import { TownConnectionNotice } from '../../../apps/grumpy-town/src/online/connection/town-connection-notice.ts';
import { OnlineSession } from '../../../apps/grumpy-town/src/online/online-session.ts';
import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';

vi.hoisted(() => {
    // The page's tab session reads the runtime's Web Locks as its modules load; happy-dom's navigator has none.
    const { locks } = process.getBuiltinModule('node:worker_threads');
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => locks });
});

const API_BASE_URL = 'https://api.example.test';
const ACCOUNT: Omit<AuthSession, 'sessionId'> = {
    clientId: 'account-client',
    accessToken: 'account-token',
    username: 'anna',
    expiresAtEpochMs: Date.now() + 60_000
};
const NEXT: AuthSession = { ...ACCOUNT, sessionId: 'next' };
const UNREACHABLE = new ApiTransportError('Failed to fetch');
const DATABASE_DOWN = new Error('Rallar could not connect.', { cause: new ApiHttpError('GET', '/time', 503, 'Down') });

/** The way back waits half a second at first, and twice as long after each failure. */
const WITHIN_SHORT_WAITS = 5_000;

interface PlatformDouble {
    /** What the page asked of the platform after its first connect, in order. */
    readonly asked: string[];
    connect(): Promise<RallarStartResult>;
}

/** A page whose first connect goes as `first` does, and each later one as the platform's `connect`. */
function createPage(first: Promise<RallarStartResult>) {
    const online = new OnlineSession(rallar, API_BASE_URL);
    onTestFinished(() => online.stop());
    const platform: PlatformDouble = { asked: [], connect: async () => ({ connected: true, session: NEXT }) };
    vi.spyOn(rallar, 'setup').mockReturnValue(first);
    vi.spyOn(rallar, 'start').mockImplementation(async () => {
        platform.asked.push('connect');
        return await platform.connect();
    });
    const resume = RallarRoomEntry.prototype.resume;
    vi.spyOn(RallarRoomEntry.prototype, 'resume').mockImplementation(async function (this: RallarRoomEntry) {
        platform.asked.push('enter the saved town');
        return await resume.call(this);
    });
    return { online, platform };
}

/** The page of a registered player, opened while the server fails its first connect with `failure`. */
async function openPage(failure: Error) {
    const first = Promise.reject(failure);
    first.catch(() => {});
    const page = createPage(first);
    page.platform.connect = async () => {
        throw failure;
    };
    await page.online.start();
    return page;
}

beforeEach(() => {
    configureTestCacheRepositories();
    rallar.configure({ apiBaseUrl: API_BASE_URL });
    localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ ...ACCOUNT, sessionId: crypto.randomUUID() }));
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Busy' }, { status: 503 }));
});
afterEach(async () => {
    vi.restoreAllMocks();
    await rallar.auth.endLocalSession();
    resetAuthSessionStorage();
    localStorage.clear();
    vi.unstubAllGlobals();
});

describe('a registered player whose page opens while the server cannot serve it', () => {
    it.each([UNREACHABLE, DATABASE_DOWN])('is connected without a press once it can: $message', async (failure) => {
        const { online, platform } = await openPage(failure);
        await vi.waitFor(() => expect(platform.asked).toEqual(['connect', 'connect']), WITHIN_SHORT_WAITS);
        expect(online.getState()).toMatchObject({ connected: false, busy: true, error: '' });

        platform.connect = async () => ({ connected: true, session: rallar.session() });
        await vi.waitFor(
            () => expect(online.getState()).toMatchObject({ connected: true, busy: false, error: '' }),
            WITHIN_SHORT_WAITS
        );
        expect(platform.asked).toEqual(['connect', 'connect', 'connect', 'enter the saved town']);
    });

    it.each([401, 403, 404, 409])('reads a refusal with %d at once, and the page asks no more', async (status) => {
        const { online, platform } = await openPage(new ApiHttpError('POST', '/ws/ticket', status, 'Refused'));
        expect(online.getState()).toMatchObject({ connected: false, busy: false });
        expect(online.getState().error).not.toBe('');
        expect(platform.asked).toEqual([]);
    });

    it('reads that the session has ended, and nothing else at the next sign-in', async () => {
        const { online, platform } = await openPage(UNREACHABLE);
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }));
        platform.connect = async () => {
            await rallar.rooms.refresh();
            return { connected: true, session: rallar.session() };
        };
        await vi.waitFor(
            () => expect(online.getState()).toMatchObject({ busy: false, error: 'Your session has ended. Sign in to continue.' }),
            WITHIN_SHORT_WAITS
        );
        vi.spyOn(rallar, 'session').mockReturnValue(NEXT);
        expect(online.getState()).toMatchObject({ busy: false, connection: { kind: 'steady' } });
    });

    it('is connected once shown when the page was hidden during its first connect', async () => {
        let visibility: DocumentVisibilityState = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        const show = (next: DocumentVisibilityState) => {
            visibility = next;
            document.dispatchEvent(new Event('visibilitychange'));
        };
        const first = Promise.withResolvers<never>();
        const { online, platform } = createPage(first.promise);
        const started = online.start();
        show('hidden');
        first.reject(new Error('Cannot calibrate a hidden browser connection.'));
        await started;
        expect(online.getState()).toMatchObject({ connected: false, error: '' });
        expect(platform.asked).toEqual([]);

        show('visible');
        await vi.waitFor(() => expect(online.getState().connected).toBe(true), WITHIN_SHORT_WAITS);
    });

    it('leaves the connection to another tab that took it during the first connect', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const first = Promise.withResolvers<never>();
        const { online, platform } = createPage(first.promise);
        const started = online.start();
        for (const [listener] of lifecycle.mock.calls) {
            listener({ kind: 'disconnected', atEpochMs: 100, reason: 'connection-replaced', status: rallar.ws.status() });
        }
        first.reject(DATABASE_DOWN);
        await started;
        expect(online.getState()).toMatchObject({ busy: false, error: '', connection: { kind: 'replaced' } });

        online.reconnect();
        await vi.waitFor(() => expect(online.getState()).toMatchObject({ connected: true, connection: { kind: 'steady' } }));
        await vi.waitFor(() => expect(platform.asked).toEqual(['connect', 'enter the saved town']));
    });

    it('reads nothing about a town when a later attempt is refused', async () => {
        const { online, platform } = await openPage(UNREACHABLE);
        const notice = new TownConnectionNotice(document.body, () => {});
        platform.connect = async () => {
            throw new ApiHttpError('POST', '/ws/ticket', 403, 'Refused');
        };
        await vi.waitFor(() => expect(online.getState().connection.kind).toBe('lost'), WITHIN_SHORT_WAITS);
        notice.show(online.getState().connection);
        expect(document.querySelector('#town-connection p')?.textContent).toBe('Grumpy Town could not be reached.');
        expect(online.getState().busy).toBe(false);
    });

    it('reads that it is still connecting when that takes long', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { online } = await openPage(UNREACHABLE);
        await vi.advanceTimersByTimeAsync(7_000);
        expect(online.getState().connection.kind).toBe('entering');
    });

    it('reads the failure when the browser has no session any more', async () => {
        const online = new OnlineSession(rallar, API_BASE_URL);
        onTestFinished(() => online.stop());
        vi.spyOn(rallar, 'setup').mockImplementation(async () => {
            await rallar.auth.endLocalSession();
            throw UNREACHABLE;
        });
        await online.start();
        expect(online.getState()).toMatchObject({
            busy: false,
            error: 'No answer from the server. Check your connection and try again.',
            connection: { kind: 'steady' }
        });
    });

    it('opens the account once, and not again after a later loss of the connection', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const { online, platform } = await openPage(UNREACHABLE);
        platform.connect = async () => ({ connected: true, session: rallar.session() });
        await vi.waitFor(() => expect(online.getState()).toMatchObject({ connected: true, busy: false }), WITHIN_SHORT_WAITS);
        platform.asked.length = 0;
        for (const [listener] of lifecycle.mock.calls) {
            listener({ kind: 'disconnected', atEpochMs: 100, reason: 'reconnect-exhausted', status: rallar.ws.status() });
        }
        await vi.waitFor(() => expect(platform.asked).toEqual(['connect']), WITHIN_SHORT_WAITS);
        await vi.waitFor(() => expect(online.getState().connection.kind).toBe('steady'));
        expect(platform.asked).toEqual(['connect']);
    });

    it('reads no failure while the page still has no session', async () => {
        localStorage.clear();
        const online = new OnlineSession(rallar, API_BASE_URL);
        onTestFinished(() => online.stop());
        vi.spyOn(rallar.rooms, 'state').mockImplementation(() => {
            throw new Error('The platform has no rooms before its first connect.');
        });
        await online.start();
        expect(online.getState()).toMatchObject({ connected: false, busy: false, error: '' });
    });

    it('is connected by itself also when the server fails after the sign-in was accepted', async () => {
        const { online, platform } = await openPage(new ApiHttpError('POST', '/ws/ticket', 403, 'Refused'));
        vi.spyOn(rallar.auth, 'login').mockResolvedValue(NEXT);
        const failures = [UNREACHABLE];
        platform.connect = async () => {
            const failure = failures.shift();
            if (failure) {
                throw failure;
            }
            return { connected: true, session: NEXT };
        };
        await online.authenticate({ username: 'anna', password: 'password' }, false);
        await vi.waitFor(() => expect(online.getState()).toMatchObject({ connected: true, busy: false, error: '' }), WITHIN_SHORT_WAITS);
    });
});
