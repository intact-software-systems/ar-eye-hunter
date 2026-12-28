import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALSupersedenceInput } from '../../../al-contracts/al-runtime.ts';
import { toALMessageCreatedAtMs } from '../../../al-contracts/expiry/to-al-message-created-at-ms.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';

/** The supersedence an admission of `msg` fences on: its plan's enabled key; undefined for a plan that tracks none. */
export function toALOutboundSupersedenceInput<TPrepared>(
    msg: ALMessage,
    plan: ALOutboundDispatchPlan<TPrepared>
): ALSupersedenceInput | undefined {
    const tracking = plan.supersedenceTracking;
    return tracking?.enabled && tracking.key
        ? {
            key: tracking.key,
            msgId: msg.id.msgId,
            replacesMsgId: tracking.replacesMsgId,
            seq: msg.ordering?.seq,
            ts: toALMessageCreatedAtMs(msg)
        }
        : undefined;
}
