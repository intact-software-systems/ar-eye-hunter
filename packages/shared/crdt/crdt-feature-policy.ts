import type { RallarCrdtQuotaPolicy, RallarCrdtRetentionPolicy } from './crdt-durable-log.ts';
import type { RallarCrdtDocumentRef, RallarCrdtDocumentScope } from './crdt-types.ts';

export type RallarCrdtRolloutLabel =
    | 'disabled'
    | 'experimental-local'
    | 'experimental-live'
    | 'durable-beta'
    | 'production';

export type RallarCrdtFeatureOperation =
    | 'open'
    | 'local-apply'
    | 'network-send'
    | 'ws-send'
    | 'rtc-send'
    | 'durable-append'
    | 'durable-catch-up'
    | 'peer-catch-up'
    | 'admin-export'
    | 'projection-rebuild';

export type RallarCrdtFeatureDecisionCode =
    | 'allowed'
    | 'feature-disabled'
    | 'rollout-disabled'
    | 'document-read-only'
    | 'rtc-disabled'
    | 'ws-disabled'
    | 'network-disabled'
    | 'durable-append-disabled'
    | 'peer-catch-up-disabled'
    | 'app-scope-disabled'
    | 'custom-scope-disabled'
    | 'graph-disabled'
    | 'sequence-text-disabled';

export interface RallarCrdtFeatureFlags {
    readonly networkSend?: boolean;
    readonly ws?: boolean;
    readonly rtc?: boolean;
    readonly durableAppend?: boolean;
    readonly peerCatchUp?: boolean;
    readonly readOnly?: boolean;
    readonly appScope?: boolean;
    readonly customScope?: boolean;
    readonly graphDocuments?: boolean;
    readonly sequenceTextDocuments?: boolean;
    readonly killSwitchReason?: string;
}

export interface RallarCrdtDocumentTypePolicy {
    readonly roomGuestAccess?: 'owner' | 'contributor' | 'director';
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: RallarCrdtDocumentScope | 'any';
    readonly documentType: string | '*';
    readonly rollout: RallarCrdtRolloutLabel;
    readonly flags?: RallarCrdtFeatureFlags;
    readonly quota?: RallarCrdtQuotaPolicy;
    readonly retention?: RallarCrdtRetentionPolicy;
    readonly sensitiveFields?: readonly string[];
}

export interface RallarCrdtFeatureDecision {
    readonly allowed: boolean;
    readonly code: RallarCrdtFeatureDecisionCode;
    readonly reason: string;
    readonly rollout: RallarCrdtRolloutLabel;
    readonly retryable: boolean;
    readonly policy?: RallarCrdtDocumentTypePolicy;
}

export interface RallarCrdtFeaturePolicyInput {
    readonly document: RallarCrdtDocumentRef;
    readonly operation: RallarCrdtFeatureOperation;
    readonly policies?: readonly RallarCrdtDocumentTypePolicy[];
}

export function evaluateRallarCrdtFeaturePolicy(
    input: RallarCrdtFeaturePolicyInput
): RallarCrdtFeatureDecision {
    const policy = selectRallarCrdtDocumentTypePolicy(input.document, input.policies ?? []);
    const rollout = policy?.rollout ?? 'production';
    const flags = policy?.flags;
    const disabledReason = flags?.killSwitchReason ?? 'CRDT document type is disabled by rollout policy.';

    if (rollout === 'disabled') {
        return deny({ code: 'rollout-disabled', reason: disabledReason, rollout, policy });
    }

    if (input.document.scope === 'app' && flags?.appScope === false) {
        return deny({
            code: 'app-scope-disabled',
            reason: 'App-scoped CRDT documents are disabled by policy.',
            rollout,
            policy
        });
    }
    if (input.document.scope === 'custom' && flags?.customScope === false) {
        return deny({
            code: 'custom-scope-disabled',
            reason: 'Custom-scoped CRDT documents are disabled by policy.',
            rollout,
            policy
        });
    }

    if (
        flags?.readOnly &&
        ['local-apply', 'network-send', 'ws-send', 'rtc-send', 'durable-append'].includes(
            input.operation
        )
    ) {
        return deny({
            code: 'document-read-only',
            reason: 'CRDT document is forced read-only by policy.',
            rollout,
            policy
        });
    }

    if (
        flags?.networkSend === false &&
        ['network-send', 'ws-send', 'rtc-send'].includes(input.operation)
    ) {
        return deny({
            code: 'network-disabled',
            reason: 'CRDT network send is disabled by policy.',
            rollout,
            policy
        });
    }
    if (flags?.ws === false && input.operation === 'ws-send') {
        return deny({
            code: 'ws-disabled',
            reason: 'CRDT WS send is disabled by policy.',
            rollout,
            policy
        });
    }
    if (flags?.rtc === false && input.operation === 'rtc-send') {
        return deny({
            code: 'rtc-disabled',
            reason: 'CRDT RTC send is disabled by policy.',
            rollout,
            policy
        });
    }
    if (
        flags?.durableAppend === false &&
        (input.operation === 'durable-append' || input.operation === 'durable-catch-up')
    ) {
        return deny({
            code: 'durable-append-disabled',
            reason: 'CRDT durable append is disabled by policy.',
            rollout,
            policy
        });
    }
    if (flags?.peerCatchUp === false && input.operation === 'peer-catch-up') {
        return deny({
            code: 'peer-catch-up-disabled',
            reason: 'CRDT peer catch-up is disabled by policy.',
            rollout,
            policy
        });
    }
    if (flags?.graphDocuments === false && input.document.documentType === 'graph') {
        return deny({
            code: 'graph-disabled',
            reason: 'Graph CRDT documents are disabled by policy.',
            rollout,
            policy
        });
    }
    if (
        flags?.sequenceTextDocuments === false &&
        ['text', 'rich-text', 'sequence'].includes(input.document.documentType)
    ) {
        return deny({
            code: 'sequence-text-disabled',
            reason: 'Sequence/text CRDT documents are disabled by policy.',
            rollout,
            policy
        });
    }

    return {
        allowed: true,
        code: 'allowed',
        reason: 'CRDT operation is allowed by policy.',
        rollout,
        retryable: false,
        policy
    };
}

export function selectRallarCrdtDocumentTypePolicy(
    document: RallarCrdtDocumentRef,
    policies: readonly RallarCrdtDocumentTypePolicy[]
): RallarCrdtDocumentTypePolicy | undefined {
    return policies.find((policy) => {
        if (policy.applicationId !== undefined && policy.applicationId !== document.applicationId) {
            return false;
        }
        if (policy.workspaceId !== undefined && policy.workspaceId !== document.workspaceId) {
            return false;
        }
        if (policy.scope !== undefined && policy.scope !== 'any' && policy.scope !== document.scope) {
            return false;
        }
        return policy.documentType === '*' || policy.documentType === document.documentType;
    });
}

interface DenyInput {
    readonly code: Exclude<RallarCrdtFeatureDecisionCode, 'allowed'>;
    readonly reason: string;
    readonly rollout: RallarCrdtRolloutLabel;
    readonly policy: RallarCrdtDocumentTypePolicy | undefined;
}

function deny(input: DenyInput): RallarCrdtFeatureDecision {
    return {
        allowed: false,
        code: input.code,
        reason: input.reason,
        rollout: input.rollout,
        retryable: false,
        policy: input.policy
    };
}
