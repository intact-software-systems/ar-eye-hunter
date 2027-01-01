import { computeRoomPlayers, isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import { toParticipationKey } from '@shared/api/group-presence/to-participation-key.ts';
import type { GroupMember, GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import { hasAgreed, type RoomViewingRecord, type RoomViewingState } from '@shared/api/room-viewing/room-viewing.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateGuardedBatchGuard } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRoomPlayerMutation,
    type ComputedRoomPlayerChange,
    type RoomPlayerMutationConfig
} from '../room-players/room-player-mutation.ts';
import type { RoomViewingCommand } from './room-viewing-command.ts';
import type { RoomViewingRead } from './room-viewing-service.ts';
import { ROOM_VIEWINGS_NAMESPACE } from './room-viewing-storage.ts';

export function computeRoomViewingMutation(
    read: RoomViewingRead,
    config: RoomPlayerMutationConfig
): ComputedRoomPlayerChange<RoomViewingChange.Outcome> {
    const { command, traceId, nowEpochMs, room, viewing } = read;
    const { change } = command;
    const next = change.action === 'agree' ? computeAgreement(read, change) : computeWithdrawal(read);
    if (next.left !== undefined) {
        return { outcome: { status: 'refused', code: next.left }, mutation: null };
    }
    const outcome: RoomViewingChange.Outcome = { status: change.action === 'agree' ? 'agreed' : 'withdrawn' };
    if (room === null || next.right === undefined || next.right === (viewing?.value ?? null)) {
        return { outcome, mutation: null };
    }
    const guard = toViewingGuard(command, viewing, next.right);
    const mutation = computeRoomPlayerMutation({
        command,
        traceId,
        nowEpochMs,
        room,
        needsPresence: change.action === 'agree',
        fencesRoom: guard.operation !== 'update',
        guard,
        effects: [],
        resource: 'room-viewing'
    }, config);
    return { outcome, mutation };
}

/** The record with this player's agreement; the stored record itself when it holds that already. */
function computeAgreement(
    { command, nowEpochMs, room, viewing }: RoomViewingRead,
    { subjectId, replaces }: RoomViewingChange.Agree
): Either<RoomViewingChange.Refusal, RoomViewingRecord> {
    const snapshot = room?.group.snapshot;
    const member = resolveActiveMember(snapshot, command.principalId);
    if (!snapshot || !member || !isPresentRoomPlayer(snapshot, command, nowEpochMs)) {
        return Either.ofLeft('not-present-player');
    }
    const record = viewing?.value ?? null;
    const current = record?.subjectId === subjectId ? record : null;
    if (current === null && replaces !== (record?.subjectId ?? null)) {
        return Either.ofLeft('stale-subject');
    }
    if (current !== null && hasAgreed(current, member)) {
        return Either.ofRight(current);
    }
    const others = computeOtherAgreements(command, snapshot, { record: current, nowEpochMs });
    return Either.ofRight({
        roomRef: command.roomRef,
        // The id stays only for a player who joins agreements that stand.
        viewingId: current !== null && others.length > 0 ? current.viewingId : requireNewViewingId(command),
        subjectId,
        agreements: [...others, { principalId: member.principalId, participationKey: toParticipationKey(member) }]
    });
}

/**
 * The record without this member's agreement, under a new id because an earlier link must name nothing, or null when no
 * agreement is left. An agreement that has ended by itself is taken back like any other.
 */
function computeWithdrawal(
    { command, nowEpochMs, room, viewing }: RoomViewingRead
): Either<RoomViewingChange.Refusal, RoomViewingRecord | null> {
    const snapshot = room?.group.snapshot;
    if (!snapshot || !resolveActiveMember(snapshot, command.principalId)) {
        return Either.ofLeft('not-member');
    }
    const record = viewing?.value ?? null;
    if (!record?.agreements.some(({ principalId }) => principalId === command.principalId)) {
        return Either.ofRight(record);
    }
    const agreements = computeOtherAgreements(command, snapshot, { record, nowEpochMs });
    return Either.ofRight(
        agreements.length === 0 ? null : { ...record, viewingId: requireNewViewingId(command), agreements }
    );
}

function resolveActiveMember(snapshot: GroupSnapshot | undefined, principalId: PrincipalId): GroupMember | undefined {
    return snapshot?.members.find((member) => member.principalId === principalId && member.status === 'active');
}

/** What the other players agreed in the stay that they still have. Every write drops the agreements that have ended. */
function computeOtherAgreements(
    { principalId }: RoomViewingCommand,
    snapshot: GroupSnapshot,
    { record, nowEpochMs }: Pick<RoomViewingState, 'record' | 'nowEpochMs'>
): readonly RoomViewingRecord.Agreement[] {
    const stays = computeRoomPlayers(snapshot, nowEpochMs).map(({ member }) => toParticipationKey(member));
    return (record?.agreements ?? []).filter((agreement) =>
        agreement.principalId !== principalId && stays.includes(agreement.participationKey)
    );
}

function requireNewViewingId({ newViewingId }: RoomViewingCommand): string {
    if (newViewingId === null) {
        throw new TypeError('An admitted room viewing change carries a new id');
    }
    return newViewingId;
}

function toViewingGuard(
    { roomRef }: RoomViewingCommand,
    stored: RuntimeStateEntryValue<RoomViewingRecord> | null,
    next: RoomViewingRecord | null
): RuntimeStateGuardedBatchGuard {
    const identity = { namespace: ROOM_VIEWINGS_NAMESPACE, key: groupStateGroupStorageKey(roomRef) };
    if (next === null) {
        if (stored === null) {
            throw new TypeError('A withdrawal needs the agreement it ends');
        }
        return { ...identity, operation: 'delete', expectedRevision: stored.entry.revision };
    }
    const row = { ...identity, value: JSON.stringify(next), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
    return stored === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: stored.entry.revision };
}
