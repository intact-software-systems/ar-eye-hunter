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
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { createOutboundRuntimeWithWorkTask, runOutboundWorkTask } from '../alm/outbound-runtime-test-fixture.ts';
import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from './rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

/**
 * A modelling test on the fake clock: 13 RTC sends to an open channel are claimed in one batch whose first send guard
 * read takes past the first lease end, so all 13 are refused for their elapsed attempt lease. 32 sends admitted while
 * that batch ran, 16 at 1 s and 16 at 2 s, are due before the refusals' release. The only store latency is injected: the first guard read's
 * delay and `perClaimCostMs` on every later guard read; the memory queue's own reads cost nothing.
 */
const REFUSED_COUNT = 13;
const OLDER_COUNT = 32;
const FIRST_READ_DELAY_MS = AL_OUTBOUND_WORK_LEASE_MS + 1_000;
const OLDER_PER_SECOND = 16;
const MODELLED_HORIZON_MS = 120_000;
const MODELLED_STEP_MS = 10;

interface ClaimRecord {
    readonly resourceId: string;
    readonly atMs: number;
    readonly batch: number;
}

interface QueueOrderModel {
    readonly startedAtMs: number;
    readonly batchStarts: number[];
    readonly batchSizes: number[];
    readonly claims: ClaimRecord[];
    readonly sentAtMs: Map<string, number>;
    readonly refusedAtMs: Map<string, number>;
}

let nativeRuntime: NativeRtcRuntime;

beforeEach(() => {
    onTestFinished(() => {
        vi.useRealTimers();
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const acquiredRuntime = installNativeRtcRuntime();
    onTestFinished(() => acquiredRuntime.dispose());
    nativeRuntime = acquiredRuntime;
});

describe('RTC outbound lease refusal queue order (modelled)', () => {
    for (const perClaimCostMs of [0, 500]) {
        it(`claims 13 lease-refused sends before 32 older due rows, at ${perClaimCostMs} ms per claim`, async () => {
            const model = await runQueueOrderModel(perClaimCostMs);
            const refused = toRefusedRows(model);
            if (process.env.ALM_OPTION4_REPORT === '1') {
                console.info(JSON.stringify({
                    perClaimCostMs,
                    batchStarts: toRelative(model, model.batchStarts),
                    batchSizes: model.batchSizes,
                    claimsByBatch: toClaimsByBatch(model),
                    olderSent: [...model.sentAtMs.keys()].filter((id) => id.startsWith('older-')).length,
                    olderClaims: model.claims.filter((claim) => claim.resourceId.startsWith('older-')).length,
                    endedAtMs: Date.now() - model.startedAtMs,
                    refused
                }));
            }

            expect(refused.every((row) => row.refusedAtMs !== undefined)).toBe(true);
            expect(refused.every((row) => row.sentAtMs !== undefined)).toBe(true);
            const firstOlderBatch = Math.min(
                ...model.claims.filter((claim) => claim.resourceId.startsWith('older-')).map((claim) => claim.batch)
            );
            expect(refused.every((row) => row.secondClaimBatch !== undefined && row.secondClaimBatch <= firstOlderBatch))
                .toBe(true);
        });
    }
});

async function runQueueOrderModel(perClaimCostMs: number): Promise<QueueOrderModel> {
    const model: QueueOrderModel = {
        startedAtMs: Date.now(),
        batchStarts: [],
        batchSizes: [],
        claims: [],
        sentAtMs: new Map(),
        refusedAtMs: new Map()
    };
    const channel = createChannel();
    const native = nativeRuntime.createdConnections[0].channels[0];
    await native.open();
    const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage });
    const resourceIdsByMsgId = new Map<string, string>();
    const manager = createManager(channel, resources, (settlement) => {
        recordSettlement(model, resourceIdsByMsgId, settlement);
    });
    const reserveEntries = resources.workQueue.reserveEntries.bind(resources.workQueue);
    vi.spyOn(resources.workQueue, 'reserveEntries').mockImplementation(async (...args) => {
        const reserved = await reserveEntries(...args);
        if (reserved.size > 0) {
            model.batchStarts.push(Date.now());
            model.batchSizes.push(reserved.size);
        }
        return reserved;
    });
    const readSendGuards = resources.admissionStore.readSendGuards.bind(resources.admissionStore);
    let guardReads = 0;
    vi.spyOn(resources.admissionStore, 'readSendGuards').mockImplementation(async (message, send) => {
        guardReads += 1;
        const delayMs = guardReads === 1 ? FIRST_READ_DELAY_MS : perClaimCostMs;
        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        return await readSendGuards(message, send);
    });

    // One admission call commits all 13, so the batch it wakes claims them together.
    const refusedMessages = Array.from({ length: REFUSED_COUNT }, (_, index) => {
        const message = createMessage(`late-${index}`);
        resourceIdsByMsgId.set(message.id.msgId, `late-${index}`);
        return message;
    });
    await manager.enqueueAllIfAbsent(refusedMessages);
    const firstBatch = runOutboundWorkTask(manager);
    // The default RTC enqueue limit admits 20 a second, so the older rows arrive 16 a second.
    for (let index = 0; index < OLDER_COUNT; index += 1) {
        if (index % OLDER_PER_SECOND === 0) {
            await vi.advanceTimersByTimeAsync(1_000);
        }
        const message = createMessage(`older-${index}`);
        resourceIdsByMsgId.set(message.id.msgId, `older-${index}`);
        const result = await manager.enqueueIfAbsent(message);
        expect(result.verdict.kind).toBe('admitted');
    }
    for (let elapsedMs = Date.now() - model.startedAtMs; elapsedMs < MODELLED_HORIZON_MS; elapsedMs += MODELLED_STEP_MS) {
        await vi.advanceTimersByTimeAsync(MODELLED_STEP_MS);
        if (model.sentAtMs.size === REFUSED_COUNT + OLDER_COUNT) {
            break;
        }
    }
    await firstBatch;
    return model;
}

function recordSettlement(
    model: QueueOrderModel,
    resourceIdsByMsgId: ReadonlyMap<string, string>,
    settlement: ALDeliverySettlement
): void {
    const resourceId = resourceIdsByMsgId.get(settlement.msgId);
    if (resourceId === undefined) {
        return;
    }
    const nowMs = Date.now();
    if (settlement.kind === 'attempt-started') {
        model.claims.push({ resourceId, atMs: nowMs, batch: model.batchStarts.length });
    }
    if (settlement.kind === 'attempt-settled' && settlement.outcome === 'sent') {
        model.sentAtMs.set(resourceId, nowMs);
    }
    if (settlement.kind === 'attempt-settled' && settlement.outcome === 'not-ready' && !model.refusedAtMs.has(resourceId)) {
        model.refusedAtMs.set(resourceId, nowMs);
    }
}

function toRefusedRows(model: QueueOrderModel) {
    return Array.from({ length: REFUSED_COUNT }, (_, index) => {
        const resourceId = `late-${index}`;
        const claims = model.claims.filter((claim) => claim.resourceId === resourceId);
        const second = claims[1];
        return {
            resourceId,
            refusedAtMs: toRelativeMs(model, model.refusedAtMs.get(resourceId)),
            secondClaimAtMs: toRelativeMs(model, second?.atMs),
            secondClaimBatch: second?.batch,
            sentAtMs: toRelativeMs(model, model.sentAtMs.get(resourceId)),
            claimCount: claims.length,
            olderClaimsBeforeSecond: second === undefined
                ? undefined
                : model.claims.filter((claim) =>
                    claim.resourceId.startsWith('older-') && claim.atMs <= second.atMs &&
                    claim.batch < second.batch
                ).length
        };
    });
}

/** Per batch, in claim order, `L` for one of the 13 and `O` for an older row, with the batch's first claim time. */
function toClaimsByBatch(model: QueueOrderModel): string[] {
    const batches = new Map<number, ClaimRecord[]>();
    for (const claim of model.claims) {
        batches.set(claim.batch, [...batches.get(claim.batch) ?? [], claim]);
    }
    return [...batches].map(([batch, claims]) =>
        `${batch}@${claims[0]!.atMs - model.startedAtMs}:${claims.map((claim) => claim.resourceId[0]!.toUpperCase()).join('')}`
    );
}

function toRelative(model: QueueOrderModel, times: readonly number[]): number[] {
    return times.map((atMs) => atMs - model.startedAtMs);
}

function toRelativeMs(model: QueueOrderModel, atMs: number | undefined): number | undefined {
    return atMs === undefined ? undefined : atMs - model.startedAtMs;
}

function createChannel(): QRtcDataChannel {
    const peer = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        peerSessionId: 'peer-1',
        token: 'fixture-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    onTestFinished(() => {
        peer.reset();
    });
    peer.connect();
    const channel = new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        peerId: 'peer-1',
        dataChannelName: 'alm',
        flowControl: {}
    });
    onTestFinished(() => channel.reset());
    channel.connect(true);
    return channel;
}

function createManager(
    channel: QRtcDataChannel,
    resources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>,
    settlements: (settlement: ALDeliverySettlement) => void
): WebRtcOverlayMulticastManager {
    const manager = createOutboundRuntimeWithWorkTask(() =>
        new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: {
                input: { sessionId: 'self' },
                readyPeerIdsForLane: () => [channel.input.peerId],
                readPeer: (peerId) => peerId === channel.input.peerId ? { channel } : undefined
            },
            groupCache: new LatestRepository(),
            overlayCache: new LatestRepository(),
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: () => {
                throw new Error('A direct send must not construct a room multicaster');
            },
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES),
            outboundDiagnostics: undefined,
            outboundSettlements: settlements,
            outboundRuntime: resources,
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: 'self'
        })
    );
    onTestFinished(() => manager.dispose());
    return manager;
}

function createMessage(resourceId: string) {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'chat', resourceId, contextId: 'direct' },
        toPeerId: 'peer-1',
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: { ttlMs: 60_000, qos: { durability: { algo: 'volatile' } } }
    });
}
