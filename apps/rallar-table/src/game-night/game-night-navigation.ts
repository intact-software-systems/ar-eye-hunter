import { readCourtAlertLaunch } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import { decodeGuestEventMatch, type GuestEventMatch } from '@shared/api/room-guests/temporary-room.ts';

import { turnAlertFragment } from '../kept-table/turn-alerts/turn-alert-click.ts';
import { scope } from '../table-participants.ts';
import { isMatchedGame, type matchedNight } from './table-layout.ts';

export type RoomVisitKind = 'game-night' | 'party' | 'friend-table';

export type GameNightScreen =
    | { readonly mode: 'gathering'; readonly action: 'host' | 'find' | 'resume' | 'link'; readonly value: string; }
    | { readonly mode: 'pair'; readonly link: string; }
    | { readonly mode: 'night'; readonly link: string; };

export function readPartyId(value: ApiJsonValue | undefined): string | undefined {
    return typeof value === 'string' && validateRallarRouteId(value).ok ? value : undefined;
}

export interface FriendVisit {
    readonly groupId: string;
    /** The account of the seat; absent for a private seat, whose credential this browser keeps by room. */
    readonly principalId?: string;
    readonly series: string;
    readonly privateSeat?: 'waiting' | 'playing';
}

interface MatchedHost {
    readonly match: GuestEventMatch;
    readonly activity: typeof matchedNight.games[number];
}

interface Destination {
    readonly friendTable?: FriendVisit;
    readonly gameNight?: string;
    readonly sourceParty?: string;
    readonly match?: GuestEventMatch;
    readonly activity?: string;
    readonly pausedGameNight?: string;
    readonly pausedParty?: string;
    readonly pausedFriendTable?: string;
    readonly alert?: CourtAlertMessage;
    readonly library?: boolean;
}

// A same-document fragment navigation starts with an empty history state.
// Keep the tab's latest room ID through that transition, never the invitation.
class GameNightNavigation {
    private readonly browser: Window;
    private current: Destination;
    private readonly tabOnly: Record<RoomVisitKind, string | undefined>;

    constructor(browser: Window) {
        this.browser = browser;
        this.current = browser.history.state ?? {};
        this.takeCourtReturn();
        this.tabOnly = {
            'game-night': this.current.pausedGameNight,
            party: readPartyId(this.current.pausedParty),
            'friend-table': readPartyId(this.current.pausedFriendTable)
        };
    }

    get active() {
        return this.current.gameNight;
    }

    get match() {
        if (this.current.match !== undefined) {
            return decodeGuestEventMatch(this.current.match, scope);
        }
    }

    get matchedGame() {
        return isMatchedGame(this.current.activity) ? this.current.activity : undefined;
    }

    get sourceParty() {
        return this.match?.source.groupId ?? readPartyId(this.current.sourceParty);
    }

    get friendTable() {
        const visit = this.current.friendTable;
        if (
            visit && typeof visit.groupId === 'string' && validateRallarRouteId(visit.groupId).ok &&
            (visit.privateSeat || typeof visit.principalId === 'string') && typeof visit.series === 'string'
        ) {
            return visit;
        }
    }

    rememberFriendTable(visit: FriendVisit | undefined) {
        const previous = this.current.friendTable;
        if (
            previous?.groupId === visit?.groupId && previous?.principalId === visit?.principalId &&
            previous?.series === visit?.series && previous?.privateSeat === visit?.privateSeat
        ) {
            return;
        }
        const destination = { ...this.current, friendTable: visit };
        try {
            this.replace(destination);
        }
        catch {
            // History is optional. A failed write must not interrupt live turns or prevent leaving.
            this.current = destination;
        }
    }

    shortcut(
        query: URLSearchParams,
        nearbyEnabled: boolean,
        partiesEnabled: boolean
    ): GameNightScreen | { readonly mode: 'friend'; readonly link: string; } | undefined {
        if (this.active || this.current.match) {
            return { mode: 'night', link: '' };
        }
        if (nearbyEnabled && query.has('find')) {
            return { mode: 'gathering', action: 'find', value: '' };
        }
        const groupId = query.get('party');
        if (partiesEnabled && groupId) {
            return { mode: 'gathering', action: 'resume', value: groupId };
        }
        if (this.friendTable) {
            return { mode: 'friend', link: '' };
        }
    }

    findNearby() {
        this.replace({}, '?find');
    }

    openParty(groupId: string) {
        this.replace({}, '?party=' + encodeURIComponent(groupId));
    }

    hostFromParty(source: string | MatchedHost) {
        this.replace(typeof source === 'string' ? { sourceParty: source } : source);
    }

    getPausedVisit(kind: RoomVisitKind) {
        return this.tabOnly[kind];
    }

    get alert() {
        return this.current.alert;
    }

    get library() {
        return this.current.library;
    }

    /** A returned ID selects an existing visit. Its credential always comes from this origin. */
    takeCourtReturn() {
        const fragment = new URLSearchParams(this.browser.location.hash?.slice(1));
        const groupId = readPartyId(fragment.get('returnCourt'));
        if (!groupId || fragment.size !== 1) {
            return false;
        }
        this.replace({ gameNight: groupId });
        return true;
    }

    /** A tapped turn notification names a room. The seat in it always comes from this origin. */
    takeTurnAlert(): string | undefined {
        const fragment = new URLSearchParams(this.browser.location.hash?.slice(1));
        if (!fragment.has(turnAlertFragment)) {
            return undefined;
        }
        this.replace(this.current);
        return readPartyId(fragment.get(turnAlertFragment) ?? undefined);
    }

    /** Opens the table on a fresh page, which starts with the login or the seat that belongs to it. */
    reopenAtTable(visit: FriendVisit) {
        try {
            this.replace({ friendTable: visit });
        }
        finally {
            this.browser.location.reload();
        }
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
        const { hash } = this.browser.location;
        if (!hash.startsWith('#rallar-') && !new URLSearchParams(hash.slice(1)).has('applicationId')) {
            return;
        }
        const link = this.browser.location.href;
        this.replace(this.current);
        return link;
    }

    activate(groupId: string) {
        if (groupId !== this.active) {
            this.replace({ gameNight: groupId });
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

    keepInTab(kind: RoomVisitKind, groupId: string) {
        this.tabOnly[kind] = groupId;
    }

    forget(kind: RoomVisitKind, groupId: string) {
        if (this.tabOnly[kind] === groupId) {
            this.tabOnly[kind] = undefined;
        }
        if (kind === 'game-night' && this.active === groupId) {
            this.replace({});
        }
    }

    returnToLibrary(keepPlace: boolean) {
        if (!keepPlace && this.active === this.tabOnly['game-night']) {
            this.tabOnly['game-night'] = undefined;
        }
        try {
            this.replace({
                library: true,
                pausedGameNight: this.tabOnly['game-night'],
                pausedParty: this.tabOnly.party,
                pausedFriendTable: this.tabOnly['friend-table']
            });
        }
        finally {
            // A fresh page restores the stored friend login without ending either account.
            this.browser.location.reload();
        }
    }

    private replace(destination: Destination, search = '') {
        this.browser.history.replaceState(destination, '', this.browser.location.pathname + search);
        this.current = destination;
    }
}

export const gameNightNavigation = new GameNightNavigation(window);
