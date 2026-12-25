import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import {
    signALPublicationProof,
    verifyALPublicationProof
} from '@shared/al-contracts/publication-proof/al-publication-proof.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import * as shared from '@shared/mod.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createSigningKeyPair, importEcdsaP256PublicKey } from '@shared/signature/ecdsa-p256-signature.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import {
    captureOutboundWorkRunnable,
    createOutboundRuntimeWithWorkTask,
    loseOutboundCommitAttempts,
    peekOutboundWorkReadyAt,
    runOutboundWorkTask
} from './alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from './alm/outbound-test-payload.ts';
import { NO_RTC_GRANTED_TOPICS } from './multicast/rtc-granted-topic-reader-fixtures.ts';
import { signPublication } from './multicast/rtc-publication-proof-fixtures.ts';
import { createRoomPublicationVerifier, KEYLESS_PUBLICATION_VERIFIER } from './multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './multicast/rtc-topic-subscription-reader-fixtures.ts';
import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from './signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from './webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './webrtc/rtc-send-clocks-fixture.ts';

interface CapturedRtcConnection extends shared.WebRtcConnectionService {
    readonly sendByPeerId: ReadonlyMap<string, readonly object[]>;
}

describe('multicast QoS integration', () => {
    beforeEach(() =>
        onTestFinished(() => {
            vi.restoreAllMocks();
        })
    );
    it.each(['current', 'revoked', 'expired'] as const)(
        'replays a conflicted forwarding admission with captured ingress and %s authority',
        async (authority) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            onTestFinished(() => {
                vi.useRealTimers();
            });
            const connectionService = createConnectionService(['relay', 'peer-2', 'peer-3']);
            const groups = createReadableCache({ 'group-1': createGroupSnapshot(['self', 'origin', 'relay', 'peer-2', 'peer-3']) });
            const overlays = createReadableCache({ [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['relay', 'peer-2']) });
            const engine = new InboxOutboxEngine();
            onTestFinished(() => engine.stop());
            const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, queueEngine: engine });
            const store = resources.admissionStore;
            // Another commit of the forwarded message lands before each of its attempts, so every attempt loses its
            // message's fence and the forwarding admission is retained.
            loseOutboundCommitAttempts(store);
            const holdClaims = vi.spyOn(resources.workQueue, 'reserveEntries').mockResolvedValue(new Map());
            const dependencies: shared.WebRtcOverlayMulticastManager.Dependencies = {
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService,
                groupCache: groups,
                overlayCache: overlays,
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (id) => new shared.WebRtcOverlayMulticastService(id, connectionService),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: resources,
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: createRoomPublicationVerifier(groups),
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            };
            const initial = new shared.WebRtcOverlayMulticastManager(dependencies);
            onTestFinished(() => initial.dispose());
            // Every room send reaches a relay frozen and signed by its origin, so the relay forwards only that frame.
            const unfrozen = shared.newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'origin',
                    route: { topicId: 'chat', resourceId: 'pending-forward', contextId: 'group-1' },
                    groupRef: groupRef('group-1'),
                    typeId: 'chat.message',
                    resource: { text: 'forwarded' },
                    options: { ttlMs: 1_000, ttlHops: 3 }
                }
            );
            const message = await signPublication(
                ROOM_PUBLICATION_CRYPTO,
                toALFrozenMulticastMessage(unfrozen, { recipientPeerIds: ['self', 'relay', 'peer-2', 'peer-3'], snapshotVersion: 1 })
            );
            expect(await initial.forwardIfRequired(message, 'relay')).toHaveLength(1);
            expect(await store.readSentMessage(message.id.msgId)).toBeUndefined();
            expect(connectionService.sendByPeerId.size).toBe(0);
            await initial.dispose();
            holdClaims.mockRestore();
            if (authority === 'revoked') {
                const current = createGroupSnapshot(['self', 'origin', 'relay', 'peer-2', 'peer-3']);
                groups.accept('group-1', {
                    ...current,
                    activeSessions: current.activeSessions.map((session) =>
                        session.sessionId === 'relay' ? { ...session, expiresAtEpochMs: Date.now() } : session
                    )
                });
            }
            if (authority === 'expired') {
                vi.setSystemTime(message.constraints!.expiresAtMs!);
            }
            overlays.accept(toScopedOverlayId(groupRef('group-1')), createOverlayInfo(['relay', 'peer-2', 'peer-3']));
            const restarted = new shared.WebRtcOverlayMulticastManager(dependencies);
            onTestFinished(() => restarted.dispose());
            await vi.waitFor(async () => {
                await engine.runOnce();
                expect(await peekOutboundWorkReadyAt(resources.workQueue, store.namespace)).toBeUndefined();
            });
            expect(connectionService.sendByPeerId.get('peer-2') ?? []).toHaveLength(authority === 'current' ? 1 : 0);
            expect(connectionService.sendByPeerId.get('peer-3') ?? []).toEqual([]);
            expect((await store.readSentMessage(message.id.msgId)) !== undefined).toBe(authority === 'current');
            if (authority === 'current') {
                expect(connectionService.sendByPeerId.get('peer-2')?.[0]).toMatchObject({
                    constraints: { ttlHops: 2 },
                    // The copy names its sender and the hops this dispatch addresses (R-S2c-ii-8).
                    diagnostics: { visitedPeerIds: ['self', 'peer-2'] }
                });
            }
        }
    );
    it.each([false, true])('keeps RTC_OUTBOX room-authority waiting neutral; authority arrives at expiry: %s', async (atExpiry) => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const connectionService = createConnectionService(['peer-1']);

        const groups = createReadableCache<GroupSnapshot>({});
        const overlays = createReadableCache<OverlayInfo>({});
        const base = createResourceInboxResilience();
        const resilience = new shared.ResourceInboxResilience({ ...base, retryPolicy: { ...base.retryPolicy, maxAttempts: 1 } });
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const drainOnce = captureOutboundWorkRunnable(engine);
        const manager = new shared.WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService,
            groupCache: groups,
            overlayCache: overlays,
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (id) => new shared.WebRtcOverlayMulticastService(id, connectionService),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: undefined,
            outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, queueEngine: engine }),
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: resilience,
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const message = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'chat', resourceId: 'waiting-authority', contextId: 'group-1' },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000 }
            }
        );
        const entry = shared.QueueBoxUtilities.toResourceEntryFromMsg(message, shared.EnqueuedType.RTC_OUTBOX, Temporal.Now.instant());
        await manager.outbox.enqueue(entry);
        const failure = vi.spyOn(resilience, 'failure');
        const success = vi.spyOn(resilience, 'success');
        await drainOnce();
        // One claim holds the row and re-checks the authority in memory: 25 re-checks write nothing.
        for (let recheck = 0; recheck < 25; recheck += 1) {
            await vi.advanceTimersByTimeAsync(50);
            const held = await manager.outbox.getItem(entry.key);
            expect(held?.status).toBe(shared.EntityStatus.RESERVED);
            expect(held?.dequeueAudit.attempts).toBe(1);
            expect(held?.audit.expiryTs.equals(entry.audit.expiryTs)).toBe(true);
        }
        expect(failure).not.toHaveBeenCalled();
        expect(success).not.toHaveBeenCalled();
        expect(connectionService.sendByPeerId.size).toBe(0);
        if (atExpiry) {
            vi.setSystemTime(entry.audit.expiryTs.epochMilliseconds);
        }
        groups.set('group-1', createGroupSnapshot(['self', 'peer-1']));
        overlays.set(toScopedOverlayId(groupRef('group-1')), createOverlayInfo(['peer-1']));
        // The next re-check releases the row, due 1 ms later; the first drain admits it, the follow-up batch sends.
        await vi.advanceTimersByTimeAsync(51);
        await drainOnce();
        await drainOnce();
        expect(connectionService.sendByPeerId.get('peer-1') ?? []).toHaveLength(atExpiry ? 0 : 1);
        expect(success).toHaveBeenCalledTimes(atExpiry ? 0 : 1);
        expect(failure).not.toHaveBeenCalled();
    });

    it('uses the shared handling planner to produce forwarding copies', () => {
        const connectionService = createConnectionService([
            'peer-1',
            'peer-2',
            'peer-3'
        ]);
        const service = new shared.WebRtcOverlayMulticastService(
            'group-1',
            connectionService
        );
        const msg = {
            ...shared.newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender-1',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-1',
                        contextId: 'group-1'
                    },
                    groupRef: groupRef('group-1'),
                    typeId: 'chat.typing.v1',
                    resource: {
                        text: 'typing'
                    },
                    options: {
                        ttlHops: 2,
                        qos: {
                            fanout: {
                                algo: 'limit',
                                opts: {
                                    limit: 1
                                }
                            },
                            durability: {
                                algo: 'volatile'
                            }
                        }
                    }
                }
            ),
            diagnostics: {
                visitedPeerIds: ['peer-3']
            }
        };

        const plan = service.createForwardingPlan(
            msg,
            createOverlayContext(['self', 'sender-1', 'peer-1', 'peer-2', 'peer-3'], [
                'peer-1',
                'peer-2',
                'peer-3'
            ]),
            { fromPeerId: 'peer-1', awaitedChildPeerIds: [], qos: undefined }
        );

        expect(plan.handlingPlan.dropReason).toBeUndefined();
        expect(plan.handlingPlan.forwarding.persist).toBe(false);
        expect(plan.handlingPlan.forwarding.nextHopPeerIds).toEqual(['peer-2']);
        expect(plan.handlingPlan.ack.algo).toBe('none');
        expect(plan.transportMessages).toHaveLength(1);
        expect(plan.transportMessages[0].constraints?.ttlHops).toBe(1);
        expect(plan.transportMessages[0].diagnostics?.visitedPeerIds).toEqual([
            'peer-3',
            'self',
            'peer-2'
        ]);
        expect(plan.transportMessages[0].forwarding?.nextHopPeerIds).toEqual([
            'peer-2'
        ]);
    });

    it('keeps a signed frame\'s publication proof valid on every forwarding copy', async () => {
        const subtle = globalThis.crypto.subtle;
        const keyPair = (await createSigningKeyPair(subtle)).fold((failure) => {
            throw new Error(failure.message);
        }, (pair) => pair);
        const publicKey = (await importEcdsaP256PublicKey(subtle, keyPair.publicJwk)).fold((failure) => {
            throw new Error(failure.message);
        }, (key) => key);
        const message = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-1',
                route: { topicId: 'chat', resourceId: 'msg-1', contextId: 'group-1' },
                groupRef: groupRef('group-1'),
                typeId: 'chat.typing.v1',
                resource: {
                    text: 'typing'
                },
                options: { ttlHops: 2, qos: { durability: { algo: 'volatile' } } }
            }
        );
        const signed = (await signALPublicationProof({ subtle, keyPair, message })).fold((failure) => {
            throw new Error(failure.message);
        }, (proven) => proven);
        const service = new shared.WebRtcOverlayMulticastService('group-1', createConnectionService(['peer-1', 'peer-2', 'peer-3']));

        const plan = service.createForwardingPlan(
            signed,
            createOverlayContext(['self', 'sender-1', 'peer-1', 'peer-2', 'peer-3'], ['peer-1', 'peer-2', 'peer-3']),
            { fromPeerId: 'peer-1', awaitedChildPeerIds: [], qos: undefined }
        );

        expect(plan.transportMessages).toHaveLength(2);
        for (const copy of plan.transportMessages) {
            expect(copy.constraints?.ttlHops).toBe(1);
            expect((await verifyALPublicationProof({ subtle, publicKey, message: copy })).left).toBeUndefined();
        }
    });

    it('sends volatile multicast immediately instead of queueing it', async () => {
        const connectionService = createConnectionService(['peer-1']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'group-1': createGroupSnapshot(['self', 'peer-1'])
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['peer-1'])
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-2',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.typing.v1',
                resource: {
                    text: 'typing'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        const result = await enqueueRtcAndDrain(manager, msg);
        const reserved = await manager.outbox.reserveEntries({
            typeIds: new Set([shared.EnqueuedType.RTC_OUTBOX]),
            statusIds: new Set([shared.EntityStatus.NEW]),
            reservationInput: 10
        });

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toMatchObject([{ status: shared.EntityStatus.COMPLETED }]);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });

    it('admits a volatile at-least-once multicast before native submission', async () => {
        const connectionService = createConnectionService(['peer-1']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'group-1': createGroupSnapshot(['self', 'peer-1'])
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['peer-1'])
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    reliability: 'at-least-once',
                    qos: { ack: { algo: 'subtree' } }
                }
            }
        );

        const result = await enqueueRtcAndDrain(manager, msg);
        const reserved = await manager.outbox.reserveEntries({
            typeIds: new Set([shared.EnqueuedType.RTC_OUTBOX]),
            statusIds: new Set([shared.EntityStatus.NEW]),
            reservationInput: 10
        });

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toHaveLength(1);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });

    it('dequeues durable multicast through the shared outbound runtime', async () => {
        const connectionService = createConnectionService(['peer-1']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'group-1': createGroupSnapshot(['self', 'peer-1'])
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['peer-1'])
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3b',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello again'
                },
                options: {
                    reliability: 'at-least-once',
                    qos: { ack: { algo: 'subtree' } }
                }
            }
        );

        await enqueueRtcAndDrain(manager, msg);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
    });

    it('repairs multicast ack timeouts by rerouting to an alternate parent', async () => {
        vi.useFakeTimers();

        onTestFinished(() => {
            vi.useRealTimers();
        });

        const connectionService = createConnectionService(['peer-1', 'peer-2']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'group-1': createGroupSnapshot(['self', 'peer-1', 'peer-2'])
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['peer-1', 'peer-2'])
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3c',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'repair via alternate parent'
                },
                options: {
                    qos: {
                        delivery: {
                            algo: 'at-least-once'
                        },
                        durability: {
                            algo: 'volatile'
                        },
                        ack: {
                            algo: 'hop',
                            opts: {
                                timeoutMs: 100
                            }
                        },
                        retry: {
                            algo: 'exp-backoff',
                            opts: {
                                maxAttempts: 1
                            }
                        },
                        repair: {
                            algo: 'retransmit',
                            opts: {
                                maxRepairs: 1
                            }
                        },
                        fanout: {
                            algo: 'limit',
                            opts: {
                                limit: 1
                            }
                        }
                    }
                }
            }
        );

        await enqueueRtcAndDrain(manager, msg);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(connectionService.sendByPeerId.get('peer-2')).toBeUndefined();

        await vi.advanceTimersByTimeAsync(100);
        await vi.waitFor(() => expect(connectionService.sendByPeerId.get('peer-2')).toHaveLength(1));

        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(connectionService.sendByPeerId.get('peer-2')).toHaveLength(1);
        expect(
            connectionService.sendByPeerId.get('peer-2')?.[0]
        ).toMatchObject({ id: { msgId: msg.id.msgId } });
    });

    it.each(['current', 'missing', 'removed'] as const)('requires %s room authority before targeted repair effects', async (authority) => {
        const connectionService = createConnectionService(['peer-1', 'peer-2']);

        const snapshot = createGroupSnapshot(['self', 'peer-1', 'peer-2']);
        const groups = createReadableCache({ 'group-1': snapshot });
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: groups,
                overlayCache: createReadableCache({
                    [toScopedOverlayId(groupRef('group-1'))]: createOverlayInfo(['peer-1', 'peer-2'])
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3d',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'repair just one peer'
                },
                options: {
                    reliability: 'at-least-once',
                    qos: {
                        ack: { algo: 'subtree' },
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await enqueueRtcAndDrain(manager, msg);
        if (authority === 'missing') {
            groups.clearAll();
        }
        else if (authority === 'removed') {
            groups.set('group-1', {
                ...snapshot,
                members: snapshot.members.map((member) =>
                    member.principalId === 'peer-2' && member.status === 'active'
                        ? { ...member, status: 'removed', removed: member.updated }
                        : member
                )
            });
        }
        await manager.acceptControlMessage(
            shared.newALRepairControlMessage(
                { v: 4, msgId: 'repair-control', senderId: 'peer-2', ts: Date.now(), traceId: 'trace-multicast-policy-integration' },
                { fromPeerId: 'peer-2', toPeerId: 'self', msgId: msg.id.msgId, reason: 'retransmit', observedAtEpochMs: Date.now() }
            )
        );

        await runOutboundWorkTask(manager);

        if (authority === 'current') {
            await vi.waitFor(() => expect(connectionService.sendByPeerId.get('peer-2')).toHaveLength(2));
        }
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(connectionService.sendByPeerId.get('peer-2')).toHaveLength(authority === 'current' ? 2 : 1);
        if (authority === 'current') {
            expect(connectionService.sendByPeerId.get('peer-2')?.[1]).toMatchObject({ id: { msgId: msg.id.msgId } });
        }
        await manager.dispose();
    });

    it('sends volatile unicast immediately through the same planning path', async () => {
        const connectionService = createConnectionService(['peer-1']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({}),
                overlayCache: createReadableCache({}),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-4',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-4',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'private hello'
                }
            }
        );

        const result = await enqueueRtcAndDrain(manager, msg);
        const reserved = await manager.outbox.reserveEntries({
            typeIds: new Set([shared.EnqueuedType.RTC_OUTBOX]),
            statusIds: new Set([shared.EntityStatus.NEW]),
            reservationInput: 10
        });

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toMatchObject([{ status: shared.EntityStatus.COMPLETED }]);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });

    it('does not call raw RTC send when the next-hop channel is not open', async () => {
        const connectionService = createConnectionService(['peer-1'], {
            'peer-1': 'connecting'
        });

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({}),
                overlayCache: createReadableCache({}),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-4b',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-4b',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'warming hello'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await enqueueRtcAndDrain(manager, msg);

        expect(connectionService.sendByPeerId.get('peer-1')).toBeUndefined();
    });

    it('admits durable unicast actions without a second physical queue copy', async () => {
        const connectionService = createConnectionService(['peer-1']);

        const manager = createOutboundRuntimeWithWorkTask(() =>
            new shared.WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({}),
                overlayCache: createReadableCache({}),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new shared.WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: ROOM_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-5',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-5',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'durable hello'
                },
                options: {
                    qos: {
                        delivery: {
                            algo: 'at-least-once'
                        },
                        durability: {
                            algo: 'local-outbox'
                        },
                        ack: {
                            algo: 'hop',
                            opts: {
                                timeoutMs: 1_500
                            }
                        },
                        retry: {
                            algo: 'exp-backoff',
                            opts: {
                                maxAttempts: 4
                            }
                        }
                    }
                }
            }
        );

        const result = await enqueueRtcAndDrain(manager, msg);
        const reserved = await manager.outbox.reserveEntries({
            typeIds: new Set([shared.EnqueuedType.RTC_OUTBOX]),
            statusIds: new Set([shared.EntityStatus.NEW]),
            reservationInput: 10
        });

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(result.entries).toHaveLength(1);
        expect(connectionService.sendByPeerId.get('peer-1')).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });
});

/** Admits a message and waits for the one owner batch the admission committed, the way the worker does. */
async function enqueueRtcAndDrain(
    manager: shared.WebRtcOverlayMulticastManager,
    msg: shared.ALMessage
): Promise<shared.ALOutboundEnqueueResult> {
    const result = await manager.enqueueIfAbsent(msg);
    await runOutboundWorkTask(manager);
    return result;
}

function createConnectionService(connectedPeerIds: readonly string[], readyStates: Readonly<Record<string, RTCDataChannelState>> = {}): CapturedRtcConnection {
    const sendByPeerId = new Map<string, object[]>();
    const peers = new Map(connectedPeerIds.map((peerId) => [peerId, createRtcPeer(peerId, readyStates[peerId] ?? 'open', sendByPeerId)]));
    const connectionService = new shared.WebRtcConnectionService({ send: async () => undefined, connect: async () => undefined }, {
        sessionId: 'self',
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        dataChannelName: 'test',
        rtcSignalingTopicId: 'rtc-signaling'
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        writeRetainedSignalsDueNow: async () => [],
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    vi.spyOn(connectionService, 'readyPeerIdsForLane').mockReturnValue(connectedPeerIds);
    vi.spyOn(connectionService, 'readPeer').mockImplementation((peerId) => peers.get(peerId));
    return Object.assign(connectionService, { sendByPeerId });
}

function createRtcPeer(peerId: string, readyState: RTCDataChannelState, sendByPeerId: Map<string, object[]>): WebRtcConnectionService.Peer {
    const connection = new shared.QRtcPeerConnection({ send: async () => undefined }, {
        sessionId: 'self',
        peerSessionId: peerId,
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    const channel = new shared.QRtcDataChannel(connection, {
        clocks: createAgreeingRtcSendClocks(),
        faultPort: createPassThroughTransportFaultPort(),
        peerId,
        dataChannelName: 'test'
    });
    const health = channel.readHealth();
    vi.spyOn(channel, 'readHealth').mockReturnValue({ ...health, readyState });
    vi.spyOn(channel, 'sendJson').mockImplementation((message) => {
        if (typeof message !== 'object' || message === null) {
            throw new Error('Expected an RTC message object');
        }
        const sent = sendByPeerId.get(peerId) ?? [];
        sent.push(message);
        sendByPeerId.set(peerId, sent);
        return { status: 'sent', bufferedAmount: 0 };
    });
    return { peerId, connection, channel, channels: new Map([['reliable', channel]]), media: new shared.QRtcMediaChannel(connection, { peerId }) };
}

function createOverlayContext(
    memberSessionIds: readonly string[],
    nextHopSessionIds: readonly string[]
): shared.OverlayMulticasterContext {
    return {
        nowMs: Date.now(),
        overlayId: 'group-1',
        room: createGroupSnapshot(memberSessionIds),
        overlay: createOverlayInfo(nextHopSessionIds),
        layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null }
    };
}

function createGroupSnapshot(memberSessionIds: readonly string[]): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...groupRef('group-1'), sessionIds: memberSessionIds });
    const causalRevision = { groupRevision: 1, presenceRevision: 0 };
    return {
        ...snapshot,
        causalRevision,
        group: { ...snapshot.group, acceptedLayoutIdentity: { ...causalRevision, version: 1, state: 'active' } },
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: Date.now() + 60_000, publicationKey: ROOM_PUBLICATION_KEY }))
    };
}

function createOverlayInfo(nextHopSessionIds: readonly string[]): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: 1,
            presenceRevision: 0
        },
        provenance: 'server',
        state: 'active',
        overlayId: 'group-1',
        groupRef: groupRef('group-1'),
        topology: 'star',
        name: 'Group 1',
        createdByClientId: 'owner',
        createdAtEpochMs: 1,
        nextHopSessionIds,
        nextHopsBySessionId: undefined,
        degreeLimit: nextHopSessionIds.length,
        overlayVersion: 1,
        updatedAtEpochMs: 1
    };
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

function createReadableCache<T>(valuesByKey: Record<string, T>): LatestRepository<string, T> {
    const cache = new LatestRepository<string, T>();
    for (const [key, value] of Object.entries(valuesByKey)) {
        cache.accept(key, value);
    }
    return cache;
}

function createResourceInboxResilience() {
    return shared.ResourceInboxResilience.createDefault(
        new shared.CircuitBreakerPolicy(
            10,
            Temporal.Duration.from({ seconds: 10 }),
            Temporal.Duration.from({ seconds: 10 }),
            Temporal.Duration.from({ seconds: 10 })
        )
    );
}
