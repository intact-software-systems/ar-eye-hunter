import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { resolveSender } from '../show/resolve-sender.ts';

/** The big screen takes its seat under this name, and by nothing else can the host's page tell it from a guest. */
export const SCREEN_NAME = 'Big screen';

/** The guest who sent a message for this room; undefined for the host and for everybody outside. */
export function resolveGuestSender(
    message: Pick<RallarMessage, 'senderId' | 'raw'>,
    room: GroupSnapshot
): { readonly principalId: string; readonly name: string; } | undefined {
    const sender = resolveSender(message, room);
    const member = room.members.find(({ principalId, status }) => principalId === sender && status === 'active');
    return member && member.principalId !== room.group.ownerPrincipalId
        ? { principalId: member.principalId, name: toGuestName(member) }
        : undefined;
}

export function toGuestName({ guestLease }: Pick<GroupMember, 'guestLease'>): string {
    return guestLease?.displayName ?? 'Guest';
}
