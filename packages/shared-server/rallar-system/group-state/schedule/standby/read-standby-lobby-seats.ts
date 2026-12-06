import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomLobbyAccountView } from '@shared/api/room-lobbies/room-lobby.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { toUpdateCommand } from '../../group-mutation-command.ts';
import { readGroupMutation } from '../../mutation/read/read-group-mutation.ts';
import { readGroupSessionViewAudience } from '../read-group-session-view-audience.ts';
import type { SessionWaiter } from '../reservations/group-session-waitlist.ts';
import { readStandbySwitch } from './read-standby-switch.ts';
import type { GroupMutationCommand, GroupMutationRead, GroupUpdateCommand } from '../../mutation/group-mutation-contracts.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';

interface PriorLobbyAccount {
    readonly principalId: string;
    readonly stored: RuntimeStateEntryValue<RoomLobbyAccountView> | null;
}

export interface StandbyLobbySeatsRead {
    readonly accounts: readonly PriorLobbyAccount[];
    readonly source: {
        readonly command: GroupUpdateCommand;
        readonly read: GroupMutationRead;
    } | null;
}

export function priorLobbySeatGroup(
    account: RoomLobbyAccountView | undefined,
    target: GroupRef,
    now: number
): GroupRef | undefined {
    const seat = account?.seat;
    if (
        !seat || isSameGroupRef(seat.roomRef, target) || (seat.deadlineEpochMs !== null && seat.deadlineEpochMs <= now)
    ) {
        return;
    }
    return seat.roomRef;
}

interface StandbyLobbySeatsInput {
    readonly repository: GroupStateRepository;
    readonly runtime: RuntimeStateRepositoryLike;
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly now: number;
}

/** Capture only account slots whose accepted seat can change in this mutation. */
export async function readStandbyLobbySeats(
    { repository, runtime, command, read, now }: StandbyLobbySeatsInput
): Promise<StandbyLobbySeatsRead | undefined> {
    if (
        !read.group || read.idempotency || !read.sessionReservations ||
        !readGroupSessionSchedule(read.group.value.metadata)?.liveStandby
    ) {
        return;
    }
    const actor = command.input.actorPrincipalId;
    const accepting = command.operation === 'changeGroupSession' && command.input.action === 'accept-standby';
    const receiving = accepting || (command.operation === 'changeGroupSession' && command.input.action === 'redeem-transfer');
    const accounts = await readAcceptedSeatAccounts({
        repository, groupRef: command.aggregateRef, waitlist: read.sessionReservations.value.waitlist,
        receivingPrincipalId: receiving ? actor : null
    });
    if (!accounts.length) return;
    const actorSlot = accounts.find((account) => account.principalId === actor)?.stored;
    const seat = actorSlot?.value.seat;
    if (
        !accepting || !actor || !seat || seat.status === 'standby-accepted' ||
        isSameGroupRef(command.aggregateRef, seat.roomRef)
    ) {
        return { accounts, source: null };
    }
    const prior = seat.roomRef;
    const id = computeSha256CanonicalJson({ lobbyRelease: command.commandId, prior, target: command.aggregateRef, actor });
    const release = toUpdateCommand({
        scope: prior, groupId: prior.groupId,
        request: { actorPrincipalId: actor, roomLobby: { operation: 'release' } }
    }, { requestId: null, commandId: 'standby-lobby-release:' + id });
    const { read: source } = await readGroupMutation({ repository, command: release, authSessionId: null });
    const roster = source.lobbyState;
    const captured = roster?.accounts.find((account) => account.principalId === actor)?.stored;
    if (
        !roster?.lobby || !source.group || !captured || captured.entry.revision !== actorSlot.entry.revision ||
        captured.entry.value !== actorSlot.entry.value ||
        !(roster.lobby.value.seats.some((row) => row.principalId === actor) ||
            roster.lobby.value.waiters.some((row) => row.principalId === actor))
    ) {
        throw new RuntimeStateWriteConflictError();
    }
    const [sourceAccounts, standbySwitch, sessionViewAudience] = await Promise.all([
        readAcceptedSeatAccounts({ repository, groupRef: prior, waitlist: source.sessionReservations?.value.waitlist, receivingPrincipalId: null }),
        readStandbySwitch({ repository, runtime, command: release, read: source, now }),
        source.sessionReservations ? readGroupSessionViewAudience(runtime, prior, now) : null
    ]);
    return {
        accounts,
        source: {
            command: release,
            read: {
                ...source,
                lobbyState: { ...roster, exchangingPrincipalId: actor },
                sessionViewAudience,
                ...(sourceAccounts.length && { standbyLobbySeats: { accounts: sourceAccounts, source: null } }),
                ...(standbySwitch && { standbySwitch })
            }
        }
    };
}

interface AcceptedSeatAccountsInput {
    readonly repository: GroupStateRepository;
    readonly groupRef: GroupRef;
    readonly waitlist: readonly SessionWaiter[] | undefined;
    readonly receivingPrincipalId: string | null;
}

async function readAcceptedSeatAccounts(
    { repository, groupRef, waitlist, receivingPrincipalId }: AcceptedSeatAccountsInput
): Promise<PriorLobbyAccount[]> {
    const principals = new Set((waitlist ?? []).filter(row => row.state === 'standby-accepted').map(row => row.principalId));
    if (receivingPrincipalId) principals.add(receivingPrincipalId);
    return Promise.all([...principals].map(async principalId => ({
        principalId,
        stored: await repository.findLobbyCommitmentEntry(groupRef, principalId) ?? null
    })));
}
