import {
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../api/exact-object-decoding.ts';
import type { GroupRef } from '../api/group-types.ts';
import { decodeExactGroupRef } from '../encoding/decode-exact-group-ref.ts';

/** What a page sends on `AppTopics.rtcDeadLink`: its own link to one neighbour in one room is dead. */
export interface RtcDeadLinkReportRequest {
    readonly groupRef: GroupRef;
    /** The sending session: nobody reports for another. */
    readonly reporterSessionId: string;
    readonly reportedSessionId: string;
    /** The version of the layout in which the page saw the dead link. */
    readonly layoutVersion: number;
}

const RTC_DEAD_LINK_REPORT_REQUEST_KEYS = [
    'groupRef',
    'reporterSessionId',
    'reportedSessionId',
    'layoutVersion'
] as const satisfies readonly (keyof RtcDeadLinkReportRequest)[];

/** Throws a TypeError unless the value holds exactly the fields of a report. */
export function decodeRtcDeadLinkReportRequest(value: unknown): RtcDeadLinkReportRequest {
    const request = requireRecord(value, 'RTC dead-link report');
    requireExactKeys(request, RTC_DEAD_LINK_REPORT_REQUEST_KEYS, 'RTC dead-link report');
    requireString(request.reporterSessionId, 'RTC dead-link reporterSessionId');
    requireString(request.reportedSessionId, 'RTC dead-link reportedSessionId');
    requirePositiveInteger(request.layoutVersion, 'RTC dead-link layoutVersion');
    return {
        groupRef: decodeExactGroupRef(request.groupRef, 'RTC dead-link report'),
        reporterSessionId: request.reporterSessionId,
        reportedSessionId: request.reportedSessionId,
        layoutVersion: request.layoutVersion
    };
}
