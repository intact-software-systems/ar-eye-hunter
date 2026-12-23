import { requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import {
    decodeRtcDeadLinkReportRequest,
    type RtcDeadLinkReportRequest
} from '@shared/rtc/rtc-dead-link-report-request.ts';

import {
    groupStateChildStorageKeySuffix,
    groupStateGroupStorageKey
} from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';

/** One report as AppInbox keeps it. It carries no time of the page: a report counts from the server's acceptance. */
export interface RtcDeadLinkReportCommand extends RtcDeadLinkReportRequest {
    /** The user of the reporting session, whose places the report takes. */
    readonly reporterPrincipalId: string;
}

export interface RtcDeadLinkReportQueueIdentity {
    readonly resourceId: string;
    readonly contextId: string;
}

/** Room, reporter, reported session and layout version: a second report with the same four is a copy of the first. */
export function toRtcDeadLinkReportQueueIdentity(request: RtcDeadLinkReportRequest): RtcDeadLinkReportQueueIdentity {
    return {
        resourceId: [
            'dead-link',
            groupStateChildStorageKeySuffix('reporter', request.reporterSessionId),
            groupStateChildStorageKeySuffix('reported', request.reportedSessionId),
            groupStateChildStorageKeySuffix('layout', String(request.layoutVersion))
        ].join(''),
        contextId: groupStateGroupStorageKey(request.groupRef)
    };
}

export function decodeRtcDeadLinkReportCommand(value: JsonWireValue): RtcDeadLinkReportCommand {
    const { reporterPrincipalId, ...request } = requireRecord(value, 'RTC dead-link report command');
    requireString(reporterPrincipalId, 'RTC dead-link reporterPrincipalId');
    return { reporterPrincipalId, ...decodeRtcDeadLinkReportRequest(request) };
}
