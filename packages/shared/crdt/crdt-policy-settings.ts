import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../api/api-json-value.ts';
import type { RallarCrdtQuotaPolicy, RallarCrdtRetentionPolicy } from './crdt-durable-log.ts';
import type { RallarCrdtFeatureFlags } from './crdt-feature-policy.ts';

const FLAG_KEYS = new Set([
    'networkSend',
    'ws',
    'rtc',
    'durableAppend',
    'peerCatchUp',
    'readOnly',
    'appScope',
    'customScope',
    'graphDocuments',
    'sequenceTextDocuments',
    'killSwitchReason'
] as const);
const QUOTA_KEYS = new Set([
    'maxUpdateBytes',
    'maxDocumentBytes',
    'maxUpdateCount',
    'maxPendingUpdatesPerReplica',
    'maxUpdatesPerMinutePerActor'
] as const);
const RETENTION_KEYS = new Set([
    'mode',
    'ttlMs',
    'sensitivePayloads',
    'reason'
]);
const RETENTION_MODES = ['retain', 'redact-after', 'delete-after'] as const;

export function decodeFlags(value: ApiJsonValue): RallarCrdtFeatureFlags {
    const flags = decodePolicyRecord(value, FLAG_KEYS, 'policy.flags');
    const result: { -readonly [Key in keyof RallarCrdtFeatureFlags]: RallarCrdtFeatureFlags[Key] } = {};
    for (const key of FLAG_KEYS) {
        const field = flags[key];
        if (field === undefined) {
            continue;
        }
        if (key === 'killSwitchReason') {
            result[key] = nonEmptyString(field, `policy.flags.${key}`);
        }
        else if (typeof field === 'boolean') {
            result[key] = field;
        }
        else {
            throw new TypeError(`policy.flags.${key} must be boolean`);
        }
    }
    return result;
}

export function decodeQuota(value: ApiJsonValue): RallarCrdtQuotaPolicy {
    const quota = decodePolicyRecord(value, QUOTA_KEYS, 'policy.quota');
    if (Object.keys(quota).length === 0) {
        throw new TypeError('policy.quota must not be empty');
    }
    const result: Record<string, number> = {};
    for (const key of QUOTA_KEYS) {
        if (quota[key] !== undefined) {
            result[key] = positiveSafeInteger(quota[key], `policy.quota.${key}`);
        }
    }
    return result;
}

export function decodeRetention(value: ApiJsonValue): RallarCrdtRetentionPolicy {
    const retention = decodePolicyRecord(value, RETENTION_KEYS, 'policy.retention');
    const modeName = nonEmptyString(retention.mode, 'policy.retention.mode');
    const mode = RETENTION_MODES.find(option => option === modeName);
    if (mode === undefined) {
        throw new TypeError('policy.retention.mode is invalid');
    }
    const ttlMs = retention.ttlMs === undefined
        ? undefined
        : positiveSafeInteger(retention.ttlMs, 'policy.retention.ttlMs');
    if (mode !== 'retain' && ttlMs === undefined) {
        throw new TypeError(`policy.retention.ttlMs is required for ${mode}`);
    }
    if (
        retention.sensitivePayloads !== undefined &&
        typeof retention.sensitivePayloads !== 'boolean'
    ) {
        throw new TypeError('policy.retention.sensitivePayloads must be boolean');
    }
    const reason = optionalNonEmptyString(retention.reason, 'policy.retention.reason');
    return {
        mode,
        ...(ttlMs === undefined ? {} : { ttlMs }),
        ...(retention.sensitivePayloads === undefined
            ? {}
            : { sensitivePayloads: retention.sensitivePayloads }),
        ...(reason === undefined ? {} : { reason })
    };
}

export function decodePolicyRecord(
    value: unknown,
    allowedKeys: ReadonlySet<string>,
    label: string
): ApiJsonObject {
    if (!isApiJsonObject(value)) {
        throw new TypeError(`${label} must be an object`);
    }
    for (const key of Object.keys(value)) {
        if (!allowedKeys.has(key)) {
            throw new TypeError(`${label} has unknown field ${key}`);
        }
    }
    return value;
}

export function optionalNonEmptyString(value: ApiJsonValue | undefined, label: string): string | undefined {
    return value === undefined ? undefined : nonEmptyString(value, label);
}

export function nonEmptyString(value: ApiJsonValue | undefined, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new TypeError(`${label} must be a non-empty string`);
    }
    return value;
}

function positiveSafeInteger(value: ApiJsonValue | undefined, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError(`${label} must be a positive safe integer`);
    }
    return value;
}
