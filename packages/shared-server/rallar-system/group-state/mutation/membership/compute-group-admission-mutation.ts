import { computeGroupAdmissionDecision } from '@shared/api/group-lifecycle/compute-group-admission-decision.ts';
import type { GroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { countGroupPlayers } from '@shared/api/group-spectating.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { canActivateGroupMember, canDecideGroupAdmission } from '../../policy/group-membership-admission-policy.ts';
import { GroupPolicyDeniedError, type GroupPolicyActor } from '../../policy/group-policy-result.ts';

import { assertAllowed, toPolicySnapshot } from '../aggregate/group-aggregate-mutation-policy.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../group-mutation-contracts.ts';
import { GroupMutationRejectedError } from '../group-mutation-contracts.ts';
import { auditStamp, noOp, requireGroup } from '../group-mutation-result.ts';
import { computeGroupMembershipWrite } from '../write/compute-group-membership-write.ts';
import { transitionGroupMemberLifecycle } from './transition-group-member-lifecycle.ts';

interface ResolveAdmittedMemberStatusInput {
    readonly verifiedInvitation?: boolean;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly existing: GroupMember | undefined;
}

/**
 * The landing status for a join that already passed `canJoinGroup` (plan
 * decision 5.1): under `manager-approval` an uninvited join parks as
 * `pending`; an unexpired invite is the group's consent and completes to
 * `active`. Closed modes and the admission windows deny here as typed policy
 * denials. Both join surfaces — the join command and self-upsert activation —
 * resolve through this one function.
 */
export function resolveAdmittedMemberStatus(
    input: ResolveAdmittedMemberStatusInput
): 'active' | 'pending' {
    if (input.read.group === null) {
        throw new GroupMutationRejectedError('Group not found');
    }
    const group = input.read.group.value;
    const policy = requireReadableLifecyclePolicy(input.read);
    const decision = computeGroupAdmissionDecision({
        admission: policy.admission,
        lifecycleState: group.lifecycleState,
        activeMemberCount: countGroupPlayers(toPolicySnapshot(input.read, group, input.facts.attemptAtEpochMs)),
        invited: input.verifiedInvitation === true || isUnexpiredInvite(input.existing, input.facts.attemptAtEpochMs),
        nowEpochMs: input.facts.attemptAtEpochMs
    });
    if (decision.kind === 'deny') {
        throw new GroupPolicyDeniedError(decision.denial);
    }
    return decision.kind === 'park' ? 'pending' : 'active';
}

export function computeGrantGroupAdmission(
    command: Extract<GroupMutationCommand, { targetPrincipalId: string; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    requireGroup(read, command.aggregateRef);
    const policy = requireReadableLifecyclePolicy(read);
    const snapshot = toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs);
    assertAllowed(
        canDecideGroupAdmission({
            snapshot,
            actor: toCommandActor(command),
            policy,
            activeMemberPrincipalIds: requireAdmissionRoster(read),
            nowEpochMs: facts.attemptAtEpochMs
        })
    );
    const existing = read.targetMember ?? undefined;
    if (existing?.status === 'active') {
        return noOp(command, read, facts);
    }
    if (existing?.status !== 'pending') {
        throw new GroupMutationRejectedError(
            `No pending admission for group member: ${command.targetPrincipalId}`
        );
    }
    assertGroupAdmissionAllowed({ snapshot, targetPrincipalId: command.targetPrincipalId, read, facts });
    const audit = auditStamp(command, facts, command.input.actorPrincipalId ?? undefined);
    return computeGroupMembershipWrite({
        command,
        read,
        facts,
        members: [transitionGroupMemberLifecycle({ ...existing, updated: audit }, 'active', audit)],
        eventType: 'member-joined',
        publicationGrantEffects: [],
        subscriptionEffects: []
    });
}

interface GroupAdmissionCheck {
    readonly snapshot: GroupSnapshot;
    readonly targetPrincipalId: string;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
}

/** Approval and a verified invitation both need the current seat and admission windows. */
export function assertGroupAdmissionAllowed({ snapshot, targetPrincipalId, read, facts }: GroupAdmissionCheck): void {
    assertAllowed(
        canActivateGroupMember({
            snapshot,
            targetPrincipalId,
            nowEpochMs: facts.attemptAtEpochMs,
            capacity: facts.capacity,
            sessionReservations: read.sessionReservations?.value
        })
    );
    assertGroupAdmissionWindowsOpen(read, facts, snapshot);
}

export function computeDeclineGroupAdmission(
    command: Extract<GroupMutationCommand, { targetPrincipalId: string; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    requireGroup(read, command.aggregateRef);
    const policy = requireReadableLifecyclePolicy(read);
    assertAllowed(
        canDecideGroupAdmission({
            snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
            actor: toCommandActor(command),
            policy,
            activeMemberPrincipalIds: requireAdmissionRoster(read),
            nowEpochMs: facts.attemptAtEpochMs
        })
    );
    const existing = read.targetMember ?? undefined;
    // Decline mirrors invite revoke: the parked row lands `left`, so the
    // principal may re-request; `banned` remains the keep-out tool.
    if (existing?.status !== 'pending') {
        return noOp(command, read, facts);
    }
    const audit = auditStamp(command, facts, command.input.actorPrincipalId ?? undefined);
    return computeGroupMembershipWrite({
        command,
        read,
        facts,
        members: [transitionGroupMemberLifecycle({ ...existing, updated: audit }, 'left', audit)],
        eventType: 'member-left',
        publicationGrantEffects: [],
        subscriptionEffects: []
    });
}

/**
 * The window constraints bind on every path that lands a member `active`
 * from a non-active status — grant, invite acceptance, and governance
 * activation alike (plan decision 5.2). `invited: true` is the group's
 * consent, so only the windows and the closed mode can deny here.
 */
export function assertGroupAdmissionWindowsOpen(
    read: GroupMutationRead,
    facts: GroupMutationFacts,
    snapshot?: GroupSnapshot
): void {
    if (read.group === null) {
        throw new GroupMutationRejectedError('Group not found');
    }
    const policy = requireReadableLifecyclePolicy(read);
    const decision = computeGroupAdmissionDecision({
        admission: policy.admission,
        lifecycleState: read.group.value.lifecycleState,
        activeMemberCount: countGroupPlayers(
            snapshot ?? toPolicySnapshot(read, read.group.value, facts.attemptAtEpochMs)
        ),
        invited: true,
        nowEpochMs: facts.attemptAtEpochMs
    });
    if (decision.kind === 'deny') {
        throw new GroupPolicyDeniedError(decision.denial);
    }
}

function requireReadableLifecyclePolicy(read: GroupMutationRead): GroupLifecyclePolicy {
    if (read.lifecyclePolicy === null) {
        throw new TypeError('Admission compute requires the lifecycle policy read');
    }
    if (read.lifecyclePolicy.status !== 'present') {
        // Fail closed: an unreadable stored policy must not read as permissive.
        throw new GroupMutationRejectedError(
            `Group lifecycle policy is unreadable: ${
                read.lifecyclePolicy.status === 'corrupt'
                    ? read.lifecyclePolicy.reason
                    : 'Group lifecycle policy is missing'
            }`
        );
    }
    return read.lifecyclePolicy.policy;
}

function requireAdmissionRoster(read: GroupMutationRead): readonly string[] {
    if (read.activeMemberPrincipalIds === null) {
        throw new TypeError('Admission decision compute requires the roster read');
    }
    return read.activeMemberPrincipalIds;
}

function isUnexpiredInvite(existing: GroupMember | undefined, nowEpochMs: number): boolean {
    return (
        existing?.status === 'invited' &&
        (existing.invitationExpiresAtEpochMs === null ||
            existing.invitationExpiresAtEpochMs > nowEpochMs)
    );
}

function toCommandActor(
    command: Extract<GroupMutationCommand, { targetPrincipalId: string; }>
): GroupPolicyActor {
    return {
        principalId: command.input.actorPrincipalId ?? undefined,
        sessionId: command.input.actorSessionId ?? undefined
    };
}
