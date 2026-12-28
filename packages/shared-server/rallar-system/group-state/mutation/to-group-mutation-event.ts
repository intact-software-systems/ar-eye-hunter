import type {
    Group,
    GroupEvent,
    GroupEventType,
    GroupMember,
    GroupStateCausalRevision
} from '@shared/api/group-types.ts';
import type { MutationActor } from '@shared/api/mutation-actor.ts';

import type {
    GroupMutationCommand,
    GroupMutationFacts,
    GroupPublicationGrantEffect,
    GroupPublicationGrantOperation
} from './group-mutation-contracts.ts';
import { GroupMutationRejectedError } from './group-mutation-contracts.ts';

export interface GroupMutationEventInput {
    readonly eventType: GroupEventType;
    readonly directorPresenceChanged: boolean;
    readonly group: Group;
    readonly causalRevision: GroupStateCausalRevision;
    readonly command: GroupMutationCommand;
    readonly facts: GroupMutationFacts;
    readonly members: readonly GroupMember[];
    readonly publicationGrantEffects: readonly GroupPublicationGrantEffect[];
}

export function toGroupMutationActor(
    command: GroupMutationCommand,
    facts: GroupMutationFacts,
    defaultPrincipalId: string | undefined
): MutationActor {
    const principalId = command.input.actorPrincipalId ?? defaultPrincipalId;
    if (command.input.actorSessionId !== null) {
        if (!principalId) {
            throw new GroupMutationRejectedError('A session actor requires a principal identity.');
        }
        return {
            kind: 'session',
            sessionId: command.input.actorSessionId,
            principalId
        };
    }
    if (principalId) {
        return { kind: 'principal', principalId };
    }
    return { kind: 'service', serviceId: facts.serviceId };
}

export function isPrivateGroupReservationCommand(command: GroupMutationCommand): boolean {
    return command.operation === 'changeGroupSession' &&
        (command.input.action === 'reserve' || command.input.action === 'withdraw');
}

export function toGroupMutationEvent(input: GroupMutationEventInput): GroupEvent {
    const { causalRevision, command, eventType, facts, group } = input;
    // A join that invalidates the group without publishing a member is a private admission request.
    // As for reservations, keep its audit identity in the command and receipt.
    const privateChange = isPrivateGroupReservationCommand(command) ||
        (command.operation === 'joinGroup' && eventType === 'group-updated');
    return {
        applicationId: group.applicationId,
        workspaceId: group.workspaceId,
        groupId: group.groupId,
        eventId: facts.eventId,
        eventType,
        snapshotVersion: group.snapshotVersion,
        causalRevision,
        occurredAtEpochMs: facts.nowEpochMs,
        actor: privateChange
            ? { kind: 'service', serviceId: facts.serviceId }
            : toGroupMutationActor(command, facts, undefined),
        reason: privateChange ? null : command.input.reason,
        traceId: privateChange ? facts.eventId : facts.traceId,
        requestId: privateChange ? null : command.requestId,
        payload: toGroupEventPayload(input)
    };
}

// The actor is whoever issued the command, so a member event must name the
// member it is about itself: a manager's grant emits member-joined with the
// manager as actor and the admitted member only here.
function toGroupEventPayload(
    { eventType, members, command, publicationGrantEffects, directorPresenceChanged }: GroupMutationEventInput
): GroupEvent['payload'] {
    if (directorPresenceChanged) {
        return { directorPresenceChanged: true };
    }
    // A drain is commanded too (ruling 6): a room that holds automatic re-plans still moves its relay out before it leaves.
    if (
        command.operation === 'reconfigureGroup' || command.operation === 'resetGroupFormation' ||
        command.operation === 'drainPresence'
    ) {
        return { topologyReplanOrigin: 'commanded' };
    }
    if (command.operation === 'grantGroupPublication' || command.operation === 'revokeGroupPublication') {
        return toPublicationGrantChangedPayload(command, publicationGrantEffects);
    }
    if (eventType === 'ownership-transferred') {
        const nextOwner = members.find((member) => member.role === 'owner');
        const previousOwner = members.find((member) => member.role !== 'owner');
        return {
            ...(previousOwner ? { fromPrincipalId: previousOwner.principalId } : {}),
            ...(nextOwner ? { toPrincipalId: nextOwner.principalId } : {})
        };
    }
    // An event court's organizer keeps its member row when it leaves its seat, so only the payload names whose grant went.
    if (eventType === 'group-updated' && publicationGrantEffects.length === 1) {
        return { principalId: publicationGrantEffects[0].value.principalId };
    }
    if (eventType.startsWith('member-') && members.length === 1) {
        return { principalId: members[0].principalId };
    }
    return {};
}

/** The topic's permissions after the write; a deleted row leaves the principal holding neither. */
function toPublicationGrantChangedPayload(
    command: Extract<GroupMutationCommand, { operation: GroupPublicationGrantOperation; }>,
    effects: readonly GroupPublicationGrantEffect[]
): GroupEvent['payload'] {
    const effect = effects.find((candidate) => candidate.value.principalId === command.targetPrincipalId);
    const permissions = effect === undefined || effect.operation === 'delete'
        ? undefined
        : effect.value.topics[command.input.topicId];
    return {
        principalId: command.targetPrincipalId,
        topicId: command.input.topicId,
        permissions: { publish: permissions?.publish ?? false, subscribe: permissions?.subscribe ?? false }
    };
}
