import type { ALStoredOutboundMessage } from './admission/al-outbound-admission-validation.ts';
import type { ALOutboundDispatchPhase, ALOutboundDispatchPlan } from './al-outbound-message-runtime.ts';
import { toALOutboundAttemptSendEffectIds } from './to-al-outbound-effect-id.ts';

/** A repair dispatch as its hint is about to commit it, with the message's sent row as the hint read it. */
export interface ALOutboundRepairDispatchServedInput<TPrepared> {
    /** The sent row names every send its commits wrote, and never drops one. */
    readonly stored: ALStoredOutboundMessage;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly phase: ALOutboundDispatchPhase;
    readonly attemptIdentity: string;
}

/**
 * Whether committing the repair dispatch would change no stored value but the versions: an earlier commit wrote every
 * send it plans, and its plan names nothing else `computeALOutboundDispatch` writes for a repair. A tracked receipt is
 * written again with a later deadline, and a supersedence key's last use is renewed, so a plan with either is never
 * served. The commit would also renew the retention of the message's owner and sent rows, which counts from a send; a
 * served dispatch sends nothing, so that retention stays counted from the last send.
 * The repair charge asks for any send of the attempt (`readRepairAttemptCommitted`), this check for every one: a later
 * plan of a charged attempt that adds a copy is charged nothing more, and its dispatch still writes that copy.
 */
export function isALOutboundRepairDispatchServed<TPrepared>(
    input: ALOutboundRepairDispatchServedInput<TPrepared>
): boolean {
    const { stored, plan, phase, attemptIdentity } = input;
    if (plan.ackTracking !== undefined || plan.supersedenceTracking?.enabled) {
        return false;
    }
    return toALOutboundAttemptSendEffectIds({
        msgId: stored.msgId,
        phase,
        attemptIdentity,
        preparedMessages: plan.preparedMessages
    }).every((effectId) => stored.sendEffectIds.includes(effectId));
}
