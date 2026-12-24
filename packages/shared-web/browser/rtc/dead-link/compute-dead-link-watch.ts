import type { PeerId } from '@shared/api/api-config.ts';
import { isSameGroupRef, toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { RTC_DEAD_LINK_REPORT_DURATION_MS } from '@shared/rtc/rtc-dead-link-report-request.ts';

/**
 * A lane that closed is dead when it is still closed after this time. A new dial can open it sooner: this is about ten
 * times the slowest one measured on one machine.
 */
export const LANE_CLOSED_LIMIT_MS = 1_500;

/**
 * A lane that has not opened since the layout named its neighbour is dead after this time: about ten times the slowest
 * opening measured on one machine, as real networks are slower.
 */
export const LANE_OPENING_LIMIT_MS = 10_000;

/**
 * A link whose open connection this page removed has this long to open again. It is as long as `QRtcPeerConnection` waits
 * for a disturbed connection (its private `DISCONNECT_TIMEOUT_MSECS`); the two change together.
 */
const REPLACED_LANE_LIMIT_MS = 5_000;

/** The latest a report can reach the server, counted from when it was sent. */
export const DEAD_LINK_REPORT_TTL_MS = 15_000;

/** An accepted report has ended by then, however late it arrived, so one link never holds two report places. */
const REPORT_INTERVAL_MS = RTC_DEAD_LINK_REPORT_DURATION_MS + DEAD_LINK_REPORT_TTL_MS;

/** The link to one neighbour that the layout of one room names. */
export interface LayoutLink {
    readonly groupRef: GroupRef;
    readonly peerId: PeerId;
    /** This page's stay in the room. The server ends a report when it ends, so the link is then reported anew. */
    readonly ownStay: string;
    /** A neighbour that came back is another link, with a time and a report of its own. */
    readonly neighbourStay: string;
    readonly laneOpen: boolean;
}

export interface WatchedLink extends LayoutLink {
    /** When the link counts as dead unless its lane opens; null while the lane is open. */
    readonly deadAtMs: number | null;
    /** Since when the lane is open, or since when it is not. */
    readonly laneSinceMs: number;
    /** For a lane that closed while the page had no server connection: when it is dead if another lane outlasted it. */
    readonly deadIfRoomKeptPageAtMs: number | null;
}

/** The time of a link outlasts this page's stay, which a new server connection replaces. */
function toLinkKey(link: LayoutLink): string {
    return JSON.stringify([toWebRtcGroupKey(link.groupRef), link.peerId, link.neighbourStay]);
}

export function toReportKey(link: LayoutLink): string {
    return JSON.stringify([toLinkKey(link), link.ownStay]);
}

export interface ComputeWatchedLinksInput {
    readonly watchedLinks: ReadonlyMap<string, WatchedLink>;
    readonly deadBeforeLoss: ReadonlyMap<string, WatchedLink>;
    readonly layoutLinks: readonly LayoutLink[];
    readonly nowMs: number;
}

/**
 * A link that the layout stops naming is forgotten, so its time starts again when it is named again. Only a link that
 * was dead before a connection loss keeps its time, with the closed-lane limit to open.
 */
export function computeWatchedLinks(
    { watchedLinks, deadBeforeLoss, layoutLinks, nowMs }: ComputeWatchedLinksInput
): ReadonlyMap<string, WatchedLink> {
    return new Map(layoutLinks.map((link) => {
        const key = toLinkKey(link);
        const previous = watchedLinks.get(key);
        const outlastedLoss = previous === undefined ? deadBeforeLoss.get(key) : undefined;
        return [
            key,
            computeWatchedLink(
                outlastedLoss === undefined ? previous : toLinkDeadBeforeLoss(outlastedLoss, nowMs),
                link,
                nowMs
            )
        ];
    }));
}

function computeWatchedLink(previous: WatchedLink | undefined, link: LayoutLink, nowMs: number): WatchedLink {
    const laneSinceMs = previous?.laneOpen === link.laneOpen ? previous.laneSinceMs : nowMs;
    if (link.laneOpen) {
        return { ...link, laneSinceMs, deadAtMs: null, deadIfRoomKeptPageAtMs: null };
    }
    return {
        ...link,
        laneSinceMs,
        deadAtMs: previous === undefined
            ? nowMs + LANE_OPENING_LIMIT_MS
            : previous.deadAtMs ?? nowMs + LANE_CLOSED_LIMIT_MS,
        deadIfRoomKeptPageAtMs: previous?.deadIfRoomKeptPageAtMs ?? null
    };
}

export function getDeadLinks(watchedLinks: ReadonlyMap<string, WatchedLink>): ReadonlyMap<string, WatchedLink> {
    return new Map([...watchedLinks].filter(([, link]) => link.deadAtMs !== null));
}

/**
 * The links when the page has its server connection back. One that was dead before keeps its time. A lane that closed
 * meanwhile starts anew: a room that dropped the page makes healthy neighbours close their lanes too. Unless it did
 * not: then another lane of the room is still open, and the closed one has its own limit from now.
 */
export function computeLinksAfterReturn(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    deadBeforeLoss: ReadonlyMap<string, WatchedLink>,
    nowMs: number
): ReadonlyMap<string, WatchedLink> {
    return new Map([...watchedLinks].map(([key, link]) => {
        if (link.deadAtMs === null) {
            return [key, link];
        }
        return [
            key,
            deadBeforeLoss.has(key) ? toLinkDeadBeforeLoss(link, nowMs) : {
                ...link,
                deadAtMs: nowMs + LANE_OPENING_LIMIT_MS,
                deadIfRoomKeptPageAtMs: nowMs + link.deadAtMs - link.laneSinceMs
            }
        ];
    }));
}

/** Nothing could open the lane without the server, so it has a closed lane's limit to open now. */
function toLinkDeadBeforeLoss(link: WatchedLink, nowMs: number): WatchedLink {
    return { ...link, deadAtMs: Math.max(link.deadAtMs ?? 0, nowMs + LANE_CLOSED_LIMIT_MS) };
}

/**
 * This page removes its connection to a peer, and an open lane with it. A lane that had closed or never opened keeps its
 * time.
 */
export function computeLinksAfterRemoval(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    peerId: PeerId,
    nowMs: number
): ReadonlyMap<string, WatchedLink> {
    return new Map(
        [...watchedLinks].map(([key, link]) => [
            key,
            link.peerId === peerId && link.deadAtMs === null
                ? { ...link, laneOpen: false, laneSinceMs: nowMs, deadAtMs: nowMs + REPLACED_LANE_LIMIT_MS }
                : link
        ])
    );
}

/** When the link is to be reported, never before its last report has ended; null while its lane is open. */
export function computeReportDueAtMs(
    link: WatchedLink,
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    lastSentAtMs: number | undefined
): number | null {
    const deadAtMs = link.deadIfRoomKeptPageAtMs !== null && hasLaneThatOutlasted(link, watchedLinks)
        ? link.deadIfRoomKeptPageAtMs
        : link.deadAtMs;
    if (deadAtMs === null || lastSentAtMs === undefined) {
        return deadAtMs;
    }
    return Math.max(deadAtMs, lastSentAtMs + REPORT_INTERVAL_MS);
}

/** Whether another lane of the room was open before this one closed and is open still. */
function hasLaneThatOutlasted(closed: WatchedLink, watchedLinks: ReadonlyMap<string, WatchedLink>): boolean {
    return [...watchedLinks.values()].some((link) =>
        link.laneOpen && link.laneSinceMs <= closed.laneSinceMs && isSameGroupRef(link.groupRef, closed.groupRef)
    );
}
