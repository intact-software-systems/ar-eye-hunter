import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { SeriesOccurrence, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata, readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { computeMutationCommandDigest, decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { mutationDescriptor, toGroupMutationEventId } from '../../group-mutation-authority.ts';
import { toAggregateMutationCommand } from '../../group-mutation-command.ts';
import { computeCreate } from '../../mutation/aggregate/create-initial-group-mutation.ts';
import { groupWrite } from '../../mutation/aggregate/compute-group-aggregate-mutation.ts';
import type { GroupMutationComputed, GroupMutationFacts } from '../../mutation/group-mutation-contracts.ts';
import { auditStamp } from '../../mutation/group-mutation-result.ts';
import { readGroupMutation } from '../../mutation/read/read-group-mutation.ts';
import { computeGroupSessionMutation } from '../compute-group-session-mutation.ts';
import type { GroupSessionSeriesService } from './group-session-series-service.ts';
import { readGroupSessionViewAudience } from '../read-group-session-view-audience.ts';

interface OccurrenceWriteInput {
    readonly dependencies: GroupSessionSeriesService.Dependencies;
    readonly mutation: GroupSessionSeriesService.Mutation;
    readonly view: SeriesView;
    readonly date: SeriesOccurrence;
    readonly now: number;
    readonly traceId: string;
    readonly action: 'create' | 'cancel' | 'reschedule' | 'accept-host';
    readonly reservationsRevision?: number;
}

export async function prepareSeriesOccurrence(input: OccurrenceWriteInput) {
    const { dependencies, mutation, view, date, action, now, traceId } = input;
    const identity = { scope: date.roomRef, groupId: date.roomRef.groupId };
    const requestId = computeSha256CanonicalJson({ series: mutation.series, ordinal: date.ordinal, revision: view.revision, request: mutation.requestId });
    const actor = { requestId, actorPrincipalId: mutation.actor.principalId, actorSessionId: mutation.actor.sessionId };
    const descriptor = action === 'create' ? mutationDescriptor({ ...identity, operation: 'createGroup', request: {
        ...actor, groupId: date.roomRef.groupId, createdByPrincipalId: mutation.actor.principalId, displayName: view.displayName,
        kind: 'room', joinMode: 'open', directoryListing: 'unlisted', maxMembers: view.capacity, guestBooking: true,
        ...(view.liveStandby && { liveStandby: true }),
        retention: { mode: 'temporary' }, scheduledStartAtEpochMs: date.startsAtEpochMs
    } }) : action === 'accept-host' ? mutationDescriptor({ ...identity, operation: 'updateGroup', request: actor })
        : mutationDescriptor({ ...identity, operation: 'changeGroupSession', request: {
            ...actor, action, expectedScheduleRevision: 1, startsAtEpochMs: action === 'reschedule' ? date.startsAtEpochMs : null
        } });
    const command = toAggregateMutationCommand(descriptor, () => requestId);
    const { read } = await readGroupMutation({ repository: dependencies.groups, command, authSessionId: null });
    const commandHash = computeMutationCommandDigest(decodeJsonWireValue(command));
    const facts: GroupMutationFacts = { authenticatedAuthority: mutation.actor, internalAuthority: 'none', commandHash,
        eventId: toGroupMutationEventId(commandHash, now), serviceId: dependencies.serviceId, nowEpochMs: now, attemptAtEpochMs: now,
        attemptCount: 1, traceId, expireAtEpochMs: now + dependencies.finishedRetentionMs, resolvedJoinCode: null,
        joinCodeVerifier: null, capacity: { defaultMaxMembers: null }, sessionOfferWindows: dependencies.offerWindowsByApplication?.[date.roomRef.applicationId] };
    let result: GroupMutationComputed;
    if (command.operation === 'createGroup') {
        const schedule = readGroupSessionSchedule(command.input.metadata)!;
        result = computeCreate({ command: { ...command, input: { ...command.input, metadata: { ...command.input.metadata,
            rallarSessionSchedule: { ...schedule, seriesId: view.seriesId } } } }, facts, read });
    } else {
        const group = read.group?.value;
        const schedule = group && readGroupSessionSchedule(group.metadata);
        if (!group || schedule?.seriesId !== view.seriesId) throw new TypeError('Series occurrence group has changed.');
        const audience = await readGroupSessionViewAudience(dependencies.runtime, date.roomRef, now);
        if (command.operation === 'changeGroupSession') {
            if (read.sessionReservations?.entry.revision !== input.reservationsRevision) throw new TypeError('Date bookings have changed. Review the preview again.');
            result = computeGroupSessionMutation({ command: { ...command, input: { ...command.input, expectedScheduleRevision: schedule.revision } }, read: { ...read, sessionViewAudience: audience }, facts, seriesId: view.seriesId });
        } else {
            const appointment = createRallarGroupDirectorAppointment({ session: { clientId: mutation.actor.principalId, sessionId: mutation.actor.sessionId },
                previous: readRallarGroupDirectorAppointment(group.metadata), now });
            result = groupWrite({ command, facts, read: { ...read, sessionViewAudience: audience }, eventType: 'group-updated',
                group: { ...group, updated: auditStamp(command, facts, mutation.actor.principalId),
                    metadata: mergeRallarGroupDirectorMetadata({ ...group.metadata, rallarSessionSchedule: { ...schedule, seriesHostId: mutation.actor.principalId } }, appointment), metadataVersion: group.metadataVersion + 1, snapshotVersion: group.snapshotVersion + 1 } });
        }
    }
    if (result.outcome !== 'write') throw new TypeError('Scheduled occurrence refused ' + action + ': ' + result.outcome);
    return result;
}
