import type { ControlServerSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import type { FleetWorkspaceReportEvidence } from './fleet-workspace-model.ts';
import { decodeFleetWorkspaceReportEvidence } from './fleet-workspace-model.ts';

export type FleetReportEvidenceCacheResult = Readonly<{
    evidence: FleetWorkspaceReportEvidence;
    revision: object;
}>;

export type FleetReportEvidenceCache = Readonly<{
    get(rawReports: ControlServerSnapshot['fleetReports']): FleetReportEvidenceCacheResult;
}>;

type CacheEntry = Readonly<{
    key: string;
    result: FleetReportEvidenceCacheResult;
}>;

/** Keeps one validated/indexed Fleet collection without retaining raw input. */
export function createFleetReportEvidenceCache(): FleetReportEvidenceCache {
    let entry: CacheEntry | undefined;
    return Object.freeze({
        get(rawReports) {
            const key = decodeFleetReportRevisionKey(rawReports);
            if (key !== undefined && entry?.key === key) {
                return entry.result;
            }
            const evidence = decodeFleetWorkspaceReportEvidence(rawReports);
            const result = Object.freeze({
                evidence,
                revision: Object.freeze(Object.create(null)) as object
            });
            entry = key !== undefined && evidence.decoded?.left === undefined
                ? { key, result }
                : undefined;
            return result;
        }
    });
}

/** The snapshot's declared report type is a claim from the wire, so the key reads each revision field defensively. */
function decodeFleetReportRevisionKey(rawReports: unknown): string | undefined {
    if (rawReports === undefined) {
        return '["fleet-reports","absent"]';
    }
    if (!Array.isArray(rawReports)) {
        return undefined;
    }
    const revisions = [];
    for (const candidate of rawReports) {
        if (!isJsonRecordValue(candidate)) {
            return undefined;
        }
        const { distributedRunId, fleetReportSchemaVersion, generatedAtEpochMs } = candidate;
        if (
            typeof distributedRunId !== 'string' ||
            typeof generatedAtEpochMs !== 'number' ||
            !Number.isSafeInteger(generatedAtEpochMs)
        ) {
            return undefined;
        }
        revisions.push([fleetReportSchemaVersion, distributedRunId, generatedAtEpochMs]);
    }
    return JSON.stringify(['fleet-reports', revisions]);
}
