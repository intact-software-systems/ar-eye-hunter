import type { PeerId } from '@shared/api/api-config.ts';
import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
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

/** The latest a report can reach the server, counted from when it was sent. */
export const DEAD_LINK_REPORT_TTL_MS = 15_000;

/** An accepted report has ended by then, however late it arrived, so one link never holds two report places. */
const REPORT_INTERVAL_MS = RTC_DEAD_LINK_REPORT_DURATION_MS + DEAD_LINK_REPORT_TTL_MS;

/** The link to one neighbour that the layout of one room names. */
export interface LayoutLink {
    readonly groupRef: GroupRef;
    readonly peerId: PeerId;
    /**
     * This page's stay in the room and the neighbour's. The server ends a report when either ends, so between new stays
     * it is another link, with a time and a report of its own.
     */
    readonly stays: string;
    readonly laneOpen: boolean;
}

export interface WatchedLink extends LayoutLink {
    /** When the link counts as dead unless its lane opens; null while the lane is open. */
    readonly deadAtMs: number | null;
}

export function toLinkKey(link: Pick<LayoutLink, 'groupRef' | 'peerId' | 'stays'>): string {
    return JSON.stringify([toWebRtcGroupKey(link.groupRef), link.peerId, link.stays]);
}

/** A link that the layout stops naming is forgotten, so its time starts again when it is named again. */
export function computeWatchedLinks(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    layoutLinks: readonly LayoutLink[],
    nowMs: number
): ReadonlyMap<string, WatchedLink> {
    return new Map(layoutLinks.map((link) => {
        const key = toLinkKey(link);
        return [key, computeWatchedLink(watchedLinks.get(key), link, nowMs)];
    }));
}

function computeWatchedLink(previous: WatchedLink | undefined, link: LayoutLink, nowMs: number): WatchedLink {
    if (link.laneOpen) {
        return { ...link, deadAtMs: null };
    }
    if (previous === undefined) {
        return { ...link, deadAtMs: nowMs + LANE_OPENING_LIMIT_MS };
    }
    return { ...link, deadAtMs: previous.deadAtMs ?? nowMs + LANE_CLOSED_LIMIT_MS };
}

/**
 * This page removes its connection to a peer. An open lane is closed by the page itself, so the link is forgotten and
 * set up anew. A lane that had closed or never opened keeps its time.
 */
export function computeLinksAfterRemoval(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    peerId: PeerId
): ReadonlyMap<string, WatchedLink> {
    return new Map([...watchedLinks].filter(([, link]) => link.peerId !== peerId || link.deadAtMs !== null));
}

/** When the link is to be reported, never before its last report has ended; null while its lane is open. */
export function computeReportDueAtMs(link: WatchedLink, lastSentAtMs: number | undefined): number | null {
    if (link.deadAtMs === null || lastSentAtMs === undefined) {
        return link.deadAtMs;
    }
    return Math.max(link.deadAtMs, lastSentAtMs + REPORT_INTERVAL_MS);
}
