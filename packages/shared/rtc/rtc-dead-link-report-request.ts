import {
    requireExactKeys,
    requireRecord,
    requireString
} from '../api/exact-object-decoding.ts';
import type { GroupRef } from '../api/group-types.ts';
import { isApiMutationRequestId } from '../api/mutation/api-mutation-request.ts';
import { RALLAR_ROUTE_ID_MAX_LENGTH } from '../api/rallar-validation.ts';
import { decodeExactGroupRef } from '../encoding/decode-exact-group-ref.ts';

/**
 * How long an accepted report counts: longer than another server takes to close a page that vanished with its own
 * server (about 126 s). A page reports a link that is still dead again only after it.
 */
export const RTC_DEAD_LINK_REPORT_DURATION_MS = 150_000;

/** The latest a report can reach the server, counted from when it was sent. */
export const RTC_DEAD_LINK_REPORT_TTL_MS = 15_000;

/**
 * From one report of a link to the next: an accepted one has ended by then, however late it arrived, so
 * one link never holds two report places.
 */
export const RTC_DEAD_LINK_REPORT_INTERVAL_MS = RTC_DEAD_LINK_REPORT_DURATION_MS + RTC_DEAD_LINK_REPORT_TTL_MS;

/** What a page sends on `AppTopics.rtcDeadLink`: its own link to one neighbour in one room is dead. */
export interface RtcDeadLinkReportRequest {
    readonly groupRef: GroupRef;
    /** The sending session: nobody reports for another. */
    readonly reporterSessionId: string;
    readonly reportedSessionId: string;
    /**
     * The page draws it at random for each report, as it draws the request id of a mutation. A repeated message keeps
     * its id and is a copy; a new id is a new report, which needs a free place of its own.
     */
    readonly reportId: string;
}

const RTC_DEAD_LINK_REPORT_REQUEST_KEYS = [
    'groupRef',
    'reporterSessionId',
    'reportedSessionId',
    'reportId'
] as const satisfies readonly (keyof RtcDeadLinkReportRequest)[];

/** Throws a TypeError unless the value holds exactly the fields of a report. */
export function decodeRtcDeadLinkReportRequest(value: unknown): RtcDeadLinkReportRequest {
    const request = requireRecord(value, 'RTC dead-link report');
    requireExactKeys(request, RTC_DEAD_LINK_REPORT_REQUEST_KEYS, 'RTC dead-link report');
    requireSessionId(request.reporterSessionId, 'RTC dead-link reporterSessionId');
    requireSessionId(request.reportedSessionId, 'RTC dead-link reportedSessionId');
    requireRtcDeadLinkReportId(request.reportId, 'RTC dead-link reportId');
    return {
        groupRef: decodeExactGroupRef(request.groupRef, 'RTC dead-link report'),
        reporterSessionId: request.reporterSessionId,
        reportedSessionId: request.reportedSessionId,
        reportId: request.reportId
    };
}

export function requireRtcDeadLinkReportId(value: unknown, label: string): asserts value is string {
    requireString(value, label);
    if (!isApiMutationRequestId(value)) {
        throw new TypeError(`${label} must have the form of a mutation request id`);
    }
}

function requireSessionId(value: unknown, label: string): asserts value is string {
    requireString(value, label);
    if (value.length > RALLAR_ROUTE_ID_MAX_LENGTH) {
        throw new TypeError(`${label} must be at most ${RALLAR_ROUTE_ID_MAX_LENGTH} characters`);
    }
}
