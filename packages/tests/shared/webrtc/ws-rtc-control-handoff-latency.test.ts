import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createTestALInboundWorkPort } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import {
    newALEventRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import {
    createDefaultIndexedDbALInboundRuntimeStores,
    createDefaultIndexedDbALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { ALInboundMessageAdmission } from '@shared/alm/inbound/al-inbound-message-admission.ts';
import type {
    ALInboundMessageRuntime,
    ALInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toALInboundPendingAdmissionId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import {
    decodeALInboundWorkEntry,
    toALInboundWorkType
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type {
    QueueBoxResourceEntryRepository,
    ResourceInboxRelease,
    ResourceInboxReservationRequest
} from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY } from '@shared/services/web-rtc-connection-service.ts';
import {
    createDefaultWsQueueBoxClientService,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import {
    QRtcSignalingChannel,
    QRtcSignalingMsgType,
    QRtcSignalingType
} from '@shared/webrtc/qrtc-signaling-contracts.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import {
    loseInboundWritesFromNowOn,
    restoreInboundWritesOnRetention,
    toInboundTestCompetingCommit
} from '../alm/inbound-runtime-test-fixture.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

const BATCH_STARTED_AT_MS = 1_800_000_000_000;
const BACKGROUND_CONTROL_COUNT = 31;

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

it('hands RTC admission past a full control page before held outbound locks can consume the peer lifetime', async () => {
    const fixture = await RtcControlHandoffFixture.create();

    const firstReservation = await fixture.seedFullInboundControlPage();
    expect(firstReservation).toHaveLength(16);
    expect(new Set(firstReservation.map((event) => event.kind))).toEqual(new Set(['send-control']));
    expect(firstReservation.every((event) => event.atMs === BATCH_STARTED_AT_MS)).toBe(true);

    const admission = await fixture.admitRtcSignalThroughRealConflict();
    await fixture.expectRtcDeliveryBeforeControlLocks(admission);
    await fixture.releaseControlLocksAndExpectExactDrain();
}, 30_000);

interface InboundClaimTrace {
    readonly phase: 'reserved' | 'released';
    readonly batch: number;
    readonly atMs: number;
    readonly effectId: string;
    readonly kind: string;
    readonly status: EntityStatus | undefined;
}

class HeldOutboundControlLocks {
    private readonly releaseGate = Promise.withResolvers<void>();
    private currentNowMs = BATCH_STARTED_AT_MS;
    private requests = 0;

    constructor() {
        vi.spyOn(Date, 'now').mockImplementation(() => this.currentNowMs);
        vi.stubGlobal('navigator', { locks: { request: this.request.bind(this) } });
    }

    count(): number {
        return this.requests;
    }

    setNowMs(value: number): void {
        this.currentNowMs = value;
    }

    release(): void {
        this.releaseGate.resolve();
    }

    private async request<T>(
        _name: string,
        _options: Readonly<{ mode: 'exclusive'; }>,
        callback: () => Promise<T>
    ): Promise<T> {
        await this.releaseGate.promise;
        this.requests += 1;
        return await callback();
    }
}

namespace RtcControlHandoffFixture {
    export interface ReceiverClock {
        readonly signalEpochMs: number;
        readonly startedAtMonotonicMs: number;
    }

    export interface Observations {
        controlSendCount: number;
        readonly controlStatuses: string[];
        receiverClock: ReceiverClock | undefined;
        rtcDeliveredAtMs: number | undefined;
    }

    export interface Dependencies {
        readonly locks: HeldOutboundControlLocks;
        readonly inboundStores: ALInboundRuntimeStores;
        readonly queueEngine: InboxOutboxEngine;
        readonly service: WsQueueBoxClientService;
        readonly socket: TestWebSocket;
        readonly claimTrace: InboundClaimTrace[];
        readonly waitForFirstBatch: () => Promise<readonly InboundClaimTrace[]>;
        readonly releaseFirstBatch: () => void;
        readonly observations: Observations;
    }

    export interface ConflictedAdmission extends ReceiverClock {
        readonly signal: ALMessage;
        readonly peerDeadlineAtMs: number;
    }
}

class RtcControlHandoffFixture {
    private readonly dependencies: RtcControlHandoffFixture.Dependencies;

    private constructor(dependencies: RtcControlHandoffFixture.Dependencies) {
        this.dependencies = dependencies;
    }

    static async create(): Promise<RtcControlHandoffFixture> {
        const locks = new HeldOutboundControlLocks();
        onTestFinished(() => locks.release());
        vi.stubGlobal('WebSocket', TestWebSocket);
        const stores = await createRtcAdmissionStores();
        const claimTrace: InboundClaimTrace[] = [];
        const firstBatchSelected = Promise.withResolvers<readonly InboundClaimTrace[]>();
        const releaseFirstBatch = Promise.withResolvers<void>();
        onTestFinished(() => releaseFirstBatch.resolve());
        traceInboundClaims({
            queue: stores.inbound.workQueue,
            namespace: stores.inbound.admissionStore.namespace,
            trace: claimTrace,
            onFirstBatch: async (claims) => {
                firstBatchSelected.resolve(claims);
                await releaseFirstBatch.promise;
            }
        });
        const queueEngine = new InboxOutboxEngine();
        onTestFinished(() => queueEngine.stop());
        const connected = await connectWsQueueBoxService({ ...stores, queueEngine });
        const observations: RtcControlHandoffFixture.Observations = {
            controlSendCount: 0,
            controlStatuses: [],
            receiverClock: undefined,
            rtcDeliveredAtMs: undefined
        };
        onTestFinished(() => {
            // Held fixture work must resume before the separately owned shutdown hooks join it.
            releaseFirstBatch.resolve();
            locks.release();
        });
        await observeRtcControlTraffic(connected.service, observations);
        return new RtcControlHandoffFixture({
            locks,
            inboundStores: stores.inbound,
            queueEngine,
            ...connected,
            claimTrace,
            waitForFirstBatch: () => firstBatchSelected.promise,
            releaseFirstBatch: () => releaseFirstBatch.resolve(),
            observations
        });
    }

    async seedFullInboundControlPage(): Promise<readonly InboundClaimTrace[]> {
        const bootstrap = newALAckControlMessage(
            { v: 4, senderId: 'bootstrap-peer', msgId: 'unknown-control', ts: BATCH_STARTED_AT_MS, traceId: 'trace-ws-rtc-control-handoff-latency' },
            toTestALAckPayload({
                ackedMsgId: 'unknown',
                originPeerId: 'self',
                logicalRecipientPeerId: 'bootstrap-peer',
                carrier: 'ws',
                fromPeerId: 'bootstrap-peer',
                toPeerId: 'self',
                status: 'delivered',
                observedAtEpochMs: BATCH_STARTED_AT_MS
            })
        );
        expect((await this.dependencies.service.acceptIncomingMessage(bootstrap)).right).toEqual({
            kind: 'control',
            handled: false
        });
        const admission = this.createSeedingAdmission();
        for (const message of createBackgroundMessages()) {
            const admitted = await admission.attempt(message, { kind: 'trusted-server' }, planIncomingMessage);
            if (admitted.right?.kind !== 'completed' || !admitted.right.wroteWork) {
                throw new Error(`Failed to seed background delivery ${message.id.msgId}`);
            }
        }
        this.dependencies.queueEngine.start();
        return await this.dependencies.waitForFirstBatch();
    }

    async admitRtcSignalThroughRealConflict(): Promise<RtcControlHandoffFixture.ConflictedAdmission> {
        const peerStartedAtMs = BATCH_STARTED_AT_MS + 18_539;
        this.dependencies.locks.setNowMs(BATCH_STARTED_AT_MS + 29_947);
        const signal = createRtcSignal();
        const commit = this.dependencies.inboundStores.admissionStore.commitBundle.bind(
            this.dependencies.inboundStores.admissionStore
        );
        vi.spyOn(
            this.dependencies.inboundStores.admissionStore,
            'commitBundle'
        ).mockImplementationOnce(async (bundle) => {
            const prior = await commit(toInboundTestCompetingCommit(bundle));
            if (prior !== 'committed' || await commit(bundle) !== 'conflict') {
                throw new Error('Failed to create the real conditional admission conflict');
            }
            return 'conflict';
        });
        // Every later attempt's write is lost too, so the signal is retained however often its owner looks again; the
        // store commits again once the row is retained, before its replay.
        restoreInboundWritesOnRetention(
            this.dependencies.inboundStores,
            loseInboundWritesFromNowOn(this.dependencies.inboundStores.admissionStore)
        );
        const receiverClock = {
            signalEpochMs: Date.now(),
            startedAtMonotonicMs: performance.now()
        };
        this.dependencies.observations.receiverClock = receiverClock;
        const pending = await this.dependencies.service.acceptIncomingMessage(signal);
        expect(pending.right).toEqual({ kind: 'pending-admission' });
        return {
            signal,
            peerDeadlineAtMs: peerStartedAtMs + DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY.timeoutMs,
            ...receiverClock
        };
    }

    async expectRtcDeliveryBeforeControlLocks(
        admission: RtcControlHandoffFixture.ConflictedAdmission
    ): Promise<void> {
        this.dependencies.releaseFirstBatch();
        for (let pass = 0; pass < 20; pass += 1) {
            await this.dependencies.queueEngine.runOnce();
            await Promise.resolve();
        }
        const elapsedBeforeWaitMs = performance.now() - admission.startedAtMonotonicMs;
        const remainingPeerBudgetMs = Math.floor(
            admission.peerDeadlineAtMs - admission.signalEpochMs - elapsedBeforeWaitMs
        );
        expect(remainingPeerBudgetMs).toBeGreaterThan(0);
        await expect.poll(async () => {
            await this.dependencies.queueEngine.runOnce();
            return {
                admissionCompleted: this.hasCompletedAdmission(admission.signal),
                rtcDelivered: this.dependencies.observations.rtcDeliveredAtMs !== undefined,
                completedControlCount: this.completedControlCount()
            };
        }, { timeout: remainingPeerBudgetMs }).toEqual({
            admissionCompleted: true,
            rtcDelivered: true,
            completedControlCount: BACKGROUND_CONTROL_COUNT
        });
        expect(this.dependencies.observations.controlSendCount).toBe(BACKGROUND_CONTROL_COUNT);
        expect(this.dependencies.observations.controlStatuses).toEqual(
            Array.from({ length: BACKGROUND_CONTROL_COUNT }, () => 'admitted')
        );
        expect(this.dependencies.locks.count()).toBe(0);
        expect(this.dependencies.observations.rtcDeliveredAtMs).toBeGreaterThan(admission.signalEpochMs);
        expect(this.dependencies.observations.rtcDeliveredAtMs).toBeLessThanOrEqual(
            admission.peerDeadlineAtMs
        );
    }

    async releaseControlLocksAndExpectExactDrain(): Promise<void> {
        this.dependencies.locks.release();
        await expect.poll(async () => {
            await this.dependencies.queueEngine.runOnce();
            return this.dependencies.socket.sent
                .map(decodePersistedALMessage)
                .filter((message) => message.payload.typeId.startsWith('al.control.')).length;
        }, { timeout: 10_000 }).toBe(BACKGROUND_CONTROL_COUNT);
        expect(this.dependencies.locks.count()).toBe(0);
    }

    private createSeedingAdmission(): ALInboundMessageAdmission {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            stores: this.dependencies.inboundStores,
            queueEngine: this.dependencies.queueEngine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const admission = new ALInboundMessageAdmission({
            gapRenewalStretch: 1,
            receiptProofs: { kind: 'carrier-authenticated' },
            orderingObserver: 'addressed',
            diagnostics: undefined,
            ...resources,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            planIncomingMessage,
            workPort: createTestALInboundWorkPort({
                carrier: 'ws',
                admissionStore: this.dependencies.inboundStores.admissionStore,
                workQueue: this.dependencies.inboundStores.workQueue,
                nowMs: Date.now
            })
        });
        onTestFinished(() => admission.dispose());
        return admission;
    }

    private hasCompletedAdmission(signal: ALMessage): boolean {
        return this.dependencies.claimTrace.some((event) =>
            event.phase === 'released' && event.kind === 'admit-message' &&
            event.effectId === toALInboundPendingAdmissionId(signal) && event.status === EntityStatus.COMPLETED
        );
    }

    private completedControlCount(): number {
        return this.dependencies.claimTrace.filter((event) =>
            event.phase === 'released' && event.kind === 'send-control' && event.status === EntityStatus.COMPLETED
        ).length;
    }
}

interface RtcAdmissionStores {
    readonly inbound: ALInboundRuntimeStores;
    readonly outbound: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
}

async function createRtcAdmissionStores(): Promise<RtcAdmissionStores> {
    const database = { dbName: `signaling-pending-${crypto.randomUUID()}`, namespace: 'browser-ws' };
    const inbound = createDefaultIndexedDbALInboundRuntimeStores({ ...database, nowMs: Date.now });
    const outbound = createDefaultIndexedDbALOutboundRuntimeStores({
        ...database,
        nowMs: Date.now,
        decodePrepared: decodeALOutboundTransportMessage
    });
    await Promise.all([inbound.admissionStore.ready(), outbound.admissionStore.ready()]);
    return { inbound, outbound };
}

interface ConnectWsQueueBoxServiceInput extends RtcAdmissionStores {
    readonly queueEngine: InboxOutboxEngine;
}

interface ConnectedWsQueueBoxService {
    readonly socket: TestWebSocket;
    readonly service: WsQueueBoxClientService;
}

async function connectWsQueueBoxService(
    input: ConnectWsQueueBoxServiceInput
): Promise<ConnectedWsQueueBoxService> {
    const client = new JsonWebSocketClient('ws://pending-signaling-test', createPassThroughTransportFaultPort());
    onTestFinished(() => client.close());
    const connecting = client.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Expected the signaling test WebSocket to be created');
    }
    socket.open();
    await connecting;
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket: client,
        outbox: new InMemoryQueueBox(),
        sessionId: 'self',
        serverPeerId: undefined,
        inboundStores: input.inbound,
        outboundStores: input.outbound,
        queueEngine: input.queueEngine
    });
    onTestFinished(() => service.close());
    service.enableDefaultCallbacks();
    return { socket, service };
}

async function observeRtcControlTraffic(
    service: WsQueueBoxClientService,
    observations: RtcControlHandoffFixture.Observations
): Promise<void> {
    const sendControl = service.enqueueOutboxAllIfAbsent.bind(service);
    vi.spyOn(service, 'enqueueOutboxAllIfAbsent').mockImplementation(async (messages) => {
        observations.controlSendCount += messages.length;
        const result = await sendControl(messages);
        observations.controlStatuses.push(...result.map((entry) => entry.verdict.kind));
        return result;
    });
    const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
        creationEpochMs: Date.now,
        resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
    });
    await transport.connect({
        sessionId: 'self',
        token: 'test-token',
        callbacks: {
            onOpen: async () => {},
            onClose: async () => {},
            onError: async () => {},
            onMessage: async () => {
                const clock = observations.receiverClock;
                if (!clock) {
                    throw new Error('RTC delivery arrived before signal admission timing began');
                }
                observations.rtcDeliveredAtMs = clock.signalEpochMs + performance.now() - clock.startedAtMonotonicMs;
            }
        }
    });
}

interface TraceInboundClaimsInput {
    readonly queue: QueueBoxResourceEntryRepository;
    readonly namespace: string;
    readonly trace: InboundClaimTrace[];
    readonly onFirstBatch: (claims: readonly InboundClaimTrace[]) => Promise<void>;
}

function traceInboundClaims(input: TraceInboundClaimsInput): void {
    const reserveEntries = input.queue.reserveEntries.bind(input.queue);
    const releaseEntries = input.queue.releaseEntries.bind(input.queue);
    let reservationBatch = 0;
    vi.spyOn(input.queue, 'reserveEntries').mockImplementation(async (request: ResourceInboxReservationRequest) => {
        const reserved = await reserveEntries(request);
        const inbound = [...reserved.values()].filter((entry) => entry.typeId === toALInboundWorkType(input.namespace, 'ws'));
        if (inbound.length > 0) {
            reservationBatch += 1;
        }
        const claims = inbound.map((entry): InboundClaimTrace => {
            const effect = decodeALInboundWorkEntry(entry, input.namespace);
            return {
                phase: 'reserved',
                batch: reservationBatch,
                atMs: Date.now(),
                effectId: effect.effectId,
                kind: effect.payload.kind,
                status: undefined
            };
        });
        input.trace.push(...claims);
        if (reservationBatch === 1) {
            await input.onFirstBatch(claims);
        }
        return reserved;
    });
    vi.spyOn(input.queue, 'releaseEntries').mockImplementation(async (
        releases: readonly ResourceInboxRelease[]
    ) => {
        const released = await releaseEntries(releases);
        for (const { entry, disposition } of releases.filter((candidate) => candidate.entry.typeId === toALInboundWorkType(input.namespace, 'ws'))) {
            const effect = decodeALInboundWorkEntry(entry, input.namespace);
            input.trace.push({
                phase: 'released',
                batch: reservationBatch,
                atMs: Date.now(),
                effectId: effect.effectId,
                kind: effect.payload.kind,
                status: disposition.status
            });
        }
        return released;
    });
}

const planIncomingMessage: ALInboundMessageRuntime.Dependencies['planIncomingMessage'] = (
    message,
    source,
    observations
) => planALMessageHandling(message, {
    ...observations,
    selfPeerId: 'self',
    fromPeerId: source.kind === 'trusted-server' ? message.id.senderId : source.peerId,
    connectedPeerIds: ['self']
});

function createBackgroundMessages(): readonly ALMessage[] {
    return Array.from({ length: BACKGROUND_CONTROL_COUNT }, (_, index) =>
        newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: `background-peer-${index}`,
                route: newALEventRoute('background', 'self'),
                toPeerId: 'self',
                typeId: 'background',
                resource: { index },
                options: { ttlMs: 60_000, qos: { ack: { algo: 'hop' } } }
            }
        ));
}

function createRtcSignal(): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-c',
            route: newALEventRoute('rtc', 'self'),
            toPeerId: 'self',
            typeId: 'rtc',
            resource: {
                channel: QRtcSignalingChannel.RtcSignal,
                type: QRtcSignalingMsgType.Signal,
                fromId: 'peer-c',
                toId: 'self',
                sessionId: 'self',
                token: 'test-token',
                signalType: QRtcSignalingType.IceCandidate,
                connectionGeneration: 1,
                payload: { description: null, candidate: { candidate: 'test-candidate' } }
            }
        }
    );
}
