import type { PartyOffers, PartyOfferSettingsResponse } from '@shared/api/parties/party-offer.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { subscribeViewInvalidations } from '../api/subscribe-view-invalidations.ts';
import type { SubscribeViewRecovery } from '../api/subscribe-view-recovery.ts';
import { BrowserActivity } from '../browser-activity.ts';
import type { RallarWsFacade } from '../rallar-realtime-facade.ts';
import type { RallarRoomEntry } from '../rooms/entry/rallar-room-entry.ts';
import { readPartyOffers, readPartyOfferSettings } from './party-http-api.ts';

interface PartyOfferBrowser extends SubscribeViewRecovery.Browser, Pick<RallarRoomEntry.Browser, 'auth'> {
    readonly ws: Pick<RallarWsFacade, 'status' | 'onLifecycle'>;
}

export function createPartyOffers(browser: PartyOfferBrowser, scope: StateScope) {
    return new AuthenticatedResource<PartyOffers, never>(createDependencies(browser), {
        scope,
        changeResult: 'read',
        discardOnRefresh: true,
        subscribeRefresh: (changed) =>
            subscribeViewInvalidations({ browser, scope, resource: ['party-offers', 'friends'], changed })
    }, { read: readPartyOffers });
}

export function createPartyOfferSettings(browser: PartyOfferBrowser, scope: StateScope) {
    return new AuthenticatedResource<PartyOfferSettingsResponse, never>(createDependencies(browser), {
        scope,
        changeResult: 'read',
        discardOnRefresh: true,
        subscribeRefresh: (changed) =>
            subscribeViewInvalidations({ browser, scope, resource: ['party', 'party-offers', 'matchmaking'], changed })
    }, { read: readPartyOfferSettings });
}

function createDependencies(browser: PartyOfferBrowser): AuthenticatedResource.Dependencies {
    const activity = new BrowserActivity();
    return {
        auth: {
            session: () => {
                const session = browser.session();
                return session?.guestRoom ? undefined : session;
            },
            onChange: (listener, options) => browser.auth.onChange(listener, options)
        },
        activity: {
            isActive: () => activity.isActive() && browser.ws.status().isOpen,
            onChange(listener) {
                const stopActivity = activity.onChange(listener);
                const stopSocket = browser.ws.onLifecycle((event) => {
                    if (event.kind === 'close' || event.kind === 'disconnected') {
                        listener();
                    }
                }, { emitCurrent: false });
                return () => {
                    stopSocket();
                    stopActivity();
                };
            }
        },
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    };
}
