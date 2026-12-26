import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import {
    decodeEventSource,
    type EventInvitationRequest,
    type EventInvitationView
} from '@shared/api/room-events/event-invitation.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { subscribeViewDeadline } from '../../api/subscribe-view-deadline.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { createRoomGuestSecret } from '../entry/redeem-guest-invitation.ts';
import { EventInvitationApi } from './event-invitation-api.ts';

export namespace EventInvitations {
    export interface Browser extends SubscribeViewRecovery.RoomBrowser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    }
    export type Action =
        | Exclude<EventInvitationRequest, { action: 'open' | 'claim'; }>
        | Omit<Extract<EventInvitationRequest, { action: 'open'; }>, 'organizerToken'>
        | Omit<Extract<EventInvitationRequest, { action: 'claim'; }>, 'guestSecret'>;
}

/** A party's private invitation follows the source even while the sender is hosting the destination. */
export class EventInvitations extends AuthenticatedResource<EventInvitationView | null, EventInvitations.Action> {
    private readonly invitations: EventInvitationApi;

    constructor(browser: EventInvitations.Browser, sourceRef: GroupRef | PartyRef) {
        const source = decodeEventSource(sourceRef);
        const invitations = new EventInvitationApi(source);
        const timers = createDefaultElapsedTimers();
        super({
            auth: {
                session: () => browser.session(),
                onChange: (listener, options) => browser.auth.onChange(listener, options)
            },
            activity: new BrowserActivity(),
            timers,
            createId: () => crypto.randomUUID()
        }, {
            scope: source,
            changeResult: 'read',
            subscribeRefresh: (refresh) => {
                const subscriptions = new SubscriptionScope();
                subscriptions.add(this.subscribeNotices(browser, source, refresh));
                subscriptions.add(subscribeViewDeadline<EventInvitationView>({
                    timers,
                    onChange: (listener) => this.onChange(listener),
                    remainingMs: (view) => view.expiresAtEpochMs - view.observedAtEpochMs,
                    refresh
                }));
                return () => subscriptions.unsubscribe();
            }
        }, invitations);
        this.invitations = invitations;
    }

    private subscribeNotices(
        browser: EventInvitations.Browser,
        source: GroupRef | PartyRef,
        refresh: () => Promise<void>
    ) {
        return subscribeViewInvalidations({
            browser,
            rooms: browser.rooms,
            scope: source,
            resource: 'partyId' in source ? 'party' : 'room-access',
            changed: (notice) => {
                // The organizer can receive the first notice before the opening response.
                const lobby = this.getState().view?.lobby ?? browser.session()?.guestRoom;
                if (
                    !notice || 'partyId' in source || ('groupId' in notice &&
                        (source.groupId === notice.groupId || lobby?.groupId === notice.groupId))
                ) {
                    void refresh();
                }
            }
        });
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
