import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';

/** Duplicate scopes have no unambiguous precedence. */
export function orderCrdtDocumentPolicies(
    policies: readonly RallarCrdtDocumentTypePolicy[]
): readonly RallarCrdtDocumentTypePolicy[] | undefined {
    if (new Set(policies.map(toCrdtPolicyKey)).size !== policies.length) {
        return undefined;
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
    return ordered;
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
