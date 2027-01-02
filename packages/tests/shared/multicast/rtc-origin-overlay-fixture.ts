import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import { afterEach, beforeEach, onTestFinished, vi } from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import {
    newALMulticastMessage,
    type ALAckMode,
    type ALMessage,
    type ALTargets
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, type ALAckStatus, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundEnqueueResult,
    ALOutboundMessageRuntime,
    ALOutboundRuntimeDiagnosticsEvent,
    ALOutboundRuntimeStores,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { AuditStamp, GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import type { ReadableKeyedValues } from '@shared/cache/RepositoryInterfaces.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import type { RtcGrantedTopicReader } from '@shared/multicast/publication/rtc-granted-topic-reader.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { WebRtcOverlayMulticastService } from '@shared/multicast/web-rtc-overlay-multicast-service.ts';
import type { OverlayLayoutTransition } from '@shared/repository/overlay-layout-transition.ts';
import {
    didOverlayAdoptionChange,
    readableLayoutTransitionsCache,
    readablePlannedOverlayCache,
    setCurrentAcceptedServerOverlayById,
    setReplacedLayoutNeeded
} from '@shared/repository/overlays-repository.ts';
import { toCircuitBreaker, type CircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter, type RateLimiter } from '@shared/resilience/rate-limiter.ts';
import type { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import {
    createPassThroughTransportFaultPort,
    type TransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '@shared/webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { toDrainingGroupSnapshot } from '../../shared-server/rallar-system/topology/rtc-topology-test-fixtures.ts';
import { createAuditStampFixture, createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import {
    ROOM_PUBLICATION_CRYPTO,
    ROOM_PUBLICATION_KEY,
    type AvailablePublicationCrypto
} from '../signature/publication-crypto-fixtures.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from './rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

import { newALMessageId } from '@shared/al-contracts/message-id/al-message-id.ts';
import { signTestALReceiptControl, toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { createAgreeingRtcSendClocks } from '../webrtc/rtc-send-clocks-fixture.ts';

export interface CapturedChannel {
    readonly channel: QRtcDataChannel;
    readonly sent: ALMessage[];
}

/** The RTC origin `a` in one room, with an open channel to every peer it may address. */
export interface RtcOriginOverlayFixture {
    readonly manager: WebRtcOverlayMulticastManager;
    readonly resources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>;
    readonly groups: LatestRepository<string, GroupSnapshot>;
    /** The overlay cache the manager reads; a write here records no layout transition, `acceptOverlay` does. */
    readonly overlays: LatestRepository<string, OverlayInfo>;
    readonly layoutTransitions: ReadableKeyedValues<string, readonly OverlayLayoutTransition[]>;
    /** Accepts a layout as the overlay repository does, which records the transition it replaces. */
    acceptOverlay(overlay: OverlayInfo): void;
    /** A page of the room needs the layout replaced last for that long. */
    keepReplacedLayout(neededForMs: number): void;
    readonly channels: Readonly<Record<string, CapturedChannel>>;
    readonly ready: { peerIds: readonly string[]; };
    readonly settlements: readonly ALDeliverySettlement[];
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
}

export interface RtcOriginOverlayFixtureInput {
    readonly creationNow?: QueueBoxUtilities.CreationClock;
    /** Numerical epoch domain of the supplied limiter; absent, the fixture's Date clock. */
    readonly quotaNow?: () => number;
    readonly snapshot: GroupSnapshot;
    /** The page's room cache, which the fixture seeds with `snapshot`; absent, a cache of its own. */
    readonly groups?: LatestRepository<string, GroupSnapshot>;
    /** The overlay next hops of the origin, each with an open channel. */
    readonly nextHopPeerIds: readonly string[];
    /** Peers the page keeps a connection to although their lane may not be open; absent, the ready ones alone. */
    readonly connectedPeerIds?: readonly string[];
    /** The accepted layout's whole adjacency; absent, the overlay carries none, as a bootstrap overlay does. */
    readonly nextHopsBySessionId?: OverlayInfo['nextHopsBySessionId'];
    readonly circuitBreaker?: CircuitBreaker;
    /** The server-served overlap the session was connected with; absent, the served default of 15 s. */
    readonly replacedLayoutOverlapMs?: number;
    /** The same admission policy port production supplies; absent, the default RTC limiter. */
    readonly rateLimiter?: RateLimiter;
    /** The durable pair the origin admits to; absent, an in-memory pair (a counting test hands an IndexedDB one). */
    readonly stores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** The memory pair the browser composition gives the origin; absent, every admission uses one backend. */
    readonly volatileStores?: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** The memory pair of the origin's `local-checkpoint` sends and its checkpoint; absent, they stay in the volatile pair. */
    readonly checkpointStores?: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** Which page of the session runs its stored work; absent, this one alone. */
    readonly durableWorkOwnership?: ALDurableWorkOwnership;
    /** Whether the stored lanes wait for the first watch of the resumed sends, as a browser page's do. */
    readonly holdsResumedFallbacks?: boolean;
    /** How far the page's device clock runs ahead of the server's; absent, they agree. */
    readonly deviceAheadMs?: number;
    /** The session's provider the composition hands the manager; absent, the carrier's capabilities alone. */
    readonly qosProvider?: ALQosInputProvider;
    /** The session's transport faults; absent, a pass-through port. */
    readonly faultPort?: TransportFaultPort;
    /** Also told every settlement the fixture records, as a browser session's delivery feed is; absent, only recorded. */
    readonly onSettlement?: (settlement: ALDeliverySettlement) => void;
    /** The page's granted topics; absent, none, so every publication is carried unsigned. */
    readonly grantedTopics?: RtcGrantedTopicReader;
    /** The page's key; absent, the key every room session of the fixture registers. */
    readonly publicationCrypto?: PublicationCrypto;
    /** The session's ordered-track ledger, which a browser session shares with its WS client; absent, none charges. */
    readonly orderedTrackRate?: ALOrderedTrackRate;
}

/** The timers of a device whose clock runs `aheadMs` ahead of the server's, which `Date` states. */
export function createDeviceTimers(aheadMs: number): Timers {
    return { ...createDefaultTimers(), nowMs: () => Date.now() + aheadMs };
}

export interface OriginAcknowledgementInput {
    readonly msgId: string;
    readonly fromPeerId: string;
    readonly logicalRecipientPeerId: string;
    readonly status: ALAckStatus;
    /** The key the ACK is signed with: the room key every fixture session registers, or a test's own per-session key. */
    readonly key: AvailablePublicationCrypto;
}

export const ORIGIN_ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

export const ORIGIN_PRINCIPAL_REF = {
    applicationId: ORIGIN_ROOM.applicationId,
    workspaceId: ORIGIN_ROOM.workspaceId,
    principalId: 'principal-1'
} as const;

/** The overlap the server serves by default. */
export const SERVED_REPLACED_LAYOUT_OVERLAP_MS = 15_000;
const CHANNEL_PEER_IDS = ['b', 'c', 'd', 'g', 'r', 'u', 'y'];

export function createRtcOriginOverlayFixture(input: RtcOriginOverlayFixtureInput): RtcOriginOverlayFixture {
    const ready = { peerIds: input.nextHopPeerIds };
    const channels = Object.fromEntries(CHANNEL_PEER_IDS.map((peerId) => [peerId, createOpenChannel(peerId)]));
    const connection = createConnectionService({ ready, connectedPeerIds: input.connectedPeerIds ?? [], channels });
    const groups = input.groups ?? new LatestRepository<string, GroupSnapshot>();
    groups.accept('room', input.snapshot);
    const overlays = new LatestRepository<string, OverlayInfo>();
    const initialOverlay = createOriginOverlay(input.nextHopPeerIds, input.nextHopsBySessionId);
    overlays.accept('room', initialOverlay);
    const repositories = new RepositoryManager();
    configureTestCacheRepositories(repositories, () => Date.now());
    setCurrentAcceptedServerOverlayById('room', initialOverlay, repositories);
    const layoutTransitions = readableLayoutTransitionsCache(repositories);
    const resources = createDefaultALOutboundRuntimeResources({
        decodePrepared: decodeALOutboundTransportMessage,
        stores: input.stores,
        volatileStores: input.volatileStores,
        checkpointStores: input.checkpointStores,
        durableWorkOwnership: input.durableWorkOwnership,
        holdsResumedFallbacks: input.holdsResumedFallbacks,
        orderedTrackRate: input.orderedTrackRate
    });
    const settlements: ALDeliverySettlement[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const manager = new WebRtcOverlayMulticastManager({
        creationNow: input.creationNow ?? Temporal.Now.instant,
        quotaNow: input.quotaNow ?? Date.now,
        timers: createDeviceTimers(input.deviceAheadMs ?? 0),
        connectionService: connection,
        groupCache: groups,
        overlayCache: overlays,
        layoutTransitionsCache: layoutTransitions,
        plannedOverlayCache: readablePlannedOverlayCache(repositories),
        replacedLayoutOverlapMs: input.replacedLayoutOverlapMs ?? SERVED_REPLACED_LAYOUT_OVERLAP_MS,
        multicasterFactory: (overlayId) => new WebRtcOverlayMulticastService(overlayId, connection),
        qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, input.qosProvider),
        outboundDiagnostics: (event) => diagnostics.push(event),
        outboundSettlements: (settlement) => {
            settlements.push(settlement);
            input.onSettlement?.(settlement);
        },
        outboundRuntime: resources,
        circuitBreaker: input.circuitBreaker ?? toCircuitBreaker(),
        rateLimiter: input.rateLimiter ?? toRateLimiter(),
        faultPort: input.faultPort ?? createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: input.grantedTopics ?? NO_RTC_GRANTED_TOPICS,
        publicationCrypto: input.publicationCrypto ?? ROOM_PUBLICATION_CRYPTO,
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: 'a'
    });
    onTestFinished(() => manager.dispose());
    const acceptOverlay = (overlay: OverlayInfo): void => {
        writeAcceptedServerOverlay('room', overlay, repositories);
        overlays.accept('room', overlay);
    };
    return {
        manager,
        resources,
        groups,
        overlays,
        layoutTransitions,
        acceptOverlay,
        keepReplacedLayout: (neededForMs) => {
            layoutTransitions.read('room')?.slice(0, 1).forEach((transition) =>
                setReplacedLayoutNeeded({ overlayId: 'room', transition, neededForMs, manager: repositories })
            );
        },
        channels,
        ready,
        settlements,
        diagnostics
    };
}

/**
 * Writes a fixture's accepted layout to the overlay repository, failing the test when the repository drops it: the
 * fixture's own overlay cache would keep the layout while the repository's transition named another as replaced.
 */
export function writeAcceptedServerOverlay(overlayId: string, overlay: OverlayInfo, repositories: RepositoryManager): void {
    const outcome = setCurrentAcceptedServerOverlayById(overlayId, overlay, repositories);
    if (!didOverlayAdoptionChange(outcome) && outcome !== 'equal') {
        throw new Error(
            `The overlay repository dropped the accepted layout version ${overlay.overlayVersion} of ${overlayId} (${outcome}).`
        );
    }
}

export function createOriginReceiverMulticast(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'chat', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { text: resourceId },
            options: { ack: 'all-logical-recipients', reliability: 'at-least-once', ttlMs: 30_000, traceId: `trace-${resourceId}` }
        }
    );
}

export type FrameReliability = 'at-least-once' | 'best-effort';

/** A frame from the origin `a`: a receipted multicast, or a position frame with no receipt. */
export function createOriginFrame(reliability: FrameReliability, resourceId: string): ALMessage {
    return reliability === 'at-least-once'
        ? createOriginReceiverMulticast(resourceId)
        : newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'position', resourceId, contextId: 'room' },
                groupRef: ORIGIN_ROOM,
                typeId: 'position.frame.v1',
                resource: { resourceId },
                options: { reliability: 'best-effort', ack: 'none', ttlMs: 30_000 }
            }
        );
}

/** Sequence `seq` of the origin's durable pose track: every frame replaces the one before it (one supersedence key). */
export function createOriginLatestWinsFrame(seq: number, ack: ALAckMode): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId: 'pose', contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { seq },
            options: {
                reliability: 'at-least-once',
                ack,
                ttlMs: 30_000,
                seq,
                orderingKey: 'pose-track',
                qos: { durability: { algo: 'local-outbox' }, supersedence: { algo: 'latest-wins' } }
            }
        }
    );
}

/** How many messages of `messages` carry `message`'s id. */
export function readCopies(messages: readonly ALMessage[], message: ALMessage): number {
    return messages.filter((sent) => sent.id.msgId === message.id.msgId).length;
}

/** Fake timers from 2026-01-01T00:00:00Z for every test of the calling `describe`, restored after each. */
export function useFakeClock(): void {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
}

export function toOriginFrozenTargets(recipientPeerIds: readonly string[], snapshotVersion: number): ALTargets {
    return { mode: 'multicast', groupRef: ORIGIN_ROOM, recipientPeerIds, snapshotVersion };
}

/** The targets an origin freezes a granted publication to: its frozen audience and the granted mark (Q5). */
export function toOriginGrantedTargets(recipientPeerIds: readonly string[], snapshotVersion: number): ALTargets {
    return { mode: 'multicast', groupRef: ORIGIN_ROOM, recipientPeerIds, snapshotVersion, granted: true };
}

export function readSentTargets(captured: CapturedChannel): readonly (ALTargets | undefined)[] {
    return captured.sent.map((message) => message.targets);
}

export async function enqueueAndDrain(
    manager: WebRtcOverlayMulticastManager,
    message: ALMessage
): Promise<ALOutboundEnqueueResult> {
    const result = await manager.enqueueIfAbsent(message);
    await vi.advanceTimersByTimeAsync(0);
    return result;
}

export async function acknowledgeAtOrigin(
    manager: WebRtcOverlayMulticastManager,
    input: OriginAcknowledgementInput
): Promise<void> {
    const signed = await signTestALReceiptControl(input.key, {
        type: 'ack',
        payload: toTestALAckPayload({
            ackedMsgId: input.msgId,
            fromPeerId: input.fromPeerId,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: input.logicalRecipientPeerId,
            carrier: 'rtc',
            status: input.status,
            observedAtEpochMs: Date.now()
        })
    });
    await manager.acceptControlMessage(newALAckControlMessage(
        {
            v: 4,
            msgId: `ack-${input.fromPeerId}-${input.logicalRecipientPeerId}-${input.status}`,
            senderId: input.fromPeerId,
            ts: Date.now(),
            traceId: 'trace-rtc-origin-overlay-fixture'
        },
        signed.payload
    ));
}

/** Seq 1 and seq 2 of `message`'s ordered track: the copy a gap NACK names missing, and the one that revealed the gap. */
export function toOriginTrackFrames(message: ALMessage): readonly [ALMessage, ALMessage] {
    const toFrame = (seq: number): ALMessage => ({
        ...message,
        id: { ...message.id, msgId: newALMessageId(message.id.senderId) },
        ordering: { orderingKey: 'feed', epoch: 1, seq }
    });
    return [toFrame(1), toFrame(2)];
}

/** Recipient `fromPeerId`'s own gap NACK to the origin when seq 2 of `revealing`'s track arrived without seq 1. */
export function toOriginGapNackPayload(revealing: ALMessage, fromPeerId: string): ALNackPayload {
    return toTestALNackPayload({
        msgId: revealing.id.msgId,
        fromPeerId,
        toPeerId: 'a',
        reason: 'gap',
        observedAtEpochMs: Date.now(),
        orderingKey: toALOrderingTrackKey(revealing),
        expectedSeq: 1,
        missingRanges: [{ from: 1, to: 1 }]
    });
}

/** A recipient's own NACK, signed by the room key every fixture session registers. */
export async function signRoomNackPayload(payload: ALNackPayload): Promise<ALNackPayload> {
    return (await signTestALReceiptControl(ROOM_PUBLICATION_CRYPTO, { type: 'nack', payload })).payload;
}

/** The origin room of `sessionIds`, each session live and registering the room key. */
export function createOriginSnapshot(sessionIds: readonly string[], snapshotVersion: number): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...ORIGIN_ROOM, sessionIds });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            snapshotVersion,
            acceptedLayoutIdentity: { groupRevision: 1, presenceRevision: 1, version: 1, state: 'active' }
        },
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            expiresAtEpochMs: Date.now() + 600_000,
            publicationKey: ROOM_PUBLICATION_KEY
        }))
    };
}

/**
 * The room as its other sessions see it once `sessionId` left (`rooms.leave`): its session is gone, its member has
 * left, and the roster, presence and snapshot each move one version on. The accepted layout is unchanged; the server
 * plans the next one later.
 */
export function toOriginSnapshotAfterLeave(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const principalId = snapshot.activeSessions.find((session) => session.sessionId === sessionId)?.principalId ?? sessionId;
    const left: AuditStamp = {
        ...createAuditStampFixture(Date.now(), principalId),
        actor: { kind: 'session', sessionId, principalId }
    };
    return {
        ...snapshot,
        causalRevision: {
            groupRevision: snapshot.causalRevision.groupRevision + 1,
            presenceRevision: snapshot.causalRevision.presenceRevision + 1
        },
        group: {
            ...snapshot.group,
            activeMemberCount: snapshot.group.activeMemberCount - 1,
            snapshotVersion: snapshot.group.snapshotVersion + 1,
            rosterVersion: snapshot.group.rosterVersion + 1,
            presenceVersion: snapshot.group.presenceVersion + 1
        },
        members: snapshot.members.map((member): GroupMember => {
            if (member.principalId !== principalId) {
                return member;
            }
            return { ...member, status: 'left', left, updated: left, removed: null, banned: null };
        }),
        activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== sessionId)
    };
}

/**
 * The room as every session sees it once `sessionId` asked to drain: the session stays an active member, marked
 * draining, and presence and the snapshot each move one version on. The accepted layout is unchanged; the server plans
 * the layout without the session next.
 */
export function toOriginSnapshotWhileDraining(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const draining = toDrainingGroupSnapshot(snapshot, sessionId, Date.now());
    return {
        ...draining,
        causalRevision: { ...snapshot.causalRevision, presenceRevision: snapshot.causalRevision.presenceRevision + 1 },
        group: {
            ...snapshot.group,
            snapshotVersion: snapshot.group.snapshotVersion + 1,
            presenceVersion: snapshot.group.presenceVersion + 1
        }
    };
}

/** The room of `a`, `b`, `c` and `d`, where `a`, `b` and `d` are sessions of one principal. */
export function createOriginPrincipalSnapshot(): GroupSnapshot {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'd'], 4);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) =>
            ['a', 'b', 'd'].includes(session.sessionId) ? { ...session, principalId: ORIGIN_PRINCIPAL_REF.principalId } : session
        ),
        members: [...snapshot.members, { ...snapshot.members[0]!, principalId: ORIGIN_PRINCIPAL_REF.principalId }]
    };
}

/** The snapshot with the session `directorSessionId` appointed its room's director, the room's leader. */
export function toOriginDirectedSnapshot(snapshot: GroupSnapshot, directorSessionId: string, observedAtMs: number): GroupSnapshot {
    const principalId = snapshot.activeSessions.find((session) => session.sessionId === directorSessionId)?.principalId ??
        directorSessionId;
    const appointment = createRallarGroupDirectorAppointment({
        session: { clientId: principalId, sessionId: directorSessionId },
        now: observedAtMs
    });
    return {
        ...snapshot,
        group: { ...snapshot.group, metadata: mergeRallarGroupDirectorMetadata(snapshot.group.metadata, appointment) }
    };
}

/** The room with `sessionId`'s session row in another workspace: it holds `subscribe`, and its room's authority refuses it. */
export function toOtherScopeSession(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, workspaceId: 'other-workspace' } : session)
    };
}

/** The room with `principalId`'s member row in another workspace: it holds `subscribe`, and its room's authority refuses it. */
export function toOtherScopeMember(snapshot: GroupSnapshot, principalId: string): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) => member.principalId === principalId ? { ...member, workspaceId: 'other-workspace' } : member)
    };
}

export function createOriginOverlay(
    nextHopSessionIds: readonly string[],
    nextHopsBySessionId?: OverlayInfo['nextHopsBySessionId']
): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 1 },
        provenance: 'server',
        state: 'active',
        overlayId: 'room',
        groupRef: ORIGIN_ROOM,
        topology: 'tree',
        name: 'Room',
        createdByClientId: 'a',
        createdAtEpochMs: 1,
        nextHopSessionIds,
        degreeLimit: 3,
        overlayVersion: 1,
        updatedAtEpochMs: 1,
        nextHopsBySessionId
    };
}

interface CreateConnectionServiceInput {
    readonly ready: { readonly peerIds: readonly string[]; };
    readonly connectedPeerIds: readonly string[];
    readonly channels: Readonly<Record<string, CapturedChannel>>;
}

function createConnectionService(
    { ready, connectedPeerIds, channels }: CreateConnectionServiceInput
): WebRtcConnectionService {
    const connection = new WebRtcConnectionService({ send: async () => undefined, connect: async () => undefined }, {
        sessionId: 'a',
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        dataChannelName: 'test',
        rtcSignalingTopicId: 'rtc-signaling'
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: crypto.randomUUID.bind(crypto),
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    vi.spyOn(connection, 'readyPeerIdsForLane').mockImplementation(() => ready.peerIds);
    vi.spyOn(connection, 'readPeer').mockImplementation((peerId) => {
        const isConnected = ready.peerIds.includes(peerId) || connectedPeerIds.includes(peerId);
        const channel = isConnected ? channels[peerId]?.channel : undefined;
        return channel === undefined ? undefined : {
            peerId,
            connection: channel.peerConnection,
            channel,
            channels: new Map([['reliable', channel]]),
            media: new QRtcMediaChannel(channel.peerConnection, { peerId })
        };
    });
    return connection;
}

function createOpenChannel(peerId: string): CapturedChannel {
    const peerConnection = new QRtcPeerConnection({ send: async () => undefined }, {
        sessionId: 'a',
        peerSessionId: peerId,
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, { createOfferId: crypto.randomUUID.bind(crypto) });
    const channel = new QRtcDataChannel(peerConnection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId,
        dataChannelName: 'test'
    });
    const health = channel.readHealth();
    const sent: ALMessage[] = [];
    vi.spyOn(channel, 'readHealth').mockReturnValue({ ...health, readyState: 'open' });
    // As the reliable lane's `drop-new` overflow does, a send at the high watermark is dropped, never queued.
    vi.spyOn(channel, 'sendMessage').mockImplementation((message) => {
        const { bufferedAmount, flowControl } = channel.readHealth();
        if (bufferedAmount >= flowControl.highWatermarkBytes) {
            return { status: 'dropped', reason: 'Back pressure', bufferedAmount };
        }
        sent.push(decodePersistedALMessageValue(message));
        return { status: 'sent', bufferedAmount: 0 };
    });
    return { channel, sent };
}
