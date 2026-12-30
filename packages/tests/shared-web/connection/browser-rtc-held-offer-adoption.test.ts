import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import {
    closeBrowserTransportResources,
    type CloseBrowserTransportResources
} from '@shared-web/browser/connection/close-browser-transport-resources.ts';
import { createBrowserRtcPeerAdmission } from '@shared-web/browser/connection/create-browser-rtc-peer-admission.ts';
import { newALEventRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { installNativeRtcRuntime, type NativeRtcRuntime } from '../../shared/native-rtc-connection-fixture.ts';
import { createTestGroupPeerLedger } from '../../shared/web-rtc-group-manager-test-fixture.ts';
import { DeterministicRtcOfferIds } from '../../shared/webrtc/deterministic-rtc-offer-ids.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

interface HeldOfferRuntime {
    readonly nativeRuntime: NativeRtcRuntime;
    readonly socket: TestWebSocket;
    /** What the page closes when its connect ends. */
    readonly transport: CloseBrowserTransportResources.Input;
    readonly manager: WebRtcGroupManager;
    readonly acceptedOverlays: LatestRepository<string, OverlayInfo>;
    readonly group: GroupSnapshot;
}

const SELF = 'a-self';
const SENDER = 'z-sender';
const SIGNALING_TYPE = 'rtc';
/** Longer than the time after which the holds are looked at again on their own. */
const HELD_MS = 2_000;
/** Ends before the holds are looked at again on their own, after 1 s. */
const ATTEMPT_COOLDOWN_MS = 500;

afterEach(() => {
    TestWebSocket.instances.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('applies an offer held for its layout as soon as the layout is adopted', async () => {
    const runtime = await createHeldOfferRuntime();
    runtime.socket.receive(toOfferEnvelope('held-offer'));
    await vi.advanceTimersByTimeAsync(HELD_MS);
    expect(runtime.nativeRuntime.createdConnections).toEqual([]);

    runtime.acceptedOverlays.set(toScopedOverlayId(runtime.group.group), acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    await vi.advanceTimersByTimeAsync(0);

    expect(readRemoteOfferSdps(runtime)).toEqual(['held-offer-sdp']);
});

it('keeps an offer held while the adopted layout still refuses its peer', async () => {
    const runtime = await createHeldOfferRuntime();
    runtime.socket.receive(toOfferEnvelope('held-offer'));
    const overlayKey = toScopedOverlayId(runtime.group.group);
    runtime.acceptedOverlays.set(overlayKey, { ...acceptedOverlay(runtime.group), nextHopSessionIds: [] });
    await runtime.manager.notifyOverlayTopologyChanged();
    await vi.advanceTimersByTimeAsync(HELD_MS);
    expect(readRemoteOfferSdps(runtime)).toEqual([]);

    runtime.acceptedOverlays.set(overlayKey, acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    await vi.advanceTimersByTimeAsync(0);

    expect(readRemoteOfferSdps(runtime)).toEqual(['held-offer-sdp']);
});

it('holds an offer to a peer it already has while no room allows an answer, and answers once a layout does', async () => {
    const runtime = await createHeldOfferRuntime();
    const overlayKey = toScopedOverlayId(runtime.group.group);
    runtime.acceptedOverlays.set(overlayKey, acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    runtime.socket.receive(toOfferEnvelope('first-offer'));
    await vi.advanceTimersByTimeAsync(0);
    expect(readRemoteOfferSdps(runtime)).toEqual(['first-offer-sdp']);

    const refusing = { ...acceptedOverlay(runtime.group), nextHopSessionIds: [] };
    runtime.acceptedOverlays.set(overlayKey, refusing);
    await runtime.manager.notifyOverlayTopologyChanged();
    runtime.socket.receive(toOfferEnvelope('second-offer', 2));
    runtime.acceptedOverlays.set(overlayKey, { ...refusing });
    await runtime.manager.notifyOverlayTopologyChanged();
    await vi.advanceTimersByTimeAsync(HELD_MS);
    expect(readRemoteOfferSdps(runtime)).toEqual(['first-offer-sdp']);

    runtime.acceptedOverlays.set(overlayKey, acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    await vi.advanceTimersByTimeAsync(0);

    expect(readRemoteOfferSdps(runtime)).toContain('second-offer-sdp');
});

it('answers an offer that met the attempt cooldown as soon as the cooldown ends', async () => {
    const runtime = await createHeldOfferRuntime();
    runtime.manager.startReconcileWakes();
    onTestFinished(() => runtime.manager.stopReconcileWakes());
    runtime.acceptedOverlays.set(toScopedOverlayId(runtime.group.group), acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    runtime.nativeRuntime.createdConnections[0]!.close();
    await vi.advanceTimersByTimeAsync(1);

    runtime.socket.receive(toOfferEnvelope('held-offer'));
    await vi.advanceTimersByTimeAsync(ATTEMPT_COOLDOWN_MS - 2);
    expect(runtime.nativeRuntime.createdConnections).toHaveLength(1);
    // Before the holds are looked at again on their own.
    await vi.advanceTimersByTimeAsync(1);

    expect(runtime.nativeRuntime.createdConnections[1]!.localDescription?.type).toBe('answer');
});

it.each([
    { moment: 'already held', isDecided: true },
    // The attempt budget's refusal comes after the turn that takes the offer, and so after the close.
    { moment: 'was still deciding about', isDecided: false }
])('starts no connection for an offer it $moment when the page closed its transports', async ({ isDecided }) => {
    const runtime = await createHeldOfferRuntime();
    runtime.acceptedOverlays.set(toScopedOverlayId(runtime.group.group), acceptedOverlay(runtime.group));
    await runtime.manager.notifyOverlayTopologyChanged();
    runtime.nativeRuntime.createdConnections[0]!.close();
    await vi.advanceTimersByTimeAsync(1);

    runtime.socket.receive(toOfferEnvelope('refused-offer'));
    if (isDecided) {
        await vi.advanceTimersByTimeAsync(0);
    }
    const closing = closeBrowserTransportResources(runtime.transport);
    await vi.advanceTimersByTimeAsync(ATTEMPT_COOLDOWN_MS + HELD_MS);
    await closing;

    expect(runtime.nativeRuntime.createdConnections).toHaveLength(1);
});

async function createHeldOfferRuntime(): Promise<HeldOfferRuntime> {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const nativeRuntime = installNativeRtcRuntime();
    vi.stubGlobal('WebSocket', TestWebSocket);
    const queueEngine = new InboxOutboxEngine();
    const queueBoxClient = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        queueEngine,
        socket: new JsonWebSocketClient('ws://signaling-test', createPassThroughTransportFaultPort()),
        outbox: new InMemoryQueueBox(),
        sessionId: SELF,
        serverPeerId: undefined
    }).enableDefaultCallbacks();
    const group = createActiveGroup();
    const acceptedOverlays = new LatestRepository<string, OverlayInfo>();
    const groupPeerLedger = createTestGroupPeerLedger(SELF, {
        groupCache: new LatestRepository<string, GroupSnapshot>(),
        plannedOverlayCache: new LatestRepository<string, OverlayInfo>(),
        acceptedOverlayCache: acceptedOverlays
    });
    const connectionService = new WebRtcConnectionService(
        new WsRtcSignalingTransportUsingWsQBox(queueBoxClient, SIGNALING_TYPE, {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        }),
        {
            sessionId: SELF,
            token: 'test-token',
            dataChannelName: 'room',
            rtcSignalingTopicId: SIGNALING_TYPE,
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
            peerConnectionAttemptBudget: {
                enabled: true,
                maxAttempts: 1,
                maxTotalDurationMs: 180_000,
                cooldownMs: ATTEMPT_COOLDOWN_MS
            }
        },
        {
            faultPort: createPassThroughTransportFaultPort(),
            createOfferId: new DeterministicRtcOfferIds().createOfferId,
            nowEpochMs: () => Date.now(),
            timers: createDefaultTimers(),
            readServerExpiryEpochMs: () => Date.now(),
            firstConnectionGeneration: Date.now(),
            peerAdmission: createBrowserRtcPeerAdmission(groupPeerLedger)
        }
    );
    const manager = new WebRtcGroupManager(
        connectionService,
        groupPeerLedger,
        {
            onReconcilePassEnded: () => connectionService.releaseHeldInboundSignals(),
            timers: createDefaultTimers()
        }
    );
    onTestFinished(async () => {
        connectionService.removePeerIfPresent(SENDER);
        const cleanup = await Promise.allSettled([queueBoxClient.close(), queueEngine.stop()]);
        nativeRuntime.dispose();
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    await groupPeerLedger.getOrCreate(group.group).acceptGroupUpdate(group);
    queueEngine.start();
    const connecting = connectionService.connectSignaler();
    await vi.advanceTimersByTimeAsync(0);
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Expected signaling socket');
    }
    socket.open();
    await connecting;
    const transport: CloseBrowserTransportResources.Input = {
        webRtcGroupManager: manager,
        webRtcConnectionService: connectionService,
        qboxEngine: queueEngine,
        webSocketQueueBox: queueBoxClient
    };
    return { nativeRuntime, socket, transport, manager, acceptedOverlays, group };
}

function readRemoteOfferSdps(runtime: HeldOfferRuntime): readonly (string | undefined)[] {
    return runtime.nativeRuntime.createdConnections
        .filter((connection) => connection.remoteDescription !== null)
        .map((connection) => connection.remoteDescription?.sdp);
}

function createActiveGroup(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'room',
        sessionIds: [SELF, SENDER]
    });
    return {
        ...snapshot,
        group: { ...snapshot.group, lifecycleState: 'active' }
    };
}

function acceptedOverlay(group: GroupSnapshot): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: group.causalRevision,
        provenance: 'server',
        state: 'active',
        overlayId: toScopedOverlayId(group.group),
        groupRef: group.group,
        topology: 'tree',
        name: group.group.displayName,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: [SENDER],
        nextHopsBySessionId: undefined,
        degreeLimit: 2,
        overlayVersion: 1,
        updatedAtEpochMs: 1
    };
}

function toOfferEnvelope(msgId: string, connectionGeneration: number = 1): string {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SENDER,
        route: newALEventRoute(SIGNALING_TYPE, SELF),
        toPeerId: SELF,
        typeId: SIGNALING_TYPE,
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: SENDER,
            toId: SELF,
            sessionId: SENDER,
            token: 'test-token',
            signalType: 'Offer',
            offerId: msgId,
            connectionGeneration,
            payload: { description: { type: 'offer', sdp: `${msgId}-sdp` }, candidate: null }
        }
    });
    return JSON.stringify({ ...message, id: { ...message.id, msgId } });
}
