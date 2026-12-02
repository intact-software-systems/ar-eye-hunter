import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomLobbyAccountView } from '@shared/api/room-lobbies/room-lobby.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import { readGroupLobbyCommitments } from '../../lobby/group-lobby-storage.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../../mutation/group-mutation-contracts.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';

interface PriorLobbyAccount {
    readonly principalId: string;
    readonly stored: RuntimeStateEntryValue<RoomLobbyAccountView> | null;
}

export interface StandbyLobbySeatsRead {
    readonly accounts: readonly PriorLobbyAccount[];
    readonly source: {
        readonly groupCreatedAtEpochMs: number;
        readonly roster: Awaited<ReturnType<typeof readGroupLobbyCommitments>>;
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

/** Capture only account slots whose accepted seat can change in this mutation. */
export async function readStandbyLobbySeats(
    repository: GroupStateRepository,
    command: GroupMutationCommand,
    read: GroupMutationRead
): Promise<StandbyLobbySeatsRead | undefined> {
    if (
        !read.group || read.idempotency || !read.sessionReservations ||
        !readGroupSessionSchedule(read.group.value.metadata)?.liveStandby
    ) {
        return;
    }
    const principalIds = new Set(
        (read.sessionReservations.value.waitlist ?? []).filter((row) => row.state === 'standby-accepted').map((row) =>
            row.principalId
        )
    );
    const actor = command.input.actorPrincipalId;
    const accepting = command.operation === 'changeGroupSession' && command.input.action === 'accept-standby';
    if (
        actor &&
        (accepting || (command.operation === 'changeGroupSession' && command.input.action === 'redeem-transfer'))
    ) {
        principalIds.add(actor);
    }
    if (!principalIds.size) {
        return;
    }
    const accounts = await Promise.all([...principalIds].map(async (principalId) => ({
        principalId,
        stored: await repository.findLobbyCommitmentEntry(command.aggregateRef, principalId) ?? null
    })));
    const actorSlot = accounts.find((account) => account.principalId === actor)?.stored;
    const seat = actorSlot?.value.seat;
    if (
        !accepting || !actor || !seat || seat.status === 'standby-accepted' ||
        isSameGroupRef(command.aggregateRef, seat.roomRef)
    ) {
        return { accounts, source: null };
    }
    const roster = await readGroupLobbyCommitments({ repository, roomRef: seat.roomRef, principalIds: [actor] });
    const group = await repository.findGroupEntry(seat.roomRef);
    const captured = roster.accounts.find((account) => account.principalId === actor)?.stored;
    if (
        !roster.lobby || !group || !captured || captured.entry.revision !== actorSlot.entry.revision ||
        captured.entry.value !== actorSlot.entry.value ||
        !(roster.lobby.value.seats.some((row) => row.principalId === actor) ||
            roster.lobby.value.waiters.some((row) => row.principalId === actor))
    ) {
        throw new RuntimeStateWriteConflictError();
    }
    return { accounts, source: { roster, groupCreatedAtEpochMs: group.value.created.atEpochMs } };
}
