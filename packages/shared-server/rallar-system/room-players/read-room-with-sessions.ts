import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';

import { availableGuestSnapshot } from '../../http/available-guest-snapshot.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { isExactlyAdmitted } from '../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { GroupStateAuthoritativeSnapshot } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';

/** A room that has not ended, with the sessions that its players' presence comes from. */
export interface RoomWithSessions {
    /** `activeSessions` of the snapshot are the values of `sessions`. */
    readonly group: GroupStateAuthoritativeSnapshot;
    readonly sessions: readonly RuntimeStateEntryValue<GroupPresenceSession>[];
}

export interface RoomWithSessionsReader {
    readonly groups: Pick<
        GroupStateRepository,
        | 'isTemporaryGroupAvailable'
        | 'listPresenceAdmissions'
        | 'listPresenceSessionEntries'
        | 'readSnapshotWithAuthorityGuard'
    >;
    readonly nowEpochMs: () => number;
}

/** Presence comes from the session rows: the room's presence summary follows them only after a while. */
export async function readRoomWithSessions(
    { groups, nowEpochMs }: RoomWithSessionsReader,
    roomRef: GroupRef
): Promise<RoomWithSessions | null> {
    const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
    const snapshot = await availableGuestSnapshot(
        group?.snapshot,
        nowEpochMs(),
        (candidate, now) => groups.isTemporaryGroupAvailable(candidate, now)
    );
    if (!group || !snapshot) {
        return null;
    }
    const [stored, admissions] = await Promise.all([
        groups.listPresenceSessionEntries(roomRef),
        groups.listPresenceAdmissions(roomRef)
    ]);
    const sessions = stored.filter(({ value }) =>
        isExactlyAdmitted(admissions.find((admission) => admission.principalId === value.principalId), value)
    );
    return {
        group: { ...group, snapshot: { ...snapshot, activeSessions: sessions.map(({ value }) => value) } },
        sessions
    };
}
