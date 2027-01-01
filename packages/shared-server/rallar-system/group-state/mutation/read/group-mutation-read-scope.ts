import {
    toPlayerTurnAlertsSelector,
    toRoomTurnAlertsSelector,
    type RoomTurnAlertsSelector
} from '../../../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import type { GroupMutationCommand } from '../group-mutation-contracts.ts';
import {
    isGroupAdmissionDecisionOperation,
    isGroupAdmissionPolicyReadOperation,
    isGroupLifecycleTransitionOperation,
    isGroupTransportOperation,
    isLayoutFencedGroupMutationCommand
} from '../group-mutation-contracts.ts';

/**
 * What each command's compute is allowed to consult. The read path loads
 * exactly this and the read validator rejects exactly the complement, so
 * both key on the same owner and a one-sided edit is impossible.
 */

/**
 * The operations whose compute consults the stored lifecycle policy: the
 * transitions and the transport commands read its initiator (product
 * decision 12's single group-authority policy), the promotion reads the
 * replanning landing, and the admission surfaces read the admission mode.
 */
export function readsGroupLifecyclePolicy(
    command: GroupMutationCommand
): boolean {
    const operation = command.operation;
    return operation === 'createGroupInvite' || operation === 'revokeGroupInvite' ||
        (command.operation === 'updateGroup' && command.input.roomLobby?.operation === 'wait') || (
            isGroupLifecycleTransitionOperation(operation) ||
            isGroupTransportOperation(operation) ||
            isGroupAdmissionPolicyReadOperation(operation) ||
            operation === 'setGroupMemberRole' || operation === 'transferGroupOwnership' ||
            operation === 'applyPlannedLayout' ||
            // The status write bands against the activation rates and reads the
            // replanning mode for its remediation axis.
            operation === 'updateGroupActivationStatus'
        );
}

/** Complete member rows support participation capacity as well as authority and electorate decisions. */
export function readsGroupActiveMembers(
    operation: GroupMutationCommand['operation']
): boolean {
    return readsGroupActiveMemberPrincipalIds(operation) ||
        isGroupAdmissionPolicyReadOperation(operation) ||
        operation === 'setGroupMemberRole' || operation === 'transferGroupOwnership' ||
        operation === 'updateGroup' || operation === 'changeGroupSession' || operation === 'settleTimeline' ||
        operation === 'removeGroupMember' || operation === 'banGroupMember' || operation === 'revokeGroupInvite';
}

/** Sorted player identities are needed only for electorate and manager decisions. */
export function readsGroupActiveMemberPrincipalIds(
    operation: GroupMutationCommand['operation']
): boolean {
    return isGroupLifecycleTransitionOperation(operation) ||
        isGroupTransportOperation(operation) ||
        isGroupAdmissionDecisionOperation(operation);
}

/**
 * True when the command's compute consults the stored planned layout row: every
 * activation reads it for the promotion effect (operator activations
 * included), a layout-fenced command reads it for its fence and
 * its commit-time re-assertion, and a `reconfigure` reads it to name the
 * candidate its connect latch supersedes (plan slice 11d). The reconfigure
 * takes no fence from it, so it adds a point read and no conflict surface —
 * and only on a commanded path that already reads the stored policy.
 */
export function readsPlannedLayoutRow(command: GroupMutationCommand): boolean {
    return command.operation === 'activateGroup' ||
        command.operation === 'resetGroupFormation' ||
        command.operation === 'reconfigureGroup' ||
        isLayoutFencedGroupMutationCommand(command);
}

/**
 * The accepted row is read by the commands that can promote, and by a presence drain, which marks only a session that
 * relays in it (ruling 8 of 2026-12-02). A fenced command that never promotes (connect, decision 42) consults the
 * planned row alone, so it does not pay for a slot it cannot consult. The drain takes no fence from the row: a promotion
 * between its read and its write leaves at most a drain of a session that relayed a moment before.
 */
export function readsAcceptedLayoutRow(command: GroupMutationCommand): boolean {
    return command.operation === 'activateGroup' ||
        command.operation === 'applyPlannedLayout' ||
        command.operation === 'resetGroupFormation' ||
        command.operation === 'drainPresence';
}

/**
 * The target's publication-grant row is read exactly by the grant commands, which rewrite it, by the departures,
 * which delete it in their own batch (D485): a remove, a ban, or an upsert out of active, a leave among them, by a
 * create, whose creator's row may survive an expired incarnation (D494), and by a subscribe, which needs effective
 * subscribe. Join, admission, unban and role changes never consult it.
 */
export function readsTargetPublicationGrant(command: GroupMutationCommand): boolean {
    return command.operation === 'createGroup' ||
        command.operation === 'subscribeGroupTopic' ||
        command.operation === 'grantGroupPublication' ||
        command.operation === 'revokeGroupPublication' ||
        isMemberDeparture(command);
}

/**
 * The turn alert rows are deleted in the batch that ends them: the target's with its departure, and every player's with
 * the room, because nothing visits the rows of a room without retention again. A create ends the alerts of an expired
 * incarnation, as it does with the creator's publication grant (D494). Null for every other command.
 */
export function resolveEndedTurnAlertsSelector(
    command: GroupMutationCommand
): RoomTurnAlertsSelector | null {
    if (isMemberDeparture(command)) {
        return toPlayerTurnAlertsSelector(command.aggregateRef, command.targetPrincipalId);
    }
    const endsIncarnation = command.operation === 'createGroup' ||
        (command.operation === 'updateGroup' && command.input.status !== null && command.input.status !== 'active');
    return endsIncarnation ? toRoomTurnAlertsSelector(command.aggregateRef) : null;
}

type MemberDepartureCommand = Extract<
    GroupMutationCommand,
    { operation: 'removeGroupMember' | 'banGroupMember' | 'upsertMember'; }
>;

function isMemberDeparture(command: GroupMutationCommand): command is MemberDepartureCommand {
    return command.operation === 'removeGroupMember' ||
        command.operation === 'banGroupMember' ||
        (command.operation === 'upsertMember' && command.input.status !== 'active');
}

/** Reservation capacity shares the group CAS with all player admission and capacity changes. */
export function readsGroupSessionReservations(operation: GroupMutationCommand['operation']): boolean {
    return isGroupAdmissionPolicyReadOperation(operation) || operation === 'setGroupMemberRole' ||
        operation === 'transferGroupOwnership' || operation === 'updateGroup' || operation === 'changeGroupSession' ||
        operation === 'banGroupMember' || operation === 'removeGroupMember' || operation === 'revokeGroupInvite';
}

/** Only a checkpoint save compares the room's stored checkpoint, so no other command pays for the row. */
export function readsGroupCheckpoint(command: GroupMutationCommand): boolean {
    return command.operation === 'updateGroup' && command.input.roomCheckpoint !== undefined;
}

/** Membership target discovery uses the same exact predecessor read as its admission transaction. */
export function groupSessionIntentPrincipal(command: GroupMutationCommand): string | null {
    if (command.operation === 'changeGroupSession') {
        return command.input.actorPrincipalId;
    }
    return readsGroupSessionReservations(command.operation) && 'targetPrincipalId' in command
        ? command.targetPrincipalId
        : null;
}
