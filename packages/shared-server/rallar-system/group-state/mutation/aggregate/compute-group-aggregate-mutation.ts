import { toRoomGuestInvitation } from '@shared/api/room-guests/invitation.ts';
import { ROOM_CLOCKS_METADATA_KEY } from '@shared/api/group-deadlines/room-clock.ts';
import { ROOM_DEADLINES_METADATA_KEY } from '@shared/api/group-deadlines/room-deadline.ts';
import {
    isRallarGroupDirectorForSession,
    RALLAR_GROUP_DIRECTOR_METADATA_KEY,
    readRallarGroupDirectorAppointment
} from '@shared/api/group-director.ts';
import {
    GROUP_DIRECTORY_LISTING_METADATA_KEY,
    type GroupDirectoryListing
} from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupPolicyDenied } from '@shared/api/group-policy-types.ts';
import { GROUP_RETENTION_METADATA_KEY, readGroupRetentionState } from '@shared/api/group-retention.ts';
import {
    GROUP_SESSION_SCHEDULE_METADATA_KEY,
    readGroupSessionSchedule
} from '@shared/api/group-sessions/group-session-schedule.ts';
import { GROUP_SPECTATOR_CAPACITY_METADATA_KEY } from '@shared/api/group-spectating.ts';
import type { AuditStamp, Group, GroupEventType, GroupStatus } from '@shared/api/group-types.ts';
import { ROOM_DIRECTOR_SUCCESSION_METADATA_KEY } from '@shared/api/room-directors/room-director-succession-record.ts';
import { ROOM_LOBBY_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { ROOM_LOBBY_REGISTRATION_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-registration.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { mergeJoinCode } from '../../policy/group-join-code.ts';

import { groupLobbyUpdateRefusal, decideLobbyParticipation } from '../../lobby/group-lobby-update-policy.ts';
import { computeGroupRegistrationUpdate } from '../../lobby/compute-group-registration-update.ts';
import { toGroupCapacityRefusal } from './to-group-capacity-refusal.ts';

import { canGovernGroupMember } from '../../policy/group-governance-policy.ts';
import { canMutateActiveGroup, isGroupPurgeDue, PAST_PURGE_TIME_MESSAGE } from '../../policy/group-lifecycle-policy.ts';
import type {
    GroupCheckpointWrite,
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead,
    GroupUpdateCommand
} from '../group-mutation-contracts.ts';
import {
    type GroupMutationWriteInput,
    auditStamp,
    computeGroupMutationWriteResult,
    materializedRotateJoinCode,
    noOp,
    rejected,
    rejectedByGroupPolicy,
    requireGroup,
    type RejectedGroupMutationInput
} from '../group-mutation-result.ts';
import { computeGroupCheckpointWrite } from './compute-group-checkpoint-write.ts';
import { computeGroupClockUpdate } from './compute-group-clock-update.ts';
import { computeGroupDeadlineChange } from './compute-group-deadline-change.ts';
import { toPolicySnapshot } from './group-aggregate-mutation-policy.ts';
import { resolveGroupDirectorUpdate, validateGroupDirectorUpdate } from './group-director-update.ts';

const RALLAR_GROUP_JOIN_CODE_VERSION = 1;

interface GroupWriteInput {
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly group: Group;
    readonly eventType: GroupEventType | null;
    readonly revisedLobby?: RoomLobby;
    readonly checkpointWrite?: GroupCheckpointWrite;
    readonly departure?: Pick<
        GroupMutationWriteInput,
        'members' | 'presenceAdmission' | 'publicationGrantEffects' | 'subscriptionEffects'
    >;
}

export function computeUpdate(
    command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    const current = requireGroup(read, command.aggregateRef).value;
    const { guestInvitationVerifier, roomLobby: lobbyChange, roomCheckpoint: save } = command.input;
    if (guestInvitationVerifier !== undefined) {
        return rotateGuestInvitation({ command, read, facts, current, verifier: guestInvitationVerifier });
    }
    const privateParticipation = lobbyChange?.operation === 'release' || lobbyChange?.operation === 'wait';
    const refusal = computeUpdateRequestRejection({ command, read, facts, current, privateParticipation }) ??
        computeUpdateLifecycleRejection({ command, read, facts, current });
    if (refusal !== null) {
        return refusal;
    }
    if (privateParticipation) {
        return computePrivateLobbyUpdate({ command, read, facts, group: current, operation: lobbyChange.operation });
    }
    const checkpoint = save
        ? computeGroupCheckpointWrite({ ref: command.aggregateRef, group: current, stored: read.checkpoint, save })
        : undefined;
    if (checkpoint && 'rejectionCode' in checkpoint) {
        return rejected({ command, read, facts, ...checkpoint });
    }
    const candidate = computeGroupUpdateCandidate({ command, read, facts, current });
    if ('rejectionCode' in candidate) {
        return rejected({ command, read, facts, ...candidate });
    }
    const capacityRefusal = toGroupCapacityRefusal(candidate.group, read, facts.attemptAtEpochMs);
    if (capacityRefusal !== null) {
        return rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message: capacityRefusal });
    }
    if (checkpoint === undefined && sameGroupIgnoringVersions(current, candidate.group)) {
        return noOp(command, read, facts);
    }
    const eventType = toGroupUpdateEventType(candidate.group.status);
    return groupWrite({ command, read, facts, ...candidate, checkpointWrite: checkpoint, eventType });
}

interface GroupUpdateInput {
    readonly command: GroupUpdateCommand;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly current: Group;
}

interface UpdateRequestRejectionInput extends GroupUpdateInput {
    readonly privateParticipation: boolean;
}

/** A lobby change stands alone, and a director update never borrows the session's room role. */
function computeUpdateRequestRejection(
    { command, read, facts, current, privateParticipation }: UpdateRequestRejectionInput
): GroupMutationComputed | null {
    const lobbyRefusal = groupLobbyUpdateRefusal({
        input: command.input,
        group: current,
        roster: read.lobbyState?.lobby?.value
    });
    if (lobbyRefusal !== null) {
        return rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message: lobbyRefusal });
    }
    const directorUpdate = resolveGroupDirectorUpdate(command.input);
    if (directorUpdate !== null) {
        const [issue] = validateGroupDirectorUpdate({
            update: command.input,
            snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
            directorUpdate,
            nowEpochMs: facts.attemptAtEpochMs
        });
        return issue ? rejected({ command, read, facts, ...issue }) : null;
    }
    if (privateParticipation) {
        return null;
    }
    const authorityDenial = toUpdateAuthorityDenial(command, read);
    return authorityDenial ? rejectedByGroupPolicy({ command, read, facts, denial: authorityDenial }) : null;
}

/** Retention owns a temporary room's deadlines, and only an active group changes, except deleting an archived one. */
function computeUpdateLifecycleRejection(
    { command, read, facts, current }: GroupUpdateInput
): GroupMutationComputed | null {
    if (
        readGroupRetentionState(current.metadata) !== null &&
        (command.input.expiresAtEpochMs !== null || command.input.purgeAfterEpochMs !== null ||
            command.input.emptySinceEpochMs !== null)
    ) {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: 'Temporary room deadlines and idle observations are server-owned.'
        });
    }
    if (
        command.input.purgeAfterEpochMs !== current.purgeAfterEpochMs &&
        isGroupPurgeDue({ group: command.input, nowEpochMs: facts.attemptAtEpochMs })
    ) {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: PAST_PURGE_TIME_MESSAGE
        });
    }
    if (current.status === 'archived' && command.input.status === 'deleted') {
        return null;
    }
    const active = canMutateActiveGroup({ group: current, nowEpochMs: facts.attemptAtEpochMs });
    return active.allowed ? null : rejectedByGroupPolicy({ command, read, facts, denial: active });
}

interface GroupUpdateCandidate {
    readonly group: Group;
    readonly revisedLobby: RoomLobby | undefined;
}

/** The deadline sees the edited group, the clock sees the deadline, and a bound registration follows that clock. */
function computeGroupUpdateCandidate(
    { command, read, facts, current }: GroupUpdateInput
): GroupUpdateCandidate | Pick<RejectedGroupMutationInput, 'rejectionCode' | 'message'> {
    const { roomDeadline: change, roomClock: clockCommand, roomLobby: lobbyChange } = command.input;
    const audit = auditStamp(command, facts, command.input.actorPrincipalId ?? undefined);
    const edited = computeUpdatedGroup(command, current, audit);
    let next = computeGroupAdmissionUpdate({ current, next: edited, change: lobbyChange });
    if (change !== undefined) {
        const deadline = computeGroupDeadlineChange({ current, next, change, nowEpochMs: facts.attemptAtEpochMs });
        if ('rejectionCode' in deadline) {
            return deadline;
        }
        next = deadline;
    }
    if (clockCommand) {
        const updated = computeGroupClockUpdate({
            group: next,
            command: clockCommand,
            now: facts.attemptAtEpochMs,
            members: read.activeMembers ?? []
        });
        if ('rejectionCode' in updated) {
            return updated;
        }
        next = updated;
    }
    const registration = computeGroupRegistrationUpdate({
        group: next,
        lobby: read.lobbyState?.lobby?.value,
        change: lobbyChange,
        clockName: clockCommand?.name,
        nowEpochMs: facts.attemptAtEpochMs
    });
    if (registration && 'rejectionCode' in registration) {
        return registration;
    }
    return { group: registration ? registration.group : next, revisedLobby: registration?.lobby };
}

interface GroupAdmissionUpdateInput {
    readonly current: Group;
    readonly next: Group;
    readonly change: GroupUpdateCommand['input']['roomLobby'];
}

/** A guest invitation admits only to an active room; a lobby configure installs or removes the lobby policy. */
function computeGroupAdmissionUpdate({ current, next, change }: GroupAdmissionUpdateInput): Group {
    const { guestInvitation, ...withoutInvitation } = next;
    const admitted = guestInvitation && (next.kind !== 'room' || next.status !== 'active') ? withoutInvitation : next;
    if (change?.operation !== 'configure') {
        return admitted;
    }
    const metadata = { ...admitted.metadata };
    if (change.policy) {
        metadata[ROOM_LOBBY_METADATA_KEY] = { ...change.policy };
        if (!Object.hasOwn(current.metadata, ROOM_LOBBY_METADATA_KEY)) {
            // Every registration edit advances the room metadata version. Seed a new activation above all earlier registration revisions.
            metadata[ROOM_LOBBY_REGISTRATION_METADATA_KEY] = { revision: admitted.metadataVersion, atEpochMs: null };
        }
    }
    else {
        delete metadata[ROOM_LOBBY_METADATA_KEY];
        delete metadata[ROOM_LOBBY_REGISTRATION_METADATA_KEY];
    }
    return { ...admitted, metadata };
}

function toGroupUpdateEventType(status: GroupStatus): GroupEventType {
    return status === 'archived'
        ? 'group-archived'
        : status === 'deleted'
        ? 'group-deleted'
        : 'group-updated';
}

interface RotateGuestInvitationInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly current: Group;
    readonly verifier: string;
}

function rotateGuestInvitation({ command, read, facts, current, verifier }: RotateGuestInvitationInput): GroupMutationComputed {
    const active = canMutateActiveGroup({ group: current, nowEpochMs: facts.attemptAtEpochMs });
    if (!active.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: active });
    }
    const actor = read.actorMember;
    if (actor?.principalId !== current.ownerPrincipalId || actor.principalId !== command.input.actorPrincipalId ||
        actor.status !== 'active' || actor.role !== 'owner') {
        return rejectedByGroupPolicy({
            command, read, facts,
            denial: { allowed: false, code: 'forbidden-role', message: 'Only the active room owner may issue a guest invitation.' }
        });
    }
    const hasOtherEdits = Object.entries(command.input).some(([key, value]) =>
        value != null && !['actorPrincipalId', 'actorSessionId', 'reason', 'guestInvitationVerifier'].includes(key)
    );
    if (current.kind !== 'room' || hasOtherEdits) {
        return rejected({
            command, read, facts, rejectionCode: 'group-mutation-rejected',
            message: 'A guest invitation must be issued as a separate room update.'
        });
    }
    if (current.guestInvitation?.verifier === verifier) {
        return noOp(command, read, facts);
    }
    const group: Group = {
        ...current,
        guestInvitation: toRoomGuestInvitation(verifier, facts.attemptAtEpochMs),
        snapshotVersion: current.snapshotVersion + 1,
        metadataVersion: current.metadataVersion + 1,
        updated: auditStamp(command, facts, actor.principalId)
    };
    return groupWrite({ command, read, facts, group, eventType: 'group-updated' });
}

interface PrivateLobbyUpdate extends Pick<GroupWriteInput, 'read' | 'facts' | 'group'> {
    readonly command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>;
    readonly operation: 'wait' | 'release';
}

function computePrivateLobbyUpdate(
    { command, read, facts, group, operation }: PrivateLobbyUpdate
): GroupMutationComputed {
    const decision = decideLobbyParticipation({
        operation,
        roster: read.lobbyState?.lobby?.value,
        principalId: command.input.actorPrincipalId,
        nowEpochMs: facts.attemptAtEpochMs
    });
    if (decision === 'unchanged') {
        return noOp(command, read, facts);
    }
    if (decision === 'registration-closed') {
        return rejectedByGroupPolicy({
            command,
            read,
            facts,
            denial: { allowed: false, code: 'group-admission-closed', message: 'Lobby registration has closed.' }
        });
    }
    // Serialize with room access changes while keeping the account, trace and request out of public room events.
    return groupWrite({ command, read, facts, group, eventType: null });
}

export function computeRotateJoinCode(
    command: Extract<GroupMutationCommand, { operation: 'rotateGroupJoinCode'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    const stored = requireGroup(read, command.aggregateRef);
    const active = canMutateActiveGroup({ group: stored.value, nowEpochMs: facts.attemptAtEpochMs });
    if (!active.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: active });
    }
    const governance = canGovernGroupMember({
        snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
        actor: {
            principalId: command.input.actorPrincipalId ?? undefined,
            sessionId: command.input.actorSessionId ?? undefined
        },
        targetPrincipalId: `${command.aggregateRef.groupId}:join-code`,
        action: 'invite'
    });
    if (!governance.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: governance });
    }
    const materialized = materializedRotateJoinCode(command, facts);
    if (!facts.joinCodeVerifier) {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: 'Join code verifier is required'
        });
    }
    const audit = auditStamp(command, facts, command.input.actorPrincipalId ?? undefined);
    const next: Group = {
        ...stored.value,
        metadata: mergeJoinCode(stored.value.metadata, {
            version: RALLAR_GROUP_JOIN_CODE_VERSION,
            verifier: facts.joinCodeVerifier,
            expiresAtEpochMs: materialized.expiresAtEpochMs,
            rotatedAtEpochMs: facts.nowEpochMs
        }),
        snapshotVersion: stored.value.snapshotVersion + 1,
        metadataVersion: stored.value.metadataVersion + 1,
        updated: audit
    };
    return groupWrite({ command, read, facts, group: next, eventType: 'group-updated' });
}

export function groupWrite(input: GroupWriteInput): GroupMutationComputed {
    const { command, eventType, facts, group, read } = input;
    const stored = requireGroup(read, command.aggregateRef);
    return computeGroupMutationWriteResult({
        command,
        read,
        facts,
        guard: {
            kind: 'group',
            operation: 'update',
            value: group,
            expectedRevision: stored.entry.revision
        },
        members: [],
        initialPresenceSummary: null,
        eventType,
        lifecyclePolicy: null,
        publicationGrantEffects: [],
        subscriptionEffects: [],
        subscriptionOutcome: null,
        ...input.departure,
        ...(input.revisedLobby ? { revisedLobby: input.revisedLobby } : {}),
        ...(input.checkpointWrite ? { checkpointWrite: input.checkpointWrite } : {}),
        presenceSummaryWork: eventType === null ? 'none' : 'enqueue'
    });
}

function toUpdateAuthorityDenial(
    command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>,
    read: GroupMutationRead
): GroupPolicyDenied | null {
    const actor = read.actorMember;
    if (
        !command.input.actorPrincipalId ||
        actor?.principalId !== command.input.actorPrincipalId ||
        actor.status !== 'active' ||
        (actor.role !== 'owner' && actor.role !== 'admin')
    ) {
        return {
            allowed: false,
            code: 'forbidden-role',
            message: 'Only active group owners/admins can update groups.'
        };
    }
    return null;
}

function computeUpdatedGroup(
    command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>,
    current: Group,
    audit: AuditStamp
): Group {
    const status = command.input.status ?? current.status;
    return transitionGroupLifecycle(
        {
            ...current,
            slug: command.input.slug ?? current.slug,
            displayName: command.input.displayName ?? current.displayName,
            description: command.input.description ?? current.description,
            kind: command.input.kind ?? current.kind,
            joinMode: command.input.joinMode ?? current.joinMode,
            maxMembers: command.input.maxMembers ?? current.maxMembers,
            maxSessionsPerMember: command.input.maxSessionsPerMember ?? current.maxSessionsPerMember,
            metadata: computeUpdatedGroupMetadata({
                current: current.metadata,
                replacement: command.input.metadata,
                directoryListing: command.input.directoryListing,
                maxSpectators: command.input.maxSpectators,
                actor: { clientId: command.input.actorPrincipalId, sessionId: command.input.actorSessionId }
            }),
            snapshotVersion: current.snapshotVersion + 1,
            metadataVersion: current.metadataVersion + 1,
            updated: audit,
            expiresAtEpochMs: command.input.expiresAtEpochMs ?? current.expiresAtEpochMs,
            emptySinceEpochMs: command.input.emptySinceEpochMs ?? current.emptySinceEpochMs,
            purgeAfterEpochMs: command.input.purgeAfterEpochMs ?? current.purgeAfterEpochMs
        },
        status,
        audit
    );
}

function transitionGroupLifecycle(group: Group, status: GroupStatus, audit: AuditStamp): Group {
    if (status === 'active') {
        return { ...group, status, archived: null, deleted: null };
    }
    if (status === 'archived') {
        return {
            ...group,
            status,
            archived: group.archived ?? audit,
            deleted: null
        };
    }
    return {
        ...group,
        status,
        archived: group.archived,
        deleted: group.deleted ?? audit
    };
}

function sameGroupIgnoringVersions(current: Group, next: Group): boolean {
    return jsonEquals(
        { ...current, snapshotVersion: 0, metadataVersion: 0, updated: null },
        { ...next, snapshotVersion: 0, metadataVersion: 0, updated: null }
    );
}

interface ComputeUpdatedGroupMetadataInput {
    readonly current: Group['metadata'];
    readonly replacement: Group['metadata'] | null;
    readonly directoryListing: GroupDirectoryListing | undefined;
    readonly maxSpectators: number | null;
    readonly actor: GroupMutationActorSession;
}

interface GroupMutationActorSession {
    readonly clientId: string | null;
    readonly sessionId: string | null;
}

function computeUpdatedGroupMetadata(
    { current, replacement, directoryListing, maxSpectators, actor }: ComputeUpdatedGroupMetadataInput
): Group['metadata'] {
    const metadata = { ...structuredClone(replacement ?? current) };
    // Generic metadata replacement does not own discovery policy, even when it carries a stale copy.
    delete metadata[GROUP_DIRECTORY_LISTING_METADATA_KEY];
    const setting = directoryListing ?? current[GROUP_DIRECTORY_LISTING_METADATA_KEY];
    if (setting !== undefined) {
        metadata[GROUP_DIRECTORY_LISTING_METADATA_KEY] = setting;
    }
    delete metadata[GROUP_SPECTATOR_CAPACITY_METADATA_KEY];
    const spectatorCapacity = maxSpectators ?? current[GROUP_SPECTATOR_CAPACITY_METADATA_KEY];
    if (spectatorCapacity !== undefined) {
        metadata[GROUP_SPECTATOR_CAPACITY_METADATA_KEY] = spectatorCapacity;
    }
    if (Object.hasOwn(current, ROOM_LOBBY_METADATA_KEY)) {
        metadata[ROOM_LOBBY_METADATA_KEY] = current[ROOM_LOBBY_METADATA_KEY];
    }
    if (Object.hasOwn(current, ROOM_LOBBY_REGISTRATION_METADATA_KEY)) {
        metadata[ROOM_LOBBY_REGISTRATION_METADATA_KEY] = current[ROOM_LOBBY_REGISTRATION_METADATA_KEY];
    }
    delete metadata[GROUP_RETENTION_METADATA_KEY];
    const retention = readGroupRetentionState(current);
    if (retention !== null) {
        metadata[GROUP_RETENTION_METADATA_KEY] = { ...retention };
    }
    delete metadata[GROUP_SESSION_SCHEDULE_METADATA_KEY];
    const schedule = readGroupSessionSchedule(current);
    if (schedule !== null) {
        metadata[GROUP_SESSION_SCHEDULE_METADATA_KEY] = { ...schedule };
    }
    if (Object.hasOwn(current, ROOM_DIRECTOR_SUCCESSION_METADATA_KEY)) {
        metadata[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY] = current[ROOM_DIRECTOR_SUCCESSION_METADATA_KEY];
    }
    delete metadata[RALLAR_GROUP_DIRECTOR_METADATA_KEY];
    if (
        Object.hasOwn(current, RALLAR_GROUP_DIRECTOR_METADATA_KEY) &&
        (Object.hasOwn(current, ROOM_DIRECTOR_SUCCESSION_METADATA_KEY) ||
            !isDirectorResignation({ current, replacement, actor }))
    ) {
        metadata[RALLAR_GROUP_DIRECTOR_METADATA_KEY] = current[RALLAR_GROUP_DIRECTOR_METADATA_KEY];
    }
    if (Object.hasOwn(current, ROOM_CLOCKS_METADATA_KEY)) {
        metadata[ROOM_CLOCKS_METADATA_KEY] = current[ROOM_CLOCKS_METADATA_KEY];
    }
    if (Object.hasOwn(current, ROOM_DEADLINES_METADATA_KEY)) {
        metadata[ROOM_DEADLINES_METADATA_KEY] = current[ROOM_DEADLINES_METADATA_KEY];
    }
    return metadata;
}

function isDirectorResignation(
    { current, replacement, actor }: Pick<ComputeUpdatedGroupMetadataInput, 'current' | 'replacement' | 'actor'>
): boolean {
    if (replacement === null || Object.hasOwn(replacement, RALLAR_GROUP_DIRECTOR_METADATA_KEY)) {
        return false;
    }
    if (actor.clientId === null || actor.sessionId === null) {
        return false;
    }
    return isRallarGroupDirectorForSession(
        readRallarGroupDirectorAppointment(current),
        { clientId: actor.clientId, sessionId: actor.sessionId }
    );
}
