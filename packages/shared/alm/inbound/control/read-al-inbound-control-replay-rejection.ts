import { decodeALPeerControlMessage, toALControlRecipientPeerId } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALInboundAdmissionStore } from '../al-inbound-admission-store.ts';
import {
    readALInboundRelayedControlRejection,
    type ALInboundReceiver
} from '../read-al-inbound-message-authorization.ts';
import type { ALInboundPendingControl } from './al-inbound-control-admission.ts';

export interface ReadALInboundControlReplayRejectionInput {
    readonly pending: ALInboundPendingControl;
    readonly receiver: ALInboundReceiver;
    readonly nowMs: number;
    readonly admissionStore: Pick<ALInboundAdmissionStore, 'readMessageProvenance'>;
}

/**
 * Why a parked control's replay may no longer be admitted: a WS session's control relayed past this receiver is judged
 * again against the receiver's current audience, since that audience may have changed since it parked (ruled
 * 2026-11-29). Its source is rebuilt from the row: the control's sender, in the scope its acknowledged message was
 * admitted in, which the first admission proved the sender's socket held. The checks that read only the control, and
 * the socket's own, ran at that first admission and are not repeated. An expired row is left to its admission, which
 * completes it without reading anything.
 */
export async function readALInboundControlReplayRejection(
    input: ReadALInboundControlReplayRejectionInput
): Promise<ALMessageRejection | undefined> {
    const { pending, receiver, admissionStore } = input;
    const control = decodeALPeerControlMessage(pending.msg).right;
    if (
        pending.expiresAtMs <= input.nowMs || pending.carrier !== 'ws' || control === undefined ||
        toALControlRecipientPeerId(control) === receiver.selfPeerId
    ) {
        return undefined;
    }
    return await readALInboundRelayedControlRejection({
        msg: pending.msg,
        control,
        readSenderScope: async () => {
            if (control.type !== 'ack') {
                return undefined;
            }
            const owner = await admissionStore.readMessageProvenance({
                senderId: control.payload.originPeerId,
                msgId: control.payload.ackedMsgId
            });
            return owner?.source.kind === 'ws-client' ? owner.source.authenticatedScope : undefined;
        },
        receiver
    });
}
