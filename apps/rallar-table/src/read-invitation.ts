import { readRoomEntryDestination } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { catalogue } from './catalogue.ts';
import { scope } from './table-participants.ts';

interface Destination {
    readonly game: typeof catalogue[number];
    readonly roomRef: GroupRef;
}

export function invitationBase() {
    return new URL(import.meta.env.BASE_URL, location.origin);
}

export function readInvitation(link: string, base = invitationBase()): Destination | undefined {
    const url = URL.parse(link);
    if (
        !url || url.username || url.password || url.origin !== base.origin || url.pathname !== base.pathname ||
        url.searchParams.size !== 1
    ) {
        return;
    }
    const game = catalogue.find((entry) => entry.id === url.searchParams.get('game'));
    const destination = readRoomEntryDestination(link, scope).right;
    if (
        !game || !destination || destination.intent !== 'join' || destination.participation !== 'player' ||
        destination.joinCode !== null || destination.preserveCurrentMembership
    ) {
        return;
    }
    return { game, roomRef: destination.roomRef };
}

export interface GameNightInvitation {
    readonly lobby: GroupRef;
    readonly invitationSecret: string;
}

export function toGameNightLink({ lobby, invitationSecret }: GameNightInvitation, base = invitationBase()) {
    const url = new URL(base);
    url.hash = 'rallar-event?' + new URLSearchParams({
        applicationId: lobby.applicationId,
        workspaceId: lobby.workspaceId,
        groupId: lobby.groupId,
        invite: invitationSecret
    });
    return url.href;
}

export function readGameNightInvitation(link: string, base = invitationBase()): GameNightInvitation | undefined {
    const url = URL.parse(link);
    const marker = '#rallar-event?';
    if (!url?.hash.startsWith(marker)) {
        return;
    }
    const fields = new URLSearchParams(url.hash.slice(marker.length));
    const groupId = fields.get('groupId');
    const invitationSecret = fields.get('invite');
    if (!groupId || !validateRallarRouteId(groupId).ok || !isGuestInvitationVerifier(invitationSecret)) {
        return;
    }

    const invitation = { lobby: { ...scope, groupId }, invitationSecret };
    return toGameNightLink(invitation, base) === link ? invitation : undefined;
}
