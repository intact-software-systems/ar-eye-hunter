import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    decodeCrdtObject,
    validateNonEmptyString,
    validateNonNegativeInteger,
    validateOptionalNonEmptyString,
    validateOptionalNonNegativeInteger,
    validateProtocolVersion
} from '@shared/crdt/crdt-field-validation.ts';
import {
    decodeRallarCrdtDocumentRef,
    type RallarCrdtCatchUpRequestEnvelope,
    type RallarCrdtCatchUpResponseEnvelope,
    type RallarCrdtValidationIssue,
    type RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import type { Either } from '@shared/resilience/Either.ts';

export function decodeRallarCrdtCatchUpRequestEnvelope(
    value: unknown,
    path: string,
    options: RallarCrdtValidationOptions
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtCatchUpRequestEnvelope> {
    return decodeCrdtObject<RallarCrdtCatchUpRequestEnvelope>(
        value,
        { path, code: 'invalid-catch-up-request', message: 'CRDT catch-up request must be an object.' },
        (fields) => validateCatchUpRequestFields(fields, path, options)
    );
}

export function decodeRallarCrdtCatchUpResponseEnvelope(
    value: unknown,
    path: string,
    options: RallarCrdtValidationOptions
): Either<readonly RallarCrdtValidationIssue[], RallarCrdtCatchUpResponseEnvelope> {
    return decodeCrdtObject<RallarCrdtCatchUpResponseEnvelope>(
        value,
        { path, code: 'invalid-catch-up-response', message: 'CRDT catch-up response must be an object.' },
        (fields) => validateCatchUpResponseFields(fields, path, options)
    );
}

function validateCatchUpRequestFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateNonEmptyString(value.requestId, `${path}.requestId`),
        ...validateNonEmptyString(value.replicaId, `${path}.replicaId`),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`),
        ...validateOptionalNonNegativeInteger(value.afterSequence, `${path}.afterSequence`),
        ...validateOptionalNonEmptyString(value.afterCursor, `${path}.afterCursor`),
        ...validateOptionalNonNegativeInteger(value.maxUpdateCount, `${path}.maxUpdateCount`)
    ];
    if (value.includeSnapshot !== undefined && typeof value.includeSnapshot !== 'boolean') {
        issues.push({
            path: `${path}.includeSnapshot`,
            code: 'invalid-include-snapshot',
            message: 'CRDT catch-up includeSnapshot must be boolean.'
        });
    }
    issues.push(...(decodeRallarCrdtDocumentRef(value.document, `${path}.document`, options).left ?? []));
    return issues;
}

function validateCatchUpResponseFields(
    value: ApiJsonObject,
    path: string,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [
        ...validateProtocolVersion(value.protocolVersion, `${path}.protocolVersion`),
        ...validateNonEmptyString(value.requestId, `${path}.requestId`),
        ...validateNonNegativeInteger(value.createdAtEpochMs, `${path}.createdAtEpochMs`)
    ];
    if (!isApiJsonObject(value.page)) {
        issues.push({
            path: `${path}.page`,
            code: 'invalid-catch-up-page',
            message: 'CRDT catch-up response page must be an object.'
        });
    }
    issues.push(...(decodeRallarCrdtDocumentRef(value.document, `${path}.document`, options).left ?? []));
    return issues;
}
