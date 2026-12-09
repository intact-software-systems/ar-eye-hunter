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
import { Try, type Either } from '@shared/resilience/Either.ts';
import { validateControlDistributedRuns } from './control-snapshot-validation.ts';

type PlainJsonField = PlainJsonValue | undefined;

export function decodeControlExecutionRun(value: unknown): Either<Error, ControlDistributedRunSnapshot> {
    return Try.compute(() => {
        const runs = [decodePlainJson(value, 'run')];
        validateControlDistributedRuns(runs);
        return runs[0];
    });
}

export function decodeControlExecutionTargetResolution(
    value: unknown
): Either<Error, RallarBlackBoxDistributedTargetResolution> {
    return Try.compute(() => {
        const resolution = toRecord(decodePlainJson(value, 'target resolution'), 'target resolution');
        validateTargetResolution(resolution);
        return resolution;
    });
}

export function decodeControlExecutionArtifactBundle(
    value: unknown
): Either<Error, ControlDistributedRunArtifactBundle> {
    return Try.compute(() => {
        const artifact = toRecord(decodePlainJson(value, 'artifact'), 'artifact');
        validateArtifactBundle(artifact);
        return artifact;
    });
}

function validateTargetResolution(
    resolution: PlainJsonRecord
): asserts resolution is PlainJsonRecord & RallarBlackBoxDistributedTargetResolution {
    const group = toRecord(resolution.group, 'target resolution.group');
    for (const field of ['applicationId', 'workspaceId', 'groupId'] as const) {
        validateStringField(group, field, `target resolution.group.${field}`);
    }
    validateNumberField(resolution, 'resolvedAtEpochMs', 'target resolution.resolvedAtEpochMs');
    validateNumberField(resolution, 'staleAfterMs', 'target resolution.staleAfterMs');
    const mode = resolution.targetPolicyMode;
    if (typeof mode !== 'string' || !RALLAR_BLACK_BOX_DISTRIBUTED_TARGET_POLICY_MODES.some((known) => known === mode)) {
        fail('target resolution.targetPolicyMode must be a known target-policy mode');
    }

    const targetAgentIds = toArrayField(resolution, 'targetAgentIds', 'target resolution.targetAgentIds');
    validateStringArray(targetAgentIds, 'target resolution.targetAgentIds');
    validateUniqueValues(targetAgentIds, 'target resolution.targetAgentIds');

    toArrayField(resolution, 'roleAssignments', 'target resolution.roleAssignments').forEach((value, index) => {
        const path = `target resolution.roleAssignments[${index}]`;
        const assignment = toRecord(value, path);
        validateStringField(assignment, 'agentId', `${path}.agentId`);
        validateStringField(assignment, 'role', `${path}.role`);
    });

    toArrayField(resolution, 'blockers', 'target resolution.blockers').forEach((value, index) => {
        const blocker = toRecord(value, `target resolution.blockers[${index}]`);
        for (const field of ['agentId', 'status', 'reason'] as const) {
            validateStringField(blocker, field, `target resolution.blockers[${index}].${field}`);
        }
    });

    const summary = toRecord(resolution.summary, 'target resolution.summary');
    for (
        const field of [
            'agents',
            'targetable',
            'selected',
            'missingExpectedParticipants',
            'staleAgents',
            'offlineAgents',
            'wrongGroupAgents',
            'agentsWithoutIdentity'
        ] as const
    ) {
        validateNumberField(summary, field, `target resolution.summary.${field}`);
    }
    if (summary.expectedParticipantCount !== undefined) {
        validateNumberField(summary, 'expectedParticipantCount', 'target resolution.summary.expectedParticipantCount');
    }
    for (const field of ['roleCounts', 'regions', 'providers'] as const) {
        validateNumericRecord(summary[field], `target resolution.summary.${field}`);
    }
}

function validateArtifactBundle(
    artifact: PlainJsonRecord
): asserts artifact is PlainJsonRecord & ControlDistributedRunArtifactBundle {
    if (artifact.artifactSchemaVersion !== 2) {
        fail('artifact.artifactSchemaVersion must be 2');
    }
    validateStringField(artifact, 'distributedRunId', 'artifact.distributedRunId');
    validateNumberField(artifact, 'generatedAtEpochMs', 'artifact.generatedAtEpochMs');
    const files = toRecord(artifact.files, 'artifact.files');
    for (const file of ['distributed-run.json', 'manifest.json', 'control-run.json']) {
        validateStringField(files, file, `artifact.files.${file}`);
    }
    for (const [file, content] of Object.entries(files)) {
        if (typeof content !== 'string') {
            fail(`artifact.files.${file} must be a string`);
        }
    }
}

function decodePlainJson(value: unknown, path: string): PlainJsonValue {
    if (!isPlainJsonValue(value)) {
        fail(`${path} must be plain JSON`);
    }
    return value;
}

function toRecord(value: PlainJsonField, path: string): PlainJsonRecord {
    if (typeof value !== 'object' || value === null || isPlainJsonArray(value)) {
        fail(`${path} must be an object`);
    }
    return value;
}

function toArrayField(value: PlainJsonRecord, field: string, path: string): readonly PlainJsonValue[] {
    const member = value[field];
    if (!Array.isArray(member)) {
        fail(`${path} must be an array`);
    }
    return member;
}

function validateStringField(value: PlainJsonRecord, field: string, path: string): void {
    if (typeof value[field] !== 'string') {
        fail(`${path} must be a string`);
    }
}

function validateNumberField(value: PlainJsonRecord, field: string, path: string): void {
    const member = value[field];
    if (typeof member !== 'number' || !Number.isFinite(member)) {
        fail(`${path} must be a finite number`);
    }
}

function validateStringArray(values: readonly PlainJsonValue[], path: string): void {
    values.forEach((value, index) => {
        if (typeof value !== 'string') {
            fail(`${path}[${index}] must be a string`);
        }
    });
}

function validateUniqueValues(values: readonly PlainJsonValue[], path: string): void {
    if (new Set(values).size !== values.length) {
        fail(`${path} must contain unique values`);
    }
}

function validateNumericRecord(value: PlainJsonField, path: string): void {
    for (const [key, count] of Object.entries(toRecord(value, path))) {
        if (typeof count !== 'number' || !Number.isFinite(count)) {
            fail(`${path}.${key} must be a finite number`);
        }
    }
}

function fail(message: string): never {
    throw new Error(`Control execution ${message}.`);
}
