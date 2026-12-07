import type { ApiJsonValue } from '../api/api-json-value.ts';
import type { RallarCrdtDocumentTypePolicy } from './crdt-feature-policy.ts';
import { decodeFlags, decodePolicyRecord, decodeQuota, decodeRetention, nonEmptyString, optionalNonEmptyString } from './crdt-policy-settings.ts';

const POLICY_KEYS = new Set([
    'roomGuestAccess',
    'applicationId',
    'workspaceId',
    'scope',
    'documentType',
    'rollout',
    'flags',
    'quota',
    'retention',
    'sensitiveFields'
]);
const SCOPES = ['room', 'principal', 'app', 'custom', 'any'] as const;
const ROLLOUTS = [
    'disabled',
    'experimental-local',
    'experimental-live',
    'durable-beta',
    'production'
] as const;

export function decodeRallarCrdtDocumentTypePolicies(
    value: unknown
): readonly RallarCrdtDocumentTypePolicy[] {
    if (!Array.isArray(value)) {
        throw new TypeError('CRDT document policies must be an array');
    }
    if (value.length === 0) {
        throw new TypeError('CRDT document policies must not be empty');
    }
    return value.map(decodeRallarCrdtDocumentTypePolicy);
}

export function decodeRallarCrdtDocumentTypePolicy(
    value: unknown
): RallarCrdtDocumentTypePolicy {
    const policy = decodePolicyRecord(value, POLICY_KEYS, 'CRDT document policy');
    const documentType = nonEmptyString(policy.documentType, 'policy.documentType');
    const rolloutName = nonEmptyString(policy.rollout, 'policy.rollout');
    const rollout = ROLLOUTS.find(option => option === rolloutName);
    if (rollout === undefined) {
        throw new TypeError('policy.rollout is invalid');
    }

    const applicationId = optionalNonEmptyString(policy.applicationId, 'policy.applicationId');
    const workspaceId = optionalNonEmptyString(policy.workspaceId, 'policy.workspaceId');
    const scopeName = optionalNonEmptyString(policy.scope, 'policy.scope');
    const scope = SCOPES.find(option => option === scopeName);
    if (scopeName !== undefined && scope === undefined) {
        throw new TypeError('policy.scope is invalid');
    }

    const roomGuestAccess = policy.roomGuestAccess;
    if (roomGuestAccess !== undefined && (scope !== 'room' || documentType === '*' ||
        (roomGuestAccess !== 'owner' && roomGuestAccess !== 'contributor' && roomGuestAccess !== 'director'))) {
        throw new TypeError('roomGuestAccess requires an exact room document type and owner, contributor or director permission');
    }
    return {
        ...(roomGuestAccess === undefined ? {} : { roomGuestAccess }),
        documentType,
        rollout,
        ...(applicationId === undefined ? {} : { applicationId }),
        ...(workspaceId === undefined ? {} : { workspaceId }),
        ...(scope === undefined ? {} : { scope }),
        ...(policy.flags === undefined ? {} : { flags: decodeFlags(policy.flags) }),
        ...(policy.quota === undefined ? {} : { quota: decodeQuota(policy.quota) }),
        ...(policy.retention === undefined ? {} : { retention: decodeRetention(policy.retention) }),
        ...(policy.sensitiveFields === undefined
            ? {}
            : { sensitiveFields: decodeSensitiveFields(policy.sensitiveFields) })
    };
}

function decodeSensitiveFields(value: ApiJsonValue): readonly string[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new TypeError('policy.sensitiveFields must be a non-empty array');
    }
    const fields = value.map((field, index) => nonEmptyString(field, `policy.sensitiveFields[${index}]`));
    if (new Set(fields).size !== fields.length) {
        throw new TypeError('policy.sensitiveFields must not contain duplicates');
    }
    return fields;
}
