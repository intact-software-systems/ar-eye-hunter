import type { GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { Group, GroupMember } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

interface ActiveSessionHostInput {
    readonly group: Group;
    readonly schedule: GroupSessionSchedule;
    readonly member: GroupMember | null | undefined;
    readonly now: number;
}

/** Both host observation and start require the current appointment and a live membership. */
export function activeSessionHost({ group, schedule, member, now }: ActiveSessionHostInput): string | null {
    const hostId = schedule.seriesHostId ?? group.ownerPrincipalId;
    if (member?.principalId !== hostId || member.status !== 'active') {
        return null;
    }
    if (member.guestLease && roomGuestAccessMode(group, member, now) !== 'room') {
        return null;
    }
    return hostId;
}
