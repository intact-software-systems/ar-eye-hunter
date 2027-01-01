import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { Group, GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { resolveRoomGuestSeat, type RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import type { RoomOwnedAppData } from '../app-data/room-owned-app-data.ts';
import {
    computeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import type { GroupStateRepository } from '../rallar-system/group-state/persistence/group-state-repository.ts';
import {
    GROUPS_NAMESPACE,
    SESSIONS_NAMESPACE
} from '../rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '../rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import type { RuntimeStateObservation } from '../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../runtime-state/optimistic-runtime-state-write.ts';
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

type GameRequester = RoomGuestRequest | 'deadline' | 'publication';

export interface Observation<State> {
    readonly turn: TemporaryGameTurn<State>;
    readonly save: RoomOwnedAppData.Read;
    readonly guard: ObservedGroupAuthority;
    readonly deadline: number;
    readonly observations: readonly RuntimeStateObservation[];
}

interface GameReadInput<State> {
    readonly game: TemporaryGame<State>;
    readonly dependencies: GameReadDependencies;
    readonly roomRef: GroupRef;
    readonly requester: GameRequester;
}

export async function readGame<State>(
    { game, dependencies, roomRef, requester }: GameReadInput<State>
): Promise<Observation<State> | undefined> {
    const { groups, data, now } = dependencies;
    const { binding } = game;
    const guest = typeof requester === 'string' ? undefined : requester;
    // Every turn advances this guard. Capture it before the save so a concurrent turn invalidates the read.
    const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
    if (!group || !isSameGroupRef(group.snapshot.group, roomRef)) {
        return undefined;
    }
    const access = await readGameAccess(dependencies, {
        group: group.snapshot.group,
        expectedRevision: group.authorityGuard.entry.revision,
        requester
    });
    if (!access) {
        return undefined;
    }
    const save = await readGameSave(data, roomRef, binding);
    const state = save.entry ? game.decode(save.entry.value, roomRef) : null;
    const presence = await readPresence(dependencies, roomRef, group.snapshot);
    const activeSessions = presence.flatMap((row) => row.session ? [row.session] : []);
    const snapshot = { ...group.snapshot, activeSessions };
    const at = now();
    // The first return window can end while players keep the room alive. Redeliver the sole timer signal.
    if (requester === 'deadline' && at >= access.deadline) {
        throw new RuntimeStateWriteConflictError();
    }
    if (at >= access.deadline || guest && !canView(guest, snapshot, at)) {
        return undefined;
    }
    const observations = [...access.observations, ...presence.map((row) => row.observation)];
    const guard = computeObservedGroupAuthority({ group, observations });
    return {
        turn: {
            state,
            snapshot,
            sessionId: guest?.sessionId ?? '',
            revision: save.entry ? save.entry.revision + 1 : 0,
            now: at
        },
        save,
        guard,
        observations: [
            { namespace: GROUPS_NAMESPACE, key: guard.key, entry: group.authorityGuard.entry },
            ...observations
        ],
        deadline: Math.min(
            access.deadline,
            ...activeSessions.filter((row) => row.expiresAtEpochMs > at).map((row) => row.expiresAtEpochMs)
        )
    };
}

async function readGameSave(data: RoomOwnedAppData, roomRef: GroupRef, binding: RoomOwnedAppData.Binding) {
    const saves = await data.read(roomRef);
    const save = saves.find(({ key }) => key.namespace === binding.namespace && key.storeName === binding.storeName);
    if (!save || (save.entry && save.entry.schemaVersion !== 1)) {
        throw new TypeError('Game store unavailable');
    }
    return save;
}

interface GameAccessRequest {
    readonly group: Group;
    readonly expectedRevision: number;
    readonly requester: GameRequester;
}

async function readGameAccess(
    dependencies: GameReadDependencies,
    { group, expectedRevision, requester }: GameAccessRequest
) {
    const { groups, now } = dependencies;
    if (group.eventRoom) {
        if (requester === 'publication' || !group.eventRoom.destination) {
            return null;
        }
        return groups.readCourtDestinationAccess(group, now(), requester);
    }
    if (!group.temporaryPlayerRoom) {
        return null;
    }
    const deadline = await groups.readTemporaryGroupDeadline({
        group,
        now: now(),
        expectedRevision,
        event: undefined
    });
    return deadline === null ? null : { deadline, observations: [] };
}

interface ObservedPresence {
    readonly session: GroupPresenceSession | undefined;
    readonly observation: RuntimeStateObservation;
}

async function readPresence(
    dependencies: GameReadDependencies,
    roomRef: GroupRef,
    snapshot: GroupSnapshot
): Promise<ObservedPresence[]> {
    return Promise.all(snapshot.activeSessions.map(async (session) => {
        const ref = { ...roomRef, sessionId: session.sessionId };
        const entry = await dependencies.groups.readPresenceEntry(ref);
        return {
            session: entry.value?.value,
            observation: {
                namespace: SESSIONS_NAMESPACE,
                key: groupStatePresenceSessionStorageKey(ref),
                entry: entry.value?.entry ?? entry.expiredEntry ?? null
            }
        };
    }));
}

export function canView(guest: RoomGuestRequest, snapshot: GroupSnapshot, now: number): boolean {
    return (!guest.seatBinding || guest.seatBinding === 'court' && !!snapshot.group.eventRoom?.destination) &&
        resolveRoomGuestSeat(guest, snapshot, now) === 'room' &&
        snapshot.activeSessions.some((session) =>
            session.sessionId === guest.sessionId && session.principalId === guest.clientId
        ) &&
        readActiveGroupSessionRole(snapshot, guest.sessionId, now) !== undefined;
}
