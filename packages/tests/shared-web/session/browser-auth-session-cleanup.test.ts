import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { toBrowserSessionALRuntimeStoreIds } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import type { BrowserConnectedMiddleware } from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { RallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import type { RallarAuthFacade, RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import { ALStorageSchemaMismatchError } from '@shared/alm/open-indexed-db-admission-database.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';

import { createAuthSessionApiHttpError } from '../auth-session-contract-fixtures.ts';
import type * as ContractModules from '../auth-session-contract-modules.ts';
import { createDeferred } from '../browser-lifecycle-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { FakeBroadcastChannel, installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from './browser-auth-session-contract-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const mocks = readAuthSessionContractMocks();

installFakeBroadcastChannelPerTest();

describe('Rallar auth logout and transport cleanup contract', () => {
    beforeEach(resetAuthSessionContractMocks);

    it('revokes the backend session when logging out', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const signal = new AbortController().signal;
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        let logoutOptions: Parameters<ContractModules.AuthApi['logoutFromApi']>[0] | undefined;
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.logoutFromApi.mockImplementationOnce(async (options) => {
            logoutOptions = options;
            return { loggedOut: true };
        });

        await createRallarFacade().auth.logout({ signal, timeoutMs: 123 });

        expect(logoutOptions?.signal).toBeInstanceOf(AbortSignal);
        expect(storedSession).toBeUndefined();
    });

    it('reuses one request ID when logout retries after a lost response', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const requestIds: Array<string | undefined> = [];
        mocks.logoutFromApi.mockImplementation(async (options) => {
            requestIds.push(options?.requestId);
            if (requestIds.length === 1) {
                throw createAuthSessionApiHttpError(503, 'response lost');
            }
            return { loggedOut: true };
        });

        await createRallarFacade().auth.logout({ maxAttempts: 2 });

        expect(requestIds).toHaveLength(2);
        expect(requestIds[0]).toBeTruthy();
        expect(new Set(requestIds).size).toBe(1);
    });

    it('clears local auth before revoking manual logout and uses the captured session', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        let sessionWasClearedBeforeRevoke = false;
        let logoutOptions: Parameters<ContractModules.AuthApi['logoutFromApi']>[0] | undefined;
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.logoutFromApi.mockImplementationOnce(async (options) => {
            sessionWasClearedBeforeRevoke = storedSession === undefined;
            logoutOptions = options;
            return { loggedOut: true };
        });

        await createRallarFacade().auth.logout();

        expect(sessionWasClearedBeforeRevoke).toBe(true);
        expect(logoutOptions).toMatchObject({
            authSession: mocks.ctx.session
        });
    });

    it('signs the page out locally when a lost logout is replayed by a client that cannot present the session id, and surfaces the 401', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.logoutFromApi.mockRejectedValueOnce(createAuthSessionApiHttpError(401, 'Session cannot be used any longer'));

        await expect(createRallarFacade().auth.logout()).rejects.toMatchObject({ status: 401 });

        expect(storedSession).toBeUndefined();
    });

    it('deletes captured session browser AL runtime rows even when revoke fails', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const deletedSessionIds: string[] = [];
        mocks.logoutFromApi.mockRejectedValueOnce(new Error('revoke failed'));
        mocks.deleteBrowserALRuntimeEntriesForSession.mockImplementation(
            async (sessionId) => {
                deletedSessionIds.push(sessionId);
                return {
                    dbNames: ['rallar-al-runtime:rallar-server:default'],
                    storeName: 'entries',
                    keyPrefixes: [],
                    scanned: 0,
                    deleted: 0
                };
            }
        );

        await expect(createRallarFacade().auth.logout()).rejects.toThrow(
            'revoke failed'
        );

        expect(deletedSessionIds).toEqual(['session-1']);
    });

    it('purges the replaced session\'s browser AL runtime rows after the disconnect when a login replaces it', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        let currentSession = mocks.ctx.session;
        mocks.readSession.mockImplementation(() => currentSession);
        mocks.writeSession.mockImplementation((session) => {
            currentSession = session;
        });
        mocks.loginToApi.mockResolvedValue({ ...mocks.ctx.session, sessionId: 'session-2', accessToken: 'token-2' });
        const facade = createRallarFacade();
        await facade.connect();

        await facade.auth.login({ username: 'principal-2', password: 'password-2' });

        expect(steps).toEqual(['disconnect', 'purge:session-1 in rallar-server:default']);
    });

    it('keeps the rows when a login renews the session it already holds', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        mocks.loginToApi.mockResolvedValue({ ...mocks.ctx.session, accessToken: 'renewed' });
        const facade = createRallarFacade();
        await facade.connect();

        await facade.auth.login({ username: 'principal-1', password: 'password-1' });

        expect(steps).toEqual(['disconnect']);
    });

    it('purges the previous session\'s browser AL runtime rows after the disconnect when connect switches sessions', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        let currentSession = mocks.ctx.session;
        mocks.readSession.mockImplementation(() => currentSession);
        const facade = createRallarFacade();
        await facade.connect();
        currentSession = { ...mocks.ctx.session, sessionId: 'session-2', accessToken: 'token-2' };

        await facade.connect();

        expect(steps).toEqual(['disconnect', 'purge:session-1 in rallar-server:default']);
    });

    it('reports a failed purge as failing storage health and still ends the session', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const events: ALStorageEvent[] = [];
        const steps = recordDisconnectAndPurgeSteps(new DOMException('quota exceeded', 'QuotaExceededError'));
        const facade = createRallarFacade();
        facade.setDefaults({ applicationId: 'purge-app', diagnosticsPorts: { storage: (event) => events.push(event) } });
        await facade.connect();

        await expect(facade.auth.logout()).resolves.toBeUndefined();

        expect(steps).toEqual(['disconnect', 'purge:session-1 in purge-app:default']);
        expect(facade.isConnected()).toBe(false);
        expect(events).toEqual(
            toBrowserSessionALRuntimeStoreIds('session-1').map((storeId) => ({
                kind: 'health',
                storeId,
                status: 'failing',
                lastFailure: { cause: 'quota', detail: 'QuotaExceededError: quota exceeded' },
                lastRecoveryPointAtMs: undefined
            }))
        );
    });

    // D1116 Q4: a purge whose open meets the database another build reclaimed under the page tells the page to reload.
    it('tells the page\'s reload state of a purge that meets storage another build reclaimed', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        recordDisconnectAndPurgeSteps(new ALStorageSchemaMismatchError('rallar-al-runtime', ['schema identity differs or is missing']));
        const facade = createRallarFacade();
        facade.setDefaults({ applicationId: 'purge-app', diagnosticsPorts: { storage: () => {} } });
        await facade.connect();
        expect(facade.pageReload.state()).toEqual({ stale: null });

        await expect(facade.auth.logout()).resolves.toBeUndefined();

        expect(facade.pageReload.state()).toEqual({ stale: { reason: 'storage-reclaimed', pageBuild: null } });
    });

    it('logs a purge that failed for a reason other than storage, beside the failing health it states', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const events: ALStorageEvent[] = [];
        const failure = new TypeError('Browser AL runtime cleanup key prefix is invalid');
        recordDisconnectAndPurgeSteps(failure);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const facade = createRallarFacade();
            facade.setDefaults({ applicationId: 'purge-app', diagnosticsPorts: { storage: (event) => events.push(event) } });
            await facade.connect();

            await expect(facade.auth.logout()).resolves.toBeUndefined();

            expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure);
            expect(events.map((event) => event.kind === 'health' ? [event.status, event.lastFailure] : event.kind)).toEqual(
                toBrowserSessionALRuntimeStoreIds('session-1').map(() => ['failing', undefined])
            );
        }
        finally {
            consoleError.mockRestore();
        }
    });

    it('does not reconnect with a stale session while manual logout is in progress', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        const logoutStarted = createDeferred<void>();
        const logoutResult = createDeferred<{ loggedOut: boolean; }>();
        const initializedSessionIds: string[] = [];
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.logoutFromApi.mockImplementation(() => {
            logoutStarted.resolve();
            return logoutResult.promise;
        });
        mocks.initialiseMiddleware.mockImplementation(async (session) => {
            initializedSessionIds.push(session.sessionId);
            return { middleware: mocks.ctx.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const facade = createRallarFacade();

        await facade.connect();
        const logoutPromise = facade.auth.logout();
        await logoutStarted.promise;

        const startPromise = facade.start();
        await Promise.resolve();
        logoutResult.resolve({ loggedOut: true });
        const startResult = await startPromise;
        await logoutPromise;

        expect(initializedSessionIds).toEqual(['session-1']);
        expect(startResult).toEqual({
            session: undefined,
            connected: false
        });
    });

    it('shuts down middleware that resolves after logout during connect', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const deferred = createDeferred<BrowserConnectedMiddleware>();
        const cleanupState = {
            heartbeatStopped: false,
            rtcReceiverDisposed: false,
            knownPeersRead: false,
            queueStopped: false
        };
        let webSocketClose: { readonly code: number; readonly reason: string; } | undefined;
        mocks.heartbeat.stop.mockImplementation(() => {
            cleanupState.heartbeatStopped = true;
        });
        mocks.rtcRxStreamer.dispose.mockImplementation(() => {
            cleanupState.rtcReceiverDisposed = true;
            return Promise.resolve();
        });
        mocks.webRtcConnectionService.knownPeerIds.mockImplementation(() => {
            cleanupState.knownPeersRead = true;
            return [];
        });
        mocks.qboxEngine.stop.mockImplementation(() => {
            cleanupState.queueStopped = true;
            return Promise.resolve();
        });
        mocks.webSocketQueueBox.close.mockImplementation((code, reason) => {
            if (code === undefined || reason === undefined) {
                throw new Error('Auth cleanup must close WebSocket with code and reason');
            }
            webSocketClose = { code, reason };
            mocks.webSocket.close(code, reason);
            return Promise.resolve();
        });
        const connecting = Promise.withResolvers<void>();
        mocks.initialiseMiddleware.mockImplementationOnce(() => {
            connecting.resolve();
            return deferred.promise;
        });
        const facade = createRallarFacade();

        const connectPromise = facade.connect();
        // The logout clears the stored session, so it must find the connect already under way as that session.
        await connecting.promise;

        await facade.auth.logout();
        const expectation = expect(connectPromise).rejects.toThrow(
            'Rallar connection was cancelled because auth ended.'
        );

        deferred.resolve({ middleware: mocks.ctx.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });
        await expectation;

        expect(facade.status()).toBe('idle');
        expect(facade.isConnected()).toBe(false);
        expect({ ...cleanupState, webSocketClose }).toEqual({
            heartbeatStopped: true,
            rtcReceiverDisposed: true,
            knownPeersRead: true,
            queueStopped: true,
            webSocketClose: { code: 1000, reason: 'rallar-disconnect' }
        });
    });

    it('cancels a pending connection before replacing credentials and reconnects with the replacement', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const pendingMiddleware = createDeferred<BrowserConnectedMiddleware>();
        const replacementSession = {
            ...mocks.ctx.session,
            sessionId: 'session-2',
            accessToken: 'token-2'
        };
        const firstInitializationStarted = createDeferred<void>();
        const initializedSessionIds: string[] = [];
        let currentSession = mocks.ctx.session;
        mocks.readSession.mockImplementation(() => currentSession);
        mocks.writeSession.mockImplementation((session) => {
            currentSession = session;
        });
        mocks.initialiseMiddleware
            .mockImplementationOnce((session) => {
                initializedSessionIds.push(session.sessionId);
                firstInitializationStarted.resolve();
                return pendingMiddleware.promise;
            })
            .mockImplementationOnce(async (session) => {
                initializedSessionIds.push(session.sessionId);
                return { middleware: mocks.ctx.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
            });
        mocks.loginToApi.mockResolvedValue(replacementSession);
        const facade = createRallarFacade();

        const pendingConnect = facade.connect();
        await firstInitializationStarted.promise;

        await expect(
            facade.auth.login({
                username: 'principal-2',
                password: 'password-2'
            })
        ).resolves.toBe(replacementSession);

        expect(facade.status()).toBe('idle');
        expect(facade.isConnected()).toBe(false);

        pendingMiddleware.resolve({
            middleware: mocks.ctx.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        await expect(pendingConnect).rejects.toThrow(
            'Rallar connection was cancelled because auth ended.'
        );

        await expect(facade.connect()).resolves.toMatchObject({
            session: replacementSession
        });
        expect(initializedSessionIds).toEqual(['session-1', 'session-2']);
    });

    it('closes WS through the queue-box service when logging out after connect', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        const logoutState = {
            heartbeatStopped: false,
            rtcReceiverDisposed: false,
            backendRevoked: false
        };
        let webSocketClose: { readonly code: number; readonly reason: string; } | undefined;
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.heartbeat.stop.mockImplementation(() => {
            logoutState.heartbeatStopped = true;
        });
        mocks.rtcRxStreamer.dispose.mockImplementation(() => {
            logoutState.rtcReceiverDisposed = true;
            return Promise.resolve();
        });
        mocks.logoutFromApi.mockImplementation(async () => {
            logoutState.backendRevoked = true;
            return { loggedOut: true };
        });
        mocks.webSocketQueueBox.close.mockImplementation((code, reason) => {
            if (code === undefined || reason === undefined) {
                throw new Error('Auth cleanup must close WebSocket with code and reason');
            }
            webSocketClose = { code, reason };
            mocks.webSocket.close(code, reason);
            return Promise.resolve();
        });
        const facade = createRallarFacade();

        await facade.connect();
        await facade.auth.logout();

        expect({ ...logoutState, webSocketClose }).toEqual({
            heartbeatStopped: true,
            rtcReceiverDisposed: true,
            backendRevoked: true,
            webSocketClose: { code: 1000, reason: 'rallar-disconnect' }
        });
        expect(storedSession).toBeUndefined();
        expect(facade.isConnected()).toBe(false);
    });

    it('disconnects every known RTC peer, including stale lane peers', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue([
            'peer-ready',
            'peer-stale'
        ]);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue([
            'peer-ready',
            'peer-stale'
        ]);
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes.mockReturnValue(
            ['peer-ready']
        );
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue([
            'peer-ready'
        ]);
        const disconnectedPeerIds: string[] = [];
        mocks.webRtcConnectionService.disconnectPeer.mockImplementation((peerId) => {
            disconnectedPeerIds.push(peerId);
            return true;
        });
        const facade = createRallarFacade();
        const wsLifecycle: RallarWsLifecycleEvent[] = [];
        facade.ws.onLifecycle(
            (event) => {
                wsLifecycle.push(event);
            },
            {
                emitCurrent: false
            }
        );

        await facade.connect();
        await facade.disconnect();

        expect(disconnectedPeerIds).toEqual(['peer-ready', 'peer-stale']);
        expect(mocks.webSocketQueueBox.close).toHaveBeenCalledWith(
            1000,
            'rallar-disconnect'
        );
        expect(mocks.webSocket.close).toHaveBeenCalledWith(
            1000,
            'rallar-disconnect'
        );
        expect(wsLifecycle.at(-1)).toMatchObject({
            kind: 'disconnected',
            code: 1000,
            reason: 'rallar-disconnect',
            intentional: true,
            status: {
                connectState: 'idle',
                readyState: 'missing',
                reconnectEnabled: false
            }
        });
    });
});

// Another tab of the origin logs in: the shared `auth.session` key changes under this tab, which is not told (#1222).
// Each test leaves open how the tab should learn of it; it states only what must not happen before it does.
describe('a second login in another tab of the origin', () => {
    beforeEach(async () => {
        await resetAuthSessionContractMocks();
        vi.resetModules();
    });

    it('tells a connected tab before its next connect goes out as the session another tab stored', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const events = recordTabEvents(facade);
        stored.write(OTHER_TAB_SESSION);

        await facade.connect().catch(() => undefined);

        expect(events).not.toEqual([]);
        expect(toEventsActedBeforeTold(events, 'connect:session-2')).toEqual([]);
    });

    it('tells a tab before its room create goes out as the session another tab stored', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const events = recordTabEvents(facade);
        stored.write(OTHER_TAB_SESSION);

        await facade.rooms.create({ displayName: 'made in tab A' }).catch(() => undefined);

        expect(events).not.toEqual([]);
        expect(toEventsActedBeforeTold(events, 'create:principal-2/session-2')).toEqual([]);
    });

    it.each([
        ['another user', OTHER_TAB_SESSION],
        ['the same user', { ...mocks.ctx.session, sessionId: 'session-2', accessToken: 'token-2' }]
    ])('keeps a live tab\'s rows when another tab logs in as %s', async (_, nextSession) => {
        const tabA = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        await tabA.createRallarFacade().connect();

        await loginInAnotherTab(stored, nextSession);

        expect(steps.filter((step) => step.startsWith('purge:'))).toEqual([]);
    });

    // D1135: the stopped tab ends locally only; the stored session is the other tab's, and its own stays valid.
    it('stops once as its own session, and connects, creates, clears, revokes and purges nothing after it', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states: RallarAuthState[] = [];
        facade.auth.onChange((state) => {
            states.push(state);
        }, { emitCurrent: false });
        const sent = recordTabEvents(facade);
        const ended = recordSessionEnds();
        stored.write(OTHER_TAB_SESSION);

        await facade.connect().catch(() => undefined);
        await facade.rooms.create({ displayName: 'made in tab A' }).catch(() => undefined);
        await facade.auth.logout().catch(() => undefined);

        expect({
            states,
            sent: sent.filter((event) => event !== 'told'),
            purges: steps.filter((step) => step.startsWith('purge:')),
            ended,
            session: facade.session(),
            loggedIn: facade.auth.isLoggedIn(),
            connected: facade.isConnected()
        }).toEqual({
            states: [{ authenticated: false, reason: 'replaced', session: undefined }],
            sent: [],
            purges: [],
            ended: [],
            session: undefined,
            loggedIn: false,
            connected: false
        });
    });

    // D1135: the logout's own read is where the tab learns of the other login, so it must stop there too.
    it.each([
        ['logout', (auth: RallarAuthFacade) => auth.logout()],
        ['local end', (auth: RallarAuthFacade) => auth.endLocalSession()]
    ])('keeps the session another user\'s tab stored when its %s is its first read after that login', async (_, end) => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        facade.auth.restore();
        const states = recordAuthStates(facade);
        const ended = recordSessionEnds();
        stored.write(OTHER_TAB_SESSION);

        await end(facade.auth);

        expect({ states, ended, stored: mocks.readSession() }).toEqual({
            states: [{ authenticated: false, reason: 'replaced', session: undefined }],
            ended: [],
            stored: OTHER_TAB_SESSION
        });
    });

    // The tab's own end is its app's to hear, whatever another tab stores while the revoke is awaited.
    it('tells its app of its own logout when another tab logs in while the revoke is awaited', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const revoke = deferRevoke();
        const facade = createRallarFacade();
        facade.auth.restore();
        const states = recordAuthStates(facade);

        const logout = facade.auth.logout();
        await revoke.started;
        stored.write(OTHER_TAB_SESSION);
        revoke.finish();
        await logout;

        expect({ states, stored: mocks.readSession() }).toEqual({
            states: [{ authenticated: false, reason: 'logout', session: undefined }],
            stored: OTHER_TAB_SESSION
        });
    });

    // D1135, ruled "Follow quietly": the same user's newer session is the tab's from then on.
    it('follows the same user\'s newer session quietly, reconnecting as it at the next connect', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const events = recordTabEvents(facade);
        stored.write(SAME_USER_AGAIN);

        await facade.connect();

        expect({ events, steps, session: facade.session(), connected: facade.isConnected() }).toEqual({
            events: ['connect:session-2'],
            steps: ['disconnect', 'purge:session-1 in rallar-server:default'],
            session: SAME_USER_AGAIN,
            connected: true
        });
    });

    // The app may disconnect before it connects again (the black box's logout does): the follow's cleanup is then due.
    it('purges the old session\'s rows when the app disconnects the connection it still had as the old one', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        stored.write(SAME_USER_AGAIN);
        const followed = facade.session();

        await facade.disconnect();

        expect({ followed, steps }).toEqual({
            followed: SAME_USER_AGAIN,
            steps: ['disconnect', 'purge:session-1 in rallar-server:default']
        });
    });

    it('logs out of the session it followed, ending the connection it still had as the old one', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        const ended = recordSessionEnds();
        stored.write(SAME_USER_AGAIN);

        await facade.auth.logout();

        expect({
            states,
            ended,
            steps,
            session: facade.session(),
            connected: facade.isConnected()
        }).toEqual({
            states: [{ authenticated: false, reason: 'logout', session: undefined }],
            ended: ['clear', 'revoke:principal-1/session-2'],
            steps: ['disconnect', 'purge:session-1 in rallar-server:default', 'purge:session-2 in rallar-server:default'],
            session: undefined,
            connected: false
        });
    });

    it('keeps the old session\'s rows when it follows while another tab still runs as the old session', async () => {
        const tabA = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facadeA = tabA.createRallarFacade();
        await facadeA.connect();
        vi.resetModules();
        const tabB = await import('@shared-web/browser/rallar.ts');
        await tabB.createRallarFacade().connect();
        stored.write(SAME_USER_AGAIN);

        await facadeA.connect();

        expect(steps.filter((step) => step.startsWith('purge:'))).toEqual([]);
    });

    it('keeps the old session\'s rows when the app disconnects the connection it still had as the old one while another tab still runs as it', async () => {
        const tabA = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facadeA = tabA.createRallarFacade();
        await facadeA.connect();
        vi.resetModules();
        const tabB = await import('@shared-web/browser/rallar.ts');
        await tabB.createRallarFacade().connect();
        stored.write(SAME_USER_AGAIN);
        const followed = facadeA.session();

        await facadeA.disconnect();

        expect({ followed, steps }).toEqual({ followed: SAME_USER_AGAIN, steps: ['disconnect'] });
    });

    // The stop's disconnect cleans the connection the tab still had as the session it followed away from; the session
    // it stops as stays valid at the server, so its rows and the stored key are left alone. Each facade of the page
    // stops, the module's own `rallar` beside this one, and each asks for the purge of the page's one connection.
    it('purges the old session\'s rows, and not its own, when it stops after it followed', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        const ended = recordSessionEnds();
        stored.write(SAME_USER_AGAIN);
        const followed = facade.session();
        stored.write(ANOTHER_USER_LATER);

        const settled = waitForStateEmitAfterPurge(facade, steps);
        const stopped = facade.session();
        await settled;

        expect({ followed, stopped, states, steps: Array.from(new Set(steps)), ended, stored: mocks.readSession() }).toEqual({
            followed: SAME_USER_AGAIN,
            stopped: undefined,
            states: [{ authenticated: false, reason: 'replaced', session: undefined }],
            steps: ['disconnect', 'purge:session-1 in rallar-server:default'],
            ended: [],
            stored: ANOTHER_USER_LATER
        });
    });

    it('purges a live tab\'s rows when another tab logs in where the runtime has no Web Locks', async () => {
        const locks = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks')!;
        Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => undefined });
        onTestFinished(() => {
            Object.defineProperty(globalThis.navigator, 'locks', locks);
        });
        const tabA = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        await tabA.createRallarFacade().connect();

        await loginInAnotherTab(stored, OTHER_TAB_SESSION);

        expect(steps.filter((step) => step.startsWith('purge:'))).toEqual(['purge:session-1 in rallar-server:default']);
    });

    it('purges the stored session\'s rows when a tab logs in over it and no tab holds it (D120)', async () => {
        const steps = recordDisconnectAndPurgeSteps();
        const stored = storeSessionInSharedKey(mocks.ctx.session);

        await loginInAnotherTab(stored, OTHER_TAB_SESSION);

        expect(steps.filter((step) => step.startsWith('purge:'))).toEqual(['purge:session-1 in rallar-server:default']);
    });
});

// The purge asks whether another tab holds the session; that read can fail, as `navigator.locks.query()` may.
describe('a login or end whose read of a session\'s hold fails', () => {
    beforeEach(async () => {
        await resetAuthSessionContractMocks();
        vi.resetModules();
    });

    it('completes the login as the new session, and keeps the rows it could not ask about', async () => {
        const failure = failHoldReads();
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        mocks.loginToApi.mockResolvedValue(OTHER_TAB_SESSION);

        const login = await facade.auth.login({ username: 'principal-2', password: 'password-2' }).catch((error: Error) => error);

        expect({ login, states, session: facade.session(), steps, logged: failure.logged() }).toEqual({
            login: OTHER_TAB_SESSION,
            states: [{ authenticated: true, reason: 'login', session: OTHER_TAB_SESSION }],
            session: OTHER_TAB_SESSION,
            steps: ['disconnect'],
            logged: [failure.error]
        });
    });

    it('completes the end, telling the app of the logout, and keeps the rows it could not ask about', async () => {
        const failure = failHoldReads();
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        storeSessionInSharedKey(mocks.ctx.session);
        const ended = recordSessionEnds();
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);

        const logout = await facade.auth.logout().catch((error: Error) => error);

        expect({ logout, states, ended, steps, connected: facade.isConnected(), logged: failure.logged() }).toEqual({
            logout: undefined,
            states: [{ authenticated: false, reason: 'logout', session: undefined }],
            ended: ['clear', 'revoke:principal-1/session-1'],
            steps: ['disconnect'],
            connected: false,
            logged: [failure.error]
        });
    });
});

// D1135: an app that obtains a session elsewhere, or drops its own, does it through the tab's facade, not the key.
describe('a session the app activates in, or ends locally from, its tab', () => {
    beforeEach(async () => {
        await resetAuthSessionContractMocks();
        vi.resetModules();
    });

    it('runs the tab as a session it activates, and purges the session it ran as before', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const steps = recordDisconnectAndPurgeSteps();
        storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states: RallarAuthState[] = [];
        facade.auth.onChange((state) => {
            states.push(state);
        }, { emitCurrent: false });

        await facade.auth.activateSession(OTHER_TAB_SESSION);

        expect({ session: facade.session(), states, purges: steps.filter((step) => step.startsWith('purge:')) }).toEqual({
            session: OTHER_TAB_SESSION,
            states: [{ authenticated: true, reason: 'login', session: OTHER_TAB_SESSION }],
            purges: ['purge:session-1 in rallar-server:default']
        });
    });

    it('tells of a login in the same turn where the tab ran as no session before', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mocks.readSession.mockReturnValue(undefined);
        const facade = createRallarFacade();
        const states = recordAuthStates(facade);

        const activated = facade.auth.activateSession(OTHER_TAB_SESSION);
        const statesInTheSameTurn = [...states];
        await activated;

        expect(statesInTheSameTurn).toEqual([{ authenticated: true, reason: 'login', session: OTHER_TAB_SESSION }]);
    });

    // D1135: only the tab's own login replaces the notice of its own end, and it does from the moment it is stored.
    it('tells of its login only, when the end of the session it replaces finishes after the login stored the new one', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const connection = await recordConnectionAuthRefusals();
        const facade = createRallarFacade();
        await facade.connect();
        const sessionStore = await openSessionDataStore(facade);
        const states = recordAuthStates(facade);
        const loginPurge = deferFirstPurge();
        mocks.loginToApi.mockResolvedValue(OTHER_TAB_SESSION);

        const login = facade.auth.login({ username: 'principal-2', password: 'password-2' });
        await sessionStore.closing();
        const oldEnd = connection.refuseAsUnauthorized();
        await loginPurge.started;
        // The purge held open is the login's when the old end, whose own purge then completes at once, settles first.
        const settledFirst = await Promise.race([oldEnd.then(() => 'the old end'), login.then(() => 'the login')]);
        loginPurge.finish();
        await Promise.all([oldEnd, login]);

        expect({ settledFirst, oldEndClears: stored.clearCount(), states, stored: mocks.readSession(), session: facade.session() }).toEqual({
            settledFirst: 'the old end',
            oldEndClears: 1,
            states: [{ authenticated: true, reason: 'login', session: OTHER_TAB_SESSION }],
            stored: OTHER_TAB_SESSION,
            session: OTHER_TAB_SESSION
        });
    });

    // The login takes effect in one turn, its notice included; only the purge of the rows it replaced comes after.
    it('stays stopped, and tells of no login after the stop, when another user\'s tab stores its session while the login\'s purge is awaited', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const stored = storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        const loginPurge = deferFirstPurge();
        mocks.loginToApi.mockResolvedValue(OTHER_TAB_SESSION);

        const login = facade.auth.login({ username: 'principal-2', password: 'password-2' });
        await loginPurge.started;
        stored.write(THIRD_USER);
        const stopped = facade.session();
        loginPurge.finish();
        await login;

        expect({ stopped, states, session: facade.session(), loggedIn: facade.auth.isLoggedIn() }).toEqual({
            stopped: undefined,
            states: [
                { authenticated: true, reason: 'login', session: OTHER_TAB_SESSION },
                { authenticated: false, reason: 'replaced', session: undefined }
            ],
            session: undefined,
            loggedIn: false
        });
    });

    it('tells of each login as it is stored, when the tab logs in again while its earlier login\'s purge is awaited', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        const firstLoginPurge = deferFirstPurge();
        mocks.loginToApi.mockResolvedValueOnce(OTHER_TAB_SESSION);

        const firstLogin = facade.auth.login({ username: 'principal-2', password: 'password-2' });
        await firstLoginPurge.started;
        mocks.loginToApi.mockResolvedValueOnce(ANOTHER_USER_LATER);
        await facade.auth.login({ username: 'principal-2', password: 'password-3' });
        firstLoginPurge.finish();
        await firstLogin;

        expect({ states, session: facade.session() }).toEqual({
            states: [
                { authenticated: true, reason: 'login', session: OTHER_TAB_SESSION },
                { authenticated: true, reason: 'login', session: ANOTHER_USER_LATER }
            ],
            session: ANOTHER_USER_LATER
        });
    });

    it('tells of the login and then of the logout, when the app logs out while the login\'s purge is awaited', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        storeSessionInSharedKey(mocks.ctx.session);
        const facade = createRallarFacade();
        await facade.connect();
        const states = recordAuthStates(facade);
        const loginPurge = deferFirstPurge();
        mocks.loginToApi.mockResolvedValue(OTHER_TAB_SESSION);

        const login = facade.auth.login({ username: 'principal-2', password: 'password-2' });
        await loginPurge.started;
        await facade.auth.logout();
        loginPurge.finish();
        await login;

        expect({ states, session: facade.session(), stored: mocks.readSession() }).toEqual({
            states: [
                { authenticated: true, reason: 'login', session: OTHER_TAB_SESSION },
                { authenticated: false, reason: 'logout', session: undefined }
            ],
            session: undefined,
            stored: undefined
        });
    });

    it('ends the tab\'s session locally, clearing it without revoking it at the server', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        recordDisconnectAndPurgeSteps();
        storeSessionInSharedKey(mocks.ctx.session);
        const ended = recordSessionEnds();
        const facade = createRallarFacade();
        await facade.connect();
        const states: RallarAuthState[] = [];
        facade.auth.onChange((state) => {
            states.push(state);
        }, { emitCurrent: false });

        await facade.auth.endLocalSession();

        expect({
            session: facade.session(),
            states,
            ended,
            connected: facade.isConnected()
        }).toEqual({
            session: undefined,
            states: [{ authenticated: false, reason: 'logout', session: undefined }],
            ended: ['clear'],
            connected: false
        });
    });
});

const OTHER_TAB_SESSION = { ...mocks.ctx.session, sessionId: 'session-2', clientId: 'principal-2', accessToken: 'token-2' };
/** The same user logged in again in another tab: the same `clientId`, a new session. */
const SAME_USER_AGAIN = { ...mocks.ctx.session, sessionId: 'session-2', accessToken: 'token-2' };
/** Another user logged in after that, in another tab. */
const ANOTHER_USER_LATER = { ...mocks.ctx.session, sessionId: 'session-3', clientId: 'principal-2', accessToken: 'token-3' };
/** A user who is neither of the two above. */
const THIRD_USER = { ...mocks.ctx.session, sessionId: 'session-4', clientId: 'principal-3', accessToken: 'token-4' };

interface SharedSessionKey {
    write(session: typeof mocks.ctx.session): void;
    /** How often a page cleared the key. */
    clearCount(): number;
}

/** The origin's `auth.session` key, which every tab reads and writes. */
function storeSessionInSharedKey(initial: typeof mocks.ctx.session): SharedSessionKey {
    let current: typeof mocks.ctx.session | undefined = initial;
    mocks.readSession.mockImplementation(() => current);
    mocks.writeSession.mockImplementation((session) => {
        current = session;
    });
    let clears = 0;
    mocks.clearSession.mockImplementation(() => {
        clears += 1;
        current = undefined;
    });
    return {
        write(session) {
            current = session;
        },
        clearCount: () => clears
    };
}

interface DeferredRevoke {
    /** Settles when the page's revoke request has gone out. */
    readonly started: Promise<void>;
    finish(): void;
}

/** Holds the page's revoke request open, as a slow server would, until `finish`. */
function deferRevoke(): DeferredRevoke {
    const started = createDeferred<void>();
    const result = createDeferred<{ loggedOut: boolean; }>();
    mocks.logoutFromApi.mockImplementation(() => {
        started.resolve();
        return result.promise;
    });
    return { started: started.promise, finish: () => result.resolve({ loggedOut: true }) };
}

interface DeferredPurge {
    /** Settles when the page has asked for the purge that is held open. */
    readonly started: Promise<void>;
    finish(): void;
}

/** Holds the page's first purge open, as slow storage would, until `finish`; its later purges complete at once. */
function deferFirstPurge(): DeferredPurge {
    const started = createDeferred<void>();
    const held = createDeferred<void>();
    let purges = 0;
    mocks.deleteBrowserALRuntimeEntriesForSession.mockImplementation(async () => {
        purges += 1;
        if (purges === 1) {
            started.resolve();
            await held.promise;
        }
        return { dbNames: [], storeName: 'entries', keyPrefixes: [], scanned: 0, deleted: 0 };
    });
    return { started: started.promise, finish: () => held.resolve() };
}

interface ConnectionAuthRefusals {
    /** The server answers 401 to the session of the page's latest connection, as to a heartbeat sent before a disconnect. */
    refuseAsUnauthorized(): Promise<void>;
}

/** Call it before the page connects, and after the test loaded the page's modules: a 401 is told by their error class. */
async function recordConnectionAuthRefusals(): Promise<ConnectionAuthRefusals> {
    const { ApiHttpError } = await import('@shared-web/browser/api/http-error.ts');
    let reportRefusal: ((error: Error) => void | Promise<void>) | undefined;
    const connect = mocks.initialiseMiddleware.getMockImplementation();
    mocks.initialiseMiddleware.mockImplementation(async (session, rtcSignalingTopicId, options) => {
        reportRefusal = options.onAuthInvalid;
        return await connect!(session, rtcSignalingTopicId, options);
    });
    return {
        refuseAsUnauthorized: async () => await reportRefusal?.(new ApiHttpError('POST', '/api/heartbeat', 401, 'Unauthorized'))
    };
}

interface SessionDataStore {
    /** Settles in the turn after the page began closing the store, while that close is still awaited. */
    closing(): Promise<void>;
}

/**
 * A data store the app keeps in its session's scope, which a login or end of that session closes and waits for. Its
 * change channel closes first, in the same turn, so that is where the close is seen to begin.
 */
async function openSessionDataStore(facade: { data: Pick<RallarDataFacade, 'open'>; }): Promise<SessionDataStore> {
    const before = FakeBroadcastChannel.openNames();
    await facade.data.open('draft', { scope: 'session', sync: true, hydrate: 'lazy' });
    const channels = FakeBroadcastChannel.openNames().filter((name) => !before.includes(name));
    return {
        async closing() {
            for (let turn = 0; channels.some((name) => FakeBroadcastChannel.openNames().includes(name)); turn += 1) {
                if (turn === 1_000) {
                    throw new Error('The page did not close the session\'s data store.');
                }
                await Promise.resolve();
            }
        }
    };
}

/**
 * Settles at the facade's first state emit after a purge was asked for. A stop's last act is that emit, after its
 * disconnect and the purge that follows it, so nothing of the facade's stop is still to come.
 */
function waitForStateEmitAfterPurge(facade: { rooms: Pick<BrowserRallarRooms, 'onChange'>; }, steps: readonly string[]): Promise<void> {
    const emitted = createDeferred<void>();
    facade.rooms.onChange(() => {
        if (steps.some((step) => step.startsWith('purge:'))) {
            emitted.resolve();
        }
    }, { emitCurrent: false });
    return emitted.promise;
}

/** A second tab: its own module graph over the same shared key. */
async function loginInAnotherTab(stored: SharedSessionKey, session: typeof mocks.ctx.session): Promise<void> {
    vi.resetModules();
    const tab = await import('@shared-web/browser/rallar.ts');
    mocks.loginToApi.mockResolvedValue(session);
    await tab.createRallarFacade().auth.login({ username: session.clientId, password: 'password' });
    stored.write(session);
}

/** Every auth change the tab hears from now on. */
function recordAuthStates(facade: { auth: Pick<RallarAuthFacade, 'onChange'>; }): RallarAuthState[] {
    const states: RallarAuthState[] = [];
    facade.auth.onChange((state) => {
        states.push(state);
    }, { emitCurrent: false });
    return states;
}

interface FailingHoldReads {
    readonly error: Error;
    /** The errors the page logged. */
    logged(): readonly Error[];
}

/** From now on the runtime takes holds but fails to list them. Call it before the page's modules load. */
function failHoldReads(): FailingHoldReads {
    const error = new Error('lock manager unavailable');
    const locks = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks')!;
    const { request } = globalThis.navigator.locks;
    const failing = { request, query: () => Promise.reject(error) };
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => failing });
    const logged: Error[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...logLine: Error[]) => {
        logged.push(logLine[logLine.length - 1]);
    });
    onTestFinished(() => {
        Object.defineProperty(globalThis.navigator, 'locks', locks);
        consoleError.mockRestore();
    });
    return { error, logged: () => logged };
}

/** Auth changes this tab heard (`told`), in order with the connects and room creates it sent. */
function recordTabEvents(facade: { auth: Pick<RallarAuthFacade, 'onChange'>; }): string[] {
    const events: string[] = [];
    facade.auth.onChange(() => {
        events.push('told');
    }, { emitCurrent: false });
    const connect = mocks.initialiseMiddleware.getMockImplementation();
    mocks.initialiseMiddleware.mockImplementation(async (session, ...rest) => {
        events.push(`connect:${session.sessionId}`);
        return await connect!(session, ...rest);
    });
    mocks.createAndJoinStateGroup.mockImplementation(async (input) => {
        events.push(`create:${input.principalId}/${input.sessionId}`);
        throw new Error('create not mocked');
    });
    return events;
}

/** The events up to `acted` when the tab acted before it was told; empty when it was told first or never acted. */
function toEventsActedBeforeTold(events: readonly string[], acted: string): readonly string[] {
    const actedAt = events.indexOf(acted);
    const toldAt = events.indexOf('told');
    return actedAt !== -1 && (toldAt === -1 || toldAt > actedAt) ? events.slice(0, actedAt + 1) : [];
}

/** What the page did to end a session: `clear` for its stored key, `revoke:<clientId>/<sessionId>` for the server's copy. */
function recordSessionEnds(): string[] {
    const ended: string[] = [];
    mocks.clearSession.mockImplementation(() => {
        ended.push('clear');
        mocks.readSession.mockReturnValue(undefined);
    });
    mocks.logoutFromApi.mockImplementation(async (options) => {
        ended.push(`revoke:${options?.authSession?.clientId}/${options?.authSession?.sessionId}`);
        return { loggedOut: true };
    });
    return ended;
}

/** Logs each disconnect and each purge with the scope it would cover; a given failure rejects every purge. */
function recordDisconnectAndPurgeSteps(purgeFailure?: Error): string[] {
    const steps: string[] = [];
    mocks.webSocketQueueBox.close.mockImplementation(() => {
        steps.push('disconnect');
        return Promise.resolve();
    });
    mocks.deleteBrowserALRuntimeEntriesForSession.mockImplementation(async (sessionId, options) => {
        steps.push(`purge:${sessionId} in ${options.currentScope.applicationId}:${options.currentScope.workspaceId}`);
        if (purgeFailure) {
            throw purgeFailure;
        }
        return { dbNames: [], storeName: 'entries', keyPrefixes: [], scanned: 0, deleted: 0 };
    });
    return steps;
}
