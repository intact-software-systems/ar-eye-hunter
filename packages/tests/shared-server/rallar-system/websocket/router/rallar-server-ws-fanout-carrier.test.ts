import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
    installLiveWsNoticeSubscriber,
    type LiveWsNoticeSendInputDto
} from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import type {
    LiveWsNotice,
    LiveWsNoticeTransport
} from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import {
    newALBroadcastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsServerInboundConnectionScopeProof } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { createRecordingLiveWsPublication } from './recording-live-ws-publication.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const SCOPE = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };

const QOS_CASES = [
    { qos: 'best-effort', reliability: 'best-effort', ack: 'none' },
    { qos: 'at-least-once', reliability: 'at-least-once', ack: 'receiver' }
] as const;

type QosCase = (typeof QOS_CASES)[number];

const UNMINTED_SEQUENCE_REASON = 'A server publication that names an ordering key without a sequence needs the outbox fanout, which mints it.';

interface CarrierFixture {
    readonly router: RallarServerWsRouter;
    readonly receiver: TestWebSocket;
    readonly notices: readonly LiveWsNotice[];
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

describe('Rallar server WS fanout carriers', () => {
    it.each(QOS_CASES)(
        'sends a $qos publish on a live-only fanout once to the local sockets',
        async (qosCase) => {
            const fixture = createCarrierFixture(false);
            const message = createRoomBroadcast('server-1', `live-only-${qosCase.qos}`, qosCase);

            const result = await fixture.router.publish({ message, fanout: 'live-only' });

            expect(result).toMatchObject({
                fanout: 'live-only',
                status: 'sent-live',
                sentCount: 1,
                entries: []
            });
            expect(readReceivedMsgIds(fixture.receiver)).toEqual([message.id.msgId]);
            expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
                .toBeUndefined();
        }
    );

    it.each(QOS_CASES)(
        'publishes a $qos message on a live-only fanout as one cluster notice',
        async (qosCase) => {
            const fixture = createCarrierFixture(true);
            const message = createRoomBroadcast('server-1', `cluster-${qosCase.qos}`, qosCase);

            const result = await fixture.router.publish({ message, fanout: 'live-only' });

            expect(result).toMatchObject({
                fanout: 'live-only',
                status: 'cluster-published',
                entries: []
            });
            expect(fixture.notices).toHaveLength(1);
            expect(fixture.notices[0]).toMatchObject({
                delivery: 'inline',
                message: { id: message.id }
            });
            expect(readReceivedMsgIds(fixture.receiver)).toEqual([message.id.msgId]);
            expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
                .toBeUndefined();
        }
    );

    it.each(QOS_CASES)(
        'admits a $qos publish on an outbox fanout as a server outbox row',
        async (qosCase) => {
            const fixture = createCarrierFixture(true);
            const message = createRoomBroadcast('server-1', `outbox-${qosCase.qos}`, qosCase);

            const result = await fixture.router.publish({ message, fanout: 'outbox' });

            expect(result).toMatchObject({ fanout: 'outbox', status: 'queued-outbox' });
            expect(fixture.notices).toEqual([]);
            expect(
                (await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))?.msg
                    .id
            )
                .toEqual(message.id);
        }
    );

    it.each(QOS_CASES)(
        'runs only the handlers for a $qos publish on a none fanout',
        async (qosCase) => {
            const fixture = createCarrierFixture(true);
            const message = createRoomBroadcast('server-1', `none-${qosCase.qos}`, qosCase);

            const result = await fixture.router.publish({ message, fanout: 'none' });

            expect(result).toMatchObject({
                fanout: 'none',
                status: 'none',
                sentCount: 0,
                entries: []
            });
            expect(fixture.notices).toEqual([]);
            expect(readReceivedMsgIds(fixture.receiver)).toEqual([]);
            expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
                .toBeUndefined();
        }
    );

    it('publishes an at-least-once live-only publish of 8,000 bytes or more as one inline notice without upgrading it to the outbox', async () => {
        const fixture = createCarrierFixture(true);
        const base = createRoomBroadcast('server-1', 'large-live', QOS_CASES[1]);
        const message = {
            ...base,
            payload: { ...base.payload, resource: JSON.stringify('x'.repeat(9_000)) }
        };

        const result = await fixture.router.publish({ message, fanout: 'live-only' });

        expect(result).toMatchObject({ fanout: 'live-only', status: 'cluster-published', entries: [] });
        expect(fixture.notices).toMatchObject([{ delivery: 'inline', message: { id: message.id } }]);
        expect(readReceivedMsgIds(fixture.receiver)).toEqual([message.id.msgId]);
        expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
            .toBeUndefined();
    });

    it('carries an admitted at-least-once room send to a remote socket owner with its id, deadline and ack policy', async () => {
        const subscribers: Array<(notice: LiveWsNotice) => Promise<void> | void> = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                for (const subscriber of subscribers) {
                    await subscriber(notice);
                }
            },
            subscribe: async (_channel, onNotice) => {
                subscribers.push(onNotice);
            }
        };
        const remoteSends: LiveWsNoticeSendInputDto[] = [];
        await installLiveWsNoticeSubscriber({
            transport,
            channel: 'ws-channel',
            publisherId: 'server-b',
            nowMs: () => Date.now(),
            inboundStores: [],
            resolveBroadRecipientSessionIds: () => [],
            filterEligibleRecipientSessionIds: (sessionIds) => sessionIds,
            sendToTargetsWithResult: (delivery) => {
                remoteSends.push(delivery);
            }
        });
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            authorizeRoomMessage: ({ message }) =>
                message.targets === undefined ? false : {
                    authorized: true,
                    audience: {
                        targets: message.targets,
                        sessions: [roomSession('sender'), roomSession('remote-session')],
                        snapshotVersion: 3,
                        recipientConnectionGenerationIds: {}
                    }
                },
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        router.defineTopic({ participation: 'members', topicId: 'room.carrier' });
        const message = createRoomBroadcast('sender', 'admitted-remote', QOS_CASES[1]);

        await router.route(message, {
            kind: 'ws-client',
            peerId: 'sender',
            authenticatedScope: SCOPE,
            groupRecipientPeerIds: ['remote-session']
        });

        expect(remoteSends).toHaveLength(1);
        expect(remoteSends[0]!.recipientSessionIds).toEqual(['remote-session']);
        expect(remoteSends[0]!.message).toEqual(message);
        expect(remoteSends[0]!.message.delivery).toEqual({
            reliability: 'at-least-once',
            ack: 'receiver'
        });
        expect(remoteSends[0]!.notice.expiresAtMs).toBeLessThanOrEqual(
            message.constraints!.expiresAtMs!
        );
    });

    it.each(
        [
            { defaultFanout: undefined, fanout: 'live-only', status: 'sent-live' },
            { defaultFanout: 'none', fanout: 'none', status: 'none' },
            { defaultFanout: 'outbox', fanout: 'outbox', status: 'queued-outbox' }
        ] as const
    )(
        'uses the $fanout router default for an at-least-once publish that names no fanout',
        async (row) => {
            const fixture = createCarrierFixture(false, row.defaultFanout);
            const message = createRoomBroadcast('server-1', `default-${row.fanout}`, QOS_CASES[1]);

            const result = await fixture.router.publish({ message });

            expect(result).toMatchObject({ fanout: row.fanout, status: row.status });
        }
    );
});

describe('a principal broadcast without the notice transport', () => {
    it.each([
        { proof: 'a current sign-in of the principal', authenticated: { principalId: 'owner' }, received: 1 },
        { proof: 'an expired sign-in', authenticated: { principalId: 'owner', expiresAtEpochMs: 1 }, received: 0 },
        { proof: 'the sign-in of another principal', authenticated: { principalId: 'other' }, received: 0 },
        {
            proof: 'a sign-in to another application',
            authenticated: { principalId: 'owner', scope: { ...SCOPE, applicationId: 'app-2' } },
            received: 0
        }
    ])('reaches a resolved session whose socket holds $proof $received times', async ({ authenticated, received }) => {
        const fixture = createCarrierFixture(false, undefined, authenticated);
        const message = createPrincipalBroadcast();

        await fixture.router.publish({ message, fanout: 'live-only' });

        expect(readReceivedMsgIds(fixture.receiver)).toHaveLength(received);
    });

    it('is refused on the outbox fanout, whose row carries no principal authority', async () => {
        const fixture = createCarrierFixture(false, undefined, { principalId: 'owner' });
        const message = createPrincipalBroadcast();

        const result = await fixture.router.publish({ message, fanout: 'outbox' });

        expect(result).toMatchObject({ fanout: 'outbox', status: 'failed', entries: [] });
        expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId)).toBeUndefined();
        expect(readReceivedMsgIds(fixture.receiver)).toEqual([]);
    });
});

describe('a keyed server publication without a sequence', () => {
    it.each(
        [
            { fanout: 'live-only', cluster: false },
            { fanout: 'live-only', cluster: true },
            { fanout: 'none', cluster: false }
        ] as const
    )('is refused on a $fanout fanout (cluster $cluster) and sends nothing', async ({ fanout, cluster }) => {
        const fixture = createCarrierFixture(cluster);
        const message = createRoomBroadcast('server-1', `keyed-${fanout}`, QOS_CASES[1], { orderingKey: 'track-1', epoch: 1 });

        const result = await fixture.router.publish({ message, fanout });

        expect(result).toMatchObject({ fanout, status: 'failed', message, entries: [] });
        expect(result.reason).toBe(UNMINTED_SEQUENCE_REASON);
        expect(fixture.notices).toEqual([]);
        expect(readReceivedMsgIds(fixture.receiver)).toEqual([]);
    });

    it('is admitted on the outbox fanout with the sequence the server minted', async () => {
        const fixture = createCarrierFixture(false);
        const message = createRoomBroadcast('server-1', 'keyed-outbox', QOS_CASES[1], { orderingKey: 'track-1', epoch: 1 });

        const result = await fixture.router.publish({ message, fanout: 'outbox' });

        expect(result).toMatchObject({ fanout: 'outbox', status: 'queued-outbox' });
        expect(result.message.ordering).toEqual({ orderingKey: 'track-1', epoch: 1, seq: 1 });
        expect((await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))?.msg.ordering)
            .toEqual({ orderingKey: 'track-1', epoch: 1, seq: 1 });
    });

    it.each([
        { sender: 'server-1', ordering: { orderingKey: 'track-1', epoch: 1, seq: 4 } },
        { sender: 'alice', ordering: { orderingKey: 'track-1', epoch: 1 } },
        { sender: 'server-1', ordering: undefined }
    ])('leaves a live-only publish from $sender with ordering $ordering as it came', async ({ sender, ordering }) => {
        const fixture = createCarrierFixture(false);
        const message = createRoomBroadcast(sender, `live-${sender}-${ordering?.seq ?? 'none'}`, QOS_CASES[1], ordering);

        const result = await fixture.router.publish({ message, fanout: 'live-only' });

        expect(result).toMatchObject({ fanout: 'live-only', status: 'sent-live', sentCount: 1 });
        expect(fixture.receiver.sent.map((sent) => decodePersistedALMessage(sent).ordering)).toEqual([message.ordering]);
    });
});

function createCarrierFixture(
    cluster: boolean,
    defaultFanout?: RallarServerWsFanout,
    authenticated: Partial<WsServerInboundConnectionScopeProof> = {}
): CarrierFixture {
    const socketServer = new JsonWebSocketServer();
    const receiver = new TestWebSocket('ws://receiver');
    receiver.open();
    attachTestWebSocket(socketServer, new ConnectionContext({ id: 'receiver', socket: receiver }));
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const recording = createRecordingLiveWsPublication();
    const router = new RallarServerWsRouter(createCarrierService(socketServer, outboundStores, authenticated), {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        defaultFanout,
        readServerPublishAudience: async ({ message }) =>
            Either.ofRight({
                targets: message.targets!,
                sessions: [roomSession('receiver')],
                snapshotVersion: 3,
                recipientConnectionGenerationIds: {}
            }),
        livePublication: cluster ? recording.livePublication : undefined
    });
    return { router, receiver, notices: recording.notices, outboundStores };
}

function createCarrierService(
    socketServer: JsonWebSocketServer,
    outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    authenticated: Partial<WsServerInboundConnectionScopeProof> = {}
): WsQueueBoxServerService {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outboundStores.workQueue,
        outboundStores,
        socket: socketServer,
        name: 'server-1',
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? { scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER, ...authenticated }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => [{ peerId: 'receiver', connectionId: 'receiver' }]
        }
    });
    onTestFinished(() => service.dispose());
    return service;
}

function createRoomBroadcast(
    senderId: string,
    resourceId: string,
    qosCase: QosCase,
    ordering?: Readonly<{ orderingKey: string; epoch: number; seq?: number; }>
): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId,
            route: newALRoute('room.carrier', ROOM.groupId, resourceId),
            scope: 'room',
            typeId: 'room.carrier.v1',
            resource: { resourceId },
            options: { groupRef: ROOM, reliability: qosCase.reliability, ack: qosCase.ack, ttlMs: 30_000, ordering }
        }
    );
}

function createPrincipalBroadcast(): ALMessage {
    return {
        ...createRoomBroadcast('server-1', 'principal-broadcast', QOS_CASES[0]),
        targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...SCOPE, principalId: 'owner' } }
    };
}

function roomSession(sessionId: string): GroupPresenceSession {
    return {
        applicationId: ROOM.applicationId,
        workspaceId: ROOM.workspaceId,
        groupId: ROOM.groupId,
        sessionId,
        principalId: sessionId,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 3,
        status: 'active',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 3,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function readReceivedMsgIds(socket: TestWebSocket): readonly string[] {
    return socket.sent.map((sent) => decodePersistedALMessage(sent).id.msgId);
}
