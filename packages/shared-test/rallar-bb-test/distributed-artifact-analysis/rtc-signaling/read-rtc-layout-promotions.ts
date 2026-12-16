import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import type { GroupLayoutIdentity } from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeGroupLayoutLabel } from './decode-group-layout-label.ts';
import { API_TIMING_IDENTITY } from './decode-rtc-timing.ts';

export interface RtcLayoutPromotion {
    /** Signed offset relative to the latest opening send. */
    readonly afterOpeningMs: number;
    readonly layout: GroupLayoutIdentity;
    readonly rtt: 'matched' | 'unmatched' | 'ambiguous' | 'unknown';
    readonly rttLeadMs: number | null;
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

export function readRtcLayoutPromotions(input: PromotionWindow): RtcLayoutPromotion[] | null {
    const submissions = new Map<string, number[]>();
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
        const trace = typeof row.traceId === 'string' && API_TIMING_IDENTITY.test(row.traceId)
            ? row.traceId
            : undefined;
        if (
            row.component === 'app-inbox-handler' && row.operation === 'RTC_RTT_SUBMIT' && row.status === 'ok' && trace
        ) {
            const times = submissions.get(trace) ?? [];
            times.push(at);
            submissions.set(trace, times);
        }
        if (!isRoomPromotion(row, input.room) || at > input.end) {
            continue;
        }
        const layout = isApiJsonObject(row.details) && decodeGroupLayoutLabel(row.details.planned);
        if (!layout) {
            return null;
        }
        promotions.push({ at, trace, layout });
    }
    if (promotions.length === 0) {
        return null;
    }
    return promotions.sort((a, b) => a.at - b.at).map((event) => correlate(event, submissions, input.start));
}

function readTiming(line: string): ApiJsonObject | undefined {
    try {
        const row: unknown = JSON.parse(line);
        return isApiJsonObject(row) && row.type === 'rallar.timing' ? row : undefined;
    }
    catch {
        return undefined;
    }
}

function isRoomPromotion(row: ApiJsonObject, room: GroupRef): boolean {
    return row.component === 'group-topology-publication' && row.operation === 'promote' && row.status === 'ok' &&
        row.applicationId === room.applicationId && row.workspaceId === room.workspaceId &&
        row.groupId === room.groupId &&
        isApiJsonObject(row.details) &&
        (row.details.outcome === 'promoted' || row.details.outcome === 'promoted-newer');
}

/** A successful handler on the same trace is evidence of a link, not proof it was the sole cause. */
function correlate(event: Promotion, submissions: ReadonlyMap<string, number[]>, start: number): RtcLayoutPromotion {
    const prior = event.trace ? submissions.get(event.trace)?.filter((at) => at <= event.at) ?? [] : [];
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
        rttLeadMs: prior.length === 1 ? event.at - prior[0] : null
    };
}
