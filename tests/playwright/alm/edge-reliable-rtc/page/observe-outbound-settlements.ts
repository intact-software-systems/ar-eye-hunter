import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';

import type { EdgeTrialSettlement } from '../edge-trial-contract.ts';

/**
 * Notes every settlement that the page's carriers state: each try with its reason, each confirmation, each end. The page
 * hands them all to its link estimates already, for its own messages and for those it passes on, so listening there
 * changes nothing the product does.
 */
export function observeOutboundSettlements(): readonly EdgeTrialSettlement[] {
    const settlements: EdgeTrialSettlement[] = [];
    const { recordSettlement } = ALOutboundLinkEstimates.prototype;
    ALOutboundLinkEstimates.prototype.recordSettlement = function (settlement, atMonotonicMs) {
        const noted = toEdgeTrialSettlement(settlement, Date.now());
        if (noted !== undefined) {
            settlements.push(noted);
        }
        recordSettlement.call(this, settlement, atMonotonicMs);
    };
    return settlements;
}

/** Undefined for a settlement that says nothing of a try, a confirmation or an end. */
export function toEdgeTrialSettlement(settlement: ALDeliverySettlement, atMs: number): EdgeTrialSettlement | undefined {
    const { msgId, carrier } = settlement;
    switch (settlement.kind) {
        case 'attempt-started':
        case 'attempt-settled': {
            const attemptIdentity = decodeALOutboundSendEffectId(settlement.attemptId).right?.attemptIdentity;
            return {
                atMs,
                msgId,
                carrier,
                kind: settlement.kind,
                attemptId: settlement.attemptId,
                // A try that awaits no receipt, as a control's, may have an id of another form.
                reason: attemptIdentity === undefined
                    ? 'unknown'
                    : resolveALOutboundAttemptDispatchKind(attemptIdentity),
                ...(settlement.kind === 'attempt-settled' && {
                    outcome: settlement.outcome,
                    ...(settlement.outcome !== 'sent' && { detail: settlement.detail })
                })
            };
        }
        case 'acknowledgement':
            return {
                atMs,
                msgId,
                carrier,
                kind: settlement.kind,
                confirmed: settlement.confirmedRecipientPeerIds,
                complete: settlement.complete
            };
        case 'receipt-exhausted':
        case 'not-yet-in-sync-exhausted':
        case 'relay-rejected':
        case 'expired':
            return { atMs, msgId, carrier, kind: settlement.kind };
        default:
            return undefined;
    }
}
