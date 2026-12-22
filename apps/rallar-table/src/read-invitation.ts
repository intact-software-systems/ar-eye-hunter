import { readRoomEntryDestination } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { catalogue } from './catalogue.ts';

export const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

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
