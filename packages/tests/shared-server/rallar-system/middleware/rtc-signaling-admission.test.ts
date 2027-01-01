import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { installRtcSignalDelivery } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import { createRallarMiddleware } from '@shared-server/rallar-system/middleware/create-rallar-middleware.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import {
    admitRoomNamingSignals,
    createRoomCheckOfMembers,
    createRtcSignalingMessage,
    NO_RTC_SIGNAL_LINKS
} from '../communication/rtc-signaling-fixture.ts';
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
            installRtcSignalDelivery({
                service: runtime.wsQBoxServerService,
                links: NO_RTC_SIGNAL_LINKS,
                decideDelivery: deliverToOpenSocket,
                roomCheck: createRoomCheckOfMembers('sender', 'receiver'),
                turns: new KeyedSerialRuns(),
                nowEpochMs: Date.now,
                timing: undefined,
                ownStreamId: 'server-a'
            });
            runtime.qboxEngine.start();
            onTestFinished(() => {
                runtime.wsQBoxServerService.dispose();
                runtime.qboxEngine.stop();
            });
            const valid = createRtcSignalingMessage('offer-1', { room: ROOM });
            const invalid = invalidMessage(valid, corruption);

            await sender.receive(JSON.stringify(invalid));

            expect(admission.data.size).toBe(0);
            expect(await fixture.inbox.getAllKeys()).toEqual([]);
            expect(await fixture.outbox.getAllKeys()).toEqual([]);
            expect(sender.sent).toEqual([]);
            expect(receiver.sent).toEqual([]);

            await sender.receive(JSON.stringify(valid));

            expect(receiver.sent).toEqual([toALWireText(valid)]);
            expect(admission.data.size).toBe(0);
        }
    );
});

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
