import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAdmissionReads } from './al-outbound-admission-reads.ts';

/**
 * What a prepared send rechecks before its carrier runs: an ended or superseded message reads no receipt. A current
 * one also reads the carrier prior its WS-leg copy states at this send (`readCarrierPriorSeqAtSend`).
 */
export type ALOutboundSendGuards =
    | Readonly<{ kind: 'ended'; }>
    | Readonly<{ kind: 'superseded'; }>
    | Readonly<{
        kind: 'current';
        receiptState: ALOutboundPendingAckSnapshot | undefined;
        carrierPriorSeq: number | undefined;
    }>;

export async function readALOutboundSendGuards<TPrepared>(
    reads: ALOutboundAdmissionReads<TPrepared>,
    session: ALAdmissionReadSession,
    message: ALMessage
): Promise<ALOutboundSendGuards> {
    const stored = await reads.readStoredMessage(session, message.id.msgId);
    if (stored?.ended) {
        return { kind: 'ended' };
    }
    if (await reads.isStoredMessageSuperseded(session, message, stored)) {
        return { kind: 'superseded' };
    }
    const receipt = { originPeerId: message.id.senderId, msgId: message.id.msgId };
    const [receiptState, carrierPriorSeq] = await Promise.all([
        reads.readReceiptState(session, receipt),
        reads.readCarrierPriorSeqAtSend(session, message)
    ]);
    return { kind: 'current', receiptState, carrierPriorSeq };
}
