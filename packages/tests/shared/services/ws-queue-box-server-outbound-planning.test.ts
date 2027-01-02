import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_WS_SERVER_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import {
    newALMulticastMessage,
    newALUnicastMessage,
    toALGroupTargetKey,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type {
    WsDeliveryDiagnosticsEvent,
    WsOutboxDeliveryOutcome,
    WsServerResolvedRecipient,
    WsServerTargetResolver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { WsQueueBoxServerDeliveryReporting } from '@shared/services/ws-queue-box-server/ws-queue-box-server-delivery-reporting.ts';
import {
    WsQueueBoxServerOutboundPlanning,
    type WsQueueBoxServerPreparedMessage
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { drainEngine } from '../alm/outbound-runtime-test-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

describe('WS server outbound planning', () => {
    it('tracks the receipt under the ack algorithm the send resolved', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'ws-planning',
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            namespace: 'ws-planning',
            backend,
            supersedenceTrackTtlMs: 300_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const server = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://planning');
        native.open();
        const context = new ConnectionContext({ id: 'connection', socket: native });
        attachTestWebSocket(server, context);
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            name: 'server',
            socket: server,
            outbox: new InMemoryQueueBox(),
            outboundStores: { admissionStore: store, workQueue: backend.workQueue },
            queueEngine: new InboxOutboxEngine(),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: () => [{ peerId: 'peer', connectionId: context.id }],
                resolveGroupRecipients: () => [{ peerId: 'peer', connectionId: context.id }],
                resolveBroadcastRecipients: () => [],
                resolvePeerIdForConnection: () => 'peer'
            }
        });
        onTestFinished(() => service.dispose());
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.chat', contextId: 'room', resourceId: 'receipt-mode' },
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, qos: { ack: { algo: 'receiver' }, durability: { algo: 'volatile' } } }
            }
        );
        const unicast = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'chat', contextId: 'direct', resourceId: 'receipt-unicast' },
                toPeerId: 'peer',
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, qos: { ack: { algo: 'receiver' }, durability: { algo: 'volatile' } } }
            }
        );

        await service.enqueueOutboxIfAbsent(message);
        expect(
            (await service.enqueueOutboxIfAbsent(unicast, {
                admittedAudience: undefined,
                admittedConnectionGenerationIds: undefined,
                recipientScope: { applicationId: 'app', workspaceId: 'workspace' }
            }))
                .verdict
        ).toMatchObject({ kind: 'admitted' });

        expect(await store.readReceiptState({ originPeerId: 'server', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['peer'], ackedPeerIds: [] });
    });

    it('expects the frozen audience of an outbox-fanned multicast, never a session that joined after it froze', async () => {
        const fixture = createPlanningFixture(['b', 'c', 'late-joiner']);
        const frozen = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'frozen-audience' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
            }
        );
        const message = { ...frozen, targets: { ...frozen.targets!, recipientPeerIds: ['b', 'c'], snapshotVersion: 3 } };

        await fixture.service.enqueueOutboxIfAbsent(message);
        await drainEngine(fixture.engine);
        await expect.poll(() => fixture.sockets.get('c')!.sent.length).toBe(1);
        await drainEngine(fixture.engine);

        expect(await fixture.store.readReceiptState({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'], ackedPeerIds: [] });
        expect(fixture.sockets.get('late-joiner')!.sent).toEqual([]);
    });

    it.each(
        [
            { algo: 'hop', expectedPeerIds: ['b'] },
            { algo: 'subtree', expectedPeerIds: ['b'] },
            { algo: 'receiver', expectedPeerIds: ['b', 'c', 'd'] }
        ] as const
    )('expects $expectedPeerIds of a frozen multicast under $algo when only b of it is connected here', async ({ algo, expectedPeerIds }) => {
        const fixture = createPlanningFixture(['a', 'b', 'e']);
        const multicast = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: `frozen-${algo}` },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, qos: { ack: { algo }, durability: { algo: 'local-outbox' } } }
            }
        );
        const message = { ...multicast, targets: { ...multicast.targets!, recipientPeerIds: ['b', 'c', 'd'], snapshotVersion: 3 } };

        await fixture.service.enqueueOutboxIfAbsent(message);
        await drainEngine(fixture.engine);
        await expect.poll(() => fixture.sockets.get('b')!.sent.length).toBe(1);

        expect(await fixture.store.readReceiptState({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: algo, expectedPeerIds });
        expect(fixture.sockets.get('e')!.sent).toEqual([]);
    });

    it('expects the leader its admitted audience names for a group-leader room send whose leader is connected to another instance', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'leader-elsewhere' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'group-leader' }
            }
        );

        const plan = planning.planOutboundMessage({
            message,
            phase: 'dequeue',
            hasClusterPublisher: true,
            admittedAudience: ['a', 'c'],
            admittedConnectionGenerationIds: undefined,
            audienceJudged: true
        });

        expect(plan.ackTracking).toMatchObject({ mode: 'leader', expectedPeerIds: ['c'] });
        expect(plan.preparedMessages).toMatchObject([{ kind: 'cluster-local-complete' }]);
    });

    it('a dequeue with a captured audience and no local socket plans a send to nobody here, not no-route', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => true, resolveGroupRecipients: () => [] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'captured-nobody-here' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
            }
        );
        const planWith = (admittedAudience: readonly string[] | undefined) =>
            planning.planOutboundMessage({
                message,
                phase: 'dequeue',
                hasClusterPublisher: false,
                admittedAudience,
                admittedConnectionGenerationIds: undefined,
                audienceJudged: admittedAudience !== undefined
            });

        // The captured sessions stay expected: the awaited-connection hold or the retry's re-check decides them.
        expect(planWith(['b'])).toMatchObject({
            dropReasonCode: undefined,
            preparedMessages: [],
            ackTracking: { mode: 'receiver', expectedPeerIds: ['b'] }
        });
        expect(planWith(undefined).dropReasonCode).toBe('no-route');
    });

    it('plans no recipient at dequeue for a frozen-audience row whose audience no re-check judged, and reports it', () => {
        const outcomes: WsOutboxDeliveryOutcome[] = [];
        const diagnostics: WsDeliveryDiagnosticsEvent[] = [];
        const planning = createFrozenAudiencePlanning(['b'], {
            outboundOutcome: (outcome) => outcomes.push(outcome),
            diagnostics: (event) => diagnostics.push(event)
        });
        const message = toTrackedRoomSend('unjudged-frozen');
        const planWith = (audienceJudged: boolean) =>
            planning.planOutboundMessage({
                message,
                phase: 'dequeue',
                hasClusterPublisher: false,
                admittedAudience: ['b'],
                admittedConnectionGenerationIds: undefined,
                audienceJudged,
                referenceKey: message.route
            });

        const unjudged = planWith(false);
        const reported = { outcomes: [...outcomes], diagnostics: [...diagnostics] };
        const judged = planWith(true);

        // The row completes having sent nobody, reported as the judged nobody-here path reports it.
        expect(unjudged).toMatchObject({ dropReasonCode: undefined, preparedMessages: [] });
        expect(unjudged.recordsSentPositions).toBeUndefined();
        expect(reported).toEqual({
            outcomes: [{ status: 'no-current-recipient', messageId: message.id.msgId }],
            diagnostics: [{ kind: 'no-local-recipient', topicId: 'room.chat' }]
        });
        expect(judged.preparedMessages).toMatchObject([{ peerId: 'b' }]);
        expect(outcomes).toHaveLength(1);
        expect(judged.recordsSentPositions).toEqual(['b']);
    });

    it('plans no recipient at dequeue for an unjudged frozen-audience row whose targets carry its audience', () => {
        const planning = createFrozenAudiencePlanning(['b']);
        const unfrozen = toTrackedRoomSend('unjudged-frozen-targets');
        const message = { ...unfrozen, targets: { ...unfrozen.targets!, recipientPeerIds: ['b'], snapshotVersion: 3 } };

        const plan = planning.planOutboundMessage({
            message,
            phase: 'dequeue',
            hasClusterPublisher: false,
            admittedAudience: undefined,
            admittedConnectionGenerationIds: undefined,
            audienceJudged: false
        });

        expect(plan).toMatchObject({ dropReasonCode: undefined, preparedMessages: [] });
    });

    it('leaves an unjudged dequeue as it was for a row with no frozen audience and for a cluster publication', () => {
        const message = toTrackedRoomSend('unjudged-unfrozen');
        const request = {
            message,
            phase: 'dequeue' as const,
            admittedAudience: ['b'],
            admittedConnectionGenerationIds: undefined,
            audienceJudged: false
        };

        const unfrozen = createSocketPlanning(['b'], {
            requiresFrozenAudience: () => false,
            resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }]
        }).planOutboundMessage({ ...request, hasClusterPublisher: false });
        const published = createFrozenAudiencePlanning(['b'])
            .planOutboundMessage({ ...request, hasClusterPublisher: true });

        expect(unfrozen.preparedMessages).toMatchObject([{ peerId: 'b' }]);
        expect(published.preparedMessages).toMatchObject([{ kind: 'cluster-local-complete' }]);
        expect(published.ackTracking).toMatchObject({ mode: 'receiver', expectedPeerIds: ['b'] });
    });

    it('repairs a frozen-audience row only to an audience a re-check judged', () => {
        const planning = createFrozenAudiencePlanning(['b']);
        const message = toTrackedRoomSend('unjudged-frozen-repair');
        const repairWith = (audienceJudged: boolean) =>
            planning.planRepairMessage(message, {
                trigger: 'ack-timeout',
                failedPeerIds: ['b'],
                refusedPeerIds: [],
                confirmedPeerIds: [],
                completedHopPeerIds: [],
                missingRanges: [],
                repair: { enabled: true, algo: 'retransmit', maxAttempts: 3 },
                admittedAudience: ['b'],
                audienceJudged
            });

        expect(repairWith(false)).toBeUndefined();
        expect(repairWith(true)?.preparedMessages).toMatchObject([{ peerId: 'b' }]);
    });

    it('mints the sequence of its own keyed publication and leaves a relayed keyed send unsequenced', async () => {
        const fixture = createPlanningFixture(['b']);
        const keyedSend = (senderId: string, resourceId: string, orderingKey: string) =>
            newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId,
                    route: { topicId: 'room.app.event', contextId: ROOM.groupId, resourceId },
                    groupRef: ROOM,
                    typeId: 'app.event.v1',
                    resource: {},
                    options: { ttlMs: 30_000, orderingKey }
                }
            );
        const relayed = keyedSend('a', 'relayed', toALGroupTargetKey(ROOM));

        const first = await fixture.service.enqueueOutboxIfAbsent(keyedSend('server', 'own-1', 'game-1'));
        const second = await fixture.service.enqueueOutboxIfAbsent(keyedSend('server', 'own-2', 'game-1'));
        const passed = await fixture.service.enqueueOutboxIfAbsent(relayed);
        await drainEngine(fixture.engine);
        await expect.poll(() => fixture.sockets.get('b')!.sent.length).toBe(3);

        expect([first, second].map((result) => result.message.ordering)).toEqual([
            { orderingKey: 'game-1', seq: 1 },
            { orderingKey: 'game-1', seq: 2 }
        ]);
        expect(passed.message.ordering?.seq).toBeUndefined();
        expect(fixture.backend.peek(toALOutboundSentMessageKey('ws-planning-frozen', relayed.id.msgId))?.value)
            .toMatchObject({ orderingTrackKey: null, orderingSeq: null });
        expect(fixture.sockets.get('b')!.sent.map((frame) => decodeSentALMessage(frame).ordering?.seq))
            .toEqual([1, 2, undefined]);
    });

    it('mints no sequence for its own keyed, unsequenced message planned at dequeue', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.app.event', contextId: ROOM.groupId, resourceId: 'dequeued-keyed' },
                groupRef: ROOM,
                typeId: 'app.event.v1',
                resource: {},
                options: { ttlMs: 30_000, orderingKey: 'game-1' }
            }
        );
        const planAt = (phase: 'immediate' | 'dequeue') =>
            planning.planOutboundMessage({
                message,
                phase,
                hasClusterPublisher: false,
                admittedAudience: ['b'],
                admittedConnectionGenerationIds: undefined,
                audienceJudged: phase === 'dequeue'
            });

        expect(planAt('dequeue').mintsSequence).toBeUndefined();
        expect(planAt('immediate').mintsSequence).toBe(true);
    });

    it('records the positions of a tracked row at its dequeue, whether its outbound admitted it or a producer wrote it', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.app.event', contextId: ROOM.groupId, resourceId: 'tracked' },
                groupRef: ROOM,
                typeId: 'app.event.v1',
                resource: {},
                options: { ttlMs: 30_000, orderingKey: 'game-1', seq: 3 }
            }
        );
        const planFor = (referenceKey: { topicId: string; resourceId: string; contextId: string; }) =>
            planning.planOutboundMessage({
                message,
                phase: 'dequeue',
                hasClusterPublisher: false,
                admittedAudience: ['server', 'b'],
                admittedConnectionGenerationIds: undefined,
                audienceJudged: true,
                referenceKey
            });

        expect(planFor({ topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: 'message' }).recordsSentPositions).toEqual(['b']);
        expect(planFor(message.route).recordsSentPositions).toEqual(['b']);
    });

    it('records nothing at an immediate send and nothing for a row admitted to no audience', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.app.event', contextId: ROOM.groupId, resourceId: 'tracked' },
                groupRef: ROOM,
                typeId: 'app.event.v1',
                resource: {},
                options: { ttlMs: 30_000, orderingKey: 'game-1', seq: 3 }
            }
        );
        const planOf = (phase: 'immediate' | 'dequeue', admittedAudience: readonly string[] | undefined) =>
            planning.planOutboundMessage({
                message,
                phase,
                hasClusterPublisher: false,
                admittedAudience,
                admittedConnectionGenerationIds: undefined,
                audienceJudged: phase === 'dequeue' && admittedAudience !== undefined,
                referenceKey: message.route
            });

        expect(planOf('immediate', ['b']).recordsSentPositions).toBeUndefined();
        expect(planOf('dequeue', undefined).recordsSentPositions).toBeUndefined();
    });

    it('retains the signed expiry when planning a WS server recipient copy', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'proof-expiry' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000 }
            }
        );
        // Well formed and unverified: no WS planner reads a proof.
        const proof = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) } as const;
        const planOf = (planned: ALMessage) =>
            planning.planOutboundMessage({
                message: planned,
                phase: 'immediate',
                hasClusterPublisher: false,
                admittedAudience: ['b'],
                admittedConnectionGenerationIds: undefined,
                audienceJudged: false
            });

        const plan = planOf({ ...message, proof });

        expect(plan.msg.qos?.expiry).toEqual(message.qos?.expiry);
        expect(plan.msg.constraints?.expiresAtMs).toBe(message.constraints?.expiresAtMs);
    });

    it('keeps a volatile at-least-once room broadcast waiting to resolve its recipients at dequeue', () => {
        const server = new JsonWebSocketServer();
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: server,
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'volatile-retrying' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver', qos: { durability: { algo: 'volatile' } } }
            }
        );

        const plan = planning.planOutboundMessage({
            message,
            phase: 'immediate',
            hasClusterPublisher: false,
            admittedAudience: undefined,
            admittedConnectionGenerationIds: undefined,
            audienceJudged: false
        });

        expect(plan).toMatchObject({ dropReasonCode: undefined, lane: 'durable', preparedMessages: [] });
    });

    it('repairs a room message only to a requester of the audience it was admitted to, never to a later joiner (D24, D43)', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: {
                    requiresFrozenAudience: () => false,
                    resolveGroupRecipients: () => [
                        { peerId: 'b', connectionId: 'b' },
                        { peerId: 'late-joiner', connectionId: 'late-joiner' }
                    ]
                }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'repair-audience' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
            }
        );
        const repairRequestedBy = (requestedByPeerId: string) =>
            planning.planRepairMessage(message, {
                trigger: 'repair',
                requestedByPeerId,
                failedPeerIds: [],
                refusedPeerIds: [],
                confirmedPeerIds: [],
                completedHopPeerIds: [],
                missingRanges: [],
                repair: { enabled: true, algo: 'retransmit', maxAttempts: 3 },
                admittedAudience: ['b'],
                audienceJudged: true
            });

        expect(repairRequestedBy('late-joiner')).toBeUndefined();
        expect(repairRequestedBy('b')?.preparedMessages).toMatchObject([{ kind: 'recipient', peerId: 'b' }]);
    });

    it('merges a repair over the receipt it retains, so every peer the row expects and every confirmation stay', () => {
        const planning = new WsQueueBoxServerOutboundPlanning({
            serverPeerId: 'server',
            qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
            targetResolution: new WsQueueBoxServerTargetResolution({
                socket: new JsonWebSocketServer(),
                targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'b', connectionId: 'b' }] }
            }),
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({})
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId: 'repair-merge' },
                groupRef: ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
            }
        );

        const repair = planning.planRepairMessage(message, {
            trigger: 'repair',
            requestedByPeerId: 'b',
            failedPeerIds: [],
            refusedPeerIds: [],
            confirmedPeerIds: [],
            completedHopPeerIds: [],
            missingRanges: [],
            repair: { enabled: true, algo: 'retransmit', maxAttempts: 3 },
            admittedAudience: ['b', 'c'],
            audienceJudged: true
        });

        expect(repair?.ackTracking).toMatchObject({
            mode: 'receiver',
            expectedPeerIds: ['b'],
            expectedPeerIdsUpdate: 'merge'
        });
    });
});

/** A planner whose resolver freezes every message's audience, with an open socket for each session named. */
function createFrozenAudiencePlanning(
    openSessionIds: readonly string[],
    reporting: WsQueueBoxServerDeliveryReporting.Dependencies = {}
): WsQueueBoxServerOutboundPlanning {
    return createSocketPlanning(openSessionIds, { requiresFrozenAudience: () => true }, reporting);
}

function createSocketPlanning(
    openSessionIds: readonly string[],
    targetResolver: WsServerTargetResolver,
    reporting: WsQueueBoxServerDeliveryReporting.Dependencies = {}
): WsQueueBoxServerOutboundPlanning {
    const socket = new JsonWebSocketServer();
    for (const sessionId of openSessionIds) {
        const native = new TestWebSocket(`ws://${sessionId}`);
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: sessionId, socket: native }));
    }
    return new WsQueueBoxServerOutboundPlanning({
        serverPeerId: 'server',
        qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
        targetResolution: new WsQueueBoxServerTargetResolution({ socket, targetResolver }),
        deliveryReporting: new WsQueueBoxServerDeliveryReporting(reporting)
    });
}

/** A receipted room send from `a` at a sequence of its track, so a dequeue that sends it records positions. */
function toTrackedRoomSend(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.chat', contextId: ROOM.groupId, resourceId },
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: {},
            options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver', orderingKey: 'game-1', seq: 3 }
        }
    );
}

interface PlanningFixture {
    readonly backend: InMemoryAdmissionBackend;
    readonly service: WsQueueBoxServerService;
    readonly store: ALOutboundAdmissionStore<WsQueueBoxServerPreparedMessage>;
    readonly engine: InboxOutboxEngine;
    readonly sockets: ReadonlyMap<string, TestWebSocket>;
}

/** One server whose room resolves every session named here, each on its own open connection. */
function createPlanningFixture(roomPeerIds: readonly string[]): PlanningFixture {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'ws-planning-frozen',
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        namespace: 'ws-planning-frozen',
        backend,
        supersedenceTrackTtlMs: 300_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const server = new JsonWebSocketServer();
    const sockets = new Map<string, TestWebSocket>();
    for (const peerId of roomPeerIds) {
        const native = new TestWebSocket(`ws://${peerId}`);
        native.open();
        attachTestWebSocket(server, new ConnectionContext({ id: peerId, socket: native }));
        sockets.set(peerId, native);
    }
    const roomRecipients: readonly WsServerResolvedRecipient[] = roomPeerIds.map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        name: 'server',
        socket: server,
        outbox: backend.workQueue,
        outboundStores: { admissionStore: store, workQueue: backend.workQueue },
        queueEngine: engine,
        targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => roomRecipients }
    });
    onTestFinished(() => service.dispose());
    return { backend, service, store, engine, sockets };
}
