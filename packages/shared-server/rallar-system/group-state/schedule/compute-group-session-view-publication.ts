import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { Group, GroupMember } from '@shared/api/group-types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication,
    type ViewInvalidationPublicationFacts
} from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import type {
    GroupMutationCommand,
    GroupMutationFacts,
    GroupMutationRead,
    GroupSessionReservationWrite
} from '../mutation/group-mutation-contracts.ts';

export interface GroupSessionViewChange {
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly group: Group;
    readonly members: readonly GroupMember[];
    readonly reservations: GroupSessionReservationWrite | null;
}

export function isGroupSessionViewAudienceCommand(command: GroupMutationCommand): boolean {
    return command.operation !== 'connectPresence' && command.operation !== 'heartbeatPresence' &&
        command.operation !== 'drainPresence' && command.operation !== 'disconnectPresence' &&
        command.operation !== 'subscribeGroupTopic' &&
        command.operation !== 'unsubscribeGroupTopic';
}

/** Redacted private hints preserve the before audience when a reservation, intent, or membership disappears. */
export function computeGroupSessionViewPublication(input: GroupSessionViewChange): ViewInvalidationPublication {
    const { command, read, facts, group, members, reservations } = input;
    const before = read.group?.value;
    const oldSchedule = before === undefined ? null : readGroupSessionSchedule(before.metadata);
    const schedule = readGroupSessionSchedule(group.metadata);
    const groupChanged = !jsonEquals(oldSchedule, schedule) || before?.status !== group.status ||
        before?.displayName !== group.displayName || before?.maxMembers !== group.maxMembers ||
        before?.ownerPrincipalId !== group.ownerPrincipalId || before?.joinMode !== group.joinMode ||
        members.length > 0;
    if ((oldSchedule === null && schedule === null) || (!groupChanged && reservations === null)) {
        return { outbox: [], provenance: [] };
    }
    if (before !== undefined && oldSchedule !== null && read.sessionViewAudience === null) {
        throw new TypeError('Changed scheduled previews require their captured account audience');
    }
    const seatsChanged = reservations !== null && (!jsonEquals(read.sessionReservations?.value.principalIds ?? [], reservations.value.principalIds) ||
        !jsonEquals(read.sessionReservations?.value.waitlist ?? [], reservations.value.waitlist ?? []));
    const wakeGuests = Boolean(oldSchedule?.guestBooking || schedule?.guestBooking) && (groupChanged || seatsChanged);
    return computeSessionViewNotices(group, wakeGuests, {
        principalIds: [
            ...(read.sessionViewAudience?.principalIds ?? []),
            group.ownerPrincipalId,
            ...(before ? [before.ownerPrincipalId] : []),
            ...(read.sessionReservations?.value.principalIds ?? []),
            ...(reservations?.value.principalIds ?? []),
            ...members.map((member) => member.principalId)
        ],
        changeId: computeSha256CanonicalJson({
            ref: command.aggregateRef,
            commandId: command.commandId,
            revision: group.snapshotVersion
        }),
        createdAtEpochMs: facts.nowEpochMs,
        retentionMs: facts.expireAtEpochMs - facts.nowEpochMs,
        serviceId: facts.serviceId,
        traceId: facts.traceId
    });
}

/** Keep account notices private. One owner-targeted room hint also wakes proof-authorized guest sockets on each node. */
export function computeSessionViewNotices(
    group: Group,
    guestBooking: boolean,
    facts: ViewInvalidationPublicationFacts & { readonly principalIds: readonly string[] }
): ViewInvalidationPublication {
    const scope = { applicationId: group.applicationId, workspaceId: group.workspaceId };
    const accounts = computeViewInvalidationPublication({ ...facts, scope, resource: 'sessions' });
    if (!guestBooking) return accounts;
    const guests = computeViewInvalidationPublication({
        ...facts, scope, resource: 'guest-booking', groupId: group.groupId, principalIds: [group.ownerPrincipalId]
    });
    return { outbox: [...accounts.outbox, ...guests.outbox], provenance: [...accounts.provenance, ...guests.provenance] };
}
