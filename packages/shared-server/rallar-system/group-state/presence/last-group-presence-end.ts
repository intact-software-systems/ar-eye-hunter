import type { GroupPresenceSummaryStoredRead } from '../persistence/group-state-repository-reads.ts';
import { isExactlyAdmitted } from '../mutation/aggregate/group-aggregate-mutation-policy.ts';

/** Use a recorded disconnect or its admission fence, bounded by the original lease.
 * Presence rows outlive the maximum paused window, so a purged row can no longer hold the room. */
export function lastGroupPresenceEnd(authority: GroupPresenceSummaryStoredRead, since: number, upperBound: number): number {
    const admissions = new Map(authority.admissions.map(({ value }) => [value.principalId, value]));
    const members = new Map(authority.members.map(({ value }) => [value.principalId, value]));
    return authority.presenceSessions.reduce((last, { value: session }) => {
        const admission = admissions.get(session.principalId);
        const member = members.get(session.principalId);
        const membershipEnd = member?.removed?.atEpochMs ?? member?.left?.atEpochMs ?? member?.banned?.atEpochMs;
        const revokedAt = isExactlyAdmitted(admission, session) ? null : admission?.updatedAtEpochMs;
        const departedAt = Math.min(session.disconnectedAtEpochMs ?? upperBound, revokedAt ?? upperBound, membershipEnd ?? upperBound,
            member?.guestLease?.expiresAtEpochMs ?? upperBound);
        return Math.max(last, Math.min(session.expiresAtEpochMs, departedAt, upperBound));
    }, since);
}
