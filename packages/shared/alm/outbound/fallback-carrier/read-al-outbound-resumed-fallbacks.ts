import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import { readALOutboundSendGuards } from '../admission/read-al-outbound-send-guards.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';

/**
 * The sends of this pair that hand over to WS after admission (P4) and are still to settle: each live sent row that
 * records `fallbackCarrier: 'ws'`, is neither ended nor superseded, and still waits for its receipt. Each is the
 * canonical envelope its admission stored, with the frozen audience, the deadline and the msgId it was sent with. A row
 * its validation refuses rejects the read, as it does every other read of that row.
 */
export async function readALOutboundResumedFallbacks<TPrepared>(
    reads: ALOutboundAdmissionReads<TPrepared>,
    session: ALAdmissionReadSession
): Promise<readonly ALMessage[]> {
    const stored = await reads.listStoredMessages(session);
    const handedOver = stored.filter((row) => !row.ended && row.policy.fallbackCarrier === 'ws');
    const resumed = await Promise.all(handedOver.map(async ({ msgId }) => {
        const sent = await reads.readSentMessage(session, msgId);
        if (sent === undefined) {
            return [];
        }
        const guards = await readALOutboundSendGuards(reads, session, sent.msg);
        const settled = guards.kind !== 'current' ||
            (guards.receiptState !== undefined && isALOutboundReceiptComplete(guards.receiptState));
        return settled ? [] : [sent.msg];
    }));
    return resumed.flat();
}
