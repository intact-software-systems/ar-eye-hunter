import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

// @vitest-environment happy-dom
import {
    configureBrowserALRuntimeStores,
    resolveBrowserRtcOverlayALOutboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { clearSession, writeSession } from '@shared/api/auth.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { WebRtcOverlayMulticastService } from '@shared/multicast/web-rtc-overlay-multicast-service.ts';
import { configureGroupStateSnapshotRepository, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { toOverlayLayoutIdentity } from '@shared/repository/to-overlay-layout-identity.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort, createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import '../../setup-browser-indexeddb.ts';
import { createTestAuthSession } from '../../shared-server/rallar-system/group-state/group-state-test-runtime.ts';
import { createBrowserTestStorage } from '../../shared-test/browser-test-storage.ts';
import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { captureOutboundWorkRunnable, peekOutboundWorkReadyAt } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { NO_RTC_GRANTED_TOPICS } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import { signPublication } from '../../shared/multicast/rtc-publication-proof-fixtures.ts';
import { createRoomPublicationVerifier } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import {
    installNativeRtcRuntime,
    type NativeRtcRuntime,
    type SimulatedNativeRtcDataChannel
} from '../../shared/native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../../shared/signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import {
    createKeyedRoomSend,
    decodeSentOrderingSeqs,
    replayALOrderingObservation,
    type KeyedRoomSendInput
} from '../al-runtime/al-ordering-frame-replay-test-support.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { openRecoveryOwner } from '../websocket/ws-recovery-owner-fixture.ts';

let nativeRuntime: NativeRtcRuntime;

const RESTART_ORDERING_KEY = 'reload.track';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000);
    nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => {
        nativeRuntime.dispose();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
});

it('recovers the same IndexedDB room original when its captured RTC edge becomes authorized after owner recreation', async () => {
    const { oldNative, fresh, original } = await recreateHeldOriginal();
    await drainAndExpectRetainedEdge(fresh, original);

    fresh.observe(['receiver']);
    vi.setSystemTime(1_200);
    await fresh.drain();
    expect(oldNative.sent).toEqual([]);
    expect(fresh.native.sent).toHaveLength(1);
    const wireOriginal = decodePersistedALMessage(JSON.stringify(original));
    expect(decodeSentALMessage(String(fresh.native.sent[0]))).toMatchObject({
        id: wireOriginal.id,
        targets: wireOriginal.targets,
        payload: wireOriginal.payload,
        delivery: wireOriginal.delivery,
        qos: wireOriginal.qos,
        constraints: wireOriginal.constraints,
        forwarding: { nextHopPeerIds: ['receiver'] }
    });
});

it('never retargets retained work to a different newly authorized peer', async () => {
    const { fresh, original } = await recreateHeldOriginal();
    await drainAndExpectRetainedEdge(fresh, original);
    await fresh.open('other');
    fresh.observe(['other']);
    vi.setSystemTime(1_200);
    await fresh.drain();
    expect(fresh.native.sent).toEqual([]);
    expect(fresh.readNative('other').sent).toEqual([]);
    expect(fresh.settlements.at(-1)).toMatchObject({ outcome: 'not-ready', submissionAttempted: false, willRetry: true });
});

it('does not resurrect the original when its captured edge returns at the original deadline', async () => {
    const { fresh, original } = await recreateHeldOriginal();
    await drainAndExpectRetainedEdge(fresh, original);
    fresh.observe(['receiver']);
    const expiresAtMs = original.constraints?.expiresAtMs;
    if (expiresAtMs === undefined) {
        throw new Error('The original must have its canonical absolute deadline');
    }
    vi.setSystemTime(expiresAtMs);
    await fresh.drain();
    expect(fresh.native.sent).toEqual([]);
    const stores = resolveBrowserRtcOverlayALOutboundRuntimeStores(fresh.sessionId);
    expect(await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace)).toBeUndefined();
});

it.each(['cancel', 'dispose'] as const)('prevents the current owner writing after %s during topology retention', async (operation) => {
    const { fresh, original } = await recreateHeldOriginal();
    await drainAndExpectRetainedEdge(fresh, original);
    const native = fresh.native;
    if (operation === 'cancel') {
        fresh.manager.cancel(original.id.msgId, original.id.traceId);
    }
    else {
        await fresh.close();
    }
    fresh.observe(['receiver']);
    vi.setSystemTime(1_200);
    await fresh.drain();
    expect(native.sent).toEqual([]);
    if (operation === 'dispose') {
        const resumed = new RtcRecoveryOwner(fresh.sessionId);
        await resumed.open();
        await resumed.drain();
        expect(resumed.native.sent.map((frame) => decodeSentALMessage(String(frame)).id.msgId)).toEqual([original.id.msgId]);
    }
});

it.each(['removed-overlay', 'foreign-overlay', 'expired-session', 'inactive-member'] as const)(
    'keeps %s terminal even when the captured edge is absent',
    async (denial) => {
        const { fresh, original } = await recreateHeldOriginal();
        const key = toScopedOverlayId(fresh.roomRef);
        const snapshot = fresh.groups.read(key);
        const overlay = fresh.overlays.read(key);
        if (!snapshot || !overlay) {
            throw new Error('The recreated owner must have its observed room and empty topology');
        }
        if (denial === 'removed-overlay') {
            fresh.overlays.accept(key, { ...overlay, state: 'removed' });
        }
        else if (denial === 'foreign-overlay') {
            fresh.overlays.accept(key, { ...overlay, groupRef: { ...fresh.roomRef, workspaceId: 'foreign' } });
        }
        else if (denial === 'expired-session') {
            fresh.groups.accept(key, {
                ...snapshot,
                activeSessions: snapshot.activeSessions.map((session) =>
                    session.sessionId === fresh.sessionId ? { ...session, expiresAtEpochMs: Date.now() } : session
                )
            });
        }
        else {
            fresh.groups.accept(key, {
                ...snapshot,
                members: snapshot.members.map((member) =>
                    member.principalId === fresh.sessionId && member.status === 'active' ? { ...member, status: 'banned', banned: member.updated } : member
                )
            });
        }
        await fresh.drain();
        expect(fresh.settlements.at(-1)).toMatchObject({
            kind: 'attempt-settled',
            msgId: original.id.msgId,
            outcome: 'no-targets',
            submissionAttempted: false,
            willRetry: false
        });
        fresh.observe(['receiver']);
        vi.setSystemTime(1_200);
        await fresh.drain();
        expect(fresh.native.sent).toEqual([]);
    }
);

it.each(['different-origin', 'relay'] as const)('does not grant originating retention to a %s attempt', async (mode) => {
    const sessionId = crypto.randomUUID();
    const old = new RtcRecoveryOwner(sessionId);
    await old.open();
    old.hold();
    const original = mode === 'relay' ? await old.relayedOriginal() : old.original('origin');
    if (mode === 'relay') {
        old.observe(['origin', 'receiver']);
        expect(await old.manager.forwardIfRequired(original, 'origin')).not.toEqual([]);
    }
    else {
        expect((await old.manager.enqueueIfAbsent(original)).verdict).toMatchObject({ kind: 'admitted', durable: true });
    }
    await old.drain();
    expect(old.native.sent).toEqual([]);
    await old.close();
    const fresh = new RtcRecoveryOwner(sessionId);
    await fresh.open();
    fresh.observe(mode === 'relay' ? ['origin'] : []);
    vi.setSystemTime(1_100);
    await fresh.drain();
    expect(fresh.settlements.at(-1)).toMatchObject({ outcome: 'no-targets', submissionAttempted: false, willRetry: false });
    fresh.observe(['origin', 'receiver']);
    vi.setSystemTime(1_200);
    await fresh.drain();
    expect(fresh.native.sent).toEqual([]);
});

it('continues its minted sequence when a fresh owner reopens the same session, and the recipient reads no gap', async () => {
    const sessionId = crypto.randomUUID();
    const old = new RtcRecoveryOwner(sessionId);
    await old.open();
    for (const resourceId of ['one', 'two', 'three']) {
        expect((await old.sendKeyed({ orderingKey: RESTART_ORDERING_KEY, resourceId })).verdict).toMatchObject({ kind: 'admitted' });
    }
    await old.drain();
    const oldNative = old.native;
    expect(decodeSentOrderingSeqs(oldNative.sent)).toEqual([1, 2, 3]);
    await old.close();

    const fresh = new RtcRecoveryOwner(sessionId);
    await fresh.open();
    // A stated sequence at or below the reopened head would reuse a sent position, so it is refused and moves nothing.
    const stated = createKeyedRoomSend(sessionId, fresh.roomRef, { orderingKey: RESTART_ORDERING_KEY, resourceId: 'stated' });
    expect((await fresh.manager.enqueueIfAbsent({ ...stated, ordering: { ...stated.ordering, seq: 2 } })).verdict)
        .toMatchObject({ kind: 'refused', reason: 'unsupported' });
    expect((await fresh.sendKeyed({ orderingKey: RESTART_ORDERING_KEY, resourceId: 'four' })).verdict).toMatchObject({ kind: 'admitted' });
    await fresh.drain();
    expect(decodeSentOrderingSeqs(fresh.native.sent)).toEqual([4]);

    expect(replayALOrderingObservation([...oldNative.sent, ...fresh.native.sent], 'receiver')).toEqual({
        statuses: ['entered', 'in-order', 'in-order', 'in-order'],
        missingRanges: []
    });
    // The record lists only a recipient whose prior is not `seq - 1`, so an empty one names nobody below it.
    expect(decodeSentALMessage(String(fresh.native.sent[0])).ordering?.priorSeqByRecipient).toEqual({});
});

it('continues the shared session head on the WS owner after the RTC owner that minted it closes', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    vi.stubGlobal('localStorage', createBrowserTestStorage());
    onTestFinished(() => {
        clearSession();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
    const sessionId = crypto.randomUUID();
    const rtc = new RtcRecoveryOwner(sessionId);
    await rtc.open();
    for (const resourceId of ['one', 'two']) {
        await rtc.sendKeyed({ orderingKey: RESTART_ORDERING_KEY, resourceId });
    }
    await rtc.drain();
    expect(decodeSentOrderingSeqs(rtc.native.sent)).toEqual([1, 2]);
    await rtc.close();

    writeSession(createTestAuthSession(sessionId, sessionId));
    configureGroupStateSnapshotRepository({ ttlMs: 60_000 });
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...rtc.roomRef, sessionIds: [sessionId] }));
    const ws = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const third = createKeyedRoomSend(sessionId, rtc.roomRef, { orderingKey: RESTART_ORDERING_KEY, resourceId: 'three' });
    expect((await ws.service.enqueueOutboxIfAbsent(third)).verdict).toMatchObject({ kind: 'admitted' });
    await ws.drain();
    expect(decodeSentOrderingSeqs(ws.native.sent)).toEqual([3]);
});

interface RetainedRtcOriginal {
    readonly oldNative: SimulatedNativeRtcDataChannel;
    readonly fresh: RtcRecoveryOwner;
    readonly original: ALMessage;
}

async function recreateHeldOriginal(): Promise<RetainedRtcOriginal> {
    const sessionId = crypto.randomUUID();
    const old = new RtcRecoveryOwner(sessionId);
    await old.open();
    const oldNative = old.native;
    old.hold();
    const original = old.original();
    const admission = await old.manager.enqueueIfAbsent(original);
    expect(admission.verdict).toMatchObject({ kind: 'admitted', durable: true });
    await old.drain();
    expect(oldNative.sent).toEqual([]);
    await old.close();
    const fresh = new RtcRecoveryOwner(sessionId);
    await fresh.open();
    fresh.observe([]);
    vi.setSystemTime(1_100);
    return { oldNative, fresh, original: admission.message };
}

async function drainAndExpectRetainedEdge(owner: RtcRecoveryOwner, original: ALMessage): Promise<void> {
    await owner.drain();
    expect(owner.native.sent).toEqual([]);
    expect(owner.settlements).toContainEqual(expect.objectContaining({
        kind: 'attempt-settled',
        msgId: original.id.msgId,
        outcome: 'not-ready',
        submissionAttempted: false,
        willRetry: true
    }));
}

class RtcRecoveryOwner {
    readonly sessionId: string;
    readonly roomRef: GroupRef;
    readonly groups = new LatestRepository<string, GroupSnapshot>();
    readonly overlays = new LatestRepository<string, OverlayInfo>();
    readonly settlements: ALDeliverySettlement[] = [];
    readonly faults = createScriptedTransportFaultPort();
    readonly engine = new InboxOutboxEngine();
    readonly drain = captureOutboundWorkRunnable(this.engine);
    readonly connection: WebRtcConnectionService;
    readonly manager: WebRtcOverlayMulticastManager;

    constructor(sessionId: string) {
        this.sessionId = sessionId;
        this.roomRef = { applicationId: 'reload-app', workspaceId: 'workspace', groupId: sessionId };
        configureBrowserALRuntimeStores(sessionId, { scope: defaultStateScope(), diagnosticsPorts: toRallarDiagnosticsPorts(undefined) });
        this.connection = new WebRtcConnectionService({ connect: async () => {}, send: async () => {} }, {
            sessionId,
            token: 'fixture-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
            dataChannelName: 'alm',
            rtcSignalingTopicId: 'rtc'
        }, {
            faultPort: this.faults,
            createOfferId: crypto.randomUUID.bind(crypto),
            nowEpochMs: () => Date.now(),
            timers: createDefaultTimers(),
            readServerExpiryEpochMs: () => Date.now(),
            firstConnectionGeneration: Date.now(),
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        });
        this.observe(['receiver']);
        this.manager = new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: this.connection,
            groupCache: this.groups,
            overlayCache: this.overlays,
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (id) => new WebRtcOverlayMulticastService(id, this.connection),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: (settlement) => this.settlements.push(settlement),
            outboundRuntime: createDefaultALOutboundRuntimeResources({
                decodePrepared: decodeALOutboundTransportMessage,
                stores: resolveBrowserRtcOverlayALOutboundRuntimeStores(sessionId),
                queueEngine: this.engine
            }),
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: createRoomPublicationVerifier(this.groups),
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: this.connection.input.sessionId
        });
        onTestFinished(() => this.close());
    }

    get native(): SimulatedNativeRtcDataChannel {
        return this.readNative('receiver');
    }

    readNative(peerId: string): SimulatedNativeRtcDataChannel {
        const pc = this.connection.readPeer(peerId)?.connection.status.pc;
        const native = nativeRuntime.createdConnections.find((candidate) => candidate === pc)?.channels[0];
        if (!native) {
            throw new Error('The real RTC owner must create its native receiver channel');
        }
        return native;
    }

    async open(peerId = 'receiver'): Promise<void> {
        const result = this.connection.ensurePeerConnectionStarted(peerId, true);
        if (!result.right) {
            throw new Error('The real RTC service must establish the fixture peer');
        }
        await this.readNative(peerId).open();
    }

    hold(): void {
        this.faults.inject({
            faultId: 'old-document-hold',
            carrier: 'rtc',
            action: 'drop',
            remaining: 'until-cleared',
            match: { typeId: 'reload.original', msgId: undefined, controlType: undefined }
        });
    }

    observe(nextHopSessionIds: readonly string[]): void {
        const snapshot = createGroupSnapshotFixture({
            ...this.roomRef,
            sessionIds: [this.sessionId, 'receiver', 'origin', 'other']
        });
        const overlay: OverlayInfo = {
            overlayId: toScopedOverlayId(this.roomRef),
            groupRef: this.roomRef,
            provenance: 'server',
            state: 'active',
            topology: 'tree',
            name: 'Reload room',
            sourceGroupStateCausalRevision: snapshot.causalRevision,
            nextHopSessionIds,
            nextHopsBySessionId: undefined,
            degreeLimit: 2,
            overlayVersion: 1,
            createdByClientId: this.sessionId,
            createdAtEpochMs: 1,
            updatedAtEpochMs: Date.now()
        };
        this.groups.accept(toScopedOverlayId(this.roomRef), {
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((session) => ({ ...session, publicationKey: ROOM_PUBLICATION_KEY })),
            group: {
                ...snapshot.group,
                transportState: 'flowing',
                acceptedLayoutIdentity: toOverlayLayoutIdentity(overlay)
            }
        });
        this.overlays.accept(toScopedOverlayId(this.roomRef), overlay);
    }

    original(senderId = this.sessionId): ALMessage {
        return {
            ...newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId,
                    route: {
                        topicId: 'room.reload',
                        contextId: this.roomRef.groupId,
                        resourceId: 'original'
                    },
                    scope: 'room',
                    typeId: 'reload.original',
                    resource: { original: true },
                    options: { groupRef: this.roomRef, ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' } } }
                }
            ),
            delivery: { reliability: 'at-least-once', ack: 'none' }
        };
    }

    /** The original as `origin` sends it on: frozen to the rest of the room and signed, as every relayed room send is. */
    relayedOriginal(): Promise<ALMessage> {
        const message = this.original('origin');
        return signPublication(ROOM_PUBLICATION_CRYPTO, {
            ...message,
            targets: { mode: 'multicast', groupRef: this.roomRef, recipientPeerIds: [this.sessionId, 'receiver', 'other'], snapshotVersion: 1 },
            constraints: { ...message.constraints, expiresAtMs: message.id.ts + 30_000 }
        });
    }

    /** The track's next keyed room send: it states no `seq` and meets no hold, so the outbound mints and sends it. */
    sendKeyed(input: KeyedRoomSendInput): Promise<ALOutboundEnqueueResult> {
        return this.manager.enqueueIfAbsent(createKeyedRoomSend(this.sessionId, this.roomRef, input));
    }

    async close(): Promise<void> {
        const cleanup = Promise.allSettled([this.manager.dispose(), this.engine.stop()]);
        for (const peerId of this.connection.knownPeerIds()) {
            this.connection.removePeerIfPresent(peerId);
        }
        const failure = (await cleanup).find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    }
}
