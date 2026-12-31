import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundPreparedSendResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { RtcOutboundSubmission } from '@shared/multicast/rtc-outbound-submission.ts';

import type { EdgeTrialFullChannel } from '../edge-trial-contract.ts';

interface RefusedSubmission {
    readonly dependencies: RtcOutboundSubmission.Dependencies;
}

interface RefusingPrototype {
    deferBackpressuredSend: (
        this: RefusedSubmission,
        msg: ALMessage,
        peerId: string
    ) => ALOutboundPreparedSendResult;
}

/**
 * Notes each time the product answers that a channel is full, with what the channel held then. With `retryAfterMs` the
 * answer names that wait in place of the product's; every other wait of the product stays.
 */
export function observeFullChannels(retryAfterMs: number | undefined): readonly EdgeTrialFullChannel[] {
    const refusals: EdgeTrialFullChannel[] = [];
    const prototype = RtcOutboundSubmission.prototype as unknown as RefusingPrototype;
    const { deferBackpressuredSend } = prototype;
    prototype.deferBackpressuredSend = function (msg, peerId) {
        const health = this.dependencies.connectionService.readPeer(peerId)?.channel?.readHealth();
        refusals.push({
            atMs: Date.now(),
            msgId: msg.id.msgId,
            typeId: msg.payload.typeId,
            toSessionId: peerId,
            unsentBytes: health?.bufferedAmount ?? 0
        });
        const result = deferBackpressuredSend.call(this, msg, peerId);
        return retryAfterMs === undefined ? result : { ...result, retryAfterMs } as ALOutboundPreparedSendResult;
    };
    return refusals;
}
