import { readCourtAlertLaunch } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { scope } from '../table-participants.ts';

interface Destination {
    readonly gameNight?: string;
    readonly sourceParty?: string;
    readonly pausedGameNight?: string;
    readonly alert?: CourtAlertMessage;
    readonly library?: boolean;
}

// A same-document fragment navigation starts with an empty history state.
// Keep the tab's latest room ID through that transition, never the invitation.
class GameNightNavigation {
    private readonly browser: Window;
    private current: Destination;
    private tabOnly?: string;

    constructor(browser: Window) {
        this.browser = browser;
        this.current = browser.history.state ?? {};
    }

    get active() {
        return this.current.gameNight;
    }

    get sourceParty() {
        return this.current.sourceParty;
    }

    findNearby() {
        this.replace({}, '?find');
    }

    openParty(groupId: string) {
        this.replace({}, '?party=' + encodeURIComponent(groupId));
    }

    hostFromParty(sourceParty: string) {
        this.replace({ sourceParty });
    }

    get paused() {
        return this.current.pausedGameNight;
    }

    get alert() {
        return this.current.alert;
    }

    get library() {
        return this.current.library;
    }

    takeAlert() {
        const url = new URL(this.browser.location.href);
        if (!new URLSearchParams(url.hash.slice(1)).has('courtAlert')) {
            return;
        }
        this.replace(this.current);
        try {
            const message = readCourtAlertLaunch(url);
            if (!message) {
                return;
            }
            const { groupId } = message.lobby;
            if (validateRallarRouteId(groupId).ok && isSameGroupRef(message.lobby, { ...scope, groupId })) {
                return message;
            }
        }
        catch {
            // A malformed notification must not open a room or replace an active game.
        }
    }

    takeInvitation() {
        if (!this.browser.location.hash.startsWith('#rallar-')) {
            return;
        }
        const link = this.browser.location.href;
        this.replace(this.current);
        return link;
    }

    activate(groupId: string) {
        if (groupId !== this.active) {
            this.replace({ gameNight: groupId, ...(this.sourceParty && { sourceParty: this.sourceParty }) });
        }
    }

    openAlert(alert: CourtAlertMessage) {
        this.replace({ gameNight: alert.lobby.groupId, alert });
    }

    dismissAlert(alert: CourtAlertMessage) {
        if (this.alert?.tag === alert.tag && this.active === alert.lobby.groupId) {
            this.replace({ gameNight: this.active });
        }
    }

    keepInTab(groupId: string) {
        this.tabOnly = groupId;
    }

    forget(groupId: string) {
        if (this.tabOnly === groupId) {
            this.tabOnly = undefined;
        }
        if (this.active === groupId || this.paused === groupId) {
            this.replace({});
        }
    }

    returnToLibrary(keepPlace: boolean) {
        const pausedGameNight = this.active ? (keepPlace ? this.tabOnly : undefined) : this.paused;
        this.replace({ library: true, pausedGameNight });
        // A fresh page restores the stored friend login without ending either account.
        this.browser.location.reload();
    }

    private replace(destination: Destination, search = '') {
        this.browser.history.replaceState(destination, '', this.browser.location.pathname + search);
        this.current = destination;
    }
}

export const gameNightNavigation = new GameNightNavigation(window);
