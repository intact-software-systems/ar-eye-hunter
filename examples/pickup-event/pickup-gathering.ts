import { readApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { toSessionEndNotice } from '@shared-web/browser/auth/to-session-end-message.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import {
    previewRoomGuestInvitation,
    TemporaryRoomCreation
} from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { bind } from './pickup-action.ts';
import { controls } from './pickup-event-view.ts';
import { joinPickupLobby, pickupInvitationLink, type PickupInvitation } from './pickup-invitation.ts';
import { pickupAdvertisement } from './pickup-nearby.ts';

function lastGathering(scope: StateScope): string {
    return 'pickup.gathering.' + JSON.stringify([readApiBaseUrl(), scope.applicationId, scope.workspaceId]);
}

export async function offerGatheringReturn(scope: StateScope): Promise<void> {
    const groupId = await browserCredentialStore.read(lastGathering(scope));
    if (groupId) {
        const back = document.querySelector<HTMLAnchorElement>('#return')!;
        back.href = pickupInvitationLink({ ...scope, groupId }, null, 'gathering').href;
        back.hidden = false;
    }
}

export function offerGatheringCreation(scope: StateScope, signal: AbortSignal): void {
    const host = document.querySelector<HTMLButtonElement>('#host-gathering')!;
    const creation = new TemporaryRoomCreation(scope);
    host.hidden = false;
    bind(host, async () => {
        const { room, access, invitationSecret } = await creation.start({}, signal);
        const key = guestRoomProofKey(room);
        await saveEventGuestAccess(key, access);
        await browserCredentialStore.write(key + '.pickup-invitation', invitationSecret);
        await browserCredentialStore.write(lastGathering(scope), room.groupId);
        await creation.clear();
        location.assign(pickupInvitationLink(room, null, 'gathering'));
    });
}

export async function openGathering(invitation: PickupInvitation, nearby: boolean, signal: AbortSignal): Promise<void> {
    const { lobby, invitationSecret } = invitation;
    const transfer = new GuestEventTransfer(lobby);
    const join = document.querySelector<HTMLButtonElement>('#join-gathering')!;
    const home = document.querySelector<HTMLAnchorElement>('#home')!;
    home.href = location.pathname;
    home.hidden = false;
    const enter = async () => {
        await joinPickupLobby({ ...invitation, transfer, signal });
        await browserCredentialStore.write(lastGathering(lobby), lobby.groupId);
        history.replaceState(null, '', pickupInvitationLink(lobby, null, 'gathering'));
        join.hidden = true;
        const secret = await browserCredentialStore.read(guestRoomProofKey(lobby) + '.pickup-invitation');
        const link = secret ? pickupInvitationLink(lobby, secret, 'gathering') : null;
        const advertise = nearby ? pickupAdvertisement(lobby, signal) : undefined;
        displayGathering(link, advertise, signal);
    };
    if (await transfer.savedAccess()) {
        await enter();
        return;
    }
    if (!invitationSecret) {
        throw new Error('Ask the gathering host for a private link.');
    }
    const preview = await previewRoomGuestInvitation(lobby, invitationSecret, signal);
    controls.status.textContent = preview.availableSeats === 0 ? 'Gathering full.' : 'Join this private gathering?';
    join.hidden = preview.availableSeats === 0;
    bind(join, enter);
}

function displayGathering(
    link: URL | null,
    advertise: ((authorized: boolean) => void) | undefined,
    signal: AbortSignal
): void {
    const share = document.querySelector<HTMLElement>('#share-gathering')!;
    if (link) {
        document.querySelector<HTMLInputElement>('#gathering-link')!.value = link.href;
    }
    const session = rallar.session();
    const unsubscribe = rallar.rooms.onChange(({ members }) => {
        const players = members.filter((member) => member.status === 'active');
        const owner = players.some((member) => member.isOwner && member.principalId === session?.clientId);
        share.hidden = !owner || !link;
        advertise?.(owner);
        controls.status.textContent = players.length === 1
            ? 'Gathering · 1 player'
            : 'Gathering · ' + players.length + ' players';
    });
    const end = rallar.auth.onChange((state) => {
        if (!state.session) {
            unsubscribe();
            share.hidden = true;
            advertise?.(false);
            const notice = toSessionEndNotice(session, state);
            const room = session?.guestRoom;
            if (notice && room) {
                void browserCredentialStore.removeIfEqual(lastGathering(room), room.groupId).catch(() => {
                    controls.error.textContent = 'Could not clear the saved gathering link.';
                });
            }
            controls.status.textContent = notice ?? 'Gathering unavailable.';
        }
    });
    signal.addEventListener('abort', () => {
        unsubscribe();
        end();
    }, { once: true });
}
