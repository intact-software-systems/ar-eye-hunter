import { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';
import {
    groupSessionIntentPrincipal,
    readsGroupCheckpoint,
    readsGroupSessionReservations,
    readsTargetPublicationGrant,
    readsTargetTurnAlerts
} from './group-mutation-read-scope.ts';
import { groupAuthorityAdmissionPrincipal } from './resolve-group-mutation-read-identities.ts';

export interface SequentialRelatedEntries {
    readonly sessionIntent: GroupMutationRead['sessionIntent'];
    readonly sessionReservations: GroupMutationRead['sessionReservations'];
    readonly checkpoint: GroupMutationRead['checkpoint'];
    readonly actorMemberEntry: GroupMutationRead['actorMemberEntry'] | undefined;
    readonly targetMemberEntry: GroupMutationRead['targetMemberEntry'] | undefined;
    readonly targetAdmission: GroupMutationRead['targetAdmission'] | undefined;
    readonly authorityMemberEntry: GroupMutationRead['authorityMemberEntry'] | undefined;
    readonly authorityAdmission: GroupMutationRead['authorityAdmission'] | undefined;
    readonly directorMemberEntry: GroupMutationRead['directorMemberEntry'] | undefined;
    readonly directorAdmission: GroupMutationRead['directorAdmission'] | undefined;
    readonly targetPublicationGrant: GroupMutationRead['targetPublicationGrant'] | undefined;
    readonly targetTurnAlerts: GroupMutationRead['targetTurnAlerts'] | undefined;
}

interface ReadGroupMutationRelatedEntriesInput {
    readonly repository: GroupStateRepository;
    readonly command: GroupMutationCommand;
    readonly actorPrincipalId: string | null;
    readonly targetPrincipalId: string | null;
    readonly ownerPrincipalId: string | undefined;
    readonly directorPrincipalId: string | undefined;
}

interface AppointmentMemberIds {
    readonly ownerMemberId: string | null;
    readonly directorMemberId: string | null;
}

export async function readGroupMutationRelatedEntries(
    input: ReadGroupMutationRelatedEntriesInput
): Promise<SequentialRelatedEntries> {
    const [participants, rows] = await Promise.all([
        readRelatedParticipantEntries(input),
        readRelatedGroupRows(input.repository, input.command)
    ]);
    return { ...participants, ...rows };
}

async function readRelatedParticipantEntries(
    input: ReadGroupMutationRelatedEntriesInput
): Promise<Omit<SequentialRelatedEntries, 'sessionIntent' | 'sessionReservations' | 'checkpoint'>> {
    const { repository, command, actorPrincipalId, targetPrincipalId, ownerPrincipalId, directorPrincipalId } = input;
    const { ownerMemberId, directorMemberId } = resolveAppointmentMemberIds(input);
    const readAdmission = createSharedAdmissionReader(repository, command);
    const [
        actorMemberEntry,
        targetMemberEntry,
        targetAdmission,
        authorityMemberEntry,
        authorityAdmission,
        directorMemberEntry,
        directorAdmission,
        targetPublicationGrant,
        targetTurnAlerts
    ] = await Promise.all([
        readOptionalMemberEntry(repository, command, actorPrincipalId),
        readOptionalMemberEntry(repository, command, targetPrincipalId !== actorPrincipalId ? targetPrincipalId : null),
        readAdmission(targetPrincipalId),
        readOptionalMemberEntry(repository, command, ownerMemberId),
        readAdmission(groupAuthorityAdmissionPrincipal(command, ownerPrincipalId)),
        readOptionalMemberEntry(repository, command, directorMemberId),
        readAdmission(command.operation === 'appointDirector' ? directorPrincipalId : null),
        readOptionalPublicationGrantEntry(
            repository,
            command,
            readsTargetPublicationGrant(command) ? targetPrincipalId : null
        ),
        readsTargetTurnAlerts(command) && targetPrincipalId
            ? repository.findTurnAlertsEntry(command.aggregateRef, targetPrincipalId)
            : undefined
    ]);
    return {
        actorMemberEntry,
        targetMemberEntry,
        targetAdmission,
        authorityMemberEntry,
        authorityAdmission,
        directorMemberEntry,
        directorAdmission,
        targetPublicationGrant,
        targetTurnAlerts
    };
}

/** An appointment also reads the owner and the current director when neither is already the actor or the target. */
function resolveAppointmentMemberIds(
    { command, actorPrincipalId, targetPrincipalId, ownerPrincipalId, directorPrincipalId }:
        ReadGroupMutationRelatedEntriesInput
): AppointmentMemberIds {
    if (command.operation !== 'appointDirector') {
        return { ownerMemberId: null, directorMemberId: null };
    }
    const ownerIsReadElsewhere = ownerPrincipalId === actorPrincipalId || ownerPrincipalId === targetPrincipalId;
    const directorIsReadElsewhere = directorPrincipalId === actorPrincipalId ||
        directorPrincipalId === targetPrincipalId || directorPrincipalId === ownerPrincipalId;
    return {
        ownerMemberId: ownerIsReadElsewhere ? null : (ownerPrincipalId ?? null),
        directorMemberId: directorIsReadElsewhere ? null : (directorPrincipalId ?? null)
    };
}

/** A principal may occupy several roles. All roles must observe the same admission generation. */
function createSharedAdmissionReader(repository: GroupStateRepository, command: GroupMutationCommand) {
    const admissions = new Map<string, ReturnType<typeof repository.findPresenceAdmissionEntry>>();
    return (principalId: string | null | undefined) => {
        if (!principalId) {
            return undefined;
        }
        let entry = admissions.get(principalId);
        if (!entry) {
            entry = repository.findPresenceAdmissionEntry({ ...command.aggregateRef, principalId });
            admissions.set(principalId, entry);
        }
        return entry;
    };
}

async function readRelatedGroupRows(
    repository: GroupStateRepository,
    command: GroupMutationCommand
): Promise<Pick<SequentialRelatedEntries, 'sessionIntent' | 'sessionReservations' | 'checkpoint'>> {
    const intentPrincipalId = groupSessionIntentPrincipal(command);
    const [sessionReservations, sessionIntent, checkpoint] = await Promise.all([
        readsGroupSessionReservations(command.operation)
            ? repository.findSessionReservationsEntry(command.aggregateRef)
            : undefined,
        intentPrincipalId !== null
            ? repository.findSessionIntentEntry(command.aggregateRef, intentPrincipalId)
            : undefined,
        readsGroupCheckpoint(command) ? repository.findGroupCheckpointEntry(command.aggregateRef) : undefined
    ]);
    return {
        sessionReservations: sessionReservations ?? null,
        sessionIntent: sessionIntent ?? null,
        checkpoint: checkpoint ?? null
    };
}

async function readOptionalMemberEntry(
    repository: GroupStateRepository,
    command: GroupMutationCommand,
    principalId: string | null | undefined
): Promise<GroupMutationRead['actorMemberEntry'] | undefined> {
    return principalId
        ? await repository.findMemberEntry({ ...command.aggregateRef, principalId })
        : undefined;
}

async function readOptionalPublicationGrantEntry(
    repository: GroupStateRepository,
    command: GroupMutationCommand,
    principalId: string | null
): Promise<GroupMutationRead['targetPublicationGrant'] | undefined> {
    return principalId
        ? await repository.findPublicationGrantEntry({ ...command.aggregateRef, principalId })
        : undefined;
}
