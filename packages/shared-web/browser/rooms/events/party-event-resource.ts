import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { subscribeViewDeadline } from '../../api/subscribe-view-deadline.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { EventInvitations } from './event-invitations.ts';

/** Searches and invitations follow the party through room changes and share a server-relative expiry clock. */
export abstract class PartyEventResource<View extends EventMatchSnapshot | EventInvitationView | null, Request>
    extends AuthenticatedResource<View, Request> {
    protected readonly createId: () => string;

    constructor(
        browser: EventInvitations.Browser,
        source: GroupRef | PartyRef,
        api: AuthenticatedResource.Api<View, Request>
    ) {
        const timers = createDefaultElapsedTimers();
        const createId = crypto.randomUUID.bind(crypto);
        super({
            auth: {
                session: () => browser.session(),
                onChange: (listener, options) => browser.auth.onChange(listener, options)
            },
            activity: new BrowserActivity(),
            timers,
            createId
        }, {
            scope: source,
            changeResult: 'read',
            subscribeRefresh: (refresh) => {
                const subscriptions = new SubscriptionScope();
                subscriptions.add(this.subscribeNotices(browser, source, refresh));
                if ('groupId' in source && browser.rooms.onChange) {
                    // A guest joining by link changes the roster without a room-access notice to the manager.
                    let version: number | undefined;
                    let starting = true;
                    subscriptions.add(browser.rooms.onChange(({ currentRoom }) => {
                        const group = currentRoom?.group;
                        if (group && isSameGroupRef(group, source) && group.rosterVersion !== version) {
                            version = group.rosterVersion;
                            // The initial read already covers the synchronous current-room delivery.
                            if (!starting) {
                                void refresh();
                            }
                        }
                    }));
                    starting = false;
                }
                subscriptions.add(subscribeViewDeadline<NonNullable<View>>({
                    timers,
                    onChange: (listener) => this.onChange(listener),
                    remainingMs: (view) =>
                        view.expiresAtEpochMs === null ? null : view.expiresAtEpochMs - view.observedAtEpochMs,
                    refresh
                }));
                return () => subscriptions.unsubscribe();
            }
        }, api);
        this.createId = createId;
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
                const { view } = this.getState();
                const lobby = view && 'lobby' in view ? view.lobby : browser.session()?.guestRoom;
                if (
                    !notice || 'partyId' in source || ('groupId' in notice &&
                        (source.groupId === notice.groupId || lobby?.groupId === notice.groupId))
                ) {
                    void refresh();
                }
            }
        });
    }
}
