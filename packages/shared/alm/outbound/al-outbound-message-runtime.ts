import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { decodeALControlMessage, type ALNackPayload, type ALReceiptPayload } from '../../al-contracts/al-control.ts';
import {
    type ALAckAlgo,
    type ALReceiptMode,
    type ALRepairAlgo,
    type ALStoreDurability,
    type ALSupersedenceAlgo
} from '../../al-contracts/al-policy.ts';
import type { ALSeqRange } from '../../al-contracts/al-runtime.ts';
import type { ALPublicationStageLimit } from '../../al-contracts/publication/al-publication-stage-limits.ts';
import { isALDirectLiveValue } from '../../al-contracts/publication/is-al-direct-live-value.ts';
import type { ALReceiptProofKeys, ALReceiptProofRefusal } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../al-contracts/trace/to-al-message-trace.ts';
import type { StateScope } from '../../api/state-types.ts';
import type { QueueBoxResourceEntryRepository } from '../../queuebox/queue-box-types.ts';
import type { ResourceInboxResilience } from '../../queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { Key, ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import type { Either } from '../../resilience/Either.ts';
import type { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import type { QRtcDataChannel } from '../../webrtc/qrtc-data-channel.ts';
import type { ALCheckpointPort } from '../checkpoint/al-checkpoint.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryHopAcceptance,
    ALDeliverySettlement,
    ALDeliverySettlementSink
} from '../delivery/al-delivery-lifecycle.ts';
import type { ALStorageResetListeners } from '../open-indexed-db-admission-database.ts';
import type { ALStorageHealth } from '../storage/al-storage-health.ts';
import type { ALStorageReadiness } from '../storage/al-storage-readiness.ts';
import type { ALStorageRecoveryReporter } from '../storage/al-storage-recovery-reporter.ts';
import type { ALVolatileSessionBudget, ALVolatileSessionLimit } from '../volatile-budget/al-volatile-session-budget.ts';
import type { ALDurableWorkOwnership } from '../work/al-durable-work-ownership.ts';
import type { ALWorkObservationDeferral } from '../work/al-work-loop.ts';
import type { ALWorkReadinessProbeCause } from '../work/al-work-readiness-memory.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundPlanner,
    ALOutboundPlanningAuthority,
    ALOutboundPreparedMessageDecoder
} from './admission/al-outbound-admission-store.ts';
import type { ALOutboundCapturedPolicy } from './admission/al-outbound-admission-validation.ts';
import type { ALAccountViewAuthority } from './admission/al-outbound-scope-authority.ts';
import type { ALSessionInvalidationAuthority } from './admission/al-session-invalidation-authority.ts';
import { admitALOutboundOrderedTrackRate } from './admission/sequencing/admit-al-outbound-ordered-track-rate.ts';
import type { ALOrderedTrackRate, ALOrderedTrackRateLimit } from './admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundDispatchAdmission } from './al-outbound-dispatch-admission.ts';
import { controlTargetMsgId, type ALOutboundControlSource } from './compute-al-outbound-control-admission.ts';
import type { ALOutboundComputedDto } from './compute-al-outbound-dispatch.ts';
import type { ALOutboundCongestionDiagnostic } from './congestion/al-outbound-congestion-diagnostic.ts';
import type { ALOutboundCongestionDrop } from './congestion/to-al-outbound-congestion-drop.ts';
import type { ALOutboundLateChildLeftOutDiagnostic } from './congestion/write-al-outbound-late-child-left-out-diagnostics.ts';
import type {
    ALOutboundControlAdmissionResult,
    ALOutboundRecipientAuthentication
} from './control/read-al-outbound-recipient-proof.ts';
import type { ALOutboundReceiptConfirmationDiagnostic } from './control/to-al-outbound-receipt-confirmation-diagnostic.ts';
import { ALOutboundResumedFallbackWatch } from './fallback-carrier/al-outbound-resumed-fallback-watch.ts';
import type { ALOutboundResumedSendDiagnostic } from './fallback-carrier/al-outbound-resumed-send-diagnostics.ts';
import { toALOutboundFallbackCarrierPlanner } from './fallback-carrier/to-al-outbound-fallback-carrier-planner.ts';
import { admitALOutboundVolatileBudget } from './lane/admit-al-outbound-volatile-budget.ts';
import type { ALOutboundDequeuedAdmission } from './lane/al-outbound-dequeued-admission.ts';
import type { ALOutboundMessageDeadlineKind } from './lane/al-outbound-held-send-deadlines.ts';
import type { ALOutboundReceiptWorkEvidence } from './lane/al-outbound-receipt-observation.ts';
import {
    ALOutboundSendControls,
    type ALOutboundCancelOutcome,
    type ALOutboundEndedReason
} from './lane/al-outbound-send-controls.ts';
import type { ALOutboundStoreLane } from './lane/al-outbound-store-lane.ts';
import type { ALOrderingBatchSequences } from './lane/compute-al-outbound-group-sent-positions.ts';
import { createALOutboundStoreLanes } from './lane/create-al-outbound-store-lanes.ts';
import type { ALOutboundEffectDrainDiagnostic } from './lane/to-al-outbound-work-diagnostic.ts';
import { ALOutboundLiveValues } from './live-value/al-outbound-live-values.ts';
import { ALOutboundPageMessageEnds } from './message-end/al-outbound-page-message-ends.ts';

export type { ALOutboundControlAdmission } from './control/al-outbound-control-admission.ts';
export type { ALOutboundControlAdmissionResult } from './control/read-al-outbound-recipient-proof.ts';
export type { ALOutboundCancelOutcome, ALOutboundHandOverOutcome } from './lane/al-outbound-send-controls.ts';

export type ALOutboundDispatchPhase = 'immediate' | 'dequeue';

/** Carrier-owned first-dequeue authority; a later stored admission always wins over this read. */
export interface ALOutboundDequeueAuthority {
    readonly sessionInvalidation?: ALSessionInvalidationAuthority;
    readonly accountView?: ALAccountViewAuthority;
    readonly admittedAudience: readonly string[] | undefined;
    /** Whether a re-check judged `admittedAudience` at this attempt; false: the reader passed the captured audience through. */
    readonly audienceJudged: boolean;
    readonly recipientScope: StateScope | undefined;
    readonly principalTargetId?: string;
    readonly admittedConnections?: ALOutboundCapturedPolicy['admittedConnections'];
}

/**
 * Runs once per dequeue attempt before dispatch admission; failures return to the existing work owner. `expired`: the
 * row's sent admission expired with its message before the read, so nothing remains to send.
 */
export type ALOutboundDequeueAuthorityReader = (
    message: ALMessage,
    entry: ResourceEntry
) => Promise<ALOutboundDequeueAuthority | 'expired' | undefined>;

/** The delay a carrier names on a `not-ready` submission, on both carriers: a full channel or socket may drain within it. */
export const AL_SUBMISSION_NOT_READY_RETRY_MS = 50;

export interface ALOutboundSettledSendResult {
    readonly status: 'sent' | 'no-targets' | 'not-ready' | 'failed' | 'cancelled' | 'expired' | 'superseded';
    /** Whether the carrier handed the bytes to its transport; a refusal before that never did. */
    readonly submissionAttempted: boolean;
    readonly reason?: string;
    readonly retryAfterMs?: number;
}

export type ALOutboundPreparedSendResult =
    | ALOutboundSettledSendResult
    | Readonly<{
        status: 'queued';
        /** The transport retains this attempt until exactly one local terminal outcome. */
        settled: Promise<ALOutboundSettledSendResult>;
    }>;

export interface ALOutboundAckTrackingPlan {
    readonly enabled: boolean;
    readonly timeoutMs: number;
    readonly maxAttempts: number;
    readonly expectedPeerIds: readonly string[];
    /** How a re-plan updates a retained receipt's expected set; absent merges. */
    readonly expectedPeerIdsUpdate?: 'merge' | 'replace';
    /**
     * The next hops this dispatch sends through: the local hop view a `receiver` receipt states beside its
     * recipients. Under `hop` and `subtree` they are the expected peers; a WS origin names its server, once
     * it knows the server's peer id, and otherwise no hop.
     */
    readonly nextHopPeerIds: readonly string[];
    /** The send's resolved ack algorithm: what the receipt it tracks counts. */
    readonly mode: ALReceiptMode;
}

/** The send's own receipt timeout and retries, spent on its own hop until the server first answers for it. */
export interface ALOutboundFirstHopTrackingPlan {
    readonly timeoutMs: number;
    readonly maxAttempts: number;
}

export interface ALOutboundRepairTrackingPlan {
    readonly enabled: boolean;
    readonly algo: ALRepairAlgo;
    readonly maxAttempts: number;
}

export interface ALOutboundRetryTrackingPlan {
    readonly enabled: boolean;
    readonly maxAttempts: number;
    readonly retryDelayMs?: number;
}

export interface ALOutboundSupersedenceTrackingPlan {
    readonly enabled: boolean;
    readonly algo: ALSupersedenceAlgo;
    readonly key?: string;
    readonly replacesMsgId?: string;
}

export type ALOutboundRepairTrigger = 'ack-timeout' | 'nack' | 'repair';

export interface ALOutboundRepairRequest {
    readonly referenceKey?: Key;
    readonly admittedAudience?: readonly string[];
    /** The captured generation of each admitted session, carried beside the audience on a granted topic's row. */
    readonly admittedConnectionGenerationIds?: Readonly<Record<string, string>>;
    /** The connection the producer admitted each named session on: an older socket of that session is sent nothing. */
    readonly admittedConnections?: ALOutboundCapturedPolicy['admittedConnections'];
    readonly recipientScope?: StateScope;
    readonly principalTargetId?: string;
    readonly sessionInvalidation?: ALSessionInvalidationAuthority;
    readonly accountView?: ALAccountViewAuthority;
    readonly trigger: ALOutboundRepairTrigger;
    readonly repair: ALOutboundRepairTrackingPlan;
    readonly requestedByPeerId?: string;
    /** The recipient a relay asked the repair for, admitted in its place; absent, the requester is the recipient. */
    readonly logicalRecipientPeerId?: string;
    readonly failedPeerIds: readonly string[];
    /** Peers a terminal NACK refused for good: a retry or repair sends them nothing and routes nothing through them. */
    readonly refusedPeerIds: readonly string[];
    /** The peers the receipt counts confirmed; empty for a retry no receipt timed out. */
    readonly confirmedPeerIds: readonly string[];
    /** The next hops whose subtree the receipt saw complete; empty for a retry no receipt timed out. */
    readonly completedHopPeerIds: readonly string[];
    readonly orderingTrackKey?: string;
    readonly missingRanges: readonly ALSeqRange[];
}

/**
 * Why a planner dropped the message. `rtc-room-snapshot-admission.ts` sets its two shared values from
 * `ALMessageDropReasonCode`; `'planner-drop'` covers a drop that fits no other code. `'unreachable-list'` is the RTC
 * origin's alone: the `unauthorized` refusal of a receipted list that names nobody in its room (D1433), which a held
 * send's dequeue also settles.
 */
export type ALOutboundDropReasonCode =
    | 'unauthorized'
    | 'unreachable-list'
    | 'unsupported'
    | 'capacity'
    | 'congested'
    | 'no-leader'
    | 'no-publish-grant'
    | 'not-yet-in-sync'
    | 'no-route'
    | 'superseded'
    | 'expired'
    | 'duplicate'
    | 'planner-drop';

export interface ALOutboundDispatchPlan<TPrepared> {
    readonly msg: ALMessage;
    readonly dropReason?: string;
    /** Required so every planner states its drop code; `undefined` means the plan is not dropping the message. */
    readonly dropReasonCode: ALOutboundDropReasonCode | undefined;
    /**
     * The session volatile bound or the ordered track's rate a `capacity` drop passed; absent on a congestion drop the
     * planner made.
     */
    readonly capacityLimit?: ALVolatileSessionLimit | ALOrderedTrackRateLimit;
    /** The congestion decision behind a `capacity` or `congested` drop the planner made; absent on every other plan. */
    readonly congestionDrop?: ALOutboundCongestionDrop;
    /** The store lane the admission runs in: the message's durability, or `volatile` for a dropping plan. */
    readonly lane: ALStoreDurability;
    readonly preparedMessages: readonly TPrepared[];
    /**
     * The hops an origin's own room send planned its copies to and the owned children it could not reach, which the
     * admission returns (`ALOutboundEnqueueResult.hopAcceptance`). Stated only by the RTC planner; absent from every
     * other plan.
     */
    readonly hopAcceptance?: ALDeliveryHopAcceptance;
    readonly ackTracking?: ALOutboundAckTrackingPlan;
    /**
     * Independent current-hop observations for planners whose default receipt policy may change on replay.
     * Absent means the planner supplies only ackTracking; no extra topology observation is available.
     */
    readonly receiptNextHopPeerIds?: readonly string[];
    /**
     * The composition's own hop answers for the receipt before anyone else does: the send is written again on that hop
     * until its first receipt arrives. Stated only by the WS client's planner; absent, the send waits on no first hop.
     */
    readonly firstHopTracking?: ALOutboundFirstHopTrackingPlan;
    readonly retryTracking?: ALOutboundRetryTrackingPlan;
    readonly repairTracking?: ALOutboundRepairTrackingPlan;
    readonly supersedenceTracking?: ALOutboundSupersedenceTrackingPlan;
    /**
     * The sender's own outbound owns the message's track: a first admission of a message that names an ordering key
     * without a sequence takes the next one, and one that states a sequence must lie above the head and moves it there.
     * The WS server plans it for a message it publishes itself without a sequence; a browser carrier for its own room
     * send that names a key (`toALOutboundMintingPlan`). Absent, a keyed message without a sequence stays unsequenced.
     */
    readonly mintsSequence?: true;
    /**
     * A browser carrier's first admission of its own send that names an ordering key (`toALOutboundMintingPlan`): its
     * outbound charges the send to the track's rate before it commits (`admitALOutboundOrderedTrackRate`). Read only
     * there; absent, nothing is charged.
     */
    readonly chargesOrderedTrackRate?: true;
    /** The carrier an `rtc-with-ws-fallback` RTC leg hands over to after admission (D56), kept for a reload (P4). */
    readonly fallbackCarrier?: 'ws';
    /**
     * The recipients whose sent positions this admission records on the message's track: a first admission reads
     * each one's prior sequence, stamps the copy's `ordering.priorSeqByRecipient` and moves each to the copy's
     * sequence in its commit. Stated only by a planner that finalizes the audience; absent, nothing is recorded.
     */
    readonly recordsSentPositions?: readonly string[];
    /**
     * The recipients each prepared copy serves, one entry per entry of `preparedMessages`: its first hop and every
     * recipient that hop relays to. Stated by the RTC planner, whose copies each go to one first hop; absent, each copy
     * serves every recipient the message's row records, as a WS copy to the server does.
     */
    readonly servedRecipientPeerIds?: readonly (readonly string[])[];
    /**
     * The audience a server admitted the message to, carried beside the message rather than on the wire,
     * where a large room would exceed the collection limit. The owner keeps it with the captured policy and
     * hands it to its planners on every later plan. Absent when nothing admitted the message to an audience.
     */
    readonly admittedAudience?: readonly string[];
    /** On a granted topic's row, the connection generation each admitted session's subscription asserted at route. */
    readonly admittedConnectionGenerationIds?: Readonly<Record<string, string>>;
    readonly admittedConnections?: ALOutboundCapturedPolicy['admittedConnections'];
    /** The registered key of each keyed counted recipient of the origin's own logically receipted RTC send; absent: none is known yet. */
    readonly receiptProofKeys?: ALReceiptProofKeys;
    readonly recipientScope?: StateScope;
    readonly principalTargetId?: string;
    readonly sessionInvalidation?: ALSessionInvalidationAuthority;
    readonly accountView?: ALAccountViewAuthority;
}

export interface ALOutboundRuntimeStores<TPrepared> {
    readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
    readonly workQueue: QueueBoxResourceEntryRepository;
    /**
     * Told when the pair's database is deleted and recreated; absent when no reset of the pair is
     * relayed here (a memory or PostgreSQL pair, or a backend its caller opened).
     */
    readonly storageResets?: ALStorageResetListeners;
    /** Records the storage failures and the commits of the lanes over this pair; absent where no storage failure reaches. */
    readonly storageHealth?: ALStorageHealth;
    /** Reports the pair's recovery after its first work batch; absent for a pair that recovers nothing (memory, PostgreSQL). */
    readonly storageRecovery?: ALStorageRecoveryReporter;
}

/** The memory pair of a carrier runtime: nothing in it survives the document, and its lane sweeps it. */
export interface ALVolatileOutboundRuntimeStores<TPrepared> extends ALOutboundRuntimeStores<TPrepared> {
    evictExpired(): void;
    readonly budget: ALVolatileSessionBudget | undefined;
}

/** The memory pair a checkpointed admission goes to: its lane sweeps it, and its checkpoint saves it. */
export interface ALCheckpointOutboundRuntimeStores<TPrepared> extends ALOutboundRuntimeStores<TPrepared> {
    evictExpired(): void;
    readonly checkpoint: ALCheckpointPort;
}

/**
 * The congestion decisions of one session, counted from its `congestion` diagnostics by action, beside the
 * messages its RTC hand-off protections refused and the most bytes an RTC channel of it held queued at a submission.
 */
export interface ALCongestionCounters {
    readonly dropped: number;
    readonly deferred: number;
    readonly handedOver: number;
    readonly rateLimited: number;
    readonly circuitOpen: number;
    readonly queuedBytesHighWater: number;
}

/** The call path that asked for a commit, so its wait and its hold are charged to the work behind it. */
export type ALOutboundCommitOrigin = 'send' | 'drain' | 'repair';

/** What the write transaction returned, or that the admission settled before opening one. */
export type ALOutboundCommitBundleOutcome = 'committed' | 'conflict' | 'expired' | 'not-attempted';

/**
 * The QR terminal fact for one exact ACK/hop; sent establishes local submission, not recipient delivery. The trace
 * and correlation are the ACK's own, which names the trace of the message it acknowledges.
 */
export interface ALOutboundRtcAckSubmission extends ALMessageTrace {
    readonly kind: 'rtc-ack-submission';
    readonly controlMsgId: string;
    readonly controlSenderId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly carrier: 'rtc';
    readonly status: QRtcDataChannel.SendSettlement['status'];
    readonly submissionAttempted: boolean;
    /** Terminal observer time, after QR's settlement microtask; not the instant native send ran. */
    readonly observedAtEpochMs: number;
}

/** One hand-off of the session's messages that the RTC carrier's rate limiter or open circuit breaker refused. */
export interface ALOutboundRtcHandoffRefusal {
    readonly kind: 'rtc-handoff-refusal';
    readonly reason: 'rate-limited' | 'circuit-open';
    readonly messageCount: number;
}

/** A copy a relay forwarded, or retried, that the outbound runtime did not enqueue and does not already hold. */
export interface ALOutboundRelayForwardDiagnostic extends ALMessageTrace {
    readonly kind: 'relay-forward-not-enqueued';
    /** The forwarded copy's own id. */
    readonly msgId: string;
    readonly typeId: string;
    /** The enqueue verdict's kind; a forward that was enqueued or is already held states no event. */
    readonly outcome: Exclude<ALDeliveryAdmissionVerdict['kind'], 'admitted' | 'duplicate' | 'pending'>;
    /** The verdict's reason code, or `none` for a verdict that names none. */
    readonly reason: string;
    /** The limit a capacity refusal passed; present exactly when the verdict names one. */
    readonly limit?: ALVolatileSessionLimit | ALPublicationStageLimit | ALOrderedTrackRateLimit;
}

/**
 * A send its browser lane released held (`not-ready`) reached the message deadline before the lane claimed it again, so
 * the lane stated it `expired` from memory: the row itself is never claimed once expired. Only a lane whose rows no
 * other process claims states it; the WS server's lane never does.
 */
export interface ALOutboundHeldSendExpiredDiagnostic extends ALMessageTrace {
    readonly kind: 'held-send-expired';
    readonly lane: ALStoreDurability;
    readonly msgId: string;
    /** The work the lane held: a prepared copy, a retained admission or a dequeued row. */
    readonly effectKind: ALOutboundMessageDeadlineKind;
    readonly deadlineAtMs: number;
}

/** A new high of the bytes an RTC data channel of the session held queued when a submission read it. */
export interface ALOutboundRtcQueuedBytesHighWater {
    readonly kind: 'rtc-queued-bytes-high-water';
    readonly queuedBytes: number;
}

/** What the publication stage settled for one value; a value an opportunity selected is its carrier's to settle. */
export type ALPublicationStagingOutcome = 'staged' | 'superseded' | 'expired' | 'refused' | 'cancelled';

export type ALOutboundRuntimeDiagnosticsEvent =
    | ALOutboundReceiptConfirmationDiagnostic
    | ALOutboundRtcAckSubmission
    | ALOutboundRtcHandoffRefusal
    | ALOutboundRtcQueuedBytesHighWater
    | (
        & Readonly<{
            kind: 'commit-phases';
            /** The store pair this commit read and wrote; only the IndexedDB lane's timings describe the runner. */
            lane: ALStoreDurability;
            senderId: string;
            /** The message this commit admitted, so one message can be followed across the phases. */
            msgId: string;
            /** The message's payload type: which lane the commit belongs to (app traffic, control). */
            typeId: string;
            origin: ALOutboundCommitOrigin;
            readDurationMs: number;
            /** Admission-store round trips observed while this commit's read chain ran. */
            readOperationCount: number;
            commitDurationMs: number;
            commitOutcome: ALOutboundCommitBundleOutcome;
            /**
             * The write transactions this commit opened: one per attempt, and one more when every attempt lost a
             * fence it took and it retained its request. Above one, another commit won a fence this commit took, its
             * message's or its sender's.
             */
            commitAttemptCount: number;
        }>
        & ALMessageTrace
    )
    | (
        & Readonly<{
            kind: 'control-admission';
            /** The control message's own id: the join key to the inbound `admission-outcome` that routed it. */
            msgId: string;
            typeId: string;
            /** The outbound message this control answers. */
            targetMsgId: string;
            outcome: ALOutboundControlAdmissionResult['kind'];
            /** The reasons of a `rejected` or `duplicate` outcome, or `none` for every other outcome. */
            reason: string;
            /**
             * The receipt's phase, present exactly when the control is a WS server receipt: no other control has one,
             * so absence means "not a receipt" rather than a missing phase.
             */
            phase?: ALReceiptPayload['phase'];
            /** The NACK's own reason, present exactly when the control is a NACK. */
            nackReason?: ALNackPayload['reason'];
            /** The track a NACK asks about, present exactly when the NACK names one (a gap's). */
            nackOrderingKey?: string;
            /** Which request for its sequences a gap NACK is, present exactly when the NACK carries one (a gap's). */
            nackGapRequestNumber?: number;
            /** The recipient the NACK speaks for; this and the next are present exactly when the control is a NACK. */
            nackLogicalRecipientPeerId?: string;
            /** The peer that sent the NACK: its recipient, or the relay that forwarded it. */
            nackFromPeerId?: string;
            /** The number of the gap NACK a repair travels with, present exactly when the repair carries one. */
            repairGapRequestNumber?: number;
            /** The peer that asked for the repair, present exactly when the control is a repair: it names no recipient. */
            repairFromPeerId?: string;
            /** Why the control's proof was refused; this and the next two are present exactly when one was. */
            proofRefusal?: ALReceiptProofRefusal['kind'];
            /** The recipient the refused control spoke for. */
            claimedRecipientPeerId?: string;
            /** The peer the refused control arrived from. */
            channelPeerId?: string;
            /**
             * How the admission ran: on the control's arrival, or as a replay of the work row a control that parked
             * left, claimed by `expedite()` into the running batch or by a batch's own selection.
             */
            admission: 'direct' | 'expedited' | 'replay';
            /** Which run of its claim the replay is, from 1; present exactly when the admission is not direct. */
            run?: number;
            /** What the admission cost: from its start, after any turn it waited for, to its verdict. */
            durationMs: number;
            /**
             * How long a direct admission waited from the control's arrival at its lane for the running batch's turn;
             * present exactly when the admission is direct. A replay ran in a claim, not a turn.
             */
            turnWaitMs?: number;
            /**
             * The lowest sequence a NACK asks for; this and the next are present exactly when the NACK names missing
             * sequences (a gap's). It may ask for several ranges, and every sequence it asks for lies between the two.
             */
            nackMissingFromSeq?: number;
            /** The highest sequence the NACK asks for. */
            nackMissingThroughSeq?: number;
        }>
        /** The control's own trace and correlation; a receipt and an ACK carry the trace of the message they answer. */
        & ALMessageTrace
    )
    | ALOutboundRelayForwardDiagnostic
    | ALOutboundLateChildLeftOutDiagnostic
    | ALOutboundHeldSendExpiredDiagnostic
    | ALOutboundResumedSendDiagnostic
    | ALOutboundEffectDrainDiagnostic
    | Readonly<{
        /** A drain whose selection is reserved, before its first claim runs; its `effect-drain` states the same `startedAtMs`. */
        kind: 'effect-drain-started';
        lane: ALStoreDurability;
        workerId: string;
        /** When the batch's run loop started, after its selection and reservation. */
        startedAtMs: number;
        /** The claims its selection reserved. */
        claimedCount: number;
    }>
    | Readonly<{
        kind: 'readiness-probe';
        lane: ALStoreDurability;
        workerId: string;
        /** Which invalidation emptied this owner's readiness memory, or that it had none yet. */
        cause: ALWorkReadinessProbeCause;
        /** The answer storage gave: when work is next due, or `none` for no work at all. */
        readyAtMs: number | 'none';
        /** What that storage read cost: the page read the batch behind a "due now" answer then reuses. */
        durationMs: number;
    }>
    | Readonly<{
        kind: 'publication-opportunity';
        /** The live channel the opportunity ran for: `topicId/typeId`. */
        laneKey: string;
        atMs: number;
        selected: number;
        /** The values still staged after it, waiting for the lane's next opportunity. */
        deferred: number;
        expired: number;
        /** The envelope bytes of the selected values. */
        bytes: number;
    }>
    | Readonly<{
        kind: 'publication-staging';
        laneKey: string;
        msgId: string;
        traceId: string;
        atMs: number;
        outcome: ALPublicationStagingOutcome;
        /** The stage limit a capacity refusal passed; absent on every other outcome, an oversized refusal included. */
        limit?: ALPublicationStageLimit;
    }>
    | (
        & Readonly<{
            kind: 'track-index-end';
            msgId: string;
            trackKey: string;
            seq: number;
            /** What the end of an unrecorded terminal row's index answered other than `deleted`; `failed` is a thrown end. */
            outcome: 'absent' | 'other-message' | 'conflict' | 'failed';
        }>
        & ALMessageTrace
    )
    | Readonly<{
        /**
         * A cancel's or hand-over's end of one message is stored in the durable lane, the lane the runtime composes as
         * durable (IndexedDB in the browser; a runtime composed without stores gets a memory-backed one, which states
         * it too); a memory pair's end does not outlive the page and states nothing. `committed`: its own commit
         * landed, the stored row marked ended, the retained admission completed, or a hand-over's delete of an
         * already-ended row's receipt. `retained`: the `end-message` row it retained is pending, due before every
         * other row, so any batch ends the message before it claims a copy. An end that found nothing to end, or only
         * an earlier settled `end-message` row, states nothing: every carrier's owner ends a cancelled message, held or
         * not.
         */
        kind: 'message-end-stored';
        msgId: string;
        endedReason: ALOutboundEndedReason;
        landing: ALOutboundStoredEndLanding;
    }>
    | ALOutboundCongestionDiagnostic;

/** How a stored message end landed: its own commit, or its retained `end-message` row. */
export type ALOutboundStoredEndLanding = 'committed' | 'retained';

export type ALOutboundRuntimeDiagnosticsSink = (
    event: ALOutboundRuntimeDiagnosticsEvent
) => void;

/**
 * One delivery fact as the owner that observed it states it, before the runtime stamps it. An RTC leg's hop
 * acceptance is not one: the dispatch states it from the admission result.
 */
export type ALOutboundSettlementFact = ALOutboundUnstampedSettlement<
    Exclude<ALDeliverySettlement, { kind: 'hop-acceptance'; }>
>;

/**
 * The already-guarded sink an outbound owner states one delivery fact to. The runtime owns the only
 * guard, so a sink that throws never reaches the work that stated the fact.
 */
export type ALOutboundSettlementEmitter = (fact: ALOutboundSettlementFact) => void;

export interface ALOutboundEnqueueResult {
    readonly verdict: ALDeliveryAdmissionVerdict;
    readonly message: ALMessage;
    readonly entry?: ResourceEntry;
    readonly entries: readonly ResourceEntry[];
    readonly reason?: string;
    /** The receipt this carrier tracks for what it admitted; `none` for a verdict that admitted nothing (R-S3a-4). */
    readonly trackedReceiptAlgo: ALAckAlgo;
    /** What the admitted or dropped plan's fan-out decided per hop; absent where the planner states none. */
    readonly hopAcceptance?: ALDeliveryHopAcceptance;
}

/** Every settlement variant without the three fields the runtime stamps for its owners. */
type ALOutboundUnstampedSettlement<TSettlement> = TSettlement extends ALDeliverySettlement ?
    Omit<TSettlement, 'carrier' | 'atMs' | 'lane'> :
    never;

/** The lane one admission goes to and the planner its admission reads the plan through. */
interface ALOutboundPlannedAdmission<TPrepared> {
    readonly lane: ALOutboundStoreLane<TPrepared>;
    readonly planner: ALOutboundPlanner<TPrepared>;
}

export namespace ALOutboundMessageRuntime {
    /** An admitted message sent again with this plan, as one repair attempt of its own identity. */
    export interface Retransmission<TPrepared> {
        readonly msg: ALMessage;
        readonly plan: ALOutboundDispatchPlan<TPrepared>;
        readonly attemptIdentity: string;
    }

    /**
     * How an owner relays others' copies: a row another sender owns is its forward record (its end and its children's
     * answers are the relay's, addressed to `peerId`), and `planRetry` is its forward retry narrowed to child hops.
     */
    export interface RelayForward<TPrepared> {
        readonly peerId: string;
        planRetry(msg: ALMessage, toPeerIds: readonly string[]): Promise<ALOutboundDispatchPlan<TPrepared> | undefined>;
    }

    export type PendingAdmissionAuthority =
        | Readonly<{ status: 'authorized'; }>
        | Readonly<{ status: 'rejected'; reason: string; }>
        | Readonly<{ status: 'not-ready'; reason: string; retryAfterMs: number; }>;
    /**
     * A dequeued row's authority, which may also admit it only after its predecessor its batch claimed, or hold it
     * until one fact changes: `readReleased` re-reads that fact alone, so a held claim's re-check costs one read.
     */
    export type DequeuedAdmissionAuthority =
        | PendingAdmissionAuthority
        | Readonly<{ status: 'follows-batch-predecessor'; seqs: readonly number[]; }>
        | Readonly<{ status: 'held'; reason: string; readReleased: () => Promise<boolean>; }>;
    export interface SendLifecycle {
        readonly deferReceiptObservation?: ALWorkObservationDeferral;
        readonly canonicalMessage: ALMessage;
        /** The positions the message's recording read, from which each copy's entry is derived; `null`: none. */
        readonly sentPositions: Readonly<Record<string, number>> | null;
        /** Aborted by `cancel(msgId, traceId)`, by disposal, and by its claim's loss (`isALWorkClaimLost`). */
        readonly signal: AbortSignal;
        readonly expiresAtMs: number | undefined;
        /** When the copy's work row was created. */
        readonly plannedAtMs: number;
        /** The claim's lease end as the carrier submits: as last renewed while held, never before its first. */
        getLeaseUntilMs(): number;
    }

    export interface Clock {
        nowMs(): number;
    }

    export interface Resources<TPrepared> {
        /** The durable pair, and the only one of a runtime without `volatileStores`. */
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        readonly workQueue: QueueBoxResourceEntryRepository;
        /** The durable pair's resets; `undefined` for a pair no reset reaches (memory, PostgreSQL). */
        readonly storageResets: ALStorageResetListeners | undefined;
        /** The health of the durable pair; `undefined` for a pair no storage failure reaches (memory, PostgreSQL). */
        readonly storageHealth: ALStorageHealth | undefined;
        /** The durable pair's recovery; `undefined` for a pair that recovers nothing (memory, PostgreSQL). */
        readonly storageRecovery: ALStorageRecoveryReporter | undefined;
        /** The memory pair a volatile admission goes to; `undefined` keeps one backend for every admission. */
        readonly volatileStores: ALVolatileOutboundRuntimeStores<TPrepared> | undefined;
        /** The memory pair a checkpointed admission goes to; `undefined` sends it to the volatile pair. */
        readonly checkpointStores: ALCheckpointOutboundRuntimeStores<TPrepared> | undefined;
        /** The browser session's per-track rate its carriers share; `undefined` charges nothing (WS server, relays). */
        readonly orderedTrackRate: ALOrderedTrackRate | undefined;
        readonly effectWorkerId: string;
        readonly clock: Clock;
        /** Queue scheduling, measurements and mandatory releases remain available during retirement. */
        readonly workClock: Clock;
        readonly random: () => number;
        readonly queueEngine: InboxOutboxEngine;
        readonly ownsQueueEngine: boolean;
        /** Which runtime of the session drains the durable pair; only the durable lane's work follows it. */
        readonly durableWorkOwnership: ALDurableWorkOwnership;
        /**
         * Whether another process claims the durable pair's rows too (the WS server's instances over one PostgreSQL
         * store): its lane cannot know what became of a row it released, so it states no held send's lapse.
         */
        readonly sharesDurableWork: boolean;
        /**
         * Set for a browser RTC runtime: until `watchResumedFallbacks` has run (P4), its durable lane claims nothing,
         * and its checkpoint lane starts no batch while the page owns the durable work.
         */
        readonly holdsResumedFallbacks: boolean;
    }

    /** What a committed dequeue hands its after-admission beside the row. */
    export interface DequeuedAdmission {
        /** The captured policy the row's own commit wrote with its sent admission. */
        readonly committedPolicy: ALOutboundCapturedPolicy;
        /** The authority this attempt's dequeue read planned from, when the plan applied it; absent otherwise. */
        readonly dequeueAuthority: ALOutboundDequeueAuthority | undefined;
    }

    export interface DequeueSource {
        /** Foreign queue types whose rows this owner admits and dispatches. */
        readonly types: ReadonlySet<string>;
        readonly resilience: ResourceInboxResilience;
    }

    export interface Dependencies<TPrepared> extends Resources<TPrepared> {
        /** Absent outside explicitly enabled private server receipt capture. */
        readonly receiptWorkCapture?: ALOutboundReceiptWorkEvidence.Capture<TPrepared>;
        /** Optional per-entry dequeue stages; the server wires it only while timing capture is enabled. */
        readonly dequeueTiming?: ALOutboundDequeuedAdmission.TimingSink;
        /** Which transport this owner drives; every settlement it states is stamped with it. */
        readonly carrier: ALDeliveryCarrier;
        readonly dequeue: DequeueSource;
        /** Read before a retained admission replays, with its prepared copies. */
        readonly readPendingAdmissionAuthority?: (
            msg: ALMessage,
            preparedMessages: readonly TPrepared[]
        ) => Promise<PendingAdmissionAuthority>;
        /** Absent, the owner never relays (WS client and server): every row is its own send. */
        readonly relayForward?: RelayForward<TPrepared>;
        /** Read before a dequeued message plans, with the sequences its batch claimed beside it. */
        readonly readDequeuedAdmissionAuthority?: (
            msg: ALMessage,
            batch: ALOrderingBatchSequences
        ) => Promise<DequeuedAdmissionAuthority>;
        readonly toOutboxEntry: (msg: ALMessage) => ResourceEntry;
        readonly readMessageFromEntry: (entry: ResourceEntry) => ALMessage;
        /** Plans a message; an admission's own plan is told the carrier that takes the message if this one has no route. */
        readonly planOutgoingMessage: (
            msg: ALMessage,
            authority: ALOutboundPlanningAuthority | undefined,
            fallbackCarrier?: 'ws'
        ) => ALOutboundDispatchPlan<TPrepared>;
        readonly planDequeuedMessage: ALOutboundPlanner<TPrepared>;
        /**
         * The stored message's copies as a first dispatch planned them that no channel was open for; a receipt reads by
         * them whether they all still wait. Absent for a carrier whose copies do not state which channels were open.
         */
        readonly planWaitingMessage?: (msg: ALMessage) => ALOutboundDispatchPlan<TPrepared>;
        /**
         * Signs a first admission's frame after its read stamped it, once: every later stage resends the stored signed
         * canonical. Left: why it could not, which drops the frame `unsupported`. Absent (WS client and server), the
         * frame is committed as read.
         */
        readonly signAdmittedMessage?: (msg: ALMessage) => Promise<Either<string, ALMessage>>;
        readonly readDequeueAuthority?: ALOutboundDequeueAuthorityReader;
        /** Runs in global row order once the row committed, with what that commit and its dequeue read decided. */
        readonly afterDequeueAdmission:
            | ((
                msg: ALMessage,
                entry: ResourceEntry,
                admission: DequeuedAdmission
            ) => void | Promise<void>)
            | undefined;
        readonly decodePreparedMessage: ALOutboundPreparedMessageDecoder<TPrepared>;
        readonly sendPreparedMessage: (
            prepared: TPrepared,
            phase: ALOutboundDispatchPhase,
            lifecycle: SendLifecycle
        ) => Promise<ALOutboundPreparedSendResult>;
        readonly planRepairMessage:
            | ((
                msg: ALMessage,
                request: ALOutboundRepairRequest
            ) => Promise<ALOutboundDispatchPlan<TPrepared> | undefined>)
            | undefined;
        /**
         * The peers every frame of this composition passes through, whether or not the send tracks a receipt
         * with them: a WS client names its server. Absent, the composition has no fixed hop (an RTC mesh plans
         * its own repairs; the WS server is the hop), so only a plan's tracked next hops are the sender's own.
         */
        readonly hopPeerIds?: readonly string[];
        /** How this owner knows who spoke a recipient's control: its carrier, or the recipient's own signature. */
        readonly recipientAuthentication: ALOutboundRecipientAuthentication;
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
        readonly settlements: ALDeliverySettlementSink | undefined;
        /** How a page's carrier sends a live value itself (D1530); absent (WS server), one takes its lane as any message. */
        readonly liveValueCarrier?: ALOutboundLiveValues.Carrier<TPrepared>;
    }
}

/**
 * One carrier's outbound owner. It routes every admission to a store lane and keeps what spans them:
 * cancellation, the settlement guard and disposal.
 *
 * - An admission (`enqueueIfAbsent`, each member of `enqueueAllIfAbsent`) goes to the lane its plan's `lane` names: the
 *   durability decision (`resolveALOutboundStoreDurability`) on every browser planner. A runtime without a checkpoint
 *   pair sends a `checkpoint` plan to its volatile lane, and one without either to its only lane, the durable one (the
 *   server's planner never names `checkpoint`). The plan is computed once and handed to that lane's admission of the
 *   same message, so the admission never plans the message twice. The volatile lane states no admission durable; the
 *   checkpoint lane states one durable only in the runtime that owns the session's work, which saves it.
 * - A live value of a page takes no lane: it is sent at once (`ALOutboundLiveValues`, D1530).
 * - Members with different durability plans stay in one logical enqueue group but route to separate store lanes.
 *   Each lane may commit its members together or individually; there is no cross-store atomicity.
 * - A control, a receipt and a retransmission go to the memory lane that owns the target message (a
 *   memory read), else to the durable lane.
 * - `cancel(msgId, traceId)`, which states `cancelled` under the caller's trace, and `handOver(msgId)` are
 *   runtime-wide: one set of send controls serves both lanes.
 * - Only the durable lane admits foreign dequeue rows. The volatile lane names none and takes no
 *   browser lock, since Web Locks guard cross-tab IndexedDB commits and memory is per tab.
 * - The volatile lane's worker id is `${effectWorkerId}/volatile`, the checkpoint lane's
 *   `${effectWorkerId}/checkpoint`. Each sweeps its expired rows from its own work round, at most once per
 *   `AL_VOLATILE_STORE_EVICTION_INTERVAL_MS` of its clock. Every runtime of the session runs its
 *   checkpoint lane's work from its own memory.
 * - An ordering or supersedence track whose messages declare different durabilities is split between
 *   the lanes; no caller declares one that way.
 * - Duplicate detection is per lane: a msgId the memory lane admitted is invisible to the IndexedDB lane,
 *   and the reverse. That is sound because a message's durability is fixed by its policy, so the same
 *   msgId always resolves to the same lane. A caller that re-sent one msgId under another durability
 *   would get a second copy in the other lane, whose receipt never completes, because every control
 *   for that id goes to the memory lane first. The one re-send is the volatile downgrade of a durable
 *   send its storage refused: that admission committed nothing, so the memory lane holds the only copy.
 */
export class ALOutboundMessageRuntime<TPrepared> {
    private readonly sendControls: ALOutboundSendControls;
    private readonly durable: ALOutboundStoreLane<TPrepared>;
    private readonly volatile: ALOutboundStoreLane<TPrepared> | undefined;
    private readonly checkpoint: ALOutboundStoreLane<TPrepared> | undefined;
    private readonly messageEnds: ALOutboundPageMessageEnds;
    private readonly resumedFallbacks: ALOutboundResumedFallbackWatch;
    private readonly liveValues: ALOutboundLiveValues<TPrepared> | undefined;
    private disposed = false;
    private readonly dependencies: ALOutboundMessageRuntime.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundMessageRuntime.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
        this.sendControls = new ALOutboundSendControls({ nowMs: () => dependencies.clock.nowMs() });
        this.resumedFallbacks = new ALOutboundResumedFallbackWatch({
            ownership: dependencies.durableWorkOwnership,
            holdsLane: dependencies.holdsResumedFallbacks,
            nowMs: () => dependencies.clock.nowMs(),
            diagnose: (event) => writeALOutboundRuntimeDiagnostic(dependencies.diagnostics, event)
        });
        const lanes = createALOutboundStoreLanes({
            dependencies,
            resumedFallbacks: this.resumedFallbacks,
            sendControls: this.sendControls,
            settlements: (fact, lane) => this.emitSettlement(fact, lane)
        });
        this.durable = lanes.durable;
        this.volatile = lanes.volatile;
        this.checkpoint = lanes.checkpoint;
        this.messageEnds = new ALOutboundPageMessageEnds({
            sendControls: this.sendControls,
            ready: () => this.ready(),
            readLaneForMessageEnd: (msgId) => this.readMemoryLaneOrDurable((lane) => lane.holdsMessageForEnd(msgId))
        });
        this.liveValues = dependencies.liveValueCarrier && new ALOutboundLiveValues({
            ...dependencies.liveValueCarrier,
            clock: dependencies.clock,
            sendPreparedMessage: dependencies.sendPreparedMessage,
            signAdmittedMessage: dependencies.signAdmittedMessage,
            settlements: (fact) => this.emitSettlement(fact, 'volatile'),
            isEnded: (msgId) => this.sendControls.isEnded(msgId)
        });
    }

    /**
     * What the storage of the durable lane answered. The memory pairs are always ready; the checkpoint
     * lane's readiness is its restore, which states a failure of its own on the checkpoint store's health.
     */
    async ready(): Promise<ALStorageReadiness.Outcome> {
        const [durable] = await Promise.all([this.durable.ready(), this.volatile?.ready(), this.checkpoint?.ready()]);
        return durable;
    }

    /**
     * Aborts transports and every lane synchronously, then joins their owned work and releases. A message end a cancel
     * or hand-over started is joined first, and the lanes are disposed after it.
     */
    async dispose(): Promise<void> {
        this.disposed = true;
        this.sendControls.dispose();
        this.liveValues?.dispose();
        // The lanes abort synchronously unless an end is still on its way to its lane's store.
        const joined = this.messageEnds.join();
        const ended = joined === undefined ? [] : await joined;
        const disposed = await Promise.allSettled([
            this.durable.dispose(),
            this.volatile?.dispose(),
            this.checkpoint?.dispose()
        ]);
        for (const outcome of [...ended, ...disposed]) {
            if (outcome.status === 'rejected') {
                throw outcome.reason;
            }
        }
    }

    /** Starts the checkpoint now, as a hidden or frozen page may run nothing later; never awaited. */
    flushCheckpoint(): void {
        this.checkpoint?.flushCheckpoint();
    }

    get sendSignal(): AbortSignal {
        return this.sendControls.signal;
    }

    /** Hands `watch` the resumed sends that hand over to WS (P4), as `ALOutboundResumedFallbackWatch` describes. */
    async watchResumedFallbacks(watch: (resumed: readonly ALMessage[]) => void): Promise<void> {
        const lanes = this.checkpoint === undefined ? [this.durable] : [this.durable, this.checkpoint];
        const runtime = { sendSignal: this.sendSignal, lanes, isDisposed: () => this.disposed };
        await this.resumedFallbacks.watch(runtime, watch);
    }

    /**
     * Cancels one message: a message with a live attempt has that attempt's transport signal aborted, and the lane
     * that holds the message ends it in a commit of its own, started here and joined by `dispose`. Until that commit
     * lands, and for the durable row retention (`DEFAULT_AL_REPOSITORY_TTL_MS`), the page remembers the cancel, so a
     * row claimed for the message completes without sending. Idempotent within the retention: only the first call
     * states the `cancelled` settlement.
     */
    cancel(msgId: string, traceId: string): ALOutboundCancelOutcome {
        const outcome = this.sendControls.cancel(msgId);
        if (outcome === 'cancelled') {
            this.emitSettlement({ kind: 'cancelled', msgId, traceId }, undefined);
            if (this.liveValues?.endMessage(msgId) !== true) {
                void this.messageEnds.start(msgId, 'cancelled');
            }
        }
        return outcome;
    }

    /**
     * Hands one message to another carrier's owner: aborts its live attempt, completes every later effect of it
     * silently and ends the message in the lane that holds it, and states no settlement -- the message is not
     * cancelled. Idempotent; a message already cancelled or handed over is left as it is.
     */
    async handOver(msgId: string): Promise<void> {
        if (this.disposed || this.sendControls.handOver(msgId) === 'already-ended') {
            return;
        }
        if (this.liveValues?.endMessage(msgId) !== true) {
            await this.messageEnds.start(msgId, 'handed-over');
        }
    }

    /**
     * Only a plan made here (`planOutgoing`) states a congestion `drop`: an explicit `dispatchPlan` writes none, and
     * its callers, the relay forwards and the WS server queue box, never set `congestionDrop`.
     */
    async enqueueIfAbsent(
        msg: ALMessage,
        dispatchPlan?: ALOutboundDispatchPlan<TPrepared>
    ): Promise<ALOutboundEnqueueResult> {
        if (this.disposed) {
            return ALOutboundMessageRuntime.toDisposedEnqueueResult(msg);
        }
        if (this.liveValues !== undefined && isALDirectLiveValue(msg)) {
            return await this.liveValues.send(msg, () => dispatchPlan ?? this.planVolatile(msg, null));
        }
        const admission = dispatchPlan === undefined
            ? this.planAdmission(msg, null)
            : { lane: this.resolveLaneForPlan(dispatchPlan), planner: () => dispatchPlan };
        await admission.lane.ready();
        if (this.disposed) {
            return ALOutboundMessageRuntime.toDisposedEnqueueResult(msg);
        }
        const computed = await admission.lane.commit(
            this.toEnqueueDispatch(msg, admission.planner, dispatchPlan !== undefined)
        );
        const ending = this.messageEnds.startAdmittedEnds([{ lane: admission.lane, msgId: msg.id.msgId }]);
        if (ending !== undefined) {
            await ending;
        }
        return ALOutboundMessageRuntime.toEnqueueResult(computed, msg);
    }

    /** Whether the lane the plan names admitted the message, so one planned in memory never reads the durable store. */
    async hasAdmitted(msgId: string, plan: ALOutboundDispatchPlan<TPrepared>): Promise<boolean> {
        const lane = this.resolveLaneForPlan(plan);
        await lane.ready();
        return await lane.ownsMessage(msgId);
    }

    async retransmitAdmittedMessage(
        retransmission: ALOutboundMessageRuntime.Retransmission<TPrepared>
    ): Promise<ALOutboundEnqueueResult> {
        if (this.disposed) {
            return ALOutboundMessageRuntime.toDisposedEnqueueResult(retransmission.msg);
        }
        if (this.liveValues !== undefined && isALDirectLiveValue(retransmission.msg)) {
            return await this.liveValues.send(retransmission.msg, () => retransmission.plan);
        }
        await this.ready();
        if (this.disposed) {
            return ALOutboundMessageRuntime.toDisposedEnqueueResult(retransmission.msg);
        }
        const lane = await this.readLaneForMessage(retransmission.msg.id.msgId);
        const computed = await lane.commit({
            msg: retransmission.msg,
            batchPredecessorSeqs: [],
            planner: () => retransmission.plan,
            intent: 'repair',
            phase: 'immediate',
            origin: 'repair',
            options: {
                attemptIdentity: retransmission.attemptIdentity,
                retriedForward: true
            }
        });
        return ALOutboundMessageRuntime.toEnqueueResult(computed, retransmission.msg);
    }

    /** One sender's logical group; each message is planned once, commits may split by lane or member, and results keep input order. */
    async enqueueAllIfAbsent(
        msgs: readonly ALMessage[],
        fallbackCarrier: 'ws' | null
    ): Promise<readonly ALOutboundEnqueueResult[]> {
        if (this.disposed) {
            return msgs.map((msg) => ALOutboundMessageRuntime.toDisposedEnqueueResult(msg));
        }
        const { liveValues } = this;
        if (liveValues !== undefined && msgs.length > 0 && msgs.every(isALDirectLiveValue)) {
            return await Promise.all(
                msgs.map(async (msg) => await liveValues.send(msg, () => this.planVolatile(msg, fallbackCarrier)))
            );
        }
        const planned = msgs.map((msg) => {
            const { lane, planner } = this.planAdmission(msg, fallbackCarrier);
            const carried = toALOutboundFallbackCarrierPlanner(planner, fallbackCarrier);
            return { lane, dispatch: this.toEnqueueDispatch(msg, carried, false) };
        });
        const lanes = [...new Set(planned.map(({ lane }) => lane))];
        // A batch waits for the lanes its messages are admitted to; an empty one names none and waits for them all.
        await (lanes.length === 0 ? this.ready() : Promise.all(lanes.map((lane) => lane.ready())));
        if (this.disposed) {
            return msgs.map((msg) => ALOutboundMessageRuntime.toDisposedEnqueueResult(msg));
        }
        const members = lanes.map((lane) =>
            planned.filter((member) => member.lane === lane).map(({ dispatch }) => dispatch)
        );
        // Every lane commits its members before a throw of one of them is rethrown, as one group does.
        const settled = await Promise.allSettled(lanes.map((lane, index) => lane.commitAll(members[index]!)));
        const computed = new Map<ALOutboundDispatchAdmission.Input<TPrepared>, ALOutboundComputedDto<TPrepared>>();
        for (const [index, outcome] of settled.entries()) {
            if (outcome.status === 'rejected') {
                throw outcome.reason;
            }
            members[index]!.forEach((dispatch, position) => computed.set(dispatch, outcome.value[position]!));
        }
        const ending = this.messageEnds.startAdmittedEnds(
            planned.map(({ lane, dispatch }) => ({ lane, msgId: dispatch.msg.id.msgId }))
        );
        if (ending !== undefined) {
            await ending;
        }
        return planned.map(({ dispatch }) =>
            ALOutboundMessageRuntime.toEnqueueResult(computed.get(dispatch)!, dispatch.msg)
        );
    }

    /** The source decides trust: only the trusted server of a WS client speaks for a relay it does not name. */
    async acceptControlMessage(
        msg: ALMessage,
        source: ALOutboundControlSource
    ): Promise<ALOutboundControlAdmissionResult> {
        if (this.disposed) {
            return { kind: 'not-handled' };
        }
        if (source === 'trusted-server' && this.liveValues?.acceptServerControl(msg) === true) {
            return { kind: 'committed' };
        }
        await this.ready();
        if (this.disposed) {
            return { kind: 'not-handled' };
        }
        return await (await this.readLaneForControl(msg)).acceptControlMessage(msg, source);
    }

    /** A receipt or an ordering report of the server about a message this owner originated; it writes rows, never work. */
    async acceptServerControl(control: ALMessage): Promise<ALOutboundControlAdmissionResult> {
        if (this.disposed) {
            return { kind: 'not-handled' };
        }
        await this.ready();
        if (this.disposed) {
            return { kind: 'not-handled' };
        }
        return await (await this.readLaneForControl(control)).acceptServerControl(control);
    }

    /** Plans the message and states a congestion drop of that plan. */
    private planOutgoing(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundDispatchPlan<TPrepared> {
        const plan = this.dependencies.planOutgoingMessage(msg, undefined, fallbackCarrier ?? undefined);
        if (plan.congestionDrop !== undefined) {
            writeALOutboundRuntimeDiagnostic(this.dependencies.diagnostics, {
                kind: 'congestion',
                carrier: this.dependencies.carrier,
                cause: plan.congestionDrop.cause,
                action: 'drop',
                priority: plan.congestionDrop.priority,
                msgId: msg.id.msgId,
                atMs: this.dependencies.clock.nowMs(),
                ...toALMessageTrace(msg)
            });
        }
        return plan;
    }

    /** The plan of a live value, which counts against the session's volatile budget as a message in memory does. */
    private planVolatile(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundDispatchPlan<TPrepared> {
        return this.chargeVolatileBudget(this.planOutgoing(msg, fallbackCarrier));
    }

    private chargeVolatileBudget(plan: ALOutboundDispatchPlan<TPrepared>): ALOutboundDispatchPlan<TPrepared> {
        return admitALOutboundVolatileBudget({
            plan,
            budget: this.dependencies.volatileStores?.budget,
            nowMs: this.dependencies.clock.nowMs()
        });
    }

    /**
     * Plans the message once and charges it to its ordered track's rate before the lane is chosen, so a refused send
     * commits nowhere. A planner that throws is left to the durable lane's admission, which plans it again and states
     * that failure where a single send always has.
     */
    private planAdmission(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundPlannedAdmission<TPrepared> {
        const planOutgoingMessage: ALOutboundPlanner<TPrepared> = (planned, authority) =>
            this.dependencies.planOutgoingMessage(planned, authority, fallbackCarrier ?? undefined);
        let plan: ALOutboundDispatchPlan<TPrepared>;
        try {
            plan = this.planOutgoing(msg, fallbackCarrier);
        }
        catch {
            return { lane: this.durable, planner: planOutgoingMessage };
        }
        const charged = admitALOutboundOrderedTrackRate({
            plan,
            orderedTrackRate: this.dependencies.orderedTrackRate,
            nowMs: this.dependencies.clock.nowMs()
        });
        const lane = this.resolveLaneForPlan(charged);
        const bounded = lane === this.volatile
            ? this.chargeVolatileBudget(charged)
            : charged;
        return { lane, planner: toPlannedOnce(msg, bounded, planOutgoingMessage) };
    }

    /**
     * The lane a plan names. A checkpointed plan without a checkpoint pair stays in memory; a runtime with
     * one backend sends every plan to it.
     */
    private resolveLaneForPlan(plan: ALOutboundDispatchPlan<TPrepared>): ALOutboundStoreLane<TPrepared> {
        switch (plan.lane) {
            case 'volatile':
                return this.volatile ?? this.durable;
            case 'checkpoint':
                return this.checkpoint ?? this.volatile ?? this.durable;
            case 'durable':
                return this.durable;
        }
    }

    /** Memory reads, so a control about a message in memory never reaches IndexedDB. */
    private async readLaneForMessage(msgId: string): Promise<ALOutboundStoreLane<TPrepared>> {
        return await this.readMemoryLaneOrDurable((lane) => lane.ownsMessage(msgId));
    }

    /** The first memory lane that holds what the caller asks about, else the durable lane; never an IndexedDB read. */
    private async readMemoryLaneOrDurable(
        holds: (lane: ALOutboundStoreLane<TPrepared>) => Promise<boolean>
    ): Promise<ALOutboundStoreLane<TPrepared>> {
        for (const lane of [this.volatile, this.checkpoint]) {
            if (lane !== undefined && await holds(lane)) {
                return lane;
            }
        }
        return this.durable;
    }

    /** An undecodable control goes to the durable lane, which answers it `not-handled`. */
    private async readLaneForControl(control: ALMessage): Promise<ALOutboundStoreLane<TPrepared>> {
        const decoded = decodeALControlMessage(control).right;
        return decoded === undefined ? this.durable : await this.readLaneForMessage(controlTargetMsgId(decoded));
    }

    /** The store that holds the message: the one its controls reach and its repairs run from. */
    async readAdmissionStoreForMessage(msgId: string): Promise<ALOutboundAdmissionStore<TPrepared>> {
        return (await this.readLaneForMessage(msgId)).admissionStore;
    }

    private toEnqueueDispatch(
        msg: ALMessage,
        planner: ALOutboundPlanner<TPrepared>,
        explicitPlan: boolean
    ): ALOutboundDispatchAdmission.Input<TPrepared> {
        return {
            msg,
            batchPredecessorSeqs: [],
            planner,
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: { explicitPlan }
        };
    }

    private static toEnqueueResult<TPrepared>(
        computed: ALOutboundComputedDto<TPrepared>,
        msg: ALMessage
    ): ALOutboundEnqueueResult {
        return {
            verdict: computed.verdict,
            message: computed.msg ?? msg,
            entry: computed.entries[0],
            entries: computed.entries,
            reason: computed.reason,
            trackedReceiptAlgo: computed.trackedReceiptAlgo,
            hopAcceptance: computed.hopAcceptance
        };
    }

    private static toDisposedEnqueueResult(msg: ALMessage): ALOutboundEnqueueResult {
        return {
            verdict: { kind: 'skipped', reason: 'disposed', detail: 'Outbound runtime is disposed.' },
            message: msg,
            entries: [],
            reason: 'Outbound runtime is disposed.',
            trackedReceiptAlgo: 'none'
        };
    }

    /**
     * The one guard over every settlement this owner states: a throwing sink changes no work. `lane` is the
     * lane that stated it; a cancel is the runtime's own, for every lane, and names none.
     */
    private emitSettlement(fact: ALOutboundSettlementFact, lane: ALStoreDurability | undefined): void {
        try {
            this.dependencies.settlements?.({
                ...fact,
                carrier: this.dependencies.carrier,
                atMs: this.dependencies.workClock.nowMs(),
                ...(lane === undefined ? {} : { lane })
            });
        }
        catch (error) {
            console.error('AL outbound delivery settlement sink failed', error);
        }
    }
}

/** The plan the router already made for this message, so its admission does not plan it twice. */
function toPlannedOnce<TPrepared>(
    planned: ALMessage,
    plan: ALOutboundDispatchPlan<TPrepared>,
    planner: ALOutboundPlanner<TPrepared>
): ALOutboundPlanner<TPrepared> {
    return (msg, authority) =>
        msg === planned && authority === undefined
            ? plan
            : planner(msg, authority);
}

/** A throwing sink changes nothing the runtime or its carrier decided: the diagnostic follows the decision. */
export function writeALOutboundRuntimeDiagnostic(
    diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined,
    event: ALOutboundRuntimeDiagnosticsEvent
): void {
    try {
        diagnostics?.(event);
    }
    catch (error) {
        console.error('AL outbound runtime diagnostics sink failed', error);
    }
}
