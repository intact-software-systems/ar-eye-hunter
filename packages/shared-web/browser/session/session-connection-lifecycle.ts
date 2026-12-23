import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import type { RallarConnectionRuntimePort } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import {
    RALLAR_NOT_CONNECTED_MESSAGE,
    type BrowserTransportInitOptions,
    type BrowserTransportRuntime,
    type BrowserTransportRuntimePort
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import { reportBrowserConnectionCleanupFailure } from '@shared-web/browser/connection/close-browser-transport-resources.ts';
import { createBrowserConnectionReservation } from '@shared-web/browser/connection/create-browser-connection-reservation.ts';
import type { MiddlewareInitOptions } from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { RallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { checkRtcCaptureCompatibility } from '@shared-web/browser/connection/rallar-rtc-capture-connection-required-error.ts';
import type { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    toRallarCommandOptions,
    toRallarOperationOptions,
    type RallarOperationOptions
} from '@shared-web/browser/rallar-operation-options.ts';
import type {
    RallarConnectionEnd,
    RallarLifecycleCoordinator
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { SessionPublicationCrypto } from '@shared-web/browser/session/session-publication-crypto.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import type { ALVolatileSessionLimits } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command, CommandCancelledError } from '@shared/cache/Command.ts';
import type { RtcPublicationProofVerifierPort } from '@shared/multicast/publication/rtc-publication-proof-verifier-port.ts';
import type { RtcTopicSubscriptionReader } from '@shared/multicast/publication/rtc-topic-subscription-reader.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { isConnectionReplacedClose } from '@shared/websocket/is-connection-replaced-close.ts';

export interface RallarSessionConnectionInput {
    readonly rtcCaptureConfiguration: RtcSignalingDiagnostics.CaptureConfiguration;
    /**
     * `application` for `rallar.connect()`; `operation` for a connect an operation starts on demand, which a connect
     * another page of the session replaced refuses until the application connects again.
     */
    readonly requestedBy: 'application' | 'operation';
    readonly session: AuthSession;
    readonly scope: StateScope | undefined;
    readonly operationOptions: RallarOperationOptions;
    readonly diagnosticsPorts: RallarDiagnosticsPorts;
    readonly hasAuthEndInProgress: () => boolean;
    readonly isSessionCurrent: () => boolean;
    readonly onAuthInvalid: (error: Error) => Promise<void>;
}

export interface RallarSessionConnectionLifecycle {
    connect(input: RallarSessionConnectionInput): Promise<BrowserTransportRuntime.Connection>;
    disconnect(): Promise<void>;
    readRtcCaptureConfiguration(): RtcSignalingDiagnostics.CaptureConfiguration | undefined;
}

const RALLAR_SESSION_DISCONNECT: RallarConnectionEnd = { kind: 'disconnect' };
const RALLAR_SESSION_REPLACED: RallarConnectionEnd = { kind: 'connection-replaced' };
const RALLAR_SESSION_RECONNECT_EXHAUSTED: RallarConnectionEnd = { kind: 'reconnect-exhausted' };
const RALLAR_SESSION_SOCKET_CALLBACK_ID = 'rallar:session:socket-end';

interface PendingSessionConnection {
    readonly middlewareOptions: BrowserTransportInitOptions;
    readonly generation: number;
}

export namespace BrowserSessionConnectionLifecycle {
    export interface Input {
        readonly qosProvider: ALQosInputProvider;
        readonly readVolatileSessionLimits: () => ALVolatileSessionLimits;
        readonly readPublicationStageLimits: () => ALPublicationStageLimits;
        readonly readOrderedTrackRateLimits: () => ALOrderedTrackRateLimits;
        readonly sessionDeliveries: BrowserSessionDeliveries;
        readonly onResyncRequired: (resync: ALInboundResyncRequired, storage: ALStorageEventSink) => void;
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        readonly appHandOvers: BrowserMessageHandOvers;
        readonly connectionRuntime: RallarConnectionRuntimePort;
        readonly transportRuntime: BrowserTransportRuntimePort;
        readonly lifecycle: RallarLifecycleCoordinator;
        /** Read for the session each connect connects, which awaits it beside its other per-session inputs. */
        readonly publicationCrypto: Pick<SessionPublicationCrypto, 'read'>;
        readonly publicationVerifier: RtcPublicationProofVerifierPort;
        readonly topicSubscriptions: RtcTopicSubscriptionReader;
        readonly clearCurrentRoom: () => void;
    }
}

export class BrowserSessionConnectionLifecycle implements RallarSessionConnectionLifecycle {
    private connectionGeneration = 0;
    private rtcCaptureConfiguration: RtcSignalingDiagnostics.CaptureConfiguration | undefined;
    private connectionPromise: Promise<BrowserTransportRuntime.Connection> | undefined;
    private disconnectPromise: Promise<void> | undefined;
    private lifecycleIsDisconnected = false;
    private acceptingConnection = false;
    private stopClockObservation: (() => void) | undefined;
    private stopSocketObservation: (() => void) | undefined;
    /** Set when a connect ends as replaced: an operation's connect would replace the page that replaced it. */
    private replacedUntilApplicationConnects = false;
    /**
     * Counts the ends the lifecycle reported. A disconnect that another end overtook before it ran
     * ends nothing, so a connect ends once and the application hears the end that came first.
     */
    private connectionEnds = 0;
    private readonly input: BrowserSessionConnectionLifecycle.Input;

    public constructor(input: BrowserSessionConnectionLifecycle.Input) {
        this.input = input;
    }

    public disconnect(): Promise<void> {
        this.input.lifecycle.disconnectRequested();
        if (this.disconnectPromise) {
            return this.disconnectPromise;
        }
        if (this.isDisconnectedWithoutTransport()) {
            return Promise.resolve();
        }

        const middleware = this.input.connectionRuntime.readMiddleware();
        const endsBeforeDisconnect = this.connectionEnds;
        this.disconnectPromise = Promise.resolve().then(() => {
            if (this.connectionEnds !== endsBeforeDisconnect) {
                return;
            }
            this.connectionGeneration += 1;
            this.connectionPromise = undefined;
            this.rtcCaptureConfiguration = undefined;
            this.cleanupConnection(middleware, RALLAR_SESSION_DISCONNECT);
        }).finally(() => {
            this.disconnectPromise = undefined;
        });
        return this.disconnectPromise;
    }

    public readRtcCaptureConfiguration(): RtcSignalingDiagnostics.CaptureConfiguration | undefined {
        return this.input.transportRuntime.readRtcCaptureConfiguration() ??
            (this.connectionPromise ? this.rtcCaptureConfiguration : undefined);
    }

    public async connect(input: RallarSessionConnectionInput): Promise<BrowserTransportRuntime.Connection> {
        if (input.operationOptions.signal?.aborted) {
            throw new CommandCancelledError();
        }
        const compatibility = checkRtcCaptureCompatibility({
            requested: input.rtcCaptureConfiguration,
            current: this.readRtcCaptureConfiguration(),
            currentReceipt: this.input.transportRuntime.readRtcCaptureReceipt()
        });
        if (compatibility.left) {
            return Promise.reject(compatibility.left);
        }
        const cachedConnection = this.input.transportRuntime.readConnection();
        if (cachedConnection) {
            return cachedConnection;
        }
        if (this.connectionPromise) {
            return await waitForRallarOperation(this.connectionPromise, input.operationOptions);
        }
        if (input.requestedBy === 'operation' && this.replacedUntilApplicationConnects) {
            throw new Error(RALLAR_NOT_CONNECTED_MESSAGE);
        }

        this.replacedUntilApplicationConnects = false;
        this.rtcCaptureConfiguration = Object.freeze({ ...input.rtcCaptureConfiguration });
        const storage = input.diagnosticsPorts.storage;
        const middlewareOptions = {
            ...toMiddlewareOptions(input),
            groupPresence: this.input.connectionRuntime.readDefaults()?.groupPresence,
            qosProvider: this.input.qosProvider,
            readVolatileSessionLimits: this.input.readVolatileSessionLimits,
            readPublicationStageLimits: this.input.readPublicationStageLimits,
            readOrderedTrackRateLimits: this.input.readOrderedTrackRateLimits,
            deliverySettlements: this.input.sessionDeliveries.observers,
            publicationCrypto: this.input.publicationCrypto.read(input.session.sessionId),
            publicationVerifier: this.input.publicationVerifier,
            topicSubscriptions: this.input.topicSubscriptions,
            onResyncRequired: (resync: ALInboundResyncRequired) => this.input.onResyncRequired(resync, storage),
            onOrderingSkip: this.input.onOrderingSkip,
            appHandOvers: this.input.appHandOvers
        };
        const generation = this.connectionGeneration;
        this.lifecycleIsDisconnected = false;
        const pendingConnection = this.startConnection(input, { middlewareOptions, generation });
        return await waitForRallarOperation(pendingConnection, input.operationOptions);
    }

    private startConnection(
        input: RallarSessionConnectionInput,
        connection: PendingSessionConnection
    ): Promise<BrowserTransportRuntime.Connection> {
        const reservation = createBrowserConnectionReservation();
        this.connectionPromise = reservation.promise;
        try {
            this.input.connectionRuntime.setConnectState('connecting');
            reservation.settle(
                this.input.transportRuntime.init(connection.middlewareOptions)
                    .then((connected) => this.acceptConnection(input, connected, connection.generation))
                    .catch(async (error) => {
                        const connectionError = error instanceof Error
                            ? error
                            : new Error('Rallar connection failed.');
                        if (connection.generation !== this.connectionGeneration) {
                            throw new Error('Rallar connection was cancelled because auth ended.');
                        }
                        this.rtcCaptureConfiguration = undefined;
                        this.input.connectionRuntime.setConnectState('idle');
                        await input.onAuthInvalid(connectionError);
                        if (input.hasAuthEndInProgress()) {
                            throw new Error('Rallar connection was cancelled because auth ended.');
                        }
                        throw connectionError;
                    })
                    .finally(() => {
                        if (this.connectionPromise === reservation.promise) {
                            this.connectionPromise = undefined;
                        }
                    })
            );
            return reservation.promise;
        }
        catch (error) {
            if (this.connectionPromise === reservation.promise) {
                this.connectionPromise = undefined;
                this.rtcCaptureConfiguration = undefined;
                this.input.connectionRuntime.setConnectState('idle');
            }
            void reservation.promise.catch(() => undefined);
            reservation.settle(Promise.reject(error));
            throw error;
        }
    }

    private acceptConnection(
        input: RallarSessionConnectionInput,
        connected: BrowserTransportRuntime.Connection,
        generation: number
    ): BrowserTransportRuntime.Connection {
        const { middleware } = connected;
        if (
            generation !== this.connectionGeneration ||
            input.hasAuthEndInProgress() ||
            !input.isSessionCurrent() ||
            toAuthSessionKey(middleware.session) !== toAuthSessionKey(input.session)
        ) {
            this.input.transportRuntime.shutdown();
            this.input.connectionRuntime.setConnectState('idle');
            throw new Error('Rallar connection was cancelled because auth ended.');
        }
        this.acceptingConnection = true;
        try {
            connected.serverClock.signal.throwIfAborted();
            this.observeSocketEnd(connected, generation);
            this.observeClockLifetime(connected, generation);
            this.input.connectionRuntime.setConnectState('connected');
            connected.serverClock.signal.throwIfAborted();
            this.input.lifecycle.attach(middleware);
            connected.serverClock.signal.throwIfAborted();
            this.input.lifecycle.connected();
            connected.serverClock.signal.throwIfAborted();
            return connected;
        }
        catch (error) {
            if (generation === this.connectionGeneration) {
                this.stopRefusedConnection(middleware);
            }
            throw error;
        }
        finally {
            this.acceptingConnection = false;
        }
    }

    /** Ends a connect acceptance refused: as replaced when the server already gave its socket to a later connect. */
    private stopRefusedConnection(middleware: ApiMiddleware): void {
        this.connectionPromise = undefined;
        const end = middleware.middleware.webSocketQueueBox.readHealth().replaced
            ? RALLAR_SESSION_REPLACED
            : RALLAR_SESSION_DISCONNECT;
        try {
            this.cleanupConnection(middleware, end);
        }
        catch (failure) {
            reportBrowserConnectionCleanupFailure(toError(failure));
        }
    }

    private observeClockLifetime(connected: BrowserTransportRuntime.Connection, generation: number): void {
        const end = (): void =>
            this.endConnection(connected, generation, {
                kind: 'server-clock-ended',
                reason: toError(connected.serverClock.signal.reason).message
            });
        connected.serverClock.signal.addEventListener('abort', end, { once: true });
        this.stopClockObservation = () => connected.serverClock.signal.removeEventListener('abort', end);
    }

    /**
     * The server keeps one socket per session. When a later connect of the session takes it, this connect ends, so the
     * session's durable-owner lock follows the socket to the page that holds it. A socket already replaced refuses the
     * connect before any participant attaches. The end waits for a microtask: the client reports a close to every
     * socket callback synchronously, and ending detaches participants and removes their callbacks, so waiting lets
     * every callback of that close run first, whatever order they were registered in, and the application hears the
     * close before the disconnect. A client that gave up reconnecting ends its connect too, or `connect()` would keep
     * returning a connection that never comes back.
     */
    private observeSocketEnd(connected: BrowserTransportRuntime.Connection, generation: number): void {
        const { webSocketQueueBox } = connected.middleware.middleware;
        if (webSocketQueueBox.readHealth().replaced) {
            throw new Error('Rallar connection was replaced by another page of the session.');
        }
        webSocketQueueBox.socket.onWebsocketCallbacksDo(RALLAR_SESSION_SOCKET_CALLBACK_ID, {
            onClose: (close) => {
                if (isConnectionReplacedClose(close)) {
                    queueMicrotask(() => this.endConnection(connected, generation, RALLAR_SESSION_REPLACED));
                }
            },
            onReconnectExhausted: () => this.endConnection(connected, generation, RALLAR_SESSION_RECONNECT_EXHAUSTED)
        });
        this.stopSocketObservation = () =>
            webSocketQueueBox.socket.removeWebsocketCallbackById(RALLAR_SESSION_SOCKET_CALLBACK_ID);
    }

    private endConnection(
        connected: BrowserTransportRuntime.Connection,
        generation: number,
        end: RallarConnectionEnd
    ): void {
        // Acceptance owns rollback until all callbacks in its current notification have returned.
        if (this.acceptingConnection || generation !== this.connectionGeneration || this.lifecycleIsDisconnected) {
            return;
        }
        this.connectionGeneration += 1;
        this.connectionPromise = undefined;
        try {
            this.cleanupConnection(connected.middleware, end);
        }
        catch (failure) {
            reportBrowserConnectionCleanupFailure(toError(failure));
        }
    }

    private cleanupConnection(middleware: ApiMiddleware | undefined, end: RallarConnectionEnd): void {
        this.lifecycleIsDisconnected = true;
        this.connectionEnds += 1;
        this.replacedUntilApplicationConnects = end.kind === 'connection-replaced';
        this.stopClockObservation?.();
        this.stopClockObservation = undefined;
        this.stopSocketObservation?.();
        this.stopSocketObservation = undefined;
        this.rtcCaptureConfiguration = undefined;
        let failure: Error | undefined;
        const attempt = (cleanup: () => void): void => {
            try {
                cleanup();
            }
            catch (error) {
                failure ??= error instanceof Error
                    ? error
                    : new Error('Rallar connection cleanup failed.');
            }
        };
        attempt(() => this.input.lifecycle.detach(middleware));
        attempt(() => this.input.transportRuntime.shutdown());
        attempt(() => this.input.clearCurrentRoom());
        attempt(() => this.input.connectionRuntime.setConnectState('idle'));
        attempt(() => this.input.lifecycle.disconnected(end));
        if (failure !== undefined) {
            throw failure;
        }
    }

    private isDisconnectedWithoutTransport(): boolean {
        return this.input.connectionRuntime.readConnectState() === 'idle' &&
            !this.input.connectionRuntime.readMiddleware() &&
            !this.input.transportRuntime.isInitializing() &&
            this.lifecycleIsDisconnected;
    }
}

function toMiddlewareOptions(
    input: RallarSessionConnectionInput
): Omit<
    MiddlewareInitOptions,
    | 'deliverySettlements'
    | 'qosProvider'
    | 'readVolatileSessionLimits'
    | 'readPublicationStageLimits'
    | 'readOrderedTrackRateLimits'
    | 'onResyncRequired'
    | 'onOrderingSkip'
    | 'appHandOvers'
    | 'publicationCrypto'
    | 'publicationVerifier'
    | 'topicSubscriptions'
> {
    return {
        ...toRallarOperationOptions(input.operationOptions),
        rtcCaptureConfiguration: input.rtcCaptureConfiguration,
        diagnosticsPorts: input.diagnosticsPorts,
        ...(input.scope ? { scope: input.scope } : {}),
        onAuthInvalid: async (error) => {
            const connectionError = error instanceof Error
                ? error
                : new Error('Rallar connection failed.');
            await input.onAuthInvalid(connectionError);
        }
    };
}

function waitForRallarOperation<T>(
    promise: Promise<T>,
    options: RallarOperationOptions
): Promise<T> {
    if (!options.signal && options.timeoutMs === undefined) {
        return promise;
    }
    return new Command<T>(() => promise, toRallarCommandOptions(options)).run();
}
