import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { BrowserFacadeRuntimeState } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import {
    BrowserTransportRuntime,
    type BrowserTransportInitOptions
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { BrowserConnectedMiddleware } from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { BrowserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';
import {
    createRallarLifecycleCoordinator,
    type RallarConnectionEnd,
    type RallarLifecycleCoordinator
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import { createRallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import { BrowserSessionConnectionLifecycle, type RallarSessionConnectionInput } from '@shared-web/browser/session/session-connection-lifecycle.ts';
import { BrowserRallarWsController } from '@shared-web/browser/websocket/browser-rallar-ws-controller.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toALDurableOwnerLockName, type ALBrowserLockOptions } from '@shared/alm/storage/al-browser-locks.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import {
    createDefaultWsQueueBoxClientService,
    DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient, type WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { readSession } from '@shared/api/auth.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { createPagePublicationKeyStore } from '../../shared/signature/publication-key-store-fixtures.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { QUIET_PAGE_RELOAD } from '../page-reload/page-reload-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from './browser-server-clock-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

type MiddlewareModule = typeof import('@shared-web/browser/connection/initialise-browser-middleware.ts');
type AuthModule = typeof import('@shared/api/auth.ts');

const mocks = vi.hoisted(() => ({
    initialiseMiddleware: vi.fn<MiddlewareModule['initialiseMiddleware']>(),
    readSession: vi.fn<AuthModule['readSession']>()
}));

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('./create-initialise-middleware-double.ts'));
vi.mock(
    import('@shared-web/browser/connection/initialise-browser-middleware.ts'),
    async (importOriginal): Promise<Partial<MiddlewareModule>> => ({
        ...await importOriginal(),
        initialiseMiddleware: createInitialiseMiddlewareDouble(mocks.initialiseMiddleware)
    })
);

vi.mock(import('@shared/api/auth.ts'), (): Partial<AuthModule> => ({
    readSession: mocks.readSession
}));

describe('Browser transport cleanup', () => {
    it('retires a successor whose reconnect began inside a disconnected notification', async () => {
        const { connection, lifecycle, runtime, transportRuntime, middleware, events } = createReplaceableConnection();
        const input = toConnectionInput(middleware.session);
        let replacement: Promise<BrowserTransportRuntime.Connection> | undefined;
        lifecycle.register({
            id: 'reconnect-once',
            order: 10,
            disconnected: () => {
                replacement ??= connection.connect(input);
            }
        });
        const first = await connection.connect(input);
        await first.serverClock.close();
        const second = await replacement;
        expect(second).toBeDefined();
        await second?.serverClock.close();
        expect(runtime.readConnectState()).toBe('idle');
        expect(events.filter((event) => event === 'detached')).toHaveLength(2);
        expect(transportRuntime.isReady()).toBe(false);
    });

    it.each(['attach', 'connected'] as const)('cleans every participant when calibration ends during %s callbacks', async (phase) => {
        const { connection, lifecycle, runtime, transportRuntime, middleware } = createReplaceableConnection();
        const serverClock = createDefaultBrowserServerClockFixture();
        mocks.initialiseMiddleware.mockResolvedValue({ middleware: middleware.middleware, rtcCaptureReceipt, checkpoints: [], serverClock });
        let attached = false;
        let active = false;
        lifecycle.register({
            id: 'clock-cancellation',
            order: 10,
            [phase]: () => {
                void serverClock.close(new Error('Calibration ended during lifecycle notification'));
            }
        });
        lifecycle.register({
            id: 'later-participant',
            order: 20,
            attach: () => {
                attached = true;
            },
            detach: () => {
                attached = false;
            },
            connected: () => {
                active = true;
            },
            disconnected: () => {
                active = false;
            }
        });

        await expect(connection.connect(toConnectionInput(middleware.session))).rejects.toBeInstanceOf(Error);

        expect({ attached, active }).toEqual({ attached: false, active: false });
        expect(runtime.readConnectState()).toBe('idle');
        expect(transportRuntime.isReady()).toBe(false);
    });

    it('detaches the session and reports idle when its clock ends, then reconnects with fresh lifecycle ownership', async () => {
        const { connection, runtime, middleware, events } = createReplaceableConnection();
        const first = await connection.connect(toConnectionInput(middleware.session));

        await first.serverClock.close(new Error('Calibration expired'));

        expect(runtime.readConnectState()).toBe('idle');
        expect(events).toEqual(['attached', 'connected', 'detached', 'room-cleared', 'disconnected']);
        const second = await connection.connect(toConnectionInput(middleware.session));
        expect(second.serverClock).not.toBe(first.serverClock);
        await first.serverClock.close();
        expect(runtime.readConnectState()).toBe('connected');
        await connection.disconnect();
        expect(events).toEqual([
            'attached',
            'connected',
            'detached',
            'room-cleared',
            'disconnected',
            'attached',
            'connected',
            'detached',
            'room-cleared',
            'disconnected'
        ]);
    });

    it('states why a connection ended: its server clock lifetime with that lifetime\'s reason, or its own disconnect', async () => {
        const { connection, middleware, ends } = createReplaceableConnection();
        const first = await connection.connect(toConnectionInput(middleware.session));

        await first.serverClock.close(new Error('Remote clock observation has expired.'));
        await connection.connect(toConnectionInput(middleware.session));
        await connection.disconnect();

        expect(ends).toEqual([
            { kind: 'server-clock-ended', reason: 'Remote clock observation has expired.' },
            { kind: 'disconnect' }
        ]);
    });

    it('ends a connect whose socket another page of the session replaced, and releases its owner lock', async () => {
        const browser = stubGrantedWebLocks();
        const fixture = createReplaceableConnection();
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        await vi.waitFor(() => expect(browser.heldCount()).toBe(1));

        closeSocket(fixture, { code: 1006, reason: '' });
        await Promise.resolve();

        expect(fixture.runtime.readConnectState()).toBe('connected');
        expect(fixture.ends).toEqual([]);

        closeSocket(fixture, { code: 1000, reason: 'connection-replaced' });

        await vi.waitFor(() => expect(fixture.ends).toEqual([{ kind: 'connection-replaced' }]));
        expect(fixture.events).toEqual(['attached', 'connected', 'detached', 'room-cleared', 'disconnected']);
        expect(fixture.runtime.readConnectState()).toBe('idle');
        expect(fixture.transportRuntime.readMiddleware()).toBeUndefined();
        await vi.waitFor(() => expect(browser.heldCount()).toBe(0));
    });

    it('connects again when asked after its socket was replaced, and a late close of the ended connect ends nothing', async () => {
        const fixture = createReplaceableConnection();
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        closeSocket(fixture, { code: 1000, reason: 'connection-replaced' });
        await vi.waitFor(() => expect(fixture.runtime.readConnectState()).toBe('idle'));

        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        closeSocketOfConnect(fixture.middleware, 0, { code: 1000, reason: 'connection-replaced' });
        await Promise.resolve();

        expect(fixture.runtime.readConnectState()).toBe('connected');
        expect(fixture.ends).toEqual([{ kind: 'connection-replaced' }]);
    });

    it('refuses a connect an operation starts after its socket was replaced, until the application connects again', async () => {
        const fixture = createReplaceableConnection();
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        closeSocket(fixture, { code: 1000, reason: 'connection-replaced' });
        await vi.waitFor(() => expect(fixture.runtime.readConnectState()).toBe('idle'));

        await expect(fixture.connection.connect(toConnectionInput(fixture.middleware.session, 'operation')))
            .rejects.toThrow('Rallar is not connected. Call rallar.connect() first.');
        expect(fixture.middlewareInitialisations).toEqual(['initialised']);
        expect(fixture.events).toEqual(['attached', 'connected', 'detached', 'room-cleared', 'disconnected']);
        expect(fixture.runtime.readConnectState()).toBe('idle');

        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        closeSocket(fixture, { code: 1006, reason: '' });
        await fixture.connection.disconnect();
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session, 'operation'));

        expect(fixture.middlewareInitialisations).toEqual(['initialised', 'initialised', 'initialised']);
        expect(fixture.runtime.readConnectState()).toBe('connected');
    });

    it('connects again for an operation after the server refused the first connect, unlike after a replaced socket', async () => {
        const fixture = createReplaceableConnection();
        // A page cannot read the 409 of a connect older than the session's current one: this is all it is told.
        mocks.initialiseMiddleware.mockRejectedValueOnce(new Error('WebSocket error. Type: error'));

        await expect(fixture.connection.connect(toConnectionInput(fixture.middleware.session)))
            .rejects.toThrow('WebSocket error. Type: error');
        expect(fixture.runtime.readConnectState()).toBe('idle');
        expect(fixture.events).toEqual([]);

        await fixture.connection.connect(toConnectionInput(fixture.middleware.session, 'operation'));

        expect(fixture.runtime.readConnectState()).toBe('connected');
        expect(fixture.events).toEqual(['attached', 'connected']);
    });

    it('tells a ws lifecycle subscriber that arrived after connect the replaced socket\'s close, then disconnected', async () => {
        const fixture = createReplaceableConnection();
        const wsController = registerWsController(fixture);
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        const lifecycles: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>[] = [];
        wsController.facade.onLifecycle(({ kind, reason }) => {
            lifecycles.push({ kind, reason });
        }, { emitCurrent: false });

        closeSocket(fixture, { code: 1000, reason: 'connection-replaced' });
        await vi.waitFor(() => expect(fixture.ends).toEqual([{ kind: 'connection-replaced' }]));

        expect(lifecycles).toEqual([
            { kind: 'close', reason: 'connection-replaced' },
            { kind: 'disconnected', reason: 'connection-replaced' }
        ]);
    });

    it('ends a replaced connect once when the application disconnects inside the replaced socket\'s close', async () => {
        const fixture = createReplaceableConnection();
        const wsController = registerWsController(fixture);
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        let disconnecting: Promise<void> | undefined;
        const lifecycles: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>[] = [];
        wsController.facade.onLifecycle(({ kind, reason }) => {
            lifecycles.push({ kind, reason });
            if (kind === 'close') {
                disconnecting = fixture.connection.disconnect();
            }
        }, { emitCurrent: false });

        closeSocket(fixture, { code: 1000, reason: 'connection-replaced' });
        await disconnecting;

        expect(fixture.ends).toEqual([{ kind: 'connection-replaced' }]);
        expect(lifecycles).toEqual([
            { kind: 'close', reason: 'connection-replaced' },
            { kind: 'disconnected', reason: 'connection-replaced' }
        ]);
        expect(fixture.runtime.readConnectState()).toBe('idle');
        await expect(fixture.connection.connect(toConnectionInput(fixture.middleware.session, 'operation')))
            .rejects.toThrow('Rallar is not connected. Call rallar.connect() first.');
    });

    it.each(
        [
            {
                order: 'the clock ends before a requested disconnect runs',
                race: async (clock, connection) => {
                    const disconnecting = connection.disconnect();
                    await clock.close(new Error('Remote clock observation has expired.'));
                    await disconnecting;
                },
                end: { kind: 'server-clock-ended', reason: 'Remote clock observation has expired.' }
            },
            {
                order: 'the clock ends, then the application disconnects',
                race: async (clock, connection) => {
                    await clock.close(new Error('Remote clock observation has expired.'));
                    await connection.disconnect();
                },
                end: { kind: 'server-clock-ended', reason: 'Remote clock observation has expired.' }
            },
            {
                order: 'the disconnect runs, then the clock ends',
                race: async (clock, connection) => {
                    await connection.disconnect();
                    await clock.close(new Error('Remote clock observation has expired.'));
                },
                end: { kind: 'disconnect' }
            }
        ] satisfies readonly ServerClockRace[]
    )('ends a connect once when a disconnect races its lost server clock: $order', async ({ race, end }) => {
        const fixture = createReplaceableConnection();
        const connected = await fixture.connection.connect(toConnectionInput(fixture.middleware.session));

        await race(connected.serverClock, fixture.connection);
        await Promise.resolve();

        expect(fixture.ends).toEqual([end]);
        expect(fixture.events).toEqual(['attached', 'connected', 'detached', 'room-cleared', 'disconnected']);
        expect(fixture.runtime.readConnectState()).toBe('idle');
    });

    it.each(['application', 'operation'] as const)(
        'ends a connect whose client gave up reconnecting, once and by name, and a connect the %s starts then is a new one',
        async (requestedBy) => {
            const page = createDroppableConnection();
            const lifecycles = recordDisconnects(page.fixture);
            const first = await page.fixture.connection.connect(toConnectionInput(page.fixture.middleware.session));

            page.setServerReachable(false);
            page.dropSocket();
            await vi.advanceTimersByTimeAsync(60_000);

            expect(page.fixture.ends).toEqual([{ kind: 'reconnect-exhausted' }]);
            expect(lifecycles).toEqual(['reconnect-exhausted']);
            expect(page.fixture.events).toEqual(['attached', 'connected', 'detached', 'room-cleared', 'disconnected']);
            expect(page.fixture.runtime.readConnectState()).toBe('idle');

            page.setServerReachable(true);
            const second = await page.fixture.connection.connect(
                toConnectionInput(page.fixture.middleware.session, requestedBy)
            );
            await vi.advanceTimersByTimeAsync(60_000);

            expect(second.middleware).not.toBe(first.middleware);
            expect(second.middleware.middleware.webSocketQueueBox.readHealth().isOpen).toBe(true);
            expect(page.fixture.runtime.readConnectState()).toBe('connected');
            expect(page.fixture.ends).toEqual([{ kind: 'reconnect-exhausted' }]);
        }
    );

    it('keeps a connect whose client reconnected before it gave up, and ends it when a later drop exhausts the client', async () => {
        const page = createDroppableConnection();
        const connected = await page.fixture.connection.connect(toConnectionInput(page.fixture.middleware.session));

        page.setServerReachable(false);
        page.dropSocket();
        await vi.advanceTimersByTimeAsync(0);
        page.setServerReachable(true);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(connected.middleware.middleware.webSocketQueueBox.readHealth().isOpen).toBe(true);
        expect(page.fixture.ends).toEqual([]);
        expect(page.fixture.runtime.readConnectState()).toBe('connected');

        page.setServerReachable(false);
        page.dropSocket();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(page.fixture.ends).toEqual([{ kind: 'reconnect-exhausted' }]);
    });

    it('ends no newer connect when the client of an ended one reports late that it gave up', async () => {
        const fixture = createReplaceableConnection();
        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        reportReconnectExhaustedOfConnect(fixture.middleware, 0);
        await vi.waitFor(() => expect(fixture.ends).toEqual([{ kind: 'reconnect-exhausted' }]));

        await fixture.connection.connect(toConnectionInput(fixture.middleware.session));
        reportReconnectExhaustedOfConnect(fixture.middleware, 0);
        await Promise.resolve();

        expect(fixture.runtime.readConnectState()).toBe('connected');
        expect(fixture.ends).toEqual([{ kind: 'reconnect-exhausted' }]);
    });

    it('ends a connect whose socket was replaced before the connect was accepted as replaced, attaching nothing', async () => {
        const fixture = createReplaceableConnection({ replacedBeforeAcceptance: true });

        await expect(fixture.connection.connect(toConnectionInput(fixture.middleware.session))).rejects.toThrow(
            'Rallar connection was replaced by another page of the session.'
        );

        expect(fixture.runtime.readConnectState()).toBe('idle');
        expect(fixture.transportRuntime.readMiddleware()).toBeUndefined();
        expect(fixture.events).toEqual(['detached', 'room-cleared', 'disconnected']);
        expect(fixture.ends).toEqual([{ kind: 'connection-replaced' }]);
    });

    it('contains the real asynchronous socket-close failure while shutdown remains immediate', async () => {
        const escaped: Error[] = [];
        const record = (error: Error) => {
            escaped.push(error);
        };
        process.on('unhandledRejection', record);
        const socket = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const socketFailure = new Error('actual socket close failed');
        let capturedError: Error | undefined;
        const closing = vi.spyOn(socket, 'close').mockImplementation(() => {
            capturedError = socketFailure;
            throw socketFailure;
        });
        const engine = new InboxOutboxEngine();
        const service = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            sessionId: 'session-1',
            serverPeerId: 'server',
            socket,
            queueEngine: engine,
            outbox: new InMemoryQueueBox()
        });
        const middleware = createDefaultApiMiddlewareTestDouble();
        const transport = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(async () => {
            process.off('unhandledRejection', record);
            closing.mockRestore();
            transport.shutdown();
            await Promise.allSettled([service.close(), engine.stop()]);
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: { ...middleware.middleware, qboxEngine: engine, webSocketQueueBox: service },
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        await transport.init(toInitOptions());
        expect(transport.shutdown()).toBeUndefined();
        expect(transport.isReady()).toBe(false);
        expect(capturedError).toBe(socketFailure);
        await new Promise<void>((resolve) => setImmediate(resolve));
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(escaped, 'Immediate shutdown leaked the actual close AggregateError').toEqual([]);
    });

    it('disposes native observations after a throwing peer-disconnect loop and continues shutdown', async () => {
        const effects: string[] = [];
        const middleware = createDefaultApiMiddlewareTestDouble({
            middleware: {
                webRtcConnectionService: {
                    knownPeerIds: () => ['peer'],
                    disconnectPeer: () => {
                        effects.push('disconnect');
                        throw new Error('disconnect failed');
                    },
                    disposeNativeObservations: () => {
                        effects.push('observation-disposed');
                    }
                }
            }
        });
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('socket-closed');
            return Promise.resolve();
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transport = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transport.shutdown());
        await transport.init(toInitOptions());
        transport.shutdown();
        expect(effects).toEqual(['disconnect', 'observation-disposed', 'socket-closed']);
    });

    it('continues transport and lifecycle cleanup when a detach participant fails', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        const effects: string[] = [];
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('transport-closed');
            return Promise.resolve();
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const lifecycle = createRallarLifecycleCoordinator();
        lifecycle.register({
            id: 'failing-detach',
            order: 10,
            detach: () => {
                effects.push('detach-failed');
                throw new Error('detach failed');
            }
        });
        lifecycle.register({
            id: 'remaining-cleanup',
            order: 20,
            detach: () => effects.push('detach-continued'),
            disconnected: () => effects.push('disconnected')
        });
        const connection = new BrowserSessionConnectionLifecycle({
            ...createDefaultBrowserSessionQosInputs(),
            sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            lifecycle,
            clearCurrentRoom: () => effects.push('room-cleared')
        });

        await connection.connect(toConnectionInput(middleware.session));

        await expect(connection.disconnect()).rejects.toThrow('detach failed');
        expect(effects).toEqual([
            'detach-failed',
            'detach-continued',
            'transport-closed',
            'room-cleared',
            'disconnected'
        ]);
        expect(runtime.readConnectState()).toBe('idle');
        expect(transportRuntime.readMiddleware()).toBeUndefined();
    });

    it('rolls back transport and attached lifecycle state when attach fails', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        const effects: string[] = [];
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('transport-closed');
            return Promise.resolve();
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const lifecycle = createRallarLifecycleCoordinator();
        lifecycle.register({
            id: 'state',
            order: 10,
            attach: () => effects.push('state-attached'),
            detach: () => effects.push('state-detached'),
            disconnected: () => effects.push('state-disconnected')
        });
        lifecycle.register({
            id: 'failing-attach',
            order: 20,
            attach: () => {
                effects.push('attach-failed');
                throw new Error('attach failed');
            }
        });
        const connection = new BrowserSessionConnectionLifecycle({
            ...createDefaultBrowserSessionQosInputs(),
            sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            lifecycle,
            clearCurrentRoom: () => effects.push('room-cleared')
        });

        await expect(
            connection.connect(toConnectionInput(middleware.session))
        ).rejects.toThrow('attach failed');

        expect(effects).toEqual([
            'state-attached',
            'attach-failed',
            'state-detached',
            'transport-closed',
            'room-cleared',
            'state-disconnected'
        ]);
        expect(runtime.readConnectState()).toBe('idle');
        expect(transportRuntime.readMiddleware()).toBeUndefined();
    });

    it('rolls back transport and attached lifecycle state when connected notification fails', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        const effects: string[] = [];
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('transport-closed');
            return Promise.resolve();
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const lifecycle = createRallarLifecycleCoordinator();
        lifecycle.register({
            id: 'state',
            order: 10,
            attach: () => effects.push('state-attached'),
            connected: () => {
                effects.push('connected-failed');
                throw new Error('connected failed');
            },
            detach: () => effects.push('state-detached'),
            disconnected: () => effects.push('state-disconnected')
        });
        const connection = new BrowserSessionConnectionLifecycle({
            ...createDefaultBrowserSessionQosInputs(),
            sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            lifecycle,
            clearCurrentRoom: () => effects.push('room-cleared')
        });

        await expect(
            connection.connect(toConnectionInput(middleware.session))
        ).rejects.toThrow('connected failed');

        expect(effects).toEqual([
            'state-attached',
            'connected-failed',
            'state-detached',
            'transport-closed',
            'room-cleared',
            'state-disconnected'
        ]);
        expect(runtime.readConnectState()).toBe('idle');
        expect(transportRuntime.readMiddleware()).toBeUndefined();
    });

    it('starts a new session connection while a cancelled initializer is still pending', async () => {
        const first = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: 'session-old', accessToken: 'token-old' }
        });
        const second = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: 'session-new', accessToken: 'token-new' }
        });
        const initializationSessions: string[] = [];
        let resolveFirst: ((middleware: BrowserConnectedMiddleware) => void) | undefined;
        let resolveSecond: ((middleware: BrowserConnectedMiddleware) => void) | undefined;
        mocks.initialiseMiddleware.mockImplementation((session) => {
            initializationSessions.push(session.sessionId);
            return new Promise((resolve) => {
                if (session.sessionId === first.session.sessionId) {
                    resolveFirst = resolve;
                }
                else {
                    resolveSecond = resolve;
                }
            });
        });
        mocks.readSession.mockReturnValue(first.session);
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const connection = new BrowserSessionConnectionLifecycle({
            ...createDefaultBrowserSessionQosInputs(),
            sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            lifecycle: createRallarLifecycleCoordinator(),
            clearCurrentRoom: () => undefined
        });

        const firstConnection = connection.connect(
            toConnectionInput(first.session)
        );
        await vi.waitFor(() => {
            expect(initializationSessions).toEqual(['session-old']);
        });
        await connection.disconnect();
        mocks.readSession.mockReturnValue(second.session);

        const secondConnection = connection.connect(
            toConnectionInput(second.session)
        );
        await vi.waitFor(() => {
            expect(initializationSessions).toEqual(['session-old', 'session-new']);
        });
        resolveSecond?.({ middleware: second.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });
        await expect(secondConnection).resolves.toMatchObject({
            middleware: { session: { sessionId: 'session-new' } }
        });

        resolveFirst?.({ middleware: first.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });
        await expect(firstConnection).rejects.toThrow(
            'Rallar connection was cancelled because auth ended.'
        );
        expect(transportRuntime.readMiddleware()?.session.sessionId).toBe('session-new');
    });

    it('cancels pending middleware initialization and tears down its resolved transport once', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        const cleanupEffects: string[] = [];
        vi.mocked(middleware.middleware.qboxEngine.stop).mockImplementation(() => {
            cleanupEffects.push('queue-stopped');
            return Promise.resolve();
        });
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            cleanupEffects.push('websocket-closed');
            return Promise.resolve();
        });
        let resolveMiddleware: ((middleware: BrowserConnectedMiddleware) => void) | undefined;
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockReturnValue(
            new Promise((resolve) => {
                resolveMiddleware = resolve;
            })
        );
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());

        const pending = transportRuntime.init({
            rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
            ...createDefaultBrowserSessionQosInputs(),
            diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
            deliverySettlements: { ws: () => {}, rtc: () => {}, holds: () => false },
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS
        });
        transportRuntime.shutdown();
        resolveMiddleware?.({ middleware: middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });

        await expect(pending).rejects.toThrow(
            'Rallar connection was cancelled because auth ended.'
        );

        expect(cleanupEffects).toEqual(['queue-stopped', 'websocket-closed']);
        expect(transportRuntime.readMiddleware()).toBeUndefined();
    });

    it('cleans one connected runtime once, continues past a heartbeat failure, and notifies after runtime clearing', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble({
            middleware: {
                webRtcOverlayMulticastManager: {
                    dispose: vi.fn()
                }
            }
        });
        const effects: string[] = [];
        vi.mocked(middleware.middleware.heartbeat!.stop).mockImplementation(() => {
            effects.push('heartbeat');
            throw new Error('heartbeat already stopped');
        });
        vi.mocked(middleware.middleware.rtcRxStreamer.dispose).mockImplementation(() => {
            effects.push('rtc-disposed');
            return Promise.resolve();
        });
        vi.mocked(middleware.middleware.webRtcGroupManager.stopReconcileWakes).mockImplementation(() => {
            effects.push('reconcile-wakes-stopped');
        });
        vi.mocked(middleware.middleware.webRtcConnectionService.knownPeerIds).mockReturnValue(['peer-1']);
        vi.mocked(middleware.middleware.webRtcConnectionService.disconnectPeer).mockImplementation(() => {
            effects.push('rtc-peer');
            return true;
        });
        vi.mocked(middleware.middleware.rtcRxStreamer.stopLocalMedia).mockImplementation(() => {
            effects.push('media');
        });
        vi.mocked(middleware.middleware.webRtcOverlayMulticastManager!.dispose!).mockImplementation(() => {
            effects.push('multicast');
            return Promise.resolve();
        });
        vi.mocked(middleware.middleware.qboxEngine.stop).mockImplementation(() => {
            effects.push('queue');
            return Promise.resolve();
        });
        vi.mocked(middleware.middleware.webSocketQueueBox.socket.close).mockImplementation(() => {
            effects.push('websocket');
        });
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('queuebox');
            middleware.middleware.webSocketQueueBox.socket.close(1000, 'rallar-disconnect');
            return Promise.resolve();
        });

        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const lifecycle = createRallarLifecycleCoordinator();
        lifecycle.register({
            id: 'state-cache',
            order: 20,
            attach: () => effects.push('state-cache-attached'),
            detach: () => effects.push('state-cache-detached'),
            disconnected: () => {
                expect(runtime.readConnectState()).toBe('idle');
                expect(runtime.readMiddleware()).toBeUndefined();
                effects.push('lifecycle-disconnected');
            }
        });

        const sessionController = createRallarSessionController({
            ...createDefaultBrowserSessionQosInputs(),
            ...createDeliveryObservation(transportRuntime),
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            subtle: undefined,
            publicationKeyStore: createPagePublicationKeyStore(),
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            authRuntime: runtime,
            stateRuntime: runtime,
            lifecycle,
            emitState: () => undefined,
            closeDataScopes: async () => undefined,
            tabSession: new BrowserTabSession({ readStoredSession: mocks.readSession, holds: undefined })
        });
        await sessionController.connect();
        await sessionController.disconnect();

        expect(effects).toEqual([
            'state-cache-attached',
            'state-cache-detached',
            'heartbeat',
            'rtc-disposed',
            'reconcile-wakes-stopped',
            'rtc-peer',
            'media',
            'multicast',
            'queue',
            'queuebox',
            'websocket',
            'lifecycle-disconnected'
        ]);
    });

    it('fences configure during connection and coalesces concurrent session disconnects', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        const cleanupEffects: string[] = [];
        vi.mocked(middleware.middleware.qboxEngine.stop).mockImplementation(() => {
            cleanupEffects.push('queue-stopped');
            return Promise.resolve();
        });
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            cleanupEffects.push('websocket-closed');
            return Promise.resolve();
        });
        let resolveMiddleware: ((value: BrowserConnectedMiddleware) => void) | undefined;
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockReturnValue(
            new Promise((resolve) => {
                resolveMiddleware = resolve;
            })
        );
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const runtime = new BrowserFacadeRuntimeState(transportRuntime);
        const lifecycle = createRallarLifecycleCoordinator();
        lifecycle.register({
            id: 'test-lifecycle',
            order: 1,
            disconnected: () => cleanupEffects.push('disconnected')
        });
        const sessionController = createRallarSessionController({
            ...createDefaultBrowserSessionQosInputs(),
            ...createDeliveryObservation(transportRuntime),
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            subtle: undefined,
            publicationKeyStore: createPagePublicationKeyStore(),
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: runtime,
            transportRuntime,
            authRuntime: runtime,
            stateRuntime: runtime,
            lifecycle,
            emitState: () => undefined,
            closeDataScopes: async () => undefined,
            tabSession: new BrowserTabSession({ readStoredSession: mocks.readSession, holds: undefined })
        });

        const pendingConnect = sessionController.connectionOperations.connect();
        await vi.waitFor(() => {
            expect(transportRuntime.isInitializing()).toBe(true);
        });

        expect(() =>
            sessionController.connectionOperations.configure({
                apiBaseUrl: 'https://api.example.test'
            })
        ).toThrow('Rallar must be configured before connecting.');

        const firstDisconnect = sessionController.connectionOperations.disconnect();
        const secondDisconnect = sessionController.connectionOperations.disconnect();
        expect(secondDisconnect).toBe(firstDisconnect);
        resolveMiddleware?.({ middleware: middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });

        await Promise.all([firstDisconnect, secondDisconnect]);
        await expect(pendingConnect).rejects.toThrow(
            'Rallar connection was cancelled because auth ended.'
        );
        await sessionController.connectionOperations.disconnect();

        expect(cleanupEffects).toEqual([
            'disconnected',
            'queue-stopped',
            'websocket-closed'
        ]);
        expect(runtime.readConnectState()).toBe('idle');
        expect(runtime.readMiddleware()).toBeUndefined();
    });
});

describe('the session limit seams', () => {
    it('hands the composition\'s limit readers to the session\'s middleware initialisation', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble();
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());
        const readVolatileSessionLimits = () => ({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 3, maxBytes: 4_096 });
        const readPublicationStageLimits = () => ({ ...AL_PUBLICATION_STAGE_LIMITS, maxStagedValues: 2 });
        const readOrderedTrackRateLimits = () => ({ sendsPerSecond: 1, burst: 1 });
        const connection = new BrowserSessionConnectionLifecycle({
            qosProvider: {},
            readVolatileSessionLimits,
            readPublicationStageLimits,
            readOrderedTrackRateLimits,
            sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
            onResyncRequired: () => {},
            onOrderingSkip: () => {},
            appHandOvers: new BrowserMessageHandOvers(),
            publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            connectionRuntime: new BrowserFacadeRuntimeState(transportRuntime),
            transportRuntime,
            lifecycle: createRallarLifecycleCoordinator(),
            clearCurrentRoom: () => {}
        });

        await connection.connect(toConnectionInput(middleware.session));

        const initOptions = mocks.initialiseMiddleware.mock.calls.at(-1)?.[2];
        expect(initOptions?.readVolatileSessionLimits).toBe(readVolatileSessionLimits);
        expect(initOptions?.readPublicationStageLimits).toBe(readPublicationStageLimits);
        expect(initOptions?.readOrderedTrackRateLimits).toBe(readOrderedTrackRateLimits);
    });
});

describe('the session\'s durable work claim', () => {
    it('requests the session\'s owner lock once per connect and releases it when the connect ends', async () => {
        const browser = stubGrantedWebLocks();
        const middleware = createDefaultApiMiddlewareTestDouble();
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());

        await transportRuntime.init(toInitOptions());
        const ownership = mocks.initialiseMiddleware.mock.calls.at(-1)?.[2].durableWorkOwnership;

        await vi.waitFor(() => expect(ownership?.isOwned()).toBe(true));
        expect(browser.names).toEqual([toALDurableOwnerLockName(defaultStateScope(), middleware.session.sessionId)]);
        expect(browser.heldCount()).toBe(1);

        transportRuntime.shutdown();

        await vi.waitFor(() => expect(browser.heldCount()).toBe(0));
    });

    it('releases the claim only after the connect\'s runtimes stop', async () => {
        const effects: string[] = [];
        stubGrantedWebLocks(effects);
        const middleware = createDefaultApiMiddlewareTestDouble();
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('transport-closed');
            return Promise.resolve();
        });
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());

        await transportRuntime.init(toInitOptions());
        transportRuntime.shutdown();

        expect(effects).toEqual(['transport-closed', 'lock-released']);
    });

    // A shutdown while the connect is still initialising finds no active claim; the connect's own
    // cancellation releases it once the late transport is torn down.
    it('releases the claim of a connect cancelled while it initialised, after its late transport stops', async () => {
        const effects: string[] = [];
        const browser = stubGrantedWebLocks(effects);
        const middleware = createDefaultApiMiddlewareTestDouble();
        vi.mocked(middleware.middleware.webSocketQueueBox.close).mockImplementation(() => {
            effects.push('transport-closed');
            return Promise.resolve();
        });
        let resolveMiddleware: ((middleware: BrowserConnectedMiddleware) => void) | undefined;
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockReturnValue(
            new Promise((resolve) => {
                resolveMiddleware = resolve;
            })
        );
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());

        const pending = transportRuntime.init(toInitOptions());
        await vi.waitFor(() => expect(browser.heldCount()).toBe(1));
        transportRuntime.shutdown();
        expect(effects).toEqual([]);
        resolveMiddleware?.({ middleware: middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] });

        await expect(pending).rejects.toThrow('Rallar connection was cancelled because auth ended.');
        expect(effects).toEqual(['transport-closed', 'lock-released']);
        await vi.waitFor(() => expect(browser.heldCount()).toBe(0));
        expect(browser.names).toHaveLength(1);
    });

    it('releases the claim of a connect whose transport failed', async () => {
        const browser = stubGrantedWebLocks();
        const middleware = createDefaultApiMiddlewareTestDouble();
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockRejectedValue(new Error('network unavailable'));
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });

        await expect(transportRuntime.init(toInitOptions())).rejects.toThrow('network unavailable');

        await vi.waitFor(() => expect(browser.heldCount()).toBe(0));
        expect(browser.names).toHaveLength(1);
    });

    it('owns the session\'s durable work in every connect where the Locks API is missing', async () => {
        vi.stubGlobal('navigator', {});
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        const middleware = createDefaultApiMiddlewareTestDouble();
        mocks.readSession.mockReturnValue(middleware.session);
        mocks.initialiseMiddleware.mockResolvedValue({
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        });
        const transportRuntime = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
        onTestFinished(() => transportRuntime.shutdown());

        await transportRuntime.init(toInitOptions());

        expect(mocks.initialiseMiddleware.mock.calls.at(-1)?.[2].durableWorkOwnership.isOwned()).toBe(true);
    });
});

/** One order in which a connect's lost server clock and the application's disconnect arrive, and the end it states. */
interface ServerClockRace {
    readonly order: string;
    readonly race: (clock: BrowserServerClockSession.Port, connection: BrowserSessionConnectionLifecycle) => Promise<void>;
    readonly end: RallarConnectionEnd;
}

interface ReplaceableConnectionFixture {
    readonly middleware: ReturnType<typeof createDefaultApiMiddlewareTestDouble>;
    readonly transportRuntime: BrowserTransportRuntime;
    readonly runtime: BrowserFacadeRuntimeState;
    readonly connection: BrowserSessionConnectionLifecycle;
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly socketCallbacks: ReadonlyMap<string, WebSocketClientCallbacks>;
    readonly events: string[];
    readonly ends: RallarConnectionEnd[];
    /** One entry each time a connect initialised the session's middleware. */
    readonly middlewareInitialisations: string[];
}

/** One session connection over the middleware double, with an observer of its lifecycle and of each end's reason. */
function createReplaceableConnection(
    options: { readonly replacedBeforeAcceptance?: boolean; } = {}
): ReplaceableConnectionFixture {
    const middleware = createDefaultApiMiddlewareTestDouble();
    const { webSocketQueueBox } = middleware.middleware;
    const health = webSocketQueueBox.readHealth();
    vi.mocked(webSocketQueueBox.readHealth).mockReturnValue({
        ...health,
        replaced: options.replacedBeforeAcceptance === true
    });
    const socketCallbacks = new Map<string, WebSocketClientCallbacks>();
    vi.mocked(webSocketQueueBox.socket.onWebsocketCallbacksDo).mockImplementation((id, callbacks) => {
        socketCallbacks.set(id, callbacks);
        return webSocketQueueBox.socket;
    });
    vi.mocked(webSocketQueueBox.socket.removeWebsocketCallbackById).mockImplementation((id) => socketCallbacks.delete(id));
    mocks.readSession.mockReturnValue(middleware.session);
    const middlewareInitialisations: string[] = [];
    mocks.initialiseMiddleware.mockImplementation(async () => {
        middlewareInitialisations.push('initialised');
        return {
            middleware: middleware.middleware,
            rtcCaptureReceipt,
            checkpoints: [],
            serverClock: createDefaultBrowserServerClockFixture()
        };
    });
    const transportRuntime = new BrowserTransportRuntime({
        openSessionChannelPort: () => undefined,
        pageReload: QUIET_PAGE_RELOAD,
        readSession: mocks.readSession
    });
    const runtime = new BrowserFacadeRuntimeState(transportRuntime);
    const lifecycle = createRallarLifecycleCoordinator();
    const events: string[] = [];
    const ends: RallarConnectionEnd[] = [];
    lifecycle.register({
        id: 'session-observer',
        order: 10,
        attach: () => events.push('attached'),
        detach: () => events.push('detached'),
        connected: () => events.push('connected'),
        disconnected: (end) => {
            events.push('disconnected');
            ends.push(end);
        }
    });
    const connection = new BrowserSessionConnectionLifecycle({
        ...createDefaultBrowserSessionQosInputs(),
        sessionDeliveries: createDeliveryObservation(transportRuntime).sessionDeliveries,
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        publicationCrypto: { read: async () => UNAVAILABLE_PUBLICATION_CRYPTO },
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        connectionRuntime: runtime,
        transportRuntime,
        lifecycle,
        clearCurrentRoom: () => events.push('room-cleared')
    });
    onTestFinished(() => connection.disconnect());
    return { middleware, transportRuntime, runtime, connection, lifecycle, socketCallbacks, events, ends, middlewareInitialisations };
}

type SocketCloseDouble = Pick<CloseEvent, 'code' | 'reason'>;

/**
 * Closes the double's socket as the real client reports a close: to each callback registered on it, in registration
 * order, skipping one removed while the close is reported.
 */
function closeSocket(fixture: ReplaceableConnectionFixture, close: SocketCloseDouble): void {
    for (const callbacks of fixture.socketCallbacks.values()) {
        callbacks.onClose?.(new CloseEvent('close', close));
    }
}

/** Reports a close to the callbacks one connect registered, counted from the first connect. */
function closeSocketOfConnect(
    middleware: ReplaceableConnectionFixture['middleware'],
    connectIndex: number,
    close: SocketCloseDouble
): void {
    const { socket } = middleware.middleware.webSocketQueueBox;
    vi.mocked(socket.onWebsocketCallbacksDo).mock.calls[connectIndex]?.[1].onClose?.(new CloseEvent('close', close));
}

/** Reports that a connect's client gave up reconnecting, to the callbacks it registered, counted from the first connect. */
function reportReconnectExhaustedOfConnect(
    middleware: ReplaceableConnectionFixture['middleware'],
    connectIndex: number
): void {
    const { socket } = middleware.middleware.webSocketQueueBox;
    vi.mocked(socket.onWebsocketCallbacksDo).mock.calls[connectIndex]?.[1].onReconnectExhausted?.();
}

interface DroppableConnectionFixture {
    readonly fixture: ReplaceableConnectionFixture;
    setServerReachable(reachable: boolean): void;
    dropSocket(): void;
}

/**
 * A session connection whose every connect gets its own real WS client, which gives up after three tries. A socket
 * opens at once while the server is reachable; the clocks are fake.
 */
function createDroppableConnection(): DroppableConnectionFixture {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', SelfOpeningWebSocket);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => {
        warning.mockRestore();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        TestWebSocket.instances.length = 0;
    });
    let reachable = true;
    const fixture = createReplaceableConnection();
    mocks.initialiseMiddleware.mockImplementation(async () => {
        const socket = new JsonWebSocketClient(() => {
            if (!reachable) {
                throw new Error('offline');
            }
            return 'ws://test';
        }, createPassThroughTransportFaultPort());
        const service = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            sessionId: fixture.middleware.session.sessionId,
            serverPeerId: 'server',
            socket,
            outbox: new InMemoryQueueBox(),
            reconnect: { ...DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS, maxAttempts: 3 }
        });
        await socket.connect();
        service.enableReconnect();
        const { middleware } = createDefaultApiMiddlewareTestDouble();
        return {
            middleware: { ...middleware, webSocketQueueBox: service },
            rtcCaptureReceipt,
            checkpoints: [],
            serverClock: createDefaultBrowserServerClockFixture()
        };
    });
    return {
        fixture,
        setServerReachable: (next) => {
            reachable = next;
        },
        dropSocket: () => TestWebSocket.instances.at(-1)?.disconnect(1006, 'network-lost')
    };
}

class SelfOpeningWebSocket extends TestWebSocket {
    constructor(url: string) {
        super(url);
        queueMicrotask(() => this.open());
    }
}

/** The public ws facade's owner, told of the connection's lifecycle as the browser composition tells it. */
function registerWsController(fixture: ReplaceableConnectionFixture): BrowserRallarWsController {
    const wsController = new BrowserRallarWsController({
        readMiddleware: () => fixture.runtime.readMiddleware(),
        readSession: () => fixture.runtime.readMiddleware()?.session,
        readConnectState: () => fixture.runtime.readConnectState()
    });
    fixture.lifecycle.register({
        id: 'ws-status',
        order: 50,
        attach: (context) => wsController.attach(context),
        connected: () => wsController.connected(),
        detach: (context) => wsController.detach(context),
        disconnected: (end) => wsController.disconnected(end)
    });
    return wsController;
}

/** The reason of each `disconnected` event a ws lifecycle subscriber hears. */
function recordDisconnects(fixture: ReplaceableConnectionFixture): readonly (string | undefined)[] {
    const reasons: (string | undefined)[] = [];
    registerWsController(fixture).facade.onLifecycle(({ kind, reason }) => {
        if (kind === 'disconnected') {
            reasons.push(reason);
        }
    }, { emitCurrent: false });
    return reasons;
}

interface GrantedWebLocksFixture {
    readonly names: readonly string[];
    heldCount(): number;
}

/**
 * A browser whose every lock request is granted at once and held until its callback settles; `effects` hears
 * `lock-released` the moment a request's signal aborts.
 */
function stubGrantedWebLocks(effects: string[] = []): GrantedWebLocksFixture {
    const names: string[] = [];
    let held = 0;
    const request = async <T>(name: string, options: ALBrowserLockOptions, callback: () => Promise<T>): Promise<T> => {
        names.push(name);
        options.signal?.addEventListener('abort', () => effects.push('lock-released'), { once: true });
        held += 1;
        try {
            return await callback();
        }
        finally {
            held -= 1;
        }
    };
    vi.stubGlobal('navigator', { locks: { request } });
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });
    return { names, heldCount: () => held };
}

function toInitOptions(): BrowserTransportInitOptions {
    return {
        rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
        ...createDefaultBrowserSessionQosInputs(),
        deliverySettlements: { ws: () => {}, rtc: () => {}, holds: () => false },
        diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS
    };
}

function toConnectionInput(
    session: AuthSession,
    requestedBy: RallarSessionConnectionInput['requestedBy'] = 'application'
): RallarSessionConnectionInput {
    return {
        rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
        requestedBy,
        session,
        scope: undefined,
        operationOptions: {},
        diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
        hasAuthEndInProgress: () => false,
        isSessionCurrent: () => true,
        onAuthInvalid: async () => undefined
    };
}

interface DeliveryObservationFixture {
    readonly deliveries: BrowserRallarDeliveryRegistry;
    readonly sessionDeliveries: BrowserSessionDeliveries;
}

function createDeliveryObservation(transport: BrowserTransportRuntime): DeliveryObservationFixture {
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, transport, () => transport.readMiddleware()?.session);
    onTestFinished(() => {
        deliveries.releaseAll();
    });
    return { deliveries, sessionDeliveries };
}
