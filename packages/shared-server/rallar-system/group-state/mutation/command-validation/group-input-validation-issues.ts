import { hasAtMostCharacters } from '@shared/api/group-directory/group-text-limits.ts';

import { decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';

export interface GroupInputFieldRule {
    readonly key: string;
    readonly kind: 'string' | 'boolean' | 'positive-integer' | 'nonnegative-integer' | 'object' | 'enum';
    readonly required?: boolean;
    readonly nullable?: boolean;
    readonly allowed?: readonly string[];
    /** The most characters of a string. */
    readonly maxLength?: number;
    /** The largest value an integer field may carry. */
    readonly max?: number;
    readonly label?: string;
}

export function isGroupInputRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateGroupInputFields(
    input: Readonly<Record<string, unknown>>,
    rules: readonly GroupInputFieldRule[],
    prefix: string
): readonly TypeError[] {
    const issues: TypeError[] = [];
    for (const rule of rules) {
        const value = input[rule.key];
        if ((value === undefined && !rule.required) || (value === null && rule.nullable)) {
            continue;
        }
        const label = rule.label ?? `${prefix} ${rule.key}`;
        const message = resolveGroupInputFieldIssue(value, rule, label);
        if (message) {
            issues.push(new TypeError(message));
        }
    }
    return issues;
}

export function validateGroupInputKeys(value: object, allowed: readonly string[], label: string): readonly TypeError[] {
    return Object.keys(value).filter((key) => !allowed.includes(key))
        .map((key) => new TypeError(`${label} has unexpected key: ${key}`));
}

function resolveGroupInputFieldIssue(value: unknown, rule: GroupInputFieldRule, label: string): string | undefined {
    switch (rule.kind) {
        case 'string':
            if (typeof value !== 'string' || value.length === 0) {
                return `${label} must be a non-empty string`;
            }
            return rule.maxLength === undefined || hasAtMostCharacters(value, rule.maxLength)
                ? undefined
                : `${label} must be at most ${rule.maxLength} characters`;
        case 'boolean':
            return typeof value === 'boolean' ? undefined : `${label} must be a boolean`;
        case 'positive-integer':
            if (!(typeof value === 'number' && Number.isSafeInteger(value) && value > 0)) {
                return `${label} must be a positive safe integer`;
            }
            return rule.max === undefined || value <= rule.max ? undefined : `${label} must be at most ${rule.max}`;
        case 'nonnegative-integer':
            if (!(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) {
                return `${label} must be a non-negative safe integer`;
            }
            return rule.max === undefined || value <= rule.max ? undefined : `${label} must be at most ${rule.max}`;
        case 'object':
            return isGroupInputRecord(value) ? undefined : `${label} must be an object`;
        case 'enum':
            return typeof value === 'string' && rule.allowed?.includes(value) ? undefined : `${label} is invalid`;
    }
}

export function validateGroupInputJson(value: unknown, label: string): readonly TypeError[] {
    try {
        decodeJsonWireValue(value, label);
        return [];
    }
    catch (error) {
        return [error instanceof TypeError ? error : new TypeError(`${label} must be JSON-safe`)];
    }
}
