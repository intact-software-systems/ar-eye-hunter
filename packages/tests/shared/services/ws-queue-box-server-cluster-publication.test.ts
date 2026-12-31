import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { toALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';
import { receiptMessage } from './receipt-tracking-test-fixture.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

/** One publication the service handed its constructed cluster publisher, with the local delivery it passed. */
interface HandedPublication {
    readonly publication: WsQueueBoxServerClusterPublication.Publication;
    readonly localDelivery: WsQueueBoxServerClusterPublication.LocalDelivery;
}

describe('WS server cluster publication', () => {
    it('publishes a dequeued row through the publisher its construction received, passing itself as local delivery', async () => {
        const handed: HandedPublication[] = [];
        const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
        const engine = new InboxOutboxEngine();
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://peer');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'peer', socket: native }));
        const service = createDefaultWsQueueBoxServerService(
            {
                name: 'server',
                inboundVolatileStores: undefined,
                socket,
                outbox: stores.workQueue,
                outboundStores: stores,
                queueEngine: engine,
                targetResolver: { requiresFrozenAudience: () => false },
                readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Date.now() + 30_000 }),
                readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }),
                clusterPublisher: async (publication, localDelivery) => {
                    handed.push({ publication, localDelivery });
                }
            } satisfies WsQueueBoxServerService.Input
        );
        onTestFinished(async () => {
            await Promise.all([service.dispose(), engine.stop()]);
        });
        const message = createUnicast();
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await stores.workQueue.enqueue(entry);

        await engine.runOnce();

        await expect.poll(() => handed.length).toBe(1);
        const [{ publication, localDelivery }] = handed;
        expect(publication.message.id.msgId).toBe(message.id.msgId);
        expect(publication.entry.key).toEqual(entry.key);
        expect(publication.committedPolicy).toMatchObject({ admittedAudience: ['peer'], recipientScope: SCOPE });
        expect(publication.deferObservation).toBeUndefined();
        expect(localDelivery).toBe(service);
    });

    it('publishes a receipt row from its send with the deferral and the local delivery its send handed over', async () => {
        const handed: HandedPublication[] = [];
        const publication = new WsQueueBoxServerClusterPublication({
            publisher: async (receiptPublication, localDelivery) => {
                handed.push({ publication: receiptPublication, localDelivery });
            },
            creationNow: () => Temporal.Now.instant(),
            // The receipt's origin has no session on this instance, so its row goes to the cluster from its own send.
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolvePeerRecipients: () => [] }
            }),
            canonicalScope: 'scope',
            clock: { nowMs: Date.now },
            receiptObserver: undefined,
            serverPeerId: 'server'
        });
        const receipt = receiptMessage('complete', ['peer'], { msgId: 'subject', expectedRecipientPeerIds: ['peer'] });
        const deferObservation = (publish: () => void): void => publish();
        const localDelivery = {} as WsQueueBoxServerClusterPublication.LocalDelivery;

        const result = await publication.writePreparedMessage(
            { kind: 'cluster-receipt', message: toALOutboundTransportMessage(receipt) },
            {
                canonicalMessage: receipt,
                deferReceiptObservation: deferObservation,
                sentPositions: null,
                signal: new AbortController().signal,
                expiresAtMs: receipt.constraints?.expiresAtMs,
                plannedAtMs: Date.now(),
                firstAttempt: true,
                getLeaseUntilMs: () => Infinity
            },
            localDelivery
        );

        expect(handed).toHaveLength(1);
        expect(handed[0]!.publication).toMatchObject({
            message: receipt,
            committedPolicy: undefined,
            deferObservation,
            judgedDrops: undefined
        });
        expect(handed[0]!.localDelivery).toBe(localDelivery);
        expect(result).toMatchObject({ status: 'not-ready', submissionAttempted: false });
    });
});

function createUnicast(): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: { topicId: 'app.message', resourceId: 'resource', contextId: 'context' },
        toPeerId: 'peer',
        typeId: 'message.v1',
        resource: {},
        options: { ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' } } }
    });
}
