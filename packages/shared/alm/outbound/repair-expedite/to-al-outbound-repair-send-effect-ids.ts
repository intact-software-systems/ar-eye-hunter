import type { ALOutboundDispatchAdmission } from '../al-outbound-dispatch-admission.ts';

/** The send rows a repair dispatch's commit wrote, which the lane expedites in the running batch; none for a lost commit. */
export function toALOutboundRepairSendEffectIds<TPrepared>(
    result: ALOutboundDispatchAdmission.Result<TPrepared>
): readonly string[] {
    const effects = result.committed ? result.computed.bundle?.durableEffects ?? [] : [];
    return effects.filter((effect) => effect.payload.kind === 'send-prepared').map((effect) => effect.effectId);
}
