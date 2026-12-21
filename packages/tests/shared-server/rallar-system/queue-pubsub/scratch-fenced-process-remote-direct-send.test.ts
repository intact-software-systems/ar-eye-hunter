import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubWsService
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import {
    toPubSubMessage,
    type QueueBoxPubSubBridge
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundIdentityEntry,
    toALOutboundMessageReference
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { stopApiOnRtcTopologyDeliveryHealthFailure } from '../../../../../apps/api-v1/src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

/**
 * SCRATCH investigation pin (reconnect-delay frozen case, 2026-12-21): a process whose topology delivery lease ran out
 * by its own clock reports the health failure; its shutdown joins the queue workers' in-flight work before it closes
 * any socket. A cluster notice the process's pub/sub subscription delivers in that window reaches the bridge's remote
 * direct send, which reads no fence and writes the frame to the session's old socket on this process. The safe
 * behaviour asserted here is that no frame reaches a socket after the fence; on this branch the test is red.
 */
describe('SCRATCH a fenced process\'s remote direct send', () => {
    it('SCRATCH writes no frame to a socket after its lease-loss fence, while the shutdown joins in-flight queue work', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        onTestFinished(() => vi.unstubAllGlobals());
        const socketServer = new JsonWebSocketServer();
        const oldSocket = new TestWebSocket('old-socket');
        oldSocket.readyState = TestWebSocket.OPEN;
        socketServer.registerConnection(
            new ConnectionContext({ id: 'session-1', socket: oldSocket, generationId: 'generation-old' })
        );
        const outbox = new InMemoryQueueBox();
        const bridge = createBridge();
        installBridge(createSocketWritingService(outbox, socketServer), bridge);
        // A surviving process committed this row for the session's new connect while this process was stopped.
        const entry = createWsOutboxEntry();
        await persistCanonicalEntry(outbox, entry);

        const healthFailure = Promise.withResolvers<never>();
        const inFlightAdmission = Promise.withResolvers<void>();
        const shutdown = stopApiOnRtcTopologyDeliveryHealthFailure({
            healthFailure: healthFailure.promise,
            onHealthFailure: () => undefined,
            // The queue engine's stop joins its tasks in flight, as InboxOutboxEngine.stop does.
            stopQueueWorkers: () => inFlightAdmission.promise,
            closeWebSockets: () => socketServer.stopAcceptingConnections(1012, 'rtc-topology-delivery-lease-lost'),
            stopBackgroundTasks: () => undefined,
            shutdownHttp: async () => undefined,
            onShutdownStepFailure: () => undefined
        });
        healthFailure.reject(new Error('lease ran out by the process\'s own clock'));
        await flushTurns();
        const framesAtFence = oldSocket.sent.length;

        await bridge.deliver(toPubSubMessage({
            channel: 'queuebox-events',
            publisherId: 'surviving-process',
            entry,
            droppedSessionIds: undefined
        }));
        inFlightAdmission.resolve();
        await shutdown;

        expect({
            framesAfterFence: oldSocket.sent.length - framesAtFence,
            oldSocketClosedWith: oldSocket.closedWith
        }).toEqual({
            framesAfterFence: 0,
            oldSocketClosedWith: { code: 1012, reason: 'rtc-topology-delivery-lease-lost' }
        });
    });
});

interface DeliveringBridge extends QueueBoxPubSubBridge {
    deliver(message: ReturnType<typeof toPubSubMessage>): Promise<void>;
}

function createBridge(): DeliveringBridge {
    let subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;
    return {
        publish: async () => undefined,
        subscribe: async (_channel, onMessage) => {
            subscriber = onMessage;
        },
        deliver: async (message) => {
            await subscriber?.(message);
        }
    };
}

function installBridge(service: QueueBoxPubSubWsService, bridge: QueueBoxPubSubBridge): void {
    const publisher = createQueueBoxPubSubOutboxPublisher({
        bridge,
        channel: 'queuebox-events',
        publisherId: 'fenced-process'
    });
    void installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
}

/** The live delivery's last step: the session's connection in this process's connection map, written if open. */
function createSocketWritingService(
    outbox: InMemoryQueueBox,
    socketServer: JsonWebSocketServer
): QueueBoxPubSubWsService {
    return {
        outbox,
        socket: socketServer,
        requiresFrozenAudience: () => false,
        readSentPositions: () => Promise.resolve(null),
        writeOutsideAudience: () => Promise.resolve(),
        sendOrderingReport: () => undefined,
        sendToTargetsWithResult: ({ message }) => writeToSessionConnection(socketServer, message, 'session-1'),
        readCapturedPolicy: async () => ({
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: undefined
        })
    };
}

function writeToSessionConnection(
    socketServer: JsonWebSocketServer,
    message: ALMessage,
    sessionId: string
): WsServerLiveSendResult {
    const connection = socketServer.connections.get(sessionId);
    if (connection === undefined || !connection.isOpen) {
        return {
            status: 'no-recipients',
            message,
            recipients: [],
            recipientCount: 0,
            sentCount: 0,
            failedCount: 0,
            failures: [],
            belowPositionPeerIds: []
        };
    }
    socketServer.sendEncoded(sessionId, socketServer.encode(message));
    const recipient = { peerId: sessionId, connectionId: sessionId };
    return {
        status: 'sent-live',
        message,
        recipients: [recipient],
        recipientCount: 1,
        sentCount: 1,
        failedCount: 0,
        failures: [],
        belowPositionPeerIds: []
    };
}

async function flushTurns(): Promise<void> {
    for (let turn = 0; turn < 10; turn += 1) {
        await Promise.resolve();
    }
}

function createWsOutboxEntry(): ResourceEntry {
    return QueueBoxUtilities.toResourceEntryFromMsg(
        newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'rallar-server',
            route: newALRoute('client-state.event', 'principal-alice', 'connect-new-generation'),
            scope: 'room',
            typeId: 'client-state.event',
            resource: { revision: 2 },
            options: {
                ttlMs: 60_000,
                groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'principal-alice' }
            }
        }),
        EnqueuedType.WS_OUTBOX,
        Temporal.Now.instant()
    );
}

async function persistCanonicalEntry(outbox: InMemoryQueueBox, entry: ResourceEntry): Promise<void> {
    await outbox.enqueue(entry);
    await outbox.enqueue(toALOutboundIdentityEntry(
        toALOutboundMessageReference('cluster-test', entry, decodePersistedALMessage(entry.resource)),
        entry,
        captureALOutboundCreationExpiry(decodePersistedALMessage(entry.resource))
    ));
}
