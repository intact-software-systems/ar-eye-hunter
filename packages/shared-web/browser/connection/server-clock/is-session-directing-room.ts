import type { AuthSession } from '@shared/api/api-config.ts';
import { isRallarGroupDirectorForSession, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

/** Whether the session is the appointed director of one of these rooms, as the page last heard of them. */
export function isSessionDirectingRoom(
    snapshots: readonly Pick<GroupSnapshot, 'group'>[],
    session: Pick<AuthSession, 'clientId' | 'sessionId'>
): boolean {
    return snapshots.some((snapshot) =>
        isRallarGroupDirectorForSession(readRallarGroupDirectorFromSnapshot(snapshot), session)
    );
}
