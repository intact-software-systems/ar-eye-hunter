import type { OverlayInfo, PeerId } from '../../api/api-config.ts';
import { toScopedOverlayId, toWebRtcGroupKey } from '../../api/api-type-utils.ts';
import { isGroupSessionDraining, readGroupMemberSessionIds } from '../../api/group-client-views.ts';
import type { GroupSnapshot } from '../../api/group-types.ts';
import type { ReadableKeyedValues } from '../../cache/RepositoryInterfaces.ts';
import {
    isHeldUntilNamedLayoutArrives,
    isRoomLayoutOverlay
} from '../../repository/is-accepted-room-layout-overlay.ts';
import {
    isLayoutTransitionReplacedBy,
    type OverlayLayoutTransition
} from '../../repository/overlay-layout-transition.ts';
import type { SetReplacedLayoutNeededInput } from '../../repository/overlays-repository.ts';
import { toOverlayLayoutIdentity } from '../../repository/to-overlay-layout-identity.ts';
import type { Timers } from '../../resilience/timers.ts';
import type { WebRtcConnectionService } from '../../services/web-rtc-connection-service.ts';
import { isReplacedLayoutAdmitted } from '../room-authority/resolve-rtc-room-routing-edges.ts';
import { isRtcRouteNeed, RTC_ROUTE_NEED_TYPE, toRtcRouteNeed } from './rtc-route-need.ts';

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

/** The earlier route of a room that this page still routes over, and whom it reaches there. */
interface EarlierRoute {
    readonly room: GroupSnapshot;
    readonly layout: OverlayInfo;
    readonly neighborPeerIds: readonly PeerId[];
    /** Absent while the page holds that route itself, as the layout after it has not arrived. */
    readonly transition: OverlayLayoutTransition | undefined;
    /** The layout after it does not work at this page yet. */
    readonly isNeededHere: boolean;
}

interface KnownNeed {
    readonly layoutKey: string;
    readonly untilMs: number;
}

interface HeardNeed {
    readonly neededForMs: number;
    readonly nowMs: number;
    /** Absent for this page's own need. */
    readonly fromPeerId: PeerId | undefined;
}

const CALLBACK_ID = 'rtc-route-needs';
/** Nearly every connection opens sooner, and then nobody is asked. It is below the 7.5 s of D645. */
const NEED_BEGINS_AFTER_MS = 4_000;
/** Asked again well inside it, so that one lost request ends nothing. */
const NEED_LASTS_MS = 5_000;
const CHECK_INTERVAL_MS = 2_000;
/** A need that prolongs a known one by less is an echo of it, and ends there. */
const NEWER_NEED_MS = 1_000;
/** Taken off at each page that passes a need on, so that one going round in a mesh over slow links ends too. */
const PASSED_ON_NEED_MS = 100;

/**
 * Has the earlier route of a room kept until the one after it works at every page (D1439). A page cannot see whether
 * another page's connections are open, so the page that lacks one says so, and each page that hears it keeps serving
 * the earlier route and passes the need on over it.
 */
export class RtcRouteNeeds {
    readonly #input: RtcRouteNeeds.Input;
    /** Per room, since when the layout after the earlier route does not work at this page. */
    readonly #neededHereSinceMs = new Map<string, number>();
    readonly #knownNeeds = new Map<string, KnownNeed>();
    #cancelCheck: (() => void) | undefined;
    #isStarted = false;

    constructor(input: RtcRouteNeeds.Input) {
        this.#input = input;
    }

    start(): void {
        this.#isStarted = true;
        this.#input.connections.onRtcPeerLifecycleDo(CALLBACK_ID, {
            onCreated: (peer) => {
                peer.channel.onRtcMessageDo(CALLBACK_ID, {
                    onMessage: async (value) => this.#acceptNeed(peer.peerId, value)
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
     * Compares each room's layout with the open connections, and asks for its earlier route where one is missing. It
     * looks again by itself only while a neighbour of that route is connected.
     */
    observeRooms(): void {
        this.#stopCheck();
        if (!this.#isStarted) {
            return;
        }
        const nowMs = this.#input.nowEpochMs();
        const needed = this.#readRoutes(nowMs).filter((route) =>
            route.isNeededHere && route.neighborPeerIds.some((peerId) => this.#isOpen(peerId))
        );
        const neededKeys = new Set(needed.map(toRoomKey));
        for (const key of this.#neededHereSinceMs.keys()) {
            if (!neededKeys.has(key)) {
                this.#neededHereSinceMs.delete(key);
            }
        }
        for (const route of needed) {
            this.#observeNeededRoute(route, nowMs);
        }
        if (needed.length > 0) {
            this.#cancelCheck = this.#input.timers.schedule(() => this.observeRooms(), CHECK_INTERVAL_MS);
        }
    }

    #stopCheck(): void {
        this.#cancelCheck?.();
        this.#cancelCheck = undefined;
    }

    #observeNeededRoute(route: EarlierRoute, nowMs: number): void {
        const key = toRoomKey(route);
        const sinceMs = this.#neededHereSinceMs.get(key) ?? nowMs;
        this.#neededHereSinceMs.set(key, sinceMs);
        const isAskDue = this.#getKnownUntilMs(route) - nowMs <= NEED_LASTS_MS - CHECK_INTERVAL_MS;
        if (nowMs - sinceMs >= NEED_BEGINS_AFTER_MS && isAskDue) {
            this.#keepRoute(route, { neededForMs: NEED_LASTS_MS, nowMs, fromPeerId: undefined });
        }
    }

    #acceptNeed(fromPeerId: PeerId, value: unknown): void {
        if (!this.#isStarted || !isRtcRouteNeed(value)) {
            return;
        }
        const nowMs = this.#input.nowEpochMs();
        const roomKey = toWebRtcGroupKey(value);
        const route = this.#readRoutes(nowMs).find((candidate) => toRoomKey(candidate) === roomKey);
        const neededForMs = Math.min(value.neededForMs, NEED_LASTS_MS) - PASSED_ON_NEED_MS;
        if (
            route?.neighborPeerIds.includes(fromPeerId) &&
            nowMs + neededForMs > this.#getKnownUntilMs(route) + NEWER_NEED_MS
        ) {
            this.#keepRoute(route, { neededForMs, nowMs, fromPeerId });
        }
    }

    #getKnownUntilMs(route: EarlierRoute): number {
        const known = this.#knownNeeds.get(toRoomKey(route));
        return known?.layoutKey === toLayoutKey(route) ? known.untilMs : 0;
    }

    #keepRoute(route: EarlierRoute, { neededForMs, nowMs, fromPeerId }: HeardNeed): void {
        const { transition, neighborPeerIds, room } = route;
        this.#knownNeeds.set(toRoomKey(route), { layoutKey: toLayoutKey(route), untilMs: nowMs + neededForMs });
        if (transition !== undefined) {
            this.#input.setReplacedLayoutNeeded({ overlayId: toScopedOverlayId(room.group), transition, neededForMs });
            this.#input.prolongConnections(neighborPeerIds, neededForMs + this.#input.replacedLayoutOverlapMs);
        }
        for (const peerId of neighborPeerIds) {
            if (peerId !== fromPeerId && this.#isOpen(peerId)) {
                this.#input.connections.readPeer(peerId)?.channel.sendJson(toRtcRouteNeed(room.group, neededForMs));
            }
        }
    }

    #isOpen(peerId: PeerId): boolean {
        return this.#input.connections.readPeer(peerId)?.channel.isOpen() === true;
    }

    #readRoutes(nowMs: number): readonly EarlierRoute[] {
        return this.#input.readRooms().flatMap((room) => this.#readEarlierRoute(room, nowMs) ?? []);
    }

    #readEarlierRoute(room: GroupSnapshot, nowMs: number): EarlierRoute | undefined {
        const { selfPeerId, acceptedOverlays, layoutTransitions, replacedLayoutOverlapMs } = this.#input;
        const overlayId = toScopedOverlayId(room.group);
        const accepted = acceptedOverlays.read(overlayId);
        const memberPeerIds = new Set(readGroupMemberSessionIds(room));
        if (!isRoomLayoutOverlay(accepted, room.group) || !memberPeerIds.has(selfPeerId)) {
            return undefined;
        }
        const toMembers = (layout: OverlayInfo) =>
            layout.nextHopSessionIds.filter((peerId) => memberPeerIds.has(peerId));
        if (isHeldUntilNamedLayoutArrives(accepted, room.group)) {
            const isNeededHere = !isGroupSessionDraining(room, selfPeerId);
            const neighborPeerIds = toMembers(accepted);
            return { room, layout: accepted, neighborPeerIds, transition: undefined, isNeededHere };
        }
        const transition = layoutTransitions.read(overlayId)?.[0];
        if (
            transition === undefined ||
            !isReplacedLayoutAdmitted(transition, nowMs, replacedLayoutOverlapMs) ||
            !isLayoutTransitionReplacedBy(transition, room.group, toOverlayLayoutIdentity(accepted))
        ) {
            return undefined;
        }
        return {
            room,
            layout: transition.replaced,
            neighborPeerIds: toMembers(transition.replaced),
            transition,
            isNeededHere: toMembers(accepted).some((peerId) => !this.#isOpen(peerId))
        };
    }
}

function toRoomKey({ room }: EarlierRoute): string {
    return toWebRtcGroupKey(room.group);
}

function toLayoutKey({ layout }: EarlierRoute): string {
    return JSON.stringify(toOverlayLayoutIdentity(layout));
}
