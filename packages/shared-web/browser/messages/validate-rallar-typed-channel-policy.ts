import { AL_DURABILITY_ALGOS } from '@shared/al-contracts/al-policy.ts';
import { decodeALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { AL_CHANNEL_PURPOSES } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import {
    validateEdgeOrderChannel,
    type UncheckedChannelOption
} from './edge-order/validate-edge-order-channel.ts';
import type {
    RallarStorageUnavailablePolicy,
    RallarTypedMessageChannelDefinition
} from './rallar-message-contracts.ts';

/** The definition as a JavaScript caller may pass it: any string, or nothing, in each field. */
export interface RallarTypedChannelPolicyInput {
    readonly topicId?: string;
    readonly purpose?: string;
    readonly access?: string;
    readonly durability?: string;
    readonly onStorageUnavailable?: string;
    readonly recovery?: UncheckedChannelOption;
    readonly publication?: UncheckedChannelOption;
    readonly onNoneKept?: UncheckedChannelOption;
    readonly order?: string;
    readonly onOrderGap?: UncheckedChannelOption;
    readonly orderGapWaitMs?: UncheckedChannelOption;
    readonly orderEntryWindowMs?: UncheckedChannelOption;
}

const RALLAR_STORAGE_UNAVAILABLE_POLICIES: readonly RallarStorageUnavailablePolicy[] = ['refuse', 'volatile'];
const RALLAR_TYPED_CHANNEL_ACCESSES: readonly RallarTypedMessageChannelDefinition['access'][] = ['members', 'granted'];

/** A realtime purpose belongs to `rallar.realtime` (D15, D52). */
export function validateRallarTypedChannelPolicy(
    definition: RallarTypedChannelPolicyInput
): readonly RallarValidationIssue[] {
    const issues: RallarValidationIssue[] = [];
    if (definition.purpose === 'realtime') {
        issues.push({
            path: '$.purpose',
            code: 'unsupported',
            message:
                'A realtime channel belongs to rallar.realtime; a typed channel is a command, a notification or a live channel.'
        });
    }
    else if (!AL_CHANNEL_PURPOSES.some((candidate) => candidate === definition.purpose)) {
        issues.push({
            path: '$.purpose',
            code: 'invalid-purpose',
            message: 'Purpose must be command, notification or live.'
        });
    }
    issues.push(...validateRallarChannelAccess(definition));
    issues.push(...validateRallarChannelDurability(definition));
    if (
        definition.onStorageUnavailable !== undefined &&
        !RALLAR_STORAGE_UNAVAILABLE_POLICIES.some((candidate) => candidate === definition.onStorageUnavailable)
    ) {
        issues.push({
            path: '$.onStorageUnavailable',
            code: 'invalid-on-storage-unavailable',
            message: 'onStorageUnavailable must be refuse or volatile.'
        });
    }
    issues.push(...validateRallarChannelRecovery(definition.recovery));
    issues.push(...validateRallarChannelPublication(definition));
    issues.push(...validateRallarChannelNoneKept(definition));
    issues.push(...validateEdgeOrderChannel(definition));
    return issues;
}

/** Grants are per exact topic, so a granted channel names the topic it publishes on (D500). */
function validateRallarChannelAccess(definition: RallarTypedChannelPolicyInput): readonly RallarValidationIssue[] {
    if (!RALLAR_TYPED_CHANNEL_ACCESSES.some((candidate) => candidate === definition.access)) {
        return [{ path: '$.access', code: 'invalid-access', message: 'Access must be members or granted.' }];
    }
    return definition.access === 'granted' && definition.topicId === undefined
        ? [{ path: '$.topicId', code: 'missing-topic-id', message: 'A granted channel names its topicId.' }]
        : [];
}

/** A live channel's values never wait in storage, so it declares no durability but `volatile` (D466). */
function validateRallarChannelDurability(definition: RallarTypedChannelPolicyInput): readonly RallarValidationIssue[] {
    const { durability } = definition;
    if (durability === undefined) {
        return [];
    }
    if (!AL_DURABILITY_ALGOS.some((candidate) => candidate === durability)) {
        return [{
            path: '$.durability',
            code: 'invalid-durability',
            message: 'Durability must be volatile, local-checkpoint, local-outbox or local-inbox.'
        }];
    }
    return definition.purpose === 'live' && durability !== 'volatile'
        ? [{ path: '$.durability', code: 'invalid-durability', message: 'A live channel is volatile.' }]
        : [];
}

/** Absent is valid: the channel declares no owner. Stated, it must be callable. */
function validateRallarChannelRecovery(
    recovery: UncheckedChannelOption | undefined
): readonly RallarValidationIssue[] {
    if (recovery === undefined) {
        return [];
    }
    const onResyncRequired = typeof recovery === 'object' && recovery !== null && 'onResyncRequired' in recovery
        ? recovery.onResyncRequired
        : undefined;
    if (typeof onResyncRequired === 'function') {
        return [];
    }
    return [{
        path: '$.recovery.onResyncRequired',
        code: 'invalid-recovery',
        message: 'recovery.onResyncRequired must be a function.'
    }];
}

/** Only a live channel paces its sends, and it always declares how (D466). */
function validateRallarChannelPublication(definition: RallarTypedChannelPolicyInput): readonly RallarValidationIssue[] {
    if (definition.purpose !== 'live') {
        return definition.publication === undefined
            ? []
            : [{ path: '$.publication', code: 'unsupported', message: 'Only a live channel declares a publication.' }];
    }
    if (definition.publication === undefined) {
        return [{
            path: '$.publication',
            code: 'missing-publication',
            message: 'A live channel declares its publication: cadenceMs, retainNewest and drain.'
        }];
    }
    return decodeALPublicationPolicy(definition.publication).left ?? [];
}

/** Only a live channel's values are refused unreceipted for coming too late, so only it hears of that. */
function validateRallarChannelNoneKept(definition: RallarTypedChannelPolicyInput): readonly RallarValidationIssue[] {
    if (definition.onNoneKept === undefined) {
        return [];
    }
    if (definition.purpose !== 'live') {
        return [{ path: '$.onNoneKept', code: 'unsupported', message: 'Only a live channel takes onNoneKept.' }];
    }
    return typeof definition.onNoneKept === 'function'
        ? []
        : [{ path: '$.onNoneKept', code: 'invalid-none-kept-handler', message: 'onNoneKept must be a function.' }];
}
