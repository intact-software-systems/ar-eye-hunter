import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { endPageTabSession } from '../session/end-page-tab-session.ts';

import type * as AuthApiModule from '@shared-web/browser/auth/session-http-api.ts';
import type * as MiddlewareModule from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type * as AppointRoomDirectorModule from '@shared-web/browser/director/appoint-room-director.ts';
import type { RallarDirectorRelayHandle, RallarDirectorRelayMessage } from '@shared-web/browser/director/rallar-director-facade.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import type * as RoomMutationWorkflowsModule from '@shared-web/browser/rooms/room-group-state-mutation-workflows.ts';
import type * as RoomGroupStateWorkflowsModule from '@shared-web/browser/rooms/room-group-state-workflows.ts';
import type * as StateCacheLifecycleModule from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type * as RefreshStateSnapshotsModule from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import type * as StateEventHttpApiModule from '@shared-web/browser/state-read/state-event-http-api.ts';
import { newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type * as AuthModule from '@shared/api/auth.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type * as ClientStateSnapshotsRepositoryModule from '@shared/repository/client-state-snapshots-repository.ts';
import type * as GroupStateSnapshotsRepositoryModule from '@shared/repository/group-state-snapshots-repository.ts';
import { Either } from '@shared/resilience/Either.ts';
import { DEFAULT_RTC_DATA_CHANNEL_LANE_ID, type WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createDirectorGroupSnapshot } from '../director-group-snapshot-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

interface DirectorMove {
    readonly move: string;
}

interface DirectorAcknowledgement {
    readonly ok: true;
}

interface DirectorSnapshot {
    readonly revision: number;
}

const mocks = await vi.hoisted(async () => {
    const { createLightweightBrowserFacadeTestMocks } = await import(
        '../lightweight-browser-facade-test-mocks.ts'
    );
    return createLightweightBrowserFacadeTestMocks();
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(
    import('@shared-web/browser/connection/initialise-browser-middleware.ts'),
    (): Partial<typeof MiddlewareModule> => ({
        initialiseMiddleware: createInitialiseMiddlewareDouble(async (_session, _topic, options) => ({
            middleware: (await mocks.initialiseApiMiddleware(options)).middleware,
            rtcCaptureReceipt,
            serverClock: openServerClock(),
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

vi.mock(import('@shared-web/browser/director/appoint-room-director.ts'), (): Partial<typeof AppointRoomDirectorModule> => ({
    appointStateGroupDirector: mocks.appointStateGroupDirector
}));
vi.mock(import('@shared-web/browser/state-read/refresh-state-snapshots.ts'), (): Partial<typeof RefreshStateSnapshotsModule> => ({
    refreshStateSnapshots: mocks.refreshStateSnapshots
}));
vi.mock(import('@shared-web/browser/rooms/room-group-state-mutation-workflows.ts'), (): Partial<typeof RoomMutationWorkflowsModule> => ({
    updateStateGroupMetadata: mocks.updateStateGroupMetadata
}));

vi.mock(
    import('@shared-web/browser/rooms/room-group-state-workflows.ts'),
    (): Partial<typeof RoomGroupStateWorkflowsModule> => ({
        createAndJoinStateGroup: mocks.createAndJoinStateGroup,
        joinStateGroup: mocks.joinStateGroup,
        leaveStateGroup: mocks.leaveStateGroup
    })
);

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

vi.mock(
    import('@shared/api/auth.ts'),
    (): Partial<typeof AuthModule> => ({
        clearSession: mocks.clearSession,
        isLoggedIn: vi.fn(() => true),
        readSession: mocks.readSession,
        writeSession: mocks.writeSession
    })
);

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

/** The clock of each connection the page opened, in order. */
const serverClocks: BrowserServerClockSession.Port[] = [];

function openServerClock(): BrowserServerClockSession.Port {
    const clock = createDefaultBrowserServerClockFixture();
    serverClocks.push(clock);
    return clock;
}

describe('Rallar director relay', () => {
    beforeEach(async () => {
        (await import('@shared-web/browser/connection/browser-transport-runtime.ts'))
            .browserTransportRuntime.shutdown('test-reset');
        resetDirectorTestDoubles();
    });

    it('appoints the current SPA session as room director', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const snapshot = createDirectorGroupSnapshot();
        mockGroupSnapshot(snapshot);
        mocks.appointStateGroupDirector.mockImplementation(
            async (input) => {
                const appointment = {
                    version: 1,
                    mode: 'appointed-spa',
                    sessionId: 'session-1',
                    principalId: 'principal-1',
                    epoch: 1,
                    appointedAtEpochMs: Date.now(),
                    heartbeatTtlMs: input.request.heartbeatTtlMs ?? 5_000
                };
                const updated = {
                    ...snapshot,
                    group: {
                        ...snapshot.group,
                        metadata: {
                            ...snapshot.group.metadata,
                            rallarDirector: appointment
                        }
                    }
                };
                mockGroupSnapshot(updated);
                return updated;
            }
        );

        const status = await createRallarFacade().director.appoint('room-1', {
            heartbeatTtlMs: 1_000
        });

        expect(mocks.appointStateGroupDirector).toHaveBeenCalledWith(
            expect.objectContaining({
                groupId: 'room-1',
                request: expect.objectContaining({ heartbeatTtlMs: 1_000 }),
                principalId: 'principal-1',
                sessionId: 'session-1',
                scope: expect.objectContaining({
                    applicationId: 'app-1',
                    workspaceId: 'workspace-1'
                }),
                policies: expect.any(Object)
            })
        );
        expect(status).toMatchObject({
            role: 'director',
            state: 'fresh',
            isDirector: true,
            isFresh: true,
            active: true
        });
    });

    it('lets the room owner appoint their new session after logout and rejoin', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const created = createDirectorGroupSnapshot();
        const rejoinSession = {
            ...mocks.ctx.session,
            sessionId: 'session-2',
            accessToken: 'token-2'
        };
        let rejoined: GroupSnapshot = {
            ...created,
            activeSessions: [
                {
                    ...created.activeSessions[0],
                    sessionId: rejoinSession.sessionId,
                    principalId: rejoinSession.clientId,
                    generationId: 'generation-session-2',
                    generationVersion: 2,
                    connectedAtEpochMs: 2,
                    lastHeartbeatAtEpochMs: 2,
                    expiresAtEpochMs: 61_000
                }
            ],
            onlineMemberCount: 1
        };
        mockGroupSnapshot(created);
        mocks.createAndJoinStateGroup.mockResolvedValueOnce(created);
        mocks.joinStateGroup.mockImplementationOnce(async (input) => {
            rejoined = {
                ...rejoined,
                activeSessions: rejoined.activeSessions.map((presence) => ({
                    ...presence,
                    generationId: input.generationId,
                    connectionGenerationId: input.connectionGenerationId,
                    expiresAtEpochMs: Date.now() + 120_000
                }))
            };
            mockGroupSnapshot(rejoined);
            return rejoined;
        });
        mocks.appointStateGroupDirector.mockImplementationOnce(
            async (input) => {
                const appointment = {
                    version: 1,
                    mode: 'appointed-spa',
                    sessionId: input.sessionId,
                    principalId: input.principalId,
                    epoch: 1,
                    appointedAtEpochMs: Date.now(),
                    heartbeatTtlMs: input.request.heartbeatTtlMs ?? 5_000
                };
                const updated = {
                    ...rejoined,
                    group: {
                        ...rejoined.group,
                        metadata: {
                            ...rejoined.group.metadata,
                            rallarDirector: appointment
                        }
                    }
                };
                mockGroupSnapshot(updated);
                expect(input.principalId).toBe(rejoinSession.clientId);
                expect(input.sessionId).toBe(rejoinSession.sessionId);
                return updated;
            }
        );

        const facade = createRallarFacade();
        await facade.rooms.createAndSwitch('Owner arena');
        await facade.auth.logout();
        mocks.readSession.mockReturnValue(rejoinSession);
        mocks.initialiseApiMiddleware.mockResolvedValue({
            ...mocks.ctx,
            session: rejoinSession
        });
        await facade.rooms.enter('room-1');

        const status = await facade.director.appoint('room-1', {
            heartbeatTtlMs: 1_000
        });

        expect(status).toMatchObject({
            role: 'director',
            state: 'fresh',
            isDirector: true,
            isFresh: true,
            appointment: {
                sessionId: 'session-2',
                principalId: 'principal-1',
                epoch: 1,
                heartbeatTtlMs: 1_000
            }
        });
    });

    it.each(
        [
            { command: 'intent', typeId: 'game.intent' },
            { command: 'sync request', typeId: 'game.sync-request' }
        ] as const
    )(
        'sends a director $command as one command to the room\'s leader whose WS fallback keeps its msgId',
        async ({ command, typeId }) => {
            vi.useFakeTimers();
            vi.setSystemTime(Date.now());
            const { createRallarFacade } = await import(
                '@shared-web/browser/rallar.ts'
            );
            mockGroupSnapshot(createDirectorGroupSnapshot({
                sessionId: 'director-session',
                principalId: 'director-principal',
                epoch: 2,
                appointedAtEpochMs: Date.now(),
                heartbeatTtlMs: 60_000
            }));
            mockRtcNoRoute();
            const facade = createRallarFacade();
            await facade.connect();
            const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
                roomId: 'room-1',
                topicId: 'app.game.director',
                intentTypeId: 'game.intent',
                outputTypeId: 'game.output',
                syncRequestTypeId: 'game.sync-request',
                heartbeatIntervalMs: 60_000
            });

            const sending = command === 'intent'
                ? relay.sendIntent({ move: 'left' })
                : relay.requestSync({ reason: 'late-join' });
            await vi.advanceTimersByTimeAsync(30_000);
            const result = await sending;
            relay.stop();

            const isCommand = (message: ALMessage) => message.payload.typeId === typeId;
            const rtcCommands = mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isCommand);
            const wsCommands = mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isCommand);
            expect(rtcCommands).toHaveLength(1);
            expect(wsCommands.map((message) => message.id.msgId)).toEqual(
                rtcCommands.map((message) => message.id.msgId)
            );
            expect(wsCommands[0]).toMatchObject({
                id: { msgId: result.receipt?.msgId },
                route: { topicId: 'app.game.director', contextId: 'room-1' },
                targets: {
                    mode: 'multicast',
                    groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' }
                },
                delivery: { reliability: 'at-least-once', ack: 'group-leader' }
            });
            // The mocked carriers deliver no receipt, so the command must not read as sent.
            expect(result).toMatchObject({
                status: 'failed',
                receipt: expect.objectContaining({ typeId }),
                reason: expect.stringMatching(/deadline/i)
            });
            expect(result.rtc).toBeUndefined();
            expect(result.ws).toBeUndefined();
        }
    );

    it('sends a director intent that claims its resource as one exclusive command over WS alone, with no RTC leg', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.now());
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'director-session',
            principalId: 'director-principal',
            epoch: 2,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });

        const sending = relay.sendIntent({ move: 'left' }, { resourceId: 'pickup-1', ttlMs: 4_000 });
        await vi.advanceTimersByTimeAsync(4_000);
        const result = await sending;
        relay.stop();

        const isIntent = (message: ALMessage) => message.payload.typeId === 'game.intent';
        const wsIntents = mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isIntent);
        const rtcIntents = mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isIntent);
        expect(wsIntents).toHaveLength(1);
        expect(rtcIntents).toEqual([]);
        expect(wsIntents[0]).toMatchObject({
            id: { msgId: result.receipt?.msgId },
            route: { topicId: 'app.game.director', contextId: 'room-1', resourceId: 'pickup-1' },
            targets: { groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' } },
            delivery: { reliability: 'at-least-once', ack: 'group-leader', ownership: 'exclusive' }
        });
        expect(wsIntents[0]?.constraints?.expiresAtMs).toBe(wsIntents[0].id.ts + 4_000);
        expect(result.status).toBe('failed');
        expect(result.receipt?.lifecycle().evidence).toMatchObject({ attempts: [], carrierFallback: undefined });
    });

    it('gives an intent that claims nothing the lifetime its caller names, and stops waiting for the director then', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.now());
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'director-session',
            principalId: 'director-principal',
            epoch: 2,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        mockRtcNoRoute();
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });

        const sending = relay.sendIntent({ move: 'left' }, { ttlMs: 1_500 });
        await vi.advanceTimersByTimeAsync(1_500);
        const result = await sending;
        relay.stop();

        const isIntent = (message: ALMessage) => message.payload.typeId === 'game.intent';
        const rtcIntents = mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isIntent);
        const wsIntents = mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mock.calls.map(([message]) => message).filter(isIntent);
        expect(rtcIntents).toHaveLength(1);
        expect(wsIntents.map((message) => message.id.msgId)).toEqual([rtcIntents[0]?.id.msgId]);
        for (const intent of [...rtcIntents, ...wsIntents]) {
            expect(intent.constraints?.expiresAtMs).toBe(intent.id.ts + 1_500);
            expect(intent.delivery).toMatchObject({ reliability: 'at-least-once', ack: 'group-leader' });
            expect(intent.delivery?.ownership).not.toBe('exclusive');
        }
        expect(result.status).toBe('failed');
    });

    it('delivers RTC director commands to the director\'s handlers', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const rtcInbox = captureRtcInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const intents: DirectorMove[] = [];
        const syncRequests: RallarMessagePayload[] = [];
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            syncRequestTypeId: 'game.sync-request',
            heartbeatIntervalMs: 60_000,
            onIntent: (message) => {
                intents.push(message.data);
            },
            onSyncRequest: (message) => {
                syncRequests.push(message.data);
            }
        });
        await facade.connect();

        await rtcInbox.get('game.intent')?.onMessage(
            toDirectorCommand('game.intent', { move: 'left' }),
            toResourceEntry('game.intent', {})
        );
        await rtcInbox.get('game.sync-request')?.onMessage(
            toDirectorCommand('game.sync-request', { reason: 'late-join' }),
            toResourceEntry('game.sync-request', {})
        );
        relay.stop();

        expect(intents).toEqual([{ move: 'left' }]);
        expect(syncRequests).toEqual([{ reason: 'late-join' }]);
    });

    it('routes a command stamped with an earlier appointment epoch to the successor director, since its carrier addressed the director at admission', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const rtcInbox = captureRtcInbox();
        const wsInbox = captureWsInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const received: string[] = [];
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            syncRequestTypeId: 'game.sync-request',
            heartbeatIntervalMs: 60_000,
            onIntent: (message) => {
                received.push(`${message.transport}:intent:${message.envelope.epoch}`);
            },
            onSyncRequest: (message) => {
                received.push(`${message.transport}:sync-request:${message.envelope.epoch}`);
            }
        });
        await facade.connect();

        await rtcInbox.get('game.intent')?.onMessage(
            toDirectorCommandAtEpoch('game.intent', { move: 'left' }, 2),
            toResourceEntry('game.intent', {})
        );
        await wsInbox.deliver(toDirectorCommandAtEpoch('game.sync-request', { reason: 'late-join' }, 1));
        relay.stop();

        expect(received).toEqual(['rtc:intent:2', 'ws:sync-request:1']);
    });

    it.each(
        [
            { case: 'a later appointment epoch than the local one', directorSessionId: 'session-1', commandEpoch: 4 },
            { case: 'an earlier epoch to a session that is not the director', directorSessionId: 'director-session', commandEpoch: 2 }
        ] as const
    )('drops a director command stamped with $case', async ({ directorSessionId, commandEpoch }) => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const wsInbox = captureWsInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: directorSessionId,
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const intents: DirectorMove[] = [];
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000,
            onIntent: (message) => {
                intents.push(message.data);
            }
        });
        await facade.connect();

        await wsInbox.deliver(toDirectorCommandAtEpoch('game.intent', { move: 'left' }, commandEpoch));
        relay.stop();

        expect(intents).toEqual([]);
    });

    it('delivers a director command that arrives over the WS fallback leg to onIntent once', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const wsInbox = captureWsInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const intents: DirectorMove[] = [];
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000,
            onIntent: (message) => {
                intents.push(message.data);
            }
        });
        await facade.connect();

        const foreign = toDirectorCommand('game.intent', { move: 'foreign' });
        await wsInbox.deliver({
            ...foreign,
            id: { ...foreign.id, msgId: 'foreign-workspace-request' },
            targets: {
                mode: 'unicast',
                toPeerId: 'session-1',
                groupRef: {
                    applicationId: 'app-1',
                    workspaceId: 'other-workspace',
                    groupId: 'room-1'
                }
            }
        });
        await wsInbox.deliver(toDirectorCommand('game.intent', { move: 'left' }));
        relay.stop();

        expect(intents).toEqual([{ move: 'left' }]);
    });

    it('hands a command that arrives on both lanes to the relay once, as the tab runs each message at most once', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        const wsInbox = captureWsInbox();
        const rtcInbox = captureRtcInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const received: string[] = [];
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000,
            onIntent: (message) => {
                received.push(`${message.transport}:${message.data.move}`);
            }
        });
        await facade.connect();
        const command = toDirectorCommand('game.intent', { move: 'left' });

        await rtcInbox.get('game.intent')?.onMessage(command, toResourceEntry('game.intent', {}));
        await wsInbox.deliver(command);
        relay.stop();

        expect(received).toEqual(['rtc:left']);
    });

    it('refuses a director intent to a stale appointment without putting it on either carrier', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(10_000);
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'director-session',
            principalId: 'director-principal',
            epoch: 2,
            appointedAtEpochMs: 1,
            heartbeatTtlMs: 5
        }));
        const carried: string[] = [];
        const refuseCarrier = async (message: ALMessage): Promise<never> => {
            carried.push(message.payload.typeId);
            throw new Error('A stale director intent must not reach a carrier.');
        };
        mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mockImplementation(refuseCarrier);
        mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(refuseCarrier);
        const relay = createRallarFacade().director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });

        const result = await relay.sendIntent({ move: 'left' });
        relay.stop();

        expect(result).toEqual({
            status: 'stale-director',
            reason: 'The appointed director is stale or inactive.'
        });
        expect(carried).not.toContain('game.intent');
    });

    it('can disable periodic director snapshots while keeping explicit sync snapshots', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.now());
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        mockRtcNoRoute();
        const enqueuedWsTypeIds: string[] = [];
        mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(
            async (message) => {
                enqueuedWsTypeIds.push(message.payload.typeId);
                return {
                    status: 'enqueued',
                    verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
                    message,
                    entries: [],
                    trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                };
            }
        );
        const relay = createRallarFacade().director.createRelay<DirectorMove, DirectorAcknowledgement, DirectorSnapshot>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000,
            snapshotTypeId: 'game.snapshot',
            snapshotIntervalMs: false,
            readSnapshot: () => ({ revision: 1 })
        });

        await vi.advanceTimersByTimeAsync(5_000);
        expect(enqueuedWsTypeIds).not.toContain('game.snapshot');

        await relay.sendSnapshot();
        relay.stop();

        expect(enqueuedWsTypeIds).toContain('game.snapshot');
    });

    it('publishes host liveness through the room WebSocket without a second RTC heartbeat', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });
        mockWebSocketOpen(true);
        const result = await relay.sendHeartbeat();
        expect(result.status).toBe('sent');
        expect(result.ws?.lifecycle().state).toBe('queued');
        expect(result.rtc).toBeUndefined();
        relay.stop();
    });

    it('keeps host liveness on RTC while the connected room WebSocket is down', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });
        mockWebSocketOpen(false);
        const result = await relay.sendHeartbeat();
        relay.stop();

        expect(result.status).toBe('sent');
        expect(result.rtc?.lifecycle().state).toBe('queued');
        expect(result.ws).toBeUndefined();
    });

    it('reports a heartbeat failed when RTC has no route and the room WebSocket is down', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        mockRtcNoRoute();
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });
        mockWebSocketOpen(false);
        const result = await relay.sendHeartbeat();
        relay.stop();

        expect(result.status).toBe('failed');
        expect(result.rtc?.lifecycle().state).toBe('failed');
        expect(result.ws).toBeUndefined();
    });

    it('falls back to WS when director room RTC output has no remote route', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        mockRtcNoRoute();
        const wsMessages = captureWsOutbox();
        const relay = createRallarFacade().director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });

        const result = await relay.sendOutput({ ok: true });
        relay.stop();

        expect(result).toEqual({ status: 'sent', receipt: expect.objectContaining({ typeId: 'game.output' }) });
        expect(result.receipt?.lifecycle()).toMatchObject({ state: 'queued', ackMode: 'none' });
        const outputs = wsMessages.filter((message) => message.payload.typeId === 'game.output');
        expect(outputs).toHaveLength(1);
        expect(outputs[0]).toMatchObject({
            id: { msgId: result.receipt?.msgId },
            targets: { mode: 'multicast' },
            delivery: { reliability: 'best-effort', ack: 'none' }
        });
    });

    it('sends a receipt output as one room multicast that falls back to WS without a second message', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        mockRtcNoRoute();
        const wsMessages = captureWsOutbox();
        const relay = createRallarFacade().director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 60_000
        });

        const result = await relay.sendOutput({ ok: true }, { ack: 'all-logical-recipients' });
        relay.stop();

        expect(result).toEqual({ status: 'sent', receipt: expect.objectContaining({ typeId: 'game.output' }) });
        expect(result.receipt?.lifecycle()).toMatchObject({ state: 'queued', ackMode: 'all-logical-recipients' });
        const outputs = wsMessages.filter((message) => message.payload.typeId === 'game.output');
        expect(outputs).toHaveLength(1);
        expect(outputs[0]).toMatchObject({
            id: { msgId: result.receipt?.msgId },
            targets: { mode: 'multicast' },
            delivery: { reliability: 'at-least-once', ack: 'all-logical-recipients' }
        });
    });

    it('clears relay timers even when a message subscription cleanup throws', async () => {
        vi.useFakeTimers();
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const subscribe = facade.messages.ws.onMessage.bind(facade.messages.ws);
        vi.spyOn(facade.messages.ws, 'onMessage').mockImplementation((selector, listener) => {
            const unsubscribe = subscribe(selector, listener);
            return () => {
                unsubscribe();
                throw new Error('message cleanup failed');
            };
        });
        const timersBefore = vi.getTimerCount();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 1_000,
            snapshotIntervalMs: 2_000,
            readSnapshot: () => ({ ok: true })
        });
        try {
            expect(vi.getTimerCount()).toBe(timersBefore + 2);
            expect(() => relay.stop()).toThrow(AggregateError);
            expect(vi.getTimerCount()).toBe(timersBefore);
            expect(() => relay.stop()).not.toThrow();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('hears the room\'s director again after an outage ended the page\'s connection and it connected again', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const wsInbox = captureWsInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-2',
            principalId: 'principal-2',
            epoch: 4,
            appointedAtEpochMs: Date.now() - 60_000,
            heartbeatTtlMs: 5_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatTypeId: 'game.heartbeat',
            heartbeatIntervalMs: 60_000
        });
        await serverClocks.at(-1)?.close();
        await facade.connect();
        const staleBefore = relay.status().isFresh;

        await wsInbox.deliver(toDirectorCommandAtEpoch('game.heartbeat', { sessionId: 'session-2', epoch: 4 }, 4));

        expect(staleBefore).toBe(false);
        expect(relay.status().isFresh).toBe(true);
        relay.stop();
    });

    it('keeps a Rallar Game match hearing its director after an outage ended the page\'s connection', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const { createRallarGameMatch } = await import('@shared-web/game/mod.ts');
        const { configureClientCoMemberViewRepository } = await import('@shared-web/browser/state-cache/client-co-member-views-repository.ts');
        configureClientCoMemberViewRepository({ ttlMs: 60_000 });
        const wsInbox = captureWsInbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-2',
            principalId: 'principal-2',
            epoch: 4,
            appointedAtEpochMs: Date.now() - 60_000,
            heartbeatTtlMs: 5_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        const match = createRallarGameMatch({
            rallar: facade,
            nowEpochMs: Date.now,
            protocol: 'test.game.v1',
            topicId: 'app.game.director',
            typeIds: { heartbeat: 'game.heartbeat' },
            roomId: 'room-1'
        });
        onTestFinished(() => match.stop());
        await match.start();
        await serverClocks.at(-1)?.close();
        await facade.connect();
        const beforeHeartbeat = match.status().directorIsFresh;

        await wsInbox.deliver(toDirectorCommandAtEpoch('game.heartbeat', { sessionId: 'session-2', epoch: 4 }, 4));

        expect(beforeHeartbeat).toBe(false);
        expect(match.status().directorIsFresh).toBe(true);
    });

    it('keeps a director\'s relay silent while an outage left the page no connection, and resumes on the next one', async () => {
        vi.useFakeTimers();
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const wsMessages = captureWsOutbox();
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        await facade.connect();
        mockWebSocketOpen(true);
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatTypeId: 'game.heartbeat',
            heartbeatIntervalMs: 1_000
        });
        const readHeartbeats = () => wsMessages.filter((message) => message.payload.typeId === 'game.heartbeat').length;
        await serverClocks.at(-1)?.close();
        const connectionsBefore = serverClocks.length;

        await vi.advanceTimersByTimeAsync(3_500);
        const whileOut = { connections: serverClocks.length - connectionsBefore, heartbeats: readHeartbeats() };
        await facade.connect();
        await vi.advanceTimersByTimeAsync(2_000);

        expect(whileOut).toEqual({ connections: 0, heartbeats: 0 });
        expect(readHeartbeats()).toBe(2);
        relay.stop();
    });

    it.each([
        { hides: 'while it is connected', outageFirst: false },
        { hides: 'after an outage already ended its connection', outageFirst: true }
    ])('sends nothing into the room a page left by hiding $hides', async ({ outageFirst }) => {
        vi.useFakeTimers();
        const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
        vi.stubGlobal('document', page);
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const wsMessages = captureWsOutbox();
        mockLocalDirector();
        const facade = createRallarFacade();
        await facade.connect();
        mockWebSocketOpen(true);
        createMoveRelay(facade);
        const hide = () => {
            page.visibilityState = 'hidden';
            page.dispatchEvent(new Event('visibilitychange'));
        };

        if (outageFirst) {
            await serverClocks.at(-1)?.close();
            hide();
        }
        else {
            hide();
            await serverClocks.at(-1)?.close();
        }
        page.visibilityState = 'visible';
        await facade.connect();
        await vi.advanceTimersByTimeAsync(5_000);

        expect(wsMessages).toEqual([]);
    });

    it('stops a relay when the session disconnects after an outage already ended its connection', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mockLocalDirector();
        const facade = createRallarFacade();
        await facade.connect();
        const relay = createMoveRelay(facade);
        await serverClocks.at(-1)?.close();

        await facade.disconnect();

        expect(await relay.sendOutput({ ok: true })).toEqual({ status: 'no-director', reason: 'Auth session ended.' });
    });

    it('does not carry a relay over an outage into another session\'s login', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        mockLocalDirector();
        const facade = createRallarFacade();
        await facade.connect();
        const relay = createMoveRelay(facade);
        await serverClocks.at(-1)?.close();
        const next = { ...mocks.ctx.session, sessionId: 'session-9', accessToken: 'token-9' };
        mocks.loginToApi.mockResolvedValue(next);
        mocks.readSession.mockReturnValue(next);

        await facade.auth.login({ username: 'principal-9', password: 'password-9' });

        expect(await relay.sendIntent({ move: 'left' })).toEqual({ status: 'no-director', reason: 'Auth session ended.' });
    });

    it('hands another session that logged in after an outage nothing the relay of the earlier one hears', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const wsInbox = captureWsInbox();
        mockLocalDirector();
        const facade = createRallarFacade();
        await facade.connect();
        const heard: DirectorMove[] = [];
        createMoveRelay(facade, async (message) => {
            heard.push(message.data);
            return { ok: true };
        });
        await serverClocks.at(-1)?.close();
        const next = { ...mocks.ctx.session, sessionId: 'session-9', accessToken: 'token-9' };
        mocks.loginToApi.mockResolvedValue(next);
        await facade.auth.login({ username: 'principal-9', password: 'password-9' });
        mocks.readSession.mockReturnValue(next);
        mocks.initialiseApiMiddleware.mockResolvedValue({ ...mocks.ctx, session: next });
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-9',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        await facade.connect();

        await wsInbox.deliver(toDirectorCommand('game.intent', { move: 'left' }));

        expect(heard).toEqual([]);
    });

    it('opens no connection for the outputs of a command it was still handling when an outage ended the connection', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const wsInbox = captureWsInbox();
        mockLocalDirector();
        const facade = createRallarFacade();
        await facade.connect();
        const answer = Promise.withResolvers<DirectorAcknowledgement>();
        const relay = createMoveRelay(facade, () => answer.promise);
        const command = wsInbox.deliver(toDirectorCommand('game.intent', { move: 'left' }));
        await serverClocks.at(-1)?.close();
        const connectionsBefore = serverClocks.length;

        answer.resolve({ ok: true });
        await command;

        expect(serverClocks).toHaveLength(connectionsBefore);
        relay.stop();
    });

    it('stops director relay heartbeats when auth logs out', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.now());
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
            roomId: 'room-1',
            topicId: 'app.game.director',
            intentTypeId: 'game.intent',
            outputTypeId: 'game.output',
            heartbeatIntervalMs: 1_000
        });

        await facade.auth.logout();
        const postLogoutEffects: string[] = [];
        mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(
            async (message) => {
                postLogoutEffects.push(`ws:${message.payload.typeId}`);
                return {
                    status: 'enqueued',
                    verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
                    message,
                    entries: [],
                    trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                };
            }
        );
        mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mockImplementation(
            async (message) => {
                postLogoutEffects.push(`rtc:${message.payload.typeId}`);
                return {
                    status: 'enqueued',
                    verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
                    message,
                    entries: [],
                    trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                };
            }
        );
        mocks.initialiseApiMiddleware.mockImplementation(async () => {
            postLogoutEffects.push('middleware:init');
            return mocks.ctx;
        });
        await vi.advanceTimersByTimeAsync(5_000);

        expect(postLogoutEffects).toEqual([]);
    });

    it('rejects stale director relay handle sends after logout without reconnecting', async () => {
        const { createRallarFacade } = await import(
            '@shared-web/browser/rallar.ts'
        );
        mockGroupSnapshot(createDirectorGroupSnapshot({
            sessionId: 'session-1',
            principalId: 'principal-1',
            epoch: 3,
            appointedAtEpochMs: Date.now(),
            heartbeatTtlMs: 60_000
        }));
        const facade = createRallarFacade();
        const relay = facade.director.createRelay<DirectorMove, DirectorAcknowledgement, DirectorSnapshot>(
            {
                roomId: 'room-1',
                topicId: 'app.game.director',
                intentTypeId: 'game.intent',
                outputTypeId: 'game.output',
                heartbeatIntervalMs: 60_000,
                snapshotTypeId: 'game.snapshot',
                snapshotIntervalMs: false,
                readSnapshot: () => ({ revision: 1 })
            }
        );

        await facade.auth.logout();
        const postLogoutEffects: string[] = [];
        mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(
            async (message) => {
                postLogoutEffects.push(`ws:${message.payload.typeId}`);
                return {
                    status: 'enqueued',
                    verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
                    message,
                    entries: [],
                    trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                };
            }
        );
        mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mockImplementation(
            async (message) => {
                postLogoutEffects.push(`rtc:${message.payload.typeId}`);
                return {
                    status: 'enqueued',
                    verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
                    message,
                    entries: [],
                    trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                };
            }
        );
        mocks.initialiseApiMiddleware.mockImplementation(async () => {
            postLogoutEffects.push('middleware:init');
            return mocks.ctx;
        });

        const results = await Promise.all([
            relay.sendHeartbeat(),
            relay.sendOutput({ ok: true }),
            relay.sendSnapshot({ revision: 2 }),
            relay.sendIntent({ move: 'dash' }),
            relay.requestSync({ reason: 'late-join' })
        ]);

        expect(results.every((result) => result.status === 'no-director')).toBe(true);
        expect(results.every((result) => result.reason === 'Auth session ended.')).toBe(true);
        expect(postLogoutEffects).toEqual([]);
    });
});

/** The room whose director is the session the page runs as. */
function mockLocalDirector(): void {
    mockGroupSnapshot(createDirectorGroupSnapshot({
        sessionId: 'session-1',
        principalId: 'principal-1',
        epoch: 3,
        appointedAtEpochMs: Date.now(),
        heartbeatTtlMs: 60_000
    }));
}

function createMoveRelay(
    facade: Pick<RallarFacade, 'director'>,
    onIntent?: (message: RallarDirectorRelayMessage<DirectorMove>) => Promise<DirectorAcknowledgement>
): RallarDirectorRelayHandle<DirectorMove, DirectorAcknowledgement> {
    return facade.director.createRelay<DirectorMove, DirectorAcknowledgement>({
        roomId: 'room-1',
        topicId: 'app.game.director',
        intentTypeId: 'game.intent',
        outputTypeId: 'game.output',
        heartbeatIntervalMs: 1_000,
        onIntent
    });
}

function resetDirectorTestDoubles(): void {
    vi.clearAllMocks();
    vi.useRealTimers();
    resetDirectorRepositoryAndSessionDoubles();
    resetDirectorRtcDoubles();
    resetDirectorWsDoubles();
    resetDirectorApiDoubles();
}

function resetDirectorRepositoryAndSessionDoubles(): void {
    mocks.findClientStateSnapshotByPrincipalId.mockReturnValue(undefined);
    mocks.getAllClientStateSnapshots.mockReturnValue([]);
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
    mocks.appointStateGroupDirector.mockRejectedValue(
        new Error('director appointment not mocked')
    );
}

function resetDirectorRtcDoubles(): void {
    mocks.webRtcConnectionService.peerIdsWithNoReconnectableLanes
        .mockReturnValue([]);
    mocks.webRtcConnectionService.knownPeerIds.mockReturnValue([]);
    mocks.webRtcConnectionService.activePeerIds.mockReturnValue([]);
    mocks.webRtcConnectionService.readyPeerIdsForLane.mockReturnValue([]);
    mocks.webRtcConnectionService.ensurePeerConnectionStarted.mockImplementation(
        (peerId: string): WebRtcConnectionService.PeerConnectionResult =>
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
    mocks.webRtcConnectionService.onRtcPeerLifecycleDo.mockImplementation(
        () => mocks.ctx.middleware.webRtcConnectionService
    );
    mocks.webRtcConnectionService.readPeer.mockReturnValue(undefined);
    mocks.webRtcConnectionService.removeRtcPeerLifecycleById.mockReturnValue(true);
    mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mockImplementation(
        async (message) => ({
            status: 'enqueued',
            verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        })
    );
    mocks.rtcRxStreamer.onInboxMessageDo.mockReturnValue(
        mocks.ctx.middleware.rtcRxStreamer
    );
    mocks.rtcRxStreamer.removeInboxMessageCallback.mockReturnValue(true);
}

interface WsInboxDouble {
    deliver(message: ALMessage): Promise<void>;
}

function captureRtcInbox(): Map<string, Parameters<typeof mocks.rtcRxStreamer.onInboxMessageDo>[1]> {
    const rtcInbox = new Map<string, Parameters<typeof mocks.rtcRxStreamer.onInboxMessageDo>[1]>();
    mocks.rtcRxStreamer.onInboxMessageDo.mockImplementation((typeId, callback) => {
        rtcInbox.set(typeId, callback);
        return mocks.ctx.middleware.rtcRxStreamer;
    });
    return rtcInbox;
}

/** What the room WebSocket admits, in order; each is admitted durable. */
function captureWsOutbox(): ALMessage[] {
    const wsMessages: ALMessage[] = [];
    mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(async (message) => {
        wsMessages.push(message);
        return {
            status: 'enqueued',
            verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        };
    });
    return wsMessages;
}

function captureWsInbox(): WsInboxDouble {
    const callbacks = new Map<string, Parameters<typeof mocks.webSocketQueueBox.onAnyInboxMessageDo>[1]>();
    mocks.webSocketQueueBox.onAnyInboxMessageDo.mockImplementation((id, callback) => {
        callbacks.set(id, callback);
        return mocks.ctx.middleware.webSocketQueueBox;
    });
    mocks.webSocketQueueBox.removeAnyInboxMessageCallback.mockImplementation((id) => callbacks.delete(id));
    return {
        deliver: async (message) => {
            for (const callback of callbacks.values()) {
                await callback.onMessage(message, toResourceEntry(message.payload.typeId, {}));
            }
        }
    };
}

function toDirectorCommand(typeId: string, payload: object): ALMessage {
    return toDirectorCommandAtEpoch(typeId, payload, 3);
}

function toDirectorCommandAtEpoch(typeId: string, payload: object, epoch: number): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'session-2',
            route: newALRoute('app.game.director', 'room-1', `${typeId}-1`),
            toPeerId: 'session-1',
            typeId,
            resource: {
                protocol: 'rallar.director.relay.v1',
                topicId: 'app.game.director',
                typeId,
                roomId: 'room-1',
                epoch,
                sentAtEpochMs: Date.now(),
                payload
            },
            options: { groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' } }
        }
    );
}

function mockWebSocketOpen(isOpen: boolean): void {
    const health = mocks.webSocketQueueBox.readHealth();
    mocks.webSocketQueueBox.readHealth.mockReturnValue({ ...health, readyState: isOpen ? 'open' : 'connecting', isOpen });
}

function mockRtcNoRoute(): void {
    mocks.rtcRxStreamer.enqueueOutboxIfAbsent.mockImplementation(
        async (message) => ({
            status: 'no-route',
            verdict: { kind: 'unroutable' as const, reason: 'no-route' as const, detail: `No outbound transport route for message ${message.id.msgId}` },
            message,
            entries: [],
            reason: `No outbound transport route for message ${message.id.msgId}`,
            trackedReceiptAlgo: 'none'
        })
    );
}

function resetDirectorWsDoubles(): void {
    mocks.webSocketQueueBox.enqueueOutboxIfAbsent.mockImplementation(
        async (message) => ({
            status: 'enqueued',
            verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        })
    );
    mocks.webSocketQueueBox.onAnyInboxMessageDo.mockReturnValue(
        mocks.ctx.middleware.webSocketQueueBox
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
        mocks.webSocket.close(code, reason);
        return Promise.resolve();
    });
    mocks.webSocket.onWebsocketCallbacksDo.mockReturnValue(
        mocks.ctx.middleware.webSocketQueueBox.socket
    );
    mocks.webSocket.removeWebsocketCallbackById.mockReturnValue(true);
}

function resetDirectorApiDoubles(): void {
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
}

function mockGroupSnapshot(snapshot: GroupSnapshot): void {
    mockGroupSnapshots([snapshot]);
}

function mockGroupSnapshots(snapshots: readonly GroupSnapshot[]): void {
    mocks.getAllGroupStateSnapshots.mockImplementation(() => [...snapshots]);
    mocks.findGroupStateSnapshotByRef.mockImplementation((ref) =>
        snapshots.find((snapshot) =>
            snapshot.group.groupId === ref.groupId &&
            snapshot.group.applicationId === ref.applicationId &&
            snapshot.group.workspaceId === ref.workspaceId
        )
    );
    mocks.findFirstGroupStateSnapshotRefSessionIdIsIn.mockImplementation((sessionId) =>
        snapshots.find((snapshot) => snapshot.activeSessions.some((session) => session.sessionId === sessionId))?.group
    );
}

function mockGroupRepositoryMissing(): void {
    mocks.getAllGroupStateSnapshots.mockReturnValue([]);
    mocks.findGroupStateSnapshotByRef.mockReturnValue(undefined);
    mocks.findFirstGroupStateSnapshotRefSessionIdIsIn.mockReturnValue(undefined);
}

// Its tests change the stored session between them, as new pages would; each starts as a fresh tab (D1135).
afterEach(endPageTabSession);
