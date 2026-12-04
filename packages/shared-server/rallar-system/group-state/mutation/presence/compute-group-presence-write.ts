import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupEventType, GroupPresenceSession } from '@shared/api/group-types.ts';
import {
    observeRoomDirectorLoss,
    observeRoomDirectorPresence
} from '@shared/api/room-directors/room-director-succession-presence.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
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
    const stored = requireGroup(read, command.aggregateRef);
    let guard: PresenceGuardCandidate;
    if (operation === 'insert') {
        guard = {
            kind: 'presence',
            ...toExpiredAwareInsertCandidate(read.expiredTargetPresenceEntry, session)
        };
    }
    else {
        const predecessor = read.targetPresence;
        if (predecessor === null) {
            throw new TypeError('Group presence write is missing its predecessor');
        }
        guard = operation === 'update'
            ? {
                kind: 'presence',
                operation: 'update',
                value: session,
                expectedRevision: predecessor.entry.revision
            }
            : {
                kind: 'presence',
                operation: 'delete',
                value: session,
                expectedRevision: predecessor.entry.revision
            };
    }
    const current = stored.value;
    const appointment = readRallarGroupDirectorAppointment(current.metadata);
    let metadata = current.metadata;
    if (
        appointment?.principalId === session.principalId && appointment.sessionId === session.sessionId &&
        readRoomDirectorSuccession(metadata)
    ) {
        if (command.operation === 'disconnectPresence') {
            const lostAt = Math.min(facts.attemptAtEpochMs, session.expiresAtEpochMs);
            metadata = observeRoomDirectorLoss(metadata, lostAt);
        }
        else {
            metadata = observeRoomDirectorPresence(metadata, session, facts.attemptAtEpochMs);
        }
    }
    const revised = metadata === current.metadata ? undefined : {
        ...current,
        metadata,
        snapshotVersion: current.snapshotVersion + 1,
        metadataVersion: current.metadataVersion + 1
    };
    const eventSignals = [];
    if (current.eventRoom) {
        const lobby = { ...command.aggregateRef, groupId: current.eventRoom.lobbyGroupId };
        const signalFacts = { createdAtEpochMs: facts.nowEpochMs, traceId: facts.traceId, serviceId: facts.serviceId };
        if (session.disconnectedAtEpochMs !== null) {
            eventSignals.push(
                roomEventSignal({
                    kind: 'departure',
                    causeId: command.commandId,
                    lobby,
                    dueAtEpochMs: Math.min(
                        current.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER,
                        session.disconnectedAtEpochMs + current.eventRoom.emptyReturnWindowMs
                    )
                }, signalFacts).entry
            );
        }
        if (current.eventRoom.recoverOrganizer && command.operation !== 'heartbeatPresence') {
            eventSignals.push(
                roomEventSignal({
                    kind: 'organizer',
                    causeId: command.commandId,
                    lobby,
                    dueAtEpochMs: facts.nowEpochMs
                }, signalFacts).entry
            );
        }
    }
    return computeGroupMutationWriteResult({
        command,
        read,
        facts,
        guard,
        members: [],
        initialPresenceSummary: null,
        eventType,
        eventGroup: revised ?? current,
        directorPresenceGroup: revised,
        lifecyclePolicy: null,
        publicationGrantEffects: [],
        subscriptionEffects: [],
        subscriptionOutcome: null,
        extraOutboxEntries: [
            ...eventSignals,
            ...computeGroupPresenceMoveDeparture({ ref: command.aggregateRef, read, facts, session, operation })
        ],
        presenceAdmission,
        presenceSummaryWork: revised ? 'enqueue' : presenceSummaryWork
    });
}
