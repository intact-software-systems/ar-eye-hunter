import {
    decodeRecord,
    exact,
    fail,
    nonEmptyString,
    nonNegativeInteger,
    nullableString,
    type WireValue
} from './wire-fields.ts';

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
