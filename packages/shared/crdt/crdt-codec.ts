import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../api/api-json-value.ts';
import { Either } from '../resilience/Either.ts';
import {
    decodeCrdtObject,
    validateCrdtObject,
    validateFiniteNumber,
    validateNonEmptyString,
    validateNonNegativeInteger,
    validateOptionalNonEmptyString,
    validateOptionalNonNegativeInteger,
    validateProtocolVersion
} from './crdt-field-validation.ts';
import {
    byteLengthOfRallarCrdtJson,
    hashRallarCrdtSnapshotEnvelope,
    hashRallarCrdtUpdateEnvelope
} from './crdt-hash.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    type RallarCrdtDocumentRef,
    type RallarCrdtEncryptedJsonEnvelope,
    type RallarCrdtOperation,
    type RallarCrdtOperationBatch,
    type RallarCrdtOperationKind,
    type RallarCrdtPath,
    type RallarCrdtPathKind,
    type RallarCrdtPathSchema,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtSyncRequestEnvelope,
    type RallarCrdtSyncResponseEnvelope,
    type RallarCrdtUpdateEnvelope,
    type RallarCrdtValidationIssue
} from './crdt-types.ts';

export type RallarCrdtValidationOptions = Readonly<{
    maxPayloadBytes?: number;
    maxOperationCount?: number;
    maxParentCount?: number;
    maxPathDepth?: number;
    maxPathSegmentLength?: number;
    maxKeyLength?: number;
    maxElementIdLength?: number;
    maxBlockedUpdateCount?: number;
    allowedDocumentTypes?: readonly string[];
    allowedOperationKinds?: readonly RallarCrdtOperationKind[];
    allowedSchemaVersions?: readonly number[];
    allowedOperationVersions?: readonly number[];
    pathSchema?: RallarCrdtPathSchema;
}>;

const NOT_AN_OBJECT = {
    documentRef: { code: 'invalid-document-ref', message: 'CRDT document ref must be an object.' },
    operation: { code: 'invalid-operation', message: 'CRDT operation must be an object.' },
    operationBatch: { code: 'invalid-operation-batch', message: 'CRDT operation batch must be an object.' },
    updateEnvelope: { code: 'invalid-update-envelope', message: 'CRDT update envelope must be an object.' },
    snapshotEnvelope: { code: 'invalid-snapshot-envelope', message: 'CRDT snapshot envelope must be an object.' }
} as const;

export function decodeRallarCrdtDocumentRef(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtDocumentRef> {
    return decodeCrdtObject<RallarCrdtDocumentRef>(
        value,
        { path, ...NOT_AN_OBJECT.documentRef },
        (fields) => validateDocumentRefFields(fields, path, options)
    );
}

export function decodeRallarCrdtOperation(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtOperation> {
    return decodeCrdtObject<RallarCrdtOperation>(
        value,
        { path, ...NOT_AN_OBJECT.operation },
        (fields) => validateOperationFields(fields, path, options)
    );
}

export function decodeRallarCrdtOperationBatch(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtOperationBatch> {
    return decodeCrdtObject<RallarCrdtOperationBatch>(
        value,
        { path, ...NOT_AN_OBJECT.operationBatch },
        (fields) => validateOperationBatchFields(fields, path, options)
    );
}

export function decodeRallarCrdtUpdateEnvelope(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtUpdateEnvelope> {
    return decodeCrdtObject<RallarCrdtUpdateEnvelope>(
        value,
        { path, ...NOT_AN_OBJECT.updateEnvelope },
        (fields) => validateUpdateEnvelopeFields(fields, path, options)
    );
}

export function decodeRallarCrdtSnapshotEnvelope(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtSnapshotEnvelope> {
    return decodeCrdtObject<RallarCrdtSnapshotEnvelope>(
        value,
        { path, ...NOT_AN_OBJECT.snapshotEnvelope },
        (fields) => validateSnapshotEnvelopeFields(fields, path, options)
    );
}

export function decodeRallarCrdtSyncRequestEnvelope(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtSyncRequestEnvelope> {
    return decodeCrdtObject<RallarCrdtSyncRequestEnvelope>(
        value,
        { path, code: 'invalid-sync-request-envelope', message: 'CRDT sync request envelope must be an object.' },
        (fields) => validateSyncRequestEnvelopeFields(fields, path, options)
    );
}

export function decodeRallarCrdtSyncResponseEnvelope(
    value: unknown,
    path = '$',
    options: RallarCrdtValidationOptions = {}
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtSyncResponseEnvelope> {
    return decodeCrdtObject<RallarCrdtSyncResponseEnvelope>(
        value,
        { path, code: 'invalid-sync-response-envelope', message: 'CRDT sync response envelope must be an object.' },
        (fields) => validateSyncResponseEnvelopeFields(fields, path, options)
    );
}

export function formatRallarCrdtValidationIssues(issues: readonly RallarCrdtValidationIssue[]): string {
    return issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('\n');
}

/** A document ref inside a CRDT contract already decoded, such as a catch-up envelope's. */
export function validateRallarCrdtDocumentRef(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return validateCrdtObject(
        value,
        { path, ...NOT_AN_OBJECT.documentRef },
        (fields) => validateDocumentRefFields(fields, path, options)
    );
}

function validateOperation(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return validateCrdtObject(
        value,
        { path, ...NOT_AN_OBJECT.operation },
        (fields) => validateOperationFields(fields, path, options)
    );
}

function validateOperationBatch(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return validateCrdtObject(
        value,
        { path, ...NOT_AN_OBJECT.operationBatch },
        (fields) => validateOperationBatchFields(fields, path, options)
    );
}

function validateUpdateEnvelope(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return validateCrdtObject(
        value,
        { path, ...NOT_AN_OBJECT.updateEnvelope },
        (fields) => validateUpdateEnvelopeFields(fields, path, options)
    );
}

function validateSnapshotEnvelope(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return validateCrdtObject(
        value,
        { path, ...NOT_AN_OBJECT.snapshotEnvelope },
        (fields) => validateSnapshotEnvelopeFields(fields, path, options)
    );
}

function validateDocumentRefFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateNonEmptyString(value.applicationId, `${path}.applicationId`),
        ...validateNonEmptyString(value.documentType, `${path}.documentType`),
        ...validateNonEmptyString(value.documentId, `${path}.documentId`),
        ...validateOptionalNonEmptyString(value.workspaceId, `${path}.workspaceId`)
    ];

    if (
        value.scope !== 'app' &&
        value.scope !== 'principal' &&
        value.scope !== 'room' &&
        value.scope !== 'custom'
    ) {
        issues.push({
            path: `${path}.scope`,
            code: 'invalid-document-scope',
            message: 'CRDT document scope must be app, principal, room, or custom.'
        });
    }

    if (
        options.allowedDocumentTypes &&
        typeof value.documentType === 'string' &&
        !options.allowedDocumentTypes.includes(value.documentType)
    ) {
        issues.push({
            path: `${path}.documentType`,
            code: 'document-type-not-allowed',
            message: `CRDT document type is not allowed: ${value.documentType}.`
        });
    }

    if (value.scope === 'room') {
        issues.push(...validateRoomDocumentRef(value, path));
    }
    else if (value.roomRef !== undefined) {
        issues.push({
            path: `${path}.roomRef`,
            code: 'unexpected-room-ref',
            message: 'Only room-scoped CRDT documents may include roomRef.'
        });
    }

    if (value.scope === 'principal') {
        issues.push(...validateNonEmptyString(value.principalId, `${path}.principalId`));
    }
    else if (value.principalId !== undefined) {
        issues.push({
            path: `${path}.principalId`,
            code: 'unexpected-principal-id',
            message: 'Only principal-scoped CRDT documents may include principalId.'
        });
    }

    if (value.scope === 'custom') {
        issues.push(...validateNonEmptyString(value.customScope, `${path}.customScope`));
    }
    else if (value.customScope !== undefined) {
        issues.push({
            path: `${path}.customScope`,
            code: 'unexpected-custom-scope',
            message: 'Only custom-scoped CRDT documents may include customScope.'
        });
    }

    return issues;
}

function validateOperationFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];

    if (
        value.kind !== 'orset.add' &&
        value.kind !== 'orset.remove' &&
        value.kind !== 'register.set' &&
        value.kind !== 'map.set' &&
        value.kind !== 'map.delete' &&
        value.kind !== 'sequence.insert' &&
        value.kind !== 'sequence.delete' &&
        value.kind !== 'sequence.move' &&
        value.kind !== 'counter.add' &&
        value.kind !== 'number.min' &&
        value.kind !== 'number.max'
    ) {
        issues.push({
            path: `${path}.kind`,
            code: 'invalid-operation-kind',
            message: 'CRDT operation kind is not supported.'
        });
        return issues;
    }

    if (
        options.allowedOperationKinds &&
        !options.allowedOperationKinds.includes(value.kind)
    ) {
        issues.push({
            path: `${path}.kind`,
            code: 'operation-kind-not-allowed',
            message: `CRDT operation kind is not allowed: ${value.kind}.`
        });
    }

    issues.push(...validatePath(value.path, `${path}.path`, options));
    switch (value.kind) {
        case 'orset.add':
            issues.push(...validateOrSetAddOperation(value, path, options));
            break;
        case 'orset.remove':
            issues.push(...validateOrSetRemoveOperation(value, path, options));
            break;
        case 'register.set':
            issues.push(...validateRegisterSetOperation(value, path));
            break;
        case 'map.set':
            issues.push(...validateMapSetOperation(value, path, options));
            break;
        case 'map.delete':
            issues.push(...validateMapDeleteOperation(value, path, options));
            break;
        case 'sequence.insert':
            issues.push(...validateSequenceInsertOperation(value, path, options));
            break;
        case 'sequence.delete':
            issues.push(...validateSequenceDeleteOperation(value, path, options));
            break;
        case 'sequence.move':
            issues.push(...validateSequenceMoveOperation(value, path, options));
            break;
        case 'counter.add':
            issues.push(...validateFiniteNumber(value.delta, `${path}.delta`));
            break;
        case 'number.min':
        case 'number.max':
            issues.push(...validateFiniteNumber(value.value, `${path}.value`));
            break;
    }
    issues.push(...validateOperationPathOwnership(value as RallarCrdtOperation, path, options));

    return issues;
}

function validateOperationBatchFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];

    if (value.kind !== 'batch') {
        issues.push({
            path: `${path}.kind`,
            code: 'invalid-operation-batch-kind',
            message: 'CRDT operation batch kind must be batch.'
        });
    }

    if (!Array.isArray(value.operations)) {
        issues.push({
            path: `${path}.operations`,
            code: 'invalid-operation-list',
            message: 'CRDT operation batch operations must be an array.'
        });
    }
    else if (
        options.maxOperationCount !== undefined &&
        value.operations.length > options.maxOperationCount
    ) {
        issues.push({
            path: `${path}.operations`,
            code: 'operation-count-too-large',
            message: `CRDT operation batch exceeds ${options.maxOperationCount} operations.`
        });
    }
    else if (value.encryption !== undefined) {
        if (value.operations.length > 0) {
            issues.push({
                path: `${path}.operations`,
                code: 'encrypted-payload-must-hide-operations',
                message: 'Encrypted CRDT operation batches must not expose plaintext operations.'
            });
        }
    }
    else {
        value.operations.forEach((operation, index) => {
            issues.push(
                ...validateOperation(operation, `${path}.operations[${index}]`, options)
            );
        });
    }
    issues.push(...validateOptionalNonEmptyString(value.operationGroupId, `${path}.operationGroupId`));
    if (value.undo !== undefined) {
        issues.push(...validateUndoRedoMetadata(value.undo, `${path}.undo`));
    }
    if (value.redo !== undefined) {
        issues.push(...validateUndoRedoMetadata(value.redo, `${path}.redo`));
    }
    if (value.encryption !== undefined) {
        issues.push(...validateEncryptedJsonEnvelope(value.encryption, `${path}.encryption`, 'operation-batch'));
    }

    return issues;
}

function validateUpdateEnvelopeFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateNonEmptyString(value.updateId, `${path}.updateId`),
        ...validateNonEmptyString(value.replicaId, `${path}.replicaId`),
        ...validateOptionalNonEmptyString(value.actorId, `${path}.actorId`),
        ...validateOptionalNonEmptyString(value.sessionId, `${path}.sessionId`),
        ...validateNonNegativeInteger(value.lamport, `${path}.lamport`),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`),
        ...validateNonNegativeInteger(value.schemaVersion, `${path}.schemaVersion`),
        ...validateAllowedVersion(value.schemaVersion, `${path}.schemaVersion`, {
            allowed: options.allowedSchemaVersions,
            code: 'schema-version-not-allowed'
        }),
        ...validateAllowedVersion(value.operationVersion, `${path}.operationVersion`, {
            allowed: options.allowedOperationVersions ?? [RALLAR_CRDT_OPERATION_VERSION],
            code: 'unknown-operation-version'
        }),
        ...validateStringArray(value.parents, `${path}.parents`)
    ];
    if (
        options.maxParentCount !== undefined &&
        Array.isArray(value.parents) &&
        value.parents.length > options.maxParentCount
    ) {
        issues.push({
            path: `${path}.parents`,
            code: 'parent-count-too-large',
            message: `CRDT update exceeds ${options.maxParentCount} parents.`
        });
    }
    if (value.causalFrontier !== undefined) {
        issues.push(...validateCausalFrontier(value.causalFrontier, `${path}.causalFrontier`));
    }
    issues.push(
        ...validateRallarCrdtDocumentRef(value.document, `${path}.document`, options),
        ...validateOperationBatch(value.payload, `${path}.payload`, options)
    );

    if (options.maxPayloadBytes !== undefined && issues.length === 0) {
        issues.push(...validatePayloadBytes(value.payload, `${path}.payload`, options.maxPayloadBytes));
    }

    if (typeof value.hash === 'string' && issues.length === 0) {
        const expected = hashRallarCrdtUpdateEnvelope(value as RallarCrdtUpdateEnvelope);
        if (value.hash !== expected) {
            issues.push({
                path: `${path}.hash`,
                code: 'hash-mismatch',
                message: 'CRDT update hash does not match its canonical payload.'
            });
        }
    }
    else if (value.hash !== undefined) {
        issues.push({
            path: `${path}.hash`,
            code: 'invalid-hash',
            message: 'CRDT update hash must be a string when present.'
        });
    }

    return issues;
}

function validatePayloadBytes(
    payload: ApiJsonValue,
    path: string,
    maxPayloadBytes: number
): RallarCrdtValidationIssue[] {
    return byteLengthOfRallarCrdtJson(payload) > maxPayloadBytes
        ? [{ path, code: 'payload-too-large', message: `CRDT update payload exceeds ${maxPayloadBytes} bytes.` }]
        : [];
}

function validateSnapshotEnvelopeFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateNonEmptyString(value.snapshotId, `${path}.snapshotId`),
        ...validateNonNegativeInteger(value.schemaVersion, `${path}.schemaVersion`),
        ...validateAllowedVersion(value.schemaVersion, `${path}.schemaVersion`, {
            allowed: options.allowedSchemaVersions,
            code: 'schema-version-not-allowed'
        }),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`),
        ...validateNonNegativeInteger(value.maxLamport, `${path}.maxLamport`),
        ...validateStringArray(value.includedUpdateIds, `${path}.includedUpdateIds`),
        ...validateRallarCrdtDocumentRef(value.document, `${path}.document`, options),
        ...validateRequiredValue(value.value, `${path}.value`)
    ];
    if (isApiJsonObject(value.value) && value.value.kind === 'encrypted-json') {
        issues.push(...validateEncryptedJsonEnvelope(value.value, `${path}.value`, 'snapshot-body'));
    }
    issues.push(...validateSnapshotMetadata(value.metadata, `${path}.metadata`));

    if (typeof value.hash === 'string' && issues.length === 0) {
        const expected = hashRallarCrdtSnapshotEnvelope(value as RallarCrdtSnapshotEnvelope);
        if (value.hash !== expected) {
            issues.push({
                path: `${path}.hash`,
                code: 'hash-mismatch',
                message: 'CRDT snapshot hash does not match its canonical payload.'
            });
        }
    }
    else if (value.hash !== undefined) {
        issues.push({
            path: `${path}.hash`,
            code: 'invalid-hash',
            message: 'CRDT snapshot hash must be a string when present.'
        });
    }

    return issues;
}

function validateSyncRequestEnvelopeFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateRallarCrdtDocumentRef(value.document, `${path}.document`, options),
        ...validateNonEmptyString(value.requestId, `${path}.requestId`),
        ...validateNonEmptyString(value.replicaId, `${path}.replicaId`),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`),
        ...validateStringArray(value.knownUpdateIds, `${path}.knownUpdateIds`)
    ];
    if (value.missingUpdateIds !== undefined) {
        issues.push(...validateStringArray(value.missingUpdateIds, `${path}.missingUpdateIds`));
    }
    issues.push(...validateOptionalNonNegativeInteger(value.maxUpdateCount, `${path}.maxUpdateCount`));

    return issues;
}

function validateSyncResponseEnvelopeFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateRallarCrdtDocumentRef(value.document, `${path}.document`, options),
        ...validateNonEmptyString(value.requestId, `${path}.requestId`),
        ...validateNonEmptyString(value.responseId, `${path}.responseId`),
        ...validateNonEmptyString(value.replicaId, `${path}.replicaId`),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`)
    ];
    if (value.snapshot !== undefined) {
        issues.push(...validateSnapshotEnvelope(value.snapshot, `${path}.snapshot`, options));
    }
    if (!Array.isArray(value.updates)) {
        issues.push({
            path: `${path}.updates`,
            code: 'invalid-sync-response-updates',
            message: 'CRDT sync response updates must be an array.'
        });
    }
    else {
        value.updates.forEach((update, index) => {
            issues.push(
                ...validateUpdateEnvelope(update, `${path}.updates[${index}]`, options)
            );
        });
    }
    if (value.hasMore !== undefined && typeof value.hasMore !== 'boolean') {
        issues.push({
            path: `${path}.hasMore`,
            code: 'invalid-has-more',
            message: 'CRDT sync response hasMore must be boolean when present.'
        });
    }
    issues.push(...validateOptionalNonEmptyString(value.reason, `${path}.reason`));

    return issues;
}

function validateRoomDocumentRef(value: ApiJsonObject, path: string): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value.roomRef)) {
        return [
            {
                path: `${path}.roomRef`,
                code: 'missing-room-ref',
                message: 'Room-scoped CRDT documents require roomRef.'
            }
        ];
    }

    const roomRef = value.roomRef;
    const issues: RallarCrdtValidationIssue[] = [
        ...validateNonEmptyString(roomRef.applicationId, `${path}.roomRef.applicationId`),
        ...validateOptionalNonEmptyString(roomRef.workspaceId, `${path}.roomRef.workspaceId`),
        ...validateNonEmptyString(roomRef.groupId, `${path}.roomRef.groupId`)
    ];

    if (
        typeof value.applicationId === 'string' &&
        typeof roomRef.applicationId === 'string' &&
        value.applicationId !== roomRef.applicationId
    ) {
        issues.push({
            path: `${path}.roomRef.applicationId`,
            code: 'room-application-mismatch',
            message: 'Room ref applicationId must match document applicationId.'
        });
    }

    if (
        typeof value.workspaceId === 'string' &&
        typeof roomRef.workspaceId === 'string' &&
        value.workspaceId !== roomRef.workspaceId
    ) {
        issues.push({
            path: `${path}.roomRef.workspaceId`,
            code: 'room-workspace-mismatch',
            message: 'Room ref workspaceId must match document workspaceId.'
        });
    }

    return issues;
}

function validateOrSetAddOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateElementId(value.elementId, `${path}.elementId`, options),
        ...validateRequiredValue(value.value, `${path}.value`)
    ];
}

function validateOrSetRemoveOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateElementId(value.elementId, `${path}.elementId`, options),
        ...validateStringArray(value.observedAddUpdateIds, `${path}.observedAddUpdateIds`)
    ];
}

function validateRegisterSetOperation(value: ApiJsonObject, path: string): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];
    if (value.policy !== 'lww' && value.policy !== 'multi') {
        issues.push({
            path: `${path}.policy`,
            code: 'invalid-register-policy',
            message: 'CRDT register policy must be lww or multi.'
        });
    }
    issues.push(...validateRequiredValue(value.value, `${path}.value`));
    return issues;
}

function validateMapSetOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateMapKey(value.key, `${path}.key`, options),
        ...validateRequiredValue(value.value, `${path}.value`)
    ];
}

function validateMapDeleteOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateMapKey(value.key, `${path}.key`, options),
        ...validateStringArray(value.observedUpdateIds, `${path}.observedUpdateIds`)
    ];
}

function validateSequenceInsertOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateElementId(value.elementId, `${path}.elementId`, options),
        ...validatePositionId(value.positionId, `${path}.positionId`, options),
        ...validateRequiredValue(value.value, `${path}.value`)
    ];
}

function validateSequenceDeleteOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateElementId(value.elementId, `${path}.elementId`, options),
        ...validateStringArray(value.observedUpdateIds, `${path}.observedUpdateIds`)
    ];
}

function validateSequenceMoveOperation(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateElementId(value.elementId, `${path}.elementId`, options),
        ...validatePositionId(value.positionId, `${path}.positionId`, options),
        ...validateStringArray(value.observedUpdateIds, `${path}.observedUpdateIds`)
    ];
}

/** The contract decode checked every value present; a value the contract requires is refused when missing. */
function validateRequiredValue(value: ApiJsonValue | undefined, path: string): RallarCrdtValidationIssue[] {
    return value === undefined
        ? [{ path, code: 'unsupported-json-value', message: 'CRDT JSON values must not contain undefined.' }]
        : [];
}

function validateElementId(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateNonEmptyString(value, path),
        ...validateMaxStringLength(value, path, {
            maxLength: options.maxElementIdLength,
            code: 'element-id-too-large',
            label: 'CRDT elementId'
        })
    ];
}

function validatePositionId(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateNonEmptyString(value, path),
        ...validateMaxStringLength(value, path, {
            maxLength: options.maxElementIdLength,
            code: 'position-id-too-large',
            label: 'CRDT positionId'
        })
    ];
}

function validateMapKey(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    return [
        ...validateNonEmptyString(value, path),
        ...validateMaxStringLength(value, path, {
            maxLength: options.maxKeyLength,
            code: 'key-too-large',
            label: 'CRDT map key'
        })
    ];
}

function validateUndoRedoMetadata(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value)) {
        return [
            {
                path,
                code: 'invalid-undo-redo-metadata',
                message: 'CRDT undo/redo metadata must be an object.'
            }
        ];
    }
    return [
        ...validateNonEmptyString(value.actorId, `${path}.actorId`),
        ...validateNonEmptyString(value.targetOperationGroupId, `${path}.targetOperationGroupId`),
        ...validateStringArray(value.targetUpdateIds, `${path}.targetUpdateIds`)
    ];
}

function validateEncryptedJsonEnvelope(
    value: ApiJsonValue,
    path: string,
    plaintextType: RallarCrdtEncryptedJsonEnvelope['plaintextType']
): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value)) {
        return [
            {
                path,
                code: 'invalid-encrypted-json',
                message: 'CRDT encrypted JSON envelope must be an object.'
            }
        ];
    }

    const issues: RallarCrdtValidationIssue[] = [];
    if (value.kind !== 'encrypted-json') {
        issues.push({
            path: `${path}.kind`,
            code: 'invalid-encrypted-json-kind',
            message: 'CRDT encrypted JSON envelope kind must be encrypted-json.'
        });
    }
    if (value.format !== 'rallar.crdt.encrypted-json.v1') {
        issues.push({
            path: `${path}.format`,
            code: 'invalid-encrypted-json-format',
            message: 'CRDT encrypted JSON envelope format must be rallar.crdt.encrypted-json.v1.'
        });
    }
    if (value.algorithm !== 'AES-GCM-256') {
        issues.push({
            path: `${path}.algorithm`,
            code: 'invalid-encryption-algorithm',
            message: 'CRDT encrypted JSON algorithm must be AES-GCM-256.'
        });
    }
    if (value.plaintextType !== plaintextType) {
        issues.push({
            path: `${path}.plaintextType`,
            code: 'invalid-encrypted-plaintext-type',
            message: `CRDT encrypted JSON plaintextType must be ${plaintextType}.`
        });
    }
    issues.push(
        ...validateNonEmptyString(value.keyId, `${path}.keyId`),
        ...validateNonEmptyString(value.nonce, `${path}.nonce`),
        ...validateNonEmptyString(value.ciphertext, `${path}.ciphertext`),
        ...validateNonEmptyString(value.plaintextHash, `${path}.plaintextHash`),
        ...validateNonEmptyString(value.aadHash, `${path}.aadHash`),
        ...validateNonNegativeInteger(value.encryptedAtEpochMs, `${path}.encryptedAtEpochMs`)
    );
    if (value.visibleMetadataFields !== undefined) {
        issues.push(...validateStringArray(value.visibleMetadataFields, `${path}.visibleMetadataFields`));
    }
    return issues;
}

function validatePath(
    value: ApiJsonValue,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    if (!Array.isArray(value)) {
        return [
            {
                path,
                code: 'invalid-path',
                message: 'CRDT operation path must be an array of strings.'
            }
        ];
    }

    const issues: RallarCrdtValidationIssue[] = [];
    if (
        options.maxPathDepth !== undefined &&
        value.length > options.maxPathDepth
    ) {
        issues.push({
            path,
            code: 'path-too-deep',
            message: `CRDT operation path exceeds ${options.maxPathDepth} segments.`
        });
    }

    value.forEach((entry, index) => {
        if (typeof entry !== 'string' || entry.length === 0) {
            issues.push({
                path: `${path}[${index}]`,
                code: 'invalid-path-segment',
                message: 'CRDT operation path segments must be non-empty strings.'
            });
        }
        else if (
            options.maxPathSegmentLength !== undefined &&
            entry.length > options.maxPathSegmentLength
        ) {
            issues.push({
                path: `${path}[${index}]`,
                code: 'path-segment-too-large',
                message: `CRDT operation path segment exceeds ${options.maxPathSegmentLength} characters.`
            });
        }
    });
    return issues;
}

function validateStringArray(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    if (!Array.isArray(value)) {
        return [
            {
                path,
                code: 'invalid-string-array',
                message: 'Expected an array of strings.'
            }
        ];
    }

    return value.flatMap((entry, index) => validateNonEmptyString(entry, `${path}[${index}]`));
}

function validateSnapshotMetadata(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value)) {
        return [
            {
                path,
                code: 'invalid-snapshot-metadata',
                message: 'CRDT snapshot metadata must be an object.'
            }
        ];
    }

    const issues: RallarCrdtValidationIssue[] = [
        ...validateOptionalNonEmptyString(value.createdByReplicaId, `${path}.createdByReplicaId`),
        ...validateNonNegativeInteger(value.updateCount, `${path}.updateCount`),
        ...validateOptionalNonNegativeInteger(value.tombstoneCount, `${path}.tombstoneCount`),
        ...validateOptionalNonNegativeInteger(value.conflictCount, `${path}.conflictCount`),
        ...validateOptionalNonEmptyString(value.reason, `${path}.reason`)
    ];
    if (value.crdtState !== undefined) {
        issues.push(...validateCrdtStateSnapshot(value.crdtState, `${path}.crdtState`));
    }
    return issues;
}

function validateCausalFrontier(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value)) {
        return [
            {
                path,
                code: 'invalid-causal-frontier',
                message: 'CRDT causalFrontier must be an object.'
            }
        ];
    }
    const issues = validateStringArray(value.frontierUpdateIds, `${path}.frontierUpdateIds`);
    if (value.replicaClocks !== undefined && !isApiJsonObject(value.replicaClocks)) {
        issues.push({
            path: `${path}.replicaClocks`,
            code: 'invalid-replica-clocks',
            message: 'CRDT causalFrontier replicaClocks must be an object.'
        });
    }
    else if (isApiJsonObject(value.replicaClocks)) {
        for (const [replicaId, lamport] of Object.entries(value.replicaClocks)) {
            issues.push(
                ...validateNonEmptyString(replicaId, `${path}.replicaClocks.${replicaId}.replicaId`),
                ...validateNonNegativeInteger(lamport, `${path}.replicaClocks.${replicaId}`)
            );
        }
    }
    return issues;
}

function validateCrdtStateSnapshot(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    if (!isApiJsonObject(value)) {
        return [
            {
                path,
                code: 'invalid-crdt-state',
                message: 'CRDT snapshot state sidecar must be an object.'
            }
        ];
    }
    const issues: RallarCrdtValidationIssue[] = [];
    if (value.format !== 'rallar.crdt.state.v1') {
        issues.push({
            path: `${path}.format`,
            code: 'invalid-crdt-state-format',
            message: 'CRDT snapshot state sidecar format must be rallar.crdt.state.v1.'
        });
    }
    for (const key of ['registers', 'sets', 'maps', 'sequences']) {
        if (!isApiJsonObject(value[key])) {
            issues.push({
                path: `${path}.${key}`,
                code: 'invalid-crdt-state-section',
                message: `CRDT snapshot state ${key} must be an object.`
            });
        }
    }
    for (const key of ['counters', 'numbers']) {
        if (value[key] !== undefined && !isApiJsonObject(value[key])) {
            issues.push({
                path: `${path}.${key}`,
                code: 'invalid-crdt-state-section',
                message: `CRDT snapshot state ${key} must be an object when present.`
            });
        }
    }
    return issues;
}

function validateOperationPathOwnership(
    operation: RallarCrdtOperation,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];
    const schema = options.pathSchema;
    if (!schema || schema.mode !== 'strict') {
        return issues;
    }

    const declaredPathKeys = new Set<string>();
    for (const [index, entry] of schema.paths.entries()) {
        const entryPath = `${path}.pathSchema.paths[${index}]`;
        if (
            entry.kind !== 'register' &&
            entry.kind !== 'map' &&
            entry.kind !== 'orset' &&
            entry.kind !== 'sequence' &&
            entry.kind !== 'counter' &&
            entry.kind !== 'number'
        ) {
            issues.push({
                path: `${entryPath}.kind`,
                code: 'invalid-path-kind',
                message: 'CRDT strict path schema kind must be register, map, orset, sequence, counter, or number.'
            });
        }
        if (!Array.isArray(entry.path)) {
            issues.push({
                path: `${entryPath}.path`,
                code: 'invalid-path',
                message: 'CRDT strict path schema path must be an array.'
            });
            continue;
        }
        const pathKey = toPathKey(entry.path);
        if (declaredPathKeys.has(pathKey)) {
            issues.push({
                path: `${entryPath}.path`,
                code: 'duplicate-path-owner',
                message: 'CRDT strict path schema declares the same path twice.'
            });
        }
        declaredPathKeys.add(pathKey);
    }

    const requiredKind = operationPathKind(operation.kind);
    const exact = schema.paths.find(
        (entry) => toPathKey(entry.path) === toPathKey(operation.path)
    );
    if (!exact) {
        issues.push({
            path: `${path}.path`,
            code: 'crdt-path-not-declared',
            message: 'CRDT operation path is not declared in the strict path schema.'
        });
        return issues;
    }
    if (exact.kind !== requiredKind) {
        issues.push({
            path: `${path}.path`,
            code: 'crdt-path-kind-mismatch',
            message: `CRDT operation requires a ${requiredKind} path but schema declares ${exact.kind}.`
        });
    }

    for (const entry of schema.paths) {
        if (
            toPathKey(entry.path) !== toPathKey(exact.path) &&
            pathsOverlap(entry.path, exact.path)
        ) {
            issues.push({
                path: `${path}.path`,
                code: 'overlapping-path-owner',
                message: 'CRDT strict path schema must not declare overlapping parent/child paths.'
            });
            return issues;
        }
    }
    return issues;
}

function operationPathKind(kind: RallarCrdtOperationKind): RallarCrdtPathKind {
    switch (kind) {
        case 'register.set':
            return 'register';
        case 'map.set':
        case 'map.delete':
            return 'map';
        case 'orset.add':
        case 'orset.remove':
            return 'orset';
        case 'sequence.insert':
        case 'sequence.delete':
        case 'sequence.move':
            return 'sequence';
        case 'counter.add':
            return 'counter';
        case 'number.min':
        case 'number.max':
            return 'number';
    }
}

function pathsOverlap(left: RallarCrdtPath, right: RallarCrdtPath): boolean {
    const shorter = left.length <= right.length ? left : right;
    const longer = left.length <= right.length ? right : left;
    return shorter.every((segment, index) => longer[index] === segment);
}

function toPathKey(path: RallarCrdtPath): string {
    return JSON.stringify(path);
}

interface VersionAllowance {
    readonly allowed: readonly number[] | undefined;
    readonly code: string;
}

function validateAllowedVersion(
    value: ApiJsonValue,
    path: string,
    allowance: VersionAllowance
): RallarCrdtValidationIssue[] {
    const issues = validateNonNegativeInteger(value, path);
    if (
        allowance.allowed &&
        typeof value === 'number' &&
        Number.isInteger(value) &&
        !allowance.allowed.includes(value)
    ) {
        issues.push({
            path,
            code: allowance.code,
            message: `Version is not supported: ${value}.`
        });
    }
    return issues;
}

interface StringLengthLimit {
    readonly maxLength: number | undefined;
    readonly code: string;
    readonly label: string;
}

function validateMaxStringLength(
    value: ApiJsonValue,
    path: string,
    limit: StringLengthLimit
): RallarCrdtValidationIssue[] {
    return limit.maxLength !== undefined && typeof value === 'string' && value.length > limit.maxLength
        ? [{ path, code: limit.code, message: `${limit.label} exceeds ${limit.maxLength} characters.` }]
        : [];
}
