import type { DistributedArtifactEvidenceWindowQuery } from '@shared-test/rallar-bb-test/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { Either } from '@shared/resilience/Either.ts';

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

/** The stage a refused request names, so the page can say which step it rejected. */
export interface AnalyzeWorkerRequestRefusal {
    readonly stage: AnalyzeWorkerErrorProjection['stage'];
}

/** The generation and request id a failure reply echoes, where the request carried them. */
export interface AnalyzeWorkerRequestIdentity {
    readonly operationGeneration?: number;
    readonly requestId?: number;
}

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

type AnalyzeWorkerMessageField = AnalyzeWorkerMessageValue | undefined;

export function decodeAnalyzeWorkerRequest(
    value: unknown
): Either<AnalyzeWorkerRequestRefusal, AnalyzeWorkerRequest> {
    if (isAnalyzeWorkerMessageValue(value) && isRequest(value)) {
        return Either.ofRight(value);
    }
    const type = typeof value === 'object' && value !== null
        ? Object.getOwnPropertyDescriptor(value, 'type')?.value
        : undefined;
    return Either.ofLeft({ stage: typeof type === 'string' ? toAnalyzeWorkerRequestStage(type) : 'offer' });
}

export function isAnalyzeWorkerArtifactOffer(value: unknown): value is AnalyzeWorkerArtifactOffer {
    return isAnalyzeWorkerMessageValue(value) && isArtifactOffer(value);
}

export function toAnalyzeWorkerRequestStage(type: string): AnalyzeWorkerErrorProjection['stage'] {
    switch (type) {
        case 'search':
        case 'window':
        case 'tune':
            return type;
        case 'select':
            return 'selection';
        case 'start':
            return 'model';
        default:
            return 'offer';
    }
}

export function toAnalyzeWorkerRequestIdentity(
    request: Exclude<AnalyzeWorkerRequest, { type: 'dispose'; }>
): AnalyzeWorkerRequestIdentity {
    return {
        ...('operationGeneration' in request
            ? { operationGeneration: request.operationGeneration }
            : {}),
        ...('requestId' in request ? { requestId: request.requestId } : {})
    };
}

/** Walks the whole value once; a cycle, a class instance, or a type structured clone carries beyond JSON and bytes fails. */
function isAnalyzeWorkerMessageValue(
    value: unknown,
    path: Set<object> = new Set()
): value is AnalyzeWorkerMessageValue {
    if (
        value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string' ||
        value instanceof ArrayBuffer
    ) {
        return true;
    }
    if (typeof value !== 'object' || path.has(value)) {
        return false;
    }
    path.add(value);
    const members = Array.isArray(value)
        ? value.every((member) => isAnalyzeWorkerMessageValue(member, path))
        : isPlainObject(value) &&
            Object.values(value).every((member) => member === undefined || isAnalyzeWorkerMessageValue(member, path));
    path.delete(value);
    return members;
}

function isPlainObject(value: object): boolean {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function isRequest(value: AnalyzeWorkerMessageField): value is AnalyzeWorkerRequest {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return false;
    }
    if (value.type === 'dispose') {
        return hasOnlyKeys(value, ['type', 'reason']) &&
            ['clear', 'replacement', 'unmount', 'crash'].includes(String(value.reason));
    }
    if (value.type === 'offer') {
        return hasOnlyKeys(value, ['type', 'operationGeneration', 'artifact']) &&
            isGeneration(value.operationGeneration) && isArtifactOffer(value.artifact);
    }
    if (value.type === 'start') {
        return hasOnlyKeys(value, ['type', 'operationGeneration']) && isGeneration(value.operationGeneration);
    }
    return isGeneration(value.modelGeneration) && isGeneration(value.requestId) && isModelRequest(value);
}

function isModelRequest(value: AnalyzeWorkerMessageRecord): boolean {
    if (value.type === 'search') {
        return hasOnlyKeys(value, ['type', 'modelGeneration', 'queryGeneration', 'requestId', 'query', 'windowSize']) &&
            isGeneration(value.queryGeneration) && isEvidenceWindowQuery(value.query) &&
            isPositiveSafeInteger(value.windowSize);
    }
    if (value.type === 'window') {
        return hasOnlyKeys(value, [
            'type',
            'modelGeneration',
            'queryGeneration',
            'windowGeneration',
            'requestId',
            'query',
            'cursor',
            'windowSize'
        ]) && isGeneration(value.queryGeneration) && isGeneration(value.windowGeneration) &&
            isEvidenceWindowQuery(value.query) &&
            isBoundedString(value.cursor, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES) &&
            isPositiveSafeInteger(value.windowSize);
    }
    if (value.type === 'select') {
        return hasOnlyKeys(value, ['type', 'modelGeneration', 'selectionGeneration', 'requestId', 'evidenceId']) &&
            isGeneration(value.selectionGeneration) && isOptionalBoundedString(value.evidenceId);
    }
    if (value.type === 'tune') {
        return hasOnlyKeys(value, [
            'type',
            'modelGeneration',
            'tuneGeneration',
            'requestId',
            'focusRunId',
            'compareLeft',
            'compareRight',
            'timingMetric'
        ]) && isGeneration(value.tuneGeneration) &&
            [value.focusRunId, value.compareLeft, value.compareRight, value.timingMetric]
                .every(isOptionalBoundedString);
    }
    return false;
}

function isArtifactOffer(value: AnalyzeWorkerMessageField): value is AnalyzeWorkerArtifactOffer {
    return isControlOffer(value) || isLocalFilesOffer(value);
}

function isControlOffer(value: AnalyzeWorkerMessageField): value is AnalyzeWorkerControlOffer {
    return isRecord(value) &&
        hasOnlyKeys(value, ['source', 'label', 'controlEnvelope', 'expectedControlIdentity']) &&
        value.source === 'control' &&
        isBoundedString(value.label, ANALYZE_WORKER_MAX_LABEL_BYTES) &&
        value.controlEnvelope instanceof ArrayBuffer &&
        value.controlEnvelope.byteLength <= ANALYZE_WORKER_MAX_CONTROL_ENVELOPE_BYTES &&
        isAnalyzeControlIdentityDigest(value.expectedControlIdentity);
}

function isLocalFilesOffer(value: AnalyzeWorkerMessageField): value is AnalyzeWorkerLocalFilesOffer {
    if (
        !isRecord(value) ||
        !hasOnlyKeys(value, ['source', 'label', 'generatedAtEpochMs', 'files', 'ignoredFiles']) ||
        value.source !== 'local-files' ||
        !isBoundedString(value.label, ANALYZE_WORKER_MAX_LABEL_BYTES) ||
        !isFiniteNumber(value.generatedAtEpochMs) ||
        !Array.isArray(value.files) ||
        value.files.length > ANALYZE_ARTIFACT_MAX_FILE_COUNT ||
        !isIgnoredFileList(value.ignoredFiles)
    ) {
        return false;
    }
    let totalBytes = 0;
    for (const file of value.files) {
        if (
            !isRecord(file) || !hasOnlyKeys(file, ['name', 'bytes']) ||
            !isBoundedString(file.name, ANALYZE_WORKER_MAX_FILE_NAME_BYTES) ||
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

function isEvidenceWindowQuery(value: AnalyzeWorkerMessageField): value is DistributedArtifactEvidenceWindowQuery {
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
    return hasOnlyKeys(value, [...stringFields, ...numberFields]) &&
        stringFields.every((key) => isOptionalBoundedString(value[key])) &&
        numberFields.every((key) => isOptionalFiniteNumber(value[key]));
}

function isIgnoredFileList(value: AnalyzeWorkerMessageField): value is readonly AnalyzeArtifactIgnoredFile[] {
    return Array.isArray(value) &&
        value.length <= ANALYZE_ARTIFACT_MAX_FILE_COUNT &&
        value.every((file) =>
            isRecord(file) && hasOnlyKeys(file, ['basename', 'sourcePath', 'reason']) &&
            isBoundedString(file.basename, ANALYZE_WORKER_MAX_FILE_NAME_BYTES) &&
            isBoundedString(file.sourcePath, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES) &&
            isBoundedString(file.reason, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES)
        );
}

/** Within a walked message value, every object that is neither an array nor bytes is a record of message values. */
function isRecord(value: AnalyzeWorkerMessageField): value is AnalyzeWorkerMessageRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof ArrayBuffer);
}

function hasOnlyKeys(value: AnalyzeWorkerMessageRecord, allowed: readonly string[]): boolean {
    const keys = new Set(allowed);
    return Object.keys(value).every((key) => keys.has(key));
}

function isBoundedString(value: AnalyzeWorkerMessageField, maxBytes: number): value is string {
    return typeof value === 'string' && value.length <= maxBytes &&
        computeUtf8ByteLength(value) <= maxBytes;
}

function isOptionalBoundedString(value: AnalyzeWorkerMessageField): value is string | undefined {
    return value === undefined || isBoundedString(value, ANALYZE_WORKER_MAX_REQUEST_TEXT_BYTES);
}

function isGeneration(value: AnalyzeWorkerMessageField): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInteger(value: AnalyzeWorkerMessageField): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isFiniteNumber(value: AnalyzeWorkerMessageField): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function isOptionalFiniteNumber(value: AnalyzeWorkerMessageField): value is number | undefined {
    return value === undefined || isFiniteNumber(value);
}
