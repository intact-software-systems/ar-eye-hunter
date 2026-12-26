import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { createRallarMiddleware } from '@shared-server/rallar-system/middleware/create-rallar-middleware.ts';
import {
    newALEventRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { admitRoomNamingSignals, createRtcSignalingRoom } from '../communication/rtc-signaling-relay-fixture.ts';
import { createRallarMiddlewareTestRuntime } from './rallar-middleware-test-runtime.ts';

const invalidIngressCases = [
    'payload',
    'origin',
    'topic',
    'payload-type',
    'page',
    'no-room',
    'room-frame-route',
    'room-frame-type',
    AppTopics.viewInvalidated,
    AppTopics.viewResync,
    AppTopics.overlayTopology,
    AppTopics.groupStateSnapshot,
    AppTopics.groupDirectorySnapshot,
    AppTopics.clientStateSnapshot
] as const;
type InvalidIngressCase = typeof invalidIngressCases[number];

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'signal-room' };

describe('middleware pre-admission', () => {
    it.each(invalidIngressCases)(
        'rejects invalid %s before any AL state or relay',
        async (corruption) => {
            const admission = createInMemoryALAdmissionState();
            const socket = new JsonWebSocketServer();
            const sender = new SimulatedWebSocket('ws://sender');
            const receiver = new SimulatedWebSocket('ws://receiver');
            await sender.open();
            await receiver.open();
            attachTestWebSocket(socket, new ConnectionContext({ id: 'sender', socket: sender }));
            attachTestWebSocket(socket, new ConnectionContext({ id: 'receiver', socket: receiver }));
            const duration = Temporal.Duration.from({ seconds: 10 });
            const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, duration, duration, duration));
            const fixture = createRallarMiddlewareTestRuntime({ resilience: { inbox: resilience, outbox: resilience, appOutbox: resilience } });
            const signalingBackend = new InMemoryAdmissionBackend(admission, Date.now);
            const runtime = createRallarMiddleware({
                ...fixture.options,
                webSocketServer: socket,
                readAuthenticatedConnectionScope: (connection) =>
                    socket.connections.get(connection.id) === connection
                        ? { scope: { applicationId: 'app-1', workspaceId: 'workspace-1' }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                        : undefined,
                inboundStores: {
                    admissionStore: createALInboundAdmissionStore({
                        nowMs: Date.now,
                        namespace: 'middleware-signaling',
                        backend: signalingBackend,
                        orderingTrackTtlMs: 60_000,
                        supersedenceTrackTtlMs: 60_000,
                        retention: normalizeALRuntimeStoreRetention(),
                        maxOrderingTracks: undefined,
                        maxDeliveredMarkers: undefined
                    }),
                    workQueue: signalingBackend.workQueue
                }
            });
            admitRoomNamingSignals(runtime.wsQBoxServerService);
            installRtcSignalingWsTopic({
                service: runtime.wsQBoxServerService,
                publication: undefined,
                decideDelivery: deliverToOpenSocket,
                readRoom: async () => createRtcSignalingRoom(['sender', 'receiver'], ROOM),
                nowEpochMs: Date.now,
                timers: createDefaultTimers(),
                timing: undefined
            });
            runtime.qboxEngine.start();
            onTestFinished(() => {
                runtime.wsQBoxServerService.dispose();
                runtime.qboxEngine.stop();
            });
            const valid = signalingMessage();
            const invalid = invalidMessage(valid, corruption);

            await sender.receive(JSON.stringify(invalid));

            expect(admission.data.size).toBe(0);
            expect(await fixture.inbox.getAllKeys()).toEqual([]);
            expect(await fixture.outbox.getAllKeys()).toEqual([]);
            expect(sender.sent).toEqual([]);
            expect(receiver.sent).toEqual([]);

            await sender.receive(JSON.stringify(valid));

            await expect.poll(() => receiver.sent).toEqual([JSON.stringify(valid)]);
            expect(admission.data.size).toBeGreaterThan(0);
        }
    );
});

/** The signal as a client's WS carrier writes it. */
function signalingMessage(): ALMessage {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALEventRoute(AppTopics.rtcSignaling, 'receiver', 'offer'),
        toPeerId: 'receiver',
        typeId: AppTopics.rtcSignaling,
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'sender',
            toId: 'receiver',
            sessionId: 'sender',
            token: 'fixture-ticket',
            signalType: 'Offer',
            offerId: 'offer-1',
            connectionGeneration: 1,
            payload: { description: { type: 'offer', sdp: 'sdp' }, candidate: null }
        },
        options: { groupRef: ROOM }
    });
    // A client's carrier stamps the deadline its outbound admission keeps the signal for, as every real signal names.
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
}

function invalidMessage(message: ALMessage, corruption: InvalidIngressCase): ALMessage {
    if (corruption === AppTopics.viewInvalidated || corruption === AppTopics.viewResync) {
        return { ...message, route: { ...message.route, topicId: corruption }, payload: { ...message.payload, typeId: corruption, resource: '{"version":1}' } };
    }
    if (isStateSnapshotTopic(corruption) || corruption === 'page') {
        return {
            ...message,
            route: { ...message.route, topicId: 'app.other' },
            payload: {
                ...message.payload,
                typeId: corruption === 'page' ? 'app.other' : corruption,
                resource: JSON.stringify(corruption === 'page' ? { kind: 'state-snapshot-page' } : { version: 1 })
            }
        };
    }
    switch (corruption) {
        case 'no-room':
            return { ...message, targets: { mode: 'unicast', toPeerId: 'receiver' } };
        case 'room-frame-route':
            return { ...message, route: { ...message.route, topicId: AppTopics.serverRoomSnapshot } };
        case 'room-frame-type':
            return { ...message, payload: { ...message.payload, typeId: AppTopics.serverRoomSnapshot } };
        case 'topic':
            return { ...message, route: { ...message.route, topicId: 'app.other' } };
        case 'payload-type':
            return { ...message, payload: { ...message.payload, typeId: 'app.other' } };
        case 'payload':
            return { ...message, payload: { ...message.payload, resource: '{"malformed":true}' } };
        case 'origin':
            return {
                ...message,
                payload: { ...message.payload, resource: message.payload.resource.replace('"fromId":"sender"', '"fromId":"victim"') }
            };
        default:
            throw new Error('Unrecognized invalid ingress fixture');
    }
}
