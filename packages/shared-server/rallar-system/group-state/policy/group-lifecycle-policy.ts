import type { GroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupLifecycleTransition } from '@shared/api/group-lifecycle/group-lifecycle-transitions.ts';
import {
    computeGroupLifecycleTransition,
    denyExhaustedFormationSeries
} from '@shared/api/group-lifecycle/group-lifecycle-transitions.ts';
import type { GroupPolicyDenied, GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import type { Group, GroupSnapshot } from '@shared/api/group-types.ts';
import { denyUnlessGroupLifecycleManager } from './group-lifecycle-manager-policy.ts';
import {
    denyUnlessActiveGroupMember,
    findActorGroupMember,
    isActiveGroupOwnerOrAdmin,
    requireActiveGroup
} from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED, type GroupPolicyActor } from './group-policy-result.ts';

export interface CanMutateActiveGroupInput {
    readonly group: Group;
    readonly nowEpochMs?: number;
}

export interface IsGroupPurgeDueInput {
    readonly group: Pick<Group, 'purgeAfterEpochMs'>;
    readonly nowEpochMs: number;
}

export interface CanChangeGroupLifecycleInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly targetStatus: Group['status'];
}

/**
 * Product decision 12: one initiator policy governs every application-facing
 * group-authority command. The transitions add the state machine on top; the
 * transport valve (product decision 25) has nothing to add and uses this
 * input as it stands.
 */
export interface CanCommandGroupAuthorityInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly policy: GroupLifecyclePolicy;
    readonly activeMemberPrincipalIds: readonly string[];
}

export interface CanCommandGroupLifecycleTransitionInput extends CanCommandGroupAuthorityInput {
    readonly transition: GroupLifecycleTransition;
}

export function canMutateActiveGroup(input: CanMutateActiveGroupInput): GroupPolicyResult {
    return requireActiveGroup(input.group, input.nowEpochMs) ?? GROUP_POLICY_ALLOWED;
}

/** Refused on a create and on an update that changes it. */
export const PAST_PURGE_TIME_MESSAGE = 'A purge time must be in the future.';

export function isGroupPurgeDue(input: IsGroupPurgeDueInput): boolean {
    return input.group.purgeAfterEpochMs !== null &&
        input.group.purgeAfterEpochMs <= input.nowEpochMs;
}

export function canChangeGroupLifecycle(
    input: CanChangeGroupLifecycleInput
): GroupPolicyResult {
    return isActiveGroupOwnerOrAdmin(findActorGroupMember(input.snapshot, input.actor))
        ? GROUP_POLICY_ALLOWED
        : denyGroupPolicy(
            'forbidden-role',
            'Only active group owners/admins can change group lifecycle.'
        );
}

export function canCommandGroupAuthority(
    input: CanCommandGroupAuthorityInput
): GroupPolicyResult {
    const member = findActorGroupMember(input.snapshot, input.actor);
    if (member?.role === 'spectator') {
        return denyGroupPolicy('forbidden-role', 'Spectators cannot command group authority.');
    }
    const blocked = denyUnlessActiveGroupMember(member);
    if (blocked) {
        return blocked;
    }
    return denyForGroupAuthorityInitiator(input) ?? GROUP_POLICY_ALLOWED;
}

export function canCommandGroupLifecycleTransition(
    input: CanCommandGroupLifecycleTransitionInput
): GroupPolicyResult {
    const authority = canCommandGroupAuthority(input);
    if (!authority.allowed) {
        return authority;
    }
    const transition = computeGroupLifecycleTransition({
        transition: input.transition,
        lifecycleState: input.snapshot.group.lifecycleState,
        formationEpoch: input.snapshot.group.formationEpoch
    });
    if (!transition.allowed) {
        return transition;
    }
    return denyExhaustedFormationSeries({
        transition: input.transition,
        activation: input.policy.activation,
        formationAttemptCount: input.snapshot.group.formationAttemptCount
    }) ?? GROUP_POLICY_ALLOWED;
}

function denyForGroupAuthorityInitiator(
    input: CanCommandGroupAuthorityInput
): GroupPolicyDenied | undefined {
    switch (input.policy.initiator) {
        case 'any-member':
            return isActiveGroupOwnerOrAdmin(findActorGroupMember(input.snapshot, input.actor))
                ? undefined
                : denyGroupPolicy(
                    'forbidden-role',
                    'Only the room owner or an admin can command group authority.'
                );
        case 'server-auto':
            return denyGroupPolicy(
                'forbidden-role',
                'Group authority commands are server-initiated under this policy.'
            );
        case 'manager':
            return denyUnlessGroupLifecycleManager(
                input,
                'Only the group manager can command group authority.'
            );
        default:
            return denyUnknownInitiator(input.policy.initiator);
    }
}

// A widened initiator union must add its arm above or fail closed here —
// falling off the switch would read as "no authority objection".
function denyUnknownInitiator(initiator: never): GroupPolicyDenied {
    return denyGroupPolicy(
        'forbidden-role',
        `Unknown group authority initiator policy: ${String(initiator)}.`
    );
}
