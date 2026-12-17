import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALAckPayload, ALNackPayload, ALPendingAckSnapshot } from '../../al-contracts/al-control.ts';
import type {
    ALMessageHandlingPlan,
    ALMessagePlanningObservations,
    ALStoreDurability
} from '../../al-contracts/al-policy.ts';
import type {
    ALOrderingTrackSnapshot,
    ALReadyable,
    ALSeqRange
} from '../../al-contracts/al-runtime.ts';
import { isALOrderingSnapshotLive, toALOrderingTrackKey } from '../../al-contracts/al-runtime.ts';
import {
    PersistenceWriteExpiredError,
    requireLivePersistenceWrite
} from '../../persistence/persistence-write-deadline.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import type { ALAdmissionBackend, ALAdmissionWriteContext } from '../al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import {
    decodeALAdmissionNumber,
    decodeALAdmissionString,
    decodeALAdmissionSupersedenceValue
} from '../al-admission-value-validation.ts';
import type { ALAdmissionWorkBackend, ALAdmissionWorkWriteContext } from '../al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '../ALAdmissionBackendConflictError.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../ALStoreRetention.ts';
import type { ALOrderingAcceptance } from '../compute-al-ordering-observation.ts';
import {
    toALSupersedenceLatestKey,
    toALSupersedenceReplacementKey,
    type ALLatestSupersedenceValue,
    type ALReplacementSupersedenceValue,
    type ALSupersedenceAcceptance
} from '../compute-al-supersedence-observation.ts';
import { ALInboundDeliveredMarkerIndex } from './admission/al-inbound-delivered-marker-index.ts';
import {
    computeALInboundDeliveryCompletionMutations,
    toALInboundDeliveredMarkers,
    type ALInboundDeliveryCompletion
} from './admission/al-inbound-delivery-progress.ts';
import { readALInboundOrderingTrackEvicted } from './admission/al-inbound-evicted-ordering-tracks.ts';
import {
    evictALInboundDeliveredMarkersPastCap,
    type ALInboundDeliveredMarkersReport
} from './admission/evict-al-inbound-delivered-markers-past-cap.ts';
import {
    evictALInboundOrderingTracksPastCap,
    type ALInboundOrderingTracksReport
} from './admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
import { validateALInboundCommitBundle } from './admission/validate-al-inbound-commit-bundle.ts';
import { writeALInboundMessageOwnerUndelivered } from './admission/write-al-inbound-message-owner-undelivered.ts';
import {
    readALInboundStoredMessage,
    readALInboundStoredMessageRetention,
    toALInboundMessageKey,
    type ALInboundMessageReference,
    type ALInboundStoredMessageRetention,
    type ALStoredInboundMessage
} from './al-inbound-canonical-message.ts';
import {
    ALInboundDurableEffectStore,
    type ALInboundOrderedDeliveryRead,
    type ALInboundOrderedSuccessor
} from './al-inbound-durable-effect-store.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import {
    decodeALInboundBufferedSnapshot,
    decodeALInboundDeliveryProgress,
    decodeALInboundOrderingSnapshot,
    readALInboundBufferedMessage,
    toALInboundBufferedSlot,
    toALInboundBufferedTrackPrefix,
    toALStoredInboundBufferedSnapshot,
    type ALInboundOrderedDeliverySnapshot,
    type ALInboundResolvedDeliverySnapshot
} from './al-inbound-ordering-validation.ts';
import type { ALInboundPendingAdmission } from './al-inbound-pending-admission.ts';
import {
    toALInboundAdmissionRead,
    toALInboundBufferedReleaseReadDto,
    type ALInboundPlannerSnapshot
} from './al-inbound-planner-snapshot.ts';
import { readALInboundMessageOwner, toALInboundMessageOwnerKey } from './al-inbound-source-validation.ts';
import { validateALInboundWorkWrites, type ALInboundDurableEffectWrite } from './al-inbound-work-entry.ts';
import type { ALInboundPendingControl } from './control/al-inbound-control-admission.ts';
import {
    applyALInboundControlMutation,
    readControlDecisionSurface,
    readStoredAcknowledgements,
    readStoredControlOwnerIndex,
    type AcksControlValue,
    type ALInboundControlSubject,
    type NacksControlValue,
    type PendingControlValue
} from './control/al-inbound-control-rows.ts';
import {
    markALInboundVolatileOwnerTerminal,
    readALInboundLiveIdMarker,
    type ALInboundLiveIdMarker,
    type ALInboundLiveIdMarkerRead
} from './lane/al-inbound-live-id-marker.ts';
import { isALSessionConversation, type ALSessionConversation } from './session-conversation/al-session-conversation.ts';

export interface ALInboundMessageOwner {
    readonly msgId: string;
    readonly senderId: string;
    readonly source: ALInboundMessageRuntime.Source;
    readonly supersedenceKey: string | null;
    /**
     * Whether this receiver hands the message to its application. An admission states what its plan does, now or on
     * the release from a gap's buffer; a buffered message that ends without that release states `false`: a release
     * that delivers nothing, a completion that hands the application nothing, and a newer message of its supersedence
     * key that replaces it while held. A later copy is never delivered again, and is answered from this.
     */
    readonly deliveredLocally: boolean;
}

export interface ALInboundControlOwnerIndex {
    /**
     * True when the correlation set exceeded its durable 256-entry bound. Overflowed indexes
     * intentionally retain no entries, so controls are rejected without a scan.
     */
    readonly ambiguous: boolean;
    readonly values: readonly Readonly<{
        peerId: string;
        /** Null means this peer could acknowledge same-ID messages from multiple original senders. */
        senderId: string | null;
    }>[];
}

/** The rows one acknowledgement decides on, all read for the sender its owner index resolves. */
export interface ALInboundControlDecisionSurface {
    readonly senderId: string;
    readonly controlOwners: ALInboundControlOwnerIndex;
    readonly messageOwner: ALInboundMessageOwner | undefined;
    readonly pendingAck: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
}

/**
 * What the inbound planner is told about the copy it plans: arriving now, or admitted by this session before. Only an
 * `admitted` copy is spared the verdicts on the hop it arrived over, which were judged when it arrived; so only a
 * local delivery of a copy this session admitted states it, and nothing on the wire or in a stored row carries it.
 */
export interface ALInboundPlanningObservations extends ALMessagePlanningObservations {
    readonly copy: 'arriving' | 'admitted';
}

export type ALInboundPlanner = (
    msg: ALMessage,
    source: ALInboundMessageRuntime.Source,
    observations: ALInboundPlanningObservations
) => ALMessageHandlingPlan;

export interface ALInboundSupersedenceReadState {
    readonly key?: string;
    readonly latest?: ALLatestSupersedenceValue;
    readonly replacement?: ALReplacementSupersedenceValue;
}

export interface ALInboundDeliveryProgress {
    readonly completedThrough: number;
    readonly expireAtTimestamp: number;
}

export interface ALInboundAdmissionObservations {
    readonly msgId: string;
    readonly senderId: string;
    readonly messageOwner: ALInboundMessageOwner | undefined;
    readonly dedup: Readonly<{ key: string; expiresAtTimestamp: number | undefined; }> | undefined;
    /** Read only for an exclusive room message from a WS client: the session holding its resource key, if any. */
    readonly claim: Readonly<{ key: string; holderPeerId: string | undefined; }> | undefined;
    readonly ordering:
        | Readonly<{
            trackKey: string;
            snapshot: ALOrderingTrackSnapshot | undefined;
            buffered: readonly ALInboundResolvedDeliverySnapshot[];
            evicted: boolean;
        }>
        | undefined;
    readonly buffered: ALInboundResolvedDeliverySnapshot | undefined;
    readonly deliveryProgress:
        | Readonly<{ trackKey: string; value: ALInboundDeliveryProgress | undefined; }>
        | undefined;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly pendingAck: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    /** Read only for an arriving copy: whether its envelope is held, which a duplicate's retried forward reads. */
    readonly storedMessage: ALInboundStoredMessageRetention | undefined;
    /** Read only for an arriving copy on the volatile lane: its id's marker, which outlives a reclaimed owner row. */
    readonly liveIdMarker: ALInboundLiveIdMarkerRead | undefined;
}

export interface ALInboundMessageReadDto {
    readonly namespace: string;
    readonly kind: 'incoming';
    readonly orderingTrackTtlMs: number;
    readonly orderingObserver: ALOrderingObserver;
    readonly msg: ALMessage;
    readonly fromPeerId: string;
    readonly source: ALInboundMessageRuntime.Source;
    readonly nowMs: number;
    readonly observations: ALInboundAdmissionObservations;
    readonly orderingSnapshot?: ALOrderingTrackSnapshot;
    readonly orderingAcceptance: ALOrderingAcceptance;
    readonly bufferedSnapshots: readonly ALInboundResolvedDeliverySnapshot[];
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly supersedenceAcceptance?: ALSupersedenceAcceptance;
    readonly pendingAck?: ALPendingAckSnapshot;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    readonly plan: ALMessageHandlingPlan;
    /**
     * The next hops a parent's repeat of this message is passed down to when it keeps no relay row: where it would go
     * were it new, on a lane that forwards a retried copy; none on any other lane.
     */
    readonly retriedCopyNextHopPeerIds: readonly string[];
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
}

export interface ReadALInboundMessageInput {
    readonly msg: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly nowMs: number;
    readonly prePlan: ALMessageHandlingPlan;
    readonly selfPeerId: string;
    readonly orderingObserver: ALOrderingObserver;
}

export interface ALInboundAdmissionRead extends ALInboundPlannerSnapshot {
    readonly namespace: string;
    readonly bufferedSnapshots: readonly ALInboundResolvedDeliverySnapshot[];
    readonly fromPeerId: string;
    readonly source: ALInboundMessageRuntime.Source;
    readonly observations: ALInboundAdmissionObservations;
    readonly pendingAck?: ALPendingAckSnapshot;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
}

export interface ReadALInboundBufferedReleaseInput {
    readonly trackKey: string;
    readonly seq: number;
    readonly nowMs: number;
}

export interface ReadALInboundOrderingTrackInput {
    readonly trackKey: string;
    /** The message a commit from this read concerns, whose rows its guard reads: it need not be held any more. */
    readonly message: ALInboundMessageReference;
    readonly nowMs: number;
}

/** A track as the store holds it, read without its message, and the observations a commit about it is guarded by. */
export interface ALInboundOrderingTrackRead {
    readonly observations: ALInboundAdmissionObservations;
    readonly nowMs: number;
    readonly orderingTrackTtlMs: number;
}

export interface ALInboundStoredPlanningRead {
    readonly msg: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly nowMs: number;
    readonly supersedenceKey: string | null;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly supersedenceTrackTtlMs: number;
}

export interface ALInboundBufferedReleaseReadDto {
    readonly namespace: string;
    readonly kind: 'buffered-release';
    readonly orderingTrackTtlMs: number;
    readonly nowMs: number;
    readonly source: ALInboundMessageRuntime.Source;
    readonly observations: ALInboundAdmissionObservations;
    readonly snapshot: ALInboundResolvedDeliverySnapshot;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly supersedenceTrackTtlMs: number;
    readonly pendingAck?: ALPendingAckSnapshot;
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
}

/**
 * A buffered message that ends without its delivery: its owner row, read in the write's own transaction, comes to state
 * `deliveredLocally: false`. A row already stating it, or gone, is left as it is.
 */
export type ALInboundUndeliveredOwnerMutation = Readonly<{
    kind: 'mark-msg-owner-undelivered';
    msgId: string;
    senderId: string;
    expireAtTimestamp: number;
    /** Until when the live-id marker restates it; `null` for a message the lane keeps no marker of. */
    liveIdMarkerExpireAtTimestamp: number | null;
}>;

export type ALInboundAdmissionMutation =
    | Readonly<{
        kind: 'mark-terminal-volatile-msg-owner';
        msgId: string;
        senderId: string;
        liveIdMarker: ALInboundLiveIdMarker;
        /** Until when the id's marker keeps a copy a duplicate once the sweep reclaimed the owner row. */
        liveIdMarkerExpireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-msg-owner';
        value: ALInboundMessageOwner;
        expireAtTimestamp: number;
    }>
    | ALInboundUndeliveredOwnerMutation
    | Readonly<{
        kind: 'set-inbound-message';
        value: ALStoredInboundMessage;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-dedup';
        dedupKey: string;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-claim';
        claimKey: string;
        holderPeerId: string;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-ordering';
        trackKey: string;
        snapshot: ALOrderingTrackSnapshot;
    }>
    | Readonly<{
        kind: 'set-supersedence-latest';
        senderId: string;
        supersedenceKey: string;
        value: ALLatestSupersedenceValue;
    }>
    | Readonly<{
        kind: 'set-supersedence-replacement';
        senderId: string;
        msgId: string;
        value: ALReplacementSupersedenceValue;
    }>
    | Readonly<{
        kind: 'set-control-acks';
        msgId: string;
        senderId: string;
        value: AcksControlValue;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-control-nacks';
        msgId: string;
        senderId: string;
        value: NacksControlValue;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-control-pending';
        msgId: string;
        senderId: string;
        value: PendingControlValue;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-control-owners';
        msgId: string;
        value: ALInboundControlOwnerIndex;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-buffered';
        snapshot: ALInboundOrderedDeliverySnapshot;
        expireAtTimestamp: number;
    }>
    | Readonly<{
        kind: 'set-delivery-progress';
        trackKey: string;
        value: ALInboundDeliveryProgress;
    }>
    | Readonly<{
        kind: 'delete-buffered';
        trackKey: string;
        seq: number;
    }>;

export type ALInboundDurableEffect =
    | ALInboundPendingAdmission
    | ALInboundPendingControl
    | Readonly<{
        kind: 'dispatch-local';
        message: ALInboundMessageReference;
    }>
    | Readonly<{
        kind: 'send-control';
        msg: ALMessage;
    }>
    | Readonly<{
        kind: 'forward-message';
        message: ALInboundMessageReference;
        fromPeerId: string;
        retryPeerIds?: readonly string[];
    }>
    | Readonly<{
        kind: 'release-buffered';
        trackKey: string;
        seq: number;
    }>
    | ALInboundGapRenewalEffect;

/**
 * The timer of one range an arrival revealed missing: due when its request is to be renewed, it asks the track's
 * upstream peer again, under `requestNumber`, for what of `range` is still missing. `toPeerId` is the peer the gap was
 * first reported to, which the renewal asks when no upstream peer resolves. `message` is that arrival, which the renewal
 * names; the row holds no time, so the same arrival planned again computes the same row.
 */
export type ALInboundGapRenewalEffect = Readonly<{
    kind: 'renew-gap';
    trackKey: string;
    range: ALSeqRange;
    requestNumber: number;
    toPeerId: string;
    message: ALInboundMessageReference;
    traceId: string;
    /** Whether the renewal's NACK is a counted recipient's own, which its writer signs, as the arrival's was. */
    signsForRecipient: boolean;
    /**
     * Whether the timer holds the track's start (`isALOrderingHeldStartRange`, decided by the admission that armed it):
     * it then lives for the ordering TTL, its last run ends the bounded hold from the track alone, and it never extends
     * the retention of the message it names.
     */
    heldStart: boolean;
}>;

export interface ALInboundCommitBundle {
    /** Original data-admission eligibility; null identifies later control/finalization bookkeeping. */
    readonly admissionExpiresAtMs: number | null;
    readonly senderId: string;
    readonly observations: ALInboundAdmissionObservations;
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly durableEffects: readonly ALInboundDurableEffectWrite[];
}

/** A session's conversation as a look reads it: its record, its held copies and its delivery progress, read together. */
export interface ALSessionConversationRead {
    readonly trackKey: string;
    readonly nowMs: number;
    /** The live record; `undefined` for none, or for a position row the version before wrote. */
    readonly conversation: ALSessionConversation | undefined;
    /** The held copies whose slots are live, lowest first. */
    readonly buffered: readonly ALInboundResolvedDeliverySnapshot[];
    readonly deliveryProgress: ALInboundDeliveryProgress | undefined;
}

/** What one look at a conversation writes: its record, the slots and progress it changes, and its release and ask rows. */
export interface ALSessionConversationStep {
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly durableEffects: readonly ALInboundDurableEffectWrite[];
}

/** A conversation the store holds, by its track. */
export interface ALSessionConversationListing {
    readonly trackKey: string;
    readonly conversation: ALSessionConversation;
}

export interface CreateALInboundAdmissionStoreInput {
    readonly nowMs: () => number;
    readonly namespace: string;
    readonly backend: ALAdmissionWorkBackend;
    readonly orderingTrackTtlMs: number;
    readonly supersedenceTrackTtlMs: number;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    /**
     * The most ordering snapshots the store keeps (D191): the browser's stores pass `AL_INBOUND_MAX_ORDERING_TRACKS`;
     * `undefined` keeps every track until its TTL, as the server's shared stores do, and runs no eviction pass.
     */
    readonly maxOrderingTracks: number | undefined;
    /**
     * Hears how many ordering snapshots the store holds after each new track's eviction pass (D191); absent where
     * nothing reads the count. A store without a cap states nothing.
     */
    readonly reportOrderingTracks?: ALInboundOrderingTracksReport;
    /**
     * The most delivered markers the store keeps: the browser's stores pass `AL_INBOUND_MAX_DELIVERED_MARKERS`, and the
     * next new marker past it evicts the least recently admitted track's marker unless that track still buffers a
     * release. `undefined` keeps every marker until its expiry, as the server's stores do, and runs no pass.
     */
    readonly maxDeliveredMarkers: number | undefined;
    /** Hears how many delivered markers the store holds after each new marker's pass; absent where nothing reads it. */
    readonly reportDeliveredMarkers?: ALInboundDeliveredMarkersReport;
}

export interface ALInboundAdmissionStore extends ALReadyable {
    readonly namespace: string;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    /** How long the store keeps an ordering track after its last message. */
    readonly orderingTrackTtlMs: number;
    readonly durability: ALStoreDurability;
    readIncomingMessage(input: ReadALInboundMessageInput): Promise<ALInboundAdmissionRead>;

    readBufferedRelease(input: ReadALInboundBufferedReleaseInput): Promise<ALInboundBufferedReleaseReadDto | undefined>;

    /** What the delivery at `beforeSeq` waits on, by the rule of the runtime observing `observer`'s tracks. */
    readOrderedDelivery(
        trackKey: string,
        beforeSeq: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedDeliveryRead>;

    /**
     * The delivery row named by the track's slot after `completedThrough`, in one read; absent when no slot stands
     * there (the next message is not admitted, or the track continues after an omission) or the slot names no delivery.
     * At the WS server (`every-track`) a missing slot there is followed by the lowest slot the track's position passed.
     */
    readOrderedSuccessor(
        trackKey: string,
        completedThrough: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedSuccessor | undefined>;

    /** The track's live ordering snapshot; absent for a track never opened or past its TTL. */
    readOrderingSnapshot(trackKey: string, nowMs: number): Promise<ALOrderingTrackSnapshot | undefined>;

    /** The track's snapshot, its live buffered copies and its delivery progress, read by its key alone. */
    readOrderingTrack(input: ReadALInboundOrderingTrackInput): Promise<ALInboundOrderingTrackRead>;

    /**
     * The retained message and the planning state it is planned against, from one read session.
     * Absent when the canonical message row is gone, which is the delivery's own corruption signal.
     */
    readDeliverySurface(
        reference: ALInboundMessageReference,
        nowMs: number
    ): Promise<ALInboundStoredPlanningRead | undefined>;

    /** Absent when the owner index names no single original sender for the acknowledging peer. */
    readControlDecisionSurface(subject: ALInboundControlSubject): Promise<ALInboundControlDecisionSurface | undefined>;

    /** The provenance the message's admission recorded; absent when the store holds none. */
    readMessageProvenance(reference: ALInboundMessageReference): Promise<ALInboundMessageOwner | undefined>;

    /**
     * Moves a track's delivery progress to the position the stored slot and `completedThrough` place the completion at,
     * and deletes the delivered slot, when both are the ones the completion read. An expiry another commit extended is
     * kept: the larger of the stored and the observed. `conflict` when either fact moved or they place no completion;
     * nothing is written then.
     */
    commitDeliveryCompletion(completion: ALInboundDeliveryCompletion): Promise<'committed' | 'conflict'>;

    commitBundle(
        bundle: ALInboundCommitBundle
    ): Promise<'committed' | 'conflict' | 'expired'>;

    /** Every live conversation record a session holds, in one list of the ordering rows. */
    listConversations(nowMs: number): Promise<readonly ALSessionConversationListing[]>;

    /** One conversation's record, held copies and delivery progress, from one read session. */
    readConversation(trackKey: string, nowMs: number): Promise<ALSessionConversationRead>;

    /**
     * Writes a look's step when the record, the held copies and the progress are still the ones `read` found: they are
     * read again inside the write. `conflict` when any of them moved; nothing is written then.
     */
    commitConversationStep(
        read: ALSessionConversationRead,
        step: ALSessionConversationStep
    ): Promise<'committed' | 'conflict'>;

    /** The unexpired delivered markers the store holds, read from the store itself; bounded by their expiry. */
    readDeliveredMarkerCount(nowMs: number): Promise<number>;
}

export function createALInboundAdmissionStore(
    input: CreateALInboundAdmissionStoreInput
): ALInboundAdmissionStore {
    return new ProviderBackedALInboundAdmissionStore({
        ...input,
        durability: 'durable',
        reportOrderingTracks: input.reportOrderingTracks,
        reportDeliveredMarkers: input.reportDeliveredMarkers
    });
}

export function createVolatileALInboundAdmissionStore(
    input: CreateALInboundAdmissionStoreInput
): ALInboundAdmissionStore {
    return new ProviderBackedALInboundAdmissionStore({
        ...input,
        durability: 'volatile',
        reportOrderingTracks: input.reportOrderingTracks,
        reportDeliveredMarkers: input.reportDeliveredMarkers
    });
}

export namespace ProviderBackedALInboundAdmissionStore {
    /**
     * The rows observations read: a message's, and each keyed row present here. A set of observations names its own,
     * so the commit guard reads them again from what it observed.
     */
    export interface ObservedRows {
        readonly msgId: string;
        readonly senderId: string;
        readonly dedup?: Readonly<{ key: string; }>;
        readonly claim?: Readonly<{ key: string; }>;
        readonly supersedence?: Readonly<{ key?: string; }>;
        readonly ordering?: Readonly<{ trackKey: string; }>;
        readonly buffered?: Readonly<{ trackKey: string; seq: number; }>;
        readonly deliveryProgress?: Readonly<{ trackKey: string; }>;
        readonly storedMessage?: ALInboundStoredMessageRetention;
        readonly liveIdMarker?: ALInboundLiveIdMarkerRead;
    }

    /** A message's supersedence rows: its sender's latest-wins row for `key`, and its own replacement row. */
    export interface SupersedenceRow {
        readonly senderId: string;
        readonly key: string | undefined;
        readonly msgId: string;
    }

    export interface OrderingRead {
        readonly trackKey: string | undefined;
        readonly snapshot: ALOrderingTrackSnapshot | undefined;
        readonly buffered: readonly ALInboundResolvedDeliverySnapshot[];
        /** Whether the cap evicted the track's snapshot; read only for a track with no live snapshot. */
        readonly evicted: boolean;
    }

    export interface Dependencies {
        readonly namespace: string;
        readonly orderingTrackTtlMs: number;
        readonly supersedenceTrackTtlMs: number;
        readonly retention: NormalizedALRuntimeStoreRetentionConfig;
        readonly backend: ALAdmissionWorkBackend;
        readonly nowMs: () => number;
        readonly durability: ALStoreDurability;
        readonly maxOrderingTracks: number | undefined;
        readonly reportOrderingTracks: ALInboundOrderingTracksReport | undefined;
        readonly maxDeliveredMarkers: number | undefined;
        readonly reportDeliveredMarkers: ALInboundDeliveredMarkersReport | undefined;
    }
}

class ProviderBackedALInboundAdmissionStore implements ALInboundAdmissionStore {
    readonly namespace: string;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
    readonly orderingTrackTtlMs: number;
    private readonly supersedenceTrackTtlMs: number;
    private readonly backend: ALAdmissionWorkBackend;
    private readonly effects: ALInboundDurableEffectStore;
    private readonly nowMs: () => number;
    private readonly maxOrderingTracks: number | undefined;
    private readonly reportOrderingTracks: ALInboundOrderingTracksReport | undefined;
    private readonly maxDeliveredMarkers: number | undefined;
    private readonly reportDeliveredMarkers: ALInboundDeliveredMarkersReport | undefined;
    /** Absent for a store without a marker cap. */
    private readonly deliveredMarkers: ALInboundDeliveredMarkerIndex | undefined;

    constructor(input: ProviderBackedALInboundAdmissionStore.Dependencies) {
        this.namespace = input.namespace;
        this.maxOrderingTracks = input.maxOrderingTracks;
        this.reportOrderingTracks = input.reportOrderingTracks;
        this.maxDeliveredMarkers = input.maxDeliveredMarkers;
        this.reportDeliveredMarkers = input.reportDeliveredMarkers;
        this.deliveredMarkers = input.maxDeliveredMarkers === undefined
            ? undefined
            : new ALInboundDeliveredMarkerIndex();
        this.orderingTrackTtlMs = input.orderingTrackTtlMs;
        this.supersedenceTrackTtlMs = input.supersedenceTrackTtlMs;
        this.retention = input.retention;
        this.backend = input.backend;
        this.nowMs = input.nowMs;
        this.durability = input.durability;
        this.effects = new ALInboundDurableEffectStore({
            backend: input.backend,
            namespace: input.namespace
        });
    }

    async ready(): Promise<void> {
        await this.backend.ready();
    }

    async readIncomingMessage(input: ReadALInboundMessageInput): Promise<ALInboundAdmissionRead> {
        const { msg, prePlan } = input;
        return await this.backend.readWithin(async (session): Promise<ALInboundAdmissionRead> => {
            const rows = { database: session, namespace: this.namespace, ...msg.id };
            const messageOwner = await readALInboundMessageOwner(rows);
            const dedupExpiresAt = await session.read(this.toDedupKey(prePlan.dedupKey), decodeALAdmissionNumber);
            const claim = await this.readClaim(session, toALInboundClaimKey(input));
            const ordering = await this.readOrderingState(session, toALOrderingTrackKey(msg), input.nowMs);
            const supersedence = await this.readSupersedenceState(session, {
                senderId: msg.id.senderId,
                key: prePlan.supersedence.key,
                msgId: msg.id.msgId
            });
            const deliveryProgress = await this.readDeliveryProgress(session, ordering.trackKey);
            const { pendingAck, acks, nacks } = await readStoredAcknowledgements(rows);
            const controlOwners = await readStoredControlOwnerIndex(session, this.namespace, msg.id.msgId);
            const storedMessage = await readALInboundStoredMessageRetention(rows, messageOwner);
            const liveIdMarker = this.durability === 'volatile'
                ? { held: await readALInboundLiveIdMarker(rows) }
                : undefined;
            return toALInboundAdmissionRead({
                namespace: this.namespace,
                request: input,
                messageOwner,
                storedMessage,
                liveIdMarker,
                dedupExpiresAt,
                claim,
                ordering,
                supersedence,
                deliveryProgress,
                pendingAck,
                acks,
                nacks,
                controlOwners,
                orderingTrackTtlMs: this.orderingTrackTtlMs,
                supersedenceTrackTtlMs: this.supersedenceTrackTtlMs,
                retention: this.retention,
                durability: this.durability
            });
        });
    }

    async readOrderingTrack(input: ReadALInboundOrderingTrackInput): Promise<ALInboundOrderingTrackRead> {
        const { trackKey, message, nowMs } = input;
        const rows = {
            msgId: message.msgId,
            senderId: message.senderId,
            ordering: { trackKey },
            deliveryProgress: { trackKey }
        };
        return await this.backend.readWithin(async (session) => ({
            observations: await this.readCurrentObservations(session, rows, nowMs),
            nowMs,
            orderingTrackTtlMs: this.orderingTrackTtlMs
        }));
    }

    private async readOrderingState(
        database: Pick<ALAdmissionBackend, 'read' | 'list'>,
        trackKey: string | undefined,
        nowMs: number
    ): Promise<ProviderBackedALInboundAdmissionStore.OrderingRead> {
        if (trackKey === undefined) {
            return { trackKey, snapshot: undefined, buffered: [], evicted: false };
        }
        const snapshot = await database.read(this.toOrderingKey(trackKey), decodeALInboundOrderingSnapshot);
        // A store without a cap evicts nothing, so it reads no row; a live snapshot was never evicted.
        const evicted = !isALOrderingSnapshotLive(snapshot, this.orderingTrackTtlMs, nowMs) &&
            this.maxOrderingTracks !== undefined &&
            await readALInboundOrderingTrackEvicted({
                database,
                key: this.toEvictedOrderingTracksKey(),
                trackKey,
                nowMs
            });
        const prefix = toALInboundBufferedTrackPrefix(this.namespace, trackKey);
        const stored = await database.list(
            prefix,
            (value, key) => decodeALInboundBufferedSnapshot(value, { trackKey, prefix, key })
        );
        const resolved = await Promise.all(
            stored.map(async (entry) =>
                await readALInboundBufferedMessage({
                    database,
                    backend: this.backend,
                    namespace: this.namespace,
                    stored: entry.value
                })
            )
        );
        const buffered = resolved.filter((snapshot) => snapshot !== undefined);
        return { trackKey, snapshot, buffered: buffered.sort((left, right) => left.seq - right.seq), evicted };
    }

    /** The session holding the exclusive claim on `claimKey`, read beside the dedup key and guarded at the commit. */
    private async readClaim(
        database: Pick<ALAdmissionBackend, 'read'>,
        claimKey: string | undefined
    ): Promise<ALInboundAdmissionObservations['claim']> {
        return claimKey === undefined ? undefined : {
            key: claimKey,
            holderPeerId: await database.read(this.toClaimStoreKey(claimKey), decodeALAdmissionString)
        };
    }

    private async readBufferedMessage(
        database: Pick<ALAdmissionBackend, 'read'>,
        trackKey: string,
        seq: number
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        const slot = toALInboundBufferedSlot(this.namespace, trackKey, seq);
        const stored = await database.read(slot.key, (value) => decodeALInboundBufferedSnapshot(value, slot));
        return stored === undefined
            ? undefined
            : await readALInboundBufferedMessage({
                database,
                backend: this.backend,
                namespace: this.namespace,
                stored
            });
    }

    async readBufferedRelease(
        input: ReadALInboundBufferedReleaseInput
    ): Promise<ALInboundBufferedReleaseReadDto | undefined> {
        const { trackKey, seq, nowMs } = input;
        return await this.backend.readWithin(async (session): Promise<ALInboundBufferedReleaseReadDto | undefined> => {
            const snapshot = await this.readBufferedMessage(session, trackKey, seq);
            if (snapshot === undefined) {
                return undefined;
            }
            const { msgId, senderId } = snapshot.msg.id;
            const messageOwner = await this.readMessageOwner(session, snapshot.msg);
            const deliveryProgress = await this.readDeliveryProgress(session, trackKey);
            const supersedence = await this.readSupersedenceState(session, {
                senderId,
                key: snapshot.plan.supersedence.key,
                msgId
            });
            const { pendingAck, acks, nacks } = await readStoredAcknowledgements({
                database: session,
                namespace: this.namespace,
                msgId,
                senderId
            });
            const controlOwners = await readStoredControlOwnerIndex(session, this.namespace, msgId);
            return toALInboundBufferedReleaseReadDto({
                namespace: this.namespace,
                nowMs,
                snapshot,
                messageOwner,
                deliveryProgress,
                supersedence,
                pendingAck,
                acks,
                nacks,
                controlOwners,
                orderingTrackTtlMs: this.orderingTrackTtlMs,
                supersedenceTrackTtlMs: this.supersedenceTrackTtlMs,
                retention: this.retention,
                durability: this.durability
            });
        });
    }

    async readOrderedDelivery(
        trackKey: string,
        beforeSeq: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedDeliveryRead> {
        return await this.effects.readOrderedDelivery(trackKey, beforeSeq, observer);
    }

    async readOrderedSuccessor(
        trackKey: string,
        completedThrough: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedSuccessor | undefined> {
        return await this.effects.readOrderedSuccessor(trackKey, completedThrough, observer);
    }

    async readOrderingSnapshot(trackKey: string, nowMs: number): Promise<ALOrderingTrackSnapshot | undefined> {
        const snapshot = await this.backend.readWithin((session) =>
            session.read(this.toOrderingKey(trackKey), decodeALInboundOrderingSnapshot)
        );
        return isALOrderingSnapshotLive(snapshot, this.orderingTrackTtlMs, nowMs) ? snapshot : undefined;
    }

    private async readDeliveryProgress(
        database: Pick<ALAdmissionBackend, 'read'>,
        trackKey: string | undefined
    ) {
        if (trackKey === undefined) {
            return undefined;
        }
        return {
            trackKey,
            value: await database.read(
                `${this.namespace}:delivered:${trackKey}`,
                decodeALInboundDeliveryProgress
            )
        };
    }

    async readDeliverySurface(
        reference: ALInboundMessageReference,
        nowMs: number
    ): Promise<ALInboundStoredPlanningRead | undefined> {
        return await this.backend.readWithin(async (session): Promise<ALInboundStoredPlanningRead | undefined> => {
            const stored = await readALInboundStoredMessage({
                database: session,
                namespace: this.namespace,
                reference
            });
            if (stored === undefined) {
                return undefined;
            }
            const owner = await this.readMessageOwner(session, stored.msg);
            return {
                msg: stored.msg,
                source: owner.source,
                nowMs,
                supersedenceKey: owner.supersedenceKey,
                supersedence: await this.readSupersedenceState(session, {
                    senderId: stored.msg.id.senderId,
                    key: owner.supersedenceKey ?? undefined,
                    msgId: stored.msg.id.msgId
                }),
                supersedenceTrackTtlMs: this.supersedenceTrackTtlMs
            };
        });
    }

    /** It names no deadline, so its write never expires. */
    async commitDeliveryCompletion(completion: ALInboundDeliveryCompletion): Promise<'committed' | 'conflict'> {
        const written = await this.writeUnlessConflicted(
            (transaction) => this.writeDeliveryCompletion(transaction, completion),
            null
        );
        if (written === 'conflict') {
            return 'conflict';
        }
        this.recordDeliveredMarkers(written);
        return 'committed';
    }

    private async writeDeliveryCompletion(
        transaction: ALAdmissionWorkWriteContext,
        completion: ALInboundDeliveryCompletion
    ): Promise<readonly ALInboundAdmissionMutation[]> {
        const mutations = computeALInboundDeliveryCompletionMutations(
            completion,
            await this.readBufferedMessage(transaction, completion.trackKey, completion.seq),
            (await this.readDeliveryProgress(transaction, completion.trackKey))?.value
        ).fold(rejectALInboundDeliveryCompletion, (computed) => computed);
        for (const mutation of mutations) {
            await this.applyMutation(transaction, mutation);
        }
        return mutations;
    }

    async commitBundle(
        bundle: ALInboundCommitBundle
    ): Promise<'committed' | 'conflict' | 'expired'> {
        if (bundle.mutations.length === 0 && bundle.durableEffects.length === 0) {
            return 'committed';
        }
        const validated = validateALInboundCommitBundle(bundle, this.namespace);
        if (validated.left) {
            throw new TypeError(validated.left.message);
        }

        const status = await this.writeConditionally(
            (transaction) => this.writeCommitBundle(transaction, validated.right!),
            bundle.admissionExpiresAtMs
        );
        if (status === 'committed') {
            await this.evictPastCaps(bundle);
        }
        return status;
    }

    async listConversations(nowMs: number): Promise<readonly ALSessionConversationListing[]> {
        const prefix = this.toOrderingPrefix();
        const rows = await this.backend.readWithin((session) => session.list(prefix, decodeALInboundOrderingSnapshot));
        return rows.flatMap((row) =>
            isALSessionConversation(row.value) && isALOrderingSnapshotLive(row.value, this.orderingTrackTtlMs, nowMs)
                ? [{ trackKey: row.key.slice(prefix.length), conversation: row.value }]
                : []
        );
    }

    async readConversation(trackKey: string, nowMs: number): Promise<ALSessionConversationRead> {
        return await this.backend.readWithin((session) => this.readConversationRows(session, trackKey, nowMs));
    }

    async commitConversationStep(
        read: ALSessionConversationRead,
        step: ALSessionConversationStep
    ): Promise<'committed' | 'conflict'> {
        const effects = validateALInboundWorkWrites(step.durableEffects, this.namespace);
        if (effects.left) {
            throw new TypeError(effects.left.message);
        }
        const status = await this.writeUnlessConflicted(async (transaction) => {
            const current = await this.readConversationRows(transaction, read.trackKey, read.nowMs);
            if (!jsonEquals(read, current)) {
                throw new ALAdmissionBackendConflictError('Session conversation changed');
            }
            for (const mutation of step.mutations) {
                await this.applyMutation(transaction, mutation);
            }
            for (const effect of step.durableEffects) {
                await this.effects.persistEffect(transaction, effect);
            }
            return 'committed' as const;
        }, null);
        if (status === 'committed') {
            this.recordDeliveredMarkers(step.mutations);
        }
        return status;
    }

    private async readConversationRows(
        database: Pick<ALAdmissionBackend, 'read' | 'list'>,
        trackKey: string,
        nowMs: number
    ): Promise<ALSessionConversationRead> {
        const ordering = await this.readOrderingState(database, trackKey, nowMs);
        const live = isALOrderingSnapshotLive(ordering.snapshot, this.orderingTrackTtlMs, nowMs);
        return {
            trackKey,
            nowMs,
            conversation: live && isALSessionConversation(ordering.snapshot) ? ordering.snapshot : undefined,
            buffered: ordering.buffered,
            deliveryProgress: (await this.readDeliveryProgress(database, trackKey))?.value
        };
    }

    /** Only a bundle that opens a track or writes its track's first marker can take the store past a cap. */
    private async evictPastCaps(bundle: ALInboundCommitBundle): Promise<void> {
        if (this.maxOrderingTracks !== undefined && opensALInboundOrderingTrack(bundle)) {
            await evictALInboundOrderingTracksPastCap({
                backend: this.backend,
                orderingPrefix: this.toOrderingPrefix(),
                evictedTracksKey: this.toEvictedOrderingTracksKey(),
                maxTracks: this.maxOrderingTracks,
                orderingTrackTtlMs: this.orderingTrackTtlMs,
                nowMs: this.nowMs(),
                report: this.reportOrderingTracks
            });
        }
        if (this.deliveredMarkers !== undefined && this.maxDeliveredMarkers !== undefined) {
            await this.evictDeliveredMarkersPastCap(bundle, this.deliveredMarkers, this.maxDeliveredMarkers);
        }
    }

    /** Every committed marker write reaches the index; only a track's first marker runs the pass. */
    private async evictDeliveredMarkersPastCap(
        bundle: ALInboundCommitBundle,
        index: ALInboundDeliveredMarkerIndex,
        maxMarkers: number
    ): Promise<void> {
        this.recordDeliveredMarkers(bundle.mutations);
        if (writesALInboundFirstDeliveredMarker(bundle)) {
            await evictALInboundDeliveredMarkersPastCap({
                backend: this.backend,
                deliveredPrefix: this.toDeliveredPrefix(),
                namespace: this.namespace,
                index,
                maxMarkers,
                nowMs: this.nowMs(),
                report: this.reportDeliveredMarkers
            });
        }
    }

    private recordDeliveredMarkers(mutations: readonly ALInboundAdmissionMutation[]): void {
        toALInboundDeliveredMarkers(mutations).forEach((marker) => this.deliveredMarkers?.record(marker));
    }

    async readDeliveredMarkerCount(nowMs: number): Promise<number> {
        const held = await this.backend.readWithin((session) =>
            session.list(this.toDeliveredPrefix(), decodeALInboundDeliveryProgress)
        );
        return held.filter((marker) => marker.value.expireAtTimestamp > nowMs).length;
    }

    private async writeConditionally<T>(
        write: (transaction: ALAdmissionWorkWriteContext) => Promise<T>,
        executionExpiresAtMs: number | null
    ): Promise<T | 'conflict' | 'expired'> {
        try {
            return await this.writeUnlessConflicted(write, executionExpiresAtMs);
        }
        catch (error) {
            if (error instanceof PersistenceWriteExpiredError) {
                return 'expired';
            }
            throw error;
        }
    }

    private async writeUnlessConflicted<T>(
        write: (transaction: ALAdmissionWorkWriteContext) => Promise<T>,
        executionExpiresAtMs: number | null
    ): Promise<T | 'conflict'> {
        try {
            return await this.backend.write(write, executionExpiresAtMs);
        }
        catch (error) {
            if (error instanceof ALAdmissionBackendConflictError) {
                return 'conflict';
            }
            throw error;
        }
    }

    private async writeCommitBundle(
        transaction: ALAdmissionWorkWriteContext,
        bundle: ALInboundCommitBundle
    ): Promise<'committed'> {
        await this.requireOriginalObservations(transaction, bundle.observations);
        requireLivePersistenceWrite(bundle.admissionExpiresAtMs, this.nowMs());
        for (const mutation of bundle.mutations) {
            await this.applyMutation(transaction, mutation);
        }
        for (const effect of bundle.durableEffects) {
            await this.effects.persistEffect(transaction, effect);
        }
        requireLivePersistenceWrite(bundle.admissionExpiresAtMs, this.nowMs());
        return 'committed';
    }

    private async requireOriginalObservations(
        transaction: ALAdmissionWriteContext,
        observed: ALInboundAdmissionObservations
    ): Promise<void> {
        if (!jsonEquals(observed, await this.readCurrentObservations(transaction, observed, this.nowMs()))) {
            throw new ALAdmissionBackendConflictError('Inbound admission observations changed');
        }
    }

    /** What the store holds now for the rows `rows` names, as observations. */
    private async readCurrentObservations(
        database: Pick<ALAdmissionBackend, 'read' | 'list'>,
        rows: ProviderBackedALInboundAdmissionStore.ObservedRows,
        nowMs: number
    ): Promise<ALInboundAdmissionObservations> {
        const { msgId, senderId, dedup, ordering, buffered } = rows;
        const reference = { database, namespace: this.namespace, msgId, senderId };
        const messageOwner = await readALInboundMessageOwner(reference);
        return {
            msgId,
            senderId,
            messageOwner,
            ...await readStoredAcknowledgements(reference),
            controlOwners: await readStoredControlOwnerIndex(database, this.namespace, msgId),
            supersedence: await this.readSupersedenceState(database, { senderId, key: rows.supersedence?.key, msgId }),
            dedup: dedup && {
                key: dedup.key,
                expiresAtTimestamp: await database.read(this.toDedupKey(dedup.key), decodeALAdmissionNumber)
            },
            claim: await this.readClaim(database, rows.claim?.key),
            ordering: ordering && {
                ...await this.readOrderingState(database, ordering.trackKey, nowMs),
                trackKey: ordering.trackKey
            },
            buffered: buffered && await this.readBufferedMessage(database, buffered.trackKey, buffered.seq),
            deliveryProgress: await this.readDeliveryProgress(database, rows.deliveryProgress?.trackKey),
            storedMessage: rows.storedMessage && await readALInboundStoredMessageRetention(reference, messageOwner),
            liveIdMarker: rows.liveIdMarker && { held: await readALInboundLiveIdMarker(reference) }
        };
    }

    private async readSupersedenceState(
        database: Pick<ALAdmissionBackend, 'read'>,
        row: ProviderBackedALInboundAdmissionStore.SupersedenceRow
    ): Promise<ALInboundSupersedenceReadState> {
        const { senderId, key, msgId } = row;
        if (!key) {
            return {};
        }

        const latest = await database.read(
            toALSupersedenceLatestKey(this.namespace, senderId, key),
            (value) => decodeALAdmissionSupersedenceValue(value, 'latest')
        );
        const replacement = await database.read(
            toALSupersedenceReplacementKey(this.namespace, senderId, msgId),
            (value) => decodeALAdmissionSupersedenceValue(value, 'replacement')
        );

        return {
            key,
            latest,
            replacement
        };
    }

    private async applyMutation(
        tx: ALAdmissionWriteContext,
        mutation: ALInboundAdmissionMutation
    ): Promise<void> {
        if (
            mutation.kind === 'set-msg-owner' || mutation.kind === 'set-inbound-message' ||
            mutation.kind === 'mark-terminal-volatile-msg-owner'
        ) {
            return await this.writeMessageProvenance(tx, mutation);
        }
        switch (mutation.kind) {
            case 'set-dedup': {
                const dedupKey = this.toDedupKey(mutation.dedupKey);
                return await tx.set(dedupKey, mutation.expireAtTimestamp, mutation.expireAtTimestamp);
            }
            case 'set-claim':
                return await tx.set(
                    this.toClaimStoreKey(mutation.claimKey),
                    mutation.holderPeerId,
                    mutation.expireAtTimestamp
                );
            case 'set-ordering':
                return await tx.set(
                    this.toOrderingKey(mutation.trackKey),
                    mutation.snapshot,
                    mutation.snapshot.updatedAtMs + this.orderingTrackTtlMs
                );
            case 'set-supersedence-latest':
                return await tx.set(
                    toALSupersedenceLatestKey(this.namespace, mutation.senderId, mutation.supersedenceKey),
                    mutation.value,
                    mutation.value.updatedAtMs + this.supersedenceTrackTtlMs
                );
            case 'set-supersedence-replacement':
                return await tx.set(
                    toALSupersedenceReplacementKey(this.namespace, mutation.senderId, mutation.msgId),
                    mutation.value,
                    mutation.value.updatedAtMs + this.supersedenceTrackTtlMs
                );
            case 'set-control-acks':
            case 'set-control-nacks':
            case 'set-control-pending':
            case 'set-control-owners':
                return await applyALInboundControlMutation(tx, this.namespace, mutation);
            case 'set-buffered':
                return await tx.set(
                    toALInboundBufferedSlot(this.namespace, mutation.snapshot.trackKey, mutation.snapshot.seq).key,
                    toALStoredInboundBufferedSnapshot(mutation.snapshot),
                    mutation.expireAtTimestamp
                );
            case 'set-delivery-progress': {
                const progressKey = `${this.namespace}:delivered:${mutation.trackKey}`;
                return await tx.set(progressKey, mutation.value, mutation.value.expireAtTimestamp);
            }
            case 'delete-buffered':
                return await tx.remove(toALInboundBufferedSlot(this.namespace, mutation.trackKey, mutation.seq).key);
            case 'mark-msg-owner-undelivered':
                return await writeALInboundMessageOwnerUndelivered(tx, this.namespace, mutation);
        }
    }

    private async writeMessageProvenance(
        tx: ALAdmissionWriteContext,
        mutation: Extract<ALInboundAdmissionMutation, {
            kind: 'set-msg-owner' | 'set-inbound-message' | 'mark-terminal-volatile-msg-owner';
        }>
    ): Promise<void> {
        switch (mutation.kind) {
            case 'mark-terminal-volatile-msg-owner':
                return await markALInboundVolatileOwnerTerminal(tx, this.namespace, mutation);
            case 'set-msg-owner':
                return await tx.set(
                    toALInboundMessageOwnerKey(this.namespace, mutation.value.msgId, mutation.value.senderId),
                    mutation.value,
                    mutation.expireAtTimestamp
                );
            case 'set-inbound-message':
                return await tx.set(
                    toALInboundMessageKey(this.namespace, mutation.value),
                    mutation.value,
                    mutation.expireAtTimestamp
                );
        }
    }

    private async readMessageOwner(
        database: Pick<ALAdmissionBackend, 'read'>,
        msg: ALMessage
    ): Promise<ALInboundMessageOwner> {
        const ownerKey = toALInboundMessageOwnerKey(this.namespace, msg.id.msgId, msg.id.senderId);
        const owner = await readALInboundMessageOwner({
            database,
            namespace: this.namespace,
            msgId: msg.id.msgId,
            senderId: msg.id.senderId
        });
        if (owner === undefined) {
            throw new ALAdmissionCorruptionError(
                ownerKey,
                new TypeError('Admitted AL message has no retained ingress source')
            );
        }
        return owner;
    }

    async readControlDecisionSurface(
        subject: ALInboundControlSubject
    ): Promise<ALInboundControlDecisionSurface | undefined> {
        return await this.backend.readWithin((session) => readControlDecisionSurface(session, this.namespace, subject));
    }

    async readMessageProvenance(reference: ALInboundMessageReference): Promise<ALInboundMessageOwner | undefined> {
        return await this.backend.readWithin((session) =>
            readALInboundMessageOwner({ database: session, namespace: this.namespace, ...reference })
        );
    }

    private toDedupKey(dedupKey: string): string {
        return `${this.namespace}:dedup:${dedupKey}`;
    }

    private toClaimStoreKey(claimKey: string): string {
        return `${this.namespace}:claim:${claimKey}`;
    }

    private toOrderingKey(trackKey: string): string {
        return `${this.toOrderingPrefix()}${trackKey}`;
    }

    /** Beside the ordering prefix, not under it: the eviction pass lists that prefix as snapshots. */
    private toEvictedOrderingTracksKey(): string {
        return `${this.namespace}:ordering-evicted`;
    }

    private toDeliveredPrefix(): string {
        return `${this.namespace}:delivered:`;
    }

    private toOrderingPrefix(): string {
        return `${this.namespace}:ordering:`;
    }
}

/** A guard that lost aborts the completion's transaction, which then writes nothing. */
function rejectALInboundDeliveryCompletion(conflict: 'conflict'): never {
    throw new ALAdmissionBackendConflictError(`Inbound delivery completion ${conflict}: its position or slot moved`);
}

/** A bundle that writes the first snapshot of its track: the only commit that can take the store past its cap. */
function opensALInboundOrderingTrack(bundle: ALInboundCommitBundle): boolean {
    return bundle.observations.ordering?.snapshot === undefined &&
        bundle.mutations.some((mutation) => mutation.kind === 'set-ordering');
}

/** A bundle that writes a marker its track did not hold: the only commit that can take the markers past their cap. */
function writesALInboundFirstDeliveredMarker(bundle: ALInboundCommitBundle): boolean {
    return bundle.observations.deliveryProgress?.value === undefined &&
        bundle.mutations.some((mutation) => mutation.kind === 'set-delivery-progress');
}

/**
 * The key an exclusive room message from a WS client claims: the room's scope and the route, each part encoded. Only
 * the server arbitrates a claim, so no other source, no shared message and no roomless one claims anything. The same
 * group id exists in other scopes, so the scope is part of the key.
 */
function toALInboundClaimKey(input: ReadALInboundMessageInput): string | undefined {
    const { msg, source, prePlan } = input;
    const groupRef = readALTargetGroupRef(msg);
    if (source.kind !== 'ws-client' || prePlan.effective.ownership.algo !== 'exclusive' || groupRef === undefined) {
        return undefined;
    }
    return [
        groupRef.applicationId,
        groupRef.workspaceId,
        groupRef.groupId,
        msg.route.topicId,
        msg.route.contextId,
        msg.route.resourceId
    ].map(encodeURIComponent).join('/');
}
