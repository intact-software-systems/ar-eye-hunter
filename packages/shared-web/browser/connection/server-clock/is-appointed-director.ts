import type { AuthSession } from '@shared/api/api-config.ts';
import { isRallarGroupDirectorForSession, readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { Group } from '@shared/api/group-types.ts';

/** Whether the session is the appointed director of one of these groups that has not ended, as the page last heard of them. */
export function isAppointedDirector(
    groups: readonly Pick<Group, 'status' | 'metadata'>[],
    session: Pick<AuthSession, 'clientId' | 'sessionId'>
): boolean {
    return groups.some(({ status, metadata }) =>
        status === 'active' && isRallarGroupDirectorForSession(readRallarGroupDirectorAppointment(metadata), session)
    );
}
