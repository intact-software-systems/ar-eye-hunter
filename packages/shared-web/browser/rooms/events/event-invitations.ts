import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import {
    decodeEventSource,
    type EventInvitationRequest,
    type EventInvitationView
} from '@shared/api/room-events/event-invitation.ts';

import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import type { BrowserRallarRooms } from '../browser-rallar-rooms.ts';
import { createRoomGuestSecret } from '../entry/redeem-guest-invitation.ts';
import { EventInvitationApi } from './event-invitation-api.ts';
import { PartyEventResource } from './party-event-resource.ts';

export namespace EventInvitations {
    export interface Browser extends SubscribeViewRecovery.RoomBrowser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
        readonly rooms: SubscribeViewRecovery.RoomBrowser['rooms'] & Partial<Pick<BrowserRallarRooms, 'onChange'>>;
    }
    export type Action =
        | Exclude<EventInvitationRequest, { action: 'open' | 'claim'; }>
        | Omit<Extract<EventInvitationRequest, { action: 'open'; }>, 'organizerToken'>
        | Omit<Extract<EventInvitationRequest, { action: 'claim'; }>, 'guestSecret'>;
}

/** A party's private invitation follows the source even while the sender is hosting the destination. */
export class EventInvitations extends PartyEventResource<EventInvitationView | null, EventInvitations.Action> {
    private readonly invitations: EventInvitationApi;

    constructor(browser: EventInvitations.Browser, sourceRef: GroupRef | PartyRef) {
        const source = decodeEventSource(sourceRef);
        const invitations = new EventInvitationApi(source);
        super(browser, source, invitations);
        this.invitations = invitations;
    }

    /** Share only as a private link fragment. A retry or reload can recover the current pairing. */
    get pairingSecret(): string | null {
        const view = this.getState().view;
        return view ? this.invitations.pairings.get(view) ?? null : null;
    }

    async open(lobby: GroupRef): Promise<string | null> {
        const pairingSecret = createRoomGuestSecret();
        await this.act({ action: 'open', lobby, pairingSecret });
        return this.pairingSecret === pairingSecret ? pairingSecret : null;
    }
}
