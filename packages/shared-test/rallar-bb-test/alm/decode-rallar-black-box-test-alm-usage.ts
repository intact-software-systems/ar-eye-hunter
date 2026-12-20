import type { RallarEdgeOrderUsage } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { ALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import type { ALOrderedTrackRateReport } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALVolatileSessionReport } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxTestAlmUsage } from '../rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../runtime/decode-runtime-result-values.ts';
import { decodeALOutboundCongestionEpisodes } from './decode-al-outbound-congestion-episodes.ts';
import { decodeALOutboundPublicationStageReport } from './decode-al-outbound-publication-stage-report.ts';
import { decodeALVolatileSessionReport, decodeCount, decodeCounts } from './decode-al-volatile-session-report.ts';

const ORDERING_FIELDS = [
    'entered',
    'omitted',
    'witnessed',
    'beforeEntry'
] as const satisfies readonly (keyof ALInboundOrderingCounters)[];
const EDGE_ORDER_FIELDS = [
    'streams',
    'heldMessages',
    'evictedStreams',
    'lateDrops',
    'gaps',
    'heldDropped',
    'sendStreams',
    'openSends'
] as const satisfies readonly (keyof RallarEdgeOrderUsage)[];
const ORDERED_TRACK_RATE_FIELDS = [
    'sendsPerSecond',
    'burst',
    'roomTracks',
    'roomTracksHeld'
] as const satisfies readonly (keyof ALOrderedTrackRateReport)[];

/** A page's `stats.rallar.alm` block, read off page output or a recorded `stats` event; the left names every bad field. */
export function decodeRallarBlackBoxTestAlmUsage(
    value: unknown
): Either<readonly string[], RallarBlackBoxTestAlmUsage> {
    const record = decodeRecord(value);
    const counts = {
        orderingTracks: decodeCount(record.orderingTracks),
        deliveredMarkers: decodeCount(record.deliveredMarkers),
        repliesHeld: decodeCount(record.repliesHeld),
        replyWaitsOpen: decodeCount(record.replyWaitsOpen)
    };
    const countIssues = Object.entries(counts)
        .filter(([, count]) => count === undefined)
        .map(([name]) => `${name} is not a count`);
    const report = decodeALVolatileSessionReport(value);
    const publication = decodeALOutboundPublicationStageReport(record.publication);
    const ordering = decodeCounts(record.ordering, ORDERING_FIELDS, 'ordering');
    const congestionEpisodes = decodeALOutboundCongestionEpisodes(record.congestionEpisodes);
    const edgeOrder = decodeCounts(record.edgeOrder, EDGE_ORDER_FIELDS, 'edgeOrder');
    const orderedTrackRate = decodeCounts(record.orderedTrackRate, ORDERED_TRACK_RATE_FIELDS, 'orderedTrackRate');
    if (
        report.right === undefined || publication.right === undefined || ordering.right === undefined ||
        congestionEpisodes.right === undefined || edgeOrder.right === undefined ||
        orderedTrackRate.right === undefined || !hasEveryCount(counts)
    ) {
        return Either.ofLeft([
            ...(report.left ?? []),
            ...countIssues,
            ...(publication.left ?? []),
            ...(ordering.left ?? []),
            ...(congestionEpisodes.left ?? []),
            ...(edgeOrder.left ?? []),
            ...(orderedTrackRate.left ?? [])
        ]);
    }
    const { entered, omitted, witnessed, beforeEntry } = ordering.right;
    const { sendsPerSecond, burst, roomTracks, roomTracksHeld } = orderedTrackRate.right;
    return Either.ofRight({
        ...report.right,
        ...counts,
        publication: publication.right,
        ordering: { entered, omitted, witnessed, beforeEntry },
        congestionEpisodes: congestionEpisodes.right,
        edgeOrder: toEdgeOrderUsage(edgeOrder.right),
        orderedTrackRate: { sendsPerSecond, burst, roomTracks, roomTracksHeld }
    });
}

function hasEveryCount(
    counts: Readonly<
        Record<
            keyof Omit<
                RallarBlackBoxTestAlmUsage,
                | keyof ALVolatileSessionReport
                | 'publication'
                | 'ordering'
                | 'congestionEpisodes'
                | 'edgeOrder'
                | 'orderedTrackRate'
            >,
            number | undefined
        >
    >
): counts is Readonly<Record<keyof typeof counts, number>> {
    return Object.values(counts).every((count) => count !== undefined);
}

/** Only the block's own fields: a page that states more does not carry them into the stats. */
function toEdgeOrderUsage(edgeOrder: RallarEdgeOrderUsage): RallarEdgeOrderUsage {
    const { streams, heldMessages, evictedStreams, lateDrops, gaps, heldDropped, sendStreams, openSends } = edgeOrder;
    return { streams, heldMessages, evictedStreams, lateDrops, gaps, heldDropped, sendStreams, openSends };
}
