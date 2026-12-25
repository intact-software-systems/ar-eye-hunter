import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type {
    GroupLifecycleState,
    GroupTopologyReplanningMode
} from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { resolveGroupTopologyWorkDisposition } from '@shared/api/group-lifecycle/resolve-group-topology-work-disposition.ts';
import type { Group } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import type { GroupLifecyclePolicyRead } from '../../group-state/persistence/group-lifecycle-policy-repository.ts';
import { isGroupAggregateTopologyActiveAt } from './select-group-topology-planning-snapshot.ts';

/**
 * Who asked for this topology work: `automatic` is the machinery's own
 * follow-up — coalesced membership deltas, including the lifecycle
 * transitions' presence-summary follow-ups, plus RTT refreshes and
 * reconcile sweeps; `commanded` carries an application or operator intent
 * (the reconfigure family) or a session's drain, whose relay waits on the
 * layout without it. `reconfigureGroup` and the drain mark their own follow-up
 * commanded; the remaining lifecycle transitions ride the automatic channel
 * deliberately, so a `commanded` replanning policy holds their work (C7).
 */
export type TopologyWorkOrigin = 'automatic' | 'commanded';

/** The replanning mode as read: an unreadable policy is its own input. */
export type GroupTopologyReplanningRead = GroupTopologyReplanningMode | 'corrupt';

export type TopologyPlanAction = 'plan' | 'publish-removal' | 'freeze';

/**
 * Exactly the `follow-replanning-policy` disposition row consults the
 * stored replanning mode, so this is the one gate for paying the policy
 * read — spelled off the registry so the two cannot drift.
 */
export function consultsReplanningPolicy(lifecycleState: GroupLifecycleState): boolean {
    return resolveGroupTopologyWorkDisposition(lifecycleState) === 'follow-replanning-policy';
}

/**
 * The stored policy folded to the resolver's input, owned once: a group
 * with no stored policy follows the default preset's mode, and an
 * unreadable policy stays its own input so the resolver can fail
 * automatic replanning closed.
 */
export function toGroupTopologyReplanningRead(read: GroupLifecyclePolicyRead): GroupTopologyReplanningRead {
    if (read.status === 'corrupt') {
        return 'corrupt';
    }
    return read.status === 'present'
        ? read.policy.topology.replanning
        : createDefaultGroupLifecyclePolicy().topology.replanning;
}

export interface ResolveTopologyPlanActionInput {
    readonly lifecycleState: GroupLifecycleState;
    readonly replanning: GroupTopologyReplanningRead;
    readonly workOrigin: TopologyWorkOrigin;
    readonly previous: RallarOverlayTopologySnapshot | undefined;
}

/**
 * The total stage-keyed planning gate (plan slice 4b, C6): every topology
 * write path resolves one of three actions from the stage disposition.
 * `freeze` is replacement suppression, never establishment suppression — a
 * group whose planned slot is absent or tombstoned may always produce its
 * first layout (today's phased flow plans while already `connecting`, and
 * the formation deadline evaluates that plan), so only an active planned
 * row freezes. `active` follows the replanning policy: `commanded` holds
 * automatic work (the layout moves only on an application command, product
 * decision 2's table) and an unreadable policy fails automatic replanning
 * closed the same way; `auto` and `debounced` both plan and differ only in
 * the replan window (`resolveTopologyReplanWindow`, product decision 31).
 */
export function resolveTopologyPlanAction(input: ResolveTopologyPlanActionInput): TopologyPlanAction {
    const disposition = resolveGroupTopologyWorkDisposition(input.lifecycleState);
    if (disposition === 'publish-removal' || disposition === 'plan') {
        return disposition;
    }
    if (input.previous?.state !== 'active') {
        return 'plan';
    }
    if (disposition === 'freeze') {
        return 'freeze';
    }
    disposition satisfies 'follow-replanning-policy';
    return holdsAutomaticReplanning(input.replanning) && input.workOrigin === 'automatic' ? 'freeze' : 'plan';
}

/** Whether the room keeps a stored layout whatever automatic work finds: by its stage, or by its replanning mode. */
export function holdsLayoutAgainstAutomaticWork(
    lifecycleState: GroupLifecycleState,
    replanning: GroupTopologyReplanningRead
): boolean {
    const disposition = resolveGroupTopologyWorkDisposition(lifecycleState);
    return disposition === 'follow-replanning-policy' ? holdsAutomaticReplanning(replanning) : disposition !== 'plan';
}

function holdsAutomaticReplanning(replanning: GroupTopologyReplanningRead): boolean {
    return replanning === 'commanded' || replanning === 'corrupt';
}

export type TopologyReplanEnqueue = 'enqueue' | 'held-by-policy';

/** The stored facts the enqueue gate consults, read only when `consultsTopologyReplanPolicy` says so. */
export type TopologyReplanPolicyFacts =
    | Readonly<{ consulted: false; }>
    | Readonly<{
        consulted: true;
        lifecyclePolicy: GroupLifecyclePolicyRead;
        /** The stored planned slot; null before the first layout. */
        plannedLayout: RallarOverlayTopologySnapshot | null;
    }>;

export interface TopologyReplanEnqueueFacts {
    readonly group: Group;
    readonly nowEpochMs: number;
    readonly workOrigin: TopologyWorkOrigin;
    /** A queued coalesced row this delta would merge into instead of minting new work. */
    readonly mergeableHeadRow: boolean;
}

export interface ResolveTopologyReplanEnqueueInput extends TopologyReplanEnqueueFacts {
    readonly policyFacts: TopologyReplanPolicyFacts;
}

/**
 * Whether the presence-summary path needs the stored policy and planned slot
 * at all: an inactive group publishes its removal whatever the policy says,
 * and only the stage that follows the replanning policy consults it — for
 * the hold decision and for the replan window (product decision 31).
 */
export function consultsTopologyReplanPolicy(facts: TopologyReplanEnqueueFacts): boolean {
    return isGroupAggregateTopologyActiveAt(facts.group, facts.nowEpochMs) &&
        consultsReplanningPolicy(facts.group.lifecycleState);
}

/**
 * The enqueue-side twin of `resolveTopologyPlanAction` (product decision 2's
 * table, plan slice 10a): the automatic follow-up the planner would freeze is
 * held before it is queued, so `pending` never reports a replan the policy
 * forbids and no frozen cycle is paid for. The decision is the planner's own,
 * taken on the same stored facts; the planner's freeze stays authoritative
 * for every path that still reaches it.
 */
export function resolveTopologyReplanEnqueue(input: ResolveTopologyReplanEnqueueInput): TopologyReplanEnqueue {
    if (!consultsTopologyReplanPolicy(input)) {
        return 'enqueue';
    }
    if (!input.policyFacts.consulted) {
        throw new Error('Topology replan enqueue needs the stored policy facts for this group');
    }
    // A delta with a queued row to merge into keeps merging, and commanded-origin
    // work always runs; only fresh automatic work can be held.
    if (input.mergeableHeadRow || input.workOrigin === 'commanded') {
        return 'enqueue';
    }
    const { lifecyclePolicy, plannedLayout } = input.policyFacts;
    const action = resolveTopologyPlanAction({
        lifecycleState: input.group.lifecycleState,
        replanning: toGroupTopologyReplanningRead(lifecyclePolicy),
        workOrigin: input.workOrigin,
        previous: plannedLayout ?? undefined
    });
    return action === 'freeze' ? 'held-by-policy' : 'enqueue';
}
