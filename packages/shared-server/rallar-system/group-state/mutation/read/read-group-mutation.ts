import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import { readsTournamentCompetitors } from '../../../tournaments/assert-tournament-room-kept.ts';
import { readGroupLobbyState } from '../../lobby/group-lobby-storage.ts';
import { requiresGroupLobbyRead } from '../../lobby/requires-group-lobby-read.ts';
import { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import type { GroupStateMutationExactAuthSession } from '../../persistence/read-exact-group-state-mutation.ts';
import type {
    GroupMutationCommand,
    GroupMutationRead,
    GroupMutationSnapshotRead
} from '../group-mutation-contracts.ts';
import { resolveGroupMutationTargetPrincipalId } from '../orchestration/resolve-group-mutation-target-identity.ts';
import { readsGroupActiveMemberPrincipalIds, readsGroupLifecyclePolicy } from './group-mutation-read-scope.ts';
import { readExactGroupMutation } from './read-exact-group-mutation.ts';
import { readSequentialGroupMutation } from './read-sequential-group-mutation.ts';
import { isTemporaryManagementTransfer } from './resolve-group-mutation-read-identities.ts';

/** A mutation read and the authenticated session its statement selected; unread when the read was sequential. */
export interface SessionGroupMutationRead {
    readonly read: GroupMutationRead;
    readonly authSession: GroupStateMutationExactAuthSession;
}

/** A mutation read with its result snapshot, and the authenticated session its statement selected. */
export interface SessionGroupMutationSnapshotRead extends GroupMutationSnapshotRead {
    readonly authSession: GroupStateMutationExactAuthSession;
}

const UNREAD_AUTH_SESSION: GroupStateMutationExactAuthSession = { status: 'unread' };

interface ReadGroupMutationInput {
    readonly repository: GroupStateRepository;
    readonly command: GroupMutationCommand;
    readonly authSessionId: string | null;
    readonly lobbyDefault?: boolean;
}

export async function readGroupMutation(
    { repository, command, authSessionId, lobbyDefault = false }: ReadGroupMutationInput
): Promise<SessionGroupMutationRead> {
    const exact = readsExactGroupMutation(command)
        ? await readExactGroupMutation({ repository, command, includeGroupSnapshot: false, authSessionId })
        : null;
    const result = exact === null
        ? { read: await readSequentialGroupMutationWithPolicy(repository, command), authSession: UNREAD_AUTH_SESSION }
        : { read: exact.read, authSession: exact.authSession };
    return {
        ...result,
        read: await readGroupRulesForMutation({ repository, command, read: result.read, lobbyDefault })
    };
}

/**
 * The read and the group snapshot the command's result carries. The exact read takes both from one statement, so
 * the snapshot always matches the read; the sequential read runs beside a snapshot read of its own.
 */
export async function readGroupMutationWithSnapshot(
    { repository, command, authSessionId, lobbyDefault = false }: ReadGroupMutationInput
): Promise<SessionGroupMutationSnapshotRead> {
    const exact = readsExactGroupMutation(command)
        ? await readExactGroupMutation({ repository, command, includeGroupSnapshot: true, authSessionId })
        : null;
    if (exact !== null) {
        if (exact.groupSnapshot.status !== 'read') {
            throw new TypeError('An exact read that includes the group snapshot returns it');
        }
        return {
            read: await readGroupRulesForMutation({ repository, command, read: exact.read, lobbyDefault }),
            currentSnapshot: exact.groupSnapshot.snapshot,
            authSession: exact.authSession
        };
    }
    const [read, currentSnapshot] = await Promise.all([
        readSequentialGroupMutationWithPolicy(repository, command),
        repository.readSnapshot(command.aggregateRef)
    ]);
    return {
        read: await readGroupRulesForMutation({ repository, command, read, lobbyDefault }),
        currentSnapshot,
        authSession: UNREAD_AUTH_SESSION
    };
}

function readsExactGroupMutation(command: GroupMutationCommand): boolean {
    return command.operation !== 'appointDirector' && !isTemporaryManagementTransfer(command) &&
        !readsGroupActiveMemberPrincipalIds(command.operation);
}

async function readSequentialGroupMutationWithPolicy(
    repository: GroupStateRepository,
    command: GroupMutationCommand
): Promise<GroupMutationRead> {
    // Safe beside the sequential read because the policy document is written
    // once at creation and never updated in this release; a policy-update
    // surface must move this into the read's stability window.
    const lifecyclePolicy = readsGroupLifecyclePolicy(command)
        ? await repository.readLifecyclePolicy(command.aggregateRef)
        : null;
    return await readSequentialGroupMutation({ repository, command, lifecyclePolicy });
}

interface ReadGroupRulesInput {
    readonly repository: GroupStateRepository;
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly lobbyDefault: boolean;
}

/** What owns the room beside its group rows: its lobby, and a tournament match being played in it. */
async function readGroupRulesForMutation(input: ReadGroupRulesInput): Promise<GroupMutationRead> {
    const read = await readLobbyForMutation(input);
    if (
        read.idempotency !== null || read.group === null || !readsTournamentCompetitors(input.command, read.group.value)
    ) {
        return read;
    }
    // The match begins with its room, so a command that finds the room finds the match; it can only end after this read.
    return {
        ...read,
        tournamentCompetitors: await input.repository.readPlayingCompetitors(input.command.aggregateRef)
    };
}

async function readLobbyForMutation(
    { repository, command, read, lobbyDefault }: ReadGroupRulesInput
): Promise<GroupMutationRead> {
    if (!requiresGroupLobbyRead(command, read, lobbyDefault)) {
        return read;
    }
    const configures = command.operation === 'updateGroup' && command.input.roomLobby?.operation === 'configure';
    const principalId = resolveGroupMutationTargetPrincipalId(command);
    const targets = configures ? read.activeMembers?.map((member) => member.principalId) ?? [] : [];
    const includeCandidateMembers = command.operation === 'rotateGroupJoinCode' ||
        command.operation === 'updateGroup' && (command.input.joinMode !== null || command.input.metadata !== null) ||
        read.lifecyclePolicy?.status === 'present' &&
            (read.lifecyclePolicy.policy.admission.mode === 'closed' ||
                read.lifecyclePolicy.policy.admission.untilMemberCount !== null);
    const lobbyState = await readGroupLobbyState({
        repository,
        roomRef: command.aggregateRef,
        principalIds: principalId ? [...targets, principalId] : targets,
        includeCandidateMembers,
        mode: command.operation === 'createGroup' ? 'expired' : 'active'
    });
    // Some lobby reads follow the group query. Recheck its revision before using the private roster and policy together.
    if (read.group) {
        const current = await repository.findGroupEntry(command.aggregateRef);
        if (current?.entry.revision !== read.group.entry.revision || current.entry.value !== read.group.entry.value) {
            throw new RuntimeStateWriteConflictError();
        }
    }
    return { ...read, lobbyState };
}
