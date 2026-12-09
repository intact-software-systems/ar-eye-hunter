import type {
    ControlDistributedRunArtifactBundle,
    ControlDistributedRunSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    RALLAR_BLACK_BOX_DISTRIBUTED_TARGET_POLICY_MODES,
    type RallarBlackBoxDistributedTargetResolution
} from '@shared-test/rallar-bb-test/distributed-run.ts';
import {
    isPlainJsonArray,
    isPlainJsonValue,
    type PlainJsonRecord,
    type PlainJsonValue
} from '@shared/repository/compare-plain-json.ts';
import { Either, Try } from '@shared/resilience/Either.ts';
import { validateControlDistributedRuns } from './control-snapshot-validation.ts';

type PlainJsonField = PlainJsonValue | undefined;

const REQUIRED_ARTIFACT_FILES: readonly string[] = ['distributed-run.json', 'manifest.json', 'control-run.json'];

export function decodeControlExecutionRun(value: unknown): Either<Error, ControlDistributedRunSnapshot> {
    // validateControlDistributedRuns is the snapshot reader's walk, and it refuses by throwing.
    return decodePlainJson(value, 'run').flatMap<Error, ControlDistributedRunSnapshot>(
        Either.ofLeft,
        (run) =>
            Try.compute(() => {
                const runs = [run];
                validateControlDistributedRuns(runs);
                return runs[0];
            })
    );
}

export function decodeControlExecutionTargetResolution(
    value: unknown
): Either<Error, RallarBlackBoxDistributedTargetResolution> {
    return decodePlainRecord(value, 'target resolution').flatMap<Error, RallarBlackBoxDistributedTargetResolution>(
        Either.ofLeft,
        (resolution) =>
            toDecoded(value as RallarBlackBoxDistributedTargetResolution, validateTargetResolution(resolution))
    );
}

export function decodeControlExecutionArtifactBundle(
    value: unknown
): Either<Error, ControlDistributedRunArtifactBundle> {
    return decodePlainRecord(value, 'artifact').flatMap<Error, ControlDistributedRunArtifactBundle>(
        Either.ofLeft,
        (artifact) => toDecoded(value as ControlDistributedRunArtifactBundle, validateArtifactBundle(artifact))
    );
}

function validateTargetResolution(resolution: PlainJsonRecord): readonly string[] {
    const mode = resolution.targetPolicyMode;
    const knownMode = typeof mode === 'string' &&
        RALLAR_BLACK_BOX_DISTRIBUTED_TARGET_POLICY_MODES.some((known) => known === mode);
    return [
        ...validateRecord(
            resolution.group,
            'target resolution.group',
            (group) =>
                ['applicationId', 'workspaceId', 'groupId'].flatMap((field) =>
                    validateStringField(group, field, `target resolution.group.${field}`)
                )
        ),
        ...validateNumberField(resolution, 'resolvedAtEpochMs', 'target resolution.resolvedAtEpochMs'),
        ...validateNumberField(resolution, 'staleAfterMs', 'target resolution.staleAfterMs'),
        ...(knownMode ? [] : ['target resolution.targetPolicyMode must be a known target-policy mode']),
        ...validateArray(resolution.targetAgentIds, 'target resolution.targetAgentIds', (ids) => [
            ...validateStringArray(ids, 'target resolution.targetAgentIds'),
            ...validateUniqueValues(ids, 'target resolution.targetAgentIds')
        ]),
        ...validateArray(
            resolution.roleAssignments,
            'target resolution.roleAssignments',
            (assignments) =>
                assignments.flatMap((value, index) => {
                    const path = `target resolution.roleAssignments[${index}]`;
                    return validateRecord(value, path, (assignment) => [
                        ...validateStringField(assignment, 'agentId', `${path}.agentId`),
                        ...validateStringField(assignment, 'role', `${path}.role`)
                    ]);
                })
        ),
        ...validateArray(
            resolution.blockers,
            'target resolution.blockers',
            (blockers) =>
                blockers.flatMap((value, index) => {
                    const path = `target resolution.blockers[${index}]`;
                    return validateRecord(value, path, (blocker) =>
                        ['agentId', 'status', 'reason'].flatMap((field) =>
                            validateStringField(blocker, field, `${path}.${field}`)
                        ));
                })
        ),
        ...validateRecord(resolution.summary, 'target resolution.summary', validateTargetResolutionSummary)
    ];
}

function validateTargetResolutionSummary(summary: PlainJsonRecord): readonly string[] {
    const counts = [
        'agents',
        'targetable',
        'selected',
        'missingExpectedParticipants',
        'staleAgents',
        'offlineAgents',
        'wrongGroupAgents',
        'agentsWithoutIdentity'
    ];
    return [
        ...counts.flatMap((field) => validateNumberField(summary, field, `target resolution.summary.${field}`)),
        ...(summary.expectedParticipantCount === undefined
            ? []
            : validateNumberField(
                summary,
                'expectedParticipantCount',
                'target resolution.summary.expectedParticipantCount'
            )),
        ...['roleCounts', 'regions', 'providers'].flatMap((field) =>
            validateNumericRecord(summary[field], `target resolution.summary.${field}`)
        )
    ];
}

function validateArtifactBundle(artifact: PlainJsonRecord): readonly string[] {
    return [
        ...(artifact.artifactSchemaVersion === 2 ? [] : ['artifact.artifactSchemaVersion must be 2']),
        ...validateStringField(artifact, 'distributedRunId', 'artifact.distributedRunId'),
        ...validateNumberField(artifact, 'generatedAtEpochMs', 'artifact.generatedAtEpochMs'),
        ...validateRecord(artifact.files, 'artifact.files', (files) => [
            ...REQUIRED_ARTIFACT_FILES.flatMap((file) => validateStringField(files, file, `artifact.files.${file}`)),
            ...Object.keys(files)
                .filter((file) => !REQUIRED_ARTIFACT_FILES.includes(file))
                .flatMap((file) => validateStringField(files, file, `artifact.files.${file}`))
        ])
    ];
}

function decodePlainJson(value: unknown, path: string): Either<Error, PlainJsonValue> {
    return isPlainJsonValue(value) ? Either.ofRight(value) : Either.ofLeft(toRefusal(`${path} must be plain JSON`));
}

function decodePlainRecord(value: unknown, path: string): Either<Error, PlainJsonRecord> {
    return decodePlainJson(value, path).flatMap<Error, PlainJsonRecord>(
        Either.ofLeft,
        (json) => isPlainJsonRecord(json) ? Either.ofRight(json) : Either.ofLeft(toRefusal(`${path} must be an object`))
    );
}

/** A reply refuses with its first issue, the one a reader fixes first. */
function toDecoded<Value>(value: Value, issues: readonly string[]): Either<Error, Value> {
    return issues.length === 0 ? Either.ofRight(value) : Either.ofLeft(toRefusal(issues[0]));
}

function toRefusal(issue: string): Error {
    return new Error(`Control execution ${issue}.`);
}

function isPlainJsonRecord(value: PlainJsonField): value is PlainJsonRecord {
    return typeof value === 'object' && value !== null && !isPlainJsonArray(value);
}

function validateRecord(
    value: PlainJsonField,
    path: string,
    validateMembers: (record: PlainJsonRecord) => readonly string[]
): readonly string[] {
    return isPlainJsonRecord(value) ? validateMembers(value) : [`${path} must be an object`];
}

function validateArray(
    value: PlainJsonField,
    path: string,
    validateItems: (items: readonly PlainJsonValue[]) => readonly string[]
): readonly string[] {
    return value !== undefined && isPlainJsonArray(value) ? validateItems(value) : [`${path} must be an array`];
}

function validateStringField(record: PlainJsonRecord, field: string, path: string): readonly string[] {
    return typeof record[field] === 'string' ? [] : [`${path} must be a string`];
}

function validateNumberField(record: PlainJsonRecord, field: string, path: string): readonly string[] {
    const member = record[field];
    return typeof member === 'number' && Number.isFinite(member) ? [] : [`${path} must be a finite number`];
}

function validateStringArray(values: readonly PlainJsonValue[], path: string): readonly string[] {
    return values.flatMap((value, index) => typeof value === 'string' ? [] : [`${path}[${index}] must be a string`]);
}

function validateUniqueValues(values: readonly PlainJsonValue[], path: string): readonly string[] {
    return new Set(values).size === values.length ? [] : [`${path} must contain unique values`];
}

function validateNumericRecord(value: PlainJsonField, path: string): readonly string[] {
    return validateRecord(
        value,
        path,
        (record) => Object.keys(record).flatMap((key) => validateNumberField(record, key, `${path}.${key}`))
    );
}
