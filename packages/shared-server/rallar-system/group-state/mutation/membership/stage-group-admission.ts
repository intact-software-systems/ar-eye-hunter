import type { GroupMember } from '@shared/api/group-types.ts';

import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import { stageGroupLobbyRead } from '../../lobby/stage-group-lobby-read.ts';
import type { GroupMutationComputedWrite, GroupMutationRead } from '../group-mutation-contracts.ts';

/** The rows of a room that every admission reads and changes, as the admissions before it in one transaction leave them. */
export interface GroupAdmissionStage {
    readonly group: NonNullable<GroupMutationRead['group']>;
    readonly activeMembers: GroupMutationRead['activeMembers'];
    readonly sessionReservations: GroupMutationRead['sessionReservations'];
    readonly lobbyState: GroupMutationRead['lobbyState'];
}

/** The stage before the first admission: the first read's rows, with the lobby account of every joiner. */
export function toGroupAdmissionStage(
    group: GroupAdmissionStage['group'],
    first: GroupMutationRead,
    reads: readonly GroupMutationRead[]
): GroupAdmissionStage {
    const accounts = new Map(
        reads
            .flatMap((read) => read.lobbyState?.accounts ?? [])
            .map((account) => [account.principalId, account])
    );
    return {
        group,
        activeMembers: first.activeMembers,
        sessionReservations: first.sessionReservations,
        lobbyState: first.lobbyState && { ...first.lobbyState, accounts: [...accounts.values()] }
    };
}

/** Whether two reads found the same room row and the same lobby row, so one can be staged on the other. */
export function hasSameGroupAdmissionRows(left: GroupMutationRead, right: GroupMutationRead): boolean {
    return left.group?.entry.revision === right.group?.entry.revision &&
        left.group?.entry.value === right.group?.entry.value &&
        left.lobbyState?.lobby?.entry.revision === right.lobbyState?.lobby?.entry.revision &&
        left.lobbyState?.lobby?.entry.value === right.lobbyState?.lobby?.entry.value;
}

/** The next admission observes this one's guarded write at its successor revision. */
export function computeNextGroupAdmissionStage(
    stage: GroupAdmissionStage,
    computed: GroupMutationComputedWrite,
    nowEpochMs: number
): GroupAdmissionStage {
    if (computed.guard.kind !== 'group') {
        throw new TypeError('Group admission must guard its group');
    }
    return {
        group: toStagedEntry(stage.group, computed.guard.value, new Date(nowEpochMs).toISOString()),
        activeMembers: replaceActiveMembers(stage.activeMembers, computed.members),
        sessionReservations: toStagedSessionReservations(stage.sessionReservations, computed.sessionReservationWrite),
        lobbyState: stageGroupLobbyRead(stage.lobbyState, computed.lobbyEffects, nowEpochMs)
    };
}

/** The active members the next write of one transaction meets after this one changed some of them. */
export function replaceActiveMembers(
    current: readonly GroupMember[] | null,
    changes: readonly GroupMember[]
): readonly GroupMember[] {
    if (current === null) {
        throw new TypeError('Consecutive group writes require the active members');
    }
    const changed = new Set(changes.map((member) => member.principalId));
    return [...current.filter((member) => !changed.has(member.principalId)), ...changes]
        .filter((member) => member.status === 'active');
}

function toStagedSessionReservations(
    current: GroupAdmissionStage['sessionReservations'],
    write: GroupMutationComputedWrite['sessionReservationWrite']
): GroupAdmissionStage['sessionReservations'] {
    if (write === null) {
        return current;
    }
    if (current === null) {
        throw new TypeError('Scheduled admission requires reservation state');
    }
    return toStagedEntry(current, write.value, current.entry.updatedTimestamp);
}

function toStagedEntry<T>(
    current: RuntimeStateEntryValue<T>,
    value: T,
    updatedTimestamp: string
): RuntimeStateEntryValue<T> {
    return {
        value,
        entry: {
            ...current.entry,
            value: JSON.stringify(value),
            revision: current.entry.revision + 1,
            updatedTimestamp
        }
    };
}
