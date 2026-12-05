import {
    toReadGroupLifecyclePolicy,
    type GroupLifecyclePolicyRead
} from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';
import type { RtcTopologyExecutionRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import type { GroupTopologyPlanningAuthority } from '@shared-server/rallar-system/topology/planning/group-topology-planning-authority.ts';
import { computeStagedHeldTopologyReshape } from '@shared-server/rallar-system/topology/planning/reshape-gate/topology-reshape-gate-stage.ts';
import { computeAuthorityTopologyInputFingerprint } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import {
    computeGroupActivationCondition,
    computeLayoutStale,
    resolveCoverageBasisLayoutIdentity,
    resolveGroupActivationRemediation,
    resolveGroupBusinessLiveness,
    type GroupActivationCondition,
    type GroupActivationRemediation,
    type GroupCoverageObservation
} from '@shared/api/group-lifecycle/activation-status/compute-group-activation-condition.ts';
import {
    computeGroupFormationReading,
    type GroupFormationReadiness
} from '@shared/api/group-lifecycle/activation-status/compute-group-formation-reading.ts';
import type { GroupActivationStatus } from '@shared/api/group-lifecycle/activation-status/group-activation-status.ts';
import { isSameGroupActivationSeries } from '@shared/api/group-lifecycle/activation-status/is-same-group-activation-series.ts';
import type { GroupFormationView } from '@shared/api/group-lifecycle/group-formation-view.ts';
import {
    isSameGroupLayoutIdentity,
    toGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { isFormationAttemptBudgetExhausted } from '@shared/api/group-lifecycle/group-lifecycle-transitions.ts';
import {
    resolveGroupLifecycleManagers,
    toGroupLifecycleElectionKey
} from '@shared/api/group-lifecycle/resolve-group-lifecycle-managers.ts';
import type { Group, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { TopologyReshapeGateState } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import type { GraphTopologyRoutePlanning, GraphTopologyRouteQuery } from './graph-topology-routes.ts';

export interface ReadGroupFormationViewDependencies {
    readonly topologyQuery: GraphTopologyRouteQuery;
    readonly topologyPlanning: GraphTopologyRoutePlanning;
    readonly readLifecyclePolicy: (ref: GroupRef) => Promise<GroupLifecyclePolicyRead>;
    /** The planned slot's stored topology-input fingerprint; null before a planning cycle stored one. */
    readonly readPlannedLayoutFingerprint: (ref: GroupRef) => Promise<string | null>;
    /** The group's presence-summary work rows the queue will still attempt; zero when none is queued. */
    readonly readPendingPresenceSummaryWorkCount: (ref: GroupRef) => Promise<number>;
    readonly reshapeGates: Pick<RtcTopologyExecutionRepository, 'readTopologyReshapeGate'>;
}

export async function readGroupFormationView(
    groupRef: GroupRef,
    snapshot: GroupSnapshot,
    deps: ReadGroupFormationViewDependencies
): Promise<GroupFormationView> {
    const inputs = await readFormationViewInputs(groupRef, snapshot, deps);
    const { authority, view, policy, layoutStale, reshapeGate, pendingPresenceSummaryWorkCount } = inputs;
    const group = authority.group.group;
    const status = computeActivationStatus(toActivationStatusInput(inputs));
    return {
        groupRef,
        lifecycleState: group.lifecycleState,
        formationEpoch: group.formationEpoch,
        formationAttemptCount: group.formationAttemptCount,
        lastFormationOutcome: group.lastFormationOutcome,
        establishmentStartedAtEpochMs: group.establishmentStartedAtEpochMs,
        readiness: toFormationReadiness(view.snapshot, authority),
        managerPrincipalIds: resolveManagerPrincipalIds(groupRef, authority, policy),
        layoutStale,
        pending: view.pending,
        heldReshape: computeStagedHeldTopologyReshape({
            lifecycleState: group.lifecycleState,
            state: reshapeGate,
            bounds: authority.reshapeBounds
        }),
        pendingPresenceSummaryWorkCount,
        maxFormationAttempts: policy === null ? null : policy.activation.maxFormationAttempts,
        condition: status.condition,
        remediation: status.remediation,
        coverageBasisLayoutIdentity: status.coverageBasisLayoutIdentity,
        causalRevision: authority.group.causalRevision
    };
}

interface GroupFormationViewInputs {
    readonly authority: GroupTopologyPlanningAuthority;
    readonly view: GroupTopologyManagementView;
    readonly policy: GroupLifecyclePolicy | null;
    readonly layoutStale: boolean;
    readonly reshapeGate: TopologyReshapeGateState | null;
    readonly pendingPresenceSummaryWorkCount: number;
}

async function readFormationViewInputs(
    groupRef: GroupRef,
    snapshot: GroupSnapshot,
    deps: ReadGroupFormationViewDependencies
): Promise<GroupFormationViewInputs> {
    // The gate is read before the planned slot, so a release committed in between is stated as still held, never
    // as nothing held on the old layout.
    const storedReshapeGate = await deps.reshapeGates.readTopologyReshapeGate(groupRef);
    const [authority, view] = await Promise.all([
        deps.topologyPlanning.readTopologyPlanningAuthority({
            groupRef,
            knownGroup: snapshot
        }),
        deps.topologyQuery.readTopologyView(groupRef)
    ]);
    // Counted after the planning snapshot: a row is written in the same transaction as the revision it follows, so a
    // revision the snapshot states has its summary row visible to this count unless the queue has settled it.
    const [policyRead, layoutStale, pendingPresenceSummaryWorkCount] = await Promise.all([
        deps.readLifecyclePolicy(groupRef),
        readLayoutStale({ groupRef, authority, planned: view.snapshot, deps }),
        deps.readPendingPresenceSummaryWorkCount(groupRef)
    ]);
    return {
        authority,
        view,
        // One resolution for every field the policy answers: a corrupt stored
        // policy resolves no manager, no budget and no coverage thresholds, so
        // the whole surface fails closed together rather than per field.
        policy: toReadGroupLifecyclePolicy(policyRead),
        layoutStale,
        reshapeGate: storedReshapeGate?.state ?? null,
        pendingPresenceSummaryWorkCount
    };
}

interface ComputeActivationStatusInput {
    readonly group: Group;
    readonly policy: GroupLifecyclePolicy | null;
    readonly planned: RallarOverlayTopologySnapshot | null;
    readonly accepted: RallarOverlayTopologySnapshot | null;
    readonly authority: GroupTopologyPlanningAuthority;
    readonly layoutStale: boolean;
    readonly replanQueued: boolean;
}

function toActivationStatusInput(inputs: GroupFormationViewInputs): ComputeActivationStatusInput {
    return {
        group: inputs.authority.group.group,
        policy: inputs.policy,
        planned: inputs.view.snapshot,
        accepted: inputs.view.acceptedSnapshot,
        authority: inputs.authority,
        layoutStale: inputs.layoutStale,
        replanQueued: inputs.view.pending !== null
    };
}

interface GroupFormationViewActivation {
    readonly condition: GroupActivationCondition;
    readonly remediation: GroupActivationRemediation;
    readonly coverageBasisLayoutIdentity: GroupLayoutIdentity | null;
}

/**
 * Both axes at this read (product decision 30). An unreadable policy carries
 * no thresholds and no budget, so it reports no coverage and hands a stale
 * layout to the application -- the same fail-closed answer the manager
 * resolution gives, and the honest one, because a corrupt policy is also what
 * stops the automation from replanning.
 */
function computeActivationStatus(input: ComputeActivationStatusInput): GroupFormationViewActivation {
    const { group, policy, layoutStale, replanQueued } = input;
    const business = resolveGroupBusinessLiveness(group, input.authority.nowEpochMs);
    const basisSnapshot = resolveCoverageBasisSnapshot(input);
    const attemptBudgetExhausted = policy !== null && isFormationAttemptBudgetExhausted({
        activation: policy.activation,
        formationAttemptCount: group.formationAttemptCount
    });
    const basisIdentity = resolveCoverageBasisIdentity(input);
    return {
        // The stored condition wins whenever it still describes this series:
        // it is the only one a dwell clock has observed, so it is the only one
        // that can say `degraded`. A status from a spent epoch or a replaced
        // basis describes a layout the group has moved past, so the read falls
        // back to what it can derive now rather than publishing a stale band.
        condition: resolveStoredCondition(group, basisIdentity) ??
            computeGroupActivationCondition({
                business,
                lifecycleState: group.lifecycleState,
                attemptBudgetExhausted,
                coverage: toCoverageObservation(policy, basisSnapshot, input.authority)
            }),
        remediation: resolveGroupActivationRemediation({
            business,
            lifecycleState: group.lifecycleState,
            attemptBudgetExhausted,
            replanning: policy?.topology.replanning ?? 'corrupt',
            layoutStale,
            replanQueued
        }),
        coverageBasisLayoutIdentity: basisIdentity
    };
}

/**
 * The condition the writer confirmed, when it still describes the series the
 * group is in now. Product decision 3 persists and pushes this axis, so a
 * read that recomputed it would give one fact two owners -- and the derived
 * one cannot reach `degraded` at all, because no clock has observed it.
 *
 * The series is the basis *and* the epoch (product decision 33). Comparing
 * the basis alone is not enough: a hold-landing `reconfigure` from `active`
 * advances the epoch while retaining the accepted layout identity, so the
 * band from the spent series would otherwise be published under the new one.
 */
function resolveStoredCondition(
    group: Group,
    basisIdentity: GroupLayoutIdentity | null
): GroupActivationCondition | null {
    const stored: GroupActivationStatus | null = group.activationStatus;
    if (stored === null || basisIdentity === null) {
        return null;
    }
    return isSameGroupActivationSeries(stored, {
            formationEpoch: group.formationEpoch,
            coverageBasisLayoutIdentity: basisIdentity
        })
        ? stored.condition
        : null;
}

/** The basis identity, whether or not its snapshot is loaded here. */
function resolveCoverageBasisIdentity(input: ComputeActivationStatusInput): GroupLayoutIdentity | null {
    if (input.policy === null) {
        return null;
    }
    return resolveCoverageBasisLayoutIdentity({
        lifecycleState: input.group.lifecycleState,
        accepted: input.group.acceptedLayoutIdentity ?? undefined,
        plannedCandidate: isActiveLayoutSnapshot(input.planned)
            ? toGroupLayoutIdentity(input.planned)
            : undefined
    }) ?? null;
}

/**
 * The loaded snapshot the basis names. The condition is measured on that
 * snapshot or not at all: measuring the planned slot while naming the accepted
 * layout reports a number about a layout the group is not carrying traffic on,
 * which a held candidate makes routine. A layout that is not `active` is a
 * tombstone whose empty edge set reads as trivially complete, so it is neither
 * a basis nor a measurement subject -- the criterion path refuses one for the
 * same reason.
 */
function resolveCoverageBasisSnapshot(
    input: ComputeActivationStatusInput
): RallarOverlayTopologySnapshot | undefined {
    const basis = resolveCoverageBasisIdentity(input);
    if (basis === null) {
        return undefined;
    }
    return [input.accepted, input.planned]
        .filter(isActiveLayoutSnapshot)
        .find((snapshot) => isSameGroupLayoutIdentity(toGroupLayoutIdentity(snapshot), basis));
}

function isActiveLayoutSnapshot(
    snapshot: RallarOverlayTopologySnapshot | null
): snapshot is RallarOverlayTopologySnapshot {
    return snapshot !== null && snapshot.state === 'active';
}

/**
 * `dwellSatisfied` is false at every read: the dwell clock belongs to the
 * status writer, so `degraded` and the dwell-held `failed` band are not
 * reported until that slice lands (implementation decision I36).
 */
function toCoverageObservation(
    policy: GroupLifecyclePolicy | null,
    basisSnapshot: RallarOverlayTopologySnapshot | undefined,
    authority: GroupTopologyPlanningAuthority
): GroupCoverageObservation | undefined {
    if (policy === null || basisSnapshot === undefined) {
        return undefined;
    }
    return {
        coverageRate: computeGroupFormationReading({
            planned: basisSnapshot,
            rttMeasurements: authority.rttMeasurements,
            nowEpochMs: authority.nowEpochMs
        }).readiness.observedRate,
        successRate: policy.activation.successRate,
        minimumViableRate: policy.activation.minimumViableRate,
        dwellSatisfied: false
    };
}

interface ReadLayoutStaleInput {
    readonly groupRef: GroupRef;
    readonly authority: GroupTopologyPlanningAuthority;
    readonly planned: RallarOverlayTopologySnapshot | null;
    readonly deps: ReadGroupFormationViewDependencies;
}

async function readLayoutStale({ groupRef, authority, planned, deps }: ReadLayoutStaleInput): Promise<boolean> {
    const acceptedIdentity = authority.group.group.acceptedLayoutIdentity;
    if (acceptedIdentity === null) {
        return false;
    }
    return computeLayoutStale({
        acceptedIdentity,
        plannedIdentity: planned === null ? null : toGroupLayoutIdentity(planned),
        plannedFingerprint: await deps.readPlannedLayoutFingerprint(groupRef),
        planningAuthorityFingerprint: computeAuthorityTopologyInputFingerprint(authority)
    });
}

function toFormationReadiness(
    planned: RallarOverlayTopologySnapshot | null,
    authority: GroupTopologyPlanningAuthority
): GroupFormationReadiness {
    return planned === null
        ? { plannedEdgeCount: 0, observedEdgeCount: 0, observedRate: 1 }
        : computeGroupFormationReading({
            planned,
            rttMeasurements: authority.rttMeasurements,
            nowEpochMs: authority.nowEpochMs
        }).readiness;
}

function resolveManagerPrincipalIds(
    groupRef: GroupRef,
    authority: GroupTopologyPlanningAuthority,
    policy: GroupLifecyclePolicy | null
): readonly string[] {
    if (policy === null) {
        // Fail closed: an unreadable stored policy must not resolve authority.
        return [];
    }
    const group = authority.group.group;
    return resolveGroupLifecycleManagers({
        manager: policy.manager,
        ownerPrincipalId: group.ownerPrincipalId,
        formationElectorate: group.formationElectorate,
        formationEpoch: group.formationEpoch,
        groupKey: toGroupLifecycleElectionKey(groupRef),
        activePrincipalIds: new Set(
            authority.group.members
                .filter((member) => member.status === 'active' && member.role !== 'spectator')
                .map((member) => member.principalId)
        ),
        rankByPrincipalId: null
    });
}
