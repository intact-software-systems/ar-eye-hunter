import type { GroupMember, GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';

/** The big screen takes its seat under this name, and by nothing else can the host's page tell it from a guest. */
export const SCREEN_NAME = 'Big screen';

interface SenderRoom {
    readonly group: Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
    readonly members: readonly Pick<GroupMember, 'principalId' | 'status' | 'guestLease'>[];
    readonly activeSessions: readonly Pick<GroupPresenceSession, 'sessionId' | 'principalId' | 'status'>[];
}

/** Who sent a message, by the session that the server has proven and never by anything the message says. */
export function resolveGuestSender(
    room: SenderRoom | undefined,
    senderId: string
): { readonly principalId: string; readonly name: string; } | undefined {
    const session = room?.activeSessions.find(({ sessionId, status }) => sessionId === senderId && status === 'active');
    const member = room?.members.find(({ principalId, status }) =>
        principalId === session?.principalId && status === 'active'
    );
    return member && member.principalId !== room?.group.ownerPrincipalId
        ? { principalId: member.principalId, name: toGuestName(member) }
        : undefined;
}

export function toGuestName({ guestLease }: Pick<GroupMember, 'guestLease'>): string {
    return guestLease?.displayName ?? 'Guest';
}
