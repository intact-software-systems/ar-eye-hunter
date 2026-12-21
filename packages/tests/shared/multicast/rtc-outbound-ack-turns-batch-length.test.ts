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
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { AL_OUTBOUND_WORK_LEASE_MS, AL_OUTBOUND_WORK_PAGE_SIZE } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { ALOutboundStoreLane } from '@shared/alm/outbound/lane/al-outbound-store-lane.ts';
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

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

/**
 * A modelling test on the fake clock: can ACK admissions alone, run as turns between a batch's claims, hold a batch of
 * 16 unordered RTC sends past its first lease end? The 16 sends go to one open channel and are claimed in one batch;
 * each claim's send guard read costs `PER_ROW_COST_MS`. ACKs enter through the manager's `acceptControlMessage`, the lane's control-admission
 * entry point, so each one waiting while the batch runs is a turn. Each ACK admission costs `ackCostMs`, injected
 * before the real admission runs; the admission itself rejects the ACK (the send has no receipt: RTC receiver ACKs need
 * a room), so the cost stands in for a committed one. ACKs arrive as one burst of 16 at the batch's start, or as a
 * stream of `ackPerSecond` from then on.
 */
const SEND_COUNT = AL_OUTBOUND_WORK_PAGE_SIZE;
/** Run 50666729901's sender completed three sends of one batch in 340 ms (#1220): about 110 ms a claim. */
const PER_ROW_COST_MS = 110;
const MODELLED_HORIZON_MS = 90_000;
const MODELLED_STEP_MS = 50;

interface AckTurnsScenario {
    readonly name: string;
    readonly ackCostMs: number;
    readonly arrival: 'burst' | number;
}

interface AckTurnsModel {
    readonly startedAtMs: number;
    reservedAtMs: number | undefined;
    batchEndedAtMs: number | undefined;
    streamStoppedAtMs: number | undefined;
    readonly firstAttemptAtMs: Map<string, number>;
    readonly firstOutcome: Map<string, string>;
    readonly sentAtMs: Map<string, number>;
    readonly sendCounts: Map<string, number>;
    readonly ackStarts: { atMs: number; concurrent: boolean; }[];
    ackRunning: number;
}

const SCENARIOS: readonly AckTurnsScenario[] = [
    { name: 'burst of 16, p50 cost', ackCostMs: 306, arrival: 'burst' },
    { name: 'burst of 16, p90 cost', ackCostMs: 1_563, arrival: 'burst' },
    { name: '2 ACK/s, p50 cost', ackCostMs: 306, arrival: 2 },
    { name: '4 ACK/s, p50 cost', ackCostMs: 306, arrival: 4 },
    { name: '4 ACK/s, p90 cost', ackCostMs: 1_563, arrival: 4 }
];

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

describe('RTC outbound batch held by ACK turns (modelled)', () => {
    for (const scenario of SCENARIOS) {
        it(`runs one batch of 16 sends under ${scenario.name}`, async () => {
            const model = await runAckTurnsModel(scenario);
            const report = toAckTurnsReport(model);
            if (process.env.ALM_OPTION4_REPORT === '1') {
                console.info(JSON.stringify({ scenario, ...report }));
            }

            expect(model.reservedAtMs).toBeDefined();
            expect(model.firstAttemptAtMs.size).toBe(SEND_COUNT);
            expect(model.sentAtMs.size).toBe(SEND_COUNT);
        }, 300_000);
    }
});

async function runAckTurnsModel(scenario: AckTurnsScenario): Promise<AckTurnsModel> {
    const model: AckTurnsModel = {
        startedAtMs: Date.now(),
        reservedAtMs: undefined,
        batchEndedAtMs: undefined,
        streamStoppedAtMs: undefined,
        firstAttemptAtMs: new Map(),
        firstOutcome: new Map(),
        sentAtMs: new Map(),
        sendCounts: new Map(),
        ackStarts: [],
        ackRunning: 0
    };
    const channel = createChannel();
    const native = nativeRuntime.createdConnections[0].channels[0];
    await native.open();
    const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage });
    const resourceIdsByMsgId = new Map<string, string>();
    const manager = createManager(channel, resources, (settlement) => {
        const resourceId = resourceIdsByMsgId.get(settlement.msgId);
        if (resourceId === undefined || settlement.kind !== 'attempt-settled') {
            return;
        }
        if (!model.firstAttemptAtMs.has(resourceId)) {
            model.firstAttemptAtMs.set(resourceId, Date.now());
            model.firstOutcome.set(resourceId, `${settlement.outcome}${settlement.detail ? `: ${settlement.detail}` : ''}`);
        }
        if (settlement.outcome === 'sent') {
            model.sentAtMs.set(resourceId, model.sentAtMs.get(resourceId) ?? Date.now());
            model.sendCounts.set(resourceId, (model.sendCounts.get(resourceId) ?? 0) + 1);
        }
    });
    const reserveEntries = resources.workQueue.reserveEntries.bind(resources.workQueue);
    vi.spyOn(resources.workQueue, 'reserveEntries').mockImplementation(async (...args) => {
        const reserved = await reserveEntries(...args);
        if (reserved.size > 0 && model.reservedAtMs === undefined) {
            model.reservedAtMs = Date.now();
        }
        return reserved;
    });
    injectAckAdmissionCost(model, scenario.ackCostMs);
    const readSendGuards = resources.admissionStore.readSendGuards.bind(resources.admissionStore);
    vi.spyOn(resources.admissionStore, 'readSendGuards').mockImplementation(async (message, send) => {
        await new Promise((resolve) => setTimeout(resolve, PER_ROW_COST_MS));
        return await readSendGuards(message, send);
    });

    const messages = Array.from({ length: SEND_COUNT }, (_, index) => {
        const message = createMessage(`send-${index}`);
        resourceIdsByMsgId.set(message.id.msgId, `send-${index}`);
        return message;
    });
    await manager.enqueueAllIfAbsent(messages);
    let batchEnded = false;
    const batch = runOutboundWorkTask(manager).finally(() => {
        batchEnded = true;
        model.batchEndedAtMs = Date.now();
    });
    let streaming = true;
    const acks = startAcks(manager, messages, scenario.arrival, () => !streaming || model.sentAtMs.size === SEND_COUNT);
    for (let elapsedMs = 0; elapsedMs < MODELLED_HORIZON_MS; elapsedMs += MODELLED_STEP_MS) {
        await vi.advanceTimersByTimeAsync(MODELLED_STEP_MS);
        if (model.sentAtMs.size === SEND_COUNT) {
            break;
        }
    }
    // Past the horizon the stream stops, so the batch can drain the turns already waiting and end.
    streaming = false;
    model.streamStoppedAtMs = Date.now();
    for (let elapsedMs = 0; !batchEnded && elapsedMs < MODELLED_HORIZON_MS; elapsedMs += MODELLED_STEP_MS) {
        await vi.advanceTimersByTimeAsync(MODELLED_STEP_MS);
    }
    await batch;
    await vi.advanceTimersByTimeAsync(scenario.ackCostMs * AL_OUTBOUND_WORK_PAGE_SIZE);
    await Promise.allSettled(acks);
    return model;
}

/** The cost runs inside the admission the turn runs, before the real one; `concurrent` marks one not run as a turn. */
function injectAckAdmissionCost(model: AckTurnsModel, ackCostMs: number): void {
    const prototype = ALOutboundStoreLane.prototype as unknown as {
        admitControlMessage: (...args: unknown[]) => Promise<unknown>;
    };
    const admit = prototype.admitControlMessage;
    const spy = vi.spyOn(prototype, 'admitControlMessage').mockImplementation(async function (
        this: unknown,
        ...args: unknown[]
    ) {
        model.ackStarts.push({ atMs: Date.now(), concurrent: model.ackRunning > 0 });
        model.ackRunning += 1;
        try {
            await new Promise((resolve) => setTimeout(resolve, ackCostMs));
            return await admit.apply(this, args);
        }
        finally {
            model.ackRunning -= 1;
        }
    });
    onTestFinished(() => spy.mockRestore());
}

/** A burst of 16 at once, or a stream at `arrival` a second until every send is sent; answers the admissions begun. */
function startAcks(
    manager: WebRtcOverlayMulticastManager,
    messages: readonly ALMessage[],
    arrival: AckTurnsScenario['arrival'],
    isDone: () => boolean
): Promise<unknown>[] {
    const acks: Promise<unknown>[] = [];
    const admit = () => {
        const index = acks.length;
        acks.push(manager.acceptControlMessage(createAck(index, messages[index % messages.length]!)).catch(() => undefined));
    };
    if (arrival === 'burst') {
        // After the batch's reservation and first claim have started, so the 16 wait as turns.
        setTimeout(() => Array.from({ length: SEND_COUNT }).forEach(admit), 1);
        return acks;
    }
    const next = () => {
        if (!isDone()) {
            admit();
            setTimeout(next, 1_000 / arrival);
        }
    };
    setTimeout(next, 1);
    return acks;
}

function toAckTurnsReport(model: AckTurnsModel) {
    const reservedAtMs = model.reservedAtMs ?? model.startedAtMs;
    const leaseEndMs = reservedAtMs + AL_OUTBOUND_WORK_LEASE_MS;
    const sends = Array.from({ length: SEND_COUNT }, (_, index) => {
        const resourceId = `send-${index}`;
        const reachedAtMs = model.firstAttemptAtMs.get(resourceId);
        return {
            resourceId,
            reachedCarrierVsLeaseEndMs: reachedAtMs === undefined ? undefined : reachedAtMs - leaseEndMs,
            firstOutcome: model.firstOutcome.get(resourceId),
            sentAtMs: toRelativeMs(model, model.sentAtMs.get(resourceId)),
            sendCount: model.sendCounts.get(resourceId) ?? 0
        };
    });
    const attempts = [...model.firstAttemptAtMs.values()];
    return {
        reservedAtMs: reservedAtMs - model.startedAtMs,
        batchLengthMs: Math.max(...attempts) - reservedAtMs,
        batchEndedAtMs: toRelativeMs(model, model.batchEndedAtMs),
        streamStoppedAtMs: toRelativeMs(model, model.streamStoppedAtMs),
        leaseRefused: sends.filter((send) => send.firstOutcome?.includes('lease elapsed')).length,
        ackAdmissions: model.ackStarts.length,
        ackAdmissionsConcurrent: model.ackStarts.filter((start) => start.concurrent).length,
        ackStartsBeforeLastAttempt: model.ackStarts.filter((start) => start.atMs <= Math.max(...attempts)).length,
        sends
    };
}

function toRelativeMs(model: AckTurnsModel, atMs: number | undefined): number | undefined {
    return atMs === undefined ? undefined : atMs - model.startedAtMs;
}

function createAck(index: number, acked: ALMessage): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${index}`, senderId: 'peer-1', ts: Date.now(), traceId: `trace-ack-${index}` },
        toTestALAckPayload({
            ackedMsgId: acked.id.msgId,
            fromPeerId: 'peer-1',
            toPeerId: 'self',
            originPeerId: 'self',
            logicalRecipientPeerId: 'peer-1',
            carrier: 'rtc',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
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
        options: { ttlMs: 120_000, qos: { durability: { algo: 'volatile' } } }
    });
}
