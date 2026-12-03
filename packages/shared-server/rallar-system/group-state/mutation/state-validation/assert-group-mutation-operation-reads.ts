import { serializeCanonicalJson } from '@shared/encoding/canonical-json.ts';

import { requireNonEmptyString, requireOneOf } from '../../group-state-validation-primitives.ts';
import { validateStoredMember } from '../../persistence/validate-persisted-group.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';
import {
    readsAcceptedLayoutRow,
    readsGroupActiveMemberPrincipalIds,
    readsGroupActiveMembers,
    readsGroupLifecyclePolicy,
    readsPlannedLayoutRow
} from '../read/group-mutation-read-scope.ts';

export function assertGroupMutationOperationReads(
    read: GroupMutationRead,
    command: GroupMutationCommand
): void {
    assertConnectTriggerRead(read, command);
    assertLifecyclePolicyRead(read, command);
    assertActiveMembersRead(read, command);
    assertActiveMemberPrincipalIdsRead(read, command);
    assertPlannedLayoutIdentityRead(read, command);
}

/**
 * Each layout row is read exactly for the commands its read-scope rule names; null stays legal there because the reader
 * may find no stored row.
 */
function assertPlannedLayoutIdentityRead(
    read: GroupMutationRead,
    command: GroupMutationCommand
): void {
    if (!readsPlannedLayoutRow(command) && read.plannedLayoutRow !== null) {
        throw new TypeError('Group mutation read carries a planned layout for a command that does not read it');
    }
    if (!readsAcceptedLayoutRow(command) && read.acceptedLayoutRow !== null) {
        throw new TypeError('Group mutation read carries an accepted layout for a command that does not read it');
    }
}

/**
 * The policy read is loaded exactly for the operations whose compute
 * consults the stored policy — the read path and this validator share one
 * owner, so a one-sided edit cannot leave the read missing or unexpected.
 */
function assertLifecyclePolicyRead(
    read: GroupMutationRead,
    command: GroupMutationCommand
): void {
    if (readsGroupLifecyclePolicy(command)) {
        if (read.lifecyclePolicy === null) {
            throw new TypeError('Group mutation read is missing the lifecycle policy read');
        }
        requireOneOf(
            read.lifecyclePolicy.status,
            ['absent', 'present', 'corrupt'],
            'Group mutation lifecycle policy status'
        );
        return;
    }
    if (read.lifecyclePolicy !== null) {
        throw new TypeError('Group mutation read must not carry a lifecycle policy for this operation');
    }
}

/** Validate complete member facts even when compute does not need a separate electorate. */
function assertActiveMembersRead(read: GroupMutationRead, command: GroupMutationCommand): void {
    if (!readsGroupActiveMembers(command.operation)) {
        if (read.activeMembers !== null) {
            throw new TypeError('Group mutation read must not carry active members for this operation');
        }
        return;
    }
    if (!Array.isArray(read.activeMembers)) {
        throw new TypeError('Group mutation read is missing the active member rows');
    }
    const principalIds = new Set<string>();
    for (const member of read.activeMembers) {
        validateStoredMember(member, command.aggregateRef, 'Active roster member');
        if (principalIds.has(member.principalId)) {
            throw new TypeError('Active roster contains a duplicate principal');
        }
        principalIds.add(member.principalId);
        if (member.status !== 'active') {
            throw new TypeError('Active roster contains an inactive member');
        }
    }
}

function assertActiveMemberPrincipalIdsRead(
    read: GroupMutationRead,
    command: GroupMutationCommand
): void {
    if (!readsGroupActiveMemberPrincipalIds(command.operation)) {
        if (read.activeMemberPrincipalIds !== null) {
            throw new TypeError('Group mutation read must not carry active member principal ids for this operation');
        }
        return;
    }
    if (!Array.isArray(read.activeMemberPrincipalIds) || read.activeMembers === null) {
        throw new TypeError('Group mutation read is missing the active member principal ids');
    }
    const players = read.activeMembers.filter((member) => member.role !== 'spectator').map((member) =>
        member.principalId
    ).sort();
    if (serializeCanonicalJson(players) !== serializeCanonicalJson(read.activeMemberPrincipalIds)) {
        throw new TypeError('Active roster player identities differ from the member rows');
    }
    for (const principalId of read.activeMemberPrincipalIds) {
        requireNonEmptyString(principalId, 'Group mutation active member principal id');
    }
}

function assertConnectTriggerRead(read: GroupMutationRead, command: GroupMutationCommand): void {
    const row = read.connectTriggerLatch;
    if (row === null) {
        return;
    }
    if (
        command.operation !== 'connectGroup' || command.input.connectTriggerGeneration === null ||
        row.latch.triggerGeneration !== command.input.connectTriggerGeneration ||
        row.latch.formationEpoch !== command.input.expectedFormationEpoch ||
        serializeCanonicalJson(row.latch.groupRef) !== serializeCanonicalJson(command.aggregateRef) ||
        (row.latch.state !== 'awaiting-publication' && row.latch.state !== 'consumed') ||
        !Number.isSafeInteger(row.revision) || row.revision < 0
    ) {
        throw new TypeError('Group connect trigger read differs from command identity');
    }
}
