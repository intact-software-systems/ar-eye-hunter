import type { PeerId } from '@shared/api/api-config.ts';
import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { RTC_DEAD_LINK_REPORT_DURATION_MS } from '@shared/rtc/rtc-dead-link-report-request.ts';

/** A lane that closed is dead when it is still closed after this time: a new dial can open it again sooner. */
export const LANE_CLOSED_LIMIT_MS = 1_000;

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
    readonly laneOpen: boolean;
}

export interface WatchedLink extends LayoutLink {
    readonly wasOpened: boolean;
    /** When the link counts as dead unless its lane opens; null while the lane is open. */
    readonly deadAtMs: number | null;
}

export interface SentDeadLinkReport {
    readonly reportId: string;
    readonly sentAtMs: number;
    /** The server connection closed after the report was sent, so it may be lost. */
    readonly mayBeLost: boolean;
}

export function toLinkKey(link: Pick<LayoutLink, 'groupRef' | 'peerId'>): string {
    return JSON.stringify([toWebRtcGroupKey(link.groupRef), link.peerId]);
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
        return { ...link, wasOpened: true, deadAtMs: null };
    }
    if (previous === undefined) {
        return { ...link, wasOpened: false, deadAtMs: nowMs + LANE_OPENING_LIMIT_MS };
    }
    return {
        ...link,
        wasOpened: previous.wasOpened,
        deadAtMs: previous.deadAtMs ?? nowMs + LANE_CLOSED_LIMIT_MS
    };
}

/** Drops the reports that have ended: they no longer delay the next one. */
export function computeReportsInForce(
    reports: ReadonlyMap<string, SentDeadLinkReport>,
    nowMs: number
): ReadonlyMap<string, SentDeadLinkReport> {
    return new Map([...reports].filter(([, report]) => nowMs < report.sentAtMs + REPORT_INTERVAL_MS));
}

/** When the link is to be reported, after its last report that is still in force; null while its lane is open. */
export function computeReportDueAtMs(link: WatchedLink, lastReport: SentDeadLinkReport | undefined): number | null {
    if (link.deadAtMs === null || lastReport === undefined || lastReport.mayBeLost) {
        return link.deadAtMs;
    }
    return Math.max(link.deadAtMs, lastReport.sentAtMs + REPORT_INTERVAL_MS);
}
