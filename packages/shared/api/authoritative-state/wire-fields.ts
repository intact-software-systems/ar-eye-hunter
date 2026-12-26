import type { ApiJsonValue } from '../api-json-value.ts';
import type { GroupRef, GroupStateCausalRevision } from '../group-types.ts';

/** A field of a decoded wire object; undefined when its key is absent. */
export type WireValue = ApiJsonValue | undefined;
export type WireObject = Readonly<Record<string, WireValue>>;

const AUDIT_KEYS = ['atEpochMs', 'actor', 'reason', 'traceId', 'requestId'];

export function assertAudit(value: WireValue, label: string): void {
    const audit = decodeRecord(value, label);
    exact(audit, AUDIT_KEYS, label);
    nonNegativeInteger(audit.atEpochMs, `${label}.atEpochMs`);
    assertActor(audit.actor, `${label}.actor`);
    nullableString(audit.reason, `${label}.reason`);
    nullableString(audit.traceId, `${label}.traceId`);
    nullableString(audit.requestId, `${label}.requestId`);
}

export function assertActor(value: WireValue, label: string): void {
    const actor = decodeRecord(value, label);
    if (actor.kind === 'principal') {
        exact(actor, ['kind', 'principalId'], label);
        nonEmptyString(actor.principalId, `${label}.principalId`);
        return;
    }
    if (actor.kind === 'session') {
        exact(actor, ['kind', 'sessionId', 'principalId'], label);
        nonEmptyString(actor.sessionId, `${label}.sessionId`);
        nonEmptyString(actor.principalId, `${label}.principalId`);
        return;
    }
    if (actor.kind === 'service') {
        exact(actor, ['kind', 'serviceId'], label);
        nonEmptyString(actor.serviceId, `${label}.serviceId`);
        return;
    }
    fail(`${label}.kind is invalid`);
}

export function nullableAudit(value: WireValue, label: string): void {
    if (value !== null) {
        assertAudit(value, label);
    }
}

export function sameGroupRef(value: WireObject, ref: GroupRef, label: string): void {
    if (
        value.applicationId !== ref.applicationId ||
        value.workspaceId !== ref.workspaceId ||
        value.groupId !== ref.groupId
    ) {
        fail(`${label} scope is inconsistent`);
    }
}

export function causalRevision(
    value: WireValue,
    label: string
): GroupStateCausalRevision {
    const causal = decodeRecord(value, label);
    exact(causal, ['groupRevision', 'presenceRevision'], label);
    nonNegativeInteger(causal.groupRevision, `${label}.groupRevision`);
    nonNegativeInteger(causal.presenceRevision, `${label}.presenceRevision`);
    return {
        groupRevision: causal.groupRevision,
        presenceRevision: causal.presenceRevision
    };
}

export function decodeRecord(value: unknown, label: string): WireObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail(`${label} must be an object`);
    }
    return value as WireObject;
}

export function decodeArray(value: unknown, label: string): readonly WireValue[] {
    if (!Array.isArray(value)) {
        fail(`${label} must be an array`);
    }
    return value;
}

export function decodeStringArray(value: unknown, label: string): string[] {
    const values = decodeArray(value, label);
    const strings: string[] = [];
    for (const item of values) {
        nonEmptyString(item, `${label} item`);
        strings.push(item);
    }
    return strings;
}

export function enumValue(value: WireValue, allowed: readonly string[], label: string): void {
    if (typeof value !== 'string' || !allowed.includes(value)) {
        fail(`${label} is invalid`);
    }
}

export function exact(value: WireObject, keys: readonly string[], label: string): void {
    const missing = keys.find((key) => !Object.hasOwn(value, key));
    if (missing) {
        fail(`${label} is missing ${missing}`);
    }
    const allowed = new Set(keys);
    const extra = Object.keys(value).find((key) => !allowed.has(key));
    if (extra !== undefined) {
        fail(`${label} has unexpected ${extra}`);
    }
}

export function nonEmptyString(value: WireValue, label: string): asserts value is string {
    if (typeof value !== 'string' || value.length === 0) {
        fail(`${label} is invalid`);
    }
}

export function nullableString(value: WireValue, label: string): void {
    if (value !== null) {
        nonEmptyString(value, label);
    }
}

export function nullableNonNegativeInteger(value: WireValue, label: string): asserts value is number | null {
    if (value !== null) {
        nonNegativeInteger(value, label);
    }
}

export function nullablePositiveInteger(value: WireValue, label: string): void {
    if (value !== null) {
        positiveInteger(value, label);
    }
}

export function nonNegativeInteger(value: WireValue, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || Number(value) < 0) {
        fail(`${label} is invalid`);
    }
}

export function positiveInteger(value: WireValue, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || Number(value) < 1) {
        fail(`${label} is invalid`);
    }
}

export function fail(message: string): never {
    throw new TypeError(message);
}
