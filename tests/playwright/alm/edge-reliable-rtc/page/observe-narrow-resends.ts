import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import type { EdgeTrialNarrowResend } from '../edge-trial-contract.ts';
import { assertMethods } from './assert-methods.ts';
import type { NarrowResendsProduct } from './way-product.ts';

/**
 * Notes each resend that the product makes as a message of its own. Whether a channel took it, its settlements tell.
 * Undefined where the product makes none.
 */
export function observeNarrowResends(
    product: NarrowResendsProduct | undefined
): readonly EdgeTrialNarrowResend[] | undefined {
    if (product === undefined) {
        return undefined;
    }
    const noted: EdgeTrialNarrowResend[] = [];
    const { prototype } = product;
    assertMethods('narrow resends', prototype, ['toResend']);
    const { toResend } = prototype;
    prototype.toResend = function (input) {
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
