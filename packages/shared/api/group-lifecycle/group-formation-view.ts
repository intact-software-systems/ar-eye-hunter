import type { PendingTopologyReplan } from '../graph-topology-management-types.ts';
import type { GroupRef, GroupStateCausalRevision } from '../group-types.ts';
import type { HeldTopologyReshape } from '../topology-plan/topology-reshape-gate.ts';
import type {
    GroupActivationCondition,
    GroupActivationRemediation
} from './activation-status/compute-group-activation-condition.ts';
import type { GroupFormationReadiness } from './activation-status/compute-group-formation-reading.ts';
import type { GroupLayoutIdentity } from './group-layout-identity.ts';
import type { GroupFormationOutcome, GroupLifecycleState } from './group-lifecycle-policy.ts';

/**
 * The formation read surface: enough for an application to explain the group
 * to a user -- authoritative intent beside derived observation. The readiness
 * fraction is computed at read time and never stored; `lastFormationOutcome`
 * is the recorded decision from the criterion's last evaluation.
 */
export type GroupFormationView = Readonly<{
    groupRef: GroupRef;
    lifecycleState: GroupLifecycleState;
    formationEpoch: number;
    formationAttemptCount: number;
    lastFormationOutcome: GroupFormationOutcome | null;
    establishmentStartedAtEpochMs: number | null;
    readiness: GroupFormationReadiness;
    /**
     * The managers resolved from the policy and the epoch-pinned electorate at
     * read time -- who may command manager-gated actions right now. Empty when
     * the policy selects none or no candidate survives the liveness filter.
     */
    managerPrincipalIds: readonly string[];
    /**
     * Product decision 11's latched obligation: the accepted layout no longer
     * matches the planning authority's topology inputs. A temporary topology
     * override is part of those inputs, so its expiry can raise this on
     * wall-clock time alone.
     */
    layoutStale: boolean;
    /**
     * The transient half: a group-revision replan of this group is queued —
     * the coalesced head, a replan parked behind a settled head, an explicit
     * reconfigure or a topology-config write; null when none is. RTT-refresh
     * work is not reported. `dueAtEpochMs` is the earliest due coalesced row's,
     * not a bound on when the room settles, and null for a per-command or
     * undecodable row. `generation` is that row's own coalescing count: the
     * head's counts every merge into it, a parked replan starts at 1, so it is
     * not comparable across reads.
     */
    pending: PendingTopologyReplan | null;
    /**
     * The reshape the room's gate holds: null unless the stage follows the replanning policy and the stored gate
     * wants a reason. The gate opening is not the reshape, which follows at the next work that plans the room.
     */
    heldReshape: HeldTopologyReshape | null;
    /**
     * How many of the group's presence-summary work rows the queue will still attempt — waiting, in a retry's backoff
     * or executing — counted at this read, after the snapshot `causalRevision` names. Zero means no presence-summary
     * work of a write up to that revision is still queued; the deltas that work wrote may still be in delivery. A row
     * that exhausted its attempts or expired is no longer queued, so it is not counted.
     */
    pendingPresenceSummaryWorkCount: number;
    /**
     * The attempt budget the series is spending, so an application can explain
     * `formation-attempts-exhausted` (product decision 39). The numerator is
     * `formationAttemptCount`; the attempt that reaches this parks the group.
     * Null when the stored policy is unreadable, which is also when no manager
     * resolves -- the read surface claims nothing it cannot read.
     */
    maxFormationAttempts: number | null;
    /**
     * The observed condition of the layout carrying traffic (product decision
     * 30). Reported from the stored status whenever that status still
     * describes the current series, because the dwell-held bands -- `degraded`
     * and below-floor `failed` -- exist only where a clock has observed them.
     * A read with no stored status for this basis derives what it can, which
     * is every band except those two.
     */
    condition: GroupActivationCondition;
    /** Whose move it is, naming only work the server performs. */
    remediation: GroupActivationRemediation;
    /**
     * The layout the condition is measured against: the accepted one whenever
     * one exists, and before first activation the frozen planned candidate
     * being dialed. Null when no layout carries traffic or is being dialed,
     * and null whenever the stored policy is unreadable. A parked group keeps
     * the identity of the layout its spent series ran on, so a non-null basis
     * is not itself a claim that traffic is flowing.
     */
    coverageBasisLayoutIdentity: GroupLayoutIdentity | null;
    /**
     * The group's causal revision of the snapshot `layoutStale` and
     * `condition` were derived from. `pending` and the planned and accepted
     * slots come from a topology read made beside it, so this is not a
     * version of `pending`.
     */
    causalRevision: GroupStateCausalRevision;
}>;
