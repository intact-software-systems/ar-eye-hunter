import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { GROUP_SPECTATOR_CAPACITY_METADATA_KEY } from '@shared/api/group-spectating.ts';
import type { Group, GroupMember } from '@shared/api/group-types.ts';
import { ROOM_LOBBY_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    isGroupLifecycleTransitionOperation,
    type GroupMutationCommand,
    type GroupMutationComputed,
    type GroupMutationComputedWrite,
    type GroupMutationFacts,
    type GroupMutationRead
} from '../group-state/mutation/group-mutation-contracts.ts';
import { GroupPolicyDeniedError } from '../group-state/policy/group-policy-result.ts';

/** The room of a match is created with one seat for each competitor, and keeps them while the match is played. */
const COMPETITOR_COUNT = 2;

interface TournamentRoomChange {
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly facts: Pick<GroupMutationFacts, 'internalAuthority'>;
    readonly computed: GroupMutationComputed;
}

/** What decides who can come into the room and stay there. */
interface TournamentRoomEntry
    extends Pick<Group, 'status' | 'kind' | 'joinMode' | 'maxMembers' | 'maxSessionsPerMember'> {
    readonly maxSpectators: ApiJsonValue;
    readonly lobby: ApiJsonValue;
}

/** Whether to read who plays: always, except for the commands that write neither members nor settings of the room. */
export function readsTournamentCompetitors(command: GroupMutationCommand, group: Group): boolean {
    if (group.maxMembers !== COMPETITOR_COUNT) {
        return false;
    }
    switch (command.operation) {
        case 'connectPresence':
        case 'heartbeatPresence':
        case 'drainPresence':
        case 'disconnectPresence':
        case 'subscribeGroupTopic':
        case 'unsubscribeGroupTopic':
        case 'grantGroupPublication':
        case 'revokeGroupPublication':
        case 'applyPlannedLayout':
        case 'updateGroupActivationStatus':
        case 'pauseGroupTransport':
        case 'resumeGroupTransport':
            return false;
        default:
            return !isGroupLifecycleTransitionOperation(command.operation);
    }
}

/**
 * While a tournament match is played, its room keeps both seats for the two competitors: each gives up or takes their
 * own seat, nobody else does either, and the room stays as open as it was. Judged by what the command would write.
 */
export function assertTournamentRoomKept({ command, read, facts, computed }: TournamentRoomChange): void {
    const { tournamentCompetitors, group } = read;
    if (
        tournamentCompetitors === null || group === null || computed.outcome !== 'write' ||
        facts.internalAuthority === 'guest-expiry'
    ) {
        return;
    }
    if (
        changesEntry(group.value, computed) ||
        computed.members.some((member) =>
            tournamentCompetitors.includes(member.principalId)
                ? member.principalId !== command.input.actorPrincipalId && changesSeat(findMember(read, member), member)
                : isPlayer(member)
        )
    ) {
        throw new GroupPolicyDeniedError({
            allowed: false,
            code: 'group-policy-denied',
            message: 'A tournament match is being played in this room.'
        });
    }
}

function changesEntry(before: Group, { guard }: GroupMutationComputedWrite): boolean {
    return guard.kind === 'group' && !jsonEquals(toEntry(before), toEntry(guard.value));
}

function toEntry({ status, kind, joinMode, maxMembers, maxSessionsPerMember, metadata }: Group): TournamentRoomEntry {
    return {
        status,
        kind,
        joinMode,
        maxMembers,
        maxSessionsPerMember,
        maxSpectators: metadata[GROUP_SPECTATOR_CAPACITY_METADATA_KEY] ?? null,
        lobby: metadata[ROOM_LOBBY_METADATA_KEY] ?? null
    };
}

function changesSeat(before: GroupMember | undefined, after: GroupMember): boolean {
    return before?.status !== after.status || isPlayer(before) !== isPlayer(after);
}

function isPlayer({ role, status }: GroupMember): boolean {
    return status === 'active' && role !== 'spectator';
}

function findMember(
    { actorMember, targetMember }: GroupMutationRead,
    { principalId }: GroupMember
): GroupMember | undefined {
    return [actorMember, targetMember].find((member) => member?.principalId === principalId) ?? undefined;
}
