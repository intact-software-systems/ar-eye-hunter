import { computeRoomPlayers, isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import { toParticipationKey } from '@shared/api/group-presence/to-participation-key.ts';
import type { GroupMember, GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import { hasAgreed, type RoomViewingRecord, type RoomViewingState } from '@shared/api/room-viewing/room-viewing.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchGuard
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRoomPlayerMutation,
    type ComputedRoomPlayerChange,
    type RoomPlayerMutationConfig
} from '../room-players/room-player-mutation.ts';
import type { RoomViewingCommand } from './room-viewing-command.ts';
import type { RoomViewingRead } from './room-viewing-service.ts';
import {
    ROOM_VIEWINGS_NAMESPACE,
    toViewedRoomStorageKey,
    VIEWED_ROOMS_NAMESPACE
} from './room-viewing-storage.ts';
import { toRoomViewingChoiceToken } from './to-room-viewing-choice-token.ts';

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
    const record = next.right ?? null;
    if (room === null || record === null || record === viewing?.value) {
        return { outcome, mutation: null };
    }
    const guard = toViewingGuard(command, viewing, record);
    const mutation = computeRoomPlayerMutation({
        command,
        traceId,
        nowEpochMs,
        room,
        needsPresence: change.action === 'agree',
        fencesRoom: guard.operation === 'insert',
        guard,
        effects: computeViewedRoomEffects(read, record),
        outbox: [],
        resource: 'room-viewing'
    }, config);
    return { outcome, mutation };
}

/** The record with this player's agreement; the stored record itself when it holds that already. */
function computeAgreement(
    { command, nowEpochMs, room, viewing }: RoomViewingRead,
    { subjectId, replaces, choiceToken }: RoomViewingChange.Agree
): Either<RoomViewingChange.Refusal, RoomViewingRecord> {
    const snapshot = room?.group.snapshot;
    const member = resolveActiveMember(snapshot, command.principalId);
    if (!snapshot || !member || !isPresentRoomPlayer(snapshot, command, nowEpochMs)) {
        return Either.ofLeft('not-present-player');
    }
    const record = viewing?.value ?? null;
    if (choiceToken !== toRoomViewingChoiceToken(member, record)) {
        return Either.ofLeft('stale-choice');
    }
    const stored = record?.viewing ?? null;
    const current = stored?.subjectId === subjectId ? stored : null;
    if (current === null && replaces !== (stored?.subjectId ?? null)) {
        return Either.ofLeft('stale-subject');
    }
    if (record !== null && hasAgreed(current, member)) {
        return Either.ofRight(record);
    }
    const others = computeOtherAgreements(command, snapshot, { viewing: current, nowEpochMs });
    return Either.ofRight({
        roomRef: command.roomRef,
        withdrawalCount: record?.withdrawalCount ?? 0,
        viewing: {
            // The id stays only for a player who joins agreements that stand.
            viewingId: current !== null && others.length > 0 ? current.viewingId : requireNewViewingId(command),
            subjectId,
            agreements: [...others, { principalId: member.principalId, participationKey: toParticipationKey(member) }]
        }
    });
}

/**
 * The record without this member's agreement. It counts a player's withdrawal also when there is none to take back,
 * because one may still be on its way. One of a member who plays no more is refused without that: it was decided in another
 * stay. An agreement that has ended by itself is taken back like any other.
 */
function computeWithdrawal(
    { command, nowEpochMs, room, viewing }: RoomViewingRead
): Either<RoomViewingChange.Refusal, RoomViewingRecord | null> {
    const snapshot = room?.group.snapshot;
    if (!snapshot || !resolveActiveMember(snapshot, command.principalId)) {
        return Either.ofLeft('not-member');
    }
    const record = viewing?.value ?? null;
    const stored = record?.viewing ?? null;
    const endsAgreement = stored?.agreements.some(({ principalId }) => principalId === command.principalId) ?? false;
    const isPlayer = computeRoomPlayers(snapshot, nowEpochMs)
        .some(({ member }) => member.principalId === command.principalId);
    if (!endsAgreement && !isPlayer) {
        return Either.ofRight(record);
    }
    const agreements = computeOtherAgreements(command, snapshot, { viewing: stored, nowEpochMs });
    return Either.ofRight({
        roomRef: command.roomRef,
        withdrawalCount: (record?.withdrawalCount ?? 0) + 1,
        viewing: stored === null || agreements.length === 0 ? null : {
            ...stored,
            // An earlier link must name nothing once one of its agreements is taken back.
            viewingId: endsAgreement ? requireNewViewingId(command) : stored.viewingId,
            agreements
        }
    });
}

export function resolveActiveMember(
    snapshot: GroupSnapshot | undefined,
    principalId: PrincipalId
): GroupMember | undefined {
    return snapshot?.members.find((member) => member.principalId === principalId && member.status === 'active');
}

/** What the other players agreed in the stay that they still have. Every write drops the agreements that have ended. */
function computeOtherAgreements(
    { principalId }: RoomViewingCommand,
    snapshot: GroupSnapshot,
    { viewing, nowEpochMs }: Pick<RoomViewingState, 'viewing' | 'nowEpochMs'>
): readonly RoomViewingRecord.Agreement[] {
    const stays = computeRoomPlayers(snapshot, nowEpochMs).map(({ member }) => toParticipationKey(member));
    return (viewing?.agreements ?? []).filter((agreement) =>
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
    next: RoomViewingRecord
): RuntimeStateGuardedBatchGuard {
    const row = {
        namespace: ROOM_VIEWINGS_NAMESPACE,
        key: groupStateGroupStorageKey(roomRef),
        value: JSON.stringify(next),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return stored === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: stored.entry.revision };
}

/** Keeps the room of the current viewing id findable, and of no earlier one. */
function computeViewedRoomEffects(
    { command, viewing, viewedRoom }: RoomViewingRead,
    next: RoomViewingRecord
): readonly RuntimeStateGuardedBatchEffect[] {
    const storedId = viewing?.value.viewing?.viewingId;
    const nextId = next.viewing?.viewingId;
    if (storedId === nextId) {
        return [];
    }
    const ended: readonly RuntimeStateGuardedBatchEffect[] = viewedRoom === null ? [] : [{
        effectId: 'ended-viewing',
        operation: 'delete',
        namespace: VIEWED_ROOMS_NAMESPACE,
        key: viewedRoom.entry.key,
        expectedRevision: viewedRoom.entry.revision
    }];
    const started: readonly RuntimeStateGuardedBatchEffect[] = nextId === undefined ? [] : [{
        effectId: 'started-viewing',
        operation: 'insert',
        namespace: VIEWED_ROOMS_NAMESPACE,
        key: toViewedRoomStorageKey(nextId),
        value: JSON.stringify(command.roomRef),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    }];
    return [...ended, ...started];
}
