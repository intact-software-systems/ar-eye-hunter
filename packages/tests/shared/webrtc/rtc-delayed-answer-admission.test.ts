import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALEventRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALInboundRuntimeStores, createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { setNextInboundAdmissionParked } from '../alm/inbound-runtime-test-fixture.ts';
import { installNativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';

afterEach(() => {
    TestWebSocket.instances.length = 0;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('settles an answer delayed by admission conflict without applying it to a replacement offer', async () => {
    const nativeRuntime = installNativeRtcRuntime();
    vi.stubGlobal('WebSocket', TestWebSocket);
    const queueEngine = new InboxOutboxEngine();
    const inboundStores = createDefaultInMemoryALInboundRuntimeStores({ namespace: 'rtc-delayed-answer' });
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        namespace: 'rtc-delayed-answer',
        decodePrepared: decodeALOutboundTransportMessage
    });
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const signals: RtcSignalingDiagnostics.Event[] = [];
    const socketClient = new JsonWebSocketClient('ws://signaling-test', createPassThroughTransportFaultPort());
    const queueBoxClient = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        queueEngine,
        socket: socketClient,
        outbox: new InMemoryQueueBox(),
        sessionId: 'receiver',
        serverPeerId: undefined,
        inboundStores,
        outboundStores,
        inboundDiagnostics: (event) => diagnostics.push(event)
    }).enableDefaultCallbacks();
    const connectionService = new WebRtcConnectionService(
        new WsRtcSignalingTransportUsingWsQBox(queueBoxClient, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        }),
        {
            sessionId: 'receiver',
            token: 'test-token',
            dataChannelName: 'room',

            rtcSignalingTopicId: 'rtc',
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 }
        },
        {
            faultPort: createPassThroughTransportFaultPort(),
            createOfferId: new DeterministicRtcOfferIds().createOfferId,
            signalingDiagnostics: { nowEpochMs: Date.now, record: (event) => signals.push(event) },
            nowEpochMs: () => Date.now(),
            timers: createDefaultTimers(),
            readServerExpiryEpochMs: () => Date.now(),
            firstConnectionGeneration: Date.now(),
            writeRetainedSignalsDueNow: async () => [],
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        }
    );
    const blockerStarted = Promise.withResolvers<void>();
    const releaseBlocker = Promise.withResolvers<void>();
    queueBoxClient.onInboxMessageDo('blocker', {
        onMessage: async () => {
            blockerStarted.resolve();
            await releaseBlocker.promise;
        }
    });
    onTestFinished(async () => {
        releaseBlocker.resolve();
        connectionService.removePeerIfPresent('sender');
        const cleanup = await Promise.allSettled([queueBoxClient.close(), queueEngine.stop()]);
        nativeRuntime.dispose();
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    queueEngine.start();
    const connecting = connectionService.connectSignaler();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Expected signaling socket');
    }
    socket.open();
    await connecting;
    connectionService.ensurePeerConnectionStarted('sender', true);
    const oldNative = nativeRuntime.createdConnections[0];
    await oldNative.onnegotiationneeded?.call(oldNative, new Event('negotiationneeded'));
    socket.receive(JSON.stringify(newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALEventRoute('blocker', 'receiver'),
        toPeerId: 'receiver',
        typeId: 'blocker',
        resource: null
    })));
    await blockerStarted.promise;
    // Every attempt's write of the answer is lost, so it is retained until the blocker releases its replay.
    const restoreWrites = setNextInboundAdmissionParked(inboundStores.admissionStore);
    socket.receive(toAnswerEnvelope('delayed-answer', 'old-answer', 'offer-1'));
    await vi.waitFor(() =>
        expect(diagnostics).toContainEqual(expect.objectContaining({
            kind: 'admission-outcome',
            msgId: 'delayed-answer',
            outcome: 'pending',
            reason: 'pending-admission'
        }))
    );
    restoreWrites();
    expect(oldNative.receivedDescriptions).toEqual([]);
    connectionService.removePeerIfPresent('sender', { resetAttemptBudget: false });
    connectionService.ensurePeerConnectionStarted('sender', true);
    const replacement = nativeRuntime.createdConnections[1];
    await replacement.onnegotiationneeded?.call(replacement, new Event('negotiationneeded'));
    releaseBlocker.resolve();
    await vi.waitFor(() =>
        expect(diagnostics).toContainEqual(expect.objectContaining({
            kind: 'claim-settled',
            msgId: 'delayed-answer',
            payloadKind: 'dispatch-local',
            outcome: 'completed'
        }))
    );
    expect(replacement.receivedDescriptions).toEqual([]);
    expect(replacement.signalingState).toBe('have-local-offer');
    socket.receive(toAnswerEnvelope('current-answer', 'matching-answer', 'offer-2'));
    await vi.waitFor(() => expect(replacement.receivedDescriptions).toEqual([{ type: 'answer', sdp: 'matching-answer' }]));
    expect(oldNative.receivedDescriptions).toEqual([]);
    const transport = signals.filter((event) => event.kind === 'signal-transport');
    for (const [offerId, msgId] of [['offer-1', 'delayed-answer'], ['offer-2', 'current-answer']]) {
        const exchange = transport.filter((event) => event.offerId === offerId);
        const submission = exchange.find((event) => event.disposition === 'submission');
        expect(submission).toMatchObject({
            signalType: 'Offer',
            senderId: 'receiver',
            localSessionId: 'receiver',
            peerSessionId: 'sender',
            traceId: expect.any(String),
            msgId: expect.any(String)
        });
        expect(exchange).toContainEqual(expect.objectContaining({
            disposition: 'admission',
            admission: 'admitted',
            msgId: submission?.msgId
        }));
        expect(exchange).toContainEqual(expect.objectContaining({
            disposition: 'receipt',
            signalType: 'Answer',
            senderId: 'sender',
            peerSessionId: 'sender',
            traceId: 'trace-' + msgId,
            localSessionId: 'receiver',
            msgId
        }));
    }
    expect(JSON.stringify(transport)).not.toMatch(/test-token|matching-answer|old-answer|sdp|payload/);
});

function toAnswerEnvelope(messageId: string, sdp: string, offerId: string): string {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALEventRoute('rtc', 'receiver'),
        toPeerId: 'receiver',
        typeId: 'rtc',
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'sender',
            toId: 'receiver',
            sessionId: 'sender',
            token: 'test-token',
            signalType: 'Answer',
            connectionGeneration: 1,
            offerId,
            payload: { description: { type: 'answer', sdp }, candidate: null }
        }
    });
    return JSON.stringify({ ...message, id: { ...message.id, msgId: messageId, traceId: 'trace-' + messageId } });
}
