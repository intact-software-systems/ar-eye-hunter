import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';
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

/** Whether the guarded send is still owed: its message is current and no complete receipt has settled it. */
export function isALOutboundSendOwed(guards: ALOutboundSendGuards): boolean {
    return guards.kind === 'current' &&
        !(guards.receiptState !== undefined && isALOutboundReceiptComplete(guards.receiptState));
}

/**
 * Whose send the guards judge: a `receipted` one, which the message's end and its receipt row stop, or the
 * `past-end` copy of a relay's retried forward (D1126), which goes out although the message ended and settles no
 * receipt, so neither stops it; a newer message's supersedence still does.
 */
export type ALOutboundSendGuardKind = 'receipted' | 'past-end';

/** The canonical message a prepared send carries, and the kind of send it is. */
export interface ALOutboundSendGuardInput {
    readonly message: ALMessage;
    readonly send: ALOutboundSendGuardKind;
}

export async function readALOutboundSendGuards<TPrepared>(
    reads: ALOutboundAdmissionReads<TPrepared>,
    session: ALAdmissionReadSession,
    input: ALOutboundSendGuardInput
): Promise<ALOutboundSendGuards> {
    const { message } = input;
    const receipted = input.send === 'receipted';
    const stored = await reads.readStoredMessage(session, message.id.msgId);
    if (stored?.ended && receipted) {
        return { kind: 'ended' };
    }
    if (await reads.isStoredMessageSuperseded(session, message, stored)) {
        return { kind: 'superseded' };
    }
    const receipt = { originPeerId: message.id.senderId, msgId: message.id.msgId };
    const [receiptState, carrierPriorSeq] = await Promise.all([
        receipted ? reads.readReceiptState(session, receipt) : undefined,
        reads.readCarrierPriorSeqAtSend(session, message)
    ]);
    return { kind: 'current', receiptState, carrierPriorSeq };
}
