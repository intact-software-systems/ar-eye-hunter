import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { resolveBrowserALCheckpointStores } from '@shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts';
import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import {
    createBrowserRtcHeldOfferReleases,
    createBrowserRtcPeerAdmission
} from '@shared-web/browser/connection/create-browser-rtc-peer-admission.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import {
    initialiseRtcConnectionService,
    initialiseRtcOverlayMulticastManager,
    initialiseRtcRxStreamer,
    type BrowserRtcConnectionInitialization
} from '@shared-web/browser/rtc/initialise-browser-rtc-runtime.ts';
import {
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import type { WebRtcGroupManagerOptions } from '@shared/services/webrtc-group-manager-contracts.ts';
import {
    createDefaultWsQueueBoxClientService,
    WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort, createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { captureOutboundWorkRunnable } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { NO_RTC_GRANTED_TOPICS } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type NativeRtcRuntime
} from '../../shared/native-rtc-connection-fixture.ts';
import {
    ROOM_PUBLICATION_CRYPTO,
    ROOM_PUBLICATION_KEY,
    UNAVAILABLE_PUBLICATION_CRYPTO
} from '../../shared/signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';
import { createTestGroupPeerLedger } from '../../shared/web-rtc-group-manager-test-fixture.ts';
import { createAcceptedGroupSnapshotFixture, createAcceptedOverlayFixture } from '../authoritative-group-fixtures.ts';
import { createDefaultOrderedTrackRate } from '../default-ordered-track-rate.ts';
import { createDefaultVolatileSessionBudget } from '../default-volatile-session-budget.ts';

const diagnosticsPorts = toRallarDiagnosticsPorts(undefined);

describe('browser RTC runtime composition', () => {
    afterEach(() => vi.restoreAllMocks());
    beforeEach(() => {
        configureTestCacheRepositories();
        configureBrowserALRuntimeStores('self', { scope: defaultStateScope(), diagnosticsPorts });
    });

    it.each(['off', 'signaling', 'native'] as const)('keeps inbound admission and native application with %s capture', async (mode) => {
        const startup = await startRtcRuntimeWithStartupOffer(mode);
        expect(startup.initialized.rtcCaptureReceipt).toMatchObject({
            configuration: { mode, origin: 'step' },
            application: { status: 'applied', mode },
            connectionId: { status: 'observed', value: 'connection-inbound' }
        });
        const service = startup.initialized.webRtcConnectionService;

        expect(service.knownPeerIds()).toEqual([]);
        expect(startup.nativeRuntime.createdConnections).toHaveLength(0);
        expect(service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
        await vi.waitFor(() =>
            expect(startup.consumerEvents).toContainEqual(expect.objectContaining({
                kind: 'consumer-invocation',
                outcome: 'retry'
            }))
        );
        if (mode !== 'off') {
            expect(startup.signalingEvents).toContainEqual(expect.objectContaining({ kind: 'service-signal-route', disposition: 'policy-retry' }));
        }
        else {
            expect(startup.signalingEvents).toEqual([]);
        }
        expect(service.ensurePeerConnectionStarted('direct-startup-peer').left).toMatchObject({
            kind: 'dial-denied',
            reason: 'stage-layout-mismatch'
        });
        expect(service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);

        await nameStartupPeerInRoom(startup);

        await vi.waitFor(() => expect(service.knownPeerIds()).toEqual(['startup-peer']));
        expect(startup.nativeRuntime.createdConnections).toHaveLength(1);
        expect(startup.nativeRuntime.createdConnections[0].receivedDescriptions).toEqual([
            { type: 'offer', sdp: 'startup-peer-offer' }
        ]);
    });

    it('answers an offer that arrives during startup with a retry that creates no peer and spends no attempt, and admits it once a room names its sender', async () => {
        const startup = await startRtcRuntimeWithStartupOffer('off');
        const service = startup.initialized.webRtcConnectionService;

        expect(service.knownPeerIds()).toEqual([]);
        expect(startup.nativeRuntime.createdConnections).toHaveLength(0);
        expect(service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
        await vi.waitFor(() =>
            expect(startup.consumerEvents).toContainEqual(expect.objectContaining({
                kind: 'consumer-invocation',
                outcome: 'retry'
            }))
        );

        await nameStartupPeerInRoom(startup);

        await vi.waitFor(() => expect(service.knownPeerIds()).toEqual(['startup-peer']));
        expect(startup.nativeRuntime.createdConnections[0].receivedDescriptions).toEqual([
            { type: 'offer', sdp: 'startup-peer-offer' }
        ]);
    });

    it('brings an offer held during startup due at the first adoption of a layout that names its sender', async () => {
        const startup = await startRtcRuntimeWithStartupOffer('off');
        const service = startup.initialized.webRtcConnectionService;
        await vi.waitFor(() =>
            expect(startup.consumerEvents).toContainEqual(expect.objectContaining({
                kind: 'consumer-invocation',
                outcome: 'retry'
            }))
        );
        const manager = await joinStartupRoom(startup, createBrowserRtcHeldOfferReleases(service));
        const writeDueNow = vi.spyOn(startup.queueBox, 'writeRetainedInboxMessagesDueNow');

        publishStartupPeerLayout(startup);
        await manager.notifyOverlayTopologyChanged();

        expect(writeDueNow).toHaveBeenCalledWith([
            expect.objectContaining({ id: expect.objectContaining({ msgId: startup.offerMsgId }) })
        ]);
        await vi.waitFor(() => expect(service.knownPeerIds()).toEqual(['startup-peer']));
    });

    it('disposes only diagnostic scope when the original signaling connection rejects', async () => {
        const events: RtcSignalingDiagnostics.Event[] = [];
        const failure = new Error('private-connect-failure');
        const socket = new JsonWebSocketClient('ws://rtc-fixture.invalid', createPassThroughTransportFaultPort());
        vi.spyOn(socket, 'connect').mockRejectedValue(failure);
        const queueBox = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            outbox: new InMemoryQueueBox(),
            socket,
            sessionId: 'self',
            serverPeerId: 'server'
        });
        onTestFinished(() => queueBox.close());
        await expect(initialiseRtcConnectionService({
            resolveSignalRoom: () => undefined,
            creationEpochMs: Date.now,
            readServerExpiryEpochMs: Date.now,
            webSocketQueueBox: queueBox,
            qboxEngine: new InboxOutboxEngine(),
            clientData: { clientId: 'self', sessionId: 'self', isOnline: true },
            iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc',
            faultPort: diagnosticsPorts.transportFaultPort,
            signalingDiagnostics: (event) => events.push(event),
            rtcCaptureConfiguration: { mode: 'native', origin: 'step' },
            connectionId: { status: 'observed', value: 'connection-failure' },
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        })).rejects.toBe(failure);
        expect(events).toContainEqual(
            expect.objectContaining({ kind: 'native-observation-status', stage: 'disposed', capture: expect.objectContaining({ scope: 'disposed' }) })
        );
    });

    it('supersedes retained RTC work with a latest-wins send before native submission', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const group = createKeyedRoomSnapshot(['self', 'receiver']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        overlaysRepository.setAcceptedOverlayById(toScopedOverlayId(group.group), createAcceptedOverlayFixture(group, 1, ['receiver']));
        const nativeRuntime = installNativeRtcRuntime();
        const faults = createScriptedTransportFaultPort();
        const fault = {
            faultId: 'hold-rtc',
            carrier: 'rtc',
            action: 'drop',
            remaining: 100,
            match: { typeId: 'alm.lifecycle', msgId: undefined, controlType: undefined }
        } as const;
        faults.inject(fault);
        const fixture = createNativeRtcConnectionFixture(
            {
                sessionId: 'self',
                token: 'fixture-token',
                iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
                dataChannelName: 'test',
                rtcSignalingTopicId: 'rtc'
            },
            nativeRuntime,
            { faultPort: faults, peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
        onTestFinished(() => {
            fixture.dispose();
            nativeRuntime.dispose();
        });
        fixture.service.ensurePeerConnectionStarted('receiver', true);
        const nativePeer = fixture.nativePeer('receiver');
        nativePeer.setConnected();
        for (const channel of nativePeer.channels) {
            channel.open();
        }
        const qboxEngine = new InboxOutboxEngine();
        const drain = captureOutboundWorkRunnable(qboxEngine);
        const registry = new BrowserRallarDeliveryRegistry({
            timers: createDefaultTimers(),
            nowMs: Date.now,
            maxEntries: 10,
            retainTerminalMs: 60_000,
            cancel: () => {}
        });
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores:
                createBrowserALVolatileOutboundStores('self', createDefaultVolatileSessionBudget(), { nowMs: Date.now, workNowMs: Date.now }).rtcOverlay,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay,
            outboundSettlements: (event) => registry.record(event),
            webRtcConnectionService: fixture.service,
            qboxEngine,
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: fixture.service.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const oldMessage = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.lifecycle', resourceId: 'old', contextId: 'group-1' },
            groupRef: group.group,
            typeId: 'alm.lifecycle',
            resource: {
                marker: 'delivery-lifecycle',
                specimen: 'supersedence',
                carrier: 'rtc',
                revision: 'old'
            },
            options: {
                ack: 'receiver',
                reliability: 'at-least-once',
                seq: 1,
                qos: { ack: { algo: 'hop' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'alm.lifecycle.supersedence' } } }
            }
        });
        const replacement = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'room.lifecycle', resourceId: 'new', contextId: 'group-1' },
                groupRef: group.group,
                typeId: 'alm.lifecycle',
                resource: { marker: 'delivery-lifecycle', specimen: 'supersedence', carrier: 'rtc', revision: 'replacement' },
                options: {
                    ack: 'receiver',
                    reliability: 'at-least-once',
                    seq: 2,
                    qos: { ack: { algo: 'hop' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'alm.lifecycle.supersedence' } } }
                }
            }
        );
        const handle = registry.open({ message: oldMessage, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        await manager.enqueueIfAbsent(oldMessage);
        await drain();
        expect(nativePeer.channels.flatMap((channel) => channel.sent)).toEqual([]);
        registry.open({ message: replacement, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        await manager.enqueueIfAbsent(replacement);
        vi.setSystemTime(Date.now() + 100);
        await drain();
        expect(handle.lifecycle().state).toBe('superseded');
        faults.inject({ ...fault, remaining: 0 });
        vi.setSystemTime(Date.now() + 100);
        await drain();
        const received = nativePeer.channels.flatMap((channel) => channel.sent);
        expect(received).toHaveLength(1);
        expect(typeof received[0]).toBe('string');
        expect(decodePersistedALMessage(String(received[0])).id.msgId).toBe(replacement.id.msgId);
    });

    it('routes multicast traffic through accepted rather than conflicting planned next hops', async () => {
        const group = createKeyedRoomSnapshot(['self', 'accepted-peer', 'planned-peer']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const overlayId = toScopedOverlayId(group.group);
        overlaysRepository.setPlannedOverlayById(overlayId, createAcceptedOverlayFixture(group, 2, ['planned-peer']));
        overlaysRepository.setAcceptedOverlayById(overlayId, createAcceptedOverlayFixture(group, 1, ['accepted-peer']));
        const nativeRuntime = installNativeRtcRuntime();
        const fixture = createNativeRtcConnectionFixture(
            {
                sessionId: 'self',
                token: 'fixture-token',

                iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
                dataChannelName: 'test',
                rtcSignalingTopicId: 'rtc'
            },
            nativeRuntime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
        onTestFinished(() => {
            try {
                fixture.dispose();
            }
            finally {
                nativeRuntime.dispose();
            }
        });
        for (const peerId of ['accepted-peer', 'planned-peer']) {
            const connected = fixture.service.ensurePeerConnectionStarted(peerId, true);
            expect(connected.right?.peer.peerId).toBe(peerId);
            const nativePeer = fixture.nativePeer(peerId);
            nativePeer.setConnected();
            for (const channel of nativePeer.channels) {
                channel.open();
            }
        }
        expect(fixture.service.readyPeerIdsForLane()).toEqual(['accepted-peer', 'planned-peer']);
        const qboxEngine = new InboxOutboxEngine();
        const drainOnce = captureOutboundWorkRunnable(qboxEngine);
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores:
                createBrowserALVolatileOutboundStores('self', createDefaultVolatileSessionBudget(), { nowMs: Date.now, workNowMs: Date.now }).rtcOverlay,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay,
            outboundSettlements: () => {},
            webRtcConnectionService: fixture.service,
            qboxEngine,
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: fixture.service.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const result = await manager.enqueueIfAbsent(
            newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'message-1',
                        contextId: group.group.groupId
                    },
                    groupRef: group.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'accepted traffic only' },
                    options: { qos: { durability: { algo: 'volatile' } } }
                }
            )
        );

        expect(result).toMatchObject({ verdict: { kind: 'admitted', durable: false } });
        expect(result.entries).toHaveLength(1);
        expect(result.entry?.status).toBe('COMPLETED');
        // Admission returns before its own send batch; the transport attempt runs on that batch.
        await drainOnce();
        const acceptedMessages = fixture.nativePeer('accepted-peer').channels.flatMap((channel) => channel.sent);
        const plannedMessages = fixture.nativePeer('planned-peer').channels.flatMap((channel) => channel.sent);
        expect(acceptedMessages).toHaveLength(1);
        expect(plannedMessages).toEqual([]);
        const sent = acceptedMessages[0];
        if (typeof sent !== 'string') {
            throw new Error('Expected serialized AL multicast traffic');
        }
        const message = decodePersistedALMessage(sent);
        expect(message.forwarding?.overlayId).toBe(overlayId);
        expect(message.forwarding?.nextHopPeerIds).toEqual(['accepted-peer']);
    });

    it.each([-20_000, 20_000])('uses server time for RTC admission and native delivery with device offset %i', async (offsetMs) => {
        const createdAt = Date.now();
        let serverNow = createdAt;
        const group = createKeyedRoomSnapshot(['self', 'accepted-peer']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        overlaysRepository.setAcceptedOverlayById(
            toScopedOverlayId(group.group),
            createAcceptedOverlayFixture(group, 1, ['accepted-peer'])
        );
        const fixture = openConnectedPeer('accepted-peer', () => serverNow);
        const engine = new InboxOutboxEngine();
        const drain = captureOutboundWorkRunnable(engine);
        onTestFinished(() => engine.stop());
        vi.spyOn(Date, 'now').mockImplementation(() => serverNow + offsetMs);
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: () => serverNow,
            workNowEpochMs: () => serverNow,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores: createBrowserALVolatileOutboundStores('self', createDefaultVolatileSessionBudget(), {
                nowMs: () => serverNow,
                workNowMs: () => serverNow
            }).rtcOverlay,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay,
            outboundSettlements: () => {},
            webRtcConnectionService: fixture.service,
            qboxEngine: engine,
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: 'self'
        });
        onTestFinished(() => manager.dispose());
        const message: ALMessage = {
            id: { v: 4, msgId: crypto.randomUUID(), ts: createdAt, senderId: 'self', traceId: 'clock-test' },
            route: { topicId: 'chat', resourceId: 'clock', contextId: group.group.groupId },
            targets: {
                mode: 'multicast',
                groupRef: {
                    applicationId: group.group.applicationId,
                    workspaceId: group.group.workspaceId,
                    groupId: group.group.groupId
                }
            },
            constraints: { expiresAtMs: createdAt + 100 },
            payload: { typeId: 'chat.message.v1', contentType: 'application/json', resource: '{}' }
        };
        const admission = await manager.enqueueIfAbsent(message);
        expect(admission.verdict).toMatchObject({ kind: 'admitted' });
        await drain();
        const sent = fixture.nativePeer('accepted-peer').channels.flatMap((channel) => channel.sent);
        expect(sent).toHaveLength(1);
        expect(typeof sent[0] === 'string' && decodePersistedALMessage(sent[0]).id.msgId).toBe(message.id.msgId);

        const received: string[] = [];
        const events: ALInboundRuntimeDiagnosticsEvent[] = [];
        const receiver = initialiseRtcRxStreamer({
            onOrderingSkip: () => {},
            rttCreationNowEpochMs: () => serverNow,
            nowEpochMs: () => serverNow,
            workNowEpochMs: () => serverNow,
            webRtcOverlayMulticastManager: manager,
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            qboxEngine: engine,
            clientData: { clientId: 'self', sessionId: 'self', isOnline: true },
            inboundStores: resolveBrowserSessionALInboundRuntimeStores('self'),
            inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(
                toBrowserSessionALInboundRuntimeStoreId('self'),
                createDefaultVolatileSessionBudget(),
                { storage: diagnosticsPorts.storage, nowMs: () => serverNow, workNowMs: () => serverNow }
            ),
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            inboundDiagnostics: (event) => events.push(event)
        });
        onTestFinished(() => receiver.dispose());
        receiver.onInboxMessageDo('chat.message.v1', {
            onMessage: async (receivedMessage) => {
                received.push(receivedMessage.id.msgId);
            }
        });
        receiver.setRttReportingPeerIds([]);
        receiver.addPeer(fixture.service.readPeer('accepted-peer')!);
        const incoming: ALMessage = {
            ...message,
            id: { ...message.id, msgId: 'incoming-clock-live', senderId: 'accepted-peer' },
            targets: { mode: 'unicast', toPeerId: 'self' }
        };
        const native = fixture.nativePeer('accepted-peer').channels[0]!;
        await native.receive(JSON.stringify(incoming));
        await expect.poll(() => received).toEqual(['incoming-clock-live']);

        serverNow = createdAt + 100;
        expect((await manager.enqueueIfAbsent({ ...message, id: { ...message.id, msgId: crypto.randomUUID() } })).verdict)
            .toMatchObject({ kind: 'expired' });
        await native.receive(JSON.stringify({ ...incoming, id: { ...incoming.id, msgId: 'incoming-clock-expired' } }));
        await expect.poll(() => events).toContainEqual(expect.objectContaining({
            msgId: 'incoming-clock-expired',
            outcome: 'rejected',
            reason: 'expired'
        }));
        expect(received).toEqual(['incoming-clock-live']);
    });

    it('counts a volatile send against the session budget the overlay is handed (C3)', async () => {
        const group = createKeyedRoomSnapshot(['self', 'accepted-peer']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        overlaysRepository.setAcceptedOverlayById(
            toScopedOverlayId(group.group),
            createAcceptedOverlayFixture(group, 1, ['accepted-peer'])
        );
        const nativeRuntime = installNativeRtcRuntime();
        const fixture = createNativeRtcConnectionFixture(
            {
                sessionId: 'self',
                token: 'fixture-token',
                iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
                dataChannelName: 'test',
                rtcSignalingTopicId: 'rtc'
            },
            nativeRuntime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
        onTestFinished(() => {
            try {
                fixture.dispose();
            }
            finally {
                nativeRuntime.dispose();
            }
        });
        fixture.service.ensurePeerConnectionStarted('accepted-peer', true);
        const nativePeer = fixture.nativePeer('accepted-peer');
        nativePeer.setConnected();
        for (const channel of nativePeer.channels) {
            channel.open();
        }
        const budget = new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS);
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores: createBrowserALVolatileOutboundStores('self', budget, { nowMs: Date.now, workNowMs: Date.now }).rtcOverlay,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay,
            outboundSettlements: () => {},
            webRtcConnectionService: fixture.service,
            qboxEngine: new InboxOutboxEngine(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: fixture.service.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const result = await manager.enqueueIfAbsent(
            newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: { topicId: 'chat', resourceId: 'counted', contextId: group.group.groupId },
                    groupRef: group.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'counted' },
                    options: { ttlMs: 30_000 }
                }
            )
        );

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('admits a local-checkpoint send to the checkpoint pair it is handed, outside the volatile budget', async () => {
        const group = createKeyedRoomSnapshot(['self', 'accepted-peer']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        overlaysRepository.setAcceptedOverlayById(
            toScopedOverlayId(group.group),
            createAcceptedOverlayFixture(group, 1, ['accepted-peer'])
        );
        const fixture = openConnectedPeer('accepted-peer');
        const budget = createDefaultVolatileSessionBudget();
        const checkpointStores = resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay;
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores: createBrowserALVolatileOutboundStores('self', budget, { nowMs: Date.now, workNowMs: Date.now }).rtcOverlay,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores,
            outboundSettlements: () => {},
            webRtcConnectionService: fixture.service,
            qboxEngine: new InboxOutboxEngine(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: fixture.service.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const result = await manager.enqueueIfAbsent(
            newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: { topicId: 'chat', resourceId: 'checkpointed', contextId: group.group.groupId },
                    groupRef: group.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'checkpointed' },
                    options: { ttlMs: 30_000, qos: { durability: { algo: 'local-checkpoint' } } }
                }
            )
        );

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(await checkpointStores.admissionStore.hasSentMessageAdmission(result.message.id.msgId)).toBe(true);
        expect(budget.readReport(Date.now()).usage.admissions).toBe(0);
    });

    it('charges its own ordered room sends to the ledger it is handed, refusing the third of one burst (R1)', async () => {
        const group = createKeyedRoomSnapshot(['self', 'accepted-peer']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        overlaysRepository.setAcceptedOverlayById(
            toScopedOverlayId(group.group),
            createAcceptedOverlayFixture(group, 1, ['accepted-peer'])
        );
        const fixture = openConnectedPeer('accepted-peer');
        const manager = initialiseRtcOverlayMulticastManager({
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            faultPort: createPassThroughTransportFaultPort(),
            replacedLayoutOverlapMs: 15_000,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            holdsResumedFallbacks: false,
            qosProvider: {},
            volatileStores:
                createBrowserALVolatileOutboundStores('self', createDefaultVolatileSessionBudget(), { nowMs: Date.now, workNowMs: Date.now }).rtcOverlay,
            orderedTrackRate: new ALOrderedTrackRate(AL_ORDERED_TRACK_RATE_LIMITS),
            checkpointStores: resolveBrowserALCheckpointStores('self', ALWAYS_OWNED_AL_DURABLE_WORK).rtcOverlay,
            outboundSettlements: () => {},
            webRtcConnectionService: fixture.service,
            qboxEngine: new InboxOutboxEngine(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: fixture.service.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const verdicts = [];
        for (const resourceId of ['ordered-1', 'ordered-2', 'ordered-3']) {
            const result = await manager.enqueueIfAbsent(
                newALMulticastMessage(
                    {
                        createdAtEpochMs: Date.now(),
                        senderId: 'self',
                        route: { topicId: 'chat', resourceId, contextId: group.group.groupId },
                        groupRef: group.group,
                        typeId: 'chat.message.v1',
                        resource: { text: resourceId },
                        options: { ttlMs: 30_000, orderingKey: 'chat' }
                    }
                )
            );
            verdicts.push(result.verdict);
        }

        expect(verdicts).toMatchObject([
            { kind: 'admitted' },
            { kind: 'admitted' },
            { kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }
        ]);
    });
});

/** An accepted room whose every session registered the page key its origin signs room sends with. */
function createKeyedRoomSnapshot(sessionIds: readonly string[]): GroupSnapshot {
    const snapshot = createAcceptedGroupSnapshotFixture(sessionIds);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, publicationKey: ROOM_PUBLICATION_KEY }))
    };
}

const IGNORED_HELD_OFFER_RELEASES: Pick<WebRtcGroupManagerOptions, 'onOverlayAdopted' | 'onReconcilePassEnded'> = {
    onOverlayAdopted: async () => {},
    onReconcilePassEnded: () => {}
};

interface StartupRtcRuntime {
    readonly queueBox: WsQueueBoxClientService;
    readonly offerMsgId: string;
    readonly groupPeerLedger: WebRtcGroupPeerLedger;
    /** A room whose members are this browser and `startup-peer`, not yet published. */
    readonly room: GroupSnapshot;
    readonly nativeRuntime: NativeRtcRuntime;
    readonly initialized: BrowserRtcConnectionInitialization;
    readonly signalingEvents: readonly RtcSignalingDiagnostics.Event[];
    readonly consumerEvents: readonly ALInboundRuntimeDiagnosticsEvent[];
}

/** Starts the browser RTC runtime with an offer from `startup-peer` delivered while its signaling still connects. */
async function startRtcRuntimeWithStartupOffer(mode: RtcSignalingDiagnostics.CaptureMode): Promise<StartupRtcRuntime> {
    const nativeRuntime = installNativeRtcRuntime();
    const signalingEvents: RtcSignalingDiagnostics.Event[] = [];
    const consumerEvents: ALInboundRuntimeDiagnosticsEvent[] = [];
    const configuredDiagnostics = toRallarDiagnosticsPorts({
        signalingDiagnostics: (event) => signalingEvents.push(event)
    });
    const networkConnectStarted = Promise.withResolvers<void>();
    const networkConnect = Promise.withResolvers<void>();
    const socket = new JsonWebSocketClient('ws://rtc-fixture.invalid', createPassThroughTransportFaultPort());
    vi.spyOn(socket, 'connect').mockImplementation(() => {
        networkConnectStarted.resolve();
        return networkConnect.promise;
    });
    const queueBox = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket,
        sessionId: 'self',
        serverPeerId: 'server',
        inboundDiagnostics: (event) => consumerEvents.push(event)
    });
    const groupPeerLedger = createStartupGroupPeerLedger();
    const initializing = initialiseRtcConnectionService({
        resolveSignalRoom: (peerId) => groupPeerLedger.resolveSignalRoomOfPeer(peerId),
        creationEpochMs: Date.now,
        readServerExpiryEpochMs: Date.now,
        webSocketQueueBox: queueBox,
        qboxEngine: new InboxOutboxEngine(),
        clientData: { clientId: 'self', sessionId: 'self', isOnline: true },
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        dataChannelName: 'test',
        rtcSignalingTopicId: 'rtc',
        faultPort: diagnosticsPorts.transportFaultPort,
        signalingDiagnostics: configuredDiagnostics.signalingDiagnostics,
        rtcCaptureConfiguration: { mode, origin: 'step' },
        connectionId: { status: 'observed', value: 'connection-inbound' },
        peerAdmission: createBrowserRtcPeerAdmission(groupPeerLedger)
    });
    onTestFinished(async () => {
        networkConnect.resolve();
        try {
            const { webRtcConnectionService: service } = await initializing;
            for (const peerId of service.knownPeerIds()) {
                service.disconnectPeer(peerId);
            }
        }
        finally {
            try {
                await queueBox.close();
            }
            finally {
                nativeRuntime.dispose();
            }
        }
    });

    await networkConnectStarted.promise;
    const offerMsgId = await receiveOffer(queueBox, 'startup-peer');
    networkConnect.resolve();
    return {
        queueBox,
        offerMsgId,
        groupPeerLedger,
        room: createAcceptedGroupSnapshotFixture(['self', 'startup-peer']),
        nativeRuntime,
        initialized: await initializing,
        signalingEvents,
        consumerEvents
    };
}

/** The browser's group peer ledger over the browser's caches, before any room is known. */
function createStartupGroupPeerLedger(): WebRtcGroupPeerLedger {
    return createTestGroupPeerLedger('self', {
        groupCache: groupStateSnapshotsRepository.readableGroupStateSnapshotCache(),
        plannedOverlayCache: overlaysRepository.readablePlannedOverlayCache(),
        acceptedOverlayCache: overlaysRepository.readableAcceptedOverlayCache()
    });
}

/** Caches the accepted layout of the startup room, which names `startup-peer`. */
function publishStartupPeerLayout(startup: StartupRtcRuntime): void {
    overlaysRepository.setAcceptedOverlayById(
        toScopedOverlayId(startup.room.group),
        createAcceptedOverlayFixture(startup.room, 1, ['startup-peer'])
    );
}

/** Publishes the startup room and gives it to a group manager over the startup's ledger. */
async function joinStartupRoom(
    startup: StartupRtcRuntime,
    heldOfferReleases: Pick<WebRtcGroupManagerOptions, 'onOverlayAdopted' | 'onReconcilePassEnded'>
): Promise<WebRtcGroupManager> {
    groupStateSnapshotsRepository.setGroupStateSnapshot(startup.room);
    const manager = new WebRtcGroupManager(
        startup.initialized.webRtcConnectionService,
        startup.groupPeerLedger,
        { ...heldOfferReleases, timers: createDefaultTimers() }
    );
    await startup.groupPeerLedger.getOrCreate(startup.room.group).acceptGroupUpdate(startup.room);
    return manager;
}

/**
 * Publishes a room whose accepted layout names `startup-peer` to the startup's group peer ledger, then runs the
 * release the browser's adoption of that layout runs, so the offer held for it is due at once and its admission
 * waits on no retry delay.
 */
async function nameStartupPeerInRoom(startup: StartupRtcRuntime): Promise<void> {
    publishStartupPeerLayout(startup);
    await joinStartupRoom(startup, IGNORED_HELD_OFFER_RELEASES);
    await createBrowserRtcHeldOfferReleases(startup.initialized.webRtcConnectionService).onOverlayAdopted();
}

/** A native peer connection to `peerId` whose channels are open, torn down with the test. */
function openConnectedPeer(
    peerId: string,
    readServerExpiryEpochMs: () => number = () => Date.now()
): ReturnType<typeof createNativeRtcConnectionFixture> {
    const nativeRuntime = installNativeRtcRuntime();
    const fixture = createNativeRtcConnectionFixture(
        {
            sessionId: 'self',
            token: 'fixture-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc'
        },
        nativeRuntime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION, readServerExpiryEpochMs }
    );
    onTestFinished(() => {
        try {
            fixture.dispose();
        }
        finally {
            nativeRuntime.dispose();
        }
    });
    fixture.service.ensurePeerConnectionStarted(peerId, true);
    const nativePeer = fixture.nativePeer(peerId);
    nativePeer.setConnected();
    for (const channel of nativePeer.channels) {
        channel.open();
    }
    return fixture;
}

/** Answers the offer's message id. */
async function receiveOffer(queueBox: WsQueueBoxClientService, peerId: string): Promise<string> {
    const signal: QRtcSignalingMessage = {
        channel: 'RtcSignal',
        type: 'Signal',
        fromId: peerId,
        toId: 'self',
        sessionId: peerId,
        token: 'fixture-token',
        signalType: 'Offer',
        offerId: 'offer-1',
        connectionGeneration: 1,
        payload: { description: { type: 'offer', sdp: `${peerId}-offer` }, candidate: null }
    };
    const message: ALMessage = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: peerId,
            route: { topicId: 'rtc', resourceId: `offer-${peerId}`, contextId: 'group-1' },
            toPeerId: 'self',
            typeId: 'rtc',
            resource: signal
        }
    );
    const accepted = await queueBox.acceptIncomingMessage(message);
    expect(accepted.right).toEqual({ kind: 'admitted' });
    return message.id.msgId;
}
