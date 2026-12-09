import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import type { FleetWorkspaceReportEvidence } from './fleet-workspace-model.ts';
import { decodeFleetWorkspaceReportEvidence } from './fleet-workspace-model.ts';

export type FleetReportEvidenceCacheResult = Readonly<{
    evidence: FleetWorkspaceReportEvidence;
    revision: object;
}>;

/** Decodes a snapshot's Fleet report collection, which the snapshot types only as a claim from the wire. */
export type FleetReportEvidenceDecoder = (rawReports: unknown) => FleetReportEvidenceCacheResult;

export type FleetReportEvidenceCache = Readonly<{
    decode: FleetReportEvidenceDecoder;
}>;

/** What identifies one revision of one report: its schema version, distributedRunId, and generation time. */
type FleetReportRevision = readonly [number, string, number];

type CacheEntry = Readonly<{
    key: string;
    result: FleetReportEvidenceCacheResult;
}>;

const ABSENT_FLEET_REPORTS_KEY = '["fleet-reports","absent"]';

/** Keeps one validated/indexed Fleet collection without retaining raw input. */
export function createFleetReportEvidenceCache(): FleetReportEvidenceCache {
    let entry: CacheEntry | undefined;
    return Object.freeze({
        decode(rawReports) {
            const revisions = rawReports === undefined ? undefined : decodeFleetReportRevisions(rawReports);
            const key = rawReports === undefined
                ? ABSENT_FLEET_REPORTS_KEY
                : revisions && toFleetReportRevisionKey(revisions);
            if (key !== undefined && entry?.key === key) {
                return entry.result;
            }
            const evidence = decodeFleetWorkspaceReportEvidence(rawReports);
            const result = Object.freeze({
                evidence,
                revision: Object.freeze(Object.create(null)) as object
            });
            const accepted = evidence.collection === 'absent' || evidence.decoded.left === undefined;
            entry = key !== undefined && accepted ? { key, result } : undefined;
            return result;
        }
    });
}

/** The revision of every report, or undefined when any candidate lacks one and so cannot be cached. */
function decodeFleetReportRevisions(rawReports: unknown): readonly FleetReportRevision[] | undefined {
    if (!Array.isArray(rawReports)) {
        return undefined;
    }
    const revisions: FleetReportRevision[] = [];
    for (const candidate of rawReports) {
        if (!isJsonRecordValue(candidate)) {
            return undefined;
        }
        const { distributedRunId, fleetReportSchemaVersion, generatedAtEpochMs } = candidate;
        if (
            typeof fleetReportSchemaVersion !== 'number' ||
            typeof distributedRunId !== 'string' ||
            typeof generatedAtEpochMs !== 'number' ||
            !Number.isSafeInteger(generatedAtEpochMs)
        ) {
            return undefined;
        }
        revisions.push([fleetReportSchemaVersion, distributedRunId, generatedAtEpochMs]);
    }
    return revisions;
}

function toFleetReportRevisionKey(revisions: readonly FleetReportRevision[]): string {
    return JSON.stringify(['fleet-reports', revisions]);
}
