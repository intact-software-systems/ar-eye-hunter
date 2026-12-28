import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { browserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type * as MiddlewareModule from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarRealtimeListener } from '@shared-web/browser/rallar-realtime-facade.ts';
import type * as StateCacheLifecycleModule from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type * as AuthModule from '@shared/api/auth.ts';
import type * as ClientStateSnapshotsRepositoryModule from '@shared/repository/client-state-snapshots-repository.ts';
import type * as GroupStateSnapshotsRepositoryModule from '@shared/repository/group-state-snapshots-repository.ts';
import type * as OverlaysRepositoryModule from '@shared/repository/overlays-repository.ts';
import { configureOverlayRepositories, setCurrentAcceptedServerOverlayById } from '@shared/repository/overlays-repository.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createRoomTransportFixture, type RoomTransportFixture } from './create-room-transport-fixture.ts';
import { createNativeRealtimeLaneFixture, type NativeRealtimeLaneFixture } from './native-realtime-lane-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const mocks = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import('../api-middleware-test-double.ts');
    const context = createDefaultApiMiddlewareTestDouble({ middleware: { webRtcOverlayMulticastManager: { replacedLayoutOverlapMs: 15_000 } } });
    return {
        context,
        findAcceptedOverlayById: vi.fn<typeof OverlaysRepositoryModule.findAcceptedOverlayById>(),
        hydrateStateCache: vi.fn<typeof StateCacheLifecycleModule.browserStateCacheLifecycle.hydrate>(async () => {}),
        initialiseApiMiddleware: vi.fn<(options: MiddlewareModule.MiddlewareInitOptions) => Promise<ApiMiddleware>>(async () => context),
        onCacheChange: vi.fn<typeof StateCacheLifecycleModule.browserStateCacheLifecycle.onChange>(() => vi.fn()),
        readSession: vi.fn<typeof AuthModule.readSession>(() => context.session),
        findClientStateSnapshotByPrincipalId: vi.fn<typeof ClientStateSnapshotsRepositoryModule.findClientStateSnapshotByPrincipalId>(),
        getAllClientStateSnapshots: vi.fn<typeof ClientStateSnapshotsRepositoryModule.getAllClientStateSnapshots>(() => []),
        findFirstGroupStateSnapshotRefSessionIdIsIn: vi.fn<typeof GroupStateSnapshotsRepositoryModule.findFirstGroupStateSnapshotRefSessionIdIsIn>(),
        findGroupStateSnapshotByRef: vi.fn<typeof GroupStateSnapshotsRepositoryModule.findGroupStateSnapshotByRef>(),
        getAllGroupStateSnapshots: vi.fn<typeof GroupStateSnapshotsRepositoryModule.getAllGroupStateSnapshots>(() => [])
    };
});

const connection = vi.mocked(mocks.context.middleware.webRtcConnectionService);

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(import('@shared-web/browser/connection/initialise-browser-middleware.ts'), (): Partial<typeof MiddlewareModule> => ({
    initialiseMiddleware: createInitialiseMiddlewareDouble(async (_session, _topic, options) => ({
        middleware: (await mocks.initialiseApiMiddleware(options)).middleware,
        rtcCaptureReceipt,
        serverClock: createDefaultBrowserServerClockFixture(),
        checkpoints: []
    }))
}));
vi.mock(import('@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts'), (): Partial<typeof StateCacheLifecycleModule> => ({
    browserStateCacheLifecycle: {
        hydrate: mocks.hydrateStateCache,
        onChange: mocks.onCacheChange,
        initialise: vi.fn(),
        cancelSnapshotAssemblies: vi.fn(() => undefined)
    }
}));
vi.mock(import('@shared/api/auth.ts'), (): Partial<typeof AuthModule> => ({
    clearSession: vi.fn(),
    isLoggedIn: vi.fn(() => true),
    readSession: mocks.readSession,
    writeSession: vi.fn()
}));
vi.mock(import('@shared/repository/client-state-snapshots-repository.ts'), (): Partial<typeof ClientStateSnapshotsRepositoryModule> => ({
    findClientStateSnapshotByPrincipalId: mocks.findClientStateSnapshotByPrincipalId,
    getAllClientStateSnapshots: mocks.getAllClientStateSnapshots
}));
vi.mock(import('@shared/repository/group-state-snapshots-repository.ts'), (): Partial<typeof GroupStateSnapshotsRepositoryModule> => ({
    findFirstGroupStateSnapshotRefSessionIdIsIn: mocks.findFirstGroupStateSnapshotRefSessionIdIsIn,
    findGroupStateSnapshotByRef: mocks.findGroupStateSnapshotByRef,
    getAllGroupStateSnapshots: mocks.getAllGroupStateSnapshots
}));

vi.mock(import('@shared/repository/overlays-repository.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    findAcceptedOverlayById: mocks.findAcceptedOverlayById
}));

let roomVersion = 0;

installFakeBroadcastChannelPerTest();

afterEach(() => {
    browserTransportRuntime.shutdown();
});

beforeEach(() => {
    vi.clearAllMocks();
    roomVersion = 0;
    mocks.findAcceptedOverlayById.mockReturnValue(undefined);
    mocks.findClientStateSnapshotByPrincipalId.mockReturnValue(undefined);
    mocks.getAllClientStateSnapshots.mockReturnValue([]);
    mocks.findFirstGroupStateSnapshotRefSessionIdIsIn.mockReturnValue(undefined);
    mocks.findGroupStateSnapshotByRef.mockReturnValue(undefined);
    mocks.getAllGroupStateSnapshots.mockReturnValue([]);
    mocks.hydrateStateCache.mockResolvedValue(undefined);
    mocks.initialiseApiMiddleware.mockResolvedValue(mocks.context);
    mocks.readSession.mockReturnValue(mocks.context.session);
    connection.activePeerIds.mockReturnValue([]);
    connection.knownPeerIds.mockReturnValue([]);
    connection.readyPeerIdsForLane.mockReturnValue([]);
    connection.readPeer.mockReturnValue(undefined);
    connection.ensurePeerLaneOpen.mockImplementation(async (peerId, laneId = 'reliable') => ({
        status: 'no-lane',
        peerId,
        laneId,
        error: new Error('No lane installed for this test')
    }));
});

interface PositionUpdate {
    readonly x: number;
}

describe('Rallar room realtime channel', () => {
    it('waits for a room lane and sends JSON only to ready room peers', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        const slow = await createNativeRealtimeLaneFixture('peer-slow', 'motion', { open: false });
        const sendJson = vi.spyOn(ready.channel, 'sendJson');
        mockRoomMembers(['session-1', 'peer-ready', 'peer-slow']);
        connection.knownPeerIds.mockReturnValue(['peer-ready', 'peer-slow']);
        connection.activePeerIds.mockReturnValue(['peer-ready']);
        connection.readPeer.mockImplementation((peerId) => peerId === 'peer-ready' ? ready.peer : peerId === 'peer-slow' ? slow.peer : undefined);
        connection.ensurePeerLaneOpen.mockImplementation(async (peerId, laneId = 'motion') => {
            if (peerId === 'peer-ready') {
                connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
                return { status: 'open', peerId, laneId, channel: ready.channel };
            }
            return { status: 'timeout', peerId, laneId, channel: slow.channel, error: new Error('timeout') };
        });

        const result = await createRallarFacade().realtime.room<PositionUpdate>({
            roomId: 'room-1',
            laneId: 'motion',
            waitTimeoutMs: 100,
            openTimeoutMs: 25
        }).send({ x: 1 }, { key: 'motion:peer-ready', maxAgeMs: 120 });

        expect(result.status).toBe('partial');
        expect(result.peerIds).toEqual(['peer-ready']);
        expect(result.readiness?.status).toBe('partial');
        expect(sendJson).toHaveBeenCalledWith({ x: 1 }, expect.objectContaining({ key: 'motion:peer-ready', maxAgeMs: 120 }));
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 1 })]);
        expect(slow.native.sent).toEqual([]);
        expect(connection.ensurePeerLaneOpen).toHaveBeenCalledWith('peer-ready', 'motion', expect.objectContaining({ timeoutMs: 100 }));
    });

    describe('after a layout replaced another', () => {
        afterEach(() => vi.useRealTimers());

        it('sends to the old neighbour at once, and to the new one as soon as its lane opens', async () => {
            const { lanes, channel, openNew } = await openAfterLayoutChange({ isNewOpen: false });

            const sending = channel.send({ x: 1 });
            await vi.waitUntil(() => lanes.old.native.sent.length > 0);
            expect(lanes.new.native.sent).toEqual([]);
            await openNew();

            expect(await sending).toMatchObject({ status: 'sent', peerIds: ['peer-new', 'peer-old'], desiredPeerIds: ['peer-new'] });
            expect([lanes.old.native.sent, lanes.new.native.sent]).toEqual([[JSON.stringify({ x: 1 })], [JSON.stringify({ x: 1 })]]);
        });

        it('sends the new neighbour only the newest value of a key that waited for it', async () => {
            const { lanes, channel, openNew } = await openAfterLayoutChange({ isNewOpen: false });

            const sends = [channel.send({ x: 1 }, { key: 'pose' }), channel.send({ x: 2 }, { key: 'pose' })];
            await vi.waitUntil(() => lanes.old.native.sent.length === 2);
            await openNew();
            await Promise.all(sends);

            expect(lanes.old.native.sent).toEqual([JSON.stringify({ x: 1 }), JSON.stringify({ x: 2 })]);
            expect(lanes.new.native.sent).toEqual([JSON.stringify({ x: 2 })]);
        });

        it('counts a send that only the old neighbour took as partial, and waits for no closed lane of an old one', async () => {
            const { lanes, channel } = await openAfterLayoutChange({ isNewOpen: false });

            expect(await channel.send({ x: 1 }, { waitForReady: false }))
                .toMatchObject({ status: 'partial', peerIds: ['peer-old'], desiredPeerIds: ['peer-new'] });
            await lanes.old.native.close();
            expect(await channel.send({ x: 2 }, { waitForReady: false })).toMatchObject({ status: 'not-ready', peerIds: [] });
        });

        it('sends to both while the old layout is served, and to the new neighbour alone after that', async () => {
            const { lanes, channel } = await openAfterLayoutChange({ isNewOpen: true });

            expect(await channel.send({ x: 1 })).toMatchObject({ status: 'sent', peerIds: ['peer-new', 'peer-old'] });
            vi.advanceTimersByTime(7_500);
            expect(await channel.send({ x: 2 })).toMatchObject({ status: 'sent', peerIds: ['peer-new'] });
            expect(lanes.old.native.sent).toEqual([JSON.stringify({ x: 1 })]);
        });
    });

    describe('a send an old neighbour took while the room changed again', () => {
        afterEach(() => vi.useRealTimers());

        it('reads halted once the room has halted', async () => {
            const { lanes, channel, openNew } = await openAfterLayoutChange({ isNewOpen: false });

            const sending = channel.send({ x: 1 });
            await vi.waitUntil(() => lanes.old.native.sent.length > 0);
            const fixture = mockRoomMembers(['session-1', 'peer-old', 'peer-new'], ['peer-new']);
            mockRoomTransport({ ...fixture, snapshot: { ...fixture.snapshot, group: { ...fixture.snapshot.group, transportState: 'halted' } } });
            await openNew();

            expect(await sending).toMatchObject({ status: 'halted', peerIds: ['peer-old'] });
        });

        it('reads sent, with no reason, once the old neighbour is the layout\'s only one again', async () => {
            const { lanes, channel, openNew } = await openAfterLayoutChange({ isNewOpen: false });

            const sending = channel.send({ x: 1 });
            await vi.waitUntil(() => lanes.old.native.sent.length > 0);
            const { acceptedOverlay } = mockRoomMembers(['session-1', 'peer-old', 'peer-new'], ['peer-old']);
            setCurrentAcceptedServerOverlayById(acceptedOverlay.overlayId, acceptedOverlay);
            await openNew();
            const result = await sending;

            expect([result.status, result.peerIds, result.reason]).toEqual(['sent', ['peer-old'], undefined]);
            expect(lanes.old.native.sent).toHaveLength(1);
        });
    });

    it('preserves room send defaults and applies explicit per-send overrides', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion', { flowControl: { overflow: 'queue' } });
        mockRoomMembers(['session-1', 'peer-ready']);
        connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
        connection.ensurePeerLaneOpen.mockResolvedValue({ status: 'open', peerId: 'peer-ready', laneId: 'motion', channel: ready.channel });
        ready.native.bufferedAmount = 64 * 1024 + 1;
        const channel = createRallarFacade().realtime.room<PositionUpdate>({
            roomId: 'room-1',
            laneId: 'motion',
            key: 'default-key',
            maxAgeMs: 10,
            now: () => 0,
            openTimeoutMs: 123
        });
        const first = await channel.send({ x: 1 });
        expect(first.results).toMatchObject([{ result: { status: 'queued', key: 'default-key' } }]);
        expect(connection.ensurePeerLaneOpen).toHaveBeenCalledWith('peer-ready', 'motion', { timeoutMs: 123 });
        ready.native.bufferedAmount = 0;
        await ready.native.drain();
        expect(ready.native.sent).toEqual([]);
        expect(ready.channel.readHealth().counters.droppedStale).toBe(1);

        ready.native.bufferedAmount = 64 * 1024 + 1;
        const second = await channel.send({ x: 2 }, { key: 'override-key', maxAgeMs: 60_000, now: Date.now, openTimeoutMs: 456 });
        expect(second.results).toMatchObject([{ result: { status: 'queued', key: 'override-key' } }]);
        expect(connection.ensurePeerLaneOpen).toHaveBeenCalledWith('peer-ready', 'motion', { timeoutMs: 456 });
        ready.native.bufferedAmount = 0;
        await ready.native.drain();
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 2 })]);
    });

    it('sends only the newest value of a key, and none past its max age, that waited for the room', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion', { flowControl: { overflow: 'replace-by-key' } });
        mockRoomMembers(['session-1', 'peer-ready']);
        const opening = Promise.withResolvers<WebRtcConnectionService.PeerLaneOpenResult>();
        const waitingPeerIds: string[] = [];
        connection.ensurePeerLaneOpen.mockImplementation(async (peerId) => {
            waitingPeerIds.push(peerId);
            return await opening.promise;
        });
        const channel = createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion', maxAgeMs: 250 });
        let nowMs = 0;
        const now = () => nowMs;
        const sends = [channel.send({ x: 1 }, { key: 'other', now })];
        nowMs = 200;
        sends.push(channel.send({ x: 2 }, { key: 'pose', now }), channel.send({ x: 3 }, { key: 'pose', now }));
        await vi.waitUntil(() => waitingPeerIds.length === sends.length);
        nowMs = 251;
        mockReadyPeer(ready);
        opening.resolve({ status: 'open', peerId: 'peer-ready', laneId: 'motion', channel: ready.channel });

        expect(await Promise.all(sends)).toMatchObject([
            { status: 'failed', results: [{ result: { status: 'expired', key: 'other' } }] },
            { status: 'failed', results: [{ result: { status: 'dropped', key: 'pose' } }] },
            { status: 'sent', results: [{ result: { status: 'sent', key: 'pose' } }] }
        ]);
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 3 })]);
    });

    it('drops a value that waited for a slow peer when a newer one of its key already went out', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion', { flowControl: { overflow: 'replace-by-key' } });
        mockRoomMembers(['session-1', 'peer-ready', 'peer-slow']);
        const slowStarted = Promise.withResolvers<void>();
        const slow = Promise.withResolvers<WebRtcConnectionService.PeerLaneOpenResult>();
        connection.ensurePeerLaneOpen.mockImplementation(async (peerId, laneId = 'motion') => {
            if (peerId === 'peer-slow') {
                slowStarted.resolve();
                return await slow.promise;
            }
            return { status: 'open', peerId, laneId, channel: ready.channel };
        });
        const channel = createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion', key: 'pose' });
        const waiting = channel.send({ x: 1 });
        await slowStarted.promise;
        mockReadyPeer(ready);
        expect((await channel.send({ x: 2 })).results).toMatchObject([{ result: { status: 'sent' } }]);
        slow.resolve({ status: 'timeout', peerId: 'peer-slow', laneId: 'motion', error: new Error('timeout') });

        expect((await waiting).results).toMatchObject([{ peerId: 'peer-ready', result: { status: 'dropped' } }]);
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 2 })]);
    });

    it('does not send when a room lane has no ready peers after waiting', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const slow = await createNativeRealtimeLaneFixture('peer-slow', 'motion', { open: false });
        mockRoomMembers(['session-1', 'peer-slow']);
        connection.ensurePeerLaneOpen.mockResolvedValue({
            status: 'timeout',
            peerId: 'peer-slow',
            laneId: 'motion',
            channel: slow.channel,
            error: new Error('timeout')
        });

        const result = await createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion', waitTimeoutMs: 100 }).send({ x: 1 });

        expect(result.status).toBe('not-ready');
        expect(result.peerIds).toEqual([]);
        expect(result.readiness?.status).toBe('timeout');
        expect(slow.native.sent).toEqual([]);
    });

    it('does not open or send for a room the current session has not joined', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        mockRoomMembers(['peer-ready']);

        const result = await createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion', waitTimeoutMs: 100 }).send({ x: 1 });

        expect(result.status).toBe('no-targets');
        expect(result.peerIds).toEqual([]);
        expect(result.desiredPeerIds).toEqual([]);
        expect(connection.ensurePeerLaneOpen).not.toHaveBeenCalled();
        expect(ready.native.sent).toEqual([]);
    });

    it('uses already-ready room peers without a readiness wait', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        mockRoomMembers(['session-1', 'peer-ready']);
        connection.knownPeerIds.mockReturnValue(['peer-ready']);
        connection.activePeerIds.mockReturnValue(['peer-ready']);
        connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
        connection.ensurePeerLaneOpen.mockResolvedValue({ status: 'open', peerId: 'peer-ready', laneId: 'motion', channel: ready.channel });

        const result = await createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion', waitTimeoutMs: 100 }).send({ x: 1 });

        expect(result.status).toBe('sent');
        expect(result.readiness).toBeUndefined();
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 1 })]);
    });
    it('does not send to a peer removed from the accepted layout during readiness wait', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const removed = await createNativeRealtimeLaneFixture('peer-removed', 'motion');
        mockRoomMembers(['session-1', 'peer-removed']);
        connection.ensurePeerLaneOpen.mockImplementation(async (peerId, laneId = 'motion') => {
            mockRoomMembers(['session-1', 'peer-current']);
            connection.readyPeerIdsForLane.mockReturnValue(['peer-removed']);
            return { status: 'open', peerId, laneId, channel: removed.channel };
        });
        const result = await createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion' }).send({ x: 1 });
        expect(result.status).toBe('not-ready');
        expect(result.peerIds).toEqual([]);
        expect(result.desiredPeerIds).toEqual(['peer-current']);
        expect(result.readiness?.readyPeerIds).toEqual([]);
        expect(result.transportStatus?.rtc.readyPeerIds).toEqual([]);
        expect(removed.native.sent).toEqual([]);
    });

    it('returns halted without waiting or sending while room transport is halted', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        const fixture = mockRoomMembers(['session-1', 'peer-ready']);
        mockRoomTransport({ ...fixture, snapshot: { ...fixture.snapshot, group: { ...fixture.snapshot.group, transportState: 'halted' } } });
        const result = await createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion' }).send({ x: 1 });
        expect(result.status).toBe('halted');
        expect(result.desiredPeerIds).toEqual(['peer-ready']);
        expect(result.transportStatus?.rtc.state).toBe('halted');
        expect(result.readiness).toBeUndefined();
        expect(ready.native.sent).toEqual([]);
    });

    it('reports a fresh halt that prevents the final native room write', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        const fixture = mockRoomMembers(['session-1', 'peer-ready']);
        connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
        const laneStarted = Promise.withResolvers<void>();
        const laneCompletion = Promise.withResolvers<WebRtcConnectionService.PeerLaneOpenResult>();
        connection.ensurePeerLaneOpen.mockImplementation(async () => {
            laneStarted.resolve();
            return await laneCompletion.promise;
        });
        const pending = createRallarFacade().realtime.room<PositionUpdate>({ roomRef: fixture.snapshot.group, laneId: 'motion' }).send({ x: 1 });
        await laneStarted.promise;
        mockRoomTransport({ ...fixture, snapshot: { ...fixture.snapshot, group: { ...fixture.snapshot.group, transportState: 'halted' } } });
        laneCompletion.resolve({ status: 'open', peerId: 'peer-ready', laneId: 'motion', channel: ready.channel });
        const result = await pending;
        expect(result.status).toBe('halted');
        expect(result.transportStatus?.rtc.state).toBe('halted');
        expect(result.results).toMatchObject([{ peerId: 'peer-ready', result: { status: 'closed' } }]);
        expect(ready.native.sent).toEqual([]);
    });

    it('pins a room channel scope before connection hydrates its accepted layout', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        const connectStarted = Promise.withResolvers<void>();
        const connectCompletion = Promise.withResolvers<void>();
        mocks.initialiseApiMiddleware.mockImplementation(async () => {
            connectStarted.resolve();
            await connectCompletion.promise;
            mockRoomMembers(['session-1', 'peer-ready']);
            connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
            return mocks.context;
        });
        connection.ensurePeerLaneOpen.mockResolvedValue({ status: 'open', peerId: 'peer-ready', laneId: 'motion', channel: ready.channel });
        const facade = createRallarFacade();
        facade.setDefaults({ applicationId: 'app-1', workspaceId: 'workspace-1' });
        const pending = facade.realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion' }).send({ x: 1 });
        await connectStarted.promise;
        facade.setDefaults({ applicationId: 'other-app', workspaceId: 'other-workspace' });
        connectCompletion.resolve();
        const result = await pending;
        expect(result.status).toBe('sent');
        expect(result.roomRef).toMatchObject({ applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' });
        expect(ready.native.sent).toEqual([JSON.stringify({ x: 1 })]);
    });

    it('delivers no more of a peer to the room that removed its member, and still delivers it to the other room', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        mockReadyPeer(ready);
        const facade = createRallarFacade();
        await facade.connect();
        const removingRoom = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
        const received: string[] = [];
        for (const roomRef of [removingRoom, { ...removingRoom, groupId: 'room-2' }]) {
            facade.realtime.room<PositionUpdate>({ roomRef, laneId: 'motion' }).on(({ data }) => {
                received.push(`${roomRef.groupId}:${data.x}`);
            });
        }

        await ready.native.receive(JSON.stringify({ x: 1 }));
        vi.mocked(mocks.context.middleware.webRtcGroupManager.isRevokedPeer).mockImplementation((roomRef, peerId) =>
            isSameGroupRef(roomRef, removingRoom) && peerId === 'peer-ready'
        );
        await ready.native.receive(JSON.stringify({ x: 2 }));

        expect(received).toEqual(['room-1:1', 'room-2:1', 'room-2:2']);
    });

    it('delivers a message once to a listener registered twice, and none after either unsubscribe', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const ready = await createNativeRealtimeLaneFixture('peer-ready', 'motion');
        mockReadyPeer(ready);
        const facade = createRallarFacade();
        await facade.connect();
        const motion = facade.realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion' });
        const received: PositionUpdate[] = [];
        const listener: RallarRealtimeListener<PositionUpdate> = ({ data }) => {
            received.push(data);
        };

        const unsubscribe = motion.on(listener);
        motion.on(listener);
        await ready.native.receive(JSON.stringify({ x: 1 }));
        unsubscribe();
        await ready.native.receive(JSON.stringify({ x: 2 }));

        expect(received).toEqual([{ x: 1 }]);
    });
});

function mockReadyPeer(ready: NativeRealtimeLaneFixture): void {
    connection.knownPeerIds.mockReturnValue(['peer-ready']);
    connection.activePeerIds.mockReturnValue(['peer-ready']);
    connection.readyPeerIdsForLane.mockReturnValue(['peer-ready']);
    connection.readPeer.mockImplementation((peerId) => peerId === 'peer-ready' ? ready.peer : undefined);
}

function mockRoomMembers(sessionIds: readonly string[], acceptedPeerIds = sessionIds): RoomTransportFixture {
    const fixture = createRoomTransportFixture({
        roomRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
        sessionIds,
        acceptedPeerIds,
        version: ++roomVersion
    });
    mockRoomTransport(fixture);
    return fixture;
}

function mockRoomTransport(fixture: RoomTransportFixture): void {
    const { snapshot, acceptedOverlay } = fixture;
    mocks.getAllGroupStateSnapshots.mockReturnValue([snapshot]);
    mocks.findGroupStateSnapshotByRef.mockImplementation((ref) => isSameGroupRef(snapshot.group, ref) ? snapshot : undefined);
    mocks.findFirstGroupStateSnapshotRefSessionIdIsIn.mockImplementation((sessionId) =>
        snapshot.activeSessions.some((session) => session.sessionId === sessionId) ? snapshot.group : undefined
    );
    mocks.findAcceptedOverlayById.mockImplementation((overlayId) => overlayId === acceptedOverlay.overlayId ? acceptedOverlay : undefined);
}

/** The room moved this page from below `peer-old` to below `peer-new`, whose lane is open or not. */
async function openAfterLayoutChange({ isNewOpen }: { readonly isNewOpen: boolean; }) {
    vi.useFakeTimers({ toFake: ['Date'] });
    configureOverlayRepositories({ plannedOverlays: { ttlMs: 60_000 }, acceptedOverlays: { ttlMs: 60_000 }, nowEpochMs: Date.now });
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const lanes = {
        old: await createNativeRealtimeLaneFixture('peer-old', 'motion', { flowControl: { overflow: 'replace-by-key' } }),
        new: await createNativeRealtimeLaneFixture('peer-new', 'motion', { open: isNewOpen, flowControl: { overflow: 'replace-by-key' } })
    };
    const sessionIds = ['session-1', 'peer-old', 'peer-new'];
    for (const acceptedPeerIds of [['peer-old'], ['peer-new']]) {
        const { acceptedOverlay } = mockRoomMembers(sessionIds, acceptedPeerIds);
        setCurrentAcceptedServerOverlayById(acceptedOverlay.overlayId, acceptedOverlay);
    }
    const toLane = (peerId: string) => peerId === 'peer-old' ? lanes.old : lanes.new;
    connection.knownPeerIds.mockReturnValue(['peer-old', 'peer-new']);
    connection.activePeerIds.mockReturnValue(['peer-old', 'peer-new']);
    connection.readyPeerIdsForLane.mockReturnValue(isNewOpen ? ['peer-old', 'peer-new'] : ['peer-old']);
    // The fixture opens the room's lane alone; the connection's own channel opens with it.
    connection.readPeer.mockImplementation((peerId) => ({ ...toLane(peerId).peer, channel: toLane(peerId).channel }));
    const newOpened = Promise.withResolvers<void>();
    connection.ensurePeerLaneOpen.mockImplementation(async (peerId, laneId = 'motion') => {
        if (!toLane(peerId).channel.isOpen()) {
            await newOpened.promise;
        }
        return { status: 'open', peerId, laneId, channel: toLane(peerId).channel };
    });
    const openNew = async () => {
        await lanes.new.native.open();
        connection.readyPeerIdsForLane.mockReturnValue(['peer-old', 'peer-new']);
        newOpened.resolve();
    };
    return { lanes, openNew, channel: createRallarFacade().realtime.room<PositionUpdate>({ roomId: 'room-1', laneId: 'motion' }) };
}
