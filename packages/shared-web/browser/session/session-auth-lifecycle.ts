import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import * as authApi from '@shared-web/browser/auth/session-http-api.ts';
import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import type {
    RallarAuthRuntimePort,
    RallarConnectionRuntimePort
} from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { toBrowserRtcCaptureIntent } from '@shared-web/browser/connection/browser-rtc-capture-intent.ts';
import type {
    BrowserTransportRuntime,
    BrowserTransportRuntimePort
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import {
    toRallarDiagnosticsPorts,
    type RallarDiagnosticsPorts
} from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { ApiMiddleware, RallarScopedOperationOptions } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    toRallarCommandOptions,
    toRallarOperationOptions,
    type RallarOperationOptions
} from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarOnChangeOptions, RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type {
    RallarAuthChangeListener,
    RallarAuthChangeReason,
    RallarAuthState
} from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import {
    clearSession,
    readSession,
    writeSession
} from '@shared/api/auth.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command } from '@shared/cache/Command.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import { scheduleAtDeadline } from '@shared/resilience/timing/schedule-at-deadline.ts';
import { resolveRtcCaptureConfiguration } from '@shared/webrtc/rtc-capture-configuration.ts';

import type { BrowserTabSession } from './browser-tab-session.ts';
import { deleteEndedSessionALRuntimeEntries } from './delete-ended-session-al-runtime-entries.ts';
import { GuestSeatObserver, readGuestRoom } from './guest-seat-observer.ts';
import type { RallarSessionConnectionInput, RallarSessionConnectionLifecycle } from './session-connection-lifecycle.ts';

export interface RallarAuthSessionEndOptions {
    readonly revoke: boolean;
    readonly operationOptions?: RallarOperationOptions;
    readonly session?: AuthSession;
}

export interface RallarSessionAuthLifecycle {
    connect(options?: RallarScopedOperationOptions): Promise<ApiMiddleware>;
    connectWithRtcCapture(options?: RallarScopedOperationOptions): Promise<BrowserTransportRuntime.Connection>;
    acquireConnection(options?: RallarScopedOperationOptions): Promise<ApiMiddleware>;
    disconnect(): Promise<void>;
    requireSession(): AuthSession;
    /** The session the tab runs as, read at send time: undefined once another tab stored another session (D1135). */
    readSession(): AuthSession | undefined;
    activateLoginSession(session: AuthSession): Promise<void>;
    restoreSession(): AuthSession | undefined;
    endAuthSession(
        reason: Exclude<RallarAuthChangeReason, 'current' | 'login'>,
        options: RallarAuthSessionEndOptions
    ): Promise<void>;
    endUnauthorizedSession(error: Error, session: AuthSession | undefined): Promise<void>;
    runAuthAwareOperation<T>(operation: () => T | Promise<T>): Promise<T>;
    waitForAuthEnd(): Promise<void>;
    onAuthChange(
        listener: RallarAuthChangeListener,
        options?: RallarOnChangeOptions
    ): RallarUnsubscribe;
}

export namespace BrowserSessionAuthLifecycle {
    export interface Input {
        readonly sessionDeliveries: BrowserSessionDeliveries;
        readonly newRequestId: () => string;
        readonly connectionRuntime: RallarConnectionRuntimePort;
        readonly transportRuntime: BrowserTransportRuntimePort;
        readonly authRuntime: RallarAuthRuntimePort;
        readonly connectionLifecycle: RallarSessionConnectionLifecycle;
        readonly emitState: () => void;
        readonly closeDataScopes: (session: AuthSession) => Promise<void>;
        /** The page's pin of the session its tab runs as, which every facade of the page reads through. */
        readonly tabSession: BrowserTabSession;
    }
}

export class BrowserSessionAuthLifecycle implements RallarSessionAuthLifecycle {
    private readonly authNotifications = new SynchronousNotifications<RallarAuthState>((error) =>
        console.error('Error notifying Rallar state listener', error)
    );
    private readonly input: BrowserSessionAuthLifecycle.Input;
    private readonly timers: Timers;
    private loginGeneration = 0;
    private guestSeat?: GuestSeatObserver;

    public constructor(input: BrowserSessionAuthLifecycle.Input) {
        this.input = input;
        this.timers = createDefaultTimers();
        input.tabSession.onReplaced((session) => this.stopAsReplaced(session));
    }

    public async connect(
        scopedOptions: RallarScopedOperationOptions = {}
    ): Promise<ApiMiddleware> {
        return (await this.connectWithRtcCapture(scopedOptions)).middleware;
    }

    public connectWithRtcCapture(
        scopedOptions: RallarScopedOperationOptions = {}
    ): Promise<BrowserTransportRuntime.Connection> {
        return this.connectWithIntent(scopedOptions, 'explicit', 'application');
    }

    /** Omitted capture intent preserves the owned graph's active or pending selection. */
    public async acquireConnection(
        scopedOptions: RallarScopedOperationOptions = {}
    ): Promise<ApiMiddleware> {
        const intent = toBrowserRtcCaptureIntent(scopedOptions);
        return (await this.connectWithIntent(
            { ...scopedOptions, ...intent.options },
            intent.connectionIntent,
            'operation'
        )).middleware;
    }

    private async connectWithIntent(
        scopedOptions: RallarScopedOperationOptions,
        intent: 'explicit' | 'acquire',
        requestedBy: RallarSessionConnectionInput['requestedBy']
    ): Promise<BrowserTransportRuntime.Connection> {
        const capturedOptions = { ...scopedOptions, ...toRallarOperationOptions(scopedOptions) };
        await this.waitForAuthEnd();
        const operationOptions = this.input.connectionRuntime.resolveOperationOptions(capturedOptions);
        const scope = this.input.connectionRuntime.resolveOperationScope(operationOptions.scope);
        const session = this.readSession();
        await this.reconcileActiveMiddleware(session);
        if (!session) {
            throw new Error('Cannot init middleware: no auth session.');
        }
        this.input.sessionDeliveries.beginSession(session);
        this.scheduleAuthExpiry(session);

        const diagnosticsPorts = this.readDiagnosticsPorts();
        const ownedCapture = intent === 'acquire'
            ? this.input.connectionLifecycle.readRtcCaptureConfiguration()
            : undefined;
        const rtcCaptureConfiguration = ownedCapture ?? resolveRtcCaptureConfiguration({
            run: operationOptions.rtcCaptureContext?.run,
            step: operationOptions.rtcCaptureMode,
            recipe: operationOptions.rtcCaptureContext?.recipe,
            host: this.input.connectionRuntime.readDefaults()?.rtc?.captureMode,
            sinkAvailable: diagnosticsPorts.signalingDiagnostics !== undefined
        });
        const connected = await this.input.connectionLifecycle.connect({
            rtcCaptureConfiguration,
            requestedBy,
            session,
            scope,
            operationOptions,
            diagnosticsPorts,
            hasAuthEndInProgress: () => this.input.authRuntime.readAuthEndPromise() !== undefined,
            isSessionCurrent: () => {
                const currentSession = this.readSession();
                return currentSession !== undefined && toAuthSessionKey(currentSession) === toAuthSessionKey(session);
            },
            onAuthInvalid: async (error) => await this.endUnauthorizedSession(error, session)
        }).catch(async (error) => {
            await this.endRefusedGuestSeat(error, session, operationOptions.signal);
            throw error;
        });
        const now = this.readServerExpiryEpochMs();
        if (session.guestRoom && now !== undefined && session.expiresAtEpochMs <= now) {
            await this.expireAuthSessionIfCurrent(session);
            if (this.input.connectionRuntime.readMiddleware() !== connected.middleware) {
                throw new Error('The room guest session ended before connection completed.');
            }
        }
        this.scheduleAuthExpiry(connected.middleware.session);
        return connected;
    }

    public disconnect(): Promise<void> {
        return this.disconnectAs(this.input.tabSession.readPinned());
    }

    /**
     * A connection still running as an earlier session than `session`, which the tab followed away from (D1135), also
     * ends that session's deliveries, and its rows are purged unless another tab holds it. Any other disconnect is the
     * connection lifecycle's own promise, which concurrent callers share.
     */
    private disconnectAs(session: AuthSession | undefined): Promise<void> {
        this.guestSeat?.stop();
        this.guestSeat = undefined;
        const followedFrom = this.readFollowedFromSession(session);
        if (!followedFrom || !session) {
            return this.input.connectionLifecycle.disconnect();
        }
        this.input.sessionDeliveries.endSession(followedFrom);
        return this.input.connectionLifecycle.disconnect()
            .then(() => this.deleteReplacedSessionALRuntimeEntries(followedFrom, session));
    }

    /** The session the connection still runs as, when it is not `session`. */
    private readFollowedFromSession(session: AuthSession | undefined): AuthSession | undefined {
        const connected = this.input.connectionRuntime.readMiddleware()?.session;
        return connected && session && toAuthSessionKey(connected) !== toAuthSessionKey(session)
            ? connected
            : undefined;
    }

    public requireSession(): AuthSession {
        const session = this.readSession();
        if (!session) {
            throw new Error('Rallar requires an auth session.');
        }
        return session;
    }

    public readSession(): AuthSession | undefined {
        return this.input.tabSession.read();
    }

    public async activateLoginSession(session: AuthSession): Promise<void> {
        if (
            this.input.connectionRuntime.readMiddleware() ||
            this.input.transportRuntime.isReady() ||
            this.input.transportRuntime.isInitializing()
        ) {
            await this.disconnect();
        }
        const previousSessions = this.readLoginReplacedSessions();
        for (const previousSession of previousSessions) {
            this.input.sessionDeliveries.endSession(previousSession);
            await this.input.closeDataScopes(previousSession);
        }
        this.input.sessionDeliveries.beginSession(session);
        writeSession(session, session.guestRoom ? 'memory' : undefined);
        this.input.tabSession.pin(session);
        // The login takes effect in this one turn, its notice included: an end of an earlier session that is still under
        // way tells the app nothing from here on, and a stop, an end or a later login is told after it.
        this.loginGeneration += 1;
        this.input.authRuntime.endedAuthSessionKeys().delete(toAuthSessionKey(session));
        this.scheduleAuthExpiry(session);
        this.emitAuthState('login', session);
        // The pin let go of this tab's hold, so the purge asks about the other tabs only. A failed purge or hold read
        // never fails the login; a failed close of the previous session's data scopes, above, does.
        for (const previousSession of previousSessions) {
            await this.deleteReplacedSessionALRuntimeEntries(previousSession, session);
        }
    }

    /** A restore adopts the stored session only while the tab runs as none; a stopped tab stays stopped (D1135). */
    public restoreSession(): AuthSession | undefined {
        const session = this.readSession();
        this.scheduleAuthExpiry(session);
        return session;
    }

    public async endAuthSession(
        reason: Exclude<RallarAuthChangeReason, 'current' | 'login'>,
        options: RallarAuthSessionEndOptions
    ): Promise<void> {
        const session = this.readSessionForEnd(options.session);
        if (this.input.tabSession.isReplaced()) {
            // The stop ended this tab's session locally; the stored session is another tab's, so nothing is sent.
            return;
        }
        const sessionKey = session ? toAuthSessionKey(session) : undefined;
        const currentSession = readSession();
        if (session && currentSession && sessionKey !== toAuthSessionKey(currentSession)) {
            this.input.sessionDeliveries.endSession(session);
            return;
        }
        const currentEnd = this.input.authRuntime.readAuthEndPromise();
        if (currentEnd) {
            if (sessionKey && !this.input.authRuntime.endedAuthSessionKeys().has(sessionKey)) {
                // The previous session's caller owns its failure; this session still needs cleanup.
                await captureError(() => currentEnd);
                return await this.endAuthSession(reason, { ...options, session });
            }
            return await currentEnd;
        }
        if (sessionKey && this.input.authRuntime.endedAuthSessionKeys().has(sessionKey)) {
            return;
        }
        if (sessionKey) {
            this.input.authRuntime.endedAuthSessionKeys().add(sessionKey);
        }

        const authEnd = this.terminateAuthSession(reason, { ...options, session })
            .finally(() => this.input.authRuntime.setAuthEndPromise(undefined));
        this.input.authRuntime.setAuthEndPromise(authEnd);
        return await authEnd;
    }

    public async endUnauthorizedSession(error: Error, session: AuthSession | undefined): Promise<void> {
        if (session && hasApiErrorStatus(error, 401)) {
            await this.endAuthSession('unauthorized', { revoke: false, session });
        }
    }

    public async runAuthAwareOperation<T>(
        operation: () => T | Promise<T>
    ): Promise<T> {
        const session = this.readSession();
        try {
            return await operation();
        }
        catch (error) {
            const operationError = error instanceof Error
                ? error
                : new Error('Rallar session operation failed.');
            await this.endUnauthorizedSession(operationError, session);
            throw operationError;
        }
    }

    public async waitForAuthEnd(): Promise<void> {
        const authEnd = this.input.authRuntime.readAuthEndPromise();
        if (authEnd) {
            await authEnd;
        }
    }

    public onAuthChange(
        listener: RallarAuthChangeListener,
        options: RallarOnChangeOptions = {}
    ): RallarUnsubscribe {
        if (options.emitCurrent ?? true) {
            const session = this.readSession();
            this.scheduleAuthExpiry(session);
            return this.authNotifications.subscribeAndNotify(listener, toAuthState('current', session)).unsubscribe;
        }
        return this.authNotifications.subscribe(listener).unsubscribe;
    }

    private async reconcileActiveMiddleware(session: AuthSession | undefined): Promise<void> {
        const activeMiddleware = this.input.connectionRuntime.readMiddleware();
        if (activeMiddleware && !session) {
            await this.endAuthSession('expired', {
                revoke: false,
                session: activeMiddleware.session
            });
        }
        else if (this.readFollowedFromSession(session)) {
            await this.disconnectAs(session);
        }
    }

    /** Without a calibrated connection clock the server judges the session on its next request. */
    private scheduleAuthExpiry(session: AuthSession | undefined): void {
        this.input.authRuntime.clearAuthExpiryTimer();
        this.followGuestSeat(session);
        const serverNowEpochMs = this.readServerExpiryEpochMs();
        if (!session || serverNowEpochMs === undefined) {
            return;
        }
        this.input.authRuntime.setAuthExpiryTimer(
            scheduleAtDeadline(
                this.timers,
                this.timers.nowMs() + (this.guestSeat?.deadline ?? session.expiresAtEpochMs) - serverNowEpochMs,
                () =>
                    void this.expireAuthSessionIfCurrent(session).catch((error) =>
                        console.error('Failed to expire the Rallar auth session', error)
                    )
            )
        );
    }

    private async expireAuthSessionIfCurrent(expectedSession: AuthSession): Promise<void> {
        const currentSession = this.readSession();
        if (currentSession && toAuthSessionKey(currentSession) !== toAuthSessionKey(expectedSession)) {
            this.scheduleAuthExpiry(currentSession);
            return;
        }
        const serverNowEpochMs = this.readServerExpiryEpochMs();
        if (currentSession && (serverNowEpochMs === undefined || currentSession.expiresAtEpochMs > serverNowEpochMs)) {
            this.scheduleAuthExpiry(currentSession);
            return;
        }
        if (currentSession?.guestRoom && serverNowEpochMs !== undefined) {
            const seat = this.followGuestSeat(currentSession);
            if (!seat || !await this.readSeatFinished(seat, serverNowEpochMs)) {
                return;
            }
        }
        await this.endAuthSession('expired', {
            revoke: false,
            session: currentSession ?? expectedSession
        });
    }

    /** The seat of the guest on the current connection; the seat of any other session or connection is let go. */
    private followGuestSeat(session: AuthSession | undefined): GuestSeatObserver | undefined {
        const connection = this.input.transportRuntime.readConnection();
        if (!session || !this.guestSeat?.follows(session, connection)) {
            this.guestSeat?.stop();
            this.guestSeat = undefined;
        }
        if (session?.guestRoom && connection) {
            this.guestSeat ??= new GuestSeatObserver({
                session,
                room: session.guestRoom,
                connection,
                changed: () => this.scheduleAuthExpiry(this.readSession()),
                ended: () =>
                    void this.endGuestSeat(session).catch((error) =>
                        console.error('Failed to end the Rallar guest session', error)
                    )
            });
        }
        return this.guestSeat;
    }

    /** Whether the seat is over at the session's own expiry, once the room has said how long a round may still run. */
    private async readSeatFinished(seat: GuestSeatObserver, nowEpochMs: number): Promise<boolean> {
        const isCurrent = () => {
            const session = this.readSession();
            return session !== undefined && this.guestSeat === seat &&
                seat.follows(session, this.input.transportRuntime.readConnection());
        };
        try {
            await seat.verifyFinish(nowEpochMs);
        }
        catch (error) {
            // A transport failure cannot revoke the credential. Reconnect must verify again.
            if (isCurrent()) {
                await this.disconnect();
            }
            throw error;
        }
        if (!isCurrent()) {
            return false;
        }
        const now = this.readServerExpiryEpochMs();
        if (now === undefined || seat.deadline > now) {
            this.scheduleAuthExpiry(this.readSession());
            return false;
        }
        return true;
    }

    /** A refused connect has no socket to follow, so the room is asked once whether the seat is why. */
    private async endRefusedGuestSeat(
        error: Error,
        session: AuthSession,
        signal = new AbortController().signal
    ): Promise<void> {
        if (!session.guestRoom || !hasApiErrorStatus(error, 403)) {
            return;
        }
        const read = await readGuestRoom({ session, room: session.guestRoom, floor: undefined, signal })
            .catch(() => undefined);
        if (read?.left !== undefined) {
            await this.endGuestSeat(session);
        }
    }

    /** The guest of an event court stays signed in, since the way back to the lobby starts from that session. */
    private async endGuestSeat(session: AuthSession): Promise<void> {
        const current = this.readSession();
        if (!current || toAuthSessionKey(current) !== toAuthSessionKey(session)) {
            return;
        }
        await (session.eventLobby
            ? this.disconnect()
            : this.endAuthSession('expired', { revoke: false, session }));
    }

    private readServerExpiryEpochMs(): number | undefined {
        return this.input.connectionRuntime.readMiddleware()?.serverTime.readWindow().right?.latestEpochMs;
    }

    private async terminateAuthSession(
        reason: Exclude<RallarAuthChangeReason, 'current' | 'login'>,
        options: RallarAuthSessionEndOptions
    ): Promise<void> {
        const session = options.session;
        const loginGeneration = this.loginGeneration;
        this.input.authRuntime.clearAuthExpiryTimer();
        if (session) {
            this.input.sessionDeliveries.endSession(session);
        }
        clearSession();
        if (session) {
            await this.input.tabSession.end(session);
        }
        const disconnectError = await captureError(() => this.disconnectAs(session));
        const revokeError = options.revoke && session
            ? await captureError(() => revokeAuthSession(session, this.input.newRequestId(), options.operationOptions))
            : undefined;
        const dataCleanupError = session
            ? await this.cleanupEndedSession(session)
            : undefined;
        // A failed state emit must not hide sign-out.
        const stateEmitError = captureSyncError(() => this.input.emitState());
        const authReadError = this.publishAuthSessionEnd(reason, loginGeneration);

        const failure = disconnectError ?? revokeError ?? dataCleanupError ?? stateEmitError ?? authReadError;
        if (failure) {
            throw failure;
        }
    }

    /**
     * The tab's own end is its app's to hear, whatever another tab stored meanwhile (D1135). Only this tab's own login
     * during the teardown replaces the notice, with its own. A store that cannot be read is still reported.
     */
    private publishAuthSessionEnd(
        reason: Exclude<RallarAuthChangeReason, 'current' | 'login'>,
        loginGeneration: number
    ): Error | undefined {
        if (loginGeneration !== this.loginGeneration) {
            return undefined;
        }
        this.emitAuthState(reason, undefined);
        return captureSyncError(() => void readSession());
    }

    /** Resolved where it is used, so a session that ends without a connect() still reports a reset. */
    private readDiagnosticsPorts(): RallarDiagnosticsPorts {
        return toRallarDiagnosticsPorts(this.input.connectionRuntime.readDefaults()?.diagnosticsPorts);
    }

    private async cleanupEndedSession(session: AuthSession): Promise<Error | undefined> {
        const dataCleanupError = await captureError(() => this.input.closeDataScopes(session));
        await this.deleteSessionALRuntimeEntries(session.sessionId);
        return dataCleanupError;
    }

    /** Rows are keyed by the session id alone, so a login that keeps the session id keeps its rows. */
    private async deleteReplacedSessionALRuntimeEntries(
        replaced: AuthSession,
        replacement: AuthSession
    ): Promise<void> {
        if (replaced.sessionId !== replacement.sessionId) {
            await this.deleteSessionALRuntimeEntries(replaced.sessionId);
        }
    }

    /**
     * The purge's stores are the page's: what they state reaches its reload state as a connect's does. A session
     * another tab still holds keeps its rows, since that tab may still send them (D1135); this tab's hold has ended.
     */
    private async deleteSessionALRuntimeEntries(sessionId: string): Promise<void> {
        if (await this.readHeldForPurge(sessionId)) {
            return;
        }
        await deleteEndedSessionALRuntimeEntries(sessionId, {
            currentScope: this.resolveStorageScope(),
            diagnosticsPorts: this.input.transportRuntime.toPageDiagnosticsPorts(this.readDiagnosticsPorts())
        });
    }

    /**
     * A hold that cannot be read reads as held, so the rows stay: like a failed purge, a failed hold read never keeps a
     * login or an end from completing.
     */
    private async readHeldForPurge(sessionId: string): Promise<boolean> {
        try {
            return await this.input.tabSession.readHeld(sessionId);
        }
        catch (error) {
            console.error(
                'Failed to read whether a tab holds the ended session; its browser AL runtime rows are kept:',
                error
            );
            return true;
        }
    }

    private resolveStorageScope(): StateScope {
        return this.input.connectionRuntime.resolveOperationScope() ?? defaultStateScope();
    }

    /**
     * An end that names no session ends the one the tab runs as. That read may stop the tab, which the caller checks
     * after it, or follow (D1135): the tab then ends the session it follows, not its connection's earlier one.
     */
    private readSessionForEnd(session?: AuthSession): AuthSession | undefined {
        return session ?? this.readSession() ?? this.input.connectionRuntime.readMiddleware()?.session;
    }

    /** The tab's own session, as it ran before any stop, and the stored one, which a login replaces both of. */
    private readLoginReplacedSessions(): readonly AuthSession[] {
        const own = this.input.tabSession.readPinned();
        const stored = readSession();
        if (own === undefined || stored === undefined || toAuthSessionKey(own) === toAuthSessionKey(stored)) {
            return [own ?? stored].filter((session) => session !== undefined);
        }
        return [own, stored];
    }

    /**
     * Another tab stored another session, or none: this tab stops as its own, once. It clears its expiry timer, ends
     * its deliveries, tells the app, then disconnects, which cleans a connection it still had as a session it followed
     * away from. It neither clears the stored session nor revokes, and its own session's rows stay: that session stays
     * valid at the server, and the tab's hold keeps its rows for as long as the tab lives.
     */
    private stopAsReplaced(session: AuthSession): void {
        this.input.authRuntime.endedAuthSessionKeys().add(toAuthSessionKey(session));
        this.input.authRuntime.clearAuthExpiryTimer();
        this.input.sessionDeliveries.endSession(session);
        this.emitAuthState('replaced', undefined);
        void this.disconnect()
            .then(() => this.input.emitState())
            .catch((error) => console.error('Failed to stop the replaced Rallar tab session', error));
    }

    private emitAuthState(
        reason: RallarAuthChangeReason,
        session: AuthSession | undefined
    ): void {
        this.authNotifications.publishLatest(toAuthState(reason, session));
    }
}

function toAuthState(
    reason: RallarAuthChangeReason,
    session: AuthSession | undefined
): RallarAuthState {
    return { authenticated: session !== undefined, reason, session };
}

async function revokeAuthSession(
    session: AuthSession,
    requestId: string,
    operationOptions: RallarOperationOptions = {}
): Promise<void> {
    await new Command(
        (signal) => authApi.logoutFromApi({ requestId, signal, authSession: session }),
        toRallarCommandOptions(operationOptions)
    ).run();
}

function captureSyncError(operation: () => void): Error | undefined {
    try {
        operation();
        return undefined;
    }
    catch (error) {
        return error instanceof Error
            ? error
            : new Error('Rallar session operation failed.');
    }
}

async function captureError(operation: () => Promise<void>): Promise<Error | undefined> {
    try {
        await operation();
        return undefined;
    }
    catch (error) {
        return error instanceof Error
            ? error
            : new Error('Rallar session operation failed.');
    }
}
