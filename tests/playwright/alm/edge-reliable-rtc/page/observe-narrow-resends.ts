import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { RtcNarrowResends } from '@shared/multicast/narrow-resend/rtc-narrow-resends.ts';

import type { EdgeTrialNarrowResend } from '../edge-trial-contract.ts';

/** Notes each resend that the product makes as a message of its own. Whether a channel took it, its settlements tell. */
export function observeNarrowResends(): readonly EdgeTrialNarrowResend[] {
    const noted: EdgeTrialNarrowResend[] = [];
    const { toResend } = RtcNarrowResends.prototype;
    RtcNarrowResends.prototype.toResend = function (input) {
        const resend = toResend.call(this, input);
        if (typeof resend === 'object') {
            noted.push({
                atMs: Date.now(),
                msgId: input.msg.id.msgId,
                resendMsgId: resend.id.msgId,
                recipients: resolveALFrozenMulticastAudience(resend.targets)?.recipientPeerIds ?? []
            });
        }
        return resend;
    };
    return noted;
}
