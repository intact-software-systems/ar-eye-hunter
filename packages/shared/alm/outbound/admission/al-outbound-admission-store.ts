import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    ALAckPayload,
    ALNackPayload,
    ALOrderingReportPayload,
    ALReceiptPayload,
    ALRepairPayload
} from '../../../al-contracts/al-control.ts';
import { decodePersistedALMessageRow } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type { ALReadyable, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { StateScope } from '../../../api/state-types.ts';
import { PersistenceWriteExpiredError } from '../../../persistence/persistence-write-deadline.ts';
import { hasSameResourceEntryValue } from '../../../queuebox/resource-entry-observations.ts';
import { toKeyAsString, type Key, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { settleAllInOrder } from '../../../resilience/settle-all-in-order.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../../al-admission-work-backend.ts';
import type {
    ALOutboundPendingAckSnapshot,
    ALOutboundRepairAttemptSnapshot,
    ALOutboundSentMessageSnapshot
} from '../../al-runtime-state-snapshots.ts';
import { ALAdmissionBackendConflictError } from '../../ALAdmissionBackendConflictError.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../../ALStoreRetention.ts';
import type {
    ALLatestSupersedenceValue,
    ALReplacementSupersedenceValue,
    ALSupersedenceAcceptance
} from '../../compute-al-supersedence-observation.ts';
import {
    captureALOutboundCreationExpiry,
    type ALOutboundMessageReference
} from '../al-outbound-canonical-message.ts';
import type {
    ALOutboundDequeueAuthority,
    ALOutboundDispatchPhase,
    ALOutboundDispatchPlan,
    ALOutboundRepairTrigger
} from '../al-outbound-message-runtime.ts';
import {
    retainALOutboundPendingAdmission,
    type ALOutboundPendingAdmission,
    type RetainALOutboundPendingAdmissionInput
} from '../al-outbound-pending-admission.ts';
import type { ALOutboundControlSource } from '../compute-al-outbound-control-admission.ts';
import type { ALOutboundComputeIntent } from '../compute-al-outbound-dispatch.ts';
import {
    ALOutboundControlAdmission,
    type CreateALOutboundControlAdmissionInput
} from '../control/al-outbound-control-admission.ts';
import type { ALOutboundReceiptAdmissionSurface } from '../control/compute-al-outbound-receipt-admission.ts';
import {
    writeALOutboundEndedSends,
    writeALOutboundWorkCompletions
} from '../control/write-al-outbound-work-completions.ts';
import {
    readALOutboundResumedFallbacks,
    type ALOutboundResumedFallbacks
} from '../fallback-carrier/read-al-outbound-resumed-fallbacks.ts';
import { readALOutboundWorkingMessages } from '../fallback-carrier/read-al-outbound-working-messages.ts';
import type { ALOutboundFirstHopWaitSnapshot } from '../first-hop/compute-al-outbound-first-hop-wait.ts';
import type { ALOutboundEndedReason } from '../lane/al-outbound-send-controls.ts';
import type {
    ALOrderingIndexedSequence,
    ALOrderingStoredPredecessors
} from '../lane/compute-al-outbound-group-sent-positions.ts';
import { assertALOutboundBundleGroup } from '../lane/to-al-outbound-fence-groups.ts';
import { readALOutboundMessageEnd } from '../message-end/read-al-outbound-message-end.ts';
import type { ALOutboundMessageEndRead } from '../message-end/to-al-outbound-message-end-bundle.ts';
import type { ALOutboundOrderingReportAdmissionSurface } from '../server-control/compute-al-outbound-ordering-report-admission.ts';
import {
    ALOutboundAdmissionEffectStore,
    type ALOutboundEffectCandidate,
    type ALOutboundEffectObservation
} from './al-outbound-admission-effect-store.ts';
import { toALOutboundVersionKey, type ALOutboundPendingAckRef } from './al-outbound-admission-keys.ts';
import {
    ALOutboundAdmissionMutations,
    assertALOutboundBundleRows,
    hasALOutboundBundleWrites,
    type ALOutboundAdmissionMutation,
    type ALOutboundStateWrite
} from './al-outbound-admission-mutations.ts';
import { ALOutboundAdmissionReads } from './al-outbound-admission-reads.ts';
import type { ALOutboundCapturedPolicy, ALStoredOutboundMessage } from './al-outbound-admission-validation.ts';
import {
    readALOutboundCanonicalFactSlots,
    readALOutboundCanonicalWrites,
    writeALOutboundCanonicalFacts,
    type ALOutboundCanonicalFactWrite
} from './al-outbound-canonical-fact-writes.ts';
import type { ALOutboundCapturedPolicyTiming } from './al-outbound-captured-policy-timing.ts';
import {
    ALOutboundCommitConflictTally,
    ALOutboundFenceConflictError,
    resolveALOutboundCommitFence,
    type ALOutboundCommitConflictCount
} from './al-outbound-commit-conflicts.ts';
import { ALOutboundDecisionReadSession } from './al-outbound-decision-read-session.ts';
import { readALOutboundSendGuards, type ALOutboundSendGuards } from './read-al-outbound-send-guards.ts';
import type {
    ALOutboundRoomSentFloorChange,
    ALOutboundRoomSentFloorRow
} from './sequencing/al-outbound-room-sent-floor.ts';
import type { ALOutboundEndedSend } from './sequencing/to-al-outbound-priors-past-superseded.ts';

export type { ALOutboundSendGuards } from './read-al-outbound-send-guards.ts';

export interface CreateALOutboundAdmissionStoreInput<TPrepared> {
    readonly nowMs: () => number;
    readonly canonicalScope: string;
    readonly namespace: string;
    /**
     * Where the heads of the sender's ordering tracks live when several carrier pairs of one session share them over
     * one store, so one track takes each sequence once whichever carrier mints it, and where the track's room-wide sent
     * position lives beside each head, as does each supersedence key's latest message, so a later send on either
     * carrier supersedes one the other holds. Absent, the pair's own namespace: no other pair shares its sender's
     * sends.
     */
    readonly orderingHeadNamespace?: string;
    /**
     * Where each supersedence key's latest message lives when the session's carrier pairs share it but no ordering
     * head: the volatile pairs, which mint no sequence, so no other pair reads a floor or a shared position of theirs.
     * Absent, beside the heads (`orderingHeadNamespace`, or the pair's own namespace).
     */
    readonly supersedenceNamespace?: string;
    /**
     * The admission namespace of the session's carrier pair that records its frozen audiences' sent positions (the RTC
     * origin), when this pair is the WS leg beside it: a first admission of the session's own keyed room send states
     * that pair's positions to the server as the origin's record. Absent where no such pair shares the session's heads.
     */
    readonly recordingCarrierNamespace?: string;
    readonly backend: ALAdmissionWorkBackend;
    readonly supersedenceTrackTtlMs: number;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly capturedPolicyTiming?: ALOutboundCapturedPolicyTiming.Capability;
}

export interface ALOutboundVersionedClientRecord {
    readonly senderId: string;
    readonly version: number;
}

/** The version of one message's rows: every commit that writes any of them moves it. */
export interface ALOutboundMessageVersion {
    readonly msgId: string;
    readonly version: number;
}

/** What a commit of one message fences on: the version of it the commit's decision read. */
export interface ALOutboundMessageFence extends ALOutboundPendingAckRef {
    readonly expectedVersion: number | undefined;
    /** The message deadline: a memory pair keeps the version row as long as the message's other rows, no longer. */
    readonly expiresAtMs: number | undefined;
}

/** The fence a commit of one message names: the version of it the commit's decision read, and its deadline. */
export function toALOutboundMessageFence(
    message: ALOutboundPendingAckRef,
    read: ALOutboundMessageVersion | undefined,
    expiresAtMs: number | undefined
): ALOutboundMessageFence {
    return { originPeerId: message.originPeerId, msgId: message.msgId, expectedVersion: read?.version, expiresAtMs };
}

export type ALOutboundPreparedMessageDecoder<TPrepared> = (
    value: unknown,
    msg: ALMessage,
    referenceKey: Key
) => TPrepared;

/** Transient authority from one verified observation; the physical key is never persisted again. */
export interface ALOutboundPlanningAuthority {
    readonly sessionInvalidation: ALOutboundDequeueAuthority['sessionInvalidation'] | undefined;
    readonly accountView?: ALOutboundDequeueAuthority['accountView'];
    readonly admittedAudience: readonly string[] | undefined;
    /** Whether this attempt's dequeue authority re-checked `admittedAudience`; false: it is the captured audience. */
    readonly audienceJudged: boolean;
    /** The captured generations of a granted topic's row; undefined for every other row. */
    readonly admittedConnectionGenerationIds: Readonly<Record<string, string>> | undefined;
    readonly recipientScope: StateScope | undefined;
    readonly principalTargetId: string | undefined;
    readonly referenceKey: Key | undefined;
}

/** Plans a message; a retained message is planned again with the admitted audience its captured policy kept. */
export type ALOutboundPlanner<TPrepared> = (
    msg: ALMessage,
    authority: ALOutboundPlanningAuthority | undefined
) => ALOutboundDispatchPlan<TPrepared>;

/**
 * Plans the message a repair read finds, or declines to: a relay's forward row is re-sent through its relay forward, so
 * the origin's planner never plans it there. A declined row reads with no plan.
 */
export type ALOutboundRepairPlanner<TPrepared> = (
    msg: ALMessage,
    authority: ALOutboundPlanningAuthority | undefined
) => ALOutboundDispatchPlan<TPrepared> | undefined;

/** The sends one dispatch commits, as their effect rows name them. */
export interface ALOutboundSendAttemptIdentity {
    readonly attemptIdentity: string;
    readonly phase: ALOutboundDispatchPhase;
}

export interface ALOutboundOutgoingReadInput<TPrepared> {
    readonly msg: ALMessage;
    readonly dequeueAuthority?: ALOutboundDequeueAuthority;
    readonly planner: ALOutboundPlanner<TPrepared>;
    readonly observedCanonicalEntry: ResourceEntry | undefined;
    readonly intent: ALOutboundComputeIntent;
    /**
     * Whether a first admission writes the latest-wins supersedence its plan applied into the send's request: the
     * sender's own enqueue, never a relay's or a server queue box's explicit plan, which carries another's envelope,
     * nor the drain of a retained admission, whose request already holds what its first admission decided.
     */
    readonly stampsAppliedSupersedence: boolean;
    /** Present only for a dispatch that charges a repair budget: the read reports whether its sends are already committed. */
    readonly repairAttempt?: ALOutboundSendAttemptIdentity;
}

/** What one bundle's commit fences: the effect rows it may replace and the canonical pair it may write. */
export interface ALOutboundCommitObservation<TPrepared> {
    readonly effects: readonly ALOutboundEffectObservation<TPrepared>[];
    readonly canonicalWrites: readonly ALOutboundCanonicalFactWrite[];
}

/** What a single send decided on its decision surface: `commit` names the bundle its commit writes. */
export type ALOutboundOutgoingDecision<TPrepared> =
    | Readonly<{ kind: 'settled'; }>
    | Readonly<{ kind: 'commit'; bundle: ALOutboundCommitBundle<TPrepared>; }>;

/**
 * What a dequeued row's authority reads first: whether its admission is retained, and whether its
 * canonical identity exists.
 */
export interface ALOutboundDequeueAdmissionFacts {
    /** `expired`: a row that names a canonical identity lost its admission with its message at the deadline. */
    readonly sentAdmission: 'retained' | 'expired' | 'absent';
    /** Whether the row names a canonical identity: a canonical message row, or a row whose identity fact is held. */
    readonly namesCanonicalIdentity: boolean;
}

/** A single send's decision, and the observation its commit fences when that commit writes. */
export interface ALOutboundObservedDecision<TPrepared, TDecision> {
    readonly decision: TDecision;
    readonly observation: ALOutboundCommitObservation<TPrepared> | undefined;
}

interface ALOutboundCommitCandidate<TPrepared> {
    readonly executionExpiresAtMs: number | null;
    readonly bundle: ALOutboundCommitBundle<TPrepared>;
    readonly effects: readonly ALOutboundEffectCandidate<TPrepared>[];
    readonly canonicalWrites: readonly ALOutboundCanonicalFactWrite[];
    readonly mutations: readonly ALOutboundStateWrite[];
    readonly versionExpireAt: number;
}

export interface ALOutboundSupersedenceReadState {
    readonly key?: string;
    readonly latest?: ALLatestSupersedenceValue;
    readonly replacement?: ALReplacementSupersedenceValue;
    /** A named `replacesMsgId` predecessor's row; the backend returns it only while it is active. */
    readonly replacesReplacement?: ALReplacementSupersedenceValue;
}

/**
 * The sequence one admission minted or guarded on its track: the head its commit writes, only over the head this read
 * saw (`observedSeq`, undefined for none), since another carrier pair of the session may move the same head.
 */
export interface ALOutboundOrderingHead {
    readonly trackKey: string;
    readonly seq: number;
    readonly observedSeq: number | undefined;
    /**
     * The session's carriers share the head and this admission records none of its recipients but asks for the
     * ordering report: the commit also adds `seq` to the track's room-wide sent position, so a carrier that records
     * never states a recipient behind it until the report names whom it reached. Undefined for an admission that
     * moves no floor.
     */
    readonly roomSentFloor: ALOutboundRoomSentFloorChange | undefined;
}

/** The positions one admission read on its track: each planned recipient's prior sequence, `0` for none. */
export interface ALOutboundSentPositions {
    readonly trackKey: string;
    readonly seq: number;
    readonly priorSeqByRecipient: Readonly<Record<string, number>>;
}

/** What the origin reads for a receipt: the message and origin it names. */
export type ALOutboundReceiptAdmissionReadInput = Pick<ALReceiptPayload, 'msgId' | 'originPeerId'>;

/**
 * The shared-head rows an ordering report answers: each recipient it says the server sent the sequence, in the
 * namespace the session's pairs share, as last sent on the reported message's track, and that track's room-wide sent
 * position.
 */
export interface ALOutboundReportTrackPositions {
    readonly positions: ALOutboundSentPositions;
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
}

export interface ALOutboundMessageReadDto<TPrepared> {
    readonly kind: 'outgoing';
    readonly storedMessage: ALStoredOutboundMessage | undefined;
    readonly canonicalScope: string;
    readonly canonicalEntry: ResourceEntry | undefined;
    readonly creationExpiry: string;
    /** The store's own expiry already removed the message's canonical facts at its deadline: the send is expired. */
    readonly expiredInStore: boolean;
    readonly originalMsg: ALMessage;
    readonly msg: ALMessage;
    readonly nowMs: number;
    readonly clientRecord?: ALOutboundVersionedClientRecord;
    readonly messageVersion: ALOutboundMessageVersion | undefined;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    /** The head this read moves its owned track to: a minted sequence or a stated one above it; undefined for none. */
    readonly orderingHead: ALOutboundOrderingHead | undefined;
    /** The recipients' positions `msg` was recorded against on this read; undefined when the read recorded none. */
    readonly sentPositions: ALOutboundSentPositions | undefined;
    /** The sends of the rows this admission supersedes that no carrier has finished: its commit ends them. */
    readonly endedSends: readonly ALOutboundEndedSend[];
    readonly sentSnapshot?: ALOutboundSentMessageSnapshot;
    readonly pendingAck?: ALOutboundPendingAckSnapshot;
    readonly firstHopWait?: ALOutboundFirstHopWaitSnapshot;
    readonly repairAttempt?: ALOutboundRepairAttemptSnapshot;
    /**
     * The message's sent row already names a send of the read's `repairAttempt` identity, whatever copy it
     * sent: the attempt was committed, and with it the one charge it makes, so a re-executed hint charges
     * nothing more, though it re-plans its copy. False when the read names no repair attempt.
     */
    readonly repairAttemptCommitted: boolean;
    readonly acks: readonly ALAckPayload[];
    readonly repairs: readonly ALRepairPayload[];
    readonly supersedence: ALOutboundSupersedenceReadState;
    readonly supersedenceAcceptance?: ALSupersedenceAcceptance;
}

export interface ALOutboundRepairReadDto<TPrepared> {
    readonly kind: 'repair';
    readonly msgId: string;
    readonly nowMs: number;
    readonly clientRecord?: ALOutboundVersionedClientRecord;
    readonly messageVersion: ALOutboundMessageVersion | undefined;
    /** The fenced sent row; its reference carries the message deadline that bounds the receipt. */
    readonly storedMessage: ALStoredOutboundMessage | undefined;
    readonly sentSnapshot?: ALOutboundSentMessageSnapshot;
    /** Whether a newer message replaced it, by the send guards' predicate (`isStoredMessageSuperseded`). */
    readonly superseded: boolean;
    readonly pendingAck?: ALOutboundPendingAckSnapshot;
    readonly firstHopWait?: ALOutboundFirstHopWaitSnapshot;
    readonly acks: readonly ALAckPayload[];
    /**
     * The message's NACK history: a relay's receipt schedule re-sends to the children that answered not yet in sync,
     * and the black-box RTC diagnostic reads it (`readBlackBoxRtcMessageNacks`).
     */
    readonly nacks: readonly ALNackPayload[];
    readonly plan?: ALOutboundDispatchPlan<TPrepared>;
}

export interface ALOutboundRepairHint {
    /**
     * `ack-timeout` for the receipt schedule's retry. A peer's control names the hint's shape, not the
     * control: `nack` for missing ranges, `repair` for the message itself, so one gap is one hint
     * whichever controls report it.
     */
    readonly trigger: ALOutboundRepairTrigger;
    readonly requestedByPeerId?: string;
    /**
     * The recipient a relay's gap NACK asks the repair for, which the responder admits the copy on while the copy
     * goes to the requester; absent, the requester is the recipient.
     */
    readonly logicalRecipientPeerId?: string;
    readonly failedPeerIds: readonly string[];
    readonly orderingTrackKey?: string;
    readonly missingRanges: readonly ALSeqRange[];
    /** The gap request number of the control that raised the hint, present exactly when the hint names a missing range. */
    readonly gapRequestNumber?: number;
}

export type ALOutboundDurableEffect<TPrepared> =
    | ALOutboundPendingAdmission<TPrepared>
    | Readonly<{
        kind: 'send-prepared';
        message: ALOutboundMessageReference;
        prepared: TPrepared;
        preparedFingerprint: string;
        attemptIdentity: string;
        phase: ALOutboundDispatchPhase;
        /**
         * The positions the message's recording read, from which each copy's entry is derived; `null` when nothing
         * recorded them. The stored row omits a `null` (`toALOutboundStoredEffectPayload`).
         */
        sentPositions: Readonly<Record<string, number>> | null;
        /**
         * The recipients this copy serves as its dispatch planned it (`null`: every recipient the row records), which
         * a superseding latest-wins admission decides per recipient by (`toALOutboundPriorsPastSuperseded`).
         */
        servedRecipientPeerIds: readonly string[] | null;
    }>
    | Readonly<{
        kind: 'ack-timeout';
        msgId: string;
    }>
    | Readonly<{
        kind: 'first-hop-timeout';
        msgId: string;
    }>
    | Readonly<{
        kind: 'repair-hint';
        msgId: string;
        request: ALOutboundRepairHint;
    }>
    | Readonly<{
        kind: 'nack-retry';
        msgId: string;
        reason: 'not-yet-in-sync';
    }>
    /** The end of a message whose own commit conflicted: its run commits that end again (D750). */
    | Readonly<{
        kind: 'end-message';
        msgId: string;
        /** A hand-over's run deletes the receipt row too, as its first commit would have. */
        endedReason: ALOutboundEndedReason;
        /**
         * The retained `admit-message` row the end could not complete, which its run completes first (D751); `null`
         * when the end held none.
         */
        admissionEffectId: string | null;
    }>
    | Readonly<{
        kind: 'admit-control';
        msg: ALMessage;
        source: ALOutboundControlSource;
        expiresAtMs: number;
    }>
    | Readonly<{
        kind: 'dequeue-message';
        queueTypeId: string;
    }>;

export interface ALOutboundDurableEffectWrite<TPrepared> {
    readonly effectId: string;
    readonly payload: ALOutboundDurableEffect<TPrepared>;
    readonly retryAtMs?: number;
    readonly expireAtTimestamp?: number;
}

export interface ALOutboundEffectSnapshot<TPrepared> {
    readonly effectId: string;
    readonly payload: ALOutboundDurableEffect<TPrepared>;
    readonly canonicalMessage: ALMessage | undefined;
    readonly entry: ResourceEntry;
    readonly attempts: number;
    readonly retryAtMs: number;
    readonly leaseUntilMs: number | undefined;
    readonly expireAtTimestamp: number;
}

export interface ALOutboundCommitBundle<TPrepared> {
    readonly pendingAdmission?: ResourceEntry;
    /** Present only for a dequeue: the canonical row as its claim returned it, which the commit fences instead of re-reading. */
    readonly claimedCanonical?: ResourceEntry;
    readonly senderId: string;
    readonly expectedVersion?: number;
    /**
     * The bundle's decision read rows the sender's other messages share -- a track head, sent positions, a room floor, a
     * supersedence latest -- so its commit fences on the sender version too; otherwise on its message's version alone.
     */
    readonly fencesSender: boolean;
    /** The message whose rows the bundle writes, which a control of that message fences on too. */
    readonly message: ALOutboundMessageFence;
    readonly canonicalEntry?: ResourceEntry;
    readonly mutations: readonly ALOutboundAdmissionMutation[];
    readonly durableEffects: readonly ALOutboundDurableEffectWrite<TPrepared>[];
    /** The timer rows this commit ends, each completed unless a batch already leased it; empty when it ends none. */
    readonly endedTimeoutEffectIds: readonly string[];
    /** The superseded sends this commit ends, as read: it conflicts while a carrier holds one or once one moved. */
    readonly endedSends: readonly ALOutboundEndedSend[];
}

export interface ALOutboundNotYetInSyncRetrySchedule {
    readonly senderId: string;
    readonly expectedVersion: number | undefined;
    readonly msgId: string;
    readonly maxAttempts: number;
    readonly expireAtTimestamp: number | undefined;
    readonly retryAtMs: number;
}

export type ALOutboundNotYetInSyncRetryScheduleResult =
    | Readonly<{ status: 'scheduled'; retryAtMs: number; }>
    | Readonly<{ status: 'pending'; retryAtMs: number; }>
    | Readonly<{ status: 'exhausted'; }>
    | Readonly<{ status: 'conflict'; }>;
/**
 * Every member is a function property rather than a method so `TPrepared` stays invariant: a store
 * built for one prepared contract must not satisfy a consumer that expects another.
 */
export interface ALOutboundAdmissionStore<TPrepared> extends ALReadyable {
    readonly namespace: string;
    readonly canonicalScope: string;

    readonly readOutgoingMessage: (
        input: ALOutboundOutgoingReadInput<TPrepared>
    ) => Promise<ALOutboundMessageReadDto<TPrepared>>;

    /**
     * One session for a single send: the decision surface, the decision `decide` takes on it, and the
     * observation the commit of that decision fences. A group decides member by member and reads
     * its observation in `commitBundles`. `decide` runs while the session is open: it may read
     * work rows through `readWork` (the pending-admission probe) and must not write.
     */
    readonly readOutgoingDecision: <TDecision extends ALOutboundOutgoingDecision<TPrepared>>(
        input: ALOutboundOutgoingReadInput<TPrepared>,
        decide: (read: ALOutboundMessageReadDto<TPrepared>) => Promise<TDecision>
    ) => Promise<ALOutboundObservedDecision<TPrepared, TDecision>>;

    /** One work row, in its own session: a backend that batches one turn's work reads answers a group in one round. */
    readonly readWork: (key: Key) => Promise<ResourceEntry | undefined>;

    /** Admission-store read round trips issued so far, so a commit can report its own read cost. */
    readonly getReadOperationCount: () => number;

    /**
     * The conditional writes of this store pair, and of the control admission it builds, that lost so far, by write and
     * fence, so a run or a drain can state the conflicts its commits hid behind `conflict`.
     */
    readonly getCommitConflictCounts: () => readonly ALOutboundCommitConflictCount[];

    readonly readRepairMessage: (
        msgId: string,
        planner: ALOutboundRepairPlanner<TPrepared>
    ) => Promise<ALOutboundRepairReadDto<TPrepared>>;

    /** What the end of one message marks and deletes, read in one session without planning the message. */
    readonly readMessageEnd: (msgId: string) => Promise<ALOutboundMessageEndRead>;

    /**
     * The supersedence of every message, read in one session: a backend that batches one turn's reads answers the
     * group in one round, and no message opens no session. Each message settles alone, so a corrupt row fails only
     * itself.
     */
    readonly readMessageSupersedence: (
        messages: readonly ALMessage[]
    ) => Promise<readonly PromiseSettledResult<boolean>[]>;

    /** The supersedence check and then the receipt state of one canonical message, read in one session. */
    readonly readSendGuards: (message: ALMessage) => Promise<ALOutboundSendGuards>;

    /** True while the admission fact is retained, including after the canonical payload expired. */
    readonly hasSentMessageAdmission: (msgId: string) => Promise<boolean>;

    /** A dequeued row's sent admission and its row's canonical identity, read together in one session. */
    readonly readDequeueAdmissionFacts: (
        message: ALMessage,
        entry: ResourceEntry
    ) => Promise<ALOutboundDequeueAdmissionFacts>;

    /** Missing or mismatched admission fails closed; undefined: the admission expired with its message's deadline. */
    readonly readCapturedPolicy: (
        message: ALMessage,
        entry: ResourceEntry
    ) => Promise<ALOutboundCapturedPolicy | undefined>;

    readonly readSentMessage: (msgId: string) => Promise<ALOutboundSentMessageSnapshot | undefined>;

    /**
     * The envelopes of the sends that hand over to WS after admission and are still to settle (P4), in one session, and
     * each row the read refused alone.
     */
    readonly readResumedFallbacks: () => Promise<ALOutboundResumedFallbacks>;

    /** The sent row -- its owner, captured policy and recorded positions -- in its own session. */
    readonly readStoredMessage: (msgId: string) => Promise<ALStoredOutboundMessage | undefined>;

    readonly readSentMessageByOrdering: (
        trackKey: string,
        seq: number
    ) => Promise<ALOutboundSentMessageSnapshot | undefined>;

    /** One track's live ordering index, ascending by sequence, in one list. */
    readonly listOrderingMessages: (trackKey: string) => Promise<readonly ALOrderingIndexedSequence[]>;

    /**
     * The stored rows of a track's listed sequences in one session, from the highest sequence down to the first
     * settled one; the sequences below it are not read.
     */
    readonly readStoredPredecessorsToSettled: (
        indexed: readonly ALOrderingIndexedSequence[],
        nowMs: number
    ) => Promise<ALOrderingStoredPredecessors>;

    /** The message one sequence's index row names and its stored row, in one session. */
    readonly readOrderingPredecessor: (
        trackKey: string,
        seq: number
    ) => Promise<{ msgId: string; stored: ALStoredOutboundMessage | undefined; } | undefined>;

    /** Removes one sequence's index row only while it still names the message that ended unrecorded. */
    readonly commitOrderingMessageEnd: (
        input: { trackKey: string; seq: number; msgId: string; }
    ) => Promise<'deleted' | 'absent' | 'other-message' | 'conflict'>;

    /** The receipt state in its own session; only tests read it. */
    readonly readReceiptState: (receipt: ALOutboundPendingAckRef) => Promise<ALOutboundPendingAckSnapshot | undefined>;

    readonly readPendingAck: (receipt: ALOutboundPendingAckRef) => Promise<ALOutboundPendingAckSnapshot | undefined>;

    /** The sent message, its receipt and its origin's version fence, read in one session. */
    readonly readReceiptAdmission: (
        receipt: ALOutboundReceiptAdmissionReadInput
    ) => Promise<ALOutboundReceiptAdmissionSurface>;

    /** The track's sequences whose ordering report is pending and live, ascending; none at a pair with its own head. */
    readonly readPendingReportSeqs: (trackKey: string) => Promise<readonly number[]>;

    /** The reported message, its origin's version fence and the shared-head rows the report moves, in one session. */
    readonly readOrderingReportAdmission: (
        report: ALOrderingReportPayload
    ) => Promise<ALOutboundOrderingReportAdmissionSurface>;

    /**
     * Decodes one claimed work row of this scope, including the canonical message its payload
     * references: the canonical row the lane's own commit handed over while it is live, else read.
     */
    readonly readWorkSnapshot: (
        entry: ResourceEntry,
        handedOffCanonical: ResourceEntry | undefined
    ) => Promise<ALOutboundEffectSnapshot<TPrepared>>;

    /** Without the `observation` its decision read already holds, the commit reads its own first. */
    readonly commitBundle: (
        bundle: ALOutboundCommitBundle<TPrepared>,
        observation?: ALOutboundCommitObservation<TPrepared>
    ) => Promise<'committed' | 'conflict' | 'expired'>;

    /**
     * Commits as one write bundles of one sender that take one fence: a group that fences the sender was decided against
     * one read of its version, which the write fences once; a group that fences no sender writes no sender version.
     */
    readonly commitBundles: (
        bundles: readonly ALOutboundCommitBundle<TPrepared>[]
    ) => Promise<'committed' | 'conflict' | 'expired'>;

    readonly retainPendingAdmission: (
        input: RetainALOutboundPendingAdmissionInput<TPrepared>
    ) => Promise<'pending' | 'conflict' | 'expired'>;

    /** The control-admission owner of this scope; the port carries the control it must replay. */
    readonly createControlAdmission: (
        owner: Pick<
            CreateALOutboundControlAdmissionInput<TPrepared>,
            'port' | 'clock' | 'settlements' | 'carrier' | 'hopPeerIds' | 'recipientAuthentication' | 'relayPeerId'
        >
    ) => ALOutboundControlAdmission<TPrepared>;
}

export function createALOutboundAdmissionStore<TPrepared>(
    input: CreateALOutboundAdmissionStoreInput<TPrepared>
): ALOutboundAdmissionStore<TPrepared> {
    return new ProviderBackedALOutboundAdmissionStore({ ...input, durability: 'durable' });
}

/** A memory pair's store: the volatile lane's, or the checkpoint lane's, whose rows a checkpoint saves. */
export function createVolatileALOutboundAdmissionStore<TPrepared>(
    input: CreateALOutboundAdmissionStoreInput<TPrepared>,
    durability: Exclude<ALStoreDurability, 'durable'>
): ALOutboundAdmissionStore<TPrepared> {
    return new ProviderBackedALOutboundAdmissionStore({ ...input, durability });
}

interface ALOutboundPairAdmissionStoreInput<TPrepared> extends CreateALOutboundAdmissionStoreInput<TPrepared> {
    readonly durability: ALStoreDurability;
}

class ProviderBackedALOutboundAdmissionStore<TPrepared> implements ALOutboundAdmissionStore<TPrepared> {
    readonly namespace: string;
    readonly canonicalScope: string;
    private readonly supersedenceTrackTtlMs: number;
    private readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    private readonly durability: ALStoreDurability;
    private readonly backend: ALAdmissionWorkBackend;
    private readonly nowMs: () => number;
    private readonly effectStore: ALOutboundAdmissionEffectStore<TPrepared>;
    private readonly reads: ALOutboundAdmissionReads<TPrepared>;
    private readonly mutations: ALOutboundAdmissionMutations;
    private readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    private readonly capturedPolicyTiming: ALOutboundCapturedPolicyTiming | undefined;
    private readonly commitConflicts = new ALOutboundCommitConflictTally();

    constructor(input: ALOutboundPairAdmissionStoreInput<TPrepared>) {
        this.namespace = input.namespace;
        this.canonicalScope = input.canonicalScope;
        this.supersedenceTrackTtlMs = input.supersedenceTrackTtlMs;
        this.retention = input.retention;
        this.durability = input.durability;
        this.backend = input.backend;
        this.nowMs = input.nowMs;
        this.decodePrepared = input.decodePrepared;
        this.capturedPolicyTiming = input.capturedPolicyTiming?.createOwner(input.namespace);
        this.effectStore = new ALOutboundAdmissionEffectStore({
            nowMs: input.nowMs,
            canonicalScope: input.canonicalScope,
            backend: input.backend,
            namespace: input.namespace,
            retention: input.retention,
            decodePrepared: input.decodePrepared
        });
        const orderingHeadNamespace = input.orderingHeadNamespace ?? input.namespace;
        const supersedenceNamespace = input.supersedenceNamespace ?? orderingHeadNamespace;
        this.reads = new ALOutboundAdmissionReads({
            nowMs: input.nowMs,
            namespace: input.namespace,
            orderingHeadNamespace,
            sharesOrderingHead: input.orderingHeadNamespace !== undefined,
            supersedenceNamespace,
            recordingCarrierNamespace: input.recordingCarrierNamespace,
            canonicalScope: input.canonicalScope,
            backend: input.backend,
            supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
            decodePrepared: input.decodePrepared
        });
        this.mutations = new ALOutboundAdmissionMutations({
            namespace: input.namespace,
            orderingHeadNamespace,
            supersedenceNamespace,
            canonicalScope: input.canonicalScope,
            retention: input.retention,
            supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
            durability: input.durability
        });
    }

    async ready(): Promise<void> {
        await this.backend.ready();
    }

    createControlAdmission(
        owner: Pick<
            CreateALOutboundControlAdmissionInput<TPrepared>,
            'port' | 'clock' | 'settlements' | 'carrier' | 'hopPeerIds' | 'recipientAuthentication' | 'relayPeerId'
        >
    ): ALOutboundControlAdmission<TPrepared> {
        return new ALOutboundControlAdmission({
            ...owner,
            backend: this.backend,
            effectStore: this.effectStore,
            reads: this.reads,
            mutations: this.mutations,
            namespace: this.namespace,
            retention: this.retention,
            durability: this.durability,
            commitConflicts: this.commitConflicts
        });
    }

    getCommitConflictCounts(): readonly ALOutboundCommitConflictCount[] {
        return this.commitConflicts.getCounts();
    }

    getReadOperationCount(): number {
        return this.reads.getReadOperationCount();
    }

    async readWork(key: Key): Promise<ResourceEntry | undefined> {
        return await this.backend.readWithin((session) => session.readWork(key));
    }

    async readOutgoingMessage(
        input: ALOutboundOutgoingReadInput<TPrepared>
    ): Promise<ALOutboundMessageReadDto<TPrepared>> {
        return await this.backend.readWithin((session) => this.reads.readOutgoingMessage(session, input));
    }

    /** `decide` runs inside the open session: it may read work rows through `readWork` and must not write. */
    async readOutgoingDecision<TDecision extends ALOutboundOutgoingDecision<TPrepared>>(
        input: ALOutboundOutgoingReadInput<TPrepared>,
        decide: (read: ALOutboundMessageReadDto<TPrepared>) => Promise<TDecision>
    ): Promise<ALOutboundObservedDecision<TPrepared, TDecision>> {
        return await this.backend.readWithin(async (backendSession) => {
            const session = new ALOutboundDecisionReadSession(backendSession);
            const decision = await decide(await this.reads.readOutgoingMessage(session, input));
            const observation = decision.kind === 'commit' && hasALOutboundBundleWrites(decision.bundle)
                ? await this.readCommitObservation(session, decision.bundle)
                : undefined;
            return { decision, observation };
        });
    }

    async readRepairMessage(
        msgId: string,
        planner: ALOutboundRepairPlanner<TPrepared>
    ): Promise<ALOutboundRepairReadDto<TPrepared>> {
        return await this.backend.readWithin((session) => this.reads.readRepairMessage(session, msgId, planner));
    }

    async readMessageEnd(msgId: string): Promise<ALOutboundMessageEndRead> {
        return await this.backend.readWithin((session) => readALOutboundMessageEnd(this.reads, session, msgId));
    }

    async readMessageSupersedence(messages: readonly ALMessage[]): Promise<readonly PromiseSettledResult<boolean>[]> {
        if (messages.length === 0) {
            return [];
        }
        return await this.backend.readWithin((session) =>
            Promise.allSettled(messages.map((msg) => this.reads.isMessageSuperseded(session, msg)))
        );
    }

    async readSendGuards(message: ALMessage): Promise<ALOutboundSendGuards> {
        return await this.backend.readWithin((session) => readALOutboundSendGuards(this.reads, session, message));
    }

    async hasSentMessageAdmission(msgId: string): Promise<boolean> {
        return await this.backend.readWithin((session) => this.reads.hasSentMessageAdmission(session, msgId));
    }

    async readDequeueAdmissionFacts(
        message: ALMessage,
        entry: ResourceEntry
    ): Promise<ALOutboundDequeueAdmissionFacts> {
        return await this.backend.readWithin((session) =>
            this.reads.readDequeueAdmissionFacts(session, message, entry)
        );
    }

    async readCapturedPolicy(message: ALMessage, entry: ResourceEntry): Promise<ALOutboundCapturedPolicy | undefined> {
        const invocation = this.capturedPolicyTiming?.start();
        let succeeded = false;
        try {
            const policy = await this.backend.readWithin((session) =>
                this.reads.readCapturedPolicy({ session, message, entry, timing: invocation })
            );
            succeeded = true;
            return policy;
        }
        finally {
            invocation?.record(succeeded ? 'succeeded' : 'failed', message, entry);
        }
    }

    async readSentMessage(msgId: string): Promise<ALOutboundSentMessageSnapshot | undefined> {
        return await this.backend.readWithin((session) => this.reads.readSentMessage(session, msgId));
    }

    async readResumedFallbacks(): Promise<ALOutboundResumedFallbacks> {
        const working = await readALOutboundWorkingMessages(this.backend.workQueue, this.namespace);
        return await this.backend.readWithin((session) =>
            readALOutboundResumedFallbacks({ reads: this.reads, session, working })
        );
    }

    async readStoredMessage(msgId: string): Promise<ALStoredOutboundMessage | undefined> {
        return await this.backend.readWithin((session) => this.reads.readStoredMessage(session, msgId));
    }

    async readSentMessageByOrdering(trackKey: string, seq: number): Promise<ALOutboundSentMessageSnapshot | undefined> {
        return await this.backend.readWithin((session) => this.reads.readSentMessageByOrdering(session, trackKey, seq));
    }

    async listOrderingMessages(trackKey: string): Promise<readonly ALOrderingIndexedSequence[]> {
        return await this.backend.readWithin((session) => this.reads.listOrderingMessages(session, trackKey));
    }

    async readStoredPredecessorsToSettled(
        indexed: readonly ALOrderingIndexedSequence[],
        nowMs: number
    ): Promise<ALOrderingStoredPredecessors> {
        return await this.backend.readWithin((session) =>
            this.reads.readStoredPredecessorsToSettled(session, indexed, nowMs)
        );
    }

    async readOrderingPredecessor(
        trackKey: string,
        seq: number
    ): Promise<{ msgId: string; stored: ALStoredOutboundMessage | undefined; } | undefined> {
        return await this.backend.readWithin((session) => this.reads.readOrderingPredecessor(session, trackKey, seq));
    }

    async commitOrderingMessageEnd(
        input: { trackKey: string; seq: number; msgId: string; }
    ): Promise<'deleted' | 'absent' | 'other-message' | 'conflict'> {
        const writes = this.mutations.computeStateWrites(
            [{ kind: 'delete-ordering-message', trackKey: input.trackKey, seq: input.seq }],
            this.nowMs()
        );
        try {
            return await this.backend.write(async (transaction) => {
                const named = await this.reads.readOrderingMessageId(transaction, input.trackKey, input.seq);
                if (named !== input.msgId) {
                    return named === undefined ? 'absent' : 'other-message';
                }
                await this.mutations.writeStateWrites(transaction, writes);
                return 'deleted';
            });
        }
        catch (error) {
            if (error instanceof ALAdmissionBackendConflictError) {
                return 'conflict';
            }
            throw error;
        }
    }

    async readPendingAck(receipt: ALOutboundPendingAckRef): Promise<ALOutboundPendingAckSnapshot | undefined> {
        return await this.backend.readWithin((session) => this.reads.readPendingAck(session, receipt));
    }

    async readReceiptState(receipt: ALOutboundPendingAckRef): Promise<ALOutboundPendingAckSnapshot | undefined> {
        return await this.backend.readWithin((session) => this.reads.readReceiptState(session, receipt));
    }

    async readReceiptAdmission(
        receipt: ALOutboundReceiptAdmissionReadInput
    ): Promise<ALOutboundReceiptAdmissionSurface> {
        return await this.backend.readWithin(async (session) => {
            const [clientRecord, messageVersion] = await Promise.all([
                this.reads.readClientRecord(session, receipt.originPeerId),
                this.reads.readMessageVersion(session, receipt)
            ]);
            const stored = await this.reads.readStoredMessage(session, receipt.msgId);
            return {
                stored,
                pending: await this.reads.readReceiptState(session, receipt),
                firstHopWait: await this.reads.readFirstHopWait(session, receipt.msgId),
                clientRecord,
                messageVersion
            };
        });
    }

    async readPendingReportSeqs(trackKey: string): Promise<readonly number[]> {
        return await this.backend.readWithin((session) => this.reads.readPendingReportSeqs(session, trackKey));
    }

    async readOrderingReportAdmission(
        report: ALOrderingReportPayload
    ): Promise<ALOutboundOrderingReportAdmissionSurface> {
        return await this.backend.readWithin(async (session) => {
            const [clientRecord, messageVersion, stored] = await Promise.all([
                this.reads.readClientRecord(session, report.originPeerId),
                this.reads.readMessageVersion(session, report),
                this.reads.readStoredMessage(session, report.msgId)
            ]);
            return {
                stored,
                clientRecord,
                messageVersion,
                trackPositions: await this.reads.readReportTrackPositions(session, report, stored)
            };
        });
    }

    async readWorkSnapshot(
        entry: ResourceEntry,
        handedOffCanonical: ResourceEntry | undefined
    ): Promise<ALOutboundEffectSnapshot<TPrepared>> {
        return await this.effectStore.readWorkSnapshot(entry, handedOffCanonical);
    }

    async commitBundle(
        bundle: ALOutboundCommitBundle<TPrepared>,
        observation?: ALOutboundCommitObservation<TPrepared>
    ): Promise<'committed' | 'conflict' | 'expired'> {
        if (observation === undefined) {
            return await this.commitBundles([bundle]);
        }
        return hasALOutboundBundleWrites(bundle)
            ? await this.commitObserved([bundle], [observation], this.nowMs())
            : 'committed';
    }

    /**
     * Bundles of one sender that take one fence commit as one: one snapshot and one write of the own rows and message
     * version of every bundle. A group that fences the sender was decided against one read of its version, and its
     * write fences that version once and bumps it once; a group that fences no sender writes no sender version. Two
     * bundles that write the same row were each decided without the write of the other, which sequential
     * commits never are, so that group answers `conflict` before it writes.
     */
    async commitBundles(
        bundles: readonly ALOutboundCommitBundle<TPrepared>[]
    ): Promise<'committed' | 'conflict' | 'expired'> {
        assertALOutboundBundleGroup(bundles);
        const writing = bundles.filter(hasALOutboundBundleWrites);
        if (writing.length === 0) {
            return 'committed';
        }

        const nowMs = this.nowMs();
        // One snapshot answers everything the commit decides on: the effect rows it may replace and
        // the canonical pair it may write. The conditional write re-reads its own fences separately.
        // Joining two reads costs this callback a microtask turn that handing the session straight
        // to a chain does not, which is a budget a settled batch is measured in -- spend it here,
        // where the commit is what the caller is waiting for, and nowhere on the read path. Every bundle
        // reads at once, so a backend that batches one turn's reads answers the group in its rounds,
        // not one member's; every read settles before the session closes. A failed group rethrows what a
        // lone commit would: a corrupt row first, so the work stays non-retryable, else the first member's.
        const observed = await this.backend.readWithin((session) =>
            settleAllInOrder(
                writing.map((bundle) => this.readCommitObservation(session, bundle)),
                (failure) => failure instanceof ALAdmissionCorruptionError
            )
        );
        return await this.commitObserved(writing, observed, nowMs);
    }

    private async readCommitObservation(
        session: ALAdmissionReadSession,
        bundle: ALOutboundCommitBundle<TPrepared>
    ): Promise<ALOutboundCommitObservation<TPrepared>> {
        const [effects, canonicalWrites] = await Promise.all([
            this.effectStore.readEffects(session, bundle.durableEffects, bundle.canonicalEntry),
            this.readCanonicalWrites(session, bundle)
        ]);
        return { effects, canonicalWrites };
    }

    /** `writing` is one non-empty group, each bundle paired with the observation at its index. */
    private async commitObserved(
        writing: readonly ALOutboundCommitBundle<TPrepared>[],
        observed: readonly ALOutboundCommitObservation<TPrepared>[],
        nowMs: number
    ): Promise<'committed' | 'conflict' | 'expired'> {
        const candidates = writing.map((bundle, index) => this.computeCommitCandidate(bundle, observed[index]!, nowMs));
        if (this.hasExpiredWork(candidates)) {
            return 'expired';
        }
        if (hasSharedALOutboundGroupWrite(candidates)) {
            this.commitConflicts.record('bundle', 'shared-write');
            return 'conflict';
        }
        return await this.writeCommit(candidates, nowMs);
    }

    private computeCommitCandidate(
        bundle: ALOutboundCommitBundle<TPrepared>,
        observed: ALOutboundCommitObservation<TPrepared>,
        nowMs: number
    ): ALOutboundCommitCandidate<TPrepared> {
        assertALOutboundBundleRows(bundle);
        const effects = this.effectStore.computeEffects(observed.effects, nowMs);
        const issues = this.effectStore.validateEffects(effects);
        if (issues.length > 0) {
            throw new TypeError(issues.map((issue) => issue.message).join('; '));
        }
        return {
            bundle,
            effects,
            executionExpiresAtMs: bundle.canonicalEntry?.audit.expiryTs.epochMilliseconds ??
                (effects.length > 0
                    ? Math.min(...effects.map((effect) => effect.entry.audit.expiryTs.epochMilliseconds))
                    : null),
            canonicalWrites: observed.canonicalWrites,
            mutations: this.mutations.computeStateWrites(bundle.mutations, nowMs),
            versionExpireAt: nowMs + this.retention.versionTtlMs
        };
    }

    private async readCanonicalWrites(
        session: ALAdmissionReadSession,
        bundle: ALOutboundCommitBundle<TPrepared>
    ): Promise<readonly ALOutboundCanonicalFactWrite[]> {
        if (!bundle.canonicalEntry) {
            return [];
        }
        const captured = bundle.mutations.find((mutation) => mutation.kind === 'set-sent-message')?.creationExpiry;
        return await readALOutboundCanonicalWrites({
            queue: { getItem: (key) => session.readWork(key) },
            workQueue: this.backend.workQueue,
            scope: this.canonicalScope,
            entry: bundle.canonicalEntry,
            claimed: bundle.claimedCanonical,
            creationExpiry: captured ??
                captureALOutboundCreationExpiry(decodePersistedALMessageRow(bundle.canonicalEntry)),
            activatePendingCanonical: bundle.pendingAdmission !== undefined,
            nowMs: this.nowMs
        });
    }

    /**
     * `candidates` is one non-empty group: every bundle shares the sender and the sender fence, and when they fence the
     * sender, the version they expect. Its versions keep the expiry its rows were computed with at `nowMs`.
     */
    private async writeCommit(
        candidates: readonly ALOutboundCommitCandidate<TPrepared>[],
        nowMs: number
    ): Promise<'committed' | 'conflict' | 'expired'> {
        const { bundle, versionExpireAt } = candidates[0]!;
        const canonicalWrites = candidates.flatMap((candidate) => candidate.canonicalWrites);
        const effects = candidates.flatMap((candidate) => candidate.effects);
        const mutations = candidates.flatMap((candidate) => candidate.mutations);
        const endedTimeoutEffectIds = candidates.flatMap(({ bundle }) => bundle.endedTimeoutEffectIds);
        try {
            return await this.backend.write(async (tx) => {
                // A deadline the reads above already crossed answers before any fence: the message is
                // dead, so its caller must stop rather than recompute the bundle a conflict invites.
                if (this.hasExpiredWork(candidates)) {
                    return 'expired';
                }
                const [, canonicalSlots] = await Promise.all([
                    this.assertCurrentCommitFence(tx, candidates),
                    readALOutboundCanonicalFactSlots(tx, canonicalWrites)
                ]);
                if (
                    this.hasExpiredWork(candidates) ||
                    writeALOutboundCanonicalFacts(tx, canonicalSlots, this.nowMs) === 'expired'
                ) {
                    return 'expired';
                }
                this.effectStore.writeEffects(tx, effects);
                await this.mutations.writeStateWrites(tx, mutations);
                await writeALOutboundWorkCompletions(tx, this.namespace, endedTimeoutEffectIds);
                writeALOutboundEndedSends(tx, candidates.flatMap(({ bundle }) => bundle.endedSends));
                if (bundle.fencesSender) {
                    await tx.setFence(
                        toALOutboundVersionKey(this.namespace, bundle.senderId),
                        { senderId: bundle.senderId, version: (bundle.expectedVersion ?? 0) + 1 },
                        versionExpireAt
                    );
                }
                for (const candidate of candidates) {
                    await this.mutations.writeMessageVersion(tx, candidate.bundle.message, nowMs);
                }
                return 'committed';
            }, computeALOutboundGroupExecutionExpiry(candidates));
        }
        catch (error) {
            if (error instanceof PersistenceWriteExpiredError) {
                return 'expired';
            }
            if (error instanceof ALAdmissionBackendConflictError) {
                this.commitConflicts.record('bundle', resolveALOutboundCommitFence(error));
                return 'conflict';
            }
            throw error;
        }
    }

    private hasExpiredWork(candidates: readonly ALOutboundCommitCandidate<TPrepared>[]): boolean {
        const eligibilityAtMs = this.nowMs();
        return candidates.some(({ bundle, effects }) =>
            (bundle.canonicalEntry !== undefined &&
                bundle.canonicalEntry.audit.expiryTs.epochMilliseconds <= eligibilityAtMs) ||
            effects.some((effect) => effect.entry.audit.expiryTs.epochMilliseconds <= eligibilityAtMs)
        );
    }

    /**
     * Every fence the commit owes, re-read inside the write and all at once: the one sender version of
     * the group when the group fences it, then the fences of each bundle. That version decides first and
     * the bundles in order after it, so the read order never changes which fence leaves the write.
     */
    private async assertCurrentCommitFence(
        tx: ALAdmissionWorkWriteContext,
        candidates: readonly ALOutboundCommitCandidate<TPrepared>[]
    ): Promise<void> {
        const { senderId, expectedVersion, fencesSender } = candidates[0]!.bundle;
        const [current, bundleFences] = await Promise.all([
            fencesSender ? this.reads.readClientRecord(tx, senderId) : undefined,
            Promise.all(candidates.map((candidate) => this.readBundleFenceError(tx, candidate)))
        ]);
        if (fencesSender && current?.version !== expectedVersion) {
            throw new ALOutboundFenceConflictError('sender-version', 'Outbound sender version changed');
        }
        const failed = bundleFences.find((error) => error !== undefined);
        if (failed !== undefined) {
            throw failed;
        }
    }

    /** One bundle's message version, pending row, observed effect and ended send rows, guarded rows and identity. */
    private async readBundleFenceError(
        tx: ALAdmissionWorkWriteContext,
        candidate: ALOutboundCommitCandidate<TPrepared>
    ): Promise<Error | undefined> {
        const { bundle, effects, mutations } = candidate;
        const [messageVersion, pending, effectIssues, endedSendIssues, guardConflict, identityConflict] = await Promise
            .all([
                this.reads.readMessageVersion(tx, bundle.message),
                bundle.pendingAdmission ? tx.readWork(bundle.pendingAdmission.key) : undefined,
                this.effectStore.readObservedWorkIssues(tx, effects),
                this.effectStore.readEndedSendIssues(tx, bundle.endedSends),
                this.mutations.readGuardConflict(tx, mutations),
                this.mutations.readMessageIdentityConflict(tx, bundle.mutations)
            ]);
        if (messageVersion?.version !== bundle.message.expectedVersion) {
            return new ALOutboundFenceConflictError('message-version', 'Outbound message version changed');
        }
        if (bundle.pendingAdmission && (!pending || !hasSameResourceEntryValue(pending, bundle.pendingAdmission))) {
            return new ALOutboundFenceConflictError('pending-admission', 'Outbound pending admission changed');
        }
        const issues = [...effectIssues, ...endedSendIssues];
        if (issues.length > 0) {
            return new ALOutboundFenceConflictError('observed-work', issues.map((issue) => issue.message).join('; '));
        }
        const fenced = guardConflict ?? identityConflict;
        if (fenced === undefined) {
            return undefined;
        }
        return fenced.kind === 'conflict'
            ? new ALOutboundFenceConflictError('guarded-row', fenced.message)
            : new ALAdmissionCorruptionError(fenced.key, new TypeError(fenced.message));
    }

    async retainPendingAdmission(
        input: RetainALOutboundPendingAdmissionInput<TPrepared>
    ): Promise<'pending' | 'conflict' | 'expired'> {
        return await retainALOutboundPendingAdmission({
            backend: this.backend,
            namespace: this.namespace,
            nowMs: this.nowMs,
            decodePrepared: this.decodePrepared
        }, input);
    }
}

function hasSharedALOutboundGroupWrite<TPrepared>(
    candidates: readonly ALOutboundCommitCandidate<TPrepared>[]
): boolean {
    const written = new Set<string>();
    for (const candidate of candidates) {
        const keys = new Set([
            `message:${JSON.stringify([candidate.bundle.message.originPeerId, candidate.bundle.message.msgId])}`,
            ...candidate.mutations.map((write) => write.key),
            ...candidate.effects.map((effect) => toKeyAsString(effect.entry.key)),
            ...candidate.canonicalWrites.map((write) => toKeyAsString(write.entry.key))
        ]);
        if ([...keys].some((key) => written.has(key))) {
            return true;
        }
        keys.forEach((key) => written.add(key));
    }
    return false;
}

/** The earliest deadline the work of any bundle carries; `null` when none of them carries one. */
function computeALOutboundGroupExecutionExpiry<TPrepared>(
    candidates: readonly ALOutboundCommitCandidate<TPrepared>[]
): number | null {
    const deadlines = candidates.flatMap((candidate) =>
        candidate.executionExpiresAtMs === null ? [] : [candidate.executionExpiresAtMs]
    );
    return deadlines.length > 0 ? Math.min(...deadlines) : null;
}
