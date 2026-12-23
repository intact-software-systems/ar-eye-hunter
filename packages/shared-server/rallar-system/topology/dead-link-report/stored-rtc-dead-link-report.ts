import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { requireRtcDeadLinkReportId } from '@shared/rtc/rtc-dead-link-report-request.ts';

import {
    computeRuntimeStateConditionalWrite,
    type RuntimeStateConditionalWrite
} from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import {
    decodeGroupStateChildStorageKeyValues,
    groupStateChildStorageKey,
    groupStateChildStorageKeySuffix,
    groupStateGroupStorageKey
} from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '../persistence/rtc-topology-errors.ts';
import type {
    DeadLinkPlayerPresence,
    EndedRtcDeadLinkReport,
    TimedRtcDeadLinkReport
} from '../planning/dead-link/resolve-dead-link-reports-in-force.ts';

export const RTC_DEAD_LINK_REPORTS_NAMESPACE = 'rtc-topology:dead-link-reports';

/** The places one user has in one room, over all sessions. */
export const RTC_DEAD_LINK_REPORT_PLACES = [1, 2, 3] as const;

/**
 * How long the row of an ended report stays, so that the plan for its end can still see it. That plan is late by at most
 * the five minutes that its work is tried for; the other half is margin.
 */
export const RTC_DEAD_LINK_REPORT_ENDED_RETENTION_MS = 600_000;

/** A report in one of its user's places in the room. The row is the place: it is free when the report has ended. */
export interface StoredRtcDeadLinkReport extends TimedRtcDeadLinkReport {
    readonly place: number;
    readonly reportId: string;
}

export interface StoredRtcDeadLinkReportRow extends StoredRtcDeadLinkReport {
    readonly revision: number;
}

const STORED_REPORT_KEYS = [
    'reporterSessionId',
    'reportedSessionId',
    'reportId',
    'acceptedAtEpochMs',
    'endsAtEpochMs',
    'reporterPresence',
    'reportedPresence',
    'replaced'
] as const satisfies readonly (keyof StoredRtcDeadLinkReport)[];

const ENDED_REPORT_KEYS = [
    'reportedSessionId',
    'endsAtEpochMs'
] as const satisfies readonly (keyof EndedRtcDeadLinkReport)[];

const PRESENCE_KEYS = [
    'generationId',
    'generationVersion'
] as const satisfies readonly (keyof DeadLinkPlayerPresence)[];

/** The prefix of the keys of every report in a room. */
export function toRtcDeadLinkReportsKeyPrefix(groupRef: GroupRef): string {
    return `${groupStateGroupStorageKey(groupRef)}:`;
}

/** A null revision takes a place without a row; otherwise the row of the ended report is replaced. A lost race is a conflict. */
export function computeRtcDeadLinkReportWrite(
    groupRef: GroupRef,
    report: StoredRtcDeadLinkReport,
    expectedRevision: number | null
): RuntimeStateConditionalWrite {
    const { place, reporterPrincipalId, ...stored } = report;
    const row = {
        namespace: RTC_DEAD_LINK_REPORTS_NAMESPACE,
        key: groupStateChildStorageKey(groupRef, 'principal', reporterPrincipalId) +
            groupStateChildStorageKeySuffix('place', String(place)),
        value: JSON.stringify(stored),
        expireAtTimestamp: report.endsAtEpochMs + RTC_DEAD_LINK_REPORT_ENDED_RETENTION_MS
    };
    return computeRuntimeStateConditionalWrite(
        expectedRevision === null
            ? { ...row, operation: 'insert' }
            : { ...row, operation: 'update', expectedRevision }
    );
}

export function decodeStoredRtcDeadLinkReport(
    entry: Pick<RuntimeStateEntry, 'key' | 'value' | 'revision'>
): StoredRtcDeadLinkReportRow {
    try {
        const { values: [reporterPrincipalId, placeText] } = decodeGroupStateChildStorageKeyValues(
            entry.key,
            ['principal', 'place']
        );
        const place = Number(placeText);
        requirePositiveInteger(place, 'Stored RTC dead-link report place');
        const stored = requireRecord(JSON.parse(entry.value), 'Stored RTC dead-link report');
        requireExactKeys(stored, STORED_REPORT_KEYS, 'Stored RTC dead-link report');
        requireString(stored.reporterSessionId, 'Stored RTC dead-link reporterSessionId');
        requireString(stored.reportedSessionId, 'Stored RTC dead-link reportedSessionId');
        requireRtcDeadLinkReportId(stored.reportId, 'Stored RTC dead-link reportId');
        requireEpoch(stored.acceptedAtEpochMs, 'Stored RTC dead-link acceptedAtEpochMs');
        requireEpoch(stored.endsAtEpochMs, 'Stored RTC dead-link endsAtEpochMs');
        return {
            place,
            reporterPrincipalId,
            reporterSessionId: stored.reporterSessionId,
            reportedSessionId: stored.reportedSessionId,
            reportId: stored.reportId,
            acceptedAtEpochMs: stored.acceptedAtEpochMs,
            endsAtEpochMs: stored.endsAtEpochMs,
            reporterPresence: decodePresence(stored.reporterPresence, 'Stored RTC dead-link reporterPresence'),
            reportedPresence: decodePresence(stored.reportedPresence, 'Stored RTC dead-link reportedPresence'),
            replaced: stored.replaced === null ? null : decodeReplacedReport(stored.replaced),
            revision: entry.revision
        };
    }
    catch (error) {
        throw new RtcTopologyRepositoryInvariantCorruptionError(
            entry.key,
            error instanceof Error ? error.message : 'Stored RTC dead-link report is invalid'
        );
    }
}

function decodeReplacedReport(value: unknown): EndedRtcDeadLinkReport {
    const label = 'Stored RTC dead-link replaced report';
    const replaced = requireRecord(value, label);
    requireExactKeys(replaced, ENDED_REPORT_KEYS, label);
    requireString(replaced.reportedSessionId, `${label} reportedSessionId`);
    requireEpoch(replaced.endsAtEpochMs, `${label} endsAtEpochMs`);
    return { reportedSessionId: replaced.reportedSessionId, endsAtEpochMs: replaced.endsAtEpochMs };
}

function decodePresence(value: unknown, label: string): DeadLinkPlayerPresence {
    const presence = requireRecord(value, label);
    requireExactKeys(presence, PRESENCE_KEYS, label);
    requireString(presence.generationId, `${label} generationId`);
    requireEpoch(presence.generationVersion, `${label} generationVersion`);
    return { generationId: presence.generationId, generationVersion: presence.generationVersion };
}
