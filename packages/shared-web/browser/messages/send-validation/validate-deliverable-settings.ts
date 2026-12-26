import type { RallarWsSendInput } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

/** Refuses the settings under which a send can never deliver, on any carrier and in any room (D1384). */
export function validateDeliverableSettings(
    send: Pick<RallarWsSendInput<never>, 'ttlMs' | 'ttlHops' | 'qos' | 'peerId' | 'resourceId'>
): readonly RallarValidationIssue[] {
    return [
        ...validateLifetime(send),
        ...(send.resourceId !== undefined && isLatestWinsOnResource(send.qos)
            ? validateReplaceableDedup(send.qos)
            : [])
    ];
}

/** A lifetime, a hop budget or a freshness of 0 is over before the first copy is sent, on any carrier. */
export function validateMessageLifetimeNotZero(
    value: number | undefined,
    path: string
): readonly RallarValidationIssue[] {
    return value === 0
        ? [{
            path,
            code: 'expires-at-once',
            message: 'With 0 every message expires before it is sent: state 1 or more.'
        }]
        : [];
}

/** A peer send takes no hop limit of any size, which its own check refuses, so a limit of 0 gets no advice here. */
function validateLifetime(
    send: Pick<RallarWsSendInput<never>, 'ttlMs' | 'ttlHops' | 'qos' | 'peerId'>
): readonly RallarValidationIssue[] {
    const expiry = send.qos?.expiry;
    return [
        ...validateMessageLifetimeNotZero(send.ttlMs, '$.ttlMs'),
        ...(send.peerId === undefined ? validateMessageLifetimeNotZero(send.ttlHops, '$.ttlHops') : []),
        ...validateMessageLifetimeNotZero(expiry?.opts?.ttlHops, '$.qos.expiry.opts.ttlHops'),
        ...(expiry?.algo === 'fresh-until'
            ? validateMessageLifetimeNotZero(expiry.opts?.maxStalenessMs, '$.qos.expiry.opts.maxStalenessMs')
            : [])
    ];
}

/** Latest-wins without a `supersedenceKey` replaces by resource, the key `semantic-key` dedup drops repeats by. */
function isLatestWinsOnResource(qos: ALQosPolicyRequest | undefined): boolean {
    return qos?.supersedence?.algo === 'latest-wins' && qos.supersedence.opts?.supersedenceKey === undefined;
}

/**
 * Dedup by the resource drops every value that follows the first inside its window. Values that replace each other
 * normally come faster than the default window of 60 s ends; a window the send states is the app's own choice.
 */
export function validateReplaceableDedup(qos: ALQosPolicyRequest | undefined): readonly RallarValidationIssue[] {
    const dedup = qos?.dedup;
    return dedup?.algo === 'semantic-key' && dedup.opts?.semanticKey === undefined && dedup.opts?.windowMs === undefined
        ? [{
            path: '$.qos.dedup',
            code: 'drops-newer-values',
            message:
                'semantic-key without a semanticKey drops every later value of the resource for its default window of 60 s, so a newer value does not replace an older one: state a semanticKey per value or a windowMs, or leave dedup out. A windowMs longer than the gap between values still drops values.'
        }]
        : [];
}

/** A copy under a fanout limit of 0 goes to no neighbour. */
export function validateFanoutLimit(fanoutLimit: number | undefined): readonly RallarValidationIssue[] {
    return fanoutLimit === undefined || (Number.isSafeInteger(fanoutLimit) && fanoutLimit >= 1)
        ? []
        : [{
            path: '$.fanoutLimit',
            code: 'invalid-fanout-limit',
            message: 'A fanout limit names how many neighbours a copy goes to, from 1.'
        }];
}

/** A fixed list the send skips whole addresses nobody. */
export function validateListKeepsRecipient(
    recipientPeerIds: readonly string[],
    exceptPeerIds: readonly string[] | undefined
): readonly RallarValidationIssue[] {
    return recipientPeerIds.length > 0 && recipientPeerIds.every((peerId) => exceptPeerIds?.includes(peerId))
        ? [{
            path: '$.recipientPeerIds',
            code: 'empty-audience',
            message: 'Every session the send lists is one it skips in exceptPeerIds, so it reaches nobody.'
        }]
        : [];
}
