import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { Either } from '@shared/resilience/Either.ts';
import { RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES, type RallarBlackBoxGeoLocation } from './distributed-run.ts';
import {
    RALLAR_BLACK_BOX_FLEET_REPORT_SCHEMA_VERSION,
    type ControlFleetAgentLabel,
    type ControlFleetAgentRunOutcome,
    type ControlFleetAgentState,
    type ControlFleetAggregateReport,
    type ControlFleetFailureSignature,
    type ControlFleetRegionSummary,
    type ControlFleetReportBundle,
    type ControlFleetReportFiles,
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

type ValidationIssueCollector = Readonly<{
    add(issue: ControlFleetReportValidationIssue): void;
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

/** One decoder per field of Value; an optional field's decoder returns undefined, filing nothing, when it is absent. */
type FleetFieldDecoders<Value> = { readonly [Key in keyof Value]-?: FleetDecoder<Value[Key]>; };

/** The values a Fleet field decodes to. */
type DecodedFleetField = string | number | boolean | object;

/** An object whose every field decodes to a DecodedFleetField, or is an absent optional field. */
type DecodedFleetObject<Value> = { readonly [Key in keyof Value]: DecodedFleetField | undefined; };

interface FleetObjectContract<Value> {
    readonly objectMessage: string;
    readonly fields: FleetFieldDecoders<Value>;
}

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

const FLEET_AGENT_STATES: readonly ControlFleetAgentState[] = [
    'passed',
    'failed',
    'missing',
    'running',
    'cancelled',
    'timed-out',
    'unknown'
];

const FLEET_FAILURE_CATEGORIES: readonly ControlFleetFailureSignature['category'][] = [
    'targeting',
    'readiness',
    'barrier',
    'command',
    'diagnostic',
    'runtime',
    'unknown'
];

const LOCATION_PRECISIONS: readonly RallarBlackBoxGeoLocation['precision'][] = ['exact', 'approximate'];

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

const TIMING_DISTRIBUTION: FleetObjectContract<ControlFleetTimingDistribution> = {
    objectMessage: 'Fleet timing distribution must be an object.',
    fields: {
        count: decodeNonNegativeInteger,
        minMs: decodeOptionalNumber,
        p50Ms: decodeOptionalNumber,
        p90Ms: decodeOptionalNumber,
        p95Ms: decodeOptionalNumber,
        maxMs: decodeOptionalNumber
    }
};

const LOCATION: FleetObjectContract<RallarBlackBoxGeoLocation> = {
    objectMessage: 'Fleet agent location must be an object.',
    fields: {
        latitude: decodeLatitude,
        longitude: decodeLongitude,
        label: decodeOptionalString,
        precision: decodeLocationPrecision
    }
};

const REGION: FleetObjectContract<ControlFleetRegionSummary> = {
    objectMessage: 'Fleet region summary must be an object.',
    fields: {
        region: decodeNonEmptyString,
        provider: decodeOptionalString,
        agentCount: decodeNonNegativeInteger,
        passed: decodeNonNegativeInteger,
        failed: decodeNonNegativeInteger,
        missing: decodeNonNegativeInteger,
        flaky: decodeNonNegativeInteger,
        stale: decodeNonNegativeInteger,
        passRate: decodeFiniteNumber,
        timing: decodeTimingDistribution,
        dominantFailureSignatureId: decodeOptionalString
    }
};

const FAILURE_SIGNATURE: FleetObjectContract<ControlFleetFailureSignature> = {
    objectMessage: 'Fleet failure signature must be an object.',
    fields: {
        signatureId: decodeNonEmptyString,
        category: decodeFailureCategory,
        title: decodeNonEmptyString,
        normalizedMessage: decodeNonEmptyString,
        code: decodeOptionalString,
        recipeId: decodeOptionalString,
        commandKind: decodeOptionalString,
        diagnosticTypeId: decodeOptionalString,
        transport: decodeOptionalString,
        count: decodeNonNegativeInteger,
        firstSeenAtEpochMs: decodeOptionalNonNegativeInteger,
        lastSeenAtEpochMs: decodeOptionalNonNegativeInteger,
        affectedAgents: decodeStringArray,
        affectedRegions: decodeStringArray,
        affectedRuns: decodeStringArray,
        likelyCause: decodeNonEmptyString,
        nextAction: decodeNonEmptyString
    }
};

const RUN_GROUP: FleetObjectContract<ControlFleetRunReport['group']> = {
    objectMessage: 'Fleet report group must be an object.',
    fields: {
        applicationId: decodeNonEmptyString,
        workspaceId: decodeNonEmptyString,
        groupId: decodeNonEmptyString
    }
};

const RUN_SUMMARY: FleetObjectContract<ControlFleetRunReport['summary']> = {
    objectMessage: 'Fleet report summary must be an object.',
    fields: {
        agents: decodeNonNegativeInteger,
        regions: decodeNonNegativeInteger,
        passed: decodeNonNegativeInteger,
        failed: decodeNonNegativeInteger,
        missing: decodeNonNegativeInteger,
        flaky: decodeNonNegativeInteger,
        stale: decodeNonNegativeInteger,
        passRate: decodeFiniteNumber,
        failureGroups: decodeNonNegativeInteger
    }
};

const RUN_TIMING: FleetObjectContract<ControlFleetRunReport['timing']> = {
    objectMessage: 'Fleet report timing must be an object.',
    fields: {
        run: decodeTimingDistribution,
        commands: decodeTimingDistribution
    }
};

const RUN_ARTIFACT_REFS: FleetObjectContract<ControlFleetRunReport['artifactRefs']> = {
    objectMessage: 'Fleet artifact references must be an object.',
    fields: {
        distributedRun: decodeNonEmptyString,
        controlRun: decodeNonEmptyString,
        fleetReport: decodeNonEmptyString
    }
};

const RUN_REPORT: FleetObjectContract<ControlFleetRunReport> = {
    objectMessage: 'Fleet run report must be an object.',
    fields: {
        fleetReportSchemaVersion: decodeFleetSchemaVersion,
        distributedRunId: decodeNonEmptyString,
        controlRunId: decodeNonEmptyString,
        generatedAtEpochMs: decodeNonNegativeInteger,
        state: decodeDistributedRunState,
        ok: decodeBoolean,
        group: (value, site) => decodeFleetObject(value, site, RUN_GROUP),
        recipeIds: decodeStringArray,
        runDurationMs: decodeOptionalNumber,
        summary: (value, site) => decodeFleetObject(value, site, RUN_SUMMARY),
        timing: (value, site) => decodeFleetObject(value, site, RUN_TIMING),
        agents: (value, site) => decodeFleetArray(value, site, AGENT_ARRAY),
        regions: decodeRegions,
        failureSignatures: decodeFailureSignatures,
        artifactRefs: (value, site) => decodeFleetObject(value, site, RUN_ARTIFACT_REFS)
    }
};

const AGGREGATE_TIMING: FleetObjectContract<ControlFleetAggregateReport['timing']> = {
    objectMessage: 'Aggregate timing must be an object.',
    fields: {
        runs: decodeTimingDistribution,
        commands: decodeTimingDistribution
    }
};

const AGGREGATE_REPORT: FleetObjectContract<ControlFleetAggregateReport> = {
    objectMessage: 'Fleet aggregate report must be an object.',
    fields: {
        generatedAtEpochMs: decodeNonNegativeInteger,
        reportCount: decodeNonNegativeInteger,
        runCount: decodeNonNegativeInteger,
        agentCount: decodeNonNegativeInteger,
        regionCount: decodeNonNegativeInteger,
        passRate: decodeFiniteNumber,
        staleAgentCount: decodeNonNegativeInteger,
        flakyAgentCount: decodeNonNegativeInteger,
        failureGroupCount: decodeNonNegativeInteger,
        timing: (value, site) => decodeFleetObject(value, site, AGGREGATE_TIMING),
        regions: decodeRegions,
        failureSignatures: decodeFailureSignatures
    }
};

/** Every retained issue of a refused decode on one line, then how many more the bound left out. */
export function toControlFleetReportRefusalText(refusal: ControlFleetReportValidationSummary): string {
    const details = refusal.issues
        .map((issue) => `${issue.code} at ${issue.path}: ${issue.message}`)
        .join('; ');
    const omitted = refusal.omittedIssueCount > 0
        ? `; ${refusal.omittedIssueCount} additional issues omitted`
        : '';
    return `${details}${omitted}`;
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
    const aggregate = record === undefined ? undefined : decodeFleetObject(
        record.aggregate,
        { path: '$.aggregate', source: 'aggregate', collector },
        AGGREGATE_REPORT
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
    const bundle = decodeFleetObject(value, { path: '$', source: 'bundle', collector }, {
        objectMessage: 'Fleet report bundle must be an object.',
        fields: {
            fleetReportSchemaVersion: decodeFleetSchemaVersion,
            distributedRunId: (runId, site) => decodeBundleRunId(runId, requestedDistributedRunId, site),
            generatedAtEpochMs: decodeNonNegativeInteger,
            files: decodeBundleFiles
        }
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
    const candidateIds = value.map((candidate) => decodeCandidateText(candidate, 'distributedRunId'));
    const duplicateCounts = computeDuplicateRunIdCounts(candidateIds);
    for (const [distributedRunId, count] of duplicateCounts) {
        collector.add(toDuplicateRunIdIssue(distributedRunId, count));
    }
    const acceptedReports = value
        .map((candidate, index) =>
            decodeFleetObject(candidate, collectionReportSite(collector, candidateIds[index]), RUN_REPORT)
        )
        .filter((report): report is ControlFleetRunReport =>
            report !== undefined && !duplicateCounts.has(report.distributedRunId)
        )
        .sort(compareFleetReports);
    return { acceptedReports, sourceCount: value.length };
}

/**
 * Every field decoder yields its own field's type and files an issue whenever it refuses, so an object whose
 * fields filed no issue holds a Value; an absent optional field stays absent rather than becoming undefined.
 */
function decodeFleetObject<Value extends DecodedFleetObject<Value>>(
    value: unknown,
    site: FleetDecodeSite,
    contract: FleetObjectContract<Value>
): Value | undefined {
    const record = decodeFleetRecord(value, site, contract.objectMessage);
    if (record === undefined) {
        return undefined;
    }
    const issueCountBefore = site.collector.count();
    const fields: Readonly<Record<string, FleetDecoder<DecodedFleetField | undefined>>> = contract.fields;
    const decodedFields = Object.entries(fields)
        .map(([key, decodeField]) => [key, decodeField(record[key], fieldSite(site, key))] as const)
        .filter(([, field]) => field !== undefined);
    return site.collector.count() === issueCountBefore
        ? Object.fromEntries(decodedFields) as Value
        : undefined;
}

function decodeAgent(value: unknown, site: FleetDecodeSite): ControlFleetAgentRunOutcome | undefined {
    const outerAgentId = decodeCandidateText(value, 'agentId');
    return decodeFleetObject(value, site, {
        objectMessage: 'Fleet agent outcome must be an object.',
        fields: {
            agentId: decodeNonEmptyString,
            label: (label, labelSite) => decodeAgentLabel(label, outerAgentId, labelSite),
            state: decodeAgentState,
            ok: decodeBoolean,
            missing: decodeBoolean,
            flaky: decodeBoolean,
            stale: decodeBoolean,
            commandCount: decodeNonNegativeInteger,
            failedCommandCount: decodeNonNegativeInteger,
            resultCount: decodeNonNegativeInteger,
            eventCount: decodeNonNegativeInteger,
            diagnosticCount: decodeNonNegativeInteger,
            reconnectCount: decodeNonNegativeInteger,
            durationMs: decodeOptionalNumber,
            lastHeartbeatAtEpochMs: decodeOptionalNonNegativeInteger,
            failureSignatureIds: decodeStringArray
        }
    });
}

/**
 * A legacy label without its own agentId takes the outer agentId; an accepted label never names another agent.
 * Without an outer agentId the label is never accepted: its agent has already filed that issue.
 */
function decodeAgentLabel(
    value: unknown,
    outerAgentId: string | undefined,
    site: FleetDecodeSite
): ControlFleetAgentLabel | undefined {
    const label = decodeFleetObject(value, site, {
        objectMessage: 'Fleet agent label must be an object.',
        fields: {
            agentId: (agentId, agentIdSite) => decodeLabelAgentId(agentId, outerAgentId, agentIdSite),
            region: decodeOptionalString,
            provider: decodeOptionalString,
            datacenter: decodeOptionalString,
            hostId: decodeOptionalString,
            agentPoolId: decodeOptionalString,
            deploymentId: decodeOptionalString,
            browserName: decodeOptionalString,
            browserVersion: decodeOptionalString,
            os: decodeOptionalString,
            tags: decodeOptionalStringArray,
            location: decodeOptionalLocation
        }
    });
    return outerAgentId === undefined ? undefined : label;
}

function decodeLabelAgentId(
    value: unknown,
    outerAgentId: string | undefined,
    site: FleetDecodeSite
): string | undefined {
    if (value === undefined) {
        return outerAgentId;
    }
    const agentId = decodeNonEmptyString(value, site);
    if (agentId === undefined) {
        return undefined;
    }
    if (outerAgentId !== undefined && agentId !== outerAgentId) {
        addIssue(site, 'invalid-value', 'Fleet agent label agentId must match the outer agentId.');
        return undefined;
    }
    return outerAgentId;
}

function decodeOptionalLocation(value: unknown, site: FleetDecodeSite): RallarBlackBoxGeoLocation | undefined {
    return value === undefined ? undefined : decodeFleetObject(value, site, LOCATION);
}

function decodeLatitude(value: unknown, site: FleetDecodeSite): number | undefined {
    return decodeCoordinate(value, LATITUDE, site);
}

function decodeLongitude(value: unknown, site: FleetDecodeSite): number | undefined {
    return decodeCoordinate(value, LONGITUDE, site);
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

function decodeLocationPrecision(
    value: unknown,
    site: FleetDecodeSite
): RallarBlackBoxGeoLocation['precision'] | undefined {
    const precision = typeof value === 'string'
        ? LOCATION_PRECISIONS.find((candidate) => candidate === value)
        : undefined;
    if (precision === undefined) {
        addIssue(site, 'invalid-value', 'Location precision must be exact or approximate.');
    }
    return precision;
}

function decodeTimingDistribution(value: unknown, site: FleetDecodeSite): ControlFleetTimingDistribution | undefined {
    return decodeFleetObject(value, site, TIMING_DISTRIBUTION);
}

function decodeRegions(value: unknown, site: FleetDecodeSite): readonly ControlFleetRegionSummary[] | undefined {
    return decodeFleetArray(value, site, REGION_ARRAY);
}

function decodeRegion(value: unknown, site: FleetDecodeSite): ControlFleetRegionSummary | undefined {
    return decodeFleetObject(value, site, REGION);
}

function decodeFailureSignatures(
    value: unknown,
    site: FleetDecodeSite
): readonly ControlFleetFailureSignature[] | undefined {
    return decodeFleetArray(value, site, FAILURE_SIGNATURE_ARRAY);
}

function decodeFailureSignature(value: unknown, site: FleetDecodeSite): ControlFleetFailureSignature | undefined {
    return decodeFleetObject(value, site, FAILURE_SIGNATURE);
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

/** The contract files, accepted only when every one decoded as text and the size limits hold. */
function decodeBundleFiles(value: unknown, site: FleetDecodeSite): ControlFleetReportFiles | undefined {
    const issueCountBefore = site.collector.count();
    const texts = decodeBundleFileTexts(value, site);
    for (const issue of validateBundleFileSizes(texts, site)) {
        site.collector.add(issue);
    }
    const fleetReport = texts.get('fleet-report.json');
    const summary = texts.get('summary.md');
    const agentResults = texts.get('agent-results.csv');
    const failureSignatures = texts.get('failure-signatures.csv');
    return site.collector.count() === issueCountBefore && fleetReport !== undefined && summary !== undefined &&
            agentResults !== undefined && failureSignatures !== undefined
        ? {
            'fleet-report.json': fleetReport,
            'summary.md': summary,
            'agent-results.csv': agentResults,
            'failure-signatures.csv': failureSignatures
        }
        : undefined;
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
): readonly ControlFleetReportValidationIssue[] {
    const issues: ControlFleetReportValidationIssue[] = [];
    let totalBytes = 0;
    for (const [fileName, text] of texts) {
        const fileBytes = computeUtf8ByteLength(text);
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

function decodeOptionalStringArray(value: unknown, site: FleetDecodeSite): readonly string[] | undefined {
    return value === undefined ? undefined : decodeStringArray(value, site);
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

function decodeDistributedRunState(
    value: unknown,
    site: FleetDecodeSite
): ControlFleetRunReport['state'] | undefined {
    return decodeEnumString(value, RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES, site);
}

function decodeAgentState(value: unknown, site: FleetDecodeSite): ControlFleetAgentState | undefined {
    return decodeEnumString(value, FLEET_AGENT_STATES, site);
}

function decodeFailureCategory(
    value: unknown,
    site: FleetDecodeSite
): ControlFleetFailureSignature['category'] | undefined {
    return decodeEnumString(value, FLEET_FAILURE_CATEGORIES, site);
}

function decodeEnumString<Allowed extends string>(
    value: unknown,
    allowed: readonly Allowed[],
    site: FleetDecodeSite
): Allowed | undefined {
    const decoded = typeof value === 'string' ? allowed.find((candidate) => candidate === value) : undefined;
    if (decoded === undefined) {
        addIssue(site, 'invalid-value', 'Value is not one of the supported strings.');
    }
    return decoded;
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

/** A non-empty text field of a candidate record, read without filing an issue. */
function decodeCandidateText(value: unknown, key: string): string | undefined {
    if (!isFleetRecord(value)) {
        return undefined;
    }
    const text = value[key];
    return typeof text === 'string' && text.trim().length > 0 ? text : undefined;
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

function toDuplicateRunIdIssue(distributedRunId: string, count: number): ControlFleetReportValidationIssue {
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
