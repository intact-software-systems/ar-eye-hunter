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
import {
    newALMulticastMessage,
    newALUnicastMessage,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { EnqueuedType, type OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import type { OverlayMulticasterContext } from '@shared/multicast/overlay-multicast-contracts.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { WebRtcOverlayMulticastService } from '@shared/multicast/web-rtc-overlay-multicast-service.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    CircuitBreaker,
    CircuitBreakerPolicy,
    toCircuitBreaker
} from '@shared/resilience/circuit-breaker.ts';
import { RateLimiter, toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '@shared/webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import {
    createOutboundRuntimeWithWorkTask,
    drainEngine,
    runOutboundWorkTask
} from './alm/outbound-runtime-test-fixture.ts';
import { NO_RTC_GRANTED_TOPICS } from './multicast/rtc-granted-topic-reader-fixtures.ts';
import { signPublication } from './multicast/rtc-publication-proof-fixtures.ts';
import { createRoomPublicationVerifier, KEYLESS_PUBLICATION_VERIFIER } from './multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './multicast/rtc-topic-subscription-reader-fixtures.ts';
import {
    ROOM_PUBLICATION_CRYPTO,
    ROOM_PUBLICATION_KEY,
    UNAVAILABLE_PUBLICATION_CRYPTO
} from './signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from './webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './webrtc/rtc-send-clocks-fixture.ts';

interface CapturedRtcChannel extends QRtcDataChannel {
    readonly sendCalls: readonly object[][];
}

describe('WebRtc overlay services', () => {
    beforeEach(() =>
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        })
    );

    it.each([false, true])('retains eligible queue work only when its owner is disposed (disposed=%s)', async (disposed) => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        const peer: { channel: CapturedRtcChannel | undefined; } = { channel: undefined };
        const connectionService = createConnectionService(['peer-1'], { 'peer-1': peer });
        const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage });
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService,
                groupCache: new LatestRepository(),
                overlayCache: new LatestRepository(),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) => new WebRtcOverlayMulticastService(overlayId, connectionService),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: resources,
                circuitBreaker: toCircuitBreaker(),
                rateLimiter: toRateLimiter(),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'chat', resourceId: 'dispose-owned-work', contextId: 'conversation-1' },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: { text: 'wait for the channel' },
                options: { ttlMs: 120_000, qos: { durability: { algo: 'local-outbox' } } }
            }
        );
        await enqueueRtcAndDrain(manager, message);
        const key = (await manager.outbox.getAllKeys()).find((candidate) => candidate.topicId === 'AL_OUTBOUND');
        expect(key).toBeDefined();
        const waiting = await manager.outbox.getItem(key!);
        expect(waiting).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 0 } });
        expect(waiting!.dequeueAudit.nextTs).toBeDefined();
        const nowMs = Date.now();
        const readyAtMs = waiting!.dequeueAudit.nextTs!.epochMilliseconds;
        expect(readyAtMs).toBeGreaterThan(nowMs);
        expect(readyAtMs).toBeLessThan(message.constraints!.expiresAtMs!);
        expect(vi.getTimerCount()).toBeGreaterThan(0);
        if (disposed) {
            await manager.dispose();
        }
        peer.channel = createOpenRtcChannel();
        await vi.advanceTimersByTimeAsync(readyAtMs - nowMs + 1);
        await resources.queueEngine.runOnce();
        if (disposed) {
            expect(peer.channel.sendCalls).toEqual([]);
            expect(await manager.outbox.getItem(key!)).toEqual(waiting);
        }
        else {
            expect(peer.channel.sendCalls).toHaveLength(1);
            expect(peer.channel.sendCalls[0]?.[0]).toMatchObject({ id: message.id });
            await manager.dispose();
        }
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([false, true])('holds admitted forwarding until its exact room snapshot catches up again (durable=%s)', async (durable) => {
        vi.useFakeTimers();
        const channel = createOpenRtcChannel();
        const connection = createConnectionService(['peer-1', 'peer-2'], { 'peer-2': { channel } });
        const context = createOverlayContext(['self', 'peer-1', 'peer-2'], ['peer-1', 'peer-2'], groupRef('group-1'));
        const current = { ...context.room, group: { ...context.room.group, snapshotVersion: 5 } };
        const groups = createReadableCache({ 'group-1': current });
        const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage });
        const commit = resources.admissionStore.commitBundle.bind(resources.admissionStore);
        vi.spyOn(resources.admissionStore, 'commitBundle').mockImplementationOnce(async (...args) => {
            const result = await commit(...args);
            groups.accept('group-1', { ...current, group: { ...current.group, snapshotVersion: 4 } });
            return result;
        });
        const manager = new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: connection,
            groupCache: groups,
            overlayCache: createReadableCache({ [toScopedOverlayId(context.room.group)]: context.overlay }),
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (overlayId) => new WebRtcOverlayMulticastService(overlayId, connection),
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
            selfPrincipalId: connection.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const unsigned = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: { topicId: 'chat', contextId: 'group-1', resourceId: 'snapshot-forward' },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: { text: 'forward only while current' },
                options: {
                    minSnapshotVersion: 5,
                    ack: 'none',
                    reliability: durable ? 'at-least-once' : 'best-effort',
                    qos: { durability: { algo: durable ? 'local-outbox' : 'volatile' } }
                }
            }
        );
        // `peer-1`'s copy as its origin sends it: frozen at the room's snapshot, bound to its expiry, and signed.
        const message = await signPublication(ROOM_PUBLICATION_CRYPTO, {
            ...unsigned,
            targets: { mode: 'multicast', groupRef: groupRef('group-1'), minSnapshotVersion: 5, recipientPeerIds: ['self', 'peer-2'], snapshotVersion: 5 },
            constraints: { ...unsigned.constraints, expiresAtMs: unsigned.id.ts + 30_000 }
        });
        try {
            await manager.verifyPublicationProof(message);
            expect(manager.planIncomingMessage(message, { kind: 'rtc-peer', peerId: 'peer-1' }, { nowMs: Date.now(), copy: 'arriving' }).dropReason)
                .toBeUndefined();
            expect(await manager.forwardIfRequired(message, 'peer-1')).toHaveLength(1);
            groups.accept('group-1', { ...current, group: { ...current.group, snapshotVersion: 4 } });
            await vi.advanceTimersByTimeAsync(0);
            expect(channel.sendCalls).toEqual([]);

            groups.accept('group-1', current);
            await vi.advanceTimersByTimeAsync(1_000);
            expect(channel.sendCalls).toHaveLength(1);
        }
        finally {
            await manager.dispose();
        }
    });

    it('keeps originating copies transport-ready, naming the sender and its addressed hops as visited, ttl unchanged', () => {
        const connectionService = createConnectionService(['peer-1', 'peer-2']);
        const service = new WebRtcOverlayMulticastService(
            'group-1',
            connectionService
        );
        const msg = {
            ...newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-1',
                        contextId: 'group-1'
                    },
                    groupRef: groupRef('group-1'),
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'hello'
                    },
                    options: {
                        ttlHops: 3,
                        qos: {
                            durability: {
                                algo: 'volatile'
                            }
                        }
                    }
                }
            ),
            diagnostics: {
                visitedPeerIds: ['peer-z']
            }
        };

        const plan = service.createOriginatingPlan(
            msg,
            createOverlayContext(['self', 'peer-1', 'peer-2'], ['peer-1', 'peer-2'], groupRef('group-1')),
            { awaitedChildPeerIds: [], qos: undefined }
        );

        expect(plan.handlingPlan.dropReason).toBeUndefined();
        expect(plan.transportMessages).toHaveLength(2);
        expect(plan.handlingPlan.forwarding.nextHopPeerIds).toEqual([
            'peer-1',
            'peer-2'
        ]);

        for (const transportMessage of plan.transportMessages) {
            expect(transportMessage.constraints?.ttlHops).toBe(3);
            // Each copy names every hop of the dispatch, so no recipient relays to a sibling (R-S2c-ii-8).
            expect(transportMessage.diagnostics?.visitedPeerIds).toEqual(['peer-z', 'self', 'peer-1', 'peer-2']);
            expect(transportMessage.forwarding?.overlayId).toBe('group-1');
            expect(transportMessage.forwarding?.nextHopPeerIds).toHaveLength(1);
        }
    });

    it('skips volatile immediate sends when no rtc channel exists for the planned next hop', async () => {
        const connectionService = createConnectionService(['peer-1']);
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-2',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-2',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'send if present'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'unroutable', reason: 'no-route' },
            entries: []
        });

        const reserved = await manager.outbox.reserveEntries({
            typeIds: new Set([EnqueuedType.RTC_OUTBOX]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 10
        });

        expect(reserved.size).toBe(0);
    });

    // Ruling 3 (S3a): the missing-channel tolerance keys on awaiting a route, not on persisting. A volatile
    // at-least-once send retries, so it waits for its hop's channel instead of falling back.
    it('admits a volatile at-least-once immediate send whose next hop has no rtc channel yet', async () => {
        const connectionService = createConnectionService(['peer-1']);
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const msg: ALMessage = {
            ...newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender-2',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-awaits-channel',
                        contextId: 'conversation-1'
                    },
                    toPeerId: 'peer-1',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'send once the channel opens'
                    }
                }
            ),
            delivery: { reliability: 'at-least-once', ack: 'none' }
        };

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'admitted', durable: false }
        });
    });

    it('skips outbound messages without targets or next hop', async () => {
        const warnings = captureWarnings();
        const connectionService = createConnectionService(['peer-1']);
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-no-targets',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-no-targets',
                    contextId: 'conversation-1'
                },
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'no target'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'unroutable', reason: 'no-route' },
            entries: []
        });
        expect(warnings).toEqual([]);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('answers no-route for a volatile multicast while room authority is missing', async () => {
        const connectionService = createConnectionService(['peer-1']);
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-missing-context',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-missing-context',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'missing context'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'unroutable', reason: 'no-route' },
            entries: []
        });
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('skips multicast sends when no next hop is planned', async () => {
        const warnings = captureWarnings();

        const connectionService = createConnectionService([]);
        const context = createOverlayContext(['self', 'peer-1'], [], groupRef('group-1'));
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({ 'group-1': context.room }),
                overlayCache: createReadableCache({ [toScopedOverlayId(context.room.group)]: context.overlay }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-no-next-hop',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'no next hop'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'unroutable', reason: 'no-route' },
            entries: []
        });
        expect(warnings).toEqual([]);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('resolves multicast room context from target groupRef when group ids collide', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-b'], {
            'peer-b': {
                channel
            }
        });
        const workspaceA = createOverlayContext(
            ['self', 'peer-a'],
            ['peer-a'],
            {
                applicationId: 'app-1',
                groupId: 'shared-room',
                workspaceId: 'workspace-a'
            }
        );
        const workspaceB = createOverlayContext(
            ['self', 'peer-b'],
            ['peer-b'],
            {
                applicationId: 'app-1',
                groupId: 'shared-room',
                workspaceId: 'workspace-b'
            }
        );
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'shared-room': workspaceA.room,
                    'workspace-b-room': workspaceB.room
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(workspaceB.room.group)]: workspaceB.overlay
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new WebRtcOverlayMulticastService(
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
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-scoped',
                    contextId: 'shared-room'
                },
                groupRef: workspaceB.room.group,
                typeId: 'chat.message.v1',
                resource: {
                    text: 'scoped multicast'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'admitted', durable: false },
            entries: [{ status: EntityStatus.COMPLETED }]
        });
        expect(channel.sendCalls).toHaveLength(1);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('rejects a cached overlay whose groupRef belongs to another workspace', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-b'], {
            'peer-b': {
                channel
            }
        });
        const workspaceA = createOverlayContext(
            ['self', 'peer-a'],
            ['peer-a'],
            {
                applicationId: 'app-1',
                groupId: 'shared-room',
                workspaceId: 'workspace-a'
            }
        );
        const workspaceB = createOverlayContext(
            ['self', 'peer-b'],
            ['peer-b'],
            {
                applicationId: 'app-1',
                groupId: 'shared-room',
                workspaceId: 'workspace-b'
            }
        );
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({
                    'workspace-a-room': workspaceA.room,
                    'workspace-b-room': workspaceB.room
                }),
                overlayCache: createReadableCache({
                    [toScopedOverlayId(workspaceB.room.group)]: {
                        ...workspaceA.overlay,
                        groupRef: workspaceA.room.group
                    }
                }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-cross-workspace-overlay',
                    contextId: 'shared-room'
                },
                groupRef: workspaceB.room.group,
                typeId: 'chat.message.v1',
                resource: {
                    text: 'must not leak'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'refused', reason: 'unauthorized' },
            entries: []
        });
        expect(channel.sendCalls).toEqual([]);
    });

    it('returns a canonical fact for volatile immediate sends after channel submission', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-1'], {
            'peer-1': {
                channel
            }
        });
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-immediate',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-immediate',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'send now'
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'admitted', durable: false },
            entries: [{ status: EntityStatus.COMPLETED }]
        });
        expect(channel.sendCalls).toHaveLength(1);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('rate-limits RTC enqueue attempts before dispatch side effects', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-1'], {
            'peer-1': {
                channel
            }
        });
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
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
                    new WebRtcOverlayMulticastService(
                        overlayId,
                        connectionService
                    ),
                qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
                outboundDiagnostics: undefined,
                outboundSettlements: undefined,
                outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
                circuitBreaker: CircuitBreaker.create(createCircuitBreakerPolicy()),
                rateLimiter: RateLimiter.init(1_000, 2),
                faultPort: createPassThroughTransportFaultPort(),
                dequeueResilience: createDefaultALOutboundDequeueResilience(),
                grantedTopics: NO_RTC_GRANTED_TOPICS,
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());

        const first = await enqueueRtcAndDrain(
            manager,
            createUnicastRtcMessage('sender-rate-limit', 'msg-rate-limit-1')
        );
        const second = await enqueueRtcAndDrain(
            manager,
            createUnicastRtcMessage('sender-rate-limit', 'msg-rate-limit-2')
        );
        const third = await enqueueRtcAndDrain(
            manager,
            createUnicastRtcMessage('sender-rate-limit', 'msg-rate-limit-3')
        );

        expect(first.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(second.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(third).toMatchObject({
            verdict: { kind: 'unroutable', reason: 'rate-limited' },
            entries: [],
            reason: 'RTC enqueue rate limit exceeded'
        });
        expect(channel.sendCalls).toHaveLength(2);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('returns circuit-open without dispatch side effects when the enqueue breaker is open', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-1'], {
            'peer-1': {
                channel
            }
        });
        const circuitBreaker = CircuitBreaker.create(createCircuitBreakerPolicy(1));
        circuitBreaker.failureCount(2);
        const manager = new WebRtcOverlayMulticastManager({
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
                new WebRtcOverlayMulticastService(
                    overlayId,
                    connectionService
                ),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: undefined,
            outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
            circuitBreaker: circuitBreaker,
            rateLimiter: RateLimiter.init(1_000, 20),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const result = await manager.enqueueIfAbsent(
            createUnicastRtcMessage('sender-circuit-open', 'msg-circuit-open')
        );

        expect(result).toMatchObject({
            verdict: { kind: 'unroutable', reason: 'circuit-open' },
            entries: [],
            reason: 'RTC enqueue circuit breaker open'
        });
        expect(channel.sendCalls).toEqual([]);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('does not transmit a malformed persisted AL envelope', async () => {
        const channel = createOpenRtcChannel();
        const connectionService = createConnectionService(['peer-1'], { 'peer-1': { channel } });
        const engine = new InboxOutboxEngine();
        const manager = new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService,
            groupCache: new LatestRepository(),
            overlayCache: new LatestRepository(),
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (overlayId) => new WebRtcOverlayMulticastService(overlayId, connectionService),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: undefined,
            outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, queueEngine: engine }),
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const message = createUnicastRtcMessage('sender-corrupt', 'persisted-corrupt');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.RTC_OUTBOX, Temporal.Now.instant());
        // Make the corrupted row due at the explicit runtime clock observation.
        await manager.outbox.enqueueIfAbsent({
            ...entry,
            resource: JSON.stringify({ ...message, id: { ...message.id, v: 1 }, forwarding: { nextHopPeerIds: ['peer-1'] } }),
            dequeueAudit: { ...entry.dequeueAudit, nextTs: Temporal.Instant.fromEpochMilliseconds(Date.now()) }
        });

        await drainEngine(engine);
        await expect.poll(async () => {
            const status = (await manager.outbox.getItem(message.route))?.status;
            return status === EntityStatus.NEW || status === EntityStatus.RESERVED;
        }).toBe(false);

        expect(channel.sendCalls).toEqual([]);
        expect((await manager.outbox.getItem(message.route))?.status).not.toBe(EntityStatus.COMPLETED);
        await manager.dispose();
    });

    it('returns an outbox entry for durable RTC sends', async () => {
        const connectionService = createConnectionService(['peer-1']);
        const manager = new WebRtcOverlayMulticastManager({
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
                new WebRtcOverlayMulticastService(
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
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-durable',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-durable',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'persist me'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'local-outbox'
                        }
                    }
                }
            }
        );

        const result = await manager.enqueueIfAbsent(msg);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(result.entries).toHaveLength(1);
        expect(result.entries[0]?.key.topicId).toBe('AL_OUTBOUND_MESSAGE');
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('returns an existing outbox entry when the same durable RTC message is enqueued twice', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const connectionService = createConnectionService(['peer-1']);
        const manager = new WebRtcOverlayMulticastManager({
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
                new WebRtcOverlayMulticastService(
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
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-duplicate',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-duplicate',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'persist me once'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'local-outbox'
                        }
                    }
                }
            }
        );

        const firstResult = await manager.enqueueIfAbsent(msg);
        const secondResult = await manager.enqueueIfAbsent(msg);

        expect(firstResult.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(firstResult.entries).toHaveLength(1);
        expect(secondResult.verdict).toEqual({ kind: 'duplicate' });
        expect(secondResult.entries).toHaveLength(1);
        expect(secondResult.entries[0]?.key).toEqual(firstResult.entry?.key);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('skips expired multicast sends without outbox entries', async () => {
        const warnings = captureWarnings();

        const connectionService = createConnectionService(['peer-1']);
        const context = createOverlayContext(['self', 'peer-1'], ['peer-1'], groupRef('group-1'));
        const manager = createOutboundRuntimeWithWorkTask(() =>
            new WebRtcOverlayMulticastManager({
                quotaNow: Date.now,
                timers: createDefaultTimers(),
                creationNow: Temporal.Now.instant,
                connectionService: connectionService,
                groupCache: createReadableCache({ 'group-1': context.room }),
                overlayCache: createReadableCache({ [toScopedOverlayId(context.room.group)]: context.overlay }),
                layoutTransitionsCache: new LatestRepository(),
                plannedOverlayCache: new LatestRepository(),
                replacedLayoutOverlapMs: 15_000,
                multicasterFactory: (overlayId) =>
                    new WebRtcOverlayMulticastService(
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
                publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
                publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
                topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
                selfPrincipalId: connectionService.input.sessionId
            })
        );
        onTestFinished(() => manager.dispose());
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-expired',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'too late'
                },
                options: {
                    ttlMs: -10_000
                }
            }
        );

        await expect(enqueueRtcAndDrain(manager, msg)).resolves.toMatchObject({
            verdict: { kind: 'expired' },
            entries: []
        });
        expect(warnings).toEqual([]);
        expect(await reserveRtcOutbox(manager.outbox)).toHaveLength(0);
    });

    it('keeps durable rtc send effects retryable when dequeue cannot find a channel', async () => {
        vi.useFakeTimers();

        const peer: { channel: CapturedRtcChannel | undefined; } = { channel: undefined };
        const connectionService = createConnectionService(['peer-1'], {
            'peer-1': peer
        });
        const manager = new WebRtcOverlayMulticastManager({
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
                new WebRtcOverlayMulticastService(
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
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connectionService.input.sessionId
        });
        onTestFinished(() => manager.dispose());

        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-3',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'retry me'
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
                                timeoutMs: 1_000
                            }
                        },
                        retry: {
                            algo: 'exp-backoff',
                            opts: {
                                maxAttempts: 2
                            }
                        }
                    }
                }
            }
        );

        await manager.enqueueIfAbsent(msg);
        // enqueueIfAbsent's own commit fires the owner's batch without awaiting it; this settles it.
        await vi.advanceTimersByTimeAsync(0);

        const keys = await manager.outbox.getAllKeys();
        const storedEntry = await manager.outbox.getItem(keys.find((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')!);

        expect(storedEntry?.status).toBe(EntityStatus.COMPLETED);

        peer.channel = createOpenRtcChannel();
        await vi.advanceTimersByTimeAsync(50);

        expect(peer.channel.sendCalls).toHaveLength(1);
    });
});

/** Admits a message and waits for the one owner batch the admission committed, the way the worker does. */
async function enqueueRtcAndDrain(
    manager: WebRtcOverlayMulticastManager,
    msg: ALMessage
): Promise<ALOutboundEnqueueResult> {
    const result = await manager.enqueueIfAbsent(msg);
    await runOutboundWorkTask(manager);
    return result;
}

async function reserveRtcOutbox(queue: WebRtcOverlayMulticastManager['outbox']): Promise<readonly ResourceEntry[]> {
    return [
        ...(
            await queue.reserveEntries({
                typeIds: WebRtcOverlayMulticastManager.OUTBOX_DEQUEUE_TYPES,
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: 10
            })
        ).values()
    ];
}

function createConnectionService(
    connectedPeerIds: readonly string[],
    peersById: Record<string, { channel: QRtcDataChannel | undefined; }> = {}
): WebRtcConnectionService {
    const connectionService = new WebRtcConnectionService({ send: async () => undefined, connect: async () => undefined }, {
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
    vi.spyOn(connectionService, 'readPeer').mockImplementation((peerId) => {
        const channel = peersById[peerId]?.channel;
        if (!channel) {
            return undefined;
        }
        return {
            peerId,
            connection: channel.peerConnection,
            channel,
            channels: new Map([['reliable', channel]]),
            media: new QRtcMediaChannel(channel.peerConnection, { peerId })
        };
    });
    return connectionService;
}

function createOpenRtcChannel(): CapturedRtcChannel {
    const peerConnection = new QRtcPeerConnection({ send: async () => undefined }, {
        sessionId: 'self',
        peerSessionId: 'peer-1',
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    const channel = new QRtcDataChannel(peerConnection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer-1',
        dataChannelName: 'test'
    });
    const health = channel.readHealth();
    const sendCalls: object[][] = [];
    vi.spyOn(channel, 'readHealth').mockReturnValue({ ...health, readyState: 'open' });
    vi.spyOn(channel, 'sendJson').mockImplementation((message) => {
        if (typeof message !== 'object' || message === null) {
            throw new Error('Expected an RTC message object');
        }
        sendCalls.push([message]);
        return { status: 'sent', bufferedAmount: 0 };
    });
    return Object.assign(channel, { sendCalls });
}

function captureWarnings(): string[] {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...args) => {
        warnings.push(args.map(String).join(' '));
    });
    return warnings;
}

function createUnicastRtcMessage(senderId: string, resourceId: string): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId,
            route: {
                topicId: 'chat',
                resourceId,
                contextId: 'conversation-1'
            },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: {
                text: resourceId
            }
        }
    );
}

function createOverlayContext(
    memberSessionIds: readonly string[],
    nextHopSessionIds: readonly string[],
    scope: GroupRef
): OverlayMulticasterContext {
    const { applicationId, workspaceId, groupId } = scope;

    const room = createGroupSnapshotFixture({
        applicationId,
        workspaceId,
        groupId,
        sessionIds: memberSessionIds
    });
    const overlay: OverlayInfo = {
        sourceGroupStateCausalRevision: room.causalRevision,
        provenance: 'server',
        state: 'active',
        overlayId: groupId,
        groupRef: room.group,
        topology: 'tree',
        name: 'Group 1',
        createdByClientId: 'owner',
        createdAtEpochMs: 1,
        nextHopSessionIds,
        nextHopsBySessionId: undefined,
        degreeLimit: Math.max(1, nextHopSessionIds.length),
        overlayVersion: 1,
        updatedAtEpochMs: 1
    };

    return {
        nowMs: Date.now(),
        overlayId: groupId,
        room: {
            ...room,
            group: { ...room.group, acceptedLayoutIdentity: { ...room.causalRevision, version: 1, state: 'active' } },
            activeSessions: room.activeSessions.map((session) => ({
                ...session,
                expiresAtEpochMs: Date.now() + 60_000,
                publicationKey: ROOM_PUBLICATION_KEY
            }))
        },
        overlay,
        layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null }
    };
}

function createReadableCache<T>(valuesByKey: Record<string, T>): LatestRepository<string, T> {
    const cache = new LatestRepository<string, T>();
    for (const [key, value] of Object.entries(valuesByKey)) {
        cache.accept(key, value);
    }
    return cache;
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

function createCircuitBreakerPolicy(maxConsecutiveFailures: number = 10) {
    const duration = Temporal.Duration.from({ seconds: 10 });
    return new CircuitBreakerPolicy(
        maxConsecutiveFailures,
        duration,
        duration,
        duration
    );
}

describe('RTC overlay owned outbound completion', () => {
    it.each(['clean', 'release-failure'] as const)('joins its direct commit-started release and clears cached overlays immediately for %s', async (ending) => {
        const connection = createConnectionService(['peer-1']);
        const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, queueEngine: new InboxOutboxEngine() });
        const entered = Promise.withResolvers<void>();
        const allowRelease = Promise.withResolvers<void>();
        const failure = new ALAdmissionCorruptionError('overlay-release', new Error('owned release failed'));
        const releaseEntries = resources.workQueue.releaseEntries.bind(resources.workQueue);
        const release = vi.spyOn(resources.workQueue, 'releaseEntries').mockImplementation(async (entries) => {
            if (entries.length > 0) {
                entered.resolve();
                await allowRelease.promise;
            }
            if (ending === 'release-failure' && entries.length > 0) {
                throw failure;
            }
            return await releaseEntries(entries);
        });
        const manager = new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: connection,
            groupCache: new LatestRepository(),
            overlayCache: new LatestRepository(),
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (id) => new WebRtcOverlayMulticastService(id, connection),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: undefined,
            outboundRuntime: resources,
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: connection.input.sessionId
        });
        const diagnostics = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(async () => {
            allowRelease.resolve();
            await Promise.allSettled([Promise.resolve(manager.dispose()), resources.queueEngine.stop()]);
            release.mockRestore();
            diagnostics.mockRestore();
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'test', resourceId: 'owned-release', contextId: 'outbound' },
            toPeerId: 'peer-1',
            typeId: 'received',
            resource: {},
            options: {
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } }
            }
        });
        expect((await manager.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        await entered.promise;
        const cached = manager.getOrCreateMulticaster('cleanup-overlay');
        let completed = false;
        const disposal = Promise.resolve(manager.dispose()).then(
            () => {
                completed = true;
                return undefined;
            },
            (error) => {
                completed = true;
                return error;
            }
        );
        expect(manager.getOrCreateMulticaster('cleanup-overlay')).not.toBe(cached);
        expect((await manager.enqueueIfAbsent(message)).verdict).toMatchObject({ kind: 'skipped', reason: 'disposed' });
        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(completed, 'RTC overlay disposal escaped its direct commit-started release').toBe(false);
        }
        finally {
            allowRelease.resolve();
        }
        expect(await disposal).toBe(ending === 'clean' ? undefined : failure);
    });
});
