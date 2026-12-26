import { readRoomTimeRecords } from '@shared/api/group-deadlines/room-clock.ts';
import type { Group } from '@shared/api/group-types.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import type { GroupMutationWriteInput } from '../mutation/group-mutation-result.ts';
import { isGuestAdmissionRequest } from '../mutation/membership/group-guest-admission.ts';

/** Notify durable members about programs, affected principals about access, and hosts about guest requests. */
export function computeGroupObservationPublication(
    { command, read, facts, members }: GroupMutationWriteInput,
    group: Group
): ViewInvalidationPublication {
    const clock = command.operation === 'settleTimeline'
        ? command.input
        : command.operation === 'updateGroup'
        ? command.input.roomClock
        : undefined;
    const prior = read.group?.value;
    const groupAccessChanged = prior !== undefined &&
        (group.purgeAfterEpochMs !== prior.purgeAfterEpochMs ||
            (group.status !== 'active' && prior.status !== group.status));
    if (!clock && !groupAccessChanged && !members.length) {
        return { outbox: [], provenance: [] };
    }
    const program = clock &&
        readRoomTimeRecords(group.metadata).find((record) =>
            record.name === clock.name && ('phases' in record || 'phase' in record)
        );
    let principalIds: string[];
    if (program || groupAccessChanged) {
        if (read.activeMembers === null) {
            throw new TypeError('Room observation publication requires its captured membership');
        }
        principalIds = read.activeMembers.map((member) => member.principalId);
    }
    else {
        const previous = read.group === null
            ? []
            : read.activeMembers ?? [read.targetMember, read.actorMember, read.authorityMember, read.directorMember];
        principalIds = members.filter((member) => {
            const previouslyActive = previous.some((row) =>
                row?.principalId === member.principalId && row.status === 'active'
            );
            return previouslyActive !== (member.status === 'active');
        }).map((member) => member.principalId);
    }
    const notifyOrganizer = group.eventRoom?.lobbyGroupId === group.groupId && members.length > 0 &&
        principalIds.length > 0;
    // Pending guests cannot subscribe. The owner reads the private queue after its row changes.
    const previousRequest = read.targetMember;
    if (
        members.some((member) =>
            isGuestAdmissionRequest(group, member) ||
            previousRequest?.principalId === member.principalId && isGuestAdmissionRequest(group, previousRequest)
        )
    ) {
        principalIds.push(group.ownerPrincipalId);
    }
    if (!principalIds.length) {
        return { outbox: [], provenance: [] };
    }
    const publication = {
        groupId: group.groupId,
        scope: { applicationId: group.applicationId, workspaceId: group.workspaceId },
        principalIds,
        changeId: computeSha256CanonicalJson({
            commandId: command.commandId,
            ref: command.aggregateRef,
            revision: group.snapshotVersion
        }),
        createdAtEpochMs: facts.nowEpochMs,
        retentionMs: facts.expireAtEpochMs - facts.nowEpochMs,
        serviceId: facts.serviceId,
        traceId: facts.traceId
    };
    const notice = computeViewInvalidationPublication({
        ...publication,
        ...(program && !groupAccessChanged
            ? { resource: 'room-program', name: program.name }
            : { resource: 'room-access' })
    });
    if (!notifyOrganizer) {
        return notice;
    }
    const organizer = computeViewInvalidationPublication({
        ...publication,
        resource: 'room-event-organizer',
        principalIds: [group.ownerPrincipalId]
    });
    return {
        outbox: [...notice.outbox, ...organizer.outbox],
        provenance: [...notice.provenance, ...organizer.provenance]
    };
}
