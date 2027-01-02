import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import { computeViewInvalidationPublication } from '@shared-server/rallar-system/websocket/outbox/compute-view-invalidation-publication.ts';
import { writeViewResync } from '@shared-server/rallar-system/websocket/write-view-resync.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { describe, expect, it, onTestFinished } from 'vitest';
import { decodeSentALMessage } from '../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

// LISTEN readiness must invalidate reads even when no new notification arrives after a subscriber reconnects.
describe('view recovery after a subscriber loses notifications', () => {
    it.each(['durable', 'live'] as const)('sends resync over an unchanged authenticated socket after the %s subscriber reconnects', async (kind) => {
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://alice');
        const unauthenticated = new TestWebSocket('ws://anonymous');
        native.open();
        unauthenticated.open();
        const connection = new ConnectionContext({ id: 'alice', socket: native });
        attachTestWebSocket(socket, connection);
        attachTestWebSocket(socket, new ConnectionContext({ id: 'anonymous', socket: unauthenticated }));
        const ready: Array<() => void> = [];
        const durablePublisher = kind === 'durable'
            ? createQueueBoxPubSubOutboxPublisher({
                bridge: {
                    publish: async () => undefined,
                    subscribe: async (_channel, _onMessage, onSubscribed) => {
                        if (onSubscribed !== undefined) {
                            ready.push(onSubscribed);
                        }
                    }
                },
                channel: 'durable',
                publisherId: 'server-b'
            })
            : undefined;
        const service = createDefaultWsQueueBoxServerService({
            clusterPublisher: durablePublisher?.publish,
            name: 'server-b',
            socket,
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            readAuthenticatedConnectionScope: (current) =>
                current.id === 'alice'
                    ? {
                        scope: { applicationId: 'game', workspaceId: 'default' },
                        principalId: 'alice',
                        expiresAtEpochMs: Date.now() + 60000
                    }
                    : undefined
        });
        onTestFinished(() => service.dispose());
        let generation = 0;
        const onSubscribed = () => writeViewResync(service, { messageId: `ready-${++generation}`, createdAtEpochMs: Date.now() });
        if (durablePublisher === undefined) {
            await installLiveWsNoticeSubscriber({
                transport: {
                    publish: async () => undefined,
                    subscribe: async (_channel, _onMessage, onSubscribed) => {
                        if (onSubscribed !== undefined) {
                            ready.push(onSubscribed);
                        }
                    }
                },
                channel: 'live',
                publisherId: 'server-b',
                nowMs: Date.now,
                inboundStores: [],
                onSubscribed,
                resolveBroadRecipientSessionIds: () => [],
                filterEligibleRecipientSessionIds: (ids) => ids,
                sendToTargetsWithResult: () => undefined
            });
        }
        else {
            await installQueueBoxPubSubBridge({ publisher: durablePublisher, wsQBoxServerService: service, onSubscribed });
        }
        ready[0]!();
        expect(native.sent).toHaveLength(1);
        // Another process commits while this listener is disconnected; no new event follows its reconnection.
        ready[0]!();
        expect(native.sent).toHaveLength(2);
        expect(socket.connections.get('alice')).toBe(connection);
        expect(native.sent.map((value) => decodeSentALMessage(value).payload)).toEqual([
            { typeId: 'view.resync', contentType: 'application/json', resource: '{"version":1}' },
            { typeId: 'view.resync', contentType: 'application/json', resource: '{"version":1}' }
        ]);
        expect(unauthenticated.sent).toEqual([]);
    });
});

it('delivers a session hint only to proof-authorized watchers in the same room and releases a closed watch', () => {
    const observers = new SessionViewObservers();
    const scope = { applicationId: 'pickup', workspaceId: 'north' };
    let own = 0;
    let other = 0;
    const unconcerned = observers.subscribe({ ...scope, groupId: 'court' }, ['members', 'room-viewing'], () => {
        other++;
    });
    const stop = observers.subscribe({ ...scope, groupId: 'court' }, ['guest-booking'], () => {
        own++;
    });
    const otherGuest = observers.subscribe({ ...scope, groupId: 'other' }, ['guest-booking'], () => {
        other++;
    });
    const otherWorkspace = observers.subscribe({ ...scope, workspaceId: 'south', groupId: 'court' }, ['guest-booking'], () => {
        other++;
    });
    const publication = computeViewInvalidationPublication({
        scope,
        groupId: 'court',
        resource: 'guest-booking',
        principalIds: ['owner'],
        changeId: 'guest-seat',
        createdAtEpochMs: 1_000,
        retentionMs: 60_000,
        serviceId: 'group-state',
        traceId: 'test'
    });
    const message = decodePersistedALMessageRow(publication.outbox[0].entry);
    observers.acceptCommitted(message);
    expect([own, other]).toEqual([1, 0]);
    stop();
    let replacement = 0;
    const stopReplacement = observers.subscribe({ ...scope, groupId: 'court' }, ['guest-booking'], () => {
        replacement++;
    });
    stop();
    observers.acceptCommitted(message);
    expect(replacement).toBe(1);
    expect([own, other]).toEqual([1, 0]);
    stopReplacement();
    unconcerned();
    observers.resync();
    expect([own, other]).toEqual([1, 2]);
    otherGuest();
    otherWorkspace();
});
