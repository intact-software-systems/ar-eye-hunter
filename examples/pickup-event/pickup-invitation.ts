import { rallar } from '@shared-web/browser/rallar.ts';
import { readCourtAlertLaunch } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestInvitationVerifier, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

export interface PickupInvitation {
    readonly lobby: GroupRef;
    readonly invitationSecret: string | null;
}

export interface PickupPage {
    readonly scope: StateScope;
    readonly nearby: boolean;
    readonly gatherings: 'off' | 'visit' | 'host';
    readonly destination: ({ readonly kind: 'event' | 'gathering'; } & PickupInvitation) | null;
}

export function pickupInvitationLink(
    lobby: GroupRef,
    invitationSecret: string | null,
    kind: 'event' | 'gathering' = 'event'
): URL {
    const link = new URL(location.pathname, location.origin);
    link.searchParams.set(kind, lobby.groupId);
    if (invitationSecret) {
        link.hash = new URLSearchParams({ invite: invitationSecret }).toString();
    }
    return link;
}

function readDestination(scope: StateScope, gatherings: PickupPage['gatherings']): PickupPage['destination'] {
    const url = new URL(location.href);
    const alert = readCourtAlertLaunch(url);
    const gathering = url.searchParams.get('gathering');
    const event = url.searchParams.get('event') ??
        (alert?.lobby.applicationId === scope.applicationId && alert.lobby.workspaceId === scope.workspaceId
            ? alert.lobby.groupId
            : null);
    if (gathering && (gatherings === 'off' || event)) {
        throw new Error('This gathering link is unavailable.');
    }
    const groupId = event ?? gathering;
    if (!groupId) {
        return null;
    }
    const invitationSecret = new URLSearchParams(url.hash.slice(1)).get('invite');
    if (invitationSecret !== null && !isGuestInvitationVerifier(invitationSecret)) {
        throw new TypeError('Invalid pickup invitation.');
    }
    return {
        kind: gathering ? 'gathering' : 'event',
        lobby: decodeExactGroupRef({ ...scope, groupId }, 'Invited room'),
        invitationSecret
    };
}

export async function openPickupInvitation(signal: AbortSignal): Promise<PickupPage> {
    const response = await fetch('./event.json', { cache: 'no-store', signal });
    if (!response.ok) {
        throw new Error('This event invitation is unavailable.');
    }
    const settings = requireRecord(await response.json(), 'Pickup settings');
    if (settings.apiBaseUrl !== undefined && typeof settings.apiBaseUrl !== 'string') {
        throw new TypeError('Invalid pickup API address.');
    }
    rallar.configure({ apiBaseUrl: settings.apiBaseUrl ?? location.origin });
    if ('scope' in settings) {
        const scope = decodeStateScope(settings.scope);
        rallar.setDefaults(scope);
        const nearby = settings.nearby === true;
        const gatherings = settings.temporaryRooms === true ? 'host' : nearby ? 'visit' : 'off';
        return {
            scope,
            gatherings,
            nearby,
            destination: readDestination(scope, gatherings)
        };
    }
    if (!isGuestInvitationVerifier(settings.invitationSecret)) {
        throw new TypeError('Invalid event invitation.');
    }
    const lobby = decodeExactGroupRef(settings.lobby, 'Invited event');
    const scope = { applicationId: lobby.applicationId, workspaceId: lobby.workspaceId };
    rallar.setDefaults(scope);
    return {
        scope,
        nearby: false,
        gatherings: 'off',
        destination: { kind: 'event', lobby, invitationSecret: settings.invitationSecret }
    };
}

interface PickupJoin extends PickupInvitation {
    readonly transfer: GuestEventTransfer;
    readonly signal: AbortSignal;
}

export async function joinPickupLobby(
    { lobby, transfer, invitationSecret, signal }: PickupJoin
): Promise<RoomGuestAccess> {
    const access = invitationSecret ? await transfer.join(invitationSecret, signal) : await transfer.savedAccess();
    if (!access) {
        throw new Error('Open the participant invitation in this browser first.');
    }
    await rallar.auth.activateGuest({ room: lobby, access, username: 'Pickup player' });
    await rallar.connect({ signal });
    await rallar.rooms.join(lobby, { presenceOnly: true, signal, preserveCurrentMembership: true });
    return access;
}
