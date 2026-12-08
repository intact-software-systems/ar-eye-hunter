import { toPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

describe('persisted public unicast scope replay', () => {
    it.each(['claimant', 'remote'] as const)('checks captured scope at %s delivery after same-ID reconnect', async (delivery) => {
        const fixture = await createReplayFixture();
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'app.message', contextId: 'direct', resourceId: 'scope' },
            toPeerId: 'peer',
            typeId: 'message.v1',
            resource: {},
            options: {
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } }
            }
        });
        const scope = { ...SCOPE };
        const admission = fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['peer'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: scope
        });
        scope.workspaceId = 'changed-during-admission';
        const admitted = await admission;
        expect(admitted.verdict.kind).toBe('admitted');
        if (!admitted.entry) {
            throw new Error('Expected a durable public unicast row');
        }
        expect(await fixture.service.readCapturedPolicy(admitted.message, admitted.entry, undefined))
            .toMatchObject({ recipientScope: SCOPE, admittedAudience: ['peer'] });
        fixture.proof.scope = { ...SCOPE, workspaceId: 'another-workspace' };
        const replacement = new TestWebSocket('ws://replacement');
        replacement.open();
        attachTestWebSocket(fixture.socket, new ConnectionContext({ id: 'peer', socket: replacement }));

        if (delivery === 'remote') {
            await fixture.bridge.subscriber?.(
                toPubSubMessage({ channel: 'events', publisherId: 'other', entry: admitted.entry, droppedSessionIds: undefined })
            );
        }
        else {
            await fixture.engine.runOnce();
            await expect.poll(() => fixture.bridge.published.length).toBe(1);
        }

        expect(fixture.native.sent).toEqual([]);
        expect(replacement.sent).toEqual([]);
        if (delivery === 'claimant') {
            expect(fixture.bridge.published).toHaveLength(1);
        }
        fixture.proof.scope = SCOPE;
        await fixture.bridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'other', entry: admitted.entry, droppedSessionIds: undefined }));
        expect(replacement.sent).toHaveLength(1);
    });
});

interface ReplayFixture {
    readonly service: WsQueueBoxServerService;
    readonly socket: JsonWebSocketServer;
    readonly native: TestWebSocket;
    readonly proof: { scope: StateScope; expiresAtEpochMs: number; };
    readonly engine: InboxOutboxEngine;
    readonly bridge: RecordingBridge;
}

async function createReplayFixture(): Promise<ReplayFixture> {
    const socket = new JsonWebSocketServer();
    const native = new TestWebSocket('ws://original');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'peer', socket: native }));
    const proof = { scope: SCOPE, expiresAtEpochMs: Date.now() + 30_000 };
    const engine = new InboxOutboxEngine();
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const bridge = new RecordingBridge();
    const publisher = createQueueBoxPubSubOutboxPublisher({
        bridge,
        channel: 'events',
        publisherId: 'local',
        capturedRecipientEligibilityFilters: {
            local: async (input) => input.candidateSessionIds,
            socket: async (input) => input.candidateSessionIds
        }
    });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher.publish,
        inboundVolatileStores: undefined,
        name: 'server',
        socket,
        outbox: outboundStores.workQueue,
        outboundStores,
        queueEngine: engine,
        readAuthenticatedConnectionScope: () => proof
    });
    onTestFinished(async () => {
        const cleanup = await Promise.allSettled([service.dispose(), engine.stop()]);
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
    return { service, socket, native, proof, engine, bridge };
}

class RecordingBridge implements QueueBoxPubSubBridge {
    readonly published: QueueBoxPubSubMessage[] = [];
    subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;

    async publish(_channel: string, message: QueueBoxPubSubMessage): Promise<void> {
        this.published.push(message);
    }

    async subscribe(_channel: string, subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1]): Promise<void> {
        this.subscriber = subscriber;
    }
}
