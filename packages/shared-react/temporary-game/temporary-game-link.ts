import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

export interface TemporaryGameLink {
    readonly roomRef: GroupRef;
    readonly kind: 'join' | 'watch';
    readonly secret: string;
}

export function toTemporaryGameLink(
    page: string,
    roomRef: GroupRef,
    invitation: Pick<TemporaryGameLink, 'kind' | 'secret'>
): string {
    const url = new URL(page);
    url.search = '';
    const { applicationId, workspaceId, groupId } = roomRef;
    url.hash = new URLSearchParams({ applicationId, workspaceId, groupId, [invitation.kind]: invitation.secret })
        .toString();
    return url.href;
}

export function readTemporaryGameLink(link: string, page: string, scope: GroupScope): TemporaryGameLink | undefined {
    if (!URL.canParse(link)) {
        return;
    }
    const url = new URL(link);
    const current = new URL(page);
    const fields = new URLSearchParams(url.hash.slice(1));
    const groupId = fields.get('groupId');
    const kind = fields.has('watch') ? 'watch' : 'join';
    const secret = fields.get(kind);
    if (
        url.origin !== current.origin || url.pathname !== current.pathname || fields.size !== 4 ||
        fields.get('applicationId') !== scope.applicationId || fields.get('workspaceId') !== scope.workspaceId ||
        !groupId || !validateRallarRouteId(groupId).ok || !isGuestInvitationVerifier(secret)
    ) {
        return;
    }
    return { roomRef: { ...scope, groupId }, kind, secret };
}

/** A reload can reconnect. History traversal must not log a different guest back in. */
export function readTemporaryGameReturn(
    page: Pick<Location, 'search' | 'hash'>,
    scope: GroupScope,
    fromHistory: boolean
): GroupRef | undefined {
    const groupId = new URLSearchParams(page.search).get('game');
    return !fromHistory && !page.hash && groupId && validateRallarRouteId(groupId).ok
        ? { ...scope, groupId }
        : undefined;
}

export function hasPublicGameLink(search: string): boolean {
    const query = new URLSearchParams(search);
    return query.has('watch') || query.has('exhibition');
}
