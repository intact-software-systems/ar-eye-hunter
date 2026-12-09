import { Either } from '@shared/resilience/Either.ts';
import { RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES, type RallarBlackBoxGeoLocation } from './distributed-run.ts';
import {
    RALLAR_BLACK_BOX_FLEET_REPORT_SCHEMA_VERSION,
    type ControlFleetAgentLabel,
    type ControlFleetAgentRunOutcome,
    type ControlFleetAggregateReport,
    type ControlFleetFailureSignature,
    type ControlFleetRegionSummary,
    type ControlFleetReportBundle,
    type ControlFleetReportsResponse,
    type ControlFleetRunReport,
    type ControlFleetTimingDistribution
} from './fleet-report.ts';
import type { RallarBlackBoxTestRecord } from './rallar-black-box-test-contracts.ts';

export const RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUES = 64;
export const RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH = 512;
export const RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES = 16 * 1_024 * 1_024;
export const RALLAR_BLACK_BOX_FLEET_REPORT_BUNDLE_MAX_BYTES = 48 * 1_024 * 1_024;

export type ControlFleetReportValidationIssueCode =
    | 'invalid-type'
    | 'invalid-value'
    | 'invalid-coordinate'
    | 'unsupported-schema-version'
    | 'duplicate-distributed-run-id'
    | 'bundle-run-id-mismatch'
    | 'missing-bundle-file'
    | 'unexpected-bundle-file'
    | 'bundle-file-too-large'
    | 'bundle-too-large';

export type ControlFleetReportValidationIssue = Readonly<{
    source: 'response' | 'report' | 'aggregate' | 'bundle';
    code: ControlFleetReportValidationIssueCode;
    path: string;
    message: string;
    distributedRunId?: string;
}>;

/** The retained issues of a refused decode, in deterministic order, and how many more the bound left out. */
export interface ControlFleetReportValidationSummary {
    readonly issues: readonly ControlFleetReportValidationIssue[];
    readonly omittedIssueCount: number;
}

/** A refused collection still carries the reports it accepted; every other source report is quarantined. */
export interface ControlFleetRunReportCollectionRefusal extends ControlFleetReportValidationSummary {
    readonly acceptedReports: readonly ControlFleetRunReport[];
    readonly sourceCount: number;
}

export interface ControlFleetReportsResponseRefusal extends ControlFleetRunReportCollectionRefusal {
    /** Undefined when the response held no aggregate object or its aggregate was refused. */
    readonly acceptedAggregate: ControlFleetAggregateReport | undefined;
}

type ValidationIssueInput =
    & Omit<ControlFleetReportValidationIssue, 'path' | 'message'>
    & Readonly<{
        path: string;
        message: string;
    }>;

type ValidationIssueCollector = Readonly<{
    add(issue: ValidationIssueInput): void;
    count(): number;
    finish(): ControlFleetReportValidationSummary;
}>;

/**
 * Where a decoder files its issues. A decoder files every refusal at its site and returns undefined; an optional
 * field also decodes to undefined when absent, so a composite decoder accepts only when its site's issue count is
 * unchanged.
 */
interface FleetDecodeSite {
    readonly path: string;
    readonly source: ControlFleetReportValidationIssue['source'];
    readonly collector: ValidationIssueCollector;
}

type FleetDecoder<Value> = (value: unknown, site: FleetDecodeSite) => Value | undefined;

interface FleetArrayContract<Item> {
    readonly arrayMessage: string;
    readonly decodeItem: FleetDecoder<Item>;
}

interface CoordinateAxis {
    readonly name: string;
    readonly bound: number;
}

type DecodedRunReports = Pick<ControlFleetRunReportCollectionRefusal, 'acceptedReports' | 'sourceCount'>;

const FLEET_REPORT_BUNDLE_FILE_NAMES = [
    'fleet-report.json',
    'summary.md',
    'agent-results.csv',
    'failure-signatures.csv'
] as const;

const FLEET_REPORT_BUNDLE_FILE_NAME_SET = new Set<string>(FLEET_REPORT_BUNDLE_FILE_NAMES);

const FLEET_AGENT_STATES = new Set([
    'passed',
    'failed',
    'missing',
    'running',
    'cancelled',
    'timed-out',
    'unknown'
]);

const FLEET_FAILURE_CATEGORIES = new Set([
    'targeting',
    'readiness',
    'barrier',
    'command',
    'diagnostic',
    'runtime',
    'unknown'
]);

const DISTRIBUTED_RUN_STATES = new Set<string>(
    RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES
);

const AGENT_COUNT_KEYS = [
    'commandCount',
    'failedCommandCount',
    'resultCount',
    'eventCount',
    'diagnosticCount',
    'reconnectCount'
] as const;

const AGENT_LABEL_TEXT_KEYS = [
    'region',
    'provider',
    'datacenter',
    'hostId',
    'agentPoolId',
    'deploymentId',
    'browserName',
    'browserVersion',
    'os'
] as const;

const REPORT_SUMMARY_COUNT_KEYS = [
    'agents',
    'regions',
    'passed',
    'failed',
    'missing',
    'flaky',
    'stale',
    'failureGroups'
] as const;

const AGGREGATE_COUNT_KEYS = [
    'generatedAtEpochMs',
    'reportCount',
    'runCount',
    'agentCount',
    'regionCount',
    'staleAgentCount',
    'flakyAgentCount',
    'failureGroupCount'
] as const;

const FAILURE_SIGNATURE_TEXT_KEYS = [
    'signatureId',
    'title',
    'normalizedMessage',
    'likelyCause',
    'nextAction'
] as const;

const FAILURE_SIGNATURE_OPTIONAL_TEXT_KEYS = [
    'code',
    'recipeId',
    'commandKind',
    'diagnosticTypeId',
    'transport'
] as const;

const LATITUDE: CoordinateAxis = { name: 'Latitude', bound: 90 };
const LONGITUDE: CoordinateAxis = { name: 'Longitude', bound: 180 };

const STRING_ARRAY: FleetArrayContract<string> = {
    arrayMessage: 'Value must be an array of strings.',
    decodeItem: decodeArrayEntryString
};

const AGENT_ARRAY: FleetArrayContract<ControlFleetAgentRunOutcome> = {
    arrayMessage: 'Fleet report agents must be an array.',
    decodeItem: decodeAgent
};

const REGION_ARRAY: FleetArrayContract<ControlFleetRegionSummary> = {
    arrayMessage: 'Fleet regions must be an array.',
    decodeItem: decodeRegion
};

const FAILURE_SIGNATURE_ARRAY: FleetArrayContract<ControlFleetFailureSignature> = {
    arrayMessage: 'Fleet failure signatures must be an array.',
    decodeItem: decodeFailureSignature
};

export function decodeControlFleetRunReport(
    value: unknown
): Either<ControlFleetReportValidationSummary, ControlFleetRunReport> {
    const collector = createValidationIssueCollector();
    const report = decodeRunReport(value, {
        path: '$',
        source: 'report',
        collector: collectorForDistributedRun(
            collector,
            decodeCandidateDistributedRunId(value)
        )
    });
    return report === undefined
        ? Either.ofLeft(collector.finish())
        : Either.ofRight(report);
}

export function decodeControlFleetReportsResponse(
    value: unknown
): Either<ControlFleetReportsResponseRefusal, ControlFleetReportsResponse> {
    const collector = createValidationIssueCollector();
    const record = decodeFleetRecord(
        value,
        { path: '$', source: 'response', collector },
        'Fleet reports response must be an object.'
    );
    const aggregate = record === undefined ? undefined : decodeAggregateReport(
        record.aggregate,
        { path: '$.aggregate', source: 'aggregate', collector }
    );
    const decoded = record === undefined
        ? { acceptedReports: [], sourceCount: 0 }
        : decodeRunReports(record.reports, collector);
    return aggregate !== undefined && collector.count() === 0
        ? Either.ofRight({ reports: decoded.acceptedReports, aggregate })
        : Either.ofLeft({ ...decoded, acceptedAggregate: aggregate, ...collector.finish() });
}

export function decodeControlFleetRunReportCollection(
    value: unknown
): Either<ControlFleetRunReportCollectionRefusal, readonly ControlFleetRunReport[]> {
    const collector = createValidationIssueCollector();
    const decoded = decodeRunReports(value, collector);
    return collector.count() === 0
        ? Either.ofRight(decoded.acceptedReports)
        : Either.ofLeft({ ...decoded, ...collector.finish() });
}

export function decodeControlFleetReportBundle(
    value: unknown,
    requestedDistributedRunId: string
): Either<ControlFleetReportValidationSummary, ControlFleetReportBundle> {
    const collector = createValidationIssueCollector();
    const bundle = decodeBundle(value, requestedDistributedRunId, {
        path: '$',
        source: 'bundle',
        collector
    });
    return bundle === undefined
        ? Either.ofLeft(collector.finish())
        : Either.ofRight(bundle);
}

function decodeRunReports(
    value: unknown,
    collector: ValidationIssueCollector
): DecodedRunReports {
    if (!Array.isArray(value)) {
        collector.add({
            source: 'response',
            code: 'invalid-type',
            path: '$.reports',
            message: 'Fleet reports must be an array.'
        });
        return { acceptedReports: [], sourceCount: 0 };
    }
    const candidateIds = value.map((candidate) => decodeCandidateDistributedRunId(candidate));
    const duplicateCounts = computeDuplicateRunIdCounts(candidateIds);
    for (const [distributedRunId, count] of duplicateCounts) {
        collector.add(toDuplicateRunIdIssue(distributedRunId, count));
    }
    const acceptedReports = value
        .map((candidate, index) => decodeRunReport(candidate, collectionReportSite(collector, candidateIds[index])))
        .filter((report): report is ControlFleetRunReport =>
            report !== undefined && !duplicateCounts.has(report.distributedRunId)
        )
        .sort(compareFleetReports);
    return { acceptedReports, sourceCount: value.length };
}

function decodeRunReport(value: unknown, site: FleetDecodeSite): ControlFleetRunReport | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet run report must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    decodeFleetSchemaVersion(record.fleetReportSchemaVersion, fieldSite(site, 'fleetReportSchemaVersion'));
    decodeNonEmptyString(record.distributedRunId, fieldSite(site, 'distributedRunId'));
    decodeNonEmptyString(record.controlRunId, fieldSite(site, 'controlRunId'));
    decodeNonNegativeInteger(record.generatedAtEpochMs, fieldSite(site, 'generatedAtEpochMs'));
    decodeEnumString(record.state, DISTRIBUTED_RUN_STATES, fieldSite(site, 'state'));
    decodeBoolean(record.ok, fieldSite(site, 'ok'));
    decodeGroup(record.group, fieldSite(site, 'group'));
    decodeStringArray(record.recipeIds, fieldSite(site, 'recipeIds'));
    decodeOptionalNumber(record.runDurationMs, fieldSite(site, 'runDurationMs'));
    decodeReportSummary(record.summary, fieldSite(site, 'summary'));
    decodeReportTiming(record.timing, fieldSite(site, 'timing'));
    const agents = decodeFleetArray(record.agents, fieldSite(site, 'agents'), AGENT_ARRAY);
    decodeFleetArray(record.regions, fieldSite(site, 'regions'), REGION_ARRAY);
    decodeFleetArray(record.failureSignatures, fieldSite(site, 'failureSignatures'), FAILURE_SIGNATURE_ARRAY);
    decodeArtifactRefs(record.artifactRefs, fieldSite(site, 'artifactRefs'));
    return site.collector.count() === issueCountBefore && agents !== undefined
        ? { ...record, agents } as ControlFleetRunReport
        : undefined;
}

function decodeAggregateReport(value: unknown, site: FleetDecodeSite): ControlFleetAggregateReport | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet aggregate report must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    for (const key of AGGREGATE_COUNT_KEYS) {
        decodeNonNegativeInteger(record[key], fieldSite(site, key));
    }
    decodeFiniteNumber(record.passRate, fieldSite(site, 'passRate'));
    const timingSite = fieldSite(site, 'timing');
    const timing = decodeFleetRecord(record.timing, timingSite, 'Aggregate timing must be an object.');
    if (timing !== undefined) {
        decodeTimingDistribution(timing.runs, fieldSite(timingSite, 'runs'));
        decodeTimingDistribution(timing.commands, fieldSite(timingSite, 'commands'));
    }
    decodeFleetArray(record.regions, fieldSite(site, 'regions'), REGION_ARRAY);
    decodeFleetArray(record.failureSignatures, fieldSite(site, 'failureSignatures'), FAILURE_SIGNATURE_ARRAY);
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetAggregateReport
        : undefined;
}

function decodeAgent(value: unknown, site: FleetDecodeSite): ControlFleetAgentRunOutcome | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet agent outcome must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    const agentId = decodeNonEmptyString(record.agentId, fieldSite(site, 'agentId'));
    const label = decodeAgentLabel(record.label, agentId, fieldSite(site, 'label'));
    decodeEnumString(record.state, FLEET_AGENT_STATES, fieldSite(site, 'state'));
    for (const key of ['ok', 'missing', 'flaky', 'stale'] as const) {
        decodeBoolean(record[key], fieldSite(site, key));
    }
    for (const key of AGENT_COUNT_KEYS) {
        decodeNonNegativeInteger(record[key], fieldSite(site, key));
    }
    decodeOptionalNumber(record.durationMs, fieldSite(site, 'durationMs'));
    decodeOptionalNonNegativeInteger(record.lastHeartbeatAtEpochMs, fieldSite(site, 'lastHeartbeatAtEpochMs'));
    decodeStringArray(record.failureSignatureIds, fieldSite(site, 'failureSignatureIds'));
    return site.collector.count() === issueCountBefore && label !== undefined
        ? { ...record, label } as ControlFleetAgentRunOutcome
        : undefined;
}

/** A legacy label without its own agentId takes the outer agentId; an accepted label never names another agent. */
function decodeAgentLabel(
    value: unknown,
    outerAgentId: string | undefined,
    site: FleetDecodeSite
): ControlFleetAgentLabel | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet agent label must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    if (record.agentId !== undefined) {
        decodeLabelAgentId(record.agentId, outerAgentId, fieldSite(site, 'agentId'));
    }
    for (const key of AGENT_LABEL_TEXT_KEYS) {
        decodeOptionalString(record[key], fieldSite(site, key));
    }
    if (record.tags !== undefined) {
        decodeStringArray(record.tags, fieldSite(site, 'tags'));
    }
    if (record.location !== undefined) {
        decodeLocation(record.location, fieldSite(site, 'location'));
    }
    return site.collector.count() === issueCountBefore && outerAgentId !== undefined
        ? { ...record, agentId: outerAgentId } as ControlFleetAgentLabel
        : undefined;
}

function decodeLabelAgentId(
    value: unknown,
    outerAgentId: string | undefined,
    site: FleetDecodeSite
): string | undefined {
    const agentId = decodeNonEmptyString(value, site);
    if (agentId !== undefined && outerAgentId !== undefined && agentId !== outerAgentId) {
        addIssue(site, 'invalid-value', 'Fleet agent label agentId must match the outer agentId.');
        return undefined;
    }
    return agentId;
}

function decodeLocation(value: unknown, site: FleetDecodeSite): RallarBlackBoxGeoLocation | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet agent location must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const latitude = decodeCoordinate(record.latitude, LATITUDE, fieldSite(site, 'latitude'));
    const longitude = decodeCoordinate(record.longitude, LONGITUDE, fieldSite(site, 'longitude'));
    const label = decodeOptionalString(record.label, fieldSite(site, 'label'));
    const precision = decodeLocationPrecision(record.precision, fieldSite(site, 'precision'));
    const labelAccepted = record.label === undefined || label !== undefined;
    return latitude !== undefined && longitude !== undefined && labelAccepted && precision !== undefined
        ? { latitude, longitude, ...(label === undefined ? {} : { label }), precision }
        : undefined;
}

function decodeLocationPrecision(
    value: unknown,
    site: FleetDecodeSite
): RallarBlackBoxGeoLocation['precision'] | undefined {
    if (value === 'exact' || value === 'approximate') {
        return value;
    }
    addIssue(site, 'invalid-value', 'Location precision must be exact or approximate.');
    return undefined;
}

function decodeCoordinate(value: unknown, axis: CoordinateAxis, site: FleetDecodeSite): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= axis.bound) {
        return value;
    }
    addIssue(
        site,
        'invalid-coordinate',
        `${axis.name} must be a finite number from -${axis.bound} through ${axis.bound}.`
    );
    return undefined;
}

function decodeGroup(value: unknown, site: FleetDecodeSite): ControlFleetRunReport['group'] | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet report group must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    for (const key of ['applicationId', 'workspaceId', 'groupId'] as const) {
        decodeNonEmptyString(record[key], fieldSite(site, key));
    }
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetRunReport['group']
        : undefined;
}

function decodeReportSummary(value: unknown, site: FleetDecodeSite): ControlFleetRunReport['summary'] | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet report summary must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    for (const key of REPORT_SUMMARY_COUNT_KEYS) {
        decodeNonNegativeInteger(record[key], fieldSite(site, key));
    }
    decodeFiniteNumber(record.passRate, fieldSite(site, 'passRate'));
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetRunReport['summary']
        : undefined;
}

function decodeReportTiming(value: unknown, site: FleetDecodeSite): ControlFleetRunReport['timing'] | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet report timing must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const run = decodeTimingDistribution(record.run, fieldSite(site, 'run'));
    const commands = decodeTimingDistribution(record.commands, fieldSite(site, 'commands'));
    return run !== undefined && commands !== undefined
        ? record as ControlFleetRunReport['timing']
        : undefined;
}

function decodeTimingDistribution(
    value: unknown,
    site: FleetDecodeSite
): ControlFleetTimingDistribution | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet timing distribution must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    decodeNonNegativeInteger(record.count, fieldSite(site, 'count'));
    for (const key of ['minMs', 'p50Ms', 'p90Ms', 'p95Ms', 'maxMs'] as const) {
        decodeOptionalNumber(record[key], fieldSite(site, key));
    }
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetTimingDistribution
        : undefined;
}

function decodeRegion(value: unknown, site: FleetDecodeSite): ControlFleetRegionSummary | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet region summary must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    decodeNonEmptyString(record.region, fieldSite(site, 'region'));
    decodeOptionalString(record.provider, fieldSite(site, 'provider'));
    for (const key of ['agentCount', 'passed', 'failed', 'missing', 'flaky', 'stale'] as const) {
        decodeNonNegativeInteger(record[key], fieldSite(site, key));
    }
    decodeFiniteNumber(record.passRate, fieldSite(site, 'passRate'));
    decodeTimingDistribution(record.timing, fieldSite(site, 'timing'));
    decodeOptionalString(record.dominantFailureSignatureId, fieldSite(site, 'dominantFailureSignatureId'));
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetRegionSummary
        : undefined;
}

function decodeFailureSignature(value: unknown, site: FleetDecodeSite): ControlFleetFailureSignature | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet failure signature must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    for (const key of FAILURE_SIGNATURE_TEXT_KEYS) {
        decodeNonEmptyString(record[key], fieldSite(site, key));
    }
    decodeEnumString(record.category, FLEET_FAILURE_CATEGORIES, fieldSite(site, 'category'));
    for (const key of FAILURE_SIGNATURE_OPTIONAL_TEXT_KEYS) {
        decodeOptionalString(record[key], fieldSite(site, key));
    }
    decodeNonNegativeInteger(record.count, fieldSite(site, 'count'));
    decodeOptionalNonNegativeInteger(record.firstSeenAtEpochMs, fieldSite(site, 'firstSeenAtEpochMs'));
    decodeOptionalNonNegativeInteger(record.lastSeenAtEpochMs, fieldSite(site, 'lastSeenAtEpochMs'));
    for (const key of ['affectedAgents', 'affectedRegions', 'affectedRuns'] as const) {
        decodeStringArray(record[key], fieldSite(site, key));
    }
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetFailureSignature
        : undefined;
}

function decodeArtifactRefs(value: unknown, site: FleetDecodeSite): ControlFleetRunReport['artifactRefs'] | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet artifact references must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    for (const key of ['distributedRun', 'controlRun', 'fleetReport'] as const) {
        decodeNonEmptyString(record[key], fieldSite(site, key));
    }
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetRunReport['artifactRefs']
        : undefined;
}

function decodeBundle(
    value: unknown,
    requestedDistributedRunId: string,
    site: FleetDecodeSite
): ControlFleetReportBundle | undefined {
    const record = decodeFleetRecord(value, site, 'Fleet report bundle must be an object.');
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    decodeFleetSchemaVersion(record.fleetReportSchemaVersion, fieldSite(site, 'fleetReportSchemaVersion'));
    decodeBundleRunId(record.distributedRunId, requestedDistributedRunId, fieldSite(site, 'distributedRunId'));
    decodeNonNegativeInteger(record.generatedAtEpochMs, fieldSite(site, 'generatedAtEpochMs'));
    const filesSite = fieldSite(site, 'files');
    for (const issue of validateBundleFileSizes(decodeBundleFileTexts(record.files, filesSite), filesSite)) {
        site.collector.add(issue);
    }
    return site.collector.count() === issueCountBefore
        ? record as ControlFleetReportBundle
        : undefined;
}

function decodeBundleRunId(
    value: unknown,
    requestedDistributedRunId: string,
    site: FleetDecodeSite
): string | undefined {
    const distributedRunId = decodeNonEmptyString(value, site);
    if (distributedRunId === undefined || distributedRunId === requestedDistributedRunId) {
        return distributedRunId;
    }
    site.collector.add({
        source: site.source,
        code: 'bundle-run-id-mismatch',
        path: site.path,
        message: `Bundle distributedRunId ${JSON.stringify(distributedRunId)} does not match requested run ${
            JSON.stringify(requestedDistributedRunId)
        }.`,
        distributedRunId
    });
    return undefined;
}

/** The texts of the contract files that decoded; the size limits apply to these even when another file is refused. */
function decodeBundleFileTexts(value: unknown, site: FleetDecodeSite): ReadonlyMap<string, string> {
    const texts = new Map<string, string>();
    const files = decodeFleetRecord(value, site, 'Bundle files must be an object.');
    if (files === undefined) {
        return texts;
    }
    for (const fileName of FLEET_REPORT_BUNDLE_FILE_NAMES) {
        const fileSite = bundleFileSite(site, fileName);
        if (!Object.hasOwn(files, fileName)) {
            addIssue(fileSite, 'missing-bundle-file', `Bundle is missing required file ${JSON.stringify(fileName)}.`);
            continue;
        }
        const text = files[fileName];
        if (typeof text !== 'string') {
            addIssue(fileSite, 'invalid-type', `Bundle file ${JSON.stringify(fileName)} must be text.`);
            continue;
        }
        texts.set(fileName, text);
    }
    for (const fileName of Object.keys(files).filter((name) => !FLEET_REPORT_BUNDLE_FILE_NAME_SET.has(name))) {
        addIssue(
            bundleFileSite(site, fileName),
            'unexpected-bundle-file',
            `Bundle contains unexpected file ${JSON.stringify(fileName)}.`
        );
    }
    return texts;
}

function validateBundleFileSizes(
    texts: ReadonlyMap<string, string>,
    site: FleetDecodeSite
): readonly ValidationIssueInput[] {
    const issues: ValidationIssueInput[] = [];
    let totalBytes = 0;
    for (const [fileName, text] of texts) {
        const fileBytes = new TextEncoder().encode(text).byteLength;
        totalBytes += fileBytes;
        if (fileBytes > RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES) {
            issues.push({
                source: site.source,
                code: 'bundle-file-too-large',
                path: bundleFileSite(site, fileName).path,
                message: `Bundle file ${
                    JSON.stringify(fileName)
                } is ${fileBytes} UTF-8 bytes; the limit is ${RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES}.`
            });
        }
    }
    if (totalBytes > RALLAR_BLACK_BOX_FLEET_REPORT_BUNDLE_MAX_BYTES) {
        issues.push({
            source: site.source,
            code: 'bundle-too-large',
            path: site.path,
            message:
                `Bundle files total ${totalBytes} UTF-8 bytes; the limit is ${RALLAR_BLACK_BOX_FLEET_REPORT_BUNDLE_MAX_BYTES}.`
        });
    }
    return issues;
}

function decodeFleetArray<Item>(
    value: unknown,
    site: FleetDecodeSite,
    contract: FleetArrayContract<Item>
): readonly Item[] | undefined {
    if (!Array.isArray(value)) {
        addIssue(site, 'invalid-type', contract.arrayMessage);
        return undefined;
    }
    const items: Item[] = [];
    let accepted = true;
    for (let index = 0; index < value.length; index += 1) {
        const item = contract.decodeItem(value[index], itemSite(site, index));
        if (item === undefined) {
            accepted = false;
        }
        else {
            items.push(item);
        }
    }
    return accepted ? items : undefined;
}

function decodeStringArray(value: unknown, site: FleetDecodeSite): readonly string[] | undefined {
    return decodeFleetArray(value, site, STRING_ARRAY);
}

function decodeArrayEntryString(value: unknown, site: FleetDecodeSite): string | undefined {
    if (typeof value === 'string') {
        return value;
    }
    addIssue(site, 'invalid-type', 'Array entry must be a string.');
    return undefined;
}

function decodeFleetRecord(
    value: unknown,
    site: FleetDecodeSite,
    message: string
): RallarBlackBoxTestRecord | undefined {
    if (isFleetRecord(value)) {
        return value;
    }
    addIssue(site, 'invalid-type', message);
    return undefined;
}

function decodeFleetSchemaVersion(
    value: unknown,
    site: FleetDecodeSite
): typeof RALLAR_BLACK_BOX_FLEET_REPORT_SCHEMA_VERSION | undefined {
    if (value === RALLAR_BLACK_BOX_FLEET_REPORT_SCHEMA_VERSION) {
        return value;
    }
    addIssue(
        site,
        'unsupported-schema-version',
        `Fleet report schema version must be ${RALLAR_BLACK_BOX_FLEET_REPORT_SCHEMA_VERSION}.`
    );
    return undefined;
}

function decodeEnumString(
    value: unknown,
    allowed: ReadonlySet<string>,
    site: FleetDecodeSite
): string | undefined {
    if (typeof value === 'string' && allowed.has(value)) {
        return value;
    }
    addIssue(site, 'invalid-value', 'Value is not one of the supported strings.');
    return undefined;
}

function decodeNonEmptyString(value: unknown, site: FleetDecodeSite): string | undefined {
    if (typeof value === 'string' && value.trim().length > 0) {
        return value;
    }
    addIssue(site, typeof value === 'string' ? 'invalid-value' : 'invalid-type', 'Value must be a non-empty string.');
    return undefined;
}

function decodeOptionalString(value: unknown, site: FleetDecodeSite): string | undefined {
    if (value === undefined || typeof value === 'string') {
        return value;
    }
    addIssue(site, 'invalid-type', 'Optional value must be a string when present.');
    return undefined;
}

function decodeBoolean(value: unknown, site: FleetDecodeSite): boolean | undefined {
    if (typeof value === 'boolean') {
        return value;
    }
    addIssue(site, 'invalid-type', 'Value must be a boolean.');
    return undefined;
}

function decodeFiniteNumber(value: unknown, site: FleetDecodeSite): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    addIssue(site, typeof value === 'number' ? 'invalid-value' : 'invalid-type', 'Value must be a finite number.');
    return undefined;
}

function decodeOptionalNumber(value: unknown, site: FleetDecodeSite): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    addIssue(
        site,
        typeof value === 'number' ? 'invalid-value' : 'invalid-type',
        'Optional value must be a finite number when present.'
    );
    return undefined;
}

function decodeNonNegativeInteger(value: unknown, site: FleetDecodeSite): number | undefined {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
        return value;
    }
    addIssue(
        site,
        typeof value === 'number' ? 'invalid-value' : 'invalid-type',
        'Value must be a non-negative safe integer.'
    );
    return undefined;
}

function decodeOptionalNonNegativeInteger(value: unknown, site: FleetDecodeSite): number | undefined {
    return value === undefined ? undefined : decodeNonNegativeInteger(value, site);
}

function decodeCandidateDistributedRunId(value: unknown): string | undefined {
    if (!isFleetRecord(value)) {
        return undefined;
    }
    const distributedRunId = value.distributedRunId;
    return typeof distributedRunId === 'string' && distributedRunId.trim().length > 0
        ? distributedRunId
        : undefined;
}

function isFleetRecord(value: unknown): value is RallarBlackBoxTestRecord {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function computeDuplicateRunIdCounts(
    candidateIds: readonly (string | undefined)[]
): ReadonlyMap<string, number> {
    const counts = new Map<string, number>();
    for (const distributedRunId of candidateIds) {
        if (distributedRunId !== undefined) {
            counts.set(distributedRunId, (counts.get(distributedRunId) ?? 0) + 1);
        }
    }
    return new Map([...counts].filter(([, count]) => count >= 2));
}

function toDuplicateRunIdIssue(distributedRunId: string, count: number): ValidationIssueInput {
    return {
        source: 'report',
        code: 'duplicate-distributed-run-id',
        path: collectionReportPath(distributedRunId),
        message: `Every report for the duplicated distributedRunId was quarantined (${count} reports).`,
        distributedRunId
    };
}

function fieldSite(site: FleetDecodeSite, key: string): FleetDecodeSite {
    return { ...site, path: `${site.path}.${key}` };
}

function itemSite(site: FleetDecodeSite, index: number): FleetDecodeSite {
    return { ...site, path: `${site.path}[${index}]` };
}

function bundleFileSite(site: FleetDecodeSite, fileName: string): FleetDecodeSite {
    return { ...site, path: `${site.path}[${JSON.stringify(fileName)}]` };
}

function collectionReportSite(
    collector: ValidationIssueCollector,
    distributedRunId: string | undefined
): FleetDecodeSite {
    return {
        path: collectionReportPath(distributedRunId),
        source: 'report',
        collector: collectorForDistributedRun(collector, distributedRunId)
    };
}

function collectionReportPath(distributedRunId: string | undefined): string {
    return distributedRunId === undefined
        ? '$.reports[unidentified]'
        : `$.reports[distributedRunId=${JSON.stringify(distributedRunId)}]`;
}

function addIssue(
    site: FleetDecodeSite,
    code: ControlFleetReportValidationIssueCode,
    message: string
): void {
    site.collector.add({ source: site.source, code, path: site.path, message });
}

function createValidationIssueCollector(): ValidationIssueCollector {
    let totalIssueCount = 0;
    const retained: ControlFleetReportValidationIssue[] = [];
    return {
        add(input) {
            totalIssueCount += 1;
            retained.push({
                ...input,
                path: boundedIssueText(input.path),
                message: boundedIssueText(input.message),
                distributedRunId: input.distributedRunId === undefined
                    ? undefined
                    : boundedIssueText(input.distributedRunId)
            });
            retained.sort(compareValidationIssues);
            if (
                retained.length >
                    RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUES
            ) {
                retained.pop();
            }
        },
        count() {
            return totalIssueCount;
        },
        finish() {
            return {
                issues: retained,
                omittedIssueCount: totalIssueCount - retained.length
            };
        }
    };
}

function collectorForDistributedRun(
    collector: ValidationIssueCollector,
    distributedRunId: string | undefined
): ValidationIssueCollector {
    if (distributedRunId === undefined) {
        return collector;
    }
    return {
        add: (issue) =>
            collector.add({
                ...issue,
                distributedRunId: issue.distributedRunId ?? distributedRunId
            }),
        count: collector.count,
        finish: collector.finish
    };
}

function boundedIssueText(value: string): string {
    if (
        value.length <=
            RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH
    ) {
        return value;
    }
    return `${
        value.slice(
            0,
            RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH - 1
        )
    }…`;
}

function compareValidationIssues(
    left: ControlFleetReportValidationIssue,
    right: ControlFleetReportValidationIssue
): number {
    return compareText(left.code, right.code) ||
        compareText(left.path, right.path) ||
        compareText(left.message, right.message) ||
        compareText(left.source, right.source) ||
        compareText(left.distributedRunId ?? '', right.distributedRunId ?? '');
}

function compareFleetReports(
    left: ControlFleetRunReport,
    right: ControlFleetRunReport
): number {
    return right.generatedAtEpochMs - left.generatedAtEpochMs ||
        compareText(left.distributedRunId, right.distributedRunId);
}

function compareText(left: string, right: string): number {
    if (left < right) {
        return -1;
    }
    if (left > right) {
        return 1;
    }
    return 0;
}
