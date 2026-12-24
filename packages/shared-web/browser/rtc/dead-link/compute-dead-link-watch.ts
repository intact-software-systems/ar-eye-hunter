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
 * The page that accepted a channel closes it when it fell back, within a second (the private `ACCEPTED_CHANNEL_SETTLE_MS`
 * of `QRtcDataChannel`). Only then does the time of a closed lane start.
 */
const FALLEN_BACK_LANE_LIMIT_MS = 1_000 + LANE_CLOSED_LIMIT_MS;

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

/**
 * A page that holds no layout for longer than this counts every link as just named. Neighbours normally
 * keep the connection of a link that their layout dropped for 15 s, and may have heard of the layout earlier.
 */
const LAYOUT_GAP_LIMIT_MS = 5_000;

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
    readonly lane: 'open' | 'fallen-back' | 'not-open';
}

export interface WatchedLink extends LayoutLink {
    /** When the link counts as dead unless its lane opens; null while the lane is open. */
    readonly deadAtMs: number | null;
    /** Since when this page has held no layout for the room; null while it holds one. */
    readonly layoutGoneAtMs: number | null;
}

export interface LayoutLinks {
    readonly links: readonly LayoutLink[];
    /**
     * The rooms this page holds no layout for. It gives its layout up when it hears of a newer one, which may arrive a
     * moment later.
     */
    readonly groupKeysWithoutLayout: ReadonlySet<string>;
}

export function toLinkKey(link: Pick<LayoutLink, 'groupRef' | 'peerId' | 'stays'>): string {
    return JSON.stringify([toWebRtcGroupKey(link.groupRef), link.peerId, link.stays]);
}

/**
 * A link that the layout stops naming is forgotten, so its time starts again when it is named again. Without a layout no
 * link is named or dropped, so the links of the last one stay, and their time stands still.
 */
export function computeWatchedLinks(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    { links, groupKeysWithoutLayout }: LayoutLinks,
    nowMs: number
): ReadonlyMap<string, WatchedLink> {
    const keptLinks = [...watchedLinks].filter(([, link]) =>
        groupKeysWithoutLayout.has(toWebRtcGroupKey(link.groupRef))
    );
    return new Map([
        ...keptLinks.map(([key, link]) => [key, { ...link, layoutGoneAtMs: link.layoutGoneAtMs ?? nowMs }] as const),
        ...links.map((link) => {
            const key = toLinkKey(link);
            return [key, computeWatchedLink(resumeWatchedLink(watchedLinks.get(key), nowMs), link, nowMs)] as const;
        })
    ]);
}

/** The link as it was when the page gave its layout up, with that time left out. */
function resumeWatchedLink(link: WatchedLink | undefined, nowMs: number): WatchedLink | undefined {
    if (link === undefined || link.layoutGoneAtMs === null) {
        return link;
    }
    const gapMs = nowMs - link.layoutGoneAtMs;
    return gapMs > LAYOUT_GAP_LIMIT_MS
        ? undefined
        : { ...link, deadAtMs: link.deadAtMs === null ? null : link.deadAtMs + gapMs };
}

function computeWatchedLink(previous: WatchedLink | undefined, link: LayoutLink, nowMs: number): WatchedLink {
    if (link.lane === 'open') {
        return { ...link, deadAtMs: null, layoutGoneAtMs: null };
    }
    if (previous === undefined) {
        return { ...link, deadAtMs: nowMs + LANE_OPENING_LIMIT_MS, layoutGoneAtMs: null };
    }
    const limitMs = link.lane === 'fallen-back' ? FALLEN_BACK_LANE_LIMIT_MS : LANE_CLOSED_LIMIT_MS;
    return { ...link, deadAtMs: previous.deadAtMs ?? nowMs + limitMs, layoutGoneAtMs: null };
}

/** A lane that opened is alive, also while this page holds no layout. */
export function computeLinksAfterOpening(
    watchedLinks: ReadonlyMap<string, WatchedLink>,
    peerId: PeerId
): ReadonlyMap<string, WatchedLink> {
    return new Map(
        [...watchedLinks].map(([key, link]) => [key, link.peerId === peerId ? { ...link, deadAtMs: null } : link])
    );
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
            link.peerId === peerId
                ? { ...link, deadAtMs: link.deadAtMs ?? (link.layoutGoneAtMs ?? nowMs) + REPLACED_LANE_LIMIT_MS }
                : link
        ])
    );
}

/**
 * When the link is to be reported, never before its last report has ended; null while its lane is open or the page holds
 * no layout.
 */
export function computeReportDueAtMs(link: WatchedLink, lastSentAtMs: number | undefined): number | null {
    if (link.deadAtMs === null || link.layoutGoneAtMs !== null) {
        return null;
    }
    return lastSentAtMs === undefined
        ? link.deadAtMs
        : Math.max(link.deadAtMs, lastSentAtMs + REPORT_INTERVAL_MS);
}
