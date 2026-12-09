import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../api/api-json-value.ts';
import { Either } from '../resilience/Either.ts';
import { RALLAR_CRDT_PROTOCOL_VERSION, type RallarCrdtValidationIssue } from './crdt-types.ts';

export function decodeCrdtObject<T>(
    value: unknown,
    notAnObject: RallarCrdtValidationIssue,
    validateFields: (fields: ApiJsonObject) => RallarCrdtValidationIssue[]
): Either<readonly RallarCrdtValidationIssue[], T> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft([notAnObject]);
    }

    const issues = validateFields(value);
    return issues.length === 0 ? Either.ofRight(value as T) : Either.ofLeft(issues);
}

export function validateProtocolVersion(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return value === RALLAR_CRDT_PROTOCOL_VERSION
        ? []
        : [{ path, code: 'unknown-protocol-version', message: `Expected ${RALLAR_CRDT_PROTOCOL_VERSION}.` }];
}

export function validateNonNegativeInteger(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return Number.isInteger(value) && (value as number) >= 0
        ? []
        : [{ path, code: 'invalid-non-negative-integer', message: 'Expected a non-negative integer.' }];
}

export function validateOptionalNonNegativeInteger(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return value === undefined ? [] : validateNonNegativeInteger(value, path);
}

export function validateFiniteNumber(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return typeof value === 'number' && Number.isFinite(value)
        ? []
        : [{ path, code: 'invalid-finite-number', message: 'Expected a finite number.' }];
}

export function validateNonEmptyString(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return typeof value === 'string' && value.trim().length > 0
        ? []
        : [{ path, code: 'invalid-non-empty-string', message: 'Expected a non-empty string.' }];
}

export function validateOptionalNonEmptyString(value: ApiJsonValue, path: string): RallarCrdtValidationIssue[] {
    return value === undefined ? [] : validateNonEmptyString(value, path);
}
