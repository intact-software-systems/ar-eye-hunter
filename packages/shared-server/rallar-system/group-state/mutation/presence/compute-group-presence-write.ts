import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { Group, GroupEventType, GroupPresenceSession } from '@shared/api/group-types.ts';
import { isRoomDirectorLeaseRenewal } from '@shared/api/room-directors/room-director-lease.ts';
import {
    observeRoomDirectorLoss,
    observeRoomDirectorPresence
} from '@shared/api/room-directors/room-director-succession-presence.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { roomEventSignal } from '../../../room-events/room-event-deadline.ts';

import { toExpiredAwareInsertCandidate } from '../../presence/group-expired-state-authority.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead,
    PresenceAdmissionCandidate,
    PresenceGuardCandidate
} from '../group-mutation-contracts.ts';
import { computeGroupMutationWriteResult, requireGroup } from '../group-mutation-result.ts';
import { computeGroupPresenceMoveDeparture } from './compute-group-presence-move-departure.ts';

interface ComputeGroupPresenceWriteInput {
    readonly command: Extract<GroupMutationCommand, {
        operation: 'connectPresence' | 'heartbeatPresence' | 'drainPresence' | 'disconnectPresence';
    }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly session: GroupPresenceSession;
    readonly operation: 'insert' | 'update' | 'delete';
    readonly eventType: GroupEventType;
    readonly presenceAdmission?: PresenceAdmissionCandidate | null;
    readonly presenceSummaryWork?: 'enqueue' | 'none';
}

export function computeGroupPresenceWrite({
    command,
    read,
    facts,
    session,
    operation,
    eventType,
    presenceAdmission = null,
    presenceSummaryWork = 'enqueue'
}: ComputeGroupPresenceWriteInput): GroupMutationComputed {
    const current = requireGroup(read, command.aggregateRef).value;
    const guard = computePresenceGuard(read, session, operation);
    const input = { command, facts, session, current };
    const directorPresenceGroup = computeDirectorPresenceGroup(input);
    const eventGroup = directorPresenceGroup ?? current;
    return computeGroupMutationWriteResult({
        command,
        read,
        facts,
        guard,
        members: [],
        initialPresenceSummary: null,
        eventType,
        eventGroup,
        directorPresenceGroup,
        lifecyclePolicy: null,
        publicationGrantEffects: [],
        subscriptionEffects: [],
        subscriptionOutcome: null,
        extraOutboxEntries: [
            ...computeEventDeadlineSignals(input),
            ...computeGroupPresenceMoveDeparture({ ref: command.aggregateRef, read, facts })
        ],
        presenceAdmission,
        presenceSummaryWork: eventGroup.snapshotVersion === current.snapshotVersion ? presenceSummaryWork : 'enqueue'
    });
}

function computePresenceGuard(
    read: GroupMutationRead,
    session: GroupPresenceSession,
    operation: ComputeGroupPresenceWriteInput['operation']
): PresenceGuardCandidate {
    if (operation === 'insert') {
        return { kind: 'presence', ...toExpiredAwareInsertCandidate(read.expiredTargetPresenceEntry, session) };
    }
    const predecessor = read.targetPresence;
    if (predecessor === null) {
        throw new TypeError('Group presence write is missing its predecessor');
    }
    return operation === 'update'
        ? { kind: 'presence', operation: 'update', value: session, expectedRevision: predecessor.entry.revision }
        : { kind: 'presence', operation: 'delete', value: session, expectedRevision: predecessor.entry.revision };
}

interface PresenceWriteInput {
    readonly command: ComputeGroupPresenceWriteInput['command'];
    readonly facts: GroupMutationFacts;
    readonly session: GroupPresenceSession;
    readonly current: Group;
}

/**
 * The group as the appointed director's presence or loss leaves it; undefined when its metadata does not change. A
 * renewal that only moves the lease end keeps the revision, so the later end is not published: members learn it from
 * their own heartbeat answers. A loss and a recovery raise it.
 */
function computeDirectorPresenceGroup({ command, facts, session, current }: PresenceWriteInput): Group | undefined {
    const appointment = readRallarGroupDirectorAppointment(current.metadata);
    let metadata = current.metadata;
    if (
        appointment?.principalId === session.principalId && appointment.sessionId === session.sessionId &&
        readRoomDirectorSuccession(metadata)
    ) {
        metadata = command.operation === 'disconnectPresence'
            ? observeRoomDirectorLoss(metadata, Math.min(facts.attemptAtEpochMs, session.expiresAtEpochMs))
            : observeRoomDirectorPresence(metadata, session, facts.attemptAtEpochMs);
    }
    if (metadata === current.metadata) {
        return undefined;
    }
    return isRoomDirectorLeaseRenewal(current.metadata, metadata) ? { ...current, metadata } : {
        ...current,
        metadata,
        snapshotVersion: current.snapshotVersion + 1,
        metadataVersion: current.metadataVersion + 1
    };
}

/** The room event's deadline signals, departure and organizer recovery, this presence write commits. */
function computeEventDeadlineSignals({ command, facts, session, current }: PresenceWriteInput): ResourceEntry[] {
    if (!current.eventRoom) {
        return [];
    }
    const lobby = current.eventRoom.destination?.lobby ??
        { ...command.aggregateRef, groupId: current.eventRoom.lobbyGroupId };
    const signalFacts = { createdAtEpochMs: facts.nowEpochMs, traceId: facts.traceId, serviceId: facts.serviceId };
    const signals: ResourceEntry[] = [];
    if (session.disconnectedAtEpochMs !== null) {
        const dueAtEpochMs = Math.min(
            current.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER,
            session.disconnectedAtEpochMs + current.eventRoom.emptyReturnWindowMs
        );
        signals.push(
            roomEventSignal({ kind: 'departure', causeId: command.commandId, lobby, dueAtEpochMs }, signalFacts).entry
        );
    }
    if (current.eventRoom.recoverOrganizer && command.operation !== 'heartbeatPresence') {
        const organizer = {
            kind: 'organizer' as const,
            causeId: command.commandId,
            lobby,
            dueAtEpochMs: facts.nowEpochMs
        };
        signals.push(roomEventSignal(organizer, signalFacts).entry);
    }
    return signals;
}
