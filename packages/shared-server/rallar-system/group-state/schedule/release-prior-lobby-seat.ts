import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { changeRoomLobby, type RoomLobbyAccountView } from '@shared/api/room-lobbies/room-lobby.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { computeViewInvalidationPublication, type ViewInvalidationPublication } from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import { computeGroupLobbyPublication } from '../lobby/compute-group-lobby-publication.ts';
import {
    computeGroupLobbyEffects,
    GROUP_LOBBY_COMMITMENTS_NAMESPACE,
    lobbyCommitmentKey,
    readGroupLobbyCommitments
} from '../lobby/group-lobby-storage.ts';
import type { GroupMutationCommand, GroupMutationRead, GroupSessionReservationWrite } from '../mutation/group-mutation-contracts.ts';
import type { GroupMutationWriteInput } from '../mutation/group-mutation-result.ts';
import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import { denyGroupPolicy, GroupPolicyDeniedError } from '../policy/group-policy-result.ts';
import type { SessionWaiter } from './reservations/group-session-waitlist.ts';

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

export function priorLobbySeatRoom(account: RoomLobbyAccountView | undefined, target: GroupRef, now: number): GroupRef | undefined {
    const seat = account?.seat;
    if (!seat || isSameGroupRef(seat.roomRef, target) || (seat.deadlineEpochMs !== null && seat.deadlineEpochMs <= now)) return;
    return seat.roomRef;
}

/** Capture only account slots whose accepted seat can change in this mutation. */
export async function readStandbyLobbySeats(
    repository: GroupStateRepository, command: GroupMutationCommand, read: GroupMutationRead
): Promise<StandbyLobbySeatsRead | undefined> {
    if (!read.group || read.idempotency || !read.sessionReservations || !readGroupSessionSchedule(read.group.value.metadata)?.liveStandby) return;
    const principalIds = new Set((read.sessionReservations.value.waitlist ?? []).filter(row => row.state === 'standby-accepted').map(row => row.principalId));
    const actor = command.input.actorPrincipalId;
    const accepting = command.operation === 'changeGroupSession' && command.input.action === 'accept-standby';
    if (actor && (accepting || (command.operation === 'changeGroupSession' && command.input.action === 'redeem-transfer'))) principalIds.add(actor);
    if (!principalIds.size) return;
    const accounts = await Promise.all([...principalIds].map(async principalId => ({
        principalId, stored: await repository.findLobbyCommitmentEntry(command.aggregateRef, principalId) ?? null
    })));
    const actorSlot = accounts.find(account => account.principalId === actor)?.stored;
    const seat = actorSlot?.value.seat;
    if (!accepting || !actor || !seat || seat.status === 'standby-accepted' || isSameGroupRef(command.aggregateRef, seat.roomRef)) {
        return { accounts, source: null };
    }
    const roster = await readGroupLobbyCommitments({ repository, roomRef: seat.roomRef, principalIds: [actor] });
    const group = await repository.findGroupEntry(seat.roomRef);
    const captured = roster.accounts.find(account => account.principalId === actor)?.stored;
    if (!roster.lobby || !group || !captured || captured.entry.revision !== actorSlot.entry.revision ||
        captured.entry.value !== actorSlot.entry.value ||
        !(roster.lobby.value.seats.some(row => row.principalId === actor) || roster.lobby.value.waiters.some(row => row.principalId === actor))) {
        throw new RuntimeStateWriteConflictError();
    }
    return { accounts, source: { roster, groupCreatedAtEpochMs: group.value.created.atEpochMs } };
}

function acceptedSeats(rows: readonly SessionWaiter[] | undefined) {
    return new Map((rows ?? []).flatMap(row => row.state === 'standby-accepted' ? [[row.principalId, row.expiresAtEpochMs] as const] : []));
}

interface StandbyLobbyEffects extends ViewInvalidationPublication {
    readonly effects: RuntimeStateGuardedBatchEffect[];
}

/** One scoped commitment CAS serializes live acceptance with ordinary lobby arrivals, including when the slot was absent. */
export function computeStandbyLobbySeatEffects(
    input: GroupMutationWriteInput,
    reservations: GroupSessionReservationWrite | null,
    targetLobbyEffects: readonly RuntimeStateGuardedBatchEffect[]
): StandbyLobbyEffects {
    const { command, read, facts } = input;
    const captured = read.standbyLobbySeats;
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    const outbox: ViewInvalidationPublication['outbox'][number][] = [];
    const provenance: ViewInvalidationPublication['provenance'][number][] = [];
    if (!captured || !reservations) return { effects, outbox, provenance };
    const room = command.aggregateRef;
    const scope = { applicationId: room.applicationId, workspaceId: room.workspaceId };
    const before = acceptedSeats(read.sessionReservations?.value.waitlist);
    const after = acceptedSeats(reservations.value.waitlist);
    const changed: string[] = [];
    for (const principalId of new Set([...before.keys(), ...after.keys()])) {
        const deadline = after.get(principalId);
        if (deadline === before.get(principalId)) continue;
        const account = captured.accounts.find(row => row.principalId === principalId);
        if (!account) throw new RuntimeStateWriteConflictError();
        const key = lobbyCommitmentKey(room, principalId);
        // Entering a managed lobby already exchanges this same slot for the roster's admitted seat.
        if (targetLobbyEffects.some(effect => effect.namespace === GROUP_LOBBY_COMMITMENTS_NAMESPACE && effect.key === key)) continue;
        const prior = account.stored;
        const identity = { effectId: 'standby-lobby-seat:' + principalId, key, namespace: GROUP_LOBBY_COMMITMENTS_NAMESPACE };
        if (deadline === undefined) {
            if (prior?.value.seat?.status !== 'standby-accepted' || !isSameGroupRef(prior.value.seat.roomRef, room)) continue;
            // An exact retirement cannot delete a new incarnation of this account slot.
            effects.push({ ...identity, operation: 'update-exact', expectedRevision: prior.entry.revision,
                expectedValue: prior.entry.value, value: prior.entry.value, expireAtTimestamp: 0 });
        } else {
            const retired = read.standbySwitch?.retiredSource && read.standbySwitch.expiredPrior?.previousSeatRoom;
            const source = retired && prior?.value.seat?.status === 'standby-accepted' && isSameGroupRef(prior.value.seat.roomRef,retired)
                ? undefined : priorLobbySeatRoom(prior?.value, room, facts.attemptAtEpochMs);
            const reviewed = command.operation === 'changeGroupSession' && command.input.action === 'accept-standby'
                ? command.input.previousSeatRoom : undefined;
            if (source ? !reviewed || !isSameGroupRef(source, reviewed) : reviewed !== undefined) {
                throw new GroupPolicyDeniedError(denyGroupPolicy('group-policy-denied', 'Review the current seat before replacing it.'));
            }
            if (captured.source && command.input.actorPrincipalId === principalId) {
                const { roster, groupCreatedAtEpochMs } = captured.source;
                const lobby = roster.lobby!.value;
                const released = changeRoomLobby(lobby, { kind: 'release', principalId }, facts.attemptAtEpochMs).lobby;
                const release = computeGroupLobbyEffects({ read: roster, after: released, roomRef: lobby.roomRef });
                // The departing player's slot is exchanged below. Other promoted waiters keep their own guarded effects.
                for (const effect of release) {
                    if (effect.namespace !== identity.namespace || effect.key !== key) effects.push({ ...effect, effectId: 'prior:' + effect.effectId });
                }
                const notice = computeGroupLobbyPublication({ roomRef: lobby.roomRef, groupCreatedAtEpochMs,
                    before: lobby, after: released, createdAtEpochMs: facts.nowEpochMs, serviceId: facts.serviceId,
                    traceId: facts.traceId, retentionMs: facts.expireAtEpochMs - facts.nowEpochMs });
                outbox.push(...notice.outbox);
                provenance.push(...notice.provenance);
            }
            const value: RoomLobbyAccountView = { scope, principalId, seat: { roomRef: room, status: 'standby-accepted', deadlineEpochMs: deadline } };
            effects.push({ ...identity, ...(prior ? { operation: 'update-exact', expectedRevision: prior.entry.revision, expectedValue: prior.entry.value } as const :
                { operation: 'insert' } as const), value: JSON.stringify(value), expireAtTimestamp: deadline });
        }
        changed.push(principalId);
    }
    if (changed.length) {
        const notice = computeViewInvalidationPublication({ scope, resource: 'room-lobby', principalIds: changed,
            changeId: computeSha256CanonicalJson({ room, standby: command.commandId }), createdAtEpochMs: facts.nowEpochMs,
            serviceId: facts.serviceId, traceId: facts.traceId, retentionMs: facts.expireAtEpochMs - facts.nowEpochMs });
        outbox.push(...notice.outbox);
        provenance.push(...notice.provenance);
    }
    return { effects, outbox, provenance };
}
