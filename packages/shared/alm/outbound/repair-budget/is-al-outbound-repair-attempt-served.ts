import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import { toALOutboundAttemptSendEffectIds } from '../to-al-outbound-effect-id.ts';

export interface ALOutboundRepairAttempt<TPrepared> {
    /** The sent row as the repair read it: it names every send its commits wrote, and never drops one. */
    readonly stored: ALStoredOutboundMessage;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly attemptIdentity: string;
}

/**
 * Whether a dispatch of the attempt would write nothing new: an earlier commit wrote every copy it plans. A plan that
 * tracks a receipt or a supersedence key is never served, since its dispatch also moves the receipt's deadline or the
 * key's last use.
 */
export function isALOutboundRepairAttemptServed<TPrepared>(attempt: ALOutboundRepairAttempt<TPrepared>): boolean {
    const { stored, plan, attemptIdentity } = attempt;
    if (plan.ackTracking !== undefined || plan.supersedenceTracking?.enabled || plan.preparedMessages.length === 0) {
        return false;
    }
    const written = new Set(stored.sendEffectIds);
    return toALOutboundAttemptSendEffectIds({
        msgId: stored.msgId,
        phase: 'immediate',
        attemptIdentity,
        preparedMessages: plan.preparedMessages
    }).every((effectId) => written.has(effectId));
}
