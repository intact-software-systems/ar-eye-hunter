import { decodeRallarCrdtDocumentTypePolicies, type RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import type { ApiV1CrdtConfiguration } from './api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from './decode-api-v1-configuration-values.ts';

export function decodeApiV1Crdt(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1CrdtConfiguration {
    const value = decoder.sourceValue('crdt.documentTypePolicies');
    try {
        const policies = decodeRallarCrdtDocumentTypePolicies(value);
        const keys = policies.map(toCrdtPolicyKey);
        if (new Set(keys).size !== keys.length) {
            decoder.sourceIssue(
                'crdt.documentTypePolicies',
                'duplicate-policy',
                'CRDT document type policies must not contain duplicate scopes.'
            );
        }
        // The first match wins. Keep an explicit final denial behind its exceptions.
        // A leading global kill switch must still take precedence.
        const last = policies.at(-1);
        const terminalDenial = last?.documentType === '*' && last.rollout === 'disabled' &&
            last.applicationId === undefined && last.workspaceId === undefined &&
            (last.scope === undefined || last.scope === 'any');
        const ordered = terminalDenial ? policies.slice(0, -1) : [...policies];
        ordered.sort((left, right) => toCrdtPolicyKey(left).localeCompare(toCrdtPolicyKey(right)));
        if (terminalDenial) {
            ordered.push(last);
        }
        return { documentTypePolicies: ordered };
    }
    catch {
        decoder.sourceIssue(
            'crdt.documentTypePolicies',
            'invalid-crdt-policy',
            'CRDT document type policies are invalid.'
        );
        return { documentTypePolicies: [] };
    }
}

function toCrdtPolicyKey(
    policy: RallarCrdtDocumentTypePolicy
): string {
    return [
        policy.applicationId ?? '*',
        policy.workspaceId ?? '*',
        policy.scope ?? 'any',
        policy.documentType
    ].join('\u0000');
}
