import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { TopologyReshapePermission } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ResourceInboxReservationFinish } from '../../../../queuebox/postgres/resource-inbox-reservation-write.ts';
import type { RuntimeStateConditionalWrite } from '../../../../runtime-state/compute-runtime-state-conditional-write.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import { computeAppOutboxInsert, type AppOutboxInsert } from '../../../app-outbox/app-outbox-insert.ts';
import { validateComputedProjection } from '../../../computed-data-validation.ts';
import {
    computeTopologyMutation,
    type RtcTopologyMutationComputed,
    type RtcTopologyMutationInput
} from '../../mutation/rtc-topology-mutations.ts';
import {
    computeRtcTopologyReshapeDueEntry,
    type RtcTopologyReshapeDueWork,
    type RtcTopologyRttRefreshWork
} from '../../mutation/rtc-topology-outbox-entry.ts';
import {
    computeRtcTopologyReshapeGateWrite
} from '../../persistence/stored-topology-reshape-gate.ts';
import type { GroupTopologyPlanningAuthority } from '../../planning/group-topology-planning-authority.ts';
import type { ComputedTopologyReshapeGate } from '../../planning/reshape-gate/compute-topology-reshape-gate.ts';
import type { HeldRttReplan, PromotedRttReplan } from '../../planning/resolve-rtt-replan-promotion.ts';
import type { RtcTopologyPublication } from '../../publication/rtc-topology-publication.ts';
import {
    assertRtcTopologyPublicationOutbox,
    computeRtcTopologyPublicationOutbox
} from '../../publication/rtc-topology-ws-outbox-entry.ts';
import type { RtcTopologyPlanningObservation } from '../../runtime/rtc-topology-metrics.ts';
import type { RtcTopologyDeliveryLogEntry } from '../delivery/rtc-topology-delivery-contracts.ts';
import {
    assertRtcTopologyDeliveryLogEntry,
    computeRtcTopologyDeliveryAppend,
    RtcTopologyDeliveryCorruptionError
} from '../delivery/rtc-topology-delivery-validation.ts';
import { computePublicationConnectTriggerRequests } from './group-connect-trigger-requests.ts';
import {
    computeRtcTopologyInputFingerprintWrite,
    type RtcTopologyPlanInputs,
    type StoredRtcTopologyPlanInputs
} from './rtc-topology-input-fingerprint.ts';
import type { PersistedRtcTopologyWork } from './rtc-topology-work-codec.ts';
import { computeTopologyPromotionRequest } from './topology-promotion-request.ts';
import type { TopologyPromotionRead } from './topology-promotion-request.ts';
import {
    computeRtcTopologyPublicationDeliveryWrite,
    type RtcTopologyPublicationTransactionWrite
} from './write-rtc-topology-publication-transaction.ts';

export type AcceptedRtcTopologyMutation = Exclude<
    RtcTopologyMutationComputed,
    Readonly<{ outcome: 'loaded' | 'retry'; }>
>;

/** A formation criterion check deferred until the topology write commits. */
export interface CommittedCriterionPetition {
    readonly authority: GroupTopologyPlanningAuthority;
    readonly planned: RallarOverlayTopologySnapshot;
}

export type AcceptedRtcTopologyWork =
    | Readonly<{
        decision: 'accepted';
        work: PersistedRtcTopologyWork;
        group: GroupSnapshot;
        computed: AcceptedRtcTopologyMutation;
        mutationInput: RtcTopologyMutationInput;
        publication: RtcTopologyPublication | null;
        planInputs: RtcTopologyPlanInputs;
        promotionRead: TopologyPromotionRead | null;
        criterionPetition: CommittedCriterionPetition | null;
        planningObservation: RtcTopologyPlanningObservation | null;
        /** Why an RTT refresh promotes; null for membership work. */
        rttReplanPromotion: PromotedRttReplan | null;
        reshape: TopologyReshapePermission['reshape'];
        reshapeGate: ComputedTopologyReshapeGate;
    }>
    | Readonly<{
        decision: 'skipped-fingerprint';
        work: PersistedRtcTopologyWork;
        group: GroupSnapshot;
        promotionRead: TopologyPromotionRead | null;
        criterionPetition: CommittedCriterionPetition;
    }>
    | Readonly<{
        decision: 'skipped-unchanged';
        work: PersistedRtcTopologyWork;
        group: GroupSnapshot;
        planInputs: RtcTopologyPlanInputs;
        promotionRead: TopologyPromotionRead | null;
        criterionPetition: CommittedCriterionPetition | null;
        planningObservation: RtcTopologyPlanningObservation | null;
        reshape: TopologyReshapePermission['reshape'];
        reshapeGate: ComputedTopologyReshapeGate;
    }>
    | Readonly<{
        decision: 'skipped-frozen';
        work: PersistedRtcTopologyWork;
        group: GroupSnapshot;
        promotionRead: TopologyPromotionRead | null;
        criterionPetition: CommittedCriterionPetition;
    }>
    | Readonly<{
        decision: 'held-young-layout';
        work: PersistedRtcTopologyWork;
        group: GroupSnapshot;
        promotionRead: TopologyPromotionRead | null;
        criterionPetition: CommittedCriterionPetition;
        rttReplanPromotion: HeldRttReplan;
    }>
    | Readonly<{
        decision: 'skipped-rtt-refinement';
        work: RtcTopologyRttRefreshWork;
        group: GroupSnapshot;
    }>
    | Readonly<{
        /** A held reshape's wake-up that found its period ended or nothing wanted: it completes without planning. */
        decision: 'skipped-reshape-settled';
        work: RtcTopologyReshapeDueWork;
        group: GroupSnapshot;
    }>;

export type AcceptedRtcTopologyWorkWrite =
    | Readonly<{
        kind: 'completion-only';
        reservationFinish: ResourceInboxReservationFinish;
    }>
    | Readonly<{
        kind: 'transaction';
        transaction: RtcTopologyPublicationTransactionWrite;
    }>;

export interface RtcTopologyReplayRead {
    readonly mutation: RtcTopologyMutationInput['read'];
    readonly outbox: readonly (ResourceEntry | undefined)[];
    readonly delivery: RtcTopologyDeliveryLogEntry | null;
}

interface ComputeRtcTopologyReplayWriteInput {
    readonly read: RtcTopologyReplayRead;
    readonly reservationFinish: ResourceInboxReservationFinish;
    readonly publisherStreamId: string | undefined;
}

interface ComputedRtcTopologyReplayWrite {
    readonly loaded: Extract<RtcTopologyMutationComputed, { outcome: 'loaded'; }>;
    readonly transaction: RtcTopologyPublicationTransactionWrite;
}

export interface ComputeRtcTopologyWorkWriteInput {
    readonly accepted: AcceptedRtcTopologyWork;
    readonly entry: ResourceEntry;
    readonly sourceWorkId: string;
    /** The expiry of the promotion and connect-trigger rows the write derives. */
    readonly derivedExpireAtEpochMs: number;
    /** How long past its due time a reshape-due row the write derives lives at least. */
    readonly finishedRetentionMs: number;
    readonly reservationFinish: ResourceInboxReservationFinish;
    readonly formationAutomationEnabled: boolean;
    readonly serviceId: string | undefined;
    readonly publisherStreamId: string | undefined;
    readonly traceId: string;
    /** The revision of the reshape gate row the work read; null when the room holds none. */
    readonly storedReshapeGateRevision: number | null;
    /** What the stored layout was planned from, as the work read it; null when the room holds no row. */
    readonly storedPlanInputs: StoredRtcTopologyPlanInputs | null;
}

type TransactedRtcTopologyWork = Exclude<
    AcceptedRtcTopologyWork,
    { decision: 'skipped-rtt-refinement' | 'skipped-fingerprint' | 'skipped-reshape-settled'; }
>;

export function computeRtcTopologyWorkWrite(
    input: ComputeRtcTopologyWorkWriteInput
): AcceptedRtcTopologyWorkWrite {
    const { accepted, reservationFinish } = input;
    if (
        accepted.decision === 'skipped-rtt-refinement' ||
        accepted.decision === 'skipped-fingerprint' ||
        accepted.decision === 'skipped-reshape-settled' ||
        (accepted.decision === 'accepted' && accepted.computed.outcome === 'superseded')
    ) {
        return { kind: 'completion-only', reservationFinish };
    }
    return { kind: 'transaction', transaction: computeTopologyWorkTransaction(input, accepted) };
}

function computeTopologyWorkTransaction(
    input: ComputeRtcTopologyWorkWriteInput,
    accepted: TransactedRtcTopologyWork
): RtcTopologyPublicationTransactionWrite {
    const { entry } = input;
    const target = resolveTopologyWorkTarget(accepted);
    return {
        mutation: accepted.decision === 'accepted' && accepted.computed.outcome !== 'superseded'
            ? accepted.computed
            : null,
        promotionWrite: toOptionalAppOutboxWrite(computeTopologyPromotionRequest({
            read: accepted.promotionRead,
            serviceId: input.serviceId,
            entry,
            sourceWorkId: input.sourceWorkId,
            target,
            expireAtEpochMs: input.derivedExpireAtEpochMs,
            traceId: input.traceId
        })),
        connectWrites: computePublicationConnectTriggerRequests({
            automationEnabled: input.formationAutomationEnabled,
            target,
            sourceWorkId: input.sourceWorkId,
            entry,
            expireAtEpochMs: input.derivedExpireAtEpochMs,
            traceId: input.traceId
        }).map(computeAppOutboxInsert),
        fingerprint: computeFingerprintWrite(accepted, input.storedPlanInputs),
        reshapeGate: computeReshapeGateWrite(accepted, input.storedReshapeGateRevision),
        reshapeDueWrite: computeReshapeDueWrite(accepted, input),
        delivery: accepted.decision === 'accepted' && accepted.publication
            ? computeRtcTopologyPublicationDeliveryWrite(accepted.publication, input.publisherStreamId)
            : null,
        reservationFinish: input.reservationFinish
    };
}

/** The layout the decision leaves stored, which the promotion and connect rows are derived from. */
function resolveTopologyWorkTarget(accepted: TransactedRtcTopologyWork): RallarOverlayTopologySnapshot | null {
    if (accepted.decision !== 'accepted') {
        return accepted.criterionPetition?.planned ?? null;
    }
    return accepted.computed.outcome === 'write' ? accepted.computed.snapshotGuard.candidate : null;
}

function computeReshapeGateWrite(
    accepted: TransactedRtcTopologyWork,
    storedRevision: number | null
): RuntimeStateConditionalWrite | null {
    if (accepted.decision !== 'accepted' && accepted.decision !== 'skipped-unchanged') {
        return null;
    }
    const { reshapeGate } = accepted;
    return reshapeGate.decision === 'write'
        ? computeRtcTopologyReshapeGateWrite(accepted.group.group, reshapeGate.state, storedRevision)
        : null;
}

/** The first hold of a gate period queues the row that wakes the room when the gate opens. */
function computeReshapeDueWrite(
    accepted: TransactedRtcTopologyWork,
    input: ComputeRtcTopologyWorkWriteInput
): AppOutboxInsert | null {
    if (accepted.decision !== 'accepted' && accepted.decision !== 'skipped-unchanged') {
        return null;
    }
    const { reshapeGate } = accepted;
    if (reshapeGate.decision !== 'write' || reshapeGate.wakeUpDueAtEpochMs === null) {
        return null;
    }
    const { lastPassAtEpochMs, heldAtEpochMs } = reshapeGate.state.gate;
    if (lastPassAtEpochMs === null || heldAtEpochMs === null) {
        throw new TypeError('A reshape gate wake-up requires a period and its first hold');
    }
    const notBeforeEpochMs = reshapeGate.wakeUpDueAtEpochMs;
    return computeAppOutboxInsert(computeRtcTopologyReshapeDueEntry({
        groupRef: accepted.group.group,
        periodStartedAtEpochMs: lastPassAtEpochMs,
        notBeforeEpochMs,
        requestedAtEpochMs: heldAtEpochMs,
        expireAtEpochMs: Math.max(input.derivedExpireAtEpochMs, notBeforeEpochMs + input.finishedRetentionMs),
        senderId: input.entry.audit.createdBy,
        traceId: input.traceId
    }));
}

export function validateRtcTopologyWorkWrite(
    input: ComputeRtcTopologyWorkWriteInput,
    computed: AcceptedRtcTopologyWorkWrite
): ReturnType<typeof validateComputedProjection> {
    return validateComputedProjection(computeRtcTopologyWorkWrite(input), computed, 'computed');
}

export function computeRtcTopologyReplayWrite(
    input: ComputeRtcTopologyReplayWriteInput
): ComputedRtcTopologyReplayWrite {
    const mutationInput = toReplayMutationInput(input.read.mutation);
    const computed = computeTopologyMutation(mutationInput);
    if (computed.outcome !== 'loaded') {
        throw new RuntimeStateWriteConflictError();
    }
    return {
        loaded: computed,
        transaction: {
            mutation: null,
            promotionWrite: null,
            connectWrites: [],
            fingerprint: null,
            reshapeGate: null,
            reshapeDueWrite: null,
            delivery: null,
            reservationFinish: input.reservationFinish
        }
    };
}

export function validateRtcTopologyReplayWrite(
    input: ComputeRtcTopologyReplayWriteInput,
    computed: ComputedRtcTopologyReplayWrite
): ReturnType<typeof validateComputedProjection> {
    try {
        const expected = computeRtcTopologyReplayWrite(input);
        assertRtcTopologyReplayRead(input, expected.loaded);
        return validateComputedProjection(expected, computed, 'computed');
    }
    catch (error) {
        const cause = toError(error);
        return [{ path: 'read', message: cause.message, cause }];
    }
}

function assertRtcTopologyReplayRead(
    input: ComputeRtcTopologyReplayWriteInput,
    loaded: Extract<RtcTopologyMutationComputed, { outcome: 'loaded'; }>
): void {
    const outbox = input.read.outbox;
    if (outbox.length === 0) {
        throw new RtcTopologyDeliveryCorruptionError(
            `RTC topology publication ${loaded.publication.publicationId} has no durable outbox`
        );
    }
    try {
        assertRtcTopologyPublicationOutbox(loaded.publication, outbox);
    }
    catch {
        throw new RtcTopologyDeliveryCorruptionError(
            `RTC topology publication ${loaded.publication.publicationId} has a conflicting durable outbox`
        );
    }
    const expectedDelivery = input.publisherStreamId === undefined ? null : computeRtcTopologyDeliveryAppend(
        input.publisherStreamId,
        loaded.publication,
        computeRtcTopologyPublicationOutbox(loaded.publication)
    );
    if (expectedDelivery === null) {
        return;
    }
    if (input.read.delivery === null) {
        throw new RtcTopologyDeliveryCorruptionError(
            `RTC topology publication ${loaded.publication.publicationId} has no durable delivery`
        );
    }
    assertRtcTopologyDeliveryLogEntry(input.read.delivery, expectedDelivery);
}

function toReplayMutationInput(read: RtcTopologyMutationInput['read']): RtcTopologyMutationInput {
    return {
        read,
        candidate: null,
        publication: null,
        facts: {
            publicationExpireAtTimestamp: null,
            commandHash: null,
            attemptCount: null
        }
    };
}

/**
 * A layout and the row of its inputs are written together, also when the row already says them: a work that read the
 * room before then conflicts, instead of leaving the row to describe a layout that is no longer stored. Works that keep
 * the layout and find the row right write nothing, so they do not conflict with each other.
 */
function computeFingerprintWrite(
    accepted: TransactedRtcTopologyWork,
    stored: StoredRtcTopologyPlanInputs | null
): RuntimeStateConditionalWrite | null {
    if (
        accepted.decision === 'skipped-frozen' ||
        accepted.decision === 'held-young-layout' ||
        (accepted.decision === 'accepted' && accepted.computed.outcome !== 'write') ||
        (accepted.decision === 'skipped-unchanged' && accepted.planInputs.fingerprint === stored?.fingerprint)
    ) {
        return null;
    }
    return computeRtcTopologyInputFingerprintWrite(
        accepted.group.group,
        accepted.planInputs,
        stored?.revision ?? null
    );
}

function toOptionalAppOutboxWrite(entry: ResourceEntry | null) {
    return entry === null ? null : computeAppOutboxInsert(entry);
}
