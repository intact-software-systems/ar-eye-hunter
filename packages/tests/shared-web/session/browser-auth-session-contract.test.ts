import {
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';

import {
    createAuthSessionApiHttpError,
    createAuthSessionGroupSnapshot,
    installGroupSnapshotRepositoryMocks
} from '../auth-session-contract-fixtures.ts';
import type * as ContractModules from '../auth-session-contract-modules.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from './browser-auth-session-contract-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const mocks = readAuthSessionContractMocks();

installFakeBroadcastChannelPerTest();

describe('Rallar auth login, expiry, and registration contract', () => {
    beforeEach(resetAuthSessionContractMocks);

    it('passes signal and timeout options into auth login', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const signal = new AbortController().signal;
        let loginRequest: Parameters<ContractModules.AuthApi['loginToApi']>[0] | undefined;
        let loginOptions: Parameters<ContractModules.AuthApi['loginToApi']>[1] | undefined;
        mocks.loginToApi.mockImplementationOnce(async (request, options) => {
            loginRequest = request;
            loginOptions = options;
            return mocks.ctx.session;
        });

        await createRallarFacade().auth.login(
            {
                username: 'principal-1',
                password: 'password-1'
            },
            {
                signal,
                timeoutMs: 123
            }
        );

        expect(loginRequest).toEqual({
            username: 'principal-1',
            password: 'password-1'
        });
        expect(loginOptions?.signal).toBeInstanceOf(AbortSignal);
    });

    it('reuses one request ID when login retries after a lost response', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const requestIds: Array<string | undefined> = [];
        mocks.loginToApi.mockImplementation(async (_request, options) => {
            requestIds.push(options?.requestId);
            if (requestIds.length === 1) {
                throw createAuthSessionApiHttpError(503, 'response lost');
            }
            return mocks.ctx.session;
        });

        await createRallarFacade().auth.login(
            { username: 'principal-1', password: 'password-1' },
            { maxAttempts: 2 }
        );

        expect(requestIds).toHaveLength(2);
        expect(requestIds[0]).toBeTruthy();
        expect(new Set(requestIds).size).toBe(1);
    });

    it('exposes a room-scoped guest admission to auth observers during a room handoff', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const room = { applicationId: 'event', workspaceId: 'park', groupId: 'court' };
        const access = { clientId: 'alice', sessionId: 'court-seat', accessToken: 'court-proof', issuedAtEpochMs: 1, expiresAtEpochMs: 14_400_001 };
        const observations: RallarAuthState[] = [];
        const stop = facade.auth.onChange((state) => {
            observations.push(state);
        }, { emitCurrent: false });
        try {
            await facade.auth.activateGuest({ room, access, username: 'Alice' });
            expect(observations.at(-1)).toMatchObject({
                authenticated: true,
                session: { guestRoom: room, clientId: 'alice', sessionId: 'court-seat', username: 'Alice' }
            });
        }
        finally {
            stop();
        }
    });

    it('emits the current auth state to auth change subscribers', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const authStates: RallarAuthState[] = [];

        const unsubscribe = createRallarFacade().auth.onChange((authState) => {
            authStates.push(authState);
        });

        expect(authStates).toEqual([
            {
                authenticated: true,
                reason: 'current',
                session: mocks.ctx.session
            }
        ]);

        unsubscribe();
    });

    it('locally logs out and tears down active transports when the session expires', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const expiringSession = {
            ...mocks.ctx.session,
            expiresAtEpochMs: 1_500
        };
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: mocks.ctx.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        // The store does not judge expiry: the session stays stored until this tab's own expiry clears it. A key emptied
        // under the tab would be another tab's doing, which stops the tab as replaced instead (D1135).
        let storedSession: typeof expiringSession | undefined = expiringSession;
        mocks.readSession.mockImplementation(() => storedSession);
        const transportState = {
            heartbeatStopped: false,
            rtcReceiverDisposed: false,
            remoteLogoutRequested: false,
            sessionCleared: false
        };
        let webSocketClose: { readonly code: number; readonly reason: string; } | undefined;
        mocks.heartbeat.stop.mockImplementation(() => {
            transportState.heartbeatStopped = true;
        });
        mocks.rtcRxStreamer.dispose.mockImplementation(() => {
            transportState.rtcReceiverDisposed = true;
            return Promise.resolve();
        });
        mocks.logoutFromApi.mockImplementation(async () => {
            transportState.remoteLogoutRequested = true;
            return { loggedOut: true };
        });
        mocks.clearSession.mockImplementation(() => {
            transportState.sessionCleared = true;
            storedSession = undefined;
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
        const authStates: RallarAuthState[] = [];
        facade.auth.onChange((authState) => {
            authStates.push(authState);
        }, { emitCurrent: false });

        await facade.connect();
        await vi.advanceTimersByTimeAsync(500);
        await Promise.resolve();
        await Promise.resolve();

        expect({ ...transportState, webSocketClose }).toEqual({
            heartbeatStopped: true,
            rtcReceiverDisposed: true,
            remoteLogoutRequested: false,
            sessionCleared: true,
            webSocketClose: { code: 1000, reason: 'rallar-disconnect' }
        });
        expect(authStates).toEqual([
            {
                authenticated: false,
                reason: 'expired',
                session: undefined
            }
        ]);
        expect(facade.isConnected()).toBe(false);
    });

    it('contains an expiry failure instead of raising an unhandled rejection', async () => {
        // The expiry timer fires with nothing to catch its rejection. An
        // escaping rejection fails this file, which is the assertion that matters.
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const reported: string[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation((message) => {
            reported.push(String(message));
        });
        const expiringSession = {
            ...mocks.ctx.session,
            expiresAtEpochMs: 1_500
        };
        mocks.readSession.mockReturnValue(expiringSession);
        mocks.clearSession.mockImplementation(() => {
            throw new Error('storage unavailable');
        });
        const facade = createRallarFacade();

        await facade.connect();
        await vi.advanceTimersByTimeAsync(500);
        await Promise.resolve();

        expect(reported).toContain('Failed to expire the Rallar auth session');
        consoleError.mockRestore();
    });

    it('keeps a session the server still honours when the browser clock runs ahead of it', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        vi.useFakeTimers();
        vi.setSystemTime(100_000);
        const session = {
            ...mocks.ctx.session,
            expiresAtEpochMs: 1_500
        };
        let currentSession: typeof session | undefined = session;
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: mocks.ctx.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(() => Date.now() - 99_000),
            checkpoints: []
        });
        mocks.readSession.mockImplementation(() => currentSession);
        mocks.clearSession.mockImplementation(() => {
            currentSession = undefined;
        });
        const facade = createRallarFacade();
        const authStates: RallarAuthState[] = [];
        // A stored session is restored before any connection has calibrated the server clock.
        facade.auth.onChange((authState) => {
            authStates.push(authState);
        }, { emitCurrent: true });
        await vi.advanceTimersByTimeAsync(0);

        await facade.connect();
        await vi.advanceTimersByTimeAsync(499);
        const beforeServerExpiry = { authStates: [...authStates], connected: facade.isConnected() };
        await vi.advanceTimersByTimeAsync(1);
        await Promise.resolve();
        await Promise.resolve();

        expect(beforeServerExpiry).toEqual({
            authStates: [{ authenticated: true, reason: 'current', session }],
            connected: true
        });
        expect(authStates.at(-1)).toEqual({ authenticated: false, reason: 'expired', session: undefined });
        expect(facade.isConnected()).toBe(false);
    });

    it('expires a session the server has ended when the browser clock runs behind it', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const session = {
            ...mocks.ctx.session,
            expiresAtEpochMs: 5_000
        };
        let currentSession: typeof session | undefined = session;
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: mocks.ctx.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(() => Date.now() + 9_000),
            checkpoints: []
        });
        mocks.readSession.mockImplementation(() => currentSession);
        mocks.clearSession.mockImplementation(() => {
            currentSession = undefined;
        });
        const facade = createRallarFacade();
        const authStates: RallarAuthState[] = [];
        facade.auth.onChange((authState) => {
            authStates.push(authState);
        }, { emitCurrent: false });

        await facade.connect();
        await vi.advanceTimersByTimeAsync(0);
        await Promise.resolve();
        await Promise.resolve();

        expect({ authStates, currentSession, connected: facade.isConnected() }).toEqual({
            authStates: [{ authenticated: false, reason: 'expired', session: undefined }],
            currentSession: undefined,
            connected: false
        });
    });

    it('does not expire a replacement session when an old expiry timer fires', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const oldSession = {
            ...mocks.ctx.session,
            expiresAtEpochMs: 1_500
        };
        const nextSession = {
            ...mocks.ctx.session,
            sessionId: 'session-2',
            accessToken: 'token-2',
            expiresAtEpochMs: 10_000
        };
        let currentSession: typeof oldSession | undefined = oldSession;
        let transportClosed = false;
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: mocks.ctx.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        mocks.readSession.mockImplementation(() => currentSession);
        mocks.clearSession.mockImplementation(() => {
            currentSession = undefined;
        });
        mocks.webSocketQueueBox.close.mockImplementation(() => {
            transportClosed = true;
            return Promise.resolve();
        });
        const facade = createRallarFacade();

        await facade.connect();
        currentSession = nextSession;
        await vi.advanceTimersByTimeAsync(500);

        expect(currentSession).toBe(nextSession);
        expect(transportClosed).toBe(false);
        expect(facade.isConnected()).toBe(true);
    });

    it('locally logs out on API 401 without calling the logout endpoint', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        let remoteLogoutRequested = false;
        const authStates: RallarAuthState[] = [];
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        mocks.logoutFromApi.mockImplementation(async () => {
            remoteLogoutRequested = true;
            return { loggedOut: true };
        });
        facade.auth.onChange((authState) => {
            authStates.push(authState);
        }, { emitCurrent: false });
        await facade.connect();
        mocks.refreshStateSnapshots.mockRejectedValue(
            createAuthSessionApiHttpError(401, 'Unauthorized')
        );

        await expect(facade.rooms.refresh()).rejects.toThrow('Unauthorized');

        expect(mocks.webSocketQueueBox.close).toHaveBeenCalledWith(
            1000,
            'rallar-disconnect'
        );
        expect(remoteLogoutRequested).toBe(false);
        expect(storedSession).toBeUndefined();
        expect(authStates).toEqual([
            {
                authenticated: false,
                reason: 'unauthorized',
                session: undefined
            }
        ]);
    });

    it('emits unauthorized auth state once when nested room operations see the same 401', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        const authStates: RallarAuthState[] = [];
        const oldRoom = createAuthSessionGroupSnapshot('old-room', ['session-1']);
        const newRoom = createAuthSessionGroupSnapshot('new-room', ['session-1']);
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });

        facade.setDefaults({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        });
        mocks.joinStateGroup.mockImplementationOnce(async (input) => ({
            ...oldRoom,
            activeSessions: oldRoom.activeSessions.map((presence) => ({
                ...presence,
                principalId: input.principalId,
                generationId: input.generationId,
                connectionGenerationId: input.connectionGenerationId,
                expiresAtEpochMs: Date.now() + 120_000
            }))
        }));
        await facade.rooms.join('old-room');
        installGroupSnapshotRepositoryMocks(mocks, [oldRoom]);

        facade.auth.onChange((authState) => {
            authStates.push(authState);
        }, { emitCurrent: false });
        mocks.joinStateGroup.mockImplementationOnce(async (input) => ({
            ...newRoom,
            activeSessions: newRoom.activeSessions.map((presence) => ({
                ...presence,
                principalId: input.principalId,
                generationId: input.generationId,
                connectionGenerationId: input.connectionGenerationId,
                expiresAtEpochMs: Date.now() + 120_000
            }))
        }));
        mocks.leaveStateGroup.mockRejectedValueOnce(
            createAuthSessionApiHttpError(401, 'Unauthorized')
        );

        await expect(facade.rooms.join('new-room')).rejects.toThrow('Unauthorized');

        expect(authStates).toEqual([
            {
                authenticated: false,
                reason: 'unauthorized',
                session: undefined
            }
        ]);
        expect(storedSession).toBeUndefined();
    });

    it('does not locally log out on API 403 authorization errors', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        let storedSession: typeof mocks.ctx.session | undefined = mocks.ctx.session;
        const authStates: RallarAuthState[] = [];
        mocks.readSession.mockImplementation(() => storedSession);
        mocks.clearSession.mockImplementation(() => {
            storedSession = undefined;
        });
        await facade.connect();
        facade.auth.onChange((authState) => {
            authStates.push(authState);
        });
        mocks.refreshStateSnapshots.mockRejectedValue(
            createAuthSessionApiHttpError(403, 'Forbidden')
        );

        await expect(facade.rooms.refresh()).rejects.toThrow('Forbidden');

        expect(storedSession).toBe(mocks.ctx.session);
        expect(authStates.at(-1)).toEqual({
            authenticated: true,
            reason: 'current',
            session: mocks.ctx.session
        });
        expect(facade.isConnected()).toBe(true);
    });

    it('passes an explicit admin session into auth registration', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const signal = new AbortController().signal;
        const adminSession = {
            ...mocks.ctx.session,
            clientId: 'admin',
            accessToken: 'admin-token',
            username: 'admin'
        };
        let registerRequest: Parameters<ContractModules.AuthApi['registerWithApi']>[0] | undefined;
        let registerOptions: Parameters<ContractModules.AuthApi['registerWithApi']>[1] | undefined;
        mocks.registerWithApi.mockImplementationOnce(async (request, options) => {
            registerRequest = request;
            registerOptions = options;
            return {
                clientId: 'client-new',
                username: 'new-user',
                displayName: null,
                registeredAtEpochMs: 1_000
            };
        });

        await createRallarFacade().auth.register(
            {
                username: 'new-user',
                password: 'password-1',
                displayName: 'New User'
            },
            {
                adminSession,
                signal,
                timeoutMs: 123
            }
        );

        expect(registerRequest).toEqual({
            username: 'new-user',
            password: 'password-1',
            displayName: 'New User'
        });
        expect(registerOptions?.signal).toBeInstanceOf(AbortSignal);
        expect(registerOptions?.authSession).toBe(adminSession);
    });

    it('reuses one request ID when registration retries after a lost response', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const requestIds: Array<string | undefined> = [];
        mocks.registerWithApi.mockImplementation(async (_request, options) => {
            requestIds.push(options?.requestId);
            if (requestIds.length === 1) {
                throw createAuthSessionApiHttpError(503, 'response lost');
            }
            return {
                clientId: 'client-new',
                username: 'new-user',
                displayName: null,
                registeredAtEpochMs: 1_000
            };
        });

        await createRallarFacade().auth.register(
            { username: 'new-user', password: 'password-1' },
            { maxAttempts: 2 }
        );

        expect(requestIds).toHaveLength(2);
        expect(requestIds[0]).toBeTruthy();
        expect(new Set(requestIds).size).toBe(1);
    });

    it('can register and then log in with the new user', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const registrationRequests: Array<Parameters<ContractModules.AuthApi['registerWithApi']>[0]> = [];
        const loginRequests: Array<Parameters<ContractModules.AuthApi['loginToApi']>[0]> = [];
        const writtenSessions: Array<Parameters<ContractModules.Auth['writeSession']>[0]> = [];
        mocks.registerWithApi.mockImplementation(async (request) => {
            registrationRequests.push(request);
            return {
                clientId: 'client-new',
                username: 'new-user',
                displayName: null,
                registeredAtEpochMs: 1_000
            };
        });
        mocks.loginToApi.mockImplementation(async (request) => {
            loginRequests.push(request);
            return mocks.ctx.session;
        });
        mocks.writeSession.mockImplementation((session) => {
            writtenSessions.push(session);
        });

        await createRallarFacade().auth.registerAndLogin({
            username: 'new-user',
            password: 'password-1'
        });

        expect(registrationRequests).toEqual([
            { username: 'new-user', password: 'password-1' }
        ]);
        expect(loginRequests).toEqual([
            {
                username: 'new-user',
                password: 'password-1'
            }
        ]);
        expect(writtenSessions).toEqual([mocks.ctx.session]);
    });
});
