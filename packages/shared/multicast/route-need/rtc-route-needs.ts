import type { OverlayInfo, PeerId } from '../../api/api-config.ts';
import { isSameGroupRef, toScopedOverlayId, toWebRtcGroupKey } from '../../api/api-type-utils.ts';
import { isGroupSessionDraining, readGroupMemberSessionIds } from '../../api/group-client-views.ts';
import type { GroupSnapshot } from '../../api/group-types.ts';
import type { ReadableKeyedValues } from '../../cache/RepositoryInterfaces.ts';
import {
    isAcceptedRoomLayoutOverlay,
    isRoutedRoomLayoutOverlay
} from '../../repository/is-accepted-room-layout-overlay.ts';
import type { OverlayLayoutTransition } from '../../repository/overlay-layout-transition.ts';
import type { SetReplacedLayoutNeededInput } from '../../repository/overlays-repository.ts';
import type { Timers } from '../../resilience/timers.ts';
import type { WebRtcConnectionService } from '../../services/web-rtc-connection-service.ts';
import {
    computeReplacedLayoutForwardingMs,
    isReplacedLayoutAdmitted,
    resolveReplacingTransitionChain
} from '../room-authority/resolve-rtc-room-routing-edges.ts';
import { isRtcRouteNeed, RTC_ROUTE_NEED_TYPE, toRtcRouteNeed, type RtcRouteNeed } from './rtc-route-need.ts';

export namespace RtcRouteNeeds {
    export interface Input {
        readonly selfPeerId: PeerId;
        readonly readRooms: () => readonly GroupSnapshot[];
        readonly connections: Pick<
            WebRtcConnectionService,
            'onRtcPeerLifecycleDo' | 'readPeer' | 'removeRtcPeerLifecycleById'
        >;
        /** Keeps the connections of a replaced layout open for at least `keepForMs` more. */
        readonly prolongConnections: (peerIds: readonly PeerId[], keepForMs: number) => void;
        readonly acceptedOverlays: ReadableKeyedValues<string, OverlayInfo>;
        readonly layoutTransitions: ReadableKeyedValues<string, readonly OverlayLayoutTransition[]>;
        readonly setReplacedLayoutNeeded: (input: SetReplacedLayoutNeededInput) => void;
        readonly replacedLayoutOverlapMs: number;
        /** The clock the layout transitions are dated by. */
        readonly nowEpochMs: () => number;
        readonly timers: Pick<Timers, 'schedule'>;
    }
}

/** A layout of a room that this page routes over or takes copies over, and whom it reaches there. */
interface Route {
    readonly room: GroupSnapshot;
    readonly layoutVersion: number;
    readonly neighborPeerIds: readonly PeerId[];
    /** Absent for the layout in the accepted slot. */
    readonly transition: OverlayLayoutTransition | undefined;
}

interface HeardNeed {
    readonly neededForMs: number;
    readonly nowMs: number;
    /** Absent for this page's own need. */
    readonly fromPeerId: PeerId | undefined;
}

const CALLBACK_ID = 'rtc-route-needs';
/** Nearly every connection opens sooner, and then nobody is asked. */
const NEED_BEGINS_AFTER_MS = 4_000;
/** Asked again well inside it, so that one lost request ends nothing. */
const NEED_LASTS_MS = 5_000;
const CHECK_INTERVAL_MS = 2_000;
const MIN_CHECK_INTERVAL_MS = 100;
/** A need that prolongs a known one by less is an echo of it, and ends there. */
const NEWER_NEED_MS = 1_000;
/** Taken off at each page that passes a need on, so that one going round in a mesh over slow links ends too. */
const PASSED_ON_NEED_MS = 100;

/**
 * Has an earlier route of a room kept until a later one works at every page (D1439). A page cannot see whether another
 * page's connections are open, so the page that lacks one names the newest route that works there, and each page that
 * hears it keeps serving that one and passes the need on over it.
 */
export class RtcRouteNeeds {
    readonly #input: RtcRouteNeeds.Input;
    /** Per room, since when this page needs an earlier route. */
    readonly #neededHereSinceMs = new Map<string, number>();
    /** Per route, until when a need of it is known here. */
    readonly #neededUntilMs = new Map<string, number>();
    readonly #beginsAfterMs: number;
    readonly #checkIntervalMs: number;
    #cancelCheck: (() => void) | undefined;
    #isStarted = false;

    constructor(input: RtcRouteNeeds.Input) {
        this.#input = input;
        // A shorter overlap ends the forwarding sooner, and the first request has to come before that.
        const halfForwardingMs = Math.floor(computeReplacedLayoutForwardingMs(input.replacedLayoutOverlapMs) / 2);
        this.#beginsAfterMs = Math.min(NEED_BEGINS_AFTER_MS, halfForwardingMs);
        this.#checkIntervalMs = Math.min(CHECK_INTERVAL_MS, Math.max(halfForwardingMs, MIN_CHECK_INTERVAL_MS));
    }

    /** Without an overlap no route is kept past its replacement, so none is asked for. */
    start(): void {
        if (this.#input.replacedLayoutOverlapMs === 0) {
            return;
        }
        this.#isStarted = true;
        this.#input.connections.onRtcPeerLifecycleDo(CALLBACK_ID, {
            onCreated: (peer) => {
                peer.channel.onRtcMessageDo(CALLBACK_ID, {
                    onMessage: async (value) => isRtcRouteNeed(value) ? this.#acceptNeed(peer.peerId, value) : undefined
                }, RTC_ROUTE_NEED_TYPE);
            },
            onDeleted: (peer) => {
                peer.channel.removeOnRtcMessageCallbackById(CALLBACK_ID);
            }
        });
    }

    stop(): void {
        this.#isStarted = false;
        this.#stopCheck();
        this.#input.connections.removeRtcPeerLifecycleById(CALLBACK_ID);
    }

    /**
     * Compares each room's layouts with the open connections, and asks for an earlier route where the newest does not
     * work. It looks again by itself only while a neighbour of that route is connected.
     */
    observeRooms(): void {
        this.#stopCheck();
        if (!this.#isStarted) {
            return;
        }
        const nowMs = this.#input.nowEpochMs();
        const needed = this.#input.readRooms().flatMap((room) => this.#resolveNeededRoute(room, nowMs) ?? []);
        const neededKeys = new Set(needed.map(toRoomKey));
        deleteWhere(this.#neededHereSinceMs, (key) => !neededKeys.has(key));
        deleteWhere(this.#neededUntilMs, (_, untilMs) => untilMs <= nowMs);
        for (const route of needed) {
            this.#observeNeededRoute(route, nowMs);
        }
        if (needed.length > 0) {
            this.#cancelCheck = this.#input.timers.schedule(() => this.observeRooms(), this.#checkIntervalMs);
        }
    }

    #stopCheck(): void {
        this.#cancelCheck?.();
        this.#cancelCheck = undefined;
    }

    #observeNeededRoute(route: Route, nowMs: number): void {
        const key = toRoomKey(route);
        const sinceMs = this.#neededHereSinceMs.get(key) ?? nowMs;
        this.#neededHereSinceMs.set(key, sinceMs);
        // While an earlier route is needed anyway, the change since is no reason to wait.
        const isBegun = nowMs - sinceMs >= this.#beginsAfterMs || this.#getNeededUntilMs(route) > nowMs;
        const isAskDue = this.#getNeededUntilMs(route) - nowMs <= NEED_LASTS_MS - CHECK_INTERVAL_MS;
        if (isBegun && isAskDue) {
            this.#keepRoute(route, { neededForMs: NEED_LASTS_MS, nowMs, fromPeerId: undefined });
        }
    }

    #acceptNeed(fromPeerId: PeerId, value: RtcRouteNeed): void {
        if (!this.#isStarted) {
            return;
        }
        const nowMs = this.#input.nowEpochMs();
        const room = this.#input.readRooms().find(({ group }) => isSameGroupRef(group, value));
        const neededForMs = Math.min(value.neededForMs, NEED_LASTS_MS) - PASSED_ON_NEED_MS;
        if (room === undefined || neededForMs <= 0) {
            return;
        }
        // A room planned anew counts from one again, so the number can name two routes of the asking page: both are kept.
        this.#readRoutes(room, nowMs)
            .filter((route) =>
                route.layoutVersion === value.layoutVersion && route.neighborPeerIds.includes(fromPeerId) &&
                nowMs + neededForMs > this.#getNeededUntilMs(route) + NEWER_NEED_MS
            )
            .forEach((route) => this.#keepRoute(route, { neededForMs, nowMs, fromPeerId }));
    }

    #getNeededUntilMs(route: Route): number {
        return this.#neededUntilMs.get(toRouteKey(route)) ?? 0;
    }

    #keepRoute(route: Route, { neededForMs, nowMs, fromPeerId }: HeardNeed): void {
        const { transition, neighborPeerIds, room, layoutVersion } = route;
        this.#neededUntilMs.set(toRouteKey(route), nowMs + neededForMs);
        if (transition !== undefined) {
            this.#input.setReplacedLayoutNeeded({ overlayId: toScopedOverlayId(room.group), transition, neededForMs });
            this.#input.prolongConnections(neighborPeerIds, neededForMs + this.#input.replacedLayoutOverlapMs);
        }
        for (const peerId of neighborPeerIds) {
            if (peerId !== fromPeerId && this.#isOpen(peerId)) {
                this.#input.connections.readPeer(peerId)?.channel.sendJson(
                    toRtcRouteNeed(room.group, { layoutVersion, neededForMs })
                );
            }
        }
    }

    #isOpen(peerId: PeerId): boolean {
        return this.#input.connections.readPeer(peerId)?.channel.isOpen() === true;
    }

    /**
     * The newest earlier route that works at this page, while the newest layout does not: a connection it needs is not
     * open, or it has not arrived. A route newer than one that a page needs does not work at that page. When none works,
     * the one before; absent when no neighbour of it is connected.
     */
    #resolveNeededRoute(room: GroupSnapshot, nowMs: number): Route | undefined {
        const { selfPeerId, acceptedOverlays } = this.#input;
        const routes = this.#readRoutes(room, nowMs);
        const isNamedHere = isAcceptedRoomLayoutOverlay(
            acceptedOverlays.read(toScopedOverlayId(room.group)),
            room.group
        );
        const works = ({ neighborPeerIds }: Route) =>
            neighborPeerIds.length > 0 && neighborPeerIds.every((peerId) => this.#isOpen(peerId));
        const earlier = isNamedHere ? routes.slice(1) : routes;
        if (routes[0] === undefined || isGroupSessionDraining(room, selfPeerId) || (isNamedHere && works(routes[0]))) {
            return undefined;
        }
        const oldestNeeded = earlier.findLastIndex((route) => this.#getNeededUntilMs(route) > nowMs);
        const candidates = earlier.slice(Math.max(oldestNeeded, 0));
        const needed = candidates.find(works) ?? candidates[0];
        return needed?.neighborPeerIds.some((peerId) => this.#isOpen(peerId)) ? needed : undefined;
    }

    /** The layout this page holds for the room, and the replaced ones it still takes copies over, newest first. */
    #readRoutes(room: GroupSnapshot, nowMs: number): readonly Route[] {
        const { selfPeerId, acceptedOverlays, layoutTransitions, replacedLayoutOverlapMs } = this.#input;
        const overlayId = toScopedOverlayId(room.group);
        const accepted = acceptedOverlays.read(overlayId);
        const memberPeerIds = new Set(readGroupMemberSessionIds(room));
        if (!isRoutedRoomLayoutOverlay(accepted, room.group) || !memberPeerIds.has(selfPeerId)) {
            return [];
        }
        const toRoute = (layout: OverlayInfo, transition?: OverlayLayoutTransition): Route => ({
            room,
            layoutVersion: layout.overlayVersion,
            neighborPeerIds: layout.nextHopSessionIds.filter((peerId) => memberPeerIds.has(peerId)),
            transition
        });
        const replaced = resolveReplacingTransitionChain(room.group, accepted, layoutTransitions.read(overlayId) ?? [])
            .filter((transition) => isReplacedLayoutAdmitted(transition, nowMs, replacedLayoutOverlapMs));
        return [toRoute(accepted), ...replaced.map((transition) => toRoute(transition.replaced, transition))];
    }
}

function deleteWhere(times: Map<string, number>, selects: (key: string, timeMs: number) => boolean): void {
    for (const [key, timeMs] of times) {
        if (selects(key, timeMs)) {
            times.delete(key);
        }
    }
}

function toRoomKey({ room }: Route): string {
    return toWebRtcGroupKey(room.group);
}

function toRouteKey(route: Route): string {
    return `${toRoomKey(route)}#${route.layoutVersion}`;
}
