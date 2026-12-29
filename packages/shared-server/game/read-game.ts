import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomOwnedAppData } from '../app-data/room-owned-app-data.ts';
import { resolveRoomGuestSeat, type RoomGuestRequest } from '../http/room-guest-request.ts';
import {
    computeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import type { GroupStateRepository } from '../rallar-system/group-state/persistence/group-state-repository.ts';
import { SESSIONS_NAMESPACE } from '../rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '../rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import type { TemporaryGame, TemporaryGameTurn } from './temporary-game.ts';

export interface GameReadDependencies {
    readonly data: RoomOwnedAppData;
    readonly groups: Pick<
        GroupStateRepository,
        | 'readSnapshotWithAuthorityGuard'
        | 'readPresenceEntry'
        | 'readTemporaryGroupDeadline'
        | 'readCourtDestinationAccess'
    >;
    readonly now: () => number;
}

export interface Observation<State> {
    readonly turn: TemporaryGameTurn<State>;
    readonly save: RoomOwnedAppData.Read;
    readonly guard: ObservedGroupAuthority;
    readonly deadline: number;
}

export async function readGame<State>(
    game: TemporaryGame<State>,
    dependencies: GameReadDependencies,
    guest: RoomGuestRequest
): Promise<Observation<State> | undefined> {
    const { groups, data, now } = dependencies;
    const { binding } = game;
    const { roomRef, sessionId } = guest;
    const saves = await data.read(roomRef);
    const save = saves.find(({ key }) => key.namespace === binding.namespace && key.storeName === binding.storeName);
    if (!save || (save.entry && save.entry.schemaVersion !== 1)) {
        throw new TypeError('Game store unavailable');
    }
    const state = save.entry ? game.decode(save.entry.value, roomRef) : null;
    const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
    if (!group || !isSameGroupRef(group.snapshot.group, roomRef)) {
        return undefined;
    }
    const access = guest && group.snapshot.group.eventRoom?.destination
        ? await groups.readCourtDestinationAccess(group.snapshot.group, guest.sessionId, now(), guest.clientId)
        : undefined;
    if (!access && (!group.snapshot.group.temporaryPlayerRoom || group.snapshot.group.eventRoom)) {
        return undefined;
    }
    const deadline = access?.deadline ?? await groups.readTemporaryGroupDeadline({
        group: group.snapshot.group,
        now: now(),
        expectedRevision: group.authorityGuard.entry.revision,
        event: undefined
    });
    if (!deadline) {
        return undefined;
    }
    const presence = await Promise.all(group.snapshot.activeSessions.map(async (session) => {
        const ref = { ...roomRef, sessionId: session.sessionId };
        const entry = await groups.readPresenceEntry(ref);
        return {
            session: entry.value?.value,
            observation: {
                namespace: SESSIONS_NAMESPACE,
                key: groupStatePresenceSessionStorageKey(ref),
                entry: entry.value?.entry ?? entry.expiredEntry ?? null
            }
        };
    }));
    const activeSessions = presence.flatMap((row) => row.session ? [row.session] : []);
    const snapshot = { ...group.snapshot, activeSessions };
    const at = now();
    if (at >= deadline || !canView(guest, snapshot, at)) {
        return undefined;
    }
    const guard = computeObservedGroupAuthority({
        group,
        observations: [...(access?.observations ?? []), ...presence.map((row) => row.observation)]
    });
    const turn = { state, snapshot, sessionId, revision: save.entry ? save.entry.revision + 1 : 0, now: at };
    return {
        turn,
        save,
        guard,
        deadline: Math.min(
            deadline,
            ...activeSessions.filter((session) => session.expiresAtEpochMs > at).map((session) =>
                session.expiresAtEpochMs
            )
        )
    };
}

export function canView(guest: RoomGuestRequest, snapshot: GroupSnapshot, now: number): boolean {
    return (!guest.seatBinding || guest.seatBinding === 'court' && !!snapshot.group.eventRoom?.destination) &&
        resolveRoomGuestSeat(guest, snapshot, now) === 'room' &&
        snapshot.activeSessions.some((session) =>
            session.sessionId === guest.sessionId && session.principalId === guest.clientId
        ) &&
        readActiveGroupSessionRole(snapshot, guest.sessionId, now) !== undefined;
}
