import {
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type * as AuthApiModule from '@shared-web/browser/auth/session-http-api.ts';
import type * as MiddlewareModule from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarRtcLifecycleEvent, RallarRtcStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type * as RoomMutationWorkflowsModule from '@shared-web/browser/rooms/room-group-state-mutation-workflows.ts';
import type * as RoomGroupStateWorkflowsModule from '@shared-web/browser/rooms/room-group-state-workflows.ts';
import type * as StateCacheLifecycleModule from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type * as RefreshStateSnapshotsModule from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import type * as StateEventHttpApiModule from '@shared-web/browser/state-read/state-event-http-api.ts';
import type * as AuthModule from '@shared/api/auth.ts';
import type * as ClientStateSnapshotsRepositoryModule from '@shared/repository/client-state-snapshots-repository.ts';
import type * as GroupStateSnapshotsRepositoryModule from '@shared/repository/group-state-snapshots-repository.ts';
import { Either } from '@shared/resilience/Either.ts';
import { DEFAULT_RTC_DATA_CHANNEL_LANE_ID } from '@shared/services/web-rtc-connection-service.ts';
import type { QRtcClientCallbacks } from '@shared/webrtc/qrtc-client-callbacks.ts';
import type { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcSignalingType } from '@shared/webrtc/qrtc-signaling-contracts.ts';

import { SimulatedNativeRtcPeerConnection } from '../../shared/native-rtc-connection-fixture.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createBrowserRtcChannelHealth, createBrowserRtcPeerTestDouble } from './browser-rtc-peer-test-double.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('./browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const mocks = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import(
        '../api-middleware-test-double.ts'
    );
    const ctx = createDefaultApiMiddlewareTestDouble();
    const throwClientRepositoryMissing = (): never => {
        throw new Error('Repository not found: shared.repository.client-state-snapshots');
    };
    const throwGroupRepositoryMissing = (): never => {
        throw new Error('Repository not found: shared.repository.group-state-snapshots');
    };

    return {
        ctx,
        webRtcConnectionService: vi.mocked(ctx.middleware.webRtcConnectionService),
        rtcRxStreamer: vi.mocked(ctx.middleware.rtcRxStreamer),
        webSocketQueueBox: vi.mocked(ctx.middleware.webSocketQueueBox),
        webSocketClient: vi.mocked(ctx.middleware.webSocketQueueBox.socket),
        clearSession: vi.fn<typeof AuthModule.clearSession>(),
        hydrateStateCache: vi.fn<typeof StateCacheLifecycleModule.browserStateCacheLifecycle['hydrate']>(() => Promise.resolve()),
        initialiseApiMiddleware: vi.fn<(options: MiddlewareModule.MiddlewareInitOptions) => Promise<ApiMiddleware>>(() => Promise.resolve(ctx)),
        createAndJoinStateGroup: vi.fn<typeof RoomGroupStateWorkflowsModule.createAndJoinStateGroup>(
            () => Promise.reject(new Error('create not mocked'))
        ),
        joinStateGroup: vi.fn<typeof RoomGroupStateWorkflowsModule.joinStateGroup>(() => Promise.reject(new Error('join not mocked'))),
        leaveStateGroup: vi.fn<typeof RoomGroupStateWorkflowsModule.leaveStateGroup>(() => Promise.reject(new Error('leave not mocked'))),
        updateStateGroupMetadata: vi.fn<typeof RoomMutationWorkflowsModule.updateStateGroupMetadata>(
            () => Promise.reject(new Error('metadata update not mocked'))
        ),
        loginToApi: vi.fn<typeof AuthApiModule.loginToApi>(() => Promise.resolve(ctx.session)),
        listStateClientEvents: vi.fn<typeof StateEventHttpApiModule.listStateClientEvents>(() => Promise.reject(new Error('client events not mocked'))),
        listStateClientEventPage: vi.fn<typeof StateEventHttpApiModule.listStateClientEventPage>(() =>
            Promise.reject(new Error('client event page not mocked'))
        ),
        listStateGroupEvents: vi.fn<typeof StateEventHttpApiModule.listStateGroupEvents>(() => Promise.reject(new Error('group events not mocked'))),
        listStateGroupEventPage: vi.fn<typeof StateEventHttpApiModule.listStateGroupEventPage>(
            () => Promise.reject(new Error('group event page not mocked'))
        ),
        logoutFromApi: vi.fn<typeof AuthApiModule.logoutFromApi>(() => Promise.resolve({ loggedOut: true })),
        registerWithApi: vi.fn<typeof AuthApiModule.registerWithApi>(() =>
            Promise.resolve({
                clientId: 'client-new',
                username: 'new-user',
                displayName: null,
                registeredAtEpochMs: 1_000
            })
        ),
        onCacheChange: vi.fn<typeof StateCacheLifecycleModule.browserStateCacheLifecycle['onChange']>(() => vi.fn()),
        readSession: vi.fn<typeof AuthModule.readSession>(() => ctx.session),
        refreshStateSnapshots: vi.fn<typeof RefreshStateSnapshotsModule.refreshStateSnapshots>(() => Promise.resolve({ clients: [], groups: [] })),
        findClientStateSnapshotByPrincipalId: vi.fn<typeof ClientStateSnapshotsRepositoryModule.findClientStateSnapshotByPrincipalId>(
            throwClientRepositoryMissing
        ),
        getAllClientStateSnapshots: vi.fn<typeof ClientStateSnapshotsRepositoryModule.getAllClientStateSnapshots>(throwClientRepositoryMissing),
        findFirstGroupStateSnapshotRefSessionIdIsIn: vi.fn<typeof GroupStateSnapshotsRepositoryModule.findFirstGroupStateSnapshotRefSessionIdIsIn>(
            throwGroupRepositoryMissing
        ),
        findGroupStateSnapshotByRef: vi.fn<typeof GroupStateSnapshotsRepositoryModule.findGroupStateSnapshotByRef>(throwGroupRepositoryMissing),
        getAllGroupStateSnapshots: vi.fn<typeof GroupStateSnapshotsRepositoryModule.getAllGroupStateSnapshots>(throwGroupRepositoryMissing),
        writeSession: vi.fn<typeof AuthModule.writeSession>()
    };
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(
    import('@shared-web/browser/connection/initialise-browser-middleware.ts'),
    (): Partial<typeof MiddlewareModule> => ({
        initialiseMiddleware: createInitialiseMiddlewareDouble(async (_session, _topic, options) => ({
            middleware: (await mocks.initialiseApiMiddleware(options)).middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        }))
    })
);

vi.mock(
    import('@shared-web/browser/state-read/state-event-http-api.ts'),
    (): Partial<typeof StateEventHttpApiModule> => ({
        listStateClientEventPage: mocks.listStateClientEventPage,
        listStateClientEvents: mocks.listStateClientEvents,
        listStateGroupEventPage: mocks.listStateGroupEventPage,
        listStateGroupEvents: mocks.listStateGroupEvents
    })
);

vi.mock(import('@shared-web/browser/auth/session-http-api.ts'), (): Partial<typeof AuthApiModule> => ({
    loginToApi: mocks.loginToApi,
    logoutFromApi: mocks.logoutFromApi,
    registerWithApi: mocks.registerWithApi
}));

vi.mock(
    import('@shared-web/browser/rooms/room-group-state-workflows.ts'),
    (): Partial<typeof RoomGroupStateWorkflowsModule> => ({
        createAndJoinStateGroup: mocks.createAndJoinStateGroup,
        joinStateGroup: mocks.joinStateGroup,
        leaveStateGroup: mocks.leaveStateGroup
    })
);
vi.mock(import('@shared-web/browser/state-read/refresh-state-snapshots.ts'), (): Partial<typeof RefreshStateSnapshotsModule> => ({
    refreshStateSnapshots: mocks.refreshStateSnapshots
}));
vi.mock(import('@shared-web/browser/rooms/room-group-state-mutation-workflows.ts'), (): Partial<typeof RoomMutationWorkflowsModule> => ({
    updateStateGroupMetadata: mocks.updateStateGroupMetadata
}));

vi.mock(
    import('@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts'),
    (): Partial<typeof StateCacheLifecycleModule> => ({
        browserStateCacheLifecycle: {
            hydrate: mocks.hydrateStateCache,
            onChange: mocks.onCacheChange,
            initialise: vi.fn(),
            cancelSnapshotAssemblies: vi.fn(() => undefined)
        }
    })
);

vi.mock(import('@shared/api/auth.ts'), (): Partial<typeof AuthModule> => ({
    clearSession: mocks.clearSession,
    isLoggedIn: vi.fn(() => true),
    readSession: mocks.readSession,
    writeSession: mocks.writeSession
}));

vi.mock(
    import('@shared/repository/client-state-snapshots-repository.ts'),
    (): Partial<typeof ClientStateSnapshotsRepositoryModule> => ({
        findClientStateSnapshotByPrincipalId: mocks.findClientStateSnapshotByPrincipalId,
        getAllClientStateSnapshots: mocks.getAllClientStateSnapshots
    })
);

vi.mock(
    import('@shared/repository/group-state-snapshots-repository.ts'),
    (): Partial<typeof GroupStateSnapshotsRepositoryModule> => ({
        findFirstGroupStateSnapshotRefSessionIdIsIn: mocks.findFirstGroupStateSnapshotRefSessionIdIsIn,
        findGroupStateSnapshotByRef: mocks.findGroupStateSnapshotByRef,
        getAllGroupStateSnapshots: mocks.getAllGroupStateSnapshots
    })
);

installFakeBroadcastChannelPerTest();

describe('Rallar RTC recovery', () => {
    beforeEach(async () => {
        (await import('@shared-web/browser/connection/browser-transport-runtime.ts'))
            .browserTransportRuntime.shutdown('test-reset');
        vi.clearAllMocks();
        vi.useRealTimers();
        mockClientRepositoryMissing();
        mockGroupRepositoryMissing();
        mocks.refreshStateSnapshots.mockResolvedValue({ clients: [], groups: [] });
        mocks.initialiseApiMiddleware.mockResolvedValue(mocks.ctx);
        mocks.clearSession.mockImplementation(() => undefined);
        mocks.readSession.mockReturnValue(mocks.ctx.session);
        mocks.logoutFromApi.mockResolvedValue({ loggedOut: true });
        mocks.createAndJoinStateGroup.mockRejectedValue(new Error('create not mocked'));
        mocks.joinStateGroup.mockRejectedValue(new Error('join not mocked'));
        mocks.leaveStateGroup.mockRejectedValue(new Error('leave not mocked'));
        mocks.updateStateGroupMetadata.mockRejectedValue(
            new Error('metadata update not mocked')
        );
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
            .mockReturnValue([]);
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue([]);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue([]);
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue([]);
        mocks.webRtcConnectionService.ensurePeerConnectionStarted.mockImplementation(
            (peerId) =>
                Either.ofLeft({
                    kind: 'connect-failed',
                    peerId,
                    error: new Error('connect not mocked'),
                    startedSetup: false
                })
        );
        mocks.webRtcConnectionService.ensurePeerLaneOpen.mockImplementation(
            async (peerId, laneId = DEFAULT_RTC_DATA_CHANNEL_LANE_ID) => ({
                status: 'connect-failed',
                peerId,
                laneId,
                error: new Error('connect not mocked')
            })
        );
        mocks.webRtcConnectionService.onRtcPeerLifecycleDo.mockImplementation(() => mocks.webRtcConnectionService);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(undefined);
        mocks.webRtcConnectionService.removeRtcPeerLifecycleById.mockReturnValue(true);
        mocks.rtcRxStreamer.onInboxMessageDo.mockReturnValue(mocks.rtcRxStreamer);
        mocks.rtcRxStreamer.removeInboxMessageCallback.mockReturnValue(true);
        mocks.webSocketQueueBox.onAnyInboxMessageDo.mockReturnValue(
            mocks.webSocketQueueBox
        );
        mocks.webSocketQueueBox.removeAnyInboxMessageCallback.mockReturnValue(true);
        mocks.webSocketQueueBox.readHealth.mockReturnValue({
            sessionId: mocks.ctx.session.sessionId,
            url: 'ws://localhost/ws',
            readyState: 'missing',
            isOpen: false,
            reconnecting: false,
            reconnectEnabled: false,
            reconnectAttempts: 0,
            maxReconnectAttempts: 12,
            reconnectExhausted: false,
            replaced: false
        });
        mocks.webSocketQueueBox.close.mockImplementation((code, reason) => {
            mocks.webSocketClient.close(code, reason);
            return Promise.resolve();
        });
        mocks.webSocketClient.onWebsocketCallbacksDo.mockReturnValue(
            mocks.webSocketClient
        );
        mocks.webSocketClient.removeWebsocketCallbackById.mockReturnValue(true);
        mocks.registerWithApi.mockResolvedValue({
            clientId: 'client-new',
            username: 'new-user',
            displayName: null,
            registeredAtEpochMs: 1_000
        });
        mocks.listStateClientEvents.mockRejectedValue(
            new Error('client events not mocked')
        );
        mocks.listStateClientEventPage.mockRejectedValue(
            new Error('client event page not mocked')
        );
        mocks.listStateGroupEvents.mockRejectedValue(
            new Error('group events not mocked')
        );
        mocks.listStateGroupEventPage.mockRejectedValue(
            new Error('group event page not mocked')
        );
    });

    it('restarts ICE for an active RTC peer when supported', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        let restartCount = 0;
        const restartIce = () => {
            restartCount += 1;
        };
        const peer = createBrowserRtcPeerTestDouble({
            channels: [],
            peerId: 'peer-1',
            status: {
                state: 'Open',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connected',
                    restartIce
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            }
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();

        await facade.connect();
        const result = await facade.rtc.restartIce('peer-1');

        expect(restartCount).toBe(1);
        expect(result).toMatchObject({
            peerId: 'peer-1',
            action: 'restart-ice',
            status: 'restarted'
        });
    });

    it('closes an unauthorized peer without starting another channel', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        await facade.connect();
        const connected = new Set(['friend-session', 'guest-session']);
        mocks.webRtcConnectionService.knownPeerIds.mockImplementation(() => [...connected]);
        mocks.webRtcConnectionService.disconnectPeer.mockImplementation((peerId) => connected.delete(peerId));
        facade.rtc.disconnectPeer('guest-session');
        expect(facade.rtc.knownPeerIds()).toEqual(['friend-session']);
    });

    it('reconnects an RTC peer and waits for the requested lane', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mocks.webRtcConnectionService.ensurePeerLaneOpen.mockResolvedValue({
            status: 'open',
            peerId: 'peer-1',
            laneId: 'realtime'
        });
        const facade = createRallarFacade();

        await facade.connect();
        const result = await facade.rtc.reconnectPeer('peer-1', {
            laneId: 'realtime',
            timeoutMs: 250
        });

        expect(mocks.webRtcConnectionService.disconnectPeer)
            .toHaveBeenCalledWith('peer-1');
        expect(mocks.webRtcConnectionService.ensurePeerLaneOpen)
            .toHaveBeenCalledWith(
                'peer-1',
                'realtime',
                expect.objectContaining({
                    timeoutMs: 250
                })
            );
        expect(result).toMatchObject({
            peerId: 'peer-1',
            action: 'reconnect',
            status: 'started'
        });
    });

    it('marks RTC routeability from the requested lane readiness', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const reliableHealth = createBrowserRtcChannelHealth({
            peerId: 'peer-1',
            label: 'rtc-data-channel',
            state: 'Open',
            readyState: 'open'
        });
        const realtimeHealth = createBrowserRtcChannelHealth({
            peerId: 'peer-1',
            label: 'rtc-realtime',
            state: 'Closed',
            readyState: 'closed'
        });
        const peer = createBrowserRtcPeerTestDouble({
            peerId: 'peer-1',
            status: {
                state: 'Open',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connected'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            },
            channels: [
                ['reliable', { readHealth: vi.fn(() => reliableHealth) }],
                ['realtime', { readHealth: vi.fn(() => realtimeHealth) }]
            ]
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
            .mockReturnValue([]);
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockImplementation(
            (laneId) => laneId === 'realtime' ? [] : ['peer-1']
        );
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();

        await facade.connect();

        expect(facade.rtc.peer('peer-1')).toMatchObject({
            hasNoReconnectableLanes: false,
            isRoutable: true,
            readyLaneIds: ['reliable']
        });
        expect(facade.rtc.peer('peer-1', { laneId: 'realtime' })).toMatchObject({
            hasNoReconnectableLanes: false,
            isRoutable: false,
            readyLaneIds: ['reliable']
        });
    });

    it('notifies public RTC status and lifecycle subscribers', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const health = createBrowserRtcChannelHealth({
            peerId: 'peer-1',
            label: 'rtc-realtime',
            state: 'Open',
            readyState: 'open'
        });
        let laneCallbacks: QRtcClientCallbacks | undefined;
        const onRtcCallbacksDo = vi.fn(
            (_id: string, callbacks: QRtcClientCallbacks): QRtcDataChannel => {
                laneCallbacks = callbacks;
                return peer.channel;
            }
        );
        const removalEvents: string[] = [];
        const removeRtcCallbackById = (id: string) => {
            removalEvents.push(`lane:${id}`);
            return true;
        };
        const realtimeChannel = {
            readHealth: vi.fn(() => health),
            onRtcCallbacksDo,
            removeRtcCallbackById
        };
        const peer = createBrowserRtcPeerTestDouble({
            peerId: 'peer-1',
            status: {
                state: 'Open',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connected',
                    iceConnectionState: 'connected',
                    signalingState: 'stable'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            },
            channels: [['realtime', realtimeChannel]]
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
            .mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        mocks.webRtcConnectionService.removeRtcPeerLifecycleById.mockImplementation(
            (id) => {
                removalEvents.push(`peer:${id}`);
                return true;
            }
        );
        const facade = createRallarFacade();
        const statuses: RallarRtcStatus[] = [];
        const lifecycles: RallarRtcLifecycleEvent[] = [];

        const unsubscribeStatus = facade.rtc.onStatus(
            (status) => {
                statuses.push(status);
            },
            { laneId: 'realtime' }
        );
        const unsubscribeLifecycle = facade.rtc.onLifecycle(
            (event) => {
                lifecycles.push(event);
            },
            { laneId: 'realtime' }
        );

        expect(statuses).toEqual([
            expect.objectContaining({
                laneId: 'realtime',
                peers: []
            })
        ]);
        expect(lifecycles).toEqual([
            expect.objectContaining({
                kind: 'snapshot',
                status: expect.objectContaining({
                    laneId: 'realtime'
                })
            })
        ]);

        await facade.connect();

        expect(onRtcCallbacksDo).toHaveBeenCalledWith(
            'rallar:rtc:status',
            expect.objectContaining({
                onOpen: expect.any(Function),
                onClose: expect.any(Function),
                onError: expect.any(Function)
            })
        );
        expect(lifecycles).toContainEqual(
            expect.objectContaining({
                kind: 'connected',
                status: expect.objectContaining({
                    readyPeerIds: ['peer-1']
                })
            })
        );

        await laneCallbacks?.onOpen?.();

        expect(statuses.at(-1)).toMatchObject({
            laneId: 'realtime',
            readyPeerIds: ['peer-1'],
            peers: [
                {
                    peerId: 'peer-1',
                    readyLaneIds: ['realtime']
                }
            ]
        });
        expect(lifecycles.at(-1)).toMatchObject({
            kind: 'lane-open',
            peerId: 'peer-1',
            laneId: 'realtime',
            peer: {
                peerId: 'peer-1'
            },
            lane: {
                laneId: 'realtime',
                isOpen: true
            }
        });

        unsubscribeStatus();
        expect(removalEvents).toEqual([]);

        unsubscribeLifecycle();
        expect(removalEvents).toEqual([
            'peer:rallar:rtc:status',
            'lane:rallar:rtc:status'
        ]);
    });

    it('emits RTC peer lifecycle removal after service deletion completes', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const onRtcCallbacksDo = vi.fn((): QRtcDataChannel => peer.channel);
        const realtimeChannel = {
            readHealth: vi.fn(() =>
                createBrowserRtcChannelHealth({
                    peerId: 'peer-1',
                    label: 'rtc-realtime',
                    state: 'Open',
                    readyState: 'open'
                })
            ),
            onRtcCallbacksDo,
            removeRtcCallbackById: vi.fn(() => true)
        };
        const peer = createBrowserRtcPeerTestDouble({
            peerId: 'peer-1',
            status: {
                state: 'Open',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connected'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            },
            channels: [['realtime', realtimeChannel]]
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
            .mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();
        const lifecycles: RallarRtcLifecycleEvent[] = [];

        facade.rtc.onLifecycle(
            (event) => {
                lifecycles.push(event);
            },
            {
                laneId: 'realtime',
                emitCurrent: false
            }
        );
        await facade.connect();

        const lifecycleCallback = mocks.webRtcConnectionService
            .onRtcPeerLifecycleDo.mock.calls
            .find(([id]) => id === 'rallar:rtc:status')?.[1];
        expect(lifecycleCallback).toBeDefined();

        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue([]);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue([]);
        mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
            .mockReturnValue([]);
        mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue([]);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(undefined);

        lifecycleCallback?.onDeleted(peer, 'native-closed');
        await new Promise<void>((resolve) => queueMicrotask(resolve));

        expect(lifecycles.at(-1)).toMatchObject({
            kind: 'peer-deleted',
            peerId: 'peer-1',
            status: {
                knownPeerIds: [],
                readyPeerIds: [],
                peers: []
            }
        });
    });

    it('emits RTC peer timeout lifecycle events from the connection service', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const peer = createBrowserRtcPeerTestDouble({
            channels: [],
            peerId: 'peer-1',
            status: {
                state: 'Connecting',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connecting'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            }
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();
        const lifecycles: RallarRtcLifecycleEvent[] = [];

        facade.rtc.onLifecycle(
            (event) => {
                lifecycles.push(event);
            },
            {
                emitCurrent: false
            }
        );
        await facade.connect();

        const lifecycleCallback = mocks.webRtcConnectionService
            .onRtcPeerLifecycleDo.mock.calls
            .find(([id]) => id === 'rallar:rtc:status')?.[1];
        expect(lifecycleCallback).toBeDefined();

        lifecycleCallback?.onConnectTimeout?.(
            peer,
            {
                peerId: 'peer-1',
                timeoutMs: 50,
                startedAtEpochMs: 1,
                timedOutAtEpochMs: 51,
                reason: 'peer-establishment-timeout'
            }
        );

        expect(lifecycles.at(-1)).toMatchObject({
            kind: 'peer-timeout',
            peerId: 'peer-1',
            peer: {
                peerId: 'peer-1',
                connection: {
                    connectionState: 'connecting'
                }
            }
        });
    });

    it('emits one signaling-failed lifecycle event naming the hop a terminal admission lost', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const peer = createBrowserRtcPeerTestDouble({
            channels: [],
            peerId: 'peer-1',
            status: {
                state: 'Connecting',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connecting'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            }
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();
        const lifecycles: RallarRtcLifecycleEvent[] = [];

        facade.rtc.onLifecycle(
            (event) => {
                lifecycles.push(event);
            },
            {
                emitCurrent: false
            }
        );
        await facade.connect();

        const lifecycleCallback = mocks.webRtcConnectionService
            .onRtcPeerLifecycleDo.mock.calls
            .find(([id]) => id === 'rallar:rtc:status')?.[1];
        expect(lifecycleCallback?.onSignalingFailed).toBeDefined();

        lifecycleCallback?.onSignalingFailed?.(
            peer,
            {
                peerSessionId: 'peer-1',
                signalType: QRtcSignalingType.Offer,
                admission: {
                    outcome: 'rejected',
                    verdict: { kind: 'expired', detail: 'Signaling admission returned expired' },
                    messageId: 'msg-7'
                },
                error: new Error('Signaling admission returned expired')
            }
        );
        // The answer hop reports through the same seam, so a stranded answerer is as visible.
        lifecycleCallback?.onSignalingFailed?.(
            peer,
            {
                peerSessionId: 'peer-1',
                signalType: QRtcSignalingType.Answer,
                admission: {
                    outcome: 'rejected',
                    verdict: { kind: 'expired', detail: 'Signaling admission returned expired' },
                    messageId: 'msg-8'
                },
                error: new Error('Signaling admission returned expired')
            }
        );

        expect(lifecycles.filter((event) => event.kind === 'signaling-failed')).toEqual([
            expect.objectContaining({
                kind: 'signaling-failed',
                peerId: 'peer-1',
                signaling: {
                    peerId: 'peer-1',
                    signalKind: 'offer',
                    admission: {
                        outcome: 'rejected',
                        verdict: { kind: 'expired', detail: 'Signaling admission returned expired' },
                        messageId: 'msg-7'
                    },
                    reason: 'Signaling admission returned expired'
                }
            }),
            expect.objectContaining({
                kind: 'signaling-failed',
                peerId: 'peer-1',
                signaling: {
                    peerId: 'peer-1',
                    signalKind: 'answer',
                    admission: {
                        outcome: 'rejected',
                        verdict: { kind: 'expired', detail: 'Signaling admission returned expired' },
                        messageId: 'msg-8'
                    },
                    reason: 'Signaling admission returned expired'
                }
            })
        ]);
    });

    it('emits RTC peer established lifecycle events from the connection service', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const peer = createBrowserRtcPeerTestDouble({
            channels: [],
            peerId: 'peer-1',
            status: {
                state: 'Open',
                pc: Object.assign(new SimulatedNativeRtcPeerConnection(), {
                    connectionState: 'connected'
                }),
                reconnectAttempts: 0,
                reconnectTimer: undefined,
                disconnectTimer: undefined
            }
        });
        mocks.webRtcConnectionService.knownPeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.activePeerIds.mockReturnValue(['peer-1']);
        mocks.webRtcConnectionService.readPeer.mockReturnValue(peer);
        const facade = createRallarFacade();
        const lifecycles: RallarRtcLifecycleEvent[] = [];

        facade.rtc.onLifecycle(
            (event) => {
                lifecycles.push(event);
            },
            {
                emitCurrent: false
            }
        );
        await facade.connect();

        const lifecycleCallback = mocks.webRtcConnectionService
            .onRtcPeerLifecycleDo.mock.calls
            .find(([id]) => id === 'rallar:rtc:status')?.[1];
        expect(lifecycleCallback).toBeDefined();

        lifecycleCallback?.onEstablished?.(
            peer,
            {
                phase: 'established',
                peerId: 'peer-1',
                startedAtEpochMs: 1,
                establishedAtEpochMs: 51
            }
        );

        expect(lifecycles.at(-1)).toMatchObject({
            kind: 'peer-established',
            peerId: 'peer-1',
            peer: {
                peerId: 'peer-1',
                connection: {
                    connectionState: 'connected'
                }
            }
        });
    });
});

function mockClientRepositoryMissing(): void {
    mocks.findClientStateSnapshotByPrincipalId.mockReturnValue(undefined);
    mocks.getAllClientStateSnapshots.mockReturnValue([]);
}

function mockGroupRepositoryMissing(): void {
    mocks.findFirstGroupStateSnapshotRefSessionIdIsIn.mockReturnValue(undefined);
    mocks.findGroupStateSnapshotByRef.mockReturnValue(undefined);
    mocks.getAllGroupStateSnapshots.mockReturnValue([]);
}
