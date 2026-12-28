import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import type { EdgeTrialHop } from '../edge-trial-contract.ts';

const TRACED_TYPE = /"typeId":"(edge\.trial|al\.control\.ack)\./;

export interface ObservedFrame {
    readonly serialized: string;
    readonly atMs: number;
    readonly direction: EdgeTrialHop['direction'];
    readonly selfSessionId: string;
    readonly peerSessionId: string;
}

/** Undefined for a frame that is not of the trial. */
export function toEdgeTrialHop(frame: ObservedFrame): EdgeTrialHop | undefined {
    if (!TRACED_TYPE.test(frame.serialized)) {
        return undefined;
    }
    const message: ALMessage = JSON.parse(frame.serialized);
    const recipients = message.targets && resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds;
    const isSent = frame.direction === 'sent';
    return {
        atMs: frame.atMs,
        direction: frame.direction,
        typeId: message.payload.typeId,
        messageId: message.id.msgId,
        originSessionId: message.id.senderId,
        fromSessionId: isSent ? frame.selfSessionId : frame.peerSessionId,
        toSessionId: isSent ? frame.peerSessionId : frame.selfSessionId,
        onlyRecipient: recipients?.length === 1 ? recipients[0] : undefined,
        key: readKey(message.payload.resource)
    };
}

/** Today's receipt sends the trial's payload bare, the ledger of the two ends wraps it. */
function readKey(resource: string): string | undefined {
    const content: { readonly key?: string; readonly payload?: { readonly key?: string; }; } = JSON.parse(resource);
    return content.key ?? content.payload?.key;
}
