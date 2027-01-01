import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALOutboundPreparedSendResult,
    ALOutboundSettledSendResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { RtcOutboundSubmission } from '@shared/multicast/rtc-outbound-submission.ts';

import { EDGE_DELIVERY_CONFIRMATION_TYPE_IDS, type EdgeTrialFullChannel } from '../edge-trial-contract.ts';
import { assertMethods } from './assert-methods.ts';

interface RefusedSubmission {
    readonly dependencies: RtcOutboundSubmission.Dependencies;
}

interface ConfirmationHop {
    readonly peerId: string;
    readonly channel: { readHealth(): { readonly readyState: string; readonly bufferedAmount: number; }; };
}

interface ConfirmationFrame {
    /** Absent in a frame that joins several. */
    readonly id?: ALMessage['id'];
}

interface RefusingPrototype {
    /** Of edge delivery's product alone, whose page asserts it: it gives a neighbour's joined confirmations to the channel without the check. */
    submitConfirmationFrame?: (
        this: RefusedSubmission,
        hop: ConfirmationHop,
        frame: ConfirmationFrame
    ) => Promise<ALOutboundSettledSendResult>;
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
    assertMethods('submission', prototype, ['deferBackpressuredSend']);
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
    const { submitConfirmationFrame } = prototype;
    if (submitConfirmationFrame !== undefined) {
        prototype.submitConfirmationFrame = async function (hop, frame) {
            const result = await submitConfirmationFrame.call(this, hop, frame);
            const health = hop.channel.readHealth();
            if (result.status === 'not-ready' && health.readyState === 'open') {
                refusals.push({
                    atMs: Date.now(),
                    msgId: frame.id?.msgId ?? 'joined',
                    typeId: EDGE_DELIVERY_CONFIRMATION_TYPE_IDS[0]!,
                    toSessionId: hop.peerId,
                    unsentBytes: health.bufferedAmount
                });
            }
            return result;
        };
    }
    return refusals;
}
