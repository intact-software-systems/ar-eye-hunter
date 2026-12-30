import { readTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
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

export function readPrivateTableLink(link: string, base = invitationBase()) {
    const url = URL.parse(link);
    if (!url || url.username || url.password || url.search) {
        return;
    }
    const invitation = readTemporaryGameLink(link, base.href, scope);
    return invitation?.kind === 'join' ? invitation : undefined;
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

export function toGameNightLink(invitation: GameNightInvitation, base = invitationBase()) {
    return guestLink('event', invitation, base);
}

export function toPartyLink(invitation: GameNightInvitation, base = invitationBase()) {
    return guestLink('party', invitation, base);
}

export function toTransferLink(lobby: GroupRef, base = invitationBase()) {
    return guestLink('event-transfer', { lobby, invitationSecret: null }, base);
}

export function toPairingLink(secret: string, base = invitationBase()) {
    const url = new URL(base);
    url.hash = 'rallar-pair?' + new URLSearchParams({ ...scope, pair: secret });
    return url.href;
}

export function readPairingSecret(link: string, base = invitationBase()) {
    const fragment = URL.parse(link)?.hash;
    if (!fragment?.startsWith('#rallar-pair?')) {
        return;
    }
    const secret = new URLSearchParams(fragment.slice('#rallar-pair?'.length)).get('pair');
    return isGuestInvitationVerifier(secret) && toPairingLink(secret, base) === link ? secret : undefined;
}

interface TransferDestination {
    readonly lobby: GroupRef;
    readonly invitationSecret: null;
}

function guestLink(
    kind: 'party' | 'event' | 'event-transfer',
    { lobby, invitationSecret }: GameNightInvitation | TransferDestination,
    base: URL
) {
    const url = new URL(base);
    const { applicationId, workspaceId, groupId } = lobby;
    const fields = new URLSearchParams({ applicationId, workspaceId, groupId });
    if (invitationSecret !== null) {
        fields.set('invite', invitationSecret);
    }
    url.hash = 'rallar-' + kind + '?' + fields;
    return url.href;
}

export function readGameNightInvitation(link: string, base = invitationBase()): GameNightInvitation | undefined {
    return readGuestInvitation('event', link, base);
}

export function readPartyInvitation(link: string, base = invitationBase()): GameNightInvitation | undefined {
    return readGuestInvitation('party', link, base);
}

export function readGameNightLink(
    link: string,
    base = invitationBase()
): GameNightInvitation | TransferDestination | undefined {
    const transfer = readLobbyFields('event-transfer', link);
    if (!transfer) {
        return readGameNightInvitation(link, base);
    }
    const { lobby } = transfer;
    return toTransferLink(lobby, base) === link ? { lobby, invitationSecret: null } : undefined;
}

function readGuestInvitation(kind: 'event' | 'party', link: string, base: URL) {
    const fields = readLobbyFields(kind, link);
    if (!fields || !isGuestInvitationVerifier(fields.invitationSecret)) {
        return;
    }
    const invitation = { lobby: fields.lobby, invitationSecret: fields.invitationSecret };
    return guestLink(kind, invitation, base) === link ? invitation : undefined;
}

interface LobbyFields {
    readonly lobby: GroupRef;
    readonly invitationSecret: string | null;
}

function readLobbyFields(kind: 'event' | 'party' | 'event-transfer', link: string): LobbyFields | undefined {
    const marker = '#rallar-' + kind + '?';
    const fragment = URL.parse(link)?.hash;
    if (!fragment?.startsWith(marker)) {
        return;
    }
    const fields = new URLSearchParams(fragment.slice(marker.length));
    const groupId = fields.get('groupId');
    if (!groupId || !validateRallarRouteId(groupId).ok) {
        return;
    }
    return { lobby: { ...scope, groupId }, invitationSecret: fields.get('invite') };
}
