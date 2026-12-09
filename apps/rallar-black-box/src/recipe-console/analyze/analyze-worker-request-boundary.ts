import type { DistributedArtifactEvidenceWindowQuery } from '@shared-test/rallar-bb-test/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

import { RECIPE_CONSOLE_URL_STRING_MAX_BYTES } from '../routing/url-key-policy.ts';
import type { AnalyzeArtifactIgnoredFile } from './analyze-artifact-model.ts';
import { isAnalyzeControlIdentityDigest } from './analyze-control-identity-digest.ts';
import {
    ANALYZE_ARTIFACT_MAX_FILE_BYTES,
    ANALYZE_ARTIFACT_MAX_FILE_COUNT,
    ANALYZE_ARTIFACT_MAX_TOTAL_BYTES
} from './analyze-file-boundary.ts';
import type {
    AnalyzeWorkerArtifactOffer,
    AnalyzeWorkerControlOffer,
    AnalyzeWorkerErrorProjection,
    AnalyzeWorkerLocalFilesOffer,
    AnalyzeWorkerRequest
} from './analyze-worker-contract.ts';

export const ANALYZE_WORKER_MAX_LABEL_BYTES = 1_024;
export const ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES = RECIPE_CONSOLE_URL_STRING_MAX_BYTES;
const ANALYZE_WORKER_MAX_FILE_NAME_BYTES = 1_024;
const ANALYZE_WORKER_MAX_CONTROL_ENVELOPE_BYTES = 64 * 1_024 * 1_024;

/** A value a worker message carries: JSON, or the transferred bytes of a file or control envelope. */
type AnalyzeWorkerMessageValue =
    | null
    | boolean
    | number
    | string
    | ArrayBuffer
    | readonly AnalyzeWorkerMessageValue[]
    | AnalyzeWorkerMessageRecord;

interface AnalyzeWorkerMessageRecord {
    readonly [key: string]: AnalyzeWorkerMessageValue | undefined;
}

export function isAnalyzeWorkerArtifactOffer(
    value: unknown
): value is AnalyzeWorkerArtifactOffer {
    return isControlOffer(value) || isLocalFilesOffer(value);
}

function isControlOffer(value: unknown): value is AnalyzeWorkerControlOffer {
    return isRecord(value) && onlyKeys(value, [
        'source',
        'label',
        'controlEnvelope',
        'expectedControlIdentity'
    ]) && value.source === 'control' &&
        boundedString(value.label, ANALYZE_WORKER_MAX_LABEL_BYTES) &&
        value.controlEnvelope instanceof ArrayBuffer &&
        value.controlEnvelope.byteLength <= ANALYZE_WORKER_MAX_CONTROL_ENVELOPE_BYTES &&
        isAnalyzeControlIdentityDigest(value.expectedControlIdentity);
}

function isLocalFilesOffer(value: unknown): value is AnalyzeWorkerLocalFilesOffer {
    if (
        !isRecord(value) || !onlyKeys(value, [
            'source',
            'label',
            'generatedAtEpochMs',
            'files',
            'ignoredFiles'
        ]) || value.source !== 'local-files' ||
        !boundedString(value.label, ANALYZE_WORKER_MAX_LABEL_BYTES) ||
        !finiteNumber(value.generatedAtEpochMs) ||
        !Array.isArray(value.files) ||
        value.files.length > ANALYZE_ARTIFACT_MAX_FILE_COUNT ||
        !isIgnoredFileList(value.ignoredFiles)
    ) {
        return false;
    }
    let totalBytes = 0;
    for (const file of value.files) {
        if (
            !isRecord(file) || !onlyKeys(file, ['name', 'bytes']) ||
            !boundedString(file.name, ANALYZE_WORKER_MAX_FILE_NAME_BYTES) ||
            !(file.bytes instanceof ArrayBuffer) ||
            file.bytes.byteLength > ANALYZE_ARTIFACT_MAX_FILE_BYTES
        ) {
            return false;
        }
        totalBytes += file.bytes.byteLength;
        if (totalBytes > ANALYZE_ARTIFACT_MAX_TOTAL_BYTES) {
            return false;
        }
    }
    return true;
}

export function isAnalyzeWorkerRequest(value: unknown): value is AnalyzeWorkerRequest {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return false;
    }
    if (value.type === 'dispose') {
        return onlyKeys(value, ['type', 'reason']) &&
            ['clear', 'replacement', 'unmount', 'crash'].includes(String(value.reason));
    }
    if (value.type === 'offer') {
        return onlyKeys(value, ['type', 'operationGeneration', 'artifact']) &&
            generation(value.operationGeneration) &&
            isAnalyzeWorkerArtifactOffer(value.artifact);
    }
    if (value.type === 'start') {
        return onlyKeys(value, ['type', 'operationGeneration']) &&
            generation(value.operationGeneration);
    }
    if (!generation(value.modelGeneration) || !generation(value.requestId)) {
        return false;
    }
    if (value.type === 'search') {
        return onlyKeys(value, [
            'type',
            'modelGeneration',
            'queryGeneration',
            'requestId',
            'query',
            'windowSize'
        ]) && generation(value.queryGeneration) && isEvidenceWindowQuery(value.query) &&
            positiveSafeInteger(value.windowSize);
    }
    if (value.type === 'window') {
        return onlyKeys(value, [
            'type',
            'modelGeneration',
            'queryGeneration',
            'windowGeneration',
            'requestId',
            'query',
            'cursor',
            'windowSize'
        ]) && generation(value.queryGeneration) &&
            generation(value.windowGeneration) && isEvidenceWindowQuery(value.query) &&
            boundedString(value.cursor, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES) &&
            positiveSafeInteger(value.windowSize);
    }
    if (value.type === 'select') {
        return onlyKeys(value, [
            'type',
            'modelGeneration',
            'selectionGeneration',
            'requestId',
            'evidenceId'
        ]) && generation(value.selectionGeneration) &&
            optionalBoundedString(value.evidenceId);
    }
    if (value.type === 'tune') {
        return onlyKeys(value, [
            'type',
            'modelGeneration',
            'tuneGeneration',
            'requestId',
            'focusRunId',
            'compareLeft',
            'compareRight',
            'timingMetric'
        ]) && generation(value.tuneGeneration) && [
            value.focusRunId,
            value.compareLeft,
            value.compareRight,
            value.timingMetric
        ].every(optionalBoundedString);
    }
    return false;
}

export function analyzeWorkerRequestStage(
    request: Exclude<AnalyzeWorkerRequest, { type: 'dispose'; }>
): AnalyzeWorkerErrorProjection['stage'] {
    if (request.type === 'offer') {
        return 'offer';
    }
    if (request.type === 'start') {
        return 'model';
    }
    if (request.type === 'select') {
        return 'selection';
    }
    return request.type;
}

export function analyzeWorkerRequestIdentity(
    request: Exclude<AnalyzeWorkerRequest, { type: 'dispose'; }>
): Readonly<{ operationGeneration?: number; requestId?: number; }> {
    return {
        ...('operationGeneration' in request
            ? { operationGeneration: request.operationGeneration }
            : {}),
        ...('requestId' in request ? { requestId: request.requestId } : {})
    };
}

export function decodeAnalyzeWorkerRequestStage(
    value: unknown
): AnalyzeWorkerErrorProjection['stage'] {
    if (!isRecord(value)) {
        return 'offer';
    }
    if (value.type === 'search') {
        return 'search';
    }
    if (value.type === 'window') {
        return 'window';
    }
    if (value.type === 'select') {
        return 'selection';
    }
    if (value.type === 'tune') {
        return 'tune';
    }
    if (value.type === 'start') {
        return 'model';
    }
    return 'offer';
}

function isEvidenceWindowQuery(value: unknown): value is DistributedArtifactEvidenceWindowQuery {
    if (!isRecord(value)) {
        return false;
    }
    const stringFields = [
        'query',
        'agentId',
        'recipeId',
        'commandId',
        'status',
        'severity',
        'transport',
        'category'
    ] as const;
    const numberFields = ['fromEpochMs', 'toEpochMs'] as const;
    return onlyKeys(value, [...stringFields, ...numberFields]) &&
        stringFields.every((key) => optionalBoundedString(value[key])) &&
        numberFields.every((key) => optionalFiniteNumber(value[key]));
}

function isIgnoredFileList(value: unknown): value is readonly AnalyzeArtifactIgnoredFile[] {
    return Array.isArray(value) &&
        value.length <= ANALYZE_ARTIFACT_MAX_FILE_COUNT &&
        value.every((file) =>
            isRecord(file) && onlyKeys(file, ['basename', 'sourcePath', 'reason']) &&
            boundedString(file.basename, ANALYZE_WORKER_MAX_FILE_NAME_BYTES) &&
            boundedString(file.sourcePath, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES) &&
            boundedString(file.reason, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES)
        );
}

function boundedString(value: unknown, maxBytes: number): value is string {
    return typeof value === 'string' && value.length <= maxBytes &&
        computeUtf8ByteLength(value) <= maxBytes;
}

function optionalBoundedString(value: unknown): value is string | undefined {
    return value === undefined || boundedString(value, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES);
}

/** A record rather than an array, a scalar or null; its members are left for the caller to judge. */
function isRecord(value: unknown): value is AnalyzeWorkerMessageRecord {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value: AnalyzeWorkerMessageRecord, allowed: readonly string[]): boolean {
    const keys = new Set(allowed);
    return Object.keys(value).every((key) => keys.has(key));
}

function generation(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function positiveSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function finiteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function optionalFiniteNumber(value: unknown): value is number | undefined {
    return value === undefined || finiteNumber(value);
}
