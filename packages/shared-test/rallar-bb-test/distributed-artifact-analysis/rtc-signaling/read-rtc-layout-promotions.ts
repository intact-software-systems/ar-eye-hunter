import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import type { GroupLayoutIdentity } from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeGroupLayoutLabel } from './decode-group-layout-label.ts';
import { isApiTimingIdentity } from './decode-rtc-timing.ts';
import {
    decodeRtcTopologyWork,
    type RtcTopologyWorkDetails,
    type RtcTopologyWorkTiming
} from './decode-rtc-topology-work.ts';

export interface RtcLayoutPromotion {
    /** Signed offset relative to the latest opening send. */
    readonly afterOpeningMs: number;
    readonly layout: GroupLayoutIdentity;
    readonly rtt: 'matched' | 'unmatched' | 'ambiguous' | 'unknown';
    readonly rttLeadMs: number | null;
    /** A unique accepted write linked to one active promotion by room, trace, revisions and version. */
    readonly work: RtcTopologyWorkDetails | null;
}
interface PromotionWindow {
    readonly apiTimings: Iterable<string>;
    readonly room: GroupRef;
    readonly start: number;
    readonly end: number;
}
interface Promotion {
    readonly at: number;
    readonly trace: string | undefined;
    readonly layout: GroupLayoutIdentity;
}
interface PromotionEvidence {
    readonly submissions: Map<string, number[]>;
    readonly writes: Map<string, RtcTopologyWorkTiming[]>;
    readonly promotionCounts: Map<string, number>;
}

export function readRtcLayoutPromotions(input: PromotionWindow): RtcLayoutPromotion[] | null {
    const evidence: PromotionEvidence = { submissions: new Map(), writes: new Map(), promotionCounts: new Map() };
    const promotions: Promotion[] = [];
    for (const line of input.apiTimings) {
        if (!line.trim()) {
            continue;
        }
        const row = readTiming(line);
        if (!row || !isNonnegativeInteger(row.atEpochMs)) {
            return null;
        }
        const at = row.atEpochMs;
        const trace = isApiTimingIdentity(row.traceId) ? row.traceId : undefined;
        if (
            row.component === 'app-inbox-handler' && row.operation === 'RTC_RTT_SUBMIT' && row.status === 'ok' && trace
        ) {
            const times = evidence.submissions.get(trace) ?? [];
            times.push(at);
            evidence.submissions.set(trace, times);
        }
        if (row.component === 'rtc-topology-work') {
            const work = decodeRtcTopologyWork(row);
            if (
                work && matchesRoom(work, input.room) && work.details.decision === 'accepted' &&
                work.details.outcome === 'write'
            ) {
                const writes = evidence.writes.get(work.traceId) ?? [];
                writes.push(work);
                evidence.writes.set(work.traceId, writes);
            }
            continue;
        }
        if (!isRoomPromotion(row, input.room) || at > input.end) {
            continue;
        }
        const layout = isApiJsonObject(row.details) && decodeGroupLayoutLabel(row.details.planned);
        if (!layout) {
            return null;
        }
        promotions.push({ at, trace, layout });
        const key = promotionKey(trace, layout);
        evidence.promotionCounts.set(key, (evidence.promotionCounts.get(key) ?? 0) + 1);
    }
    if (promotions.length === 0) {
        return null;
    }
    return promotions.sort((a, b) => a.at - b.at).map((event) => correlate(event, evidence, input.start));
}

// Work rows omit state. A tombstone can reuse the active version, so count both states together.
function promotionKey(trace: string | undefined, layout: GroupLayoutIdentity): string {
    return JSON.stringify([trace, layout.groupRevision, layout.presenceRevision, layout.version]);
}

function readTiming(line: string): ApiJsonObject | undefined {
    try {
        const row: ApiJsonValue = JSON.parse(line);
        return isApiJsonObject(row) && row.type === 'rallar.timing' ? row : undefined;
    }
    catch {
        return undefined;
    }
}

function matchesRoom(row: ApiJsonObject, room: GroupRef): boolean {
    return row.applicationId === room.applicationId && row.workspaceId === room.workspaceId &&
        row.groupId === room.groupId;
}

function isRoomPromotion(row: ApiJsonObject, room: GroupRef): boolean {
    return row.component === 'group-topology-publication' && row.operation === 'promote' && row.status === 'ok' &&
        matchesRoom(row, room) &&
        isApiJsonObject(row.details) &&
        (row.details.outcome === 'promoted' || row.details.outcome === 'promoted-newer');
}

/** A successful handler on the same trace is evidence of a link, not proof it was the sole cause. */
function correlate(event: Promotion, evidence: PromotionEvidence, start: number): RtcLayoutPromotion {
    const prior = event.trace ? evidence.submissions.get(event.trace)?.filter((at) => at <= event.at) ?? [] : [];
    const unique = evidence.promotionCounts.get(promotionKey(event.trace, event.layout)) === 1;
    const matching = event.trace && event.layout.state === 'active' && unique
        ? evidence.writes.get(event.trace)?.filter(({ atEpochMs, details }) =>
            atEpochMs <= event.at && details.overlayVersion === event.layout.version &&
            details.groupRevision === event.layout.groupRevision &&
            details.presenceRevision === event.layout.presenceRevision
        )
        : undefined;
    const rtt = !event.trace
        ? 'unknown'
        : prior.length === 0
        ? 'unmatched'
        : prior.length === 1
        ? 'matched'
        : 'ambiguous';
    return {
        layout: event.layout,
        afterOpeningMs: event.at - start,
        rtt,
        work: matching?.length === 1 ? matching[0].details : null,
        rttLeadMs: prior.length === 1 ? event.at - prior[0] : null
    };
}
