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
    TimedRtcDeadLinkReport
} from '../planning/dead-link/resolve-dead-link-reports-in-force.ts';

export const RTC_DEAD_LINK_REPORTS_NAMESPACE = 'rtc-topology:dead-link-reports';

/** The places one user has in one room, over all sessions. */
export const RTC_DEAD_LINK_REPORT_PLACES = [1, 2, 3] as const;

/** A report in one of its user's places in the room. The row is the place: it is free when the row has ended. */
export interface StoredRtcDeadLinkReport extends TimedRtcDeadLinkReport {
    readonly place: number;
    readonly reportId: string;
}

const STORED_REPORT_KEYS = [
    'reporterSessionId',
    'reportedSessionId',
    'reportId',
    'acceptedAtEpochMs',
    'endsAtEpochMs',
    'reporterPresence',
    'reportedPresence'
] as const satisfies readonly (keyof StoredRtcDeadLinkReport)[];

const PRESENCE_KEYS = [
    'generationId',
    'generationVersion'
] as const satisfies readonly (keyof DeadLinkPlayerPresence)[];

/** The prefix of the keys of every report in a room. */
export function toRtcDeadLinkReportsKeyPrefix(groupRef: GroupRef): string {
    return `${groupStateGroupStorageKey(groupRef)}:`;
}

/** The prefix of the keys of every place a user has in a room. */
export function toRtcDeadLinkReportPlacesKeyPrefix(groupRef: GroupRef, reporterPrincipalId: string): string {
    return `${groupStateChildStorageKey(groupRef, 'principal', reporterPrincipalId)}:`;
}

/** Inserts into the place only while no report that still counts holds it; a lost race is a conflict. */
export function computeRtcDeadLinkReportWrite(
    groupRef: GroupRef,
    report: StoredRtcDeadLinkReport
): RuntimeStateConditionalWrite {
    const { place, reporterPrincipalId, ...stored } = report;
    return computeRuntimeStateConditionalWrite({
        operation: 'insert',
        namespace: RTC_DEAD_LINK_REPORTS_NAMESPACE,
        key: groupStateChildStorageKey(groupRef, 'principal', reporterPrincipalId) +
            groupStateChildStorageKeySuffix('place', String(place)),
        value: JSON.stringify(stored),
        expireAtTimestamp: report.endsAtEpochMs
    });
}

export function decodeStoredRtcDeadLinkReport(
    entry: Pick<RuntimeStateEntry, 'key' | 'value'>
): StoredRtcDeadLinkReport {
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
            reportedPresence: decodePresence(stored.reportedPresence, 'Stored RTC dead-link reportedPresence')
        };
    }
    catch (error) {
        throw new RtcTopologyRepositoryInvariantCorruptionError(
            entry.key,
            error instanceof Error ? error.message : 'Stored RTC dead-link report is invalid'
        );
    }
}

function decodePresence(value: unknown, label: string): DeadLinkPlayerPresence {
    const presence = requireRecord(value, label);
    requireExactKeys(presence, PRESENCE_KEYS, label);
    requireString(presence.generationId, `${label} generationId`);
    requireEpoch(presence.generationVersion, `${label} generationVersion`);
    return { generationId: presence.generationId, generationVersion: presence.generationVersion };
}
